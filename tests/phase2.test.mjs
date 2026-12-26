/** Phase 2 rules: strict double entry, bill-wise, accounting invoice, manufacturing cost sheet. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { acctEntries, billsProblem, computeAcctInvoice, computeManufacture, pendingBills, stockSummary, voucherProblem } from '../site/books.js';

const groups = { cash: 'Cash-in-Hand', bank: 'Bank Accounts', party: 'Sundry Debtors', rent: 'Indirect Expenses' };
const groupOf = (id) => groups[id];
const e = (ledgerId, amount) => ({ ledgerId, amount });
const sum = (rows) => rows.reduce((t, r) => t + r.amount, 0);

test('a voucher posts only when Dr equals Cr and its type fits', () => {
  assert.equal(voucherProblem('Journal', [e('rent', 500), e('party', -500)], groupOf), '');
  assert.match(voucherProblem('Journal', [e('rent', 500), e('party', -499)], groupOf), /barabar/);
  assert.match(voucherProblem('Journal', [e('rent', 500)], groupOf), /Dr aur ek Cr/);
  assert.match(voucherProblem('Journal', [e('rent', 0.5), e('party', -0.5)], groupOf), /sahi amount/);
  assert.match(voucherProblem('Contra', [e('bank', 500), e('rent', -500)], groupOf), /Contra/);
  assert.equal(voucherProblem('Contra', [e('bank', 500), e('cash', -500)], groupOf), '');
  assert.match(voucherProblem('Payment', [e('rent', 500), e('party', -500)], groupOf), /Payment/);
  assert.equal(voucherProblem('Payment', [e('rent', 500), e('cash', -500)], groupOf), '');
  assert.match(voucherProblem('Receipt', [e('rent', 500), e('cash', -500)], groupOf), /Receipt/);
  assert.equal(voucherProblem('Receipt', [e('bank', 500), e('party', -500)], groupOf), '');
});

test('bill-wise rows must add up to the ledger amount; Agst Ref shows what is pending', () => {
  const entries = [e('cash', 1000), e('party', -1000)];
  const bill = (type, ref, amount) => ({ ledgerId: 'party', type, ref, amount });
  assert.equal(billsProblem([bill('Agst Ref', 'S1', -600), bill('Advance', 'ADV', -300), bill('On Account', '', -100)], entries), '');
  assert.match(billsProblem([bill('Agst Ref', 'S1', -600)], entries), /jod/);
  assert.match(billsProblem([bill('New Ref', '', -1000)], entries), /naam/);
  assert.match(billsProblem([bill('Wrong', 'S1', -1000)], entries), /type/);
  const vouchers = [
    { id: 'a', date: '2026-04-01', type: 'Sales', entries: [e('party', 1000), e('sales', -1000)], meta: { bills: [bill('New Ref', 'S1', 1000)] } },
    { id: 'b', date: '2026-04-02', type: 'Sales', entries: [e('party', 400), e('sales', -400)], meta: { bills: [bill('New Ref', 'S2', 400)] } },
    { id: 'c', date: '2026-04-03', type: 'Receipt', entries: [e('cash', 700), e('party', -700)], meta: { bills: [bill('Agst Ref', 'S1', -600), bill('On Account', '', -100)] } },
  ];
  assert.deepEqual(pendingBills('party', vouchers).map((b) => [b.ref, b.amount]), [['S1', 400], ['S2', 400]]);
  assert.deepEqual(pendingBills('party', vouchers, [], 'c').map((b) => b.amount), [1000, 400]);
});

test('accounting invoice: CGST + SGST or IGST, discount before tax, round-off, always balanced', () => {
  const lines = [{ ledgerId: 'sales', amount: 100_050, gst: 18 }, { ledgerId: 'freight', amount: 20_000, gst: 5 }];
  const local = computeAcctInvoice(lines, false, 10_005);
  assert.deepEqual([local.taxable, local.cgst, local.sgst, local.igst], [110_045, 8_712, 8_712, 0]);
  assert.equal(local.total % 100, 0);
  assert.equal(local.total, local.taxable + local.cgst + local.sgst + local.roundOff);
  const other = computeAcctInvoice(lines, true, 10_005);
  assert.deepEqual([other.cgst, other.sgst, other.igst], [0, 0, 17_425]);
  for (const [kind, calc] of [['sales', local], ['purchase', other], ['credit_note', local], ['debit_note', other]]) {
    const entries = acctEntries(kind, 'party', calc, (name) => name);
    assert.equal(sum(entries), 0, `${kind} balances`);
    assert.equal(Math.abs(entries[0].amount), calc.total);
  }
  assert.equal(acctEntries('sales', 'party', local, (n) => n)[0].amount > 0, true, 'sales debits the party');
  assert.equal(acctEntries('purchase', 'party', local, (n) => n).find((x) => x.ledgerId === 'Input CGST').amount, 8_712);
});

test('manufacturing: effective rate of the primary item after additional cost and by-products', () => {
  const calc = computeManufacture({
    qty: 10,
    components: [{ itemId: 'sheet', qty: 20, rate: 5_000 }],
    costs: [{ name: 'Labour', amount: 20_000 }, { name: 'Electricity', percent: 10 }],
    byProducts: [{ itemId: 'scrap', qty: 2, alloc: 10 }, { itemId: 'offcut', qty: 1, rate: 2_000 }],
  });
  assert.deepEqual([calc.componentCost, calc.addlCost, calc.effectiveCost], [100_000, 30_000, 130_000]);
  assert.deepEqual(calc.byProducts.map((b) => [b.value, b.rate]), [[13_000, 6_500], [2_000, 2_000]]);
  assert.deepEqual([calc.byCost, calc.primaryCost, calc.effectiveRate], [15_000, 115_000, 11_500]);
  assert.equal(calc.primaryCost + calc.byCost, calc.effectiveCost, 'no paisa is lost');

  // Posted to stock: components go out, product and by-products come in at those values.
  const items = ['sheet', 'box', 'scrap'].map((id) => ({ id, name: id, openingQty: id === 'sheet' ? 100 : 0, openingRate: id === 'sheet' ? 5_000 : 0 }));
  const doc = { lines: [
    { itemId: 'sheet', qty: 20, rate: 5_000, dir: 'out' },
    { itemId: 'box', qty: 10, rate: 11_500, value: 115_000, dir: 'in' },
    { itemId: 'scrap', qty: 2, rate: 6_500, value: 13_000, dir: 'in' },
  ] };
  const stock = Object.fromEntries(stockSummary(items, [{ id: 'm', type: 'Stock Journal', date: '2026-04-05', entries: [], doc }]).map((r) => [r.item.id, [r.closingQty, r.closingValue]]));
  assert.deepEqual(stock, { sheet: [80, 400_000], box: [10, 115_000], scrap: [2, 13_000] });
});
