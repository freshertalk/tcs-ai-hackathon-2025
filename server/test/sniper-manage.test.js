"use strict";
// 28 Dec 2026: an open shot is judged only on prices after its fill. No order, network or clock.
const test = require("node:test");
const assert = require("node:assert/strict");
const { Sniper } = require("../sniper");

const T0 = Date.parse("2026-12-28T10:00:00+05:30");
const FIVE = 300000;
const flat = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => ({ t: T0 - (n - i) * FIVE, o: 100, h: 100.3, l: 99.7, c: 100, v: 1000 }));

/**
 * @param {string | any[]} bars
 * @param {number} fillAt
 * @param {number} now
 */
function look(bars, fillAt, now) {
  const rows = new Map([["X", { ready: true, f: { last: bars[bars.length - 1].c } }]]);
  const self = { scanner: { rows, states: new Map([["X", { bars }]]) }, _nowR: new Map(), table() {}, _exits: null, _day: "2026-12-28", _ground: () => ({ market: 0 }) };
  const X = require("../market/shotrules");
  /**
   * @type {any[]}
   */
  const seen = [];
  const says = X.says;
  const rulesFor = X.rulesFor;
  X.rulesFor = () => ({ measured: true, early: [/** @type {any} */ ({ id: "x", name: "X", kind: "early", text: "" })], hold: null });
  X.says = (v, c) => (seen.push(c), false);
  try {
    Sniper.prototype._manage.call(self, /** @type {any} */ ({ id: "1", symbol: "X", side: "long", fill: 100, stop: 99, target: 103, fillAt, setup: "orb", simulated: true, view: { left: 10 } }), /** @type {any} */ ({ half: false }), now);
  } finally {
    X.says = says;
    X.rulesFor = rulesFor;
  }
  return seen[0];
}

test("a spike to +2R in the fill's own bar, before the fill, does not arm the shot; the same spike a bar later does", () => {
  const spike = { t: T0, o: 100, h: 102, l: 99.8, c: 100.1, v: 5000 };
  const c = look([...flat(30), spike], T0 + 240000, T0 + FIVE + 1000);
  assert.equal(c.armed, false);
  assert.ok(Math.abs(c.mfe - 0.1) < 1e-9, `only the bar's close: ${c.mfe}`);
  assert.equal(c.age, 1);
  const later = look([...flat(30), { ...spike, h: 100.2 }, { ...spike, t: T0 + FIVE }], T0 + 240000, T0 + 2 * FIVE + 1000);
  assert.equal(later.armed, true);
});

test("a proposed trailing stop goes once it no longer tightens, or the price has passed it (31 Dec 2026)", () => {
  const X = require("../market/shotrules");
  const [says, rulesFor] = [X.says, X.rulesFor];
  X.rulesFor = () => ({ measured: true, early: [], hold: /** @type {any} */ ({ id: "trail-bars", name: "Trail", kind: "hold", text: "" }) });
  X.says = () => false;
  const run = (/** @type {any} */ rec, /** @type {any[]} */ closes) => {
    const bars = [...flat(30), ...closes.map((/** @type {number} */ c, /** @type {number} */ i) => ({ t: T0 + i * FIVE, o: c - 0.2, h: c + 0.1, l: c - 0.3, c, v: 1000 }))];
    const self = { scanner: { rows: new Map([["X", { ready: true, f: { last: closes[closes.length - 1] } }]]), states: new Map([["X", { bars }]]) }, _nowR: new Map(), table() {}, _exits: null, _day: "2026-12-28", _ground: () => ({ market: 0 }) };
    Sniper.prototype._manage.call(self, rec, /** @type {any} */ ({ half: false }), T0 + closes.length * FIVE + 1000);
    return rec.trailTo;
  };
  /** @param {number | undefined} [trailTo] */
  const shot = (/** @type {number} */ trigger, trailTo) => ({ id: "1", symbol: "X", side: "long", fill: 100, stop: 99, target: 104, fillAt: T0 - 1000, setup: "orb", simulated: true, trailTo, view: { left: 10, stop: { trigger } } });
  try {
    assert.equal(run(shot(99), [101, 101.5, 102]), 100.7, "proposed at the low of the last three bars");
    assert.equal(run(shot(101.2, 100.7), [101, 101.5, 102]), null, "the stop was moved past it by hand");
    assert.equal(run(shot(99, 101.9), [102.3, 102, 101.5]), 101.2);
    assert.equal(run(shot(101.15, 101.9), [102.3, 102, 101.5]), null, "the price has passed it");
    assert.equal(run(shot(100.6, 100.7), [101, 101.5, 102]), 100.7, "still valid: it stays");
  } finally {
    X.says = says;
    X.rulesFor = rulesFor;
  }
});
