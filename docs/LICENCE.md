# Licence — what "bina licence ke chale" actually means

This is the honest answer, because it is the part most "free Tally" pages get wrong.

## There is no crack, and this repo does not provide one

TallyPrime is commercial software. Editing the installer, patching the `.exe`,
or applying a keygen would be:

- a **copyright violation** (and would make this repo takedown-bait), and
- a **security risk** — a patched installer is exactly how people get infostealers.

Anything on the internet that says "TallyPrime full version free, no licence,
download crack" is either malware or a waste of your time.

**This repo ships the untouched, signed Tally installer and nothing else.**

## What actually happens without a licence: Educational Mode

Good news: TallyPrime **does** run without a licence, officially, forever, for
free. Tally Solutions designed it that way. It is called **Educational Mode**.

When you install TallyPrime and don't activate a licence, it opens in
Educational Mode. Everything is there — you can create a company, keep ledgers,
enter transactions, look at reports, learn the whole interface.

The limits (this is the important part):

| Feature | Educational Mode | Licensed (Silver / Gold) |
| --- | --- | --- |
| Time limit | none — works forever | valid for the licence term |
| Voucher date | only the **1st, 2nd and 31st** of a month | any date |
| Printing invoices / reports | disabled | enabled |
| Connected services (GST upload, e-invoice, e-way bill, banking sync, Tally Cloud) | disabled | enabled |
| Data entry, reports, practice | enabled | enabled |

Source: Tally's own help pages and the FAQ on
[tallysolutions.com](https://tallysolutions.com/accounting-software/free/)
("You can use TallyPrime in educational mode with certain restrictions (like the
transaction date being fixed) for as long as you want, completely free of charge.")

So for **learning, practice, or training students**, Educational Mode is genuinely
enough, and it is completely legal.

For **real business books** (any date you want, printing invoices, filing GST),
you need a licence.

## Getting a licence

- Buy: <https://tallysolutions.com/buy-tally/> — Silver (single user) or Gold (multi-user)
- Existing licence not activating: <https://help.tallysolutions.com/tallyprime-license-in-educational-mode/>
- Licence activation in the app: **F1 → Settings → License → Activate License**

A licence key comes only from Tally Solutions or an authorised Tally partner.
This site never issues, sells, or generates keys.

## Common myth: "my licence suddenly went educational"

Usually one of these, and all fixable — see Tally's guide linked above:

- the licence file `tallyprime.lic` was deleted from the install folder
- Windows was reinstalled / the disk was replaced
- the server machine has not had an internet connection for 30+ days
- the "Tally Gateway Server" service is stopped (restart it in `services.msc`)
- on a client PC: it is not pointed at the licence server (F1 → Settings → License
  → Manage License → Configure License Manually)

## Summary

| Your goal | What to do |
| --- | --- |
| Learn Tally, practice, teach | Install it, choose Educational Mode, use it free forever |
| Run a business, file GST, print invoices | Buy a Silver/Gold licence from Tally |
| Get a cracked copy | Don't. It doesn't exist safely, and this repo will not host one. |
