// 11 Dec 2026 · one chat for the analyst and the order desk: a command typed in TradeAI is handed to Chat Trade's own door
// and its card is shown in the same thread; nothing is sent or changed before the press on the card.
import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { AuthContext } from "../auth";
import TradeAI from "./TradeAI";
import { QUICK, TRADE_PROMPTS, deskLine, deskWaiting, mergeThread } from "./thread";

const mockCalls = [];
const mockState = { ask: null, message: null, chat: null, status: null, confirm: null, conv: null };
const soon = () => new Date(Date.now() + 55000).toISOString();
const orderCard = (o = {}) => ({
  id: "c1",
  tag: "CT1",
  kind: "entry",
  title: "BUY 10 SBIN at market",
  simulated: true,
  exchange: "NSE",
  product: "MIS",
  status: "waiting",
  confirm: "fast",
  confirmWhy: [],
  confirmText: "I confirm (SIMULATED): buy 10 SBIN at market, NSE intraday (MIS).",
  expiresAt: soon(),
  legs: [{ n: 1, action: "place", symbol: "SBIN", side: "BUY", role: "long", roleText: "buy", quantity: 10, type: "MARKET", price: null, trigger: null, value: 8000 }],
  flags: [],
  checks: [],
  notes: [],
  defaults: [],
  inferred: [],
  ...o,
});
const controlCard = (o = {}) => ({
  id: "k1",
  tag: "",
  kind: "control",
  control: { type: "switch", on: true },
  title: "TURN TRADING ON",
  lines: ["Confirmed order cards will go to Zerodha (NSE, intraday)."],
  legs: [],
  flags: [{ level: "danger", text: "From this press, an order card you confirm goes to Zerodha with real money." }],
  notes: [],
  defaults: [],
  inferred: [],
  simulated: false,
  status: "waiting",
  confirm: "full",
  confirmWhy: ["it lets real orders out"],
  confirmText: "I confirm: turn the Trading switch ON. Orders I confirm will go to Zerodha with real money.",
  expiresAt: soon(),
  checks: [],
  ...o,
});
const deskChat = (reply, text = "100 sbin kharid lo") => ({
  id: "t1",
  title: text,
  messages: [
    { id: "o1", role: "owner", text, at: new Date(Date.now() - 1000).toISOString(), cards: [] },
    { id: "a1", role: "assistant", text: "", at: new Date().toISOString(), cards: [], ...reply },
  ],
});

jest.mock("../api", () => ({
  api: (url, opts = {}) => {
    mockCalls.push([url, opts.method || "GET", opts.body]);
    if (url === "/api/admin/tradeai/ask") return Promise.resolve(typeof mockState.ask === "function" ? mockState.ask(opts.body) : mockState.ask || {});
    if (url === "/api/admin/chattrade/message") return Promise.resolve(typeof mockState.message === "function" ? mockState.message(opts.body) : mockState.message || {});
    if (url === "/api/admin/chattrade/status") return Promise.resolve(mockState.status || { now: Date.now(), mode: "paper", simulated: true, trading: { enabled: false, connected: true }, locked: null });
    if (url.startsWith("/api/admin/chattrade/chats/")) return mockState.chat ? Promise.resolve({ chat: mockState.chat }) : Promise.reject(new Error("There is no such chat."));
    if (/^\/api\/admin\/chattrade\/cards\/[^/]+\/confirm$/.test(url)) return Promise.resolve(mockState.confirm || {});
    if (url.startsWith("/api/admin/tradeai/job/")) return Promise.resolve({});
    if (url.startsWith("/api/admin/tradeai/prompts")) return Promise.resolve({ frequent: [], recent: [], ready: [], positions: [], watchlists: [], person: { first: "Test" } });
    if (url.startsWith("/api/admin/tradeai/suggest")) return Promise.resolve({ suggestions: [{ text: "How is SBIN?", why: "Watchlist", kind: "stock", symbol: "SBIN" }], positions: 0 });
    if (url.startsWith("/api/admin/tradeai/convs/") && mockState.conv) return Promise.resolve(mockState.conv);
    if (url.startsWith("/api/admin/market/status")) return Promise.resolve({ mode: "kite", marketHours: true });
    if (url.startsWith("/api/admin/tradeai/convs")) return Promise.resolve({ convs: [] });
    return Promise.resolve({});
  },
}));
jest.mock("react-router-dom", () => {
  const { createElement } = require("react");
  return { Link: ({ to, children, ...rest }) => createElement("a", { href: to, ...rest }, children) };
});

