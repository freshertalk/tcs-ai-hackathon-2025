import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { AuthContext } from "../auth";
import TradeAI from "./TradeAI";

const mockCalls = [];
const mockConv = { id: "abc123abc123", title: "SBIN check", updatedAt: new Date().toISOString(), pinned: false, count: 2, preview: "" };
const mockReply = { answer: "### SBIN\n**Hold** while 799 holds.\n\n| Level | Price |\n|---|---|\n| VWAP | 803.2 |", datapoints: [{ label: "P&L", value: "+₹240" }], actions: [{ kind: "corrective", text: "Keep the stop at 799." }], forecast: { lean: "up", horizon: "next 30 minutes", scenarios: ["Above 809: 813"] }, confidence: "medium", followups: [], related: ["Where should I trail my stop on SBIN?"], meta: { used: ["SBIN"], by: ["A", "B", "C"], mergedBy: "A", sec: 12.3, steps: ["Reading SBIN"], models: [] } };
const mockDesk = { symbol: "SBIN", price: 806, changePct: 0.7, lean: "up", agree: { up: 3, down: 0, of: 3 }, horizons: [{ id: "intraday", name: "Rest of today", direction: "up", probability: 0.58, low68: 800, high68: 812, stop: 799.5, targets: [812.5], proven: true }], next: [{ minutes: 15, price: 808.5, low: 804.9, high: 811.6, pUp: 0.64 }], ladder: [{ side: "resistance", price: 812, label: "Day high", holdPct: 61, tests: 140 }, { side: "support", price: 799, label: "Prev low", holdPct: null, tests: 0 }], range: { low90: 791, low68: 797, high68: 814, high90: 820, proven: false } };
// the consultant (6 Dec 2026): the prompts of the person signed in, and an answer that comes back with the question
const mockState = { ask: null, job: null };
const mockPrompts = {
  frequent: [{ text: "Key levels for SBIN", kind: "frequent", n: 4, instant: true }],
  recent: [{ text: "Why is INFY falling?", kind: "recent", instant: false }],
  ready: [{ text: "Brief me — the market, my positions and my watchlist now", kind: "you", instant: true }, { text: "When should I exit my positions?", kind: "position", instant: true }, { text: "Compare INFY and TCS", kind: "watchlist", instant: true }, { text: "Stocks of the Day", kind: "desk", instant: true }],
  positions: ["SBIN"],
  watchlists: [{ name: "IT", symbols: ["INFY", "TCS"], count: 2, open: true }],
  person: { first: "Test" },
};
jest.mock("../api", () => ({
  api: (url, opts = {}) => {
    mockCalls.push([url, opts.method || "GET", opts.body]);
    if (url === "/api/admin/tradeai/ask" && mockState.ask) return Promise.resolve(typeof mockState.ask === "function" ? mockState.ask(opts.body) : mockState.ask);
    if (url.startsWith("/api/admin/tradeai/job/") && mockState.job) return Promise.resolve(typeof mockState.job === "function" ? mockState.job() : mockState.job);
    if (url.startsWith("/api/admin/tradeai/prompts")) return Promise.resolve(mockPrompts);
    if (url.startsWith("/api/admin/tradeai/suggest")) return Promise.resolve({ suggestions: [{ text: "My INFY short is down ₹300 — should I exit or hold?", why: "Open short · −₹300", kind: "position", score: 130 }], positions: 2 });
    if (url.startsWith("/api/admin/tradeai/convs/abc123abc123")) return Promise.resolve({ ...mockConv, messages: [{ id: "m1", role: "user", text: "How is SBIN?" }, { id: "m2", role: "assistant", text: mockReply.answer, reply: mockReply }] });
    if (url.startsWith("/api/admin/tradeai/convs/def456def456")) return Promise.resolve({ ...mockConv, id: "def456def456", title: "SBIN verdict", messages: [{ id: "d1", role: "user", text: "Desk verdict for SBIN" }, { id: "d2", role: "assistant", text: "**SBIN**", reply: { ...mockReply, answer: "**SBIN**", desk: mockDesk } }] });
    if (url.startsWith("/api/admin/tradeai/cards")) return Promise.resolve({ cards: [{ conv: "def456def456", title: "SBIN verdict", at: new Date().toISOString(), symbol: "SBIN", price: 806, lean: "up" }] });
    if (url.startsWith("/api/admin/market/status")) return Promise.resolve({ mode: "kite", marketHours: true });
    if (url.startsWith("/api/admin/tradeai/convs")) return Promise.resolve({ convs: [mockConv] });
    return Promise.resolve({});
  },
}));
jest.mock("react-router-dom", () => {
  const { createElement } = require("react");
  return { Link: ({ to, children, ...rest }) => createElement("a", { href: to, ...rest }, children) };
});

