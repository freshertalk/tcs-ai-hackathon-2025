"use strict";
// In play tomorrow (inplay-v2): the readings use nothing from the future, nothing is "proven" on prices with nothing in them,
// a planted effect is found (and only that one), and the list names a lean only where the model has one. Made-up prices
// check the mechanics only.

const test = require("node:test");
const assert = require("node:assert/strict");
const IP = require("../market/inplay");
const { stock } = require("./helpers/synthdaily");
const { surely } = require("./helpers/surely");

const world = (/** @type {number} */ n, /** @type {number} */ sessions, /** @type {string} */ mode, seed = 1000) => Array.from({ length: n }, (_, j) => ({ symbol: `S${j}`, ...stock(sessions, seed + j, /** @type {any} */ ({ mode })) }));
const row = (/** @type {{ version?: string; available?: boolean; sessions?: number | undefined; from?: string | undefined; to?: string | undefined; firstScored?: string | undefined; scored?: number | undefined; stocks?: number | undefined; shapeSessions?: number | undefined; rules?: IP.Rules | undefined; rows: any; model?: IP.Model | null; reason?: string | undefined; }} */ rep, /** @type {string} */ id) => rep.rows.find((/** @type {{ id: string; }} */ r) => r.id === `inplay:${id}`);

test("a session's readings use that session and the ones before it only", () => {
  const { days } = stock(200, 5);
  const R = IP.readings(days);
  const k = 150;
  const changed = days.map((/** @type {{ o: number; h: number; l: number; c: number; v: number; }} */ d, /** @type {number} */ i) => (i > k ? { ...d, o: d.o * 1.3, h: d.h * 1.9, l: d.l * 1.1, c: d.c * 1.6, v: d.v * 9 } : d));
  const R2 = IP.readings(/** @type {any} */ (changed));
  const Q = R.f.length / R.n;
  assert.deepEqual(Array.from(R2.f.subarray(k * Q, k * Q + Q)), Array.from(R.f.subarray(k * Q, k * Q + Q)));
  assert.equal(R2.ar20[k], R.ar20[k]);
  assert.equal(R2.sig[k], R.sig[k]);
  // …while the OUTCOME of that session is the next one's, so it does change
  assert.notEqual(R2.yA[k], R.yA[k]);
  // nothing is read before 60 sessions of history, and the last session has no outcome yet
  assert.equal(R.ok[IP.WARM - 1], 0);
  assert.equal(R.ok[IP.WARM], 1);
  assert.ok(Number.isNaN(R.yA[R.n - 1]) && Number.isNaN(R.ocN[R.n - 1]));
  // the outcome is the next session's range over this one's usual, and its open to close
  const x = days[k + 1];
  assert.ok(Math.abs(R.rpN[k] - (x.h - x.l) / x.o) < 1e-6);
  assert.ok(Math.abs(R.ocN[k] - (x.c / x.o - 1)) < 1e-6);
});

test("the readings on known bars: the narrowest range in seven, an inside day, where it closed, liquidity", () => {
  const flat = Array.from({ length: 70 }, (_, i) => ({ date: `2024-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`, o: 100, h: 102, l: 98, c: 100, v: 4e6 }));
  flat[69] = { ...flat[69], h: 100.5, l: 99.5, c: 100.4 }; // narrower than the six before, inside the day before, closing near its high
  const R = IP.readings(flat);
  const Q = R.f.length / R.n;
  const f = (/** @type {string} */ id) => R.f[69 * Q + ["lr1", "lr5", "lr20", "lv1", "lv5", "ab1", "gp", "nr7", "ins", "brk", "r1", "clv"].indexOf(id)];
  assert.equal(f("nr7"), 1);
  assert.equal(f("ins"), 1);
  assert.equal(f("brk"), 0);
  assert.ok(Math.abs(f("clv") - 0.8) < 1e-6);
  assert.ok(f("lr1") < 0, "a range smaller than its usual");
  assert.equal(R.elig[69], 1); // ₹100 × 40 lakh shares = ₹40 crore a day
  const thin = IP.readings(flat.map((d) => ({ ...d, v: 1e5 })));
  assert.equal(thin.elig[69], 0, "₹1 crore a day is too thin for an intraday order");
  const cheap = IP.readings(flat.map((d) => ({ ...d, o: 20, h: 20.4, l: 19.6, c: 20, v: 5e7 })));
  assert.equal(cheap.elig[69], 0, "under ₹50 a share");
  // a bar with a broken high or low is repaired, a bar out of order or without a price is dropped
  const kept = IP.clean(/** @type {any} */ ([{ date: "2024-01-02", o: 10, h: 11, l: 9, c: 10, v: 1 }, { date: "2024-01-01", o: 10, h: 11, l: 9, c: 10, v: 1 }, { date: "2024-01-03", o: 0, h: 1, l: 1, c: 1 }, { date: "2024-01-04", o: 10, h: 9, l: 11, c: 10, v: 1 }]));
  assert.deepEqual(kept.map((d) => d.date), ["2024-01-02"]);
  const fixed = IP.clean([{ date: "2024-01-02", o: 10, h: 10.5, l: 9.8, c: 11, v: 1 }]);
  assert.equal(fixed[0].h, 11);
});

