"use strict";
// The live-price update (market/nowcast.js, server/nowcast.js): between bar closes the 5- and 15-minute forecast is updated
// with the price traded now. It must cut the miss where the arithmetic says it should, keep its band honest, measure a
// bounce in the last price instead of assuming none, and lead the screen only on proof.

const test = require("node:test");
const assert = require("node:assert/strict");
/**
 * The value, which must be there.
 * @template T
 * @param {T} x
 * @returns {NonNullable<T>}
 */
const present = (x) => {
  assert.ok(x !== null && x !== undefined);
  return /** @type {NonNullable<T>} */ (x);
};

const N = require("../market/nowcast");
const H = require("../market/horizon");
const { Nowcast } = require("../nowcast");

/**
 * @param {number} seed
 */
function rng(seed) {
  let s = seed >>> 0;
  const u = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  return { u, n: () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u()) };
}

/**
 * One replayed session of a world where the forecaster is right on average: the price drifts by `signal` per 5 minutes
 * (the forecaster sees it) plus a random walk of one usual move per 5 minutes. The last price read at a minute can carry a
 * bounce that does not last (`bounce`, in usual moves). Every observation goes through N.observe exactly as the evening
 * learner sends it.
 * @param {any} sess
 * @param {any} R
 */
function replaySession(sess, R, { anchors = 2500, bounce = 0, offset = 0.1 } = {}) {
  for (let i = 0; i < anchors; i += 1) {
    const signal = 0.35 * R.n();
    // the path, minute by minute, for 30 minutes (5-minute variance 1 → each minute 1/5)
    const path = [0];
    for (let t = 1; t <= 31; t += 1) path.push(path[t - 1] + signal / 5 + Math.sqrt(1 / 5) * R.n());
    for (const minute of N.MINUTES) {
      const e = minute + offset;
      // the price at e minutes (between two whole minutes), and the bounce on the last trade
      const w = path[minute] + (path[minute + 1] - path[minute]) * offset;
      const o = w + bounce * R.n();
      H.HORIZONS.forEach((h, k) => {
        const y = path[h * 5];
        N.observe(sess, k, e, { o, mu: signal * h, y, sd: Math.sqrt(h), z: 1.036 });
      });
    }
  }
  return sess;
}

test("the plain bridge: what the price has already done is known, so the miss falls by about the share of the horizon gone", () => {
  const R = rng(3);
  let m = N.emptyModel();
  const sess = replaySession(N.newSession(m), R, { anchors: 3000 });
  m = /** @type {any} */ (N.merge(m, sess, "2026-12-01"));
  const g = N.gainsOf(m.evidence, "bridge");
  // 5–10 minutes ahead: one to five minutes of a five- or ten-minute horizon are known — a large cut
  assert.ok(/** @type {NonNullable<typeof g.short.gainBridge>} */ (g.short.gainBridge) > 0.25, `cut at 5–10 min ${g.short.gainBridge}`);
  assert.ok(/** @type {NonNullable<typeof g.long.gainBridge>} */ (g.long.gainBridge) > 0.08, `cut at 15–30 min ${g.long.gainBridge}`);
  // the band of the update keeps its 70% (its width shrinks by the measured share, not a guess)
  assert.ok(/** @type {NonNullable<typeof g.short.coverNow>} */ (g.short.coverNow) > 0.64 && /** @type {NonNullable<typeof g.short.coverNow>} */ (g.short.coverNow) < 0.76, `5–10 min band held ${g.short.coverNow}`);
  assert.ok(/** @type {NonNullable<typeof g.long.coverNow>} */ (g.long.coverNow) > 0.64 && /** @type {NonNullable<typeof g.long.coverNow>} */ (g.long.coverNow) < 0.76, `15–30 min band held ${g.long.coverNow}`);
  // and direction FROM THE PRICE NOW is called better than the bar's forecast implied
  assert.ok(/** @type {NonNullable<typeof g.short.dirNow>} */ (g.short.dirNow) > /** @type {NonNullable<typeof g.short.dirBar>} */ (g.short.dirBar), `direction from now ${g.short.dirNow} vs the bar's ${g.short.dirBar}`);
  // one session is never enough to lead
  assert.equal(m.leads, false);
});

