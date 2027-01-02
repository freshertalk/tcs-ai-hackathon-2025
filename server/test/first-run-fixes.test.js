"use strict";
// The first improvement run (2 January 2027): the faults its reading of the whole desk found, each as it was met. What is checked is what
// the page, the grade or the record then said.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { liveCall, fastRead } = require("../market/intraday");
const { pictureOf } = require("../market/picture");
const { analyze } = require("../market/analyze");
const I = require("../market/indicators");
const D = require("../market/daypicks");
const P = require("../market/picks");
const PROOF = require("../market/proof");
const { DayPicks } = require("../daypicks");
const { TradeSetup } = require("../setup");
const { FileDocs } = require("../docs");
const { surely } = require("./helpers/surely");

const at = (/** @type {string} */ hms, day = "2026-11-12") => Date.parse(`${day}T${hms}${hms.length === 5 ? ":00" : ""}+05:30`);
const stamp = (/** @type {number} */ min, day = "2026-11-12") => `${day}T${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}:00+0530`;
const bar = (/** @type {number} */ min, /** @type {number} */ c, v = 1000) => ({ t: stamp(min), o: c, h: c + 0.1, l: c - 0.1, c, v });
const done = { t: "2026-11-11", o: 99, h: 101, l: 98, c: 100, v: 500000 };
const call = (/** @type {any[]} */ bars, /** @type {number} */ last, /** @type {number} */ nowMs, extra = {}) =>
  /** @type {any} */ (liveCall(/** @type {any} */ ({ bars, quote: { last, open: bars[0].o, high: last + 0.2, low: 99, prevClose: 100, volume: 0, time: null }, atr: 5, done, pivots: I.pivots(done), nowMs, avgVolume: 500000, ...extra })));
const docs = () => new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-run1-")));
const quiet = { log() {}, error() {}, warn() {} };

test("the last 30 minutes are thirty minutes, also in a stock that trades once in fifteen", () => {
  // 100 until 9:45, 102 from 10:00 on, one bar a quarter of an hour, read at 11:01: nothing has moved for an hour
  const thin = [555, 570, 585, 600, 615, 630, 645, 660].map((m) => bar(m, m < 600 ? 100 : 102));
  const d = call(thin, 102, at("11:01"));
  assert.match(d.factors.find((/** @type {any} */ f) => f.name === "Last 30 minutes").reading, /\(0\.00%\)/);
  // a stock with every bar reads as before: six bars back
  const full = Array.from({ length: 22 }, (_, i) => bar(555 + i * 5, 100 + i * 0.1));
  const e = call(full, 102.1, at("11:01"));
  assert.match(e.factors.find((/** @type {any} */ f) => f.name === "Last 30 minutes").reading, /\+₹0\.60|\+0\.60|0\.6/);
});

test("volume against the usual by now is near one from the first minutes for a stock trading as usual", () => {
  const { dayShare } = require("../market/session");
  for (const [hm, min] of /** @type {[string, number][]} */ ([["09:16", 1], ["09:18", 3], ["09:20", 5], ["09:22", 7], ["09:30", 15], ["12:00", 165]])) {
    const quote = { last: 100, open: 100, high: 100.2, low: 99, prevClose: 100, volume: 500000 * dayShare(min / 375), time: null };
    const pace = call([bar(555, 100)], 100, at(hm), { quote }).movement.volumePace;
    assert.ok(Math.abs(pace - 1) < 0.05, `${hm}: ${pace}`);
  }
});

test("the one-minute volume is of whole minutes: a minute that has just begun does not make the tape look quiet", () => {
  const bars = Array.from({ length: 30 }, (_, i) => bar(600 + i, 100));
  assert.equal(/** @type {any} */ (fastRead([...bars, bar(630, 100, 50)], { nowMs: at("10:30:03") })).volumeSurge, 1);
  assert.ok(/** @type {any} */ (fastRead([...bars, bar(630, 100, 50)], { nowMs: at("10:31:00") })).volumeSurge < 0.9, "a whole quiet minute counts");
});

