"use strict";
// The forecast bench (phase 3 step 3.2, 4 December 2026): every forecasting engine's LIVE calls — made at the time, kept,
// then checked against what happened — scored again with ONE set of definitions, so that their records can be compared.
//
// Until now each engine counted its own way: the forecaster called a no-lean forecast "right" when the price ended inside
// its band; the evidence desk counted any non-zero move; the consensus counted only moves of 0.1 usual moves or more;
// the opening forecast ignored gaps under 0.05%. Here:
//
//   LEAN      each engine's own lean, as its screen showed it (the forecaster: 55% or more one way; the evidence desk and
//             the consensus: the side of their tier; the morning call: up or down; the opening forecast: a gap of 0.1% or
//             more). A call with no lean is not a direction call and is not counted as right or wrong.
//   FLAT      a move smaller than 0.05% of the price, in either direction, is "flat": not judged (and counted, so a reader
//             sees how many). One threshold for every engine.
//   HIT       a leaning call whose price moved its way by more than the flat threshold. Hit rate = hits ÷ judged, with
//             Wilson's 95% range and a t-statistic over sessions (each day's hits above or below half is one
//             observation: stocks on one day move together).
//   PROBABILITY  where the engine stated one: the Brier score on the judged moves, against always saying that sample's own
//             share of rises (skill above 0 = better than that).
//   BAND      where the engine drew a band meant to hold about 70% of outcomes: the share that fell inside.
//   PARTS     the earlier 70% and the latest 30% of the days, as on the trade bench.
//   VERDICT   "beats a coin" — 200 or more judged calls over 20 or more sessions, a hit rate above 50% with t ≥ 2, above 50% in
//             both parts; "worse than a coin" — t ≤ −2; else "not proven". A measured past, never an accuracy promise.
//
// Pure: it reads records handed to it; no clock, network, AI or order.

const COSTS = require("./costs");
const FLAT_PCT = 0.05;
const RULES = {
  version: 1,
  lean: "Each engine's own lean, as its screen showed it; a call with no lean is not judged.",
  flatPct: FLAT_PCT,
  flat: `A move under ${FLAT_PCT}% of the price either way is flat: not judged for the side, but counted, and charged like any other in the result after charges.`,
  get net() {
    return `After charges: the move on the called side less ${COSTS.roundTripPct()}% for a round trip, flat moves included.`;
  },
  hit: "A leaning call whose price moved its way by more than the flat threshold.",
  probability: "Brier score on the judged moves, against always saying that sample's own share of rises.",
  band: "The share of outcomes inside a band meant to hold about 70% of them.",
  pass: { judged: 200, sessions: 20, t: 2 },
  split: 0.7,
};
const BINS = [[0.5, 0.55], [0.55, 0.6], [0.6, 0.7], [0.7, 1.01]];

const num = (x) => typeof x === "number" && Number.isFinite(x);
const r1 = (x) => (num(x) ? Math.round(x * 10) / 10 || 0 : null);
const r2 = (x) => (num(x) ? Math.round(x * 100) / 100 || 0 : null);
const r3 = (x) => (num(x) ? Math.round(x * 1000) / 1000 || 0 : null);

function wilson(k, n) {
  if (!n) return [null, null];
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const h = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [r1(((c - h) / d) * 100), r1(((c + h) / d) * 100)];
}

/* ============================================================ day sums */

// eN/eAbs/eSq: the error of a predicted move (MAE, RMSE), and rwAbs/rwSq the random walk's (it predicts no move) — 4 Dec 2026
const emptyDay = () => ({ n: 0, leaning: 0, flat: 0, judged: 0, hits: 0, pN: 0, pSum: 0, ups: 0, bN: 0, bIn: 0, eN: 0, eAbs: 0, eSq: 0, rwAbs: 0, rwSq: 0, net: 0, paid: 0, bins: BINS.map(() => [0, 0]) });
function newAcc() {
  return { days: new Map(), stocks: new Set() };
}

/**
 * Add one checked call.
 * @param c { date, symbol, lean: "up"|"down"|null, pUp: number|null, movePct: number, inBand: boolean|null }
 */
