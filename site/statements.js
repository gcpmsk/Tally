/**
 * Phase 3: the figures behind the Tally-layout statements, bill-wise ageing,
 * stock books and GST returns. Pure functions only — no DOM, no database.
 * Money is paise; debit is positive, credit negative (see books.js).
 */
import { GROUPS, INVOICE_KINDS, STATES, balances, ledgerGroup, movements, numberOf, stockSummary } from './books.js';

const sum = (rows, key = 'amount') => rows.reduce((t, r) => t + (r[key] || 0), 0);
const round3 = (n) => Math.round(n * 1000) / 1000;
const FIGURES = ['opening', 'debit', 'credit', 'closing', 'amount'];
/** Primary groups in the order Tally lists them. */
const ORDER = ['Capital Account', 'Loans', 'Current Liabilities', 'Fixed Assets', 'Investments', 'Current Assets', 'Branch / Divisions', 'Misc. Expenses (Asset)', 'Suspense A/c',
  'Sales Accounts', 'Purchase Accounts', 'Direct Incomes', 'Direct Expenses', 'Indirect Incomes', 'Indirect Expenses'];
const openingStockValue = (items) => items.reduce((t, i) => t + Math.round(i.openingQty * i.openingRate), 0);

/** A group's chain from its primary group down to itself: 'Sundry Debtors' → ['Current Assets', 'Sundry Debtors']. */
export function groupPath(name, masters = []) {
  const under = new Map(masters.filter((m) => m.kind === 'group').map((m) => [m.name.toLowerCase(), m.data?.under]));
  const path = [];
  for (let g = name, i = 0; g && i < 30; i += 1) {
    path.unshift(g);
    g = Object.hasOwn(GROUPS, g) ? GROUPS[g].parent : under.get(String(g).toLowerCase());
  }
  return path;
}

/** One row per ledger: opening / debit / credit / closing for the period, and the groups it sits under. */
export function ledgerRows(ledgers, vouchers, period = {}, masters = []) {
  const bal = balances(ledgers, vouchers, period);
  return ledgers.map((l) => ({ id: l.id, name: l.name, base: l.group, path: groupPath(ledgerGroup(l, masters), masters), ...bal.get(l.id) }));
}

/** Rows gathered into nested groups, each group carrying the total of everything under it. */
export function buildTree(rows) {
  const top = [];
  const node = (list, name) => list.find((n) => n.name === name) ?? list[list.push({ name, groups: [], ledgers: [], opening: 0, debit: 0, credit: 0, closing: 0, amount: 0 }) - 1];
  for (const r of rows) {
    let list = top;
    let at;
    for (const g of r.path) {
      at = node(list, g);
      for (const k of FIGURES) at[k] += r[k] || 0;
      list = at.groups;
    }
    at.ledgers.push(r);
  }
  const rank = (n) => (ORDER.indexOf(n.name) + 1 || ORDER.length + 1);
  return top.sort((a, b) => rank(a) - rank(b));
}

/** The group called `name` anywhere in a tree, or null. */
export function findGroup(tree, name) {
  for (const n of tree) {
    const hit = n.name === name ? n : findGroup(n.groups, name);
    if (hit) return hit;
  }
  return null;
}

/**
 * Trial Balance with opening balance, the period's debits and credits, and
 * closing Dr / Cr. `difference` is non-zero only when the opening balances
 * themselves do not tally; the period's debits always equal its credits.
 */
export function trialBalanceFull(ledgers, vouchers, period = {}, items = [], masters = []) {
  const rows = ledgerRows(ledgers, vouchers, period, masters).filter((r) => r.opening || r.debit || r.credit);
  const stock = openingStockValue(items);
  if (stock) rows.push({ id: '', href: '#reports/stock', name: 'Opening Stock', base: 'Stock-in-Hand', path: ['Current Assets', 'Stock-in-Hand'], opening: stock, debit: 0, credit: 0, closing: stock });
  const dr = (list, k) => list.reduce((t, r) => t + Math.max(r[k], 0), 0);
  const cr = (list, k) => list.reduce((t, r) => t + Math.max(-r[k], 0), 0);
  const tree = buildTree(rows);
  const totals = (list) => ({ openingDr: dr(list, 'opening'), openingCr: cr(list, 'opening'), debit: sum(list, 'debit'), credit: sum(list, 'credit'), closingDr: dr(list, 'closing'), closingCr: cr(list, 'closing') });
  const ledgerTotals = totals(rows);
  return { rows, tree, totals: ledgerTotals, groupTotals: totals(tree), difference: ledgerTotals.closingDr - ledgerTotals.closingCr };
}

