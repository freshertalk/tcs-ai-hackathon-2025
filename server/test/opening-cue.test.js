"use strict";
// The overnight cue behind every opening forecast (28 Dec 2026): GIFT Nifty read against its own price at the NSE close, the days
// around a monthly expiry, a cue that overshoots, and the US move for the stocks that follow it. Made-up prices; no network.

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
const fc = require("../market/openfc");
const { MarketService } = require("../market/service");

const ms = (/** @type {string} */ s) => Date.parse(`${s}+05:30`);
const near = (/** @type {number | null} */ a, /** @type {number} */ b, /** @type {number} */ e) => assert.ok(Math.abs(/** @type {NonNullable<typeof a>} */ (a) - b) <= e, `${a} is not ${b}`);

/** Only what _giftGap and anchorGift touch. */
function desk(/** @type {any} */ { now, quotes, futs, anchor = null }) {
  /** @type {Record<string, any>} */
  const kept = { "market/gift-anchor.json": anchor };
  const s = Object.create(MarketService.prototype);
  s.now = () => ms(now);
  s.mode = () => "kite";
  s.store = { docs: { read: (/** @type {string | number} */ n, /** @type {any} */ d) => kept[n] || d, write: (/** @type {string | number} */ n, /** @type {any} */ v) => { kept[n] = v; } } };
  s._call = async (/** @type {any} */ fn) => fn({ quotes: async (/** @type {any} */ keys) => Object.fromEntries(keys.filter((/** @type {string | number} */ k) => quotes[k]).map((/** @type {string | number} */ k) => [k, { last: quotes[k] }])) });
  s.derivatives = async () => futs.map((/** @type {any} */ [sym, e]) => ({ n: "NIFTY", y: "FUT", s: sym, e }));
  return { s, kept };
}
const gift = (/** @type {number} */ last) => ({ available: true, last });
const FUTS = [["DECFUT", "2026-12-29"], ["JANFUT", "2027-01-25"]];

test("with GIFT and the Nifty noted together before the close, only what GIFT did afterwards counts", async () => {
  // GIFT carries a 0.5% premium (the January contract) and has not moved since: the open is flat, not +0.5%
  const anchor = { date: "2026-12-24", at: new Date(ms("2026-12-24T15:29:00")).toISOString(), gift: 25126, nifty: 25001 };
  const q = { "NFO:DECFUT": 25005, "NFO:JANFUT": 25125 };
  const { s } = desk({ now: "2026-12-28T08:00:00", quotes: q, futs: FUTS, anchor: anchor });
  const flat = await s._giftGap(gift(25126), { close: 25001, closeDate: "2026-12-24" });
  assert.equal(flat.pct, 0);
  assert.equal(flat.how, "anchor");
  assert.match(flat.vs, /25,126 with the Nifty at 25,001/);
  near((await s._giftGap(gift(25126 * 1.004), { close: 25001, closeDate: "2026-12-24" })).pct, 0.4, 0.011);
  // the official close differs from the price at 3:29: the gap is told from the close
  near((await s._giftGap(gift(25126), { close: 24951, closeDate: "2026-12-24" })).pct, 0.2, 0.011);
  // an anchor from another day is not used
  assert.notEqual((await s._giftGap(gift(25126), { close: 25001, closeDate: "2026-12-23" })).how, "anchor");
});

test("days before a monthly expiry, without the anchor, a premium is not read as a gap up", async () => {
  const { s } = desk({ now: "2026-12-28T04:00:00", quotes: { "NFO:DECFUT": 25276, "NFO:JANFUT": 25390 }, futs: FUTS });
  const g = await s._giftGap(gift(25397.5));
  assert.equal(g.how, "expiry");
  assert.ok(g.pct > 0.02 && g.pct < 0.25, `${g.pct}: between +0.03% (January) and +0.48% (December)`);
  // far from expiry the near future is the one, as before
  const mid = desk({ now: "2026-12-10T08:00:00", quotes: { "NFO:DECFUT": 25276, "NFO:JANFUT": 25390 }, futs: FUTS });
  const m = await mid.s._giftGap(gift(25397.5));
  assert.equal(m.pct, 0.48);
  assert.equal(m.how, "future");
});