function addCall(acc, c) {
  if (!c || !c.date || !num(c.movePct)) return acc;
  let d = acc.days.get(c.date);
  if (!d) acc.days.set(c.date, (d = emptyDay()));
  d.n += 1;
  if (c.symbol) acc.stocks.add(c.symbol);
  if (num(c.predPct)) {
    const e = c.movePct - c.predPct;
    d.eN += 1;
    d.eAbs += Math.abs(e);
    d.eSq += e * e;
    d.rwAbs += Math.abs(c.movePct);
    d.rwSq += c.movePct * c.movePct;
  }
  if (c.inBand === true || c.inBand === false) {
    d.bN += 1;
    if (c.inBand) d.bIn += 1;
  }
  const flat = Math.abs(c.movePct) < FLAT_PCT;
  const up = c.movePct > 0 ? 1 : 0;
  if (c.lean === "up" || c.lean === "down") {
    d.leaning += 1;
    // 30 Dec 2026: what the call was worth after a round trip's charges, flat moves and all: a call that moves nothing still costs
    const net = (c.lean === "up" ? c.movePct : -c.movePct) - COSTS.roundTripPct();
    d.net += net;
    if (net > 0) d.paid += 1;
    if (flat) d.flat += 1;
    else {
      d.judged += 1;
      const hit = (c.lean === "up") === (up === 1);
      if (hit) d.hits += 1;
      // what the stated chance of the called side said, and how often it came
      if (num(c.pUp)) {
        const pSide = c.lean === "up" ? c.pUp : 1 - c.pUp;
        const k = BINS.findIndex(([a, z]) => pSide >= a && pSide < z);
        if (k >= 0) {
          d.bins[k][0] += 1;
          if (hit) d.bins[k][1] += 1;
        }
      }
    }
  }
  // the Brier score: every call with a stated chance and a move that was not flat, leaning or not
  if (num(c.pUp) && !flat) {
    d.pN += 1;
    d.pSum += (c.pUp - up) ** 2;
    d.ups += up;
  }
  return acc;
}

/** The figures over the days in [from, to). */
function core(acc, { from = null, to = null } = {}) {
  const dates = [...acc.days.keys()].filter((d) => (!from || d >= from) && (!to || d < to)).sort();
  const T = emptyDay();
  const perDay = [];
  const nets = [];
  for (const date of dates) {
    const d = acc.days.get(date);
    for (const k of ["n", "leaning", "flat", "judged", "hits", "pN", "pSum", "ups", "bN", "bIn", "eN", "eAbs", "eSq", "rwAbs", "rwSq", "net", "paid"]) T[k] += d[k] || 0;
    d.bins.forEach((b, i) => {
      T.bins[i][0] += b[0];
      T.bins[i][1] += b[1];
    });
    if (d.judged) perDay.push(d.hits - d.judged / 2);
    if (d.leaning) nets.push(d.net / d.leaning);
  }
  if (!T.n) return { n: 0 };
  const D = perDay.length;
  const mean = D ? perDay.reduce((a, x) => a + x, 0) / D : 0;
  const sd = D > 1 ? Math.sqrt(perDay.reduce((a, x) => a + (x - mean) ** 2, 0) / (D - 1)) : 0;
  // every day exactly alike (no spread to measure): the plain binomial z over all judged calls stands in
  const t = D > 1 && sd > 0 ? mean / (sd / Math.sqrt(D)) : D > 1 && T.judged ? (T.hits - T.judged / 2) / Math.sqrt(T.judged / 4) : null;
  const rate = T.pN ? T.ups / T.pN : null;
  const brier = T.pN ? T.pSum / T.pN : null;
  const base = num(rate) ? rate * (1 - rate) : null;
  return {
    n: T.n,
    sessions: dates.length,
    leaning: T.leaning,
    leaningPct: r1((T.leaning / T.n) * 100),
    flat: T.flat,
    judged: T.judged,
    hitPct: T.judged ? r1((T.hits / T.judged) * 100) : null,
    hitRange: wilson(T.hits, T.judged),
    t: r2(t),
    // after charges: % of the price a leaning call made on average, its t over the sessions, and the share that made anything
    netPct: T.leaning ? r3(T.net / T.leaning) : null,
    netT: r2(tOf(nets)),
    paidPct: T.leaning ? r1((T.paid / T.leaning) * 100) : null,
    brier: r3(brier),
    brierSkill: num(brier) && base > 0 ? r3(1 - brier / base) : null,
    brierN: T.pN,
    bandN: T.bN,
    bandPct: T.bN ? r1((T.bIn / T.bN) * 100) : null,
    // the size of the miss, in % of price, against the random walk that always says "no move": skill > 0 beats it
    errN: T.eN,
    maePct: T.eN ? r3(T.eAbs / T.eN) : null,
    rmsePct: T.eN ? r3(Math.sqrt(T.eSq / T.eN)) : null,
    rwMaePct: T.eN ? r3(T.rwAbs / T.eN) : null,
    rwRmsePct: T.eN ? r3(Math.sqrt(T.rwSq / T.eN)) : null,
    rmseSkill: T.eN && T.rwSq > 0 ? r3(1 - Math.sqrt(T.eSq / T.rwSq)) : null,
    calibration: BINS.map(([a, z], i) => ({ from: a, to: Math.min(z, 1), n: T.bins[i][0], hitPct: T.bins[i][0] ? r1((T.bins[i][1] / T.bins[i][0]) * 100) : null })).filter((b) => b.n),
  };
}

