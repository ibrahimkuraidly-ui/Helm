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

// Paychecks that already landed (sometimes a day or more early) must not be added again.
const paidApi = vm.runInNewContext([
  descLine, ...helpers,
  src.slice(src.indexOf('const CASH_ACCOUNTS'), src.indexOf('function cashWindowEnd')),
  '({ buildCashForecast, CASH_PAYCHECK, cashPaidMarkerDate, cashSyncDay, cashPaycheckInBalance })'
].join('\n'), { console });

test('a paycheck already deposited and in the balance is left out for that Thursday only', () => {
  const { buildCashForecast } = paidApi;
  const paid = { deposit: '2026-12-30', syncedOn: '2026-12-31' };
  const f = buildCashForecast('y12', 0, [], '2026-12-31', '2027-01-14', null, [], paid);
  assert.deepEqual(Array.from(f.events, e => e.ymd), ['2027-01-07', '2027-01-14']);
  // Deposited on the Thursday itself, synced that day.
  const same = buildCashForecast('cap1', 0, [], '2026-12-31', '2026-12-31', null, [], { deposit: '2026-12-31', syncedOn: '2026-12-31' });
  assert.equal(same.events.length, 0);
  // Monday of the pay week is still that week.
  const mon = buildCashForecast('y12', 0, [], '2026-12-31', '2026-12-31', null, [], { deposit: '2026-12-28', syncedOn: '2026-12-29' });
  assert.equal(mon.events.length, 0);
});

test('no marker, an older deposit, or a balance synced before the deposit keeps the paycheck', () => {
  const { buildCashForecast } = paidApi;
  const days = paid => Array.from(buildCashForecast('y12', 0, [], '2026-12-31', '2026-12-31', null, [], paid).events, e => e.ymd);
  assert.deepEqual(days(null), ['2026-12-31']);
  assert.deepEqual(days(undefined), ['2026-12-31']);
  assert.deepEqual(days({ deposit: '2026-12-23', syncedOn: '2026-12-31' }), ['2026-12-31']); // last week's deposit
  assert.deepEqual(days({ deposit: '2026-12-27', syncedOn: '2026-12-31' }), ['2026-12-31']); // before Monday
  assert.deepEqual(days({ deposit: '2026-12-30', syncedOn: '2026-12-29' }), ['2026-12-31']); // balance synced before deposit
  assert.deepEqual(days({ deposit: '2026-12-30', syncedOn: null }), ['2026-12-31']);
});

test('marker and sync-day parsing', () => {
  const { cashPaidMarkerDate, cashSyncDay } = paidApi;
  assert.equal(cashPaidMarkerDate(20261230), '2026-12-30');
  assert.equal(cashPaidMarkerDate('20261230.00'), '2026-12-30');
  assert.equal(cashPaidMarkerDate(20261340), null);
  assert.equal(cashPaidMarkerDate(null), null);
  // 01:00 UTC Jan 1 is still Dec 31 in Eastern time.
  assert.equal(cashSyncDay('2027-01-01T01:00:00+00:00'), '2026-12-31');
  assert.equal(cashSyncDay('2026-12-30T17:00:00+00:00'), '2026-12-30');
});
