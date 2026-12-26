/**
 * Classic keyboard-first screen layout (Tally style): top menu, Gateway,
 * right-side function-key bar, Go To, Enter / Esc / Ctrl+A.
 */
export function classicShell({ state, h, rupees, showDate, today, fyStart, newVoucher, ledgerDialog, itemDialog, figures }) {
  const go = (hash) => () => (location.hash = hash);
  const canWrite = () => state.user.role !== 'viewer';
  const view = () => location.hash.slice(1).split('/')[0] || 'home';

  /* [key, label, action, needsWrite] */
  const MENU = [
    ['MASTERS', [
      ['C', 'Create Ledger', () => ledgerDialog(), true],
      ['M', 'Create Stock Item', () => itemDialog(), true],
      ['H', 'Chart of Accounts', go('#ledgers')],
      ['O', 'Stock Items', go('#items')],
    ]],
    ['TRANSACTIONS', [
      ['V', 'Vouchers', () => newVoucher('Payment'), true],
      ['I', 'Item Invoice', go('#invoice/new/sales'), true],
      ['K', 'Day Book', go('#daybook')],
    ]],
    ['REPORTS', [
      ['B', 'Balance Sheet', go('#reports/bs')],
      ['P', 'Profit & Loss A/c', go('#reports/pl')],
      ['T', 'Trial Balance', go('#reports/trial')],
      ['S', 'Stock Summary', go('#reports/stock')],
      ['G', 'GST Reports', go('#reports/gst')],
      ['R', 'Outstandings', go('#reports/outstanding')],
    ]],
    ['UTILITIES', [['N', 'Company / Users / Backup', go('#settings')]]],
  ];
  const allowed = ([, , , write]) => !write || canWrite();
  const commands = () => MENU.flatMap(([, items]) => items).filter(allowed);

  /** Label with its hot-key letter highlighted, as in Tally. */
  function hot(key, label) {
    const at = label.indexOf(key);
    return at < 0 ? [label] : [label.slice(0, at), h('b', { class: 'hot' }, key), label.slice(at + 1)];
  }

  function gateway(onQuit) {
    const year = Number(fyStart().slice(0, 4));
    const last = state.vouchers.map((v) => v.date).sort().at(-1);
    const info = (label, value) => h('div', { class: 'info' }, h('span', {}, label), h('strong', {}, value));
    return h(
      'div',
      { class: 'gateway' },
      h(
        'section',
        { class: 'company' },
        h('div', { class: 'info-pair' },
          info('CURRENT PERIOD', `${showDate(fyStart())} se ${showDate(`${year + 1}-03-31`)}`),
          info('CURRENT DATE', showDate(today()))),
        h('div', { class: 'info-pair' },
          info('NAME OF COMPANY', state.user.company),
          info('DATE OF LAST ENTRY', last ? showDate(last) : 'Koi entry nahi')),
        h('div', { class: 'summary' }, figures().map(([label, value]) => info(label, value))),
      ),
      h(
        'nav',
        { class: 'menu', 'aria-label': 'Gateway' },
        h('h2', {}, 'Gateway of Bahi Khata'),
        MENU.map(([title, items]) => [
          h('h3', {}, title),
          items.filter(allowed).map(([key, label, action]) => h('button', { type: 'button', class: 'menu-item', onclick: action }, hot(key, label))),
        ]),
        h('button', { type: 'button', class: 'menu-item quit', onclick: onQuit }, hot('Q', 'Quit')),
      ),
    );
  }

  function goTo() {
    if (document.querySelector('dialog[open]')) return;
    const dialog = h('dialog', { class: 'goto', onclose: () => dialog.remove() });
    const list = h('div', { class: 'menu' });
    const all = [
      ...commands(),
      ...state.ledgers.map((l) => ['', `Ledger: ${l.name}`, go(`#ledger/${l.id}`)]),
    ];
    const show = (text) =>
      list.replaceChildren(
        ...all
          .filter(([, label]) => label.toLowerCase().includes(text.toLowerCase()))
          .map(([, label, action]) =>
            h('button', { type: 'button', class: 'menu-item', onclick: () => (dialog.close(), dialog.remove(), action()) }, label)),
      );
    const search = h('input', {
      placeholder: 'Report ya ledger ka naam…',
      'aria-label': 'Go To',
      oninput: (e) => show(e.target.value),
      onkeydown: (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          list.querySelector('button')?.click();
        }
      },
    });
    dialog.append(h('h3', {}, 'Go To'), search, list);
    show('');
    document.body.append(dialog);
    dialog.showModal();
  }

  function focusDate() {
    const input = document.querySelector('.page input[type=date]');
    if (input) input.focus();
    else location.hash = '#daybook';
  }

  function frame(content, onQuit) {
    const top = (key, label, action) => h('button', { type: 'button', onclick: action }, h('u', {}, key), `: ${label}`);
    const side = (key, label, action, write) =>
      h('button', { type: 'button', class: write ? 'write' : null, onclick: action }, h('u', {}, key), h('span', {}, label));
    const voucher = (key, type) => side(key, type, () => newVoucher(type), true);
    return [
      h('header', { class: 'topbar' },
        h('strong', { class: 'brand' }, 'Bahi Khata'),
        top('K', 'Company', go('#settings')),
        top('G', 'Go To', goTo),
        top('P', 'Print', () => window.print()),
        top('Q', 'Quit', onQuit)),
      h('div', { class: 'titlebar' },
        h('span', {}, view() === 'home' ? 'Gateway of Bahi Khata' : h('a', { href: '#home' }, '← Gateway (Esc)')),
        h('strong', {}, state.user.company)),
      h('div', { class: 'workspace' },
        h('main', { class: 'page' }, content),
        h('aside', { class: 'keys', 'aria-label': 'Function keys' },
          side('F2', 'Date', focusDate),
          side('F3', 'Company', go('#settings')),
          voucher('F4', 'Contra'),
          voucher('F5', 'Payment'),
          voucher('F6', 'Receipt'),
          voucher('F7', 'Journal'),
          voucher('F8', 'Sales'),
          voucher('F9', 'Purchase'),
          side('Alt+F6', 'Credit Note', () => newVoucher('Credit Note'), true),
          side('Alt+F5', 'Debit Note', () => newVoucher('Debit Note'), true),
          side('Alt+I', 'Item Invoice', go('#invoice/new/sales'), true))),
      h('footer', { class: 'status' }, `${state.user.email} · ${state.user.role} · Enter: agla field · Ctrl+A: Accept · Esc: wapas · Alt+G: Go To`),
    ];
  }

  const FIELDS = 'input:not([type=hidden]):not(:disabled), select:not(:disabled)';

  function keys(event) {
    if (!state.user || document.querySelector('dialog[open]')) return;
    const { key, target, altKey, ctrlKey, metaKey, shiftKey } = event;
    const stop = () => event.preventDefault();
    // Accept keys belong to entry screens only, not to settings or login forms.
    const form = ['voucher', 'invoice'].includes(view()) ? document.querySelector('.page form') : null;

    if (altKey && !ctrlKey && event.code === 'KeyG') return stop(), goTo();
    if (altKey && !ctrlKey && event.code === 'KeyK') return stop(), go('#settings')();
    if (altKey && !ctrlKey && event.code === 'KeyP') return stop(), window.print();
    if (altKey && !ctrlKey && canWrite() && event.code === 'KeyI') return stop(), go('#invoice/new/sales')();
    if (altKey && !ctrlKey && canWrite() && (key === 'F5' || key === 'F6')) return stop(), newVoucher(key === 'F5' ? 'Debit Note' : 'Credit Note');
    if (ctrlKey && !altKey && key.toLowerCase() === 'a' && form && canWrite()) return stop(), form.requestSubmit();
    if (altKey || ctrlKey || metaKey || shiftKey) return;

    if (key === 'F2') return stop(), focusDate();
    if (key === 'F3') return stop(), go('#settings')();
    if (key === 'Escape' && view() !== 'home') return stop(), go('#home')();

    // Enter walks the form field by field; after the last one it asks to accept.
    if (key === 'Enter' && form?.contains(target) && target.matches(FIELDS)) {
      stop();
      const fields = [...form.querySelectorAll(FIELDS)];
      const next = fields[fields.indexOf(target) + 1];
      if (next) next.focus();
      else if (canWrite() && confirm('Accept?')) form.requestSubmit();
      return;
    }

    if (view() !== 'home' || target.matches('input, select, textarea')) return;
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      stop();
      const items = [...document.querySelectorAll('.page .menu-item')];
      const at = items.indexOf(document.activeElement);
      const step = key === 'ArrowDown' ? 1 : -1;
      items[at < 0 ? 0 : (at + step + items.length) % items.length]?.focus();
      return;
    }
    const letter = key.toUpperCase();
    if (letter === 'Q') return stop(), document.querySelector('.page .quit')?.click();
    const command = commands().find(([k]) => k === letter);
    if (command) stop(), command[2]();
  }

  return { gateway, frame, keys };
}
