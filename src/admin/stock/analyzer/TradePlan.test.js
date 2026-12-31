import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import TradePlan, { planShown, span, useTradePlan } from "./TradePlan";

const mockApi = jest.fn();
const mockTrade = { current: null };
const mockSnack = jest.fn();
jest.mock("../../api", () => ({ api: (...a) => mockApi(...a), peek: () => null }));
jest.mock("../../visible", () => ({ everyVisible: () => () => {} }));
jest.mock("../../ux/snack", () => ({ snack: (...a) => mockSnack(...a) }));
jest.mock("../trade/TradeContext", () => ({ useTrade: () => mockTrade.current }));

// made-up figures
const CARD = {
  symbol: "SBIN",
  available: true,
  grade: "B",
  action: "enter",
  headline: "Long, grade B: most checks agree.",
  side: "long",
  checks: [
    { id: "setup", ok: true, text: "Opening-range breakout (not proven yet)" },
    { id: "market", ok: null, text: "The market is flat" },
    { id: "volume", ok: true, text: "Volume 1.5× the usual by this time" },
    { id: "room", ok: false, text: "92% of the usual day range is already used" },
    { id: "time", ok: true, text: "A working part of the day (10:00–11:30)" },
  ],
  caps: ["A is kept for a proven set-up; this one is not proven on your server yet."],
  setup: { id: "orb", name: "Opening-range breakout", proof: "not proven" },
  plan: { side: "long", entry: 812.4, stop: 808.1, target: 818.85, riskPerShare: 4.3, riskPct: 0.53, rr: 1.5, source: "set-up" },
  size: { qty: 120, value: 97488, riskRs: 516, charges: 62.4, atTarget: 712, atStop: -578, rrAfterCosts: 1.23, capital: 500000, capitalFrom: "settings", riskPct: 0.5 },
  gate: { allowed: true, reasons: [{ level: "cut", text: "A position is limited to 25% of capital (₹1,25,000): 120 shares." }] },
  clock: { minsToSquareOff: 125, squareOffClock: "3:25 PM", minsToCutoff: 85, bucket: "10:00–11:30" },
  callId: "2026-12-28|SBIN|long|orb",
  record: { setup: { n: 34, avgR: 0.12, hitPct: 47, proof: "not proven" }, grade: null, gradesNote: "", settled: 34 },
  ticket: { symbol: "SBIN", exchange: "NSE", side: "BUY", product: "MIS", type: "LIMIT", quantity: 120, price: 812.4, plan: { stop: 808.1, target: 818.85, risk: 516, source: "core" }, note: "Trade plan, grade B" },
};
const flush = () => act(async () => {});

beforeEach(() => {
  mockApi.mockReset();
  mockSnack.mockReset();
  mockTrade.current = null;
});

test("27 Dec 2026: the trade plan shows the grade, the sized plan, what limits it and its own record", () => {
  mockTrade.current = { enabled: true, connected: true, openTicket: jest.fn() };
  render(<TradePlan symbol="SBIN" state={{ data: CARD }} extra={[{ id: "stop", text: "The stop is inside the likely 15-minute range." }]} />);
  const card = screen.getByRole("region", { name: "Trade plan" });
  expect(card.className).toContain("tp--B");
  expect(card.textContent).toContain("Grade B");
  expect(card.textContent).toContain("Long, grade B: most checks agree.");
  expect(card.textContent).toContain("Buy at₹812.40");
  expect(card.textContent).toContain("Stop₹808.10");
  expect(card.textContent).toContain("1.23× the risk after charges");
  expect(card.textContent).toContain("120 shares");
  expect(card.textContent).toContain("₹516");
  expect(card.textContent).toContain("0.5% of ₹5.00 L");
  expect(card.textContent).toContain("Square-off3:25 PM2 h 05 min left");
  expect(card.textContent).toContain("A position is limited to 25% of capital");
  // what argues against comes first; the rest is one press away
  const items = [...card.querySelectorAll(".tp__check")].map((li) => li.textContent);
  expect(items[0]).toContain("Against: 92% of the usual day range");
  expect(items).toHaveLength(4);
  fireEvent.click(screen.getByRole("button", { name: "2 more checks" }));
  expect(card.querySelectorAll(".tp__check")).toHaveLength(6);
  expect(card.textContent).toContain("The stop is inside the likely 15-minute range.");
  expect(card.textContent).toContain("Opening-range breakout: 34 settled calls, +0.12R each after costs.");
  expect(card.textContent).toContain("Not proven on your server yet.");
  expect(card.textContent).toContain("not a promise and not advice");
});

