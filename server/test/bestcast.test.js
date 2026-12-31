"use strict";
// The Desk's combined 5- and 15-minute forecast (server/market/bestcast.js, server/bestcast.js, 11 Dec 2026).
// Made-up views and bars only: no network, no clock, no AI.

const test = require("node:test");
const assert = require("node:assert/strict");
const B = require("../market/bestcast");
const { Bestcast } = require("../bestcast");

const T0 = Date.parse("2026-12-11T10:02:00+05:30"); // 10:02 IST: bars end 10:05, 10:10, 10:15, 10:20, 10:30
const at = (hhmm) => new Date(Date.parse(`2026-12-11T${hhmm}:00+05:30`)).toISOString();

/** A forecaster view (after its live update) as server/horizon.js gives it. */
function hvOf({ live = 100.4, leads = false, update = true } = {}) {
  const hz = (m, t, price, pUp) => ({ minutes: m, at: at(t), price, pct: price - 100, low: price - 0.6, high: price + 0.6, pUp });
  return {
    available: true,
    anchor: { at: at("10:00"), price: 100 },
    sigmaPct: 0.2,
    livePrice: live ? { price: live, stale: false } : null,
    horizons: [hz(5, "10:05", 100.1, 0.55), hz(10, "10:10", 100.2, 0.56), hz(15, "10:15", 100.3, 0.58), hz(20, "10:20", 100.3, 0.57), hz(30, "10:30", 100.4, 0.56)],
    nowcast: update ? { available: true, leads, horizons: [hz(5, "10:05", 100.45, 0.6), hz(10, "10:10", 100.5, 0.6), hz(15, "10:15", 100.55, 0.6), hz(20, "10:20", 100.55, 0.59), hz(30, "10:30", 100.6, 0.58)] } : { available: false, horizons: [] },
    notes: [],
  };
}
const cvOf = () => ({
  available: true,
  horizons: [
    { key: "5", at: at("10:05"), price: 100.2, low: 99.8, high: 100.6, pUp: 0.6 },
    { key: "15", at: at("10:15"), price: 100.35, low: 99.7, high: 101.0, pUp: 0.62 },
  ],
});

test("the candidates for a target bar: no change at the live price, the forecaster, its update, the consensus, the consensus moved", () => {
  const c = B.candidatesOf({ hv: hvOf(), cv: cvOf(), key: "5", now: T0 });
  assert.equal(c.at, at("10:05"), "5 minutes: the first bar end at least 2½ minutes away");
  assert.equal(c.nowPrice, 100.4, "the live price is 'now'");
  assert.deepEqual(Object.keys(c.cands).sort(), ["consensus", "consensusUpdated", "forecaster", "still", "update"]);
  assert.equal(c.cands.still.price, 100.4);
  assert.equal(c.cands.still.pUp, 0.5);
  assert.ok(Math.abs(c.cands.consensusUpdated.price - (100.2 + (100.45 - 100.1))) < 1e-9, "the consensus moved by what the live update added");
  const c15 = B.candidatesOf({ hv: hvOf(), cv: cvOf(), key: "15", now: T0 });
  assert.equal(c15.at, at("10:20"), "15 minutes: the first bar end at least 15 minutes away (10:17 → 10:20)");
  assert.ok(!c15.cands.consensus, "the consensus's 15-minute bar is another bar: it is not mixed in");
  // no live price: the bar's close stands for 'now'
  assert.equal(B.candidatesOf({ hv: hvOf({ live: null }), cv: null, key: "5", now: T0 }).nowPrice, 100);
  assert.equal(B.candidatesOf({ hv: { available: false }, key: "5", now: T0 }), null);
});

test("the prior is what the desk already trusts: the consensus, moved by the live update only once that update has proved itself", () => {
  const c = B.candidatesOf({ hv: hvOf(), cv: cvOf(), key: "5", now: T0 });
  assert.deepEqual(B.priorOf(c.cands, false), { consensus: 1 });
  assert.deepEqual(B.priorOf(c.cands, true), { consensusUpdated: 1 });
  assert.deepEqual(B.priorOf({ still: c.cands.still, forecaster: c.cands.forecaster }, false), { forecaster: 1 });
  // a new model: the learned weights do not exist yet, so the prior is used —
  const w = B.weightsOf(B.emptyModel(), "5", c.cands, false);
  assert.equal(w.learned, null);
  assert.equal(w.leads, false);
  assert.deepEqual(w.prior, { consensus: 1 });
  // — and since 15 Dec 2026 it is CARRIED onto the price now: at 10:02 the consensus's 100.2 (made from the 10:00 close of 100)
  // was shown "from" a live price of 100.4, a fall, beside a lean that said "up". What leads is the consensus moved by the
  // live price, so the forecast, its band and its lean all start from the price traded now.
  assert.deepEqual(w.used, { consensusUpdated: 1 });
  assert.equal(w.by, "carried");
  const shown = B.combine(c.cands, w.used, { nowPrice: c.nowPrice });
  assert.equal(shown.price, 100.55);
  assert.equal(shown.low, 100.15);
  assert.equal(shown.high, 100.95);
  assert.equal(shown.lean, "up");
  assert.equal(shown.tier, "clear");
  assert.ok(shown.pct > 0, "measured from the live price, the forecast is above 'now' (100.4), as its lean says");
  // the bar-close consensus on its own is still there to be judged; its chance is now the chance of ending above the price NOW
  const bar = B.combine(c.cands, w.prior, { nowPrice: c.nowPrice });
  assert.equal(bar.price, 100.2);
  assert.equal(bar.lean, "down", "100.2 is below the price now, and its lean says so");
  assert.equal(c.cands.consensus.pUpBar, 0.6, "what it said at the bar's close is kept beside");
});

