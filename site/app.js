/**
 * Bahi Khata web app: login, vouchers, ledgers and reports.
 * All user text goes into the page through h(), never through innerHTML.
 */
import {
  DOC_TYPES,
  NON_BOOK_TYPES,
  REGISTRATION_TYPES,
  STATES,
  VOUCHER_TYPES,
  amountInWords,
  balanceSheet,
  balances,
  financialYear,
  formatDrCr,
  formatMoney,
  groupLabel,
  groupList,
  ledgerGroup,
  numberOf,
  profitAndLoss,
  rootGroup,
  toPaise,
  trialBalance,
} from './books.js';
import { dialogKit } from './dialogs.js';
import { masterHub } from './hub.js';
import { billBase, tdsDue } from './more-logic.js';
import { businessViews } from './business.js';
import { classicShell } from './classic.js';
import { masterViews } from './masters.js';
import { moreReports } from './reports.js';
import { toolViews } from './tools.js';
import { extraViews } from './extras.js';

const root = document.getElementById('root');
const toastBox = document.getElementById('toast');

const state = {
  user: null,
  signupOpen: true,
  ledgers: [],
  vouchers: [],
  items: [],
  allVouchers: [],
  masters: [],
  companies: [],
  company: '',
  companyId: '',
  profile: {},
  draft: null,
  dirty: false, // something typed on the screen and not saved yet
  workDate: '', // F2; empty = today
  period: null, // Alt+F2; null = the financial year of the work date
  filters: { from: '', to: '', type: '' },
};

/* ── helpers ─────────────────────────────────────────────── */

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  const { value, ...rest } = attrs;
  for (const [key, val] of Object.entries(rest)) {
    if (val == null || val === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), val);
    else if (key === 'class') node.className = val;
    else node.setAttribute(key, val === true ? '' : val);
  }
  node.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  if (value !== undefined) node.value = value; // after children, so <select> works
  return node;
}

const pad = (n) => String(n).padStart(2, '0');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
/** Company set-up: financial year start, books start, state. */
const info = () => state.masters.find((m) => m.kind === 'companyinfo')?.data ?? {};
const workDate = () => state.workDate || today();
/** The period on screen: the one chosen with Alt+F2, else the financial year of the work date. */
const period = () => state.period ?? financialYear(workDate(), info().fyFrom);
const fyStart = () => period().from;
const showDate = (iso) => iso.split('-').reverse().join('-');
const rupees = (paise) => `₹ ${formatMoney(paise)}`;
const ledgerById = (id) => state.ledgers.find((l) => l.id === id);
const ledgerName = (id) => ledgerById(id)?.name ?? '?';

let toastTimer;
function toast(message, kind = 'ok') {
  clearTimeout(toastTimer);
  toastBox.textContent = message;
  toastBox.className = `toast ${kind}`;
  toastBox.hidden = false;
  toastTimer = setTimeout(() => (toastBox.hidden = true), 4000);
}

