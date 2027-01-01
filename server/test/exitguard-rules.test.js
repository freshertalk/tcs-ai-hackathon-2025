"use strict";
// The Exit Guard's rules, with numbers (docs/architecture/25-exit-guard.md). Pure arithmetic: no broker, no clock, no network.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const R = require("../trading/exitguard-rules");
const { surely } = require("./helpers/surely");

const T0 = Date.parse("2026-12-07T04:30:00Z"); // Monday 10:00 AM IST
const LONG = { symbol: "SBIN", exchange: "NSE", product: "MIS", side: "long", qty: 100, avg: 1200, entryAt: T0 };
const SHORT = { ...LONG, side: "short" };

/** Thirty quiet one-minute bars before the entry, each ₹1 from high to low: R = ₹1. */
const quiet = (px = 1200, range = 1, v = 1000) => Array.from({ length: 30 }, (_, i) => ({ t: T0 - (30 - i) * 60000, o: px, h: px + range / 2, l: px - range / 2, c: px, v }));

/**
 * Feed a price path to the detector, one look at a time.
 * @param {any[][]} path [[secondsAfterEntry, lastPrice, extra?]…]
 * @returns every look's result, with its time and price
 * @param {{ symbol: string | undefined; exchange: string | undefined; product: string | undefined; side: string; qty: number; avg: number; entryAt: number | undefined; overnight?: number | undefined; entryBrokerage?: number | undefined; }} pos
 */
function play(pos, path, { settings = R.DEFAULTS, bars = quiet(), memory = null, base = {} } = {}) {
  let mem = memory;
  const out = [];
  for (const [sec, last, extra] of path) {
    const r = R.detect(pos, { now: T0 + sec * 1000, last, bid: R.onTick(last - 0.05), ask: R.onTick(last + 0.05), bars, ...base, ...(extra || {}) }, mem, settings);
    mem = /** @type {any} */ (r.memory);
    out.push({ sec, last, ...r });
  }
  return out;
}
/** A straight climb (or fall) from `a` to `b` over `secs` seconds, one look a second, starting at `from`. */
const line = (/** @type {number} */ from, /** @type {number} */ secs, /** @type {number} */ a, /** @type {number} */ b, /** @type {{ rsi: number; }} */ extra) => Array.from({ length: secs + 1 }, (_, i) => [from + i, R.onTick(a + ((b - a) * i) / secs), extra]);

/* ------------------------------------------------------------------ money */

test("the money of an exit: gross, every charge and the net, for a long and for a short", () => {
  const m = R.money(LONG, 1218.9);
  assert.equal(m.gross, 1890);
  assert.deepEqual(m.charges, { brokerage: 40, stt: 30.47, exchange: 7.43, sebi: 0.24, gst: 8.58, stamp: 3.6, dp: 0, total: 90.32 });
  assert.equal(m.net, 1799.68);
  const s = R.money(SHORT, 1181.1);
  assert.equal(s.gross, 1890, "a short earns when the price falls");
  assert.ok(s.charges.total > 85 && s.charges.total < 95);
  assert.equal(s.net, R.onTick(0) + Math.round((1890 - s.charges.total) * 100) / 100);
  // shares carried overnight in CNC pay delivery rates: far more tax, so a far higher floor
  const carried = { ...LONG, product: "CNC", overnight: 100 };
  assert.ok(R.money(carried, 1218.9).charges.total > 250);
  assert.ok(surely(R.floorOf(carried)) > surely(R.floorOf(LONG)) + 1.5);
});

test("the floor is the first tick that leaves a net profit after charges: above the average for a long, below it for a short", () => {
  const f = R.floorOf(LONG);
  assert.equal(f, 1200.9);
  assert.ok(R.money(LONG, f).net > 0);
  assert.ok(R.money(LONG, R.onTick(f - 0.05)).net <= 0, "one tick lower is no longer a profit");
  const g = R.floorOf(SHORT);
  assert.equal(g, 1199.1);
  assert.ok(R.money(SHORT, g).net > 0);
  assert.ok(R.money(SHORT, R.onTick(g + 0.05)).net <= 0);
  // every price is on the 5-paise tick
  for (const x of [f, g]) assert.equal(Math.round(x * 100) % 5, 0);
});

