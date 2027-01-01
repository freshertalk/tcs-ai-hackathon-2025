import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import ExitGuard, { ARM_MS } from "./ExitGuard";
import ExitGuardCard from "./ExitGuardCard";
import { MONEY_ZONES } from "../privacy";

let mockCalls = [];
let mockAnswers = {};
jest.mock("../api", () => ({
  api: (path, opts = {}) => {
    mockCalls.push({ path, method: opts.method || "GET", body: opts.body });
    const key = `${opts.method || "GET"} ${path}`;
    const a = mockAnswers[key];
    if (a instanceof Error) return Promise.reject(a);
    return Promise.resolve(typeof a === "function" ? a(opts.body) : a || {});
  },
}));
jest.mock("../visible", () => ({ everyVisible: () => () => {} }));
jest.mock("../live", () => ({ onTopics: () => () => {} }));
const mockSnacks = [];
jest.mock("../ux/snack", () => ({ snack: (text, opts) => mockSnacks.push({ text, ...(opts || {}) }) }));

const URL = "/api/admin/trading/exit-guard";
const settings = { enabled: true, sensitivity: "balanced", minProfit: 250, approveSecs: 90, snoozeMins: 3, sound: false };
const proposal = (over = {}) => ({
  id: "xgtest1",
  key: "NSE:SBIN:MIS",
  symbol: "SBIN",
  exchange: "NSE",
  product: "MIS",
  side: "long",
  action: "SELL",
  qty: 100,
  avg: 1200,
  state: "live",
  createdAt: Date.now(),
  expiresAt: Date.now() + 58000,
  trigger: { best: 1220, bestClock: "10:42:07 AM", run: 20, pull: 1.6, need: 1.5, givebackPct: 8 },
  reasons: ["It ran ₹20.00 a share in your favour to ₹1,220.00 at 10:42:07 AM and has come back ₹1.60 to ₹1,218.40.", "RSI was stretched at 76 near the high and has turned down to 70."],
  price: { limit: 1218.35, touch: 1218.35, worst: 1218.1, floor: 1200.9, band: 0.25, drift: 1, last: 1218.4, bid: 1218.35, ask: 1218.45 },
  money: { gross: 1835, net: 1744.7, bestNet: 1909.65, givenBack: 164.95, charges: { brokerage: 40, stt: 30.46, exchange: 7.43, sebi: 0.24, gst: 8.58, stamp: 3.6, dp: 0, total: 90.3 } },
  plan: { reuse: null, blocked: null, notes: [] },
  order: null,
  result: null,
  why: "",
  alert: "",
  ...over,
});
const state = (proposals) => ({ now: Date.now(), settings, active: true, why: "", proposals, watching: [] });
const settle = () => act(async () => Promise.resolve());

beforeEach(() => {
  mockCalls = [];
  mockAnswers = {};
  mockSnacks.length = 0;
});

test("with nothing proposed the popup draws nothing at all", async () => {
  mockAnswers[`GET ${URL}`] = state([]);
  render(<ExitGuard armMs={0} />);
  await settle();
  expect(screen.queryByRole("region", { name: "Exit Guard" })).toBeNull();
  expect(screen.queryByRole("group")).toBeNull();
});

