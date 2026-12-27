import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import TradingDays, { countDays, fyList, fyOf, holidayMap, levelOf, monthStart, monthsBetween, monthsOf, rangeOf } from "./TradingDays";
import { cellAmount, daysPrintHtml, daysPrintName, periodWords } from "./tradingDaysPrint";

const mockCalls = [];
let mockAnswer = null;
jest.mock("../api", () => ({
  api: (url) => {
    mockCalls.push(url);
    return mockAnswer instanceof Error ? Promise.reject(mockAnswer) : Promise.resolve(mockAnswer);
  },
}));

// made-up days, not anyone's account
const day = (date, net, extra = {}) => ({ date, net, gross: net + 20, charges: 20, trades: 2, wins: net > 0 ? 2 : 0, trips: [], ...extra });
const ANSWER = { today: "2026-11-27", fromDay: "2025-12-01", toDay: "2026-11-27", days: [day("2026-11-02", 1500), day("2026-11-03", -800), day("2026-11-05", 300), day("2026-10-14", -50)], manual: [] };
const settle = async () => {
  for (let i = 0; i < 3; i += 1) await act(async () => Promise.resolve());
};

// the made-up days are in November 2026, so "today" is held at the answer's own date: the screen reads the clock for its
// default range, and these tests would otherwise fail as soon as the calendar moved on (as it did on 1 December 2026)
beforeEach(() => {
  mockCalls.length = 0;
  mockAnswer = ANSWER;
  window.localStorage.clear();
  jest.spyOn(Date, "now").mockReturnValue(Date.parse(`${ANSWER.today}T12:00:00+05:30`));
});
afterEach(() => {
  jest.restoreAllMocks();
});

test("the arithmetic: months back, NSE sessions without weekends and holidays, green and red days", () => {
  expect([monthStart("2026-11-27", 0), monthStart("2026-11-27", 2), monthStart("2026-01-15", 1)]).toEqual(["2026-11-01", "2026-09-01", "2025-12-01"]);
  const hol = holidayMap("2026-11-01", "2026-11-30");
  expect(hol.has("2026-11-24")).toBe(true); // a weekday holiday in the built-in table
  const c = countDays({ fromDay: "2026-11-01", toDay: "2026-11-27", days: ANSWER.days, holidays: hol });
  expect([c.traded, c.green, c.red, c.net]).toEqual([3, 2, 1, 1000]);
  expect(c.sessions).toBe(20 - hol.size); // 20 weekdays from 1 to 27 Nov 2026, less the holidays on weekdays
  expect([c.best.date, c.worst.date]).toEqual(["2026-11-02", "2026-11-03"]);
  expect([levelOf(1500, [1500, -800, 300]), levelOf(300, [1500, -800, 300]), levelOf(0, [1]), levelOf(5, [])]).toEqual([4, 1, 0, 0]);
  const [nov] = monthsOf("2026-11-27", 1);
  expect(nov.label).toBe("November 2026");
  expect(nov.cells.filter(Boolean)).toHaveLength(30);
  expect(nov.cells[0]).toBe("2026-11-01"); // 1 Nov 2026 is a Sunday: no blank before it
});

