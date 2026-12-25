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

export const VOUCHER_TYPES = ['Payment', 'Receipt', 'Contra', 'Journal', 'Sales', 'Purchase'];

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

export function trialBalance(ledgers, vouchers, to = '') {
  const bal = balances(ledgers, vouchers, { to });
  const rows = ledgers
    .map((l) => ({ name: l.name, group: l.group, closing: bal.get(l.id).closing }))
    .filter((r) => r.closing !== 0)
    .map((r) => ({ name: r.name, group: r.group, dr: Math.max(r.closing, 0), cr: Math.max(-r.closing, 0) }));
  const totalDr = sum(rows, 'dr');
  const totalCr = sum(rows, 'cr');
  // Non-zero only when the opening balances themselves do not tally.
  return { rows, totalDr, totalCr, difference: totalDr - totalCr };
}

export function profitAndLoss(ledgers, vouchers, { from = '', to = '' } = {}) {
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

export function balanceSheet(ledgers, vouchers, to = '') {
  const bal = balances(ledgers, vouchers, { to });
  const side = (nature, sign) =>
    ledgers
      .filter((l) => GROUPS[l.group].nature === nature)
      .map((l) => ({ name: l.name, group: l.group, amount: sign * bal.get(l.id).closing }))
      .filter((r) => r.amount !== 0);

  const assets = side('asset', 1);
  const liabilities = side('liability', -1);
  const { netProfit } = profitAndLoss(ledgers, vouchers, { to });
  if (netProfit !== 0) {
    liabilities.push({ name: netProfit > 0 ? 'Net Profit' : 'Net Loss', group: 'Profit & Loss', amount: netProfit });
  }
  const openingDiff = sum(ledgers, 'opening');
  if (openingDiff > 0) liabilities.push({ name: 'Opening balance difference', group: '—', amount: openingDiff });
  if (openingDiff < 0) assets.push({ name: 'Opening balance difference', group: '—', amount: -openingDiff });

  return { assets, liabilities, totalAssets: sum(assets), totalLiabilities: sum(liabilities) };
}
