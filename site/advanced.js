/** Column and scenario reports, forex adjustment, TDS working papers and challan register. */
import { formatDrCr } from './books.js';
import { columnReport, forex, periods } from './more-logic.js';
import { salaryTax } from './extras-logic.js';

export function advancedReports({ state, h, showDate, today, fyStart, toast, api, run, loadBooks, render, grid, inRange }, masters) {
  const { of, extra } = masters;
  let step = 1;
  const include = new Set(['optional', 'postDated', 'Memorandum', 'Reversing Journal']);
  const money = (p) => ({ p });
  const dates = (p) => ({ from: p.from || fyStart(), to: p.to || today() });
  /** Whole financial year: payroll is dated the last day of the month, which may still be ahead. */
  const yearDates = (p) => ({ from: p.from || fyStart(), to: p.to || `${Number(fyStart().slice(0, 4)) + 1}-03-31` });
  const name = (id) => state.ledgers.find((l) => l.id === id)?.name ?? '';
  const note = (text) => h('p', { class: 'muted small' }, text);
  const drCr = (rows) => rows.map((r) => [r.group, r.name, ...r.amounts.map(formatDrCr)]);

  function columns(p) {
    const { from, to } = dates(p);
    const list = periods(from, to, step);
    return h('div', {},
      masters.labelled('Har column', masters.select({ value: String(step), onchange: (e) => { step = Number(e.target.value); render(); } }, [['1', 'Mahina'], ['3', '3 mahine'], ['12', 'Saal']])),
      note('Income / kharcha us period ka; baaki ledger ka closing balance. Closing stock alag se nahi dikhta.'),
      grid('columns', ['Group', 'Ledger', ...list.map((x) => `${showDate(x.from)} – ${showDate(x.to)}`)], drCr(columnReport(state.ledgers, list.map((x) => ({ ...x, vouchers: state.vouchers }))))));
  }

  function scenario(p) {
    const range = dates(p);
    const booked = new Set(state.vouchers);
    const extraVouchers = state.allVouchers.filter((v) => !booked.has(v) && (include.has(v.type) || (v.meta?.optional && include.has('optional')) || (v.meta?.postDated && include.has('postDated'))));
    const labels = { optional: 'Optional', postDated: 'Post-dated', Memorandum: 'Memorandum', 'Reversing Journal': 'Reversing Journal' };
    const rows = columnReport(state.ledgers, [{ ...range, vouchers: state.vouchers }, { ...range, vouchers: [...state.vouchers, ...extraVouchers] }]);
    return h('div', {},
      Object.entries(labels).map(([key, label]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: include.has(key), onchange: (e) => { if (e.target.checked) include.add(key); else include.delete(key); render(); } }), label)),
      grid('scenario', ['Group', 'Ledger', 'Asli books', 'Scenario ke saath', 'Farak'], rows.map((r) => [r.group, r.name, formatDrCr(r.amounts[0]), formatDrCr(r.amounts[1]), formatDrCr(r.amounts[1] - r.amounts[0])])));
  }

  function currency(p) {
    const to = p.to || today();
    const rates = new Map(of('currency').map((m) => [m.name, Number(m.data.rate) || 0]));
    const rows = forex(state.ledgers, state.vouchers, rates, to);
    const due = rows.filter((r) => r.gain);
    const button = h('button', { class: 'btn primary write', onclick: () => run(button, async () => {
      const id = await masters.ledgerId('Forex Gain / Loss', 'Indirect Expenses');
      for (const r of due) {
        await api('POST', 'vouchers', { type: 'Journal', date: to, narration: `Forex adjustment ${r.currency} @ ${r.rate}`, meta: { fxAdjust: r.currency },
          entries: [{ ledgerId: r.ledger.id, amount: r.gain }, { ledgerId: id, amount: -r.gain }] });
      }
      await loadBooks();
      toast(`${due.length} journal ban gaye.`);
      render();
    }) }, 'Gain / loss ki journal banayein');
    return h('div', {}, note('Currencies master ke aaj ke rate se. Sirf wahi voucher jinme currency aur rate bhara hai.'),
      grid('forex', ['Party', 'Currency', 'Foreign balance', 'Rate', 'Aaj ki value', 'Books me', 'Gain (Dr) / Loss (Cr)'], rows.map((r) => [r.ledger.name, r.currency, (r.foreign / 100).toFixed(2), r.rate || 'Rate daalein', formatDrCr(r.value), formatDrCr(r.book), r.gain === null ? '—' : formatDrCr(r.gain)])),
      due.length > 0 && button);
  }

  /* ── TDS working papers ── */
  const deducted = (p) => state.vouchers.filter((v) => v.meta?.tds?.amount && v.meta.tds.kind !== 'TCS' && inRange(v, p)).map((v) => ({ date: v.date, ...v.meta.tds }));
  const payrollRows = (p) => state.vouchers.filter((v) => v.meta?.payroll && inRange(v, p)).flatMap((v) => v.meta.payroll.rows.map((r) => ({ ...r, month: v.meta.payroll.month })));
  const total = (rows, key) => rows.reduce((t, r) => t + (r[key] || 0), 0);

  function challans(p) {
    const range = yearDates(p);
    const list = of('challan').filter((m) => m.data.date >= range.from && m.data.date <= range.to);
    const paid = list.filter((m) => m.data.type === 'TDS').reduce((t, m) => t + m.data.amount, 0);
    const collected = total(state.vouchers.filter(v => v.meta?.tds?.kind === 'TCS' && inRange(v, range)).map(v => v.meta.tds), 'amount');
    const deposited = total(list.filter(m => m.data.type === 'TCS').map(m => m.data), 'amount');
    const cut = total(deducted(range), 'amount') + total(payrollRows(range), 'tds');
    return h('div', {}, h('a', { class: 'btn', href: '#masters/challan' }, 'Challan jodein / badlein'),
      grid('challans', ['Tarikh', 'Type', 'Challan no.', 'BSR / CIN', 'Section', 'Amount'], list.map(({ data: d }) => [showDate(d.date), d.type, d.no, d.bsr, d.section, money(d.amount)])),
      grid('tcs-payable', ['TCS', 'Amount'], [['Collected', money(collected)], ['Deposited', money(deposited)]], ['Payable', money(collected - deposited)]),
      grid('tds-payable', ['TDS', 'Amount'], [['Kaata gaya', money(cut)], ['Challan se jama', money(paid)]], ['Baaki', money(cut - paid)]),
      note('Ye sirf record hai. Tax portal par khud jama karein; payment ka voucher alag banayein.'));
  }

  const certificate = (title, lines, table) => h('article', { class: 'card invoice letter' }, h('h3', {}, title), h('strong', {}, state.company), h('p', {}, state.profile.address), lines.map((l) => h('p', {}, l)), table);
  const working = 'Working copy. Asli certificate TRACES portal se hi download hota hai.';

  function form16a(p) {
    const range = yearDates(p);
    const rows = deducted(range);
    const parties = [...new Set(rows.map((r) => r.partyId))];
    if (!parties.length) return h('p', {}, 'Is period me TDS nahi kata.');
    return h('div', {}, note(working), parties.map((id) => {
      const mine = rows.filter((r) => r.partyId === id);
      return certificate('TDS Certificate — Form 131 (pehle 16A) working', [`Party: ${name(id)} · PAN: ${extra('ledgerx', id).pan || 'nahi diya'}`, `Period: ${showDate(range.from)} – ${showDate(range.to)}`],
        grid(`form131-${name(id)}`, ['Tarikh', 'Section', 'Amount', 'Rate %', 'TDS'], mine.map((r) => [showDate(r.date), r.section, money(r.base), r.rate, money(r.amount)]), ['Total', '', money(total(mine, 'base')), '', money(total(mine, 'amount'))]));
    }));
  }

  function form16(p) {
    const range = yearDates(p);
    const rows = payrollRows(range);
    const staff = [...new Set(rows.map((r) => r.name))];
    if (!staff.length) return h('p', {}, 'Is period me payroll nahi bana.');
    return h('div', {}, note(`${working} Tax ka hisaab new regime ka andaza hai.`), staff.map((n) => {
      const mine = rows.filter((r) => r.name === n);
      const gross = total(mine, 'gross');
      const tax = salaryTax(gross);
      return certificate('Salary TDS — Form 130 (pehle 16) working', [`Employee: ${n} · PAN: ${extra('employee', n).pan || 'nahi diya'}`, `Period: ${showDate(range.from)} – ${showDate(range.to)}`],
        grid(`form130-${n}`, ['Vivran', 'Amount'], [['Gross salary', money(gross)], ['PF (employee)', money(total(mine, 'pf'))], ['Professional tax', money(total(mine, 'pt'))], ['Taxable (andaza)', money(tax.taxable)], ['Tax (andaza)', money(tax.tax)], ['TDS kata', money(total(mine, 'tds'))]], ['Farak', money(tax.tax - total(mine, 'tds'))]));
    }));
  }

  return [
    ['Columns, Scenario, Forex', [['columns', 'Kai Column wala Report', columns], ['scenario', 'Scenario Report', scenario], ['forex', 'Forex Gain / Loss', currency]]],
    ['TDS Certificate, Challan', [['challans', 'TDS / GST Challan Register', challans], ['form131', 'Form 131 / 16A working', form16a], ['form130', 'Form 130 / 16 working', form16]]],
  ];
}
