"use strict";
// The Execution Lab (server/analysis/lab.js): trades replayed on 1-minute bars — MFE/MAE, the share
// kept, the entry context, what other exits would have made, behaviour flags, the score, a period.

const test = require("node:test");
const assert = require("node:assert/strict");
const { labDay, labRange, simulate, vwapAt, RULES } = require("../analysis/lab");
const { surely } = require("./helpers/surely");

const D = "2026-11-13";
const at = (/** @type {string} */ hhmm) => Date.parse(`${D}T${hhmm}:00+05:30`);
// a day that rises from 100 to 103 by 11:00, then falls back to 101 by 15:15 (1-minute bars)
function dayBars() {
  const out = [];
  for (let t = at("09:15"); t <= at("15:29"); t += 60000) {
    const m = (t - at("09:15")) / 60000;
    const px = m <= 105 ? 100 + (3 * m) / 105 : 103 - (2 * (m - 105)) / (360 - 105);
    out.push({ t, o: px, h: px + 0.05, l: px - 0.05, c: px, v: 1000 });
  }
  return out;
}
const trip = (/** @type {{ key: any; side: any; in: any; out: any; e: any; x: any; ch?: any; }} */ o) => ({ key: o.key || `${o.side}-${o.in}`, symbol: "SBIN", side: o.side, entryAt: at(o.in), exitAt: at(o.out), entryAvg: o.e, exitAvg: o.x, maxQty: 100, pnl: (o.side === "long" ? o.x - o.e : o.e - o.x) * 100, charges: o.ch ?? 20, net: (o.side === "long" ? o.x - o.e : o.e - o.x) * 100 - (o.ch ?? 20), intraday: true });

test("vwap and one exit rule on the bars", () => {
  const bars = dayBars();
  const vw = vwapAt(bars, at("10:00"));
  assert.ok(surely(vw) > 100 && surely(vw) < 102);
  const t = /** @type {any} */ ({ side: "long", entryAt: at("09:30"), entryAvg: 100.43, qty: 100 });
  const fixed = simulate(surely(RULES.find((r) => r.id === "fixed")), t, bars, D);
  assert.equal(surely(fixed).how, "target", "the 1% target is reached on the way up");
  assert.ok(Math.abs(surely(fixed).exit - 100.43 * 1.01) < 0.01);
  const close = simulate(surely(RULES.find((r) => r.id === "close")), t, bars, D);
  assert.equal(surely(close).how, "time");
  const trail = simulate(surely(RULES.find((r) => r.id === "trail")), t, bars, D);
  assert.equal(surely(trail).how, "trail");
  assert.ok(surely(trail).exit > 102 && surely(trail).exit < 103, "the trail rides the rise and leaves on the turn");
});

test("a day replayed: share kept, the move after the exit, the context, what-ifs, flags and the score", () => {
  const bars = dayBars();
  const trips = [
    trip({ key: "a", side: "long", in: "09:30", out: "09:45", e: 100.43, x: 100.86 }), // a small win, cut early
    trip({ key: "b", side: "short", in: "10:00", out: "10:20", e: 101.29, x: 101.86 }), // a short against the rise: a loss
    trip({ key: "c", side: "long", in: "10:25", out: "10:40", e: 102.0, x: 102.3 }), // in 5 minutes after the loss: revenge
  ];
  const lab = labDay({ date: D, trips: /** @type {any} */ (trips), bars: { SBIN: bars }, limits: { stop: 1000, target: 3000 } });
  assert.equal(lab.summary.trades, 3);
  assert.equal(lab.summary.replayed, 3);
  const a = lab.trades.find((t) => t.key === "a");
  assert.ok(surely(surely(surely(a).read).mfe) > surely(a).pnl, "it went further for you than you kept");
  assert.ok(surely(surely(surely(a).read).capture) < 100);
  assert.ok(surely(surely(surely(a).read).ranOn) > 0, "the price ran on after the exit");
  assert.equal(surely(surely(surely(a).read).vwap) > 0, true);
  const b = lab.trades.find((t) => t.key === "b");
  assert.ok(surely(b).flags.includes("againstVwap") === false || surely(surely(b).read).vsVwapPct !== null);
  assert.ok(surely(b).net < 0);
  const c = lab.trades.find((t) => t.key === "c");
  assert.ok(surely(c).flags.includes("revenge"), "in within 10 minutes of a loss");
  assert.ok(lab.flags.some((f) => f.id === "revenge" && f.count === 1));
  // every rule replayed on the same entries, compared with your exits
  assert.deepEqual(lab.rules.map((r) => r.id), RULES.map((r) => r.id));
  assert.equal(lab.rules[0].vsActual, 0);
  assert.ok(lab.best && lab.best.id !== "actual");
  assert.ok(surely(lab.summary.score) >= 0 && surely(lab.summary.score) <= 100);
  assert.ok(["Disciplined", "Mixed", "Leaky"].includes(lab.summary.label));
});

