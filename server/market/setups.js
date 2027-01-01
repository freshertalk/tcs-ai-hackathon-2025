"use strict";
// The classic intraday set-ups (market/knowledge.js describes them) turned into code — one detector, used
// both live (the scanner, on each closed 5-minute bar) and in the evening's backtest (server/setuplab.js),
// so what is measured is exactly what is shown.
//
//   orb             a close beyond the opening range (9:15–9:30) after 9:30, on volume, on VWAP's side
//   vwap-pullback   a dip to VWAP bought (or a rally to it sold) inside a trend
//   vwap-reclaim    VWAP taken back (or lost) after half an hour on the other side, on volume
//   pd-break        a close beyond yesterday's high (low), on volume, on VWAP's side
//   gap-go          a gap that holds through the opening range and breaks it before 10:30
//   gap-fade        a gap of 1%+ that fails — back through the open and VWAP before 11:00 — toward yesterday's close
//   squeeze-break   a close outside the Bollinger bands after they were at their narrowest, on volume
//   trend-pullback  the first shallow pullback after a 2-ATR move, turning back the trend's way
//   vwap-fade       counter-trend: 2.5 ATR from VWAP, RSI stretched, a reversal bar — back toward VWAP
//
// Added from published research (they are measured here like the rest, never assumed to work on NSE):
//   orb5            the FIRST 5-minute bar of a stock "in play" (unusual opening volume) broken in that candle's own
//                   direction before 10:30 — Zarattini, Barbon & Aziz, "A Profitable Day Trading Strategy for the U.S.
//                   Equity Market" (2024): the 5-minute range did best, and only in stocks with high relative volume
//   noise-break     at a half-hour mark, the price beyond its open (or yesterday's close) by more than this stock's own
//                   usual distance from the open at that time of day, on VWAP's side — Zarattini, Aziz & Barbon, "Beat
//                   the Market: An Effective Intraday Momentum Strategy" (2024): moves out of the "noise area" tend to go on
//   cpr-break       India's central pivot range: when yesterday's high, low and close nearly agree the range is narrow
//                   (a balanced day, often followed by a trending one); the first close beyond both it and the opening
//                   range, on volume. A trader's rule with no published test: the lab's numbers are its only evidence.
//   shock-fade      a 5-minute bar three times the size this stock's bars usually are AT THAT TIME OF DAY, faded for the
//                   next half hour — Tripathi & Aggarwal, "Prior Return Effect in Indian Stock Market: An Intra-day
//                   Analysis" (2015), on NSE stocks: extreme moves reverse within minutes, and falls recover faster than
//                   rises fade. Long and short are counted apart by the lab, so that asymmetry is measured, not assumed
//   slot-repeat     the same half-hour that went one way on at least four of the last five sessions, followed for that
//                   half-hour — Murphy & Thirumalai, "Short-Term Return Predictability and Repetitive Institutional Net
//                   Order Activity" (Journal of Financial Research, 2017): a stock's return in a half-hour slot tends to
//                   repeat on later days. The paper ranks stocks against each other; this reads one stock at a time
// The two momentum ones let a winner run (target 3R, else the 3:15 PM exit), as their papers did. The last two are
// short-lived by their evidence, so they carry a TIME LIMIT (`hold`, in bars): out at that bar's close when neither
// the stop nor the target came first — in the backtest and in the live record alike (market/tradecore.js settle).
//
// Each signal comes at a bar's close with a side, the entry (that close), a stop behind the structure, a target and its quality.
// The stop and the target are the one rule every engine asks (market/planner.js): the stop never inside a third of the day's
// usual range, the target where a strong run from there ends (or the fade's natural one). A set-up that fires when
// what is left of the day no longer pays for the risk is not a set-up. The backtest enters at the NEXT bar's open, exits at the stop (first, if both fall in one bar),
// the target or 3:15 PM, one trade per set-up, side and stock a day, and counts the round trip's charges
// on ₹1 lakh — the exact Zerodha-style calculation is handed in by server/setuplab.js (this folder may
// not load the trading module); a rough 0.1% of turnover stands in when none is. Pure arithmetic: no AI,
// no network, no timer, no order.

const I = require("./indicators");
const PLAN = require("./planner"); // 30 Dec 2026: one rule for every stop and target (docs 52)
const COSTS = require("./costs");

const FROM = 570; // 9:30
const TO = 885; // 14:45: no new entry after this
const { exitMinFor } = require("./session");
/** @type {Map<string, number>} */ const exitMemo = new Map();
const exitOf = (/** @type {string} */ date) => {
  if (!exitMemo.has(date)) exitMemo.set(date, exitMinFor(date));
  return /** @type {number} */ (exitMemo.get(date));
};
const { num, z2: r2, z3: r3, clamp, upTo2 } = require("../figures");
const { istDate, istMin } = require("./istclock");
const rs = (/** @type {number} */ x) => `₹${num(x) ? upTo2(x) : "—"}`;

