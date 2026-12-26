/** Masters, stock / order vouchers and payroll screens. */
import { DOC_TYPES, INVOICE_KINDS, VOUCHER_TYPES, checkPayHead, groupLabel, groupList, priceName, rootGroup, toPaise, payslip } from './books.js';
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
    costcentre: ['Cost Centres', () => [['name', 'Naam'], ['category', 'Cost Category']]],
    currency: ['Currencies', () => [['name', 'Code (USD, AED…)'], ['symbol', 'Symbol'], ['rate', 'Rate of exchange (₹)', 'number']]],
    budget: ['Budgets', () => [['name', 'Budget naam'], ['ledgerId', 'Ledger', 'select', ledgers()], ['from', 'Se', 'date'], ['to', 'Tak', 'date'], ['amount', 'Budget amount', 'money']]],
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
    numbering: ['Voucher Numbering', () => [['name', 'Voucher type', 'select', allTypes], ['prefix', 'Prefix — {FY} = 26-27, {MM} = mahina'], ['suffix', 'Suffix'], ['width', 'Kitne ank (0001 = 4)', 'number'], ['start', 'Shuru number', 'number'],
      ['restart', 'Dobara 1 se', 'select', [['', 'Kabhi nahi'], ['yearly', 'Har financial year'], ['monthly', 'Har mahine']]]]],
    vchclass: ['Voucher Classes (bill ke tay charges)', () => [['name', 'Class naam'], ['kind', 'Bill', 'select', Object.entries(INVOICE_KINDS).map(([k, v]) => [k, v.label])],
      ...[1, 2, 3].flatMap((n) => [[`l${n}`, `Charge ledger ${n}`, 'select', ledgers()], [`p${n}`, `% of items ${n}`, 'number'], [`a${n}`, `ya fixed ₹ ${n}`, 'money'], [`t${n}`, `Charge ${n} par GST lagega`, 'check']])]],
    tdsnature: ['TDS Nature of Payment', () => [['name', 'Naam'], ['section', 'Section'], ['rate', 'Rate %', 'number'], ['single', 'Ek bill ki limit', 'money'], ['yearly', 'Saal ki limit', 'money']]],
    challan: ['TDS / GST Challan', () => [['no', 'Challan no.'], ['type', 'Type', 'select', [['TDS', 'TDS'], ['TCS', 'TCS'], ['GST', 'GST']]], ['date', 'Tarikh', 'date'], ['bsr', 'BSR code / CIN'], ['section', 'Section'], ['amount', 'Amount', 'money']]],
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

  function viewDoc(mode, value) {
    const types = Object.keys(DOC_TYPES);
    if (mode === 'edit') {
      const v = state.allVouchers.find((x) => x.id === value);
      if (!v?.doc) return [h('p', {}, 'Voucher nahi mila.')];
      if (doc?.id !== v.id) {
        doc = { id: v.id, type: v.type, date: v.date, narration: v.narration, partyId: v.doc.partyId, ref: v.doc.ref, extraCost: money(v.doc.extraCost),
          lines: v.doc.lines.map((l) => ({ ...l, qty: String(l.qty), rate: money(l.rate) })) };
      }
    } else {
      const type = types[Number(value)] ?? types[0];
      if (!doc || doc.id || doc.type !== type) doc = { id: null, type, date: ui.workDate(), narration: '', partyId: '', ref: '', lines: type === 'Stock Journal' ? [blank('out'), blank('in')] : [blank()] };
    }
    const d = doc;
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
    const leaveTypes = of('leavetype');
    const overtime = of('payhead').some((p) => p.data.calc === 'overtime');
    const rows = staff.map((e) => {
      pay.leaves[e.id] ??= { ...attendance?.data.leaves?.[e.name] };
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
          await save('attendance', attendance, pay.month, Object.fromEntries(['days', 'leaves', 'ot'].map((k) => [k, Object.fromEntries(staff.map((e) => [e.name, pay[k][e.id]]))])));
          await loadBooks();
          toast('Attendance save ho gayi.');
          render();
        }) }, 'Attendance save'), h('a', { class: 'btn', href: '#more/payslips' }, 'Pay Slips')),
      table([col('Employee'), ...leaveTypes.map((l) => num(l.name)), ...(overtime ? [num('OT ghante')] : []), num('Din'), num('Gross'), num('PF'), num('ESI'), num('PT'), num('Deduct'), num('TDS'), num('Net'), num('Employer PF+ESI')], staff.map((e, i) => {
        const r = rows[i];
        const box = (value, set) => h('input', { class: 'tiny', inputmode: 'decimal', value: value || 0, onchange: (ev) => { set(Math.max(0, Number(ev.target.value) || 0)); render(); } });
        const leave = (l) => box(pay.leaves[e.id][l.name], (n) => {
          pay.leaves[e.id][l.name] = Math.min(n, days);
          // Unpaid leave cuts the paid days; paid leave is only recorded.
          pay.days[e.id] = Math.max(0, days - leaveTypes.filter((t) => !t.data.paid).reduce((t, x) => t + (pay.leaves[e.id][x.name] || 0), 0));
        });
        return [e.name, ...leaveTypes.map(leave), ...(overtime ? [box(pay.ot[e.id], (n) => (pay.ot[e.id] = n))] : []), h('input', { class: 'tiny', inputmode: 'decimal', value: pay.days[e.id] ?? days, onchange: (ev) => { pay.days[e.id] = Math.min(days, Math.max(0, Number(ev.target.value) || 0)); render(); } }),
          rupees(r.gross), rupees(r.pf), rupees(r.esi), rupees(r.pt), rupees(r.ded), rupees(r.tds), rupees(r.net), rupees(r.employerPf + r.employerEsi)];
      }), { foot: [['Total', ...leaveTypes.map(() => ''), ...(overtime ? [''] : []), '', ...['gross', 'pf', 'esi', 'pt', 'ded', 'tds', 'net'].map((k) => rupees(sum(k))), rupees(sum('employerPf') + sum('employerEsi'))]] }),
      button,
    ];
  }

  return { viewMasters, viewDoc, viewPayroll, editMaster, dialogForm, ledgerId, of, extra, names, select, labelled, hint, bomEditor, bomData, bomModel,
    /** F2 on an unsaved stock voucher moves its date. */
    setDate(date) { if (doc && !doc.id) doc.date = date; },
    reset() { doc = null; pay = null; } };
}
