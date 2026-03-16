// TraceShield Content Script
// Monitors form inputs, detects trackers, and observes permission requests on web pages.

(function () {
  'use strict';

  // --- Sensitive Field Detection Patterns ---
  // Maps a data-type name to heuristic patterns used to identify input fields.
  const SENSITIVE_FIELD_PATTERNS = {
    email: {
      typePattern: /^email$/i,
      namePattern: /email|e-mail/i,
      autocompletePattern: /email/i,
    },
    phone: {
      typePattern: /^tel$/i,
      namePattern: /phone|tel|mobile|cell/i,
      autocompletePattern: /tel/i,
    },
    name: {
      namePattern: /\b(full[_-]?name|firstname|first[_-]?name|lastname|last[_-]?name|fullname)\b/i,
      autocompletePattern: /^(name|given-name|family-name|additional-name)$/i,
    },
    address: {
      namePattern: /address|street|city|state|zip|postal|country/i,
      autocompletePattern: /address-line|street-address|postal-code|country/i,
    },
    password: {
      typePattern: /^password$/i,
    },
    creditCard: {
      namePattern: /\b(card[_-]?num|credit[_-]?card|debit[_-]?card|cc[_-]?num|cardnumber|pan)\b/i,
      autocompletePattern: /^cc-number$/i,
    },
    dateOfBirth: {
      namePattern: /\b(dob|birth[_-]?date|birthday|date[_-]?of[_-]?birth)\b/i,
      autocompletePattern: /^bday/i,
    },
    ssn: {
      namePattern: /\b(ssn|social[_-]?security)\b/i,
    },
  };

  // --- Known Tracker Script Patterns ---
  const TRACKER_PATTERNS = [
    { name: 'google-analytics',   pattern: /google-analytics\.com|googletagmanager\.com/i },
    { name: 'facebook-pixel',     pattern: /connect\.facebook\.net|fbevents\.js/i },
    { name: 'hotjar',             pattern: /hotjar\.com/i },
    { name: 'mixpanel',           pattern: /mixpanel\.com/i },
    { name: 'segment',            pattern: /segment\.com|segment\.io/i },
    { name: 'amplitude',          pattern: /amplitude\.com/i },
    { name: 'heap-analytics',     pattern: /heapanalytics\.com/i },
    { name: 'intercom',           pattern: /intercom\.io|intercomcdn\.com/i },
    { name: 'hubspot',            pattern: /hubspot\.com|hs-scripts\.com/i },
    { name: 'linkedin-insight',   pattern: /snap\.licdn\.com/i },
    { name: 'twitter-pixel',      pattern: /static\.ads-twitter\.com/i },
    { name: 'doubleclick',        pattern: /doubleclick\.net/i },
    { name: 'amazon-ads',         pattern: /amazon-adsystem\.com/i },
    { name: 'criteo',             pattern: /criteo\.com/i },
    { name: 'optimizely',         pattern: /optimizely\.com/i },
    { name: 'clarity',            pattern: /clarity\.ms/i },
    { name: 'tiktok-pixel',       pattern: /analytics\.tiktok\.com/i },
    { name: 'pinterest-tag',      pattern: /ct\.pinterest\.com/i },
  ];

  // Track what we have already detected and reported in this page session.
  const reportedDataTypes = new Set();
  const reportedTrackers = new Set();
  const reportedPermissions = new Set();
  const processedFields = new WeakSet(); // Avoids re-processing the same DOM node.

  // -------------------------------------------------------------------------
  // Field type detection
  // -------------------------------------------------------------------------

  /**
   * Attempts to find the visible label text associated with an input element.
   */
  function getLabelText(el) {
    if (el.getAttribute('aria-label')) return el.getAttribute('aria-label');
    if (el.id) {
      const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (label) return label.textContent;
    }
    const parentLabel = el.closest('label');
    if (parentLabel) return parentLabel.textContent;
    return '';
  }

  /**
   * Returns a data-type string (e.g. "email") if the input matches a sensitive
   * pattern, otherwise returns null.
   */
  function detectFieldType(el) {
    const type         = (el.type         || '').toLowerCase();
    const name         = (el.name         || '').toLowerCase();
    const id           = (el.id           || '').toLowerCase();
    const placeholder  = (el.placeholder  || '').toLowerCase();
    const autocomplete = (el.autocomplete || '').toLowerCase();
    const label        = getLabelText(el).toLowerCase();

    // Combine all text attributes so we can test them in one pass.
    const combined = `${name} ${id} ${placeholder} ${label}`;

    for (const [dataType, p] of Object.entries(SENSITIVE_FIELD_PATTERNS)) {
      if (p.typePattern         && p.typePattern.test(type))         return dataType;
      if (p.namePattern         && p.namePattern.test(combined))     return dataType;
      if (p.autocompletePattern && p.autocompletePattern.test(autocomplete)) return dataType;
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // Field monitoring
  // -------------------------------------------------------------------------

  /**
   * Attaches a one-time focus listener to a sensitive input field.
   * We report on focus (not on keystroke) to avoid performance overhead and
   * to detect intent without reading actual values.
   */
  function attachFieldMonitor(el) {
    if (processedFields.has(el)) return;
    processedFields.add(el);

    const dataType = detectFieldType(el);
    if (!dataType) return;

    el.addEventListener('focus', function onFocus() {
      el.removeEventListener('focus', onFocus);
      if (!reportedDataTypes.has(dataType)) {
        reportedDataTypes.add(dataType);
        sendMessage('DATA_DETECTED', { dataTypes: [dataType] });
      }
    });
  }

  /** Scan all current input/select/textarea elements in the document. */
  function scanFields() {
    document.querySelectorAll('input, textarea, select').forEach(attachFieldMonitor);
  }

  // -------------------------------------------------------------------------
  // Tracker detection
  // -------------------------------------------------------------------------

  /**
   * Checks a script src (or inline content) against known tracker patterns.
   * Only reports each tracker once per page session.
   */
  function checkScriptForTrackers(src, content) {
    const newTrackers = [];
    for (const tracker of TRACKER_PATTERNS) {
      if (reportedTrackers.has(tracker.name)) continue;
      if ((src && tracker.pattern.test(src)) || (content && tracker.pattern.test(content))) {
        reportedTrackers.add(tracker.name);
        newTrackers.push(tracker.name);
      }
    }
    if (newTrackers.length > 0) {
      sendMessage('TRACKERS_DETECTED', { trackers: newTrackers });
    }
  }

  /** Scans all script elements present in the DOM at call time. */
  function scanTrackers() {
    document.querySelectorAll('script[src]').forEach(s => checkScriptForTrackers(s.src, null));
    document.querySelectorAll('script:not([src])').forEach(s => checkScriptForTrackers(null, s.textContent));
  }

  // -------------------------------------------------------------------------
  // Permission monitoring
  // -------------------------------------------------------------------------

  /**
   * Wraps the Permissions API query method so we can observe what permissions
   * are being queried by the page.
   */
  function monitorPermissionsAPI() {
    if (!navigator.permissions || !navigator.permissions.query) return;

    const original = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = function (descriptor) {
      reportPermission(descriptor.name);
      return original(descriptor);
    };
  }

  /** Wraps Geolocation API calls. */
  function monitorGeolocation() {
    if (!navigator.geolocation) return;

    const origGet = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
    navigator.geolocation.getCurrentPosition = function (...args) {
      reportPermission('geolocation');
      return origGet(...args);
    };

    const origWatch = navigator.geolocation.watchPosition.bind(navigator.geolocation);
    navigator.geolocation.watchPosition = function (...args) {
      reportPermission('geolocation');
      return origWatch(...args);
    };
  }

  function reportPermission(name) {
    if (reportedPermissions.has(name)) return;
    reportedPermissions.add(name);
    sendMessage('PERMISSION_REQUESTED', { permission: name });
  }

  // -------------------------------------------------------------------------
  // Messaging
  // -------------------------------------------------------------------------

  function sendMessage(type, extraPayload) {
    chrome.runtime.sendMessage({
      type,
      payload: {
        ...extraPayload,
        domain:    window.location.hostname,
        pageUrl:   window.location.href,
        timestamp: Date.now(),
      },
    });
  }

  // -------------------------------------------------------------------------
  // DOM Mutation Observer
  // -------------------------------------------------------------------------

  // Watches for dynamically added inputs and scripts (e.g. SPAs, lazy-loaded forms).
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;

        // New input fields
        if (node.matches('input, textarea, select')) {
          attachFieldMonitor(node);
        } else {
          node.querySelectorAll?.('input, textarea, select').forEach(attachFieldMonitor);
        }

        // New scripts (dynamically injected trackers)
        if (node.matches('script')) {
          checkScriptForTrackers(node.src || null, node.textContent || null);
        } else {
          node.querySelectorAll?.('script[src]').forEach(s => checkScriptForTrackers(s.src, null));
        }
      }
    }
  });

  // -------------------------------------------------------------------------
  // Initialisation
  // -------------------------------------------------------------------------

  function init() {
    scanFields();
    scanTrackers();
    monitorPermissionsAPI();
    monitorGeolocation();
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