/** @type {Record<string, string>} */ const NAMES = {
  orb: "Opening-range breakout",
  "vwap-pullback": "VWAP pullback",
  "vwap-reclaim": "VWAP reclaim",
  "pd-break": "Yesterday's high/low break",
  "gap-go": "Gap and go",
  "gap-fade": "Gap fade",
  "squeeze-break": "Squeeze breakout",
  "trend-pullback": "First pullback",
  "vwap-fade": "Stretched fade to VWAP",
  orb5: "5-minute opening range (stock in play)",
  "noise-break": "Out of the noise (intraday momentum)",
  "cpr-break": "Narrow-CPR breakout",
  "shock-fade": "Extreme-bar fade",
  "slot-repeat": "Same half-hour, again",
};
const SLOT = 30; // minutes in a slot of the day (9:15, 9:45, … 3:15)
const HOLD = 6; // bars a short-lived set-up is given: one slot
const slotOf = (/** @type {number} */ m) => 555 + Math.floor((m - 555) / SLOT) * SLOT;
const EARLY = 560; // 9:20: only the 5-minute opening range is read before 9:30

/**
 * What one minute of the day did in each session so far, kept as plain columns (1 Jan 2027). Each bar used to add three small lists to
 * three maps: for the hundred stocks the scanner reads at a 5-minute close that was 600,000 of them, thrown away again at once.
 * `at` / `from`: the session of each bar here, and of each bar whose session had an open.
 * @typedef {{ at: number[], ret: number[], vol: number[], from: number[], dist: number[] }} Minute
 */

/** How many of these values lie before session `s` (they stand in the order of the sessions). */
function countBefore(/** @type {number[]} */ at, /** @type {number} */ s) {
  let n = at.length;
  while (n > 0 && at[n - 1] >= s) n -= 1;
  return n;
}

/**
 * Everything the detectors read, for every bar, using only that bar and the ones before it.
 * @param bars 5-minute bars { t: ms, o, h, l, c, v }, oldest first, several sessions
 */
