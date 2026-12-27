/** Masters hub: Create, Alter, Chart of Accounts, and company select / create / backup / restore. */
import { readBackup } from './bridge.js';
import { GROUPS, STATES, balances, financialYear, formatDrCr, groupLabel, groupList, ledgerGroup, stockSummary } from './books.js';
import { freshIds, upload } from './importer.js';
import { tallyDate } from './classic.js';

export function masterHub(ui) {
  const { state, h, table, col, num, today, toast, api, run, loadBooks, render, kit, masters, biz, switchCompany, download, ledgerDialog, info } = ui;
  const { ask } = kit;
  const owner = () => state.user.role === 'owner';
  const canWrite = () => state.user.role !== 'viewer';
  const readOnly = () => [h('p', {}, 'Aapke paas sirf dekhne ki permission hai.')];

  /* [kind, label]; 'ledger' and 'item' are not kept in the masters table. */
  const TYPES = [
    ['Accounting Masters', [['group', 'Group'], ['ledger', 'Ledger'], ['currency', 'Currency'], ['vouchertype', 'Voucher Type'], ['costcategory', 'Cost Category'], ['costcentre', 'Cost Centre'], ['budget', 'Budget']]],
    ['Inventory Masters', [['stockgroup', 'Stock Group'], ['stockcategory', 'Stock Category'], ['item', 'Stock Item'], ['unit', 'Unit'], ['godown', 'Godown / Location'], ['bom', 'Bill of Materials'], ['pricelist', 'Price Level / Price List']]],
    ['Payroll Masters', [['employee', 'Employee'], ['payhead', 'Pay Head'], ['production', 'Production Type'], ['leavetype', 'Leave Type']]],
    ['Statutory & Voucher Set-up', [['tcsnature', 'TCS Nature of Goods'], ['tdsnature', 'TDS Nature of Payment'], ['challan', 'TDS / GST Challan'], ['numbering', 'Voucher Numbering'], ['vchclass', 'Voucher Class']]],
  ];
  const labelOf = (kind) => TYPES.flatMap(([, list]) => list).find(([k]) => k === kind)?.[1];
  const create = (kind) => (kind === 'ledger' ? ledgerDialog() : kind === 'item' ? biz.itemDialog() : masters.editMaster(kind));
  const listOfMasters = (title, row) => [
    h('h2', { class: 'screen' }, title),
    h('div', { class: 'menu columns list-of-masters' }, TYPES.map(([head, list]) => h('div', {}, h('h3', {}, head), list.map(([kind, label]) => row(kind, label))))),
  ];

  const viewCreate = () => (canWrite()
    ? listOfMasters('Master Creation — List of Masters', (kind, label) => h('button', { type: 'button', class: 'menu-item', onclick: () => create(kind) }, label))
    : readOnly());

  /* ── alter ─────────────────────────────────────────────── */

  let query = '';
  let listed = '';

  function rowsOf(kind) {
    if (kind === 'ledger') return state.ledgers.map((l) => [l.name, groupLabel(ledgerGroup(l, state.masters)), () => ledgerDialog(l)]);
    if (kind === 'item') return state.items.map((i) => [i.name, [i.stockGroup, i.unit].filter(Boolean).join(' · '), () => biz.itemDialog(i)]);
    return masters.of(kind).map((m) => [m.name, masters.hint(kind, m), () => masters.editMaster(kind, m)]);
  }

  function viewAlter(kind) {
    if (!canWrite()) return readOnly();
    if (!labelOf(kind)) return listOfMasters('Master Alteration — List of Masters', (k, label) => h('a', { class: 'menu-item', href: `#alter/${k}` }, label));
    if (listed !== kind) [listed, query] = [kind, ''];
    const list = h('div', { class: 'menu list' });
    const paint = () => {
      const text = query.trim().toLowerCase();
      const rows = rowsOf(kind).filter(([name]) => name.toLowerCase().includes(text));
      list.replaceChildren(...rows.map(([name, hint, open]) => h('button', { type: 'button', class: 'menu-item', onclick: open }, h('span', {}, name), h('small', {}, hint))),
        ...(rows.length ? [] : [h('p', { class: 'muted small' }, 'Kuch nahi mila. "+ Create" se banayein.')]));
    };
    paint();
    const tableView = kind === 'ledger' ? '#ledgers' : kind === 'item' ? '#items' : `#masters/${kind}`;
    return [
      h('h2', { class: 'screen' }, `${labelOf(kind)} Alteration — List`),
      h('div', { class: 'row filters' },
        h('input', { type: 'search', class: 'search', placeholder: 'Naam likhein, phir Enter…', 'aria-label': 'Search', value: query, oninput: (e) => { query = e.target.value; paint(); } }),
        h('button', { class: 'btn small write', onclick: () => create(kind) }, '+ Create'),
        h('a', { class: 'btn small', href: tableView }, 'Table / Delete')),
      list,
    ];
  }

  /* ── chart of accounts ─────────────────────────────────── */

  const open = () => Boolean(state.filters.detailed);
  const summary = (name, note, extra) => h('summary', {}, h('span', { class: 'tree-name' }, name, extra), h('span', { class: 'tree-total' }, note));
  const leaf = (name, note, action) => h('button', { type: 'button', class: 'tree-leaf', onclick: action }, h('span', {}, name), h('span', {}, note));

  function accountsTree() {
    const bal = balances(state.ledgers, state.vouchers);
    const groups = groupList(state.masters).sort((a, b) => a.label.localeCompare(b.label));
    const kids = (parent) => groups.filter((g) => g.parent === parent);
    const ledgersOf = (name) => state.ledgers.filter((l) => ledgerGroup(l, state.masters) === name);
    const total = (g) => ledgersOf(g.name).reduce((t, l) => t + bal.get(l.id).closing, 0) + kids(g.name).reduce((t, k) => t + total(k), 0);
    const count = (g) => ledgersOf(g.name).length + kids(g.name).reduce((t, k) => t + count(k), 0);
    const node = (g) => {
      const own = g.custom && masters.of('group').find((m) => m.name === g.name);
      return h('details', { class: 'tree', open: open() && count(g) > 0 },
        summary(g.label, count(g) ? `${count(g)} ledger · ${formatDrCr(total(g))}` : '', own && h('small', {}, ' (custom)')),
        own && canWrite() && h('button', { class: 'btn small write', onclick: () => masters.editMaster('group', own) }, 'Alter group'),
        ledgersOf(g.name).map((l) => leaf(l.name, formatDrCr(bal.get(l.id).closing), () => (canWrite() ? ledgerDialog(l) : (location.hash = `#ledger/${l.id}`)))),
        kids(g.name).map(node));
    };
    return kids('').map(node);
  }

  function stockTree() {
    const closing = new Map(stockSummary(state.items, state.vouchers).map((r) => [r.item.id, r.closingQty]));
    const itemLeaf = (i) => leaf(i.name, `${closing.get(i.id) ?? 0} ${i.unit}`, () => canWrite() && biz.itemDialog(i));
    const branch = (kind, key, title) => {
      const all = masters.of(kind);
      const known = new Set(all.map((m) => m.name));
      const parentOf = (name) => (known.has(name) ? name : '');
      const kids = (parent) => all.filter((m) => parentOf(m.data.under) === parent && m.name !== parent);
      const leaves = (name) => state.items.filter((i) => parentOf(i[key]) === name);
      const node = (m) => h('details', { class: 'tree', open: open() },
        summary(m.name, `${leaves(m.name).length} item`),
        canWrite() && h('button', { class: 'btn small write', onclick: () => masters.editMaster(kind, m) }, 'Alter'),
        leaves(m.name).map(itemLeaf), kids(m.name).map(node));
      return [h('h3', {}, title), kids('').map(node),
        leaves('').length > 0 && h('details', { class: 'tree', open: true }, summary('Primary', `${leaves('').length} item`), leaves('').map(itemLeaf))];
    };
    const flat = (kind, title) => [h('h3', {}, title), h('div', { class: 'menu list' },
      masters.of(kind).map((m) => h('button', { type: 'button', class: 'menu-item', onclick: () => canWrite() && masters.editMaster(kind, m) }, h('span', {}, m.name), h('small', {}, masters.hint(kind, m)))),
      !masters.of(kind).length && h('p', { class: 'muted small' }, 'Abhi koi nahi.'))];
    return [branch('stockgroup', 'stockGroup', 'Stock Groups → Stock Items'), branch('stockcategory', 'stockCategory', 'Stock Categories → Stock Items'),
      flat('unit', 'Units (Simple & Compound)'), flat('godown', 'Godowns / Locations'), flat('bom', 'Bills of Materials')];
  }

  function viewChart(tab = 'accounts') {
    const custom = groupList(state.masters).filter((g) => g.custom).length;
    const fixed = Object.values(GROUPS);
    const primary = fixed.filter((g) => !g.parent).length;
    return [
      h('h2', { class: 'screen' }, 'Chart of Accounts'),
      h('div', { class: 'tabs' },
        [['accounts', 'Groups & Ledgers'], ['stock', 'Inventory Masters']].map(([k, label]) => h('a', { class: `tab${k === tab ? ' active' : ''}`, href: `#chart/${k}` }, label)),
        h('button', { class: 'btn small', onclick: () => { state.filters.detailed = !state.filters.detailed; render(); } }, open() ? 'Condensed (Alt+F1)' : 'Detailed (Alt+F1)'),
        canWrite() && h('a', { class: 'btn small write', href: '#create' }, '+ Create')),
      tab === 'stock' ? stockTree() : [
        h('p', { class: 'muted small' }, `${fixed.length} predefined groups (${primary} primary + ${fixed.length - primary} sub-groups)${custom ? ` + ${custom} custom` : ''} · ${state.ledgers.length} ledgers`),
        accountsTree(),
      ],
    ];
  }

  /* ── companies ─────────────────────────────────────────── */

  const snapshot = () => ({ company: state.company, profile: state.profile, ledgers: state.ledgers, items: state.items, masters: state.masters, vouchers: state.allVouchers });

  /** A backup always comes back as a new company, so nothing that exists is overwritten. */
  async function restoreAsNew(file) {
    let data;
    try {
      data = freshIds(await readBackup(file));
    } catch {
      throw new Error('Ye file padhi nahi ja rahi. Backup (JSON) file chunein.');
    }
    if (!Array.isArray(data.ledgers)) throw new Error('Ye backup file nahi lagti.');
    const name = String(data.company || 'Restored company').slice(0, 80);
    if (!(await ask(`"${name}" ko NAYI company bana kar restore karein? (${data.ledgers.length} ledger, ${data.vouchers?.length ?? 0} voucher)`))) return;
    const { id } = await api('POST', 'companies', { company: name });
    const previous = state.companyId;
    localStorage.setItem('company', id);
    try {
      await upload(api, data, (text) => toast(text));
    } catch (err) {
      localStorage.setItem('company', previous);
      await api('DELETE', `companies/${id}`).catch(() => {});
      throw err;
    }
    switchCompany(id);
    toast('Restore ho gaya: nayi company khul gayi.');
  }

  function companyDialog(alter) {
    if (!owner()) return toast('Sirf Owner company bana ya badal sakta hai.', 'bad');
    const year = financialYear(today()).from;
    const saved = masters.of('companyinfo')[0];
    const now = info();
    const values = alter
      ? { name: state.company, ...state.profile, ...now, fyFrom: now.fyFrom || year, booksFrom: now.booksFrom || now.fyFrom || year }
      : { country: 'India', fyFrom: year, booksFrom: year };
    masters.dialogForm(alter ? 'Company Alteration' : 'Company Creation', [
      ['name', 'Company name'], ['address', 'Address'], ['state', 'State', 'select', [['', '—'], ...STATES.map(([n]) => [n, n])]], ['country', 'Country'],
      ['phone', 'Phone / Mobile'], ['email', 'E-mail'], ['gstin', 'GSTIN/UIN'], ['pan', 'PAN / Income tax no.'],
      ['fyFrom', 'Financial year beginning from', 'date'], ['booksFrom', 'Books beginning from', 'date'],
    ], values, async (v) => {
      if (!v.name) throw new Error('Company ka naam daalein.');
      const extra = { fyFrom: v.fyFrom, booksFrom: v.booksFrom || v.fyFrom, state: v.state, country: v.country, email: v.email, pan: v.pan.toUpperCase() };
      const contact = { company: v.name, gstin: v.gstin, address: v.address, phone: v.phone };
      if (alter) {
        await api('PUT', 'profile', contact);
        await api(saved ? 'PUT' : 'POST', saved ? `masters/${saved.id}` : 'masters', { kind: 'companyinfo', name: 'Company', data: extra });
      } else {
        const { id } = await api('POST', 'companies', { ...contact, info: extra });
        switchCompany(id);
      }
      return v.name;
    });
  }

  function viewCompany() {
    const fy = financialYear(today(), info().fyFrom);
    const rows = state.companies.map((c, index) => {
      const isOpen = c.id === state.companyId;
      const remove = h('button', {
        class: 'btn small danger',
        onclick: async () => {
          if (!(await ask(`Company "${c.name}" aur uska SAARA data delete karein?`))) return;
          if (!(await ask('Pakka? Ye wapas nahi aayega — pehle Backup le lein.'))) return;
          run(remove, async () => {
            await api('DELETE', `companies/${c.id}`);
            await loadBooks();
            toast('Company delete ho gayi.');
            render();
          });
        },
      }, 'Delete');
      return [
        isOpen ? h('strong', {}, c.name) : h('button', { type: 'button', class: 'menu-item', onclick: () => switchCompany(c.id) }, c.name),
        c.lastEntry ? tallyDate(c.lastEntry) : 'No Vouchers Entered',
        h('div', { class: 'row end' }, isOpen ? h('span', { class: 'muted small' }, 'Khuli hai') : h('button', { class: 'btn small', onclick: () => switchCompany(c.id) }, 'Select'), owner() && !isOpen && index > 0 && remove),
      ];
    });
    const file = h('input', { type: 'file', accept: '.zip,.json,application/json', onchange: (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) run(null, () => restoreAsNew(f)); } });
    const backupName = `backup-${state.company.replace(/[^\w-]+/g, '_')}-${today()}.json`;
    return [
      h('h2', { class: 'screen' }, 'Select Company — List of Companies'),
      table([col('Name of Company'), col('Date of Last Entry'), num('')], rows),
      h('p', { class: 'muted small' }, `Khuli company — Financial year: ${tallyDate(fy.from)} to ${tallyDate(fy.to)} · Books beginning from: ${tallyDate(info().booksFrom || fy.from)}`),
      h('div', { class: 'row actions' },
        owner() && h('button', { class: 'btn primary', onclick: () => companyDialog(false) }, '+ Create Company'),
        owner() && h('button', { class: 'btn', onclick: () => companyDialog(true) }, 'Alter Company'),
        h('button', { class: 'btn', onclick: () => download(backupName, JSON.stringify(snapshot()), 'application/json') }, 'Backup (is company ka)'),
        h('a', { class: 'btn', href: '#extra/vault' }, 'Password wala Backup'),
        owner() && h('a', { class: 'btn', href: '#tools/split' }, 'Split — naya Financial Year'),
        owner() && h('a', { class: 'btn', href: '#settings/users' }, 'Users & Roles')),
      owner() && h('label', { class: 'field' }, h('span', {}, 'Restore: backup (JSON / ZIP) file chunein — nayi company ban kar khulegi, purani company waisi hi rehti hai'), file),
    ];
  }

  return { viewCreate, viewAlter, viewChart, viewCompany, companyDialog, create };
}
