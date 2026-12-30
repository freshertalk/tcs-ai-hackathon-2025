import React from "react";
import { render, screen } from "@testing-library/react";
import { oddsText } from "./TradePlan";
import { Learned } from "../../home/BenchPanel";

test("the plan's odds are said in whole words, with the set-up's own record and the cost", () => {
  const o = { target: 23, stop: 59, neither: 18, costRs: 86, setup: { n: 2499, hitPct: 39, usualPct: 37 } };
  expect(oddsText(o)).toMatch(/about 23 reach the target first, 59 the stop, and 18 neither/);
  expect(oddsText(o)).toMatch(/39 times in 100 over 2,499 replayed trades, against 37 by chance/);
  expect(oddsText(o)).toMatch(/costs about ₹86 each time/);
  expect(oddsText({ ...o, setup: null, costRs: null })).not.toMatch(/undefined|null|NaN|₹/);
  expect(oddsText({ ...o, need: 27 })).toMatch(/must come first about 27 times/);
  expect(oddsText({ ...o, need: 95 })).toMatch(/cannot pay/);
  expect(oddsText({ ...o, need: 23 })).not.toMatch(/must come first|cannot pay/);
  expect(oddsText(null)).toBe("");
});

test("what the desk has learned: which weights are in use, and that ideas are only on trial", () => {
  const d = {
    available: true, sessions: 250, trades: 111000,
    checks: [{ id: "volume", name: "Volume above the usual", effect: 0.03, t: 3, word: "helps" }],
    trial: { use: false, days: 220 },
    ideas: [
      { id: "a", text: "volume at least 1.2×", expect: "better", by: "AI", days: 4, need: 20, state: "trial", why: "x" },
      { id: "b", text: "y", expect: "worse", by: "desk", days: 60, need: 20, state: "dropped", why: "" },
    ],
  };
  const { rerender, container } = render(<Learned d={d} />);
  expect(screen.getByText(/still uses the hand-set weights/)).toBeTruthy();
  expect(screen.getByText("on trial")).toBeTruthy();
  expect(screen.getByText(/from the AI · 4 of at least 20 sessions/)).toBeTruthy();
  expect(screen.getByText(/1 idea tried and dropped/)).toBeTruthy();
  rerender(<Learned d={{ available: false }} />);
  expect(container.innerHTML).toBe("");
});
