"use strict";
// The day's high and low, forecast at the open (4 December 2026): a NEW layer ("range-v1"). It replaces nothing: the
// forecaster, the volatility model (market/volmodel.js), the refiner's bands and the call card's ranges keep running.
//
// The question traders ask of a level map is "how far can today go?". The usual answer is a rule of thumb: the open plus and
// minus a share of the average daily range. This layer tests whether the volatility estimators of the published literature
// answer it better, and uses one only where it measurably does.
//
//   CANDIDATES for the session's volatility, each from sessions BEFORE it
//     adr       the 20-session average range                      — the rule of thumb, and the yardstick
//     park      Parkinson (1980): the high-low range estimator
//     gk        Garman & Klass (1980): range plus open-to-close
//     yz        Yang & Zhang (2000): overnight + open-to-close + Rogers-Satchell, the standard for markets that gap
//     ewma      RiskMetrics (1996): an exponentially weighted average (λ 0.94) of realized variance
//     har       HAR-RV (Corsi 2009) in logs: yesterday's, the week's and the month's realized variance from 5-minute returns
//               (Andersen & Bollerslev 1998), one fit pooled over every stock
//     hargap    the same plus the size of today's opening gap (known at the open)
//     harm      HAR plus how wild the WHOLE MARKET was yesterday and over the week (28 Dec 2026): a stock's own past says little
//               about a storm that began yesterday everywhere. On 2024 to 2026 daily ranges it cut the squared miss by 1.5 to 1.8%,
//               in each year; India VIX and the stock's own volume were tried too and added next to nothing beyond it
//     hargapm   the same with today's opening gap
//   FORECAST    the up-move (open to high) and the down-move (open to low), each divided by the candidate's volatility, have
//               an empirical distribution on the EARLIER 70% of sessions; its 50%, 68% and 90% points times today's
//               volatility are the lines ("the high stays under this line on 68% of sessions")
//   BEFORE THE OPEN (28 Dec 2026) the lines start at the last close, so the overnight gap belongs in them. They have distances of
//               their own (`fromClose`), measured from the last close. Until then the open's distances were used, and the 68% and
//               90% lines held about 64% and 86% (NIFTY 100, 211 held-out sessions). Up and down share one set of distances: the
//               years they are measured on rose, and that drift is no forecast for tomorrow
//   SCORE       on the LATEST 30%, never seen by the fit: the pinball loss (Koenker & Bassett 1978), the proper score for a
//               quantile, each stock-day weighted by its own average range so that no stock dominates; the share of sessions
//               each line held; and a Diebold & Mariano (1995) test of each candidate's loss against the rule of thumb, with
//               dates as the observations (stocks on one day move together)
//   LEADS       a candidate is used only when it beats the rule of thumb at t ≥ 2 over at least 30 sessions, still passes
//               once the number of candidates tried is counted (Holm), scores at least 2% better (a difference too small to
//               matter is not worth changing the lines for), and its 68% and 90% lines held about that often (within 7 and
//               5 points). Otherwise the rule of thumb's own measured lines are shown.
//
// Pure: no clock, no network, no records, no AI, no order.

const ST = require("./fcstats");
const { sessionsOf } = require("./levelmap");
const { holm } = require("./bench");

const VERSION = "range-v1";
const Q = [0.5, 0.68, 0.9];
const WARM = 22;
const LAMBDA = 0.94;
const PASS = { sessions: 30, t: 2, skill: 2, off68: 7, off90: 5 };
const BEATS = "beats the average-range rule";
const WORSE = "worse than the average-range rule";
const YARD = "the yardstick";
/** @type {Record<string, string>} */ const CANDS = {
  adr: "Average daily range (20 sessions)",
  park: "Parkinson range estimator",
  gk: "Garman-Klass estimator",
  yz: "Yang-Zhang estimator",
  ewma: "EWMA of realized variance",
  har: "HAR-RV (day, week, month)",
  hargap: "HAR-RV plus the opening gap",
  harm: "HAR-RV plus the market's volatility",
  hargapm: "HAR-RV plus the opening gap and the market's volatility",
};
const IDS = Object.keys(CANDS);
const FLOOR = 1e-10;
/** @type {Record<string, string>} */ const GAPPED = { hargap: "har", hargapm: "harm" }; // needs today's open → what stands in the evening before
const MARKET_MIN = 20; // stocks a date needs before their average is called the market