test("one main button: with Trading ON it opens the order ticket ready-filled and sends nothing by itself", async () => {
  const openTicket = jest.fn();
  mockTrade.current = { enabled: true, connected: true, openTicket };
  mockApi.mockResolvedValue({ call: {} });
  render(<TradePlan symbol="SBIN" state={{ data: CARD }} />);
  expect(screen.getAllByRole("button").filter((b) => b.className.includes("adm-btn"))).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Review buy order" }).className).toContain("adm-btn--solid");
  fireEvent.click(screen.getByRole("button", { name: "Review buy order" }));
  await flush();
  expect(openTicket).toHaveBeenCalledWith(CARD.ticket);
  expect(mockApi).toHaveBeenCalledTimes(1);
  expect(mockApi).toHaveBeenCalledWith("/api/admin/market/core/calls/2026-12-28%7CSBIN%7Clong%7Corb/opened", { method: "POST", body: { paper: false, qty: 120 } });
});

test("31 Dec 2026: nothing proven behind the plan: the card is amber, paper is the filled button and the real order the quiet one", async () => {
  const openTicket = jest.fn();
  mockTrade.current = { enabled: true, connected: true, openTicket };
  mockApi.mockResolvedValue({ call: {} });
  const { unmount } = render(<TradePlan symbol="SBIN" state={{ data: { ...CARD, action: "watch" } }} />);
  expect(screen.getByRole("region", { name: "Trade plan" }).className).toContain("tp--watch");
  const paper = screen.getByRole("button", { name: "Take on paper" });
  const real = screen.getByRole("button", { name: "Review order" });
  expect(paper.className).toContain("adm-btn--solid");
  expect(real.className).toContain("adm-btn--ghost");
  expect(real.className).not.toContain("adm-btn--solid");
  // the quiet button still opens the ticket: the choice is the owner's
  fireEvent.click(real);
  await flush();
  expect(openTicket).toHaveBeenCalledWith(CARD.ticket);
  unmount();
  // a plan to act on keeps its side's colour
  render(<TradePlan symbol="SBIN" state={{ data: CARD }} />);
  expect(screen.getByRole("region", { name: "Trade plan" }).className).not.toContain("tp--watch");
});

test("with Trading OFF, or no account here, the press takes the call on paper: no ticket, no order", async () => {
  const openTicket = jest.fn();
  mockTrade.current = { enabled: false, connected: true, openTicket };
  mockApi.mockResolvedValue({ call: {} });
  render(<TradePlan symbol="SBIN" state={{ data: CARD }} />);
  fireEvent.click(screen.getByRole("button", { name: "Take on paper" }));
  await flush();
  expect(openTicket).not.toHaveBeenCalled();
  expect(mockApi).toHaveBeenCalledWith(expect.stringContaining("/opened"), { method: "POST", body: { paper: true, qty: 120 } });
  expect(screen.getByRole("status").textContent).toContain("Taken on paper: buy 120 at ₹812.40, stop ₹808.10");
  expect(screen.getByRole("button", { name: "Taken on paper" }).disabled).toBe(true);
  expect(mockSnack).toHaveBeenCalledWith(expect.stringContaining("No order was sent"), expect.anything());
});