const page = () => (
  <AuthContext.Provider value={{ loading: false, user: { email: "o@example.com", name: "Test Person", role: "superadmin" }, reload() {} }}>
    <div className="adm">
      <TradeAI />
    </div>
  </AuthContext.Provider>
);
const settle = () => act(async () => new Promise((r) => setTimeout(r, 300)));

beforeEach(() => {
  mockCalls.length = 0;
  mockState.ask = null;
  mockState.job = null;
  delete window.webkitSpeechRecognition;
  window.history.replaceState(null, "", "/vdesk/tradeai");
  Element.prototype.scrollTo = function scrollTo() {};
});

test("a new chat greets you, suggests from your open positions, and lists your saved chats", async () => {
  render(page());
  await settle();
  expect(screen.getByText(/, Test$/)).toBeTruthy();
  expect(screen.getByText(/INFY short is down ₹300/)).toBeTruthy();
  expect(screen.getByText("Open short · −₹300")).toBeTruthy();
  expect(screen.getByText(/From your 2 open positions/)).toBeTruthy();
  expect(screen.getByText("SBIN check")).toBeTruthy();
  expect(mockCalls.some(([u]) => u === "/api/admin/tradeai/suggest")).toBe(true);
});

test("opening a saved chat shows the rich answer: table, key numbers, forecast, actions and related questions", async () => {
  render(page());
  await settle();
  fireEvent.click(screen.getByText("SBIN check"));
  await settle();
  expect(screen.getByRole("table")).toBeTruthy();
  expect(screen.getByText("+₹240").className).toMatch(/is-up/);
  expect(screen.getByText(/Leans up/)).toBeTruthy();
  expect(screen.getByText("Keep the stop at 799.")).toBeTruthy();
  expect(screen.getByText("Where should I trail my stop on SBIN?")).toBeTruthy();
  expect(screen.getByText(/merged by A/)).toBeTruthy();
  expect(window.location.search).toBe("?c=abc123abc123");
});

test("searching chats asks the database with the words typed", async () => {
  render(page());
  await settle();
  fireEvent.change(screen.getByLabelText("Search chats"), { target: { value: "vwap" } });
  await settle();
  expect(mockCalls.some(([u]) => u === "/api/admin/tradeai/convs?q=vwap")).toBe(true);
});

test("the answer mode goes with the question, and a suggestion asks at once", async () => {
  window.localStorage.removeItem("tai.mode");
  render(page());
  await settle();
  fireEvent.click(screen.getByRole("button", { name: /^How to answer: Auto/ }));
  fireEvent.click(screen.getByRole("menuitemradio", { name: /Deep/ }));
  expect(screen.getByRole("button", { name: /^How to answer: Deep/ })).toBeTruthy();
  fireEvent.click(screen.getByText(/INFY short is down ₹300/));
  await settle();
  const ask = mockCalls.find(([u, m]) => u === "/api/admin/tradeai/ask" && m === "POST");
  expect(ask).toBeTruthy();
  expect(ask[2]).toMatchObject({ text: "My INFY short is down ₹300 — should I exit or hold?", mode: "deep" });
  expect(JSON.parse(window.localStorage.getItem("tai.mode"))).toBe("deep");
});

/* ------------------------------------------------------------------ attachments (26 Nov 2026) */
const upload = (answer = { id: "a1", kind: "text", name: "plan.csv", chars: 20 }, ok = true) => {
  const calls = [];
  window.fetch = jest.fn((url, init) => {
    calls.push([url, init && init.method, init && init.body]);
    if (init && init.method === "DELETE") return Promise.resolve({ ok: true, json: async () => ({ ok: true }) });
    return Promise.resolve(ok ? { ok: true, json: async () => ({ file: answer }) } : { ok: false, status: 415, json: async () => ({ message: "old.pdf is a PDF, which is not read yet." }) });
  });
  return calls;
};
const box = () => document.querySelector(".tai-comp textarea");