const { num, r1, r2, r4 } = require("../figures");
const dot = (/** @type {number[]} */ b, /** @type {number[]} */ x) => b.reduce((s, v, j) => s + v * x[j], 0);

/** Sessions → one row each: { date, o, h, l, c, rv } with rv the realized variance of the session's 5-minute returns. */
function seriesOf(/** @type {SRow[]} */ S) {
  return S.map((s) => {
    let rv = 0;
    let prev = s.o;
    for (const b of s.bars) {
      const r = Math.log(b.c / prev);
      rv += r * r;
      prev = b.c;
    }
    return { date: s.date, o: s.o, h: s.h, l: s.l, c: s.c, rv, n: s.bars.length };
  });
}

/** The HAR inputs for session k, from sessions before it: [1, ln rv(1), ln rv(5), ln rv(22)], or null. */
function harX(/** @type {DRow[]} */ D, /** @type {number} */ k) {
  if (k < WARM) return null;
  let s5 = 0;
  let s22 = 0;
  for (let j = k - 22; j < k; j += 1) {
    s22 += D[j].rv;
    if (j >= k - 5) s5 += D[j].rv;
  }
  const a = D[k - 1].rv;
  if (!(a > FLOOR) || !(s5 > FLOOR) || !(s22 > FLOOR)) return null;
  return [1, Math.log(a), Math.log(s5 / 5), Math.log(s22 / 22)];
}
/** The opening gap's size against the month's volatility: ln(1 + |gap| / σ22). */
function gapX(/** @type {DRow[]} */ D, /** @type {number} */ k, /** @type {number | null} */ open) {
  let s22 = 0;
  for (let j = k - 22; j < k; j += 1) s22 += D[j].rv;
  if (!(s22 > FLOOR) || !num(open) || !(open > 0)) return null;
  return Math.log(1 + Math.abs(Math.log(open / D[k - 1].c)) / Math.sqrt(s22 / 22));
}

/** How wild the market was: date → the average ln(realized variance) over the stocks. @param stocks - [{ days }] */
function marketOf(/** @type {{ symbol: string, days: DRow[] }[]} */ stocks) {
  /** @type {Map<string, number[]>} */ const by = new Map();
  for (const { days } of stocks)
    for (const d of days) {
      if (!(d.rv > FLOOR) || d.n < 30) continue;
      const a = by.get(d.date) || /** @type {number[]} */ (by.set(d.date, [0, 0]).get(d.date));
      a[0] += Math.log(d.rv);
      a[1] += 1;
    }
  return new Map([...by].filter(([, a]) => a[1] >= MARKET_MIN).map(([date, a]) => [date, a[0] / a[1]]));
}
/** The market's inputs for session k: [yesterday, the last five sessions], or null when a date is missing. */
function marketX(/** @type {DRow[]} */ D, /** @type {number} */ k, /** @type {Map<string, number> | null} */ market) {
  if (!market || k < 5) return null;
  let s = 0;
  for (let j = k - 5; j < k; j += 1) {
    const m = market.get(D[j].date);
    if (!num(m)) return null;
    s += m;
  }
  return [/** @type {number} */ (market.get(D[k - 1].date)), s / 5];
}

/** The EWMA of realized variance going into each session (index k: from sessions before k). */
function ewmaOf(/** @type {DRow[]} */ D) {
  /** @type {(number | null)[]} */ const out = new Array(D.length + 1).fill(null);
  if (D.length < 5) return out;
  let v = 0;
  for (let j = 0; j < 5; j += 1) v += D[j].rv / 5;
  out[5] = v;
  for (let k = 6; k <= D.length; k += 1) {
    v = LAMBDA * v + (1 - LAMBDA) * D[k - 1].rv;
    out[k] = v;
  }
  return out;
}

