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
const page = await (await browser.newContext({ viewport: { width: 1366, height: 768 } })).newPage();
page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
page.on('response', (r) => r.url().includes('/api/') && r.status() >= 400 && problems.push(`api ${r.status()} ${r.request().method()} ${r.url()}`));
page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? '10' : undefined)); // "Kitni qty banani hai?" → 10

const box = page.locator('dialog[open]').last();
const key = (k) => page.keyboard.press(k);
const atHash = (h) => page.waitForFunction((x) => (location.hash || '#home') === x, h);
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
    await page.getByRole('button', { name: 'Naya account' }).click();
    await page.fill('input[name=company]', 'Smoke Test Traders');
    await page.fill('input[name=email]', `smoke-${Date.now()}@example.com`);
    await page.fill('input[name=password]', 'smoke-test-123');
    await page.click('button[type=submit]');
    await page.waitForSelector('.gateway');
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
      await box.locator('input[name=address]').fill('12 Chandni Chowk');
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
    assert.equal((await pageText()).split('Total: ₹ 10,896.00').length, 3, 'both sides total 10,896.00');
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
      return JSON.stringify({ company: 'Smoke Restored', profile: b.profile, ledgers: b.ledgers, items: b.items, masters: b.masters, vouchers: b.vouchers });
    });
    await page.locator('.page input[type=file]').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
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
    for (const hash of ['#create', '#alter', '#alter/group', '#alter/item', '#alter/unit', '#chart', '#chart/stock', '#company', '#settings/features', '#settings/config', '#settings/users', '#masters',
      '#masters/unit', '#masters/bom', '#masters/group', '#masters/godown', '#ledgers', '#items', '#daybook', '#reports/pl', '#reports/gst', '#reports/outstanding', '#more', '#more/dashboard', '#more/ratios',
      '#more/groups', '#more/bills', '#more/stockgroups', '#tools', '#tools/data', '#tools/company', '#tools/banking', '#extra', '#payroll', '#invoice/new/purchase', '#doc/new/0']) {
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
  if (problems.length) console.error(problems.join('\n'));
  process.exitCode = 1;
} finally {
  await browser.close();
}
