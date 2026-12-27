import { GROUPS, toPaise } from './books.js';

const debtor = 'Sundry Debtors', creditor = 'Sundry Creditors';
const key = s => String(s ?? '').trim().toLowerCase();
const groups = Object.keys(GROUPS);
const byName = new Map(groups.map(g => [key(g), g]));
const groupOf = s => byName.get(key(s));
const templates = {
  ledgers: 'name,group,opening,gstin\r\nMehta Traders,Sundry Debtors,1250.50,\r\nOm Supply,Sundry Creditors,-1250.50,',
  items: 'name,unit,hsn,gst,salePrice,purchasePrice,openingQty,openingRate\r\nPaper,Nos,4802,18,120,100,20,100',
};

// Keep PDF coordinates: blank debit/credit cells disappear in plain text.
export function pdfRows(pages, fallback = '') {
  const rows = [];
  let group = fallback;
  for (const items of pages) {
    const lines = [];
    for (const item of items.filter(i => i.str.trim()).sort((a,b) => b.transform[5] - a.transform[5])) {
      const [, , , , x, y] = item.transform;
      if (!lines.length || lines.at(-1).y - y > 2.5) lines.push({ y, cells: [] });
      lines.at(-1).cells.push({ x, end: x + item.width, text: item.str.trim() });
    }
    let dr, cr, opening, next;
    for (const { cells } of lines) {
      cells.sort((a,b) => a.x - b.x);
      const line = cells.map(c => c.text).join(' ').replace(/\s+/g, ' ');
      const compact = line.replace(/\s/g, '').toLowerCase();
      if (/^total(?:\s|$)/i.test(line) || /^(grandtotal|page:?[0-9]|broughtforward|carriedforward|continued)/.test(compact)) continue;
      if (/^\d{1,2}[- /]\w{3}[- /]\d{2,4}/i.test(line)) continue;
      const title = line.match(/^(?:group(?: summary)?\s*[:–-]?\s*)?(sundry (?:debtors|creditors))\b/i);
      if (title) { group = groupOf(title[1]); continue; }
      for (const c of cells) {
        const label = key(c.text).replace(/[.\s]/g, '');
        if (/^opening(balance)?$/.test(label)) opening = c.x;
        if (opening != null && /^(transactions?|closing(balance)?)$/.test(label)) next ??= c.x;
        if (/^(dr|debit)$/.test(label) && !/\d/.test(line)) dr ??= c.end;
        if (/^(cr|credit)$/.test(label) && !/\d/.test(line)) cr ??= c.end;
      }
      const used = next == null ? cells : cells.filter(c => c.x < next - 5);
      const text = used.map(c => c.text).join(' ');
      if (groupOf(text)) { group = groupOf(text); continue; }
      const m = text.match(/^(.+?)\s+(?:₹\s*)?(-?\d[\d,]*(?:\.\d{1,2})?)\s*(Dr|Cr)?\.?$/i);
      if (!m || !/\p{L}/u.test(m[1]) || /^(?:date|period|as on|from|to\b|particulars|trial balance|group summary|\d+[-/])/i.test(m[1])) continue;
      const name = m[1].trim();
      if (groupOf(name)) { group = groupOf(name); continue; }
      const end = used.at(-1).end;
      const side = m[3] || (m[2].startsWith('-') ? 'Cr' : dr != null && cr != null ?
        (Math.abs(end - dr) < Math.abs(end - cr) ? 'Dr' : 'Cr') : group === creditor ? 'Cr' : 'Dr');
      rows.push([name, group || (key(side) === 'cr' ? creditor : debtor), m[2].replace('-', ''), '', key(side) === 'cr' ? 'Cr' : 'Dr']);
    }
  }
  return rows;
}

async function readPdf(file, group) {
  const pdf = await import('./pdf-reader.js');
  pdf.GlobalWorkerOptions.workerSrc = '/pdf.worker.js';
  const task = pdf.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false, useSystemFonts: true });
  try {
    const doc = await task.promise, pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      pages.push((await page.getTextContent()).items);
      page.cleanup();
    }
    return pdfRows(pages, group);
  } catch { throw new Error('Cannot read PDF. Export an unlocked text PDF from TallyPrime.'); }
  finally { await task.destroy(); }
}