test("the shape of a session from its 5-minute bars; ranks with ties", () => {
  const up = Array.from({ length: 75 }, (_, i) => ({ t: i, o: 100 + i * 0.1, h: 100.2 + i * 0.1, l: 99.9 + i * 0.1, c: 100.1 + i * 0.1, v: 1000 }));
  const sh = IP.shapeOf(up);
  assert.ok(Math.abs(surely(sh)[0] - Math.log(up[74].c / up[62].c)) < 1e-12, "the last hour is the last twelve bars");
  assert.ok(surely(sh)[1] > 0, "a steady rise closes above its average price");
  assert.ok(Math.abs(surely(sh)[2] - 12 / 75) < 1e-12, "even volume: the last hour's share is 12 bars of 75");
  assert.equal(surely(sh)[4], 1, "it never turned back: the whole path was the move");
  assert.equal(IP.shapeOf(up.slice(0, 40)), null, "an unfinished session has no shape");
  assert.deepEqual(Array.from(IP.ranks(/** @type {any} */ ([3, 1, 2, 2]))).map((x) => Math.round(x * 1000) / 1000), [1.732, -1.732, 0, 0]);
});

test("31 Dec 2026: the leans are counted again at prices an order could have had, 9:20 to 3:20 PM", async () => {
  const day = Date.parse("2026-12-30T03:45:00Z"); // 9:15 AM in India
  const bars = Array.from({ length: 75 }, (_, i) => ({ t: day + i * 300000, o: 100, h: 111, l: 99, c: i === 0 ? 102 : i === 72 ? 104.04 : i > 72 ? 110 : 103, v: 1000 }));
  assert.ok(Math.abs(surely(IP.dayMove(bars)) - 2) < 1e-9, "from the close of the 9:15 bar to the close of the 3:15 bar; the last ten minutes are left out");
  assert.equal(IP.dayMove(bars.slice(1)), null, "the opening bar is missing");
  assert.equal(IP.dayMove(bars.slice(0, 62)), null, "the session stops early");
  // the planted direction is there open to close, and gone by 9:20: the page must say so, and it cannot be called paid
  const stocks = world(40, 700, "dir");
  const moves = (/** @type {number} */ k) => stocks.map((s) => ({ ...s, moves: new Map(s.days.slice(-200).map((/** @type {{ date: any; c: number; o: number; }} */ d) => [d.date, (d.c / d.o - 1) * 100 * k])) }));
  const got = row(await IP.bench(/** @type {any} */ (moves(1))), "direction");
  assert.ok(got.fill.dates > 150 && got.fill.netPct > 0 && got.weakest.netPct > 0 && got.pays, JSON.stringify(got));
  const gone = row(await IP.bench(/** @type {any} */ (moves(-0.1))), "direction");
  assert.equal(gone.netPct, got.netPct, "the open-to-close figure is what it was");
  assert.ok(gone.fill.netPct < 0 && gone.pays === false, JSON.stringify(gone.fill));
  assert.match(gone.why, /At prices an order could have had \(9:20 to 3:20 PM, \d+ sessions\): -/);
  assert.equal(row(await IP.bench(/** @type {any} */ (stocks)), "direction").fill, null, "no 5-minute bars, no such figure");
});

