import assert from 'node:assert/strict';
import test from 'node:test';
import { checkPayHead, computeInvoice, payslip, priceFor, series, spread, stockSummary } from '../site/books.js';
import { billBase, columnReport, consolidate, forex, pendingOrders, periods, tdsDue } from '../site/more-logic.js';
import { splitBooks } from '../site/split.js';
import { fromTallyXml, toTallyXml } from '../site/tally-xml.js';

const line = { itemId: 'i', qty: 10, rate: 10000, disc: 0, gst: 18 };

test('extra charges: taxed ones carry GST, others do not, both reach stock cost', () => {
  const t = computeInvoice([line], false, false, [{ amount: 10000, taxed: true }, { amount: 5000 }]);
  assert.deepEqual([t.taxable, t.cgst, t.total], [110000, 9900, 134800]);
  assert.deepEqual([t.lines[0].addl, t.lines[0].landed], [10000, 5000]);
  assert.equal(computeInvoice(t.lines).taxable, 100000); // stored shares are not counted twice
  const item = { id: 'i', openingQty: 0, openingRate: 0 };
  const [s] = stockSummary([item], [{ date: '2026-05-01', type: 'Purchase', invoice: { kind: 'purchase', ...t } }]);
  assert.equal(s.closingValue, 115000);
  assert.deepEqual(spread([1, 1, 1], 100), [33, 33, 34]);
});

test('billed quantity sets the price, actual quantity moves the stock', () => {
  const t = computeInvoice([{ ...line, billed: 9 }]);
  assert.equal(t.taxable, 90000);
  const [s] = stockSummary([{ id: 'i', openingQty: 0, openingRate: 0 }], [{ date: '2026-05-01', type: 'Purchase', invoice: { kind: 'purchase', ...t } }]);
  assert.deepEqual([s.closingQty, s.closingValue], [10, 90000]);
});

test('manufacturing extra cost goes into the finished goods', () => {
  const items = [{ id: 'raw', openingQty: 10, openingRate: 1000 }, { id: 'done', openingQty: 0, openingRate: 0 }];
  const doc = { extraCost: 5000, lines: [{ itemId: 'raw', qty: 10, dir: 'out' }, { itemId: 'done', qty: 5, rate: 2000, dir: 'in' }] };
  assert.equal(stockSummary(items, [{ date: '2026-05-01', type: 'Stock Journal', doc }])[1].closingValue, 15000);
});

test('voucher series and price slabs', () => {
  const s = series({ prefix: 'INV/{FY}/', width: 4, restart: 'yearly' }, '2027-02-10');
  assert.deepEqual([s.prefix, s.width, s.from, s.to], ['INV/26-27/', 4, '2026-04-01', '2027-03-31']);
  const rows = [{ rate: 100 }, { rate: 90, minQty: 10 }, { rate: 120, from: '2026-06-01' }].map((d) => ({ data: { level: 'R', itemId: 'i', ...d } }));
  assert.deepEqual([[1, '2026-05-01'], [10, '2026-05-01'], [10, '2026-06-02']].map(([q, d]) => priceFor(rows, 'R', 'i', q, d).rate), [100, 90, 120]);
});

test('pay heads: slab, formula and overtime', () => {
  const heads = [{ name: 'PT', type: 'deduction', calc: 'slab', rule: '15000:0, 20000:150, above:200' }, { name: 'DA', type: 'earning', calc: 'formula', rule: 'basic*10%' }, { name: 'OT', type: 'earning', calc: 'overtime', value: 100 }];
  const slip = payslip({ basic: 1500000 }, 30, 30, heads, 2);
  assert.deepEqual([slip.gross, slip.ded], [1670000, 15000]);
  assert.equal(checkPayHead({ calc: 'slab', rule: '15000-0' }), false);
  assert.equal(checkPayHead({ calc: 'formula', rule: 'salary*2' }), false);
  assert.ok(heads.every(checkPayHead));
});

test('TDS limits, catch-up and bill value without GST', () => {
  const nature = { rate: 1, single: 3000000, yearly: 10000000 };
  assert.equal(tdsDue(nature, 2000000).tax, 0);
  assert.equal(tdsDue(nature, 4000000).tax, 40000);
  assert.deepEqual(tdsDue(nature, 2500000, [{ amount: 2500000 }, { amount: 5500000, taxed: true }]), { base: 5000000, tax: 50000 });
  assert.equal(billBase([{ ledgerId: 'e', amount: 100 }, { ledgerId: 'g', amount: 18 }, { ledgerId: 'p', amount: -118 }], 'p', new Set(['g'])), 100);
});

