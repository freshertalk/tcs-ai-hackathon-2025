"use strict";
// The consensus forecast: one level forecast for 5 and 15 minutes, made from the forecaster, the evidence desk, the early
// calls and the order book; kept, checked, learned; the blend leads only once its record beats the forecaster alone.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const C = require("../market/consensus");
const { Consensus, CALLS, SECTION } = require("../consensus");
const { FileDocs } = require("../docs");
const { surely } = require("./helpers/surely");

const quiet = { log() {}, error() {} };
const IST = 5.5 * 3600 * 1000;
const at = (/** @type {string} */ date, /** @type {string} */ hhmm) => Date.parse(`${date}T${hhmm}:00Z`) - IST;
const BAR = 5 * 60000;
const mkdocs = () => new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-cons-")));

// a little seeded randomness, so the test is the same every run
let seed = 11;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());

/** A made-up market: the forecaster's guess is noise, the evidence desk's edge is what really moves the price. */
function world() {
  const truth = new Map(); // `${sym}|${anchorEnd}` → { zHz, edge, y: {1, 3} }
  let now = 0;
  const sigma = 0.2;
  const price = 100;
  const cell = (/** @type {any} */ sym, /** @type {number} */ end) => {
    const k = `${sym}|${end}`;
    if (!truth.has(k)) {
      const edge = rnd() * 2 - 1;
      const zHz = gauss() * 0.5;
      truth.set(k, { zHz, edge, y: { 1: 0.8 * edge + gauss() * 0.3, 3: 0.8 * edge + gauss() * 0.3 } });
    }
    return truth.get(k);
  };
  const anchorOf = (/** @type {number} */ t) => Math.floor(t / BAR) * BAR;
  const horizon = /** @type {any} */ ({
    /**
     * @param {any} sym
     */
    async view(sym) {
      const end = anchorOf(now);
      const c = cell(sym, end);
      const horizons = [1, 2, 3, 4, 6].map((h) => {
        const s = sigma * Math.sqrt(h);
        const pct = c.zHz * s;
        return { minutes: h * 5, at: new Date(end + h * BAR).toISOString(), pct, price: Math.round(price * (1 + pct / 100) * 20) / 20, low: price * (1 + (pct - 1.04 * s) / 100), high: price * (1 + (pct + 1.04 * s) / 100), pUp: C.phi(c.zHz) };
      });
      return { available: true, trained: true, anchor: { at: new Date(end).toISOString(), price }, sigmaPct: sigma, horizons, levels: [{ name: "Day high", price: 100.6, side: "above", distPct: 0.6, p15: 0.4, p30: 0.6 }, { name: "VWAP", price: 99.7, side: "below", distPct: -0.3, p15: 0.55, p30: 0.7 }], live: null };
    },
    /**
     * @param {any} sym
     * @param {string} date
     */
    async barsFor(sym, date) {
      const out = [];
      for (const [k, c] of truth) {
        const [s, endS] = k.split("|");
        const end = Number(endS);
        if (s !== sym || new Date(end + IST).toISOString().slice(0, 10) !== date) continue;
        const startOf = (/** @type {number} */ h) => end - BAR + h * BAR; // the bar h after the anchor bar
        out.push({ t: startOf(0), o: price, h: price, l: price, c: price, v: 1 });
        for (const h of [1, 3]) {
          const cl = price * (1 + (c.y[h] * sigma * Math.sqrt(h)) / 100);
          out.push({ t: startOf(h), o: cl, h: cl, l: cl, c: cl, v: 1 });
        }
      }
      return out.sort((a, b) => a.t - b.t);
    },
    watching: () => ["AAA", "BBB"],
  });
  const evidence = {
    /**
     * @param {any} sym
     */
    async view(sym) {
      const c = cell(sym, anchorOf(now));
      const pUp = 0.5 + c.edge * 0.4;
      return { available: true, trained: true, calls: [5, 15].map((m) => ({ minutes: m, pUp, pDown: 1 - pUp, lean: c.edge > 0 ? "up" : "down", tier: "clear" })) };
    },
  };
  const ahead = { async view() { return { available: true, move: { dir: "up", on: false }, horizons: [{ key: "5", follow: { p: 0.5, usual: 0.5 }, reversal: { p: 0.4, usual: 0.4 }, momentum: { state: "steady", big: { p: 0.2, usual: 0.2 }, calm: { p: 0.2, usual: 0.2 } }, read: "Nothing unusual ahead.", tone: "none" }] }; } };
  const market = { mode: () => "kite", /**
     * @param {{ map: (arg0: (s: any) => any[]) => Iterable<readonly [PropertyKey, any]>; }} list
     */
 /**
     * @param {{ map: (arg0: (s: any) => any[]) => Iterable<readonly [PropertyKey, any]>; }} list
     */
 async quotes(list) { return { quotes: Object.fromEntries(list.map((/** @type {any} */ s) => [s, { buyQty: 5000, sellQty: 5000 }])) }; } };
  return { horizon, evidence, ahead, market, setNow: (/** @type {number} */ t) => (now = t), get now() { return now; } };
}

