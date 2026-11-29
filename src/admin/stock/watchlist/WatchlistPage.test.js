import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import WatchlistPage from "./WatchlistPage";
import { viewOf } from "./view";

const mockApi = jest.fn();
jest.mock("../../api", () => ({ api: (...a) => mockApi(...a), peek: () => null }));
jest.mock("../analyzer/liveTicks", () => ({ TickContext: require("react").createContext(null), useTick: () => null, useLiveTicks: () => ({ store: null, state: "live", slow: {} }) }));

// made-up figures
const row = (symbol, score, rsi) => ({ symbol, name: `${symbol} Ltd`, quote: { last: 110, prevClose: 100, open: 101, high: 112, low: 99, volume: 250000, upperCircuit: 121, lowerCircuit: 99 }, daily: { score, label: "x", rsi, high52: 150, low52: 80, avgVolume: 100000, setups: [], warnings: [] }, delivery: { date: "2026-11-27", qty: 120000, pct: 48.2, word: "ordinary" }, future: symbol === "ALPHA" ? { oi: 4200000 } : null, build: symbol === "ALPHA" ? { kind: "long build-up", oiChangePct: 3.5 } : null });
// BETA trades weakly today too, so its downward daily score reads Bearish
const BOARD = { rows: [row("ALPHA", 45, 61), { ...row("BETA", -40, 28), quote: { last: 99.5, prevClose: 100, open: 101, high: 112, low: 99, volume: 250000 } }], failed: {} };

beforeEach(() =>
  mockApi.mockImplementation((url) => {
    if (url === "/api/admin/market/status") return Promise.resolve({ mode: "kite", marketHours: false });
    if (url === "/api/admin/market/watchboard") return Promise.resolve(BOARD);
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
  const desk = screen.getByRole("link", { name: "Open BETA on the Desk in a new tab" });
  expect([desk.getAttribute("href"), desk.getAttribute("target")]).toEqual(["/vdesk/stock-report?s=BETA", "_blank"]);
  fireEvent.click(screen.getByRole("button", { name: /^Bearish 1/ }));
  expect(document.querySelectorAll(".wb-table tbody tr").length).toBe(1);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Remove BETA from the watchlist" })));
  expect(mockApi).toHaveBeenCalledWith("/api/admin/market/watchlist", { method: "PUT", body: { symbols: ["ALPHA"] } });
  expect(screen.queryByRole("button", { name: /^(Buy|Sell)/ })).toBeNull();
});
