"use strict";
// The search over every combination (server/market/wideshots.js) on made-up markets whose truth is known. No network, no store.

const test = require("node:test");
const assert = require("node:assert/strict");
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
const fs = require("fs");
const os = require("os");
const path = require("path");
const B = require("../market/bench");
const W = require("../market/wideshots");
const { costOf } = require("../setuplab");
const { main } = require("../measure-wide");

const at = (/** @type {string | null} */ date, /** @type {number} */ m) => Date.parse(`${date}T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00+05:30`);
const near = (/** @type {number} */ a, /** @type {number} */ b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);
/** Random stocks; on a day in `edge(dayNo)` a stock that gapped drifts on the gap's way all day. */
function market({ stocks = 16, days = 150, seed = 1, edge = /** @type {(dayNo: number) => number} */ (() => 0) }) {
  /** @type {Record<string, any>} */ const out = {};
  for (let s = 0; s < stocks; s += 1) {
    const next = B.rng(seed * 1000 + s);
    const z = () => next() + next() + next() + next() - 2;
    let p = 500 + s * 20;
    const list = [];
    let n = 0;
    for (let t = Date.parse("2025-12-01T00:00:00Z"); n < days; t += 86400000) {
      if ([0, 6].includes(new Date(t).getUTCDay())) continue;
      const d = new Date(t).toISOString().slice(0, 10);
      const gap = next() < 0.25 ? (next() < 0.5 ? 1 : -1) * (0.012 + next() * 0.01) : z() * 0.001;
      p *= 1 + gap;
      const drift = Math.abs(gap) > 0.01 ? (Math.sign(gap) * edge(n)) / 75 : 0;
      for (let m = 555; m < 930; m += 5) {
        const c = p * (1 + z() * 0.0016 + drift);
        list.push({ t: at(d, m), o: p, h: Math.max(p, c) * (1 + next() * 0.0004), l: Math.min(p, c) * (1 - next() * 0.0004), c, v: 1000 + Math.round(next() * 1000) });
        p = c;
      }
      n += 1;
    }
    out[`S${String(s).padStart(2, "0")}`] = list;
  }
  return out;
}
const run = (/** @type {any} */ data, over = {}) => W.measureWide({ symbols: Object.keys(data), bars: (s) => data[s], cost: costOf, flips: 200, now: 0, ...over });

test("pure noise: thousands of combinations are tried, some look good, none is believed, and the newest sessions stay unread", async () => {
  for (const seed of [1, 2, 3]) {
    const r = await run(market({ seed }), { cost: () => 0, slipPct: 0 }); // no charges: luck at its best
    assert.equal(r.available, true);
    assert.equal(r.tried, 22680);
    assert.ok(r.fair > 1000, `${r.fair} fair`);
    assert.ok(r.rows[0].older.t > 1, "the best of thousands always looks good");
    assert.deepEqual(r.passed, []);
    assert.equal(r.opened, false);
    assert.ok(r.rows.every((x) => x.newest === null && x.why));
    assert.match(W.sayWide(r).join("\n"), /the newest ones were not opened/);
  }
});

test("a real edge is found, on both parts, after charges; and its size is about what was planted", async () => {
  const r = await run(market({ edge: () => 0.02 }));
  assert.ok(r.passed.length >= 1, W.sayWide(r).join("\n"));
  const best = must(r.rows.find((x) => x.pass));
  assert.equal(best.idea, "gap-go");
  assert.ok(best.older.avgR > 0.1 && must(best.newest).avgR > 0.1);
  assert.ok(best.older.beforeR > best.older.avgR, "charges and slippage are taken off");
  assert.ok(new Set(r.rows.filter((x) => x.chosen).map((x) => x.idea)).size <= W.RULE.finalists);
});

test("an edge that stopped before the newest sessions is not passed", async () => {
  const r = await run(market({ edge: (/** @type {number} */ n) => (n < 112 ? 0.02 : -0.01) }));
  assert.equal(r.opened, true);
  assert.deepEqual(r.passed, []);
  assert.ok(r.rows.some((x) => x.chosen && /not on the newest/.test(x.why)));
});

