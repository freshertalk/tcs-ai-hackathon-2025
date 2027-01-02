import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { api } from "../../api";
import MonthBoard from "./MonthBoard";
import { MonthPage, filledOf, inOne } from "./Pages";

jest.mock("../../api", () => ({ api: jest.fn() }));

const DAY = (d, o = {}) => [d, { trading: true, events: [], expiries: [], ...o }];
const YEAR = {
  year: 2027,
  today: "2027-01-05",
  days: Object.fromEntries([
    ...Array.from({ length: 31 }, (_, i) => DAY(`2027-01-${String(i + 1).padStart(2, "0")}`)),
    DAY("2027-01-04", { more: { lines: [], n: {}, w: 0, nifty: -0.42 } }),
    DAY("2027-01-13", {
      more: {
        nifty: null,
        w: 3,
        n: { us: 1, results: 6 },
        lines: [
          { k: "us", t: "US inflation (CPI)", w: 3, at: "19:00" },
          { k: "results", t: "Results 6: TCS, INFY, ITC", w: 2, mine: true },
          { k: "exdate", t: "Ex-date: CCC", w: 1 },
          { k: "india", t: "India industrial output (IIP)", w: 2, at: "16:00", rule: true },
          { k: "news", t: "News: a headline", w: 1 },
          { k: "deal", t: "Large deals: EEE", w: 1 },
        ],
      },
    }),
  ]),
  filled: { at: "2027-01-05T03:01:00.000Z", next: "2027-01-05T20:30:00+05:30", running: false, sources: [{ id: "a", label: "NSE: board meetings", ok: true, rows: 40, at: "2027-01-05T03:00:00.000Z" }, { id: "b", label: "NSE: ex-dates", ok: false, error: "answered 403" }, { id: "c", label: "FMP", ok: false, refused: true }] },
};
const DETAIL = (date) => ({
  date,
  figures: date === "2027-01-04" ? { nifty: [24000, -0.42, 1.1], flows: [-1200, 900], ban: ["GGG"], before: [["gift", 24010, 0.1]] } : null,
  groups: date === "2027-01-13" ? [{ id: "us", label: "US: data", means: "After our close.", total: 1, rows: [{ k: "us", t: "US inflation (CPI)", n: "expected 0.3%, last 0.2%", at: "19:00", w: 3 }] }, { id: "results", label: "Results", means: "", total: 8, rows: Array.from({ length: 8 }, (_, i) => ({ k: "results", s: `S${i}`, t: "Financial Results", w: 2, mine: i === 0 })) }] : [],
  status: YEAR.filled,
});

beforeEach(() => {
  jest.useFakeTimers("modern").setSystemTime(new Date("2027-01-05T05:00:00Z"));
  api.mockReset();
  api.mockImplementation((url) => Promise.resolve(/day=/.test(url) ? DETAIL(url.split("day=")[1]) : /fill/.test(url) ? YEAR.filled : YEAR));
});
afterEach(() => jest.useRealTimers());

test("a month that says what is known of each day, the weightiest first, and when it was filled", async () => {
  render(<MonthBoard />);
  const cell = await screen.findByRole("button", { name: /13 January: US/ });
  expect(cell.textContent).toMatch(/^137:00 PM US inflation \(CPI\)Results 6: TCS, INFY, ITC4:00 PM India industrial output \(IIP\) ◦.*\+1 more$/);
  expect(screen.getByRole("button", { name: /\b4 January/ }).textContent).toContain("−0.42%");
  expect(screen.getByText(/Filled 5 Jan, 8:31 AM · next 5 Jan, 8:30 PM · 1 of 3 sources failed/)).toBeTruthy();
  expect(screen.getByText("answered 403")).toBeTruthy();
  expect(screen.getByText("not in your plan there")).toBeTruthy();
});

test("a press opens the day: its figures, its groups with what they mean, the rest of a long list on a press", async () => {
  render(<MonthBoard />);
  fireEvent.click(await screen.findByRole("button", { name: /13 January: US/ }));
  const day = screen.getByRole("complementary");
  expect(await within(day).findByText("After our close.")).toBeTruthy();
  expect(within(day).getByText("expected 0.3%, last 0.2%")).toBeTruthy();
  expect(within(day).queryByText("S7")).toBeNull();
  fireEvent.click(within(day).getByText("Show all 8"));
  expect(within(day).getByText("S7").getAttribute("href")).toBe("/vdesk/stock-report?s=S7");
  fireEvent.click(screen.getByRole("button", { name: /\b4 January/ }));
  expect(await within(day).findByText("NIFTY 50")).toBeTruthy();
  expect(within(day).getByText("−1,200")).toBeTruthy();
  expect(within(day).getByText("F&O ban: GGG")).toBeTruthy();
});

test("one kind at a time, other months, and a reading asked for", async () => {
  render(<MonthBoard />);
  await screen.findByRole("button", { name: /13 January: US/ });
  fireEvent.click(screen.getByRole("button", { name: "Ex-dates" }));
  expect(screen.getByRole("button", { name: /13 January: Ex/ }).textContent).toBe("13Ex-date: CCC");
  fireEvent.click(screen.getByLabelText("The month after"));
  expect(screen.getByRole("heading", { name: "February 2027" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Today" }));
  expect(screen.getByRole("heading", { name: "January 2027" })).toBeTruthy();
  fireEvent.click(screen.getByText("Read all now"));
  await waitFor(() => expect(api).toHaveBeenCalledWith("/api/admin/calendar/fill", { method: "POST" }));
});

test("on paper: data, results and ex-dates stand in the day, a full day in one line each; news and deals do not", () => {
  const list = filledOf(YEAR.days["2027-01-13"]).map((e) => e.label);

  expect([...list].sort()).toEqual(["Ex-date: CCC", "India industrial output (IIP)", "Results 6: TCS, INFY, ITC", "US inflation (CPI)"]);
  expect([inOne("Results 6: TCS, INFY, ITC"), inOne("Ex-date: CCC"), inOne("Results: A, B"), inOne("US jobs report")]).toEqual(["Results 6: TCS", "Ex-date: CCC", "Results 2: A", "US jobs report"]);
  render(<MonthPage data={{ ...YEAR, months: [{ month: 1, tradingDays: 20, holidays: 1, weekly: 8, monthly: 2, events: 0 }] }} month={1} />);
  expect(screen.getByText("Results 6: TCS")).toBeTruthy();
  expect(screen.queryByText(/a headline/)).toBeNull();
});
