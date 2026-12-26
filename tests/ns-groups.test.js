// Normal Spending grouping used by the Dashboard AI Insights breakdown.
// Synthetic rows only. Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'app.js'), 'utf8') + '\n' + fs.readFileSync(path.join(root, 'features.js'), 'utf8');

function grab(name) {
  const i = src.indexOf('function ' + name + '(');
  assert.ok(i >= 0, name + ' not found');
  let depth = 0;
  for (let k = src.indexOf('{', i); k < src.length; k++) {
    if (src[k] === '{') depth++;
    else if (src[k] === '}') { depth--; if (!depth) return src.slice(i, k + 1); }
  }
  throw new Error('unbalanced ' + name);
}

const ctx = {};
vm.createContext(ctx);
vm.runInContext([
  grab('txnDesc'),
  grab('round2'),
  src.slice(src.indexOf('const NS_GROUPS'), src.indexOf('function cycleLabelShort')),
  'this.nsGroupOf = nsGroupOf; this.insightMerchant = insightMerchant; this.NS_GROUPS = NS_GROUPS;',
].join('\n'), ctx);

let n = 0;
function row(name, amount, date = '2026-12-10', extra = {}) {
  return { id: 't' + (++n), date, amount, type: 'expense', category: 'Normal Spending', description: JSON.stringify({ d: name, pm: 'Secure', ...extra }) };
}

// A synthetic cycle shaped like the December 2026 targets.
const cycle = [
  ...Array.from({ length: 12 }, (_, i) => row('Fun', 30 + i, '2026-12-06')),
  row('fun', 20.5, '2026-12-15'),
  row('FUN', 10.25, '2026-12-15'),
  row('Fun', 38.24, '2026-12-19'),
  row('Five Guys', 85.99), row('Dine in', 75.35), row('Insomnia', 40.82), row('Insomnia Cookies', 18.36),
  row('Zen Bowl', 52.83), row('Delivery', 38.91), row('DoorDash', 33.95), row('Sunflour Baking Compan', 33.49),
  row("Capriottis Sandwich Shop", 18), row('Chipotle', 17.44), row('Krispy Kreme', 12.87),
  row('Sal', 12.72), row('Salty', 11.65), row('I Market', 8.06), row('Coffee', 6.77), row('Chick-fil-A', 5.07),
  row('Best Buy', 411.34), row('Amazon', 249.72), row('Target', 53.03), row('Sephora', 48.71),
  row('Keeps', 204.99), row('Cvs', 170.37), row('CVS', 12.37), row('Charlotte Emergency Dental', 99),
  row('Mom', 200), row('Lebanon trip goal', 142),
  row('Shell', 31.71), row('Uber', 25.88), row('Gas station', 3.02),
];

function summarize(rows) {
  const groups = {};
  ctx.NS_GROUPS.forEach(g => { groups[g.id] = { total: 0, count: 0, labels: new Set() }; });
  rows.forEach(t => {
    const g = groups[ctx.nsGroupOf(t)];
    g.total = Math.round((g.total + Number(t.amount)) * 100) / 100;
    g.count++;
    g.labels.add(ctx.insightMerchant(t));
  });
  return groups;
}

test('Fun rows are grouped as fun regardless of case, and shown only as Fun', () => {
  for (const name of ['Fun', 'fun', 'FUN', ' Fun ']) {
    const t = row(name, 12.34);
    assert.equal(ctx.nsGroupOf(t), 'fun', name);
    assert.equal(ctx.insightMerchant(t), 'Fun', name);
  }
});

test('Sal, Chick-fil-A spellings and I Market are food, not other', () => {
  for (const name of ['Sal', 'sal', 'Chick-fil-A', 'Chic-fil-a', 'Chicfila', 'I Market']) {
    assert.equal(ctx.nsGroupOf(row(name, 5)), 'food', name);
  }
  // Similar words stay where they were.
  assert.equal(ctx.nsGroupOf(row('Salty', 5)), 'food');
  assert.equal(ctx.nsGroupOf(row('Sale', 5)), 'other');
  assert.equal(ctx.nsGroupOf(row('Salad bowl', 5)), 'food');
});

test('synthetic December-shaped cycle matches the expected group totals', () => {
  const g = summarize(cycle);
  const funTotal = cycle.filter(t => ctx.nsGroupOf(t) === 'fun').reduce((s, t) => s + t.amount, 0);
  assert.equal(g.fun.count, 15);
  assert.equal(g.fun.total, Math.round(funTotal * 100) / 100);
  assert.deepEqual([...g.fun.labels], ['Fun']);
  assert.equal(g.food.count, 16);
  assert.equal(g.food.total, 472.28);
  assert.equal(g.shopping.count, 4);
  assert.equal(g.shopping.total, 762.80);
  assert.equal(g.health.count, 4);
  assert.equal(g.health.total, 486.73);
  assert.equal(g.transfers.count, 2);
  assert.equal(g.transfers.total, 342.00);
  assert.equal(g.gas.count, 3);
  assert.equal(g.gas.total, 60.61);
  assert.equal(g.other.count, 0);
  const total = Object.values(g).reduce((s, x) => s + x.total, 0);
  assert.equal(Math.round(total * 100) / 100, Math.round(cycle.reduce((s, t) => s + t.amount, 0) * 100) / 100);
});

test('bank-feed metadata in the description does not change the group', () => {
  assert.equal(ctx.nsGroupOf(row('Fun', 35.72, '2026-12-15', { src: 'bank', x: 'abc' })), 'fun');
  assert.equal(ctx.nsGroupOf(row('Chick-fil-A', 5.07, '2026-12-15', { src: 'bank', x: 'def' })), 'food');
});
