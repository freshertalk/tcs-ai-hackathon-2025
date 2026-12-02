import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import RetroDays from "./RetroDays";
import Fold from "./Fold";
import { printHtml } from "./retroPrint";
import { totalsOf, monthList } from "./RetroDays";

const mockCalls = [];
let mockAnswer = null;
jest.mock("../api", () => ({
  api: (url) => {
    mockCalls.push(url);
    return mockAnswer instanceof Error ? Promise.reject(mockAnswer) : Promise.resolve(mockAnswer);
  },
}));
jest.mock("../visible", () => ({ everyVisible: (fn) => { fn(); return () => {}; } }));

// made-up figures
const trade = (id, symbol, booked) => ({ id, symbol, side: "long", qty: 10, entryClock: "09:20", exitClock: "10:05", holdMin: 45, best: { pnl: 900, kind: "profit", clock: "09:48" }, booked, left: 900 - booked, extraLoss: 0, outcome: "gave-back", outcomeName: "Gave back a good gain" });
const day = (date, extra = {}) => ({ date, weekday: "Monday", events: [], trades: 2, peak: 1800, bestTrade: { symbol: "SBIN", clock: "09:48" }, booked: 600, lastExit: "10:05", capture: 33, left: 1200, leastLoss: null, bookedLoss: null, habits: [{ id: "x", title: "Revenge trade", repeat: true, upTo: 3 }], tradesList: [trade("a", "SBIN", 300), trade("b", "INFY", 300)], ...extra });
const ANSWER = { totals: { days: 3, trades: 6, booked: 900, capture: 40 }, days: [day("2026-11-30", { events: [{ label: "Monthly expiry", kind: "monthly" }] }), day("2026-11-27", { booked: -500, capture: null, peak: null, leastLoss: 200, bookedLoss: 500 }), day("2026-11-26", { tradesList: [] })] };
const settle = async () => {
  for (let i = 0; i < 4; i += 1) await act(async () => Promise.resolve());
};
beforeEach(() => {
  mockCalls.length = 0;
  mockAnswer = ANSWER;
  window.localStorage.clear();
});

test("the Retrospective's day-by-day columns, without Mistakes, from the same answer", async () => {
  const { container } = render(<div className="adm"><RetroDays /></div>);
  await settle();
  expect(mockCalls.find((u) => u.includes("/analysis/retro"))).toMatch(/^\/api\/admin\/analysis\/retro\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/);
  const head = [...container.querySelectorAll(".rd-table > thead th")].map((x) => x.textContent);
  expect(head).toEqual(["Date · day", "Event", "Trades", "Best on offer · when", "Booked · when", "Kept", "Left on table", "Least loss vs booked"]);
  const text = container.textContent;
  for (const part of ["30 Nov 2026", "Monthly expiry", "+₹1,800", "SBIN at 09:48", "+₹600", "last exit 10:05", "33%", "₹1,200", "₹200", "₹500", "not replayed"]) expect(text).toContain(part);
  for (const gone of ["Revenge trade", "×3", "clean", "repeating", "Mistakes"]) expect(text).not.toContain(gone);
  expect(text).toContain("3 days · 6 trades · booked +₹900 · kept 40% of what was on offer");
});

test("a day opens to its trades; filters count and narrow; the range is the Journal's remembered one", async () => {
  const { container } = render(<RetroDays />);
  await settle();
  fireEvent.click(screen.getByRole("button", { name: /30 Nov 2026, Monday: show its trades/ }));
  const inner = container.querySelector(".rd-inner");
  expect([...inner.querySelectorAll("thead th")].map((x) => x.textContent)).toEqual(["Stock", "In → out", "Best moment", "Booked", "Left / extra loss", "What happened"]);
  expect(inner.textContent).toContain("Gave back a good gain");
  fireEvent.click(screen.getByRole("button", { name: /^Red days 1$/ }));
  expect(container.querySelectorAll(".rd-table > tbody > tr:not(.rd-detail)")).toHaveLength(1);
});

test("the filters: week to a year, any financial year back to 2014-15, and any dates; each is read from the server and remembered", async () => {
  render(<RetroDays />);
  await settle();
  const last = () => mockCalls[mockCalls.length - 1];
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  expect(screen.getByRole("button", { name: "3 months" }).getAttribute("aria-pressed")).toBe("true");
  for (const name of ["Week", "Month", "3 months", "6 months", "1 year"]) expect(screen.getByRole("button", { name })).toBeTruthy();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Week" })));
  expect(last()).toMatch(new RegExp(`from=\\d{4}-\\d{2}-\\d{2}&to=${today}$`));
  const days = (q) => Math.round((Date.parse(`${q.match(/to=([\d-]+)/)[1]}T00:00:00Z`) - Date.parse(`${q.match(/from=([\d-]+)/)[1]}T00:00:00Z`)) / 86400000);
  expect(days(last())).toBe(7);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "1 year" })));
  expect(days(last())).toBe(365);
  expect(JSON.parse(window.localStorage.getItem("vpt.home.retro"))).toEqual({ kind: "last", id: "1y" });
  const fy = screen.getByRole("combobox", { name: "Financial year" });
  const years = [...fy.querySelectorAll("option")].map((o) => o.textContent);
  expect(years[years.length - 1]).toBe("FY 2014-15");
  await act(async () => fireEvent.change(fy, { target: { value: "2019" } }));
  expect(last()).toBe("/api/admin/analysis/retro?from=2019-04-01&to=2020-03-31");
  fireEvent.click(screen.getByRole("button", { name: "Pick any dates" }));
  expect(screen.getByRole("button", { name: "Go" }).disabled).toBe(true);
});

