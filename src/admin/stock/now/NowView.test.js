import React from "react";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";

let mockConn = { status: "live" };
let mockTicks = { state: "live", slow: {} };
let mockBook = null;
jest.mock("../../api", () => ({ api: jest.fn(), peek: jest.fn(() => null) }));
jest.mock("../../visible", () => ({ everyVisible: jest.fn(() => () => {}) }));
jest.mock("../../live", () => ({ useLive: () => mockConn }));
jest.mock("../analyzer/liveTicks", () => ({ TickContext: require("react").createContext(null), useTick: () => null, useLiveTicks: () => ({ store: null, ...mockTicks }) }));
jest.mock("../trade/liveBook", () => ({ useLiveBook: () => mockBook }));
// the page's larger parts have tests of their own: here only where they stand
jest.mock("../analyzer/MarketStrip", () => () => <div data-testid="strip" />);
jest.mock("../analyzer/DayBoard", () => () => <div data-testid="day" />);
jest.mock("../autopilot/AutopilotPanel", () => () => <div data-testid="autopilot" />);
jest.mock("../../home/TrustBoard", () => ({ TrustLine: () => <div data-testid="trust" /> }));
// eslint-disable-next-line import/first
import { api } from "../../api";
// eslint-disable-next-line import/first
import { everyVisible } from "../../visible";
// eslint-disable-next-line import/first
import NowView, { keepRows } from "./NowView";

const lean = (side, p, proven, tier = "clear") => ({ lean: side, tier: side === "none" ? "none" : tier, p: side === "none" ? null : p, pUp: side === "up" ? p : 0.36, pDown: side === "down" ? p : 0.33, usualUp: 0.38, usualDown: 0.37, proven, at: "2026-11-20T05:55:00.000Z" });
const row = (symbol, c15, over = {}) => ({ symbol, available: true, last: 1000, changePct: 0.5, asOf: "2026-11-20T05:40:00.000Z", calls: { 5: lean("none"), 15: c15 }, forecaster: { pUp: 0.55, pct: 0.03 }, up: 4, down: 1, speaking: 5, top: [{ name: "Pullback to VWAP in a trend", state: 1 }], vsVwapPct: 0.21, volumeX: 1.4, early: null, ...over });
const board = (over = {}) => ({
  at: "2026-11-20T05:41:10.000Z",
  trained: true,
  mode: "kite",
  rows: [
    row("INFY", lean("none")),
    row("TCS", lean("up", 0.44, false, "slight")),
    row("RELIANCE", lean("down", 0.49, true), { last: 1432.5, changePct: -0.8, up: 2, down: 6, vsVwapPct: -0.34, volumeX: 2.2, early: { tone: "warn", read: "The down-move is at risk of turning within 15 minutes: 41% against a usual 29%.", reversal: "raised", momentum: "steady" } }),
    { symbol: "NOSUCH", available: false, last: null, changePct: null, reason: "Too little price history on this stock for a forecast." },
  ],
  liveCalls: { 1: { n: 30, ok: 16 }, 3: { n: 40, ok: 24 } },
  checked: 64,
  ai: { mode: "need", usedToday: 3, perDay: 40, record: { n: 12, ok: 7, right: 0.5833 } },
  market: { available: true, session: "open", tide: { label: "Falling", score: -9, summary: "Falling tide (−9): Nifty −0.60% on the day." }, nifty: { changePct: -0.6 }, vix: { last: 15.2, changePct: 6.5 }, gift: { last: 24010, changePct: -0.95 }, breadth: { up: 1, down: 8, total: 10 }, sectors: [{ name: "IT", changePct: 0.3 }, { name: "Auto", changePct: -1.1 }] },
  systems: [
    { id: "horizon", name: "15-minute forecaster", state: "on", detail: "learned to 2026-11-19" },
    { id: "evidence", name: "Evidence desk (techniques, order book, world)", state: "learning", detail: "no usable model yet (it trains after the forecaster)" },
    { id: "recorder", name: "Market recorder", state: "needs-zerodha", detail: "Zerodha is not connected" },
  ],
  checks: { forecaster: { 1: { n: 0, ok: 0 }, 3: { n: 120, ok: 66 } }, early: null },
  ...over,
});

beforeEach(() => {
  api.mockReset();
  everyVisible.mockClear();
  mockConn = { status: "live" };
  mockTicks = { state: "live", slow: {} };
  mockBook = null;
  window.sessionStorage.clear();
});
/** The page's own answer at its address; the market's status, the forecasts and the quotes at theirs. */
const serve = (now, { status = { mode: "kite", marketHours: true, watchlist: [] }, casts = {}, more = () => null } = {}) =>
  api.mockImplementation((url) => Promise.resolve(more(url) || (url === "/api/admin/market/now" ? now : url === "/api/admin/market/status" ? status : url === "/api/admin/market/bestcast" ? casts : {})));
const bar = () => document.querySelector(".nw").textContent;