test("R, the band and the drift come from the stock's own one-minute range", () => {
  assert.equal(R.rangeOf(quiet(1200, 1), T0), 1);
  assert.equal(R.rangeOf(quiet(1200, 0.02), T0), 0.1, "never under two ticks");
  assert.equal(R.rangeOf([], T0, { unit: 5 }), 2, "without bars: the coach's trail unit / 2.5");
  assert.equal(R.rangeOf(quiet(1200, 30), T0, { avg: 1200 }), 6, "one wild stretch is capped at 0.5% of the price");
  assert.equal(R.bandOf(1, 1218.9), 0.25);
  assert.equal(R.bandOf(0.1, 1218.9), 0.1, "at least two ticks");
  assert.equal(R.bandOf(10, 1218.9), 0.6, "at most 0.05% of the price");
  assert.equal(R.driftOf(0.25, 1218.9), 1);
});

/* ------------------------------------------------------------------ the price */

test("the limit is the best bid for a long and the best offer for a short, inside the band and never past the floor", () => {
  const o = { floor: 1200.9, band: 0.25 };
  assert.deepEqual(R.priceFor(LONG, { bid: 1218.9, ask: 1219 }, o), { ok: true, limit: 1218.9, touch: 1218.9, anchor: 1218.9, worst: 1218.65, swept: false });
  const s = R.priceFor(SHORT, { bid: 1181, ask: 1181.1 }, { floor: 1199.1, band: 0.25 });
  assert.deepEqual(s, { ok: true, limit: 1181.1, touch: 1181.1, anchor: 1181.1, worst: 1181.35, swept: false });
  // the top of the book is too small for 100 shares: the limit is the level that completes them, but no further than the band
  const deep = R.priceFor(LONG, { bid: 1218.9, ask: 1219 }, { ...o, depth: { b: [[1218.9, 40], [1218.85, 30], [1218.8, 100]], a: [] } });
  assert.equal(/** @type {import("./helpers/surely").Having<typeof deep, "limit">} */ (deep).limit, 1218.8);
  assert.equal(/** @type {import("./helpers/surely").Having<typeof deep, "swept">} */ (deep).swept, true);
  const thin = R.priceFor(LONG, { bid: 1218.9, ask: 1219 }, { ...o, depth: { b: [[1218.9, 10], [1218.4, 10], [1217, 500]], a: [] } });
  assert.equal(/** @type {import("./helpers/surely").Having<typeof thin, "limit">} */ (thin).limit, 1218.9, "the next level is outside the band: it is not taken, the order waits at the best bid");
  assert.equal(/** @type {import("./helpers/surely").Having<typeof thin, "swept">} */ (thin).swept, false);
  // every price it returns is one the book itself quotes — so a stock that trades in 1-paisa or 10-paise steps is priced right
  assert.equal(/** @type {import("./helpers/surely").With<ReturnType<typeof R.priceFor>, "limit">} */ (R.priceFor({ ...LONG, avg: 240, qty: 500 }, { bid: 245.37, ask: 245.38 }, { floor: 240.3, band: 0.12, depth: { b: [[245.37, 100], [245.36, 200], [245.33, 900]], a: [] } })).limit, 245.33);
  assert.equal(/** @type {import("./helpers/surely").With<ReturnType<typeof R.priceFor>, "limit">} */ (R.priceFor({ ...SHORT, avg: 3000 }, { bid: 2950.2, ask: 2950.3 }, { floor: 2997, band: 0.7, depth: { b: [], a: [[2950.3, 20], [2950.4, 30], [2950.6, 500]] } })).limit, 2950.6);
  // after approval the band is measured from the approved price (the anchor), not from wherever the price has gone
  assert.equal(/** @type {import("./helpers/surely").With<ReturnType<typeof R.priceFor>, "limit">} */ (R.priceFor(LONG, { bid: 1218.7, ask: 1218.8 }, { ...o, anchor: 1218.9 })).limit, 1218.7);
  assert.deepEqual(R.priceFor(LONG, { bid: 1218.6, ask: 1218.7 }, { ...o, anchor: 1218.9 }), { ok: false, reason: "out_of_band", touch: 1218.6, worst: 1218.65 });
  assert.equal(/** @type {import("./helpers/surely").With<ReturnType<typeof R.priceFor>, "reason">} */ (R.priceFor(SHORT, { bid: 1181.4, ask: 1181.5 }, { floor: 1199.1, band: 0.25, anchor: 1181.1 })).reason, "out_of_band");
});

