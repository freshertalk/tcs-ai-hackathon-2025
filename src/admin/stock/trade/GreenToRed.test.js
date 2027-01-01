// Journal → Green to Red: what it asks for, what it shows, a day's trades, and what goes to the printer.
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import GreenToRed from "./GreenToRed";

let mockAnswer;
const mockAsked = [];
jest.mock("../../api", () => ({
  ...jest.requireActual("../../api"),
  api: (url) => {
    mockAsked.push(url);
    return mockAnswer instanceof Error ? Promise.reject(mockAnswer) : Promise.resolve(mockAnswer);
  },
  peek: () => null,
}));

const trip = (o) => ({ in: "09:20", clock: "09:40", symbol: "SBIN", side: "long", qty: 100, entry: 800, exit: 820, net: 2000, total: 2000, best: true, after: false, ...o });
const day = (o = {}) => ({
  date: "2026-12-02",
  peak: 2000,
  peakClock: "09:40",
  source: "trades",
  redClock: "11:20",
  final: -1000,
  gross: -900,
  charges: 100,
  gaveBack: 3000,
  trades: 2,
  wins: 1,
  before: { trades: 1, net: 2000 },
  after: { trades: 1, losses: 1, net: -3000 },
  opened: { trades: 1, wins: 0, net: -3000 },
  worst: { symbol: "INFY", side: "short", net: -3000, clock: "11:20" },
  cause: "one",
  bigger: true,
  again: false,
  trips: [trip({}), trip({ in: "10:30", clock: "11:20", symbol: "INFY", side: "short", net: -3000, total: -1000, best: false, after: true })],
  ...o,
});
const answer = (o = {}) => ({
  period: { id: "fy", label: "This FY", fromDay: "2026-04-01", toDay: "2027-01-01" },
  min: 1,
  summary: { days: 40, green: 10, red: 1, atBest: 2000, ended: -1000, gaveBack: 3000, charges: 100, trades: 2, after: { trades: 1, net: -3000 }, opened: { days: 1, trades: 1, wins: 0, net: -3000 }, bigger: 1, again: 0 },
  habits: { red: { days: 1, trades: 2 }, kept: { days: 9, trades: 1.5 } },
  causes: [{ id: "one", days: 1, gaveBack: 3000 }],
  weekdays: [{ day: 3, green: 4, red: 1 }],
  hours: [{ hour: 9, days: 1 }],
  symbols: [{ symbol: "INFY", net: -3000, trades: 1 }],
  days: [day()],
  bare: [],
  manual: 0,
  liveSince: "2026-12-01",
  ...o,
});
const props = { sel: { period: "fy", from: "", to: "" }, kind: "intraday", side: "", setup: "", filters: "intraday", reportName: (t) => `DrishtiAI - ${t} - FY 2026-27`, fileTag: "x" };
const show = async (more = {}) => {
  const r = render(<GreenToRed {...props} {...more} />);
  await act(async () => {});
  return r;
};

beforeEach(() => {
  mockAnswer = answer();
  mockAsked.length = 0;
});
afterEach(cleanup);

test("asks for the Journal's own period and filters, and shows the day with its best, end, trades and what took it down", async () => {
  await show({ side: "long" });
  expect(mockAsked[0]).toBe("/api/admin/trading/greendays?red=1&min=1&period=fy&kind=intraday&side=long");
  const row = screen.getByRole("button", { name: /Trades of Wed.*2 Dec.*2026/ }).closest("tr");
  for (const t of ["+₹2,000", "09:40", "−₹1,000", "red from 11:20", "₹3,000", "1 won, 1 lost", "₹100", "One big loss · worst INFY −₹3,000 · 1 new trade after the best · bigger size"]) expect(row.textContent.replace(/\u2060/g, "")).toContain(t);
  expect(screen.getByText("10% of the days you were in profit")).toBeTruthy();
  expect(screen.getByText(/Nothing is filled in by guess/).textContent).toMatch(/From 1 Dec 2026/);
});

test("a day opens to its trades with the running total; the smallest profit asks again", async () => {
  await show();
  const b = screen.getByRole("button", { name: /Trades of/ });
  fireEvent.click(b);
  expect(b.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByText("Day so far").closest("table").textContent).toMatch(/INFY short.*−₹3,000−₹1,000/);
  fireEvent.click(b);
  expect(screen.queryByText("Day so far")).toBeNull();
  fireEvent.change(screen.getByLabelText(/In profit by/), { target: { value: "1000" } });
  await act(async () => {});
  expect(mockAsked[mockAsked.length - 1]).toContain("min=1000");
});

