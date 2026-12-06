// Journal → Trading 2.0 (6 Dec 2026). The answer below was made by the real server comparison (server/trading/eras.js) from
// made-up trades (trading2.fixture.json): no one's account.
import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import Trading2 from "./Trading2";
import { TABS } from "./JournalPro";
import fixture from "./trading2.fixture.json";

const mockCalls = [];
jest.mock("../../api", () => ({
  api: (url) => {
    mockCalls.push(url);
    return Promise.resolve(require("./trading2.fixture.json"));
  },
}));
jest.mock("../../visible", () => ({ everyVisible: () => () => {} }));

const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));

beforeEach(() => {
  mockCalls.length = 0;
  window.localStorage.clear();
});

test("the tab sits after Reports, with its own key", () => {
  const i = TABS.findIndex((t) => t.id === "reports");
  expect(TABS[i + 1]).toMatchObject({ id: "v2", label: "Trading 2.0", key: "7" });
});

test("both eras side by side, every measure with its read, the habits in words, the time of day and the health parts", async () => {
  render(<Trading2 />);
  await settle();
  expect(mockCalls[0]).toBe("/api/admin/trading/journal/eras?split=2026-11-01");
  // the read in one line, from the server
  expect(screen.getByRole("status").textContent).toBe(fixture.verdict.line);
  // the two eras: dates, trades, health
  const before = screen.getByRole("region", { name: /^Before · up to 31 Oct 2026$/ });
  const after = screen.getByRole("region", { name: /^Trading 2\.0 · from 1 Nov 2026$/ });
  expect(before.textContent).toContain("3 Apr 2017 – ");
  expect(before.textContent).toContain(`${fixture.before.trades} trades`);
  expect(after.textContent).toContain("24 trades · 12 days");
  expect(within(after).getByText(String(fixture.after.health.score))).toBeTruthy();
  // side by side: grouped measures, each with Before / Trading 2.0 / Change / Read
  const table = screen.getByRole("table", { name: /Every measure/ });
  const rows = within(table).getAllByRole("row");
  expect(rows[0].textContent).toBe("MeasureBeforeTrading 2.0ChangeRead");
  const groupNames = rows.filter((r) => r.className.includes("t2-tr--group")).map((r) => r.textContent);
  expect(groupNames).toEqual(["Results", "Risk", "Costs", "Behaviour"]);
  const exp = rows.find((r) => r.textContent.startsWith("Average result per trade"));
  expect(exp.textContent).toMatch(/▲ Better/);
  expect(exp.textContent).toMatch(/clear beyond chance \(p < 0\.01\)/);
  const quick = rows.find((r) => r.textContent.startsWith("Trades within 15 min of a loss"));
  expect(quick.textContent).toMatch(/pts/); // a share changes in points
  expect(quick.textContent).toMatch(/a real change in habit/);
  const run = rows.find((r) => r.textContent.startsWith("Longest run of losing trades"));
  expect(run.textContent).toMatch(/Shown, not judged/);
  // how you trade now: the server's sentences, each marked better / worse / for reading (not by colour alone)
  const how = screen.getByRole("region", { name: "How you trade now" });
  expect(within(how).getAllByRole("listitem")).toHaveLength(fixture.behaviour.length);
  expect(within(how).getAllByLabelText("better").length).toBeGreaterThan(0);
  // when you trade: five parts of the session, before and now, each figure written
  const when = screen.getByRole("region", { name: "When you trade" });
  expect(when.querySelectorAll(".t2-pair")).toHaveLength(5);
  expect(when.textContent).toContain("9:15–9:30, the opening rush");
  // health part by part, and what you trade
  expect(screen.getByRole("region", { name: "Health, part by part" }).querySelectorAll(".t2-pair")).toHaveLength(6);
  expect(screen.getByRole("region", { name: "What you trade" }).textContent).toContain("VWAP pullback");
});

test("another first day and a narrower set of trades ask the server again; the day is remembered", async () => {
  render(<Trading2 />);
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "Intraday" }));
  await settle();
  expect(mockCalls[mockCalls.length - 1]).toBe("/api/admin/trading/journal/eras?split=2026-11-01&kind=intraday");
  expect(screen.getByRole("button", { name: "Intraday" }).getAttribute("aria-pressed")).toBe("true");
  window.localStorage.setItem("vpt.journal.t2split", "2026-10-15");
  const { unmount } = render(<Trading2 />);
  await settle();
  expect(mockCalls[mockCalls.length - 1]).toBe("/api/admin/trading/journal/eras?split=2026-10-15");
  unmount();
});
