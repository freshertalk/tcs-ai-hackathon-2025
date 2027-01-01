"use strict";
// The Intraday Plan (server/market/intraplan.js): tomorrow's intraday plan for one stock, its habits
// and the plan's own replayed record — all on SYNTHETIC sessions (no network, no clock).

const test = require("node:test");
const assert = require("node:assert/strict");

const { buildIntradayPlan, plansFor, play, nextWeekday } = require("../market/intraplan");
const { surely } = require("./helpers/surely");

/* --------------------------------------------------------------------------- synthetic market */

/**
 * @param {number} seed
 */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param {number} n
 */
function weekdays(n, from = "2025-03-03") {
  const out = [];
  const t = new Date(`${from}T00:00:00Z`);
  while (out.length < n) {
    const d = t.getUTCDay();
    if (d !== 0 && d !== 6) out.push(t.toISOString().slice(0, 10));
    t.setUTCDate(t.getUTCDate() + 1);
  }
  return out;
}

const TIMES = Array.from({ length: 75 }, (_, i) => {
  const m = 555 + i * 5;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
});

/**
 * A whole market of sessions: dayFn(rand, prevClose, index) gives the gap and a 76-point path of
 * multipliers of the open (point 0 = the open, point 75 = the close). Daily bars are built from the
 * 5-minute bars, so the two always agree.
 */
function world(/** @type {{ dayFn: any, n?: number, start?: number, seed?: number }} */ { n = 230, start = 1000, seed = 1, dayFn }) {
  const r = rng(seed);
  const dates = weekdays(n);
  let pc = start;
  /**
   * @type {{ t: string; o: number; h: number; l: number; c: any; v: number; }[]}
   */
  const daily = [];
  /**
   * @type {{ t: string; o: any; h: number; l: number; c: any; v: number; }[]}
   */
  const bars = [];
  dates.forEach((d, idx) => {
    const { gap, path } = dayFn(r, pc, idx);
    const o = pc * (1 + gap);
    const pts = path.map((/** @type {number} */ m) => o * m);
    const day = [];
    for (let i = 0; i < 75; i += 1) {
      const a = pts[i];
      const b = pts[i + 1];
      const wig = Math.abs(b - a) * 0.2 + o * 0.0002;
      day.push({ t: `${d}T${TIMES[i]}:00+0530`, o: a, h: Math.max(a, b) + wig, l: Math.min(a, b) - wig, c: b, v: 100000 });
    }
    daily.push({ t: d, o, h: Math.max(...day.map((x) => x.h)), l: Math.min(...day.map((x) => x.l)), c: pts[75], v: 7500000 });
    bars.push(...day);
    pc = pts[75];
  });
  return { daily, bars };
}

const line = (/** @type {number} */ from, /** @type {number} */ to, /** @type {() => number} */ r, noise = 0.0004) => Array.from({ length: 76 }, (_, i) => from + ((to - from) * i) / 75 + (i === 0 || i === 75 ? 0 : (r() - 0.5) * noise));

// up days rise steadily after a small dip in the first fifteen minutes; down days drift lower — a
// rising stock whose breaks above the previous high keep running
const trendUp = (/** @type {() => number} */ r, /** @type {any} */ pc, /** @type {number} */ i) =>
  i % 5 < 3
    ? { gap: 0.0005, path: Array.from({ length: 76 }, (_, j) => (j <= 3 ? 1 - (0.005 * j) / 3 : 0.995 + 0.032 * Math.min(1, (j - 3) / 66)) + (j === 0 ? 0 : (r() - 0.5) * 0.0004)) }
    : { gap: -0.0005, path: line(1, 0.985, r) };
const trendDown = (/** @type {() => number} */ r, /** @type {any} */ pc, /** @type {number} */ i) =>
  i % 5 < 3
    ? { gap: -0.0005, path: Array.from({ length: 76 }, (_, j) => (j <= 3 ? 1 + (0.005 * j) / 3 : 1.005 - 0.032 * Math.min(1, (j - 3) / 66)) + (j === 0 ? 0 : (r() - 0.5) * 0.0004)) }
    : { gap: 0.0005, path: line(1, 1.015, r) };
