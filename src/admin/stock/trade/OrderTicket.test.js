// The order ticket opened from the Desk's trade plan (27 Dec 2026). Found by walking the made-up trading day in a browser:
// the ticket came up filled in, and its Buy button did nothing — the browser refused the form because the plan's risk
// (₹779) was not a multiple of the "Risk ₹" field's step of 100. A browser checks every field's step before a form is
// submitted, so each field's step has to admit the figures the plan itself gives, on the stock's own price step.
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import OrderTicket from "./OrderTicket";
import { bookStore } from "./liveBook";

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

/* ---- 28 Dec 2026: the audit's findings on the ticket */

const LTP = (url) => Promise.resolve(/quotes/.test(url) ? { quotes: { SBIN: { last: 809.15 } } } : { ok: true, checks: [], charges: { total: 51 }, margin: 1, available: 5, nudges: [] });

test("a re-render of the page behind the ticket never pulls the cursor out of the field being typed in", async () => {
  mockApi.mockImplementation(LTP);
  const el = (n) => <OrderTicket key="1" prefill={PLAN} enabled connected limits={null} onClose={() => n} onPlaced={() => {}} />;
  const { rerender } = render(el(1));
  await flush();
  const price = screen.getByLabelText("Price");
  price.focus();
  rerender(el(2)); // a new onClose, as the page passes on every price
  await flush();
  expect(document.activeElement).toBe(price);
});

test("an order whose answer was lost is not offered for sending again until its absence has been checked", async () => {
  let n = 0;
  mockApi.mockImplementation((url) => {
    if (!/trading\/orders/.test(url)) return LTP(url);
    n += 1;
    return Promise.reject(Object.assign(new Error("The server took too long to answer."), { status: 504, code: "timeout" }));
  });
  open(PLAN);
  await flush();
  fireEvent.click(screen.getByRole("button", { name: "Buy" }));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Yes, place buy order" }));
  });
  expect(screen.getByText("Not known whether this order reached Zerodha.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Buy$|place buy order/ })).toBeNull();
  expect(n).toBe(1);
  fireEvent.click(screen.getByRole("button", { name: "I checked: it is not there" }));
  expect(screen.getByRole("button", { name: "Buy" })).toBeTruthy();
});

test("a refused order goes back to the form at once", async () => {
  mockApi.mockImplementation((url) => (/trading\/orders/.test(url) ? Promise.reject(Object.assign(new Error("Over your limit."), { status: 422, code: "over_limit" })) : LTP(url)));
  open(PLAN);
  await flush();
  fireEvent.click(screen.getByRole("button", { name: "Buy" }));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Yes, place buy order" }));
  });
  expect(screen.getByRole("button", { name: "Buy" })).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toBe("Over your limit.");
});

test("a stop-market entry is sized from its trigger, where it fills, not from the last price", async () => {
  mockApi.mockImplementation((url) => Promise.resolve(/quotes/.test(url) ? { quotes: { SBIN: { last: 98 } } } : {}));
  open({ symbol: "SBIN", side: "BUY", type: "SL-M", trigger: 100, quantity: 1, plan: { stop: 95, target: 110, risk: 1000 } });
  await flush();
  expect(document.body.textContent).toMatch(/\b200\b/); // 1,000 over 5 a share; measured from 98 it said 333
  expect(document.body.textContent).not.toMatch(/\b333\b/);
});

/* ---- 30 Dec 2026: a stop-loss with an entry is the default choice */

const entryDesk = (over = {}) => mockApi.mockImplementation((url) => Promise.resolve(/quotes/.test(url) ? { quotes: { SBIN: { last: 800 } } } : /preview/.test(url) ? { ok: true, checks: [], nudges: [], margin: 1, available: 5, stopHint: { price: 784, from: "2% from the price, the distance the Loss Shield assumes" }, ...over } : { orderId: "7" }));
const timed = async (fn) => {
  jest.useFakeTimers();
  try {
    await fn();
  } finally {
    jest.useRealTimers();
  }
};
const buy = () => screen.getByRole("button", { name: "Buy" });

test("an intraday entry opens with a stop filled in and said where it is from; the stop typed by hand is never replaced", () =>
  timed(async () => {
    entryDesk();
    open({ symbol: "SBIN", side: "BUY", quantity: 10 });
    await flush();
    expect(screen.getByLabelText("With a stop-loss").checked).toBe(true);
    expect(buy().disabled).toBe(true); // no stop yet and none declined
    expect(document.body.textContent).toContain("Name your stop-loss price, or choose to enter without one.");
    await afterCheck();
    expect(screen.getByLabelText("Stop").value).toBe("784");
    expect(document.body.textContent).toContain("Stop filled in: 2% from the price, the distance the Loss Shield assumes.");
    expect(buy().disabled).toBe(false);
    fireEvent.change(screen.getByLabelText("Stop"), { target: { value: "790" } });
    fireEvent.click(screen.getByLabelText("Limit"));
    fireEvent.change(screen.getByLabelText("Price"), { target: { value: "799" } });
    await afterCheck();
    expect(screen.getByLabelText("Stop").value).toBe("790");
    // 31 Dec 2026: the stop goes by itself at the fill unless that is unticked, and the confirmation says this press approves both
    expect(screen.getByLabelText("Place this stop at the exchange as soon as the entry fills").checked).toBe(true);
    fireEvent.click(buy());
    expect(document.body.textContent).toContain("this press approves it too, and it is sent the moment this one fills");
    fireEvent.click(screen.getByRole("button", { name: "Yes, place buy order" }));
    await flush();
    const sent = calls(/trading\/orders/, "POST");
    expect(sent).toHaveLength(1); // the entry only: the ticket itself never sends the stop (the server does, at the fill)
    expect(sent[0].stop).toBe(790);
    expect(sent[0].autoStop).toBe(true);
  }));

