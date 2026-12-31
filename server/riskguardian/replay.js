"use strict";
// Risk Guardian · the replay harness (docs/architecture/26-risk-guardian.md, section 10).
//
// One trade is walked bar by bar under one exit model, with rules chosen to flatter NOTHING:
//   · the stop that a bar is tested against is the one known BEFORE that bar opened;
//   · a bar that touches the stop is a stop-out, even if the same bar also made a new high (the worse order is assumed);
//   · a bar that opens beyond the stop fills at the open, not at the stop (a gap costs what it costs);
//   · every fill pays slippage, and the result is net of every charge;
//   · whatever is still open is closed at the simulation's exit minute, before the broker's own square-off.
// Pure. The models: the adaptive trail (trail.js) and the plain fixed-percentage trail it has to beat.

const M = require("./math");
const C = require("./context");
const T = require("./trail");
const { chargeParts } = require("../trading/journal");
const { exitMinFor } = require("../market/session");

const fixed = (/** @type {number} */ pct) => ({ kind: "fixed", name: `fixed ${pct}%`, pct });
const adaptive = (/** @type {Params} */ params, /** @type {string} */ name = "adaptive") => ({ kind: "adaptive", name, params: T.cleanParams(params) });

/** Zerodha's charges on an intraday NSE round trip of `qty` shares (the journal's own estimate). */
function costOf(/** @type {number} */ entry, /** @type {number} */ exit, /** @type {number} */ qty, /** @type {boolean} */ long = true, /** @type {string} */ exchange = "NSE") {
  const buy = (long ? entry : exit) * qty;
  const sell = (long ? exit : entry) * qty;
  const p = chargeParts({ exchange, turnoverBuy: buy, turnoverSell: sell, intraday: true });
  return p.brokerage + p.stt + p.exchange + p.sebi + p.gst + p.stamp + p.dp;
}

/**
 * @param frame  context.build(bars…) with its profile set
 * @param trade - { i: the bar whose close gave the signal (entry at the next bar's open), side, price?: an own entry price, qty? }
 * @param model  fixed(pct) | adaptive(params)
 * @param o - { slipPct = 0.02, notional = 100000, tick = 0.05, spreadPct = 0.03, cas = true, lead = 0 (minutes before the exit minute), exitMin }
 * @returns the trade's result, or null when there was no bar left to trade on
 */
function simulate(/** @type {Frame} */ frame, /** @type {{ i: number, side: string }} */ trade, /** @type {AdaptiveOut | FixedOut} */ model, /** @type {Record<string, never>} */ o = {}) {
  const bars = frame.bars;
  const side = trade.side === "short" ? "short" : "long";
  const s = side === "short" ? -1 : 1;
  const d = frame.days[frame.day[trade.i]];
  const e = trade.i + 1;
  if (!d || e >= d.hi) return null;
  const slip = (o.slipPct === undefined ? 0.02 : o.slipPct) / 100;
  const tick = o.tick || 0.05;
  const exitMin = (M.num(o.exitMin) ? o.exitMin : exitMinFor(d.day, { cas: o.cas !== false })) - (o.lead || 0);
  let endI = -1;
  for (let j = e; j < d.hi; j++) if (M.istMinute(bars[j].t) + frame.minutes <= exitMin) endI = j;
  if (endI < e) return null;
  const entry = trade.price > 0 ? trade.price : M.toTick(bars[e].o * (1 + s * slip), tick, s);
  const qty = trade.qty > 0 ? trade.qty : Math.max(1, Math.floor((o.notional || 100000) / entry));
  const cost1 = costOf(entry, entry, qty, s > 0) / qty;
  const sp = ((o.spreadPct === undefined ? 0.03 : o.spreadPct) / 100) * entry;
  const extra = (/** @type {number} */ j) => ({ tick, costPerShare: cost1, bid: bars[j].c - sp / 2, ask: bars[j].c + sp / 2, minutesLeft: exitMin - (M.istMinute(bars[j].t) + frame.minutes) });

  let st;
  if (model.kind === "fixed") {
    const stop = M.toTick(entry * (1 - (s * model.pct) / 100), tick, -s);
    st = { stop, initialStop: stop, peak: entry, R: Math.abs(entry - stop), unit: frame.atr[trade.i] || null, stage: "fixed" };
  } else {
    st = T.start({ side, entry, qty, entryAt: bars[e].t }, C.at(frame, trade.i, side, { ...extra(trade.i), last: entry }), model.params);
  }
  const first = st.stop;
  const R = st.R;
  let left = qty;
  let booked = 0; // rupees from a partial booking
  let exit = null;
  let how = "";
  let gap = false;
  let j = e;
  let peak = entry;
  for (; j <= endI; j++) {
    const b = bars[j];
    const through = s > 0 ? b.l <= st.stop : b.h >= st.stop;
    if (through) {
      gap = s > 0 ? b.o < st.stop : b.o > st.stop;
      const raw = gap ? b.o : st.stop;
      exit = M.toTick(raw * (1 - s * slip), tick, -s);
      how = "stop";
      break;
    }
    peak = s > 0 ? Math.max(peak, b.h) : Math.min(peak, b.l);
    if (j === endI) {
      exit = M.toTick(b.c * (1 - s * slip), tick, -s);
      how = "time";
      break;
    }
    if (model.kind === "fixed") {
      const next = M.toTick(peak * (1 - (s * model.pct) / 100), tick, -s);
      st.stop = s > 0 ? Math.max(st.stop, next) : Math.min(st.stop, next);
      st.peak = peak;
    } else {
      st = T.step(st, C.at(frame, j, side, extra(j)), model.params);
      if (st.book && st.book.qty < left) {
        const px = M.toTick(b.c * (1 - s * slip), tick, -s);
        booked += (px - entry) * s * st.book.qty;
        left -= st.book.qty;
      }
    }
  }
  if (exit === null) return null;
  const gross = (exit - entry) * s * left + booked;
  const charges = costOf(entry, exit, qty, s > 0);
  // what the session offered after the entry, whatever the model did: the same yardstick for every model
  let best = entry;
  for (let k = e; k <= endI; k++) best = s > 0 ? Math.max(best, bars[k].h) : Math.min(best, bars[k].l);
  let after = exit;
  for (let k = j + 1; k <= endI; k++) after = s > 0 ? Math.max(after, bars[k].h) : Math.min(after, bars[k].l);
  const unit = st.unit || frame.atr[j] || 0;
  return {
    key: `${d.day}:${trade.i}:${side}`,
    day: d.day,
    side,
    model: model.name,
    entryI: e,
    exitI: j,
    entry,
    exit,
    qty,
    how,
    gap,
    stage: st.stage,
    firstStop: first,
    R,
    gross: M.round2(gross),
    charges: M.round2(charges),
    net: M.round2(gross - charges),
    peak,
    mfe: M.round2((peak - entry) * s * qty),
    capturable: M.round2((best - entry) * s * qty),
    gaveBack: M.round2(Math.max(0, (peak - exit) * s) * left),
    // stopped out, and then the move went on beyond where it had been: the stop was inside the noise
    noise: how === "stop" && (after - peak) * s >= 0.5 * unit && unit > 0,
    bars: j - e + 1,
  };
}