export function sheetRows(kind, [header, ...rows]) {
  const columns = templates[kind].split('\r')[0].split(',');
  if (!header || columns.slice(0, 2).some((c,i) => key(header[i]) !== c)) throw new Error('Use the sample template with column headers.');
  return rows.filter(row => row.some(v => key(v))).map(row => {
    const values = columns.map((_,i) => String(row[i] ?? '').trim());
    if (kind === 'ledgers') {
      const credit = /^-|cr\.?$/i.test(values[2]);
      values[1] = groupOf(values[1]) || values[1];
      values[2] = values[2].replace(/^-|\s*(dr|cr)\.?$/gi, '') || '0';
      values.push(credit ? 'Cr' : 'Dr');
    }
    return values;
  });
}

export function plan(kind, rows, existing, update) {
  const seen = new Set(), pending = [], status = [];
  let dr = 0, cr = 0;
  const money = v => toPaise(v || '0');
  for (const r of rows) {
    const name = r[0].trim(), k = key(name), duplicate = existing.has(k);
    if (seen.has(k)) { status.push('Repeated — skip'); continue; }
    seen.add(k);
    if (duplicate && (!update || kind === 'items')) { status.push('Duplicate — skip'); continue; }
    let row;
    if (kind === 'ledgers') {
      const amount = money(r[2]);
      if (!name || !groupOf(r[1]) || amount == null || !r[2]) { status.push('Check ledger'); continue; }
      row = { name, group: r[1], opening: r[4] === 'Cr' ? -amount : amount, gstin: r[3], update: duplicate };
      if (row.opening < 0) cr -= row.opening; else dr += row.opening;
    } else {
      row = { name, unit: r[1] || 'Nos', hsn: r[2], gst: Number(r[3]), salePrice: money(r[4]), purchasePrice: money(r[5]), openingQty: Number(r[6]), openingRate: money(r[7]) };
      if (!name || Object.values(row).some(v => v == null || (typeof v === 'number' && !Number.isFinite(v)))) { status.push('Check item'); continue; }
    }
    pending.push(row);
    status.push(duplicate ? 'Duplicate — update balance' : 'New');
  }
  return { pending, status, dr, cr };
}

