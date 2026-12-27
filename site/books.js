/**
 * Accounting rules shared by the browser (site/app.js) and the API
 * (functions/api). Pure functions only — no DOM, no database.
 *
 * Money is always an integer number of paise. Debit is positive, credit is
 * negative, so every balanced voucher sums to exactly 0.
 */

/**
 * The 28 groups TallyPrime ships with: 15 primary groups and 13 sub-groups.
 * The key is what is stored with each ledger, so it never changes; `label` is
 * the name shown on screen where it differs, `parent` makes it a sub-group.
 */
export const GROUPS = {
  'Cash-in-Hand': { nature: 'asset', parent: 'Current Assets' },
  'Bank Accounts': { nature: 'asset', parent: 'Current Assets' },
  'Sundry Debtors': { nature: 'asset', parent: 'Current Assets' },
  'Current Assets': { nature: 'asset' },
  'Fixed Assets': { nature: 'asset' },
  Investments: { nature: 'asset' },
  'Capital Account': { nature: 'liability' },
  Loans: { nature: 'liability', label: 'Loans (Liability)' },
  'Sundry Creditors': { nature: 'liability', parent: 'Current Liabilities' },
  'Duties & Taxes': { nature: 'liability', parent: 'Current Liabilities' },
  'Current Liabilities': { nature: 'liability' },
  'Sales Accounts': { nature: 'income', direct: true },
  'Direct Incomes': { nature: 'income', direct: true },
  'Indirect Incomes': { nature: 'income', direct: false },
  'Purchase Accounts': { nature: 'expense', direct: true },
  'Direct Expenses': { nature: 'expense', direct: true },
  'Indirect Expenses': { nature: 'expense', direct: false },
  'Reserves & Surplus': { nature: 'liability', parent: 'Capital Account' },
  'Branch / Divisions': { nature: 'liability' },
  'Bank OD A/c': { nature: 'liability', parent: 'Loans' },
  'Secured Loans': { nature: 'liability', parent: 'Loans' },
  'Unsecured Loans': { nature: 'liability', parent: 'Loans' },
  Provisions: { nature: 'liability', parent: 'Current Liabilities' },
  'Suspense A/c': { nature: 'liability' },
  'Deposits (Asset)': { nature: 'asset', parent: 'Current Assets' },
  'Loans & Advances (Asset)': { nature: 'asset', parent: 'Current Assets' },
  'Misc. Expenses (Asset)': { nature: 'asset', label: 'Misc. Expenses (ASSET)' },
  'Stock-in-Hand': { nature: 'asset', parent: 'Current Assets' },
};

export const groupLabel = (name) => GROUPS[name]?.label ?? name;

const customGroups = (masters) => masters.filter((m) => m.kind === 'group');

/** The predefined group a group (predefined or the user's own) finally sits under; null when it leads nowhere. */
export function rootGroup(name, masters = []) {
  const under = new Map(customGroups(masters).map((m) => [m.name.toLowerCase(), m.data?.under]));
  for (let g = name, i = 0; g && i < 30; g = under.get(String(g).toLowerCase()), i += 1) {
    if (Object.hasOwn(GROUPS, g)) return g;
  }
  return null;
}

/** Every group, predefined first, as { name, label, parent, custom }. `parent` is '' for a primary group. */
export function groupList(masters = []) {
  const fixed = Object.entries(GROUPS).map(([name, g]) => ({ name, label: g.label ?? name, parent: g.parent ?? '', custom: false }));
  const own = customGroups(masters)
    .filter((m) => !Object.hasOwn(GROUPS, m.name) && rootGroup(m.name, masters))
    .map((m) => ({ name: m.name, label: m.name, parent: m.data.under, custom: true }));
  return [...fixed, ...own];
}

/** The group a ledger is shown under: its own sub-group while that still exists, else its predefined group. */
export function ledgerGroup(ledger, masters = []) {
  const sub = masters.find((m) => m.kind === 'ledgerx' && m.name === ledger.id)?.data?.subGroup;
  return sub && rootGroup(sub, masters) === ledger.group && !Object.hasOwn(GROUPS, sub) ? sub : ledger.group;
}

/** Indian states and union territories with their GST state code. */
export const STATES = [['Andaman & Nicobar Islands', '35'], ['Andhra Pradesh', '37'], ['Arunachal Pradesh', '12'], ['Assam', '18'], ['Bihar', '10'], ['Chandigarh', '04'], ['Chhattisgarh', '22'],
  ['Dadra & Nagar Haveli and Daman & Diu', '26'], ['Delhi', '07'], ['Goa', '30'], ['Gujarat', '24'], ['Haryana', '06'], ['Himachal Pradesh', '02'], ['Jammu & Kashmir', '01'], ['Jharkhand', '20'],
  ['Karnataka', '29'], ['Kerala', '32'], ['Ladakh', '38'], ['Lakshadweep', '31'], ['Madhya Pradesh', '23'], ['Maharashtra', '27'], ['Manipur', '14'], ['Meghalaya', '17'], ['Mizoram', '15'],
  ['Nagaland', '13'], ['Odisha', '21'], ['Puducherry', '34'], ['Punjab', '03'], ['Rajasthan', '08'], ['Sikkim', '11'], ['Tamil Nadu', '33'], ['Telangana', '36'], ['Tripura', '16'],
  ['Uttar Pradesh', '09'], ['Uttarakhand', '05'], ['West Bengal', '19']];

