// The order book in 3D over time: the front row is always the book as it is now, the rows behind are real earlier
// books (a new row at most four times a second), and the picture is described in words.
import React from "react";
import { render } from "@testing-library/react";
import DepthScene, { ROWS, SAMPLE_MS, depthLabel, drawDepth, pushSnap, snapOf } from "./DepthScene";

const mockOk = { current: false };
jest.mock("./engine", () => ({ ...jest.requireActual("./engine"), canvasOk: () => mockOk.current }));
jest.mock("./LiveCanvas", () => (p) => <canvas data-rev={p.data} aria-label={p.label} className={p.className} />);

// made-up figures
const book = (b, a) => ({ b: b.map((q, i) => [809.1 - i * 0.05, q, 3]), a: a.map((q, i) => [809.2 + i * 0.05, q, 2]) });
const A = book([1200, 800, 500, 300, 100], [950, 400, 300, 200, 100]);
const B = book([1500, 800, 500, 300, 100], [950, 400, 300, 200, 100]);
const C = book([1500, 800, 500, 300, 100], [0, 400, 300, 200, 100]);

const fakeCtx = () => {
  const c = { fills: [], strokes: [], dashes: [] };
  ["beginPath", "moveTo", "lineTo", "closePath", "clearRect", "fillRect"].forEach((k) => (c[k] = jest.fn()));
  c.fill = jest.fn(() => c.fills.push(c.fillStyle));
  c.stroke = jest.fn(() => c.strokes.push(c.strokeStyle));
  c.setLineDash = jest.fn((d) => c.dashes.push(d));
  return c;
};
const COLORS = { up: [76, 175, 80], down: [223, 81, 76], ink3: [107, 107, 107], line2: [221, 221, 221], surface: [255, 255, 255], surface2: [250, 250, 251] };
const view = (extra = {}) => ({ width: 340, height: 168, colors: COLORS, now: 1000, trails: true, level: 0, ...extra });

test("a book is five quantities a side, best first; missing levels are empty", () => {
  expect(snapOf(A, 5)).toEqual({ at: 5, rowAt: 5, b: [1200, 800, 500, 300, 100], a: [950, 400, 300, 200, 100] });
  expect(snapOf({ b: [[809, 70, 1]], a: [] }, 9)).toEqual({ at: 9, rowAt: 9, b: [70, 0, 0, 0, 0], a: [0, 0, 0, 0, 0] });
  expect(snapOf(null, 1).b).toEqual([0, 0, 0, 0, 0]);
});

test("the same book twice changes nothing; a change inside a quarter second replaces the front; later it opens a new row", () => {
  let h = pushSnap([], snapOf(A, 1000));
  expect(h).toHaveLength(1);
  expect(pushSnap(h, snapOf(A, 1100))).toBe(h); // the very same list: nothing to draw
  h = pushSnap(h, snapOf(B, 1000 + SAMPLE_MS - 1));
  expect(h).toHaveLength(1); // still one row…
  expect(h[0].b[0]).toBe(1500); // …and it is the book as it is NOW
  expect(h[0].rowAt).toBe(1000); // the row keeps its own start, so a busy book cannot hold one row for ever
  h = pushSnap(h, snapOf(C, 1000 + SAMPLE_MS));
  expect(h).toHaveLength(2);
  expect(h[0].a[0]).toBe(0);
  expect(h[1].b[0]).toBe(1500); // the book before it, as it last stood
});

test("only the last 24 books are kept", () => {
  let h = [];
  for (let i = 0; i < 40; i += 1) h = pushSnap(h, snapOf(book([100 + i, 1, 1, 1, 1], [1, 1, 1, 1, 1]), i * 1000));
  expect(h).toHaveLength(ROWS);
  expect(h[0].b[0]).toBe(139); // newest in front
  expect(h[ROWS - 1].b[0]).toBe(139 - (ROWS - 1));
});

test("the picture in words: the totals now, the largest level and how much history stands behind", () => {
  expect(depthLabel([])).toMatch(/waiting for the first book/);
  const one = depthLabel([snapOf(A, 5000)]);
  expect(one).toBe("Order book depth over time. Now: 2,900 shares bid and 1,950 offered at the five best prices; the largest level is 1,200 on the bid side.");
  const two = depthLabel([snapOf(C, 9000), snapOf(A, 5000)]);
  expect(two).toMatch(/3,200 shares bid and 1,000 offered/);
  expect(two).toMatch(/1 earlier book from the last 4 seconds stand behind it\.$/);
});