export function bulkView({ h, state, api, run, toast, download, loadBooks, render }, parseCsv, readText) {
  if (state.user.role !== 'owner') return 'Only the company owner can import masters.';
  const company = localStorage.getItem('company');
  const choose = (options, value, onchange) => h('select', { value, onchange }, options.map(o => h('option', {}, o)));
  const fallback = choose(['Auto', debtor, creditor], 'Auto');
  const preview = h('div', { class: 'bulk-preview' });
  const btn = (label, onclick) => h('button', { class: 'btn', onclick }, label);
  const root = h('div', { class: 'card bulk' });
  let version = 0;
  function input(kind, accept) {
    return h('input', { type: 'file', accept, onchange(e) {
      const file = e.target.files[0]; e.target.value = '';
      if (!file) return;
      const id = ++version;
      preview.replaceChildren('Reading…');
      run(e.target, async () => {
        try {
          if (file.size > 25 * 1024 * 1024) throw new Error('File exceeds 25 MB. Split the report first.');
          let rows;
          if (accept === '.pdf') rows = await readPdf(file, fallback.value === 'Auto' ? '' : fallback.value);
          else if (/\.xlsx$/i.test(file.name)) {
            await import('./xlsx-reader.js');
            rows = sheetRows(kind, await window.readXlsxFile(file));
          } else rows = sheetRows(kind, parseCsv(await readText(file)));
          if (!rows.length) throw new Error('No rows found. Use a text PDF (not a scan) or the sample sheet.');
          if (id === version) show(kind, rows);
        } catch (err) { if (id === version) preview.replaceChildren(err.message); }
      });
    } });
  }
  function show(kind, rows) {
    const ledger = kind === 'ledgers';
    const existing = new Set(state[kind].map(r => key(r.name)));
    const totals = h('p', { class: 'result', 'aria-live': 'polite' });
    const grid = h('div', { class: 'bulk-grid' });
    const mode = choose(['Skip', 'Update Balance'], 'Skip', refresh);
    const headers = ledger ? ['Party Name', 'Group', 'Opening ₹', 'GSTIN', 'Dr/Cr'] : templates.items.split('\r')[0].split(',');
    const submit = btn('Import All into Database', () => run(submit, async () => {
      const { pending } = refresh();
      if (submit.disabled) return;
      submit.disabled = true;
      root.inert = true;
      let done = 0;
      try {
        for (let i = 0; i < pending.length; i += 500) {
          if (!root.isConnected || company !== localStorage.getItem('company')) throw new Error('Company or screen changed.');
          const result = await api('POST', 'bulk', { kind, rows: pending.slice(i, i + 500) });
          done += result.added + result.updated;
        }
        toast(`${done} of ${pending.length} imported.`, done === pending.length ? 'ok' : 'bad');
      } catch (err) {
        if (!done) throw err;
        throw new Error(`${done} saved. ${err.message} Reload before retrying.`);
      } finally {
        root.inert = false;
        if (done && root.isConnected) { preview.replaceChildren(); await loadBooks(); render(); }
      }
    }));
    let start = 0, labels = [];
    function refresh() {
      const result = plan(kind, rows, existing, mode.value === 'Update Balance');
      const { pending, dr, cr, status } = result;
      labels.forEach((l,i) => l.textContent = status[start+i]);
      const invalid = status.filter(s => s.startsWith('Check')).length;
      totals.textContent = `${rows.length} ${ledger ? (rows.length === 1 ? 'party' : 'parties') : 'items'} · ${pending.length} selected · ${invalid} invalid` +
        (ledger ? ` · Total Dr ₹${(dr/100).toFixed(2)} · Total Cr ₹${(cr/100).toFixed(2)} · Difference ₹${(Math.abs(dr-cr)/100).toFixed(2)}${dr!==cr ? " — review if full trial balance" : ""}` : '');
      submit.disabled = !!invalid || !pending.length;
      return result;
    }
    function draw() {
      labels = [];
      const body = rows.slice(start,start+50).map((r,i) => {
        const label = h('td'); labels.push(label);
        return h('tr', {}, r.map((value,j) => {
          const change = e => { r[j] = e.target.value; refresh(); };
          const choices = ledger && (j === 1 ? groups : j === 4 ? ['Dr','Cr'] : null);
          return h('td', {}, choices ? choose(choices,value,change) : h('input', { value, 'aria-label': headers[j], oninput: change }));
        }), label, h('td', {}, btn('Remove', () => { rows.splice(start+i,1); if (start && start >= rows.length) start -= 50; draw(); })));
      });
      grid.replaceChildren(h('table', {}, h('thead', {}, h('tr', {}, [...headers,'Status',''].map(t => h('th', {}, t)))), h('tbody', {}, body)));
      nav.replaceChildren(start ? btn('Previous', () => { start -= 50; draw(); }) : '', ` Page ${1+start/50} `, start+50 < rows.length ? btn('Next', () => { start += 50; draw(); }) : '');
      refresh();
    }
    const nav = h('div');
    preview.replaceChildren(h('h3', {}, 'Preview Table'), 'Duplicates: ', ledger ? mode : 'Skip', totals, grid, nav, submit);
    draw();
  }
  root.append(h('p', {}, 'Use a ledger-level text PDF. Check inferred groups, Dr/Cr and totals. If only closing is shown, it becomes opening. Remove any subtotals.'),
    h('label', {}, 'Default group ', fallback), input('ledgers', '.pdf'),
    h('h3', {}, 'CSV / Excel (.xlsx)'), ...Object.keys(templates).map(kind => h('div', {},
      h('label', {}, kind === 'items' ? 'Stock Items ' : 'Ledgers ', input(kind,'.csv,.xlsx')),
      btn(`Sample ${kind} CSV`, () => download(`${kind}.csv`, templates[kind], 'text/csv')))), preview);
  return root;
}