test('forex gain is nil after its adjustment', () => {
  const ledgers = [{ id: 'p', name: 'ABC Inc', group: 'Sundry Debtors' }];
  const sale = { date: '2026-05-01', meta: { currency: 'USD', fxRate: '80' }, entries: [{ ledgerId: 'p', amount: 800000 }] };
  const rates = new Map([['USD', 85]]);
  assert.equal(forex(ledgers, [sale], rates, '2026-06-01')[0].gain, 50000);
  const adjust = { date: '2026-05-31', meta: { fxAdjust: 'USD' }, entries: [{ ledgerId: 'p', amount: 50000 }] };
  assert.equal(forex(ledgers, [sale, adjust], rates, '2026-06-01')[0].gain, 0);
});

test('columns, group company and orders after a split', () => {
  assert.deepEqual(periods('2026-04-01', '2026-06-15', 1).map((p) => p.to), ['2026-04-30', '2026-05-31', '2026-06-15']);
  const ledgers = [{ id: 's', name: 'Sales', group: 'Sales Accounts', opening: 0 }, { id: 'b', name: 'Beta', group: 'Sundry Debtors', opening: 0 }];
  const v = { type: 'Sales', date: '2026-05-01', entries: [{ ledgerId: 'b', amount: 100 }, { ledgerId: 's', amount: -100 }] };
  const cols = periods('2026-04-01', '2026-06-30', 1).map((p) => ({ ...p, vouchers: [v] }));
  assert.deepEqual(columnReport(ledgers, cols).map((r) => r.amounts), [[0, -100, 0], [0, 100, 100]]);
  const rows = consolidate([{ company: 'Alpha', ledgers, vouchers: [v] }, { company: 'Beta', ledgers: [], vouchers: [], items: [{ id: 'x', openingQty: 1, openingRate: 500 }] }], '2026-12-31', '2026-12-31');
  assert.equal(rows.find((r) => r.name === 'Beta').inter, true);
  assert.deepEqual(rows.find((r) => r.name === 'Closing Stock').amounts, [0, 500]);
  const order = { id: 'o', type: 'Sales Order', number: 7, date: '2026-03-01', entries: [], doc: { ref: '', partyId: 'b', lines: [{ itemId: 'i', qty: 10 }] } };
  const sent = { id: 'd', type: 'Delivery Note', number: 1, date: '2026-03-05', entries: [], doc: { ref: '7', partyId: 'b', lines: [{ itemId: 'i', qty: 4 }] } };
  assert.equal(pendingOrders([order, sent], 'Sales Order')[0].pending, 6);
  const next = splitBooks({ profile: {}, ledgers, items: [{ id: 'i', openingQty: 4, openingRate: 0 }], masters: [], vouchers: [order, sent] }, '2026-04-01');
  assert.deepEqual(next.vouchers.map((x) => [x.doc.ref, x.doc.lines[0].qty]), [['7', 6]]);
});

test('XML keeps billed quantity, extra charge and price slabs', () => {
  const inv = computeInvoice([{ ...line, name: 'Pen', hsn: '', unit: 'Nos', billed: 9 }], false, false, [{ amount: 10000, taxed: true }]);
  const ledgers = [['p', 'Ram', 'Sundry Debtors'], ['s', 'Sales', 'Sales Accounts'], ['f', 'Freight', 'Indirect Incomes'], ['c', 'Output CGST', 'Duties & Taxes'], ['g', 'Output SGST', 'Duties & Taxes']].map(([id, name, group]) => ({ id, name, group, opening: 0 }));
  const entries = [['p', inv.total], ['s', -90000], ['f', -10000], ['c', -inv.cgst], ['g', -inv.sgst]].map(([ledgerId, amount]) => ({ ledgerId, amount }));
  const slab = (minQty, rate) => ({ kind: 'pricelist', name: `R · Pen · ${minQty}`, data: { level: 'R', itemId: 'i', rate, minQty, disc: 0 } });
  const xml = toTallyXml({ ledgers, masters: [slab(0, 1000), slab(10, 900)], items: [{ id: 'i', name: 'Pen', unit: 'Nos', gst: 18, openingQty: 0, openingRate: 0 }],
    vouchers: [{ id: 'v', type: 'Sales', number: 1, date: '2026-05-01', narration: '', entries, meta: { voucherNo: 'INV/26-27/0001' }, invoice: { kind: 'sales', party: { id: 'p', name: 'Ram' }, ref: '', ...inv } }] });
  const { data, skipped } = fromTallyXml([xml]);
  assert.equal(skipped.length, 0);
  const [v] = data.vouchers;
  assert.deepEqual([v.meta.voucherNo, v.invoice.lines[0].qty, v.invoice.lines[0].billed, v.invoice.total], ['INV/26-27/0001', 10, 9, inv.total]);
  assert.deepEqual(data.masters.filter((m) => m.kind === 'pricelist').map((m) => [m.data.minQty, m.data.rate]), [[0, 1000], [10, 900]]);
});
