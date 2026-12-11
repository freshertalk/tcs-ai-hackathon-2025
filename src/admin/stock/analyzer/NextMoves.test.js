import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import NextMoves, { FollowedCasts, leanWords, recordWords } from "./NextMoves";

const mockApi = jest.fn();
jest.mock("../../api", () => ({ api: (...a) => mockApi(...a), peek: () => null }));
jest.mock("../../visible", () => ({ everyVisible: () => () => {} }));

// made-up figures
const REC = { checks: 420, sessions: 4, leanCalls: 300, leanRight: 0.57, bandChecks: 420, bandHeld: 0.71, skill: 0.06, byTier: {}, each: [{ key: "consensus", name: "The consensus blend (with its refiner)", miss: 0.93 }, { key: "still", name: "No change (the price now)", miss: 1.01 }] };
const hz = (key, over = {}) => ({
  key,
  minutes: key === "5" ? 5 : 15,
  minutesAhead: key === "5" ? 3 : 18,
  at: key === "5" ? "2026-12-11T04:35:00.000Z" : "2026-12-11T04:50:00.000Z",
  from: 100.4,
  price: 100.75,
  low: 100.1,
  high: 101.4,
  pct: 0.35,
  pUp: 0.63,
  lean: "up",
  tier: "clear",
  weights: [
    { key: "consensus", name: "The consensus blend (with its refiner)", weight: 0.7 },
    { key: "still", name: "No change (the price now)", weight: 0.3 },
  ],
  parts: { consensus: { price: 100.9, pUp: 0.66 }, still: { price: 100.4, pUp: 0.5 } },
  learnedLeads: false,
  tierRecord: { calls: 120, right: 0.61 },
  record: REC,
  ...over,
});
const VIEW = { symbol: "SBIN", available: true, asOf: "2026-12-11T04:32:10.000Z", rule: "One forecast per stock…", checkRule: "Every forecast is checked…", horizons: [hz("5"), hz("15", { price: 100.1, pct: -0.3, pUp: 0.4, lean: "down", low: 99.5, high: 100.7 })], notes: [] };

const flush = () => act(async () => {});

test("11 Dec 2026: the Desk shows the next 5 and 15 minutes — price, move from now, band, lean, what it was made from, its record", async () => {
  mockApi.mockResolvedValue(VIEW);
  const onAll = jest.fn();
  render(<NextMoves symbol="SBIN" onAll={onAll} />);
  await flush();
  expect(mockApi).toHaveBeenCalledWith("/api/admin/market/bestcast/SBIN");
  expect(screen.getByRole("heading", { name: "Next 5 & 15 minutes" })).toBeTruthy();
  expect(screen.getByText("Next 5 min")).toBeTruthy();
  expect(screen.getByText("Next 15 min")).toBeTruthy();
  expect(screen.getByText("+₹0.35 (+0.35%)")).toBeTruthy();
  expect(screen.getByText(/Rise more likely · 63% · clear/)).toBeTruthy();
  expect(screen.getByText(/Fall more likely · 60% · clear/)).toBeTruthy();
  expect(screen.getAllByText(/Likely ₹100.10 – ₹101.40 · from ₹100.40 now/)).toHaveLength(1);
  expect(screen.getAllByText(/Consensus 70%/)).toHaveLength(2);
  expect(screen.getAllByText(/A clear lean has been right 61% of 120 times here/)).toHaveLength(2);
  expect(screen.getByText(/420 checks over 4 sessions · leans right 57% of 300 · band held 71% \(aim 70%\) · missed 6% less than "no change"/)).toBeTruthy();
  expect(screen.getByText("Best proven forecast")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "How it is made and its record" }));
  expect(screen.getAllByRole("cell", { name: "0.93 usual moves" })).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: /All followed stocks/ }));
  expect(onAll).toHaveBeenCalled();
});

test("no forecast now: the reason is said plainly", async () => {
  mockApi.mockResolvedValue({ symbol: "SBIN", available: false, reason: "The market has closed; the next forecast comes at 9:20 on the next trading day." });
  render(<NextMoves symbol="SBIN" />);
  await flush();
  expect(screen.getByText(/The market has closed; the next forecast comes at 9:20/)).toBeTruthy();
});

test("every followed stock in one table; a name opens it; a stock without a forecast says why", async () => {
  mockApi.mockResolvedValue({
    asOf: "2026-12-11T04:32:10.000Z",
    record: { 5: REC, 15: { checks: 0 } },
    rows: [
      { symbol: "SBIN", available: true, asOf: "2026-12-11T04:31:00.000Z", price: 100.4, h5: hz("5"), h15: hz("15", { lean: "none", tier: "none", pUp: 0.51 }) },
      { symbol: "INFY", available: false, reason: "No forecast yet: the next comes a minute after the next 5-minute bar closes." },
    ],
  });
  const onPick = jest.fn();
  render(<FollowedCasts onPick={onPick} current="SBIN" />);
  await flush();
  expect(mockApi).toHaveBeenCalledWith("/api/admin/market/bestcast");
  const rows = document.querySelectorAll(".nm-table tbody tr");
  expect(rows).toHaveLength(2);
  expect(rows[0].className).toContain("is-current");
  expect(rows[0].textContent).toContain("Rise more likely · 63% · clear");
  expect(rows[0].textContent).toContain("No clear lean · rise 51%");
  expect(rows[1].textContent).toContain("No forecast yet");
  fireEvent.click(screen.getByRole("button", { name: "Open INFY on the Desk" }));
  expect(onPick).toHaveBeenCalledWith("INFY");
  expect(screen.getByText(/15 min: Not checked yet on this desk/)).toBeTruthy();
});

test("the words: leans and the record", () => {
  expect(leanWords({ lean: "down", pUp: 0.3, tier: "strong" })).toBe("Fall more likely · 70% · strong");
  expect(recordWords(null)).toMatch(/Not checked yet/);
  expect(recordWords({ checks: 10, sessions: 1, leanCalls: 0, bandChecks: 0, skill: -0.1 })).toBe('10 checks over 1 session · missed 10% more than "no change"');
});
