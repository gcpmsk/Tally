/**
 * End-to-end API test against a running server: `npm run dev`, then `npm run test:api`.
 * It creates throw-away accounts, so point it at a local server only.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

const BASE = process.env.BASE_URL || 'http://localhost:3000';

function client() {
  let cookie = '';
  return async (method, path, body, headers = {}) => {
    const res = await fetch(`${BASE}/api/${path}`, {
      method,
      headers: { ...(body && { 'content-type': 'application/json' }), ...(cookie && { cookie }), ...headers },
      body: body && (typeof body === 'string' ? body : JSON.stringify(body)),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json(), setCookie: set };
  };
}

test('accounts, vouchers and isolation between users', async () => {
  const stamp = Date.now();
  const alice = client();
  const bob = client();
  const email = `alice-${stamp}@example.com`;
  const password = 'correct-horse-1';

  assert.equal((await alice('GET', 'books')).status, 401);
  assert.equal((await alice('POST', 'signup', { company: 'A', email, password: 'short' })).status, 400);

  const signup = await alice('POST', 'signup', { company: 'Alice Traders', email, password });
  assert.equal(signup.status, 200, JSON.stringify(signup.data));
  assert.match(signup.setCookie, /HttpOnly; SameSite=Strict/);
  assert.equal((await client()('POST', 'signup', { company: 'X', email: email.toUpperCase(), password })).status, 409);
  assert.equal((await bob('POST', 'signup', { company: 'Bob', email: `bob-${stamp}@example.com`, password })).status, 200);

  let books = (await alice('GET', 'books')).data;
  const id = (name) => books.ledgers.find((l) => l.name === name).id;
  assert.equal(books.ledgers.length, 4);

  const sale = {
    type: 'Sales',
    date: '2026-12-25',
    narration: 'test',
    entries: [
      { ledgerId: id('Cash'), amount: 50_000 },
      { ledgerId: id('Sales'), amount: -50_000 },
    ],
  };
  const first = await alice('POST', 'vouchers', sale);
  assert.equal(first.status, 201, JSON.stringify(first.data));
  assert.equal((await alice('POST', 'vouchers', sale)).status, 201);

  const unbalanced = { ...sale, entries: [sale.entries[0], { ledgerId: id('Sales'), amount: -1 }] };
  assert.equal((await alice('POST', 'vouchers', unbalanced)).status, 400);
  assert.equal((await alice('POST', 'vouchers', { ...sale, date: '2026-02-30' })).status, 400);

  // Bob cannot see, use, change or delete anything of Alice's.
  assert.equal((await bob('GET', 'books')).data.vouchers.length, 0);
  assert.equal((await bob('POST', 'vouchers', sale)).status, 400);
  assert.equal((await bob('PUT', `vouchers/${first.data.id}`, sale)).status, 404);
  assert.equal((await bob('DELETE', `vouchers/${first.data.id}`)).status, 404);
  assert.equal((await bob('DELETE', `ledgers/${id('Capital')}`)).status, 404);
  assert.equal((await bob('PUT', `ledgers/${id('Cash')}`, { name: 'x', group: 'Loans' })).status, 404);

  const edit = { ...sale, entries: sale.entries.map((e) => ({ ...e, amount: e.amount * 2 })) };
  assert.equal((await alice('PUT', `vouchers/${first.data.id}`, edit)).status, 200);
  books = (await alice('GET', 'books')).data;
  assert.deepEqual(books.vouchers.map((v) => v.number), [1, 2]);
  assert.equal(books.vouchers[0].entries[0].amount, 100_000);

  // The largest allowed voucher (40 lines) keeps every line, in order.
  const many = [
    ...Array.from({ length: 39 }, (_, i) => ({ ledgerId: id('Cash'), amount: i + 1 })),
    { ledgerId: id('Sales'), amount: -780 },
  ];
  const big = await alice('POST', 'vouchers', { ...sale, entries: many });
  assert.equal(big.status, 201, JSON.stringify(big.data));
  const saved = (await alice('GET', 'books')).data.vouchers.find((v) => v.id === big.data.id);
  assert.deepEqual(saved.entries, many);

  assert.equal((await alice('POST', 'ledgers', { name: 'cash', group: 'Loans' })).status, 409);
  assert.equal((await alice('DELETE', `ledgers/${id('Cash')}`)).status, 409);
  assert.equal((await alice('DELETE', `vouchers/${first.data.id}`)).status, 200);

  // Cross-site writes and non-JSON posts are refused.
  assert.equal((await alice('POST', 'vouchers', sale, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await alice('POST', 'vouchers', 'a=1', { 'content-type': 'text/plain' })).status, 415);

  assert.equal((await alice('POST', 'logout', {})).status, 200);
  assert.equal((await alice('GET', 'books')).status, 401);
  assert.equal((await alice('POST', 'login', { email, password: 'wrong-password' })).status, 401);
  assert.equal((await alice('POST', 'login', { email, password })).status, 200);
});

test('repeated wrong passwords are blocked', async () => {
  const anon = client();
  const email = `nobody-${Date.now()}@example.com`;
  const statuses = [];
  for (let i = 0; i < 9; i += 1) statuses.push((await anon('POST', 'login', { email, password: 'guess' })).status);
  assert.deepEqual(statuses, [...Array(8).fill(401), 429]);
});

test('items, GST invoices and user roles', async () => {
  const stamp = Date.now();
  const owner = client();
  const password = 'correct-horse-1';
  await owner('POST', 'signup', { company: 'Shop', email: `shop-${stamp}@example.com`, password });

  const item = await owner('POST', 'items', { name: 'Pen', gst: 18, salePrice: 10_000 });
  assert.equal(item.status, 201, JSON.stringify(item.data));
  const party = await owner('POST', 'ledgers', { name: 'Ravi', group: 'Sundry Debtors', gstin: '27ABCDE1234F1Z5' });
  assert.equal(party.status, 201, JSON.stringify(party.data));

  const body = {
    kind: 'sales',
    date: '2026-12-25',
    partyId: party.data.id,
    lines: [{ itemId: item.data.id, qty: 2.5, rate: 9_999, disc: 0, gst: 18 }],
  };
  const made = await owner('POST', 'invoices', body);
  assert.equal(made.status, 201, JSON.stringify(made.data));
  const edited = await owner('PUT', `invoices/${made.data.id}`, { ...body, interstate: true });
  assert.equal(edited.status, 200, JSON.stringify(edited.data));
  let books = (await owner('GET', 'books')).data;
  assert.equal(books.vouchers.length, 1);
  assert.equal(books.vouchers[0].entries.reduce((t, e) => t + e.amount, 0), 0);
  assert.ok(books.vouchers[0].invoice.igst > 0);
  assert.equal((await owner('DELETE', `items/${item.data.id}`)).status, 409);
  assert.equal((await owner('PUT', `vouchers/${made.data.id}`, { ...books.vouchers[0] })).status, 409);
  assert.equal((await owner('PUT', 'profile', { company: 'Shop 2', gstin: '07ABCDE1234F1Z5' })).status, 200);

  const staff = client();
  const viewer = client();
  const add = (role) => owner('POST', 'members', { email: `${role}-${stamp}@example.com`, password, role });
  const staffId = (await add('staff')).data.id;
  assert.equal((await add('viewer')).status, 201);
  const signIn = (c, role) => c('POST', 'login', { email: `${role}-${stamp}@example.com`, password });
  assert.equal((await signIn(staff, 'staff')).data.user.company, 'Shop 2');
  await signIn(viewer, 'viewer');

  assert.equal((await staff('POST', 'invoices', body)).status, 201);
  assert.equal((await staff('DELETE', `vouchers/${made.data.id}`)).status, 403);
  assert.equal((await staff('GET', 'members')).status, 403);
  assert.equal((await viewer('GET', 'books')).data.vouchers.length, 2);
  assert.equal((await viewer('POST', 'invoices', body)).status, 403);
  assert.equal((await viewer('POST', 'password', { current: password, password: 'another-pass-1' })).status, 200);

  assert.equal((await owner('DELETE', `members/${staffId}`)).status, 200);
  assert.equal((await staff('GET', 'books')).status, 401);
  assert.equal((await owner('DELETE', `vouchers/${made.data.id}`)).status, 200);
});
