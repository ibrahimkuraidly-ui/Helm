// Cash forecast paychecks and previous-week per diems. Synthetic rows only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'features.js'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const descLine = app.split('\n').find(l => l.startsWith('function txnDesc'));
const helpers = src.split('\n').filter(l => /^(function round2|function parseYmd|function ymdOf|function parseJSONSafe)\b/.test(l));
const { buildCashForecast, CASH_PAYCHECK } = vm.runInNewContext([
  descLine, ...helpers,
  src.slice(src.indexOf('const CASH_ACCOUNTS'), src.indexOf('function cashWindowEnd')),
  '({ buildCashForecast, CASH_PAYCHECK })'
].join('\n'), { console });

function perDiem(date, extra = {}) {
  return { date, type: 'income', category: 'Income', amount: 100, description: JSON.stringify({ d: 'Per Diem', pm: 'Debit' }), ...extra };
}

test('each account gets half of the previous Monday–Sunday per diems', () => {
  const rows = [perDiem('2026-12-21'), perDiem('2026-12-22'), perDiem('2026-12-30')];
  for (const acct of ['y12', 'cap1']) {
    const f = buildCashForecast(acct, 0, [], '2026-12-30', '2027-01-14', null, rows);
    assert.deepEqual(Array.from(f.events, e => [e.ymd, e.name, e.amount]), [
      ['2026-12-31', 'Paycheck (+2 per diems)', Math.round((CASH_PAYCHECK + 142) * 100) / 100],
      ['2027-01-07', 'Paycheck (+1 per diem)', Math.round((CASH_PAYCHECK + 71) * 100) / 100],
      ['2027-01-14', 'Paycheck', CASH_PAYCHECK],
    ]);
  }
});

test('week boundaries and unrelated transactions', () => {
  const rows = [
    perDiem('2026-12-27'),
    perDiem('2026-12-28'),
    perDiem('2027-01-03'),
    perDiem('2027-01-04'),
    perDiem('2026-12-29', { type: 'expense' }),
    perDiem('2026-12-29', { category: 'Other' }),
    perDiem('2026-12-29', { description: JSON.stringify({ d: 'Bonus' }) }),
  ];
  const f = buildCashForecast('y12', 0, [], '2027-01-07', '2027-01-07', null, rows);
  assert.equal(f.events[0].name, 'Paycheck (+2 per diems)');
  const base = buildCashForecast('y12', 0, [], '2027-01-07', '2027-01-07');
  assert.equal(base.events[0].amount, CASH_PAYCHECK);
  assert.equal(base.events[0].name, 'Paycheck');
});
