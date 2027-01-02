# What changed, run by run (newest first)

## 2 January 2027 · Build, task 4: the Mandir is gone

**Removed.** Screen: `src/admin/temple/` (the player, its provider, the card, the style sheet, the test), the ॐ button in both headers, the
Mandir tile on the home page, its glossary and help sections. Server: `server/temple.js`, its test, seven routes under
`/api/admin/temple*`, its entry in the health list, its live mapping, its line in the preview texts. Files: the Panchmukhi Hanuman picture
(192 px in `public/logo/`, the original in `art/`). Its words in README, BRAND and the in-app document. No package was used only by it.

**Kept, because it is not the Mandir's:** the "Puja & temple" expense category, the temple places in the Kundali's place list, and a name
in the baby-name list.

**Data.** `server/retired.js` moves the Mandir's settings record and its uploaded audio and video into
`server/data/retired/mandir-<day>/` with a manifest, once, at the first start without it. Nothing is destroyed. The Kundali's papers share
that media folder and are not touched. Way back: stop the server, `node server/retired.js --back`.

| | Before | After |
|---|---|---|
| All JavaScript (KB, gzip) | 1565.1 | 1555.9 |
| All CSS (KB, gzip) | 209.9 | 209.0 |
| Largest script (KB, gzip) | 148.4 | 140.5 |
| Server routes | 562 | 555 |

Gates: server suite, 1,233 client tests, build, lint, style check, 14 size budgets. The Settings page was opened in a browser at 1440 and
390 px with no console error.
