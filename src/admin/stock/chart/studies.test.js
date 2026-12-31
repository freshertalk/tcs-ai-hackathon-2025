import { aggregate, applyTick, atr, bollinger, ema, foldTick, heikinAshi, macd, patterns, pivots, rsi, sma, stochastic, supertrend, technicalSummary, toBar, toBars, vwap, IST_SEC } from "./studies";

const bar = (time, o, h, l, c, v = 100) => ({ time, open: o, high: h, low: l, close: c, volume: v });

test("Kite's candles become bars on the IST wall clock", () => {
  expect(toBar({ t: "2026-11-12", o: 1, h: 2, l: 0.5, c: 1.5, v: 9 }).time).toBe(Date.parse("2026-11-12T00:00:00Z") / 1000);
  // 09:15 IST is 03:45 UTC; on the chart's axis it must read 09:15
  const b = toBar({ t: "2026-11-12T09:15:00+0530", o: 1, h: 2, l: 0.5, c: 1.5, v: 9 });
  expect(new Date(b.time * 1000).toISOString()).toBe("2026-11-12T09:15:00.000Z");
  expect(toBars([{ t: "2026-11-13", o: 1, h: 1, l: 1, c: 1 }, { t: "2026-11-12", o: 1, h: 1, l: 1, c: 1 }]).map((x) => x.time)[0]).toBeLessThan(Date.parse("2026-11-13T00:00:00Z") / 1000);
});

test("daily bars roll up into weeks (from Monday) and months", () => {
  const day = (d) => Date.parse(`2026-11-${d}T00:00:00Z`) / 1000;
  const days = [bar(day("09"), 10, 12, 9, 11), bar(day("13"), 11, 15, 10, 14, 50), bar(day("16"), 14, 14, 8, 9)];
  const w = aggregate(days, "week");
  expect(w).toHaveLength(2);
  expect(w[0]).toMatchObject({ open: 10, high: 15, low: 9, close: 14, volume: 150 });
  expect(aggregate(days, "month")).toHaveLength(1);
});

test("moving averages, Bollinger, RSI and MACD agree with hand-worked values", () => {
  const v = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  expect(sma(v, 3)[2]).toBe(2);
  expect(sma(v, 3)[9]).toBe(9);
  expect(ema(v, 3)[2]).toBe(2);
  expect(ema(v, 3)[3]).toBeCloseTo(3, 10);
  const bb = bollinger([2, 4, 4, 4, 5, 5, 7, 9], 8, 2);
  expect(bb.mid[7]).toBe(5);
  expect(bb.up[7]).toBe(9); // standard deviation 2
  const up = Array.from({ length: 30 }, (_, i) => 100 + i);
  expect(rsi(up, 14)[29]).toBe(100);
  const longer = Array.from({ length: 40 }, (_, i) => 100 + i);
  expect(macd(longer).hist[33]).not.toBeNull(); // 26 bars for the slow average, then 9 for the signal
  expect(macd(longer).hist[32]).toBeNull();
});

test("ATR, stochastic, supertrend and VWAP behave on a simple series", () => {
  const bars = Array.from({ length: 40 }, (_, i) => bar(i * 300, 100 + i, 101 + i, 99 + i, 100.5 + i, 10));
  expect(atr(bars, 14)[39]).toBeCloseTo(2, 1);
  expect(stochastic(bars).k[39]).toBeGreaterThan(80);
  expect(supertrend(bars).dir[39]).toBe(1);
  const vw = vwap([bar(0, 10, 12, 8, 10, 1), bar(300, 10, 12, 8, 13, 3)]);
  expect(vw[1]).toBeCloseTo((10 * 1 + 11 * 3) / 4, 6);
});

test("Heikin-Ashi, pivots and candlestick patterns", () => {
  const ha = heikinAshi([bar(0, 10, 12, 9, 11), bar(1, 11, 13, 10, 12)]);
  expect(ha[1].close).toBe(11.5);
  expect(pivots(bar(0, 10, 12, 8, 10))).toMatchObject({ p: 10, r1: 12, s1: 8 });
  const engulf = patterns([bar(0, 10, 10.5, 9, 9.5), bar(1, 10, 10.2, 9, 9.2), bar(2, 9.1, 10.6, 9, 10.5)]);
  expect(engulf[0]).toMatchObject({ text: "Bullish engulfing", kind: "bull" });
});

test("the technical summary tallies moving averages and oscillators", () => {
  const up = Array.from({ length: 220 }, (_, i) => bar(i, 100 + i, 101 + i, 99 + i, 100.6 + i));
  const s = technicalSummary(up);
  expect(s.mas.label).toBe("Strong buy");
  expect(s.mas.buy).toBe(12);
  expect(["Buy", "Strong buy", "Neutral"]).toContain(s.overall.label);
  expect(technicalSummary(up.slice(0, 10))).toBeNull();
});

