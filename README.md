# TallyPrime 7.2.1 — Download Hub

A tiny static download site for the **genuine, digitally signed** TallyPrime installer
(`Tally Setup 1.1.7.2.1`), built to run on **Cloudflare Pages**.

The site serves the installer as small parts (5 MiB each — under both the 25 MiB
Pages limit and the 5 MiB Workers limit) and the browser joins them back into one
`setup.exe`, verifying the SHA-256 against a manifest before saving.

- **Installer**: `installer/setup.exe` — 72,449,288 bytes (69.09 MiB)
- **SHA-256**: `3364f1086a1a313e812ccad1a05d68b892bd83b1ba1dd0bdf7eb182a2fcec559`
- **Publisher**: Tally Solutions Pvt. Ltd.
- **Authenticode**: valid — `DigiCert Trusted G4 Code Signing RSA4096 SHA384 2021 CA1`

> The file is unmodified. Only copied and split for hosting. See [PROVENANCE.md](docs/PROVENANCE.md).

## Live site

**<https://tally-oz8.pages.dev>** — hosted on Cloudflare Pages, works from any phone
browser (no PC needed to open or download). The repo is connected to the Cloudflare
Pages project `tally`, so **every push to `main` deploys automatically**.

## What's in the repo

```
site/                          ← the page (index.html, styles.css, app.js)
scripts/build.mjs              ← copies site/ → dist/, splits installer into parts, writes manifest
scripts/serve.mjs              ← local preview server (npm run dev)
installer/setup.exe            ← the original signed installer (untouched)
dist/                          ← build output, not committed
docs/CLOUDFLARE.md             ← step-by-step Cloudflare setup
docs/PROVENANCE.md             ← how the file was verified
```

## Local

```bash
npm run build     # site/ → dist/ + split installer
npm run dev       # http://localhost:3000
```

## Deploy to Cloudflare Pages

Two ways — pick one, both are in [docs/CLOUDFLARE.md](docs/CLOUDFLARE.md).

**A. Git integration (recommended, auto-deploy on every push)**

Cloudflare Dashboard → Workers & Pages → Create → Pages → **Connect to Git** →
pick the repo → set:

| Setting | Value |
| --- | --- |
| Framework preset | `None` |
| Build command | `node scripts/build.mjs` |
| Build output directory | `dist` |
| Node version | `20` (via `NODE_VERSION` env var) |

**B. Deploy manually with wrangler**

```bash
npm run build
npx wrangler pages deploy dist --project-name tally-download
```

Full walkthrough of both: [docs/CLOUDFLARE.md](docs/CLOUDFLARE.md).

## How the download works

```
dist/download/setup.exe.part01 … part14   5,242,880 bytes each; part14 4,291,848
dist/installer-manifest.json            size + sha256 + per-part sha256
```

`app.js` fetches the parts one at a time, checks each part's size and hash,
concatenates them, hashes the result with `crypto.subtle`, compares it to
`manifest.sha256`, and only then triggers the browser's save dialog. A corrupt
transfer fails the check instead of handing over a broken installer.

## Licence

The site never sells, generates, or supplies licence keys. TallyPrime runs
without a licence only in **Educational Mode** (vouchers on the 1st, 2nd and 31st
of the month; printing and connected services disabled). That is Tally's own
official scheme — see [docs/LICENCE.md](docs/LICENCE.md).

## Disclaimer

This is an unofficial mirror. Tally, TallyPrime and Tally Solutions are
trademarks of Tally Solutions Pvt. Ltd. Official download:
<https://tallysolutions.com/download/>.