/**
 * Trading and Profit & Loss A/c. Left: opening stock, purchases, direct
 * expenses, then indirect expenses. Right: sales, direct incomes, closing
 * stock, then indirect incomes. Stock is valued at weighted average cost.
 */
export function profitAndLossFull(ledgers, vouchers, { from = '', to = '' } = {}, items = [], masters = []) {
  const rows = ledgerRows(ledgers, vouchers, { from, to }, masters);
  const part = (nature, direct) => buildTree(rows
    .filter((r) => GROUPS[r.base].nature === nature && GROUPS[r.base].direct === direct)
    .map((r) => {
      // With no start date the ledger's opening balance belongs to the period too.
      const movement = from ? r.debit - r.credit : r.closing;
      return { ...r, amount: nature === 'income' ? -movement : movement };
    })
    .filter((r) => r.amount));
  const stock = stockSummary(items, vouchers, { from, to });
  const stockNode = (name, key) => ({
    name, href: '#reports/stock', groups: [], amount: sum(stock, key),
    ledgers: stock.filter((s) => s[key]).map((s) => ({ name: s.item.name, href: `#stockitem/${s.item.id}`, amount: s[key] })),
  });
  const opening = stockNode('Opening Stock', 'openingValue');
  const closing = stockNode('Closing Stock', 'closingValue');
  const tradingLeft = [...(opening.amount ? [opening] : []), ...part('expense', true)];
  const tradingRight = [...part('income', true), ...(closing.amount ? [closing] : [])];
  const plLeft = part('expense', false);
  const plRight = part('income', false);
  const grossProfit = sum(tradingRight) - sum(tradingLeft);
  return { tradingLeft, tradingRight, plLeft, plRight, grossProfit, netProfit: grossProfit + sum(plRight) - sum(plLeft), openingStock: opening.amount, closingStock: closing.amount };
}

/**
 * Balance Sheet: liabilities (left) and assets (right) by group. The Profit &
 * Loss A/c on the liabilities side is linked to the P&L: profit up to the day
 * before `from` is its opening balance, the period's profit is "Current Period".
 */
export function balanceSheetFull(ledgers, vouchers, { from = '', to = '' } = {}, items = [], masters = []) {
  const rows = ledgerRows(ledgers, vouchers, { to }, masters);
  const side = (nature, sign) => rows.filter((r) => GROUPS[r.base].nature === nature && r.closing).map((r) => ({ ...r, amount: sign * r.closing }));
  const assetRows = side('asset', 1);
  const closingStock = sum(stockSummary(items, vouchers, { to }), 'closingValue');
  if (closingStock) assetRows.push({ id: '', href: '#reports/stock', name: 'Closing Stock', path: ['Current Assets', 'Stock-in-Hand'], amount: closingStock });
  const assets = buildTree(assetRows);
  const liabilities = buildTree(side('liability', -1));

  const total = profitAndLossFull(ledgers, vouchers, { to }, items, masters).netProfit;
  const current = from ? profitAndLossFull(ledgers, vouchers, { from, to }, items, masters).netProfit : total;
  const opening = total - current;
  const leaf = (name, amount) => ({ name, href: '#reports/pl', amount });
  if (total || opening) liabilities.push({ name: 'Profit & Loss A/c', href: '#reports/pl', open: true, groups: [], ledgers: [leaf('Opening Balance', opening), leaf('Current Period', current)], amount: total });

  const openingDiff = sum(ledgers, 'opening') + openingStockValue(items);
  if (openingDiff) (openingDiff > 0 ? liabilities : assets).push({ name: 'Difference in opening balances', href: '#reports/trial', groups: [], ledgers: [], amount: Math.abs(openingDiff) });
  const totalAssets = sum(assets);
  const totalLiabilities = sum(liabilities);
  return { assets, liabilities, totalAssets, totalLiabilities, difference: totalLiabilities - totalAssets, profit: { opening, current, total } };
}

