// The Desk's intraday data: the arithmetic on 5-minute bars, and what the panel shows with and without a session.
import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { moveOver, profile, ranges, spell, steps, surest } from "./dayData";
import IntradayData from "./IntradayData";

jest.mock("./OrderBook", () => () => <div>the book</div>);

const bar = (t, o, h, l, c, v, w = (h + l) / 2) => ({ t, o, h, l, c, v, w });
// 9:15 to 9:50: one whole quarter, another, and the first bar of a third
const BARS = [
  bar("09:15", 100, 102, 99, 101, 1000, 100),
  bar("09:20", 101, 103, 101, 102, 500, 102),
  bar("09:25", 102, 102, 100, 100, 500, 101),
  bar("09:30", 100, 101, 100, 101, 100, 100.5),
  bar("09:35", 101, 102, 101, 102, 100, 101.5),
  bar("09:40", 102, 104, 102, 104, 300, 103),
  bar("09:45", 104, 105, 104, 105, 250, 104.5),
];

test("quarter hours: newest first, each measured from the one before, VWAP of the day up to its end", () => {
  const r = steps(BARS);
  expect(r.map((x) => [x.from, x.to, x.open])).toEqual([["09:45", "10:00", true], ["09:30", "09:45", false], ["09:15", "09:30", false]]);
  const [third, second, first] = r;
  expect([first.high, first.low, first.close, first.volume, first.share]).toEqual([103, 99, 100, 2000, 1]);
  expect(first.movePct).toBeCloseTo(0, 6); // the first is measured from its own open
  expect(second.movePct).toBeCloseTo(4, 6);
  expect(third.movePct).toBeCloseTo(100 / 104, 6);
  // (100×1000 + 102×500 + 101×500) ÷ 2000 = 100.75
  expect(first.vsVwapPct).toBeCloseTo((100 / 100.75 - 1) * 100, 6);
  expect(steps([])).toEqual([]);
  expect(steps(null)).toEqual([]);
});

test("the volume by price adds up to the whole day and finds the busiest band", () => {
  const p = profile(BARS, 6); // 99 to 105, one rupee a band
  expect(p.rows).toHaveLength(6);
  expect(p.rows[0].high).toBeCloseTo(105, 6);
  expect(p.rows.reduce((s, r) => s + r.share, 0)).toBeCloseTo(1, 6);
  // 101–102: a third of 1000, half of 500, half of 500, all of the 9:35 bar
  expect(p.rows.find((r) => Math.abs(r.low - 101) < 1e-9).share).toBeCloseTo((1000 / 3 + 250 + 250 + 100) / 2750, 6);
  expect(p.top.low).toBeCloseTo(101, 6);
  // a bar that never moved counts once, and too little data says nothing
  const flat = profile([...BARS, bar("09:50", 105, 105, 105, 105, 999)], 6);
  expect(flat.rows.reduce((s, r) => s + r.share, 0)).toBeCloseTo(1, 6);
  expect(profile(BARS.slice(0, 2))).toBeNull();
  expect(profile([bar("09:15", 5, 5, 5, 5, 9), bar("09:20", 5, 5, 5, 5, 9), bar("09:25", 5, 5, 5, 5, 9)])).toBeNull();
});

test("a move over a stretch is said only once the session is that old", () => {
  expect(moveOver(BARS, 5, 106)).toBeCloseTo((106 / 104 - 1) * 100, 6);
  expect(moveOver(BARS, 30, 105)).toBeCloseTo((105 / 101 - 1) * 100, 6);
  expect(moveOver(BARS, 60, 105)).toBeNull();
  expect(moveOver([], 5, 105)).toBeNull();
});

const keep = (minutes, low, high, low70, high70) => ({ minutes, pct: 1, pct70: 0.5, low, high, low70, high70 });
test("the ranges: one row a period; the last hour is called what it is", () => {
  const stay = { m5: keep(5, 104, 106, 104.5, 105.5), m15: keep(15, 103, 107, 104, 106), h60: keep(60, 101, 109, 103, 107), rest: keep(200, 97, 113, 101, 109) };
  expect(ranges({ stay }).map((r) => [r.label, r.low, r.high, r.low70])).toEqual([["Next 5 minutes", 104, 106, 104.5], ["Next 15 minutes", 103, 107, 104], ["Next hour", 101, 109, 103], ["To the close", 97, 113, 101]]);
  expect(ranges({ stay: { h60: keep(35, 101, 109, 103, 107), rest: null } }).map((r) => r.label)).toEqual(["To the close"]);
  expect([ranges(null), ranges({ h60: {} })]).toEqual([[], []]);
});

