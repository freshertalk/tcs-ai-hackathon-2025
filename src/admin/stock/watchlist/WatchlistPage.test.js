import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import WatchlistPage from "./WatchlistPage";
import { viewOf } from "./view";

const mockApi = jest.fn();
jest.mock("../../dialog/DialogProvider", () => ({ useDialog: () => () => Promise.resolve(true) }));
jest.mock("../../api", () => ({ api: (...a) => mockApi(...a), peek: () => null }));
jest.mock("../analyzer/liveTicks", () => ({ TickContext: require("react").createContext(null), useTick: () => null, useLiveTicks: () => ({ store: null, state: "live", slow: {} }) }));

// made-up figures
// the server sends the desk's own word for the score (market/analyze.js label())
const word = (s) => (s >= 50 ? "Strongly bullish" : s >= 20 ? "Bullish" : s > -20 ? "Neutral" : s > -50 ? "Bearish" : "Strongly bearish");
const row = (symbol, score, rsi) => ({ symbol, name: `${symbol} Ltd`, quote: { last: 110, prevClose: 100, open: 101, high: 112, low: 99, volume: 250000, upperCircuit: 121, lowerCircuit: 99 }, daily: { score, label: word(score), rsi, high52: 150, low52: 80, avgVolume: 100000, setups: [], warnings: [] }, delivery: { date: "2026-11-27", qty: 120000, pct: 48.2, word: "ordinary" }, future: symbol === "ALPHA" ? { oi: 4200000 } : null, build: symbol === "ALPHA" ? { kind: "long build-up", oiChangePct: 3.5 } : null });
// BETA trades weakly today too, so its downward daily score reads Bearish
const GROUPS = { max: 30, groups: [{ id: "list:main", name: "Main", kind: "own", count: 2, active: true }, { id: "niftybank", name: "NIFTY BANK", kind: "index", index: "NIFTY BANK", count: 12 }] };
const BOARD = { group: "list:main", rows: [row("ALPHA", 45, 61), { ...row("BETA", -40, 28), quote: { last: 99.5, prevClose: 100, open: 101, high: 112, low: 99, volume: 250000 } }], failed: {} };

beforeEach(() =>
  mockApi.mockImplementation((url) => {
    if (url === "/api/admin/market/status") return Promise.resolve({ mode: "kite", marketHours: false });
    if (url === "/api/admin/market/watchgroups") return Promise.resolve(GROUPS);
    if (url.startsWith("/api/admin/market/watchboard")) return Promise.resolve(url.includes("niftybank") ? { group: "niftybank", rows: [{ ...row("NIFTY BANK", 10, 50), isIndex: true }, row("ALPHA", 45, 61)] } : BOARD);
    return Promise.resolve({ watchlist: [] });
  })
);

test("the view is the daily score, made neutral when today strongly contradicts it", () => {
  expect([viewOf(45), viewOf(-45), viewOf(5), viewOf(45, { score: -80 }), viewOf(null)]).toEqual(["bullish", "bearish", "neutral", "neutral", null]);
});

test("one row a stock with its figures, filters, a Desk link to a new tab and removal", async () => {
  render(<WatchlistPage />);
  for (let i = 0; i < 4; i += 1) await act(async () => Promise.resolve());
  const rows = document.querySelectorAll(".wb-table tbody tr");
  expect(rows.length).toBe(2);
  const a = rows[0].textContent;
  for (const part of ["121.00 10.0% away", "99.00 10.0% away", "ALPHA Ltd", "110.00", "+10.00", "+10.00%", "48.2%", "42.00 L", "long build-up", "61.0", "Bullish", "150.00"]) expect(a).toContain(part);
  expect(rows[1].textContent).toContain("Bearish");
  // 11 Dec 2026: the badge carries the desk's own word and score, and today's trading is said beside it, never swapped in
  expect(rows[0].querySelector(".wb-chip").textContent).toBe("▲ Bullish");
  expect(rows[0].querySelector(".wb-view small").textContent).toBe("score +45 · strong today");
  const desk = screen.getByRole("link", { name: "Open BETA on the Desk in a new tab" });
  expect([desk.getAttribute("href"), desk.getAttribute("target")]).toEqual(["/vdesk/stock-report?s=BETA", "_blank"]);
  fireEvent.click(screen.getByRole("button", { name: /^Bearish 1/ }));
  expect(document.querySelectorAll(".wb-table tbody tr").length).toBe(1);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Remove BETA from the watchlist" })));
  expect(mockApi).toHaveBeenCalledWith("/api/admin/market/watchgroups/list", { method: "PUT", body: { id: "main", symbols: ["ALPHA"] } });
  expect(screen.queryByRole("button", { name: /^(Buy|Sell)/ })).toBeNull();
});

const settle = async () => {
  for (let i = 0; i < 8; i += 1) await act(async () => Promise.resolve());
};

test("stocks and group tabs move by keyboard (as by drag), and each order is saved", async () => {
  window.localStorage.clear();
  render(<WatchlistPage />);
  await settle();
  await act(async () => fireEvent.keyDown(screen.getByRole("button", { name: /^Move BETA/ }), { key: "ArrowUp" }));
  expect(mockApi).toHaveBeenCalledWith("/api/admin/market/watchgroups/list", { method: "PUT", body: { id: "main", symbols: ["BETA", "ALPHA"] } });
  // 9 Dec 2026: the groups are in a dropdown; a row moves up with Alt + ↑ (as by dragging its handle)
  fireEvent.click(screen.getByRole("button", { name: /^Watchlist group: Main/ }));
  await act(async () => fireEvent.keyDown(screen.getByRole("option", { name: /NIFTY BANK/ }), { key: "ArrowUp", altKey: true }));
  expect(mockApi).toHaveBeenCalledWith("/api/admin/market/watchgroups", { method: "PUT", body: { tabs: ["niftybank", "list:main"] } });
});

