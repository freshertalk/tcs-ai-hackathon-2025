"use strict";
// The 99% range (market/wall.js): it holds on made-up markets it never saw, only widens itself, and never looks ahead.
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
const W = require("../market/wall");
const B = require("../market/bench");
const LM = require("../market/levelmap");

const at = (/** @type {string} */ d, /** @type {number} */ m) => Date.parse(`${d}T00:00:00+05:30`) + m * 60000;
const dates = (/** @type {number} */ n) => {
  const out = [];
  for (let t = Date.parse("2026-03-02T00:00:00Z"); out.length < n; t += 86400000) if (![0, 6].includes(new Date(t).getUTCDay())) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};
/**
 * One stock's 5-minute bars; vol(i) is the day's volatility in % per bar.
 * @param {number} seed
 * @param {number} n
 * @param {any} vol
 */
function stock(seed, n, vol) {
  const next = B.rng(seed);
  const z = () => next() + next() + next() + next() + next() + next() - 3;
  let p = 500;
  return dates(n).flatMap((d, i) => {
    p *= 1 + z() * 0.004;
    return Array.from({ length: 75 }, (_, k) => {
      const o = p;
      p *= 1 + (z() * vol(i)) / 100;
      return { t: at(d, 555 + 5 * k), o, h: Math.max(o, p) * 1.0002, l: Math.min(o, p) * 0.9998, c: p, v: 1 };
    });
  });
}
const check = (/** @type {any} */ vol, { n = 90, stocks = 25 } = {}) => {
  const acc = new Map();
  for (let s = 0; s < stocks; s += 1) W.tally(acc, LM.sessionsOf(stock(s + 1, n, vol)));
  return W.score(acc);
};

test("it holds at least 99% in an ordinary market, and is never narrowed for having room", () => {
  const r = check(() => 0.2);
  assert.equal(r.available, true);
  assert.ok(/** @type {NonNullable<typeof r.pct>} */ (r.pct) >= 99, `${r.pct}`);
  assert.equal(r.stretch, 1);
  assert.equal(must(r.byTime).length, W.CHECKS.length);
  assert.ok(must(r.recent).length === 40 && must(r.recent).every((d) => d.date && d.n > 0 && d.held >= 0 && d.held <= 100), "one figure a day, for the daily check");
});

test("a market that keeps breaking out stretches it, within bounds; the worst day is told", () => {
  const r = check((/** @type {number} */ i) => (i % 6 === 5 ? 1.1 : 0.2));
  assert.ok(/** @type {NonNullable<typeof r.latelyPct>} */ (r.latelyPct) < 99 && /** @type {NonNullable<typeof r.stretch>} */ (r.stretch) > 1 && /** @type {NonNullable<typeof r.stretch>} */ (r.stretch) <= 1.6, JSON.stringify(r));
  assert.ok(/** @type {NonNullable<typeof r.worstPct>} */ (r.worstPct) < /** @type {NonNullable<typeof r.pct>} */ (r.pct));
  const S = LM.sessionsOf(stock(4, 60, () => 0.2));
  const now = { today: "2030-01-01", min: 600 };
  assert.ok(must(W.wallNow(S, /** @type {NonNullable<typeof r.model>} */ (r.model), now).pct) > must(W.wallNow(S, null, now).pct));
});

test("from now to the close: narrower as the day runs out, around the price now, blind to the day's later bars", () => {
  const bars = stock(9, 40, () => 0.2);
  const S = LM.sessionsOf(bars);
  const last = S[S.length - 1];
  const cut = (/** @type {number} */ m) => LM.sessionsOf(bars.filter((b) => b.t < at(last.date, m)));
  const w = [560, 660, 780, 900].map((min) => W.wallNow(cut(min), null, { today: last.date, min }));
  for (let i = 1; i < w.length; i += 1) assert.ok(must(w[i].pct) < must(w[i - 1].pct));
  assert.ok(w.every((x) => x.forSession === "today" && /** @type {NonNullable<typeof x.low>} */ (x.low) < /** @type {NonNullable<typeof x.from>} */ (x.from) && /** @type {NonNullable<typeof x.from>} */ (x.from) < /** @type {NonNullable<typeof x.high>} */ (x.high)));
  const wide = W.wallNow(S, null, { today: last.date, min: 660, price: w[1].from });
  assert.ok(/** @type {NonNullable<typeof wide.pct>} */ (wide.pct) >= must(w[1].pct), "a livelier day so far widens it");
  const calm = [...cut(660).slice(0, -1), { ...cut(660).at(-1), h: must(w[1].from) * 1.0005, l: must(w[1].from) * 0.9995 }];
  const lively = [...cut(660).slice(0, -1), { ...cut(660).at(-1), h: must(w[1].from) * 1.03, l: must(w[1].from) * 0.97 }];
  assert.ok(must(W.wallNow(/** @type {any} */ (lively), null, { today: last.date, min: 660 }).pct) > must(W.wallNow(/** @type {any} */ (calm), null, { today: last.date, min: 660 }).pct));
  const eve = W.wallNow(S, null, { today: last.date, min: 940 });
  assert.equal(eve.forSession, "the next session");
  assert.equal(eve.from, Math.round(last.c * 100) / 100);
  const storm = W.wallNow(cut(660), /** @type {any} */ ({ wild: [[S[S.length - 2].date, 1.5]] }), { today: last.date, min: 660 });
  assert.ok(/** @type {NonNullable<typeof storm.pct>} */ (storm.pct) > must(w[1].pct) * 1.3 && storm.wild === 1.5);
  assert.equal(W.wallNow(S.slice(0, 15), null, { today: "2030-01-01", min: 600 }).available, false);
});