test("one page: the market, the board with every followed stock's calls (strongest proven lean first), the checks, the AI and the systems", async () => {
  const fc = { h15: { price: 1428.4, pct: -0.29, low: 1420, high: 1437, lean: "down", tier: "clear", pUp: 0.41 }, h5: null };
  serve(board(), { casts: { asOf: "2026-11-20T05:41:00.000Z", record: null, rows: [{ symbol: "RELIANCE", available: true, price: 1432.5, ...fc }, { symbol: "OPENED", available: true, price: 88.5, h15: { ...fc.h15, price: 88.9 }, h5: null }] } });
  const onOpen = jest.fn();
  render(<NowView onOpen={onOpen} />);
  await waitFor(() => expect(screen.getByText("The board")).toBeTruthy());
  // it is re-read the moment the server says any of it changed
  expect(everyVisible.mock.calls[0][2].topics).toEqual(expect.arrayContaining(["evidence", "horizon", "market", "automation", "trading"]));
  expect(document.querySelector(".nw-conn")).toBeNull(); // live is said once, by the strip's clock; a broken connection gets its own words
  // the market is the strip alone: no second set of large cards says India VIX, GIFT NIFTY and the sectors again (1 Jan 2027)
  await waitFor(() => expect(screen.getByTestId("strip")).toBeTruthy());
  expect(document.querySelector(".nw-tile")).toBeNull();
  expect(screen.getByTestId("day")).toBeTruthy();
  // the checks so far and the AI, in the bar; the board's count is on its filters
  expect(bar()).toMatch(/Calls right, 15 min60% of 40/);
  expect(bar()).toMatch(/AI reads today3 of 40/);
  // the board: the proven lean first, then the unproven one, then no lean, and last what could not be read
  const rows = [...document.querySelectorAll(".nw-table tbody tr")];
  expect(rows.map((r) => r.querySelector(".nw-sym").textContent)).toEqual(["RELIANCE", "TCS", "INFY", "NOSUCH", "OPENED"]);
  // the forecast price stands beside the evidence's lean; a stock opened a while ago is listed with its forecast too
  expect(rows[0].querySelector('[data-label="15 min"]').textContent).toBe("₹1,428.40−0.29%₹1,420.00 – ₹1,437.00▽ DOWN 49%proven");
  expect(rows[4].querySelector('[data-label="15 min"] .nm-cell b').textContent).toBe("₹88.90");
  const rel = rows[0];
  expect(rel.querySelector(".nw-lean--down.is-proven").textContent).toBe("▽ DOWN 49%proven");
  expect(rel.querySelector(".nw-split").textContent).toBe("26");
  expect(rel.querySelector(".nw-split__bar .is-down").style.width).toBe("75%");
  expect(rel.querySelector(".nw-early--warn").textContent).toBe("turn?");
  expect(rel.textContent).toMatch(/1,432\.50−0\.80%/);
  expect(rel.textContent).toMatch(/−0\.34%2\.2×/);
  expect(rows[1].querySelector(".nw-lean--up").textContent).toBe("▲ UP 44%slight");
  expect(rows[1].querySelector(".nw-lean--up").className).not.toMatch(/is-proven/);
  expect(rows[2].querySelectorAll(".nw-lean--none").length).toBe(2);
  expect(rows[3].className).toMatch(/is-off/);
  expect(rows[3].textContent).toMatch(/Too little price history on this stock for a forecast\./);
  // a stock opens on the Desk from its name or its button
  fireEvent.click(rel.querySelector(".nw-sym"));
  fireEvent.click(rows[1].querySelector(".adm-btn"));
  expect(onOpen.mock.calls.map((c) => c[0])).toEqual(["RELIANCE", "TCS"]);
  // the filters
  fireEvent.click(screen.getByText("Leaning up 1"));
  expect([...document.querySelectorAll(".nw-table tbody .nw-sym")].map((x) => x.textContent)).toEqual(["TCS"]);
  fireEvent.click(screen.getByText("Early calls 1"));
  expect([...document.querySelectorAll(".nw-table tbody .nw-sym")].map((x) => x.textContent)).toEqual(["RELIANCE"]);
  // the systems, each with its state in a word
  expect(document.querySelector(".nw-card h3 small").textContent).toMatch(/^strongest proven leans first · forecasts made on every 5-minute bar/);
  expect(document.querySelector(".nw-sys")).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: /Automatic systems/ }));
  expect(screen.getByTestId("autopilot")).toBeTruthy();
  const sys = [...document.querySelectorAll(".nw-sys li")];
  expect(sys.map((x) => x.querySelector(".nw-sys__state").textContent)).toEqual(["Needs Zerodha", "On", "Learning"]); // what needs you first, the rest one press away
  expect(screen.getByText(/1 of 3 running/)).toBeTruthy();
  expect(screen.getByText(/Nothing on this page places an order/)).toBeTruthy();
});

