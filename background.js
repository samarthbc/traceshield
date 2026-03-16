// TraceShield Background Service Worker
// Aggregates events from content scripts, persists data, and serves the popup.

'use strict';

// -------------------------------------------------------------------------
// Storage helpers
// -------------------------------------------------------------------------

function storageGet(keys) {
  return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

function storageSet(items) {
  return new Promise((resolve) => chrome.storage.local.set(items, resolve));
}

// -------------------------------------------------------------------------
// Domain record helpers
// -------------------------------------------------------------------------

const DOMAIN_PREFIX = 'domain_';

/**
 * Extracts an approximate registered domain (last two labels) from a hostname.
 * Good enough for same-site detection; does not handle multi-part TLDs like .co.uk.
 * Examples: "www.example.com" → "example.com", "cdn.foo.co.uk" → "co.uk" (known limitation).
 */
function getRootDomain(hostname) {
  const parts = hostname.split('.');
  return parts.length >= 2 ? parts.slice(-2).join('.') : hostname;
}

async function getDomainRecord(domain) {
  const key = DOMAIN_PREFIX + domain;
  const result = await storageGet(key);
  return result[key] || {
    domain,
    firstSeen:    Date.now(),
    lastVisit:    Date.now(),
    pageUrl:      '',
    visits:       0,
    sharedData:        [],   // string[] – data type names, no raw values
    trackers:          [],   // string[] – tracker names
    permissions:       [],   // string[] – permission names
    thirdPartyHosts:   [],   // string[] – unique root domains called via XHR/fetch
    privacyScore: 100,
  };
}

async function saveDomainRecord(record) {
  await storageSet({ [DOMAIN_PREFIX + record.domain]: record });
}

// -------------------------------------------------------------------------
// Cookie categorisation
// -------------------------------------------------------------------------

/**
 * Name patterns for well-known tracking cookies.
 * Only the cookie name (lowercased) is tested — no values are ever read.
 */
const TRACKING_COOKIE_PATTERNS = [
  /^_ga/,                    // Google Analytics
  /^_gid$/,                  // Google Analytics
  /^_gat/,                   // Google Analytics throttle
  /^__utma$|^__utmb$|^__utmz$/, // Google Analytics (legacy)
  /^_fbp$|^_fbc$/,           // Facebook Pixel
  /^_hjid$|^_hjSession/,     // Hotjar
  /^mp_/,                    // Mixpanel
  /^ajs_/,                   // Segment
  /^intercom-/,              // Intercom
  /^hubspotutk$/,            // HubSpot
  /^_clck$|^_clsk$/,         // Microsoft Clarity
  /^_ttp$|^_tt_enable/,      // TikTok
];

/**
 * Classifies an array of chrome.cookies.Cookie objects.
 * Returns counts by type — never stores names or values.
 */
function categorizeCookies(cookies) {
  let session = 0, persistent = 0, tracking = 0;
  for (const cookie of cookies) {
    if (cookie.session || !cookie.expirationDate) {
      session++;
    } else {
      persistent++;
    }
    const name = cookie.name.toLowerCase();
    if (TRACKING_COOKIE_PATTERNS.some(p => p.test(name))) tracking++;
  }
  return { total: cookies.length, session, persistent, tracking };
}

// -------------------------------------------------------------------------
// Privacy score
// -------------------------------------------------------------------------

/**
 * Returns a 0-100 score.
 * 100 = no detected exposure.
 * Deductions are applied per tracker, per sensitive data type, and per permission.
 */
function calcPrivacyScore(record) {
  let score = 100;

  // Trackers (up to −30)
  score -= Math.min(record.trackers.length * 5, 30);

  // Shared data types
  const HIGH_RISK_DATA = new Set(['password', 'creditCard', 'ssn']);
  const MED_RISK_DATA  = new Set(['email', 'phone', 'address', 'name', 'dateOfBirth']);
  for (const dt of record.sharedData) {
    if (HIGH_RISK_DATA.has(dt)) score -= 15;
    else if (MED_RISK_DATA.has(dt)) score -= 5;
  }

  // Permissions
  const HIGH_RISK_PERMS = new Set(['camera', 'microphone', 'geolocation', 'location']);
  const MED_RISK_PERMS  = new Set(['notifications', 'clipboard-read', 'clipboard-write']);
  for (const perm of record.permissions) {
    if (HIGH_RISK_PERMS.has(perm)) score -= 10;
    else if (MED_RISK_PERMS.has(perm)) score -= 5;
  }

  // Tracking cookies (−3 each, max −15)
  const trackingCookies = record.cookieData?.tracking || 0;
  score -= Math.min(trackingCookies * 3, 15);

  // Third-party XHR/fetch hosts (−1 each, max −10)
  const thirdPartyCount = record.thirdPartyHosts?.length || 0;
  score -= Math.min(thirdPartyCount, 10);

  return Math.max(0, Math.min(100, score));
}

// -------------------------------------------------------------------------
// Global statistics
// -------------------------------------------------------------------------

async function getGlobalStats() {
  const result = await storageGet('globalStats');
  return result.globalStats || {
    totalWebsites:             0,
    totalTrackers:             0,
    totalDataShared:           0,
    totalPermissionsRequested: 0,
    dataTypeCounts:            {},
  };
}

async function saveGlobalStats(stats) {
  await storageSet({ globalStats: stats });
}

/** Recount unique trackers across all domain records. */
async function recountTrackers() {
  const all = await storageGet(null);
  const trackerSet = new Set();
  for (const [key, value] of Object.entries(all)) {
    if (key.startsWith(DOMAIN_PREFIX) && Array.isArray(value.trackers)) {
      value.trackers.forEach((t) => trackerSet.add(t));
    }
  }
  return trackerSet.size;
}

// -------------------------------------------------------------------------
// Message handlers
// -------------------------------------------------------------------------

async function handleDataDetected(payload) {
  const { domain, dataTypes, pageUrl, timestamp } = payload;
  const record = await getDomainRecord(domain);

  const isNew = record.visits === 0;
  record.visits   += 1;
  record.lastVisit = timestamp;
  record.pageUrl   = pageUrl;

  let addedCount = 0;
  for (const dt of dataTypes) {
    if (!record.sharedData.includes(dt)) {
      record.sharedData.push(dt);
      addedCount++;
    }
  }

  record.privacyScore = calcPrivacyScore(record);
  await saveDomainRecord(record);

  const stats = await getGlobalStats();
  if (isNew) stats.totalWebsites += 1;
  if (addedCount > 0) {
    stats.totalDataShared += addedCount;
    for (const dt of dataTypes) {
      stats.dataTypeCounts[dt] = (stats.dataTypeCounts[dt] || 0) + 1;
    }
  }
  await saveGlobalStats(stats);
}

async function handleTrackersDetected(payload) {
  const { domain, trackers, pageUrl, timestamp } = payload;
  const record = await getDomainRecord(domain);

  record.lastVisit = timestamp;
  record.pageUrl   = pageUrl;

  let changed = false;
  for (const tracker of trackers) {
    if (!record.trackers.includes(tracker)) {
      record.trackers.push(tracker);
      changed = true;
    }
  }

  record.privacyScore = calcPrivacyScore(record);
  await saveDomainRecord(record);

  if (changed) {
    const stats = await getGlobalStats();
    stats.totalTrackers = await recountTrackers();
    await saveGlobalStats(stats);
  }
}

async function handlePermissionRequested(payload) {
  const { domain, permission, pageUrl, timestamp } = payload;
  const record = await getDomainRecord(domain);

  record.lastVisit = timestamp;
  record.pageUrl   = pageUrl;

  if (!record.permissions.includes(permission)) {
    record.permissions.push(permission);

    const stats = await getGlobalStats();
    stats.totalPermissionsRequested += 1;
    await saveGlobalStats(stats);
  }

  record.privacyScore = calcPrivacyScore(record);
  await saveDomainRecord(record);
}

// -------------------------------------------------------------------------
// Runtime message listener
// -------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const { type, payload } = message;

  switch (type) {
    case 'DATA_DETECTED':
      handleDataDetected(payload).catch(console.error);
      break;

    case 'TRACKERS_DETECTED':
      handleTrackersDetected(payload).catch(console.error);
      break;

    case 'PERMISSION_REQUESTED':
      handlePermissionRequested(payload).catch(console.error);
      break;

    case 'GET_ALL_DATA':
      // Popup requests all stored data for rendering the dashboard.
      chrome.storage.local.get(null, (data) => sendResponse(data));
      return true; // Keep message channel open for async response.

    default:
      break;
  }
});