test("a proposal shows every figure the owner asked for: price, quantity, profit, each charge, the limits and the reasons", async () => {
  mockAnswers[`GET ${URL}`] = state([proposal()]);
  render(<ExitGuard armMs={0} />);
  await settle();
  const card = screen.getByRole("group", { name: /Exit Guard SBIN/ });
  const text = card.textContent;
  expect(text).toMatch(/Long 100 · MIS · average ₹1,200\.00/);
  expect(text).toMatch(/Sell 100 at ₹1,218\.35 ?limit/);
  expect(text).toMatch(/Net profit ?₹1,744\.70 ?after ₹90\.30 charges/);
  expect(text).toMatch(/Best reached \(high\)₹1,220\.00 · 10:42:07 AM/);
  expect(text).toMatch(/Live price₹1,218\.40/);
  expect(text).toMatch(/Best bid now₹1,218\.35/);
  expect(text).toMatch(/Gross profit₹1,835\.00/);
  expect(text).toMatch(/Given back from the best₹164\.95 \(8%\)/);
  for (const [k, v] of [["Brokerage", "₹40.00"], ["STT", "₹30.46"], ["Exchange", "₹7.43"], ["SEBI fee", "₹0.24"], ["GST", "₹8.58"], ["Stamp duty", "₹3.60"], ["Total charges (estimate)", "₹90.30"]]) expect(text).toContain(`${k} ${v}`);
  expect(text).not.toContain("DP charge"); // an intraday exit has none
  expect(text).toContain("Lowest it may sell at₹1,218.10");
  // the first reason is on the card; the rest and the price rules are one press away, in the same card
  expect(screen.getByText("1 more reason and the price rules")).toBeTruthy();
  expect(text).toMatch(/may follow the price to ₹1,218\.10 at most, and never past ₹1,200\.90 \(break-even after charges\)/);
  expect(text).toMatch(/RSI was stretched at 76/);
  expect(screen.getByRole("timer").textContent).toMatch(/^0:5\d$/);
  expect(screen.getByRole("button", { name: "Approve exit: sell 100" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Not now" })).toBeTruthy();
  expect(text).toMatch(/Nothing is sent to Zerodha until you press Approve/);
  // showing it sends nothing: one read, no write
  expect(mockCalls.filter((c) => c.method !== "GET")).toEqual([]);
  // screen readers hear it
  expect(screen.getAllByRole("status").some((el) => /Sell at ₹1,218\.35, net profit ₹1,744\.70\. Approve or Not now/.test(el.textContent))).toBe(true);
});

test("a short reads as a buy-back at the best offer", async () => {
  mockAnswers[`GET ${URL}`] = state([proposal({ symbol: "INFY", side: "short", action: "BUY", trigger: { best: 1180, bestClock: "", run: 20, pull: 1.6, need: 1.5, givebackPct: 8 }, price: { limit: 1181.65, touch: 1181.65, worst: 1181.9, floor: 1199.1, band: 0.25, drift: 1, last: 1181.6 } })]);
  render(<ExitGuard armMs={0} />);
  await settle();
  const text = screen.getByRole("group", { name: /Exit Guard INFY/ }).textContent;
  expect(text).toMatch(/Short 100/);
  expect(text).toMatch(/Buy back 100 at ₹1,181\.65/);
  expect(text).toMatch(/Best reached \(low\)₹1,180\.00/);
  expect(text).toMatch(/Best offer now₹1,181\.65/);
  expect(text).toMatch(/Highest it may buy at₹1,181\.90/);
  expect(screen.getByRole("button", { name: "Approve exit: buy back 100" })).toBeTruthy();
});

test("Approve sends one request with a reference and the price that was on screen; the card then follows the order", async () => {
  const p = proposal();
  mockAnswers[`GET ${URL}`] = state([p]);
  mockAnswers[`POST ${URL}/xgtest1/approve`] = { ...p, state: "working", order: { id: "260001", price: 1218.35, qty: 100, filled: 0, status: "OPEN" } };
  render(<ExitGuard armMs={0} />);
  await settle();
  mockAnswers[`GET ${URL}`] = state([{ ...p, state: "working", order: { id: "260001", price: 1218.35, qty: 100, filled: 0, status: "OPEN" } }]);
  fireEvent.click(screen.getByRole("button", { name: "Approve exit: sell 100" }));
  await settle();
  await settle();
  const posts = mockCalls.filter((c) => c.method === "POST");
  expect(posts).toHaveLength(1);
  expect(posts[0].path).toBe(`${URL}/xgtest1/approve`);
  expect(posts[0].body.seen).toBe(1218.35);
  expect(posts[0].body.clientRef).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  expect(screen.getByRole("group", { name: /Exit Guard SBIN/ }).textContent).toMatch(/SELL 100 LIMIT ₹1,218\.35 is at Zerodha: 0 of 100 filled/);
  expect(screen.queryByRole("button", { name: /Approve exit/ })).toBeNull();
  expect(mockSnacks[0].text).toMatch(/SELL 100 SBIN LIMIT ₹1,218\.35 sent to Zerodha/);
});

test("when the price moved too far the owner is told nothing was sent, and sees the new price to approve again", async () => {
  const p = proposal();
  mockAnswers[`GET ${URL}`] = state([p]);
  const moved = { ...p, price: { ...p.price, limit: 1216.85, touch: 1216.85, repricedFrom: 1218.35 }, money: { ...p.money, net: 1594.8 }, repriced: true };
  mockAnswers[`POST ${URL}/xgtest1/approve`] = moved;
  render(<ExitGuard armMs={0} />);
  await settle();
  mockAnswers[`GET ${URL}`] = state([moved]);
  fireEvent.click(screen.getByRole("button", { name: "Approve exit: sell 100" }));
  await settle();
  await settle();
  const text = screen.getByRole("group", { name: /Exit Guard SBIN/ }).textContent;
  expect(text).toMatch(/The price moved from ₹1,218\.35 to ₹1,216\.85 while you were deciding, so nothing was sent/);
  expect(text).toMatch(/Sell 100 at ₹1,216\.85/);
  expect(screen.getByRole("button", { name: "Approve exit: sell 100" })).toBeTruthy();
  expect(mockSnacks[0].tone).toBe("warn");
});

test("Not now sends its own request; a refusal from the server is shown in the server's words", async () => {
  const p = proposal();
  mockAnswers[`GET ${URL}`] = state([p]);
  mockAnswers[`POST ${URL}/xgtest1/not-now`] = { ...p, state: "dismissed", why: "You chose Not now. SBIN is left alone for 3 minutes, or until it makes a new high and turns again." };
  const { unmount } = render(<ExitGuard armMs={0} />);
  await settle();
  mockAnswers[`GET ${URL}`] = state([{ ...p, state: "dismissed", why: "You chose Not now. SBIN is left alone for 3 minutes, or until it makes a new high and turns again." }]);
  fireEvent.click(screen.getByRole("button", { name: "Not now" }));
  await settle();
  await settle();
  expect(mockCalls.filter((c) => c.method === "POST").map((c) => c.path)).toEqual([`${URL}/xgtest1/not-now`]);
  expect(screen.getByRole("group", { name: /Exit Guard SBIN/ }).textContent).toMatch(/Set aside.*left alone for 3 minutes/);
  // a finished note can be closed
  fireEvent.click(screen.getByRole("button", { name: "Close the SBIN note" }));
  expect(screen.queryByRole("group", { name: /Exit Guard SBIN/ })).toBeNull();
  unmount();

  mockCalls = [];
  mockSnacks.length = 0;
  mockAnswers[`GET ${URL}`] = state([p]);
  mockAnswers[`POST ${URL}/xgtest1/approve`] = new Error("Trading is switched OFF. Turn the trading switch on first. Nothing was sent.");
  render(<ExitGuard armMs={0} />);
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "Approve exit: sell 100" }));
  await settle();
  await settle();
  expect(mockSnacks[0].text).toMatch(/Trading is switched OFF.*Nothing was sent/);
  expect(mockSnacks[0].tone).toBe("error");
});

