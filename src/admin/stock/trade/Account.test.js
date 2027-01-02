// The Positions page, drawn (29 Dec 2026): a mistake in it once passed every other test, because none of them drew the page.
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import Account from "./Account";

const sbin = { key: "NSE:SBIN:MIS", symbol: "SBIN", exchange: "NSE", product: "MIS", quantity: 50, average: 800, last: 805, buyValue: 40000, sellValue: 0, pnl: 250 };
let mockNet = [];
const mockApi = jest.fn();
jest.mock("../../api", () => ({ api: (...a) => mockApi(...a), peek: () => null }));
const mockTrade = { status: { enabled: true, connected: true, limits: { maxQty: 10, maxValue: 1000 } }, enabled: true, connected: true, version: 1, owner: false, say: () => {}, openTicket: () => {}, goal: null };
jest.mock("./TradeContext", () => ({ useTrade: () => mockTrade, TradeButtons: () => null }));
jest.mock("./RiskGuard", () => () => "the risk guard is here");
jest.mock("../../exitguard/ExitGuardCard", () => () => null);
jest.mock("../../riskguardian/RiskGuardian", () => () => null);
const mockAgain = [];
jest.mock("../../visible", () => ({ everyVisible: (fn) => { mockAgain.push(fn); return () => {}; } }));

const draw = async (net, more = {}) => {
  mockNet = net;
  mockApi.mockImplementation((url) => Promise.resolve(/summary/.test(url) ? { at: "2026-12-29T10:30:00+05:30", positions: { net: mockNet }, holdings: [], orders: [], trades: [], funds: {}, errors: {}, ...more } : {}));
  await act(async () => {
    render(<Account />);
  });
  const text = document.body.textContent;
  return { text, at: (w) => text.indexOf(w) };
};

test("with a position open: what needs attention, the position with its Exit, then the day's tiles and the table", async () => {
  const { text, at } = await draw([sbin]);
  expect(text).not.toContain("Something went wrong");
  const order = ["Needs attention", "Protection", "Stop-loss cover", "All positions today"].map(at);
  expect(order.every((x) => x >= 0)).toBe(true);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  await act(async () => fireEvent.click(screen.getByLabelText("Exit SBIN")));
  expect(document.body.textContent).toContain("Yes, sell 50 to exit");
  expect(document.body.textContent).not.toContain("no stop-loss can rest");
  fireEvent.change(screen.getByLabelText("Order type"), { target: { value: "LIMIT" } });
  expect(document.body.textContent).toContain("While this limit waits, no stop-loss can rest for the same 50 shares");
});

test("with nothing open: the day's money and what may still be lost lead; the stops of no position are not talked about", async () => {
  const { at, text } = await draw([]);
  expect(at("May still lose today")).toBeGreaterThan(0);
  expect(at("No positions today.")).toBeGreaterThan(at("May still lose today"));
  expect(text).not.toContain("Stop-loss cover");
  expect(text).not.toContain("MIS square-off");
});

test("the guards are on the Risk tab, one press from the room left; the page itself opens on the account again", async () => {
  await draw([]);
  expect(document.body.textContent).not.toContain("the risk guard is here");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Set a limit" })));
  expect(screen.getByRole("tab", { name: "Risk" }).getAttribute("aria-selected")).toBe("true");
  expect(document.body.textContent).toContain("the risk guard is here");
  expect(document.body.textContent).not.toContain("May still lose today");
  expect(window.localStorage.getItem("vpt.trade.tab")).not.toBe("risk");
});

test("an order book Zerodha did not give is said to be unread: never \"No stop-loss order\", never a stop to draft, never \"No open orders\"", async () => {
  const { text } = await draw([sbin], { orders: null, holdings: null });
  expect(text).toContain("Order book not read");
  expect(text).toContain("Not answering"); // the Zerodha tile: logged in, and it gave no order book
  expect(text).not.toMatch(/Zerodha\s*Connected/);
  expect(text).not.toContain("No stop-loss order");
  expect(text).not.toContain("Draft a stop order");
  expect(text).not.toMatch(/—no order/);
  await act(async () => fireEvent.click(screen.getByRole("tab", { name: /Orders/ })));
  expect(document.body.textContent).toContain("Could not be read just now");
  expect(document.body.textContent).not.toContain("No open orders");
});

test("the account cannot be read again (your connection): the order book kept from before is not trusted for \"no stop\"", async () => {
  window.localStorage.clear(); // the Positions tab, not the last test's
  mockAgain.length = 0;
  expect((await draw([sbin])).text).toContain("Draft a stop order");
  mockApi.mockImplementation(() => Promise.reject(new Error("No connection")));
  await act(async () => { mockAgain.forEach((fn) => fn()); });
  expect(document.body.textContent).toContain("Order book not read");
  expect(document.body.textContent).not.toContain("Draft a stop order");
});

test("31 Dec 2026: shares sold out of the holdings are a closed row that says so, with no Exit to press", async () => {
  const { text } = await draw([{ ...sbin, key: "NSE:INFY:CNC", symbol: "INFY", product: "CNC", quantity: 0, soldHolding: 400, pnl: 0 }]);
  expect(text).toContain("400 sold from holdings");
  expect(screen.queryByLabelText("Exit INFY")).toBeNull();
});

test("Day's trades stands right after Risk, opens without a login too, and is not remembered as the tab to open on", async () => {
  await draw([]);
  const was = mockApi.getMockImplementation();
  mockApi.mockImplementation((url) => (/day-trades/.test(url) ? Promise.resolve({ date: "2026-12-29", today: "2026-12-29", connected: false, closed: "", counts: { stocks: 0, open: 0, closed: 0 }, rows: [], others: 0, first: null, last: null, prev: "2026-12-28", next: null }) : was(url)));
  const tabs = screen.getAllByRole("tab").map((t) => t.textContent);
  expect(tabs[tabs.length - 1]).toBe("Day’s trades");
  expect(tabs[tabs.length - 2]).toBe("Risk");
  await act(async () => fireEvent.click(screen.getByRole("tab", { name: "Day’s trades" })));
  expect(mockApi.mock.calls.some(([u]) => u === "/api/admin/trading/day-trades")).toBe(true);
  expect(window.localStorage.getItem("vpt.trade.tab")).not.toBe("day");
});
