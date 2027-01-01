"use strict";
// The trader's-edge layer v1 and the regime ensemble (4 Dec 2026): no look-ahead, the right levels, and honest on noise.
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
const TE = require("../market/traderedge");
const B = require("../market/bench");

const IST = 5.5 * 3600 * 1000;
const at = (/** @type {string} */ date, /** @type {string} */ hm) => Date.parse(`${date}T${hm}:00Z`) - IST;
/**
 * @param {number} seed
 * @param {number} days
 */
function walk(seed, days, { trend = 0 } = {}) {
  const r = B.rng(seed);
  const out = [];
  let p = 500;
  let d = Date.UTC(2025, 10, 3);
  for (let k = 0; k < days; ) {
    d += 86400000;
    const wd = new Date(d).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    k += 1;
    const date = new Date(d).toISOString().slice(0, 10);
    const open = at(date, "09:15");
    for (let s = 0; s < 75; s += 1) {
      const o = p;
      const c = o * (1 + (r() - 0.5) * 0.006 + trend);
      out.push({ t: open + s * 300000, o, h: Math.max(o, c) * (1 + r() * 0.0015), l: Math.min(o, c) * (1 - r() * 0.0015), c, v: Math.round(50000 + r() * 100000) });
      p = c;
    }
  }
  return out;
}

test("the volume profile: the point of control sits where the volume is, the value area holds about 70% of it", () => {
  const bars = [
    { t: 1, o: 100, h: 101, l: 100, c: 101, v: 100 },
    { t: 2, o: 105, h: 105.5, l: 105, c: 105.2, v: 5000 },
    { t: 3, o: 105, h: 105.5, l: 105, c: 105.1, v: 5000 },
    { t: 4, o: 109, h: 110, l: 109, c: 110, v: 100 },
  ];
  const p = must(TE.profile(bars, 20));
  assert.ok(p.poc >= 105 && p.poc <= 105.5, `poc ${p.poc}`);
  assert.ok(p.val <= 105 && p.vah >= 105.5 && p.vah - p.val < 6, "a tight value area around the heavy bars");
});

test("no look-ahead: a call made at a bar is the same whether or not later bars exist", () => {
  const bars = walk(5, 70, { trend: 0.0004 });
  const full = TE.signals(bars);
  assert.ok(full.length > 0, "a trending walk gives some calls");
  for (const s of full.slice(0, 25)) {
    const cut = TE.signals(bars.slice(0, s.i + 1)).find((x) => x.i === s.i && x.id === s.id);
    assert.ok(cut, `the call at bar ${s.i} (${s.id}) exists with only the bars up to it`);
    assert.equal(cut.side, s.side);
    assert.equal(cut.stop, s.stop);
  }
});

test("every call carries a stop on the right side, a reward-to-risk, its regime and its reasons", () => {
  const bars = walk(9, 60, { trend: -0.0004 });
  const X = TE.readings(bars);
  for (const s of TE.signals(bars)) {
    const c = X.b[s.i].c;
    assert.ok(s.side === "long" ? s.stop < c : s.stop > c);
    assert.ok(s.rr >= 1.2);
    assert.match(s.tag, /^(trend|range|mixed|none)·(high|normal|low)$/);
    assert.ok(s.why.length >= 2);
    assert.ok(TE.SETUPS[s.id]);
  }
  const snap = must(TE.snapshot(bars));
  assert.equal(snap.version, "edge-v1");
  assert.ok(snap.profile && /** @type {NonNullable<typeof snap.profile.vah>} */ (snap.profile.vah) >= /** @type {NonNullable<typeof snap.profile.val>} */ (snap.profile.val));
  assert.ok(["trend", "range", "mixed"].includes(snap.regime));
});

test("the ensemble is walk-forward: a month's weights come only from earlier months", () => {
  const tally = new Map([
    ["edge:zone-trend|trend·normal|2026-01", { n: 50, sum: 10 }],
    ["edge:zone-trend|trend·normal|2026-02", { n: 50, sum: -30 }],
  ]);
  const follow = B.stackWeights(tally);
  assert.equal(follow("edge:zone-trend", "trend·normal", "2026-01"), false, "nothing earlier than January");
  assert.equal(follow("edge:zone-trend", "trend·normal", "2026-02"), true, "January alone: +0.2R a trade over 50");
  assert.equal(follow("edge:zone-trend", "trend·normal", "2026-03"), false, "January + February: −0.2R");
  assert.equal(follow("edge:zone-trend", "range·normal", "2026-03"), false, "another regime has no record");
});

test("on noise the new layer is not proven and the report says it gets no weight", () => {
  const syms = ["AAA", "BBB", "CCC"];
  const data = syms.map((s, i) => walk(i + 31, 120));
  const accs = {};
  const tally = new Map();
  data.forEach((b, i) => {
    B.benchStock(/** @type {any} */ (accs), syms[i], b);
    B.tallyStock(tally, syms[i], b);
  });
  const follow = B.stackWeights(tally);
  data.forEach((b, i) => B.benchStack(/** @type {any} */ (accs), syms[i], b, { follow: /** @type {any} */ (follow) }));
  const rep = B.report(/** @type {any} */ (accs));
  const edge = rep.rows.find((r) => r.id === "edge:all");
  assert.ok(edge, "the layer is on the bench");
  assert.notEqual(edge.verdict, "passes the bench", edge.why);
  for (const v of rep.versus) {
    assert.equal(v.beats, false);
    assert.equal(v.ship, "kept running, given no weight");
  }
});