test("orders already waiting: a note when the stop-loss will be re-used, and no Approve when the guard will not act", async () => {
  mockAnswers[`GET ${URL}`] = state([proposal({ plan: { reuse: { id: "250777" }, blocked: null, notes: ["Your waiting stop-loss (SELL 100 SL, trigger ₹1,195.00) will be changed into this exit, and changed back if the exit is not filled. There are never two closing orders."] } })]);
  const { unmount } = render(<ExitGuard armMs={0} />);
  await settle();
  expect(screen.getByRole("group", { name: /Exit Guard SBIN/ }).textContent).toMatch(/will be changed into this exit/);
  expect(screen.getByRole("button", { name: "Approve exit: sell 100" }).disabled).toBe(false);
  unmount();
  mockAnswers[`GET ${URL}`] = state([proposal({ plan: { reuse: null, blocked: "2 closing orders are already waiting for this position. The Exit Guard never adds another: close this one from Kite or the Positions page.", notes: [] } })]);
  render(<ExitGuard armMs={0} />);
  await settle();
  expect(screen.getByRole("button", { name: "Approve exit: sell 100" }).disabled).toBe(true);
  expect(screen.getByRole("group", { name: /Exit Guard SBIN/ }).textContent).toMatch(/never adds another/);
});

test("the end of an order is said as it is: done with the net profit, or not filled with what is still open", async () => {
  mockAnswers[`GET ${URL}`] = state([
    proposal({ state: "filled", why: "Filled: sold 100 SBIN at ₹1,218.35.", order: { id: "260001", price: 1218.35, qty: 100, filled: 100, average: 1218.35 }, result: { filled: 100, net: 1744.7, charges: { total: 90.3 } } }),
    proposal({ id: "xgtest2", symbol: "INFY", state: "part", why: "Partly filled: 40 of 100 at ₹1,181.65. The rest was cancelled (It was not filled in time.).", alert: "60 INFY are still open.", result: { filled: 40, net: 690.2, charges: { total: 43.8 } } }),
  ]);
  render(<ExitGuard armMs={0} />);
  await settle();
  const done = screen.getByRole("group", { name: /Exit Guard SBIN/ }).textContent;
  expect(done).toMatch(/Exit done.*Filled: sold 100 SBIN at ₹1,218\.35.*Net profit on 100 ?₹1,744\.70/);
  const part = screen.getByRole("group", { name: /Exit Guard INFY/ }).textContent;
  expect(part).toMatch(/Partly filled.*60 INFY are still open/);
  expect(screen.queryByRole("button", { name: /Approve exit/ })).toBeNull();
});