async function api(method, path, body) {
  let res;
  try {
    res = await fetch(`/api/${path}`, {
      method,
      headers: {
        ...(body && { 'content-type': 'application/json' }),
        ...(localStorage.getItem('company') && { 'x-company': localStorage.getItem('company') }),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Server se connection nahi hua. Internet check karein.');
  }
  const data = await res.json().catch(() => null);
  if (res.ok && data) return data;

  if (res.status === 401 && state.user) {
    signedOut();
    renderAuth('login', 'Session khatam ho gaya. Dobara login karein.');
  }
  if (data?.code === 'bad_company') {
    localStorage.removeItem('company');
    location.reload();
  }
  const err = new Error(data?.error || `Server error (HTTP ${res.status})`);
  err.code = data?.code;
  throw err;
}

/** Run an action, show its error as a toast, and block double clicks. */
async function run(button, action) {
  if (button) button.disabled = true;
  try {
    await action();
  } catch (err) {
    toast(err.message, 'bad');
  } finally {
    if (button) button.disabled = false;
  }
}

async function loadBooks() {
  const data = await api('GET', 'books');
  state.ledgers = data.ledgers;
  state.allVouchers = data.vouchers;
  // Optional vouchers, and post-dated ones before their date, stay out of the books.
  state.vouchers = data.vouchers.filter((v) => !v.meta?.optional && !NON_BOOK_TYPES.includes(v.type) && !(v.meta?.postDated && v.date > today()));
  Object.assign(state, { masters: data.masters, companies: data.companies, company: data.company, companyId: data.companyId });
  state.items = data.items;
  state.profile = data.profile;
  // Entry and sales users see the staff screen; the server limits what they can save.
  document.body.dataset.role = ['entry', 'sales'].includes(state.user.role) ? 'staff' : state.user.role;
  state.dirty = false;
}

function signedOut() {
  Object.assign(state, { user: null, ledgers: [], vouchers: [], items: [], masters: [], companies: [], profile: {}, draft: null, dirty: false, workDate: '', period: null });
  biz.reset();
  extras.reset();
  masters.reset();
  tools.reset();
  localStorage.removeItem('company');
  window.caches?.delete('bk-data').catch(() => {}); // the offline copy of the books
  state.filters = { from: '', to: '', type: '' };
}

/* ── login / signup ──────────────────────────────────────── */

function field(label, attrs) {
  return h('label', { class: 'field' }, h('span', {}, label), h('input', attrs));
}

function renderAuth(mode = 'login', message = '') {
  const isSignup = mode === 'signup' && state.signupOpen;
  const error = h('p', { class: 'error', role: 'alert' }, message);
  const submit = h('button', { class: 'btn primary wide', type: 'submit' }, isSignup ? 'Account banayein' : 'Login');

  const form = h(
    'form',
    {
      onsubmit: async (event) => {
        event.preventDefault();
        const values = Object.fromEntries(new FormData(form));
        submit.disabled = true;
        error.textContent = '';
        try {
          const { user } = await api('POST', isSignup ? 'signup' : 'login', values);
          state.user = user;
          await loadBooks();
          location.hash = '#home';
          render();
        } catch (err) {
          error.textContent = err.message;
          submit.disabled = false;
        }
      },
    },
    isSignup && field('Company ka naam', { name: 'company', required: true, maxlength: 80, autocomplete: 'organization' }),
    field('Email', { name: 'email', type: 'email', required: true, maxlength: 120, autocomplete: 'username' }),
    field(isSignup ? 'Password (kam se kam 8 akshar)' : 'Password', {
      name: 'password',
      type: 'password',
      required: true,
      minlength: isSignup ? 8 : null,
      maxlength: 128,
      autocomplete: isSignup ? 'new-password' : 'current-password',
    }),
    error,
    submit,
  );

  const tab = (name, label) =>
    h(
      'button',
      { type: 'button', class: `tab${(name === 'signup') === isSignup ? ' active' : ''}`, onclick: () => renderAuth(name) },
      label,
    );

  root.replaceChildren(
    h(
      'main',
      { class: 'auth' },
      h('div', { class: 'logo' }, 'B'),
      h('h1', {}, 'Bahi Khata'),
      h('p', { class: 'muted' }, 'Browser se accounting — phone ya computer, kuch install nahi karna.'),
      h('div', { class: 'card' }, h('div', { class: 'tabs' }, tab('login', 'Login'), state.signupOpen && tab('signup', 'Naya account')), form),
      h('p', { class: 'muted small' }, 'Ye Tally Solutions ka product ya TallyPrime nahi hai. ', h('a', { href: 'pc.html' }, 'TallyPrime PC installer →')),
    ),
  );
}

function renderNoDatabase() {
  root.replaceChildren(
    h(
      'main',
      { class: 'auth' },
      h('div', { class: 'logo' }, 'B'),
      h('h1', {}, 'Bas ek step baaki hai'),
      h(
        'div',
        { class: 'card left' },
        h('p', {}, 'Website live hai, lekin login ke liye database (Cloudflare D1) abhi juda nahi hai. Cloudflare dashboard me:'),
        h(
          'ol',
          {},
          h('li', {}, 'Storage & Databases → D1 → Create database. Naam: bahi-khata'),
          h('li', {}, 'Workers & Pages → apna project → Settings → Bindings → Add → D1 database'),
          h('li', {}, 'Variable name: DB (bade akshar me), Database: bahi-khata → Save'),
          h('li', {}, 'Deployments → sabse upar wale par ⋯ → Retry deployment'),
        ),
        h('button', { class: 'btn primary wide', onclick: () => location.reload() }, 'Ho gaya — dobara check karein'),
      ),
      h('p', { class: 'muted small' }, h('a', { href: 'pc.html' }, 'TallyPrime PC installer →')),
    ),
  );
}

/* ── shared pieces ───────────────────────────────────────── */

function table(headers, rows, { empty = 'Abhi kuch nahi hai.', foot } = {}) {
  const cell = (tag, c, i) => h(tag, { class: headers[i]?.num ? 'num' : null }, c);
  const line = (tag, cells) => h('tr', {}, cells.map((c, i) => cell(tag, c, i)));
  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      {},
      h('thead', {}, line('th', headers.map((x) => x.label))),
      h(
        'tbody',
        {},
        rows.length ? rows.map((r) => line('td', r)) : h('tr', {}, h('td', { class: 'empty', colspan: headers.length }, empty)),
      ),
      foot && h('tfoot', {}, foot.map((r) => line('td', r))),
    ),
  );
}

const col = (label) => ({ label });
const num = (label) => ({ label, num: true });

function dateFilter(label, key, value) {
  return h(
    'label',
    { class: 'field inline' },
    h('span', {}, label),
    h('input', {
      type: 'date',
      value,
      onchange: (e) => {
        state.filters[key] = e.target.value;
        render();
      },
    }),
  );
}

function voucherParticulars(v) {
  if (v.doc) return h('div', {}, v.doc.lines.map((l) => h('div', {}, `${l.name} × ${l.qty}`)));
  const names = (sign) => v.entries.filter((e) => Math.sign(e.amount) === sign).map((e) => ledgerName(e.ledgerId)).join(', ');
  return h('div', {}, h('div', {}, `Dr ${names(1)}`), h('div', {}, `Cr ${names(-1)}`), v.narration && h('div', { class: 'muted small' }, v.narration));
}

const voucherTotal = (v) => v.entries.reduce((total, e) => total + Math.max(e.amount, 0), 0);

function voucherRows(vouchers) {
  return vouchers.map((v) => [
    showDate(v.date),
    h('a', { href: `#voucher/${v.id}` }, `${v.type} #${numberOf(v)}${v.meta?.optional ? ' (Optional)' : ''}${v.meta?.postDated ? ' (Post-dated)' : ''}`),
    voucherParticulars(v),
    rupees(voucherTotal(v)),
  ]);
}

const voucherHeaders = [col('Tarikh'), col('Voucher'), col('Particulars'), num('Amount')];

/* ── home ────────────────────────────────────────────────── */

const viewHome = () => [classic.gateway()];

/** Screens and voucher types the owner has closed for this user. */
const hidden = () => state.user?.rights?.views ?? [];
const blockedTypes = () => state.user?.rights?.types ?? [];

/* ── voucher entry ───────────────────────────────────────── */

/** On a bill from a party with a TDS nature, offers to cut the TDS that is due. */
async function offerTds(draft, used) {
  if (!['Journal', 'Purchase'].includes(draft.type) || draft.id || draft.meta.tds) return;
  const party = used.find((l) => l.side === 'Cr' && masters.extra('ledgerx', l.ledgerId).tdsNature);
  const nature = party && masters.of('tdsnature').find((m) => m.name === masters.extra('ledgerx', party.ledgerId).tdsNature);
  if (!nature) return;
  const taxes = new Set(state.ledgers.filter((l) => l.group === 'Duties & Taxes').map((l) => l.id));
  const year = Number(draft.date.slice(0, 4)) - (draft.date.slice(5, 7) < '04' ? 1 : 0);
  const earlier = state.vouchers.filter((v) => (v.type === 'Journal' || v.type === 'Purchase') && v.date >= `${year}-04-01` && v.date <= draft.date && v.entries.some((e) => e.ledgerId === party.ledgerId && e.amount < 0))
    .map((v) => ({ amount: billBase(v.entries, party.ledgerId, taxes, v.meta?.tds?.amount), taxed: v.meta?.tds?.amount > 0 }));
  const bill = billBase(used.map((l) => ({ ledgerId: l.ledgerId, amount: signed(l) })), party.ledgerId, taxes);
  const { base, tax } = tdsDue(nature.data, bill, earlier);
  if (!(tax > 0) || tax >= toPaise(party.amount) || !confirm(`${ledgerName(party.ledgerId)}: ${nature.name} par TDS ${rupees(tax)} (${rupees(base)} ka ${nature.data.rate}%) kaatein?`)) return;
  const ledgerId = await masters.ledgerId('TDS Payable', 'Duties & Taxes');
  party.amount = ((toPaise(party.amount) - tax) / 100).toFixed(2);
  const line = { side: 'Cr', ledgerId, amount: (tax / 100).toFixed(2) };
  draft.lines.push(line);
  used.push(line);
  draft.meta.tds = { section: nature.data.section || nature.name, partyId: party.ledgerId, base, rate: nature.data.rate, amount: tax };
}

const HINTS = {
  Payment: 'Dr = kharcha ya jisko paisa diya · Cr = Cash / Bank',
  Receipt: 'Dr = Cash / Bank · Cr = jisse paisa mila',
  Contra: 'Cash aur Bank ke beech transfer',
  Journal: 'Adjustment entry (bina cash / bank)',
  Memorandum: 'Yaad ke liye entry — books me nahi ginti',
  'Reversing Journal': 'Scenario entry — books me nahi ginti',
  Sales: 'Dr = Customer ya Cash · Cr = Sales',
  Purchase: 'Dr = Purchase · Cr = Supplier ya Cash',
  'Credit Note': 'Sales return: Dr = Sales · Cr = Customer',
  'Debit Note': 'Purchase return: Dr = Supplier · Cr = Purchase',
};

const SHORTCUTS = { F4: 'Contra', F5: 'Payment', F6: 'Receipt', F7: 'Journal', F8: 'Sales', F9: 'Purchase' };

function freshDraft(type, date = workDate()) {
  const first = (group) => state.ledgers.find((l) => l.group === group)?.id ?? '';
  const cash = first('Cash-in-Hand');
  const [dr, cr] = {
    Payment: ['', cash],
    Receipt: [cash, ''],
    Contra: ['', cash],
    Journal: ['', ''],
    Memorandum: ['', ''],
    'Reversing Journal': ['', ''],
    Sales: [cash, first('Sales Accounts')],
    Purchase: [first('Purchase Accounts'), cash],
    'Credit Note': [first('Sales Accounts'), ''],
    'Debit Note': ['', first('Purchase Accounts')],
  }[type];
  return {
    id: null,
    type,
    date,
    narration: '',
    meta: {},
    lines: [
      { side: 'Dr', ledgerId: dr, amount: '' },
      { side: 'Cr', ledgerId: cr, amount: '' },
    ],
  };
}

function newVoucher(type) {
  state.draft = freshDraft(type, state.draft?.date);
  if (location.hash === '#voucher') render();
  else location.hash = '#voucher';
}

function draftFrom(voucher) {
  return {
    id: voucher.id,
    number: voucher.number,
    type: voucher.type,
    date: voucher.date,
    narration: voucher.narration,
    meta: { ...voucher.meta },
    lines: voucher.entries.map((e) => ({
      side: e.amount > 0 ? 'Dr' : 'Cr',
      ledgerId: e.ledgerId,
      amount: (Math.abs(e.amount) / 100).toFixed(2),
    })),
  };
}

const signed = (line) => (toPaise(line.amount) ?? 0) * (line.side === 'Dr' ? 1 : -1);

function viewVoucher(id) {
  if (id) {
    const voucher = state.allVouchers.find((v) => v.id === id);
    if (!voucher) return [h('p', {}, 'Voucher nahi mila.')];
    if (voucher.doc) return masters.viewDoc('edit', id);
    if (voucher.invoice) return biz.invoiceDocument(voucher);
    if (state.draft?.id !== id) state.draft = draftFrom(voucher);
  } else if (!state.draft || state.draft.id) {
    state.draft = freshDraft('Payment');
  }
  const draft = state.draft;

  const totals = h('p', { class: 'totals' });
  const updateTotals = () => {
    const dr = draft.lines.reduce((t, l) => t + Math.max(signed(l), 0), 0);
    const cr = draft.lines.reduce((t, l) => t - Math.min(signed(l), 0), 0);
    totals.textContent = `Dr ${rupees(dr)}  ·  Cr ${rupees(cr)}${dr === cr ? '' : `  ·  Farak ${rupees(Math.abs(dr - cr))}`}`;
    totals.className = `totals${dr === cr && dr > 0 ? ' ok' : ''}`;
  };

  const options = () => [
    h('option', { value: '' }, '— ledger chunein —'),
    ...state.ledgers.map((l) => h('option', { value: l.id }, l.name)),
  ];

  const lineRow = (line, index) => {
    const amount = h('input', {
      class: 'amount',
      inputmode: 'decimal',
      placeholder: 'Amount',
      'aria-label': `Line ${index + 1} amount`,
      value: line.amount,
      oninput: (e) => {
        line.amount = e.target.value;
        updateTotals();
      },
      // Like Tally: an empty box is filled with the balancing amount.
      onfocus: (e) => {
        if (line.amount) return;
        const others = draft.lines.reduce((t, l) => t + signed(l), 0);
        const need = line.side === 'Dr' ? -others : others;
        if (need <= 0) return;
        line.amount = e.target.value = (need / 100).toFixed(2);
        e.target.select();
        updateTotals();
      },
    });
    return h(
      'div',
      { class: 'line' },
      h(
        'select',
        {
          'aria-label': `Line ${index + 1} Dr ya Cr`,
          value: line.side,
          onchange: (e) => {
            line.side = e.target.value;
            updateTotals();
          },
        },
        h('option', { value: 'Dr' }, 'Dr'),
        h('option', { value: 'Cr' }, 'Cr'),
      ),
      h('select', { class: 'ledger', 'aria-label': `Line ${index + 1} ledger`, 'data-create': 'ledger', value: line.ledgerId, onchange: (e) => (line.ledgerId = e.target.value) }, options()),
      amount,
      h(
        'button',
        {
          type: 'button',
          class: 'btn icon',
          title: 'Line hatayein',
          disabled: draft.lines.length <= 2,
          onclick: () => {
            draft.lines.splice(index, 1);
            render();
          },
        },
        '×',
      ),
    );
  };

  const save = h('button', { class: 'btn primary write', type: 'submit' }, draft.id ? 'Badlav save karein' : 'Save voucher');

  const form = h(
    'form',
    {
      class: 'card',
      onsubmit: (event) => {
        event.preventDefault();
        run(save, async () => {
          const used = draft.lines.filter((l) => l.ledgerId || l.amount);
          // Only one amount left blank: fill it with whatever balances the voucher.
          const blank = used.filter((l) => !l.amount);
          if (blank.length === 1) {
            const need = -used.reduce((t, l) => t + signed(l), 0) * (blank[0].side === 'Dr' ? 1 : -1);
            if (need > 0) blank[0].amount = (need / 100).toFixed(2);
          }
          if (used.some((l) => !l.ledgerId)) throw new Error('Har line me ledger chunein.');
          if (used.some((l) => !toPaise(l.amount))) throw new Error('Har line me sahi amount daalein.');
          if (used.length < 2) throw new Error('Kam se kam ek Dr aur ek Cr line chahiye.');
          if (used.reduce((t, l) => t + signed(l), 0) !== 0) throw new Error('Debit aur Credit barabar hone chahiye.');
          await offerTds(draft, used);

          // Imported bill-wise / cost splits no longer apply once the voucher's figures change.
          const old = draft.id && state.allVouchers.find((v) => v.id === draft.id);
          const changed = old && JSON.stringify(old.entries.map((e) => [e.ledgerId, e.amount])) !== JSON.stringify(used.map((l) => [l.ledgerId, signed(l)]));
          if (changed || (draft.meta.bills && draft.meta.billRef !== draft.meta.bills[0]?.ref)) delete draft.meta.bills;
          if (changed || (draft.meta.costs && draft.meta.costCentre !== draft.meta.costs[0]?.centre)) delete draft.meta.costs;
          const body = {
            type: draft.type,
            date: draft.date,
            narration: draft.narration,
            meta: draft.meta,
            entries: used.map((l) => ({ ledgerId: l.ledgerId, amount: signed(l) })),
          };
          await api(draft.id ? 'PUT' : 'POST', draft.id ? `vouchers/${draft.id}` : 'vouchers', body);
          await loadBooks();
          toast(`${draft.type} voucher save ho gaya.`);
          if (draft.id) {
            state.draft = null;
            location.hash = '#daybook';
          } else {
            state.draft = freshDraft(draft.type, draft.date);
            render();
          }
        });
      },
    },
    h(
      'label',
      { class: 'field inline' },
      h('span', {}, 'Tarikh'),
      h('input', { type: 'date', required: true, value: draft.date, onchange: (e) => (draft.date = e.target.value) }),
    ),
    h('p', { class: 'muted small' }, HINTS[draft.type]),
    h('div', { class: 'line-head' }, h('span', {}, 'Dr/Cr'), h('span', {}, 'Particulars'), h('span', {}, 'Amount')),
    draft.lines.map(lineRow),
    h(
      'div',
      { class: 'row' },
      h(
        'button',
        {
          type: 'button',
          class: 'btn small',
          onclick: () => {
            draft.lines.push({ side: 'Dr', ledgerId: '', amount: '' });
            render();
          },
        },
        '+ Line',
      ),
      h('button', { type: 'button', class: 'btn small', onclick: () => ledgerDialog() }, '+ Naya ledger'),
    ),
    totals,
    extraDetails(draft),
    h(
      'label',
      { class: 'field' },
      h('span', {}, 'Narration'),
      h('input', { maxlength: 500, value: draft.narration, oninput: (e) => (draft.narration = e.target.value) }),
    ),
    h('div', { class: 'row' }, save, draft.id && deleteVoucherButton(draft)),
  );
  updateTotals();

  const tabs = VOUCHER_TYPES.filter((type) => !blockedTypes().includes(type)).map((type) =>
    h(
      'button',
      {
        type: 'button',
        class: `tab${draft.type === type ? ' active' : ''}`,
        onclick: () => switchType(type),
      },
      type,
      h('kbd', {}, Object.keys(SHORTCUTS).find((key) => SHORTCUTS[key] === type) ?? ''),
    ),
  );

  return [
    h('h2', { class: 'screen' }, draft.id ? `Accounting Voucher Alteration — ${draft.type} No. ${numberOf(draft)}` : `Accounting Voucher Creation — ${draft.type}`),
    !draft.id && h('div', { class: 'tabs' }, tabs),
    form,
  ];
}

/** Cheque, bill ref, cost centre, currency, TDS / TCS, optional and post-dated. */
function extraDetails(draft) {
  const meta = draft.meta;
  const text = (label, key, type = 'text') => field(label, { type, value: meta[key] ?? '', oninput: (e) => (meta[key] = e.target.value) });
  const check = (label, key) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!meta[key], onchange: (e) => (meta[key] = e.target.checked) }), label);
  const choose = (label, value, options, onchange) => masters.labelled(label, masters.select({ value: value ?? '', onchange: (e) => onchange(e.target.value) }, options));
  const tds = meta.tds ?? {};
  const setTds = (key, value) => {
    const next = { section: '', partyId: '', base: 0, rate: 0, ...meta.tds, [key]: value };
    next.amount = Math.round((next.base * next.rate) / 100);
    meta.tds = next.amount ? next : next.section || next.partyId || next.base || next.rate ? next : undefined;
    preview.textContent = `TDS / TCS: ${rupees(next.amount)}`;
  };
  const preview = h('p', { class: 'muted' }, `TDS / TCS: ${rupees(tds.amount ?? 0)}`);
  return h('details', { open: Object.keys(meta).length > 0 },
    h('summary', {}, 'More details (cheque, bill ref, cost centre, currency, TDS)'),
    h('div', { class: 'row' }, text('Cheque / UTR no.', 'chequeNo'), text('Bill reference', 'billRef'),
      choose('Cost centre', meta.costCentre, masters.names('costcentre'), (v) => (meta.costCentre = v))),
    h('div', { class: 'row' },
      choose('Currency', meta.currency, masters.names('currency'), (v) => {
        meta.currency = v;
        meta.fxRate = masters.of('currency').find((c) => c.name === v)?.data.rate;
        render();
      }),
      text('Rate (₹)', 'fxRate'),
      field('Foreign amount', { value: meta.fxAmount ?? '', oninput: (e) => (meta.fxAmount = e.target.value), onchange: () => {
        const amount = toPaise(String((Number(meta.fxAmount) * Number(meta.fxRate)).toFixed(2)));
        if (!amount) return;
        for (const line of draft.lines.slice(0, 2)) line.amount = (amount / 100).toFixed(2);
        render();
      } })),
    h('div', { class: 'row' },
      field('TDS/TCS section', { value: tds.section ?? '', oninput: (e) => setTds('section', e.target.value) }),
      choose('Deductee / party', tds.partyId, [['', '—'], ...state.ledgers.map((l) => [l.id, l.name])], (v) => setTds('partyId', v)),
      field('Base amount', { value: tds.base ? tds.base / 100 : '', oninput: (e) => setTds('base', toPaise(e.target.value || '0') ?? 0) }),
      field('Rate %', { value: tds.rate || '', oninput: (e) => setTds('rate', Number(e.target.value) || 0) })),
    preview,
    check('Optional voucher (books me nahi ginega)', 'optional'),
    check('Post-dated (tarikh aane par ginega)', 'postDated'),
  );
}

