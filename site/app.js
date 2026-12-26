/**
 * Bahi Khata web app: login, vouchers, ledgers and reports.
 * All user text goes into the page through h(), never through innerHTML.
 */
import {
  BILL_TYPES,
  CASH_GROUPS,
  DOC_TYPES,
  INVOICE_KINDS,
  NON_BOOK_TYPES,
  REGISTRATION_TYPES,
  STATES,
  VOUCHER_TYPES,
  amountInWords,
  balanceSheet,
  balances,
  billsProblem,
  computeAcctInvoice,
  financialYear,
  formatDrCr,
  formatMoney,
  groupLabel,
  groupList,
  ledgerGroup,
  numberOf,
  pendingBills,
  profitAndLoss,
  rootGroup,
  toPaise,
  trialBalance,
  typeLabel,
  voucherProblem,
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
  state.vouchers = data.vouchers.filter((v) => !v.meta?.cancelled && !v.meta?.optional && !NON_BOOK_TYPES.includes(v.type) && !(v.meta?.postDated && v.date > today()));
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
  if (v.meta?.cancelled) return h('div', { class: 'muted' }, '(Cancelled) — books aur stock me nahi ginta');
  if (v.doc) return h('div', {}, v.doc.lines.map((l) => h('div', {}, `${l.name} × ${l.qty}`)));
  const names = (sign) => v.entries.filter((e) => Math.sign(e.amount) === sign).map((e) => ledgerName(e.ledgerId)).join(', ');
  return h('div', {}, h('div', {}, `Dr ${names(1)}`), h('div', {}, `Cr ${names(-1)}`), v.narration && h('div', { class: 'muted small' }, v.narration));
}

const voucherTotal = (v) => v.entries.reduce((total, e) => total + Math.max(e.amount, 0), 0);

function voucherRows(vouchers) {
  return vouchers.map((v) => [
    showDate(v.date),
    voucherLink(v),
    voucherParticulars(v),
    rupees(voucherTotal(v)),
  ]);
}

/** A voucher's link; the one in focus is the voucher Alt+X / Alt+D / Alt+2 / Alt+I act on. */
function voucherLink(v) {
  const tags = `${v.meta?.cancelled ? ' (Cancelled)' : ''}${v.meta?.optional ? ' (Optional)' : ''}${v.meta?.postDated ? ' (Post-dated)' : ''}`;
  return h('a', { href: `#voucher/${v.id}`, 'data-voucher': v.id, class: v.id === state.picked ? 'picked' : null }, `${typeLabel(v)} #${numberOf(v)}${tags}`);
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

/** Sales, Purchase and the two notes can also be made as an invoice. */
const KIND_OF = { Sales: 'sales', Purchase: 'purchase', 'Credit Note': 'credit_note', 'Debit Note': 'debit_note' };
/** Single entry mode: the side the cash / bank account takes. */
const ACCOUNT_SIDE = { Payment: 'Cr', Receipt: 'Dr', Contra: 'Dr' };
const formsOf = (type) => (ACCOUNT_SIDE[type] ? ['double', 'single'] : KIND_OF[type] ? ['double', 'acct'] : ['double']);
const formLabel = (type, form) => ({ single: 'Single Entry', acct: 'Accounting Invoice' }[form] ?? (KIND_OF[type] ? 'As Voucher' : 'Double Entry'));
const otherSide = (side) => (side === 'Dr' ? 'Cr' : 'Dr');
const isCash = (l) => CASH_GROUPS.includes(l?.group);
const numbering = (type) => state.masters.find((m) => m.kind === 'numbering' && m.name === type)?.data;
/** Bill-by-bill is on for parties unless switched off in the ledger, and off elsewhere unless switched on. */
function isBillWise(id) {
  const ledger = ledgerById(id);
  return Boolean(ledger) && (masters.extra('ledgerx', id).billWise ?? ['Sundry Debtors', 'Sundry Creditors'].includes(ledger.group));
}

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
  const wanted = localStorage.getItem(`form:${type}`);
  const form = formsOf(type).includes(wanted) ? wanted : 'double';
  const kind = INVOICE_KINDS[KIND_OF[type]];
  return {
    id: null,
    type,
    date,
    narration: '',
    meta: {},
    form,
    account: cash,
    lines: form === 'single'
      ? [{ side: otherSide(ACCOUNT_SIDE[type]), ledgerId: '', amount: '' }]
      : [{ side: 'Dr', ledgerId: dr, amount: '' }, { side: 'Cr', ledgerId: cr, amount: '' }],
    acct: { partyId: '', interstate: false, discount: '', lines: [{ ledgerId: kind ? first(kind.group) : '', amount: '', gst: '' }] },
  };
}

