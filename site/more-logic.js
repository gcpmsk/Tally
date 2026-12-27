/** Pure calculations for comparative, job work, GSTR-9, CMP-08 and group company reports. */
import { GROUPS, NON_BOOK_TYPES, balances, numberOf, stockSummary } from './books.js';

export const yearBack = (d) => (d ? `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`.replace(/-02-29$/, '-02-28') : '');
const inRange = (v, { from, to }) => (!from || v.date >= from) && (!to || v.date <= to);

/** Income / expense show the period's movement, everything else the closing balance. */
export function compare(ledgers, vouchers, a, b) {
  const sets = [balances(ledgers, vouchers, a), balances(ledgers, vouchers, b)];
  return ledgers.map((l) => {
    const pl = ['income', 'expense'].includes(GROUPS[l.group].nature);
    const [x, y] = sets.map((s) => s.get(l.id).closing - (pl ? s.get(l.id).opening : 0));
    return { name: l.name, group: l.group, a: x, b: y };
  }).filter((r) => r.a || r.b).sort((p, q) => p.group.localeCompare(q.group) || p.name.localeCompare(q.name));
}

/** `from`..`to` cut into calendar pieces of `step` months (at most 24). */
export function periods(from, to, step) {
  const out = [];
  for (let start = from; start <= to && out.length < 24;) {
    const next = new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)) - 1 + step, 1));
    const end = new Date(next.getTime() - 86_400_000).toISOString().slice(0, 10);
    out.push({ from: start, to: end < to ? end : to });
    start = next.toISOString().slice(0, 10);
  }
  return out;
}

/** One amount per column: the period's movement for income / expense, else the closing balance. */
export function columnReport(ledgers, columns) {
  const sets = columns.map((c) => balances(ledgers, c.vouchers, c));
  return ledgers.map((l) => {
    const pl = ['income', 'expense'].includes(GROUPS[l.group].nature);
    return { name: l.name, group: l.group, amounts: sets.map((s) => s.get(l.id).closing - (pl ? s.get(l.id).opening : 0)) };
  }).filter((r) => r.amounts.some(Boolean)).sort((p, q) => p.group.localeCompare(q.group) || p.name.localeCompare(q.name));
}

/** What a party billed in a voucher before GST and TDS. */
export function billBase(entries, partyId, taxLedgers, tds = 0) {
  const credit = -entries.filter((e) => e.ledgerId === partyId).reduce((t, e) => t + e.amount, 0);
  return credit + tds - entries.filter((e) => e.amount > 0 && taxLedgers.has(e.ledgerId)).reduce((t, e) => t + e.amount, 0);
}

/** Orders and material movement, matched on party + order number + item. */
export function jobWork(vouchers) {
  const field = { 'Job Work In Order': 'orderIn', 'Job Work Out Order': 'orderOut', 'Material In': 'received', 'Material Out': 'sent' };
  const rows = new Map();
  for (const v of vouchers) {
    if (!v.doc || !field[v.type]) continue;
    const ref = v.doc.ref || (v.type.startsWith('Job') ? numberOf(v) : '');
    for (const l of v.doc.lines) {
      const key = [v.doc.partyId, ref, l.itemId].join('|');
      const row = rows.get(key) ?? { partyId: v.doc.partyId, ref, itemId: l.itemId, orderIn: 0, orderOut: 0, received: 0, sent: 0 };
      row[field[v.type]] = Math.round((row[field[v.type]] + l.qty) * 1000) / 1000;
      rows.set(key, row);
    }
  }
  return [...rows.values()];
}

const HEADS = ['taxable', 'cgst', 'sgst', 'igst', 'cess'];
const zero = () => Object.fromEntries(HEADS.map((k) => [k, 0]));
const addTo = (target, source, sign = 1) => HEADS.forEach((k) => (target[k] += sign * (source[k] || 0)));

