import React from "react";
import { render, screen } from "@testing-library/react";
import CallCard from "./CallCard";

// made-up figures only
const CARD = {
  symbol: "ALPHA",
  available: true,
  note: "Measured past, not a promise.",
  horizons: [
    { id: "intraday", h: 0, name: "Rest of today", layer: "edge-v1", direction: null, probability: null, probabilityNote: "No set-up.", range68: { low: 99, high: 101 }, range90: { low: 98, high: 102 }, entry: null, stop: null, targets: [], reasons: ["No set-up today yet."], proven: false, verdict: "not proven" },
    { id: "day", h: 1, name: "Next session", layer: "daily-v1", direction: "up", probability: 0.58, range68: { low: 98.5, high: 102.5 }, range90: { low: 97, high: 104 }, entry: { low: 99.2, high: 100 }, stop: 97, targets: [{ price: 102.5, rr: 1.1 }, { price: 104, rr: 1.6 }], tradeable: true, reasons: ["A close below 97 says the idea was wrong."], proven: true, verdict: "beats the random walk", why: "measured" },
  ],
  range: { version: "range-v1", available: true, forSession: "today", from: 100, fromWhat: "today's open", method: "Average daily range (20 sessions)", methodId: "adr", proven: false, high: { half: 100.6, p68: 100.9, p90: 101.7 }, low: { half: 99.4, p68: 99.1, p90: 98.3 }, soFar: { high: 101.1, low: 99.8, highPast: "p68", lowPast: null }, note: "Lines from the average daily range." },
  wall: { version: "wall-v1", available: true, forSession: "today", from: 100, low: 96.1, high: 104.06, pct: 4.06, wild: 1.3, stretch: 1, held: { pct: 99.1, days: 240, latelyPct: 99, lately: 60, worstPct: 71.5, worstDay: "2026-03-09" } },
  levels: {
    version: "levels-v2",
    available: true,
    forSession: "today",
    measured: true,
    note: "Hold rates are from the bench.",
    resistances: [{ price: 101.4, awayPct: 1.2, names: ["Yesterday's high", "Pivot R1", "Camarilla H4", "Fibonacci R2 (61.8%)", "Weekly R1"], families: 5, sources: 2, proven: true, provenBy: "Yesterday's high", holdPct: 61.2, mirrorPct: 47.5 }],
    supports: [
      { price: 99.1, awayPct: -1.05, names: ["Pivot point"], families: 1, sources: 1, proven: false, holdPct: null, mirrorPct: 46 },
      { price: 98.2, awayPct: -1.95, names: ["Round number"], families: 1, sources: 1, proven: false, holdPct: null, mirrorPct: null, breaksMore: true },
    ],
  },
};
jest.mock("../../api", () => ({
  api: () => Promise.resolve({ card: CARD, live: { rows: [{ h: 1, kept: 4, scored: 3, leaning: 2, hitPct: 50, band68Pct: 66.67 }] } }),
}));

test("shows each horizon with its range, stop, targets and proof, and no made-up chance where unproven", async () => {
  render(<CallCard symbol="ALPHA" />);
  expect(await screen.findByText("Next session")).toBeTruthy();
  expect(screen.getByText("proven on the bench")).toBeTruthy();
  expect(screen.getAllByText("not proven").length).toBeGreaterThan(0); // the horizon (and, below it, a level)
  expect(screen.getByText("not measured")).toBeTruthy();
  expect(screen.getByText("58%")).toBeTruthy();
  expect(screen.getByText("97.00")).toBeTruthy();
  expect(screen.getByText("102.50 (1.1) · 104.00 (1.6)")).toBeTruthy();
  expect(screen.queryByText(/watch only/)).toBeNull();
  expect(screen.getByText(/Live record so far: next session 50% right/)).toBeTruthy();
});

test("shows the day's likely high and low and the nearest levels; a hold rate only where the bench proved the level", async () => {
  render(<CallCard symbol="ALPHA" />);
  expect(await screen.findByText("Resistance above")).toBeTruthy();
  expect(screen.getByText("Support below")).toBeTruthy();
  // the range: three lines each way, and a plain word when the day has already gone past one
  expect(screen.getByText("average-range rule")).toBeTruthy();
  expect(screen.getByText("100.90 · 101.70")).toBeTruthy();
  expect(screen.getByText("99.10 · 98.30")).toBeTruthy();
  expect(screen.getByText(/Today's high is already above the 68% line/)).toBeTruthy();
  expect(screen.queryByText(/Today's low is already below/)).toBeNull();
  // the levels: names in words (the first three, then how many more), the measured hold rate beside its mirror's
  expect(screen.getByText("101.40")).toBeTruthy();
  expect(screen.getByText("Yesterday's high · Pivot R1 · Camarilla H4 and 2 more")).toBeTruthy();
  expect(screen.getByText("held 61.2% · by chance 47.5%")).toBeTruthy();
  expect(screen.getByText("-1.05% away")).toBeTruthy();
  expect(screen.getAllByText("not proven").length).toBe(2); // one horizon, one level
  expect(screen.getByText("breaks more than chance")).toBeTruthy();
  expect(screen.getByText("Hold rates are from the bench.")).toBeTruthy();
});

test("the 99% range: both ends, what it means in rupees, and its worst day, with no direction claimed", async () => {
  render(<CallCard symbol="ALPHA" />);
  expect(await screen.findByText("104.06")).toBeTruthy();
  expect(screen.getByText("96.10")).toBeTruthy();
  expect(screen.getByText("₹4,060")).toBeTruthy();
  expect(screen.getByText("no direction")).toBeTruthy();
  expect(screen.getByText(/held 99.1% of the time over 240 sessions.*only 71.5% of stocks stayed inside/)).toBeTruthy();
  expect(screen.getByText(/wilder than usual/)).toBeTruthy();
});
