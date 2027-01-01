// Which engines are proven (phase 4, 4 Dec 2026): the bench's record read once, verdicts in words, hidden from members.
import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import BenchPanel, { bandLines, trialLine } from "./BenchPanel";

const mockApi = jest.fn();
jest.mock("../api", () => ({ api: (...a) => mockApi(...a) }));
afterEach(() => mockApi.mockReset());

test("shows each engine's verdict and the count of the proven", async () => {
  mockApi.mockResolvedValue({
    available: true,
    at: "2026-12-04T15:00:00Z",
    sessions: 240,
    from: "2025-12-01",
    to: "2026-12-04",
    rows: [{ id: "setup", name: "Trade setup", verdict: "loses money", n: 400, avgR: -0.08, why: "costs" }],
    forecasts: { rows: [{ id: "horizon:15", name: "Forecaster, 15 min", verdict: "beats a coin", judged: 900, hitPct: 54 }] },
  });
  render(<BenchPanel />);
  expect(await screen.findByText("Which engines are proven")).toBeTruthy();
  expect(screen.getByText("loses money")).toBeTruthy();
  expect(screen.getByText("beats a coin")).toBeTruthy();
  expect(screen.getByText("400 trades · -0.08R a trade")).toBeTruthy();
  expect(screen.getByText(/1 of 2 proven/)).toBeTruthy();
  expect(screen.getByText(/not a promise/)).toBeTruthy();
  expect(mockApi).toHaveBeenCalledTimes(1);
});

test("levels and the day's range: the kinds with a verdict, the confluence rows, and which estimator draws the lines", async () => {
  // made-up figures only
  mockApi.mockResolvedValue({
    available: true,
    at: "2026-12-04T15:00:00Z",
    rows: [],
    forecasts: { rows: [] },
    levels: {
      available: true,
      rows: [
        { id: "pdh", name: "Yesterday's high", verdict: "holds better than chance", tests: 900, levelTests: 950, holdPct: 58.1, mirrorPct: 47.2, t: 5.1, strict: { pass: true, why: "" } },
        { id: "wp", name: "Woodie pivot", verdict: "holds better than chance", tests: 800, levelTests: 820, holdPct: 50.3, mirrorPct: 47, t: 2.1, strict: { pass: false, why: "may be luck" } },
        { id: "poc", name: "Yesterday's point of control", verdict: "breaks more than chance", tests: 700, levelTests: 720, holdPct: 43, mirrorPct: 47.5, t: -2.6, strict: { pass: false, why: "" } },
        { id: "p", name: "Pivot point", verdict: "not proven", tests: 900, levelTests: 910, holdPct: 47, mirrorPct: 47, t: 0.1, strict: { pass: false, why: "" } },
      ],
      zones: [{ id: "zone:3", name: "Three or more independent sources agree", verdict: "not proven", tests: 0, levelTests: 12, mirrorTests: 0, strict: { pass: false, why: "" } }],
    },
    range: {
      available: true,
      rows: [
        { id: "range:adr", key: "adr", name: "Average daily range (20 sessions)", verdict: "the yardstick", missPct: 0.62, lead: "kept beside it" },
        { id: "range:har", key: "har", name: "HAR-RV (day, week, month)", verdict: "beats the average-range rule", skillPct: 6.4, lead: "leads", strict: { pass: true, why: "" } },
      ],
    },
  });
  render(<BenchPanel />);
  expect(await screen.findByText("Support and resistance, against a price with no level")).toBeTruthy();
  expect(screen.getByText("Yesterday's high")).toBeTruthy();
  expect(screen.getByText("950 first tests · held 58.1% · mirror price 47.2%")).toBeTruthy();
  expect(screen.getByText("holds better than chance")).toBeTruthy();
  expect(screen.getByText("holds better than chance · may be luck")).toBeTruthy(); // passes alone, not with every kind counted
  expect(screen.getByText("breaks more than chance")).toBeTruthy();
  expect(screen.queryByText("Pivot point")).toBeNull(); // unproven kinds are counted, not listed
  expect(screen.getByText(/1 of 4 kinds of level held more often than their mirror price/)).toBeTruthy();
  expect(screen.getByText("too few tests")).toBeTruthy();
  expect(screen.getByText("The day's high and low, against the average-range rule")).toBeTruthy();
  expect(screen.getByText("misses by 0.62% of the price · kept beside it")).toBeTruthy();
  expect(screen.getByText("+6.4% on the score · leads")).toBeTruthy();
  expect(screen.getByText("beats the average-range rule")).toBeTruthy();
});

