import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import AiUsage, { axis, csvOf, tok, usd } from "./AiUsage";

const mockApi = jest.fn();
const mockUser = { current: { role: "superadmin" } };
jest.mock("./api", () => ({ api: (...a) => mockApi(...a), peek: () => null }));
jest.mock("./auth", () => ({ useAuth: () => ({ user: mockUser.current }) }));
jest.mock("./visible", () => ({ everyVisible: () => () => {} }));

const flush = () => act(async () => {});
const cell = (o) => ({ calls: 0, ok: 0, failed: 0, input: 0, output: 0, cache: 0, searches: 0, usd: 0, assumed: 0, free: 0, ...o });
const DESK = cell({ calls: 4, ok: 4, input: 90000, output: 6000, usd: 1.2 });
const CHAT = cell({ calls: 2, ok: 1, failed: 1, input: 9000, output: 1000, usd: 0.3 });
// made-up figures
const DATA = {
  today: { date: "2027-01-04", ...cell({ calls: 6, failed: 1, input: 99000, output: 7000, usd: 1.5 }), trading: 1.5, saved: 2, limit: 5 },
  from: "2026-12-06", to: "2027-01-04", days: 30, day: "", since: "2027-01-01",
  total: cell({ calls: 6, failed: 1, input: 99000, output: 7000, usd: 1.5 }), chosen: cell({ calls: 6, input: 99000, output: 7000, usd: 1.5 }), month: cell({ usd: 1.5, input: 99000, output: 7000 }), before: null, activeDays: 1,
  line: [
    { date: "2027-01-03", ...cell(), saved: 0, trading: 0, groups: {} },
    { date: "2027-01-04", ...cell({ calls: 6, failed: 1, input: 99000, output: 7000, usd: 1.5 }), saved: 2, trading: 1.5, groups: { desk: { usd: 1.2, tokens: 96000, calls: 4 }, tradeai: { usd: 0.3, tokens: 10000, calls: 2 } } },
  ],
  groups: [{ id: "desk", name: "Desk AI" }, { id: "tradeai", name: "TradeAI" }],
  places: [{ ...DESK, id: "copilot", name: "Desk AI (one stock)", group: "desk" }, { ...CHAT, id: "tradeai", name: "TradeAI chat", group: "tradeai" }],
  models: [{ ...cell({ calls: 6, usd: 1.5, input: 99000, output: 7000 }), provider: "anthropic", model: "claude-opus-5-6", company: "Anthropic" }],
  hours: Array.from({ length: 24 }, (_, hour) => ({ hour, ...cell(hour === 14 ? { calls: 6, usd: 1.5 } : {}) })),
  stocks: [{ ...DESK, symbol: "SBIN", groups: { desk: { usd: 1.2, tokens: 96000, calls: 4 } }, places: [{ ...DESK, name: "Desk AI (one stock)" }] }],
  requests: [{ id: "a", at: "2027-01-04T09:00:00.000Z", name: "Desk AI (one stock)", group: "desk", symbol: "SBIN", model: "claude-opus-5-6", kind: "ask", ok: true, input: 20000, output: 1500, cache: 0, searches: 0, usd: 0.11, ms: 12300 }],
  requestCount: 1,
};

beforeEach(() => {
  mockApi.mockReset();
  mockApi.mockResolvedValue(DATA);
  mockUser.current = { role: "superadmin" };
});

test("1 Jan 2027: today's money and tokens first, then each place, stock and model with its own share", async () => {
  render(<AiUsage />);
  await flush();
  expect(mockApi).toHaveBeenCalledWith("/api/admin/ai/spend?days=30");
  const card = screen.getByRole("region", { name: "AI usage and cost" });
  expect(card.textContent).toContain("Spent today$1.50$1.50 of the $5.00 limit for trading");
  expect(screen.getByRole("meter").getAttribute("aria-valuenow")).toBe("30");
  expect(card.textContent).toContain("Tokens today106k99.0k in, 7.0k out");
  expect(card.textContent).toContain("1 failed, 2 reused free");
  expect(screen.getByRole("region", { name: "By place" }).textContent).toContain("TradeAI chat$0.3010.0k tokens · 2 requests · 20%");
  expect(screen.getByRole("region", { name: "By stock" }).textContent).toContain("SBIN$1.20");
  expect(screen.getByRole("region", { name: "By model" }).textContent).toContain("claude-opus-5-6$1.50");
  expect(screen.getByRole("figure", { name: "Cost a day" }).textContent).toContain("Limit for trading $5.00");
});

test("a press on a day shows that day alone; each paid request can be read", async () => {
  render(<AiUsage />);
  await flush();
  const cost = screen.getByRole("figure", { name: "Cost a day" });
  const bar = within(cost).getByRole("button", { name: /4 Jan.*\$1\.50, 6 requests/ });
  fireEvent.focus(bar);
  expect(within(cost).getByRole("status").textContent).toContain("TradeAI $0.30");
  fireEvent.click(bar);
  await flush();
  expect(mockApi).toHaveBeenLastCalledWith("/api/admin/ai/spend?days=30&day=2027-01-04");
  fireEvent.click(screen.getByRole("button", { name: "Each paid request" }));
  const row = screen.getByRole("row", { name: /SBIN/ });
  expect(row.textContent).toContain("claude-opus-5-6$0.1120.0k1.5k12.3 s");
});

test("a member sees the totals, never the owner's stocks or single requests", async () => {
  mockUser.current = { role: "admin" };
  mockApi.mockResolvedValue({ ...DATA, stocks: null, requests: null });
  render(<AiUsage />);
  await flush();
  expect(screen.queryByRole("region", { name: "By stock" })).toBe(null);
  expect(screen.queryByRole("button", { name: "Each paid request" })).toBe(null);
});

test("figures are short and honest, the axis ends on a round step, the file holds every division", () => {
  expect([usd(0), usd(0.004), usd(1.234), tok(950), tok(12345), tok(2500000)]).toEqual(["$0", "<$0.01", "$1.23", "950", "12.3k", "2.50M"]);
  expect(axis(4.3)).toEqual({ max: 6, ticks: [0, 2, 4, 6] });
  const csv = csvOf(DATA);
  expect(csv).toContain("2027-01-04,6,1,99000,7000,0,0,1.5000");
  expect(csv).toContain("SBIN,4,0,90000,6000,0,0,1.2000");
  expect(csvOf({ ...DATA, stocks: [{ ...DESK, symbol: "=BAD" }] })).toContain("\"'=BAD\"");
});

test("1 Jan 2027: the marks of a small cost axis can be told apart", () => {
  const marks = (most) => {
    const a = axis(most);
    return a.ticks.map((t) => (t === 0 ? "0" : usd(t, a.max / (a.ticks.length - 1))));
  };
  expect(marks(0.02)).toEqual(["0", "$0.005", "$0.010", "$0.015", "$0.020"]); // was 0 | <$0.01 | $0.01 | $0.01 | $0.02
  expect(marks(0.09)).toEqual(["0", "$0.025", "$0.050", "$0.075", "$0.100"]); // was $0.03 | $0.05 | $0.08
  expect(marks(4)).toEqual(["0", "$1.00", "$2.00", "$3.00", "$4.00"]);
  expect([usd(0.004), usd(3.456), usd(1234.5)]).toEqual(["<$0.01", "$3.46", "$1,235"]);
});
