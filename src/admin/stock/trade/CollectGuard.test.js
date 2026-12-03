import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import CollectGuard from "./CollectGuard";
import GreenDays from "./GreenDays";
import { dueAgain, reasonOf } from "./collectRules";

const mockApi = jest.fn();
jest.mock("../../api", () => ({ api: (...a) => mockApi(...a), peek: () => null }));
jest.mock("./liveBook", () => ({ useLiveGoal: (g) => g }));

// made-up figures
const GOAL = { available: true, enabled: true, day: "2026-12-01", pnl: 4200, peak: 5100, peakAt: Date.parse("2026-12-01T10:12:00+05:30"), open: 2, collectFrom: 3000, target: 9000, floor: 2550, protecting: true, config: { repeatMin: 10, note: "One good trade is enough." } };
const HISTORY = {
  min: 500,
  summary: { green: 20, red: 9, half: 4, kept: 7, atPeaks: 140000, ended: -12000, gaveBack: 152000, redDays: { atPeaks: 61000, ended: -48000 }, afterBest: { days: 10, trades: 31, net: -73000 }, usualPeakClock: "10:20", keptStreak: 1, from: "2026-09-01", to: "2026-11-27" },
  whatIf: [{ level: 3000, reached: 18, total: 22000, actual: -30000, difference: 52000 }],
  days: [{ date: "2026-11-27", peak: 6000, peakClock: "10:05", final: -2100, gaveBack: 8100, kind: "red", afterTrades: 3, afterNet: -8100, source: "trades" }],
  choices: [],
  carriedOn: { times: 5, endedLower: 4, net: -9000 },
};
const settle = async () => {
  for (let i = 0; i < 6; i += 1) await act(async () => Promise.resolve());
};

beforeEach(() => {
  window.localStorage.clear();
  mockApi.mockReset();
  mockApi.mockImplementation((url) => Promise.resolve(url.endsWith("/greendays") ? HISTORY : { ok: true }));
});

test("why you are asked, and when a question put aside comes back", () => {
  expect(reasonOf(GOAL)).toBe("collect");
  expect(reasonOf({ ...GOAL, pnl: 1000 })).toBe("giveback");
  expect(reasonOf({ ...GOAL, pnl: -10 })).toBe("red");
  expect(reasonOf({ ...GOAL, pnl: 9500 })).toBe("target");
  expect(reasonOf({ ...GOAL, pledge: 4500 })).toBe("pledge");
  expect([reasonOf({ ...GOAL, done: true }), reasonOf({ ...GOAL, pnl: 100, protecting: false })]).toEqual([null, null]);
  const put = { day: "2026-12-01", reason: "collect", pnl: 4000, until: 1000 };
  expect([dueAgain(put, { ...GOAL, pnl: 4100 }, "collect", 500), dueAgain(put, GOAL, "collect", 1000), dueAgain(put, { ...GOAL, pnl: 5600 }, "collect", 500), dueAgain(put, { ...GOAL, pnl: 2900 }, "collect", 500)]).toEqual([false, true, true, true]);
});

const alertButton = () => screen.getByRole("button", { name: /the reminder\.$/ });
const openCard = async () => {
  fireEvent.click(alertButton());
  await settle();
};

test("nothing opens by itself: a pulsing button; the card comes only on a press, and is not a dialog", async () => {
  const { container } = render(<CollectGuard goal={GOAL} onPositions={() => {}} onHistory={() => {}} />);
  await settle();
  expect(screen.queryByRole("complementary")).toBeNull();
  expect(alertButton().textContent).toBe("Book profit");
  expect(alertButton().className).toContain("is-due");
  await openCard();
  const card = screen.getByRole("complementary");
  expect(container.querySelector(".cg-overlay")).toBeNull();
  expect(screen.queryByRole("alertdialog")).toBeNull();
  const text = card.textContent;
  for (const part of ["You are in profit", "+₹4,200", "Best +₹5,100 at 10:12", "₹900 gone", "82% of the best left", "keep ₹2,550", "target ₹9,000", "One good trade is enough.", "Before the next trade, ask yourself", "usually came by 10:20", "13 of 20 green days kept under half", "carried on 5 times", "27 Nov"]) expect(text).toContain(part);
  expect(screen.queryByRole("button", { name: /^(Buy|Sell|Exit all)/ })).toBeNull();
  expect(alertButton().className).not.toContain("is-due"); // looked at: it rests
});

test("a press elsewhere or Esc closes it; the button stays, and pulses again when the situation changes", async () => {
  const view = render(<CollectGuard goal={GOAL} />);
  await settle();
  await openCard();
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("complementary")).toBeNull();
  await openCard();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("complementary")).toBeNull();
  view.rerender(<CollectGuard goal={{ ...GOAL, pnl: -200 }} />);
  expect(alertButton().textContent).toBe("SOS: stop");
  expect(alertButton().className).toContain("is-due");
  expect(screen.queryByRole("complementary")).toBeNull();
});

test("the button is drawn in the top bar's slot", async () => {
  const slot = document.createElement("span");
  slot.id = "cg-slot";
  document.body.appendChild(slot);
  render(<CollectGuard goal={GOAL} />);
  await settle();
  expect(slot.querySelector(".cg-alert")).toBeTruthy();
  slot.remove();
});

test("carrying on waits ten seconds and records the promised floor", async () => {
  jest.useFakeTimers();
  render(<CollectGuard goal={GOAL} />);
  await settle();
  await openCard();
  fireEvent.click(screen.getByRole("button", { name: "Carry on…" }));
  const accept = () => screen.getByRole("button", { name: /Think for|I accept/ });
  expect(accept().disabled).toBe(true);
  for (let i = 0; i < 10; i += 1) await act(async () => jest.advanceTimersByTime(1000));
  await act(async () => fireEvent.click(accept()));
  expect(mockApi).toHaveBeenCalledWith("/api/admin/trading/collect", { method: "POST", body: { choice: "continue", pledge: 2900 } });
  expect(screen.queryByRole("complementary")).toBeNull();
  jest.useRealTimers();
});

test("'done for today' records it and says what the lock cannot do; 'show my positions' only opens them", async () => {
  const onPositions = jest.fn();
  const view = render(<CollectGuard goal={GOAL} onPositions={onPositions} />);
  await settle();
  await openCard();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "I’m done for today" })));
  view.rerender(<CollectGuard goal={{ ...GOAL, done: true }} onPositions={onPositions} />);
  expect(screen.getByRole("complementary").textContent).toContain("cannot stop orders placed in Zerodha’s own app");
  fireEvent.click(screen.getByRole("button", { name: "Show my positions to exit" }));
  expect(onPositions).toHaveBeenCalled();
  expect(mockApi.mock.calls.filter((c) => /orders|exit/.test(c[0]))).toEqual([]);
});

test("Green days shows the whole record with the what-if and its caveat", async () => {
  render(<GreenDays />);
  await settle();
  const text = document.querySelector(".gd").textContent;
  for (const part of ["green on 20 days", "13 of them", "+₹1,40,000", "10:20", "Stop at +₹3,000", "hindsight", "Best +₹6,000 at 10:05", "−₹2,100", "closed trades"]) expect(text).toContain(part);
});
