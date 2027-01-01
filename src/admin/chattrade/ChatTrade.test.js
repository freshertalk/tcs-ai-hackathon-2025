import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ChatTrade, { OrderCard, outcomeOf, editable, isOpen, rs, secondsLeft } from "./ChatTrade";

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
const mockSnacks = [];
jest.mock("../ux/snack", () => ({ snack: (text, opts) => mockSnacks.push({ text, ...(opts || {}) }) }));
jest.mock("../dialog/DialogProvider", () => ({ useDialog: () => async () => true }));

const B = "/api/admin/chattrade";
const clock = { date: "2026-12-07", tradingDay: true, nowClock: "10:30", phase: "open", entryCutoff: { clock: "15:10" }, zerodhaSquareOff: { clock: "15:25" } };
const status = (over = {}) => ({
  version: "ct-1",
  mode: "paper",
  simulated: true,
  trading: { enabled: false, connected: true },
  guardian: "off",
  clock,
  locked: null,
  settings: { provider: "auto", model: "", effort: "medium", entryType: "MARKET", exitType: "MARKET", etfs: false, fastConfirm: true, fastMax: 25000, largeValue: 200000, cardSeconds: 60, autoSquareOff: true, circuitGuard: true, circuitExitPct: 1.5, circuitSides: "both", entryCutoffMin: 15, warnMin: 10, squareOffMin: 5, paperCapital: 500000, modelTimeoutSec: 30 },
  model: { ready: true, provider: "anthropic", providerName: "Anthropic", model: "claude-opus-5-5", down: false, lastError: "" },
  eod: { warned: false, done: false, skipped: false, auto: true, warnAt: "15:15", squareOffAt: "15:20" },
  aliases: [],
  panel: "/vdesk/trading",
  waiting: 0,
  ...over,
});
const leg = (o = {}) => ({ n: 1, action: "place", exchange: "NSE", product: "MIS", symbol: "SBIN", name: "STATE BANK OF INDIA", side: "BUY", role: "long", roleText: "BUY (new long)", quantity: 10, how: "10", type: "MARKET", price: null, trigger: null, variety: "regular", iceberg: null, last: 800, value: 8000, position: 0, stop: null, ...o });
const card = (o = {}) => ({
  id: "c1",
  tag: "CTabc",
  kind: "entry",
  exchange: "NSE",
  product: "MIS",
  simulated: true,
  title: "BUY (new long) 10 SBIN at market",
  legs: [leg()],
  short: false,
  flags: [],
  notes: [],
  defaults: ["Order type MARKET (your default for entries)"],
  inferred: [],
  checks: [{ name: "Margin (simulated)", ok: true, text: "₹1,600 needed of ₹5,00,000 available." }],
  margin: { needed: 1600, available: 500000, source: "simulated: value ÷ 5x intraday leverage" },
  value: 8000,
  confirm: "fast",
  confirmWhy: [],
  confirmText: "I confirm (SIMULATED): BUY (new long) 10 SBIN at market, NSE intraday (MIS).",
  createdAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 60000).toISOString(),
  status: "waiting",
  ...o,
});
const chatWith = (messages) => ({ id: "t1", title: "buy 10 sbi", startedAt: "", updatedAt: new Date().toISOString(), messages });
const reply = (cards, extra = {}) => ({ id: "m2", role: "assistant", text: "Here is the order.", cards, simulated: true, ms: 1800, model: "claude-opus-5-5", ...extra });

beforeEach(() => {
  mockCalls = [];
  mockSnacks.length = 0;
  mockAnswers = {
    [`GET ${B}/status`]: status(),
    [`GET ${B}/chats`]: { chats: [] },
  };
});

// lets the presses' requests and the re-reads after them finish
const flush = () => waitFor(() => new Promise((r) => setTimeout(r, 20)));

const boot = async () => {
  render(
    <div className="adm">
      <ChatTrade />
    </div>
  );
  await screen.findAllByText(/^(SIMULATED · paper|LIVE · Zerodha)$/);
};

