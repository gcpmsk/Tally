import { DOC_TYPES, INVOICE_KINDS, VOUCHER_TYPES } from './books.js';
import { dialogKeys, topDialog } from './dialogs.js';

// TallyPrime key → position in DOC_TYPES.
const DOC_KEYS = { 'Ctrl+F8': 0, 'Ctrl+F9': 1, 'Alt+F8': 2, 'Alt+F9': 3, 'Ctrl+F6': 4, 'Ctrl+F5': 5, 'Alt+F7': 10, 'Ctrl+F7': 11 };
const STOCK_JOURNAL = 10;
const FIELDS = 'input:not([type=hidden]):not(:disabled), select:not(:disabled)';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** "2026-04-01" → "1-Apr-26", the way Tally writes dates. */
export const tallyDate = (iso, long = false) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d}-${MONTHS[m - 1]}-${long ? y : String(y).slice(2)}`;
};
const weekday = (iso) => DAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()];

const TITLES = { home: 'Gateway of Bahi Khata', voucher: 'Accounting Voucher', invoice: 'Item Invoice', doc: 'Inventory Voucher', daybook: 'Day Book', ledgers: 'Ledgers', ledger: 'Ledger Vouchers', reports: 'Reports',
  items: 'Stock Items', settings: 'Company Features / Configuration', masters: 'Masters', payroll: 'Payroll Voucher', more: 'Display More Reports', tools: 'Utilities', extra: 'POS & Extra Tools',
  group: 'Group Summary', stockitem: 'Stock Item Vouchers', create: 'Master Creation', alter: 'Master Alteration', chart: 'Chart of Accounts', company: 'Select Company' };

/**
 * The keyboard-first frame, laid out like TallyPrime: top menu, Gateway,
 * right-side button bar, Go To, and Enter / Esc / Ctrl+A on every screen.
 */
export function classicShell(app) {
  const { state, h, workDate, period, newVoucher, switchCompany, setDate, setPeriod, createHere, companyDialog, logout, kit } = app;
  const { ask, pickList, dateBox } = kit;
  const go = (hash) => () => (location.hash = hash);
  const canWrite = () => state.user.role !== 'viewer';
  const owner = () => state.user.role === 'owner';
  const view = () => location.hash.slice(1).split('/')[0] || 'home';
  const blocked = () => state.user?.rights?.types ?? [];

  /* [key, label, action, needsWrite] */
  const MENU = [
    ['MASTERS', [
      ['C', 'Create', go('#create'), true],
      ['A', 'Alter', go('#alter'), true],
      ['H', 'Chart of Accounts', go('#chart')],
    ]],
    ['TRANSACTIONS', [
      ['V', 'Vouchers', () => newVoucher('Payment'), true],
      ['K', 'Day Book', go('#daybook')],
    ]],
    ['UTILITIES', [
      ['N', 'Banking', go('#tools/banking')],
    ]],
    ['REPORTS', [
      ['B', 'Balance Sheet', go('#reports/bs')],
      ['P', 'Profit & Loss A/c', go('#reports/pl')],
      ['S', 'Stock Summary', go('#reports/stock')],
      ['R', 'Ratio Analysis', go('#more/ratios')],
      ['D', 'Display More Reports', go('#more')],
      ['O', 'Dashboard', go('#more/dashboard')],
    ]],
  ];
  const allowed = ([, , , write]) => !write || canWrite();
  const commands = () => MENU.flatMap(([, items]) => items).filter(allowed);

  /** Label with its hot-key letter highlighted, as in Tally. */
  function hot(key, label) {
    const at = label.includes(key) ? label.indexOf(key) : label.toUpperCase().indexOf(key);
    return at < 0 ? [label] : [label.slice(0, at), h('b', { class: 'hot' }, label[at]), label.slice(at + 1)];
  }

  const quit = async () => { if (await ask('Quit?')) logout(); };
  const changeDate = () => dateBox('Change Current Date (F2)', [['Current date', workDate()]], setDate);
  const changePeriod = () => { const p = period(); dateBox('Change Period (Alt+F2)', [['From', p.from], ['To', p.to]], setPeriod); };

  function gateway() {
    const p = period();
    const pair = (label, value, action) => h('button', { type: 'button', class: 'info', onclick: action }, h('span', {}, label), h('strong', {}, value));
    return h(
      'div',
      { class: 'gateway' },
      h(
        'section',
        { class: 'company', 'aria-label': 'Company information' },
        h('div', { class: 'info-pair' },
          pair('CURRENT PERIOD', `${tallyDate(p.from)} to ${tallyDate(p.to)}`, changePeriod),
          pair('CURRENT DATE', `${weekday(workDate())}, ${tallyDate(workDate(), true)}`, changeDate)),
        h('div', { class: 'company-list' },
          h('div', { class: 'company-head' }, h('span', {}, 'NAME OF COMPANY'), h('span', {}, 'DATE OF LAST ENTRY')),
          state.companies.map((c) => h('button', {
            type: 'button', class: `company-row${c.id === state.companyId ? ' open' : ''}`, title: c.id === state.companyId ? 'Khuli hui company' : 'Is company ko kholein',
            onclick: () => c.id !== state.companyId && switchCompany(c.id),
          }, h('span', {}, c.name), h('span', {}, c.lastEntry ? tallyDate(c.lastEntry) : 'No Vouchers Entered')))),
      ),
      h(
        'nav',
        { class: 'menu', 'aria-label': 'Gateway' },
        h('h2', {}, 'Gateway of Bahi Khata'),
        MENU.map(([title, items]) => [
          h('h3', {}, title),
          items.filter(allowed).map(([key, label, action]) => h('button', { type: 'button', class: 'menu-item', onclick: action }, hot(key, label))),
        ]),
        h('button', { type: 'button', class: 'menu-item quit', onclick: quit }, hot('Q', 'Quit')),
      ),
    );
  }

  /* ── top menu ──────────────────────────────────────────── */

  const print = () => app.print();
  const rows = (list) => list.filter((r) => r && (!r[3] || owner())).map(([label, action, hint]) => [label, typeof action === 'string' ? go(action) : action, hint]);

  function goTo() {
    if (topDialog()) return;
    pickList('Go To', rows([
      ['Gateway'],
      ...commands().map(([, label, action]) => [label, action]),
      ['Trial Balance', '#reports/trial'], ['GST Reports (GSTR-1 / 2 / 3B)', '#reports/gst'], ['Outstandings (Bill-wise Ageing)', '#reports/outstanding'], ['Day Book', '#daybook'], ['Cash / Bank Book', '#more/cashbank'], ['Sales Register', '#more/sales'], ['Purchase Register', '#more/purchase'], ['Journal Register', '#more/journal'], ['Cash Flow', '#more/cashflow'], ['Funds Flow', '#more/fundsflow'], ['Godown Summary', '#more/godown'], ['Batch Summary', '#more/batch'], ['Manufacturing Summary', '#more/mfg'], ['Ledgers', '#ledgers'], ['Stock Items', '#items'],
      ['Select Company', '#company'], ['Company Features (F11)', '#settings/features'], ['Configuration (F12)', '#settings/config'], ['Utilities', '#tools'], ['POS & Extra Tools', '#extra'],
      ['Ledgers'],
      ...state.ledgers.map((l) => [l.name, `#ledger/${l.id}`, 'Ledger Vouchers']),
    ]), { search: 'Report, master ya ledger ka naam…', className: 'goto' });
  }

  /** What is on screen, as plain text, for a mail or a chat message. */
  function share(kind) {
    const title = `${state.company} — ${document.querySelector('.page h2')?.textContent ?? TITLES[view()]}`;
    const text = [...document.querySelectorAll('.page tr')].map((tr) => [...tr.children].map((c) => c.textContent.trim()).join('  |  ')).join('\n').slice(0, 1500);
    if (kind === 'share' && navigator.share) return navigator.share({ title, text: `${title}\n${text}` }).catch(() => {});
    const body = encodeURIComponent(`${title}\n\n${text}`);
    window.open(kind === 'whatsapp' ? `https://wa.me/?text=${body}` : `mailto:?subject=${encodeURIComponent(title)}&body=${body}`, '_blank', 'noopener');
  }

  function help() {
    pickList('Help (F1) — keyboard', [
      ['TDLs & Add-Ons', go('#tools/plugins')],
      ['Everywhere'],
      ['Enter', () => {}, 'Select / drill down / next field'], ['Esc', () => {}, 'Back (asks before leaving unsaved work)'], ['Ctrl+A', () => {}, 'Accept (save) the screen'],
      ['Alt+G', goTo, 'Go To: search any report or ledger'], ['Alt+C', () => {}, 'Create a ledger / stock item from the field you are in'],
      ['F2', changeDate, 'Change current date'], ['Alt+F2', changePeriod, 'Change period'], ['F3', go('#company'), 'Select company'], ['Alt+F1', () => {}, 'Detailed / condensed report'],
      ['Up / Down', () => {}, 'Move through a menu or a report'],
      ['Vouchers'],
      ['F4 Contra · F5 Payment · F6 Receipt · F7 Journal', () => {}], ['F8 Sales · F9 Purchase · F10 Other vouchers', () => {}], ['Alt+F5 Debit Note · Alt+F6 Credit Note · Alt+F7 Manufacturing / Stock Journal', () => {}],
      ['Day Book / Ledger Vouchers'],
      ['Alt+2 Duplicate · Alt+I Insert · Alt+X Cancel · Alt+D Delete', () => {}, 'Pehle voucher chunein'],
      ['Top menu'],
      ['Alt+K Company · Alt+Y Data · Alt+Z Exchange', () => {}], ['Alt+O Import · Alt+E Export · Alt+M E-Mail · Alt+P Print', () => {}],
      ['Note'],
      ['Kuch browser F11 / F12 / F6 apne paas rakhte hain — tab daayin taraf ka button dabayein.', () => {}],
      ['Bahi Khata Tally Solutions ka product nahi hai.', () => {}],
    ], { className: 'help' });
  }

  const TOP = [
    ['K', 'Company', () => rows([
      ['Create', () => companyDialog(false), '', true], ['Alter', () => companyDialog(true), '', true], ['Select', '#company', 'F3'],
      ['Users & Passwords (Security)', '#settings/users', '', true], ['Features', '#settings/features', 'F11', true], ['Configuration', '#settings/config', 'F12'], ['Edit Log', '#tools/audit', '', !state.user.auditor]])],
    ['Y', 'Data', () => rows([['Backup', '#tools/data'], ['Restore', '#tools/data', '', true], ['Password-locked Backup', '#extra/vault'], ['Split (new financial year)', '#tools/split', '', true]])],
    ['Z', 'Exchange', () => rows([['e-Invoice', '#tools/einvoice'], ['e-Way Bill', '#tools/eway'], ['GSTR-1 File', '#tools/gstr1'], ['GSTR-2A / 2B Reconciliation', '#extra/gstr2b'], ['Bank Statement Match', '#tools/banking']])],
    ['G', 'Go To', goTo],
    ['O', 'Import', () => rows([['Tally XML Diagnostics', '#tools/diagnostics'], ['Import Tally PDF (Debtors / Creditors / Trial Balance)', '#tools/bulk', '', true], ['Masters & Transactions (Tally XML)', '#tools/data', '', true], ['CSV / Excel: Ledgers & Stock Items', '#tools/bulk', '', true], ['Budgets (CSV)', '#tools/data'], ['Backup (JSON)', '#tools/data', '', true]])],
    ['E', 'Export', () => rows([['Current screen (voucher / ledger: A4 PDF)', print, 'Alt+P'], ['Tally XML / Backup (JSON)', '#tools/data'], ['Excel (CSV) — report ke upar ka button', () => {}]])],
    ['M', 'E-Mail', () => rows([['E-Mail current screen', () => share('mail')], ['WhatsApp current screen', () => share('whatsapp')], navigator.share && ['Share…', () => share('share')]])],
    ['P', 'Print', print],
    ['F1', 'Help', help],
  ];
  const openTop = (key) => {
    if (topDialog()) return;
    const [, label, action] = TOP.find(([k]) => k === key);
    if (['G', 'P', 'F1'].includes(key)) return action();
    pickList(`${key}: ${label}`, action(), { className: 'dropdown' });
  };

  function otherVouchers() {
    if (!canWrite()) return;
    const open = (type) => !blocked().includes(type);
    pickList('Other Vouchers (F10)', [
      ['Accounting Vouchers'],
      ...VOUCHER_TYPES.filter(open).map((t) => [t, () => newVoucher(t)]),
      ['Item Invoices'],
      ...Object.entries(INVOICE_KINDS).filter(([, k]) => open(k.type)).map(([key, k]) => [k.label, go(`#invoice/new/${key}`)]),
      ['Inventory & Order Vouchers'],
      ...Object.keys(DOC_TYPES).map((t, i) => [t, go(`#doc/new/${i}`), Object.keys(DOC_KEYS).find((k) => DOC_KEYS[k] === i)]).filter(([t]) => open(t)),
      ['Payroll & POS'],
      ['Payroll Voucher', go('#payroll')], ['POS Billing', go('#extra/pos')],
    ], { search: 'Voucher type…' });
  }

  /* ── frame ─────────────────────────────────────────────── */

  function frame(content) {
    const top = ([key, label]) => h('button', { type: 'button', onclick: () => openTop(key) }, h('u', {}, key), `: ${label}`);
    const side = (key, label, action, write, on) =>
      h('button', { type: 'button', class: `${write ? 'write' : ''}${on ? ' on' : ''}`, onclick: action }, h('u', {}, key), h('span', {}, label));
    const type = view() === 'voucher' ? state.draft?.type : null;
    const voucher = (key, name) => !blocked().includes(name) && side(key, name, () => newVoucher(name), true, type === name);
    return [
      h('header', { class: 'topbar' }, h('strong', { class: 'brand' }, 'Bahi Khata'), h('nav', { class: 'topmenu', 'aria-label': 'Top menu' }, TOP.map(top))),
      h('div', { class: 'titlebar' },
        h('span', {}, view() === 'home' ? TITLES.home : h('a', { href: '#home' }, TITLES[view()] ?? 'Gateway')),
        h('strong', {}, state.company),
        view() === 'home' ? h('span', {}) : h('button', { type: 'button', class: 'close', title: 'Esc: wapas', 'aria-label': 'Back', onclick: back }, '✕')),
      h('div', { class: 'workspace' },
        h('main', { class: 'page' }, content),
        h('aside', { class: 'keys', 'aria-label': 'Function keys' },
          side('F2', 'Date', changeDate),
          side('F3', 'Company', go('#company')),
          h('hr', {}),
          voucher('F4', 'Contra'), voucher('F5', 'Payment'), voucher('F6', 'Receipt'), voucher('F7', 'Journal'), voucher('F8', 'Sales'), voucher('F9', 'Purchase'),
          side('F10', 'Other Vouchers', otherVouchers, true),
          h('hr', {}),
          voucher('Alt+F5', 'Debit Note'), voucher('Alt+F6', 'Credit Note'),
          !blocked().includes('Stock Journal') && side('Alt+F7', 'Stock / Mfg Journal', go(`#doc/new/${STOCK_JOURNAL}`), true, view() === 'doc' && location.hash.endsWith(`/${STOCK_JOURNAL}`)),
          h('hr', {}),
          side('F11', 'Features', go('#settings/features')),
          side('F12', 'Configure', go('#settings/config')))),
      h('footer', { class: 'status' },
        h('span', {}, `${state.user.email} · ${state.user.role}`),
        h('span', { class: 'hints' }, 'Enter: Select · Esc: Back · Ctrl+A: Accept · Alt+C: Create · Alt+G: Go To · F2: Date · Alt+F2: Period')),
    ];
  }

  /* ── where Esc goes back to ────────────────────────────── */

  let trail = ['#home'];
  function moved(hash) {
    const here = hash && hash !== '#' ? hash : '#home';
    const at = trail.indexOf(here);
    if (here === '#home') trail = ['#home'];
    else if (at >= 0) trail.length = at + 1;
    else trail.push(here);
  }

  async function back() {
    if (view() === 'home') return quit();
    if (state.dirty && !(await ask('Quit this screen? Jo save nahi hua wo chala jayega.'))) return;
    state.dirty = false;
    trail.pop();
    location.hash = trail.at(-1) ?? '#home';
  }

  /* ── keyboard ──────────────────────────────────────────── */

  /** Enter walks a form field by field; after the last one it asks to accept. */
  async function walk(form, target) {
    const fields = [...form.querySelectorAll(FIELDS)].filter((f) => f.offsetParent !== null);
    const next = fields[fields.indexOf(target) + 1];
    if (next) return next.focus();
    if (form.dataset.quick !== undefined || (await ask('Accept?'))) form.requestSubmit();
  }

  const isAccept = (e) => e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'a';
  const isField = (target) => target.matches?.(FIELDS) && !['checkbox', 'file', 'submit', 'button'].includes(target.type);

  function popupKeys(dialog, event) {
    if (dialogKeys(dialog, event)) return;
    // Alt+C inside a pop-up: create the master its pick list needs, without leaving the pop-up.
    if (event.altKey && !event.ctrlKey && event.code === 'KeyC' && event.target.dataset?.create && canWrite()) return event.preventDefault(), createHere(event.target);
    const form = event.target.closest?.('form') ?? dialog.querySelector('form');
    if (!form) return;
    if (isAccept(event)) return event.preventDefault(), form.requestSubmit();
    if (event.key === 'Enter' && !event.ctrlKey && !event.altKey && !event.shiftKey && isField(event.target)) {
      event.preventDefault();
      walk(form, event.target);
    }
  }

  function keys(event) {
    if (!state.user) return;
    const dialog = topDialog();
    if (dialog) return popupKeys(dialog, event);
    const { key, target, altKey, ctrlKey, metaKey, shiftKey } = event;
    const stop = () => event.preventDefault();
    const form = target.closest?.('.page form') ?? document.querySelector('.page form');

    const combo = `${ctrlKey ? 'Ctrl+' : ''}${altKey ? 'Alt+' : ''}${key}`;
    if (canWrite() && Object.hasOwn(DOC_KEYS, combo)) return stop(), go(`#doc/new/${DOC_KEYS[combo]}`)();
    if (altKey && !ctrlKey) {
      const letter = event.code.startsWith('Key') ? event.code.slice(3) : '';
      if (letter === 'C' && canWrite()) return stop(), createHere();
      if (letter === 'N') return stop(), go('#tools/calculator')();
      if (letter === 'I' && canWrite()) return stop(), go('#invoice/new/sales')();
      if (TOP.some(([k]) => k === letter)) return stop(), openTop(letter);
      if (key === 'F2') return stop(), changePeriod();
      if (canWrite() && (key === 'F5' || key === 'F6')) return stop(), newVoucher(key === 'F5' ? 'Debit Note' : 'Credit Note');
      return;
    }
    if (isAccept(event) && form) return stop(), form.requestSubmit();
    if (altKey || ctrlKey || metaKey || shiftKey) return;

    if (key === 'F1') return stop(), help();
    if (key === 'F2') return stop(), changeDate();
    if (key === 'F3') return stop(), go('#company')();
    if (key === 'F10') return stop(), otherVouchers();
    if (key === 'F11') return stop(), go('#settings/features')();
    if (key === 'F12') return stop(), go('#settings/config')();
    if (key === 'Escape') return stop(), back();

    if (key === 'Enter' && isField(target) && target.type !== 'search' && target.closest('.page form')) return stop(), walk(target.closest('form'), target);

    const searching = target.type === 'search';
    if (target.matches?.('input, select, textarea') && !searching) return;
    const items = () => [...document.querySelectorAll('.page .menu-item, .page td a[href], .page .tree-leaf, .page summary')].filter((n) => n.offsetParent !== null);
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      const list = items();
      if (!list.length) return;
      stop();
      const at = list.indexOf(document.activeElement);
      const step = key === 'ArrowDown' ? 1 : -1;
      list[at < 0 ? 0 : (at + step + list.length) % list.length].focus();
      return;
    }
    if (searching) {
      if (key === 'Enter') stop(), items()[0]?.click();
      return;
    }
    const box = document.querySelector('.page input[type=search]');
    if (box && key.length === 1) return box.focus();
    if (view() !== 'home') return;
    const letter = key.toUpperCase();
    if (letter === 'Q') return stop(), quit();
    const command = commands().find(([k]) => k === letter);
    if (command) stop(), command[2]();
  }

  return { gateway, frame, keys, moved, back, goTo };
}