test("shows the counts and a numbered grid; hovering a date shows that day's profit or loss", async () => {
  const { container } = render(
    <div className="adm">
      <TradingDays />
    </div>
  );
  await settle();
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  expect(mockCalls).toContain(`/api/admin/trading/journal/days?from=${monthStart(today, 2)}&to=${today}`);
  expect(mockCalls).toContain(`/api/admin/market/sessions?from=${monthStart(today, 2)}&to=${today}`);
  expect(screen.getByText("Days you traded").nextSibling.textContent).toBe("4"); // the default: 3 months (Sep to Nov)
  expect(screen.getByText("Profit days").nextSibling.textContent).toBe("2");
  expect(screen.getByText("Loss days").nextSibling.textContent).toBe("2");
  expect(screen.getAllByRole("group").map((g) => g.getAttribute("aria-label")).slice(1)).toEqual(["November 2026", "October 2026", "September 2026"]);
  const win = screen.getByRole("button", { name: /^\w+,? 2 Nov,? 2026: net \+₹1,500\.00/ });
  expect(win.textContent).toBe("2");
  expect(win.className).toMatch(/is-up l4/);
  expect(screen.getByRole("button", { name: /^\w+,? 3 Nov,? 2026: net −₹800\.00/ }).className).toMatch(/is-down/);
  expect(win.getAttribute("data-tip")).toBe(""); // the site's hover help does not draw a second tooltip over the card
  fireEvent.mouseEnter(win);
  const tip = screen.getByRole("tooltip");
  expect(tip.textContent).toMatch(/Net P&L \+₹1,500\.00/);
  expect(tip.textContent).toMatch(/charges ₹20\.00/);
  expect(tip.textContent).toMatch(/2 trades · 2 won/);
  // a phone's tap: focus, then click on the same date keeps the card open; a later tap closes it
  const tapped = screen.getByRole("button", { name: /^\w+,? 3 Nov,? 2026: net/ });
  fireEvent.focus(tapped);
  fireEvent.click(tapped);
  expect(screen.getByRole("tooltip").textContent).toMatch(/Net P&L −₹800\.00/);
  fireEvent.mouseEnter(screen.getByRole("button", { name: /^\w+,? 1 Nov,? 2026:/ }));
  expect(screen.getByRole("tooltip").textContent).toMatch(/Weekend · market closed/);
  fireEvent.mouseEnter(screen.getByRole("button", { name: /^\w+,? 24 Nov,? 2026:/ }));
  expect(screen.getByRole("tooltip").textContent).toMatch(/NSE holiday/);
  // another range: counted again, and remembered
  fireEvent.click(screen.getByRole("button", { name: "This month" }));
  expect(screen.getByText("Days you traded").nextSibling.textContent).toBe("3");
  fireEvent.click(screen.getByRole("button", { name: "12 months" }));
  expect(screen.getByText("Days you traded").nextSibling.textContent).toBe("4");
  expect(JSON.parse(window.localStorage.getItem("vpt.home.days"))).toEqual({ kind: "last", n: 12 });
  expect(container.querySelectorAll(".td__month")).toHaveLength(12);
});

test("financial years back to FY 2014-15, any custom range, and ranges longer than the server's three years read in parts", () => {
  expect([fyOf("2026-11-28"), fyOf("2026-02-10"), fyOf("2026-04-01")]).toEqual([2026, 2025, 2026]);
  const list = fyList("2026-11-28");
  expect([list[0], list[list.length - 1], list.length]).toEqual([2026, 2014, 13]);
  expect(rangeOf({ kind: "fy", y: 2019 }, "2026-11-28")).toMatchObject({ from: "2019-04-01", to: "2020-03-31", label: "FY 2019-20 · 1 Apr 2019 – 31 Mar 2020" });
  expect(rangeOf({ kind: "custom", from: "2015-05-10", to: "2015-06-20" }, "2026-11-28")).toMatchObject({ from: "2015-05-10", to: "2015-06-20" });
  expect(rangeOf({ kind: "last", n: 6 }, "2026-11-28")).toMatchObject({ from: "2026-06-01", to: "2026-11-28" });
  const m = monthsBetween("2015-05-10", "2015-06-20");
  expect(m.map((x) => x.label)).toEqual(["June 2015", "May 2015"]);
  expect(m[1].cells.filter((c) => c && !c.startsWith("~"))).toHaveLength(22); // 10 to 31 May
  expect(m[0].cells.filter((c) => c && c.startsWith("~"))).toHaveLength(10); // 21 to 30 June are outside
});