const page = (role = "superadmin") => (
  <AuthContext.Provider value={{ loading: false, user: { email: "o@example.com", name: "Test Person", role }, reload() {} }}>
    <div className="adm">
      <TradeAI />
    </div>
  </AuthContext.Provider>
);
const settle = () => act(async () => new Promise((r) => setTimeout(r, 300)));
const box = () => document.querySelector(".tai-comp textarea");
const type = (text) => {
  fireEvent.change(box(), { target: { value: text } });
  fireEvent.keyDown(box(), { key: "Enter" });
};
const posts = (url) => mockCalls.filter(([u, m]) => u === url && m === "POST");

beforeEach(() => {
  mockCalls.length = 0;
  Object.assign(mockState, { ask: null, message: null, chat: null, status: null, confirm: null, conv: null });
  delete window.webkitSpeechRecognition;
  window.localStorage.clear();
  window.history.replaceState(null, "", "/vdesk/tradeai");
  Element.prototype.scrollTo = function scrollTo() {};
});

/* ------------------------------------------------------------------ the thread, as arithmetic */
test("the analyst's messages and the order desk's turns are one thread, in the order they happened", () => {
  const ta = [
    { id: "q1", role: "user", text: "How is SBIN?", at: "2026-12-07T05:00:00.000Z" },
    { id: "r1", role: "assistant", text: "Up.", at: "2026-12-07T05:00:02.000Z" },
    { id: "q2", role: "user", text: "should I buy SBIN?", at: "2026-12-07T05:02:01.000Z" },
  ];
  const ct = [
    { id: "o1", role: "owner", text: "buy 10 sbin", at: "2026-12-07T05:01:00.000Z" },
    { id: "a1", role: "assistant", text: "", at: "2026-12-07T05:01:03.000Z", cards: [{ id: "c1", status: "waiting", expiresAt: "2026-12-07T05:02:03.000Z" }] },
    { id: "o2", role: "owner", text: "should I buy SBIN?", at: "2026-12-07T05:02:00.000Z" },
    { id: "a2", role: "assistant", text: "", at: "2026-12-07T05:02:00.500Z", cards: [], handoff: { to: "analyst", question: "should I buy SBIN?" } },
  ];
  const t = mergeThread(ta, ct);
  expect(t.map((x) => x.m.id)).toEqual(["q1", "r1", "o1", "a1", "q2"]);
  expect(t.map((x) => x.ti)).toEqual([0, 1, -1, -1, 2]);
  // a question handed to the analyst is shown once: as the analyst's question
  expect(t.some((x) => x.m.id === "o2" || x.m.id === "a2")).toBe(false);
  // a message still being sent is last
  expect(mergeThread(ta, [{ id: "l", role: "owner", text: "x", at: "not a time" }]).pop().m.id).toBe("l");
  expect(mergeThread([], [])).toEqual([]);
  // a control card says itself what was done: the server's note with the same words is not repeated under it
  const done = [
    { id: "a", role: "assistant", at: "2026-12-07T05:01:03.000Z", cards: [{ id: "k1", status: "done", result: "Trading is OFF." }] },
    { id: "s", role: "server", at: "2026-12-07T05:01:09.000Z", text: "Trading is OFF.", cardId: "k1", done: true },
    { id: "s2", role: "server", at: "2026-12-07T05:01:10.000Z", text: "Not done: the market is closed.", cardId: "k1" },
  ];
  expect(mergeThread([], done).map((x) => x.m.id)).toEqual(["a", "s2"]);
});

