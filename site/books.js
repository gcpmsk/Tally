/**
 * Accounting rules shared by the browser (site/app.js) and the API
 * (functions/api). Pure functions only — no DOM, no database.
 *
 * Money is always an integer number of paise. Debit is positive, credit is
 * negative, so every balanced voucher sums to exactly 0.
 */

export const GROUPS = {
  'Cash-in-Hand': { nature: 'asset' },
  'Bank Accounts': { nature: 'asset' },
  'Sundry Debtors': { nature: 'asset' },
  'Current Assets': { nature: 'asset' },
  'Fixed Assets': { nature: 'asset' },
  Investments: { nature: 'asset' },
  'Capital Account': { nature: 'liability' },
  Loans: { nature: 'liability' },
  'Sundry Creditors': { nature: 'liability' },
  'Duties & Taxes': { nature: 'liability' },
  'Current Liabilities': { nature: 'liability' },
  'Sales Accounts': { nature: 'income', direct: true },
  'Direct Incomes': { nature: 'income', direct: true },
  'Indirect Incomes': { nature: 'income', direct: false },
  'Purchase Accounts': { nature: 'expense', direct: true },
  'Direct Expenses': { nature: 'expense', direct: true },
  'Indirect Expenses': { nature: 'expense', direct: false },
};

export const VOUCHER_TYPES = ['Payment', 'Receipt', 'Contra', 'Journal', 'Sales', 'Purchase', 'Credit Note', 'Debit Note'];

/** Item invoices. `stock` is the direction goods move; `partyDr` the party's side. */
export const INVOICE_KINDS = {
  sales: { type: 'Sales', label: 'Sales Invoice', group: 'Sales Accounts', ledger: 'Sales', tax: 'Output', partyDr: true, stock: -1 },
  purchase: { type: 'Purchase', label: 'Purchase Bill', group: 'Purchase Accounts', ledger: 'Purchase', tax: 'Input', partyDr: false, stock: 1 },
  credit_note: { type: 'Credit Note', label: 'Credit Note (Sales return)', group: 'Sales Accounts', ledger: 'Sales', tax: 'Output', partyDr: false, stock: 1 },
  debit_note: { type: 'Debit Note', label: 'Debit Note (Purchase return)', group: 'Purchase Accounts', ledger: 'Purchase', tax: 'Input', partyDr: true, stock: -1 },
};

export const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/;

/** GST totals for invoice lines. qty may have 3 decimals; rate is in paise. */
export function computeInvoice(lines, interstate = false) {
  const out = lines.map((l) => {
    const taxable = Math.round(Math.round(l.qty * l.rate) * (1 - (l.disc || 0) / 100));
    const half = interstate ? 0 : Math.round((taxable * l.gst) / 200);
    const igst = interstate ? Math.round((taxable * l.gst) / 100) : 0;
    return { ...l, taxable, cgst: half, sgst: half, igst };
  });
  const add = (key) => out.reduce((t, l) => t + l[key], 0);
  const [taxable, cgst, sgst, igst] = ['taxable', 'cgst', 'sgst', 'igst'].map(add);
  const exact = taxable + cgst + sgst + igst;
  const total = Math.round(exact / 100) * 100; // invoices are rounded to the rupee
  return { lines: out, taxable, cgst, sgst, igst, roundOff: total - exact, total };
}

/** Quantities and value per item, at weighted average cost. */
export function stockSummary(items, vouchers, { from = '', to = '' } = {}) {
  return items.map((item) => {
    let costQty = item.openingQty;
    let costValue = Math.round(item.openingQty * item.openingRate);
    let openingQty = item.openingQty;
    let beforeQty = costQty;
    let beforeValue = costValue;
    let inQty = 0;
    let outQty = 0;
    for (const v of vouchers) {
      if (!v.invoice || (to && v.date > to)) continue;
      const kind = INVOICE_KINDS[v.invoice.kind];
      const before = from && v.date < from;
      for (const l of v.invoice.lines) {
        if (l.itemId !== item.id) continue;
        if (before) openingQty += kind.stock * l.qty;
        else if (kind.stock > 0) inQty += l.qty;
        else outQty += l.qty;
        // Only purchases and purchase returns change the average cost.
        if (kind.group === 'Purchase Accounts') {
          costQty += kind.stock * l.qty;
          costValue += kind.stock * l.taxable;
          if (before) {
            beforeQty += kind.stock * l.qty;
            beforeValue += kind.stock * l.taxable;
          }
        }
      }
    }
    const value = (qty, q, total) => (qty > 0 && q > 0 ? Math.round((qty * total) / q) : 0);
    const round = (n) => Math.round(n * 1000) / 1000;
    const closingQty = round(openingQty + inQty - outQty);
    return {
      item,
      openingQty: round(openingQty),
      openingValue: from ? value(openingQty, beforeQty, beforeValue) : Math.round(item.openingQty * item.openingRate),
      inQty: round(inQty),
      outQty: round(outQty),
      closingQty,
      closingValue: value(closingQty, costQty, costValue),
    };
  });
}

/** GST from item invoices; returns reduce the figures they reverse. */
export function gstSummary(vouchers, { from = '', to = '' } = {}) {
  const zero = () => ({ taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 });
  const result = { outward: zero(), inward: zero(), rows: [], hsn: [] };
  const hsn = new Map();
  for (const v of vouchers) {
    if (!v.invoice || (from && v.date < from) || (to && v.date > to)) continue;
    const inv = v.invoice;
    const kind = INVOICE_KINDS[inv.kind];
    const outward = kind.tax === 'Output';
    const sign = inv.kind === 'credit_note' || inv.kind === 'debit_note' ? -1 : 1;
    const target = outward ? result.outward : result.inward;
    for (const key of Object.keys(target)) target[key] += sign * inv[key];
    result.rows.push({ voucher: v, sign, outward });
    if (!outward) continue;
    for (const l of inv.lines) {
      const key = `${l.hsn}|${l.gst}`;
      const row = hsn.get(key) ?? { hsn: l.hsn, gst: l.gst, qty: 0, taxable: 0, tax: 0 };
      row.qty += sign * l.qty;
      row.taxable += sign * l.taxable;
      row.tax += sign * (l.cgst + l.sgst + l.igst);
      hsn.set(key, row);
    }
  }
  result.hsn = [...hsn.values()];
  const tax = (t) => t.cgst + t.sgst + t.igst;
  result.netPayable = tax(result.outward) - tax(result.inward);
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
