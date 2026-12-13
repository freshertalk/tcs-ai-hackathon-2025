import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { AuthContext } from "./auth";
import Dashboard from "./Dashboard";

// 11 Dec 2026, the owner: "redesign /vdesk page … which could be best for day trading". The page's order follows the day: in
// trading hours the live market leads and your trading days and exit timing follow it; at every other time those two come
// first, under the next trading day, as they always have. "Page order" overrides the clock and is kept on the device.

const at = (date, hm) => Date.parse(`${date}T${hm}:00+05:30`);
const day = (date, short) => ({
  date,
  short,
  label: short,
  weekday: "Friday",
  trading: true,
  status: "open",
  text: "Market open",
  preOpenAt: at(date, "09:00"),
  opensAt: at(date, "09:15"),
  closesAt: at(date, "15:30"),
  preOpenClock: "9:00 AM",
  openClock: "9:15 AM",
  closeClock: "3:30 PM",
  squareOffAt: at(date, "15:25"),
  squareOffClock: "3:25 PM",
  phases: [
    { id: "preopen", label: "Before the open", note: "", entries: false, from: "9:00 AM", to: "9:15 AM", fromAt: at(date, "09:00"), toAt: at(date, "09:15") },
    { id: "morning", label: "Morning session", note: "The cleanest breakouts of the day.", entries: true, from: "9:15 AM", to: "3:30 PM", fromAt: at(date, "09:15"), toAt: at(date, "15:30") },
  ],
});
const NEXT = { today: day("2026-12-11", "Fri 11 Dec"), next: { ...day("2026-12-14", "Mon 14 Dec"), daysAway: 3 }, skipped: [], upcoming: [], verify: { status: "match", text: "" }, calendar: { sourceUrl: "https://www.nseindia.com/", lastSuccessAt: null } };

jest.mock("./api", () => ({ api: jest.fn() }));
jest.mock("react-router-dom", () => {
  const { createElement } = require("react");
  return { Link: ({ to, children, ...rest }) => createElement("a", { href: to, ...rest }, children), useSearchParams: () => [new URLSearchParams(), () => {}] };
});
const { api } = require("./api");

const page = (role) => (
  <AuthContext.Provider value={{ loading: false, user: { email: "someone@example.com", name: "Test Person", picture: "", role }, reload() {} }}>
    <div className="adm">
      <Dashboard />
    </div>
  </AuthContext.Provider>
);
const settle = async () => {
  for (let i = 0; i < 4; i += 1) await act(async () => Promise.resolve());
};
const open = async (hm, role = "superadmin") => {
  jest.useFakeTimers();
  jest.setSystemTime(at("2026-12-11", hm));
  const view = render(page(role));
  await settle();
  return view;
};
// where the review (Trading days) stands: inside the next-trading-day strip, or after the live market
const place = () => {
  const main = document.querySelector(".hm-main");
  const days = main.querySelector('[data-fold="days"]');
  const fs = main.querySelector(":scope > .fs");
  return { live: main.classList.contains("is-live"), inStrip: Boolean(days && days.closest(".ns")), afterLive: Boolean(days && fs && fs.compareDocumentPosition(days) & Node.DOCUMENT_POSITION_FOLLOWING && !days.closest(".ns")), order: [...main.querySelectorAll(":scope > .fs > *")].map((el) => el.getAttribute("data-fold") || el.className.split(" ")[0]) };
};

beforeEach(() => {
  window.localStorage.clear();
  api.mockReset();
  api.mockImplementation((url) => Promise.resolve(String(url).startsWith("/api/admin/market/next-session") ? NEXT : {}));
});
afterEach(() => jest.useRealTimers());

test("in trading hours the live market leads: Trading now, the indices, in play, your positions and account; the review follows", async () => {
  await open("11:40");
  const p = place();
  expect([p.live, p.inStrip, p.afterLive]).toEqual([true, false, true]);
  expect(p.order.slice(0, 5)).toEqual(["cockpit", "indices", "in-play", "open-positions", "fs-pair"]);
  // the strip itself is still the first thing under the tabs
  const main = document.querySelector(".hm-main");
  expect(main.firstElementChild.classList.contains("ns")).toBe(true);
  expect(screen.getByRole("region", { name: "Trading now" })).toBeTruthy();
  expect(screen.getByText("Morning session")).toBeTruthy();
  // the ways in, for a superadmin: every trading workspace, each in its own tab
  const ways = screen.getByRole("navigation", { name: "Open a trading workspace" });
  // (13 Dec 2026: TradeAI joined them when its large tile left the page)
  expect([...ways.querySelectorAll("a")].map((a) => a.textContent)).toEqual(["Watchlist", "Desk", "Now", "Positions", "Screener", "Trade setup", "TradeAI"]);
  expect(ways.querySelector("a:last-child").getAttribute("href")).toBe("/vdesk/tradeai");
  expect(ways.querySelector("a").getAttribute("href")).toBe("/vdesk/stock-report?view=watchlist");
  // what is in play is read from the server's own list
  expect(api.mock.calls.some(([u]) => u === "/api/admin/market/watchboard/inplay?limit=6")).toBe(true);
});

test("outside trading hours the page keeps its old order: the review first, under the next trading day", async () => {
  await open("18:45");
  const p = place();
  expect([p.live, p.inStrip, p.afterLive]).toEqual([false, true, false]);
  expect(p.order.slice(0, 3)).toEqual(["cockpit", "indices", "in-play"]);
  // (13 Dec 2026: the three sections of picks are one, "Ideas for today")
  expect(p.order.indexOf("ideas")).toBeGreaterThan(0);
  expect(p.order.indexOf("fs-pair")).toBeGreaterThan(p.order.indexOf("ideas"));
});

test("Page order overrides the clock and is kept on this device", async () => {
  const view = await open("11:40");
  fireEvent.click(screen.getByRole("button", { name: "Review first" }));
  await settle();
  expect([place().live, place().inStrip]).toEqual([false, true]);
  expect(window.localStorage.getItem("vpt.home.order")).toBe("review");
  // the next visit opens the same way
  view.unmount();
  render(page("superadmin"));
  await settle();
  expect(place().inStrip).toBe(true);
  expect(screen.getByRole("button", { name: "Review first" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "Auto" }));
  await settle();
  expect([place().live, place().afterLive]).toEqual([true, true]);
  expect(window.localStorage.getItem("vpt.home.order")).toBeNull();
  // (this one draws the whole page twice: on a busy machine that passes Jest's 5 s, so it is given room — 13 Dec 2026)
}, 20000);

test("an admin without an account: no money tile, no Positions way in, and no account is asked for", async () => {
  await open("11:40", "admin");
  expect(document.querySelector(".ck-tiles")).toBeNull();
  const ways = screen.getByRole("navigation", { name: "Open a trading workspace" });
  expect([...ways.querySelectorAll("a")].map((a) => a.textContent)).toEqual(["Watchlist", "Desk", "Now", "Screener", "Trade setup", "TradeAI"]);
  expect(api.mock.calls.some(([u]) => String(u).startsWith("/api/admin/trading/"))).toBe(false);
  // the Journal's review is a superadmin's: it is nowhere on this page
  expect(document.querySelector('[data-fold="days"]')).toBeNull();
});