test("the order desk is waiting only while its question or its open card is the last word", () => {
  const now = Date.parse("2026-12-07T05:01:10.000Z");
  const card = { id: "c1", status: "waiting", expiresAt: "2026-12-07T05:02:03.000Z" };
  const asked = mergeThread([], [{ id: "o", role: "owner", text: "buy sbin", at: "2026-12-07T05:01:00.000Z" }, { id: "a", role: "assistant", at: "2026-12-07T05:01:03.000Z", question: { text: "How many?" }, cards: [] }]);
  expect(deskWaiting(asked, now)).toEqual({ question: true, card: false });
  const carded = mergeThread([], [{ id: "a", role: "assistant", at: "2026-12-07T05:01:03.000Z", cards: [card] }]);
  expect(deskWaiting(carded, now)).toEqual({ question: false, card: true });
  expect(deskWaiting(carded, Date.parse("2026-12-07T05:03:00.000Z"))).toEqual({ question: false, card: false });
  const after = mergeThread([{ id: "q", role: "user", text: "why?", at: "2026-12-07T05:01:20.000Z" }], [{ id: "a", role: "assistant", at: "2026-12-07T05:01:03.000Z", question: { text: "How many?" }, cards: [] }]);
  expect(deskWaiting(after, now)).toEqual({ question: false, card: false });
  expect(deskLine({ text: "Card ready.", cards: [{ kind: "entry", simulated: true, title: "BUY 10 SBIN", status: "waiting" }], links: [{ label: "Positions", href: "/vdesk/stock-report?view=account" }] })).toMatch(/SIMULATED order: BUY 10 SBIN/);
});

test("the prompts cover English, Hinglish and Hindi; a quick command never sends an order by itself", () => {
  const p = TRADE_PROMPTS("SBIN");
  expect(p.some((t) => /kharid lo/.test(t))).toBe(true);
  expect(p.some((t) => /खरीदो/.test(t))).toBe(true);
  expect(p.some((t) => /^Buy 10 SBIN/.test(t))).toBe(true);
  for (const k of QUICK.filter((x) => x.send)) expect(k.text).toMatch(/\?$/); // only a question is sent at a press
});

/* ------------------------------------------------------------------ the page */
test("a command typed in TradeAI goes to the order desk's own door, and its card is shown in the same thread", async () => {
  mockState.ask = { handoff: "trade", kind: "order", why: "An instruction to trade." };
  mockState.message = (body) => ({ conv: "abc123abc123abcd", title: body.text, trade: { chat: "t1", chats: ["t1"] }, chat: deskChat({ cards: [orderCard()], simulated: true }, body.text), reply: { id: "a1", role: "assistant", text: "", cards: [orderCard()], simulated: true } });
  render(page());
  await settle();
  type("100 sbin kharid lo");
  await settle();
  expect(posts("/api/admin/tradeai/ask")[0][2]).toMatchObject({ text: "100 sbin kharid lo" });
  const sent = posts("/api/admin/chattrade/message");
  expect(sent.length).toBe(1);
  expect(sent[0][2]).toEqual({ conv: "", text: "100 sbin kharid lo" });
  // the card, in the main thread, labelled and not yet sent
  expect(screen.getByText("BUY 10 SBIN at market")).toBeTruthy();
  expect(screen.getAllByText("SIMULATED").length).toBeGreaterThan(0);
  expect(screen.getByText("to the order desk")).toBeTruthy();
  expect(screen.getByText("Order desk")).toBeTruthy();
  expect(posts("/api/admin/chattrade/cards/c1/confirm").length).toBe(0);
  expect(window.location.search).toBe("?c=abc123abc123abcd");
  // the owner's press, and only that, confirms it
  fireEvent.click(screen.getByRole("button", { name: "Confirm (SIMULATED)" }));
  await settle();
  expect(posts("/api/admin/chattrade/cards/c1/confirm").length).toBe(1);
  // the next message of this conversation carries it
  mockState.ask = { handoff: "trade", kind: "follow", why: "" };
  type("make it 20");
  await settle();
  expect(posts("/api/admin/tradeai/ask")[1][2]).toMatchObject({ conv: "abc123abc123abcd", text: "make it 20" });
  expect(posts("/api/admin/chattrade/message")[1][2]).toEqual({ conv: "abc123abc123abcd", text: "make it 20" });
});