const noise = (/** @type {() => number} */ r) => {
  let x = 1;
  const path = [1];
  for (let j = 0; j < 75; j += 1) {
    x *= 1 + (r() - 0.5) * 0.004;
    path.push(x);
  }
  return { gap: (r() - 0.5) * 0.006, path };
};
const quiet = (/** @type {() => number} */ r) => ({ gap: 0, path: Array.from({ length: 76 }, (_, j) => 1 + 0.0004 * Math.sin(j / 4) + (j === 0 ? 0 : (r() - 0.5) * 0.0002)) });

/**
 * A stock on which the opening range is the one price that matters: its width differs from day to day, the price first goes nearly to one
 * side of it (which sets off any nearer level the wrong way), then breaks the other side and runs. Two days up, two days down.
 */
const rangeDay = (/** @type {any} */ r, /** @type {any} */ pc, /** @type {number} */ i) => {
  const w = [0.002, 0.006, 0.003, 0.007, 0.004][i % 5];
  const s = i % 4 < 2 ? 1 : -1;
  const path = Array.from({ length: 76 }, (_, j) => {
    if (j <= 3) return 1 + s * w * [0, 1, -1, 0][j];
    if (j <= 9) return 1 - s * w * 0.95 * Math.sin((Math.PI * (j - 3)) / 6);
    return 1 + s * 0.03 * Math.min(1, (j - 9) / 40);
  });
  return { gap: 0, path };
};

/* ------------------------------------------------------------------------------------- tests */

test("a rising stock whose breaks keep running: a LONG plan, a positive replayed record, habits and odds", () => {
  // 228 sessions: the history ends on the third up day of a week, so the chart leans up
  const { daily, bars } = world(/** @type {any} */ ({ n: 228, dayFn: trendUp }));
  const p = buildIntradayPlan({ daily, bars5: bars.slice(-120 * 75) });
  assert.equal(p.available, true);
  assert.ok(p.habits && p.habits.sessions >= 100, "habits come from the 5-minute sessions");
  assert.ok(surely(surely(p.record).lean.long).trades >= 8, "the long rules were taken on past up-leaning days");
  assert.ok(surely(surely(surely(p.record).lean.long).avgR) > 0, "and they paid after costs");
  assert.equal(surely(p.decision).kind, "long");
  assert.match(surely(p.decision).headline, /^LONG above ₹/);
  assert.ok(surely(surely(p.decision).strength) > 50);
  const L = surely(p.plans).long;
  assert.ok(L.stop < L.entry && L.targets[0] > L.entry && L.targets[1] > L.targets[0]);
  assert.ok(surely(p.plans).short.stop > surely(p.plans).short.entry && surely(p.plans).short.targets[0] < surely(p.plans).short.entry);
  assert.ok(surely(p.ladder).every((x, i, a) => i === 0 || a[i - 1].price >= x.price), "the ladder runs from the highest level down");
  assert.ok(surely(surely(p.range).low) < surely(surely(p.open).expected) && surely(surely(p.range).high) > surely(surely(p.open).expected));
  assert.ok(surely(surely(p.range).wideHigh) >= surely(surely(p.range).high) && surely(surely(p.range).wideLow) <= surely(surely(p.range).low));
  assert.ok(surely(surely(p.odds).up).sessions > 0);
  assert.ok(surely(p.decision).checklist.some((c) => /stop/.test(c)) && surely(p.decision).checklist.some((c) => /3:15 PM/.test(c)));
  assert.equal(p.nextSession, nextWeekday(daily[daily.length - 1].t));
});

