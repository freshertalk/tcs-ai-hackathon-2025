// Trade plans, reviewed (PlanRecord.jsx, 27 Dec 2026): the day in one sentence, each plan's end in words, and the record
// tables — and it never asks an AI or sends an order (it only reads).
import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import PlanRecord, { daySentence, outcomeText, OwnTrades, rText } from "./PlanRecord";

const mockApi = jest.fn();
jest.mock("../../api", () => ({ api: (...a) => mockApi(...a), peek: () => null }));
jest.mock("../../visible", () => ({ everyVisible: () => () => {} }));
afterEach(() => mockApi.mockReset());

const stat = (id, label, n, hitPct, avgR, totalR, proof) => ({ id, label, n, hitPct, avgR, totalR, proof, why: "" });
const BOARD = {
  days: 30,
  today: [
    { id: "a", at: Date.UTC(2026, 11, 24, 4, 42), symbol: "SBIN", side: "long", setup: "Opening range break", grade: "A", entry: 812.4, stop: 806.1, target: 824.9, took: true, paper: true, qty: 150, ai: "take", outcome: { how: "target", r: 1.8, price: 824.9, rupees: 1240 } },
    { id: "b", at: Date.UTC(2026, 11, 24, 5, 30), symbol: "INFY", side: "short", setup: "VWAP fade", grade: "C", entry: 1502, stop: 1511, target: 1486, took: false, paper: false, qty: null, ai: null, outcome: { how: "stop", r: -1.06, price: 1511, rupees: null } },
    { id: "c", at: Date.UTC(2026, 11, 24, 6, 5), symbol: "TCS", side: "long", setup: "Level break", grade: "B", entry: 3310, stop: 3290, target: 3345, took: false, paper: false, qty: null, ai: "wait", outcome: null },
  ],
  review: {
    calls: 44,
    settled: 40,
    missed: 3,
    open: 1,
    gradesWork: "yes",
    gradesNote: "Higher grades have paid more than lower ones so far.",
    byGrade: [stat("A", "Grade A", 12, 58.3, 0.42, 5.04, "not proven"), stat("C", "Grade C", 10, 30, -0.31, -3.1, "losing")],
    bySetup: [stat("orb", "Opening range break", 31, 55, 0.3, 9.3, "proven"), stat("vwap-fade", "VWAP fade", 9, 22.2, -0.4, -3.6, "losing")],
    bySide: [stat("long", "Long (buy)", 25, 52, 0.2, 5, "not proven")],
    byTime: [stat("open", "9:15–10:00", 18, 50, 0.1, 1.8, "not proven")],
    byAi: [],
    demoted: ["vwap-fade"],
    rule: "Every graded call is followed on 1-minute bars.",
  },
  core: [{ id: "orb", name: "Opening range break", what: "A break of the first 15 minutes’ range.", proof: "proven", why: "31 of its own calls: +0.3R each after costs." }],
  dropped: [{ id: "vwap-fade", name: "VWAP fade", why: "its last 9 calls lost money" }],
};

test("R and each plan's end are said plainly", () => {
  expect([rText(1.8), rText(-1.06), rText(0), rText(null), rText(0.5)]).toEqual(["+1.8 R", "−1.06 R", "0 R", "—", "+0.5 R"]);
  expect(outcomeText(BOARD.today[0])).toBe("Reached its target: +1.8 R after charges (+₹1,240).");
  expect(outcomeText(BOARD.today[1])).toBe("Stopped out: −1.06 R after charges.");
  expect(outcomeText(BOARD.today[2])).toMatch(/^Still open/);
  expect(outcomeText({ outcome: { how: "missed", r: null } })).toBe("The entry price never traded: no trade.");
  expect(outcomeText({ outcome: { how: "time", r: 0.2 } })).toBe("Closed at the square-off: +0.2 R after charges.");
});

test("the day in one sentence: graded, taken, finished", () => {
  expect(daySentence([])).toBe("No trade plan was graded today.");
  expect(daySentence(BOARD.today)).toBe("3 trade plans graded today · 1 taken (all on paper) · 2 finished: +0.74 R in all after charges, had every one been taken.");
  expect(daySentence([BOARD.today[2]])).toBe("1 trade plan graded today · none taken · none finished yet.");
});