test("a live tick updates the last bar or opens the next one", () => {
  const t0 = Date.parse("2026-11-12T03:45:00Z"); // 09:15 IST
  const first = Math.floor(t0 / 1000) + IST_SEC;
  const bars = [bar(first, 100, 101, 99, 100)];
  const same = applyTick(bars, { price: 102, tickMs: t0 + 120000 }, 300);
  expect(same).toHaveLength(1);
  expect(same[0]).toMatchObject({ close: 102, high: 102 });
  const next = applyTick(bars, { price: 98, tickMs: t0 + 310000 }, 300);
  expect(next).toHaveLength(2);
  expect(next[1]).toMatchObject({ time: first + 300, open: 98 });
  const daily = applyTick([bar(0, 10, 11, 9, 10)], { price: 8 }, 86400);
  expect(daily[0]).toMatchObject({ low: 8, close: 8 });
});

test("a chart's pivots come from the last session before today, whatever the last bar is", () => {
  const { pivotSource, toBars } = require("./studies");
  const daily = toBars([
    { t: "2026-12-23", o: 1, h: 110, l: 100, c: 105, v: 1 },
    { t: "2026-12-24", o: 1, h: 120, l: 108, c: 118, v: 1 },
    { t: "2026-12-28", o: 1, h: 119, l: 117, c: 118.5, v: 1 },
  ]);
  // Monday 28 Dec in the session: the forming bar is today's — Thursday the 24th is the source
  expect(pivotSource(daily, false, "2026-12-28")).toEqual({ high: 120, low: 108, close: 118, date: "2026-12-24" });
  // Sunday 27 Dec, the last bar is Thursday's: it IS the last session (the old rule took Wednesday's)
  expect(pivotSource(daily.slice(0, 2), false, "2026-12-27")).toEqual({ high: 120, low: 108, close: 118, date: "2026-12-24" });
  const five = toBars([
    { t: "2026-12-24T09:15:00+0530", o: 1, h: 109, l: 108, c: 108.5, v: 1 },
    { t: "2026-12-24T15:25:00+0530", o: 1, h: 120, l: 117, c: 118, v: 1 },
    { t: "2026-12-28T09:15:00+0530", o: 1, h: 119, l: 117, c: 118.5, v: 1 },
  ]);
  expect(pivotSource(five, true, "2026-12-28")).toEqual({ date: "2026-12-24", high: 120, low: 108, close: 118 });
  expect(pivotSource(five.slice(0, 2), true, "2026-12-27")).toEqual({ date: "2026-12-24", high: 120, low: 108, close: 118 });
  expect(pivotSource([], false, "2026-12-28")).toBeNull();
  expect(pivotSource(daily.slice(0, 1), false, "2026-12-23")).toBeNull();
});

test("a daily chart left open over night: the next session's tick starts its own candle and leaves yesterday's alone", () => {
  const day = Date.UTC(2026, 11, 24) / 1000;
  const bars = [{ time: day, open: 100, high: 104, low: 99, close: 103, volume: 5 }];
  const next = applyTick(bars, { price: 96, tickMs: Date.parse("2026-12-28T09:15:02+05:30") }, 86400);
  expect(next).toHaveLength(2);
  expect(next[0]).toEqual(bars[0]);
  expect(next[1]).toMatchObject({ time: Date.UTC(2026, 11, 28) / 1000, open: 96, close: 96 });
  expect(applyTick(bars, { price: 96, tickMs: Date.parse("2026-12-24T15:29:00+05:30") }, 86400)).toHaveLength(1);
});

test("every candle is counted from 9:15, and the ticks between two history reads build real candles", () => {
  const ms = (t) => Date.parse(`2026-12-30T${t}+05:30`);
  const at = (t) => ms(t) / 1000 + IST_SEC;
  const last = [bar(at("09:45:00"), 100, 101, 99, 100)];
  expect(applyTick(last, { price: 102, tickMs: ms("10:05:00") }, 1800)).toHaveLength(1); // the 30-minute candle of 9:45 runs to 10:15
  expect(applyTick(last, { price: 102, tickMs: ms("10:15:01") }, 1800)[1].time).toBe(at("10:15:00"));
  expect(applyTick([bar(at("09:15:00"), 1, 1, 1, 1)], { price: 2, tickMs: ms("10:16:00") }, 3600)[1].time).toBe(at("10:15:00"));
  expect(applyTick([bar(at("09:15:00"), 1, 1, 1, 1)], { price: 2, tickMs: ms("09:26:00") }, 600)[1].time).toBe(at("09:25:00"));

  const base = [bar(at("10:00:00"), 100, 101, 99, 100)];
  let kept = null;
  for (const [t, price] of [["10:04:30", 103], ["10:05:01", 104], ["10:05:20", 108], ["10:05:40", 102], ["10:05:50", 105]]) kept = foldTick(kept, base, { price, tickMs: ms(t) }, 300);
  expect(kept.bars).toHaveLength(2);
  expect(kept.bars[0]).toMatchObject({ high: 103, close: 103 });
  expect(kept.bars[1]).toMatchObject({ open: 104, high: 108, low: 102, close: 105 });
  const read = [...base, bar(at("10:05:00"), 104, 108, 101.5, 105)]; // the next read of the history starts afresh
  expect(foldTick(kept, read, { price: 106, tickMs: ms("10:05:58") }, 300).bars[1]).toMatchObject({ open: 104, low: 101.5, close: 106 });
});