test("the same rising stock the evening after two down days: no clear lean, and a break that any level equals is no edge", () => {
  const { daily, bars } = world(/** @type {any} */ ({ n: 230, dayFn: trendUp }));
  const p = buildIntradayPlan({ daily, bars5: bars.slice(-120 * 75) });
  assert.equal(surely(p.lean).call, "neutral");
  assert.equal(surely(p.decision).kind, "wait", "every price above the open pays on this stock, so the range's edge is not shown to matter");
  assert.match(surely(surely(p.record).orb.chance).text, /^made money on 120 of 120 days, a random level at this distance 120 of 120: no better than chance$/);
  assert.equal(surely(p.record).orb.verdict, "no better than chance");
});

test("an expected gap far through the trigger turns the plan into the opening-range break, where that break is proven", () => {
  const at = (/** @type {number} */ n, more = {}) => {
    const { daily, bars } = world({ n, dayFn: rangeDay });
    return buildIntradayPlan({ daily, bars5: bars.slice(-120 * 75), ...more });
  };
  const lost = at(226);
  assert.equal(surely(lost.decision).kind, "orb", "the rules behind the lean lost here, and the range has beaten random levels as far away");
  assert.equal(surely(lost.decision).proven, true);
  assert.match(surely(surely(lost.record).orb.chance).text, /^made money on 72 of 72 days, a random level at this distance \d+ of 72: better than chance$/);
  assert.ok(surely(surely(lost.record).orb.randomR) < 0.5 && surely(surely(lost.record).orb.avgR) > 1);
  assert.ok(surely(lost.decision).checklist.some((c) => /9:15–9:30/.test(c)));
  const calm = at(228);
  assert.equal(surely(calm.decision).kind, "short");
  assert.match(surely(calm.decision).headline, /Watch only: not proven on this stock$/);
  assert.match(surely(calm.decision).why, /the record is no proof \(\+0\.\d+R a trade over 60 days, too close to nothing\)/);
  const gapped = at(228, { gift: { available: true, last: 26000, changePct: -3 } });
  assert.ok(surely(surely(gapped.open).expected) < surely(gapped.plans).short.entry);
  assert.equal(surely(gapped.decision).kind, "orb", "a trigger jumped at the open is stale: the day's own range sets the levels (it has held up here)");
  assert.ok(surely(gapped.decision).against.some((x) => /trigger has been jumped/.test(x)));
});

test("a falling stock gets the SHORT plan, marked intraday only", () => {
  const { daily, bars } = world(/** @type {any} */ ({ n: 228, dayFn: trendDown, start: 2000 }));
  const p = buildIntradayPlan({ daily, bars5: bars.slice(-120 * 75) });
  assert.equal(surely(p.decision).kind, "short");
  assert.match(surely(p.decision).headline, /intraday only/);
  assert.ok(surely(p.decision).checklist.some((c) => /bought back the same day/.test(c)));
  assert.ok(surely(surely(surely(p.record).lean.short).avgR) > 0);
});

test("random sessions: no rule is reported as having held up", () => {
  for (const seed of [3, 7, 11]) {
    const { daily, bars } = world({ dayFn: noise, seed });
    const p = buildIntradayPlan({ daily, bars5: bars.slice(-120 * 75) });
    assert.equal(p.available, true);
    for (const s of [surely(p.record).lean, surely(p.record).both, surely(p.record).orb]) assert.notEqual(s.verdict, "held up", `seed ${seed}: a noise market must not look proven`);
  }
});