test("the helpers: time left, open, editable, rupees", () => {
  const now = Date.parse("2026-12-07T05:00:00Z");
  const c = card({ expiresAt: "2026-12-07T05:00:30Z" });
  expect(secondsLeft(c, now)).toBe(30);
  expect(isOpen(c, now)).toBe(true);
  expect(isOpen(c, now + 31000)).toBe(false);
  expect(isOpen({ ...c, status: "sent" }, now)).toBe(false);
  expect(editable(c)).toBe(true);
  expect(editable(card({ kind: "square_off" }))).toBe(false);
  expect(editable(card({ legs: [leg(), leg({ n: 2 })] }))).toBe(false);
  expect(rs(1600)).toBe("₹1,600");
  expect(rs(null)).toBe("—");
});

test("Trading OFF: everything says SIMULATED, and a small card goes with one press", async () => {
  mockAnswers[`POST ${B}/message`] = { chat: chatWith([{ id: "m1", role: "owner", text: "buy 10 sbi" }, reply([card()])]) };
  mockAnswers[`POST ${B}/cards/c1/confirm`] = { card: card({ status: "sent" }) };
  await boot();
  expect(screen.getByText(/every card is SIMULATED/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Your instruction"), { target: { value: "buy 10 sbi" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  const art = await screen.findByRole("article");
  expect(mockCalls.find((c) => c.path === `${B}/message`).body).toEqual({ chatId: "", text: "buy 10 sbi" });
  expect(within(art).getAllByText("SIMULATED").length).toBeGreaterThan(0);
  expect(within(art).getByText("NSE · Intraday (MIS)")).toBeTruthy();
  expect(within(art).getByText(/your default was used/)).toBeTruthy();
  expect(within(art).queryByText("(10)")).toBeNull(); // a plain count is not said twice
  expect(within(art).queryByText(/\(10 shares\)/)).toBeNull();
  const go = within(art).getByRole("button", { name: "Confirm (SIMULATED)" });
  expect(go.disabled).toBe(false);
  fireEvent.click(go);
  await flush();
  const sent = mockCalls.find((c) => c.path === `${B}/cards/c1/confirm`);
  expect(sent.method).toBe("POST");
  expect(sent.body).toEqual({ ack: false });
  expect(within(art).getByText(/Sent/)).toBeTruthy(); // on the card, not in a message over the box
  expect(mockSnacks).toEqual([]);
});

test("a short sell: labelled, and Confirm stays off until the box is ticked", async () => {
  const sh = card({ id: "c2", short: true, simulated: false, confirm: "full", confirmWhy: ["it is a SHORT SELL"], title: "SHORT SELL (new short) 20 INFY at market", confirmText: "I confirm: SHORT SELL (new short) 20 INFY at market, NSE intraday (MIS).", legs: [leg({ symbol: "INFY", side: "SELL", role: "short", roleText: "SHORT SELL (new short)", quantity: 20 })] });
  mockAnswers[`GET ${B}/status`] = status({ mode: "live", simulated: false, trading: { enabled: true, connected: true } });
  mockAnswers[`GET ${B}/chats`] = { chats: [{ id: "t1", title: "sell 20 infy", updatedAt: new Date().toISOString() }] };
  mockAnswers[`GET ${B}/chats/t1`] = { chat: chatWith([{ id: "m1", role: "owner", text: "sell 20 infy" }, reply([sh], { simulated: false })]) };
  mockAnswers[`POST ${B}/cards/c2/confirm`] = { card: { ...sh, status: "sent" } };
  await boot();
  const art = await screen.findByRole("article");
  expect(within(art).getByText("LIVE · Zerodha")).toBeTruthy();
  expect(within(art).getByText(/You hold none of these shares/)).toBeTruthy();
  const go = within(art).getByRole("button", { name: "Confirm — send to Zerodha" });
  expect(go.disabled).toBe(true);
  fireEvent.click(within(art).getByRole("checkbox"));
  expect(go.disabled).toBe(false);
  fireEvent.click(go);
  await flush();
  expect(mockCalls.find((c) => c.path === `${B}/cards/c2/confirm`).body).toEqual({ ack: true });
});

test("an expired card has no buttons and says nothing was sent", async () => {
  mockAnswers[`GET ${B}/chats`] = { chats: [{ id: "t1", title: "x", updatedAt: new Date().toISOString() }] };
  mockAnswers[`GET ${B}/chats/t1`] = { chat: chatWith([reply([card({ expiresAt: new Date(Date.now() - 1000).toISOString() })])]) };
  await boot();
  const art = await screen.findByRole("article");
  expect(within(art).queryByRole("button", { name: /Confirm/ })).toBeNull();
  expect(within(art).getByText(/Expired — nothing was sent/)).toBeTruthy();
});

test("the countdown runs on the server's clock, not the device's", async () => {
  const serverNow = Date.now() + 3 * 86400000; // the device is three days behind the server
  mockAnswers[`GET ${B}/status`] = status({ now: serverNow });
  mockAnswers[`GET ${B}/chats`] = { chats: [{ id: "t1", title: "x", updatedAt: new Date().toISOString() }] };
  mockAnswers[`GET ${B}/chats/t1`] = { chat: chatWith([reply([card({ expiresAt: new Date(serverNow + 30000).toISOString() })])]) };
  await boot();
  const art = await screen.findByRole("article");
  const left = Number(within(art).getByText(/^\d+s$/).textContent.replace("s", ""));
  expect(left).toBeGreaterThan(25);
  expect(left).toBeLessThanOrEqual(30);
});

test("a decline shows the model's words and says nothing was prepared", async () => {
  mockAnswers[`GET ${B}/chats`] = { chats: [{ id: "t1", title: "x", updatedAt: new Date().toISOString() }] };
  mockAnswers[`GET ${B}/chats/t1`] = { chat: chatWith([{ id: "m1", role: "owner", text: "buy 50 reliance for delivery" }, reply([], { text: "", decline: { reason: "delivery_or_holdings", text: "Chat trading does intraday (MIS) only." } })]) };
  await boot();
  expect(await screen.findByText("Chat trading does intraday (MIS) only.")).toBeTruthy();
  expect(screen.getByText(/Not done here: delivery \/ holdings\. Nothing was prepared\./)).toBeTruthy();
  expect(screen.queryByRole("article")).toBeNull();
});

test("the model is down: chat ordering says so and points to the manual order panel", async () => {
  mockAnswers[`GET ${B}/status`] = status({ model: { ready: true, provider: "anthropic", providerName: "Anthropic", model: "claude-opus-5-5", down: true, lastError: "timeout" } });
  await boot();
  const banner = screen.getByRole("alert");
  expect(banner.textContent).toMatch(/unavailable/);
  expect(within(banner).getByRole("link").getAttribute("href")).toBe("/vdesk/trading");
});

test("the kill switch: the first press arms it, the second sends it", async () => {
  mockAnswers[`POST ${B}/kill`] = { text: "Kill switch: 0 orders cancelled.", locked: { day: "2026-12-07" } };
  await boot();
  fireEvent.click(screen.getByRole("button", { name: "Kill switch" }));
  expect(mockCalls.some((c) => c.path === `${B}/kill`)).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: /Press again/ }));
  await flush();
  expect(mockCalls.find((c) => c.path === `${B}/kill`).body).toEqual({ confirm: "KILL" });
});

