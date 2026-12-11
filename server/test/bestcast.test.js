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
  // a new model: the learned weights do not exist yet, so the prior is used
  const w = B.weightsOf(B.emptyModel(), "5", c.cands, false);
  assert.equal(w.learned, null);
  assert.equal(w.leads, false);
  assert.deepEqual(w.used, { consensus: 1 });
  const shown = B.combine(c.cands, w.used, { nowPrice: c.nowPrice });
  assert.equal(shown.price, 100.2);
  assert.equal(shown.low, 99.8);
  assert.equal(shown.high, 100.6);
  assert.equal(shown.lean, "up");
  assert.equal(shown.tier, "clear");
  assert.ok(shown.pct < 0, "measured from the live price, the consensus's 100.2 is below 'now' (100.4)");
});

test("weights follow the measured misses, shrunk toward the prior; they lead only when proven better than the prior", () => {
  const model = B.emptyModel();
  const c = B.candidatesOf({ hv: hvOf(), cv: cvOf(), key: "5", now: T0 });
  // made-up history: the live update is the sharpest, 'no change' next, the consensus the worst
  let day = 0;
  for (let i = 0; i < 400; i += 1) {
    if (i % 100 === 0) day += 1;
    const actual = 100.4 + (i % 2 ? 0.05 : -0.05);
    const rec = { key: "5", h: 1, nowPrice: 100.4, sigmaPct: 0.2, preds: { still: 100.4, forecaster: 100.1, update: actual + 0.01, consensus: 100.0, consensusUpdated: 100.35 }, prior: 100.0, learned: actual + 0.02, shown: { price: 100.0, low: 99.6, high: 100.4, lean: "down", tier: "slight" } };
    B.learn(model, rec, actual, `2026-12-0${day}`);
  }
  const w = B.weightsOf(model, "5", c.cands, false);
  assert.ok(w.learned.update > w.learned.forecaster && w.learned.update > w.learned.consensus, "the sharpest forecast weighs most");
  assert.ok(w.learned.consensus < 0.6, "the prior's pull fades as the evidence grows");
  assert.equal(w.leads, true, "400 checks over 4 sessions, missing far less than the prior: proven");
  assert.deepEqual(w.used, w.learned);
  const s = B.summaryOf(model, "5");
  assert.equal(s.checks, 400);
  assert.equal(s.sessions, 4);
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
  assert.ok(hz.scale > 1.5, `a band that holds only half the outcomes widens (${hz.scale})`);
  assert.equal(hz.lean.n, 300);
  assert.equal(hz.lean.right, 300, "both outcomes are above 100: the 'up' lean was right");
  const s = B.summaryOf(model, "15");
  assert.equal(s.bandHeld, 0.5);
  assert.equal(s.byTier.clear.calls, 300);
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
  assert.equal(h5.price, 100.2, "a new model: the prior (the consensus) leads");
  assert.equal(h5.from, 100.4);
  assert.deepEqual(h5.weights.map((w) => w.key), ["consensus"]);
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
  assert.equal(b.rows[0].h5.price, 100.2);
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