test("a record is reliable only after 30 days, a profit three times its own error, and more good days than a random level has", () => {
  const { stats, reliable } = require("../market/intraplan");
  const coin = [1.5, -1, 1.5, -1];
  const of = (/** @type {number} */ wins, /** @type {number} */ losses, rand = coin) => stats([...Array(wins).fill({ r: 1.5, how: "target" }), ...Array(losses).fill({ r: -1, how: "stop" })], rand);
  assert.equal(of(4, 4).avgR, 0.25);
  assert.equal(reliable(of(4, 4)), false, "four wins in eight is a coin: the old rule took it as having held up");
  assert.equal(of(7, 1).verdict, "too few to judge", "eight days never hold up a method");
  assert.equal(of(20, 2).verdict, "too few to judge", "nor do twenty-two, however good");
  assert.equal(of(2, 8).verdict, "did not pay", "a loss is said sooner: it only stops a trade");
  assert.equal(reliable(of(17, 23)), false, "+0.06R over 40 trades is within its own error");
  assert.equal(reliable(of(24, 16)), false, "+0.5R over 40 trades, t 2.6: enough until 30 Dec 2026");
  assert.equal(of(28, 12).verdict, "held up");
  assert.equal(surely(of(28, 12).chance).text, "made money on 28 of 40 days, a random level at this distance 20 of 40: better than chance");
  assert.equal(of(28, 12, [1.5, 1.5, 1.5, -1]).verdict, "no better than chance", "the same record where random levels do as well");
  assert.equal(reliable(stats([...Array(28).fill({ r: 1.5, how: "target" }), ...Array(12).fill({ r: -1, how: "stop" })])), false, "nothing to compare with: not reliable");
});

test("a stock that barely moves is AVOID: costs would eat the risk", () => {
  const { daily, bars } = world({ dayFn: quiet });
  const p = buildIntradayPlan({ daily, bars5: bars.slice(-80 * 75) });
  assert.equal(surely(p.decision).kind, "avoid");
  assert.ok(surely(p.decision).against.some((x) => /Costs of/.test(x)));
});

test("the expected open: GIFT Nifty's move times this stock's measured sensitivity, and none while the market trades", () => {
  const r = rng(5);
  const ng = weekdays(230).map(() => (r() - 0.5) * 0.01);
  const nifty = world(/** @type {any} */ ({ dayFn: (/** @type {any} */ _r, /** @type {any} */ _pc, /** @type {string | number} */ i) => ({ gap: ng[/** @type {number} */ (i)], path: line(1, 1.001, _r, 0) }), seed: 2, start: 20000 })).daily;
  const stock = world(/** @type {any} */ ({ dayFn: (/** @type {any} */ rr, /** @type {any} */ _pc, /** @type {string | number} */ i) => ({ gap: 1.5 * ng[/** @type {number} */ (i)], path: line(1, 1.0005, rr) }), seed: 9 }));
  const gift = { available: true, last: 26000, changePct: 1 };
  const p = buildIntradayPlan({ daily: stock.daily, nifty, gift });
  assert.ok(Math.abs(surely(surely(p.open).beta) - 1.5) < 0.1, `beta ${surely(p.open).beta}`);
  assert.ok(Math.abs(surely(p.open).gapPct - 1.5) < 0.15);
  assert.ok(surely(surely(p.open).expected) > surely(p.last) && surely(surely(p.open).low) < surely(surely(p.open).expected) && surely(surely(p.open).high) > surely(surely(p.open).expected));
  assert.match(surely(p.open).basis, /GIFT Nifty/);
  const live = buildIntradayPlan({ daily: stock.daily, nifty, gift, marketOpen: true });
  assert.equal(surely(live.open).gapPct, 0, "during the session the overnight cue is not used");
});

test("without 5-minute history it still plans from the daily chart, and says what is missing", () => {
  const { daily } = world({ dayFn: trendUp });
  const p = buildIntradayPlan({ daily });
  assert.equal(p.available, true);
  assert.equal(p.record, null);
  assert.equal(p.habits, null);
  assert.match(surely(p.reason), /5-minute/);
  assert.ok(["long", "short", "orb", "wait", "avoid"].includes(surely(p.decision).kind));
  assert.equal(buildIntradayPlan({ daily: daily.slice(0, 30) }).available, false);
});

