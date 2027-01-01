"use strict";
// 11 Dec 2026, the owner: "this score and trend is different from desk and other places". The Watchlist read 420 days of
// history while the Desk reads its saved ~10 years, so the 200-day averages — and the score and its word — differed.
// Every page now scores the same bars. Made-up figures only.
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
const { WatchBoard } = require("../watchboard");
const { summarize, withToday } = require("../market/analyze");

// a made-up random walk; with seed 77 the Desk's ten-year read says -6 (Neutral) and a 290-day read says -53 (Strongly bearish)
/**
 * @param {number} n
 * @param {string} endDate
 */
function history(n, endDate, seed0 = 77) {
  const end = Date.parse(`${endDate}T00:00:00Z`);
  const out = [];
  let p = 100;
  let seed = seed0;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  for (let i = 0; i < n; i += 1) {
    p *= 1 + rnd() * 0.04;
    out.push({ t: new Date(end - (n - 1 - i) * 86400000).toISOString().slice(0, 10), o: p * 0.998, h: p * 1.01, l: p * 0.99, c: p, v: 100000 + Math.round(rnd() * 20000) });
  }
  return out;
}

test("today's bar: moved to the live price when it is there, added when the session began after the history was read", () => {
  const c = [{ t: "2026-12-10", o: 10, h: 11, l: 9, c: 10, v: 5 }, { t: "2026-12-11", o: 10, h: 10.5, l: 9.8, c: 10.2, v: 7 }];
  const moved = withToday(c, /** @type {any} */ ({ last: 10.4, high: 10.6, low: 9.7, volume: 9 }), "2026-12-11");
  assert.deepEqual(moved[1], { t: "2026-12-11", o: 10, h: 10.6, l: 9.7, c: 10.4, v: 9 });
  const before = c.slice(0, 1);
  const added = withToday(before, /** @type {any} */ ({ last: 10.3, open: 10.1, high: 10.5, low: 10, volume: 4, time: "2026-12-11 10:15:00" }), "2026-12-11");
  assert.deepEqual(added[1], { t: "2026-12-11", o: 10.1, h: 10.5, l: 10, c: 10.3, v: 4 });
  // yesterday's quote (pre-open) adds nothing; no quote changes nothing
  assert.equal(withToday(before, /** @type {any} */ ({ last: 10.3, time: "2026-12-10 15:29:59" }), "2026-12-11"), before);
  assert.equal(withToday(c, null, "2026-12-11"), c);
});

test("the Watchlist's score and word are the Desk's: the same ten-year history with today's bar at the live price", async () => {
  const today = "2026-12-11";
  const long = history(2500, today);
  const quote = { last: long[long.length - 1].c * 0.99, prevClose: long[long.length - 2].c, open: long[long.length - 1].o, high: long[long.length - 1].h, low: long[long.length - 1].l * 0.99, volume: 150000, time: `${today} 13:35:16` };
  let liteAsked = 0;
  const market = {
    mode: () => "kite",
    watchlist: () => ["HINDCOPPER"],
    instruments: async () => [{ s: "HINDCOPPER", n: "Hindustan Copper" }],
    quotes: async () => ({ quotes: { HINDCOPPER: quote } }),
    index: async () => null,
    daily: async () => ({ candles: long, source: "kite" }),
    historyLite: async () => {
      liteAsked += 1;
      return long.slice(-290);
    },
    derivatives: async () => [],
    _call: async (/** @type {any} */ fn) => fn({ quotes: async () => ({}) }),
  };
  const wb = new WatchBoard({ market: /** @type {any} */ (market), now: () => Date.parse(`${today}T08:05:00Z`) });
  const v = await wb.view({ show: ["HINDCOPPER"] });
  const row = v.rows.find((r) => r.symbol === "HINDCOPPER");
  assert.ok(row && row.daily, "the stock was read");

  const desk = summarize(/** @type {any} */ (withToday(long, quote, today)), { index: null });
  assert.equal(row.daily.score, desk.score, "the same score as the Desk");
  assert.equal(row.daily.label, desk.label, "the same word as the Desk");
  assert.equal(liteAsked, 0, "the short read is only a fallback");

  // and the short read really would have differed here — the reason for the fix
  const short = summarize(/** @type {any} */ (withToday(long.slice(-290), quote, today)), { index: null });
  assert.notEqual(short.score, desk.score);
});