function newVoucher(type) {
  state.draft = freshDraft(type, state.draft?.date);
  if (location.hash === '#voucher') render();
  else location.hash = '#voucher';
}

const plain = (paise) => (Math.abs(paise) / 100).toFixed(2);

function draftFrom(voucher) {
  const meta = { ...voucher.meta };
  let lines = voucher.entries.map((e) => ({ side: e.amount > 0 ? 'Dr' : 'Cr', ledgerId: e.ledgerId, amount: plain(e.amount) }));
  // Bill-wise rows go to the line of their ledger when that is unmistakable.
  const bills = meta.bills ?? [];
  const lineOf = (b) => lines.filter((l) => l.ledgerId === b.ledgerId);
  const billsOnLines = bills.every((b) => lineOf(b).length === 1 && (lineOf(b)[0].side === 'Dr') === b.amount > 0);
  if (billsOnLines) for (const b of bills) (lineOf(b)[0].bills ??= []).push({ type: b.type || 'New Ref', ref: b.ref || '', amount: plain(b.amount) });
  const side = ACCOUNT_SIDE[voucher.type];
  const accounts = lines.filter((l) => l.side === side);
  const single = !meta.acct && meta.mode === 'single' && accounts.length === 1;
  if (single) lines = lines.filter((l) => l !== accounts[0]);
  const a = meta.acct;
  return {
    id: voucher.id,
    number: voucher.number,
    type: voucher.type,
    date: voucher.date,
    narration: voucher.narration,
    meta,
    form: a ? 'acct' : single ? 'single' : 'double',
    account: single ? accounts[0].ledgerId : '',
    billsOnLines,
    lines,
    acct: a
      ? { partyId: a.party.id, interstate: a.interstate, discount: a.discount ? plain(a.discount) : '', lines: a.lines.map((l) => ({ ledgerId: l.ledgerId, amount: plain(l.amount), gst: l.gst || '' })) }
      : freshDraft(voucher.type).acct,
  };
}

const signed = (line) => (toPaise(line.amount) ?? 0) * (line.side === 'Dr' ? 1 : -1);

