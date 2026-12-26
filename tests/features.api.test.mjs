/** New endpoints, against a running local server (`npm run dev`). */
import assert from 'node:assert/strict';
import test from 'node:test';

const BASE = process.env.BASE_URL || 'http://localhost:3000';
let cookie = '';
let company = '';
async function call(method, path, body) {
  const res = await fetch(`${BASE}/api/${path}`, {
    method,
    headers: { ...(body && { 'content-type': 'application/json' }), ...(cookie && { cookie }), ...(company && { 'x-company': company }) },
    body: body && JSON.stringify(body),
  });
  cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
  return { status: res.status, data: await res.json() };
}
const ok = async (...args) => {
  const r = await call(...args);
  assert.ok(r.status < 300, `${args[0]} ${args[1]}: ${JSON.stringify(r.data)}`);
  return r.data;
};

test('masters, stock vouchers, extra details, companies, restore, audit', async () => {
  await ok('POST', 'signup', { company: 'F', email: `f-${Date.now()}@example.com`, password: 'password-123' });
  await ok('POST', 'masters', { kind: 'godown', name: 'Shop', data: {} });
  const { id: itemId } = await ok('POST', 'items', { name: 'Pen', openingQty: 5, openingRate: 100 });
  const { id: docId } = await ok('POST', 'docs', { type: 'Receipt Note', date: '2026-05-01', lines: [{ itemId, qty: 2, rate: 100, godown: 'Shop', batch: 'B1' }] });
  await ok('PUT', `docs/${docId}`, { type: 'Receipt Note', date: '2026-05-02', lines: [{ itemId, qty: 3, rate: 100 }] });
  assert.equal((await call('DELETE', `items/${itemId}`)).status, 409);

  let books = await ok('GET', 'books');
  const id = (name) => books.ledgers.find((l) => l.name === name).id;
  const { id: voucherId } = await ok('POST', 'vouchers', { type: 'Receipt', date: '2026-05-03', entries: [{ ledgerId: id('Cash'), amount: 500 }, { ledgerId: id('Capital'), amount: -500 }], meta: { chequeNo: '7', junk: 1 } });
  await ok('PUT', `meta/${voucherId}`, { bankDate: '2026-05-04' });
  books = await ok('GET', 'books');
  assert.deepEqual(books.vouchers.find((v) => v.id === voucherId).meta, { chequeNo: '7', bankDate: '2026-05-04' });

  const backup = books;
  const first = books.companyId;
  company = (await ok('POST', 'companies', { company: 'Second' })).id;
  assert.equal((await ok('GET', 'books')).vouchers.length, 0);
  await ok('POST', 'restore', backup);
  const copy = await ok('GET', 'books');
  assert.equal(copy.company, 'Second');
  assert.equal(copy.vouchers.length, 2);
  assert.equal(copy.vouchers.find((v) => v.doc).doc.lines[0].itemId, copy.items[0].id);
  assert.equal((await call('POST', 'restore', backup)).status, 409);
  assert.ok((await ok('GET', 'audit')).rows.length >= 1);

  company = 'someone-else';
  assert.equal((await call('GET', 'books')).status, 403);
  company = first;
  await ok('DELETE', `vouchers/${voucherId}`);
  assert.ok((await ok('GET', 'audit')).rows.some((r) => r.action === 'DELETE vouchers' && r.detail.includes('before')));
});