test("weights follow the measured misses, shrunk toward the prior; they lead only when proven better than the prior", () => {
  const model = B.emptyModel();
  const c = B.candidatesOf({ hv: hvOf(), cv: cvOf(), key: "5", now: T0 });
  // made-up history: the live update is the sharpest, 'no change' next, the consensus the worst
  let day = 0;
  for (let i = 0; i < 400; i += 1) {
    if (i % 40 === 0) day += 1;
    const actual = 100.4 + (i % 2 ? 0.05 : -0.05);
    const rec = { key: "5", h: 1, nowPrice: 100.4, sigmaPct: 0.2, preds: { still: 100.4, forecaster: 100.1, update: actual + 0.01, consensus: 100.0, consensusUpdated: 100.35 }, prior: 100.0, learned: actual + 0.02, shown: { price: 100.0, low: 99.6, high: 100.4, lean: "down", tier: "slight" } };
    B.learn(model, rec, actual, `2026-12-${String(day).padStart(2, "0")}`);
  }
  const w = B.weightsOf(model, "5", c.cands, false);
  assert.ok(w.learned.update > w.learned.forecaster && w.learned.update > w.learned.consensus, "the sharpest forecast weighs most");
  assert.ok(w.learned.consensus < 0.6, "the prior's pull fades as the evidence grows");
  assert.equal(w.leads, true, "400 checks over 10 sessions, missing far less than the prior: proven");
  assert.deepEqual(w.used, w.learned);
  const s = B.summaryOf(model, "5");
  assert.equal(s.checks, 400);
  assert.equal(s.sessions, 10);
  assert.equal(s.learnedLeads, true);
  assert.ok(s.skill < 0, "what was SHOWN (the consensus) missed more than 'no change': said, not hidden");
  assert.equal(s.leanCalls, 400);
  // too few sessions: not proven, however good
  const m2 = B.emptyModel();
  for (let i = 0; i < 200; i += 1) B.learn(m2, { key: "5", h: 1, nowPrice: 100, sigmaPct: 0.2, preds: { still: 100, forecaster: 100, update: 100, consensus: 101, consensusUpdated: 100 }, prior: 101, learned: 100, shown: {} }, 100, "2026-12-01");
  assert.equal(B.provenOf(m2.h["5"]), false);
});

test("the band's scale moves until it holds about 70%; a stated lean is judged against the price at the moment of the call", () => {
  const model = B.emptyModel();
  const base = { key: "15", h: 3, nowPrice: 100, sigmaPct: 0.2, preds: { still: 100 }, prior: 100, learned: null };
  for (let i = 0; i < 300; i += 1) B.learn(model, { ...base, shown: { price: 100, low: 99.9, high: 100.1, lean: "up", tier: "clear" } }, i % 2 ? 100.5 : 100.05, "2026-12-01");
  const hz = model.h["15"];
  assert.ok(hz.scale > 1.3, `a band that holds only half the outcomes widens (${hz.scale})`);
  assert.equal(hz.lean.n, 300);
  assert.equal(hz.lean.right, 300, "both outcomes are above 100: the 'up' lean was right");
  const s = B.summaryOf(model, "15");
  assert.equal(s.bandHeld, 0.5);
  assert.equal(s.byTier.clear.calls, 300);
});

test("thirty stocks that miss together do not throw the band about; a price that ends where it began judges no lean (28 Dec 2026)", () => {
  const model = B.emptyModel();
  const base = { key: "15", h: 3, nowPrice: 100, sigmaPct: 0.2, preds: { still: 100 }, prior: 100, learned: null, shown: { price: 100, low: 99.9, high: 100.1, lean: "up", tier: "slight" } };
  for (let i = 0; i < 90; i += 1) B.learn(model, base, 101, "2026-12-28"); // three bars of one market-wide jump
  assert.ok(B.scaleOf(model, "15", 0) > 1.1 && B.scaleOf(model, "15", 0) < 1.4, `${B.scaleOf(model, "15", 0)}`);
  const before = B.summaryOf(model, "15").leanCalls;
  B.learn(model, base, 100, "2026-12-28");
  assert.equal(B.summaryOf(model, "15").leanCalls, before);
  // a record kept with the old, nervous step starts its scale again, once
  Object.assign(model.h["15"], { step: undefined, scale: 2.4, scaleBy: [2.4, 0.6, 1.9] });
  assert.equal(B.scaleOf(model, "15", 1), 1);
  model.h["15"].scaleBy[1] = 1.2;
  assert.equal(B.scaleOf(model, "15", 1), 1.2);
});

