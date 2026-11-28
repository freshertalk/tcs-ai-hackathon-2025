import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import Retrospective, { rangeOf } from "./Retrospective";
import SAMPLE from "./__fixtures__/retro-sample.json"; // made-up trades (scratch generator), not anyone's account

const mockCalls = [];
jest.mock("../../api", () => ({
  api: (url, opts) => {
    mockCalls.push([url, opts]);
    return Promise.resolve(opts && opts.method === "POST" ? { review: {}, by: {} } : require("./__fixtures__/retro-sample.json"));
  },
}));
const settle = async () => {
  for (let i = 0; i < 3; i += 1) await act(async () => Promise.resolve());
};
beforeEach(() => {
  mockCalls.length = 0;
  window.localStorage.clear();
});

test("ranges: the last days, this financial year, all time, custom", () => {
  expect(rangeOf({ id: "30" }, "2026-11-28")).toEqual({ from: "2026-10-29", to: "2026-11-28" });
  expect(rangeOf({ id: "fy" }, "2026-02-10")).toEqual({ from: "2025-04-01", to: "2026-02-10" });
  expect(rangeOf({ id: "all" }, "2026-11-28")).toEqual({ from: "", to: "" });
  expect(rangeOf({ id: "custom", from: "2026-01-05", to: "2026-01-20" }, "2026-11-28")).toEqual({ from: "2026-01-05", to: "2026-01-20" });
});

test("shows the period's figures, the charts, the AI coach and each day with its repeats; a paid model runs only on a press", async () => {
  render(
    <div className="adm">
      <Retrospective />
    </div>
  );
  await settle();
  expect(mockCalls[0][0]).toMatch(/^\/api\/admin\/analysis\/retro\?from=\d{4}-\d{2}-\d{2}&to=/);
  expect(screen.getByText("Winners turned losers").nextSibling.textContent).toBe(String(SAMPLE.totals.winnersToLosers));
  expect(screen.getByText("Repeated mistakes", { selector: "dt" }).nextSibling.textContent).toBe(String(SAMPLE.totals.repeats));
  expect(screen.getByRole("img", { name: /profit on offer at the trades' best moments/ })).toBeTruthy();
  expect(screen.getByRole("img", { name: /How the trades ended/ })).toBeTruthy();
  expect(screen.getByText(/Made-up review for the preview/)).toBeTruthy();
  expect(screen.getByText(/NVIDIA · nemotron-3-ultra-550b-a55b · free · by itself/)).toBeTruthy();
  // the day table: a repeated habit carries its count
  const table = screen.getByRole("table");
  expect(table.querySelectorAll(".rt-hab.is-repeat").length).toBeGreaterThan(0);
  expect(within(table).getAllByText(/^×\d+$/).length).toBeGreaterThan(0);
  // opening a day lists its trades: best moment with its time, which time each habit is
  fireEvent.click(within(table).getAllByRole("button", { expanded: false })[0]);
  expect(screen.getAllByText(/max profit at|least loss at/).length).toBeGreaterThan(0);
  // filter: only days with a repeated mistake
  fireEvent.click(screen.getByRole("button", { name: "Repeated mistakes" }));
  const shown = table.querySelectorAll(":scope > tbody > tr:not(.rt-detail)").length;
  expect(shown).toBe(SAMPLE.days.filter((d) => d.habits.some((h) => h.repeat)).length);
  // nothing paid ran by itself; choosing Anthropic and pressing sends that choice
  expect(mockCalls.some(([, o]) => o && o.method === "POST")).toBe(false);
  fireEvent.change(screen.getByRole("combobox", { name: "Company" }), { target: { value: "anthropic" } });
  fireEvent.click(screen.getByRole("button", { name: /Review with this model \(paid\)/ }));
  await settle();
  const post = mockCalls.find(([, o]) => o && o.method === "POST");
  expect(post[0]).toBe("/api/admin/analysis/retro/ai");
  expect(post[1].body).toMatchObject({ provider: "anthropic", model: "claude-opus-5-5" });
});