test("an exit that would not be a net profit is never priced", () => {
  assert.equal(/** @type {import("./helpers/surely").With<ReturnType<typeof R.priceFor>, "reason">} */ (R.priceFor(LONG, { bid: 1200.85, ask: 1200.9 }, { floor: 1200.9, band: 0.25 })).reason, "below_floor");
  assert.equal(/** @type {import("./helpers/surely").With<ReturnType<typeof R.priceFor>, "reason">} */ (R.priceFor(SHORT, { bid: 1199.1, ask: 1199.15 }, { floor: 1199.1, band: 0.25 })).reason, "below_floor");
  assert.equal(/** @type {import("./helpers/surely").With<ReturnType<typeof R.priceFor>, "reason">} */ (R.priceFor(LONG, { bid: null, ask: 1219 }, { floor: 1200.9, band: 0.25 })).reason, "no_quote");
  // at the floor itself it is still a profit, and the band cannot push the limit under it
  const edge = R.priceFor(LONG, { bid: 1201, ask: 1201.05 }, { floor: 1200.9, band: 0.25, depth: { b: [[1201, 5], [1200.5, 500]], a: [] } });
  assert.equal(/** @type {import("./helpers/surely").Having<typeof edge, "limit">} */ (edge).limit, 1201, "the level under the floor is not taken");
  assert.equal(edge.worst, 1200.9);
});

/* ------------------------------------------------------------------ the detector */

test("LONG — the owner's example: bought at 1,200, up to 1,220, then 1,219… the guard speaks near 1,218.50, not on the way up", () => {
  const rsiUp = { rsi: 76 };
  const rsiDown = { rsi: 70 };
  const looks = play(LONG, [
    ...line(0, 1200, 1200, 1220, rsiUp), // twenty minutes up: gradual, not a spike
    [1201, 1219.6, rsiDown],
    [1202, 1219.3, rsiDown],
    [1203, 1219.0, rsiDown],
    [1204, 1218.8, rsiDown],
    [1205, 1218.5, rsiDown], // the pullback reaches what is needed (₹1.50 = 7.5% of the ₹20 run)
    [1206, 1218.45, rsiDown],
    [1207, 1218.4, rsiDown], // held for three looks and two seconds
    [1208, 1218.35, rsiDown],
  ]);
  const fired = looks.filter((l) => l.fire);
  assert.ok(fired.length >= 1);
  const first = fired[0];
  assert.equal(looks.slice(0, 1201).some((l) => l.fire), false, "nothing while the price is still rising");
  assert.equal(first.sec, 1207);
  assert.equal(first.best, 1220);
  assert.equal(first.run, 20);
  assert.equal(first.need, 1.5);
  assert.equal(first.spike, false);
  assert.equal(first.mode, "turn");
  assert.deepEqual(first.checks.map((c) => c.key), ["prints", "rsi"]);
  assert.equal(surely(first.exit).price, 1218.35, "priced at the live bid");
  assert.ok(surely(first.exit).net > 1700);
  assert.match(first.reasons[0], /ran ₹20\.00 a share in your favour to ₹1,220\.00 at 10:19:59 AM and has come back ₹1\.60 to ₹1,218\.40/);
  assert.match(first.reasons.join(" "), /RSI was stretched at 76 near the high and has turned down to 70/);
  // 1,219.60 and 1,219.00 were not enough of a pullback
  assert.equal(surely(looks.find((l) => l.sec === 1203)).held, false);
});

test("SHORT — the mirror: sold at 1,200, down to 1,180, then 1,181, 1,182… the guard speaks near 1,181.50", () => {
  const looks = play(SHORT, [...line(0, 1200, 1200, 1180, { rsi: 24 }), [1201, 1180.4, { rsi: 30 }], [1202, 1180.8, { rsi: 30 }], [1203, 1181.2, { rsi: 30 }], [1204, 1181.5, { rsi: 30 }], [1205, 1181.55, { rsi: 30 }], [1206, 1181.6, { rsi: 30 }], [1207, 1181.7, { rsi: 30 }]]);
  const first = looks.find((l) => l.fire);
  assert.ok(first, "it fires");
  assert.equal(first.sec, 1206);
  assert.equal(first.best, 1180);
  assert.equal(first.run, 20);
  assert.equal(first.need, 1.5);
  assert.deepEqual(first.checks.map((c) => c.key), ["prints", "rsi"]);
  assert.equal(surely(first.exit).price, 1181.65, "a short is bought back at the live offer");
  assert.ok(surely(first.exit).net > 1700);
  assert.match(first.reasons.join(" "), /higher: .*RSI was stretched at 24 near the low and has turned up to 30/);
});

