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
//   FROM      the price at the moment the call was made (31 December 2026), not the close of the bar it was worked out from. That
//             close is one trade, at the bid or at the offer; the next one often springs back, and what had moved between the close
//             and the call counted too. On 60 sessions of the NIFTY 100, "the last bar's move is undone" was right 53.5% of the
//             time from the close and 52.7% from the next trade. The forecaster stood here as "beats a coin" at 53.9% while the
//             leans the Desk states, judged from the price on the screen, were right less than half the time. A call whose price
//             was not kept is not judged for its side; its band is.
//   HIT       a leaning call whose price moved its way by more than the flat threshold. Hit rate = hits ÷ judged, with
//             Wilson's 95% range and a t-statistic over sessions (each day's hits above or below half is one
//             observation: stocks on one day move together).
//   PROBABILITY  where the engine stated one: the Brier score on the judged moves, against always saying that sample's own
//             share of rises (skill above 0 = better than that).
//   BAND      where the engine drew a band meant to hold about 70% of outcomes: the share that fell inside.
//   PARTS     the earlier 70% and the latest 30% of the days, as on the trade bench.
//   VERDICT   "beats a coin" — 200 or more judged calls over 20 or more sessions, a hit rate above 50% with t ≥ 3, above 50% in
//             both parts; "worse than a coin" — t ≤ −2; else "not proven". A measured past, never an accuracy promise.
//
// Pure: it reads records handed to it; no clock, network, AI or order.

const COSTS = require("./costs");
const FLAT_PCT = 0.05;
const RULES = {
  version: 2,
  from: "The price at the moment the call was made; a call kept without it is not judged for its side.",
  lean: "Each engine's own lean, as its screen showed it; a call with no lean is not judged.",
  flatPct: FLAT_PCT,
  flat: `A move under ${FLAT_PCT}% of the price either way is flat: not judged for the side, but counted, and charged like any other in the result after charges.`,
  get net() {
    return `After charges: the move on the called side less ${COSTS.roundTripPct()}% for a round trip, flat moves included.`;
  },
  hit: "A leaning call whose price moved its way by more than the flat threshold.",
  probability: "Brier score on the judged moves, against always saying that sample's own share of rises.",
  band: "The share of outcomes inside a band meant to hold about 70% of them.",
  pass: { judged: 200, sessions: 20, t: 3, lose: 2 }, // 1 Jan 2027: to pass, the standing rule's three errors; to be called worse, two
  split: 0.7,
};
const BINS = [[0.5, 0.55], [0.55, 0.6], [0.6, 0.7], [0.7, 1.01]];

const { num, z1: r1, z2: r2, z3: r3 } = require("../figures");

function wilson(/** @type {number} */ k, /** @type {number} */ n) {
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
  return { days: new Map(), stocks: new Set(), /** @type {Map<string, number[]>} */ band: new Map() }; // band: stock → [checked, inside]
}

/**
 * Add one checked call.
 * @param c - { date, symbol, lean: "up"|"down"|null, pUp: number|null, movePct: number, inBand: boolean|null }
 */
