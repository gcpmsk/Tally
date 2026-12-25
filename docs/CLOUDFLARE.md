# Cloudflare Pages — setup guide

The site is 100% static, so **Cloudflare Pages** is a perfect fit: free, no server,
global CDN. This guide covers the whole flow from zero to a live `*.pages.dev` URL.

---

## Why the installer is split into parts

Cloudflare Pages has a **hard limit of 25 MiB per file** (26,214,400 bytes), and
Cloudflare Workers static assets cap at **5 MiB per file**. The Tally installer is
69.09 MiB, so it cannot be uploaded as one file.

The build therefore splits it into **5 MiB parts** (14 of them). That is under both
limits, so the same build works on Pages and on Workers:

| Part | Size |
| --- | --- |
| `setup.exe.part01` … `part13` | 5,242,880 bytes (5.0 MiB) each |
| `setup.exe.part14` | 4,291,848 bytes (4.1 MiB) |

The browser joins them back and verifies the SHA-256 before saving `setup.exe`.

---

## Option A — Cloudflare Git integration (auto-deploy)

**1. Push the repo** (already done if you can read this on GitHub).

**2. Open the Cloudflare dashboard**

<https://dash.cloudflare.com> → **Workers & Pages** → **Create** → **Pages** →
**Connect to Git**.

**3. Authorise GitHub and pick the repo**

Select `gcpmsk/Tally`, branch `main`.

**4. Build settings**

| Field | Value |
| --- | --- |
| Project name | `tally-download` (or anything) |
| Framework preset | `None` |
| Build command | `node scripts/build.mjs` |
| Build output directory | `dist` |
| Root directory | *(leave empty)* |

**5. Environment variable** (so the build uses a modern Node)

| Variable | Value |
| --- | --- |
| `NODE_VERSION` | `20` |

**6. Save and Deploy.** First build takes ~1 minute. You get
`https://tally-download.pages.dev`.

From then on, **every push to `main` redeploys automatically**.

> No npm dependencies — the build is plain Node. No `npm install` step needed.

---

## Option B — deploy manually from your computer (wrangler)

**1. Create a Cloudflare API token**

Cloudflare dashboard → **My Profile** → **API Tokens** → **Create Token** →
custom token with permission **Cloudflare Pages: Edit**.

**2. Log in with wrangler** (or export the token)

```bash
npx wrangler login
# or, non-interactive:
export CLOUDFLARE_API_TOKEN=...    # the token from step 1
export CLOUDFLARE_ACCOUNT_ID=...   # Workers & Pages → right sidebar → Account ID
```

**3. Create the project once** (skip on later deploys)

```bash
npx wrangler pages project create tally-download \
  --production-branch main --compatibility-date 2024-01-01
```

**4. Build and deploy**

```bash
npm run build
npx wrangler pages deploy dist --project-name tally-download
```

A GitHub Actions workflow is intentionally not included: pushing `.github/workflows/`
requires a token with the `workflows` permission, which the repo's current token
does not have. The Cloudflare Git integration (Option A) gives you auto-deploy
without needing that.

---

## Option C — deploy manually from your computer

```bash
npm run build
npx wrangler pages deploy dist --project-name tally-download
```

`wrangler` asks you to log in the first time (`npx wrangler login`).

---

## After deploying — check list

1. `https://<project>.pages.dev/` loads the page.
2. `https://<project>.pages.dev/installer-manifest.json` returns the manifest
   (it lists `size: 72449288` and the SHA-256).
3. `https://<project>.pages.dev/download/setup.exe.part01` downloads (5 MiB).
4. Click **Download setup.exe** on the page — the progress bar fills, and you get
   “✓ SHA-256 verified”.

If step 3 returns 404, the build output directory was probably set wrong — it must
be `dist`, and the build command must have run.

---

## Custom domain (optional)

Cloudflare dashboard → your Pages project → **Custom domains** → **Set up a
custom domain**. The domain must already be on Cloudflare DNS. HTTPS is automatic.

---

## Limits to keep in mind

| Limit | Value |
| --- | --- |
| Max file size per asset | 25 MiB on Pages / 5 MiB on Workers — hence the 5 MiB parts |
| Files per deployment | 20,000 |
| Free builds per month | 500 |
| Bandwidth | unlimited |

If you ever want a **single** `setup.exe` download link instead of parts,
put the file in an **R2 bucket** (Cloudflare's object storage, no 25 MiB limit) and
link to it from the page. That is optional — the current setup works on the free plan.

---

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Deploy fails with “asset exceeds 25 MiB” | The build was run with `COPY_DIRECT=1`, which copies the full 69 MiB `setup.exe` into `dist/`. Don't set that variable on Cloudflare. |
| Build command fails | Set `NODE_VERSION=20`, and make sure the command is `node scripts/build.mjs` with root directory empty. |
| Page loads but download button says “Manifest load nahi hua” | `installer-manifest.json` is missing — the build didn't run. Check the deploy log. |