test("the service: one forecast per horizon from the views, kept once per bar, checked against its target bar, shown in the table", async () => {
  const items = {};
  const docs = {
    files: {},
    read(n, d) {
      return this.files[n] ?? d;
    },
    write(n, v) {
      this.files[n] = JSON.parse(JSON.stringify(v));
    },
    items: (c) => Object.values(items[c] || {}),
    putItems(c, list) {
      items[c] = items[c] || {};
      for (const r of list) items[c][r.id] = JSON.parse(JSON.stringify(r));
    },
    removeItems(c, ids) {
      for (const id of ids) delete (items[c] || {})[id];
    },
  };
  let clock = T0;
  const bars = [];
  for (let s = 0; s < 14; s += 1) {
    const t = Date.parse("2026-12-11T09:15:00+05:30") + s * 300000;
    bars.push({ t, o: 100, h: 100.6, l: 99.8, c: s === 9 ? 100.5 : 100.2, v: 1000 });
  }
  const horizon = { view: async () => hvOf(), watching: () => ["SBIN", "INFY"], barsFor: async () => bars };
  const consensus = { view: async () => cvOf() };
  const svc = new Bestcast({ horizon, consensus, market: { mode: () => "kite" }, docs, now: () => clock, log: { log() {}, error() {} } });
  const v = await svc.view("SBIN");
  assert.equal(v.available, true);
  assert.deepEqual(v.horizons.map((x) => x.key), ["5", "15"]);
  const h5 = v.horizons[0];
  assert.equal(h5.price, 100.55, "a new model: the prior (the consensus) leads, carried onto the price now (15 Dec 2026)");
  assert.equal(h5.from, 100.4);
  assert.deepEqual(h5.weights.map((w) => w.key), ["consensusUpdated"]);
  assert.equal(h5.basis, "live");
  assert.equal(h5.by, "carried");
  assert.equal(h5.moveKept, 1);
  assert.equal(h5.learnedLeads, false);
  assert.ok(h5.parts.update && h5.parts.still, "every forecast combined is shown beside it");
  assert.equal(Object.keys(items.bestcast_calls).length, 2, "one kept per horizon");
  clock += 3000;
  svc._cache.clear();
  await svc.view("SBIN");
  assert.equal(Object.keys(items.bestcast_calls).length, 2, "kept once per stock per 5-minute bar");
  // the table: the newest forecast of each followed stock; INFY has none yet and says why
  const b = svc.board();
  assert.equal(b.rows[0].symbol, "SBIN");
  assert.equal(b.rows[0].h5.price, 100.55);
  assert.equal(b.rows[1].available, false);
  assert.match(b.rows[1].reason, /next 5-minute bar/);
  // 10:05:30: the 5-minute forecast is checked against the 10:00–10:05 bar's close (100.5)
  clock = Date.parse("2026-12-11T10:05:30+05:30");
  assert.equal(await svc.score(), 1);
  const rec = Object.values(items.bestcast_calls).find((r) => r.key === "5");
  assert.equal(rec.settled, true);
  assert.equal(rec.actual, 100.5);
  const r5 = svc.record()["5"];
  assert.equal(r5.checks, 1);
  assert.equal(r5.leanCalls, 1);
  assert.equal(r5.leanRight, 1, "the 'up' lean (from 100.4) was right: the bar closed at 100.5");
  assert.equal(r5.bandHeld, 1);
  assert.ok(docs.files["market/bestcast-model.json"], "the record is saved");
  // the forecaster has nothing: its reason is passed on
  const none = new Bestcast({ horizon: { view: async () => ({ available: false, reason: "The market has closed.", closed: true }), watching: () => [] }, market: { mode: () => "kite" }, docs, now: () => clock, log: { log() {}, error() {} } });
  const n = await none.view("SBIN");
  assert.equal(n.available, false);
  assert.equal(n.reason, "The market has closed.");
  await assert.rejects(() => none.view("bad symbol!"), /not a valid symbol/);
});

/* ============================================================================ 15 Dec 2026: from the price now */

test("what leads is carried onto the price now; the record can overrule the carry; a lean never points against the shown price", () => {
  // no update from the forecaster (a late bar): the carry is worked out here. 10:02, the bar closed at 100 at 10:00, the
  // price is 100.4; of the five minutes to 10:05, three are left: 0.6 of the forecaster's move (+0.1) is still ahead.
  const c = B.candidatesOf({ hv: hvOf({ update: false }), cv: null, key: "5", now: T0 });
  assert.equal(c.live, true);
  assert.equal(c.fl, 0.6);
  assert.ok(Math.abs(c.cands.update.price - 100.46) < 1e-9, `100.4 + 0.6 × 0.1 (${c.cands.update.price})`);
  assert.ok(Math.abs((c.cands.update.high - c.cands.update.low) / 2 - 0.6 * Math.sqrt(0.6)) < 1e-9, "its band narrows with the square root of the time left");
  assert.ok(c.cands.update.pUp > 0.5 && c.cands.update.pUp < 0.55, "less time, less drift: the lean shrinks toward 50%");
  // the forecaster's own chance is now the chance of ending above the price NOW: its 100.1 is below 100.4
  assert.equal(c.cands.forecaster.pUpBar, 0.55);
  assert.ok(c.cands.forecaster.pUp < 0.5);
  const w = B.weightsOf(B.emptyModel(), "5", c.cands, false);
  assert.deepEqual(w.prior, { forecaster: 1 });
  assert.deepEqual(w.used, { update: 1 });
  assert.equal(w.by, "carried");
  // the record overrules the arithmetic: 80 checks on which the carried forecast missed far more than the bar-close one
  const model = B.emptyModel();
  for (let i = 0; i < 80; i += 1) B.learn(model, { key: "5", h: 1, nowPrice: 100, sigmaPct: 0.2, preds: { still: 100, forecaster: 100.02, update: 100.4 }, prior: 100.02, shown: {} }, 100, "2026-12-01");
  const w2 = B.weightsOf(model, "5", c.cands, false);
  assert.deepEqual(w2.used, { forecaster: 1 });
  assert.equal(w2.by, "prior");
  assert.deepEqual(B.mixable(model.h["5"], c.cands).sort(), ["forecaster", "still", "update"], "and the bar-close forecast is back in the mix");
  assert.deepEqual(B.mixable(B.emptyModel().h["5"], c.cands).sort(), ["still", "update"], "without that record it steps aside for its twin from the price now");
  // too few checks to overrule: the carry stands
  const few = B.emptyModel();
  for (let i = 0; i < 40; i += 1) B.learn(few, { key: "5", h: 1, nowPrice: 100, sigmaPct: 0.2, preds: { still: 100, forecaster: 100.02, update: 100.4 }, prior: 100.02, shown: {} }, 100, "2026-12-01");
  assert.equal(B.weightsOf(few, "5", c.cands, false).by, "carried");
  // a lean against the shown price is not stated
  const odd = B.combine({ a: { price: 99.9, low: 99.5, high: 100.3, pUp: 0.62 } }, { a: 1 }, { nowPrice: 100 });
  assert.equal(odd.lean, "none");
  assert.equal(odd.tier, "none");
  assert.equal(B.combine({ a: { price: 100.1, low: 99.7, high: 100.5, pUp: 0.62 } }, { a: 1 }, { nowPrice: 100 }).lean, "up");
  // without a live price there is nothing to carry: the bar's close stands for "now", as before
  const c0 = B.candidatesOf({ hv: hvOf({ live: null, update: false }), cv: cvOf(), key: "5", now: T0 });
  assert.equal(c0.live, false);
  assert.ok(!c0.cands.update && !c0.cands.consensusUpdated);
  assert.equal(c0.cands.consensus.pUp, 0.6);
  assert.deepEqual(B.weightsOf(B.emptyModel(), "5", c0.cands, false).used, { consensus: 1 });
});

