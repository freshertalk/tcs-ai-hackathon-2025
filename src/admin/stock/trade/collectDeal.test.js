// The collect-profit sentences (phase 4, F18): every one kept, none repeated until all have been shown.
import { LINES, dealLine } from "./collectRules";

test("a full round deals every sentence once, then a fresh deck starts", () => {
  let deck = [];
  const seen = [];
  for (let k = 0; k < LINES.length; k += 1) {
    const d = dealLine(deck);
    seen.push(d.line);
    deck = d.deck;
  }
  expect(new Set(seen).size).toBe(LINES.length);
  expect(deck).toEqual([]);
  expect(LINES).toContain(dealLine(deck).line);
});

test("a damaged deck from storage is cleaned, never shows undefined", () => {
  expect(dealLine([99, -1, "x"]).line).toBeDefined();
  expect(dealLine([2, 5]).line).toBe(LINES[2]);
  expect(dealLine(null).deck).toHaveLength(LINES.length - 1);
});