test("it does not arm on a small move, and a single stray print is not a turn", () => {
  // up ₹3 only (0.25%): not worth a popup whatever it does next
  const small = play(LONG, [...line(0, 300, 1200, 1203, { rsi: 75 }), ...line(301, 20, 1202.9, 1201, { rsi: 60 })]);
  assert.equal(small.some((l) => l.armed), false);
  assert.equal(small.some((l) => l.fire), false);
  // a real run, then ONE low print and straight back to the high
  const stray = play(LONG, [...line(0, 1200, 1200, 1220, { rsi: 76 }), [1201, 1218.2, { rsi: 70 }], [1202, 1219.9, { rsi: 70 }], [1203, 1219.95, { rsi: 70 }], [1204, 1219.9, { rsi: 70 }]]);
  assert.equal(stray.some((l) => l.fire), false);
  assert.equal(stray[stray.length - 1].memory.holdN, 0, "the count starts again once the price is back");
});

test("a pullback with no evidence waits; one third of the run given back needs none", () => {
  // the price drifts sideways-down with no confirmation at all (the same price repeated, then small steps up and down)
  const flat = { rsi: 55 };
  const drift = [];
  let t = 1201;
  for (const px of [1219.0, 1218.4, 1218.6, 1218.3, 1218.5, 1218.2, 1218.4, 1218.1, 1218.3]) drift.push([(t += 1), px, flat]);
  const looks = play(LONG, [...line(0, 1200, 1200, 1220, flat), ...drift]);
  assert.equal(looks.some((l) => l.fire), false, "pullback of ₹1.50+ but under two confirmations: no popup yet");
  // …and on down to 1,213.30 (a third of ₹20 is ₹6.67): now it speaks on the pullback alone
  const more = [];
  for (const px of [1216.0, 1215.2, 1215.6, 1214.1, 1214.6, 1213.3, 1213.5, 1213.2, 1213.4, 1213.1]) more.push([(t += 1), px, flat]);
  const deeper = play(LONG, [...line(0, 1200, 1200, 1220, flat), ...drift, ...more]);
  const first = deeper.find((l) => l.fire);
  assert.ok(first);
  assert.equal(first.hard, true);
  assert.equal(first.mode, "giveback");
  assert.ok(first.givebackPct >= 33);
  assert.match(first.reasons.join(" "), /% of the best profit has been given back/);
});

test("a sudden jump is watched more tightly than a slow climb", () => {
  // twenty minutes flat at 1,205, then 1,205 → 1,220 in ninety seconds
  const jump = [...line(0, 1200, 1205, 1205, { rsi: 60 }), ...line(1201, 90, 1205, 1220, { rsi: 82 })];
  const turn = [[1292, 1219.7, { rsi: 74 }], [1293, 1219.4, { rsi: 74 }], [1294, 1219.1, { rsi: 74 }], [1295, 1219.05, { rsi: 74 }], [1296, 1219.0, { rsi: 74 }], [1297, 1218.95, { rsi: 74 }]];
  const looks = play(LONG, [...jump, ...turn]);
  const first = looks.find((l) => l.fire);
  assert.ok(first, "fires on the smaller pullback");
  assert.equal(first.spike, true);
  assert.equal(first.mode, "spike");
  assert.equal(first.need, 0.9, "0.6 of the usual ₹1.50");
  assert.ok(first.last >= 1218.95);
  assert.match(first.reasons.join(" "), /sudden jump/);
  // the same turn after a slow climb needs the full ₹1.50, so it has not fired yet at 1,218.95
  const slow = play(LONG, [...line(0, 1200, 1200, 1220, { rsi: 82 }), ...turn.map((/** @type {any} */ [s, p, e]) => [s - 91, p, e])]);
  assert.equal(slow.some((l) => l.fire), false);
});