test("choosing a financial year, and a custom range with Go, reads that range", async () => {
  render(<TradingDays />);
  await settle();
  mockCalls.length = 0;
  fireEvent.change(screen.getByRole("combobox", { name: "Financial year" }), { target: { value: "2015" } });
  await settle();
  expect(mockCalls).toContain("/api/admin/trading/journal/days?from=2015-04-01&to=2016-03-31");
  expect(screen.getByText(/FY 2015-16 · 1 Apr 2015 – 31 Mar 2016/)).toBeTruthy();
  expect(document.querySelectorAll(".td__month")).toHaveLength(12);
  // custom: open, pick two days in the picker, Go
  fireEvent.click(screen.getByRole("button", { name: "Custom" }));
  expect(screen.getByRole("button", { name: "Go" }).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: /From – to/ }));
  const days = screen.getAllByRole("button").filter((b) => b.getAttribute("data-day"));
  const a = days[2].getAttribute("data-day");
  const b = days[9].getAttribute("data-day");
  fireEvent.click(days[2]);
  fireEvent.click(days[9]);
  mockCalls.length = 0;
  fireEvent.click(screen.getByRole("button", { name: "Go" }));
  await settle();
  expect(mockCalls).toContain(`/api/admin/trading/journal/days?from=${a}&to=${b}`);
  expect(JSON.parse(window.localStorage.getItem("vpt.home.days"))).toEqual({ kind: "custom", from: a, to: b });
}, 30000);

test("a failed read says so", async () => {
  mockAnswer = new Error("Zerodha did not answer");
  render(<TradingDays />);
  await settle();
  expect(screen.getByText(/Your trading days could not be read: Zerodha did not answer/)).toBeTruthy();
});

test("print (6 Dec 2026): a landscape page of its own with the period on top, every month's grid with each day's net, month by month and every day traded", async () => {
  jest.useFakeTimers();
  jest.setSystemTime(Date.parse(`${ANSWER.today}T12:00:00+05:30`)); // fake timers bring their own clock: held at the answer's day
  render(
    <div className="adm">
      <TradingDays />
    </div>
  );
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "Print the trading days" }));
  const frame = document.querySelector("iframe[data-rd-print]");
  frame.contentWindow.print = jest.fn();
  frame.contentWindow.focus = jest.fn();
  expect(frame.style.width).toBe("1056px"); // landscape, on the sheet A4 and Letter share (6 Dec 2026)
  const doc = frame.contentDocument;
  expect(doc.querySelector("style").textContent).toContain("size: 279.4mm 210mm");
  const box = doc.querySelector(".period").textContent;
  expect(box).toContain("PeriodLast 3 months");
  expect(box).toMatch(/Dates1 Sept? 2026 to 27 Nov 2026\s*Counted/);
  // the grids: September to November, oldest first; a traded date carries its net
  expect([...doc.querySelectorAll(".month h3")].map((h) => h.firstChild.textContent)).toEqual(["September 2026", "October 2026", "November 2026"]);
  const nov2 = [...doc.querySelectorAll(".month")][2].querySelectorAll(".c:not(.out)")[1];
  expect(nov2.textContent).toBe("2+1.5k");
  expect(nov2.className).toContain("u4");
  // the counts, more than the screen shows
  const kpis = [...doc.querySelectorAll(".kpis > div > span")].map((x) => x.textContent);
  expect(kpis).toEqual(["NSE sessions", "Days you traded", "Profit days", "Loss days", "Profit-day rate", "Realised P&L", "Charges & taxes", "Net realised P&L", "Best day", "Worst day"]);
  expect(doc.querySelector(".kpis").textContent).toContain("+₹950.00"); // net of the four days
  // month by month and every day: the four days and a total
  const tables = doc.querySelectorAll("table");
  expect(tables).toHaveLength(2);
  expect(tables[0].querySelectorAll("tbody tr")).toHaveLength(4); // 3 months and the total
  expect(tables[1].querySelectorAll("tbody tr")).toHaveLength(5); // 4 days and the total
  expect(tables[1].querySelector("thead tr.cap").textContent).toMatch(/^Trading days · Last 3 months · /);
  expect(doc.title).toMatch(/^DrishtiAI - Trading days - Last 3 months \(1 Sept? 2026 to 27 Nov 2026\)$/);
  expect(document.title).toBe(doc.title); // the tab wears the name while the print window is open (Chrome names the PDF after it)
  jest.advanceTimersByTime(200);
  expect(frame.contentWindow.print).toHaveBeenCalled();
  frame.contentWindow.dispatchEvent(new Event("afterprint"));
  expect(document.title).not.toBe(doc.title);
  jest.useRealTimers();
});