test("the arithmetic: the blend starts as the forecaster alone, and learns what the checks show", () => {
  const m = C.emptyModel();
  const x = C.inputsOf(/** @type {any} */ ({ hz: { pct: 0.1, low: 99.7, high: 100.5, pUp: 0.6, price: 100.1 }, sigmaPct: 0.2, h: 1, ev: { pUp: 0.7, pDown: 0.2 }, early: { run: true, dir: 1, follow: { p: 0.6, usual: 0.5 }, reversal: { p: 0.3, usual: 0.4 } }, book: { buyQty: 700, sellQty: 300 } }));
  assert.deepEqual(x, [1, 0.5, 0.5, 0.8, 0.4]);
  const f = C.forecastOf(m, 1, x, /** @type {any} */ ({ price: 100, sigmaPct: 0.2, hz: { pct: 0.1, low: 99.7, high: 100.5, pUp: 0.6, price: 100.1 } }));
  assert.equal(f.blend.pct, 0.1, "with no checks the blend says what the forecaster says");
  assert.equal(f.proven, false);
  assert.equal(C.volMultOf(/** @type {any} */ ({ momentum: { big: { p: 0.4, usual: 0.2 }, calm: { p: 0.1, usual: 0.2 } } })), 1.2);
  assert.equal(C.volMultOf(/** @type {any} */ ({ momentum: { big: { p: 0.1, usual: 0.2 }, calm: { p: 0.4, usual: 0.2 } } })), 0.85);
  assert.deepEqual(C.solve([[2, 0], [0, 4]], [2, 8]), [1, 2]);
  assert.equal(C.solve([[0, 0], [0, 0]], [1, 1]), null);
});

