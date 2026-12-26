import assert from 'node:assert/strict';
import test from 'node:test';
import {
  balanceSheet,
  balances,
  computeInvoice,
  formatMoney,
  gstSummary,
  profitAndLoss,
  stockSummary,
  toPaise,
  trialBalance,
} from '../site/books.js';

const ledger = (id, group, opening = 0) => ({ id, name: id, group, opening });
const voucher = (date, dr, cr, amount) => ({
  date,
  entries: [
    { ledgerId: dr, amount },
    { ledgerId: cr, amount: -amount },
  ],
});

const ledgers = [
  ledger('Cash', 'Cash-in-Hand', 100_000),
  ledger('Capital', 'Capital Account', -100_000),
  ledger('Sales', 'Sales Accounts'),
  ledger('Purchase', 'Purchase Accounts'),
  ledger('Rent', 'Indirect Expenses'),
  ledger('Supplier', 'Sundry Creditors'),
];
const vouchers = [
  voucher('2026-03-10', 'Purchase', 'Supplier', 40_000),
  voucher('2026-04-05', 'Cash', 'Sales', 90_000),
  voucher('2026-04-06', 'Rent', 'Cash', 10_000),
];

test('toPaise parses amounts exactly and rejects junk', () => {
  assert.equal(toPaise('1,234.5'), 123_450);
  assert.equal(toPaise('0.29'), 29);
  assert.equal(toPaise('.5'), 50);
  for (const bad of ['', '-5', '1.234', 'abc', '1e5', '99999999999']) assert.equal(toPaise(bad), null, bad);
});

test('negative zero prints as zero', () => {
  assert.equal(formatMoney(-0), '0.00');
});

test('period balances carry earlier vouchers into the opening figure', () => {
  const bal = balances(ledgers, vouchers, { from: '2026-04-01' });
  assert.deepEqual(bal.get('Purchase'), { opening: 40_000, debit: 0, credit: 0, closing: 40_000 });
  assert.deepEqual(bal.get('Cash'), { opening: 100_000, debit: 90_000, credit: 10_000, closing: 180_000 });
});

test('trial balance totals match', () => {
  const tb = trialBalance(ledgers, vouchers);
  assert.equal(tb.totalDr, tb.totalCr);
  assert.equal(tb.difference, 0);
});

test('profit and loss, all time and for one period', () => {
  const all = profitAndLoss(ledgers, vouchers);
  assert.equal(all.grossProfit, 50_000);
  assert.equal(all.netProfit, 40_000);
  assert.equal(profitAndLoss(ledgers, vouchers, { from: '2026-04-01' }).netProfit, 80_000);
});

test('balance sheet balances, including a wrong opening balance', () => {
  const good = balanceSheet(ledgers, vouchers);
  assert.equal(good.totalAssets, good.totalLiabilities);
  const off = balanceSheet([...ledgers, ledger('Bank', 'Bank Accounts', 5_000)], vouchers);
  assert.equal(off.totalAssets, off.totalLiabilities);
  assert.ok(off.liabilities.some((r) => r.name === 'Opening balance difference'));
});

test('invoice totals, stock value and balance sheet stay consistent', () => {
  const inv = computeInvoice([{ itemId: 'i', qty: 3, rate: 10_000, disc: 0, gst: 18, hsn: '1' }]);
  assert.deepEqual([inv.taxable, inv.cgst, inv.sgst, inv.igst, inv.total], [30_000, 2_700, 2_700, 0, 35_400]);
  assert.equal(computeInvoice(inv.lines, true).igst, 5_400);

  const items = [{ id: 'i', openingQty: 10, openingRate: 5_000 }];
  const all = [ledger('Cash', 'Cash-in-Hand'), ledger('Sales', 'Sales Accounts'), ledger('Tax', 'Duties & Taxes')];
  const sale = {
    date: '2026-05-01',
    invoice: { kind: 'sales', ...inv },
    entries: [
      { ledgerId: 'Cash', amount: 35_400 },
      { ledgerId: 'Sales', amount: -30_000 },
      { ledgerId: 'Tax', amount: -5_400 },
    ],
  };
  const [stock] = stockSummary(items, [sale]);
  assert.deepEqual([stock.closingQty, stock.closingValue], [7, 35_000]);
  assert.equal(profitAndLoss(all, [sale], {}, items).netProfit, 15_000);
  const sheet = balanceSheet(all, [sale], '', items);
  assert.equal(sheet.totalAssets, sheet.totalLiabilities);
  assert.equal(gstSummary([sale]).netPayable, 5_400);
});
