/** Masters, stock / order vouchers and payroll screens. */
import { DOC_TYPES, INVOICE_KINDS, VOUCHER_TYPES, checkPayHead, computeManufacture, groupLabel, groupList, priceName, rootGroup, stockSummary, toPaise, payslip } from './books.js';
import { pendingOrders } from './more-logic.js';
import { salaryTax } from './extras-logic.js';

export function masterViews(ui) {
  const { state, h, field, table, col, num, rupees, showDate, today, toast, api, run, loadBooks, render } = ui;

  const of = (kind) => state.masters.filter((m) => m.kind === kind);
  const extra = (kind, id) => of(kind).find((m) => m.name === id)?.data ?? {};
  const itemName = (id) => state.items.find((i) => i.id === id)?.name ?? '?';
  const names = (kind) => [['', '—'], ...of(kind).map((m) => [m.name, m.name])];
  const items = () => [['', '—'], ...state.items.map((i) => [i.id, i.name])];
  const ledgers = () => [['', '—'], ...state.ledgers.map((l) => [l.id, l.name])];
  const money = (v) => (v ? (v / 100).toFixed(2) : '');

  const select = (attrs, options) => h('select', attrs, options.map(([v, l]) => h('option', { value: v }, l)));
  /** A pick list with a master kind in `data-create` gets a "Create" link: Alt+C for fingers. */
  const labelled = (label, control) => h('label', { class: 'field' }, h('span', {}, label), control,
    control.dataset?.create && state.user?.role !== 'viewer' && h('button', { type: 'button', class: 'create-here', onclick: (e) => { e.preventDefault(); ui.createHere(control); } }, '+ Create (Alt+C)'));

  /** A pop-up form built from [key, label, type, options, master kind that Alt+C creates] rows. */
  function dialogForm(title, spec, values, save, onSaved) {
    const dialog = h('dialog', { onclose: () => dialog.remove() });
    const button = h('button', { class: 'btn primary', type: 'submit' }, 'Accept');
    const controls = spec.map(([key, label, type = 'text', options, create]) => {
      const value = values[key];
      if (type === 'select') return [key, type, labelled(label, select({ name: key, value: value ?? '', 'data-create': create }, options))];
      if (type === 'check') return [key, type, h('label', { class: 'check' }, h('input', { type: 'checkbox', name: key, checked: !!value }), label)];
      const shown = type === 'money' ? money(value) : (value ?? '');
      return [key, type, field(label, { name: key, type: type === 'date' ? 'date' : 'text', inputmode: ['money', 'number'].includes(type) ? 'decimal' : null, value: shown })];
    });
    const form = h('form', {
      onsubmit: (event) => {
        event.preventDefault();
        const data = new FormData(form);
        run(button, async () => {
          const out = {};
          for (const [key, type] of controls) {
            const raw = String(data.get(key) ?? '').trim();
            if (type === 'check') out[key] = data.has(key);
            else if (type === 'money') {
              out[key] = toPaise(raw || '0');
              if (out[key] === null) throw new Error('Amount galat hai.');
            } else if (type === 'number') {
              out[key] = Number(raw || 0);
              if (!Number.isFinite(out[key])) throw new Error('Number galat hai.');
            } else out[key] = raw;
          }
          const saved = await save(out);
          await loadBooks();
          dialog.close();
          toast('Save ho gaya.');
          render();
          onSaved?.(saved ?? out.name, saved ?? out.name);
        });
      },
    }, h('h3', {}, title), controls.map((c) => c[2]), h('div', { class: 'row' }, button, h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel')));
    dialog.append(form);
    document.body.append(dialog);
    dialog.showModal();
  }

  /** Every group a group may sit under: not itself, nor anything below it. */
  const groupNames = (self) => groupList(state.masters)
    .filter((g) => {
      for (let n = g.name, i = 0; self && n && i < 30; n = of('group').find((m) => m.name === n)?.data.under, i += 1) if (n === self.name) return false;
      return true;
    })
    .map((g) => [g.name, g.parent ? `${g.label}  ‹ ${groupLabel(g.parent)}` : `${g.label}  ‹ Primary`]);
  /** Names of one kind that may be the parent of `self`. */
  const parents = (kind, self) => [['', 'Primary'], ...of(kind).filter((m) => m.id !== self?.id).map((m) => [m.name, m.name])];
  const MASTERS = {
    group: ['Groups', (m) => [['name', 'Name'], ['under', 'Under', 'select', groupNames(m), 'group']]],
    costcentre: ['Cost Centres', () => [['name', 'Naam'], ['category', 'Cost Category', 'select', names('costcategory')]]],
    currency: ['Currencies', () => [['name', 'Code (USD, AED…)'], ['symbol', 'Symbol'], ['rate', 'Rate of exchange (₹)', 'number']]],
    budget: ['Budgets', () => [['name', 'Budget naam'], ['ledgerId', 'Ledger / Group', 'select', [...ledgers(), ...groupNames().map(([g]) => ['group:' + g, 'Group: ' + g])]], ['from', 'Se', 'date'], ['to', 'Tak', 'date'], ['amount', 'Budget amount', 'money']]],
    unit: ['Units', () => [['name', 'Symbol'], ['type', 'Type'], ['formal', 'Formal name'], ['uqc', 'UQC'], ['decimals', 'Decimal places']]],
    stockgroup: ['Stock Groups', (m) => [['name', 'Name'], ['under', 'Under', 'select', parents('stockgroup', m), 'stockgroup']]],
    godown: ['Godowns / Locations', (m) => [['name', 'Name'], ['under', 'Under', 'select', parents('godown', m), 'godown'], ['address', 'Address']]],
    stockcategory: ['Stock Categories', (m) => [['name', 'Name'], ['under', 'Under', 'select', parents('stockcategory', m), 'stockcategory']]],
    costcategory: ['Cost Categories', () => [['name', 'Naam']]],
    vouchertype: ['Voucher Types', () => [['name', 'Naam'], ['parent', 'Type of voucher']]],
    pricelist: ['Price Levels / Price List', () => [['level', 'Price level (Retail, Wholesale…)'], ['itemId', 'Item', 'select', items()], ['rate', 'Rate', 'money'], ['disc', 'Disc %', 'number'], ['minQty', 'Kitni qty se (slab)', 'number'], ['from', 'Kis tarikh se', 'date']]],
    bom: ['Bill of Materials', () => [['name', 'BOM'], ['itemId', 'Item manufactured', 'select', items()], ['qty', 'Unit of manufacture (qty)', 'number'], ['parts', 'Components']]],
    employee: ['Employees (Payroll)', () => [['name', 'Naam'], ['code', 'Employee no.'], ['designation', 'Designation / Group'], ['basic', 'Basic (mahina)', 'money'], ['hra', 'HRA', 'money'], ['other', 'Other allowance', 'money'],
      ['pt', 'Professional tax', 'money'], ['pf', 'PF lagega (12%)', 'check'], ['esi', 'ESI lagega', 'check'], ['joined', 'Joining date', 'date'], ['pan', 'PAN'], ['uan', 'UAN'], ['bank', 'Bank A/c']]],
  };

  MASTERS.payhead = ['Pay Heads (Salary Structure)', () => [['name', 'Pay head naam'], ['type', 'Type', 'select', [['earning', 'Earning'], ['deduction', 'Deduction']]],
    ['calc', 'Hisaab', 'select', [['flat', 'Fixed ₹ mahina'], ['percent', '% of Basic'], ['slab', 'Slab (gross par)'], ['formula', 'Formula'], ['overtime', 'Overtime (₹ per ghanta)']]], ['value', '₹ ya %', 'number'], ['rule', 'Slab 15000:0, above:200 ya formula basic*10%'], ['employee', 'Employee (khali = sab)', 'select', names('employee')]]];

  const allTypes = [...VOUCHER_TYPES, ...Object.keys(DOC_TYPES)].map((t) => [t, t]);
  Object.assign(MASTERS, {
    numbering: ['Voucher Numbering', () => [['name', 'Voucher type', 'select', allTypes], ['method', 'Numbering', 'select', [['', 'Automatic'], ['manual', 'Manual (number khud likhein)']]], ['prefix', 'Prefix — {FY} = 26-27, {MM} = mahina'], ['suffix', 'Suffix'], ['width', 'Kitne ank (0001 = 4)', 'number'], ['start', 'Shuru number', 'number'],
      ['restart', 'Dobara 1 se', 'select', [['', 'Kabhi nahi'], ['yearly', 'Har financial year'], ['monthly', 'Har mahine']]]]],
    vchclass: ['Voucher Classes (bill ke tay charges)', () => [['name', 'Class naam'], ['kind', 'Bill', 'select', Object.entries(INVOICE_KINDS).map(([k, v]) => [k, v.label])],
      ...[1, 2, 3].flatMap((n) => [[`l${n}`, `Charge ledger ${n}`, 'select', ledgers()], [`p${n}`, `% of items ${n}`, 'number'], [`a${n}`, `ya fixed ₹ ${n}`, 'money'], [`t${n}`, `Charge ${n} par GST lagega`, 'check']])]],
    tdsnature: ['TDS Nature of Payment', () => [['name', 'Naam'], ['section', 'Section'], ['rate', 'Rate %', 'number'], ['single', 'Ek bill ki limit', 'money'], ['yearly', 'Saal ki limit', 'money']]],
    tcsnature: ['TCS Nature of Goods', () => [['name', 'Naam'], ['section', 'Section'], ['rate', 'Rate %', 'number'], ['single', 'Ek bill ki limit', 'money'], ['yearly', 'Saal ki limit', 'money']]],
    challan: ['TDS / GST Challan', () => [['no', 'Challan no.'], ['type', 'Type', 'select', [['TDS', 'TDS'], ['TCS', 'TCS'], ['GST', 'GST']]], ['date', 'Tarikh', 'date'], ['bsr', 'BSR code / CIN'], ['section', 'Section'], ['amount', 'Amount', 'money']]],
    production: ['Production Types', () => [['name', 'Name'], ['unit', 'Unit']]],
    leavetype: ['Leave Types', () => [['name', 'Naam'], ['paid', 'Paid leave (salary nahi kategi)', 'check']]],
  });

  const save = (kind, master, name, data) =>
    api(master ? 'PUT' : 'POST', master ? `masters/${master.id}` : 'masters', { kind, name, data });

  /* ── units: simple and compound ────────────────────────── */

  const isCompound = (m) => Boolean(m?.data.compound || m?.data.base);
  const unitText = (m) => (isCompound(m) ? `${m.data.first || m.name} of ${m.data.factor} ${m.data.base}` : m.data.formal || '');

  function unitDialog(master, onSaved) {
    const d = master?.data ?? {};
    const simple = of('unit').filter((m) => !isCompound(m) && m.id !== master?.id).map((m) => [m.name, m.name]);
    const type = select({ name: 'type', value: isCompound(master) ? 'compound' : 'simple', onchange: () => show() }, [['simple', 'Simple'], ['compound', 'Compound']]);
    const one = h('div', {},
      field('Symbol (Nos, Kg, Box…)', { name: 'name', maxlength: 20, value: isCompound(master) ? '' : master?.name ?? '' }),
      field('Formal name (Numbers, Kilograms…)', { name: 'formal', maxlength: 60, value: d.formal ?? '' }),
      field('Unit Quantity Code — UQC (NOS, KGS, BOX…)', { name: 'uqc', maxlength: 10, value: d.uqc ?? '' }),
      field('Number of decimal places (0-4)', { name: 'decimals', inputmode: 'numeric', value: d.decimals ?? 0 }));
    const two = h('div', {},
      labelled('First unit', select({ name: 'first', value: d.first ?? '', 'data-create': 'unit' }, [['', '—'], ...simple])),
      field('Conversion (1 first unit = kitne second unit)', { name: 'factor', inputmode: 'decimal', value: d.factor ?? '' }),
      labelled('Second unit', select({ name: 'base', value: d.base ?? '', 'data-create': 'unit' }, [['', '—'], ...simple])),
      h('p', { class: 'muted small' }, 'Jaise: Box of 10 Nos — First unit Box, Conversion 10, Second unit Nos.'));
    const show = () => {
      one.hidden = type.value !== 'simple';
      two.hidden = type.value === 'simple';
    };
    const button = h('button', { class: 'btn primary', type: 'submit' }, 'Accept');
    const dialog = h('dialog', { onclose: () => dialog.remove() });
    const form = h('form', {
      onsubmit: (event) => {
        event.preventDefault();
        const v = Object.fromEntries(new FormData(form));
        run(button, async () => {
          let name = v.name.trim();
          let data;
          if (v.type === 'simple') {
            const decimals = Number(v.decimals || 0);
            if (!name) throw new Error('Symbol daalein.');
            if (!Number.isInteger(decimals) || decimals < 0 || decimals > 4) throw new Error('Decimal places 0 se 4 ke beech rakhein.');
            data = { formal: v.formal.trim(), uqc: v.uqc.trim().toUpperCase(), decimals };
          } else {
            const factor = Number(v.factor);
            if (!v.first || !v.base || v.first === v.base) throw new Error('Do alag simple unit chunein.');
            if (!(factor > 0)) throw new Error('Conversion zero se bada number ho.');
            name = `${v.first} of ${factor} ${v.base}`;
            data = { compound: true, first: v.first, factor, base: v.base };
          }
          await save('unit', master, name, data);
          await loadBooks();
          dialog.close();
          toast('Unit save ho gaya.');
          render();
          onSaved?.(name, name);
        });
      },
    }, h('h3', {}, master ? 'Unit Alteration' : 'Unit Creation'), labelled('Type', type), one, two,
      h('div', { class: 'row' }, button, h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel')));
    show();
    dialog.append(form);
    document.body.append(dialog);
    dialog.showModal();
  }

  /* ── Bill of Materials ─────────────────────────────────── */

  const bomParts = (data) => Object.keys(data).filter((k) => /^c\d+$/.test(k)).map((k) => Number(k.slice(1))).sort((a, b) => a - b)
    .filter((n) => data[`c${n}`]).map((n) => ({ itemId: data[`c${n}`], qty: String(data[`q${n}`] ?? '') }));
  const bomModel = (master, name = itemName(master?.data.itemId)) => ({
    name: master ? master.name.replace(` · ${name}`, '') : '', qty: String(master?.data.qty ?? 1), parts: master ? bomParts(master.data) : [],
  });

  /** Component rows of one BOM; `self` is the item being made, which cannot be its own component. */
  function bomEditor(model, self = () => '') {
    const box = h('div', { class: 'bom' });
    const bind = (object, key) => ({ value: object[key], oninput: (e) => (object[key] = e.target.value), onchange: (e) => (object[key] = e.target.value) });
    const draw = () => box.replaceChildren(
      h('div', { class: 'row' }, field('Name of BOM', { maxlength: 60, placeholder: 'Standard', ...bind(model, 'name') }), field('Unit of manufacture (kitni qty banegi)', { inputmode: 'decimal', ...bind(model, 'qty') })),
      h('div', { class: 'line-head bom-head' }, h('span', {}, 'Component (stock item)'), h('span', {}, 'Quantity')),
      ...model.parts.map((part, index) => h('div', { class: 'bom-line' },
        select({ 'aria-label': `Component ${index + 1}`, ...bind(part, 'itemId') }, [['', '— item —'], ...state.items.filter((i) => i.id !== self()).map((i) => [i.id, `${i.name} (${i.unit})`])]),
        h('input', { inputmode: 'decimal', 'aria-label': `Component ${index + 1} quantity`, placeholder: 'Qty', ...bind(part, 'qty') }),
        h('button', { type: 'button', class: 'btn icon', title: 'Component hatayein', onclick: () => { model.parts.splice(index, 1); draw(); } }, '×'))),
      h('button', { type: 'button', class: 'btn small add-part', onclick: () => { model.parts.push({ itemId: '', qty: '' }); draw(); [...box.querySelectorAll('.bom-line select')].at(-1)?.focus(); } }, '+ Component'));
    draw();
    return box;
  }

  /** The stored form of a BOM, or null when it has no components. Throws on a wrong row. */
  function bomData(model, itemId) {
    const parts = model.parts.filter((p) => p.itemId || p.qty);
    if (!parts.length) return null;
    const qty = Number(model.qty || 1);
    if (!(qty > 0)) throw new Error('BOM: unit of manufacture zero se badi ho.');
    const data = { itemId, qty };
    parts.forEach((p, i) => {
      if (!p.itemId || !(Number(p.qty) > 0)) throw new Error('BOM: har component me item aur quantity daalein.');
      if (p.itemId === itemId) throw new Error('BOM: item apna hi component nahi ho sakta.');
      if (parts.findIndex((o) => o.itemId === p.itemId) !== i) throw new Error('BOM: ek component do baar hai.');
      data[`c${i + 1}`] = p.itemId;
      data[`q${i + 1}`] = Number(p.qty);
    });
    return { name: `${model.name.trim() || 'Standard'} · ${itemName(itemId)}`, data };
  }

  function bomDialog(master, onSaved) {
    const model = bomModel(master);
    let itemId = master?.data.itemId ?? '';
    const button = h('button', { class: 'btn primary', type: 'submit' }, 'Accept');
    const dialog = h('dialog', { class: 'master', onclose: () => dialog.remove() });
    const form = h('form', {
      onsubmit: (event) => {
        event.preventDefault();
        run(button, async () => {
          if (!itemId) throw new Error('Jo item banega wo chunein.');
          const bom = bomData(model, itemId);
          if (!bom) throw new Error('Kam se kam ek component daalein.');
          await save('bom', master, bom.name, bom.data);
          await loadBooks();
          dialog.close();
          toast('Bill of Materials save ho gaya.');
          render();
          onSaved?.(bom.name, bom.name);
        });
      },
    }, h('h3', {}, master ? 'BOM Alteration' : 'BOM Creation'),
      labelled('Item manufactured (tayyar maal)', select({ value: itemId, required: true, 'data-create': 'item', onchange: (e) => { itemId = e.target.value; } }, items())),
      bomEditor(model, () => itemId),
      h('div', { class: 'row' }, button, h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel')));
    dialog.append(form);
    document.body.append(dialog);
    dialog.showModal();
  }

  /** One line about a master, for lists. */
  function hint(kind, m) {
    if (kind === 'unit') return isCompound(m) ? 'Compound' : `Simple${m.data.formal ? ` · ${m.data.formal}` : ''}`;
    if (kind === 'bom') return `${bomParts(m.data).length} component → ${m.data.qty || 1} ${state.items.find((i) => i.id === m.data.itemId)?.unit ?? ''}`;
    if (kind === 'group') return groupLabel(m.data.under);
    if (['stockgroup', 'stockcategory', 'godown'].includes(kind)) return m.data.under || 'Primary';
    return '';
  }

  const editMaster = (kind, master, { onSaved } = {}) => {
    if (kind === 'unit') return unitDialog(master, onSaved);
    if (kind === 'bom') return bomDialog(master, onSaved);
    return editPlain(kind, master, onSaved);
  };

  const editPlain = (kind, master, onSaved) =>
    dialogForm(`${MASTERS[kind][0]} — ${master ? 'Alteration' : 'Creation'}`, MASTERS[kind][1](master), master ? { name: master.name, ...master.data } : {}, async ({ name, ...data }) => {
      if (kind === 'group' && !rootGroup(data.under, state.masters)) throw new Error('Under me group chunein.');
      if (kind === 'payhead' && !checkPayHead(data)) throw new Error('Slab ya formula galat hai. Formula me basic, hra, other, gross, present, days, ot chalte hain.');
      if (kind === 'challan' && !(data.no && data.date && data.amount)) throw new Error('Challan no., tarikh aur amount daalein.');
      const auto = kind === 'pricelist' ? priceName(data, itemName(data.itemId)) : kind === 'challan' ? `${data.type} ${data.no} · ${data.date}` : name;
      await save(kind, master, auto, data);
      return auto;
    }, onSaved);

  function viewMasters(kind) {
    if (!Object.hasOwn(MASTERS, kind)) {
      return [h('h2', {}, 'Chart of Masters'), h('div', { class: 'menu' },
        [['#ledgers', 'Ledgers'], ['#items', 'Stock Items'], ...Object.entries(MASTERS).map(([k, [label]]) => [`#masters/${k}`, label])]
          .map(([href, label]) => h('a', { class: 'menu-item', href }, `${label}`)))];
    }
    const spec = MASTERS[kind][1]().slice(0, 6);
    const show = (m, [key, , type, options]) => {
      if (kind === 'unit' && key !== 'name') return key === 'type' ? (isCompound(m) ? 'Compound' : 'Simple') : key === 'formal' ? unitText(m) : isCompound(m) ? '' : String(m.data[key] ?? '');
      if (kind === 'bom' && key === 'parts') return bomParts(m.data).map((p) => `${itemName(p.itemId)} × ${p.qty}`).join(', ');
      if (kind === 'group' && key === 'under') return groupLabel(m.data.under);
      const value = key === 'name' ? m.name : m.data[key];
      if (type === 'money') return rupees(value || 0);
      if (type === 'select') return options.find((o) => o[0] === value)?.[1] ?? '';
      return type === 'check' ? (value ? 'Haan' : 'Nahi') : String(value ?? '');
    };
    const common = h('button', { class: 'btn write', onclick: () => run(common, async () => {
      for (const [name, rate, single, yearly] of [['Contractor (individual / HUF)', 1, 3_000_000, 10_000_000], ['Contractor (company / firm)', 2, 3_000_000, 10_000_000], ['Professional fees', 10, 0, 5_000_000]]) await save(kind, null, name, { section: '393(1)', rate, single, yearly });
      await loadBooks();
      render();
    }) }, 'Aam TDS nature jodein (2026-27, CA se jaanchein)');
    return [
      h('div', { class: 'row between' }, h('h2', {}, MASTERS[kind][0]), h('button', { class: 'btn primary write', onclick: () => editMaster(kind) }, '+ Create')),
      kind === 'tdsnature' && !of(kind).length && common,
      table([...spec.map((s) => col(s[1])), num('')], of(kind).map((m) => [
        ...spec.map((s) => show(m, s)),
        h('div', { class: 'row end' },
          h('button', { class: 'btn small write', onclick: () => editMaster(kind, m) }, 'Alter'),
          h('button', { class: 'btn small danger owner-only', onclick: () => confirm(`${m.name} delete karein?`) && run(null, async () => { await api('DELETE', `masters/${m.id}`); await loadBooks(); render(); }) }, 'Delete')),
      ])),
    ];
  }

  /* ── stock and order vouchers ──────────────────────────── */

  let doc = null;
  const blank = (dir = 'out') => ({ itemId: '', qty: '', rate: '', godown: '', batch: '', expiry: '', dir });

  /* ── Manufacturing Journal: "Manufacture of Materials" ──── */

  const round3 = (n) => Math.round(n * 1000) / 1000;
  const COST_NAMES = ['Labour', 'Electricity', 'Packaging', 'Freight Inward', 'Factory Overheads'];
  const blankPart = () => ({ itemId: '', godown: '', qty: '', rate: '' });
  const blankMfg = () => ({ itemId: '', qty: '1', godown: '', batch: '', bom: '', components: [blankPart()], byProducts: [], costs: [] });

  function docFrom(v) {
    const base = { id: v.id, type: v.type, date: v.date, narration: v.narration, partyId: v.doc.partyId, ref: v.doc.ref, extraCost: money(v.doc.extraCost),
      lines: v.doc.lines.map((l) => ({ ...l, qty: String(l.qty), rate: money(l.rate) })), mfg: null };
    const m = v.doc.mfg;
    if (!m) return base;
    const made = v.doc.lines.filter((l) => l.dir === 'in');
    const product = made.find((l) => l.itemId === m.itemId) ?? made[0];
    const part = (l) => ({ itemId: l.itemId, godown: l.godown || '', qty: String(l.qty), rate: money(l.rate) });
    base.mfg = {
      itemId: m.itemId, qty: String(m.qty), godown: product?.godown || '', batch: product?.batch || '', bom: m.bom || '',
      components: v.doc.lines.filter((l) => l.dir !== 'in').map(part),
      byProducts: made.filter((l) => l !== product).map((l) => ({ ...part(l), rate: l.alloc ? '' : money(l.rate), alloc: l.alloc ? String(l.alloc) : '' })),
      costs: (m.costs ?? []).map((c) => ({ name: c.name, percent: c.percent ? String(c.percent) : '', amount: c.percent ? '' : money(c.amount) })),
    };
    return base;
  }

  /** Alt+2: the same stock voucher as a new one. */
  function copyDoc(v) {
    doc = { ...docFrom(v), id: null };
    toast('Voucher ki copy — badal kar save karein.');
    location.hash = `#doc/new/${Object.keys(DOC_TYPES).indexOf(v.type)}`;
    render();
  }

  const journalTabs = (d) => h('div', { class: 'tabs modes' },
    h('button', { type: 'button', class: `tab${d.mfg ? ' active' : ''}`, onclick: () => { d.mfg ??= blankMfg(); render(); } }, 'Manufacturing Journal'),
    h('button', { type: 'button', class: `tab${d.mfg ? '' : ' active'}`, onclick: () => { d.mfg = null; render(); } }, 'Stock Journal (transfer)'));

  function manufactureView(d, types) {
    const m = d.mfg;
    const stock = new Map(stockSummary(state.items, state.vouchers.filter((v) => v.id !== d.id)).map((r) => [r.item.id, r]));
    const item = (id) => state.items.find((i) => i.id === id);
    /** What one unit costs now: weighted average of the stock in hand, else the purchase price. */
    const costOf = (id) => {
      const row = stock.get(id);
      return row?.closingQty > 0 && row.closingValue > 0 ? Math.round(row.closingValue / row.closingQty) : item(id)?.purchasePrice || item(id)?.openingRate || 0;
    };
    const boms = () => of('bom').filter((b) => b.data.itemId === m.itemId);
    const loadBom = (bom) => {
      const batch = Number(bom.data.qty) || 1;
      const make = Number(m.qty) || 0;
      m.bom = bom.name;
      m.components = bomParts(bom.data).filter((p) => Number(p.qty) > 0).map((p) => {
        const per = Number(p.qty) / batch;
        return { itemId: p.itemId, godown: '', per, qty: String(round3(per * make)), rate: money(costOf(p.itemId)) };
      });
      state.dirty = true;
    };
    const parsed = () => {
      const part = (l) => ({ itemId: l.itemId, godown: l.godown || '', qty: Number(l.qty || 0), rate: toPaise(l.rate || '0') ?? 0 });
      return {
        itemId: m.itemId, qty: Number(m.qty || 0), godown: m.godown, batch: m.batch, bom: m.bom,
        components: m.components.filter((l) => l.itemId).map(part),
        byProducts: m.byProducts.filter((l) => l.itemId).map((l) => ({ ...part(l), alloc: Number(l.alloc || 0) })),
        costs: m.costs.filter((c) => c.name.trim() || c.amount || c.percent).map((c) => ({ name: c.name.trim(), percent: Number(c.percent || 0), amount: toPaise(c.amount || '0') ?? 0 })),
      };
    };

    const summary = h('div', { class: 'mfg-summary' });
    const outs = { components: [], byProducts: [], costs: [], hints: [] };
    const update = () => {
      const p = parsed();
      const calc = computeManufacture(p);
      // Rows without an item are not in `calc`; walk both lists together.
      const fill = (rows, nodes, values) => { let n = 0; rows.forEach((row, i) => { nodes[i].textContent = (row.itemId ?? (row.name.trim() || row.amount || row.percent)) ? rupees(values[n++] ?? 0) : ''; }); };
      fill(m.components, outs.components, calc.components.map((l) => l.value));
      fill(m.byProducts, outs.byProducts, calc.byProducts.map((l) => l.value));
      fill(m.costs, outs.costs, calc.costs.map((c) => c.amount));
      m.components.forEach((l, i) => {
        const have = stock.get(l.itemId)?.closingQty ?? 0;
        const short = l.itemId && Number(l.qty || 0) > have;
        outs.hints[i].textContent = l.itemId ? `Stock me: ${have} ${item(l.itemId)?.unit ?? ''}${short ? ' — kam hai, stock minus me jayega' : ''}` : '';
        outs.hints[i].className = `small ${short ? 'error' : 'muted'}`;
      });
      const unit = item(m.itemId)?.unit ?? '';
      const line = (label, value, cls = '') => h('div', { class: `sum-line ${cls}` }, h('span', {}, label), h('strong', {}, value));
      summary.replaceChildren(
        line('Cost of Components', rupees(calc.componentCost)),
        line('Additional Cost of Manufacturing', rupees(calc.addlCost)),
        line('Total Cost (Effective Cost)', rupees(calc.effectiveCost)),
        line('Allocation to Co-Products / By-Products / Scrap', rupees(calc.byCost)),
        line('Effective Cost of Primary Item', calc.primaryCost < 0 ? 'By-products ki cost zyada hai' : rupees(calc.primaryCost), calc.primaryCost < 0 ? 'bad' : ''),
        line(`Effective Rate of Primary Item${unit ? ` (per ${unit})` : ''}`, rupees(calc.effectiveRate), 'rate'));
    };

    const bind = (object, key, more = {}) => ({ value: object[key], oninput: (e) => { object[key] = e.target.value; update(); }, ...more });
    const pick = (object, key, options, attrs = {}) => select({ value: object[key], ...attrs, onchange: (e) => { object[key] = e.target.value; attrs.after?.(); update(); } }, options);
    const others = () => [['', '—'], ...state.items.filter((i) => i.id !== m.itemId).map((i) => [i.id, `${i.name}${i.unit ? ` (${i.unit})` : ''}`])];
    const remove = (list, index) => h('button', { type: 'button', class: 'btn icon', title: 'Hatayein', onclick: () => { list.splice(index, 1); state.dirty = true; render(); } }, '×');
    const out = (bucket) => { const node = h('output', { class: 'num' }); outs[bucket].push(node); return node; };
    const head = (cls, labels) => h('div', { class: `${cls} line-head` }, labels.map((l) => h('span', {}, l)));

    const componentRow = (l, i) => {
      const hint = h('div', { class: 'small muted' });
      outs.hints.push(hint);
      return h('div', { class: 'mfg-row comp' },
        pick(l, 'itemId', others(), { 'aria-label': 'Component', 'data-create': 'item', after: () => { delete l.per; l.rate = money(costOf(l.itemId)); render(); } }),
        pick(l, 'godown', names('godown'), { 'aria-label': 'Godown', 'data-create': 'godown' }),
        h('input', { 'aria-label': 'Quantity', inputmode: 'decimal', placeholder: 'Qty', ...bind(l, 'qty', { onchange: () => delete l.per }) }),
        h('input', { 'aria-label': 'Rate', inputmode: 'decimal', placeholder: 'Rate', ...bind(l, 'rate') }),
        out('components'), remove(m.components, i), hint);
    };
    const byRow = (l, i) => h('div', { class: 'mfg-row by' },
      pick(l, 'itemId', others(), { 'aria-label': 'Co-product / By-product / Scrap', 'data-create': 'item' }),
      pick(l, 'godown', names('godown'), { 'aria-label': 'Godown', 'data-create': 'godown' }),
      h('input', { 'aria-label': 'Quantity', inputmode: 'decimal', placeholder: 'Qty', ...bind(l, 'qty') }),
      h('input', { 'aria-label': '% of cost allocation', class: 'alloc', inputmode: 'decimal', placeholder: '%', ...bind(l, 'alloc', { onchange: () => render() }) }),
      h('input', { 'aria-label': 'Rate', inputmode: 'decimal', placeholder: l.alloc ? 'auto' : 'Rate', disabled: Boolean(Number(l.alloc)), ...bind(l, 'rate') }),
      out('byProducts'), remove(m.byProducts, i));
    const costRow = (c, i) => h('div', { class: 'mfg-row cost' },
      h('input', { 'aria-label': 'Type of additional cost', class: 'cost-name', list: 'mfg-costs', maxlength: 60, placeholder: 'Labour, Electricity…', ...bind(c, 'name') }),
      h('input', { 'aria-label': '% of component cost', inputmode: 'decimal', placeholder: '%', ...bind(c, 'percent', { onchange: () => render() }) }),
      h('input', { 'aria-label': 'Amount', class: 'cost-amount', inputmode: 'decimal', placeholder: c.percent ? 'auto' : 'Amount', disabled: Boolean(Number(c.percent)), ...bind(c, 'amount') }),
      out('costs'), remove(m.costs, i));
    const adder = (label, cls, add) => h('button', { type: 'button', class: `btn small ${cls}`, onclick: () => { add(); state.dirty = true; render(); } }, label);

    const button = h('button', { class: 'btn primary write', type: 'submit' }, 'Accept (Ctrl+A)');
    const form = h('form', {
      class: 'card mfg',
      onsubmit: (event) => {
        event.preventDefault();
        run(button, async () => {
          const p = parsed();
          if (!p.itemId) throw new Error('Name of Product chunein.');
          if (!(p.qty > 0)) throw new Error('Kitni quantity banani hai, wo daalein.');
          if (!p.components.length) throw new Error('Kam se kam ek component daalein.');
          if ([...p.components, ...p.byProducts].some((l) => !(l.qty > 0))) throw new Error('Har item ki quantity daalein.');
          if (p.costs.some((c) => !c.name)) throw new Error('Additional cost ka naam daalein.');
          if (computeManufacture(p).primaryCost < 0) throw new Error('By-products ki cost poori cost se zyada ho gayi.');
          await api(d.id ? 'PUT' : 'POST', d.id ? `docs/${d.id}` : 'docs', { type: d.type, date: d.date, narration: d.narration, ref: d.ref, partyId: '', mfg: p });
          await loadBooks();
          toast('Manufacturing Journal save ho gaya — stock badal gaya.');
          doc = null;
          if (d.id) location.hash = '#daybook';
          else render();
        });
      },
    },
      h('div', { class: 'row' },
        labelled('Name of Product (tayyar maal)', select({ class: 'mfg-product', required: true, 'data-create': 'item', value: m.itemId, onchange: (e) => {
          m.itemId = e.target.value;
          m.bom = '';
          // Bill of Materials of the product loads by itself; the rows stay open to change.
          if (boms().length) loadBom(boms()[0]);
          render();
        } }, items())),
        boms().length > 0 && labelled('Name of BOM', select({ class: 'mfg-bom', value: m.bom, onchange: (e) => {
          const bom = boms().find((b) => b.name === e.target.value);
          if (bom) loadBom(bom);
          else m.bom = '';
          render();
        } }, [['', '— manual entry —'], ...boms().map((b) => [b.name, b.name])])),
        labelled('Godown', select({ 'data-create': 'godown', value: m.godown, onchange: (e) => (m.godown = e.target.value) }, names('godown'))),
        field(`Quantity${item(m.itemId)?.unit ? ` (${item(m.itemId).unit})` : ''}`, { class: 'mfg-qty', inputmode: 'decimal', required: true, value: m.qty, oninput: (e) => { m.qty = e.target.value; update(); },
          // Components that came from the BOM follow the quantity being made.
          onchange: () => { for (const l of m.components) if (l.per) l.qty = String(round3(l.per * (Number(m.qty) || 0))); render(); } }),
        field('Batch / Lot', { maxlength: 40, value: m.batch, oninput: (e) => (m.batch = e.target.value) }),
        field('Tarikh', { type: 'date', required: true, value: d.date, onchange: (e) => (d.date = e.target.value) })),
      h('div', { class: 'mfg-grid' },
        h('section', { class: 'mfg-side' },
          h('h3', {}, 'Components (Consumption)'),
          head('mfg-row comp', ['Name of Item', 'Godown', 'Quantity', 'Rate', 'Amount', '']),
          m.components.map(componentRow),
          adder('+ Component', 'add-comp', () => m.components.push(blankPart())),
          h('p', { class: 'muted small' }, 'Save hote hi ye quantity stock se ghat jaati hai.')),
        h('section', { class: 'mfg-side' },
          h('h3', {}, 'Co-Product / By-Product / Scrap'),
          head('mfg-row by', ['Name of Item', 'Godown', 'Quantity', '% of Cost', 'Rate', 'Amount', '']),
          m.byProducts.map(byRow),
          adder('+ Co-Product / By-Product / Scrap', 'add-by', () => m.byProducts.push({ ...blankPart(), alloc: '' })),
          h('p', { class: 'muted small' }, '% of Cost bharein to poori cost ka utna hissa is item ko jaata hai; khali chhodein to Rate chalta hai.'),
          h('h3', {}, 'Additional Cost of Manufacturing'),
          head('mfg-row cost', ['Type of Cost', '% of Components', 'Amount', 'Value', '']),
          m.costs.map(costRow),
          h('datalist', { id: 'mfg-costs' }, COST_NAMES.map((n) => h('option', { value: n }))),
          h('div', { class: 'row' }, COST_NAMES.slice(0, 3).filter((n) => !m.costs.some((c) => c.name === n)).map((n) => adder(`+ ${n}`, 'add-cost', () => m.costs.push({ name: n, percent: '', amount: '' }))),
            adder('+ Other cost', 'add-cost-other', () => m.costs.push({ name: '', percent: '', amount: '' }))))),
      summary,
      h('p', { class: 'muted small' }, 'Tayyar maal aur by-products is cost par stock me jud jaate hain. Additional cost sirf maal ki value me judti hai — Labour / Electricity ka kharcha ledger me alag Payment / Journal se chadhayein.'),
      field('Narration', { maxlength: 500, value: d.narration, oninput: (e) => (d.narration = e.target.value) }),
      h('div', { class: 'row' }, button,
        d.id && h('button', { type: 'button', class: 'btn danger owner-only', onclick: () => confirm('Delete karein?') && run(null, async () => { await api('DELETE', `vouchers/${d.id}`); await loadBooks(); doc = null; location.hash = '#daybook'; }) }, 'Delete'),
        d.id && h('button', { type: 'button', class: 'btn', onclick: () => window.print() }, 'Print')));
    update();
    return [
      h('h2', { class: 'screen' }, `Manufacturing Journal — Manufacture of Materials${d.id ? ' (Alteration)' : ''}`),
      !d.id && h('div', { class: 'tabs' }, types.map((t, i) => h('a', { class: `tab${t === d.type ? ' active' : ''}`, href: `#doc/new/${i}` }, t))),
      !d.id && journalTabs(d),
      form,
    ];
  }

  function viewDoc(mode, value) {
    const types = Object.keys(DOC_TYPES);
    if (mode === 'fulfil') {
      const order = state.vouchers.find(v => v.id === value && ['Sales Order', 'Purchase Order'].includes(v.type));
      const rows = order && pendingOrders(state.vouchers, order.type).filter(o => o.v === order && o.pending);
      if (!rows?.length) return [h('p', {}, 'No pending quantity.')];
      if (doc?.source !== value) doc = { ...docFrom(order), id: null, source: value, date: today(), ref: rows[0].ref,
        type: order.type === 'Sales Order' ? 'Delivery Note' : 'Receipt Note',
        lines: rows.map(o => ({ ...o.line, qty: String(o.pending), rate: money(o.line.rate) })) };
    } else if (mode === 'edit') {
      const v = state.allVouchers.find((x) => x.id === value);
      if (!v?.doc) return [h('p', {}, 'Voucher nahi mila.')];
      if (doc?.id !== v.id) doc = docFrom(v);
    } else {
      const type = types[Number(value)] ?? types[0];
      // Alt+F7 opens the Manufacturing Journal; its "Stock Journal" tab is the plain transfer.
      if (!doc || doc.id || doc.type !== type) doc = { id: null, type, date: ui.workDate(), narration: '', partyId: '', ref: '', lines: type === 'Stock Journal' ? [blank('out'), blank('in')] : [blank()], mfg: type === 'Stock Journal' ? blankMfg() : null };
    }
    const d = doc;
    if (d.mfg) return manufactureView(d, types);
    const bind = (object, key) => ({ value: object[key], oninput: (e) => (object[key] = e.target.value), onchange: (e) => (object[key] = e.target.value) });
    const journal = d.type === 'Stock Journal';
    const button = h('button', { class: 'btn primary write', type: 'submit' }, 'Accept (Ctrl+A)');

    const useBom = (id) => {
      const bom = of('bom').find((m) => m.id === id);
      if (!bom) return;
      const make = Number(prompt('Kitni qty banani hai?', bom.data.qty || 1));
      if (!(make > 0)) return;
      state.dirty = true;
      const ratio = make / (bom.data.qty || 1);
      const rateOf = (itemId) => state.items.find((i) => i.id === itemId)?.purchasePrice ?? 0;
      const parts = bomParts(bom.data).filter((p) => Number(p.qty) > 0)
        .map((p) => ({ ...blank('out'), itemId: p.itemId, qty: String(Math.round(Number(p.qty) * ratio * 1000) / 1000) }));
      const cost = parts.reduce((t, p) => t + Number(p.qty) * rateOf(p.itemId), 0);
      d.lines = [...parts, { ...blank('in'), itemId: bom.data.itemId, qty: String(make), rate: money(Math.round(cost / make)) }];
      render();
    };

    const form = h('form', {
      class: 'card',
      onsubmit: (event) => {
        event.preventDefault();
        run(button, async () => {
          const lines = d.lines.filter((l) => l.itemId).map((l) => ({ ...l, qty: Number(l.qty || 0), rate: toPaise(l.rate || '0') }));
          await api(d.id ? 'PUT' : 'POST', d.id ? `docs/${d.id}` : 'docs', { ...d, lines, extraCost: journal ? toPaise(d.extraCost || '0') : 0 });
          await loadBooks();
          toast(`${d.type} save ho gaya.`);
          doc = null;
          if (d.id) location.hash = '#daybook';
          else render();
        });
      },
    },
      h('div', { class: 'row' },
        field('Tarikh', { type: 'date', required: true, ...bind(d, 'date') }),
        labelled('Party', select({ 'data-create': 'ledger', ...bind(d, 'partyId') }, ledgers())),
        field('Order / Ref no.', { maxlength: 40, ...bind(d, 'ref') })),
      journal && of('bom').length > 0 && labelled('Manufacturing: BOM se bharein', select({ value: '', onchange: (e) => useBom(e.target.value) }, [['', '—'], ...of('bom').map((m) => [m.id, m.name])])),
      d.lines.map((line, index) => h('div', { class: 'item-line' },
        journal && labelled('Source / Production', select(bind(line, 'dir'), [['out', 'Consumption'], ['in', 'Production']])),
        labelled('Item', select({ 'data-create': 'item', ...bind(line, 'itemId') }, items())),
        field(d.type === 'Physical Stock' ? 'Gini hui qty' : 'Qty', { inputmode: 'decimal', ...bind(line, 'qty') }),
        field('Rate', { inputmode: 'decimal', ...bind(line, 'rate') }),
        labelled('Godown', select({ 'data-create': 'godown', ...bind(line, 'godown') }, names('godown'))),
        field('Batch / Lot', bind(line, 'batch')),
        field('Expiry', { type: 'date', ...bind(line, 'expiry') }),
        h('button', { type: 'button', class: 'btn icon', onclick: () => { d.lines.splice(index, 1); render(); } }, '×'))),
      h('button', { type: 'button', class: 'btn small', onclick: () => { d.lines.push(blank()); render(); } }, '+ Item line'),
      journal && field('Banane ka extra kharch ₹ (Production item ki cost me judega)', { inputmode: 'decimal', ...bind(d, 'extraCost') }),
      field('Narration', { maxlength: 500, ...bind(d, 'narration') }),
      h('div', { class: 'row' }, button,
        d.id && h('button', { type: 'button', class: 'btn danger owner-only', onclick: () => confirm('Delete karein?') && run(null, async () => { await api('DELETE', `vouchers/${d.id}`); await loadBooks(); doc = null; location.hash = '#daybook'; }) }, 'Delete'),
        d.id && h('button', { type: 'button', class: 'btn', onclick: () => window.print() }, 'Print')),
    );

    return [
      h('h2', { class: 'screen' }, `${d.type}${d.id ? ' — Alteration' : ''}`),
      !d.id && h('div', { class: 'tabs' }, types.map((t, i) => h('a', { class: `tab${t === d.type ? ' active' : ''}`, href: `#doc/new/${i}` }, t))),
      !d.id && journal && journalTabs(d),
      form,
    ];
  }

  /* ── payroll voucher ───────────────────────────────────── */

  let pay = null;

  /** Find a ledger by name, creating it on first use. */
  async function ledgerId(name, group) {
    const found = state.ledgers.find((l) => l.name.toLowerCase() === name.toLowerCase());
    if (found) return found.id;
    return (await api('POST', 'ledgers', { name, group, opening: 0 })).id;
  }

  function viewPayroll() {
    pay ??= { month: today().slice(0, 7), days: {}, leaves: {}, ot: {} };
    const staff = of('employee');
    const days = new Date(Number(pay.month.slice(0, 4)), Number(pay.month.slice(5)), 0).getDate();
    // Attendance is kept by employee name, so it survives backup and restore.
    const attendance = of('attendance').find((m) => m.name === pay.month);
    const production = of('production');
    const leaveTypes = of('leavetype');
    pay.production ??= {};
    const overtime = of('payhead').some((p) => p.data.calc === 'overtime');
    const rows = staff.map((e) => {
      pay.leaves[e.id] ??= { ...attendance?.data.leaves?.[e.name] };
      pay.production[e.id] ??= { ...attendance?.data.production?.[e.name] };
      pay.ot[e.id] ??= attendance?.data.ot?.[e.name] ?? 0;
      pay.days[e.id] ??= attendance?.data.days?.[e.name] ?? days;
      const slip = payslip(e.data, pay.days[e.id], days, of('payhead').filter((p) => !p.data.employee || p.data.employee === e.name).map((p) => ({ name: p.name, ...p.data })), pay.ot[e.id]);
      const yearly = (slip.gross && pay.days[e.id] ? (slip.gross * days) / pay.days[e.id] : 0) * 12;
      const tds = pay.tds && slip.gross ? Math.min(Math.round(salaryTax(yearly).tax / 1200) * 100, slip.net) : 0;
      return { name: e.name, days, present: pay.days[e.id], ...slip, tds, net: slip.net - tds };
    });
    const sum = (key) => rows.reduce((t, r) => t + r[key], 0);
    const button = h('button', {
      class: 'btn primary write',
      onclick: () => run(button, async () => {
        if (!sum('gross')) throw new Error('Employee master me salary daalein.');
        if (state.allVouchers.some((v) => v.meta?.payroll?.month === pay.month)) throw new Error('Is mahine ka payroll pehle se bana hai.');
        const lines = [
          ['Salaries', 'Indirect Expenses', sum('gross')],
          ['Employer PF & ESI', 'Indirect Expenses', sum('employerPf') + sum('employerEsi')],
          ['Salary Payable', 'Current Liabilities', -sum('net')],
          ['PF Payable', 'Current Liabilities', -sum('pf') - sum('employerPf')],
          ['ESI Payable', 'Current Liabilities', -sum('esi') - sum('employerEsi')],
          ['Professional Tax Payable', 'Duties & Taxes', -sum('pt')],
          ['Salary Deductions Payable', 'Current Liabilities', -sum('ded')],
          ['TDS on Salary Payable', 'Duties & Taxes', -sum('tds')],
        ].filter((l) => l[2]);
        const entries = [];
        for (const [name, group, amount] of lines) entries.push({ ledgerId: await ledgerId(name, group), amount });
        const date = `${pay.month}-${String(days).padStart(2, '0')}`;
        await api('POST', 'vouchers', { type: 'Journal', date, narration: `Payroll ${pay.month}`, entries, meta: { payroll: { month: pay.month, rows } } });
        await loadBooks();
        toast('Payroll voucher ban gaya.');
        render();
      }),
    }, 'Payroll voucher banayein');

    return [
      h('h2', {}, 'Payroll Voucher'),
      h('div', { class: 'row' }, field('Mahina', { type: 'month', value: pay.month, onchange: (e) => { pay = { month: e.target.value || today().slice(0, 7), days: {}, leaves: {}, ot: {} }; render(); } }),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!pay.tds, onchange: (e) => { pay.tds = e.target.checked; render(); } }), 'Salary TDS kaatein (andaza, new regime)'),
        h('a', { class: 'btn', href: '#masters/employee' }, 'Employees'), h('a', { class: 'btn', href: '#masters/payhead' }, 'Pay Heads'), h('a', { class: 'btn', href: '#masters/leavetype' }, 'Leave Types'),
        h('button', { class: 'btn write', onclick: () => run(null, async () => {
          await save('attendance', attendance, pay.month, Object.fromEntries(['days', 'leaves', 'ot', 'production'].map((k) => [k, Object.fromEntries(staff.map((e) => [e.name, pay[k][e.id]]))])));
          await loadBooks();
          toast('Attendance save ho gayi.');
          render();
        }) }, 'Attendance save'), h('a', { class: 'btn', href: '#more/payslips' }, 'Pay Slips')),
      table([col('Employee'), ...production.map(t => num(`${t.name} (${t.data.unit || 'qty'})`)), ...leaveTypes.map((l) => num(l.name)), ...(overtime ? [num('OT ghante')] : []), num('Din'), num('Gross'), num('PF'), num('ESI'), num('PT'), num('Deduct'), num('TDS'), num('Net'), num('Employer PF+ESI')], staff.map((e, i) => {
        const r = rows[i];
        const box = (value, set) => h('input', { class: 'tiny', inputmode: 'decimal', value: value || 0, onchange: (ev) => { set(Math.max(0, Number(ev.target.value) || 0)); render(); } });
        const leave = (l) => box(pay.leaves[e.id][l.name], (n) => {
          pay.leaves[e.id][l.name] = Math.min(n, days);
          // Unpaid leave cuts the paid days; paid leave is only recorded.
          pay.days[e.id] = Math.max(0, days - leaveTypes.filter((t) => !t.data.paid).reduce((t, x) => t + (pay.leaves[e.id][x.name] || 0), 0));
        });
        return [e.name, ...production.map(t => box(pay.production[e.id][t.name], n => { pay.production[e.id][t.name] = n; })), ...leaveTypes.map(leave), ...(overtime ? [box(pay.ot[e.id], (n) => (pay.ot[e.id] = n))] : []), h('input', { class: 'tiny', inputmode: 'decimal', value: pay.days[e.id] ?? days, onchange: (ev) => { pay.days[e.id] = Math.min(days, Math.max(0, Number(ev.target.value) || 0)); render(); } }),
          rupees(r.gross), rupees(r.pf), rupees(r.esi), rupees(r.pt), rupees(r.ded), rupees(r.tds), rupees(r.net), rupees(r.employerPf + r.employerEsi)];
      }), { foot: [['Total', ...production.map(() => ''), ...leaveTypes.map(() => ''), ...(overtime ? [''] : []), '', ...['gross', 'pf', 'esi', 'pt', 'ded', 'tds', 'net'].map((k) => rupees(sum(k))), rupees(sum('employerPf') + sum('employerEsi'))]] }),
      button,
    ];
  }

  return { copyDoc, viewMasters, viewDoc, viewPayroll, editMaster, dialogForm, ledgerId, of, extra, names, select, labelled, hint, bomEditor, bomData, bomModel,
    /** F2 on an unsaved stock voucher moves its date. */
    setDate(date) { if (doc && !doc.id) doc.date = date; },
    reset() { doc = null; pay = null; } };
}
