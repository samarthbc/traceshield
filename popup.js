// TraceShield Popup Script
// Loads data from the background service worker and renders the dashboard.

'use strict';

// -------------------------------------------------------------------------
// Helpers
// -------------------------------------------------------------------------

const DATA_TYPE_LABELS = {
  email:       'Email',
  phone:       'Phone',
  name:        'Full Name',
  address:     'Address',
  password:    'Password',
  creditCard:  'Credit Card',
  dateOfBirth: 'Date of Birth',
  ssn:         'SSN',
};

function friendlyDataType(type) {
  return DATA_TYPE_LABELS[type] || type;
}

function scoreClass(score) {
  if (score >= 70) return 'score-good';
  if (score >= 40) return 'score-medium';
  return 'score-poor';
}

function formatTime(ts) {
  if (!ts) return '–';
  const d = new Date(ts);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) +
    ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// -------------------------------------------------------------------------
// Renderers
// -------------------------------------------------------------------------

function renderStats(stats) {
  document.getElementById('totalSites').textContent       = stats.totalWebsites             || 0;
  document.getElementById('totalTrackers').textContent    = stats.totalTrackers             || 0;
  document.getElementById('totalDataShared').textContent  = stats.totalDataShared           || 0;
  document.getElementById('totalPermissions').textContent = stats.totalPermissionsRequested || 0;
}

function renderDataTypes(dataTypeCounts) {
  const container = document.getElementById('dataTypesList');
  const entries = Object.entries(dataTypeCounts || {}).filter(([, v]) => v > 0);

  if (entries.length === 0) {
    container.innerHTML = '<p class="empty-state">No personal data detected yet.</p>';
    return;
  }

  // Sort descending by count.
  entries.sort((a, b) => b[1] - a[1]);

  container.innerHTML = entries.map(([type, count]) => `
    <span class="data-tag">
      ${esc(friendlyDataType(type))}
      <span class="data-tag-count">${count}</span>
    </span>
  `).join('');
}

function renderWebsites(domains) {
  const container  = document.getElementById('websiteList');
  const countLabel = document.getElementById('siteCount');

  if (domains.length === 0) {
    container.innerHTML = '<p class="empty-state">Browse the web to start monitoring your footprint.</p>';
    countLabel.textContent = '';
    return;
  }

  countLabel.textContent = `${domains.length} site${domains.length !== 1 ? 's' : ''}`;

  // Sort by last visit, most recent first.
  domains.sort((a, b) => (b.lastVisit || 0) - (a.lastVisit || 0));

  container.innerHTML = domains.map((record) => {
    const dataCount       = record.sharedData?.length      || 0;
    const trackerCount    = record.trackers?.length        || 0;
    const permCount       = record.permissions?.length     || 0;
    const cookieTrack     = record.cookieData?.tracking    || 0;
    const thirdPartyCount = record.thirdPartyHosts?.length || 0;
    const score           = record.privacyScore ?? 100;
    const sc              = scoreClass(score);
    const isClean         = dataCount === 0 && trackerCount === 0 && permCount === 0 && cookieTrack === 0 && thirdPartyCount === 0;

    const trackerChips = trackerCount > 0
      ? `<div class="tracker-list">${record.trackers.map(t => `<span class="tracker-chip">${esc(t)}</span>`).join('')}</div>`
      : '';

    const detailPills = isClean
      ? `<span class="clean-badge">✓ Nothing detected</span>`
      : [
          dataCount       > 0 ? `<span class="detail-pill"><span class="pill-icon">📋</span>${dataCount} data type${dataCount !== 1 ? 's' : ''}</span>`                           : '',
          trackerCount    > 0 ? `<span class="detail-pill"><span class="pill-icon">📡</span>${trackerCount} tracker${trackerCount !== 1 ? 's' : ''}</span>`                     : '',
          permCount       > 0 ? `<span class="detail-pill"><span class="pill-icon">🔐</span>${permCount} permission${permCount !== 1 ? 's' : ''}</span>`                       : '',
          cookieTrack     > 0 ? `<span class="detail-pill"><span class="pill-icon">🍪</span>${cookieTrack} tracking cookie${cookieTrack !== 1 ? 's' : ''}</span>`             : '',
          thirdPartyCount > 0 ? `<span class="detail-pill"><span class="pill-icon">🌐</span>${thirdPartyCount} third-party host${thirdPartyCount !== 1 ? 's' : ''}</span>` : '',
        ].join('');

    return `
      <div class="site-card" data-domain="${esc(record.domain)}">
        <div class="site-card-top">
          <span class="site-domain" title="${esc(record.domain)}">${esc(record.domain)}</span>
          <div class="card-top-right">
            <span class="score-badge ${sc}">${score}/100</span>
            <span class="card-arrow">›</span>
          </div>
        </div>
        <div class="site-details">${detailPills}</div>
        ${trackerChips}
        <div class="site-timestamp">Last visit: ${formatTime(record.lastVisit)}</div>
      </div>
    `;
  }).join('');
}

// -------------------------------------------------------------------------
// Dashboard loader
// -------------------------------------------------------------------------

function loadDashboard() {
  chrome.runtime.sendMessage({ type: 'GET_ALL_DATA' }, (data) => {
    if (chrome.runtime.lastError) {
      console.error('TraceShield: failed to load data', chrome.runtime.lastError);
      return;
    }
    if (!data) return;

    const stats = data.globalStats || {
      totalWebsites: 0,
      totalTrackers: 0,
      totalDataShared: 0,
      totalPermissionsRequested: 0,
      dataTypeCounts: {},
    };

    renderStats(stats);
    renderDataTypes(stats.dataTypeCounts);

    const domains = Object.entries(data)
      .filter(([key]) => key.startsWith('domain_'))
      .map(([, value]) => value);

    renderWebsites(domains);
  });
}

// -------------------------------------------------------------------------
// Clear data
// -------------------------------------------------------------------------

document.getElementById('clearDataBtn').addEventListener('click', () => {
  if (!confirm('Clear all TraceShield data? This cannot be undone.')) return;
  chrome.storage.local.clear(() => loadDashboard());
});

// -------------------------------------------------------------------------
// Site card click – open per-site detail view
// -------------------------------------------------------------------------

document.getElementById('websiteList').addEventListener('click', (e) => {
  const card = e.target.closest('[data-domain]');
  if (!card) return;
  window.location.href = `details.html?domain=${encodeURIComponent(card.dataset.domain)}`;
});

// -------------------------------------------------------------------------
// Entry point
// -------------------------------------------------------------------------

loadDashboard();