/* ── outstandings ────────────────────────────────────────── */

export const AGE_LABELS = ['0-30 days', '30-60 days', '60-90 days', '> 90 days'];

/**
 * Receivables (Sundry Debtors) or payables (Sundry Creditors), bill by bill,
 * aged from the bill date. Money not tied to a bill ("On Account", advances)
 * is set against the oldest bills first; what is left over is `advance`.
 * Each party's `total` is exactly its ledger balance.
 */
export function billAgeing(ledgers, vouchers, masters, group, asOf) {
  const sign = group === 'Sundry Debtors' ? 1 : -1;
  const bal = balances(ledgers, vouchers, { to: asOf });
  const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
  return ledgers.filter((l) => l.group === group).map((l) => {
    const x = masters.find((m) => m.kind === 'ledgerx' && m.name === l.id)?.data ?? {};
    const map = new Map();
    const add = (ref, date, amount, voucherId = '') => {
      const row = map.get(ref) ?? { ref, date, voucherId, amount: 0 };
      row.amount += amount;
      map.set(ref, row);
    };
    for (const b of x.openBills ?? []) add(b.ref, b.date || '', b.amount);
    for (const v of vouchers) {
      if (v.date > asOf) continue;
      const mine = (v.meta?.bills ?? []).filter((b) => b.ledgerId === l.id);
      if (mine.length) {
        for (const b of mine) add(b.ref || 'On Account', v.date, b.amount, v.id);
        continue;
      }
      const ref = (!v.meta?.bills && v.meta?.billRef) || v.invoice?.ref || (v.invoice ? `${v.type} #${numberOf(v)}` : 'On Account');
      for (const e of v.entries) if (e.ledgerId === l.id) add(ref, v.date, e.amount, v.id);
    }
    const closing = bal.get(l.id).closing;
    const rest = closing - sum([...map.values()]);
    if (rest) add('Opening Balance', '', rest); // the part of the opening balance that has no bill of its own

    let credit = 0;
    const bills = [];
    for (const r of [...map.values()].sort((a, b) => a.date.localeCompare(b.date))) {
      const pending = sign * r.amount;
      if (pending > 0) bills.push({ ...r, pending });
      else credit -= pending;
    }
    for (const b of bills) {
      const cut = Math.min(credit, b.pending);
      b.pending -= cut;
      credit -= cut;
    }
    const buckets = [0, 0, 0, 0];
    const open = bills.filter((b) => b.pending > 0).map((b) => {
      const age = b.date ? Math.max(days(b.date, asOf), 0) : 9999;
      const bucket = age <= 30 ? 0 : age <= 60 ? 1 : age <= 90 ? 2 : 3;
      buckets[bucket] += b.pending;
      const due = b.date ? new Date(Date.parse(b.date) + (x.creditDays || 0) * 86_400_000).toISOString().slice(0, 10) : '';
      return { ref: b.ref, date: b.date, voucherId: b.voucherId, due, age: b.date ? age : null, overdue: due ? Math.max(days(due, asOf), 0) : null, bucket, pending: b.pending };
    });
    return { id: l.id, name: l.name, phone: x.whatsapp || x.phone || '', total: sign * closing, advance: credit, buckets, bills: open };
  }).filter((r) => r.total || r.bills.length);
}

/* ── stock books ─────────────────────────────────────────── */

/** Stock Item Vouchers: every inward and outward of one item, with the closing quantity after each. */
export function itemVouchers(itemId, items, vouchers, { from = '', to = '' } = {}) {
  let openingQty = 0;
  let running = 0;
  const rows = [];
  for (const m of movements(items, vouchers, to)) {
    if (m.itemId !== itemId) continue;
    running = round3(running + m.qty);
    if (!m.date || (from && m.date < from)) openingQty = running;
    else if (m.qty) rows.push({ date: m.date, voucher: m.v, godown: m.godown, batch: m.batch, inQty: m.qty > 0 ? m.qty : 0, inValue: m.qty > 0 ? m.cost : 0, outQty: m.qty < 0 ? -m.qty : 0, closingQty: running });
  }
  const s = stockSummary(items, vouchers, { from, to }).find((r) => r.item.id === itemId);
  return { openingQty, openingValue: s?.openingValue ?? 0, rows, inQty: round3(sum(rows, 'inQty')), outQty: round3(sum(rows, 'outQty')), closingQty: running, closingValue: s?.closingValue ?? 0 };
}