/** The figures a set of results is judged by. Win rate is shown and never optimised. */
function summarize(/** @type {Trade[]} */ trades) {
  const t = (trades || []).filter(Boolean);
  const n = t.length;
  if (!n) return { n: 0, net: 0, gross: 0, charges: 0, avg: 0, winRate: null, profitFactor: null, capture: null, gaveBack: null, maxDrawdown: 0, stopOuts: 0, noiseStops: 0, noiseRate: null, se: null };
  const net = M.sum(t.map((x) => x.net));
  const won = M.sum(t.filter((x) => x.net > 0).map((x) => x.net));
  const lost = -M.sum(t.filter((x) => x.net < 0).map((x) => x.net));
  const cap = M.sum(t.map((x) => Math.max(0, x.capturable)));
  let run = 0;
  let top = 0;
  let dd = 0;
  for (const x of t) {
    run += x.net;
    top = Math.max(top, run);
    dd = Math.max(dd, top - run);
  }
  const avg = net / n;
  const sd = n > 1 ? Math.sqrt(M.sum(t.map((x) => (x.net - avg) ** 2)) / (n - 1)) : 0;
  const stops = t.filter((x) => x.how === "stop").length;
  const noisy = t.filter((x) => x.noise).length;
  return {
    n,
    net: M.round2(net),
    gross: M.round2(M.sum(t.map((x) => x.gross))),
    charges: M.round2(M.sum(t.map((x) => x.charges))),
    avg: M.round2(avg),
    winRate: Math.round((t.filter((x) => x.net > 0).length / n) * 1000) / 10,
    profitFactor: lost > 0 ? Math.round((won / lost) * 100) / 100 : won > 0 ? 99 : null,
    capture: cap > 0 ? Math.round((M.sum(t.map((x) => x.gross)) / cap) * 1000) / 1000 : null,
    gaveBack: M.round2(M.sum(t.map((x) => x.gaveBack)) / n),
    maxDrawdown: M.round2(dd),
    stopOuts: stops,
    noiseStops: noisy,
    noiseRate: Math.round((noisy / n) * 1000) / 10,
    se: n > 1 ? M.round2(sd / Math.sqrt(n)) : null,
  };
}

/**
 * A neutral test bed of entries: the close breaks the high (or low) of the last `lookback` bars. It is NOT a strategy being
 * recommended — it is the kind of entry a trailing stop is used on, applied identically to every exit model so that only
 * the exits differ.
 */
