"use strict";
// What Zerodha sends is kept and read the standard way (27 Dec 2026, after the audit of how the Kite API is used):
// open interest in the live stream, the opening range by the clock, ONE VWAP, and a day's usual range from completed
// sessions only. No network: bars and packets are made here.
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseTicks, encodeTicks } = require("../market/ticker");
const { tickQuote } = require("../market/service");
const { openingRange, liveCall } = require("../market/intraday");
const { analyze } = require("../market/analyze");
const { buildVerdict } = require("../market/verdict");
const { surely } = require("./helpers/surely");

const bar = (/** @type {string} */ hhmm, /** @type {number} */ o, /** @type {number} */ h, /** @type {number} */ l, /** @type {number} */ c, v = 1000) => ({ t: `2026-11-12T${hhmm}:00+0530`, o, h, l, c, v });

test("the live stream keeps a contract's open interest and its day's high and low; a share carries none", () => {
  const FUT = 0x00d00102; // an NFO token (segment 2)
  const EQ = 0x000c0001; // an NSE token (segment 1)
  const [f, e] = parseTicks(encodeTicks([
    { token: FUT, last: 24510.5, lastQty: 75, avgPrice: 24480, volume: 900000, buyQty: 1, sellQty: 2, open: 24400, high: 24550, low: 24390, prevClose: 24420, oi: 12345675, oiHigh: 12500000, oiLow: 12000000, lastTradeTime: 1700000000000, exchangeTime: 1700000001000 },
    { token: EQ, last: 812.4, lastQty: 12, avgPrice: 810.1, volume: 5000, buyQty: 10, sellQty: 20, open: 805, high: 815, low: 803, prevClose: 800 },
  ]));
  assert.deepEqual([f.oi, f.oiHigh, f.oiLow], [12345675, 12500000, 12000000]);
  assert.equal(f.exchangeTime, 1700000001000, "the fields after it are still read where they are");
  assert.equal("oi" in e, false);
  const q = tickQuote(f);
  assert.deepEqual([q.oi, q.oiHigh, q.oiLow, q.lastQty], [12345675, 12500000, 12000000, 75]);
  assert.equal("oi" in tickQuote(e), false, "a share's quote keeps whatever the poll said, nothing is wiped with a zero");
});

test("the opening range is 9:15 to 9:30 by the clock, and a level only once that quarter-hour is over", () => {
  const first = [bar("09:15", 100, 101, 99.5, 100.5), bar("09:20", 100.5, 102, 100, 101.5), bar("09:25", 101.5, 101.8, 100.8, 101)];
  assert.deepEqual(openingRange(first), { high: 102, low: 99.5, set: false, bars: 3, standIn: false });
  assert.equal(openingRange([...first, bar("09:30", 101, 103, 100.9, 102.8)]).set, true);
  assert.deepEqual(openingRange([...first, bar("09:30", 101, 103, 100.9, 102.8)]).high, 102, "a bar from 9:30 on is never part of it");
  // a stock whose first trade came at 9:22: two bars make its range, not the first three by position
  const late = [bar("09:20", 50, 50.4, 49.8, 50.2), bar("09:25", 50.2, 50.6, 50.1, 50.5), bar("09:30", 50.5, 52, 50.4, 51.9), bar("09:35", 51.9, 53, 51.8, 52.8)];
  assert.deepEqual(openingRange(late), { high: 50.6, low: 49.8, set: true, bars: 2, standIn: false });
  // nothing before 9:30: its first bars stand in, and the answer says so
  const none = [bar("09:40", 70, 71, 69, 70.5), bar("09:45", 70.5, 72, 70, 71.5)];
  assert.equal(openingRange(none).standIn, true);
  assert.deepEqual(openingRange([]), { high: null, low: null, set: false, bars: 0, standIn: false });
});