test("a question's answers are buttons that send the answer as the next message", async () => {
  mockAnswers[`GET ${B}/chats`] = { chats: [{ id: "t1", title: "x", updatedAt: new Date().toISOString() }] };
  mockAnswers[`GET ${B}/chats/t1`] = { chat: chatWith([{ id: "m1", role: "owner", text: "buy hdfc" }, reply([], { text: "HDFCBANK or HDFCLIFE?", question: { about: "stock", text: "HDFCBANK or HDFCLIFE?", options: ["HDFCBANK", "HDFCLIFE"] } })]) };
  mockAnswers[`POST ${B}/message`] = (body) => ({ chat: chatWith([{ id: "m1", role: "owner", text: "buy hdfc" }, { id: "m3", role: "owner", text: body.text }]) });
  await boot();
  fireEvent.click(await screen.findByRole("button", { name: "HDFCBANK" }));
  await flush();
  expect(mockCalls.find((c) => c.path === `${B}/message`).body).toEqual({ chatId: "t1", text: "HDFCBANK" });
});

test("Edit sends the changed figures for the same checks; nothing is sent to the broker from it", async () => {
  mockAnswers[`GET ${B}/chats`] = { chats: [{ id: "t1", title: "x", updatedAt: new Date().toISOString() }] };
  mockAnswers[`GET ${B}/chats/t1`] = { chat: chatWith([reply([card()])]) };
  mockAnswers[`POST ${B}/cards/c1/edit`] = { card: card({ status: "edited" }), replaced: card({ id: "c9", legs: [leg({ quantity: 12 })] }) };
  await boot();
  const art = await screen.findByRole("article");
  fireEvent.click(within(art).getByRole("button", { name: "Edit" }));
  fireEvent.change(within(art).getByLabelText("Shares"), { target: { value: "12" } });
  fireEvent.click(within(art).getByRole("button", { name: "Check again" }));
  await flush();
  const e = mockCalls.find((c) => c.path === `${B}/cards/c1/edit`);
  expect(e.body.quantity).toBe(12);
  expect(e.body.type).toBe("MARKET");
  expect(mockCalls.some((c) => /confirm/.test(c.path))).toBe(false);
});

