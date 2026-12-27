import assert from 'node:assert/strict';
import test from 'node:test';
import { computeInvoice, gstSummary } from '../site/books.js';
import { dailyBalances, cmp08, compare, consolidate, gstr9, jobWork, yearBack } from '../site/more-logic.js';
import { jpegPdf } from '../site/pdf.js';

const line = { qty: 1, rate: 10000, disc: 0, gst: 18, cessRate: 12 };
const bill = (kind, extra = {}, reverse = false) => ({ type: 'x', date: '2026-05-01', entries: [], invoice: { kind, party: { gstin: '' }, reverse, ...computeInvoice([line], false, reverse), ...extra } });

test('cess and reverse charge', () => {
  assert.equal(computeInvoice([line]).total, 13000);
  assert.equal(computeInvoice([line], false, true).total, 10000);
  const g = gstSummary([bill('purchase', {}, true)]);
  assert.deepEqual([g.netPayable, g.netCess, g.rcm.cgst], [0, 0, 900]);
});

test('GSTR-9 and composition working', () => {
  const list = [bill('sales'), bill('purchase', {}, true)];
  assert.deepEqual([gstr9(list).payable.cgst, gstr9(list).payable.cess], [900, 1200]);
  assert.deepEqual([cmp08([bill('sales')], 1).turnover, cmp08([bill('sales')], 1).payable], [10000, 100]);
});

test('comparative, job work and group company', () => {
  const ledgers = [{ id: 's', name: 'Sales', group: 'Sales Accounts', opening: 0 }, { id: 'c', name: 'Cash', group: 'Cash-in-Hand', opening: 0 }];
  const v = (date, n) => ({ type: 'Receipt', date, entries: [{ ledgerId: 'c', amount: n }, { ledgerId: 's', amount: -n }] });
  const rows = compare(ledgers, [v('2025-05-01', 100), v('2026-05-01', 300)], { from: '2026-04-01', to: '2027-03-31' }, { from: '2025-04-01', to: '2026-03-31' });
  assert.deepEqual(rows.map((r) => [r.name, r.a, r.b]), [['Cash', 400, 100], ['Sales', -300, -100]]);
  assert.equal(yearBack('2028-02-29'), '2027-02-28');
  const doc = (type, qty) => ({ type, number: 1, doc: { partyId: 'p', ref: 'J1', lines: [{ itemId: 'i', qty }] } });
  const [job] = jobWork([doc('Job Work Out Order', 10), doc('Material Out', 10), doc('Material In', 4)]);
  assert.deepEqual([job.orderOut, job.sent, job.received], [10, 10, 4]);
  const one = { ledgers, vouchers: [v('2026-05-01', 100)] };
  assert.deepEqual(consolidate([one, one], '2027-03-31', '2026-12-26')[0].amounts, [100, 100]);
});

test('PDF cross-reference points at its objects', () => {
  const text = Buffer.from(jpegPdf([{ width: 1, height: 1, bytes: new Uint8Array([255, 216, 255, 217]) }])).toString('latin1');
  const offsets = [...text.matchAll(/^(\d{10}) 00000 n /gm)].map((m) => Number(m[1]));
  assert.equal(offsets.length, 5);
  offsets.forEach((at, i) => assert.ok(text.slice(at).startsWith(`${i + 1} 0 obj`)));
});

test('daily cash rolls opening forward, groups by day and reveals temporary shortfalls', () => {
  const ledger = { id: 'cash', opening: 500 };
  const entry = (date, amount) => ({ date, entries: [{ ledgerId: ledger.id, amount }] });
  const rows = dailyBalances([ledger], [entry('2026-04-02', 300), entry('2026-03-31', 100),
    entry('2026-04-01', -900), entry('2026-04-01', 200), entry('2026-04-03', 1000)],
    { from: '2026-04-01', to: '2026-04-02' });
  assert.deepEqual(rows, [
    { ledger, date: '2026-04-01', opening: 600, debit: 200, credit: 900, closing: -100 },
    { ledger, date: '2026-04-02', opening: -100, debit: 300, credit: 0, closing: 200 },
  ]);
});
