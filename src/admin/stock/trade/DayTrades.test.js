// "Day's trades", drawn with made-up trades: opens on today, another day and back, what was not kept, the empty days, no connection.
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import DayTrades, { wayText } from "./DayTrades";

const mockApi = jest.fn();
jest.mock("../../api", () => ({ api: (...a) => mockApi(...a), peek: () => null }));
const mockAgain = [];
const mockStop = jest.fn();
jest.mock("../../visible", () => ({ everyVisible: (fn) => { mockAgain.push(fn); return mockStop; } }));
jest.mock("../../DatePicker", () => ({ DateField: ({ value, onChange, max }) => <input aria-label="Day" value={value} max={max} onChange={(e) => onChange(e.target.value)} /> }));

const at = (hm, day = "2027-01-04") => Date.parse(`${day}T${hm}:00+05:30`);
const row = (x) => ({ key: "NSE:AAA:MIS", symbol: "AAA", exchange: "NSE", product: "MIS", intraday: true, status: "partly", ways: ["long"], bought: { qty: 1200, avg: 100.5 }, sold: { qty: 400, avg: 102 }, open: 800, moved: null, lower: 90, upper: 110, squares: true, squareOff: "3:25 PM", lastAt: at("10:00"), orders: [{ at: at("09:30"), side: "BUY", qty: 1200, avg: 100.5, n: 3 }, { at: at("10:00"), side: "SELL", qty: 400, avg: 102, n: 1 }], ...x });
const day = (x) => ({ date: "2027-01-04", today: "2027-01-04", live: true, connected: true, error: "", closed: "", savedAt: "2027-01-04T05:00:00Z", source: "record", counts: { stocks: 1, open: 1, closed: 0 }, rows: [row()], others: 0, first: "2026-12-30", last: "2026-12-30", prev: "2027-01-01", next: null, ...x });
const old = day({ date: "2026-12-30", live: false, source: "journal", counts: { stocks: 1, open: 0, closed: 1 }, last: null, prev: "2026-12-29", next: "2026-12-31", rows: [row({ status: "closed", ways: ["short", "long"], open: 0, lower: null, upper: null, squareOff: null })] });
const none = (x) => day({ rows: [], counts: { stocks: 0, open: 0, closed: 0 }, ...x });
let answers;
const text = () => document.body.textContent;
const draw = async (by, onOpen) => {
  answers = by;
  mockAgain.length = 0;
  mockStop.mockClear();
  mockApi.mockReset();
  mockApi.mockImplementation((url) => {
    const a = answers[(/date=(.*)$/.exec(url) || [])[1] || "today"];
    return a instanceof Error ? Promise.reject(a) : Promise.resolve(a);
  });
  await act(async () => { render(<DayTrades onOpen={onOpen} />); });
};

test("opens on today: one line of counts, the row with its status in words, and its orders on a press", async () => {
  const onOpen = jest.fn();
  await draw({ today: day() }, onOpen);
  expect(mockApi.mock.calls[0][0]).toBe("/api/admin/trading/day-trades");
  for (const w of ["1 stock traded · 1 open · 0 closed", "Partly closed", "Long", "1,200", "@ 100.50", "800", "90.00 – 110.00", "3:25 PM", "Intraday"]) expect(text()).toContain(w);
  expect(screen.queryByText("Today")).toBeNull();
  const more = screen.getByRole("button", { name: "Show the orders of AAA" });
  expect(more.getAttribute("aria-expanded")).toBe("false");
  await act(async () => fireEvent.click(more));
  expect(text()).toContain("9:30 AM");
  expect(text()).toContain("3 fills");
  await act(async () => fireEvent.click(screen.getByText("Partly closed"))); // the row itself closes it again
  expect(text()).not.toContain("9:30 AM");
  fireEvent.click(screen.getByRole("button", { name: "Open AAA on the Desk" }));
  expect(onOpen).toHaveBeenCalledWith("AAA");
  expect(text()).not.toContain("9:30 AM");
});

test("another day comes from the record, is not refreshed, says what was not recorded, and Today leads back", async () => {
  await draw({ today: day(), "2026-12-30": old });
  expect(mockAgain.length).toBe(1);
  await act(async () => fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2026-12-30" } }));
  expect(mockStop).toHaveBeenCalled();
  expect(mockAgain.length).toBe(1);
  expect(text()).toContain("Short, then long");
  expect(screen.getAllByText("Not recorded").length).toBe(2);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Today" })));
  expect(mockApi.mock.calls[mockApi.mock.calls.length - 1][0]).toBe("/api/admin/trading/day-trades");
  expect(text()).toContain("Partly closed");
  expect(mockAgain.length).toBe(2);
});

test("the days with nothing say why, and lead to the last day with trades", async () => {
  await draw({ today: none(), "2026-12-30": old, "2027-01-01": none({ date: "2027-01-01", next: "2027-01-04" }), "2027-01-03": none({ date: "2027-01-03", closed: "Weekend" }) });
  expect(text()).toContain("No trades today.");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "The trading day before" })));
  expect(text()).toContain("No trades on this day.");
  await act(async () => fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2027-01-03" } }));
  expect(text()).toContain("The market was closed on this day (Weekend).");
  await act(async () => fireEvent.click(screen.getByText(/Last day with trades/)));
  expect(text()).toContain("Short, then long");
});

test("not connected, and a read that failed: the saved list stays and the page says so", async () => {
  await draw({ today: day({ connected: false, live: false }) });
  expect(text()).toContain("Zerodha is not connected: the list as last saved at 10:30 AM.");
  expect(text()).toContain("Partly closed");
  answers.today = day({ connected: false, live: false, savedAt: null, source: "journal" });
  await act(async () => { await mockAgain[0](); });
  expect(text()).toContain("Zerodha is not connected: the trades already in the Journal.");
  answers.today = new Error("The server did not answer.");
  await act(async () => { await mockAgain[0](); });
  expect(text()).toContain("The server did not answer.");
  expect(text()).toContain("Partly closed");
});

test("the positions in words", () => {
  expect([["long"], ["short", "long"], ["holdings", "long"]].map(wayText)).toEqual(["Long", "Short, then long", "Sold from holdings, then long"]);
});