/**
 * Every candidate's volatility for session k (a standard deviation of log returns per session), from sessions before k.
 * @param har - { har: [b…], hargap, harm, hargapm } or null   @param open the session's open (for the gap), or null   @param market marketOf(…)
 */
function sigmasAt(/** @type {DRow[]} */ D, /** @type {number} */ k, /** @type {(number | null)[]} */ ew, /** @type {Har | null} */ har = null, /** @type {number | null} */ open = null, /** @type {Map<string, number> | null} */ market = null) {
  if (k < WARM || k > D.length) return null;
  const past = D.slice(Math.max(0, k - 21), k);
  let adr = 0;
  for (let j = k - 20; j < k; j += 1) adr += Math.log(D[j].h / D[j].l);
  adr /= 20;
  if (!(adr > 0)) return null;
  const root = (/** @type {number | null} */ v) => (num(v) && Number(v) > 0 ? Math.sqrt(Number(v)) : null);
  /** @type {Out} */ const out = { adr, park: root(ST.parkinson(past, 20)), gk: root(ST.garmanKlass(past, 20)), yz: root(ST.yangZhang(past, 20)), ewma: root(ew[k]), har: null, hargap: null, harm: null, hargapm: null };
  if (har) {
    const x = harX(D, k);
    if (x && har.har) out.har = Math.sqrt(Math.exp(dot(har.har, x)));
    const g = x ? gapX(D, k, open) : null;
    if (g !== null && har.hargap) out.hargap = Math.sqrt(Math.exp(dot(har.hargap, [.../** @type {number[]} */ (x), g])));
    const m = x ? marketX(D, k, market) : null;
    if (m && har.harm) out.harm = Math.sqrt(Math.exp(dot(har.harm, [.../** @type {number[]} */ (x), ...m])));
    if (m && g !== null && har.hargapm) out.hargapm = Math.sqrt(Math.exp(dot(har.hargapm, [.../** @type {number[]} */ (x), g, ...m])));
  }
  return out;
}

/** The pooled HAR fits on sessions before the cut. */
function fitHar(/** @type {{ symbol: string, days: DRow[] }[]} */ stocks, /** @type {string} */ cut, /** @type {Map<string, number> | null} */ market = null) {
  /** @type {[number[], number][]} */ const a = [];
  /** @type {[number[], number][]} */ const b = [];
  /** @type {[number[], number][]} */ const c = [];
  /** @type {[number[], number][]} */ const e = [];
  for (const { days: D } of stocks) {
    for (let k = WARM; k < D.length; k += 1) {
      if (D[k].date >= cut || !(D[k].rv > FLOOR)) continue;
      const x = harX(D, k);
      if (!x) continue;
      const y = Math.log(D[k].rv);
      a.push([x, y]);
      const g = gapX(D, k, D[k].o);
      if (g !== null) b.push([[...x, g], y]);
      const m = marketX(D, k, market);
      if (m) c.push([[...x, ...m], y]);
      if (m && g !== null) e.push([[...x, g, ...m], y]);
    }
  }
  const fit = (/** @type {[number[], number][]} */ rows) => (rows.length >= 200 ? ST.solve(rows, 1e-6, 1) : null);
  return { har: fit(a), hargap: fit(b), harm: fit(c), hargapm: fit(e), rows: a.length };
}

/**
 * The bench: fit on the earlier part, score every candidate on the latest part.
 * @param stocks - [{ symbol, days: seriesOf(...) }]
 * @returns {BenchResult}
 */