test("the question box is free: no length cap of 1500, room for 4000, and an attach button", async () => {
  render(page());
  await settle();
  expect(box().maxLength).toBe(4000);
  expect(screen.getByRole("button", { name: "Orders, files and more" })).toBeTruthy();
  expect(box().placeholder).toMatch(/type an order/);
});

test("a file chosen with the paperclip is read by the server, shown as a chip, and goes with the question by its id", async () => {
  const calls = upload();
  render(page());
  await settle();
  const input = document.querySelector('.tai-comp input[type="file"]');
  expect(input.accept).toMatch(/\.docx/);
  expect(input.accept).toMatch(/\.xlsx/);
  expect(input.accept).toMatch(/\.csv/);
  fireEvent.change(input, { target: { files: [new File(["symbol,qty\nSBIN,40"], "plan.csv", { type: "text/csv" })] } });
  await settle();
  expect(calls[0][0]).toBe("/api/admin/tradeai/attach?name=plan.csv");
  expect(calls[0][1]).toBe("POST");
  const chip = document.querySelector(".tai-file");
  expect(chip.textContent).toMatch(/plan\.csv/);
  expect(chip.textContent).toMatch(/20 characters/);
  // a file alone is a question
  const send = screen.getByRole("button", { name: "Send" });
  expect(send.disabled).toBe(false);
  fireEvent.change(box(), { target: { value: "What do you make of this?" } });
  fireEvent.click(send);
  await settle();
  const ask = mockCalls.find(([u, m]) => u === "/api/admin/tradeai/ask" && m === "POST");
  expect(ask[2].attachments).toEqual(["a1"]);
  expect(ask[2].text).toBe("What do you make of this?");
  expect(document.querySelector(".tai-comp .tai-file")).toBeNull(); // the chips left with the question
  expect(document.querySelector(".tai-qfiles").textContent).toMatch(/plan\.csv/);
});

test("send waits for a file still being read, and a file alone (no words) can be sent", async () => {
  let release;
  window.fetch = jest.fn(() => new Promise((res) => (release = () => res({ ok: true, json: async () => ({ file: { id: "z9", kind: "text", name: "n.txt", chars: 5 } }) }))));
  render(page());
  await settle();
  fireEvent.change(document.querySelector('.tai-comp input[type="file"]'), { target: { files: [new File(["hello"], "n.txt", { type: "text/plain" })] } });
  await act(async () => new Promise((r) => setTimeout(r, 20)));
  expect(document.querySelector(".tai-file").textContent).toMatch(/Reading…/);
  expect(screen.getByRole("button", { name: /Send|Reading your files/ }).disabled).toBe(true);
  await act(async () => {
    release();
    await new Promise((r) => setTimeout(r, 20));
  });
  expect(screen.getByRole("button", { name: "Send" }).disabled).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await settle();
  const ask = mockCalls.find(([u, m]) => u === "/api/admin/tradeai/ask" && m === "POST");
  expect(ask[2].text).toBe("");
  expect(ask[2].attachments).toEqual(["z9"]);
});

