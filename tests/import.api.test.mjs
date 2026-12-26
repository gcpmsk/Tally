/** Tally import against a running local server (`npm run dev`). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { upload } from '../site/importer.js';
import { fromTallyXml } from '../site/tally-xml.js';
import { masters, daybook, freight } from './fixtures.mjs';

const BASE = process.env.BASE_URL || 'http://localhost:3000';
let cookie = '';
async function api(method, path, body) {
  const res = await fetch(`${BASE}/api/${path}`, { method, headers: { ...(body && { 'content-type': 'application/json' }), ...(cookie && { cookie }) }, body: body && JSON.stringify(body) });
  cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
  const data = await res.json();
  if (!res.ok) throw new Error(`${res.status} ${data.error}`);
  return data;
}

test('a Tally export uploads in parts and reads back', async () => {
  await api('POST', 'signup', { company: 'T', email: `t-${Date.now()}@example.com`, password: 'password-123' });
  const { data } = fromTallyXml([masters, daybook]);
  // Enough extra vouchers to need several parts.
  const receipt = data.vouchers.find((v) => v.type === 'Receipt');
  for (let i = 0; i < 2500; i += 1) data.vouchers.push({ ...receipt, id: crypto.randomUUID(), number: i + 2 });
  await upload(api, data);
  const books = await api('GET', 'books');
  assert.equal(books.vouchers.length, data.vouchers.length);
  assert.equal(books.ledgers.length, data.ledgers.length);
  assert.equal(books.items[0].openingLots, undefined);
  assert.equal(books.vouchers.find((v) => v.invoice).invoice.total, 2360);
  await assert.rejects(upload(api, data), /409/);
});

test('a Tally item bill can be altered and keeps its freight', async () => {
  await api('POST', 'signup', { company: 'T', email: `e-${Date.now()}@example.com`, password: 'password-123' });
  await upload(api, fromTallyXml([masters, freight]).data);
  const before = await api('GET', 'books');
  const sale = before.vouchers.find((v) => v.invoice);
  const inv = sale.invoice;
  await api('PUT', `invoices/${sale.id}`, { kind: inv.kind, date: sale.date, partyId: inv.party.id, narration: '', ref: inv.ref, lines: inv.lines.map((l) => ({ ...l, qty: 3 })) });
  const after = await api('GET', 'books');
  const saved = after.vouchers.find((v) => v.id === sale.id);
  assert.equal(saved.invoice.total, 3500);
  const freightId = after.ledgers.find((l) => l.name === 'Freight').id;
  assert.equal(saved.entries.find((e) => e.ledgerId === freightId).amount, -500);
  assert.equal(after.ledgers.length, before.ledgers.length);
});