function switchType(type) {
  const draft = state.draft;
  const untouched = !draft || draft.lines.every((l) => !l.amount);
  if (untouched) state.draft = { ...freshDraft(type, draft?.date), narration: draft?.narration ?? '' };
  else draft.type = type;
  render();
}

function deleteVoucherButton(voucher) {
  const button = h(
    'button',
    {
      type: 'button',
      class: 'btn danger owner-only',
      onclick: () => {
        if (!confirm(`${voucher.type} #${voucher.number} delete karein?`)) return;
        run(button, async () => {
          await api('DELETE', `vouchers/${voucher.id}`);
          await loadBooks();
          state.draft = null;
          toast('Voucher delete ho gaya.');
          location.hash = '#daybook';
        });
      },
    },
    'Delete',
  );
  return button;
}

/* ── day book ────────────────────────────────────────────── */

function viewDayBook() {
  const { from, to, type } = state.filters;
  const list = state.allVouchers.filter(
    (v) => (!from || v.date >= from) && (!to || v.date <= to) && (!type || v.type === type),
  );
  return [
    h('h2', {}, 'Day Book'),
    h(
      'div',
      { class: 'filters' },
      dateFilter('Se', 'from', from),
      dateFilter('Tak', 'to', to),
      h(
        'label',
        { class: 'field inline' },
        h('span', {}, 'Type'),
        h(
          'select',
          {
            value: type,
            onchange: (e) => {
              state.filters.type = e.target.value;
              render();
            },
          },
          h('option', { value: '' }, 'Sab'),
          [...VOUCHER_TYPES, ...Object.keys(DOC_TYPES)].map((t) => h('option', { value: t }, t)),
        ),
      ),
      printButton(),
    ),
    list.length > 500 && !state.filters.all && h('p', { class: 'muted' }, `Naye 500 dikh rahe hain (kul ${list.length}). `,
      h('button', { class: 'btn small', onclick: () => { state.filters.all = true; render(); } }, 'Sab dikhayein')),
    table(voucherHeaders, voucherRows([...list].reverse().slice(0, state.filters.all ? list.length : 500)), {
      foot: [['', '', 'Total', rupees(list.reduce((t, v) => t + voucherTotal(v), 0))]],
    }),
  ];
}