test("a file the server will not read says why on its chip and is not sent; it can be taken off", async () => {
  const calls = upload(null, false);
  render(page());
  await settle();
  fireEvent.change(document.querySelector('.tai-comp input[type="file"]'), { target: { files: [new File(["%PDF-1.7"], "old.pdf", { type: "application/pdf" })] } });
  await settle();
  const chip = document.querySelector(".tai-file");
  expect(chip.className).toMatch(/is-err/);
  expect(chip.textContent).toMatch(/PDF, which is not read yet/);
  expect(screen.getByRole("button", { name: "Send" }).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Remove old.pdf" }));
  expect(document.querySelector(".tai-file")).toBeNull();
  expect(calls.filter((c) => c[1] === "DELETE").length).toBe(0); // nothing was kept on the server
});

test("a screenshot pasted from the clipboard becomes a picture; a very long pasted text becomes a file", async () => {
  const calls = upload({ id: "p1", kind: "image", name: "x", bytes: 3000 });
  render(page());
  await settle();
  const shot = new File([new Uint8Array(30)], "image.png", { type: "image/png" });
  fireEvent.paste(box(), { clipboardData: { files: [shot], getData: () => "" } });
  await settle();
  expect(calls[0][0]).toMatch(/\/attach\?name=pasted-image-\d{6}\.png$/);
  expect(document.querySelector(".tai-file").textContent).toMatch(/Picture/);
  const long = "line of notes\n".repeat(400);
  fireEvent.paste(box(), { clipboardData: { files: [], getData: () => long } });
  await settle();
  expect(calls[1][0]).toBe("/api/admin/tradeai/attach?name=pasted-text.txt");
  expect(box().value).toBe("");
  // a short paste is just text
  fireEvent.paste(box(), { clipboardData: { files: [], getData: () => "SBIN 800" } });
  await settle();
  expect(calls.length).toBe(2);
});

test("files dropped on the box are attached, with a hint while they hover", async () => {
  const calls = upload({ id: "d1", kind: "text", name: "sheet.xlsx", chars: 80 });
  render(page());
  await settle();
  const form = document.querySelector(".tai-comp");
  const dt = { types: ["Files"], files: [new File(["x"], "sheet.xlsx")] };
  fireEvent.dragEnter(form, { dataTransfer: dt });
  expect(document.querySelector(".tai-drop").textContent).toMatch(/Drop to attach/);
  fireEvent.drop(form, { dataTransfer: dt });
  await settle();
  expect(document.querySelector(".tai-drop")).toBeNull();
  expect(calls[0][0]).toBe("/api/admin/tradeai/attach?name=sheet.xlsx");
});

test("the box grows with what is typed: its height follows the text", async () => {
  render(page());
  await settle();
  const el = box();
  Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => 150 });
  fireEvent.change(el, { target: { value: "a\nb\nc\nd\ne" } });
  expect(el.style.height).toBe("150px");
  Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => 2000 });
  fireEvent.change(el, { target: { value: "x".repeat(10) } });
  expect(parseInt(el.style.height, 10)).toBeLessThanOrEqual(340); // then it scrolls inside
  expect(el.style.overflowY).toBe("auto");
});

/* ------------------------------------------------------------- the chat layout of 5 Dec 2026 */
test("every other prompt is one press away: All prompts opens the library, and a prompt goes into the box to be edited", async () => {
  render(page());
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "All prompts" }));
  fireEvent.click(screen.getByRole("button", { name: "Desk verdict for RELIANCE" }));
  expect(box().value).toBe("Desk verdict for RELIANCE");
});

test("the status chip says Kite is connected; a private chat asks with temp and is not a saved chat", async () => {
  render(page());
  await settle();
  expect(screen.getByRole("status", { name: /Kite connected/ }).textContent).toBe("Market open");
  fireEvent.click(screen.getByRole("button", { name: "Start a private chat" }));
  expect(screen.getByText(/Private chat — not saved/)).toBeTruthy();
  fireEvent.click(screen.getByText(/INFY short is down ₹300/));
  await settle();
  const ask = mockCalls.find(([u, m]) => u === "/api/admin/tradeai/ask" && m === "POST");
  expect(ask[2].temp).toBe(true);
});

test("an answer with the engines' verdict draws the desk card: calls by horizon, the next minutes, the range, the ladder", async () => {
  window.history.replaceState(null, "", "/vdesk/tradeai?c=def456def456");
  render(page());
  await settle();
  const card = screen.getByRole("region", { name: "Desk card for SBIN" });
  expect(card.textContent).toMatch(/Engines lean up · 3 of 3/);
  expect(card.textContent).toMatch(/Rest of today/);
  expect(card.textContent).toMatch(/✓ proven/);
  expect(card.textContent).toMatch(/15 min₹808\.50/);
  expect(card.textContent).toMatch(/61% held/);
  expect(card.textContent).toMatch(/not proven/);
  expect(card.textContent).toMatch(/Price now₹806\.00/);
});