function prep(/** @type {Bar[]} */ bars) {
  const b = (bars || []).filter((x) => x && num(x.t) && num(x.c) && x.c > 0).sort((a, z) => a.t - z.t);
  const n = b.length;
  const closes = b.map((x) => x.c);
  const day = b.map((x) => istDate(x.t));
  const min = b.map((x) => istMin(x.t));
  const P = {
    b,
    n,
    day,
    min,
    ema9: I.ema(closes, 9),
    ema21: I.ema(closes, 21),
    rsi: I.rsi(closes, 14),
    atr: I.atr(b, 14),
    bb: I.bollinger(closes, 20, 2),
    sess: new Array(n).fill(0),
    vwap: new Array(n).fill(null),
    dOpen: new Array(n).fill(null),
    dHi: new Array(n).fill(null),
    dLo: new Array(n).fill(null),
    orh: new Array(n).fill(null),
    orl: new Array(n).fill(null),
    pdh: new Array(n).fill(null),
    pdl: new Array(n).fill(null),
    pdc: new Array(n).fill(null),
    gap: new Array(n).fill(null),
    dAtr: new Array(n).fill(null),
    relVol: new Array(n).fill(null),
    above: new Array(n).fill(0), // closes above VWAP among the 8 bars before this one
    below: new Array(n).fill(0),
    s0: new Array(n).fill(0), // the index of the session's first bar
    noise: new Array(n).fill(null), // the stock's usual distance from its open at this time of day (a fraction)
    shock: new Array(n).fill(null), // this bar's move in units of this stock's usual bar at this time of day
    slotMean: new Array(n).fill(null), // at the last bar before a slot: that slot's mean return over the last five sessions
    slotAgree: new Array(n).fill(0), // …and how many of the five went the mean's way
  };
  /** @type {Map<number, Minute>} */ const minutes = new Map(); // minute of the day → what it did in each session
  /** @type {Map<number, number[][]>} */ const slotRet = new Map(); // slot's first minute → [[session index, the slot's return], …]
  let slotOpen = null; // { s, start, open } of the slot being filled
  let first = 0;
  /** @type {Session[]} */ const sessions = []; // { date, open, high, low, close }
  let s = -1;
  let dAtr = null;
  let pv = 0;
  let vol = 0;
  let cnt = 0;
  let orH = -Infinity;
  let orL = Infinity;
  for (let i = 0; i < n; i += 1) {
    const x = b[i];
    if (i === 0 || day[i] !== day[i - 1]) {
      s += 1;
      dAtr = null;
      first = i;
      sessions.push({ date: day[i], open: x.o, high: x.h, low: x.l, close: x.c });
      pv = 0;
      vol = 0;
      cnt = 0;
      orH = -Infinity;
      orL = Infinity;
    }
    const cur = sessions[s];
    cur.high = Math.max(cur.high, x.h);
    cur.low = Math.min(cur.low, x.l);
    cur.close = x.c;
    P.sess[i] = s;
    P.s0[i] = first;
    // how far the close usually stands from the open at this minute, over up to 14 sessions BEFORE this one
    let here = minutes.get(min[i]);
    if (!here) minutes.set(min[i], (here = { at: [], ret: [], vol: [], from: [], dist: [] }));
    const nTo = countBefore(here.from, s);
    if (nTo >= 4) {
      const from = Math.max(0, nTo - 14);
      let sum = 0;
      for (let k = from; k < nTo; k += 1) sum += here.dist[k];
      P.noise[i] = sum / (nTo - from);
    }
    if (cur.open > 0) {
      here.from.push(s);
      here.dist.push(Math.abs(x.c / cur.open - 1));
    }
    // this bar's own move against the usual bar at this minute (root mean square of up to 20 earlier sessions, 8 at least)
    const ret = x.o > 0 ? x.c / x.o - 1 : 0;
    const to = countBefore(here.at, s);
    if (to >= 8) {
      const from = Math.max(0, to - 20);
      let sum = 0;
      for (let k = from; k < to; k += 1) sum += here.ret[k] * here.ret[k];
      const rms = Math.sqrt(sum / (to - from));
      if (rms > 0) P.shock[i] = ret / rms;
    }
    // each half-hour slot's return, kept by session; at the bar that ENDS where a slot begins, what that slot did before
    const st = slotOf(min[i]);
    if (!slotOpen || slotOpen.s !== s || slotOpen.start !== st) slotOpen = { s, start: st, open: x.o };
    if (min[i] === st + SLOT - 5 && slotOpen.open > 0) {
      const sl = slotRet.get(st) || [];
      sl.push([s, x.c / slotOpen.open - 1]);
      slotRet.set(st, sl);
    }
    if (min[i] === st + SLOT - 5) {
      const before = (slotRet.get(st + SLOT) || []).filter(([k]) => k < s).slice(-5);
      if (before.length === 5) {
        const mean = before.reduce((a, [, z]) => a + z, 0) / 5;
        P.slotMean[i] = mean;
        P.slotAgree[i] = before.filter(([, z]) => (mean > 0 ? z > 0 : z < 0)).length;
      }
    }
    const tp = (x.h + x.l + x.c) / 3;
    const v = num(x.v) && x.v > 0 ? x.v : 0;
    pv += tp * (v || 1);
    vol += v || 1;
    cnt += 1;
    P.vwap[i] = pv / vol;
    P.dOpen[i] = cur.open;
    P.dHi[i] = cur.high;
    P.dLo[i] = cur.low;
    if (min[i] >= 555 && min[i] < FROM) {
      orH = Math.max(orH, x.h);
      orL = Math.min(orL, x.l);
    } else if (orH > -Infinity) {
      P.orh[i] = orH;
      P.orl[i] = orL;
    }
    if (s >= 1) {
      const p = sessions[s - 1];
      P.pdh[i] = p.high;
      P.pdl[i] = p.low;
      P.pdc[i] = p.close;
      P.gap[i] = ((cur.open - p.close) / p.close) * 100;
      if (dAtr === null) {
        const back = sessions.slice(Math.max(0, s - 10), s);
        dAtr = back.reduce((a, z) => a + (z.high - z.low), 0) / back.length; // the same for the whole session
      }
      P.dAtr[i] = dAtr;
    }
    // this bar's volume against the same five minutes of the previous sessions (up to ten)
    if (to >= 3 && v > 0) {
      const from = Math.max(0, to - 10);
      let sum = 0;
      for (let k = from; k < to; k += 1) sum += here.vol[k];
      const avg = sum / (to - from);
      if (avg > 0) P.relVol[i] = v / avg;
    }
    here.at.push(s);
    here.ret.push(ret);
    here.vol.push(v);
    // how the last eight closes sat against VWAP (this session only)
    let up = 0;
    let dn = 0;
    for (let k = Math.max(first, i - 8); k < i; k += 1) {
      if (b[k].c > P.vwap[k]) up += 1;
      else if (b[k].c < P.vwap[k]) dn += 1;
    }
    P.above[i] = up;
    P.below[i] = dn;
    void cnt;
  }
  /** @type {typeof P & { sessions?: Session[] }} */ (P).sessions = sessions;
  return P;
}

