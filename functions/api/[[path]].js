/**
 * Bahi Khata API — Cloudflare Pages Function, served at /api/*.
 *
 * Needs one D1 binding called `DB` (see docs/CLOUDFLARE.md). Tables are created
 * automatically on first use, so there is no SQL to run by hand.
 *
 * Every user sees only their own books: each query is filtered by user_id.
 * Set the variable ALLOW_SIGNUP=0 to stop new accounts being created.
 */
import { DEFAULT_LEDGERS, GROUPS, MAX_PAISE, VOUCHER_TYPES } from '../../site/books.js';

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

async function currentUser({ db, request, url }) {
  const token = readToken(request, url);
  if (!token) return null;
  return db
    .prepare(
      `SELECT u.id, u.email, u.company FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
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
  return json({ user: { email: user.email, company: user.company } }, 200, {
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
  return { name, group: body.group, opening };
}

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

async function signup(ctx) {
  const { db, env, body, ip } = ctx;
  if (!signupOpen(env)) fail(403, 'Naye account band hain.');
  const company = text(body.company, 'Company ka naam', { max: 80 });
  const email = text(body.email, 'Email', { max: 120 }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Sahi email daalein.');
  const password = typeof body.password === 'string' ? body.password : '';
  if (password.length < 8 || password.length > 128) fail(400, 'Password 8 se 128 akshar ka rakhein.');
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
  const [ledgers, vouchers, entries] = await db.batch([
    db.prepare('SELECT id, name, grp AS "group", opening FROM ledgers WHERE user_id = ? ORDER BY name').bind(user.id),
    db
      .prepare('SELECT id, type, number, date, narration FROM vouchers WHERE user_id = ? ORDER BY date, rowid')
      .bind(user.id),
    db
      .prepare('SELECT voucher_id, ledger_id, amount FROM entries WHERE user_id = ? ORDER BY voucher_id, line')
      .bind(user.id),
  ]);
  const byId = new Map(vouchers.results.map((v) => [v.id, { ...v, entries: [] }]));
  for (const e of entries.results) byId.get(e.voucher_id)?.entries.push({ ledgerId: e.ledger_id, amount: e.amount });
  return json({ ledgers: ledgers.results, vouchers: [...byId.values()] });
}

async function rejectDuplicateName(db, userId, name, exceptId = '') {
  const row = await db
    .prepare('SELECT 1 FROM ledgers WHERE user_id = ? AND name = ? AND id <> ?')
    .bind(userId, name, exceptId)
    .first();
  if (row) fail(409, 'Is naam ka ledger pehle se hai.');
}

async function createLedger({ db, user, body }) {
  const { name, group, opening } = ledgerInput(body);
  await rejectDuplicateName(db, user.id, name);
  const id = crypto.randomUUID();
  await db
    .prepare('INSERT INTO ledgers (id, user_id, name, grp, opening) VALUES (?, ?, ?, ?, ?)')
    .bind(id, user.id, name, group, opening)
    .run();
  return json({ id }, 201);
}

async function updateLedger({ db, user, body, id }) {
  const { name, group, opening } = ledgerInput(body);
  await rejectDuplicateName(db, user.id, name, id);
  const result = await db
    .prepare('UPDATE ledgers SET name = ?, grp = ?, opening = ? WHERE id = ? AND user_id = ?')
    .bind(name, group, opening, id, user.id)
    .run();
  if (!result.meta.changes) fail(404, 'Ledger nahi mila.');
  return json({ ok: true });
}

async function deleteLedger({ db, user, id }) {
  const used = await db.prepare('SELECT 1 FROM entries WHERE ledger_id = ? AND user_id = ?').bind(id, user.id).first();
  if (used) fail(409, 'Is ledger me voucher hain — pehle wo delete karein.');
  const result = await db.prepare('DELETE FROM ledgers WHERE id = ? AND user_id = ?').bind(id, user.id).run();
  if (!result.meta.changes) fail(404, 'Ledger nahi mila.');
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

  await rejectForeignLedgers(db, user.id, entries);

  const id = crypto.randomUUID();
  // batch() is a single transaction: the voucher and all its lines, or nothing.
  await db.batch([
    db
      .prepare(
        `INSERT INTO vouchers (id, user_id, type, number, date, narration)
         SELECT ?1, ?2, ?3, COALESCE(MAX(number), 0) + 1, ?4, ?5 FROM vouchers WHERE user_id = ?2 AND type = ?3`,
      )
      .bind(id, user.id, type, date, narration),
    insertEntries(db, user.id, id, entries),
  ]);
  return json({ id }, 201);
}

async function updateVoucher({ db, user, body, id }) {
  const { date, narration, entries } = voucherInput(body);
  const voucher = await db.prepare('SELECT type FROM vouchers WHERE id = ? AND user_id = ?').bind(id, user.id).first();
  if (!voucher) fail(404, 'Voucher nahi mila.');
  if (voucher.type !== body.type) fail(400, 'Voucher type badla nahi ja sakta.');
  await rejectForeignLedgers(db, user.id, entries);
  await db.batch([
    db.prepare('UPDATE vouchers SET date = ?, narration = ? WHERE id = ? AND user_id = ?').bind(date, narration, id, user.id),
    db.prepare('DELETE FROM entries WHERE voucher_id = ? AND user_id = ?').bind(id, user.id),
    insertEntries(db, user.id, id, entries),
  ]);
  return json({ ok: true });
}

async function deleteVoucher({ db, user, id }) {
  const [, result] = await db.batch([
    db.prepare('DELETE FROM entries WHERE voucher_id = ? AND user_id = ?').bind(id, user.id),
    db.prepare('DELETE FROM vouchers WHERE id = ? AND user_id = ?').bind(id, user.id),
  ]);
  if (!result.meta.changes) fail(404, 'Voucher nahi mila.');
  return json({ ok: true });
}

const PUBLIC_ROUTES = {
  'GET me': async (ctx) => {
    const user = await currentUser(ctx);
    return json({
      user: user ? { email: user.email, company: user.company } : null,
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
};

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
    }
    return await handler(ctx);
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message, code: err.code }, err.status);
    console.error(err);
    return json({ error: 'Server me kuch gadbad hui. Dobara try karein.' }, 500);
  }
}
