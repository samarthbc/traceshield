// TraceShield – Site Detail Script
// Renders a full privacy breakdown for a single domain.

'use strict';

// -------------------------------------------------------------------------
// Constants (mirrored from background.js – update both if rules change)
// -------------------------------------------------------------------------

const HIGH_RISK_DATA  = new Set(['password', 'creditCard', 'ssn']);
const MED_RISK_DATA   = new Set(['email', 'phone', 'address', 'name', 'dateOfBirth']);
const HIGH_RISK_PERMS = new Set(['camera', 'microphone', 'geolocation', 'location']);
const MED_RISK_PERMS  = new Set(['notifications', 'clipboard-read', 'clipboard-write']);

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

// -------------------------------------------------------------------------
// Helpers
// -------------------------------------------------------------------------

function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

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
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) +
    '  ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

// -------------------------------------------------------------------------
// Score deduction builder
// -------------------------------------------------------------------------

function buildDeductions(record) {
  const rows = [];

  // Trackers (cap at 30)
  const trackerCount  = record.trackers?.length || 0;
  const trackerDeduct = Math.min(trackerCount * 5, 30);
  if (trackerCount > 0) {
    rows.push({
      label: `${trackerCount} tracker${trackerCount !== 1 ? 's' : ''} detected`,
      note:  trackerCount > 6 ? '(−5 each, capped at −30)' : '(−5 each)',
      deduction: trackerDeduct,
    });
  }

  // Shared data types
  for (const dt of (record.sharedData || [])) {
    if (HIGH_RISK_DATA.has(dt)) {
      rows.push({ label: `${friendlyDataType(dt)}`, note: 'high-risk data', deduction: 15 });
    } else if (MED_RISK_DATA.has(dt)) {
      rows.push({ label: `${friendlyDataType(dt)}`, note: 'medium-risk data', deduction: 5 });
    }
  }

  // Permissions
  for (const perm of (record.permissions || [])) {
    if (HIGH_RISK_PERMS.has(perm)) {
      rows.push({ label: `${perm}`, note: 'high-risk permission', deduction: 10 });
    } else if (MED_RISK_PERMS.has(perm)) {
      rows.push({ label: `${perm}`, note: 'medium-risk permission', deduction: 5 });
    }
  }

  // Tracking cookies (−3 each, max −15)
  const cookieTracking = record.cookieData?.tracking || 0;
  const cookieDeduct   = Math.min(cookieTracking * 3, 15);
  if (cookieTracking > 0) {
    rows.push({
      label:     `${cookieTracking} tracking cookie${cookieTracking !== 1 ? 's' : ''}`,
      note:      cookieTracking > 5 ? '(−3 each, capped at −15)' : '(−3 each)',
      deduction: cookieDeduct,
    });
  }

  // Third-party XHR/fetch hosts (−1 each, max −10)
  const thirdPartyCount  = record.thirdPartyHosts?.length || 0;
  const thirdPartyDeduct = Math.min(thirdPartyCount, 10);
  if (thirdPartyCount > 0) {
    rows.push({
      label:     `${thirdPartyCount} third-party host${thirdPartyCount !== 1 ? 's' : ''} contacted`,
      note:      thirdPartyCount > 10 ? '(−1 each, capped at −10)' : '(−1 each)',
      deduction: thirdPartyDeduct,
    });
  }

  return rows;
}

// -------------------------------------------------------------------------
// Renderers
// -------------------------------------------------------------------------

function renderHeader(record) {
  const score = record.privacyScore ?? 100;
  const sc    = scoreClass(score);

  document.getElementById('detailDomain').textContent = record.domain;
  document.title = `TraceShield – ${record.domain}`;

  const badgeEl = document.getElementById('detailScore');
  badgeEl.textContent = `${score}/100`;
  badgeEl.className   = `score-badge ${sc}`;
}

function renderVisitSummary(record) {
  const el = document.getElementById('visitMeta');
  el.innerHTML = `
    <div class="meta-row"><span class="meta-key">First seen</span><span class="meta-val">${esc(formatTime(record.firstSeen))}</span></div>
    <div class="meta-row"><span class="meta-key">Last visit</span><span class="meta-val">${esc(formatTime(record.lastVisit))}</span></div>
    <div class="meta-row"><span class="meta-key">Total visits</span><span class="meta-val">${record.visits ?? 0}</span></div>
    <div class="meta-row"><span class="meta-key">Last URL</span><span class="meta-val meta-url" title="${esc(record.pageUrl || '')}">${esc(record.pageUrl || '–')}</span></div>
  `;
}

function renderScoreBreakdown(record) {
  const el         = document.getElementById('scoreBreakdown');
  const deductions = buildDeductions(record);
  const score      = record.privacyScore ?? 100;

  if (deductions.length === 0) {
    el.innerHTML = `
      <div class="score-clean">
        <span class="clean-badge">✓ No privacy risks detected – perfect score</span>
      </div>`;
    return;
  }

  const rows = deductions.map(({ label, note, deduction }) => `
    <div class="deduction-row">
      <div class="deduction-left">
        <span class="deduction-label">${esc(label)}</span>
        ${note ? `<span class="deduction-note">${esc(note)}</span>` : ''}
      </div>
      <span class="deduction-value">−${deduction}</span>
    </div>
  `).join('');

  el.innerHTML = `
    <div class="deduction-row deduction-start">
      <span class="deduction-label">Starting score</span>
      <span class="deduction-value deduction-start-val">100</span>
    </div>
    <div class="deduction-divider"></div>
    ${rows}
    <div class="deduction-divider"></div>
    <div class="deduction-row deduction-total">
      <span class="deduction-label">Final score</span>
      <span class="score-badge ${scoreClass(score)}">${score}/100</span>
    </div>
  `;
}

