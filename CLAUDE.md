# CLAUDE.md — TraceShield: Digital Footprint Monitor

> This file is the single source of truth for AI assistants working on this project.
> Read it fully before making any changes.

---

## 1. Project Overview

**TraceShield** is a Chrome Extension (Manifest V3) that passively monitors the personal data
a user shares while browsing the web. It detects sensitive form fields, known tracking scripts,
and permission requests — then displays a consolidated privacy dashboard in the extension popup.

**Core principles:**
- All data stays on-device. Nothing is ever sent to an external server.
- Only the *type* of data is stored (e.g. `"email"`), never the raw value.
- Minimal permissions — only `storage`, `tabs`, `webNavigation`, `cookies`, `webRequest`, and `<all_urls>` host permission.
- Non-intrusive — detection happens passively; the extension never injects visible UI into pages.

---

## 2. File Structure

```
TraceShield/
├── CLAUDE.md               ← This file
├── manifest.json           ← MV3 extension manifest
├── background.js           ← Service worker (storage, aggregation, scoring)
├── content.js              ← Content script injected into every page
├── popup.html              ← Extension popup — dashboard shell
├── popup.css               ← Dark-theme dashboard styles (shared with details page)
├── popup.js                ← Dashboard rendering logic
├── details.html            ← Per-site detail view page
├── details.js              ← Detail view logic (renders breakdown for one domain)
└── icons/
    ├── generate_icons.html ← Open in browser once to export PNG icons
    ├── icon16.png          ← (must be generated — see §7)
    ├── icon48.png          ← (must be generated — see §7)
    └── icon128.png         ← (must be generated — see §7)
```

---

## 3. Architecture

```
┌─────────────────────────────────────────────────────┐
│  Web Page (every tab)                               │
│  ┌──────────────────────────────────────────────┐  │
│  │  content.js                                   │  │
│  │  • Scans <input> fields → detects data types  │  │
│  │  • Scans <script> srcs  → detects trackers    │  │
│  │  • Wraps navigator APIs → detects permissions │  │
│  │  • MutationObserver for dynamic DOM changes   │  │
│  └─────────────────┬────────────────────────────┘  │
└────────────────────┼────────────────────────────────┘
                     │ chrome.runtime.sendMessage
                     ▼
┌────────────────────────────────────────────────────┐
│  background.js  (Service Worker)                   │
│  • Receives: DATA_DETECTED, TRACKERS_DETECTED,     │
│              PERMISSION_REQUESTED                  │
│  • Persists records to chrome.storage.local        │
│  • Recalculates privacyScore on every update       │
│  • Serves GET_ALL_DATA to popup                    │
│  • Listens to webNavigation.onCompleted            │
└────────────────────┬───────────────────────────────┘
                     │ chrome.runtime.sendMessage (GET_ALL_DATA)
                     ▼
┌────────────────────────────────────────────────────┐
│  popup.html + popup.js + popup.css                 │
│  • Requests all data on open                       │
│  • Renders: summary stats, data-type tags,         │
│             per-site cards with score badges       │
│  • "Clear Data" button wipes chrome.storage.local  │
└────────────────────────────────────────────────────┘
```

---

## 4. Current Implementation

### 4.1 `manifest.json`

| Field | Value |
|---|---|
| `manifest_version` | 3 |
| `permissions` | `storage`, `tabs`, `webNavigation`, `cookies`, `webRequest` |
| `host_permissions` | `<all_urls>` (needed for content script) |
| `content_scripts.run_at` | `document_idle` |
| `background.service_worker` | `background.js` |

---

### 4.2 `content.js`

Runs as an IIFE inside every page. Key responsibilities:

**Sensitive field detection (`detectFieldType`)**
Checks `type`, `name`, `id`, `placeholder`, `autocomplete`, and the associated `<label>` text
against regex patterns. Detected types:

| Key | Detected by |
|---|---|
| `email` | `type=email`, name/id/label contains "email" |
| `phone` | `type=tel`, name contains "phone/tel/mobile" |
| `name` | name/autocomplete contains firstname/lastname variants |
| `address` | name contains address/street/city/zip/postal |
| `password` | `type=password` |
| `creditCard` | name contains card/cc-num/pan variants |
| `dateOfBirth` | name contains dob/birthday/birth-date |
| `ssn` | name contains ssn/social-security |