test("drawing: ten bars in front at their true heights; the trail of the last change is drawn only while it fades", () => {
  const hist = [snapOf(B, 2000), snapOf(A, 1000)];
  const ctx = fakeCtx();
  // no trail to draw: one pass, and no further frame is wanted
  expect(drawDepth(ctx, view(), { hist, ghost: null })).toBe(false);
  // 2 floor halves + 2 ridges of the earlier book + 10 bars × (side + front + top)
  expect(ctx.fill).toHaveBeenCalledTimes(2 + 2 + 30);
  expect(ctx.dashes).toHaveLength(0);

  // the best bid changed (1,200 → 1,500): its old height is outlined, fading
  const moving = fakeCtx();
  expect(drawDepth(moving, view({ now: 1100 }), { hist, ghost: { b: A.b.map((r) => r[1]), a: A.a.map((r) => r[1]), at: 1000 } })).toBe(true);
  expect(moving.dashes).toEqual([[3, 3], []]);
  expect(moving.strokes.filter((s) => /107, 107, 107/.test(s))).toHaveLength(1); // one bar changed: one outline

  // the same moment with trails not allowed (motion off, or drawing got slow): the true state only
  const still = fakeCtx();
  expect(drawDepth(still, view({ now: 1100, trails: false }), { hist, ghost: { b: [1, 1, 1, 1, 1], a: [1, 1, 1, 1, 1], at: 1000 } })).toBe(false);
  expect(still.dashes).toHaveLength(0);
  // …and once the trail has faded
  expect(drawDepth(fakeCtx(), view({ now: 9000 }), { hist, ghost: { b: [1, 1, 1, 1, 1], a: [1, 1, 1, 1, 1], at: 1000 } })).toBe(false);
});

test("under load the scene draws its simplest form: flat bars and a short history", () => {
  let hist = [];
  for (let i = 0; i < 20; i += 1) hist = pushSnap(hist, snapOf(book([100 + i, 50, 40, 30, 20], [90, 50, 40, 30, 20]), i * 1000));
  const full = fakeCtx();
  drawDepth(full, view(), { hist, ghost: null });
  const light = fakeCtx();
  drawDepth(light, view({ level: 2 }), { hist, ghost: null });
  expect(full.fill).toHaveBeenCalledTimes(2 + 19 * 2 + 30);
  expect(light.fill).toHaveBeenCalledTimes(2 + 7 * 2 + 10);
  expect(drawDepth(fakeCtx(), view(), { hist: [], ghost: null })).toBe(false); // nothing yet: nothing drawn
});

test("an empty level draws no bar", () => {
  const ctx = fakeCtx();
  drawDepth(ctx, view(), { hist: [snapOf(C, 1000)], ghost: null });
  expect(ctx.fill).toHaveBeenCalledTimes(2 + 9 * 3);
});

test("where there is no canvas the scene renders nothing; where there is, it carries the heading, the key and the words", () => {
  mockOk.current = false;
  const { container: none, unmount } = render(<DepthScene symbol="SBIN" depth={A} />);
  expect(none.innerHTML).toBe("");
  unmount();

  mockOk.current = true;
  const { container, rerender } = render(<DepthScene symbol="SBIN" depth={A} />);
  expect(container.textContent).toContain("Depth over time · 3D");
  expect(container.textContent).toContain("The front row is the book now");
  const canvas = container.querySelector("canvas");
  expect(canvas.getAttribute("aria-label")).toMatch(/2,900 shares bid and 1,950 offered/);
  const rev = canvas.getAttribute("data-rev");
  rerender(<DepthScene symbol="SBIN" depth={A} />);
  expect(container.querySelector("canvas").getAttribute("data-rev")).toBe(rev); // the same book: nothing to redraw
  rerender(<DepthScene symbol="SBIN" depth={B} />);
  expect(container.querySelector("canvas").getAttribute("data-rev")).not.toBe(rev);
  expect(container.querySelector("canvas").getAttribute("aria-label")).toMatch(/3,200 shares bid/);
  // another stock: its own history, starting again
  rerender(<DepthScene symbol="INFY" depth={C} />);
  expect(container.querySelector("canvas").getAttribute("aria-label")).not.toMatch(/earlier book/);
  // no book at all yet
  mockOk.current = true;
  const { container: empty } = render(<DepthScene symbol="TCS" depth={null} />);
  expect(empty.innerHTML).toBe("");
});