test("the night a contract expires GIFT may roll to the next one: the new near future then tells", async () => {
  const anchor = { date: "2026-12-29", at: new Date(ms("2026-12-29T15:29:00")).toISOString(), gift: 25000, nifty: 25000 };
  const { s } = desk({ now: "2026-12-30T08:00:00", quotes: { "NFO:JANFUT": 25115 }, futs: FUTS, anchor: anchor });
  assert.equal((await s._giftGap(gift(25140), { close: 25000, closeDate: "2026-12-29" })).pct, 0.1);
});

test("the pair is noted only in the session's last ten minutes, and never when a price is odd", async () => {
  const quotes = { "NSEIX:GIFT NIFTY": 25126, "NSE:NIFTY 50": 25001 };
  const early = desk({ now: "2026-12-24T15:10:00", quotes, futs: FUTS });
  assert.equal(await early.s.anchorGift(), false);
  const { s, kept } = desk({ now: "2026-12-24T15:25:00", quotes, futs: FUTS });
  assert.equal(await s.anchorGift(), true);
  assert.deepEqual([must(kept["market/gift-anchor.json"]).gift, must(kept["market/gift-anchor.json"]).nifty, must(kept["market/gift-anchor.json"]).date], [25126, 25001, "2026-12-24"]);
  assert.equal(await desk({ now: "2026-12-24T15:25:00", quotes: { ...quotes, "NSEIX:GIFT NIFTY": 27000 }, futs: FUTS }).s.anchorGift(), false);
});

test("a cue that keeps overshooting is trusted for less, and a thin record changes nothing", () => {
  const rec = (/** @type {number} */ i, /** @type {number} */ cue, /** @type {number} */ actual) => ({ symbol: "NIFTY 50", isIndex: true, date: `2026-10-${String(i + 1).padStart(2, "0")}`, gapPct: cue, cue: { gapPct: cue }, actual: { gapPct: actual } });
  const cues = Array.from({ length: 28 }, (_, i) => ((i % 7) - 3) * 0.2);
  const L = fc.learnFrom(cues.map((c, i) => rec(i, c, c * 0.6)));
  near(L.cueSlope, 0.74, 0.02); // 28 records and 15 of doubt
  near(fc.cueFix(L, 0.5), 0.37, 0.02);
  assert.equal(fc.learnFrom(cues.slice(0, 6).map((c, i) => rec(i, c, c * 0.6))).cueSlope, 1);
  assert.equal(fc.cueFix(fc.emptyLearning(), 0.5), 0.5);
  assert.equal(fc.cueFix(/** @type {any} */ (null), null), null);
});

test("the US move joins only for a stock it makes more accurate, is counted across Indian holidays, and never looks ahead", () => {
  const us = [["2026-12-22", 100], ["2026-12-23", 101], ["2026-12-24", 102], ["2026-12-28", 105]].map(([d, c]) => ({ d, c }));
  assert.equal(fc.usBefore(/** @type {any} */ (us), "2026-12-23"), 100);
  const long = [...Array.from({ length: 60 }, (_, i) => ({ d: `2025-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`, c: 100 })), ...us];
  near(fc.usMove(/** @type {any} */ (long), "2026-12-24", "2026-12-28"), (102 / 101 - 1) * 100, 1e-9); // the 24th's own evening; not the 28th's
  let a = 11;
  const g = () => {
    let x = 0;
    for (let i = 0; i < 6; i += 1) {
      a = (Math.imul(a, 1103515245) + 12345) >>> 0;
      x += a / 4294967296;
    }
    return (x - 3) * 1.4;
  };
  const row = (/** @type {number} */ follow) => {
    const nGap = g() * 0.4;
    const usRet = g();
    return { nGap, usRet, prevRet: g(), closeLoc: g() / 3, prevGap: g() * 0.4, nPrevRet: g(), gap: nGap + follow * usRet + g() * 0.15 };
  };
  const it = must(fc.bestPattern(Array.from({ length: 300 }, () => row(0.3))));
  assert.ok(it.us && it.us.withPct < it.us.withoutPct * 0.7, "a stock that follows the Nasdaq uses it");
  let used = 0;
  for (let k = 0; k < 10; k += 1) if (must(fc.bestPattern(Array.from({ length: 300 }, () => row(0)))).us) used += 1;
  assert.ok(used <= 2, `${used} of 10 stocks that do not follow it used it`);
});
