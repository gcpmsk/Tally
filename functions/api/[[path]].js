import { tdsDue } from '../../site/more-logic.js';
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
  unbilled,
  DEFAULT_LEDGERS,
  DOC_TYPES,
  GROUPS,
  GSTIN_PATTERN,
  INVOICE_KINDS,
  MAX_PAISE,
  VOUCHER_TYPES,
  acctEntries,
  billsProblem,
  computeAcctInvoice,
  computeInvoice,
  computeManufacture,
  rootGroup,
  series,
  voucherProblem,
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
  `CREATE TABLE IF NOT EXISTS masters (
     id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE, data TEXT NOT NULL,
     UNIQUE (user_id, kind, name))`,
  'CREATE TABLE IF NOT EXISTS voucher_meta (voucher_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, data TEXT NOT NULL)',
  // Each extra company has its own row in users (which cannot log in).
  'CREATE TABLE IF NOT EXISTS companies (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS audit (user_id TEXT NOT NULL, at INTEGER NOT NULL, email TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL)',
  // What one member may not use: { types: [voucher types], views: [screens] }.
  'CREATE TABLE IF NOT EXISTS rights (user_id TEXT PRIMARY KEY, data TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS imports (user_id TEXT PRIMARY KEY, at INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS idx_audit_user ON audit(user_id, at)',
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
  schemaReady ??= db.batch(SCHEMA.map((sql) => db.prepare(sql)))
    // Place of a voucher within its day, set only by Insert (Alt+I). Fails harmlessly once the column exists.
    .then(() => db.prepare('ALTER TABLE vouchers ADD COLUMN seq REAL').run().catch(() => {}))
    .catch((err) => {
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
    COALESCE(m.owner_id, u.id) AS books, COALESCE(m.role, 'owner') AS role, r.data AS rights
  FROM users u LEFT JOIN members m ON m.user_id = u.id LEFT JOIN rights r ON r.user_id = u.id LEFT JOIN users o ON o.id = m.owner_id`;

const publicUser = ({ email, company, role, rights }) => ({ email, company, role: role === 'auditor' ? 'viewer' : role, auditor: role === 'auditor', rights: JSON.parse(rights || '{}') });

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
  const name = text(body.name, 'Ledger ka naam', { max: 200 });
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

/** Party and bank details kept beside a ledger (master kind `ledgerx`, named by the ledger id). */
const DETAIL_TEXT = ['subGroup', 'state', 'country', 'regType', 'phone', 'whatsapp', 'email', 'pan', 'bank', 'account', 'ifsc', 'tdsNature', 'tcsNature', 'priceLevel', 'contact'];
const DETAIL_NUMBERS = ['creditDays', 'creditLimit', 'interest'];

function custom(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || JSON.stringify(value).length > 12000 ||
      Object.values(value).some(v => typeof v !== 'string' || v.length > 200)) fail(400, 'Invalid custom fields');
  return value;
}

function detailsInput(value) {
  const out = {};
  if (!value || typeof value !== 'object') return out;
  for (const key of DETAIL_TEXT) if (key in value) out[key] = text(value[key] ?? '', 'Details', { min: 0, max: 120 });
  for (const key of DETAIL_NUMBERS) {
    if (!(key in value)) continue;
    const n = Number(value[key] || 0);
    if (!Number.isFinite(n) || n < 0 || n > MAX_PAISE) fail(400, 'Credit limit / period / interest me sahi number daalein.');
    out[key] = n;
  }
  if (value.custom) out.custom = custom(value.custom);
  if ('billWise' in value) out.billWise = value.billWise === true;
  return out;
}

const groupMasters = async (db, books) =>
  (await db.prepare("SELECT id, name, data FROM masters WHERE user_id = ? AND kind = 'group'").bind(books).all()).results.map((m) => ({ kind: 'group', id: m.id, name: m.name, data: JSON.parse(m.data) }));

/** A ledger may sit under the user's own group: it is stored under that group's predefined root, with the group as its sub-group. */
async function ledgerBody(db, books, body) {
  const details = detailsInput(body.details);
  const billWise = (root) => ('billWise' in details ? { billWise: details.billWise === ['Sundry Debtors', 'Sundry Creditors'].includes(root) ? null : details.billWise } : {});
  if (Object.hasOwn(GROUPS, body.group)) return { ...body, details: { ...details, ...billWise(body.group), subGroup: '' } };
  const groups = await groupMasters(db, books);
  const own = groups.find((g) => g.name.toLowerCase() === String(body.group ?? '').toLowerCase());
  const root = own && rootGroup(own.name, groups);
  if (!root) fail(400, 'Sahi group chunein.');
  return { ...body, group: root, details: { ...details, ...billWise(root), subGroup: own.name } };
}

/** Merge the details into what is already kept (opening bills stay); empty values are dropped. */
async function saveDetails(db, books, id, details) {
  const row = await db.prepare("SELECT data FROM masters WHERE user_id = ? AND kind = 'ledgerx' AND name = ?").bind(books, id).first();
  const merged = Object.fromEntries(Object.entries({ ...(row && JSON.parse(row.data)), ...details }).filter(([k, v]) => (k === 'billWise' ? typeof v === 'boolean' : Array.isArray(v) ? v.length : v)));
  if (!Object.keys(merged).length) {
    if (row) await db.prepare("DELETE FROM masters WHERE user_id = ? AND kind = 'ledgerx' AND name = ?").bind(books, id).run();
    return;
  }
  await db
    .prepare("INSERT INTO masters (id, user_id, kind, name, data) VALUES (?, ?, 'ledgerx', ?, ?) ON CONFLICT(user_id, kind, name) DO UPDATE SET data = excluded.data")
    .bind(crypto.randomUUID(), books, id, JSON.stringify(merged))
    .run();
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

/** An accounting invoice (ledgers, no items): every figure is worked out here, never taken from the browser. */
async function acctInput(db, books, type, raw, groups) {
  if (!Object.hasOwn(INVOICE_KINDS, raw.kind) || INVOICE_KINDS[raw.kind].type !== type) fail(400, 'Invoice type galat hai.');
  const kind = INVOICE_KINDS[raw.kind];
  const party = await db
    .prepare(`SELECT l.id, l.name, COALESCE(i.gstin, '') AS gstin FROM ledgers l LEFT JOIN ledger_info i ON i.ledger_id = l.id WHERE l.id = ? AND l.user_id = ?`)
    .bind(String(raw.partyId ?? ''), books)
    .first();
  if (!party) fail(400, 'Party chunein.');
  if (!Array.isArray(raw.lines) || !raw.lines.length || raw.lines.length > 100) fail(400, '1 se 100 ledger line daalein.');
  const lines = raw.lines.map((l) => {
    const gst = l?.gst ?? 0;
    if (!groups.has(l?.ledgerId) || l.ledgerId === party.id || !isMoney(l.amount) || !l.amount || !isPercent(gst)) fail(400, 'Har line me ledger, amount aur GST % sahi daalein.');
    return { ledgerId: l.ledgerId, amount: l.amount, gst };
  });
  const discount = raw.discount ?? 0;
  if (!isMoney(discount) || discount >= lines.reduce((t, l) => t + l.amount, 0)) fail(400, 'Discount galat hai.');
  const calc = computeAcctInvoice(lines, raw.interstate === true, discount);
  if (calc.total <= 0 || calc.total > MAX_PAISE) fail(400, 'Invoice total galat hai.');
  const ids = new Map();
  const need = async (name, group) => {
    const id = await namedLedger(db, books, name, group);
    ids.set(name, id);
    groups.set(id, group);
  };
  for (const tax of ['cgst', 'sgst', 'igst']) if (calc[tax]) await need(`${kind.tax} ${tax.toUpperCase()}`, 'Duties & Taxes');
  if (calc.roundOff) await need('Round Off', 'Indirect Expenses');
  return { entries: acctEntries(raw.kind, party.id, calc, (name) => ids.get(name)), acct: { kind: raw.kind, party, interstate: raw.interstate === true, ...calc } };
}

/** A voucher as it will be posted. Nothing passes unless total Dr equals total Cr. */
async function voucherInput(db, books, body) {
  if (!VOUCHER_TYPES.includes(body.type)) fail(400, 'Voucher type galat hai.');
  if (!isRealDate(body.date)) fail(400, 'Tarikh galat hai.');
  const narration = text(body.narration ?? '', 'Narration', { min: 0, max: 500 });
  const meta = metaInput(body.meta);
  delete meta.cancelled;
  const own = await db.prepare('SELECT id, grp FROM ledgers WHERE user_id = ?').bind(books).all();
  const groups = new Map(own.results.map((l) => [l.id, l.grp]));
  let { entries } = body;
  if (meta.acct) ({ entries, acct: meta.acct } = await acctInput(db, books, body.type, meta.acct, groups));
  if (!Array.isArray(entries) || entries.length < 2 || entries.length > 500) fail(400, 'Voucher me 2 se 500 lines honi chahiye.');
  // A voucher may only use the signed-in user's own ledgers.
  if (entries.some((e) => typeof e?.ledgerId === 'string' && e.ledgerId && !groups.has(e.ledgerId))) fail(400, 'Ledger nahi mila.');
  const problem = voucherProblem(body.type, entries, (id) => groups.get(id)) || billsProblem(meta.bills, entries);
  if (problem) fail(400, problem);
  if (meta.bills) meta.bills = meta.bills.map((b) => ({ ledgerId: b.ledgerId, ref: String(b.ref ?? '').trim(), type: b.type || '', amount: b.amount }));
  return { type: body.type, date: body.date, narration, entries: entries.map((e) => ({ ledgerId: e.ledgerId, amount: e.amount })), meta };
}

/** Extra voucher details (cheque, cost centre, bill ref, TDS, payroll, …). */
const META_KEYS = ['chequeNo', 'bankDate', 'billRef', 'costCentre', 'optional', 'postDated', 'currency', 'fxRate', 'fxAmount',
  'custom', 'ewayValid', 'irn', 'ackNo', 'ewayNo', 'vehicle', 'transporter', 'distance', 'bankDates', 'tds', 'payroll', 'voucherNo', 'voucherType', 'reference', 'refDate', 'bills', 'costs', 'signedQr', 'fxAdjust', 'mode', 'acct', 'cancelled'];

function metaInput(value) {
  const meta = {};
  for (const key of META_KEYS) if (value?.[key]) meta[key] = value[key];
  if (meta.custom) custom(meta.custom);
  if (meta.bankDates && Object.values(meta.bankDates).some(d => d && !isRealDate(d))) fail(400, 'Invalid bank date');
  if (meta.bankDate && !isRealDate(meta.bankDate)) fail(400, 'Bank date galat hai.');
  if (meta.refDate && !isRealDate(meta.refDate)) fail(400, 'Reference date galat hai.');
  if (meta.reference) meta.reference = text(meta.reference, 'Reference no.', { max: 40 });
  if (meta.mode && meta.mode !== 'single') delete meta.mode;
  if (meta.cancelled) meta.cancelled = true;
  if (JSON.stringify(meta).length > 200_000) fail(413, 'Voucher details bahut bade hain.');
  return meta;
}

const saveMeta = (db, userId, id, meta) =>
  db.prepare('INSERT OR REPLACE INTO voucher_meta (voucher_id, user_id, data) VALUES (?, ?, ?)').bind(id, userId, JSON.stringify(meta));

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
  const hash = await hashPassword(password, user?.pw_salt || '00'.repeat(16));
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
  const [ledgers, vouchers, entries, invoices, items, profile, metas, masters, companies] = await db.batch([
    db
      .prepare(
        `SELECT l.id, l.name, l.grp AS "group", l.opening, COALESCE(i.gstin, '') AS gstin, COALESCE(i.address, '') AS address
         FROM ledgers l LEFT JOIN ledger_info i ON i.ledger_id = l.id WHERE l.user_id = ? ORDER BY l.name`,
      )
      .bind(books),
    db.prepare('SELECT id, type, number, date, narration FROM vouchers WHERE user_id = ? ORDER BY date, COALESCE(seq, rowid)').bind(books),
    db.prepare('SELECT voucher_id, ledger_id, amount FROM entries WHERE user_id = ? ORDER BY voucher_id, line').bind(books),
    db.prepare('SELECT voucher_id, data FROM invoices WHERE user_id = ?').bind(books),
    db.prepare('SELECT id, name, data FROM items WHERE user_id = ? ORDER BY name').bind(books),
    db.prepare('SELECT gstin, address, phone FROM profiles WHERE user_id = ?').bind(books),
    db.prepare('SELECT voucher_id, data FROM voucher_meta WHERE user_id = ?').bind(books),
    db.prepare('SELECT id, kind, name, data FROM masters WHERE user_id = ? ORDER BY name').bind(books),
    db
      .prepare(
        `SELECT id, company AS name, (SELECT MAX(date) FROM vouchers v WHERE v.user_id = users.id) AS lastEntry
         FROM users WHERE id = ?1 OR id IN (SELECT id FROM companies WHERE owner_id = ?1) ORDER BY created_at`,
      )
      .bind(user.owner),
  ]);
  const byId = new Map(vouchers.results.map((v) => [v.id, { ...v, entries: [] }]));
  for (const e of entries.results) byId.get(e.voucher_id)?.entries.push({ ledgerId: e.ledger_id, amount: e.amount });
  for (const i of invoices.results) {
    const voucher = byId.get(i.voucher_id);
    if (voucher) voucher.invoice = JSON.parse(i.data);
  }
  for (const m of metas.results) {
    const voucher = byId.get(m.voucher_id);
    if (!voucher) continue;
    const { doc, ...meta } = JSON.parse(m.data);
    Object.assign(voucher, { meta, doc });
  }
  return json({
    company: user.company,
    companyId: books,
    companies: companies.results,
    masters: masters.results.map((m) => ({ ...m, data: JSON.parse(m.data) })),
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

async function createLedger({ db, user, body: raw }) {
  const body = await ledgerBody(db, user.books, raw);
  const { name, group, opening, ...contact } = ledgerInput(body);
  await rejectDuplicateName(db, user.books, name);
  const id = crypto.randomUUID();
  await db
    .prepare('INSERT INTO ledgers (id, user_id, name, grp, opening) VALUES (?, ?, ?, ?, ?)')
    .bind(id, user.books, name, group, opening)
    .run();
  await saveLedgerInfo(db, user.books, id, contact).run();
  await saveDetails(db, user.books, id, body.details);
  return json({ id }, 201);
}

async function updateLedger({ db, user, body: raw, id }) {
  const body = await ledgerBody(db, user.books, raw);
  const { name, group, opening, ...contact } = ledgerInput(body);
  await rejectDuplicateName(db, user.books, name, id);
  const result = await db
    .prepare('UPDATE ledgers SET name = ?, grp = ?, opening = ? WHERE id = ? AND user_id = ?')
    .bind(name, group, opening, id, user.books)
    .run();
  if (!result.meta.changes) fail(404, 'Ledger nahi mila.');
  await saveLedgerInfo(db, user.books, id, contact).run();
  await saveDetails(db, user.books, id, body.details);
  return json({ ok: true });
}

async function deleteLedger({ db, user, id }) {
  const used = await db.prepare('SELECT 1 FROM entries WHERE ledger_id = ? AND user_id = ?').bind(id, user.books).first();
  if (used) fail(409, 'Is ledger me voucher hain — pehle wo delete karein.');
  const result = await db.prepare('DELETE FROM ledgers WHERE id = ? AND user_id = ?').bind(id, user.books).run();
  if (!result.meta.changes) fail(404, 'Ledger nahi mila.');
  await db.batch([
    db.prepare('DELETE FROM ledger_info WHERE ledger_id = ? AND user_id = ?').bind(id, user.books),
    db.prepare("DELETE FROM masters WHERE user_id = ? AND kind = 'ledgerx' AND name = ?").bind(user.books, id),
  ]);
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

/**
 * Last statement of every posting: it fails, and so undoes the whole batch,
 * if the lines now stored for the voucher do not add up to zero.
 */
const balanceGuard = (db, voucherId) =>
  db.prepare("SELECT CASE WHEN COALESCE(SUM(amount), 0) <> 0 THEN json('unbalanced voucher') END FROM entries WHERE voucher_id = ?").bind(voucherId);

const assertBalanced = (entries) => {
  if (entries.reduce((t, e) => t + e.amount, 0) !== 0) fail(400, 'Debit aur Credit barabar hone chahiye.');
};

const savedMeta = async (db, books, id) => {
  const row = await db.prepare('SELECT data FROM voucher_meta WHERE voucher_id = ? AND user_id = ?').bind(id, books).first();
  return row ? JSON.parse(row.data) : {};
};

/** The numbering rule of a voucher type; null when it simply counts 1, 2, 3. */
async function numberingOf(db, books, type) {
  const row = await db.prepare("SELECT data FROM masters WHERE user_id = ? AND kind = 'numbering' AND name = ?").bind(books, type).first();
  return row ? JSON.parse(row.data) : null;
}

/** A number typed by the user (manual numbering): needed, and not used twice in one voucher type. */
async function manualNo(db, books, type, wanted, id = '') {
  const no = text(wanted ?? '', 'Voucher number', { max: 40 });
  const clash = await db
    .prepare(`SELECT 1 FROM vouchers v JOIN voucher_meta m ON m.voucher_id = v.id WHERE v.user_id = ? AND v.type = ? AND v.id <> ? AND json_extract(m.data, '$.voucherNo') = ?`)
    .bind(books, type, id, no)
    .first();
  if (clash) fail(409, `Voucher number ${no} pehle se hai.`);
  return no;
}

/**
 * Statements that add a voucher. Auto numbering gives the next number of the
 * series; manual numbering keeps the number typed in `voucherNo`. `before`
 * (Alt+I) puts the voucher just above another one of the same day and, when
 * both are of one type, takes its number and moves the later ones up by one.
 * `pre` must run first; `label` after the details are saved.
 */
async function newVoucherRow(db, books, id, type, date, narration, { voucherNo = '', before = '', needNo = false } = {}) {
  const setup = await numberingOf(db, books, type);
  const s = series(setup ?? {}, date);
  const manual = setup?.method === 'manual' && (needNo || Boolean(voucherNo));
  const no = manual ? await manualNo(db, books, type, voucherNo) : '';
  const pre = [];
  let place = null;
  let number = null;
  if (before) {
    const at = await db.prepare('SELECT type, number, date, COALESCE(seq, rowid) AS pos FROM vouchers WHERE id = ? AND user_id = ?').bind(String(before), books).first();
    if (!at) fail(404, 'Voucher nahi mila.');
    if (at.date !== date) fail(400, 'Insert usi tarikh par hota hai jis par chuna hua voucher hai.');
    const prev = await db.prepare('SELECT MAX(COALESCE(seq, rowid)) AS pos FROM vouchers WHERE user_id = ? AND date = ? AND COALESCE(seq, rowid) < ?').bind(books, date, at.pos).first();
    place = ((prev?.pos ?? at.pos - 1) + at.pos) / 2;
    if (at.type === type && setup?.method !== 'manual') {
      number = at.number;
      pre.push(db.prepare('UPDATE vouchers SET number = number + 1 WHERE user_id = ? AND type = ? AND date BETWEEN ? AND ? AND number >= ?').bind(books, type, s.from, s.to, number));
      // Printed numbers made by the series follow; numbers that came from elsewhere (Tally) stay.
      if (setup) {
        const made = (shift) => `?1 || printf('%0*d', ?2, (SELECT number FROM vouchers WHERE id = voucher_meta.voucher_id)${shift}) || ?3`;
        pre.push(db.prepare(
          `UPDATE voucher_meta SET data = json_set(data, '$.voucherNo', ${made('')})
           WHERE user_id = ?4 AND voucher_id IN (SELECT id FROM vouchers WHERE user_id = ?4 AND type = ?5 AND date BETWEEN ?6 AND ?7 AND number > ?8)
             AND json_extract(data, '$.voucherNo') = ${made(' - 1')}`,
        ).bind(s.prefix, s.width || 1, s.suffix, books, type, s.from, s.to, number));
      }
    }
  }
  const insert = db
    .prepare(
      `INSERT INTO vouchers (id, user_id, type, number, date, narration, seq)
       SELECT ?1, ?2, ?3, COALESCE(?9, MAX(COALESCE(MAX(number), 0) + 1, ?6)), ?4, ?5, ?10 FROM vouchers WHERE user_id = ?2 AND type = ?3 AND date BETWEEN ?7 AND ?8`,
    )
    .bind(id, books, type, date, narration, s.start, s.from, s.to, number, place);
  const stamp = (value, binds) => db
    .prepare(
      `INSERT INTO voucher_meta (voucher_id, user_id, data)
       SELECT id, user_id, json_object('voucherNo', ${value}) FROM vouchers WHERE id = ?1
       ON CONFLICT(voucher_id) DO UPDATE SET data = json_set(voucher_meta.data, '$.voucherNo', json_extract(excluded.data, '$.voucherNo'))`,
    )
    .bind(id, ...binds);
  const label = manual ? [stamp('?2', [no])] : setup && setup.method !== 'manual' ? [stamp("?2 || printf('%0*d', ?3, number) || ?4", [s.prefix, s.width || 1, s.suffix])] : [];
  return { pre, insert, label };
}

// One party per automatic assessment. Store untaxed bases too, for FY thresholds.
async function assess(db, books, type, date, entries, meta, taxable, exclude = '') {
  if (!['Sales', 'Purchase', 'Journal'].includes(type) || meta.tds || meta.optional) return;
  const rules = await db.prepare(`SELECT x.name party, n.name, n.kind, n.data FROM masters x JOIN masters n
    ON n.user_id=x.user_id AND ((n.kind='tdsnature' AND n.name=json_extract(x.data,'$.tdsNature'))
    OR (n.kind='tcsnature' AND n.name=json_extract(x.data,'$.tcsNature')))
    WHERE x.user_id=? AND x.kind='ledgerx'`).bind(books).all();
  for (const rule of rules.results) {
    const collect = rule.kind === 'tcsnature';
    if (type !== 'Journal' && collect !== (type === 'Sales')) continue;
    const party = entries.find(e => e.ledgerId === rule.party && (e.amount > 0) === collect);
    if (!party) continue;
    const data = JSON.parse(rule.data);
    const kind = collect ? 'TCS' : 'TDS';
    const year = Number(date.slice(0,4)) - Number(date.slice(5,7) < '04');
    const history = await db.prepare(`SELECT m.data FROM voucher_meta m JOIN vouchers v ON v.id=m.voucher_id
      WHERE m.user_id=? AND v.date BETWEEN ? AND ? AND json_extract(m.data,'$.tds.partyId')=? AND v.id<>? ORDER BY v.date, v.rowid`).bind(books, `${year}-04-01`, date, party.ledgerId, exclude).all();
    const earlier = [];
    for (const row of history.results) {
      const prior = JSON.parse(row.data), t = prior.tds;
      if (prior.cancelled || prior.optional || (t.kind || 'TDS') !== kind || t.section !== (data.section || rule.name)) continue;
      if (t.amount && t.base > t.bill) for (const b of earlier) b.taxed = true;
      earlier.push({ amount: t.bill ?? t.base, taxed: t.amount > 0 });
    }
    let bill = taxable;
    if (bill == null) {
      const duties = await db.prepare("SELECT id FROM ledgers WHERE user_id=? AND grp='Duties & Taxes'").bind(books).all();
      bill = Math.abs(party.amount) - entries.filter(e => duties.results.some(l => l.id === e.ledgerId)).reduce((a,e) => a + Math.abs(e.amount), 0);
    }
    if (!(bill > 0 && data.rate > 0 && data.rate <= 100)) return;
    const { base, tax } = tdsDue(data, bill, earlier);
    meta.tds = { kind, section: data.section || rule.name, partyId: rule.party, bill, base, rate: data.rate, amount: tax };
    if (!tax) return;
    if (!collect && tax >= -party.amount) fail(400, 'TDS exceeds party credit. Review threshold.');
    const splits = (meta.bills || []).filter(b => b.ledgerId === rule.party);
    if (splits.length > 1) fail(400, 'Use manual tax for split bills.');
    if (splits.length) splits[0].amount += tax;
    party.amount += tax;
    entries.push({ ledgerId: await namedLedger(db, books, `${kind} Payable`, 'Duties & Taxes'), amount: -tax });
    assertBalanced(entries);
    return;
  }
}

async function createVoucher({ db, user, body }) {
  const { type, date, narration, entries, meta } = await voucherInput(db, user.books, body);
  await assess(db, user.books, type, date, entries, meta, meta.acct?.taxable);
  const id = crypto.randomUUID();
  const { pre, insert, label } = await newVoucherRow(db, user.books, id, type, date, narration, { voucherNo: meta.voucherNo, before: body.insertBefore, needNo: true });
  delete meta.voucherNo; // set by `label`, never taken as sent
  // batch() is a single transaction: the voucher and all its lines, or nothing.
  await db.batch([...pre, insert, insertEntries(db, user.books, id, entries), saveMeta(db, user.books, id, meta), ...label, balanceGuard(db, id)]);
  return json({ id }, 201);
}

async function updateVoucher({ db, user, body, id }) {
  const voucher = await db.prepare('SELECT type FROM vouchers WHERE id = ? AND user_id = ?').bind(id, user.books).first();
  if (!voucher) fail(404, 'Voucher nahi mila.');
  if (voucher.type !== body.type) fail(400, 'Voucher type badla nahi ja sakta.');
  if (await db.prepare('SELECT 1 FROM invoices WHERE voucher_id = ?').bind(id).first()) {
    fail(409, 'Ye invoice hai — ise invoice screen se badlein.');
  }
  const old = await savedMeta(db, user.books, id);
  if (old.cancelled) fail(409, 'Cancelled voucher badla nahi ja sakta.');
  if (old.doc) fail(409, 'Ye stock voucher hai — ise uski screen se badlein.');
  const { date, narration, entries, meta } = await voucherInput(db, user.books, body);
  if (meta.acct && old.tds?.kind) {
    delete meta.tds;
    await assess(db, user.books, voucher.type, date, entries, meta, meta.acct.taxable, id);
  }
  const setup = await numberingOf(db, user.books, voucher.type);
  if (setup?.method === 'manual') meta.voucherNo = await manualNo(db, user.books, voucher.type, meta.voucherNo ?? old.voucherNo, id);
  else if (old.voucherNo) meta.voucherNo = old.voucherNo;
  else delete meta.voucherNo;
  await db.batch([
    db.prepare('UPDATE vouchers SET date = ?, narration = ? WHERE id = ? AND user_id = ?').bind(date, narration, id, user.books),
    db.prepare('DELETE FROM entries WHERE voucher_id = ? AND user_id = ?').bind(id, user.books),
    insertEntries(db, user.books, id, entries),
    saveMeta(db, user.books, id, meta),
    balanceGuard(db, id),
  ]);
  return json({ ok: true });
}

/** Alt+X: the voucher keeps its number and date but posts nothing — no accounts, no stock. It cannot be undone. */
async function cancelVoucher({ db, user, id }) {
  if (!(await db.prepare('SELECT 1 FROM vouchers WHERE id = ? AND user_id = ?').bind(id, user.books).first())) fail(404, 'Voucher nahi mila.');
  const old = await savedMeta(db, user.books, id);
  const keep = { cancelled: true, ...(old.voucherNo && { voucherNo: old.voucherNo }), ...(old.reference && { reference: old.reference }) };
  await db.batch([
    db.prepare('DELETE FROM entries WHERE voucher_id = ? AND user_id = ?').bind(id, user.books),
    db.prepare('DELETE FROM invoices WHERE voucher_id = ? AND user_id = ?').bind(id, user.books),
    saveMeta(db, user.books, id, keep),
  ]);
  return json({ ok: true });
}

async function deleteVoucher({ db, user, id }) {
  const [, , , result] = await db.batch([
    db.prepare('DELETE FROM voucher_meta WHERE voucher_id = ? AND user_id = ?').bind(id, user.books),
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

const isCess = (n) => Number.isFinite(n) && n >= 0 && n <= 400;

function itemInput(body) {
  const name = text(body.name, 'Item ka naam', { max: 200 });
  const data = {
    unit: text(body.unit ?? 'Nos', 'Unit', { max: 40 }),
    hsn: text(body.hsn ?? '', 'HSN', { min: 0, max: 8 }),
    gst: body.gst ?? 0,
    cessRate: body.cessRate ?? 0,
    salePrice: body.salePrice ?? 0,
    purchasePrice: body.purchasePrice ?? 0,
    openingQty: body.openingQty ?? 0,
    openingRate: body.openingRate ?? 0,
    reorder: body.reorder ?? 0,
    stockGroup: text(body.stockGroup ?? '', 'Stock group', { min: 0, max: 120 }),
    stockCategory: text(body.stockCategory ?? '', 'Stock category', { min: 0, max: 120 }),
    godown: text(body.godown ?? '', 'Godown', { min: 0, max: 60 }),
    ...(body.custom && {custom: custom(body.custom)}),
    barcode: text(body.barcode ?? '', 'Barcode', { min: 0, max: 40 }),
  };
  if (!isPercent(data.gst)) fail(400, 'GST % galat hai.');
  if (!isCess(data.cessRate)) fail(400, 'Cess % galat hai.');
  if (![data.salePrice, data.purchasePrice, data.openingRate].every(isMoney)) fail(400, 'Rate galat hai.');
  if (!isQty(Math.abs(data.openingQty)) || !isQty(data.reorder)) fail(400, 'Quantity galat hai.');
  if (Array.isArray(body.openingLots) && body.openingLots.length) {
    data.openingLots = body.openingLots.slice(0, 200).map((l) => {
      if (!isQty(Math.abs(l?.qty))) fail(400, 'Quantity galat hai.');
      return { qty: l.qty, ...lotInput(l) };
    });
  }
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
  const inDoc = await db
    .prepare(
      `SELECT 1 FROM voucher_meta, json_each(voucher_meta.data, '$.doc.lines') AS line
       WHERE voucher_meta.user_id = ? AND json_extract(line.value, '$.itemId') = ?`,
    )
    .bind(user.books, id)
    .first();
  if (used || inDoc) fail(409, 'Ye item invoice ya voucher me use hua hai.');
  // Its own Bills of Materials go with it; being a component of another item's BOM blocks the delete.
  const boms = await db.prepare("SELECT id, data FROM masters WHERE user_id = ? AND kind = 'bom'").bind(user.books).all();
  const own = [];
  for (const b of boms.results) {
    const data = JSON.parse(b.data);
    if (data.itemId === id) own.push(b.id);
    else if (Object.entries(data).some(([k, v]) => /^c\d+$/.test(k) && v === id)) fail(409, 'Ye item kisi Bill of Materials ka component hai.');
  }
  const result = await db.prepare('DELETE FROM items WHERE id = ? AND user_id = ?').bind(id, user.books).run();
  if (!result.meta.changes) fail(404, 'Item nahi mila.');
  if (own.length) await db.batch(own.map((b) => db.prepare('DELETE FROM masters WHERE id = ? AND user_id = ?').bind(b, user.books)));
  return json({ ok: true });
}

/* ── invoices ────────────────────────────────────────────── */

/** Validate an invoice and recompute every amount here, never trusting the browser's. */
async function invoiceInput({ db, user, body, id }) {
  if (!Object.hasOwn(INVOICE_KINDS, body.kind)) fail(400, 'Invoice type galat hai.');
  const kind = INVOICE_KINDS[body.kind];
  if (!isRealDate(body.date)) fail(400, 'Tarikh galat hai.');
  const narration = text(body.narration ?? '', 'Narration', { min: 0, max: 500 });
  const ref = text(body.ref ?? '', 'Bill number', { min: 0, max: 40 });
  if (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 500) fail(400, '1 se 500 item daalein.');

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
  // A saved bill keeps the scheme it was made under; a new one follows the company setting.
  const row = await db
    .prepare(id ? 'SELECT data FROM invoices WHERE voucher_id = ?2 AND user_id = ?1' : "SELECT data FROM masters WHERE user_id = ?1 AND kind = 'gstsetup'")
    .bind(...(id ? [user.books, id] : [user.books]))
    .first();
  const setup = row ? JSON.parse(row.data) : {};
  const composition = id ? Boolean(setup.composition || setup.noItc) : Number(setup.composition) > 0;
  const noTax = composition && kind.tax === 'Output';
  const lines = body.lines.map((l) => {
    const item = items.get(l?.itemId);
    if (!item) fail(400, 'Har line me item chunein.');
    const cessRate = noTax ? 0 : l.cessRate ?? 0;
    if (!isCess(cessRate)) fail(400, 'Cess % galat hai.');
    const disc = l.disc ?? 0;
    if (!isQty(l.qty) || l.qty === 0 || !isMoney(l.rate) || !isPercent(disc) || !isPercent(l.gst)) {
      fail(400, 'Quantity, rate, discount aur GST sahi daalein.');
    }
    const { hsn, unit } = JSON.parse(item.data);
    const billed = l.billed ?? l.qty;
    if (!isQty(billed)) fail(400, 'Billed quantity galat hai.');
    return { itemId: item.id, name: item.name, hsn, unit, qty: l.qty, ...(billed !== l.qty && { billed }), rate: l.rate, disc, gst: noTax ? 0 : l.gst, cessRate, ...lotInput(l) };
  });
  const reverse = body.reverse === true && !noTax;
  const wanted = Array.isArray(body.extras) ? body.extras : [];
  if (wanted.length > 20) fail(400, 'Extra charges bahut zyada hain.');
  const own = new Map(wanted.length ? (await db.prepare('SELECT id, name FROM ledgers WHERE user_id = ?').bind(user.books).all()).results.map((l) => [l.id, l.name]) : []);
  const extras = wanted.map((x) => {
    if (!own.has(x?.ledgerId) || x.ledgerId === party.id || !isMoney(x.amount) || !x.amount) fail(400, 'Extra charge me ledger aur amount sahi daalein.');
    return { ledgerId: x.ledgerId, name: own.get(x.ledgerId), amount: x.amount, ...(x.taxed === true && { taxed: true }) };
  });
  const totals = computeInvoice(lines, body.interstate === true, reverse, extras);
  if (totals.total <= 0 || totals.total > MAX_PAISE) fail(400, 'Invoice total galat hai.');
  const tracking = text(body.tracking ?? '', 'Note', { min: 0, max: 40 });
  const invoice = { kind: body.kind, party, ref, tracking, interstate: body.interstate === true, ...totals,
    ...(reverse && { reverse }), ...(composition && (noTax ? { composition: true } : { noItc: true })), ...(['Cash', 'Card', 'UPI'].includes(body.pos) && { pos: body.pos }), ...(extras.length && { extras }) };
  if (Array.isArray(body.payments) && body.payments.length) {
    const ledgers = new Set((await db.prepare('SELECT id FROM ledgers WHERE user_id = ?').bind(user.books).all()).results.map((l) => l.id));
    const payments = body.payments.slice(0, 5).map((p) => {
      if (!['Cash', 'Card', 'UPI'].includes(p?.mode) || !ledgers.has(p.ledgerId) || !isMoney(p.amount) || !p.amount) fail(400, 'Payment sahi daalein.');
      return { mode: p.mode, ledgerId: p.ledgerId, amount: p.amount };
    });
    if (kind.type !== 'Sales' || payments.reduce((t, p) => t + p.amount, 0) !== totals.total) fail(400, 'Payment ka jod bill ke total ke barabar nahi hai.');
    invoice.payments = payments;
  }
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
  // A Tally bill goes back to the ledgers it came with.
  const own = invoice.imported ? new Set((await db.prepare('SELECT id FROM ledgers WHERE user_id = ?').bind(userId).all()).results.map((l) => l.id)) : null;
  const side = kind.partyDr ? 1 : -1;
  const entries = invoice.payments
    ? invoice.payments.map(({ ledgerId, amount }) => ({ ledgerId, amount: side * amount }))
    : [{ ledgerId: invoice.party.id, amount: side * invoice.total }];
  const extras = invoice.extras ?? [];
  const taxedExtras = extras.reduce((t, x) => t + (x.taxed ? x.amount : 0), 0);
  const post = async (name, group, amount, mapped) => {
    if (amount) entries.push({ ledgerId: own?.has(mapped) ? mapped : await namedLedger(db, userId, name, group), amount });
  };
  const taxes = ['cgst', 'sgst', 'igst', 'cess'];
  const input = kind.tax === 'Input';
  // Composition dealers get no input credit, so purchase tax is part of the cost.
  const cost = invoice.noItc ? taxes.reduce((t, k) => t + (invoice[k] || 0), 0) : 0;
  await post(kind.ledger, kind.group, -side * (invoice.taxable - taxedExtras + cost), invoice.ledgers?.goods);
  for (const tax of taxes) {
    const value = invoice[tax] || 0;
    if (!invoice.noItc && !(invoice.reverse && !input)) await post(`${kind.tax} ${tax.toUpperCase()}`, 'Duties & Taxes', -side * value, invoice.ledgers?.[tax]);
    if (invoice.reverse && input) await post(`RCM ${tax.toUpperCase()}`, 'Duties & Taxes', side * value);
  }
  for (const x of extras) entries.push({ ledgerId: x.ledgerId, amount: -side * x.amount });
  if (invoice.imported) entries.push(...invoice.charges.map(({ ledgerId, amount }) => ({ ledgerId, amount })));
  else await post('Round Off', 'Indirect Expenses', -side * invoice.roundOff);
  return entries;
}

/** Freight, round off and other charges of a Tally bill stay as they were. */
function keepImported(kind, invoice, prior) {
  if (!prior.ledgers) fail(409, 'Ye purana Tally import hai — edit ke liye nayi company me dobara import karein.');
  if (invoice.reverse || invoice.cess || invoice.noItc || invoice.composition) fail(409, 'Tally bill me reverse charge / cess / composition edit nahi hota.');
  if (invoice.extras || invoice.payments) fail(409, 'Tally bill me extra charge yahan nahi judta.');
  const side = kind.partyDr ? 1 : -1;
  const charges = prior.charges ?? [];
  const other = -side * charges.reduce((t, c) => t + c.amount, 0);
  if (prior.roundOff !== other) fail(409, 'Is Tally bill ke extra charges ka ledger pata nahi — delete karke nayi banayein.');
  const lines = invoice.lines.map((l) => {
    const tracked = prior.lines.find((o) => o.itemId === l.itemId)?.tracked;
    return tracked ? { ...l, tracked } : l;
  });
  const total = invoice.taxable + invoice.cgst + invoice.sgst + invoice.igst + other;
  Object.assign(invoice, { imported: true, ledgers: prior.ledgers, charges, lines, roundOff: other, total });
}

/** Bill-wise and cost splits of an altered Tally bill: one party bill follows the new total. */
async function altered(db, userId, id, partyId, amount) {
  const row = await db.prepare('SELECT data FROM voucher_meta WHERE voucher_id = ? AND user_id = ?').bind(id, userId).first();
  if (!row) return null;
  const { bills = [], costs, costCentre, ...meta } = JSON.parse(row.data);
  return bills.length === 1 && bills[0].ledgerId === partyId ? { ...meta, bills: [{ ...bills[0], amount }] } : meta;
}

async function saveInvoice(ctx) {
  const { db, user, id } = ctx;
  const { kind, date, narration, invoice } = await invoiceInput(ctx);
  if (id) {
    const old = await db.prepare('SELECT type FROM vouchers WHERE id = ? AND user_id = ?').bind(id, user.books).first();
    if (!old) fail(404, 'Invoice nahi mila.');
    const saved = await db.prepare('SELECT data FROM invoices WHERE voucher_id = ? AND user_id = ?').bind(id, user.books).first();
    if (old.type !== kind.type) fail(400, 'Invoice type badla nahi ja sakta.');
    if (!saved) fail(409, 'Ye voucher cancel ho chuka hai ya invoice nahi hai.');
    const prior = saved && JSON.parse(saved.data);
    if (prior?.imported) keepImported(kind, invoice, prior);
  }
  const voucherId = id ?? crypto.randomUUID();
  if (invoice.tracking) {
    const note = await snapshot(db, user.books, invoice.tracking);
    const expected = { sales: 'Delivery Note', purchase: 'Receipt Note' }[invoice.kind];
    if (!note?.meta.doc || note.type !== expected || note.meta.cancelled || note.meta.optional || date < note.date ||
        (note.meta.doc.partyId && note.meta.doc.partyId !== invoice.party.id)) fail(400, 'Check challan date and party.');
    const prior = await db.prepare("SELECT data FROM invoices WHERE user_id=? AND voucher_id<>? AND json_extract(data,'$.tracking')=?")
      .bind(user.books, voucherId, invoice.tracking).all();
    const billed = prior.results.flatMap(row => JSON.parse(row.data).lines);
    if (unbilled(note.meta.doc.lines, [...billed, ...invoice.lines]).excess) fail(409, 'Quantity exceeds pending challan stock.');
  }
  const entries = await invoiceEntries(db, user.books, kind, invoice);
  await rejectForeignLedgers(db, user.books, entries);
  assertBalanced(entries);
  let meta = invoice.imported ? await altered(db, user.books, voucherId, invoice.party.id, entries[0].amount) : null;
  if (!invoice.imported && !invoice.payments) {
    meta = id ? await savedMeta(db, user.books, id) : {};
    if (meta.tds?.kind) delete meta.tds;
    await assess(db, user.books, kind.type, date, entries, meta, invoice.taxable, voucherId);
  }
  if (ctx.body.custom) {
    meta ??= id ? await savedMeta(db, user.books, id) : {};
    meta.custom = custom(ctx.body.custom);
  }
  const fresh = id ? { label: [] } : await newVoucherRow(db, user.books, voucherId, kind.type, date, narration, { voucherNo: ctx.body.voucherNo });
  const header = id
    ? db.prepare('UPDATE vouchers SET date = ?, narration = ? WHERE id = ? AND user_id = ?').bind(date, narration, id, user.books)
    : fresh.insert;
  await db.batch([
    header,
    db.prepare('DELETE FROM entries WHERE voucher_id = ? AND user_id = ?').bind(voucherId, user.books),
    insertEntries(db, user.books, voucherId, entries),
    db
      .prepare('INSERT OR REPLACE INTO invoices (voucher_id, user_id, data) VALUES (?, ?, ?)')
      .bind(voucherId, user.books, JSON.stringify(invoice)),
    ...(meta ? [saveMeta(db, user.books, voucherId, meta)] : []),
    ...fresh.label,
    balanceGuard(db, voucherId),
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
    .prepare('SELECT u.id, u.email, m.role, r.data AS rights FROM members m JOIN users u ON u.id = m.user_id LEFT JOIN rights r ON r.user_id = u.id WHERE m.owner_id = ? ORDER BY u.email')
    .bind(user.owner)
    .all();
  return json({ members: rows.results.map((m) => ({ ...m, rights: JSON.parse(m.rights || '{}') })) });
}

async function createMember({ db, user, body }) {
  const email = emailInput(body.email);
  const password = passwordInput(body.password);
  if (!['staff', 'entry', 'sales', 'viewer', 'auditor'].includes(body.role)) fail(400, 'Role galat hai.');
  if (await db.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first()) fail(409, 'Is email se account pehle se hai.');
  const id = crypto.randomUUID();
  const salt = randomHex(16);
  await db.batch([
    db
      .prepare('INSERT INTO users (id, email, company, pw_hash, pw_salt, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, email, user.company, await hashPassword(password, salt), salt, now()),
    db.prepare('INSERT INTO members (user_id, owner_id, role) VALUES (?, ?, ?)').bind(id, user.owner, body.role),
  ]);
  return json({ id }, 201);
}

/** Voucher types are refused by the server; hidden screens are only left out of the menus. */
async function saveRights({ db, user, body, id }) {
  if (!(await db.prepare('SELECT 1 FROM members WHERE user_id = ? AND owner_id = ?').bind(id, user.owner).first())) fail(404, 'User nahi mila.');
  const list = (value) => (Array.isArray(value) ? value.filter((x) => typeof x === 'string' && x.length <= 40).slice(0, 100) : []);
  const types = list(body.types).filter((t) => VOUCHER_TYPES.includes(t) || Object.hasOwn(DOC_TYPES, t));
  await db.prepare('INSERT OR REPLACE INTO rights (user_id, data) VALUES (?, ?)').bind(id, JSON.stringify({ types, views: list(body.views) })).run();
  return json({ ok: true });
}

async function rejectBlockedType({ db, user, body, id }, resource) {
  const { types = [] } = JSON.parse(user.rights || '{}');
  if (!types.length || !['vouchers', 'invoices', 'docs', 'meta', 'cancel'].includes(resource)) return;
  const old = id && (await db.prepare('SELECT type FROM vouchers WHERE id = ? AND user_id = ?').bind(id, user.books).first());
  const asked = resource === 'invoices' ? INVOICE_KINDS[body.kind]?.type : body.type;
  if (types.includes(old?.type) || types.includes(asked)) fail(403, 'Is voucher type ki permission nahi hai.');
}

async function deleteMember({ db, user, id }) {
  const member = await db.prepare('SELECT 1 FROM members WHERE user_id = ? AND owner_id = ?').bind(id, user.owner).first();
  if (!member) fail(404, 'User nahi mila.');
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
    db.prepare('DELETE FROM members WHERE user_id = ?').bind(id),
    db.prepare('DELETE FROM rights WHERE user_id = ?').bind(id),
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

/* ── stock vouchers, extra details, masters ─────────────── */

function lotInput(line) {
  const expiry = line.expiry || '';
  if (expiry && !isRealDate(expiry)) fail(400, 'Expiry date galat hai.');
  return {
    godown: text(line.godown ?? '', 'Godown', { min: 0, max: 60 }),
    batch: text(line.batch ?? '', 'Batch', { min: 0, max: 40 }),
    expiry,
  };
}

/**
 * Manufacturing journal: components go out of stock; the product and any
 * co-product / by-product / scrap come in, each carrying its share of the cost.
 */
function manufactureInput(m, names) {
  const need = (ok, message) => ok || fail(400, message);
  need(m && typeof m === 'object' && names.has(m.itemId), 'Banne wala item (Name of Product) chunein.');
  need(isQty(m.qty) && m.qty > 0, 'Kitni quantity banani hai, wo daalein.');
  const list = (value, max, label) => {
    need(value == null || (Array.isArray(value) && value.length <= max), `${label} bahut zyada hain.`);
    return value ?? [];
  };
  const stock = (l, label) => {
    need(names.has(l?.itemId) && l.itemId !== m.itemId, `${label}: item sahi chunein (banne wala item khud nahi aa sakta).`);
    need(isQty(l.qty) && l.qty > 0, `${label}: quantity sahi daalein.`);
    need(isMoney(l.rate ?? 0), `${label}: rate sahi daalein.`);
    return { itemId: l.itemId, name: names.get(l.itemId), qty: l.qty, rate: l.rate ?? 0, ...lotInput(l) };
  };
  const components = list(m.components, 300, 'Components').map((l) => stock(l, 'Component'));
  need(components.length > 0, 'Kam se kam ek component (consumption) daalein.');
  const byProducts = list(m.byProducts, 50, 'By-products').map((l) => {
    const alloc = l?.alloc ?? 0;
    need(isPercent(alloc), 'By-product: cost % 0 se 100 ke beech ho.');
    return { ...stock(l, 'Co-product / By-product / Scrap'), ...(alloc > 0 && { alloc }) };
  });
  const costs = list(m.costs, 20, 'Additional costs').map((c) => {
    const percent = c?.percent ?? 0;
    need(Number.isFinite(percent) && percent >= 0 && percent <= 1000 && isMoney(c.amount ?? 0) && (percent > 0 || c.amount > 0), 'Additional cost me % ya amount daalein.');
    return { name: text(c.name, 'Additional cost ka naam', { max: 60 }), ...(percent > 0 ? { percent } : { amount: c.amount }) };
  });
  const calc = computeManufacture({ qty: m.qty, components, byProducts, costs });
  need(calc.primaryCost >= 0, 'By-products ki cost poori cost se zyada ho gayi.');
  need(calc.effectiveCost <= MAX_PAISE, 'Cost bahut badi hai.');
  const product = { itemId: m.itemId, name: names.get(m.itemId), qty: m.qty, rate: calc.effectiveRate, value: calc.primaryCost, dir: 'in', ...lotInput(m) };
  return {
    lines: [
      ...components.map((l) => ({ ...l, dir: 'out' })),
      product,
      ...calc.byProducts.map((l) => ({ ...l, dir: 'in' })),
    ],
    mfg: {
      itemId: m.itemId, qty: m.qty, bom: text(m.bom ?? '', 'BOM', { min: 0, max: 120 }), costs: calc.costs,
      componentCost: calc.componentCost, addlCost: calc.addlCost, effectiveCost: calc.effectiveCost, byCost: calc.byCost, primaryCost: calc.primaryCost, effectiveRate: calc.effectiveRate,
    },
  };
}

async function saveDoc({ db, user, body, id }) {
  if (!Object.hasOwn(DOC_TYPES, body.type)) fail(400, 'Voucher type galat hai.');
  if (!isRealDate(body.date)) fail(400, 'Tarikh galat hai.');
  const narration = text(body.narration ?? '', 'Narration', { min: 0, max: 500 });
  const found = await db.prepare('SELECT id, name FROM items WHERE user_id = ?').bind(user.books).all();
  const names = new Map(found.results.map((i) => [i.id, i.name]));
  const made = body.type === 'Stock Journal' && body.mfg ? manufactureInput(body.mfg, names) : null;
  if (!made && (!Array.isArray(body.lines) || !body.lines.length || body.lines.length > 500)) fail(400, '1 se 500 item daalein.');
  const lines = made?.lines ?? body.lines.map((l) => {
    const counting = body.type === 'Physical Stock';
    if (!names.has(l?.itemId) || !isQty(l.qty) || (!counting && !l.qty) || !isMoney(l.rate ?? 0)) fail(400, 'Item, quantity aur rate sahi daalein.');
    return { itemId: l.itemId, name: names.get(l.itemId), qty: l.qty, rate: l.rate ?? 0, dir: l.dir === 'in' ? 'in' : 'out', ...lotInput(l) };
  });
  if (!isMoney(body.extraCost ?? 0)) fail(400, 'Extra kharch galat hai.');
  const doc = { partyId: String(body.partyId ?? ''), ...(body.type === 'Stock Journal' && !made && body.extraCost && { extraCost: body.extraCost }), ref: text(body.ref ?? '', 'Ref', { min: 0, max: 40 }), lines, ...(made && { mfg: made.mfg }) };
  if (id && !(await db.prepare('SELECT 1 FROM vouchers WHERE id = ? AND user_id = ? AND type = ?').bind(id, user.books, body.type).first())) {
    fail(404, 'Voucher nahi mila.');
  }
  const voucherId = id ?? crypto.randomUUID();
  const fresh = id ? { label: [] } : await newVoucherRow(db, user.books, voucherId, body.type, body.date, narration, { voucherNo: body.voucherNo });
  const saved = id ? await savedMeta(db, user.books, id) : {};
  if (saved.cancelled) fail(409, 'Cancelled voucher badla nahi ja sakta.');
  await db.batch([
    id
      ? db.prepare('UPDATE vouchers SET date = ?, narration = ? WHERE id = ? AND user_id = ?').bind(body.date, narration, id, user.books)
      : fresh.insert,
    saveMeta(db, user.books, voucherId, { ...saved, doc }),
    ...fresh.label,
  ]);
  return json({ id: voucherId }, id ? 200 : 201);
}

/** Change only the extra details: bank date, optional flag, IRN and so on. */
async function updateMeta({ db, user, body, id }) {
  if (!(await db.prepare('SELECT 1 FROM vouchers WHERE id = ? AND user_id = ?').bind(id, user.books).first())) fail(404, 'Voucher nahi mila.');
  const row = await db.prepare('SELECT data FROM voucher_meta WHERE voucher_id = ? AND user_id = ?').bind(id, user.books).first();
  const { doc, ...old } = row ? JSON.parse(row.data) : {};
  if (old.cancelled) fail(409, 'Cancelled voucher badla nahi ja sakta.');
  // Figures of an accounting invoice and the voucher number change only with the voucher itself.
  await saveMeta(db, user.books, id, { ...metaInput({ ...old, ...body, acct: old.acct, bills: old.bills, voucherNo: old.voucherNo }), ...(doc && { doc }) }).run();
  return json({ ok: true });
}

const MASTER_KINDS = ['webtdl', 'group', 'costcentre', 'currency', 'budget', 'unit', 'stockgroup', 'godown', 'pricelist', 'bom', 'employee', 'ledgerx', 'itemx', 'scenario', 'payhead', 'attendance', 'stockcategory', 'costcategory', 'vouchertype', 'gstsetup', 'numbering', 'printsetup', 'tdsnature', 'tcsnature', 'production', 'challan', 'leavetype', 'vchclass', 'companyinfo'];
const OWNER_KINDS = ['webtdl', 'gstsetup', 'numbering', 'printsetup', 'companyinfo'];

function masterInput(body) {
  if (!MASTER_KINDS.includes(body.kind)) fail(400, 'Master type galat hai.');
  const name = text(body.name, 'Naam', { max: 120 });
  const data = body.data && typeof body.data === 'object' ? JSON.stringify(body.data) : '{}';
  if (data.length > 200_000) fail(413, 'Details bahut badi hain.');
  return { kind: body.kind, name, data };
}

/** Company set-up: where the financial year and the books begin, and the company's state. */
function companyInfoInput(value) {
  const info = value && typeof value === 'object' ? value : {};
  const out = {};
  for (const key of ['fyFrom', 'booksFrom']) {
    if (!info[key]) continue;
    if (!isRealDate(info[key])) fail(400, 'Financial year / books ki tarikh galat hai.');
    out[key] = info[key];
  }
  if (out.fyFrom && out.booksFrom && out.booksFrom < out.fyFrom) fail(400, 'Books ki shuruaat financial year se pehle nahi ho sakti.');
  for (const key of ['state', 'country', 'email', 'mailingName', 'pan']) if (info[key]) out[key] = text(info[key], 'Company details', { max: 120 });
  return out;
}

/** A group of the user's own must lead up to one of the predefined groups. */
async function checkGroup(db, books, name, data, id) {
  if (Object.keys(GROUPS).some((g) => g.toLowerCase() === name.toLowerCase())) fail(409, 'Ye pehle se bana hua (predefined) group hai.');
  const others = (await groupMasters(db, books)).filter((m) => m.id !== id);
  const under = String(data.under ?? '');
  const parent = Object.hasOwn(GROUPS, under) ? under : others.find((m) => m.name.toLowerCase() === under.toLowerCase())?.name;
  if (!parent) fail(400, 'Under me sahi group chunein.');
  if (!rootGroup(name, [...others, { kind: 'group', name, data: { under: parent } }])) fail(400, 'Group apne hi neeche nahi aa sakta.');
  return { ...data, under: parent };
}

async function checkUnit(db, books, name, data, id) {
  if (!data.compound) return data;
  const units = (await db.prepare("SELECT id, name FROM masters WHERE user_id = ? AND kind = 'unit'").bind(books).all()).results.filter((u) => u.id !== id);
  const find = (n) => units.find((u) => u.name.toLowerCase() === String(n ?? '').toLowerCase())?.name;
  const [first, base] = [find(data.first), find(data.base)];
  if (!first || !base || first === base) fail(400, 'Compound unit me do alag simple unit chunein.');
  if (!(Number(data.factor) > 0)) fail(400, 'Conversion zero se bada hona chahiye.');
  return { ...data, first, base, factor: Number(data.factor) };
}

/** After a group is renamed or moved: point its children and ledgers at it, and keep every ledger under the right predefined group. */
async function syncGroups(db, books, oldName, newName) {
  if (oldName && oldName.toLowerCase() !== newName.toLowerCase()) {
    await db.batch([
      db.prepare("UPDATE masters SET data = json_set(data, '$.under', ?3) WHERE user_id = ?1 AND kind = 'group' AND lower(json_extract(data, '$.under')) = lower(?2)").bind(books, oldName, newName),
      db.prepare("UPDATE masters SET data = json_set(data, '$.subGroup', ?3) WHERE user_id = ?1 AND kind = 'ledgerx' AND lower(json_extract(data, '$.subGroup')) = lower(?2)").bind(books, oldName, newName),
    ]);
  }
  const groups = await groupMasters(db, books);
  const rows = await db
    .prepare("SELECT l.id, l.grp, json_extract(m.data, '$.subGroup') AS sub FROM masters m JOIN ledgers l ON l.id = m.name AND l.user_id = m.user_id WHERE m.user_id = ? AND m.kind = 'ledgerx' AND json_extract(m.data, '$.subGroup') <> ''")
    .bind(books)
    .all();
  const moved = rows.results.map((r) => ({ id: r.id, from: r.grp, g: rootGroup(r.sub, groups) })).filter((r) => r.g && r.g !== r.from);
  if (!moved.length) return;
  await db
    .prepare(
      `UPDATE ledgers SET grp = (SELECT json_extract(value, '$.g') FROM json_each(?2) WHERE json_extract(value, '$.id') = ledgers.id)
       WHERE user_id = ?1 AND id IN (SELECT json_extract(value, '$.id') FROM json_each(?2))`,
    )
    .bind(books, JSON.stringify(moved))
    .run();
}

async function saveMaster({ db, user, body, id }) {
  const input = masterInput(body);
  const { kind, name } = input;
  let { data } = input;
  if (OWNER_KINDS.includes(kind) && user.role !== 'owner') fail(403, 'Sirf Owner badal sakta hai.');
  const check = { group: checkGroup, unit: checkUnit }[kind];
  if (check) data = JSON.stringify(await check(db, user.books, name, JSON.parse(data), id));
  if (kind === 'companyinfo') data = JSON.stringify(companyInfoInput(JSON.parse(data)));
  const old = kind === 'group' && id ? await db.prepare("SELECT name FROM masters WHERE id = ? AND user_id = ? AND kind = 'group'").bind(id, user.books).first() : null;
  const clash = await db
    .prepare('SELECT 1 FROM masters WHERE user_id = ? AND kind = ? AND name = ? AND id <> ?')
    .bind(user.books, kind, name, id ?? '')
    .first();
  if (clash) fail(409, 'Is naam se pehle se hai.');
  if (!id) {
    const newId = crypto.randomUUID();
    await db.prepare('INSERT INTO masters (id, user_id, kind, name, data) VALUES (?, ?, ?, ?, ?)').bind(newId, user.books, kind, name, data).run();
    return json({ id: newId }, 201);
  }
  const result = await db.prepare('UPDATE masters SET name = ?, data = ? WHERE id = ? AND user_id = ? AND kind = ?').bind(name, data, id, user.books, kind).run();
  if (!result.meta.changes) fail(404, 'Nahi mila.');
  if (kind === 'group') await syncGroups(db, user.books, old?.name, name);
  return json({ ok: true });
}

/** Where each master is referred to: [kind of the children, their key] and the key in a stock item. */
const MASTER_USES = {
  group: { child: ['group', 'under'], detail: 'subGroup' },
  stockgroup: { child: ['stockgroup', 'under'], item: 'stockGroup' },
  stockcategory: { child: ['stockcategory', 'under'], item: 'stockCategory' },
  godown: { child: ['godown', 'under'], item: 'godown' },
  unit: { child: ['unit', 'base'], also: 'first', item: 'unit' },
};

async function rejectUsedMaster(db, books, { kind, name }) {
  const use = MASTER_USES[kind];
  if (!use) return;
  const same = (key) => `lower(json_extract(data, '$.${key}')) = lower(?2)`;
  const child = await db
    .prepare(`SELECT 1 FROM masters WHERE user_id = ?1 AND kind = ?3 AND (${same(use.child[1])}${use.also ? ` OR ${same(use.also)}` : ''}) LIMIT 1`)
    .bind(books, name, use.child[0])
    .first();
  const ledger = use.detail && (await db.prepare(`SELECT 1 FROM masters WHERE user_id = ?1 AND kind = 'ledgerx' AND ${same(use.detail)} LIMIT 1`).bind(books, name).first());
  const item = use.item && (await db.prepare(`SELECT 1 FROM items WHERE user_id = ?1 AND ${same(use.item)} LIMIT 1`).bind(books, name).first());
  if (child || ledger || item) fail(409, 'Ye master use ho raha hai — pehle uske neeche wale group / ledger / item badlein.');
}

async function deleteMaster({ db, user, id }) {
  const row = await db.prepare('SELECT kind, name FROM masters WHERE id = ? AND user_id = ?').bind(id, user.books).first();
  if (row) await rejectUsedMaster(db, user.books, row);
  const result = await db.prepare('DELETE FROM masters WHERE id = ? AND user_id = ?').bind(id, user.books).run();
  if (!result.meta.changes) fail(404, 'Nahi mila.');
  return json({ ok: true });
}

/* ── companies, audit trail, restore ────────────────────── */

const defaultLedgers = (db, userId) =>
  DEFAULT_LEDGERS.map(([name, group]) =>
    db.prepare('INSERT INTO ledgers (id, user_id, name, grp) VALUES (?, ?, ?, ?)').bind(crypto.randomUUID(), userId, name, group),
  );

async function createCompany({ db, user, body }) {
  const name = text(body.company, 'Company ka naam', { max: 80 });
  const id = crypto.randomUUID();
  const info = companyInfoInput(body.info);
  await db.batch([
    ...profileStatements(db, id, body),
    ...(Object.keys(info).length
      ? [db.prepare("INSERT INTO masters (id, user_id, kind, name, data) VALUES (?, ?, 'companyinfo', 'Company', ?)").bind(crypto.randomUUID(), id, JSON.stringify(info))]
      : []),
    db
      .prepare("INSERT INTO users (id, email, company, pw_hash, pw_salt, created_at) VALUES (?, ?, ?, '', '', ?)")
      .bind(id, `company:${id}`, name, now()),
    db.prepare('INSERT INTO companies (id, owner_id) VALUES (?, ?)').bind(id, user.owner),
    ...defaultLedgers(db, id),
  ]);
  return json({ id }, 201);
}

/** Remove one of the owner's extra companies with everything in it. The first company is the login itself and stays. */
async function deleteCompany({ db, user, id }) {
  if (id === user.books) fail(409, 'Khuli hui company delete nahi hoti. Pehle dusri company kholein.');
  if (!(await db.prepare('SELECT 1 FROM companies WHERE id = ? AND owner_id = ?').bind(id, user.owner).first())) fail(404, 'Company nahi mili.');
  await db.batch([
    ...wipe(db, id, ['entries', 'invoices', 'voucher_meta', 'vouchers', 'items', 'ledger_info', 'ledgers', 'masters', 'profiles', 'audit', 'imports']),
    db.prepare('DELETE FROM companies WHERE id = ? AND owner_id = ?').bind(id, user.owner),
    db.prepare("DELETE FROM users WHERE id = ? AND email = ?").bind(id, `company:${id}`),
  ]);
  return json({ ok: true });
}

async function getAudit({ db, user, url }) {
  const cursor = Number(url.searchParams.get('before') || Number.MAX_SAFE_INTEGER);
  if (!Number.isSafeInteger(cursor) || cursor < 1) fail(400, 'Invalid audit cursor');
  const { results } = await db.prepare('SELECT rowid AS seq, at, email, action, detail FROM audit WHERE user_id = ? AND rowid < ? ORDER BY rowid DESC LIMIT 51')
    .bind(user.books, cursor).all();
  return json({ rows: results.slice(0, 50), next: results.length > 50 ? results[49].seq : null });
}

/** What a voucher looked like before it was changed or deleted. */
async function snapshot(db, userId, id) {
  const [voucher, entries, meta, invoice] = await db.batch([
    db.prepare('SELECT type, number, date, narration FROM vouchers WHERE id = ? AND user_id = ?').bind(id, userId),
    db.prepare('SELECT e.ledger_id, l.name, e.amount FROM entries e JOIN ledgers l ON l.id = e.ledger_id WHERE e.voucher_id = ? AND e.user_id = ?').bind(id, userId),
    db.prepare('SELECT data FROM voucher_meta WHERE voucher_id = ? AND user_id = ?').bind(id, userId),
    db.prepare('SELECT data FROM invoices WHERE voucher_id = ? AND user_id = ?').bind(id, userId),
  ]);
  return voucher.results[0] ? { id, ...voucher.results[0], entries: entries.results,
    invoice: JSON.parse(invoice.results[0]?.data || 'null'), meta: JSON.parse(meta.results[0]?.data || '{}') } : null;
}

/** Add masters without replacing books. Updates only touch opening balances. */
async function bulkMasters({ db, user: { books }, body: { kind, rows } }) {
  if (!['items', 'ledgers'].includes(kind) || !Array.isArray(rows) || !rows.length || rows.length > 500)
    fail(400, 'Send 1–500 ledgers or items per batch.');
  const adds = [], updates = [], seen = new Set();
  for (const row of rows) {
    if (!row || typeof row.name !== 'string') fail(400, 'Master name missing.');
    const key = row.name.trim().toLowerCase();
    if (seen.has(key)) fail(400, `Repeated name: ${row.name}`);
    seen.add(key);
    if (kind === 'ledgers' && row.update) updates.push(ledgerInput(row));
    else adds.push(row);
  }
  const { statements } = bulkInsert(db, books, { [kind]: adds }, { newId: () => crypto.randomUUID(), known: new Set() });
  if (updates.length) statements.push(db.prepare(`UPDATE ledgers SET opening = json_extract(j.value, '$.opening')
    FROM json_each(?2) AS j WHERE ledgers.user_id = ?1 AND ledgers.name = json_extract(j.value, '$.name')`)
    .bind(books, JSON.stringify(updates)));
  const results = await db.batch(statements);
  return json({ added: adds.length, updated: updates.length ? results.at(-1).meta.changes : 0 });
}

/**
 * Validate backup / Tally records and turn them into insert statements for one
 * company. `newId` picks each record's id; `known` holds usable ledger ids.
 */
function bulkInsert(db, books, body, { newId, moved, remap, known }) {
  const list = (key) => (Array.isArray(body[key]) ? body[key] : []);
  const ledgers = list('ledgers').map((l) => ({ id: newId(l.id), ...ledgerInput(l) }));
  for (const l of ledgers) known.add(l.id);
  const items = list('items').map((i) => ({ id: newId(i.id), ...itemInput(i) }));
  const vouchers = list('vouchers').map((v) => ({ source: v, id: newId(v.id) }));
  const rows = [];
  const lines = [];
  const invoices = [];
  const metas = [];
  for (const { source: v, id } of vouchers) {
    if (!isRealDate(v.date) || !(VOUCHER_TYPES.includes(v.type) || Object.hasOwn(DOC_TYPES, v.type))) fail(400, `File me galat voucher hai (${v.type} ${v.date}).`);
    rows.push({ id, type: v.type, number: Number(v.number) || rows.length + 1, date: v.date, narration: String(v.narration ?? '').slice(0, 2000) });
    let total = 0;
    (v.entries ?? []).forEach((e, line) => {
      const ledgerId = moved(e.ledgerId);
      if (!known.has(ledgerId) || !Number.isSafeInteger(e.amount)) fail(400, `File me galat entry hai (${v.type} ${v.date}).`);
      total += e.amount;
      lines.push({ v: id, line, ledgerId, amount: e.amount });
    });
    if (total !== 0) fail(400, `Voucher tally nahi karta (${v.type} ${v.date}).`);
    if (v.invoice) invoices.push({ id, data: JSON.stringify(remap(v.invoice)) });
    const meta = { ...metaInput(v.meta), ...(v.doc && { doc: v.doc }) };
    if (Object.keys(meta).length) metas.push({ id, data: JSON.stringify(remap(meta)) });
  }
  const masters = list('masters').map((m) => {
    const clean = masterInput({ ...m, name: moved(m.name), data: remap(m.data ?? {}) });
    return { id: crypto.randomUUID(), ...clean };
  });

  // Chunked: one bound value may not exceed D1's size limit.
  const bulk = (sql, data) =>
    Array.from({ length: Math.ceil(data.length / 1000) }, (_, i) => db.prepare(sql).bind(books, JSON.stringify(data.slice(i * 1000, i * 1000 + 1000))));
  const f = (key) => `json_extract(value, '$.${key}')`;
  return {
    counts: { ledgers: ledgers.length, items: items.length, vouchers: rows.length },
    statements: [
      ...bulk(`INSERT INTO ledgers (id, user_id, name, grp, opening) SELECT ${f('id')}, ?1, ${f('name')}, ${f('group')}, ${f('opening')} FROM json_each(?2)`, ledgers),
      ...bulk(`INSERT INTO ledger_info (ledger_id, user_id, gstin, address) SELECT ${f('id')}, ?1, ${f('gstin')}, ${f('address')} FROM json_each(?2)`, ledgers),
      ...bulk(`INSERT INTO items (id, user_id, name, data) SELECT ${f('id')}, ?1, ${f('name')}, ${f('data')} FROM json_each(?2)`, items),
      ...bulk(`INSERT INTO vouchers (id, user_id, type, number, date, narration) SELECT ${f('id')}, ?1, ${f('type')}, ${f('number')}, ${f('date')}, ${f('narration')} FROM json_each(?2)`, rows),
      ...bulk(`INSERT INTO entries (voucher_id, user_id, line, ledger_id, amount) SELECT ${f('v')}, ?1, ${f('line')}, ${f('ledgerId')}, ${f('amount')} FROM json_each(?2)`, lines),
      ...bulk(`INSERT INTO invoices (voucher_id, user_id, data) SELECT ${f('id')}, ?1, ${f('data')} FROM json_each(?2)`, invoices),
      ...bulk(`INSERT INTO voucher_meta (voucher_id, user_id, data) SELECT ${f('id')}, ?1, ${f('data')} FROM json_each(?2)`, metas),
      ...bulk(`INSERT INTO masters (id, user_id, kind, name, data) SELECT ${f('id')}, ?1, ${f('kind')}, ${f('name')}, ${f('data')} FROM json_each(?2)`, masters),
    ],
  };
}

function profileStatements(db, books, p) {
  if (!(p?.gstin || p?.address || p?.phone)) return [];
  const { gstin, address } = contactInput(p);
  return [db.prepare('INSERT OR REPLACE INTO profiles (user_id, gstin, address, phone) VALUES (?, ?, ?, ?)').bind(books, gstin, address, String(p.phone ?? '').slice(0, 30))];
}

const isBusy = (db, books) =>
  db.prepare('SELECT 1 FROM vouchers WHERE user_id = ?1 UNION ALL SELECT 1 FROM items WHERE user_id = ?1 LIMIT 1').bind(books).first();

const wipe = (db, books, tables) => tables.map((t) => db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(books));

/**
 * Load a small backup into a company that has no vouchers or items yet.
 * Everything gets a new id, and it is all-or-nothing.
 */
async function restore({ db, user, body }) {
  const books = user.books;
  if (await isBusy(db, books)) fail(409, 'Restore sirf khali company me hota hai. Pehle nayi company banayein.');
  const ids = new Map();
  const newId = (old) => {
    const id = crypto.randomUUID();
    if (typeof old === 'string' && old) ids.set(old, id);
    return id;
  };
  const moved = (value) => ids.get(value) ?? value;
  /** Swap old ids for new ones anywhere inside stored JSON. */
  const remap = (value) => JSON.parse(JSON.stringify(value), (_, v) => (typeof v === 'string' ? moved(v) : v));
  const { statements, counts } = bulkInsert(db, books, body, { newId, moved, remap, known: new Set() });
  await db.batch([...wipe(db, books, ['ledger_info', 'ledgers', 'masters']), ...statements, ...profileStatements(db, books, body.profile)]);
  return json(counts, 201);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Large imports arrive in parts: start, any number of batches, finish. An
 * unfinished import may be started again, which clears what it had loaded.
 */
async function importData({ db, user, body }) {
  const books = user.books;
  const open = await db.prepare('SELECT 1 FROM imports WHERE user_id = ?').bind(books).first();
  if (body.phase === 'start') {
    if (!open && (await isBusy(db, books))) fail(409, 'Import sirf khali company me hota hai. Pehle nayi company banayein.');
    await db.batch([
      ...wipe(db, books, ['entries', 'invoices', 'voucher_meta', 'vouchers', 'items', 'ledger_info', 'ledgers', 'masters']),
      db.prepare('INSERT OR REPLACE INTO imports (user_id, at) VALUES (?, ?)').bind(books, now()),
      ...profileStatements(db, books, body.profile),
    ]);
    return json({ ok: true });
  }
  if (!open) fail(409, 'Import shuru nahi hua hai.');
  if (body.phase === 'finish') {
    await db.prepare('DELETE FROM imports WHERE user_id = ?').bind(books).run();
    return json({ ok: true });
  }
  const own = await db.prepare('SELECT id FROM ledgers WHERE user_id = ?').bind(books).all();
  const same = (value) => value;
  const { statements, counts } = bulkInsert(db, books, body, {
    newId: (id) => (typeof id === 'string' && UUID.test(id) ? id : fail(400, 'Import data galat hai.')),
    moved: same,
    remap: same,
    known: new Set(own.results.map((l) => l.id)),
  });
  if (statements.length) await db.batch(statements);
  return json(counts, 201);
}

/** The owner can set a new password for a staff / viewer login. */
async function resetMember({ db, user, body, id }) {
  const password = passwordInput(body.password);
  if (!(await db.prepare('SELECT 1 FROM members WHERE user_id = ? AND owner_id = ?').bind(id, user.owner).first())) fail(404, 'User nahi mila.');
  const salt = randomHex(16);
  await db.batch([
    db.prepare('UPDATE users SET pw_hash = ?, pw_salt = ? WHERE id = ?').bind(await hashPassword(password, salt), salt, id),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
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
  'POST cancel/:id': cancelVoucher,
  'POST items': saveItem,
  'PUT items/:id': saveItem,
  'DELETE items/:id': deleteItem,
  'POST invoices': saveInvoice,
  'PUT invoices/:id': saveInvoice,
  'PUT profile': saveProfile,
  'GET members': listMembers,
  'POST members': createMember,
  'DELETE members/:id': deleteMember,
  'PUT members/:id': resetMember,
  'PUT rights/:id': saveRights,
  'POST docs': saveDoc,
  'PUT docs/:id': saveDoc,
  'PUT meta/:id': updateMeta,
  'POST masters': saveMaster,
  'PUT masters/:id': saveMaster,
  'DELETE masters/:id': deleteMaster,
  'POST companies': createCompany,
  'DELETE companies/:id': deleteCompany,
  'GET audit': getAudit,
  'POST restore': restore,
  'POST import': importData,
  'POST bulk': bulkMasters,
  'POST password': changePassword,
};

/** Owner: everything. Staff: enter and edit. Entry: new vouchers only. Sales: new sales bills only. Viewer: read only. */
function authorize(role, method, resource, body) {
  if (role === 'auditor' && resource === 'audit' && method === 'GET') return;
  if (resource === 'password') return;
  const ownerOnly = ['members', 'rights', 'profile', 'companies', 'audit', 'restore', 'import', 'bulk'].includes(resource) || method === 'DELETE';
  const creates = method === 'POST' && ((role === 'entry' && ['vouchers', 'invoices', 'docs'].includes(resource)) || (role === 'sales' && resource === 'invoices' && body.kind === 'sales'));
  if (role !== 'owner' && (ownerOnly || !(method === 'GET' || role === 'staff' || creates))) fail(403, 'Aapko iski permission nahi hai.');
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
      if (raw.length > ({ restore: 1_800_000, import: 1_500_000 }[resource] ?? 300_000)) fail(413, 'Request bahut badi hai.');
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
      authorize(ctx.user.role, request.method, resource, ctx.body);
      const { user } = ctx;
      user.owner = user.books;
      const company = request.headers.get('x-company');
      if (company && company !== user.owner) {
        const row = await env.DB
          .prepare('SELECT u.company FROM companies c JOIN users u ON u.id = c.id WHERE c.id = ? AND c.owner_id = ?')
          .bind(company, user.owner)
          .first();
        if (!row) fail(403, 'Ye company aapki nahi hai.', 'bad_company');
        Object.assign(user, { books: company, company: row.company });
      }
      if (request.method !== 'GET') await rejectBlockedType(ctx, resource);
      // Import batches are logged once, when the import finishes.
      if (request.method !== 'GET' && resource !== 'password' && !(resource === 'import' && ctx.body.phase !== 'finish')) {
        const tracked = ['vouchers', 'invoices', 'docs', 'meta', 'cancel'].includes(resource);
        const before = id && tracked ? await snapshot(env.DB, user.books, id) : null;
        if (before?.meta.doc && ['docs', 'cancel', 'vouchers'].includes(resource) &&
            await env.DB.prepare("SELECT 1 FROM invoices WHERE user_id=? AND json_extract(data,'$.tracking')=?").bind(user.books, id).first()) {
          fail(409, 'Remove the linked invoice before changing this challan.');
        }
        const response = await handler(ctx);
        // Any other change ends an unfinished import, so restarting it can never wipe new work.
        if (resource !== 'import') await env.DB.prepare('DELETE FROM imports WHERE user_id = ?').bind(user.books).run();
        const { password, ...sent } = ctx.body;
        const voucherId = tracked && (id || (await response.clone().json()).id);
        const after = voucherId && request.method !== 'DELETE' ? await snapshot(env.DB, user.books, voucherId) : null;
        const detail = tracked ? JSON.stringify({ voucherId, before, after }) : JSON.stringify(resource === 'restore' ? {} : sent).slice(0, 4000);
        await env.DB
          .prepare('INSERT INTO audit (user_id, at, email, action, detail) VALUES (?, ?, ?, ?, ?)')
          .bind(user.books, now(), user.email, `${request.method} ${resource}`, detail)
          .run();
        return response;
      }
    }
    return await handler(ctx);
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message, code: err.code }, err.status);
    console.error(err);
    return json({ error: 'Server me kuch gadbad hui. Dobara try karein.' }, 500);
  }
}