test("no foresight: nothing after the deciding time changes what was known, and the newest sessions do not touch the older figures", async () => {
  const one = market({ stocks: 1, days: 20 }).S00;
  const days = W.daysOf(one);
  const k = 18;
  W.TIMES.forEach((T, ti) => {
    const later = one.map((/** @type {any} */ b) => (b.t >= at(days[k].date, T) ? { ...b, h: b.h * 1.2, c: b.c * 1.1, v: b.v * 9 } : b));
    assert.deepEqual(W.featuresAt(W.daysOf(later), k, ti), W.featuresAt(days, k, ti));
  });
  const data = market({ edge: () => 0.02 });
  const a = await run(data);
  const cutAt = at(a.cut, 0);
  const spoiled = Object.fromEntries(Object.entries(data).map(([s, l]) => [s, l.map((/** @type {any} */ b) => (b.t >= cutAt ? { ...b, h: b.o * 1.03, l: b.o * 0.97, c: b.o * 1.001 } : b))]));
  const b = await run(spoiled);
  assert.deepEqual(b.rows.map((x) => [x.id, x.older, x.pAll, x.chosen]), a.rows.map((x) => [x.id, x.older, x.pAll, x.chosen]));
});

test("one trade: stop first, a jump through the stop fills worse, the target, the trailing stop, the square-off and the charges", () => {
  const mk = (/** @type {any} */ rows) => {
    const b = rows.map((/** @type {any} */ [m, o, h, l, c]) => ({ t: at("2026-07-01", m), o, h, l, c, v: 1 }));
    return { date: "2026-07-01", b, at: new Map(rows.map((/** @type {any[]} */ x, /** @type {any} */ i) => [x[0], i])) };
  };
  const stop = { atr: 0.5, min: 1, max: 2 };
  /** @param {any} [over] */
  const t = (/** @type {number[][]} */ rows, over) => W.trade(/** @type {any} */ (mk(rows)), { at: 570, s: 1, atr: 2, stop, exit: "hold", cost: () => 0, slipPct: 0, ...over });
  const flat = [575, 100, 100.2, 99.8, 100];
  near(must(t([[570, 100, 103, 98.9, 102]], { exit: "target" })).R, -1); // both in one bar: the stop
  near(must(t([[570, 100, 100.5, 99.5, 100], [575, 97, 97, 96, 96]])).R, -3);
  near(must(t([[570, 100, 102.1, 99.5, 102]], { exit: "target" })).R, 2);
  near(must(t([[570, 100, 101.6, 99.5, 101.5], [575, 101, 101, 100.2, 100.4]], { exit: "trail" })).R, 0.5);
  near(must(t([[570, 100, 100.5, 99.5, 100.4], flat, [915, 101.5, 110, 90, 95]])).R, 1.5); // 3:15 PM in July: out at that bar's open
  near(must(t([[570, 100, 101.1, 99.5, 101]], { s: -1 })).R, -1);
  assert.equal(t([flat]), null);
  const paid = must(t([[570, 100, 100.5, 99.5, 100], [915, 100, 100, 100, 100]], { cost: costOf, slipPct: 0.02 }));
  near(paid.R, -paid.costR, 1e-3); // nothing moved: the whole loss is what it cost
  assert.ok(paid.costR > 0.1 && paid.costR < 0.14, String(paid.costR)); // about 0.08% + 0.04% of a 1% stop
});

test("a split is not a gap, and too little history is said plainly", async () => {
  const one = market({ stocks: 1, days: 20 }).S00;
  const d = W.daysOf(one)[17].date;
  const split = one.map((/** @type {any} */ b) => (b.t >= at(d, 0) ? { ...b, o: b.o / 2, h: b.h / 2, l: b.l / 2, c: b.c / 2 } : b));
  assert.equal(W.featuresAt(W.daysOf(split), 17, 0), null);
  const r = await run({ A: [] });
  assert.equal(r.available, false);
  assert.match(must(W.sayWide(r)[0]), /Too little stored history/);
});

test("the command writes one file with averages only, and waits in market hours", async () => {
  const data = market({ stocks: 6, days: 40 });
  const open = async () => ({ rows: new Map(Object.keys(data).map((s) => [s, s])), unpack: (/** @type {string | number} */ s) => data[s], slip: null, kind: "files" });
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-wide-")), "w.json");
  const said = [];
  const print = (/** @type {any} */ x) => said.push(x);
  assert.equal(await main([`--out=${out}`], { open: /** @type {any} */ (open), print, now: Date.parse("2026-12-28T06:00:00Z") }), 2);
  assert.equal(fs.existsSync(out), false);
  assert.equal(await main([`--out=${out}`], { open: /** @type {any} */ (open), print, now: Date.parse("2026-12-28T16:00:00Z"), flips: 50 }), 0);
  const text = fs.readFileSync(out, "utf8");
  assert.equal(JSON.parse(text).kind, "wide");
  assert.ok(!/NaN|"S0\d"/.test(text), "no stock is named");
});