test("no trade: the reason is the headline and there is no button; the AI's word is shown when it came", () => {
  mockTrade.current = { enabled: true, connected: true, openTicket: jest.fn() };
  const none = { symbol: "SBIN", available: true, grade: "none", action: "wait", headline: "Long only after a 5-minute close above ₹815.00.", checks: [], caps: [], plan: null, size: null, gate: null, ticket: null };
  const { rerender } = render(<TradePlan symbol="SBIN" state={{ data: none }} />);
  expect(screen.getByRole("region", { name: "Trade plan" }).textContent).toContain("No trade");
  expect(screen.getByRole("region", { name: "Trade plan" }).textContent).toContain("5-minute close above ₹815.00");
  expect(screen.queryByRole("button")).toBeNull();
  rerender(<TradePlan symbol="SBIN" state={{ data: { ...CARD, grade: "C", ai: { action: "avoid", why: "Results are due within the hour." } } }} />);
  expect(screen.getByRole("region", { name: "Trade plan" }).textContent).toContain("AI: avoid. Results are due within the hour.");
  // nothing is drawn while the market is closed or the live call is off (the Desk shows "Before you act" instead)
  rerender(<TradePlan symbol="SBIN" state={{ data: { available: false, reason: "Closed." } }} />);
  expect(screen.queryByRole("region", { name: "Trade plan" })).toBeNull();
  expect(planShown(null)).toBe(false);
  expect(span(125)).toBe("2 h 05 min");
  expect(span(45)).toBe("45 min");
});

test("the hook reads the card for the open stock", async () => {
  mockApi.mockResolvedValue(CARD);
  function Probe() {
    const s = useTradePlan("M&M", true);
    return <span>{s.data ? s.data.grade : "…"}</span>;
  }
  render(<Probe />);
  await flush();
  expect(mockApi).toHaveBeenCalledWith("/api/admin/market/core/M%26M");
  expect(screen.getByText("B")).toBeTruthy();
});

test("the AI's line: its answer with who gave it and when; 'weighing' while it reads; a quiet link to ask when a model is set up", async () => {
  mockTrade.current = { enabled: true, connected: true, openTicket: jest.fn() };
  const { rerender } = render(<TradePlan symbol="SBIN" state={{ data: { ...CARD, aiState: { busy: false, ready: true, on: true } } }} />);
  const ask = screen.getByRole("button", { name: "Ask the AI about this plan" });
  mockApi.mockResolvedValue({ decision: { action: "wait" } });
  fireEvent.click(ask);
  expect(mockApi).toHaveBeenCalledWith("/api/admin/market/core/SBIN/ai", { method: "POST" });
  expect(screen.getByRole("status").textContent).toContain("The AI is weighing this plan");
  await flush();
  // the answer arrives on the card's next read
  rerender(<TradePlan symbol="SBIN" state={{ data: { ...CARD, aiState: { busy: false, ready: true, on: true }, ai: { action: "wait", why: "The market has not turned with the trade yet.", model: "Claude Sonnet 5.5", at: "2026-12-28T05:12:00.000Z" } } }} />);
  const card = screen.getByRole("region", { name: "Trade plan" });
  expect(card.textContent).toContain("AI: wait. The market has not turned with the trade yet.");
  expect(card.textContent).toContain("Claude Sonnet 5.5, 10:42 AM. It can only lower the grade.");
  expect(screen.queryByRole("button", { name: "Ask the AI about this plan" })).toBeNull();
  // the server is reading by itself (the need test said so)
  rerender(<TradePlan symbol="SBIN" state={{ data: { ...CARD, aiState: { busy: true, ready: true, on: true } } }} />);
  expect(screen.getByRole("status").textContent).toContain("stands until it answers");
  // no model set up: no link; a refusal is said in words
  rerender(<TradePlan symbol="SBIN" state={{ data: { ...CARD, aiState: { busy: false, ready: false, on: true } } }} />);
  expect(screen.queryByRole("button", { name: "Ask the AI about this plan" })).toBeNull();
  rerender(<TradePlan symbol="SBIN" state={{ data: { ...CARD, aiState: { busy: false, ready: true, on: true } } }} />);
  mockApi.mockRejectedValue(new Error("No AI model answered."));
  fireEvent.click(screen.getByRole("button", { name: "Ask the AI about this plan" }));
  await flush();
  expect(screen.getByRole("region", { name: "Trade plan" }).textContent).toContain("No AI model answered.");
});