function addCall(/** @type {NewAccOut} */ acc, /** @type {Shape} */ c) {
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
    if (c.symbol) {
      const b = acc.band.get(c.symbol) || [0, 0];
      b[0] += 1;
      if (c.inBand) b[1] += 1;
      acc.band.set(c.symbol, b);
    }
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

/**
 * The figures over the days in [from, to).
 * @returns {CoreResult}
 */
function core(/** @type {NewAccOut} */ acc, /** @type {{ from?: string | null, to?: string | null }} */ { from = null, to = null } = {}) {
  const dates = [...acc.days.keys()].filter((d) => (!from || d >= from) && (!to || d < to)).sort();
  const T = emptyDay();
  /** @type {number[]} */ const perDay = [];
  /** @type {number[]} */ const nets = [];
  for (const date of dates) {
    const d = acc.days.get(date);
    for (const k of /** @type {Exclude<keyof ReturnType<typeof emptyDay>, "bins">[]} */ (["n", "leaning", "flat", "judged", "hits", "pN", "pSum", "ups", "bN", "bIn", "eN", "eAbs", "eSq", "rwAbs", "rwSq", "net", "paid"])) T[k] += d[k] || 0;
    d.bins.forEach((/** @type {number[]} */ b, /** @type {number} */ i) => {
      T.bins[i][0] += b[0];
      T.bins[i][1] += b[1];
    });
    if (d.judged) perDay.push(d.hits - d.judged / 2);
    if (d.leaning) nets.push(d.net / d.leaning);
  }
  if (!T.n) return /** @type {CoreResult} */ ({ n: 0 });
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
    brierSkill: num(brier) && Number(base) > 0 ? r3(1 - brier / Number(base)) : null,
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

function tOf(/** @type {number[]} */ list) {
  const n = list.length;
  if (n < 2) return null;
  const m = list.reduce((a, x) => a + x, 0) / n;
  const sd = Math.sqrt(list.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1));
  return sd > 0 ? m / (sd / Math.sqrt(n)) : null;
}

function cutOf(/** @type {string[]} */ dates, /** @type {number} */ split = RULES.split) {
  const all = [...new Set(dates)].sort();
  if (all.length < 2) return null;
  return all[Math.min(all.length - 1, Math.floor(all.length * split))];
}

/** One engine: its figures, its two parts, and the verdict in words. */
function judge(/** @type {NewAccOut} */ acc, /** @type {{ cut?: string | null }} */ { cut = null } = {}) {
  const all = core(acc);
  const strip = (/** @type {CoreOut} */ x) => (x && x.n ? { n: x.n, sessions: x.sessions, judged: x.judged, hitPct: x.hitPct, t: x.t, brierSkill: x.brierSkill, bandPct: x.bandPct } : /** @type {CoreResult} */ ({ n: 0 }));
  const earlier = cut ? core(acc, { to: cut }) : /** @type {CoreResult} */ ({ n: 0 });
  const latest = cut ? core(acc, { from: cut }) : /** @type {CoreResult} */ ({ n: 0 });
  const P = RULES.pass;
  let verdict = "not proven";
  let why;
  if (!all.n) why = "No checked calls kept.";
  else if (!(all.judged >= P.judged && all.sessions >= P.sessions)) why = `Too few: ${all.judged || 0} judged calls over ${all.sessions} sessions (needs ${P.judged} over ${P.sessions}).`;
  else if (num(all.t) && all.t <= -P.lose) {
    verdict = "worse than a coin";
    why = `${all.hitPct}% right on ${all.judged} judged calls, t ${all.t}: wrong more often than chance explains.`;
  } else if (!(Number(all.hitPct) > 50 && num(all.t) && all.t >= P.t)) why = `${all.hitPct}% right on ${all.judged} judged calls, t ${all.t ?? "—"}: chance explains it.`;
  else if (!(Number(earlier.hitPct) > 50 && Number(latest.hitPct) > 50)) why = "Above half overall, but not in both the earlier and the latest part.";
  else {
    verdict = "beats a coin";
    why = `${all.hitPct}% right on ${all.judged} judged calls over ${all.sessions} sessions (95% range ${all.hitRange[0]}–${all.hitRange[1]}%), t ${all.t}, above half in both parts. A measured past, not a promise.${Number(all.netPct) > 0 && Number(all.netT) >= P.t ? ` After charges such a call made ${all.netPct}%.` : ` It still does not pay: after charges such a call made ${all.netPct}% on average.`}`;
  }
  let band = null;
  if (all.bandN >= 200) band = Number(all.bandPct) < 60 ? "too narrow: fewer outcomes inside than the 70% it promises" : Number(all.bandPct) > 80 ? "too wide: more outcomes inside than the 70% it promises" : "about as wide as it promises";
  return { verdict, why, band, stocks: acc.stocks.size, ...all, earlier: strip(earlier), latest: strip(latest) };
}

/**
 * 1 Jan 2027 (docs/architecture/76, point 3): the band's share inside, by kind of stock. "Holds 70% overall" can hide a group where
 * it does not: the thinly traded, one sector. `groups(symbol)` names the groups a stock belongs to ([{ kind, id }]); a group is
 * judged in words only on BAND_BY.min checked bands (the same 200 the whole band needs), and listed from BAND_BY.show.
 */
const BAND_BY = { min: 200, show: 50 };
const bandWord = (/** @type {number} */ pct) => (pct < 60 ? "too narrow" : pct > 80 ? "too wide" : "as promised");
function bandBy(/** @type {NewAccOut} */ acc, /** @type {(symbol: string) => { kind: string, id: string }[]} */ groups) {
  /** @type {Map<string, { kind: string, id: string, n: number, inside: number, stocks: number }>} */ const sum = new Map();
  for (const [symbol, [n, inside]] of acc.band || []) {
    for (const g of groups(symbol) || []) {
      const key = `${g.kind}|${g.id}`;
      const row = sum.get(key) || { kind: g.kind, id: g.id, n: 0, inside: 0, stocks: 0 };
      row.n += n;
      row.inside += inside;
      row.stocks += 1;
      sum.set(key, row);
    }
  }
  return [...sum.values()]
    .filter((r) => r.n >= BAND_BY.show)
    .map((r) => {
      const pct = r1((r.inside / r.n) * 100);
      return { kind: r.kind, id: r.id, stocks: r.stocks, n: r.n, pct, word: r.n >= BAND_BY.min ? bandWord(pct) : "too few to say" };
    })
    .sort((a, b) => (a.kind === b.kind ? a.pct - b.pct : a.kind < b.kind ? -1 : 1));
}

/* ============================================================ the engines' stored calls, read back */
// Each reader turns one stored record into checked calls { engine, date, symbol, lean, pUp, movePct, inBand }.
// A record that was never checked (or was set aside as void) gives none.

const leanOfP = (/** @type {number} */ p, /** @type {number} */ edge) => (num(p) && Math.max(p, 1 - p) >= edge ? (p >= 0.5 ? "up" : "down") : null);
/** @type {[number, string][]} */
const H_KEYS = [[1, "5"], [3, "15"]];

/**
 * One checked call from the price at the moment it was made. @param close the price it was worked out from @param now the price then, or
 * null (then the side is not judged) @param end the price it is checked on
 */
function fromNow(/** @type {{ close: number, now: number | null, end: number, pred?: number | null }} */ { close, now, end, pred = null }) {
  if (!(Number(now) > 0)) return { judged: false, movePct: (end / close - 1) * 100, predPct: Number(pred) > 0 ? (Number(pred) / close - 1) * 100 : null };
  return { judged: true, movePct: (end / Number(now) - 1) * 100, predPct: Number(pred) > 0 ? (Number(pred) / Number(now) - 1) * 100 : null };
}
const NEAR_MS = 20000;
const noPrice = () => null;

/** The 15-minute forecaster (horizon_forecasts): lean at 55% or more one way, as its screen says. @param near (symbol, ms) → a price another record kept then */
function fromHorizon(/** @type {Rec} */ rec, /** @type {(symbol: string, t: number) => number | null} */ near = noPrice) {
  if (!rec || !rec.settled || !rec.actual || rec.void) return [];
  /** @type {Shape[]} */ const out = [];
  const now = num(rec.lp) ? rec.lp : near(rec.symbol, Date.parse(rec.madeAt));
  for (const [h, m] of H_KEYS) {
    const f = rec.horizons && rec.horizons[h];
    const a = rec.actual[h];
    if (!f || !a || !num(a.pct)) continue;
    const k = rec.price > 0 ? fromNow({ close: rec.price, now, end: rec.price * (1 + a.pct / 100), pred: num(f.pct) ? rec.price * (1 + f.pct / 100) : null }) : { judged: false, movePct: a.pct, predPct: num(f.pct) ? f.pct : null };
    out.push({ engine: `horizon:${m}`, date: rec.date, symbol: rec.symbol, lean: k.judged ? leanOfP(f.pUp, 0.55) : null, pUp: k.judged && num(f.pUp) ? f.pUp : null, movePct: k.movePct, predPct: k.predPct, inBand: typeof a.inBand === "boolean" ? a.inBand : null });
  }
  return out;
}

/** The evidence desk (evidence_calls): c[h] = [pUp, pDown, side, tier, on]; the outcome in usual moves. */
function fromEvidence(/** @type {Rec} */ rec) {
  if (!rec || !rec.settled || !rec.actual || rec.void || !num(rec.sigma)) return [];
  /** @type {Shape[]} */ const out = [];
  for (const [h, m] of H_KEYS) {
    const c = rec.c && rec.c[h];
    const y = rec.actual[h];
    if (!Array.isArray(c) || !num(y)) continue;
    const [pu, pd, side, , on] = c;
    const yPct = /** @type {number} */ (y) * /** @type {number} */ (rec.sigma) * Math.sqrt(h) * 100;
    const k = rec.price > 0 ? fromNow({ close: rec.price, now: rec.lp, end: rec.price * (1 + yPct / 100) }) : { judged: false, movePct: yPct };
    // its chances are of a move of 0.3 usual moves either way; the share of "up" among the two stands for P(up)
    const pUp = k.judged && num(pu) && num(pd) && pu + pd > 0 ? pu / (pu + pd) : null;
    const lean = !k.judged ? null : side > 0 ? "up" : side < 0 ? "down" : null;
    out.push({ engine: `evidence:${m}`, date: rec.date, symbol: rec.symbol, lean, pUp, movePct: k.movePct, inBand: null });
    if (on) out.push({ engine: `evidence-on:${m}`, date: rec.date, symbol: rec.symbol, lean, pUp, movePct: k.movePct, inBand: null });
  }
  return out;
}

/** The consensus (consensus_calls), from 4 Dec 2026 when it began keeping what it showed (`s`). */
function fromConsensus(/** @type {Rec} */ rec, /** @type {(symbol: string, t: number) => number | null} */ near = noPrice) {
  if (!rec || !rec.settled || !rec.actual || !rec.s || !num(rec.sigma)) return [];
  /** @type {Shape[]} */ const out = [];
  const now = num(rec.lp) ? rec.lp : near(rec.symbol, Date.parse(rec.at));
  // 31 Dec 2026: its target is the first bar end 2½ (15) minutes away or more, so its 15-minute forecast is mostly the FOURTH bar
  // and its late 5-minute one the second. Only the third was read: 13 calls of 15 minutes were counted beside 5,594 of 5
  for (const [key, s] of Object.entries(rec.s)) {
    const h = Number(key);
    const y = rec.actual[h];
    if (!s || !(h >= 1 && h <= 4) || !num(y)) continue;
    const m = h <= 2 ? "5" : "15";
    const close = rec.price * (1 + (y * rec.sigma * Math.sqrt(h)) / 100);
    const k = fromNow({ close: rec.price, now, end: close });
    const inBand = num(s.low) && num(s.high) ? close >= s.low - 1e-9 && close <= s.high + 1e-9 : null;
    out.push({ engine: `consensus:${m}`, date: rec.date, symbol: rec.symbol, lean: k.judged && (s.lean === "up" || s.lean === "down") ? s.lean : null, pUp: k.judged && num(s.pUp) ? s.pUp : null, movePct: k.movePct, inBand });
  }
  return out;
}

/** The Desk's own forecast (bestcast_calls), as the screen stated it, from the price on the screen. */
function fromBestcast(/** @type {Rec2} */ rec) {
  const s = rec && rec.shown;
  if (!s || !rec.settled || rec.void || !(Number(rec.actual) > 0) || !(rec.nowPrice > 0) || !["5", "15"].includes(String(rec.key))) return [];
  const k = fromNow({ close: rec.nowPrice, now: rec.nowPrice, end: rec.actual, pred: s.price });
  const inBand = num(s.low) && num(s.high) ? Number(rec.actual) >= s.low - 1e-9 && Number(rec.actual) <= s.high + 1e-9 : null;
  return [{ engine: `best:${rec.key}`, date: rec.date, symbol: rec.symbol, lean: s.lean === "up" || s.lean === "down" ? s.lean : null, pUp: num(s.pUp) ? s.pUp : null, movePct: k.movePct, predPct: k.predPct, inBand }];
}

/** The prices other records kept: (symbol, ms) → the one nearest in time, 20 seconds off at the most, or null. */
function pricesKept(/** @type {(name: string) => object[]} */ items) {
  /** @type {Map<string, number[][]>} */ const by = new Map();
  const put = (/** @type {string} */ symbol, /** @type {number} */ t, /** @type {number} */ p) => {
    if (!(p > 0) || !num(t)) return;
    const k = `${symbol}|${Math.floor(t / NEAR_MS)}`;
    /** @type {number[][]} */ (by.get(k) || by.set(k, []).get(k)).push([t, p]);
  };
  const each = (/** @type {string} */ name, /** @type {(r: import("../types/records").Stored) => unknown} */ fn) => {
    try {
      for (const r of items(name) || []) fn(r);
    } catch (_) {
      /* that collection is not there */
    }
  };
  each("evidence_calls", (r) => put(r.symbol, Date.parse(r.madeAt), r.lp));
  each("bestcast_calls", (r) => put(r.symbol, Date.parse(r.at), r.nowPrice));
  return (/** @type {string} */ symbol, /** @type {number} */ t) => {
    if (!num(t)) return null;
    let best = null;
    for (const d of [-1, 0, 1]) for (const [at, p] of by.get(`${symbol}|${Math.floor(t / NEAR_MS) + d}`) || []) if (Math.abs(at - t) <= NEAR_MS && (!best || Math.abs(at - t) < Math.abs(best[0] - t))) best = [at, p];
    return best && best[1];
  };
}

/** The morning call (morning_calls): the price at 9:45 against the reference price, in ATR units. */
function fromMorning(/** @type {Rec3} */ rec) {
  if (!rec || rec.void || !rec.y45 || !num(rec.y45.c45) || !num(rec.atr) || !num(rec.L) || !(rec.L > 0)) return [];
  const group = rec.stage === "pre" ? "pre" : rec.stage === "auction" ? "auction" : "opening";
  return [{ engine: `morning:${group}`, date: rec.date, symbol: rec.symbol, lean: rec.side === "up" || rec.side === "down" ? rec.side : null, pUp: num(rec.p45) ? rec.p45 : null, movePct: ((rec.y45.c45 * rec.atr) / rec.L) * 100, inBand: typeof rec.inBand45 === "boolean" ? rec.inBand45 : null }];
}

/** Stocks of the Day (daypick_calls): the 5- and 15-minute forecasts shown beside each call; ret* is % in the call's direction. */
function fromDaypicks(/** @type {Rec4} */ rec) {
  const o = rec && rec.outcome;
  if (!o || o.result === "unchecked" || !rec.forecast || !num(rec.side)) return [];
  /** @type {Shape[]} */ const out = [];
  for (const [k, ret, m] of [["h5", "ret5", "5"], ["h15", "ret15", "15"]]) {
    const f = rec.forecast[k];
    if (!f || !num(o[ret])) continue;
    out.push({ engine: `daypicks:${m}`, date: rec.date, symbol: rec.symbol, lean: f.lean === "up" || f.lean === "down" ? f.lean : null, pUp: num(f.pUp) ? f.pUp : null, movePct: o[ret] * rec.side, inBand: null });
  }
  return out;
}

/** The opening-price forecast (open_forecasts): the gap it forecast against the gap that came; a lean is 0.1% or more. */
function fromOpen(/** @type {Rec5} */ rec) {
  if (!rec || !rec.actual || !num(rec.actual.gapPct) || !num(rec.gapPct) || rec.isIndex) return [];
  return [{ engine: "open", date: rec.date, symbol: rec.symbol, lean: Math.abs(rec.gapPct) >= 0.1 ? (rec.gapPct > 0 ? "up" : "down") : null, pUp: null, movePct: rec.actual.gapPct, predPct: rec.gapPct, inBand: typeof rec.inBand === "boolean" ? rec.inBand : null }];
}

/** The call card's kept next-day, week and month calls (callcard_calls, 4 Dec 2026): the first card of the session for each
 * stock, scored on the close h sessions later; the band is the 68% range. */
function fromCallcard(/** @type {Rec6} */ rec) {
  if (!rec || !rec.actual || !num(rec.actual.movePct) || !num(rec.h)) return [];
  if (rec.trend) return []; // the trend block's outlooks keep their own live record (callcard.js `live().trend`)
  const id = rec.h === 1 ? "day" : rec.h === 5 ? "week" : rec.h === 21 ? "month" : null;
  if (!id) return [];
  const lean = rec.direction === "up" || rec.direction === "down" ? rec.direction : null;
  return [{ engine: `callcard:${id}`, date: rec.date, symbol: rec.symbol, lean, pUp: num(rec.pUp) ? rec.pUp : null, movePct: rec.actual.movePct, predPct: num(rec.predPct) ? rec.predPct : null, inBand: typeof rec.actual.in68 === "boolean" ? rec.actual.in68 : null }];
}

/** The stored collections and how each is read. */
/** @type {{ collection: string, read: (rec: import("../types/records").Stored, near: (symbol: string, t: number) => number | null) => Shape[] }[]} */
const SOURCES = [
  { collection: "bestcast_calls", read: fromBestcast },
  { collection: "horizon_forecasts", read: fromHorizon },
  { collection: "evidence_calls", read: fromEvidence },
  { collection: "consensus_calls", read: fromConsensus },
  { collection: "morning_calls", read: fromMorning },
  { collection: "daypick_calls", read: fromDaypicks },
  { collection: "open_forecasts", read: fromOpen },
  { collection: "callcard_calls", read: fromCallcard },
];

const ENGINES = [
  { id: "best:5", name: "The Desk's forecast, 5 minutes ahead", what: "What the Desk stated, from the price on the screen." },
  { id: "best:15", name: "The Desk's forecast, 15 minutes ahead", what: "What the Desk stated, from the price on the screen." },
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
function collect(/** @type {(name: string) => object[]} */ items) {
  /** @type {Record<string, NewAccOut>} */ const accs = {};
  const near = pricesKept(items);
  for (const src of SOURCES) {
    /** @type {object[]} */ let list = [];
    try {
      list = items(src.collection) || [];
    } catch (_) {
      list = [];
    }
    for (const rec of list) {
      for (const c of src.read(rec, near)) addCall(accs[c.engine] || (accs[c.engine] = newAcc()), c);
    }
  }
  return accs;
}

const DAY_KEYS = /** @type {Exclude<keyof ReturnType<typeof emptyDay>, "bins">[]} */ (["n", "leaning", "flat", "judged", "hits", "pN", "pSum", "ups", "bN", "bIn", "eN", "eAbs", "eSq", "rwAbs", "rwSq", "net", "paid"]);
const DAYS_KEPT = 500;
const r6 = (/** @type {number} */ x) => Math.round(x * 1e6) / 1e6;

/**
 * 2 Jan 2027: a day's sums kept for good. The calls themselves are deleted after 10 to 45 days, so a forecast could never reach the 20
 * sessions a verdict asks for, nor the 40 that `drift` (market/accuracy.js) asks for. A call is not kept longer: only each engine's sums of
 * a day are, and a day is taken from the record only where the calls of it are gone. Sums made by other definitions are left out.
 * @param kept the saved record or null   @param accs what collect() returned; the older days are added to it
 * @returns the record to save
 */
function keepDays(/** @type {DaysDoc | null} */ kept, /** @type {CollectOut} */ accs) {
  const same = kept && kept.version === RULES.version && kept.engines ? kept.engines : {};
  /** @type {DaysDoc} */ const doc = { version: RULES.version, engines: {} };
  for (const id of new Set([...Object.keys(same), ...Object.keys(accs)])) {
    const acc = accs[id] || (accs[id] = newAcc());
    for (const [date, row] of Object.entries(same[id] || {})) {
      const now = acc.days.get(date);
      if (!Array.isArray(row) || row.length !== DAY_KEYS.length + 2 * BINS.length || (now && now.n >= row[0])) continue;
      const d = emptyDay();
      DAY_KEYS.forEach((k, i) => void (d[k] = row[i]));
      d.bins = BINS.map((_, i) => [row[DAY_KEYS.length + 2 * i], row[DAY_KEYS.length + 2 * i + 1]]);
      acc.days.set(date, d);
    }
    const dates = [...acc.days.keys()].sort().slice(-DAYS_KEPT);
    doc.engines[id] = Object.fromEntries(dates.map((date) => [date, [...DAY_KEYS.map((k) => r6(acc.days.get(date)[k])), ...acc.days.get(date).bins.flat()]]));
  }
  return doc;
}

function report(/** @type {CollectOut} */ accs, /** @type {{ groups?: ((symbol: string) => { kind: string, id: string }[]) | null }} */ { groups = null } = {}) {
  /** @type {Set<string>} */ const dates = new Set();
  for (const a of Object.values(accs)) for (const d of a.days.keys()) dates.add(d);
  const cut = cutOf([...dates]);
  const all = [...dates].sort();
  const rows = ENGINES.filter((e) => accs[e.id]).map((e) => {
    const by = groups ? bandBy(accs[e.id], groups) : [];
    return { id: e.id, name: e.name, what: e.what, ...judge(accs[e.id], { cut }), ...(by.length ? { bandBy: by } : {}) };
  });
  return { version: RULES.version, rules: { ...RULES }, sessions: all.length, from: all[0] || null, to: all[all.length - 1] || null, cut, rows };
}

module.exports = { RULES, keepDays, FLAT_PCT, BINS, BAND_BY, bandBy, ENGINES, SOURCES, wilson, newAcc, addCall, core, cutOf, judge, fromHorizon, fromEvidence, fromConsensus, fromBestcast, pricesKept, fromMorning, fromDaypicks, fromOpen, fromCallcard, collect, report };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {NonNullable<ReturnType<typeof newAcc>>} NewAccOut */
/** @typedef {{ engine: string, date: string, symbol: string, lean: string | null, pUp: number | null, movePct: number, inBand: boolean | null, predPct?: number | null }} Shape */
/** @typedef {NonNullable<ReturnType<typeof core>>} CoreOut */
/** @typedef {import("../types/records").Stored} Rec */
/** @typedef {{ x: number[], zl: number, zr: number, zs: number, scale: number, hc: number | null, ho: number }} Rf */
/** @typedef {{ pUp?: number, lean?: string, tier?: string, low?: number, high?: number, price: number }} Shape2 */
/** @typedef {import("../types/records").Stored} Rec2 */
/** @typedef {import("../types/records").Stored} Rec3 */
/** @typedef {import("../types/records").Stored} Rec4 */
/** @typedef {import("../types/records").Stored} Rec5 */
/** @typedef {{ id: string, symbol: string, date: string, h: number, horizon: string, at: string, from: number, direction: string | null, pUp: number, predPct: number, low68: number, high68: number, low90: number, high90: number, stop: number | null, targets: number[], tradeable: boolean, layer: string, proven: boolean, actual?: Actual, trend?: boolean }} Rec6 */
/** @typedef {{ date?: string, close?: number, movePct: number, in68?: boolean, in90?: boolean, hitStop?: null, hitT1?: null }} Actual */
/** @typedef {NonNullable<ReturnType<typeof collect>>} CollectOut */
/** @typedef {{ n: number, sessions: number, leaning: number, leaningPct: number, flat: number, judged: number, hitPct: number | null, hitRange: (number | null)[], t: number | null, netPct: number | null, netT: number | null, paidPct: number | null, brier: number | null, brierSkill: number | null, brierN: number, bandN: number, bandPct: number | null, errN: number, maePct: number | null, rmsePct: number | null, rwMaePct: number | null, rwRmsePct: number | null, rmseSkill: number | null, calibration: CalibrationRow[] }} CoreResult */
/** @typedef {{ from: number, to: number, n: number, hitPct: number | null }} CalibrationRow */
/** @typedef {{ version: number, engines: Record<string, Record<string, number[]>> }} DaysDoc */
