// The two rails: the marker stands at the true price at once (no easing), the only motion is a streak from where it
// was, and every figure is also there as text.
import React from "react";
import { render } from "@testing-library/react";
import { LevelRail, PlanTracker, fracOf, planNow, railOf } from "./Rail";

const mockTick = { current: null };
jest.mock("../stock/analyzer/liveTicks", () => ({ useTick: () => mockTick.current }));

// made-up figures
const S1 = { price: 806, labels: ["S1"] };
const R1 = { price: 816, labels: ["R1", "Day high"] };
const PLAN = { side: "long", entry: 812.4, stop: 808.1, target: 818.85 };
const SHORT = { side: "short", entry: 500, stop: 505, target: 490 };

const nowAt = (c) => c.querySelector(".mo-rail__now").parentElement.style.transform;

test("a place between two prices, kept inside the rail", () => {
  expect(fracOf(811, 806, 816)).toBe(0.5);
  expect(fracOf(900, 806, 816)).toBe(1);
  expect(fracOf(700, 806, 816)).toBe(0);
  expect(fracOf(811, 816, 816)).toBeNull();
  expect(fracOf(null, 806, 816)).toBeNull();
});

test("the rail runs from the nearest level below to the nearest above; today's range and VWAP sit inside it", () => {
  const r = railOf({ price: 811, below: S1, above: R1, low: 808, high: 813.5, vwap: 809.5 });
  expect(r.lo).toEqual({ price: 806, name: "S1" });
  expect(r.hi).toEqual({ price: 816, name: "R1 · Day high" });
  expect(r.f).toBe(0.5);
  expect(r.pct).toBe(50);
  expect(r.band.from).toBeCloseTo(0.2);
  expect(r.band.width).toBeCloseTo(0.55);
  expect(r.vwap).toBeCloseTo(0.35);
});

test("a day's range wider than the gap is shown only as far as the gap goes; VWAP outside it is left off", () => {
  const r = railOf({ price: 811, below: S1, above: R1, low: 790, high: 830, vwap: 800 });
  expect(r.band).toEqual({ from: 0, width: 1 });
  expect(r.vwap).toBeNull();
});

test("no level on one side: the day's low or high stands in; nothing to stand in means no rail", () => {
  const r = railOf({ price: 811, below: null, above: null, low: 805, high: 815 });
  expect(r.lo.name).toBe("Day low");
  expect(r.hi.name).toBe("Day high");
  expect(railOf({ price: 811, below: S1, above: null, low: 805, high: 811 })).toBeNull(); // the price IS the day's high
  expect(railOf({ price: null, below: S1, above: R1 })).toBeNull();
  const { container } = render(<LevelRail price={811} below={S1} above={null} low={null} high={null} />);
  expect(container.innerHTML).toBe("");
});

test("Key levels rail: the marker is at the price, the picture is described in words and the ends are plain text", () => {
  const { container } = render(<LevelRail price={811} below={S1} above={R1} low={808} high={813.5} vwap={809.5} />);
  expect(nowAt(container)).toBe("translateX(50%)");
  const track = container.querySelector('[role="img"]');
  expect(track.getAttribute("aria-label")).toBe("The price ₹811.00 is 50% of the way from S1 (₹806.00) up to R1 · Day high (₹816.00). Today's range ₹808.00 to ₹813.50. VWAP ₹809.50.");
  const text = container.textContent;
  expect(text).toContain("S1 ₹806.00");
  expect(text).toContain("50% of the way up");
  expect(text).toContain("R1 · Day high ₹816.00");
  expect(text).toContain("VWAP ₹809.50");
  expect(container.querySelector(".mo-rail__day").style.transform).toBe("translateX(20%) scaleX(0.55)");
  expect(container.querySelector(".mo-rail__trail")).toBeNull(); // nothing has moved yet
});

