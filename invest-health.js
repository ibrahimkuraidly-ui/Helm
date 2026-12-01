// Helm — side-account tracker, stock quotes, weight storage, live crypto helpers
// Storage (no SQL):
//   __side_cash__  month = 'current'                 limit_amount = cash
//   __side_pos__   month = JSON {s,q,c,t,k}          limit_amount = cost (s=symbol, q=qty, c=cost, t=sell target)
//   __side_ord__   month = JSON {s,side,q,l,k}       limit_amount = limit price
//   __weight__     month = YYYY-MM-DD                limit_amount = lbs
// Stock quote key + watchlist live in localStorage only (never the login token).
// Groq key also stays on-device after a one-time copy out of user_metadata.

const SIDE_SEED = { cash: 650.52, pos: [{ s: 'AMZN', q: 1, c: 254.99, t: 268.74 }], ord: [{ s: 'WMT', side: 'BUY', q: 2, l: 128 }] };
const DEFAULT_WATCHLIST = ['AMZN', 'WMT', 'SPY', 'QQQ'];
const QUOTES_KEY = 'helm-quotes-key';
const QUOTES_SRC = 'helm-quotes-src';
const WATCHLIST_KEY = 'helm-watchlist';
const GROQ_LOCAL = 'helm-groq-key';

let _sideCash = 0;
let _sidePos = [];
let _sideOrd = [];
let _sideLoaded = false;
let _weightLog = []; // [{date, weight, id}]
let _weightMigrated = false;
let _quotesCache = { at: 0, map: {} };
let _accountsCache = [];
let _dayWorkoutsCache = [];
let _cryptoPrices = {};

function workoutTargetDays() {
  const n = parseInt((_settings || {}).workout_days);
  return n >= 2 && n <= 7 ? n : 4;
}
function weightGoalLbs() {
  const n = parseFloat((_settings || {}).weight_goal);
  return n > 0 ? n : null;
}

function getWatchlist() {
  try {
    const raw = JSON.parse(localStorage.getItem(WATCHLIST_KEY) || 'null');
    if (Array.isArray(raw) && raw.length) return raw.map(s => String(s).toUpperCase().replace(/[^A-Z0-9.-]/g, '')).filter(Boolean).slice(0, 16);
  } catch (_) {}
  return DEFAULT_WATCHLIST.slice();
}
function setWatchlist(arr) { localStorage.setItem(WATCHLIST_KEY, JSON.stringify(arr)); }

// ─── Stock quotes (device-only key; Twelve Data or Finnhub, both allow CORS) ─

function quotesConfig() {
  return { key: (localStorage.getItem(QUOTES_KEY) || '').trim(), src: localStorage.getItem(QUOTES_SRC) || 'twelvedata' };
}
function saveQuotesConfig(key, src) {
  if (key) localStorage.setItem(QUOTES_KEY, key.trim()); else localStorage.removeItem(QUOTES_KEY);
  if (src) localStorage.setItem(QUOTES_SRC, src);
}