/** Stock on hand split by godown or by batch (`keyOf(movement)`; null leaves the movement out), valued at each item's average rate. */
export function locationSummary(items, vouchers, to, keyOf) {
  const rate = new Map(stockSummary(items, vouchers, { to }).map((s) => [s.item.id, s.closingQty > 0 ? s.closingValue / s.closingQty : 0]));
  const map = new Map();
  for (const m of movements(items, vouchers, to)) {
    const key = keyOf(m);
    if (key === null) continue;
    if (!map.has(key)) map.set(key, new Map());
    const row = map.get(key).get(m.itemId) ?? { qty: 0, expiry: '' };
    row.qty = round3(row.qty + m.qty);
    row.expiry ||= m.expiry;
    map.get(key).set(m.itemId, row);
  }
  return [...map].sort(([a], [b]) => a.localeCompare(b)).map(([key, byItem]) => {
    const rows = [...byItem].filter(([, r]) => r.qty).map(([id, r]) => ({ item: items.find((i) => i.id === id), qty: r.qty, expiry: r.expiry, value: Math.round(Math.max(r.qty, 0) * (rate.get(id) ?? 0)) })).filter((r) => r.item);
    return { key, rows, value: sum(rows, 'value') };
  }).filter((g) => g.rows.length);
}

/** Manufacturing journals in the period: what was made, what it consumed and what it cost. */
export function manufactureSummary(vouchers, { from = '', to = '' } = {}) {
  return vouchers.filter((v) => v.doc?.mfg && (!from || v.date >= from) && (!to || v.date <= to)).map((v) => {
    const m = v.doc.mfg;
    const product = v.doc.lines.find((l) => l.dir === 'in' && l.itemId === m.itemId);
    return { voucher: v, itemId: m.itemId, name: product?.name ?? '?', qty: m.qty, components: v.doc.lines.filter((l) => l.dir === 'out'), componentCost: m.componentCost, addlCost: m.addlCost, byCost: m.byCost, cost: m.primaryCost, rate: m.effectiveRate };
  });
}

/* ── GST returns ─────────────────────────────────────────── */

/** Inter-state B2C invoices above this value go to B2C (Large); the limit is ₹1,00,000 from August 2024. */
export const B2CL_LIMIT = 10_000_000;
const TAXES = ['taxable', 'igst', 'cgst', 'sgst', 'cess'];
const zero = () => ({ taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0 });
const plus = (into, row, sign = 1, keys = TAXES) => {
  for (const k of keys) into[k] += sign * (row[k] || 0);
  return into;
};
const stateCode = (name) => STATES.find(([n]) => n === name)?.[1] ?? '';
export const stateName = (code) => STATES.find(([, c]) => c === code)?.[0] ?? '';

/**
 * Every GST document in the period — item invoices and accounting invoices —
 * with its place of supply and a rate-wise split. `home` is the company's
 * state code. Credit / debit notes carry sign −1.
 */
