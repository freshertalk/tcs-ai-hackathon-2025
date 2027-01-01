"use strict";
// The paper robot counts its record per set of rules. This plays the same made-up days through those rules and compares the answers with
// the ones the present number stands for: a comment, a type or a faster loop changes nothing here, a changed answer does.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
/**
 * The value, which must be there.
 * @template T
 * @param {T} x
 * @returns {NonNullable<T>}
 */
const must = (x) => {
  assert.ok(x !== null && x !== undefined);
  return /** @type {NonNullable<T>} */ (x);
};
const { analyze } = require("../market/analyze");
const { replayDay } = require("../market/replay");
const { setupId } = require("../paper/service");

const RULES = 1; // ENGINE_RULES of server/paper/service.js
const ANSWERS = "bebb587b4b27786d"; // what those rules answer below

/**
 * @param {any} seed
 */
function stream(seed) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2147483648), s / 2147483648);
}
const day = (/** @type {number} */ i) => new Date(Date.UTC(2020, 0, 1) + i * 86400000).toISOString().slice(0, 10);

/**
 * One stock: its daily bars, and a last session of 5-minute bars that starts somewhere and goes `drift` average ranges.
 * @param {number} seed
 * @param {number} drift
 */
function stock(seed, drift) {
  const rnd = stream(seed);
  const candles = [];
  let p = 80 + seed * 37;
  for (let i = 0; i < 700; i += 1) {
    const o = p;
    p *= 1 + ((drift > 0 ? 0.08 : -0.04) + (rnd() - 0.5) * 3) / 100;
    candles.push({ t: day(i), o, h: Math.max(o, p) * 1.008, l: Math.min(o, p) * 0.992, c: p, v: 400000 + rnd() * 90000 });
  }
  const session = (/** @type {string} */ date, /** @type {number} */ from, /** @type {number} */ move) => {
    const bars = [];
    let c = from;
    for (let i = 0; i < 75; i += 1) {
      const m = 9 * 60 + 15 + i * 5;
      const o = c;
      const push = i < 6 ? 0 : i < 34 ? 1.7 : i < 46 ? -0.9 : 0.9;
      c = from * (1 + (move * push * 2.4) / 100 / 60) * (c / from) + (rnd() - 0.5) * from * 0.0012;
      bars.push({ t: `${date}T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00+0530`, o, h: Math.max(o, c) + from * 0.0004, l: Math.min(o, c) - from * 0.0004, c, v: 5000 + rnd() * 4000 + (i === 8 || i === 40 ? 15000 : 0) });
    }
    return bars;
  };
  return { candles, prior: session(day(699), p * 0.996, 0.2), bars: session(day(700), p * (1 + (rnd() - 0.4) / 100), drift) };
}

test("the engine's rules answer as their number says; when they do not, raise ENGINE_RULES", () => {
  const h = crypto.createHash("sha1");
  let trades = 0;
  const sides = new Set();
  for (let seed = 1; seed <= 24; seed += 1) {
    const { candles, prior, bars } = stock(seed, [1.6, -1.6, 0.3, 2.4, -2.4, 0.9][seed % 6]);
    const r = replayDay({ analysis: /** @type {any} */ (analyze(candles, { chartBars: 1 })), candles, bars, prior, costPct: 0.12, circuit: seed % 5 ? null : { upper: bars[0].o * 1.1, lower: bars[0].o * 0.9 } });
    assert.equal(r.available, true);
    for (const t of must(r.trades)) sides.add(t.side);
    trades += must(r.trades).length;
    h.update(JSON.stringify(r));
  }
  assert.ok(trades >= 8 && sides.size === 2, `the days show the rules at work: ${trades} trades, ${[...sides]}`);
  assert.equal(h.digest("hex").slice(0, 16), ANSWERS, "the engine's answers changed. If that is meant, raise ENGINE_RULES in server/paper/service.js (a new count begins) and set RULES and ANSWERS here");
  assert.equal(RULES, 1);
  assert.equal(setupId("measured"), "a2847fbd", "the record kept before the rules had a number goes on");
  assert.notEqual(setupId(0.12), setupId("measured"));
  assert.notEqual(setupId(0.12), setupId(0.2));
});