/**
 * The set-ups that fire at the close of bar i (using bars 0…i only).
 * Returns [{ id, name, side, entry, stop, target, risk, rr, quality, why }]
 */
function detect(/** @type {PrepOut} */ P, /** @type {number} */ i) {
  /** @type {OutRow[]} */ const out = [];
  if (i < 1 || i >= P.n) return out;
  const x = P.b[i];
  const prev = P.b[i - 1];
  const m = P.min[i];
  const early = m >= EARLY && m < FROM; // 9:20–9:30: only the 5-minute opening range fires this early
  if ((m < FROM && !early) || m > TO || P.day[i - 1] !== P.day[i]) return out;
  const a = P.atr[i];
  if (!num(a) || a <= 0) return out;
  const vw = P.vwap[i];
  const e9 = P.ema9[i];
  const e21 = P.ema21[i];
  const rv = P.relVol[i];
  const vol = (/** @type {number} */ k) => num(rv) && rv >= k;
  const trendUp = num(e9) && num(e21) && e9 > e21;
  const trendDn = num(e9) && num(e21) && e9 < e21;
  const add = (/** @type {string} */ id, /** @type {string} */ side, /** @type {number} */ stop0, /** @type {string} */ why, /** @type {number | null} */ target0 = null, /** @type {number} */ rrWanted = 1.5, /** @type {number | null} */ hold = null) => {
    const long = side === "long";
    const entry = x.c;
    // a set-up held for minutes is given what a strong run makes in those minutes; the momentum ones aim at the further target
    const p = PLAN.planOf({ side, entry, stop: stop0, atr: num(P.dAtr[i]) ? P.dAtr[i] : 7 * a, min: m, left: hold ? hold * 5 : null, natural: target0 });
    if (!p || !p.ok || !p.targets.length) return;
    const { stop, risk } = p;
    const target = rrWanted > 2 && p.targets.length > 1 ? p.targets[1] : p.targets[0];
    const morning = (m >= EARLY && m < 690) || (m >= 810 && m < 870);
    const withTrend = long ? trendUp : trendDn;
    const vwapSide = long ? entry >= vw : entry <= vw;
    const quality = clamp(0.35 + (num(rv) ? 0.15 * clamp(rv - 1, 0, 2) : 0) + (withTrend ? 0.15 : 0) + (morning ? 0.15 : 0) + (vwapSide ? 0.1 : 0), 0, 1);
    out.push({ id, name: NAMES[id], side, entry: r2(entry), stop: r2(stop), target: r2(target), risk: r2(risk), rr: r2(Math.abs(target - entry) / risk), quality: r2(quality), why, ...(hold ? { hold } : {}) });
  };

  // 12. an extreme bar, faded: three times this stock's usual bar at this minute and at least 0.8 of a 5-minute ATR in
  //     size (a quiet stock's "three times nothing" is not a shock). Back toward the bar's open; out within half an hour.
  const z = P.shock[i];
  if (!early && num(z) && Math.abs(z) >= 3 && Math.abs(x.c - x.o) >= 0.8 * a) {
    const times = `${r2(Math.abs(z))}× its usual bar at this time of day`;
    if (z < 0) add("shock-fade", "long", x.l - 0.1 * a, `a fall of ${times}: such falls have tended to recover within minutes`, x.o, 1.5, HOLD);
    else add("shock-fade", "short", x.h + 0.1 * a, `a rise of ${times}: such rises have tended to fade within minutes`, x.o, 1.5, HOLD);
  }
  // 13. the half-hour that keeps going the same way: at least four of the last five sessions and 0.12% on average (more
  //     than the round trip's costs). Entered as the slot begins, held for the slot.
  const sm = P.slotMean[i];
  if (!early && num(sm) && Math.abs(sm) >= 0.0012 && P.slotAgree[i] >= 4 && m + 5 <= TO) {
    const pct = `${r2(Math.abs(sm) * 100)}%`;
    if (sm > 0) add("slot-repeat", "long", x.c - 0.8 * a, `the next half-hour rose on ${P.slotAgree[i]} of the last 5 sessions (${pct} on average)`, null, 1.5, HOLD);
    else add("slot-repeat", "short", x.c + 0.8 * a, `the next half-hour fell on ${P.slotAgree[i]} of the last 5 sessions (${pct} on average)`, null, 1.5, HOLD);
  }

  // 10. the 5-minute opening range of a stock in play: the first bar on at least 1.5× its usual volume, broken in that
  //     candle's own direction before 10:30. Stop a tenth of the stock's daily range away (the paper's rule), run to 3R.
  const f0 = P.b[P.s0[i]];
  const frv = P.relVol[P.s0[i]];
  if (m <= 630 && i > P.s0[i] && num(frv) && frv >= 1.5 && f0.h > f0.l) {
    const gapStop = num(P.dAtr[i]) ? 0.1 * P.dAtr[i] : 0.4 * a;
    if (f0.c > f0.o && x.c > f0.h && prev.c <= f0.h) add("orb5", "long", x.c - gapStop, `in play (${r2(frv)}× its usual opening volume): closed above the first 5-minute bar's high ${rs(f0.h)}`, null, 3);
    if (f0.c < f0.o && x.c < f0.l && prev.c >= f0.l) add("orb5", "short", x.c + gapStop, `in play (${r2(frv)}× its usual opening volume): closed below the first 5-minute bar's low ${rs(f0.l)}`, null, 3);
  }
  if (early) return out;
  // 11. out of the noise: at a half-hour mark, beyond the open (or yesterday's close, whichever is further) by more than the
  //     stock's usual distance from its open at this time of day, on VWAP's side. Stop at VWAP or the boundary, run to 3R.
  const nz = P.noise[i];
  if (num(nz) && nz > 0 && (m + 5) % 30 === 0 && num(P.pdc[i])) {
    const up = Math.max(P.dOpen[i], P.pdc[i]) * (1 + nz);
    const dn = Math.min(P.dOpen[i], P.pdc[i]) * (1 - nz);
    if (x.c > up && x.c > vw) add("noise-break", "long", Math.max(up, vw) - 0.1 * a, `above its usual range for this time of day (${rs(up)}) and above VWAP`, null, 3);
    if (x.c < dn && x.c < vw) add("noise-break", "short", Math.min(dn, vw) + 0.1 * a, `below its usual range for this time of day (${rs(dn)}) and below VWAP`, null, 3);
  }
  // 1. the opening range broken, on volume, on VWAP's side (not when the range is already wider than a day's usual)
  const orh = P.orh[i];
  const orl = P.orl[i];
  if (num(orh) && num(orl) && (!num(P.dAtr[i]) || orh - orl <= 1.2 * P.dAtr[i])) {
    const mid = (orh + orl) / 2;
    if (x.c > orh && prev.c <= orh && x.c > vw && vol(1.2)) add("orb", "long", Math.max(mid, x.l - 0.1 * a), `closed above the opening-range high ${rs(orh)} on ${r2(rv)}× volume`);
    if (x.c < orl && prev.c >= orl && x.c < vw && vol(1.2)) add("orb", "short", Math.min(mid, x.h + 0.1 * a), `closed below the opening-range low ${rs(orl)} on ${r2(rv)}× volume`);
  }
  // 12. a narrow central pivot range (yesterday's high, low and close nearly agree): the first close beyond both the range
  //     and the opening range before noon, on volume, on VWAP's side
  if (num(P.pdh[i]) && num(P.pdl[i]) && num(P.pdc[i]) && num(orh) && num(orl) && m <= 720 && P.pdh[i] > P.pdl[i]) {
    const pp = (P.pdh[i] + P.pdl[i] + P.pdc[i]) / 3;
    const bc = (P.pdh[i] + P.pdl[i]) / 2;
    const tc = 2 * pp - bc;
    const top = Math.max(tc, bc);
    const bot = Math.min(tc, bc);
    const narrow = top - bot <= 0.1 * (P.pdh[i] - P.pdl[i]);
    const hiLine = Math.max(top, orh);
    const loLine = Math.min(bot, orl);
    if (narrow && x.c > hiLine && prev.c <= hiLine && x.c > vw && vol(1.2)) add("cpr-break", "long", Math.max(top, x.l) - 0.1 * a, `a narrow pivot range (${rs(bot)}–${rs(top)}) and the opening range both cleared, on ${r2(rv)}× volume`);
    if (narrow && x.c < loLine && prev.c >= loLine && x.c < vw && vol(1.2)) add("cpr-break", "short", Math.min(bot, x.h) + 0.1 * a, `a narrow pivot range (${rs(bot)}–${rs(top)}) and the opening range both lost, on ${r2(rv)}× volume`);
  }
  // 2. a dip to VWAP bought inside an uptrend (or a rally to it sold inside a downtrend)
  if (trendUp && P.above[i] >= 6 && x.l <= vw + 0.25 * a && x.c > vw && x.c > x.o) add("vwap-pullback", "long", Math.min(x.l, vw) - 0.1 * a, `bought at VWAP ${rs(vw)} inside an uptrend`);
  if (trendDn && P.below[i] >= 6 && x.h >= vw - 0.25 * a && x.c < vw && x.c < x.o) add("vwap-pullback", "short", Math.max(x.h, vw) + 0.1 * a, `sold at VWAP ${rs(vw)} inside a downtrend`);
  // 3. VWAP taken back after half an hour under it (or lost after half an hour over it), on volume
  if (P.below[i] >= 6 && P.above[i] === 0 && x.c > vw && x.c > x.o && vol(1.2)) add("vwap-reclaim", "long", x.l - 0.1 * a, `took back VWAP ${rs(vw)} after half an hour below it, on ${r2(rv)}× volume`);
  if (P.above[i] >= 6 && P.below[i] === 0 && x.c < vw && x.c < x.o && vol(1.2)) add("vwap-reclaim", "short", x.h + 0.1 * a, `lost VWAP ${rs(vw)} after half an hour above it, on ${r2(rv)}× volume`);
  // 4. yesterday's high (low) broken on a close, on volume, on VWAP's side
  if (num(P.pdh[i]) && x.c > P.pdh[i] && prev.c <= P.pdh[i] && x.c > vw && vol(1.2)) add("pd-break", "long", Math.max(P.pdh[i] - 0.5 * a, x.l - 0.1 * a), `closed above yesterday's high ${rs(P.pdh[i])}`);
  if (num(P.pdl[i]) && x.c < P.pdl[i] && prev.c >= P.pdl[i] && x.c < vw && vol(1.2)) add("pd-break", "short", Math.min(P.pdl[i] + 0.5 * a, x.h + 0.1 * a), `closed below yesterday's low ${rs(P.pdl[i])}`);
  // 5. a gap that held through the opening range, breaking it before 10:30
  const g = P.gap[i];
  const dAtrPct = num(P.dAtr[i]) && P.pdc[i] ? (P.dAtr[i] / P.pdc[i]) * 100 : null;
  if (num(g) && num(orh) && m <= 630) {
    const big = Math.max(0.75, num(dAtrPct) ? 0.5 * dAtrPct : 0);
    if (g >= big && P.dLo[i - 1] >= P.dOpen[i] - 0.5 * a && x.c > orh && prev.c <= orh) add("gap-go", "long", Math.max(orl, x.l - 0.1 * a), `a ${r2(g)}% gap up held and broke the opening range ${rs(orh)}`);
    if (g <= -big && P.dHi[i - 1] <= P.dOpen[i] + 0.5 * a && x.c < orl && prev.c >= orl) add("gap-go", "short", Math.min(orh, x.h + 0.1 * a), `a ${r2(Math.abs(g))}% gap down held and broke the opening range ${rs(orl)}`);
  }
  // 6. a gap of 1%+ that fails: back through the open and VWAP before 11:00, toward yesterday's close
  if (num(g) && m <= 660 && num(P.pdc[i])) {
    const big = Math.max(1, num(dAtrPct) ? 0.6 * dAtrPct : 0);
    const open = P.dOpen[i];
    if (g >= big && x.c < open && x.c < vw && (prev.c >= vw || prev.c >= open)) add("gap-fade", "short", P.dHi[i] + 0.1 * a, `a ${r2(g)}% gap up failed: back under the open ${rs(open)} and VWAP`, P.pdc[i]);
    if (g <= -big && x.c > open && x.c > vw && (prev.c <= vw || prev.c <= open)) add("gap-fade", "long", P.dLo[i] - 0.1 * a, `a ${r2(Math.abs(g))}% gap down recovered: back over the open ${rs(open)} and VWAP`, P.pdc[i]);
  }
  // 7. out of a squeeze: the bands at their narrowest of the last 40 bars, then a close outside them on volume
  const w = P.bb.width;
  if (i >= 42 && num(w[i - 1])) {
    let lo = Infinity;
    for (let k = i - 41; k <= i - 2; k += 1) if (num(w[k]) && w[k] < lo) lo = w[k];
    const squeezed = w[i - 1] <= lo * 1.1;
    const pb = P.bb.pctB[i];
    if (squeezed && num(pb) && pb > 1 && vol(1.3)) add("squeeze-break", "long", Math.max(P.bb.mid[i], x.l - 0.1 * a), `broke out of a Bollinger squeeze on ${r2(rv)}× volume`);
    if (squeezed && num(pb) && pb < 0 && vol(1.3)) add("squeeze-break", "short", Math.min(P.bb.mid[i], x.h + 0.1 * a), `broke down out of a Bollinger squeeze on ${r2(rv)}× volume`);
  }
  // 8. the first shallow pullback after a 2-ATR move, turning back the trend's way
  if (i >= 14 && num(e21)) {
    for (const long of [true, false]) {
      for (let k = 2; k <= 5; k += 1) {
        const p0 = i - k; // the pullback runs p0 … i-1
        if (P.day[p0 - 1] !== P.day[i]) break;
        let ext = long ? -Infinity : Infinity;
        let at = -1;
        for (let z = Math.max(0, p0 - 10); z < p0; z += 1) {
          if (P.day[z] !== P.day[i]) continue;
          if (long ? P.b[z].h > ext : P.b[z].l < ext) {
            ext = long ? P.b[z].h : P.b[z].l;
            at = z;
          }
        }
        if (at < 0) continue;
        let start = long ? Infinity : -Infinity;
        for (let z = Math.max(0, at - 10); z <= at; z += 1) if (P.day[z] === P.day[i]) start = long ? Math.min(start, P.b[z].l) : Math.max(start, P.b[z].h);
        const move = Math.abs(ext - start);
        if (!(move >= 2 * a) || at !== p0 - 1) continue;
        const pb = P.b.slice(p0, i);
        const deep = long ? Math.min(...pb.map((z) => z.l)) : Math.max(...pb.map((z) => z.h));
        const shallow = long ? deep >= ext - 0.5 * move && deep >= e21 : deep <= ext + 0.5 * move && deep <= e21;
        const turn = long ? x.c > prev.h && x.c > e9 : x.c < prev.l && x.c < e9;
        if (shallow && turn) {
          add("trend-pullback", long ? "long" : "short", long ? deep - 0.1 * a : deep + 0.1 * a, `the first pullback (${k} bars) after a ${r2(move / a)}-ATR move, turning back ${long ? "up" : "down"}`);
          break;
        }
      }
    }
  }
  // 9. counter-trend: 2.5 ATR from VWAP, RSI stretched, a reversal bar — back toward VWAP
  const rsi = P.rsi[i];
  if (num(rsi) && x.c >= vw + 2.5 * a && rsi >= 78 && x.c < x.o && x.c < prev.l) add("vwap-fade", "short", Math.max(x.h, prev.h) + 0.1 * a, `stretched ${r2((x.c - vw) / a)} ATR above VWAP with RSI ${r2(rsi)}, turning down`, vw);
  if (num(rsi) && x.c <= vw - 2.5 * a && rsi <= 22 && x.c > x.o && x.c > prev.h) add("vwap-fade", "long", Math.min(x.l, prev.l) - 0.1 * a, `stretched ${r2((vw - x.c) / a)} ATR below VWAP with RSI ${r2(rsi)}, turning up`, vw);
  return out;
}