test("the size of the move is calibrated on the record: moves the outcomes do not follow shrink toward 'no change'", () => {
  const model = B.emptyModel();
  assert.equal(B.betaOf(model.h["5"]), 1, "no record: the move is shown as forecast");
  // 300 forecast moves of ±0.2 that the outcomes ignore (they go ±0.1 whatever was forecast)
  const day = (i) => `2026-12-${String(1 + Math.floor(i / 60)).padStart(2, "0")}`; // sixty checks a session, five sessions
  for (let i = 0; i < 300; i += 1) B.learn(model, { key: "5", h: 1, nowPrice: 100, sigmaPct: 0.2, preds: { still: 100 }, raw: i % 2 ? 100.2 : 99.8, shown: {} }, i % 4 < 2 ? 100.1 : 99.9, day(i));
  const beta = B.betaOf(model.h["5"]);
  assert.ok(beta < 0.4, `the moves told nothing, so little of a move is kept (${beta})`);
  assert.equal(B.summaryOf(model, "5").moveKept, beta);
  const cands = { a: { price: 100.4, low: 100, high: 100.8, pUp: 0.66 } };
  const full = B.combine(cands, { a: 1 }, { nowPrice: 100 });
  const kept = B.combine(cands, { a: 1 }, { nowPrice: 100, beta });
  assert.equal(full.price, 100.4);
  assert.ok(kept.price < 100.2 && kept.price >= 100, `the shown move shrinks toward the price now (${kept.price})`);
  assert.ok(kept.pUp < full.pUp && kept.pUp >= 0.5, "and the lean with it (all the way to 50% where nothing is kept)");
  const half = B.combine(cands, { a: 1 }, { nowPrice: 100, beta: 0.5 });
  assert.ok(half.pUp < full.pUp && half.pUp > 0.5 && half.price === 100.2, "half of the move, and a smaller lean");
  assert.equal(B.weightsOf(model, "5", cands, false).beta, beta);
  // outcomes that follow the forecast moves: all of the move is kept
  const good = B.emptyModel();
  for (let i = 0; i < 300; i += 1) B.learn(good, { key: "5", h: 1, nowPrice: 100, sigmaPct: 0.2, preds: { still: 100 }, raw: i % 2 ? 100.2 : 99.8, shown: {} }, i % 2 ? 100.2 : 99.8, day(i));
  assert.ok(Math.abs(B.betaOf(good.h["5"]) - 1) < 0.01);
  // outcomes that run twice as far: a move is never stretched (30 Dec 2026: it was, by up to a quarter)
  const far = B.emptyModel();
  for (let i = 0; i < 300; i += 1) B.learn(far, { key: "5", h: 1, nowPrice: 100, sigmaPct: 0.2, preds: { still: 100 }, raw: i % 2 ? 100.1 : 99.9, shown: {} }, i % 2 ? 100.2 : 99.8, day(i));
  assert.equal(B.betaOf(far.h["5"]), 1);
  // a record kept before 15 Dec 2026 has none of the new counters: it gets them and keeps its checks
  const old = B.emptyModel();
  delete old.h["5"].mz;
  delete old.h["5"].ph;
  delete old.h["5"].scaleBy;
  delete old.h["5"].comb.lead;
  old.h["5"].scale = 1.3;
  old.h["5"].checks = 77;
  assert.equal(B.betaOf(old.h["5"]), 1);
  assert.equal(B.scaleOf(old, "5", 2), 1.3, "each third of the bar starts from the scale learned so far");
  assert.equal(B.summaryOf(old, "5").checks, 77);
  assert.equal(B.phi(0).toFixed(6), "0.500000");
  assert.ok(Math.abs(B.probit(B.phi(0.7)) - 0.7) < 1e-4 && Math.abs(B.probit(0.6) - 0.2533) < 1e-3);
});