test("the sidebar's Engines, Desk cards and Prompt library open as panels; their prompts go into the box", async () => {
  render(page());
  await settle();
  // the sidebar's own entry (a phone and a tablet have the same place in the app bar at the foot)
  fireEvent.click(document.querySelector(".tai-nav").querySelectorAll(".tai-nav__i")[2]);
  expect(screen.getByRole("region", { name: "Engines" }).textContent).toMatch(/Call card/);
  fireEvent.click(screen.getByRole("button", { name: /Key levels for RELIANCE/ }));
  expect(box().value).toBe("Key levels for RELIANCE");
  fireEvent.click(screen.getByRole("button", { name: "Desk cards" }));
  await settle();
  expect(mockCalls.some(([u]) => u === "/api/admin/tradeai/cards")).toBe(true);
  expect(screen.getByRole("region", { name: "Desk cards" }).textContent).toMatch(/SBIN verdict/);
  fireEvent.click(screen.getByRole("button", { name: "Prompt library" }));
  expect(screen.getByRole("region", { name: "Prompt library" }).textContent).toMatch(/Stocks of the Day/);
});

test("how to answer is one menu inside the box; without the owner's choices it holds the modes only", async () => {
  render(page());
  await settle();
  fireEvent.click(screen.getByRole("button", { name: /^How to answer/ }));
  const menu = screen.getByRole("menu", { name: "How to answer" });
  expect(Array.from(menu.querySelectorAll("button > span")).map((x) => x.textContent)).toEqual(["Auto", "Fast", "Deep"]);
  expect(menu.textContent).not.toMatch(/Model|Thinking/);
});

test("the empty chat shows only what is needed: a greeting, the box, at most four suggestions and the way to all prompts", async () => {
  render(page());
  await settle();
  const w = document.querySelector(".tai-welcome");
  // the box: +, how to answer, Send (and the microphone where the browser has one); the suggestions; refresh; All prompts
  expect(w.querySelectorAll(".tai-comp__row button").length).toBeLessThanOrEqual(4);
  expect(w.querySelectorAll(".tai-sugg__list button").length).toBeLessThanOrEqual(4);
  expect(w.querySelectorAll("button").length).toBeLessThanOrEqual(10);
});

/* ------------------------------------------------------------------ the consultant (6 Dec 2026) */
const instantJob = (text) => ({ id: "j1", conv: "feed00feed00", steps: ["Working out what this needs"], startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), error: "", cancelled: false, route: { tier: "instant", intent: "levels" }, reply: { answer: `**${text}** answered from the desk.`, datapoints: [], actions: [], forecast: { lean: "n/a", horizon: "", scenarios: [] }, confidence: "high", followups: [], related: [], meta: { tier: "instant", used: ["SBIN"], by: [], models: [], ms: 180, sec: 0.2, timing: { planMs: 5, readMs: 170, modelMs: 0 } } }, message: { id: "a9", role: "assistant", text: `**${text}** answered from the desk.`, at: new Date().toISOString() } });

test("your ready-made prompts pop up in the box: what you ask most first, your stocks as chips; one press asks, typing narrows them", async () => {
  mockState.ask = (b) => ({ job: instantJob(b.text), conv: "feed00feed00", title: b.text, at: 0, asked: { id: "q9", role: "user", text: b.text, at: new Date().toISOString() } });
  render(page());
  await settle();
  expect(mockCalls.some(([u]) => u === "/api/admin/tradeai/prompts")).toBe(true);
  expect(screen.queryByRole("listbox", { name: "Ready-made prompts" })).toBeNull();
  fireEvent.click(box());
  const list = screen.getByRole("listbox", { name: "Ready-made prompts" });
  expect(list.textContent).toMatch(/You ask often.*Key levels for SBIN.*×4.*You asked lately.*Why is INFY falling\?.*Your positions.*When should I exit my positions\?/);
  // your stocks: the one you hold first, then the open watchlist
  expect(Array.from(list.querySelectorAll(".tai-ready__syms button")).map((b) => b.textContent)).toEqual(["SBIN", "INFY", "TCS"]);
  // typing narrows the list to what matches; the headings go
  fireEvent.change(box(), { target: { value: "compare" } });
  expect(screen.getByRole("listbox", { name: "Ready-made prompts" }).textContent).toMatch(/^Compare INFY and TCS/);
  // the arrow picks, Enter asks it at once
  fireEvent.keyDown(box(), { key: "ArrowDown" });
  fireEvent.keyDown(box(), { key: "Enter" });
  await settle();
  const ask = mockCalls.find(([u, m]) => u === "/api/admin/tradeai/ask" && m === "POST");
  expect(ask[2]).toMatchObject({ text: "Compare INFY and TCS" });
  expect(screen.queryByRole("listbox", { name: "Ready-made prompts" })).toBeNull();
  // in a running chat the list never covers the answer by itself: not on focus, not on a press; only while typing
  fireEvent.focus(box());
  fireEvent.click(box());
  expect(screen.queryByRole("listbox", { name: "Ready-made prompts" })).toBeNull();
  fireEvent.change(box(), { target: { value: "stocks" } });
  expect(screen.getByRole("listbox", { name: "Ready-made prompts" }).textContent).toMatch(/Stocks of the Day/);
});

