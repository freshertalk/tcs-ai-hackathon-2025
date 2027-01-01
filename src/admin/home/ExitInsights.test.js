import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import ExitInsights from "./ExitInsights";

const mockApi = jest.fn();
jest.mock("../api", () => ({ api: (...a) => mockApi(...a) }));
jest.mock("../visible", () => ({ everyVisible: () => () => {} }));

// made-up figures
const row = (key, net) => ({ key, net, trades: 4, winRate: 25 });
const ANSWER = {
  insights: {
    kpis: { days: 3, trades: 8, net: -1200, winRate: 38, greenDays: 1, dayWinRate: 33, avgWin: 600, avgLoss: -900, profitFactor: 0.7, expectancy: -150, holdWin: 20, holdLoss: 90, bestStreak: 1, worstStreak: 2, drawdown: 2400 },
    equity: [{ date: "2026-12-01", net: 800, total: 800 }, { date: "2026-12-02", net: -2000, total: -1200 }],
    groups: { entry: [row("9:15–9:45", 900)], hold: [], side: [row("Short", -2100)], weekday: [], perDay: [], symbol: [row("SBIN", -300)] },
    keep: [{ what: "Entries 9:15–9:45", net: 900, trades: 4, winRate: 75 }],
    avoid: [{ what: "Short trades", net: -2100, trades: 4, winRate: 25 }],
    notes: ["Cut losses sooner."],
    minTrades: 3,
  },
  hours: [{ hour: 15, trades: 8, net: -1200 }],
  outcomes: [],
  ai: { review: { summary: "You give back gains.", behaviour: "You hold losers longer.", keep: [], avoid: [{ what: "Late shorts", why: "they lost" }], rules: [], repeating: [], next: [] }, by: { company: "NVIDIA", model: "x/free-model", free: true }, current: true, running: false, choices: { lead: { id: "nvidia", name: "NVIDIA", model: "x/free-model", free: true }, auto: true, companies: [{ id: "nvidia", name: "NVIDIA", free: true, model: "x/free-model", models: [{ id: "x/free-model", name: "Free model" }] }, { id: "anthropic", name: "Anthropic", free: false, model: "c", models: [{ id: "c", name: "Claude" }] }] } },
};
const settle = async () => {
  for (let i = 0; i < 4; i += 1) await act(async () => Promise.resolve());
};
beforeEach(() => {
  mockApi.mockReset();
  mockApi.mockImplementation(() => Promise.resolve(ANSWER));
});

test("figures, advice and the AI review for exactly the days chosen; a paid model only on a press", async () => {
  render(<ExitInsights from="2026-12-01" to="2026-12-31" only="red" label="December 2026, red days" />);
  await settle();
  expect(mockApi.mock.calls[0]).toEqual(["/api/admin/analysis/retro?from=2026-12-01&to=2026-12-31&only=red"]);
  const text = document.querySelector(".xi").textContent;
  for (const part of ["December 2026, red days", "38%", "0.7", "What to continue", "Entries 9:15–9:45", "What to avoid", "Short trades", "Cut losses sooner.", "By time of entry", "15:00", "You give back gains.", "You hold losers longer.", "Late shorts"]) expect(text).toContain(part);
  expect(mockApi.mock.calls.filter((c) => c[1])).toEqual([]);
  fireEvent.change(screen.getByLabelText("Company"), { target: { value: "anthropic" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Review with this model (paid)" })));
  expect(mockApi).toHaveBeenCalledWith("/api/admin/analysis/retro/ai", { method: "POST", body: { from: "2026-12-01", to: "2026-12-31", only: "red", provider: "anthropic", model: "c" } });
});

test("a changed range never shows the old figures under the new name", async () => {
  const view = render(<ExitInsights from="2026-12-01" to="2026-12-31" label="December 2026" />);
  await settle();
  mockApi.mockImplementation(() => new Promise(() => {}));
  view.rerender(<ExitInsights from="2026-11-01" to="2026-11-30" label="November 2026" />);
  expect(screen.getByRole("status").textContent).toBe("Working out these days…");
  expect(view.container.textContent).not.toContain("38%");
});