test("an index group starts with its index, which cannot be moved or removed; nothing of it can be deleted", async () => {
  window.localStorage.clear();
  render(<WatchlistPage />);
  await settle();
  fireEvent.click(screen.getByRole("button", { name: /^Watchlist group: Main/ }));
  fireEvent.click(screen.getByRole("option", { name: /NIFTY BANK/ }));
  await settle();
  const rows = document.querySelectorAll(".wb-table tbody tr");
  expect(rows[0].className).toContain("is-index");
  expect(rows[0].textContent).toContain("NIFTY BANK");
  expect(screen.queryByRole("button", { name: /Move NIFTY BANK/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Delete group" })).toBeNull();
  await act(async () => fireEvent.change(screen.getByRole("combobox"), { target: { value: "rsi" } }));
  expect(screen.queryByRole("button", { name: /^Move ALPHA/ })).toBeNull();
});

test("the Indices group has index columns only, gives India VIX no direction, and keeps your order", async () => {
  window.localStorage.clear();
  const index = (symbol, name, extra = {}) => ({ symbol, name, section: "Market", contract: "", desk: true, quote: { last: 110, prevClose: 100, open: 101, high: 112, low: 99 }, daily: { score: 45, label: "Bullish", rsi: 55, high52: 150, low52: 80, ret1w: 1.5, ret1m: -2.25, ret1y: 12, dma50: 105, dma200: 100 }, ...extra });
  const rows = [index("NIFTY BANK", "NIFTY BANK"), index("INDIA VIX", "INDIA VIX"), index("CRUDE FUT", "Crude oil (MCX)", { desk: false, contract: "MCX:CRUDEOIL26DECFUT", daily: { score: null, rsi: null, high52: null, low52: null, ret1w: 1, ret1m: 2, ret1y: null, dma50: null, dma200: null } })];
  mockApi.mockImplementation((url) => {
    if (url === "/api/admin/market/status") return Promise.resolve({ mode: "kite", marketHours: false });
    if (url === "/api/admin/market/watchgroups") return Promise.resolve({ max: 30, groups: [{ id: "indices", name: "Indices", kind: "indices", index: "Indices", count: 3 }] });
    return Promise.resolve({ group: "indices", rows, failed: {} });
  });
  render(<WatchlistPage />);
  await settle();
  const head = document.querySelector(".wb-table thead").textContent;
  for (const part of ["Index", "1 week", "1 month", "1 year", "50 / 200 day avg", "52W high / low"]) expect(head).toContain(part);
  for (const part of ["Circuit", "Volume", "Delivery", "Open interest"]) expect(head).not.toContain(part);
  const body = document.querySelectorAll(".wb-table tbody tr");
  expect(body[0].textContent).toContain("+1.50%");
  expect(body[0].textContent).toContain("Bullish");
  expect(body[1].textContent).toContain("fear gauge");
  expect(body[1].textContent).not.toContain("Bullish");
  expect(body[2].textContent).toContain("CRUDEOIL26DECFUT");
  expect(screen.queryByRole("link", { name: /Open Crude/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  await act(async () => fireEvent.keyDown(screen.getByRole("button", { name: /^Move INDIA VIX/ }), { key: "ArrowUp" }));
  expect(mockApi).toHaveBeenCalledWith("/api/admin/market/watchgroups", { method: "PUT", body: { group: "indices", order: ["INDIA VIX", "NIFTY BANK", "CRUDE FUT"] } });
});

test("11 Dec 2026: in the session the cell leads with the Desk's live call, in the Desk's words, and keeps the daily reading under it", async () => {
  const strongBear = { ...row("HINDCOPPER", -85, 36), live: { available: true, state: "long", side: "long", headline: "Long — in play", score: 78, threshold: 35 } };
  const waiting = { ...row("TATASTEEL", -95, 37), live: { available: true, state: "wait-short", side: "short", headline: "Wait — short only below ₹159.50", score: -20 } };
  mockApi.mockImplementation((url) => {
    if (url === "/api/admin/market/status") return Promise.resolve({ mode: "kite", marketHours: true });
    if (url === "/api/admin/market/watchgroups") return Promise.resolve(GROUPS);
    if (url.startsWith("/api/admin/market/watchboard")) return Promise.resolve({ group: "list:main", rows: [strongBear, waiting], failed: {} });
    return Promise.resolve({ watchlist: [] });
  });
  render(<WatchlistPage />);
  for (let i = 0; i < 4; i += 1) await act(async () => Promise.resolve());
  const [a, b] = document.querySelectorAll(".wb-table tbody tr");
  expect(a.querySelector(".wb-chip").textContent).toBe("▲ LONG in play");
  expect(a.querySelector(".wb-view").textContent).toContain("live score +78");
  expect(a.querySelector(".wb-daily").textContent).toBe("Daily: Strongly bearish -85");
  expect(b.querySelector(".wb-chip").textContent).toBe("▼ WAIT · short side");
});
