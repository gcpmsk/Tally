/**
 * Bahi Khata API — Cloudflare Pages Function, served at /api/*.
 *
 * Needs one D1 binding called `DB` (see docs/CLOUDFLARE.md). Tables are created
 * automatically on first use, so there is no SQL to run by hand.
 *
 * Every user sees only their own books: each query is filtered by user_id.
 * Set the variable ALLOW_SIGNUP=0 to stop new accounts being created.
 */
import {
  DEFAULT_LEDGERS,
  GROUPS,
  GSTIN_PATTERN,
  INVOICE_KINDS,
  MAX_PAISE,
  VOUCHER_TYPES,
  computeInvoice,
} from '../../site/books.js';

const SESSION_SECONDS = 7 * 24 * 60 * 60;
const PBKDF2_ITERATIONS = 100_000; // the highest value Workers accepts

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
     id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, company TEXT NOT NULL,
     pw_hash TEXT NOT NULL, pw_salt TEXT NOT NULL, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (
     token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ledgers (
     id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
     name TEXT NOT NULL COLLATE NOCASE, grp TEXT NOT NULL, opening INTEGER NOT NULL DEFAULT 0,
     UNIQUE (user_id, name))`,
  `CREATE TABLE IF NOT EXISTS vouchers (
     id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), type TEXT NOT NULL,
     number INTEGER NOT NULL, date TEXT NOT NULL, narration TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS entries (
     voucher_id TEXT NOT NULL REFERENCES vouchers(id), user_id TEXT NOT NULL,
     line INTEGER NOT NULL, ledger_id TEXT NOT NULL REFERENCES ledgers(id), amount INTEGER NOT NULL,
     PRIMARY KEY (voucher_id, line))`,
  `CREATE TABLE IF NOT EXISTS attempts (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL)`,
  // user_id below is the company owner's id; members share the owner's books.
  `CREATE TABLE IF NOT EXISTS members (
     user_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, role TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS items (
     id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE, data TEXT NOT NULL,
     UNIQUE (user_id, name))`,
  'CREATE TABLE IF NOT EXISTS invoices (voucher_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, data TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS ledger_info (ledger_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, gstin TEXT NOT NULL, address TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS profiles (user_id TEXT PRIMARY KEY, gstin TEXT NOT NULL, address TEXT NOT NULL, phone TEXT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS idx_vouchers_user ON vouchers(user_id, date)',
  'CREATE INDEX IF NOT EXISTS idx_entries_user ON entries(user_id)',
  'CREATE INDEX IF NOT EXISTS idx_entries_ledger ON entries(ledger_id)',
];

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const fail = (status, message, code) => {
  throw new HttpError(status, message, code);
};

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...headers,
    },
  });
}

let schemaReady = null;
function ensureSchema(db) {
  schemaReady ??= db.batch(SCHEMA.map((sql) => db.prepare(sql))).catch((err) => {
    schemaReady = null;
    throw err;
  });
  return schemaReady;
}

/* ── crypto ──────────────────────────────────────────────── */

const encoder = new TextEncoder();
const toHex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (text) => Uint8Array.from(text.match(/../g), (h) => parseInt(h, 16));
const randomHex = (bytes) => toHex(crypto.getRandomValues(new Uint8Array(bytes)));
const sha256 = async (text) => toHex(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
const now = () => Math.floor(Date.now() / 1000);

async function hashPassword(password, saltHex) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(saltHex), iterations: PBKDF2_ITERATIONS },
    key,
    256,
  );
  return toHex(bits);
}

function safeEqual(a, b) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/* ── sessions ────────────────────────────────────────────── */

// The __Host- prefix needs HTTPS; plain http is only used for local development.
const cookieName = (url) => (url.protocol === 'https:' ? '__Host-bk' : 'bk');

function sessionCookie(url, value, maxAge) {
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${cookieName(url)}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

function readToken(request, url) {
  const prefix = `${cookieName(url)}=`;
  const cookie = (request.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(prefix));
  return cookie ? cookie.slice(prefix.length) : '';
}

/** `books` is whose data this login works on; `role` is what it may do there. */
const USER_SQL = `SELECT u.id, u.email, COALESCE(o.company, u.company) AS company,
    COALESCE(m.owner_id, u.id) AS books, COALESCE(m.role, 'owner') AS role
  FROM users u LEFT JOIN members m ON m.user_id = u.id LEFT JOIN users o ON o.id = m.owner_id`;

const publicUser = ({ email, company, role }) => ({ email, company, role });

async function currentUser({ db, request, url }) {
  const token = readToken(request, url);
  if (!token) return null;
  return db
    .prepare(`${USER_SQL} JOIN sessions s ON s.user_id = u.id WHERE s.token_hash = ? AND s.expires_at > ?`)
    .bind(await sha256(token), now())
    .first();
}

async function startSession({ db, url }, user) {
  const token = randomHex(32);
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now()),
    db.prepare('DELETE FROM attempts WHERE reset_at <= ?').bind(now()),
    db
      .prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .bind(await sha256(token), user.id, now() + SESSION_SECONDS),
  ]);
  const full = await db.prepare(`${USER_SQL} WHERE u.id = ?`).bind(user.id).first();
  return json({ user: publicUser(full) }, 200, {
    'set-cookie': sessionCookie(url, token, SESSION_SECONDS),
  });
}

/** Count an attempt and refuse once `limit` is passed within the window. */
async function throttle(db, key, limit, windowSeconds) {
  const time = now();
  const row = await db
    .prepare(
      `INSERT INTO attempts (key, count, reset_at) VALUES (?1, 1, ?2)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN reset_at <= ?3 THEN 1 ELSE count + 1 END,
         reset_at = CASE WHEN reset_at <= ?3 THEN ?2 ELSE reset_at END
       RETURNING count`,
    )
    .bind(key, time + windowSeconds, time)
    .first();
  if (row.count > limit) fail(429, 'Bahut zyada koshish ho gayi. Thodi der baad try karein.');
}

/* ── validation ──────────────────────────────────────────── */

function text(value, label, { min = 1, max = 100 } = {}) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (clean.length < min) fail(400, min > 1 ? `${label} kam se kam ${min} akshar ka ho.` : `${label} zaroori hai.`);
  if (clean.length > max) fail(400, `${label} bahut lamba hai (max ${max}).`);
  return clean;
}

function ledgerInput(body) {
  const name = text(body.name, 'Ledger ka naam', { max: 80 });
  if (!Object.hasOwn(GROUPS, body.group)) fail(400, 'Sahi group chunein.');
  const opening = body.opening ?? 0;
  if (!Number.isSafeInteger(opening) || Math.abs(opening) > MAX_PAISE) fail(400, 'Opening balance galat hai.');
  return { name, group: body.group, opening, ...contactInput(body) };
}

function contactInput(body) {
  const gstin = text(body.gstin ?? '', 'GSTIN', { min: 0, max: 15 }).toUpperCase();
  if (gstin && !GSTIN_PATTERN.test(gstin)) fail(400, 'GSTIN 15 akshar ka sahi format me daalein.');
  return { gstin, address: text(body.address ?? '', 'Address', { min: 0, max: 300 }) };
}

const saveLedgerInfo = (db, userId, id, { gstin, address }) =>
  db
    .prepare('INSERT OR REPLACE INTO ledger_info (ledger_id, user_id, gstin, address) VALUES (?, ?, ?, ?)')
    .bind(id, userId, gstin, address);

function isRealDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

function voucherInput(body) {
  if (!VOUCHER_TYPES.includes(body.type)) fail(400, 'Voucher type galat hai.');
  if (!isRealDate(body.date)) fail(400, 'Tarikh galat hai.');
  const narration = text(body.narration ?? '', 'Narration', { min: 0, max: 500 });
  const { entries } = body;
  if (!Array.isArray(entries) || entries.length < 2 || entries.length > 40) {
    fail(400, 'Voucher me 2 se 40 lines honi chahiye.');
  }
  let total = 0;
  for (const e of entries) {
    if (typeof e?.ledgerId !== 'string') fail(400, 'Har line me ledger chunein.');
    if (!Number.isSafeInteger(e.amount) || e.amount === 0 || Math.abs(e.amount) > MAX_PAISE) {
      fail(400, 'Har line me sahi amount daalein.');
    }
    total += e.amount;
  }
  if (total !== 0) fail(400, 'Debit aur Credit barabar hone chahiye.');
  return { type: body.type, date: body.date, narration, entries };
}

/* ── routes ──────────────────────────────────────────────── */

const signupOpen = (env) => env.ALLOW_SIGNUP !== '0';

function emailInput(value) {
  const email = text(value, 'Email', { max: 120 }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Sahi email daalein.');
  return email;
}

function passwordInput(value) {
  const password = typeof value === 'string' ? value : '';
  if (password.length < 8 || password.length > 128) fail(400, 'Password 8 se 128 akshar ka rakhein.');
  return password;
}

async function signup(ctx) {
  const { db, env, body, ip } = ctx;
  if (!signupOpen(env)) fail(403, 'Naye account band hain.');
  const company = text(body.company, 'Company ka naam', { max: 80 });
  const email = emailInput(body.email);
  const password = passwordInput(body.password);
  await throttle(db, `signup:${ip}`, 10, 60 * 60);

  if (await db.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first()) {
    fail(409, 'Is email se account pehle se hai. Login karein.');
  }
  const user = { id: crypto.randomUUID(), email, company };
  const salt = randomHex(16);
  await db.batch([
    db
      .prepare('INSERT INTO users (id, email, company, pw_hash, pw_salt, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(user.id, email, company, await hashPassword(password, salt), salt, now()),
    ...DEFAULT_LEDGERS.map(([name, group]) =>
      db
        .prepare('INSERT INTO ledgers (id, user_id, name, grp) VALUES (?, ?, ?, ?)')
        .bind(crypto.randomUUID(), user.id, name, group),
    ),
  ]);
  return startSession(ctx, user);
}

async function login(ctx) {
  const { db, body, ip } = ctx;
  const email = text(body.email, 'Email', { max: 120 }).toLowerCase();
  const password = typeof body.password === 'string' ? body.password.slice(0, 128) : '';
  const key = `login:${ip}:${email}`;
  await throttle(db, key, 8, 15 * 60);

  const user = await db.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
  // Hash even for unknown emails so response time does not reveal which exist.
  const hash = await hashPassword(password, user?.pw_salt ?? '00'.repeat(16));
  if (!user || !safeEqual(hash, user.pw_hash)) fail(401, 'Email ya password galat hai.');

  await db.prepare('DELETE FROM attempts WHERE key = ?').bind(key).run();
  return startSession(ctx, user);
}

async function logout({ db, request, url }) {
  const token = readToken(request, url);
  if (token) await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  return json({ ok: true }, 200, { 'set-cookie': sessionCookie(url, '', 0) });
}

async function getBooks({ db, user }) {
  const books = user.books;
  const [ledgers, vouchers, entries, invoices, items, profile] = await db.batch([
    db
      .prepare(
        `SELECT l.id, l.name, l.grp AS "group", l.opening, COALESCE(i.gstin, '') AS gstin, COALESCE(i.address, '') AS address
         FROM ledgers l LEFT JOIN ledger_info i ON i.ledger_id = l.id WHERE l.user_id = ? ORDER BY l.name`,
      )
      .bind(books),
    db.prepare('SELECT id, type, number, date, narration FROM vouchers WHERE user_id = ? ORDER BY date, rowid').bind(books),
    db.prepare('SELECT voucher_id, ledger_id, amount FROM entries WHERE user_id = ? ORDER BY voucher_id, line').bind(books),
    db.prepare('SELECT voucher_id, data FROM invoices WHERE user_id = ?').bind(books),
    db.prepare('SELECT id, name, data FROM items WHERE user_id = ? ORDER BY name').bind(books),
    db.prepare('SELECT gstin, address, phone FROM profiles WHERE user_id = ?').bind(books),
  ]);
  const byId = new Map(vouchers.results.map((v) => [v.id, { ...v, entries: [] }]));
  for (const e of entries.results) byId.get(e.voucher_id)?.entries.push({ ledgerId: e.ledger_id, amount: e.amount });
  for (const i of invoices.results) {
    const voucher = byId.get(i.voucher_id);
    if (voucher) voucher.invoice = JSON.parse(i.data);
  }
  return json({
    ledgers: ledgers.results,
    vouchers: [...byId.values()],
    items: items.results.map((i) => ({ ...JSON.parse(i.data), id: i.id, name: i.name })),
    profile: profile.results[0] ?? { gstin: '', address: '', phone: '' },
  });
}

async function rejectDuplicateName(db, userId, name, exceptId = '') {
  const row = await db
    .prepare('SELECT 1 FROM ledgers WHERE user_id = ? AND name = ? AND id <> ?')
    .bind(userId, name, exceptId)
    .first();
  if (row) fail(409, 'Is naam ka ledger pehle se hai.');
}

async function createLedger({ db, user, body }) {
  const { name, group, opening, ...contact } = ledgerInput(body);
  await rejectDuplicateName(db, user.books, name);
  const id = crypto.randomUUID();
  await db
    .prepare('INSERT INTO ledgers (id, user_id, name, grp, opening) VALUES (?, ?, ?, ?, ?)')
    .bind(id, user.books, name, group, opening)
    .run();
  await saveLedgerInfo(db, user.books, id, contact).run();
  return json({ id }, 201);
}

async function updateLedger({ db, user, body, id }) {
  const { name, group, opening, ...contact } = ledgerInput(body);
  await rejectDuplicateName(db, user.books, name, id);
  const result = await db
    .prepare('UPDATE ledgers SET name = ?, grp = ?, opening = ? WHERE id = ? AND user_id = ?')
    .bind(name, group, opening, id, user.books)
    .run();
  if (!result.meta.changes) fail(404, 'Ledger nahi mila.');
  await saveLedgerInfo(db, user.books, id, contact).run();
  return json({ ok: true });
}

async function deleteLedger({ db, user, id }) {
  const used = await db.prepare('SELECT 1 FROM entries WHERE ledger_id = ? AND user_id = ?').bind(id, user.books).first();
  if (used) fail(409, 'Is ledger me voucher hain — pehle wo delete karein.');
  const result = await db.prepare('DELETE FROM ledgers WHERE id = ? AND user_id = ?').bind(id, user.books).run();
  if (!result.meta.changes) fail(404, 'Ledger nahi mila.');
  await db.prepare('DELETE FROM ledger_info WHERE ledger_id = ? AND user_id = ?').bind(id, user.books).run();
  return json({ ok: true });
}

/** A voucher may only use the signed-in user's own ledgers. */
async function rejectForeignLedgers(db, userId, entries) {
  const own = await db.prepare('SELECT id FROM ledgers WHERE user_id = ?').bind(userId).all();
  const ids = new Set(own.results.map((l) => l.id));
  if (entries.some((e) => !ids.has(e.ledgerId))) fail(400, 'Ledger nahi mila.');
}

/** All lines in one statement, to stay within D1's per-request query limit. */
const insertEntries = (db, userId, voucherId, entries) =>
  db
    .prepare(
      `INSERT INTO entries (voucher_id, user_id, line, ledger_id, amount)
       SELECT ?1, ?2, key, json_extract(value, '$.ledgerId'), json_extract(value, '$.amount') FROM json_each(?3)`,
    )
    .bind(voucherId, userId, JSON.stringify(entries));

async function createVoucher({ db, user, body }) {
  const { type, date, narration, entries } = voucherInput(body);

  await rejectForeignLedgers(db, user.books, entries);

  const id = crypto.randomUUID();
  // batch() is a single transaction: the voucher and all its lines, or nothing.
  await db.batch([
    db
      .prepare(
        `INSERT INTO vouchers (id, user_id, type, number, date, narration)
         SELECT ?1, ?2, ?3, COALESCE(MAX(number), 0) + 1, ?4, ?5 FROM vouchers WHERE user_id = ?2 AND type = ?3`,
      )
      .bind(id, user.books, type, date, narration),
    insertEntries(db, user.books, id, entries),
  ]);
  return json({ id }, 201);
}

async function updateVoucher({ db, user, body, id }) {
  const { date, narration, entries } = voucherInput(body);
  const voucher = await db.prepare('SELECT type FROM vouchers WHERE id = ? AND user_id = ?').bind(id, user.books).first();
  if (!voucher) fail(404, 'Voucher nahi mila.');
  if (voucher.type !== body.type) fail(400, 'Voucher type badla nahi ja sakta.');
  if (await db.prepare('SELECT 1 FROM invoices WHERE voucher_id = ?').bind(id).first()) {
    fail(409, 'Ye invoice hai — ise invoice screen se badlein.');
  }
  await rejectForeignLedgers(db, user.books, entries);
  await db.batch([
    db.prepare('UPDATE vouchers SET date = ?, narration = ? WHERE id = ? AND user_id = ?').bind(date, narration, id, user.books),
    db.prepare('DELETE FROM entries WHERE voucher_id = ? AND user_id = ?').bind(id, user.books),
    insertEntries(db, user.books, id, entries),
  ]);
  return json({ ok: true });
}

async function deleteVoucher({ db, user, id }) {
  const [, , result] = await db.batch([
    db.prepare('DELETE FROM invoices WHERE voucher_id = ? AND user_id = ?').bind(id, user.books),
    db.prepare('DELETE FROM entries WHERE voucher_id = ? AND user_id = ?').bind(id, user.books),
    db.prepare('DELETE FROM vouchers WHERE id = ? AND user_id = ?').bind(id, user.books),
  ]);
  if (!result.meta.changes) fail(404, 'Voucher nahi mila.');
  return json({ ok: true });
}

/* ── items ───────────────────────────────────────────────── */

const isMoney = (n) => Number.isSafeInteger(n) && n >= 0 && n <= MAX_PAISE;
const isQty = (n) => Number.isFinite(n) && n >= 0 && n <= 1e9 && Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-4;
const isPercent = (n) => Number.isFinite(n) && n >= 0 && n <= 100;

function itemInput(body) {
  const name = text(body.name, 'Item ka naam', { max: 80 });
  const data = {
    unit: text(body.unit ?? 'Nos', 'Unit', { max: 10 }),
    hsn: text(body.hsn ?? '', 'HSN', { min: 0, max: 8 }),
    gst: body.gst ?? 0,
    salePrice: body.salePrice ?? 0,
    purchasePrice: body.purchasePrice ?? 0,
    openingQty: body.openingQty ?? 0,
    openingRate: body.openingRate ?? 0,
    reorder: body.reorder ?? 0,
  };
  if (!isPercent(data.gst)) fail(400, 'GST % galat hai.');
  if (![data.salePrice, data.purchasePrice, data.openingRate].every(isMoney)) fail(400, 'Rate galat hai.');
  if (![data.openingQty, data.reorder].every(isQty)) fail(400, 'Quantity galat hai.');
  return { name, data: JSON.stringify(data) };
}

async function saveItem({ db, user, body, id }) {
  const { name, data } = itemInput(body);
  const clash = await db
    .prepare('SELECT 1 FROM items WHERE user_id = ? AND name = ? AND id <> ?')
    .bind(user.books, name, id ?? '')
    .first();
  if (clash) fail(409, 'Is naam ka item pehle se hai.');
  if (!id) {
    const newId = crypto.randomUUID();
    await db.prepare('INSERT INTO items (id, user_id, name, data) VALUES (?, ?, ?, ?)').bind(newId, user.books, name, data).run();
    return json({ id: newId }, 201);
  }
  const result = await db
    .prepare('UPDATE items SET name = ?, data = ? WHERE id = ? AND user_id = ?')
    .bind(name, data, id, user.books)
    .run();
  if (!result.meta.changes) fail(404, 'Item nahi mila.');
  return json({ ok: true });
}

async function deleteItem({ db, user, id }) {
  const used = await db
    .prepare(
      `SELECT 1 FROM invoices, json_each(invoices.data, '$.lines') AS line
       WHERE invoices.user_id = ? AND json_extract(line.value, '$.itemId') = ?`,
    )
    .bind(user.books, id)
    .first();
  if (used) fail(409, 'Ye item invoice me use hua hai.');
  const result = await db.prepare('DELETE FROM items WHERE id = ? AND user_id = ?').bind(id, user.books).run();
  if (!result.meta.changes) fail(404, 'Item nahi mila.');
  return json({ ok: true });
}

/* ── invoices ────────────────────────────────────────────── */

/** Validate an invoice and recompute every amount here, never trusting the browser's. */
async function invoiceInput({ db, user, body }) {
  if (!Object.hasOwn(INVOICE_KINDS, body.kind)) fail(400, 'Invoice type galat hai.');
  const kind = INVOICE_KINDS[body.kind];
  if (!isRealDate(body.date)) fail(400, 'Tarikh galat hai.');
  const narration = text(body.narration ?? '', 'Narration', { min: 0, max: 500 });
  const ref = text(body.ref ?? '', 'Bill number', { min: 0, max: 40 });
  if (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 40) fail(400, '1 se 40 item daalein.');

  const party = await db
    .prepare(
      `SELECT l.id, l.name, COALESCE(i.gstin, '') AS gstin, COALESCE(i.address, '') AS address
       FROM ledgers l LEFT JOIN ledger_info i ON i.ledger_id = l.id WHERE l.id = ? AND l.user_id = ?`,
    )
    .bind(String(body.partyId ?? ''), user.books)
    .first();
  if (!party) fail(400, 'Party chunein.');

  const found = await db.prepare('SELECT id, name, data FROM items WHERE user_id = ?').bind(user.books).all();
  const items = new Map(found.results.map((i) => [i.id, i]));
  const lines = body.lines.map((l) => {
    const item = items.get(l?.itemId);
    if (!item) fail(400, 'Har line me item chunein.');
    const disc = l.disc ?? 0;
    if (!isQty(l.qty) || l.qty === 0 || !isMoney(l.rate) || !isPercent(disc) || !isPercent(l.gst)) {
      fail(400, 'Quantity, rate, discount aur GST sahi daalein.');
    }
    const { hsn, unit } = JSON.parse(item.data);
    return { itemId: item.id, name: item.name, hsn, unit, qty: l.qty, rate: l.rate, disc, gst: l.gst };
  });
  const totals = computeInvoice(lines, body.interstate === true);
  if (totals.total <= 0 || totals.total > MAX_PAISE) fail(400, 'Invoice total galat hai.');
  const invoice = { kind: body.kind, party, ref, interstate: body.interstate === true, ...totals };
  return { kind, date: body.date, narration, invoice };
}

/** Find a ledger by name, creating it on first use. */
async function namedLedger(db, userId, name, group) {
  await db
    .prepare('INSERT OR IGNORE INTO ledgers (id, user_id, name, grp) VALUES (?, ?, ?, ?)')
    .bind(crypto.randomUUID(), userId, name, group)
    .run();
  return (await db.prepare('SELECT id FROM ledgers WHERE user_id = ? AND name = ?').bind(userId, name).first()).id;
}

/** The double entry behind an invoice. */
async function invoiceEntries(db, userId, kind, invoice) {
  const side = kind.partyDr ? 1 : -1;
  const entries = [{ ledgerId: invoice.party.id, amount: side * invoice.total }];
  const post = async (name, group, amount) => {
    if (amount) entries.push({ ledgerId: await namedLedger(db, userId, name, group), amount });
  };
  await post(kind.ledger, kind.group, -side * invoice.taxable);
  for (const tax of ['cgst', 'sgst', 'igst']) {
    await post(`${kind.tax} ${tax.toUpperCase()}`, 'Duties & Taxes', -side * invoice[tax]);
  }
  await post('Round Off', 'Indirect Expenses', -side * invoice.roundOff);
  return entries;
}

async function saveInvoice(ctx) {
  const { db, user, id } = ctx;
  const { kind, date, narration, invoice } = await invoiceInput(ctx);
  if (id) {
    const old = await db.prepare('SELECT type FROM vouchers WHERE id = ? AND user_id = ?').bind(id, user.books).first();
    if (!old) fail(404, 'Invoice nahi mila.');
    if (old.type !== kind.type) fail(400, 'Invoice type badla nahi ja sakta.');
  }
  const voucherId = id ?? crypto.randomUUID();
  const entries = await invoiceEntries(db, user.books, kind, invoice);
  const header = id
    ? db.prepare('UPDATE vouchers SET date = ?, narration = ? WHERE id = ? AND user_id = ?').bind(date, narration, id, user.books)
    : db
        .prepare(
          `INSERT INTO vouchers (id, user_id, type, number, date, narration)
           SELECT ?1, ?2, ?3, COALESCE(MAX(number), 0) + 1, ?4, ?5 FROM vouchers WHERE user_id = ?2 AND type = ?3`,
        )
        .bind(voucherId, user.books, kind.type, date, narration);
  await db.batch([
    header,
    db.prepare('DELETE FROM entries WHERE voucher_id = ? AND user_id = ?').bind(voucherId, user.books),
    insertEntries(db, user.books, voucherId, entries),
    db
      .prepare('INSERT OR REPLACE INTO invoices (voucher_id, user_id, data) VALUES (?, ?, ?)')
      .bind(voucherId, user.books, JSON.stringify(invoice)),
  ]);
  return json({ id: voucherId }, id ? 200 : 201);
}

/* ── company, users, password ────────────────────────────── */

async function saveProfile({ db, user, body }) {
  const { gstin, address } = contactInput(body);
  const phone = text(body.phone ?? '', 'Phone', { min: 0, max: 30 });
  const company = text(body.company, 'Company ka naam', { max: 80 });
  await db.batch([
    db.prepare('UPDATE users SET company = ? WHERE id = ?').bind(company, user.books),
    db
      .prepare('INSERT OR REPLACE INTO profiles (user_id, gstin, address, phone) VALUES (?, ?, ?, ?)')
      .bind(user.books, gstin, address, phone),
  ]);
  return json({ ok: true });
}

async function listMembers({ db, user }) {
  const rows = await db
    .prepare('SELECT u.id, u.email, m.role FROM members m JOIN users u ON u.id = m.user_id WHERE m.owner_id = ? ORDER BY u.email')
    .bind(user.books)
    .all();
  return json({ members: rows.results });
}

async function createMember({ db, user, body }) {
  const email = emailInput(body.email);
  const password = passwordInput(body.password);
  if (!['staff', 'viewer'].includes(body.role)) fail(400, 'Role galat hai.');
  if (await db.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first()) fail(409, 'Is email se account pehle se hai.');
  const id = crypto.randomUUID();
  const salt = randomHex(16);
  await db.batch([
    db
      .prepare('INSERT INTO users (id, email, company, pw_hash, pw_salt, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, email, user.company, await hashPassword(password, salt), salt, now()),
    db.prepare('INSERT INTO members (user_id, owner_id, role) VALUES (?, ?, ?)').bind(id, user.books, body.role),
  ]);
  return json({ id }, 201);
}

async function deleteMember({ db, user, id }) {
  const member = await db.prepare('SELECT 1 FROM members WHERE user_id = ? AND owner_id = ?').bind(id, user.books).first();
  if (!member) fail(404, 'User nahi mila.');
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
    db.prepare('DELETE FROM members WHERE user_id = ?').bind(id),
    db.prepare('DELETE FROM users WHERE id = ?').bind(id),
  ]);
  return json({ ok: true });
}

async function changePassword({ db, user, body, request, url }) {
  const next = passwordInput(body.password);
  await throttle(db, `password:${user.id}`, 8, 15 * 60);
  const row = await db.prepare('SELECT pw_hash, pw_salt FROM users WHERE id = ?').bind(user.id).first();
  const current = typeof body.current === 'string' ? body.current.slice(0, 128) : '';
  if (!safeEqual(await hashPassword(current, row.pw_salt), row.pw_hash)) fail(403, 'Purana password galat hai.');
  const salt = randomHex(16);
  await db.batch([
    db.prepare('UPDATE users SET pw_hash = ?, pw_salt = ? WHERE id = ?').bind(await hashPassword(next, salt), salt, user.id),
    // Sign out every other device.
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').bind(user.id, await sha256(readToken(request, url))),
  ]);
  return json({ ok: true });
}

const PUBLIC_ROUTES = {
  'GET me': async (ctx) => {
    const user = await currentUser(ctx);
    return json({
      user: user ? publicUser(user) : null,
      signupOpen: signupOpen(ctx.env),
    });
  },
  'POST signup': signup,
  'POST login': login,
  'POST logout': logout,
};

const PRIVATE_ROUTES = {
  'GET books': getBooks,
  'POST ledgers': createLedger,
  'PUT ledgers/:id': updateLedger,
  'DELETE ledgers/:id': deleteLedger,
  'POST vouchers': createVoucher,
  'PUT vouchers/:id': updateVoucher,
  'DELETE vouchers/:id': deleteVoucher,
  'POST items': saveItem,
  'PUT items/:id': saveItem,
  'DELETE items/:id': deleteItem,
  'POST invoices': saveInvoice,
  'PUT invoices/:id': saveInvoice,
  'PUT profile': saveProfile,
  'GET members': listMembers,
  'POST members': createMember,
  'DELETE members/:id': deleteMember,
  'POST password': changePassword,
};

/** Owner: everything. Staff: enter and edit. Viewer: read only. */
function authorize(role, method, resource) {
  if (resource === 'password') return;
  const ownerOnly = resource === 'members' || resource === 'profile' || method === 'DELETE';
  if (role !== 'owner' && (ownerOnly || (role !== 'staff' && method !== 'GET'))) fail(403, 'Aapko iski permission nahi hai.');
}

export async function onRequest({ request, env }) {
  try {
    if (!env.DB) fail(503, 'Database (D1) abhi connect nahi hai.', 'db_not_connected');

    const url = new URL(request.url);
    const [resource = '', id, extra] = url.pathname.replace(/^\/api\/?/, '').split('/');
    const key = `${request.method} ${resource}${id ? '/:id' : ''}`;
    const handler = extra === undefined ? (PUBLIC_ROUTES[key] ?? PRIVATE_ROUTES[key]) : undefined;
    if (!handler) fail(404, 'Not found');

    const ctx = { request, env, url, id, db: env.DB, body: {}, ip: request.headers.get('cf-connecting-ip') || 'local' };

    if (request.method !== 'GET') {
      // CSRF: only our own pages may change data.
      const origin = request.headers.get('origin');
      if (origin && origin !== url.origin) fail(403, 'Request allowed nahi hai.');
    }
    if (request.method === 'POST' || request.method === 'PUT') {
      if (!request.headers.get('content-type')?.startsWith('application/json')) fail(415, 'JSON chahiye.');
      const raw = await request.text();
      if (raw.length > 20_000) fail(413, 'Request bahut badi hai.');
      try {
        ctx.body = JSON.parse(raw);
      } catch {
        fail(400, 'JSON galat hai.');
      }
      if (!ctx.body || typeof ctx.body !== 'object') fail(400, 'JSON galat hai.');
    }

    await ensureSchema(env.DB);

    if (PRIVATE_ROUTES[key]) {
      ctx.user = await currentUser(ctx);
      if (!ctx.user) fail(401, 'Pehle login karein.');
      authorize(ctx.user.role, request.method, resource);
    }
    return await handler(ctx);
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message, code: err.code }, err.status);
    console.error(err);
    return json({ error: 'Server me kuch gadbad hui. Dobara try karein.' }, 500);
  }
}
