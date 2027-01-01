import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import AiNeed from "./AiNeed";

const mockApi = jest.fn();
const mockUser = { current: { role: "superadmin" } };
jest.mock("./api", () => ({ api: (...a) => mockApi(...a) }));
jest.mock("./auth", () => ({ useAuth: () => ({ user: mockUser.current }) }));
jest.mock("./visible", () => ({ everyVisible: () => () => {} }));

const flush = () => act(async () => {});
const item = (o) => ({ at: "2026-12-28T05:12:00.000Z", kind: "decision", symbol: "SBIN", why: "The call is graded B, but the market leans the other way.", auto: true, model: "Claude Sonnet 5.5", free: false, input: 1800, output: 220, cacheRead: 900, searches: 0, usd: 0.0059, sec: 4.2, ok: true, ...o });
// made-up figures
const STATUS = {
  settings: { on: true, gapMin: 15, limitUsd: null, limitCalls: null },
  configured: true,
  limit: { usd: 3, used: 0.41, assumed: 0.1, reached: false },
  breaker: { tripped: false, at: null, why: "" },
  today: { date: "2026-12-28", calls: 3, automatic: 2, usd: 0.0619, unpriced: 1, free: 0, searches: 3, items: [item({}), item({ at: "2026-12-28T05:20:00.000Z", kind: "news", auto: false, why: "You asked.", searches: 3, usd: 0.056 }), item({ at: "2026-12-28T05:31:00.000Z", symbol: "TCS", model: "GPT", usd: null, ok: false, error: "timeout" })] },
  history: [{ date: "2026-12-24", calls: 6, usd: 0.21, unpriced: 0 }],
  verdict: { helps: "unknown", n: 4, note: "4 settled calls carry an AI answer; 30 are needed before the AI is judged." },
};

beforeEach(() => {
  mockApi.mockReset();
  mockUser.current = { role: "superadmin" };
});

test("27 Dec 2026: the need-based AI card says when the AI is asked, shows today's spend and what each request was for", async () => {
  mockApi.mockResolvedValue(STATUS);
  render(<AiNeed />);
  await flush();
  const card = screen.getByRole("region", { name: "Paid AI when it is needed" });
  expect(card.textContent).toContain("only when a second opinion is needed");
  expect(card.textContent).toContain("All paid AI for trading today, buttons included: $0.41 of the $3 limit.");
  expect(card.textContent).toContain("$0.10 of it is for models whose price is not on file");
  expect(card.textContent).toContain("$0.06 estimated for 3 requests (2 by itself, 1 on a press, 3 web searches)");
  expect(card.textContent).toContain("1 used a model whose price is not on file");
  expect(card.textContent).toContain("10:42 AM · SBIN · Trade decision (by itself): The call is graded B, but the market leans the other way.");
  expect(card.textContent).toContain("Claude Sonnet 5.5, 1.8k in, 220 out, 4.2 s · $0.0059");
  expect(card.textContent).toContain("News & events (on a press): You asked.");
  expect(card.textContent).toContain("Failed: timeout.");
  expect(card.textContent).toContain("price not on file");
  expect(card.textContent).toContain("Earlier days: 24/12 $0.21 (6)");
  expect(card.textContent).toContain("it never places, changes or cancels an order");
  // the limit itself is changed in Controls, and nowhere else (1 Jan 2027)
  expect(card.textContent).toContain("Limit for paid AI: none");
  expect(screen.getByText("Change it in Controls").closest("a").getAttribute("href")).toContain("#controls");
  expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
});

test("one switch turns it off; the breaker shows why it stopped and Resume starts it again; others cannot change it", async () => {
  mockApi.mockResolvedValue(STATUS);
  const { unmount } = render(<AiNeed />);
  await flush();
  mockApi.mockResolvedValue({ ...STATUS, settings: { ...STATUS.settings, on: false } });
  fireEvent.click(screen.getByLabelText("Ask the AI by itself when it is needed"));
  await flush();
  expect(mockApi).toHaveBeenCalledWith("/api/admin/ai/need", { method: "PUT", body: { on: false } });
  expect(screen.getByRole("region", { name: "Paid AI when it is needed" }).textContent).toContain("Off. The AI is asked only when you press a button.");
  unmount();
  mockApi.mockResolvedValue({ ...STATUS, breaker: { tripped: true, at: "2026-12-28T05:40:00.000Z", why: "8 automatic requests in 10 minutes." } });
  render(<AiNeed />);
  await flush();
  expect(screen.getByRole("region", { name: "Paid AI when it is needed" }).textContent).toContain("Stopped by its breaker at 11:10 AM: 8 automatic requests in 10 minutes.");
  mockApi.mockResolvedValue(STATUS);
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));
  await flush();
  expect(mockApi).toHaveBeenCalledWith("/api/admin/ai/need/resume", { method: "POST", body: undefined });
  expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
});

test("someone who is not a superadmin sees the meter but no switch", async () => {
  mockUser.current = { role: "admin" };
  mockApi.mockResolvedValue(STATUS);
  render(<AiNeed />);
  await flush();
  expect(screen.queryByLabelText("Ask the AI by itself when it is needed")).toBeNull();
  expect(screen.getByRole("region", { name: "Paid AI when it is needed" }).textContent).toContain("$0.06 estimated");
});

test("an answer without the meter says so instead of breaking the AI page", async () => {
  mockUser.current = { role: "superadmin" };
  mockApi.mockImplementation(() => Promise.resolve({ configured: true }));
  render(<AiNeed />);
  await flush();
  expect(screen.getByText(/The meter could not be read from the server just now/)).toBeTruthy();
  expect(screen.queryByRole("checkbox")).toBeNull();
});
