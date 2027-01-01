# 65. The server is type-checked, and Zerodha's answers are looked at (1 January 2027)

## The type check
- TypeScript reads the plain JavaScript of `server/` with its strict rules. The files stay `.js`; nothing is built, nothing changes in how the app runs or is deployed. TypeScript is a development tool: the live server installs without it (`npm run server:install` leaves it out).
- `npm run types` in `server/` runs it (`server/typecheck.js`). GitHub runs it on every push to `main` as its own job, `types`.
- `server/types/todo.json` is the list of files that still have errors, each with its count. A file that is not on the list must have none, and a file on it may not get more. The list only gets shorter: after files are brought to zero, `node typecheck.js --write` writes it anew. A new file has to pass from its first day.
- Since 1 January 2027 the list is empty: every file of `server/` passes, 45,619 errors on the first day.
- Passing is not the same as knowing every shape. The tests hand in small stand-ins for whole services, and say so with `any` (some 5,000 times); in the program itself `any` stands in about 180 places, most of them in the AI code, where an answer's shape is not promised. Four `@ts-expect-error` carry their reason. `test/helpers/surely.js` says "this is there" for the check only.
- One rule of "strict" is off: what a `catch` receives is not `unknown` (`useUnknownInCatchVariables`), because nearly every `catch` here reads `err.message`.

## Where the shapes are
- `server/types/`: `kite.js` (what Zerodha sends), `trading.js` (position, order, trade, holding, funds, as `trading/broker.js` hands them on), `market.js`, `http.js`, `records.js` (what the store gives back: JSON of an earlier day, so its shape is a promise; the reader names the one it expects).
- Shapes used by one file stand at the end of that file, under "shapes, for the type check only".
- `server/figures.js` holds the small number helpers (`num`, `r2`, `round2`, `clamp`, `istDate` …) that most files had a copy of.

## The checks while it runs
- A type check cannot see what arrives from outside. `server/trading/checks.js` looks at the fields the code depends on when Zerodha answers. A field that cannot be read is said once in the log, without figures of the account, and is "not known", never 0.
- An entry with a wrong symbol, side, product, quantity, price or stop side is refused with a plain sentence. An exit, a stop or a square-off is never refused, delayed or slowed by a check.
- `server/env.js badSettings()` names a setting that cannot be right when the server starts.
- The overload guard (`server/shield.js`) turns visitors away when the server is behind. What a signed-in person presses under `/api/admin/trading/` and `/api/admin/chattrade/` always passes. Exit, Exit all and cancel have a count of their own, so a minute full of orders cannot hold an exit back (`trading/routes.js`).

## What was taken out, and how the same is done with less
- Code nothing reached is gone: some 450 names nobody imported, functions and components nobody called, and the styles of elements that are no longer drawn. Trading logic that nothing calls was kept.
- The set-ups are read with plain number columns per minute of the day (`market/setups.js prep`), not with small lists made and thrown away for every bar: the same numbers, compared one by one, in about two thirds of the time.
- Money is written by `figures.upTo2` and `figures.with2`. Calling `toLocaleString` with options builds a new formatter for every figure.
- RSI, ADX and the Bollinger bands carry their averages along instead of making an array for every step: 61 million values compared, none different; the scanner's reading of 100 stocks between two bar closes takes about a quarter less time.
