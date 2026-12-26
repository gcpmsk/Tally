# Bahi Khata — browser se accounting (login ke saath)

Phone ya computer ke browser me login karke hisaab-kitaab. Kuch install nahi karna.
Cloudflare Pages (website + API) aur Cloudflare D1 (database) par chalta hai.

> Ye **TallyPrime nahi hai** aur Tally Solutions se juda nahi hai. TallyPrime Windows
> ka desktop software hai; uska installer page `/pc` par hai.

**Live:** <https://tally-oz8.pages.dev>

## Kya hai

- Tally jaisa keyboard layout: Gateway, F-keys, Go To (Alt+G), Enter, Ctrl+A, Esc
- Accounting vouchers (F4–F9, Credit / Debit Note), Optional aur Post-dated, cheque no., bill ref, cost centre, foreign currency, TDS/TCS detail
- Order aur stock vouchers: Sales / Purchase Order, Delivery / Receipt Note, Rejections, Material In / Out, Job Work Order, Stock Journal, Physical Stock
- Masters: Groups, Ledgers, Cost Centres, Currencies, Budgets, Units, Stock Groups, Items, Godowns, Price Levels, BOM, Employees
- GST item invoice, godown / batch / expiry, barcode, price level
- Payroll voucher, pay slips, PF / ESI
- Reports: Balance Sheet, P&L, Trial Balance, Day Book, registers, cash / fund flow, ratios, budget, interest, bill-wise, stock reports, exceptions, dashboard
- Banking: reconciliation, statement CSV match, cheque print
- e-Invoice, e-Way Bill aur GSTR-1 ki JSON file
- Kai companies, Owner / Staff / Viewer users, Edit Log, backup aur restore
- POS billing (cash, barcode, receipt), bill ko WhatsApp / email par bhejne ka link
- GSTR-2B JSON matching, PF ECR file, salary tax aur gratuity ka andaza, FIFO stock value, password wala backup
- Tally XML import / export, Excel (CSV) import / export, calculator

## Tally se poora data lana

1. TallyPrime: **Alt+E → Masters → All Masters → XML**.
2. **Day Book → Alt+F2** (poora period) **→ Alt+E → XML**.
3. App me **nayi khali company** banayein → **Utilities → Import / Export / Backup** → dono file ek saath chunein.
4. Import report aur **Trial Balance / Stock Summary ko Tally se milayein**.

Aata hai: groups, ledgers (opening, GSTIN, address, bill-wise, credit limit), stock items (opening, godown / batch,
HSN, GST, BOM, price list), units, godowns, cost centres, currencies, voucher types, employees, accounting aur stock /
order vouchers, item invoices, cheque / bank date. Cancelled aur unsupported voucher "chhute hue" file me likhe jaate hain.

## TallyPrime se farak (abhi nahi hai)

- GST / e-invoice / e-way portal aur bank se seedha connection
- TDS return (24Q/26Q), attendance vouchers, salary structure / pay heads
- TDL customisation, Tally.NET remote access, data sync, TallyVault (sirf backup file lock hoti hai), split company
- Tally ki data files (.900) seedhe nahi khulti; XML export karke import karein
- Custom security levels, dusri bhashayein, app se seedha email / WhatsApp bhejna (PDF attach nahi hota)
- Job work ke reports, POS voucher type, scenario columns, comparative (multi-column) reports

Seemayein: import asli TallyPrime export par abhi jaancha nahi gaya (sirf banaye hue sample par). Stock value weighted
average; salary structure aur budget import nahi hote; Tally se aayi item invoice alter nahi hoti (delete karke nayi
banayein); bina item wali GST entry GST report me nahi ginti. XML **export** me item lines aur stock vouchers nahi jaate.
Cloudflare free plan ki D1 roz ki write limit bade data par kam pad sakti hai.
GST JSON, GSTR-2A / 2B matching aur PF ECR asli portal file par jaanche nahi gaye. Staff / Viewer owner ki sabhi companies dekh sakte hain.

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
site/classic.js                    Gateway, function-key bar, keyboard shortcuts
site/masters.js                    masters, order / stock vouchers, payroll
site/reports.js                    Display More Reports
site/tools.js, tally-xml.js        banking, GST files, import / export, edit log
site/extras.js, extras-logic.js    POS, GSTR-2B, PF / tax, FIFO, locked backup
site/importer.js                   bade data ka parts me upload
site/books.js                      accounting rules (browser + API dono)
functions/api/[[path]].js          API: login, session, ledgers, vouchers
site/pc.html, pc.js, styles.css    TallyPrime PC installer page (/pc)
installer/setup.exe                original signed installer
scripts/build.mjs                  site/ → dist/ (installer ko parts me todta hai)
tests/                             accounting aur API tests
```

## Local

```bash
npm run dev        # http://localhost:3000, local D1 ke saath
npm test           # accounting rules
npm run test:api   # API (npm run dev chalu hona chahiye; sirf local par chalayein)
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
