# Cloudflare setup — GitHub se live

## 1. GitHub repo jodna (agar pehle se juda nahi hai)

<https://dash.cloudflare.com> → **Workers & Pages** → **Create** → **Pages** →
**Connect to Git** → repo `gcpmsk/Tally`, branch `main`.

| Field | Value |
| --- | --- |
| Framework preset | `None` |
| Build command | `node scripts/build.mjs` |
| Build output directory | `dist` |
| Root directory | *(khaali)* |
| Environment variable | `NODE_VERSION` = `20` |

Iske baad `main` par har push apne aap deploy hota hai. `functions/` folder ko
Cloudflare khud API bana deta hai.

## 2. Database (login ke liye)

1. **Storage & Databases → D1 → Create database** → naam `bahi-khata`
2. Pages project → **Settings → Bindings → Add → D1 database**
3. **Variable name:** `DB` · **Database:** `bahi-khata` · **Save**
4. **Deployments** → latest deployment par **⋯ → Retry deployment**

SQL chalane ki zaroorat nahi — pehli request par tables ban jaati hain.

## 3. Check

- `https://<project>.pages.dev/api/me` → `{"user":null,"signupOpen":true}`
- Site kholein → **Naya account** → ek voucher banayein → Logout → Login

## Options

| Variable | Kaam |
| --- | --- |
| `ALLOW_SIGNUP` = `0` | Naye account band (pehle apna account bana lein). Redeploy karein. |

## Backup

```bash
npx wrangler d1 export bahi-khata --remote --output backup.sql
```

Is file me saara data hota hai — ise GitHub par push na karein.

## Problem aaye to

| Dikkat | Hal |
| --- | --- |
| “Bas ek step baaki hai” screen | `DB` binding nahi judi, ya judne ke baad redeploy nahi hua. |
| `/api/me` par 404 | Root directory khaali hona chahiye, taaki `functions/` mile. |
| Login par *Error 1102* | Free plan ki CPU limit (10 ms) paar hui; password hashing bhaari kaam hai. Workers Paid plan se hal hota hai. |
| Password bhool gaye | Abhi reset screen nahi hai. |

## Haath se deploy (optional)

```bash
npx wrangler login
npm run deploy
```

## PC installer parts

Build me installer **apne aap nahi jaata**, isliye deploy kuch sau KB ka aur tez rehta hai. `/pc` ka
download chalu rakhna ho to Pages project → **Settings → Variables and Secrets** me
`WITH_INSTALLER` = `1` jodein aur dobara deploy karein.

Pages ek file me 25 MiB tak leta hai, isliye build ~69 MiB installer ko 5 MiB ke
14 parts me todta hai. `/pc` page browser me unhe jodkar SHA-256 check karta hai.
