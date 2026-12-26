/** Pop-ups shared by every screen: the "Yes or No" box, pick lists and small date boxes. */

const handlers = new WeakMap();

/** The pop-up on top, if any. */
export const topDialog = () => [...document.querySelectorAll('dialog[open]')].at(-1);
/** Its own key handler; returns true when it used the key. */
export const dialogKeys = (dialog, event) => handlers.get(dialog)?.(event) === true;

export function dialogKit(h) {
  function modal(dialog, keys) {
    if (keys) handlers.set(dialog, keys);
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
    return dialog;
  }

  /** Tally's "Yes or No" box: Y / Enter accepts, N / Esc refuses. */
  function ask(question) {
    return new Promise((done) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        box.close();
        done(value);
      };
      const yes = h('button', { type: 'button', class: 'btn primary', onclick: () => finish(true) }, h('u', {}, 'Y'), 'es');
      const no = h('button', { type: 'button', class: 'btn', onclick: () => finish(false) }, h('u', {}, 'N'), 'o');
      const box = h('dialog', { class: 'ask', oncancel: (e) => { e.preventDefault(); finish(false); } }, h('p', {}, question), h('div', { class: 'row' }, yes, no));
      modal(box, (event) => {
        const key = event.key.toLowerCase();
        if (!['y', 'n', 'enter', 'escape'].includes(key)) return true;
        event.preventDefault();
        finish(key === 'y' || (key === 'enter' && document.activeElement !== no));
        return true;
      });
      yes.focus();
    });
  }

  /**
   * A list to choose from with the arrow keys, Enter or a tap.
   * `entries` are [label, action, hint]; a row without an action is a heading.
   */
  function pickList(title, entries, { search = '', className = '' } = {}) {
    let shown = entries;
    let at = 0;
    const list = h('div', { class: 'menu' });
    const rows = () => shown.filter((e) => e[1]);
    const paint = () => {
      let n = -1;
      list.replaceChildren(...shown.map(([label, action, hint]) => {
        if (!action) return h('h4', {}, label);
        n += 1;
        return h('button', { type: 'button', class: `menu-item${n === at ? ' on' : ''}`, onclick: () => { box.close(); action(); } }, h('span', {}, label), hint && h('small', {}, hint));
      }));
      if (!rows().length) list.append(h('p', { class: 'muted small' }, 'Kuch nahi mila.'));
    };
    const input = search && h('input', {
      type: 'search', placeholder: search, 'aria-label': title,
      oninput: (e) => {
        const text = e.target.value.trim().toLowerCase();
        shown = text ? entries.filter(([label, action]) => action && label.toLowerCase().includes(text)) : entries;
        at = 0;
        paint();
      },
    });
    const box = h('dialog', { class: `picker ${className}` }, h('h3', {}, title), input, list);
    paint();
    modal(box, (event) => {
      const count = rows().length;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (count) at = (at + (event.key === 'ArrowDown' ? 1 : -1) + count) % count;
        paint();
        list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
      } else if (event.key === 'Enter') {
        event.preventDefault();
        list.querySelector('.on')?.click();
      }
      return true; // Esc closes the list by itself
    });
    (input || list.querySelector('.menu-item'))?.focus();
    return box;
  }

  /** A small box asking for one or two dates. `fields` are [label, value]. */
  function dateBox(title, fields, apply) {
    const inputs = fields.map(([, value]) => h('input', { type: 'date', required: true, value }));
    const box = h('dialog', { class: 'ask' },
      h('form', {
        'data-quick': true,
        onsubmit: (event) => {
          event.preventDefault();
          box.close();
          apply(...inputs.map((i) => i.value));
        },
      },
        h('h3', {}, title),
        fields.map(([label], i) => h('label', { class: 'field' }, h('span', {}, label), inputs[i])),
        h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'submit' }, 'Accept'), h('button', { type: 'button', class: 'btn', onclick: () => box.close() }, 'Cancel'))));
    modal(box);
    inputs[0].focus();
    return box;
  }

  return { modal, ask, pickList, dateBox };
}