/** A rough stand-in for the round trip's charges (about 0.1% of the turnover) when none is handed in. */
function roughCost(/** @type {number} */ entry, /** @type {number} */ exit, /** @type {number} */ qty) {
  return 0.0005 * (entry + exit) * qty;
}

/**
 * Every set-up on these bars, traded by the rules: next bar's open, stop first, target, or 3:15 PM.
 * @returns trades [{ symbol, id, side, date, min, how, R (after costs), grossR, costR }]
 */
function backtest(/** @type {Bar[]} */ bars, /** @type {{ symbol?: string, notional?: number, cost?: (entry: number, exit: number, qty: number, long: boolean) => number, slipPct?: number }} */ { symbol = "", notional = 100000, cost = roughCost, slipPct = COSTS.slipFor(symbol || null) } = {}) {
  const slip = slipPct / 100; // what each market order gives away (30 Dec 2026: the lab counted charges alone)
  const P = prep(bars);
  /** @type {Trade[]} */ const trades = [];
  /** @type {Set<string>} */ const taken = new Set();
  for (let i = 1; i < P.n - 1; i += 1) {
    if (P.sess[i] < 1) continue; // yesterday is needed for its levels
    for (const s of detect(P, i)) {
      const key = `${P.day[i]}|${s.id}|${s.side}`;
      if (taken.has(key)) continue;
      const j0 = i + 1;
      if (P.day[j0] !== P.day[i]) continue;
      const long = s.side === "long";
      const sg = long ? 1 : -1;
      const entry = P.b[j0].o * (1 + sg * slip);
      const risk = long ? entry - s.stop : s.stop - entry;
      if (!(risk > 0)) continue; // it opened through the stop: no trade
      const rr = s.rr || 1.5;
      const target = long ? entry + rr * risk : entry - rr * risk;
      taken.add(key);
      let exit = null;
      let how = "time";
      let last = j0;
      for (let j = j0; j < P.n && P.day[j] === P.day[i]; j += 1) {
        const z = P.b[j];
        last = j;
        // the time exit comes first, at that bar's open: the broker squares off as it begins, so nothing the bar does later
        // counts (28 Dec 2026, finding N3; the bench already did this)
        if (P.min[j] >= exitOf(P.day[i])) {
          exit = z.o;
          break;
        }
        if (long ? z.l <= s.stop : z.h >= s.stop) {
          exit = long ? Math.min(z.o, s.stop) : Math.max(z.o, s.stop);
          how = "stop";
          break;
        }
        if (long ? z.h >= target : z.l <= target) {
          exit = target;
          how = "target";
          break;
        }
        // a short-lived set-up's time limit: out at the close of its last bar
        if (s.hold && j - j0 + 1 >= s.hold) {
          exit = z.c;
          break;
        }
      }
      if (exit === null) exit = P.b[last].c;
      if (how !== "target") exit *= 1 - sg * slip; // a target is a limit order; the stop and the clock are market orders
      const qty = Math.max(1, Math.floor(notional / entry));
      const gross = (long ? exit - entry : entry - exit) * qty;
      const paid = cost(entry, exit, qty, long);
      const per = risk * qty;
      trades.push({ symbol, id: s.id, side: s.side, date: P.day[i], min: P.min[i], how, rr, ...(s.hold ? { hold: s.hold } : {}), R: r3((gross - paid) / per), grossR: r3(gross / per), costR: r3(paid / per) });
    }
  }
  return trades;
}

