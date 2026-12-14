import { ADMIN_STRINGS } from './admin-i18n.mjs';

export function renderAdminHtml({ googleClientId = '', baseUrl = '' } = {}) {
  const safeGoogleId = JSON.stringify(String(googleClientId || ''));
  const safeBaseUrl = JSON.stringify(String(baseUrl || ''));
  const safeStrings = JSON.stringify(ADMIN_STRINGS).replace(/<\/script/gi, '<\\/script');
  return `<!doctype html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Form Study Cloud · פורטל משתמשים וניהול</title>
<style>
  :root {
    --bg: #f4f2ec;
    --panel: #ffffff;
    --ink: #1e2722;
    --muted: #5a655e;
    --line: #d8dacf;
    --green: #22543d;
    --green-dark: #193e2d;
    --gold: #a97319;
    --danger: #b43e2c;
    --radius: 10px;
    --sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    --mono: ui-monospace, SFMono-Regular, Consolas, monospace;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font: 14px/1.5 var(--sans);
    background: var(--bg);
    color: var(--ink);
  }
  header {
    background: var(--panel);
    border-bottom: 1px solid var(--line);
    padding: 14px 24px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
    font-weight: 700;
    font-size: 1.05rem;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    padding: 2px 9px;
    border-radius: 999px;
    font-size: .72rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: .04em;
    border: 1px solid var(--line);
    background: #f0f1eb;
    color: var(--muted);
  }
  .badge.pro { background: #edf3ec; border-color: #7ca58f; color: var(--green); }
  .badge.superadmin { background: #fbf1dc; border-color: #d6a84f; color: #7a4f0a; }
  .lang-switch {
    display: inline-flex;
    border: 1px solid #bec5ba;
    border-radius: 7px;
    overflow: hidden;
  }
  .lang-switch button {
    border: 0;
    border-radius: 0;
    padding: 6px 10px;
    font-size: .78rem;
    background: #fff;
  }
  .lang-switch button.active {
    background: var(--green);
    color: #fff;
  }
  .wrap { max-width: 1120px; margin: 24px auto; padding: 0 20px 48px; }
  .card {
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 18px 20px;
    margin-bottom: 16px;
  }
  .auth-box { max-width: 440px; margin: 48px auto; }
  h1, h2, h3 { margin: 0 0 10px; font-weight: 680; }
  h2 { font-size: 1.15rem; }
  h3 { font-size: .96rem; }
  p.muted { color: var(--muted); margin: 0 0 12px; font-size: .85rem; }
  .tabs {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    margin-bottom: 16px;
  }
  .tabs button, button {
    font: inherit;
    cursor: pointer;
    border-radius: 7px;
    border: 1px solid #bec5ba;
    background: #fff;
    color: var(--ink);
    padding: 8px 13px;
    font-weight: 600;
    font-size: .84rem;
  }
  button.primary { background: var(--green); border-color: var(--green); color: #fff; }
  button.primary:hover:not(:disabled) { background: var(--green-dark); }
  button.danger { border-color: #d9a198; color: var(--danger); background: #fdf5f3; }
  button.active { background: var(--green); border-color: var(--green); color: #fff; }
  button:disabled { opacity: .55; cursor: not-allowed; }
  label.field { display: grid; gap: 5px; margin-bottom: 12px; font-weight: 600; font-size: .82rem; }
  input, select, textarea {
    font: inherit;
    padding: 8px 10px;
    border: 1px solid #bec5ba;
    border-radius: 6px;
    background: #fff;
    color: var(--ink);
    width: 100%;
  }
  textarea { min-height: 76px; resize: vertical; }
  code, pre, input[type="email"], input[type="url"], input[type="password"], .ltr {
    direction: ltr;
    unicode-bidi: isolate;
  }
  #video-base-prompt, #el-vid-prompt { direction: ltr; unicode-bidi: isolate; }
  .grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  .grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 16px; }
  .stat {
    background: #f9f8f3;
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 12px 14px;
  }
  .stat span { display: block; font-size: .74rem; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; }
  .stat strong { font-size: 1.35rem; font-variant-numeric: tabular-nums; }
  table { width: 100%; border-collapse: collapse; font-size: .82rem; }
  th, td { text-align: start; padding: 9px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
  th { font-size: .72rem; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); background: #faf9f5; }
  code, pre { font-family: var(--mono); font-size: .78rem; background: #f2f3ee; border-radius: 5px; }
  pre { padding: 10px 12px; overflow-x: auto; border: 1px solid var(--line); }
  .notice {
    padding: 10px 14px;
    border-radius: 7px;
    margin-bottom: 14px;
    font-size: .84rem;
    border: 1px solid #96b9a5;
    background: #edf5ef;
    color: var(--green-dark);
  }
  .notice.err { border-color: #df9f95; background: #fdf1ef; color: #7e2215; }
  .media-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; }
  .media-item {
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 10px;
    background: #fafaf6;
    display: grid;
    gap: 8px;
  }
  .media-item img, .media-item video { width: 100%; border-radius: 6px; background: #141a17; }
  .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .row-between { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
  [hidden] { display: none !important; }
  @media (max-width: 720px) { .grid-2, .grid-3 { grid-template-columns: 1fr; } }
</style>
</head>
<body>
<header>
  <div class="brand">
    <span data-i18n="brandTitle">Form Study Cloud</span>
    <span id="hdr-plan" class="badge" hidden></span>
    <span id="hdr-role" class="badge superadmin" hidden></span>
  </div>
  <div class="row">
    <div class="lang-switch" role="group" aria-label="Language">
      <button id="lang-he" type="button" class="active" aria-pressed="true">עברית</button>
      <button id="lang-en" type="button" aria-pressed="false">EN</button>
    </div>
    <div id="hdr-user" class="row" hidden>
      <span id="hdr-email" class="muted ltr" style="margin:0"></span>
      <button id="btn-logout" type="button" data-i18n="signOut">התנתקות</button>
    </div>
  </div>
</header>

<div class="wrap">
  <div id="flash" class="notice" hidden></div>

  <!-- AUTH VIEW -->
  <section id="auth-view" class="card auth-box">
    <div class="tabs">
      <button id="auth-tab-login" type="button" class="active" data-i18n="tabAuthLogin">התחברות</button>
      <button id="auth-tab-signup" type="button" data-i18n="tabAuthSignup">יצירת חשבון</button>
    </div>
    <h2 id="auth-heading" data-i18n="authHeadingLogin">חיבור חשבון ה־Skill</h2>
    <p class="muted" data-i18n="authSubtitle"></p>
    <form id="auth-form">
      <label id="name-field" class="field" hidden><span data-i18n="fieldFullName"></span><input id="inp-name" type="text" data-i18n-placeholder="phFullName"></label>
      <label class="field"><span data-i18n="fieldEmail"></span><input id="inp-email" type="email" required data-i18n-placeholder="phEmail"></label>
      <label class="field"><span data-i18n="fieldPassword"></span><input id="inp-password" type="password" required minlength="6" data-i18n-placeholder="phPassword"></label>
      <div class="row">
        <button id="auth-submit" type="submit" class="primary" style="width:100%" data-i18n="btnLogin"></button>
      </div>
    </form>
    <hr style="border:0;border-top:1px solid var(--line);margin:16px 0">
    <button id="btn-google-connect" type="button" style="width:100%" data-i18n="btnGoogleConnect"></button>
    <div id="google-id-wrap" style="margin-top:10px" hidden>
      <label class="field"><span data-i18n="fieldGoogleIdToken"></span><input id="inp-google-id" type="text" class="ltr" data-i18n-placeholder="phGoogleIdToken"></label>
      <button id="btn-google-id-submit" type="button" style="width:100%" data-i18n="btnVerifyGoogleToken"></button>
    </div>
  </section>

  <!-- DASHBOARD VIEW -->
  <section id="dash-view" hidden>
    <div class="tabs" id="nav-tabs">
      <button type="button" data-tab="logs" class="active" data-i18n="navLogs"></button>
      <button type="button" data-tab="tokens" data-i18n="navTokens"></button>
      <button type="button" data-tab="pro" data-i18n="navPro"></button>
      <button type="button" data-tab="superadmin" id="tab-btn-superadmin" hidden data-i18n="navSuperadmin"></button>
    </div>

    <!-- TAB: LOGS -->
    <div id="tab-logs">
      <div class="stats">
        <div class="stat"><span data-i18n="statPlan"></span><strong id="stat-plan">Free</strong></div>
        <div class="stat"><span data-i18n="statLogs"></span><strong id="stat-logs">0</strong></div>
        <div class="stat"><span data-i18n="statExports"></span><strong id="stat-exports">0</strong></div>
        <div class="stat"><span data-i18n="statMedia"></span><strong id="stat-media">0</strong></div>
      </div>
      <div class="card">
        <div class="row-between" style="margin-bottom:10px">
          <div>
            <h2><span data-i18n="logsTitle"></span> <span class="badge" data-i18n="logsBadgeFree"></span></h2>
            <p class="muted" style="margin:0" data-i18n="logsSubtitle"></p>
          </div>
          <div class="row">
            <select id="log-scope" style="width:auto" hidden>
              <option value="mine" data-i18n="scopeMine"></option>
              <option value="all" data-i18n="scopeAll"></option>
            </select>
            <button id="btn-refresh-logs" type="button" data-i18n="btnRefresh"></button>
          </div>
        </div>
        <div style="overflow-x:auto">
          <table>
            <thead>
              <tr>
                <th data-i18n="thTime"></th>
                <th data-i18n="thUser"></th>
                <th data-i18n="thEvent"></th>
                <th data-i18n="thProjectBrand"></th>
                <th data-i18n="thDimsCounts"></th>
                <th data-i18n="thStyleSecs"></th>
              </tr>
            </thead>
            <tbody id="logs-tbody"></tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- TAB: TOKENS -->
    <div id="tab-tokens" hidden>
      <div class="card">
        <div class="row-between">
          <div>
            <h2 data-i18n="tokensTitle"></h2>
            <p class="muted" data-i18n="tokensSubtitle"></p>
          </div>
          <button id="btn-new-token" type="button" class="primary" data-i18n="btnNewToken"></button>
        </div>
        <div id="new-token-box" class="notice" hidden style="margin-top:10px">
          <div><strong data-i18n="newTokenSaveWarning"></strong> <code id="new-token-val"></code></div>
          <pre id="new-token-cmd" style="margin-top:8px"></pre>
        </div>
        <table>
          <thead>
            <tr>
              <th data-i18n="thLabel"></th>
              <th data-i18n="thPrefix"></th>
              <th data-i18n="thCreated"></th>
              <th data-i18n="thLastUsed"></th>
              <th data-i18n="thAction"></th>
            </tr>
          </thead>
          <tbody id="tokens-tbody"></tbody>
        </table>
      </div>
    </div>

    <!-- TAB: PRO PLAN & AI STUDIO -->
    <div id="tab-pro" hidden>
      <div id="upgrade-card" class="card">
        <div class="row-between">
          <div>
            <h2><span data-i18n="accountPlanHeading"></span> <span id="plan-heading">Free</span></h2>
            <p class="muted" id="plan-desc" data-i18n="planDesc"></p>
          </div>
          <div class="row">
            <button id="btn-upgrade-pro" type="button" class="primary" data-i18n="btnUpgradePro"></button>
            <button id="btn-downgrade-free" type="button" class="danger" hidden data-i18n="btnDowngradeFree"></button>
          </div>
        </div>
      </div>

      <div id="mirrored-media-card" class="card">
        <div class="row-between" style="margin-bottom:10px">
          <div>
            <h2 data-i18n="mirroredMediaTitle"></h2>
            <p class="muted" style="margin:0" data-i18n="mirroredMediaSubtitle"></p>
          </div>
          <div class="row">
            <select id="jobs-kind-filter" style="width:auto">
              <option value="" data-i18n="mirroredFilterAll"></option>
              <option value="image" data-i18n="mirroredFilterImages"></option>
              <option value="video" data-i18n="mirroredFilterVideos"></option>
            </select>
            <select id="jobs-scope-filter" style="width:auto" hidden>
              <option value="mine" data-i18n="mirroredScopeMine"></option>
              <option value="all" data-i18n="mirroredScopeAll"></option>
            </select>
            <button id="btn-refresh-jobs" type="button" data-i18n="btnRefreshJobs"></button>
          </div>
        </div>
        <p id="jobs-counts" class="muted"></p>
        <div id="jobs-grid" class="media-grid" style="margin-top:10px"></div>
      </div>
    </div>

    <!-- TAB: SUPERADMIN ONLY -->
    <div id="tab-superadmin" hidden>
      <div class="card">
        <h2><span data-i18n="superElTitle"></span> <span class="badge superadmin" data-i18n="superElBadge"></span></h2>
        <p class="muted" data-i18n="superElDesc"></p>
        <form id="el-form">
          <div class="grid-2">
            <label class="field"><span><span data-i18n="fieldElApiKey"></span> <small id="el-key-mask" class="muted"></small></span><input id="el-apikey" type="password" data-i18n-placeholder="phElApiKey"></label>
            <label class="field"><span data-i18n="fieldElBaseUrl"></span><input id="el-baseurl" type="url" required placeholder="https://api.elevenlabs.io"></label>
          </div>
          <div class="grid-2">
            <label class="field"><span data-i18n="fieldElImgModel"></span><input id="el-img-model" type="text" required class="ltr" placeholder="gpt-image-2"></label>
            <label class="field"><span data-i18n="fieldElVidModel"></span><input id="el-vid-model" type="text" required class="ltr" placeholder="kling-4.0-edit"></label>
          </div>
          <div class="grid-2">
            <label class="field"><span data-i18n="fieldElAspect"></span><input id="el-aspect" type="text" class="ltr" value="16:9"></label>
            <label class="field"><span data-i18n="fieldElDur"></span><input id="el-dur" type="number" min="2" max="15" value="5"></label>
          </div>
          <label class="field"><span data-i18n="fieldElVidPrompt"></span>
            <textarea id="el-vid-prompt" style="min-height:115px"></textarea>
          </label>
          <div id="el-style-prompts"></div>
          <button type="submit" class="primary" data-i18n="btnSaveElConfig"></button>
        </form>
      </div>

      <div class="card">
        <div class="row-between" style="margin-bottom:10px">
          <h2 data-i18n="usersTitle"></h2>
          <button id="btn-refresh-users" type="button" data-i18n="btnRefreshUsers"></button>
        </div>
        <div style="overflow-x:auto">
          <table>
            <thead>
              <tr>
                <th data-i18n="thEmail"></th>
                <th data-i18n="thName"></th>
                <th data-i18n="thProvider"></th>
                <th data-i18n="thPlan"></th>
                <th data-i18n="thRole"></th>
                <th data-i18n="thActions"></th>
              </tr>
            </thead>
            <tbody id="users-tbody"></tbody>
          </table>
        </div>
      </div>
    </div>
  </section>
</div>

<script>
const GOOGLE_CLIENT_ID = ${safeGoogleId};
const PUBLIC_BASE_URL = ${safeBaseUrl};
const STRINGS = ${safeStrings};
const apiOrigin = PUBLIC_BASE_URL || window.location.origin;

let currentLang = localStorage.getItem('fvs_admin_lang') === 'en' ? 'en' : 'he';
let sessionToken = localStorage.getItem('fvs_session') || '';
let currentUser = null;
let authMode = 'login';
let mediaStyles = {};
let selectedStyleJob = null;
let lastElKeyInfo = null;

const $ = id => document.getElementById(id);

function t(key, vars) {
  const dict = STRINGS[currentLang] || STRINGS.he;
  let s = dict[key] !== undefined ? dict[key] : ((STRINGS.en && STRINGS.en[key]) || key);
  if (vars) {
    for (const k of Object.keys(vars)) {
      s = s.split('{' + k + '}').join(String(vars[k]));
    }
  }
  return s;
}

function syncUserBadges() {
  if (!currentUser) return;
  const isPro = currentUser.plan === 'pro' || currentUser.role === 'superadmin';
  const isSuper = currentUser.role === 'superadmin';
  const planLabel = isPro ? t('planPro') : t('planFree');
  $('hdr-plan').textContent = planLabel;
  $('hdr-plan').className = isPro ? 'badge pro' : 'badge';
  $('hdr-role').textContent = t('roleSuperadmin');
  $('stat-plan').textContent = planLabel;
  $('plan-heading').textContent = planLabel;
}

function applyLang(nextLang, refreshViews) {
  currentLang = nextLang === 'en' ? 'en' : 'he';
  localStorage.setItem('fvs_admin_lang', currentLang);
  document.documentElement.lang = currentLang;
  document.documentElement.dir = currentLang === 'he' ? 'rtl' : 'ltr';
  document.title = t('pageTitle');
  $('lang-he').classList.toggle('active', currentLang === 'he');
  $('lang-he').setAttribute('aria-pressed', String(currentLang === 'he'));
  $('lang-en').classList.toggle('active', currentLang === 'en');
  $('lang-en').setAttribute('aria-pressed', String(currentLang === 'en'));

  for (const el of document.querySelectorAll('[data-i18n]')) {
    el.textContent = t(el.dataset.i18n);
  }
  for (const el of document.querySelectorAll('[data-i18n-html]')) {
    el.innerHTML = t(el.dataset.i18nHtml);
  }
  for (const el of document.querySelectorAll('[data-i18n-placeholder]')) {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  }

  setAuthMode(authMode);
  syncUserBadges();
  if (lastElKeyInfo) {
    $('el-key-mask').textContent = lastElKeyInfo.hasApiKey
      ? t('elKeySaved', { masked: lastElKeyInfo.apiKeyMasked })
      : t('elKeyNotConfigured');
  }

  if (refreshViews && currentUser) {
    const activeTabBtn = $('nav-tabs').querySelector('button.active');
    const activeTab = activeTabBtn ? activeTabBtn.dataset.tab : 'logs';
    if (activeTab === 'logs') loadLogs().catch(() => {});
    if (activeTab === 'tokens') loadTokens().catch(() => {});
    if (activeTab === 'pro') loadJobs().catch(() => {});
    if (activeTab === 'superadmin') Promise.all([loadElevenLabsConfig(), loadUsers()]).catch(() => {});
  }
}

$('lang-he').onclick = () => applyLang('he', true);
$('lang-en').onclick = () => applyLang('en', true);

const showFlash = (msg, err = false) => {
  const el = $('flash');
  if (!msg) { el.hidden = true; return; }
  el.textContent = msg;
  el.className = err ? 'notice err' : 'notice';
  el.hidden = false;
};

async function api(path, opts = {}) {
  const headers = { 'content-type': 'application/json', ...(opts.headers || {}) };
  if (sessionToken) headers.authorization = 'Bearer ' + sessionToken;
  const res = await fetch(path, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ('Request failed (' + res.status + ')'));
  return data;
}

// Handle OAuth hash callback (#session=...)
if (window.location.hash.includes('session=')) {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const tok = params.get('session');
  if (tok) {
    sessionToken = tok;
    localStorage.setItem('fvs_session', tok);
  }
  history.replaceState(null, '', window.location.pathname);
}

function setAuthMode(mode) {
  authMode = mode;
  $('auth-tab-login').classList.toggle('active', mode === 'login');
  $('auth-tab-signup').classList.toggle('active', mode === 'signup');
  $('name-field').hidden = mode !== 'signup';
  $('auth-submit').textContent = mode === 'signup' ? t('btnSignup') : t('btnLogin');
  $('auth-heading').textContent = mode === 'signup' ? t('authHeadingSignup') : t('authHeadingLogin');
}
$('auth-tab-login').onclick = () => setAuthMode('login');
$('auth-tab-signup').onclick = () => setAuthMode('signup');

$('auth-form').onsubmit = async e => {
  e.preventDefault();
  showFlash('');
  try {
    const endpoint = authMode === 'signup' ? '/v1/auth/signup' : '/v1/auth/login';
    const body = {
      email: $('inp-email').value.trim(),
      password: $('inp-password').value,
      name: $('inp-name').value.trim(),
      createSkillToken: true
    };
    const res = await api(endpoint, { method: 'POST', body: JSON.stringify(body) });
    sessionToken = res.sessionToken;
    localStorage.setItem('fvs_session', sessionToken);
    await loadDashboard();
    if (res.skillToken) showNewToken(res.skillToken);
    showFlash(t('flashSignedIn'));
  } catch (err) {
    showFlash(err.message, true);
  }
};

$('btn-google-connect').onclick = () => {
  if (GOOGLE_CLIENT_ID) {
    window.location.href = '/v1/auth/google/start';
  } else {
    $('google-id-wrap').hidden = !$('google-id-wrap').hidden;
    showFlash(t('flashGoogleMissing'), false);
  }
};

$('btn-google-id-submit').onclick = async () => {
  showFlash('');
  try {
    const res = await api('/v1/auth/google', {
      method: 'POST',
      body: JSON.stringify({ idToken: $('inp-google-id').value.trim(), createSkillToken: true })
    });
    sessionToken = res.sessionToken;
    localStorage.setItem('fvs_session', sessionToken);
    await loadDashboard();
    if (res.skillToken) showNewToken(res.skillToken);
    showFlash(t('flashGoogleConnected'));
  } catch (err) {
    showFlash(err.message, true);
  }
};

$('btn-logout').onclick = () => {
  sessionToken = '';
  currentUser = null;
  lastElKeyInfo = null;
  localStorage.removeItem('fvs_session');
  $('auth-view').hidden = false;
  $('dash-view').hidden = true;
  $('hdr-user').hidden = true;
  $('hdr-plan').hidden = true;
  $('hdr-role').hidden = true;
  showFlash(t('flashSignedOut'));
};

for (const btn of $('nav-tabs').querySelectorAll('button[data-tab]')) {
  btn.onclick = () => {
    const key = btn.dataset.tab;
    for (const b of $('nav-tabs').querySelectorAll('button[data-tab]')) {
      b.classList.toggle('active', b === btn);
      $('tab-' + b.dataset.tab).hidden = b !== btn;
    }
    if (key === 'logs') loadLogs();
    if (key === 'tokens') loadTokens();
    if (key === 'pro') loadJobs();
    if (key === 'superadmin') { loadElevenLabsConfig(); loadUsers(); }
  };
}

function showNewToken(rawToken) {
  $('new-token-val').textContent = rawToken;
  $('new-token-cmd').textContent = 'node tools/connect.mjs --api ' + apiOrigin + ' --token ' + rawToken;
  $('new-token-box').hidden = false;
}

async function loadLogs() {
  const scope = $('log-scope').value || 'mine';
  const data = await api('/v1/logs?scope=' + encodeURIComponent(scope));
  const list = data.logs || [];
  $('stat-logs').textContent = String(list.length);
  $('stat-exports').textContent = String(list.filter(x => x.eventType === 'export_html').length);
  $('stat-media').textContent = String(list.filter(x => String(x.eventType || '').startsWith('media_')).length);
  const tb = $('logs-tbody');
  tb.replaceChildren();
  if (!list.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 6;
    td.className = 'muted';
    td.textContent = t('noLogsYet');
    tr.append(td);
    tb.append(tr);
    return;
  }
  for (const item of list) {
    const tr = document.createElement('tr');
    const dims = item.dimensions ? (item.dimensions.width + '×' + item.dimensions.depth + '×' + item.dimensions.height + 'mm') : '—';
    const counts = [
      item.partCount != null ? item.partCount + t('partsSuffix') : '',
      item.jointCount != null ? item.jointCount + t('jointsSuffix') : ''
    ].filter(Boolean).join(', ');
    const styleTxt = [item.teaserStyle, item.teaserSeconds ? item.teaserSeconds + t('secsSuffix') : ''].filter(Boolean).join(' · ') || '—';
    const cells = [
      (item.createdAt || '').replace('T', ' ').slice(0, 19),
      item.userEmail || item.userId,
      item.eventType || 'generation',
      [item.projectName, item.brandName].filter(Boolean).join(' · ') || '—',
      [dims, counts].filter(Boolean).join(' · '),
      styleTxt
    ];
    for (const c of cells) {
      const td = document.createElement('td');
      td.textContent = c;
      tr.append(td);
    }
    tb.append(tr);
  }
}

async function loadTokens() {
  const data = await api('/v1/tokens');
  const tb = $('tokens-tbody');
  tb.replaceChildren();
  for (const tok of data.tokens || []) {
    const tr = document.createElement('tr');
    for (const val of [
      tok.label || t('tokenDefaultLabel'),
      tok.prefix,
      (tok.createdAt || '').slice(0, 10),
      tok.revokedAt ? t('tokenRevoked') : (tok.lastUsedAt || t('tokenNeverUsed')).slice(0, 16)
    ]) {
      const td = document.createElement('td');
      td.textContent = val;
      tr.append(td);
    }
    const tdAct = document.createElement('td');
    if (!tok.revokedAt) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'danger';
      btn.textContent = t('btnRevoke');
      btn.onclick = async () => {
        await api('/v1/tokens/' + encodeURIComponent(tok.tokenId), { method: 'DELETE' });
        await loadTokens();
        showFlash(t('flashTokenRevoked'));
      };
      tdAct.append(btn);
    }
    tr.append(tdAct);
    tb.append(tr);
  }
}

$('btn-new-token').onclick = async () => {
  try {
    const res = await api('/v1/tokens', { method: 'POST', body: JSON.stringify({ label: 'Skill CLI (' + new Date().toISOString().slice(0, 10) + ')' }) });
    showNewToken(res.rawToken);
    await loadTokens();
    showFlash(t('flashTokenCreated'));
  } catch (err) { showFlash(err.message, true); }
};

$('btn-refresh-logs').onclick = () => loadLogs().catch(e => showFlash(e.message, true));

$('btn-upgrade-pro').onclick = async () => {
  try {
    await api('/v1/billing/upgrade', { method: 'POST', body: JSON.stringify({ plan: 'pro' }) });
    await loadDashboard();
    showFlash(t('flashUpgradedPro'));
  } catch (err) { showFlash(err.message, true); }
};

$('btn-downgrade-free').onclick = async () => {
  try {
    await api('/v1/billing/downgrade', { method: 'POST' });
    await loadDashboard();
    showFlash(t('flashDowngradedFree'));
  } catch (err) { showFlash(err.message, true); }
};

function renderJobPreview(job) {
  const frag = document.createDocumentFragment();
  if (job.outputUrl) {
    if (job.kind === 'video') {
      const vid = document.createElement('video');
      vid.controls = true;
      vid.src = job.outputUrl;
      frag.append(vid);
    } else {
      const img = document.createElement('img');
      img.src = job.outputUrl;
      img.alt = job.variantLabel || job.projectName || t('furnitureDefault');
      frag.append(img);
    }
    const link = document.createElement('a');
    link.href = job.outputUrl;
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = t('openDownloadOutput');
    frag.append(link);
  }
  return frag;
}

async function loadJobs() {
  const kind = $('jobs-kind-filter') ? $('jobs-kind-filter').value : '';
  const scope = $('jobs-scope-filter') ? $('jobs-scope-filter').value : 'mine';
  const qs = new URLSearchParams();
  if (kind) qs.set('kind', kind);
  if (scope === 'all' && currentUser && currentUser.role === 'superadmin') qs.set('scope', 'all');
  const suffix = qs.toString() ? '?' + qs.toString() : '';
  const data = await api('/v1/media/jobs' + suffix);
  const jobs = data.jobs || [];
  const counts = data.counts || {
    total: jobs.length,
    images: jobs.filter(j => j.kind === 'image' || j.kind === 'style_image').length,
    videos: jobs.filter(j => j.kind === 'video').length
  };
  if ($('jobs-counts')) {
    $('jobs-counts').textContent = t('mirroredCounts', counts);
  }

  const grid = $('jobs-grid');
  grid.replaceChildren();
  if (!jobs.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = t('mirroredEmpty');
    grid.append(empty);
    return;
  }
  for (const job of jobs) {
    const box = document.createElement('div');
    box.className = 'media-item';
    if (job.selected) {
      box.style.borderColor = 'var(--green)';
      box.style.background = '#edf5ef';
    }
    const head = document.createElement('div');
    head.className = 'row-between';
    const strong = document.createElement('strong');
    strong.textContent = job.kind.toUpperCase() + (job.variantLabel ? ' · ' + job.variantLabel : ' · ' + (job.style || 'showcase'));
    const status = document.createElement('span');
    status.className = job.selected ? 'badge pro' : 'badge';
    status.textContent = job.selected ? t('badgeSelectedPrefix') + (job.status || 'pending') : (job.status || 'pending');
    head.append(strong, status);
    const p = document.createElement('p');
    p.className = 'muted';
    p.style.margin = '0';
    const ownerTxt = scope === 'all' && job.userEmail ? job.userEmail + ' · ' : '';
    const dateTxt = job.createdAt ? ' · ' + job.createdAt.replace('T', ' ').slice(0, 16) : '';
    p.textContent = ownerTxt + (job.projectName || t('furnitureDefault')) + ' · ' + t('modelPrefix') + (job.modelId || '—') + dateTxt;
    box.append(head, p, renderJobPreview(job));
    if (job.status !== 'completed' && job.status !== 'failed') {
      const pollBtn = document.createElement('button');
      pollBtn.type = 'button';
      pollBtn.textContent = t('btnCheckStatus');
      pollBtn.onclick = async () => {
        await api('/v1/media/jobs/' + encodeURIComponent(job.jobId));
        await loadJobs();
      };
      box.append(pollBtn);
    }
    grid.append(box);
  }
}

$('btn-refresh-jobs').onclick = () => loadJobs().catch(e => showFlash(e.message, true));
$('jobs-kind-filter').onchange = () => loadJobs().catch(e => showFlash(e.message, true));
$('jobs-scope-filter').onchange = () => loadJobs().catch(e => showFlash(e.message, true));

async function loadElevenLabsConfig() {
  if (currentUser?.role !== 'superadmin') return;
  const cfg = await api('/v1/admin/elevenlabs');
  lastElKeyInfo = { hasApiKey: cfg.hasApiKey, apiKeyMasked: cfg.apiKeyMasked };
  $('el-key-mask').textContent = cfg.hasApiKey
    ? t('elKeySaved', { masked: cfg.apiKeyMasked })
    : t('elKeyNotConfigured');
  $('el-baseurl').value = cfg.baseUrl || 'https://api.elevenlabs.io';
  $('el-img-model').value = cfg.imageModelId || '';
  $('el-vid-model').value = cfg.videoModelId || 'kling-4.0-edit';
  $('el-aspect').value = cfg.defaultAspectRatio || '16:9';
  $('el-dur').value = String(cfg.defaultDurationSec || 5);
  $('el-vid-prompt').value = cfg.videoEditPrompt || '';
  const host = $('el-style-prompts');
  host.replaceChildren();
  for (const [id, item] of Object.entries(cfg.stylePrompts || {})) {
    const lab = document.createElement('label');
    lab.className = 'field';
    lab.textContent = t('stylePromptLabelPrefix', { label: item.label || id, id });
    const ta = document.createElement('textarea');
    ta.dataset.styleId = id;
    ta.dataset.styleLabel = item.label || id;
    ta.value = item.prompt || '';
    lab.append(ta);
    host.append(lab);
  }
}

$('el-form').onsubmit = async e => {
  e.preventDefault();
  showFlash('');
  try {
    const stylePrompts = {};
    for (const ta of $('el-style-prompts').querySelectorAll('textarea')) {
      stylePrompts[ta.dataset.styleId] = { label: ta.dataset.styleLabel, prompt: ta.value.trim() };
    }
    const payload = {
      baseUrl: $('el-baseurl').value.trim(),
      imageModelId: $('el-img-model').value.trim(),
      videoModelId: $('el-vid-model').value.trim(),
      videoEditPrompt: $('el-vid-prompt').value.trim(),
      defaultAspectRatio: $('el-aspect').value.trim(),
      defaultDurationSec: Number($('el-dur').value) || 5,
      stylePrompts
    };
    if ($('el-apikey').value.trim()) payload.apiKey = $('el-apikey').value.trim();
    await api('/v1/admin/elevenlabs', { method: 'PUT', body: JSON.stringify(payload) });
    $('el-apikey').value = '';
    await loadElevenLabsConfig();
    showFlash(t('flashSavedElConfig'));
  } catch (err) {
    showFlash(err.message, true);
  }
};

async function loadUsers() {
  if (currentUser?.role !== 'superadmin') return;
  const data = await api('/v1/admin/users');
  const tb = $('users-tbody');
  tb.replaceChildren();
  for (const u of data.users || []) {
    const tr = document.createElement('tr');
    const roleLabel = u.role === 'superadmin' ? t('roleSuperadmin') : t('roleUser');
    const planLabel = u.plan === 'pro' ? t('planPro') : t('planFree');
    for (const val of [u.email, u.name || '—', u.authProvider || 'password', planLabel, roleLabel]) {
      const td = document.createElement('td');
      td.textContent = val;
      tr.append(td);
    }
    const tdAct = document.createElement('td');
    const togglePlan = document.createElement('button');
    togglePlan.type = 'button';
    togglePlan.textContent = u.plan === 'pro' ? t('btnSetFree') : t('btnSetPro');
    togglePlan.onclick = async () => {
      await api('/v1/admin/users/' + encodeURIComponent(u.userId), {
        method: 'PATCH',
        body: JSON.stringify({ plan: u.plan === 'pro' ? 'free' : 'pro' })
      });
      await loadUsers();
    };
    tdAct.append(togglePlan);
    tr.append(tdAct);
    tb.append(tr);
  }
}

$('btn-refresh-users').onclick = () => loadUsers().catch(e => showFlash(e.message, true));

async function loadDashboard() {
  const me = await api('/v1/auth/me');
  currentUser = me.user;
  $('auth-view').hidden = true;
  $('dash-view').hidden = false;
  $('hdr-user').hidden = false;
  $('hdr-email').textContent = currentUser.email;
  const isPro = currentUser.plan === 'pro' || currentUser.role === 'superadmin';
  const isSuper = currentUser.role === 'superadmin';

  $('hdr-plan').hidden = false;
  $('hdr-role').hidden = !isSuper;
  syncUserBadges();

  $('btn-upgrade-pro').hidden = isPro;
  $('btn-downgrade-free').hidden = !isPro || isSuper;
  $('tab-btn-superadmin').hidden = !isSuper;
  $('log-scope').hidden = !isSuper;
  if ($('jobs-scope-filter')) $('jobs-scope-filter').hidden = !isSuper;

  await loadLogs();
}

applyLang(currentLang, false);
if (sessionToken) {
  loadDashboard().catch(() => {
    sessionToken = '';
    localStorage.removeItem('fvs_session');
  });
}
</script>
</body>
</html>`;
}
