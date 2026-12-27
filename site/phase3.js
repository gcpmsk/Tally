/**
 * Phase 3 screens: Tally-layout Balance Sheet / Profit & Loss / Trial Balance,
 * group and stock-item drill-down, bill-wise outstandings, stock books, GST
 * returns, and the A4 PDFs. Figures come from statements.js; every row is a
 * link, so Enter (or a tap) drills down and Esc comes back.
 */
import { paper } from './addons.js';
import { CASH_GROUPS, INVOICE_KINDS, STATES, amountInWords, balances, formatMoney, groupLabel, numberOf, stockSummary, typeLabel } from './books.js';
import { AGE_LABELS, balanceSheetFull, billAgeing, buildTree, findGroup, gstDocs, gstr1, gstr1Json, gstr2, gstr3b, gstr3bJson, itemVouchers, ledgerRows, locationSummary, manufactureSummary, profitAndLossFull, stateName, trialBalanceFull } from './statements.js';
import { drawSheet, jpegPdf, sharePdf } from './pdf.js';
import qrcode from './qrcode.js';

export function phase3Views(ui) {
  const { state, h, table, col, num, rupees, showDate, today, toast, render, fyStart, info, csvButton, download, masters } = ui;

  const amt = (p) => (p ? (p < 0 ? `(-)${formatMoney(-p)}` : formatMoney(p)) : '');
  const drcr = (p) => (p ? `${formatMoney(Math.abs(p))} ${p > 0 ? 'Dr' : 'Cr'}` : '');
  const link = (href, text, cls = '') => h('a', { href, class: cls || null }, text);
  const vlink = (v) => link(`#voucher/${v.id}`, `${typeLabel(v)} #${numberOf(v)}`);
  const add = (rows, key) => rows.reduce((t, r) => t + (r[key] || 0), 0);
  const detailed = () => Boolean(state.filters.detailed);
  /** The period on screen: the dates in the filter, else the current financial year when older vouchers exist. */
  const span = () => ({ from: state.filters.from || (state.vouchers.some((v) => v.date < fyStart()) ? fyStart() : ''), to: state.filters.to });
  const toggle = (key, value, label) => h('button', { type: 'button', class: `tab${(state.filters[key] ?? '') === value ? ' active' : ''}`, onclick: () => { state.filters[key] = value; render(); } }, label);
  const groupHref = (name, mode) => `#group/${encodeURIComponent(name)}${mode ? `/${mode}` : ''}`;
  const text = (cell) => (cell instanceof Node ? cell.textContent : cell ?? '');
  const dateFilter = (label, key) => h('label', { class: 'field inline' }, h('span', {}, label), h('input', { type: 'date', value: state.filters[key] ?? '', onchange: (e) => { state.filters[key] = e.target.value; render(); } }));
  const printButton = () => h('button', { class: 'btn small', onclick: () => window.print() }, 'Print / PDF');

  /* ── T-shaped statements: Balance Sheet and Profit & Loss ── */

  /** A tree as rows: a group's total in the outer column, what is under it (when detailed) in the inner one. */
  function flatten(nodes, mode, level = 0) {
    return nodes.flatMap((n) => [
      { label: link(n.href ?? groupHref(n.name, mode), groupLabel(n.name)), [level ? 'inner' : 'outer']: amt(n.amount), level, group: true },
      ...(detailed() || n.open ? [...flatten(n.groups, mode, level + 1), ...n.ledgers.map((l) => ({ label: link(l.href ?? `#ledger/${l.id}`, l.name), inner: amt(l.amount) || '0.00', level: level + 1 }))] : []),
    ]);
  }
  const strong = (label, amount) => ({ label, outer: amt(amount), strong: true });

  /** Two sides in one table, so the rows and the totals line up as in Tally. `sections` are { left, right, total }. */
  function tAccount(name, heads, sections) {
    const side = (r) => [h('td', { class: r ? `lv${Math.min(r.level || 0, 3)}${r.group ? ' grp' : ''}${r.strong ? ' strong' : ''}` : null }, r?.label ?? ''), h('td', { class: 'num inner' }, r?.inner ?? ''), h('td', { class: 'num' }, r?.outer ?? '')];
    const lines = [];
    const csv = [[heads[0], '', 'Amount', heads[1], '', 'Amount']];
    for (const s of sections) {
      for (let i = 0; i < Math.max(s.left.length, s.right.length); i += 1) {
        lines.push(h('tr', {}, side(s.left[i]), side(s.right[i])));
        csv.push([s.left[i], s.right[i]].flatMap((r) => [text(r?.label), r?.inner ?? '', r?.outer ?? '']));
      }
      lines.push(h('tr', { class: 'total' }, side({ label: 'Total', outer: formatMoney(s.total) }), side({ label: 'Total', outer: formatMoney(s.total2 ?? s.total) })));
      csv.push(['Total', '', formatMoney(s.total), 'Total', '', formatMoney(s.total2 ?? s.total)]);
    }
    return [
      h('div', { class: 'row filters' }, csvButton(name, csv)),
      h('div', { class: 'table-wrap' }, h('table', { class: 'tsheet' },
        h('thead', {}, h('tr', {}, heads.flatMap((t) => [h('th', {}, t), h('th', { class: 'num inner' }, ''), h('th', { class: 'num' }, 'Amount')]))),
        h('tbody', {}, lines))),
    ];
  }

  function balanceSheet(p) {
    const bs = balanceSheetFull(state.ledgers, state.vouchers, p, state.items, state.masters);
    return [
      tAccount('balance-sheet', ['Liabilities', 'Assets'], [{ left: flatten(bs.liabilities, 'bs'), right: flatten(bs.assets, 'bs'), total: bs.totalLiabilities, total2: bs.totalAssets }]),
      h('p', { class: 'result', id: 'difference' }, `Difference: ${rupees(Math.abs(bs.difference))}`),
      h('p', { class: 'muted small' }, 'Profit & Loss A/c: Opening Balance + Current Period, seedha Profit & Loss A/c se. Alt+F1: Detailed / Condensed. Enter: group → ledger → voucher. Esc: wapas.'),
    ];
  }

  function profitLoss(p) {
    const pl = profitAndLossFull(state.ledgers, state.vouchers, p, state.items, state.masters);
    const gp = pl.grossProfit;
    const np = pl.netProfit;
    const trading = {
      left: [...flatten(pl.tradingLeft), ...(gp > 0 ? [strong('Gross Profit c/o', gp)] : [])],
      right: [...flatten(pl.tradingRight), ...(gp < 0 ? [strong('Gross Loss c/o', -gp)] : [])],
      total: Math.max(add(pl.tradingLeft, 'amount'), add(pl.tradingRight, 'amount')),
    };
    const main = {
      left: [...(gp < 0 ? [strong('Gross Loss b/f', -gp)] : []), ...flatten(pl.plLeft), ...(np > 0 ? [strong('Net Profit', np)] : [])],
      right: [...(gp > 0 ? [strong('Gross Profit b/f', gp)] : []), ...flatten(pl.plRight), ...(np < 0 ? [strong('Net Loss', -np)] : [])],
      total: Math.max(Math.max(-gp, 0) + add(pl.plLeft, 'amount'), Math.max(gp, 0) + add(pl.plRight, 'amount')),
    };
    return [
      tAccount('profit-and-loss', ['Particulars (Dr)', 'Particulars (Cr)'], [trading, main]),
      h('p', { class: 'result' }, `Gross ${gp < 0 ? 'Loss' : 'Profit'}: ${rupees(Math.abs(gp))}`),
      h('p', { class: 'result' }, `Net ${np < 0 ? 'Loss' : 'Profit'}: ${rupees(Math.abs(np))}`),
      h('p', { class: 'muted small' }, `Opening Stock ${rupees(pl.openingStock)} · Closing Stock ${rupees(pl.closingStock)} (weighted average cost). Upar Trading A/c, neeche Profit & Loss A/c.`),
    ];
  }

  /* ── Trial Balance and Group Summary ───────────────────── */

  const figureHeads = [num('Opening Balance'), num('Debit'), num('Credit'), num('Closing Dr'), num('Closing Cr')];
  const figures = (r) => [drcr(r.opening), amt(r.debit), amt(r.credit), amt(Math.max(r.closing, 0)), amt(Math.max(-r.closing, 0))];
  const ledgerLink = (l, level = 0) => link(l.href ?? `#ledger/${l.id}`, l.name, `lv${Math.min(level, 3)}`);
  const groupLink = (n, level, mode) => link(n.href ?? groupHref(n.name, mode), groupLabel(n.name), `grp lv${Math.min(level, 3)}`);

  function treeRows(nodes, mode, level = 0) {
    return nodes.flatMap((n) => [
      [groupLink(n, level, mode), ...figures(n)],
      ...(detailed() ? [...treeRows(n.groups, mode, level + 1), ...n.ledgers.map((l) => [ledgerLink(l, level + 1), ...figures(l)])] : []),
    ]);
  }
  const plainRows = (rows) => rows.map((r) => r.map(text));

  function trialBalance(p) {
    const tb = trialBalanceFull(state.ledgers, state.vouchers, p, state.items, state.masters);
    const ledgerWise = state.filters.tb === 'ledger';
    const t = ledgerWise ? tb.totals : tb.groupTotals;
    const rows = ledgerWise ? [...tb.rows].sort((a, b) => a.name.localeCompare(b.name)).map((l) => [ledgerLink(l), ...figures(l)]) : treeRows(tb.tree);
    const foot = ['Grand Total', drcr(t.openingDr - t.openingCr) || '0.00', formatMoney(t.debit), formatMoney(t.credit), formatMoney(t.closingDr), formatMoney(t.closingCr)];
    const heads = [col('Particulars'), ...figureHeads];
    return [
      h('div', { class: 'row filters' }, h('div', { class: 'tabs modes' }, toggle('tb', '', 'Group-wise'), toggle('tb', 'ledger', 'Ledger-wise')), csvButton('trial-balance', [heads.map((x) => x.label), ...plainRows(rows), foot])),
      table(heads, rows, { foot: [foot] }),
      h('p', { class: 'result' }, `Total Debit: ${rupees(tb.totals.closingDr)} · Total Credit: ${rupees(tb.totals.closingCr)}`),
      h('p', { class: 'result', id: 'difference' }, `Difference: ${rupees(Math.abs(tb.difference))}`),
      tb.difference !== 0 && h('p', { class: 'error' }, `Opening balances me ${rupees(Math.abs(tb.difference))} ka farak hai — ledgers ke opening balance check karein.`),
    ];
  }

  /** Group Summary: what a group is made of. `mode` 'bs' adds the closing stock, as the Balance Sheet does. */
  function viewGroup(encoded, mode) {
    const name = decodeURIComponent(encoded ?? '');
    const p = span();
    const rows = ledgerRows(state.ledgers, state.vouchers, p, state.masters).filter((r) => r.opening || r.debit || r.credit);
    const value = mode === 'bs' ? add(stockSummary(state.items, state.vouchers, { to: p.to }), 'closingValue') : state.items.reduce((t, i) => t + Math.round(i.openingQty * i.openingRate), 0);
    if (value) rows.push({ id: '', href: '#reports/stock', name: mode === 'bs' ? 'Closing Stock' : 'Opening Stock', path: ['Current Assets', 'Stock-in-Hand'], opening: mode === 'bs' ? 0 : value, debit: 0, credit: 0, closing: value });
    const node = findGroup(buildTree(rows), name);
    const title = h('h2', {}, `Group Summary — ${groupLabel(name)}`);
    if (!node) return [title, h('p', {}, 'Is group me is period me koi balance ya len-den nahi hai.')];
    const list = [...node.groups.map((g) => [groupLink(g, 0, mode), ...figures(g)]), ...node.ledgers.map((l) => [ledgerLink(l), ...figures(l)])];
    const foot = ['Grand Total', ...figures(node)];
    const heads = [col('Particulars'), ...figureHeads];
    return [
      title,
      h('div', { class: 'filters' }, dateFilter('Se', 'from'), dateFilter('Tak', 'to'), csvButton('group-summary', [heads.map((x) => x.label), ...plainRows(list), foot]), printButton()),
      table(heads, list, { foot: [foot] }),
      h('p', { class: 'muted small' }, 'Enter: group / ledger ke andar jaayein · Esc: pichhli screen.'),
    ];
  }

  /* ── stock books ───────────────────────────────────────── */

  const qtyOf = (n, unit = '') => (n ? `${n}${unit ? ` ${unit}` : ''}` : '');

  function stockReport(p) {
    const rows = stockSummary(state.items, state.vouchers, p);
    const rate = (r) => (r.closingQty > 0 ? Math.round(r.closingValue / r.closingQty) : 0);
    return [
      csvButton('stock-summary', [['Item', 'Unit', 'Opening Qty', 'Inwards', 'Outwards', 'Closing Qty', 'Rate', 'Closing Value'], ...rows.map((r) => [r.item.name, r.item.unit, r.openingQty, r.inQty, r.outQty, r.closingQty, rate(r) / 100, r.closingValue / 100])]),
      table([col('Particulars'), num('Opening'), num('Inwards'), num('Outwards'), num('Closing Qty'), num('Rate'), num('Value')],
        rows.map((r) => [link(`#stockitem/${r.item.id}`, r.item.name), qtyOf(r.openingQty), qtyOf(r.inQty), qtyOf(r.outQty), `${r.closingQty} ${r.item.unit}`, amt(rate(r)), amt(r.closingValue)]),
        { foot: [['Grand Total', '', '', '', '', '', formatMoney(add(rows, 'closingValue'))]] }),
      h('p', { class: 'muted small' }, 'Value weighted average cost par. Enter: Stock Item Vouchers (Inward / Outward / Closing).'),
    ];
  }

  /** Stock Item Vouchers: inwards, outwards and the closing quantity after each voucher. */
  function viewStockItem(id) {
    const item = state.items.find((i) => i.id === id);
    if (!item) return [h('p', {}, 'Stock item nahi mila.')];
    const s = itemVouchers(id, state.items, state.vouchers, span());
    const party = (v) => v.invoice?.party.name ?? (v.doc?.mfg ? 'Manufacturing' : v.narration || '');
    const rows = [
      ['', 'Opening Balance', '', '', '', '', `${s.openingQty} ${item.unit}`],
      ...s.rows.map((r) => [showDate(r.date), party(r.voucher), vlink(r.voucher), qtyOf(r.inQty, item.unit), amt(r.inValue), qtyOf(r.outQty, item.unit), `${r.closingQty} ${item.unit}`]),
    ];
    const heads = [col('Tarikh'), col('Particulars'), col('Voucher'), num('Inwards Qty'), num('Inwards Value'), num('Outwards Qty'), num('Closing Qty')];
    const foot = ['', 'Total / Closing', '', qtyOf(s.inQty, item.unit), '', qtyOf(s.outQty, item.unit), `${s.closingQty} ${item.unit}`];
    return [
      h('h2', {}, `Stock Item Vouchers — ${item.name}`),
      h('div', { class: 'filters' }, dateFilter('Se', 'from'), dateFilter('Tak', 'to'), csvButton('stock-item-vouchers', [heads.map((x) => x.label), ...plainRows(rows), foot]), printButton()),
      table(heads, rows, { foot: [foot] }),
      h('p', { class: 'result' }, `Closing: ${s.closingQty} ${item.unit} · Value ${rupees(s.closingValue)}`),
    ];
  }

  function byLocation(name, label, keyOf, withExpiry) {
    return (p) => {
      const groups = locationSummary(state.items, state.vouchers, p.to || '', keyOf);
      if (!groups.length) return h('p', {}, `Koi ${label.toLowerCase()} wala stock nahi hai.`);
      const blank = withExpiry ? [''] : [];
      return [
        csvButton(name, [[label, 'Item', 'Qty', 'Unit', ...(withExpiry ? ['Expiry'] : []), 'Value'], ...groups.flatMap((g) => g.rows.map((r) => [g.key, r.item.name, r.qty, r.item.unit, ...(withExpiry ? [r.expiry] : []), r.value / 100]))]),
        table([col(label), num('Closing Qty'), ...(withExpiry ? [col('Expiry')] : []), num('Value')], groups.flatMap((g) => [
          [h('strong', {}, g.key), '', ...blank, h('strong', {}, amt(g.value))],
          ...g.rows.map((r) => [link(`#stockitem/${r.item.id}`, r.item.name, 'lv1'), `${r.qty} ${r.item.unit}`, ...(withExpiry ? [r.expiry ? showDate(r.expiry) : ''] : []), amt(r.value)]),
        ]), { foot: [['Grand Total', '', ...blank, formatMoney(add(groups, 'value'))]] }),
        h('p', { class: 'muted small' }, 'Value item ke average rate par. Enter: Stock Item Vouchers.'),
      ];
    };
  }

  function manufacturing(p) {
    const list = manufactureSummary(state.vouchers, p);
    if (!list.length) return h('p', {}, 'Is period me koi Manufacturing Journal nahi hai.');
    const item = (id, name) => (state.items.some((i) => i.id === id) ? link(`#stockitem/${id}`, name) : name);
    return [
      csvButton('manufacturing-summary', [['Date', 'Voucher', 'Product', 'Qty made', 'Component cost', 'Additional cost', 'By-product', 'Total cost', 'Effective rate'],
        ...list.map((m) => [m.voucher.date, numberOf(m.voucher), m.name, m.qty, ...[m.componentCost, m.addlCost, m.byCost, m.cost, m.rate].map((n) => n / 100)])]),
      table([col('Tarikh'), col('Voucher'), col('Product'), num('Qty made'), num('Components'), num('Addl. cost'), num('By-product'), num('Total cost'), num('Eff. rate')], list.flatMap((m) => [
        [showDate(m.voucher.date), vlink(m.voucher), item(m.itemId, m.name), m.qty, amt(m.componentCost), amt(m.addlCost), amt(m.byCost), amt(m.cost), amt(m.rate)],
        ...(detailed() ? m.components.map((c) => ['', '', h('span', { class: 'lv1 muted' }, `Consumed: ${c.name}`), c.qty, amt(Math.round(c.qty * (c.rate || 0))), '', '', '', amt(c.rate)]) : []),
      ]), { foot: [['', '', 'Total', '', ...['componentCost', 'addlCost', 'byCost', 'cost'].map((k) => formatMoney(add(list, k))), '']] }),
      h('p', { class: 'muted small' }, 'Alt+F1 (Detailed): har voucher ke consumed components.'),
    ];
  }

  /* ── outstandings ──────────────────────────────────────── */

  const setup = () => state.masters.find((m) => m.kind === 'printsetup')?.data ?? {};
  const waPhone = (value) => {
    const digits = String(value || '').replace(/\D/g, '').replace(/^0+/, '');
    return digits.length === 10 ? `91${digits}` : digits;
  };

  function reminderText(r, payable, asOf) {
    const bills = r.bills.slice(0, 15).map((b) => `• ${b.ref}${b.date ? ` (${showDate(b.date)})` : ''}: ${rupees(b.pending)}${b.overdue ? ` — ${b.overdue} din overdue` : ''}`);
    return [state.company, payable ? `Outstanding statement — ${r.name}` : `Payment reminder — ${r.name}`, `As on ${showDate(asOf)}`, '', ...bills, r.advance ? `Advance / on account: ${rupees(r.advance)}` : null, '',
      `Total ${payable ? 'payable to you' : 'outstanding'}: ${rupees(Math.abs(r.total))}`, payable ? null : 'Kripya jaldi bhugtan karein. Bhugtan ho chuka ho to is sandesh ko na maanein.', !payable && setup().upi ? `UPI: ${setup().upi}` : null].filter((x) => x !== null).join('\n');
  }

  function outstanding({ to }) {
    const asOf = to || today();
    const payable = state.filters.out === 'payable';
    const list = billAgeing(state.ledgers, state.vouchers, state.masters, payable ? 'Sundry Creditors' : 'Sundry Debtors', asOf);
    const share = (r) => h('span', { class: 'row share' },
      h('a', { class: 'btn small', target: '_blank', rel: 'noopener', href: `https://wa.me/${waPhone(r.phone)}?text=${encodeURIComponent(reminderText(r, payable, asOf))}` }, 'WhatsApp'),
      h('button', { type: 'button', class: 'btn small', onclick: () => reminderPdf(r, payable, asOf) }, 'PDF'));
    const rows = list.flatMap((r) => [
      [h('span', {}, link(`#ledger/${r.id}`, r.name, 'grp'), r.advance ? h('span', { class: 'muted small' }, ` (advance ${formatMoney(r.advance)})`) : ''), '', '', '', h('strong', {}, amt(r.total)), ...r.buckets.map(amt), share(r)],
      ...(detailed() ? r.bills.map((b) => [b.voucherId ? link(`#voucher/${b.voucherId}`, b.ref, 'lv1') : h('span', { class: 'lv1' }, b.ref), b.date ? showDate(b.date) : '', b.due ? showDate(b.due) : '', b.overdue || '', amt(b.pending),
        ...[0, 1, 2, 3].map((i) => (i === b.bucket ? amt(b.pending) : '')), '']) : []),
    ]);
    const totals = [0, 1, 2, 3].map((i) => list.reduce((t, r) => t + r.buckets[i], 0));
    return [
      h('div', { class: 'row filters' }, h('div', { class: 'tabs modes' }, toggle('out', '', 'Receivables (Sundry Debtors)'), toggle('out', 'payable', 'Payables (Sundry Creditors)')),
        csvButton(payable ? 'payables-ageing' : 'receivables-ageing', [['Party', 'Bill', 'Bill date', 'Due on', 'Overdue days', 'Pending', 'Bucket'], ...list.flatMap((r) => r.bills.map((b) => [r.name, b.ref, b.date, b.due, b.overdue ?? '', b.pending / 100, AGE_LABELS[b.bucket]]))])),
      table([col('Party / Bill'), col('Bill date'), col('Due on'), num('Overdue days'), num('Pending'), ...AGE_LABELS.map(num), col('Reminder')], rows,
        { empty: 'Koi outstanding nahi.', foot: [['Grand Total', '', '', '', formatMoney(add(list, 'total')), ...totals.map((n) => formatMoney(n)), '']] }),
      h('p', { class: 'muted small' }, `As on ${showDate(asOf)}. Alt+F1 (Detailed): har party ke bill; bill par Enter se voucher. Bina bill wali rakam sabse purane bill se ghatai jaati hai. WhatsApp / PDF reminder taiyar karta hai, bhejna aapko hai.`),
    ];
  }

  /* ── GST returns ───────────────────────────────────────── */

  const homeState = () => (state.profile.gstin || '').slice(0, 2) || STATES.find(([n]) => n === info().state)?.[1] || '';
  const taxKeys = ['taxable', 'igst', 'cgst', 'sgst', 'cess'];
  const taxHeads = ['Taxable', 'IGST', 'CGST', 'SGST', 'Cess'];
  const taxCells = (r) => taxKeys.map((k) => amt(r[k]) || '0.00');
  const taxCsv = (r, sign = 1) => taxKeys.map((k) => (sign * r[k]) / 100);
  const pos = (code) => (code ? `${code}-${stateName(code)}` : '');
  const jsonButton = (name, make) => h('button', { class: 'btn small', onclick: () => download(name, JSON.stringify(make(), null, 2), 'application/json') }, 'JSON');
  const sumTax = (docs) => docs.reduce((t, d) => { for (const k of taxKeys) t[k] += d[k]; return t; }, { taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0 });

  function docTable(name, docs, empty) {
    return [
      h('div', { class: 'row filters' }, csvButton(name, [['Date', 'Voucher no.', 'Party', 'GSTIN', 'Place of supply', ...taxHeads, 'Invoice value'], ...docs.map((d) => [d.date, d.number, d.party, d.gstin, pos(d.pos), ...taxCsv(d), d.total / 100])])),
      table([col('Tarikh'), col('Voucher'), col('Party'), col('GSTIN'), col('Place of supply'), ...taxHeads.map(num), num('Value')],
        docs.map((d) => [showDate(d.date), link(`#voucher/${d.id}`, `${d.type} #${d.number}`), d.party, d.gstin, pos(d.pos), ...taxCells(d), amt(d.total)]),
        { empty, foot: docs.length ? [['Total', '', '', '', '', ...taxCells(sumTax(docs)), formatMoney(add(docs, 'total'))]] : null }),
    ];
  }

  function gst(p) {
    const docs = gstDocs(state.vouchers, p, state.masters, homeState());
    const tab = state.filters.gst || '';
    const fp = (p.to || today()).slice(0, 7).split('-').reverse().join('');
    const gstin = state.profile.gstin || '';
    const tabs = h('div', { class: 'tabs modes' }, toggle('gst', '', 'GSTR-1'), toggle('gst', 'gstr2', 'GSTR-2 / Purchase Register'), toggle('gst', 'gstr3b', 'GSTR-3B'));
    const note = h('p', { class: 'muted small' }, 'Item invoice aur accounting invoice se bana hai. Ye GST portal par filing nahi karta; bharne se pehle CA se milaayein. Voucher par Enter: asli voucher khulta hai.');
    if (tab === 'gstr2') {
      const g = gstr2(docs);
      const flat = (d) => ({ name: d.party, inum: d.number, idt: d.date, type: d.type, pos: d.pos, rchrg: d.reverse ? 'Y' : 'N', itc: d.noItc ? 'N' : 'Y', ...Object.fromEntries(taxKeys.map((k) => [k, (d.sign * d[k]) / 100])), val: (d.sign * d.total) / 100 });
      return [tabs,
        h('div', { class: 'row filters' }, jsonButton(`gstr2-${fp}.json`, () => ({ gstin, fp, note: 'Purchase register working; GSTR-2 is not filed on the portal.', b2b: g.registered.map((d) => ({ ctin: d.gstin, ...flat(d) })), b2bur: g.unregistered.map(flat), itc: Object.fromEntries(taxKeys.slice(1).map((k) => [k, g.itc[k] / 100])) }))),
        h('h3', {}, `B2B — registered suppliers (${g.registered.length})`), docTable('gstr2-b2b', g.registered, 'Koi purchase nahi.'),
        h('h3', {}, `B2BUR — unregistered suppliers (${g.unregistered.length})`), docTable('gstr2-b2bur', g.unregistered, 'Koi purchase nahi.'),
        h('h3', {}, 'Summary'),
        table([col(''), ...taxHeads.map(num)], [['Net purchases (returns ghata kar)', ...taxCells(g.totals)], ['Input tax credit (ITC) milega', '', ...taxCells(g.itc).slice(1)]]), note];
    }
    if (tab === 'gstr3b') {
      const b = gstr3b(docs);
      const rows = [['3.1(a) Outward taxable supplies', b.taxable], ['3.1(c) Nil rated / exempt', b.nil], ['3.1(d) Inward supplies — reverse charge', b.rcm], ['4(A) ITC available — all other', b.itc], ['4(A) ITC available — reverse charge', b.itcRcm], ['4(D) Ineligible ITC', b.ineligible], ['6.1 Tax payable (output + RCM − ITC)', { taxable: 0, ...b.payable }]];
      return [tabs,
        h('div', { class: 'row filters' }, csvButton(`gstr3b-${fp}`, [['Section', ...taxHeads], ...rows.map(([label, t]) => [label, ...taxCsv(t)])]), jsonButton(`gstr3b-${fp}.json`, () => gstr3bJson(b, gstin, fp))),
        table([col('Section'), ...taxHeads.map(num)], rows.map(([label, t], i) => [label, ...(i > 2 ? ['', ...taxCells(t).slice(1)] : taxCells(t))])),
        h('p', { class: 'result' }, `${b.netPayable < 0 ? 'Input credit bacha (carry forward)' : 'GST dena hai'}: ${rupees(Math.abs(b.netPayable))}${b.payable.cess ? ` · Cess ${rupees(b.payable.cess)}` : ''}`),
        h('h3', {}, '3.2 Inter-state supplies to unregistered persons'),
        table([col('Place of supply'), num('Taxable'), num('IGST')], b.unregistered.map((r) => [pos(r.pos), amt(r.taxable), amt(r.igst)]), { empty: 'Koi nahi.' }), note];
    }
    const g = gstr1(docs);
    const sections = [['B2B — registered parties', g.b2b.length, g.totals.b2b], ['B2C (Large) — inter-state, ₹1 lakh se upar', g.b2cl.length, g.totals.b2cl], ['B2C (Small)', g.b2cs.length, g.totals.b2cs], ['CDNR — credit notes (registered)', g.cdnr.length, g.totals.cdnr]];
    return [tabs,
      h('div', { class: 'row filters' }, jsonButton(`gstr1-${fp}.json`, () => gstr1Json(g, gstin, fp)), csvButton(`gstr1-summary-${fp}`, [['Section', 'Count', ...taxHeads], ...sections.map(([label, count, t]) => [label, count, ...taxCsv(t)])])),
      table([col('Section'), num('Vouchers / rows'), ...taxHeads.map(num)], sections.map(([label, count, t]) => [label, count, ...taxCells(t)])),
      h('h3', {}, 'B2B invoices'), docTable('gstr1-b2b', g.b2b, 'Koi B2B invoice nahi.'),
      g.b2cl.length ? [h('h3', {}, 'B2C (Large) invoices'), docTable('gstr1-b2cl', g.b2cl, '')] : null,
      h('h3', {}, 'B2C (Small) — place of supply aur rate ke hisaab se'),
      h('div', { class: 'row filters' }, csvButton('gstr1-b2cs', [['Type', 'Place of supply', 'Rate %', ...taxHeads], ...g.b2cs.map((r) => [r.interstate ? 'Inter-state' : 'Intra-state', pos(r.pos), r.rate, ...taxCsv(r)])])),
      table([col('Type'), col('Place of supply'), num('Rate %'), ...taxHeads.map(num)], g.b2cs.map((r) => [r.interstate ? 'Inter-state' : 'Intra-state', pos(r.pos), r.rate, ...taxCells(r)]), { empty: 'Koi B2C sale nahi.' }),
      h('h3', {}, 'CDNR — credit notes to registered parties'), docTable('gstr1-cdnr', g.cdnr, 'Koi credit note nahi.'),
      h('h3', {}, 'HSN summary'),
      h('div', { class: 'row filters' }, csvButton('gstr1-hsn', [['HSN', 'UQC', 'Qty', 'Rate %', ...taxHeads], ...g.hsn.map((r) => [r.hsn, r.unit, r.qty, r.rate, ...taxCsv(r)])])),
      table([col('HSN / SAC'), col('UQC'), num('Qty'), num('Rate %'), ...taxHeads.map(num)], g.hsn.map((r) => [r.hsn || '—', r.unit, r.qty || '', r.rate, ...taxCells(r)]), { empty: 'Koi sale nahi.' }),
      note];
  }

  /* ── A4 PDFs ───────────────────────────────────────────── */

  const picture = (src) => new Promise((done) => {
    if (!src) return done(null);
    const image = new Image();
    image.onload = () => done(image);
    image.onerror = () => done(null);
    image.src = src;
  });
  function qrOf(data, level = 'M') {
    try {
      const qr = qrcode(0, level);
      qr.addData(data);
      qr.make();
      return qr.createDataURL(4, 8);
    } catch {
      return null; // longer than a QR can hold
    }
  }
  const upiQr = (amount) => (setup().upi ? qrOf(`upi://pay?pa=${encodeURIComponent(setup().upi)}&pn=${encodeURIComponent(state.company)}${amount > 0 ? `&am=${(amount / 100).toFixed(2)}` : ''}&cu=INR`) : null);
  const stateLine = (gstin, name) => {
    const code = (gstin || '').slice(0, 2) || STATES.find(([n]) => n === name)?.[1] || '';
    const label = name || stateName(code);
    return label ? `State: ${label}${code ? `, Code: ${code}` : ''}` : '';
  };
  const companyBox = (logo) => ({ w: 3, image: logo, imageSize: 120, lines: [{ text: state.company, bold: true, size: 27 }, state.profile.address, state.profile.phone && `Phone: ${state.profile.phone}`,
    state.profile.gstin && { text: `GSTIN/UIN: ${state.profile.gstin}`, bold: true }, stateLine(state.profile.gstin, info().state), info().pan && `PAN: ${info().pan}`] });
  const partyBox = (title, ledgerId, fallback = {}) => {
    const l = state.ledgers.find((x) => x.id === ledgerId) ?? {};
    const x = masters.extra('ledgerx', ledgerId);
    const gstin = fallback.gstin ?? l.gstin;
    return { w: 3, lines: [{ text: title, size: 18 }, { text: fallback.name ?? l.name ?? '', bold: true, size: 24 }, fallback.address || l.address, x.phone && `Phone: ${x.phone}`, gstin && { text: `GSTIN/UIN: ${gstin}`, bold: true }, stateLine(gstin, x.state)] };
  };
  const right = (value, bold) => ({ text: value, align: 'right', bold });
  /** Bank details, the UPI QR and the terms, side by side. */
  async function payBox(amount) {
    const s = setup();
    const qr = await picture(upiQr(amount));
    if (!s.bank && !qr && !s.terms) return null;
    return { columns: [
      { w: 3, image: qr, imageSize: 170, lines: [{ text: "Company's Bank Details", bold: true, size: 19 }, ...(s.bank || '').split('\n'), s.upi && `UPI ID: ${s.upi}`, qr && { text: 'Scan to pay (UPI)', size: 17 }] },
      { w: 2, lines: [{ text: 'Terms & Conditions', bold: true, size: 19 }, ...(s.terms || '').split('\n').map((t) => t && { text: t, size: 18 })] },
    ] };
  }
  const signBlock = async (left = []) => ({ sign: { left, right: [`for ${state.company}`, 'Authorised Signatory'], image: await picture(setup().sign) } });
  const fileName = (...parts) => `${parts.join('-').replace(/[^\w-]+/g, '_')}.pdf`;
  const save = (name, blocks, format='') => sharePdf(name, jpegPdf(drawSheet(blocks, { format, footer: state.company } ), format), toast);

  /** GST Tax Invoice (item invoice or accounting invoice) on A4. */
  async function invoiceBlocks(v) {
    const inv = v.invoice ?? v.meta.acct;
    const item = Boolean(v.invoice);
    const kind = INVOICE_KINDS[inv.kind];
    const title = inv.composition ? 'BILL OF SUPPLY' : { sales: 'TAX INVOICE', purchase: 'PURCHASE INVOICE', credit_note: 'CREDIT NOTE', debit_note: 'DEBIT NOTE' }[inv.kind];
    const x = masters.extra('ledgerx', inv.party.id);
    const gstin = inv.party.gstin || '';
    const place = gstin.slice(0, 2) || STATES.find(([n]) => n === x.state)?.[1] || homeState();
    const lines = inv.lines.map((l, i) => (item
      ? [i + 1, l.name, l.hsn || '', `${l.billed ?? l.qty} ${l.unit}`, formatMoney(l.rate), l.disc ? `${l.disc}%` : '', `${l.gst}%`, formatMoney(l.taxable - (l.addl || 0))]
      : [i + 1, state.ledgers.find((a) => a.id === l.ledgerId)?.name ?? '', '', '', '', '', `${l.gst}%`, formatMoney(l.amount)]));
    const foot = (label, value, bold) => ['', right(label, bold), '', '', '', '', '', right(typeof value === 'number' ? formatMoney(value) : value, bold)];
    const extras = (taxed) => (inv.extras ?? []).filter((e) => Boolean(e.taxed) === taxed).map((e) => foot(e.name, e.amount));
    const totals = [
      ...extras(true), !item && inv.discount ? foot('Less: Discount', `(-)${formatMoney(inv.discount)}`) : null, foot('Taxable Value', inv.taxable),
      ...[['CGST', inv.cgst], ['SGST', inv.sgst], ['IGST', inv.igst], ['Cess', inv.cess]].filter(([, n]) => n).map(([label, n]) => foot(inv.reverse ? `${label} (reverse charge)` : label, n)),
      ...extras(false), inv.roundOff ? foot('Round Off', inv.roundOff < 0 ? `(-)${formatMoney(-inv.roundOff)}` : formatMoney(inv.roundOff)) : null, foot('Total', `₹ ${formatMoney(inv.total)}`, true),
    ].filter(Boolean);
    const hsn = new Map();
    for (const l of inv.lines) {
      const key = `${l.hsn ?? ''}|${l.gst}`;
      const row = hsn.get(key) ?? { hsn: l.hsn || '—', gst: l.gst, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
      for (const k of ['taxable', 'cgst', 'sgst', 'igst']) row[k] += l[k] || 0;
      hsn.set(key, row);
    }
    const tax = inv.cgst + inv.sgst + inv.igst;
    const m = (n) => right(n ? formatMoney(n) : '');
    const [logo, signedQr] = await Promise.all([picture(setup().logo), picture(v.meta?.signedQr ? qrOf(v.meta.signedQr, 'L') : null)]);
    return [
      { title, sub: inv.kind === 'sales' && !inv.composition ? '(Original for Recipient)' : '' },
      { columns: [companyBox(logo), { w: 2, image: signedQr, imageSize: 150, lines: [`Invoice No.: ${numberOf(v)}`, `Dated: ${showDate(v.date)}`, (inv.ref || v.meta?.reference) && `Ref. No.: ${inv.ref || v.meta.reference}`, `Place of Supply: ${place}${stateName(place) ? `-${stateName(place)}` : ''}`,
        `Reverse Charge: ${inv.reverse ? 'Yes' : 'No'}`, v.meta?.ackNo && `Ack: ${v.meta.ackNo}`, v.meta?.ewayValid && `Valid: ${v.meta.ewayValid}`, v.meta?.ewayNo && `e-Way Bill: ${v.meta.ewayNo}`, v.meta?.vehicle && `Vehicle: ${v.meta.vehicle}`, v.meta?.irn && { text: `IRN: ${String(v.meta.irn).match(/[\s\S]{1,28}/g).join(" ")}`, size: 15 }] }] },
      { columns: [partyBox(kind.tax === 'Output' ? 'Buyer (Bill to)' : 'Supplier (Bill from)', inv.party.id, { name: inv.party.name, address: inv.party.address, gstin })] },
      { table: { cols: [{ label: 'Sl', w: 0.6, align: 'center' }, { label: 'Description of Goods / Services', w: 5 }, { label: 'HSN/SAC', w: 1.5, align: 'center' }, { label: 'Quantity', w: 1.7, align: 'right' }, { label: 'Rate', w: 1.6, align: 'right' }, { label: 'Disc.', w: 0.9, align: 'right' }, { label: 'GST', w: 0.9, align: 'right' }, { label: 'Amount', w: 2, align: 'right' }], rows: lines, foot: totals } },
      { lines: [{ text: 'Amount Chargeable (in words):', size: 18 }, { text: amountInWords(inv.total), bold: true }] },
      { gap: 8 },
      { table: { size: 18, cols: [{ label: 'HSN/SAC', w: 1.6 }, { label: 'Taxable Value', w: 2, align: 'right' }, { label: 'GST Rate', w: 1.2, align: 'right' }, { label: 'CGST', w: 1.6, align: 'right' }, { label: 'SGST/UTGST', w: 1.6, align: 'right' }, { label: 'IGST', w: 1.6, align: 'right' }, { label: 'Total Tax', w: 1.8, align: 'right' }],
        rows: [...hsn.values()].map((r) => [r.hsn, m(r.taxable), right(`${r.gst}%`), m(r.cgst), m(r.sgst), m(r.igst), m(r.cgst + r.sgst + r.igst)]), foot: [['Total', m(inv.taxable), '', m(inv.cgst), m(inv.sgst), m(inv.igst), m(tax)]] } },
      { lines: [{ text: `Tax Amount (in words): ${amountInWords(tax)}`, size: 18 }, inv.reverse && { text: 'Reverse charge: tax is payable by the recipient and is not included in the total.', size: 18 },
        inv.composition && { text: 'Composition taxable person, not eligible to collect tax on supplies.', size: 18 }, v.narration && { text: `Narration: ${v.narration}`, size: 18 }] },
      { gap: 8 },
      await payBox(kind.partyDr ? inv.total : 0),
      await signBlock(["Customer's Seal and Signature"]),
    ];
  }

  /** Payment / Receipt / Contra / Journal voucher, or a stock voucher, on A4. */
  async function voucherBlocks(v) {
    const name = (id) => state.ledgers.find((l) => l.id === id)?.name ?? '?';
    const total = v.entries.reduce((t, e) => t + Math.max(e.amount, 0), 0);
    const billsOf = (id) => (v.meta?.bills ?? []).filter((b) => b.ledgerId === id).map((b) => `   ${b.type || 'Ref'}: ${b.ref || 'On Account'}  ${formatMoney(Math.abs(b.amount))} ${b.amount > 0 ? 'Dr' : 'Cr'}`);
    const cash = v.entries.map((e) => state.ledgers.find((l) => l.id === e.ledgerId)).find((l) => CASH_GROUPS.includes(l?.group));
    const body = v.doc
      ? { table: { cols: [{ label: 'Item', w: 5 }, { label: 'Godown / Batch', w: 2.5 }, { label: 'In / Out', w: 1.2, align: 'center' }, { label: 'Quantity', w: 1.6, align: 'right' }, { label: 'Rate', w: 1.6, align: 'right' }],
        rows: v.doc.lines.map((l) => [l.name, [l.godown, l.batch].filter(Boolean).join(' / '), l.dir ? (l.dir === 'in' ? 'In' : 'Out') : '', String(l.qty), l.rate ? formatMoney(l.rate) : '']) } }
      : { table: { cols: [{ label: 'Particulars', w: 6 }, { label: 'Debit', w: 2, align: 'right' }, { label: 'Credit', w: 2, align: 'right' }],
        rows: v.entries.map((e) => [[`${e.amount > 0 ? 'Dr' : 'Cr'}   ${name(e.ledgerId)}`, ...billsOf(e.ledgerId)].join('\n'), e.amount > 0 ? formatMoney(e.amount) : '', e.amount < 0 ? formatMoney(-e.amount) : '']),
        foot: [['Total', right(formatMoney(total)), right(formatMoney(total))]] } };
    return [
      { title: `${typeLabel(v).toUpperCase()}${v.doc ? '' : ' VOUCHER'}` },
      { columns: [companyBox(await picture(setup().logo)), { w: 2, lines: [`Voucher No.: ${numberOf(v)}`, `Dated: ${showDate(v.date)}`, v.meta?.reference && `Ref. No.: ${v.meta.reference}${v.meta.refDate ? ` dt. ${showDate(v.meta.refDate)}` : ''}`,
        cash && ['Payment', 'Receipt'].includes(v.type) && `Through: ${cash.name}`, v.meta?.chequeNo && `Cheque / Instrument No.: ${v.meta.chequeNo}`, v.meta?.bankDate && `Bank date: ${showDate(v.meta.bankDate)}`] }] },
      { gap: 10 },
      body,
      { gap: 8 },
      { lines: [!v.doc && { text: 'Amount (in words):', size: 18 }, !v.doc && { text: amountInWords(total), bold: true }, v.narration && `Narration: ${v.narration}`] },
      await signBlock([v.type === 'Receipt' ? 'Received with thanks' : v.type === 'Payment' ? "Receiver's Signature" : 'Prepared by / Checked by']),
    ];
  }

  async function voucherPdf(v) {
    const blocks = v.invoice || v.meta?.acct ? await invoiceBlocks(v) : await voucherBlocks(v);
    const format = v.invoice || v.meta?.acct ? paper(state) : '';
    if (format.startsWith('Thermal')) {
      const receipt = blocks.filter(Boolean).flatMap(b => {
        if (b.columns) return b.columns.flatMap(c => [
          {columns:[{lines:c.lines}]}, ...(c.image ? [{columns:[{lines:[],image:c.image,imageSize:330}]}] : [])]);
        if (!b.table) return [b];
        const {cols,rows,foot=[]}=b.table;
        return [...rows,...foot].map(row=>({lines:row.map((value,i)=>value && `${cols[i].label}: ${value.text ?? value}`).filter(Boolean),gap:4}));
      });
      return save(fileName(typeLabel(v), numberOf(v)), receipt, format);
    }
    return save(fileName(typeLabel(v), numberOf(v)), blocks, format);
  }

  /** A ledger for a period: opening, each voucher with the running balance, closing. */
  function statement(id, { from = '', to = '' } = {}) {
    const f = balances(state.ledgers, state.vouchers, { from, to }).get(id);
    let running = f.opening;
    const rows = [];
    for (const v of state.vouchers) {
      if ((from && v.date < from) || (to && v.date > to)) continue;
      for (const e of v.entries.filter((x) => x.ledgerId === id)) {
        running += e.amount;
        const against = v.entries.filter((x) => Math.sign(x.amount) !== Math.sign(e.amount)).map((x) => state.ledgers.find((l) => l.id === x.ledgerId)?.name ?? '?');
        rows.push({ voucher: v, against: against.join(', '), amount: e.amount, balance: running });
      }
    }
    return { ...f, rows };
  }

  async function ledgerPdf(id) {
    const ledger = state.ledgers.find((l) => l.id === id);
    if (!ledger) return;
    const { from, to } = state.filters;
    const s = statement(id, { from, to });
    const start = from || s.rows[0]?.voucher.date || today();
    const end = to || today();
    const party = ['Sundry Debtors', 'Sundry Creditors'].includes(ledger.group);
    const [logo, pay] = await Promise.all([picture(setup().logo), party ? payBox(Math.max(s.closing, 0)) : null]);
    return save(fileName('Ledger', ledger.name, end), [
      { title: 'LEDGER STATEMENT', sub: `${showDate(start)} to ${showDate(end)}` },
      { columns: [companyBox(logo), partyBox('Ledger Account', id)] },
      { gap: 10 },
      { table: { size: 18, cols: [{ label: 'Date', w: 1.5 }, { label: 'Particulars', w: 4 }, { label: 'Vch Type', w: 1.7 }, { label: 'Vch No.', w: 1.3 }, { label: 'Debit', w: 1.9, align: 'right' }, { label: 'Credit', w: 1.9, align: 'right' }, { label: 'Balance', w: 2.3, align: 'right' }],
        rows: [['', { text: 'Opening Balance', bold: true }, '', '', s.opening > 0 ? formatMoney(s.opening) : '', s.opening < 0 ? formatMoney(-s.opening) : '', drcr(s.opening) || '0.00'],
          ...s.rows.map((r) => [showDate(r.voucher.date), `${r.amount > 0 ? 'To' : 'By'} ${r.against}`, typeLabel(r.voucher), numberOf(r.voucher), r.amount > 0 ? formatMoney(r.amount) : '', r.amount < 0 ? formatMoney(-r.amount) : '', drcr(r.balance) || '0.00'])],
        foot: [['', 'Total (period)', '', '', right(formatMoney(s.debit)), right(formatMoney(s.credit)), ''], ['', 'Closing Balance', '', '', '', '', right(drcr(s.closing) || '0.00')]] } },
      { gap: 8 },
      { lines: [{ text: `Closing balance (in words): ${amountInWords(s.closing)} ${s.closing > 0 ? 'Debit' : s.closing < 0 ? 'Credit' : ''}`, size: 19 }] },
      { gap: 8 },
      pay,
      await signBlock(['Please confirm the balance within 7 days.']),
    ]);
  }

  /** Bill-wise reminder (debtor) or outstanding statement (creditor). */
  async function reminderPdf(r, payable, asOf) {
    const [logo, pay] = await Promise.all([picture(setup().logo), payable ? null : payBox(Math.max(r.total, 0))]);
    return save(fileName(payable ? 'Payable' : 'Reminder', r.name, asOf), [
      { title: payable ? 'STATEMENT OF OUTSTANDING (PAYABLE)' : 'PAYMENT REMINDER', sub: `Bill-wise outstanding as on ${showDate(asOf)}` },
      { columns: [companyBox(logo), partyBox('To', r.id)] },
      { gap: 10 },
      { lines: [payable ? 'As per our books, the following bills are payable to you:' : 'As per our books, the following bills are outstanding against you. We request you to arrange the payment at the earliest.'] },
      { gap: 6 },
      { table: { size: 19, cols: [{ label: 'Bill / Ref. No.', w: 3.2 }, { label: 'Bill date', w: 1.6 }, { label: 'Due on', w: 1.6 }, { label: 'Overdue days', w: 1.5, align: 'right' }, { label: 'Ageing', w: 1.7, align: 'center' }, { label: 'Pending', w: 2.2, align: 'right' }],
        rows: r.bills.map((b) => [b.ref, b.date ? showDate(b.date) : '', b.due ? showDate(b.due) : '', b.overdue ? String(b.overdue) : '', AGE_LABELS[b.bucket], formatMoney(b.pending)]),
        foot: [...(r.advance ? [['Less: advance / on account', '', '', '', '', right(`(-)${formatMoney(r.advance)}`)]] : []), ['Total outstanding', '', '', '', '', right(`₹ ${formatMoney(Math.abs(r.total))}`)]] } },
      { gap: 8 },
      { table: { size: 19, cols: AGE_LABELS.map((label) => ({ label, align: 'right' })), rows: [r.buckets.map((n) => formatMoney(n))] } },
      { gap: 8 },
      { lines: [{ text: `Amount (in words): ${amountInWords(r.total)}`, bold: true, size: 19 }, !payable && { text: 'If the payment has already been made, please ignore this reminder.', size: 18 }] },
      { gap: 8 },
      pay,
      await signBlock([]),
    ]);
  }

  return {
    reports: { bs: balanceSheet, pl: profitLoss, trial: trialBalance, stock: stockReport, gst, outstanding },
    viewGroup, viewStockItem, statement, voucherPdf, ledgerPdf,
    godown: byLocation('godown-summary', 'Godown', (m) => m.godown || 'Main Location', false),
    batch: byLocation('batch-summary', 'Batch', (m) => m.batch || null, true),
    manufacturing,
  };
}