// -------------------------------------------------------------------------
// webNavigation: record first visit to a domain
// -------------------------------------------------------------------------

chrome.webNavigation.onCompleted.addListener(async (details) => {
  // Only care about top-level frame navigations on http/https pages.
  if (details.frameId !== 0) return;
  if (!details.url.startsWith('http://') && !details.url.startsWith('https://')) return;

  let hostname;
  try {
    hostname = new URL(details.url).hostname;
  } catch {
    return;
  }
  if (!hostname) return;

  const record = await getDomainRecord(hostname);

  const isNew = record.visits === 0;
  if (isNew) {
    record.visits    = 1;
    record.lastVisit = Date.now();
    record.pageUrl   = details.url;
  }

  // Scan cookies for this domain on every navigation (snapshot, names only — no values).
  const cookies = await new Promise((resolve) =>
    chrome.cookies.getAll({ domain: hostname }, resolve)
  );
  record.cookieData = categorizeCookies(cookies);

  record.privacyScore = calcPrivacyScore(record);
  await saveDomainRecord(record);

  if (isNew) {
    const stats = await getGlobalStats();
    stats.totalWebsites += 1;
    await saveGlobalStats(stats);
  }
});

// -------------------------------------------------------------------------
// webRequest: detect third-party XHR/fetch calls
// -------------------------------------------------------------------------

const THIRD_PARTY_CAP = 30; // max unique third-party hosts stored per domain

chrome.webRequest.onBeforeRequest.addListener(
  async (details) => {
    // Only process requests made by a web page (not by the browser/extension itself).
    if (!details.initiator) return;
    if (!details.url.startsWith('http://') && !details.url.startsWith('https://')) return;

    let initiatorHost, requestHost;
    try {
      initiatorHost = new URL(details.initiator).hostname;
      requestHost   = new URL(details.url).hostname;
    } catch {
      return;
    }
    if (!initiatorHost || !requestHost) return;

    // Skip if same registered domain (e.g. cdn.example.com → api.example.com).
    if (getRootDomain(initiatorHost) === getRootDomain(requestHost)) return;

    const record = await getDomainRecord(initiatorHost);
    if (!record.thirdPartyHosts) record.thirdPartyHosts = [];

    // Deduplicate by root domain; cap storage at THIRD_PARTY_CAP entries.
    const rootHost = getRootDomain(requestHost);
    if (record.thirdPartyHosts.includes(rootHost)) return;
    if (record.thirdPartyHosts.length >= THIRD_PARTY_CAP) return;

    record.thirdPartyHosts.push(rootHost);
    record.privacyScore = calcPrivacyScore(record);
    await saveDomainRecord(record);
  },
  { urls: ['http://*/*', 'https://*/*'], types: ['xmlhttprequest'] }
);
