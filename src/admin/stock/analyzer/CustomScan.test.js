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