test("Trading ON is a control card: the box must be ticked before Confirm can be pressed", async () => {
  mockState.ask = { handoff: "trade", kind: "control", why: "" };
  mockState.message = (body) => ({ conv: "abc123abc123abcd", title: body.text, trade: { chat: "t1", chats: ["t1"] }, chat: deskChat({ cards: [controlCard()] }, body.text), reply: { id: "a1", role: "assistant", text: "", cards: [controlCard()] } });
  render(page());
  await settle();
  type("trading on karo");
  await settle();
  expect(screen.getByText("TURN TRADING ON")).toBeTruthy();
  expect(screen.getByText("REAL MONEY")).toBeTruthy();
  expect(screen.getByText(/goes to Zerodha with real money\.$/)).toBeTruthy();
  const confirm = screen.getByRole("button", { name: "Confirm" });
  expect(confirm.disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox"));
  expect(confirm.disabled).toBe(false);
  mockState.confirm = { card: controlCard({ status: "done", result: "Trading is ON. An order card you confirm now goes to Zerodha." }) };
  fireEvent.click(confirm);
  await settle();
  expect(posts("/api/admin/chattrade/cards/k1/confirm")[0][2]).toEqual({ ack: true });
});

test("Exit all needs no sentence and no AI model: one press, straight to the order desk's own door, and its card is shown", async () => {
  mockState.message = () => ({ conv: "abc123abc123abcd", title: "Exit all my positions", trade: { chat: "t1", chats: ["t1"] }, chat: deskChat({ cards: [orderCard()], simulated: true }, "Exit all my positions"), reply: {} });
  render(page());
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "Orders, files and more" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Exit all" }));
  await settle();
  const sent = posts("/api/admin/chattrade/message");
  expect(sent.length).toBe(1);
  expect(sent[0][2].action).toBe("exit_all");
  expect(sent[0][2].text).toBeUndefined();
  expect(posts("/api/admin/tradeai/ask").length).toBe(0); // the analyst is not asked where it belongs
  expect(screen.getByText("BUY 10 SBIN at market")).toBeTruthy();
});

test("the model did not answer: exiting everything and cancelling everything are still one press away", async () => {
  mockState.conv = { id: "abc123abc123abcd", title: "SBIN", updatedAt: new Date().toISOString(), trade: { chat: "t1", chats: ["t1"] }, messages: [] };
  const chat = deskChat({}, "sab nikal do");
  chat.messages[1] = { id: "s1", role: "server", at: new Date().toISOString(), text: "The model did not answer.", error: "model_failed", link: "/vdesk/trading" };
  mockState.chat = chat;
  window.history.replaceState(null, "", "/vdesk/tradeai?c=abc123abc123abcd");
  render(page());
  await settle();
  await settle();
  fireEvent.click(screen.getByRole("button", { name: /Cancel all my waiting orders/ }));
  await settle();
  expect(posts("/api/admin/chattrade/message")[0][2]).toMatchObject({ conv: "abc123abc123abcd", action: "cancel_all" });
});

test("an exit pressed while a new chat's order is still being read stays on the screen when that order's card arrives", async () => {
  let answer;
  mockState.ask = { handoff: "trade", kind: "order", why: "" };
  mockState.message = (b) =>
    b.action
      ? { conv: "eeee00000000eeee", title: "Exit all my positions", trade: { chat: "t2", chats: ["t2"] }, chat: { ...deskChat({ cards: [orderCard({ id: "x1", title: "SQUARE OFF everything" })] }, "Exit all my positions"), id: "t2" }, reply: {} }
      : new Promise((r) => {
          answer = () => r({ conv: "bbbb00000000bbbb", title: "buy 10 sbin", trade: { chat: "t1", chats: ["t1"] }, chat: deskChat({ cards: [orderCard()] }, "buy 10 sbin"), reply: {} });
        });
  render(page());
  await settle();
  type("buy 10 sbin");
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "Orders, files and more" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Exit all" }));
  await settle();
  expect(screen.getByText("SQUARE OFF everything")).toBeTruthy();
  answer();
  await settle();
  expect(screen.getByText("SQUARE OFF everything")).toBeTruthy();
  expect(screen.queryByText("BUY 10 SBIN at market")).toBeNull();
  expect(window.location.search).toContain("eeee00000000eeee");
});

test("no connection: the question goes back into the box, and an order says that nothing reached Zerodha", async () => {
  const gone = () => Promise.reject(Object.assign(new Error("The connection dropped before an answer came. It may have gone through: check before trying again."), { code: "no_connection", status: 0 }));
  mockState.ask = gone;
  render(page());
  await settle();
  type("How is SBIN?");
  await settle();
  expect(box().value).toBe("How is SBIN?");
  expect(screen.getByText(/Your question is back in the box/)).toBeTruthy();
  mockState.ask = { handoff: "trade", kind: "order", why: "" };
  mockState.message = gone;
  type("buy 10 sbin");
  await settle();
  expect(box().value).toBe("buy 10 sbin");
  expect(screen.getByText(/Nothing was sent to Zerodha/)).toBeTruthy();
});

test("a question the order desk hands back is asked of the analyst, once, and is never rerouted", async () => {
  mockState.ask = (body) => (body.as === "ask" ? { conv: "abc123abc123abcd", title: "should I buy sbin", at: 0, asked: { id: "q1", role: "user", text: body.text, at: new Date().toISOString() }, job: { id: "j1", conv: "abc123abc123abcd", steps: [], finishedAt: new Date().toISOString(), error: "", message: { id: "r1", role: "assistant", text: "SBIN leans up.", at: new Date().toISOString() }, reply: { answer: "SBIN leans up.", datapoints: [], actions: [], followups: [], related: [], meta: { tier: "instant", symbols: ["SBIN"], actionable: true } } } } : { handoff: "trade", kind: "order", why: "" });
  mockState.message = (body) => ({ conv: "abc123abc123abcd", title: body.text, trade: { chat: "t1", chats: ["t1"] }, chat: deskChat({ handoff: { to: "analyst", question: body.text } }, body.text), reply: { id: "a1", role: "assistant", text: "", cards: [], handoff: { to: "analyst", question: body.text } } });
  render(page());
  await settle();
  type("sbin buy karna sahi hai abhi");
  await settle();
  await settle();
  const asks = posts("/api/admin/tradeai/ask");
  expect(asks.length).toBe(2);
  expect(asks[1][2]).toMatchObject({ conv: "abc123abc123abcd", text: "sbin buy karna sahi hai abhi", as: "ask" });
  expect(posts("/api/admin/chattrade/message").length).toBe(1);
  expect(screen.getByText("SBIN leans up.")).toBeTruthy();
  // the words are shown once, as the analyst's question
  expect(within(document.querySelector(".tai-thread")).getAllByText("sbin buy karna sahi hai abhi").length).toBe(1);
  expect(screen.queryByText("to the order desk")).toBeNull();
  // the answer offers to act: each button only writes words in the box
  fireEvent.click(screen.getByRole("button", { name: "Buy SBIN…" }));
  expect(box().value).toBe("Buy SBIN ");
  expect(posts("/api/admin/chattrade/message").length).toBe(1);
});

test("the superadmin sees the Trading pill and the quick commands; a press only writes words in the box", async () => {
  mockState.status = { now: Date.now(), mode: "live", simulated: false, trading: { enabled: true, connected: true }, locked: null };
  render(page());
  await settle();
  const pill = screen.getByRole("button", { name: /^Trading is ON/ });
  expect(pill.textContent).toMatch(/LIVE/);
  fireEvent.click(screen.getByRole("button", { name: "Orders, files and more" }));
  const quick = screen.getByRole("group", { name: "Quick commands" });
  fireEvent.click(Array.from(quick.querySelectorAll("button")).find((b) => b.textContent === "Stop-loss"));
  expect(box().value).toBe("Put a stop loss on ");
  expect(posts("/api/admin/tradeai/ask").length).toBe(0);
  expect(posts("/api/admin/chattrade/message").length).toBe(0);
  expect(box().placeholder).toMatch(/type an order/);
  // the Trade prompts are in three languages
  fireEvent.click(screen.getByRole("button", { name: "All prompts" }));
  expect(screen.getByText("SBIN ke 10 share kharid lo")).toBeTruthy();
  expect(screen.getByText("SBIN के 10 शेयर खरीदो")).toBeTruthy();
});

test("someone who is not a superadmin has no order desk: no pill, no commands, no Chat Trade request", async () => {
  render(page("admin"));
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "Files and more" }));
  expect(screen.queryByRole("group", { name: "Quick commands" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "All prompts" }));
  expect(screen.getByRole("region", { name: "Prompt library" }).textContent).not.toMatch(/kharid lo/);
  fireEvent.click(document.querySelector(".tai-tabs button"));
  expect(mockCalls.some(([u]) => u.startsWith("/api/admin/chattrade/"))).toBe(false);
  type("buy 100 sbin");
  await settle();
  expect(posts("/api/admin/chattrade/message").length).toBe(0);
});

