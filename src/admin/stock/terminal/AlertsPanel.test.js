// 1 Jan 2027: alerts on a condition of today's session (docs/architecture/76, point 24): the form sends the condition, not a price;
// the list says each in its own words, and what followed a fired one.
import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import AlertsPanel from "./AlertsPanel";

const mockAl = { add: jest.fn(), remove: jest.fn(), alerts: [], waiting: [], prices: {}, streaming: true };
jest.mock("./AlertsContext", () => ({ useAlerts: () => mockAl }));

beforeEach(() => {
  mockAl.add.mockReset().mockResolvedValue({});
  mockAl.alerts = [];
  mockAl.waiting = [];
});

test("a condition is sent as it is and needs no price; a price alert still needs one", async () => {
  render(<AlertsPanel symbol="SBIN" onClose={() => {}} />);
  const set = screen.getByRole("button", { name: "Set alert" });
  expect(set.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Side"), { target: { value: "vwap" } });
  expect(screen.getByLabelText("Price").disabled).toBe(true);
  expect(set.disabled).toBe(false);
  fireEvent.click(set);
  await waitFor(() => expect(mockAl.add).toHaveBeenCalledWith({ symbol: "SBIN", on: "vwap", note: "" }));
  fireEvent.change(screen.getByLabelText("Side"), { target: { value: "above" } });
  expect(screen.getByLabelText("Price").disabled).toBe(false);
  expect(set.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Price"), { target: { value: "812.5" } });
  fireEvent.click(set);
  await waitFor(() => expect(mockAl.add).toHaveBeenLastCalledWith({ symbol: "SBIN", price: 812.5, dir: "above", note: "" }));
});

test("the list: each alert in its own words, and what followed a fired one", () => {
  const vw = { id: "v", symbol: "SBIN", on: "vwap", dir: "below", price: 796.37, firedAt: null };
  const hi = { id: "h", symbol: "INFY", on: "dayhigh", dir: "above", price: 1512.1, firedAt: "2026-12-31T05:10:00.000Z", firedPrice: 1512.4, afterPct: 0.43 };
  mockAl.alerts = [vw, hi];
  mockAl.waiting = [vw];
  const { container } = render(<AlertsPanel symbol="SBIN" onClose={() => {}} />);
  const rows = [...container.querySelectorAll("li")].map((li) => li.textContent.replace(/\s+/g, " "));
  expect(rows[0]).toMatch(/^SBIN crosses below today’s VWAP ?watched by the server/);
  expect(rows[0]).not.toMatch(/796/);
  expect(rows[1]).toMatch(/^INFY broke today’s high: ₹1,512\.10? ?15 minutes later: 0\.43% further/);
});
