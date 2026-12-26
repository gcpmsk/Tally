/** Job work, comparative, GSTR-9, composition, POS register and group company reports. */
import { formatDrCr, numberOf } from './books.js';
import { cmp08, compare, consolidate, gstr9, jobWork, yearBack } from './more-logic.js';

export function addedReports({ state, h, showDate, today, fyStart, toast, render, grid, inRange }) {
  const second = { from: '', to: '' };
  const picked = new Set();
  let group = null;
  const money = (p) => ({ p });
  const nameOf = (list, id) => list.find((x) => x.id === id)?.name ?? '—';
  const dates = (p) => ({ from: p.from || fyStart(), to: p.to || today() });
  const dateInput = (label, key, value) => h('label', { class: 'field inline' }, h('span', {}, label),
    h('input', { type: 'date', value, onchange: (e) => { second[key] = e.target.value; render(); } }));

  function comparative(p) {
    const a = dates(p);
    const b = { from: second.from || yearBack(a.from), to: second.to || yearBack(a.to) };
    const rows = compare(state.ledgers, state.vouchers, a, b);
    return h('div', {}, h('div', { class: 'filters' }, dateInput('Tulna: se', 'from', b.from), dateInput('tak', 'to', b.to)),
      grid('comparative', ['Group', 'Ledger', `${showDate(a.from)} – ${showDate(a.to)}`, `${showDate(b.from)} – ${showDate(b.to)}`, 'Farak', '%'],
        rows.map((r) => [r.group, r.name, formatDrCr(r.a), formatDrCr(r.b), formatDrCr(r.a - r.b), r.b ? `${Math.round(((r.a - r.b) * 1000) / Math.abs(r.b)) / 10}%` : ''])));
  }

  const jobs = (p) => grid('job-work', ['Party', 'Order no.', 'Item', 'In Order', 'Out Order', 'Material In', 'Material Out', 'Party ke paas (Out − In)'],
    jobWork(state.vouchers.filter((v) => inRange(v, p))).map((r) => [nameOf(state.ledgers, r.partyId), r.ref, nameOf(state.items, r.itemId),
      r.orderIn, r.orderOut, r.received, r.sent, Math.round((r.sent - r.received) * 1000) / 1000]));

  function annual(p) {
    const { rows, payable } = gstr9(state.vouchers, dates(p));
    const cells = (name, r) => [name, money(r.taxable), money(r.cgst), money(r.sgst), money(r.igst), money(r.cess)];
    return h('div', {}, h('p', { class: 'muted small' }, 'GSTR-9 ka working sheet (item invoices se). Portal file nahi hai; CA se milaayein.'),
      grid('gstr9', ['Table', 'Taxable', 'CGST', 'SGST', 'IGST', 'Cess'], rows.map((r) => cells(r.name, r)), cells('Tax payable (ITC ke baad)', payable)));
  }

  function composition(p) {
    const rate = state.masters.find((m) => m.kind === 'gstsetup')?.data.composition || 0;
    if (!rate) return h('p', {}, 'Company Settings me composition rate chunein.');
    const r = cmp08(state.vouchers, rate, dates(p));
    return grid('cmp08', ['Vivran', 'Amount'], [['Turnover', money(r.turnover)], [`CGST (${rate / 2}%)`, money(r.cgst)], [`SGST (${rate / 2}%)`, money(r.sgst)], ['Reverse charge tax', money(r.rcm)]], ['Dena hai', money(r.payable)]);
  }

  const posRegister = (p) => {
    const list = state.vouchers.filter((v) => v.invoice?.pos && inRange(v, p));
    return h('div', {},
      grid('pos-modes', ['Payment', 'Amount'], ['Cash', 'Card', 'UPI'].map((m) => [m, money(list.flatMap((v) => v.invoice.payments ?? [{ mode: v.invoice.pos, amount: v.invoice.total }]).filter((x) => x.mode === m).reduce((t, x) => t + x.amount, 0))])),
      grid('pos-register', ['Tarikh', 'Bill', 'Payment', 'Amount'], list.map((v) => [showDate(v.date), h('a', { href: `#voucher/${v.id}` }, `#${numberOf(v)}`), (v.invoice.payments ?? [{ mode: v.invoice.pos }]).map((x) => x.mode).join(' + '), money(v.invoice.total)])));
  };

  async function load(ids) {
    const books = [];
    for (const id of ids) {
      const res = await fetch('/api/books', { headers: { 'x-company': id } });
      if (!res.ok) throw new Error('Company ka data nahi mila.');
      books.push(await res.json());
    }
    return books;
  }

  function groupCompany(p) {
    const all = state.companies ?? [];
    const button = h('button', { class: 'btn primary', onclick: () => {
      if (picked.size < 2) return toast('Kam se kam 2 company chunein.', 'bad');
      load([...picked]).then((books) => { group = books; render(); }, (e) => toast(e.message, 'bad'));
    } }, 'Group report banayein');
    const all2 = group ? consolidate(group, p.to || today(), today()) : [];
    const rows = all2.filter((r) => !r.inter);
    const inter = all2.filter((r) => r.inter);
    const cells = (r) => [r.group, r.name, ...r.amounts.map(formatDrCr), formatDrCr(r.amounts.reduce((t, a) => t + a, 0))];
    return h('div', {},
      all.map((c) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: picked.has(c.id), onchange: (e) => { if (e.target.checked) picked.add(c.id); else picked.delete(c.id); group = null; } }), c.name)),
      button,
      h('p', { class: 'muted small' }, 'Ek jaise naam + group wale ledger jud jaate hain. Jis ledger ka naam dusri company jaisa hai, wo inter-company maan kar alag dikhta hai. Aapas ki sales / purchase khud ghataayein.'),
      group && grid('group-company', ['Group', 'Ledger', ...group.map((b) => b.company), 'Total'],
        rows.map(cells)),
      inter.length > 0 && [h('h3', {}, 'Inter-company balance (upar shamil nahi)'), grid('inter-company', ['Group', 'Ledger', ...group.map((b) => b.company), 'Farak (0 hona chahiye)'], inter.map(cells))]);
  }

  return [['Comparative, Job Work, Group', [
    ['comparative', 'Comparative (do period)', comparative], ['jobwork', 'Job Work Report', jobs], ['groupco', 'Group Company', groupCompany],
    ['posregister', 'POS Register', posRegister], ['gstr9', 'GSTR-9 working', annual], ['cmp08', 'Composition (CMP-08) working', composition],
  ]]];
}
