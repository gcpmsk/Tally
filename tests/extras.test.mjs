import assert from 'node:assert/strict';
import test from 'node:test';
import { fifoStock, gratuity, lockBackup, match2b, pfEcr, salaryTax, unlockBackup } from '../site/extras-logic.js';

test('salary tax: rebate, marginal relief, slabs and surcharge', () => {
  const tax = (rupees) => salaryTax(rupees * 100).tax / 100;
  assert.equal(tax(1_275_000), 0);
  assert.equal(tax(1_285_000), 10_400);
  assert.equal(tax(2_075_000), 208_000);
  assert.equal(tax(5_075_000), 1_123_200);
  assert.equal(tax(5_085_000), 1_133_600);
});

test('gratuity and PF ECR', () => {
  assert.deepEqual(gratuity(2_600_000, '2020-01-01', '2026-08-01'), { years: 7, amount: 10_500_000 });
  assert.equal(gratuity(2_600_000, '2024-01-01', '2026-08-01').amount, 0);
  const row = { uan: '1', name: 'A', basic: 2_000_000, gross: 2_000_000, pf: 180_000, employerPf: 180_000, days: 30, present: 28 };
  assert.equal(pfEcr([row]), '1#~#A#~#20000#~#15000#~#15000#~#15000#~#1800#~#1250#~#550#~#2#~#0');
});

test('GSTR-2B matching', () => {
  const bill = (ref, taxable) => ({ number: 1, date: '2026-04-01', invoice: { kind: 'purchase', ref, taxable, cgst: 900, sgst: 900, igst: 0, party: { gstin: 'G', name: 'S' } } });
  const inv = (inum) => ({ inum, txval: 100, cgst: 9, sgst: 9 });
  const rows = match2b({ data: { docdata: { b2b: [{ ctin: 'G', inv: [inv('INV/001'), inv('X9')] }] } } }, [bill('inv-001', 10000), bill('Z', 10000)]);
  assert.deepEqual(rows.map((r) => r.status), ['Match', 'Sirf books me', 'Sirf 2B me']);
});

test('FIFO uses the oldest cost first', () => {
  const item = { id: 'i', openingQty: 10, openingRate: 100 };
  const inv = (kind, date, qty, taxable) => ({ id: date, date, invoice: { kind, lines: [{ itemId: 'i', qty, taxable }] } });
  const [r] = fifoStock([item], [inv('purchase', '2026-04-01', 10, 2000), inv('sales', '2026-04-02', 15, 9999)]);
  assert.deepEqual([r.qty, r.value], [5, 1000]);
});

test('locked backup opens only with its password', async () => {
  const file = await lockBackup({ a: 1 }, 'password123');
  assert.deepEqual(await unlockBackup(file, 'password123'), { a: 1 });
  await assert.rejects(unlockBackup(file, 'wrong-password'), /Password/);
});
