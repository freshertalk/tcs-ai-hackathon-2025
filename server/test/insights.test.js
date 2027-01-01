"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { insights } = require("../analysis/insights");
const { retroDays } = require("../analysis/retro-days");

const t = (/** @type {number} */ booked, extra = {}) => ({ booked, symbol: "SBIN", side: "long", entryClock: "09:20", holdMin: 10, outcome: "kept-most", ...extra });
const day = (/** @type {string} */ date, /** @type {any[]} */ trades) => ({ date, weekday: "Monday", trades: trades.length, booked: trades.reduce((/** @type {any} */ a, /** @type {{ booked: any; }} */ x) => a + x.booked, 0), left: 0, tradesList: trades });

test("win rate, profit factor, streaks and drawdown from the trader's own days", () => {
  const out = insights(/** @type {any} */ ([day("2026-12-02", [t(-900, { side: "short", entryClock: "13:40", holdMin: 200, symbol: "INFY" }), t(-300, { side: "short", entryClock: "13:45", holdMin: 90, symbol: "INFY" })]), day("2026-12-01", [t(500), t(700), t(300)]), day("2026-12-03", [t(-600, { side: "short", entryClock: "14:00", holdMin: 120, symbol: "INFY", outcome: "winner-to-loser" })])]));
  const k = out.kpis;
  assert.deepEqual([k.days, k.trades, k.net, k.winRate, k.dayWinRate, k.profitFactor, k.bestStreak, k.worstStreak, k.drawdown], [3, 6, -300, 50, 33, 0.83, 1, 2, 1800]);
  assert.deepEqual(out.equity.map((e) => e.total), [1500, 300, -300]);
  assert.deepEqual([out.keep, out.avoid], [[], []], "three trades say nothing yet"); // 28 Dec 2026
  assert.ok(out.notes.some((n) => /profit to loss/.test(n)));
  assert.ok(out.notes.some((n) => /hold losers longer/.test(n)));
});

test("28 Dec 2026: advice comes only from enough trades and days, clear of luck; a warning sooner than praise", () => {
  const dated = (/** @type {number} */ n, /** @type {(...args: any[]) => any} */ make) => Array.from({ length: n }, (_, i) => day(`2026-11-${String(i + 1).padStart(2, "0")}`, make(i)));
  const late = { side: "short", entryClock: "14:00", holdMin: 90, symbol: "INFY" };
  const out = insights(/** @type {any} */ (dated(12, (/** @type {number} */ i) => [t(500 + (i % 3) * 100), t(i % 4 ? 400 : -200), ...(i < 6 ? [t(-400 - i * 20, late), t(-300, late)] : [])])));
  const morning = out.keep.find((x) => x.what === "Entries 9:15–9:45");
  assert.ok(morning && morning.trades === 24 && morning.days === 12);
  assert.ok(out.avoid.some((x) => x.what === "Short trades" && x.trades === 12 && x.days === 6));
  const lucky = insights(/** @type {any} */ ([...dated(11, () => [t(-50), t(60)]), day("2026-11-20", [t(9000)])]));
  assert.equal(lucky.keep.some((x) => x.what === "Long trades"), false, "one lucky day is not a habit to continue");
});

test("no trades: figures are empty, nothing is invented", () => {
  const out = insights([]);
  assert.deepEqual([out.kpis.trades, out.kpis.winRate, out.kpis.profitFactor, out.keep.length, out.avoid.length], [0, null, null, 0, 0]);
});

test("the page's filter narrows the days but not the range", () => {
  const days = [{ date: "2026-12-01", net: 100, trades: 1 }, { date: "2026-12-02", net: -50, trades: 1 }];
  const r = retroDays({ rows: [], days: /** @type {any} */ (days), events: {}, from: "2026-12-01", to: "2026-12-31", dates: new Set(["2026-12-02"]) });
  assert.deepEqual(r.days.map((d) => d.date), ["2026-12-02"]);
});