export function gstDocs(vouchers, { from = '', to = '' } = {}, masters = [], home = '') {
  const out = [];
  for (const v of vouchers) {
    const inv = v.invoice ?? v.meta?.acct;
    if (!inv || !Object.hasOwn(INVOICE_KINDS, inv.kind) || (from && v.date < from) || (to && v.date > to)) continue;
    const x = masters.find((m) => m.kind === 'ledgerx' && m.name === inv.party.id)?.data ?? {};
    const gstin = inv.party.gstin || '';
    const rates = new Map();
    for (const l of inv.lines) {
      if (!rates.has(l.gst)) rates.set(l.gst, { rate: l.gst, ...zero() });
      plus(rates.get(l.gst), l);
    }
    const note = inv.kind === 'credit_note' || inv.kind === 'debit_note';
    out.push({
      voucher: v, inv, id: v.id, date: v.date, number: numberOf(v), type: v.type, outward: INVOICE_KINDS[inv.kind].tax === 'Output', note, sign: note ? -1 : 1,
      party: inv.party.name, gstin, pos: gstin.slice(0, 2) || stateCode(x.state) || home, interstate: Boolean(inv.interstate), reverse: Boolean(inv.reverse), noItc: Boolean(inv.noItc),
      taxable: inv.taxable, igst: inv.igst, cgst: inv.cgst, sgst: inv.sgst, cess: inv.cess || 0, total: inv.total, rates: [...rates.values()].sort((a, b) => a.rate - b.rate),
    });
  }
  return out;
}

/** GSTR-1: B2B, B2C (Large), B2C (Small, by place of supply and rate), credit notes to registered parties, HSN summary. */
export function gstr1(docs) {
  const outward = docs.filter((d) => d.outward);
  const b2b = outward.filter((d) => !d.note && d.gstin);
  const cdnr = outward.filter((d) => d.note && d.gstin);
  const b2cl = outward.filter((d) => !d.note && !d.gstin && d.interstate && d.total > B2CL_LIMIT);
  const small = new Map();
  for (const d of outward.filter((x) => !x.gstin && !b2cl.includes(x))) {
    for (const r of d.rates) {
      const key = `${d.pos}|${r.rate}|${d.interstate}`;
      if (!small.has(key)) small.set(key, { pos: d.pos, rate: r.rate, interstate: d.interstate, ...zero() });
      plus(small.get(key), r, d.sign);
    }
  }
  const hsn = new Map();
  for (const d of outward) {
    for (const l of d.inv.lines) {
      const key = `${l.hsn ?? ''}|${l.gst}|${l.unit ?? ''}`;
      if (!hsn.has(key)) hsn.set(key, { hsn: l.hsn ?? '', unit: l.unit ?? '', rate: l.gst, qty: 0, ...zero() });
      const row = plus(hsn.get(key), l, d.sign);
      row.qty = round3(row.qty + d.sign * (l.qty ?? 0));
    }
  }
  const total = (list) => list.reduce((t, d) => plus(t, d), zero());
  const b2cs = [...small.values()].filter((r) => TAXES.some((k) => r[k]));
  return {
    b2b, b2cl, b2cs, cdnr, hsn: [...hsn.values()].sort((a, b) => a.hsn.localeCompare(b.hsn) || a.rate - b.rate),
    // Credit notes are listed as positive figures, as on the portal; they reduce the sales.
    totals: { b2b: total(b2b), b2cl: total(b2cl), b2cs: total(b2cs), cdnr: total(cdnr) },
  };
}

const r2 = (paise) => Math.round(paise) / 100;
const dmy = (iso) => iso.split('-').reverse().join('-');

/** GSTR-1 in the JSON layout of the GST offline tool. `fp` is the return period as MMYYYY. */
export function gstr1Json(g, gstin, fp) {
  const itms = (d) => d.rates.map((r, n) => ({ num: n + 1, itm_det: { rt: r.rate, txval: r2(r.taxable), iamt: r2(r.igst), camt: r2(r.cgst), samt: r2(r.sgst), csamt: r2(r.cess) } }));
  const byParty = (list, make) => {
    const map = new Map();
    for (const d of list) map.set(d.gstin, [...(map.get(d.gstin) ?? []), make(d)]);
    return [...map];
  };
  return {
    gstin, fp,
    b2b: byParty(g.b2b, (d) => ({ inum: d.number, idt: dmy(d.date), val: r2(d.total), pos: d.pos, rchrg: d.reverse ? 'Y' : 'N', inv_typ: 'R', itms: itms(d) })).map(([ctin, inv]) => ({ ctin, inv })),
    b2cl: [...new Set(g.b2cl.map((d) => d.pos))].map((pos) => ({ pos, inv: g.b2cl.filter((d) => d.pos === pos).map((d) => ({ inum: d.number, idt: dmy(d.date), val: r2(d.total), itms: itms(d) })) })),
    b2cs: g.b2cs.map((r) => ({ sply_ty: r.interstate ? 'INTER' : 'INTRA', pos: r.pos, typ: 'OE', rt: r.rate, txval: r2(r.taxable), iamt: r2(r.igst), camt: r2(r.cgst), samt: r2(r.sgst), csamt: r2(r.cess) })),
    cdnr: byParty(g.cdnr, (d) => ({ nt_num: d.number, nt_dt: dmy(d.date), ntty: 'C', val: r2(d.total), pos: d.pos, rchrg: d.reverse ? 'Y' : 'N', inv_typ: 'R', itms: itms(d) })).map(([ctin, nt]) => ({ ctin, nt })),
    hsn: { data: g.hsn.map((r, n) => ({ num: n + 1, hsn_sc: r.hsn, uqc: (r.unit || 'OTH').toUpperCase().slice(0, 3), qty: r.qty, rt: r.rate, txval: r2(r.taxable), iamt: r2(r.igst), camt: r2(r.cgst), samt: r2(r.sgst), csamt: r2(r.cess) })) },
  };
}