test("the order book, the trades, the minute's volume, a broken minute and the coach each count as evidence", () => {
  const bars = [...quiet(), { t: T0 + 19 * 60000, o: 1217, h: 1220, l: 1216.8, c: 1218.2, v: 5200 }, { t: T0 + 20 * 60000, o: 1218.2, h: 1218.6, l: 1217.9, c: 1218, v: 900 }];
  const up = line(0, 1190, 1200, 1220, { rsi: 60 }); // the high is made at 10:19:50, inside the heavy minute
  const after = { rsi: 60, flow: { pressure: -44, deltaRatio60Pct: -31 }, coach: { state: "tighten", word: "Tighten", pressure: 58 } };
  const looks = play(LONG, [...up, [1262, 1217.8, after], [1263, 1217.8, after], [1264, 1217.8, after], [1265, 1217.8, after]], { bars });
  const first = looks.find((l) => l.fire);
  assert.ok(first);
  assert.deepEqual(first.checks.map((c) => c.key), ["book", "trades", "climax", "break", "coach"]);
  assert.match(first.reasons.join(" "), /sellers pressing \(-44\)/);
  assert.match(first.reasons.join(" "), /5\.2 times the usual volume/);
  assert.match(first.reasons.join(" "), /broken the low of the last finished minute \(₹1,217\.90\)/);
  assert.match(first.reasons.join(" "), /exit coach agrees: Tighten \(exit pressure 58 of 100\)/);
  // for a short the same book reading is on its side, so it is not evidence
  const shortLooks = play(SHORT, [...line(0, 1190, 1200, 1180, { rsi: 50 }), [1262, 1182, { rsi: 50, flow: { pressure: -44, deltaRatio60Pct: -31 } }]]);
  assert.equal(shortLooks[shortLooks.length - 1].checks.some((c) => c.key === "book" || c.key === "trades"), false);
});

test("Early speaks sooner than Balanced, Patient later", () => {
  const turn = [[1201, 1219.6], [1202, 1219.3], [1203, 1219.0], [1204, 1218.95], [1205, 1218.9], [1206, 1218.85], [1207, 1218.4], [1208, 1218.35], [1209, 1218.3], [1210, 1217.5], [1211, 1217.45], [1212, 1217.4], [1213, 1217.35]].map(([s, p]) => [s, p, { rsi: 70, flow: { pressure: -40 } }]);
  const pathOf = () => [...line(0, 1200, 1200, 1220, { rsi: 76 }), ...turn];
  const at = (/** @type {string} */ sensitivity) => (play(LONG, pathOf(), { settings: { ...R.DEFAULTS, sensitivity } }).find((l) => l.fire) || {}).sec;
  assert.equal(at("early"), 1205, "needs ₹1.00 and one confirmation");
  assert.equal(at("balanced"), 1209, "needs ₹1.50 and two");
  assert.equal(at("patient"), 1212, "needs ₹2.40 and three");
});

test("it stays silent when the exit is no longer a profit, is too small to matter, or was just refused", () => {
  // a ₹6 run on 5 shares: the turn is real but the net profit is a few rupees
  const tiny = { ...LONG, qty: 5 };
  const path = [...line(0, 600, 1200, 1206, { rsi: 76 }), ...[1205.4, 1205.1, 1204.8, 1204.75, 1204.7, 1204.65].map((p, i) => [601 + i, p, { rsi: 70 }])];
  const small = play(tiny, path);
  assert.equal(small.some((l) => l.fire), false);
  assert.equal(small[small.length - 1].blocked, "too_small");
  assert.ok(play(tiny, path, { settings: { ...R.DEFAULTS, minProfit: 0 } }).some((l) => l.fire), "with no minimum it would speak");
  // "Not now": silent until the time is up…
  const before = play(LONG, [...line(0, 1200, 1200, 1220, { rsi: 76 }), [1201, 1219.6, { rsi: 70 }], [1202, 1219.3, { rsi: 70 }], [1203, 1218.5, { rsi: 70 }], [1204, 1218.45, { rsi: 70 }], [1205, 1218.4, { rsi: 70 }]]);
  const fired = before.find((l) => l.fire);
  const muted = { ...surely(fired).memory, mutedUntil: T0 + 1205 * 1000 + 180000, mutedBest: surely(fired).best };
  const quietAfter = play(LONG, [[1206, 1218.3, { rsi: 70 }], [1207, 1218.2, { rsi: 70 }], [1208, 1218.1, { rsi: 70 }]], /** @type {any} */ ({ memory: muted }));
  assert.equal(quietAfter.some((l) => l.fire), false);
  assert.equal(quietAfter[2].blocked, "muted");
  // …or until the price makes a new best: then the next turn is a new question
  const again = play(LONG, [[1206, 1220.2, { rsi: 78 }], [1207, 1220.4, { rsi: 78 }]], /** @type {any} */ ({ memory: muted }));
  assert.equal(again[1].memory.mutedUntil, 0);
  // the whole profit is gone: the guard stands down (the coach's stop is in charge of losses)
  const gone = play(LONG, [...line(0, 1200, 1200, 1220, { rsi: 76 }), ...line(1201, 60, 1219, 1200.5, { rsi: 40 })], { settings: { ...R.DEFAULTS, minProfit: 0 } });
  assert.equal(gone[gone.length - 1].fire, false);
  assert.equal(gone[gone.length - 1].blocked, "not_a_profit");
});

