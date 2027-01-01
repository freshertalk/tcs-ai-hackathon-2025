"use strict";
// Records that tell the truth (1 January 2027): a split, a break in the feed, a price that did not move, a run that failed half-way,
// a card opened in the morning. Each of these taught something false before.

const test = require("node:test");
const assert = require("node:assert/strict");
const D = require("../market/daypicks");
const FC = require("../market/openfc");
const S = require("../market/scan");
const E = require("../market/evidence");
const H = require("../market/horizon");
const M = require("../market/morning");
const WALL = require("../market/wall");
const { Scanner } = require("../scanner");
const { Evidence } = require("../evidence");
const { Morning } = require("../morning");
const { CallCards, COLLECTION } = require("../callcard");

/** @typedef {any} Any */

const at = (/** @type {string} */ date, /** @type {string} */ hm) => Date.parse(`${date}T${hm}:00+05:30`);
/** @returns {Any} */
function memDocs() {
  /** @type {Map<string, Map<string, Any>>} */ const it = new Map();
  /** @type {Map<string, Any>} */ const d = new Map();
  return {
    items: (/** @type {string} */ n) => [...(it.get(n) || new Map()).values()],
    putItems: (/** @type {string} */ n, /** @type {Any[]} */ l) => {
      if (!it.has(n)) it.set(n, new Map());
      for (const r of l) /** @type {Map<string, Any>} */ (it.get(n)).set(r.id, r);
    },
    removeItems: () => undefined,
    read: (/** @type {string} */ k, /** @type {Any} */ f) => (d.has(k) ? d.get(k) : f),
    write: (/** @type {string} */ k, /** @type {Any} */ v) => d.set(k, v),
  };
}

test("Stocks of the Day: the moves and the volume are those of whole candles, live as in training", () => {
  const bars = [];
  let p = 100;
  for (let k = 0; k < 12; k += 1) {
    const o = p;
    p += k % 3 ? 0.4 : -0.3;
    bars.push({ t: at("2026-12-07", "09:15") + k * 300000, o, h: Math.max(o, p) + 0.1, l: Math.min(o, p) - 0.1, c: p, v: 1000 });
  }
  const A = D.analyse(/** @type {Any} */ (bars));
  const st = /** @type {Any} */ ({ atrPct: 2, atr: 2, avgVol: 75000, prevClose: 99, ema20: 98 });
  const training = /** @type {Any} */ (D.readAt(A, 11, st, { usual: 12000 }));
  const live = /** @type {Any} */ (D.readAt(A, 11, st, { usual: 12000, price: p + 1.5 }));
  for (const k of ["mom5Pct", "mom15Pct", "mom60Pct", "rvol", "surge"]) assert.equal(live[k], training[k], k);
  assert.equal(live.price, p + 1.5, "the plan still starts at the price now");
});

test("the opening forecast: a split morning teaches its stock nothing", () => {
  /** @type {Any[]} */ const recs = [];
  for (let d = 1; d <= 20; d += 1)
    for (let s = 0; s < 6; s += 1) {
      const g = ((d * 7 + s * 3) % 11) / 10 - 0.5;
      recs.push({ symbol: `S${s}`, date: `2026-11-${String(d).padStart(2, "0")}`, gapPct: g, blendPct: g, bias: 0, experts: { index: g, pattern: g }, band: { v: 2, halfRaw: 0.35, halfPct: 0.35 }, actual: { gapPct: g + (((d + s) % 5) - 2) / 10 } });
    }
  const clean = /** @type {Any} */ (FC.learnFrom(recs));
  const split = /** @type {Any} */ (FC.learnFrom(recs.map((r) => (r.symbol === "S3" && r.date === "2026-11-20" ? { ...r, actual: { gapPct: -50 } } : r))));
  assert.ok(Math.abs(split.bySymbol.S3.bias - clean.bySymbol.S3.bias) < 0.05, `${clean.bySymbol.S3.bias} → ${split.bySymbol.S3.bias}`);
  assert.ok(split.stats.maePct < clean.stats.maePct + 0.02);
});