test("the picture offers no target beyond the day's price band, on either side", () => {
  const day = (/** @type {any} */ circuit) => /** @type {any} */ ({ available: true, state: "wait", plan: null, reach: 0.03, marketAdj: 0, circuit, session: { entries: true }, triggers: { long: 101, short: 99, rangeSet: true }, movement: { last: 100, dayHigh: 101, dayLow: 99 } });
  const next = { long: { entry: 101, stop: 100 }, short: { entry: 99, stop: 100 }, forSession: "today" };
  const free = pictureOf(/** @type {any} */ ({ day: day(null), next, last: 100, atr: 3 }));
  const far = surely(free.buy).targets[1].price;
  const near = surely(free.buy).targets[0].price;
  const capped = pictureOf(/** @type {any} */ ({ day: day({ upper: (far + near) / 2, lower: 50 }), next, last: 100, atr: 3 }));
  assert.deepEqual(surely(capped.buy).targets.map((t) => t.price), [near], "the second one is not reachable");
  assert.equal(surely(capped.sell).targets.length, 2);
  assert.equal(pictureOf(/** @type {any} */ ({ day: day({ upper: 101.5, lower: 50 }), next, last: 100, atr: 3 })).buy, null, "no room at all: nothing to offer");
  // and the live call says the band it knew
  assert.deepEqual(call([bar(555, 100), bar(560, 100)], 100, at("09:26"), { circuit: { upper: 110, lower: 90 } }).circuit, { upper: 110, lower: 90 });
});

