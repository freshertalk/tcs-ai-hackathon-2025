// The Watchlist group as a 3D skyline: tower heights from today's change, exact figures as text under each tower,
// each tower a link to the stock's Desk, and a fold that remembers.
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import Skyline, { ROW_H, STREETS, colsFor, drawSkyline, heightOf, pickTowers, scaleOf, skylineLabel } from "./Skyline";

const mockOk = { current: true };
const mockCanvas = jest.fn();
jest.mock("./engine", () => ({ ...jest.requireActual("./engine"), canvasOk: () => mockOk.current }));
jest.mock("./LiveCanvas", () => (p) => {
  mockCanvas(p);
  return <canvas data-rev={p.data} aria-label={p.label} />;
});

// made-up figures
const ITEMS = [
  { symbol: "SBIN", changePct: 1.2, last: 812.4 },
  { symbol: "INFY", changePct: -2.4, last: 1510 },
  { symbol: "TCS", changePct: 0, last: 3900 },
  { symbol: "ITC", changePct: null, last: null },
];
const hrefOf = (s) => `/vdesk/stock-report?s=${s}`;

const fakeCtx = () => {
  const c = { fills: [], dashes: [] };
  ["beginPath", "moveTo", "lineTo", "closePath", "clearRect", "stroke"].forEach((k) => (c[k] = jest.fn()));
  c.fill = jest.fn(() => c.fills.push(c.fillStyle));
  c.fillRect = jest.fn();
  c.setLineDash = jest.fn((d) => c.dashes.push(d));
  return c;
};
const COLORS = { up: [76, 175, 80], down: [223, 81, 76], ink3: [107, 107, 107], line2: [221, 221, 221], surface: [255, 255, 255], surface2: [250, 250, 251] };
const view = (extra = {}) => ({ width: 336, height: ROW_H, colors: COLORS, now: 1000, trails: true, level: 0, ...extra });

beforeEach(() => {
  mockOk.current = true;
  mockCanvas.mockClear();
  window.localStorage.clear();
  window.matchMedia = (q) => ({ matches: /min-width: 1024px/.test(q) });
});
afterEach(() => {
  delete window.matchMedia;
});

test("streets: as many towers as fit with their symbols, never less than one; long names get wider plots", () => {
  expect(colsFor(336)).toBe(4);
  expect(colsFor(1400)).toBe(16);
  expect(colsFor(40)).toBe(1);
  expect(colsFor(0)).toBe(1);
  expect(colsFor(336, true)).toBe(2);
});

test("heights: the biggest move is the tallest tower, a quiet day is not blown up, down hangs below the ground", () => {
  expect(scaleOf(ITEMS)).toBe(2.4);
  expect(scaleOf([{ changePct: 0.2 }, { changePct: -0.1 }])).toBe(1); // never under 1%
  expect(heightOf(2.4, 2.4)).toBe(32);
  expect(heightOf(-2.4, 2.4)).toBe(-32);
  expect(heightOf(1.2, 2.4)).toBe(16);
  expect(heightOf(0.01, 2.4)).toBe(2); // too small to see: still a slab, on its own side
  expect(heightOf(-0.01, 2.4)).toBe(-2);
  expect(heightOf(0, 2.4)).toBe(0);
  expect(heightOf(null, 2.4)).toBe(0);
});

test("the picture in words names the count, the scale and the two extremes", () => {
  expect(skylineLabel(ITEMS, 2.4)).toBe("This group as towers, tallest move 2.40%: 1 up, 1 down. Most up: SBIN +1.20%. Most down: INFY -2.40%. Every figure is in the list under the towers and in the table.");
  expect(skylineLabel([{ symbol: "X", changePct: null }], 1)).toMatch(/no prices yet/);
});

