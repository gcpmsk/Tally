/**
 * Browser smoke test of the whole flow, on a phone, a tablet and a desktop size.
 *   npm run dev                        (in another terminal)
 *   npm i --no-save playwright && npx playwright install chromium
 *   npm run test:e2e
 * Local server only: it signs up a throw-away account, enters sample books,
 * checks them, and removes every entry again. SHOTS=<folder> saves screenshots.
 */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const SHOTS = process.env.SHOTS || '';
const YELLOW = 'rgb(251, 192, 45)';
const problems = [];

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1366, height: 768 }, acceptDownloads: true })).newPage();
page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
page.on('response', (r) => r.url().includes('/api/') && r.status() >= 400 && problems.push(`api ${r.status()} ${r.request().method()} ${r.url()}`));
page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? '10' : undefined)); // "Kitni qty banani hai?" → 10

const box = page.locator('dialog[open]').last();
const key = (k) => page.keyboard.press(k);
const atHash = async (h) => {
  await page.waitForFunction((x) => (location.hash || '#home') === x, h);
  // The URL changes before the hashchange handler renders the new screen.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
};
const go = async (h) => { await page.evaluate((x) => { location.hash = x; }, h); await atHash(h); };
const closed = () => page.waitForFunction(() => !document.querySelector('dialog[open]'));
const accept = async () => { await key('Control+a'); await closed(); };
const texts = (sel) => page.locator(sel).allTextContents();
const pageText = () => page.locator('.page').innerText();
const books = () => page.evaluate(async () => (await fetch('/api/books')).json());
const saved = (count) => page.waitForFunction(async (n) => (await (await fetch('/api/books')).json()).vouchers.length === n, count, { polling: 300 });
const active = () => page.evaluate(() => ({ text: document.activeElement.textContent, bg: getComputedStyle(document.activeElement).backgroundColor }));
const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const menu = (label) => page.locator('.page .menu-item', { hasText: new RegExp(`^${label}$`) });
async function step(name, run) {
  try {
    await run();
  } catch (err) {
    err.message = `[${name}] ${err.message}`;
    throw err;
  }
  console.log(`ok - ${name}`);
}

