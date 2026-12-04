// Maintenance (phase 6, 4 Dec 2026): the five button-less switches and the analytics link, behind Site health.
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import MaintenanceCard from "./MaintenanceCard";

const mockApi = jest.fn();
let mockYes = false;
jest.mock("./api", () => ({ api: (...a) => mockApi(...a) }));
jest.mock("./dialog/DialogProvider", () => ({ useDialog: () => () => Promise.resolve(mockYes) }));

beforeEach(() => {
  mockApi.mockReset();
  mockApi.mockImplementation((url) => {
    if (url === "/api/admin/system/memory") return Promise.resolve({ level: "ok", heapMB: 300, heapLimitMB: 900, rssMB: 500, rssLimitMB: 1000, rule: "Tight at 80%." });
    if (url === "/api/admin/scanner") return Promise.resolve({ settings: { aiMode: "need", aiDailyCap: 10, aiToday: 2, aiReady: true } });
    return Promise.resolve({ ok: true, read: true });
  });
});

test("shows memory and the scanner's AI setting, and changes the mode", async () => {
  render(<MaintenanceCard />);
  expect(await screen.findByText(/heap 300 of 900 MB/)).toBeTruthy();
  const mode = await screen.findByDisplayValue("When needed");
  fireEvent.change(mode, { target: { value: "off" } });
  await waitFor(() => expect(mockApi).toHaveBeenCalledWith("/api/admin/scanner/settings", { method: "PUT", body: { aiMode: "off" } }));
  expect(screen.getByRole("link", { name: "Open" }).getAttribute("href")).toBe("/vdesk/analytics");
});

test("the robot's rulebook is reset only after a yes", async () => {
  render(<MaintenanceCard />);
  await screen.findByText(/heap 300/);
  mockYes = false;
  fireEvent.click(screen.getByRole("button", { name: "Reset the rules" }));
  await new Promise((r) => setTimeout(r, 0));
  expect(mockApi).not.toHaveBeenCalledWith("/api/admin/robot/reset-rules", { method: "POST" });
  mockYes = true;
  fireEvent.click(screen.getByRole("button", { name: "Reset the rules" }));
  await waitFor(() => expect(mockApi).toHaveBeenCalledWith("/api/admin/robot/reset-rules", { method: "POST" }));
  fireEvent.click(screen.getByRole("button", { name: "Read again" }));
  await waitFor(() => expect(mockApi).toHaveBeenCalledWith("/api/admin/market/delivery/refresh", { method: "POST" }));
});
