/** Phase 1 masters, against a running local server (`npm run dev`). */
import assert from 'node:assert/strict';
import test from 'node:test';

const BASE = process.env.BASE_URL || 'http://localhost:3000';
function client() {
  let cookie = '';
  let company = '';
  const call = async (method, path, body) => {
    const res = await fetch(`${BASE}/api/${path}`, { method, headers: { ...(body && { 'content-type': 'application/json' }), ...(cookie && { cookie }), ...(company && { 'x-company': company }) }, body: body && JSON.stringify(body) });
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return { status: res.status, data: await res.json() };
  };
  call.ok = async (...args) => {
    const r = await call(...args);
    assert.ok(r.status < 300, `${args[0]} ${args[1]}: ${JSON.stringify(r.data)}`);
    return r.data;
  };
  call.use = (id) => { company = id; };
  return call;
}

test('custom groups, ledger details, units, BOM and companies', async () => {
  const stamp = Date.now();
  const api = client();
  const password = 'password-123';
  await api.ok('POST', 'signup', { company: 'Masters Co', email: `m-${stamp}@example.com`, password });
  const books = () => api.ok('GET', 'books');
  const master = (b, kind, name) => b.masters.find((m) => m.kind === kind && m.name === name);
  const status = async (...args) => (await api(...args)).status;

  const north = await api.ok('POST', 'masters', { kind: 'group', name: 'North Debtors', data: { under: 'Sundry Debtors' } });
  const delhi = await api.ok('POST', 'masters', { kind: 'group', name: 'Delhi Debtors', data: { under: 'North Debtors' } });
  assert.equal(await status('POST', 'masters', { kind: 'group', name: 'Orphan', data: { under: 'No Such Group' } }), 400);
  assert.equal(await status('POST', 'masters', { kind: 'group', name: 'sundry debtors', data: { under: 'Current Assets' } }), 409);
  assert.equal(await status('PUT', `masters/${north.id}`, { kind: 'group', name: 'North Debtors', data: { under: 'Delhi Debtors' } }), 400);

  const details = { state: 'Delhi', regType: 'Regular', phone: '9876543210', whatsapp: '9876543210', billWise: true, creditDays: 30, creditLimit: 5_000_000 };
  const party = await api.ok('POST', 'ledgers', { name: 'Sharma Traders', group: 'Delhi Debtors', opening: 250_000, gstin: '07ABCDE1234F1Z5', address: 'Chandni Chowk', details });
  assert.equal(await status('POST', 'ledgers', { name: 'Bad', group: 'No Such Group' }), 400);
  assert.equal(await status('POST', 'ledgers', { name: 'Bad', group: 'Sundry Debtors', details: { creditLimit: -5 } }), 400);
  await api.ok('POST', 'ledgers', { name: 'Closing Stock', group: 'Stock-in-Hand' });
  let b = await books();
  const ledger = () => b.ledgers.find((l) => l.id === party.id);
  const x = () => master(b, 'ledgerx', party.id).data;
  assert.deepEqual([ledger().group, ledger().opening, ledger().gstin], ['Sundry Debtors', 250_000, '07ABCDE1234F1Z5']);
  assert.deepEqual([x().subGroup, x().state, x().regType, x().whatsapp, x().creditDays, x().creditLimit, x().billWise], ['Delhi Debtors', 'Delhi', 'Regular', '9876543210', 30, 5_000_000, undefined]);

  await api.ok('PUT', `ledgers/${party.id}`, { name: 'Sharma Traders', group: 'Delhi Debtors', opening: 250_000, details: { ...details, billWise: false, creditLimit: 0 } });
  b = await books();
  assert.deepEqual([x().billWise, x().creditLimit], [false, undefined]);

  // Rename and move groups: ledgers follow.
  await api.ok('PUT', `masters/${delhi.id}`, { kind: 'group', name: 'NCR Debtors', data: { under: 'North Debtors' } });
  await api.ok('PUT', `masters/${north.id}`, { kind: 'group', name: 'North Parties', data: { under: 'Sundry Creditors' } });
  b = await books();
  assert.deepEqual([ledger().group, x().subGroup, master(b, 'group', 'NCR Debtors').data.under], ['Sundry Creditors', 'NCR Debtors', 'North Parties']);
  assert.equal(await status('DELETE', `masters/${north.id}`), 409);
  assert.equal(await status('DELETE', `masters/${delhi.id}`), 409);
  await api.ok('PUT', `ledgers/${party.id}`, { name: 'Sharma Traders', group: 'Sundry Debtors', opening: 250_000 });
  await api.ok('DELETE', `masters/${delhi.id}`);
  await api.ok('DELETE', `ledgers/${party.id}`);
  assert.equal(master(await books(), 'ledgerx', party.id), undefined);

  const nos = await api.ok('POST', 'masters', { kind: 'unit', name: 'Nos', data: { formal: 'Numbers', uqc: 'NOS' } });
  await api.ok('POST', 'masters', { kind: 'unit', name: 'Box', data: {} });
  await api.ok('POST', 'masters', { kind: 'unit', name: 'Box of 10 Nos', data: { compound: true, first: 'Box', factor: 10, base: 'Nos' } });
  assert.equal(await status('POST', 'masters', { kind: 'unit', name: 'Bad', data: { compound: true, first: 'Box', factor: 10, base: 'Box' } }), 400);
  assert.equal(await status('DELETE', `masters/${nos.id}`), 409);

  const cat = await api.ok('POST', 'masters', { kind: 'stockcategory', name: 'Premium', data: {} });
  const steel = await api.ok('POST', 'items', { name: 'Steel Sheet', unit: 'Kg', openingQty: 100, openingRate: 5000 });
  const box = await api.ok('POST', 'items', { name: 'Steel Box', unit: 'Box of 10 Nos', stockCategory: 'Premium' });
  assert.equal((await books()).items.find((i) => i.id === box.id).stockCategory, 'Premium');
  assert.equal(await status('DELETE', `masters/${cat.id}`), 409);
  await api.ok('POST', 'masters', { kind: 'bom', name: 'Standard · Steel Box', data: { itemId: box.id, qty: 1, c1: steel.id, q1: 2 } });
  assert.equal(await status('DELETE', `items/${steel.id}`), 409);
  await api.ok('DELETE', `items/${box.id}`);
  assert.equal((await books()).masters.filter((m) => m.kind === 'bom').length, 0);

  const first = (await books()).companyId;
  const made = await api.ok('POST', 'companies', { company: 'Branch 2027', address: 'Pune', info: { fyFrom: '2027-04-01', booksFrom: '2027-04-01', state: 'Maharashtra' } });
  assert.equal(await status('POST', 'companies', { company: 'Bad', info: { fyFrom: '2027-04-01', booksFrom: '2027-01-01' } }), 400);
  api.use(made.id);
  b = await books();
  assert.deepEqual([b.company, b.profile.address, master(b, 'companyinfo', 'Company').data.state, b.companies.length], ['Branch 2027', 'Pune', 'Maharashtra', 2]);
  const id = (name) => b.ledgers.find((l) => l.name === name).id;
  await api.ok('POST', 'vouchers', { type: 'Receipt', date: '2027-04-05', entries: [{ ledgerId: id('Cash'), amount: 1000 }, { ledgerId: id('Capital'), amount: -1000 }] });
  assert.equal((await books()).companies.find((c) => c.id === made.id).lastEntry, '2027-04-05');
  assert.equal(await status('DELETE', `companies/${made.id}`), 409);

  api.use('');
  const staff = client();
  await api.ok('POST', 'members', { email: `s-${stamp}@example.com`, password, role: 'staff' });
  await staff.ok('POST', 'login', { email: `s-${stamp}@example.com`, password });
  assert.equal((await staff('DELETE', `companies/${made.id}`)).status, 403);
  assert.equal(await status('DELETE', `companies/${first}`), 409, 'the open company stays');
  await api.ok('DELETE', `companies/${made.id}`);
  assert.deepEqual((await books()).companies.map((c) => c.id), [first]);
  api.use(made.id);
  assert.equal(await status('GET', 'books'), 403);
});