test("the daily score sets whole days of volume against whole days while today's is still being traded", () => {
  const start = Date.parse("2026-06-01T00:00:00Z");
  const days = Array.from({ length: 80 }, (_, i) => ({ t: new Date(start + i * 86400000).toISOString().slice(0, 10), o: 100, h: 101, l: 99, c: 100 + (i % 3) * 0.1, v: i === 78 ? 3000000 : i === 79 ? 90000 : 1000000 }));
  const of = (/** @type {boolean} */ inProgress) => surely(/** @type {any} */ (analyze(/** @type {any} */ (days), /** @type {any} */ ({ inProgress }))).score.factors.find((/** @type {any} */ f) => /20-day average$/.test(f.name) && f.group === "Volume"));
  assert.match(of(true).name, /^Last session's volume/);
  assert.match(of(true).reading, /^Heavy volume/);
  assert.match(of(false).name, /^Today's volume/);
});

test("the word proven: three errors clear on the trial, and the reasons of the Research list after costs", () => {
  const days = (/** @type {number} */ up, /** @type {number} */ n) => Array.from({ length: n }, (_, i) => ({ date: String(i), n: 1, R: i % 2 ? up : up - 0.9, stress: 0.1 }));
  const weak = days(0.66, 20);
  const t = Number(PROOF.score(/** @type {any} */ (weak)).t);
  assert.ok(t > 1.7 && t < 3, `${t}`);
  assert.notEqual(PROOF.judge(/** @type {any} */ ({ group: "passed", k: 1, days: weak })).stage, "proven");
  assert.equal(PROOF.judge(/** @type {any} */ ({ group: "passed", k: 1, days: days(0.95, 20) })).stage, "proven");
  const row = (/** @type {number} */ avgPct, /** @type {number} */ tt) => /** @type {any} */ ({ tag: "trend", n: 20, days: 10, t: tt, hitRate: 60, avgPct });
  assert.equal(P.provenReasons([row(0.06, 2.1)]).paid.length, 0, "less than the charges");
  assert.equal(P.provenReasons([row(0.6, 4)]).paid.length, 1);
});

test("Stocks of the Day: the model's own picks must pay clear of chance before its chance of profit is shown", () => {
  const d = (/** @type {number} */ m, /** @type {number} */ r) => ({ m, r, n: 1 });
  const lead = (/** @type {(i: number) => { m: number, r: number, n: number }} */ f) => D.leadOf(new Map(Array.from({ length: 40 }, (_, i) => [String(i), f(i)])));
  const thin = lead((i) => d(i % 2 ? 1 : -0.98, i % 2 ? 0.5 : -1.4));
  assert.equal(thin.sure, true, "ahead of the rules");
  assert.ok(Number(thin.ownT) < 1, "and paying nothing to speak of");
  assert.ok(Number(lead((i) => d(i % 2 ? 1 : -0.2, 0)).ownT) > 3);
});

test("Stocks of the Day: a call is kept with the time and the price of the moment it exists, and its plan moves with it", () => {
  const svc = new DayPicks(/** @type {any} */ ({ market: { _liveQuote: () => ({ last: 1003 }) }, docs: docs(), now: () => at("10:00:40", "2026-11-12"), gapMs: 0, log: quiet }));
  const item = { symbol: "AAA", side: "long", sideNum: 1, price: 1000, score: 80, plan: { entry: 1000, stop: 990, target: 1015, target2: 1025 }, tags: [] };
  const [c] = /** @type {any[]} */ (svc._recordCalls(/** @type {any} */ ([item]), at("10:00:40")));
  assert.deepEqual([c.at, c.entry, c.stop, c.target, c.target2, c.live.last], [at("10:00:40"), 1003, 993, 1018, 1028, 1003]);
});

test("Stocks of the Day: the model is given the market of the stocks it learned it from; the page's average stock stays that of all", () => {
  const core = Array.from({ length: 25 }, (_, i) => `B${i}`);
  const small = Array.from({ length: 75 }, (_, i) => `S${i}`);
  const svc = new DayPicks(/** @type {any} */ ({ market: {}, docs: docs(), universe: () => [...core, ...small], historySymbols: () => core, now: () => at("10:00"), log: quiet }));
  svc.quotes = /** @type {any} */ (Object.fromEntries([...core.map((s) => [s, { last: 100, open: 100, prevClose: 100 }]), ...small.map((s) => [s, { last: 99, open: 100, prevClose: 100 }])]));
  const m = svc._market();
  assert.equal(m.fromOpen, 0);
  assert.equal(Math.round(m.all.fromOpen * 100) / 100, -0.75);
  assert.equal(m.dec, 75);
});

test("Trade Setup after the close: the last finished session is today's, not the one before", () => {
  const now = at("16:30", "2026-11-13"); // a Friday
  const svc = new TradeSetup(/** @type {any} */ ({ market: {}, docs: docs(), now: () => now, log: quiet }));
  const fut = "AAA26NOVFUT";
  svc.state = /** @type {any} */ ({
    board: { at: new Date(at("15:35", "2026-11-13")).toISOString(), rows: [{ symbol: "AAA", future: fut, last: 103, prevClose: 100, oi: 1200 }] },
    futPrev: { date: "2026-11-13", rows: { AAA: { future: fut, date: "2026-11-12", close: 100, oi: 1000, prevDate: "2026-11-11", prevClose: 102, prevOi: 900 } } },
  });
  const kind = (/** @type {any} */ b) => Object.entries(b.lists).filter(([, l]) => /** @type {any[]} */ (l).length).map(([k]) => k).join();
  const r = svc._leanNow();
  assert.equal(r.sessionOn, false);
  assert.equal(kind(r.prev), "long build-up", "Friday against Thursday: up with more positions");
  assert.equal(kind(svc._builds().prev), "short build-up", "what stood there: Thursday against Wednesday");
});

test("the grade reads the 15-minute forecast by its name, at any second of the bar, and not one whose moment has passed", async () => {
  const { TradeCore } = require("../tradecore");
  const now = at("10:03");
  const lean = async (/** @type {any[]} */ horizons) => {
    const verdict = { symbol: "SBIN", available: true, last: 500, day: { available: true, state: "wait", side: "none", session: { minutesToSquareOff: 300, minutesToCutoff: 280 }, plan: null, movement: { last: 500 } } };
    const market = { mode: () => "kite", watchlist: () => ["SBIN"], verdict: async () => verdict, context: async () => null, flowSnapshot: () => null, quotes: async () => ({ quotes: {} }) };
    const core = new TradeCore(/** @type {any} */ ({ market, docs: docs(), now: () => now, log: quiet }));
    core.bestcast = /** @type {any} */ ({ _latest: new Map([["SBIN", { horizons }]]) });
    await core._base("SBIN").catch(() => null);
    return /** @type {any} */ (core._cards.get("SBIN")).base.forecast;
  };
  const five = { key: "5", minutes: 15, at: new Date(at("10:05")).toISOString(), lean: "down" };
  assert.deepEqual(await lean([five, { key: "15", minutes: 12, at: new Date(at("10:15")).toISOString(), lean: "up", record: { leanProven: true } }]), { lean: "up", proven: true });
  assert.equal(await lean([five, { key: "15", minutes: 15, at: new Date(at("10:00")).toISOString(), lean: "up" }]), null);
});

test("the scanner: a side with too few sessions of its own never acts on the other side's proof", () => {
  const { Scanner } = require("../scanner");
  const paid = { sessions: 40, calls: 400, net: 0.4, t: 5, avgNet: 0.4 };
  const few = { sessions: 15, calls: 45, net: -0.2, t: -1, avgNet: -0.2 };
  const say = (/** @type {any} */ own) => /** @type {any} */ (Scanner.prototype)._standing.call({ _history: () => ({ summary: { trust: paid, by: own ? { "side:short": own } : {} } }) }, "short");
  const both = /** @type {any} */ (Scanner.prototype)._standing.call({ _history: () => ({ summary: { trust: paid, by: {} } }) }, null);
  assert.equal(both.act, true, "both together are proven");
  for (const own of [few, null]) {
    assert.equal(say(own).act, false);
    assert.equal(say(own).proof, "not proven");
  }
  assert.match(say(few).text, /^sell calls have only 15 of the 20 sessions/);
});

test("the sniper stands a kind down on all its live shots, also when the table was made again last night", () => {
  const { Sniper } = require("../sniper");
  const O = require("../market/shotodds");
  const made = Array.from({ length: 600 }, (_, i) => ({ date: new Date(Date.parse("2026-01-05T00:00:00Z") + Math.floor(i / 3) * 86400000).toISOString().slice(0, 10), symbol: "AAA", setup: "orb", side: "long", backdrop: "with", bucket: "morning", band: "strong", R: i % 5 < 3 ? 1.4 : -1.1, rr: 1.5, how: i % 5 < 3 ? "target" : "stop" }));
  const store = docs();
  const shots = Array.from({ length: 30 }, (_, i) => ({ at: at("10:00") - (30 - i) * 43200000, setup: "orb", side: "long", backdrop: "with", outcome: { r: i < 5 ? 1.4 : -1.1, how: i < 5 ? "target" : "stop" } }));
  const self = { table: () => ({ cells: O.build(/** @type {any} */ (made)) }), _measured: { at: new Date(at("18:00")).toISOString() }, shots: () => shots, _doc: () => store.read("sniper.json", null) || {}, docs: { write: (/** @type {string} */ _n, /** @type {any} */ v) => store.write("sniper.json", v) }, _day: "2026-11-12", _tell() {} };
  /** @type {any} */ (Sniper.prototype)._demote.call(self);
  assert.deepEqual(Object.keys(store.read("sniper.json", null).demoted), ["long|orb|with"]);
});

test("the sniper's odds count a stock only on the days it stood in the index", async () => {
  const SB = require("../shotbench");
  const B = require("../market/bench");
  /** @type {string[]} */ const asked = [];
  const real = B.prepare;
  let s = 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  /** @type {any[]} */ const all = [];
  let c = 500;
  for (let d = 0; d < 20; d += 1) for (let k = 0; k < 75; k += 1) {
    const o = c;
    c *= 1 + (rnd() - 0.5) * 0.006;
    all.push({ t: Date.parse("2026-10-01T09:15:00+05:30") + d * 86400000 + k * 300000, o, h: Math.max(o, c) * 1.001, l: Math.min(o, c) * 0.999, c, v: 1000 });
  }
  const run = (/** @type {any} */ member) => SB.measure({ symbols: ["AAA"], bars: () => all, member, pause: async () => {} });
  const every = await run(null);
  const half = await run((/** @type {string} */ sym, /** @type {string} */ date) => (asked.push(`${sym} ${date}`), date >= "2026-10-11"));
  const none = await run(() => false);
  assert.equal(B.prepare, real);
  assert.ok(asked.includes("AAA 2026-10-12"));
  assert.ok(every.shots > half.shots && half.shots > 0, `${every.shots} ${half.shots}`);
  assert.equal(none.shots, 0);
});