test("a live proposal can be folded to a small button that keeps the countdown, and opened again", async () => {
  mockAnswers[`GET ${URL}`] = state([proposal()]);
  render(<ExitGuard armMs={0} />);
  await settle();
  fireEvent.click(screen.getByRole("button", { name: /Fold the SBIN exit proposal/ }));
  expect(screen.queryByRole("group", { name: /Exit Guard SBIN/ })).toBeNull();
  const chip = screen.getByRole("button", { name: /Open the SBIN exit proposal: \d+ seconds left/ });
  expect(chip.textContent).toMatch(/Exit\? SBIN net ₹1,744\.70 0:5\d/);
  fireEvent.click(chip);
  expect(screen.getByRole("group", { name: /Exit Guard SBIN/ })).toBeTruthy();
});

test("two positions at once: one card is open, the other waits as a chip, and each is answered on its own", async () => {
  const a = proposal();
  const b = proposal({ id: "xgtest2", key: "NSE:INFY:MIS", symbol: "INFY", side: "short", action: "BUY", price: { limit: 1181.65, touch: 1181.65, worst: 1181.9, floor: 1199.1, band: 0.25, drift: 1, last: 1181.6 }, money: { ...proposal().money, net: 1745.35 } });
  mockAnswers[`GET ${URL}`] = state([a, b]);
  render(<ExitGuard armMs={0} />);
  await settle();
  // the first is open in full; the second is a chip with its net profit and its countdown: never two Approve buttons
  expect(screen.getByRole("group", { name: /Exit Guard SBIN/ })).toBeTruthy();
  expect(screen.queryByRole("group", { name: /Exit Guard INFY/ })).toBeNull();
  expect(screen.getAllByRole("button", { name: /Approve exit/ })).toHaveLength(1);
  const chip = screen.getByRole("button", { name: /Open the INFY exit proposal/ });
  expect(chip.textContent).toMatch(/Exit\? INFY net ₹1,745\.35 0:5\d/);
  // both are announced
  expect(screen.getAllByRole("status").some((el) => /SBIN, long 100.*INFY, short 100/.test(el.textContent))).toBe(true);
  // opening the second folds the first; still one Approve, and it is the second's
  fireEvent.click(chip);
  expect(screen.getByRole("group", { name: /Exit Guard INFY/ })).toBeTruthy();
  expect(screen.queryByRole("group", { name: /Exit Guard SBIN/ })).toBeNull();
  expect(screen.getByRole("button", { name: /Open the SBIN exit proposal/ })).toBeTruthy();
  mockAnswers[`POST ${URL}/xgtest2/approve`] = { ...b, state: "working", order: { id: "260002", price: 1181.65, qty: 100, filled: 0, status: "OPEN" } };
  mockAnswers[`GET ${URL}`] = state([a, { ...b, state: "working", order: { id: "260002", price: 1181.65, qty: 100, filled: 0, status: "OPEN" } }]);
  fireEvent.click(screen.getByRole("button", { name: "Approve exit: buy back 100" }));
  await settle();
  await settle();
  // one order, for the one approved; the other position was not touched and does not open by itself under the next press
  expect(mockCalls.filter((c) => c.method === "POST").map((c) => c.path)).toEqual([`${URL}/xgtest2/approve`]);
  expect(screen.queryByRole("button", { name: /Approve exit/ })).toBeNull();
  expect(screen.getByRole("button", { name: /Open the SBIN exit proposal/ })).toBeTruthy();
  expect(screen.getByRole("group", { name: /Exit Guard INFY/ }).textContent).toMatch(/BUY 100 LIMIT ₹1,181\.65 is at Zerodha/);
});