test("the trend ahead: each horizon against the usual drift, what it was scored on, and a plain reason when there is no long history", async () => {
  const base = { available: true, at: "2026-12-04T15:00:00Z", sessions: 240, from: "2025-12-01", to: "2026-12-04", rows: [], forecasts: { rows: [] } };
  mockApi.mockResolvedValue({
    ...base,
    trend: {
      available: true,
      scored: 1724,
      stocks: 98,
      firstScored: "2019-01-10",
      to: "2026-12-03",
      rules: { fold: 126 },
      rows: [
        { id: "trend:week", name: "Next week (5 sessions)", verdict: "beats the usual drift", why: "measured", strict: { pass: true }, edge: { windows: 344, dHitPct: 2.1, t: 3.4 }, lead: "leads this horizon" },
        { id: "trend:month", name: "Next month (21 sessions)", verdict: "beats the usual drift", why: "measured", strict: { pass: false, why: "may be luck" }, edge: { windows: 82, dHitPct: 1.4, t: 2.1 }, lead: "given no weight: it has not beaten the usual drift; the earlier layers keep the call card" },
        { id: "trend:2month", name: "Next two months (42 sessions)", verdict: "not proven", why: "too few", strict: { pass: false }, edge: { windows: 0, dHitPct: 0, t: null }, lead: "given no weight" },
      ],
    },
  });
  const { unmount } = render(<BenchPanel />);
  expect(await screen.findByText("The trend ahead, against the usual drift")).toBeTruthy();
  expect(screen.getByText("+2.1 points on direction over 344 separate dates · leads this horizon")).toBeTruthy();
  expect(screen.getByText("beats the usual drift")).toBeTruthy();
  expect(screen.getByText("beats the usual drift · may be luck")).toBeTruthy(); // passes alone, not with every horizon counted
  expect(screen.getByText("too few dates")).toBeTruthy();
  expect(screen.getByText(/Refitted every 126 sessions and scored on the next ones, which it had never seen: 1724 sessions of 98 stocks \(10 Jan 2019 – 3 Dec 2026\)/)).toBeTruthy();
  unmount();
  mockApi.mockResolvedValue({ ...base, trend: { available: false, reason: "No long daily history saved yet.", rows: [] } });
  render(<BenchPanel />);
  expect(await screen.findByText("No long daily history saved yet.")).toBeTruthy();
});

test("not measured yet says so; a member (403) sees nothing", async () => {
  mockApi.mockResolvedValue({ available: false, reason: "Not measured yet." });
  const { unmount } = render(<BenchPanel />);
  expect(await screen.findByText("Not measured yet.")).toBeTruthy();
  unmount();
  mockApi.mockRejectedValue(Object.assign(new Error("Forbidden"), { status: 403 }));
  const { container } = render(<BenchPanel />);
  await waitFor(() => expect(container.textContent).toBe(""));
});

test("27 Dec 2026: the route answers { bench: … }; the panel reads the record inside it", async () => {
  mockApi.mockResolvedValue({ bench: { available: false, reason: "The bench has not run on this server yet." } });
  render(<BenchPanel />);
  expect(await screen.findByText("The bench has not run on this server yet.")).toBeTruthy();
});

test("1 Jan 2027: the band by kind of stock is said in one line an engine, the failing groups first; too few to say is not said", () => {
  const by = (id, n, pct, word) => ({ kind: "liquidity", id, stocks: 30, n, pct, word });
  expect(
    bandLines([
      { name: "15-minute forecaster, 15 minutes ahead", bandBy: [by("Least traded third", 2500, 58.2, "too narrow"), by("Middle third", 2600, 69, "as promised"), by("Most traded third", 2700, 71, "as promised"), by("Metals", 80, 40, "too few to say")] },
      { name: "5-minute forecaster", bandBy: [by("Middle third", 900, 70, "as promised"), by("Most traded third", 900, 72, "as promised")] },
      { name: "Opening-price forecast", bandBy: [by("Metals", 80, 40, "too few to say")] },
      { name: "Morning call" },
    ])
  ).toEqual([
    "15-minute forecaster, 15 minutes ahead, its 70% band by kind of stock: too narrow for Least traded third (58.2% inside of 2,500); as promised in the other 2.",
    "5-minute forecaster, its 70% band by kind of stock: as promised in all 2 groups counted.",
  ]);
  expect(bandLines(undefined)).toEqual([]);
});

test("1 Jan 2027: the kinds of level on trial are said in one line: holding (stricter reading too), breaking, and the rest", () => {
  const r = (name, verdict, pass = true) => ({ name, verdict, strict: { pass }, holdPct: 58, mirrorPct: 51 });
  expect(trialLine([r("Unfilled gap: the close before it", "holds better than chance"), r("VWAP anchored at the 20-session high", "holds better than chance", false), r("Today's value-area low after the first hour", "breaks more than chance"), r("VWAP anchored at the last gap", "not proven")])).toBe(
    "On trial, drawn on the map only once they hold: 4 kinds from unfilled gaps, anchored VWAP and today's own value area. Holding: Unfilled gap: the close before it (held 58% against 51% for its mirror price). Breaking more than chance: Today's value-area low after the first hour (held 58% against 51% for its mirror price). 2 not proven either way."
  );
});
