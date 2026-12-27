# Tally All — browser se accounting (login ke saath)

Phone ya computer ke browser me login karke hisaab-kitaab. Kuch install nahi karna.
Cloudflare Pages (website + API) aur Cloudflare D1 (database) par chalta hai.

> Ye **TallyPrime nahi hai** aur Tally Solutions se juda nahi hai. TallyPrime Windows
> ka desktop software hai; uska installer page `/pc` par hai.

**Live:** <https://tally-oz8.pages.dev>

## Kya hai

- Tally jaisa layout: upar K / Y / Z / G / O / E / M / P / F1, do hisso wala Gateway, daayin F-key patti; phone, tablet aur computer par
- Keys: Enter, Esc (poochh kar wapas), Ctrl+A (save), Alt+C (wahin naya master), Alt+G (Go To), F2 (tarikh), Alt+F2 (period)
- 28 bane-banaye group + apne group; ledger me bill-by-bill, credit limit / period, GSTIN, state, registration type, phone / WhatsApp
- Stock group, category, unit (simple / compound), godown, stock item ke saath Bill of Materials; Create / Alter / Chart of Accounts
- Company banana / badalna / delete, financial year, backup aur nayi company me restore
- Accounting vouchers (F4–F9, Credit / Debit Note), Optional aur Post-dated, cheque no., bill ref, cost centre, foreign currency, TDS/TCS detail
- Pakki double entry (Dr = Cr ke bina save nahi), Single / Double Entry, Accounting Invoice, bill-wise New Ref / Agst Ref / Advance / On Account, Auto / Manual voucher number
- Alt+F7 Manufacturing Journal: components, co-product / by-product / scrap, additional cost, effective rate; Day Book me Alt+2 / Alt+I / Alt+X / Alt+D
- Order aur stock vouchers: Sales / Purchase Order, Delivery / Receipt Note, Rejections, Material In / Out, Job Work Order, Stock Journal, Physical Stock
- Masters: Groups, Ledgers, Cost Centres, Currencies, Budgets, Units, Stock Groups, Items, Godowns, Price Levels, BOM, Employees
- GST item invoice, godown / batch / expiry, barcode, price level
- Payroll voucher, pay slips, PF / ESI
- Display More Reports: Cash / Bank Daily Break-up (transaction dates), Ledgers without Transactions aur Cancelled Vouchers; Excel aur print ke saath.
- Reports: Balance Sheet, P&L, Trial Balance, Day Book, registers, cash / fund flow, ratios, budget, interest, bill-wise, stock reports, exceptions, dashboard
- Tally jaisi Balance Sheet (Liabilities baayein, Assets daayein, Profit & Loss A/c ka Opening + Current Period), Trading + Profit & Loss A/c, Trial Balance (Group-wise / Ledger-wise, Opening, Debit, Credit, Closing Dr / Cr), Alt+F1 Detailed / Condensed
- Har report se drill-down: group → ledger → asli voucher (Enter ya tap), Esc se wapas, filter wahi rehte hain
- Outstandings: bill-wise ageing (0-30, 30-60, 60-90, >90 din), WhatsApp reminder aur reminder PDF
- Stock Item Vouchers (Inward / Outward / Closing), Godown Summary, Batch Summary, Manufacturing Summary
- GSTR-1 (B2B, B2C, CDNR, HSN), GSTR-2 / Purchase Register, GSTR-3B; JSON aur CSV
- A4 PDF: GST Tax Invoice (HSN table, amount in words, bank + UPI QR), Payment / Receipt voucher, Ledger Statement; P: Print / Alt+P
- Banking: reconciliation, statement CSV match, cheque print
- e-Invoice, e-Way Bill aur GSTR-1 ki JSON file
- Kai companies, Owner / Staff / Viewer users, Edit Log, backup aur restore
- POS billing (cash, barcode, receipt), bill ko WhatsApp / email par bhejne ka link
- GSTR-2B JSON matching, PF ECR file, salary tax aur gratuity ka andaza, FIFO stock value, password wala backup
- Cess, reverse charge, composition, GSTR-9 working, job work, comparative, group company, invoice PDF share, Hindi menu
- Tally XML import / export (bill-wise, cost centre, BOM, price list, employees, item lines aur stock vouchers ke saath), Excel (CSV) import / export, budget CSV import, calculator
- Bill me extra charge / landed cost, voucher numbering, logo / QR print, price slab, TDS apne aap, forex, scenario, kai column report, per-user permission, offline dekhna
- Pay heads, attendance, TDS 26Q / 24Q working sheet, Split Company, Tally se aaye item bill ka edit

