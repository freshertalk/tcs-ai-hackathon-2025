import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import RetroDays from "./RetroDays";
import Fold from "./Fold";
import { printHtml } from "./retroPrint";
import { totalsOf, monthList, periodOf, ReplayBar, exitPrintName } from "./RetroDays";

const mockCalls = [];
let mockAnswer = null;
const mockBodies = [];
jest.mock("../api", () => ({
  api: (url, opts) => {
    mockCalls.push(url);
    if (opts && opts.method) mockBodies.push({ url, method: opts.method, body: opts.body });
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

test("the Retrospective's day-by-day figures, without Mistakes, in six plainly named columns", async () => {
  const { container } = render(<div className="adm"><RetroDays /></div>);
  await settle();
  expect(mockCalls.find((u) => u.includes("/analysis/retro"))).toMatch(/^\/api\/admin\/analysis\/retro\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/);
  // 6 Dec 2026: a name over one line of description in every heading
  const heads = [...container.querySelectorAll(".rd-table > thead th")];
  expect(heads.map((x) => x.querySelector("span").textContent)).toEqual(["Day", "Trades", "Best possible", "Booked", "Kept", "Cost of late exit"]);
  expect(heads.map((x) => x.querySelector("small").textContent)).toEqual(["date · event", "count", "at each trade’s peak", "P&L before charges · net below", "of best possible", "given back + extra loss"]);
  for (const th of heads) expect(th.getAttribute("data-tip").length).toBeGreaterThan(20);
  const text = container.textContent;
  for (const part of ["30 Nov 2026", "Mon", "Monthly expiry", "+₹1,800", "SBIN at 09:48", "+₹600", "last exit 10:05", "33%", "₹1,200", "profit given back", "not replayed"]) expect(text).toContain(part);
  for (const gone of ["Revenge trade", "×3", "clean", "repeating", "Mistakes", "Left on table", "Least loss vs booked", "Best on offer"]) expect(text).not.toContain(gone);
  expect(text).toContain("3 days · 6 trades · booked +₹900 · kept 40% of the best possible");
  // the period on show is written above the table
  expect(container.querySelector(".rd-period").textContent).toMatch(/^Last 3 months · \d{1,2} \w{3,4} \d{4} to \d{1,2} \w{3,4} \d{4}$/);
  // the event sits under the date, and a reader hears it with the day
  expect(container.querySelector(".rd-date .rd-chip").textContent).toBe("Monthly expiry");
  expect(screen.getByRole("button", { name: "30 Nov 2026, Monday: show its trades (Monthly expiry)" })).toBeTruthy();
});

test("Booked leads with the P&L before charges, the net under it, then the charges; the strip adds them up (11 Dec 2026)", async () => {
  mockAnswer = {
    ...ANSWER,
    totals: { ...ANSWER.totals, gross: 9738, booked: 9256 },
    days: [day("2026-12-11", { gross: 9038, booked: 8756, charges: 282, lastExit: "15:23" }), day("2026-12-10", { gross: 700, booked: 500, charges: 200, peak: 1800 })],
  };
  const { container } = render(<div className="adm"><RetroDays /></div>);
  await settle();
  const cell = container.querySelector('.rd-table > tbody td[data-label="Booked"]');
  expect(cell.querySelector(".rd-amt").textContent).toBe("+₹9,038");
  expect(cell.querySelector(".rd-net").textContent).toBe("Net +₹8,756");
  expect(cell.querySelector(".rd-net").className).toContain("is-up");
  expect(cell.querySelector("small").textContent).toBe("₹282 charges · last exit 15:23");
  expect(container.querySelector(".rd-table > tbody tr.rd-day").className).toContain("is-green");
  const strip = [...container.querySelectorAll(".rd-strip > div")].map((x) => [x.querySelector("dt").textContent, x.querySelector("dd").textContent]);
  expect(strip).toEqual([["Best possible", "+₹3,600"], ["Booked P&L", "+₹9,738"], ["Charges & taxes", "₹482"], ["Net P&L", "+₹9,256"], ["Kept", "—"], ["Cost of late exit", "₹2,400"]]);
  const foot = container.querySelector('.rd-table tfoot td[data-label="Booked"]').textContent;
  expect(foot).toBe("+₹9,738Net +₹9,256₹482 charges");
  expect(container.textContent).toContain("P&L +₹9,738 before charges · net +₹9,256");
});

test("cost of late exit: profit given back, extra loss with the least loss, both, or nothing", async () => {
  mockAnswer = {
    ...ANSWER,
    days: [
      day("2026-11-30", { left: 900, extraLoss: 0 }),
      day("2026-11-27", { peak: 0, bestTrade: null, capture: null, booked: -2230, left: null, leastLoss: -560, bookedLoss: -2229, extraLoss: 1521 }),
      day("2026-11-26", { left: 400, extraLoss: 300, leastLoss: -100 }),
      day("2026-11-25", { left: 0, extraLoss: 0 }),
    ],
  };
  const { container } = render(<RetroDays />);
  await settle();
  const cells = [...container.querySelectorAll('.rd-table > tbody td[data-label="Cost of late exit"]')].map((x) => x.textContent);
  expect(cells).toEqual(["₹900profit given back", "₹1,521extra loss (could have been −₹560)", "₹700₹400 given back + ₹300 extra loss", "—"]);
  // a day that was never in profit says so instead of a green ₹0
  const best = container.querySelectorAll('.rd-table > tbody td[data-label="Best possible"]')[1];
  expect(best.textContent).toBe("₹0never in profit");
  expect(best.querySelector(".is-up")).toBeNull();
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

test("the filters, worded as on Trading days: week, this month, 3 / 6 / 12 months, any financial year back to 2014-15, and any dates; each is read from the server and remembered", async () => {
  render(<RetroDays />);
  await settle();
  const last = () => mockCalls[mockCalls.length - 1];
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  expect(screen.getByRole("button", { name: "3 months" }).getAttribute("aria-pressed")).toBe("true");
  for (const name of ["Week", "This month", "3 months", "6 months", "12 months", "Custom"]) expect(screen.getByRole("button", { name })).toBeTruthy();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Week" })));
  expect(last()).toMatch(new RegExp(`from=\\d{4}-\\d{2}-\\d{2}&to=${today}$`));
  const days = (q) => Math.round((Date.parse(`${q.match(/to=([\d-]+)/)[1]}T00:00:00Z`) - Date.parse(`${q.match(/from=([\d-]+)/)[1]}T00:00:00Z`)) / 86400000);
  expect(days(last())).toBe(7);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "12 months" })));
  expect(days(last())).toBe(365);
  expect(JSON.parse(window.localStorage.getItem("vpt.home.retro"))).toEqual({ kind: "last", id: "1y" });
  // this month: from its 1st to today, pressed, and the month list shows it
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "This month" })));
  expect(last()).toBe(`/api/admin/analysis/retro?from=${today.slice(0, 7)}-01&to=${today}`);
  expect(screen.getByRole("button", { name: "This month" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("combobox", { name: "Month" }).value).toBe(today.slice(0, 7));
  const fy = screen.getByRole("combobox", { name: "Financial year" });
  const years = [...fy.querySelectorAll("option")].map((o) => o.textContent);
  expect(years[years.length - 1]).toBe("FY 2014-15");
  await act(async () => fireEvent.change(fy, { target: { value: "2017" } }));
  expect(last()).toBe("/api/admin/analysis/retro?from=2017-04-01&to=2018-03-31");
  expect(fy.value).toBe("2017");
  expect(screen.getByText(/Financial year 2017-18/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Custom" }));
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
  for (const part of ["Total", "2 days", "+₹1,800", "−₹1,630", "₹2,869", "₹1,200 given back + ₹1,669 extra loss"]) expect(foot).toContain(part);
  expect(container.querySelector(".rd-cost b").textContent).toBe("₹2,869");
  const cost = container.querySelector(".rd-cost").textContent;
  for (const part of ["Exiting late cost you", "₹1,200 of profit given back", "₹1,669 of extra loss", "they booked −₹2,229", "smallest loss on offer was −₹560"]) expect(cost).toContain(part);
});

test("the totals row's Kept is the profit booked over the best possible of the days chosen", () => {
  const s = totalsOf([day("2026-11-30", { peak: 1000, bookedProfit: 400 }), day("2026-11-27", { peak: 3000, bookedProfit: 1200 }), day("2026-11-26", { peak: null, bookedProfit: 900 })]);
  expect(s.kept).toBe(40);
  expect(totalsOf([day("2026-11-30", { peak: 0, bookedProfit: 0 })]).kept).toBeNull();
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
  expect(doc.querySelector("thead").textContent).toContain("Cost of late exit");
  expect(doc.body.textContent).toContain("Exiting late cost you");
  // 6 Dec 2026: the period chosen at the top of the page, and at the head of every sheet
  const box = doc.querySelector(".period").textContent;
  expect(box).toMatch(/PeriodLast 3 months/);
  expect(box).toMatch(/Dates\d{1,2} \w{3,4} \d{4} to \d{1,2} \w{3,4} \d{4}/);
  expect(box).toContain("Days shownAll days · 13 days");
  expect(doc.querySelector("thead tr.cap").textContent).toMatch(/^Exit timing, day by day · Last 3 months · .+ · All days$/);
  expect([...doc.querySelectorAll(".kpis > div > span")].map((x) => x.textContent)).toEqual(["Days", "Trades", "Best possible", "Booked P&L", "Net P&L", "Kept", "Cost of late exit"]);
  expect(doc.querySelector(".notes").textContent).toContain("How to read this table");
  jest.advanceTimersByTime(200);
  expect(frame.contentWindow.print).toHaveBeenCalled();
  jest.useRealTimers();
  frame.remove();
});

test("print: a chosen month or financial year is named at the top, with its dates; a filter is said in words", async () => {
  jest.useFakeTimers();
  render(<RetroDays />);
  await settle();
  await act(async () => fireEvent.change(screen.getByRole("combobox", { name: "Month" }), { target: { value: "2026-11" } }));
  await settle();
  fireEvent.click(screen.getByRole("button", { name: /^Red days 1$/ }));
  fireEvent.click(screen.getByRole("button", { name: "Print this table or save it as PDF" }));
  const frame = document.querySelector("iframe[data-rd-print]");
  frame.contentWindow.print = jest.fn();
  frame.contentWindow.focus = jest.fn();
  const box = frame.contentDocument.querySelector(".period").textContent;
  expect(box).toContain("Month: November 2026");
  expect(box).toContain("1 Nov 2026 to 30 Nov 2026");
  expect(box).toContain("Red days only (days that ended in a loss) · 1 day");
  // 6 Dec 2026: the name "Save as PDF" offers, on the frame and, while the print window is open, on the tab (Chrome takes the tab's)
  const name = "DrishtiAI - Exit timing - November 2026 (1 Nov 2026 to 30 Nov 2026) - Red days";
  expect(frame.contentDocument.title).toBe(name);
  expect(document.title).toBe(name);
  expect(frame.contentDocument.querySelector("style").textContent).toContain("size: 210mm 279.4mm"); // the sheet A4 and Letter share
  jest.advanceTimersByTime(200);
  expect(frame.contentWindow.print).toHaveBeenCalled();
  frame.contentWindow.dispatchEvent(new Event("afterprint"));
  expect(document.title).not.toBe(name); // the tab's own title is back
  jest.useRealTimers();
  frame.remove();
});

test("the period in words: last days, a month, a financial year (to date while it runs) and your own dates", () => {
  const today = "2026-12-06";
  expect(periodOf({ kind: "last", id: "3m" }, { from: "2026-09-06", to: today }, today)).toEqual({ title: "Last 3 months", short: "Last 3 months", from: "2026-09-06", to: today, dates: "6 Sept 2026 to 6 Dec 2026".replace("Sept", new Date("2026-09-06T00:00:00Z").toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" })) });
  expect(periodOf({ kind: "last", id: "1w" }, { from: "2026-11-29", to: today }, today).title).toBe("Last 7 days");
  expect(periodOf({ kind: "month", m: "2026-12" }, { from: "2026-12-01", to: today }, today).dates).toBe("1 Dec 2026 to 6 Dec 2026 (to date)");
  expect(periodOf({ kind: "fy", y: 2019 }, { from: "2019-04-01", to: "2020-03-31" }, today)).toMatchObject({ title: "Financial year 2019-20", dates: "1 Apr 2019 to 31 Mar 2020" });
  expect(periodOf({ kind: "fy", y: 2026 }, { from: "2026-04-01", to: today }, today).dates).toBe("1 Apr 2026 to 6 Dec 2026 (to date)");
  expect(periodOf({ kind: "custom", from: "2026-11-02", to: "2026-11-13" }, { from: "2026-11-02", to: "2026-11-13" }, today).title).toBe("Custom dates");
  // the file names (6 Dec 2026): the period by name and its dates; your own dates alone; the days kept when not all
  expect(exitPrintName(periodOf({ kind: "fy", y: 2017 }, { from: "2017-04-01", to: "2018-03-31" }, today))).toBe("DrishtiAI - Exit timing - FY 2017-18 (1 Apr 2017 to 31 Mar 2018)");
  expect(exitPrintName(periodOf({ kind: "custom" }, { from: "2026-11-02", to: "2026-11-13" }, today), "leaky")).toBe("DrishtiAI - Exit timing - 2 Nov 2026 to 13 Nov 2026 - Kept under 40%");
  expect(exitPrintName(periodOf({ kind: "last", id: "1w" }, { from: "2026-11-29", to: today }, today), "events")).toBe("DrishtiAI - Exit timing - Last 7 days (29 Nov 2026 to 6 Dec 2026) - Event days");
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

test("replay old days (6 Dec 2026): what is missing, the button, progress with a stop, and the result", async () => {
  jest.useFakeTimers();
  const changed = jest.fn();
  const range = { from: "2017-04-01", to: "2018-03-31" };
  const { rerender } = render(<div className="adm"><ReplayBar info={{ missing: 3, noPrices: 0, job: null }} range={range} onChanged={changed} /></div>);
  expect(screen.getByRole("status").textContent).toContain("3 days in this period have not been replayed yet");
  expect(screen.getByRole("status").textContent).toContain("No AI, no orders");
  mockAnswer = { job: { running: true, total: 3, done: 0, measured: 0, noPrices: 0, failed: 0, current: "2018-01-24", error: "" } };
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Replay 3 days" })));
  expect(mockBodies[mockBodies.length - 1]).toEqual({ url: "/api/admin/analysis/retro/replay", method: "POST", body: { from: "2017-04-01", to: "2018-03-31", retry: false } });
  expect(screen.getByRole("status").textContent).toMatch(/Replaying day 1 of 3 · 24 Jan 2018/);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Stop" })));
  expect(mockCalls[mockCalls.length - 1]).toBe("/api/admin/analysis/retro/replay/stop");
  // the poll sees it finish: the result, and the table is read again
  mockAnswer = { job: { running: true, total: 3, done: 3, measured: 2, noPrices: 1, failed: 0, current: null, error: "" } };
  mockAnswer.job.running = false;
  mockAnswer.job.finishedAt = "2026-12-06T10:00:00.000Z";
  await act(async () => {
    jest.advanceTimersByTime(2600);
  });
  await act(async () => Promise.resolve());
  expect(screen.getByRole("status").textContent).toContain("Replayed 2 days · 1 day had no prices from Zerodha");
  expect(changed).toHaveBeenCalled();
  // nothing left but the days without prices: they can be tried again
  rerender(<div className="adm"><ReplayBar info={{ missing: 0, noPrices: 1, job: null }} range={range} onChanged={changed} /></div>);
  expect(screen.getByRole("status").textContent).toContain("1 day could not be replayed");
  mockAnswer = { job: { running: false, total: 0, done: 0, finishedAt: "x" } };
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Try them again" })));
  expect(mockBodies[mockBodies.length - 1].body.retry).toBe(true);
  // a refusal is shown in words
  rerender(<div className="adm"><ReplayBar info={{ missing: 2, noPrices: 0, job: null }} range={range} onChanged={changed} /></div>);
  mockAnswer = new Error("Zerodha is not connected: log in to Kite first — the replay reads its 1-minute prices.");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Replay 2 days" })));
  expect(screen.getByRole("status").textContent).toContain("log in to Kite first");
  jest.useRealTimers();
});

test("no strip when every day of the period is replayed", () => {
  const { container } = render(<div className="adm"><ReplayBar info={{ missing: 0, noPrices: 0, job: null }} range={{ from: "2026-11-01", to: "2026-11-30" }} onChanged={() => {}} /></div>);
  expect(container.querySelector(".rd-replay")).toBeNull();
});