Detection fires on **field focus**, not keystroke — intentionally avoids reading values.
Each data type is reported at most **once per page session** (`reportedDataTypes` Set).

**Tracker detection (`checkScriptForTrackers`)**
Scans `<script src>` attributes and inline script content against 18 regex patterns:
`google-analytics`, `facebook-pixel`, `hotjar`, `mixpanel`, `segment`, `amplitude`,
`heap-analytics`, `intercom`, `hubspot`, `linkedin-insight`, `twitter-pixel`, `doubleclick`,
`amazon-ads`, `criteo`, `optimizely`, `clarity`, `tiktok-pixel`, `pinterest-tag`.

Each tracker reported at most once per session. Covers dynamically injected scripts via
`MutationObserver`.

**Permission monitoring**
- Wraps `navigator.permissions.query` (Permissions API)
- Wraps `navigator.geolocation.getCurrentPosition` and `watchPosition`
- Each permission name reported at most once per session

**MutationObserver**
Observes `document.documentElement` with `childList: true, subtree: true` to catch:
- Dynamically injected `<input>` fields (SPAs, lazy-load forms)
- Dynamically injected `<script>` tags (deferred trackers)

---

### 4.3 `background.js`

**Storage key scheme:**
- Per-domain: `domain_<hostname>` → domain record object
- Global: `globalStats` → aggregate counts

**Domain record shape:**
```js
{
  domain:       string,    // hostname only, e.g. "example.com"
  firstSeen:    number,    // ms timestamp
  lastVisit:    number,    // ms timestamp
  pageUrl:      string,    // last visited URL on this domain
  visits:       number,    // count of top-level navigations
  sharedData:   string[],  // unique data type names detected
  trackers:     string[],  // unique tracker names detected
  permissions:  string[],  // unique permission names detected
  privacyScore: number,    // 0–100, recalculated on every update
  cookieData:   {          // snapshot taken on each webNavigation.onCompleted
    total:      number,    // total cookies for this domain
    session:    number,    // cookies without an expiration date
    persistent: number,    // cookies with an expiration date
    tracking:   number,    // cookies matching TRACKING_COOKIE_PATTERNS
  } | undefined,
  thirdPartyHosts: string[],  // unique root domains called via XHR/fetch (max 30)
}
```

**globalStats shape:**
```js
{
  totalWebsites:             number,
  totalTrackers:             number,  // unique tracker *names* across all domains
  totalDataShared:           number,  // cumulative count of new data types added
  totalPermissionsRequested: number,
  dataTypeCounts:            { [dataType: string]: number },
}
```

**Privacy score formula (`calcPrivacyScore`):**

| Factor | Deduction |
|---|---|
| Each tracker | −5 (max −30) |
| High-risk data (`password`, `creditCard`, `ssn`) | −15 each |
| Medium-risk data (`email`, `phone`, `address`, `name`, `dateOfBirth`) | −5 each |
| High-risk permission (`camera`, `microphone`, `geolocation`, `location`) | −10 each |
| Medium-risk permission (`notifications`, `clipboard-read`, `clipboard-write`) | −5 each |
| Each tracking cookie (`cookieData.tracking`) | −3 (max −15) |
| Each third-party XHR/fetch host (`thirdPartyHosts`) | −1 (max −10) |

Score is clamped to `[0, 100]`.

**Message types received:**

| Type | Handler | What it does |
|---|---|---|
| `DATA_DETECTED` | `handleDataDetected` | Upserts domain record, increments globalStats |
| `TRACKERS_DETECTED` | `handleTrackersDetected` | Upserts trackers list, recounts unique trackers |
| `PERMISSION_REQUESTED` | `handlePermissionRequested` | Upserts permissions list |
| `GET_ALL_DATA` | inline | Returns `chrome.storage.local.get(null)` to popup |

