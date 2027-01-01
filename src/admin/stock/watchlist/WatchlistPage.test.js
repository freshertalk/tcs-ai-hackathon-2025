import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import WatchlistPage, { withoutCalls } from "./WatchlistPage";
import { viewOf } from "./view";

const mockApi = jest.fn();
jest.mock("../../dialog/DialogProvider", () => ({ useDialog: () => () => Promise.resolve(true) }));
jest.mock("../../api", () => ({ api: (...a) => mockApi(...a), peek: () => null }));
const mockTicket = jest.fn();
jest.mock("../trade/TradeContext", () => ({
  TradeButtons: ({ symbol, product, plans }) => {
    const R = require("react");
    return R.createElement("button", { type: "button", onClick: () => mockTicket(symbol, product, plans) }, `ticket ${symbol}`);
  },
}));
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

test("a board not read for a minute loses its live calls and forecasts, not its daily readings", () => {
  const b = { rows: [{ symbol: "A", daily: { score: 45 }, live: { available: true, plan: {} }, cast: {} }] };
  expect(withoutCalls(b).rows[0]).toEqual({ symbol: "A", daily: { score: 45 }, live: null, cast: null });
  const plain = { rows: [{ symbol: "A", live: null, cast: null }] };
  expect(withoutCalls(plain)).toBe(plain); // nothing to take away: nothing is redrawn
  expect(withoutCalls(null)).toBeNull();
});

test("before 9:30 AM and after 2:45 PM a row offers no entry price: it says no new trade, and why", async () => {
  window.localStorage.clear();
  mockApi.mockImplementation((url) => {
    if (url === "/api/admin/market/status") return Promise.resolve({ mode: "kite", marketHours: true });
    if (url === "/api/admin/market/watchgroups") return Promise.resolve(GROUPS);
    if (url.startsWith("/api/admin/market/watchboard")) return Promise.resolve({ ...BOARD, rows: BOARD.rows.map((r) => ({ ...r, live: { available: true, state: "no-trade", side: "none", headline: "No fresh entries — last hour", score: 81, shut: "after 2:45 PM" } })) });
    return Promise.resolve({ watchlist: [] });
  });
  render(<WatchlistPage />);
  for (let i = 0; i < 4; i += 1) await act(async () => Promise.resolve());
  const text = document.body.textContent;
  expect(text).toContain("No new tradeafter 2:45 PM");
  expect(text).not.toMatch(/Long above|Short below/);
});

