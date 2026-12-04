// Which engines are proven (phase 4, 4 Dec 2026): the bench's record read once, verdicts in words, hidden from members.
import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import BenchPanel from "./BenchPanel";

const mockApi = jest.fn();
jest.mock("../api", () => ({ api: (...a) => mockApi(...a) }));
afterEach(() => mockApi.mockReset());

test("shows each engine's verdict and the count of the proven", async () => {
  mockApi.mockResolvedValue({
    available: true,
    at: "2026-12-04T15:00:00Z",
    sessions: 240,
    from: "2025-12-01",
    to: "2026-12-04",
    rows: [{ id: "setup", name: "Trade setup", verdict: "loses money", n: 400, avgR: -0.08, why: "costs" }],
    forecasts: { rows: [{ id: "horizon:15", name: "Forecaster, 15 min", verdict: "beats a coin", judged: 900, hitPct: 54 }] },
  });
  render(<BenchPanel />);
  expect(await screen.findByText("Which engines are proven")).toBeTruthy();
  expect(screen.getByText("loses money")).toBeTruthy();
  expect(screen.getByText("beats a coin")).toBeTruthy();
  expect(screen.getByText("400 trades · -0.08R a trade")).toBeTruthy();
  expect(screen.getByText(/1 of 2 proven/)).toBeTruthy();
  expect(screen.getByText(/not a promise/)).toBeTruthy();
  expect(mockApi).toHaveBeenCalledTimes(1);
});

test("not measured yet says so; a member (403) sees nothing", async () => {
  mockApi.mockResolvedValue({ available: false, reason: "Not measured yet." });
  const { unmount } = render(<BenchPanel />);
  expect(await screen.findByText("Not measured yet.")).toBeTruthy();
  unmount();
  mockApi.mockRejectedValue(Object.assign(new Error("Forbidden"), { status: 403 }));
  const { container } = render(<BenchPanel />);
  await waitFor(() => expect(container.textContent).toBe(""));
});
