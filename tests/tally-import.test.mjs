import assert from 'node:assert/strict';
import test from 'node:test';
import { balances, gstSummary, stockSummary } from '../site/books.js';
import { match2b } from '../site/extras-logic.js';
import { fromTallyXml } from '../site/tally-xml.js';
import { masters, daybook } from './fixtures.mjs';

const { data, skipped } = fromTallyXml([masters, daybook]);
const ledger = (name) => data.ledgers.find((l) => l.name === name);

test('masters come across', () => {
  assert.equal(ledger('Ram & Sons').group, 'Sundry Debtors'); // through a custom sub-group
  assert.equal(ledger('Ram & Sons').opening, 100000);
  const kinds = new Set(data.masters.map((m) => m.kind));
  for (const k of ['group', 'unit', 'stockgroup', 'godown', 'costcentre', 'vouchertype', 'ledgerx', 'bom']) assert.ok(kinds.has(k), k);
  const pen = data.items[0];
  assert.deepEqual([pen.name, pen.openingQty, pen.openingRate, pen.gst, pen.hsn], ['Pen', 10, 500, 18, '9608']);
});

test('vouchers, item invoice GST and stock', () => {
  assert.equal(skipped.length, 1);
  assert.equal(data.vouchers.length, 4);
  const sale = data.vouchers.find((v) => v.type === 'Sales');
  assert.equal(sale.meta.voucherNo, 'S/1');
  assert.deepEqual([sale.invoice.taxable, sale.invoice.cgst, sale.invoice.sgst, sale.invoice.total], [2000, 180, 180, 2360]);
  assert.equal(gstSummary(data.vouchers).netPayable, 360);
  // 10 opening + 5 received - 2 delivered; the invoice against the delivery note moves nothing.
  assert.equal(stockSummary(data.items, data.vouchers)[0].closingQty, 13);
  assert.equal(balances(data.ledgers, data.vouchers).get(ledger('Ram & Sons').id).closing, 102360 - 1000);
});

test('GSTR-2A layout is read too', () => {
  const rows = match2b({ b2b: [{ ctin: 'X', inv: [{ inum: '1', itms: [{ itm_det: { txval: 10, camt: 1, samt: 1 } }] }] }] }, []);
  assert.equal(rows[0].portal, 200);
});

test('broken XML is refused', () => assert.throws(() => fromTallyXml('<ENVELOPE><LEDGER>')));
