import assert from 'node:assert/strict';
import test from 'node:test';
import { movements, unbilled, amountInWords, calculate, payslip, stockSummary } from '../site/books.js';
import { toTallyXml } from '../site/tally-xml.js';

const item = { id: 'i', openingQty: 10, openingRate: 100 };
const doc = (type, date, line) => ({ id: type + date, type, date, entries: [], doc: { lines: [{ itemId: 'i', ...line }] } });

test('stock vouchers move stock; a tracked invoice does not move it twice', () => {
  const note = doc('Delivery Note', '2026-04-01', { qty: 3 });
  const invoice = { id: 's', type: 'Sales', date: '2026-04-02', entries: [], invoice: { kind: 'sales', tracking: note.id, lines: [{ itemId: 'i', qty: 3, taxable: 600 }] } };
  const order = doc('Sales Order', '2026-04-01', { qty: 99 });
  assert.equal(stockSummary([item], [order, note, invoice])[0].closingQty, 7);
  assert.equal(stockSummary([item], [note, doc('Physical Stock', '2026-04-05', { qty: 4 })])[0].closingQty, 4);
});

test('payroll, words and calculator', () => {
  const p = payslip({ basic: 2_000_000, hra: 0, pf: true, esi: true }, 30, 30);
  assert.deepEqual([p.pf, p.esi, p.net], [180_000, 15_000, 1_805_000]);
  assert.equal(payslip({ basic: 3_000_000, esi: true }, 30, 30).esi, 0);
  assert.equal(amountInWords(12_345_650), 'Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six and Fifty Paise Only');
  assert.equal(calculate('1250*18%+40'), 265);
  assert.equal(calculate('alert(1)'), null);
});

test('Tally XML export writes debit as negative', () => {
  const xml = toTallyXml({ ledgers: [{ id: 'a', name: 'A & B', group: 'Cash-in-Hand', opening: 500 }], items: [], vouchers: [] });
  assert.match(xml, /A &amp; B/);
  assert.match(xml, /<OPENINGBALANCE>-5\.00</);
});

test('partial receipt billing values pending lots once, respecting report date', () => {
  const line = { itemId: 'i', qty: 10, rate: 100, batch: 'B' };
  const note = { id: 'n', type: 'Receipt Note', date: '2026-05-01', doc: { lines: [line] } };
  const invoice = { date: '2026-05-03', invoice: { kind: 'purchase', tracking: 'n', lines: [{ ...line, qty: 4, taxable: 480 }] } };
  const totals = to => movements([], [note, invoice], to).reduce(([q,c], m) => [q + m.qty, c + m.cost], [0,0]);
  assert.deepEqual(totals('2026-05-02'), [10,1000]);
  assert.deepEqual(totals('2026-05-03'), [10,1080]);
  assert.ok(unbilled([line], [{ ...line, batch: 'X' }]).excess);
});
