/** Phase 2 against a running local server (`npm run dev`): what the API lets into D1. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { stockSummary, trialBalance, balanceSheet } from '../site/books.js';

const BASE = process.env.BASE_URL || 'http://localhost:3000';
function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(`${BASE}/api/${path}`, { method, headers: { 'cf-connecting-ip': '10.2.2.2', ...(body && { 'content-type': 'application/json' }), ...(cookie && { cookie }) }, body: body && JSON.stringify(body) });
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return { status: res.status, data: await res.json() };
  };
  call.ok = async (...args) => {
    const r = await call(...args);
    assert.ok(r.status < 300, `${args[0]} ${args[1]}: ${JSON.stringify(r.data)}`);
    return r.data;
  };
  return call;
}

test('vouchers, bill-wise, numbering, manufacturing, insert and cancel', async () => {
  const api = client();
  await api.ok('POST', 'signup', { company: 'Phase Two Co', email: `p2-${Date.now()}@example.com`, password: 'password-123' });
  const books = () => api.ok('GET', 'books');
  const status = async (...args) => (await api(...args)).status;
  const ledger = async (name, group, more = {}) => (await api.ok('POST', 'ledgers', { name, group, opening: 0, ...more })).id;
  let b = await books();
  const id = (name) => b.ledgers.find((l) => l.name === name).id;
  const [cash, capital, sales] = ['Cash', 'Capital', 'Sales'].map(id);
  const bank = await ledger('HDFC Bank', 'Bank Accounts');
  const rent = await ledger('Rent', 'Indirect Expenses');
  const party = await ledger('Verma Stores', 'Sundry Debtors', { gstin: '07ABCDE1234F1Z5' });
  const date = '2026-05-10';
  const post = (type, entries, more = {}) => api('POST', 'vouchers', { type, date, entries, ...more });
  const e = (ledgerId, amount) => ({ ledgerId, amount });
  const voucher = async (vid) => (await books()).vouchers.find((v) => v.id === vid);

  // Strict double entry: nothing unbalanced or of the wrong shape reaches the database.
  assert.equal((await post('Journal', [e(rent, 500), e(capital, -499)])).status, 400);
  assert.equal((await post('Journal', [e(rent, 500)])).status, 400);
  assert.equal((await post('Contra', [e(bank, 500), e(rent, -500)])).status, 400);
  assert.equal((await post('Payment', [e(rent, 500), e(capital, -500)])).status, 400);
  assert.equal((await post('Receipt', [e(rent, 500), e(cash, -500)])).status, 400);
  assert.equal((await books()).vouchers.length, 0, 'rejected vouchers leave no rows behind');

  await api.ok('POST', 'vouchers', { type: 'Receipt', date, entries: [e(cash, 5_000_000), e(capital, -5_000_000)] });
  await api.ok('POST', 'vouchers', { type: 'Contra', date, entries: [e(bank, 1_000_000), e(cash, -1_000_000)], meta: { mode: 'single', reference: 'DEP-1', refDate: date } });
  const pay1 = (await api.ok('POST', 'vouchers', { type: 'Payment', date, entries: [e(rent, 100_000), e(cash, -100_000)], narration: 'first' })).id;
  const pay2 = (await api.ok('POST', 'vouchers', { type: 'Payment', date, entries: [e(rent, 200_000), e(bank, -200_000)], narration: 'second' })).id;

  // Accounting invoice: the server works out GST, discount and round-off itself.
  const acct = { kind: 'sales', partyId: party, interstate: false, discount: 10_005, lines: [{ ledgerId: sales, amount: 100_050, gst: 18 }] };
  const inv = (await api.ok('POST', 'vouchers', { type: 'Sales', date, entries: [e(party, 1), e(sales, -1)], meta: { acct, reference: 'INV-1', bills: [{ ledgerId: party, type: 'New Ref', ref: 'INV-1', amount: 106_300 }] } })).id;
  let v = await voucher(inv);
  assert.equal(v.entries.reduce((t, x) => t + x.amount, 0), 0);
  assert.deepEqual([v.meta.acct.taxable, v.meta.acct.cgst, v.meta.acct.sgst, v.meta.acct.total], [90_045, 8_104, 8_104, 106_300]);
  b = await books();
  assert.deepEqual(v.entries.map((x) => [b.ledgers.find((l) => l.id === x.ledgerId).name, x.amount]),
    [['Verma Stores', 106_300], ['Sales', -90_045], ['Output CGST', -8_104], ['Output SGST', -8_104], ['Round Off', -47]]);
  const igst = (await api.ok('POST', 'vouchers', { type: 'Sales', date, meta: { acct: { ...acct, interstate: true, discount: 0 } } })).id;
  assert.deepEqual([(await voucher(igst)).meta.acct.igst, (await voucher(igst)).meta.acct.cgst], [18_009, 0]);
  assert.equal(await status('POST', 'vouchers', { type: 'Purchase', date, meta: { acct } }), 400, 'kind must match the voucher type');

  // Bill-wise: rows must add up to what is posted to the party.
  const bills = (rows) => rows.map(([type, ref, amount]) => ({ ledgerId: party, type, ref, amount }));
  assert.equal((await post('Receipt', [e(cash, 100_000), e(party, -100_000)], { meta: { bills: bills([['Agst Ref', 'INV-1', -60_000]]) } })).status, 400);
  const rec = (await api.ok('POST', 'vouchers', { type: 'Receipt', date, entries: [e(cash, 100_000), e(party, -100_000)], meta: { bills: bills([['Agst Ref', 'INV-1', -60_000], ['Advance', 'ADV-1', -30_000], ['On Account', '', -10_000]]) } })).id;
  assert.deepEqual((await voucher(rec)).meta.bills.map((x) => x.type), ['Agst Ref', 'Advance', 'On Account']);

  // Alt+I: inserted above the second payment, it takes number 2 and the later one moves to 3.
  const mid = (await api.ok('POST', 'vouchers', { type: 'Payment', date, entries: [e(rent, 50_000), e(cash, -50_000)], narration: 'inserted', insertBefore: pay2 })).id;
  b = await books();
  const pays = b.vouchers.filter((x) => x.type === 'Payment');
  assert.deepEqual(pays.map((x) => [x.narration, x.number]), [['first', 1], ['inserted', 2], ['second', 3]]);
  assert.equal(await status('POST', 'vouchers', { type: 'Payment', date: '2026-05-11', entries: [e(rent, 1), e(cash, -1)], insertBefore: pay2 }), 400);

  // Manual numbering: a number is needed and may not repeat.
  await api.ok('POST', 'masters', { kind: 'numbering', name: 'Journal', data: { method: 'manual' } });
  const journal = [e(rent, 10_000), e(capital, -10_000)];
  assert.equal((await post('Journal', journal)).status, 400);
  const j = (await api.ok('POST', 'vouchers', { type: 'Journal', date, entries: journal, meta: { voucherNo: 'JV/7' } })).id;
  assert.equal((await post('Journal', journal, { meta: { voucherNo: 'JV/7' } })).status, 409);
  assert.equal((await voucher(j)).meta.voucherNo, 'JV/7');

  // Manufacturing journal: stock moves and the product carries the effective rate.
  const item = async (name, more = {}) => (await api.ok('POST', 'items', { name, gst: 18, ...more })).id;
  const sheet = await item('Sheet', { openingQty: 100, openingRate: 5_000 });
  // Opening stock of ₹5,000 needs its other side, or the opening balances themselves would not tally.
  await api.ok('PUT', `ledgers/${capital}`, { name: 'Capital', group: 'Capital Account', opening: -500_000 });
  const box = await item('Box');
  const scrap = await item('Scrap');
  const mfg = { itemId: box, qty: 10, components: [{ itemId: sheet, qty: 20, rate: 5_000 }], costs: [{ name: 'Labour', amount: 20_000 }, { name: 'Electricity', percent: 10 }], byProducts: [{ itemId: scrap, qty: 2, alloc: 10 }] };
  assert.equal(await status('POST', 'docs', { type: 'Stock Journal', date, mfg: { ...mfg, components: [] } }), 400);
  assert.equal(await status('POST', 'docs', { type: 'Stock Journal', date, mfg: { ...mfg, components: [{ itemId: box, qty: 1, rate: 1 }] } }), 400);
  assert.equal(await status('POST', 'docs', { type: 'Stock Journal', date, mfg: { ...mfg, byProducts: [{ itemId: scrap, qty: 2, alloc: 100 }, { itemId: sheet, qty: 1, rate: 5_000 }] } }), 400);
  const made = (await api.ok('POST', 'docs', { type: 'Stock Journal', date, mfg })).id;
  v = await voucher(made);
  assert.deepEqual([v.doc.mfg.componentCost, v.doc.mfg.addlCost, v.doc.mfg.effectiveCost, v.doc.mfg.primaryCost, v.doc.mfg.effectiveRate], [100_000, 30_000, 130_000, 117_000, 11_700]);
  const live = (all) => all.vouchers.filter((x) => !x.meta?.cancelled);
  const stockOf = (all) => Object.fromEntries(stockSummary(all.items, live(all)).map((r) => [r.item.name, [r.closingQty, r.closingValue]]));
  b = await books();
  assert.deepEqual(stockOf(b), { Box: [10, 117_000], Scrap: [2, 13_000], Sheet: [80, 400_000] });

  // Every posting in D1 balances, and so do the statements.
  const differences = (all) => {
    const tb = trialBalance(all.ledgers, live(all), '', all.items);
    const bs = balanceSheet(all.ledgers, live(all), '', all.items);
    return [tb.difference, bs.totalAssets - bs.totalLiabilities];
  };
  assert.ok(b.vouchers.every((x) => x.entries.reduce((t, y) => t + y.amount, 0) === 0));
  assert.deepEqual(differences(b), [0, 0]);

  // Alt+X: the number stays, the posting and the stock movement go.
  await api.ok('POST', `cancel/${made}`, {});
  await api.ok('POST', `cancel/${pay1}`, {});
  b = await books();
  assert.deepEqual(stockOf(b), { Box: [0, 0], Scrap: [0, 0], Sheet: [100, 500_000] });
  const gone = b.vouchers.find((x) => x.id === pay1);
  assert.deepEqual([gone.number, gone.entries.length, gone.meta.cancelled], [1, 0, true]);
  assert.equal(await status('PUT', `vouchers/${pay1}`, { type: 'Payment', date, entries: [e(rent, 1), e(cash, -1)] }), 409);
  assert.equal(await status('PUT', `docs/${made}`, { type: 'Stock Journal', date, mfg }), 409);
  assert.deepEqual(differences(b), [0, 0]);

  // Alt+D.
  await api.ok('DELETE', `vouchers/${mid}`);
  assert.equal((await books()).vouchers.some((x) => x.id === mid), false);
});
