// The call card's trend section (4 Dec 2026): the trend as it stands, the outlook a month and two months ahead (proven only
// where the bench says so), the early warning, and a plain reason when the layer has nothing to show. Made-up figures only.
import React from "react";
import { render, screen } from "@testing-library/react";
import CallCard from "./CallCard";

const mockCard = {
  symbol: "ALPHA",
  available: true,
  note: "Measured past, not a promise.",
  horizons: [{ id: "intraday", h: 0, name: "Rest of today", layer: "edge-v1", direction: null, probability: null, range68: { low: 99, high: 101 }, range90: { low: 98, high: 102 }, entry: null, stop: null, targets: [], reasons: ["No set-up today yet."], proven: false, verdict: "not measured yet" }],
  trend: {
    available: true,
    layer: "trend-v1",
    state: "up",
    agree: 4,
    of: 5,
    age: 23,
    votes: [
      { id: "m3", name: "The last 3 months", dir: "up" },
      { id: "m6", name: "The last 6 months", dir: "up" },
      { id: "m12", name: "The 12 months before the last one", dir: "down" },
      { id: "ma200", name: "Price against its 200-session average", dir: "up" },
      { id: "kal", name: "The slow drift (Kalman)", dir: "up" },
    ],
    change: { pct: 34, sessions: 7, level: "possible" },
    market: { state: "calm", turbulentPct: 12, asOf: "2026-12-03" },
    ahead: [
      { id: "month", h: 21, name: "Next month (21 sessions)", from: 100, mid: 101, pUp: 0.61, direction: "up", probability: 0.61, range68: { low: 94.1, high: 107.3 }, range90: { low: 90.2, high: 112.4 }, pushes: [{ id: "m6", name: "the last 6 months' move", push: 0.04 }, { id: "r5", name: "the last week's move", push: -0.02 }], proven: true, verdict: "beats the usual drift", why: "measured" },
      { id: "2month", h: 42, name: "Next two months (42 sessions)", from: 100, mid: 100.4, pUp: 0.52, direction: null, probability: null, range68: { low: 91.5, high: 110.6 }, range90: { low: 86.3, high: 117.9 }, pushes: [], proven: false, verdict: "not proven", why: "too few" },
    ],
    warning: { matters: false, onHitPct: 48, offHitPct: 51, onCalls: 120 },
    measured: { from: "2019-01-10", to: "2026-12-03", sessions: 1724, stocks: 98 },
    note: "The trend as it stands is a plain rule.",
  },
};
const mockLive = { rows: [], trend: [{ h: 21, kept: 9, scored: 4, leaning: 3, hitPct: 66.67, band68Pct: 75 }, { h: 42, kept: 9, scored: 0, leaning: 0, hitPct: null, band68Pct: null }] };
let mockTrend = mockCard.trend;
jest.mock("../../api", () => ({
  api: () => Promise.resolve({ card: { ...mockCard, trend: mockTrend }, live: mockLive }),
}));
afterEach(() => {
  mockTrend = mockCard.trend;
});

test("the trend as it stands, the outlook ahead with its proof, and the early warning", async () => {
  render(<CallCard symbol="ALPHA" />);
  expect(await screen.findByText("Trend ahead · a month and two months")).toBeTruthy();
  // the plain rule
  expect(screen.getByText("The trend as it stands")).toBeTruthy();
  expect(screen.getAllByText("· Up").length).toBe(2); // the trend as it stands, and the month's outlook
  expect(screen.getByText("4 of 5 readings agree")).toBeTruthy();
  expect(screen.getByText("23 sessions")).toBeTruthy();
  expect(screen.getByText("The 12 months before the last one")).toBeTruthy();
  // the outlook: proven only where the bench says so, and a chance of a rise either way
  expect(screen.getByText("Next month (21 sessions)")).toBeTruthy();
  expect(screen.getByText("proven on the bench")).toBeTruthy();
  expect(screen.getByText("61%")).toBeTruthy();
  expect(screen.getByText("94.10 – 107.30")).toBeTruthy();
  expect(screen.getByText("What moved it most: the last 6 months' move (up), the last week's move (down).")).toBeTruthy();
  expect(screen.getByText("Next two months (42 sessions)")).toBeTruthy();
  expect(screen.getByText("not proven")).toBeTruthy();
  expect(screen.getByText("52%")).toBeTruthy();
  expect(screen.getAllByText(/Not proven yet: the chance is the layer's own estimate/).length).toBe(1);
  // the warning
  expect(screen.getByText("· Possible change")).toBeTruthy();
  expect(screen.getByText("34% chance of a change in the last two weeks")).toBeTruthy();
  expect(screen.getByText("about 7 sessions ago")).toBeTruthy();
  expect(screen.getByText("Calm (12% turbulent)")).toBeTruthy();
  expect(screen.getByText(/has not yet been shown to change how often the trend holds/)).toBeTruthy();
  // where the figures come from, and the outlook's own live record
  expect(screen.getByText(/Measured on 1724 sessions the layer was never fitted on \(10 Jan 2019 – 3 Dec 2026, 98 stocks\)/)).toBeTruthy();
  expect(screen.getByText(/Trend outlook so far: a month 66.67% right on direction \(3 leaning of 4 scored\)/)).toBeTruthy();
});

test("a warning the bench has shown to matter says by how much; a layer with nothing to show says why", async () => {
  mockTrend = { ...mockCard.trend, change: { pct: 71, sessions: 1, level: "likely" }, market: null, warning: { matters: true, onHitPct: 44, offHitPct: 53, onCalls: 900 } };
  const { unmount } = render(<CallCard symbol="ALPHA" />);
  expect(await screen.findByText("· Likely change")).toBeTruthy();
  expect(screen.getByText("about 1 session ago")).toBeTruthy();
  expect(screen.getByText("On the bench, the trend's month call was right 44% of the time with the warning on and 53% with it off.")).toBeTruthy();
  expect(screen.queryByText(/turbulent\)/)).toBeNull();
  unmount();
  mockTrend = { available: false, layer: "trend-v1", reason: "No long daily history saved yet." };
  render(<CallCard symbol="ALPHA" />);
  expect(await screen.findByText("Trend ahead")).toBeTruthy();
  expect(screen.getByText("No long daily history saved yet.")).toBeTruthy();
  expect(screen.queryByText("The trend as it stands")).toBeNull();
});