test("when the saved history cannot be had, the short read is still used", async () => {
  const today = "2026-12-11";
  const long = history(400, today);
  const market = {
    mode: () => "kite",
    watchlist: () => ["ALPHA"],
    instruments: async () => [{ s: "ALPHA", n: "Alpha" }],
    quotes: async () => ({ quotes: { ALPHA: { last: long[long.length - 1].c } } }),
    index: async () => null,
    daily: async () => {
      throw new Error("not saved");
    },
    historyLite: async () => long,
    derivatives: async () => [],
    _call: async (/** @type {any} */ fn) => fn({ quotes: async () => ({}) }),
  };
  const wb = new WatchBoard({ market: /** @type {any} */ (market), now: () => Date.parse(`${today}T08:05:00Z`) });
  const v = await wb.view({ show: ["ALPHA"] });
  assert.ok(must(must(v.rows.find((r) => r.symbol === "ALPHA")).daily).score !== undefined);
});

test("the Watchlist row carries the Desk's live call (its verdict) for a stock that traded today; not before the open", async () => {
  const today = "2026-12-11";
  const long = history(400, today);
  let asked = 0;
  const quote = { last: 395.1, time: `${today} 13:54:01` };
  const market = {
    mode: () => "kite",
    watchlist: () => ["HINDCOPPER"],
    instruments: async () => [{ s: "HINDCOPPER", n: "Hindustan Copper" }],
    quotes: async () => ({ quotes: { HINDCOPPER: quote } }),
    index: async () => null,
    daily: async () => ({ candles: long, source: "kite" }),
    verdict: async () => {
      asked += 1;
      return { available: true, day: { available: true, state: "long", side: "long", headline: "Long — in play", score: 78, threshold: 35 } };
    },
    derivatives: async () => [],
    _call: async (/** @type {any} */ fn) => fn({ quotes: async () => ({}) }),
  };
  let t = Date.parse(`${today}T08:24:00Z`);
  const wb = new WatchBoard({ market: /** @type {any} */ (market), now: () => t });
  const v = await wb.view({ show: ["HINDCOPPER"] });
  const live = must(must(v.rows.find((r) => r.symbol === "HINDCOPPER")).live);
  assert.deepEqual([live.state, live.headline, live.score, live.threshold], ["long", "Long — in play", 78, 35]);
  // kept for a minute: the next reads ask nothing new
  t += 20000;
  await wb.view({ show: ["HINDCOPPER"] });
  assert.equal(asked, 1);
  t += 60000;
  await wb.view({ show: ["HINDCOPPER"] });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(asked, 2, "refreshed after a minute");

  // before the open (the last trade is yesterday's) nothing is asked and no call is shown
  quote.time = "2026-12-10 15:29:59";
  const wb2 = new WatchBoard({ market: /** @type {any} */ (market), now: () => Date.parse(`${today}T03:00:00Z`) });
  const v2 = await wb2.view({ show: ["HINDCOPPER"] });
  assert.equal(must(v2.rows.find((r) => r.symbol === "HINDCOPPER")).live, null);
  assert.equal(asked, 2);
});

test("a live price that disagrees with the saved history is not scored as today's bar (a split or bonus not yet in the history)", () => {
  const c = [{ t: "2026-12-09", o: 100, h: 101, l: 99, c: 100, v: 5 }, { t: "2026-12-10", o: 100, h: 102, l: 99, c: 101, v: 6 }];
  // a 1:1 bonus: the exchange trades at half the saved prices — the saved bars are left alone, so the verdict's refusal stands
  assert.equal(withToday(c, { last: 50.4, prevClose: 50.5, open: 50.5, high: 51, low: 50, volume: 9, time: "2026-12-11 10:15:00" }, "2026-12-11"), c);
  // a 5:4 bonus (prices × 0.8) is inside the 30% line, but the exchange's previous close matches neither of the last two closes
  assert.equal(withToday(c, { last: 81, prevClose: 80.8, open: 80.8, high: 81.5, low: 80.5, volume: 9, time: "2026-12-11 10:15:00" }, "2026-12-11"), c);
  // an ordinary day: the previous close is the history's last close, and today's bar is added at the live price
  const ok = withToday(c, { last: 103, prevClose: 101, open: 101.5, high: 103.5, low: 101, volume: 9, time: "2026-12-11 10:15:00" }, "2026-12-11");
  assert.deepEqual(ok[2], { t: "2026-12-11", o: 101.5, h: 103.5, l: 101, c: 103, v: 9 });
  // the saved history already has today's bar: the previous close is the bar before it
  const withBar = [...c, { t: "2026-12-11", o: 101.5, h: 102, l: 101, c: 101.8, v: 3 }];
  assert.equal(withToday(withBar, { last: 103, prevClose: 101, high: 103.5, low: 101, volume: 9 }, "2026-12-11")[2].c, 103);
  assert.equal(withToday(withBar, { last: 103, prevClose: 90, high: 103.5, low: 101, volume: 9 }, "2026-12-11"), withBar);
});