/** Annual return working from item invoices. */
export function gstr9(vouchers, period = {}) {
  const names = ['4A B2C sale', '4B B2B sale', '4G Reverse charge (tax dena)', '4I Credit note (sales return)', '5 Nil / exempt sale', '5C Reverse charge sale (buyer tax dega)', '6B ITC purchase', '6C ITC reverse charge', '7 ITC wapsi (purchase return)'];
  const rows = new Map(names.map((n) => [n[0] + n[1], { name: n, ...zero() }]));
  for (const v of vouchers) {
    const inv = v.invoice;
    if (!inv || !inRange(v, period)) continue;
    for (const l of inv.lines) {
      const exempt = !(l.cgst || l.sgst || l.igst || l.cess);
      const inward = inv.kind === 'purchase' || inv.kind === 'debit_note';
      const key = !inward && inv.reverse ? '5C' : { sales: exempt ? '5 ' : inv.party.gstin ? '4B' : '4A', credit_note: '4I', purchase: inv.reverse ? '6C' : '6B', debit_note: '7 ' }[inv.kind];
      if (inward && inv.noItc && !inv.reverse) continue;
      if (!(inward && inv.noItc)) addTo(rows.get(key), l, key === '5C' && inv.kind === 'credit_note' ? -1 : 1);
      if (inward && inv.reverse) addTo(rows.get('4G'), l, inv.kind === 'debit_note' ? -1 : 1);
    }
  }
  const payable = zero();
  for (const [key, sign] of [['4A', 1], ['4B', 1], ['4G', 1], ['4I', -1], ['6B', -1], ['6C', -1], ['7 ', 1]]) addTo(payable, rows.get(key), sign);
  return { rows: [...rows.values()], payable: { ...payable, taxable: 0 } };
}

/** Composition dealer: flat tax on turnover plus reverse charge. */
export function cmp08(vouchers, rate, period = {}) {
  let turnover = 0;
  let rcm = 0;
  for (const v of vouchers) {
    const inv = v.invoice;
    if (!inv || !inRange(v, period)) continue;
    if (inv.kind === 'sales') turnover += inv.taxable;
    if (inv.kind === 'credit_note') turnover -= inv.taxable;
    if (inv.reverse && (inv.kind === 'purchase' || inv.kind === 'debit_note')) rcm += (inv.kind === 'debit_note' ? -1 : 1) * (inv.cgst + inv.sgst + inv.igst + (inv.cess || 0));
  }
  const half = Math.round((turnover * rate) / 200);
  return { turnover, cgst: half, sgst: half, rcm, payable: half * 2 + rcm };
}

/** Order lines less what was delivered / invoiced against the same order number. */
export function pendingOrders(vouchers, type) {
  const sales = type === 'Sales Order';
  const done = new Map();
  const keyOf = (party, ref, item) => JSON.stringify([party || '', String(ref), item]);
  const add = (party, ref, l) => {
    const key = keyOf(party, ref, l.itemId);
    done.set(key, (done.get(key) ?? 0) + l.qty);
  };
  for (const v of vouchers) {
    if (v.type === (sales ? 'Delivery Note' : 'Receipt Note')) for (const l of v.doc.lines) add(v.doc.partyId, v.doc.ref, l);
    if (v.invoice && !v.invoice.tracking && v.type === (sales ? 'Sales' : 'Purchase')) for (const l of v.invoice.lines) add(v.invoice.party?.id, v.invoice.ref, l);
  }
  return vouchers.filter((v) => v.type === type).flatMap((v) => v.doc.lines.map((l) => {
    const ref = v.doc.ref || numberOf(v);
    const key = keyOf(v.doc.partyId, ref, l.itemId);
    const used = Math.min(done.get(key) ?? 0, l.qty);
    done.set(key, (done.get(key) ?? 0) - used);
    return { v, line: l, ref, itemId: l.itemId, ordered: l.qty, used, pending: Math.round((l.qty - used) * 1000) / 1000 };
  }));
}