try {
  await step('sign up and land on the Gateway', async () => {
    await page.goto(BASE);
    assert.equal(await page.locator('.auth h1').innerText(), 'Tally Avinash');
    assert.equal(await page.locator('.auth > :last-child').innerText(), 'Developer by Avinash');
    assert.equal(await page.locator('.auth a[href*="pc"]').count(), 0);
    await page.getByRole('button', { name: 'Naya account' }).click();
    await page.fill('input[name=company]', 'Smoke Test Traders');
    await page.fill('input[name=email]', `smoke-${Date.now()}@example.com`);
    await page.fill('input[name=password]', 'smoke-test-123');
    await page.click('button[type=submit]');
    await page.waitForSelector('.gateway');
    assert.equal(await page.title(), 'Tally All');
    assert.equal(await page.locator('.brand').innerText(), 'Tally All');
  });

  await step('layout: top menu, split Gateway, right button bar, yellow highlight', async () => {
    assert.deepEqual(await texts('.topmenu button'), ['K: Company', 'Y: Data', 'Z: Exchange', 'G: Go To', 'O: Import', 'E: Export', 'M: E-Mail', 'P: Print', 'F1: Help']);
    assert.deepEqual(await texts('.keys button u'), ['F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'Alt+F5', 'Alt+F6', 'Alt+F7', 'F11', 'F12']);
    const left = await page.locator('.gateway .company').innerText();
    for (const label of ['CURRENT PERIOD', 'CURRENT DATE', 'NAME OF COMPANY', 'DATE OF LAST ENTRY', 'Smoke Test Traders', 'No Vouchers Entered']) assert.ok(left.includes(label), label);
    assert.deepEqual(await texts('.gateway .menu h3'), ['MASTERS', 'TRANSACTIONS', 'UTILITIES', 'REPORTS']);
    assert.deepEqual(await active(), { text: 'Create', bg: YELLOW });
    await key('ArrowDown');
    assert.deepEqual(await active(), { text: 'Alter', bg: YELLOW });
    await shot('desktop-gateway');
  });

  await step('keys: hot letter, Esc, Alt+G, F2, Alt+F2', async () => {
    await key('h');
    await atHash('#chart');
    await page.getByText('28 predefined groups', { exact: false }).first().waitFor();
    assert.ok((await pageText()).includes('28 predefined groups (15 primary + 13 sub-groups)'));
    await key('Escape');
    await atHash('#home');
    await key('Alt+g');
    await page.keyboard.type('Trial');
    await key('Enter');
    await atHash('#reports/trial');
    await key('Escape');
    await atHash('#home');
    await key('F2');
    await box.locator('input[type=date]').fill('2026-12-20');
    await key('Enter');
    await closed();
    assert.ok((await page.locator('.gateway .company').innerText()).includes('Sunday, 20-Dec-2026'));
    await key('Alt+F2');
    assert.equal(await box.locator('input[type=date]').count(), 2);
    await key('Escape');
    await closed();
  });

  await step('masters: unit, debtor, creditor, opening balance, stock items with BOM', async () => {
    await key('c');
    await atHash('#create');
    await menu('Unit').click();
    await box.locator('input[name=name]').fill('Kg');
    await box.locator('input[name=formal]').fill('Kilograms');
    await accept();

    const party = async (name, group, side, more = {}) => {
      await menu('Ledger').click();
      await box.locator('input[name=name]').fill(name);
      await box.locator('select[name=group]').selectOption(group);
      assert.equal(await box.locator('input[name=billWise]').isChecked(), true, 'bill-by-bill is on for a party');
      await box.locator('input[name=opening]').fill('5000');
      await box.locator('select[name=side]').selectOption(side);
      await box.locator('input[name=creditDays]').fill('30');
      await box.locator('input[name=creditLimit]').fill('100000');
      await box.locator('input[name=address]').fill('12 Chandni Chowk, Delhi 110006');
      await box.locator('select[name=state]').selectOption('Delhi');
      await box.locator('input[name=phone]').fill('9876543210');
      await box.locator('input[name=whatsapp]').fill('9876543210');
      await box.locator('select[name=regType]').selectOption('Regular');
      for (const [field, value] of Object.entries(more)) await box.locator(`input[name=${field}]`).fill(value);
      await accept();
    };
    await party('Sharma Traders', 'Sundry Debtors', 'Dr', { gstin: '07ABCDE1234F1Z5' });
    await party('Gupta Steel Suppliers', 'Sundry Creditors', 'Cr');

    await go('#alter/ledger');
    await page.locator('.menu.list .menu-item span:text-is("Capital")').click();
    await box.locator('input[name=opening]').fill('5000');
    await box.locator('select[name=side]').selectOption('Cr');
    await accept();

    await go('#create');
    await menu('Stock Item').click();
    await box.locator('input[name=name]').fill('Steel Sheet');
    await box.locator('select[name=unit]').selectOption('Kg');
    await box.locator('input[name=hsn]').fill('7209');
    await box.locator('input[name=purchasePrice]').fill('50');
    await box.locator('input[name=openingQty]').fill('100');
    await box.locator('input[name=openingRate]').fill('50');
    assert.equal(await box.locator('input[name=openingValue]').inputValue(), '5000.00');
    await accept();
    await menu('Stock Item').click();
    await box.locator('input[name=name]').fill('Steel Box');
    await box.locator('input[name=hsn]').fill('7310');
    await box.locator('input[name=salePrice]').fill('200');
    await box.locator('.add-part').click();
    await box.locator('.bom-line select').selectOption({ label: 'Steel Sheet (Kg)' });
    await box.locator('.bom-line input').fill('2');
    await accept();

    const b = await books();
    const x = b.masters.find((m) => m.kind === 'ledgerx' && m.name === b.ledgers.find((l) => l.name === 'Sharma Traders').id).data;
    assert.deepEqual([x.state, x.regType, x.whatsapp, x.creditDays, x.creditLimit], ['Delhi', 'Regular', '9876543210', 30, 10_000_000]);
    assert.deepEqual(b.items.map((i) => i.name), ['Steel Box', 'Steel Sheet']);
    assert.equal(b.masters.filter((m) => m.kind === 'bom').length, 1);
  });

  await step('Alt+C creates a ledger from a voucher line; Esc asks before dropping unsaved work', async () => {
    await key('F5');
    await atHash('#voucher');
    await page.locator('select.ledger').first().focus();
    await key('Alt+c');
    await box.locator('input[name=name]').fill('Smoke Bank');
    await box.locator('select[name=group]').selectOption('Bank Accounts');
    await accept();
    assert.equal(await page.locator('select.ledger').first().evaluate((s) => s.selectedOptions[0].textContent), 'Smoke Bank');
    await page.locator('.page form input[maxlength="500"]').fill('unsaved narration');
    await key('Escape');
    assert.ok((await box.innerText()).includes('Quit this screen?'));
    await key('n');
    await closed();
    assert.equal(await page.evaluate(() => location.hash), '#voucher');
    await key('Escape');
    await key('y');
    await atHash('#create'); // Esc goes back one screen at a time
    await key('Escape');
    await atHash('#home');
  });

  await step('Alt+F7: Manufacture of Materials — BOM loads, additional cost, effective rate', async () => {
    await key('Alt+F7');
    await atHash('#doc/new/10');
    await page.locator('.mfg-product').waitFor();
    assert.ok((await pageText()).includes('Components (Consumption)') && (await pageText()).includes('Additional Cost of Manufacturing'));
    await page.locator('.mfg-product').selectOption({ label: 'Steel Box' });
    await page.locator('.mfg-qty').fill('10');
    await page.locator('.mfg-qty').press('Tab');
    const part = page.locator('.mfg-row.comp:not(.line-head)');
    await page.waitForFunction(() => document.querySelector('.mfg-row.comp:not(.line-head) input')?.value === '20'); // 2 Kg × 10
    assert.equal(await part.locator('input').nth(1).inputValue(), '50.00');
    await page.locator('.add-cost').first().click(); // Labour
    await page.locator('.cost-amount').fill('200');
    assert.equal(await page.locator('.sum-line.rate strong').innerText(), '₹ 120.00'); // (20 × 50 + 200) / 10
    await shot('desktop-manufacturing');
    await key('Control+a');
    await saved(1);
    const b = await books();
    const stock = Object.fromEntries(b.vouchers[0].doc.lines.map((l) => [l.name, [l.dir, l.qty]]));
    assert.deepEqual(stock, { 'Steel Sheet': ['out', 20], 'Steel Box': ['in', 10] });
    assert.equal(b.vouchers[0].doc.mfg.effectiveRate, 12_000);
  });

  await step('F10: sales item invoice with GST', async () => {
    await key('F10');
    await page.keyboard.type('Sales Invoice');
    await key('Enter');
    await atHash('#invoice/new/sales');
    await page.locator('.page select[data-create=ledger]').selectOption({ label: 'Sharma Traders (Sundry Debtors)' });
    await page.locator('.item-line select[data-create=item]').selectOption({ label: 'Steel Box' });
    await page.locator('.item-line input').nth(0).fill('6');
    assert.equal(await page.locator('.item-line input').nth(2).inputValue(), '200.00');
    await key('Control+a');
    await saved(2);
    await page.waitForFunction(() => location.hash.startsWith('#voucher/'));
    const bill = await pageText();
    assert.ok(bill.includes('TAX INVOICE') && bill.includes('1,416.00'), 'invoice total 1,416.00');
    await shot('desktop-invoice');
  });

  await step('Phase 6: mock GSP, D1, add-on and snapshot', async () => {
    const invoice = await page.evaluate(() => location.hash);
    await page.getByText('Portal Assist e-Invoice').waitFor();
    await go('#settings/features');
    await page.fill('.page input[name=gstin]', '07ABCDE1234F1Z6');
    await page.fill('.page input[name=address]', 'Market, Delhi 110001');
    await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/books')), key('Control+a')]);
    await go('#tools/plugins');
    await page.locator('.page p').filter({hasText:'Transport'}).getByText('Enable').click();
    await page.getByText('Disable',{exact:true}).waitFor();
    await go('#tools/gsp');
    await page.route('https://mock.invalid/gsp', route => route.fulfill({json:{Irn:'a'.repeat(64),AckNo:'123456789012345',SignedQRCode:'mock-qr'}}));
    await page.selectOption('.page select','Production');
    await page.fill('.page input[type=url]','https://mock.invalid/gsp');
    await page.fill('.page input[type=password]','mock');
    await page.getByText('Use connector').click();
    await go(invoice);
    await page.getByText('Generate Live e-Invoice').click();
    await page.getByText(/Ack: 123456789012345/).waitFor();
    await page.getByText('Import NIC response').click();
    await page.fill('.page textarea',JSON.stringify({ewayBillNo:'123456789012',validUpto:'25/12/2026'}));
    await page.getByText('Save EWB').click();
    await page.getByText(/EWB valid until/).waitFor();
    const meta=(await books()).vouchers.find(v=>v.invoice).meta;
    assert.equal(meta.ewayNo,'123456789012');
    assert.equal(meta.signedQr,'mock-qr');
    for (const format of ['Thermal','A5','A4']) {
      await go('#tools/plugins');
      const row=page.locator('.page p').filter({hasText:format});
      await row.getByText('Enable').click();
      await row.getByText('Disable').waitFor();
      await go(invoice);
      await Promise.all([page.waitForEvent('download'),page.getByText(`Invoice PDF (${format})`).click()]);
    }
    await go('#tools/diagnostics');
    const [zip]=await Promise.all([page.waitForEvent('download'),page.getByText(/Full Company Snapshot/).click()]);
    assert.match(zip.suggestedFilename(),/zip$/);
    await go(invoice);
  });

  await step('F6: receipt voucher', async () => {
    await key('F6');
    await atHash('#voucher');
    assert.ok((await page.locator('.keys button.on').innerText()).includes('Receipt'));
    await page.locator('select.ledger').nth(1).selectOption({ label: 'Sharma Traders' });
    await page.locator('input.amount').first().fill('1416');
    await shot('desktop-voucher');
    await key('Control+a');
    await saved(3);
  });

  await step('reports: Trial Balance and Balance Sheet difference is ₹ 0.00', async () => {
    await go('#reports/trial');
    assert.equal(await page.locator('#difference').innerText(), 'Difference: ₹ 0.00');
    const trial = await pageText();
    assert.ok(trial.includes('Total Debit: ₹ 11,416.00 · Total Credit: ₹ 11,416.00'), trial.split('\n').filter((l) => l.includes('Total')).join(' | '));
    await shot('desktop-trial-balance');
    await go('#reports/bs');
    assert.equal(await page.locator('#difference').innerText(), 'Difference: ₹ 0.00');
    assert.equal((await page.locator('.tsheet tr.total').innerText()).split('10,896.00').length, 3, 'both sides total 10,896.00');
    await go('#reports/stock');
    assert.ok((await pageText()).includes('4,480.00'), 'closing stock 4,480.00'); // 80 Kg × 50 + 4 boxes × 120
    await go('#daybook');
    assert.equal(await page.locator('.page tbody tr').count(), 3);
    await go('#home');
    assert.ok((await page.locator('.gateway .company').innerText()).includes('20-Dec-26'), 'date of last entry');
    await go('#company');
    assert.ok((await pageText()).includes('Backup'));
  });

  await step('backup, then restore as a new company: books still tally', async () => {
    await go('#company');
    const backup = await page.evaluate(async () => {
      const b = await (await fetch('/api/books')).json();
      const {bundle}=await import('/bridge.js');
      return Array.from(await bundle({ company: 'Smoke Restored', profile: b.profile, ledgers: b.ledgers, items: b.items, masters: b.masters, vouchers: b.vouchers }));
    });
    await page.locator('.page input[type=file]').setInputFiles({ name: 'backup.zip', mimeType: 'application/zip', buffer: Buffer.from(backup) });
    await box.waitFor();
    await key('y');
    await page.waitForFunction(() => document.querySelector('.titlebar strong')?.textContent === 'Smoke Restored', null, { timeout: 60_000 });
    await atHash('#home');
    assert.equal(await page.locator('.company-row').count(), 2, 'both companies are listed on the Gateway');
    await go('#reports/trial');
    assert.equal(await page.locator('#difference').innerText(), 'Difference: ₹ 0.00');
    assert.ok((await pageText()).includes('Total Debit: ₹ 11,416.00 · Total Credit: ₹ 11,416.00'));
    await go('#reports/bs');
    assert.equal(await page.locator('#difference').innerText(), 'Difference: ₹ 0.00');
  });

  await step('every screen and top menu opens without an error', async () => {
    for (const hash of ['#more/daily', '#more/inactive', '#more/cancelled', '#more/negative', '#more/notes', '#more/tcs27eq', '#more/attendance', '#tools/cheques', '#masters/tcsnature', '#masters/production', '#create', '#alter', '#alter/group', '#alter/item', '#alter/unit', '#chart', '#chart/stock', '#company', '#settings/features', '#settings/config', '#settings/users', '#masters',
      '#masters/unit', '#masters/bom', '#masters/group', '#masters/godown', '#ledgers', '#items', '#daybook', '#reports/pl', '#reports/gst', '#reports/outstanding', '#more', '#more/dashboard', '#more/ratios',
      '#more/groups', '#more/bills', '#more/godown', '#more/batch', '#more/mfg', '#more/cashbank', '#more/cashflow', '#group/Current%20Assets', '#group/Capital%20Account/bs', '#more/stockgroups', '#tools', '#tools/data', '#tools/company', '#tools/banking', '#extra', '#payroll', '#invoice/new/purchase', '#doc/new/0']) {
      await go(hash);
      await page.waitForFunction(() => document.querySelector('.page')?.childElementCount > 0);
      assert.deepEqual(problems, [], `screen ${hash}`);
    }
    await go('#home');
    for (const k of ['Alt+k', 'Alt+y', 'Alt+z', 'Alt+o', 'Alt+e', 'Alt+m', 'F1', 'F10']) {
      await key(k);
      await box.waitFor();
      assert.ok(await box.locator('.menu-item').count() > 0, `${k} opens a list`);
      await key('Escape');
      await closed();
    }
    await key('F11');
    await atHash('#settings/features');
    await key('F12');
    await atHash('#settings/config');
    await key('F3');
    await atHash('#company');
  });

  await step('Day Book: Alt+2 duplicate, Alt+X cancel, Alt+D delete; books still tally', async () => {
    const pick = async () => { await go('#daybook'); await page.locator('a[data-voucher]').first().focus(); };
    await pick();
    assert.ok((await page.locator('a[data-voucher]').first().innerText()).startsWith('Receipt'));
    await key('Alt+2');
    await atHash('#voucher');
    assert.equal(await page.locator('input.amount').first().inputValue(), '1416.00');
    await key('Control+a');
    await saved(4);
    await pick();
    await key('Alt+x');
    await box.waitFor();
    await key('y');
    await page.waitForFunction(async () => (await (await fetch('/api/books')).json()).vouchers.filter((v) => v.meta?.cancelled).length === 1, null, { polling: 300 });
    await page.waitForFunction(() => document.querySelector('a[data-voucher]')?.textContent.includes('(Cancelled)'));
    await go('#reports/trial');
    assert.equal(await page.locator('#difference').innerText(), 'Difference: ₹ 0.00');
    assert.ok((await pageText()).includes('Total Debit: ₹ 11,416.00'), 'a cancelled voucher is out of the books');
    await pick();
    await key('Alt+d');
    await box.waitFor();
    await key('y');
    await saved(3);
    await go('#home');
  });

  await step('phone and tablet: nothing overflows, every button is there, touch works', async () => {
    for (const [width, height, name] of [[1024, 768, 'tablet'], [768, 1024, 'tablet-portrait'], [390, 844, 'phone']]) {
      await page.setViewportSize({ width, height });
      for (const [hash, label] of [['#home', 'gateway'], ['#voucher', 'voucher'], ['#chart', 'chart']]) {
        await go(hash);
        const fit = await page.evaluate(() => ({ wide: document.documentElement.scrollWidth - window.innerWidth, tall: document.documentElement.scrollHeight - window.innerHeight }));
        assert.ok(fit.wide <= 1 && fit.tall <= 1, `${name} ${label}: page scrolls by ${JSON.stringify(fit)}`);
        assert.equal(await page.locator('.keys button:visible').count(), 14, `${name} ${label}: button bar`);
        await shot(`${name}-${label}`);
      }
      await go('#home');
      await page.locator('.topmenu button').first().click();
      await box.locator('.menu-item', { hasText: 'Select' }).click();
      await atHash('#company');
      await page.locator('.keys button', { hasText: 'Receipt' }).click();
      await atHash('#voucher');
    }
    await page.setViewportSize({ width: 1366, height: 768 });
  });

  await step('Phase 3: Balance Sheet layout, Alt+F1, drill-down to the voucher and Esc back with filters kept', async () => {
    await page.evaluate(async () => {
      await fetch('/api/masters', { method: 'POST', headers: { 'content-type': 'application/json', 'x-company': localStorage.getItem('company') ?? '' }, body: JSON.stringify({ kind: 'printsetup', name: 'Print', data: { bank: 'Smoke Test Traders\nA/c 1234567890 · IFSC HDFC0000123', upi: 'smoke@upi', terms: 'Payment within 30 days.' } }) });
    });
    await page.reload();
    await page.waitForSelector('.topbar');
    await go('#reports/bs');
    const heads = await texts('.tsheet thead th');
    assert.deepEqual([heads[0], heads[3]], ['Liabilities', 'Assets'], 'liabilities on the left, assets on the right');
    let sheet = await pageText();
    for (const label of ['Capital Account', 'Current Liabilities', 'Current Assets', 'Profit & Loss A/c', 'Opening Balance', 'Current Period']) assert.ok(sheet.includes(label), label);
    assert.equal(await page.locator('#difference').innerText(), 'Difference: ₹ 0.00');
    const totals = (await page.locator('.tsheet tr.total').innerText()).split(/\s+/).filter((t) => /\d/.test(t));
    assert.equal(totals.length, 2);
    assert.equal(totals[0], totals[1], 'both sides have the same total');
    assert.ok(!sheet.includes('Sharma Traders'), 'condensed hides ledgers');
    await key('Alt+F1');
    await page.waitForFunction(() => document.querySelector('.page').innerText.includes('Sharma Traders'));
    await shot('desktop-balance-sheet');
    await key('Alt+F1');
    await page.waitForFunction(() => !document.querySelector('.page').innerText.includes('Sharma Traders'));
    await key('Alt+F1'); // leave it detailed: Esc must bring this back

    await page.locator('.tsheet a', { hasText: /^Current Assets$/ }).focus();
    await key('Enter');
    await atHash('#group/Current%20Assets/bs');
    await page.waitForFunction(() => document.querySelector('.page h2')?.textContent === 'Group Summary — Current Assets'); // the new screen, not the one being left
    await page.locator('.page td a', { hasText: /^Sundry Debtors$/ }).focus();
    await key('Enter');
    await atHash('#group/Sundry%20Debtors/bs');
    await page.waitForFunction(() => document.querySelector('.page h2')?.textContent === 'Group Summary — Sundry Debtors'); // the new screen, not the one being left
    await page.locator('.page td a', { hasText: /^Sharma Traders$/ }).focus();
    await key('Enter');
    await page.waitForFunction(() => document.querySelector('.page h2')?.textContent.startsWith('Ledger Vouchers')); // the screen, not just the address
    const ledgerHash = await page.evaluate(() => location.hash);
    const ledger = await pageText();
    assert.ok(ledger.includes('Opening Balance: ₹ 5,000.00 Dr · Closing Balance: ₹ 5,000.00 Dr'), 'opening and closing balance');
    assert.ok((await texts('.page thead th')).includes('Balance'), 'running balance column');
    await page.locator('a[data-voucher]', { hasText: 'Receipt' }).first().focus();
    await key('Enter');
    await page.waitForFunction(() => document.querySelector('.page h2')?.textContent.startsWith('Accounting Voucher Alteration — Receipt')); // the original voucher, open for editing
    assert.equal(await page.locator('input.amount').first().inputValue(), '1416.00');
    await key('Escape');
    await atHash(ledgerHash);
    await key('Escape');
    await atHash('#group/Sundry%20Debtors/bs');
    await key('Escape');
    await atHash('#group/Current%20Assets/bs');
    await key('Escape');
    await atHash('#reports/bs');
    await page.waitForFunction(() => document.querySelector('.tsheet')?.innerText.includes('Sharma Traders')); // Esc keeps the Detailed view
    await key('Alt+F1');
  });

  await step('Phase 3: Trial Balance group / ledger-wise, P&L trading account, books and registers', async () => {
    await go('#reports/trial');
    for (const h of ['Opening Balance', 'Debit', 'Credit', 'Closing Dr', 'Closing Cr']) assert.ok((await texts('.page thead th')).includes(h), h);
    assert.equal(await page.locator('#difference').innerText(), 'Difference: ₹ 0.00');
    await page.locator('.page button.tab', { hasText: 'Ledger-wise' }).click();
    assert.ok((await pageText()).includes('Gupta Steel Suppliers'));
    assert.equal(await page.locator('#difference').innerText(), 'Difference: ₹ 0.00');
    await page.locator('.page button.tab', { hasText: 'Group-wise' }).click();
    await shot('desktop-trial-balance-p3');
    await go('#reports/pl');
    const pl = await pageText();
    for (const label of ['Opening Stock', 'Closing Stock', 'Sales Accounts', 'Gross Profit c/o', 'Gross Profit b/f', 'Net Profit']) assert.ok(pl.includes(label), label);
    await shot('desktop-profit-loss');
    await go('#daybook');
    await page.locator('.page select').selectOption('Receipt');
    assert.equal(await page.locator('.page tbody tr').count(), 1, 'Day Book filtered by voucher type');
    await page.locator('.page select').selectOption('');
    for (const [hash, word] of [['#more/cashbank', 'Cash'], ['#more/sales', 'Sharma Traders'], ['#more/purchase', 'Purchase Register'], ['#more/journal', 'Journal Register'], ['#more/cashflow', 'Cash Inflow'], ['#more/fundsflow', 'Working Capital'], ['#more/ratios', 'Current Ratio']]) {
      await go(hash);
      assert.ok((await pageText()).includes(word), `${hash}: ${word}`);
    }
  });

  const download = async (click, name) => {
    const [file] = await Promise.all([page.waitForEvent('download'), click()]);
    const path = await file.path();
    const bytes = (await import('node:fs')).readFileSync(path);
    if (SHOTS) await file.saveAs(`${SHOTS}/${name}-${file.suggestedFilename()}`);
    return { name: file.suggestedFilename(), bytes };
  };

  await step('Phase 3: outstandings with bill-wise ageing, WhatsApp and PDF reminder', async () => {
    await go('#reports/outstanding');
    for (const h of ['0-30 days', '30-60 days', '60-90 days', '> 90 days']) assert.ok((await texts('.page thead th')).includes(h), h);
    const row = page.locator('.page tbody tr', { hasText: 'Sharma Traders' });
    assert.ok((await row.innerText()).includes('5,000.00'));
    const wa = await row.locator('a', { hasText: 'WhatsApp' }).getAttribute('href');
    assert.ok(wa.startsWith('https://wa.me/919876543210?text=') && decodeURIComponent(wa).includes('Payment reminder — Sharma Traders'), wa);
    await key('Alt+F1');
    await page.waitForFunction(() => document.querySelector('.page').innerText.includes('Opening Balance'));
    await shot('desktop-outstandings');
    await key('Alt+F1');
    const pdf = await download(() => row.locator('button', { hasText: 'PDF' }).click(), 'reminder');
    assert.ok(pdf.name.startsWith('Reminder-Sharma_Traders') && pdf.bytes.subarray(0, 5).toString() === '%PDF-', pdf.name);
    await page.locator('.page button.tab', { hasText: 'Payables' }).click();
    assert.ok((await pageText()).includes('Gupta Steel Suppliers'));
    await page.locator('.page button.tab', { hasText: 'Receivables' }).click();
  });

  await step('Phase 3: stock item vouchers, godown / batch / manufacturing summary', async () => {
    await go('#reports/stock');
    await page.locator('.page td a', { hasText: /^Steel Box$/ }).click();
    await page.waitForFunction(() => document.querySelector('.page h2')?.textContent.startsWith('Stock Item Vouchers')); // the screen, not just the address
    const item = await pageText();
    for (const t of ['Stock Item Vouchers — Steel Box', 'Opening Balance', 'Manufacturing', '10 Nos', '6 Nos', 'Closing: 4 Nos']) assert.ok(item.includes(t), t);
    await page.locator('.page td a', { hasText: 'Sales' }).click();
    await page.waitForFunction(() => document.querySelector('.page')?.innerText.includes('TAX INVOICE'));
    await key('Escape');
    await page.waitForFunction(() => document.querySelector('.page h2')?.textContent.startsWith('Stock Item Vouchers'));
    for (const [hash, word] of [['#more/godown', 'Main Location'], ['#more/batch', 'Batch'], ['#more/mfg', 'Steel Box']]) {
      await go(hash);
      assert.ok((await pageText()).includes(word), `${hash}: ${word}`);
    }
    assert.ok((await pageText()).includes('1,200.00'), 'manufacturing cost 1,200.00');
  });

  await step('Phase 3: GSTR-1 (B2B, B2C, CDNR, HSN), GSTR-2, GSTR-3B with JSON / CSV', async () => {
    await go('#reports/gst');
    const g1 = await pageText();
    for (const t of ['B2B — registered parties', 'B2C (Small)', 'CDNR', 'HSN summary', '07ABCDE1234F1Z5', '7310', '1,200.00']) assert.ok(g1.includes(t), t);
    await shot('desktop-gstr1');
    const json = await download(() => page.locator('.page button', { hasText: /^JSON$/ }).click(), 'gstr1');
    const data = JSON.parse(json.bytes.toString());
    assert.equal(data.b2b[0].ctin, '07ABCDE1234F1Z5');
    assert.deepEqual(data.b2b[0].inv[0].itms[0].itm_det, { rt: 18, txval: 1200, iamt: 0, camt: 108, samt: 108, csamt: 0 });
    assert.equal(data.hsn.data[0].hsn_sc, '7310');
    const csv = await download(() => page.locator('.page button', { hasText: 'Excel (CSV)' }).first().click(), 'gstr1');
    assert.ok(csv.bytes.toString().includes('B2B'));
    await page.locator('.page button.tab', { hasText: 'GSTR-2' }).click();
    assert.ok((await pageText()).includes('B2BUR'));
    await page.locator('.page button.tab', { hasText: 'GSTR-3B' }).click();
    const b = await pageText();
    assert.ok(b.includes('3.1(a) Outward taxable supplies') && b.includes('GST dena hai: ₹ 216.00'), 'GSTR-3B tax payable 216.00');
    await page.locator('.page button.tab', { hasText: 'GSTR-1' }).click();
  });

  await step('Phase 3: A4 PDFs — tax invoice, receipt voucher (Alt+P), ledger statement', async () => {
    const isPdf = (f) => f.bytes.subarray(0, 5).toString() === '%PDF-' && f.bytes.length > 20_000 && f.bytes.toString('latin1').includes('/MediaBox [0 0 595 842]');
    const b = await page.evaluate(async () => (await fetch('/api/books', { headers: { 'x-company': localStorage.getItem('company') ?? '' } })).json());
    await go(`#voucher/${b.vouchers.find((v) => v.type === 'Sales').id}`);
    const inv = await download(() => page.locator('.page button', { hasText: 'Invoice PDF (A4)' }).click(), 'invoice');
    assert.ok(inv.name.startsWith('Sales-') && isPdf(inv), inv.name);
    await go(`#voucher/${b.vouchers.find((v) => v.type === 'Receipt').id}`);
    const rec = await download(() => key('Alt+p'), 'receipt');
    assert.ok(rec.name.startsWith('Receipt-') && isPdf(rec), rec.name);
    await go(`#ledger/${b.ledgers.find((l) => l.name === 'Sharma Traders').id}`);
    const led = await download(() => page.locator('#ledger-pdf').click(), 'ledger');
    assert.ok(led.name.startsWith('Ledger-Sharma_Traders') && isPdf(led), led.name);
    await go('#home');
  });

  await step('Phase 4: PDF file → editable preview → D1 → duplicate detection', async () => {
    const source = await page.context().newPage();
    await source.setContent('<h2>Sundry Debtors</h2><p>Ravi Textiles 1,250.25 Dr</p><p>Grand Total 1,250.25 Dr</p>');
    const file = { name: 'group.pdf', mimeType: 'application/pdf', buffer: await source.pdf() };
    await source.close();
    await go('#tools/bulk');
    const upload = page.locator('.bulk input[accept=".pdf"]');
    await upload.setInputFiles(file);
    const totals = page.locator('.bulk-preview .result');
    await totals.waitFor({timeout:10000});
    assert.match(await totals.innerText(), /1 party.*1250.25/);
    await page.locator('.bulk-grid input').nth(1).fill('100.50');
    assert.match(await totals.innerText(), /100.50/);
    await page.getByText('Import All into Database').click();
    await totals.waitFor({state:'detached',timeout:5000});
    await page.waitForFunction(async () => (await (await fetch('/api/books')).json()).ledgers.some(l=>l.name==='Ravi Textiles' && l.opening===10050), null, {timeout:5000});
    await upload.setInputFiles(file);
    await page.getByText('Duplicate — skip').waitFor({timeout:5000});
    await page.locator('.bulk-preview > select').selectOption('Update Balance');
    assert.match(await totals.innerText(), /1250.25/);
    await page.setViewportSize({width:390,height:844});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.locator('.bulk input[type=file]').nth(2).setInputFiles({name:'items.csv',mimeType:'text/csv',buffer:Buffer.from('name,unit,hsn,gst,salePrice,purchasePrice,openingQty,openingRate\nNuts,Nos,7318,18,120,100,20,100')});
    await page.locator('.bulk-grid input[value="Nuts"], .bulk-grid input[aria-label="name"]').first().waitFor({timeout:5000});
    assert.equal(await page.locator('.bulk-grid input').first().inputValue(), 'Nuts');
  });

  await step('clean up: every test entry removed', async () => {
    const left = await page.evaluate(async () => {
      const call = async (method, path, body) => {
        const res = await fetch(`/api/${path}`, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
        if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
        return res.json();
      };
      let b = await call('GET', 'books'); // no company header: the first company
      for (const c of b.companies) if (c.id !== b.companyId) await call('DELETE', `companies/${c.id}`);
      localStorage.removeItem('company');
      for (const v of b.vouchers) await call('DELETE', `vouchers/${v.id}`);
      for (const name of ['Steel Box', 'Steel Sheet']) await call('DELETE', `items/${b.items.find((i) => i.name === name).id}`);
      for (const l of b.ledgers) {
        if (!['Cash', 'Capital', 'Sales', 'Purchase'].includes(l.name)) await call('DELETE', `ledgers/${l.id}`);
        else await call('PUT', `ledgers/${l.id}`, { name: l.name, group: l.group, opening: 0 });
      }
      for (const m of (await call('GET', 'books')).masters) await call('DELETE', `masters/${m.id}`);
      b = await call('GET', 'books');
      return { companies: b.companies.length, vouchers: b.vouchers.length, items: b.items.length, masters: b.masters.length, ledgers: b.ledgers.map((l) => l.name).sort(), openings: b.ledgers.filter((l) => l.opening).length };
    });
    assert.deepEqual(left, { companies: 1, vouchers: 0, items: 0, masters: 0, ledgers: ['Capital', 'Cash', 'Purchase', 'Sales'], openings: 0 });
  });

  assert.deepEqual(problems, [], 'console / API errors');
  console.log('\nSMOKE TEST PASSED — 0 console errors, 0 failed API calls');
} catch (err) {
  await shot('failure').catch(() => {});
  console.error(`\nFAILED: ${err.message}`);
  console.error(err.stack.split('\n').filter((l) => l.includes('smoke.e2e')).join('\n'));
  if (problems.length) console.error(problems.join('\n'));
  process.exitCode = 1;
} finally {
  await browser.close();
}
