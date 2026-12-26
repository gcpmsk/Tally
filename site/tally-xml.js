/**
 * Tally XML ⇄ Bahi Khata data. Tally writes debit amounts as NEGATIVE numbers,
 * this app stores debit as positive, so signs are flipped both ways.
 */
import { GROUPS, GSTIN_PATTERN } from './books.js';

const paise = (text) => {
  const n = Number(String(text ?? '').replace(/,/g, '').trim().split(/[ /]/)[0]);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
const GROUP_ALIASES = { 'Bank OCC A/c': 'Bank OD A/c', 'Loans (Liability)': 'Loans', 'Direct Expense': 'Direct Expenses', 'Stock-in-Hand': 'Current Assets', 'Income (Direct)': 'Direct Incomes', 'Income (Indirect)': 'Indirect Incomes', 'Expenses (Direct)': 'Direct Expenses', 'Expenses (Indirect)': 'Indirect Expenses' };
const TYPES = ['Payment', 'Receipt', 'Contra', 'Journal', 'Sales', 'Purchase', 'Credit Note', 'Debit Note'];

/** @param doc a parsed XML Document */
export function fromTallyXml(doc) {
  const all = (node, tag) => [...node.getElementsByTagName(tag)];
  const child = (node, tag) => [...node.children].find((c) => c.tagName === tag)?.textContent.trim() ?? '';
  const nameOf = (node) => node.getAttribute('NAME') || node.getElementsByTagName('NAME')[0]?.textContent.trim() || '';

  const parents = new Map(all(doc, 'GROUP').map((g) => [nameOf(g), child(g, 'PARENT')]));
  const resolve = (group) => {
    for (let g = group, i = 0; g && i < 20; g = parents.get(g), i += 1) {
      const known = GROUP_ALIASES[g] ?? g;
      if (Object.hasOwn(GROUPS, known)) return known;
    }
    return 'Suspense A/c';
  };

  const ledgers = new Map();
  const ledger = (name, group = 'Suspense A/c') => {
    const key = name.toLowerCase();
    if (!ledgers.has(key)) ledgers.set(key, { id: `L${ledgers.size}`, name: name.slice(0, 80), group, opening: 0, gstin: '', address: '' });
    return ledgers.get(key);
  };
  for (const node of all(doc, 'LEDGER')) {
    const name = nameOf(node);
    if (!name || name === 'Profit & Loss A/c') continue;
    const gstin = (child(node, 'PARTYGSTIN') || node.getElementsByTagName('GSTIN')[0]?.textContent.trim() || '').toUpperCase();
    Object.assign(ledger(name), {
      group: resolve(child(node, 'PARENT')),
      opening: -paise(child(node, 'OPENINGBALANCE')) || 0,
      gstin: GSTIN_PATTERN.test(gstin) ? gstin : '',
      address: all(node, 'ADDRESS').map((a) => a.textContent.trim()).join(', ').slice(0, 300),
    });
  }

  const items = all(doc, 'STOCKITEM').filter(nameOf).map((node, i) => {
    const qty = Math.abs(paise(child(node, 'OPENINGBALANCE')) / 100);
    return {
      id: `I${i}`, name: nameOf(node).slice(0, 80), unit: (child(node, 'BASEUNITS') || 'Nos').slice(0, 10),
      stockGroup: child(node, 'PARENT'), openingQty: qty, openingRate: Math.abs(paise(child(node, 'OPENINGRATE'))),
      hsn: (node.getElementsByTagName('HSNCODE')[0]?.textContent.trim() ?? '').slice(0, 8), gst: 0,
    };
  });

  const vouchers = [];
  const skipped = [];
  for (const node of all(doc, 'VOUCHER')) {
    const rawType = node.getAttribute('VCHTYPE') || child(node, 'VOUCHERTYPENAME');
    const type = TYPES.find((t) => rawType.toLowerCase().includes(t.toLowerCase()));
    const d = child(node, 'DATE');
    const lines = [...node.children].filter((c) => ['ALLLEDGERENTRIES.LIST', 'LEDGERENTRIES.LIST'].includes(c.tagName));
    // Item invoices keep the sales / purchase line under each inventory entry.
    for (const inv of [...node.children].filter((c) => ['ALLINVENTORYENTRIES.LIST', 'INVENTORYENTRIES.LIST'].includes(c.tagName))) {
      lines.push(...all(inv, 'ACCOUNTINGALLOCATIONS.LIST'));
    }
    const entries = lines
      .map((l) => ({ name: child(l, 'LEDGERNAME'), amount: -paise(child(l, 'AMOUNT')) }))
      .filter((e) => e.name && e.amount)
      .map((e) => ({ ledgerId: ledger(e.name).id, amount: e.amount }));
    const balanced = entries.length > 1 && entries.reduce((t, e) => t + e.amount, 0) === 0;
    if (!type || !/^\d{8}$/.test(d) || !balanced || child(node, 'ISCANCELLED') === 'Yes') {
      skipped.push(`${rawType} ${d} ${child(node, 'VOUCHERNUMBER')}`);
      continue;
    }
    vouchers.push({
      id: `V${vouchers.length}`, type, date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`,
      number: parseInt(child(node, 'VOUCHERNUMBER'), 10) || vouchers.length + 1, narration: child(node, 'NARRATION'), entries,
      meta: child(node, 'ISOPTIONAL') === 'Yes' ? { optional: true } : {},
    });
  }
  return { data: { ledgers: [...ledgers.values()], items, vouchers, masters: [] }, skipped };
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const amount = (p) => (-p / 100).toFixed(2);

/** Ledgers, stock items and accounting vouchers, in Tally's import format. */
export function toTallyXml({ ledgers, items, vouchers }) {
  const names = new Map(ledgers.map((l) => [l.id, l.name]));
  const msg = (body) => `<TALLYMESSAGE>${body}</TALLYMESSAGE>`;
  const rows = [
    ...ledgers.map((l) => msg(`<LEDGER NAME="${esc(l.name)}" ACTION="Create"><NAME>${esc(l.name)}</NAME><PARENT>${esc(l.group)}</PARENT><OPENINGBALANCE>${amount(l.opening)}</OPENINGBALANCE>${l.gstin ? `<PARTYGSTIN>${esc(l.gstin)}</PARTYGSTIN>` : ''}</LEDGER>`)),
    ...[...new Set(items.map((i) => i.unit))].map((u) => msg(`<UNIT NAME="${esc(u)}" ACTION="Create"><NAME>${esc(u)}</NAME><ISSIMPLEUNIT>Yes</ISSIMPLEUNIT></UNIT>`)),
    ...items.map((i) => msg(`<STOCKITEM NAME="${esc(i.name)}" ACTION="Create"><NAME>${esc(i.name)}</NAME><BASEUNITS>${esc(i.unit)}</BASEUNITS><OPENINGBALANCE>${i.openingQty} ${esc(i.unit)}</OPENINGBALANCE><OPENINGRATE>${(i.openingRate / 100).toFixed(2)}/${esc(i.unit)}</OPENINGRATE></STOCKITEM>`)),
    ...vouchers.filter((v) => v.entries.length).map((v) => msg(`<VOUCHER VCHTYPE="${esc(v.type)}" ACTION="Create"><DATE>${v.date.replaceAll('-', '')}</DATE><VOUCHERTYPENAME>${esc(v.type)}</VOUCHERTYPENAME><VOUCHERNUMBER>${v.number}</VOUCHERNUMBER><NARRATION>${esc(v.narration)}</NARRATION>${v.entries.map((e) => `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${esc(names.get(e.ledgerId))}</LEDGERNAME><ISDEEMEDPOSITIVE>${e.amount > 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><AMOUNT>${amount(e.amount)}</AMOUNT></ALLLEDGERENTRIES.LIST>`).join('')}</VOUCHER>`)),
  ];
  return `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>All Masters</REPORTNAME></REQUESTDESC><REQUESTDATA>\n${rows.join('\n')}\n</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>\n`;
}
