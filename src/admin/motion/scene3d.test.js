// The 3D arithmetic: where a point lands, which faces of a box can be seen, and the order boxes are painted in.
import { box, camera, mix, paintOrder, parseColor, project, rgba, trace } from "./scene3d";

test("a camera has plain defaults, and a point at the front lands by the units alone", () => {
  expect(camera()).toEqual({ cx: 0, baseY: 0, unitX: 1, unitY: 1, rise: 0, leanX: 0, persp: 0 });
  const cam = camera({ cx: 100, baseY: 200, unitX: 50, unitY: 80 });
  expect(project(cam, 0, 0, 0)).toEqual([100, 200, 1]);
  expect(project(cam, 1, 1, 0)).toEqual([150, 120, 1]); // across to the right, height up the screen
  expect(project(cam, -1, 0.5)).toEqual([50, 160, 1]);
});

test("depth: a point further away rises, leans and (with perspective) shrinks toward the middle", () => {
  const cam = camera({ cx: 100, baseY: 200, unitX: 50, unitY: 80, rise: 60, leanX: 10, persp: 1 });
  const [x, y, s] = project(cam, 1, 1, 1);
  expect(s).toBe(0.5);
  expect(x).toBe(100 + 25 + 10);
  expect(y).toBe(200 - 40 - 60);
  expect(camera({ persp: -3 }).persp).toBe(0); // never a negative shrink
  expect(project(cam, 1, 0, -5)[2]).toBe(1); // nothing is in front of the front
});

test("a box with no depth is its front face only", () => {
  const cam = camera({ unitX: 10, unitY: 10 });
  const f = box(cam, { x: 1, w: 2, h: 3 });
  expect(f.front).toEqual([
    [10, 0],
    [30, 0],
    [30, -30],
    [10, -30],
  ]);
  expect(f.top).toBeNull();
  expect(f.side).toBeNull();
});

test("a standing box shows its top and the one side that faces the eye", () => {
  // a city look: depth leans right, so the RIGHT side is seen
  const lean = camera({ unitX: 1, unitY: 1, rise: 5, leanX: 6 });
  const a = box(lean, { x: 10, w: 20, z: 0, d: 1, h: 30 });
  expect(a.sideOf).toBe("right");
  expect(a.top).toEqual([
    [10, -30],
    [30, -30],
    [36, -35],
    [16, -35],
  ]);
  expect(a.side).toEqual([
    [30, 0],
    [36, -5],
    [36, -35],
    [30, -30],
  ]);
  // perspective toward the middle: a box on the left shows its right side, one on the right its left side
  const persp = camera({ unitX: 100, unitY: 100, rise: 40, persp: 1 });
  expect(box(persp, { x: -0.8, w: 0.2, z: 0, d: 0.5, h: 0.5 }).sideOf).toBe("right");
  expect(box(persp, { x: 0.6, w: 0.2, z: 0, d: 0.5, h: 0.5 }).sideOf).toBe("left");
  // straight on, with nothing leaning: no side can be seen
  expect(box(camera({ rise: 4 }), { x: 0, w: 1, d: 1, h: 1 }).side).toBeNull();
});

test("a box that hangs below the ground has no top (it is seen from above), only its front and side", () => {
  const cam = camera({ unitX: 1, unitY: 1, rise: 5, leanX: 6 });
  const f = box(cam, { x: 0, w: 10, d: 1, h: -20 });
  expect(f.top).toBeNull();
  expect(f.front[2]).toEqual([10, 20]); // below the ground line
  expect(f.sideOf).toBe("right");
});

test("the painter's order: far rows first; in one row the outside boxes before the ones by the eye", () => {
  const items = [
    { id: "near-in", x: -0.2, w: 0.1, z: 0 },
    { id: "far", x: 0, w: 0.1, z: 2 },
    { id: "near-out", x: -0.9, w: 0.1, z: 0 },
    { id: "mid", x: 0.5, w: 0.1, z: 1 },
    { id: "near-right-out", x: 0.85, w: 0.1, z: 0 },
  ];
  expect(paintOrder(items, 0).map((b) => b.id)).toEqual(["far", "mid", "near-right-out", "near-out", "near-in"]);
  expect(items[0].id).toBe("near-in"); // the list given is left as it was
});

test("colours: the forms a browser writes are all read; nonsense is not", () => {
  expect(parseColor("#4caf50")).toEqual([76, 175, 80]);
  expect(parseColor(" #FFF ")).toEqual([255, 255, 255]);
  expect(parseColor("#4caf5080")).toEqual([76, 175, 80]);
  expect(parseColor("rgb(223, 81, 76)")).toEqual([223, 81, 76]);
  expect(parseColor("rgba(0 89 193 / 0.5)")).toEqual([0, 89, 193]);
  expect(parseColor("color(srgb 1 0.5 0)")).toEqual([255, 128, 0]);
  expect(parseColor("var(--up)")).toBeNull();
  expect(parseColor("")).toBeNull();
  expect(parseColor(null)).toBeNull();
});

test("a face's colour is the base moved toward another; the amount is kept inside 0…1", () => {
  expect(mix([100, 100, 100], [0, 0, 0], 0.3)).toEqual([70, 70, 70]);
  expect(mix([100, 100, 100], [200, 200, 200], 2)).toEqual([200, 200, 200]);
  expect(mix([100, 100, 100], [200, 200, 200], -1)).toEqual([100, 100, 100]);
  expect(rgba([1, 2, 3])).toBe("rgba(1, 2, 3, 1)");
  expect(rgba([1, 2, 3], 0.3333333)).toBe("rgba(1, 2, 3, 0.333)");
  expect(rgba([1, 2, 3], 7)).toBe("rgba(1, 2, 3, 1)");
});

test("tracing a face draws its outline once and closes it", () => {
  const ctx = { beginPath: jest.fn(), moveTo: jest.fn(), lineTo: jest.fn(), closePath: jest.fn() };
  trace(ctx, [
    [0, 0],
    [4, 0],
    [4, 3],
  ]);
  expect(ctx.beginPath).toHaveBeenCalledTimes(1);
  expect(ctx.moveTo).toHaveBeenCalledWith(0, 0);
  expect(ctx.lineTo.mock.calls).toEqual([
    [4, 0],
    [4, 3],
  ]);
  expect(ctx.closePath).toHaveBeenCalledTimes(1);
});
