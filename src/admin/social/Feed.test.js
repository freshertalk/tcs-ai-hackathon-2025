// The hub's feed on this side: what is asked of the server, what the live stream adds, and the marks (2 Jan 2027).
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { AuthContext } from "../auth";
import { keyOf, lifeOf } from "../ux/alertRules";
import { NONE, fits, istTime, merge, queryOf } from "./Feed";
import Social from "./Social";

const NOW = Date.parse("2027-01-04T05:00:00Z"); // 10:30 AM in India
const item = (o) => ({ id: "a", type: "rss", sourceId: "s1", sourceLabel: "ET", title: "T", link: "https://a.example/1", text: "", at: new Date(NOW).toISOString(), cats: ["market"], lang: "en", also: [], ...o, reading: { relevant: true, symbols: [], sectors: [], sentiment: 0, impact: "low", summary: "", ...o.reading } });

test("the filters become one question to the server", () => {
  const q = (o) => Object.fromEntries(new URLSearchParams(queryOf({ ...NONE, ...o }, NOW)));
  expect(q({})).toEqual({ limit: "150", relevant: "1" });
  expect(q({ group: "nse", mine: "held", category: "results", lang: "hi", symbol: "SBIN", span: "today", q: " bonus " })).toEqual({ limit: "150", relevant: "1", type: "filing", mine: "held", category: "results", lang: "hi", symbol: "SBIN", from: "today", q: "bonus" });
  expect(q({ span: "60" }).from).toBe("2027-01-04T04:00:00.000Z");
  expect(q({ source: "s1" }).relevant).toBeUndefined(); // a source picked by name shows all it says
  expect(q({ show: "saved" }).relevant).toBeUndefined();
});

test("the time is India's, with the day when it is another day", () => {
  expect(istTime("2027-01-04T04:42:00Z", NOW)).toMatch(/^10:12\s?am$/i);
  expect(istTime("2027-01-02T18:40:00Z", NOW)).toMatch(/^3 Jan, 12:10\s?am$/i);
  expect(istTime("nonsense", NOW)).toBe("");
});

test("what the stream brings: a new story on top, the same story as one more source, the same headline once", () => {
  const list = [item({ id: "a", at: "2027-01-04T04:50:00Z", saved: true })];
  const m = merge(list, [item({ id: "b", title: "New", reading: { symbols: ["SBIN"] } }), item({ id: "c", dup: "a", sourceLabel: "Mint", link: "https://m.example/1" }), item({ id: "a", title: "T2", at: "2027-01-04T04:50:00Z" })], { held: ["SBIN"], watch: [] });
  expect(m.added).toEqual(["b"]);
  expect(m.items.map((x) => x.id)).toEqual(["b", "a"]);
  expect([m.items[0].unread, m.items[0].held]).toEqual([true, true]);
  expect([m.items[1].title, m.items[1].saved, m.items[1].also.map((x) => x.source)]).toEqual(["T2", true, ["Mint"]]);
  // pushed headlines obey the filters that are set
  const mine = { held: ["SBIN"], watch: [] };
  expect(fits(m.items[0], { ...NONE, mine: "held" }, mine)).toBe(true);
  expect(fits(m.items[1], { ...NONE, mine: "held" }, mine)).toBe(false);
  expect(fits(m.items[0], NONE, mine, ["s1"])).toBe(false);
  expect(fits(m.items[0], { ...NONE, source: "s1" }, mine, ["s1"])).toBe(true);
  expect(fits(m.items[0], { ...NONE, lang: "hi" })).toBe(false);
});

test("a held stock's news alert: one a stock, gone after half an hour", () => {
  expect(keyOf({ id: "news:x1", kind: "news", symbol: "SBIN", seq: 4 })).toBe(keyOf({ id: "news:x2", kind: "news", symbol: "SBIN", seq: 9 }));
  expect(lifeOf({ kind: "news" })).toBe(30 * 60000);
});