test("a proposal that arrives while another is open comes as a chip: the card being read is not replaced", async () => {
  jest.useFakeTimers();
  try {
    const a = proposal();
    mockAnswers[`GET ${URL}`] = state([a]);
    render(<ExitGuard armMs={0} />);
    await settle();
    const b = proposal({ id: "xgtest2", key: "NSE:INFY:MIS", symbol: "INFY" });
    mockAnswers[`GET ${URL}`] = state([a, b]);
    await act(async () => {
      jest.advanceTimersByTime(1100); // the once-a-second read while a proposal waits
    });
    await settle();
    expect(screen.getByRole("group", { name: /Exit Guard SBIN/ })).toBeTruthy();
    expect(screen.queryByRole("group", { name: /Exit Guard INFY/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Open the INFY exit proposal/ })).toBeTruthy();
  } finally {
    jest.useRealTimers();
  }
});

test("a card that has just appeared cannot be pressed for a moment, and again after a re-price", async () => {
  jest.useFakeTimers();
  try {
    const p = proposal();
    mockAnswers[`GET ${URL}`] = state([p]);
    render(<ExitGuard />);
    await settle();
    const go = () => screen.getByRole("button", { name: "Approve exit: sell 100" });
    const no = () => screen.getByRole("button", { name: "Not now" });
    expect(go().disabled).toBe(true);
    expect(no().disabled).toBe(true);
    fireEvent.click(go()); // a click that was already on its way when the card landed
    await settle();
    expect(mockCalls.filter((c) => c.method === "POST")).toEqual([]);
    await act(async () => {
      jest.advanceTimersByTime(ARM_MS + 20);
    });
    expect(go().disabled).toBe(false);
    expect(no().disabled).toBe(false);
    // the price moved too far: nothing was sent, the new price is shown, and the second half of a double-click does nothing
    const moved = { ...p, price: { ...p.price, limit: 1216.85, touch: 1216.85, repricedFrom: 1218.35 }, repriced: true };
    mockAnswers[`POST ${URL}/xgtest1/approve`] = moved;
    mockAnswers[`GET ${URL}`] = state([moved]);
    fireEvent.click(go());
    await settle();
    await settle();
    expect(go().disabled).toBe(true);
    fireEvent.click(go());
    await settle();
    expect(mockCalls.filter((c) => c.method === "POST")).toHaveLength(1);
    await act(async () => {
      jest.advanceTimersByTime(ARM_MS * 2 + 20);
    });
    expect(go().disabled).toBe(false);
  } finally {
    jest.useRealTimers();
  }
});