test("print words and amounts: a financial year, this month, k and L, and Hide amounts on paper", () => {
  expect(periodWords({ kind: "fy", y: 2017 }, { from: "2017-04-01", to: "2018-03-31" }, "2026-12-06")).toMatchObject({ title: "Financial year 2017-18", from: "2017-04-01", to: "2018-03-31" });
  expect(periodWords({ kind: "last", n: 1 }, { from: "2026-12-01", to: "2026-12-06" }, "2026-12-06").title).toBe("This month");
  expect(periodWords({ kind: "fy", y: 2026 }, { from: "2026-04-01", to: "2027-03-31" }, "2026-12-06").dates).toMatch(/\(to date\)$/);
  // the file names (6 Dec 2026)
  expect(daysPrintName({ kind: "fy", y: 2017 }, { from: "2017-04-01", to: "2018-03-31" }, "2026-12-06")).toBe("DrishtiAI - Trading days - FY 2017-18 (1 Apr 2017 to 31 Mar 2018)");
  expect(daysPrintName({ kind: "fy", y: 2026 }, { from: "2026-04-01", to: "2027-03-31" }, "2026-12-06")).toBe("DrishtiAI - Trading days - FY 2026-27 (1 Apr 2026 to 6 Dec 2026)");
  expect(daysPrintName({ kind: "last", n: 1 }, { from: "2026-12-01", to: "2026-12-06" }, "2026-12-06")).toBe("DrishtiAI - Trading days - December 2026 (1 Dec 2026 to 6 Dec 2026)");
  expect(daysPrintName({ kind: "custom" }, { from: "2026-10-05", to: "2026-11-20" }, "2026-12-06")).toBe("DrishtiAI - Trading days - 5 Oct 2026 to 20 Nov 2026");
  expect([cellAmount(640), cellAmount(-12345), cellAmount(1000), cellAmount(125000), cellAmount(-100000), cellAmount(null)]).toEqual(["+640", "−12.3k", "+1k", "+1.25L", "−1L", ""]);
  const days = [day("2017-11-08", 1600), day("2018-01-24", -2400)];
  const holidays = new Map([["2017-10-02", "Gandhi Jayanti"], ["2018-01-26", "Republic Day"]]);
  const html = daysPrintHtml({ sel: { kind: "fy", y: 2017 }, range: { from: "2017-04-01", to: "2018-03-31" }, today: "2026-12-06", days, holidays, counts: countDays({ fromDay: "2017-04-01", toDay: "2018-03-31", days, holidays }), at: "6 Dec 2026", hide: true });
  const doc = new DOMParser().parseFromString(html, "text/html");
  expect(doc.querySelectorAll(".month")).toHaveLength(12);
  expect(doc.querySelector(".month h3").firstChild.textContent).toBe("April 2017");
  expect(doc.body.textContent).not.toMatch(/₹\d/); // every amount starred
  expect(doc.body.textContent).toContain("₹*****");
  expect(doc.querySelector(".notes").textContent).toContain("Charges before July 2020 are an estimate");
  expect(doc.querySelectorAll(".c.hol")).toHaveLength(2); // the NSE holidays of the year marked
  expect(doc.querySelector(".notes").textContent).toContain("2 Oct 2017 (Gandhi Jayanti)");
});

test("28 Dec 2026: a range that could not be read does not show the last range's days", async () => {
  render(
    <div className="adm">
      <TradingDays />
    </div>
  );
  await settle();
  expect(screen.getAllByRole("button", { name: /1,500/ }).length).toBe(1);
  mockAnswer = new Error("The server did not answer.");
  fireEvent.click(screen.getByRole("button", { name: /12 months/ }));
  await settle();
  expect(screen.getByText(/The server did not answer/)).toBeTruthy();
  expect(screen.queryAllByRole("button", { name: /1,500/ })).toEqual([]);
});
