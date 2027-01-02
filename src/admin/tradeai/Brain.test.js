// TradeAI's own answers on the page (2 Jan 2027): the sidebar's words are known to the rules of the server, an answer says where it came
// from, a change waits for its press and its typed word, a card that ran out offers no press, and replies are spoken only when asked for.
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { AuthContext } from "../auth";
import TradeAI from "./TradeAI";
import BrainAnswer from "./Brain";
import { TIMED, sideGroups } from "./side-items";
import { plainOf, speak } from "./speak";

const { parse } = require("../../../server/brain/parse");

const mockCalls = [];
const mockState = { convs: [], ask: null, confirm: null };
jest.mock("../api", () => ({
  api: (url, opts = {}) => {
    mockCalls.push([url, opts.method || "GET", opts.body]);
    if (url === "/api/admin/tradeai/ask") return Promise.resolve(mockState.ask(opts.body));
    if (url.startsWith("/api/admin/tradeai/confirm/")) return mockState.confirm(opts.body);
    if (url === "/api/admin/tradeai/mine") return Promise.resolve({ prompts: [{ id: "p1", text: "Top gainers" }], scheduled: [], actions: [{ id: "market.gainers", title: "Top gainers", group: "Market", kind: "read", say: ["Top gainers"] }] });
    if (url.startsWith("/api/admin/tradeai/convs/arch")) return Promise.resolve({ convs: [] });
    if (url.startsWith("/api/admin/tradeai/convs")) return Promise.resolve({ convs: mockState.convs });
    return Promise.resolve({});
  },
}));
jest.mock("react-router-dom", () => {
  const { createElement } = require("react");
  return { Link: ({ to, children, ...rest }) => createElement("a", { href: to, ...rest }, children) };
});
const settle = (ms = 200) => act(async () => new Promise((r) => setTimeout(r, ms)));
const page = (role = "superadmin") =>
  render(
    <AuthContext.Provider value={{ loading: false, user: { email: "o@example.com", name: "Asha", role }, reload() {} }}>
      <div className="adm">
        <TradeAI />
      </div>
    </AuthContext.Provider>
  );
beforeEach(() => {
  mockCalls.length = 0;
  Object.assign(mockState, { convs: [], ask: null, confirm: null });
  window.localStorage.clear();
  window.history.replaceState(null, "", "/vdesk/tradeai");
  Element.prototype.scrollTo = function scrollTo() {};
});

test("every line of the sidebar is words that TradeAI's rules know: the same answer as typing them", () => {
  const said = [
    ...sideGroups({ owner: true, sym: "SBIN" }).flatMap((g) => (g.items || []).map((i) => i.say)),
    ...TIMED.map((t) => t.ask),
    ...TIMED.map((t) => `Every day at ${t.time}: ${t.ask}`),
    ...["Turn trading off", "Turn trading on", "Turn AI off", "Turn AI on", "How much AI have I used today?", "Is Zerodha connected?", "Is the live feed working?"],
    ...["Turn on phone messages", "Turn off phone messages", "My usual quantity is 50", "Set my risk per trade to 0.8%", "What can you do?"],
  ];
  expect(said.length).toBeGreaterThan(30);
  expect(said.filter((t) => !parse(t).action)).toEqual([]);
});

test("what only the owner may do is not offered to another admin", () => {
  const ids = sideGroups({ owner: false, sym: "SBIN" });
  expect(ids.map((g) => g.id)).not.toContain("quick");
  expect(ids.flatMap((g) => g.items || []).map((i) => i.say)).not.toContain("Show my positions");
});

const reply = (brain, answer = "NIFTY is up.") => ({ answer, brain: { tier: "data", lang: "en", ...brain }, meta: { tier: "instant", symbols: [] } });
const answered = (r) => (b) => ({ conv: "c1", title: "t", asked: { id: "u1", role: "user", text: b.text, at: "2027-01-02T05:00:00Z" }, job: { id: "j1", conv: "c1", finishedAt: 1, steps: [], reply: r, message: { id: "a1", role: "assistant", text: r.answer, at: "2027-01-02T05:00:00Z", reply: r } } });

