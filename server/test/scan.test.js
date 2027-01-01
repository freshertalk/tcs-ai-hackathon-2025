"use strict";
// The live scanner's engine (market/scan.js): the buffer, the readings, the score, the next-move lean,
// eligibility, the plan and the record. Synthetic bars and ticks: no network, no order.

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
const S = require("../market/scan");

const IST = 5.5 * 3600 * 1000;
const at = (/** @type {string} */ date, /** @type {string | RegExp} */ hhmm) => Date.parse(`${date}T${hhmm}:00+05:30`);

/**
 * 5-minute bars for whole sessions, each bar moving `step` from the last (a trend), with a small wobble.
 * @param {string[]} dates
 */
function sessions(dates, { start = 1000, step = 0.6, vol = 10000, wobble = 0.3 } = {}) {
  const out = [];
  let p = start;
  for (const d of dates) {
    for (let m = 555; m < 930; m += 5) {
      const t = at(d, `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
      const o = p;
      // a trend with pullbacks (two steps forward, one back), as real tapes move
      /** @type {number} */
      const c = p + step * [1.8, -0.7, 1.5, -0.6][out.length % 4];
      /** @type {number} */
      const w = (out.length % 3) * wobble;
      out.push({ t, o, h: Math.max(o, c) + 0.4 + w, l: Math.min(o, c) - 0.4 - w, c, v: vol });
      p = c;
    }
  }
  return out;
}
const daily = (/** @type {number} */ n, { start = 900, step = 2 } = {}) =>
  Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.parse("2026-06-01T00:00:00Z") + i * 86400000).toISOString().slice(0, 10);
    const c = start + i * step;
    return { t: d, o: c - 1, h: c + 12, l: c - 13, c, v: 2000000 };
  });

/** A stock in the buffer at `now`, bars up to now from `bars`, a tick on top. */
function stock(/** @type {any} */ { symbol = "TEST", bars, now, tick = {}, dailyRows = null }) {
  const st = S.newState(symbol, 1);
  S.seed(st, bars.filter((/** @type {any} */ b) => b.t <= now), now);
  if (dailyRows) st.daily = S.dailyContext(dailyRows, S.istDate(now));
  const lastBar = bars.filter((/** @type {any} */ b) => b.t <= now).pop();
  S.addTick(st, { last: lastBar.c, volume: 1500000, avgPrice: lastBar.c - 3, open: lastBar.c - 20, high: lastBar.c + 0.5, low: lastBar.c - 25, prevClose: lastBar.c - 22, buyQty: 70000, sellQty: 30000, ...tick, at: now }, now);
  return st;
}

test("ticks build 5-minute bars: open, high, low, close, and volume from the day's running total", () => {
  const st = S.newState("SBIN", 779521);
  const d = "2026-11-16";
  S.addTick(st, /** @type {any} */ ({ last: 100, volume: 5000, at: at(d, "09:15") + 10000 }), 0);
  S.addTick(st, /** @type {any} */ ({ last: 102, volume: 5600, at: at(d, "09:16") }), 0);
  S.addTick(st, /** @type {any} */ ({ last: 99, volume: 6100, at: at(d, "09:19") + 59000 }), 0);
  assert.equal(st.bars.length, 0);
  // 30 Dec 2026: the session's first bar starts from nothing, so it holds the day's whole volume so far (the opening auction too)
  assert.deepEqual([must(st.forming).o, must(st.forming).h, must(st.forming).l, must(st.forming).c, must(st.forming).v], [100, 102, 99, 99, 6100]);
  S.addTick(st, /** @type {any} */ ({ last: 101, volume: 6500, at: at(d, "09:20") + 5000 }), 0);
  assert.equal(st.bars.length, 1);
  assert.deepEqual(st.bars[0], { t: at(d, "09:15"), o: 100, h: 102, l: 99, c: 99, v: 6100 });
  assert.equal(must(st.forming).t, at(d, "09:20"));
  assert.equal(must(st.forming).v, 400); // 6 500 − 6 100: the new bar starts where the last one ended
  // outside the session: the quote is kept, no bar is made
  S.addTick(st, /** @type {any} */ ({ last: 105, volume: 9000, at: at(d, "15:45") }), 0);
  assert.equal(must(st.tick).last, 105);
  assert.equal(st.bars.length, 1);
});

test("seeding from Zerodha's history: its time format is read, and the current bar carries on from the ticks", () => {
  const st = S.newState("INFY", 408065);
  const now = at("2026-11-16", "10:02");
  S.seed(st, [
    { t: "2026-11-16T09:50:00+0530", o: 10, h: 11, l: 9, c: 10.5, v: 100 },
    { t: "2026-11-16T09:55:00+0530", o: 10.5, h: 12, l: 10, c: 11.5, v: 200 },
    { t: "2026-11-16T10:00:00+0530", o: 11.5, h: 12.5, l: 11, c: 12, v: 300 },
  ], now);
  assert.equal(st.bars.length, 2);
  assert.equal(must(st.forming).t, at("2026-11-16", "10:00"));
  // the first tick on the seeded bar fixes where its volume started
  S.addTick(st, /** @type {any} */ ({ last: 12.2, volume: 50300, at: now }), now);
  S.addTick(st, /** @type {any} */ ({ last: 12.4, volume: 50400, at: now + 1000 }), now + 1000);
  assert.equal(must(st.forming).v, 400);
  assert.equal(must(st.forming).h, 12.5);
  assert.equal(must(st.forming).c, 12.4);
});

test("a steady uptrend above VWAP, ahead of the NIFTY, on volume: a strong UP lean and an eligible long with a plan", () => {
  const bars = sessions(["2026-11-12", "2026-11-13", "2026-11-16"]);
  const now = at("2026-11-16", "10:32");
  const st = stock({ bars, now, dailyRows: daily(80) });
  const nifty = { ready: true, chgPct: 0.3, ret30: 0.05 };
  const r = S.read(st, { now, nifty: /** @type {any} */ (nifty), market: { score: 30 } });
  assert.equal(r.ready, true);
  assert.ok(/** @type {NonNullable<typeof r.score>} */ (r.score) >= 50, `score ${r.score}`);
  assert.ok(/** @type {NonNullable<typeof r.agree>} */ (r.agree) >= 0.75, `agree ${r.agree}`);
  assert.equal(r.next.dir, "up");
  assert.equal(r.next.strength, "strong");
  assert.ok(/** @type {NonNullable<typeof r.next.rangeLow>} */ (r.next.rangeLow) < r.f.last && /** @type {NonNullable<typeof r.next.rangeHigh>} */ (r.next.rangeHigh) > r.f.last);
  assert.ok(r.reasons.length >= 4);
  assert.ok(r.reasons.some((x) => x.id === "vwap") && r.reasons.some((x) => x.id === "ema") && r.reasons.some((x) => x.id === "supertrend"));
  // every reading is there
  for (const k of ["vwap", "ema9", "ema21", "rsi", "macdHist", "supertrend", "adx", "atr5", "bbPctB", "orh", "orl", "pdh", "pdl", "relVol", "rsNifty", "bookBuyPct"]) assert.notEqual(r.f[/** @type {keyof typeof r.f} */ (k)], null, k);
  assert.equal(r.f.orb, "above");
  assert.deepEqual(r.blocks, []);
  assert.equal(r.eligible, true);
  assert.equal(r.side, "long");
  const p = must(r.plan);
  assert.ok(p.stop < p.entry && p.t1 > p.entry && p.t2 > p.t1);
  assert.ok(p.risk >= 0.34 * 25, "the stop is outside the day's noise: at least 0.35 of its usual range (30 Dec 2026, docs 52)");
  assert.ok((p.t1 - p.entry) / p.risk > 1.1, "and the target is worth more than the risk");
});

test("the same stock is not eligible before 9:30 or after 2:45 — the rule is named", () => {
  const bars = sessions(["2026-11-12", "2026-11-13", "2026-11-16"]);
  for (const [hhmm, words] of /** @type {[string, RegExp][]} */ ([["09:22", /before 9:30/], ["14:55", /after 2:45/]])) {
    const now = at("2026-11-16", hhmm);
    const r = S.read(stock({ bars, now, dailyRows: daily(80) }), { now, nifty: /** @type {any} */ ({ ready: true, chgPct: 0.3, ret30: 0.05 }) });
    assert.equal(r.eligible, false, hhmm);
    assert.ok(must(r.blocks).some((b) => /** @type {Extract<typeof words, { test: unknown }>} */ (words).test(b)), `${hhmm}: ${must(r.blocks).join("; ")}`);
  }
});

test("a downtrend below VWAP, behind the NIFTY: a DOWN lean and an eligible short", () => {
  const bars = sessions(["2026-11-12", "2026-11-13", "2026-11-16"], { start: 1300, step: -0.6 });
  const now = at("2026-11-16", "10:32");
  const last = must(bars.filter((b) => b.t <= now).pop()).c;
  const st = stock({ bars, now, dailyRows: daily(80, { start: 1500, step: -2 }), tick: { avgPrice: last + 3, open: last + 20, high: last + 25, low: last - 0.5, prevClose: last + 22, buyQty: 25000, sellQty: 75000 } });
  const r = S.read(st, { now, nifty: /** @type {any} */ ({ ready: true, chgPct: 0.1, ret30: 0 }), market: { score: -20 } });
  assert.equal(r.next.dir, "down");
  assert.equal(r.side, "short");
  assert.equal(r.eligible, true, must(r.blocks).join("; "));
  assert.ok(must(r.plan).stop > must(r.plan).entry && must(r.plan).t1 < must(r.plan).entry);
});

test("a flat, choppy stock has no side; a long against a market leaning hard down needs stronger evidence", () => {
  const chop = [];
  const dates = ["2026-11-12", "2026-11-13", "2026-11-16"];
  for (const d of dates) for (let m = 555; m < 930; m += 5) {
    const t = at(d, `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
    /** @type {number} */
    const c = 500 + (chop.length % 2 ? 0.5 : -0.5);
    chop.push({ t, o: 500, h: 501, l: 499, c, v: 10000 });
  }
  const now = at("2026-11-16", "11:30");
  const r = S.read(stock({ bars: chop, now, tick: { avgPrice: 500, open: 500, high: 501, low: 499, prevClose: 500, buyQty: 50000, sellQty: 50000, last: 500 } }), { now });
  assert.equal(r.eligible, false);
  assert.ok(Math.abs(/** @type {NonNullable<typeof r.score>} */ (r.score)) < 35, `score ${r.score}`);
  // the uptrend again, but the market leans hard down and the evidence is not strong enough
  const bars = sessions(dates, { step: 0.25 });
  const now2 = at("2026-11-16", "10:32");
  const e = S.eligibility({ ...S.features(stock({ bars, now: now2, dailyRows: daily(80) }), { now: now2 }), at: now2 }, /** @type {any} */ ({ score: 40, agree: 0.8 }), /** @type {any} */ ({ dir: "up" }), { score: -60 });
  assert.ok(e.blocks.some((b) => /against a market leaning down/.test(b)), e.blocks.join("; "));
});

test("stretched: an RSI over 78 or a price far from VWAP keeps a long out", () => {
  const f = { at: at("2026-11-16", "11:00"), last: 110, vwap: 100, vsVwapAtr: 4, rsi: 84, adx: 30, orb: "above", relVol: 2, turnoverCr: 500, atr5: 2.5, swingLow: 108, supertrend: 1, supertrendLine: 107, dayHigh: 110.5, pivots: null, tickAge: 1 };
  const e = S.eligibility(/** @type {any} */ (f), /** @type {any} */ ({ score: 70, agree: 0.9 }), /** @type {any} */ ({ dir: "up" }));
  assert.equal(e.eligible, false);
  assert.ok(e.blocks.some((b) => /RSI 84/.test(b)));
  assert.ok(e.blocks.some((b) => /4 ATR from VWAP/.test(b)));
});

test("the record: a call followed by its plan, to its target, its stop or the square-off; leans checked fifteen minutes on", () => {
  const rec = S.newRecord("2026-11-16");
  const t0 = at("2026-11-16", "10:00");
  const mk = (/** @type {string} */ symbol, /** @type {string} */ side, /** @type {number} */ entry, /** @type {number} */ stop, /** @type {number} */ t1) => S.openCall(rec, /** @type {any} */ ({ symbol, side, score: 60, agree: 0.8, reasons: [{ id: "vwap" }], plan: { entry, stop, t1 } }), t0);
  mk("A", "long", 100, 99, 101.5);
  mk("B", "short", 200, 202, 197);
  mk("C", "long", 50, 49, 51.5);
  /** @type {Record<string, number>} */
  const px = { A: 101.6, B: 202.5, C: 50.2 };
  S.followCalls(rec, (s) => px[s], t0 + 5 * 60000);
  assert.equal(must(rec.calls.find((c) => c.symbol === "A")).outcome, "target");
  assert.equal(must(rec.calls.find((c) => c.symbol === "B")).outcome, "stop");
  assert.equal(must(rec.calls.find((c) => c.symbol === "C")).outcome, null);
  // 31 Dec 2026: thirty minutes on it still runs: its plan names a target, a stop and the square-off, and no half-hour clock
  for (let m = 10; m <= 31; m += 3) S.followCalls(rec, (s) => px[s], t0 + m * 60000);
  assert.equal(must(rec.calls.find((c) => c.symbol === "C")).outcome, null);
  for (let m = 34; m < 310; m += 4) S.followCalls(rec, (s) => px[s], t0 + m * 60000); // 10:34 AM to 3:06 PM
  assert.equal(must(rec.calls.find((c) => c.symbol === "C")).outcome, null, "not before the square-off");
  S.followCalls(rec, (s) => px[s], at("2026-11-16", "15:12")); // that day's square-off (market/session.js)
  assert.deepEqual([must(rec.calls.find((c) => c.symbol === "C")).outcome, must(rec.calls.find((c) => c.symbol === "C")).moveR], ["time", 0.2]);
  const sum = S.recordSummary(rec);
  assert.equal(sum.rule, S.FOLLOW);
  assert.equal(S.recordSummary({ ...rec, rule: /** @type {any} */ (undefined) }).rule, "30min", "a day kept from before says so");
  assert.equal(sum.targets, 1);
  assert.equal(sum.stops, 1);
  assert.equal(sum.timedOut, 1);
  assert.equal(sum.hitPct, 50);
  // leans
  S.addLeans(rec, [/** @type {any} */ ({ ready: true, symbol: "A", next: { dir: "up", strength: "strong" }, f: { last: 100, atr5: 1 } }), { ready: true, symbol: "B", next: { dir: "down", strength: "strong" }, f: { last: 200, atr5: 1 } }, { ready: true, symbol: "C", next: { dir: "flat" }, f: { last: 50, atr5: 1 } }], t0);
  S.settleLeans(rec, (s) => (/** @type {Record<string, number>} */ ({ A: 100.5, B: 200.5 }))[/** @type {string} */ (s)], t0 + 10 * 60000);
  assert.equal(rec.leans.length, 2, "not yet: fifteen minutes");
  S.settleLeans(rec, (s) => (/** @type {Record<string, number>} */ ({ A: 100.5, B: 200.5 }))[/** @type {string} */ (s)], t0 + 16 * 60000);
  assert.deepEqual(rec.leanStats.strong, { n: 2, right: 1, wrong: 1 });
  assert.equal(S.recordSummary(rec).lean.strong.rightPct, 50);
});

test("31 Dec 2026: a strength names a side only while its record is clear of a coin, and says on what record", () => {
  const next = { dir: "up", strength: "weak", horizon: "15–30 min", rangeLow: 99, rangeHigh: 101, text: "Leans UP (weak) …" };
  const past = (/** @type {number} */ right, /** @type {number} */ wrong, sessions = 12) => ({ sessions, lean: { weak: { n: right + wrong + 50, right, wrong }, strong: { n: 900, right: 300, wrong: 500 } } });
  const held = S.shownLean(next, /** @type {any} */ (past(240, 260)));
  assert.deepEqual([held.dir, held.strength, held.rangeLow, held.held], ["flat", "none", 99, { strength: "weak", rightPct: 48, calls: 500 }]);
  assert.match(held.text, /No lean is stated: weak leans here have been right 48% of the last 500/);
  // right a little more often than wrong is still a coin: 52% of 500, and 53% of 400 (not two errors clear of a half)
  const near = S.shownLean(next, /** @type {any} */ (past(260, 240)));
  assert.deepEqual([near.dir, must(near.held).rightPct], ["flat", 52]);
  assert.match(near.text, /have been right 52% of the last 500\. A side is named from 53%\.$/);
  assert.equal(S.shownLean(next, /** @type {any} */ (past(212, 188))).dir, "flat");
  assert.equal(S.shownLean(next, /** @type {any} */ (past(280, 220))), next, "56% of 500: clear of a coin, stated");
  assert.equal(S.shownLean(next, /** @type {any} */ (past(16000, 14000))), next, "53.3% of 30,000");
  assert.equal(S.shownLean(next, /** @type {any} */ (past(100, 150))), next, "too few that moved to judge");
  assert.equal(S.shownLean(next, /** @type {any} */ (past(240, 260, 9))), next, "too few sessions");
  assert.equal(S.shownLean(next, /** @type {any} */ (null)), next);
  assert.equal(S.shownLean({ ...next, dir: "flat", strength: "none" }, /** @type {any} */ (past(0, 900))).held, undefined);
});

test("the market's lean: the NIFTY's own reading and the breadth of the hundred", () => {
  const rows = [
    { ready: true, f: { chgPct: 1, vwap: 9, last: 10, ema9: 2, ema21: 1 } },
    { ready: true, f: { chgPct: 0.5, vwap: 9, last: 10, ema9: 2, ema21: 1 } },
    { ready: true, f: { chgPct: -0.2, vwap: 11, last: 10, ema9: 1, ema21: 2 } },
    { ready: false },
  ];
  const m = S.marketLean({ ready: true, score: 40, agree: 0.8, next: /** @type {any} */ ({ dir: "up" }), f: /** @type {any} */ ({ last: 24000, chgPct: 0.5, rsi: 60, adx: 25, supertrend: 1, orb: "above" }), reasons: [] }, /** @type {any} */ (rows));
  assert.equal(m.breadth.n, 3);
  assert.equal(m.breadth.advancing, 2);
  assert.equal(m.breadth.aboveVwap, 2);
  assert.ok(/** @type {NonNullable<typeof m.breadth.score>} */ (m.breadth.score) > 0);
  assert.ok(/** @type {NonNullable<typeof m.score>} */ (m.score) > 0 && m.dir === "up");
  assert.equal(must(m.nifty).score, 40);
});

test("30 Dec 2026: a server that was up yesterday counts today's first bar from nothing, not from yesterday's total", () => {
  const st = S.newState("SBIN", 779521);
  // yesterday's last tick in the session left the day's running total at 2,500,000
  S.addTick(st, /** @type {any} */ ({ last: 100, volume: 2400000, at: at("2026-11-13", "15:28") }), 0);
  S.addTick(st, /** @type {any} */ ({ last: 100, volume: 2500000, at: at("2026-11-13", "15:29") + 50000 }), 0);
  // the pre-open auction's quote does not make a bar
  S.addTick(st, /** @type {any} */ ({ last: 101, volume: 20000, at: at("2026-11-16", "09:08") }), 0);
  // today: 600,000 shares in the first five minutes, 40,000 in the next
  S.addTick(st, /** @type {any} */ ({ last: 101, volume: 150000, at: at("2026-11-16", "09:15") + 20000 }), 0);
  S.addTick(st, /** @type {any} */ ({ last: 102, volume: 600000, at: at("2026-11-16", "09:19") + 50000 }), 0);
  assert.equal(must(st.forming).v, 600000, "it was 0 until today's total passed yesterday's");
  S.addTick(st, /** @type {any} */ ({ last: 103, volume: 640000, at: at("2026-11-16", "09:21") }), 0);
  const first = st.bars[st.bars.length - 1];
  assert.deepEqual([first.t, first.v], [at("2026-11-16", "09:15"), 600000]);
  assert.equal(must(st.forming).v, 40000, "the next bar starts where the first ended");
  // a stock whose first tick of the day comes in a later bar (or a stream that came back mid-session) starts from that tick's
  // total, as before: the day's volume so far is not thrown into one bar
  const late = S.newState("LATE", 1);
  S.addTick(late, /** @type {any} */ ({ last: 50, volume: 900000, at: at("2026-11-13", "15:29") }), 0);
  S.addTick(late, /** @type {any} */ ({ last: 51, volume: 300000, at: at("2026-11-16", "11:02") }), 0);
  S.addTick(late, /** @type {any} */ ({ last: 51, volume: 301500, at: at("2026-11-16", "11:03") }), 0);
  assert.equal(must(late.forming).v, 1500);
});

test("30 Dec 2026: on a gap day the half-hour's move and the 5-minute range are today's own, not the overnight gap", () => {
  // two sessions, every 5-minute bar a rupee high to low; the second opens 2% above the first one's close and drifts down
  const mk = (/** @type {number} */ gapPct) => {
    const out = [];
    let p = 1000;
    for (const d of ["2026-11-12", "2026-11-13"]) {
      if (d === "2026-11-13") p *= 1 + gapPct / 100;
      for (let m = 555; m < 930; m += 5) {
        const t = at(d, `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
        const o = p;
        /** @type {number} */
        const c = d === "2026-11-13" ? p - 1.5 : p + (out.length % 2 ? 0.2 : -0.2);
        out.push({ t, o, h: Math.max(o, c) + 0.25, l: Math.min(o, c) - 0.25, c, v: 10000 });
        p = c;
      }
    }
    return out;
  };
  const read = (/** @type {number} */ gapPct, /** @type {string} */ hhmm) => {
    const bars = mk(gapPct);
    const now = at("2026-11-13", hhmm) + 20000;
    const st = S.newState("GAP", 1);
    S.seed(st, /** @type {any} */ (bars.filter((b) => b.t <= now)), now);
    return S.features(st, { now });
  };
  const flat = read(0, "09:31");
  const gap = read(2, "09:31");
  // it gapped up 2% and has fallen since the open: the half hour reads the fall, not +1.6%
  assert.ok(/** @type {NonNullable<typeof gap.ret30>} */ (gap.ret30) < 0, `ret30 ${gap.ret30}`);
  assert.ok(/** @type {NonNullable<typeof gap.roc3>} */ (gap.roc3) < 0, `roc3 ${gap.roc3}`);
  assert.ok(Math.abs(/** @type {NonNullable<typeof gap.ret30>} */ (gap.ret30) - /** @type {NonNullable<typeof flat.ret30>} */ (flat.ret30)) < 0.02, `${gap.ret30} against ${flat.ret30}: the same bars, the same move`);
  // the same bars, the same 5-minute range (it read about twice as wide for the first hour)
  assert.ok(Math.abs(/** @type {NonNullable<typeof gap.atr5>} */ (gap.atr5) - /** @type {NonNullable<typeof flat.atr5>} */ (flat.atr5)) < 0.06, `${gap.atr5} against ${flat.atr5}`);
  // from 9:45 the half hour is six bars back, as it always was
  const later = read(2, "10:16");
  const bars = mk(2).filter((b) => b.t <= at("2026-11-13", "10:16") + 20000);
  const want = ((bars[bars.length - 1].c - bars[bars.length - 7].c) / bars[bars.length - 7].c) * 100;
  assert.ok(Math.abs(/** @type {NonNullable<typeof later.ret30>} */ (later.ret30) - want) < 0.01, `${later.ret30} against ${want}`);
});

test("30 Dec 2026: a set-up that fires again later in the day is marked: its record holds only the first fire of a day", () => {
  const DATES = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13"];
  const bars = sessions(DATES);
  const seenAt = (/** @type {string} */ hhmm) => {
    const now = at("2026-11-13", hhmm) + 10000;
    const st = S.newState("X", 1);
    S.seed(st, /** @type {any} */ (bars.filter((b) => b.t + 300000 <= now)), now);
    return S.liveSetups(st, now);
  };
  const pick = (/** @type {any[]} */ list, /** @type {string} */ id) => list.find((s) => s.id === id && s.side === "long");
  // the pullback to VWAP fires on the 9:50 bar (read at 9:55), and again on the 10:00 and 10:10 bars
  const first = pick(seenAt("09:55"), "vwap-pullback");
  assert.ok(first, "it fires on the 9:50 bar");
  assert.ok(!first.again, "the first fire of the day is the one that was measured");
  for (const hhmm of ["10:05", "10:15"]) {
    const later = pick(seenAt(hhmm), "vwap-pullback");
    assert.ok(later && later.again === true, `${hhmm}: a later fire of the same set-up and side is marked`);
  }
  // another set-up firing for the first time on a bar where the first one repeats is not marked
  const trend = pick(seenAt("10:25"), "trend-pullback");
  assert.ok(trend && !trend.again);
});

test("the record: a call whose stock had no price for ten minutes while it ran is not counted (31 Dec 2026)", () => {
  const rec = S.newRecord("2026-11-16");
  const t0 = at("2026-11-16", "10:00");
  for (const symbol of ["A", "B"]) S.openCall(rec, /** @type {any} */ ({ symbol, side: "long", score: 60, agree: 0.8, reasons: [{ id: "vwap" }], plan: { entry: 100, stop: 99, t1: 101.5 } }), t0);
  S.followCalls(rec, (s) => (s === "A" ? 98.9 : null), t0 + 9 * 60000);
  // the feed is back after an hour, with B far above its target: whether the stop came first is not known
  S.followCalls(rec, () => 104, t0 + 70 * 60000);
  assert.deepEqual(rec.calls.map((c) => [c.symbol, c.outcome]), [["A", "stop"]]);
  // a call that was being followed and then lost its price for ten minutes goes the same way; a shorter break does not end it
  for (const symbol of ["C", "D"]) S.openCall(rec, /** @type {any} */ ({ symbol, side: "long", score: 60, agree: 0.8, reasons: [{ id: "vwap" }], plan: { entry: 100, stop: 99, t1: 101.5 } }), t0 + 70 * 60000);
  S.followCalls(rec, () => 100.2, t0 + 72 * 60000);
  S.followCalls(rec, (s) => (s === "C" ? 100.3 : null), t0 + 80 * 60000);
  S.followCalls(rec, () => 101.6, t0 + 85 * 60000);
  assert.deepEqual(rec.calls.map((c) => [c.symbol, c.outcome]), [["A", "stop"], ["C", "target"]]);
});