test("it leads only on proof — enough scored forecasts over at least 3 sessions — and once leading stays while it does no harm", () => {
  const R = rng(5);
  let m = N.emptyModel();
  const dates = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"];
  /** @type {any[]} */
  const leads = [];
  for (const d of dates) {
    m = /** @type {any} */ (N.merge(m, replaySession(N.newSession(m), R, { anchors: 1500 }), d));
    leads.push(m.leads);
  }
  assert.deepEqual(leads.slice(0, 2), [false, false], "not before three sessions");
  assert.equal(leads[2], true, "leads on the third, with the cut proven at both groups");
  assert.equal(/** @type {{ to: string }} */ (/** @type {unknown} */ (m.changed)).to, "leads");
  const s = N.summary(m);
  assert.ok(s.leads && s.days === 4 && s.short.n >= N.MIN_EVIDENCE && s.long.n >= N.MIN_EVIDENCE);
  assert.ok(/** @type {NonNullable<typeof s.short.gainPct>} */ (s.short.gainPct) > 20 && /** @type {NonNullable<typeof s.long.gainPct>} */ (s.long.gainPct) > 5, JSON.stringify({ s: s.short.gainPct, l: s.long.gainPct }));
  // a world where the price read at the minute is pure noise (no information at all): the update hurts, and is dropped
  let bad = JSON.parse(JSON.stringify(m));
  for (let i = 0; i < 40; i += 1) {
    const sess = N.newSession(bad);
    for (let j = 0; j < 800; j += 1) {
      const signal = 0.35 * R.n();
      const y = signal * 3 + Math.sqrt(3) * R.n();
      for (const minute of N.MINUTES) N.observe(sess, 2, minute + 0.1, { o: 3 * R.n(), mu: signal * 3, y, sd: Math.sqrt(3), z: 1.036 });
      const y1 = signal + R.n();
      for (const minute of [1, 2]) N.observe(sess, 0, minute + 0.1, { o: 3 * R.n(), mu: signal, y: y1, sd: 1, z: 1.036 });
    }
    bad = N.merge(bad, sess, `2027-01-${String(i + 1).padStart(2, "0")}`);
  }
  assert.equal(bad.leads, false, "an update that misses more than the bar's forecast stops leading");
  assert.equal(bad.changed.to, "does not lead");
});