test("the coach's own peak seeds the best, so a restart does not forget the high", () => {
  const looks = play(LONG, [[1500, 1218.9, { peak: { price: 1220, at: T0 + 1200000 } }]]);
  assert.equal(looks[0].best, 1220);
  assert.equal(looks[0].bestAt, T0 + 1200000);
  assert.equal(looks[0].run, 20);
});

/* ------------------------------------------------------------------ settings, outcome, safety */

test("settings are kept inside their limits", () => {
  assert.deepEqual(R.cleanSettings({}), R.DEFAULTS);
  const s = R.cleanSettings(/** @type {any} */ ({ enabled: false, sensitivity: "patient", minProfit: "1000", approveSecs: 5, snoozeMins: 999, sound: false, hack: 1 }));
  assert.deepEqual(s, { enabled: false, sensitivity: "patient", minProfit: 1000, approveSecs: 30, snoozeMins: 30, sound: false });
  assert.equal(R.cleanSettings({ sensitivity: "wild", minProfit: "abc" }).sensitivity, "balanced");
  assert.equal(R.cleanSettings({ minProfit: -5 }).minProfit, 0);
});

test("afterwards: was the exit better than waiting?", () => {
  const end = T0 + 21 * 60000;
  const down = Array.from({ length: 16 }, (_, i) => ({ t: end + i * 60000, o: 1218 - i * 0.4, h: 1218.2 - i * 0.4, l: 1217.6 - i * 0.4, c: 1217.8 - i * 0.4 }));
  const o = R.outcomeOf(LONG, 1218.9, end, down);
  assert.equal(surely(o).verdict, "exit-better");
  assert.equal(surely(o).after15, 1211.8);
  assert.equal(surely(o).saved, 710);
  const up = down.map((b, i) => ({ ...b, h: 1219 + i * 0.5, c: 1218.9 + i * 0.5, l: 1218.5 + i * 0.5 }));
  const w = R.outcomeOf(LONG, 1218.9, end, up);
  assert.equal(surely(w).verdict, "wait-better");
  assert.ok(surely(surely(w).saved) < 0 && surely(w).missed > 0);
  assert.equal(surely(R.outcomeOf(SHORT, 1181.1, end, up.map((b) => ({ ...b, h: b.h - 37, l: b.l - 37, c: b.c - 37 })))).verdict, "exit-better", "for a short a rising price proves the exit right");
  assert.equal(R.outcomeOf(LONG, 1218.9, end, []), null);
});

test("the rules file cannot reach the broker, a clock or the network", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "trading", "exitguard-rules.js"), "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(src, /require\(["']\.\/(service|broker)["']\)|fetch\(|setInterval|setTimeout|Date\.now\(\)|\/orders|KiteBroker/);
});

/* ------------------------------------------------------------------ the loss side (27 Dec 2026) */

const SHIELD = /** @type {any} */ ({ on: true, tradeCap: 5000, lock: null, stop: null, stopSide: null });
const lookAt = (/** @type {number} */ px, patch = {}) => ({ now: T0 + 60000, last: px, bid: px - 0.05, ask: px + 0.05, coach: { state: "hold" }, ...patch });
/** The same reading three times, a second apart: the answer once it has held. */
const held = (/** @type {{ symbol: string | undefined; exchange: string | undefined; product: string | undefined; side: string; qty: number; avg: number; entryAt: number | undefined; overnight?: number | undefined; entryBrokerage?: number | undefined; }} */ pos, /** @type {number} */ px, /** @type {R.Shield | null} */ shield, patch = {}) => {
  let mem = null;
  let out = null;
  for (let i = 0; i < 3; i += 1) {
    out = R.protect(pos, lookAt(px, { ...patch, now: T0 + 60000 + i * 1000 }), shield, surely(mem));
    mem = out.memory;
  }
  return out;
};

