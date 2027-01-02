// "Health and accuracy": what has dropped is said first, the parts of a record are a press away, and an unmeasured desk says so.
import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import Accuracy, { smooth } from "./Accuracy";
import { api } from "../../api";

jest.mock("../../api", () => ({ ...jest.requireActual("../../api"), api: jest.fn() }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const sum = (avgR, n = 400) => ({ n, sessions: 60, hitPct: 41.2, targetPct: 15.5, avgR, mfeR: 0.7, maeR: 0.66, t: -3 });
const days = Array.from({ length: 12 }, (_, i) => ({ date: `2026-12-${10 + i}`, n: 20, hitPct: 40, avgR: -0.1 + i * 0.01 }));
const ACC = {
  version: 1,
  names: { time: "Time of day", market: "The market at the call", liquidity: "How much it trades", sector: "Sector" },
  engines: [{ id: "setups", name: "Set-ups, all together", all: sum(-0.12), lately: sum(0.05), drift: { known: true, t: -2.4, down: true }, splits: { time: [{ id: "After 2:00", ...sum(-0.3) }], market: [{ id: "With the trade", ...sum(0.1) }] }, days }],
  forecasts: [{ id: "open", name: "Opening forecast", all: { n: 162, sessions: 21, missPct: 0.54, stillPct: 0.48, bandPct: 71, rightPct: 64 }, lately: { missPct: 0.5 }, drift: { known: false, t: null, down: false }, days: [] }],
  falling: ["Set-ups, all together"],
};
const answers = (accuracy, review) => (url) =>
  Promise.resolve(
    url.includes("part=accuracy")
      ? { at: "2027-01-01T12:00:00Z", accuracy, review, models: [{ id: "horizon", name: "15-minute forecaster", version: "abc1234", since: "2027-01-01T12:00:00Z", to: "2027-01-01", before: 2 }] }
      : url.includes("automation")
      ? { lastSession: "2027-01-01", duties: [{ name: "Backup", state: "failed", lastError: "no space" }, { name: "Bench", state: "ok" }] }
      : { counts: { ok: 35 }, checks: [{ name: "Server", status: "ok", detail: "" }] }
  );

async function draw(accuracy, review) {
  api.mockImplementation(answers(accuracy, review));
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  await act(async () => root.render(<Accuracy />));
  return { box, end: () => act(() => root.unmount()) };
}

test("what is falling comes first, then the record and its parts, the forecasts beside no change, and what did not finish", async () => {
  const { box, end } = await draw(ACC);
  expect(box.textContent).toMatch(/^Falling: Set-ups, all together\./);
  expect(box.textContent).toMatch(/After 2:00400/);
  expect(box.textContent).toMatch(/−0\.12R/);
  expect(box.textContent).toMatch(/Opening forecast0\.540%0\.480%64\.0%71\.0%/);
  expect(box.textContent).toMatch(/Not finished: Backup \(no space\)/);
  expect(box.textContent).toMatch(/All 35 health checks pass/);
  expect(box.textContent).toMatch(/15-minute forecasterabc12341 Jan2/);
  const by = box.querySelector('select[aria-label="Split by"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(by, "market");
    by.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(box.textContent).toMatch(/With the trade400/);
  expect(box.textContent).not.toMatch(/After 2:00/);
  end();
});

test("before the first measure the page says so, with the learning and the server still shown", async () => {
  const { box, end } = await draw(null);
  expect(box.textContent).toMatch(/Not measured yet/);
  expect(box.textContent).toMatch(/Learning and the server/);
  end();
});

test("the line is the mean of five sessions, from the fifth on", () => {
  expect(smooth([1, 2, 3, 4, 5, 6])).toEqual([null, null, null, null, 3, 4]);
});

test("the evening review: what needs work first, what changed, and what is nearly old enough to judge", async () => {
  const f = (id, state, more = {}) => ({ id, name: id, state, value: null, unit: "", text: "", since: "2026-12-30", went5: null, ...more });
  const review = {
    at: "2027-01-04T16:30:00Z",
    list: [f("Bench", "broken"), f("Stocks of the Day", "falling", { value: -0.25, unit: "R", went5: { by: 0.02, better: true } }), f("ORB", "losing", { of: "setups" }), f("Shorts", "waiting", { need: { have: 18, want: 20, what: "sessions" } }), f("Results", "waiting", { need: { have: 0, want: 30, what: "results sessions" } })],
    changes: [{ date: "2027-01-04", id: "x", name: "Opening forecast", from: "waiting", to: "losing" }, { date: "2027-01-04", id: "y", name: "Backup", from: "broken", to: "gone" }, { date: "2027-01-04", id: "z", name: "Disk", from: "", to: "broken" }],
  };
  const { box, end } = await draw(ACC, review);
  const text = box.querySelector('[aria-labelledby="rec-review"]').textContent;
  for (const w of ["What needs work2 of 4", "BenchNot working—30 Dec", "Stocks of the DayFalling−0.25R30 DecBetter", "Opening forecast went from “too early” to “losing”", "Backup went from “not working” to “fixed”", "Disk is new: not working", "Too early to judge: 2. Nearest: Shorts (18 of 20 sessions); Results (0 of 30 results sessions)"]) expect(text).toContain(w);
  expect(text).not.toContain("ORB");
  end();
});
