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
  return {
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
    delete _tabLastLoad['markets'];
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
  const month = JSON.stringify({ n: name, d: day, c: cat, p: card, k: existing?._k || newKey() });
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
        <div class="fulfill-item-sub">${paid ? '<span style="color:var(--green)">✓ Paid · counted as fulfilled</span>' : 'Planned'}</div>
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
    ]);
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