test("protect: nothing without the shield, in profit, or inside the limit", () => {
  assert.equal(surely(held(LONG, 1100, null)).fire, false);
  assert.equal(surely(held(LONG, 1100, /** @type {any} */ ({ on: false }))).fire, false);
  assert.equal(surely(held(LONG, 1230, SHIELD)).fire, false, "a position in profit is the Exit Guard's own business");
  const inside = held(LONG, 1160, SHIELD);
  assert.equal(surely(inside).fire, false);
  assert.ok(surely(inside).loss > 4000 && surely(inside).loss < 5000, "the loss is still reported");
});

test("protect: the limit for one trade, measured after charges at the price the exit would get", () => {
  const g = held(LONG, 1150.5, SHIELD); // the bid is 1,150.45: 4,955 before charges, over 5,000 after them
  assert.equal(surely(g).fire, true);
  assert.equal(surely(g).rule, "cap");
  assert.ok(surely(g).loss >= 5000);
  const short = held(SHORT, 1249.5, SHIELD);
  assert.equal(surely(short).rule, "cap");
});

test("protect: the same rule must hold on two looks a second and a half apart", () => {
  const a = R.protect(LONG, lookAt(1149), SHIELD, /** @type {any} */ (null));
  assert.deepEqual([a.breach, a.fire], [true, false]);
  const b = R.protect(LONG, lookAt(1149, { now: T0 + 60500 }), SHIELD, a.memory);
  assert.equal(b.fire, false, "two looks, but only half a second");
  const c = R.protect(LONG, lookAt(1149, { now: T0 + 61600 }), SHIELD, b.memory);
  assert.equal(c.fire, true);
  // a look back inside the limit starts the count again
  const d = R.protect(LONG, lookAt(1165, { now: T0 + 62000 }), SHIELD, c.memory);
  assert.deepEqual([d.breach, d.memory.holdN], [false, 0]);
});

test("protect: the named stop counts only for the side it was named for, and only once the price is there", () => {
  const stop = /** @type {any} */ ({ ...SHIELD, stop: 1190, stopSide: "BUY" });
  assert.equal(surely(held(LONG, 1191, stop)).fire, false);
  const g = held(LONG, 1190, stop);
  assert.deepEqual([surely(g).fire, surely(g).rule], [true, "stop"]);
  assert.equal(surely(held(SHORT, 1205, stop)).fire, false, "a stop named for a long says nothing about a short");
  const shortStop = /** @type {any} */ ({ ...SHIELD, stop: 1210, stopSide: "SELL" });
  assert.equal(surely(held(SHORT, 1210, shortStop)).rule, "stop");
});

test("protect: a locked day offers every losing position; the exit reading needs a real loss", () => {
  const lock = /** @type {any} */ ({ ...SHIELD, lock: { kind: "day", reason: "Today's loss (₹10,200) reached your limit for one day." } });
  const g = held(LONG, 1197, lock);
  assert.deepEqual([surely(g).fire, surely(g).rule], [true, "day"]);
  assert.match(surely(g).reasons[0], /reached your limit for one day\. This position is losing/);
  const coach = { coach: { state: "exit-now", reasons: ["Below VWAP and the opening range low.", "Sellers lead.", "A third reason."] } };
  assert.equal(surely(held(LONG, 1192, SHIELD, coach)).fire, false, "about ₹800 down: under a quarter of the limit");
  const c = held(LONG, 1185, SHIELD, coach);
  assert.deepEqual([surely(c).fire, surely(c).rule, surely(c).reasons.length], [true, "coach", 3]);
  // with no limit known, the reading still needs at least ₹250 of loss
  assert.equal(surely(held(LONG, 1199, /** @type {any} */ ({ ...SHIELD, tradeCap: null }), coach)).fire, false);
  assert.equal(surely(held(LONG, 1196, /** @type {any} */ ({ ...SHIELD, tradeCap: null }), coach)).fire, true);
});

