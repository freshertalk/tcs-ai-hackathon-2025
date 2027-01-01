"use strict";
// The nightly measurement of the sniper's odds (server/shotbench.js), its place in the bench and its command line. Made-up bars,
// a temporary folder: no network, no database, no order.

const test = require("node:test");
const assert = require("node:assert/strict");
/**
 * The value, which must be there.
 * @template T
 * @param {T} x
 * @returns {NonNullable<T>}
 */
const must = (x) => {
  assert.ok(x !== null && x !== undefined);
  return /** @type {NonNullable<T>} */ (x);
};
const fs = require("fs");
const os = require("os");
const path = require("path");
const B = require("../market/bench");
const O = require("../market/shotodds");
const { Bench } = require("../bench");
const SB = require("../shotbench");
const { main } = require("../measure-shots");
const { pack, unpack } = require("../robot/history");
const { FileDocs } = require("../docs");

const at = (/** @type {string} */ date, /** @type {number} */ m) => Date.parse(`${date}T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00+05:30`);
/**
 * @param {number} seed
 * @param {number} days
 */
function bars(seed, days) {
  const next = B.rng(seed);
  const out = [];
  let p = 400 + seed * 10;
  let n = 0;
  for (let t = Date.parse("2026-06-01T00:00:00Z"); n < days; t += 86400000) {
    if ([0, 6].includes(new Date(t).getUTCDay())) continue;
    n += 1;
    const d = new Date(t).toISOString().slice(0, 10);
    for (let m = 555; m < 930; m += 5) {
      const o = p;
      const c = o * (1 + (next() - 0.5) * 0.004);
      out.push({ t: at(d, m), o, h: Math.max(o, c) * (1 + next() * 0.001), l: Math.min(o, c) * (1 - next() * 0.001), c, v: 1000 + Math.round(next() * 4000) });
      p = c;
    }
  }
  return out;
}
const quiet = { log() {}, error() {} };

test("the nightly bench leaves the odds in their own small record, says how little history they rest on, and nothing is cleared on noise", async () => {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-shots-")));
  const data = { AAA: bars(1, 70), BBB: bars(2, 70) };
  const store = { bars: (/** @type {string | number} */ s) => data[/** @type {keyof typeof data} */ (s)] || [], status: () => ({ stocks: 2, running: false }) };
  const bench = new Bench({ docs, history: () => /** @type {any} */ (store), universe: () => ["AAA", "BBB"], now: () => Date.parse("2026-12-04T12:00:00Z"), log: /** @type {any} */ (quiet) });
  let told = null;
  bench.onShots = (r) => (told = r);
  await bench.run({ trigger: "test" });
  const rec = docs.read(SB.DOC, null);
  assert.ok(rec && rec.available && told);
  assert.equal(rec.stocks, 2);
  assert.equal(rec.sessions, 70);
  assert.equal(rec.enough, false, "two stocks are not a fair measurement");
  assert.match(rec.reason, /Only 2 stocks over 70 sessions/);
  assert.ok(rec.shots > 100 && rec.kinds.length > 5);
  assert.ok(rec.exits.rows["*"].early.length === 5);
  assert.equal(rec.passed, rec.kinds.filter((/** @type {any} */ k) => k.pass).length);
  const table = must(O.load(rec));
  assert.ok(table.cells.size > 10);
  assert.ok(JSON.stringify(rec).length < 400000, `${JSON.stringify(rec).length} characters`);
  assert.ok(SB.sayShots(rec).some((l) => /kinds of shot made money beyond luck/.test(l)));
});

test("the measured slippage is used once the desk has one", async () => {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-shots2-")));
  docs.write("trading/slippage.json", { slipPct: 0.07 });
  const data = { AAA: bars(1, 70) };
  const bench = new Bench({ docs, history: () => /** @type {any} */ (({ bars: (/** @type {any} */ s) => data[/** @type {keyof typeof data} */ (s)] || [], status: () => (({ stocks: 1, running: false })) })), universe: () => ["AAA"], now: () => Date.parse("2026-12-04T12:00:00Z"), log: /** @type {any} */ (quiet) });
  await bench.run({ trigger: "test" });
  assert.equal(docs.read(SB.DOC).slipPct, 0.07);
});

test("the command: one file out, nothing in market hours, a plain word when there is no history", async () => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-shots3-")), "x.json");
  const said = [];
  const open = async () => ({ rows: new Map([["AAA", pack(bars(1, 70))]]), unpack, slip: null, kind: "a test" });
  const evening = Date.parse("2026-12-28T18:00:00+05:30");
  assert.equal(await main([`--out=${out}`], { open: /** @type {any} */ (open), print: (s) => said.push(s), now: Date.parse("2026-12-28T11:00:00+05:30") }), 2);
  assert.ok(!fs.existsSync(out));
  assert.equal(await main([`--out=${out}`], { open: /** @type {any} */ (open), print: (s) => said.push(s), now: evening }), 0);
  const rec = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.equal(rec.stocks, 1);
  assert.ok(rec.where);
  assert.equal(await main([`--out=${out}`], { open: /** @type {any} */ (async () => ({ rows: new Map() })), print: (s) => said.push(s), now: evening }), 1);
});
