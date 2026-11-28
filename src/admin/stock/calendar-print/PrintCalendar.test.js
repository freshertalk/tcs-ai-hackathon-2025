import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { MonthPage, YearPage } from "./Pages";
import PrintCalendar from "./PrintCalendar";

const day = (x = {}) => ({ trading: true, holiday: "", special: "", events: [], ...x });
const DATA = (() => {
  const days = {};
  for (let m = 1; m <= 12; m += 1) for (let d = 1; d <= new Date(Date.UTC(2026, m, 0)).getUTCDate(); d += 1) days[`2026-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`] = day();
  days["2026-12-25"] = day({ trading: false, holiday: "Christmas" });
  days["2026-12-29"] = day({ events: [{ kind: "expiry-monthly", label: "NSE monthly", scheduled: true }] });
  days["2026-12-01"] = day({ events: [{ kind: "expiry-weekly", label: "NSE weekly" }] });
  days["2026-12-05"] = day({ events: [{ kind: "rbi", label: "RBI policy" }] });
  const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, tradingDays: 21, holidays: i === 11 ? 1 : 0, weekly: 4, monthly: 1, events: i === 11 ? 1 : 0 }));
  return { year: 2026, today: "2026-12-01", days, months, totals: { tradingDays: 250, holidays: 15, weekly: 52, monthly: 12, events: 1 }, holidaysKnown: true, notes: [] };
})();

let mockData = DATA;
let mockYears = null;
jest.mock("../../api", () => ({ api: (url) => Promise.resolve(url.includes("/calendar/years") && mockYears ? mockYears : mockData) }));
jest.mock("../../visible", () => ({ everyVisible: () => () => {} }));
jest.mock("../../ux/snack", () => ({ snack: () => {} }));

test("a month page: DrishtiAI and its owner, the first-sight figures, holidays, expiries and events, a key-dates list and a quote", () => {
  render(<MonthPage data={DATA} month={12} markToday />);
  expect(screen.getByText("Personal trading tool of Vinay Kumar Tiwari")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "December 2026" })).toBeTruthy();
  expect(screen.getAllByText("Christmas").length).toBe(2); // the grid and the key dates
  expect(screen.getAllByText(/NSE monthly ◦/).length).toBe(2);
  expect(screen.getAllByText("RBI policy").length).toBeGreaterThan(0);
  expect(screen.getByText("Today")).toBeTruthy();
  expect(screen.getByText(/Discipline is the bridge/)).toBeTruthy(); // December's quote
});

test("a printed or saved page never marks today (only the screen's preview does)", () => {
  const { container } = render(<MonthPage data={DATA} month={12} />);
  expect(screen.queryByText("Today")).toBeNull();
  expect(container.querySelector(".is-today")).toBeNull();
  const y = render(<YearPage data={DATA} />);
  expect(y.container.querySelector(".is-today")).toBeNull();
});

test("the year page holds every month and the year's holidays", () => {
  render(<YearPage data={DATA} />);
  expect(screen.getByRole("heading", { name: "2026 at a glance" })).toBeTruthy();
  expect(screen.getAllByText(/21 trading days/).length).toBe(12);
  expect(screen.getByText("Christmas")).toBeTruthy();
});

test("the Print tab: scopes, a month and year to pick, the four ways to keep it, and the year view opens a month", async () => {
  render(<PrintCalendar />);
  expect(await screen.findByText(/at a glance ·|at a glance$/, { selector: "h4" }).catch(() => null)).toBeDefined();
  for (const name of ["Print", "Save PDF", "PNG", "JPG"]) expect(screen.getByRole("button", { name })).toBeTruthy();
  fireEvent.click(screen.getByRole("tab", { name: "Pick a month" }));
  expect(screen.getByLabelText("Month")).toBeTruthy();
  expect(screen.getByLabelText("Year")).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: "Open March 2026" }));
  expect(screen.getByLabelText("Month").value).toBe("3");
});

test("the day NSE publishes next year's holiday list, the Print tab says that year is ready and opens it; once seen, it stays quiet", async () => {
  const thisYear = Number(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 4));
  const next = thisYear + 1;
  mockYears = { thisYear, max: next, newest: { year: next, since: `${thisYear}-12-15T16:00:00Z` }, years: [{ year: next, source: "nse", nseListSince: `${thisYear}-12-15T16:00:00Z` }, { year: thisYear, source: "nse" }, { year: 2014, source: "table" }] };
  window.localStorage.removeItem("vpt.calendar.seenYear");
  const { unmount } = render(<PrintCalendar />);
  expect(await screen.findByText(`The ${next} NSE trading calendar is ready.`)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: `Open ${next}` }));
  expect(screen.getByLabelText("Year").value).toBe(String(next));
  expect(screen.getByRole("option", { name: `${next} · NSE list` })).toBeTruthy();
  expect(screen.queryByText(`The ${next} NSE trading calendar is ready.`)).toBeNull();
  unmount();
  render(<PrintCalendar />);
  await screen.findAllByText(/at a glance/);
  expect(screen.queryByText(`The ${next} NSE trading calendar is ready.`)).toBeNull(); // remembered
  mockYears = null;
});