test("a stock open on the Desk is checked in each third of the bar; the table carries a kept forecast onto the price now", async () => {
  const items = {};
  const docs = {
    files: {},
    read(n, d) {
      return this.files[n] ?? d;
    },
    write(n, v) {
      this.files[n] = JSON.parse(JSON.stringify(v));
    },
    items: (c) => Object.values(items[c] || {}),
    putItems(c, list) {
      items[c] = items[c] || {};
      for (const r of list) items[c][r.id] = JSON.parse(JSON.stringify(r));
    },
    removeItems() {},
  };
  let clock = Date.parse("2026-12-11T10:00:20+05:30");
  const bars = [];
  for (let s = 0; s < 14; s += 1) bars.push({ t: Date.parse("2026-12-11T09:15:00+05:30") + s * 300000, o: 100, h: 100.9, l: 99.8, c: 100.6, v: 1000 });
  const svc = new Bestcast({ horizon: { view: async () => hvOf(), watching: () => ["SBIN"], barsFor: async () => bars }, consensus: { view: async () => cvOf() }, market: { mode: () => "kite" }, docs, now: () => clock, log: { log() {}, error() {} } });
  const look = async (hhmmss) => {
    clock = Date.parse(`2026-12-11T${hhmmss}+05:30`);
    svc._cache.clear();
    return svc.view("SBIN");
  };
  await look("10:00:20");
  assert.equal(Object.keys(items.bestcast_calls).length, 2, "the first third: one per horizon");
  await look("10:02:00");
  await look("10:02:40");
  assert.equal(Object.keys(items.bestcast_calls).length, 4, "the middle third: one more per horizon, kept once");
  const v = await look("10:04:00");
  assert.equal(Object.keys(items.bestcast_calls).length, 6, "the last third: one more");
  const ids = Object.keys(items.bestcast_calls).filter((id) => id.includes("|5|"));
  assert.deepEqual(ids.map((id) => id.split("|")[3] || "0").sort(), ["0", "1", "2"]);
  assert.deepEqual(Object.values(items.bestcast_calls).filter((r) => r.key === "5").map((r) => r.ph).sort(), [0, 1, 2]);
  assert.ok(Object.values(items.bestcast_calls).every((r) => Number.isFinite(r.lead) && Number.isFinite(r.raw)), "what led and the move as weighed are kept for the check");
  // the table: as made, and carried onto a price that has moved on to 101
  const h5 = v.horizons.find((x) => x.key === "5");
  const plain = svc.rows()[0];
  assert.equal(plain.h5.from, 100.4);
  assert.equal(plain.h5.price, h5.price);
  assert.equal(svc.rows({ prices: { SBIN: 100.4 } })[0].h5.price, h5.price, "a price that has not moved: nothing to carry");
  const moved = svc.rows({ prices: { SBIN: 101 } })[0];
  assert.equal(moved.h5.from, 101);
  assert.ok(Math.abs(moved.h5.price - (101 + (h5.price - 100.4))) < 0.051, `all of the move is still ahead at the moment it was made (${moved.h5.price})`);
  clock += 3 * 60000; // three of the six minutes to 10:10 have passed: half the move is left
  const later = svc.rows({ prices: { SBIN: 101 } })[0];
  assert.ok(Math.abs(later.h5.price - (101 + (h5.price - 100.4) / 2)) < 0.051, `half of the move is left (${later.h5.price})`);
  assert.ok(later.h5.high - later.h5.low < moved.h5.high - moved.h5.low, "and the band is narrower");
  assert.equal(svc.board({ prices: { SBIN: 101 } }).rows[0].h5.from, 101);
  // the checks: every third is in the record
  clock = Date.parse("2026-12-11T10:21:00+05:30");
  assert.equal(await svc.score(), 6);
  const rec = svc.record()["5"];
  assert.deepEqual(rec.byPhase.map((q) => [q.phase, q.checks]), [["early", 1], ["middle", 1], ["late", 1]]);
  assert.equal(rec.moveChecks, 3);
});

test("28 Dec 2026: a stated lean counts in a trade's grade only when it is right beyond luck over ten sessions or more", () => {
  const hz = (days) => ({ leanDays: Object.fromEntries(days.map((d, i) => [`2026-12-${String(i + 1).padStart(2, "0")}`, d])) });
  assert.equal(B.leanProvenOf(hz([[100, 60]])), false, "one session is one piece of evidence");
  assert.equal(B.leanProvenOf(hz(Array.from({ length: 12 }, () => [20, 12]))), true, "60% of 240, every session");
  assert.equal(B.leanProvenOf(hz(Array.from({ length: 12 }, (_, i) => (i % 2 ? [20, 20] : [20, 4])))), false, "60% too, but all right one day and wrong the next");
  assert.equal(B.leanProvenOf(hz(Array.from({ length: 12 }, () => [20, 10]))), false);
  assert.equal(B.leanProvenOf({}), false);
});