/** GST state code of a party: from its GSTIN, else from the state chosen in its master. */
export const stateCodeOf = (gstin, stateName) => (gstin || '').slice(0, 2) || STATES.find(([name]) => name === stateName)?.[1] || '';

export const REGISTRATION_TYPES = ['Regular', 'Composition', 'Unregistered', 'Consumer'];

/** Start of the financial year holding `date`; `fyFrom` (YYYY-MM-DD) gives the month and day it begins on. */
export function financialYear(date, fyFrom = '') {
  const start = /^\d{4}-\d{2}-\d{2}$/.test(fyFrom) ? fyFrom.slice(5) : '04-01';
  const year = Number(date.slice(0, 4)) - (date.slice(5) < start ? 1 : 0);
  const from = `${year}-${start}`;
  const next = new Date(Date.UTC(year + 1, Number(start.slice(0, 2)) - 1, Number(start.slice(3))) - 86_400_000);
  return { from, to: next.toISOString().slice(0, 10) };
}

/** Vouchers that carry no accounts. 1 / -1 = goods in / out, 0 = order only. */
export const DOC_TYPES = {
  'Sales Order': 0,
  'Purchase Order': 0,
  'Delivery Note': -1,
  'Receipt Note': 1,
  'Rejections In': 1,
  'Rejections Out': -1,
  'Material In': 1,
  'Material Out': -1,
  'Job Work In Order': 0,
  'Job Work Out Order': 0,
  'Stock Journal': 'journal',
  'Physical Stock': 'count',
};

export const VOUCHER_TYPES = ['Payment', 'Receipt', 'Contra', 'Journal', 'Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Memorandum', 'Reversing Journal'];

/** Recorded, but never counted in the books. */
export const NON_BOOK_TYPES = ['Memorandum', 'Reversing Journal'];

/** Item invoices. `stock` is the direction goods move; `partyDr` the party's side. */
export const INVOICE_KINDS = {
  sales: { type: 'Sales', label: 'Sales Invoice', group: 'Sales Accounts', ledger: 'Sales', tax: 'Output', partyDr: true, stock: -1 },
  purchase: { type: 'Purchase', label: 'Purchase Bill', group: 'Purchase Accounts', ledger: 'Purchase', tax: 'Input', partyDr: false, stock: 1 },
  credit_note: { type: 'Credit Note', label: 'Credit Note (Sales return)', group: 'Sales Accounts', ledger: 'Sales', tax: 'Output', partyDr: false, stock: 1 },
  debit_note: { type: 'Debit Note', label: 'Debit Note (Purchase return)', group: 'Purchase Accounts', ledger: 'Purchase', tax: 'Input', partyDr: true, stock: -1 },
};

export const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/;

/** The number printed on a voucher: its own series / Tally number, else the running number. */
export const numberOf = (v) => v.meta?.voucherNo || String(v.number);

/** Price list rows are kept one per level + item + starting quantity + date. */
export const priceName = (p, item) => `${p.level} · ${item}${p.minQty ? ` · ${p.minQty}+` : ''}${p.from ? ` · ${p.from} se` : ''}`;

/** The price list row in force: newest date first, then the largest quantity slab reached. */
export function priceFor(masters, level, itemId, qty, date) {
  const rows = masters.map((m) => m.data).filter((p) => level && p.level === level && p.itemId === itemId && (p.from || '') <= date);
  const newest = rows.reduce((d, p) => ((p.from || '') > d ? p.from : d), '');
  return rows.filter((p) => (p.from || '') === newest && (p.minQty || 0) <= qty).sort((a, b) => (b.minQty || 0) - (a.minQty || 0))[0];
}

/** Numbering rule of one voucher type on a date: text around the number and the dates that share a count. */
export function series(setup = {}, date) {
  const year = Number(date.slice(0, 4)) - (date.slice(5, 7) < '04' ? 1 : 0);
  const fy = `${String(year).slice(2)}-${String(year + 1).slice(2)}`;
  const fill = (s) => String(s ?? '').slice(0, 30).replaceAll('{FY}', fy).replaceAll('{MM}', date.slice(5, 7));
  const whole = (n, max) => Math.min(Math.max(Math.floor(Number(n) || 0), 0), max);
  const [from, to] = { yearly: [`${year}-04-01`, `${year + 1}-03-31`], monthly: [`${date.slice(0, 7)}-01`, `${date.slice(0, 7)}-31`] }[setup.restart] ?? ['0000-01-01', '9999-12-31'];
  return { prefix: fill(setup.prefix), suffix: fill(setup.suffix), width: whole(setup.width, 10), start: whole(setup.start, 1e9), from, to };
}

/** Share `total` in the proportion of `weights`; the last weighted row takes the odd paise. */
export function spread(weights, total) {
  const whole = weights.reduce((t, w) => t + w, 0);
  if (!whole) return weights.map((_, i) => (i ? 0 : total));
  const last = weights.findLastIndex((w) => w > 0);
  let left = total;
  return weights.map((w, i) => {
    const part = i === last ? left : Math.round(total * (w / whole));
    left -= part;
    return part;
  });
}