test("no look-ahead: later sessions never change the record of earlier ones", () => {
  const { daily, bars } = world(/** @type {any} */ ({ dayFn: noise, seed: 21 }));
  const full = buildIntradayPlan({ daily, bars5: bars.slice(-120 * 75) });
  const cut = daily.length - 4;
  const early = buildIntradayPlan({ daily: daily.slice(0, cut), bars5: bars.slice(-120 * 75).filter((b) => b.t.slice(0, 10) <= daily[cut - 1].t) });
  // same policy on both sides, so the lists are comparable
  assert.equal(surely(full.record).recentPolicy, surely(early.record).recentPolicy);
  const byDate = new Map(surely(full.record).recent.map((t) => [t.date, t]));
  const shared = surely(early.record).recent.filter((t) => byDate.has(t.date));
  assert.ok(shared.length >= 3, "the two records overlap");
  for (const t of shared) assert.deepEqual(byDate.get(t.date), t);
});

test("the rules: a bar that triggers and touches the stop is a loss; a target only counts after the entry bar; out at 3:15 PM", () => {
  const prev = /** @type {any} */ ({ h: 105, l: 95, c: 100 });
  const plans = plansFor(prev, 10);
  const L = plans.long;
  assert.ok(L.entry > 105 && L.stop < L.entry);
  const mk = (/** @type {[any, any, any, any, any][] | (string | number)[][]} */ rows) => rows.map(([hm, o, h, l, c]) => ({ t: `2026-11-13T${hm}:00+0530`, o, h, l, c, v: 1 }));
  const whip = play(mk([["09:15", 100, 101, 99, 100], ["09:30", 104, L.entry + 1, L.stop - 1, 104]]), L, "long", 0.1, 1);
  assert.equal(surely(whip).how, "stop");
  assert.ok(surely(whip).r < -1, "a full loss plus costs");
  const win = play(mk([["09:15", 100, 101, 99, 100], ["09:30", 104, L.entry + 0.1, 104, L.entry], ["09:35", L.entry, L.targets[0] + 1, L.entry - 0.1, L.targets[0]]]), L, "long", 0.1, 1);
  assert.equal(surely(win).how, "target");
  assert.ok(surely(win).r > 1);
  const timed = play(mk([["09:15", 100, 101, 99, 100], ["09:30", 104, L.entry + 0.1, 104, L.entry], ["15:15", L.entry + 1, L.entry + 1, L.entry + 1, L.entry + 1]]), L, "long", 0, 1);
  assert.equal(surely(timed).how, "time");
  assert.equal(play(mk([["09:15", 100, 101, 99, 100], ["15:05", 104, L.entry + 1, 104, L.entry]]), L, "long", 0.1, 1), null, "no new entry after 3:00 PM");
});

test("the NSE forecast from the world sets the expected open, and its lean is a reason", () => {
  const { daily, bars } = world(/** @type {any} */ ({ n: 228, dayFn: trendUp }));
  const p = buildIntradayPlan({ daily, bars5: bars.slice(-120 * 75), marketCue: { gapPct: 0.8, label: "a gap-up open (+0.80%)", basis: "GIFT Nifty +0.80%", score: 45, word: "up", firm: true, headline: "NSE likely to see a gap-up open (+0.80%); the day leans UP" } });
  assert.equal(surely(p.open).gapPct, 0.8, "one-for-one without Nifty history to measure the stock's sensitivity");
  assert.match(surely(p.open).basis, /NSE forecast from the world/);
  assert.ok([...surely(p.decision).for, ...surely(p.decision).against].some((x) => /^World markets:/.test(x)));
  assert.equal(surely(p.market).word, "up");
  const live = buildIntradayPlan({ daily, bars5: bars.slice(-120 * 75), marketOpen: true, marketCue: { gapPct: 0.8, score: 45, word: "up", firm: true, headline: "x" } });
  assert.equal(surely(live.open).gapPct, 0, "during the session the open is known: no forecast gap");
});