test("Remember this? saves the name the model offered", async () => {
  mockAnswers[`GET ${B}/chats`] = { chats: [{ id: "t1", title: "x", updatedAt: new Date().toISOString() }] };
  mockAnswers[`GET ${B}/chats/t1`] = { chat: chatWith([reply([card()], { offer: { kind: "stock", phrase: "my bank stock", symbol: "HDFCBANK" } })]) };
  mockAnswers[`POST ${B}/remember`] = { aliases: [] };
  await boot();
  fireEvent.click(await screen.findByRole("button", { name: /Remember “my bank stock” = HDFCBANK/ }));
  await flush();
  expect(mockCalls.find((c) => c.path === `${B}/remember`).body).toEqual({ kind: "stock", phrase: "my bank stock", symbol: "HDFCBANK" });
});

test("a failed send keeps the words in the box and says why", async () => {
  mockAnswers[`POST ${B}/message`] = Object.assign(new Error("Still answering the previous message."), { status: 409 });
  await boot();
  fireEvent.change(screen.getByLabelText("Your instruction"), { target: { value: "buy 5 tcs" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await flush();
  await waitFor(() => expect(screen.getByLabelText("Your instruction").value).toBe("buy 5 tcs"));
  expect(mockSnacks.some((s) => s.tone === "error")).toBe(true);
});

describe("28 Dec 2026: what a pressed card says is what happened", () => {
  test("only a card whose every leg went is a plain Sent", () => {
    expect(outcomeOf({ status: "sent" }).word).toBe("Sent");
    expect(outcomeOf({ status: "partly" })).toEqual({ word: "Partly sent", tone: "warn" });
    expect(outcomeOf({ status: "failed" })).toEqual({ word: "Not sent", tone: "error" });
    expect(outcomeOf({ status: "failed", uncertain: true }).word).toMatch(/Not confirmed/);
  });
  test("a stop the Risk Guardian will place itself is not promised as an order of the chat's", () => {
    render(<OrderCard card={card({ legs: [leg({ stop: { trigger: 790, by: "guardian", text: "Your stop is NOT placed: the Risk Guardian is Live." } })] })} now={Date.now()} />);
    expect(screen.getByText(/the Risk Guardian is Live/)).toBeTruthy();
    expect(screen.queryByText(/Stop-loss after the fill/)).toBeNull();
  });
});

describe("28 Dec 2026: another chat opened while an answer is on its way", () => {
  const late = () => {
    let go;
    const wait = new Promise((r) => { go = r; });
    return [wait, (v) => act(async () => { go(v); await wait; })];
  };
  test("a late answer is not drawn over the chat now on screen", async () => {
    const [answer, arrive] = late();
    mockAnswers[`GET ${B}/chats`] = { chats: [{ id: "t1", title: "first", updatedAt: new Date().toISOString() }, { id: "t2", title: "second", updatedAt: new Date().toISOString() }] };
    mockAnswers[`GET ${B}/chats/t1`] = { chat: chatWith([{ id: "m1", role: "owner", text: "words of the first" }]) };
    mockAnswers[`GET ${B}/chats/t2`] = { chat: { ...chatWith([{ id: "m2", role: "owner", text: "words of the second" }]), id: "t2" } };
    mockAnswers[`POST ${B}/message`] = () => answer;
    await boot();
    expect(await screen.findByText("words of the first")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Your instruction"), { target: { value: "buy 5 tcs" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await flush();
    if (!screen.queryByText("second")) fireEvent.click(screen.getByRole("button", { name: /Chats|History/ }));
    fireEvent.click(screen.getByText("second"));
    await flush();
    expect(screen.getByText("words of the second")).toBeTruthy();
    await arrive({ chat: chatWith([{ id: "m1", role: "owner", text: "words of the first" }, reply([], { text: "a late answer" })]) });
    await flush();
    expect(screen.getByText("words of the second")).toBeTruthy();
    expect(screen.queryByText("a late answer")).toBeNull();
  });
});

describe("1 Jan 2027: the card helps before and after the press", () => {
  const E = `POST ${B}/cards/c1/edit`;
  test("an entry with no stop says so, and one press adds the stop offered", async () => {
    mockAnswers[E] = { replaced: card({ id: "c2" }) };
    render(<OrderCard card={card({ stopHint: { price: 784, from: "2% from the price", risk: 160 } })} now={Date.now()} />);
    expect(screen.getByText("No stop-loss with this order.")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Add a stop at ₹784/ }));
    });
    expect(mockCalls.at(-1)).toMatchObject({ path: `${B}/cards/c1/edit`, body: { stop: 784 } });
  });

  test("an expired card is made again in one press; an old one, or a control, is not offered it", async () => {
    mockAnswers[E] = { replaced: card({ id: "c2" }) };
    const gone = (o) => card({ status: "expired", expiresAt: new Date(Date.now() - 1000).toISOString(), ...o });
    const { rerender } = render(<OrderCard card={gone()} now={Date.now()} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Make it again" }));
    });
    expect(mockCalls.at(-1).body).toEqual({ again: true });
    rerender(<OrderCard card={gone({ createdAt: new Date(Date.now() - 31 * 60000).toISOString() })} now={Date.now()} />);
    expect(screen.queryByRole("button", { name: "Make it again" })).toBeNull();
    rerender(<OrderCard card={gone({ status: "sent" })} now={Date.now()} />);
    expect(screen.queryByRole("button", { name: "Make it again" })).toBeNull();
  });

  test("offline, a press sends nothing and says exactly that", async () => {
    const on = jest.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    render(<OrderCard card={card()} now={Date.now()} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Confirm \(SIMULATED\)/ }));
    });
    on.mockRestore();
    expect(mockCalls).toHaveLength(0);
    expect(mockSnacks.at(-1)).toMatchObject({ title: "You are offline" });
    expect(mockSnacks.at(-1).text).toMatch(/Nothing was sent/);
  });
});

