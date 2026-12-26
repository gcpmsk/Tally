/** Pure calculations for comparative, job work, GSTR-9, CMP-08 and group company reports. */
import { GROUPS, NON_BOOK_TYPES, balances } from './books.js';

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

/** Orders and material movement, matched on party + order number + item. */
export function jobWork(vouchers) {
  const field = { 'Job Work In Order': 'orderIn', 'Job Work Out Order': 'orderOut', 'Material In': 'received', 'Material Out': 'sent' };
  const rows = new Map();
  for (const v of vouchers) {
    if (!v.doc || !field[v.type]) continue;
    const ref = v.doc.ref || (v.type.startsWith('Job') ? String(v.number) : '');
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

/** Closing balances of several companies, joined on group + ledger name. */
export function consolidate(companies, to, today) {
  const rows = new Map();
  companies.forEach(({ ledgers, vouchers }, i) => {
    const counted = vouchers.filter((v) => !v.meta?.optional && !NON_BOOK_TYPES.includes(v.type) && !(v.meta?.postDated && v.date > today));
    const bal = balances(ledgers, counted, { to });
    for (const l of ledgers) {
      const key = `${l.group}|${l.name.toLowerCase()}`;
      const row = rows.get(key) ?? { group: l.group, name: l.name, amounts: companies.map(() => 0) };
      row.amounts[i] += bal.get(l.id).closing;
      rows.set(key, row);
    }
  });
  return [...rows.values()].filter((r) => r.amounts.some(Boolean)).sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
}