function bench(/** @type {{ symbol: string, days: DRow[] }[]} */ stocks, /** @type {{ split?: number }} */ { split = 0.7 } = {}) {
  const list = (stocks || []).filter((s) => s && s.days && s.days.length > WARM + 10);
  const dates = [...new Set(list.flatMap((s) => s.days.slice(WARM).map((d) => d.date)))].sort();
  if (dates.length < 60) return { version: VERSION, available: false, reason: `Too few sessions: ${dates.length} (needs 60).`, rows: [], model: null };
  const cut = dates[Math.floor(dates.length * split)];
  const market = marketOf(list);
  const har = fitHar(list, cut, market);
  // pass 1: every candidate's volatility for every stock-day, and the earlier part's scaled moves
  /** @type {Record<string, { up: number[], down: number[] }>} */ const pool = Object.fromEntries(IDS.map((id) => [id, { up: [], down: [] }]));
  /** @type {Record<string, number[]>} */ const night = Object.fromEntries(IDS.map((id) => [id, []])); // both moves from the last close
  /** @type {[string, number, number, number, Out][]} */ const late = []; // [date, up, down, weight, sig]
  for (const { days: D } of list) {
    const ew = ewmaOf(D);
    for (let k = WARM; k < D.length; k += 1) {
      const d = D[k];
      if (!(d.o > 0) || !(d.h >= d.o) || !(d.l <= d.o) || d.n < 30) continue;
      const sig = sigmasAt(D, k, ew, har, d.o, market);
      if (!sig) continue;
      const up = Math.log(d.h / d.o);
      const down = Math.log(d.o / d.l);
      if (d.date < cut) {
        for (const id of IDS) {
          if (!(Number(sig[id]) > 0)) continue;
          pool[id].up.push(up / Number(sig[id]));
          pool[id].down.push(down / Number(sig[id]));
          const pc = D[k - 1].c;
          // nothing of the session is known the evening before: the version that needs its gap has no lines then
          if (!GAPPED[id] && pc > 0) night[id].push(Math.log(d.h / pc) / Number(sig[id]), Math.log(pc / d.l) / Number(sig[id]));
        }
      } else late.push([d.date, up, down, sig.adr, sig]);
    }
  }
  /** @type {Record<string, { up: number[], down: number[], fromClose?: number[] }>} */ const lines = {};
  for (const id of IDS) {
    if (pool[id].up.length < 500) continue;
    const u = pool[id].up.sort((a, z) => a - z);
    const dn = pool[id].down.sort((a, z) => a - z);
    lines[id] = { up: /** @type {number[]} */ (Q.map((q) => r4(ST.quantile(u, q)))), down: /** @type {number[]} */ (Q.map((q) => r4(ST.quantile(dn, q)))) };
    const nt = night[id].sort((a, z) => a - z);
    if (nt.length) lines[id].fromClose = /** @type {number[]} */ (Q.map((q) => r4(ST.quantile(nt, q))));
  }
  if (!lines.adr) return { version: VERSION, available: false, reason: "Too little history before the split to draw the lines.", rows: [], model: null };
  // pass 2: the latest part. Only stock-days every drawn candidate could forecast are scored, so all are judged on the same set
  const live = IDS.filter((id) => lines[id]);
  /** @type {Map<string, By>} */ const by = new Map(); // date → { n, loss: {id}, hit: {id: [6]}, miss: {id} }
  let tests = 0;
  for (const [date, up, down, w, sig] of late) {
    if (!live.every((id) => Number(sig[id]) > 0)) continue;
    let a = by.get(date);
    if (!a) by.set(date, (a = { n: 0, loss: Object.fromEntries(live.map((id) => [id, 0])), hit: Object.fromEntries(live.map((id) => [id, [0, 0, 0, 0, 0, 0]])), miss: Object.fromEntries(live.map((id) => [id, 0])) }));
    a.n += 1;
    tests += 1;
    for (const id of live) {
      let loss = 0;
      for (let j = 0; j < Q.length; j += 1) {
        const fu = lines[id].up[j] * Number(sig[id]);
        const fd = lines[id].down[j] * Number(sig[id]);
        loss += ST.pinball(up, fu, Q[j]) + ST.pinball(down, fd, Q[j]);
        if (up <= fu) a.hit[id][j] += 1;
        if (down <= fd) a.hit[id][3 + j] += 1;
      }
      a.loss[id] += loss / (2 * Q.length) / w;
      a.miss[id] += (Math.abs(up - lines[id].up[0] * Number(sig[id])) + Math.abs(down - lines[id].down[0] * Number(sig[id]))) / 2;
    }
  }
  const D = by.size;
  if (D < 10) return { version: VERSION, available: false, reason: `Too few sessions after the split: ${D}.`, rows: [], model: null };
  const all = [...by.values()];
  const mean = (/** @type {string} */ id) => all.reduce((s, a) => s + a.loss[id], 0) / tests;
  const base = mean("adr");
  const rows = live.map((id) => {
    const loss = mean(id);
    const dm = ST.clustered(all.map((a) => (a.loss.adr - a.loss[id]) / a.n)); // per date: the yardstick's loss less this one's
    const hit = [0, 1, 2, 3, 4, 5].map((j) => r1((all.reduce((s, a) => s + a.hit[id][j], 0) / tests) * 100));
    const skillPct = r1((1 - loss / base) * 100);
    const cover = { high: hit.slice(0, 3), low: hit.slice(3) };
    const calibrated = Math.abs(cover.high[1] - 68) <= PASS.off68 && Math.abs(cover.low[1] - 68) <= PASS.off68 && Math.abs(cover.high[2] - 90) <= PASS.off90 && Math.abs(cover.low[2] - 90) <= PASS.off90;
    const row = /** @type {Shape} */ ({ id: `range:${id}`, key: id, name: CANDS[id], loss: r4(loss), skillPct, t: id === "adr" ? null : r2(dm.t), sessions: D, tests, missPct: r2((all.reduce((s, a) => s + a.miss[id], 0) / tests) * 100), cover, calibrated });
    if (id === "adr") {
      row.verdict = YARD;
      row.why = `The rule of thumb every candidate is set against. Its median lines missed the day's high and low by ${row.missPct}% of the price on average over ${tests} stock-days.`;
    } else if (D >= PASS.sessions && num(dm.t) && dm.t >= PASS.t && loss < base) {
      row.verdict = BEATS;
      row.why = `Its lines score ${skillPct}% better than the average-range rule on ${D} held-out sessions (t ${r2(dm.t)}); the 68% lines held ${cover.high[1]}% and ${cover.low[1]}% of the time, the 90% lines ${cover.high[2]}% and ${cover.low[2]}%. A measured past, not a promise.`;
    } else if (D >= PASS.sessions && num(dm.t) && dm.t <= -PASS.t) {
      row.verdict = WORSE;
      row.why = `Its lines score ${Math.abs(skillPct)}% worse than the average-range rule on ${D} held-out sessions (t ${r2(dm.t)}).`;
    } else {
      row.verdict = "not proven";
      row.why = D < PASS.sessions ? `Too few held-out sessions: ${D} (needs ${PASS.sessions}).` : `Scores ${skillPct}% against the average-range rule (t ${r2(dm.t) ?? "—"}): chance explains the difference.`;
    }
    return row;
  });
  const tried = rows.filter((r) => r.key !== "adr");
  holm(/** @type {Parameters<typeof holm>[0]} */ (/** @type {unknown} */ (tried)), /** @type {Parameters<typeof holm>[1]} */ (/** @type {unknown} */ ({ passWord: BEATS, tOf: (/** @type {Shape} */ r) => r.t, dfOf: (/** @type {Shape} */ r) => r.sessions - 1 })));
  for (const r of tried) {
    /** @type {Strict} */ (r.strict).why = /** @type {Strict} */ (r.strict).why.replace("the plain bench", "the plain test").replace("engines tried", "estimators tried");
    r.leads = Boolean(r.verdict === BEATS && /** @type {Strict} */ (r.strict).pass && r.calibrated && r.skillPct >= PASS.skill);
  }
  const leader = tried.filter((r) => r.leads).sort((a, z) => z.skillPct - a.skillPct)[0] || null;
  for (const r of rows) r.lead = leader ? (r === leader ? "leads" : r.leads ? "passes too; the leader scores better" : "kept beside it") : r.key === "adr" ? "used (nothing beats it by enough yet)" : "kept running, not used";
  return {
    version: VERSION,
    available: true,
    sessions: dates.length,
    from: dates[0],
    to: dates[dates.length - 1],
    cut,
    stocks: list.length,
    heldOut: { sessions: D, tests },
    rules: { quantiles: Q, pass: PASS, score: "Pinball loss of the 50%, 68% and 90% lines for the day's high and low, each stock-day weighted by its 20-session average range; candidates are set against the average-range rule with dates as the observations." },
    rows,
    leader: leader ? leader.key : "adr",
    model: { version: VERSION, cut, to: dates[dates.length - 1], leader: leader ? leader.key : "adr", q: Q, lines, har: /** @type {Har} */ (/** @type {unknown} */ (Object.fromEntries(Object.keys(har).filter((k) => k !== "rows").map((k) => { const b = /** @type {Record<string, number[] | null>} */ (/** @type {unknown} */ (har))[k]; return [k, b ? b.map(r4) : null]; })))), market: [...market].sort((a, z) => (a[0] < z[0] ? -1 : 1)).slice(-12).map(([d, m]) => /** @type {[string, number]} */ ([d, r4(m)])) },
  };
}

