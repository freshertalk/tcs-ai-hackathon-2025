// The order ticket opened from the Desk's trade plan (27 Dec 2026). Found by walking the made-up trading day in a browser:
// the ticket came up filled in, and its Buy button did nothing — the browser refused the form because the plan's risk
// (₹779) was not a multiple of the "Risk ₹" field's step of 100. A browser checks every field's step before a form is
// submitted, so each field's step has to admit the figures the plan itself gives, on the stock's own price step.
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import OrderTicket from "./OrderTicket";

const mockApi = jest.fn();
jest.mock("../../api", () => ({ api: (...a) => mockApi(...a) }));
jest.mock("../../live/prices", () => ({ useLivePrices: () => ({ prices: {} }) }));

const flush = () => act(async () => {});
// made-up figures, as the trade plan hands them over
const PLAN = { symbol: "SBIN", exchange: "NSE", side: "BUY", product: "MIS", type: "LIMIT", quantity: 154, price: 809.1, tick: 0.05, plan: { stop: 804.05, target: 819.25, risk: 779, source: "core" }, note: "Trade plan, grade B: stop ₹804.05, target ₹819.25, risk ₹779." };
const open = (prefill) => render(<OrderTicket prefill={prefill} enabled connected limits={null} onClose={() => {}} onPlaced={() => {}} />);
const form = () => document.querySelector("form");
const offStep = () => [...form().elements].filter((e) => e.willValidate && !e.checkValidity()).map((e) => `${e.value} (step ${e.step})`);

beforeEach(() => {
  mockApi.mockReset();
  mockApi.mockImplementation((url) => Promise.resolve(/quotes/.test(url) ? { quotes: { SBIN: { last: 809.15 }, PAISA: { last: 181.37 } } } : { ok: true, margin: 24920, available: 500000, charges: 51 }));
});

test("the trade plan's ticket can be submitted as it comes: every field admits the plan's own figures", async () => {
  open(PLAN);
  await flush();
  expect(offStep()).toEqual([]);
  expect(form().checkValidity()).toBe(true);
  // one press shows the order in words; nothing has been sent
  fireEvent.click(screen.getByRole("button", { name: "Buy" }));
  await flush();
  expect(screen.getByRole("button", { name: "Yes, place buy order" })).toBeTruthy();
  expect(mockApi.mock.calls.some(([url, o]) => o && o.method === "POST" && /orders/.test(url))).toBe(false);
});

test("the price fields step by the stock's own tick: a 1-paisa stock's plan is not refused", async () => {
  open({ ...PLAN, symbol: "PAISA", quantity: 500, price: 181.37, tick: 0.01, plan: { stop: 180.12, target: 183.24, risk: 625, source: "core" } });
  await flush();
  expect(offStep()).toEqual([]);
  const steps = [...form().querySelectorAll('input[type="number"]')].map((i) => i.step);
  expect(steps.filter((s) => s === "0.01")).toHaveLength(4); // price, trigger, stop, target
});

test("no tick given: 5 paise as before, and 1 paisa when the stock's own price shows it trades in paise", async () => {
  const { unmount } = open({ symbol: "SBIN", side: "BUY", price: 809.1 });
  await flush();
  expect(form().querySelector('input[step="0.05"]')).toBeTruthy();
  expect(offStep()).toEqual([]);
  unmount();
  open({ symbol: "PAISA", side: "BUY", price: 181.37 });
  await flush();
  expect(form().querySelector('input[step="0.01"]')).toBeTruthy();
  expect(offStep()).toEqual([]);
});
