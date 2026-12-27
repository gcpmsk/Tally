/** POS billing, GSTR-2B matching, payroll statutory, FIFO and locked backup screens. */
import { computeInvoice, toPaise } from './books.js';
import { fifoStock, gratuity, lockBackup, match2b, pfEcr, salaryTax, unlockBackup } from './extras-logic.js';
import { freshIds, upload } from './importer.js';

export function extraViews(ui, masters) {
  const { state, h, field, table, col, num, rupees, showDate, today, toast, api, run, loadBooks, render, download } = ui;

  let cart = [];
  let mode = 'Cash';
  const bankIds = ['', ''];
  const second = { mode: '', amount: '' };
  let receipt = null;
  let matched = null;
  let month = '';

  const button = (label, onclick, cls = 'btn') => h('button', { type: 'button', class: cls, onclick }, label);
  const filePick = (label, onFile) => h('label', { class: 'field' }, h('span', {}, label),
    h('input', { type: 'file', accept: '.json', onchange: (e) => { const file = e.target.files[0]; if (file) run(e.target, () => onFile(file)); e.target.value = ''; } }));

  /* ── POS ── */
  function addToCart(code) {
    const q = code.trim().toLowerCase();
    if (!q) return;
    const item = state.items.find((i) => i.barcode?.toLowerCase() === q) ?? state.items.find((i) => i.name.toLowerCase() === q);
    if (!item) return toast('Item nahi mila.', 'bad');
    const line = cart.find((l) => l.itemId === item.id);
    if (line) line.qty += 1;
    else {
      const composition = state.masters.find((m) => m.kind === 'gstsetup')?.data.composition;
      cart.push({ itemId: item.id, qty: 1, rate: item.salePrice || 0, disc: 0, gst: composition ? 0 : item.gst || 0, cessRate: composition ? 0 : item.cessRate || 0 });
    }
    receipt = null;
    render();
  }

  function pos() {
    const banks = state.ledgers.filter(l => l.group === 'Bank Accounts');
    const account = (method, index) => method === 'Cash' ? state.ledgers.find(l => l.group === 'Cash-in-Hand') : banks.find(l => l.id === bankIds[index]);
    const bankSelect = (method, index) => {
      if (!method || method === 'Cash') return null;
      if (!account(method, index)) bankIds[index] = banks[0]?.id || '';
      return h('label', { class: 'field' }, `${method} bank`, h('select', { value: bankIds[index], onchange: e => { bankIds[index] = e.target.value; } },
        banks.map(l => h('option', { value: l.id }, l.name))));
    };
    const totals = computeInvoice(cart, false);
    const name = (id) => state.items.find((i) => i.id === id)?.name ?? '?';
    const change = h('p', { class: 'result' }, '');
    const save = button('Bill banayein', () => run(save, async () => {
      if (!cart.length) throw new Error('Pehle item jodein.');
      const cash = account(mode, 0);
      if (!cash) throw new Error(mode === 'Cash' ? 'Cash ledger banayein.' : 'Bank ledger banayein.');
      let payments;
      const part = second.mode ? toPaise(second.amount || '0') : 0;
      if (part === null || (second.mode && (part <= 0 || part >= totals.total))) throw new Error('Doosre payment ka amount bill se kam aur sahi daalein.');
      if (part) {
        const other = account(second.mode, 1);
        if (!other) throw new Error(second.mode === 'Cash' ? 'Cash ledger banayein.' : 'Bank ledger banayein.');
        payments = [{ mode, ledgerId: cash.id, amount: totals.total - part }, { mode: second.mode, ledgerId: other.id, amount: part }];
      }
      await api('POST', 'invoices', { payments, kind: 'sales', date: today(), partyId: cash.id, lines: cart, interstate: false, narration: `POS ${mode}`, ref: '', tracking: '', pos: mode });
      receipt = { lines: cart.map((l) => ({ ...l, name: name(l.itemId) })), totals };
      cart = [];
      Object.assign(second, { mode: '', amount: '' });
      await loadBooks();
      toast('Bill save ho gaya.');
      render();
    }), 'btn primary write');
    return [
      h('form', { class: 'row', onsubmit: (e) => { e.preventDefault(); addToCart(new FormData(e.target).get('code')); } },
        h('input', { name: 'code', list: 'pos-items', placeholder: 'Barcode scan karein ya item ka naam, phir Enter', autofocus: true }),
        h('datalist', { id: 'pos-items' }, state.items.map((i) => h('option', { value: i.name }))),
        h('button', { class: 'btn', type: 'submit' }, 'Add')),
      table([col('Item'), num('Qty'), num('Rate'), num('GST %'), num('')], cart.map((l, n) => [name(l.itemId),
        h('input', { class: 'tiny', inputmode: 'decimal', value: l.qty, onchange: (e) => { const q = Number(e.target.value); if (q > 0) l.qty = q; render(); } }),
        rupees(l.rate), `${l.gst}%`, button('×', () => { cart.splice(n, 1); render(); }, 'btn icon')])),
      h('p', { class: 'result' }, `Total: ${rupees(totals.total)}`),
      field('Cash mila', { inputmode: 'decimal', oninput: (e) => { const paid = toPaise(e.target.value || '0'); change.textContent = paid >= totals.total && totals.total ? `Wapas dein: ${rupees(paid - totals.total)}` : ''; } }),
      change,
      h('label', { class: 'field' }, h('span', {}, 'Payment'), h('select', { value: mode, onchange: (e) => { mode = e.target.value; render(); } }, ['Cash', 'Card', 'UPI'].map((m) => h('option', { value: m }, m)))),
      bankSelect(mode, 0),
      h('div', { class: 'row' },
        h('label', { class: 'field' }, h('span', {}, 'Doosra payment (chahein to)'), h('select', { value: second.mode, onchange: (e) => { second.mode = e.target.value; render(); } }, ['', 'Cash', 'Card', 'UPI'].map((m) => h('option', { value: m }, m || '—')))),
      bankSelect(second.mode, 1),
        field('Doosre se kitna', { inputmode: 'decimal', value: second.amount, oninput: (e) => (second.amount = e.target.value) })),
      save,
      receipt && h('article', { class: 'card invoice receipt' }, h('strong', {}, state.company), h('div', { class: 'small' }, showDate(today())),
        table([col('Item'), num('Qty'), num('Amount')], receipt.lines.map((l) => [l.name, l.qty, rupees(Math.round(l.qty * l.rate))]),
          { foot: [['GST', '', rupees(receipt.totals.cgst + receipt.totals.sgst + receipt.totals.cess)], ['TOTAL', '', rupees(receipt.totals.total)]] }),
        button('Receipt print', () => window.print())),
    ];
  }

  /* ── GSTR-2B ── */
  function gstr2b() {
    return [
      h('p', { class: 'muted small' }, 'GST portal se us mahine ki GSTR-2A ya 2B JSON download karke chunein. Purchase bill me supplier ka bill number "Ref" me hona chahiye.'),
      h('label', { class: 'field inline' }, h('span', {}, 'Mahina'), h('input', { type: 'month', value: month || today().slice(0, 7), onchange: (e) => { month = e.target.value; matched = null; render(); } })),
      filePick('GSTR-2A / 2B JSON', async (f) => { const m = month || today().slice(0, 7); matched = match2b(JSON.parse(await f.text()), state.vouchers.filter((v) => v.date.startsWith(m))); render(); }),
      matched && table([col('Status'), col('Supplier'), col('Bill no.'), col('Tarikh'), num('GST books'), num('GST portal')],
        matched.map((r) => [r.status, `${r.name} (${r.gstin})`, r.number, r.date ? showDate(r.date) : '', rupees(r.book), rupees(r.portal)])),
    ];
  }

  /* ── payroll statutory ── */
  function statutory() {
    const staff = masters.of('employee');
    const runs = state.vouchers.filter((v) => v.meta?.payroll);
    const tax = staff.map((e) => ({ e, ...salaryTax(((e.data.basic || 0) + (e.data.hra || 0) + (e.data.other || 0)) * 12) }));
    return [
      h('h3', {}, 'PF ECR file (EPFO upload)'),
      runs.length ? h('div', { class: 'row' }, runs.map((v) => button(v.meta.payroll.month, () => {
        const rows = v.meta.payroll.rows.map((r) => ({ ...r, uan: staff.find((e) => e.name === r.name)?.data.uan }));
        if (rows.some((r) => r.pf > 0 && !r.uan)) return toast('Har PF employee ka UAN Employee master me daalein.', 'bad');
        download(`ecr-${v.meta.payroll.month}.txt`, pfEcr(rows), 'text/plain');
      }))) : h('p', { class: 'muted' }, 'Pehle payroll voucher banayein.'),
      h('h3', {}, 'Salary par income tax (new regime, 2026-27) — andaza'),
      table([col('Employee'), num('Taxable saalana'), num('Tax saalana'), num('TDS har mahine')], tax.map((t) => [t.e.name, rupees(t.taxable), rupees(t.tax), rupees(Math.round(t.tax / 1200) * 100)])),
      h('p', { class: 'muted small' }, 'Payroll voucher me "Salary TDS" chunne par ye TDS katta hai. Old regime aur dusri income shamil nahi.'),
      h('h3', {}, 'Gratuity — andaza'),
      table([col('Employee'), col('Joining'), num('Saal'), num('Gratuity')], staff.map((e) => {
        const g = gratuity(e.data.basic, e.data.joined, today());
        return [e.name, e.data.joined ? showDate(e.data.joined) : 'Employee master me daalein', g.years, rupees(g.amount)];
      })),
    ];
  }

  /* ── FIFO ── */
  function fifo() {
    const rows = fifoStock(state.items, state.vouchers, today());
    return [
      h('p', { class: 'muted small' }, 'Sirf tulna ke liye; Balance Sheet weighted average hi use karti hai.'),
      table([col('Item'), num('Closing qty'), num('FIFO value')], rows.map((r) => [r.item.name, r.qty, rupees(r.value)]),
        { foot: [['Total', '', rupees(rows.reduce((t, r) => t + r.value, 0))]] }),
    ];
  }

  /* ── locked backup ── */
  function vault() {
    const password = h('input', { type: 'password', autocomplete: 'new-password' });
    const need = () => { if (password.value.length < 8) throw new Error('Kam se kam 8 akshar ka password daalein.'); return password.value; };
    const make = button('Locked backup download', () => run(make, async () => {
      const data = { company: state.company, profile: state.profile, ledgers: state.ledgers, items: state.items, masters: state.masters, vouchers: state.allVouchers };
      download(`backup-${today()}.locked.json`, await lockBackup(data, need()), 'application/json');
    }), 'btn primary');
    return [
      h('p', { class: 'muted small' }, 'Password bhool gaye to file wapas nahi khulegi. Ye sirf backup file ko lock karta hai, online data ko nahi.'),
      h('label', { class: 'field' }, h('span', {}, 'Password'), password),
      make,
      state.user.role === 'owner' && filePick('Locked backup restore (khali company me)', async (f) => {
        const done = await upload(api, freshIds(await unlockBackup(await f.text(), password.value)));
        await loadBooks();
        toast(`${done.vouchers} voucher aa gaye.`);
        render();
      }),
    ];
  }

  const LIST = [
    ['pos', 'POS Billing', pos, true], ['gstr2b', 'GSTR-2A / 2B Reconciliation', gstr2b], ['statutory', 'PF ECR, Salary Tax, Gratuity', statutory],
    ['fifo', 'Stock Value (FIFO)', fifo], ['vault', 'Password wala Backup', vault],
  ];

  return {
    reset() { cart = []; Object.assign(second, { mode: '', amount: '' }); receipt = null; matched = null; month = ''; },
    view(key) {
      const list = LIST.filter((l) => !l[3] || state.user.role !== 'viewer');
      const found = list.find(([k]) => k === key);
      if (!found) return [h('h2', {}, 'POS & Extra Tools'), h('div', { class: 'menu' }, list.map(([k, label]) => h('a', { class: 'menu-item', href: `#extra/${k}` }, label)))];
      return [h('a', { href: '#extra' }, '← Extra Tools'), h('h2', {}, found[1]), found[2]()];
    },
  };
}
