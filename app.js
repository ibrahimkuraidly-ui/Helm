// Helm — Personal Finance PWA
const SUPABASE_URL = 'https://ulrdmnzeoswlzuyxxzbx.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVscmRtbnplb3N3bHp1eXh4emJ4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzE5NDAxMzUsImV4cCI6MjA4NzUxNjEzNX0.yY_tFKzYyoW49PQ0ETjFD-Nr9wjoLYjBUvTti-15LWU';

const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'helm-auth' }
});

let authToken = null;
let currentUserId = null;
let _currentApp = 'finance';
let _privacyMode = false;
let _workoutWeek = null;
let _workoutDay = null;
let _exerciseHistory = [];
let _txnCache = [];
let _incomeTxnCache = [];
let _cardBalanceCache = null;
let _catCorrectionsLoaded = false;
let _txnSpendingChart = null;
const _tabLastLoad = {};
const _tabLoadedMonth = {}; // which month each finance tab last showed

const ACCOUNT_TYPES = ['401k','Roth IRA','Traditional IRA','Brokerage','HSA','Crypto','Savings Bond','Other'];

// ─── Daily Quote ─────────────────────────────────────────────────────────────

const DAILY_QUOTES = [
  'Small steps, big wealth.',
  'Save today, live better.',
  'Every dollar counts.',
  'Budget now, freedom later.',
  'Your future self thanks you.',
  'Wealth is built daily.',
  'Spend with intention.',
  'Goals don\'t wait.',
  'Track it to stack it.',
  'Discipline today, options tomorrow.',
  'Invest in yourself.',
  'Make money work for you.',
  'Progress, not perfection.',
  'Rich is a mindset first.',
  'Consistency wins.',
  'Know where it goes.',
  'Build wealth, not debt.',
  'Save first, spend the rest.',
  'Dream big, plan smart.',
  'Control your money.',
  'Decide. Act. Repeat.',
  'Small cuts, big gains.',
  'Money saved is power.',
  'Stay the course.',
  'Habits shape wealth.',
  'Think long term.',
  'Automate good habits.',
  'Patience compounds wealth.',
  'Debt-free is freedom.',
  'Own your choices.',
  'Winners track spending.',
  'Keep going.',
  'One budget at a time.',
  'Today\'s savings, tomorrow\'s options.',
  'Earn more, spend less.',
  'Time in market beats timing.',
  'A goal without a plan is a wish.',
  'Slow and steady builds wealth.',
  'Financial clarity is freedom.',
  'Spend less than you earn.',
  'Invest before you spend.',
  'Make it automatic.',
  'Net worth over net image.',
  'Cut waste, not joy.',
  'Every cent has a job.',
  'Future you is watching.',
  'Start before you\'re ready.',
  'One decision at a time.',
  'Money follows attention.',
  'Done is better than perfect.',
];

function setDailyQuote() {
  const start = new Date(new Date().getFullYear(), 0, 0);
  const dayOfYear = Math.floor((new Date() - start) / 86400000);
  const quote = DAILY_QUOTES[dayOfYear % DAILY_QUOTES.length];
  const el = document.getElementById('daily-quote');
  if (el) el.textContent = quote;
}

// ─── Privacy Mode ────────────────────────────────────────────────────────────

const EYE_OPEN = `<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
const EYE_OFF  = `<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;

function privVal(str) { return _privacyMode ? '••••' : str; }

function togglePrivacy() {
  _privacyMode = !_privacyMode;
  localStorage.setItem('helm-privacy', _privacyMode ? '1' : '0');
  updatePrivacyBtn();
  const activeTab = document.querySelector('.tab.active')?.dataset.tab;
  if (activeTab) loadPage(activeTab);
}

function updatePrivacyBtn() {
  const btn = document.getElementById('privacy-btn');
  if (!btn) return;
  btn.innerHTML = _privacyMode ? EYE_OFF : EYE_OPEN;
  btn.classList.toggle('active', _privacyMode);
}

// ─── Auth ────────────────────────────────────────────────────────────────────

async function initAuth() {
  const { data: { session } } = await sb.auth.getSession();
  if (session) {
    authToken = session.access_token;
    currentUserId = session.user.id;
    showApp();
  } else {
    showLogin();
  }
  sb.auth.onAuthStateChange((event, session) => {
    if (session) {
      authToken = session.access_token;
      currentUserId = session.user.id;
    } else {
      authToken = null;
      currentUserId = null;
      showLogin();
    }
  });
}

function showLogin() {
  document.getElementById('login-screen').classList.remove('hidden');
  document.getElementById('app-header').style.display = 'none';
  document.getElementById('tab-bar-finance').style.display = 'none';
  document.getElementById('tab-bar-invest').style.display = 'none';
  document.getElementById('tab-bar-health').style.display = 'none';
  document.getElementById('content').style.display = 'none';
  ['workout-fab'].forEach(id => { const f = document.getElementById(id); if (f) f.style.display = 'none'; });
}

function showApp() {
  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('app-header').style.display = '';
  document.getElementById('content').style.display = '';
  document.getElementById('header-right').innerHTML =
    `<button class="privacy-btn" id="settings-btn" onclick="openSettings()" aria-label="Settings">${GEAR_ICON}</button>
     <button id="privacy-btn" class="privacy-btn" onclick="togglePrivacy()" aria-label="Hide amounts"></button>
     <button class="logout-btn" onclick="doLogout()">Logout</button>`;
  setDailyQuote();
  _privacyMode = localStorage.getItem('helm-privacy') === '1';
  updatePrivacyBtn();
  const savedApp = localStorage.getItem('helm-app') || 'finance';
  _currentApp = savedApp;
  document.getElementById('tab-bar-finance').style.display = savedApp === 'finance' ? '' : 'none';
  document.getElementById('tab-bar-invest').style.display = savedApp === 'invest' ? '' : 'none';
  document.getElementById('tab-bar-health').style.display = 'none';
  // Force correct icon-only content (guards against stale cached HTML)
  document.getElementById('opt-finance').innerHTML = '$';
  document.getElementById('opt-invest').innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/></svg>`;
  document.getElementById('opt-health').innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`;
  document.getElementById('opt-finance').classList.toggle('active', savedApp === 'finance');
  document.getElementById('opt-invest').classList.toggle('active', savedApp === 'invest');
  document.getElementById('opt-health').classList.toggle('active', savedApp === 'health');
  const savedTab = savedApp === 'invest'
    ? (localStorage.getItem('helm-invest-tab')  || 'portfolio')
    : savedApp === 'health'
    ? 'workout'
    : (localStorage.getItem('helm-finance-tab') || 'dashboard');
  activateTab(savedTab);
  setTimeout(checkMonthRollover, 2500);
  setTimeout(migrateAndLoadWeight, 800);
}

function toggleAppSwitcher() {
  document.getElementById('app-switcher').classList.toggle('hidden');
}

function switchApp(app) {
  ['workout-fab'].forEach(id => { const f = document.getElementById(id); if (f) f.style.display = 'none'; });
  _currentApp = app;
  localStorage.setItem('helm-app', app);
  document.getElementById('app-switcher').classList.add('hidden');
  document.getElementById('opt-finance').classList.toggle('active', app === 'finance');
  document.getElementById('opt-invest').classList.toggle('active', app === 'invest');
  document.getElementById('opt-health').classList.toggle('active', app === 'health');
  document.getElementById('tab-bar-finance').style.display = app === 'finance' ? '' : 'none';
  document.getElementById('tab-bar-invest').style.display = app === 'invest' ? '' : 'none';
  document.getElementById('tab-bar-health').style.display = 'none';
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  if (app === 'finance') {
    activateTab(localStorage.getItem('helm-finance-tab') || 'dashboard');
  } else if (app === 'invest') {
    activateTab(localStorage.getItem('helm-invest-tab') || 'portfolio');
  } else {
    activateTab('workout');
  }
}

document.addEventListener('click', e => {
  if (!e.target.closest('#app-switcher') && !e.target.closest('#logo-switch-btn')) {
    document.getElementById('app-switcher')?.classList.add('hidden');
  }
});

async function doLogin() {
  const email = document.getElementById('login-email').value.trim();
  const pw    = document.getElementById('login-password').value;
  const errEl = document.getElementById('login-error');
  const btn   = document.getElementById('login-btn');

  if (!email || !pw) {
    errEl.textContent = 'Enter email and password';
    errEl.classList.remove('hidden');
    return;
  }
  btn.disabled = true; btn.textContent = 'Signing in...';
  errEl.classList.add('hidden');

  const { data, error } = await sb.auth.signInWithPassword({ email, password: pw });
  btn.disabled = false; btn.textContent = 'Sign In';

  if (error) {
    errEl.textContent = error.message || 'Login failed';
    errEl.classList.remove('hidden');
    return;
  }
  authToken = data.session.access_token;
  currentUserId = data.user.id;
  showApp();
}

async function doLogout() {
  await sb.auth.signOut();
  authToken = null; currentUserId = null;
  showLogin();
}

document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !document.getElementById('login-screen').classList.contains('hidden')) doLogin();
});

// ─── API ─────────────────────────────────────────────────────────────────────

const _inflightPosts = new Map();
async function api(method, table, query = '', body = null) {
  if (method === 'POST' && body) {
    const k = table + '|' + query + '|' + JSON.stringify(body);
    if (_inflightPosts.has(k)) return _inflightPosts.get(k);
    const p = _apiRequest(method, table, query, body).finally(() => _inflightPosts.delete(k));
    _inflightPosts.set(k, p);
    return p;
  }
  return _apiRequest(method, table, query, body);
}

async function _apiRequest(method, table, query = '', body = null) {
  if (!authToken) {
    const { data: { session } } = await sb.auth.getSession();
    if (session) { authToken = session.access_token; currentUserId = session.user.id; }
  }
  const url = `${SUPABASE_URL}/rest/v1/${table}${query ? '?' + query : ''}`;
  const opts = {
    method,
    headers: {
      'apikey': SUPABASE_KEY,
      'Authorization': `Bearer ${authToken || SUPABASE_KEY}`,
      'Content-Type': 'application/json',
      'Prefer': 'return=representation',
    }
  };
  if (body) opts.body = JSON.stringify(body);
  const resp = await fetch(url, opts);
  if (resp.status === 401) { showLogin(); throw new Error('Session expired — please log in again'); }
  const text = await resp.text();
  if (!resp.ok) {
    const err = text ? JSON.parse(text) : {};
    throw new Error(err.message || `API error ${resp.status}`);
  }
  return text ? JSON.parse(text) : [];
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

// Today's date in the device's local time zone (YYYY-MM-DD). toISOString() is UTC and
// rolls over to tomorrow after 8pm Eastern, so don't use it for "today".
function localToday() { return new Date().toLocaleDateString('en-CA'); }

function fmt(n)      { return '$' + Math.abs(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function cssVar(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}
function fmtS(n)     { return '$' + Math.abs(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 }); }
function fmtDate(d)  { return new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); }
function pct(a, b)   { return b ? Math.min(100, Math.round((a / b) * 100)) : 0; }
function escHtml(s)  { return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function goalFulfillments(g) {
  let raw = g && g.fulfillments;
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { return []; } }
  return Array.isArray(raw) ? raw.filter(e => e && typeof e === 'object') : [];
}
function goalFulfilledTotal(g) {
  return goalFulfillments(g).reduce((s, e) => s + parseFloat(e.amount || 0), 0);
}
// "Used so far" entries (older name: fulfilled) live on the account (auth user_metadata.goal_fulfillments),
// keyed by savings goal id, like weight_log — no database schema change needed.
async function getGoalFulfillmentMap() {
  try {
    const { data: { user } } = await sb.auth.getUser();
    const m = user?.user_metadata?.goal_fulfillments;
    return (m && typeof m === 'object' && !Array.isArray(m)) ? m : {};
  } catch (_) { return {}; }
}
async function saveGoalFulfillmentMap(map) {
  const { error } = await sb.auth.updateUser({ data: { goal_fulfillments: map } });
  if (error) throw new Error(error.message || 'Could not save');
}
function attachFulfillments(goals, map) {
  goals.forEach(g => { g.fulfillments = Array.isArray(map[g.id]) ? map[g.id] : []; });
  return goals;
}
// One-time backfill: the Lebanon trip plane ticket ($1,379.43) was paid from the goal
// before withdrawals were tracked as "used". If the goal has no plane-ticket entry yet,
// add one (without touching the saved balance). If ticket entries already exist, only a
// done-marker is written. The marker means it never runs twice, even if the entry is deleted.
const LEBANON_GOAL_ID = 'd8c8a0c7-2811-4c2b-af55-2698bf0541c1';
const LEBANON_TICKET_AMOUNT = 1379.43;
const LEBANON_BACKFILL_KEY = '__backfill_lebanon_ticket__';
function lebanonBackfillNeeded(goals, map) {
  if (!map || map[LEBANON_BACKFILL_KEY]) return null;
  const g = (goals || []).find(x => x.id === LEBANON_GOAL_ID);
  if (!g) return null;
  const entries = Array.isArray(map[LEBANON_GOAL_ID]) ? map[LEBANON_GOAL_ID] : [];
  const hasTicket = entries.some(e => e && (/plane ticket/i.test(String(e.label || '')) || e.backfill === 'lebanon-ticket'));
  return { addEntry: !hasTicket };
}
let _lebanonBackfillTried = false;
async function backfillLebanonTicket(goals, map) {
  if (_lebanonBackfillTried) return map;
  const need = lebanonBackfillNeeded(goals, map);
  if (!need) return map;
  _lebanonBackfillTried = true;
  const next = { ...map, [LEBANON_BACKFILL_KEY]: { done: localToday() } };
  if (need.addEntry) {
    next[LEBANON_GOAL_ID] = [...(Array.isArray(map[LEBANON_GOAL_ID]) ? map[LEBANON_GOAL_ID] : []), {
      id: 'backfill-lebanon-ticket', label: 'Plane ticket', amount: LEBANON_TICKET_AMOUNT,
      date: '2026-11-30', subtracted: LEBANON_TICKET_AMOUNT, backfill: 'lebanon-ticket',
    }];
  }
  try { await saveGoalFulfillmentMap(next); return next; }
  catch (_) { return map; }
}

function goalProgress(g) {
  const saved     = parseFloat(g.current_amount || 0);
  const fulfilled = goalFulfilledTotal(g);
  const target    = parseFloat(g.target_amount) || 0;
  const progress  = saved + fulfilled;
  return { saved, fulfilled, target, progress, remaining: Math.max(0, target - progress) };
}
function txnDesc(t)  { if (!t.description) return t.category; try { return JSON.parse(t.description).d || t.category; } catch { return t.description; } }
function txnCard(t)  { if (!t.description) return 'Debit'; try { return JSON.parse(t.description).pm || 'Debit'; } catch { return 'Debit'; } }

// Budget cycle: 25th of prev month → 24th of this month.
// If today is the 25th or later, we're already in next month's cycle.
// Uses local date math (no toISOString) to avoid UTC timezone shifting.
function currMonth() {
  const now = new Date();
  let y = now.getFullYear();
  let m = now.getMonth() + 1; // 1-indexed
  if (now.getDate() >= 25) {
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return `${y}-${String(m).padStart(2, '0')}`;
}

function monthLabel(ym) {
  const [y, m] = ym.split('-');
  return new Date(Number(y), Number(m) - 1, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });
}

// Returns the Supabase date filter for a budget cycle month (YYYY-MM).
// Cycle runs from the 25th of the previous month through the 24th of ym.
// e.g. "2026-03" → date >= 2026-02-25 AND date <= 2026-03-24
function monthRange(ym) {
  const [y, m] = ym.split('-').map(Number);
  const prevYear  = m === 1 ? y - 1 : y;
  const prevMon   = m === 1 ? 12 : m - 1;
  const startStr  = `${prevYear}-${String(prevMon).padStart(2, '0')}-25`;
  const endStr    = `${ym}-24`;
  return `date=gte.${startStr}&date=lte.${endStr}`;
}

function prevMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  const pm = m === 1 ? 12 : m - 1;
  const py = m === 1 ? y - 1 : y;
  return `${py}-${String(pm).padStart(2, '0')}`;
}
function nextMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  const nm = m === 12 ? 1 : m + 1;
  const ny = m === 12 ? y + 1 : y;
  return `${ny}-${String(nm).padStart(2, '0')}`;
}

// Phone Bill rotates among Ibrahim and his 3 brothers: $200 every 4th cycle,
// $0 otherwise. Anchor: 2026-12 (Nov 25–Dec 24, 2026) is his turn.
// Baba Allowance is $300 through the 2026-12 cycle and $200 from 2027-01 on.
// Hospital Bill is $162.80 for 2026-12 through 2027-04 (the last 5 of 15
// AccessOne payments), then $0 and hidden from 2027-05 on.
// Subscriptions is $175 from the 2026-12 cycle on.
// Earlier months keep whatever is stored in Supabase.
function phoneBillPayerIndex(ym) {
  const [y, m] = ym.split('-').map(Number);
  const delta = (y - 2026) * 12 + (m - 12);
  // Order: Sam, Ibrahim, AK, Yehya. Ibrahim is index 1 in the December 2026 cycle (delta 0).
  return ((1 + delta) % 4 + 4) % 4;
}
function phoneBillPayerFor(ym) {
  return ['Sam', 'Ibrahim', 'AK', 'Yehya'][phoneBillPayerIndex(ym)];
}
function cycleMonthShort(ym) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleString('en-US', { month: 'short' });
}
function phoneBillBudgetFor(ym) {
  if (!ym || ym < '2026-12') return null;
  return phoneBillPayerFor(ym) === 'Ibrahim' ? 200 : 0;
}
function phoneBillTurnHint(ym) {
  const payer = phoneBillPayerFor(ym);
  const nextYm = nextMonth(ym);
  const nextPayer = phoneBillPayerFor(nextYm);
  const nextLabel = cycleMonthShort(nextYm);
  const isYou = payer === 'Ibrahim';
  const nextIsYou = nextPayer === 'Ibrahim';
  const nextName = nextIsYou ? 'You' : nextPayer;
  if (isYou) return `Your turn · Next: ${nextName} (${nextLabel})`;
  const whose = payer + "'s";
  if (nextIsYou) return `${whose} turn · Next: You (${nextLabel})`;
  let youYm = nextMonth(nextYm);
  let guard = 0;
  while (phoneBillPayerFor(youYm) !== 'Ibrahim' && guard++ < 12) youYm = nextMonth(youYm);
  return `${whose} turn · Next: ${nextName} (${nextLabel}) · You: ${cycleMonthShort(youYm)}`;
}
function babaAllowanceBudgetFor(ym) {
  if (!ym) return null;
  if (ym >= '2027-01') return 200;
  if (ym === '2026-12') return 300;
  return null;
}
function hospitalBillBudgetFor(ym) {
  if (!ym || ym < '2026-12') return null;
  if (ym <= '2027-04') return 162.80;
  return 0;
}
function subscriptionsBudgetFor(ym) {
  if (!ym || ym < '2026-12') return null;
  return 175;
}
function hospitalBillHint(ym) {
  if (hospitalBillBudgetFor(ym) !== 162.80) return '';
  return 'Around the 20th · Last payment Apr 2027';
}
function scheduledBudgetAmount(cat, ym) {
  if (cat === 'Phone Bill') return phoneBillBudgetFor(ym);
  if (cat === 'Baba Allowance') return babaAllowanceBudgetFor(ym);
  if (cat === 'Hospital Bill') return hospitalBillBudgetFor(ym);
  if (cat === 'Subscriptions') return subscriptionsBudgetFor(ym);
  return null;
}
function applyCycleBudgetLimits(map, ym) {
  const phone = phoneBillBudgetFor(ym);
  const baba = babaAllowanceBudgetFor(ym);
  const hospital = hospitalBillBudgetFor(ym);
  const subs = subscriptionsBudgetFor(ym);
  if (phone != null) map['Phone Bill'] = phone;
  if (baba != null) map['Baba Allowance'] = baba;
  if (hospital != null) map['Hospital Bill'] = hospital;
  if (subs != null) map['Subscriptions'] = subs;
  return map;
}

// On his Phone Bill turn the scheduled budget stays $200 (turn rotation checks === 200).
// If the bill comes in a few cents higher, treat the effective budget as what was spent
// so the card, alerts, needs totals, and Normal Spending / Available to Spend stay consistent.
function effectivePhoneBillBudget(ym, spent) {
  const base = phoneBillBudgetFor(ym);
  if (base !== 200) return base;
  const s = typeof round2 === 'function' ? round2(spent) : Math.round((Number(spent) || 0) * 100) / 100;
  return Math.max(200, s);
}

function applyEffectivePhoneBillBudget(map, ym, spent) {
  if (phoneBillBudgetFor(ym) !== 200) return map;
  map['Phone Bill'] = effectivePhoneBillBudget(ym, spent);
  return map;
}
function nextPhoneBillTurnStart(ym) {
  let cursor = ym;
  if (phoneBillBudgetFor(cursor) === 200) cursor = nextMonth(cursor);
  let guard = 0;
  while (phoneBillBudgetFor(cursor) !== 200 && guard++ < 12) cursor = nextMonth(cursor);
  const [y, m] = cursor.split('-').map(Number);
  const pm = m === 1 ? 12 : m - 1;
  const py = m === 1 ? y - 1 : y;
  return new Date(py, pm - 1, 25).toLocaleString('en-US', { month: 'short', day: 'numeric' });
}

function showToast(msg, type = 'info', opts = {}) {
  const c = document.getElementById('toast-container');
  const icons = { success: '✓', error: '✗', info: 'ℹ' };
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.innerHTML = `<span>${icons[type] || icons.info}</span><span>${msg}</span>`;
  if (opts.action && opts.onAction) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'toast-action';
    b.id = opts.actionId || 'toast-action';
    b.textContent = opts.action;
    b.onclick = ev => { ev.preventDefault(); ev.stopPropagation(); if (t.parentNode) t.remove(); opts.onAction(); };
    t.appendChild(b);
  }
  c.appendChild(t);
  setTimeout(() => { if (t.parentNode) t.remove(); }, opts.ms || 3000);
}

function closeModal() { document.getElementById('modal-root').innerHTML = ''; }

function showConfirm(msg, confirmLabel = 'Delete') {
  return new Promise(resolve => {
    document.getElementById('modal-root').innerHTML = `
      <div class="modal-overlay">
        <div class="modal" style="max-height:unset">
          <div style="font-size:15px;font-weight:600;margin-bottom:20px">${msg}</div>
          <div class="modal-actions">
            <button class="btn btn-secondary" id="confirm-no">Cancel</button>
            <button class="btn btn-danger" id="confirm-yes">${confirmLabel}</button>
          </div>
        </div>
      </div>`;
    document.getElementById('confirm-no').onclick = () => { closeModal(); resolve(false); };
    document.getElementById('confirm-yes').onclick = () => { closeModal(); resolve(true); };
  });
}

// ─── Smart Categorization (keyword-based) ────────────────────────────────────

const CAT_KEYWORDS = {
  'Rent':           ['rent', 'landlord', 'lease', 'apartment', 'condo'],
  'Groceries':      ['grocery', 'groceries', 'walmart', 'kroger', 'whole foods', 'trader joe', 'aldi', 'publix', 'safeway', 'costco', 'sams club', 'target', 'food', 'market', 'wegmans', 'meijer', 'sprouts'],
  'Phone Bill':     ['phone bill', 'verizon', 'at&t', 'att', 't-mobile', 'tmobile', 'sprint', 'mint mobile', 'cricket', 'boost', 'metropcs', 'wireless'],
  'Electric Bill':  ['electric', 'electricity', 'power bill', 'utility', 'utilities', 'duke energy', 'fpl', 'con ed'],
  'Hospital Bill':  ['accessone', 'conservice', 'aci'],
  'Sara Allowance': ['sara'],
  'Baba Allowance': ['baba'],
  'Savings':        ['savings', 'saving'],
  'Auto Insurance': ['car insurance', 'auto insurance', 'geico', 'progressive', 'state farm', 'allstate', 'nationwide', 'usaa'],
  'Car Payment':    ['car payment', 'auto payment', 'auto loan', 'car loan', 'vehicle payment'],
  'Subscriptions':  ['netflix', 'spotify', 'hulu', 'disney', 'amazon prime', 'apple tv', 'apple.com/bill', 'youtube', 'gym', 'membership', 'subscription', 'hbo', 'paramount', 'peacock', 'crunchyroll', 'twitch', 'patreon', 'dropbox', 'adobe', 'microsoft 365', 'office 365', 'dashpass', 'grok', 'claude', 'anthropic'],
};

function suggestForcedCategory(val) {
  const lower = (val || '').trim().toLowerCase();
  if (!lower) return null;
  if (/\bkeeps\b|keeps\.com/.test(lower)) return 'Normal Spending';
  if (/accessone|conservice|aci\*+|\baci\b/.test(lower)) return 'Hospital Bill';
  if (/hulu|crunchyroll|amazon prime|amznprime|prime video|\bgrok\b|x\.ai|\bxai\b|claude|anthropic|apple\.com\/bill|dashpass|dash pass|spotify|netflix/.test(lower)) return 'Subscriptions';
  return null;
}
function suggestCategory(val) {
  if (!val || val.trim().length < 2) return null;
  const forced = suggestForcedCategory(val);
  if (forced) return forced;
  const lower = val.trim().toLowerCase();
  for (const [cat, keywords] of Object.entries(CAT_KEYWORDS)) {
    if (keywords.some(kw => lower.includes(kw))) return cat;
  }
  return null;
}

let _catDebounce;
let _autoSuggestedCat = null;
let _catCorrections = {};

function normalizeDesc(val) {
  return val.trim().toLowerCase().replace(/\s+/g, ' ');
}

async function loadCatCorrections() {
  if (_catCorrectionsLoaded) return;
  try {
    const rows = await api('GET', 'category_corrections',
      `user_id=eq.${currentUserId}&select=description_key,category&order=created_at.desc`);
    _catCorrections = {};
    rows.forEach(r => {
      if (!_catCorrections[r.description_key]) _catCorrections[r.description_key] = r.category;
    });
    _catCorrectionsLoaded = true;
  } catch (_) {}
}

function suggestFromHistory(val) {
  const key = normalizeDesc(val);
  if (_catCorrections[key]) return _catCorrections[key];
  for (const [storedKey, cat] of Object.entries(_catCorrections)) {
    if (key.includes(storedKey) || storedKey.includes(key)) return cat;
  }
  return null;
}

function debounceCat(val) {
  clearTimeout(_catDebounce);
  const hint = document.getElementById('cat-hint');
  if (!val || val.trim().length < 2) { if (hint) hint.textContent = ''; _autoSuggestedCat = null; return; }
  _catDebounce = setTimeout(() => {
    const suggestion = suggestFromHistory(val) || suggestCategory(val);
    if (suggestion) {
      const sel = document.getElementById('t-cat');
      if (sel) sel.value = suggestion;
      _autoSuggestedCat = suggestion;
      if (hint) hint.textContent = `→ ${suggestion}`;
    } else {
      _autoSuggestedCat = null;
      if (hint) hint.textContent = '';
    }
  }, 400);
}

// ─── Budget Insights (calculated) ────────────────────────────────────────────

let _dashData = null;