/**
 * GST totals for invoice lines. qty may have 3 decimals; rate is in paise.
 * `billed` is the charged quantity when it differs from the goods moved. Extra
 * charges marked `taxed` join the taxable value of the items; others are added after tax.
 */
export function computeInvoice(lines, interstate = false, reverse = false, extras = []) {
  const goods = lines.map((l) => Math.round(Math.round((l.billed ?? l.qty) * l.rate) * (1 - (l.disc || 0) / 100)));
  const charge = (taxed) => extras.filter((x) => Boolean(x.taxed) === taxed).reduce((t, x) => t + x.amount, 0);
  const untaxed = charge(false);
  const addl = spread(goods, charge(true));
  const landed = spread(goods, untaxed);
  const out = lines.map(({ addl: _a, landed: _l, ...l }, i) => {
    const taxable = goods[i] + addl[i];
    const half = interstate ? 0 : Math.round((taxable * l.gst) / 200);
    const igst = interstate ? Math.round((taxable * l.gst) / 100) : 0;
    const cess = Math.round((taxable * (l.cessRate || 0)) / 100);
    return { ...l, ...(addl[i] && { addl: addl[i] }), ...(landed[i] && { landed: landed[i] }), taxable, cgst: half, sgst: half, igst, cess };
  });
  const add = (key) => out.reduce((t, l) => t + l[key], 0);
  const [taxable, cgst, sgst, igst, cess] = ['taxable', 'cgst', 'sgst', 'igst', 'cess'].map(add);
  // Under reverse charge the buyer pays the tax to the government, not to the seller.
  const exact = untaxed + (reverse ? taxable : taxable + cgst + sgst + igst + cess);
  const total = Math.round(exact / 100) * 100; // invoices are rounded to the rupee
  return { lines: out, taxable, cgst, sgst, igst, cess, roundOff: total - exact, total };
}

const round3 = (n) => Math.round(n * 1000) / 1000;

// Consume quantities in line order, without merging different batches or godowns.
export function unbilled(lines, billed) {
  const key = l => JSON.stringify([l.itemId, l.batch || '', l.godown || '']);
  const used = new Map();
  for (const l of billed) used.set(key(l), round3((used.get(key(l)) || 0) + l.qty));
  const remaining = lines.map(l => {
    const taken = Math.min(used.get(key(l)) || 0, l.qty);
    used.set(key(l), round3((used.get(key(l)) || 0) - taken));
    return { ...l, qty: round3(l.qty - taken) };
  });
  return { remaining, excess: [...used.values()].some(q => q > 0) };
}

export function trackedLines(vouchers) {
  const map = new Map();
  for (const { invoice } of vouchers) if (invoice?.tracking) {
    if (!map.has(invoice.tracking)) map.set(invoice.tracking, []);
    map.get(invoice.tracking).push(...invoice.lines);
  }
  return map;
}

/**
 * Every stock movement in date order. `qty` is signed; `cost` / `costQty` feed
 * the weighted average. An invoice made against a delivery / receipt note
 * (`invoice.tracking`) moves no goods again.
 */
export function movements(items, vouchers, to = '') {
  const invoiced = trackedLines(vouchers.filter(v => !to || v.date <= to));
  const list = items.flatMap((i) => (i.openingLots?.length ? i.openingLots : [{ qty: i.openingQty, godown: i.godown }])
    .map((o) => ({ itemId: i.id, date: '', qty: o.qty, godown: o.godown || '', batch: o.batch || '', expiry: o.expiry || '', cost: 0, costQty: 0 })));
  const sorted = vouchers.filter((v) => (v.invoice || v.doc) && (!to || v.date <= to)).sort((a, b) => a.date.localeCompare(b.date));
  for (const v of sorted) {
    const add = (l, qty, cost = 0, costQty = 0) =>
      list.push({ itemId: l.itemId, date: v.date, qty, cost, costQty, godown: l.godown || '', batch: l.batch || '', expiry: l.expiry || '', v });
    if (v.invoice) {
      const kind = INVOICE_KINDS[v.invoice.kind];
      const buying = kind.group === 'Purchase Accounts';
      for (const l of v.invoice.lines) {
        add(l, v.invoice.tracking || l.tracked ? 0 : kind.stock * l.qty, buying ? kind.stock * (l.taxable + (l.landed || 0)) : 0, buying ? kind.stock * l.qty : 0);
      }
      continue;
    }
    const effect = DOC_TYPES[v.type];
    // Extra production cost of a manufacturing journal goes into the goods produced.
    const made = effect === 'journal' && v.doc.extraCost ? v.doc.lines.filter((l) => l.dir === 'in') : [];
    const values = made.map((l) => l.qty * (l.rate || 0));
    const share = spread(values.some(Boolean) ? values : made.map((l) => l.qty), v.doc.extraCost || 0);
    const pending = v.type === 'Receipt Note' ? unbilled(v.doc.lines, invoiced.get(v.id) || []).remaining : null;
    for (const [index, l] of v.doc.lines.entries()) {
      if (pending) {
        const qty = l.rate > 0 ? pending[index].qty : 0;
        add(l, l.qty, Math.round(qty * (l.rate || 0)), qty);
        continue;
      }
      if (effect === 'count') {
        const book = list
          .filter((m) => m.itemId === l.itemId && (!l.godown || m.godown === l.godown) && (!l.batch || m.batch === l.batch))
          .reduce((t, m) => t + m.qty, 0);
        add(l, round3(l.qty - book));
        continue;
      }
      const sign = effect === 'journal' ? (l.dir === 'in' ? 1 : -1) : effect;
      if (!sign) continue;
      const more = share[made.indexOf(l)] ?? 0;
      const costs = sign > 0 && (l.rate > 0 || l.value > 0 || more > 0) && effect === 'journal';
      // A manufacturing journal gives each item produced its exact share of the cost (`value`).
      add(l, sign * l.qty, costs ? (l.value ?? Math.round(l.qty * (l.rate || 0))) + more : 0, costs ? l.qty : 0);
    }
  }
  return list;
}