## Phase 4 — O: Import / E: Export

- Owner: **O → Import Tally PDF (Debtors / Creditors / Trial Balance)**. Use a selectable-text, ledger-level Group Summary or Trial Balance (up to 25 MB). The browser reads PDF coordinates, section names and Dr/Cr. Review every row: missing groups/sides are inferred; a closing-only report becomes opening. Remove headings/subtotals and check totals before saving. No OCR, `.xls` or guaranteed support for custom layouts.
- **CSV / Excel**: download a sample CSV, retain its column order, and save as CSV or `.xlsx` (first sheet). Amounts are rupees; negative ledger opening means Cr. Use built-in groups. **Skip** ignores existing names; **Update Balance** changes only existing ledger openings, not group/contact details. First occurrence wins within a file. Stock duplicates are skipped.
- **Import All into Database** sends up to 500 rows per D1 transaction. Earlier batches remain saved if another fails. Check the books before retrying. Offline viewing is read-only after loading online; imports require internet.
- **E → Tally XML / Backup**: export masters first and vouchers second for PC import. Back up both companies first. File transfer, not automatic live sync. Verify reports against the source; original Silver PDFs and Windows Silver/Gold have not been independently tested.
- Local verification: 54 unit and 11 API tests, 21 Chromium smoke steps including a generated text PDF and reconciliation. Use separate fresh local D1 stores for API and browser tests (signup quota).

## Tally se poora data lana

1. TallyPrime: **Alt+E → Masters → All Masters → XML**.
2. **Day Book → Alt+F2** (poora period) **→ Alt+E → XML**.
3. App me **nayi khali company** banayein → **Utilities → Import / Export / Backup** → dono file ek saath chunein.
4. Import report aur **Trial Balance / Stock Summary ko Tally se milayein**.

Aata hai: groups, ledgers (opening, GSTIN, address, bill-wise, credit limit), stock items (opening, godown / batch,
HSN, GST, BOM, price list), units, godowns, cost centres, currencies, voucher types, employees, accounting aur stock /
order vouchers, item invoices, cheque / bank date. Cancelled aur unsupported voucher "chhute hue" file me likhe jaate hain.

## TallyPrime se farak

Poori list: [docs/BACHA-HUA.txt](docs/BACHA-HUA.txt).

## Pehli baar setup (ek hi baar)

Login ke liye D1 database jodna zaroori hai. Cloudflare dashboard me:

1. **Storage & Databases → D1 → Create database**, naam `bahi-khata`
2. **Workers & Pages → project → Settings → Bindings → Add → D1 database**
3. Variable name `DB`, database `bahi-khata`, **Save** (environment: Production)
4. **Deployments →** latest par **⋯ → Retry deployment**

Tables apne aap ban jaati hain. Phir site kholein → **Naya account**.

**Sirf aap hi use karein?** Apna account banane ke baad Settings → Variables and
Secrets me `ALLOW_SIGNUP` = `0` jodein aur dobara deploy karein.

Poora guide: [docs/CLOUDFLARE.md](docs/CLOUDFLARE.md).

## Code

```
site/index.html, app.js, app.css   web app (login, vouchers, reports)
site/business.js                   items, invoice, GST/stock reports, settings
site/classic.js, tally.css         Gateway, upar ka menu, function-key bar, keyboard shortcuts
site/dialogs.js                    Yes / No box, pick list, tarikh ka pop-up
site/hub.js                        Create, Alter, Chart of Accounts, company select / backup / restore
site/masters.js                    masters, order / stock vouchers, payroll
site/reports.js                    Display More Reports
site/statements.js                 Balance Sheet, P&L, Trial Balance, ageing, stock books, GST returns ka hisaab
site/phase3.js, pdf.js             Tally-layout reports, drill-down, A4 PDF
site/tools.js, tally-xml.js        banking, GST files, import / export, edit log
site/extras.js, extras-logic.js    POS, GSTR-2B, PF / tax, FIFO, locked backup
site/advanced.js                   kai column, scenario, forex, TDS certificate, challan
site/sw.js, qrcode.js              offline copy, QR (qrcode-generator, MIT)
site/importer.js                   bade data ka parts me upload
site/books.js                      accounting rules (browser + API dono)
functions/api/[[path]].js          API: login, session, ledgers, vouchers
site/pc.html, pc.js, styles.css    TallyPrime PC installer page (/pc)
installer/setup.exe                original signed installer (sirf /pc ke liye; build me apne aap nahi jaata)
scripts/build.mjs                  site/ → dist/; WITH_INSTALLER=1 ho to installer ke parts bhi
tests/                             accounting aur API tests
```