function generateInsights() {
  const el = document.getElementById('insights-content');
  if (!el || !_dashData) return;
  const d = _dashData;
  const lines = [];

  // ── Spending Summary ──────────────────────────────────────────────────────
  lines.push('<strong style="color:var(--accent);font-size:13px">Spending Summary</strong>');

  if (d.incomeGoalAmt) {
    const spentPct = Math.round((d.expenses / d.incomeGoalAmt) * 100);
    const remaining = d.incomeGoalAmt - d.expenses;
    lines.push(`You've spent ${fmtS(d.expenses)} (${spentPct}% of your ${fmtS(d.incomeGoalAmt)} income) this month. ${remaining >= 0 ? fmtS(remaining) + ' remaining.' : fmtS(Math.abs(remaining)) + ' over income.'}`);
  }

  if (d.flexRemaining != null) {
    lines.push(d.flexRemaining >= 0
      ? `Flexible budget (Normal Spending + Groceries): ${fmtS(d.flexRemaining)} left to spend.`
      : `You're ${fmtS(Math.abs(d.flexRemaining))} over your flexible budget.`);
  }

  const overBudget = BUDGET_ITEMS.filter(cat => {
    const budget = d.budgetMap[cat] || 0;
    return budget > 0 && (d.byCat[cat] || 0) > budget;
  });
  if (overBudget.length) {
    overBudget.forEach(cat => {
      const over = (d.byCat[cat] || 0) - (d.budgetMap[cat] || 0);
      lines.push(`⚠ ${cat} is over budget by ${fmtS(over)}.`);
    });
  } else {
    lines.push('✓ No categories are over budget.');
  }

  const topCat = Object.entries(d.byCat).filter(([k]) => k !== '__card_payment__').sort((a,b) => b[1]-a[1])[0];
  if (topCat) lines.push(`Biggest expense category: ${topCat[0]} at ${fmtS(topCat[1])}.`);

  const coUtil = Math.round((d.coBalance / cardLimit('Capital One')) * 100);
  const secUtil = Math.round((d.secBalance / cardLimit('Secure')) * 100);
  lines.push(`Capital One: ${fmtS(d.coBalance)} (${coUtil}% utilization). Secure: ${fmtS(d.secBalance)} (${secUtil}% utilization).`);

  // ── Budget Efficiency Analysis ────────────────────────────────────────────
  if (d.incomeGoalAmt) {
    const income = d.incomeGoalAmt;

    lines.push('<hr style="border:none;border-top:1px solid var(--border);margin:6px 0"><strong style="color:var(--accent);font-size:13px">Budget Efficiency</strong>');

    // Savings rate
    const savingsBudget = d.budgetMap['Savings'] || 0;
    const savingsPct = Math.round((savingsBudget / income) * 100);
    if (savingsBudget === 0) {
      lines.push(`⚠ No savings budget set. Experts recommend saving at least 20% of income — that's ${fmtS(income * 0.2)}/month.`);
    } else if (savingsPct < 10) {
      lines.push(`⚠ Savings rate is ${savingsPct}% (${fmtS(savingsBudget)}). This is too low — aim for at least 20% (${fmtS(income * 0.2)}/month) for financial security.`);
    } else if (savingsPct < 20) {
      lines.push(`Savings rate is ${savingsPct}% (${fmtS(savingsBudget)}). Decent, but try to work toward 20% (${fmtS(income * 0.2)}/month).`);
    } else {
      lines.push(`✓ Strong savings rate: ${savingsPct}% of income (${fmtS(savingsBudget)}). You're meeting the 20% benchmark.`);
    }

    // Housing cost
    const rent = d.budgetMap['Rent'] || 0;
    if (rent > 0) {
      const rentPct = Math.round((rent / income) * 100);
      if (rentPct > 35) {
        lines.push(`⚠ Rent is ${rentPct}% of your income (${fmtS(rent)}). This is above the recommended 30% threshold and may be straining your budget.`);
      } else if (rentPct > 30) {
        lines.push(`Rent is ${rentPct}% of income (${fmtS(rent)}) — slightly above the 30% guideline. Keep other expenses tight.`);
      } else {
        lines.push(`✓ Rent is ${rentPct}% of income (${fmtS(rent)}) — within the healthy ≤30% guideline.`);
      }
    }

    // 50/30/20 breakdown
    // Needs: fixed necessities | Wants: flexible spending | Savings: savings budget
    const needsCats = ['Rent', 'Phone Bill', 'Electric Bill', 'Hospital Bill', 'Auto Insurance', 'Groceries', 'Baba Allowance', 'Car Payment'];
    const wantsCats = ['Sara Allowance', 'Subscriptions'];
    const needsBudget = needsCats.reduce((s, c) => s + (d.budgetMap[c] || 0), 0);
    const wantsBudget = wantsCats.reduce((s, c) => s + (d.budgetMap[c] || 0), 0) + (d.nsBudget > 0 ? d.nsBudget : 0);
    const needsPct   = Math.round((needsBudget / income) * 100);
    const wantsPct   = Math.round((wantsBudget / income) * 100);

    lines.push(`50/30/20 comparison — Needs: ${needsPct}% (target ≤50%), Wants: ${wantsPct}% (target ≤30%), Savings: ${savingsPct}% (target ≥20%).`);

    // Overall verdict
    const issues = [];
    if (needsPct > 55)   issues.push(`fixed expenses are high at ${needsPct}% — look for ways to reduce bills or housing costs`);
    if (wantsPct > 40)   issues.push(`flexible spending is high at ${wantsPct}% — consider trimming discretionary categories`);
    if (savingsPct < 15) issues.push(`savings rate is low at ${savingsPct}% — try to increase your Savings budget`);

    if (issues.length === 0) {
      lines.push('✓ Your budget is well-structured and aligned with the 50/30/20 rule. Keep it up.');
    } else {
      lines.push(`Your budget could use some rebalancing: ${issues.join('; ')}.`);
    }

    // Unbudgeted categories with actual spending
    const unbudgeted = BUDGET_ITEMS.filter(cat => !(d.budgetMap[cat] > 0) && (d.byCat[cat] || 0) > 0);
    if (unbudgeted.length) {
      lines.push(`⚠ You have spending in categories with no budget set: ${unbudgeted.join(', ')}. Setting budgets for these will give you better control.`);
    }
  } else {
    lines.push('<hr style="border:none;border-top:1px solid var(--border);margin:6px 0"><span style="color:var(--muted)">Set an income goal to unlock budget efficiency analysis.</span>');
  }

  el.innerHTML = lines.map(l => `<div style="margin-bottom:8px;font-size:13px;color:var(--text);line-height:1.5">${l}</div>`).join('');
}

function hideFab() {
  const fab = document.getElementById('txn-fab');
  if (fab) fab.style.display = 'none';
}
function showFab() {
  let fab = document.getElementById('txn-fab');
  if (!fab) {
    fab = document.createElement('button');
    fab.id = 'txn-fab';
    fab.className = 'fab';
    fab.innerHTML = '+';
    fab.onclick = openAddTxn;
    document.body.appendChild(fab);
  }
  fab.style.display = '';
}

// ─── Tabs ─────────────────────────────────────────────────────────────────────

document.querySelectorAll('.tab[data-tab]').forEach(btn => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab;
    activateTab(tab);
    localStorage.setItem('mybudget-tab', tab);
    if (['dashboard','transactions','budget','savings'].includes(tab)) {
      localStorage.setItem('helm-finance-tab', tab);
    } else if (['portfolio','markets','picks'].includes(tab)) {
      localStorage.setItem('helm-invest-tab', tab);
    } else {
      localStorage.setItem('helm-health-tab', 'workout');
    }
  });
});

function activateTab(tab) {
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  const btn = document.querySelector(`.tab[data-tab="${tab}"]`);
  if (btn) btn.classList.add('active');
  const page = document.getElementById('page-' + tab);
  if (page) page.classList.add('active');
  const monthChanged = _tabLoadedMonth[tab] && _tabLoadedMonth[tab] !== _activeMonth;
  if (tab !== 'markets' && !monthChanged && Date.now() - (_tabLastLoad[tab] || 0) < 45000) return;
  loadPage(tab);
}

function loadPage(tab) {
  if (tab !== 'markets') { clearTimeout(_marketsTimer); _marketsTimer = null; }
  switch (tab) {
    case 'dashboard':    loadDashboard();    break;
    case 'transactions': loadTransactions(); break;
    case 'budget':       loadBudget();       break;
    case 'savings':      loadSavings();      break;
    case 'portfolio':    loadPortfolio();    break;
    case 'markets':      loadMarkets();      break;
    case 'picks':        loadPicks();        break;
    case 'workout':      loadWorkout();      break;
  }
}

// ─── Dashboard ───────────────────────────────────────────────────────────────

let _activeMonth = currMonth();

