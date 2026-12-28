// A table of figures as towers: heights by size, colours by side, the nearest tower under the finger, names and exact figures
// in text, the arrow keys, and the frame that keeps its place and its fold.
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import City, { TURN, crop, drawCity, order, plan, topOf, towerAt } from "./City";
import City3D from "./City3D";
import { weekTable, monthBlocks } from "../stock/trade/PnlGrid";

const mockOk = { current: true };
const mockCanvas = jest.fn();
jest.mock("./engine", () => ({ ...jest.requireActual("./engine"), canvasOk: () => mockOk.current }));
jest.mock("./LiveCanvas", () => (p) => {
  mockCanvas(p);
  return <canvas aria-label={p.label} />;
});

const rows = [{ key: "a", label: "Near" }, { key: "b", label: "Far" }];
const cols = [{ key: 1, label: "Jan" }, { key: 2, label: "Feb" }, { key: 3, label: "Mar" }];
const cells = [
  { r: 0, c: 0, v: 10, name: "Near, Jan", words: "+₹10" },
  { r: 0, c: 2, v: -5, name: "Near, Mar", words: "−₹5" },
  { r: 1, c: 0, v: 40, name: "Far, Jan", words: "+₹40", key: "x" },
  { r: 1, c: 1, v: null, name: "nothing", words: "" },
];
const COLORS = { up: [76, 175, 80], down: [223, 81, 76], ink: [0, 0, 0], ink2: [80, 80, 80], ink3: [107, 107, 107], line: [238, 238, 238], line2: [221, 221, 221], surface: [255, 255, 255], surface2: [250, 250, 251], blue: [1, 2, 3], accent: [0, 89, 193] };
const fakeCtx = () => {
  const c = { fills: [], texts: [], measureText: (t) => ({ width: t.length * 6 }) };
  ["beginPath", "moveTo", "lineTo", "closePath", "stroke"].forEach((k) => (c[k] = jest.fn()));
  c.fill = () => c.fills.push(c.fillStyle);
  c.fillText = (t, x, y) => c.texts.push([t, x, y]);
  return c;
};
const drawn = (extra = {}, view = {}) => {
  const ctx = fakeCtx();
  const m = { rows, cols, cells: cells.filter((x) => x.v !== null).map((x, i) => ({ ...x, i })), top: 40, deg: -28, on: -1, ...extra };
  drawCity(ctx, { width: 400, height: 240, colors: COLORS, level: 0, ...view }, m);
  return { ctx, m };
};

beforeEach(() => {
  mockOk.current = true;
  mockCanvas.mockClear();
  window.localStorage.clear();
  window.matchMedia = () => ({ matches: true });
});
afterEach(() => delete window.matchMedia);

test("everything stands on the canvas, at any turn and size", () => {
  for (const W of [300, 700, 1300])
    for (const [c, r] of [[53, 5], [12, 20], [3, 2], [1, 1]])
      for (const deg of [-TURN, -28, 0, 40, TURN]) {
        const p = plan(W, 240, { cols: c, rows: r, deg, padL: 40 });
        for (const x of [0, c]) for (const z of [0, r * p.dz]) for (const h of [0, p.tall]) {
          const [X, Y] = p.at(x, z, h);
          expect(X).toBeGreaterThanOrEqual(39);
          expect(X).toBeLessThanOrEqual(W + 0.01);
          expect(Y).toBeGreaterThanOrEqual(0);
          expect(Y).toBeLessThanOrEqual(240 - 18);
        }
      }
});

test("height is the size of the figure, one huge figure does not flatten the rest, and the nearer is painted later", () => {
  expect(topOf(cells)).toBe(40);
  expect(topOf([...Array.from({ length: 40 }, () => ({ v: -100 })), { v: 90000 }])).toBe(100);
  expect(topOf([{ v: 0 }])).toBe(0);
  const list = [{ r: 0, c: 0 }, { r: 1, c: 0 }, { r: 0, c: 1 }, { r: 1, c: 1 }];
  expect(order(list, 0.5).map((x) => `${x.r}${x.c}`)).toEqual(["10", "11", "00", "01"]);
  expect(order(list, -0.5).map((x) => `${x.r}${x.c}`)).toEqual(["11", "10", "01", "00"]);
});

