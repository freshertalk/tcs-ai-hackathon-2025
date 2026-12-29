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
jest.mock("./RiskGuard", () => () => null);
jest.mock("../../exitguard/ExitGuardCard", () => () => null);
jest.mock("../../riskguardian/RiskGuardian", () => () => null);
jest.mock("../../visible", () => ({ everyVisible: () => () => {} }));

const draw = async (net) => {
  mockNet = net;
  mockApi.mockImplementation((url) => Promise.resolve(/summary/.test(url) ? { at: "2026-12-29T10:30:00+05:30", positions: { net: mockNet }, holdings: [], orders: [], trades: [], funds: {}, errors: {} } : {}));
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
});

test("with nothing open the day's tiles lead", async () => {
  const { at } = await draw([]);
  expect(at("Stop-loss cover")).toBeGreaterThan(0);
  expect(at("No positions today.")).toBeGreaterThan(at("Stop-loss cover"));
});