test("Print: a clean copy with every trade, named with its dates; the page comes back as it was", async () => {
  jest.useFakeTimers();
  const before = document.title;
  let seen = null;
  window.print = jest.fn(() => {
    const sheet = document.querySelector("body > .jr-print-root");
    seen = { title: document.title, text: sheet.textContent, trades: within(sheet).getAllByText("Day so far").length, root: document.documentElement.className, buttons: sheet.querySelectorAll("button").length };
  });
  await show();
  fireEvent.click(screen.getByRole("button", { name: "Print (A4)" }));
  act(() => jest.advanceTimersByTime(100));
  expect(window.print).toHaveBeenCalledTimes(1);
  expect(seen.title).toBe("DrishtiAI - Green to Red - FY 2026-27");
  expect([seen.trades, seen.buttons]).toEqual([1, 0]);
  expect(seen.root).toContain("jr-printing");
  expect(seen.text).toMatch(/This FY · 1 Apr 2026 to 1 Jan 2027/);
  act(() => window.dispatchEvent(new Event("afterprint")));
  expect([document.querySelector(".jr-print-root"), document.title, document.documentElement.className.includes("jr-printing")]).toEqual([null, before, false]);
  // one line a day when the trades are not wanted
  fireEvent.click(screen.getByLabelText("Print every trade"));
  window.print = jest.fn(() => (seen = { trades: document.querySelectorAll(".jr-print-root .g2r-trips").length }));
  fireEvent.click(screen.getByRole("button", { name: "Print (A4)" }));
  act(() => jest.advanceTimersByTime(100));
  expect(seen.trades).toBe(0);
  jest.useRealTimers();
});

test("nothing to show is said plainly, what is not known is said, an error is shown", async () => {
  mockAnswer = answer({ summary: { ...answer().summary, red: 0 }, days: [], causes: [], manual: 2, bare: [{ date: "2026-12-04", peak: 700, peakClock: null, final: -50, gaveBack: 750 }] });
  const r = await show();
  expect(screen.getByText("None of your 10 green days in this period ended at a loss.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Print (A4)" }).disabled).toBe(true);
  expect(screen.getByText(/2 losing days entered by hand/)).toBeTruthy();
  expect(screen.getByText(/Recorded live, with no trades in the journal/).textContent).toContain("best +₹700, ended −₹50");
  r.unmount();
  mockAnswer = new Error("The journal could not be read.");
  await show();
  expect(screen.getByText("The journal could not be read.")).toBeTruthy();
});

test("1 Jan 2027: one day is one day; a best with no time is said; a Saturday session has its name", async () => {
  mockAnswer = answer({ summary: { ...answer().summary, green: 1, red: 0 }, days: [], causes: [] });
  const r = await show();
  expect(screen.getByText("Your one green day in this period did not end at a loss.")).toBeTruthy();
  r.unmount();
  mockAnswer = answer({ untimed: 1, causes: [{ id: "untimed", days: 1, gaveBack: 3000 }], days: [day({ cause: "untimed", peakClock: null, source: "live" })], weekdays: [{ day: 6, green: 1, red: 1 }] });
  await show();
  expect(screen.getByText("that day")).toBeTruthy(); // was "all 1 day together"
  expect(screen.getAllByText("Not on record").length).toBeGreaterThan(0);
  expect(screen.getByText(/1 day of these has a best with no time on record, and is in no hour below/)).toBeTruthy();
  expect(screen.getByText(/other credits and debits .* are not counted here/)).toBeTruthy();
  expect(screen.getByText("Sat")).toBeTruthy();
});

test("1 Jan 2027: the share of the best to keep is read from the owner's own days, once there are five of them", async () => {
  mockAnswer = { ...answer(), keep: { days: 12, actual: 8400, rows: [{ pct: 25, stopped: 2, net: 9000, gain: 600 }, { pct: 50, stopped: 4, net: 11900, gain: 3500 }, { pct: 75, stopped: 7, net: 7000, gain: -1400 }] } };
  await show();
  const line = screen.getByText(/Stopping for the day at a share of its best/).closest("li");
  expect(line.textContent).toMatch(/on your 12 green days \(as traded \+₹8,400\): at 25% \+₹600 \(2 days stopped\); at 50% \+₹3,500 \(4 days stopped\); at 75% −₹1,400 \(7 days stopped\)\./);
  cleanup();
  mockAnswer = { ...answer(), keep: { days: 3, actual: 100, rows: [] } };
  await show();
  expect(screen.queryByText(/Stopping for the day at a share/)).toBeNull();
});