/* --------------------------------------------------------------------------------- on the page */
const mockSent = [];
let mockFail = "";
const mockItems = [
  item({ id: "a", title: "SBI profit rises", unread: true, held: true, saved: false, cats: ["results"], at: new Date().toISOString(), also: [{ source: "Mint", link: "https://m.example/1" }], reading: { symbols: ["SBIN"] } }),
  item({ id: "b", title: "रिलायंस के नतीजे", lang: "hi", unread: false, saved: true, at: new Date().toISOString(), link: "https://b.example/1" }),
];
jest.mock("../api", () => ({
  api: (url, o = {}) => {
    mockSent.push([o.method || "GET", url, o.body]);
    if (mockFail && url.includes(mockFail)) return Promise.reject(new Error("The AI switch is off."));
    if (url.includes("/marks")) return Promise.resolve({ saved: [], muted: o.body.mute ? [o.body.mute] : [], readAt: "" });
    if (url.includes("/ai")) return Promise.resolve({ more: { summary: "Two lines.", translation: "दो पंक्तियाँ।", sentiment: "bullish", impact: "high", why: "the profit grew", model: "M" } });
    if (url.includes("/feed")) return Promise.resolve({ items: mockItems, total: 2, muted: [], mine: { held: ["SBIN"], watch: [] }, categories: [{ id: "results", name: "Results" }] });
    if (url.includes("/digest")) return Promise.resolve({ items: 0, mood: { score: 0, label: "Mixed" }, radar: [], sectors: [], events: [], alerts: [], calendar: [{ symbol: "TCS", date: "2027-01-08" }] });
    return Promise.resolve({ settings: { sources: [{ id: "s1", label: "ET" }], sectorList: [] }, status: { on: 1, items: 2 }, health: { sources: [{ id: "s1", label: "ET", state: "failing", okMinAgo: 12, everyMin: 3, error: "503" }], outMs: { half: 4, most: 30 }, lateMin: 3 } });
  },
}));
jest.mock("../dialog/DialogProvider", () => ({ useDialog: () => async () => true }));
jest.mock("../Shell", () => ({ children }) => <div>{children}</div>);
const settle = () => act(async () => new Promise((r) => setTimeout(r, 30)));
const open = async () => {
  mockSent.length = 0;
  mockFail = "";
  render(
    <AuthContext.Provider value={{ loading: false, user: { email: "o@example.com", name: "Asha", role: "admin" }, reload() {} }}>
      <Social />
    </AuthContext.Provider>
  );
  await settle();
};
const sent = (part) => mockSent.filter(([, u]) => u.includes(part)).map(([m, , b]) => [m, b]);

test("a row: source, tags, Open button; saving, reading and muting are kept on the server", async () => {
  await open();
  expect(screen.getByText("You hold it")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open link: SBI profit rises" }).getAttribute("href")).toBe("https://a.example/1");
  expect(screen.getByText("2 shown · 1 unread")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await settle();
  expect(screen.getAllByRole("button", { name: "Remove from saved" }).length).toBe(2);
  fireEvent.click(screen.getByRole("button", { name: "Mark all read" }));
  await settle();
  fireEvent.click(screen.getAllByRole("button", { name: "More about this headline" })[0]);
  expect(screen.getByRole("link", { name: "Mint" }).getAttribute("href")).toBe("https://m.example/1");
  fireEvent.click(screen.getByRole("button", { name: "Mute ET" }));
  await settle();
  expect(sent("/marks")).toEqual([["PUT", { save: "a" }], ["PUT", { readAll: true }], ["PUT", { mute: "s1" }]]);
  expect(screen.queryByText("SBI profit rises", { selector: ".soc-item__title" })).toBeNull();
  expect(screen.getByRole("button", { name: "Show ET again" })).toBeTruthy();
});

test("the AI is asked for one headline, on a press; a refusal is said in words", async () => {
  await open();
  expect(sent("/ai")).toEqual([]);
  fireEvent.click(screen.getAllByRole("button", { name: "More about this headline" })[1]);
  mockFail = "/ai";
  fireEvent.click(screen.getByRole("button", { name: "Summary and English (AI)" }));
  await settle();
  expect(screen.getByText("The AI switch is off.")).toBeTruthy();
  mockFail = "";
  fireEvent.click(screen.getByRole("button", { name: "Summary and English (AI)" }));
  await settle();
  expect(screen.getByText("Two lines.")).toBeTruthy();
  expect(screen.getByText(/headline alone. Not advice/)).toBeTruthy();
});

test("several links open in tabs; the health of the sources and the results ahead are said", async () => {
  await open();
  const was = window.open;
  const tabs = [];
  window.open = (u) => (tabs.push(u) > 1 ? null : { opener: 1 });
  for (const t of ["SBI profit rises", "रिलायंस के नतीजे"]) fireEvent.click(screen.getByRole("checkbox", { name: `Select: ${t}` }));
  fireEvent.click(screen.getByRole("button", { name: "Open selected (2)" }));
  await settle();
  window.open = was;
  expect(tabs).toEqual(["https://a.example/1", "https://b.example/1"]);
  expect(screen.getByText(/blocked 1 of the tabs/)).toBeTruthy();
  expect(screen.getByText("0 of 1 working")).toBeTruthy();
  expect(screen.getByText(/A headline is typically here 3 min after/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "TCS" })).toBeTruthy();
});