test("30 Dec 2026: a strength of lean the record speaks against is held back, judged all the same, and comes back at 53%", () => {
  const model = B.emptyModel();
  const base = { key: "15", h: 3, nowPrice: 100, sigmaPct: 0.2, preds: { still: 100 }, prior: 100, learned: null };
  const call = (tier, right, heldBack = false) =>
    B.learn(model, { ...base, shown: { price: 100, low: 99.9, high: 100.1, lean: heldBack ? "none" : "up", tier: heldBack ? "none" : tier }, ...(heldBack ? { would: { lean: "up", tier } } : {}) }, right ? 100.2 : 99.8, "2026-12-29");
  const lean = { price: 100.1, low: 99.9, high: 100.3, pct: 0.1, pUp: 0.56, lean: "up", tier: "slight" };
  // too few calls: nothing is held, however bad
  for (let i = 0; i < 40; i += 1) call("slight", i % 5 === 0);
  assert.equal(B.heldOf(model, "15", "slight"), null);
  assert.equal(B.stated(model, "15", lean).lean, "up");
  assert.equal(B.stated(model, "15", lean).held, null);
  // sixty and more, right four times in ten: held back; the forecast says no lean and a coin, its price and band stand
  for (let i = 0; i < 60; i += 1) call("slight", i % 5 < 2);
  const held = B.heldOf(model, "15", "slight");
  assert.ok(held && held.of === "slight" && held.right < 0.5 && held.calls >= 60, JSON.stringify(held));
  const st = B.stated(model, "15", lean);
  assert.deepEqual([st.lean, st.tier, st.pUp, st.price, st.low, st.high], ["none", "none", 0.5, 100.1, 99.9, 100.3]);
  assert.deepEqual(st.would, { lean: "up", tier: "slight", pUp: 0.56 });
  assert.deepEqual(B.summaryOf(model, "15").leanHeld, ["slight", "clear", "strong"], "a strength with no record of its own goes by every strength together");
  assert.equal(B.heldOf(model, "15", "clear").of, "all");
  assert.equal(B.heldOf(model, "5", "slight"), null, "each horizon has its own record");
  // "no lean" passes through untouched
  assert.equal(B.stated(model, "15", { ...lean, lean: "none", tier: "none", pUp: 0.51 }).pUp, 0.51);
  // held back, it is judged all the same: not on the record of stated leans, but on the fading one
  const statedCalls = B.summaryOf(model, "15").leanCalls;
  let n = 0;
  while (B.heldOf(model, "15", "slight") && n < 400) {
    call("slight", true, true);
    n += 1;
  }
  assert.equal(B.summaryOf(model, "15").leanCalls, statedCalls);
  assert.ok(n > 30 && n < 120, `it takes a run of right calls to come back (${n})`);
  const back = B.summaryOf(model, "15").leanLately.slight;
  assert.ok(back.right >= 0.53, `${back.right}`);
  assert.equal(B.stated(model, "15", lean).lean, "up");
  // …and a lean that is then right every other time does not flicker off again
  for (let i = 0; i < 100; i += 1) call("slight", i % 2 === 1);
  assert.equal(B.heldOf(model, "15", "slight"), null);
});

test("30 Dec 2026: a record kept before starts its fading record from the stated one", () => {
  const model = B.emptyModel();
  delete model.h["15"].leanSh;
  delete model.h["15"].leanHold;
  model.h["15"].leanBy = { slight: [670, 332], clear: [71, 25], strong: [0, 0] }; // the live record of 30 Dec 2026
  const s = B.summaryOf(model, "15");
  assert.deepEqual(s.leanHeld, ["slight", "clear", "strong"]);
  assert.deepEqual([s.leanLately.slight.calls, s.leanLately.clear.calls, s.leanLately.strong.calls], [300, 71, 0]);
  assert.equal(s.leanLately.clear.right, 0.3521);
  // a good record holds nothing back; a strength with few calls of its own goes by all of them
  const m2 = B.emptyModel();
  delete m2.h["5"].leanSh;
  m2.h["5"].leanBy = { slight: [200, 112], clear: [10, 3], strong: [0, 0] };
  assert.deepEqual(B.summaryOf(m2, "5").leanHeld, []);
});