const printButton = () => h('button', { class: 'btn small', onclick: () => window.print() }, 'Print / PDF');

/* ── ledgers ─────────────────────────────────────────────── */

function ledgerDialog(ledger, { onSaved, group } = {}) {
  const opening = ledger?.opening ?? 0;
  const x = ledger ? masters.extra('ledgerx', ledger.id) : {};
  const save = h('button', { class: 'btn primary', type: 'submit' }, 'Accept');
  const error = h('p', { class: 'error', role: 'alert' });
  const dialog = h('dialog', { class: 'master', onclose: () => dialog.remove() });
  const isParty = (name) => ['Sundry Debtors', 'Sundry Creditors'].includes(rootGroup(name, state.masters));
  const isBank = (name) => ['Bank Accounts', 'Bank OD A/c'].includes(rootGroup(name, state.masters));
  const current = ledger ? ledgerGroup(ledger, state.masters) : group ?? 'Sundry Debtors';
  const input = (label, name, value, more = {}) => field(label, { name, value: value ?? '', ...more });
  const choose = (label, name, value, options, create) => masters.labelled(label, masters.select({ name, value: value ?? '', 'data-create': create }, options));
  const section = (title, ...children) => h('fieldset', {}, h('legend', {}, title), children);
  const money = (paise) => (paise ? (paise / 100).toFixed(2) : '');

  const billWise = h('input', { type: 'checkbox', name: 'billWise', checked: x.billWise ?? isParty(current) });
  const credit = section('Bill-wise & credit',
    h('label', { class: 'check' }, billWise, 'Maintain balances bill-by-bill'),
    h('div', { class: 'row' }, input('Default credit period (din)', 'creditDays', x.creditDays || '', { inputmode: 'numeric' }), input('Credit limit (₹)', 'creditLimit', money(x.creditLimit), { inputmode: 'decimal' }),
      input('Interest % saalana', 'interest', x.interest || '', { inputmode: 'decimal' })));
  const bank = section('Bank details',
    h('div', { class: 'row' }, input('Bank name', 'bank', x.bank, { maxlength: 120 }), input('A/c no.', 'account', x.account, { maxlength: 40 }), input('IFSC', 'ifsc', x.ifsc, { maxlength: 15 })));
  const levels = [...new Set(masters.of('pricelist').map((p) => p.data.level))].map((l) => [l, l]);
  const groupSelect = masters.select({
    name: 'group', value: current, 'data-create': 'group',
    onchange: (e) => {
      if (!ledger) billWise.checked = isParty(e.target.value);
      show();
    },
  }, groupList(state.masters).map((g) => [g.name, g.parent ? `${g.label}  ‹ ${groupLabel(g.parent)}` : g.label]));
  const show = () => {
    credit.hidden = !isParty(groupSelect.value) && !x.billWise;
    bank.hidden = !isParty(groupSelect.value) && !isBank(groupSelect.value);
  };

  const form = h(
    'form',
    {
      onsubmit: async (event) => {
        event.preventDefault();
        const data = new FormData(form);
        const get = (key) => String(data.get(key) ?? '').trim();
        const amount = toPaise(get('opening') || '0');
        const limit = toPaise(get('creditLimit') || '0');
        const [days, interest] = [Number(get('creditDays') || 0), Number(get('interest') || 0)];
        if (amount === null) return (error.textContent = 'Opening balance me sirf number daalein.');
        if (limit === null) return (error.textContent = 'Credit limit me sirf number daalein.');
        if (!(days >= 0) || !(interest >= 0)) return (error.textContent = 'Credit period aur interest me sahi number daalein.');
        const body = {
          name: get('name'),
          group: get('group'),
          opening: get('side') === 'Cr' ? -amount || 0 : amount,
          gstin: get('gstin'),
          address: get('address'),
          details: {
            state: get('state'), country: get('country'), regType: get('regType'), phone: get('phone'), whatsapp: get('whatsapp'), email: get('email'), pan: get('pan').toUpperCase(), contact: get('contact'),
            billWise: data.has('billWise'), creditDays: days, creditLimit: limit, interest, bank: get('bank'), account: get('account'), ifsc: get('ifsc').toUpperCase(),
            tdsNature: get('tdsNature'), priceLevel: get('priceLevel'),
          },
        };
        save.disabled = true;
        error.textContent = '';
        try {
          const made = await api(ledger ? 'PUT' : 'POST', ledger ? `ledgers/${ledger.id}` : 'ledgers', body);
          await loadBooks();
          dialog.close();
          toast('Ledger save ho gaya.');
          render();
          onSaved?.(ledger?.id ?? made.id, body.name);
        } catch (err) {
          error.textContent = err.message;
          save.disabled = false;
        }
      },
    },
    h('h3', {}, ledger ? 'Ledger Alteration' : 'Ledger Creation'),
    h('div', { class: 'row' }, input('Name', 'name', ledger?.name, { required: true, maxlength: 200 }), masters.labelled('Under (group)', groupSelect)),
    h('div', { class: 'row' },
      input('Opening balance (₹)', 'opening', opening ? (Math.abs(opening) / 100).toFixed(2) : '', { inputmode: 'decimal' }),
      choose('Dr / Cr', 'side', opening < 0 ? 'Cr' : 'Dr', [['Dr', 'Dr'], ['Cr', 'Cr']])),
    credit,
    section('Mailing details',
      input('Address', 'address', ledger?.address, { maxlength: 300 }),
      h('div', { class: 'row' }, choose('State', 'state', x.state, [['', '—'], ...STATES.map(([n]) => [n, n])]), input('Country', 'country', x.country ?? 'India', { maxlength: 60 })),
      h('div', { class: 'row' }, input('Phone / Mobile', 'phone', x.phone, { maxlength: 30, inputmode: 'tel' }), input('WhatsApp no.', 'whatsapp', x.whatsapp, { maxlength: 30, inputmode: 'tel' })),
      h('div', { class: 'row' }, input('Contact person', 'contact', x.contact, { maxlength: 80 }), input('E-mail', 'email', x.email, { maxlength: 120, type: 'email' }))),
    section('Tax registration',
      h('div', { class: 'row' }, choose('Registration type', 'regType', x.regType, [['', '—'], ...REGISTRATION_TYPES.map((t) => [t, t])]), input('GSTIN/UIN', 'gstin', ledger?.gstin, { maxlength: 15 }), input('PAN / IT no.', 'pan', x.pan, { maxlength: 10 })),
      h('div', { class: 'row' }, choose('TDS nature of payment', 'tdsNature', x.tdsNature, masters.names('tdsnature')), choose('Price level', 'priceLevel', x.priceLevel, [['', '—'], ...levels]))),
    bank,
    error,
    h('div', { class: 'row' }, save, h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel')),
  );
  show();

  dialog.append(form);
  document.body.append(dialog);
  dialog.showModal();
}

/** Alt+C: create the master the field under the cursor picks from, then choose it there. */
function createHere(target = document.activeElement) {
  if (state.user.role === 'viewer') return;
  const kind = target?.dataset?.create;
  const all = () => [...document.querySelectorAll('.page [data-create]')];
  const index = target?.closest?.('.page') ? all().indexOf(target) : -1;
  const onSaved = (value, label) => {
    const find = () => (target?.isConnected ? target : all()[index]);
    const field = find();
    if (!field) return;
    if (![...field.options].some((o) => o.value === value)) field.append(h('option', { value }, label));
    field.value = value;
    field.dispatchEvent(new Event('change', { bubbles: true }));
    find()?.focus();
  };
  if (kind === 'ledger') return ledgerDialog(null, { onSaved });
  if (kind === 'item') return biz.itemDialog(null, { onSaved });
  if (kind) return masters.editMaster(kind, null, { onSaved });
  const view = route()[0];
  if (view === 'voucher') return ledgerDialog();
  if (['invoice', 'doc', 'items'].includes(view)) return biz.itemDialog();
  location.hash = '#create';
}

/** F2: the date new vouchers are entered on. */
function setDate(date) {
  state.workDate = date;
  if (state.draft && !state.draft.id) state.draft.date = date;
  masters.setDate(date);
  biz.setDate(date);
  render();
  toast(`Current date: ${showDate(date)}`);
}

/** Alt+F2: the period every report and the Day Book show. */
function setPeriod(from, to) {
  if (from > to) return toast('"From" tarikh "To" se pehle honi chahiye.', 'bad');
  state.period = { from, to };
  Object.assign(state.filters, { from, to });
  render();
}

function viewLedgers() {
  const bal = balances(state.ledgers, state.vouchers);
  const rows = state.ledgers.map((ledger) => {
    const remove = h(
      'button',
      {
        class: 'btn small danger owner-only',
        onclick: () => {
          if (!confirm(`Ledger "${ledger.name}" delete karein?`)) return;
          run(remove, async () => {
            await api('DELETE', `ledgers/${ledger.id}`);
            await loadBooks();
            toast('Ledger delete ho gaya.');
            render();
          });
        },
      },
      'Delete',
    );
    return [
      h('a', { href: `#ledger/${ledger.id}` }, ledger.name),
      groupLabel(ledgerGroup(ledger, state.masters)),
      formatDrCr(bal.get(ledger.id).closing),
      h('div', { class: 'row end' }, h('button', { class: 'btn small write', onclick: () => ledgerDialog(ledger) }, 'Alter'), remove),
    ];
  });
  return [
    h('div', { class: 'row between' }, h('h2', {}, 'Ledgers'), h('button', { class: 'btn primary write', onclick: () => ledgerDialog() }, '+ Naya ledger')),
    table([col('Naam'), col('Group'), num('Balance'), num('')], rows),
  ];
}

function viewStatement(id) {
  const ledger = ledgerById(id);
  if (!ledger) return [h('p', {}, 'Ledger nahi mila.')];
  const { from, to } = state.filters;
  const figures = balances(state.ledgers, state.vouchers, { from, to }).get(id);

  let running = figures.opening;
  const rows = [];
  for (const v of state.vouchers) {
    if ((from && v.date < from) || (to && v.date > to)) continue;
    for (const entry of v.entries.filter((e) => e.ledgerId === id)) {
      running += entry.amount;
      const against = v.entries.filter((e) => Math.sign(e.amount) !== Math.sign(entry.amount)).map((e) => ledgerName(e.ledgerId));
      rows.push([
        showDate(v.date),
        h('a', { href: `#voucher/${v.id}` }, `${v.type} #${numberOf(v)}`),
        against.join(', '),
        entry.amount > 0 ? rupees(entry.amount) : '',
        entry.amount < 0 ? rupees(-entry.amount) : '',
        formatDrCr(running),
      ]);
    }
  }

  return [
    h('h2', {}, `${ledger.name} — statement`),
    h('div', { class: 'filters' }, dateFilter('Se', 'from', from), dateFilter('Tak', 'to', to), printButton()),
    h('p', {}, `Opening balance: ${formatDrCr(figures.opening)}`),
    monthlySummary(id, figures.opening, from, to),
    table([col('Tarikh'), col('Voucher'), col('Saamne wala'), num('Debit'), num('Credit'), num('Balance')], rows, {
      foot: [['', '', 'Closing', rupees(figures.debit), rupees(figures.credit), formatDrCr(figures.closing)]],
    }),
  ];
}

function monthlySummary(id, opening, from, to) {
  const months = new Map();
  for (const v of state.vouchers) {
    if ((from && v.date < from) || (to && v.date > to)) continue;
    for (const e of v.entries) {
      if (e.ledgerId !== id) continue;
      const row = months.get(v.date.slice(0, 7)) ?? [0, 0];
      row[e.amount > 0 ? 0 : 1] += Math.abs(e.amount);
      months.set(v.date.slice(0, 7), row);
    }
  }
  let running = opening;
  return h('details', {}, h('summary', {}, 'Monthly Summary'),
    table([col('Mahina'), num('Debit'), num('Credit'), num('Closing')], [...months].sort().map(([month, [dr, cr]]) => {
      running += dr - cr;
      return [month.split('-').reverse().join('-'), rupees(dr), rupees(cr), formatDrCr(running)];
    })));
}

/* ── reports ─────────────────────────────────────────────── */

const REPORTS = {
  trial: 'Trial Balance',
  pl: 'Profit & Loss A/c',
  bs: 'Balance Sheet',
  stock: 'Stock Summary',
  gst: 'GST',
  outstanding: 'Outstanding',
};

/** Rows gathered under their group, as Tally shows them; open a group to drill down. */
function groupBlocks(rows, keys, head) {
  const groups = new Map();
  // A ledger kept under the user's own group is listed under that group.
  const shown = (r) => {
    const found = state.ledgers.find((l) => l.name === r.name && l.group === r.group);
    return groupLabel(found ? ledgerGroup(found, state.masters) : r.group);
  };
  for (const r of rows) {
    const group = shown(r);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(r);
  }
  const link = (name) => {
    const found = state.ledgers.find((l) => l.name === name);
    return found ? h('a', { href: `#ledger/${found.id}` }, name) : name;
  };
  return [...groups].map(([group, list]) => h('details', { class: 'group', open: !!state.filters.detailed },
    h('summary', {}, h('strong', {}, group), h('span', { class: 'group-total' }, keys.map((k) => {
      const total = list.reduce((t, r) => t + r[k], 0);
      return h('span', {}, total ? rupees(total) : '');
    }))),
    table(head, list.map((r) => [link(r.name), ...keys.map((k) => (r[k] ? rupees(r[k]) : ''))]))));
}

const detailToggle = () => h('button', { class: 'btn small', onclick: () => { state.filters.detailed = !state.filters.detailed; render(); } }, state.filters.detailed ? 'Condensed (Alt+F1)' : 'Detailed (Alt+F1)');

function sideTable(title, rows, totalLabel, total) {
  return h('div', {}, h('h3', {}, title), groupBlocks(rows, ['amount'], [col('Ledger'), num('Amount')]),
    h('p', { class: 'result' }, `${totalLabel}: ${rupees(total)}`));
}

function viewReports(kind = 'trial') {
  const to = state.filters.to;
  const from = state.filters.from || (state.vouchers.some((v) => v.date < fyStart()) ? fyStart() : '');
  let body;

  if (kind === 'pl') {
    const pl = profitAndLoss(state.ledgers, state.vouchers, { from, to }, state.items);
    body = [
      h(
        'div',
        { class: 'split' },
        sideTable('Kharche (Expenses)', [...pl.directExpense, ...pl.indirectExpense], 'Total kharche', pl.expense),
        sideTable('Aamdani (Income)', [...pl.directIncome, ...pl.indirectIncome], 'Total aamdani', pl.income),
      ),
      h('p', { class: 'result' }, `Gross ${pl.grossProfit < 0 ? 'Loss' : 'Profit'}: ${rupees(Math.abs(pl.grossProfit))}`),
      h('p', { class: 'result' }, `Net ${pl.netProfit < 0 ? 'Loss' : 'Profit'}: ${rupees(Math.abs(pl.netProfit))}`),
    ];
  } else if (kind === 'bs') {
    const bs = balanceSheet(state.ledgers, state.vouchers, to, state.items);
    body = [
      h(
        'div',
        { class: 'split' },
        sideTable('Liabilities', bs.liabilities, 'Total', bs.totalLiabilities),
        sideTable('Assets', bs.assets, 'Total', bs.totalAssets),
      ),
      h('p', { class: 'result', id: 'difference' }, `Difference: ${rupees(Math.abs(bs.totalLiabilities - bs.totalAssets))}`),
    ];
  } else if (Object.hasOwn(biz.reports, kind)) {
    body = biz.reports[kind]({ from, to });
  } else {
    const tb = trialBalance(state.ledgers, state.vouchers, to, state.items);
    body = [
      groupBlocks(tb.rows, ['dr', 'cr'], [col('Ledger'), num('Debit'), num('Credit')]),
      h('p', { class: 'result' }, `Total Debit: ${rupees(tb.totalDr)} · Total Credit: ${rupees(tb.totalCr)}`),
      h('p', { class: 'result', id: 'difference' }, `Difference: ${rupees(Math.abs(tb.difference))}`),
      tb.difference !== 0 &&
        h('p', { class: 'error' }, `Opening balances me ${rupees(Math.abs(tb.difference))} ka farak hai — ledgers ke opening balance check karein.`),
    ];
  }

  return [
    h(
      'div',
      { class: 'tabs' },
      Object.entries(REPORTS).map(([key, label]) => h('a', { class: `tab${key === kind ? ' active' : ''}`, href: `#reports/${key}` }, label)),
    ),
    h('h2', {}, REPORTS[kind] ?? REPORTS.trial),
    h('div', { class: 'filters' }, ['pl', 'stock', 'gst'].includes(kind) && dateFilter('Se', 'from', from), dateFilter('Tak', 'to', to), ['pl', 'bs', 'trial'].includes(kind) && detailToggle(), printButton()),
    body,
  ];
}

/* ── shell + router ──────────────────────────────────────── */

const kit = dialogKit(h);
// Screens take the work date (F2) as "today", so new entries and reports follow it.
const ui = { state, h, field, table, col, num, rupees, showDate, today: workDate, workDate, fyStart, toast, api, run, loadBooks, render, ledgerDialog, createHere, kit, info };
const masters = masterViews(ui);
const biz = businessViews({ ...ui, masters, amountInWords });
const tools = toolViews({ ...ui, download: biz.download, switchCompany });
const extras = extraViews({ ...ui, download: biz.download }, masters);
const viewMore = moreReports({ ...ui, csvButton: biz.csvButton, download: biz.download }, masters);
const hub = masterHub({ ...ui, masters, biz, switchCompany, download: biz.download });

function switchCompany(id) {
  localStorage.setItem('company', id);
  state.draft = null;
  state.period = null;
  state.filters = { from: '', to: '', type: '' };
  biz.reset();
  masters.reset();
  tools.reset();
  extras.reset();
  run(null, async () => {
    await loadBooks();
    location.hash = '#home';
    render();
  });
}

const VIEWS = {
  home: viewHome,
  voucher: viewVoucher,
  daybook: viewDayBook,
  ledgers: viewLedgers,
  ledger: viewStatement,
  reports: viewReports,
  invoice: biz.viewInvoice,
  items: biz.viewItems,
  settings: biz.viewSettings,
  create: () => hub.viewCreate(),
  alter: (kind) => hub.viewAlter(kind),
  chart: (tab) => hub.viewChart(tab),
  company: () => hub.viewCompany(),
  masters: (kind) => masters.viewMasters(kind),
  doc: (mode, value) => masters.viewDoc(mode, value),
  payroll: () => masters.viewPayroll(),
  more: (key) => viewMore(key),
  tools: (key) => tools.view(key),
  extra: (key) => extras.view(key),
};

const route = () => location.hash.slice(1).split('/');

function render() {
  if (!state.user) return;
  const [name, param, extra] = route();
  const view = Object.hasOwn(VIEWS, name) ? name : 'home';
  // Keep the cursor where it was when a screen redraws itself.
  const fields = () => [...root.querySelectorAll('.page input, .page select')];
  const focused = shownHash === location.hash ? fields().indexOf(document.activeElement) : -1;
  shownHash = location.hash;

  const closed = hidden().includes(view) || hidden().includes(`${view}/${param ?? 'trial'}`);
  root.replaceChildren(...classic.frame(closed ? [h('p', {}, 'Ye screen Owner ne aapke liye band ki hai.')] : VIEWS[view](param, extra)));
  if (focused >= 0) fields()[focused]?.focus();
  else if (view === 'home') root.querySelector('.menu-item')?.focus();
  else if (view === 'voucher') root.querySelector('.page form input')?.focus();
  else root.querySelector('.page .menu-item')?.focus();
}

let shownHash = null;

const logout = () =>
  run(null, async () => {
    await api('POST', 'logout', {});
    signedOut();
    history.replaceState(null, '', location.pathname);
    renderAuth();
  });

const classic = classicShell({ state, h, workDate, period, newVoucher, switchCompany, setDate, setPeriod, createHere, companyDialog: (alter) => hub.companyDialog(alter), logout, kit });

// Anything typed into a screen's form makes Esc ask before leaving.
document.addEventListener('input', (event) => {
  if (event.target.closest?.('.page form')) state.dirty = true;
});

window.addEventListener('hashchange', () => {
  biz.leave(route());
  state.dirty = false;
  classic.moved(location.hash);
  // Leaving an edit screen throws away unsaved changes to that old voucher.
  if (state.draft?.id && route()[1] !== state.draft.id) state.draft = null;
  render();
  window.scrollTo(0, 0);
});

window.addEventListener('keydown', (event) => {
  if (state.user && event.altKey && event.key === 'F1') {
    event.preventDefault();
    state.filters.detailed = !state.filters.detailed;
    render();
    return;
  }
  classic.keys(event);
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  const type = SHORTCUTS[event.key];
  if (!type || !state.user || state.user.role === 'viewer' || blockedTypes().includes(type) || document.querySelector('dialog[open]')) return;
  event.preventDefault();
  if (location.hash === '#voucher' && state.draft && !state.draft.id) switchType(type);
  else newVoucher(type);
});

async function boot() {
  try {
    const me = await api('GET', 'me');
    state.signupOpen = me.signupOpen;
    state.user = me.user;
    if (!state.user) return renderAuth();
    await loadBooks();
    classic.moved(location.hash);
    render();
    if (!navigator.onLine) toast('Internet nahi hai: pichhla data dikh raha hai, save nahi hoga.', 'bad');
    else biz.autoBackup();
  } catch (err) {
    if (err.code === 'db_not_connected') return renderNoDatabase();
    root.replaceChildren(
      h('main', { class: 'auth' }, h('p', { class: 'error' }, err.message), h('button', { class: 'btn', onclick: () => location.reload() }, 'Dobara try karein')),
    );
  }
}

boot();
navigator.serviceWorker?.register('/sw.js').catch(() => {});
