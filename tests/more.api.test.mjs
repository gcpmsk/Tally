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

test('reverse charge, cess, composition and the new roles', async () => {
  const owner = client();
  await owner('POST', 'signup', { email: `more-${stamp}@example.com`, password, company: 'More' });
  const party = (await owner('POST', 'ledgers', { name: 'Supplier', group: 'Sundry Creditors', opening: 0 })).data.id;
  const item = (await owner('POST', 'items', { name: 'Cola', gst: 28, cessRate: 12 })).data.id;
  const bill = (kind, more) => ({ kind, date: '2026-05-01', partyId: party, lines: [{ itemId: item, qty: 1, rate: 10000, gst: 28, cessRate: 12 }], ...more });

  const rcm = await owner('POST', 'invoices', bill('purchase', { reverse: true }));
  assert.equal(rcm.status, 201, JSON.stringify(rcm.data));
  let books = (await owner('GET', 'books')).data;
  const amounts = (id) => Object.fromEntries(books.vouchers.find((v) => v.id === id).entries.map((e) => [books.ledgers.find((l) => l.id === e.ledgerId).name, e.amount]));
  assert.deepEqual(amounts(rcm.data.id), { Supplier: -10000, Purchase: 10000, 'Input CGST': 1400, 'RCM CGST': -1400, 'Input SGST': 1400, 'RCM SGST': -1400, 'Input CESS': 1200, 'RCM CESS': -1200 });

  assert.equal((await owner('POST', 'masters', { kind: 'gstsetup', name: 'GST', data: { composition: 1 } })).status, 201);
  const sale = await owner('POST', 'invoices', bill('sales'));
  const buy = await owner('POST', 'invoices', bill('purchase'));
  books = (await owner('GET', 'books')).data;
  assert.equal(books.vouchers.find((v) => v.id === sale.data.id).invoice.total, 10000);
  assert.deepEqual(amounts(buy.data.id), { Supplier: -14000, Purchase: 14000 });

  const as = async (role) => {
    await owner('POST', 'members', { email: `${role}-m${stamp}@example.com`, password, role });
    const c = client();
    await c('POST', 'login', { email: `${role}-m${stamp}@example.com`, password });
    return c;
  };
  const sales = await as('sales');
  assert.equal((await sales('POST', 'invoices', bill('sales'))).status, 201);
  assert.equal((await sales('POST', 'invoices', bill('purchase'))).status, 403);
  assert.equal((await sales('PUT', `invoices/${sale.data.id}`, bill('sales'))).status, 403);
  const entry = await as('entry');
  assert.equal((await entry('POST', 'invoices', bill('purchase'))).status, 201);
  assert.equal((await entry('PUT', `invoices/${sale.data.id}`, bill('sales'))).status, 403);
  assert.equal((await entry('POST', 'items', { name: 'X' })).status, 403);
});