/** Tally's "Bill-wise Details" pop-up for one party line: New Ref, Agst Ref, Advance or On Account. */
function billDialog(draft, line, done) {
  const amount = toPaise(line.amount) ?? 0;
  if (!amount) return toast('Pehle amount daalein.', 'bad');
  const sign = line.side === 'Dr' ? 1 : -1;
  // Bills this amount can settle are the ones standing on the other side.
  const open = pendingBills(line.ledgerId, state.vouchers, masters.extra('ledgerx', line.ledgerId).openBills, draft.id ?? '').filter((b) => Math.sign(b.amount) === -sign);
  const rows = (line.bills?.length ? line.bills : [{ type: open.length ? 'Agst Ref' : 'New Ref', ref: open.length ? open[0].ref : draft.meta.reference || '', amount: line.amount }]).map((b) => ({ ...b }));
  const body = h('div', {});
  const left = h('p', { class: 'totals' });
  const total = () => rows.reduce((t, r) => t + (toPaise(r.amount) ?? 0), 0);
  const tally = () => {
    const rest = amount - total();
    left.textContent = rest ? `Baaki: ${rupees(Math.abs(rest))} ${rest > 0 ? 'aur baantna hai' : 'zyada ho gaya'}` : `Total ${rupees(amount)} ${line.side} — barabar`;
    left.className = `totals${rest ? '' : ' ok'}`;
  };
  const draw = () => {
    body.replaceChildren(
      h('div', { class: 'bill-line line-head' }, h('span', {}, 'Type of Ref'), h('span', {}, 'Name'), h('span', {}, 'Amount'), h('span', {})),
      ...rows.map((row, i) => h('div', { class: 'bill-line' },
        h('select', { 'aria-label': 'Type of Ref', value: row.type, onchange: (e) => { row.type = e.target.value; if (row.type === 'On Account') row.ref = ''; draw(); } }, BILL_TYPES.map((t) => h('option', { value: t }, t))),
        h('input', { 'aria-label': 'Bill name', maxlength: 60, list: 'open-bills', disabled: row.type === 'On Account', placeholder: row.type === 'On Account' ? '—' : 'Bill no.', value: row.ref, oninput: (e) => (row.ref = e.target.value) }),
        h('input', { 'aria-label': 'Bill amount', class: 'amount', inputmode: 'decimal', value: row.amount, oninput: (e) => { row.amount = e.target.value; tally(); } }),
        h('button', { type: 'button', class: 'btn icon', title: 'Hatayein', disabled: rows.length < 2, onclick: () => { rows.splice(i, 1); draw(); } }, '×'))),
      h('button', { type: 'button', class: 'btn small', onclick: () => { rows.push({ type: 'New Ref', ref: '', amount: plain(Math.max(amount - total(), 0)) }); draw(); } }, '+ Bill'),
      open.length > 0 && h('div', { class: 'pending' }, h('h4', {}, 'Pending Bills (Agst Ref ke liye chunein)'),
        open.map((b) => h('button', { type: 'button', class: 'menu-item', onclick: () => {
          const row = rows.find((r) => !r.ref && r.type !== 'On Account') ?? rows[rows.push({ type: 'Agst Ref', ref: '', amount: '' }) - 1];
          Object.assign(row, { type: 'Agst Ref', ref: b.ref, amount: row.amount || plain(Math.min(Math.abs(b.amount), Math.max(amount - total(), 0))) });
          draw();
        } }, h('span', {}, `${b.ref}${b.date ? ` · ${showDate(b.date)}` : ''}`), h('small', {}, formatDrCr(b.amount))))),
    );
    tally();
  };
  const dialog = h('dialog', { class: 'bills' },
    h('form', {
      onsubmit: (event) => {
        event.preventDefault();
        const kept = rows.filter((r) => r.ref.trim() || r.amount);
        if (kept.some((r) => !toPaise(r.amount))) return toast('Har bill me sahi amount daalein.', 'bad');
        if (kept.some((r) => r.type !== 'On Account' && !r.ref.trim())) return toast('Bill ka naam (reference) daalein.', 'bad');
        if (total() !== amount) return toast(`Bill-wise ka jod ${rupees(amount)} hona chahiye.`, 'bad');
        line.bills = kept.map((r) => ({ type: r.type, ref: r.type === 'On Account' ? '' : r.ref.trim(), amount: r.amount }));
        state.dirty = true;
        dialog.close();
        done();
      },
    },
      h('h3', {}, `Bill-wise Details for: ${ledgerName(line.ledgerId)}`),
      h('p', { class: 'muted small' }, `Upto: ${rupees(amount)} ${line.side}`),
      h('datalist', { id: 'open-bills' }, open.map((b) => h('option', { value: b.ref }))),
      body, left,
      h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'submit' }, 'Accept'),
        line.bills && h('button', { type: 'button', class: 'btn', onclick: () => { delete line.bills; dialog.close(); done(); } }, 'Bill-wise hatayein'),
        h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel'))));
  draw();
  kit.modal(dialog);
  dialog.querySelector('select')?.focus();
}

/** A cancelled voucher keeps its number and date, and nothing else. */
function cancelledCard(voucher) {
  return [
    h('h2', { class: 'screen' }, `${voucher.type} No. ${numberOf(voucher)} — Cancelled`),
    h('div', { class: 'card' },
      h('p', {}, `Tarikh: ${showDate(voucher.date)}`),
      h('p', { class: 'muted' }, 'Ye voucher cancel ho chuka hai: iska number bana rehta hai, par accounts aur stock par koi asar nahi. Ise wapas chalu nahi kiya ja sakta.'),
      voucher.narration && h('p', {}, `Narration: ${voucher.narration}`),
      h('div', { class: 'row' }, h('a', { class: 'btn', href: '#daybook' }, 'Day Book'), deleteVoucherButton(voucher))),
  ];
}

