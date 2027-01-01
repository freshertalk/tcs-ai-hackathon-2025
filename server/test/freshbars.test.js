"use strict";
// Prices and candles are never older than they look (29 Dec 2026): a kept read ends with the bar that was forming in it, callers
// share one request, and a plan "from the latest price" moves with the price.
const test = require("node:test");
const assert = require("node:assert/strict");
const { bootDay, DAY } = require("../perf/day");
const { sameBar, settled } = require("../market/session");
const E = require("../market/edge");
const { surely } = require("./helpers/surely");

const at = (/** @type {string} */ hms) => Date.parse(`${DAY}T${hms}+05:30`);

test("a kept read ends with its bar, and once more after Zerodha has settled it", () => {
  assert.equal(sameBar(at("10:27:10"), at("10:27:25")), true);
  assert.equal(sameBar(at("10:29:50"), at("10:29:59")), true);
  assert.equal(sameBar(at("10:29:50"), at("10:30:01")), false, "the bar ended in between");
  assert.equal(sameBar(at("10:30:01"), at("10:30:03")), false, "read in the second the bar ended: once more");
  assert.equal(sameBar(at("10:30:03"), at("10:30:18")), true);
  assert.equal(sameBar(at("10:27:50"), at("10:28:03"), 60000), false, "one-minute bars, by the minute");
});

test("a forecast made in the second its bar ends is shown but not kept: the settled one is the one that is scored", () => {
  const { Horizon } = require("../horizon");
  assert.equal(settled(at("10:30:00"), at("10:30:01")), false);
  assert.equal(settled(at("10:30:00"), at("10:30:02")), true);
  const kept = new Map();
  const h = Object.create(Horizon.prototype);
  Object.assign(h, { _anchor: new Map(), _recs: () => kept });
  const r = (/** @type {number} */ price) => ({ fc: { anchor: { end: at("10:30:00"), price, slot: 14 }, horizons: {}, reach: {}, sigma: 1, bucket: 0 }, evidence: {} });
  h._keep("SBIN", r(100), at("10:30:01"));
  assert.equal(kept.size, 0);
  h._keep("SBIN", r(101), at("10:30:12"));
  assert.deepEqual([...kept.values()].map((x) => x.price), [101]);
  h._keep("SBIN", r(102), at("10:31:00"));
  assert.deepEqual([...kept.values()].map((x) => x.price), [101], "one record a bar");
});

test("bars read seconds before a bar ends are not taken as that finished bar; callers at once share one request", async () => {
  const d = await bootDay();
  try {
    const m = d.made.market;
    let reads = 0;
    const real = m._call.bind(m);
    m._call = (fn) => real((k) => fn(new Proxy(k, { get: (o, p) => (p === "historical" ? (/** @type {any} */ ...a) => ((reads += 1), /** @type {any} */ (o).historical(...a)) : typeof o[/** @type {keyof typeof o} */ (p)] === "function" ? /** @type {any} */ (o[/** @type {keyof typeof o} */ (p)]).bind(o) : o[/** @type {keyof typeof o} */ (p)]) })));
    d.setTime("10:29");
    d.clock.t = at("10:29:50");
    const before = await m._recentBars("SBIN");
    assert.equal(reads, 1);
    assert.equal(await m._recentBars("SBIN"), before, "kept while the bar is the same");
    d.setTime("10:30");
    d.clock.t = at("10:30:04"); // 14 seconds later: inside the old twenty
    const all = await Promise.all([1, 2, 3, 4].map(() => m._recentBars("SBIN")));
    assert.equal(reads, 2, "four callers, one request");
    assert.ok(all.every((x) => x === all[0]));
    const last = (/** @type {{ today: any[]; }} */ r) => r.today.find((/** @type {{ t: any; }} */ b) => String(b.t).includes("T10:25"));
    assert.ok(last(all[0]).v > last(before).v, "the finished bar holds its last minute's trades");
  } finally {
    await d.close();
  }
});

test("the measured odds keep, and a plan from the latest price follows it", async () => {
  const d = await bootDay();
  try {
    await d.req("PUT", "/api/admin/market/watchlist", /** @type {any} */ ({ cookie: d.admin, body: { symbols: d.symbols } }));
    const get = async (/** @type {string} */ u) => (await d.req("GET", u, { cookie: d.admin })).json;
    d.setTime("10:30");
    const a = await get("/api/admin/market/edge/SBIN");
    assert.equal(a.available, true);
    d.setTime("12:30");
    const last = (await get("/api/admin/market/quotes?symbols=SBIN")).quotes.SBIN.last;
    assert.notEqual(last, a.last);
    const b = await get("/api/admin/market/edge/SBIN");
    const row = (await get("/api/admin/market/edge")).rows.find((/** @type {{ symbol: string; }} */ r) => r.symbol === "SBIN");
    for (const x of [b, row]) {
      assert.equal(x.last, last);
      assert.equal(x.builtAt, a.builtAt, "the odds themselves are kept");
      assert.deepEqual(x.kinds.swing.long.live, a.kinds.swing.long.live);
      assert.deepEqual(x.kinds.day, a.kinds.day, "a plan from the open does not move");
      const p = x.kinds.swing.long.plan;
      const q = a.kinds.swing.long.plan;
      assert.ok(Math.abs(p.entryRef - last) <= 0.051);
      assert.ok(Math.abs(p.entryRef - p.stop - (q.entryRef - q.stop)) < 0.11, "the same distance to the stop");
      assert.ok(p.stop < p.entryRef && p.target > p.entryRef);
    }
    const s = b.kinds.swing.short.plan;
    assert.ok(s.stop > s.entryRef && s.target < s.entryRef);
  } finally {
    await d.close();
  }
});

test("a reading that is not available, or no price, is left as it is", () => {
  const r = /** @type {any} */ ({ available: false, reason: "x" });
  assert.equal(E.atPrice(r, 100), r);
  const ok = /** @type {any} */ ({ available: true, atr: 2, kinds: {} });
  assert.equal(E.atPrice(ok, null), ok);
});
