"use strict";
// Searches every combination of fourteen simple ideas, times, filters, wider stops and ways out (server/market/wideshots.js) on the
// history this computer holds, and writes ONE file:
//
//   node server/measure-wide.js                      → drishtiai-wide.json in the current folder
//   node server/measure-wide.js --out=/tmp/x.json
//
// Read-only: it reads the stored 5-minute bars and changes nothing in the store. It sends nothing to Zerodha or anywhere else.
// The file holds counts and averages: no position, no order, no name, no key. Not in market hours (--anyway overrides).

const fs = require("fs");
const path = require("path");
const { openHistory } = require("./measure-shots");

async function main(/** @type {string[]} */ argv, /** @type {{ open?: (o?: { deep?: boolean }) => Promise<Open>, print?: (x: string) => unknown, now?: number, flips?: number }} */ { open = openHistory, print = console.log, now = Date.now(), flips } = {}) {
  const outArg = argv.find((a) => a.startsWith("--out="));
  const out = path.resolve(outArg ? outArg.slice(6) : "drishtiai-wide.json");
  const { heavyHold } = require("./market/hours");
  if (!argv.includes("--anyway") && heavyHold(now)) {
    print("Trading hours: heavy work waits until 3:35 PM (exchange time). Run it again then, or add --anyway.");
    return 2;
  }
  const { measureWide, sayWide } = require("./market/wideshots");
  const { costOf } = require("./setuplab");
  const h = await open({ deep: true });
  if (!h.rows.size) {
    print("No stored 5-minute history on this computer: nothing to measure.");
    return 1;
  }
  print(`Reading ${h.rows.size} stocks from ${h.kind}…`);
  let last = 0;
  const rec = await measureWide({
    symbols: [...h.rows.keys()].sort(),
    bars: (/** @type {string} */ s) => h.unpack(/** @type {Parameters<Open["unpack"]>[0]} */ (h.rows.get(s))),
    cost: costOf,
    slipPct: h.slip && Number(h.slip.slipPct) > 0 ? Number(h.slip.slipPct) : undefined,
    flips,
    now,
    where: process.platform === "win32" ? "the owner's PC" : "the VPS",
    pause: () => new Promise((r) => setImmediate(r)),
    step: (/** @type {string} */ t) => {
      if (Date.now() - last > 10000) {
        last = Date.now();
        print(`  ${t}`);
      }
    },
  });
  for (const line of sayWide(rec)) print(/** @type {string} */ (line));
  fs.writeFileSync(out, JSON.stringify(rec));
  print(`Written: ${out} (${Math.max(1, Math.round(fs.statSync(out).size / 1024))} kB).`);
  return 0;
}

if (require.main === module) {
  require("./env").loadEnv();
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(`Could not measure: ${err && err.message ? err.message : err}`);
      process.exit(1);
    }
  );
}

module.exports = { main };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./types/market").Bar} Bar */
/** @typedef {import("./measure-shots").Open} Open */