function viewVoucher(id) {
  if (id) {
    const voucher = state.allVouchers.find((v) => v.id === id);
    if (!voucher) return [h('p', {}, 'Voucher nahi mila.')];
    if (voucher.meta?.cancelled) return cancelledCard(voucher);
    if (voucher.doc) return masters.viewDoc('edit', id);
    if (voucher.invoice) return biz.invoiceDocument(voucher);
    if (state.draft?.id !== id) state.draft = draftFrom(voucher);
  } else if (!state.draft || state.draft.id) {
    state.draft = freshDraft('Payment');
  }
  const draft = state.draft;
  const { meta } = draft;
  const kindKey = KIND_OF[draft.type];
  const acct = draft.form === 'acct';
  const single = draft.form === 'single';

  const acctLines = () => draft.acct.lines.filter((l) => l.ledgerId || l.amount).map((l) => ({ ledgerId: l.ledgerId, amount: toPaise(l.amount), gst: Number(l.gst || 0) }));
  const acctCalc = () => computeAcctInvoice(acctLines().filter((l) => l.amount), draft.acct.interstate, toPaise(draft.acct.discount || '0') ?? 0);

  const totals = h('p', { class: 'totals' });
  const updateTotals = () => {
    if (acct) {
      const t = acctCalc();
      const tax = draft.acct.interstate ? `IGST ${rupees(t.igst)}` : `CGST ${rupees(t.cgst)} · SGST ${rupees(t.sgst)}`;
      totals.textContent = `Taxable ${rupees(t.taxable)}${t.discount ? ` (discount ${rupees(t.discount)} ghata kar)` : ''} · ${tax} · Round off ${formatMoney(t.roundOff)} · Total ${rupees(t.total)}`;
      totals.className = `totals${t.total > 0 ? ' ok' : ''}`;
      return;
    }
    const cr = draft.lines.reduce((t, l) => t - Math.min(signed(l), 0), 0);
    const dr = draft.lines.reduce((t, l) => t + Math.max(signed(l), 0), 0);
    if (single) {
      totals.textContent = `Total ${rupees(dr + cr)}  ·  ${ACCOUNT_SIDE[draft.type]} ${ledgerName(draft.account)}`;
      totals.className = `totals${dr + cr > 0 ? ' ok' : ''}`;
      return;
    }
    totals.textContent = `Dr ${rupees(dr)}  ·  Cr ${rupees(cr)}${dr === cr ? '' : `  ·  Farak ${rupees(Math.abs(dr - cr))} — save nahi hoga`}`;
    totals.className = `totals${dr === cr && dr > 0 ? ' ok' : ''}`;
  };

  const cashOnly = draft.type === 'Contra';
  const options = (list = cashOnly ? state.ledgers.filter(isCash) : state.ledgers) => [
    h('option', { value: '' }, '— ledger chunein —'),
    ...list.map((l) => h('option', { value: l.id }, l.name)),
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
        // One bill only: it follows the amount of its line.
        if (line.bills?.length === 1) line.bills[0].amount = line.amount;
        updateTotals();
      },
      // Like Tally: a party kept bill-by-bill asks which bill the amount belongs to.
      onchange: () => {
        if (isBillWise(line.ledgerId) && toPaise(line.amount) && !line.bills) billDialog(draft, line, render);
      },
      // Like Tally: an empty box is filled with the balancing amount.
      onfocus: (e) => {
        if (line.amount || single) return;
        const others = draft.lines.reduce((t, l) => t + signed(l), 0);
        const need = line.side === 'Dr' ? -others : others;
        if (need <= 0) return;
        line.amount = e.target.value = (need / 100).toFixed(2);
        e.target.select();
        updateTotals();
      },
    });
    return [h(
      'div',
      { class: 'line' },
      single
        ? h('span', { class: 'side' }, line.side)
        : h(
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
      h('select', { class: 'ledger', 'aria-label': `Line ${index + 1} ledger`, 'data-create': 'ledger', value: line.ledgerId, onchange: (e) => {
        const was = isBillWise(line.ledgerId);
        line.ledgerId = e.target.value;
        delete line.bills;
        if (was !== isBillWise(line.ledgerId)) render();
      } }, options()),
      amount,
      h(
        'button',
        {
          type: 'button',
          class: 'btn icon',
          title: 'Line hatayein',
          disabled: draft.lines.length <= (single ? 1 : 2),
          onclick: () => {
            draft.lines.splice(index, 1);
            render();
          },
        },
        '×',
      ),
    ), isBillWise(line.ledgerId) && h('div', { class: 'bill-row' },
      h('button', { type: 'button', class: 'btn small bill-wise', onclick: () => billDialog(draft, line, render) }, 'Bill-wise'),
      h('span', { class: 'muted small' }, line.bills?.length ? line.bills.map((b) => `${b.type}${b.ref ? ` ${b.ref}` : ''}: ${b.amount}`).join(' · ') : 'On Account (koi bill nahi chuna)'))];
  };

  /** Accounting invoice: party, then ledger amounts with GST %; tax, discount and round off work themselves out. */
  const acctSection = () => {
    const a = draft.acct;
    const kind = INVOICE_KINDS[kindKey];
    const parties = state.ledgers.filter((l) => ['Sundry Debtors', 'Sundry Creditors', ...CASH_GROUPS].includes(l.group));
    const heads = state.ledgers.filter((l) => !parties.includes(l) && l.group !== 'Duties & Taxes');
    const bind = (object, key) => ({ value: object[key], oninput: (e) => { object[key] = e.target.value; updateTotals(); } });
    return [
      h('div', { class: 'row' },
        masters.labelled('Party A/c name', h('select', { class: 'party', required: true, 'data-create': 'ledger', value: a.partyId, onchange: (e) => {
          a.partyId = e.target.value;
          a.interstate = biz.isInterstate(ledgerById(a.partyId));
          render();
        } }, options(parties))),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: a.interstate, onchange: (e) => { a.interstate = e.target.checked; updateTotals(); } }), 'Dusre state ka (IGST lagega)')),
      h('p', { class: 'muted small' }, `${kind.tax} ${a.interstate ? 'IGST' : 'CGST + SGST'} party ke state se apne aap; bill poore rupaye me round hota hai.`),
      h('div', { class: 'acct-line line-head' }, h('span', {}, 'Particulars (ledger)'), h('span', {}, 'Amount'), h('span', {}, 'GST %'), h('span', {})),
      a.lines.map((line, index) => h('div', { class: 'acct-line' },
        h('select', { class: 'ledger', 'aria-label': `Line ${index + 1} ledger`, 'data-create': 'ledger', value: line.ledgerId, onchange: (e) => (line.ledgerId = e.target.value) }, options(heads)),
        h('input', { class: 'amount', inputmode: 'decimal', placeholder: 'Amount', 'aria-label': `Line ${index + 1} amount`, ...bind(line, 'amount') }),
        h('input', { class: 'gst', inputmode: 'decimal', placeholder: '0', 'aria-label': `Line ${index + 1} GST %`, ...bind(line, 'gst') }),
        h('button', { type: 'button', class: 'btn icon', title: 'Line hatayein', disabled: a.lines.length < 2, onclick: () => { a.lines.splice(index, 1); render(); } }, '×'))),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn small', onclick: () => { a.lines.push({ ledgerId: '', amount: '', gst: '' }); render(); } }, '+ Line'),
        field('Discount ₹ (tax se pehle)', { class: 'discount', inputmode: 'decimal', ...bind(a, 'discount') })),
    ];
  };

  const save = h('button', { class: 'btn primary write', type: 'submit' }, draft.id ? 'Badlav save karein' : 'Save voucher');

  const form = h(
    'form',
    {
      class: 'card',
      onsubmit: (event) => {
        event.preventDefault();
        run(save, async () => {
          let entries;
          if (acct) {
            const a = draft.acct;
            const lines = acctLines();
            if (!a.partyId) throw new Error('Party chunein.');
            if (!lines.length || lines.some((l) => !l.ledgerId || !l.amount || !(l.gst >= 0 && l.gst <= 100))) throw new Error('Har line me ledger, amount aur GST % sahi daalein.');
            const discount = toPaise(a.discount || '0');
            if (discount === null || discount >= lines.reduce((t, l) => t + l.amount, 0)) throw new Error('Discount galat hai.');
            const calc = computeAcctInvoice(lines, a.interstate, discount);
            if (calc.total <= 0) throw new Error('Invoice total galat hai.');
            meta.acct = { kind: kindKey, partyId: a.partyId, interstate: a.interstate, discount, lines };
            delete meta.mode;
            // The bill is a new reference of the party (a note goes against one), named by the reference number.
            const side = INVOICE_KINDS[kindKey].partyDr ? 1 : -1;
            if (isBillWise(a.partyId) && meta.reference?.trim()) meta.bills = [{ ledgerId: a.partyId, type: ['sales', 'purchase'].includes(kindKey) ? 'New Ref' : 'Agst Ref', ref: meta.reference.trim(), amount: side * calc.total }];
            else delete meta.bills;
          } else {
            delete meta.acct;
            let used = draft.lines.filter((l) => l.ledgerId || l.amount);
            if (single) {
              if (!draft.account) throw new Error('Account (Cash / Bank) chunein.');
              if (!used.length || used.some((l) => !toPaise(l.amount))) throw new Error('Har line me sahi amount daalein.');
              const total = used.reduce((t, l) => t + toPaise(l.amount), 0);
              used = [{ side: ACCOUNT_SIDE[draft.type], ledgerId: draft.account, amount: (total / 100).toFixed(2) }, ...used];
              meta.mode = 'single';
            } else {
              delete meta.mode;
              // Only one amount left blank: fill it with whatever balances the voucher.
              const blank = used.filter((l) => !l.amount);
              if (blank.length === 1) {
                const need = -used.reduce((t, l) => t + signed(l), 0) * (blank[0].side === 'Dr' ? 1 : -1);
                if (need > 0) blank[0].amount = (need / 100).toFixed(2);
              }
            }
            const posting = () => used.map((l) => ({ ledgerId: l.ledgerId, amount: signed(l) }));
            // Never post unless total Dr equals total Cr; the server checks the same rule again.
            const problem = voucherProblem(draft.type, posting(), (ledgerId) => ledgerById(ledgerId)?.group);
            if (problem) throw new Error(problem);
            await offerTds(draft, used);
            entries = posting();

            const bills = used.flatMap((l) => (l.bills ?? []).map((b) => ({ ledgerId: l.ledgerId, type: b.type, ref: b.ref, amount: (l.side === 'Dr' ? 1 : -1) * (toPaise(b.amount) ?? 0) })));
            // Imported bill-wise / cost splits no longer apply once the voucher's figures change.
            const old = draft.id && state.allVouchers.find((v) => v.id === draft.id);
            const changed = old && JSON.stringify(old.entries.map((e) => [e.ledgerId, e.amount])) !== JSON.stringify(entries.map((e) => [e.ledgerId, e.amount]));
            if (bills.length) meta.bills = bills;
            else if (draft.billsOnLines !== false || changed || (meta.bills && meta.billRef !== meta.bills[0]?.ref)) delete meta.bills;
            if (changed || (meta.costs && meta.costCentre !== meta.costs[0]?.centre)) delete meta.costs;
            const billProblem = billsProblem(meta.bills, entries);
            if (billProblem) throw new Error(billProblem);
          }
          if (numbering(draft.type)?.method === 'manual' && !meta.voucherNo?.trim()) throw new Error('Voucher number daalein (is type me manual numbering hai).');
          const body = {
            type: draft.type,
            date: draft.date,
            narration: draft.narration,
            meta,
            ...(entries && { entries }),
            ...(draft.insertBefore && { insertBefore: draft.insertBefore }),
          };
          await api(draft.id ? 'PUT' : 'POST', draft.id ? `vouchers/${draft.id}` : 'vouchers', body);
          await loadBooks();
          toast(`${draft.type} voucher save ho gaya.`);
          if (draft.id || draft.insertBefore) {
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
      'div',
      { class: 'row vch-head' },
      h(
        'label',
        { class: 'field' },
        h('span', {}, 'Tarikh'),
        h('input', { type: 'date', required: true, disabled: Boolean(draft.insertBefore), value: draft.date, onchange: (e) => (draft.date = e.target.value) }),
      ),
      numbering(draft.type)?.method === 'manual'
        ? field('Voucher No. (manual)', { class: 'vch-no', maxlength: 40, required: true, value: meta.voucherNo ?? '', oninput: (e) => (meta.voucherNo = e.target.value) })
        : field('Voucher No.', { class: 'vch-no', disabled: true, value: draft.id ? numberOf(draft) : 'Auto' }),
      field('Reference no.', { class: 'vch-ref', maxlength: 40, value: meta.reference ?? '', oninput: (e) => (meta.reference = e.target.value) }),
      field('Reference date', { type: 'date', value: meta.refDate ?? '', onchange: (e) => (meta.refDate = e.target.value) }),
    ),
    draft.insertBefore && h('p', { class: 'muted small' }, 'Insert (Alt+I): ye voucher chune hue voucher se theek pehle, usi tarikh par judega.'),
    h('p', { class: 'muted small' }, HINTS[draft.type]),
    acct ? acctSection() : [
      single && masters.labelled(`Account (${ACCOUNT_SIDE[draft.type]}) — Cash / Bank`, h('select', { class: 'account', required: true, 'data-create': 'ledger', value: draft.account, onchange: (e) => { draft.account = e.target.value; updateTotals(); } }, options(state.ledgers.filter(isCash)))),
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
              draft.lines.push({ side: single ? otherSide(ACCOUNT_SIDE[draft.type]) : 'Dr', ledgerId: '', amount: '' });
              render();
            },
          },
          '+ Line',
        ),
        h('button', { type: 'button', class: 'btn small', onclick: () => ledgerDialog() }, '+ Naya ledger'),
      ),
    ],
    totals,
    extraDetails(draft),
    h(
      'label',
      { class: 'field' },
      h('span', {}, 'Narration'),
      h('input', { maxlength: 500, value: draft.narration, oninput: (e) => (draft.narration = e.target.value) }),
    ),
    h('div', { class: 'row' }, save,
      draft.id && h('button', { type: 'button', class: 'btn write', onclick: () => voucherAction('duplicate') }, 'Duplicate (Alt+2)'),
      draft.id && h('button', { type: 'button', class: 'btn write', onclick: () => voucherAction('cancel') }, 'Cancel voucher (Alt+X)'),
      draft.id && deleteVoucherButton(draft)),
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
  // How the voucher is entered: single / double entry, or item invoice / accounting invoice / as voucher.
  const setForm = (name) => {
    localStorage.setItem(`form:${draft.type}`, name);
    state.draft = { ...freshDraft(draft.type, draft.date), narration: draft.narration, insertBefore: draft.insertBefore };
    render();
  };
  const modes = !draft.id && formsOf(draft.type).length > 1 && h('div', { class: 'tabs modes' },
    kindKey && h('a', { class: 'tab', href: `#invoice/new/${kindKey}` }, 'Item Invoice'),
    formsOf(draft.type).map((name) => h('button', { type: 'button', class: `tab${draft.form === name ? ' active' : ''}`, onclick: () => setForm(name) }, formLabel(draft.type, name))));

  return [
    h('h2', { class: 'screen' }, draft.id ? `Accounting Voucher Alteration — ${draft.type} No. ${numberOf(draft)}` : `Accounting Voucher Creation — ${draft.type}`),
    !draft.id && h('div', { class: 'tabs' }, tabs),
    modes,
    form,
  ];
}

