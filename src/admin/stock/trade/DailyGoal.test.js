import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { DailyGoalCard, GoalBanner, GoalPill } from "./DailyGoal";
import SnackHost from "../../ux/SnackHost";

jest.mock("../../api", () => ({ api: jest.fn(() => Promise.resolve({ config: {} })) }));

const base = { available: true, enabled: true, day: "2026-11-16", base: 100000, target: 3000, stop: 1500, pnl: 1100, peak: 2600, trough: 0, floor: 1300, protectFrom: 1000, protecting: true, gaveBackPct: 58, progressPct: 37, open: 2, positions: [], events: [], config: { targetPct: 3, stopPct: 1.5, protectFromPct: 1, keepPct: 50, posGivebackPct: 50, posMinGain: 500, repeatMin: 10, notify: true, applyToGuard: false, enabled: true } };
const giveback = { ...base, state: "giveback", level: "warning", title: "You have given back 58% of today's best", text: "Today's best was +₹2,600; now +₹1,100. Keep at least ₹1,300 (50% of the best).", action: "Book profits or tighten every stop now. Waiting for more is the habit that costs you." };

beforeEach(() => window.localStorage.clear());

test("the top bar's pill shows today against the target, and warns while profits are given back", () => {
  render(<GoalPill goal={giveback} onClick={() => {}} />);
  const pill = screen.getByRole("button");
  expect(pill.className).toMatch(/dg-pill--warning/);
  expect(pill.textContent).toMatch(/\+₹1,100/);
  expect(pill.textContent).toMatch(/₹3,000/);
});

test("the card shows the numbers and the settings, with its switches left to Controls on /vdesk", () => {
  render(<DailyGoalCard goal={giveback} />);
  expect(screen.getByText("GIVING BACK")).toBeTruthy();
  expect(screen.getByText("Keep at least")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Settings"));
  expect(screen.queryByLabelText(/Lock new trades/)).toBeNull();
  expect(screen.queryByLabelText(/Daily goal on/)).toBeNull();
  expect(screen.getByRole("link", { name: /Controls/ }).getAttribute("href")).toBe("/vdesk#controls");
  expect(screen.getByLabelText(/Remind me on my phone/)).toBeTruthy(); // the reminders are not a switch of trading: they stay
  expect(screen.getByText("Save the daily goal")).toBeTruthy();
});

test("the alert is a soft popup above the Positions bar: title, words, Open positions; it closes by itself after 30 seconds and stays quiet until the repeat time", () => {
  jest.useFakeTimers();
  try {
    const open = jest.fn();
    const { rerender } = render(
      <>
        <SnackHost />
        <GoalBanner goal={giveback} onOpen={open} />
      </>
    );
    const pop = document.querySelector(".ux-snack");
    expect(pop).toBeTruthy();
    expect(pop.className).toMatch(/ux-snack--warn/);
    expect(pop.querySelector(".ux-snack__title").textContent).toBe("You have given back 58% of today's best");
    expect(pop.textContent).toMatch(/Keep at least ₹1,300/);
    // 30 seconds, then it goes by itself
    act(() => jest.advanceTimersByTime(29000));
    expect(document.querySelector(".ux-snack")).toBeTruthy();
    act(() => jest.advanceTimersByTime(1500));
    expect(document.querySelector(".ux-snack")).toBeNull();
    // the same alert on the next reading: quiet (it repeats after the repeat time, if it still holds)
    rerender(
      <>
        <SnackHost />
        <GoalBanner goal={{ ...giveback, pnl: 1050 }} onOpen={open} />
      </>
    );
    expect(document.querySelector(".ux-snack")).toBeNull();
    // after the repeat time it comes back, and Open positions works
    act(() => jest.advanceTimersByTime(10 * 60000 + 31000));
    expect(document.querySelector(".ux-snack")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open positions" }));
    expect(open).toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});