test("after the daily stop, over-trading, overnight trades and missing bars", () => {
  const bars = dayBars();
  // seven trades in a row, entered an hour apart, each closed before the next
  const seq = [0, 1, 2, 3, 4, 5, 6].map((i) => {
    const h = 9 + i;
    const pad = (/** @type {number} */ n) => String(n).padStart(2, "0");
    return trip({ key: `s${i}`, side: "long", in: `${pad(h)}:20`, out: `${pad(h)}:50`, e: 102, x: 101 });
  });
  const lab = labDay(/** @type {any} */ ({ date: D, trips: seq, bars: { SBIN: bars }, limits: { stop: 150, target: 5000 } }));
  assert.ok(lab.trades[6].flags.includes("overtrading"), "beyond the sixth trade");
  assert.ok(lab.trades[2].flags.includes("afterStop"), "after two losses of ₹120 each the ₹150 stop was passed");
  const overnight = labDay(/** @type {any} */ ({ date: D, trips: [{ ...trip({ key: "o", side: "long", in: "10:00", out: "11:00", e: 101, x: 102 }), entryAt: Date.parse("2026-11-12T10:00:00+05:30") }], bars: { SBIN: bars } }));
  assert.equal(overnight.trades[0].intraday, false);
  assert.ok(overnight.notes.some((n) => /overnight/.test(n)));
  const noBars = labDay(/** @type {any} */ ({ date: D, trips: [trip({ key: "n", side: "long", in: "10:00", out: "10:30", e: 101, x: 102 })], bars: {} }));
  assert.equal(noBars.summary.replayed, 0);
  assert.ok(noBars.notes.some((n) => /1-minute bars could not be read/.test(n)));
});

test("a period: the best exit rule on your own entries, what each habit cost, by hour, and the lessons", () => {
  const bars = dayBars();
  const days = [0, 1, 2].map(() =>
    labDay(/** @type {any} */ ({
      date: D,
      trips: [trip({ key: "a", side: "long", in: "09:30", out: "09:40", e: 100.43, x: 100.6 }), trip({ key: "b", side: "short", in: "10:00", out: "10:30", e: 101.29, x: 102.0 }), trip({ key: "c", side: "long", in: "10:35", out: "10:45", e: 102.1, x: 102.2 })],
      bars: { SBIN: bars },
    }))
  );
  const r = labRange(days);
  assert.equal(r.days, 3);
  assert.equal(r.summary.trades, 9);
  assert.ok(r.best);
  assert.ok(r.byHour.some((h) => h.hour === 10));
  assert.ok(r.flags.some((f) => f.id === "revenge" && f.count === 3));
  assert.ok(r.lessons.length >= 1);
  assert.ok(r.lessons.some((l) => /Revenge trade|would have made|kept/.test(l)));
});

test("28 Dec 2026: an exit rule is compared on the trades it could replay, and advice waits for proof over days", () => {
  const day = (/** @type {number} */ i) => `2026-10-${String(i + 1).padStart(2, "0")}`;
  const mk = (/** @type {number} */ n, /** @type {(...args: any[]) => any} */ gap, other = 0) =>
    Array.from({ length: n }, (_, i) => {
      const at = Date.parse(`${day(i)}T10:00:00+05:30`);
      const t = (/** @type {string} */ k, /** @type {{ close?: { net: any; } | { net: any; }; }} */ whatIf) => ({ key: `${i}${k}`, symbol: "SBIN", side: "long", entryAt: at, exitAt: at + 6e5, net: -100, pnl: -80, charges: 20, holdMin: 10, flags: [], intraday: true, read: { mfe: 50, ranOn: 0, avoided: 0 }, whatIf });
      const trades = [t("a", { close: { net: -100 + gap(i) } }), t("b", { close: { net: -100 + gap(i) } })];
      if (other) trades.push({ ...t("c", {}), net: other });
      return { date: day(i), trades, summary: { net: 0, score: 50 } };
    });
  const partial = labRange(/** @type {any} */ (mk(4, () => 0, -900)));
  assert.equal(surely(partial.rules.find((r) => r.id === "close")).vsActual, 0, "the trades it never replayed are not its gain");
  const few = labRange(/** @type {any} */ (mk(4, (/** @type {number} */ i) => 90 + i)));
  assert.match(few.lessons.join(" "), /would have made .* Too few or too uneven/);
  const uneven = labRange(/** @type {any} */ (mk(14, (/** @type {number} */ i) => (i === 3 ? 4000 : -20))));
  assert.match(uneven.lessons.join(" "), /Too few or too uneven/);
  const real = labRange(/** @type {any} */ (mk(14, (/** @type {number} */ i) => 90 + (i % 3) * 10)));
  assert.match(real.lessons.join(" "), /over 14 days: more than luck explains/);
  assert.match(real.lessons.join(" "), /weakest hour is 10 AM/);
  assert.doesNotMatch(few.lessons.join(" "), /weakest hour/, "eight trades name no weakest hour");
});
