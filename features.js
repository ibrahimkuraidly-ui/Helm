// Helm — settings, recurring bills, trip mode, rollover control, backup
// Storage (no SQL needed):
//   • Small settings → auth user_metadata.helm_settings (kept tiny so the login token stays small)
//   • List data → rows in the existing `budgets` table with reserved category names,
//     same idea as __income_goal__. Their `month` values are never YYYY-MM, so the
//     Budget/Dashboard month queries never pick them up.
//       __bill__        month = JSON {n,d,c,p,k}        limit_amount = bill amount
//       __bill_paid__:<txnId|none>  month = <billId>|<YYYY-MM>   limit_amount = amount paid
//       __trip_cost__   month = JSON {g,l,f,k}          limit_amount = planned cost
//       __rollover__    month = rollover|<YYYY-MM>      limit_amount = surplus (one per cycle; unique key blocks double-apply)

const CARD_NAMES = ['Capital One', 'Secure', 'West Elm'];
// West Elm's real limit is unknown; 1000 is a placeholder you can change in Settings.
const DEFAULT_CARD_LIMITS = { 'Capital One': 7000, 'Secure': 1000, 'West Elm': 1000 };
const PAY_METHODS = ['Debit', ...CARD_NAMES];
function cardOptions(selected) { return PAY_METHODS.map(c => `<option${c === selected ? ' selected' : ''}>${c}</option>`).join(''); }
// Rows the bank feed added (after Ibrahim approved them) carry src 'bank' or 'email' in their description JSON.
function txnSource(t) { try { const o = JSON.parse(t.description || '{}'); return o && (o.src === 'bank' || o.src === 'email') ? o.src : null; } catch { return null; } }
function autoTag(t) { const s = txnSource(t); return s ? ` · <span class="cat-tag auto-tag" title="${s === 'email' ? 'Added from a Venture X email alert' : 'Added from your bank feed'}">auto</span>` : ''; }
const DEFAULT_TRIP_DATE = '2027-01-15';

let _settings = null;
let _billsCache = [];
let _billPaidCache = {};
let _tripCostsCache = [];
let _goalsCache = [];

// ─── Small helpers ───────────────────────────────────────────────────────────