**webNavigation.onCompleted** fires on every http/https top-level navigation. Records the
first visit to a domain (creates record with `visits=1`). On **every** navigation, scans
cookies via `chrome.cookies.getAll({ domain: hostname })`, classifies them using
`categorizeCookies()`, and stores the result as `record.cookieData`. Privacy score is
recalculated and the record is saved on each navigation.

---

### 4.4 `popup.html`

Fixed-width popup (`380px wide`, `420px–600px tall`, scrollable). Three sections:

1. **Header** — SVG shield logo, "Clear Data" button
2. **Your Digital Footprint** — 4-column stats grid (sites, trackers, data types, permissions)
3. **Most Shared Data** — tag cloud with per-type counts
4. **Website Activity** — scrollable list of per-site cards

---

### 4.5 `popup.js`

Sends `GET_ALL_DATA` to background on every open. Renders:
- `renderStats(stats)` — fills the 4 stat counters
- `renderDataTypes(dataTypeCounts)` — builds tag cloud, sorted by count desc
- `renderWebsites(domains)` — builds site cards sorted by `lastVisit` desc

Each site card shows:
- Domain name (truncated with ellipsis)
- Privacy score badge: green ≥70, amber ≥40, red <40
- Summary pills: data types, tracker count, permission count
- Tracker chip list (small badges, one per tracker name)
- Last visit timestamp

All user-supplied strings are HTML-escaped via `esc()` before insertion.

---

### 4.6 `details.html`

Per-site detail page navigated to from the popup when a site card is clicked.
Same `popup.css` stylesheet. Sections:

1. **Header** — back button (→ `popup.html`), domain name, privacy score badge
2. **Visit Summary** — first seen, last visit, total visits, last URL
3. **Privacy Score Breakdown** — deduction-by-deduction explanation of the score
4. **Shared Data** — each detected data type with a risk level tag
5. **Trackers Detected** — tracker name chips
6. **Permissions Requested** — each permission with a risk level tag

---

### 4.7 `details.js`

Reads `?domain=<hostname>` from `window.location.search`.
Fetches the record directly via `chrome.storage.local.get('domain_<hostname>')`.

Key functions:
- `buildDeductions(record)` — mirrors `calcPrivacyScore` logic to produce human-readable
  deduction rows (must be kept in sync with `background.js`)
- `renderScoreBreakdown`, `renderSharedData`, `renderTrackers`, `renderPermissions` — render
  each section; all strings go through `esc()`.

Back button navigates to `popup.html` via `window.location.href`.

> **Important:** `buildDeductions` duplicates the risk-classification sets from `background.js`.
> If score rules change in `background.js`, update `details.js` constants too.

---

### 4.6 `popup.css`

Dark GitHub-inspired theme (`#0d1117` background). Key design tokens:

| Token | Value | Usage |
|---|---|---|
| Background | `#0d1117` | body |
| Surface | `#161b22` | cards, header |
| Border | `#21262d` | all dividers |
| Text primary | `#e6edf3` | domain names |
| Text secondary | `#8b949e` | labels, pills |
| Text muted | `#484f58` | timestamps, count |
| Accent blue | `#58a6ff` | logo, stat values |
| Score good | `#52b788` on `#1b4332` | ≥70 |
| Score medium | `#f6ad55` on `#3d2b00` | 40–69 |
| Score poor | `#fc8181` on `#4a0f0f` | <40 |

---

## 5. Known Limitations

1. **XHR/fetch observer only** — `webRequest.onBeforeRequest` with type `xmlhttprequest` catches
   AJAX calls but not image/CSS/script resource loads to third-party domains. Script-tag trackers
   are still detected by `content.js`.
2. **`getRootDomain` is a 2-label split** — does not handle multi-part TLDs like `.co.uk`.
   `foo.co.uk` is detected as root `co.uk`, potentially grouping unrelated sites. Acceptable for
   an educational tool; a full public suffix list would fix this.
3. **Score is additive but not bounded per-type** — a site with 10 password fields entered would
   score −150, clamped to 0. Intentional but slightly unintuitive.
4. **Permission wrapping is best-effort** — some browsers or page contexts may prevent the
   `navigator.permissions.query` override.
5. **Icons are not bundled** — PNG icons must be manually generated (see §7).
6. **No options page** — no user-configurable settings yet.
7. **`webNavigation` + `content.js` double-count** — a domain visit can increment `visits`
   twice if both fire. Not a data-integrity issue (visits is informational only).

