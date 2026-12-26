/**
 * Items, GST invoices, stock / GST / outstanding reports and settings.
 * UI helpers come from app.js; all user text goes into the page through h().
 */
import { INVOICE_KINDS, computeInvoice, formatMoney, gstSummary, numberOf, outstanding, priceFor, stateCodeOf, stockSummary, toPaise, DOC_TYPES, VOUCHER_TYPES } from './books.js';
import { language, setLanguage } from './lang.js';
import qrcode from './qrcode.js';
import { drawInvoice, jpegPdf, sharePdf } from './pdf.js';

/** Screens the owner can hide from a user. */
const SCREENS = [['reports/bs', 'Balance Sheet'], ['reports/pl', 'Profit & Loss'], ['reports/trial', 'Trial Balance'], ['reports/stock', 'Stock Summary'], ['reports/gst', 'GST Reports'], ['reports/outstanding', 'Outstandings'],
  ['ledger', 'Ledger ka hisaab'], ['daybook', 'Day Book'], ['payroll', 'Payroll'], ['more', 'Display More Reports'], ['tools', 'Utilities'], ['extra', 'POS & Extra Tools']];

export function businessViews(ui) {
  const { state, h, field, table, col, num, rupees, showDate, today, toast, api, run, loadBooks, render, ledgerDialog } = ui;

  let draft = null;
  let members = null;

  const plain = (paise) => (paise ? (paise / 100).toFixed(2) : '');
  const selectField = (label, attrs, options) => h('label', { class: 'field' }, h('span', {}, label), h('select', attrs, options));
  const option = (value, label) => h('option', { value }, label);
  const printButton = () => h('button', { class: 'btn small', onclick: () => window.print() }, 'Print / PDF');

  /** Opens WhatsApp / email with the bill summary typed in; nothing is sent by the app itself. */
  function shareLinks(v) {
    const inv = v.invoice;
    const info = state.masters.find((m) => m.kind === 'ledgerx' && m.name === inv.party.id)?.data ?? {};
    const label = `${INVOICE_KINDS[inv.kind].label} ${numberOf(v)}`;
    const body = encodeURIComponent(`${state.company}\n${label}, ${showDate(v.date)}\n${inv.party.name}\nTotal: ${rupees(inv.total)}`);
    const digits = String(info.whatsapp || info.phone || '').replace(/\D/g, '').replace(/^0+/, '');
    const phone = digits.length === 10 ? `91${digits}` : digits;
    return [
      h('button', { class: 'btn small', onclick: () => pdfShare(v) }, 'PDF bhejein'),
      h('a', { class: 'btn small', href: `https://wa.me/${phone}?text=${body}`, target: '_blank', rel: 'noopener' }, 'WhatsApp'),
      h('a', { class: 'btn small', href: `mailto:${encodeURIComponent(info.email ?? '')}?subject=${encodeURIComponent(label)}&body=${body}` }, 'Email'),
    ];
  }

  const printSetup = () => state.masters.find((m) => m.kind === 'printsetup')?.data ?? {};

  /** The QR the e-invoice portal signed, as a picture. */
  function signedQr(v) {
    if (!v.meta?.signedQr) return null;
    try {
      const qr = qrcode(0, 'L');
      qr.addData(v.meta.signedQr);
      qr.make();
      return qr.createDataURL(4, 8);
    } catch {
      return null; // longer than a QR can hold
    }
  }
  const picture = (src) => new Promise((done) => {
    if (!src) return done(null);
    const image = new Image();
    image.onload = () => done(image);
    image.onerror = () => done(null);
    image.src = src;
  });
  /** Extra charge rows: before tax when they carry GST, else after it. */
  const extraRows = (inv, taxed) => (inv.extras ?? []).filter((x) => Boolean(x.taxed) === taxed).map((x) => [x.name, x.amount]);
  const lineQty = (l) => `${l.qty} ${l.unit}${l.billed === undefined ? '' : ` (bill ${l.billed})`}`;

  async function pdfShare(v) {
    const setup = printSetup();
    const [logo, sign, qr] = await Promise.all([setup.logo, setup.sign, signedQr(v)].map(picture));
    const inv = v.invoice;
    const p = state.profile;
    const taxes = [['CGST', inv.cgst], ['SGST', inv.sgst], ['IGST', inv.igst], ['Cess', inv.cess]].filter(([, n]) => n);
    const pages = drawInvoice({
      head: [inv.composition ? 'BILL OF SUPPLY' : INVOICE_KINDS[inv.kind].label.toUpperCase(), state.company, p.address, p.gstin && `GSTIN: ${p.gstin}`, `No. ${numberOf(v)} · ${showDate(v.date)} ${inv.ref || ''}`].filter(Boolean),
      party: [inv.party.name, inv.party.address, inv.party.gstin && `GSTIN: ${inv.party.gstin}`].filter(Boolean),
      rows: inv.lines.map((l) => [l.name, l.hsn, lineQty(l), formatMoney(l.rate), `${l.gst}%`, formatMoney(l.taxable - (l.addl || 0))]),
      logo, sign, qr, signer: `For ${state.company} — Authorised Signatory`,
      totals: [...extraRows(inv, true), ['Taxable', inv.taxable], ...taxes, ...extraRows(inv, false), ['Round off / other', inv.roundOff], ['TOTAL', inv.total]].filter(([, n]) => n).map(([label, n]) => [label, rupees(n)]),
      notes: [ui.amountInWords(inv.total), inv.reverse && 'Reverse charge: tax is payable by the recipient and is not in the total.', inv.composition && 'Composition taxable person, not eligible to collect tax on supplies.', ...(setup.bank || '').split('\n'), ...(setup.terms || '').split('\n')].filter(Boolean),
    });
    sharePdf(`${v.type}-${numberOf(v).replace(/[^\w-]/g, '_')}.pdf`.replaceAll(' ', '-'), jpegPdf(pages), toast);
  }

  function download(name, content, type) {
    const link = h('a', { href: URL.createObjectURL(new Blob([content], { type })), download: name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  function csvButton(name, rows) {
    // A leading = + - @ would run as a formula in Excel, so quote it as text.
    const cell = (v) => {
      const s = String(v ?? '');
      const safe = typeof v === 'string' && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return `"${safe.replaceAll('"', '""')}"`;
    };
    const csv = () => `\ufeff${rows.map((r) => r.map(cell).join(',')).join('\r\n')}`;
    return h('button', { class: 'btn small', onclick: () => download(`${name}.csv`, csv(), 'text/csv') }, 'Excel (CSV)');
  }

  /** A form that saves through the API, then reloads the books. */
  function apiForm(attrs, buttonLabel, submit, ...children) {
    const button = h('button', { class: 'btn primary', type: 'submit' }, buttonLabel);
    const form = h(
      'form',
      {
        ...attrs,
        onsubmit: (event) => {
          event.preventDefault();
          run(button, () => submit(Object.fromEntries(new FormData(form))));
        },
      },
      children,
      h('div', { class: 'row' }, button),
    );
    return form;
  }

  /* ── items ─────────────────────────────────────────────── */

  const number = (text, label) => {
    const value = Number(String(text || '0').replace(/,/g, ''));
    if (!Number.isFinite(value) || value < 0) throw new Error(`${label} me sahi number daalein.`);
    return value;
  };
  const money = (text, label) => {
    const value = toPaise(text || '0');
    if (value === null) throw new Error(`${label} me sahi amount daalein.`);
    return value;
  };

  function itemDialog(item, { onSaved } = {}) {
    const dialog = h('dialog', { class: 'master', onclose: () => dialog.remove() });
    const input = (label, name, value, extra = {}) => field(label, { name, value: value ?? '', ...extra });
    const pick = (label, name, value, kind, options) => ui.masters.labelled(label, ui.masters.select({ name, value: value ?? '', 'data-create': kind }, options));
    const under = (kind) => [['', 'Primary'], ...ui.masters.of(kind).map((m) => [m.name, m.name])];
    const units = [...new Set([item?.unit ?? 'Nos', 'Nos', ...ui.masters.of('unit').map((m) => m.name)])].map((u) => [u, u]);
    const section = (title, ...children) => h('fieldset', {}, h('legend', {}, title), children);
    const saved = item ? ui.masters.of('bom').find((m) => m.data.itemId === item.id) : null;
    const bom = ui.masters.bomModel(saved, item?.name);
    // Quantity × rate = value; typing the value works the rate out.
    const sync = (e) => {
      const f = e.target.form.elements;
      const qty = Number(f.openingQty.value || 0);
      if (e.target.name !== 'openingValue') f.openingValue.value = (qty * Number(f.openingRate.value || 0)).toFixed(2);
      else if (qty > 0) f.openingRate.value = (Number(f.openingValue.value || 0) / qty).toFixed(2);
    };
    dialog.append(
      h('h3', {}, item ? 'Stock Item Alteration' : 'Stock Item Creation'),
      apiForm(
        {},
        'Accept',
        async (v) => {
          ui.masters.bomData(bom, item?.id ?? ''); // a wrong BOM row stops the save before anything is written
          const made = await api(item ? 'PUT' : 'POST', item ? `items/${item.id}` : 'items', {
            name: v.name,
            unit: v.unit,
            hsn: v.hsn,
            gst: number(v.gst, 'GST'),
            cessRate: Number(v.cessRate || 0),
            salePrice: money(v.salePrice, 'Sale rate'),
            purchasePrice: money(v.purchasePrice, 'Purchase rate'),
            openingQty: number(v.openingQty, 'Opening qty'),
            openingRate: money(v.openingRate, 'Opening rate'),
            reorder: number(v.reorder, 'Kam stock alert'),
            stockGroup: v.stockGroup,
            stockCategory: v.stockCategory,
            godown: v.godown,
            barcode: v.barcode,
            // Godown / batch split of the opening stock stays while its total is unchanged.
            openingLots: item && Number(v.openingQty) === item.openingQty ? item.openingLots : undefined,
          });
          const id = item?.id ?? made.id;
          const parts = ui.masters.bomData(bom, id);
          if (parts) await api(saved ? 'PUT' : 'POST', saved ? `masters/${saved.id}` : 'masters', { kind: 'bom', name: `${bom.name.trim() || 'Standard'} · ${v.name.trim()}`, data: parts.data });
          else if (saved && state.user.role === 'owner') await api('DELETE', `masters/${saved.id}`);
          await loadBooks();
          dialog.close();
          toast('Stock item save ho gaya.');
          render();
          onSaved?.(id, v.name.trim());
        },
        input('Name', 'name', item?.name, { required: true, maxlength: 200 }),
        h('div', { class: 'row' }, pick('Under (stock group)', 'stockGroup', item?.stockGroup, 'stockgroup', under('stockgroup')), pick('Category', 'stockCategory', item?.stockCategory, 'stockcategory', under('stockcategory')),
          pick('Units', 'unit', item?.unit ?? 'Nos', 'unit', units)),
        section('Statutory details (GST)',
          h('div', { class: 'row' }, input('HSN / SAC', 'hsn', item?.hsn, { maxlength: 8 }), input('GST rate %', 'gst', item?.gst ?? 18, { inputmode: 'decimal' }), input('Cess %', 'cessRate', item?.cessRate || '', { inputmode: 'decimal' }))),
        section('Standard rates',
          h('div', { class: 'row' }, input('Selling price', 'salePrice', plain(item?.salePrice), { inputmode: 'decimal' }), input('Standard cost (purchase rate)', 'purchasePrice', plain(item?.purchasePrice), { inputmode: 'decimal' }))),
        section('Opening balance',
          h('div', { class: 'row' }, input('Quantity', 'openingQty', item?.openingQty, { inputmode: 'decimal', oninput: sync }), input('Rate', 'openingRate', plain(item?.openingRate), { inputmode: 'decimal', oninput: sync }),
            input('Value', 'openingValue', plain(Math.round((item?.openingQty ?? 0) * (item?.openingRate ?? 0))), { inputmode: 'decimal', oninput: sync })),
          h('div', { class: 'row' }, pick('Godown / Location', 'godown', item?.godown, 'godown', ui.masters.names('godown')), input('Reorder level (qty)', 'reorder', item?.reorder, { inputmode: 'decimal' }),
            input('Barcode', 'barcode', item?.barcode, { maxlength: 40 }))),
        section('Bill of Materials (BOM) — is item ko banane me kya lagta hai', ui.masters.bomEditor(bom, () => item?.id ?? '')),
      ),
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel'),
    );
    document.body.append(dialog);
    dialog.showModal();
  }

  function viewItems() {
    const rows = stockSummary(state.items, state.vouchers).map(({ item, closingQty }) => {
      const remove = h(
        'button',
        {
          class: 'btn small danger owner-only',
          onclick: () => {
            if (!confirm(`Item "${item.name}" delete karein?`)) return;
            run(remove, async () => {
              await api('DELETE', `items/${item.id}`);
              await loadBooks();
              render();
            });
          },
        },
        'Delete',
      );
      return [
        h('div', {}, item.name, item.hsn && h('div', { class: 'muted small' }, `HSN ${item.hsn}`)),
        h('span', { class: item.reorder && closingQty <= item.reorder ? 'low' : null }, `${closingQty} ${item.unit}`),
        `${item.gst}%`,
        rupees(item.salePrice),
        h('div', { class: 'row end' }, h('button', { class: 'btn small write', onclick: () => itemDialog(item) }, 'Edit'), remove),
      ];
    });
    return [
      h('div', { class: 'row between' }, h('h2', {}, 'Items / Stock'), h('button', { class: 'btn primary write', onclick: () => itemDialog() }, '+ Naya item')),
      table([col('Item'), num('Stock'), num('GST'), num('Sale rate'), num('')], rows),
    ];
  }

  /* ── invoice entry ─────────────────────────────────────── */

  const blankLine = () => ({ itemId: '', qty: '1', billed: '', rate: '', disc: '', gst: 0, cessRate: '', godown: '', batch: '', expiry: '' });
  /** Different GST state codes (from the GSTIN, else the state in the master) mean IGST. */
  const isInterstate = (party) => {
    const own = stateCodeOf(state.profile.gstin, ui.info().state);
    const other = stateCodeOf(party?.gstin, ui.masters.extra('ledgerx', party?.id).state);
    return Boolean(own && other) && own !== other;
  };

  const parsedLines = () =>
    draft.lines
      .filter((l) => l.itemId)
      .map((l) => ({ ...l, qty: Number(l.qty), billed: l.billed === '' ? undefined : Number(l.billed), rate: toPaise(l.rate || '0'), disc: Number(l.disc || 0), gst: Number(l.gst), cessRate: Number(l.cessRate || 0) }));

  const parsedExtras = () => draft.extras.filter((x) => x.ledgerId || x.amount).map((x) => ({ ledgerId: x.ledgerId, amount: toPaise(x.amount || '0'), taxed: x.taxed }));

  /** Price list rate for the party's level, by quantity slab and bill date. */
  function applyPrice(line) {
    if (INVOICE_KINDS[draft.kind].group === 'Purchase Accounts') return false;
    const price = priceFor(ui.masters.of('pricelist'), ui.masters.extra('ledgerx', draft.partyId).priceLevel, line.itemId, Number(line.qty) || 0, draft.date);
    if (!price) return false;
    Object.assign(line, { rate: plain(price.rate), disc: price.disc || '' });
    return true;
  }

  /** Voucher class: its charges, worked out on the item value so far. */
  function useClass(id) {
    const data = ui.masters.of('vchclass').find((m) => m.id === id)?.data;
    if (!data) return;
    const goods = computeInvoice(parsedLines().filter((l) => l.qty > 0 && l.rate !== null), false).taxable;
    draft.extras = [1, 2, 3].filter((n) => data[`l${n}`]).map((n) => ({ ledgerId: data[`l${n}`], amount: plain(data[`a${n}`] || Math.round((goods * (data[`p${n}`] || 0)) / 100)), taxed: Boolean(data[`t${n}`]) }));
    render();
  }

  function freshInvoice(kind) {
    return { id: null, kind, date: today(), partyId: '', ref: '', narration: '', interstate: false, reverse: false, composition: Boolean(state.masters.find((m) => m.kind === 'gstsetup')?.data.composition), extras: [], lines: [blankLine()] };
  }

  function editInvoice(v, copy = false) {
    const inv = v.invoice;
    draft = {
      id: v.id,
      kind: inv.kind,
      date: v.date,
      partyId: inv.party.id,
      ref: inv.ref,
      tracking: inv.tracking || '',
      other: inv.imported ? inv.roundOff : 0,
      narration: v.narration,
      interstate: inv.interstate,
      reverse: Boolean(inv.reverse),
      composition: Boolean(inv.composition || inv.noItc),
      pos: inv.pos,
      payments: inv.payments,
      extras: (inv.extras ?? []).map((x) => ({ ledgerId: x.ledgerId, amount: plain(x.amount), taxed: Boolean(x.taxed) })),
      lines: inv.lines.map((l) => ({ godown: l.godown || '', batch: l.batch || '', expiry: l.expiry || '', itemId: l.itemId, qty: String(l.qty), billed: l.billed === undefined ? '' : String(l.billed), rate: (l.rate / 100).toFixed(2), disc: l.disc || '', cessRate: l.cessRate || '', gst: inv.imported && !(inv.cgst + inv.sgst + inv.igst) ? 0 : l.gst })),
    };
    if (!copy) return void (location.hash = `#invoice/edit/${v.id}`);
    // Alt+2: the same bill as a new one, with its own number.
    Object.assign(draft, { id: null, tracking: '', other: 0, payments: undefined, pos: undefined });
    toast('Invoice ki copy — badal kar save karein.');
    location.hash = `#invoice/new/${inv.kind}`;
  }

  function invoiceForm() {
    const kind = INVOICE_KINDS[draft.kind];
    const buying = kind.group === 'Purchase Accounts';
    const totals = h('p', { class: 'totals ok' });
    const update = () => {
      const noTax = draft.composition && kind.tax === 'Output';
      const lines = parsedLines().filter((l) => l.qty > 0 && l.rate !== null).map((l) => (noTax ? { ...l, gst: 0, cessRate: 0 } : l));
      const t = computeInvoice(lines, draft.interstate, draft.reverse && !noTax, parsedExtras().filter((x) => x.amount));
      draft.total = t.total;
      const tax = draft.interstate ? `IGST ${rupees(t.igst)}` : `CGST ${rupees(t.cgst)} · SGST ${rupees(t.sgst)}`;
      totals.textContent = `Taxable ${rupees(t.taxable)} · ${tax}${t.cess ? ` · Cess ${rupees(t.cess)}` : ''} · Total ${rupees(t.total)}${draft.reverse ? ' (reverse charge: tax total me nahi)' : ''}`;
      if (draft.other) totals.textContent += ` (+ Tally ke extra charges ${rupees(draft.other)}, round off dobara nahi hota)`;
    };

    const parties = state.ledgers.filter((l) => ['Sundry Debtors', 'Sundry Creditors', 'Cash-in-Hand', 'Bank Accounts'].includes(l.group));
    const cell = (label, control, wide) => h('label', { class: `field${wide ? ' wide-cell' : ''}` }, h('span', {}, label), control);
    const input = (line, key) =>
      h('input', {
        inputmode: 'decimal',
        value: line[key],
        oninput: (e) => {
          line[key] = e.target.value;
          update();
        },
      });

    const lineRow = (line, index) =>
      h(
        'div',
        { class: 'item-line' },
        cell(
          'Item',
          h(
            'select',
            {
              'data-create': 'item',
              value: line.itemId,
              onchange: (e) => {
                const item = state.items.find((i) => i.id === e.target.value);
                line.itemId = e.target.value;
                if (item) Object.assign(line, { rate: plain(buying ? item.purchasePrice : item.salePrice), gst: item.gst, cessRate: item.cessRate || '' });
                applyPrice(line); // the party's price level overrides the standard sale rate
                render();
              },
            },
            option('', '— item chunein —'),
            state.items.map((i) => option(i.id, i.name)),
          ),
          true,
        ),
        cell('Qty', h('input', { inputmode: 'decimal', value: line.qty, oninput: (e) => { line.qty = e.target.value; update(); },
          onchange: () => { if (ui.masters.of('pricelist').some((p) => p.data.itemId === line.itemId && p.data.minQty) && applyPrice(line)) render(); } })),
        cell('Bill qty (alag ho to)', input(line, 'billed')),
        cell('Rate', input(line, 'rate')),
        cell('Disc %', input(line, 'disc')),
        cell('GST %', input(line, 'gst')),
        cell('Cess %', input(line, 'cessRate')),
        cell('Godown', h('select', { value: line.godown, onchange: (e) => (line.godown = e.target.value) }, ui.masters.names('godown').map(([v, l]) => option(v, l)))),
        cell('Batch', h('input', { value: line.batch, oninput: (e) => (line.batch = e.target.value) })),
        cell('Expiry', h('input', { type: 'date', value: line.expiry, onchange: (e) => (line.expiry = e.target.value) })),
        h(
          'button',
          {
            type: 'button',
            class: 'btn icon',
            title: 'Line hatayein',
            disabled: draft.lines.length <= 1,
            onclick: () => {
              draft.lines.splice(index, 1);
              render();
            },
          },
          '×',
        ),
      );

    const form = apiForm(
      { class: 'card' },
      draft.id ? 'Badlav save karein' : 'Invoice save karein',
      async () => {
        const lines = parsedLines();
        if (!lines.length) throw new Error('Kam se kam ek item daalein.');
        if (lines.some((l) => !(l.qty > 0) || l.rate === null)) throw new Error('Quantity aur rate sahi daalein.');
        const extras = parsedExtras();
        if (extras.some((x) => !x.ledgerId || !x.amount)) throw new Error('Extra charge me ledger aur amount daalein.');
        update();
        let { payments } = draft;
        if (payments) {
          // A changed total moves the first payment.
          const rest = payments.slice(1).reduce((t, p) => t + p.amount, 0);
          if (draft.total <= rest) throw new Error('Bill ka total doosre payment se kam ho gaya.');
          payments = [{ ...payments[0], amount: draft.total - rest }, ...payments.slice(1)];
        }
        const { id } = await api(draft.id ? 'PUT' : 'POST', draft.id ? `invoices/${draft.id}` : 'invoices', { ...draft, lines, extras, payments });
        const savedId = draft.id ?? id;
        await loadBooks();
        draft = null;
        toast('Invoice save ho gaya.');
        location.hash = `#voucher/${savedId}`;
      },
      h(
        'div',
        { class: 'row' },
        field('Tarikh', { type: 'date', required: true, value: draft.date, onchange: (e) => (draft.date = e.target.value) }),
        field(buying ? 'Supplier bill no.' : 'Reference no.', { maxlength: 40, value: draft.ref, oninput: (e) => (draft.ref = e.target.value) }),
      ),
      selectField(
        'Party (customer / supplier / cash)',
        {
          required: true,
          'data-create': 'ledger',
          value: draft.partyId,
          onchange: (e) => {
            draft.partyId = e.target.value;
            draft.interstate = isInterstate(state.ledgers.find((l) => l.id === draft.partyId));
            render();
          },
        },
        [option('', '— party chunein —'), parties.map((l) => option(l.id, `${l.name} (${l.group})`))],
      ),
      h(
        'label',
        { class: 'check' },
        h('input', {
          type: 'checkbox',
          checked: draft.interstate,
          onchange: (e) => {
            draft.interstate = e.target.checked;
            update();
          },
        }),
        'Dusre state ka (IGST lagega)',
      ),
      h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: draft.reverse, onchange: (e) => { draft.reverse = e.target.checked; update(); } }),
        'Reverse charge (tax kharidne wala sarkar ko dega)'),
      h('input', {
        placeholder: 'Barcode scan karein, phir Enter',
        onkeydown: (e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          e.stopPropagation();
          const item = state.items.find((i) => i.barcode && i.barcode === e.target.value.trim());
          if (!item) return toast('Barcode nahi mila.', 'bad');
          const same = draft.lines.find((l) => l.itemId === item.id);
          if (same) same.qty = String(Number(same.qty) + 1);
          else {
            const empty = draft.lines.find((l) => !l.itemId) ?? draft.lines[draft.lines.push(blankLine()) - 1];
            Object.assign(empty, { itemId: item.id, rate: plain(buying ? item.purchasePrice : item.salePrice), gst: item.gst, cessRate: item.cessRate || '' });
          }
          render();
        },
      }),
      selectField(
        buying ? 'Receipt Note ke against (stock dobara nahi badlega)' : 'Delivery Note ke against (stock dobara nahi badlega)',
        { value: draft.tracking || '', onchange: (e) => (draft.tracking = e.target.value) },
        [option('', '—'), state.vouchers.filter((v) => v.type === (buying ? 'Receipt Note' : 'Delivery Note')).map((v) => option(v.id, `#${numberOf(v)} · ${showDate(v.date)}`))],
      ),
      draft.lines.map(lineRow),
      h(
        'div',
        { class: 'row' },
        h('button', { type: 'button', class: 'btn small', onclick: () => (draft.lines.push(blankLine()), render()) }, '+ Item line'),
        h('button', { type: 'button', class: 'btn small', onclick: () => itemDialog() }, '+ Naya item'),
        h('button', { type: 'button', class: 'btn small', onclick: () => ledgerDialog() }, '+ Nayi party'),
      ),
      !draft.other && h('details', { open: draft.extras.length > 0 }, h('summary', {}, 'Extra charge (freight, packing…)'),
        ui.masters.of('vchclass').some((m) => m.data.kind === draft.kind) && selectField('Voucher class', { value: '', onchange: (e) => useClass(e.target.value) }, [option('', '—'), ...ui.masters.of('vchclass').filter((m) => m.data.kind === draft.kind).map((m) => option(m.id, m.name))]),
        draft.extras.map((x, n) => h('div', { class: 'item-line' },
          cell('Ledger', h('select', { value: x.ledgerId, onchange: (e) => (x.ledgerId = e.target.value) }, option('', '—'), state.ledgers.filter((l) => !['Sundry Debtors', 'Sundry Creditors', 'Cash-in-Hand', 'Bank Accounts'].includes(l.group)).map((l) => option(l.id, l.name))), true),
          cell('Amount', input(x, 'amount')),
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: x.taxed, onchange: (e) => { x.taxed = e.target.checked; update(); } }), 'GST lagega'),
          h('button', { type: 'button', class: 'btn icon', title: 'Charge hatayein', onclick: () => { draft.extras.splice(n, 1); render(); } }, '×'))),
        h('button', { type: 'button', class: 'btn small', onclick: () => { draft.extras.push({ ledgerId: '', amount: '', taxed: false }); render(); } }, '+ Charge'),
        buying && h('p', { class: 'muted small' }, 'Purchase ka extra charge stock ki cost (landed cost) me bhi judta hai.')),
      totals,
      field('Narration', { maxlength: 500, value: draft.narration, oninput: (e) => (draft.narration = e.target.value) }),
    );
    update();
    return form;
  }

  function viewInvoice(mode, value) {
    if (state.user.role === 'viewer') return [h('p', {}, 'Aapke paas sirf dekhne ki permission hai.')];
    const kind = Object.hasOwn(INVOICE_KINDS, value) ? value : 'sales';
    if (mode === 'edit' && draft?.id !== value) return [h('a', { href: `#voucher/${value}` }, 'Invoice kholein')];
    if (mode !== 'edit' && (!draft || draft.id || (mode === 'new' && draft.kind !== kind))) draft = freshInvoice(mode === 'new' ? kind : 'sales');
    return [
      h('h2', {}, `${INVOICE_KINDS[draft.kind].label}${draft.id ? ' badlein' : ''}`),
      !draft.id &&
        h(
          'div',
          { class: 'tabs' },
          Object.entries(INVOICE_KINDS).map(([key, k]) => h('a', { class: `tab${key === draft.kind ? ' active' : ''}`, href: `#invoice/new/${key}` }, k.label)),
        ),
      invoiceForm(),
    ];
  }

  /* ── printable invoice ─────────────────────────────────── */

  function invoiceDocument(v) {
    const inv = v.invoice;
    const p = state.profile;
    const setup = printSetup();
    const qr = signedQr(v);
    const taxHeads = inv.interstate ? [['IGST', 'igst']] : [['CGST', 'cgst'], ['SGST', 'sgst']];
    const remove = h(
      'button',
      {
        class: 'btn small danger owner-only',
        onclick: () => {
          if (!confirm(`${v.type} #${numberOf(v)} delete karein?`)) return;
          run(remove, async () => {
            await api('DELETE', `vouchers/${v.id}`);
            await loadBooks();
            toast('Invoice delete ho gaya.');
            location.hash = '#daybook';
          });
        },
      },
      'Delete',
    );
    const headers = [col('Item'), col('HSN'), num('Qty'), num('Rate'), num('Disc'), num('GST'), num('Taxable')];
    const foot = (label, amount) => ['', '', '', '', '', label, rupees(amount)];
    return [
      h('div', { class: 'row filters' }, printButton(), shareLinks(v), h('button', { class: 'btn small write', onclick: () => editInvoice(v) }, 'Edit'), remove),
      h(
        'article',
        { class: `card invoice${setup.format === 'compact' ? ' compact' : ''}` },
        h('div', { class: 'invoice-pictures' }, setup.logo && h('img', { src: setup.logo, alt: 'Logo' }), qr && h('img', { src: qr, alt: 'e-Invoice QR', class: 'qr' })),
        h('h2', {}, inv.composition ? 'BILL OF SUPPLY' : inv.kind === 'sales' ? 'TAX INVOICE' : INVOICE_KINDS[inv.kind].label.toUpperCase()),
        h('strong', {}, state.company),
        h('div', { class: 'pre small' }, [p.address, p.phone && `Phone: ${p.phone}`, p.gstin && `GSTIN: ${p.gstin}`].filter(Boolean).join('\n')),
        h('p', {}, `No. ${numberOf(v)} · Tarikh ${showDate(v.date)}${inv.ref ? ` · Ref ${inv.ref}` : ''}`),
        h('div', { class: 'muted small' }, 'Party'),
        h('strong', {}, inv.party.name),
        h('div', { class: 'pre small' }, [inv.party.address, inv.party.gstin && `GSTIN: ${inv.party.gstin}`].filter(Boolean).join('\n')),
        table(
          headers,
          inv.lines.map((l) => [l.name, l.hsn, lineQty(l), formatMoney(l.rate), l.disc ? `${l.disc}%` : '', `${l.gst}%`, formatMoney(l.taxable - (l.addl || 0))]),
          {
            foot: [
              ...extraRows(inv, true).map((r) => foot(...r)),
              foot('Taxable', inv.taxable),
              ...taxHeads.map(([label, key]) => foot(label, inv[key])),
              inv.cess ? foot('Cess', inv.cess) : null,
              ...extraRows(inv, false).map((r) => foot(...r)),
              inv.roundOff ? foot(inv.imported ? 'Other charges / Round off' : 'Round off', inv.roundOff) : null,
              foot('TOTAL', inv.total),
            ].filter(Boolean),
          },
        ),
        h('p', { class: 'small' }, ui.amountInWords(inv.total)),
        inv.reverse && h('p', { class: 'small' }, 'Reverse charge: tax bill total me shamil nahi; kharidne wala dega.'),
        inv.composition && h('p', { class: 'small' }, 'Composition taxable person, not eligible to collect tax on supplies.'),
        v.meta?.irn && h('p', { class: 'small' }, `IRN: ${v.meta.irn} · Ack: ${v.meta.ackNo ?? ''}`),
        v.meta?.ewayNo && h('p', { class: 'small' }, `e-Way Bill: ${v.meta.ewayNo} · Vehicle: ${v.meta.vehicle ?? ''}`),
        inv.payments && h('p', { class: 'small' }, `Payment: ${inv.payments.map((x) => `${x.mode} ${rupees(x.amount)}`).join(' + ')}`),
        v.narration && h('p', { class: 'small' }, v.narration),
        setup.bank && h('p', { class: 'small pre' }, setup.bank),
        setup.terms && h('p', { class: 'small pre' }, setup.terms),
        setup.sign && h('p', { class: 'row end' }, h('img', { src: setup.sign, alt: 'Signature', class: 'sign' })),
        h('p', { class: 'row end' }, `${state.company} — Authorised Signatory`),
      ),
    ];
  }

  /* ── reports ───────────────────────────────────────────── */

  const reports = {
    stock({ from, to }) {
      const rows = stockSummary(state.items, state.vouchers, { from, to });
      const total = rows.reduce((t, r) => t + r.closingValue, 0);
      return [
        csvButton('stock-summary', [
          ['Item', 'Unit', 'Opening', 'In', 'Out', 'Closing', 'Value'],
          ...rows.map((r) => [r.item.name, r.item.unit, r.openingQty, r.inQty, r.outQty, r.closingQty, r.closingValue / 100]),
        ]),
        table(
          [col('Item'), num('Opening'), num('In'), num('Out'), num('Closing'), num('Value')],
          rows.map((r) => [r.item.name, r.openingQty, r.inQty, r.outQty, `${r.closingQty} ${r.item.unit}`, rupees(r.closingValue)]),
          { foot: [['Total', '', '', '', '', rupees(total)]] },
        ),
        h('p', { class: 'muted small' }, 'Value weighted average cost par. Stock sirf item invoice se badalta hai.'),
      ];
    },

    gst({ from, to }) {
      const g = gstSummary(state.vouchers, { from, to });
      const line = (label, t) => [label, rupees(t.taxable), rupees(t.cgst), rupees(t.sgst), rupees(t.igst)];
      const signed = ({ voucher: v, inv: i, sign }) => {
        return [showDate(v.date), `${v.type} #${numberOf(v)}`, i.party.name, i.party.gstin, ...[i.taxable, i.cgst, i.sgst, i.igst, i.cess || 0, i.total].map((n) => (sign * n) / 100)];
      };
      const csvHead = ['Date', 'Voucher', 'Party', 'GSTIN', 'Taxable', 'CGST', 'SGST', 'IGST', 'Cess', 'Total'];
      return [
        h('div', { class: 'row' }, csvButton('gstr1-sales', [csvHead, ...g.rows.filter((r) => r.outward).map(signed)]), csvButton('purchase-register', [csvHead, ...g.rows.filter((r) => !r.outward).map(signed)])),
        h('h3', {}, 'Summary (GSTR-3B jaisa)'),
        table([col(''), num('Taxable'), num('CGST'), num('SGST'), num('IGST')], [line('Sales (output)', g.outward), line('Purchase (input)', g.inward), line('Reverse charge (dena)', g.rcm)]),
        g.netCess !== 0 && h('p', {}, `Cess (alag se): ${rupees(g.netCess)}`),
        h('p', { class: 'result' }, `${g.netPayable < 0 ? 'Input credit bacha' : 'GST dena hai'}: ${rupees(Math.abs(g.netPayable))}`),
        h('h3', {}, 'HSN summary (sales)'),
        table([col('HSN'), num('GST %'), num('Qty'), num('Taxable'), num('Tax')], g.hsn.map((r) => [r.hsn || '—', `${r.gst}%`, r.qty, rupees(r.taxable), rupees(r.tax)])),
        h('p', { class: 'muted small' }, 'Sirf item invoices se bana hai. Ye GST portal par filing nahi karta; bharne se pehle CA se milaayein.'),
      ];
    },

    outstanding({ to }) {
      const asOf = to || today();
      return ['Sundry Debtors', 'Sundry Creditors'].map((group) => {
        const rows = outstanding(state.ledgers, state.vouchers, group, asOf);
        return [
          h('h3', {}, group === 'Sundry Debtors' ? 'Lene hain (Receivables)' : 'Dene hain (Payables)'),
          table(
            [col('Party'), num('Total'), num('0-30 din'), num('31-60'), num('61-90'), num('90+')],
            rows.map((r) => [h('a', { href: `#ledger/${r.id}` }, r.name), rupees(r.total), ...r.buckets.map(rupees)]),
          ),
        ];
      });
    },
  };

  /* ── settings ──────────────────────────────────────────── */

  function usersCard() {
    if (!members) {
      api('GET', 'members').then(
        (data) => {
          members = data.members;
          render();
        },
        (err) => toast(err.message, 'bad'),
      );
      return h('p', {}, 'Users load ho rahe hain…');
    }
    const rows = members.map((m) => {
      const remove = h(
        'button',
        {
          class: 'btn small danger',
          onclick: () => {
            if (!confirm(`${m.email} ko hatayein?`)) return;
            run(remove, async () => {
              await api('DELETE', `members/${m.id}`);
              members = null;
              render();
            });
          },
        },
        'Hatayein',
      );
      const reset = h('button', { class: 'btn small', onclick: () => {
        const password = prompt(`${m.email} ka naya password (kam se kam 8)`);
        if (password) run(reset, async () => { await api('PUT', `members/${m.id}`, { password }); toast('Password reset ho gaya.'); });
      } }, 'Password reset');
      const rights = h('button', { class: 'btn small', onclick: () => rightsDialog(m) }, 'Permission');
      return [m.email, { staff: 'Staff', entry: 'Data entry', sales: 'Sales / POS', viewer: 'Viewer' }[m.role] ?? m.role, h('div', { class: 'row end' }, rights, reset, remove)];
    });
    return [
      table([col('Email'), col('Role'), num('')], rows, { empty: 'Abhi sirf aap hain.' }),
      apiForm(
        { class: 'card' },
        '+ User jodein',
        async (v) => {
          await api('POST', 'members', v);
          members = null;
          toast('User jud gaya. Use email aur password de dein.');
          render();
        },
        field('Email', { name: 'email', type: 'email', required: true, maxlength: 120, autocomplete: 'off' }),
        field('Password (kam se kam 8)', { name: 'password', type: 'password', required: true, minlength: 8, maxlength: 128, autocomplete: 'new-password' }),
        selectField('Role', { name: 'role' }, [option('staff', 'Staff — entry aur edit, delete nahi'), option('entry', 'Data entry — sirf nayi voucher entry'), option('sales', 'Sales — sirf naya sales / POS bill'), option('viewer', 'Viewer — sirf dekhna')]),
      ),
    ];
  }

  /** Voucher types are blocked on the server; reports are only hidden on this user's screen. */
  function rightsDialog(m) {
    const dialog = h('dialog', { onclose: () => dialog.remove() });
    const box = (name, value, label, on) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name, value, checked: on }), label);
    const { types = [], views = [] } = m.rights ?? {};
    dialog.append(h('h3', {}, `${m.email} — kya BAND karna hai`),
      apiForm({}, 'Save', async () => {
        const data = new FormData(dialog.querySelector('form'));
        await api('PUT', `rights/${m.id}`, { types: data.getAll('types'), views: data.getAll('views') });
        members = null;
        dialog.close();
        toast('Permission save ho gayi. User dobara page kholega tab dikhegi.');
        render();
      },
        h('h4', {}, 'Voucher type (entry / badlav band)'), h('div', { class: 'columns' }, [...VOUCHER_TYPES, ...Object.keys(DOC_TYPES)].map((t) => box('types', t, t, types.includes(t)))),
        h('h4', {}, 'Screen chhupayein'), h('div', { class: 'columns' }, SCREENS.map(([key, label]) => box('views', key, label, views.includes(key)))),
        h('p', { class: 'muted small' }, 'Chhupayi hui screen ka data phir bhi us user ke browser me aata hai. Bahut gupt data ke liye alag company rakhein.')),
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel'));
    document.body.append(dialog);
    dialog.showModal();
  }

  /** Shrinks a picture so it fits in the settings record. */
  async function smallPicture(file) {
    const image = await createImageBitmap(file).catch(() => { throw new Error('Ye photo nahi khul rahi. PNG ya JPG chunein.'); });
    const scale = Math.min(1, 320 / image.width, 320 / image.height);
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85);
  }

  function printCard() {
    const saved = state.masters.find((m) => m.kind === 'printsetup');
    const data = printSetup();
    const area = (label, name) => h('label', { class: 'field' }, h('span', {}, label), h('textarea', { name, rows: 3, maxlength: 1000, value: data[name] ?? '' }));
    const file = (label, name) => [h('label', { class: 'field' }, h('span', {}, `${label}${data[name] ? ' (laga hua hai)' : ''}`), h('input', { type: 'file', name, accept: 'image/png,image/jpeg' })),
      data[name] && h('label', { class: 'check' }, h('input', { type: 'checkbox', name: `no-${name}` }), `${label} hatayein`)];
    return apiForm({ class: 'card' }, 'Print setting save karein', async (v) => {
      const next = { terms: v.terms, bank: v.bank, format: v.format };
      for (const key of ['logo', 'sign']) next[key] = v[key]?.size ? await smallPicture(v[key]) : v[`no-${key}`] ? '' : data[key] ?? '';
      await api(saved ? 'PUT' : 'POST', saved ? `masters/${saved.id}` : 'masters', { kind: 'printsetup', name: 'Print', data: next });
      await loadBooks();
      toast('Print setting save ho gayi.');
      render();
    }, file('Logo', 'logo'), file('Signature', 'sign'), area('Bank details', 'bank'), area('Terms & conditions', 'terms'),
      selectField('Format', { name: 'format', value: data.format ?? 'normal' }, [option('normal', 'Normal'), option('compact', 'Chhota (kam jagah)')]));
  }

  function viewSettings(section) {
    const owner = state.user.role === 'owner';
    const p = state.profile;
    const backup = () =>
      download(`backup-${today()}.json`, JSON.stringify({ company: state.company, profile: p, ledgers: state.ledgers, items: state.items, masters: state.masters, vouchers: state.allVouchers }, null, 2), 'application/json');
    const setup = state.masters.find((m) => m.kind === 'gstsetup');
    const scheme = (e) => run(e.target, async () => {
      await api(setup ? 'PUT' : 'POST', setup ? `masters/${setup.id}` : 'masters', { kind: 'gstsetup', name: 'GST', data: { composition: Number(e.target.value) } });
      await loadBooks();
      toast('Save ho gaya.');
      render();
    });
    const show = (key) => !section || section === key;
    const TABS = [['features', 'F11: Company Features'], ['config', 'F12: Configuration'], ['users', 'Users & Passwords']].filter(([key]) => owner || key === 'config');
    return [
      h('h2', { class: 'screen' }, TABS.find(([key]) => key === section)?.[1] ?? 'Company Features / Configuration'),
      h('div', { class: 'tabs' }, TABS.map(([key, label]) => h('a', { class: `tab${key === section ? ' active' : ''}`, href: `#settings/${key}` }, label))),
      !owner && section && section !== 'config' && h('p', {}, 'Ye setting sirf Owner badal sakta hai.'),
      show('config') && selectField('Bhasha / Language', { value: language(), onchange: (e) => setLanguage(e.target.value) }, [option('hinglish', 'Hinglish'), option('hi', 'हिन्दी')]),
      owner && show('features') && [
        h('p', {}, h('a', { class: 'btn', href: '#company' }, 'Company: Financial Year, State, Backup / Restore')),
        selectField('GST composition scheme', { value: String(setup?.data.composition ?? 0), onchange: scheme }, [option('0', 'Nahi (regular)'), option('1', '1% trader / manufacturer'), option('5', '5% restaurant'), option('6', '6% service')]),
        h('h2', {}, 'Company'),
        apiForm(
          { class: 'card' },
          'Save',
          async (v) => {
            await api('PUT', 'profile', v);
            await loadBooks();
            toast('Company details save ho gayi.');
            render();
          },
          field('Company ka naam', { name: 'company', required: true, maxlength: 80, value: state.company }),
          field('GSTIN', { name: 'gstin', maxlength: 15, value: p.gstin }),
          field('Address', { name: 'address', maxlength: 300, value: p.address }),
          field('Phone', { name: 'phone', maxlength: 30, value: p.phone }),
        ),
        h('h2', {}, 'Bill ka print'),
        printCard(),
        h('p', {}, h('a', { class: 'btn', href: '#masters/numbering' }, 'Voucher numbering (prefix / suffix)')),
      ],
      owner && show('users') && [h('h2', {}, 'Users (multi-user)'), usersCard()],
      show('config') && [
      h('h2', {}, 'Password badlein'),
      apiForm(
        { class: 'card' },
        'Password badlein',
        async (v) => {
          await api('POST', 'password', v);
          toast('Password badal gaya.');
          render();
        },
        field('Purana password', { name: 'current', type: 'password', required: true, autocomplete: 'current-password' }),
        field('Naya password', { name: 'password', type: 'password', required: true, minlength: 8, maxlength: 128, autocomplete: 'new-password' }),
      ),
      h('h2', {}, 'Backup'),
      h('button', { class: 'btn', onclick: backup }, 'Poora data download karein (JSON)'),
      owner && selectField('Apne aap backup (is device par, app kholne par)', { value: localStorage.getItem('autoBackup') || '', onchange: (e) => { localStorage.setItem('autoBackup', e.target.value); toast('Save ho gaya.'); } }, [option('', 'Band'), option('1', 'Roz'), option('7', 'Har hafte')]),
      ],
    ];
  }

  /** Downloads a backup when the chosen number of days has passed since the last one. */
  function autoBackup() {
    const every = Number(localStorage.getItem('autoBackup'));
    const key = `backupAt:${state.companyId}`;
    if (!every || state.user.role !== 'owner' || Date.now() - Number(localStorage.getItem(key) || 0) < every * 86_400_000) return;
    download(`backup-${today()}.json`, JSON.stringify({ company: state.company, profile: state.profile, ledgers: state.ledgers, items: state.items, masters: state.masters, vouchers: state.allVouchers }), 'application/json');
    localStorage.setItem(key, String(Date.now()));
  }

  return {
    autoBackup,
    download,
    csvButton,
    itemDialog,
    viewItems,
    viewInvoice,
    viewSettings,
    invoiceDocument,
    isInterstate,
    copyInvoice: (v) => editInvoice(v, true),
    reports,
    /** Drop an unsaved edit when the user navigates away from it. */
    leave([name, mode]) {
      if (draft?.id && !(name === 'invoice' && mode === 'edit')) draft = null;
      if (name !== 'settings') members = null;
    },
    /** F2 on an unsaved bill moves its date. */
    setDate(date) {
      if (draft && !draft.id) draft.date = date;
    },
    reset() {
      draft = null;
      members = null;
    },
  };
}