test("an instant answer arrives with the question: it is shown whole at once, with where the time went — no polling, no second read of the chat", async () => {
  mockState.ask = (b) => ({ job: instantJob(b.text), conv: "feed00feed00", title: b.text, at: 0, asked: { id: "q9", role: "user", text: b.text, at: new Date().toISOString() } });
  render(page());
  await settle();
  fireEvent.change(box(), { target: { value: "Key levels for SBIN" } });
  fireEvent.keyDown(box(), { key: "Enter" });
  await act(async () => new Promise((r) => setTimeout(r, 60)));
  // shown whole within a moment (an instant answer is not typed out)
  expect(screen.getByText(/answered from the desk\./)).toBeTruthy();
  expect(document.querySelector(".tai-proc summary").textContent).toBe("From the desk’s data · 0.2s");
  expect(screen.getByText(/⚡ Instant — from the desk’s data \(SBIN\), no AI model · 0\.2s/)).toBeTruthy(); // the whole of it, inside
  expect(mockCalls.some(([u]) => u.startsWith("/api/admin/tradeai/job/"))).toBe(false);
  expect(mockCalls.some(([u]) => u.startsWith("/api/admin/tradeai/convs/feed00feed00"))).toBe(false);
  expect(window.location.search).toBe("?c=feed00feed00");
});

test("a longer answer is followed with one waiting request, and the job's own message is added to the chat", async () => {
  const done = instantJob("Should I buy SBIN now?");
  done.reply.meta = { tier: "advice", used: ["SBIN"], by: ["Model A"], models: [], ms: 4200, sec: 4.2, timing: { planMs: 4, readMs: 300, modelMs: 3800 } };
  mockState.ask = (b) => ({ job: { ...done, finishedAt: null, reply: null, message: null }, conv: "feed00feed00", title: b.text, at: 0, asked: { id: "q9", role: "user", text: b.text, at: new Date().toISOString() } });
  mockState.job = done;
  render(page());
  await settle();
  fireEvent.change(box(), { target: { value: "Should I buy SBIN now?" } });
  fireEvent.keyDown(box(), { key: "Enter" });
  await act(async () => new Promise((r) => setTimeout(r, 1200)));
  const polls = mockCalls.filter(([u]) => u.startsWith("/api/admin/tradeai/job/"));
  expect(polls.map(([u]) => u)).toEqual(["/api/admin/tradeai/job/j1?wait=1&seen=1"]);
  expect(screen.getByText(/answered by Model A · read in 0\.3s, model 3\.8s/)).toBeTruthy();
  expect(mockCalls.some(([u]) => u.startsWith("/api/admin/tradeai/convs/feed00feed00"))).toBe(false);
});