test("prices with nothing in them: nothing is proven, and no lean is invented", async () => {
  const stocks = world(40, 700, "none");
  const rep = await IP.bench(/** @type {any} */ (stocks));
  assert.equal(rep.available, true);
  assert.ok(surely(rep.scored) > 300 && surely(rep.firstScored) > surely(rep.from));
  assert.equal(row(rep, "activity").verdict, "not proven");
  assert.equal(row(rep, "direction").verdict, "not proven");
  assert.ok(rep.rows.every((r) => !r.leads));
  assert.equal(surely(rep.model).a.leads, false);
  assert.equal(surely(rep.model).d.leads, false);
  assert.equal(surely(rep.model).d.pays, false);
  // the range's own band is measured on sessions the model was not fitted on
  assert.ok(surely(surely(surely(rep.model).band).q16) < 0 && surely(surely(surely(rep.model).band).q84) > 0);
  assert.ok(JSON.stringify(rep.model).length < 3000, "a small model in the record");
});

test("volatility that comes in bursts: the model's ten move more than the average-range rule's ten", async () => {
  const stocks = world(40, 700, "vol");
  const rep = await IP.bench(/** @type {any} */ (stocks));
  const a = row(rep, "activity");
  assert.equal(a.verdict, IP.BEATS_RULE, a.why);
  assert.ok(a.t > 5 && a.tenRangePct > a.ruleRangePct && a.ruleRangePct > a.allRangePct, JSON.stringify(a));
  assert.equal(a.leads, true);
  assert.match(a.strict.why, /things tried/);
  assert.equal(row(rep, "direction").leads, false, "nothing was planted for the direction");
  // the list: every liquid stock, the widest expected range first, and no lean (the direction model found nothing)
  const now = IP.rankNow(/** @type {any} */ (stocks), rep.model);
  assert.equal(now.available, true);
  assert.equal(now.date, stocks[0].days[699].date);
  assert.ok(now.list.length >= 30);
  for (let k = 1; k < now.list.length; k += 1) assert.ok(now.list[k - 1].expRangePct >= now.list[k].expRangePct);
  const top = now.list[0];
  assert.ok(top.low68Pct < top.expRangePct && top.expRangePct < top.high68Pct);
  assert.ok(top.pushesA.length > 0 && top.facts.rangePct > 0);
});

test("past tens are picked from the stocks that counted on each day; the learning still reads every stock", async () => {
  const stocks = world(70, 700, "vol");
  const asked = new Set();
  const member = (/** @type {string | any[]} */ symbol, /** @type {any} */ date) => (asked.add(date), Number(symbol.slice(1)) < 40);
  const all = await IP.bench(/** @type {any} */ (stocks));
  const some = await IP.bench(/** @type {any} */ (stocks), { member });
  assert.equal(some.stocks, all.stocks);
  assert.ok(surely(some.scored) > 0 && asked.size >= surely(some.scored));
  assert.notEqual(row(some, "activity").allRangePct, row(all, "activity").allRangePct, "measured on the forty only");
  assert.deepEqual(surely(some.model).a.beta, surely(all.model).a.beta, "the same model");
  assert.deepEqual(await IP.bench(/** @type {any} */ (stocks), { member: () => true }), all);
});

test("a planted direction: the lean beats the usual drift, and the list names it for a third of the stocks only", async () => {
  const stocks = world(40, 700, "dir");
  const rep = await IP.bench(/** @type {any} */ (stocks));
  const d = row(rep, "direction");
  assert.equal(d.verdict, IP.BEATS_DRIFT, d.why);
  assert.ok(d.hitPct > 55 && d.driftHitPct < 53 && d.t > 4, JSON.stringify(d));
  assert.equal(d.leads, true);
  assert.equal(d.pays, true);
  assert.equal(row(rep, "activity").leads, false, "nothing was planted for the range");
  const now = IP.rankNow(/** @type {any} */ (stocks), rep.model);
  const leaning = now.list.filter((x) => x.lean);
  assert.equal(leaning.length, Math.ceil(now.list.length / 3));
  assert.ok(leaning.every((x) => surely(x.leanHitPct) > 50 && surely(x.pUp) > 0 && surely(x.pUp) < 1));
  // the lean follows where the stock closed in its range, as planted
  assert.ok(leaning.filter((x) => (x.lean === "up") === (x.facts.closeAt > 0.5)).length >= leaning.length * 0.8);
});