test("one row a stock with its figures, filters, a Desk link to a new tab and removal", async () => {
  window.localStorage.clear();
  render(<WatchlistPage />);
  for (let i = 0; i < 4; i += 1) await act(async () => Promise.resolve());
  // 11 Dec 2026: the page opens on the trading view; "All figures" is the full table, every figure in one row as before
  expect(screen.getByRole("button", { name: "Trading" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "All figures" }));
  expect(window.localStorage.getItem("vpt.wl.view")).toBe("all");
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

test("11 Dec 2026: the trading view shows what a day trader acts on, from the Desk's own call and forecast, and the counts are the filters", async () => {
  window.localStorage.clear();
  const base = row("ALPHA", 45, 61);
  // made-up figures: ALPHA is long in play with a plan and a forecast; BETA waits between two triggers, a hair under its upper circuit
  const alpha = {
    ...base,
    quote: { ...base.quote, avgPrice: 108, buyQty: 600, sellQty: 400 },
    live: { available: true, state: "long", side: "long", headline: "Long — in play", score: 78, threshold: 35, rsi5: 71, plan: { side: "long", entry: 110, stop: 108.9, riskPct: 1, target: 111.1, targetLabel: "1" } },
    cast: { asOf: "2026-12-11T06:10:00.000Z", h5: { minutesAhead: 4, price: 110.55, pct: 0.5, pUp: 0.6, low: 110, high: 111, lean: "up", tier: "proven", passed: false }, h15: { minutesAhead: 14, price: 111.1, pct: 1, pUp: 0.62, low: 110.2, high: 112, lean: "up", tier: "proven", passed: false } },
  };
  const beta = { ...row("BETA", -40, 28), quote: { last: 99.5, prevClose: 100, open: 101, high: 112, low: 99, volume: 250000, avgPrice: 100.5, upperCircuit: 100.5, lowerCircuit: 90 }, live: { available: true, state: "wait", side: "none", headline: "Wait", score: -5, triggers: { long: 101.2, short: 98.9 } }, cast: null };
  mockApi.mockImplementation((url) => {
    if (url === "/api/admin/market/status") return Promise.resolve({ mode: "kite", marketHours: true });
    if (url === "/api/admin/market/watchgroups") return Promise.resolve(GROUPS);
    if (url.startsWith("/api/admin/market/watchboard")) return Promise.resolve({ group: "list:main", rows: [alpha, beta], failed: {} });
    return Promise.resolve({ watchlist: [] });
  });
  render(<WatchlistPage />);
  for (let i = 0; i < 4; i += 1) await act(async () => Promise.resolve());
  expect(document.querySelector(".wb-table").className).toContain("is-trade");
  const head = [...document.querySelectorAll(".wb-table thead th button")].map((b) => b.textContent);
  expect(head).toEqual(["Stock", "Price · change", "Today’s range", "vs VWAP", "Volume · flow", "RSI", "Next 15 · 5 min", "Levels now", "DrishtiAI"]);
  const [a, b] = document.querySelectorAll(".wb-table tbody tr");
  const cell = (tr, c) => tr.querySelector(`.${c}`).textContent.replace(/\s+/g, " ").trim();
  expect(cell(a, "wb-ltp")).toBe("110.00+10.00 (+10.00%)");
  expect(cell(a, "wb-range")).toBe("99.00112.00Open 101.00 · Prev 100.00");
  expect(a.querySelector(".wb-rng__bar").getAttribute("aria-label")).toBe("Today's range 99.00 to 112.00; open 101.00; price 110.00; VWAP 108.00");
  expect(cell(a, "wb-vwap")).toBe("+1.85%108.00");
  expect(cell(a, "wb-vol")).toBe("2.50 L 2.5×60% buy");
  expect(cell(a, "wb-rsi")).toBe("61.05m 71");
  // the forecast's change is measured from the price now (110.00), not from when it was made
  expect(cell(a, "wb-cast")).toBe("111.10 +1.00%5m 110.55 +0.50%");
  expect(cell(a, "wb-act")).toBe("Buy 110.00 SL 108.90Target 111.10 · risk 1%");
  expect(a.className).toContain("is-play-long");
  // the same reading as the Desk's head: the live call leads, the daily score under it
  expect(a.querySelector(".wb-chip").textContent).toBe("▲ LONG in play");
  expect(a.querySelector(".wb-daily").textContent).toBe("Daily: Bullish +45");
  // BETA: waiting between two prices, no forecast standing, and close to its circuit — said in the row
  expect(cell(b, "wb-act")).toBe("Long above 101.20Short below 98.90");
  expect(cell(b, "wb-cast")).toBe("—");
  expect(b.querySelector(".wb-notes").textContent).toBe("1.0% to upper circuit");
  expect(b.className).not.toContain("is-play");
  // the counts are the filters; pressing one again shows everything
  const chip = (name) => screen.getByRole("button", { name });
  expect([chip(/^▲ Up 1/), chip(/^▼ Down 1/), chip(/^Above VWAP 1/), chip(/^▲ Long now 1/), chip(/^▼ Short now 0/), chip(/^Bullish 1/), chip(/^Bearish 1/)].length).toBe(7);
  fireEvent.click(chip(/^▲ Long now 1/));
  expect([...document.querySelectorAll(".wb-table tbody tr th b")].map((x) => x.textContent)).toEqual(["ALPHA"]);
  fireEvent.click(chip(/^▲ Long now 1/));
  expect(document.querySelectorAll(".wb-table tbody tr").length).toBe(2);
  // every figure can still order the table: the ones that are not a trading column are listed after them
  const options = [...screen.getByRole("combobox", { name: "Order by" }).querySelectorAll("option")].map((o) => o.textContent);
  for (const o of ["Distance from VWAP", "Forecast, next 15 minutes", "Live call score", "Nearest a circuit", "Delivery", "Open interest", "Nearest 52W high"]) expect(options).toContain(o);
  await act(async () => fireEvent.change(screen.getByRole("combobox", { name: "Order by" }), { target: { value: "vsVwap" } }));
  expect([...document.querySelectorAll(".wb-table tbody tr th b")].map((x) => x.textContent)).toEqual(["ALPHA", "BETA"]);
  // 29 Dec 2026: B and S open the order ticket (nothing is sent from here); the live call's own side carries its stop and target,
  // a stock with no call in play carries none
  fireEvent.click(screen.getByRole("button", { name: "ticket ALPHA" }));
  expect(mockTicket).toHaveBeenLastCalledWith("ALPHA", "MIS", { BUY: expect.objectContaining({ stop: 108.9, target: 111.1, risk: "" }) });
  fireEvent.click(screen.getByRole("button", { name: "ticket BETA" }));
  expect(mockTicket).toHaveBeenLastCalledWith("BETA", "MIS", {});
  // the name opens the stock on the Desk
  expect(screen.getByRole("link", { name: "ALPHA" }).getAttribute("href")).toContain("s=ALPHA");
});

test("11 Dec 2026: after the close (no live call) the cell leads with the daily word and score, and the live-call chips are not offered", async () => {
  window.localStorage.clear();
  render(<WatchlistPage />);
  for (let i = 0; i < 4; i += 1) await act(async () => Promise.resolve());
  const [a, b] = document.querySelectorAll(".wb-table tbody tr");
  expect(a.querySelector(".wb-chip").textContent).toBe("▲ Bullish");
  expect(a.querySelector(".wb-view small").textContent).toBe("score +45 · strong today");
  expect(b.querySelector(".wb-chip").textContent).toBe("▼ Bearish");
  expect(b.querySelector(".wb-view small").textContent).toBe("score -40 · weak today");
  expect(a.querySelector(".wb-act").textContent).toBe("—");
  expect(screen.queryByRole("button", { name: /Long in play/ })).toBeNull();
  expect(screen.getByRole("heading", { name: "Watchlist" })).toBeTruthy();
});

test("1 Jan 2027, the owner: the market's own line stands on the Watchlist page, once, and the Desk no longer has it", async () => {
  const usual = mockApi.getMockImplementation();
  const nifty = { id: "nifty", name: "Nifty 50", available: true, last: 25290.35, change: -19.55, changePct: -0.08, symbol: "NIFTY 50" };
  mockApi.mockImplementation((url) => (url === "/api/admin/market/context" ? Promise.resolve({ available: true, at: 1, tide: { live: true, score: 49, label: "Rising", summary: "", factors: [] }, breadth: { up: 1, down: 6 }, items: [nifty], sectors: [], notes: [] }) : usual(url)));
  render(<WatchlistPage />);
  await act(async () => {});
  const strip = screen.getByRole("region", { name: "Market context" });
  expect(strip.textContent).toContain("Market tide");
  expect(strip.textContent).toContain("Nifty 50");
  expect(screen.getByRole("button", { name: "Market & world" })).toBeTruthy();
  const desk = require("fs").readFileSync(require("path").join(__dirname, "../analyzer/Analyzer.jsx"), "utf8");
  expect(desk).not.toMatch(/MarketStrip/);
});
