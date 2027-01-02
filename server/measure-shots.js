"use strict";
// Measures the sniper's odds and exits on the history this computer holds, and writes ONE file to bring back:
//
//   node server/measure-shots.js                      → drishtiai-shots.json in the current folder
//   node server/measure-shots.js --out=/tmp/x.json
//
// Read-only: it opens the store (MongoDB when MONGO_URI is set, else server/data), reads the stored 5-minute bars, and changes
// nothing in it. It sends nothing to Zerodha or anywhere else. The file holds counts and averages for kinds of shot: no
// position, no order, no name, no key. The running server measures the same thing by itself every night; this command is for
// a fresh run and for bringing the figures back to the repository. It takes a few minutes for a year of 100 stocks.
// Not in market hours: it is heavy arithmetic on the computer that also runs the desk (--anyway overrides).

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

/** Only what is needed is read from MongoDB: the desk's other records never enter this process. */
async function openHistory(/** @type {{ deep?: unknown, shelf?: string }} */ { deep = false, shelf = "" } = {}) {
  const { unpack, merge } = require("./robot/history");
  const { onScaleOf } = require("./robot/rescale");
  // the older bars (deephistory.js), read beside the one-year store's and joined when a stock is asked for
  const joined = (/** @type {Map<string, Rec>} */ old) => (/** @type {Rec} */ r) => {
    const o = old.get(String(r.symbol || r.id || r._id));
    const recent = unpack(r);
    return o ? merge(onScaleOf(unpack(o), recent), recent, { keepDays: 0 }) : recent; // onScaleOf: a split since the older bars were saved (30 Dec 2026)
  };
  if (process.env.MONGO_URI) {
    const { MongoClient } = require("mongodb");
    const client = new MongoClient(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000, appName: "vinaytiwari-desk-measure" });
    await client.connect();
    const db = client.db(process.env.MONGO_DB || "stock-trading");
    const rows = await db.collection("robot_history").find({}).toArray();
    const slip = await /** @type {import("mongodb").Collection<{ _id: string, v?: { slipPct?: number } }>} */ (/** @type {unknown} */ (db.collection("docs"))).findOne({ _id: "trading/slippage.json" });
    const old = new Map();
    if (deep) for (const r of await db.collection("cold_deep_history").find({}).toArray()) if (r.v && r.v.symbol) old.set(r.v.symbol, r.v);
    /** @type {Map<string, unknown>} */ const also = new Map(); // another shelf read with them (newinfo-job.js)
    if (shelf) for (const r of await db.collection(`cold_${shelf}`).find({}).toArray()) also.set(String(r._id), r.v);
    await client.close();
    return { rows: new Map(rows.map((r) => [String(r._id), r])), unpack: joined(old), slip: slip && slip.v, kind: "MongoDB", also };
  }
  const { FileDocs } = require("./docs");
  const docs = new FileDocs(path.join(__dirname, "data"));
  const old = new Map();
  if (deep) for (const r of await docs.coldList("deep_history")) {
    const v = await docs.coldGet("deep_history", r.id);
    if (v && v.symbol) old.set(v.symbol, v);
  }
  /** @type {Map<string, unknown>} */ const also = new Map();
  if (shelf) for (const r of await docs.coldList(shelf)) also.set(r.id, await docs.coldGet(shelf, r.id));
  return { also, rows: new Map((docs.items("robot_history") || []).map((r) => [r.id, r])), unpack: joined(old), slip: docs.read("trading/slippage.json", null), kind: "files" };
}

async function main(/** @type {string[]} */ argv, /** @type {{ open?: () => Promise<Open>, print?: (s: string) => unknown, now?: number }} */ { open = openHistory, print = console.log, now = Date.now() } = {}) {
  const outArg = argv.find((a) => a.startsWith("--out="));
  const out = path.resolve(outArg ? outArg.slice(6) : "drishtiai-shots.json");
  const { heavyHold } = require("./market/hours");
  if (!argv.includes("--anyway") && heavyHold(now)) {
    print("Trading hours: heavy work waits until 3:35 PM (exchange time). Run it again then, or add --anyway.");
    return 2;
  }
  const { measure, sayShots } = require("./shotbench");
  const h = await open();
  if (!h.rows.size) {
    print("No stored 5-minute history on this computer: nothing to measure.");
    return 1;
  }
  print(`Reading ${h.rows.size} stocks from ${h.kind}…`);
  let last = 0;
  const rec = await measure({
    symbols: [...h.rows.keys()].sort(),
    bars: (/** @type {string} */ s) => h.unpack(/** @type {Rec} */ (h.rows.get(s))),
    slipPct: h.slip && Number(h.slip.slipPct) > 0 ? Number(h.slip.slipPct) : undefined,
    now,
    where: process.platform === "win32" ? "the owner's PC" : "the VPS",
    step: (/** @type {string} */ t) => {
      if (Date.now() - last > 10000) {
        last = Date.now();
        print(`  ${t}`);
      }
    },
  });
  for (const line of sayShots(rec)) print(line);
  fs.writeFileSync(out, JSON.stringify(rec));
  print(`Written: ${out} (${Math.round(fs.statSync(out).size / 1024)} kB, ${Math.round(zlib.gzipSync(JSON.stringify(rec)).length / 1024)} kB gzipped). Bring this one file back.`);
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

module.exports = { main, openHistory };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./robot/history").PackOut} PackOut */
/** @typedef {import("./types/market").Bar} Bar */
/** @typedef {{ rows: Map<string, Rec>, unpack: (rec: Rec) => Bar[], slip: { slipPct?: number } | null, kind: string, also?: Map<string, unknown> }} Open */
/** @typedef {Parameters<typeof import("./robot/history").unpack>[0] & { symbol?: string, id?: string, _id?: unknown }} Rec  one stock's packed bars */