function tOf(list) {
  const n = list.length;
  if (n < 2) return null;
  const m = list.reduce((a, x) => a + x, 0) / n;
  const sd = Math.sqrt(list.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1));
  return sd > 0 ? m / (sd / Math.sqrt(n)) : null;
}

function cutOf(dates, split = RULES.split) {
  const all = [...new Set(dates)].sort();
  if (all.length < 2) return null;
  return all[Math.min(all.length - 1, Math.floor(all.length * split))];
}

/** One engine: its figures, its two parts, and the verdict in words. */
function judge(acc, { cut = null } = {}) {
  const all = core(acc);
  const strip = (x) => (x && x.n ? { n: x.n, sessions: x.sessions, judged: x.judged, hitPct: x.hitPct, t: x.t, brierSkill: x.brierSkill, bandPct: x.bandPct } : { n: 0 });
  const earlier = cut ? core(acc, { to: cut }) : { n: 0 };
  const latest = cut ? core(acc, { from: cut }) : { n: 0 };
  const P = RULES.pass;
  let verdict = "not proven";
  let why;
  if (!all.n) why = "No checked calls kept.";
  else if (!(all.judged >= P.judged && all.sessions >= P.sessions)) why = `Too few: ${all.judged || 0} judged calls over ${all.sessions} sessions (needs ${P.judged} over ${P.sessions}).`;
  else if (num(all.t) && all.t <= -P.t) {
    verdict = "worse than a coin";
    why = `${all.hitPct}% right on ${all.judged} judged calls, t ${all.t}: wrong more often than chance explains.`;
  } else if (!(all.hitPct > 50 && num(all.t) && all.t >= P.t)) why = `${all.hitPct}% right on ${all.judged} judged calls, t ${all.t ?? "—"}: chance explains it.`;
  else if (!(earlier.hitPct > 50 && latest.hitPct > 50)) why = "Above half overall, but not in both the earlier and the latest part.";
  else {
    verdict = "beats a coin";
    why = `${all.hitPct}% right on ${all.judged} judged calls over ${all.sessions} sessions (95% range ${all.hitRange[0]}–${all.hitRange[1]}%), t ${all.t}, above half in both parts. A measured past, not a promise.${all.netPct > 0 && all.netT >= P.t ? ` After charges such a call made ${all.netPct}%.` : ` It still does not pay: after charges such a call made ${all.netPct}% on average.`}`;
  }
  let band = null;
  if (all.bandN >= 200) band = all.bandPct < 60 ? "too narrow: fewer outcomes inside than the 70% it promises" : all.bandPct > 80 ? "too wide: more outcomes inside than the 70% it promises" : "about as wide as it promises";
  return { verdict, why, band, stocks: acc.stocks.size, ...all, earlier: strip(earlier), latest: strip(latest) };
}

/* ============================================================ the engines' stored calls, read back */
// Each reader turns one stored record into checked calls { engine, date, symbol, lean, pUp, movePct, inBand }.
// A record that was never checked (or was set aside as void) gives none.

const leanOfP = (p, edge) => (num(p) && Math.max(p, 1 - p) >= edge ? (p >= 0.5 ? "up" : "down") : null);
const H_KEYS = [[1, "5"], [3, "15"]];

/** The 15-minute forecaster (horizon_forecasts): lean at 55% or more one way, as its screen says. */
function fromHorizon(rec) {
  if (!rec || !rec.settled || !rec.actual || rec.void) return [];
  const out = [];
  for (const [h, m] of H_KEYS) {
    const f = rec.horizons && rec.horizons[h];
    const a = rec.actual[h];
    if (!f || !a || !num(a.pct)) continue;
    out.push({ engine: `horizon:${m}`, date: rec.date, symbol: rec.symbol, lean: leanOfP(f.pUp, 0.55), pUp: num(f.pUp) ? f.pUp : null, movePct: a.pct, predPct: num(f.pct) ? f.pct : null, inBand: typeof a.inBand === "boolean" ? a.inBand : null });
  }
  return out;
}

