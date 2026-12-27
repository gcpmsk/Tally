/** Phase 3: statements, bill-wise ageing, stock books and GST returns (pure logic). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { balanceSheet, computeInvoice, profitAndLoss, trialBalance } from '../site/books.js';
import { balanceSheetFull, billAgeing, buildTree, findGroup, groupPath, gstDocs, gstr1, gstr1Json, gstr2, gstr3b, gstr3bJson, itemVouchers, locationSummary, manufactureSummary, profitAndLossFull, trialBalanceFull } from '../site/statements.js';

const L = (id, group, opening = 0) => ({ id, name: id, group, opening });
const ledgers = [L('Cash', 'Cash-in-Hand', 500_000), L('Capital', 'Capital Account', -1_500_000), L('Sales', 'Sales Accounts'), L('Purchase', 'Purchase Accounts'), L('Rent', 'Indirect Expenses'),
  L('Ram', 'Sundry Debtors', 200_000), L('Shyam', 'Sundry Creditors', -100_000), L('Output CGST', 'Duties & Taxes'), L('Output SGST', 'Duties & Taxes'), L('Output IGST', 'Duties & Taxes'),
  L('Input CGST', 'Duties & Taxes'), L('Input SGST', 'Duties & Taxes'), L('Delhi Party', 'Sundry Debtors')];
const masters = [{ kind: 'group', name: 'North Debtors', data: { under: 'Sundry Debtors' } }, { kind: 'ledgerx', name: 'Ram', data: { subGroup: 'North Debtors', creditDays: 30, whatsapp: '9876543210', openBills: [{ ref: 'OLD1', date: '2026-01-10', amount: 150_000 }] } },
  { kind: 'ledgerx', name: 'Delhi Party', data: { state: 'Delhi' } }];
const items = [{ id: 'pen', name: 'Pen', unit: 'Nos', hsn: '9608', gst: 18, openingQty: 100, openingRate: 9000, godown: 'Shop' }, { id: 'box', name: 'Box', unit: 'Nos', hsn: '4819', gst: 12, openingQty: 0, openingRate: 0 }];
const line = (itemId, qty, rate, gst, more = {}) => ({ itemId, name: itemId, hsn: itemId === 'pen' ? '9608' : '4819', unit: 'Nos', qty, rate, gst, ...more });
const E = (ledgerId, amount) => ({ ledgerId, amount });
function invoice(id, date, kind, party, gstin, lines, interstate = false) {
  const calc = computeInvoice(lines, interstate);
  const out = kind === 'sales' || kind === 'credit_note';
  const side = kind === 'sales' || kind === 'debit_note' ? 1 : -1;
  const tax = out ? 'Output' : 'Input';
  const entries = [E(party, side * calc.total), E(out ? 'Sales' : 'Purchase', -side * (calc.taxable + calc.roundOff)),
    ...[['CGST', calc.cgst], ['SGST', calc.sgst], ['IGST', calc.igst]].filter(([, n]) => n).map(([t, n]) => E(`${tax} ${t}`, -side * n))];
  assert.equal(entries.reduce((t, e) => t + e.amount, 0), 0);
  return { id, type: { sales: 'Sales', purchase: 'Purchase', credit_note: 'Credit Note', debit_note: 'Debit Note' }[kind], number: 1, date, entries, invoice: { kind, party: { id: party, name: party, gstin }, interstate, ...calc } };
}
const vouchers = [
  invoice('p1', '2026-04-05', 'purchase', 'Shyam', '27ABCDE1234F1Z5', [line('pen', 50, 10_000, 18, { godown: 'Shop', batch: 'B1' })]),
  invoice('s1', '2026-04-10', 'sales', 'Ram', '27AAAAA0000A1Z5', [line('pen', 20, 15_000, 18, { godown: 'Shop' })]),
  invoice('s2', '2026-04-12', 'sales', 'Cash', '', [line('pen', 10, 15_000, 18, { godown: 'Shop' }), line('box', 0, 0, 12)].slice(0, 1)),
  invoice('s3', '2026-05-02', 'sales', 'Delhi Party', '', [line('pen', 5, 15_000, 18)], true),
  invoice('c1', '2026-05-05', 'credit_note', 'Ram', '27AAAAA0000A1Z5', [line('pen', 2, 15_000, 18)]),
  { id: 'r1', type: 'Receipt', number: 1, date: '2026-05-20', entries: [E('Cash', 100_000), E('Ram', -100_000)], meta: { bills: [{ ledgerId: 'Ram', type: 'Agst Ref', ref: 'OLD1', amount: -100_000 }] } },
  { id: 'j1', type: 'Payment', number: 1, date: '2026-06-01', entries: [E('Rent', 250_000), E('Cash', -250_000)] },
  { id: 'm1', type: 'Stock Journal', number: 1, date: '2026-06-10', entries: [], doc: { lines: [{ itemId: 'pen', name: 'Pen', qty: 10, rate: 9000, dir: 'out' }, { itemId: 'box', name: 'Box', qty: 5, rate: 20_000, value: 100_000, dir: 'in', godown: 'Factory', batch: 'M1' }],
    mfg: { itemId: 'box', qty: 5, costs: [], componentCost: 90_000, addlCost: 10_000, effectiveCost: 100_000, byCost: 0, primaryCost: 100_000, effectiveRate: 20_000 }, extraCost: 0 } },
];
const all = { from: '', to: '2027-03-31' };
const fy = { from: '2026-04-01', to: '2027-03-31' };

test('group path and tree', () => {
  assert.deepEqual(groupPath('North Debtors', masters), ['Current Assets', 'Sundry Debtors', 'North Debtors']);
  assert.deepEqual(groupPath('Bank OD A/c'), ['Loans', 'Bank OD A/c']);
  const tree = buildTree([{ path: ['Current Assets', 'Sundry Debtors'], name: 'A', closing: 5, amount: 5 }, { path: ['Current Assets'], name: 'B', closing: 2, amount: 2 }, { path: ['Capital Account'], name: 'C', closing: -7, amount: 7 }]);
  assert.deepEqual(tree.map((n) => [n.name, n.closing]), [['Capital Account', -7], ['Current Assets', 7]]);
  assert.equal(findGroup(tree, 'Sundry Debtors').ledgers[0].name, 'A');
});

test('Trial Balance: opening, transactions and closing all tally to 0.00', () => {
  for (const p of [all, fy, { from: '2026-05-01', to: '2026-05-31' }]) {
    const tb = trialBalanceFull(ledgers, vouchers, p, items, masters);
    assert.equal(tb.difference, 0);
    assert.equal(tb.totals.debit, tb.totals.credit);
    assert.equal(tb.totals.openingDr, tb.totals.openingCr);
    assert.equal(tb.totals.closingDr, tb.totals.closingCr);
  }
  const tb = trialBalanceFull(ledgers, vouchers, all, items, masters);
  const old = trialBalance(ledgers, vouchers, all.to, items);
  assert.equal(tb.totals.closingDr, old.totalDr);
  assert.equal(tb.totals.closingCr, old.totalCr);
  assert.equal(findGroup(tb.tree, 'North Debtors').ledgers[0].name, 'Ram');
  // group-wise nets a group's Dr and Cr, so its totals are smaller but still equal
  assert.equal(tb.groupTotals.closingDr, tb.groupTotals.closingCr);
  // opening balances that do not tally show up as the difference
  assert.equal(trialBalanceFull([...ledgers, L('X', 'Fixed Assets', 700)], vouchers, all, items, masters).difference, 700);
});

test('Profit & Loss: trading account, gross and net profit, stock valuation', () => {
  const pl = profitAndLossFull(ledgers, vouchers, fy, items, masters);
  const old = profitAndLoss(ledgers, vouchers, fy, items);
  assert.equal(pl.grossProfit, old.grossProfit);
  assert.equal(pl.netProfit, old.netProfit);
  assert.equal(pl.openingStock, 900_000);
  assert.equal(pl.tradingLeft[0].name, 'Opening Stock');
  assert.equal(pl.tradingRight.at(-1).name, 'Closing Stock');
  assert.equal(pl.netProfit, pl.grossProfit - 250_000);
  const side = (a, b) => [...a, ...b].reduce((t, n) => t + n.amount, 0);
  assert.equal(side(pl.tradingRight, pl.plRight) - side(pl.tradingLeft, pl.plLeft), pl.netProfit);
});

test('Balance Sheet: both sides equal; opening and current period profit linked to the P&L', () => {
  for (const p of [all, fy, { from: '2026-05-01', to: '2026-05-31' }, { from: '2026-06-01', to: '2027-03-31' }]) {
    const bs = balanceSheetFull(ledgers, vouchers, p, items, masters);
    assert.equal(bs.difference, 0, JSON.stringify(p));
    assert.equal(bs.totalAssets, bs.totalLiabilities);
    assert.equal(bs.profit.opening + bs.profit.current, bs.profit.total);
    if (p.from) assert.equal(bs.profit.current, profitAndLossFull(ledgers, vouchers, p, items, masters).netProfit);
  }
  const bs = balanceSheetFull(ledgers, vouchers, all, items, masters);
  assert.equal(bs.totalAssets, balanceSheet(ledgers, vouchers, all.to, items).totalAssets);
  assert.deepEqual(bs.liabilities.map((n) => n.name), ['Capital Account', 'Current Liabilities', 'Profit & Loss A/c']);
  assert.ok(findGroup(bs.assets, 'Stock-in-Hand').amount > 0);
  const june = balanceSheetFull(ledgers, vouchers, { from: '2026-06-01', to: '2027-03-31' }, items, masters);
  // June: rent 2,500 and the stock revalued by the manufacturing journal (pens out at average cost, boxes in at 1,000)
  const stockAt = (to) => profitAndLossFull(ledgers, vouchers, { to }, items, masters).closingStock;
  assert.equal(june.profit.current, -250_000 + stockAt('2027-03-31') - stockAt('2026-05-31'));
  assert.ok(june.profit.opening !== 0);
  // an untallied opening shows as its own line, and the sheet still balances
  const off = balanceSheetFull([...ledgers, L('X', 'Fixed Assets', 700)], vouchers, all, items, masters);
  assert.equal(off.difference, 0);
  assert.equal(off.liabilities.at(-1).name, 'Difference in opening balances');
});

test('bill-wise ageing: buckets add up to the ledger balance', () => {
  const [ram] = billAgeing(ledgers, vouchers, masters, 'Sundry Debtors', '2026-06-30').filter((r) => r.id === 'Ram');
  const s1 = vouchers[1].invoice.total;
  const c1 = vouchers[4].invoice.total;
  assert.equal(ram.total, 200_000 + s1 - c1 - 100_000);
  assert.equal(ram.buckets.reduce((t, n) => t + n, 0) - ram.advance, ram.total);
  // Opening 2,000 = bill OLD1 1,500 + 500 with no bill. OLD1 has 1,000 received against it; the credit
  // note (354, not tied to a bill) is set against the oldest pending amount, the unbilled opening.
  assert.deepEqual(ram.bills.map((b) => [b.ref, b.pending, b.bucket]), [['Opening Balance', 50_000 - c1, 3], ['OLD1', 50_000, 3], ['Sales #1', s1, 2]]);
  assert.equal(ram.advance, 0);
  const bill = ram.bills[2];
  assert.equal(bill.voucherId, 's1');
  assert.equal(bill.age, 81);
  assert.equal(bill.due, '2026-05-10');
  assert.equal(bill.overdue, 51);
  // more received than billed: the rest is an advance, and the buckets still agree with the ledger
  const paid = [...vouchers, { id: 'r2', type: 'Receipt', number: 2, date: '2026-06-20', entries: [E('Cash', 600_000), E('Ram', -600_000)] }];
  const [over] = billAgeing(ledgers, paid, masters, 'Sundry Debtors', '2026-06-30').filter((r) => r.id === 'Ram');
  assert.deepEqual([over.bills.length, over.advance, over.total], [0, 600_000 - ram.total, ram.total - 600_000]);
  assert.equal(ram.phone, '9876543210');
  const [shyam] = billAgeing(ledgers, vouchers, masters, 'Sundry Creditors', '2026-04-30');
  assert.equal(shyam.total, 100_000 + vouchers[0].invoice.total);
  assert.deepEqual(shyam.bills.map((b) => [b.ref, b.bucket]), [['Opening Balance', 3], ['Purchase #1', 0]]);
});

test('stock item vouchers, godown / batch and manufacturing summary', () => {
  const pen = itemVouchers('pen', items, vouchers, fy);
  assert.equal(pen.openingQty, 100);
  assert.deepEqual(pen.rows.map((r) => [r.voucher.id, r.inQty, r.outQty, r.closingQty]), [['p1', 50, 0, 150], ['s1', 0, 20, 130], ['s2', 0, 10, 120], ['s3', 0, 5, 115], ['c1', 2, 0, 117], ['m1', 0, 10, 107]]);
  assert.equal(pen.closingQty, 107);
  assert.equal(itemVouchers('pen', items, vouchers, { from: '2026-05-01', to: '2026-05-31' }).openingQty, 120);
  const godowns = locationSummary(items, vouchers, all.to, (m) => m.godown || 'Main Location');
  assert.deepEqual(godowns.map((g) => g.key), ['Factory', 'Main Location', 'Shop']);
  assert.equal(godowns.flatMap((g) => g.rows).filter((r) => r.item.id === 'pen').reduce((t, r) => t + r.qty, 0), 107);
  const batches = locationSummary(items, vouchers, all.to, (m) => m.batch || null);
  assert.deepEqual(batches.map((g) => [g.key, g.rows[0].qty]), [['B1', 50], ['M1', 5]]);
  const [made] = manufactureSummary(vouchers, fy);
  assert.deepEqual([made.name, made.qty, made.cost, made.rate, made.components.length], ['Box', 5, 100_000, 20_000, 1]);
});

test('GSTR-1, GSTR-2 and GSTR-3B', () => {
  const docs = gstDocs(vouchers, fy, masters, '27');
  assert.equal(docs.length, 5);
  const g = gstr1(docs);
  assert.deepEqual([g.b2b.length, g.b2cl.length, g.cdnr.length], [1, 0, 1]);
  assert.deepEqual(g.b2cs.map((r) => [r.pos, r.rate, r.interstate, r.taxable]), [['27', 18, false, 150_000], ['07', 18, true, 75_000]]);
  assert.equal(g.hsn.length, 1);
  assert.equal(g.hsn[0].qty, 33);
  assert.equal(g.hsn[0].taxable, 33 * 15_000);
  // every section together is the whole of the sales
  const sections = g.totals.b2b.taxable + g.totals.b2cs.taxable + g.totals.b2cl.taxable - g.totals.cdnr.taxable;
  assert.equal(sections, g.hsn[0].taxable);
  const json = gstr1Json(g, '27COMPA0000A1Z5', '042026');
  assert.equal(json.b2b[0].ctin, '27AAAAA0000A1Z5');
  assert.deepEqual(json.b2b[0].inv[0].itms[0].itm_det, { rt: 18, txval: 3000, iamt: 0, camt: 270, samt: 270, csamt: 0 });
  assert.equal(json.cdnr[0].nt[0].ntty, 'C');
  assert.equal(json.hsn.data[0].hsn_sc, '9608');
  assert.deepEqual(json.b2cs[1], { sply_ty: 'INTER', pos: '07', typ: 'OE', rt: 18, txval: 750, iamt: 135, camt: 0, samt: 0, csamt: 0 });

  const two = gstr2(docs);
  assert.equal(two.registered.length, 1);
  assert.deepEqual([two.totals.taxable, two.itc.cgst, two.itc.sgst], [500_000, 45_000, 45_000]);

  const b = gstr3b(docs);
  assert.equal(b.taxable.taxable, 33 * 15_000);
  assert.equal(b.taxable.igst, 13_500);
  assert.equal(b.taxable.cgst, 28 * 15_000 * 0.09);
  assert.deepEqual(b.unregistered, [{ pos: '07', taxable: 75_000, igst: 13_500, cgst: 0, sgst: 0, cess: 0 }]);
  assert.equal(b.netPayable, b.taxable.igst + b.taxable.cgst + b.taxable.sgst - 90_000);
  // the return agrees with the tax ledgers in the books
  const tb = trialBalanceFull(ledgers, vouchers, fy, items, masters);
  const duties = findGroup(tb.tree, 'Duties & Taxes');
  assert.equal(-duties.closing, b.netPayable);
  const j = gstr3bJson(b, '27COMPA0000A1Z5', '042026');
  assert.equal(j.sup_details.osup_det.txval, 4950);
  assert.equal(j.itc_elg.itc_avl[1].camt, 450);
});