/* ── Alt+X cancel · Alt+D delete · Alt+2 duplicate · Alt+I insert ── */

/** The voucher the keys act on: the open one, else the row in focus (or last touched) in Day Book / Ledger Vouchers. */
function pickedVoucher() {
  const [view, id] = route();
  const wanted = view === 'voucher' ? id : document.activeElement?.dataset?.voucher || state.picked;
  return state.allVouchers.find((v) => v.id === wanted);
}

async function voucherAction(name, v = pickedVoucher()) {
  if (state.user.role === 'viewer') return;
  if (!v) return toast('Pehle voucher chunein (Up / Down ya us par tap).', 'bad');
  const label = `${typeLabel(v)} #${numberOf(v)}`;
  if (blockedTypes().includes(v.type)) return toast('Is voucher type ki permission nahi hai.', 'bad');
  if (name === 'remove') {
    if (state.user.role !== 'owner') return toast('Delete sirf Owner kar sakta hai.', 'bad');
    if (!(await kit.ask(`Delete ${label}?`))) return;
    return run(null, async () => {
      await api('DELETE', `vouchers/${v.id}`);
      await loadBooks();
      state.draft = null;
      toast(`${label} delete ho gaya.`);
      if (route()[0] === 'voucher') location.hash = '#daybook';
      else render();
    });
  }
  if (v.meta?.cancelled) return toast('Ye voucher cancel ho chuka hai.', 'bad');
  if (name === 'cancel') {
    if (!(await kit.ask(`Cancel ${label}? Number bana rahega, par accounts aur stock se hat jayega. Ye wapas nahi hota.`))) return;
    return run(null, async () => {
      await api('POST', `cancel/${v.id}`, {});
      await loadBooks();
      state.draft = null;
      toast(`${label} cancel ho gaya.`);
      if (route()[0] === 'voucher') location.hash = '#daybook';
      else render();
    });
  }
  if (name === 'duplicate') {
    if (v.doc) return masters.copyDoc(v);
    if (v.invoice) return biz.copyInvoice(v);
    const copy = { ...draftFrom(v), id: null, number: undefined };
    for (const key of ['voucherNo', 'irn', 'ackNo', 'ewayNo', 'signedQr', 'bankDate', 'chequeNo', 'payroll', 'tds']) delete copy.meta[key];
    state.draft = copy;
    toast(`${label} ki copy — badal kar save karein.`);
  } else {
    // Insert: a new voucher of the same type, on the same day, just above the chosen one.
    if (!VOUCHER_TYPES.includes(v.type) || v.invoice) return toast('Insert (Alt+I) accounting voucher par chalta hai.', 'bad');
    state.draft = { ...freshDraft(v.type, v.date), insertBefore: v.id };
  }
  if (location.hash === '#voucher') render();
  else location.hash = '#voucher';
}

