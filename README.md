# Bahi Khata — browser se accounting (login ke saath)

Phone ya computer ke browser me login karke hisaab-kitaab. Kuch install nahi karna.
Cloudflare Pages (website + API) aur Cloudflare D1 (database) par chalta hai.

> Ye **TallyPrime nahi hai** aur Tally Solutions se juda nahi hai. TallyPrime Windows
> ka desktop software hai; uska installer page `/pc` par hai.

**Live:** <https://tally-oz8.pages.dev>

## Kya hai

- Tally jaisa keyboard layout: Gateway menu, right side F-keys, Go To (Alt+G), Enter se agla field, Ctrl+A accept, Esc wapas
- Email + password se account aur login; har account ka data alag
- Vouchers: Payment, Receipt, Contra, Journal, Sales, Purchase (F4–F9), Credit Note, Debit Note
- Item invoice (sales, purchase, returns) with CGST/SGST/IGST, discount, round off, Print / PDF
- Items / stock (weighted average cost), kam stock alert
- Ledgers (group, opening balance, GSTIN, address) aur ledger statement
- Day Book, Trial Balance, P&L, Balance Sheet, Stock Summary, GST summary + HSN, Outstanding ageing
- Multi-user: Owner, Staff (entry, delete nahi), Viewer (sirf dekhna) — Settings se
- Excel (CSV) export, JSON backup, password badalna

Stock aur GST report sirf item invoice se bante hain. Stock minus me ja sakta hai (rok nahi hai).

**Abhi nahi hai:** e-invoice, e-way bill, GST portal filing, payroll, TDS/TCS, bank reconciliation,
orders / delivery notes, godown / batch, manufacturing, cost centres, multi-currency,
ek login me kai companies, Tally data import, backup restore, password reset.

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
