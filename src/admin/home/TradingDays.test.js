import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import TradingDays, { countDays, fyList, fyOf, holidayMap, levelOf, monthStart, monthsBetween, monthsOf, rangeOf } from "./TradingDays";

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
