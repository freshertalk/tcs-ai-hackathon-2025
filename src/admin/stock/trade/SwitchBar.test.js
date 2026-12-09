import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SwitchBar } from "./Account";

const mockCalls = [];
jest.mock("../../api", () => ({ api: (url, o) => (mockCalls.push([url, o]), Promise.resolve({})) }));

const AUTO = { enabled: true, on: "09:15", off: "15:15", words: "ON at 9:15 AM and OFF at 3:15 PM on NSE trading days; OFF on weekends and market holidays. You can still turn it on or off yourself at any time.", today: { day: "2026-12-09", trading: true } };
const status = (over = {}) => ({ enabled: false, changedAt: null, limits: { maxQty: 5000, maxValue: 500000 }, connected: true, auto: AUTO, ...over });

test("9 Dec 2026: the schedule is shown under the switch, with what OFF means; the box turns it off and on", async () => {
  mockCalls.length = 0;
  const said = [];
  const trade = { setSwitch: jest.fn(), refresh: jest.fn(() => Promise.resolve()), say: (t) => said.push(t) };
  const { rerender } = render(<SwitchBar trade={trade} status={status()} onExitAll={() => {}} />);
  expect(screen.getByText(/ON at 9:15 AM and OFF at 3:15 PM on NSE trading days/)).toBeTruthy();
  expect(screen.getByText(/exits and cancels too\) are refused until you turn it on again; Kite itself still works/)).toBeTruthy();
  const box = screen.getByRole("checkbox", { name: "Automatic" });
  expect(box.checked).toBe(true);
  fireEvent.click(box);
  await waitFor(() => expect(mockCalls).toContainEqual(["/api/admin/trading/auto-switch", { method: "PUT", body: { enabled: false } }]));
  await waitFor(() => expect(trade.refresh).toHaveBeenCalled());
  rerender(<SwitchBar trade={trade} status={status({ auto: { ...AUTO, enabled: false } })} onExitAll={() => {}} />);
  expect(screen.getByText(/The schedule is off: the switch moves only when you press it/)).toBeTruthy();
  rerender(<SwitchBar trade={trade} status={status({ auto: { ...AUTO, today: { trading: false } } })} onExitAll={() => {}} />);
  expect(screen.getByText(/No NSE session today/)).toBeTruthy();
  // an older server without the schedule: no line
  rerender(<SwitchBar trade={trade} status={status({ auto: undefined })} onExitAll={() => {}} />);
  expect(screen.queryByRole("checkbox", { name: "Automatic" })).toBeNull();
});
