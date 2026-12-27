/** "Display More Reports": books, inventory, statutory, payroll and exception reports. */
import { trackedLines, unbilled, DOC_TYPES, GROUPS, balances, formatDrCr, formatMoney, movements, numberOf, outstanding, profitAndLoss, stockSummary, amountInWords } from './books.js';
import { addedReports } from './more.js';
import { dailyBalances, pendingOrders } from './more-logic.js';
import { advancedReports } from './advanced.js';

export function moreReports(ui, masters) {
  const { state, h, table, col, num, rupees, showDate, today, toast, api, run, loadBooks, render, fyStart, csvButton, download } = ui;
  const { of, extra } = masters;

  const ledger = (id) => state.ledgers.find((l) => l.id === id);
  const itemName = (id) => state.items.find((i) => i.id === id)?.name ?? '?';
  const link = (v) => h('a', { href: `#voucher/${v.id}` }, `${v.type} #${numberOf(v)}`);
  const inRange = (v, { from, to }) => (!from || v.date >= from) && (!to || v.date <= to);
  const total = (v) => v.entries.reduce((t, e) => t + Math.max(e.amount, 0), 0);
  const add = (rows, key) => rows.reduce((t, r) => t + r[key], 0);
  const cashBank = (l) => ['Cash-in-Hand', 'Bank Accounts', 'Bank OD A/c'].includes(l?.group);
  const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
  const tally = (map, key, value) => map.set(key, (map.get(key) ?? 0) + value);
  const qty = (n) => Math.round(n * 1000) / 1000;

  /** A table with a matching Excel button. Money cells are {p: paise}. */
  function grid(name, headers, rows, foot) {
    const show = (c) => (c && typeof c === 'object' && 'p' in c ? rupees(c.p) : c);
    const flat = (c) => (c && typeof c === 'object' && 'p' in c ? c.p / 100 : c instanceof Node ? c.textContent : (c ?? ''));
    return h('div', {},
      h('div', { class: 'row filters' }, csvButton(name, [headers, ...rows.map((r) => r.map(flat)), ...(foot ? [foot.map(flat)] : [])])),
      table(headers.map((label, i) => (rows.some((r) => r[i] && typeof r[i] === 'object' && 'p' in r[i]) ? num(label) : col(label))),
        rows.map((r) => r.map(show)), foot && { foot: [foot.map(show)] }));
  }

  function monthly(list, value) {
    const map = new Map();
    for (const v of list) tally(map, v.date.slice(0, 7), value(v));
    return [...map].sort();
  }

  function register(types, p) {
    const list = state.vouchers.filter((v) => types.includes(v.type) && inRange(v, p));
    return [
      grid('monthly', ['Mahina', 'Amount'], monthly(list, total).map(([m, a]) => [m, { p: a }]), ['Total', { p: list.reduce((t, v) => t + total(v), 0) }]),
      h('h3', {}, 'Vouchers'),
      grid('register', ['Tarikh', 'Voucher', 'Party', 'Amount'], list.map((v) => [showDate(v.date), link(v), v.invoice?.party.name ?? ledger(v.entries[0]?.ledgerId)?.name, { p: total(v) }])),
    ];
  }

  function book(group, p) {
    const bal = balances(state.ledgers, state.vouchers, p);
    return grid('book', ['Ledger', 'Opening', 'Receipts (Dr)', 'Payments (Cr)', 'Closing'], state.ledgers.filter((l) => group.includes(l.group)).map((l) => {
      const b = bal.get(l.id);
      return [h('a', { href: `#ledger/${l.id}` }, l.name), formatDrCr(b.opening), { p: b.debit }, { p: b.credit }, formatDrCr(b.closing)];
    }));
  }

  function groupSummary(p) {
    const bal = balances(state.ledgers, state.vouchers, p);
    return Object.keys(GROUPS).map((group) => {
      const list = state.ledgers.filter((l) => l.group === group);
      if (!list.length) return null;
      const closing = list.reduce((t, l) => t + bal.get(l.id).closing, 0);
      return h('details', {}, h('summary', {}, `${group} — ${formatDrCr(closing)}`),
        table([col('Ledger'), col('Sub-group'), num('Balance')], list.map((l) => [h('a', { href: `#ledger/${l.id}` }, l.name), extra('ledgerx', l.id).subGroup ?? '', formatDrCr(bal.get(l.id).closing)])));
    });
  }

  function cashFlow(p) {
    const inflow = new Map();
    const outflow = new Map();
    for (const v of state.vouchers.filter((x) => inRange(x, p))) {
      if (!v.entries.some((e) => cashBank(ledger(e.ledgerId)))) continue;
      for (const e of v.entries) {
        const l = ledger(e.ledgerId);
        if (cashBank(l)) continue;
        tally(e.amount < 0 ? inflow : outflow, l?.group, Math.abs(e.amount));
      }
    }
    const side = (title, map) => [h('h3', {}, title), grid(title, ['Group', 'Amount'], [...map].map(([g, a]) => [g, { p: a }]), ['Total', { p: [...map.values()].reduce((t, a) => t + a, 0) }])];
    return [side('Cash Inflow', inflow), side('Cash Outflow', outflow)];
  }

  function workingCapital(to) {
    const bal = balances(state.ledgers, state.vouchers, { to });
    const groupSum = (...g) => state.ledgers.filter((l) => g.includes(l.group)).reduce((t, l) => t + bal.get(l.id).closing, 0);
    const stock = add(stockSummary(state.items, state.vouchers, { to }), 'closingValue');
    const cash = groupSum('Cash-in-Hand', 'Bank Accounts');
    const debtors = groupSum('Sundry Debtors');
    const assets = cash + debtors + stock + groupSum('Current Assets', 'Deposits (Asset)', 'Loans & Advances (Asset)');
    const liabilities = -groupSum('Sundry Creditors', 'Duties & Taxes', 'Current Liabilities', 'Provisions', 'Bank OD A/c');
    const debt = -groupSum('Loans', 'Secured Loans', 'Unsecured Loans');
    const equity = -groupSum('Capital Account', 'Reserves & Surplus');
    return { cash, debtors, stock, assets, liabilities, debt, equity, creditors: -groupSum('Sundry Creditors') };
  }

  function fundsFlow({ from, to }) {
    const before = from ? new Date(Date.parse(from) - 86_400_000).toISOString().slice(0, 10) : '0000-01-01';
    const a = workingCapital(before);
    const b = workingCapital(to);
    const rows = [['Current Assets', 'assets'], ['Current Liabilities', 'liabilities']].map(([label, k]) => [label, { p: a[k] }, { p: b[k] }, { p: b[k] - a[k] }]);
    return grid('funds-flow', ['', 'Shuru me', 'Ant me', 'Badlav'], rows, ['Working Capital', { p: a.assets - a.liabilities }, { p: b.assets - b.liabilities }, { p: b.assets - b.liabilities - a.assets + a.liabilities }]);
  }

  function ratios({ from, to }) {
    const w = workingCapital(to);
    const pl = profitAndLoss(state.ledgers, state.vouchers, { from, to }, state.items);
    const sales = -state.ledgers.filter((l) => l.group === 'Sales Accounts').reduce((t, l) => t + balances(state.ledgers, state.vouchers, { to }).get(l.id).closing, 0);
    const r = (a, b, suffix = ' : 1') => (b ? `${(a / b).toFixed(2)}${suffix}` : '—');
    return table([col('Ratio'), num('Value')], [
      ['Working Capital', rupees(w.assets - w.liabilities)],
      ['Cash + Bank', rupees(w.cash)],
      ['Sundry Debtors', rupees(w.debtors)],
      ['Sundry Creditors', rupees(w.creditors)],
      ['Stock-in-Hand', rupees(w.stock)],
      ['Current Ratio', r(w.assets, w.liabilities)],
      ['Quick Ratio', r(w.assets - w.stock, w.liabilities)],
      ['Debt / Equity', r(w.debt, w.equity + pl.netProfit)],
      ['Gross Profit %', r(pl.grossProfit * 100, sales, ' %')],
      ['Net Profit %', r(pl.netProfit * 100, sales, ' %')],
      ['Return on Investment %', r(pl.netProfit * 100, w.equity, ' %')],
      ['Debtor days', r(w.debtors * 365, sales, ' din')],
      ['Inventory turnover', r(sales, w.stock, ' baar')],
    ]);
  }

  function costCentres(p) {
    const map = new Map();
    for (const v of state.vouchers.filter((x) => (x.meta?.costs || x.meta?.costCentre) && inRange(x, p))) {
      for (const e of v.meta.costs ?? v.entries) {
        const l = ledger(e.ledgerId);
        if (['income', 'expense'].includes(GROUPS[l?.group]?.nature)) tally(map, `${e.centre ?? v.meta.costCentre}\u0000${l.name}`, e.amount);
      }
    }
    return grid('cost-centre', ['Cost Centre', 'Ledger', 'Amount'], [...map].sort().map(([k, a]) => [...k.split('\u0000'), formatDrCr(a)]));
  }

  const budgets = () => grid('budget', ['Budget', 'Ledger', 'Budget amount', 'Actual', 'Farak', '%'], of('budget').map((m) => {
    const { ledgerId, from, to } = m.data;
    const book = balances(state.ledgers, state.vouchers, { from, to });
    const group = ledgerId?.startsWith('group:') && ledgerId.slice(6);
    const members = state.ledgers.filter(l => group ? l.group === group || extra('ledgerx', l.id).subGroup === group : l.id === ledgerId);
    const actual = Math.abs(members.reduce((sum, l) => sum + book.get(l.id).debit - book.get(l.id).credit, 0));
    return [m.name, group || ledger(ledgerId)?.name, { p: m.data.amount }, { p: actual }, { p: m.data.amount - actual }, m.data.amount ? `${Math.round((actual * 100) / m.data.amount)}%` : ''];
  }));

  /** Bill-by-bill: invoices and "Bill ref" on vouchers, settled by the same ref. */
  function bills({ to }) {
    const asOf = to || today();
    const map = new Map();
    for (const l of state.ledgers) {
      for (const b of extra('ledgerx', l.id).openBills ?? []) map.set(`${l.id}\u0000${b.ref}`, { l, ref: b.ref, date: b.date || asOf, amount: b.amount });
    }
    for (const v of state.vouchers.filter((x) => x.date <= asOf)) {
      // Tally bill-wise allocations, when present, say exactly which bill each rupee belongs to.
      const allocated = new Set((v.meta?.bills ?? []).map((b) => b.ledgerId));
      for (const e of [...(v.meta?.bills ?? []), ...v.entries.filter((x) => !allocated.has(x.ledgerId))]) {
        const l = ledger(e.ledgerId);
        // Bill-by-bill is on for parties unless switched off in the ledger, and off elsewhere unless switched on.
        if (!l || !(extra('ledgerx', l.id).billWise ?? ['Sundry Debtors', 'Sundry Creditors'].includes(l.group))) continue;
        const ref = e.ref || (!v.meta?.bills && v.meta?.billRef) || v.invoice?.ref || (v.invoice ? `${v.type} #${numberOf(v)}` : 'On Account');
        const key = `${l.id}\u0000${ref}`;
        const row = map.get(key) ?? { l, ref, date: v.date, amount: 0 };
        row.amount += e.amount;
        map.set(key, row);
      }
    }
    return grid('bills', ['Party', 'Bill ref', 'Tarikh', 'Due', 'Overdue din', 'Pending'], [...map.values()].filter((r) => r.amount).map((r) => {
      const due = new Date(Date.parse(r.date) + (extra('ledgerx', r.l.id).creditDays || 0) * 86_400_000).toISOString().slice(0, 10);
      return [r.l.name, r.ref, showDate(r.date), showDate(due), Math.max(days(due, asOf), 0), formatDrCr(r.amount)];
    }));
  }

  function interest({ from, to }) {
    const start = from || fyStart();
    const end = to || today();
    return grid('interest', ['Ledger', 'Rate %', 'Se', 'Tak', 'Interest'], state.ledgers.filter((l) => extra('ledgerx', l.id).interest > 0).map((l) => {
      const rate = extra('ledgerx', l.id).interest;
      let bal = balances(state.ledgers, state.vouchers, { from: start, to: end }).get(l.id).opening;
      let last = start;
      let sum = 0;
      for (const v of state.vouchers.filter((x) => x.date >= start && x.date <= end)) {
        for (const e of v.entries.filter((x) => x.ledgerId === l.id)) {
          sum += (bal * days(last, v.date) * rate) / 36500;
          bal += e.amount;
          last = v.date;
        }
      }
      sum += (bal * (days(last, end) + 1) * rate) / 36500;
      return [l.name, rate, showDate(start), showDate(end), formatDrCr(Math.round(sum))];
    }));
  }

  function reminders({ to }) {
    const asOf = to || today();
    const rows = outstanding(state.ledgers, state.vouchers, 'Sundry Debtors', asOf);
    if (!rows.length) return h('p', {}, 'Koi outstanding nahi.');
    return rows.map((r) => h('article', { class: 'card invoice letter' },
      h('strong', {}, state.company), h('p', {}, `Tarikh: ${showDate(asOf)}`), h('p', {}, `Seva me, ${r.name}`),
      h('p', {}, `Aapke khate me ${rupees(r.total)} (${amountInWords(r.total)}) baaki hai. Kripya jaldi bhugtan karein. Agar bhugtan ho chuka hai to is patra ko na maanein.`),
      h('p', {}, 'Confirmation: upar ka balance sahi hai — hastakshar: ______________'), h('p', { class: 'row end' }, `For ${state.company}`)));
  }

  /* ── inventory ── */

  const lots = (p) => movements(state.items, state.vouchers, p.to || '');

  function byKey(p, keyOf, headers, name) {
    const map = new Map();
    for (const m of lots(p)) {
      const key = keyOf(m);
      if (key === null) continue;
      tally(map, `${key}\u0000${m.itemId}`, m.qty);
    }
    return grid(name, headers, [...map].filter(([, q]) => qty(q)).sort().map(([k, q]) => {
      const parts = k.split('\u0000');
      const id = parts.pop();
      return [...parts, itemName(id), qty(q)];
    }));
  }

  function stockGroups(p) {
    const map = new Map();
    for (const r of stockSummary(state.items, state.vouchers, p)) tally(map, r.item.stockGroup || 'Primary', r.closingValue);
    return grid('stock-groups', ['Stock Group', 'Closing value'], [...map].map(([g, v]) => [g, { p: v }]));
  }

  /** Oldest stock leaves first, so what remains is the newest receipts. */
  function ageing(p) {
    const asOf = p.to || today();
    const all = lots(p);
    return grid('ageing', ['Item', 'Closing', '0-45 din', '46-90', '91-180', '180+'], state.items.map((i) => {
      let left = qty(all.filter((m) => m.itemId === i.id).reduce((t, m) => t + m.qty, 0));
      const closing = left;
      const b = [0, 0, 0, 0];
      for (const m of all.filter((x) => x.itemId === i.id && x.qty > 0 && x.date).reverse()) {
        const part = Math.min(Math.max(left, 0), m.qty);
        const age = days(m.date, asOf);
        b[age <= 45 ? 0 : age <= 90 ? 1 : age <= 180 ? 2 : 3] += part;
        left -= part;
      }
      b[3] += Math.max(left, 0);
      return [i.name, closing, ...b.map(qty)];
    }));
  }

  function movement(p) {
    return grid('movement', ['Tarikh', 'Voucher', 'Item', 'Godown', 'Batch', 'In', 'Out'], lots(p).filter((m) => m.v && m.qty && inRange(m.v, p)).map((m) => [
      showDate(m.date), link(m.v), itemName(m.itemId), m.godown, m.batch, m.qty > 0 ? m.qty : '', m.qty < 0 ? -m.qty : '']));
  }

  function reorder(p) {
    const pendingOrder = (type, id) => orders(type).filter((o) => o.itemId === id).reduce((t, o) => t + o.pending, 0);
    return grid('reorder', ['Item', 'Closing', 'Reorder level', 'Purchase order pending', 'Sales order pending', 'Mangwana hai'], stockSummary(state.items, state.vouchers, { to: p.to }).map((r) => {
      const po = pendingOrder('Purchase Order', r.item.id);
      const so = pendingOrder('Sales Order', r.item.id);
      return [r.item.name, r.closingQty, r.item.reorder, po, so, qty(Math.max(r.item.reorder + so - po - r.closingQty, 0))];
    }));
  }

  const orders = (type) => pendingOrders(state.vouchers, type);

  const orderBook = (type) => grid('orders', ['Tarikh', 'Order', 'Order no.', 'Item', 'Order qty', 'Poora hua', 'Pending', 'Action'],
    orders(type).filter(o => o.pending).map((o) => [showDate(o.v.date), h('a', { href: `#doc/edit/${o.v.id}` }, `#${numberOf(o.v)}`), o.ref, itemName(o.itemId), o.ordered, o.used, o.pending, h('a', { href: `#doc/fulfil/${o.v.id}` }, type === 'Sales Order' ? 'Delivery Note' : 'Receipt Note')]));

  function pendingNotes() {
    const billed = trackedLines(state.vouchers);
    return grid('pending-notes', ['Date', 'Challan', 'Party', 'Order', 'Action'], state.vouchers
      .filter(v => ['Delivery Note', 'Receipt Note'].includes(v.type) && unbilled(v.doc.lines, billed.get(v.id) || []).remaining.some(l => l.qty))
      .map(v => [showDate(v.date), link(v), ledger(v.doc.partyId)?.name, v.doc.ref,
        h('a', { href: `#invoice/note/${v.id}` }, v.type === 'Delivery Note' ? 'Sales invoice' : 'Purchase invoice')]));
  }

  /* ── statutory & payroll ── */

  function tds(p) {
    const rows = state.vouchers.filter((v) => v.meta?.tds && inRange(v, p));
    return grid('tds', ['Tarikh', 'Voucher', 'Section', 'Party', 'PAN', 'Base amount', 'Rate %', 'TDS / TCS'], rows.map((v) => {
      const t = v.meta.tds;
      return [showDate(v.date), link(v), t.section, ledger(t.partyId)?.name, extra('ledgerx', t.partyId).pan ?? '', { p: t.base }, t.rate, { p: t.amount }];
    }), ['Total', '', '', '', '', '', '', { p: rows.reduce((t, v) => t + v.meta.tds.amount, 0) }]);
  }

  const payrolls = (p) => state.vouchers.filter((v) => v.meta?.payroll && inRange(v, p));

  const paySheet = (p) => grid('pay-sheet', ['Mahina', 'Employee', 'Basic', 'HRA', 'Other', 'Gross', 'PF', 'ESI', 'PT', 'TDS', 'Net', 'Employer PF', 'Employer ESI', 'Pay head earning', 'Pay head deduction'],
    payrolls(p).flatMap((v) => v.meta.payroll.rows.map((r) => [v.meta.payroll.month, r.name, ...['basic', 'hra', 'other', 'gross', 'pf', 'esi', 'pt', 'tds', 'net', 'employerPf', 'employerEsi'].map((k) => ({ p: r[k] })), { p: r.extra ?? 0 }, { p: r.ded ?? 0 }])));

  /* ── TDS return working (26Q from vouchers, 24Q from payroll) ── */
  const tds26q = (p, kind = 'TDS') => grid(kind === 'TDS' ? 'tds-26q' : 'tcs-27eq', ['Tarikh', 'Deductee', 'PAN', 'Section', 'Base', 'Rate %', kind],
    state.vouchers.filter((v) => v.meta?.tds?.amount && (v.meta.tds.kind || 'TDS') === kind && inRange(v, p)).sort((a, b) => a.date.localeCompare(b.date)).map((v) => {
      const t = v.meta.tds;
      return [showDate(v.date), ledger(t.partyId)?.name ?? '', extra('ledgerx', t.partyId).pan ?? 'PAN nahi', t.section, { p: t.base }, t.rate, { p: t.amount }];
    }));
  const tds24q = (p) => grid('tds-24q', ['Mahina', 'Employee', 'PAN', 'Section', 'Gross salary', 'TDS'],
    payrolls(p).flatMap((v) => v.meta.payroll.rows.map((r) => [v.meta.payroll.month, r.name, extra('employee', r.name).pan ?? 'PAN nahi', '192', { p: r.gross }, { p: r.tds ?? 0 }])));

  const paySlips = (p) => payrolls(p).flatMap((v) => v.meta.payroll.rows.map((r) => h('article', { class: 'card invoice letter' },
    h('h3', {}, `Pay Slip — ${v.meta.payroll.month}`), h('strong', {}, state.company), h('p', {}, r.name),
    table([col('Head'), num('Amount')], [['Basic', rupees(r.basic)], ['HRA', rupees(r.hra)], ['Other', rupees(r.other)], ['Less: PF', rupees(r.pf)], ['Less: ESI', rupees(r.esi)], ['Less: PT', rupees(r.pt)], ['Less: TDS', rupees(r.tds ?? 0)], ...(r.heads ?? []).map((x) => [x.type === 'deduction' ? `Less: ${x.name}` : x.name, rupees(x.amount)])], { foot: [['Net pay', rupees(r.net)]] }),
    h('p', {}, amountInWords(r.net)))));

  /* ── exceptions ── */

  function daily(p) {
    const rows = dailyBalances(state.ledgers.filter(cashBank), state.vouchers, p);
    return grid('daily-balances', ['Ledger', 'Date', 'Opening', 'Debit', 'Credit', 'Closing', 'Exception'],
      rows.map(r => [h('a', { href: `#ledger/${r.ledger.id}` }, r.ledger.name), showDate(r.date),
        formatDrCr(r.opening), { p: r.debit }, { p: r.credit }, formatDrCr(r.closing),
        r.closing < 0 && r.ledger.group === 'Cash-in-Hand' ? 'Negative cash' : '']));
  }

  function inactive(p) {
    const bal = balances(state.ledgers, state.vouchers, p);
    return grid('inactive-ledgers', ['Ledger', 'Group', 'Balance'], state.ledgers.filter(l => {
      const row = bal.get(l.id);
      return !row.debit && !row.credit;
    }).map(l => [h('a', { href: `#ledger/${l.id}` }, l.name), l.group, formatDrCr(bal.get(l.id).closing)]));
  }

  function negative(p) {
    const bal = balances(state.ledgers, state.vouchers, p);
    return [
      h('h3', {}, 'Negative stock'),
      grid('negative-stock', ['Item', 'Closing'], stockSummary(state.items, state.vouchers, p).filter((r) => r.closingQty < 0).map((r) => [r.item.name, r.closingQty])),
      h('h3', {}, 'Negative cash / bank'),
      grid('negative-cash', ['Ledger', 'Balance'], state.ledgers.filter((l) => cashBank(l) && bal.get(l.id).closing < 0).map((l) => [l.name, formatDrCr(bal.get(l.id).closing)])),
      h('h3', {}, 'Credit limit paar'),
      grid('credit-limit', ['Party', 'Balance', 'Limit'], state.ledgers.filter((l) => extra('ledgerx', l.id).creditLimit > 0 && bal.get(l.id).closing > extra('ledgerx', l.id).creditLimit).map((l) => [l.name, formatDrCr(bal.get(l.id).closing), { p: extra('ledgerx', l.id).creditLimit }])),
    ];
  }

  const parked = (flag, p) => grid(flag, ['Tarikh', 'Voucher', 'Amount'], state.allVouchers.filter((v) => v.meta?.[flag] && inRange(v, p)).map((v) => [showDate(v.date), link(v), { p: total(v) }]));

  /* ── dashboard ── */

  function dashboard() {
    const w = workingCapital('');
    const card = (label, value) => h('div', { class: 'info' }, h('span', {}, label), h('strong', {}, rupees(value)));
    const chart = (title, types) => {
      const rows = monthly(state.vouchers.filter((v) => types.includes(v.type)), total).slice(-12);
      const max = Math.max(1, ...rows.map((r) => r[1]));
      return [h('h3', {}, title), table([col('Mahina'), col(''), num('Amount')], rows.map(([m, a]) => [m, h('meter', { min: 0, max, value: a }), rupees(a)]))];
    };
    return [h('div', { class: 'summary' }, card('Cash + Bank', w.cash), card('Receivables', w.debtors), card('Payables', w.creditors), card('Stock value', w.stock)),
      chart('Sales trend', ['Sales']), chart('Purchase trend', ['Purchase'])];
  }

  function statistics(p) {
    const count = (list, key) => {
      const map = new Map();
      for (const x of list) tally(map, x[key], 1);
      return [...map].sort();
    };
    return [h('h3', {}, 'Vouchers'), grid('statistics-vouchers', ['Voucher type', 'Ginti'], count(state.allVouchers.filter((v) => inRange(v, p)), 'type')),
      h('h3', {}, 'Masters'), grid('statistics-masters', ['Master', 'Ginti'], [['Ledgers', state.ledgers.length], ['Stock Items', state.items.length], ...count(state.masters.filter((m) => !['ledgerx', 'itemx'].includes(m.kind)), 'kind')])];
  }

  const LIST = [
    ['Dashboard', [['dashboard', 'Dashboard', dashboard], ['statistics', 'Statistics', statistics]]],
    ['Account Books', [
      ['cashbank', 'Cash / Bank Book', (p) => book(['Cash-in-Hand', 'Bank Accounts', 'Bank OD A/c'], p)],
      ['daily', 'Cash / Bank Daily Break-up', daily],
      ['groups', 'Group Summary', groupSummary],
      ['sales', 'Sales Register', (p) => register(['Sales'], p)],
      ['purchase', 'Purchase Register', (p) => register(['Purchase'], p)],
      ['journal', 'Journal Register', (p) => register(['Journal'], p)],
      ['payments', 'Payment Register', (p) => register(['Payment'], p)],
      ['receipts', 'Receipt Register', (p) => register(['Receipt'], p)],
      ['contra', 'Contra Register', (p) => register(['Contra'], p)],
      ['cn', 'Credit Note Register', (p) => register(['Credit Note'], p)],
      ['dn', 'Debit Note Register', (p) => register(['Debit Note'], p)],
    ]],
    ['Statements', [
      ['cashflow', 'Cash Flow', cashFlow], ['fundsflow', 'Funds Flow', fundsFlow], ['ratios', 'Ratio Analysis', ratios],
      ['costcentre', 'Cost Centre Summary', costCentres], ['budget', 'Budget Variance', budgets],
      ['bills', 'Bill-wise Outstanding', bills], ['interest', 'Interest Calculation', interest], ['reminders', 'Reminder / Confirmation Letters', reminders],
    ]],
    ['Inventory Books', [
      ['godown', 'Godown Summary', (p) => ui.p3.godown(p)],
      ['batch', 'Batch Summary', (p) => ui.p3.batch(p)],
      ['mfg', 'Manufacturing Summary', (p) => ui.p3.manufacturing(p)],
      ['expiry', 'Expiry List', (p) => grid('expiry', ['Expiry', 'Item', 'Batch', 'Status'], lots(p).filter((m) => m.expiry && m.qty > 0).sort((a, b) => a.expiry.localeCompare(b.expiry)).map((m) => [showDate(m.expiry), itemName(m.itemId), m.batch, m.expiry < today() ? 'Expired' : `${days(today(), m.expiry)} din baaki`]))],
      ['stockgroups', 'Stock Group Summary', stockGroups], ['movement', 'Movement Analysis', movement], ['ageing', 'Stock Ageing', ageing],
      ['reorder', 'Reorder Status', reorder],
      ['notes', 'Pending Challans', pendingNotes], ['so', 'Sales Order Outstanding', () => orderBook('Sales Order')], ['po', 'Purchase Order Outstanding', () => orderBook('Purchase Order')],
      ['stockvouchers', 'Inventory Vouchers Register', (p) => grid('stock-vouchers', ['Tarikh', 'Voucher', 'Ref', 'Items'], state.vouchers.filter((v) => Object.hasOwn(DOC_TYPES, v.type) && inRange(v, p)).map((v) => [showDate(v.date), h('a', { href: `#doc/edit/${v.id}` }, `${v.type} #${numberOf(v)}`), v.doc.ref, v.doc.lines.map((l) => `${l.name} × ${l.qty}`).join(', ')]))],
    ]],
    ['Statutory & Payroll', [['tds', 'TDS / TCS Report', tds], ['attendance', 'Attendance Sheet', () => grid('attendance', ['Month', 'Employee', 'Paid days', 'OT hours', 'Leave / production'],
        of('attendance').flatMap(m => Object.entries(m.data.days).map(([name, days]) => [m.name, name, days, m.data.ot?.[name] || 0,
          [...Object.entries(m.data.leaves?.[name] || {}), ...Object.entries(m.data.production?.[name] || {})].map(([k,v]) => `${k}: ${v}`).join(', ')])))], ['paysheet', 'Pay Sheet / PF / ESI', paySheet], ['payslips', 'Pay Slips', paySlips], ['tcs27eq', 'TCS 27EQ working', p => tds26q(p, 'TCS')], ['tds26q', 'TDS 26Q working', tds26q], ['tds24q', 'TDS 24Q working', tds24q]]],
    ...addedReports({ ...ui, grid, inRange }),
    ...advancedReports({ ...ui, grid, inRange }, masters),
    ['Exception Reports', [['negative', 'Negative Stock / Cash / Credit', negative], ['inactive', 'Ledgers without Transactions', inactive],
      ['cancelled', 'Cancelled Vouchers', p => parked('cancelled', p)], ['optional', 'Optional Vouchers', p => parked('optional', p)],
      ['postdated', 'Post-dated Vouchers', p => parked('postDated', p)]]],
  ];

  return function viewMore(key) {
    const found = LIST.flatMap(([, list]) => list).find(([k]) => k === key);
    if (!found) {
      return [h('h2', {}, 'Display More Reports'), h('div', { class: 'menu columns' }, LIST.map(([title, list]) => h('div', {}, h('h3', {}, title),
        list.map(([k, label]) => h('a', { class: 'menu-item', href: `#more/${k}` }, label)))))];
    }
    const { from, to } = state.filters;
    const filter = (label, k) => h('label', { class: 'field inline' }, h('span', {}, label), h('input', { type: 'date', value: state.filters[k], onchange: (e) => { state.filters[k] = e.target.value; render(); } }));
    return [h('a', { href: '#more' }, '← Saare reports'), h('h2', {}, found[1]), h('div', { class: 'filters' }, filter('Se', 'from'), filter('Tak', 'to'), h('button', { class: 'btn small', onclick: () => window.print() }, 'Print / PDF')), found[2]({ from, to })];
  };
}
