// The Loss Shield's popup (27 Dec 2026): the Exit Guard's card for a position that is LOSING.
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import ExitGuard from "./ExitGuard";

let mockCalls = [];
let mockAnswers = {};
jest.mock("../api", () => ({
  api: (path, opts = {}) => {
    mockCalls.push({ path, method: opts.method || "GET", body: opts.body });
    const a = mockAnswers[`${opts.method || "GET"} ${path}`];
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
const protect = (over = {}) => ({
  id: "xgprot1",
  key: "NSE:SBIN:MIS",
  symbol: "SBIN",
  exchange: "NSE",
  product: "MIS",
  side: "long",
  action: "SELL",
  qty: 100,
  avg: 1200,
  state: "live",
  kind: "protect",
  protect: { rule: "cap", loss: 5192.4, cap: 5000, stop: null },
  createdAt: Date.now(),
  expiresAt: Date.now() + 58000,
  trigger: { best: 1200, bestClock: "", run: 0, pull: 0, need: 0, givebackPct: 0, last: 1149 },
  reasons: ["This position is down ₹5,192.40 after charges. Your limit for one trade is ₹5,000.00."],
  price: { limit: 1148.95, touch: 1148.95, worst: 1148.2, floor: null, band: 0.75, drift: 1.5, last: 1149, bid: 1148.95, ask: 1149.05 },
  money: { gross: -5105, net: -5192.4, bestNet: 0, givenBack: 5192.4, charges: { brokerage: 40, stt: 28.72, exchange: 7.2, sebi: 0.23, gst: 8.54, stamp: 3.6, dp: 0, total: 87.4 } },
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

test("a protective proposal is named Loss Shield and says the loss, why it asks and that there is no floor", async () => {
  mockAnswers[`GET ${URL}`] = state([protect()]);
  render(<ExitGuard armMs={0} />);
  await settle();
  const card = screen.getByRole("group", { name: /Loss Shield SBIN/ });
  const text = card.textContent;
  expect(card.className).toContain("xg-card--protect");
  expect(text).toMatch(/Long 100 · MIS · average ₹1,200\.00/);
  expect(text).toMatch(/Sell 100 at ₹1,148\.95 ?limit/);
  expect(text).toContain("Your limit for one trade is reached");
  expect(text).toMatch(/Loss if closed now ?₹5,192\.40 ?after ₹87\.40 charges/);
  expect(text).toContain("Loss before charges₹5,105.00");
  expect(text).toContain("Your limit for one trade₹5,000.00");
  expect(text).toContain("Lowest it may sell at₹1,148.20");
  // nothing of the profit side: no "net profit", no best reached, no break-even floor (and never a "₹—")
  expect(text).not.toMatch(/Net profit|Best reached|Given back|break-even after charges|₹—/);
  expect(text).toMatch(/already losing, so there is no break-even floor: that price is the only bound/);
  expect(screen.getByRole("button", { name: "Approve exit: sell 100" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Not now" })).toBeTruthy();
  expect(text).toMatch(/Nothing is sent to Zerodha until you press Approve/);
  expect(mockCalls.filter((c) => c.method !== "GET")).toEqual([]);
  expect(screen.getAllByRole("status").some((el) => /Loss Shield: SBIN, long 100\. Sell at ₹1,148\.95, a loss of ₹5,192\.40\. Approve or Not now/.test(el.textContent))).toBe(true);
});

test("the stop the owner named is shown when the price reaching it is the reason", async () => {
  mockAnswers[`GET ${URL}`] = state([protect({ protect: { rule: "stop", loss: 612.3, cap: 5000, stop: 1195 }, reasons: ["The price (₹1,194.90) reached the stop you named with this trade: ₹1,195.00."] })]);
  render(<ExitGuard armMs={0} />);
  await settle();
  const text = screen.getByRole("group", { name: /Loss Shield SBIN/ }).textContent;
  expect(text).toContain("Your stop is reached");
  expect(text).toContain("The stop you named₹1,195.00");
});

test("Approve sends one request with a reference and the price on screen; Not now sends the other", async () => {
  const p = protect();
  mockAnswers[`GET ${URL}`] = state([p]);
  mockAnswers[`POST ${URL}/${p.id}/approve`] = { ...p, state: "working", order: { id: "260001", price: 1148.95, worst: 1148.2, qty: 100, filled: 0, status: "sent", moves: [] } };
  render(<ExitGuard armMs={0} />);
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "Approve exit: sell 100" }));
  await settle();
  const writes = mockCalls.filter((c) => c.method !== "GET");
  expect(writes).toHaveLength(1);
  expect(writes[0].path).toBe(`${URL}/${p.id}/approve`);
  expect(writes[0].body.seen).toBe(1148.95);
  expect(String(writes[0].body.clientRef).length).toBeGreaterThanOrEqual(8);
  expect(mockSnacks[0].title).toBe("Loss Shield");
});

test("a second proposal waits as a chip that says Protect and the loss", async () => {
  mockAnswers[`GET ${URL}`] = state([protect(), protect({ id: "xgprot2", key: "NSE:INFY:MIS", symbol: "INFY", createdAt: Date.now() + 5 })]);
  render(<ExitGuard armMs={0} />);
  await settle();
  const chip = screen.getByRole("button", { name: /Open the INFY exit proposal/ });
  expect(chip.textContent).toMatch(/Protect\? ?INFY ?loss ₹5,192\.40/);
});

test("when the exit is done the result reads as a loss, not as a negative profit", async () => {
  mockAnswers[`GET ${URL}`] = state([protect({ state: "filled", endAt: Date.now(), why: "Filled 100 at ₹1,148.95.", result: { filled: 100, average: 1148.95, gross: -5105, net: -5192.4, charges: { total: 87.4 } } })]);
  render(<ExitGuard armMs={0} />);
  await settle();
  const text = screen.getByRole("group", { name: /Loss Shield SBIN/ }).textContent;
  expect(text).toMatch(/Net loss on 100 ?₹5,192\.40 ?after ₹87\.40 charges/);
  expect(text).not.toMatch(/₹-|−₹-/);
});