/**
 * The lines for a stock now. @param rawBars 5-minute bars (history plus today's so far)   @param model bench(...).model
 * @param today the IST date now: a last session of that date is today's (lines from its open); otherwise the lines are drawn
 *              from the last close for the next session, and redrawn at the open
 * @returns {ForecastNowResult}
 */
function forecastNow(/** @type {Bar[] | null} */ rawBars, /** @type {Model | null} */ model, /** @type {{ today?: string | null, sessions?: SessionsOfRow[] | null }} */ { today = null, sessions = null } = {}) {
  if (!model || !model.lines || !model.lines.adr) return { version: VERSION, available: false, reason: "Not measured yet: the bench runs once a day outside market hours." };
  const S = sessions || sessionsOf(/** @type {Bar[]} */ (rawBars));
  if (S.length < WARM + 1) return { version: VERSION, available: false, reason: "Too little price history for a range forecast yet." };
  const D = seriesOf(S);
  const last = D[D.length - 1];
  const live = today ? last.date === today : last.n < 75;
  const k = live ? D.length - 1 : D.length;
  const open = live ? last.o : null;
  const sig = sigmasAt(D, k, ewmaOf(D), model.har, open, new Map(model.market || []));
  if (!sig) return { version: VERSION, available: false, reason: "Too little price history for a range forecast yet." };
  // the leader where it can be worked out (the gap version needs the open), otherwise the rule of thumb
  let id = model.leader || "adr";
  if (GAPPED[id] && !(Number(sig[id]) > 0) && open === null) id = GAPPED[id];
  // the market's last sessions are not known yet (the bench has not run since): the same estimator without them
  if (/^har(gap)?m$/.test(id) && !(Number(sig[id]) > 0)) id = id.slice(0, -1);
  if (id === "hargap" && !(Number(sig.hargap) > 0)) id = "har";
  if (!model.lines[id] || !(Number(sig[id]) > 0)) id = "adr";
  const from = live ? last.o : last.c;
  const s = sig[id];
  const line = (/** @type {number} */ mult, /** @type {number} */ dir) => r2(from * Math.exp(dir * mult * Number(s)));
  const names = ["half", "p68", "p90"];
  const L = model.lines[id];
  const eve = !live && L.fromClose ? L.fromClose : null; // a model measured before 28 Dec 2026 has none
  const high = /** @type {{ half: number, p68: number, p90: number }} */ (Object.fromEntries(names.map((n, j) => [n, line((eve || L.up)[j], 1)])));
  const low = /** @type {{ half: number, p68: number, p90: number }} */ (Object.fromEntries(names.map((n, j) => [n, line((eve || L.down)[j], -1)])));
  const soFar = live ? { high: r2(last.h), low: r2(last.l), highPast: last.h > high.p90 ? "p90" : last.h > high.p68 ? "p68" : null, lowPast: last.l < low.p90 ? "p90" : last.l < low.p68 ? "p68" : null } : null;
  return {
    version: VERSION,
    available: true,
    forSession: live ? "today" : "the next session",
    from: r2(from),
    fromWhat: live ? "today's open" : "the last close (redrawn at the open)",
    method: CANDS[id],
    methodId: id,
    proven: id === model.leader && id !== "adr",
    sigmaPct: r2(Number(s) * 100),
    high,
    low,
    soFar,
    note: id === "adr" ? "Lines from the average daily range, as measured on earlier sessions: no estimator has beaten it on the bench yet." : `Lines from ${CANDS[id]}, which beat the average-range rule on the bench's held-out sessions.`,
  };
}