function renderSharedData(record) {
  const list = record.sharedData || [];
  const el   = document.getElementById('sharedDataList');

  if (list.length === 0) {
    el.innerHTML = '<p class="empty-state">No personal data detected.</p>';
    return;
  }

  el.innerHTML = list.map((dt) => {
    let riskClass = '', riskLabel = '';
    if (HIGH_RISK_DATA.has(dt))      { riskClass = 'risk-high'; riskLabel = 'High risk'; }
    else if (MED_RISK_DATA.has(dt))  { riskClass = 'risk-med';  riskLabel = 'Medium risk'; }

    return `
      <div class="detail-item-row">
        <span class="detail-item-name">${esc(friendlyDataType(dt))}</span>
        ${riskLabel ? `<span class="risk-tag ${riskClass}">${esc(riskLabel)}</span>` : ''}
      </div>`;
  }).join('');
}

function renderTrackers(record) {
  const list = record.trackers || [];
  const el   = document.getElementById('trackerList');

  if (list.length === 0) {
    el.innerHTML = '<p class="empty-state">No trackers detected.</p>';
    return;
  }

  el.innerHTML = `<div class="detail-chip-wrap">${
    list.map(t => `<span class="detail-chip">${esc(t)}</span>`).join('')
  }</div>`;
}

function renderThirdPartyHosts(record) {
  const list = record.thirdPartyHosts || [];
  const el   = document.getElementById('thirdPartyList');

  if (list.length === 0) {
    el.innerHTML = '<p class="empty-state">No third-party XHR/fetch requests detected.</p>';
    return;
  }

  el.innerHTML = `
    <p class="third-party-caption">${list.length} unique domain${list.length !== 1 ? 's' : ''} contacted via XHR/fetch</p>
    <div class="detail-chip-wrap">${
      list.map(h => `<span class="detail-chip">${esc(h)}</span>`).join('')
    }</div>
  `;
}

function renderPermissions(record) {
  const list = record.permissions || [];
  const el   = document.getElementById('permissionList');

  if (list.length === 0) {
    el.innerHTML = '<p class="empty-state">No permissions requested.</p>';
    return;
  }

  el.innerHTML = list.map((perm) => {
    let riskClass = '', riskLabel = '';
    if (HIGH_RISK_PERMS.has(perm))      { riskClass = 'risk-high'; riskLabel = 'High risk'; }
    else if (MED_RISK_PERMS.has(perm))  { riskClass = 'risk-med';  riskLabel = 'Medium risk'; }

    return `
      <div class="detail-item-row">
        <span class="detail-item-name">${esc(perm)}</span>
        ${riskLabel ? `<span class="risk-tag ${riskClass}">${esc(riskLabel)}</span>` : ''}
      </div>`;
  }).join('');
}

function renderCookies(record) {
  const el   = document.getElementById('cookieList');
  const data = record.cookieData;

  if (!data) {
    el.innerHTML = '<p class="empty-state">Cookie data not yet collected — revisit the site to scan.</p>';
    return;
  }

  const { total, session, persistent, tracking } = data;

  el.innerHTML = `
    <div class="detail-meta-grid">
      <div class="meta-row">
        <span class="meta-key">Total cookies</span>
        <span class="meta-val">${total}</span>
      </div>
      <div class="meta-row">
        <span class="meta-key">Session cookies</span>
        <span class="meta-val">${session}</span>
      </div>
      <div class="meta-row">
        <span class="meta-key">Persistent cookies</span>
        <span class="meta-val">${persistent}</span>
      </div>
      <div class="meta-row">
        <span class="meta-key">Tracking cookies</span>
        <span class="meta-val ${tracking > 0 ? 'cookie-count-warn' : ''}">${tracking}</span>
      </div>
    </div>
  `;
}

// -------------------------------------------------------------------------
// Entry point
// -------------------------------------------------------------------------

document.getElementById('backBtn').addEventListener('click', () => {
  window.location.href = 'popup.html';
});

const params = new URLSearchParams(window.location.search);
const domain = params.get('domain');

if (!domain) {
  document.getElementById('detailDomain').textContent = 'Unknown domain';
} else {
  chrome.storage.local.get(`domain_${domain}`, (result) => {
    const record = result[`domain_${domain}`];
    if (!record) {
      document.getElementById('detailDomain').textContent = esc(domain);
      document.getElementById('visitMeta').innerHTML =
        '<p class="empty-state">No data recorded for this site yet.</p>';
      return;
    }

    renderHeader(record);
    renderVisitSummary(record);
    renderScoreBreakdown(record);
    renderSharedData(record);
    renderTrackers(record);
    renderThirdPartyHosts(record);
    renderPermissions(record);
    renderCookies(record);
  });
}
