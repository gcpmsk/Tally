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
