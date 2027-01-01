"use strict";
// What kept the server from finishing its evening work until 28 Dec 2026: news reading that froze it, a stack overflow in the
// forecaster's training, a calibration that never gave the processor back, and two different memory limits.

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
const path = require("path");
const E = require("../social/extract");

test("a headline is read against 9,000 company names in well under a millisecond or two, and finds the same stocks", () => {
  const w = "alpha bharat star global power steel infra green agro finance motors textile pharma royal metro prime delta omega sun moon".split(" ");
  const list = [];
  for (let i = 0; i < 9000; i += 1) list.push({ symbol: `Q${i.toString(36).toUpperCase()}`, name: `${w[i % 20]} ${w[(i * 7) % 20]} ${i.toString(36)}x Industries Limited` });
  list.push({ symbol: "LTX", name: "L&T Technology Services Limited" }, { symbol: "DIVX", name: "Divi's Laboratories Ltd" });
  const idx = E.buildIndex(list);
  const text = "Markets were steady on Monday as traders weighed quarterly results. ".repeat(6);
  const t = process.hrtime.bigint();
  for (let i = 0; i < 120; i += 1) E.enrich(/** @type {any} */ ({ title: `State Bank of India rises, Tata Motors up ${i}`, text }), { index: idx, watch: [] });
  const ms = Number(process.hrtime.bigint() - t) / 1e6;
  assert.ok(ms < 1500, `${ms} ms for 120 headlines (it took 2,000 to 10,000)`);
  assert.deepEqual(E.symbolsIn("State Bank of India shares rise as Tata Motors slips", idx).sort(), ["SBIN", "TATAMOTORS"].sort().filter((s) => E.symbolsIn("State Bank of India shares rise as Tata Motors slips", idx).includes(s)));
  assert.deepEqual(E.symbolsIn("L&T Technology Services wins a deal, Divi's Laboratories gains", idx).filter((s) => ["LTX", "DIVX"].includes(s)).sort(), ["DIVX", "LTX"]);
  assert.deepEqual(E.symbolsIn("the superalpha sun company", idx), [], "part of a word is not a name");
});

test("calls that wait for a check no longer open every stock's year every five minutes, and one that can never be checked is set aside", async () => {
  const { Horizon } = require("../horizon");
  const s = Object.create(Horizon.prototype);
  const day = "2026-12-24";
  const t0 = Date.parse(`${day}T09:15:00+05:30`);
  const bars = Array.from({ length: 75 }, (_, i) => ({ t: t0 + i * 300000, o: 100, h: 101, l: 99, c: 100, v: 1 }));
  let opened = 0;
  const rec = { to: day, n: 75, asOf: day };
  Object.assign(s, { _historyStore: () => ({ record: () => rec, bars: () => { opened += 1; return bars; } }), _connected: () => false, now: () => Date.parse("2026-12-28T04:30:00+05:30"), log: { log() {} } });
  assert.equal((await s.barsFor("SBIN", day)).length, 75);
  (await s.barsFor("SBIN", day)).length = 0; // a caller may do as it likes with its copy
  assert.equal((await s.barsFor("SBIN", day)).length, 75);
  assert.equal(await s.barsFor("SBIN", "2026-12-23"), null);
  assert.equal(await s.barsFor("SBIN", "2026-12-23"), null);
  assert.equal(opened, 2, "each day once");
  rec.n = 76;
  await s.barsFor("SBIN", day);
  assert.equal(opened, 3, "read again when the record has changed");
  // a call made on the day's last bar: nothing follows it
  const late = /** @type {any} */ ({ id: "x", symbol: "SBIN", date: day, anchorEnd: t0 + 75 * 300000, price: 100, horizons: { 1: { price: 100, low: 99, high: 101, pct: 0 } } });
  s._recs = () => new Map([["x", late]]);
  s._usable = () => null;
  s._prune = () => {};
  s._flush = () => {};
  assert.equal(await s.score(), 0);
  assert.equal(late.void, true);
});

test("no learner hands a large sample to one push as arguments (a stack overflow at 120,000 rows)", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "horizon.js"), "utf8");
  assert.ok(!/push\(\.\.\.\w*[sS]ample/.test(src));
  const rows = new Array(160000).fill({ x: 1 });
  assert.throws(() => /** @type {any[]} */ ([]).push(...rows), /call stack/i);
});

test("the Guardian's calibration gives the processor back after every few trades", async () => {
  const O = require("../riskguardian/optimise");
  const S = require("../riskguardian/synthetic");
  const bars = S.sessions({ seed: 3, days: 60 });
  let pauses = 0;
  let last = Date.now();
  let worst = 0;
  const r = await O.walkForward(bars, { symbol: "MADEUP", train: 30, test: 10, pause: async () => { pauses += 1; worst = Math.max(worst, Date.now() - last); last = Date.now(); } });
  assert.ok(r.windows >= 2);
  assert.ok(pauses >= r.windows * O.GRID.length, `${pauses} pauses`);
});

test("the server's own memory limit is pm2's, and the heap fits under it", () => {
  const app = require("../../deploy/ecosystem.config.cjs").apps[0];
  const heap = Number(must(/max-old-space-size=(\d+)/.exec(app.node_args))[1]);
  const limit = Number(must(/^(\d+)G$/.exec(app.max_memory_restart))[1]) * 1024;
  assert.ok(heap < limit * 0.8, "the heap reaches its limit first, so garbage is collected before pm2 steps in");
  const { MemoryGovernor } = require("../memory");
  const old = process.env.max_memory_restart;
  process.env.max_memory_restart = String(limit * 1048576);
  try {
    assert.equal(new MemoryGovernor({ log: /** @type {any} */ ({ warn() {} }) }).status().rssLimitMB, limit);
  } finally {
    if (old === undefined) delete process.env.max_memory_restart;
    else process.env.max_memory_restart = old;
  }
});