function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
function newKey() { return (crypto.randomUUID && crypto.randomUUID()) || ('k' + Date.now() + Math.random().toString(36).slice(2)); }
function parseYmd(s) { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); }
function ymdOf(d) { return d.toLocaleDateString('en-CA'); }
// Whole calendar days from today (local) to a YYYY-MM-DD date. 0 = today, negative = past.
function daysUntil(ymd) { return Math.round((parseYmd(ymd) - parseYmd(localToday())) / 86400000); }
function dueDateIn(year, month0, day) {
  const dim = new Date(year, month0 + 1, 0).getDate();
  return new Date(year, month0, Math.min(Math.max(1, day), dim));
}
function nextDueYmd(day) {
  if (!day) return null;
  const t = parseYmd(localToday());
  let d = dueDateIn(t.getFullYear(), t.getMonth(), day);
  if (d < t) d = dueDateIn(t.getFullYear(), t.getMonth() + 1, day);
  return ymdOf(d);
}
function dueLabel(ymd) {
  const n = daysUntil(ymd);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  const s = parseYmd(ymd).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return n < 0 ? `Overdue · ${s}` : s;
}
function parseJSONSafe(s) { try { const o = JSON.parse(s); return o && typeof o === 'object' ? o : {}; } catch { return {}; } }
function ordinal(n) { const s = ['th','st','nd','rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }

// Fetch every row, page by page, so we never stop at Supabase's 1,000-row cap.
async function apiAll(table, query) {
  const out = [];
  let offset = 0;
  for (let i = 0; i < 500; i++) {
    const rows = await api('GET', table, `${query}&limit=1000&offset=${offset}`);
    if (!rows.length) break;
    out.push(...rows);
    offset += rows.length;
  }
  return out;
}

function invalidateFinanceTabs() {
  ['dashboard', 'transactions', 'budget', 'savings'].forEach(t => { delete _tabLastLoad[t]; });
}
function reloadActiveTab() {
  const tab = document.querySelector('.tab.active')?.dataset.tab;
  if (tab) loadPage(tab);
}

const DEFAULT_WEIGHT_GOAL = 172;

// ─── Settings (user_metadata.helm_settings) ──────────────────────────────────

function normalizeSettings(s) {
  s = (s && typeof s === 'object') ? s : {};
  const cards = {};
  CARD_NAMES.forEach(c => {
    const src = (s.cards && s.cards[c]) || {};
    const limit = parseFloat(src.limit);
    const due = parseInt(src.due_day);
    cards[c] = { limit: limit > 0 ? limit : DEFAULT_CARD_LIMITS[c], due_day: due >= 1 && due <= 31 ? due : null };
  });
  const r = s.rollover || {};
  const mode = ['ask', 'off', 'goal', 'split'].includes(r.mode) ? r.mode : 'ask';
  const splits = {};
  Object.entries(r.splits || {}).forEach(([k, v]) => { const p = parseFloat(v); if (p > 0) splits[k] = p; });
  const trips = {};
  Object.entries(s.trips || {}).forEach(([k, v]) => {
    if (v && typeof v === 'object') trips[k] = { on: !!v.on, date: /^\d{4}-\d{2}-\d{2}$/.test(v.date || '') ? v.date : DEFAULT_TRIP_DATE, name: String(v.name || 'Trip').slice(0, 40) };
  });
  const wd = parseInt(s.workout_days);
  const wg = parseFloat(s.weight_goal);
  const pd = parseFloat(s.per_diem_amount);
  return {
    per_diem_amount: pd > 0 ? round2(pd) : 142,
    cards,
    rollover: { mode, goal_id: r.goal_id || null, splits },
    trips,
    workout_days: wd >= 2 && wd <= 7 ? wd : 4,
    weight_goal: wg > 0 ? wg : DEFAULT_WEIGHT_GOAL,
    workout_reset: /^\d{4}-\d{2}-\d{2}$/.test(s.workout_reset || '') ? s.workout_reset : null,
    side_account_id: s.side_account_id || null,
    legacy_experiment_deleted: !!s.legacy_experiment_deleted,
  };
}

async function loadSettings(force = false) {
  if (_settings && !force) return _settings;
  try {
    const { data: { user } } = await sb.auth.getUser();
    _settings = normalizeSettings(user?.user_metadata?.helm_settings);
  } catch (_) {
    _settings = _settings || normalizeSettings(null);
  }
  return _settings;
}

async function saveSettings(next) {
  const clean = normalizeSettings(next);
  const { error } = await sb.auth.updateUser({ data: { helm_settings: clean } });
  if (error) throw new Error(error.message || 'Could not save settings');
  _settings = clean;
  return clean;
}

function cardLimit(card) { return (_settings || normalizeSettings(null)).cards[card]?.limit || DEFAULT_CARD_LIMITS[card] || 1; }
function cardDueDay(card) { return (_settings || normalizeSettings(null)).cards[card]?.due_day || null; }

function cardStatHtml(card, balance) {
  const limit = cardLimit(card);
  const util = limit > 0 ? balance / limit : 0;
  const utilPct = Math.max(0, Math.round(util * 100));
  const color = util >= 0.6 ? 'var(--red)' : util >= 0.3 ? 'var(--orange)' : 'var(--green)';
  const badge = util >= 0.3
    ? `<span class="badge ${util >= 0.6 ? 'badge-red' : 'badge-yellow'}" style="margin-left:6px">⚠ ${_privacyMode ? 'High' : utilPct + '%'}</span>`
    : '';
  const due = cardDueDay(card);
  const sub = [
    _privacyMode ? null : `${utilPct}% of ${fmtS(limit)}`,
    due ? `Due ${dueLabel(nextDueYmd(due))}` : null,
  ].filter(Boolean).join(' · ');
  return `<div class="stat-card" onclick="openCardPayment('${card}',${round2(balance)})" style="cursor:pointer">
      <div class="stat-label" style="display:flex;align-items:center">${card}${badge}</div>
      <div class="stat-value" style="color:${color}">${privVal(fmt(balance))}</div>
      ${sub ? `<div style="font-size:10px;color:var(--muted);margin-top:3px">${sub}</div>` : ''}
    </div>`;
}

const GEAR_ICON = `<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`;

async function openSettings() {
  document.getElementById('app-switcher')?.classList.add('hidden');
  document.getElementById('modal-root').innerHTML = `<div class="modal-overlay" onclick="if(event.target===this)closeModal()"><div class="modal"><div class="loading-spinner"><div class="spinner"></div></div></div></div>`;
  let goals = [];
  try {
    await loadSettings(true);
    goals = await api('GET', 'savings_goals', `user_id=eq.${currentUserId}&select=id,name&order=created_at`);
    await loadClosedGoals();
    goals = openGoalsOnly(goals);
  } catch (e) { showToast(e.message, 'error'); }
  _goalsCache = goals;
  const s = _settings || normalizeSettings(null);
  const r = s.rollover;
  const goalOpts = goals.map(g => `<option value="${g.id}"${r.goal_id === g.id ? ' selected' : ''}>${escHtml(g.name)}</option>`).join('');
  const splitRows = goals.map(g => `<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
      <span style="flex:1;font-size:13px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(g.name)}</span>
      <input type="number" class="split-pct" data-goal="${g.id}" min="0" max="100" step="1" inputmode="numeric" value="${r.splits[g.id] || ''}" placeholder="0" style="width:72px;padding:8px;background:var(--bg-input);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:15px">
      <span style="font-size:13px;color:var(--muted)">%</span></div>`).join('');
  const radio = (val, label) => `<label style="display:flex;align-items:center;gap:8px;font-size:14px;padding:6px 0;cursor:pointer"><input type="radio" name="ro-mode" value="${val}" ${r.mode === val ? 'checked' : ''} onchange="settingsModeChanged()" style="accent-color:var(--accent);width:18px;height:18px">${label}</label>`;
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">Settings</div>

        <div class="settings-section-title">Credit cards</div>
        ${CARD_NAMES.map((c, i) => `
          <div class="settings-row">
            <div style="font-size:14px;font-weight:600;margin-bottom:6px">${c}</div>
            <div style="display:flex;gap:8px">
              <div class="field" style="flex:1;margin-bottom:0"><label>Credit limit</label><input type="number" id="set-limit-${i}" min="1" step="1" inputmode="decimal" value="${s.cards[c].limit}"></div>
              <div class="field" style="width:110px;margin-bottom:0"><label>Due day (1–31)</label><input type="number" id="set-due-${i}" min="1" max="31" step="1" inputmode="numeric" value="${s.cards[c].due_day || ''}" placeholder="—"></div>
            </div>
          </div>`).join('')}
        <div class="hint-text">Cards show a warning badge at 30% of the limit or more. West Elm's limit is a placeholder until you set it. Rows marked “auto” were added from your bank feed or Venture X alerts after you approved them.</div>

        <div class="settings-section-title">Month-end rollover</div>
        <div class="hint-text" style="margin-top:0">When a budget cycle ends (on the 25th), what's left of your income — including extra income you logged — can move into savings.</div>
        ${radio('ask', 'Ask me each month')}
        ${radio('off', "Off — don't move anything")}
        ${radio('goal', 'Put it all in one goal')}
        <div id="ro-goal-wrap" style="margin:2px 0 6px 26px;${r.mode === 'goal' ? '' : 'display:none'}">
          ${goals.length ? `<select id="ro-goal" style="width:100%;padding:10px;background:var(--bg-input);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:15px">${goalOpts}</select>` : '<div class="hint-text">Add a savings goal first.</div>'}
        </div>
        ${radio('split', 'Split it across goals')}
        <div id="ro-split-wrap" style="margin:2px 0 6px 26px;${r.mode === 'split' ? '' : 'display:none'}">
          ${goals.length ? splitRows + '<div class="hint-text">Percentages must add up to 100% or less; anything left over stays unassigned.</div>' : '<div class="hint-text">Add a savings goal first.</div>'}
        </div>

        <div class="settings-section-title">Per diem</div>
        <div class="field"><label>One-tap per diem amount</label><input type="number" id="set-per-diem" min="0.01" step="0.01" inputmode="decimal" value="${s.per_diem_amount}"></div>
        <div class="hint-text" style="margin-top:-6px">The Per Diem button on Spending logs this amount (default $142). Use Manual per diem for other amounts.</div>

        <div class="settings-section-title">Recurring bills</div>
        <button class="btn btn-secondary" style="width:100%" onclick="openBillsManager()">Manage bills</button>

        <div class="settings-section-title">Health</div>
        <div class="settings-row">
          <div style="display:flex;gap:8px">
            <div class="field" style="flex:1;margin-bottom:0"><label>Workout days / week</label>
              <input type="number" id="set-workout-days" min="2" max="7" step="1" inputmode="numeric" value="${s.workout_days}">
            </div>
            <div class="field" style="flex:1;margin-bottom:0"><label>Goal weight (lbs)</label>
              <input type="number" id="set-weight-goal" min="50" max="500" step="0.1" inputmode="decimal" value="${s.weight_goal || DEFAULT_WEIGHT_GOAL}" placeholder="${DEFAULT_WEIGHT_GOAL}">
            </div>
          </div>
        </div>
        <div class="hint-text">Your streak counts weeks where you hit this many workout days. Goal weight (default 172 lbs) is the benchmark on your Body Weight card and chart.${s.workout_reset ? ' Stats were reset on ' + new Date(s.workout_reset + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + '. Undo this from the Workout tab — history is kept.' : ' Fresh start on the Workout tab resets streaks and progress labels without deleting history.'}</div>

        <div class="settings-section-title">Stock quotes</div>
        <div class="hint-text" style="margin-top:0">A free API key from twelvedata.com or finnhub.io, stored only on this device — never on your login. Needed for live AMZN, WMT and index prices.</div>
        <div class="field"><label>Provider</label>
          <select id="set-quotes-src">
            <option value="twelvedata" ${quotesConfig().src !== 'finnhub' ? 'selected' : ''}>Twelve Data</option>
            <option value="finnhub" ${quotesConfig().src === 'finnhub' ? 'selected' : ''}>Finnhub</option>
          </select>
        </div>
        <div class="field"><label>API key</label>
          <input type="password" id="set-quotes-key" placeholder="${quotesConfig().key ? 'Key saved on this device' : 'Paste key'}" autocomplete="off">
        </div>
        ${quotesConfig().key ? '<button type="button" class="btn btn-secondary btn-sm" style="margin-bottom:10px" onclick="clearQuotesKeyFromSettings()">Remove key from this device</button>' : ''}
        <div class="field"><label>Watchlist</label>
          <input type="text" id="set-watchlist" value="${escHtml(getWatchlist().join(', '))}" placeholder="AMZN, WMT, SPY, QQQ">
        </div>
        <div class="hint-text">Comma-separated tickers, up to 16.</div>

        <div class="settings-section-title">Trading account</div>
        <div class="hint-text" style="margin-top:0">The Trading account is tracked from your cash and positions (live price, or cost if a price is missing) and counts once in Net Worth. The old typed Experiment Trading balance is removed automatically when you open Portfolio.</div>

        <div class="settings-section-title">Backup</div>
        <div class="hint-text" style="margin-top:0">Download everything in Helm — spending, budgets, goals, investments, workouts and settings. Leftover water or grocery data, if any, is included too.</div>
        <div style="display:flex;gap:8px">
          <button class="btn btn-secondary" style="flex:1" id="bk-json" onclick="downloadBackup('json')">Download JSON</button>
          <button class="btn btn-secondary" style="flex:1" id="bk-csv" onclick="downloadBackup('csv')">Download CSV</button>
        </div>

        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Close</button>
          <button class="btn btn-primary" id="set-save" onclick="submitSettings()">Save</button>
        </div>
      </div>
    </div>`;
}

function settingsModeChanged() {
  const mode = document.querySelector('input[name="ro-mode"]:checked')?.value;
  const g = document.getElementById('ro-goal-wrap'), sp = document.getElementById('ro-split-wrap');
  if (g) g.style.display = mode === 'goal' ? '' : 'none';
  if (sp) sp.style.display = mode === 'split' ? '' : 'none';
}

function readSettingsForm() {
  const next = JSON.parse(JSON.stringify(_settings || normalizeSettings(null)));
  for (let i = 0; i < CARD_NAMES.length; i++) {
    const c = CARD_NAMES[i];
    const limit = parseFloat(document.getElementById(`set-limit-${i}`).value);
    if (!(limit > 0)) throw new Error(`Enter a credit limit for ${c}`);
    const dueRaw = document.getElementById(`set-due-${i}`).value;
    const due = dueRaw === '' ? null : parseInt(dueRaw);
    if (due !== null && !(due >= 1 && due <= 31)) throw new Error(`${c} due day must be 1–31`);
    next.cards[c] = { limit: round2(limit), due_day: due };
  }
  const mode = document.querySelector('input[name="ro-mode"]:checked')?.value || 'ask';
  next.rollover.mode = mode;
  if (mode === 'goal') {
    const gid = document.getElementById('ro-goal')?.value;
    if (!gid) throw new Error('Pick a goal for the rollover');
    next.rollover.goal_id = gid;
  }
  if (mode === 'split') {
    const splits = {};
    let total = 0;
    document.querySelectorAll('.split-pct').forEach(inp => {
      const p = parseFloat(inp.value);
      if (p > 0) { splits[inp.dataset.goal] = p; total += p; }
    });
    if (!total) throw new Error('Enter a % for at least one goal');
    if (total > 100.001) throw new Error(`Split adds up to ${total}% — keep it at 100% or less`);
    next.rollover.splits = splits;
  }
  const pd = parseFloat(document.getElementById('set-per-diem')?.value);
  if (!(pd > 0)) throw new Error('Enter a per diem amount above $0');
  next.per_diem_amount = round2(pd);
  const wd = parseInt(document.getElementById('set-workout-days')?.value);
  if (!(wd >= 2 && wd <= 7)) throw new Error('Workout days must be between 2 and 7');
  next.workout_days = wd;
  const wgRaw = document.getElementById('set-weight-goal')?.value;
  const wg = parseFloat(wgRaw);
  next.weight_goal = wg > 0 ? wg : DEFAULT_WEIGHT_GOAL;
  return next;
}

async function submitSettings() {
  let next;
  try { next = readSettingsForm(); } catch (e) { showToast(e.message, 'error'); return; }
  const btn = document.getElementById('set-save');
  if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
  try {
    await saveSettings(next);
    const qk = document.getElementById('set-quotes-key')?.value.trim();
    const qs = document.getElementById('set-quotes-src')?.value || 'twelvedata';
    if (qk) saveQuotesConfig(qk, qs);
    else if (qs) {
      const cur = quotesConfig();
      if (cur.key) saveQuotesConfig(cur.key, qs);
    }
    const wlRaw = document.getElementById('set-watchlist')?.value || '';
    const wl = wlRaw.split(/[\s,]+/).map(t => t.toUpperCase().replace(/[^A-Z0-9.-]/g, '')).filter(Boolean).slice(0, 16);
    setWatchlist(wl.length ? wl : DEFAULT_WATCHLIST.slice());
    _quotesCache = { at: 0, map: {} };
    closeModal();
    showToast('Settings saved', 'success');
    invalidateFinanceTabs();
    delete _tabLastLoad['workout'];
    delete _tabLastLoad['portfolio'];
    reloadActiveTab();
  } catch (e) {
    showToast(e.message, 'error');
    if (btn) { btn.disabled = false; btn.textContent = 'Save'; }
  }
}

// ─── Recurring bills ─────────────────────────────────────────────────────────

function parseBillRow(row) {
  const m = parseJSONSafe(row.month);
  const day = parseInt(m.d);
  return {
    id: row.id,
    name: String(m.n || 'Bill'),
    day: day >= 1 && day <= 31 ? day : 1,
    cat: String(m.c || 'Other'),
    card: PAY_METHODS.includes(m.p) ? m.p : 'Debit',
    acct: ['y12', 'cap1', 'none'].includes(m.a) ? m.a : null, // cash-forecast account; null = use the default guess
    amount: parseFloat(row.limit_amount) || 0,
    created: row.created_at ? new Date(row.created_at).toLocaleDateString('en-CA') : '2000-01-01',
    _k: m.k || '',
  };
}

async function loadBills() {
  const [rows, paid] = await Promise.all([
    api('GET', 'budgets', `user_id=eq.${currentUserId}&category=eq.__bill__&select=*&order=created_at`),
    apiAll('budgets', `user_id=eq.${currentUserId}&category=like.__bill_paid__*&select=id,month,category,limit_amount&order=id`),
  ]);
  _billsCache = rows.map(parseBillRow).sort((a, b) => a.day - b.day || a.name.localeCompare(b.name));
  _billPaidCache = {};
  paid.forEach(p => {
    const txnId = p.category.slice('__bill_paid__:'.length);
    _billPaidCache[p.month] = { rowId: p.id, txnId: txnId && txnId !== 'none' ? txnId : null, amount: parseFloat(p.limit_amount) || 0 };
  });
  return _billsCache;
}

function ymOf(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }

// Unpaid occurrences from last month through next month (never before the bill was added).
function billOccurrences(bill) {
  const t = parseYmd(localToday());
  const out = [];
  for (const off of [-1, 0, 1]) {
    const d = dueDateIn(t.getFullYear(), t.getMonth() + off, bill.day);
    const ymd = ymdOf(d);
    if (ymd < bill.created) continue;
    const ym = ymOf(d);
    out.push({ bill, ym, ymd, paid: _billPaidCache[`${bill.id}|${ym}`] || null });
  }
  return out;
}

function billsDueSoon(days = 7) {
  const items = [];
  _billsCache.forEach(b => billOccurrences(b).forEach(o => {
    if (!o.paid && daysUntil(o.ymd) <= days) items.push(o);
  }));
  return items.sort((a, b) => a.ymd.localeCompare(b.ymd));
}

function billsCardHtml() {
  if (!_billsCache.length) {
    return `<div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <div><div class="card-title" style="margin-bottom:2px">Bills</div><div style="font-size:12px;color:var(--muted)">Add rent, phone, insurance… and see what's due each week.</div></div>
        <button class="btn btn-sm btn-primary" onclick="openBillModal()">+ Add bill</button>
      </div></div>`;
  }
  const due = billsDueSoon(7);
  const total = due.reduce((s, o) => s + o.bill.amount, 0);
  let html = `<div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:${due.length ? 6 : 0}px">
      <div class="card-title" style="margin-bottom:0">Due this week${due.length ? ` · ${privVal(fmtS(total))}` : ''}</div>
      <button class="btn btn-sm btn-secondary" onclick="openBillsManager()">Manage</button>
    </div>`;
  if (!due.length) {
    const next = _billsCache.map(b => ({ b, ymd: billOccurrences(b).find(o => !o.paid && daysUntil(o.ymd) >= 0)?.ymd })).filter(x => x.ymd).sort((a, b) => a.ymd.localeCompare(b.ymd))[0];
    html += `<div style="font-size:13px;color:var(--muted);margin-top:6px">✓ Nothing due in the next 7 days${next ? ` · next: ${escHtml(next.b.name)} ${dueLabel(next.ymd)}` : ''}</div>`;
  }
  due.forEach(o => {
    const overdue = daysUntil(o.ymd) < 0;
    html += `<div class="list-item">
      <div class="list-item-left">
        <div class="list-item-title">${escHtml(o.bill.name)}</div>
        <div class="list-item-sub"><span style="color:${overdue ? 'var(--red)' : daysUntil(o.ymd) <= 1 ? 'var(--orange)' : 'var(--muted)'}">${dueLabel(o.ymd)}</span>${o.bill.card !== 'Debit' ? ` · <span class="cat-tag">${escHtml(o.bill.card)}</span>` : ''}</div>
      </div>
      <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
        <span style="font-weight:700;font-size:14px">${privVal(fmt(o.bill.amount))}</span>
        <button class="btn btn-sm btn-primary" onclick="payBill('${o.bill.id}','${o.ym}',true,this)" aria-label="Mark ${escHtml(o.bill.name)} paid and log the expense">Paid</button>
        <button class="btn btn-sm btn-secondary" style="padding:6px 8px" onclick="payBill('${o.bill.id}','${o.ym}',false,this)" title="Already paid — mark it without logging an expense" aria-label="Already paid, don't log">✓</button>
      </div>
    </div>`;
  });
  html += `</div>`;
  return html;
}

async function payBill(billId, ym, logExpense, btn) {
  const bill = _billsCache.find(b => b.id === billId);
  if (!bill) { showToast('Bill not found — refresh', 'error'); return; }
  const key = `${billId}|${ym}`;
  if (_billPaidCache[key]) { showToast('Already marked paid', 'info'); return; }
  if (btn) btn.disabled = true;
  let txn = null;
  try {
    if (logExpense) {
      [txn] = await api('POST', 'transactions', '', {
        user_id: currentUserId, type: 'expense', amount: round2(bill.amount), category: bill.cat,
        date: localToday(), description: JSON.stringify({ d: bill.name, pm: bill.card, bill: bill.id }),
      });
    }
    try {
      await api('POST', 'budgets', '', {
        user_id: currentUserId, category: `__bill_paid__:${txn ? txn.id : 'none'}`, month: key, limit_amount: round2(bill.amount),
      });
    } catch (e) {
      if (txn) await api('DELETE', 'transactions', `id=eq.${txn.id}`).catch(() => {});
      throw e;
    }
    _billPaidCache[key] = { txnId: txn ? txn.id : null };
    _cardBalanceCache = null;
    invalidateFinanceTabs();
    showToast(logExpense ? `${bill.name} paid — ${privVal(fmt(bill.amount))} logged` : `${bill.name} marked paid`, 'success');
    if (document.getElementById('bills-manager')) openBillsManager();
    reloadActiveTab();
  } catch (e) {
    if (btn) btn.disabled = false;
    showToast(e.message, 'error');
  }
}

async function undoBillPaid(billId, ym) {
  const key = `${billId}|${ym}`;
  const mark = _billPaidCache[key];
  if (!mark) return;
  const msg = mark.txnId ? 'Mark this bill unpaid and remove the expense it logged?' : 'Mark this bill unpaid?';
  if (!await showConfirm(msg, 'Undo')) { openBillsManager(); return; }
  try {
    if (mark.txnId) await api('DELETE', 'transactions', `id=eq.${mark.txnId}`);
    await api('DELETE', 'budgets', `user_id=eq.${currentUserId}&month=eq.${encodeURIComponent(key)}&category=like.__bill_paid__*`);
    delete _billPaidCache[key];
    _cardBalanceCache = null;
    invalidateFinanceTabs();
    showToast('Marked unpaid', 'success');
    openBillsManager();
    reloadActiveTab();
  } catch (e) { showToast(e.message, 'error'); }
}

async function openBillsManager() {
  document.getElementById('modal-root').innerHTML = `<div class="modal-overlay" onclick="if(event.target===this)closeModal()"><div class="modal" id="bills-manager"><div class="loading-spinner"><div class="spinner"></div></div></div></div>`;
  try { await loadBills(); } catch (e) { showToast(e.message, 'error'); closeModal(); return; }
  const thisYm = ymOf(parseYmd(localToday()));
  const monthly = _billsCache.reduce((s, b) => s + b.amount, 0);
  let rows = '';
  _billsCache.forEach(b => {
    const occ = billOccurrences(b).find(o => o.ym === thisYm);
    const paid = occ && occ.paid;
    const status = !occ ? '<span style="color:var(--muted)">Starts next month</span>'
      : paid ? `<span style="color:var(--green)">✓ Paid this month</span> · <button class="link-btn" onclick="undoBillPaid('${b.id}','${thisYm}')">Undo</button>`
      : `<span style="color:${daysUntil(occ.ymd) < 0 ? 'var(--red)' : 'var(--muted)'}">${daysUntil(occ.ymd) < 0 ? 'Overdue' : 'Due'} ${parseYmd(occ.ymd).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span> · <button class="link-btn" onclick="payBill('${b.id}','${thisYm}',true,this)">Mark paid</button>`;
    rows += `<div class="list-item">
      <div class="list-item-left">
        <div class="list-item-title">${escHtml(b.name)}</div>
        <div class="list-item-sub">${ordinal(b.day)} · ${escHtml(b.cat)}${b.card !== 'Debit' ? ' · ' + escHtml(b.card) : ''}</div>
        <div class="list-item-sub">${status}</div>
      </div>
      <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
        <span style="font-weight:700;font-size:14px">${privVal(fmt(b.amount))}</span>
        <button class="btn btn-sm btn-secondary" style="padding:5px 8px" onclick="openBillModal('${b.id}')" aria-label="Edit ${escHtml(b.name)}">✎</button>
        <button class="btn btn-sm btn-danger" onclick="deleteBill('${b.id}')" aria-label="Delete ${escHtml(b.name)}">✕</button>
      </div>
    </div>`;
  });
  const m = document.getElementById('bills-manager');
  if (!m) return;
  m.innerHTML = `
    <div class="modal-title">Recurring bills</div>
    ${_billsCache.length ? `<div style="font-size:12px;color:var(--muted);margin:-12px 0 8px">${_billsCache.length} bill${_billsCache.length !== 1 ? 's' : ''} · ${privVal(fmt(monthly))}/month</div>${rows}` : '<div class="empty-state" style="padding:20px"><div class="empty-state-text">No bills yet.</div></div>'}
    <button class="btn btn-primary" style="width:100%;margin-top:14px" onclick="openBillModal()">+ Add bill</button>
    <div class="modal-actions"><button class="btn btn-secondary" onclick="closeModal()">Done</button></div>`;
}

function openBillModal(id) {
  const b = id ? _billsCache.find(x => x.id === id) : null;
  const cats = ['Normal Spending', ...BUDGET_ITEMS, 'Other'];
  const cat = b ? b.cat : 'Other';
  const card = b ? b.card : 'Debit';
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">${b ? 'Edit bill' : 'Add bill'}</div>
        <div class="field"><label>Name</label><input type="text" id="bill-name" maxlength="40" placeholder="e.g. Rent, Verizon, Geico" value="${b ? escHtml(b.name) : ''}" oninput="billNameChanged(this.value)"></div>
        <div style="display:flex;gap:8px">
          <div class="field" style="flex:1"><label>Amount</label><input type="number" id="bill-amount" min="0" step="0.01" inputmode="decimal" placeholder="0.00" value="${b ? b.amount : ''}"></div>
          <div class="field" style="width:120px"><label>Due day (1–31)</label><input type="number" id="bill-day" min="1" max="31" step="1" inputmode="numeric" placeholder="1" value="${b ? b.day : ''}"></div>
        </div>
        <div class="field"><label>Budget category</label><select id="bill-cat">${cats.map(c => `<option${c === cat ? ' selected' : ''}>${escHtml(c)}</option>`).join('')}</select></div>
        <div class="field"><label>Paid with</label><select id="bill-card">${cardOptions(card)}</select></div>
        <div class="hint-text" style="margin-top:-6px">Due on the 29th–31st? Shorter months use their last day.</div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="openBillsManager()">Cancel</button>
          <button class="btn btn-primary" id="bill-save" onclick="submitBill(${b ? `'${b.id}'` : ''})">${b ? 'Save' : 'Add'}</button>
        </div>
      </div>
    </div>`;
  _billCatTouched = !!b;
  document.getElementById('bill-cat').addEventListener('change', () => { _billCatTouched = true; });
}
let _billCatTouched = false;
function billNameChanged(v) {
  if (_billCatTouched) return;
  const s = suggestCategory(v);
  if (s) document.getElementById('bill-cat').value = s;
}

async function submitBill(id) {
  const name = document.getElementById('bill-name').value.trim();
  const amount = parseFloat(document.getElementById('bill-amount').value);
  const day = parseInt(document.getElementById('bill-day').value);
  const cat = document.getElementById('bill-cat').value;
  const card = document.getElementById('bill-card').value;
  if (!name) { showToast('Enter a name', 'error'); return; }
  if (!(amount > 0)) { showToast('Enter an amount', 'error'); return; }
  if (!(day >= 1 && day <= 31)) { showToast('Due day must be 1–31', 'error'); return; }
  const existing = id ? _billsCache.find(x => x.id === id) : null;
  // Keep the cash-forecast account assignment (set from the forecast card) when a bill is edited.
  const month = JSON.stringify({ n: name, d: day, c: cat, p: card, k: existing?._k || newKey(), ...(existing && existing.acct ? { a: existing.acct } : {}) });
  const btn = document.getElementById('bill-save');
  if (btn) btn.disabled = true;
  try {
    if (id) await api('PATCH', 'budgets', `id=eq.${id}`, { month, limit_amount: round2(amount) });
    else await api('POST', 'budgets', '', { user_id: currentUserId, category: '__bill__', month, limit_amount: round2(amount) });
    showToast(id ? 'Bill updated' : 'Bill added', 'success');
    invalidateFinanceTabs();
    await openBillsManager();
    if (document.querySelector('.tab.active')?.dataset.tab === 'dashboard') loadDashboard(true);
  } catch (e) {
    if (btn) btn.disabled = false;
    showToast(e.message, 'error');
  }
}

async function deleteBill(id) {
  const b = _billsCache.find(x => x.id === id);
  if (!await showConfirm(`Delete ${b ? escHtml(b.name) : 'this bill'}? Expenses it already logged stay in Spending.`)) { openBillsManager(); return; }
  try {
    await api('DELETE', 'budgets', `id=eq.${id}`);
    await api('DELETE', 'budgets', `user_id=eq.${currentUserId}&category=like.__bill_paid__*&month=like.${encodeURIComponent(id)}*`).catch(() => {});
    showToast('Bill deleted', 'success');
    invalidateFinanceTabs();
    await openBillsManager();
    if (document.querySelector('.tab.active')?.dataset.tab === 'dashboard') loadDashboard(true);
  } catch (e) { showToast(e.message, 'error'); }
}

// ─── Trip mode on savings goals ──────────────────────────────────────────────

function goalTrip(g) {
  const s = _settings || normalizeSettings(null);
  if (s.trips[g.id]) return s.trips[g.id];
  // The Lebanon trip fund (named Limbo, now "Lebanon trip") is on by default until changed
  if (/limbo|lebanon/i.test(g.name || '')) return { on: true, date: DEFAULT_TRIP_DATE, name: 'Lebanon' };
  return null;
}

function parseTripCostRow(row) {
  const m = parseJSONSafe(row.month);
  return { id: row.id, goalId: m.g, label: String(m.l || 'Cost'), fulfilledId: m.f || null, amount: parseFloat(row.limit_amount) || 0, _k: m.k || '', _m: m };
}

async function loadTripCosts() {
  const rows = await api('GET', 'budgets', `user_id=eq.${currentUserId}&category=eq.__trip_cost__&select=*&order=created_at`);
  _tripCostsCache = rows.map(parseTripCostRow);
  return _tripCostsCache;
}

function tripSectionHtml(g, gp) {
  const trip = goalTrip(g);
  if (!trip || !trip.on) return '';
  const days = daysUntil(trip.date);
  const dateStr = fmtDate(trip.date);
  const when = days > 1 ? `${days} days to go` : days === 1 ? 'Tomorrow!' : days === 0 ? 'Trip day!' : 'Trip date passed';
  const fulfilledIds = new Set(goalFulfillments(g).map(e => String(e.id)));
  const costs = _tripCostsCache.filter(c => c.goalId === g.id);
  const planned = costs.reduce((s, c) => s + c.amount, 0);
  let needLine = '';
  if (days > 0 && gp.remaining > 0) {
    const weeks = Math.max(1, days / 7);
    needLine = `<div style="font-size:13px;margin-top:6px">Need <strong style="color:var(--accent)">${privVal(fmt(gp.remaining / weeks))}/week</strong> to hit ${privVal(fmtS(gp.target))} by ${parseYmd(trip.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</div>`;
  } else if (gp.remaining <= 0) {
    needLine = `<div style="font-size:13px;margin-top:6px;color:var(--green)">✓ Target reached</div>`;
  }
  let list = '';
  costs.forEach(c => {
    const paid = c.fulfilledId && fulfilledIds.has(String(c.fulfilledId));
    list += `<div class="fulfill-item">
      <div class="fulfill-item-left">
        <div class="fulfill-item-title">${escHtml(c.label)}</div>
        <div class="fulfill-item-sub">${paid ? '<span style="color:var(--green)">✓ Paid · counted as used</span>' : 'Planned'}</div>
      </div>
      <span class="fulfill-item-amt" style="color:${paid ? 'var(--green)' : 'var(--text)'}">${privVal(fmt(c.amount))}</span>
      ${paid ? '' : `<button class="btn btn-sm btn-primary" style="padding:5px 8px" onclick="payTripCost('${c.id}')" aria-label="Mark ${escHtml(c.label)} paid">Paid</button>`}
      <button class="btn btn-sm btn-secondary" style="padding:5px 8px" onclick="openTripCostModal('${g.id}','${c.id}')" aria-label="Edit ${escHtml(c.label)}">✎</button>
      <button class="btn btn-sm btn-danger" onclick="deleteTripCost('${c.id}')" aria-label="Delete ${escHtml(c.label)}">✕</button>
    </div>`;
  });
  const over = planned - gp.target;
  return `<div class="trip-box">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
      <div style="min-width:0">
        <div style="font-size:14px;font-weight:700">✈ ${escHtml(trip.name)} · ${dateStr}</div>
        <div style="font-size:12px;color:${days >= 0 ? 'var(--accent)' : 'var(--muted)'};margin-top:2px">${when}</div>
      </div>
      <button class="btn btn-sm btn-secondary" onclick="openTripSettings('${g.id}')" aria-label="Trip settings">Edit trip</button>
    </div>
    ${needLine}
    <div class="fulfill-list">
      <div class="fulfill-list-title" style="display:flex;justify-content:space-between"><span>Planned costs</span><span>${privVal(fmt(planned))}</span></div>
      ${list || '<div style="font-size:12px;color:var(--muted);padding:6px 0">Add the ticket, gifts, spending money…</div>'}
    </div>
    ${costs.length && Math.abs(over) >= 0.01 ? `<div style="font-size:12px;color:var(--muted);margin-top:6px">${over > 0 ? `Planned costs are ${privVal(fmt(over))} over the goal target.` : `Planned costs are ${privVal(fmt(-over))} under the goal target.`} <button class="link-btn" onclick="setGoalTargetToPlanned('${g.id}')">Set target to ${privVal(fmt(planned))}</button></div>` : ''}
    <button class="btn btn-sm btn-secondary fulfill-add" onclick="openTripCostModal('${g.id}')">+ Add planned cost</button>
  </div>`;
}

function openTripSettings(goalId) {
  const g = _goalsCache.find(x => x.id === goalId) || { id: goalId, name: '' };
  const trip = goalTrip(g) || { on: false, date: DEFAULT_TRIP_DATE, name: g.name || 'Trip' };
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">Trip mode — ${escHtml(g.name)}</div>
        <div class="field-check">
          <input type="checkbox" id="trip-on" ${trip.on ? 'checked' : ''}>
          <div class="field-check-body"><label for="trip-on">Trip mode on</label><div class="hint">Shows a countdown, planned costs, and how much a week you need to save.</div></div>
        </div>
        <div class="field"><label>Trip name</label><input type="text" id="trip-name" maxlength="40" value="${escHtml(trip.name)}"></div>
        <div class="field"><label>Trip date</label><input type="date" id="trip-date" value="${trip.date}"></div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" id="trip-save" onclick="submitTripSettings('${goalId}')">Save</button>
        </div>
      </div>
    </div>`;
}

async function submitTripSettings(goalId) {
  const on = document.getElementById('trip-on').checked;
  const name = document.getElementById('trip-name').value.trim() || 'Trip';
  const date = document.getElementById('trip-date').value;
  if (on && !date) { showToast('Pick a trip date', 'error'); return; }
  const btn = document.getElementById('trip-save'); if (btn) btn.disabled = true;
  try {
    await loadSettings(true);
    const next = JSON.parse(JSON.stringify(_settings));
    next.trips[goalId] = { on, date: date || DEFAULT_TRIP_DATE, name };
    await saveSettings(next);
    closeModal(); showToast(on ? 'Trip saved' : 'Trip mode off', 'success'); loadSavings(true);
  } catch (e) { if (btn) btn.disabled = false; showToast(e.message, 'error'); }
}

function openTripCostModal(goalId, costId) {
  const c = costId ? _tripCostsCache.find(x => x.id === costId) : null;
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">${c ? 'Edit planned cost' : 'Add planned cost'}</div>
        <div class="field"><label>What is it?</label><input type="text" id="tc-label" maxlength="60" placeholder="e.g. Plane ticket, Gifts, Spending money" value="${c ? escHtml(c.label) : ''}"></div>
        <div class="field"><label>Amount</label><input type="number" id="tc-amount" min="0" step="0.01" inputmode="decimal" placeholder="0.00" value="${c ? c.amount : ''}"></div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" id="tc-save" onclick="submitTripCost('${goalId}',${c ? `'${c.id}'` : 'null'})">${c ? 'Save' : 'Add'}</button>
        </div>
      </div>
    </div>`;
}

async function submitTripCost(goalId, costId) {
  const label = document.getElementById('tc-label').value.trim();
  const amount = parseFloat(document.getElementById('tc-amount').value);
  if (!label) { showToast('Enter what it is', 'error'); return; }
  if (!(amount > 0)) { showToast('Enter an amount', 'error'); return; }
  const c = costId ? _tripCostsCache.find(x => x.id === costId) : null;
  const month = JSON.stringify({ ...(c ? c._m : {}), g: goalId, l: label, k: c?._k || newKey() });
  const btn = document.getElementById('tc-save'); if (btn) btn.disabled = true;
  try {
    if (c) await api('PATCH', 'budgets', `id=eq.${c.id}`, { month, limit_amount: round2(amount) });
    else await api('POST', 'budgets', '', { user_id: currentUserId, category: '__trip_cost__', month, limit_amount: round2(amount) });
    closeModal(); showToast(c ? 'Updated' : 'Added', 'success'); loadSavings(true);
  } catch (e) { if (btn) btn.disabled = false; showToast(e.message, 'error'); }
}

async function deleteTripCost(costId) {
  if (!await showConfirm('Remove this planned cost?')) return;
  try {
    await api('DELETE', 'budgets', `id=eq.${costId}`);
    showToast('Removed', 'success'); loadSavings(true);
  } catch (e) { showToast(e.message, 'error'); }
}

// "Paid" on a planned cost opens the existing Log fulfilled form, pre-filled and linked.
function payTripCost(costId) {
  const c = _tripCostsCache.find(x => x.id === costId);
  if (!c) return;
  openLogFulfilled(c.goalId, { label: c.label, amount: c.amount, costId: c.id });
}

async function linkTripCostToFulfilled(costId, entryId) {
  const c = _tripCostsCache.find(x => x.id === costId);
  if (!c) return;
  const month = JSON.stringify({ ...c._m, g: c.goalId, l: c.label, k: c._k || newKey(), f: entryId });
  await api('PATCH', 'budgets', `id=eq.${c.id}`, { month });
}

async function setGoalTargetToPlanned(goalId) {
  const planned = round2(_tripCostsCache.filter(c => c.goalId === goalId).reduce((s, c) => s + c.amount, 0));
  if (!(planned > 0)) return;
  if (!await showConfirm(`Change this goal's target to ${fmt(planned)}?`, 'Change')) return;
  try {
    await api('PATCH', 'savings_goals', `id=eq.${goalId}`, { target_amount: planned });
    showToast('Target updated', 'success'); loadSavings(true);
  } catch (e) { showToast(e.message, 'error'); }
}

// ─── Month-end rollover ──────────────────────────────────────────────────────

function cycleBounds(ym) {
  const [y, m] = ym.split('-').map(Number);
  const sy = m === 1 ? y - 1 : y, sm = m === 1 ? 12 : m - 1;
  return { start: `${sy}-${String(sm).padStart(2, '0')}-25`, end: `${ym}-24` };
}

function buildRolloverPlan(settings, goals, surplus) {
  const r = settings.rollover;
  if (r.mode === 'goal') {
    const g = goals.find(x => x.id === r.goal_id);
    return g ? [{ goal: g, amount: round2(surplus) }] : null;
  }
  if (r.mode === 'split') {
    const parts = goals.filter(g => r.splits[g.id] > 0).map(g => ({ goal: g, pct: r.splits[g.id] }));
    if (!parts.length) return null;
    const totalPct = parts.reduce((s, p) => s + p.pct, 0);
    const plan = parts.map(p => ({ goal: p.goal, amount: Math.floor(surplus * p.pct) / 100 }));
    if (Math.abs(totalPct - 100) < 0.001) {
      const assigned = plan.reduce((s, p) => s + p.amount, 0);
      plan[plan.length - 1].amount = round2(plan[plan.length - 1].amount + (surplus - assigned));
    }
    return plan.filter(p => p.amount > 0);
  }
  return null;
}

async function markRolloverDone(cycle) {
  try {
    const { data: { user } } = await sb.auth.getUser();
    const done = user?.user_metadata?.rollovers_done || [];
    if (!done.includes(cycle)) await sb.auth.updateUser({ data: { rollovers_done: [...done, cycle].slice(-24) } });
  } catch (_) {}
  localStorage.setItem(`helm-rollover-${cycle}`, '1');
}

async function computeRolloverSurplus(cycle) {
  const { start, end } = cycleBounds(cycle);
  const [incomeGoals, expenses, extra] = await Promise.all([
    api('GET', 'budgets', `user_id=eq.${currentUserId}&category=eq.__income_goal__&select=*&order=created_at.desc`),
    apiAll('transactions', `user_id=eq.${currentUserId}&${monthRange(cycle)}&type=eq.expense&category=neq.__card_payment__&select=id,amount&order=id`),
    apiAll('transactions', `user_id=eq.${currentUserId}&${monthRange(cycle)}&type=eq.income&select=id,amount&order=id`),
  ]);
  const goal = incomeGoals.find(g => {
    if (!g.month.includes('_')) return false;
    const [s, e] = g.month.split('_');
    return s <= end && e >= start;
  });
  if (!goal) return null; // no income set for that cycle — nothing to roll over
  const income = parseFloat(goal.limit_amount) + extra.reduce((s, t) => s + parseFloat(t.amount), 0);
  const spent = expenses.reduce((s, t) => s + parseFloat(t.amount), 0);
  return round2(income - spent);
}

async function checkMonthRollover() {
  const cycle = prevMonth(currMonth());
  if (cycle < '2026-03') return;
  if (!currentUserId) return;
  let user;
  try { ({ data: { user } } = await sb.auth.getUser()); } catch (_) { return; }
  if (!user) return;
  if ((user.user_metadata?.rollovers_done || []).includes(cycle)) return;
  try {
    const claimKey = `rollover|${cycle}`;
    const claims = await api('GET', 'budgets', `user_id=eq.${currentUserId}&category=eq.__rollover__&month=eq.${encodeURIComponent(claimKey)}&select=id`);
    if (claims.length) { await markRolloverDone(cycle); return; } // already applied (maybe on another device)
    const [settings, goals, surplus] = await Promise.all([
      loadSettings(true),
      api('GET', 'savings_goals', `user_id=eq.${currentUserId}&select=*&order=created_at`),
      computeRolloverSurplus(cycle),
      loadClosedGoals(),
    ]);
    goals = openGoalsOnly(goals);
    if (surplus == null || surplus <= 0 || !goals.length) { await markRolloverDone(cycle); return; }
    if (settings.rollover.mode === 'off') { await markRolloverDone(cycle); return; }
    const plan = buildRolloverPlan(settings, goals, surplus);
    if (settings.rollover.mode === 'ask' || !plan || !plan.length) {
      showRolloverPrompt(cycle, surplus, goals);
      return; // not marked done — asks again next time until answered
    }
    await applyRollover(cycle, surplus, plan);
  } catch (_) { /* retry next session */ }
}

// Claims the cycle with a unique budgets row first, so two devices can't both apply it,
// re-reads each goal's balance right before adding, and only then marks the cycle done.
const _rolloverApplying = new Set();
async function applyRollover(cycle, surplus, plan) {
  if (_rolloverApplying.has(cycle)) return false; // same tab double-tap / overlapping checks
  _rolloverApplying.add(cycle);
  try { return await _applyRollover(cycle, surplus, plan); } finally { _rolloverApplying.delete(cycle); }
}
async function _applyRollover(cycle, surplus, plan) {
  const claimKey = `rollover|${cycle}`;
  let claim;
  try {
    [claim] = await api('POST', 'budgets', '', { user_id: currentUserId, category: '__rollover__', month: claimKey, limit_amount: round2(surplus) });
  } catch (_) { return false; } // already claimed elsewhere, or offline — retry next session
  const applied = [];
  try {
    for (const p of plan) {
      const [fresh] = await api('GET', 'savings_goals', `id=eq.${p.goal.id}&select=id,current_amount`);
      if (!fresh) throw new Error('Goal not found');
      await api('PATCH', 'savings_goals', `id=eq.${p.goal.id}`, { current_amount: round2(parseFloat(fresh.current_amount || 0) + p.amount) });
      applied.push(p);
    }
  } catch (e) {
    for (const p of applied) {
      try {
        const [fresh] = await api('GET', 'savings_goals', `id=eq.${p.goal.id}&select=id,current_amount`);
        if (fresh) await api('PATCH', 'savings_goals', `id=eq.${p.goal.id}`, { current_amount: round2(parseFloat(fresh.current_amount || 0) - p.amount) });
      } catch (_) {}
    }
    if (claim) await api('DELETE', 'budgets', `id=eq.${claim.id}`).catch(() => {});
    showToast('Rollover failed — will try again next time', 'error');
    return false;
  }
  await markRolloverDone(cycle);
  const where = plan.map(p => `${escHtml(p.goal.name)} ${privVal(fmt(p.amount))}`).join(', ');
  showToast(`${monthLabel(cycle)} leftover moved to savings: ${where}`, 'success');
  invalidateFinanceTabs();
  const tab = document.querySelector('.tab.active')?.dataset.tab;
  if (tab === 'savings' || tab === 'dashboard') reloadActiveTab();
  return true;
}

let _rolloverPrompt = null;
function showRolloverPrompt(cycle, surplus, goals) {
  _rolloverPrompt = { cycle, surplus, goals };
  const root = document.getElementById('modal-root');
  if (root.innerHTML.trim()) { setTimeout(() => showRolloverPrompt(cycle, surplus, goals), 4000); return; } // wait for other modal to close
  root.innerHTML = `
    <div class="modal-overlay">
      <div class="modal">
        <div class="modal-title">${monthLabel(cycle)} cycle ended</div>
        <div style="font-size:14px;line-height:1.5;margin:-8px 0 14px">You had <strong style="color:var(--green)">${privVal(fmt(surplus))}</strong> of income left unspent. Want to move it into savings?</div>
        ${goals.map(g => `<button class="btn btn-secondary" style="width:100%;margin-bottom:8px;text-align:left" onclick="answerRollover('goal','${g.id}')">→ All into ${escHtml(g.name)}</button>`).join('')}
        <div class="field-check" style="margin-top:6px">
          <input type="checkbox" id="ro-remember">
          <div class="field-check-body"><label for="ro-remember">Do this every month</label><div class="hint">You can change it anytime in Settings (gear icon).</div></div>
        </div>
        <button class="btn btn-secondary" style="width:100%;margin-bottom:8px" onclick="closeModal();openSettings()">Split across goals…</button>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="answerRollover('skip')">Don't move it</button>
          <button class="btn btn-secondary" onclick="closeModal()">Ask me later</button>
        </div>
      </div>
    </div>`;
}

async function answerRollover(choice, goalId) {
  const p = _rolloverPrompt;
  if (!p) { closeModal(); return; }
  const remember = document.getElementById('ro-remember')?.checked;
  closeModal();
  try {
    if (remember) {
      await loadSettings(true);
      const next = JSON.parse(JSON.stringify(_settings));
      if (choice === 'goal') next.rollover = { ...next.rollover, mode: 'goal', goal_id: goalId };
      else next.rollover = { ...next.rollover, mode: 'off' };
      await saveSettings(next);
    }
    if (choice === 'skip') {
      await markRolloverDone(p.cycle);
      showToast('OK — leftover not moved', 'info');
    } else {
      const g = p.goals.find(x => x.id === goalId);
      if (g) await applyRollover(p.cycle, p.surplus, [{ goal: g, amount: p.surplus }]);
    }
  } catch (e) { showToast(e.message, 'error'); }
  _rolloverPrompt = null;
}

// ─── Backup ──────────────────────────────────────────────────────────────────

const BACKUP_TABLES = ['transactions', 'budgets', 'savings_goals', 'investment_accounts', 'investment_snapshots', 'crypto_holdings', 'category_corrections', 'water_logs', 'workouts', 'grocery_items', 'grocery_purchases'];

async function fetchTableForBackup(table) {
  const base = `user_id=eq.${currentUserId}&select=*`;
  for (const order of ['&order=id', '&order=created_at', '']) {
    try { return await apiAll(table, base + order); } catch (e) { if (!order) throw e; }
  }
  return [];
}

async function buildBackup() {
  const tables = {};
  const errors = {};
  for (const t of BACKUP_TABLES) {
    try { tables[t] = await fetchTableForBackup(t); } catch (e) { errors[t] = e.message; tables[t] = []; }
  }
  let metadata = {};
  try {
    const { data: { user } } = await sb.auth.getUser();
    metadata = { ...(user?.user_metadata || {}) };
    delete metadata.groq_key; // secret — not exported
  } catch (_) {}
  let localWeight = [];
  try { localWeight = JSON.parse(localStorage.getItem('helm-weight-log') || '[]'); } catch (_) {}
  return { app: 'Helm', version: 1, exported_at: new Date().toISOString(), user_id: currentUserId, tables, metadata, local: { weight_log: localWeight }, errors };
}

function csvCell(v) {
  if (v == null) return '';
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function backupToCsv(b) {
  const rows = [];
  Object.entries(b.tables).forEach(([t, list]) => list.forEach(r => rows.push({ table: t, ...r })));
  Object.entries(b.metadata).forEach(([k, v]) => rows.push({ table: 'account_metadata', key: k, value: v }));
  const cols = ['table'];
  rows.forEach(r => Object.keys(r).forEach(k => { if (!cols.includes(k)) cols.push(k); }));
  return [cols.join(','), ...rows.map(r => cols.map(c => csvCell(r[c])).join(','))].join('\r\n');
}

async function deliverFile(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  try {
    const file = new File([blob], filename, { type: mime });
    if (navigator.canShare && navigator.canShare({ files: [file] }) && /iPhone|iPad|Android/i.test(navigator.userAgent)) {
      await navigator.share({ files: [file], title: filename });
      return;
    }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.style.display = 'none';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function downloadBackup(kind) {
  const btn = document.getElementById(kind === 'csv' ? 'bk-csv' : 'bk-json');
  const label = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = 'Preparing…'; }
  try {
    const b = await buildBackup();
    const stamp = localToday();
    const count = Object.values(b.tables).reduce((s, l) => s + l.length, 0);
    if (kind === 'csv') await deliverFile(`helm-backup-${stamp}.csv`, backupToCsv(b), 'text/csv');
    else await deliverFile(`helm-backup-${stamp}.json`, JSON.stringify(b, null, 2), 'application/json');
    const failed = Object.keys(b.errors);
    showToast(failed.length ? `Backup saved (${count} rows) — couldn't read: ${failed.join(', ')}` : `Backup ready — ${count} rows`, failed.length ? 'info' : 'success');
  } catch (e) { showToast(e.message, 'error'); }
  if (btn) { btn.disabled = false; btn.textContent = label; }
}

function clearQuotesKeyFromSettings() {
  saveQuotesConfig('', quotesConfig().src);
  _quotesCache = { at: 0, map: {} };
  showToast('Key removed from this device', 'success');
  openSettings();
}

// ─── Account cash forecast ───────────────────────────────────────────────────
// Storage (no schema change), rows in `budgets`:
//   __cash_bal__   month = y12 | cap1                         limit_amount = balance he typed
//   __cash_item__  month = JSON {n,d,a,k,o,h}                  limit_amount = amount
//                  d = day of month (0 = no fixed day), a = y12|cap1|none, o = 1 hides a built-in item,
//                  h = YYYY-MM-DD through which it is already paid / skipped
//   bill account assignment lives in the bill's own JSON as "a".
//   __cash_paid__  month = y12 | cap1                         limit_amount = date (YYYYMMDD) of the latest
//                  posted paycheck deposit in that account, written by the bank check-in.

const CASH_ACCOUNTS = [
  { id: 'y12', name: 'Y-12 Everyday Checking', short: 'Y-12' },
  { id: 'cap1', name: 'Capital One 360 Checking', short: 'Capital One 360' },
];
const CASH_PAYCHECK = 1040.58; // base weekly take-home per account, paid Thursdays
const CASH_PER_DIEM = 71; // each $142 per diem is split evenly between the two accounts
// Built-in expected bills that aren't recurring bills in Helm. Editable from the forecast card.
const CASH_DEFAULT_ITEMS = [
  { k: 'def-sara', n: "Sara's allowance", d: 5, amt: 1000, a: 'y12' },
  { k: 'def-phone', n: 'Phone bill', d: 10, amt: 200, a: 'y12' },
  { k: 'def-duke', n: 'Duke Energy', d: 14, amt: 86.14, a: 'y12' },
  { k: 'def-vx', n: 'Venture X payment', d: 0, amt: 0, a: 'cap1' },
];
let _cashBal = {};
let _cashItems = [];
let _cashEnd = null; // picked end date, or null = next 14 days
let _cashPerDiems = [];
let _cashPerDiemsFailed = false;
let _cashPaid = {}; // acctId → { deposit: 'YYYY-MM-DD', syncedOn: 'YYYY-MM-DD' | null }

function defaultBillAccount(b) {
  if (b.acct) return b.acct;
  const s = `${b.name} ${b.cat}`.toLowerCase();
  if (/rent|kingston|phone|sara|duke|electric/.test(s)) return 'y12';
  if (/car payment|nissan|venture/.test(s)) return 'cap1';
  return 'none';
}

function parseCashItemRow(row) {
  const m = parseJSONSafe(row.month);
  const d = parseInt(m.d);
  return {
    id: row.id, k: String(m.k || row.id), n: String(m.n || 'Item'),
    d: d >= 1 && d <= 31 ? d : 0,
    a: ['y12', 'cap1', 'none'].includes(m.a) ? m.a : 'none',
    o: !!m.o, h: /^\d{4}-\d{2}-\d{2}$/.test(m.h || '') ? m.h : null,
    amt: parseFloat(row.limit_amount) || 0, _m: m,
  };
}

// Monday of the week before the Monday–Sunday week containing ymd.
function cashPreviousWeekStart(ymd) {
  const offset = (parseYmd(ymd).getDay() + 6) % 7;
  return addDaysYmd(ymd, -offset - 7);
}

function cashPerDiemCount(thursday, rows) {
  const start = cashPreviousWeekStart(thursday);
  const end = addDaysYmd(start, 6);
  return rows.filter(t => {
    if (t.type !== 'income' || t.category !== 'Income' || !t.date) return false;
    const date = String(t.date).slice(0, 10);
    return date >= start && date <= end && /per\s*-?\s*diem/i.test(String(txnDesc(t) || ''));
  }).length;
}

async function loadCashForecast() {
  let perDiemsFailed = false;
  const since = cashPreviousWeekStart(localToday());
  const [bals, paidRows, items, , perDiems] = await Promise.all([
    api('GET', 'budgets', `user_id=eq.${currentUserId}&category=eq.__cash_bal__&select=id,month,limit_amount,created_at&order=created_at`),
    api('GET', 'budgets', `user_id=eq.${currentUserId}&category=eq.__cash_paid__&select=id,month,limit_amount&order=created_at`).catch(() => []),
    api('GET', 'budgets', `user_id=eq.${currentUserId}&category=eq.__cash_item__&select=*&order=created_at`),
    _billsCache.length ? Promise.resolve() : loadBills().catch(() => []),
    apiAll('transactions', `user_id=eq.${currentUserId}&type=eq.income&category=eq.Income&date=gte.${since}&description=ilike.*diem*&select=id,date,type,category,description&order=date.asc,id.asc`)
      .catch(() => { perDiemsFailed = true; return []; }),
  ]);
  _cashPerDiems = perDiems;
  _cashPerDiemsFailed = perDiemsFailed;
  _cashBal = {};
  bals.forEach(r => { _cashBal[r.month] = { id: r.id, amount: parseFloat(r.limit_amount) || 0, at: r.created_at }; });
  _cashPaid = {};
  (paidRows || []).forEach(r => {
    const deposit = cashPaidMarkerDate(r.limit_amount);
    const bal = _cashBal[r.month];
    if (deposit) _cashPaid[r.month] = { deposit, syncedOn: bal ? cashSyncDay(bal.at) : null };
  });
  _cashItems = items.map(parseCashItemRow);
}

// All forecast bills/items, merged: recurring bills + built-ins (unless overridden) + his own items.
function cashForecastItems() {
  const out = [];
  _billsCache.forEach(b => out.push({ key: 'bill:' + b.id, kind: 'bill', billId: b.id, name: b.name, day: b.day, amount: b.amount, acct: defaultBillAccount(b), card: b.card }));
  const billNames = _billsCache.map(b => `${b.name} ${b.cat}`.toLowerCase());
  CASH_DEFAULT_ITEMS.forEach(def => {
    const ov = _cashItems.find(i => i.k === def.k);
    if (ov && ov.o) return;
    // If he later adds the same bill as a recurring bill, don't count it twice.
    const word = def.k === 'def-sara' ? /sara/ : def.k === 'def-phone' ? /phone/ : def.k === 'def-duke' ? /duke|electric/ : /venture/;
    if (!ov && billNames.some(n => word.test(n))) return;
    out.push({ key: def.k, kind: 'default', rowId: ov ? ov.id : null, name: ov ? ov.n : def.n, day: ov ? ov.d : def.d, amount: ov ? ov.amt : def.amt, acct: ov ? ov.a : def.a, h: ov ? ov.h : null });
  });
  _cashItems.filter(i => !i.k.startsWith('def-') && !i.o).forEach(i => out.push({ key: i.k, kind: 'custom', rowId: i.id, name: i.n, day: i.d, amount: i.amt, acct: i.a, h: i.h }));
  return out;
}

function addDaysYmd(ymd, n) { const d = parseYmd(ymd); d.setDate(d.getDate() + n); return ymdOf(d); }

// Occurrences of a monthly day-of-month item from `from` through `to` (inclusive).
function monthlyDatesBetween(day, from, to) {
  if (!(day >= 1)) return [];
  const out = [];
  const f = parseYmd(from);
  for (let off = -1; off < 14; off++) {
    const ymd = ymdOf(dueDateIn(f.getFullYear(), f.getMonth() + off, day));
    if (ymd >= from && ymd <= to) out.push(ymd);
    if (ymd > to) break;
  }
  return out;
}

function thursdaysBetween(from, to) {
  const out = [];
  let d = from;
  while (d <= to) { if (parseYmd(d).getDay() === 4) out.push(d); d = addDaysYmd(d, 1); }
  return out;
}

// '__cash_paid__' limit_amount 20261230 → '2026-12-30' (null if it isn't a date).
function cashPaidMarkerDate(v) {
  const s = String(Math.round(parseFloat(v) || 0));
  if (!/^\d{8}$/.test(s)) return null;
  const ymd = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  return ymdOf(parseYmd(ymd)) === ymd ? ymd : null;
}

// Calendar day (Eastern time) a balance row was last synced.
function cashSyncDay(at) {
  if (!at) return null;
  const d = new Date(at);
  if (isNaN(d)) return null;
  return d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}

// True when the Thursday paycheck T is already in the account's synced balance: a paycheck deposit
// dated Monday–Thursday of that pay week (T-3..T) is recorded, and the balance was synced on or after it.
function cashPaycheckInBalance(thursday, paid) {
  if (!paid || !paid.deposit || !paid.syncedOn) return false;
  return paid.deposit >= addDaysYmd(thursday, -3) && paid.deposit <= thursday && paid.syncedOn >= paid.deposit;
}

// Pure forecast for one account.
// items: [{key, kind, name, day, amount, acct, h}], isPaid(item, ymd) → true if already paid
function buildCashForecast(acctId, balance, items, from, to, isPaid, perDiems = [], paid = null) {
  const events = [];
  thursdaysBetween(from, to).forEach(ymd => {
    if (cashPaycheckInBalance(ymd, paid)) return; // already deposited and in the starting balance
    const count = cashPerDiemCount(ymd, perDiems);
    const name = count > 0 ? `Paycheck (+${count} per diem${count === 1 ? '' : 's'})` : 'Paycheck';
    events.push({ ymd, name, amount: round2(CASH_PAYCHECK + count * CASH_PER_DIEM), type: 'in' });
  });
  items.filter(i => i.acct === acctId && i.amount > 0 && i.day >= 1).forEach(i => {
    monthlyDatesBetween(i.day, from, to).forEach(ymd => {
      if (i.h && ymd <= i.h) return;
      if (isPaid && isPaid(i, ymd)) return;
      events.push({ ymd, name: i.name, amount: i.amount, type: 'out', key: i.key });
    });
  });
  // Same day: bills before the paycheck, so the low point isn't hidden.
  events.sort((a, b) => a.ymd.localeCompare(b.ymd) || (a.type === 'out' ? 0 : 1) - (b.type === 'out' ? 0 : 1));
  let bal = round2(balance);
  let low = bal, lowDate = from;
  events.forEach(e => {
    bal = round2(bal + (e.type === 'in' ? e.amount : -e.amount));
    e.bal = bal;
    if (bal < low) { low = bal; lowDate = e.ymd; }
  });
  return { events, end: bal, low, lowDate, safe: Math.max(0, low), start: round2(balance) };
}

function cashWindowEnd() {
  const today = localToday();
  if (_cashEnd && _cashEnd >= today) return _cashEnd;
  return addDaysYmd(today, 14);
}

function cashPaidCheck(item, ymd) {
  if (item.kind !== 'bill') return false;
  return !!_billPaidCache[`${item.billId}|${ymOf(parseYmd(ymd))}`];
}

function cashForecastCardHtml() {
  const today = localToday();
  const to = cashWindowEnd();
  const items = cashForecastItems();
  const shortDate = ymd => parseYmd(ymd).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  let html = `<div class="card cash-card">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
      <div class="card-title" style="margin-bottom:0">Cash forecast</div>
      <button class="btn btn-sm btn-secondary" onclick="openCashItems()">Bills &amp; accounts</button>
    </div>
    <div class="cash-window">
      <span style="font-size:12px;color:var(--muted)">Today → </span>
      <input type="date" id="cash-end" min="${today}" value="${to}" onchange="setCashWindow(this.value)" aria-label="Forecast through date">
      ${_cashEnd ? `<button class="link-btn" onclick="setCashWindow('')">Next 14 days</button>` : '<span style="font-size:12px;color:var(--muted)">(14 days)</span>'}
    </div>`;
  CASH_ACCOUNTS.forEach(a => {
    const b = _cashBal[a.id];
    html += `<div class="cash-acct">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <div style="font-size:14px;font-weight:700">${escHtml(a.name)}</div>
        <button class="btn btn-sm btn-secondary" onclick="openCashBalance('${a.id}')">${b ? 'Update balance' : 'Set balance'}</button>
      </div>`;
    if (!b) {
      html += `<div style="font-size:12px;color:var(--muted);margin-top:4px">Enter this account's current balance to see the forecast.</div></div>`;
      return;
    }
    const f = buildCashForecast(a.id, b.amount, items, today, to, cashPaidCheck, _cashPerDiems, _cashPaid[a.id]);
    html += `<div class="cash-stats">
        <div><div class="stat-label">Balance</div><div class="cash-stat-val">${privVal(fmt(f.start))}</div></div>
        <div><div class="stat-label">Lowest point</div><div class="cash-stat-val" style="color:${f.low < 0 ? 'var(--red)' : 'var(--text)'}">${f.low < 0 ? '−' : ''}${privVal(fmt(f.low))}</div><div class="cash-stat-sub">${shortDate(f.lowDate)}</div></div>
        <div><div class="stat-label">Safe to pull</div><div class="cash-stat-val" style="color:var(--green)">${privVal(fmt(f.safe))}</div></div>
      </div>
      <div class="cash-stat-sub" style="margin-top:2px">Projected ${shortDate(to)}: ${f.end < 0 ? '−' : ''}${privVal(fmt(f.end))}</div>`;
    if (f.events.length) {
      html += `<div class="cash-events">`;
      f.events.forEach(e => {
        html += `<div class="cash-event">
          <span class="cash-event-date">${shortDate(e.ymd)}</span>
          <span class="cash-event-name">${escHtml(e.name)}</span>
          <span class="cash-event-amt" style="color:${e.type === 'in' ? 'var(--green)' : 'var(--text)'}">${e.type === 'in' ? '+' : '−'}${privVal(fmt(e.amount))}</span>
          <span class="cash-event-bal" style="color:${e.bal < 0 ? 'var(--red)' : 'var(--muted)'}">${e.bal < 0 ? '−' : ''}${privVal(fmt(e.bal))}</span>
        </div>`;
      });
      html += `</div>`;
    } else {
      html += `<div style="font-size:12px;color:var(--muted);margin-top:6px">No paychecks or bills in this window.</div>`;
    }
    const unscheduled = items.filter(i => i.acct === a.id && !(i.day >= 1));
    if (unscheduled.length) html += `<div class="cash-stat-sub" style="margin-top:4px">Not scheduled (set a day and amount under Bills &amp; accounts): ${unscheduled.map(i => escHtml(i.name)).join(', ')}</div>`;
    html += `</div>`;
  });
  const loose = items.filter(i => i.acct === 'none');
  if (loose.length) html += `<div class="cash-stat-sub" style="margin-top:8px">Not counted (no account): ${loose.map(i => escHtml(i.name)).join(', ')}</div>`;
  html += `<div class="cash-stat-sub" style="margin-top:6px">Assumes a ${fmt(CASH_PAYCHECK)} base paycheck per account each Thursday, plus ${fmt(CASH_PER_DIEM)} per account for each per diem logged in the previous week (Monday–Sunday). Weeks with no logged per diems use the base amount only. A Thursday paycheck is left out once that week's paycheck has already been deposited into the account and is included in its balance.${_cashPerDiemsFailed ? ' Per diems could not be loaded, so this forecast shows base paychecks only. Refresh to try again.' : ''} "Safe to pull" is the lowest projected balance in the window. Update the balance after money moves.</div></div>`;
  return html;
}

function setCashWindow(v) {
  _cashEnd = /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : null;
  if (document.querySelector('.tab.active')?.dataset.tab === 'dashboard') loadDashboard(true);
}

function openCashBalance(acctId) {
  const a = CASH_ACCOUNTS.find(x => x.id === acctId);
  const b = _cashBal[acctId];
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">${escHtml(a.name)} balance</div>
        <div class="hint-text" style="margin-top:-8px">Type the balance your bank app shows right now.</div>
        <div class="field"><label>Current balance</label><input type="number" id="cash-bal" step="0.01" inputmode="decimal" placeholder="0.00" value="${b ? b.amount : ''}"></div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" id="cash-bal-save" onclick="submitCashBalance('${acctId}')">Save</button>
        </div>
      </div>
    </div>`;
}

async function submitCashBalance(acctId) {
  const raw = document.getElementById('cash-bal').value;
  const v = parseFloat(raw);
  if (raw === '' || isNaN(v)) { showToast('Enter the balance', 'error'); return; }
  const btn = document.getElementById('cash-bal-save'); if (btn) btn.disabled = true;
  try {
    const existing = _cashBal[acctId];
    if (existing) await api('PATCH', 'budgets', `id=eq.${existing.id}`, { limit_amount: round2(v) });
    else await api('POST', 'budgets', '', { user_id: currentUserId, category: '__cash_bal__', month: acctId, limit_amount: round2(v) });
    closeModal(); showToast('Balance saved', 'success');
    loadDashboard(true);
  } catch (e) { if (btn) btn.disabled = false; showToast(e.message, 'error'); }
}

async function openCashItems() {
  document.getElementById('modal-root').innerHTML = `<div class="modal-overlay" onclick="if(event.target===this)closeModal()"><div class="modal" id="cash-items"><div class="loading-spinner"><div class="spinner"></div></div></div></div>`;
  try { await loadBills(); await loadCashForecast(); } catch (e) { showToast(e.message, 'error'); closeModal(); return; }
  const items = cashForecastItems();
  const today = localToday();
  const acctSel = (key, cur) => `<select class="cash-acct-sel" onchange="setCashItemAccount('${key}', this.value)" aria-label="Account">
      <option value="y12"${cur === 'y12' ? ' selected' : ''}>Y-12</option>
      <option value="cap1"${cur === 'cap1' ? ' selected' : ''}>Capital One 360</option>
      <option value="none"${cur === 'none' ? ' selected' : ''}>Don't count</option></select>`;
  let rows = '';
  items.forEach(i => {
    const when = i.day >= 1 ? ordinal(i.day) : 'no day set';
    const paidThrough = i.h && i.h >= addDaysYmd(today, -31) ? ` · skipped through ${parseYmd(i.h).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : '';
    rows += `<div class="cash-item-row">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:center">
        <div style="min-width:0;flex:1">
          <div class="fulfill-item-title">${escHtml(i.name)}</div>
          <div class="fulfill-item-sub">${when} · ${privVal(fmt(i.amount))}${i.kind === 'bill' ? ' · recurring bill' : ''}${paidThrough}</div>
        </div>
        ${i.kind !== 'bill' ? `<button class="btn btn-sm btn-secondary" style="padding:5px 8px" onclick="openCashItemModal('${i.key}')" aria-label="Edit ${escHtml(i.name)}">✎</button>` : ''}
      </div>
      <div style="display:flex;gap:8px;align-items:center;margin-top:6px">
        ${acctSel(i.key, i.acct)}
        ${i.kind !== 'bill' && i.day >= 1 ? `<button class="link-btn" onclick="markCashItemPaid('${i.key}')">Paid this time</button>` : ''}
        ${i.kind !== 'bill' && i.h ? `<button class="link-btn" onclick="clearCashItemPaid('${i.key}')">Undo skip</button>` : ''}
      </div>
    </div>`;
  });
  const m = document.getElementById('cash-items');
  if (!m) return;
  m.innerHTML = `
    <div class="modal-title">Forecast bills &amp; accounts</div>
    <div class="hint-text" style="margin-top:-8px">Pick which checking account pays each bill. Recurring bills from Helm are included; edit their amount or day in Settings → Manage bills. Bills paid by card are left out unless you pick an account.</div>
    ${rows}
    <button class="btn btn-primary" style="width:100%;margin-top:14px" onclick="openCashItemModal()">+ Add forecast bill</button>
    <div class="modal-actions"><button class="btn btn-secondary" onclick="closeModal();loadDashboard(true)">Done</button></div>`;
}

async function setCashItemAccount(key, acct) {
  if (!['y12', 'cap1', 'none'].includes(acct)) return;
  try {
    if (key.startsWith('bill:')) {
      const id = key.slice(5);
      const [row] = await api('GET', 'budgets', `id=eq.${id}&select=month`);
      const m = parseJSONSafe(row ? row.month : '{}');
      m.a = acct;
      await api('PATCH', 'budgets', `id=eq.${id}`, { month: JSON.stringify(m) });
      const b = _billsCache.find(x => x.id === id); if (b) b.acct = acct;
    } else {
      const it = cashForecastItems().find(x => x.key === key);
      if (!it) return;
      await saveCashItemRow(it, { a: acct });
      await loadCashForecast();
    }
    showToast('Account saved', 'success');
  } catch (e) { showToast(e.message, 'error'); }
}

async function saveCashItemRow(it, patch) {
  const cur = it.rowId ? _cashItems.find(i => i.id === it.rowId) : null;
  const m = { n: it.name, d: it.day, a: it.acct, k: it.key, o: 0, ...(it.h ? { h: it.h } : {}), ...(cur ? cur._m : {}), ...patch };
  const amount = patch && patch.amt != null ? patch.amt : it.amount;
  delete m.amt;
  if (m.h === null) delete m.h;
  if (it.rowId) await api('PATCH', 'budgets', `id=eq.${it.rowId}`, { month: JSON.stringify(m), limit_amount: round2(amount) });
  else await api('POST', 'budgets', '', { user_id: currentUserId, category: '__cash_item__', month: JSON.stringify(m), limit_amount: round2(amount) });
}

function openCashItemModal(key) {
  const it = key ? cashForecastItems().find(x => x.key === key) : null;
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">${it ? 'Edit forecast bill' : 'Add forecast bill'}</div>
        <div class="field"><label>Name</label><input type="text" id="ci-name" maxlength="40" value="${it ? escHtml(it.name) : ''}" placeholder="e.g. Venture X payment"></div>
        <div style="display:flex;gap:8px">
          <div class="field" style="flex:1"><label>Amount</label><input type="number" id="ci-amount" min="0" step="0.01" inputmode="decimal" value="${it ? it.amount : ''}" placeholder="0.00"></div>
          <div class="field" style="width:120px"><label>Day (1–31)</label><input type="number" id="ci-day" min="1" max="31" step="1" inputmode="numeric" value="${it && it.day ? it.day : ''}" placeholder="—"></div>
        </div>
        <div class="field"><label>Paid from</label><select id="ci-acct">
          <option value="y12"${it && it.acct === 'y12' ? ' selected' : ''}>Y-12 Everyday Checking</option>
          <option value="cap1"${(!it) || it.acct === 'cap1' ? ' selected' : ''}>Capital One 360 Checking</option>
          <option value="none"${it && it.acct === 'none' ? ' selected' : ''}>Don't count</option></select></div>
        <div class="hint-text" style="margin-top:-6px">Leave the day blank if it has no fixed date; it won't be counted until you set one.</div>
        <div class="modal-actions">
          ${it ? `<button class="btn btn-danger" onclick="deleteCashItem('${it.key}')">Remove</button>` : `<button class="btn btn-secondary" onclick="openCashItems()">Cancel</button>`}
          <button class="btn btn-primary" id="ci-save" onclick="submitCashItem(${it ? `'${it.key}'` : ''})">Save</button>
        </div>
      </div>
    </div>`;
}

async function submitCashItem(key) {
  const name = document.getElementById('ci-name').value.trim();
  const amount = parseFloat(document.getElementById('ci-amount').value || 0);
  const dayRaw = document.getElementById('ci-day').value;
  const day = dayRaw === '' ? 0 : parseInt(dayRaw);
  const acct = document.getElementById('ci-acct').value;
  if (!name) { showToast('Enter a name', 'error'); return; }
  if (!(amount >= 0)) { showToast('Enter an amount', 'error'); return; }
  if (!(day === 0 || (day >= 1 && day <= 31))) { showToast('Day must be 1–31', 'error'); return; }
  const btn = document.getElementById('ci-save'); if (btn) btn.disabled = true;
  try {
    if (key) {
      const it = cashForecastItems().find(x => x.key === key);
      await saveCashItemRow(it, { n: name, d: day, a: acct, amt: round2(amount) });
    } else {
      const m = { n: name, d: day, a: acct, k: 'c-' + newKey(), o: 0 };
      await api('POST', 'budgets', '', { user_id: currentUserId, category: '__cash_item__', month: JSON.stringify(m), limit_amount: round2(amount) });
    }
    showToast('Saved', 'success');
    openCashItems();
  } catch (e) { if (btn) btn.disabled = false; showToast(e.message, 'error'); }
}

async function deleteCashItem(key) {
  const it = cashForecastItems().find(x => x.key === key);
  if (!it) return;
  if (!await showConfirm(`Remove ${escHtml(it.name)} from the forecast?`)) { openCashItems(); return; }
  try {
    if (it.kind === 'default') await saveCashItemRow(it, { o: 1 });
    else if (it.rowId) await api('DELETE', 'budgets', `id=eq.${it.rowId}`);
    showToast('Removed', 'success');
    openCashItems();
  } catch (e) { showToast(e.message, 'error'); }
}

// Mark the next occurrence of a forecast item as already paid (e.g. the balance typed already reflects it).
async function markCashItemPaid(key) {
  const it = cashForecastItems().find(x => x.key === key);
  if (!it || !(it.day >= 1)) return;
  const today = localToday();
  const next = monthlyDatesBetween(it.day, addDaysYmd(today, -31), addDaysYmd(today, 62))
    .find(d => !(it.h && d <= it.h) && d >= addDaysYmd(today, -10));
  if (!next) { showToast('Nothing upcoming to mark', 'info'); return; }
  try {
    await saveCashItemRow(it, { h: next });
    showToast(`${it.name} skipped through ${fmtDate(next)}`, 'success');
    openCashItems();
  } catch (e) { showToast(e.message, 'error'); }
}

async function clearCashItemPaid(key) {
  const it = cashForecastItems().find(x => x.key === key);
  if (!it) return;
  try { await saveCashItemRow(it, { h: null }); openCashItems(); } catch (e) { showToast(e.message, 'error'); }
}

// ─── Emergency fund withdrawal (Investments tab) ─────────────────────────────
// Writes a new snapshot lowering the account balance. The note is kept in a
// __ef_wd__ budgets row: month = JSON {a,d,n,s,k}, limit_amount = amount. No budget expense.

let _efWithdrawals = [];
async function loadEfWithdrawals() {
  try {
    const [rows, notes] = await Promise.all([
      api('GET', 'budgets', `user_id=eq.${currentUserId}&category=eq.__ef_wd__&select=*&order=created_at.desc`),
      api('GET', 'budgets', `user_id=eq.${currentUserId}&category=eq.__acct_note__&select=*&order=created_at.desc`).catch(() => []),
    ]);
    const map = r => { const m = parseJSONSafe(r.month); return { id: r.id, acct: m.a, date: m.d, note: m.n || '', snap: m.s || null, amount: parseFloat(r.limit_amount) || 0, at: r.created_at || '' }; };
    _efWithdrawals = [...rows.map(map), ...notes.map(r => ({ ...map(r), deposit: true }))].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.at).localeCompare(String(a.at)));
  } catch (_) { _efWithdrawals = []; }
  return _efWithdrawals;
}

function efWithdrawalsHtml(acctId) {
  const mine = _efWithdrawals.filter(w => w.acct === acctId).slice(0, 3);
  if (!mine.length) return '';
  const title = mine.every(w => w.deposit) ? 'Deposits' : mine.some(w => w.deposit) ? 'Activity' : 'Withdrawals';
  return `<div class="ef-list"><div class="fulfill-list-title">${title}</div>${mine.map(w => `<div class="ef-row"><span>${w.date ? fmtDate(w.date) : ''} · ${escHtml(w.note || (w.deposit ? 'Deposit' : 'Withdrawal'))}</span><span style="color:${w.deposit ? 'var(--green)' : 'var(--red)'};font-weight:700;flex-shrink:0">${w.deposit ? '+' : '−'}${privVal(fmt(w.amount))}</span></div>`).join('')}</div>`;
}

function openEfWithdraw(acctId) {
  const a = (_accountsCache || []).find(x => x.id === acctId) || {};
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">Withdraw — ${escHtml(a.name || 'Account')}</div>
        <div class="hint-text" style="margin-top:-8px">Lowers this account's balance. It is not logged as spending, so it doesn't count against your monthly budget.</div>
        <div class="field"><label>Amount</label><input type="number" id="ef-amount" step="0.01" min="0" inputmode="decimal" placeholder="0.00"></div>
        <div class="field"><label>Date</label><input type="date" id="ef-date" value="${localToday()}"></div>
        <div class="field"><label>Note (optional)</label><input type="text" id="ef-note" maxlength="80" placeholder="e.g. Medical emergency"></div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" id="ef-save" onclick="submitEfWithdraw('${acctId}')">Withdraw</button>
        </div>
      </div>
    </div>`;
}

async function submitEfWithdraw(acctId) {
  const amount = round2(parseFloat(document.getElementById('ef-amount').value));
  const date = document.getElementById('ef-date').value;
  const note = document.getElementById('ef-note').value.trim();
  if (!(amount > 0)) { showToast('Enter an amount', 'error'); return; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { showToast('Pick a date', 'error'); return; }
  const btn = document.getElementById('ef-save'); if (btn) btn.disabled = true;
  try {
    const snaps = await api('GET', 'investment_snapshots', `account_id=eq.${acctId}&user_id=eq.${currentUserId}&select=id,date,balance&order=date.desc,created_at.desc,id.desc&limit=1`);
    if (!snaps.length) { showToast('Log a balance for this account first', 'error'); if (btn) btn.disabled = false; return; }
    const latest = snaps[0];
    const base = parseFloat(latest.balance) || 0;
    if (amount > base + 0.001) { showToast(`Only ${fmt(base)} in this account`, 'error'); if (btn) btn.disabled = false; return; }
    // Date the new snapshot no earlier than the latest one, so it becomes the displayed balance.
    const snapDate = date > latest.date ? date : latest.date;
    const [snap] = await api('POST', 'investment_snapshots', '', { account_id: acctId, user_id: currentUserId, date: snapDate, balance: round2(base - amount), contributions: 0 });
    try {
      await api('POST', 'budgets', '', { user_id: currentUserId, category: '__ef_wd__', month: JSON.stringify({ a: acctId, d: date, n: note, s: snap ? snap.id : null, k: newKey() }), limit_amount: amount });
    } catch (_) { /* balance already updated; the note is optional */ }
    closeModal();
    showToast(`Withdrew ${fmt(amount)} · balance ${fmt(base - amount)}`, 'success');
    delete _tabLastLoad['portfolio'];
    loadPortfolio(true);
  } catch (e) { if (btn) btn.disabled = false; showToast(e.message, 'error'); }
}

// ─── Close a completed goal ──────────────────────────────────────────────────
// Storage (no schema change):
//   __goal_closed__  month = <goalId>  limit_amount = leftover moved/left
//                    (one row per goal; the unique key stops a double close, like the rollover claim)
//   __goal_close__   month = JSON {g,d,s,u,t,to,n,k}  limit_amount = leftover
//                    g goal id, d close date, s saved at close, u used so far at close, t target,
//                    to = goal|account|income|none, n = destination name
// The goal row itself stays (archived), and its used-so-far entries stay in goal_fulfillments.

let _closedGoals = {};   // goalId → close record
let _closedLoaded = false;

async function loadClosedGoals() {
  try {
    const [claims, details] = await Promise.all([
      api('GET', 'budgets', `user_id=eq.${currentUserId}&category=eq.__goal_closed__&select=id,month,limit_amount,created_at`),
      api('GET', 'budgets', `user_id=eq.${currentUserId}&category=eq.__goal_close__&select=id,month,limit_amount,created_at&order=created_at`),
    ]);
    const map = {};
    claims.forEach(c => { map[c.month] = { goalId: c.month, leftover: parseFloat(c.limit_amount) || 0, date: c.created_at ? new Date(c.created_at).toLocaleDateString('en-CA') : null, to: 'none', n: '' }; });
    details.forEach(r => {
      const m = parseJSONSafe(r.month);
      if (m.g && map[m.g]) map[m.g] = { ...map[m.g], date: m.d || map[m.g].date, saved: m.s, used: m.u, target: m.t, to: m.to || 'none', n: m.n || '' };
    });
    _closedGoals = map;
    _closedLoaded = true;
  } catch (_) { if (!_closedLoaded) _closedGoals = {}; }
  return _closedGoals;
}
function isGoalClosed(id) { return !!_closedGoals[id]; }
function openGoalsOnly(goals) { return (goals || []).filter(g => !isGoalClosed(g.id)); }
function goalIsMet(g) { const gp = goalProgress(g); return gp.target > 0 && gp.progress >= gp.target - 0.004; }

function closedGoalsSectionHtml(goals) {
  const closed = goals.filter(g => isGoalClosed(g.id));
  if (!closed.length) return '';
  let html = `<details class="closed-goals">
    <summary>Completed goals (${closed.length})</summary>`;
  closed.forEach(g => {
    const c = _closedGoals[g.id];
    const gp = goalProgress(g);
    const saved = c.saved != null ? parseFloat(c.saved) : parseFloat(c.leftover || 0);
    const used = c.used != null ? parseFloat(c.used) : gp.fulfilled;
    const target = c.target != null ? parseFloat(c.target) : gp.target;
    const where = c.to === 'goal' ? `Moved to ${escHtml(c.n)}`
      : c.to === 'account' ? `Moved to ${escHtml(c.n)}`
      : c.to === 'income' ? 'Moved back into the budget as income'
      : 'Left out of Helm';
    const entries = goalFulfillments(g).slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    html += `<div class="card closed-goal-card">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
        <div style="font-size:16px;font-weight:700">${escHtml(g.name)}</div>
        <span class="closed-badge">✓ Closed${c.date ? ' · ' + fmtDate(c.date) : ''}</span>
      </div>
      <div style="display:flex;justify-content:space-between;font-size:13px;margin-top:6px">
        <span style="color:var(--green);font-weight:700">${privVal(fmt(saved + used))}</span>
        <span style="color:var(--muted)">of ${privVal(fmt(target))}</span>
      </div>
      <div class="goal-used-row"><span>Saved at close <strong style="color:var(--text)">${privVal(fmt(saved))}</strong></span><span>Used so far <strong style="color:var(--text)">${privVal(fmt(used))}</strong></span></div>
      ${saved > 0.004 ? `<div style="font-size:12px;color:var(--muted)">Leftover ${privVal(fmt(saved))}: ${where}</div>` : ''}
      ${entries.length ? `<div class="fulfill-list"><div class="fulfill-list-title">Used so far</div>${entries.map(e => `<div class="fulfill-item"><div class="fulfill-item-left"><div class="fulfill-item-title">${escHtml(e.label || 'Used')}</div><div class="fulfill-item-sub">${e.date ? fmtDate(e.date) : ''}</div></div><span class="fulfill-item-amt">${privVal(fmt(e.amount))}</span></div>`).join('')}</div>` : ''}
    </div>`;
  });
  html += `</details>`;
  return html;
}

let _closeGoal = null;
async function openCloseGoal(id) {
  try {
    await loadClosedGoals();
    if (isGoalClosed(id)) { showToast('This goal is already closed', 'info'); loadSavings(true); return; }
    const [g] = await api('GET', 'savings_goals', `id=eq.${id}&select=*`);
    if (!g) { showToast('Goal not found', 'error'); return; }
    const fmap = await getGoalFulfillmentMap();
    attachFulfillments([g], fmap);
    if (!goalIsMet(g)) { showToast('This goal is not completed yet', 'info'); return; }
    const gp = goalProgress(g);
    const [allGoals, accounts] = await Promise.all([
      api('GET', 'savings_goals', `user_id=eq.${currentUserId}&select=id,name,current_amount&order=created_at`),
      gp.saved > 0.004 ? api('GET', 'investment_accounts', `user_id=eq.${currentUserId}&select=id,name,institution,account_type&order=created_at`) : Promise.resolve([]),
    ]);
    const others = openGoalsOnly(allGoals).filter(x => x.id !== id);
    _closeGoal = { id, goal: g, gp, others, accounts: accounts.filter(a => a.account_type !== 'Crypto'), busy: false };
    const leftover = gp.saved > 0.004;
    const radio = (val, label, checked) => `<label class="close-opt"><input type="radio" name="cg-dest" value="${val}" ${checked ? 'checked' : ''} onchange="closeGoalDestChanged()">${label}</label>`;
    let opts = '';
    if (leftover) {
      opts = `<div style="font-size:14px;margin-bottom:8px"><strong>${privVal(fmt(gp.saved))}</strong> is still saved in this goal. Where should it go?</div>`;
      if (others.length) {
        opts += radio('goal', 'Another goal', true);
        opts += `<div id="cg-goal-wrap" class="close-sub"><select id="cg-goal">${others.map(x => `<option value="${x.id}">${escHtml(x.name)} · ${privVal(fmt(x.current_amount))}</option>`).join('')}</select></div>`;
      }
      if (_closeGoal.accounts.length) {
        opts += radio('account', 'An Investments account (e.g. savings)', !others.length);
        opts += `<div id="cg-acct-wrap" class="close-sub" style="${others.length ? 'display:none' : ''}"><select id="cg-acct">${_closeGoal.accounts.map(a => `<option value="${a.id}"${/3\.2%/.test(a.name) ? ' selected' : ''}>${escHtml(a.name)}${a.institution ? ' · ' + escHtml(a.institution) : ''}</option>`).join('')}</select></div>`;
      }
      opts += radio('income', 'Back into this budget cycle as extra income', false);
      opts += radio('none', 'Leave it out of Helm — just close the goal', false);
    }
    const s = await loadSettings();
    const ro = s.rollover;
    const roHit = (ro.mode === 'goal' && ro.goal_id === id) || (ro.mode === 'split' && ro.splits[id] > 0);
    document.getElementById('modal-root').innerHTML = `
      <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
        <div class="modal">
          <div class="modal-title">Close ${escHtml(g.name)}?</div>
          <div class="hint-text" style="margin-top:-8px">Saved ${privVal(fmt(gp.saved))} · Used so far ${privVal(fmt(gp.fulfilled))} · Target ${privVal(fmt(gp.target))}. The goal moves to Completed goals with its history. Nothing is deleted.</div>
          ${opts}
          ${roHit ? `<div class="hint-text" style="color:var(--orange)">Your month-end rollover sends leftover budget money to this goal. After closing, rollover switches to "Ask me each month".</div>` : ''}
          <div class="modal-actions">
            <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
            <button class="btn btn-primary" id="cg-confirm" onclick="submitCloseGoal()">Close goal</button>
          </div>
        </div>
      </div>`;
  } catch (e) { showToast(e.message, 'error'); }
}

function closeGoalDestChanged() {
  const v = document.querySelector('input[name="cg-dest"]:checked')?.value;
  const gw = document.getElementById('cg-goal-wrap'), aw = document.getElementById('cg-acct-wrap');
  if (gw) gw.style.display = v === 'goal' ? '' : 'none';
  if (aw) aw.style.display = v === 'account' ? '' : 'none';
}

const _goalClosing = new Set();
async function submitCloseGoal() {
  const c = _closeGoal;
  if (!c || c.busy || _goalClosing.has(c.id)) return;
  const leftover = c.gp.saved > 0.004 ? round2(c.gp.saved) : 0;
  let dest = 'none', destId = null, destName = '';
  if (leftover > 0) {
    dest = document.querySelector('input[name="cg-dest"]:checked')?.value || 'none';
    if (dest === 'goal') {
      destId = document.getElementById('cg-goal')?.value;
      const o = c.others.find(x => x.id === destId);
      if (!o) { showToast('Pick a goal', 'error'); return; }
      destName = o.name;
    } else if (dest === 'account') {
      destId = document.getElementById('cg-acct')?.value;
      const a = c.accounts.find(x => x.id === destId);
      if (!a) { showToast('Pick an account', 'error'); return; }
      destName = a.name;
    }
  }
  c.busy = true;
  _goalClosing.add(c.id);
  const btn = document.getElementById('cg-confirm');
  if (btn) { btn.disabled = true; btn.textContent = 'Closing…'; }
  let claim = null;
  const undo = [];
  try {
    // Claim first: the unique (user, month, category) key means a second tap or device fails here.
    try {
      [claim] = await api('POST', 'budgets', '', { user_id: currentUserId, category: '__goal_closed__', month: c.id, limit_amount: leftover });
    } catch (_) {
      await loadClosedGoals();
      if (isGoalClosed(c.id)) { closeModal(); showToast('This goal is already closed', 'info'); loadSavings(true); return; }
      throw new Error('Could not close the goal — try again');
    }
    // Re-read the saved balance right before moving it.
    const [fresh] = await api('GET', 'savings_goals', `id=eq.${c.id}&select=current_amount`);
    const savedNow = round2(parseFloat(fresh?.current_amount || 0));
    if (Math.abs(savedNow - leftover) > 0.004) throw new Error('The saved balance changed — open Close goal again');

    if (leftover > 0 && dest !== 'none') {
      if (dest === 'goal') {
        await loadClosedGoals();
        if (isGoalClosed(destId)) throw new Error('That goal is closed');
        const [t] = await api('GET', 'savings_goals', `id=eq.${destId}&select=current_amount`);
        if (!t) throw new Error('That goal was not found');
        const before = round2(parseFloat(t.current_amount || 0));
        await api('PATCH', 'savings_goals', `id=eq.${destId}`, { current_amount: round2(before + leftover) });
        undo.push(async () => {
          const [f] = await api('GET', 'savings_goals', `id=eq.${destId}&select=current_amount`);
          if (f) await api('PATCH', 'savings_goals', `id=eq.${destId}`, { current_amount: round2(parseFloat(f.current_amount || 0) - leftover) });
        });
      } else if (dest === 'account') {
        const snaps = await api('GET', 'investment_snapshots', `account_id=eq.${destId}&user_id=eq.${currentUserId}&select=id,date,balance&order=date.desc,created_at.desc,id.desc&limit=1`);
        const latest = snaps[0];
        const today = localToday();
        const snapDate = latest && latest.date > today ? latest.date : today;
        const base = latest ? parseFloat(latest.balance) || 0 : 0;
        const [snap] = await api('POST', 'investment_snapshots', '', { account_id: destId, user_id: currentUserId, date: snapDate, balance: round2(base + leftover), contributions: 0 });
        if (snap) undo.push(() => api('DELETE', 'investment_snapshots', `id=eq.${snap.id}`));
        // Keep the note (snapshots have no note column).
        await api('POST', 'budgets', '', { user_id: currentUserId, category: '__acct_note__', month: JSON.stringify({ a: destId, d: today, n: `From closed goal ${c.goal.name}`, s: snap ? snap.id : null, k: newKey() }), limit_amount: leftover }).catch(() => {});
      } else if (dest === 'income') {
        const [txn] = await api('POST', 'transactions', '', { user_id: currentUserId, type: 'income', amount: leftover, category: 'Income', date: localToday(), description: JSON.stringify({ d: `${c.goal.name} leftover`, pm: 'Debit' }) });
        if (txn) undo.push(() => api('DELETE', 'transactions', `id=eq.${txn.id}`));
      }
    }
    if (leftover > 0) {
      // The leftover left the goal (moved, or left out of Helm), so the archived goal holds no cash.
      await api('PATCH', 'savings_goals', `id=eq.${c.id}`, { current_amount: 0 });
      undo.push(() => api('PATCH', 'savings_goals', `id=eq.${c.id}`, { current_amount: leftover }));
    }
    await api('POST', 'budgets', '', { user_id: currentUserId, category: '__goal_close__', month: JSON.stringify({ g: c.id, d: localToday(), s: leftover, u: round2(c.gp.fulfilled), t: round2(c.gp.target), to: leftover > 0 ? dest : 'none', n: destName, k: newKey() }), limit_amount: leftover }).catch(() => {});

    // Rollover pointing at this goal → warn and switch to "ask".
    let roMsg = '';
    try {
      const s = await loadSettings(true);
      const ro = s.rollover;
      if ((ro.mode === 'goal' && ro.goal_id === c.id) || (ro.mode === 'split' && ro.splits[c.id] > 0)) {
        await saveSettings({ ...s, rollover: { ...ro, mode: 'ask' } });
        roMsg = ' Month-end rollover now asks you each month.';
      }
    } catch (_) {}
    _closeGoal = null;
    closeModal();
    await loadClosedGoals();
    invalidateFinanceTabs();
    delete _tabLastLoad['portfolio'];
    const moved = leftover <= 0 ? '' : dest === 'none' ? ` · ${fmt(leftover)} left out of Helm` : ` · ${fmt(leftover)} moved to ${dest === 'income' ? 'this cycle as income' : destName}`;
    showToast(`${c.goal.name} closed${moved}.${roMsg}`, 'success', { ms: 5000 });
    loadSavings(true);
  } catch (e) {
    for (const u of undo.reverse()) { try { await u(); } catch (_) {} }
    if (claim) await api('DELETE', 'budgets', `id=eq.${claim.id}`).catch(() => {});
    c.busy = false;
    if (btn) { btn.disabled = false; btn.textContent = 'Close goal'; }
    showToast(e.message, 'error');
  } finally {
    _goalClosing.delete(c.id);
  }
}

// ─── Detailed insights (Dashboard → "AI Insights" → Generate) ────────────────
// Rule-based, calculated on this device from data Helm already stores. The AI
// version (Claude, Feb 2026) was replaced by calculated insights on Feb 26, 2026,
// so there is no AI provider or key involved.

const NS_LIMITS = { fun: 200, food: 250, shopping: 250 };
const NS_GROUPS = [
  { id: 'fun', label: 'Fun' },
  { id: 'food', label: 'Food, coffee & delivery' },
  { id: 'shopping', label: 'Shopping' },
  { id: 'health', label: 'Health & pharmacy' },
  { id: 'gas', label: 'Gas & rides' },
  { id: 'transfers', label: 'Transfers & goals' },
  { id: 'other', label: 'Other' },
];

// Group a Normal Spending row by its description. OnlyFans-type charges are logged as "Fun".
function nsGroupOf(t) {
  const d = String(txnDesc(t) || '').toLowerCase();
  if (/\bfun\b|onlyfans/.test(d)) return 'fun';
  if (/ goal$|transfer|zelle|cash app|venmo|western|^mom$|to sara|lebanon/.test(d)) return 'transfers';
  if (/cvs|walgreens|pharmac|medic|doctor|dental|clinic|urgent care|keeps|health/.test(d)) return 'health';
  if (/\bgas\b|shell|exxon|bp\b|chevron|uber|lyft|parking|carwash|car wash|sunoco|marathon|circle k|qt\b/.test(d)) return 'gas';
  // Sal, Chick-fil-A (and spellings like Chic-fil-a) and I Market are food too.
  if (/food|coffee|delivery|takeout|take out|dine|lunch|dinner|breakfast|restaurant|insomnia|krispy|donut|bakery|chipotle|five guys|salty|croissant|baking|bowl|sandwich|pizza|doordash|uber eats|grubhub|starbucks|mcdonald|wendy|taco|cafe|fish|capriottis|smoothie|bagel|wing|\bsal\b|chi(?:ck|c)?-?fil-?a|\bi market\b/.test(d)) return 'food';
  if (/amazon|shopping|target|best buy|sephora|walmart|snowboard|clothes|shoe|nike|mall|store/.test(d)) return 'shopping';
  return 'other';
}

function insightMerchant(t) {
  let d = String(txnDesc(t) || t.category).trim();
  if (/\bfun\b|onlyfans/i.test(d)) return 'Fun';
  d = d.replace(/\s+\d{1,2}[-/]\d{1,2}([-/]\d{2,4})?$/, '').trim();
  return d ? d.charAt(0).toUpperCase() + d.slice(1) : t.category;
}

function cycleLabelShort(ym) { return parseYmd(ym + '-01').toLocaleDateString('en-US', { month: 'short' }); }
function money(n) { return (n < 0 ? '−' : '') + privVal(fmt(Math.abs(n))); }
function moneyS(n) { return (n < 0 ? '−' : '') + privVal(fmtS(Math.abs(n))); }

async function loadInsightsData(month) {
  const cycles = [prevMonth(prevMonth(prevMonth(month))), prevMonth(prevMonth(month)), prevMonth(month), month];
  const from = cycleBounds(cycles[0]).start, to = cycleBounds(month).end;
  const [txns, income, budgets, incomeGoals, goals, fmap, accounts, snaps] = await Promise.all([
    apiAll('transactions', `user_id=eq.${currentUserId}&date=gte.${from}&date=lte.${to}&type=eq.expense&category=neq.__card_payment__&select=id,date,amount,category,description&order=id`),
    apiAll('transactions', `user_id=eq.${currentUserId}&date=gte.${from}&date=lte.${to}&type=eq.income&select=id,date,amount,category,description&order=id`),
    api('GET', 'budgets', `user_id=eq.${currentUserId}&month=in.(${cycles.join(',')})&category=neq.__income_goal__&select=month,category,limit_amount`),
    api('GET', 'budgets', `user_id=eq.${currentUserId}&category=eq.__income_goal__&select=month,limit_amount&order=created_at.desc`),
    api('GET', 'savings_goals', `user_id=eq.${currentUserId}&select=*&order=created_at`),
    getGoalFulfillmentMap(),
    api('GET', 'investment_accounts', `user_id=eq.${currentUserId}&select=id,name,institution,account_type`).catch(() => []),
    apiAll('investment_snapshots', `user_id=eq.${currentUserId}&select=account_id,date,balance,created_at&order=date.asc,created_at.asc,id.asc`).catch(() => []),
    loadSettings().catch(() => null),
    loadBills().catch(() => []),
    loadCashForecast().catch(() => null),
    loadClosedGoals().catch(() => null),
  ]);
  attachFulfillments(goals, fmap);
  return { month, cycles, txns, income, budgets, incomeGoals, goals: openGoalsOnly(goals), accounts, snaps };
}

function cycleStats(data, ym) {
  const { start, end } = cycleBounds(ym);
  const txns = data.txns.filter(t => t.date >= start && t.date <= end);
  const income = data.income.filter(t => t.date >= start && t.date <= end);
  const byCat = {};
  txns.forEach(t => { byCat[t.category] = round2((byCat[t.category] || 0) + parseFloat(t.amount)); });
  const budgetMap = {};
  data.budgets.filter(b => b.month === ym).forEach(b => { budgetMap[b.category] = parseFloat(b.limit_amount); });
  applyCycleBudgetLimits(budgetMap, ym);
  applyEffectivePhoneBillBudget(budgetMap, ym, byCat['Phone Bill'] || 0);
  const ig = data.incomeGoals.find(g => {
    if (!g.month.includes('_')) return false;
    const [s, e] = g.month.split('_');
    return s <= end && e >= start;
  });
  const baseIncome = ig ? parseFloat(ig.limit_amount) : null;
  const extraIncome = round2(income.reduce((s, t) => s + parseFloat(t.amount), 0));
  const totalIncome = baseIncome != null ? round2(baseIncome + extraIncome) : null;
  const totalBudgeted = BUDGET_ITEMS.reduce((s, c) => s + (budgetMap[c] || 0), 0);
  const nsBudget = totalIncome != null ? round2(totalIncome - totalBudgeted) : null;
  const spent = round2(txns.reduce((s, t) => s + parseFloat(t.amount), 0));
  const ns = txns.filter(t => t.category === 'Normal Spending');
  const groups = {};
  NS_GROUPS.forEach(g => { groups[g.id] = { total: 0, count: 0, merchants: {} }; });
  ns.forEach(t => {
    const g = groups[nsGroupOf(t)];
    const a = parseFloat(t.amount);
    g.total = round2(g.total + a); g.count++;
    const m = insightMerchant(t);
    g.merchants[m] = round2((g.merchants[m] || 0) + a);
  });
  const perDiem = income.filter(t => /per\s*diem/i.test(String(txnDesc(t) || '')));
  const otherIncome = income.filter(t => !perDiem.includes(t));
  return { ym, start, end, txns, income, byCat, budgetMap, baseIncome, extraIncome, totalIncome, nsBudget, spent, groups,
    perDiemTotal: round2(perDiem.reduce((s, t) => s + parseFloat(t.amount), 0)), perDiemCount: perDiem.length,
    otherIncome: otherIncome.map(t => ({ name: txnDesc(t) || 'Income', amount: parseFloat(t.amount), date: t.date })) };
}

function cycleTiming(c) {
  const today = localToday();
  const total = Math.round((parseYmd(c.end) - parseYmd(c.start)) / 86400000) + 1;
  if (today < c.start) return { total, elapsed: 0, left: total, state: 'future' };
  if (today > c.end) return { total, elapsed: total, left: 0, state: 'past' };
  const elapsed = Math.round((parseYmd(today) - parseYmd(c.start)) / 86400000) + 1;
  return { total, elapsed, left: total - elapsed + 1, state: 'active' };
}

function insightSection(title, body, open = false) {
  return `<details class="ins-sec"${open ? ' open' : ''}><summary>${escHtml(title)}</summary><div class="ins-body">${body}</div></details>`;
}
function li(text, tone) { return `<div class="ins-line"${tone ? ` style="color:var(--${tone})"` : ''}>${text}</div>`; }
function row(label, value, tone) {
  return `<div class="ins-row"><span>${label}</span><span${tone ? ` style="color:var(--${tone});font-weight:700"` : ''}>${value}</span></div>`;
}

function buildInsightsHtml(data) {
  const cur = cycleStats(data, data.month);
  const prev = cycleStats(data, data.cycles[2]);
  const older = [cycleStats(data, data.cycles[0]), cycleStats(data, data.cycles[1]), prev];
  const tm = cycleTiming(cur);
  const paceShare = tm.state === 'active' ? tm.elapsed / tm.total : tm.state === 'past' ? 1 : 0;
  const recs = [];
  let html = `<div class="ins-head">${escHtml(monthLabel(data.month))} cycle · ${fmtDate(cur.start)} – ${fmtDate(cur.end)}${tm.state === 'active' ? ` · day ${tm.elapsed} of ${tm.total}, ${tm.left} left` : tm.state === 'past' ? ' · cycle ended' : ' · not started'}</div>`;

  // 1. Overview
  let b = '';
  if (cur.totalIncome != null) {
    const left = round2(cur.totalIncome - cur.spent);
    b += row('Income (base + extra)', money(cur.totalIncome));
    b += row('Spent', `${money(cur.spent)} (${Math.round(cur.spent / cur.totalIncome * 100)}%)`);
    b += row('Left of income', money(left), left < 0 ? 'red' : 'green');
    if (tm.state === 'active' && tm.elapsed > 0) {
      const projected = round2(cur.spent / tm.elapsed * tm.total);
      b += row('Pace projects spending', money(projected), projected > cur.totalIncome ? 'red' : null);
    }
  } else b += li('No income set for this cycle.');
  if (cur.nsBudget != null) {
    const nsSpent = cur.byCat['Normal Spending'] || 0;
    const nsLeft = round2(cur.nsBudget - nsSpent);
    b += row('Normal Spending budget', money(cur.nsBudget));
    b += row('Normal Spending spent', `${money(nsSpent)} (${cur.nsBudget > 0 ? Math.round(nsSpent / cur.nsBudget * 100) : 0}%)`);
    b += row('Normal Spending left', money(nsLeft), nsLeft < 0 ? 'red' : 'green');
    if (tm.state === 'active' && tm.left > 0) {
      const perDay = nsLeft / tm.left;
      b += row(`Safe per day (${tm.left} days)`, money(Math.max(0, perDay)), perDay < 0 ? 'red' : 'green');
      if (nsLeft < 0) recs.push(`Normal Spending is ${fmt(Math.abs(nsLeft))} over its ${fmt(cur.nsBudget)} budget with ${tm.left} days left — pause non-essential spending for the rest of the cycle.`);
      else if (paceShare > 0 && nsSpent > cur.nsBudget * paceShare * 1.1) recs.push(`Normal Spending is ahead of pace: ${fmt(nsSpent)} spent vs about ${fmt(cur.nsBudget * paceShare)} expected by now. Keep it under ${fmt(perDay)}/day.`);
    }
  }
  const grocLeft = round2((cur.budgetMap['Groceries'] || 0) - (cur.byCat['Groceries'] || 0));
  if (cur.budgetMap['Groceries']) b += row('Groceries left', money(grocLeft), grocLeft < 0 ? 'red' : null);
  html += insightSection('Cycle overview', b, true);

  // 2. Budget by category
  b = '';
  const cats = [...BUDGET_ITEMS, 'Normal Spending', ...Object.keys(cur.byCat).filter(c => !BUDGET_ITEMS.includes(c) && c !== 'Normal Spending')];
  cats.forEach(cat => {
    const budget = cat === 'Normal Spending' ? cur.nsBudget : cur.budgetMap[cat];
    const spent = cur.byCat[cat] || 0;
    if (!(budget > 0) && !(spent > 0)) return;
    if (!(budget > 0)) { b += row(escHtml(cat), `${money(spent)} · no budget`, 'orange'); return; }
    const pctUsed = Math.round(spent / budget * 100);
    const diff = round2(budget - spent);
    let note = diff >= 0 ? `${money(diff)} left` : `${money(-diff)} over`;
    let tone = diff < 0 ? 'red' : pctUsed >= 90 ? 'orange' : null;
    if (tm.state === 'active' && spent > 0 && paceShare > 0 && paceShare < 1 && ['Normal Spending', 'Groceries'].includes(cat)) {
      const expected = budget * paceShare;
      if (spent > expected * 1.15 && diff >= 0) { note += ' · ahead of pace'; tone = tone || 'orange'; }
    }
    b += `<div class="ins-cat"><div class="ins-row"><span>${escHtml(cat)}</span><span>${money(spent)} of ${money(budget)} · ${pctUsed}%</span></div>
      <div class="progress-bar" style="height:5px"><div class="progress-fill ${diff < 0 ? 'over' : pctUsed >= 90 ? 'warn' : 'safe'}" style="width:${Math.min(100, pctUsed)}%"></div></div>
      <div class="ins-note"${tone ? ` style="color:var(--${tone})"` : ''}>${note}</div></div>`;
    if (diff < 0 && cat !== 'Normal Spending') recs.push(`${cat} is ${fmt(-diff)} over its ${fmt(budget)} budget.`);
  });
  html += insightSection('Budget by category', b || li('No budgets or spending yet.'));

  // 3. Normal Spending breakdown
  b = '';
  NS_GROUPS.forEach(g => {
    const x = cur.groups[g.id];
    if (!x.count) return;
    const limit = NS_LIMITS[g.id];
    const prevTotal = prev.groups[g.id].total;
    let head = `${money(x.total)} · ${x.count} charge${x.count !== 1 ? 's' : ''}`;
    let tone = null;
    if (limit) {
      head += ` · ${Math.round(x.total / limit * 100)}% of ${fmtS(limit)} limit`;
      tone = x.total > limit ? 'red' : x.total >= limit * 0.8 ? 'orange' : 'green';
      if (x.total > limit) recs.push(tm.state === 'past'
        ? `${g.label} was ${fmt(x.total - limit)} over your ${fmtS(limit)} limit (${fmt(x.total)}). Cut ${g.label.toLowerCase()} by ${fmt(x.total - limit)} next cycle to stay under.`
        : `${g.label} is ${fmt(x.total - limit)} over your ${fmtS(limit)} limit (${fmt(x.total)}). Cut ${g.label.toLowerCase()} by ${fmt(x.total - limit)} to get back under.`);
      else if (tm.state === 'active' && tm.left > 0 && limit - x.total < limit * 0.25) recs.push(`${g.label} has ${fmt(limit - x.total)} left under your ${fmtS(limit)} limit for ${tm.left} more days.`);
    }
    const top = Object.entries(x.merchants).sort((a, c) => c[1] - a[1]).slice(0, 3).map(([m, a]) => `${escHtml(m)} ${money(a)}`).join(', ');
    b += `<div class="ins-cat"><div class="ins-row"><span><strong>${escHtml(g.label)}</strong></span><span${tone ? ` style="color:var(--${tone})"` : ''}>${head}</span></div>
      ${top ? `<div class="ins-note">Top: ${top}</div>` : ''}
      <div class="ins-note">Previous cycle: ${money(prevTotal)}${prevTotal > 0 ? ` (${x.total >= prevTotal ? '+' : '−'}${Math.abs(Math.round((x.total - prevTotal) / prevTotal * 100))}%)` : ''}</div></div>`;
  });
  html += insightSection('Normal Spending breakdown', b || li('No Normal Spending this cycle.'));

  // 4. Comparison and unusual charges
  b = '';
  const avg = f => round2(older.reduce((s, c) => s + f(c), 0) / older.length);
  const avgSpent = avg(c => c.spent), avgNs = avg(c => c.byCat['Normal Spending'] || 0);
  const soFar = tm.state === 'active' ? ' so far' : '';
  b += row(`Total spent${soFar}`, `${money(cur.spent)} · prev cycle ${money(prev.spent)} · 3-cycle avg ${money(avgSpent)}`);
  b += row(`Normal Spending${soFar}`, `${money(cur.byCat['Normal Spending'] || 0)} · prev cycle ${money(prev.byCat['Normal Spending'] || 0)} · avg ${money(avgNs)}`);
  if (tm.state === 'active' && tm.elapsed > 0) {
    const projNs = round2((cur.byCat['Normal Spending'] || 0) / tm.elapsed * tm.total);
    b += row('Normal Spending projected for full cycle', `${money(projNs)} · avg ${money(avgNs)}`, projNs > avgNs * 1.1 ? 'orange' : null);
  }
  const catChanges = [];
  new Set([...Object.keys(cur.byCat), ...older.flatMap(c => Object.keys(c.byCat))]).forEach(cat => {
    const a = avg(c => c.byCat[cat] || 0), now = cur.byCat[cat] || 0;
    if (a >= 20 || now >= 20) catChanges.push({ cat, now, a, d: round2(now - a) });
  });
  catChanges.sort((x, y) => Math.abs(y.d) - Math.abs(x.d));
  if (tm.state === 'active' && tm.elapsed < 7) b += `<div class="ins-note">Category-by-category comparison with earlier cycles appears after the first week of the cycle.</div>`;
  else (tm.state === 'active' ? [] : catChanges).concat(tm.state === 'active' ? catChanges : []).slice(0, 5).forEach(x => b += li(`${escHtml(x.cat)}: ${money(x.now)} vs ${money(x.a)} average (${x.d >= 0 ? '+' : '−'}${privVal(fmt(Math.abs(x.d)))})`, tm.state !== 'active' && x.d > 0 && x.a > 0 && x.now > x.a * 1.25 ? 'orange' : null));
  // Unusual: current-cycle charges well above the typical charge for that merchant/category
  const hist = {};
  older.forEach(c => c.txns.forEach(t => { const k = t.category + '|' + insightMerchant(t); (hist[k] = hist[k] || []).push(parseFloat(t.amount)); }));
  const allAmts = older.flatMap(c => c.txns.map(t => parseFloat(t.amount))).sort((a, c) => a - c);
  const median = arr => arr.length ? arr.slice().sort((a, c) => a - c)[Math.floor(arr.length / 2)] : 0;
  const unusual = cur.txns.filter(t => t.category === 'Normal Spending' || t.category === 'Groceries').filter(t => {
    const a = parseFloat(t.amount);
    const h = hist[t.category + '|' + insightMerchant(t)];
    if (h && h.length >= 2) return a >= Math.max(50, median(h) * 2);
    return a >= Math.max(150, median(allAmts) * 4);
  }).sort((a, c) => c.amount - a.amount).slice(0, 5);
  if (unusual.length) {
    b += `<div class="ins-sub">Unusual charges</div>`;
    unusual.forEach(t => b += li(`${fmtDate(t.date)} · ${escHtml(insightMerchant(t))} · ${money(parseFloat(t.amount))} (${escHtml(t.category)})`));
  }
  html += insightSection('Compared with earlier cycles', b);

  // 5. Income
  b = '';
  b += row('Base income (paychecks)', cur.baseIncome != null ? money(cur.baseIncome) : '—');
  b += row('Per diems logged', `${money(cur.perDiemTotal)} · ${cur.perDiemCount}`);
  cur.otherIncome.forEach(i => b += row(`${escHtml(i.name)} · ${fmtDate(i.date)}`, money(i.amount)));
  b += row('Total income', cur.totalIncome != null ? money(cur.totalIncome) : '—');
  b += `<div class="ins-note">Previous cycle: ${prev.perDiemCount} per diems (${money(prev.perDiemTotal)}), total ${prev.totalIncome != null ? money(prev.totalIncome) : '—'}.</div>`;
  html += insightSection('Income', b);

  // 6. Goals
  b = '';
  data.goals.forEach(g => {
    const gp = goalProgress(g);
    const p = gp.target > 0 ? Math.round(gp.progress / gp.target * 100) : 0;
    let pace = '';
    const trip = typeof goalTrip === 'function' ? goalTrip(g) : null;
    const date = trip && trip.on ? trip.date : g.target_date;
    if (date && gp.remaining > 0) {
      const days = daysUntil(date);
      if (days > 0) pace = ` · need ${money(gp.remaining / Math.max(1, days / 7))}/week to hit ${moneyS(gp.target)} by ${fmtDate(date)}`;
      else pace = ` · target date ${fmtDate(date)} passed`;
    } else if (gp.remaining <= 0) pace = ' · goal met';
    b += `<div class="ins-cat"><div class="ins-row"><span><strong>${escHtml(g.name)}</strong></span><span>${money(gp.progress)} of ${money(gp.target)} · ${p}%</span></div>
      <div class="ins-note">Saved ${money(gp.saved)} · Used so far ${money(gp.fulfilled)}${gp.remaining > 0 ? ` · ${money(gp.remaining)} to go` : ''}${pace}</div></div>`;
  });
  html += insightSection('Goals', b || li('No open goals.'));

  // 7. Cards, bills, cash forecast
  b = '';
  const d = _dashData || {};
  [['Capital One', d.coBalance], ['Secure', d.secBalance]].forEach(([card, bal]) => {
    if (bal == null) return;
    const lim = cardLimit(card);
    b += row(`${card} balance`, bal < -0.004 ? `${privVal(fmt(-bal))} credit` : `${money(bal)}${lim ? ` · ${Math.round(bal / lim * 100)}% of ${fmtS(lim)} limit` : ''}`, bal > lim * 0.3 ? 'orange' : null);
  });
  const due = typeof billsDueSoon === 'function' ? billsDueSoon(14) : [];
  if (due.length) {
    b += `<div class="ins-sub">Bills due in the next 14 days</div>`;
    due.forEach(o => b += row(`${escHtml(o.bill.name)} · ${dueLabel(o.ymd)}`, money(o.bill.amount)));
  }
  if (typeof _cashBal !== 'undefined' && typeof buildCashForecast === 'function') {
    const today = localToday(), to = cashWindowEnd();
    const items = cashForecastItems();
    CASH_ACCOUNTS.forEach(a => {
      const bal = _cashBal[a.id];
      if (!bal) return;
      const f = buildCashForecast(a.id, bal.amount, items, today, to, cashPaidCheck, _cashPerDiems, _cashPaid[a.id]);
      b += row(`${escHtml(a.short)} forecast to ${fmtDate(to)}`, `low ${money(f.low)} · safe to pull ${money(f.safe)}`, f.low < 0 ? 'red' : null);
      if (f.low < 0) recs.push(`${a.short} is projected to go ${fmt(Math.abs(f.low))} short by ${fmtDate(f.lowDate)}.`);
    });
  }
  html += insightSection('Cards, bills & cash forecast', b || li('No card, bill or forecast data.'));

  // 8. Investments / emergency fund
  b = '';
  data.accounts.forEach(a => {
    const ss = data.snaps.filter(s => s.account_id === a.id);
    if (!ss.length) return;
    const last = ss[ss.length - 1];
    const isEf = a.id === '3f466f32-0e34-41f2-8a9d-1483175dfd7f' || /3\.2%/.test(a.name);
    const prevSnap = ss.length > 1 ? ss[ss.length - 2] : null;
    const ch = prevSnap ? round2(parseFloat(last.balance) - parseFloat(prevSnap.balance)) : null;
    b += row(`${escHtml(a.name)}${isEf ? ' (emergency fund)' : ''}`, `${money(parseFloat(last.balance))}${ch ? ` · ${ch > 0 ? '+' : '−'}${privVal(fmt(Math.abs(ch)))} since ${fmtDate(prevSnap.date)}` : ''}`);
  });
  html += insightSection('Investments & emergency fund', b || li('No investment balances logged.'));

  // 9. Recommendations
  if (cur.nsBudget != null && tm.state === 'active' && tm.left > 0) {
    const nsLeft = round2(cur.nsBudget - (cur.byCat['Normal Spending'] || 0));
    if (nsLeft >= 0) recs.unshift(`You can spend up to ${fmt(nsLeft / tm.left)}/day of Normal Spending for the remaining ${tm.left} days and stay within budget.`);
  }
  b = recs.length ? recs.map(r => li('• ' + escHtml(r))).join('') : li('Nothing needs attention right now.');
  html += insightSection('Recommendations', b, true);
  return html;
}

let _insightsBusy = false;
async function generateInsights() {
  const el = document.getElementById('insights-content');
  if (!el || _insightsBusy) return;
  _insightsBusy = true;
  const btn = document.getElementById('insights-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Working…'; }
  el.innerHTML = '<div style="font-size:13px;color:var(--muted)">Crunching this cycle and the last three…</div>';
  try {
    const data = await loadInsightsData(_activeMonth);
    el.innerHTML = buildInsightsHtml(data);
  } catch (e) {
    el.innerHTML = `<div style="font-size:13px;color:var(--red)">Couldn't build insights: ${escHtml(e.message)}</div>`;
  } finally {
    _insightsBusy = false;
    if (btn) { btn.disabled = false; btn.textContent = 'Generate'; }
  }
}
