# 87. The whole backup, the move to another server, and standby (2 January 2027)

The guide for the owner is `docs/moving-to-another-server.md`. This page is for whoever changes the code.

| File (`server/clone/`) | What it does |
|---|---|
| `format.js` | The container: a plain header line, then gzip in 1 MB blocks of AES-256-GCM. Each block's number and "I am the last" are authenticated, so a cut, swapped or joined file is refused. |
| `dump.js` | Reads everything: every collection of the database (listed from the database, not from a list in the code), indexes, files under `server/data`, the two keys, `server/.env`. Repeats a collection that changed meanwhile, then holds saves for a moment (`docs.hold`) for the last look. |
| `stage.js` | `check`: reads to the end, changes nothing. `prepare`: writes beside (`zz_new_<stamp>_…`, `data/clone/new/<stamp>`), builds the indexes, reads everything back and compares. |
| `apply.js` | The change-over, run before the app starts (`server/index.js`, first line). Renames only; `plan.json` says how far it came, so it may be stopped anywhere and run again. |
| `standby.js` | This copy is not the live one. |
| `drive.js` | Google's two doors: OAuth and Drive v3 with resumable uploads. |
| `service.js` | The owner's card: jobs, the nightly run, uploads in pieces. Words: `words.js`. |
| `cli.js` | `stock-deploy --import`. |

## The lock

The passphrase (12 characters or more) makes a key with scrypt, and that key locks the private half of an X25519 pair. The server keeps the public
half and the locked private half (`vault/full.json`), so the nightly backup needs no passphrase, and a thief with the server's disk still cannot
open an old backup. Each file carries its own locked half. The passphrase is in no file, log or command line.

## Changing over

States in `data/clone/plan.json`: `go → going → done`, back: `back → going-back → undone`. Old collections are renamed to `zz_old_<stamp>_…` and old
files moved to `data/clone/old/<stamp>`; they stay until the owner removes them. A failure before the first rename leaves the data in use and
says so on the card. What stays the new server's own: `MONGO_URI`, `MONGO_DB`, `HOST`, `PORT`, `PUBLIC_ORIGIN`, `ALLOWED_HOSTS`, `TRUST_PROXY`, `NODE_ENV`,
`MEMORY_LIMIT_MB`, `SETUP_TOKEN`.

## Standby

`data/clone/standby.json` is written by the change-over and by "Retire this server". While it is there:

- the trading lease is not held (`trading/lease.js`), so the square-off, the circuit guard, the Risk Guardian, the trailing stops and the clean-up send nothing;
- a stop that belongs to an entry is not sent from here (`trading/service.js _sendStop`, `chattrade/engine.js`): a copy signed in to the same account hears the
  live server's fills too;
- the Trading switch's schedule never turns it ON;
- no Telegram, WhatsApp note or digest, no paid AI, no nightly copy.

What a person presses goes, an exit above all. Without the file none of this code acts: that is every server never imported into. The mark is the
switch of this change; there is no other flag.

## Google Drive

The site's own Google client, the small permission `drive.file` and Google's file picker parameter for the folder. Whether Google then lets the app
write into a folder the owner made by hand is found out by writing a test folder and removing it again. If not, the card says so and offers the
wide permission, never by itself. The folder of a day is India's day of the 11 PM it belongs to, also after midnight. A copy counts as sent when Google's
size and MD5 are the file's. A broken upload goes on where Google is, also after a restart (`drive.up`). The refresh key is stored locked with the settings key.

## Limits that are on purpose

Two whole backups are kept here; none is made from 8:55 AM to 3:40 PM on a trading day or beside a supervisor duty. Import refuses while positions or orders
are open, or when the disk is too small. The public report shows only whether last night went well.

## Measured (4-core test machine, real MongoDB 7.0, made-up data)

1.24 million records, 860 MB: backup 36 s, file 363 MB, memory of the process 579 MB at most, other work waited 15 ms at the 99th percentile and 0.66 s once. Import
with every record compared: 51 s, 841 MB, 54 ms and 0.9 s. Change-over: 10 ms.

Tests: `clone.test.js` (on a real MongoDB when `MONGO_TEST_URI` is set, as in GitHub's checks), `clone-service.test.js`, and parts of `accounts`, `order-safety`, `chattrade-indepth`
and `auto-switch`. Not tested: a move to a second rented server, and a real Google account.
