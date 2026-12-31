// The stop offered after an entry (28 Dec 2026, finding L18): a market order's fill can reach the page before the answer to the
// order itself. The strip must then say "filled" at once, and never wait for a fill that has already been told.
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { TradeProvider, useTrade } from "./TradeContext";

const mockHandlers = {};
let mockPlaced = null;
const mockSent = [];
let mockAnswer = null;
let mockLiveFails = false;
const mockReads = [];
jest.mock("../../api", () => ({
  api: (url, o) => {
    if (mockLiveFails && /trading\/live/.test(url)) return Promise.reject(new Error("no answer"));
    if (!/trading\/orders/.test(url)) return Promise.resolve({ enabled: true, connected: true, limits: {} });
    mockSent.push(o.body);
    return mockAnswer instanceof Error ? Promise.reject(mockAnswer) : Promise.resolve(mockAnswer);
  },
}));
jest.mock("../../auth", () => ({ useAuth: () => ({ user: { role: "superadmin" } }) }));
jest.mock("../../visible", () => ({ everyVisible: (fn) => { mockReads.push(fn); return () => {}; } }));
jest.mock("../../transport", () => ({ openStream: () => ({ addEventListener: (k, fn) => (mockHandlers[k] = fn), close: () => {} }) }));
jest.mock("./DailyGoal", () => ({ chime: () => {}, useDailyGoal: () => ({ goal: null, reload: () => {}, push: () => {} }) }));
jest.mock("./OrderTicket", () => (p) => {
  mockPlaced = p.onPlaced;
  return null;
});

const Open = () => {
  const t = useTrade();
  return t ? <button onClick={() => t.openTicket({ symbol: "SBIN", side: "BUY" })}>buy</button> : null;
};
const update = (id, status) => act(async () => mockHandlers.order({ data: JSON.stringify({ update: { id, status } }) }));
const place = async (id, plan = { stop: 792 }, more = {}) => {
  await act(async () => fireEvent.click(screen.getByText("buy")));
  await act(async () => mockPlaced({ orderId: id, ...more }, { symbol: "SBIN", exchange: "NSE", side: "BUY", product: "MIS", quantity: 10 }, plan));
};
const bar = () => document.querySelector(".tr-follow");
const press = () => act(async () => fireEvent.click(screen.getByRole("button", { name: "Place the stop" })));
beforeEach(async () => {
  mockSent.length = 0;
  mockAnswer = { orderId: "s1" };
  global.EventSource = function EventSource() {};
  await act(async () => {
    render(
      <TradeProvider>
        <Open />
      </TradeProvider>
    );
  });
});

test("the usual order: sent, then filled", async () => {
  await place("1");
  expect(document.body.textContent).toContain("Entry sent.");
  await update("1", "COMPLETE");
  expect(document.body.textContent).toContain("Entry filled.");
});

test("the fill came first: the stop can be placed at once", async () => {
  await update("2", "COMPLETE");
  await place("2");
  expect(document.body.textContent).toContain("Entry filled.");
});

test("refused before the answer came: no stop is offered for a position that does not exist", async () => {
  await update("3", "REJECTED");
  await place("3");
  expect(document.querySelector(".tr-follow")).toBeNull();
});

test("30 Dec 2026: once it has filled, one press sends the stop; nothing goes before the press or before the fill", async () => {
  await place("4");
  expect(screen.getByRole("button", { name: "Place the stop" }).disabled).toBe(true);
  await update("4", "COMPLETE");
  expect(mockSent).toHaveLength(0);
  await press();
  expect(mockSent).toHaveLength(1);
  expect(mockSent[0]).toMatchObject({ symbol: "SBIN", exchange: "NSE", side: "SELL", product: "MIS", type: "SL-M", quantity: 10, trigger: 792, reduceOnly: true, confirm: true });
  expect(mockSent[0].clientRef).toBeTruthy();
  expect(bar()).toBeNull();
});

test("30 Dec 2026: an entry with no stop is said plainly, with the stop the server offers one press away; a refusal stays on the strip", async () => {
  await place("5", null, { bare: { stop: { price: 784, from: "2% from the price, the distance the Loss Shield assumes" } } });
  expect(bar().textContent).toContain("No stop-loss goes with it: sell 10 SBIN if the price reaches ₹784.00. That is 2% from the price");
  await update("5", "COMPLETE");
  mockAnswer = Object.assign(new Error("Not sent: the position is closed."), { status: 409, code: "would_open" });
  await press();
  expect(bar().textContent).toContain("Not sent: the position is closed.");
});

test("30 Dec 2026: the server's word of a fill brings the strip to every page; a stop that rests, or a close, takes it away", async () => {
  const notice = (at) => act(async () => mockHandlers.notice({ data: JSON.stringify({ notice: { level: "warn", kind: "no-stop", title: "INFY is open with no stop-loss", text: "x", symbol: "INFY", at, entry: { orderId: "9", exchange: "NSE", symbol: "INFY", side: "SELL", product: "MIS", quantity: 4, stop: 1530, from: "x", named: false } } }) }));
  await notice(new Date(Date.now() - 10 * 60000).toISOString());
  expect(bar()).toBeNull(); // told late, to a tab that slept: the position may be gone
  await notice(new Date().toISOString());
  expect(bar().textContent).toContain("Entry filled. No stop-loss goes with it: buy 4 INFY");
  await act(async () => mockHandlers.order({ data: JSON.stringify({ update: { id: "10", status: "TRIGGER PENDING", symbol: "INFY", side: "BUY" } }) }));
  expect(bar()).toBeNull();
});

