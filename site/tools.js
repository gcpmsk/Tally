/** Utilities: companies, banking, GST files, import / export, audit log, calculator. */
import { GROUPS, NON_BOOK_TYPES, balances, calculate, formatDrCr, numberOf, toPaise, amountInWords } from './books.js';
import { fromTallyXml, toTallyXml } from './tally-xml.js';
import { freshIds, upload } from './importer.js';
import { splitBooks } from './split.js';

export function toolViews(ui) {
  const { state, h, field, table, col, num, rupees, showDate, today, toast, api, run, loadBooks, render, download, switchCompany } = ui;

  let bank = '';
  let log = null;
  let report = null;
  const ledger = (id) => state.ledgers.find((l) => l.id === id);
  const pin = (address) => Number(String(address).match(/\b\d{6}\b/)?.[0] ?? 0);
  const stcd = (gstin) => (gstin || '').slice(0, 2);
  const r2 = (p) => Math.round(p) / 100;
  const ddmmyyyy = (d) => d.split('-').reverse().join('/');
  const json = (name, data) => download(name, JSON.stringify(data, null, 2), 'application/json');

  const fileInput = (label, accept, onFile) => h('label', { class: 'field' }, h('span', {}, label),
    h('input', { type: 'file', accept, onchange: (e) => { const file = e.target.files[0]; if (file) run(e.target, () => onFile(file)); e.target.value = ''; } }));

  /** Tally exports XML as UTF-16; CSV and JSON are usually UTF-8. */
  async function readText(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
    return new TextDecoder(utf16).decode(bytes);
  }

  function parseCsv(text) {
    const rows = [[]];
    for (const m of text.replace(/^\ufeff/, '').matchAll(/("(?:[^"]|"")*"|[^,\r\n]*)(,|\r\n|\n|$)/g)) {
      rows.at(-1).push(m[1].startsWith('"') ? m[1].slice(1, -1).replaceAll('""', '"') : m[1].trim());
      if (m[2] === '') break;
      if (m[2] !== ',') rows.push([]);
    }
    return rows.filter((r) => r.some(Boolean));
  }

  async function restore(data) {
    const done = await upload(api, data, (message) => toast(message));
    await loadBooks();
    toast(`${done.ledgers} ledger, ${done.items} item, ${done.vouchers} voucher aa gaye.`);
    render();
  }

  /* ── companies ── */
  const companies = () => [
    table([col('Company'), num('')], state.companies.map((c) => [c.name, c.id === state.companyId ? h('strong', {}, 'Khuli hai') : h('button', { class: 'btn small', onclick: () => switchCompany(c.id) }, 'Select')])),
    state.user.role === 'owner' && h('button', { class: 'btn primary', onclick: () => { const name = prompt('Nayi company ka naam'); if (name) run(null, async () => { const { id } = await api('POST', 'companies', { company: name }); switchCompany(id); }); } }, '+ Create Company'),
  ];

  /* ── split company ── */
  function split() {
    if (state.user.role !== 'owner') return h('p', {}, 'Sirf Owner split kar sakta hai.');
    const date = h('input', { type: 'date' });
    const button = h('button', {
      class: 'btn primary',
      onclick: () => run(button, async () => {
        const from = date.value;
        if (!from) throw new Error('Tarikh chunein.');
        const data = freshIds(splitBooks({ profile: state.profile, ledgers: state.ledgers, items: state.items, masters: state.masters, vouchers: state.allVouchers }, from));
        const name = `${state.company} (${from} se)`.slice(0, 80);
        const { id } = await api('POST', 'companies', { company: name });
        const previous = state.companyId;
        localStorage.setItem('company', id);
        try {
          await upload(api, data, (text) => toast(text));
        } catch (err) {
          localStorage.setItem('company', previous);
          throw err;
        }
        switchCompany(id);
        toast('Nayi company ban gayi. Purani waisi hi hai.');
      }),
    }, 'Split karein');
    return [
      h('p', { class: 'muted' }, 'Is tarikh se nayi company banegi: pichhle balance aur stock opening ban jayenge, aage ke voucher copy honge. Purani company nahi badalti. Purane pending orders nayi company me nahi aate.'),
      h('label', { class: 'field' }, h('span', {}, 'Split ki tarikh (is din se)'), date),
      button,
    ];
  }

  /* ── bank reconciliation ── */
  function banking() {
    const banks = state.ledgers.filter((l) => ['Bank Accounts', 'Bank OD A/c'].includes(l.group));
    if (!banks.length) return h('p', {}, 'Pehle "Bank Accounts" group me ledger banayein.');
    if (!banks.some((b) => b.id === bank)) bank = banks[0].id;
    const rows = state.vouchers.flatMap((v) => v.entries.filter((e) => e.ledgerId === bank).map((e) => ({ v, amount: e.amount })));
    const book = balances(state.ledgers, state.vouchers).get(bank).closing;
    const uncleared = rows.filter((r) => !r.v.meta?.bankDate).reduce((t, r) => t + r.amount, 0);
    const mark = async (v, bankDate) => { await api('PUT', `meta/${v.id}`, { bankDate }); };
    /** CSV: date (yyyy-mm-dd or dd-mm-yyyy), amount (+ deposit, - withdrawal). */
    const match = async (file) => {
      const open = rows.filter((r) => !r.v.meta?.bankDate);
      let count = 0;
      for (const [d, a] of parseCsv(await readText(file))) {
        const date = /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : d.split(/[-/]/).reverse().join('-');
        const value = toPaise(String(a).replace('-', ''));
        const at = open.findIndex((r) => Math.abs(r.amount) === value && (r.amount < 0) === String(a).startsWith('-') && r.v.date <= date);
        if (at < 0 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
        await mark(open.splice(at, 1)[0].v, date);
        count += 1;
      }
      await loadBooks();
      toast(`${count} entry match ho gayi.`);
      render();
    };
    return [
      h('label', { class: 'field' }, h('span', {}, 'Bank'), h('select', { value: bank, onchange: (e) => { bank = e.target.value; render(); } }, banks.map((b) => h('option', { value: b.id }, b.name)))),
      fileInput('Bank statement CSV se auto-match (date, amount; nikasi me minus)', '.csv', match),
      table([col('Tarikh'), col('Voucher'), col('Cheque / UTR'), num('Deposit'), num('Withdrawal'), col('Bank date')], rows.map(({ v, amount }) => [
        showDate(v.date), h('a', { href: `#voucher/${v.id}` }, `${v.type} #${numberOf(v)}`), v.meta?.chequeNo ?? '', amount > 0 ? rupees(amount) : '', amount < 0 ? rupees(-amount) : '',
        h('input', { type: 'date', value: v.meta?.bankDate ?? '', onchange: (e) => run(e.target, async () => { await mark(v, e.target.value); await loadBooks(); render(); }) })])),
      h('p', { class: 'result' }, `Books balance: ${formatDrCr(book)} · Bank me abhi nahi dikha: ${formatDrCr(uncleared)} · Bank balance: ${formatDrCr(book - uncleared)}`),
    ];
  }

  /* ── cheque printing ── */
  function cheques() {
    const list = state.vouchers.filter((v) => v.type === 'Payment' && v.entries.some((e) => e.amount < 0 && ['Bank Accounts', 'Bank OD A/c'].includes(ledger(e.ledgerId)?.group)));
    const print = (v) => {
      const amount = v.entries.filter((e) => e.amount > 0).reduce((t, e) => t + e.amount, 0);
      const box = h('dialog', { class: 'cheque', onclose: () => box.remove() },
        h('p', { class: 'row end' }, ddmmyyyy(v.date)), h('p', {}, `Pay: ${ledger(v.entries.find((e) => e.amount > 0).ledgerId)?.name}`),
        h('p', {}, amountInWords(amount)), h('p', { class: 'row end' }, `**${rupees(amount)}/-`),
        h('div', { class: 'row no-print' }, h('button', { class: 'btn primary', onclick: () => window.print() }, 'Print'), h('button', { class: 'btn', onclick: () => box.close() }, 'Close')));
      document.body.append(box);
      box.showModal();
    };
    return table([col('Tarikh'), col('Payment'), col('Cheque no.'), num('')], list.map((v) => [showDate(v.date), `#${numberOf(v)}`, v.meta?.chequeNo ?? '', h('button', { class: 'btn small', onclick: () => print(v) }, 'Cheque print')]));
  }

  /* ── e-invoice / e-way bill / GSTR-1 ── */
  const gstDocs = () => state.vouchers.filter((v) => v.invoice && ['sales', 'credit_note'].includes(v.invoice.kind));
  const seller = () => ({ Gstin: state.profile.gstin, LglNm: state.company, Addr1: state.profile.address || '-', Loc: state.profile.address || '-', Pin: pin(state.profile.address), Stcd: stcd(state.profile.gstin) });

  const untaxed = (i) => (i.extras ?? []).reduce((t, x) => t + (x.taxed ? 0 : x.amount), 0);

  function eInvoice(v) {
    const i = v.invoice;
    if (!state.profile.gstin || !i.party.gstin) throw new Error('Company aur party dono ka GSTIN chahiye (e-invoice B2B ke liye).');
    return [{
      Version: '1.1', TranDtls: { TaxSch: 'GST', SupTyp: 'B2B', RegRev: i.reverse ? 'Y' : 'N' },
      DocDtls: { Typ: i.kind === 'credit_note' ? 'CRN' : 'INV', No: numberOf(v), Dt: ddmmyyyy(v.date) },
      SellerDtls: seller(),
      BuyerDtls: { Gstin: i.party.gstin, LglNm: i.party.name, Pos: stcd(i.party.gstin), Addr1: i.party.address || '-', Loc: i.party.address || '-', Pin: pin(i.party.address), Stcd: stcd(i.party.gstin) },
      ItemList: i.lines.map((l) => ({ l, q: l.billed || l.qty, gross: (l.billed ?? l.qty) * l.rate + (l.addl || 0) })).map(({ l, q, gross }, n) => ({ SlNo: String(n + 1), PrdDesc: l.name, IsServc: l.hsn.startsWith('99') ? 'Y' : 'N', HsnCd: l.hsn, Qty: q, Unit: l.unit.toUpperCase().slice(0, 3), UnitPrice: r2(gross / q), TotAmt: r2(gross), Discount: r2(gross - l.taxable), AssAmt: r2(l.taxable), GstRt: l.gst, CgstAmt: r2(l.cgst), SgstAmt: r2(l.sgst), IgstAmt: r2(l.igst), CesRt: l.cessRate || 0, CesAmt: r2(l.cess || 0), TotItemVal: r2(l.taxable + l.cgst + l.sgst + l.igst + (l.cess || 0)) })),
      ValDtls: { AssVal: r2(i.taxable), CgstVal: r2(i.cgst), SgstVal: r2(i.sgst), IgstVal: r2(i.igst), CesVal: r2(i.cess || 0), OthChrg: r2(untaxed(i)), RndOffAmt: r2(i.roundOff), TotInvVal: r2(i.total) },
    }];
  }

  function eWay(v) {
    const i = v.invoice;
    return { version: '1.0.0621', billLists: [{
      userGstin: state.profile.gstin, supplyType: 'O', subSupplyType: 1, docType: 'INV', docNo: numberOf(v), docDate: ddmmyyyy(v.date),
      fromGstin: state.profile.gstin, fromTrdName: state.company, fromPincode: pin(state.profile.address), fromStateCode: Number(stcd(state.profile.gstin)),
      toGstin: i.party.gstin || 'URP', toTrdName: i.party.name, toPincode: pin(i.party.address), toStateCode: Number(stcd(i.party.gstin || state.profile.gstin)),
      totalValue: r2(i.taxable), cgstValue: r2(i.cgst), sgstValue: r2(i.sgst), igstValue: r2(i.igst), cessValue: r2(i.cess || 0), otherValue: r2(untaxed(i) + i.roundOff), totInvValue: r2(i.total),
      transMode: 1, transDistance: Number(v.meta?.distance || 0), vehicleNo: v.meta?.vehicle || '',
      itemList: i.lines.map((l, n) => ({ itemNo: n + 1, productName: l.name, hsnCode: Number(l.hsn), quantity: l.qty, qtyUnit: l.unit.toUpperCase().slice(0, 3), taxableAmount: r2(l.taxable), cessRate: l.cessRate || 0, sgstRate: i.interstate ? 0 : l.gst / 2, cgstRate: i.interstate ? 0 : l.gst / 2, igstRate: i.interstate ? l.gst : 0 })),
    }] };
  }

  const edit = (v, key, label) => h('input', { class: 'tiny', placeholder: label, value: v.meta?.[key] ?? '', onchange: (e) => run(e.target, async () => { await api('PUT', `meta/${v.id}`, { [key]: e.target.value }); await loadBooks(); toast('Save ho gaya.'); }) });

  const gstPortal = (make, name, keys) => [
    h('p', { class: 'muted small' }, 'JSON file banti hai; use sarkari portal par upload karein, phir mila hua number yahan likhein. Portal se seedha connection nahi hai.'),
    table([col('Invoice'), col('Party'), num('Total'), ...keys.map(([, l]) => col(l)), num('')], gstDocs().map((v) => [
      h('a', { href: `#voucher/${v.id}` }, `${v.type} #${numberOf(v)}`), v.invoice.party.name, rupees(v.invoice.total), ...keys.map(([k, l]) => edit(v, k, l)),
      h('button', { class: 'btn small', onclick: () => run(null, async () => json(`${name}-${numberOf(v).replace(/[^\w-]/g, '_')}.json`, make(v))) }, 'JSON')])),
  ];

  function gstr1() {
    const month = h('input', { type: 'month', value: today().slice(0, 7) });
    const make = () => {
      const list = gstDocs().filter((v) => v.date.startsWith(month.value));
      const item = (l, sign = 1) => ({ rt: l.gst, txval: r2(sign * l.taxable), iamt: r2(sign * l.igst), camt: r2(sign * l.cgst), samt: r2(sign * l.sgst), csamt: r2(sign * (l.cess || 0)) });
      const b2b = new Map();
      const cdnr = new Map();
      const b2cs = new Map();
      const hsn = new Map();
      const sum = (map, key, base, row) => { const t = map.get(key) ?? { ...base, txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0, qty: 0 }; for (const k of ['txval', 'iamt', 'camt', 'samt', 'csamt', 'qty']) t[k] = Math.round((t[k] + (row[k] || 0)) * 100) / 100; map.set(key, t); };
      for (const v of list) {
        const i = v.invoice;
        const sign = i.kind === 'credit_note' ? -1 : 1;
        for (const l of i.lines) sum(hsn, `${l.hsn}|${l.gst}`, { hsn_sc: l.hsn, rt: l.gst, uqc: l.unit.toUpperCase().slice(0, 3) }, { ...item(l, sign), qty: sign * l.qty });
        if (i.party.gstin) {
          const map = sign > 0 ? b2b : cdnr;
          const list2 = map.get(i.party.gstin) ?? [];
          const itms = i.lines.map((l, n) => ({ num: n + 1, itm_det: item(l) }));
          list2.push(sign > 0 ? { inum: numberOf(v), idt: ddmmyyyy(v.date).replaceAll('/', '-'), val: r2(i.total), pos: stcd(i.party.gstin), rchrg: i.reverse ? 'Y' : 'N', inv_typ: 'R', itms } : { nt_num: numberOf(v), nt_dt: ddmmyyyy(v.date).replaceAll('/', '-'), ntty: 'C', val: r2(i.total), pos: stcd(i.party.gstin), itms });
          map.set(i.party.gstin, list2);
        } else for (const l of i.lines) sum(b2cs, `${l.gst}|${i.interstate}`, { rt: l.gst, sply_ty: i.interstate ? 'INTER' : 'INTRA', pos: stcd(state.profile.gstin), typ: 'OE' }, item(l, sign));
      }
      json(`gstr1-${month.value}.json`, {
        gstin: state.profile.gstin, fp: month.value.split('-').reverse().join(''),
        b2b: [...b2b].map(([ctin, inv]) => ({ ctin, inv })), cdnr: [...cdnr].map(([ctin, nt]) => ({ ctin, nt })),
        b2cs: [...b2cs.values()].map(({ qty, ...r }) => r), hsn: { data: [...hsn.values()].map((r, n) => ({ num: n + 1, ...r })) },
      });
    };
    return [h('p', { class: 'muted small' }, 'GST offline tool ke format me. Upload se pehle CA se jaanch karwayein.'), h('label', { class: 'field inline' }, h('span', {}, 'Mahina'), month), h('button', { class: 'btn primary', onclick: make }, 'GSTR-1 JSON download')];
  }

  /* ── import / export / backup ── */
  function data() {
    const snapshot = () => ({ company: state.company, profile: state.profile, ledgers: state.ledgers, items: state.items, masters: state.masters, vouchers: state.allVouchers });
    const owner = state.user.role === 'owner';
    const importXml = async (files) => {
      toast('File padh rahe hain…');
      const texts = [];
      for (const file of files) texts.push(await readText(file));
      const { data: converted, skipped, warnings, tallyClosing } = fromTallyXml(texts);
      if (!converted.ledgers.length && !converted.items.length) throw new Error('File me ledger ya item nahi mile.');
      if (!confirm(`${converted.ledgers.length} ledger, ${converted.items.length} item, ${converted.masters.length} dusre master, ${converted.vouchers.length} voucher milenge. ${skipped.length} voucher chhutenge. Import karein?`)) return;
      await restore(converted);
      const counts = new Map();
      for (const v of converted.vouchers) counts.set(v.type, (counts.get(v.type) ?? 0) + 1);
      const books = converted.vouchers.filter((v) => !v.meta.optional && !NON_BOOK_TYPES.includes(v.type) && !(v.meta.postDated && v.date > today()));
      const here = balances(converted.ledgers, books);
      report = { counts: [...counts], skipped, warnings, checked: tallyClosing.length, wrong: tallyClosing.filter((l) => here.get(l.id).closing !== l.closing).map((l) => ({ ...l, here: here.get(l.id).closing })) };
      render();
      if (warnings.length) toast(`${warnings.length} warning hain — report download karke padhein.`, 'bad');
    };
    const xmlInput = () => h('label', { class: 'field' }, h('span', {}, 'Tally XML file (Masters aur Day Book dono ek saath chunein)'),
      h('input', { type: 'file', accept: '.xml', multiple: true, onchange: (e) => { const files = [...e.target.files]; if (files.length) run(e.target, () => importXml(files)); e.target.value = ''; } }));
    const result = () => report && h('div', { class: 'card' },
      h('h3', {}, 'Import report'),
      table([col('Voucher type'), num('Kitne aaye')], report.counts),
      report.checked > 0 && h('p', { class: 'result' }, report.wrong.length ? `${report.wrong.length} ledger ka balance Tally se alag hai:` : `${report.checked} ledger ka closing balance Tally se match ho gaya.`),
      report.wrong.length > 0 && table([col('Ledger'), num('Tally me'), num('Yahan')], report.wrong.slice(0, 200).map((l) => [l.name, formatDrCr(l.closing), formatDrCr(l.here)])),
      !report.checked && h('p', { class: 'muted' }, 'File me closing balance nahi tha — Trial Balance ko Tally ke Trial Balance se milayein.'),
      report.skipped.length + report.warnings.length > 0 && h('button', { class: 'btn', onclick: () => download('import-report.txt', ['CHHUTE HUE VOUCHER', ...report.skipped, '', 'DHYAN DEIN', ...report.warnings].join('\n'), 'text/plain') }, `Chhute hue (${report.skipped.length}) aur warnings (${report.warnings.length}) download`));
    /** Ledgers: name,group,opening(Dr +, Cr -),gstin · Items: name,unit,hsn,gst,salePrice,purchasePrice,openingQty,openingRate */
    const importCsv = (kind) => async (file) => {
      const [, ...rows] = parseCsv(await readText(file));
      const failed = [];
      for (const r of rows) {
        const signed = (t) => (String(t).startsWith('-') ? -1 : 1) * (toPaise(String(t || 0).replace('-', '')) ?? 0);
        try {
          if (kind === 'ledgers') await api('POST', 'ledgers', { name: r[0], group: Object.hasOwn(GROUPS, r[1]) ? r[1] : 'Suspense A/c', opening: signed(r[2]), gstin: r[3] || '' });
          else await api('POST', 'items', { name: r[0], unit: r[1] || 'Nos', hsn: r[2] || '', gst: Number(r[3] || 0), salePrice: signed(r[4]), purchasePrice: signed(r[5]), openingQty: Number(r[6] || 0), openingRate: signed(r[7]) });
        } catch (err) { failed.push(`${r[0]}: ${err.message}`); }
      }
      await loadBooks();
      toast(`${rows.length - failed.length} import hue, ${failed.length} fail.`, failed.length ? 'bad' : 'ok');
      if (failed.length) download('import-errors.txt', failed.join('\n'), 'text/plain');
      render();
    };
    /** Budgets: name,ledger,from,to,amount (dates YYYY-MM-DD or DD-MM-YYYY) */
    const importBudgets = async (file) => {
      const [, ...rows] = parseCsv(await readText(file));
      const iso = (d = '') => (/^\d{4}-/.test(d) ? d : d.split(/[-/]/).reverse().join('-'));
      const failed = [];
      for (const [name, ledgerName, from, to, value] of rows) {
        try {
          const found = state.ledgers.find((l) => l.name.toLowerCase() === String(ledgerName).trim().toLowerCase());
          const paise = toPaise(value || '0');
          if (!found || paise === null) throw new Error('ledger ya amount galat');
          await api('POST', 'masters', { kind: 'budget', name, data: { ledgerId: found.id, from: iso(from), to: iso(to), amount: paise } });
        } catch (err) { failed.push(`${name}: ${err.message}`); }
      }
      await loadBooks();
      toast(`${rows.length - failed.length} budget import hue, ${failed.length} fail.`, failed.length ? 'bad' : 'ok');
      if (failed.length) download('budget-errors.txt', failed.join('\n'), 'text/plain');
      render();
    };
    return [
      h('h3', {}, 'Export'),
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: () => json(`backup-${today()}.json`, snapshot()) }, 'Backup (JSON)'),
        h('button', { class: 'btn', onclick: () => download(`tally-${today()}.xml`, toTallyXml(snapshot()), 'application/xml') }, 'Tally XML export')),
      owner && [
        h('h3', {}, 'Tally se poora data (khali company me)'),
        h('ol', { class: 'muted small' },
          h('li', {}, 'TallyPrime me company kholein → Alt+E (Export) → Masters → Type: All Masters → Format: XML → Export.'),
          h('li', {}, 'Day Book kholein → Alt+F2 se poora period chunein (pehli entry se aaj tak) → Alt+E → Current → Format: XML.'),
          h('li', {}, 'Yahan Company Select / Create se nayi company banayein, phir dono XML ek saath chunein.'),
          h('li', {}, 'Tally ki .900 data files seedhe upload nahi hoti.')),
        xmlInput(),
        result(),
        h('h3', {}, 'Backup restore'),
        fileInput('Backup restore (JSON)', '.json', async (f) => restore(freshIds(JSON.parse(await readText(f))))),
      ],
      state.user.role !== 'viewer' && [
        h('h3', {}, 'Excel (CSV) import'),
        fileInput('Ledgers: name, group, opening (Cr me minus), gstin', '.csv', importCsv('ledgers')),
        fileInput('Budgets: budget name, ledger, se (date), tak (date), amount', '.csv', importBudgets),
        fileInput('Items: name, unit, hsn, gst%, sale rate, purchase rate, opening qty, opening rate', '.csv', importCsv('items')),
      ],
    ];
  }

  function audit() {
    if (!log) {
      api('GET', 'audit').then((d) => { log = d.rows; render(); }, (e) => toast(e.message, 'bad'));
      return h('p', {}, 'Load ho raha hai…');
    }
    return table([col('Samay'), col('User'), col('Kaam'), col('Details (badalne se pehle / bheja gaya)')], log.map((r) => [new Date(r.at * 1000).toLocaleString('en-IN'), r.email, r.action, h('details', {}, h('summary', {}, 'Dekhein'), h('code', {}, r.detail))]));
  }

  function calculator() {
    const out = h('p', { class: 'result' }, '');
    return [h('input', { class: 'calc', placeholder: '1250*18% + 40', oninput: (e) => (out.textContent = calculate(e.target.value) ?? '') }), out];
  }

  const LIST = [
    ['company', 'Company Select / Create', companies], ['banking', 'Bank Reconciliation', banking], ['cheques', 'Cheque Printing', cheques],
    ['einvoice', 'e-Invoice', () => gstPortal(eInvoice, 'einvoice', [['irn', 'IRN'], ['ackNo', 'Ack no.'], ['signedQr', 'Signed QR text']])],
    ['eway', 'e-Way Bill', () => gstPortal(eWay, 'ewaybill', [['vehicle', 'Vehicle no.'], ['distance', 'Distance km'], ['ewayNo', 'e-Way bill no.']])],
    ['gstr1', 'GSTR-1 File', gstr1], ['data', 'Import / Export / Backup', data], ['audit', 'Edit Log (Audit Trail)', audit], ['split', 'Split Company', split], ['calculator', 'Calculator', calculator],
  ];

  return {
    reset() { bank = ''; log = null; report = null; },
    view(key) {
      if (key !== 'audit') log = null;
      const found = LIST.find(([k]) => k === key);
      if (!found) return [h('h2', {}, 'Utilities'), h('div', { class: 'menu' }, LIST.map(([k, label]) => h('a', { class: 'menu-item', href: `#tools/${k}` }, label)))];
      return [h('a', { href: '#tools' }, '← Utilities'), h('h2', {}, found[1]), found[2]()];
    },
  };
}