test("30 Dec 2026: the blend must beat no change too, and thirty stocks at one minute are not thirty proofs", () => {
  const days = Array.from({ length: 12 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
  const st = (/** @type {{ d: string; n: number; b: number; s: number; f: number; }[]} */ rows) => ({ ...C.emptyStats(), n: 1200, days, blend: { abs: 1, sq: 1, dirN: 100, dirOk: 55 }, solo: { abs: 1, sq: 1, dirN: 100, dirOk: 52 }, byDay: rows });
  const wave = (/** @type {number} */ i) => (i % 2 ? 1 : -1);
  // better than the forecaster on every session, but no better than saying nothing will change
  const noSkill = days.map((d, i) => ({ d, n: 100, b: 80 + wave(i), s: 90, f: 80 }));
  assert.equal(C.provenOf(st(noSkill)), false);
  // better than both, session after session
  assert.equal(C.provenOf(st(days.map((d, i) => ({ d, n: 100, b: 80 + wave(i), s: 90, f: 88 })))), true);
  // the whole gain comes from one session: 1,200 checks, one piece of evidence
  const oneDay = days.map((d, i) => ({ d, n: 100, b: i === 3 ? 20 : 88 + wave(i) * 0.1, s: 88, f: 88 }));
  assert.ok(surely(C.gainOver(oneDay, "b", "s").gain) > 0.05);
  assert.equal(C.provenOf(st(oneDay)), false);
  // too few sessions, and a model with no rows at all
  assert.equal(C.provenOf(st(days.slice(0, 9).map((d, i) => ({ d, n: 200, b: 80 + wave(i), s: 90, f: 88 })))), false);
  assert.equal(C.provenOf({ ...st([]), byDay: /** @type {any} */ (undefined) }), false);
});

test("a forecast for 5 and 15 minutes, led by the forecaster until the blend has proved itself; kept once per bar", async () => {
  const w = world();
  const docs = mkdocs();
  const cs = new Consensus(/** @type {any} */ ({ horizon: w.horizon, evidence: w.evidence, ahead: w.ahead, market: w.market, now: () => w.now, docs, log: quiet, isTradingDay: () => true }));
  w.setNow(at("2026-11-19", "10:05"));
  const v = await cs.view("AAA");
  assert.equal(v.available, true);
  assert.deepEqual(surely(/** @type {import("./helpers/surely").Having<typeof v, "horizons">} */ (v).horizons).map(/** @type {any} */ ((/** @type {{ key: any; minutes: any; leads: any; }} */ h) => [h.key, h.minutes, h.leads])), [["5", 5, "forecaster"], ["15", 15, "forecaster"]]);
  const h15 = surely(/** @type {import("./helpers/surely").Having<typeof v, "horizons">} */ (v).horizons)[1];
  assert.equal(h15.price, h15.forecaster.price, "the forecaster's numbers lead");
  assert.equal(surely(surely(h15.parts).book).buyShare, 0.5);
  assert.ok(surely(surely(h15.parts).evidence).pUp > 0 && surely(surely(h15.parts).evidence).pUp < 1);
  assert.equal(surely(h15.record).checks, 0);
  assert.equal(surely(/** @type {import("./helpers/surely").Having<typeof v, "firstUp">} */ (v).firstUp).name, "Day high");
  assert.equal(surely(/** @type {import("./helpers/surely").Having<typeof v, "firstDown">} */ (v).firstDown).name, "VWAP");
  assert.match(surely(/** @type {import("./helpers/surely").Having<typeof v, "headline">} */ (v).headline), /^AAA in \d+ min: about ₹[\d.]+ \(likely between ₹[\d.]+ and ₹[\d.]+\) from ₹100 — .+; led by the forecaster \(the blend is still proving itself\)\.$/);
  cs._flush();
  assert.equal(docs.items(CALLS).length, 1);
  // what the card showed is kept beside the move (4 Dec 2026), so the forecast bench can score the shown call
  const kept = docs.items(CALLS)[0];
  assert.deepEqual([kept.s[3].pUp, kept.s[3].lean, kept.s[3].low, kept.s[3].high], [Math.round(h15.pUp * 1e4) / 1e4, h15.lean, h15.low, h15.high]);
  // the same bar again: no second record
  cs._cache.clear();
  await cs.view("AAA");
  cs._flush();
  assert.equal(docs.items(CALLS).length, 1);
  await assert.rejects(cs.view("not a symbol!"), /not a valid symbol/);
});

test("checked forecasts teach the blend; once its record beats the forecaster alone it leads — and writes its rules into the skills file", async () => {
  const w = world();
  const docs = mkdocs();
  const written = /** @type {Record<string, any>} */ ({});
  const playbook = { setSection: (/** @type {string | number} */ head, /** @type {any} */ body) => (written[head] = body) };
  const cs = new Consensus(/** @type {any} */ ({ horizon: w.horizon, evidence: w.evidence, ahead: w.ahead, market: w.market, now: () => w.now, docs, playbook, log: quiet, isTradingDay: () => true }));
  const dates = ["2026-11-05", "2026-11-06", "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19"];
  const syms = ["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8"];
  for (const date of dates) {
    for (const hhmm of ["10:00", "10:30", "11:00", "11:30", "12:00", "12:30", "13:00", "13:30"]) {
      const t = at(date, hhmm);
      w.setNow(t);
      cs._cache.clear();
      for (const s of syms) await cs.view(s);
      w.setNow(t + 3 * BAR + 30000);
      await cs.score();
    }
  }
  const rec = cs.record();
  assert.ok(rec["15"].checks >= 150 && rec["15"].days === 11, JSON.stringify(rec["15"]));
  assert.equal(rec["15"].proven, true, "the blend misses less than the forecaster alone and than no change");
  assert.ok(surely(surely(rec["15"].vsNoChange).gain) > 0 && surely(surely(rec["15"].vsNoChange).t) >= 2 && surely(rec["15"].vsNoChange).days === 11, JSON.stringify(rec["15"].vsNoChange));
  // a model saved before the sessions were kept gets them from the checked forecasts still in the records
  const old = JSON.parse(JSON.stringify(cs._model));
  for (const h of [1, 3]) delete old.h[h].stats.byDay;
  cs._flush();
  docs.write("market/consensus-model.json", old);
  const again = new Consensus(/** @type {any} */ ({ horizon: w.horizon, evidence: w.evidence, ahead: w.ahead, market: w.market, now: () => w.now, docs, log: quiet, isTradingDay: () => true }));
  const was = again.record()["15"].vsForecaster;
  assert.deepEqual([surely(was).days, surely(was).n], [11, surely(rec["15"].vsForecaster).n]);
  assert.ok(Math.abs(surely(surely(was).gain) - surely(surely(rec["15"].vsForecaster).gain)) < 0.01);
  assert.ok(surely(surely(rec["15"].blend).missAvg) < surely(surely(rec["15"].forecaster).missAvg) * 0.9);
  assert.ok(rec["15"].weights.evidence > 0.4, "the weight moved to the evidence desk, which really predicts the move");
  assert.ok(Math.abs(rec["15"].weights.forecaster) < 0.5, "and away from the forecaster's noise");
  w.setNow(at("2026-11-20", "10:05"));
  cs._cache.clear();
  const v = await cs.view("S1");
  assert.equal(surely(/** @type {import("./helpers/surely").Having<typeof v, "horizons">} */ (v).horizons)[1].leads, "blend");
  // after eleven sessions the refiner's centre (the second stage, market/refine.js) has earned its place on top of the blend
  assert.equal(surely(/** @type {import("./helpers/surely").Having<typeof v, "horizons">} */ (v).horizons)[1].price, surely(surely(/** @type {import("./helpers/surely").Having<typeof v, "horizons">} */ (v).horizons)[1].refine).leads.mean ? surely(surely(/** @type {import("./helpers/surely").Having<typeof v, "horizons">} */ (v).horizons)[1].refine).price : surely(/** @type {import("./helpers/surely").Having<typeof v, "horizons">} */ (v).horizons)[1].blend.price);
  assert.match(surely(/** @type {import("./helpers/surely").Having<typeof v, "headline">} */ (v).headline), /led by the consensus/);
  // the model and the records are kept
  assert.ok(docs.read("market/consensus-model.json", null).h[3].n > 100);
  assert.ok(docs.items(CALLS).filter((r) => r.settled).length > 100);
  // the forecast bench reads them back with its own definitions
  const FB = require("../market/forecastbench");
  const fb = FB.report(FB.collect((name) => docs.items(name)));
  const c15 = fb.rows.find((r) => r.id === "consensus:15");
  assert.ok(c15 && c15.n > 100 && c15.sessions === 11, JSON.stringify(c15 && { n: c15.n, s: c15.sessions }));
  assert.ok(c15.bandN > 100 && surely(c15.bandPct) >= 0 && surely(c15.bandPct) <= 100);
  // the rules and the record go into the trading-skills file
  assert.equal(cs.teach(), true);
  assert.match(written[SECTION], /blend LEADS/);
  assert.match(written[SECTION], /Delivery \(published by NSE after the close\)/);
});

test("the sweep forecasts the stocks followed live; outside the session it does nothing", async () => {
  const w = world();
  const cs = new Consensus(/** @type {any} */ ({ horizon: w.horizon, evidence: w.evidence, ahead: w.ahead, market: w.market, now: () => w.now, docs: mkdocs(), log: quiet, isTradingDay: () => true }));
  w.setNow(at("2026-11-19", "10:05") + 50000);
  await cs.tickOnce();
  assert.equal(cs.board().today, 2);
  const cs2 = new Consensus(/** @type {any} */ ({ horizon: w.horizon, evidence: w.evidence, ahead: w.ahead, market: w.market, now: () => w.now, docs: mkdocs(), log: quiet, isTradingDay: () => true }));
  w.setNow(at("2026-11-19", "08:00"));
  await cs2.tickOnce();
  assert.equal(cs2.board().kept, 0);
});

test("the refiner rides on every forecast: the top of the book, today's volatility, its own record — kept, checked and learned, and leading nothing until proven", async () => {
  const w = world();
  w.market.quotes = async (list) => ({ quotes: Object.fromEntries(list.map((/** @type {any} */ s) => [s, { buyQty: 5000, sellQty: 5000, bid: 99.95, ask: 100.05, bidQty: 3000, askQty: 1000 }])) });
  const docs = mkdocs();
  const written = /** @type {Record<string, any>} */ ({});
  const cs = new Consensus(/** @type {any} */ ({ horizon: w.horizon, evidence: w.evidence, ahead: w.ahead, market: w.market, now: () => w.now, docs, playbook: { setSection: (/** @type {string | number} */ h, /** @type {any} */ b) => (written[h] = b) }, log: quiet, isTradingDay: () => true }));
  for (const hhmm of ["10:00", "10:30", "11:00", "11:30"]) {
    w.setNow(at("2026-11-19", hhmm));
    cs._cache.clear();
    for (const s of ["S1", "S2", "S3"]) await cs.view(s);
    w.setNow(at("2026-11-19", hhmm) + 3 * BAR + 30000);
    await cs.score();
  }
  w.setNow(at("2026-11-19", "12:05"));
  cs._cache.clear();
  const v = await cs.view("S1");
  assert.equal(surely(/** @type {import("./helpers/surely").Having<typeof v, "topOfBook">} */ (v).topOfBook).microprice, 100.03, "the heavy bid queue pulls the fair price up");
  assert.ok(/** @type {import("./helpers/surely").Having<typeof v, "volatility">} */ (v).volatility && surely(surely(/** @type {import("./helpers/surely").Having<typeof v, "volatility">} */ (v).volatility).ratio) > 0 && /session/.test(surely(/** @type {import("./helpers/surely").Having<typeof v, "volatility">} */ (v).volatility).read), JSON.stringify(/** @type {import("./helpers/surely").Having<typeof v, "volatility">} */ (v).volatility));
  const h15 = surely(/** @type {import("./helpers/surely").Having<typeof v, "horizons">} */ (v).horizons)[1];
  assert.equal(h15.refined, false, "in trial: nothing changed");
  assert.equal(h15.price, h15.forecaster.price);
  assert.deepEqual(surely(h15.refine).leads, { mean: false, band: false, bandBy: null });
  assert.ok(surely(h15.refine).record.checks > 0, "it learned from the checks");
  assert.equal(surely(h15.refine).contributions.length, 7);
  cs._flush();
  assert.ok(docs.items(CALLS).some((r) => r.rf && r.rf[3] && Array.isArray(r.rf[3].x)), "kept with the forecast");
  assert.ok(docs.read("market/consensus-model.json", null).refine.h[3].n > 0, "saved with the blend");
  assert.ok(cs.record()["15"].refine.checks > 0);
  cs.teach();
  assert.match(written[SECTION], /The refiner, a second stage/);
  assert.match(written[SECTION], /Refiner, 15 minutes: \d+ checks/);
});

test("the multi-day volatility: fitted from the stored sessions, read as today's prior, kept with each forecast for the second band", async () => {
  const w = world();
  // a stored history for the model to learn from: 12 stocks, 80 sessions of 5-minute bars whose volatility persists
  const hist = /** @type {Record<string, any>} */ ({});
  for (let i = 0; i < 12; i += 1) {
    let lv = 0;
    let c = 100;
    hist[`H${i}`] = Array.from({ length: 80 }, (_, d) => {
      lv = 0.85 * lv + 0.35 * gauss();
      const day = new Date(Date.UTC(2026, 7, 1) + d * 86400000).toISOString().slice(0, 10);
      const start = Date.parse(`${day}T03:45:00Z`);
      return [day, Array.from({ length: 75 }, (__, s) => {
        const o = c;
        c = o * Math.exp(0.002 * Math.exp(lv) * gauss());
        return { t: start + s * BAR, o, h: Math.max(o, c), l: Math.min(o, c), c, v: 1 };
      })];
    });
  }
  w.horizon.storedSymbols = () => Object.keys(hist);
  w.horizon.storedSessions = (/** @type {string | number} */ s) => hist[s] || [];
  const docs = mkdocs();
  const cs = new Consensus(/** @type {any} */ ({ horizon: w.horizon, evidence: w.evidence, ahead: w.ahead, market: w.market, now: () => w.now, docs, log: quiet, isTradingDay: () => true }));
  w.setNow(at("2026-11-19", "16:00"));
  const m = await cs.refreshVol();
  assert.ok(m && m.stocks === 12 && m.season.length === 75 && m.judge.n > 0, JSON.stringify(m && m.judge));
  assert.equal(docs.read("market/vol-model.json", null).fittedOn, "2026-11-19");
  // a forecast for S1 the next session, with the model's forecast for it
  cs._vol = { ...m, forecasts: { S1: { ratio: 1.8, after: "2026-11-19" } } };
  w.setNow(at("2026-11-20", "10:05"));
  cs._cache.clear();
  const v = await cs.view("S1");
  assert.equal(surely(/** @type {import("./helpers/surely").Having<typeof v, "volatility">} */ (v).volatility).expected, 1.8);
  assert.match(surely(surely(/** @type {import("./helpers/surely").Having<typeof v, "volatility">} */ (v).volatility).outlook), /wilder session than usual/);
  assert.ok(surely(surely(/** @type {import("./helpers/surely").Having<typeof v, "volatility">} */ (v).volatility).day) > 0);
  cs._flush();
  const kept = docs.items(CALLS).find((r) => r.symbol === "S1" && r.date === "2026-11-20");
  assert.ok(kept && kept.rf[3] && kept.rf[3].scale2 > 0, "the multi-day scale is kept with the forecast, for its band's record");
  // the evening refit runs by itself after the close
  cs._vol = undefined;
  docs.write("market/vol-model.json", null);
  w.setNow(at("2026-11-20", "15:50"));
  await cs.tickOnce();
  assert.equal(cs.volModel().fittedOn, "2026-11-20");
});

test("30 Dec 2026: a view is never served across a bar's end, and a band that leads does not change the chance of a rise", async () => {
  // 1. the cache: built two seconds before 10:35, asked for again four seconds after it
  {
    let now = Date.parse("2026-12-28T10:34:58+05:30");
    const closeAt = { [Date.parse("2026-12-28T10:30:00+05:30")]: 500, [Date.parse("2026-12-28T10:35:00+05:30")]: 503 };
    const horizon = {
      async view() {
        const end = Math.floor(now / BAR) * BAR;
        const price = closeAt[end];
        const horizons = [1, 2, 3, 4, 6].map((h) => ({ minutes: h * 5, at: new Date(end + h * BAR).toISOString(), price, pct: 0, low: price - 1, high: price + 1, pUp: 0.5 }));
        return { available: true, anchor: { at: new Date(end).toISOString(), price }, sigmaPct: 0.15, horizons, levels: [], livePrice: { price, stale: false }, nowcast: { available: false } };
      },
      watching: () => [],
    };
    const cs = new Consensus(/** @type {any} */ ({ horizon, market: { mode: () => "kite", quotes: async () => (/** @type {any} */ ({ quotes: {} })) }, docs: mkdocs(), now: () => now, log: quiet }));
    const v1 = await cs.view("SBIN");
    assert.equal(surely(/** @type {import("./helpers/surely").Having<typeof v1, "anchor">} */ (v1).anchor).price, 500);
    now += 1500; // still inside the bar: the kept view is served
    assert.equal(await cs.view("SBIN"), v1);
    now = Date.parse("2026-12-28T10:35:04+05:30"); // six seconds after it was built, but the 10:30 bar has closed at 503
    const v2 = await cs.view("SBIN");
    assert.equal(surely(/** @type {import("./helpers/surely").Having<typeof v2, "anchor">} */ (v2).anchor).price, 503, "it was the 10:34:58 view, anchored on 500: a forecast of a fall back to the last close");
  }
  // 2. the chance: the refiner's band earns the lead (its centre does not); the price band changes, the chance stays the leading forecast's own
  {
    const w = world();
    const cs = new Consensus(/** @type {any} */ ({ horizon: w.horizon, evidence: w.evidence, ahead: w.ahead, market: w.market, now: () => w.now, docs: mkdocs(), log: quiet, isTradingDay: () => true }));
    w.setNow(at("2026-11-19", "10:02"));
    const before = /** @type {any} */ (await cs.view("S1")).horizons[1];
    assert.equal(before.refine.leads.band, false);
    const m3 = cs.model().refine.h[3];
    m3.n = 200;
    m3.days = ["d1", "d2", "d3", "d4", "d5"];
    Object.assign(m3.mean.lead, { abs: 100, dirN: 200, dirOk: 110 });
    Object.assign(m3.mean.refined, { abs: 110, dirN: 200, dirOk: 100 }); // its centre misses by more: it does not lead
    m3.conf.scores = Array.from({ length: 200 }, (_, i) => (i + 1) / 280); // its usual miss is half the old band's: a much narrower band
    Object.assign(m3.conf, { n: 200, nC: 200, inC: 140, inO: 120, wC: 100, wO: 200, sC: 400, sO: 600 });
    cs._cache.clear();
    const after = /** @type {any} */ (await cs.view("S1")).horizons[1];
    assert.deepEqual([after.refine.leads.mean, after.refine.leads.band], [false, true]);
    assert.ok(after.high - after.low < (before.high - before.low) * 0.8, "the band shown is the refiner's, narrower");
    assert.equal(after.pUp, before.pUp, "the same centre, the same calibrated chance: a narrower band alone turned 54% into 60%");
    assert.equal(after.tier, before.tier);
  }
});