const voucherActions = () => h('div', { class: 'row vch-actions' },
  [['duplicate', 'Alt+2', 'Duplicate'], ['insert', 'Alt+I', 'Insert'], ['cancel', 'Alt+X', 'Cancel'], ['remove', 'Alt+D', 'Delete']].map(([name, key, label]) =>
    h('button', { type: 'button', class: `btn small ${name === 'remove' ? 'danger owner-only' : 'write'}`, onclick: () => voucherAction(name) }, h('u', {}, key), ` ${label}`)),
  h('span', { class: 'muted small' }, 'Voucher chunein (Up / Down ya tap), phir key dabayein.'));

document.addEventListener('focusin', (event) => {
  const id = event.target.dataset?.voucher;
  if (!id) return;
  state.picked = id;
  for (const a of document.querySelectorAll('a.picked')) a.classList.remove('picked');
  event.target.classList.add('picked');
});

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
  // The lines of one type rarely fit another (Contra takes only cash / bank), so a new type starts clean.
  if (!untouched && !confirm(`${draft.type} ki bhari hui lines hat jayengi. ${type} par jayein?`)) return;
  state.draft = { ...freshDraft(type, draft?.date), narration: draft?.narration ?? '' };
  render();
}

function deleteVoucherButton(voucher) {
  const button = h(
    'button',
    {
      type: 'button',
      class: 'btn danger owner-only',
      onclick: () => {
        if (!confirm(`${voucher.type} #${numberOf(voucher)} delete karein?`)) return;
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
    state.user.role !== 'viewer' && voucherActions(),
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
        voucherLink(v),
        against.join(', '),
        entry.amount > 0 ? rupees(entry.amount) : '',
        entry.amount < 0 ? rupees(-entry.amount) : '',
        formatDrCr(running),
      ]);
    }
  }

  return [
    h('h2', {}, `Ledger Vouchers — ${ledger.name}`),
    h('div', { class: 'filters' }, dateFilter('Se', 'from', from), dateFilter('Tak', 'to', to), printButton()),
    h('p', {}, `Opening balance: ${formatDrCr(figures.opening)}`),
    state.user.role !== 'viewer' && voucherActions(),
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
  // Day Book, Ledger Vouchers and an open voucher: Alt+X cancel, Alt+D delete, Alt+2 duplicate, Alt+I insert.
  if (state.user && event.altKey && !event.ctrlKey && !event.metaKey && !document.querySelector('dialog[open]') && (['daybook', 'ledger'].includes(route()[0]) || (route()[0] === 'voucher' && route()[1]))) {
    const action = { KeyX: 'cancel', KeyD: 'remove', Digit2: 'duplicate', KeyI: 'insert' }[event.code];
    if (action) {
      event.preventDefault();
      voucherAction(action);
      return;
    }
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