test("a tick: the marker is at the new price in the same render, with a streak from where it was", () => {
  const { container, rerender } = render(<LevelRail price={811} below={S1} above={R1} />);
  rerender(<LevelRail price={813} below={S1} above={R1} />);
  expect(nowAt(container)).toBe("translateX(70%)"); // no easing: the true place at once
  const up = container.querySelector(".mo-rail__trail");
  expect(up.className).toContain("is-up");
  expect(up.style.transform).toBe("translateX(50%) scaleX(0.2)");
  // the same price again (another part of the page re-rendered): the streak is left to finish
  rerender(<LevelRail price={813} below={S1} above={R1} />);
  expect(container.querySelector(".mo-rail__trail")).toBe(up);
  rerender(<LevelRail price={809} below={S1} above={R1} />);
  expect(nowAt(container)).toBe("translateX(30%)");
  const down = container.querySelector(".mo-rail__trail");
  expect(down).not.toBe(up);
  expect(down.className).toContain("is-down");
  expect(down.style.transform).toBe("translateX(30%) scaleX(0.4)");
});

test("a plan in R: measured from the entry, toward the target or toward the stop, long and short", () => {
  expect(planNow(PLAN, 812.4).word).toBe("at the entry");
  expect(planNow(PLAN, 814.55)).toMatchObject({ r: 0.5, word: "0.50 R toward the target" });
  expect(planNow(PLAN, 810.25)).toMatchObject({ r: -0.5, word: "0.50 R toward the stop" });
  expect(planNow(PLAN, 808.1).word).toBe("at or past the stop");
  expect(planNow(PLAN, 800).word).toBe("at or past the stop");
  expect(planNow(PLAN, 818.85).word).toBe("at or past the target");
  // a short: down is toward the target
  expect(planNow(SHORT, 495)).toMatchObject({ r: 1, word: "1.00 R toward the target" });
  expect(planNow(SHORT, 502.5)).toMatchObject({ r: -0.5, word: "0.50 R toward the stop" });
  expect(planNow(SHORT, 489).word).toBe("at or past the target");
  // the track: stop, entry and target in price order with room at both ends
  const m = planNow(PLAN, null).marks;
  expect(m.stop).toBeLessThan(m.entry);
  expect(m.entry).toBeLessThan(m.target);
  expect(m.stop).toBeGreaterThan(0);
  expect(m.target).toBeLessThan(1);
  expect(planNow(SHORT, null).marks.target).toBeLessThan(planNow(SHORT, null).marks.stop);
  expect(planNow(null, 5)).toBeNull();
  expect(planNow({ entry: 5, stop: 5, target: 9 }, 5)).toBeNull();
});

test("the plan tracker follows the live tick by itself, and falls back to the plan's last price", () => {
  mockTick.current = null;
  const { container, rerender } = render(<PlanTracker symbol="SBIN" plan={PLAN} last={812.4} />);
  expect(container.textContent).toContain("Stop ₹808.10");
  expect(container.textContent).toContain("Entry ₹812.40");
  expect(container.textContent).toContain("Target ₹818.85");
  expect(container.textContent).toContain("Price now ₹812.40: at the entry.");
  const before = nowAt(container);
  mockTick.current = { last: 814.55 };
  rerender(<PlanTracker symbol="SBIN" plan={PLAN} last={812.4} />);
  expect(container.textContent).toContain("Price now ₹814.55: 0.50 R toward the target.");
  expect(nowAt(container)).not.toBe(before);
  expect(container.querySelector(".mo-rail__trail").className).toContain("is-up");
  expect(container.querySelector('[role="img"]').getAttribute("aria-label")).toBe("Plan track: stop ₹808.10, entry ₹812.40, target ₹818.85. The price now, ₹814.55, is 0.50 R toward the target.");
});

test("a short plan reads target – entry – stop from left to right; no price yet shows the track without a marker", () => {
  mockTick.current = null;
  const { container } = render(<PlanTracker symbol="X" plan={SHORT} />);
  expect(container.querySelector(".mo-rail__ends").textContent).toBe("Target ₹490.00Entry ₹500.00Stop ₹505.00");
  expect(container.querySelector(".mo-rail__now")).toBeNull();
  expect(container.textContent).not.toContain("Price now");
  expect(render(<PlanTracker symbol="X" plan={null} />).container.innerHTML).toBe("");
});