test("voice is for asking only: what is heard is shown and sent, the answer is never read aloud, and the desk listens again", async () => {
  const made = [];
  window.webkitSpeechRecognition = function FakeSR() {
    made.push(this);
    this.start = jest.fn();
    this.abort = jest.fn();
    this.stop = jest.fn();
  };
  const speak = jest.fn();
  window.speechSynthesis = { speak, cancel: jest.fn() };
  mockState.ask = (b) => ({ job: instantJob(b.text), conv: "feed00feed00", title: b.text, at: 0, asked: { id: "q9", role: "user", text: b.text, at: new Date().toISOString() } });
  render(page());
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "Orders, files and more" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Voice mode/ }));
  expect(screen.getByText("Listening — ask your question")).toBeTruthy();
  expect(made.length).toBe(1);
  // the words appear as they are heard; the final ones are asked
  act(() => made[0].onresult({ results: [Object.assign([{ transcript: "brief" }], { isFinal: false })] }));
  expect(screen.getByText("“brief”")).toBeTruthy();
  await act(async () => {
    made[0].onresult({ results: [Object.assign([{ transcript: "brief me" }], { isFinal: true })] });
    await new Promise((r) => setTimeout(r, 120));
  });
  const ask = mockCalls.find(([u, m]) => u === "/api/admin/tradeai/ask" && m === "POST");
  expect(ask[2]).toMatchObject({ text: "brief me" });
  expect(screen.getByText(/answered from the desk\./)).toBeTruthy();
  expect(speak).not.toHaveBeenCalled();
  expect(made.length).toBe(2); // listening for the next question, hands-free
  // nothing heard: voice mode waits, with a Speak button
  act(() => made[1].onend());
  fireEvent.click(screen.getByRole("button", { name: "Speak" }));
  expect(made.length).toBe(3);
  fireEvent.click(screen.getByRole("button", { name: "End voice" }));
  expect(screen.queryByText(/Voice mode is on/)).toBeNull();
  delete window.speechSynthesis;
});

test("the app bar of a phone and a tablet: Chat, Prompts, Trade and Chats, each a press away; the library opens with your own prompts", async () => {
  render(page());
  await settle();
  const bar = screen.getByRole("navigation", { name: "TradeAI sections" });
  // "Trade" (Chat Trade) is the owner's; the engines and the desk cards are in the Chats drawer
  expect(Array.from(bar.querySelectorAll("button")).map((b) => b.textContent)).toEqual(["Chat", "Prompts", "Trade", "Chats"]);
  fireEvent.click(bar.querySelectorAll("button")[1]);
  expect(screen.getByRole("region", { name: "Prompt library" })).toBeTruthy();
  expect(bar.querySelectorAll("button")[1].getAttribute("aria-current")).toBe("page");
  expect(screen.getByRole("region", { name: "Prompt library" }).textContent).toMatch(/You ask often.*Key levels for SBIN.*From your positions and watchlists.*Compare INFY and TCS/);
  fireEvent.click(bar.querySelectorAll("button")[0]);
  expect(screen.queryByRole("region", { name: "Prompt library" })).toBeNull();
  expect(bar.querySelectorAll("button")[0].getAttribute("aria-current")).toBe("page");
  // Trade opens Chat Trade in place of the chat; Chat brings the chat back
  fireEvent.click(bar.querySelectorAll("button")[2]);
  await settle();
  expect(screen.getByRole("region", { name: "Chat Trade status" })).toBeTruthy();
  expect(bar.querySelectorAll("button")[2].getAttribute("aria-current")).toBe("page");
  fireEvent.click(bar.querySelectorAll("button")[0]);
  expect(screen.queryByRole("region", { name: "Chat Trade status" })).toBeNull();
});

test("28 Dec 2026: an answer that comes after you opened another chat is not drawn over it", async () => {
  render(page());
  await settle();
  let answer;
  mockState.ask = () => new Promise((r) => { answer = r; });
  const box = screen.getByLabelText("Your question");
  fireEvent.change(box, { target: { value: "How is INFY?" } });
  fireEvent.keyDown(box, { key: "Enter" });
  await settle();
  expect(typeof answer).toBe("function");
  fireEvent.click(screen.getByText("SBIN check"));
  await settle();
  expect(screen.getByText("+₹240")).toBeTruthy();
  await act(async () => answer({ conv: "fff456fff456", asked: { id: "q9" }, job: { id: "j9", finishedAt: "2026-12-28T05:00:00Z", steps: [], message: { id: "a9", role: "assistant", text: "late" }, reply: { ...mockReply, answer: "A late answer." } } }));
  await settle();
  expect(screen.queryByText("A late answer.")).toBeNull();
  expect(screen.getByText("+₹240")).toBeTruthy();
  expect(window.location.search).toBe("?c=abc123abc123");
});