test("prices come from the tick stream the moment they move; your positions carry the evidence for their next 15 minutes", async () => {
  mockTicks = { state: "live", slow: { RELIANCE: { last: 1436, prevClose: 1440 } } };
  mockBook = { available: true, positions: [{ symbol: "RELIANCE", exchange: "NSE", product: "MIS", quantity: 50, average: 1430, last: 1436, pnl: 300 }, { symbol: "NIFTY26NOVFUT", exchange: "NFO", product: "NRML", quantity: 75, average: 24000, last: 24010, pnl: 750 }, { symbol: "TCS", exchange: "NSE", product: "MIS", quantity: 0, average: 0, last: 3900, pnl: 120 }] };
  serve(board(), { more: (url) => (url.startsWith("/api/admin/market/evidence/positions") ? ({ rows: [{ symbol: "RELIANCE", side: "long", available: true, lean: "down", p: 0.49, proven: true, against: true, text: "The evidence leans DOWN…", up: 2, down: 6 }] }) : null) });
  render(<NowView />);
  await waitFor(() => expect(document.querySelector(".ev-pos--against")).toBeTruthy());
  // only the open NSE cash position is listed, with what the evidence says about it
  const pos = [...document.querySelectorAll(".nw-pos li")];
  expect(pos.length).toBe(1);
  expect(pos[0].textContent).toMatch(/RELIANCE▲ LONG 50avg 1,430\.00 · now 1,436\.00\+₹300DOWN 49%against you · next 15 min/);
  expect(api.mock.calls.some((c) => c[0] === "/api/admin/market/evidence/positions?list=RELIANCE%3Along")).toBe(true);
  // on the board the streamed price and its own day's change replace the last reading
  const rel = [...document.querySelectorAll(".nw-table tbody tr")].find((r) => r.querySelector(".nw-sym").textContent === "RELIANCE");
  expect(rel.textContent).toMatch(/1,436\.00−0\.28%/);
});

test("it says plainly what is not there yet: no model, no market, a lost connection, no followed stock", async () => {
  mockConn = { status: "offline" };
  serve(board({ trained: false, rows: [], market: { available: false, reason: "Zerodha is not connected." }, liveCalls: { 1: { n: 0, ok: 0 }, 3: { n: 0, ok: 0 } }, checks: { forecaster: null, early: null }, ai: { mode: "off", usedToday: 0, perDay: 40, record: { n: 0 } } }), { status: { mode: "none", marketHours: false, watchlist: [] } });
  render(<NowView />);
  await waitFor(() => expect(screen.getByText("The board")).toBeTruthy());
  expect(document.querySelector(".nw-conn.is-offline").textContent).toMatch(/Offline — showing the last reading/);
  expect(screen.getByText(/The market is not read: Zerodha is not connected\./)).toBeTruthy();
  expect(screen.queryByTestId("strip")).toBeNull();
  expect(screen.getByText(/The evidence desk has not learned yet/)).toBeTruthy();
  // offline, it does not call itself live
  expect(screen.getByText(/The evidence desk has not learned yet/).textContent).toMatch(/showing its last reading/);
  expect(screen.getByText(/The evidence desk has not learned yet/).textContent).not.toMatch(/live now/);
  expect(screen.getByText(/No stock is followed yet/)).toBeTruthy();
  expect(bar()).toMatch(/Calls right, 15 minnone checked yet/);
  expect(bar()).toMatch(/AI reads todayswitched off/);
  expect(document.querySelector(".nw-pos")).toBeNull();
  // positions that could not be read are not "none"
  expect(document.body.textContent).toMatch(/Open positionsnot read/);
});

test("when it cannot be read at all, the reason is shown instead of an empty page", async () => {
  api.mockRejectedValue(new Error("Session expired. Sign in again."));
  render(<NowView />);
  await waitFor(() => expect(screen.getByText("Session expired. Sign in again.")).toBeTruthy());
});

test("a board still being read keeps the rows the page already had, and says so on the rest", () => {
  const old = { rows: [{ symbol: "AAA", available: true, asOf: "10:35" }, { symbol: "BBB", available: false, reason: "late bars" }] };
  const part = { partial: true, rows: [{ symbol: "AAA", available: false, pending: true, reason: "Being read now" }, { symbol: "BBB", available: false, pending: true, reason: "Being read now" }, { symbol: "CCC", available: true, asOf: "10:40" }] };
  expect(keepRows(old, part).rows.map((r) => [r.symbol, r.available, r.asOf || r.reason])).toEqual([["AAA", true, "10:35"], ["BBB", false, "Being read now"], ["CCC", true, "10:40"]]);
  // a stock that really has no reading now is not covered by an old one, and a whole board is taken as it is
  const whole = { rows: [{ symbol: "AAA", available: false, reason: "No trades" }] };
  expect(keepRows(old, whole)).toBe(whole);
  expect(keepRows(null, part)).toBe(part);
});
