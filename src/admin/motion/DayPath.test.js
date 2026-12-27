import { clockOf, drawPath, pathModel } from "./DayPath";

const now = Date.parse("2026-12-28T10:30:00+05:30");
const goal = { path: [[570, 300], [573, -200], [576, 900]], pnl: 650, peak: 950, peakAt: Date.parse("2026-12-28T09:37:00+05:30"), trough: -240, floor: 570, stop: 7500 };

test("the line ends at the P&L of this second, at this minute", () => {
  const m = pathModel(goal, now);
  expect(m.pts).toHaveLength(4);
  expect(m.pts[3]).toEqual([630, 650]);
  expect(m.best).toEqual({ v: 950, m: 577 });
});

test("zero, the best, the worst and the level to keep are on the picture; a stop far away does not flatten the line", () => {
  const m = pathModel(goal, now);
  expect(m.lo).toBeLessThan(-240);
  expect(m.hi).toBeGreaterThan(950);
  expect(m.floor).toBe(570);
  expect(m.stop).toBeNull();
  expect(pathModel({ ...goal, stop: 600 }, now).stop).toBe(-600);
});

test("no trade yet: no picture. After the close the line ends at 3:30 PM", () => {
  expect(pathModel({ path: [], pnl: 0 }, now)).toBeNull();
  expect(pathModel(goal, Date.parse("2026-12-28T18:00:00+05:30")).pts[3][0]).toBe(930);
  expect(clockOf(555)).toBe("9:15 AM");
  expect(clockOf(930)).toBe("3:30 PM");
});

test("a gain is drawn above zero and a loss below it", () => {
  const at = [];
  const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : (...a) => k === "arc" && at.push(a)), set: (t, k, v) => ((t[k] = v), true) });
  const colors = { up: [0, 1, 0], down: [1, 0, 0], line2: [0, 0, 0], warn: [0, 0, 0], surface: [0, 0, 0] };
  const m = pathModel(goal, now);
  expect(drawPath(ctx, { width: 400, height: 96, colors }, m)).toBe(false);
  const zero = 94 - ((0 - m.lo) / (m.hi - m.lo)) * 92;
  expect(at[at.length - 1][1]).toBeLessThan(zero);
  expect(at.every(([x, y]) => x >= 0 && x <= 400 && y >= 0 && y <= 96)).toBe(true);
});