test("the popup's profit and charges follow the hide-amounts preference; its prices stay readable", async () => {
  expect(MONEY_ZONES).toContain(".xg-money");
  mockAnswers[`GET ${URL}`] = state([proposal()]);
  render(<ExitGuard armMs={0} />);
  await settle();
  // (the zone is a class contract with privacy.jsx, so the class itself is what is checked)
  // eslint-disable-next-line testing-library/no-node-access
  const hidden = [...document.querySelectorAll(".xg-money")].map((el) => el.textContent).join(" ");
  expect(hidden).toMatch(/Net profit/);
  expect(hidden).toMatch(/Brokerage/);
  expect(hidden).not.toMatch(/Best bid now|Live price/);
});

test("the Positions card: the settings save at once, its switch is under Controls, with what is watched and the record", async () => {
  mockAnswers[`GET ${URL}`] = {
    ...state([]),
    watching: [{ key: "NSE:SBIN:MIS", symbol: "SBIN", side: "long", qty: 100, avg: 1200, armed: true, best: 1220, run: 20, pull: 0.4, need: 1.5, score: 0, wanted: 2, blocked: null, floor: 1200.9, muted: false }],
  };
  mockAnswers[`GET ${URL}/record?limit=8`] = {
    stats: { proposed: 3, approved: 1, booked: 1744.7, notNow: 1, expired: 1, withdrawn: 0, notFilled: 0, exits: { scored: 1, right: 1, saved: 710 }, waits: { scored: 1, right: 0, cost: 420 } },
    proposals: [{ id: "xg1", symbol: "SBIN", side: "long", qty: 100, state: "filled", createdAt: Date.parse("2026-12-07T05:12:00Z"), price: { limit: 1218.35, first: 1218.35 }, result: { net: 1744.7 }, outcome: { after15: 1211.8, verdict: "exit-better" } }],
  };
  mockAnswers[`PUT ${URL}/settings`] = (body) => ({ settings: { ...settings, ...body } });
  render(<ExitGuardCard />);
  await settle();
  const card = screen.getByRole("region", { name: "Exit Guard" });
  expect(card.textContent).toMatch(/On · 1 position watched/);
  expect(card.textContent).toMatch(/An order is sent only when you press Approve in the popup, and only while Trading is ON/);
  expect(card.textContent).toMatch(/SBIN · long 100₹1,220\.00₹20\.00₹0\.40 \/ ₹1\.50₹1,200\.90Armed: waiting for a turn/);
  expect(card.textContent).toMatch(/1 approved · 1 not now · 1 expired · 0 withdrawn/);
  expect(card.textContent).toMatch(/1 of 1 right/);
  expect(card.textContent).toMatch(/waiting cost ₹420\.00/);
  expect(card.textContent).toMatch(/₹1,211\.80: exiting was better/);
  fireEvent.change(screen.getByLabelText("How early it speaks"), { target: { value: "patient" } });
  await settle();
  expect(screen.queryByLabelText("Exit Guard on")).toBeNull();
  expect(screen.getByRole("link", { name: "Controls" })).toBeTruthy();
  const puts = mockCalls.filter((c) => c.method === "PUT");
  expect(puts.map((c) => c.body)).toEqual([{ sensitivity: "patient" }]);
  // nothing on this card can send an order
  expect(mockCalls.some((c) => c.method === "POST")).toBe(false);
});