/** Foreign currency party balances at today's rate against what the books show. Dr +. */
export function forex(ledgers, vouchers, rates, to) {
  const groups = ['Sundry Debtors', 'Sundry Creditors', 'Loans', 'Secured Loans', 'Unsecured Loans'];
  const party = new Map(ledgers.filter((l) => groups.includes(l.group)).map((l) => [l.id, l]));
  const rows = new Map();
  for (const v of vouchers.filter((x) => x.date <= to)) {
    const rate = Number(v.meta?.fxRate);
    const currency = v.meta?.fxAdjust || (rate > 0 && v.meta.currency);
    if (!currency) continue;
    for (const e of v.entries.filter((x) => party.has(x.ledgerId))) {
      const key = `${e.ledgerId}|${currency}`;
      const row = rows.get(key) ?? { ledger: party.get(e.ledgerId), currency, foreign: 0, book: 0 };
      if (!v.meta.fxAdjust) row.foreign += e.amount / rate;
      row.book += e.amount;
      rows.set(key, row);
    }
  }
  return [...rows.values()].map((r) => {
    const foreign = Math.round(r.foreign);
    const rate = rates.get(r.currency) || 0;
    return { ...r, foreign, rate, value: Math.round(foreign * rate), gain: foreign && !rate ? null : Math.round(foreign * rate) - r.book };
  });
}

/** TDS on a bill of `amount`: once a limit is crossed, earlier bills of the year without TDS are caught up. */
export function tdsDue(nature, amount, earlier = []) {
  const { rate = 0, single = 0, yearly = 0 } = nature;
  const total = earlier.reduce((t, b) => t + b.amount, 0) + amount;
  const always = !single && !yearly;
  const crossed = yearly > 0 && total > yearly;
  if (!always && !crossed && !(single > 0 && amount > single)) return { base: 0, tax: 0 };
  const base = amount + (crossed ? earlier.filter((b) => !b.taxed).reduce((t, b) => t + b.amount, 0) : 0);
  return { base, tax: Math.ceil((base * rate) / 10_000 - 1e-6) * 100 };
}

/** Closing balances of several companies, joined on group + ledger name; ledgers named after a member company are set aside. */
export function consolidate(companies, to, today) {
  const rows = new Map();
  const members = new Set(companies.map((c) => c.company?.trim().toLowerCase()).filter(Boolean));
  companies.forEach(({ ledgers, vouchers, items = [] }, i) => {
    const counted = vouchers.filter((v) => !v.meta?.optional && !NON_BOOK_TYPES.includes(v.type) && !(v.meta?.postDated && v.date > today));
    const bal = balances(ledgers, counted, { to });
    const stock = stockSummary(items, counted, { to }).reduce((t, r) => t + r.closingValue, 0);
    if (stock) rows.set('stock', { group: 'Stock-in-Hand', name: 'Closing Stock', amounts: companies.map((_, n) => (n === i ? stock : rows.get('stock')?.amounts[n] ?? 0)) });
    for (const l of ledgers) {
      const inter = members.has(l.name.trim().toLowerCase());
      const key = `${l.group}|${l.name.toLowerCase()}`;
      const row = rows.get(key) ?? { group: l.group, name: l.name, inter, amounts: companies.map(() => 0) };
      row.amounts[i] += bal.get(l.id).closing;
      rows.set(key, row);
    }
  });
  return [...rows.values()].filter((r) => r.amounts.some(Boolean)).sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
}

/** Posted cash/bank entries by transaction date; earlier activity rolls into opening. */
export function dailyBalances(ledgers, vouchers, { from, to }) {
  const accounts = new Map(ledgers.map(l => [l.id, { ledger: l, opening: l.opening, days: new Map() }]));
  for (const v of vouchers) {
    if (to && v.date > to) continue;
    for (const { ledgerId, amount } of v.entries) {
      const account = accounts.get(ledgerId);
      if (!account) continue;
      if (from && v.date < from) { account.opening += amount; continue; }
      const day = account.days.get(v.date) ?? { debit: 0, credit: 0 };
      if (amount > 0) day.debit += amount;
      else day.credit -= amount;
      account.days.set(v.date, day);
    }
  }
  const rows = [];
  for (const account of accounts.values()) {
    let opening = account.opening;
    for (const date of [...account.days.keys()].sort()) {
      const { debit, credit } = account.days.get(date);
      const closing = opening + debit - credit;
      rows.push({ ledger: account.ledger, date, opening, debit, credit, closing });
      opening = closing;
    }
  }
  return rows;
}