test("empty months at either end are left out, and the first column keeps its month's name", () => {
  const many = ["JAN", "", "FEB", "", "MAR", ""].map((label, key) => ({ key, label }));
  const t = crop(many, [{ r: 0, c: 3, v: 1 }, { r: 0, c: 4, v: 1 }]);
  expect(t.cols.map((k) => k.label)).toEqual(["FEB", "MAR"]);
  expect(t.cells.map((x) => x.c)).toEqual([0, 1]);
  expect(crop(many, []).cols).toBe(many);
});

test("the picture: names of rows and columns, a tower found under the finger (the nearer one first), no sides when drawing is slow", () => {
  const { ctx, m } = drawn();
  expect(ctx.texts.map((t) => t[0])).toEqual(expect.arrayContaining(["Near", "Far", "Jan", "Feb", "Mar"]));
  expect(m.hits).toHaveLength(3);
  for (const h of m.hits) {
    const lid = h.faces[0];
    const mid = [0, 1].map((k) => lid.reduce((a, q) => a + q[k], 0) / 4);
    expect(towerAt(m.hits, ...mid)).toBe(h.i);
  }
  expect(towerAt(m.hits, -5, -5)).toBe(-1);
  expect(drawn({}, { level: 2 }).ctx.fills.length).toBeLessThan(ctx.fills.length);
});

test("walking with the arrow keys reads each tower's name and exact figure, and opens it", () => {
  const onOpen = jest.fn();
  render(<City rows={rows} cols={cols} cells={cells} label="Made-up towers." hint="Height is size." onOpen={onOpen} openLabel="Its trades" />);
  expect(screen.getByText("Height is size.")).toBeTruthy();
  const box = screen.getByRole("group", { name: /Made-up towers/ });
  fireEvent.keyDown(box, { key: "ArrowRight" });
  expect(screen.getByText("Far, Jan")).toBeTruthy();
  expect(screen.getByText("+₹40").className).toBe("is-up");
  fireEvent.keyDown(box, { key: "ArrowDown" });
  expect(screen.getByText("Near, Jan")).toBeTruthy();
  fireEvent.keyDown(box, { key: "ArrowRight" });
  expect(screen.getByText("−₹5").className).toBe("is-down");
  fireEvent.click(screen.getByRole("button", { name: "Its trades" }));
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ name: "Near, Mar" }));
});

test("turning: the buttons and a sideways drag, never past the limit", () => {
  render(<City rows={rows} cols={cols} cells={cells} label="Made-up towers." />);
  const left = screen.getByRole("button", { name: "Turn it to the left" });
  const drawsBefore = mockCanvas.mock.calls.length;
  fireEvent.click(left);
  expect(mockCanvas.mock.calls.length).toBeGreaterThan(drawsBefore);
  for (let i = 0; i < 20; i += 1) fireEvent.click(left);
  expect(left.disabled).toBe(true);
  expect(mockCanvas.mock.calls.pop()[0].data.deg).toBe(TURN);
});

test("the frame: folded on a phone, remembers being opened, and is not there without figures or a canvas", async () => {
  window.matchMedia = () => ({ matches: false });
  const props = { id: "t", title: "Towers in 3D", rows, cols, cells, label: "Made-up towers." };
  const { unmount } = render(<City3D {...props} />);
  expect(screen.queryByRole("img")).toBeNull();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
  });
  expect(await screen.findByRole("group", { name: /Made-up towers/ })).toBeTruthy();
  expect(window.localStorage.getItem("mo.3d.t")).toBe("1");
  unmount();
  const none = render(<City3D {...props} cells={[{ r: 0, c: 0, v: 0 }]} />);
  expect(none.container.innerHTML).toBe("");
  mockOk.current = false;
  expect(render(<City3D {...props} />).container.innerHTML).toBe("");
});

test("the Journal's days as weeks: Monday nearest, months named once, a weekend row only when it traded", () => {
  const blocks = monthBlocks("2026-11-25", "2026-12-08"); // a Wednesday to a Tuesday
  const by = { "2026-11-25": { v: 5 }, "2026-12-07": { v: -3 } };
  const t = weekTable(blocks, (k) => by[k] || null);
  expect(t.rows.map((r) => r.label)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri"]);
  expect(t.cols.map((c) => c.label)).toEqual(["NOV", "", "DEC"]);
  expect(t.cells).toEqual([{ r: 2, c: 0, key: "2026-11-25", v: 5 }, { r: 0, c: 2, key: "2026-12-07", v: -3 }]);
  expect(weekTable(blocks, (k) => (k === "2026-12-05" ? { v: 1 } : null)).rows).toHaveLength(6);
  expect(weekTable([], () => null).cells).toEqual([]);
});
