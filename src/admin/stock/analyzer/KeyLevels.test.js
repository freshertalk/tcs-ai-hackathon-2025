// Key levels in one view: the readings, and every level above and below the price, nearest first.
import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import KeyLevels, { ladderOf, levelsOf, rsiWord } from "./KeyLevels";

const a = {
  indicators: { rsi14: 61.4 },
  levels: {
    pivots: { p: 806, r1: 815.2, r2: 822, r3: 831, s1: 799, s2: 790, s3: 783, cprTop: 807.5, cprBottom: 804.5, basedOn: "2026-12-24" },
    supports: [{ price: 795, touches: 3 }],
    resistances: [{ price: 818.5, touches: 2 }],
    week52: { high: 880, low: 640 },
    movingAverages: { ema20: 801, ema50: 788, ema200: 742 },
    atr: { value: 14.2 },
  },
};
const ladder = [
  ["Upper circuit", 893.6, "circuit"], ["52-week high", 880, "resistance"], ["R3", 831, "pivot"], ["R2", 822, "pivot"], ["Resistance (2×)", 818.5, "resistance"], ["Day high", 816, "ref"],
  ["Opening range high", 816, "ref"], ["R1", 815.2, "pivot"], ["Last price", 812.4, "price"], ["VWAP", 810.1, "ref"], ["CPR top", 807.5, "pivot"], ["Pivot", 806, "pivot"], ["CPR bottom", 804.5, "pivot"],
  ["Day low", 803, "ref"], ["20 EMA", 801, "ma"], ["Previous close", 800, "ref"], ["S1", 799, "pivot"], ["Support (3×)", 795, "support"], ["S2", 790, "pivot"], ["50 EMA", 788, "ma"], ["S3", 783, "pivot"],
  ["200 EMA", 742, "ma"], ["Lower circuit", 731.2, "circuit"], ["52-week low", 640, "support"],
].map(([label, price, kind]) => ({ label, price, kind }));
const v = { available: true, ladder, circuit: { upper: 893.6, lower: 731.2 }, movement: { atr: 14.2, rangeUsedPct: 92 }, day: { available: true, movement: { vwap: 810.1, rsi5: 72.3, rangeUsedPct: 92, orSet: true, orHigh: 816, orLow: 803 } } };
const quote = { last: 812.4, avgPrice: 810.1, buyQty: 560000, sellQty: 440000, upperCircuit: 893.6, lowerCircuit: 731.2 };
const draw = (extra = {}) => render(<KeyLevels symbol="SBIN" a={a} v={v} quote={quote} price={812.4} prevClose={800} high={816} low={803} onAll={jest.fn()} {...extra} />);

test("the ladder: nearest first on each side, levels at one price share a rung, the price itself is not a level", () => {
  const { above, below, at } = ladderOf(levelsOf({ a, v, quote }), 812.4);
  expect(above.map((r) => r.labels.join(" · ")).slice(0, 4)).toEqual(["R1", "Day high · Opening range high", "Resistance (2×)", "R2"]);
  expect(below.map((r) => r.labels[0]).slice(0, 4)).toEqual(["VWAP", "CPR top", "Pivot", "CPR bottom"]);
  expect(above[0].awayPct).toBeCloseTo(0.3447, 3);
  expect(below[0].awayPct).toBeCloseTo(-0.2831, 3);
  expect(at).toEqual([]);
  expect([...above, ...below].some((r) => r.labels.includes("Last price"))).toBe(false);
  // a price standing on a level: it is "at", on neither side
  const on = ladderOf(levelsOf({ a, v, quote }), 806);
  expect(on.at.map((r) => r.labels[0])).toEqual(["Pivot"]);
  expect(on.below[0].labels[0]).toBe("CPR bottom");
  expect(ladderOf([], 812.4)).toEqual({ above: [], below: [], at: [] });
  expect(ladderOf(levelsOf({ a, v, quote }), null)).toEqual({ above: [], below: [], at: [] });
});

test("without the desk verdict the same levels come from the daily analysis and the quote", () => {
  const got = levelsOf({ a, v: { available: false }, quote, high: 816, low: 803, prevClose: 800 });
  const names = got.map((l) => l.label);
  ["R1", "S1", "Pivot", "CPR top", "Resistance (2×)", "Support (3×)", "52-week high", "Previous close", "Day high", "Day low", "VWAP", "Upper circuit", "Lower circuit", "20 EMA", "200 EMA"].forEach((n) => expect(names).toContain(n));
  expect(got.find((l) => l.label === "VWAP").price).toBe(810.1);
  expect(levelsOf({ a: {}, v: null, quote: null })).toEqual([]);
});

