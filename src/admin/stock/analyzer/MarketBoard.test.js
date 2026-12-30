import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import MarketBoard from "./MarketBoard";
import * as media from "../terminal/useMedia";

const mockApi = jest.fn();
jest.mock("../../api", () => ({ api: (...a) => mockApi(...a), adminPath: (p) => p }));
jest.mock("../../visible", () => ({ everyVisible: () => () => {} }));

const row = (i, over) => ({ symbol: `S${String(i).padStart(2, "0")}`, name: `Company ${i} Limited`, open: 100, high: 110, low: 90, prevClose: 100, last: 100 + i, change: i, changePct: i, volume: 1e5, turnoverCr: 10, high52: 150, low52: 80, fromHigh52Pct: -30, fromLow52Pct: 30, rsi: 50, rsiPrev: 48, vwap: 100, vsVwapPct: 0.5, relTurnover: 1.2, ...over });
const board = (rows) => ({
  ready: true,
  live: true,
  at: "2026-12-07T05:00:00Z",
  index: { id: "NIFTY 50", name: "NIFTY 50", available: true, last: 24000, change: 30, changePct: 0.13, open: 23990, high: 24050, low: 23950, prevClose: 23970 },
  indices: [{ id: "NIFTY 50", name: "NIFTY 50", group: "Broad", count: rows.length }],
  rows,
  covered: rows.length,
  quoted: rows.length,
  withRsi: rows.length,
  breadth: { advances: rows.length, declines: 0, unchanged: 0 },
});

beforeEach(() => {
  window.localStorage.clear();
  mockApi.mockReset();
  mockApi.mockImplementation((u) => Promise.resolve(/screener\/board/.test(u) ? board(Array.from({ length: 15 }, (_, i) => row(i + 1))) : {}));
});
afterEach(() => jest.restoreAllMocks());

test("30 Dec 2026: the price, the change and the side of VWAP are the first columns, and the bar gets the board's figures", async () => {
  const onBoard = jest.fn();
  render(<MarketBoard onOpen={() => {}} onBoard={onBoard} />);
  await screen.findByText("S15");
  const heads = screen.getAllByRole("columnheader").map((x) => x.textContent.replace(/[▲▼ ]+$/, ""));
  expect(heads.slice(1, 9)).toEqual(["Symbol", "LTP", "% Change", "Change", "vs VWAP", "× usual", "Day range", "RSI (14)"]);
  // every row has a cell for each column, the index's too
  screen.getAllByRole("row").forEach((r) => expect(r.children).toHaveLength(heads.length));
  expect(onBoard).toHaveBeenCalledWith(expect.objectContaining({ ready: true }));
  // the charts are a view of the board, not a second board under it
  expect(screen.queryByText("Leaders and laggards today")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Charts" }));
  expect(screen.getByText("Leaders and laggards today")).toBeTruthy();
  expect(screen.queryByRole("table")).toBeNull();
});

test("30 Dec 2026: a phone picks the list from a menu, shows twelve stocks on two lines each, and the rest on a press", async () => {
  jest.spyOn(media, "useMedia").mockReturnValue(true);
  const onOpen = jest.fn();
  render(<MarketBoard onOpen={onOpen} />);
  const list = await screen.findByRole("list", { name: "Top gainers" });
  expect(within(list).getAllByRole("button")).toHaveLength(12);
  expect(screen.queryByRole("table")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show all 15" }));
  expect(within(list).getAllByRole("button")).toHaveLength(15);
  fireEvent.click(within(list).getByRole("button", { name: /^S15, 115.00, \+15.00%/ }));
  expect(onOpen).toHaveBeenCalledWith("S15");
  fireEvent.change(screen.getByLabelText("Which stocks"), { target: { value: "losers" } });
  expect(screen.getByText(/No stock fits/)).toBeTruthy();
});