module.exports = { VERSION, Q, CANDS, BEATS, WORSE, PASS, seriesOf, gapX, marketOf, ewmaOf, sigmasAt, bench, forecastNow };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {{ pass: boolean, why: string }} Strict  what bench.holm adds to each row */
/** @typedef {import("./levelmap").SessionsOfRow} SessionsOfRow */
/** @typedef {{ date: string, wk: string, mo: string, bars: Bar[], o: number, h: number, l: number, c: number, v: number }} SRow */
/** @typedef {{ date: string, o: number, h: number, l: number, c: number, rv: number, n: number }} DRow */
/** @typedef {{ har: number[] | null, hargap: number[] | null, harm?: number[] | null, hargapm?: number[] | null, rows?: number }} Har */
/** @typedef {{ id: string, key: string, name: string, loss: number, skillPct: number, t: number | null, sessions: number, tests: number, missPct: number, cover: { high: number[], low: number[] }, calibrated: boolean, verdict: string, why: string, lead?: string, strict?: Strict, leads?: boolean }} Shape */
/** @typedef {{ leader: string, lines: Lines, har: Har, market?: [string, number][] }} Model */
/** @typedef {{ [id: string]: number | null } & { adr: number }} Out  each estimator's volatility for one session */
/** @typedef {Record<string, { up: number[], down: number[], fromClose?: number[] }>} Lines */
/** @typedef {{ n: number, loss: Record<string, number>, hit: Record<string, number[]>, miss: Record<string, number> }} By */
/** @typedef {NonNullable<ReturnType<typeof forecastNow>>} ForecastNowOut */
/** @typedef {{ version: string, available: boolean, reason?: string, rows: Shape[], model: Model2 | null, sessions?: number, from?: string, to?: string, cut?: string, stocks?: number, heldOut?: { sessions: number, tests: number }, rules?: { quantiles: number[], pass: Pass, score: string }, leader?: string }} BenchResult */
/** @typedef {{ version: string, cut: string, to: string, leader: string, q: number[], lines: Lines, har: Har, market: [string, number][] }} Model2 */
/** @typedef {{ sessions: number, t: number, skill: number, off68: number, off90: number }} Pass */
/** @typedef {{ version: string, available: boolean, reason?: string, forSession?: string, from?: number, fromWhat?: string, method?: string, methodId?: string, proven?: boolean, sigmaPct?: number, high?: { half: number, p68: number, p90: number }, low?: { half: number, p68: number, p90: number }, soFar?: SoFar | null, note?: string }} ForecastNowResult */
/** @typedef {{ high: number, low: number, highPast: string | null, lowPast: string | null }} SoFar */