---

## 6. Planned Features (Prioritised)

### Tier 1 — High value, moderate effort
- [x] **Per-site detail view** — clicking a site card opens a full breakdown page showing
  individual tracker names, exact permissions requested, timestamps, and a deduction breakdown
  for the privacy score. Implemented as `details.html` + `details.js`; navigates within popup.
- [x] **Cookie scanner** — uses the `cookies` permission to enumerate and classify cookies
  per domain (session, persistent, tracking). `categorizeCookies()` in `background.js`
  classifies by name pattern. Scanning runs on every `webNavigation.onCompleted`. Tracking
  cookies shown in popup cards and detail view; factored into privacy score (−3 each, max −15).
- [x] **Third-party request monitor** — uses `chrome.webRequest.onBeforeRequest` (observe-only,
  type `xmlhttprequest`) to detect outbound XHR/fetch calls to different registered domains.
  Stores up to 30 unique root domains in `record.thirdPartyHosts[]`. Shown in popup card
  (`🌐 N third-party hosts`) and detail view chip list. Score deduction: −1 each, max −10.

### Tier 2 — Medium value
- [ ] **Alert badge** — display a count badge on the extension icon via
  `chrome.action.setBadgeText` when a new tracker or high-risk data type is detected on the
  current tab.
- [ ] **HTTPS/HTTP warning** — detect password or credit card fields on `http://` pages and
  warn the user.
- [ ] **Export report** — let the user download all collected data as a JSON file via a
  Blob + anchor click in the popup.
- [ ] **Per-site data deletion** — "Remove this site" button on each site card.
- [ ] **Data age pruning** — auto-delete records older than N days (configurable).

### Tier 3 — Stretch goals
- [ ] **Tracker blocking** — use `declarativeNetRequest` rules to optionally block known
  tracker endpoints. Needs a toggle in an options page.
- [ ] **Options page** (`options.html`) — configure: detection toggles, score thresholds,
  retention period, domain whitelist.
- [ ] **Fingerprinting detection** — flag canvas fingerprinting (`toDataURL`), WebGL renderer
  enumeration, and `AudioContext` fingerprinting via content script hooks.
- [ ] **Side panel** — replace the popup with `chrome.sidePanel` for persistent monitoring.
- [ ] **Score history** — store per-visit score snapshots to show trend charts per domain.

---

## 7. Setup & Loading

### Generate icons (one-time)
1. Open `icons/generate_icons.html` in Chrome
2. Click the download button for each size (16, 48, 128)
3. Save each file into `TraceShield/icons/` with the exact filename shown

### Load in Chrome
1. Go to `chrome://extensions`
2. Enable **Developer mode** (toggle, top-right)
3. Click **Load unpacked**
4. Select the `TraceShield/` folder (the one containing `manifest.json`)

### Reload after changes
- After editing `background.js`: click the refresh icon on the extension card in
  `chrome://extensions`
- After editing `content.js` or `popup.*`: reload the extension; also reload any open tabs
  for content script changes to take effect

---

## 8. Development Notes for Claude

- **Do not store raw input values** under any circumstances — only data type names.
- **Privacy score deductions are defined in `calcPrivacyScore` in `background.js`** — any
  changes to risk levels must be made there.
- **Storage keys** for domain records must use the `domain_` prefix. The popup and background
  both rely on `key.startsWith('domain_')` to enumerate records.
- **Message types are the contract** between content.js and background.js. If you add a new
  message type, update both files and document it in §4.3.
- **`popup.js` uses `innerHTML`** for performance — all user-derived strings must go through
  `esc()` before insertion to prevent XSS.
- **The extension has no build step** — all files are vanilla JS/HTML/CSS, loaded directly
  by Chrome. Do not introduce a bundler unless absolutely necessary.
- **MV3 service workers are ephemeral** — do not hold state in background.js module-level
  variables across sessions; always read from `chrome.storage.local`.
- When adding new tracker patterns to `content.js`, also update the tracker list in this
  file (§4.2) and in `MEMORY.md`.