/** Quantities and value per item, at weighted average cost. */
export function stockSummary(items, vouchers, { from = '', to = '' } = {}) {
  const all = movements(items, vouchers, to);
  const byItem = new Map();
  for (const m of all) {
    if (!byItem.has(m.itemId)) byItem.set(m.itemId, []);
    byItem.get(m.itemId).push(m);
  }
  return items.map((item) => {
    const opening = Math.round(item.openingQty * item.openingRate);
    let [costQty, costValue, openingQty, inQty, outQty] = [item.openingQty, opening, 0, 0, 0];
    let [beforeQty, beforeValue] = [costQty, costValue];
    for (const m of byItem.get(item.id) ?? []) {
      const before = !m.date || (from && m.date < from);
      if (before) openingQty += m.qty;
      else if (m.qty > 0) inQty += m.qty;
      else outQty -= m.qty;
      costQty += m.costQty;
      costValue += m.cost;
      if (before) {
        beforeQty += m.costQty;
        beforeValue += m.cost;
      }
    }
    const value = (qty, q, total) => (qty > 0 && q > 0 ? Math.round((qty * total) / q) : 0);
    const closingQty = round3(openingQty + inQty - outQty);
    return {
      item,
      openingQty: round3(openingQty),
      openingValue: from ? value(openingQty, beforeQty, beforeValue) : opening,
      inQty: round3(inQty),
      outQty: round3(outQty),
      closingQty,
      closingValue: value(closingQty, costQty, costValue),
    };
  });
}

/** GST from item invoices; returns reduce the figures they reverse. */
export function gstSummary(vouchers, { from = '', to = '' } = {}) {
  const zero = () => ({ taxable: 0, cgst: 0, sgst: 0, igst: 0, cess: 0, total: 0 });
  const result = { outward: zero(), inward: zero(), rcm: zero(), rows: [], hsn: [] };
  const hsn = new Map();
  for (const v of vouchers) {
    // An accounting invoice (no items) keeps its GST figures in `meta.acct`.
    const inv = v.invoice ?? v.meta?.acct;
    if (!inv || !Object.hasOwn(INVOICE_KINDS, inv.kind) || (from && v.date < from) || (to && v.date > to)) continue;
    const kind = INVOICE_KINDS[inv.kind];
    const outward = kind.tax === 'Output';
    const sign = inv.kind === 'credit_note' || inv.kind === 'debit_note' ? -1 : 1;
    const target = outward ? result.outward : result.inward;
    for (const key of Object.keys(target)) {
      const isTax = key !== 'taxable' && key !== 'total';
      if (isTax && ((outward && inv.reverse) || (!outward && inv.noItc))) continue;
      target[key] += sign * (inv[key] || 0);
    }
    if (!outward && inv.reverse) for (const key of Object.keys(target)) result.rcm[key] += sign * (inv[key] || 0);
    result.rows.push({ voucher: v, inv, sign, outward });
    if (!outward) continue;
    for (const l of inv.lines) {
      const key = `${l.hsn ?? ''}|${l.gst}`;
      const row = hsn.get(key) ?? { hsn: l.hsn ?? '', gst: l.gst, qty: 0, taxable: 0, tax: 0 };
      row.qty += sign * (l.qty ?? 0);
      row.taxable += sign * l.taxable;
      row.tax += sign * (l.cgst + l.sgst + l.igst);
      hsn.set(key, row);
    }
  }
  result.hsn = [...hsn.values()];
  const tax = (t) => t.cgst + t.sgst + t.igst;
  result.netPayable = tax(result.outward) + tax(result.rcm) - tax(result.inward);
  result.netCess = result.outward.cess + result.rcm.cess - result.inward.cess;
  return result;
}