/** GSTR-2 / purchase register: inward documents, with the input credit that can be claimed. */
export function gstr2(docs) {
  const rows = docs.filter((d) => !d.outward);
  const totals = zero();
  const itc = zero();
  for (const d of rows) {
    plus(totals, d, d.sign);
    if (!d.noItc) plus(itc, d, d.sign, ['igst', 'cgst', 'sgst', 'cess']);
  }
  return { registered: rows.filter((d) => d.gstin), unregistered: rows.filter((d) => !d.gstin), rows, totals, itc };
}

/** GSTR-3B working: 3.1 outward and reverse-charge supplies, 3.2 inter-state B2C, 4 input credit, and the tax to pay. */
export function gstr3b(docs) {
  const out = { taxable: zero(), nil: zero(), rcm: zero(), itc: zero(), itcRcm: zero(), ineligible: zero(), unregistered: [] };
  const b2c = new Map();
  for (const d of docs) {
    if (d.outward) {
      for (const r of d.rates) {
        // Under reverse charge the buyer pays the tax, so only the value is reported here.
        plus(r.rate ? out.taxable : out.nil, r, d.sign, d.reverse ? ['taxable'] : TAXES);
        if (!d.gstin && d.interstate && r.rate) {
          if (!b2c.has(d.pos)) b2c.set(d.pos, { pos: d.pos, ...zero() });
          plus(b2c.get(d.pos), r, d.sign);
        }
      }
      continue;
    }
    if (d.reverse) plus(out.rcm, d, d.sign);
    if (d.noItc) plus(out.ineligible, d, d.sign);
    else plus(d.reverse ? out.itcRcm : out.itc, d, d.sign);
  }
  out.unregistered = [...b2c.values()];
  out.payable = zero();
  for (const k of ['igst', 'cgst', 'sgst', 'cess']) out.payable[k] = out.taxable[k] + out.rcm[k] - out.itc[k] - out.itcRcm[k];
  out.netPayable = out.payable.igst + out.payable.cgst + out.payable.sgst;
  return out;
}

/** GSTR-3B figures in the JSON layout of the GST portal's offline utility. */
export function gstr3bJson(b, gstin, fp) {
  const tax = (t) => ({ txval: r2(t.taxable), iamt: r2(t.igst), camt: r2(t.cgst), samt: r2(t.sgst), csamt: r2(t.cess) });
  const itc = (ty, t) => ({ ty, iamt: r2(t.igst), camt: r2(t.cgst), samt: r2(t.sgst), csamt: r2(t.cess) });
  return {
    gstin, ret_period: fp,
    sup_details: { osup_det: tax(b.taxable), osup_nil_exmp: { txval: r2(b.nil.taxable) }, isup_rev: tax(b.rcm) },
    inter_sup: { unreg_details: b.unregistered.map((r) => ({ pos: r.pos, txval: r2(r.taxable), iamt: r2(r.igst) })) },
    itc_elg: { itc_avl: [itc('ISRC', b.itcRcm), itc('OTH', b.itc)], itc_inelg: [itc('OTH', b.ineligible)] },
  };
}