test("the panel shows today's plans, the record and the set-ups; a stock opens on the Desk; it only reads", async () => {
  mockApi.mockResolvedValue(BOARD);
  const onOpen = jest.fn();
  render(<PlanRecord onOpen={onOpen} />);
  expect(await screen.findByText("Today’s trade plans")).toBeTruthy();
  expect(screen.getByText(/Entry ₹812\.40, stop ₹806\.10, target ₹824\.90 · taken on paper, 150 shares · the AI said take/)).toBeTruthy();
  expect(screen.getByText(/40 finished plans of 44 · 3 never reached their entry · 1 still open\. Higher grades have paid more/)).toBeTruthy();
  // the record: a proven set-up and a losing one, each said in words, and the losing one named as off the list
  expect(screen.getAllByText("Proven").length).toBe(2); // in the record table and in the list of graded set-ups
  expect(screen.getByText(/Off the list until it recovers: VWAP fade\./)).toBeTruthy();
  expect(screen.getByText("By grade")).toBeTruthy();
  expect(screen.queryByText("When the AI was asked")).toBeNull(); // no AI answers yet: no empty table
  expect(screen.getByText(/Left out: VWAP fade \(its last 9 calls lost money\)/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "SBIN" }));
  expect(onOpen).toHaveBeenCalledWith("SBIN");
  // one read of the record; no other request (nothing is sent, no AI is asked)
  expect(mockApi.mock.calls.map((c) => [c[0], (c[1] || {}).method || "GET"])).toEqual([["/api/admin/market/core?days=30", "GET"]]);
});

test("nothing graded and nothing finished: said plainly, no empty tables", async () => {
  mockApi.mockResolvedValue({ days: 30, today: [], review: { calls: 0, settled: 0, missed: 0, open: 0, gradesNote: "Too few settled calls to say whether a higher grade pays more.", byGrade: [], bySetup: [], bySide: [], byTime: [], byAi: [], demoted: [], rule: "r" }, core: [], dropped: [] });
  render(<PlanRecord />);
  expect(await screen.findByText("No trade plan was graded today.")).toBeTruthy();
  expect(screen.getByText(/No plan has finished yet\./)).toBeTruthy();
  expect(screen.queryByRole("table")).toBeNull();
});

/* 30 Dec 2026: the owner's own trades, in a card of their own */
const own = (o) => ({ n: 8, sessions: 6, wonPct: 50, avgPct: 0.04, net: 320, proof: "not proven", text: "8 trades over 6 sessions made 0.04% each after charges. Not proven yet.", ...o });
const OWN = {
  days: 200,
  trades: { all: own(), byGrade: [own({ id: "B", label: "Grade B" })], bySetup: [], bySide: [], byTime: [own({ id: "open", label: "9:15–10:00", avgPct: -0.2, net: -900 })] },
  slippage: { n: 12, inUsePct: 0.02, measured: false, text: "assumed; 12 of the 30 real orders and 3 of the 5 sessions needed to measure it are in", byType: [{ id: "market", label: "Market orders", n: 9, avgPct: 0.031 }], bySide: [], byTime: [] },
  rule: "Kept apart from the desk's own plans above.",
};

test("the owner's own trades stand apart from the plans, with the slippage and where it comes from", () => {
  const { rerender } = render(<OwnTrades own={OWN} />);
  expect(screen.getByText("Your own trades, last 200 days")).toBeTruthy();
  expect(screen.getByText("8 trades over 6 sessions made 0.04% each after charges. Not proven yet.")).toBeTruthy();
  expect(screen.getByText("−₹900")).toBeTruthy();
  expect(screen.getByText("+0.031%")).toBeTruthy();
  expect(screen.getByText(/0\.02% a side, assumed; 12 of the 30 real orders/)).toBeTruthy();
  // 1 Jan 2027: by stock too, for those traded three times or more; an answer from before that date has no such list
  expect(screen.queryByRole("table", { name: "Your own trades by stock" })).toBeNull();
  const byStock = [own({ id: "HINDCOPPER", label: "HINDCOPPER", n: 6, avgPct: -0.5, net: -1200 }), own({ id: "SBIN", label: "SBIN", n: 3 }), own({ id: "TCS", label: "TCS", n: 2 })];
  rerender(<OwnTrades own={{ ...OWN, trades: { ...OWN.trades, byStock } }} />);
  const table = screen.getByRole("table", { name: "Your own trades by stock" });
  expect([...table.querySelectorAll("tbody th")].map((th) => th.firstChild.textContent)).toEqual(["HINDCOPPER", "SBIN"]);
  expect(screen.getByText("−₹1,200")).toBeTruthy();
  // 1 Jan 2027: how far the owner's trades went against and for them, once there are enough with a price path; nothing said before that
  expect(screen.queryByText(/with a price path/)).toBeNull();
  rerender(<OwnTrades own={{ ...OWN, trades: { ...OWN.trades, reach: { n: 4, need: 12, text: "" } } }} />);
  expect(screen.queryByText(/with a price path/)).toBeNull();
  rerender(<OwnTrades own={{ ...OWN, trades: { ...OWN.trades, reach: { n: 14, need: 12, text: "On 14 trades with a price path, half went 0.75% or more against you before they ended and half went 1.00% or more your way." } } }} />);
  expect(screen.getByText(/On 14 trades with a price path, half went 0\.75% or more against you/).getAttribute("data-tip")).toMatch(/the desk changes no plan from it/);
  rerender(<OwnTrades own={null} />);
  expect(screen.queryByText(/Your own trades/)).toBeNull(); // another person's page has none
});