/** The evidence desk (evidence_calls): c[h] = [pUp, pDown, side, tier, on]; the outcome in usual moves. */
function fromEvidence(rec) {
  if (!rec || !rec.settled || !rec.actual || rec.void || !num(rec.sigma)) return [];
  const out = [];
  for (const [h, m] of H_KEYS) {
    const c = rec.c && rec.c[h];
    const y = rec.actual[h];
    if (!Array.isArray(c) || !num(y)) continue;
    const [pu, pd, side, , on] = c;
    const movePct = y * rec.sigma * Math.sqrt(h) * 100;
    // its chances are of a move of 0.3 usual moves either way; the share of "up" among the two stands for P(up)
    const pUp = num(pu) && num(pd) && pu + pd > 0 ? pu / (pu + pd) : null;
    const lean = side > 0 ? "up" : side < 0 ? "down" : null;
    out.push({ engine: `evidence:${m}`, date: rec.date, symbol: rec.symbol, lean, pUp, movePct, inBand: null });
    if (on) out.push({ engine: `evidence-on:${m}`, date: rec.date, symbol: rec.symbol, lean, pUp, movePct, inBand: null });
  }
  return out;
}

/** The consensus (consensus_calls), from 4 Dec 2026 when it began keeping what it showed (`s`). */
function fromConsensus(rec) {
  if (!rec || !rec.settled || !rec.actual || !rec.s || !num(rec.sigma)) return [];
  const out = [];
  for (const [h, m] of H_KEYS) {
    const s = rec.s[h];
    const y = rec.actual[h];
    if (!s || !num(y)) continue;
    const movePct = y * rec.sigma * Math.sqrt(h);
    const close = rec.price * (1 + movePct / 100);
    const inBand = num(s.low) && num(s.high) ? close >= s.low - 1e-9 && close <= s.high + 1e-9 : null;
    out.push({ engine: `consensus:${m}`, date: rec.date, symbol: rec.symbol, lean: s.lean === "up" || s.lean === "down" ? s.lean : null, pUp: num(s.pUp) ? s.pUp : null, movePct, inBand });
  }
  return out;
}

/** The morning call (morning_calls): the price at 9:45 against the reference price, in ATR units. */
function fromMorning(rec) {
  if (!rec || rec.void || !rec.y45 || !num(rec.y45.c45) || !num(rec.atr) || !num(rec.L) || !(rec.L > 0)) return [];
  const group = rec.stage === "pre" ? "pre" : rec.stage === "auction" ? "auction" : "opening";
  return [{ engine: `morning:${group}`, date: rec.date, symbol: rec.symbol, lean: rec.side === "up" || rec.side === "down" ? rec.side : null, pUp: num(rec.p45) ? rec.p45 : null, movePct: ((rec.y45.c45 * rec.atr) / rec.L) * 100, inBand: typeof rec.inBand45 === "boolean" ? rec.inBand45 : null }];
}

/** Stocks of the Day (daypick_calls): the 5- and 15-minute forecasts shown beside each call; ret* is % in the call's direction. */
function fromDaypicks(rec) {
  const o = rec && rec.outcome;
  if (!o || o.result === "unchecked" || !rec.forecast || !num(rec.side)) return [];
  const out = [];
  for (const [k, ret, m] of [["h5", "ret5", "5"], ["h15", "ret15", "15"]]) {
    const f = rec.forecast[k];
    if (!f || !num(o[ret])) continue;
    out.push({ engine: `daypicks:${m}`, date: rec.date, symbol: rec.symbol, lean: f.lean === "up" || f.lean === "down" ? f.lean : null, pUp: num(f.pUp) ? f.pUp : null, movePct: o[ret] * rec.side, inBand: null });
  }
  return out;
}

/** The opening-price forecast (open_forecasts): the gap it forecast against the gap that came; a lean is 0.1% or more. */
function fromOpen(rec) {
  if (!rec || !rec.actual || !num(rec.actual.gapPct) || !num(rec.gapPct) || rec.isIndex) return [];
  return [{ engine: "open", date: rec.date, symbol: rec.symbol, lean: Math.abs(rec.gapPct) >= 0.1 ? (rec.gapPct > 0 ? "up" : "down") : null, pUp: null, movePct: rec.actual.gapPct, predPct: rec.gapPct, inBand: typeof rec.inBand === "boolean" ? rec.inBand : null }];
}

/** The call card's kept next-day, week and month calls (callcard_calls, 4 Dec 2026): the first card of the session for each
 * stock, scored on the close h sessions later; the band is the 68% range. */