test("a reminder stays beside the table: a line for the day, another on a press, and your own words", async () => {
  const { container } = render(<RetroDays />);
  await settle();
  expect(mockCalls).toContain("/api/admin/trading/discipline");
  const line = container.querySelector(".rd-remind__line").textContent;
  expect(line.length).toBeGreaterThan(20);
  fireEvent.click(screen.getByRole("button", { name: "Another reminder" }));
  expect(container.querySelector(".rd-remind__line").textContent).not.toBe(line);
  mockAnswer = { ...ANSWER, config: { note: "One good trade is enough." } };
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Another reminder" })));
});

test("sums under the columns over every matching day, and what late exits cost", async () => {
  mockAnswer = { ...ANSWER, days: [day("2026-11-30", { extraLoss: 0 }), day("2026-11-27", { booked: -2230, peak: 0, left: null, leastLoss: -560, bookedLoss: -2229, extraLoss: 1669 })] };
  const { container } = render(<RetroDays />);
  await settle();
  expect(screen.getByRole("heading", { name: "Exit timing, day by day" })).toBeTruthy();
  const foot = container.querySelector(".rd-table tfoot").textContent;
  for (const part of ["Total", "2 days", "+₹1,800", "−₹1,630", "₹1,200", "−₹560", "−₹2,229", "₹1,669"]) expect(foot).toContain(part);
  expect(container.querySelector(".rd-cost b").textContent).toBe("₹2,869");
});

test("a month can be chosen: it is read from its first day to its last", async () => {
  render(<RetroDays />);
  await settle();
  const month = screen.getByRole("combobox", { name: "Month" });
  expect([...month.querySelectorAll("option")].map((o) => o.textContent)).toContain("November 2026");
  await act(async () => fireEvent.change(month, { target: { value: "2026-11" } }));
  expect(mockCalls[mockCalls.length - 1]).toBe("/api/admin/analysis/retro?from=2026-11-01&to=2026-11-30");
  const list = monthList("2026-02-10");
  expect([list[0], list[2], list[list.length - 1]]).toEqual(["2026-02", "2025-12", "2014-04"]);
});

test("print: every matching day (not only the page shown) as a plain table with totals, in a frame of its own", async () => {
  jest.useFakeTimers();
  mockAnswer = { ...ANSWER, days: Array.from({ length: 13 }, (_, i) => day(`2026-11-${String(i + 1).padStart(2, "0")}`)) };
  render(<RetroDays />);
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "Print this table or save it as PDF" }));
  const frame = document.querySelector("iframe[data-rd-print]");
  const doc = frame.contentDocument;
  frame.contentWindow.print = jest.fn();
  frame.contentWindow.focus = jest.fn();
  expect(doc.querySelectorAll("tbody tr")).toHaveLength(14); // 13 days and the total
  expect(doc.querySelector("thead").textContent).toContain("Left on table");
  expect(doc.body.textContent).toContain("Not exiting on time cost");
  jest.advanceTimersByTime(200);
  expect(frame.contentWindow.print).toHaveBeenCalled();
  jest.useRealTimers();
  frame.remove();
});

test("print: text is escaped and 'Hide amounts' stars the rupees", () => {
  const days = [day("2026-11-30", { events: [{ label: "<b>RBI</b>" }] })];
  const html = printHtml({ days, sum: totalsOf(days), range: "November 2026", filter: "all days", at: "now", hide: true });
  expect(html).toContain("&lt;b&gt;RBI&lt;/b&gt;");
  expect(html).toContain("₹*****");
  expect(html).not.toContain("₹1,800");
});

test("pages of 10 days", async () => {
  mockAnswer = { ...ANSWER, days: Array.from({ length: 31 }, (_, i) => day(`2026-10-${String(i + 1).padStart(2, "0")}`)) };
  const { container } = render(<RetroDays />);
  await settle();
  expect(container.querySelectorAll(".rd-table > tbody > tr")).toHaveLength(10);
  fireEvent.click(screen.getByRole("button", { name: "Next ›" }));
  expect(screen.getByText("11–20 of 31")).toBeTruthy();
});

test("a section folds, stays mounted, remembers it, and a section that draws nothing has no bar", async () => {
  const Empty = () => null;
  const { container, rerender } = render(
    <>
      <Fold id="a" title="Alpha"><p>inside</p></Fold>
      <Fold id="b" title="Beta"><Empty /></Fold>
    </>
  );
  const bar = screen.getByRole("button", { name: /Alpha/ });
  expect(bar.getAttribute("aria-expanded")).toBe("true");
  expect(container.querySelector('[data-fold="b"]').hidden).toBe(true);
  fireEvent.click(bar);
  expect(bar.getAttribute("aria-expanded")).toBe("false");
  expect(container.querySelector('[data-fold="a"] .hm-fold__body').hidden).toBe(true);
  expect(screen.getByText("inside")).toBeTruthy(); // still there, so its data keeps arriving
  expect(JSON.parse(window.localStorage.getItem("vpt.home.fold"))).toEqual({ a: true });
  rerender(<Fold id="a" title="Alpha"><p>inside</p></Fold>);
  expect(screen.getByRole("button", { name: /Alpha/ }).getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(screen.getByRole("button", { name: /Alpha/ }));
  expect(JSON.parse(window.localStorage.getItem("vpt.home.fold"))).toEqual({});
});
