import assert from 'node:assert/strict';
import test from 'node:test';

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const stamp = Date.now();
const password = 'secret-pass-1';

function client() {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(`${BASE}/api/${path}`, { method, headers: { ...(body && { 'content-type': 'application/json' }), cookie }, body: body && JSON.stringify(body) });
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return { status: res.status, data: await res.json() };
  };
}

test('numbering, extra charges, two payments and per-user limits', async () => {
  const owner = client();
  await owner('POST', 'signup', { email: `adv-${stamp}@example.com`, password, company: 'Adv' });
  const ledger = async (name, group) => (await owner('POST', 'ledgers', { name, group, opening: 0 })).data.id;
  const [party, freight, bank] = [await ledger('Ram', 'Sundry Debtors'), await ledger('Freight', 'Indirect Incomes'), await ledger('Bank', 'Bank Accounts')];
  const item = (await owner('POST', 'items', { name: 'Pen', gst: 18 })).data.id;
  const books = async () => (await owner('GET', 'books')).data;
  const cash = (await books()).ledgers.find((l) => l.name === 'Cash').id;
  const bill = (more) => ({ kind: 'sales', date: '2026-05-01', partyId: party, lines: [{ itemId: item, qty: 10, rate: 10000, gst: 18 }], ...more });

  assert.equal((await owner('POST', 'masters', { kind: 'numbering', name: 'Sales', data: { prefix: 'INV/{FY}/', width: 4, start: 5, restart: 'yearly' } })).status, 201);
  const first = await owner('POST', 'invoices', bill({ extras: [{ ledgerId: freight, amount: 10000, taxed: true }] }));
  assert.equal(first.status, 201, JSON.stringify(first.data));
  const second = await owner('POST', 'invoices', bill());
  const later = await owner('POST', 'invoices', bill({ date: '2027-04-02' }));
  let data = await books();
  const find = (r) => data.vouchers.find((v) => v.id === r.data.id);
  assert.deepEqual([first, second, later].map((r) => find(r).meta.voucherNo), ['INV/26-27/0005', 'INV/26-27/0006', 'INV/27-28/0005']);
  const amount = (r, id) => find(r).entries.find((e) => e.ledgerId === id)?.amount;
  assert.deepEqual([amount(first, freight), amount(first, party)], [-10000, 129800]);
  assert.equal(find(first).entries.reduce((t, e) => t + e.amount, 0), 0);

  // Altering a bill keeps its number.
  assert.equal((await owner('PUT', `invoices/${second.data.id}`, bill({ narration: 'x' }))).status, 200);
  data = await books();
  assert.equal(find(second).meta.voucherNo, 'INV/26-27/0006');

  const split = (a, b) => bill({ partyId: cash, pos: 'Cash', payments: [{ mode: 'Cash', ledgerId: cash, amount: a }, { mode: 'UPI', ledgerId: bank, amount: b }] });
  assert.equal((await owner('POST', 'invoices', split(1, 2))).status, 400);
  const paid = await owner('POST', 'invoices', split(100000, 18000));
  assert.equal(paid.status, 201, JSON.stringify(paid.data));
  data = await books();
  assert.deepEqual([amount(paid, cash), amount(paid, bank)], [100000, 18000]);
  assert.equal((await owner('POST', 'invoices', bill({ extras: [{ ledgerId: 'nope', amount: 1 }] }))).status, 400);

  const email = `staff-a${stamp}@example.com`;
  const id = (await owner('POST', 'members', { email, password, role: 'staff' })).data.id;
  const staff = client();
  await staff('POST', 'login', { email, password });
  assert.equal((await staff('POST', 'invoices', bill())).status, 201);
  assert.equal((await staff('PUT', `rights/${id}`, { types: [], views: [] })).status, 403);
  assert.equal((await owner('PUT', `rights/${id}`, { types: ['Sales'], views: ['reports/pl'] })).status, 200);
  assert.equal((await staff('POST', 'invoices', bill())).status, 403);
  assert.equal((await staff('PUT', `invoices/${second.data.id}`, bill())).status, 403);
  assert.equal((await staff('POST', 'invoices', bill({ kind: 'purchase' }))).status, 201);
  assert.deepEqual((await staff('GET', 'me')).data.user.rights, { types: ['Sales'], views: ['reports/pl'] });
  assert.equal((await staff('POST', 'masters', { kind: 'numbering', name: 'Payment', data: {} })).status, 403);

  // Phase 5: full-note invoicing, collection, edit history and read-only auditor.
  const nature = { kind: 'tcsnature', name: 'Goods', data: { section: 'Test', rate: 1, single: 50000 } };
  assert.equal((await owner('POST', 'masters', nature)).status, 201);
  const buyer = await owner('POST', 'ledgers', { name: 'Buyer', group: 'Sundry Debtors', opening: 0, details: { tcsNature: 'Goods' } });
  const sale = bill({ partyId: buyer.data.id });
  const note = await owner('POST', 'docs', { ...sale, type: 'Delivery Note', ref: 'SO1' });
  assert.equal(note.status, 201, JSON.stringify(note.data));
  sale.tracking = note.data.id;
  const issued = await owner('POST', 'invoices', sale);
  assert.equal(issued.status, 201, JSON.stringify(issued.data));
  data = await books();
  assert.equal(find(issued).meta.tds.amount, 1000);
  assert.equal(amount(issued, buyer.data.id), 119000);
  assert.equal((await owner('POST', 'invoices', sale)).status, 409);
  assert.equal((await owner('DELETE', `vouchers/${sale.tracking}`)).status, 409);
  const partial = await owner('POST', 'docs', { ...sale, type: 'Delivery Note', ref: 'SO2' });
  const issue = qty => owner('POST', 'invoices', { ...sale, tracking: partial.data.id, lines: [{ ...sale.lines[0], qty }] });
  assert.equal((await issue(4)).status, 201);
  assert.equal((await issue(7)).status, 409);
  assert.equal((await issue(6)).status, 201);
  const auditor = client();
  const login = { email: `audit-${stamp}@example.com`, password };
  assert.equal((await owner('POST', 'members', { ...login, role: 'auditor' })).status, 201);
  await auditor('POST', 'login', login);
  assert.equal((await auditor('POST', 'invoices', bill())).status, 403);
  const audit = await auditor('GET', 'audit');
  const edit = JSON.parse(audit.data.rows.find(r => r.action === 'PUT invoices').detail);
  assert.equal(edit.after.narration, 'x');
  assert.equal(edit.before.invoice.party.id, party);
});
