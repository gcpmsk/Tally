import { checkPayHead } from './books.js';
/**
 * Tally XML ⇄ Bahi Khata data. Tally writes debit amounts as NEGATIVE numbers,
 * this app stores debit as positive, so signs are flipped both ways.
 * No DOM needed: the small parser below also runs in Node tests.
 */
import { DOC_TYPES, GROUPS, GSTIN_PATTERN, INVOICE_KINDS, VOUCHER_TYPES, numberOf, priceName } from './books.js';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
// Tally marks its reserved words with control characters ("&#4; Primary"); drop them.
const decode = (s) => s
  .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] !== '#') return ENTITIES[e] ?? m;
    const code = Number(e[1] === 'x' || e[1] === 'X' ? `0${e.slice(1)}` : e.slice(1));
    return code < 32 || code > 0x10ffff ? '' : String.fromCodePoint(code);
  })
  .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');

export function parseXml(xml) {
  const root = { tag: '', attrs: {}, kids: [], text: '' };
  const stack = [root];
  const token = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<[?!][^>]*>|<(\/?)([^\s/>]+)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>|([^<]+)/g;
  for (const [, cdata, close, tag, attrs, empty, text] of xml.matchAll(token)) {
    const top = stack.at(-1);
    if (cdata !== undefined) top.text += cdata;
    else if (text !== undefined) { if (text.trim()) top.text += decode(text).trim(); } else if (!tag) continue;
    else if (close) {
      if (top.tag !== tag.toUpperCase()) throw new Error('XML file adhoori ya kharab hai.');
      stack.pop();
    } else {
      const node = { tag: tag.toUpperCase(), attrs: {}, kids: [], text: '' };
      for (const [, key, a, b] of attrs.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.attrs[key.toUpperCase()] = decode(a ?? b).trim();
      top.kids.push(node);
      if (!empty) stack.push(node);
    }
  }
  if (stack.length !== 1 || !root.kids.length) throw new Error('XML file adhoori ya kharab hai.');
  return root;
}

const kid = (n, tag) => n?.kids.find((c) => c.tag === tag);
const val = (n, ...tags) => {
  for (const tag of tags) {
    const text = kid(n, tag)?.text.trim();
    if (text) return text;
  }
  return '';
};
/** Tally writes many empty "X.LIST" blocks, so only those with content count. */
const lists = (n, ...tags) => (n ? n.kids.filter((c) => tags.includes(c.tag) && c.kids.length) : []);
const deep = (n, tag, out = []) => {
  for (const c of n.kids) {
    if (c.tag === tag) out.push(c);
    deep(c, tag, out);
  }
  return out;
};
const deepVal = (n, tag) => deep(n, tag).map((c) => c.text.trim()).filter(Boolean).at(-1) ?? '';
const nameOf = (n) => n.attrs.NAME || val(n, 'NAME') || kid(kid(kid(n, 'LANGUAGENAME.LIST'), 'NAME.LIST'), 'NAME')?.text.trim() || '';

/** "1,234.50", "100.00/Nos", "(-)3 Nos", "-$10 @ 83 = -830.00" → number */
const num = (text) => {
  const s = String(text ?? '').split('=').at(-1).replace(/,/g, '');
  const n = Number(s.match(/\d+(\.\d+)?/)?.[0] ?? 0);
  return s.includes('-') ? -n : n;
};
const paise = (text) => Math.round(num(text) * 100) || 0;
const round3 = (n) => Math.round(n * 1000) / 1000;
const isoDate = (d) => (/^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : '');
const meaningful = (s) => (/^(|primary|not applicable|any|end of list)$/i.test(s.trim()) ? '' : s.trim());
const godownName = (s) => (/^main location$/i.test(s) ? '' : meaningful(s).slice(0, 60));
const batchName = (s) => (/^primary batch$/i.test(s) ? '' : meaningful(s).slice(0, 40));
const yes = (n, tag) => /^yes$/i.test(val(n, tag));

const GROUP_ALIASES = { 'Bank OCC A/c': 'Bank OD A/c', 'Bank OD Accounts': 'Bank OD A/c', 'Loans (Liability)': 'Loans', 'Direct Expense': 'Direct Expenses', 'Indirect Expense': 'Indirect Expenses', 'Direct Income': 'Direct Incomes', 'Indirect Income': 'Indirect Incomes', 'Stock-in-Hand': 'Current Assets', 'Income (Direct)': 'Direct Incomes', 'Income (Indirect)': 'Indirect Incomes', 'Expenses (Direct)': 'Direct Expenses', 'Expenses (Indirect)': 'Indirect Expenses', 'Retained Earnings': 'Reserves & Surplus', 'Deposits (Assets)': 'Deposits (Asset)', 'Misc. Expenses (ASSET)': 'Misc. Expenses (Asset)', 'Loans & Advances (Asset)': 'Loans & Advances (Asset)' };
const TYPE_ALIASES = { 'manufacturing journal': 'Stock Journal', payroll: 'Journal' };
const ALL_TYPES = [...VOUCHER_TYPES, ...Object.keys(DOC_TYPES)];
const MASTER_TAGS = new Set(['GROUP', 'LEDGER', 'STOCKGROUP', 'STOCKCATEGORY', 'UNIT', 'GODOWN', 'COSTCATEGORY', 'COSTCENTRE', 'CURRENCY', 'VOUCHERTYPE', 'STOCKITEM', 'VOUCHER', 'BUDGET', 'PAYHEAD']);

/**
 * @param sources one XML string or many (Masters and Day Book exports together)
 * @returns { data, skipped, warnings, tallyClosing }
 */
export function fromTallyXml(sources, newId = () => crypto.randomUUID()) {
  const found = new Map([...MASTER_TAGS].map((t) => [t, []]));
  const walk = (n) => {
    for (const c of n.kids) {
      if (MASTER_TAGS.has(c.tag) && c.kids.length) found.get(c.tag).push(c);
      else walk(c);
    }
  };
  for (const xml of [sources].flat()) walk(parseXml(xml));
  const nodes = (tag) => found.get(tag);
  const skipped = [];
  const warnings = [];
  const tallyClosing = [];

  const masters = new Map();
  const taken = new Set();
  const master = (kind, name, data = {}) => {
    const full = String(name).trim();
    if (!full) return;
    const key = `${kind}|${full.toLowerCase()}`;
    const old = masters.get(key);
    if (old) return void Object.assign(old.data, data);
    // Names are limited to 120 letters; keep two long ones from becoming the same.
    let clean = full.slice(0, 120);
    for (let i = 2; taken.has(`${kind}|${clean.toLowerCase()}`); i += 1) clean = `${full.slice(0, 112)} (${i})`;
    taken.add(`${kind}|${clean.toLowerCase()}`);
    masters.set(key, { id: newId(), kind, name: clean, data });
  };

  /* ── groups and ledgers ── */
  const parents = new Map(nodes('GROUP').map((g) => [nameOf(g).toLowerCase(), val(g, 'PARENT')]));
  const base = new Map(Object.keys(GROUPS).map((g) => [g.toLowerCase(), g]));
  for (const [alias, g] of Object.entries(GROUP_ALIASES)) base.set(alias.toLowerCase(), g);
  const resolve = (group) => {
    for (let g = group, i = 0; g && i < 30; g = parents.get(g.toLowerCase()), i += 1) {
      if (base.has(g.toLowerCase())) return base.get(g.toLowerCase());
    }
    return 'Suspense A/c';
  };
  for (const g of nodes('GROUP')) if (!base.has(nameOf(g).toLowerCase())) master('group', nameOf(g), { under: resolve(nameOf(g)) });

  const ledgers = new Map();
  const taxHead = new Map();
  const extras = new Map();
  const ledger = (name, group = 'Suspense A/c') => {
    const key = name.trim().toLowerCase();
    let row = ledgers.get(key);
    if (!row) {
      row = { id: newId(), name: name.trim().slice(0, 200), group, opening: 0, gstin: '', address: '' };
      ledgers.set(key, row);
    }
    return row;
  };
  const headOf = (text) => (/igst|integrated/i.test(text) ? 'igst' : /sgst|utgst|state tax|ut tax/i.test(text) ? 'sgst' : /cgst|central tax/i.test(text) ? 'cgst' : '');
  for (const node of nodes('LEDGER')) {
    const name = nameOf(node);
    if (!name) continue;
    const parent = meaningful(val(node, 'PARENT'));
    const opening = -paise(val(node, 'OPENINGBALANCE')) || 0;
    const isPl = /^profit & loss a\/c$/i.test(name);
    if (isPl && !opening) continue;
    const mail = lists(node, 'LEDMAILINGDETAILS.LIST').at(-1);
    const gstin = (val(node, 'PARTYGSTIN') || deepVal(node, 'GSTIN')).toUpperCase();
    const address = deep(node, 'ADDRESS').map((a) => a.text.trim()).filter(Boolean);
    const row = ledger(name);
    Object.assign(row, {
      group: isPl ? 'Reserves & Surplus' : resolve(parent), opening,
      gstin: GSTIN_PATTERN.test(gstin) ? gstin : '',
      address: [...new Set([...address, val(mail, 'STATE') || val(node, 'LEDSTATENAME'), val(mail, 'PINCODE') || val(node, 'PINCODE')])].filter(Boolean).join(', ').slice(0, 300),
    });
    const head = headOf(`${val(node, 'GSTDUTYHEAD')}`) || (row.group === 'Duties & Taxes' ? headOf(name) : '');
    if (head) taxHead.set(row.id, head);
    const data = {
      subGroup: parent && !base.has(parent.toLowerCase()) ? parent.slice(0, 120) : '',
      pan: val(node, 'INCOMETAXNUMBER'), phone: val(node, 'LEDGERMOBILE', 'LEDGERPHONE') || deepVal(node, 'PHONENUMBER'), email: val(node, 'EMAIL'),
      creditDays: Math.abs(num(val(node, 'BILLCREDITPERIOD'))), creditLimit: Math.abs(paise(val(node, 'CREDITLIMIT'))),
      account: val(node, 'BANKDETAILS') || deepVal(node, 'ACCOUNTNUMBER'), ifsc: val(node, 'IFSCODE') || deepVal(node, 'IFSCODE'),
      bank: val(node, 'BANKINGCONFIGBANK', 'BANKBRANCHNAME'), interest: Math.abs(num(deepVal(node, 'INTERESTRATE'))),
      openBills: lists(node, 'BILLALLOCATIONS.LIST').map((b) => ({ ref: val(b, 'NAME'), date: isoDate(val(b, 'BILLDATE')), amount: -paise(val(b, 'OPENINGBALANCE')) || 0 })).filter((b) => b.amount),
    };
    const kept = Object.fromEntries(Object.entries(data).filter(([, v]) => (Array.isArray(v) ? v.length : v)));
    if (Object.keys(kept).length) extras.set(row.id, kept);
    if (kid(node, 'CLOSINGBALANCE')) tallyClosing.push({ id: row.id, name: row.name, closing: -paise(val(node, 'CLOSINGBALANCE')) || 0 });
  }

  /* ── other masters ── */
  for (const n of nodes('UNIT')) {
    const extra = val(n, 'ADDITIONALUNITS');
    master('unit', nameOf(n), { formal: val(n, 'ORIGINALNAME'), ...(extra && { base: extra, factor: num(val(n, 'CONVERSION')) }) });
  }
  for (const [tag, kind] of [['STOCKGROUP', 'stockgroup'], ['STOCKCATEGORY', 'stockcategory']]) for (const n of nodes(tag)) master(kind, nameOf(n), { under: meaningful(val(n, 'PARENT')) });
  for (const n of nodes('GODOWN')) if (godownName(nameOf(n))) master('godown', nameOf(n), { under: godownName(val(n, 'PARENT')), address: deep(n, 'ADDRESS').map((a) => a.text).join(', ').slice(0, 300) });
  for (const n of nodes('COSTCATEGORY')) master('costcategory', nameOf(n));
  for (const n of nodes('COSTCENTRE')) {
    const employee = yes(n, 'FORPAYROLL') && !yes(n, 'ISEMPLOYEEGROUP');
    if (employee) {
      master('employee', nameOf(n), { code: val(n, 'MAILINGNAME'), designation: val(n, 'DESIGNATION'), joined: isoDate(val(n, 'DATEOFJOIN', 'DATEOFJOINING')), pan: val(n, 'PANNUMBER', 'INCOMETAXNUMBER'), uan: val(n, 'UANNUMBER'), bank: val(n, 'BANKACCOUNTNUMBER', 'BANKDETAILS') });
    } else master('costcentre', nameOf(n), { category: val(n, 'CATEGORY') });
  }
  if (masters.size && [...masters.values()].some((m) => m.kind === 'employee')) warnings.push('Employee aa gaye, par salary (basic/HRA) Employee master me ek baar check karke daalein.');
  for (const n of nodes('CURRENCY')) {
    const code = val(n, 'ISOCURRENCYCODE') || val(n, 'MAILINGNAME') || nameOf(n);
    if (!/^(inr|₹|rs\.?|rupees)$/i.test(code)) master('currency', code, { symbol: nameOf(n), rate: 0 });
  }
  const voucherTypes = new Map(nodes('VOUCHERTYPE').map((n) => [nameOf(n).toLowerCase(), val(n, 'PARENT')]));
  for (const n of nodes('VOUCHERTYPE')) if (!ALL_TYPES.includes(nameOf(n))) master('vouchertype', nameOf(n), { parent: val(n, 'PARENT') });
  for (const n of nodes('BUDGET')) {
    const periods = lists(n, 'BUDGETPERIODS.LIST', 'BUDGETPERIOD.LIST');
    for (const period of periods.length ? periods : [n]) {
      const from = isoDate(val(period, 'FROMDATE', 'STARTINGFROM'));
      const to = isoDate(val(period, 'TODATE', 'ENDINGAT'));
      const targets = lists(period, 'LEDGERBUDGETS.LIST', 'GROUPBUDGETS.LIST', 'BUDGETALLOCATIONS.LIST');
      for (const target of targets.length ? targets : [period]) {
        const group = val(target, 'GROUPNAME');
        const name = val(target, 'LEDGERNAME') || group;
        const ledgerId = group ? `group:${group}` : ledgers.get(name.toLowerCase())?.id;
        const amount = Math.abs(paise(val(target, 'AMOUNT', 'BUDGETAMOUNT')));
        if (!ledgerId || !amount || !from || !to || from > to) {
          warnings.push(`Budget ${nameOf(n)}: check ledger, dates and amount.`);
          continue;
        }
        const suffix = targets.length > 1 || periods.length > 1 ? ` / ${name} / ${from}` : '';
        master('budget', nameOf(n) + suffix, { ledgerId, amount, from, to });
      }
    }
  }
  for (const n of nodes('PAYHEAD')) {
    const data = { type: /deduct/i.test(val(n, 'PAYHEADTYPE')) ? 'deduction' : 'earning',
      calc: val(n, 'CALCULATIONTYPE').toLowerCase() || 'flat', rule: val(n, 'RULE'),
      employee: val(n, 'EMPLOYEENAME'), value: num(val(n, 'RATE', 'VALUE')) };
    if (['flat', 'percent', 'slab', 'formula', 'overtime'].includes(data.calc) && checkPayHead(data)) master('payhead', nameOf(n), data);
    else warnings.push(`Unsupported pay head: ${nameOf(n)}`);
  }
  const attendance = new Map();

  /* ── stock items ── */
  const items = new Map();
  const item = (name) => {
    const key = name.trim().toLowerCase();
    if (!items.has(key)) items.set(key, { id: newId(), name: name.trim().slice(0, 200), unit: 'Nos', hsn: '', gst: 0, salePrice: 0, purchasePrice: 0, openingQty: 0, openingRate: 0, reorder: 0, stockGroup: '', godown: '', barcode: '' });
    return items.get(key);
  };
  const boms = [];
  const prices = [];
  for (const node of nodes('STOCKITEM')) {
    if (!nameOf(node)) continue;
    const row = item(nameOf(node));
    const qty = round3(num(val(node, 'OPENINGBALANCE')));
    const value = Math.abs(paise(val(node, 'OPENINGVALUE')));
    const rates = deep(node, 'RATEDETAILS.LIST').map((r) => [val(r, 'GSTRATEDUTYHEAD'), num(val(r, 'GSTRATE'))]).filter(([, r]) => r > 0);
    const igst = rates.filter(([h]) => headOf(h) === 'igst').at(-1)?.[1];
    const cgst = rates.filter(([h]) => headOf(h) === 'cgst').at(-1)?.[1];
    const cess = rates.filter(([h]) => /^cess$/i.test(h)).at(-1)?.[1];
    if (cess) row.cessRate = cess;
    const price = (tag) => Math.abs(paise(val(lists(node, tag).at(-1), 'RATE')));
    Object.assign(row, {
      unit: (meaningful(val(node, 'BASEUNITS')) || 'Nos').slice(0, 20),
      stockGroup: meaningful(val(node, 'PARENT')).slice(0, 120),
      hsn: deepVal(node, 'HSNCODE').slice(0, 8),
      gst: Math.min(100, igst ?? (cgst ? cgst * 2 : 0)),
      openingQty: qty,
      openingRate: qty && value ? Math.round(value / Math.abs(qty)) : Math.abs(paise(val(node, 'OPENINGRATE'))),
      salePrice: price('STANDARDPRICELIST.LIST'),
      purchasePrice: price('STANDARDCOSTLIST.LIST'),
    });
    const lots = lists(node, 'BATCHALLOCATIONS.LIST').map((b) => ({ godown: godownName(val(b, 'GODOWNNAME')), batch: batchName(val(b, 'BATCHNAME')), qty: round3(num(val(b, 'OPENINGBALANCE'))), expiry: '' })).filter((l) => l.qty);
    if (lots.some((l) => l.godown || l.batch)) {
      const rest = round3(qty - lots.reduce((t, l) => t + l.qty, 0));
      if (rest) lots.push({ godown: '', batch: '', qty: rest, expiry: '' });
      row.openingLots = lots;
    }
    for (const bom of lists(node, 'MULTICOMPONENTLIST.LIST')) boms.push({ row, bom });
    for (const level of deep(node, 'FULLPRICELIST.LIST').concat(deep(node, 'PRICELEVELLIST.LIST').filter((p) => val(p, 'PRICELEVEL')))) {
      for (const slab of val(level, 'PRICELEVEL') ? lists(level, 'PRICELEVELLIST.LIST') : []) {
        prices.push({ row, level: val(level, 'PRICELEVEL'), from: isoDate(val(slab, 'DATE') || val(level, 'DATE')), minQty: Math.abs(num(val(slab, 'STARTINGFROM'))) || 0,
          rate: Math.abs(paise(val(slab, 'RATE'))), disc: Math.abs(num(val(slab, 'DISCOUNT'))) });
      }
    }
  }
  for (const p of prices) {
    // The first date of a level applies from the beginning; later ones are revisions.
    const first = prices.every((o) => o.row !== p.row || o.level !== p.level || !o.from || o.from >= p.from);
    const data = { level: p.level, itemId: p.row.id, rate: p.rate, disc: p.disc, from: first ? '' : p.from, minQty: p.minQty };
    master('pricelist', priceName(data, p.row.name), data);
  }
  for (const { row, bom } of boms) {
    const data = { itemId: row.id, qty: Math.abs(num(val(bom, 'COMPONENTBASICQTY'))) || 1 };
    lists(bom, 'MULTICOMPONENTITEMLIST.LIST').forEach((c, i) => {
      data[`c${i + 1}`] = item(val(c, 'STOCKITEMNAME')).id;
      data[`q${i + 1}`] = Math.abs(num(val(c, 'ACTUALQTY')));
    });
    master('bom', `${val(bom, 'COMPONENTLISTNAME') || 'BOM'} · ${row.name}`, data);
  }

  /* ── vouchers ── */
  const typeOf = (raw) => {
    for (let t = raw, i = 0; t && i < 10; t = voucherTypes.get(t.toLowerCase()), i += 1) {
      const known = TYPE_ALIASES[t.toLowerCase()] ?? ALL_TYPES.find((x) => x.toLowerCase() === t.toLowerCase());
      if (known) return known;
      if (voucherTypes.get(t.toLowerCase())?.toLowerCase() === t.toLowerCase()) break;
    }
    return [...ALL_TYPES].sort((a, b) => b.length - a.length).find((t) => raw.toLowerCase().includes(t.toLowerCase()));
  };

  /** Tally's billed quantity, only when it is not the same as the actual one. */
  const billedQty = (source, inv) => {
    const [actual, billed] = ['ACTUALQTY', 'BILLEDQTY'].map((k) => val(source, k) || val(inv, k)).map((t) => t && Math.abs(round3(num(t))));
    return actual !== '' && billed !== '' && actual !== billed ? { billed } : {};
  };

  const stockLines = (node) => {
    const out = [];
    for (const inv of lists(node, 'ALLINVENTORYENTRIES.LIST', 'INVENTORYENTRIES.LIST', 'INVENTORYENTRIESIN.LIST', 'INVENTORYENTRIESOUT.LIST')) {
      const name = val(inv, 'STOCKITEMNAME');
      if (!name) continue;
      const row = item(name);
      const dir = inv.tag === 'INVENTORYENTRIESIN.LIST' ? 'in' : inv.tag === 'INVENTORYENTRIESOUT.LIST' ? 'out' : yes(inv, 'ISDEEMEDPOSITIVE') ? 'in' : 'out';
      const batches = lists(inv, 'BATCHALLOCATIONS.LIST');
      const parts = batches.length ? batches : [inv];
      for (const part of parts) {
        const source = parts.length > 1 ? part : inv;
        out.push({
          itemId: row.id, name: row.name, hsn: row.hsn, unit: row.unit, gst: row.gst, dir,
          qty: Math.abs(round3(num(val(source, 'ACTUALQTY', 'BILLEDQTY') || val(inv, 'ACTUALQTY', 'BILLEDQTY')))),
          ...billedQty(source, inv),
          rate: Math.abs(paise(val(inv, 'RATE'))), disc: Math.abs(num(val(inv, 'DISCOUNT'))), amount: Math.abs(paise(val(source, 'AMOUNT'))),
          godown: godownName(val(part, 'GODOWNNAME')), batch: batchName(val(part, 'BATCHNAME')), expiry: isoDate(val(part, 'EXPIRYPERIOD')),
          track: meaningful(val(part, 'TRACKINGNUMBER')), order: meaningful(val(part, 'ORDERNO')),
        });
      }
    }
    return out;
  };

  const vouchers = [];
  const trackNotes = new Map();
  const pending = [];
  const counters = new Map();
  for (const node of nodes('VOUCHER')) {
    const rawType = val(node, 'VOUCHERTYPENAME') || node.attrs.VCHTYPE || '';
    const d = isoDate(val(node, 'DATE'));
    const voucherNo = val(node, 'VOUCHERNUMBER').slice(0, 60);
    const skip = (why) => skipped.push(`${rawType} | ${d} | ${voucherNo} | ${why}`);
    if (yes(node, 'ISCANCELLED') || yes(node, 'ISDELETED')) { skip('cancelled'); continue; }
    if (d && /^attendance$/i.test(rawType)) {
      const month = d.slice(0, 7);
      if (!attendance.has(month)) attendance.set(month, { days: Object.create(null), ot: Object.create(null), leaves: Object.create(null), production: Object.create(null) });
      const sheet = attendance.get(month);
      for (const row of lists(node, 'ATTENDANCEENTRIES.LIST', 'ATTENDANCEALLOCATIONS.LIST')) {
        const employee = val(row, 'NAME', 'EMPLOYEENAME', 'COSTCENTRENAME');
        const label = val(row, 'ATTENDANCETYPE', 'ATTENDANCETYPENAME');
        const qty = num(val(row, 'ATTENDANCEVALUE', 'VALUE'));
        if (!employee || !label || qty < 0) continue;
        sheet.days[employee] ??= 0;
        if (/^(present|days present|paid days)$/i.test(label)) sheet.days[employee] += qty;
        else if (/^(overtime|ot)$/i.test(label)) sheet.ot[employee] = (sheet.ot[employee] || 0) + qty;
        else {
          const bucket = /leave|absent/i.test(label) ? sheet.leaves : sheet.production;
          const values = bucket[employee] ??= Object.create(null);
          values[label] = (values[label] || 0) + qty;
        }
      }
      if (Object.keys(sheet.days).length) master('attendance', month, sheet);
      else skip('attendance rows missing');
      continue;
    }
    const type = typeOf(rawType);
    if (!type) { skip('ye voucher type support nahi hai'); continue; }
    if (!d) { skip('tarikh nahi mili'); continue; }
    const next = (counters.get(type) ?? 0) + 1;
    counters.set(type, next);
    const v = { id: newId(), type, date: d, number: Number(voucherNo.match(/\d{1,12}(?!.*\d)/)?.[0]) || next, narration: val(node, 'NARRATION').slice(0, 2000), entries: [], meta: {} };
    Object.assign(v.meta, Object.fromEntries(Object.entries({
      voucherNo, voucherType: rawType !== type ? rawType : '', reference: val(node, 'REFERENCE'), refDate: isoDate(val(node, 'REFERENCEDATE')),
      optional: yes(node, 'ISOPTIONAL'), postDated: yes(node, 'ISPOSTDATED'), irn: val(node, 'IRN'), ackNo: val(node, 'IRNACKNO'),
    }).filter(([, x]) => x)));
    const stock = stockLines(node);
    const partyName = val(node, 'PARTYLEDGERNAME', 'PARTYNAME');

    if (Object.hasOwn(DOC_TYPES, type)) {
      if (!stock.length) { skip('koi stock item nahi'); continue; }
      const partyId = partyName ? ledgers.get(partyName.toLowerCase())?.id ?? '' : '';
      v.doc = { partyId, ref: (stock.find((l) => l.order)?.order || voucherNo).slice(0, 40), lines: stock.map(({ itemId, name, qty, rate, dir, godown, batch, expiry }) => ({ itemId, name, qty, rate, dir, godown, batch, expiry })) };
      if (type === 'Delivery Note' || type === 'Receipt Note') for (const l of stock) trackNotes.set(`${type}|${l.track || voucherNo}`, v.id);
      vouchers.push(v);
      continue;
    }

    let lines = lists(node, 'ALLLEDGERENTRIES.LIST');
    if (!lines.length) lines = lists(node, 'LEDGERENTRIES.LIST');
    const amountOf = (l) => -paise(val(l, 'AMOUNT')) || 0;
    // Item invoices keep the sales / purchase ledger under each inventory entry.
    if (lines.reduce((t, l) => t + amountOf(l), 0) !== 0) {
      lines = lines.concat(lists(node, 'ALLINVENTORYENTRIES.LIST', 'INVENTORYENTRIES.LIST').flatMap((i) => lists(i, 'ACCOUNTINGALLOCATIONS.LIST')));
    }
    const bills = [];
    const costs = [];
    for (const l of lines) {
      const name = val(l, 'LEDGERNAME');
      const amount = amountOf(l);
      if (!name || !amount) continue;
      const ledgerId = ledger(name).id;
      const same = v.entries.find((e) => e.ledgerId === ledgerId && Math.sign(e.amount) === Math.sign(amount));
      if (same) same.amount += amount;
      else v.entries.push({ ledgerId, amount });
      for (const b of lists(l, 'BILLALLOCATIONS.LIST')) bills.push({ ledgerId, ref: val(b, 'NAME'), type: val(b, 'BILLTYPE'), amount: -paise(val(b, 'AMOUNT')) || 0 });
      const centres = lists(l, 'CATEGORYALLOCATIONS.LIST').flatMap((c) => lists(c, 'COSTCENTREALLOCATIONS.LIST')).concat(lists(l, 'COSTCENTREALLOCATIONS.LIST'));
      for (const c of centres) costs.push({ ledgerId, centre: val(c, 'NAME'), amount: -paise(val(c, 'AMOUNT')) || 0 });
      for (const b of lists(l, 'BANKALLOCATIONS.LIST')) {
        const cheque = val(b, 'INSTRUMENTNUMBER');
        const cleared = isoDate(val(b, 'BANKERSDATE'));
        if (cheque) v.meta.chequeNo = cheque;
        if (cleared) v.meta.bankDate = cleared;
      }
    }
    if (v.entries.length < 2 || v.entries.reduce((t, e) => t + e.amount, 0) !== 0) { skip(v.entries.length ? 'Dr/Cr barabar nahi' : 'amount zero / entry nahi'); continue; }
    if (bills.length) Object.assign(v.meta, { bills, billRef: bills[0].ref });
    if (costs.length) Object.assign(v.meta, { costs, costCentre: costs[0].centre });
    vouchers.push(v);

    const kindKey = Object.keys(INVOICE_KINDS).find((k) => INVOICE_KINDS[k].type === type);
    if (kindKey && stock.length) pending.push({ v, kindKey, stock, partyName });
    else if (stock.length) warnings.push(`${type} ${voucherNo} (${d}): item lines stock me nahi gine gaye.`);
  }

  /* Item invoices: GST comes from the tax ledgers actually posted in the voucher. */
  const byId = new Map([...ledgers.values()].map((l) => [l.id, l]));
  for (const { v, kindKey, stock, partyName } of pending) {
    const kind = INVOICE_KINDS[kindKey];
    const side = kind.partyDr ? 1 : -1;
    const partyLedger = (partyName && ledgers.get(partyName.toLowerCase())) || byId.get(v.entries.find((e) => Math.sign(e.amount) === side)?.ledgerId);
    if (!partyLedger) continue;
    const total = Math.abs(v.entries.filter((e) => e.ledgerId === partyLedger.id).reduce((t, e) => t + e.amount, 0));
    const lines = stock.map(({ track, order, dir, amount, ...l }) => {
      const note = track && trackNotes.get(`${kind.stock < 0 ? 'Delivery Note' : 'Receipt Note'}|${track}`);
      return { ...l, taxable: amount, cgst: 0, sgst: 0, igst: 0, ...(note && { tracked: note }) };
    });
    const taxable = lines.reduce((t, l) => t + l.taxable, 0);
    const tax = { cgst: 0, sgst: 0, igst: 0 };
    const posted = {};
    const charges = [];
    let goods = null;
    for (const e of v.entries) {
      const head = taxHead.get(e.ledgerId) || (/gst|tax/i.test(byId.get(e.ledgerId).name) ? headOf(byId.get(e.ledgerId).name) : '');
      if (head) {
        tax[head] += -side * e.amount;
        posted[head] ??= e.ledgerId;
      } else if (e.ledgerId === partyLedger.id) continue;
      else if (byId.get(e.ledgerId).group !== kind.group) charges.push({ ...e });
      else if (!goods || Math.abs(e.amount) > Math.abs(goods.amount)) goods = e;
    }
    if (goods) posted.goods = goods.ledgerId;
    for (const head of Object.keys(tax)) {
      const weights = lines.map((l) => l.taxable * (l.gst || 0));
      const use = weights.some(Boolean) ? weights : lines.map((l) => l.taxable);
      const sum = use.reduce((a, b) => a + b, 0);
      let left = tax[head];
      lines.forEach((l, i) => {
        l[head] = i === lines.length - 1 || !sum ? left : Math.round((tax[head] * use[i]) / sum);
        left -= l[head];
      });
    }
    // A bill that charged no tax must not gain it when altered.
    if (!tax.cgst && !tax.sgst && !tax.igst) for (const l of lines) l.gst = 0;
    for (const l of lines) if (!l.gst && l.taxable) l.gst = Math.min(100, Math.round(((l.cgst + l.sgst + l.igst) * 100) / l.taxable));
    const allTracked = lines.every((l) => l.tracked);
    v.invoice = {
      kind: kindKey, imported: true, ledgers: posted, charges, party: { id: partyLedger.id, name: partyLedger.name, gstin: partyLedger.gstin, address: partyLedger.address },
      ref: (v.meta.reference || v.meta.voucherNo || '').slice(0, 40), tracking: allTracked ? lines[0].tracked : '', interstate: tax.igst !== 0, lines,
      taxable, ...tax, total, roundOff: total - taxable - tax.cgst - tax.sgst - tax.igst,
    };
  }

  const gstOnly = vouchers.filter((v) => !v.invoice && ['Sales', 'Purchase', 'Credit Note', 'Debit Note'].includes(v.type) && v.entries.some((e) => taxHead.has(e.ledgerId))).length;
  if (gstOnly) warnings.push(`${gstOnly} voucher me GST hai par stock item nahi — ledger balance sahi hai, par GST report me ye nahi ginenge.`);
  const stockLedgers = [...ledgers.values()].filter((l) => l.opening && /stock.in.hand/i.test(val(nodes('LEDGER').find((n) => nameOf(n).toLowerCase() === l.name.toLowerCase()), 'PARENT')));
  if (stockLedgers.length && [...items.values()].some((i) => i.openingQty)) warnings.push(`Stock-in-Hand ledger (${stockLedgers.map((l) => l.name).join(', ')}) aur item opening stock dono hain — Balance Sheet me stock do baar na gine, jaanch lein.`);
  for (const [id, data] of extras) master('ledgerx', id, data);
  return {
    data: { ledgers: [...ledgers.values()], items: [...items.values()], masters: [...masters.values()], vouchers },
    skipped, warnings, tallyClosing,
  };
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const amount = (p) => (-p / 100).toFixed(2);

const OUT_GROUPS = { Loans: 'Loans (Liability)', 'Misc. Expenses (Asset)': 'Misc. Expenses (ASSET)', 'Deposits (Asset)': 'Deposits (Asset)', 'Bank OD A/c': 'Bank OD A/c', 'Branch / Divisions': 'Branch / Divisions' };
const fixed = (p) => (p / 100).toFixed(2);
const tag = (name, value) => (value === '' || value === undefined || value === null ? '' : `<${name}>${esc(value)}</${name}>`);
const list = (name, body) => `<${name}.LIST>${body}</${name}.LIST>`;

const day = (d) => String(d ?? '').replaceAll('-', '');
const CATEGORY = 'Primary Cost Category';
const sum = (rows) => rows.reduce((t, r) => t + r.amount, 0);
/** Split `total` in the proportion of `rows`; the last row takes the odd paise. */
const share = (rows, total) => {
  const whole = sum(rows);
  let left = total;
  return rows.map((r, i) => {
    const part = i === rows.length - 1 ? left : Math.round((total * r.amount) / whole);
    left -= part;
    return { ...r, amount: part };
  });
};

/** Masters, accounting vouchers, item invoices and stock / order vouchers, in Tally's import format. */
export function toTallyXml({ ledgers, items, vouchers, masters = [] }, scope = 'all') {
  const ledger = new Map(ledgers.map((l) => [l.id, l]));
  const item = new Map(items.map((i) => [i.id, i]));
  const byId = new Map(vouchers.map((v) => [v.id, v]));
  const of = (kind) => masters.filter((m) => m.kind === kind);
  const msg = (body) => `<TALLYMESSAGE>${body}</TALLYMESSAGE>`;
  const master = (type, name, body) => msg(`<${type} NAME="${esc(name)}" ACTION="Create">${tag('NAME', name)}${body}</${type}>`);
  const extra = new Map(of('ledgerx').map((m) => [m.name, m.data]));
  const ordered = [...vouchers].sort((a, b) => a.date.localeCompare(b.date));
  const from = day(ordered[0]?.date || new Date().toISOString().slice(0, 10));
  const seen = new Set(ledgers.flatMap((l) => (extra.get(l.id)?.openBills ?? []).map((b) => `${l.id}|${b.ref}`)));
  const billWise = new Set();
  const costLedgers = new Set();
  const isParty = (l) => ['Sundry Debtors', 'Sundry Creditors'].includes(l?.group);
  const sameSide = (rows, e) => rows.filter((r) => Math.sign(r.amount) === Math.sign(e.amount));

  const billXml = (v, e) => {
    const mine = (v.meta?.bills ?? []).filter((b) => b.ledgerId === e.ledgerId);
    let rows = [mine, sameSide(mine, e)].find((r) => r.length && sum(r) === e.amount);
    if (!rows) {
      if (!isParty(ledger.get(e.ledgerId))) return '';
      const ref = (!v.meta?.bills && v.meta?.billRef) || v.invoice?.ref || (v.invoice ? `${v.type} #${numberOf(v)}` : '');
      rows = [{ ref, amount: e.amount }];
    }
    billWise.add(e.ledgerId);
    return rows.map((b) => {
      const key = `${e.ledgerId}|${b.ref}`;
      const type = b.type || (!b.ref ? 'On Account' : seen.has(key) ? 'Agst Ref' : 'New Ref');
      seen.add(key);
      return list('BILLALLOCATIONS', `${tag('NAME', b.ref)}<BILLTYPE>${esc(type)}</BILLTYPE><AMOUNT>${amount(b.amount)}</AMOUNT>`);
    }).join('');
  };
  const costXml = (v, e) => {
    let rows = sameSide((v.meta?.costs ?? []).filter((c) => c.ledgerId === e.ledgerId), e);
    const nature = GROUPS[ledger.get(e.ledgerId)?.group]?.nature;
    if (!v.meta?.costs && v.meta?.costCentre && (nature === 'income' || nature === 'expense')) rows = [{ centre: v.meta.costCentre, amount: e.amount }];
    if (!rows.length) return '';
    costLedgers.add(e.ledgerId);
    const groups = new Map();
    for (const r of share(rows, e.amount)) {
      const category = of('costcentre').find((m) => m.name === r.centre)?.data.category || CATEGORY;
      groups.set(category, [...(groups.get(category) ?? []), r]);
    }
    const sign = `<ISDEEMEDPOSITIVE>${e.amount > 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>`;
    return [...groups].map(([category, part]) => list('CATEGORYALLOCATIONS', `${tag('CATEGORY', category)}${sign}${part.map((r) => list('COSTCENTREALLOCATIONS', `${tag('NAME', r.centre)}<AMOUNT>${amount(r.amount)}</AMOUNT>`)).join('')}`)).join('');
  };
  const bankXml = (v, e) => {
    if (!['Bank Accounts', 'Bank OD A/c'].includes(ledger.get(e.ledgerId)?.group) || !(v.meta?.chequeNo || v.meta?.bankDate)) return '';
    return list('BANKALLOCATIONS', `<DATE>${day(v.date)}</DATE><INSTRUMENTDATE>${day(v.date)}</INSTRUMENTDATE>${tag('BANKERSDATE', day(v.meta.bankDate))}<TRANSACTIONTYPE>${v.meta.chequeNo ? 'Cheque' : 'Others'}</TRANSACTIONTYPE>${tag('INSTRUMENTNUMBER', v.meta.chequeNo)}<AMOUNT>${amount(e.amount)}</AMOUNT>`);
  };
  const entry = (name, e, v) => list(name, `${tag('LEDGERNAME', ledger.get(e.ledgerId)?.name)}<ISDEEMEDPOSITIVE>${e.amount > 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><AMOUNT>${amount(e.amount)}</AMOUNT>${billXml(v, e)}${costXml(v, e)}${bankXml(v, e)}`);

  /** One item line. `value` is signed the app's way: goods coming in are positive. */
  const stockLine = (name, line, value, incoming, extra = '', track = '') => {
    const unit = item.get(line.itemId)?.unit || line.unit || 'Nos';
    const qty = `<ACTUALQTY>${line.qty} ${esc(unit)}</ACTUALQTY><BILLEDQTY>${line.billed ?? line.qty} ${esc(unit)}</BILLEDQTY>`;
    const batch = list('BATCHALLOCATIONS', `${tag('GODOWNNAME', line.godown || 'Main Location')}${tag('BATCHNAME', line.batch || 'Primary Batch')}${tag('TRACKINGNUMBER', track)}${tag('EXPIRYPERIOD', line.expiry?.replaceAll('-', ''))}<AMOUNT>${amount(value)}</AMOUNT>${qty}`);
    return list(name, `${tag('STOCKITEMNAME', item.get(line.itemId)?.name || line.name)}<ISDEEMEDPOSITIVE>${incoming ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><RATE>${fixed(line.rate)}/${esc(unit)}</RATE>${line.disc ? `<DISCOUNT>${line.disc}</DISCOUNT>` : ''}<AMOUNT>${amount(value)}</AMOUNT>${qty}${batch}${extra}`);
  };

  const body = (v) => {
    if (v.doc) {
      const effect = DOC_TYPES[v.type];
      const note = v.type === 'Delivery Note' || v.type === 'Receipt Note';
      const lines = v.doc.lines.map((l) => {
        const incoming = effect === 'journal' ? l.dir === 'in' : effect === 'count' ? true : effect ? effect > 0 : /Purchase|Out Order/.test(v.type);
        const name = effect === 'journal' ? (incoming ? 'INVENTORYENTRIESIN' : 'INVENTORYENTRIESOUT') : 'ALLINVENTORYENTRIES';
        const value = Math.round(l.qty * (l.rate || 0)) * (incoming ? 1 : -1);
        return stockLine(name, { ...l, rate: l.rate || 0 }, value, incoming, '', note ? numberOf(v) : '');
      }).join('');
      return `${tag('PARTYLEDGERNAME', ledger.get(v.doc.partyId)?.name)}${tag('REFERENCE', v.doc.ref)}${lines}`;
    }
    if (!v.invoice) return v.entries.map((e) => entry('ALLLEDGERENTRIES', e, v)).join('');
    const inv = v.invoice;
    const kind = INVOICE_KINDS[inv.kind];
    const sign = kind.partyDr ? -1 : 1; // of the goods side: + is a debit
    const value = (l) => l.taxable - (l.addl || 0); // extra charges go out as their own ledger
    const goods = v.entries.find((e) => ledger.get(e.ledgerId)?.group === kind.group);
    const lines = inv.lines.map((l) => {
      const allocation = goods ? list('ACCOUNTINGALLOCATIONS', `${tag('LEDGERNAME', ledger.get(goods.ledgerId).name)}<ISDEEMEDPOSITIVE>${sign > 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><AMOUNT>${amount(sign * value(l))}</AMOUNT>${costXml(v, { ledgerId: goods.ledgerId, amount: sign * value(l) })}`) : '';
      const note = byId.get(l.tracked || inv.tracking);
      return stockLine('ALLINVENTORYENTRIES', l, sign * value(l), kind.stock > 0, allocation, note ? numberOf(note) : '');
    }).join('');
    // Whatever the item lines do not carry stays as an ordinary ledger entry.
    const rest = v.entries.map((e) => (e === goods ? { ...e, amount: e.amount - sign * inv.lines.reduce((t, l) => t + value(l), 0) } : e)).filter((e) => e.amount);
    return `${tag('PARTYLEDGERNAME', ledger.get(inv.party.id)?.name || inv.party.name)}${tag('REFERENCE', inv.ref)}<ISINVOICE>Yes</ISINVOICE>${rest.map((e) => entry('LEDGERENTRIES', e, v)).join('')}${lines}`;
  };

  const voucherRows = ordered.filter((v) => v.entries.length || v.doc).map((v) => msg(`<VOUCHER VCHTYPE="${esc(v.type)}" ACTION="Create"><DATE>${v.date.replaceAll('-', '')}</DATE>${tag('VOUCHERTYPENAME', of('vouchertype').some((t) => t.name === v.meta?.voucherType) ? v.meta.voucherType : v.type)}${tag('VOUCHERNUMBER', numberOf(v))}${tag('NARRATION', v.narration)}${v.meta?.optional ? '<ISOPTIONAL>Yes</ISOPTIONAL>' : ''}${v.meta?.postDated ? '<ISPOSTDATED>Yes</ISPOSTDATED>' : ''}${body(v)}</VOUCHER>`));
  const ledgerMore = (l) => {
    const x = extra.get(l.id) ?? {};
    const bills = (x.openBills ?? []).map((b) => list('BILLALLOCATIONS', `${tag('BILLDATE', day(b.date))}${tag('NAME', b.ref)}<OPENINGBALANCE>${amount(b.amount)}</OPENINGBALANCE>`)).join('');
    return `${(x.billWise ?? isParty(l)) || billWise.has(l.id) || bills ? '<ISBILLWISEON>Yes</ISBILLWISEON>' : ''}${costLedgers.has(l.id) ? '<ISCOSTCENTRESON>Yes</ISCOSTCENTRESON>' : ''}${tag('INCOMETAXNUMBER', x.pan)}${tag('LEDGERMOBILE', x.phone)}${tag('EMAIL', x.email)}${x.creditDays ? `<BILLCREDITPERIOD>${x.creditDays} Days</BILLCREDITPERIOD>` : ''}${x.creditLimit ? `<CREDITLIMIT>${fixed(x.creditLimit)}</CREDITLIMIT>` : ''}${tag('BANKINGCONFIGBANK', x.bank)}${tag('BANKDETAILS', x.account)}${tag('IFSCODE', x.ifsc)}${bills}`;
  };
  /** Price list, standard price / cost and BOM of one stock item. */
  const itemMore = (i) => {
    const rate = (p) => `<RATE>${fixed(p)}/${esc(i.unit)}</RATE>`;
    const standard = (name, p) => (p ? list(name, `<DATE>${from}</DATE>${rate(p)}`) : '');
    const levels = new Map();
    for (const { data: p } of of('pricelist').filter((m) => m.data.itemId === i.id)) {
      const key = `${p.level}|${p.from || ''}`;
      levels.set(key, [...(levels.get(key) ?? []), p]);
    }
    const prices = [...levels.values()].map((slabs) => {
      const date = `<DATE>${day(slabs[0].from) || from}</DATE>`;
      const quantity = (name, n) => (n ? `<${name}>${n} ${esc(i.unit)}</${name}>` : '');
      slabs.sort((x, y) => (x.minQty || 0) - (y.minQty || 0));
      return list('FULLPRICELIST', `${tag('PRICELEVEL', slabs[0].level)}${date}${slabs.map((p, n) => list('PRICELEVELLIST', `${date}${quantity('STARTINGFROM', p.minQty)}${quantity('ENDINGAT', slabs[n + 1]?.minQty)}${rate(p.rate || 0)}${tag('DISCOUNT', p.disc)}`)).join('')}`);
    }).join('');
    const boms = of('bom').filter((m) => m.data.itemId === i.id).map((m) => {
      const parts = Object.keys(m.data).filter((k) => /^c\d+$/.test(k) && item.has(m.data[k]) && Number(m.data[`q${k.slice(1)}`]) > 0).map((k) => {
        const c = item.get(m.data[k]);
        return list('MULTICOMPONENTITEMLIST', `<NATUREOFITEM>Component</NATUREOFITEM>${tag('STOCKITEMNAME', c.name)}<ACTUALQTY>${m.data[`q${k.slice(1)}`]} ${esc(c.unit)}</ACTUALQTY>`);
      }).join('');
      return list('MULTICOMPONENTLIST', `${tag('COMPONENTLISTNAME', m.name.replace(` · ${i.name}`, ''))}<COMPONENTBASICQTY>${m.data.qty || 1} ${esc(i.unit)}</COMPONENTBASICQTY>${parts}`);
    }).join('');
    return `${standard('STANDARDPRICELIST', i.salePrice)}${standard('STANDARDCOSTLIST', i.purchasePrice)}${prices}${boms}`;
  };
  const centre = (name, more) => master('COSTCENTRE', name, more);
  const units = [...new Set(items.map((i) => i.unit))];
  const unused = (kind, names) => [...new Set([...of(kind).map((m) => m.name), ...names.filter(Boolean)])];
  const rows = [
    ...of('group').map((g) => master('GROUP', g.name, tag('PARENT', OUT_GROUPS[g.data.under] || g.data.under))),
    ...ledgers.map((l) => master('LEDGER', l.name, `${tag('PARENT', OUT_GROUPS[l.group] || l.group)}<OPENINGBALANCE>${amount(l.opening)}</OPENINGBALANCE>${tag('PARTYGSTIN', l.gstin)}${l.address ? list('ADDRESS', tag('ADDRESS', l.address)) : ''}${ledgerMore(l)}`)),
    ...of('budget').map(({ name, data: b }) => master('BUDGET', name,
      tag('FROMDATE', day(b.from)) + tag('TODATE', day(b.to)) + tag('AMOUNT', (b.amount / 100).toFixed(2)) +
      (b.ledgerId?.startsWith('group:') ? tag('GROUPNAME', b.ledgerId.slice(6)) : tag('LEDGERNAME', ledger.get(b.ledgerId)?.name)))),
    ...of('payhead').map(({ name, data: d }) => master('PAYHEAD', name,
      tag('PAYHEADTYPE', d.type) + tag('CALCULATIONTYPE', d.calc) + tag('RATE', d.value) + tag('RULE', d.rule) + tag('EMPLOYEENAME', d.employee))),
    ...units.map((u) => master('UNIT', u, '<ISSIMPLEUNIT>Yes</ISSIMPLEUNIT>')),
    ...unused('stockgroup', items.map((i) => i.stockGroup)).map((n) => master('STOCKGROUP', n, tag('PARENT', of('stockgroup').find((m) => m.name === n)?.data.under))),
    ...unused('godown', items.flatMap((i) => [i.godown, ...(i.openingLots ?? []).map((l) => l.godown)])).map((n) => master('GODOWN', n, tag('PARENT', of('godown').find((m) => m.name === n)?.data.under))),
    ...items.map((i) => {
      const lots = (i.openingLots ?? []).map((l) => list('BATCHALLOCATIONS', `${tag('GODOWNNAME', l.godown || 'Main Location')}${tag('BATCHNAME', l.batch || 'Primary Batch')}<OPENINGBALANCE>${l.qty} ${esc(i.unit)}</OPENINGBALANCE>`)).join('');
      const rate = (head, value) => list('RATEDETAILS', `<GSTRATEDUTYHEAD>${head}</GSTRATEDUTYHEAD><GSTRATE>${value}</GSTRATE>`);
      const rates = rate('IGST', i.gst) + (i.cessRate ? rate('Cess', i.cessRate) : '');
      const gst = i.gst || i.hsn ? list('GSTDETAILS', `${tag('HSNCODE', i.hsn)}${list('STATEWISEDETAILS', rates)}`) : '';
      return master('STOCKITEM', i.name, `${tag('PARENT', i.stockGroup)}${tag('BASEUNITS', i.unit)}<OPENINGBALANCE>${i.openingQty} ${esc(i.unit)}</OPENINGBALANCE><OPENINGRATE>${fixed(i.openingRate)}/${esc(i.unit)}</OPENINGRATE><OPENINGVALUE>${amount(Math.round(i.openingQty * i.openingRate))}</OPENINGVALUE>${gst}${lots}${itemMore(i)}`);
    }),
    ...of('costcategory').map((c) => master('COSTCATEGORY', c.name, '')),
    ...[...new Set([...of('costcentre').map((c) => c.name), ...vouchers.flatMap((v) => [v.meta?.costCentre, ...(v.meta?.costs ?? []).map((c) => c.centre)]).filter(Boolean)])]
      .map((n) => centre(n, tag('CATEGORY', of('costcentre').find((c) => c.name === n)?.data.category || CATEGORY))),
    ...of('employee').map((e) => centre(e.name, `<CATEGORY>${CATEGORY}</CATEGORY><FORPAYROLL>Yes</FORPAYROLL><ISEMPLOYEEGROUP>No</ISEMPLOYEEGROUP>${tag('MAILINGNAME', e.data.code)}${tag('DESIGNATION', e.data.designation)}${tag('DATEOFJOIN', day(e.data.joined))}${tag('PANNUMBER', e.data.pan)}${tag('UANNUMBER', e.data.uan)}${tag('BANKACCOUNTNUMBER', e.data.bank)}`)),
    ...of('vouchertype').map((t) => master('VOUCHERTYPE', t.name, tag('PARENT', t.data.parent))),
    ...(scope === 'masters' ? [] : voucherRows),
  ];
  return `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>${scope === 'vouchers' ? 'Vouchers' : 'All Masters'}</REPORTNAME></REQUESTDESC><REQUESTDATA>\n${(scope === 'vouchers' ? voucherRows : rows).join('\n')}\n</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>\n`;
}