test("30 Dec 2026: the replay follows the plan's own rule: a stock that opens beyond the trigger by half the risk is not chased", () => {
  const prev = /** @type {any} */ ({ h: 100, l: 96, c: 99 });
  const L = plansFor(prev, 3).long;
  const risk = L.entry - L.stop;
  const mk = (/** @type {[any, any, any, any, any][] | (string | number)[][]} */ rows) => rows.map(([hm, o, h, l, c]) => ({ t: `2026-11-13T${hm}:00+0530`, o, h, l, c, v: 1 }));
  // it opens 1.5 above the trigger (more than half the risk) and goes on to the target: no trade, not a win
  const ran = L.entry + 0.5 * risk + 0.5;
  assert.equal(play(mk([["09:15", ran, ran + 0.2, ran - 0.2, ran], ["09:30", ran, ran + 0.3, ran - 0.1, ran + 0.2], ["09:35", ran + 0.2, L.targets[0] + 1, ran, L.targets[0]]]), L, "long", 0.1, 1), null);
  // a +5% open used to come back as a "target" with a loss
  assert.equal(play(mk([["09:15", 104, 104.2, 103.8, 104], ["09:30", 103.9, 104, 103.6, 103.7], ["09:35", 103.7, 103.9, 103.5, 103.6]]), L, "long", 0.1, 1), null);
  // it opens just inside the limit: still a trade
  const near = L.entry + 0.4 * risk;
  const t = play(mk([["09:15", near, near + 0.1, near - 0.1, near], ["09:30", near, near + 0.1, near - 0.05, near], ["09:35", near, L.targets[0] + 0.5, near - 0.05, L.targets[0]]]), L, "long", 0.1, 1);
  assert.equal(surely(t).how, "target");
  // the mirror image for a short
  const S = plansFor(prev, 3).short;
  const fell = S.entry - 0.5 * (S.stop - S.entry) - 0.5;
  assert.equal(play(mk([["09:15", fell, fell + 0.2, fell - 0.2, fell], ["09:30", fell, fell + 0.1, fell - 0.3, fell - 0.2]]), S, "short", 0.1, 1), null);
});

test("30 Dec 2026: every price of a plan is on the step the stock trades in", () => {
  const { bandTick } = require("../market/ticks");
  const onStep = (/** @type {number} */ x) => Math.abs(x / bandTick(x) - Math.round(x / bandTick(x))) < 1e-6;
  for (const [h, l, c, dayR] of [[1625, 1605, 1618, 28], [7410, 7340, 7388, 120], [24900, 24600, 24770, 380], [612, 598, 606, 11], [182.4, 178.9, 181.2, 3.4]]) {
    const p = plansFor(/** @type {any} */ ({ h, l, c }), dayR);
    const all = [p.long.entry, p.long.stop, ...p.long.targets, p.short.entry, p.short.stop, ...p.short.targets];
    assert.ok(all.every(onStep), `${c}: ${all.filter((x) => !onStep(x)).join(", ")}`);
    assert.ok(p.long.stop < p.long.entry && p.long.targets[0] > p.long.entry && p.short.stop > p.short.entry && p.short.targets[0] < p.short.entry);
  }
  // a ₹2 stock: the entry, the stop and the targets used to come out as one price
  const low = plansFor(/** @type {any} */ ({ h: 2.06, l: 1.98, c: 2.03 }), 0.08);
  assert.ok(low.long.stop < low.long.entry && low.long.targets[0] > low.long.entry, JSON.stringify(low.long));
  assert.ok(low.long.riskPerShare > 0 && surely(low.long.rewardToRisk) > 0);
});

