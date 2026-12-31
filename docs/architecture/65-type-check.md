# 65. The server is type-checked, and Zerodha's answers are looked at (1 January 2027)

## The type check
- TypeScript reads the plain JavaScript of `server/` with its strict rules. The files stay `.js`; nothing is built, nothing changes in how the app runs or is deployed. TypeScript is a development tool: the live server installs without it (`npm run server:install` leaves it out).
- `npm run types` in `server/` runs it (`server/typecheck.js`). GitHub runs it on every push to `main` as its own job, `types`.
- `server/types/todo.json` is the list of files that still have errors, each with its count. A file that is not on the list must have none, and a file on it may not get more. The list only gets shorter: after files are brought to zero, `node typecheck.js --write` writes it anew. A new file has to pass from its first day.
- One rule of "strict" is off: what a `catch` receives is not `unknown` (`useUnknownInCatchVariables`), because nearly every `catch` here reads `err.message`.

## Where the shapes are
- `server/types/`: `kite.js` (what Zerodha sends), `trading.js` (position, order, trade, holding, funds, as `trading/broker.js` hands them on), `market.js`, `http.js`, `records.js` (what the store gives back: JSON of an earlier day, so its shape is a promise; the reader names the one it expects).
- Shapes used by one file stand at the end of that file, under "shapes, for the type check only".
- `server/figures.js` holds the small number helpers (`num`, `r2`, `round2`, `clamp`, `istDate` …) that most files had a copy of.

## The checks while it runs
- A type check cannot see what arrives from outside. `server/trading/checks.js` looks at the fields the code depends on when Zerodha answers. A field that cannot be read is said once in the log, without figures of the account, and is "not known", never 0.
- An entry with a wrong symbol, side, product, quantity, price or stop side is refused with a plain sentence. An exit, a stop or a square-off is never refused, delayed or slowed by a check.
- `server/env.js badSettings()` names a setting that cannot be right when the server starts.