/** @type {[string, number, number][]} */
const HOURS = [
  ["9:20–11:00", 555, 660], // from the first entry on: those before 9:30 were in no row (1 Jan 2027)
  ["11:00–1:30", 660, 810],
  ["1:30–2:45", 810, 886],
];

/** Trades added up by set-up and side: count, share won, average R after costs, by time of day. */
function summarize(/** @type {Trade[]} */ trades) {
  /** @type {Map<string, Trade[]>} */ const by = new Map();
  for (const t of trades) {
    const k = `${t.id}:${t.side}`;
    if (!by.has(k)) by.set(k, []);
    /** @type {Trade[]} */ (by.get(k)).push(t);
  }
  /** @returns {StatResult} */
  const stat = (/** @type {Trade[]} */ list) => {
    const n = list.length;
    if (!n) return { n: 0 };
    const won = list.filter((t) => t.R > 0).length;
    const sum = (/** @type {string} */ f) => list.reduce((a, t) => a + (/** @type {Record<string, any>} */ (t)[f] || 0), 0);
    return { n, winPct: Math.round((won / n) * 100), avgR: r3(sum("R") / n), avgGrossR: r3(sum("grossR") / n), avgCostR: r3(sum("costR") / n), totalR: r2(sum("R")), targets: list.filter((t) => t.how === "target").length, stops: list.filter((t) => t.how === "stop").length, timed: list.filter((t) => t.how === "time").length };
  };
  const rows = [...by.entries()].map(([k, list]) => {
    const [id, side] = k.split(":");
    return { key: k, id, name: NAMES[id] || id, side, ...stat(list), hours: HOURS.map(([label, a, z]) => ({ label, ...stat(list.filter((t) => t.min >= a && t.min < z)) })) };
  });
  rows.sort((a, z) => (z.avgR || 0) - (a.avgR || 0));
  return { all: stat(trades), rows };
}