test("what the day has settled: surest first, in words, nothing unknown", () => {
  expect(surest({ rows: [{ id: "high", side: "below", level: 105, pct: 20, sure: false }, { id: "close", side: "above", level: 99, pct: 97, sure: true }, { id: "x", pct: 99 }] }).map((r) => [r.label, r.pct])).toEqual([["Ends the day above yesterday’s close", 97], ["The day’s high is already made", 20]]);
  expect(surest(null)).toEqual([]);
});

test("time left, in words", () => {
  expect([spell(25), spell(60), spell(205), spell(-1), spell(null)]).toEqual(["25 min", "1 h", "3 h 25 min", "", ""]);
});

const verdict = {
  available: true,
  tape: { date: "2027-01-04", today: true, step: 5, bars: BARS },
  day: {
    available: true,
    sure: { held: { side: 98.1, extreme: 98.2, sessions: 282 }, rows: [{ id: "close", side: "above", level: 99, pct: 97, sure: true }, { id: "high", side: "below", level: 105.5, pct: 20, sure: false }] },
    session: { open: true, label: "Opening rush", elapsedPct: 9, minutesToCutoff: 205, minutesToSquareOff: 245 },
    movement: { m15Pct: 2.9, m30Pct: 3.9, volumePace: 1.24, volume: 2750 },
    fast: { available: true, trend: "up", structure: "no clear structure", m1Pct: 0.1, m5Pct: -0.96, volumeSurge: 0.5 },
    marketFactors: [{ name: "Market tide (Nifty)", reading: "Rising tide (+47): Nifty +0.18% on the day.", pts: 4, max: 8 }],
  },
};
const cast = {
  available: true,
  horizons: [{ key: "5", low: 104, high: 106 }],
  ahead: { stay: { h60: keep(60, 103, 107, 104, 106), rest: null }, pace: { day: 1.3, recent: 1.1 } },
};

test("in the session: the clock, the move, the ranges, the tape, the book, the volume and the quarter hours", () => {
  render(<IntradayData symbol="M&M" v={verdict} cast={cast} quote={{ token: 519937 }} price={105} book={{ streaming: true, marketHours: true }} />);
  const box = screen.getByRole("region", { name: "Intraday data" });
  expect(box.textContent).toMatch(/Opening rush · new entries for 3 h 25 min · square-off in 4 h 5 min/);
  expect(box.textContent).toMatch(/5 min−?-0\.96%/);
  expect(box.textContent).toMatch(/Since open\+5\.00%/);
  expect(box.textContent).toMatch(/Next hour103\.00107\.00±1\.90%/);
  expect(box.textContent).toMatch(/Pace today1\.3×livelier than usual/);
  expect(box.textContent).toMatch(/Volume so far1\.2×the usual by now/);
  expect(box.textContent).toMatch(/NIFTYRising tide/);
  expect(screen.getByText("the book")).toBeTruthy();
  // what the day has settled, and that it is no call
  expect(box.textContent).toMatch(/Ends the day above yesterday’s close.*✓ 97%/);
  expect(box.textContent).toMatch(/high is already made.*20%.*no reason by itself to buy or sell.*98 times in 100 on 282 sessions/);
  expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(4);
  // the chart is a press away: this stock in Kite, and the desk's own page
  expect(screen.getByRole("link", { name: /Kite chart/ }).getAttribute("href")).toBe("https://kite.zerodha.com/markets/ext/chart/web/ciq/NSE/M%26M/519937");
  expect(screen.getByRole("link", { name: /Chart page/ }).getAttribute("href")).toMatch(/\/chart\/M%26M$/);
});

test("after the session its figures stay, without a move, a clock or a book; with nothing at all it says why", () => {
  const { rerender } = render(<IntradayData symbol="SBIN" v={{ available: true, tape: { ...verdict.tape, today: false }, day: null }} cast={null} quote={null} price={105} />);
  const box = screen.getByRole("region", { name: "Intraday data" });
  expect(box.textContent).toMatch(/The session of Mon,? 4 Jan/);
  expect(box.textContent).not.toMatch(/Since open|Order book|Kite chart|running/);
  expect(screen.getByRole("table")).toBeTruthy();
  rerender(<IntradayData symbol="SBIN" v={null} cast={null} quote={null} price={105} />);
  expect(box.textContent).toMatch(/appear here once it is connected/);
});

test("the day opens to all its quarter hours on a press", () => {
  const long = Array.from({ length: 30 }, (_, i) => bar(`${String(9 + Math.floor((15 + i * 5) / 60)).padStart(2, "0")}:${String((15 + i * 5) % 60).padStart(2, "0")}`, 100, 101, 99, 100, 10));
  render(<IntradayData symbol="SBIN" v={{ ...verdict, tape: { ...verdict.tape, bars: long } }} cast={null} quote={null} price={100} />);
  expect(screen.getAllByRole("row")).toHaveLength(7);
  fireEvent.click(screen.getByRole("button", { name: /The whole day \(10 rows\)/ }));
  expect(screen.getAllByRole("row")).toHaveLength(11);
});