test("a bounce in the last price is measured, not assumed away: the measured weights take over only when they beat the plain bridge", () => {
  const R = rng(9);
  let m = N.emptyModel();
  for (const d of ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07"]) m = /** @type {any} */ (N.merge(m, replaySession(N.newSession(m), R, { anchors: 1500, bounce: 0.6 }), d));
  assert.equal(m.mode, "fit", "with a strong bounce the measured weights miss less than the plain bridge");
  const c = N.fitCell(m.cells[1][1]); // 10 minutes ahead, read 2 minutes after the close
  assert.ok(c && c.a < 0.85, `the move already made is discounted for the bounce (a = ${c && c.a})`);
  const g = N.gainsOf(m.evidence, "fit");
  assert.ok(/** @type {NonNullable<typeof g.short.gainFit>} */ (g.short.gainFit) > /** @type {NonNullable<typeof g.short.gainBridge>} */ (g.short.gainBridge), "and the measured weights really do miss less");
  // without a bounce the plain bridge stays
  let p = N.emptyModel();
  for (const d of ["2026-12-01", "2026-12-02", "2026-12-03"]) p = /** @type {any} */ (N.merge(p, replaySession(N.newSession(p), R, { anchors: 1500, bounce: 0 }), d));
  assert.equal(p.mode, "bridge");
});

test("the update of one forecast: the arithmetic, the share left, the chance from the price now, the price band and every refusal", () => {
  const A = Date.parse("2026-12-08T05:00:00Z"); // a bar closed at 10:30 IST
  const fc = {
    anchor: { end: A, price: 1000 },
    sigma: 0.2, // a usual 5-minute move of 0.2%
    horizons: {
      1: { h: 1, at: A + 5 * 60000, pct: 0.04, sd: 0.2, z: 1.04, pUp: 0.58 },
      2: { h: 2, at: A + 10 * 60000, pct: 0.08, sd: 0.28, z: 1.04, pUp: 0.61 },
      3: { h: 3, at: A + 15 * 60000, pct: 0.12, sd: 0.35, z: 1.04, pUp: 0.63 },
    },
    reach: { 3: { h: 3, minutes: 15, up: { price: 1003 }, down: { price: 998 } } },
  };
  // three minutes after the close, the price is ₹1,002 (+0.2% = one usual move)
  const u = N.update(/** @type {any} */ (fc), /** @type {any} */ ({ price: 1002, at: A + 3 * 60000 }), null);
  assert.ok(!u.reason, u.reason);
  assert.equal(u.elapsedMin, 3);
  const h2 = present(u.horizons)[2];
  // bridge: move from the close = o + (7/10)·μ = 1 + 0.7·0.4 = 1.28 usual moves = +0.256% → ₹1,002.56 → ₹1,002.60
  // (30 Dec 2026: a share above ₹1,000 trades in steps of 10 paise; the price was put on a 5-paise grid, 1,002.55)
  assert.equal(h2.share, 0.7);
  assert.equal(h2.price, 1002.6);
  // …which is +0.056% from the price now (0.7 × the forecaster's +0.08%: the part of its move still ahead)
  assert.ok(Math.abs(h2.pct - 0.0559) < 0.003, `move from the price now ${h2.pct}`);
  // the spread shrinks by √(share left): 0.28% × √0.7 ≈ 0.234%
  assert.ok(Math.abs(h2.sd - 0.28 * Math.sqrt(0.7)) < 0.002, `spread ${h2.sd}`);
  assert.ok(h2.low < h2.price && h2.price < h2.high);
  // the chance is of ending ABOVE THE PRICE NOW: μ for the rest is small and positive → a little above one half
  assert.ok(h2.pUp > 0.5 && h2.pUp < 0.6, `chance from now ${h2.pUp}`);
  // the 5-minute target, two minutes away, is still updated; the reach counts what has already traded
  assert.ok(present(u.horizons)[1] && present(u.horizons)[1].share === 0.4);
  assert.ok(present(u.reach)[3].up.price >= 1003 && present(u.reach)[3].down.price <= 998);
  // at the upper price band nothing is forecast above it
  const capped = N.update(/** @type {any} */ (fc), /** @type {any} */ ({ price: 1002, at: A + 3 * 60000 }), null, { circuit: { upper: 1002.2, lower: 900 } });
  assert.ok(Object.values(/** @type {NonNullable<typeof capped.horizons>} */ (capped.horizons)).every((x) => x.high <= 1002.2 && x.price <= 1002.2));
  // refusals, each with its reason
  assert.match(present(N.update(/** @type {any} */ (fc), /** @type {any} */ ({ price: 1002, at: A + 5000 }), null).reason), /only just closed/);
  assert.match(present(N.update(/** @type {any} */ (fc), /** @type {any} */ ({ price: 1002, at: A + 7 * 60000 }), null).reason), /late/);
  assert.match(present(N.update(/** @type {any} */ (fc), /** @type {any} */ (null), null).reason), /No live price/);
  assert.match(present(N.update(/** @type {any} */ (null), /** @type {any} */ ({ price: 1, at: A }), null).reason), /No forecast/);
  // a target whose time has (nearly) come is not updated: 4m45s after the close the 5-minute one is 15 s away
  const late = N.update(/** @type {any} */ (fc), /** @type {any} */ ({ price: 1001, at: A + 4.75 * 60000 }), null);
  assert.equal(present(late.horizons)[1], undefined);
  assert.ok(present(late.horizons)[2] && present(late.horizons)[3]);
});

test("the stated chance from the price now is calibrated on the replay: an over-confident spread earns a temperature below 1", () => {
  const R = rng(13);
  let m = N.emptyModel();
  // the forecaster's spread is stated at half its true size: every chance would be too bold
  for (const d of ["2026-12-01", "2026-12-02", "2026-12-03"]) {
    const sess = N.newSession(m);
    for (let i = 0; i < 2000; i += 1) {
      const signal = 0.35 * R.n();
      const path = [0];
      for (let t = 1; t <= 31; t += 1) path.push(path[t - 1] + signal / 5 + Math.sqrt(1 / 5) * R.n());
      for (const minute of N.MINUTES) {
        H.HORIZONS.forEach((h, k) => N.observe(sess, k, minute + 0.1, { o: path[minute], mu: signal * h, y: path[h * 5], sd: Math.sqrt(h) / 2, z: 1.036 }));
      }
    }
    m = /** @type {any} */ (N.merge(m, sess, d));
  }
  assert.ok(N.tempOf(m, "short") < 1 && N.tempOf(m, "long") < 1, `temperatures ${N.tempOf(m, "short")} ${N.tempOf(m, "long")}`);
  const s = N.summary(m);
  assert.ok(s.short.bins.some((b) => b.calls > 100));
});

test("the evening learner: replays only recorded sessions the price history covers, never the one still being recorded, scores before it learns", async () => {
  const docs = (() => {
    const store = new Map();
    return { read: (/** @type {any} */ k, /** @type {any} */ d) => (store.has(k) ? JSON.parse(JSON.stringify(store.get(k))) : d), write: (/** @type {any} */ k, /** @type {any} */ v) => store.set(k, JSON.parse(JSON.stringify(v))) };
  })();
  const IST = 5.5 * 3600 * 1000;
  const openMs = (/** @type {string} */ date) => Date.parse(`${date}T09:15:00Z`) - IST;
  const R = rng(21);
  const dates = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"];
  // a recorded session per date: one stock's last price every minute, built from a drifting walk
  /** @type {Record<string, any>} */ const tapes = {};
  /** @type {Record<string, any>} */ const rowsOf = {};
  for (const d of dates) {
    const p = new Array(376).fill(null);
    let price = 500;
    /**
     * @type {number[]}
     */
    /** @type {any[]} */
    const minutes = [];
    for (let i = 0; i < 376; i += 1) {
      price *= 1 + 0.0004 * R.n();
      minutes.push(price);
      p[i] = Math.round(price * 100) / 100;
    }
    tapes[d] = { date: d, cols: { AAA: { p } }, first: new Date(openMs(d) + 6000).toISOString(), taken: 376 };
    // the forecaster's rows for the same session: bar k starts at minute 5k; its close is the price at minute 5k+5
    /** @type {any[]} */
    const rows = [];
    for (let k = 0; k < 66; k += 1) {
      const c = minutes[5 * k + 4];
      const sigma = 0.0009;
      const y = H.HORIZONS.map((h) => (minutes[5 * (k + h) + 4] - c) / c / sigma);
      rows.push({ t: openMs(d) + k * 300000, price: c, sigma, bucket: 1, y: [...y, 0, 0, 0, 0, 0, 0], p: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
    }
    rowsOf[d] = rows;
  }
  let open = "2026-12-04";
  const recorder = {
    recordedDates: () => [...dates.map((d) => ({ date: d, taken: 376 })), { date: "2026-11-28", taken: 10 }],
    openDate: () => open,
    dayOf: async (/** @type {string | number} */ d) => tapes[d] || null,
  };
  let ready = true;
  /**
   * @type {any}
   */
  /** @type {any[]} */
  const replayed = [];
  const horizon = {
    ready: () => ready,
    storedTo: () => "2026-12-03",
    model: () => ({ resSd: H.TARGETS.map(() => [1, 1, 1]), z70: H.TARGETS.map(() => 1.04), bandScale: 1 }),
    replay: async (/** @type {any} */ ds, /** @type {any} */ each) => {
      for (const d of ds) {
        replayed.push(d);
        each("AAA", d, rowsOf[d]);
      }
      return 1;
    },
  };
  const nc = new Nowcast({ docs: /** @type {any} */ (docs), recorder: /** @type {any} */ (recorder), horizon: /** @type {any} */ (horizon), log: /** @type {any} */ ({ log() {}, error() {} }) });
  // a session with too few minutes read is passed over; one beyond the stored history waits; the open one waits
  assert.deepEqual(nc.pendingDates(), ["2026-12-01", "2026-12-02", "2026-12-03"]);
  ready = false;
  assert.deepEqual(nc.pendingDates(), [], "no forecaster model: nothing is replayed (and nothing passed over)");
  ready = true;
  assert.equal(nc.behind(), 3);
  const out = await nc.learn({ trigger: "test" });
  assert.equal(/** @type {Extract<typeof out, { days: unknown }>} */ (out).days, 3);
  assert.deepEqual(replayed, ["2026-12-01", "2026-12-02", "2026-12-03"]);
  const s = nc.summary();
  assert.equal(s.lastDate, "2026-12-03");
  assert.ok(s.days === 3 && s.rows > 1000, JSON.stringify({ days: s.days, rows: s.rows }));
  // the forecaster here says "no move" (p = 0): the update can only gain from the price already traded
  assert.ok(/** @type {NonNullable<typeof s.short.gainPct>} */ (s.short.gainPct) > 10, `cut at 5–10 min ${s.short.gainPct}`);
  assert.equal(nc.behind(), 0);
  // saved, and read back by a new process
  const again = new Nowcast({ docs: /** @type {any} */ (docs), recorder: /** @type {any} */ (recorder), horizon: /** @type {any} */ (horizon), log: /** @type {any} */ ({ log() {}, error() {} }) });
  assert.equal(again.summary().lastDate, "2026-12-03");
  open = "";
  assert.deepEqual(again.pendingDates(), [], "2026-12-04 is beyond the stored price history");
});