test("a kept call over a split is scored on one share, by the close kept with it or, for an older one, by the split itself", async () => {
  const days = ["2026-12-04", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-14"];
  const call = { id: "A|2026-12-07|5", symbol: "A", date: "2026-12-07", h: 5, from: 1000, direction: "up", pUp: 0.6, predPct: 1, low68: 960, high68: 1045, low90: 930, high90: 1080, stop: 950, targets: [1100] };
  const score = async (/** @type {number} */ f, /** @type {Any} */ ref) => {
    const docs = memDocs();
    docs.putItems(COLLECTION, [{ ...call, ref }]);
    const candles = days.map((t, i) => ({ t: `${t}T00:00:00+05:30`, o: (996 + i * 4) * f, h: (1002 + i * 4) * f, l: (992 + i * 4) * f, c: (996 + i * 4) * f, v: 1 }));
    const svc = new CallCards(/** @type {Any} */ ({ docs, market: { candles: async () => ({ candles }) }, now: () => at("2026-12-15", "18:00") }));
    await svc.score();
    const { close, ...rest } = docs.items(COLLECTION)[0].actual;
    return rest;
  };
  const plain = await score(1, { date: "2026-12-04", c: 996 });
  assert.equal(plain.movePct, 2);
  assert.equal(plain.hitStop, false);
  assert.deepEqual(await score(0.5, { date: "2026-12-04", c: 996 }), plain);
  assert.deepEqual(await score(0.8, { date: "2026-12-04", c: 996 }), plain, "a 1:4 bonus");
  assert.deepEqual(await score(0.5, undefined), plain);
});

test("a card opened in the session's hours allows for what is left of the day; one after the close is as it was", () => {
  const CC = /** @type {Any} */ (require("../market/callcard"));
  const DF = require("../market/dailyfc");
  let seed = 31;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const g = () => rnd() + rnd() + rnd() + rnd() - 2;
  /** @type {Any[]} */ const bars = [];
  let p = 500;
  for (let d = 0, day = at("2026-03-02", "09:15"); d < 130; day += 86400000) {
    if ([0, 6].includes(new Date(day).getUTCDay())) continue;
    d += 1;
    p *= 1 + g() * 0.01;
    for (let k = 0; k < 75; k += 1) {
      const o = p;
      p *= 1 + g() * 0.0025;
      bars.push({ t: day + k * 300000, o, h: Math.max(o, p), l: Math.min(o, p), c: p, v: 1000 });
    }
  }
  const bench = { rows: [], daily: DF.bench([{ symbol: "A", days: DF.dailyOf(bars) }]) };
  const part = bars.slice(0, bars.length - 72); // 9:30
  const width = (/** @type {number} */ now, /** @type {number} */ h) => {
    const f = CC.compose({ symbol: "A", bars: part, bench, now }).horizons.find((/** @type {Any} */ x) => x.h === h);
    return f.range68.high - f.range68.low;
  };
  const t = part[part.length - 1].t;
  const evening = t + 9 * 3600000;
  const left = 0.75 * WALL.paceAt(570) ** 2;
  for (const h of [1, 5]) {
    const r = width(t + 300000, h) / width(evening, h);
    assert.ok(Math.abs(r - Math.sqrt((h + left) / h)) < 0.01, `h ${h}: ${r}`);
  }
});

test("the scanner marks a lean only on a price of now, not one from before a break in the feed", () => {
  const t = at("2026-12-30", "11:00");
  const run = (/** @type {number} */ tickAt) => {
    const rec = /** @type {Any} */ (S.newRecord("2026-12-30"));
    S.addLeans(rec, /** @type {Any} */ ([{ symbol: "A", ready: true, next: { dir: "up", strength: "strong" }, f: { last: 100, atr5: 0.5 } }]), t);
    S.addKnowledge(rec, /** @type {Any} */ ([{ symbol: "A", ready: true, f: { last: 100, knowledge: { vote: 0.5 } } }]), t);
    const now = t + 15 * 60000;
    const me = { rows: new Map(), niftyRow: null, states: new Map([["A", { tick: { last: 100.3, at: tickAt } }]]), rec, now: () => now, lastBar: S.bucket(now), state: "live", _view: {}, _set() {}, _push() {}, _afterRead() {} };
    Scanner.prototype._readEnd.call(/** @type {Any} */ (me), { now, changed: false });
    return [rec.leanStats.strong ? rec.leanStats.strong.n : 0, rec.kb ? rec.kb.n : 0];
  };
  assert.deepEqual(run(t + 60000), [0, 0]);
  assert.deepEqual(run(t + 15 * 60000 - 2000), [1, 1]);
});

test("the evidence desk's evening run that fails leaves the model in use as it was", async () => {
  /** @type {Any} */ const hz = {};
  for (const h of E.KEYS) {
    const c = () => ({ n: [new Array(E.NB).fill(1000), new Array(E.NB).fill(1000)], hit: [new Array(E.NB).fill(300), new Array(E.NB).fill(300)] });
    const ev = /** @type {Any} */ (E.emptyEv());
    ev.n = 10000;
    hz[h] = { stats: new E.Sums().toJSON(), W: [new Array(E.D).fill(0), new Array(E.D).fill(0)], W0: [[0, 0], [0, 0]], base: [0.3, 0.3], cal: c(), cal0: c(), ev, rows: 0 };
  }
  const horizon = { ready: () => true, storedDates: async () => ["2026-12-30"], learnCap: () => "", replay: async () => Promise.reject(new Error("the database did not answer")) };
  const svc = /** @type {Any} */ (new Evidence(/** @type {Any} */ ({ docs: memDocs(), horizon, now: () => at("2026-12-30", "20:00"), log: { log() {}, error() {} } })));
  svc._model = { version: E.MODEL_VERSION, forecaster: H.MODEL_VERSION, lastDate: "2026-12-29", hz, ledger: E.emptyLedger() };
  const before = JSON.stringify(svc._model);
  for (let i = 0; i < 3; i += 1) await assert.rejects(svc.learnDays(), /did not answer/);
  assert.equal(JSON.stringify(svc._model), before);
});

test("the morning call's correction is fitted on the call before it was corrected: it does not fade away", () => {
  /** @type {Map<string, Any>} */ const recs = new Map();
  let k = 0;
  for (let d = 1; d <= 24; d += 1)
    for (let i = 0; i < 8; i += 1) {
      k += 1;
      const oi = ((k * 37) % 21) / 10 - 1;
      const noise = (((k * 53) % 11) - 5) / 50;
      const corr = d > 8 ? 0.4 * oi : 0; // on from the ninth session
      recs.set(String(k), { date: `2026-11-${String(d).padStart(2, "0")}`, engine: "model", soft: { oi }, pred: { c45: corr, cD: 0 }, ...(corr ? { corr: { c45: corr, cD: 0 } } : {}), y: { c45: 0.4 * oi + noise, cD: noise } });
    }
  const fit = Morning.prototype._softFit.call(/** @type {Any} */ ({ _recs: () => recs, now: () => 0 }), /** @type {Any} */ (null));
  assert.equal(/** @type {Any} */ (fit).c45.on, true);
  const w = /** @type {Any} */ (fit).c45.w[M.SOFT.indexOf("oi")];
  assert.ok(w > 0.28, String(w));
});
