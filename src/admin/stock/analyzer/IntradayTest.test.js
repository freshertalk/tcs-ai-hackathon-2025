// 1 Jan 2027: the live call tested on one stock from the Desk, intraday and on both sides (docs/architecture/76, point 20).
import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { IntradayTest } from "./BacktestPanel";
import { api } from "../../api";

jest.mock("../../api", () => ({ api: jest.fn() }));
beforeEach(() => api.mockReset());

test("nothing is replayed until asked; the answer is the record's word, the sentence, and the session figures", async () => {
  api.mockResolvedValue({
    symbol: "SBIN", available: true, costPct: 0.12, replayed: 26, trades: 48, wins: 17, proof: "losing", rule: { minDays: 20, minT: 3 },
    call: { sessions: 24, perSession: -0.5, total: -12, t: -24.5 }, mirror: { sessions: 24, perSession: 0.2, total: 4.8, t: 9.8 }, edge: { sessions: 24, perSession: -0.7, t: -17.1 },
    text: "The live call on SBIN: 48 trades in 24 of its last 26 sessions lost 12.00R after charges; the same trades on the other side made 4.80R.",
  });
  const { container } = render(<IntradayTest symbol="SBIN" />);
  expect(api).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Run the test" }));
  await waitFor(() => expect(screen.getByText("Losing.")).toBeTruthy());
  expect(api).toHaveBeenCalledWith("/api/admin/market/backtest/SBIN?strategy=livecall");
  const text = container.textContent.replace(/\s+/g, " ");
  expect(text).toContain("lost 12.00R after charges; the same trades on the other side made 4.80R.");
  expect(text).toContain("A session: the call −0.50R (t -24.5), its mirror +0.20R, the call over its mirror");
  expect(text).toContain("the call over its mirror −0.70R (t -17.1). 17 of 48 trades ended in profit. Charges 0.12% a round trip.");
  expect(screen.getByRole("button", { name: "Run again" })).toBeTruthy();
});

test("a stock that cannot be replayed says why; a failed read shows its error", async () => {
  api.mockResolvedValueOnce({ symbol: "SBIN", available: false, reason: "Paper trading on history replays 5-minute bars, which come with the Zerodha connection." });
  render(<IntradayTest symbol="SBIN" />);
  fireEvent.click(screen.getByRole("button", { name: "Run the test" }));
  await waitFor(() => expect(screen.getByText(/come with the Zerodha connection/)).toBeTruthy());
  api.mockRejectedValueOnce(new Error("Too many requests"));
  fireEvent.click(screen.getByRole("button", { name: "Run again" }));
  await waitFor(() => expect(screen.getByText("Too many requests")).toBeTruthy());
});