/** Party balances aged first-in-first-out, in 0-30 / 31-60 / 61-90 / 90+ days. */
export function outstanding(ledgers, vouchers, group, asOf) {
  const sign = group === 'Sundry Debtors' ? 1 : -1;
  const bal = balances(ledgers, vouchers, { to: asOf });
  const newestFirst = vouchers.filter((v) => v.date <= asOf).sort((a, b) => b.date.localeCompare(a.date));
  return ledgers
    .filter((l) => l.group === group && bal.get(l.id).closing !== 0)
    .map((l) => {
      const total = sign * bal.get(l.id).closing;
      const buckets = [0, 0, 0, 0];
      let left = Math.max(total, 0);
      for (const v of newestFirst) {
        for (const e of v.entries) {
          if (!left || e.ledgerId !== l.id || sign * e.amount <= 0) continue;
          const part = Math.min(left, sign * e.amount);
          const days = Math.round((Date.parse(asOf) - Date.parse(v.date)) / 86_400_000);
          buckets[days <= 30 ? 0 : days <= 60 ? 1 : days <= 90 ? 2 : 3] += part;
          left -= part;
        }
      }
      buckets[3] += left; // whatever remains comes from the opening balance
      return { id: l.id, name: l.name, total, buckets };
    });
}

/* ── Phase 2: strict double entry, bill-wise, accounting invoice, manufacturing ── */

/** Groups whose ledgers are cash or bank: the only ones a Contra may use. */
export const CASH_GROUPS = ['Cash-in-Hand', 'Bank Accounts', 'Bank OD A/c'];

/** Tally's four ways to tie an amount to a party's bills. */
export const BILL_TYPES = ['New Ref', 'Agst Ref', 'Advance', 'On Account'];

/** What a voucher is called on screen. */
export const typeLabel = (v) => (v.doc?.mfg ? 'Manufacturing Journal' : v.type);

/**
 * Why a voucher may not be posted; '' when it is sound. Total Dr must equal
 * total Cr to the paisa, and each type keeps to its own kind of ledger.
 * `groupOf(ledgerId)` gives the predefined group of a ledger.
 */
export function voucherProblem(type, entries, groupOf = () => '') {
  if (!Array.isArray(entries) || entries.length < 2) return 'Kam se kam ek Dr aur ek Cr line chahiye.';
  let dr = 0;
  let cr = 0;
  for (const e of entries) {
    if (!e || typeof e.ledgerId !== 'string' || !e.ledgerId) return 'Har line me ledger chunein.';
    if (!Number.isSafeInteger(e.amount) || e.amount === 0 || Math.abs(e.amount) > MAX_PAISE) return 'Har line me sahi amount daalein.';
    if (e.amount > 0) dr += e.amount;
    else cr -= e.amount;
  }
  if (dr !== cr) return `Debit aur Credit barabar hone chahiye (Dr ${formatMoney(dr)}, Cr ${formatMoney(cr)}).`;
  const cash = (e) => CASH_GROUPS.includes(groupOf(e.ledgerId));
  if (type === 'Contra' && !entries.every(cash)) return 'Contra me sirf Cash / Bank ledger aate hain.';
  if (type === 'Payment' && !entries.some((e) => e.amount < 0 && cash(e))) return 'Payment me Cash / Bank ledger Credit hona chahiye.';
  if (type === 'Receipt' && !entries.some((e) => e.amount > 0 && cash(e))) return 'Receipt me Cash / Bank ledger Debit hona chahiye.';
  return '';
}

/** Bill-wise rows of a voucher: each ledger's rows must add up to exactly what the voucher posts to it. */
export function billsProblem(bills, entries) {
  if (bills == null) return '';
  if (!Array.isArray(bills) || bills.length > 500) return 'Bill-wise details galat hain.';
  const posted = new Map();
  for (const e of entries) posted.set(e.ledgerId, (posted.get(e.ledgerId) ?? 0) + e.amount);
  const split = new Map();
  for (const b of bills) {
    if (!b || !posted.has(b.ledgerId) || !Number.isSafeInteger(b.amount) || b.amount === 0) return 'Bill-wise details galat hain.';
    if (b.type && !BILL_TYPES.includes(b.type)) return 'Bill-wise ka type galat hai.';
    const ref = String(b.ref ?? '');
    if (ref.length > 60) return 'Bill ka naam bahut lamba hai.';
    if (b.type && b.type !== 'On Account' && !ref.trim()) return 'Bill-wise me bill ka naam (reference) daalein.';
    split.set(b.ledgerId, (split.get(b.ledgerId) ?? 0) + b.amount);
  }
  for (const [ledgerId, total] of split) {
    if (total !== posted.get(ledgerId)) return `Bill-wise ka jod (${formatMoney(Math.abs(total))}) ledger ki amount (${formatMoney(Math.abs(posted.get(ledgerId)))}) se alag hai.`;
  }
  return '';
}

/**
 * Bills of one party that are still open, oldest first, as { ref, date, amount }
 * (Dr positive). This is what "Agst Ref" offers. `openBills` are the party's
 * opening bills; `exceptId` leaves out the voucher being altered.
 */
