/** Pure rules for the extra tools. Money is in paise. */
import { movements, numberOf } from './books.js';

/** Salary income tax, new regime, tax year 2026-27. Takes yearly gross salary. */
export function salaryTax(gross) {
  const rupees = gross / 100;
  const income = Math.max(0, rupees - 75_000);
  const slabTax = (n) => [5, 10, 15, 20, 25, 30]
    .reduce((t, rate, i) => t + (Math.max(0, Math.min(n, i === 5 ? Infinity : (i + 2) * 400_000) - (i + 1) * 400_000) * rate) / 100, 0);
  let tax = slabTax(income);
  // Rebate up to ₹12 lakh, with marginal relief just above it.
  tax = income <= 1_200_000 ? 0 : Math.min(tax, income - 1_200_000);
  const bands = [[20_000_000, 0.25, 0.15], [10_000_000, 0.15, 0.10], [5_000_000, 0.10, 0]];
  const band = bands.find(([limit]) => income > limit);
  if (band) {
    const [limit, rate, below] = band;
    tax = Math.min(tax * (1 + rate), slabTax(limit) * (1 + below) + income - limit);
  }
  return { taxable: Math.round(income * 100), tax: Math.round(tax * 1.04) * 100 };
}

/** Gratuity estimate on last basic pay: 15/26 per year, after 5 years, capped at ₹20 lakh. */
export function gratuity(basic, joined, asOf) {
  const [a, b] = [new Date(joined), new Date(asOf)];
  if (!joined || !(b >= a)) return { years: 0, amount: 0 };
  const months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth() - (b.getUTCDate() < a.getUTCDate() ? 1 : 0);
  const completed = Math.floor(months / 12);
  if (completed < 5) return { years: completed, amount: 0 };
  const years = completed + (months % 12 >= 6 ? 1 : 0);
  return { years, amount: Math.min(Math.round(((basic || 0) * 15 * years) / 26), 200_000_000) };
}

/** EPFO ECR text. `rows` are payslip rows with uan, present and days. */
export function pfEcr(rows) {
  const r = (paise) => Math.round((paise || 0) / 100);
  return rows.filter((x) => x.pf > 0).map((x) => {
    const wage = Math.min(r(x.basic), 15_000);
    const eps = Math.round(wage * 0.0833);
    return [x.uan || '', x.name, r(x.gross), wage, wage, wage, r(x.pf), eps, r(x.employerPf) - eps,
      Math.max(0, Math.round((x.days || 0) - (x.present ?? x.days ?? 0))), 0].join('#~#');
  }).join('\r\n');
}

const billKey = (gstin, number) => `${gstin}|${String(number).toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+/, '')}`;

/** Match the portal's GSTR-2B JSON against purchase bills and debit notes of the same period. */
export function match2b(json, vouchers) {
  // GSTR-2A has b2b / cdn at the top level, with tax under itms[].itm_det.
  const is2a = Array.isArray(json?.b2b) || Array.isArray(json?.cdn);
  const doc = is2a ? { b2b: json.b2b, cdnr: (json.cdn ?? []).map((s) => ({ ...s, nt: (s.nt ?? []).map((n) => ({ ...n, typ: n.ntty, ntnum: n.nt_num })) })) } : (json?.data?.docdata ?? json?.docdata);
  if (!doc) throw new Error('Ye GSTR-2A / 2B ki JSON file nahi lagti.');
  const paise = (n) => Math.round(Number(n || 0) * 100);
  const portal = new Map();
  const add = (kind, supplier, d, number) => {
    const parts = d.items ?? d.itms?.map((i) => i.itm_det) ?? [d];
    const total = (...keys) => parts.reduce((t, p) => t + paise(keys.map((k) => p[k]).find((v) => v != null)), 0);
    portal.set(`${kind}|${billKey(supplier.ctin, number)}`, {
      gstin: supplier.ctin, name: supplier.trdnm ?? '', number,
      taxable: total('txval'), tax: total('igst', 'iamt') + total('cgst', 'camt') + total('sgst', 'samt'),
    });
  };
  for (const s of doc.b2b ?? []) for (const d of s.inv ?? []) add('purchase', s, d, d.inum);
  for (const s of doc.cdnr ?? []) for (const d of s.nt ?? []) if ((d.typ ?? 'C') === 'C') add('debit_note', s, d, d.ntnum);

  const rows = [];
  for (const v of vouchers) {
    const i = v.invoice;
    if (!i || !['purchase', 'debit_note'].includes(i.kind) || !i.party.gstin) continue;
    const key = `${i.kind}|${billKey(i.party.gstin, i.ref || numberOf(v))}`;
    const theirs = portal.get(key);
    portal.delete(key);
    const tax = i.cgst + i.sgst + i.igst;
    const same = theirs && Math.abs(theirs.taxable - i.taxable) <= 100 && Math.abs(theirs.tax - tax) <= 100;
    rows.push({ status: !theirs ? 'Sirf books me' : same ? 'Match' : 'Amount alag', gstin: i.party.gstin, name: i.party.name,
      number: i.ref || numberOf(v), date: v.date, book: tax, portal: theirs?.tax ?? 0 });
  }
  for (const p of portal.values()) rows.push({ status: 'Sirf 2B me', gstin: p.gstin, name: p.name, number: p.number, date: '', book: 0, portal: p.tax });
  return rows;
}

/** Closing stock at FIFO cost, to compare with the weighted average used in the accounts. */
export function fifoStock(items, vouchers, to = '') {
  const all = movements(items, vouchers, to);
  return items.map((item) => {
    const layers = [];
    let rate = item.openingRate || 0;
    let short = 0;
    for (const m of all) {
      if (m.itemId !== item.id || !m.qty) continue;
      if (!m.date) rate = item.openingRate || 0;
      else if (m.qty > 0 && m.costQty > 0) rate = m.cost / m.costQty;
      let qty = m.qty;
      if (qty > 0) {
        const cover = Math.min(short, qty);
        short -= cover;
        if (qty > cover) layers.push({ qty: qty - cover, rate });
        continue;
      }
      qty = -qty;
      while (qty > 1e-9 && layers.length) {
        const used = Math.min(qty, layers[0].qty);
        layers[0].qty -= used;
        qty -= used;
        if (layers[0].qty <= 1e-9) layers.shift();
      }
      short += qty;
    }
    const qty = layers.reduce((t, l) => t + l.qty, 0) - short;
    return { item, qty: Math.round(qty * 1000) / 1000, value: Math.round(layers.reduce((t, l) => t + l.qty * l.rate, 0)) };
  });
}

/* ── password-locked backup (AES-GCM) ── */

const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function keyFrom(password, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 310_000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function lockBackup(data, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFrom(password, salt), new TextEncoder().encode(JSON.stringify(data)));
  return JSON.stringify({ locked: 1, salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(sealed)) });
}

export async function unlockBackup(text, password) {
  const file = JSON.parse(text);
  if (file.locked !== 1) throw new Error('Ye password wali backup file nahi hai.');
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(file.iv) }, await keyFrom(password, unb64(file.salt)), unb64(file.data));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    throw new Error('Password galat hai ya file kharab hai.');
  }
}
