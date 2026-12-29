import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import HeldHere, { heldIn, stopFor } from "./HeldHere";

let mockOrders = [];
const mockTrade = { enabled: true, connected: true, version: 1, openTicket: jest.fn(), openExit: jest.fn() };
let mockBook = null;
jest.mock("../../api", () => ({ api: () => (mockOrders ? Promise.resolve({ orders: mockOrders }) : Promise.reject(new Error("no"))) }));
let mockTold = null;
jest.mock("../../live", () => ({ useTopics: (_t, fn) => { mockTold = fn; } }));
jest.mock("./TradeContext", () => ({ useTrade: () => mockTrade }));
jest.mock("./liveBook", () => ({ useLiveBook: () => mockBook }));

const pos = { symbol: "SBIN", exchange: "NSE", product: "MIS", quantity: 50, average: 800, last: 805 };
const stop = { status: "TRIGGER PENDING", symbol: "SBIN", exchange: "NSE", product: "MIS", side: "SELL", type: "SL-M", trigger: 795, quantity: 50 };
const picture = { buy: { state: "in play", stop: 804 }, sell: { state: "waits", stop: 812 } };
const draw = async (props) => {
  await act(async () => {
    render(<HeldHere symbol="SBIN" px={810} picture={picture} {...props} />);
  });
  return document.body.textContent;
};
beforeEach(() => {
  mockOrders = [];
  mockBook = { available: true, positions: [pos, { ...pos, symbol: "INFY" }, { ...pos, quantity: 0, product: "CNC" }] };
  mockTrade.enabled = true;
  mockTrade.openTicket.mockClear();
  mockTrade.openExit.mockClear();
});

test("the position in the stock on screen, at its live price, with no stop: said, and a stop ticket for the whole of it", async () => {
  const text = await draw();
  ["50 long", "₹800.00", "+₹500.00", "No stop-loss order"].forEach((w) => expect(text).toContain(w));
  expect(document.querySelectorAll(".hh__row")).toHaveLength(1);
  fireEvent.click(screen.getByText("Place stop"));
  expect(mockTrade.openTicket.mock.calls[0][0]).toMatchObject({ symbol: "SBIN", side: "SELL", type: "SL-M", product: "MIS", quantity: 50, trigger: 804 });
  fireEvent.click(screen.getByText("Exit"));
  expect(mockTrade.openExit).toHaveBeenCalledWith(pos, 810);
});

test("a stop in the book is named; an unread order book is never called \"no stop\"", async () => {
  mockOrders = [stop];
  expect(await draw()).toContain("Stop-loss order at ₹795.00");
  expect(screen.queryByText("Place stop")).toBeNull();
  document.body.innerHTML = "";
  mockOrders = null;
  const text = await draw();
  expect(text).toContain("Order book not read");
  expect(text).not.toContain("No stop-loss order");
});

test("a stop cancelled in the Kite app: the page is told and stops saying it is there", async () => {
  mockOrders = [stop];
  expect(await draw()).toContain("Stop-loss order at");
  mockOrders = [];
  await act(async () => mockTold());
  expect(document.body.textContent).toContain("No stop-loss order");
});

test("a profit worked out at an old price says so", async () => {
  expect(await draw({ old: "2026-12-29T05:00:00Z" })).toContain("at an old price");
  expect(document.body.textContent).toContain("Order book not read");
  expect(screen.queryByText("Place stop")).toBeNull();
  document.body.innerHTML = "";
  expect(await draw()).not.toContain("old price");
});

test("nothing held, nothing drawn; trading OFF, nothing can be pressed", async () => {
  await draw({ symbol: "TCS" });
  expect(document.querySelector(".hh")).toBeNull();
  mockTrade.enabled = false;
  await draw();
  document.querySelectorAll(".hh button").forEach((b) => expect(b.disabled).toBe(true));
  expect(heldIn(null, "SBIN")).toEqual([]);
});

test("the call's stop is offered only for the side held and only on the right side of the price", () => {
  expect(stopFor(pos, picture, 810)).toBe(804);
  expect(stopFor(pos, picture, 803)).toBe("");
  expect(stopFor({ ...pos, quantity: -50 }, picture, 810)).toBe("");
  expect(stopFor(pos, null, 810)).toBe("");
});