test("the answer of the press is on the card at once, before the chat is read again", async () => {
  mockAnswers[`POST ${B}/cards/c1/confirm`] = { card: card({ status: "sent", legs: [leg({ status: "COMPLETE", filled: 10, average: 800, ok: true })] }) };
  render(<OrderCard card={card()} now={Date.now()} />);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /Confirm \(SIMULATED\)/ }));
  });
  expect(screen.queryByRole("button", { name: /Confirm/ })).toBeNull();
  expect(screen.getByText("COMPLETE", { exact: false })).toBeTruthy();
});

test("a card that will not be sent is one line; a sent one drops what was checked before the press", () => {
  const checks = [{ name: "Margin", ok: true, text: "enough" }];
  const { rerender } = render(<OrderCard card={card({ checks })} now={Date.now()} />);
  expect(screen.getByText("Margin")).toBeTruthy();
  rerender(<OrderCard card={card({ checks, status: "sent" })} now={Date.now()} />);
  expect(screen.queryByText("Margin")).toBeNull();
  rerender(<OrderCard card={card({ checks, status: "failed", failure: "Refused" })} now={Date.now()} />);
  expect(screen.getByText("Margin")).toBeTruthy();
  rerender(<OrderCard card={card({ checks, status: "cancelled" })} now={Date.now()} />);
  expect(screen.queryByText("Margin")).toBeNull();
  expect(screen.getByText(/nothing was sent/)).toBeTruthy();
});