test("protect: a snoozed position is not asked about again until the snooze ends", () => {
  const first = held(LONG, 1149, SHIELD);
  const muted = R.protect(LONG, lookAt(1148, { now: T0 + 70000 }), SHIELD, { ...surely(first).memory, mutedUntil: T0 + 200000 });
  assert.deepEqual([muted.breach, muted.fire], [true, false]);
  const later = R.protect(LONG, lookAt(1148, { now: T0 + 200001 }), SHIELD, muted.memory);
  assert.equal(later.fire, true);
});

test("protect: the band is wider than a profit exit's, and there is no floor", () => {
  assert.equal(R.protectBand(1, 1200), 0.75);
  assert.equal(R.protectBand(40, 1200), 1.8, "at most 0.15% of the price");
  assert.equal(R.protectBand(0, 100), 0.2, "at least four ticks");
  const px = R.priceFor(LONG, { bid: 1148.95, ask: 1149.05 }, { floor: R.protectFloor(LONG), band: 0.75 });
  assert.deepEqual([px.ok, /** @type {import("./helpers/surely").Having<typeof px, "limit">} */ (px).limit], [true, 1148.95]);
  const sh = R.priceFor(SHORT, { bid: 1251.95, ask: 1252.05 }, { floor: R.protectFloor(SHORT), band: 0.75 });
  assert.deepEqual([sh.ok, /** @type {import("./helpers/surely").Having<typeof sh, "limit">} */ (sh).limit], [true, 1252.05]);
});

test("protect: each Not now doubles the wait (3, 6, 12 … at most 30 minutes); no answer 1, 2, 4 … at most 15", () => {
  const min = (/** @type {R.Mem | null | undefined} */ mem, /** @type {string} */ state) => R.protectQuiet(mem, state, 3).ms / 60000;
  assert.deepEqual([0, 1, 2, 3, 4, 9].map((nos) => min(/** @type {any} */ ({ nos }), "dismissed")), [3, 6, 12, 24, 30, 30]);
  assert.deepEqual([0, 1, 2, 3, 4, 9].map((unanswered) => min(/** @type {any} */ ({ unanswered }), "expired")), [1, 2, 4, 8, 15, 15]);
  // each kind of ending counts its own
  assert.deepEqual(R.protectQuiet(/** @type {any} */ ({ nos: 1, unanswered: 2 }), "dismissed", 3), { ms: 360000, nos: 2, unanswered: 2 });
  assert.deepEqual(R.protectQuiet(/** @type {any} */ ({ nos: 1, unanswered: 2 }), "expired", 3), { ms: 240000, nos: 1, unanswered: 3 });
  // a proposal withdrawn because the loss came back inside the limit leaves no wait at all
  assert.deepEqual(R.protectQuiet(/** @type {any} */ ({ nos: 2 }), "withdrawn", 3), { ms: 0, nos: 2, unanswered: 0 });
  assert.equal(R.protectQuiet(null, "filled", 3).ms, 15000);
});

test("protect: inside a wait, a loss that has grown by half the limit for one trade is asked about at once", () => {
  assert.equal(R.protectStep(5000, 5192), 2500);
  assert.equal(R.protectStep(null, 800), 400, "no limit for one trade: half of the loss it was left at");
  const first = held(LONG, 1149, SHIELD);
  const mem = { ...surely(first).memory, mutedUntil: T0 + 30 * 60000, lossAtMute: surely(first).loss, nos: 1 };
  // a little worse: still left alone
  const worse = R.protect(LONG, lookAt(1140, { now: T0 + 70000 }), SHIELD, mem);
  assert.deepEqual([worse.breach, worse.fire], [true, false]);
  // another ₹2,500 down (about 25 rupees a share on 100): asked now, and the reason says why
  const grown = R.protect(LONG, lookAt(1123, { now: T0 + 71000 }), SHIELD, worse.memory);
  assert.equal(grown.fire, true);
  assert.match(grown.reasons[grown.reasons.length - 1], /^The loss has grown from ₹[\d,.]+ to ₹[\d,.]+ since you were last asked\.$/);
  // with nothing recorded at the mute (an older memory) the wait simply holds
  const old = R.protect(LONG, lookAt(1100, { now: T0 + 72000 }), SHIELD, { ...surely(first).memory, mutedUntil: T0 + 30 * 60000 });
  assert.equal(old.fire, false);
});
