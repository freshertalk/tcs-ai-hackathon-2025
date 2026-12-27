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

/* ---- the Loss Shield on the ticket (27 Dec 2026) */

const SHIELD_OK = { id: "shield", ok: true, text: "Loss Shield: At your stop it would lose about ₹778 of the ₹5,000 allowed." };
const SHIELD_NO = { id: "shield", ok: false, text: "Loss Shield: no stop is named, so the loss is measured 2% from the price: about ₹9,000, above your limit for one trade (1% of capital): ₹5,000. Name your stop in the exit plan (a closer stop allows a larger order), or lower the quantity: 308 or fewer would fit." };
const preview = (shield) => ({ ok: shield.ok, margin: 24920, available: 500000, enough: true, charges: { total: 51 }, checks: [{ id: "switch", ok: true, text: "Trading is ON." }, shield], shield: { ok: shield.ok, code: shield.ok ? "" : "shield_loss", risk: { loss: 778, distance: 5.05, named: shield.ok, allowed: 5000, maxQty: 990 } }, nudges: [] });
const calls = (re, method) => mockApi.mock.calls.filter(([url, o]) => re.test(url) && o && o.method === method).map(([, o]) => o.body);
const afterCheck = async () => {
  await act(async () => {
    jest.advanceTimersByTime(400);
  });
  await flush();
};

test("the stop named in the exit plan goes with the check and with the order, and the shield's verdict is shown before the press", async () => {
  jest.useFakeTimers();
  try {
    mockApi.mockImplementation((url) => Promise.resolve(/quotes/.test(url) ? { quotes: { SBIN: { last: 809.15 } } } : /preview/.test(url) ? preview(SHIELD_OK) : { orderId: "1" }));
    open(PLAN);
    await flush();
    await afterCheck();
    expect(calls(/preview/, "POST").pop()).toMatchObject({ symbol: "SBIN", side: "BUY", quantity: 154, stop: 804.05 });
    expect(screen.getByText(SHIELD_OK.text)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Buy" }));
    await flush();
    // still there on the last screen before the order
    expect(screen.getByText(SHIELD_OK.text)).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Yes, place buy order" }));
    });
    const sent = calls(/trading\/orders/, "POST");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ symbol: "SBIN", quantity: 154, stop: 804.05, confirm: true });
  } finally {
    jest.useRealTimers();
  }
});

test("a refusal by the Loss Shield is on the ticket in the server's words, with the size that fits; with no exit plan no stop is sent", async () => {
  jest.useFakeTimers();
  try {
    mockApi.mockImplementation((url) => Promise.resolve(/quotes/.test(url) ? { quotes: { SBIN: { last: 809.15 } } } : preview(SHIELD_NO)));
    open({ symbol: "SBIN", exchange: "NSE", side: "BUY", product: "MIS", type: "LIMIT", quantity: 556, price: 809.1, tick: 0.05 });
    await flush();
    await afterCheck();
    const body = calls(/preview/, "POST").pop();
    expect(body).toMatchObject({ symbol: "SBIN", quantity: 556 });
    expect("stop" in body).toBe(false);
    const note = screen.getByText(SHIELD_NO.text);
    expect(note.className).toContain("is-warn");
    expect(note.textContent).toMatch(/308 or fewer would fit/);
  } finally {
    jest.useRealTimers();
  }
});