async function fetchStockQuotes(symbols, force = false) {
  const need = [...new Set((symbols || []).map(s => String(s).toUpperCase()).filter(Boolean))];
  if (!need.length) return {};
  const now = Date.now();
  if (!force && _quotesCache.at && now - _quotesCache.at < 60000) {
    const missing = need.filter(s => _quotesCache.map[s] === undefined);
    if (!missing.length) {
      const out = {};
      need.forEach(s => { if (_quotesCache.map[s]) out[s] = _quotesCache.map[s]; });
      return out;
    }
  }
  const { key, src } = quotesConfig();
  if (!key) return {};
  const map = { ..._quotesCache.map };
  try {
    if (src === 'finnhub') {
      await Promise.all(need.map(async sym => {
        try {
          const d = await fetchJSON(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(sym)}&token=${encodeURIComponent(key)}`);
          if (d && d.c > 0) map[sym] = { price: d.c, changePct: d.dp, prev: d.pc };
        } catch (_) { map[sym] = map[sym] || null; }
      }));
    } else {
      // Twelve Data — free tier is per-symbol; request one at a time
      for (const sym of need) {
        try {
          const d = await fetchJSON(`https://api.twelvedata.com/quote?symbol=${encodeURIComponent(sym)}&apikey=${encodeURIComponent(key)}`);
          const price = parseFloat(d.close || d.price);
          if (d.status === 'error' || !(price > 0)) { map[sym] = map[sym] || null; continue; }
          map[sym] = { price, changePct: parseFloat(d.percent_change), prev: parseFloat(d.previous_close) };
        } catch (_) { map[sym] = map[sym] || null; }
      }
    }
  } catch (_) {}
  _quotesCache = { at: now, map };
  const out = {};
  need.forEach(s => { if (map[s]) out[s] = map[s]; });
  return out;
}

function quoteLine(q) {
  if (!q || !(q.price > 0)) return '';
  const ch = q.changePct;
  const chStr = ch == null || isNaN(ch) ? '' : ` <span style="color:${ch >= 0 ? 'var(--green)' : 'var(--red)'}">${ch >= 0 ? '+' : ''}${ch.toFixed(2)}%</span>`;
  return `$${q.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${chStr}`;
}

function stocksSetupHtml() {
  const { key, src } = quotesConfig();
  if (key) return '';
  return `<div class="card" id="stocks-setup">
    <div class="card-title">Stock quotes</div>
    <div class="hint-text" style="margin-top:0">Markets and your side account can show live AMZN, WMT and index prices. This needs a free API key, stored only on this device — it is never saved to your account or login token.</div>
    <div class="field"><label>Provider</label>
      <select id="quotes-src"><option value="twelvedata" ${src !== 'finnhub' ? 'selected' : ''}>Twelve Data (twelvedata.com)</option><option value="finnhub" ${src === 'finnhub' ? 'selected' : ''}>Finnhub (finnhub.io)</option></select>
    </div>
    <div class="field"><label>API key</label><input type="password" id="quotes-key" placeholder="Paste key" autocomplete="off"></div>
    <button class="btn btn-primary" style="width:100%" onclick="submitQuotesKey()">Save key</button>
  </div>`;
}

async function submitQuotesKey() {
  const key = document.getElementById('quotes-key')?.value.trim();
  const src = document.getElementById('quotes-src')?.value || 'twelvedata';
  if (!key) { showToast('Paste an API key', 'error'); return; }
  saveQuotesConfig(key, src);
  _quotesCache = { at: 0, map: {} };
  showToast('Key saved on this device', 'success');
  const tab = document.querySelector('.tab.active')?.dataset.tab;
  if (tab === 'markets') loadMarkets(true);
  else if (tab === 'portfolio') loadPortfolio(true);
}

function stocksCardHtml(quotes, watch) {
  const list = (watch || getWatchlist());
  let rows = list.map(sym => {
    const q = quotes[sym];
    const line = quoteLine(q);
    return `<div class="list-item">
      <div class="list-item-left"><div class="list-item-title">${escHtml(sym)}</div></div>
      <div class="list-item-right">${line ? `<div style="font-size:15px;font-weight:700;text-align:right">${line}</div>` : '<div style="font-size:12px;color:var(--muted)">—</div>'}</div>
    </div>`;
  }).join('');
  return `<div class="card" id="stocks-card"><div class="card-title">Stocks</div>${rows || '<div class="hint-text">No symbols in your watchlist.</div>'}</div>`;
}

// ─── Live crypto prices ──────────────────────────────────────────────────────

async function fetchCryptoPriceMap(symbols) {
  const want = [...new Set((symbols || []).map(s => String(s).toUpperCase()).filter(Boolean))];
  if (!want.length) return {};
  const priceMap = { ..._cryptoPrices };
  try {
    const tickers = await fetchJSON('https://api.coinpaprika.com/v1/tickers?quotes=USD&limit=2000');
    tickers.forEach(t => { if (t.symbol && !priceMap[t.symbol.toUpperCase()]) priceMap[t.symbol.toUpperCase()] = { price: t.quotes?.USD?.price || 0, change: t.quotes?.USD?.percent_change_24h }; });
    const cgNeeded = (typeof COINGECKO_COINS !== 'undefined' ? COINGECKO_COINS : []).filter(c => want.includes(c.sym) && !priceMap[c.sym]);
    if (cgNeeded.length) {
      try {
        const cgData = await fetchJSON(`https://api.coingecko.com/api/v3/simple/price?ids=${cgNeeded.map(c => c.cgId).join(',')}&vs_currencies=usd&include_24hr_change=true`);
        cgNeeded.forEach(c => {
          if (cgData[c.cgId]?.usd) priceMap[c.sym] = { price: cgData[c.cgId].usd, change: cgData[c.cgId].usd_24h_change };
        });
      } catch (_) {}
    }
  } catch (_) {}
  _cryptoPrices = priceMap;
  return priceMap;
}

function holdingsLiveValue(holdings, priceMap) {
  let total = 0, missing = false, chg = 0, hasChg = false;
  (holdings || []).forEach(h => {
    const qty = parseFloat(h.amount) || 0;
    if (!(qty > 0)) return;
    const q = priceMap[h.coin_symbol.toUpperCase()];
    if (!q || !q.price) { missing = true; return; }
    total += qty * q.price;
    if (q.change != null) { chg += qty * q.price * (1 - 1 / (1 + q.change / 100)); hasChg = true; }
  });
  return { total: round2(total), missing, change: hasChg ? chg : null };
}

async function upsertTodaySnapshot(accountId, balance) {
  const today = localToday();
  const existing = await api('GET', 'investment_snapshots', `account_id=eq.${accountId}&user_id=eq.${currentUserId}&date=eq.${today}&select=id&order=created_at.desc`);
  const bal = round2(balance);
  if (existing[0]) {
    await api('PATCH', 'investment_snapshots', `id=eq.${existing[0].id}`, { balance: bal });
    return existing[0].id;
  }
  const [row] = await api('POST', 'investment_snapshots', '', { account_id: accountId, user_id: currentUserId, date: today, balance: bal, contributions: 0 });
  return row && row.id;
}

// ─── Side account ────────────────────────────────────────────────────────────

function parseSidePos(row) {
  const m = parseJSONSafe(row.month);
  return { id: row.id, s: String(m.s || '').toUpperCase(), q: parseFloat(m.q) || 0, c: parseFloat(m.c) || parseFloat(row.limit_amount) || 0, t: m.t != null && m.t !== '' ? parseFloat(m.t) : null, k: m.k || '' };
}
function parseSideOrd(row) {
  const m = parseJSONSafe(row.month);
  return { id: row.id, s: String(m.s || '').toUpperCase(), side: m.side === 'SELL' ? 'SELL' : 'BUY', q: parseFloat(m.q) || 0, l: parseFloat(m.l) || parseFloat(row.limit_amount) || 0, k: m.k || '' };
}

async function loadSideAccount(force = false) {
  if (_sideLoaded && !force) return;
  const [cashRows, posRows, ordRows] = await Promise.all([
    api('GET', 'budgets', `user_id=eq.${currentUserId}&category=eq.__side_cash__&select=*`),
    api('GET', 'budgets', `user_id=eq.${currentUserId}&category=eq.__side_pos__&select=*&order=created_at`),
    api('GET', 'budgets', `user_id=eq.${currentUserId}&category=eq.__side_ord__&select=*&order=created_at`),
  ]);
  if (!cashRows.length && !posRows.length && !ordRows.length) {
    await seedSideAccount();
    _sideLoaded = true;
    return;
  }
  _sideCash = cashRows[0] ? parseFloat(cashRows[0].limit_amount) || 0 : 0;
  _sideCashId = cashRows[0] ? cashRows[0].id : null;
  _sidePos = posRows.map(parseSidePos);
  _sideOrd = ordRows.map(parseSideOrd);
  _sideLoaded = true;
}
let _sideCashId = null;

async function seedSideAccount() {
  const [cash] = await api('POST', 'budgets', '', { user_id: currentUserId, category: '__side_cash__', month: 'current', limit_amount: SIDE_SEED.cash });
  _sideCashId = cash && cash.id;
  _sideCash = SIDE_SEED.cash;
  _sidePos = [];
  _sideOrd = [];
  for (const p of SIDE_SEED.pos) {
    const [row] = await api('POST', 'budgets', '', { user_id: currentUserId, category: '__side_pos__', month: JSON.stringify({ ...p, k: newKey() }), limit_amount: round2(p.c) });
    if (row) _sidePos.push(parseSidePos(row));
  }
  for (const o of SIDE_SEED.ord) {
    const [row] = await api('POST', 'budgets', '', { user_id: currentUserId, category: '__side_ord__', month: JSON.stringify({ ...o, k: newKey() }), limit_amount: round2(o.l) });
    if (row) _sideOrd.push(parseSideOrd(row));
  }
}

async function saveSideCash(amount) {
  const val = round2(amount);
  if (_sideCashId) await api('PATCH', 'budgets', `id=eq.${_sideCashId}`, { limit_amount: val });
  else {
    const [row] = await api('POST', 'budgets', '', { user_id: currentUserId, category: '__side_cash__', month: 'current', limit_amount: val });
    _sideCashId = row && row.id;
  }
  _sideCash = val;
}

function sideAccountValue(quotes) {
  let equity = _sideCash;
  _sidePos.forEach(p => {
    const px = quotes[p.s]?.price;
    equity += (px > 0 ? px : p.c) * p.q;
  });
  return round2(equity);
}

function sideGoalFor(total) { return total >= 1000 ? 2000 : 1000; }

function normalizeAcctName(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
function scoreTradingAccount(a) {
  const n = normalizeAcctName(a.name);
  if (!n) return 0;
  let score = 0;
  if (/\b(experiment|expirement|experment|experimint|experimen)\b/.test(n)) score += 10;
  if (/\btrad/.test(n)) score += 5;
  if (/experiment trading|expirement trading/.test(n)) score += 8;
  return score;
}
// Prefer a saved link, otherwise a name like "Experiment Trading" / "Expirement Trading".
function findTradingAccount(accounts) {
  const id = (_settings || {}).side_account_id;
  if (id) {
    const hit = (accounts || []).find(a => a.id === id);
    if (hit) return hit;
  }
  let best = null, bestScore = 0;
  (accounts || []).forEach(a => {
    const sc = scoreTradingAccount(a);
    if (sc > bestScore) { best = a; bestScore = sc; }
  });
  return bestScore >= 10 ? best : null;
}
async function rememberTradingAccountLink(account) {
  if (!account || ((_settings || {}).side_account_id === account.id)) return;
  try {
    await loadSettings();
    if ((_settings || {}).side_account_id === account.id) return;
    await saveSettings({ ..._settings, side_account_id: account.id });
  } catch (_) {}
}
function sideValueMode() {
  const m = (_settings || {}).side_value;
  return m === 'tracked' || m === 'logged' ? m : null;
}
function valuesClose(a, b) {
  if (a == null || b == null || isNaN(a) || isNaN(b)) return false;
  return Math.abs(round2(a) - round2(b)) <= 1;
}
// Logged (what he typed) stays the Net Worth figure until he accepts tracked,
// or the two already agree within $1.
function tradingDisplayValue(logged, tracked, mode) {
  if (mode === 'tracked') return tracked;
  if (mode === 'logged' && logged != null) return logged;
  if (logged == null) return tracked;
  if (valuesClose(logged, tracked)) return tracked;
  return logged;
}
function shouldUpsertTracked(logged, tracked, mode) {
  if (tracked == null || isNaN(tracked)) return false;
  if (mode === 'logged') return false;
  if (mode === 'tracked') return true;
  if (logged == null) return true;
  return valuesClose(logged, tracked);
}
function needsReconcile(logged, tracked, mode) {
  if (mode === 'tracked' || mode === 'logged') return false;
  if (logged == null || tracked == null) return false;
  return !valuesClose(logged, tracked);
}
async function setSideValueMode(mode) {
  try {
    await loadSettings();
    await saveSettings({ ..._settings, side_value: mode || null });
  } catch (e) { showToast(e.message, 'error'); return; }
  loadPortfolio(true);
}
async function submitSideLink() {
  const id = document.getElementById('side-link-acct')?.value;
  if (!id) { showToast('Pick the Experiment Trading account', 'error'); return; }
  try {
    await loadSettings();
    await saveSettings({ ..._settings, side_account_id: id, side_value: null });
    showToast('Trading account linked', 'success');
    loadPortfolio(true);
  } catch (e) { showToast(e.message, 'error'); }
}
function sideLinkCardHtml(accounts) {
  const opts = (accounts || []).map(a =>
    `<option value="${a.id}">${escHtml(a.name)}${a.account_type ? ' · ' + escHtml(a.account_type) : ''}</option>`
  ).join('');
  return `<div class="card" id="side-link-card">
    <div class="card-title">Link Experiment Trading</div>
    <div class="hint-text" style="margin-top:0">Cash, positions and open orders should live on the account you already typed a balance for, so one total counts in Net Worth. I couldn't match it automatically — pick it here. Nothing is added to Net Worth twice.</div>
    ${opts ? `<div class="field"><label>Account</label><select id="side-link-acct">${opts}</select></div>
      <button class="btn btn-primary" style="width:100%" onclick="submitSideLink()">Use this account</button>`
      : '<div class="hint-text">Add an investment account (for example, Experiment Trading) and log its balance, then come back to attach your positions.</div>'}
  </div>`;
}

function sideAccountBodyHtml(quotes) {
  const total = sideAccountValue(quotes);
  const goal = sideGoalFor(total);
  const pctDone = Math.min(100, Math.round((total / goal) * 100));
  const posRows = _sidePos.map(p => {
    const live = quotes[p.s]?.price;
    const px = live > 0 ? live : p.c;
    const val = px * p.q;
    const pnl = (px - p.c) * p.q;
    const pnlPct = p.c ? ((px - p.c) / p.c) * 100 : 0;
    const toT = p.t ? ((px / p.t) * 100) : null;
    const need = p.t ? p.t - px : null;
    return `<div class="list-item" style="align-items:flex-start">
      <div class="list-item-left">
        <div class="list-item-title">${escHtml(p.s)} · ${_privacyMode ? '••••' : p.q + ' sh'} @ ${privVal(fmt(p.c))}</div>
        <div class="list-item-sub">${live ? 'Live ' + privVal('$' + px.toFixed(2)) : 'No live price, using cost'}
          ${p.t ? ` · Sell ${privVal(fmt(p.t))}${need != null ? (need <= 0 ? ' · at target' : ' · ' + privVal(fmt(need)) + ' to go') : ''}` : ''}</div>
        ${p.t ? `<div class="progress-bar" style="margin-top:6px;max-width:180px"><div class="progress-fill ${toT >= 100 ? 'safe' : 'warn'}" style="width:${Math.min(100, Math.max(0, toT))}%"></div></div>` : ''}
      </div>
      <div style="text-align:right;flex-shrink:0">
        <div style="font-weight:700">${privVal(fmt(val))}</div>
        <div style="font-size:11px;color:${pnl >= 0 ? 'var(--green)' : 'var(--red)'}">${pnl >= 0 ? '+' : ''}${privVal(fmt(pnl))} (${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(1)}%)</div>
        <div style="display:flex;gap:4px;justify-content:flex-end;margin-top:4px">
          ${p.t ? `<button class="btn btn-sm btn-primary wk-tap" onclick="markSideSold('${p.id}')">Sold</button>` : ''}
          <button class="btn btn-sm btn-secondary wk-tap" onclick="openSidePosModal('${p.id}')">✎</button>
          <button class="btn btn-sm btn-danger wk-tap" onclick="deleteSidePos('${p.id}')">✕</button>
        </div>
      </div>
    </div>`;
  }).join('');
  const ordRows = _sideOrd.map(o => `<div class="list-item">
    <div class="list-item-left">
      <div class="list-item-title">${o.side} ${_privacyMode ? '••••' : o.q} ${escHtml(o.s)}</div>
      <div class="list-item-sub">Limit ${privVal(fmt(o.l))} · ${privVal(fmt(o.q * o.l))} total</div>
    </div>
    <div style="display:flex;gap:4px;flex-shrink:0">
      <button class="btn btn-sm btn-primary wk-tap" onclick="markSideFilled('${o.id}')">Filled</button>
      <button class="btn btn-sm btn-secondary wk-tap" onclick="openSideOrdModal('${o.id}')">✎</button>
      <button class="btn btn-sm btn-danger wk-tap" onclick="deleteSideOrd('${o.id}')">✕</button>
    </div>
  </div>`).join('');
  return `<div style="display:flex;justify-content:space-between;align-items:baseline;margin:8px 0 4px">
      <span style="font-size:13px;color:var(--muted)">Toward ${privVal(fmtS(goal))}</span>
      <button class="btn btn-sm btn-secondary" onclick="openSideEditor()">Edit cash</button>
    </div>
    <div class="progress-bar"><div class="progress-fill ${pctDone >= 100 ? 'safe' : pctDone >= 70 ? 'warn' : 'safe'}" style="width:${pctDone}%"></div></div>
    <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--muted);margin-top:4px">
      <span>Cash ${privVal(fmt(_sideCash))}</span>
      <span>${pctDone}% to ${goal === 2000 ? '$2,000' : '$1,000'}</span>
    </div>
    ${posRows ? `<div class="fulfill-list-title" style="margin-top:12px">Positions</div>${posRows}` : '<div class="hint-text">No positions.</div>'}
    ${ordRows ? `<div class="fulfill-list-title" style="margin-top:10px">Open orders</div>${ordRows}` : ''}
    <div style="display:flex;gap:8px;margin-top:10px">
      <button class="btn btn-sm btn-secondary" style="flex:1" onclick="openSidePosModal()">+ Position</button>
      <button class="btn btn-sm btn-secondary" style="flex:1" onclick="openSideOrdModal()">+ Order</button>
    </div>`;
}

function tradingReconcileHtml(logged, tracked) {
  return `<div class="trip-box" id="side-reconcile" style="margin:10px 0">
    <div style="font-size:13px;font-weight:600;margin-bottom:6px">Two totals on this account</div>
    <div class="hint-text" style="margin-top:0">Your last logged balance is ${privVal(fmt(logged))}. Cash + positions currently add up to ${privVal(fmt(tracked))}. Net Worth is using your logged number until you pick one.</div>
    <div style="display:flex;gap:8px;margin-top:8px">
      <button class="btn btn-primary wk-tap" style="flex:1" onclick="setSideValueMode('tracked')">Use tracked total</button>
      <button class="btn btn-secondary wk-tap" style="flex:1" onclick="setSideValueMode('logged')">Keep my logged balance</button>
    </div>
  </div>`;
}

function tradingAccountCardHtml(account, quotes, opts) {
  opts = opts || {};
  const logged = opts.logged;
  const tracked = opts.tracked != null ? opts.tracked : sideAccountValue(quotes);
  const mode = opts.mode != null ? opts.mode : sideValueMode();
  const display = opts.display != null ? opts.display : tradingDisplayValue(logged, tracked, mode);
  const lastDate = opts.lastDate || '';
  const priced = !!opts.priced;
  const reconcile = needsReconcile(logged, tracked, mode) ? tradingReconcileHtml(logged, tracked) : '';
  const usingTracked = mode === 'tracked' || (mode == null && (logged == null || valuesClose(logged, tracked)));
  const sub = usingTracked
    ? 'Cash + positions · counts in Net Worth'
    : (mode === 'logged' ? 'Using your logged balance in Net Worth' : 'Counts in Net Worth as your logged balance');
  const source = usingTracked
    ? (priced ? 'Live value' : 'Cash + positions (cost when a price is missing)')
    : (lastDate ? 'Logged ' + lastDate : 'Logged balance');
  return `<div class="card" id="side-acct-card" data-account-id="${account.id}">
    <div style="display:flex;justify-content:space-between;align-items:flex-start">
      <div>
        <div style="font-size:16px;font-weight:700">${escHtml(account.name)}</div>
        <div style="font-size:12px;color:var(--muted);margin-top:2px">${account.institution ? escHtml(account.institution) + ' · ' : ''}${escHtml(account.account_type || 'Brokerage')}</div>
        <div style="font-size:11px;color:var(--muted);margin-top:2px">${sub}</div>
      </div>
      <div style="text-align:right">
        <div style="font-size:22px;font-weight:800;color:var(--green)">${display != null ? privVal(fmt(display)) : '—'}</div>
        <div style="font-size:11px;color:var(--muted);margin-top:2px">${source}</div>
        <div style="display:flex;gap:6px;margin-top:6px;justify-content:flex-end">
          <button class="btn btn-sm btn-primary" onclick="openLogBalance('${account.id}')">Log Balance</button>
          <button class="btn btn-sm btn-danger" onclick="deleteAccount('${account.id}')">✕</button>
        </div>
      </div>
    </div>
    ${reconcile}
    <div class="hint-text">Staked SOL stays on your crypto account, not here.</div>
    ${sideAccountBodyHtml(quotes)}
  </div>`;
}

function openSideEditor() {
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">Trading account cash</div>
        <div class="field"><label>Cash</label><input type="number" id="side-cash" step="0.01" min="0" inputmode="decimal" value="${_sideCash}"></div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" onclick="submitSideCash()">Save</button>
        </div>
      </div>
    </div>`;
}
async function submitSideCash() {
  const v = parseFloat(document.getElementById('side-cash').value);
  if (isNaN(v) || v < 0) { showToast('Enter a cash amount', 'error'); return; }
  try { await saveSideCash(v); closeModal(); showToast('Cash updated', 'success'); loadPortfolio(true); }
  catch (e) { showToast(e.message, 'error'); }
}

function openSidePosModal(id) {
  const p = id ? _sidePos.find(x => x.id === id) : null;
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">${p ? 'Edit position' : 'Add position'}</div>
        <div class="field"><label>Symbol</label><input type="text" id="sp-s" maxlength="12" value="${p ? escHtml(p.s) : ''}" placeholder="AMZN" style="text-transform:uppercase"></div>
        <div style="display:flex;gap:8px">
          <div class="field" style="flex:1"><label>Shares</label><input type="number" id="sp-q" min="0" step="any" inputmode="decimal" value="${p ? p.q : ''}"></div>
          <div class="field" style="flex:1"><label>Cost / share</label><input type="number" id="sp-c" min="0" step="0.01" inputmode="decimal" value="${p ? p.c : ''}"></div>
        </div>
        <div class="field"><label>Sell target (optional)</label><input type="number" id="sp-t" min="0" step="0.01" inputmode="decimal" value="${p && p.t ? p.t : ''}" placeholder="e.g. 268.74"></div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" onclick="submitSidePos(${p ? `'${p.id}'` : ''})">${p ? 'Save' : 'Add'}</button>
        </div>
      </div>
    </div>`;
}
async function submitSidePos(id) {
  const s = document.getElementById('sp-s').value.trim().toUpperCase();
  const q = parseFloat(document.getElementById('sp-q').value);
  const c = parseFloat(document.getElementById('sp-c').value);
  const tRaw = document.getElementById('sp-t').value;
  const t = tRaw === '' ? null : parseFloat(tRaw);
  if (!s || !(q > 0) || !(c > 0)) { showToast('Enter symbol, shares and cost', 'error'); return; }
  if (t != null && !(t > 0)) { showToast('Sell target must be a positive number', 'error'); return; }
  const existing = id ? _sidePos.find(x => x.id === id) : null;
  const month = JSON.stringify({ s, q, c: round2(c), t: t != null ? round2(t) : null, k: existing?.k || newKey() });
  try {
    if (id) await api('PATCH', 'budgets', `id=eq.${id}`, { month, limit_amount: round2(c) });
    else await api('POST', 'budgets', '', { user_id: currentUserId, category: '__side_pos__', month, limit_amount: round2(c) });
    closeModal(); showToast(id ? 'Position updated' : 'Position added', 'success');
    _sideLoaded = false; loadPortfolio(true);
  } catch (e) { showToast(e.message, 'error'); }
}
async function deleteSidePos(id) {
  if (!await showConfirm('Remove this position?')) return;
  try { await api('DELETE', 'budgets', `id=eq.${id}`); _sideLoaded = false; loadPortfolio(true); }
  catch (e) { showToast(e.message, 'error'); }
}

function openSideOrdModal(id) {
  const o = id ? _sideOrd.find(x => x.id === id) : null;
  document.getElementById('modal-root').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal">
        <div class="modal-title">${o ? 'Edit order' : 'Add order'}</div>
        <div class="field"><label>Side</label><select id="so-side"><option ${!o || o.side==='BUY'?'selected':''}>BUY</option><option ${o && o.side==='SELL'?'selected':''}>SELL</option></select></div>
        <div class="field"><label>Symbol</label><input type="text" id="so-s" maxlength="12" value="${o ? escHtml(o.s) : ''}" placeholder="WMT" style="text-transform:uppercase"></div>
        <div style="display:flex;gap:8px">
          <div class="field" style="flex:1"><label>Shares</label><input type="number" id="so-q" min="0" step="any" inputmode="decimal" value="${o ? o.q : ''}"></div>
          <div class="field" style="flex:1"><label>Limit price</label><input type="number" id="so-l" min="0" step="0.01" inputmode="decimal" value="${o ? o.l : ''}"></div>
        </div>
        <div class="modal-actions">
          <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button class="btn btn-primary" onclick="submitSideOrd(${o ? `'${o.id}'` : ''})">${o ? 'Save' : 'Add'}</button>
        </div>
      </div>
    </div>`;
}
async function submitSideOrd(id) {
  const s = document.getElementById('so-s').value.trim().toUpperCase();
  const side = document.getElementById('so-side').value;
  const q = parseFloat(document.getElementById('so-q').value);
  const l = parseFloat(document.getElementById('so-l').value);
  if (!s || !(q > 0) || !(l > 0)) { showToast('Enter symbol, shares and limit', 'error'); return; }
  const existing = id ? _sideOrd.find(x => x.id === id) : null;
  const month = JSON.stringify({ s, side, q, l: round2(l), k: existing?.k || newKey() });
  try {
    if (id) await api('PATCH', 'budgets', `id=eq.${id}`, { month, limit_amount: round2(l) });
    else await api('POST', 'budgets', '', { user_id: currentUserId, category: '__side_ord__', month, limit_amount: round2(l) });
    closeModal(); showToast(id ? 'Order updated' : 'Order added', 'success');
    _sideLoaded = false; loadPortfolio(true);
  } catch (e) { showToast(e.message, 'error'); }
}
async function deleteSideOrd(id) {
  if (!await showConfirm('Cancel this order?')) return;
  try { await api('DELETE', 'budgets', `id=eq.${id}`); _sideLoaded = false; loadPortfolio(true); }
  catch (e) { showToast(e.message, 'error'); }
}

async function maybeResetSideModeAfterTrade() {
  if (sideValueMode() !== 'logged') return;
  try {
    await loadSettings();
    await saveSettings({ ..._settings, side_value: null });
  } catch (_) {}
}

async function markSideFilled(id) {
  const o = _sideOrd.find(x => x.id === id);
  if (!o) return;
  const cost = round2(o.q * o.l);
  if (o.side === 'BUY' && cost > _sideCash + 0.001) {
    if (!await showConfirm(`This buy is ${fmt(cost)} but cash is only ${fmt(_sideCash)}. Mark it filled anyway?`, 'Fill')) return;
  } else if (!await showConfirm(`Mark ${o.side} ${o.q} ${o.s} at ${fmt(o.l)} filled?`, 'Filled')) return;
  try {
    if (o.side === 'BUY') {
      await saveSideCash(round2(_sideCash - cost));
      const existing = _sidePos.find(p => p.s === o.s);
      if (existing) {
        const nq = existing.q + o.q;
        const nc = round2(((existing.c * existing.q) + cost) / nq);
        const month = JSON.stringify({ s: existing.s, q: nq, c: nc, t: existing.t, k: existing.k || newKey() });
        await api('PATCH', 'budgets', `id=eq.${existing.id}`, { month, limit_amount: nc });
      } else {
        await api('POST', 'budgets', '', { user_id: currentUserId, category: '__side_pos__', month: JSON.stringify({ s: o.s, q: o.q, c: round2(o.l), t: null, k: newKey() }), limit_amount: round2(o.l) });
      }
    } else {
      const existing = _sidePos.find(p => p.s === o.s);
      await saveSideCash(round2(_sideCash + cost));
      if (existing) {
        const nq = existing.q - o.q;
        if (nq <= 0.0000001) await api('DELETE', 'budgets', `id=eq.${existing.id}`);
        else {
          const month = JSON.stringify({ s: existing.s, q: nq, c: existing.c, t: existing.t, k: existing.k || newKey() });
          await api('PATCH', 'budgets', `id=eq.${existing.id}`, { month, limit_amount: existing.c });
        }
      }
    }
    await api('DELETE', 'budgets', `id=eq.${o.id}`);
    showToast(`${o.side} ${o.s} marked filled`, 'success');
    _sideLoaded = false;
    await maybeResetSideModeAfterTrade();
    loadPortfolio(true);
  } catch (e) { showToast(e.message, 'error'); }
}

async function markSideSold(id) {
  const p = _sidePos.find(x => x.id === id);
  if (!p || !p.t) return;
  if (!await showConfirm(`Mark ${p.q} ${p.s} sold at ${fmt(p.t)}?`, 'Sold')) return;
  try {
    await saveSideCash(round2(_sideCash + p.q * p.t));
    await api('DELETE', 'budgets', `id=eq.${p.id}`);
    showToast(`${p.s} marked sold`, 'success');
    _sideLoaded = false;
    await maybeResetSideModeAfterTrade();
    loadPortfolio(true);
  } catch (e) { showToast(e.message, 'error'); }
}

async function sideAccountPromptContext() {
  try { await loadSideAccount(); } catch (_) { return ''; }
  const quotes = await fetchStockQuotes([..._sidePos.map(p => p.s), ..._sideOrd.map(o => o.s), ...getWatchlist()]).catch(() => ({}));
  const total = sideAccountValue(quotes);
  const lines = [
    `Trading side account (Crypto.com / Foris stocks; staked SOL is separate and should be ignored):`,
    `  Cash: ${fmt(_sideCash)}`,
    `  Equity (cash + positions): ${fmt(total)}`,
    `  Goal: reach $1,000, then $2,000.`,
    `  Rules: 3–5% profit targets. Position size about one third of the account ($100–150 for penny stocks). NEVER suggest a stop-loss — if a name drops he waits until it gets back to at least what he paid.`,
  ];
  _sidePos.forEach(p => {
    const live = quotes[p.s]?.price;
    lines.push(`  Position: ${p.q} ${p.s} @ ${fmt(p.c)} cost${p.t ? `, sell limit ${fmt(p.t)}` : ''}${live ? `, last ${fmt(live)}` : ''}`);
  });
  _sideOrd.forEach(o => lines.push(`  Open order: ${o.side} ${o.q} ${o.s} @ ${fmt(o.l)}`));
  return lines.join('\n');
}

// ─── Weight log (off the login token) ────────────────────────────────────────

async function migrateAndLoadWeight() {
  if (_weightMigrated && _weightLog.length) return _weightLog;
  const tableRows = await api('GET', 'budgets', `user_id=eq.${currentUserId}&category=eq.__weight__&select=*&order=month`).catch(() => []);
  const byDate = {};
  tableRows.forEach(r => { byDate[r.month] = { date: r.month, weight: parseFloat(r.limit_amount), id: r.id }; });

  let cloud = [], local = [];
  try {
    const { data: { user } } = await sb.auth.getUser();
    cloud = Array.isArray(user?.user_metadata?.weight_log) ? user.user_metadata.weight_log : [];
  } catch (_) {}
  try { local = JSON.parse(localStorage.getItem('helm-weight-log') || '[]'); } catch (_) {}

  const incoming = {};
  cloud.forEach(l => { if (l && l.date && l.weight) incoming[l.date] = { date: l.date, weight: parseFloat(l.weight) }; });
  local.forEach(l => { if (l && l.date && l.weight) incoming[l.date] = { date: l.date, weight: parseFloat(l.weight) }; }); // local wins on conflict, same as before

  const toWrite = Object.values(incoming).filter(l => /^\d{4}-\d{2}-\d{2}$/.test(l.date) && !byDate[l.date]);
  for (const l of toWrite) {
    try {
      const [row] = await api('POST', 'budgets', '', { user_id: currentUserId, category: '__weight__', month: l.date, limit_amount: round2(l.weight) });
      if (row) byDate[l.date] = { date: l.date, weight: parseFloat(row.limit_amount), id: row.id };
    } catch (_) {
      // unique conflict or network — re-read later
    }
  }

  if (toWrite.length) {
    const fresh = await api('GET', 'budgets', `user_id=eq.${currentUserId}&category=eq.__weight__&select=*&order=month`).catch(() => []);
    fresh.forEach(r => { byDate[r.month] = { date: r.month, weight: parseFloat(r.limit_amount), id: r.id }; });
  }

  const missing = Object.keys(incoming).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && !byDate[d]);
  if (!missing.length && (cloud.length || Object.keys(incoming).length >= 0)) {
    // Verified: every legacy date is in the table (or there was nothing to copy). Clear the token copy.
    if (cloud.length) {
      try { await sb.auth.updateUser({ data: { weight_log: null } }); } catch (_) {}
    }
  }
  _weightLog = Object.values(byDate).sort((a, b) => a.date.localeCompare(b.date));
  localStorage.setItem('helm-weight-log', JSON.stringify(_weightLog.map(l => ({ date: l.date, weight: l.weight }))));
  _weightMigrated = true;
  return _weightLog;
}

function currentWeightLbs() {
  return _weightLog.length ? _weightLog[_weightLog.length - 1].weight : null;
}

async function upsertWeight(date, weight) {
  const existing = _weightLog.find(l => l.date === date);
  if (existing) {
    await api('PATCH', 'budgets', `id=eq.${existing.id}`, { limit_amount: round2(weight) });
    existing.weight = round2(weight);
  } else {
    const [row] = await api('POST', 'budgets', '', { user_id: currentUserId, category: '__weight__', month: date, limit_amount: round2(weight) });
    _weightLog.push({ date, weight: round2(weight), id: row && row.id });
    _weightLog.sort((a, b) => a.date.localeCompare(b.date));
  }
  localStorage.setItem('helm-weight-log', JSON.stringify(_weightLog.map(l => ({ date: l.date, weight: l.weight }))));
}

async function deleteWeightDay(date) {
  const existing = _weightLog.find(l => l.date === date);
  if (!existing) return;
  if (!await showConfirm(`Delete the ${fmtDate(date)} weight entry?`)) return;
  try {
    await api('DELETE', 'budgets', `id=eq.${existing.id}`);
    _weightLog = _weightLog.filter(l => l.date !== date);
    localStorage.setItem('helm-weight-log', JSON.stringify(_weightLog.map(l => ({ date: l.date, weight: l.weight }))));
    showToast('Deleted', 'success');
    loadWorkout(true);
  } catch (e) { showToast(e.message, 'error'); }
}

function drawWeightChart(canvas, logs) {
  if (!canvas || !logs.length) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  const ys = logs.map(l => l.weight);
  const min = Math.min(...ys) - 1, max = Math.max(...ys) + 1;
  const span = max - min || 1;
  ctx.strokeStyle = 'rgba(148,163,184,0.35)';
  ctx.lineWidth = 1;
  const goal = weightGoalLbs();
  if (goal && goal >= min && goal <= max) {
    const gy = h - 8 - ((goal - min) / span) * (h - 16);
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(8, gy); ctx.lineTo(w - 8, gy); ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  logs.forEach((l, i) => {
    const x = 8 + (i / Math.max(1, logs.length - 1)) * (w - 16);
    const y = h - 8 - ((l.weight - min) / span) * (h - 16);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  });
  ctx.stroke();
  ctx.fillStyle = '#38bdf8';
  logs.forEach((l, i) => {
    const x = 8 + (i / Math.max(1, logs.length - 1)) * (w - 16);
    const y = h - 8 - ((l.weight - min) / span) * (h - 16);
    ctx.beginPath(); ctx.arc(x, y, 2.5, 0, Math.PI * 2); ctx.fill();
  });
}

// ─── Groq key: copy off the login token, keep on this device ─────────────────

async function resolveGroqKey() {
  let key = localStorage.getItem(GROQ_LOCAL);
  if (key) return key;
  try {
    const { data: { user } } = await sb.auth.getUser();
    const cloud = user?.user_metadata?.groq_key;
    if (cloud) {
      localStorage.setItem(GROQ_LOCAL, cloud);
      try { await sb.auth.updateUser({ data: { groq_key: null } }); } catch (_) {}
      return cloud;
    }
  } catch (_) {}
  return null;
}

function clearGroqKeyLocalAndCloud() {
  localStorage.removeItem(GROQ_LOCAL);
  localStorage.removeItem('helm-picks-v1');
  sb.auth.updateUser({ data: { groq_key: null } }).catch(() => {});
}