export function pendingBills(ledgerId, vouchers, openBills = [], exceptId = '') {
  const map = new Map();
  const add = (ref, date, amount) => {
    const row = map.get(ref) ?? { ref, date, amount: 0 };
    row.amount += amount;
    map.set(ref, row);
  };
  for (const b of openBills) add(b.ref, b.date || '', b.amount);
  for (const v of vouchers) {
    if (v.id === exceptId) continue;
    const mine = (v.meta?.bills ?? []).filter((b) => b.ledgerId === ledgerId);
    if (mine.length) {
      for (const b of mine) add(b.ref || 'On Account', v.date, b.amount);
      continue;
    }
    const ref = (!v.meta?.bills && v.meta?.billRef) || v.invoice?.ref || (v.invoice ? `${v.type} #${numberOf(v)}` : 'On Account');
    for (const e of v.entries) if (e.ledgerId === ledgerId) add(ref, v.date, e.amount);
  }
  return [...map.values()].filter((r) => r.amount && r.ref !== 'On Account').sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * An accounting invoice: ledger amounts, each with its GST rate. A trade
 * discount is shared over the lines before tax; the bill is rounded to the rupee.
 * Same state → CGST + SGST, another state → IGST.
 */
export function computeAcctInvoice(lines, interstate = false, discount = 0) {
  const cut = spread(lines.map((l) => l.amount), discount);
  const out = lines.map((l, i) => {
    const taxable = l.amount - cut[i];
    const half = interstate ? 0 : Math.round((taxable * l.gst) / 200);
    const igst = interstate ? Math.round((taxable * l.gst) / 100) : 0;
    return { ...l, taxable, cgst: half, sgst: half, igst };
  });
  const add = (key) => out.reduce((t, l) => t + l[key], 0);
  const [gross, taxable, cgst, sgst, igst] = ['amount', 'taxable', 'cgst', 'sgst', 'igst'].map(add);
  const exact = taxable + cgst + sgst + igst;
  const total = Math.round(exact / 100) * 100;
  return { lines: out, gross, discount, taxable, cgst, sgst, igst, roundOff: total - exact, total };
}

/** The double entry behind an accounting invoice; `idOf(name)` gives the tax and round-off ledgers. It always sums to 0. */
export function acctEntries(kindKey, partyId, calc, idOf) {
  const kind = INVOICE_KINDS[kindKey];
  const side = kind.partyDr ? 1 : -1;
  const entries = [{ ledgerId: partyId, amount: side * calc.total }];
  for (const l of calc.lines) if (l.taxable) entries.push({ ledgerId: l.ledgerId, amount: -side * l.taxable });
  for (const tax of ['cgst', 'sgst', 'igst']) if (calc[tax]) entries.push({ ledgerId: idOf(`${kind.tax} ${tax.toUpperCase()}`), amount: -side * calc[tax] });
  if (calc.roundOff) entries.push({ ledgerId: idOf('Round Off'), amount: -side * calc.roundOff });
  return entries;
}

/**
 * Cost sheet of a manufacturing journal, in paise. Components at their rates
 * plus the additional costs (a fixed amount, or a % of the component cost) make
 * the effective cost. A co-product / by-product / scrap takes a % of that cost
 * (`alloc`) or its own rate; the primary item takes whatever is left.
 */
export function computeManufacture({ qty, components = [], byProducts = [], costs = [] }) {
  const worth = (l) => Math.round((l.qty || 0) * (l.rate || 0));
  const parts = components.map((l) => ({ ...l, value: worth(l) }));
  const componentCost = parts.reduce((t, l) => t + l.value, 0);
  const extra = costs.map((c) => ({ ...c, amount: c.percent ? Math.round((componentCost * c.percent) / 100) : c.amount || 0 }));
  const addlCost = extra.reduce((t, c) => t + c.amount, 0);
  const effectiveCost = componentCost + addlCost;
  const by = byProducts.map((l) => {
    const value = l.alloc ? Math.round((effectiveCost * l.alloc) / 100) : worth(l);
    return { ...l, value, rate: l.alloc ? (l.qty > 0 ? Math.round(value / l.qty) : 0) : l.rate || 0 };
  });
  const byCost = by.reduce((t, l) => t + l.value, 0);
  const primaryCost = effectiveCost - byCost;
  return { components: parts, byProducts: by, costs: extra, componentCost, addlCost, effectiveCost, byCost, primaryCost, effectiveRate: qty > 0 ? Math.round(primaryCost / qty) : 0 };
}

export const DEFAULT_LEDGERS = [
  ['Cash', 'Cash-in-Hand'],
  ['Capital', 'Capital Account'],
  ['Sales', 'Sales Accounts'],
  ['Purchase', 'Purchase Accounts'],
];

/** Largest amount accepted for one line: ₹1,000 crore, in paise. */
export const MAX_PAISE = 1_000_000_000_000;

/** "1,234.50" → 123450. Returns null when the text is not a valid amount. */
export function toPaise(text) {
  const clean = String(text ?? '').replace(/[,\s₹]/g, '');
  if (!/^(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(clean)) return null;
  const [rupees, paise = ''] = clean.split('.');
  const value = Number(rupees || 0) * 100 + Number(paise.padEnd(2, '0'));
  return value <= MAX_PAISE ? value : null;
}

export function formatMoney(paise) {
  // "|| 0" turns -0 into 0, which would otherwise print as "-0.00".
  return ((paise || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** "₹ 500.00 Dr" / "₹ 500.00 Cr" */
export function formatDrCr(paise) {
  if (!paise) return '₹ 0.00';
  return `₹ ${formatMoney(Math.abs(paise))} ${paise > 0 ? 'Dr' : 'Cr'}`;
}

/**
 * Per-ledger figures for a period. Empty `from` / `to` mean "no limit".
 * opening = balance just before `from`; closing = balance at end of `to`.
 */
export function balances(ledgers, vouchers, { from = '', to = '' } = {}) {
  const map = new Map(ledgers.map((l) => [l.id, { opening: l.opening, debit: 0, credit: 0 }]));
  for (const v of vouchers) {
    if (to && v.date > to) continue;
    for (const e of v.entries) {
      const row = map.get(e.ledgerId);
      if (!row) continue;
      if (from && v.date < from) row.opening += e.amount;
      else if (e.amount > 0) row.debit += e.amount;
      else row.credit -= e.amount;
    }
  }
  for (const row of map.values()) row.closing = row.opening + row.debit - row.credit;
  return map;
}

const sum = (rows, key = 'amount') => rows.reduce((total, row) => total + row[key], 0);

export function trialBalance(ledgers, vouchers, to = '', items = []) {
  const bal = balances(ledgers, vouchers, { to });
  const rows = ledgers
    .map((l) => ({ name: l.name, group: l.group, closing: bal.get(l.id).closing }))
    .filter((r) => r.closing !== 0)
    .map((r) => ({ name: r.name, group: r.group, dr: Math.max(r.closing, 0), cr: Math.max(-r.closing, 0) }));
  const openingStock = openingStockValue(items);
  if (openingStock) rows.push({ name: 'Opening Stock', group: 'Stock-in-Hand', dr: openingStock, cr: 0 });
  const totalDr = sum(rows, 'dr');
  const totalCr = sum(rows, 'cr');
  // Non-zero only when the opening balances themselves do not tally.
  return { rows, totalDr, totalCr, difference: totalDr - totalCr };
}

export function profitAndLoss(ledgers, vouchers, { from = '', to = '' } = {}, items = []) {
  const bal = balances(ledgers, vouchers, { from, to });
  const pick = (nature, direct) =>
    ledgers
      .filter((l) => GROUPS[l.group].nature === nature && GROUPS[l.group].direct === direct)
      .map((l) => {
        const b = bal.get(l.id);
        // With no start date the ledger's opening balance belongs to the period too.
        const movement = from ? b.debit - b.credit : b.closing;
        return { name: l.name, group: l.group, amount: nature === 'income' ? -movement : movement };
      })
      .filter((r) => r.amount !== 0);

  const directIncome = pick('income', true);
  const directExpense = pick('expense', true);
  const indirectIncome = pick('income', false);
  const indirectExpense = pick('expense', false);
  const stock = stockSummary(items, vouchers, { from, to });
  const openingStock = sum(stock, 'openingValue');
  const closingStock = sum(stock, 'closingValue');
  if (openingStock) directExpense.unshift({ name: 'Opening Stock', group: 'Stock-in-Hand', amount: openingStock });
  if (closingStock) directIncome.push({ name: 'Closing Stock', group: 'Stock-in-Hand', amount: closingStock });
  const grossProfit = sum(directIncome) - sum(directExpense);
  const netProfit = grossProfit + sum(indirectIncome) - sum(indirectExpense);
  return {
    directIncome,
    directExpense,
    indirectIncome,
    indirectExpense,
    income: sum(directIncome) + sum(indirectIncome),
    expense: sum(directExpense) + sum(indirectExpense),
    grossProfit,
    netProfit,
  };
}

const openingStockValue = (items) => items.reduce((t, i) => t + Math.round(i.openingQty * i.openingRate), 0);

export function balanceSheet(ledgers, vouchers, to = '', items = []) {
  const bal = balances(ledgers, vouchers, { to });
  const side = (nature, sign) =>
    ledgers
      .filter((l) => GROUPS[l.group].nature === nature)
      .map((l) => ({ name: l.name, group: l.group, amount: sign * bal.get(l.id).closing }))
      .filter((r) => r.amount !== 0);

  const assets = side('asset', 1);
  const liabilities = side('liability', -1);
  const closingStock = sum(stockSummary(items, vouchers, { to }), 'closingValue');
  if (closingStock) assets.push({ name: 'Closing Stock', group: 'Stock-in-Hand', amount: closingStock });
  const { netProfit } = profitAndLoss(ledgers, vouchers, { to }, items);
  if (netProfit !== 0) {
    liabilities.push({ name: netProfit > 0 ? 'Net Profit' : 'Net Loss', group: 'Profit & Loss', amount: netProfit });
  }
  const openingDiff = sum(ledgers, 'opening') + openingStockValue(items);
  if (openingDiff > 0) liabilities.push({ name: 'Opening balance difference', group: '—', amount: openingDiff });
  if (openingDiff < 0) assets.push({ name: 'Opening balance difference', group: '—', amount: -openingDiff });

  return { assets, liabilities, totalAssets: sum(assets), totalLiabilities: sum(liabilities) };
}

/** One month's pay. PF on basic up to ₹15,000; ESI when gross is up to ₹21,000. */
const payRule = {
  /** "15000:0, 20000:150, above:200" — the first limit that covers the wage. */
  slab(text, wage) {
    const rows = String(text ?? '').split(',').map((r) => r.split(':').map((x) => x.trim()));
    return Number(rows.find(([limit]) => limit.toLowerCase() === 'above' || wage <= Number(limit))?.[1]) || 0;
  },
  /** "basic*10% + hra/2" with the names in `vars`; null when it cannot be worked out. */
  formula: (text, vars) => calculate(String(text ?? '').replace(/[a-z]+/gi, (n) => vars[n.toLowerCase()] ?? '?')),
};
export const checkPayHead = ({ calc, rule }) => {
  if (calc === 'slab') return /^\s*\d+\s*:\s*\d+(\.\d+)?(\s*,\s*(\d+|above)\s*:\s*\d+(\.\d+)?)*\s*$/i.test(rule ?? '');
  return calc !== 'formula' || payRule.formula(rule, { basic: 1, hra: 1, other: 1, gross: 1, present: 1, days: 1, ot: 1 }) !== null;
};

export function payslip(e, present, days, payHeads = [], ot = 0) {
  const part = (amount) => Math.round(((amount || 0) * present) / days);
  const [basic, hra, other] = [part(e.basic), part(e.hra), part(e.other)];
  // Pay heads: earnings follow attendance; a flat deduction does not.
  const vars = { basic: basic / 100, hra: hra / 100, other: other / 100, gross: (basic + hra + other) / 100, present, days, ot };
  const amountOf = (p) => (p.calc === 'overtime' ? Math.round(p.value * ot * 100)
    : p.calc === 'formula' ? Math.max(0, Math.round((payRule.formula(p.rule, vars) ?? 0) * 100))
    : p.calc === 'slab' ? Math.round(payRule.slab(p.rule, vars.gross) * 100)
    : p.calc === 'percent' ? Math.round((basic * p.value) / 100) : p.type === 'deduction' ? (present ? Math.round(p.value * 100) : 0) : part(p.value * 100));
  // Earnings first: a deduction on gross must see all of them.
  const heads = [];
  for (const type of ['earning', 'deduction']) {
    for (const p of payHeads.filter((x) => x.type === type)) heads.push({ name: p.name, type, amount: amountOf(p) });
    vars.gross = (basic + hra + other + heads.reduce((t, x) => t + (x.type === 'earning' ? x.amount : 0), 0)) / 100;
  }
  const headTotal = (type) => heads.filter((p) => p.type === type).reduce((t, p) => t + p.amount, 0);
  const extra = headTotal('earning');
  const ded = headTotal('deduction');
  const gross = basic + hra + other + extra;
  const rupee = (n) => Math.round(n / 100) * 100;
  const pfWage = Math.min(basic, 1_500_000);
  const covered = e.esi && (e.basic || 0) + (e.hra || 0) + (e.other || 0) <= 2_100_000;
  const pf = e.pf ? rupee(pfWage * 0.12) : 0;
  const esi = covered ? Math.ceil((gross * 0.0075) / 100) * 100 : 0;
  const pt = gross ? e.pt || 0 : 0;
  return {
    basic, hra, other, gross, pf, esi, pt, extra, ded, heads,
    net: gross - pf - esi - pt - ded,
    employerPf: pf,
    employerEsi: covered ? Math.ceil((gross * 0.0325) / 100) * 100 : 0,
  };
}

/** 1234567.50 rupees (given in paise) → "Rupees Twelve Lakh … Only", Indian style. */
export function amountInWords(paise) {
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen',
    'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (n) => (n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]} ${ones[n % 10]}`);
  const words = (n) => {
    const out = [];
    if (n >= 1e7) {
      out.push(words(Math.floor(n / 1e7)), 'Crore');
      n %= 1e7;
    }
    for (const [size, name] of [[1e5, 'Lakh'], [1e3, 'Thousand'], [100, 'Hundred']]) {
      if (n >= size) out.push(two(Math.floor(n / size)), name);
      n %= size;
    }
    out.push(two(n));
    return out.join(' ').replace(/\s+/g, ' ').trim();
  };
  const total = Math.abs(Math.round(paise));
  const rest = total % 100;
  return `Rupees ${words(Math.floor(total / 100)) || 'Zero'}${rest ? ` and ${two(rest).trim()} Paise` : ''} Only`;
}

/** "12+5*(3-1)" → 22. Returns null for anything else (no eval: CSP forbids it). */
export function calculate(text) {
  const tokens = String(text).replace(/[,\s]/g, '').match(/\d+\.?\d*|\.\d+|[-+*/()%]|./g) ?? [];
  let at = 0;
  const factor = () => {
    const t = tokens[at++];
    if (t === '-') return -factor();
    if (t === '(') {
      const v = sum();
      if (tokens[at++] !== ')') return NaN;
      return v;
    }
    let v = /^[\d.]+$/.test(t ?? '') ? Number(t) : NaN;
    while (tokens[at] === '%') {
      at += 1;
      v /= 100;
    }
    return v;
  };
  const term = () => {
    let v = factor();
    while (tokens[at] === '*' || tokens[at] === '/') v = tokens[at++] === '*' ? v * factor() : v / factor();
    return v;
  };
  const sum = () => {
    let v = term();
    while (tokens[at] === '+' || tokens[at] === '-') v = tokens[at++] === '+' ? v + term() : v - term();
    return v;
  };
  const value = sum();
  return at === tokens.length && Number.isFinite(value) ? Math.round(value * 1e6) / 1e6 : null;
}