test("the margin: Zerodha's own figure beside the size, with what is available; too little is said, not hidden; absent until known", () => {
  mockTrade.current = { enabled: true, connected: true, openTicket: jest.fn() };
  const { rerender } = render(<TradePlan symbol="SBIN" state={{ loading: false, data: CARD, error: "" }} />);
  const card = screen.getByRole("region", { name: "Trade plan" });
  expect(card.textContent).not.toMatch(/Margin/); // not read yet: no empty figure
  rerender(<TradePlan symbol="SBIN" state={{ loading: false, data: { ...CARD, margin: { required: 19497.6, available: 500000, leverage: 5, enough: true } }, error: "" }} />);
  expect(card.textContent).toMatch(/Margin₹19,498of ₹5\.00 L available/);
  rerender(<TradePlan symbol="SBIN" state={{ loading: false, data: { ...CARD, margin: { required: 19497.6, available: 9000, leverage: 5, enough: false } }, error: "" }} />);
  expect(card.textContent).toMatch(/Margin₹19,498only ₹9,000 available/);
  rerender(<TradePlan symbol="SBIN" state={{ loading: false, data: { ...CARD, margin: { required: 19497.6, available: null, leverage: 5, enough: null } }, error: "" }} />);
  expect(card.textContent).toMatch(/Margin₹19,498by Zerodha’s calculator/);
});

test("a short-lived set-up's plan shows its time limit; an ordinary plan shows none", () => {
  const { unmount } = render(<TradePlan symbol="SBIN" state={{ data: { ...CARD, plan: { ...CARD.plan, holdMin: 30 } } }} />);
  expect(document.body.textContent).toMatch(/Time limit30 minout by then if neither the stop nor the target came/);
  unmount();
  render(<TradePlan symbol="SBIN" state={{ data: CARD }} />);
  expect(document.body.textContent).not.toMatch(/Time limit/);
});

describe("28 Dec 2026: what the card says is what happened", () => {
  beforeEach(() => {
    mockTrade.current = { enabled: false, connected: true, openTicket: jest.fn() };
  });
  test("a paper trade that could not be saved is not called taken", async () => {
    mockApi.mockRejectedValue(new Error("offline"));
    render(<TradePlan symbol="SBIN" state={{ data: CARD }} />);
    fireEvent.click(screen.getByRole("button", { name: "Take on paper" }));
    await flush();
    expect(screen.getByRole("alert").textContent).toContain("Not taken: the paper trade could not be saved");
    expect(screen.getByRole("button", { name: "Take on paper" }).disabled).toBe(false);
    expect(mockSnack).not.toHaveBeenCalled();
  });
  test("a new call on the same stock can be taken; a failed read is said over the older plan", async () => {
    mockApi.mockResolvedValue({ call: {} });
    const { rerender } = render(<TradePlan symbol="SBIN" state={{ data: CARD }} />);
    fireEvent.click(screen.getByRole("button", { name: "Take on paper" }));
    await flush();
    expect(screen.getByRole("button", { name: "Taken on paper" })).toBeTruthy();
    rerender(<TradePlan symbol="SBIN" state={{ data: { ...CARD, callId: "2026-12-28|SBIN|long|vwap" }, error: "The server did not answer." }} />);
    expect(screen.getByRole("button", { name: "Take on paper" }).disabled).toBe(false);
    expect(screen.getByText(/This plan may be out of date/)).toBeTruthy();
  });
});

test("28 Dec 2026: a set-up measured as losing is named, and there is no order button and no paper button", () => {
  mockTrade.current = { enabled: true, connected: true, openTicket: jest.fn() };
  const headline = "Opening-range breakout has lost money here: The bench says \"loses money\" (900 trades, -0.42R each after costs). Leave it.";
  render(<TradePlan symbol="SBIN" state={{ data: { ...CARD, grade: "none", action: "stand-aside", headline, setup: null, losing: { id: "orb", name: "Opening-range breakout" }, checks: [], caps: [], ticket: null } }} />);
  const card = screen.getByRole("region", { name: "Trade plan" });
  expect(card.textContent).toContain(headline);
  expect(card.textContent).toContain("Buy at₹812.40Opening-range breakout");
  expect(screen.queryByRole("button", { name: /order|paper/i })).toBeNull();
});