test("1 Jan 2027: a connection that drops while the answer is written does not lose it", async () => {
  const done = instantJob("Should I buy SBIN now?");
  done.reply.meta = { tier: "advice", used: ["SBIN"], by: ["Model A"], models: [], ms: 4200, sec: 4.2, timing: { planMs: 4, readMs: 300, modelMs: 3800 } };
  mockState.ask = (b) => ({ job: { ...done, finishedAt: null, reply: null, message: null }, conv: "feed00feed00", title: b.text, at: 0, asked: { id: "q9", role: "user", text: b.text, at: new Date().toISOString() } });
  let n = 0;
  mockState.job = () => {
    n += 1;
    return n < 4 ? Promise.reject(Object.assign(new Error("No connection to the site just now; this is read again by itself."), { code: "no_connection" })) : done;
  };
  render(page());
  await settle();
  fireEvent.change(box(), { target: { value: "Should I buy SBIN now?" } });
  fireEvent.keyDown(box(), { key: "Enter" });
  await act(async () => new Promise((r) => setTimeout(r, 1200)));
  expect(screen.getByText(/The answer is still being written/)).toBeTruthy();
  await act(async () => new Promise((r) => setTimeout(r, 2600)));
  expect(n).toBe(4);
  expect(screen.queryByText(/The answer is still being written/)).toBe(null);
  expect(screen.getByText(/answered by Model A/)).toBeTruthy();
});

test("1 Jan 2027: a question the server did not take goes back into the box, whatever the reason; a deleted chat starts a new one", async () => {
  const no = (message, code, status) => () => Promise.reject(Object.assign(new Error(message), { code, status }));
  mockState.ask = no("TradeAI is already answering three questions. Try again in a moment.", "busy", 429);
  render(page());
  await settle();
  const ask = async (value) => {
    fireEvent.change(box(), { target: { value } });
    fireEvent.keyDown(box(), { key: "Enter" });
    await settle();
  };
  await ask("How is SBIN?");
  expect(box().value).toBe("How is SBIN?");
  expect(screen.getByText(/already answering three questions/)).toBeTruthy();
  fireEvent.click(screen.getByText("SBIN check"));
  await settle();
  // a Retry that is refused keeps the answer it was to replace
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await settle();
  expect(mockCalls.filter(([u]) => u === "/api/admin/tradeai/ask").pop()[2].from).toBe(0);
  expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  expect(box().value).toBe("");
  mockState.ask = no("That conversation is not there any more.", "not_found", 404);
  await ask("And INFY?");
  expect(box().value).toBe("And INFY?");
  expect(screen.getByText(/This chat was deleted/)).toBeTruthy();
  expect(window.location.search).toBe("");
  let sent = "none";
  mockState.ask = (b) => {
    sent = b.conv;
    return no("x", "busy", 429)();
  };
  await ask("And INFY?");
  expect(sent).toBe(null);
});

test("1 Jan 2027: the server restarts while it writes: that is said, and Retry is there", async () => {
  mockState.ask = (b) => ({ job: { ...instantJob(b.text), finishedAt: null, reply: null, message: null }, conv: "feed00feed00", title: b.text, at: 0, asked: { id: "q9", role: "user", text: b.text, at: new Date().toISOString() } });
  let n = 0;
  mockState.job = () => {
    n += 1;
    return Promise.reject(n < 3 ? Object.assign(new Error("The server is not reachable."), { status: 502 }) : Object.assign(new Error("That answer is no longer kept."), { code: "not_found", status: 404 }));
  };
  render(page());
  await settle();
  fireEvent.change(box(), { target: { value: "Should I buy SBIN now?" } });
  fireEvent.keyDown(box(), { key: "Enter" });
  await act(async () => new Promise((r) => setTimeout(r, 1500)));
  expect(screen.getByText(/The server was restarted while this answer was being written/)).toBeTruthy();
  expect(screen.getByRole("button", { name: /Retry/ })).toBeTruthy();
});
