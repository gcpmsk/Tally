/** Split company: balances before `from` become openings, later vouchers move across. */
import { pendingOrders } from './more-logic.js';
import { GROUPS, NON_BOOK_TYPES, balances, movements, numberOf, stockSummary } from './books.js';

const dayBefore = (iso) => new Date(Date.parse(iso) - 86_400_000).toISOString().slice(0, 10);
const round3 = (n) => Math.round(n * 1000) / 1000;
const stockValue = (items) => items.reduce((t, i) => t + Math.round(i.openingQty * i.openingRate), 0);

export function splitBooks({ profile, ledgers, items, masters, vouchers }, from, newId = () => crypto.randomUUID()) {
  const to = dayBefore(from);
  const earlier = vouchers.filter((v) => v.date <= to);
  const booked = earlier.filter((v) => !v.meta?.optional && !NON_BOOK_TYPES.includes(v.type));
  const bal = balances(ledgers, booked);

  const closing = new Map(stockSummary(items, booked, { to }).map((s) => [s.item.id, s]));
  const lots = new Map();
  for (const m of movements(items, booked, to)) {
    const key = JSON.stringify([m.itemId, m.godown, m.batch, m.expiry]);
    lots.set(key, (lots.get(key) ?? 0) + m.qty);
  }
  const newItems = items.map((item) => {
    const { closingQty, closingValue } = closing.get(item.id);
    const openingLots = [...lots].map(([key, qty]) => [JSON.parse(key), round3(qty)])
      .filter(([[id, godown, batch], qty]) => id === item.id && qty && (godown || batch))
      .map(([[, godown, batch, expiry], qty]) => ({ godown, batch, expiry, qty }));
    const rest = round3(closingQty - openingLots.reduce((t, l) => t + l.qty, 0));
    if (openingLots.length && rest) openingLots.push({ godown: '', batch: '', expiry: '', qty: rest });
    return { ...item, openingQty: closingQty, openingRate: closingQty > 0 ? Math.round(closingValue / closingQty) : 0, openingLots: openingLots.length ? openingLots : undefined };
  });

  let profitSide = 0; // income and expense balances, Dr +
  const newLedgers = ledgers.map((l) => {
    const profitAndLoss = ['income', 'expense'].includes(GROUPS[l.group].nature);
    if (profitAndLoss) profitSide += bal.get(l.id).closing;
    return { ...l, opening: profitAndLoss ? 0 : bal.get(l.id).closing };
  });
  const carried = profitSide - (stockValue(newItems) - stockValue(items));
  if (carried) {
    const name = 'Profit & Loss (pichhla)';
    const old = newLedgers.find((l) => l.name === name);
    if (old) old.opening += carried;
    else newLedgers.push({ id: newId(), name, group: 'Reserves & Surplus', opening: carried, gstin: '', address: '' });
  }

  // Bills still unpaid on the split date stay bill-wise.
  const newMasters = masters.map((m) => {
    if (m.kind !== 'ledgerx') return m;
    const bills = new Map();
    const add = (ref, date, amount) => {
      const bill = bills.get(ref) ?? { ref, date, amount: 0 };
      bill.amount += amount;
      bills.set(ref, bill);
    };
    for (const b of m.data.openBills ?? []) add(b.ref, b.date, b.amount);
    for (const v of booked) for (const b of v.meta?.bills ?? []) if (b.ledgerId === m.name) add(b.ref, v.date, b.amount);
    return { ...m, data: { ...m.data, openBills: [...bills.values()].filter((b) => b.amount) } };
  });

  // Orders still open keep their own date and number, for the quantity left.
  const open = ['Sales Order', 'Purchase Order'].flatMap((type) => {
    const rows = pendingOrders(earlier, type).filter((o) => o.pending > 0);
    return [...new Set(rows.map((o) => o.v))].map((v) => ({ ...v, doc: { ...v.doc, ref: v.doc.ref || numberOf(v), lines: rows.filter((o) => o.v === v).map((o) => ({ ...o.line, qty: o.pending })) } }));
  });

  return { profile, ledgers: newLedgers, items: newItems, masters: newMasters, vouchers: [...open, ...vouchers.filter((v) => v.date >= from)] };
}