async function loadDashboard(silent = false) {
  showFab();
  const el = document.getElementById('dash-content');
  if (!silent) el.innerHTML = '<div class="loading-spinner"><div class="spinner"></div></div>';
  try {
    const mr = monthRange(_activeMonth);
    const basePromises = [
      api('GET', 'transactions', `user_id=eq.${currentUserId}&${mr}&type=eq.expense&category=neq.__card_payment__&select=*&order=date.desc,created_at.desc`),
      api('GET', 'budgets',      `user_id=eq.${currentUserId}&month=eq.${_activeMonth}&category=neq.__income_goal__&select=*`),
      api('GET', 'savings_goals', `user_id=eq.${currentUserId}&select=*`),
      api('GET', 'budgets', `user_id=eq.${currentUserId}&category=eq.__income_goal__&select=*&order=created_at.desc`),
      api('GET', 'transactions', `user_id=eq.${currentUserId}&${mr}&type=eq.income&select=amount`),
      loadSettings(),
      loadBills().catch(() => []),
      loadCashForecast().catch(() => {}),
    ];
    if (!_cardBalanceCache) {
      // All-time card activity, paged so it never stops at the 1,000-row cap
      basePromises.push(apiAll('transactions', `user_id=eq.${currentUserId}&type=eq.expense&select=id,amount,description,category&order=id`));
    }
    const results = await Promise.all(basePromises);
    const [txns, budgets, goalsAll, allIncomeGoals, incomeTxns] = results;
    let goals = goalsAll;
    attachFulfillments(goals, await backfillLebanonTicket(goals, await getGoalFulfillmentMap()));
    await loadClosedGoals();
    goals = openGoalsOnly(goals);
    const allCardTxns = _cardBalanceCache || results[8] || [];
    if (!_cardBalanceCache && results[8]) _cardBalanceCache = results[8];

    // Compute cycle range for the active month (25th of prev → 24th of this)
    const [ay, am] = _activeMonth.split('-').map(Number);
    const cycleStartY = am === 1 ? ay - 1 : ay;
    const cycleStartM = am === 1 ? 12 : am - 1;
    const cycleStart = `${cycleStartY}-${String(cycleStartM).padStart(2, '0')}-25`;
    const cycleEnd   = `${_activeMonth}-24`;

    // Find income goal matching this month's cycle
    const activeGoal = allIncomeGoals.find(g => {
      if (!g.month.includes('_')) return false;
      const [s, e] = g.month.split('_');
      return s <= cycleEnd && e >= cycleStart;
    }) || null;

    const expenses       = txns.reduce((s, t) => s + parseFloat(t.amount), 0);
    // Total income = monthly income + any extra income logged via +Log
    const baseIncome     = activeGoal ? parseFloat(activeGoal.limit_amount) : null;
    const extraIncome    = incomeTxns.reduce((s, t) => s + parseFloat(t.amount), 0);
    const incomeGoalAmt  = baseIncome != null ? baseIncome + extraIncome : null;
    const remaining      = incomeGoalAmt != null ? incomeGoalAmt - expenses : null;

    // Card balances (all-time)
    const cardBal = {};
    CARD_NAMES.forEach(c => { cardBal[c] = 0; });
    allCardTxns.forEach(t => {
      const card = txnCard(t);
      if (!(card in cardBal)) return;
      cardBal[card] += (t.category === '__card_payment__' ? -1 : 1) * parseFloat(t.amount);
    });
    const coBalance = cardBal['Capital One'], secBalance = cardBal['Secure'];
    const extraCards = CARD_NAMES.filter(c => c !== 'Capital One' && c !== 'Secure' && Math.abs(cardBal[c]) > 0.005);

    // Spending by category
    const byCat = {};
    txns.forEach(t => { byCat[t.category] = (byCat[t.category] || 0) + parseFloat(t.amount); });

    // Budget map
    const budgetMap = {};
    budgets.forEach(b => { budgetMap[b.category] = parseFloat(b.limit_amount); });
    applyCycleBudgetLimits(budgetMap, _activeMonth);
    applyEffectivePhoneBillBudget(budgetMap, _activeMonth, byCat['Phone Bill'] || 0);

    // Available to spend: Normal Spending + Groceries remaining (Sara Allowance is sent to her account, so it is tracked separately)
    const totalBudgeted  = BUDGET_ITEMS.reduce((s, cat) => s + (budgetMap[cat] || 0), 0);
    const nsBudget       = incomeGoalAmt != null ? incomeGoalAmt - totalBudgeted : null;
    const nsRemaining    = nsBudget != null ? nsBudget - (byCat['Normal Spending'] || 0) : null;
    const grocRemaining  = (budgetMap['Groceries'] || 0) - (byCat['Groceries'] || 0);
    const saraRemaining  = (budgetMap['Sara Allowance'] || 0) - (byCat['Sara Allowance'] || 0);
    const flexRemaining  = nsRemaining != null ? nsRemaining + grocRemaining : null;
    const budgetCycleStartDate = new Date(cycleStart + 'T12:00:00');
    const budgetCycleEnd       = new Date(cycleEnd   + 'T12:00:00');
    const todayMid = new Date(); todayMid.setHours(12, 0, 0, 0);
    const totalCycleDays = Math.round((budgetCycleEnd - budgetCycleStartDate) / 86400000) + 1;
    let daysLeft, daysLabel;
    if (todayMid < budgetCycleStartDate) {
      // Future cycle — use total days, no countdown yet
      daysLeft  = totalCycleDays;
      daysLabel = `${totalCycleDays} day${totalCycleDays !== 1 ? 's' : ''} in cycle`;
    } else if (todayMid <= budgetCycleEnd) {
      // Active cycle — count down from today
      daysLeft  = Math.round((budgetCycleEnd - todayMid) / 86400000) + 1;
      daysLabel = `${daysLeft} day${daysLeft !== 1 ? 's' : ''} left`;
    } else {
      // Past cycle — hide
      daysLeft  = 0;
      daysLabel = null;
    }
    const perDay = flexRemaining != null && daysLeft > 0 ? flexRemaining / daysLeft : null;

    // Budget alerts (only items actually over their limit)
    const alerts = budgets.filter(b => {
      const limit = budgetMap[b.category] != null ? budgetMap[b.category] : parseFloat(b.limit_amount);
      return limit > 0 && (byCat[b.category] || 0) > limit;
    });

    const recentTxns = txns.slice(0, 5);

    let html = `
      <div class="month-bar">
        <button class="month-nav" onclick="_activeMonth=prevMonth(_activeMonth);loadDashboard()">&#8249;</button>
        <span class="month-label">${monthLabel(_activeMonth)}</span>
        <button class="month-nav" onclick="_activeMonth=nextMonth(_activeMonth);loadDashboard()">&#8250;</button>
      </div>
      <div class="nw-banner">
        <div class="nw-label">Available to Spend</div>
        <div class="nw-value" style="color:${flexRemaining == null ? 'inherit' : flexRemaining >= 0 ? 'var(--green)' : 'var(--red)'}">
          ${_privacyMode ? '••••' : flexRemaining != null ? (flexRemaining < 0 ? '-' : '') + fmtS(Math.abs(flexRemaining)) : '—'}
        </div>
        <div style="font-size:11px;color:var(--muted);margin-top:4px">Normal Spending · Groceries</div>
        ${perDay != null && daysLabel != null && !_privacyMode ? `<div style="font-size:11px;color:var(--muted);margin-top:3px">${(perDay < 0 ? '-$' : '$') + Math.abs(perDay).toFixed(2)}/day · ${daysLabel}</div>` : ''}
      </div>
      <div class="stat-row two" style="margin-bottom:8px">
        ${cardStatHtml('Capital One', coBalance)}
        ${cardStatHtml('Secure', secBalance)}
      </div>
      ${extraCards.length ? `<div class="stat-row two" style="margin-bottom:8px">${extraCards.map(c => cardStatHtml(c, cardBal[c])).join('')}</div>` : ''}
      ${billsCardHtml()}
      ${cashForecastCardHtml()}
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:${activeGoal ? '10px' : '0'}">
          <div>
            <div class="card-title" style="margin-bottom:2px">Income</div>
            ${activeGoal
              ? `<div style="font-size:22px;font-weight:800;color:var(--green)">${privVal(fmtS(incomeGoalAmt))}</div>${extraIncome > 0 ? `<div style="font-size:11px;color:var(--muted);margin-top:2px">${privVal(fmtS(baseIncome))} monthly + ${privVal(fmtS(extraIncome))} extra</div>` : ''}`
              : `<div style="font-size:13px;color:var(--muted)">Not set for this month</div>`}
            <div style="font-size:11px;color:var(--muted);margin-top:2px">${fmtDate(cycleStart)} – ${fmtDate(cycleEnd)}</div>
          </div>
          <button class="btn btn-sm btn-secondary" onclick="openSetIncome('${activeGoal ? activeGoal.id : ''}',${activeGoal ? activeGoal.limit_amount : 0},'${cycleStart}','${cycleEnd}')">${activeGoal ? 'Edit' : 'Set Income'}</button>
        </div>
        ${activeGoal && incomeGoalAmt ? `
        <div class="progress-bar"><div class="progress-fill ${pct(expenses, incomeGoalAmt) >= 100 ? 'over' : pct(expenses, incomeGoalAmt) >= 80 ? 'warn' : 'safe'}" style="width:${pct(expenses, incomeGoalAmt)}%"></div></div>
        <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--muted);margin-top:4px">
          <span>Spent: ${privVal(fmtS(expenses))}</span>
          <span>${pct(expenses, incomeGoalAmt)}% of income</span>
        </div>` : ''}
      </div>`;

    if (alerts.length) {
      html += `<div class="card" style="border-color:var(--red)">
        <div class="card-title" style="color:var(--red)">⚠ Budget Alerts</div>`;
      alerts.forEach(b => {
        const spent = byCat[b.category] || 0;
        const p = pct(spent, budgetMap[b.category] != null ? budgetMap[b.category] : parseFloat(b.limit_amount));
        html += `<div class="list-item">
          <div class="list-item-left"><div class="list-item-title">${b.category}</div></div>
          <span class="badge ${p >= 100 ? 'badge-red' : 'badge-yellow'}">${p >= 100 ? 'Over budget' : p + '% used'}</span>
        </div>`;
      });
      html += `</div>`;
    }

    if (recentTxns.length) {
      html += `<div class="card"><div class="card-title">Recent Spending</div>`;
      recentTxns.forEach(t => {
        const desc = txnDesc(t);
        const card = txnCard(t);
        const escapedDesc = desc.replace(/'/g,"\\'");
        const escapedCat = t.category.replace(/'/g,"\\'");
        html += `<div class="list-item">
          <div class="list-item-left">
            <div class="list-item-title">${desc}</div>
            <div class="list-item-sub"><span class="cat-tag">${t.category}</span>${card !== 'Debit' ? ` · <span class="cat-tag">${card}</span>` : ''}${autoTag(t)} · ${fmtDate(t.date)}</div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
            <span class="amount-expense">${privVal('-' + fmt(t.amount))}</span>
            <button class="btn btn-sm btn-secondary" style="padding:4px 7px;font-size:11px;white-space:nowrap" onclick="openReAddTxn(${t.amount},'${escapedDesc}','${escapedCat}','${card}')">+</button>
          </div>
        </div>`;
      });
      html += `</div>`;
    }

    if (goals.length) {
      html += `<div class="card"><div class="card-title">Goals</div>`;
      goals.slice(0, 3).forEach(g => {
        const gp = goalProgress(g);
        const p  = pct(gp.progress, gp.target);
        html += `<div style="margin-bottom:10px">
          <div style="display:flex;justify-content:space-between;margin-bottom:4px">
            <span style="font-size:13px;color:var(--text)">${escHtml(g.name)}</span>
            <span style="font-size:12px;color:var(--muted)">${privVal(fmtS(gp.progress))} / ${privVal(fmtS(gp.target))}</span>
          </div>
          <div class="progress-bar"><div class="progress-fill safe" style="width:${p}%"></div></div>
          ${gp.fulfilled ? `<div style="font-size:11px;color:var(--muted);margin-top:3px">Includes ${privVal(fmtS(gp.fulfilled))} used so far</div>` : ''}
        </div>`;
      });
      html += `</div>`;
    }

    if (!txns.length && !goals.length) {
      html += `<div class="empty-state">
        <div class="empty-state-icon">💰</div>
        <div class="empty-state-text">No data yet.<br>Add your first expense to get started.</div>
      </div>`;
    }

    // Cache data for AI insights
    _dashData = { byCat, budgetMap, expenses, incomeGoalAmt, flexRemaining, nsBudget,
                  grocRemaining, saraRemaining, coBalance, secBalance, month: _activeMonth };

    html += `
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <div class="card-title">AI Insights</div>
          <button id="insights-btn" class="btn btn-sm btn-secondary" onclick="generateInsights()">Generate</button>
        </div>
        <div id="insights-content" style="margin-top:8px;font-size:13px;color:var(--muted)">
          Tap Generate to get AI insights on your spending.
        </div>
      </div>`;

    el.innerHTML = html;
    _tabLastLoad['dashboard'] = Date.now();
    _tabLoadedMonth['dashboard'] = _activeMonth;
  } catch (e) {
    el.innerHTML = `<div class="empty-state"><div class="empty-state-text">Error loading dashboard</div></div>`;
    showToast(e.message, 'error');
  }
}

// ─── Transactions ─────────────────────────────────────────────────────────────


function renderTxnList(txns) {
  const searchEl = document.getElementById('txn-search');
  const catEl    = document.getElementById('txn-cat-filter');
  const listEl   = document.getElementById('txn-list');
  const totalEl  = document.getElementById('txn-filter-total');
  if (!listEl) return;

  const searchVal = (searchEl ? searchEl.value : '').toLowerCase().trim();
  const catVal    = catEl ? catEl.value : '';

  let filtered = txns;
  if (catVal)    filtered = filtered.filter(t => t.category === catVal);
  if (searchVal) filtered = filtered.filter(t => txnDesc(t).toLowerCase().includes(searchVal) || t.category.toLowerCase().includes(searchVal));

  const filteredTotal = filtered.reduce((s, t) => s + parseFloat(t.amount), 0);
  if (totalEl) totalEl.textContent = (catVal || searchVal) ? `${filtered.length} result${filtered.length !== 1 ? 's' : ''} · ${privVal(fmt(filteredTotal))}` : '';

  if (!filtered.length) {
    listEl.innerHTML = `<div class="empty-state"><div class="empty-state-icon">🔍</div><div class="empty-state-text">No matching transactions.</div></div>`;
    return;
  }

  const byDate = {};
  filtered.forEach(t => { (byDate[t.date] = byDate[t.date] || []).push(t); });
  let html = '';
  Object.entries(byDate).forEach(([date, items]) => {
    const label = new Date(date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    html += `<div style="font-size:11px;color:var(--muted);margin:8px 0 4px;font-weight:600;text-transform:uppercase;letter-spacing:0.5px">${label}</div>
      <div class="card" style="padding:0 14px">`;
    items.forEach(t => {
      const desc = txnDesc(t);
      const card = txnCard(t);
      const escapedDesc = desc.replace(/'/g,"\\'");
      const escapedCat = t.category.replace(/'/g,"\\'");
      html += `<div class="list-item">
        <div class="list-item-left">
          <div class="list-item-title">${desc}</div>
          <div class="list-item-sub"><span class="cat-tag">${t.category}</span>${card !== 'Debit' ? ` · <span class="cat-tag">${card}</span>` : ''}${autoTag(t)}</div>
        </div>
        <div class="list-item-right" style="display:flex;align-items:center;gap:6px">
          <span class="amount-expense">${privVal('-' + fmt(t.amount))}</span>
          <button class="btn btn-sm btn-secondary" style="padding:5px 8px" onclick="openEditTxn('${t.id}',${t.amount},'${escapedDesc}','${escapedCat}','${t.date}','${card}')">✎</button>
          <button class="btn btn-sm btn-danger" onclick="deleteTxn('${t.id}')">✕</button>
        </div>
      </div>`;
    });
    html += `</div>`;
  });
  listEl.innerHTML = html;
}

async function loadTransactions(silent = false) {
  showFab();
  const el = document.getElementById('txn-content');
  if (!silent) el.innerHTML = '<div class="loading-spinner"><div class="spinner"></div></div>';
  try {
    const [txns, incomeTxns, allIncomeGoals] = await Promise.all([
      api('GET', 'transactions', `user_id=eq.${currentUserId}&${monthRange(_activeMonth)}&type=eq.expense&category=neq.__card_payment__&select=*&order=date.desc,created_at.desc`),
      api('GET', 'transactions', `user_id=eq.${currentUserId}&${monthRange(_activeMonth)}&type=eq.income&select=*&order=date.desc,created_at.desc`),
      api('GET', 'budgets',      `user_id=eq.${currentUserId}&category=eq.__income_goal__&select=*&order=created_at.desc`),
      loadSettings().catch(() => null),
    ]);

    _txnCache = txns;
    _incomeTxnCache = incomeTxns;

    const totalSpent  = txns.reduce((s, t) => s + parseFloat(t.amount), 0);
    const totalIncome = incomeTxns.reduce((s, t) => s + parseFloat(t.amount), 0);

    const [ty, tm] = _activeMonth.split('-').map(Number);
    const tCycleStartY = tm === 1 ? ty - 1 : ty;
    const tCycleStartM = tm === 1 ? 12 : tm - 1;
    const tCycleStart = `${tCycleStartY}-${String(tCycleStartM).padStart(2, '0')}-25`;
    const tCycleEnd   = `${_activeMonth}-24`;
    const activeGoal = allIncomeGoals.find(g => {
      if (!g.month.includes('_')) return false;
      const [s, e] = g.month.split('_');
      return s <= tCycleEnd && e >= tCycleStart;
    }) || null;
    const incomeGoalAmt = activeGoal ? parseFloat(activeGoal.limit_amount) : null;
    // Remaining = monthly income + any extra income logged via +Log - spent
    const remaining     = incomeGoalAmt != null ? incomeGoalAmt + totalIncome - totalSpent : null;

    // Build category list
    const usedCats = [...new Set(txns.map(t => t.category))].sort();
    const allCats  = ['Normal Spending', ...BUDGET_ITEMS, 'Other'].filter(c => usedCats.includes(c));
    usedCats.forEach(c => { if (!allCats.includes(c)) allCats.push(c); });
    const catOptions = allCats.map(c => `<option value="${c}">${c}</option>`).join('');

    // Spending by category for donut chart
    const byCat = {};
    txns.forEach(t => { byCat[t.category] = (byCat[t.category] || 0) + parseFloat(t.amount); });
    const chartEntries = Object.entries(byCat).sort((a,b) => b[1]-a[1]).slice(0, 8);
    const PIE_COLORS = ['#3b82f6','#f97316','#a855f7','#22c55e','#ec4899','#06b6d4','#eab308','#ef4444'];

    let html = `
      <div class="month-bar">
        <button class="month-nav" onclick="_activeMonth=prevMonth(_activeMonth);loadTransactions()">&#8249;</button>
        <span class="month-label">${monthLabel(_activeMonth)}</span>
        <button class="month-nav" onclick="_activeMonth=nextMonth(_activeMonth);loadTransactions()">&#8250;</button>
      </div>
      <div class="stat-row" style="grid-template-columns:1fr 1fr 1fr;margin-bottom:12px">
        <div class="stat-card"><div class="stat-label">Spent</div><div class="stat-value red">${privVal(fmtS(totalSpent))}</div></div>
        <div class="stat-card" style="cursor:pointer" onclick="openAddIncome()"><div class="stat-label">Income</div><div class="stat-value green">${totalIncome > 0 ? privVal(fmtS(totalIncome)) : '+ Log'}</div></div>
        <div class="stat-card"><div class="stat-label">Remaining</div><div class="stat-value ${remaining != null && remaining >= 0 ? 'green' : 'red'}">${remaining != null ? privVal(fmtS(remaining)) : '—'}</div></div>
      </div>
      ${perDiemButtonsHtml('per-diem-btn')}`;

    if (chartEntries.length > 0) {
      html += `<div class="card" style="margin-bottom:12px">
        <div class="card-title">Spending Breakdown</div>
        <div style="display:flex;align-items:center;gap:16px">
          <div style="position:relative;width:96px;height:96px;flex-shrink:0"><canvas id="txn-donut" width="96" height="96"></canvas></div>
          <div style="flex:1;min-width:0">`;
      chartEntries.forEach(([cat, amt], i) => {
        const p = totalSpent > 0 ? Math.round((amt / totalSpent) * 100) : 0;
        html += `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px">
          <div style="display:flex;align-items:center;gap:6px;min-width:0">
            <div style="width:8px;height:8px;border-radius:50%;background:${PIE_COLORS[i % PIE_COLORS.length]};flex-shrink:0"></div>
            <span style="font-size:11px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${cat}</span>
          </div>
          <span style="font-size:11px;font-weight:700;flex-shrink:0;margin-left:4px">${p}%</span>
        </div>`;
      });
      html += `</div></div></div>`;
    }

    html += `
      <div class="txn-filter-bar">
        <div class="txn-search-wrap">
          <svg class="txn-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input id="txn-search" class="txn-search-input" type="text" placeholder="Search transactions…" oninput="renderTxnList(_txnCache)">
          <button id="txn-search-clear" class="txn-search-clear" style="display:none" onclick="document.getElementById('txn-search').value='';document.getElementById('txn-search-clear').style.display='none';renderTxnList(_txnCache)">✕</button>
        </div>
        <select id="txn-cat-filter" class="txn-cat-select" onchange="renderTxnList(_txnCache)">
          <option value="">All Categories</option>
          ${catOptions}
        </select>
      </div>
      <div id="txn-filter-total" class="txn-filter-total"></div>
      <div id="txn-list"></div>`;

    el.innerHTML = html;
    _tabLastLoad['transactions'] = Date.now();
    _tabLoadedMonth['transactions'] = _activeMonth;

    document.getElementById('txn-search').addEventListener('input', function() {
      document.getElementById('txn-search-clear').style.display = this.value ? 'flex' : 'none';
    });

    renderTxnList(_txnCache);

    if (chartEntries.length > 0) {
      const ctx = document.getElementById('txn-donut')?.getContext('2d');
      if (ctx) {
        if (_txnSpendingChart) { _txnSpendingChart.destroy(); _txnSpendingChart = null; }
        _txnSpendingChart = new Chart(ctx, {
          type: 'doughnut',
          data: {
            labels: chartEntries.map(([cat]) => cat),
            datasets: [{ data: chartEntries.map(([,v]) => v), backgroundColor: PIE_COLORS, borderWidth: 0, hoverOffset: 4 }]
          },
          options: {
            responsive: false,
            plugins: {
              legend: { display: false },
              tooltip: { callbacks: { label: c => `${c.label}: ${_privacyMode ? '••••' : fmt(c.parsed)}` } }
            },
            cutout: '62%',
          }
        });
      }
    }

  } catch (e) {
    el.innerHTML = `<div class="empty-state"><div class="empty-state-text">Error loading</div></div>`;
    showToast(e.message, 'error');
  }
}

function openAddTxn() {
  _autoSuggestedCat = null;
  loadCatCorrections();
  const today = localToday();
  const cats  = ['Normal Spending', ...BUDGET_ITEMS, 'Other'];
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">Add Expense</div>
        <div class="field"><label>Amount</label><input type="number" id="t-amount" placeholder="0.00" step="0.01" min="0" inputmode="decimal"></div>
        <div class="field"><label>Description (optional)</label><input type="text" id="t-desc" placeholder="e.g. Grocery run, Netflix" oninput="debounceCat(this.value)"></div>
        <div class="field"><label>Category <span id="cat-hint" style="font-size:11px;color:var(--muted)"></span></label><select id="t-cat">${cats.map(c => `<option>${c}</option>`).join('')}</select></div>
        <div class="field"><label>Date</label><input type="date" id="t-date" value="${today}"></div>
        <div class="field"><label>Card</label><select id="t-pm">${cardOptions('Debit')}</select></div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" onclick="submitTxn()">Add</button>
        </div>
      </div>
    </div>`;
}

async function submitTxn() {
  const amount = parseFloat(document.getElementById('t-amount').value);
  const category = document.getElementById('t-cat').value;
  const date = document.getElementById('t-date').value;
  const d  = document.getElementById('t-desc').value.trim();
  const pm = document.getElementById('t-pm').value;
  if (!amount || !date) { showToast('Enter amount and date', 'error'); return; }
  const description = JSON.stringify({ d, pm });
  try {
    _cardBalanceCache = null;
    await api('POST', 'transactions', '', { user_id: currentUserId, type: 'expense', amount, category, date, description });
    // Save to correction history if user overrode the suggestion, or picked manually with no suggestion
    if (d) {
      const key = normalizeDesc(d);
      const shouldSave = (_autoSuggestedCat && category !== _autoSuggestedCat) ||
                         (!_autoSuggestedCat && category !== 'Normal Spending');
      if (shouldSave) {
        _catCorrectionsLoaded = false;
        api('POST', 'category_corrections', '', { user_id: currentUserId, description_key: key, category }).catch(() => {});
      }
    }
    closeModal();
    showToast('Expense added', 'success');
    invalidateFinanceTabs();
    reloadActiveTab();
  } catch (e) { showToast(e.message, 'error'); }
}

function openReAddTxn(amount, desc, category, pm) {
  _autoSuggestedCat = null;
  loadCatCorrections();
  const today = localToday();
  const cats = ['Normal Spending', ...BUDGET_ITEMS, 'Other'];
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">Add Expense</div>
        <div class="field"><label>Amount</label><input type="number" id="t-amount" placeholder="0.00" step="0.01" min="0" inputmode="decimal" value="${amount}"></div>
        <div class="field"><label>Description (optional)</label><input type="text" id="t-desc" placeholder="e.g. Grocery run, Netflix" oninput="debounceCat(this.value)" value="${desc}"></div>
        <div class="field"><label>Category <span id="cat-hint" style="font-size:11px;color:var(--muted)"></span></label><select id="t-cat">${cats.map(c => `<option${c===category?' selected':''}>${c}</option>`).join('')}</select></div>
        <div class="field"><label>Date</label><input type="date" id="t-date" value="${today}"></div>
        <div class="field"><label>Card</label><select id="t-pm">${cardOptions(pm)}</select></div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" onclick="submitTxn()">Add</button>
        </div>
      </div>
    </div>`;
}

function openEditTxn(id, amount, desc, category, date, pm) {
  const cats = ['Normal Spending', ...BUDGET_ITEMS, 'Other'];
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">Edit Expense</div>
        <div class="field"><label>Amount</label><input type="number" id="te-amount" placeholder="0.00" step="0.01" min="0" inputmode="decimal" value="${amount}"></div>
        <div class="field"><label>Description (optional)</label><input type="text" id="te-desc" placeholder="e.g. Grocery run" value="${desc}"></div>
        <div class="field"><label>Category</label><select id="te-cat">${cats.map(c => `<option${c===category?' selected':''}>${c}</option>`).join('')}</select></div>
        <div class="field"><label>Date</label><input type="date" id="te-date" value="${date}"></div>
        <div class="field"><label>Card</label><select id="te-pm">${cardOptions(pm)}</select></div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" onclick="submitEditTxn('${id}')">Save</button>
        </div>
      </div>
    </div>`;
}

async function submitEditTxn(id) {
  const amount = parseFloat(document.getElementById('te-amount').value);
  const category = document.getElementById('te-cat').value;
  const date = document.getElementById('te-date').value;
  const d = document.getElementById('te-desc').value.trim();
  const pm = document.getElementById('te-pm').value;
  if (!amount || !date) { showToast('Enter amount and date', 'error'); return; }
  try {
    // Keep the bank-feed link (src/x) and bill link when editing, so the feed never re-proposes it
    const [old] = await api('GET', 'transactions', `id=eq.${id}&select=description`);
    const prev = parseJSONSafe(old?.description);
    const keep = {}; ['src', 'x', 'bill'].forEach(k => { if (prev[k] != null) keep[k] = prev[k]; });
    const description = JSON.stringify({ ...keep, d, pm });
    _cardBalanceCache = null;
    await api('PATCH', 'transactions', `id=eq.${id}`, { amount, category, date, description });
    closeModal();
    showToast('Updated', 'success');
    const activeTab = document.querySelector('.tab.active')?.dataset.tab;
    if (activeTab === 'dashboard') loadDashboard(true);
    else if (activeTab === 'transactions') loadTransactions(true);
    else if (activeTab === 'budget') loadBudget(true);
  } catch (e) { showToast(e.message, 'error'); }
}

function openAddIncome() {
  const today = localToday();
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">Log Income</div>
        ${perDiemButtonsHtml('per-diem-modal-btn')}
        <div class="per-diem-or">or log other income</div>
        <div class="field"><label>Amount</label><input type="number" id="inc-txn-amount" placeholder="0.00" step="0.01" min="0" inputmode="decimal"></div>
        <div class="field"><label>Description (optional)</label><input type="text" id="inc-txn-desc" placeholder="e.g. Paycheck, Freelance"></div>
        <div class="field"><label>Date</label><input type="date" id="inc-txn-date" value="${today}"></div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" onclick="submitIncomeTxn()">Log</button>
        </div>
      </div>
    </div>`;
}

const PER_DIEM_AMOUNT = 142; // default; changeable in Settings → Per diem
let _perDiemBusy = false;
let _perDiemUnlockTimer = null;

function perDiemAmount() {
  const v = parseFloat((_settings || {}).per_diem_amount);
  return v > 0 ? round2(v) : PER_DIEM_AMOUNT;
}
function perDiemAmountLabel(n) {
  return '$' + (Number.isInteger(n) ? n.toLocaleString('en-US') : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
}
// "2026-12-26" → "12-26-2026" (matches the existing "Per Diem MM-DD-YYYY" rows)
function perDiemDateLabel(ymd) { const [y, m, d] = String(ymd).split('-'); return `${m}-${d}-${y}`; }
function perDiemButtonsHtml(id) {
  return `<div class="per-diem-row">
      <button type="button" id="${id}" class="btn per-diem-btn" onclick="logPerDiem()"${_perDiemBusy ? ' disabled' : ''}>Per Diem +${perDiemAmountLabel(perDiemAmount())}</button>
      <button type="button" class="btn per-diem-btn per-diem-manual-btn" onclick="openManualPerDiem()">Manual per diem</button>
    </div>`;
}

function _setPerDiemBusy(on) {
  _perDiemBusy = on;
  document.querySelectorAll('.per-diem-btn').forEach(b => { b.disabled = on; });
}

async function logPerDiem() {
  if (_perDiemBusy) return;
  _setPerDiemBusy(true);
  if (_perDiemUnlockTimer) clearTimeout(_perDiemUnlockTimer);
  _perDiemUnlockTimer = setTimeout(() => _setPerDiemBusy(false), 2000);
  try { await loadSettings(); } catch (_) {}
  const amount = perDiemAmount();
  const date = localToday();
  try {
    const rows = await api('POST', 'transactions', '', {
      user_id: currentUserId,
      type: 'income',
      amount,
      category: 'Income',
      date,
      description: JSON.stringify({ d: `Per Diem ${perDiemDateLabel(date)}`, pm: 'Debit' }),
    });
    const id = Array.isArray(rows) && rows[0] && rows[0].id;
    closeModal();
    delete _tabLastLoad['dashboard'];
    delete _tabLastLoad['budget'];
    loadTransactions(true);
    showToast(`Per Diem ${perDiemAmountLabel(amount)} logged`, 'success', {
      action: 'Undo',
      actionId: 'toast-undo',
      ms: 5000,
      onAction: () => undoPerDiem(id),
    });
    await offerPerDiemToGoal(amount, date, id);
  } catch (e) { showToast(e.message, 'error'); }
}

function openManualPerDiem() {
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">Manual Per Diem</div>
        <div class="hint-text" style="margin-top:-8px">For per diems that aren't the usual amount, like a different job's per diem.</div>
        <div class="field"><label>Amount</label><input type="number" id="mpd-amount" placeholder="0.00" step="0.01" min="0" inputmode="decimal"></div>
        <div class="field"><label>Date</label><input type="date" id="mpd-date" value="${localToday()}"></div>
        <div class="field"><label>Label (optional)</label><input type="text" id="mpd-label" maxlength="60" placeholder="Leave blank for Per Diem MM-DD-YYYY"></div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" id="mpd-save" onclick="submitManualPerDiem()">Log</button>
        </div>
      </div>
    </div>`;
}

async function submitManualPerDiem() {
  const amount = round2(parseFloat(document.getElementById('mpd-amount').value));
  const date = document.getElementById('mpd-date').value;
  const label = document.getElementById('mpd-label').value.trim();
  if (!(amount > 0)) { showToast('Enter an amount', 'error'); return; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { showToast('Pick a date', 'error'); return; }
  const btn = document.getElementById('mpd-save'); if (btn) btn.disabled = true;
  try {
    const rows = await api('POST', 'transactions', '', {
      user_id: currentUserId, type: 'income', amount, category: 'Income', date,
      description: JSON.stringify({ d: label || `Per Diem ${perDiemDateLabel(date)}`, pm: 'Debit' }),
    });
    const id = Array.isArray(rows) && rows[0] && rows[0].id;
    closeModal();
    delete _tabLastLoad['dashboard'];
    delete _tabLastLoad['budget'];
    loadTransactions(true);
    showToast(`Per diem ${fmt(amount)} logged`, 'success', { action: 'Undo', actionId: 'toast-undo', ms: 5000, onAction: () => undoPerDiem(id) });
    await offerPerDiemToGoal(amount, date, id);
  } catch (e) {
    if (btn) btn.disabled = false;
    showToast(e.message, 'error');
  }
}

// After a per diem is logged, ask whether to move it to a goal.
// Moving it = a Normal Spending expense named "<Goal name> goal" + the goal deposit (same as today).
let _pdOffer = null;
async function offerPerDiemToGoal(amount, date, incomeId) {
  let goals = [];
  try { goals = await api('GET', 'savings_goals', `user_id=eq.${currentUserId}&select=id,name,current_amount&order=created_at`); await loadClosedGoals(); goals = openGoalsOnly(goals); } catch (_) { return; }
  if (!goals.length) return;
  _pdOffer = { amount: round2(amount), date, incomeId, goals, busy: false };
  const opts = goals.map((g, i) => `<option value="${g.id}"${/lebanon/i.test(g.name) ? ' selected' : ''} data-i="${i}">${escHtml(g.name)} · ${privVal(fmt(g.current_amount))}</option>`).join('');
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">Send this per diem to a goal?</div>
        <div class="hint-text" style="margin-top:-8px">${fmt(amount)} was logged as income. Sending it to a goal logs a Normal Spending expense named "&lt;Goal name&gt; goal" and adds ${fmt(amount)} to that goal.</div>
        <div class="field"><label>Goal</label><select id="pd-goal">${opts}</select></div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Not now</button>
          <button class="btn btn-primary" id="pd-send" onclick="sendPerDiemToGoal()">Send to goal</button>
        </div>
      </div>
    </div>`;
}

async function sendPerDiemToGoal() {
  const o = _pdOffer;
  if (!o || o.busy) return;
  const goalId = document.getElementById('pd-goal')?.value;
  const goal = o.goals.find(g => g.id === goalId);
  if (!goal) { showToast('Pick a goal', 'error'); return; }
  o.busy = true;
  const btn = document.getElementById('pd-send'); if (btn) btn.disabled = true;
  let expense = null;
  try {
    [expense] = await api('POST', 'transactions', '', {
      user_id: currentUserId, type: 'expense', amount: o.amount, category: 'Normal Spending', date: o.date,
      description: JSON.stringify({ d: `${goal.name} goal`, pm: 'Debit' }),
    });
    const [fresh] = await api('GET', 'savings_goals', `id=eq.${goal.id}&select=current_amount`);
    const base = fresh ? parseFloat(fresh.current_amount || 0) : parseFloat(goal.current_amount || 0);
    await api('PATCH', 'savings_goals', `id=eq.${goal.id}`, { current_amount: round2(base + o.amount) });
    _pdOffer = null;
    closeModal();
    invalidateFinanceTabs();
    showToast(`${fmt(o.amount)} sent to ${goal.name}`, 'success');
    reloadActiveTab();
  } catch (e) {
    if (expense && expense.id) await api('DELETE', 'transactions', `id=eq.${expense.id}`).catch(() => {});
    o.busy = false;
    if (btn) btn.disabled = false;
    showToast(e.message, 'error');
  }
}

async function undoPerDiem(id) {
  if (!id) return;
  try {
    await api('DELETE', 'transactions', `id=eq.${id}`);
    if (_pdOffer && _pdOffer.incomeId === id) { _pdOffer = null; closeModal(); }
    delete _tabLastLoad['dashboard'];
    delete _tabLastLoad['budget'];
    showToast('Per Diem undone', 'info');
    loadTransactions(true);
  } catch (e) { showToast(e.message, 'error');
  }
}

async function submitIncomeTxn() {
  const amount = parseFloat(document.getElementById('inc-txn-amount').value);
  const date = document.getElementById('inc-txn-date').value;
  const d = document.getElementById('inc-txn-desc').value.trim();
  if (!amount || !date) { showToast('Enter amount and date', 'error'); return; }
  const description = JSON.stringify({ d, pm: 'Debit' });
  try {
    await api('POST', 'transactions', '', { user_id: currentUserId, type: 'income', amount, category: 'Income', date, description });
    closeModal();
    showToast('Income logged', 'success');
    // Force Dashboard and Budget to refresh so the new income shows everywhere
    delete _tabLastLoad['dashboard'];
    delete _tabLastLoad['budget'];
    loadTransactions(true);
  } catch (e) { showToast(e.message, 'error'); }
}

async function deleteTxn(id) {
  if (!await showConfirm('Delete this transaction?')) return;
  try {
    _cardBalanceCache = null;
    await api('DELETE', 'transactions', `id=eq.${id}`);
    _cardBalanceCache = null;
    invalidateFinanceTabs();
    showToast('Deleted', 'success');
    loadTransactions(true);
  } catch (e) { showToast(e.message, 'error'); }
}

function openCardPayment(card, balance) {
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">${card}</div>
        <div style="text-align:center;margin-bottom:${Math.abs(balance) > 0.005 ? '8px' : '16px'}">
          <div style="font-size:13px;color:var(--muted)">Current Balance</div>
          <div style="font-size:28px;font-weight:800;color:${balance > 0 ? 'var(--red)' : 'var(--green)'}">$${Math.abs(balance).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}</div>
        </div>
        ${Math.abs(balance) > 0.005 ? `<div style="text-align:center;margin-bottom:16px"><button class="btn btn-secondary" style="font-size:12px;padding:4px 14px;opacity:0.8" onclick="resetCardBalance('${card}',${balance})">Reset to $0</button></div>` : ''}
        <div class="field">
          <label>Payment Amount</label>
          <input type="number" id="cp-amount" placeholder="0.00" step="0.01" min="0" inputmode="decimal">
        </div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" onclick="submitCardPayment('${card}')">Record Payment</button>
        </div>
      </div>
    </div>`;
}

async function resetCardBalance(card, balance) {
  const displayAmt = `$${Math.abs(balance).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
  if (!await showConfirm(`Zero out ${card} balance (${displayAmt})?`, 'Reset')) return;
  const date = localToday();
  try {
    _cardBalanceCache = null;
    await api('POST','transactions','',{user_id:currentUserId,type:'expense',amount:balance,category:'__card_payment__',date,description:JSON.stringify({d:'Balance Reset',pm:card})});
    closeModal();
    showToast(`${card} reset to $0`,'success');
    loadDashboard(true);
  } catch(e) { showToast(e.message,'error'); }
}

async function submitCardPayment(card) {
  const amount = parseFloat(document.getElementById('cp-amount').value);
  if (!amount || amount <= 0) { showToast('Enter a valid amount', 'error'); return; }
  const date = localToday();
  try {
    _cardBalanceCache = null;
    await api('POST', 'transactions', '', { user_id: currentUserId, type: 'expense', amount, category: '__card_payment__', date, description: JSON.stringify({ d: 'Card Payment', pm: card }) });
    closeModal();
    showToast('Payment recorded', 'success');
    loadDashboard(true);
  } catch (e) { showToast(e.message, 'error'); }
}

// ─── Budget ──────────────────────────────────────────────────────────────────

const BUDGET_ITEMS = ['Rent','Groceries','Phone Bill','Electric Bill','Hospital Bill','Sara Allowance','Savings','Baba Allowance','Auto Insurance','Subscriptions','Car Payment'];


async function loadBudget(silent = false) {
  hideFab();
  const el = document.getElementById('budget-content');
  if (!silent) el.innerHTML = '<div class="loading-spinner"><div class="spinner"></div></div>';
  try {
    const [budgets, allIncomeGoals, transactions, incomeTxns] = await Promise.all([
      api('GET', 'budgets',      `user_id=eq.${currentUserId}&month=eq.${_activeMonth}&category=neq.__income_goal__&select=*`),
      api('GET', 'budgets',      `user_id=eq.${currentUserId}&category=eq.__income_goal__&select=*&order=created_at.desc`),
      api('GET', 'transactions', `user_id=eq.${currentUserId}&${monthRange(_activeMonth)}&type=eq.expense&category=neq.__card_payment__&select=amount,category`),
      api('GET', 'transactions', `user_id=eq.${currentUserId}&${monthRange(_activeMonth)}&type=eq.income&select=amount`),
    ]);

    // Ensure all budget items exist for this month — create any missing ones at the scheduled amount, or $0
    const existingCats = new Set(budgets.map(b => b.category));
    const missing = BUDGET_ITEMS.filter(cat => {
      if (existingCats.has(cat)) return false;
      // Hospital Bill stays off the books once the 15-month term ends.
      if (cat === 'Hospital Bill' && hospitalBillBudgetFor(_activeMonth) === 0) return false;
      return true;
    });
    if (missing.length > 0 && _activeMonth >= currMonth()) {
      await Promise.all(missing.map(cat =>
        api('POST', 'budgets', '', { user_id: currentUserId, month: _activeMonth, category: cat, limit_amount: scheduledBudgetAmount(cat, _activeMonth) ?? 0 })
      ));
      return loadBudget();
    }

    // Spending per category from actual transactions
    const spentMap = {};
    transactions.forEach(t => {
      spentMap[t.category] = (spentMap[t.category] || 0) + parseFloat(t.amount);
    });

    const budgetMap = {};
    budgets.forEach(b => { budgetMap[b.category] = b; });
    const ordered = BUDGET_ITEMS.map(cat => budgetMap[cat]).filter(Boolean)
      .filter(b => !(b.category === 'Hospital Bill' && hospitalBillBudgetFor(_activeMonth) === 0));
    ordered.forEach(b => {
      const scheduled = scheduledBudgetAmount(b.category, _activeMonth);
      if (scheduled != null) b.limit_amount = scheduled;
    });
    ordered.forEach(b => {
      if (b.category === 'Phone Bill') {
        b.limit_amount = effectivePhoneBillBudget(_activeMonth, spentMap['Phone Bill'] || 0) ?? b.limit_amount;
      }
    });

    // Active income goal — match against active month's cycle
    const [by, bm] = _activeMonth.split('-').map(Number);
    const bCycleStartY = bm === 1 ? by - 1 : by;
    const bCycleStartM = bm === 1 ? 12 : bm - 1;
    const bCycleStart = `${bCycleStartY}-${String(bCycleStartM).padStart(2, '0')}-25`;
    const bCycleEnd   = `${_activeMonth}-24`;
    const activeGoal = allIncomeGoals.find(g => {
      if (!g.month.includes('_')) return false;
      const [s, e] = g.month.split('_');
      return s <= bCycleEnd && e >= bCycleStart;
    }) || null;
    const extraIncome   = incomeTxns.reduce((s, t) => s + parseFloat(t.amount), 0);
    const incomeGoalAmt = activeGoal ? parseFloat(activeGoal.limit_amount) + extraIncome : null;
    const totalBudgeted = ordered.reduce((s, b) => s + parseFloat(b.limit_amount), 0);
    const normalSpending = incomeGoalAmt != null ? incomeGoalAmt - totalBudgeted : null;

    const nsSpent  = spentMap['Normal Spending'] || 0;
    const nsBudget = normalSpending;

    let html = `<div class="month-bar">
      <span class="month-label">${monthLabel(_activeMonth)}</span>
      <button class="btn btn-sm btn-secondary" onclick="copyAllFromLastMonth()">↩ Copy All</button>
    </div>`;

    // Normal Spending card — always first
    if (nsBudget !== null) {
      const nsP = nsBudget > 0 ? pct(nsSpent, nsBudget) : 0;
      html += `
        <div class="card" style="margin-bottom:8px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
            <div style="font-size:15px;font-weight:700">Normal Spending</div>
            <span style="font-size:11px;color:var(--muted)">Income − Fixed</span>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:${nsBudget > 0 ? '6px' : '0'}">
            <span><span style="color:${nsSpent > 0 ? 'var(--red)' : 'var(--muted)'}">${privVal(fmt(nsSpent))}</span>${nsBudget > 0 ? `<span style="color:var(--muted)"> / </span><span style="color:${nsBudget - nsSpent >= 0 ? 'var(--green)' : 'var(--red)'}">${privVal((nsBudget - nsSpent < 0 ? '-' : '') + fmt(nsBudget - nsSpent))}</span>` : ''}</span>
            <span style="color:var(--muted)">${nsBudget > 0 ? 'Budget: ' + privVal(fmt(nsBudget)) : 'Set income goal to see budget'}</span>
          </div>
          ${nsBudget > 0 ? `
          <div class="progress-bar"><div class="progress-fill ${nsP >= 100 ? 'over' : nsP >= 80 ? 'warn' : 'safe'}" style="width:${nsP}%"></div></div>
          <div style="text-align:right;font-size:11px;color:var(--muted);margin-top:3px">${nsP}%</div>
          ` : ''}
        </div>`;
    }

    ordered.forEach(b => {
      const budget = parseFloat(b.limit_amount);
      const spent  = spentMap[b.category] || 0;
      const p      = budget > 0 ? pct(spent, budget) : 0;
      const overBudget = budget > 0 && spent - budget > 0.001;
      html += `
        <div class="card" style="margin-bottom:8px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
            <div style="font-size:15px;font-weight:700">${b.category}</div>
            <div style="display:flex;gap:4px">
              <button class="btn btn-sm btn-secondary" onclick="copyFromLastMonth('${b.id}','${b.category}')" title="Copy from last month">↩ Last</button>
              <button class="btn btn-sm btn-secondary" onclick="openEditBudget('${b.id}','${b.category}',${budget})">Edit</button>
            </div>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:${budget > 0 ? '6px' : '0'}">
            <span><span style="color:${spent > 0 ? 'var(--red)' : 'var(--muted)'}">${privVal(fmt(spent))}</span>${budget > 0 ? `<span style="color:var(--muted)"> / </span><span style="color:${budget - spent >= 0 ? 'var(--green)' : 'var(--red)'}">${privVal((budget - spent < 0 ? '-' : '') + fmt(budget - spent))}</span>` : ''}</span>
            <span style="color:var(--muted)">${budget > 0 ? 'Budget: ' + privVal(fmt(budget)) : 'No budget set'}</span>
          </div>
          ${b.category === 'Phone Bill'
            ? `<div class="hint-text" style="margin:4px 0 0">${phoneBillTurnHint(_activeMonth)}</div>`
            : b.category === 'Hospital Bill' && hospitalBillHint(_activeMonth)
            ? `<div class="hint-text" style="margin:4px 0 0">${hospitalBillHint(_activeMonth)}</div>`
            : ''}
          ${budget > 0 ? `
          <div class="progress-bar"><div class="progress-fill ${overBudget ? 'over' : p >= 80 ? 'warn' : 'safe'}" style="width:${p}%"></div></div>
          <div style="text-align:right;font-size:11px;color:var(--muted);margin-top:3px">${p}%</div>
          ` : ''}
        </div>`;
    });



    el.innerHTML = html;
    _tabLastLoad['budget'] = Date.now();
    _tabLoadedMonth['budget'] = _activeMonth;
  } catch (e) {
    el.innerHTML = `<div class="empty-state"><div class="empty-state-text">Error loading</div></div>`;
    showToast(e.message, 'error');
  }
}

function openEditBudget(id, cat, amount) {
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">${cat}</div>
        <div class="field">
          <label>Amount for ${monthLabel(_activeMonth)}</label>
          <input type="number" id="b-limit" step="0.01" min="0" value="${amount === 0 ? '' : amount}" placeholder="0.00" inputmode="decimal">
        </div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" onclick="submitEditBudget('${id}')">Save</button>
        </div>
      </div>
    </div>`;
}

async function submitEditBudget(id) {
  const val   = document.getElementById('b-limit').value;
  const limit = val === '' ? 0 : parseFloat(val);
  if (isNaN(limit)) { showToast('Enter a valid amount', 'error'); return; }
  try {
    await api('PATCH', 'budgets', `id=eq.${id}`, { limit_amount: limit });
    closeModal(); showToast('Saved', 'success'); loadBudget(true);
  } catch (e) { showToast(e.message, 'error'); }
}

async function copyAllFromLastMonth() {
  const lastMonth = prevMonth(_activeMonth);
  try {
    const [lastBudgets, currentBudgets] = await Promise.all([
      api('GET', 'budgets', `user_id=eq.${currentUserId}&month=eq.${lastMonth}&category=neq.__income_goal__&select=*`),
      api('GET', 'budgets', `user_id=eq.${currentUserId}&month=eq.${_activeMonth}&category=neq.__income_goal__&select=*`),
    ]);
    if (!lastBudgets.length) { showToast('No budgets set for last month', 'info'); return; }
    const lastMap = {};
    lastBudgets.forEach(b => { lastMap[b.category] = parseFloat(b.limit_amount); });
    const currentMap = {};
    currentBudgets.forEach(b => { currentMap[b.category] = b.id; });
    const updates = BUDGET_ITEMS.filter(cat => currentMap[cat] && (scheduledBudgetAmount(cat, _activeMonth) != null || lastMap[cat] > 0));
    if (!updates.length) { showToast('Nothing to copy', 'info'); return; }
    await Promise.all(updates.map(cat => {
      const scheduled = scheduledBudgetAmount(cat, _activeMonth);
      const amount = scheduled != null ? scheduled : lastMap[cat];
      return api('PATCH', 'budgets', `id=eq.${currentMap[cat]}`, { limit_amount: amount });
    }));
    showToast(`Copied ${updates.length} categories`, 'success');
    loadBudget(true);
  } catch (e) { showToast(e.message, 'error'); }
}

async function copyFromLastMonth(currentId, category) {
  const lastMonth = prevMonth(_activeMonth);
  try {
    const rows = await api('GET', 'budgets', `user_id=eq.${currentUserId}&month=eq.${lastMonth}&category=eq.${encodeURIComponent(category)}&select=*`);
    const scheduled = scheduledBudgetAmount(category, _activeMonth);
    if (scheduled != null) {
      await api('PATCH', 'budgets', `id=eq.${currentId}`, { limit_amount: scheduled });
      showToast(`Set to ${fmt(scheduled)}`, 'success');
      loadBudget(true);
      return;
    }
    if (!rows.length || parseFloat(rows[0].limit_amount) === 0) {
      showToast('No budget set for last month', 'info'); return;
    }
    const amount = parseFloat(rows[0].limit_amount);
    await api('PATCH', 'budgets', `id=eq.${currentId}`, { limit_amount: amount });
    showToast(`Copied ${fmt(amount)}`, 'success');
    loadBudget(true);
  } catch (e) { showToast(e.message, 'error'); }
}

// ─── Savings ─────────────────────────────────────────────────────────────────

async function loadSavings(silent = false) {
  hideFab();
  const el = document.getElementById('savings-content');
  if (!silent) el.innerHTML = '<div class="loading-spinner"><div class="spinner"></div></div>';
  try {
    const [goalsAll, fmap] = await Promise.all([
      api('GET', 'savings_goals', `user_id=eq.${currentUserId}&select=*&order=created_at`),
      getGoalFulfillmentMap(),
      loadSettings(),
      loadTripCosts().catch(() => []),
      loadClosedGoals(),
    ]);
    attachFulfillments(goalsAll, await backfillLebanonTicket(goalsAll, fmap));
    _goalsCache = goalsAll;
    let goals = goalsAll;
    const closedGoalsHtml = closedGoalsSectionHtml(goals);
    goals = openGoalsOnly(goals);
    const totalSaved     = goals.reduce((s, g) => s + goalProgress(g).saved, 0);
    const totalFulfilled = goals.reduce((s, g) => s + goalProgress(g).fulfilled, 0);
    const totalTarget    = goals.reduce((s, g) => s + goalProgress(g).target, 0);

    let html = `<div class="page-header">
      <span class="section-title">Goals</span>
      <button class="btn btn-primary btn-sm" onclick="openAddGoal()">+ Add Goal</button>
    </div>`;

    if (goals.length) {
      html += `<div class="card" style="margin-bottom:12px">
        <div style="display:flex;justify-content:space-between;margin-bottom:4px">
          <span style="color:var(--muted);font-size:13px">Total Saved</span>
          <span style="font-weight:700;color:var(--green)">${privVal(fmt(totalSaved))}</span>
        </div>`;
      if (totalFulfilled > 0) {
        html += `
        <div style="display:flex;justify-content:space-between;margin-bottom:4px">
          <span style="color:var(--muted);font-size:13px">Used so far</span>
          <span style="font-weight:700;color:var(--green)">${privVal(fmt(totalFulfilled))}</span>
        </div>
        <div style="display:flex;justify-content:space-between;margin-bottom:4px">
          <span style="color:var(--muted);font-size:13px">Toward Goals</span>
          <span style="font-weight:700">${privVal(fmt(totalSaved + totalFulfilled))}</span>
        </div>`;
      }
      html += `
        <div style="display:flex;justify-content:space-between">
          <span style="color:var(--muted);font-size:13px">Total Target</span>
          <span style="font-weight:700">${privVal(fmt(totalTarget))}</span>
        </div>
      </div>`;

      goals.forEach(g => {
        const gp  = goalProgress(g);
        const p   = pct(gp.progress, gp.target);
        let extra = '';
        let monthlyNeeded = null;
        const trip = goalTrip(g);
        const tripOn = trip && trip.on;
        if (g.target_date && !tripOn) {
          // Calendar-day difference in local time (new Date('YYYY-MM-DD') is UTC midnight,
          // which made goals look past due from ~7 PM ET the evening before)
          const diff = daysUntil(g.target_date);
          if (diff === 0) {
            extra = 'Due today';
          } else if (diff > 0) {
            extra = `${diff} day${diff !== 1 ? 's' : ''} left`;
            if (gp.remaining > 0) {
              const monthsLeft = Math.max(1, Math.ceil(diff / 30.44));
              monthlyNeeded = gp.remaining / monthsLeft;
            }
          } else {
            extra = 'Past target date';
          }
        }
        const entries = goalFulfillments(g).slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
        let fulfillHtml = '<button class="btn btn-sm btn-secondary fulfill-add" onclick="openLogFulfilled(\'' + g.id + '\')">Log used amount</button>';
        if (entries.length) {
          fulfillHtml = `<div class="fulfill-list">
            <div class="fulfill-list-title">Used so far</div>`;
          entries.forEach(e => {
            const eid = String(e.id || '').replace(/[^a-zA-Z0-9_-]/g, '');
            fulfillHtml += `<div class="fulfill-item">
              <div class="fulfill-item-left">
                <div class="fulfill-item-title">${escHtml(e.label || 'Used')}</div>
                <div class="fulfill-item-sub">${e.date ? fmtDate(e.date) : ''}</div>
              </div>
              <span class="fulfill-item-amt">${privVal(fmt(e.amount))}</span>
              <button class="btn btn-sm btn-danger" onclick="deleteFulfilled('${g.id}','${eid}')">✕</button>
            </div>`;
          });
          fulfillHtml += `</div>
            <button class="btn btn-sm btn-secondary fulfill-add" onclick="openLogFulfilled('${g.id}')">+ Log another used amount</button>`;
        }
        html += `<div class="card">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:8px;gap:8px;flex-wrap:wrap">
            <div style="min-width:0;flex:1">
              <div style="font-size:16px;font-weight:700">${escHtml(g.name)}</div>
              ${extra ? `<div style="font-size:12px;color:var(--muted);margin-top:2px">${extra}${monthlyNeeded ? ` · <span style="color:var(--accent)">${privVal(fmt(monthlyNeeded))}/mo needed</span>` : ''}</div>` : ''}
            </div>
            <div class="goal-actions">
              <button class="btn btn-sm btn-primary" onclick="openDeposit('${g.id}',${gp.saved})">+ Add</button>
              <button class="btn btn-sm btn-secondary" onclick="openWithdraw('${g.id}',${gp.saved})">− Withdraw</button>
              ${tripOn ? '' : `<button class="btn btn-sm btn-secondary" onclick="openTripSettings('${g.id}')" aria-label="Trip mode">✈</button>`}
              <button class="btn btn-sm btn-danger" onclick="deleteGoal('${g.id}')">✕</button>
            </div>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:6px">
            <span style="color:var(--green);font-weight:700">${privVal(fmt(gp.progress))}</span>
            <span style="color:var(--muted)">of ${privVal(fmt(gp.target))}</span>
          </div>
          <div class="goal-used-row">
            <span>Saved <strong style="color:var(--text)">${privVal(fmt(gp.saved))}</strong></span>
            <span>Used so far <strong style="color:var(--text)">${privVal(fmt(gp.fulfilled))}</strong></span>
          </div>
          <div style="text-align:right;font-size:12px;color:var(--muted);margin-bottom:6px">${gp.remaining > 0 ? privVal(fmt(gp.remaining)) + ' remaining' : (gp.progress > gp.target + 0.004 ? 'Goal met · ' + privVal(fmt(gp.progress - gp.target)) + ' over' : 'Goal met')}</div>
          <div class="progress-bar"><div class="progress-fill safe" style="width:${p}%"></div></div>
          <div style="text-align:right;font-size:12px;color:var(--muted);margin-top:4px">${p}% complete</div>
          ${tripOn ? tripSectionHtml(g, gp) : ''}
          ${fulfillHtml}
          ${goalIsMet(g) ? `<button class="btn btn-secondary close-goal-btn" onclick="openCloseGoal('${g.id}')">Close goal</button>` : ''}
        </div>`;
      });
    } else {
      html += `<div class="empty-state"><div class="empty-state-icon">🎯</div><div class="empty-state-text">No savings goals yet.<br>Tap "Add Goal" to create one.</div></div>`;
    }
    html += closedGoalsHtml;

    el.innerHTML = html;
    _tabLastLoad['savings'] = Date.now();
  } catch (e) {
    el.innerHTML = `<div class="empty-state"><div class="empty-state-text">Error loading</div></div>`;
    showToast(e.message, 'error');
  }
}

function openAddGoal() {
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">New Goal</div>
        <div class="field"><label>Goal Name</label><input type="text" id="g-name" placeholder="e.g. Emergency Fund, Vacation"></div>
        <div class="field"><label>Target Amount</label><input type="number" id="g-target" placeholder="0.00" step="0.01" min="0" inputmode="decimal"></div>
        <div class="field"><label>Starting Amount</label><input type="number" id="g-current" placeholder="0.00" step="0.01" min="0" value="0" inputmode="decimal"></div>
        <div class="field"><label>Target Date (optional)</label><input type="date" id="g-date"></div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" onclick="submitGoal()">Create</button>
        </div>
      </div>
    </div>`;
}

async function submitGoal() {
  const name        = document.getElementById('g-name').value.trim();
  const target      = parseFloat(document.getElementById('g-target').value);
  const current     = parseFloat(document.getElementById('g-current').value || 0);
  const target_date = document.getElementById('g-date').value || null;
  if (!name || !target) { showToast('Fill in name and target amount', 'error'); return; }
  try {
    await api('POST', 'savings_goals', '', { user_id: currentUserId, name, target_amount: target, current_amount: current, target_date });
    closeModal(); showToast('Goal created', 'success'); loadSavings(true);
  } catch (e) { showToast(e.message, 'error'); }
}

function openDeposit(id, current) {
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">Add to Goal</div>
        <div class="field"><label>Current Balance: ${privVal(fmt(current))}</label></div>
        <div class="field"><label>Deposit Amount</label><input type="number" id="dep-amount" placeholder="0.00" step="0.01" min="0" inputmode="decimal"></div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" onclick="submitDeposit('${id}',${current})">Add</button>
        </div>
      </div>
    </div>`;
}

async function submitDeposit(id, current) {
  const deposit = parseFloat(document.getElementById('dep-amount').value);
  if (!(deposit > 0)) { showToast('Enter an amount', 'error'); return; }
  try {
    const [fresh] = await api('GET', 'savings_goals', `id=eq.${id}&select=current_amount`);
    const base = fresh ? parseFloat(fresh.current_amount || 0) : current;
    await api('PATCH', 'savings_goals', `id=eq.${id}`, { current_amount: Math.round((base + deposit) * 100) / 100 });
    closeModal(); showToast('Deposit added', 'success'); loadSavings(true);
  } catch (e) { showToast(e.message, 'error'); }
}

function openWithdraw(id, current) {
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">Withdraw from Goal</div>
        <div class="field"><label>Current Balance: ${privVal(fmt(current))}</label></div>
        <div class="field"><label>Withdraw Amount</label><input type="number" id="wdr-amount" placeholder="0.00" step="0.01" min="0" inputmode="decimal"></div>
        <div class="field"><label>What is it for? (optional)</label><input type="text" id="wdr-label" maxlength="60" placeholder="e.g. Plane ticket, Hotel"></div>
        <div class="hint-text" style="margin-top:-6px">Withdrawals are counted under "Used so far", so they still count toward the goal.</div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" onclick="submitWithdraw('${id}',${current})">Withdraw</button>
        </div>
      </div>
    </div>`;
}

async function submitWithdraw(id, current) {
  const amount = parseFloat(document.getElementById('wdr-amount').value);
  if (!amount) { showToast('Enter an amount', 'error'); return; }
  try {
    const [fresh] = await api('GET', 'savings_goals', `id=eq.${id}&select=current_amount`);
    const base = fresh ? parseFloat(fresh.current_amount || 0) : current;
    if (amount > base + 0.001) { showToast('Amount exceeds current balance', 'error'); return; }
    const label = (document.getElementById('wdr-label')?.value || '').trim() || 'Withdrawal';
    const amt = Math.round(amount * 100) / 100;
    await api('PATCH', 'savings_goals', `id=eq.${id}`, { current_amount: Math.round((base - amount) * 100) / 100 });
    // Track it as used so far (same store as logged used amounts). subtracted = amount,
    // so removing the entry later puts the money back into the saved balance.
    try {
      const map = await getGoalFulfillmentMap();
      const entry = { id: newKey(), label, amount: amt, date: localToday(), subtracted: amt, kind: 'withdrawal' };
      map[id] = [...(Array.isArray(map[id]) ? map[id] : []), entry];
      await saveGoalFulfillmentMap(map);
    } catch (_) {
      showToast('Withdrawal saved, but it could not be added to Used so far', 'error');
      closeModal(); loadSavings(true); return;
    }
    closeModal(); showToast('Withdrawal saved and counted as used', 'success'); loadSavings(true);
  } catch (e) { showToast(e.message, 'error'); }
}

async function deleteGoal(id) {
  if (!await showConfirm('Delete this savings goal?')) return;
  try {
    await api('DELETE', 'savings_goals', `id=eq.${id}`);
    const map = await getGoalFulfillmentMap();
    if (map[id]) { delete map[id]; await saveGoalFulfillmentMap(map).catch(() => {}); }
    showToast('Deleted', 'success'); loadSavings(true);
  } catch (e) { showToast(e.message, 'error'); }
}

function openLogFulfilled(id, prefill = null) {
  _fulfillPrefill = prefill;
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">Log Used Amount</div>
        <div style="font-size:13px;color:var(--muted);margin-top:-10px;margin-bottom:16px;line-height:1.45">For money already spent from this goal, like a plane ticket. It shows under "Used so far" and still counts toward the goal.</div>
        <div class="field"><label>What did you pay for?</label><input type="text" id="ff-label" placeholder="e.g. Plane ticket" value="${prefill ? escHtml(prefill.label) : ''}"></div>
        <div class="field"><label>Amount</label><input type="number" id="ff-amount" placeholder="0.00" step="0.01" min="0" inputmode="decimal" value="${prefill ? prefill.amount : ''}"></div>
        <div class="field"><label>Date</label><input type="date" id="ff-date" value="${localToday()}"></div>
        <div class="field-check">
          <input type="checkbox" id="ff-subtract" checked>
          <div class="field-check-body">
            <label for="ff-subtract">Also remove this from the saved balance</label>
            <div class="hint">Use this if you paid from this goal's savings, so the spent money isn't counted twice.</div>
          </div>
        </div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" onclick="submitLogFulfilled('${id}')">Save</button>
        </div>
      </div>
    </div>`;
}

let _fulfillPrefill = null;
async function submitLogFulfilled(id) {
  const label = document.getElementById('ff-label').value.trim();
  const amount = parseFloat(document.getElementById('ff-amount').value);
  const date = document.getElementById('ff-date').value || localToday();
  const subtract = document.getElementById('ff-subtract').checked;
  if (!label) { showToast('Enter what you paid for', 'error'); return; }
  if (!amount || amount <= 0) { showToast('Enter an amount', 'error'); return; }
  try {
    const rows = await api('GET', 'savings_goals', `id=eq.${id}&select=*`);
    const goal = rows[0];
    if (!goal) { showToast('Goal not found', 'error'); return; }
    const saved = parseFloat(goal.current_amount || 0);
    const subtracted = subtract ? Math.min(amount, Math.max(0, saved)) : 0;
    const entry = {
      id: (crypto.randomUUID && crypto.randomUUID()) || ('f-' + Date.now() + '-' + Math.random().toString(36).slice(2)),
      label,
      amount: parseFloat(amount.toFixed(2)),
      date,
      subtracted: parseFloat(subtracted.toFixed(2)),
    };
    const map = await getGoalFulfillmentMap();
    map[id] = [...(Array.isArray(map[id]) ? map[id] : []), entry];
    await saveGoalFulfillmentMap(map);
    if (subtracted) await api('PATCH', 'savings_goals', `id=eq.${id}`, { current_amount: parseFloat((saved - subtracted).toFixed(2)) });
    if (_fulfillPrefill && _fulfillPrefill.costId) {
      await linkTripCostToFulfilled(_fulfillPrefill.costId, entry.id).catch(() => {});
    }
    _fulfillPrefill = null;
    closeModal();
    showToast(subtracted ? 'Used amount logged and removed from saved balance' : 'Used amount logged', 'success');
    loadSavings(true);
  } catch (e) { showToast(e.message, 'error'); }
}

async function deleteFulfilled(goalId, entryId) {
  if (!await showConfirm('Remove this used amount?')) return;
  try {
    const rows = await api('GET', 'savings_goals', `id=eq.${goalId}&select=*`);
    const goal = rows[0];
    if (!goal) { showToast('Goal not found', 'error'); return; }
    const map = await getGoalFulfillmentMap();
    const entries = Array.isArray(map[goalId]) ? map[goalId] : [];
    const entry = entries.find(e => String(e.id) === String(entryId));
    const next = entries.filter(e => String(e.id) !== String(entryId));
    if (next.length) map[goalId] = next; else delete map[goalId];
    await saveGoalFulfillmentMap(map);
    const restore = entry ? parseFloat(entry.subtracted || 0) : 0;
    if (restore) {
      await api('PATCH', 'savings_goals', `id=eq.${goalId}`, { current_amount: parseFloat((parseFloat(goal.current_amount || 0) + restore).toFixed(2)) });
    }
    showToast('Used amount removed', 'success');
    loadSavings(true);
  } catch (e) { showToast(e.message, 'error'); }
}

// ─── Month Rollover ───────────────────────────────────────────────────────────

// checkMonthRollover() lives in features.js (claim-first, settings-driven).

// ─── Investments ──────────────────────────────────────────────────────────────

let _investChart = null;

const PORTFOLIO_RANGES = ['1M', '3M', '6M', '1Y', 'YTD', 'All'];
const PORTFOLIO_RANGE_KEY = 'helm-portfolio-range';
const PORTFOLIO_CHART_MAX = 72;
let _portfolioChartState = null;
let _portfolioChartFocus = null;

function readPortfolioRange() {
  const v = localStorage.getItem(PORTFOLIO_RANGE_KEY);
  return PORTFOLIO_RANGES.includes(v) ? v : 'All';
}

function writePortfolioRange(key) {
  if (PORTFOLIO_RANGES.includes(key)) localStorage.setItem(PORTFOLIO_RANGE_KEY, key);
}

function addMonthsYmd(ymd, months) {
  const [y, m, d] = ymd.split('-').map(Number);
  let yy = y, mm = m + months;
  while (mm <= 0) { mm += 12; yy -= 1; }
  while (mm > 12) { mm -= 12; yy += 1; }
  const last = new Date(yy, mm, 0).getDate();
  const dd = Math.min(d, last);
  return `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

function portfolioRangeStart(key, todayStr) {
  if (!key || key === 'All') return null;
  const [y] = todayStr.split('-').map(Number);
  if (key === 'YTD') return `${y}-01-01`;
  if (key === '1M') return addMonthsYmd(todayStr, -1);
  if (key === '3M') return addMonthsYmd(todayStr, -3);
  if (key === '6M') return addMonthsYmd(todayStr, -6);
  if (key === '1Y') return addMonthsYmd(todayStr, -12);
  return null;
}

function slicePortfolioSeries(dates, totals, acctSeries, start) {
  if (!start) return { dates, totals, acctSeries };
  const firstIdx = dates.findIndex(d => d >= start);
  if (firstIdx === -1) return { dates: [], totals: [], acctSeries: (acctSeries || []).map(a => ({ ...a, values: [] })) };
  if (firstIdx > 0 && dates[firstIdx] !== start) {
    return {
      dates: [start, ...dates.slice(firstIdx)],
      totals: [totals[firstIdx - 1], ...totals.slice(firstIdx)],
      acctSeries: (acctSeries || []).map(a => ({ ...a, values: [a.values[firstIdx - 1], ...a.values.slice(firstIdx)] })),
    };
  }
  return {
    dates: dates.slice(firstIdx),
    totals: totals.slice(firstIdx),
    acctSeries: (acctSeries || []).map(a => ({ ...a, values: a.values.slice(firstIdx) })),
  };
}

function thinPortfolioPoints(dates, totals, acctSeries, max = PORTFOLIO_CHART_MAX) {
  const n = dates.length;
  if (n <= max) return { dates, totals, acctSeries };
  const idx = [0];
  const inner = max - 2;
  for (let b = 0; b < inner; b++) {
    const lo = Math.floor(b * (n - 2) / inner) + 1;
    const hi = Math.floor((b + 1) * (n - 2) / inner) + 1;
    if (lo >= n - 1) break;
    let minI = lo, maxI = lo;
    for (let i = lo; i < hi && i < n - 1; i++) {
      if (totals[i] < totals[minI]) minI = i;
      if (totals[i] > totals[maxI]) maxI = i;
    }
    const mid = totals[lo];
    const pick = Math.abs(totals[maxI] - mid) >= Math.abs(totals[minI] - mid) ? maxI : minI;
    if (idx[idx.length - 1] !== pick) idx.push(pick);
  }
  if (idx[idx.length - 1] !== n - 1) idx.push(n - 1);
  return {
    dates: idx.map(i => dates[i]),
    totals: idx.map(i => totals[i]),
    acctSeries: (acctSeries || []).map(a => ({ ...a, values: idx.map(i => a.values[i]) })),
  };
}

function portfolioRangeChange(values) {
  const nums = (values || []).filter(v => v != null && Number.isFinite(Number(v)));
  if (nums.length < 2) return null;
  const first = nums[0], last = nums[nums.length - 1];
  const delta = last - first;
  const pct = first !== 0 ? (delta / first) * 100 : null;
  return { delta, pct, first, last };
}

function isolatePortfolioSeries(dates, values) {
  const d = [], v = [];
  for (let i = 0; i < (dates || []).length; i++) {
    if (values[i] != null && Number.isFinite(Number(values[i]))) { d.push(dates[i]); v.push(values[i]); }
  }
  return { dates: d, values: v };
}

function setPortfolioChartFocus(id) {
  if (!id || id === 'total') _portfolioChartFocus = null;
  else if (_portfolioChartFocus === id) _portfolioChartFocus = null;
  else _portfolioChartFocus = id;
  renderPortfolioChart();
}

function portfolioChartLabel(d, range) {
  const dt = new Date(d + 'T12:00:00');
  if (range === '1M' || range === '3M') return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return dt.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
}

function setPortfolioRange(key) {
  if (!PORTFOLIO_RANGES.includes(key)) return;
  writePortfolioRange(key);
  renderPortfolioChart();
}

function renderPortfolioChart() {
  const st = _portfolioChartState;
  if (!st) return;
  const range = readPortfolioRange();
  const start = portfolioRangeStart(range, st.todayStr);
  const sliced = slicePortfolioSeries(st.dates, st.totals, st.acctSeries, start);
  const focusId = _portfolioChartFocus;
  const focusAcct = focusId
    ? ((st.acctSeries || []).find(a => a.id === focusId) || (st.accounts || []).find(a => a.id === focusId))
    : null;
  const titleEl = document.getElementById('portfolio-chart-title');
  const changeEl = document.getElementById('portfolio-range-change');
  const wrap = document.getElementById('invest-chart-wrap');
  const empty = document.getElementById('invest-chart-empty');
  if (titleEl) titleEl.textContent = focusAcct ? focusAcct.name : 'Portfolio Value';
  document.querySelectorAll('#portfolio-range-picker button').forEach(b => {
    const on = b.dataset.range === range;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  document.querySelectorAll('#portfolio-chart-focus button').forEach(b => {
    const on = (!focusId && b.dataset.focus === 'total') || b.dataset.focus === focusId;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  document.querySelectorAll('.portfolio-acct-card').forEach(c => {
    c.classList.toggle('selected', !!focusId && c.dataset.accountId === focusId);
  });

  let seriesDates, seriesValues, seriesLabel, seriesColor;
  if (focusAcct) {
    const raw = (sliced.acctSeries || []).find(a => a.id === focusAcct.id);
    const iso = isolatePortfolioSeries(sliced.dates, raw ? raw.values : []);
    seriesDates = iso.dates;
    seriesValues = iso.values;
    seriesLabel = focusAcct.name;
    seriesColor = cssVar('--chart-line', '#b0bbff');
  } else {
    seriesDates = sliced.dates;
    seriesValues = sliced.totals;
    seriesLabel = 'Total';
    seriesColor = cssVar('--chart-line', '#b0bbff');
  }

  const ch = portfolioRangeChange(seriesValues);
  if (changeEl) {
    if (!ch) {
      changeEl.textContent = '';
      changeEl.style.color = 'var(--muted)';
    } else {
      const money = (ch.delta >= 0 ? '+' : '-') + fmt(ch.delta);
      const pct = ch.pct == null ? '' : ` (${ch.delta >= 0 ? '+' : '-'}${Math.abs(ch.pct).toFixed(1)}%)`;
      changeEl.textContent = _privacyMode ? '••••' : money + pct;
      changeEl.style.color = ch.delta > 0 ? 'var(--green)' : ch.delta < 0 ? 'var(--red)' : 'var(--muted)';
    }
  }
  if (!seriesDates || seriesDates.length < 2) {
    if (_investChart) { _investChart.destroy(); _investChart = null; }
    if (wrap) wrap.style.display = 'none';
    if (empty) empty.style.display = '';
    return;
  }
  if (wrap) wrap.style.display = '';
  if (empty) empty.style.display = 'none';
  const thinned = thinPortfolioPoints(seriesDates, seriesValues, []);
  const canvas = document.getElementById('invest-chart');
  if (!canvas) return;
  if (_investChart) { _investChart.destroy(); _investChart = null; }
  _investChart = new Chart(canvas.getContext('2d'), {
    type: 'line',
    data: {
      labels: thinned.dates.map(d => portfolioChartLabel(d, range)),
      datasets: [{
        label: seriesLabel,
        data: thinned.totals,
        borderColor: seriesColor,
        backgroundColor: cssVar('--chart-fill', 'rgba(139,156,255,0.16)'),
        tension: 0.3, fill: true,
        pointRadius: 0, pointHoverRadius: 4, borderWidth: 2,
      }],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: c => (c.dataset.label ? c.dataset.label + ': ' : '') + (_privacyMode ? '••••' : '$' + c.parsed.y.toLocaleString()) } },
      },
      scales: {
        x: { ticks: { color: cssVar('--chart-tick', '#aeb3c6'), font: { size: 10 }, autoSkip: true, maxTicksLimit: 6 }, grid: { color: cssVar('--chart-grid', 'rgba(255,255,255,0.08)') } },
        y: { ticks: { color: cssVar('--chart-tick', '#aeb3c6'), font: { size: 10 }, callback: v => _privacyMode ? '••••' : '$' + v.toLocaleString() }, grid: { color: cssVar('--chart-grid', 'rgba(255,255,255,0.08)') } },
      }
    }
  });
}

let _marketsTimer = null;
let _goldTimer = null;

function fetchGoldPrice() {
  fetch('https://api.coingecko.com/api/v3/simple/price?ids=pax-gold&vs_currencies=usd&include_24hr_change=true', { cache: 'no-store' })
    .then(r => r.json())
    .then(data => {
      const price     = data['pax-gold']?.usd;
      const changePct = data['pax-gold']?.usd_24h_change;
      const priceEl   = document.getElementById('gold-price');
      const changeEl  = document.getElementById('gold-change');
      if (priceEl && price) {
        priceEl.textContent = '$' + price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        if (changeEl && changePct != null) {
          const change = price * (changePct / (100 + changePct));
          changeEl.textContent = (change >= 0 ? '▲' : '▼') + ' $' + Math.abs(change).toFixed(2) + ' (' + Math.abs(changePct).toFixed(2) + '%)';
          changeEl.style.color = change >= 0 ? 'var(--green)' : 'var(--red)';
        }
      }
    })
    .catch(() => {
      const el2 = document.getElementById('gold-price');
      if (el2) el2.textContent = 'Unavailable';
    });
  // Auto-refresh every 6 hours — restart timer each call so only one runs at a time
  clearTimeout(_goldTimer);
  _goldTimer = setTimeout(fetchGoldPrice, 6 * 60 * 60 * 1000);
}

async function loadPortfolio(silent = false) {
  hideFab();
  const el = document.getElementById('portfolio-content');
  if (!silent) el.innerHTML = '<div class="loading-spinner"><div class="spinner"></div></div>';
  try {
    let [accounts, snapshots, allHoldings, savingsGoals] = await Promise.all([
      api('GET', 'investment_accounts',  `user_id=eq.${currentUserId}&select=*&order=created_at`),
      apiAll('investment_snapshots', `user_id=eq.${currentUserId}&select=*&order=date.asc,created_at.asc,id.asc`),
      api('GET', 'crypto_holdings',      `user_id=eq.${currentUserId}&select=*`).catch(() => []),
      api('GET', 'savings_goals',        `user_id=eq.${currentUserId}&select=id,current_amount`).catch(() => []),
      loadEfWithdrawals(),
    ]);
    _accountsCache = accounts;
    await loadSettings().catch(() => {});
    await loadSideAccount().catch(() => {});
    const cleaned = await removeLegacyExperimentAccounts(accounts, snapshots);
    accounts = cleaned.accounts;
    snapshots = cleaned.snapshots;
    _accountsCache = accounts;
    const tradingAcct = await ensureTrackedTradingAccount(accounts);
    _accountsCache = accounts;

    // Build holdings map
    const holdingsByAcct = {};
    allHoldings.forEach(h => {
      if (!holdingsByAcct[h.account_id]) holdingsByAcct[h.account_id] = [];
      holdingsByAcct[h.account_id].push(h);
    });

    const livePrices = await fetchCryptoPriceMap(allHoldings.map(h => h.coin_symbol)).catch(() => ({}));
    const sideQuotes = await fetchStockQuotes([
      ..._sidePos.map(p => p.s), ..._sideOrd.map(o => o.s), ...getWatchlist()
    ]).catch(() => ({}));

    // Same-day snapshot upsert in place, including a $0 total if holdings were cleared
    const todayStr = localToday();
    let tradingTracked = null, tradingDisplay = null, tradingPriced = false;
    if (tradingAcct) {
      tradingTracked = sideAccountValue(sideQuotes);
      tradingPriced = _sidePos.some(pr => sideQuotes[pr.s]?.price > 0);
      tradingDisplay = tradingTracked;
      try {
        await upsertTodaySnapshot(tradingAcct.id, tradingDisplay);
        let updated = false;
        snapshots.forEach(sn => {
          if (sn.account_id === tradingAcct.id && sn.date === todayStr) { sn.balance = tradingDisplay; updated = true; }
        });
        if (!updated) snapshots.push({ account_id: tradingAcct.id, date: todayStr, balance: tradingDisplay });
      } catch (_) {}
    }
    for (const a of accounts) {
      if (a.account_type !== 'Crypto') continue;
      const live = holdingsLiveValue(holdingsByAcct[a.id] || [], livePrices);
      if (live.missing) continue;
      try {
        await upsertTodaySnapshot(a.id, live.total);
        let updated = false;
        snapshots.forEach(sn => {
          if (sn.account_id === a.id && sn.date === todayStr) { sn.balance = live.total; updated = true; }
        });
        if (!updated) snapshots.push({ account_id: a.id, date: todayStr, balance: live.total });
      } catch (_) {}
    }

    // Latest balance per account
    const latestByAcct = {};
    snapshots.forEach(s => { latestByAcct[s.account_id] = parseFloat(s.balance); });
    const total = Object.values(latestByAcct).reduce((a, b) => a + b, 0);
    await loadClosedGoals();
    const savingsTotal = openGoalsOnly(savingsGoals).reduce((s, g) => s + parseFloat(g.current_amount || 0), 0);
    const netWorth = total + savingsTotal;

    // Portfolio chart: sum all balances per date
    const byDate = {};
    snapshots.forEach(s => {
      byDate[s.date] = byDate[s.date] || {};
      byDate[s.date][s.account_id] = parseFloat(s.balance);
    });
    const chartDates  = Object.keys(byDate).sort();
    // For each date, carry forward latest known balance per account
    const knownBals   = {};
    const chartTotals = chartDates.map(date => {
      Object.assign(knownBals, byDate[date]);
      return Object.values(knownBals).reduce((a, b) => a + b, 0);
    });

    let html = `<div class="page-header">
      <span class="section-title">Investments</span>
      <button class="btn btn-primary btn-sm" onclick="openAddAccount()">+ Add Account</button>
    </div>
    <div class="nw-banner" style="margin-bottom:8px">
      <div class="nw-label">Net Worth</div>
      <div class="nw-value">${privVal(fmtS(netWorth))}</div>
      <div style="font-size:11px;color:var(--muted);margin-top:4px">Portfolio + Savings</div>
    </div>
    <div class="stat-row two" style="margin-bottom:12px">
      <div class="nw-banner" style="flex:1;margin-bottom:0">
        <div class="nw-label">Portfolio</div>
        <div class="nw-value" style="font-size:22px">${privVal(fmtS(total))}</div>
      </div>
      <div class="nw-banner" style="flex:1;margin-bottom:0" id="gold-card">
        <div class="nw-label">Gold price · PAXG ≈ 1 oz</div>
        <div class="nw-value" id="gold-price" style="font-size:18px">—</div>
        <div style="font-size:11px;color:var(--muted);margin-top:2px" id="gold-change"></div>
      </div>
    </div>
    `;

    if (chartDates.length) {
      const rangeSel = readPortfolioRange();
      const rangeBtns = PORTFOLIO_RANGES.map(k =>
        `<button type="button" role="tab" data-range="${k}" class="${k === rangeSel ? 'active' : ''}" aria-selected="${k === rangeSel ? 'true' : 'false'}" onclick="setPortfolioRange('${k}')">${k}</button>`
      ).join('');
      const focusBtns = `<button type="button" role="tab" data-focus="total" class="active" aria-selected="true" onclick="setPortfolioChartFocus('total')">Total</button>` +
        accounts.map(a => `<button type="button" role="tab" data-focus="${a.id}" aria-selected="false" onclick="setPortfolioChartFocus('${a.id}')">${escHtml(a.name)}</button>`).join('');
      html += `<div class="card" id="portfolio-chart-card">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:8px">
          <div class="card-title" id="portfolio-chart-title" style="margin-bottom:0">Portfolio Value</div>
          <div id="portfolio-range-change" style="font-size:13px;font-weight:700;text-align:right;line-height:1.2"></div>
        </div>
        <div class="chart-focus-row" id="portfolio-chart-focus" role="tablist" aria-label="Chart series">${focusBtns}</div>
        <div class="range-toggle" id="portfolio-range-picker" role="tablist" aria-label="Portfolio time range">${rangeBtns}</div>
        <div class="chart-wrap" id="invest-chart-wrap"><canvas id="invest-chart"></canvas></div>
        <div id="invest-chart-empty" class="hint-text" style="display:none;text-align:center;padding:36px 12px">Not enough history yet</div>
      </div>`;
    }

    if (accounts.length) {
      accounts.forEach(a => {
        if (tradingAcct && a.id === tradingAcct.id) {
          html += tradingAccountCardHtml(a, sideQuotes, { display: tradingDisplay, priced: tradingPriced });
          return;
        }
        const balance    = latestByAcct[a.id];
        const acctSnaps  = snapshots.filter(s => s.account_id === a.id);
        const lastSnap   = acctSnaps[acctSnaps.length - 1];
        const lastDate   = lastSnap
          ? new Date(lastSnap.date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
          : 'No data';
        const isCrypto   = a.account_type === 'Crypto';
        const holdings   = holdingsByAcct[a.id] || [];
        const live = isCrypto ? holdingsLiveValue(holdings, livePrices) : null;
        const holdingsLine = isCrypto && holdings.length
          ? `<div style="font-size:11px;color:var(--muted);margin-top:2px">${holdings.map(h => (_privacyMode ? '••••' : parseFloat(h.amount)) + ' ' + escHtml(h.coin_symbol.toUpperCase())).join(' · ')}</div>`
          : '';
        const actionBtn  = isCrypto
          ? `<button class="btn btn-sm btn-primary" onclick="openEditHoldings('${a.id}')">Edit Holdings</button>`
          : `<button class="btn btn-sm btn-primary" onclick="openLogBalance('${a.id}')">Log Balance</button>`;
        const displayBal = (isCrypto && live && !live.missing) ? live.total : balance;
        const liveLine = (isCrypto && live && !live.missing)
          ? `<div style="font-size:11px;color:var(--muted);margin-top:2px">Live${live.change != null ? ` · <span style="color:${live.change>=0?'var(--green)':'var(--red)'}">${live.change>=0?'+':''}${privVal(fmt(live.change))} today</span>` : ''}</div>`
          : `<div style="font-size:11px;color:var(--muted);margin-top:2px">Updated ${lastDate}</div>`;
        html += `<div class="card portfolio-acct-card" data-account-id="${a.id}" onclick="if(!event.target.closest('button'))setPortfolioChartFocus('${a.id}')">
          <div style="display:flex;justify-content:space-between;align-items:flex-start">
            <div>
              <div style="font-size:16px;font-weight:700">${escHtml(a.name)}</div>
              <div style="font-size:12px;color:var(--muted);margin-top:2px">${a.institution ? escHtml(a.institution) + ' · ' : ''}${escHtml(a.account_type)}</div>
              ${holdingsLine}
              ${liveLine}
            </div>
            <div style="text-align:right">
              <div style="font-size:22px;font-weight:800;color:var(--green)">${displayBal != null ? privVal(fmtS(displayBal)) : '—'}</div>
              <div style="display:flex;gap:6px;margin-top:6px;justify-content:flex-end">
                ${actionBtn}
                ${!isCrypto && balance != null ? `<button class="btn btn-sm btn-secondary" onclick="openEfWithdraw('${a.id}')">Withdraw</button>` : ''}
                <button class="btn btn-sm btn-danger" onclick="deleteAccount('${a.id}')">✕</button>
              </div>
            </div>
          </div>
          ${efWithdrawalsHtml(a.id)}
        </div>`;
      });
    } else {
      html += `<div class="empty-state"><div class="empty-state-icon">📈</div><div class="empty-state-text">No investment accounts yet.<br>Tap "Add Account" to get started.</div></div>`;
    }

    el.innerHTML = html;
    _tabLastLoad['portfolio'] = Date.now();

    fetchGoldPrice();

    if (chartDates.length) {
      const acctSeries = accounts.map(a => {
        let lastKnown = null;
        const values = chartDates.map(date => {
          if (byDate[date]?.[a.id] !== undefined) lastKnown = byDate[date][a.id];
          return lastKnown;
        });
        return { id: a.id, name: a.name, values };
      }).filter(a => a.values.some(v => v != null));
      _portfolioChartFocus = null;
      _portfolioChartState = { dates: chartDates, totals: chartTotals, acctSeries, accounts: accounts.map(a => ({ id: a.id, name: a.name })), todayStr };
      renderPortfolioChart();
    } else {
      _portfolioChartState = null;
      _portfolioChartFocus = null;
    }
  } catch (e) {
    el.innerHTML = `<div class="empty-state"><div class="empty-state-text">Error loading</div></div>`;
    showToast(e.message, 'error');
  }
}

function openAddAccount() {
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">Add Investment Account</div>
        <div class="field"><label>Account Name</label><input type="text" id="a-name" placeholder="e.g. Roth IRA, 401k, Brokerage"></div>
        <div class="field"><label>Institution (optional)</label><input type="text" id="a-inst" placeholder="e.g. Fidelity, Vanguard, Robinhood"></div>
        <div class="field"><label>Account Type</label>
          <select id="a-type">${ACCOUNT_TYPES.map(t => `<option>${t}</option>`).join('')}</select>
        </div>
        <div class="field"><label>Current Balance</label><input type="number" id="a-bal" placeholder="0.00" step="0.01" min="0" inputmode="decimal"></div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" onclick="submitAccount()">Add</button>
        </div>
      </div>
    </div>`;
}

async function submitAccount() {
  const name         = document.getElementById('a-name').value.trim();
  const institution  = document.getElementById('a-inst').value.trim();
  const account_type = document.getElementById('a-type').value;
  const balance      = parseFloat(document.getElementById('a-bal').value || 0);
  if (!name) { showToast('Enter account name', 'error'); return; }
  try {
    const [acct] = await api('POST', 'investment_accounts', '', { user_id: currentUserId, name, institution, account_type });
    const balRaw = document.getElementById('a-bal').value;
    if (balRaw !== '' && !isNaN(balance) && balance >= 0) {
      await api('POST', 'investment_snapshots', '', {
        account_id: acct.id, user_id: currentUserId,
        date: localToday(), balance, contributions: balance
      });
    }
    closeModal(); showToast('Account added', 'success'); loadPortfolio(true);
  } catch (e) { showToast(e.message, 'error'); }
}

function openLogBalance(accountId) {
  const accountName = escHtml((_accountsCache.find(a => a.id === accountId) || {}).name || 'Account');
  const today = localToday();
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">Log Balance — ${accountName}</div>
        <div class="field"><label>Current Balance</label><input type="number" id="s-bal" placeholder="0.00" step="0.01" min="0" inputmode="decimal"></div>
        <div class="field"><label>Date</label><input type="date" id="s-date" value="${today}"></div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" onclick="submitSnapshot('${accountId}')">Save</button>
        </div>
      </div>
    </div>`;
}

async function submitSnapshot(accountId) {
  const balance = parseFloat(document.getElementById('s-bal').value);
  const date    = document.getElementById('s-date').value;
  if (document.getElementById('s-bal').value === '' || isNaN(balance) || balance < 0 || !date) { showToast('Fill in balance and date', 'error'); return; }
  try {
    const existing = await api('GET', 'investment_snapshots', `account_id=eq.${accountId}&user_id=eq.${currentUserId}&date=eq.${date}&select=id&order=created_at.desc`);
    if (existing[0]) await api('PATCH', 'investment_snapshots', `id=eq.${existing[0].id}`, { balance });
    else await api('POST', 'investment_snapshots', '', { account_id: accountId, user_id: currentUserId, date, balance, contributions: 0 });
    closeModal(); showToast('Balance logged', 'success'); loadPortfolio(true);
  } catch (e) { showToast(e.message, 'error'); }
}

async function deleteAccount(id) {
  if (!await showConfirm('Delete this account and all its history?')) return;
  try {
    await api('DELETE', 'investment_snapshots', `account_id=eq.${id}`);
    await api('DELETE', 'crypto_holdings',      `account_id=eq.${id}&user_id=eq.${currentUserId}`).catch(() => {});
    await api('DELETE', 'investment_accounts',  `id=eq.${id}`);
    if ((_settings || {}).side_account_id === id) {
      saveSettings({ ..._settings, side_account_id: null }).catch(() => {});
    }
    showToast('Deleted', 'success'); loadPortfolio(true);
  } catch (e) { showToast(e.message, 'error'); }
}

// ─── Crypto Holdings ──────────────────────────────────────────────────────────

async function autoUpdateCryptoSnapshots(accounts, existingSnaps, holdingsByAcct) {
  const today = localToday();
  const needsUpdate = accounts.filter(a =>
    a.account_type === 'Crypto' &&
    (holdingsByAcct[a.id] || []).length > 0 &&
    !existingSnaps.some(s => s.account_id === a.id && s.date === today)
  );
  if (!needsUpdate.length) return [];
  try {
    const tickers = await fetchJSON('https://api.coinpaprika.com/v1/tickers?quotes=USD&limit=2000');
    const priceMap = {};
    tickers.forEach(t => { if (!priceMap[t.symbol.toUpperCase()]) priceMap[t.symbol.toUpperCase()] = t.quotes?.USD?.price || 0; });

    // CoinGecko fallback for coins not found in CoinPaprika
    const allSymbols = [...new Set(needsUpdate.flatMap(a => (holdingsByAcct[a.id] || []).map(h => h.coin_symbol.toUpperCase())))];
    const cgNeeded = COINGECKO_COINS.filter(c => allSymbols.includes(c.sym) && !priceMap[c.sym]);
    if (cgNeeded.length) {
      try {
        const cgData = await fetchJSON(`https://api.coingecko.com/api/v3/simple/price?ids=${cgNeeded.map(c => c.cgId).join(',')}&vs_currencies=usd`);
        cgNeeded.forEach(c => { if (cgData[c.cgId]?.usd) priceMap[c.sym] = cgData[c.cgId].usd; });
      } catch (_) {}
    }

    const created = [];
    await Promise.all(needsUpdate.map(async a => {
      const missingPrice = (holdingsByAcct[a.id] || []).some(h => parseFloat(h.amount) > 0 && !priceMap[h.coin_symbol.toUpperCase()]);
      if (missingPrice) return; // skip today rather than save an understated value
      const total = (holdingsByAcct[a.id] || []).reduce((sum, h) =>
        sum + parseFloat(h.amount) * (priceMap[h.coin_symbol.toUpperCase()] || 0), 0);
      if (total <= 0) return;
      try {
        const [snap] = await api('POST', 'investment_snapshots', '', {
          account_id: a.id, user_id: currentUserId,
          date: today, balance: Math.round(total * 100) / 100, contributions: 0,
        });
        if (snap) created.push(snap);
      } catch (_) {}
    }));
    return created;
  } catch (_) { return []; }
}

function openEditHoldings(accountId) {
  const accountName = escHtml((_accountsCache.find(a => a.id === accountId) || {}).name || 'Account');
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">Crypto Holdings — ${accountName}</div>
        <div style="font-size:12px;color:var(--muted);margin-bottom:14px">Balance updates from live prices. Leave the list empty and save to clear holdings.</div>
        <div id="holdings-rows"></div>
        <button class="btn btn-secondary btn-sm" style="width:100%;margin-bottom:16px" onclick="addHoldingRow()">+ Add Coin</button>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" onclick="saveHoldings('${accountId}')">Save</button>
        </div>
      </div>
    </div>`;
  loadHoldingsIntoModal(accountId);
}

async function loadHoldingsIntoModal(accountId) {
  try {
    const rows = await api('GET', 'crypto_holdings', `account_id=eq.${accountId}&user_id=eq.${currentUserId}&select=*`);
    const container = document.getElementById('holdings-rows');
    if (!container) return;
    if (rows.length) {
      rows.forEach(h => addHoldingRow(h.coin_symbol.toUpperCase(), h.amount));
    } else {
      addHoldingRow();
    }
  } catch (_) { addHoldingRow(); }
}

function addHoldingRow(symbol = '', amount = '') {
  const container = document.getElementById('holdings-rows');
  if (!container) return;
  const row = document.createElement('div');
  row.className = 'holding-row';
  row.style.cssText = 'display:flex;gap:8px;margin-bottom:8px;align-items:center';
  row.innerHTML = `
    <input type="text" placeholder="BTC" value="${symbol}" maxlength="10"
      style="width:72px;padding:10px;background:var(--bg-input);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:13px;text-transform:uppercase"
      oninput="this.value=this.value.toUpperCase()">
    <input type="number" placeholder="Amount" value="${amount}" min="0" step="any" inputmode="decimal"
      style="flex:1;padding:10px;background:var(--bg-input);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:13px">
    <button onclick="this.parentElement.remove()" style="background:none;border:none;color:var(--red);font-size:20px;cursor:pointer;padding:4px;line-height:1;flex-shrink:0">×</button>`;
  container.appendChild(row);
}

async function saveHoldings(accountId) {
  const rows = document.querySelectorAll('#holdings-rows .holding-row');
  const holdings = [];
  for (const row of rows) {
    const [symInput, amtInput] = row.querySelectorAll('input');
    const sym = symInput.value.trim().toUpperCase();
    const amt = parseFloat(amtInput.value);
    if (!sym || !amt || amt <= 0) continue;
    holdings.push({ user_id: currentUserId, account_id: accountId, coin_symbol: sym, amount: amt });
  }
  try {
    const existing = await api('GET', 'crypto_holdings', `account_id=eq.${accountId}&user_id=eq.${currentUserId}&select=id,coin_symbol`);
    const bySym = {};
    existing.forEach(r => {
      const sym = (r.coin_symbol || '').toUpperCase();
      (bySym[sym] = bySym[sym] || []).push(r);
    });
    const keepIds = new Set();
    for (const h of holdings) {
      const list = bySym[h.coin_symbol] || [];
      const row = list.shift();
      if (row) {
        await api('PATCH', 'crypto_holdings', `id=eq.${row.id}`, { amount: h.amount, coin_symbol: h.coin_symbol });
        keepIds.add(row.id);
      } else {
        const [created] = await api('POST', 'crypto_holdings', '', h);
        if (created) keepIds.add(created.id);
      }
    }
    // Only remove leftover rows after the new list is safely stored
    for (const r of existing) {
      if (!keepIds.has(r.id)) await api('DELETE', 'crypto_holdings', `id=eq.${r.id}`);
    }
    const today = localToday();
    await api('DELETE', 'investment_snapshots', `account_id=eq.${accountId}&user_id=eq.${currentUserId}&date=eq.${today}`).catch(() => {});
    closeModal();
    showToast('Holdings saved', 'success');
    loadPortfolio(true);
  } catch (e) { showToast(e.message, 'error'); }
}

// ─── Monthly Income Goal ──────────────────────────────────────────────────────

function openSetIncome(existingId, currentAmount, currentStart, currentEnd) {
  const today = new Date();
  let defaultStart, defaultEnd;
  if (currentStart && currentEnd) {
    defaultStart = currentStart;
    defaultEnd   = currentEnd;
  } else {
    const day = today.getDate();
    let y = today.getFullYear(), m = today.getMonth() + 1;
    if (day < 25) {
      m--; if (m < 1) { m = 12; y--; }
    }
    defaultStart = `${y}-${String(m).padStart(2,'0')}-25`;
    const endM = m === 12 ? 1 : m + 1;
    const endY = m === 12 ? y + 1 : y;
    defaultEnd = `${endY}-${String(endM).padStart(2,'0')}-24`;
  }

  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">Set Income Cycle</div>
        <div class="field">
          <label>Expected Income Amount</label>
          <input type="number" id="inc-amount" placeholder="0.00" step="0.01" min="0"
            inputmode="decimal" value="${currentAmount || ''}">
        </div>
        <div class="field">
          <label>Cycle Start Date</label>
          <input type="date" id="inc-start" value="${defaultStart}">
        </div>
        <div class="field">
          <label>Cycle End Date</label>
          <input type="date" id="inc-end" value="${defaultEnd}">
        </div>
        <div style="font-size:12px;color:var(--muted);margin-top:-8px;margin-bottom:12px">
          e.g. Jan 25 → Feb 24 for a 25th-of-month pay cycle
        </div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" onclick="submitSetIncome('${existingId}')">Save</button>
        </div>
      </div>
    </div>`;
}

async function submitSetIncome(existingId) {
  const amount    = parseFloat(document.getElementById('inc-amount').value);
  const startDate = document.getElementById('inc-start').value;
  const endDate   = document.getElementById('inc-end').value;
  if (!amount || !startDate || !endDate) { showToast('Fill in all fields', 'error'); return; }
  if (startDate >= endDate) { showToast('End date must be after start date', 'error'); return; }
  const monthKey = `${startDate}_${endDate}`;
  try {
    if (existingId) {
      await api('PATCH', 'budgets', `id=eq.${existingId}`, { limit_amount: amount, month: monthKey });
    } else {
      await api('POST', 'budgets', '', { user_id: currentUserId, month: monthKey, category: '__income_goal__', limit_amount: amount });
    }
    closeModal();
    showToast('Income cycle saved', 'success');
    loadDashboard(true);
  } catch (e) { showToast(e.message, 'error'); }
}

// ─── Markets ──────────────────────────────────────────────────────────────────

const MARKET_CRYPTOS = [
  { sym: 'BTC',  name: 'Bitcoin',   cpSym: 'BTC'  },
  { sym: 'ETH',  name: 'Ethereum',  cpSym: 'ETH'  },
  { sym: 'SOL',  name: 'Solana',    cpSym: 'SOL'  },
  { sym: 'XRP',  name: 'XRP',       cpSym: 'XRP'  },
  { sym: 'BNB',  name: 'BNB',       cpSym: 'BNB'  },
  { sym: 'ADA',  name: 'Cardano',   cpSym: 'ADA'  },
  { sym: 'AVAX', name: 'Avalanche', cpSym: 'AVAX' },
  { sym: 'POL',  name: 'Polygon',   cpSym: 'MATIC' }, // CoinPaprika still uses MATIC
  { sym: 'CRO',  name: 'Cronos',    cpSym: 'CRO'  },
];

// Coins sourced from CoinGecko (not on CoinPaprika)
const COINGECKO_COINS = [
  { sym: 'CDCETH', name: 'CDC Staked ETH', cgId: 'crypto-com-staked-eth' },
];

function fmtMarketCap(n) {
  if (n >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
  if (n >= 1e9)  return '$' + (n / 1e9).toFixed(1) + 'B';
  return '$' + (n / 1e6).toFixed(0) + 'M';
}

function fetchJSON(url, ms = 8000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  return fetch(url, { signal: ctrl.signal, cache: 'no-store' })
    .then(r => { clearTimeout(t); if (!r.ok) throw new Error(r.status); return r.json(); })
    .catch(e => { clearTimeout(t); throw e; });
}

async function loadMarkets(silent = false) {
  hideFab();
  const el = document.getElementById('markets-content');
  if (!silent || !el.innerHTML.trim() || el.querySelector('.loading-spinner') || el.querySelector('.empty-state')) {
    el.innerHTML = '<div class="loading-spinner"><div class="spinner"></div></div>';
    silent = false;
  }
  try {
    const cgIds = COINGECKO_COINS.map(c => c.cgId).join(',');
    const [cpTickersResult, fngResult, cpGlobalResult, cgResult] = await Promise.allSettled([
      fetchJSON('https://api.coinpaprika.com/v1/tickers?quotes=USD&limit=2000'),
      fetchJSON('https://api.alternative.me/fng/'),
      fetchJSON('https://api.coinpaprika.com/v1/global'),
      fetchJSON(`https://api.coingecko.com/api/v3/simple/price?ids=${cgIds}&vs_currencies=usd&include_24hr_change=true`),
    ]);

    // Build symbol → ticker map from CoinPaprika
    const cpTickers = cpTickersResult.status === 'fulfilled' ? cpTickersResult.value : [];
    const tickerMap = {};
    cpTickers.forEach(t => { if (!tickerMap[t.symbol]) tickerMap[t.symbol] = t; });

    const fng      = fngResult.status      === 'fulfilled' ? fngResult.value?.data?.[0] : null;
    const cpGlobal = cpGlobalResult.status === 'fulfilled' ? cpGlobalResult.value : null;

    const watch = getWatchlist();
    const stockQuotes = await fetchStockQuotes(watch).catch(() => ({}));
    const updatedAt = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    let html = `<div class="page-header">
      <span class="section-title">Markets</span>
      <button class="btn btn-sm btn-secondary" onclick="loadMarkets()">↻ Refresh</button>
    </div>
    <div style="font-size:11px;color:var(--muted);text-align:right;margin-bottom:8px" id="markets-updated">Updated ${updatedAt}</div>`;
    html += quotesConfig().key ? stocksCardHtml(stockQuotes, watch) : stocksSetupHtml();

    // ── Market Overview (from CoinPaprika global) ──
    if (cpGlobal) {
      const totalMcap = cpGlobal.market_cap_usd;
      const btcDom    = cpGlobal.bitcoin_dominance_percentage;
      html += `<div class="card">
        <div class="card-title">Market Overview</div>
        <div style="display:flex;justify-content:space-between;align-items:center">
          <div>
            <div style="font-size:11px;color:var(--muted);margin-bottom:3px">Total Market Cap</div>
            <div style="font-size:20px;font-weight:800">${fmtMarketCap(totalMcap)}</div>
          </div>
          <div style="text-align:right">
            <div style="font-size:11px;color:var(--muted);margin-bottom:3px">BTC Dominance</div>
            <div style="font-size:16px;font-weight:700;color:var(--yellow)">${btcDom != null ? btcDom.toFixed(1) + '%' : '—'}</div>
          </div>
        </div>
      </div>`;
    }

    // ── Fear & Greed ──
    if (fng) {
      const val      = parseInt(fng.value);
      const label    = fng.value_classification;
      const fngColor = val <= 25 ? 'var(--red)' : val <= 45 ? 'var(--orange)' : val <= 55 ? 'var(--yellow)' : 'var(--green)';
      html += `<div class="card">
        <div class="card-title">Fear & Greed Index</div>
        <div style="display:flex;align-items:center;gap:16px">
          <div style="font-size:40px;font-weight:800;color:${fngColor};line-height:1">${val}</div>
          <div>
            <div style="font-size:16px;font-weight:700;color:${fngColor}">${label}</div>
            <div style="font-size:11px;color:var(--muted);margin-top:2px">Crypto Sentiment</div>
          </div>
        </div>
        <div style="margin-top:12px;background:linear-gradient(to right,#ef4444,#f97316,#f59e0b,#22c55e);border-radius:4px;height:6px;position:relative">
          <div style="position:absolute;top:-4px;left:calc(${val}% - 6px);width:12px;height:12px;background:#fff;border-radius:50%;border:2px solid ${fngColor}"></div>
        </div>
        <div style="display:flex;justify-content:space-between;font-size:10px;color:var(--muted);margin-top:4px"><span>Fear</span><span>Greed</span></div>
      </div>`;
    }

    // ── Crypto Prices (from CoinPaprika) ──
    html += `<div class="card"><div class="card-title">Crypto</div>`;
    const anyPrices = cpTickers.length > 0;
    if (anyPrices) {
      MARKET_CRYPTOS.forEach(c => {
        const t = tickerMap[c.cpSym];
        if (!t) return;
        const price  = t.quotes?.USD?.price;
        const change = t.quotes?.USD?.percent_change_24h;
        if (price == null) return;
        const priceStr   = price >= 1
          ? '$' + price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
          : '$' + price.toFixed(4);
        const changeStr  = (change >= 0 ? '+' : '') + change.toFixed(2) + '%';
        const changeColor = change >= 0 ? 'var(--green)' : 'var(--red)';
        html += `<div class="list-item">
          <div class="list-item-left">
            <div class="list-item-title">${c.name}</div>
            <div class="list-item-sub">${c.sym}</div>
          </div>
          <div class="list-item-right">
            <div style="font-size:15px;font-weight:700">${priceStr}</div>
            <div style="font-size:12px;color:${changeColor}">${changeStr}</div>
          </div>
        </div>`;
      });
    } else {
      html += `<div style="color:var(--muted);font-size:13px;padding:8px 0">Prices unavailable — tap refresh</div>`;
    }
    html += `</div>`;

    // ── CoinGecko coins (staking tokens etc.) ──
    const cgData = cgResult.status === 'fulfilled' ? cgResult.value : {};
    const cgRows = COINGECKO_COINS.filter(c => cgData[c.cgId]?.usd != null);
    if (cgRows.length) {
      html += `<div class="card"><div class="card-title">Staking</div>`;
      cgRows.forEach(c => {
        const price  = cgData[c.cgId].usd;
        const change = cgData[c.cgId].usd_24h_change;
        const priceStr   = price >= 1
          ? '$' + price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
          : '$' + price.toFixed(4);
        const changeStr  = (change >= 0 ? '+' : '') + change.toFixed(2) + '%';
        const changeColor = change >= 0 ? 'var(--green)' : 'var(--red)';
        html += `<div class="list-item">
          <div class="list-item-left">
            <div class="list-item-title">${c.name}</div>
            <div class="list-item-sub">${c.sym}</div>
          </div>
          <div class="list-item-right">
            <div style="font-size:15px;font-weight:700">${priceStr}</div>
            <div style="font-size:12px;color:${changeColor}">${changeStr}</div>
          </div>
        </div>`;
      });
      html += `</div>`;
    }

    el.innerHTML = html;
  } catch (e) {
    if (!silent) el.innerHTML = `<div class="empty-state"><div class="empty-state-text">Error loading — tap refresh</div></div>`;
  }

  // Auto-refresh every 5 min, quietly (no spinner) so a flaky connection isn't wiped
  clearTimeout(_marketsTimer);
  _marketsTimer = setTimeout(() => loadMarkets(true), 300000);
}

// ─── Daily Picks ──────────────────────────────────────────────────────────────

const GROQ_PICKS_KEY = 'helm-picks-v1';

async function loadPicks() {
  hideFab();
  const el = document.getElementById('picks-content');
  let apiKey = await resolveGroqKey();

  if (!apiKey) {
    el.innerHTML = `
      <div class="page-header"><span class="section-title">Daily Picks</span></div>
      <div class="card">
        <div class="card-title">One-time Setup</div>
        <div style="font-size:13px;color:var(--muted);line-height:1.7;margin-bottom:16px">
          Daily Picks uses Groq AI to analyze today's live market data and suggest what to watch or buy.<br><br>
          Get a <strong style="color:var(--text)">free API key</strong> from <strong style="color:var(--accent)">console.groq.com</strong> — no credit card needed.
        </div>
        <div class="field">
          <label>Groq API Key</label>
          <input type="password" id="groq-key-input" placeholder="gsk_..." autocomplete="off">
        </div>
        <button class="btn btn-primary" style="width:100%;padding:13px" onclick="saveGroqKey()">Save & Generate Today's Picks</button>
      </div>`;
    return;
  }

  const today = localToday();
  const cache = JSON.parse(localStorage.getItem(GROQ_PICKS_KEY) || 'null');
  if (cache && cache.date === today && cache.text) {
    renderPicks(el, cache.text, cache.time, true);
    return;
  }

  el.innerHTML = `
    <div class="page-header"><span class="section-title">Daily Picks</span></div>
    <div class="card" style="text-align:center;padding:36px 20px">
      <div class="spinner" style="margin:0 auto 16px"></div>
      <div style="font-size:14px;font-weight:600;margin-bottom:6px">Analyzing today's market...</div>
      <div style="font-size:12px;color:var(--muted)">Groq AI is crunching live market data</div>
    </div>`;

  try {
    const text = await fetchGroqPicks(apiKey);
    const time = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    localStorage.setItem(GROQ_PICKS_KEY, JSON.stringify({ date: today, text, time }));
    renderPicks(el, text, time, false);
  } catch (e) {
    el.innerHTML = `
      <div class="page-header">
        <span class="section-title">Daily Picks</span>
        <button class="btn btn-sm btn-danger" onclick="clearGroqKey()">Reset Key</button>
      </div>
      <div class="empty-state">
        <div class="empty-state-icon">⚠️</div>
        <div class="empty-state-text" style="color:var(--red)">${e.message || 'Failed to load picks'}</div>
        <button class="btn btn-secondary btn-sm" style="margin-top:16px" onclick="loadPicks()">Try Again</button>
      </div>`;
  }
}

async function fetchGroqPicks(apiKey) {
  const today = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

  // Gather live market data to pass as context
  let marketContext = '';
  try {
    const [cpRes, fngRes, globalRes] = await Promise.allSettled([
      fetchJSON('https://api.coinpaprika.com/v1/tickers?quotes=USD&limit=100'),
      fetchJSON('https://api.alternative.me/fng/'),
      fetchJSON('https://api.coinpaprika.com/v1/global'),
    ]);
    const tickers = cpRes.status === 'fulfilled' ? cpRes.value : [];
    const fng     = fngRes.status === 'fulfilled' ? fngRes.value?.data?.[0] : null;
    const global  = globalRes.status === 'fulfilled' ? globalRes.value : null;
    const tm = {};
    tickers.forEach(t => { tm[t.symbol] = t; });
    const lines = [];
    if (global) {
      lines.push(`Total Crypto Market Cap: ${fmtMarketCap(global.market_cap_usd)}`);
      lines.push(`BTC Dominance: ${global.bitcoin_dominance_percentage?.toFixed(1)}%`);
    }
    if (fng) lines.push(`Fear & Greed Index: ${fng.value} (${fng.value_classification})`);
    lines.push('');
    lines.push('Live crypto prices (24h change):');
    MARKET_CRYPTOS.forEach(c => {
      const t = tm[c.cpSym];
      if (!t) return;
      const p  = t.quotes?.USD?.price;
      const ch = t.quotes?.USD?.percent_change_24h;
      if (p == null) return;
      const ps = p >= 1 ? '$' + p.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '$' + p.toFixed(4);
      lines.push(`  ${c.name} (${c.sym}): ${ps} (${ch >= 0 ? '+' : ''}${ch?.toFixed(2)}%)`);
    });
    try {
      const watch = getWatchlist();
      const sq = await fetchStockQuotes(watch);
      if (Object.keys(sq).length) {
        lines.push('');
        lines.push('Live stock prices:');
        watch.forEach(sym => {
          const q = sq[sym];
          if (q) lines.push(`  ${sym}: ${fmt(q.price)}${q.changePct != null && !isNaN(q.changePct) ? ` (${q.changePct >= 0 ? '+' : ''}${q.changePct.toFixed(2)}%)` : ''}`);
        });
      }
    } catch (_) {}
    try {
      const side = await sideAccountPromptContext();
      if (side) { lines.push(''); lines.push(side); }
    } catch (_) {}
    marketContext = lines.join('\n');
  } catch (_) {}

  const prompt = `Today is ${today}. You are a sharp financial analyst giving daily investment suggestions for Ibrahim's personal trading account.

Here is today's live market data and his account:
${marketContext || '(market data unavailable — use your general knowledge)'}

Respect his rules strictly: 3–5% profit targets, about one third of the account per trade ($100–150 for penny stocks), and NEVER suggest a stop-loss. If something drops, he holds until it returns to at least what he paid. Staked SOL is separate — do not treat it as trading cash.

Based on these market conditions, his open positions and orders, and your knowledge of macro trends, give exactly 3 investment suggestions for today. Cover a mix of asset types (crypto, stock, commodity/ETF) where relevant.

Format each one exactly like this:

🟢 BUY / 🟡 WATCH / 🔴 AVOID
**Asset Name (TICKER)** — Type (Crypto / Stock / Commodity / ETF)
2-3 sentences of clear reasoning based on the data and market context above.

---

After the 3 picks, end with:
**Market Mood:** one sentence on today's overall market sentiment based on the data.

*Not financial advice. Always do your own research.*`;

  const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'llama-3.3-70b-versatile',
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.7,
      max_tokens: 1200,
    })
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.error?.message || `Groq API error ${resp.status}`);
  }
  const data = await resp.json();
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error('No response from Groq — check your API key.');
  return text;
}

function renderPicks(el, text, time, fromCache) {
  const safe = text
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/🟢/g, '<span style="color:var(--green);font-size:16px">🟢</span>')
    .replace(/🟡/g, '<span style="color:var(--yellow);font-size:16px">🟡</span>')
    .replace(/🔴/g, '<span style="color:var(--red);font-size:16px">🔴</span>')
    .replace(/^---$/gm, '<div style="border-top:1px solid var(--border);margin:14px 0"></div>')
    .replace(/\n/g, '<br>');

  el.innerHTML = `
    <div class="page-header">
      <span class="section-title">Daily Picks</span>
      <button class="btn btn-sm btn-secondary" onclick="forceRefreshPicks()">↻ Refresh</button>
    </div>
    <div style="font-size:11px;color:var(--muted);text-align:right;margin-bottom:10px">
      ${fromCache ? 'Cached · ' : '✨ Fresh · '}Generated ${time} · Refreshes daily
    </div>
    <div class="card" style="font-size:13px;line-height:1.85;color:var(--text)">${safe}</div>
    <div style="text-align:right;margin-top:10px">
      <button class="btn btn-sm btn-secondary" style="font-size:11px;color:var(--muted)" onclick="clearGroqKey()">🔑 Change API Key</button>
    </div>`;
}

async function saveGroqKey() {
  const key = document.getElementById('groq-key-input')?.value.trim();
  if (!key) { showToast('Enter your API key', 'error'); return; }
  localStorage.setItem('helm-groq-key', key);
  // Keep the key on this device only — strip any copy that was living on the login token
  sb.auth.updateUser({ data: { groq_key: null } }).catch(() => {});
  showToast('Key saved on this device', 'success');
  loadPicks();
}

function clearGroqKey() {
  clearGroqKeyLocalAndCloud();
  loadPicks();
}

function forceRefreshPicks() {
  localStorage.removeItem(GROQ_PICKS_KEY);
  loadPicks();
}

// ─── Health: Workout ─────────────────────────────────────────────────────────

const WK_COLORS = { weights: '#f97316', cardio: '#38bdf8', pushups: '#22c55e' };
const WK_LABELS = { weights: 'Weights', cardio: 'Cardio', pushups: 'Bodyweight' };
const WK_MUSCLE_GROUPS = ['Chest','Back','Shoulders','Biceps','Triceps','Legs','Core'];
const WK_CARDIO_ACTIVITIES = ['Running','Walking','Hiking','Snowboarding','Jump Rope','Cycling','Rowing','Stair Climber','Elliptical','Swimming','HIIT','Battle Ropes','Box Jumps'];
const WK_BW_ACTIVITIES = ['Push-up','Pull-up','Chin-up','Dip','Diamond Push-up','Pike Push-up','Plank','Side Plank','Sit-up','Crunch','Leg Raise','Hanging Leg Raise','Russian Twist','Burpee','Mountain Climber','Hollow Hold','Superman','Pistol Squat','Nordic Curl','Bear Crawl'];
const WK_EXERCISES_BY_GROUP = {
  Chest:     ['Bench Press','Incline Bench Press','Decline Bench Press','Dumbbell Fly','Cable Fly','Pec Deck','Dumbbell Press','Incline Dumbbell Press','Chest Dip'],
  Back:      ['Deadlift','Pull-up','Chin-up','Lat Pulldown','Seated Cable Row','Bent Over Row','T-Bar Row','Single Arm Row','Rack Pull'],
  Shoulders: ['Overhead Press','Dumbbell Shoulder Press','Arnold Press','Lateral Raise','Front Raise','Rear Delt Fly','Cable Lateral Raise','Face Pull','Shrug','Upright Row'],
  Biceps:    ['Barbell Curl','Dumbbell Curl','Hammer Curl','Preacher Curl','Concentration Curl','Cable Curl','Incline Dumbbell Curl','EZ Bar Curl'],
  Triceps:   ['Tricep Pushdown','Skull Crusher','Overhead Tricep Extension','Close Grip Bench Press','Tricep Dip','Cable Overhead Extension','Kickback'],
  Legs:      ['Squat','Front Squat','Leg Press','Romanian Deadlift','Leg Curl','Leg Extension','Lunge','Bulgarian Split Squat','Hip Thrust','Calf Raise','Sumo Deadlift','Glute Kickback','Step Up'],
  Core:      ['Plank','Crunch','Sit-up','Leg Raise','Hanging Leg Raise','Russian Twist','Ab Wheel','Cable Crunch','Decline Sit-up','Hollow Hold'],
};
const WK_CARDIO_METS = {
  'running': 9.8, 'walking': 3.5, 'hiking': 6, 'snowboarding': 6.3, 'jump rope': 12.3, 'cycling': 7.5,
  'rowing': 7, 'stair climber': 9, 'elliptical': 5.5, 'swimming': 7,
  'hiit': 10, 'battle ropes': 10, 'box jumps': 10
};
const WK_COMPOUND_KW = ['squat','deadlift','bench','row','pull-up','pullup','pull up','overhead press','ohp','hip thrust','lunge','leg press','clean','snatch','rdl'];

function wkGetWeightLbs() {
  const w = currentWeightLbs();
  return w != null ? w : 170; // silent fallback for calorie math only — never shown as "his" weight
}

function wkGetWeightKg() { return wkGetWeightLbs() * 0.453592; }

function wkEstimateCalories(exData) {
  const wKg = wkGetWeightKg();
  const type = exData.type;
  if (type === 'cardio') {
    const act = (exData.activity || '').toLowerCase();
    let met = 6;
    for (const [k, v] of Object.entries(WK_CARDIO_METS)) {
      if (act.includes(k)) { met = v; break; }
    }
    const hrs = exData.unit === 'min' ? (exData.duration / 60) : (exData.duration / 120);
    return Math.round(met * wKg * hrs);
  }
  if (type === 'weights') {
    let total = 0;
    (exData.exercises || []).forEach(ex => {
      const compound = WK_COMPOUND_KW.some(k => ex.name.toLowerCase().includes(k));
      total += (ex.sets || []).length * (compound ? 9 : 5);
    });
    return total;
  }
  if (type === 'pushups') {
    let total = 0;
    (exData.exercises || []).forEach(ex => {
      if (ex.unit === 'reps') total += Math.round((ex.amount || 0) * 0.35);
      else if (ex.unit === 'sec') total += Math.round((ex.amount / 60) * 4 * (wKg / 70));
      else if (ex.unit === 'min') total += Math.round(ex.amount * 4 * (wKg / 70));
    });
    return total;
  }
  return 0;
}

const WEIGHT_UNIT_KEY = 'helm-weight-unit';
const LB_TO_KG = 0.45359237;

function getWeightUnit() {
  try { return localStorage.getItem(WEIGHT_UNIT_KEY) === 'kg' ? 'kg' : 'lb'; } catch (_) { return 'lb'; }
}

function setWeightUnit(unit) {
  try { localStorage.setItem(WEIGHT_UNIT_KEY, unit === 'kg' ? 'kg' : 'lb'); } catch (_) {}
}

function lbsToKg(lbs) { return +(Number(lbs) * LB_TO_KG).toFixed(1); }

function weightUnitLabel(unit = getWeightUnit()) { return unit === 'kg' ? 'kg' : 'lbs'; }

function displayWeightNumber(lbs, unit = getWeightUnit()) {
  if (lbs == null || Number.isNaN(Number(lbs))) return '';
  return unit === 'kg' ? lbsToKg(lbs).toFixed(1) : String(Number(lbs));
}

function displayWeightWithUnit(lbs, unit = getWeightUnit()) {
  return displayWeightNumber(lbs, unit) + ' ' + weightUnitLabel(unit);
}

function formatWeightToGoal(currentLbs, goal, unit = getWeightUnit()) {
  if (currentLbs == null || !goal) return null;
  const cur = unit === 'kg' ? lbsToKg(currentLbs) : +(+currentLbs).toFixed(1);
  const g = unit === 'kg' ? lbsToKg(goal) : +(+goal).toFixed(1);
  const diff = +(cur - g).toFixed(1);
  if (diff === 0) return { text: 'at goal', color: 'var(--green)' };
  const abs = Math.abs(diff);
  const amt = Number.isInteger(abs) ? String(abs) : abs.toFixed(1);
  const u = weightUnitLabel(unit);
  if (diff > 0) return { text: amt + ' ' + u + ' to goal', color: 'var(--orange)' };
  return { text: amt + ' ' + u + ' under goal', color: 'var(--green)' };
}

function toggleWeightUnit(ev) {
  if (ev) ev.stopPropagation();
  setWeightUnit(getWeightUnit() === 'kg' ? 'lb' : 'kg');
  if (typeof loadWorkout === 'function') loadWorkout(true);
}

function buildWeightCard() {
  const logs = _weightLog.slice();
  const currentLbs = currentWeightLbs();
  const goal = weightGoalLbs();
  if (!logs.length) {
    return `<div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <div>
          <div style="font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:0.5px;font-weight:600;margin-bottom:4px">Body Weight</div>
          <div style="font-size:14px;color:var(--muted)">No weight logged yet</div>
          ${goal ? `<div style="font-size:12px;color:var(--muted);margin-top:2px">Goal ${privVal(displayWeightWithUnit(goal))}</div>` : ''}
        </div>
        <button class="btn btn-sm btn-secondary wk-tap" onclick="openLogWeightModal()">Log Weight</button>
      </div>
    </div>`;
  }
  const unit = getWeightUnit();
  const delta = formatWeightToGoal(currentLbs, goal, unit);
  const changeStr = delta ? delta.text : '';
  const changeColor = delta ? delta.color : 'var(--muted)';
  const goalLine = goal ? `<div style="font-size:12px;color:var(--muted);margin-top:2px">Goal ${privVal(displayWeightWithUnit(goal, unit))}</div>` : '';
  const chartLogs = logs.slice(-90);
  const histRows = logs.slice(-5).reverse().map(l =>
    `<div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;padding:8px 0;border-bottom:1px solid var(--border)">
      <span style="color:var(--muted)">${fmtDate(l.date)}</span>
      <span style="display:flex;align-items:center;gap:8px"><span style="font-weight:600">${privVal(displayWeightWithUnit(l.weight, unit))}</span>
        <button class="btn btn-sm btn-danger wk-tap" style="padding:6px 10px" onclick="deleteWeightDay('${l.date}')" aria-label="Delete ${fmtDate(l.date)} weight">✕</button></span>
    </div>`
  ).join('');
  return `<div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
      <div>
        <div style="font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:0.5px;font-weight:600;margin-bottom:4px">Body Weight</div>
        <div style="display:flex;align-items:baseline;gap:8px">
          <button type="button" class="wk-weight-toggle wk-tap" onclick="toggleWeightUnit(event)" aria-label="Switch between pounds and kilograms" title="Tap to switch between lbs and kg">
            <span class="wk-weight-value">${privVal(displayWeightNumber(currentLbs, unit))}</span>
            <span class="wk-weight-unit">${weightUnitLabel(unit)}</span>
          </button>
          ${changeStr && !_privacyMode ? `<span style="font-size:12px;color:${changeColor};font-weight:600">${changeStr}</span>` : ''}
        </div>
        ${goalLine}
      </div>
      <button class="btn btn-sm btn-secondary wk-tap" onclick="openLogWeightModal()">Log Weight</button>
    </div>
    ${chartLogs.length > 1 ? `<canvas id="weight-chart" width="320" height="90" style="width:100%;height:90px;display:block;margin:8px 0"></canvas>` : ''}
    ${histRows}
  </div>`;
}

function openLogWeightModal() {
  const today = new Date().toLocaleDateString('en-CA');
  const cur = currentWeightLbs();
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">Log Weight</div>
        <div class="field"><label>Weight (lbs)</label><input type="number" id="wl-weight" value="${cur != null ? cur : ''}" placeholder="e.g. 185" step="0.1" min="50" max="500" inputmode="decimal"></div>
        <div class="field"><label>Date</label><input type="date" id="wl-date" value="${today}"></div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" onclick="saveWeightLog()">Save</button>
        </div>
      </div>
    </div>`;
}

async function saveWeightLog() {
  const weight = parseFloat(document.getElementById('wl-weight').value);
  const date = document.getElementById('wl-date').value;
  if (!weight || !date) { showToast('Enter weight and date', 'error'); return; }
  try {
    await upsertWeight(date, weight);
    closeModal();
    showToast('Weight logged', 'success');
    loadWorkout(true);
  } catch (e) { showToast(e.message, 'error'); }
}

let _workoutAnalysis = false;

function detectMuscleGroup(name) {
  const n = name.toLowerCase();
  if (['bench', 'chest fly', 'chest flye', 'incline press', 'decline press', 'pec', 'cable fly', 'cable flye'].some(k => n.includes(k))) return 'Chest';
  if (['skull', 'tricep', 'pushdown', 'push down', 'close grip', 'overhead extension', 'cable extension', 'kickback'].some(k => n.includes(k))) return 'Triceps';
  // Leg-curl variants must win over the generic "curl" → Biceps rule.
  if (n.includes('curl') && (/\blegs?\b/.test(n) || n.includes('hamstring') || n.includes('nordic') || n.includes('lying curl') || n.includes('prone curl'))) return 'Legs';
  if (['curl', 'bicep', 'hammer', 'preacher', 'concentration'].some(k => n.includes(k))) return 'Biceps';
  if (['lateral raise', 'shoulder press', 'military press', 'overhead press', 'ohp', 'front raise', 'shrug', 'face pull', 'arnold', 'upright row'].some(k => n.includes(k))) return 'Shoulders';
  if (['pulldown', 'pull-up', 'pullup', 'pull up', 'chin-up', 'chinup', 'chin up', 'row', 'deadlift', 'rdl', 'rear delt', 'dead hang', 'deadhang'].some(k => n.includes(k))) return 'Back';
  if (['squat', 'lunge', 'leg press', 'leg curl', 'leg extension', 'calf', 'hip thrust', 'glute', 'step up', 'bulgarian', 'split squat', 'sumo', 'nordic', 'hamstring'].some(k => n.includes(k))) return 'Legs';
  if (['plank', 'crunch', 'sit-up', 'situp', 'ab ', 'abs', 'core', 'russian twist', 'leg raise', 'hanging', 'l-sit', 'lsit'].some(k => n.includes(k))) return 'Core';
  if (n.includes('chest dip')) return 'Chest';
  if (n.includes('dip')) return 'Triceps';
  if (n.includes('fly') || n.includes('flye')) return 'Chest';
  if (n.includes('press')) return 'Chest';
  if (n.includes('pull')) return 'Back';
  return null;
}

function wkSelectGroup(btn) {
  const exDiv = btn.closest('.wk-exercise');
  const clicked = btn.dataset.group;
  const current = exDiv.dataset.group || '';
  exDiv.dataset.group = current === clicked ? '' : clicked;
  exDiv.querySelectorAll('.wk-mg-btn').forEach(b => b.classList.toggle('active', b.dataset.group === exDiv.dataset.group));
  const picklist = exDiv.querySelector('.wk-picklist');
  if (picklist && picklist.style.display !== 'none') {
    picklist.style.display = 'none';
    wkToggleList(exDiv.querySelector('.wk-list-btn'), 'weights');
  }
}

function wkCircleBg(types) {
  if (types.length === 0) return 'transparent';
  if (types.length === 1) return WK_COLORS[types[0]];
  const seg = 100 / types.length;
  return `conic-gradient(${types.map((t,i) => `${WK_COLORS[t]} ${i*seg}% ${(i+1)*seg}%`).join(',')})`;
}

function getWeekMonday(d) {
  const date = new Date(d);
  const day = date.getDay();
  date.setDate(date.getDate() - (day === 0 ? 6 : day - 1));
  date.setHours(0, 0, 0, 0);
  return date;
}

function shiftWorkoutWeek(delta) {
  _workoutDay = null;
  _workoutAnalysis = false;
  if (!_workoutWeek) _workoutWeek = getWeekMonday(new Date());
  _workoutWeek = new Date(_workoutWeek);
  _workoutWeek.setDate(_workoutWeek.getDate() + delta * 7);
  loadWorkout();
}

function openWorkoutDay(dateStr) {
  _workoutDay = dateStr;
  loadWorkout();
}

async function openWorkoutDayAndLog(dateStr) {
  _workoutDay = dateStr;
  await loadWorkout();
  openWorkoutModal(dateStr);
}


function workoutResetDate() {
  const d = (_settings || {}).workout_reset;
  return /^\d{4}-\d{2}-\d{2}$/.test(d || '') ? d : null;
}

function formatWorkoutResetDate(d) {
  return new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function workoutResetControlsHtml() {
  const reset = workoutResetDate();
  return reset
    ? `<button class="btn btn-sm btn-secondary" id="wk-undo-reset" onclick="confirmUndoWorkoutReset()">Undo reset</button>`
    : `<button class="btn btn-sm btn-secondary" id="wk-fresh-start" onclick="confirmFreshStart()">Fresh start</button>`;
}

async function confirmFreshStart() {
  const ok = await showConfirm('Start a fresh record? Your workout history is kept. Streaks and Improving / Maintaining / Slacking will only count sessions from today on.', 'Fresh start');
  if (!ok) return;
  try {
    await loadSettings();
    await saveSettings({ ..._settings, workout_reset: localToday() });
    showToast('Fresh start saved', 'success');
    loadWorkout(true);
  } catch (e) { showToast(e.message, 'error'); }
}

async function confirmUndoWorkoutReset() {
  const ok = await showConfirm('Use all of your workout history for stats again? Nothing will be deleted.', 'Undo reset');
  if (!ok) return;
  try {
    await loadSettings();
    await saveSettings({ ..._settings, workout_reset: null });
    showToast('Stats use full history again', 'success');
    loadWorkout(true);
  } catch (e) { showToast(e.message, 'error'); }
}

async function loadWorkout(silent = false) {
  hideFab();
  if (!_workoutWeek) _workoutWeek = getWeekMonday(new Date());
  const el = document.getElementById('workout-content');
  if (!silent) el.innerHTML = '<div class="loading-spinner"><div class="spinner"></div></div>';
  const today = new Date().toLocaleDateString('en-CA');

  if (_workoutDay) {
    // ── Day view ──
    const dateStr = _workoutDay;
    try {
      const workouts = await api('GET', 'workouts', `user_id=eq.${currentUserId}&date=eq.${dateStr}&order=created_at.asc&select=*`);
      _dayWorkoutsCache = workouts;
      const dateObj = new Date(dateStr + 'T12:00:00');
      const dayLabel = dateObj.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
      const TRASH_ICO = `<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4h6v2"/></svg>`;
      // Group by type, preserving order of first appearance
      const TYPE_ORDER = ['weights', 'cardio', 'pushups'];
      const groups = {};
      workouts.forEach(w => {
        const type = (w.exercises || {}).type || 'weights';
        if (!groups[type]) groups[type] = [];
        groups[type].push(w);
      });
      const totalCals = workouts.reduce((s, w) => s + wkEstimateCalories(w.exercises || {}), 0);
      let cards = '';
      TYPE_ORDER.forEach(type => {
        if (!groups[type]) return;
        const color = WK_COLORS[type]; const label = WK_LABELS[type];
        const wList = groups[type];
        const cardCals = wList.reduce((s, w) => s + wkEstimateCalories(w.exercises || {}), 0);
        let inner = '';
        if (type === 'weights') {
          const allExs = wList.flatMap(w => (w.exercises||{}).exercises || (Array.isArray(w.exercises) ? w.exercises : []));
          const totalSets = allExs.reduce((n, ex) => n + (ex.sets||[]).length, 0);
          inner += `<div style="font-size:11px;color:var(--muted);margin-bottom:12px">${allExs.length} exercise${allExs.length!==1?'s':''} · ${totalSets} set${totalSets!==1?'s':''}</div>`;
          wList.forEach((w, idx) => {
            const exs = (w.exercises||{}).exercises || (Array.isArray(w.exercises) ? w.exercises : []);
            if (idx > 0) inner += `<div style="border-top:1px solid var(--border);margin:12px 0"></div>`;
            inner += exs.map(ex => {
              const chips = (ex.sets||[]).map(s =>
                `<span style="display:inline-flex;align-items:center;background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:3px 8px;font-size:12px;font-weight:500;white-space:nowrap">${s.reps}<span style="color:var(--muted);margin:0 2px">×</span>${s.weight}lb</span>`
              ).join('');
              return `<div style="margin-bottom:10px"><div style="font-size:14px;font-weight:700;margin-bottom:6px">${ex.name}</div><div style="display:flex;flex-wrap:wrap;gap:5px">${chips}</div></div>`;
            }).join('');
            inner += `<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:4px"><button class="btn btn-sm btn-secondary wk-tap" onclick="editWorkout('${w.id}')">Edit</button><button class="btn btn-sm btn-danger wk-tap" onclick="deleteWorkout('${w.id}')" aria-label="Delete workout">${TRASH_ICO}</button></div>`;
          });
        } else if (type === 'cardio') {
          wList.forEach((w, idx) => {
            const data = w.exercises || {};
            if (idx > 0) inner += `<div style="border-top:1px solid var(--border);margin:12px 0"></div>`;
            inner += `<div style="display:flex;justify-content:space-between;align-items:center"><div style="display:flex;align-items:baseline;gap:8px;min-width:0"><span style="font-size:16px;font-weight:700">${escHtml(data.activity)}</span><span style="font-size:13px;color:var(--muted)">${data.duration} ${data.unit==='reps'?'reps':'min'}</span></div><div style="display:flex;gap:8px;flex-shrink:0"><button class="btn btn-sm btn-secondary wk-tap" onclick="editWorkout('${w.id}')">Edit</button><button class="btn btn-sm btn-danger wk-tap" onclick="deleteWorkout('${w.id}')" aria-label="Delete workout">${TRASH_ICO}</button></div></div>`;
          });
        } else if (type === 'pushups') {
          wList.forEach((w, idx) => {
            const data = w.exercises || {};
            if (idx > 0) inner += `<div style="border-top:1px solid var(--border);margin:12px 0"></div>`;
            let exBody = '';
            if (data.exercises) {
              exBody = data.exercises.map(ex =>
                `<div style="margin-bottom:8px"><div style="font-size:14px;font-weight:700;margin-bottom:4px">${ex.name}</div><span style="display:inline-flex;background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:3px 8px;font-size:12px;font-weight:500">${ex.amount} ${ex.unit}</span></div>`
              ).join('');
            } else {
              exBody = `<span style="font-size:16px;font-weight:700">${data.count}</span><span style="font-size:13px;color:var(--muted);margin-left:6px">push-ups</span>`;
            }
            inner += `${exBody}<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:4px"><button class="btn btn-sm btn-secondary wk-tap" onclick="editWorkout('${w.id}')">Edit</button><button class="btn btn-sm btn-danger wk-tap" onclick="deleteWorkout('${w.id}')" aria-label="Delete workout">${TRASH_ICO}</button></div>`;
          });
        }
        cards += `<div class="card" style="margin-bottom:10px"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:${inner?12:0}px"><span style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:${color};background:${color}22;padding:3px 10px;border-radius:10px">${label}</span>${cardCals > 0 ? `<span style="font-size:11px;color:var(--orange);font-weight:600">🔥 ~${cardCals} cal</span>` : ''}</div>${inner}</div>`;
      });
      el.innerHTML = `<div style="padding-bottom:80px">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;padding:0 4px">
          <div style="display:flex;align-items:center;gap:10px">
            <button onclick="_workoutDay=null;loadWorkout()" style="background:none;border:none;color:var(--accent);font-size:26px;cursor:pointer;padding:0;line-height:1">‹</button>
            <div style="font-size:17px;font-weight:700">${dayLabel}</div>
          </div>
          ${totalCals > 0 ? `<div style="font-size:13px;color:var(--orange);font-weight:700">🔥 ~${totalCals} cal</div>` : ''}
        </div>
        ${cards||`<div class="empty-state" style="padding:32px 20px"><div class="empty-state-icon">💪</div><div class="empty-state-text">No workouts logged.<br>Tap + to add one.</div></div>`}
      </div>`;
      let fab = document.getElementById('workout-fab');
      if (!fab) { fab = document.createElement('button'); fab.id = 'workout-fab'; fab.className = 'fab'; fab.innerHTML = '+'; document.body.appendChild(fab); }
      fab.onclick = () => openWorkoutModal(dateStr);
      fab.style.display = '';
    } catch(e) {
      el.innerHTML = `<div class="empty-state"><div class="empty-state-text">Error loading</div></div>`;
      showToast(e.message, 'error');
    }
    return;
  }

  // ── Analysis view ──
  if (_workoutAnalysis) {
    await _loadWorkoutAnalysisPage(el);
    return;
  }

  // ── Week view ──
  try {
    await migrateAndLoadWeight().catch(() => {});
    const mon = new Date(_workoutWeek);
    const sun = new Date(mon); sun.setDate(sun.getDate() + 6);
    const monStr = mon.toLocaleDateString('en-CA');
    const sunStr = sun.toLocaleDateString('en-CA');

    const hist56ago = (() => { const d = new Date(); d.setDate(d.getDate()-56); return d.toLocaleDateString('en-CA'); })();
    const [workouts, streakRows, historyRows] = await Promise.all([
      api('GET', 'workouts', `user_id=eq.${currentUserId}&date=gte.${monStr}&date=lte.${sunStr}&order=date.asc&select=*`),
      api('GET', 'workouts', `user_id=eq.${currentUserId}&date=gte.${(() => { const d = new Date(); d.setDate(d.getDate()-90); return d.toLocaleDateString('en-CA'); })()}&select=date`),
      api('GET', 'workouts', `user_id=eq.${currentUserId}&date=gte.${hist56ago}&order=date.desc&select=*`)
    ]);
    const byDate = {};
    workouts.forEach(w => {
      if (!byDate[w.date]) byDate[w.date] = [];
      byDate[w.date].push(w);
    });

    // Streak: weeks in a row meeting the weekly target (default 4 days, editable in Settings)
    await loadSettings().catch(() => {});
    const targetDays = workoutTargetDays();
    const resetDate = workoutResetDate();
    const dateSet = new Set(streakRows.filter(w => !resetDate || w.date >= resetDate).map(w => w.date));
    let streak = 0;
    let daysThisWeek = 0;
    const todayDate = new Date();
    let wMon = getWeekMonday(new Date(todayDate));
    for (let i = 0; i < 52; i++) {
      const wSun = new Date(wMon); wSun.setDate(wSun.getDate() + 6);
      if (resetDate && wSun.toLocaleDateString('en-CA') < resetDate) break;
      const endDate = i === 0 ? todayDate : wSun;
      let daysWorked = 0;
      const d = new Date(wMon);
      while (d <= endDate) {
        const ds = d.toLocaleDateString('en-CA');
        if ((!resetDate || ds >= resetDate) && dateSet.has(ds)) daysWorked++;
        d.setDate(d.getDate() + 1);
      }
      if (i === 0) {
        daysThisWeek = daysWorked;
        if (daysWorked >= targetDays) streak++;
        // In-progress week (not yet at target, but some workouts) does not break the streak
        wMon.setDate(wMon.getDate() - 7);
        continue;
      }
      if (daysWorked === 0) { wMon.setDate(wMon.getDate() - 7); continue; } // empty week skipped
      if (daysWorked >= targetDays) streak++;
      else break;
      wMon.setDate(wMon.getDate() - 7);
    }

    // Sets & volume (weights only)
    let totalSets = 0, totalVolume = 0;
    workouts.forEach(w => {
      const exs = (w.exercises?.exercises) || [];
      exs.forEach(ex => {
        totalSets += (ex.sets || []).length;
        (ex.sets || []).forEach(s => { totalVolume += (s.reps || 0) * (s.weight || 0); });
      });
    });
    const volLabel = totalVolume >= 1000 ? (totalVolume / 1000).toFixed(1) + 'k' : totalVolume || '—';
    const weekCals = workouts.reduce((s, w) => s + wkEstimateCalories(w.exercises || {}), 0);

    // Overall assessment: compare recent 2 weeks vs prior 2 weeks (sessions on or after a Fresh start only)
    const cutoff2w = new Date(); cutoff2w.setDate(cutoff2w.getDate() - 14);
    const cutoff4w = new Date(); cutoff4w.setDate(cutoff4w.getDate() - 28);
    const resetBound = resetDate ? new Date(resetDate + 'T12:00:00') : null;
    const afterReset = w => !resetBound || new Date(w.date+'T12:00:00') >= resetBound;
    const recentH = historyRows.filter(w => afterReset(w) && new Date(w.date+'T12:00:00') >= cutoff2w);
    const priorH  = historyRows.filter(w => {
      const d = new Date(w.date+'T12:00:00');
      return afterReset(w) && d >= cutoff4w && d < cutoff2w;
    });
    const postResetRows = historyRows.filter(afterReset);
    const calcVol = rows => rows.reduce((sum, w) => {
      return sum + (w.exercises?.exercises || []).reduce((s2, ex) =>
        s2 + (ex.sets || []).reduce((s3, s) => s3 + (s.reps||0)*(s.weight||0), 0), 0);
    }, 0);
    const recentVol = calcVol(recentH), priorVol = calcVol(priorH);
    let assessLabel, assessColor, assessIcon, assessSub = 'vs last 2 weeks';
    const freshLabel = resetDate ? 'Fresh start since ' + formatWorkoutResetDate(resetDate) : null;
    if (resetDate && postResetRows.length === 0) {
      assessLabel = freshLabel; assessColor = 'var(--muted)'; assessIcon = '✨';
      assessSub = 'History kept · log a session to begin';
    } else if (postResetRows.length === 0) {
      assessLabel = 'No data yet'; assessColor = 'var(--muted)'; assessIcon = '—';
      assessSub = '';
    } else if (priorH.length === 0) {
      if (resetDate) {
        assessLabel = freshLabel; assessColor = 'var(--muted)'; assessIcon = '✨';
        assessSub = 'History kept · log a few weeks to compare';
      } else {
        assessLabel = 'Just Starting'; assessColor = 'var(--green)'; assessIcon = '🌱';
      }
    } else {
      const volRatio = priorVol > 0 ? recentVol / priorVol : 1;
      const freqRatio = priorH.length > 0 ? recentH.length / priorH.length : 1;
      const score = (volRatio + freqRatio) / 2;
      if (score >= 1.05) { assessLabel = 'Improving'; assessColor = 'var(--green)'; assessIcon = '📈'; }
      else if (score < 0.90) { assessLabel = 'Slacking'; assessColor = 'var(--red)'; assessIcon = '📉'; }
      else { assessLabel = 'Maintaining'; assessColor = 'var(--yellow)'; assessIcon = '➡️'; }
      if (resetDate) assessSub = 'vs last 2 weeks · since ' + formatWorkoutResetDate(resetDate);
    }

    const weekLabel = `${mon.toLocaleDateString('en-US',{month:'short',day:'numeric'})} – ${sun.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})}`;
    const dayLetters = ['M','T','W','T','F','S','S'];
    let dayCircles = '';
    for (let i = 0; i < 7; i++) {
      const d = new Date(mon); d.setDate(d.getDate() + i);
      const dStr = d.toLocaleDateString('en-CA');
      const isToday = dStr === today;
      const dayWorkouts = byDate[dStr] || [];
      const types = [...new Set(dayWorkouts.map(w => w.exercises?.type || 'weights'))];
      const hasWorkout = types.length > 0;
      const bg = wkCircleBg(types);
      const border = isToday ? 'var(--accent)' : (hasWorkout ? 'transparent' : 'var(--border)');
      dayCircles += `<div onclick="openWorkoutDay('${dStr}')" class="wk-day" style="display:flex;flex-direction:column;align-items:center;gap:4px;cursor:pointer;-webkit-tap-highlight-color:transparent;padding:4px 0">
        <div style="font-size:11px;color:var(--muted);font-weight:600">${dayLetters[i]}</div>
        <div style="width:44px;height:44px;border-radius:50%;background:${bg};border:2px solid ${border};display:flex;align-items:center;justify-content:center;box-shadow:${hasWorkout?'0 0 8px rgba(255,255,255,0.15)':'none'}">
          ${hasWorkout?`<svg viewBox="0 0 24 24" width="18" height="18" stroke="#fff" fill="none" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`:(isToday?`<div style="width:8px;height:8px;border-radius:50%;background:var(--accent)"></div>`:'')}
        </div>
        <div style="font-size:11px;color:${isToday?'var(--accent)':'var(--muted)'}">${d.getDate()}</div>
      </div>`;
    }

    const legend = Object.entries(WK_COLORS).map(([t,c]) =>
      `<span style="font-size:11px;color:${c};margin-right:10px">● ${WK_LABELS[t]}</span>`
    ).join('');

    // ── This week coverage ──
    const weekMuscles = new Set();
    let weekHasCardio = false, weekHasBodyweight = false;
    workouts.forEach(w => {
      const wtype = w.exercises?.type || 'weights';
      if (wtype === 'cardio') { weekHasCardio = true; }
      else if (wtype === 'pushups') {
        weekHasBodyweight = true;
        (w.exercises?.exercises || []).forEach(ex => { const mg = detectMuscleGroup(ex.name); if (mg) weekMuscles.add(mg); });
      } else {
        (w.exercises?.exercises || []).forEach(ex => { const mg = detectMuscleGroup(ex.name); if (mg) weekMuscles.add(mg); });
      }
    });
    const ALL_MUSCLES = ['Chest','Back','Shoulders','Biceps','Triceps','Legs','Core'];
    const weekChips = [
      ...ALL_MUSCLES.map(m => ({ label: m, done: weekMuscles.has(m) })),
      { label: 'Cardio', done: weekHasCardio },
      { label: 'Bodyweight', done: weekHasBodyweight },
    ].map(({ label, done }) =>
      `<span style="display:inline-flex;align-items:center;padding:4px 10px;border-radius:20px;font-size:11px;font-weight:600;border:1px solid ${done ? 'transparent' : 'var(--border)'};background:${done ? 'var(--green-soft)' : 'var(--bg)'};color:${done ? 'var(--green)' : 'var(--muted)'};white-space:nowrap">${done ? '✓ ' : ''}${label}</span>`
    ).join('');
    const weekCoverageCard = `<div class="card">
      <div style="font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:0.5px;font-weight:600;margin-bottom:10px">This Week</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px">${weekChips}</div>
    </div>`;

    // ── Suggested workout ──
    const MUSCLES = ['Chest','Back','Shoulders','Biceps','Triceps','Legs','Core'];
    const MUSCLE_EX = {
      Chest:     ['Bench Press','Incline Press','Cable Fly'],
      Back:      ['Pull-ups','Barbell Row','Lat Pulldown'],
      Shoulders: ['Overhead Press','Lateral Raise','Face Pull'],
      Biceps:    ['Barbell Curl','Hammer Curl','Preacher Curl'],
      Triceps:   ['Tricep Pushdown','Skull Crusher','Dips'],
      Legs:      ['Squat','Romanian Deadlift','Leg Press'],
      Core:      ['Plank','Hanging Leg Raise','Russian Twist'],
    };
    const lastWorked = {}; MUSCLES.forEach(m => { lastWorked[m] = null; });
    let lastCardio = null, lastBodyweight = null;
    historyRows.forEach(w => {
      const wtype = w.exercises?.type || 'weights';
      if (wtype === 'cardio') {
        if (!lastCardio || w.date > lastCardio) lastCardio = w.date;
      } else if (wtype === 'pushups') {
        if (!lastBodyweight || w.date > lastBodyweight) lastBodyweight = w.date;
        (w.exercises?.exercises || []).forEach(ex => {
          const mg = detectMuscleGroup(ex.name);
          if (mg && MUSCLES.includes(mg) && (!lastWorked[mg] || w.date > lastWorked[mg])) lastWorked[mg] = w.date;
        });
      } else {
        (w.exercises?.exercises || []).forEach(ex => {
          const mg = detectMuscleGroup(ex.name);
          if (mg && MUSCLES.includes(mg) && (!lastWorked[mg] || w.date > lastWorked[mg])) lastWorked[mg] = w.date;
        });
      }
    });
    const wDaysSince = d => d ? Math.floor((new Date(today+'T12:00:00') - new Date(d+'T12:00:00')) / 86400000) : 999;
    const candidates = [
      ...MUSCLES.map(m => ({ kind: 'muscle', name: m, days: wDaysSince(lastWorked[m]) })),
      { kind: 'cardio', name: 'Cardio', days: wDaysSince(lastCardio) },
      { kind: 'bodyweight', name: 'Bodyweight', days: wDaysSince(lastBodyweight) },
    ].filter(c => c.days > 0).sort((a, b) => b.days - a.days);
    const pick = candidates[0] || null;
    let suggestionCard = '';
    if (pick) {
      const daysText = pick.days === 999 ? 'Never trained' : `${pick.days} day${pick.days !== 1 ? 's' : ''} ago`;
      if (pick.kind === 'muscle') {
        const c = WK_COLORS.weights;
        suggestionCard = `<div class="card">
          <div style="font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:0.5px;font-weight:600;margin-bottom:10px">Suggested Today</div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
            <div style="display:flex;align-items:center;gap:8px">
              <span style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:${c};background:${c}22;padding:3px 10px;border-radius:10px">Weights</span>
              <span style="font-size:18px;font-weight:800">${pick.name}</span>
            </div>
            <span style="font-size:12px;color:var(--muted)">${daysText}</span>
          </div>
          <div style="font-size:12px;color:var(--muted)">Try: ${MUSCLE_EX[pick.name].join(' · ')}</div>
        </div>`;
      } else if (pick.kind === 'cardio') {
        const c = WK_COLORS.cardio;
        suggestionCard = `<div class="card">
          <div style="font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:0.5px;font-weight:600;margin-bottom:10px">Suggested Today</div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
            <div style="display:flex;align-items:center;gap:8px">
              <span style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:${c};background:${c}22;padding:3px 10px;border-radius:10px">Cardio</span>
              <span style="font-size:18px;font-weight:800">Cardio</span>
            </div>
            <span style="font-size:12px;color:var(--muted)">${daysText}</span>
          </div>
          <div style="font-size:12px;color:var(--muted)">Running · Hiking · Snowboarding · Cycling · Jump Rope · HIIT</div>
        </div>`;
      } else {
        const c = WK_COLORS.pushups;
        suggestionCard = `<div class="card">
          <div style="font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:0.5px;font-weight:600;margin-bottom:10px">Suggested Today</div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
            <div style="display:flex;align-items:center;gap:8px">
              <span style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:${c};background:${c}22;padding:3px 10px;border-radius:10px">Bodyweight</span>
              <span style="font-size:18px;font-weight:800">Bodyweight</span>
            </div>
            <span style="font-size:12px;color:var(--muted)">${daysText}</span>
          </div>
          <div style="font-size:12px;color:var(--muted)">Push-ups · Pull-ups · Dips · Plank</div>
        </div>`;
      }
    }

    const weightCard = buildWeightCard();

    el.innerHTML = `<div style="padding-bottom:80px">
      <div class="card">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px">
          <button onclick="shiftWorkoutWeek(-1)" style="background:none;border:none;color:var(--accent);font-size:26px;cursor:pointer;padding:0 4px;line-height:1">‹</button>
          <div style="text-align:center">
            <div style="font-size:13px;font-weight:600">${weekLabel}</div>
            <div style="font-size:11px;color:var(--muted);margin-top:2px">${workouts.length} workout${workouts.length!==1?'s':''} this week</div>
          </div>
          <button onclick="shiftWorkoutWeek(1)" style="background:none;border:none;color:var(--accent);font-size:26px;cursor:pointer;padding:0 4px;line-height:1">›</button>
        </div>
        <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:4px">${dayCircles}</div>
        <div style="margin-top:12px;text-align:center">${legend}</div>
      </div>
      <div class="stat-row" style="grid-template-columns:repeat(4,1fr)">
        <div class="stat-card">
          <div class="stat-label">Streak</div>
          <div class="stat-value" style="color:var(--orange)">${streak > 0 ? '🔥 ' + streak : '—'}</div>
          <div style="font-size:10px;color:var(--muted);margin-top:2px">${daysThisWeek} / ${targetDays} days${streak ? (streak === 1 ? ' · 1 wk' : ' · ' + streak + ' wks') : ''}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Sets</div>
          <div class="stat-value">${totalSets || '—'}</div>
          <div style="font-size:10px;color:var(--muted);margin-top:2px">this week</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Volume</div>
          <div class="stat-value">${volLabel}</div>
          <div style="font-size:10px;color:var(--muted);margin-top:2px">${totalVolume > 0 ? 'lbs' : 'this week'}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Calories</div>
          <div class="stat-value" style="color:var(--orange)">${weekCals || '—'}</div>
          <div style="font-size:10px;color:var(--muted);margin-top:2px">${weekCals > 0 ? 'cal burned' : 'this week'}</div>
        </div>
      </div>
      ${weightCard}
      ${weekCoverageCard}
      ${suggestionCard}
      <div class="card" id="wk-overall-card" style="display:flex;align-items:center;justify-content:space-between;padding:14px 16px;gap:12px">
        <div style="min-width:0">
          <div style="font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:0.5px;font-weight:600;margin-bottom:4px">Overall</div>
          <div style="font-size:20px;font-weight:800;color:${assessColor};line-height:1.25">${assessIcon} ${assessLabel}</div>
          ${assessSub ? `<div style="font-size:11px;color:var(--muted);margin-top:2px">${assessSub}</div>` : ''}
        </div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:8px;flex-shrink:0">
          <button onclick="_workoutAnalysis=true;loadWorkout()" class="btn btn-secondary btn-sm">Full Analysis →</button>
          ${workoutResetControlsHtml()}
        </div>
      </div>
    </div>`;

    let fab = document.getElementById('workout-fab');
    if (!fab) { fab = document.createElement('button'); fab.id = 'workout-fab'; fab.className = 'fab'; fab.innerHTML = '+'; document.body.appendChild(fab); }
    fab.onclick = () => openWorkoutDayAndLog(today);
    fab.style.display = '';
    const wcanvas = document.getElementById('weight-chart');
    if (wcanvas) drawWeightChart(wcanvas, _weightLog.slice(-90));
    _tabLastLoad['workout'] = Date.now();
  } catch(e) {
    el.innerHTML = `<div class="empty-state"><div class="empty-state-text">Error loading</div></div>`;
    showToast(e.message, 'error');
  }
}

function normalizeExName(name) {
  return name.toLowerCase().trim().replace(/[-–]/g, ' ').replace(/\s+/g, ' ').trim();
}

function titleCaseEx(str) {
  const minor = new Set(['a','an','the','and','or','for','of','to','at','by','in','with']);
  return str.split(' ').map((w, i) =>
    (i === 0 || !minor.has(w)) ? w.charAt(0).toUpperCase() + w.slice(1) : w
  ).join(' ');
}

function levenshtein(a, b) {
  if (Math.abs(a.length - b.length) > 3) return 99;
  const dp = Array.from({length: a.length + 1}, (_, i) => Array.from({length: b.length + 1}, (_, j) => i || j));
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = a[i-1] === b[j-1] ? dp[i-1][j-1] : 1 + Math.min(dp[i-1][j], dp[i][j-1], dp[i-1][j-1]);
  return dp[a.length][b.length];
}

function wordSortKey(name) {
  // Normalize each word: strip trailing 'd' from words ≥5 chars (inclined→incline, declined→decline)
  return name.split(' ')
    .map(w => w.length >= 5 && w.endsWith('d') ? w.slice(0, -1) : w)
    .sort().join('|');
}

function fuzzyFindKey(map, key) {
  if (map[key]) return key;
  const keyWords = wordSortKey(key);
  const threshold = key.length <= 5 ? 1 : 2;
  for (const k of Object.keys(map)) {
    if (wordSortKey(k) === keyWords) return k;       // same words, any order/tense
    if (levenshtein(key, k) <= threshold) return k;  // typo
  }
  return null;
}

function betterExName(existing, candidate) {
  // Prefer whichever matches a known built-in name; otherwise prefer longer (more descriptive)
  const allBuiltins = [
    ...Object.values(WK_EXERCISES_BY_GROUP).flat(),
    ...WK_BW_ACTIVITIES, ...WK_CARDIO_ACTIVITIES
  ];
  const eMatch = allBuiltins.some(n => normalizeExName(n) === existing);
  const cMatch = allBuiltins.some(n => normalizeExName(n) === candidate);
  if (eMatch && !cMatch) return existing;
  if (cMatch && !eMatch) return candidate;
  return existing.length >= candidate.length ? existing : candidate;
}

async function fetchExerciseHistory() {
  const since = new Date();
  since.setDate(since.getDate() - 180);
  const sinceStr = since.toLocaleDateString('en-CA');
  const rows = await api('GET', 'workouts', `user_id=eq.${currentUserId}&date=gte.${sinceStr}&order=date.desc&select=exercises`);
  const weightsMap = {}, bwMap = {}, cardioMap = {};
  rows.forEach(row => {
    const ex = row.exercises;
    if (ex.type === 'weights' && ex.exercises) {
      ex.exercises.forEach(e => {
        const key = normalizeExName(e.name);
        const hit = fuzzyFindKey(weightsMap, key);
        if (hit) {
          // Already have this exercise (most recent session) — just fix name if candidate is better
          const better = betterExName(hit, key);
          if (better !== hit) weightsMap[hit].name = titleCaseEx(better);
        } else if (e.sets && e.sets.length > 0) {
          const lastSet = e.sets[e.sets.length - 1];
          weightsMap[key] = { name: titleCaseEx(key), type: 'weights', weight: lastSet.weight, reps: lastSet.reps };
        }
      });
    } else if (ex.type === 'pushups' && ex.exercises) {
      ex.exercises.forEach(e => {
        const key = normalizeExName(e.name);
        const hit = fuzzyFindKey(bwMap, key);
        if (hit) {
          const better = betterExName(hit, key);
          if (better !== hit) bwMap[hit].name = titleCaseEx(better);
        } else {
          bwMap[key] = { name: titleCaseEx(key), type: 'bw', amount: e.amount, unit: e.unit };
        }
      });
    } else if (ex.type === 'cardio' && ex.activity) {
      const key = normalizeExName(ex.activity);
      const hit = fuzzyFindKey(cardioMap, key);
      if (hit) {
        const better = betterExName(hit, key);
        if (better !== hit) cardioMap[hit].name = titleCaseEx(better);
      } else {
        cardioMap[key] = { name: titleCaseEx(key), type: 'cardio' };
      }
    }
  });
  // Second pass: compute all-time max weight per exercise (for PR detection)
  rows.forEach(row => {
    const ex = row.exercises;
    if (ex.type === 'weights' && ex.exercises) {
      ex.exercises.forEach(e => {
        const key = normalizeExName(e.name);
        const canonKey = fuzzyFindKey(weightsMap, key);
        if (canonKey) {
          (e.sets || []).forEach(s => {
            if ((s.weight || 0) > (weightsMap[canonKey].maxWeight || 0)) {
              weightsMap[canonKey].maxWeight = s.weight;
            }
          });
        }
      });
    }
  });
  _exerciseHistory = [...Object.values(weightsMap), ...Object.values(bwMap), ...Object.values(cardioMap)];
}

function initExerciseAutocomplete(input, getHistory, onSelect) {
  const wrapper = input.parentElement;
  const dropdown = document.createElement('div');
  dropdown.className = 'ex-autocomplete';
  dropdown.style.display = 'none';
  wrapper.appendChild(dropdown);

  function showDropdown(filter) {
    const list = getHistory();
    const matches = filter.trim()
      ? list.filter(e => e.name.toLowerCase().includes(filter.toLowerCase()))
      : list.slice(0, 12);
    if (!matches.length) { dropdown.style.display = 'none'; return; }
    dropdown.innerHTML = matches.slice(0, 10).map((e, i) => {
      const detail = e.builtin ? '' : (e.type === 'weights' ? `${e.weight} lb × ${e.reps} reps` : `${e.amount} ${e.unit}`);
      const detailHtml = detail ? `<span class="ex-last-weight">last: ${detail}</span>` : '';
      return `<div class="ex-autocomplete-item" data-i="${i}"><span>${e.name}</span>${detailHtml}</div>`;
    }).join('');
    dropdown.style.display = '';
    dropdown.querySelectorAll('.ex-autocomplete-item').forEach((item, i) => {
      item.addEventListener('mousedown', ev => {
        ev.preventDefault();
        input.value = matches[i].name;
        dropdown.style.display = 'none';
        onSelect && onSelect(matches[i]);
      });
    });
  }

  let blurTimer = null;
  input.addEventListener('focus', () => { clearTimeout(blurTimer); showDropdown(input.value); });
  input.addEventListener('input', () => { clearTimeout(blurTimer); showDropdown(input.value); });
  input.addEventListener('blur', () => { blurTimer = setTimeout(() => { dropdown.style.display = 'none'; }, 250); });
}

function wkToggleList(btn, type) {
  let container;
  if (type === 'weights') container = btn.closest('.wk-exercise');
  else if (type === 'bw') container = btn.closest('.wk-bw-row');
  else container = document.getElementById('wk-cardio-section');

  const picklist = container.querySelector('.wk-picklist');
  if (picklist.style.display !== 'none') { picklist.style.display = 'none'; return; }

  let items = [];
  if (type === 'weights') {
    const group = container.dataset.group || '';
    const histWeights = _exerciseHistory.filter(e => e.type === 'weights');
    const histNames = new Set(histWeights.map(e => normalizeExName(e.name)));
    if (group) {
      const histInGroup = histWeights.filter(e => detectMuscleGroup(e.name) === group);
      const inGroupNames = new Set(histInGroup.map(e => normalizeExName(e.name)));
      const builtins = (WK_EXERCISES_BY_GROUP[group] || [])
        .filter(n => !inGroupNames.has(normalizeExName(n)))
        .map(n => ({ name: n, type: 'weights', builtin: true }));
      items = [...histInGroup, ...builtins];
    } else {
      const allBuiltins = WK_MUSCLE_GROUPS.flatMap(g =>
        (WK_EXERCISES_BY_GROUP[g] || [])
          .filter(n => !histNames.has(normalizeExName(n)))
          .map(n => ({ name: n, type: 'weights', builtin: true }))
      );
      items = [...histWeights, ...allBuiltins];
    }
  } else if (type === 'bw') {
    const hist = _exerciseHistory.filter(e => e.type === 'bw');
    const histNames = new Set(hist.map(e => normalizeExName(e.name)));
    const builtins = WK_BW_ACTIVITIES
      .filter(n => !histNames.has(normalizeExName(n)))
      .map(n => ({ name: n, type: 'bw', builtin: true }));
    items = [...hist, ...builtins];
  } else {
    const hist = _exerciseHistory.filter(e => e.type === 'cardio');
    const histNames = new Set(hist.map(e => normalizeExName(e.name)));
    const builtins = WK_CARDIO_ACTIVITIES
      .filter(n => !histNames.has(normalizeExName(n)))
      .map(n => ({ name: n, type: 'cardio', builtin: true }));
    items = [...hist, ...builtins];
  }

  picklist.innerHTML = items.map(e => {
    let badge = '';
    if (!e.builtin) {
      if (e.type === 'weights') badge = `<span class="ex-last-weight">last: ${e.weight} lb × ${e.reps} reps</span>`;
      else if (e.type === 'bw') badge = `<span class="ex-last-weight">last: ${e.amount} ${e.unit}</span>`;
    }
    return `<div class="wk-pick-item"><span>${e.name}</span>${badge}</div>`;
  }).join('');

  picklist.querySelectorAll('.wk-pick-item').forEach((item, i) => {
    item.addEventListener('click', () => {
      const ex = items[i];
      if (type === 'weights') {
        container.querySelector('.wk-name').value = ex.name;
        if (!ex.builtin) {
          const w = container.querySelector('.wk-weight');
          const r = container.querySelector('.wk-reps');
          if (w) w.value = ex.weight || '';
          if (r) r.value = ex.reps || '';
          let hint = container.querySelector('.wk-last-hint');
          if (!hint) {
            hint = document.createElement('div');
            hint.className = 'wk-last-hint';
            hint.style.cssText = 'font-size:12px;color:var(--muted);margin:4px 0 8px;';
            container.querySelector('.wk-sets').before(hint);
          }
          hint.textContent = ex.weight > 0
            ? `Last: ${ex.weight} lb × ${ex.reps} reps · Try ${ex.weight + 5} lb ↑`
            : `Last: ${ex.reps} reps`;
        }
      } else if (type === 'bw') {
        container.querySelector('.wk-bw-name').value = ex.name;
        if (!ex.builtin) {
          const a = container.querySelector('.wk-bw-amount');
          const u = container.querySelector('.wk-bw-unit');
          if (a) a.value = ex.amount || '';
          if (u && ex.unit) u.value = ex.unit;
        }
      } else {
        const inp = document.getElementById('wk-cardio-activity');
        if (inp) inp.value = ex.name;
      }
      picklist.style.display = 'none';
    });
  });

  picklist.style.display = '';
}

function editWorkout(id) {
  const w = _dayWorkoutsCache.find(x => x.id === id);
  if (!w) { showToast('Workout not found', 'error'); return; }
  openWorkoutModal(w.date, w);
}

async function openWorkoutModal(date, existing = null) {
  const dateObj = new Date(date+'T12:00:00');
  const dateLabel = dateObj.toLocaleDateString('en-US',{weekday:'long',month:'short',day:'numeric'});
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">${existing ? 'Edit Workout' : 'Log Workout'}</div>
        <div style="font-size:13px;color:var(--muted);margin:-12px 0 16px">${dateLabel}</div>
        <div class="field">
          <label>Type</label>
          <div class="type-toggle" style="display:grid;grid-template-columns:1fr 1fr 1fr">
            <button id="wk-type-weights" onclick="selectWorkoutType('weights')" style="background:var(--bg-card);color:${WK_COLORS.weights}">Weights</button>
            <button id="wk-type-cardio" onclick="selectWorkoutType('cardio')">Cardio</button>
            <button id="wk-type-pushups" onclick="selectWorkoutType('pushups')">Bodyweight</button>
          </div>
        </div>
        <div id="wk-weights-section">
          <div id="wk-exercises"></div>
        </div>
        <div id="wk-cardio-section" style="display:none">
          <div style="display:flex;align-items:flex-end;gap:6px;margin-bottom:4px">
            <div class="field" style="flex:1;margin:0"><label>Activity</label><input type="text" id="wk-cardio-activity" placeholder="Type or pick…" autocomplete="off"></div>
            <button class="wk-list-btn" onclick="wkToggleList(this,'cardio')">☰</button>
          </div>
          <div class="wk-picklist" style="display:none"></div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px">
            <div class="field"><label>Amount</label><input type="number" id="wk-cardio-duration" placeholder="30" min="1"></div>
            <div class="field"><label>Unit</label><select id="wk-cardio-unit" onchange="wkSyncTimers()"><option value="min">Minutes</option><option value="reps">Reps</option></select></div>
          </div>
          <div id="wk-cardio-timer"></div>
        </div>
        <div id="wk-pushups-section" style="display:none">
          <div id="wk-bw-exercises"></div>
        </div>
        <input type="hidden" id="wk-date" value="${date}">
        <input type="hidden" id="wk-type" value="weights">
        <input type="hidden" id="wk-edit-id" value="${existing ? existing.id : ''}">
        <div style="display:flex;gap:8px;margin-bottom:10px">
          ${existing ? '' : '<button type="button" class="btn btn-secondary wk-tap" style="flex:1" onclick="copyLastWorkout()">Copy last workout</button>'}
          <button type="button" class="btn btn-secondary wk-tap" style="flex:1" onclick="showRestTimer(90)">Rest 1:30</button>
        </div>
        <div class="modal-actions">
          <button class="btn btn-secondary wk-tap" onclick="closeModal()">Finish</button>
          <button class="btn btn-primary wk-tap" onclick="saveWorkout()">${existing ? 'Save' : '+ Exercise'}</button>
        </div>
      </div>
    </div>`;
  try { await fetchExerciseHistory(); } catch(e) {}
  if (existing) fillWorkoutForm(existing);
  else addWorkoutExercise();
  wkSyncTimers();
}

function fillWorkoutForm(w) {
  const data = w.exercises || {};
  const type = data.type || 'weights';
  selectWorkoutType(type);
  if (type === 'weights') {
    document.getElementById('wk-exercises').innerHTML = '';
    (data.exercises || []).forEach(ex => {
      addWorkoutExercise();
      const el = document.getElementById('wk-exercises').lastElementChild;
      el.querySelector('.wk-name').value = ex.name || '';
      const setsDiv = el.querySelector('.wk-sets');
      setsDiv.innerHTML = '';
      (ex.sets || []).forEach(st => {
        addWorkoutSet(el.querySelector('.wk-add-set'));
        const row = setsDiv.lastElementChild;
        row.querySelector('.wk-reps').value = st.reps || '';
        row.querySelector('.wk-weight').value = st.weight || '';
      });
      if (!(ex.sets || []).length) addWorkoutSet(el.querySelector('.wk-add-set'));
    });
    if (!(data.exercises || []).length) addWorkoutExercise();
  } else if (type === 'cardio') {
    document.getElementById('wk-cardio-activity').value = data.activity || '';
    document.getElementById('wk-cardio-duration').value = data.duration || '';
    if (data.unit) document.getElementById('wk-cardio-unit').value = data.unit;
  } else {
    document.getElementById('wk-bw-exercises').innerHTML = '';
    (data.exercises || []).forEach(ex => {
      addBodyweightExercise();
      const el = document.getElementById('wk-bw-exercises').lastElementChild;
      el.querySelector('.wk-bw-name').value = ex.name || '';
      el.querySelector('.wk-bw-amount').value = ex.amount || '';
      if (ex.unit) el.querySelector('.wk-bw-unit').value = ex.unit;
    });
    if (!(data.exercises || []).length) addBodyweightExercise();
  }
  wkSyncTimers();
}

async function copyLastWorkout() {
  try {
    const rows = await api('GET', 'workouts', `user_id=eq.${currentUserId}&order=date.desc,created_at.desc&limit=1&select=*`);
    if (!rows[0]) { showToast('No previous workout to copy', 'info'); return; }
    document.getElementById('wk-edit-id').value = '';
    fillWorkoutForm(rows[0]);
    showToast('Copied ' + (rows[0].exercises && rows[0].exercises.type ? (WK_LABELS[rows[0].exercises.type] || 'last workout') : 'last workout'), 'success');
  } catch (e) { showToast(e.message, 'error'); }
}

function selectWorkoutType(type) {
  document.getElementById('wk-type').value = type;
  ['weights','cardio','pushups'].forEach(t => {
    const btn = document.getElementById(`wk-type-${t}`);
    btn.style.background = t === type ? 'var(--bg-card)' : '';
    btn.style.color = t === type ? WK_COLORS[t] : '';
    document.getElementById(`wk-${t}-section`).style.display = t === type ? '' : 'none';
  });
  if (type === 'pushups' && !document.getElementById('wk-bw-exercises').children.length) {
    addBodyweightExercise();
  }
  wkSyncTimers();
}

function addWorkoutExercise() {
  const container = document.getElementById('wk-exercises');
  const div = document.createElement('div');
  div.className = 'wk-exercise';
  div.dataset.group = '';
  div.style.cssText = 'background:var(--bg-input);border-radius:10px;padding:12px;margin-bottom:10px;';
  div.innerHTML = `
    <div class="wk-mg-row">
      ${WK_MUSCLE_GROUPS.map(g => `<button class="wk-mg-btn" data-group="${g}" onclick="wkSelectGroup(this)">${g}</button>`).join('')}
    </div>
    <div style="display:flex;align-items:flex-end;gap:6px;margin-bottom:8px">
      <div class="field" style="flex:1;margin:0">
        <label>Exercise Name</label>
        <input type="text" class="wk-name" placeholder="Type a name…" autocomplete="off">
      </div>
      <button class="wk-list-btn" onclick="wkToggleList(this,'weights')">☰</button>
    </div>
    <div class="wk-picklist" style="display:none"></div>
    <div class="wk-sets"></div>
    <div style="display:flex;gap:8px;margin-top:8px">
      <button class="btn btn-secondary wk-tap wk-add-set" style="flex:1" onclick="addWorkoutSet(this)">+ Add Set</button>
      <button class="btn btn-secondary wk-tap" style="flex:1" onclick="showRestTimer(90)">Rest 1:30</button>
    </div>`;
  container.appendChild(div);
  addWorkoutSet(div.querySelector('.wk-add-set'));

  const nameInput = div.querySelector('.wk-name');
  initExerciseAutocomplete(
    nameInput,
    () => _exerciseHistory.filter(e => e.type === 'weights'),
    (ex) => {
      if (!ex.builtin && ex.weight != null) {
        const w = div.querySelector('.wk-weight');
        const r = div.querySelector('.wk-reps');
        if (w) w.value = ex.weight || '';
        if (r) r.value = ex.reps || '';
        let hint = div.querySelector('.wk-last-hint');
        if (!hint) {
          hint = document.createElement('div');
          hint.className = 'wk-last-hint';
          hint.style.cssText = 'font-size:12px;color:var(--muted);margin:4px 0 8px;';
          div.querySelector('.wk-sets').before(hint);
        }
        hint.textContent = `Last time: ${ex.weight} lb × ${ex.reps} reps`;
      }
    }
  );
}

function addWorkoutSet(btn) {
  const setsDiv = btn.closest('.wk-exercise').querySelector('.wk-sets');
  const div = document.createElement('div');
  div.style.cssText = 'display:grid;grid-template-columns:1fr 1fr auto;gap:8px;margin-bottom:8px;align-items:end;';
  div.innerHTML = `
    <div class="field" style="margin:0"><label>Reps</label><input type="number" class="wk-reps wk-tap" placeholder="10" min="1" inputmode="numeric"></div>
    <div class="field" style="margin:0"><label>Weight (lb)</label><input type="number" class="wk-weight wk-tap" placeholder="135" min="0" inputmode="decimal"></div>
    <button class="wk-tap" style="background:none;border:none;color:var(--red);cursor:pointer;font-size:28px;padding:8px" onclick="this.parentElement.remove()" aria-label="Remove set">×</button>`;
  setsDiv.appendChild(div);
}

function addBodyweightExercise() {
  const container = document.getElementById('wk-bw-exercises');
  const div = document.createElement('div');
  div.className = 'wk-bw-row';
  div.innerHTML = `
    <div style="display:grid;grid-template-columns:1fr auto auto auto auto;gap:6px;align-items:flex-end;margin-bottom:4px">
      <div class="field" style="margin:0"><label>Exercise</label><input type="text" class="wk-bw-name" placeholder="Type a name…" autocomplete="off"></div>
      <button class="wk-list-btn" onclick="wkToggleList(this,'bw')">☰</button>
      <div class="field" style="margin:0"><label>Amount</label><input type="number" class="wk-bw-amount" placeholder="10" min="1" style="width:62px"></div>
      <div class="field" style="margin:0"><label>Unit</label><select class="wk-bw-unit" style="width:66px" onchange="wkSyncTimers()"><option value="reps">Reps</option><option value="sec">Sec</option><option value="min">Min</option></select></div>
      <button style="background:none;border:none;color:var(--red);cursor:pointer;font-size:22px;padding-bottom:10px" onclick="this.closest('.wk-bw-row').remove();wkSyncTimers()">×</button>
    </div>
    <div class="wk-picklist" style="display:none"></div>
    <div class="wk-bw-timer"></div>`;
  container.appendChild(div);

  const nameInput = div.querySelector('.wk-bw-name');
  initExerciseAutocomplete(
    nameInput,
    () => _exerciseHistory.filter(e => e.type === 'bw'),
    (ex) => {
      if (!ex.builtin && ex.amount != null) {
        const a = div.querySelector('.wk-bw-amount');
        const u = div.querySelector('.wk-bw-unit');
        if (a) a.value = ex.amount || '';
        if (u && ex.unit) u.value = ex.unit;
        wkSyncTimers();
      }
    }
  );
  wkSyncTimers();
}

const WK_TIMER_KEY = 'helm-exercise-stopwatch';
let _wkTimerInterval = null;
let _wkTimerVisBound = false;

function wkTimerLoad() {
  try {
    const raw = JSON.parse(localStorage.getItem(WK_TIMER_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch (_) { return {}; }
}
function wkTimerSave(state) { localStorage.setItem(WK_TIMER_KEY, JSON.stringify(state)); }

function wkTimerElapsedMs(t, now = Date.now()) {
  if (!t) return 0;
  return (t.accumulatedMs || 0) + (t.running && t.startedAt ? Math.max(0, now - t.startedAt) : 0);
}

function wkTimerFmt(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h) return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  return m + ':' + String(s).padStart(2, '0');
}

function wkTimerMinutes(ms) {
  return Math.round(ms / 60000);
}

function wkTimerEnsureTick() {
  if (!_wkTimerVisBound) {
    _wkTimerVisBound = true;
    document.addEventListener('visibilitychange', wkTimerTick);
    window.addEventListener('focus', wkTimerTick);
  }
  if (_wkTimerInterval) return;
  _wkTimerInterval = setInterval(wkTimerTick, 250);
}

function wkTimerTick() {
  const state = wkTimerLoad();
  const anyRunning = Object.values(state).some(t => t && t.running);
  document.querySelectorAll('[data-wk-timer]').forEach(el => {
    const id = el.dataset.wkTimer;
    const t = state[id];
    const ms = wkTimerElapsedMs(t);
    const display = el.querySelector('.wk-sw-time');
    if (display) display.textContent = wkTimerFmt(ms);
    el.classList.toggle('running', !!(t && t.running));
    const startBtn = el.querySelector('.wk-sw-start');
    if (startBtn) startBtn.textContent = t && t.running ? 'Pause' : (ms > 0 ? 'Resume' : 'Start');
  });
  if (!anyRunning && !document.querySelector('[data-wk-timer]')) {
    clearInterval(_wkTimerInterval);
    _wkTimerInterval = null;
  }
}

function wkTimerToggle(id) {
  const state = wkTimerLoad();
  const t = state[id] || { running: false, startedAt: 0, accumulatedMs: 0 };
  if (t.running) {
    t.accumulatedMs = wkTimerElapsedMs(t);
    t.running = false;
    t.startedAt = 0;
  } else {
    t.running = true;
    t.startedAt = Date.now();
  }
  state[id] = t;
  wkTimerSave(state);
  wkTimerEnsureTick();
  wkTimerTick();
}

function wkTimerReset(id) {
  const state = wkTimerLoad();
  state[id] = { running: false, startedAt: 0, accumulatedMs: 0 };
  wkTimerSave(state);
  wkTimerTick();
}

function wkTimerApply(id, inputSelector) {
  const t = wkTimerLoad()[id];
  const ms = wkTimerElapsedMs(t);
  const mins = wkTimerMinutes(ms);
  const input = document.querySelector(inputSelector);
  if (!input) return;
  if (mins < 1) { showToast('Run the stopwatch for at least 30 seconds', 'error'); return; }
  if (t && t.running) wkTimerToggle(id);
  input.value = mins;
  showToast('Set to ' + mins + ' min', 'success');
}

function wkStopwatchHtml(id, inputSelector) {
  return `<div class="wk-stopwatch" data-wk-timer="${id}">
    <div class="wk-sw-label">Stopwatch</div>
    <div class="wk-sw-time">0:00</div>
    <div class="wk-sw-actions">
      <button type="button" class="btn btn-sm btn-secondary wk-tap wk-sw-start" onclick="wkTimerToggle('${id}')">Start</button>
      <button type="button" class="btn btn-sm btn-secondary wk-tap" onclick="wkTimerReset('${id}')">Reset</button>
      <button type="button" class="btn btn-sm btn-primary wk-tap wk-sw-use" onclick="wkTimerApply('${id}', '${inputSelector}')">Use time</button>
    </div>
  </div>`;
}

function wkSyncTimers() {
  const typeEl = document.getElementById('wk-type');
  const type = typeEl ? typeEl.value : '';
  const cardioSlot = document.getElementById('wk-cardio-timer');
  const cardioUnit = document.getElementById('wk-cardio-unit');
  if (cardioSlot) {
    const show = type === 'cardio' && cardioUnit && cardioUnit.value === 'min';
    if (show && !cardioSlot.querySelector('[data-wk-timer]')) {
      cardioSlot.innerHTML = wkStopwatchHtml('cardio', '#wk-cardio-duration');
    }
    cardioSlot.style.display = show ? '' : 'none';
  }
  document.querySelectorAll('.wk-bw-row').forEach(row => {
    let slot = row.querySelector('.wk-bw-timer');
    if (!slot) {
      slot = document.createElement('div');
      slot.className = 'wk-bw-timer';
      row.appendChild(slot);
    }
    if (!row.dataset.timerId) row.dataset.timerId = 'bw-' + Math.random().toString(36).slice(2, 10);
    const id = row.dataset.timerId;
    const amount = row.querySelector('.wk-bw-amount');
    if (amount && !amount.id) amount.id = 'wk-bw-amt-' + id;
    const unit = row.querySelector('.wk-bw-unit')?.value;
    const show = type === 'pushups' && unit === 'min' && amount;
    if (show && !slot.querySelector('[data-wk-timer]')) {
      slot.innerHTML = wkStopwatchHtml(id, '#' + amount.id);
    }
    slot.style.display = show ? '' : 'none';
  });
  if (document.querySelector('[data-wk-timer]')) wkTimerEnsureTick();
  wkTimerTick();
}

let _restTimerInterval = null;

function showRestTimer(secs = 90) {
  clearInterval(_restTimerInterval);
  let el = document.getElementById('rest-timer');
  if (!el) {
    el = document.createElement('div');
    el.id = 'rest-timer';
    document.body.appendChild(el);
  }
  el.style.cssText = 'position:fixed;bottom:80px;left:50%;transform:translateX(-50%);z-index:10000;background:var(--bg-popover);border:1px solid var(--border);border-radius:16px;padding:12px 20px;display:flex;align-items:center;gap:16px;box-shadow:0 4px 24px rgba(0,0,0,0.4);white-space:nowrap;';
  let remaining = secs;
  function tick() {
    if (remaining < 0) {
      clearInterval(_restTimerInterval);
      el.remove();
      if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
      return;
    }
    const m = Math.floor(remaining / 60);
    const s = remaining % 60;
    const pct = Math.round(((secs - remaining) / secs) * 100);
    el.innerHTML = `
      <div>
        <div style="font-size:10px;color:var(--muted);font-weight:600;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:2px">Rest</div>
        <div style="font-size:26px;font-weight:800;font-variant-numeric:tabular-nums;line-height:1;color:${remaining <= 10 ? 'var(--red)' : 'var(--text)'}">${m}:${String(s).padStart(2,'0')}</div>
        <div style="margin-top:5px;height:3px;border-radius:2px;background:var(--border);overflow:hidden;width:80px">
          <div style="height:100%;width:${pct}%;background:var(--accent);border-radius:2px;transition:width 0.9s linear"></div>
        </div>
      </div>
      <button onclick="clearInterval(_restTimerInterval);document.getElementById('rest-timer')?.remove()" style="background:none;border:none;color:var(--muted);font-size:22px;cursor:pointer;padding:4px;line-height:1">✕</button>`;
    remaining--;
  }
  tick();
  _restTimerInterval = setInterval(tick, 1000);
}

let _savingWorkout = false;
async function saveWorkout() {
  if (_savingWorkout) return;
  const date = document.getElementById('wk-date').value;
  const type = document.getElementById('wk-type').value;
  let exercises;
  if (type === 'weights') {
    const exs = [];
    document.querySelectorAll('.wk-exercise').forEach(exEl => {
      const name = exEl.querySelector('.wk-name').value.trim();
      if (!name) return;
      const sets = [];
      exEl.querySelectorAll('.wk-reps').forEach((inp, i) => {
        const reps = parseInt(inp.value) || 0;
        const weight = parseFloat(exEl.querySelectorAll('.wk-weight')[i].value) || 0;
        if (reps > 0) sets.push({ reps, weight });
      });
      exs.push({ name, sets });
    });
    if (!exs.length) { showToast('Enter an exercise name', 'error'); return; }
    exercises = { type: 'weights', exercises: exs };
  } else if (type === 'cardio') {
    const activity = document.getElementById('wk-cardio-activity').value.trim();
    const duration = parseFloat(document.getElementById('wk-cardio-duration').value) || 0;
    const unit = document.getElementById('wk-cardio-unit').value;
    if (!activity) { showToast('Enter an activity', 'error'); return; }
    if (!duration) { showToast('Enter amount', 'error'); return; }
    exercises = { type: 'cardio', activity, duration, unit };
  } else {
    const bwExs = [];
    document.querySelectorAll('#wk-bw-exercises > div').forEach(row => {
      const name = row.querySelector('.wk-bw-name').value.trim();
      const amount = parseFloat(row.querySelector('.wk-bw-amount').value) || 0;
      const unit = row.querySelector('.wk-bw-unit').value;
      if (name && amount > 0) bwExs.push({ name, amount, unit });
    });
    if (!bwExs.length) { showToast('Add at least one exercise', 'error'); return; }
    exercises = { type: 'pushups', exercises: bwExs };
  }
  _savingWorkout = true;
  setTimeout(() => { _savingWorkout = false; }, 1500);
  const editId = document.getElementById('wk-edit-id')?.value;
  try {
    if (editId) {
      await api('PATCH', 'workouts', `id=eq.${editId}`, { date, exercises });
      showToast('Updated', 'success');
      closeModal();
      loadWorkout(true);
      return;
    }
    await api('POST', 'workouts', '', { user_id: currentUserId, date, exercises });
    showToast('Saved!', 'success');
    loadWorkout(true);
    if (type === 'weights') {
      // PR detection
      const prs = [];
      (exercises.exercises || []).forEach(ex => {
        if (!ex.sets.length) return;
        const newMax = Math.max(...ex.sets.map(s => s.weight || 0));
        if (newMax <= 0) return;
        const key = normalizeExName(ex.name);
        const hist = _exerciseHistory.find(e => {
          const hk = normalizeExName(e.name);
          return hk === key || levenshtein(hk, key) <= 2;
        });
        if (!hist || newMax > (hist.maxWeight || 0)) {
          if (hist) prs.push({ name: ex.name, weight: newMax });
        }
      });
      prs.forEach(pr => showToast(`🏆 New PR: ${pr.name} — ${pr.weight} lb!`, 'success'));
      document.getElementById('wk-exercises').innerHTML = '';
      addWorkoutExercise();
    } else if (type === 'cardio') {
      document.getElementById('wk-cardio-activity').value = '';
      document.getElementById('wk-cardio-duration').value = '';
    } else {
      document.getElementById('wk-bw-exercises').innerHTML = '';
      addBodyweightExercise();
    }
  } catch(e) {
    showToast(e.message, 'error');
  }
}

async function deleteWorkout(id) {
  if (!await showConfirm('Delete this workout?')) return;
  try {
    await api('DELETE', 'workouts', `id=eq.${id}`);
    showToast('Deleted', 'success');
    loadWorkout(true);
  } catch(e) {
    showToast(e.message, 'error');
  }
}

// ─── Workout Analysis Page ────────────────────────────────────────────────────

async function _loadWorkoutAnalysisPage(el) {
  try {
    await loadSettings().catch(() => {});
    const resetDate = workoutResetDate();
    const since1y = new Date(); since1y.setDate(since1y.getDate() - 365);
    const since1yStr = since1y.toLocaleDateString('en-CA');
    const all = await api('GET', 'workouts', `user_id=eq.${currentUserId}&date=gte.${since1yStr}&order=date.desc&select=*`);
    const afterReset = w => !resetDate || w.date >= resetDate;
    const statRows = all.filter(afterReset);

    const since90 = new Date(); since90.setDate(since90.getDate() - 90);
    const last90 = statRows.filter(w => new Date(w.date + 'T12:00:00') >= since90);

    // ── Muscle group coverage ──
    const MUSCLES = ['Chest','Back','Shoulders','Biceps','Triceps','Legs','Core'];
    const muscleLastDate = {};
    const muscleCount = {};
    MUSCLES.forEach(m => { muscleLastDate[m] = null; muscleCount[m] = 0; });

    last90.forEach(w => {
      if (w.exercises?.type === 'weights') {
        (w.exercises.exercises || []).forEach(ex => {
          const mg = detectMuscleGroup(ex.name);
          if (mg && MUSCLES.includes(mg)) {
            muscleCount[mg]++;
            if (!muscleLastDate[mg] || w.date > muscleLastDate[mg]) muscleLastDate[mg] = w.date;
          }
        });
      } else if (w.exercises?.type === 'cardio') {
        muscleCount['Cardio'] = (muscleCount['Cardio'] || 0) + 1;
      } else if (w.exercises?.type === 'pushups') {
        const bwExs = w.exercises.exercises || (w.exercises.count ? [{ name: 'Push-ups' }] : []);
        bwExs.forEach(ex => {
          const mg = detectMuscleGroup(ex.name);
          if (mg && MUSCLES.includes(mg)) {
            muscleCount[mg]++;
            if (!muscleLastDate[mg] || w.date > muscleLastDate[mg]) muscleLastDate[mg] = w.date;
          }
        });
      }
    });

    const today = new Date().toLocaleDateString('en-CA');
    const daysSince = date => date ? Math.floor((new Date(today) - new Date(date)) / 86400000) : 999;

    let muscleHTML = MUSCLES.map(mg => {
      const days = daysSince(muscleLastDate[mg]);
      const neglected = days >= 14;
      const never = days === 999;
      const statusColor = never ? 'var(--muted)' : neglected ? 'var(--red)' : days <= 3 ? 'var(--green)' : 'var(--yellow)';
      const statusText = never ? 'Never trained' : neglected ? `${days}d ago — neglected` : `${days}d ago`;
      return `<div class="list-item">
        <div class="list-item-left">
          <div class="list-item-title">${mg}</div>
          <div class="list-item-sub">${muscleCount[mg]} session${muscleCount[mg]!==1?'s':''} in 90 days</div>
        </div>
        <div style="text-align:right">
          <div style="font-size:12px;font-weight:600;color:${statusColor}">${statusText}</div>
        </div>
      </div>`;
    }).join('');

    // ── Exercise progress (3 weeks vs 3 weeks, volume-based) ──
    const cutoff3w = new Date(); cutoff3w.setDate(cutoff3w.getDate() - 21);
    const cutoff6w = new Date(); cutoff6w.setDate(cutoff6w.getDate() - 42);
    const exMap = {};
    statRows.forEach(w => {
      if (w.exercises?.type !== 'weights') return;
      const wDate = new Date(w.date + 'T12:00:00');
      const isRecent = wDate >= cutoff3w;
      const isPrior  = wDate >= cutoff6w && wDate < cutoff3w;
      (w.exercises.exercises || []).forEach(ex => {
        if (!ex.name) return;
        if (!exMap[ex.name]) exMap[ex.name] = {
          recent: { vol: 0, sessions: 0, maxW: 0 },
          prior:  { vol: 0, sessions: 0 },
          histMaxW: 0
        };
        const sets = ex.sets || [];
        const sessionVol = sets.reduce((s, set) => {
          const w = set.weight || 0;
          const r = set.reps || 0;
          return s + (w > 0 ? w * r : r);
        }, 0);
        const sessionMaxW = Math.max(...sets.map(s => s.weight || 0), 0);
        if (isRecent) {
          exMap[ex.name].recent.vol += sessionVol;
          exMap[ex.name].recent.sessions++;
          if (sessionMaxW > exMap[ex.name].recent.maxW) exMap[ex.name].recent.maxW = sessionMaxW;
        } else if (isPrior) {
          exMap[ex.name].prior.vol += sessionVol;
          exMap[ex.name].prior.sessions++;
        }
        // PR: track all-time max weight before the recent window
        if (!isRecent && sessionMaxW > exMap[ex.name].histMaxW) exMap[ex.name].histMaxW = sessionMaxW;
      });
    });

    let progressHTML = '';
    Object.entries(exMap).forEach(([name, data]) => {
      if (!data.recent.sessions) return;
      const mg = detectMuscleGroup(name);
      const isPR = data.recent.maxW > 0 && data.recent.maxW > data.histMaxW && data.histMaxW > 0;

      let trend, trendColor;
      if (!data.prior.sessions) {
        trend = resetDate ? 'Fresh start' : 'New'; trendColor = 'var(--muted)';
      } else {
        const volRatio  = data.prior.vol > 0 ? data.recent.vol / data.prior.vol : 1;
        const freqRatio = data.recent.sessions / data.prior.sessions;
        let status = volRatio >= 1.05 ? 'improving' : volRatio < 0.93 ? 'slacking' : 'maintaining';
        // Frequency cap: don't call it Improving if training significantly less often
        if (status === 'improving' && freqRatio < 0.67) status = 'maintaining';
        if (status === 'improving')  { trend = '↑ Improving';  trendColor = 'var(--green)'; }
        else if (status === 'slacking') { trend = '↓ Slacking'; trendColor = 'var(--red)'; }
        else                         { trend = '→ Maintaining'; trendColor = 'var(--yellow)'; }
      }

      const volChange  = data.prior.vol > 0 ? Math.round(((data.recent.vol / data.prior.vol) - 1) * 100) : null;
      const wLabel     = data.recent.maxW > 0 ? `${data.recent.maxW}lb max` : '';
      const volLabel   = volChange !== null ? `${volChange >= 0 ? '+' : ''}${volChange}% vol` : '';
      const prBadge    = isPR ? ' <span style="color:var(--orange);font-weight:700">★ PR</span>' : '';

      progressHTML += `<div class="list-item">
        <div class="list-item-left">
          <div class="list-item-title">${name}${prBadge}</div>
          <div class="list-item-sub">${[mg, wLabel, volLabel].filter(Boolean).join(' · ')}</div>
        </div>
        <div style="font-size:12px;font-weight:700;color:${trendColor};text-align:right">${trend}</div>
      </div>`;
    });

    const resetNote = resetDate
      ? `<div class="hint-text" id="wk-reset-note" style="margin:0 4px 12px">Stats start ${formatWorkoutResetDate(resetDate)}. Your full workout history is still in the calendar.</div>`
      : '';
    const coverageTitle = resetDate ? 'Muscle Group Coverage · Since fresh start' : 'Muscle Group Coverage · Last 90 Days';
    const progressTitle = resetDate ? 'Exercise Progress · Since fresh start' : 'Exercise Progress · Last 6 Weeks';
    el.innerHTML = `<div style="padding-bottom:80px">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:14px;padding:0 4px">
        <button onclick="_workoutAnalysis=false;loadWorkout()" style="background:none;border:none;color:var(--accent);font-size:26px;cursor:pointer;padding:0;line-height:1">‹</button>
        <div style="font-size:17px;font-weight:700;flex:1">Workout Analysis</div>
        ${workoutResetControlsHtml()}
      </div>
      ${resetNote}
      <div class="card">
        <div class="card-title">${coverageTitle}</div>
        ${muscleHTML || '<div style="color:var(--muted);font-size:13px">No weight training logged yet.</div>'}
      </div>
      <div class="card" style="margin-top:0">
        <div class="card-title">${progressTitle}</div>
        ${progressHTML || '<div style="color:var(--muted);font-size:13px">' + (resetDate ? 'Log a session after your fresh start to see progress.' : 'Log a few weeks of workouts to see progress.') + '</div>'}
      </div>
    </div>`;

    let fab = document.getElementById('workout-fab');
    if (!fab) { fab = document.createElement('button'); fab.id = 'workout-fab'; fab.className = 'fab'; fab.innerHTML = '+'; document.body.appendChild(fab); }
    fab.onclick = () => openWorkoutModal(today);
    fab.style.display = '';
  } catch(e) {
    el.innerHTML = `<div class="empty-state"><div class="empty-state-text">Error loading analysis</div></div>`;
    showToast(e.message, 'error');
  }
}