function breakouts(/** @type {Frame} */ frame, /** @type {{ lookback?: number, gap?: number, maxPerDay?: number, lastEntryMin?: number }} */ { lookback = 12, gap = 6, maxPerDay = 4, lastEntryMin = 14 * 60 + 30 } = {}) {
  const b = frame.bars;
  /** @type {{ i: number, side: string }[]} */ const out = [];
  for (const d of frame.days) {
    /** @type {Record<string, number>} */ const lastOf = { long: -99, short: -99 };
    let n = 0;
    for (let i = d.lo + lookback; i < d.hi - 2 && n < maxPerDay; i++) {
      if (M.istMinute(b[i].t) > lastEntryMin) break;
      let hi = -Infinity;
      let lo = Infinity;
      for (let k = i - lookback; k < i; k++) {
        hi = Math.max(hi, b[k].h);
        lo = Math.min(lo, b[k].l);
      }
      const side = b[i].c > hi ? "long" : b[i].c < lo ? "short" : null;
      if (!side || i - lastOf[side] < gap) continue;
      lastOf[side] = i;
      n += 1;
      out.push({ i, side });
    }
  }
  return out;
}

/** The owner's own trades as entries: each at its own price, inside the bar its time falls in. */
function fromTrips(/** @type {Frame} */ frame, /** @type {Trip[]} */ trips) {
  const b = frame.bars;
  /** @type {OutRow[]} */ const out = [];
  for (const t of trips || []) {
    const at = Number(t.entryAt);
    if (!(at > 0) || !(t.price > 0)) continue;
    let i = -1;
    for (let k = 0; k < b.length; k++) {
      if (b[k].t + frame.minutes * 60000 <= at) i = k;
      else if (b[k].t > at) break;
    }
    if (i < 0 || M.istDay(b[i].t) !== M.istDay(at)) continue; // the entry came before this day's first finished bar
    out.push({ i, side: t.side === "short" ? "short" : "long", price: t.price, qty: t.qty > 0 ? t.qty : undefined });
  }
  return out;
}

module.exports = { fixed, adaptive, costOf, simulate, summarize, breakouts, fromTrips };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./profile").TableOut} TableOut */
/** @typedef {import("./trail").CleanParamsOut} CleanParamsOut */
/** @typedef {NonNullable<ReturnType<typeof summarize>>} SummarizeOut */
/** @typedef {NonNullable<ReturnType<typeof adaptive>> & { pct: number }} AdaptiveOut */
/** @typedef {NonNullable<ReturnType<typeof fixed>> & { params?: CleanParamsOut }} FixedOut */
/** @typedef {{ pct: number, mult: number, buffer: number, snap: number, beAt: number, tightenFrom: number, tightenFull: number, tightenTo: number, fade: number, lastMin: number, lastMult: number, minTicks: number, spreadMult: number, slipTicks: number, minK: number, bookAt: number, bookFraction: number }} Params */
/** @typedef {{ bars: Bar[], n: number, minutes: number, daily: boolean, profile: Profile | null, atr: number[], atrH: (number | null)[], vwap: number[], adx: (number | null)[], rsi: (number | null)[], hist: number[], st: ({ line: number, up: boolean } | null)[], day: number[], days: Day[], _fade: Map<string, { on: boolean, why: string[] }>, _lev: Map<string, { price: number, name: string, major: boolean }[]> }} Frame */
/** @typedef {{ t: number, o: number, h: number, l: number, c: number, v: number, n: number }} Bar */
/** @typedef {{ v?: string, symbol?: string, tf?: number, asOf: number | null, bars?: number, sessions: number | null, noise?: Noise, ripple?: TableOut, tod?: TodRow[], weekday?: number[], trPct?: number, trPct20?: number, dayRange?: { p50: number, p80: number }, legs?: number, quality: string, pullbacks?: null }} Profile */
/** @typedef {{ up: TableOut, down: TableOut, all: TableOut }} Noise */
/** @typedef {{ b: number, n: number, tr50: number, tr80: number }} TodRow */
/** @typedef {{ lo: number, hi: number, day: string, orHi: number, orLo: number, orEnd: number, h: number, l: number, c: number, prior: { h: number, l: number, c: number } | null, swings: Swing[] }} Day */
/** @typedef {{ i: number, seen: number, price: number, kind: string }} Swing */
/** @typedef {{ key: string, day: string, side?: string, model?: string, entryI?: number, exitI?: number, entry?: number, exit?: number, qty: number, how: string, gap?: boolean, stage?: string, firstStop?: number, R?: number, gross: number, charges: number, net: number, peak?: number, mfe?: number, capturable: number, gaveBack: number, noise: boolean, bars?: number }} Trade */
/** @typedef {{ side?: string, entryAt: number, price: number, qty: number }} Trip */
/** @typedef {NonNullable<ReturnType<typeof simulate>>} SimulateOut */
/** @typedef {{ i: number, side: string, price: number, qty: number }} OutRow */