test("30 Dec 2026: what filled before the rest was cancelled is still offered a stop, for that quantity", async () => {
  await place("6");
  await act(async () => mockHandlers.order({ data: JSON.stringify({ update: { id: "6", status: "CANCELLED", filled: 4, quantity: 10, symbol: "SBIN", side: "BUY" } }) }));
  await press();
  expect(mockSent[0].quantity).toBe(4);
});

test("31 Dec 2026: a stop for some of the shares leaves the strip up for the rest, and the press sends only those", async () => {
  await place("7");
  await update("7", "COMPLETE");
  await act(async () => mockHandlers.order({ data: JSON.stringify({ update: { id: "8", status: "TRIGGER PENDING", quantity: 6, symbol: "SBIN", side: "SELL", exchange: "NSE", product: "MIS" } }) }));
  expect(bar().textContent).toContain("sell 4 SBIN");
  await press();
  expect(mockSent[0].quantity).toBe(4);
  expect(bar()).toBeNull();
});

test("31 Dec 2026: with neither the stream nor a read for twenty seconds, the book stops saying it is live, and says since when", async () => {
  const { bookStore } = require("./liveBook");
  await act(async () => mockHandlers.book({ data: JSON.stringify({ available: true, live: true, streaming: true, day: 500, open: 1, positions: [] }) }));
  expect(bookStore.get().live).toBe(true);
  const since = Date.now();
  const clock = jest.spyOn(Date, "now").mockReturnValue(since + 25000);
  mockLiveFails = true;
  await act(async () => mockReads.forEach((fn) => fn()));
  mockLiveFails = false;
  clock.mockRestore();
  expect([bookStore.get().live, bookStore.get().day]).toEqual([false, 500]);
  expect(since - bookStore.get().quietSince).toBeLessThan(2000);
  await act(async () => mockHandlers.book({ data: JSON.stringify({ available: true, live: true, streaming: true, day: 520, open: 1, positions: [] }) }));
  expect([bookStore.get().live, bookStore.get().quietSince]).toEqual([true, undefined]);
});

test("31 Dec 2026: a stop the server places at the fill is not offered for a second press; it leaves when it rests", async () => {
  await place("7", { stop: 792, auto: true });
  expect(bar().textContent).toContain("It goes to the exchange by itself the moment the entry fills.");
  await update("7", "COMPLETE");
  expect(bar().textContent).toContain("It is being placed at the exchange now.");
  expect(screen.getByRole("button", { name: "Place the stop" }).disabled).toBe(true);
  await act(async () => mockHandlers.order({ data: JSON.stringify({ update: { id: "71", status: "TRIGGER PENDING", symbol: "SBIN", side: "SELL", quantity: 10 } }) }));
  expect(bar()).toBeNull();
  expect(mockSent).toHaveLength(0); // the page sent nothing

  // Zerodha's own word of the stop is lost: the server's note that it placed it takes the strip away all the same, and counts it once
  await place("70", { stop: 792, auto: true });
  await update("70", "COMPLETE");
  const placed = () => act(async () => mockHandlers.notice({ data: JSON.stringify({ notice: { level: "ok", kind: "stop-placed", title: "SBIN: stop-loss placed", text: "x", symbol: "SBIN", at: new Date().toISOString(), placed: { orderId: "701", entryId: "70", quantity: 10 } } }) }));
  await placed();
  expect(bar()).toBeNull();
  await act(async () => mockHandlers.order({ data: JSON.stringify({ update: { id: "701", status: "TRIGGER PENDING", symbol: "SBIN", side: "SELL", quantity: 10 } }) }));
  await placed();
  expect(bar()).toBeNull();
});

test("31 Dec 2026: when the server could not place it, the strip says why and the press is there at once; so it is after a few seconds of silence", async () => {
  const told = (entry, level, text) => act(async () => mockHandlers.notice({ data: JSON.stringify({ notice: { level, kind: "stop-due", title: "SBIN", text, symbol: "SBIN", at: new Date().toISOString(), entry: { orderId: "8", exchange: "NSE", symbol: "SBIN", side: "BUY", product: "MIS", quantity: 10, of: 10, stop: 792, from: "your plan", named: true, ...entry } } }) }));
  await place("8", { stop: 792, auto: true });
  await told({ auto: true }, "info", "10 filled. Your stop is on its way.");
  expect(screen.getByRole("button", { name: "Place the stop" }).disabled).toBe(true);
  await told({}, "warn", "10 SBIN have no stop at the exchange: Trading is OFF. “Place the stop” sends it, or close the position.");
  expect(bar().textContent).toContain("10 SBIN have no stop at the exchange: Trading is OFF.");
  expect(screen.getByRole("button", { name: "Place the stop" }).disabled).toBe(false);
  await press();
  expect(mockSent[0]).toMatchObject({ side: "SELL", type: "SL-M", quantity: 10, trigger: 792, reduceOnly: true });

  jest.useFakeTimers();
  try {
    await place("9", { stop: 792, auto: true });
    await update("9", "COMPLETE");
    expect(screen.getByRole("button", { name: "Place the stop" }).disabled).toBe(true);
    await act(async () => jest.advanceTimersByTime(8100));
    expect(bar().textContent).toContain("It should rest at the exchange by now");
    expect(screen.getByRole("button", { name: "Place the stop" }).disabled).toBe(false);
  } finally {
    jest.useRealTimers();
  }
});

