// The order book panel when the live stream is down (27 Dec 2026): the five levels Zerodha sent with the last polled
// quote stand in, with the whole book's totals from the same quote — and the panel never reads a tick that is not there.
// (Found in the browser: with the stream down and a quote in hand, the panel crashed on the missing tick.)
import React from "react";
import { render, screen } from "@testing-library/react";
import OrderBook from "./OrderBook";

const mockTick = { current: null };
jest.mock("./liveTicks", () => ({ useTick: () => mockTick.current }));

// made-up figures
const DEPTH = { b: [[809.1, 1200, 9], [809.05, 800, 5]], a: [[809.2, 950, 7], [809.25, 400, 3]] };
const QUOTE = { last: 809.15, buyQty: 412000, sellQty: 388000, depth: DEPTH };

test("stream down, quote in hand: the quote's five levels and its whole-book totals show, marked as from the last quote", () => {
  mockTick.current = null;
  render(<OrderBook symbol="SBIN" streaming={false} marketHours quote={QUOTE} />);
  const text = document.body.textContent;
  expect(text).toContain("Order book · from the last quote");
  expect(text).toContain("5 best: 2,000 bid · 1,350 offered");
  expect(text).toMatch(/whole book: 4\.12 ?L · 3\.88 ?L/);
  expect(text).toContain("The flow reading starts with the next tick.");
});

test("stream down and no quote: the panel waits, it does not break", () => {
  mockTick.current = null;
  render(<OrderBook symbol="SBIN" streaming={false} marketHours quote={null} />);
  expect(screen.getByText(/Order book · live/)).toBeTruthy();
  expect(document.body.textContent).not.toContain("whole book");
});

test("the stream leads when it carries a book: its own totals, not the quote's", () => {
  mockTick.current = { depth: DEPTH, buyQty: 500000, sellQty: 100000 };
  render(<OrderBook symbol="SBIN" streaming marketHours quote={QUOTE} />);
  const text = document.body.textContent;
  expect(text).toContain("Order book · live");
  expect(text).toMatch(/whole book: 5(\.00)? ?L · 1(\.00)? ?L/);
});

test("one tick is told by the stock's own price, not as five paise for all", () => {
  mockTick.current = { depth: { b: [[3150, 10, 1]], a: [[3150.2, 10, 1]] }, flow: { available: true, at: 1, bid: 3150, ask: 3150.2, spread: 0.2, spreadTicks: 2, pressure: 0, label: "Balanced" } };
  render(<OrderBook symbol="TCS" streaming marketHours quote={null} />);
  expect(document.querySelector(".ob__spread").getAttribute("data-tip")).toMatch(/One tick is ₹0\.10? at this price/);
});