test("31 Dec 2026: the direction is learned against the other stocks of the day; a market that falls on all of them alike proves nothing", async () => {
  // the whole market moves by up to 2% a day from the open, the same for every stock; one stock in two gives a little of it
  // back each day after a night that lifted it
  const lift = (/** @type {any[]} */ stocks, /** @type {boolean} */ own) =>
    stocks.map((/** @type {{ days: any[]; }} */ s, /** @type {number} */ j) => ({
      ...s,
      days: s.days.map((/** @type {{ o: number; h: number; c: number; l: number; }} */ d, /** @type {number} */ i) => {
        const all = Math.sin(i * 12.9898) * 0.02 - 0.004;
        const k = 1 + all + (own && j % 2 ? -0.004 : 0);
        return { ...d, h: Math.max(d.o, d.h * k, d.c * k), l: Math.min(d.o, d.l * k, d.c * k), c: d.c * k };
      }),
    }));
  const alike = await IP.bench(/** @type {any} */ (lift(world(40, 700, "none"), false)));
  const a = row(alike, "direction");
  assert.ok(surely(surely(alike.model).d.drift) < -0.05, "the usual drift is down");
  assert.equal(a.picks, false, JSON.stringify(a));
  assert.ok(IP.rankNow(/** @type {any} */ (lift(world(40, 700, "none"), false)), alike.model).list.every((x) => x.lean === null), "every stock falls alike: no stock is named");
  const some = await IP.bench(/** @type {any} */ (lift(world(40, 700, "none"), true)));
  const b = row(some, "direction");
  assert.equal(b.picks, true, JSON.stringify(b));
  assert.ok(b.overPct > 0.1 && b.tOver > 4, JSON.stringify(b));
  const down = IP.rankNow(/** @type {any} */ (lift(world(40, 700, "none"), true)), some.model).list.filter((x) => x.lean === "down");
  assert.ok(down.length >= 5 && down.filter((x) => Number(x.symbol.slice(1)) % 2 === 1).length >= down.length * 0.8, "the falling half");
  // a model that read the history in another way is not used
  assert.match(surely(IP.rankNow(/** @type {any} */ (world(40, 700, "none")), { ...some.model, version: "inplay-v1" }).reason), /Not learned yet/);
});

test("the shape of the session is used only once it has cut the miss on enough rows it was not fitted on", async () => {
  const few = await IP.bench(/** @type {any} */ (world(40, 700, "shape")));
  const b = row(few, "shape-direction");
  assert.ok(b.cutPct > 5 && b.t > 5, JSON.stringify(b));
  assert.equal(b.verdict, "not proven", "a clear effect, but on too few rows to be trusted");
  assert.equal(surely(surely(few.model).shape.d).on, false);
  const many = await IP.bench(/** @type {any} */ (world(120, 700, "shape")));
  const m = row(many, "shape-direction");
  assert.equal(m.verdict, IP.HELPS, m.why);
  assert.equal(surely(surely(many.model).shape.d).on, true);
  assert.equal(many.shapeSessions, 259, "every session with 5-minute bars but the last, which has no outcome yet");
  // the daily model alone found nothing; with the last session's shape the lean appears
  const stocks = world(120, 700, "shape");
  const plain = IP.rankNow(/** @type {any} */ (stocks.map((s) => ({ symbol: s.symbol, days: /** @type {import("./helpers/surely").With<typeof s, "days">} */ (s).days }))), many.model);
  assert.ok(plain.list.every((x) => !x.shapeUsed));
  const shaped = IP.rankNow(stocks.map((s) => ({ symbol: s.symbol, days: /** @type {import("./helpers/surely").With<typeof s, "days">} */ (s).days, shape: s.shapes.get(s.days[699].date) })), many.model);
  assert.ok(shaped.list.every((x) => x.shapeUsed));
});

test("too little history, no model, or a stock whose bars stop early: it says so", async () => {
  const short = await IP.bench(/** @type {any} */ (world(40, 200, "none")));
  assert.equal(short.available, false);
  assert.match(surely(short.reason), /months of daily history/);
  const fewStocks = await IP.bench(/** @type {any} */ (world(10, 700, "none")));
  assert.equal(fewStocks.available, false);
  assert.match(surely(fewStocks.reason), /at least 30 stocks/);
  assert.equal(IP.rankNow(/** @type {any} */ (world(40, 700, "none")), null).available, false);
  assert.match(surely(IP.rankNow(/** @type {any} */ (world(40, 700, "none")), null).reason), /Not learned yet/);
  // a stock whose bars end a session early is left out of the list rather than ranked on an old bar
  const stocks = world(40, 700, "vol");
  const rep = await IP.bench(/** @type {any} */ (stocks));
  const late = stocks.map((s, j) => (j === 0 ? { ...s, days: s.days.slice(0, 699) } : s));
  const now = IP.rankNow(/** @type {any} */ (late), rep.model);
  assert.equal(now.stocks, 39);
  assert.ok(!now.list.some((x) => x.symbol === "S0"));
});