## Local

```bash
npm ci             # Node 22 recommended; required before build
npm run dev        # http://localhost:3000, local D1 ke saath
npm test           # accounting rules
npm run test:api   # API (npm run dev chalu hona chahiye; sirf local par chalayein)
npm run test:e2e   # browser me poora flow (pehle: npx playwright install chromium)
npm run build:pc   # /pc ke installer parts ke saath build
```

## Security

- Password PBKDF2-SHA256 (salt + 100,000 rounds, Workers ki upper limit) se hash
- Session cookie `HttpOnly`, `Secure`, `SameSite=Strict`, 7 din; database me sirf token ka hash
- Galat password 8 baar → 15 minute block (ek IP + email)
- Har query login user tak seemit; amounts paise me integer; Dr = Cr server par check

## PC installer (`/pc`)

`Tally Setup 1.1.7.2.1`, 72,449,288 bytes, SHA-256
`3364f1086a1a313e812ccad1a05d68b892bd83b1ba1dd0bdf7eb182a2fcec559`.
Details: [PROVENANCE](docs/PROVENANCE.md) · [LICENCE](docs/LICENCE.md).

This is an unofficial mirror. Tally and TallyPrime are trademarks of Tally
Solutions Pvt. Ltd. Official download: <https://tallysolutions.com/download/>.

## Phase 6 — statutory documents, Web-TDL and Tally Bridge

- Owner: **F11 → Statutory API Settings**. Enter a trusted HTTPS custom adapter URL and short-lived bearer token. Page memory only; reload to clear. Use separate test and production endpoints. **F8 → Item Invoice → save** a B2B sale. Enter transport details for road shipments. Without credentials, Portal Assist checks common fields, downloads JSON and opens NIC; allow popups. Paste or select response JSON, verify the invoice and save. Signed QR, IRN, acknowledgement and EWB validity are stored with the voucher and printed on the invoice PDF.
- Adapter contract: allow CORS from your app for POST, `Content-Type`, `Authorization` and `Idempotency-Key`. Body `{mode:"Test"|"Production", kind:"einvoice"|"eway", payload:...}`; payload is the existing NIC bulk JSON. Enforce mode, company authorization and idempotency server-side. Map provider-specific authentication and schemas there, not in the browser. Return JSON `{Irn,AckNo,SignedQRCode}` or `{ewayBillNo,validUpto}` directly or inside `data`/`result`. Send IDs as strings. Test results are not posted. Reconcile any timeout with the provider before retrying. Do not edit a filed sale without reconciling the statutory records.
- **F1 → TDLs & Add-Ons**: company owner enables field packs, A4/A5/80 mm PDFs and Gateway/report shortcuts. Example manifest: `{"name":"Dispatch","ledger":["Broker"],"item":["Packing"],"voucher":["Route"],"action":"reminders"}`. Actions: `sales`, `trial`, `reminders`, `diagnostics`. A `.js` file may contain `export default` followed by JSON; no arbitrary code or desktop TDL runs. Reminders open Outstandings; select the party and share the PDF manually.
- **Export → Tally XML / Backup → Full Company Snapshot**: ZIP with `company.json` (books, profile, masters, items, vouchers; no credentials, users or audit history) and two XML files. Protect the unencrypted archive. Restore via Company into a new company (ZIP and JSON member each ≤64 MiB). For PC, extract XML, import masters first, then vouchers. **Import → Tally XML Diagnostics** reviews suspense ledgers, possible duplicates, skipped vouchers and Dr/Cr errors before confirmation. Text PDF preview checks ledger rows and totals, not voucher-level PDFs or scans.
- Local isolation: 59 unit + 11 API tests and 22 Chromium steps including intercepted GSP, manual EWB, PDF downloads, ZIP restore, books reconciliation and cleanup. This is **not** live NIC certification, exhaustive schema/QR verification or a lossless Silver/Gold compatibility claim. Check both sets of books before migration.
