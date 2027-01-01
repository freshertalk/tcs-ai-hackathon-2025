// 1 Jan 2027: the custom scanner's conditions on today's own session (docs/architecture/76, points 12 and 33): the side of VWAP,
// the gap, the day's high and low, relative volume: each has its form, and goes to the server as the server reads it.
import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import CustomScan from "./CustomScan";
import { api } from "../../api";

jest.mock("../../api", () => ({ api: jest.fn() }));
jest.mock("../../live/prices", () => ({ useLivePrices: () => ({ prices: {} }), liveRow: (r) => r }));

beforeEach(() => {
  api.mockReset();
  api.mockImplementation((url) => Promise.resolve(url === "/api/admin/market/scans" ? { scans: [] } : { ready: true, rows: [], matched: 0, considered: 400, skipped: {}, conditions: ["as the server says them"], live: false, session: "2026-12-31", at: "2026-12-31T10:30:00.000Z" }));
});

test("the intraday preset fills three conditions on today's session and the scan sends them as they are", async () => {
  render(<CustomScan onOpen={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Intraday: strong now (above VWAP, at the day’s high, on volume)" }));
  expect(screen.getByText("Side of today’s VWAP", { selector: ".cs-cond__k" })).toBeTruthy();
  expect(screen.getByText("Near today’s high", { selector: ".cs-cond__k" })).toBeTruthy();
  expect(screen.getByText("Relative volume", { selector: ".cs-cond__k" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Scan" }));
  await waitFor(() => expect(api).toHaveBeenCalledWith("/api/admin/market/screener/custom", expect.anything()));
  const sent = api.mock.calls.find((c) => c[0] === "/api/admin/market/screener/custom")[1].body;
  expect(sent.conditions).toEqual([{ type: "vwap", op: "above" }, { type: "dayhigh", within: 0.5 }, { type: "relvol", value: 1.5 }]);
});

test("each new condition can be added from the list and changed in its own form", async () => {
  render(<CustomScan onOpen={() => {}} />);
  const add = screen.getByLabelText("Add a condition");
  for (const k of ["vwap", "gap", "dayhigh", "daylow", "relvol"]) expect([...add.options].map((o) => o.value)).toContain(k);
  fireEvent.click(screen.getByRole("button", { name: "Five up days in a row" })); // one condition, so there is room for more
  fireEvent.change(add, { target: { value: "gap" } });
  fireEvent.change(add, { target: { value: "vwap" } });
  const gap = screen.getByText("Gap at the open", { selector: ".cs-cond__k" }).closest("li");
  fireEvent.change(gap.querySelector('input[aria-label="value"]'), { target: { value: "-1.5" } });
  fireEvent.change(gap.querySelector('select[aria-label="op"]'), { target: { value: "below" } });
  fireEvent.change(screen.getByText("Side of today’s VWAP", { selector: ".cs-cond__k" }).closest("li").querySelector('select[aria-label="op"]'), { target: { value: "below" } });
  fireEvent.click(screen.getByRole("button", { name: "Scan" }));
  await waitFor(() => expect(api.mock.calls.some((c) => c[0] === "/api/admin/market/screener/custom")).toBe(true));
  const sent = api.mock.calls.find((c) => c[0] === "/api/admin/market/screener/custom")[1].body;
  expect(sent.conditions.slice(1)).toEqual([{ type: "gap", op: "below", value: -1.5 }, { type: "vwap", op: "below" }]);
});

test("the rest of point 12: the opening range, the daily move, the futures' build-up and delivery, and what the scan read", async () => {
  api.mockImplementation((url) =>
    Promise.resolve(
      url === "/api/admin/market/scans"
        ? { scans: [] }
        : { ready: true, matched: 1, considered: 400, skipped: {}, conditions: ["as the server says them"], live: true, session: "2026-12-30", at: "2026-12-30T05:00:00.000Z", openingRange: { read: 39, unread: 6 }, rows: [{ symbol: "ST0", name: "Stock 0", last: 103, changePct: 1.98, rsi: 61, volume: 1e6, avgTurnoverCr: 500, build: "long build-up", delivery: 1.6, orHigh: 102.5, orLow: 101.2 }] }
    )
  );
  render(<CustomScan onOpen={() => {}} />);
  const add = screen.getByLabelText("Add a condition");
  for (const k of ["orb", "move", "range", "oi", "delivery"]) expect([...add.options].map((o) => o.value)).toContain(k);
  fireEvent.click(screen.getByRole("button", { name: "Intraday: opening-range break down, on volume" }));
  fireEvent.change(add, { target: { value: "oi" } });
  fireEvent.change(add, { target: { value: "delivery" } });
  fireEvent.change(screen.getByText("Futures build-up", { selector: ".cs-cond__k" }).closest("li").querySelector('select[aria-label="kind"]'), { target: { value: "short build-up" } });
  fireEvent.change(screen.getByText("Delivery", { selector: ".cs-cond__k" }).closest("li").querySelector('input[aria-label="value"]'), { target: { value: "2" } });
  fireEvent.click(screen.getByRole("button", { name: "Scan" }));
  await waitFor(() => expect(screen.getByText(/opening range read for 39, not read for 6/)).toBeTruthy());
  const sent = api.mock.calls.find((c) => c[0] === "/api/admin/market/screener/custom")[1].body;
  expect(sent.conditions).toEqual([{ type: "orb", dir: "below" }, { type: "vwap", op: "below" }, { type: "relvol", value: 1.5 }, { type: "oi", kind: "short build-up" }, { type: "delivery", value: 2 }]);
  expect(screen.getByText(/Stock 0 · long build-up · delivery 1\.60× · opening range ₹101\.20–102\.50/)).toBeTruthy();
});
