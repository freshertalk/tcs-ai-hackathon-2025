"use strict";
// The warm tier (warmtier.js, 6 Dec 2026): step-by-step readings equal the batch ones; ticks become one numbered delta a second;
// stale rows are marked; switched off it does nothing.

const { surely } = require("./helpers/surely");
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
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
/**
 * A test's own harness: what it was built with, and the helpers hung on it below.
 * @template T
 * @param {T} x
 * @returns {T & Record<string, any>}
 */
const harness = (x) => /** @type {T & Record<string, any>} */ (x);
const { WarmTier, IncRsi, IncEma, IncAtr, IncVwap } = require("../warmtier");
const I = require("../market/indicators");
const { Flags } = require("../flags");

let seed = 11;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const series = (/** @type {number} */ n, start = 100) => {
  const out = [];
  let c = start;
  for (let i = 0; i < n; i += 1) {
    c = Math.max(1, c * (1 + (rnd() - 0.5) * 0.04));
    out.push(c);
  }
  return out;
};
const candles = (/** @type {any[]} */ closes) => closes.map((/** @type {number} */ c, /** @type {number} */ i) => {
  const o = i ? closes[i - 1] : c;
  return { o, h: Math.max(o, c) * (1 + rnd() * 0.01), l: Math.min(o, c) * (1 - rnd() * 0.01), c, v: 1000 + Math.floor(rnd() * 9000) };
});
const close = (/** @type {number | null} */ a, /** @type {number | null} */ b) => (a === null && b === null) || Math.abs(/** @type {NonNullable<typeof a>} */ (a) - /** @type {NonNullable<typeof b>} */ (b)) < 1e-9;

test("step-by-step RSI, EMA, ATR and VWAP equal the batch readings at every step; RSI's peek equals the batch with one more close", () => {
  for (let round = 0; round < 5; round += 1) {
    const xs = series(120 + round * 7);
    const cs = candles(xs);
    for (const n of [2, 9, 14, 21]) {
      const br = I.rsi(xs, n);
      const be = I.ema(xs, n);
      const ba = I.atr(cs, n);
      const r = new IncRsi(n);
      const e = new IncEma(n);
      const a = new IncAtr(n);
      for (let i = 0; i < xs.length; i += 1) {
        // what peek says before the close is pushed = the batch reading at that index
        if (i > 0) assert.ok(close(r.peek(xs[i]), br[i]), `rsi peek n=${n} i=${i}: ${r.peek(xs[i])} vs ${br[i]}`);
        assert.ok(close(r.push(xs[i]), br[i]), `rsi n=${n} i=${i}`);
        if (i > 0) assert.ok(close(e.peek(xs[i]), be[i]), `ema peek n=${n} i=${i}`);
        assert.ok(close(e.push(xs[i]), be[i]), `ema n=${n} i=${i}`);
        assert.ok(close(a.push(cs[i]), ba[i]), `atr n=${n} i=${i}: ${a.v} vs ${ba[i]}`);
      }
    }
    const bv = I.vwap(cs);
    const v = new IncVwap();
    cs.forEach((c, /** @type {string | number} */ i) => assert.ok(close(v.push(c), bv[/** @type {number} */ (i)]), `vwap i=${i}`));
  }
});

/**
 * @param {string[]} symbols
 * @param {any} closesBySymbol
 * @param {string} lastDate
 */
function fakeMarket(symbols, closesBySymbol, lastDate) {
  const ticker = harness(new EventEmitter());
  ticker.subs = [];
  ticker.subscribe = (/** @type {any} */ tokens, /** @type {any} */ opts) => ticker.subs.push({ tokens, opts });
  ticker.unsubscribe = () => {};
  const tok = new Map(symbols.map((s, /** @type {number} */ i) => [s, (i + 1) * 256 + 1]));
  return {
    ticker,
    mode: () => "kite",
    instruments: async () => [],
    indexList: { has: () => true, list: () => symbols },
    universe: { _load: () => ({ symbols: Object.fromEntries(symbols.map((/** @type {string | number} */ s) => [s, { c: closesBySymbol[s], d: lastDate }])) }) },
    _token: (/** @type {any} */ s) => tok.get(s),
    tok,
  };
}