// 300 quiet daily sessions, then today's forming bar with a small early range
const DAY0 = Date.UTC(2025, 0, 1);
const daily = Array.from({ length: 300 }, (_, i) => {
  const c = 100 + Math.sin(i / 9) * 4 + i * 0.02;
  return { t: new Date(DAY0 + i * 86400000).toISOString().slice(0, 10), o: c - 0.5, h: c + 1.5, l: c - 1.5, c, v: 500000 };
});

test("a day's usual range (ATR) comes from completed sessions while today's bar is forming", () => {
  const done = surely(surely(analyze(daily, { chartBars: 1 }).levels).atr).value;
  const today = { t: "2025-10-28", o: 106, h: 106.2, l: 105.9, c: 106.1, v: 20000 }; // 9:20 AM: thirty paise of range so far
  const forming = surely(analyze([...daily, today], { chartBars: 1, inProgress: true }).levels).atr;
  assert.equal(surely(forming).value, done, "the forming bar's small range does not pull it down");
  assert.equal(surely(forming).basedOn, daily[daily.length - 1].t);
  const last = daily[daily.length - 1].c;
  assert.ok(Math.abs(surely(forming).nextDayLow - (last - done)) < 0.02 && Math.abs(surely(forming).nextDayHigh - (last + done)) < 0.02, "the expected range stands around the last full close");
});

test("ONE VWAP: the exchange's own average price on the ladder and in the live call; the range rows wait for 9:30", () => {
  const a = analyze([...daily, { t: "2026-11-12", o: 106, h: 107, l: 105.5, c: 106.6, v: 90000 }], { chartBars: 1, inProgress: true });
  const candles = [...daily, { t: "2026-11-12", o: 106, h: 107, l: 105.5, c: 106.6, v: 90000 }];
  const bars = [bar("09:15", 106, 106.5, 105.5, 106.2, 5000), bar("09:20", 106.2, 106.8, 106, 106.6, 4000), bar("09:25", 106.6, 107, 106.4, 106.9, 3000), bar("09:30", 106.9, 107, 106.5, 106.6, 2000)];
  const quote = { last: 106.6, prevClose: daily[daily.length - 1].c, open: 106, high: 107, low: 105.5, avgPrice: 106.44, volume: 14000, upperCircuit: 117, lowerCircuit: 96 };
  const nowMs = Date.parse("2026-11-12T09:36:00+05:30");
  const v = buildVerdict(/** @type {any} */ ({ analysis: a, candles, quote, intradayBars: bars, inProgress: true, nowMs }));
  assert.equal(v.available, true);
  const row = (/** @type {string} */ label) => surely(v.ladder).find((r) => r.label === label);
  assert.equal(surely(row("VWAP")).price, 106.44);
  assert.equal(surely(surely(v.day).movement).vwap, 106.44, "the live call shows the same figure");
  assert.equal(surely(row("Opening range high")).price, 107);
  assert.equal(surely(row("Opening range low")).price, 105.5);
  // 9:27: the quarter-hour is not over — the ladder has no opening-range rows and the live call says the range is forming
  const early = buildVerdict(/** @type {any} */ ({ analysis: a, candles, quote, intradayBars: [...bars.slice(0, 3), bar("09:10", 106, 106, 106, 106, 0)].sort((x, y) => (x.t < y.t ? -1 : 1)), inProgress: true, nowMs: Date.parse("2026-11-12T09:27:00+05:30") }));
  assert.equal(surely(early.ladder).some((r) => /Opening range/.test(r.label)), false);
  assert.equal(surely(surely(early.day).movement).orSet, false);
  // without the exchange's figure the 5-minute bars stand in
  const noAvg = buildVerdict(/** @type {any} */ ({ analysis: a, candles, quote: { ...quote, avgPrice: undefined }, intradayBars: bars, inProgress: true, nowMs }));
  assert.ok(Math.abs(surely(surely(noAvg.ladder).find((r) => r.label === "VWAP")).price - 106.3) < 0.3);
  void liveCall;
});
