import assert from 'node:assert/strict';
import test from 'node:test';
import { balanceSheet, balances, payslip, stockSummary } from '../site/books.js';
import { splitBooks } from '../site/split.js';
import { fromTallyXml, toTallyXml } from '../site/tally-xml.js';
import { masters, daybook, freight } from './fixtures.mjs';

const { data } = fromTallyXml([masters, daybook, freight]);

test('XML export carries item lines and stock vouchers back', () => {
  const again = fromTallyXml(toTallyXml(data));
  assert.equal(again.skipped.length, 0);
  assert.equal(again.data.vouchers.length, data.vouchers.length);
  const totals = (d) => d.vouchers.filter((v) => v.invoice).map((v) => [v.invoice.taxable, v.invoice.total, v.invoice.lines.length]);
  assert.deepEqual(totals(again.data), totals(data));
  const stock = (d) => stockSummary(d.items, d.vouchers).map((s) => [s.closingQty, s.closingValue]);
  assert.deepEqual(stock(again.data), stock(data));
  const closing = (d) => { const b = balances(d.ledgers, d.vouchers); return d.ledgers.map((l) => `${l.name}:${b.get(l.id).closing}`).sort(); };
  assert.deepEqual(closing(again.data), closing(data));
});

test('split company keeps balances and stock', () => {
  const next = splitBooks({ profile: {}, ...data }, '2026-04-04');
  const all = balanceSheet(data.ledgers, data.vouchers, '', data.items);
  const split = balanceSheet(next.ledgers, next.vouchers, '', next.items);
  assert.ok(Math.abs(split.totalAssets - all.totalAssets) < 20); // opening rate is kept in whole paise
  assert.equal(stockSummary(next.items, next.vouchers)[0].closingQty, stockSummary(data.items, data.vouchers)[0].closingQty);
  assert.equal(next.vouchers.length, 2);
});

test('pay heads add to and cut from salary', () => {
  const slip = payslip({ basic: 1000000 }, 15, 30, [{ type: 'earning', calc: 'percent', value: 10 }, { type: 'deduction', calc: 'flat', value: 200 }]);
  assert.deepEqual([slip.gross, slip.ded, slip.net], [550000, 20000, 530000]);
});