test("30 Dec 2026: the service states no lean the record holds back, says on what record, and goes on judging it", async () => {
  const items = {};
  const docs = {
    files: {},
    read(n, d) {
      return this.files[n] ?? d;
    },
    write(n, v) {
      this.files[n] = JSON.parse(JSON.stringify(v));
    },
    items: (c) => Object.values(items[c] || {}),
    putItems(c, list) {
      items[c] = items[c] || {};
      for (const r of list) items[c][r.id] = JSON.parse(JSON.stringify(r));
    },
    removeItems() {},
  };
  let clock = T0;
  const bars = [];
  for (let s = 0; s < 14; s += 1) bars.push({ t: Date.parse("2026-12-11T09:15:00+05:30") + s * 300000, o: 100, h: 100.6, l: 99.8, c: s === 9 ? 100.5 : 100.2, v: 1000 });
  const svc = new Bestcast({ horizon: { view: async () => hvOf(), watching: () => ["SBIN"], barsFor: async () => bars }, consensus: { view: async () => cvOf() }, market: { mode: () => "kite" }, docs, now: () => clock, log: { log() {}, error() {} } });
  const free = (await svc.view("SBIN", { keep: false })).horizons[0];
  assert.equal(free.lean, "up");
  assert.equal(free.held, null);
  // the record so far: leans of that strength right 40% of 100 calls
  svc.model().h["5"].leanSh[free.tier] = [100, 40];
  svc.model().h["5"].leanHold = { [free.tier]: true };
  svc._cache.clear();
  const v = await svc.view("SBIN");
  const h5 = v.horizons[0];
  assert.deepEqual([h5.lean, h5.tier, h5.pUp], ["none", "none", 0.5]);
  assert.deepEqual(h5.held, { tier: free.tier, calls: 100, right: 0.4, of: free.tier });
  assert.equal(h5.tierRecord, null);
  assert.equal(h5.price, free.price, "the price forecast is the same");
  assert.equal(svc.board().rows[0].h5.lean, "none");
  const kept = Object.values(items.bestcast_calls).find((r) => r.key === "5");
  assert.deepEqual(kept.would, { lean: "up", tier: free.tier });
  assert.equal(kept.shown.lean, "none");
  clock = Date.parse("2026-12-11T10:05:30+05:30");
  assert.equal(await svc.score(), 1);
  const r5 = svc.record()["5"];
  assert.equal(r5.leanCalls, 0, "nothing was stated, so the stated record has no call");
  assert.equal(r5.leanLately[free.tier].calls, 101, "…but the lean it would have stated was judged (and was right)");
  // 31 Dec 2026: with the evidence desk's record behind it, its lean stands where the forecast's own is held back
  clock = T0 - 60000; // 10:01, the first third of the bar
  svc.consensus = { view: async () => ({ ...cvOf(), horizons: cvOf().horizons.map((x) => ({ ...x, parts: { evidence: { lean: "up", tier: "slight", pUp: 0.4, pDown: 0.3 } } })) }) };
  svc.model().h["5"].help = { seeded: true, on: true, days: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`2026-11-${10 + i}`, [40, 23]])) };
  svc._cache.clear();
  const e5 = (await svc.view("SBIN")).horizons[0];
  assert.deepEqual([e5.lean, e5.tier, e5.held, e5.helped.calls, e5.tierRecord], ["up", "slight", null, 480, null]);
  assert.equal(svc.board().rows[0].h5.lean, "up");
  const kept2 = Object.values(items.bestcast_calls).filter((r) => r.key === "5").pop();
  assert.deepEqual([kept2.help, kept2.helped, kept2.would.lean, kept2.shown.lean], ["up", true, "up", "up"]);
  assert.ok(r5.leanLately[free.tier].right > 0.4);
  assert.match(v.checkRule, /not stated until its record shows 53% again/);
});

test("30 Dec 2026: how much of a move is kept is judged on sessions, not on the last hours' checks", () => {
  // thirty stocks at one bar miss together. Each session: 100 checks whose outcomes follow the forecast by `share` that day
  const rec = (i, x = {}) => ({ key: "15", h: 3, nowPrice: 100, sigmaPct: 0.2, preds: { still: 100 }, raw: i % 2 ? 100.1 : 99.9, shown: {}, ...x });
  const play = (shares) => {
    const m = B.emptyModel();
    shares.forEach((sh, k) => {
      for (let i = 0; i < 100; i += 1) B.learn(m, rec(i), 100 + (i % 2 ? 0.1 : -0.1) * sh, `2026-12-${String(k + 1).padStart(2, "0")}`);
    });
    return B.betaOf(m.h["15"]);
  };
  // one bad session, or two, decide nothing (it read 0 after three hours of one)
  assert.equal(play([-1.5]), 1);
  assert.equal(play([-1.5, -1.5]), 1);
  // sessions that disagree wildly leave it near 1; sessions that agree move it to what they say
  assert.ok(play([3, -2, 3.5, -3]) > 0.7, `${play([3, -2, 3.5, -3])}`);
  const agreed = play([0.45, 0.55, 0.5, 0.52, 0.48]);
  assert.ok(Math.abs(agreed - 0.5) < 0.02, `${agreed}`);
  assert.equal(play([-0.2, 0.1, -0.1, 0, -0.3, -0.1]), 0, "moves the outcomes never follow are not shown");
  // seven sessions that follow it in full and one strong one today: today does not take over
  assert.ok(play([1, 1.1, 0.9, 1, 1, 1.1, 0.9, 6]) <= 1);

  // a model saved before this day has no sessions: they are counted once from the forecasts still kept
  const old = B.emptyModel();
  old.h["15"].mz = { dd: 1, dy: 5, n: 8188 };
  const kept = [];
  for (let k = 0; k < 6; k += 1) for (let i = 0; i < 100; i += 1) kept.push(rec(i, { date: `2026-12-${String(k + 1).padStart(2, "0")}`, settled: true, actual: 100 + (i % 2 ? 0.1 : -0.1) * (0.5 + 0.02 * (k % 3)) }));
  kept.push(rec(1, { date: "2026-12-07", settled: false }), rec(1, { date: "2026-12-07", settled: true, void: true }));
  assert.equal(B.seedShares(old, kept), 600);
  assert.ok(Math.abs(B.betaOf(old.h["15"]) - 0.52) < 0.02);
  const s = B.summaryOf(old, "15");
  assert.deepEqual([s.moveChecks, s.moveSessions], [600, 6]);
  assert.equal(B.seedShares(old, kept), 0, "once");
});