test("a saved chat opens with both halves: the analyst's answers and the order desk's cards", async () => {
  mockState.conv = { id: "abc123abc123abcd", title: "SBIN", updatedAt: new Date().toISOString(), trade: { chat: "t1", chats: ["t1"] }, messages: [{ id: "q1", role: "user", text: "How is SBIN?", at: new Date(Date.now() - 60000).toISOString() }, { id: "r1", role: "assistant", text: "SBIN leans up.", at: new Date(Date.now() - 58000).toISOString() }] };
  mockState.chat = deskChat({ cards: [orderCard({ status: "done", legs: [{ n: 1, action: "place", symbol: "SBIN", side: "BUY", role: "long", roleText: "buy", quantity: 10, type: "MARKET", status: "COMPLETE", filled: 10, average: 800.5, ok: true }] })], simulated: true }, "buy 10 sbin");
  window.history.replaceState(null, "", "/vdesk/tradeai?c=abc123abc123abcd");
  render(page());
  await settle();
  await settle();
  expect(mockCalls.some(([u]) => u === "/api/admin/chattrade/chats/t1")).toBe(true);
  const order = ["How is SBIN?", "SBIN leans up.", "buy 10 sbin", "BUY 10 SBIN at market"].map((t) => screen.getByText(t));
  for (let i = 1; i < order.length; i += 1) expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("the microphone listens for English or Hindi, as chosen in the answer menu", async () => {
  const made = [];
  window.webkitSpeechRecognition = function Rec() {
    made.push(this);
    this.start = () => {};
    this.stop = () => {};
    this.abort = () => {};
  };
  render(page());
  await settle();
  fireEvent.click(screen.getByRole("button", { name: /^How to answer/ }));
  expect(screen.getByRole("menuitemradio", { name: /English and Hinglish/ }).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(screen.getByRole("menuitemradio", { name: /Hindi/ }));
  expect(JSON.parse(window.localStorage.getItem("tai.voice.lang"))).toBe("hi-IN");
  fireEvent.click(screen.getByRole("button", { name: "Speak your question" }));
  expect(made[made.length - 1].lang).toBe("hi-IN");
});