test("drawing: a standing tower has three faces, a hanging one its lid, side and front; no change is a flat mark", () => {
  const ctx = fakeCtx();
  const m = { items: ITEMS, cols: 4, scale: 2.4, ghost: null };
  expect(drawSkyline(ctx, view(), m)).toBe(false);
  // 1 ground slab + SBIN (side, front, top) + INFY (lid, side, front)
  expect(ctx.fill).toHaveBeenCalledTimes(1 + 3 + 3);
  expect(ctx.fillRect).toHaveBeenCalledTimes(2); // TCS (no change) and ITC (no price)
  expect(ctx.fills.filter((f) => /^rgba\(76, 175, 80, 1\)$/.test(f))).toHaveLength(1); // the up tower's front, in Zerodha's green
  expect(ctx.fills.filter((f) => /^rgba\(223, 81, 76, 1\)$/.test(f))).toHaveLength(1);

  // two streets when only two fit: a ground for each
  const two = fakeCtx();
  drawSkyline(two, view({ width: 168 }), { ...m, cols: 2 });
  expect(two.fill).toHaveBeenCalledTimes(2 + 3 + 3);

  // under load: flat towers
  const light = fakeCtx();
  drawSkyline(light, view({ level: 2 }), m);
  expect(light.fill).toHaveBeenCalledTimes(1 + 1 + 1);
  expect(drawSkyline(fakeCtx(), view(), { items: [], cols: 4, scale: 1, ghost: null })).toBe(false);
});

test("a changed height leaves a fading outline of the old one, only while trails are allowed", () => {
  const m = { items: ITEMS, cols: 4, scale: 2.4, ghost: { h: { SBIN: 4, INFY: -32, TCS: 0 }, at: 900 } };
  const ctx = fakeCtx();
  expect(drawSkyline(ctx, view(), m)).toBe(true);
  expect(ctx.dashes).toEqual([[3, 3], []]); // SBIN moved (4 → 16 px); INFY and TCS did not
  const still = fakeCtx();
  expect(drawSkyline(still, view({ trails: false }), m)).toBe(false);
  expect(still.dashes).toHaveLength(0);
  expect(drawSkyline(fakeCtx(), view({ now: 5000 }), m)).toBe(false); // faded out
});

test("on a wide screen it starts open: each stock is a link to its Desk with its exact figures as text", () => {
  render(<Skyline items={ITEMS} hrefOf={hrefOf} />);
  const region = screen.getByRole("region", { name: "This group in 3D" });
  expect(region.textContent).toContain("1 up · 1 down · tallest tower 2.40%");
  const sbin = screen.getByRole("link", { name: "SBIN: ₹812.40, +1.20% today. Open SBIN on the Desk." });
  expect(sbin.getAttribute("href")).toBe("/vdesk/stock-report?s=SBIN");
  expect(sbin.textContent).toBe("SBIN+1.20%");
  expect(sbin.querySelector(".mo-sky__chg").className).toContain("is-up");
  expect(screen.getByRole("link", { name: /INFY: ₹1,510\.00, -2\.40% today/ }).querySelector(".mo-sky__chg").className).toContain("is-down");
  expect(screen.getByRole("link", { name: /ITC: no price yet/ }).textContent).toBe("ITC—");
  expect(region.querySelector("canvas").getAttribute("aria-label")).toMatch(/Most up: SBIN/);
  expect(region.querySelector(".mo-sky__city").style.getPropertyValue("--mo-row")).toBe(`${ROW_H}px`);
});

test("the towers are redrawn only when something a tower shows has changed", () => {
  const { container, rerender } = render(<Skyline items={ITEMS} hrefOf={hrefOf} />);
  const rev = () => container.querySelector("canvas").getAttribute("data-rev");
  const first = rev();
  rerender(<Skyline items={ITEMS.map((x) => ({ ...x }))} hrefOf={hrefOf} />); // a new list, the same figures
  expect(rev()).toBe(first);
  rerender(<Skyline items={ITEMS.map((x) => (x.symbol === "SBIN" ? { ...x, changePct: 1.5 } : x))} hrefOf={hrefOf} />);
  expect(rev()).not.toBe(first);
  expect(screen.getByRole("link", { name: /SBIN: ₹812\.40, \+1\.50% today/ })).toBeTruthy(); // the text changed in the same render
});