test("one view: the readings and both sides of the ladder, with the nearest level named in a sentence", () => {
  draw();
  const card = screen.getByRole("region", { name: "Key levels" });
  expect(card.textContent).toMatch(/SBIN at ₹812\.40 · next above: R1 ₹815\.20 \(\+0\.34%\) · next below: VWAP ₹810\.10 \(-0\.28%\)/);
  const g = within(card).getByLabelText("Readings").textContent;
  expect(g).toMatch(/RSI 5-min72stretched up/);
  expect(g).toMatch(/RSI daily61firm/);
  expect(g).toMatch(/VWAP₹810\.10price \+0\.28%/);
  expect(g).toMatch(/Usual range \(ATR\)₹14\.2092% used today/);
  expect(g).toMatch(/Waiting to buy56%44% to sell/);
  expect(g).toMatch(/Circuit limits731\.20 – 893\.60-10\.0% \/ \+10\.0%/);
  const up = within(card).getByRole("region", { name: "Above the price" });
  const down = within(card).getByRole("region", { name: "Below the price" });
  expect(within(up).getAllByRole("listitem")).toHaveLength(6);
  expect(within(down).getAllByRole("listitem")).toHaveLength(6);
  expect(within(up).getAllByRole("listitem")[0].textContent).toMatch(/R1.*₹815\.20\+0\.34%/);
  expect(card.textContent).not.toContain("held"); // no record of the level learner, nothing said
  // nothing is hidden for good: one press shows every level, another folds them
  const more = screen.getByRole("button", { name: /Show all 22 levels/ });
  fireEvent.click(more);
  expect(within(up).getAllByRole("listitem")).toHaveLength(7);
  expect(within(down).getAllByRole("listitem")).toHaveLength(15);
  expect(up.textContent).toMatch(/Upper circuit/);
  expect(down.textContent).toMatch(/Lower circuit/);
  fireEvent.click(screen.getByRole("button", { name: "Nearest levels only" }));
  expect(within(down).getAllByRole("listitem")).toHaveLength(6);
});

test("before the open and without a connection it says so plainly, and never shows a made-up figure", () => {
  render(<KeyLevels symbol="SBIN" a={a} v={{ available: false }} quote={null} price={805} prevClose={805} high={null} low={null} />);
  const g = screen.getByLabelText("Readings").textContent;
  expect(g).toMatch(/RSI 5-min—in market hours/);
  expect(g).toMatch(/VWAP—after the open/);
  expect(g).toMatch(/Waiting to buy—in market hours/);
  expect(g).toMatch(/Circuit limits—/);
  expect(screen.getByRole("region", { name: "Above the price" }).textContent).toMatch(/Pivot/);
  expect(screen.queryByRole("button", { name: /How they are made/ })).toBeNull();
});

test("the opening range is not a level until 9:30, and the card says when it joins", () => {
  const early = { ...v, ladder: ladder.filter((r) => !/Opening range/.test(r.label)), day: { available: true, movement: { ...v.day.movement, orSet: false } } };
  draw({ v: early });
  expect(screen.getByRole("region", { name: "Key levels" }).textContent).toMatch(/the opening range joins the ladder at 9:30/);
  expect(screen.getByRole("region", { name: "Above the price" }).textContent).not.toMatch(/Opening range/);
});

test("RSI words", () => {
  expect([75, 60, 50, 40, 25, null].map(rsiWord)).toEqual(["stretched up", "firm", "mid-range", "soft", "stretched down", ""]);
});

test("1 Jan 2027: how often a level of its kind held stands beside it, with whose record it is", () => {
  const v = { available: true, ladder: [{ label: "R1", price: 815.2, kind: "pivot", held: { pct: 44, n: 40, own: true } }, { label: "Pivot", price: 815.2, kind: "pivot" }, { label: "VWAP", price: 810.1, kind: "ref", held: { pct: 58, n: 212, own: false } }, { label: "S3", price: 800, kind: "pivot" }] };
  const { above, below } = ladderOf(levelsOf({ v }), 812.4);
  expect(above[0].held).toEqual({ pct: 44, n: 40, own: true });
  expect(below.map((r) => r.held)).toEqual([{ pct: 58, n: 212, own: false }, null]);
});
