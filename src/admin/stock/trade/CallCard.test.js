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
    { id: "day", h: 1, name: "Next session", layer: "daily-v1", direction: "up", probability: 0.58, range68: { low: 98.5, high: 102.5 }, range90: { low: 97, high: 104 }, entry: { low: 99.2, high: 100 }, stop: 97, targets: [{ price: 102.5, rr: 1.1 }, { price: 104, rr: 1.6 }], reasons: ["A close below 97 says the idea was wrong."], proven: true, verdict: "beats the random walk", why: "measured" },
  ],
};
jest.mock("../../api", () => ({
  api: () => Promise.resolve({ card: CARD, live: { rows: [{ h: 1, kept: 4, scored: 3, leaning: 2, hitPct: 50, band68Pct: 66.67 }] } }),
}));

test("shows each horizon with its range, stop, targets and proof, and no made-up chance where unproven", async () => {
  render(<CallCard symbol="ALPHA" />);
  expect(await screen.findByText("Next session")).toBeTruthy();
  expect(screen.getByText("proven on the bench")).toBeTruthy();
  expect(screen.getByText("not proven")).toBeTruthy();
  expect(screen.getByText("not measured")).toBeTruthy();
  expect(screen.getByText("58%")).toBeTruthy();
  expect(screen.getByText("97.00")).toBeTruthy();
  expect(screen.getByText("102.50 (1.1) · 104.00 (1.6)")).toBeTruthy();
  expect(screen.getByText(/Live record so far: next session 50% right/)).toBeTruthy();
});