test("the width the canvas reports sets how many towers a street holds", () => {
  const { container } = render(<Skyline items={ITEMS} hrefOf={hrefOf} />);
  const { onSize } = mockCanvas.mock.calls[0][0];
  act(() => onSize(176));
  expect(container.querySelector(".mo-sky__city").style.getPropertyValue("--mo-cols")).toBe("2");
});

test("Hide folds it away and the choice is remembered; a narrow screen starts folded", () => {
  const { unmount } = render(<Skyline items={ITEMS} hrefOf={hrefOf} />);
  const hide = screen.getByRole("button", { name: "Hide" });
  expect(hide.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(hide);
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByRole("button", { name: "Show" }).getAttribute("aria-expanded")).toBe("false");
  expect(window.localStorage.getItem("wb.skyline")).toBe("0");
  unmount();
  render(<Skyline items={ITEMS} hrefOf={hrefOf} />);
  expect(screen.queryByRole("link")).toBeNull(); // remembered
  fireEvent.click(screen.getByRole("button", { name: "Show" }));
  expect(screen.getAllByRole("link")).toHaveLength(4);

  window.localStorage.clear();
  window.matchMedia = () => ({ matches: false }); // a phone
  render(<Skyline items={[{ symbol: "ONGC", changePct: 0.4, last: 250 }]} hrefOf={hrefOf} />);
  expect(screen.queryByRole("link", { name: /ONGC/ })).toBeNull();
});

test("indices are not links (they have no Desk page of their own) but can still be focused for their figures", () => {
  render(<Skyline items={[{ symbol: "NIFTY MIDCAP 100", changePct: 0.52, last: 61240.5 }]} wide />);
  expect(screen.queryByRole("link")).toBeNull();
  const cell = screen.getByLabelText("NIFTY MIDCAP 100: ₹61,240.50, +0.52% today");
  expect(cell.getAttribute("tabindex")).toBe("0");
});

test("no canvas, or an empty group: nothing is rendered", () => {
  expect(render(<Skyline items={[]} hrefOf={hrefOf} />).container.innerHTML).toBe("");
  mockOk.current = false;
  expect(render(<Skyline items={ITEMS} hrefOf={hrefOf} />).container.innerHTML).toBe("");
});

test("a group that does not fit in two streets shows its biggest moves, in the table's order, and says so", () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ symbol: `S${i}`, changePct: i % 2 ? i / 10 : -i / 10, last: 100 + i }));
  many.push({ symbol: "NOPRICE", changePct: null, last: null });
  // pure: all of them when they fit; otherwise the biggest, never reordered, a stock with no price left out first
  expect(pickTowers(many, 40)).toBe(many);
  const eight = pickTowers(many, 8);
  expect(eight.map((x) => x.symbol)).toEqual(["S22", "S23", "S24", "S25", "S26", "S27", "S28", "S29"]);
  expect(pickTowers([{ symbol: "A", changePct: null }, { symbol: "B", changePct: 0.1 }, { symbol: "C", changePct: -3 }], 2).map((x) => x.symbol)).toEqual(["B", "C"]);
  // on the page: the width gives 4 plots a street → 8 towers of 31, and the header counts the WHOLE group
  render(<Skyline items={many} hrefOf={hrefOf} />);
  act(() => mockCanvas.mock.calls[mockCanvas.mock.calls.length - 1][0].onSize(336));
  expect(STREETS).toBe(2);
  expect(screen.getAllByRole("link")).toHaveLength(8);
  const head = screen.getByRole("region", { name: "This group in 3D" }).querySelector(".mo-sky__sum").textContent;
  expect(head).toBe("15 up · 14 down · tallest tower 2.90% · the 8 biggest moves of 31");
});