/**
 * What a set-up's record does to the live score (30 Dec 2026): 1, nothing, unless the lab has PROVEN on sessions that did not choose it
 * (market/labproof.js) that it loses money; then the score of its own side is lowered, by its loss a trade, to half at most.
 */
function edgeFactor(/** @type {Shape | null} */ e) {
  return e && e.proof === "losing" && num(e.avgR) && e.avgR < 0 ? r2(clamp(1 + e.avgR / 0.5, 0.5, 1)) : 1;
}

module.exports = { prep, detect, backtest, summarize, edgeFactor, roughCost, NAMES, HOURS, FROM, TO, EARLY, HOLD };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {NonNullable<ReturnType<typeof prep>>} PrepOut */
/** @typedef {{ symbol?: string, id: string, side: string, date?: string, min: number, how: string, rr?: number, R: number, grossR: number, costR: number, hold?: number }} Trade */
/** @typedef {{ n: number, days: number, winPct: number, avgR: number, proof?: string }} Shape */
/** @typedef {{ date: string, open: number, high: number, low: number, close: number }} Session */
/** @typedef {{ id: string, name: string, side: string, entry: number, stop: number, target: number, risk: number, rr: number, quality: number, why: string, hold?: number }} OutRow */
/** @typedef {{ n: number, winPct?: number, avgR?: number, avgGrossR?: number, avgCostR?: number, totalR?: number, targets?: number, stops?: number, timed?: number }} StatResult */