test("warm tier: the universe is asked for in quote mode at the lowest priority; ticks become one numbered delta a second with the live RSI", async () => {
  let t = Date.parse("2026-12-07T10:00:00+05:30");
  const closes = { AAA: series(60, 200), BBB: series(60, 50) };
  const m = fakeMarket(["AAA", "BBB"], closes, "2026-12-04");
  const weekdays = (/** @type {any} */ d) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay());
  const w = new WarmTier({ market: /** @type {any} */ (m), flags: new Flags({ env: { FLAG_WARM_TIER: "1" } }), now: () => t, everyMs: 1e9, log: /** @type {any} */ ({ log() {}, warn() {} }), isTradingDay: weekdays });
  const st = await w.start();
  assert.equal(st.state, "on");
  assert.equal(st.stocks, 2);
  assert.deepEqual(m.ticker.subs[0].opts, { mode: "quote", priority: "universe" });
  /**
   * @type {any[]}
   */
  const got = [];
  w.watch((/** @type {any} */ d) => got.push(d));
  m.ticker.emit("tick", { token: m.tok.get("AAA"), last: 210, prevClose: 200, high: 212, low: 199, volume: 5000, avgPrice: 205, buyQty: 300, sellQty: 100 });
  m.ticker.emit("tick", { token: m.tok.get("AAA"), last: 211, prevClose: 200, avgPrice: 205.5 });
  m.ticker.emit("tick", { token: 999, last: 1 }); // not in the universe
  const d1 = must(w._flush());
  assert.equal(d1.seq, 1);
  assert.equal(d1.rows.length, 1, "two ticks of one stock in a second: one row");
  const row = d1.rows[0];
  assert.equal(row.last, 211);
  assert.equal(row.changePct, 5.5);
  assert.equal(row.vwap, 205.5);
  assert.equal(row.buyShare, 75);
  const want = I.rsi([...closes.AAA, 211], 14);
  assert.ok(Math.abs(surely(row.rsi) - Math.round(want[want.length - 1] * 100) / 100) < 1e-9, "the live RSI equals the batch one with today's price");
  assert.equal(w._flush(), null, "nothing changed: nothing sent");
  m.ticker.emit("tick", { token: m.tok.get("BBB"), last: 49, prevClose: 50 });
  w._flush();
  assert.deepEqual(got.map((d) => d.seq), [1, 2]);
  assert.deepEqual(must(w.since(1)).map((d) => d.seq), [2], "a page that saw 1 gets 2");
  assert.equal(w.since(50), null, "a number from the future: send a snapshot");
  t += 61000;
  const snap = w.snapshot();
  assert.ok(snap.rows.every((r) => r.stale), "no tick for a minute: stale, never shown as live");
  assert.equal(snap.model, "warm-v1");
  w.stop();
});

test("warm tier: today's stored bar is replaced by the live price; a series behind the last session gives no RSI; switched off it does nothing", async () => {
  const t = Date.parse("2026-12-07T10:00:00+05:30"); // a Monday: the last session was Friday 4 Dec
  const weekdays = (/** @type {any} */ d) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay());
  const quiet = { log() {}, warn() {} };
  const closes = { AAA: series(60, 200) };
  const m = fakeMarket(["AAA"], closes, "2026-12-07");
  const w = new WarmTier({ market: /** @type {any} */ (m), flags: new Flags({ env: { FLAG_WARM_TIER: "1" } }), now: () => t, everyMs: 1e9, log: /** @type {any} */ (quiet), isTradingDay: weekdays });
  await w.start();
  m.ticker.emit("tick", { token: m.tok.get("AAA"), last: 210, prevClose: 200 });
  const want = I.rsi([...closes.AAA.slice(0, -1), 210], 14);
  assert.equal(must(w._flush()).rows[0].rsi, Math.round(want[want.length - 1] * 100) / 100);
  w.stop();
  const behind = fakeMarket(["AAA"], closes, "2026-11-20");
  const w2 = new WarmTier({ market: /** @type {any} */ (behind), flags: new Flags({ env: { FLAG_WARM_TIER: "1" } }), now: () => t, everyMs: 1e9, log: /** @type {any} */ (quiet), isTradingDay: weekdays });
  await w2.start();
  behind.ticker.emit("tick", { token: behind.tok.get("AAA"), last: 210, prevClose: 200 });
  assert.equal(must(w2._flush()).rows[0].rsi, null, "two weeks behind: no RSI rather than a wrong one");
  w2.stop();
  const off = new WarmTier({ market: /** @type {any} */ (fakeMarket(["AAA"], closes, "2026-12-04")), flags: new Flags({ env: {} }), now: () => t, log: /** @type {any} */ (quiet) });
  assert.equal((await off.start()).state, "off");
});