function fromCallcard(rec) {
  if (!rec || !rec.actual || !num(rec.actual.movePct) || !num(rec.h)) return [];
  if (rec.trend) return []; // the trend block's outlooks keep their own live record (callcard.js `live().trend`)
  const id = rec.h === 1 ? "day" : rec.h === 5 ? "week" : rec.h === 21 ? "month" : null;
  if (!id) return [];
  const lean = rec.direction === "up" || rec.direction === "down" ? rec.direction : null;
  return [{ engine: `callcard:${id}`, date: rec.date, symbol: rec.symbol, lean, pUp: num(rec.pUp) ? rec.pUp : null, movePct: rec.actual.movePct, predPct: num(rec.predPct) ? rec.predPct : null, inBand: typeof rec.actual.in68 === "boolean" ? rec.actual.in68 : null }];
}

/** The stored collections and how each is read. */
const SOURCES = [
  { collection: "horizon_forecasts", read: fromHorizon },
  { collection: "evidence_calls", read: fromEvidence },
  { collection: "consensus_calls", read: fromConsensus },
  { collection: "morning_calls", read: fromMorning },
  { collection: "daypick_calls", read: fromDaypicks },
  { collection: "open_forecasts", read: fromOpen },
  { collection: "callcard_calls", read: fromCallcard },
];

const ENGINES = [
  { id: "horizon:5", name: "15-minute forecaster, 5 minutes ahead", what: "Leans at 55% or more one way." },
  { id: "horizon:15", name: "15-minute forecaster, 15 minutes ahead", what: "Leans at 55% or more one way." },
  { id: "consensus:5", name: "Consensus forecast, 5 minutes ahead", what: "What the Desk's consensus card showed (kept since 4 Dec 2026)." },
  { id: "consensus:15", name: "Consensus forecast, 15 minutes ahead", what: "What the Desk's consensus card showed (kept since 4 Dec 2026)." },
  { id: "evidence:5", name: "Evidence desk, 5 minutes ahead (every call)", what: "Every call with a side, proven tier or not." },
  { id: "evidence:15", name: "Evidence desk, 15 minutes ahead (every call)", what: "Every call with a side, proven tier or not." },
  { id: "evidence-on:5", name: "Evidence desk, 5 minutes ahead (gate on)", what: "Only the calls its own proof gate let through." },
  { id: "evidence-on:15", name: "Evidence desk, 15 minutes ahead (gate on)", what: "Only the calls its own proof gate let through." },
  { id: "morning:pre", name: "Morning call before the open → 9:45", what: "The pre-market call, judged on the 9:45 price." },
  { id: "morning:auction", name: "Morning call at the auction → 9:45", what: "The 9:08 call, judged on the 9:45 price." },
  { id: "morning:opening", name: "Morning call after the open → 9:45", what: "The 5-minute calls from 9:15, judged on the 9:45 price." },
  { id: "daypicks:5", name: "Stocks of the Day: forecast beside the call, 5 minutes", what: "The lean shown beside each call." },
  { id: "daypicks:15", name: "Stocks of the Day: forecast beside the call, 15 minutes", what: "The lean shown beside each call." },
  { id: "open", name: "Opening-price forecast", what: "The gap forecast; a lean is a forecast gap of 0.1% or more." },
  { id: "callcard:day", name: "Call card: next session (daily-v1)", what: "The first card shown each session; a lean is a 55% chance or more one way; band = the 68% range." },
  { id: "callcard:week", name: "Call card: next week (daily-v1)", what: "Judged on the close 5 sessions later." },
  { id: "callcard:month", name: "Call card: next month (daily-v1)", what: "Judged on the close 21 sessions later." },
];

/**
 * Every engine's stored calls, summed.
 * @param items  (collection) → the stored records (docs.items)
 */
function collect(items) {
  const accs = {};
  for (const src of SOURCES) {
    let list = [];
    try {
      list = items(src.collection) || [];
    } catch (_) {
      list = [];
    }
    for (const rec of list) {
      for (const c of src.read(rec)) addCall(accs[c.engine] || (accs[c.engine] = newAcc()), c);
    }
  }
  return accs;
}

function report(accs) {
  const dates = new Set();
  for (const a of Object.values(accs)) for (const d of a.days.keys()) dates.add(d);
  const cut = cutOf([...dates]);
  const all = [...dates].sort();
  const rows = ENGINES.filter((e) => accs[e.id]).map((e) => ({ id: e.id, name: e.name, what: e.what, ...judge(accs[e.id], { cut }) }));
  return { version: RULES.version, rules: { ...RULES }, sessions: all.length, from: all[0] || null, to: all[all.length - 1] || null, cut, rows };
}

module.exports = { RULES, FLAT_PCT, BINS, ENGINES, SOURCES, wilson, newAcc, addCall, core, cutOf, judge, fromHorizon, fromEvidence, fromConsensus, fromMorning, fromDaypicks, fromOpen, fromCallcard, collect, report };