test("the chance of a touch: measured, falling with distance and time, and right on a market it never saw", () => {
  assert.equal(W.touchPct(100, 100, 0.04), 100);
  assert.equal(W.touchPct(100, 100, 0), null);
  let was = 101;
  for (const [, p] of W.TOUCH) assert.ok(p < was && ((was = p), true), "never rises with distance");
  // real-looking bars: said and seen, for a level half a percent away
  const S = LM.sessionsOf(stock(12, 60, () => 0.1));
  const k = 40;
  const w = must(W.reachOf(S, k, S[k].o, 600));
  assert.ok(must(W.reachOf(S, k, S[k].o, 600, { left: 60 })) < w && W.reachOf(S, k, S[k].o, 600, { left: 0 }) === null);
  const sofar = S[k].bars.slice(0, 9); // to 10 AM
  const running = { ...S[k], h: Math.max(...sofar.map((b) => b.h)), l: Math.min(...sofar.map((b) => b.l)), c: sofar[8].c };
  const now = W.wallNow([...S.slice(0, k), running], null, { today: S[k].date, min: 600 });
  assert.ok(must(W.touchPct(/** @type {NonNullable<typeof now.from>} */ (now.from), /** @type {NonNullable<typeof now.high>} */ (now.high), /** @type {NonNullable<typeof now.reach>} */ (now.reach))) <= 1, "the 99% line itself is almost never touched");
  assert.equal(W.reachOf(S.slice(0, 10), 10, 100, 600), null);
});

test("the desk's exit levels use the measured chance once there are 20 earlier sessions", () => {
  const { levelMap, touchOdds } = require("../trading/exitlevels");
  const S = LM.sessionsOf(stock(7, 40, () => 0.2));
  const d = S[S.length - 1];
  const now = at(d.date, 600);
  const bars = d.bars.filter((b) => b.t < now);
  const last = bars[bars.length - 1].c;
  const daily = S.slice(0, -1).map((x) => ({ t: x.date, o: x.o, h: x.h, l: x.l, c: x.c }));
  const far = Math.round(last * 1.01);
  const get = (/** @type {any} */ days) => levelMap({ side: "long", avg: last, entryAt: now }, bars, { now, last, daily: days, ladder: [{ label: "Mark", price: far }] });
  const m = get(daily);
  const a = must(m.anchors.find((x) => /Mark/.test(x.label)));
  assert.equal(a.touchPct, W.touchPct(last, a.price, /** @type {NonNullable<typeof m.reach>} */ (m.reach)));
  assert.ok(/** @type {NonNullable<typeof m.reach>} */ (m.reach) > 0 && get(daily.slice(-5)).reach === null);
  const old = must(get(daily.slice(-5)).anchors.find((x) => /Mark/.test(x.label)));
  assert.equal(old.touchPct, touchOdds(Math.abs(old.price - last), must(require("../trading/exitlevels").sigmaOf(bars, last)), m.minutesLeft));
});

test("the chance of a touch corrects itself from the newest 20 sessions, says by how much, and stays put without them", () => {
  // sides drawn so that a stock goes 0.8 of what the table expects: the table read at z / 0.8 is the truth
  const next = B.rng(5);
  const share = (/** @type {number} */ z) => { const i = W.TOUCH.findIndex(([x]) => x >= z); const [a, b] = [W.TOUCH[i - 1], W.TOUCH[i]]; return (a[1] + ((b[1] - a[1]) * (z - a[0])) / (b[0] - a[0])) / 100; };
  const draw = (/** @type {number} */ k) => { const u = next(); let lo = 0; let hi = 2.7; for (let i = 0; i < 30; i += 1) { const m = (lo + hi) / 2; if (share(m) > u) lo = m; else hi = m; } return lo * k; };
  const days = (/** @type {number} */ k, n = 30) => Array.from({ length: n }, () => ({ sides: Array.from({ length: 400 }, () => draw(k)) }));
  const quiet = must(W.fitTouch(/** @type {any} */ (days(0.8))));
  assert.equal(quiet.scale, 0.8);
  assert.ok(quiet.wasHighBy > 4 && Math.abs(quiet.highBy) < 1.5, JSON.stringify(quiet));
  assert.equal(must(W.fitTouch(/** @type {any} */ (days(1)))).scale, 1);
  assert.equal(must(W.fitTouch(/** @type {any} */ ([...days(1.2), ...days(0.8, 20)]))).scale, 0.8, "only the newest 20 count");
  assert.equal(W.fitTouch(/** @type {any} */ (days(0.8, 10))), null);
  assert.equal(W.touchScale(null), 1);
  assert.equal(W.touchScale(/** @type {any} */ ({ touch: { scale: 9 } })), 1.25);
  const r = check(() => 0.2);
  assert.ok(r.touch && must(must(r.model).touch).scale === r.touch.scale && r.touch.days === 20, "measured in the nightly check itself");
});