test("30 Dec 2026: once the session trades, the plan reads the open that happened, not the last close", () => {
  const { daily, bars } = world(/** @type {any} */ ({ n: 228, dayFn: trendUp }));
  const prev = daily[daily.length - 1];
  const before = buildIntradayPlan({ daily, bars5: bars.slice(-120 * 75) });
  assert.equal(surely(before.decision).kind, "long");
  assert.equal(surely(before.open).known, false);
  // 9:40 on the next session: it really opened 3% up, far through the long trigger
  const o = prev.c * 1.03;
  const today = { t: nextWeekday(prev.t), o, h: o * 1.002, l: o * 0.999, c: o * 1.001, v: 900000 };
  const live = buildIntradayPlan({ daily: [...daily, today], forming: true, marketOpen: true, bars5: bars.slice(-120 * 75) });
  assert.equal(surely(live.open).known, true);
  assert.ok(Math.abs(surely(surely(live.open).expected) - o) <= 0.5 && surely(live.open).low === surely(live.open).expected && surely(live.open).high === surely(live.open).expected); // within the price step
  assert.ok(Math.abs(surely(live.open).gapPct - 3) < 0.01);
  assert.match(surely(live.open).basis, /today's open was ₹/);
  assert.notEqual(surely(live.decision).kind, "long", "a trigger the stock opened far past is not a LONG call");
  assert.ok(surely(live.decision).against.some((x) => /Today's open \(₹[\d,.]+\) was already above the trigger/.test(x)), surely(live.decision).against.join(" | "));
  assert.ok(surely(live.ladder).some((x) => /** @type {any} */ (x)[0] === "Today's open" || x.label === "Today's open" || /** @type {import("./helpers/surely").With<typeof x, "name">} */ (x).name === "Today's open"), JSON.stringify(surely(live.ladder)[0]));
  // it opened where it closed: the plan stands as it was, and the open is still the real one
  const flat = buildIntradayPlan({ daily: [...daily, { ...today, o: prev.c, h: prev.c * 1.001, l: prev.c * 0.999, c: prev.c }], forming: true, marketOpen: true, bars5: bars.slice(-120 * 75) });
  assert.equal(surely(flat.decision).kind, "long");
  assert.equal(surely(flat.open).known, true);
  // no bar of today yet (the daily series ends yesterday): nothing is known, as before
  assert.equal(surely(buildIntradayPlan({ daily, marketOpen: true, bars5: bars.slice(-120 * 75) }).open).known, false);
});

test("a level against chance: the counts in words, and how often a coin does as well (30 Dec 2026)", () => {
  const { luck, besides, firstBreak } = require("../market/intraplan");
  assert.ok(Math.abs(luck(20, 30, 0.5) - 0.0494) < 1e-3);
  assert.ok(Math.abs(luck(14, 22, 0.5) - 0.1431) < 1e-3);
  assert.deepEqual([luck(0, 10, 0.3), luck(3, 10, 0), luck(10, 10, 1)], [1, 0, 1]);
  assert.equal(surely(besides(14, 22, 0.5, "held on")).text, "held on 14 of 22 days, a random level at this distance 11 of 22: too few days to tell");
  assert.equal(surely(besides(28, 44, 0.5, "held on")).text, "held on 28 of 44 days, a random level at this distance 22 of 44: better than chance");
  assert.equal(surely(besides(26, 44, 0.5, "held on")).text, "held on 26 of 44 days, a random level at this distance 22 of 44: no better than chance");
  const b = (/** @type {number} */ h, /** @type {number} */ l, c = 100) => ({ t: "2026-12-01T10:00:00+0530", o: 100, h, l, c });
  assert.deepEqual(firstBreak([b(103, 99), b(100, 99), b(102, 99), b(103, 97, 102.5)], 1, 101, 98), { side: "up", at: 2, held: true });
  assert.equal(firstBreak([b(103, 97), b(102, 97)], 1, 101, 98).side, null, "both sides in one bar: no clean break");
});

test("levels without meaning are called reliable on almost no stock (30 Dec 2026)", () => {
  let called = 0;
  for (let seed = 101; seed <= 125; seed += 1) {
    const { daily, bars } = world({ dayFn: noise, seed });
    const p = buildIntradayPlan({ daily, bars5: bars.slice(-120 * 75) });
    for (const s of [surely(p.record).lean.long, surely(p.record).lean.short, surely(p.record).both, surely(p.record).orb]) if (surely(s).verdict === "held up") called += 1;
    assert.ok(!surely(p.decision).proven);
  }
  assert.equal(called, 0);
});