test("31 Dec 2026: the evidence desk's lean is judged beside every forecast and stated only while its own record carries it", async () => {
  const day = (i) => new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10);
  const base = { key: "5", h: 1, nowPrice: 100, sigmaPct: 0.2, preds: { still: 100 }, prior: 100, raw: 100, shown: { price: 100, low: 99, high: 101, lean: "none", tier: "none", pUp: 0.5 }, help: "up" };
  const none = { price: 100, pct: 0, lean: "none", tier: "none", pUp: 0.5, held: { tier: "slight", calls: 300, right: 0.45, of: "slight" }, would: { lean: "down", tier: "slight", pUp: 0.44 } };
  const m = B.emptyModel();
  const run = (from, to, right) => {
    for (let d = from; d < to; d += 1) for (let i = 0; i < 40; i += 1) B.learn(m, base, i < right + (d % 3) - 1 ? 100.1 : 99.9, day(d));
  };
  run(0, 9, 23);
  assert.equal(B.withHelp(m, "5", none, "up").lean, "none", "nine sessions are too few, however many calls");
  assert.equal(B.summaryOf(m, "5").evidence.stated, false);
  run(9, 12, 23);
  const s = B.withHelp(m, "5", none, "up");
  const r = B.summaryOf(m, "5").evidence;
  assert.deepEqual([r.calls, r.sessions, r.stated], [480, 12, true]);
  assert.deepEqual([s.lean, s.tier, s.held, s.helped.calls, s.own.pUp], ["up", "slight", null, 480, 0.5]);
  assert.ok(s.pUp > 0.53 && s.pUp < 0.54, `half of what the record says: ${s.pUp}`);
  assert.ok(Math.abs(B.withHelp(m, "5", none, "down").pUp + s.pUp - 1) < 1e-9);
  assert.equal(B.withHelp(m, "5", { ...none, pct: -0.05 }, "up").lean, "none", "never against the forecast's own price");
  assert.equal(B.withHelp(m, "5", { ...none, lean: "down" }, "up").lean, "down", "a lean of its own stands");
  assert.equal(B.withHelp(m, "15", none, "up").lean, "none", "each horizon has its own record");
  // its leans are not the arithmetic's: neither the tier record nor the fading record takes them
  const was = JSON.stringify([m.h["5"].leanSh, m.h["5"].leanBy]);
  B.learn(m, { ...base, shown: { ...base.shown, lean: "up", tier: "slight" }, helped: true }, 100.1, day(12));
  assert.equal(JSON.stringify([m.h["5"].leanSh, m.h["5"].leanBy]), was);
  // it goes out by itself
  run(13, 33, 18);
  assert.equal(B.summaryOf(m, "5").evidence.stated, false);
  assert.equal(B.withHelp(m, "5", none, "up").lean, "none");
});

test("31 Dec 2026: the evidence desk's kept calls start that record once, from the price they were read at", () => {
  const call = (date, side, lp, y, extra = {}) => ({ date, symbol: "A", settled: true, price: 100, sigma: 0.002, lp, c: { 1: [0.4, 0.3, side, 0, 0], 3: [0.4, 0.3, 0, -1, 0] }, actual: { 1: y, 3: y }, ...extra });
  const m = B.emptyModel();
  const list = [
    call("2026-12-10", 1, 99.95, 0.5), // 100.1 against 99.95: right
    call("2026-12-10", 1, 100.2, 0.5), // up from the close, down from the price it was read at: wrong
    call("2026-12-10", 1, 100, 0.5), // the close itself may be a stand-in for a missing quote: left out
    call("2026-12-10", 1, null, 0.5),
    call("2026-12-11", -1, 100.2, 0.5),
    call("2026-12-12", 1, 99.9, 0.5), // today: judged by the Desk's own checks
    call("2026-12-11", 1, 99.9, 0.5, { void: true }),
  ];
  assert.equal(B.seedHelp(m, list, "2026-12-12"), 3);
  assert.deepEqual(m.h["5"].help.days, { "2026-12-10": [2, 1], "2026-12-11": [1, 1] });
  assert.equal(B.seedHelp(m, list, "2026-12-12"), 0, "once");
});

test("31 Dec 2026: carried onto the price now, a lean the record holds back stays held back, and none stands against the shown price", () => {
  const svc = new Bestcast({ horizon: {}, market: {}, docs: { read: () => null, items: () => [], write() {}, putItems() {} }, now: () => T0, log: { log() {}, error() {} } });
  const m = svc.model();
  Object.assign(m.h["15"], { leanSh: { slight: [330, 160], clear: [330, 190], strong: [0, 0] }, leanHold: { slight: true, clear: false } });
  const made = T0 - 10 * 60000;
  const view = (x) => ({ available: true, asOf: new Date(made).toISOString(), horizons: [{ key: "15", at: at("10:10"), from: 500, price: 501, low: 498, high: 504, ...x }] });
  // "clear" when it was made; by now only "slight" is left of it, and slight leans have been wrong more often than right
  const c = svc._carried(view({ pUp: 0.61, lean: "up", tier: "clear" }), 500.5, T0).horizons[0];
  assert.deepEqual([c.lean, c.tier, c.pUp], ["none", "none", 0.5]);
  assert.equal(c.would.lean, "up");
  assert.ok(c.held);
  // held back when it was made: carried from what the arithmetic came to, not from the coin it was stated as
  const h = svc._carried(view({ pUp: 0.5, lean: "none", tier: "none", would: { lean: "up", tier: "slight", pUp: 0.58 }, held: { tier: "slight" } }), 500.5, T0).horizons[0];
  assert.deepEqual([h.lean, h.pUp], ["none", 0.5]);
  assert.ok(!h.would || h.would.pUp > 0.5);
  // "a rise is more likely" with the forecast below the price now
  const a = svc._carried(view({ pUp: 0.7, price: 499, lean: "up", tier: "strong" }), 500.5, T0).horizons[0];
  assert.ok(a.price < 500.5);
  assert.equal(a.lean, "none");
});
