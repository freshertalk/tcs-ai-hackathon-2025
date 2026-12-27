// The stop offered after an entry (28 Dec 2026, finding L18): a market order's fill can reach the page before the answer to the
// order itself. The strip must then say "filled" at once, and never wait for a fill that has already been told.
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { TradeProvider, useTrade } from "./TradeContext";

const mockHandlers = {};
let mockPlaced = null;
jest.mock("../../api", () => ({ api: () => Promise.resolve({ enabled: true, connected: true, limits: {} }) }));
jest.mock("../../auth", () => ({ useAuth: () => ({ user: { role: "superadmin" } }) }));
jest.mock("../../visible", () => ({ everyVisible: () => () => {} }));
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
const place = async (id) => {
  await act(async () => fireEvent.click(screen.getByText("buy")));
  await act(async () => mockPlaced({ orderId: id }, { symbol: "SBIN", exchange: "NSE", side: "BUY", product: "MIS", quantity: 10 }, { stop: 792 }));
};
beforeEach(async () => {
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