test("a typed question goes with the page's version, and its answer shows its figures and says where it came from", async () => {
  mockState.ask = answered(reply({ facts: [{ k: "NIFTY 50", v: "24,030.84", tone: "up" }], table: { head: ["Stock", "Day"], rows: [[{ v: "SBIN", sym: "SBIN" }, { v: "+1.2%", tone: "up" }]] }, more: [{ label: "Sectors", say: "Which sectors are strong today?" }] }));
  page();
  await settle();
  const box = screen.getByLabelText("Your question");
  fireEvent.change(box, { target: { value: "How is the market?" } });
  fireEvent.keyDown(box, { key: "Enter" });
  await settle(400);
  expect(mockCalls.find(([u]) => u === "/api/admin/tradeai/ask")[2]).toMatchObject({ v: 2, text: "How is the market?" });
  expect(screen.getByText("From DrishtiAI data")).toBeTruthy();
  expect(screen.getByText("24,030.84").className).toBe("is-up");
  expect(screen.getByRole("button", { name: "SBIN" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Sectors" }));
  await settle(400);
  expect(mockCalls.filter(([u]) => u === "/api/admin/tradeai/ask")[1][2].text).toBe("Which sectors are strong today?");
});

const card = { id: "k1", title: "Trading ON", rows: [["Trading", "OFF", "ON"]], note: "", word: "ON", until: "2027-01-02T05:05:00Z", left: 300000, status: "waiting" };
test("a change that loosens a protection waits for the typed word, is sent once, and then shows what became of it", async () => {
  const settled = jest.fn();
  mockState.confirm = () => Promise.resolve({ status: "done", say: "Trading is ON.", refresh: "controls" });
  render(<BrainAnswer reply={reply({ confirm: card }, "Check this.")} last busy={false} onAsk={() => {}} onSettled={settled} />);
  const go = screen.getByRole("button", { name: "Confirm" });
  expect(go.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Type ON to confirm"), { target: { value: "on" } });
  expect(go.disabled).toBe(false);
  fireEvent.click(go);
  await settle(20);
  expect(mockCalls).toEqual([["/api/admin/tradeai/confirm/k1", "POST", { go: true, word: "on" }]]);
  expect(screen.getByRole("status").textContent).toBe("Trading is ON.");
  expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
  expect(settled).toHaveBeenCalledTimes(1);
});

test("what moved meanwhile is shown again on the card, with the reason; a card that ran out offers no press", async () => {
  mockState.confirm = () => Promise.resolve({ status: "waiting", say: "This changed meanwhile. Check it again.", confirm: { ...card, word: undefined, rows: [["Limit", "4", "3"]] } });
  const { unmount } = render(<BrainAnswer reply={reply({ confirm: { ...card, word: undefined, rows: [["Limit", "5", "3"]] } })} last busy={false} onAsk={() => {}} onSettled={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  await settle(20);
  expect(screen.getByRole("alert").textContent).toMatch(/changed meanwhile/);
  expect(screen.getByText("4")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Confirm" })).toBeTruthy();
  unmount();
  render(<BrainAnswer reply={reply({ confirm: { ...card, left: 0 } })} last busy={false} onAsk={() => {}} onSettled={() => {}} />);
  expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
  expect(screen.getByRole("status").textContent).toMatch(/expired/);
});

test("the sidebar: recent chats by day, archived ones apart, groups folded until pressed, and a press is words in the chat", async () => {
  const day = 86400000;
  const at = (n) => new Date(Date.now() - n * day).toISOString();
  mockState.convs = [{ id: "a", title: "Now", updatedAt: at(0) }, { id: "b", title: "Before", updatedAt: at(1) }, { id: "c", title: "Long ago", updatedAt: at(9) }, { id: "d", title: "Put away", updatedAt: at(3), archived: true }];
  mockState.ask = answered(reply({}));
  page();
  await settle();
  expect(["Today", "Yesterday", "Earlier"].map((n) => screen.queryAllByRole("heading", { name: n }).length)).toEqual([1, 1, 1]);
  expect(screen.queryByText("Put away")).toBeNull();
  expect(screen.queryByRole("button", { name: "Top gainers" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Market" }));
  fireEvent.click(screen.getByRole("button", { name: "Top gainers" }));
  await settle(300);
  expect(mockCalls.find(([u]) => u === "/api/admin/tradeai/ask")[2].text).toBe("Top gainers");
});

test("spoken replies: the marks are not read, Hindi gets a Hindi voice, and a browser without voices does nothing but go on", () => {
  expect(plainOf("### SBIN\n**Hold** while [799](/x) holds | `a`")).toBe("SBIN Hold while 799 holds a");
  const after = jest.fn();
  speak("x", after);
  expect(after).toHaveBeenCalledTimes(1);
  const said = [];
  window.SpeechSynthesisUtterance = function U(t) {
    this.text = t;
  };
  window.speechSynthesis = { cancel() {}, getVoices: () => [], speak: (u) => said.push([u.text, u.lang]) };
  speak("**SBIN** ₹800");
  speak("बाज़ार बंद है।");
  expect(said).toEqual([["SBIN ₹800", "en-IN"], ["बाज़ार बंद है।", "hi-IN"]]);
  delete window.speechSynthesis;
  delete window.SpeechSynthesisUtterance;
});
