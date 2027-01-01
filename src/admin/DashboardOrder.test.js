import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { AuthContext } from "./auth";
import Dashboard from "./Dashboard";

// 11 Dec 2026, the owner: "redesign /vdesk page … which could be best for day trading". The page follows the day: in trading hours the
// live market leads; at every other time the next trading day does. (30 Dec 2026: the review has a tab of its own.)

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
beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  api.mockReset();
  api.mockImplementation((url) => Promise.resolve(String(url).startsWith("/api/admin/market/next-session") ? NEXT : {}));
});
afterEach(() => jest.useRealTimers());

const today = () => document.querySelector('[data-part="today"]');
const order = () => [...today().querySelectorAll(":scope > .fs > *")].map((el) => el.getAttribute("data-fold"));

test("in trading hours the live market leads: Trading now, your positions, the indices, in play; the next trading day closes the part", async () => {
  await open("11:40");
  expect(order()).toEqual(["open-positions", "indices", "in-play", "summary"]);
  // 1 Jan 2027: Trading now is above the controls and the tabs
  const lead = document.querySelector(".hm-lead");
  expect(lead.querySelector('[data-fold="cockpit"]')).toBeTruthy();
  expect(lead.compareDocumentPosition(document.querySelector(".hm-tabs")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(today().firstElementChild.classList.contains("fs")).toBe(true);
  expect(today().lastElementChild.classList.contains("ns")).toBe(true);
  expect(screen.getByRole("region", { name: "Trading now" })).toBeTruthy();
  expect(screen.getByText("Morning session")).toBeTruthy();
  // the ways in, for a superadmin: every trading workspace, each in its own tab
  const ways = screen.getByRole("navigation", { name: "Open a trading workspace" });
  // (13 Dec 2026: TradeAI joined them when its large tile left the page)
  expect([...ways.querySelectorAll("a")].map((a) => a.textContent)).toEqual(["Watchlist", "Desk", "Positions", "Now", "Trade setup", "Screener", "TradeAI"]);
  expect(ways.querySelector("a:last-child").getAttribute("href")).toBe("/vdesk/tradeai");
  expect(ways.querySelector("a").getAttribute("href")).toBe("/vdesk/stock-report?view=watchlist");
  // what is in play is read from the server's own list; the market's charts are on the Research page
  const asked = (re) => api.mock.calls.some(([u]) => re.test(String(u)));
  expect(asked(/watchboard\/inplay\?limit=6/)).toBe(true);
  expect(asked(/screener|social|review\/home/)).toBe(false);
  // the other parts do not carry it
  fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
  await settle();
  expect(lead.hidden).toBe(true);
});

test("outside trading hours the next trading day comes first, and the review is in the Journal", async () => {
  await open("18:45");
  expect(today().firstElementChild.classList.contains("ns")).toBe(true);
  expect(order()).toEqual(["cockpit", "open-positions", "indices", "in-play", "summary"]);
  expect(document.querySelector('[data-fold="days"]')).toBeNull();
  expect(screen.getByRole("link", { name: "Trading days" }).getAttribute("href")).toBe("/vdesk/stock-report?view=journal&part=days");
});

test("an admin without an account: no money tile, no Positions way in, and no account is asked for", async () => {
  await open("11:40", "admin");
  expect(document.querySelector(".ck-tiles")).toBeNull();
  const ways = screen.getByRole("navigation", { name: "Open a trading workspace" });
  expect([...ways.querySelectorAll("a")].map((a) => a.textContent)).toEqual(["Watchlist", "Desk", "Now", "Trade setup", "Screener", "TradeAI"]);
  expect(api.mock.calls.some(([u]) => String(u).startsWith("/api/admin/trading/"))).toBe(false);
  // the Journal's review is a superadmin's: this person has no such way in
  expect(screen.queryByRole("link", { name: "Trading days" })).toBeNull();
  expect(document.querySelector('[data-fold="days"]')).toBeNull();
});