test("1 Jan 2027: a stop field being cleared to type another is not filled in under the finger; left empty, it is", () =>
  timed(async () => {
    entryDesk();
    open({ symbol: "SBIN", side: "BUY", quantity: 10, plan: { stop: 790, target: 820 } });
    await flush();
    await afterCheck();
    const stop = screen.getByLabelText("Stop");
    fireEvent.focus(stop);
    fireEvent.change(stop, { target: { value: "" } });
    await afterCheck();
    expect(stop.value).toBe("");
    expect(buy().disabled).toBe(true);
    // why it cannot go stands in the same bar as the button
    expect(screen.getByRole("alert").closest("footer")).toBe(buy().closest("footer"));
    fireEvent.blur(stop);
    await flush();
    expect(stop.value).toBe("784");
  }));

test("1 Jan 2027: an after-market entry does not promise a stop that goes by itself", () =>
  timed(async () => {
    entryDesk();
    open({ symbol: "SBIN", side: "BUY", quantity: 10 });
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /More/ }));
    fireEvent.click(screen.getByLabelText("After-market order (AMO)"));
    await afterCheck();
    expect(screen.queryByLabelText("Place this stop at the exchange as soon as the entry fills")).toBe(null);
    expect(document.body.textContent).toContain("When the entry fills, one press on “Place the stop” sends it.");
    fireEvent.click(buy());
    fireEvent.click(screen.getByRole("button", { name: "Yes, place buy order" }));
    await flush();
    const sent = calls(/trading\/orders/, "POST");
    expect(sent[0].variety).toBe("amo");
    expect(sent[0].autoStop).toBeUndefined();
  }));

test("31 Dec 2026: unticked, the stop waits for the owner's own press after the fill, and the choice is remembered", () =>
  timed(async () => {
    entryDesk();
    const first = open({ symbol: "SBIN", side: "BUY", quantity: 10 });
    await flush();
    await afterCheck();
    fireEvent.click(screen.getByLabelText("Place this stop at the exchange as soon as the entry fills"));
    expect(document.body.textContent).toContain("When the entry fills, one press on “Place the stop” sends it.");
    fireEvent.click(buy());
    expect(document.body.textContent).toContain("once this one fills, one press on “Place the stop” sends it");
    fireEvent.click(screen.getByRole("button", { name: "Yes, place buy order" }));
    await flush();
    const sent = calls(/trading\/orders/, "POST");
    expect(sent[0].stop).toBe(784);
    expect(sent[0].autoStop).toBeUndefined();
    if (first && first.unmount) first.unmount();
    open({ symbol: "SBIN", side: "BUY", quantity: 10 });
    await flush();
    await afterCheck();
    expect(screen.getByLabelText("Place this stop at the exchange as soon as the entry fills").checked).toBe(false);
    window.localStorage.removeItem("vpt.ticket.autostop");
  }));

test("going without a stop is a choice, and is said before the press", () =>
  timed(async () => {
    entryDesk();
    open({ symbol: "SBIN", side: "BUY", quantity: 10 });
    await flush();
    await afterCheck();
    fireEvent.click(screen.getByLabelText("Without one"));
    expect(document.body.textContent).toContain("nothing at the exchange limits the loss until you place one");
    fireEvent.click(buy());
    expect(document.body.textContent).toContain("No stop-loss goes with this entry.");
    fireEvent.click(screen.getByRole("button", { name: "Yes, place buy order" }));
    await flush();
    expect(calls(/trading\/orders/, "POST")[0].stop).toBeUndefined();
  }));

test("an order that closes is never asked for a stop: a stop order itself, or one against what the live book holds", async () => {
  const { unmount } = open({ symbol: "SBIN", side: "SELL", product: "MIS", type: "SL-M", quantity: 10, trigger: 790, closes: true });
  await flush();
  expect(screen.queryByLabelText("Without one")).toBeNull();
  expect(screen.getByRole("button", { name: "Sell" }).disabled).toBe(false);
  // 31 Dec 2026: and it goes marked reduceOnly, so the server never lets it open a position the other way
  fireEvent.click(screen.getByRole("button", { name: "Sell" }));
  fireEvent.click(screen.getByRole("button", { name: "Yes, place sell order" }));
  await flush();
  expect(calls(/trading\/orders/, "POST")[0]).toMatchObject({ side: "SELL", type: "SL-M", quantity: 10, reduceOnly: true });
  unmount();
  bookStore.set({ available: true, positions: [{ symbol: "SBIN", exchange: "NSE", product: "MIS", quantity: 10 }] });
  open({ symbol: "SBIN", side: "SELL", quantity: 10 });
  await flush();
  expect(screen.queryByLabelText("Without one")).toBeNull();
  expect(screen.getByRole("button", { name: "Sell" }).disabled).toBe(false);
  act(() => bookStore.set(null));
});
