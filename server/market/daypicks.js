"use strict";
// Stocks of the Day (29 Nov 2026, the owner: "the top most eligible stocks, long or short, for intraday with high price action,
// high volatility and high momentum … from NIFTY 500 … keep a record of the calls, verify them, keep learning day by day").
// The arithmetic; server/daypicks.js runs it.
//
//   ONE CODE PATH  the live scan and the training replay read a stock with the same functions, from the same 5-minute bars, so the
//                  model is trained on exactly what it is asked to judge (no train/serve skew).
//   READINGS       momentum over 5, 15 and 60 minutes, the day's move, the gap, VWAP, RSI(14), MACD and its slope, ADX and ±DI,
//                  ATR, volume against the usual for this time of day, range against the usual day, the opening range, yesterday's
//                  and the 20-day levels, the daily trend, strength against the market.
//   RULES          a transparent score for each side, every point with its words and its number. Live-only readings (futures
//                  open interest build-up, the order book, news, delivery, the F&O ban) add to it.
//   PLAN           an entry, a stop sized by the stock's own 5-minute range (moved to a recent swing when that is close), two
//                  the stop and the targets by the one rule (market/planner.js), out before the broker's square-off. The level ladder merges VWAP, the day, the opening
//                  range, yesterday, the pivots, the 20-day extremes and round numbers; a level with several reasons is strong.
//   OUTCOME        what happened after a call, from the bars: the stop or the target first (the stop when one bar holds both — the
//                  cautious reading), else the time exit; the price 5 and 15 minutes later; net of an estimated round-trip cost.
//   LEARNING       a logistic model of "did this call make money after costs", trained on a year of the NIFTY 100's 5-minute bars
//                  replayed with these very functions, and on the desk's own live calls. The newest quarter of sessions is held
//                  back: the model ranks the picks only if, on sessions it never saw, its top picks did better than the rules'.
//
// Pure: no clock, no network, no records, no AI, no order. A ranking of evidence with its measured record — not a promise.

const I = require("./indicators");
const { barsSince, stopFill } = require("./since");
const PLAN = require("./planner"); // 30 Dec 2026: one rule for every stop and target (docs 52)
const COSTS = require("./costs");
const { exitMinFor, CUM_SHARE } = require("./session"); // CUM_SHARE: the usual share of a day's volume by the end of each 5-minute slot

const BAR = 5 * 60000;
const OPEN_MIN = 9 * 60 + 15;
const costPctNow = () => COSTS.roundTripPct(); // a round trip on ₹1 lakh: the charges, and the slippage of two market orders (0.08 before 30 Dec 2026)
const ELIGIBLE = { price: 50, turnoverCr: 50, atrPct: 1.5, moveAtr: 0.6, rvol: 1.0 };
const MIN_CALL = 45; // the rule score a stock needs to become a call
const MIN_MARGIN = 12; // and how far one side must be ahead of the other
const DECIDE = [6, 9, 12, 18, 24, 30, 36, 42, 48, 54, 60]; // the replay's decision bars: 9:45 AM … 2:15 PM

const { num, r2, r3, clamp, pct } = require("../figures");
const { onBand: r05 } = require("./ticks"); // the step of the stock's price band (30 Dec 2026; it was 5 paise for every stock)
const { istDate: dateOf, istMin: minuteOfDay } = require("./istclock");
const slotOf = (/** @type {number} */ ms) => Math.floor((minuteOfDay(ms) - OPEN_MIN) / 5); // 0 = 9:15–9:20
const sgn = (/** @type {number | null} */ x, /** @type {number} */ d = 2) => (num(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(d)}` : "—");


/* ================================================================ daily statistics */
/** From completed daily candles, oldest first: what the day before says. */
function dayStats(/** @type {DayBar[]} */ candles) {
  const d = (candles || []).filter((c) => c && num(c.c) && c.c > 0);
  if (d.length < 15) return null;
  const last = d[d.length - 1];
  const closes = d.map((c) => c.c);
  /** @type {number[]} */ const trs = [];
  for (let i = Math.max(1, d.length - 15); i < d.length; i += 1) trs.push(Math.max(d[i].h - d[i].l, Math.abs(d[i].h - d[i - 1].c), Math.abs(d[i].l - d[i - 1].c)));
  const atr = trs.reduce((a, x) => a + x, 0) / Math.max(1, trs.length);
  const w20 = d.slice(-20);
  const w252 = d.slice(-252);
  const ema = I.ema(closes, Math.min(20, closes.length));
  const rsi = I.rsi(closes, 14);
  const ranges = d.slice(-7).map((c) => c.h - c.l);
  return {
    date: String(last.t || /** @type {{ d?: string }} */ (last).d || "").slice(0, 10),
    prevOpen: last.o,
    prevHigh: last.h,
    prevLow: last.l,
    prevClose: last.c,
    atr: r2(atr),
    atrPct: r2((atr / last.c) * 100),
    avgVol: Math.round(w20.reduce((a, c) => a + (c.v || 0), 0) / w20.length),
    turnoverCr: r2(w20.reduce((a, c) => a + c.c * (c.v || 0), 0) / w20.length / 1e7),
    ema20: r2(ema[ema.length - 1]),
    hi20: Math.max(...w20.map((c) => c.h)),
    lo20: Math.min(...w20.map((c) => c.l)),
    hi52: Math.max(...w252.map((c) => c.h)),
    lo52: Math.min(...w252.map((c) => c.l)),
    rsi14: r2(rsi[rsi.length - 1]),
    ret5: r2(pct(last.c, d[Math.max(0, d.length - 6)].c)),
    nr7: ranges.length >= 7 && ranges[ranges.length - 1] <= Math.min(...ranges),
  };
}

/* ================================================================ intraday arrays */
/**
 * Every indicator of a stock's 5-minute bars, once, for all bars (oldest first, several sessions so they are warmed up).
 * Returns { bars, rsi, hist, atr, adx, pdi, mdi, vwap, cum, dayHigh, dayLow, dayOpen, orHigh, orLow, slot, date, sessionStart }
 */
function analyse(/** @type {Bar[]} */ bars) {
  const n = bars.length;
  const closes = bars.map((b) => b.c);
  const rsi = I.rsi(closes, 14);
  const { hist } = I.macd(closes, 12, 26, 9);
  const atr = I.atr(bars, 14);
  const { adx, plusDI, minusDI } = I.adx(bars, 14);
  const out = { bars, rsi, hist, atr, adx, pdi: plusDI, mdi: minusDI, vwap: new Array(n), cum: new Array(n), dayHigh: new Array(n), dayLow: new Array(n), dayOpen: new Array(n), orHigh: new Array(n), orLow: new Array(n), slot: new Array(n), date: new Array(n), start: new Array(n) };
  let d = "";
  let pv = 0;
  let vol = 0;
  let hi = -Infinity;
  let lo = Infinity;
  let open = null;
  let orH = -Infinity;
  let orL = Infinity;
  let start = 0;
  for (let i = 0; i < n; i += 1) {
    const b = bars[i];
    const date = dateOf(b.t);
    if (date !== d) {
      d = date;
      pv = 0;
      vol = 0;
      hi = -Infinity;
      lo = Infinity;
      open = b.o;
      orH = -Infinity;
      orL = Infinity;
      start = i;
    }
    pv += ((b.h + b.l + b.c) / 3) * (b.v || 0);
    vol += b.v || 0;
    hi = Math.max(hi, b.h);
    lo = Math.min(lo, b.l);
    const s = slotOf(b.t);
    if (s < 3) {
      orH = Math.max(orH, b.h);
      orL = Math.min(orL, b.l);
    }
    out.vwap[i] = vol ? pv / vol : b.c;
    out.cum[i] = vol;
    out.dayHigh[i] = hi;
    out.dayLow[i] = lo;
    out.dayOpen[i] = open;
    out.orHigh[i] = s >= 3 && orH > -Infinity ? orH : null;
    out.orLow[i] = s >= 3 && orL < Infinity ? orL : null;
    out.slot[i] = s;
    out.date[i] = date;
    out.start[i] = start;
  }
  return out;
}

/** The usual cumulative volume at a slot: the mean of earlier sessions' (or null with none). */
function usualCumOf(/** @type {CumBySlotOut[]} */ earlier, /** @type {number} */ slot) {
  /** @type {number[]} */ const xs = [];
  for (const cumBySlot of earlier.slice(-10)) {
    let v = null;
    for (let s = slot; s >= 0 && v === null; s -= 1) v = num(cumBySlot[s]) ? cumBySlot[s] : null;
    if (num(v) && v > 0) xs.push(v);
  }
  return xs.length >= 2 ? xs.reduce((a, x) => a + x, 0) / xs.length : null;
}
/** { slot: cumulative volume } of one session's bars in an analysed set. */
function cumBySlot(/** @type {AnalyseOut} */ A, /** @type {number} */ from, /** @type {number} */ to) {
  /** @type {Record<string, number>} */ const o = {};
  for (let i = from; i <= to; i += 1) o[A.slot[i]] = A.cum[i];
  return o;
}

/**
 * The readings at bar i (a completed bar).
 * @param st    dayStats of the sessions before this one
 * @param mkt - { r15, fromOpen } — the market's move in %, the same way for live and replay
 * @param usual the usual cumulative volume at this slot (or null: the U-shaped share of the average day)
 * @param price the price to decide at (live: the latest tick; replay: the bar's close)
 */
function readAt(/** @type {AnalyseOut} */ A, /** @type {number} */ i, /** @type {DayStatsOut} */ st, /** @type {{ mkt?: { r15: number, fromOpen: number } | null, usual?: number | null, price?: number | null, earlier?: CumBySlotOut[] | null }} */ { mkt = null, usual = null, price = null, earlier = null } = {}) {
  const b = A.bars[i];
  if (!b || !st) return null;
  const slot = A.slot[i];
  const s0 = A.start[i];
  const px = num(price) && price > 0 ? price : b.c;
  const back = (/** @type {number} */ k) => (i - k >= s0 ? A.bars[i - k].c : A.bars[s0].o);
  const atr = num(A.atr[i]) && A.atr[i] > 0 ? A.atr[i] : (st.atr || px * 0.02) / 8;
  const atrPct5 = (atr / px) * 100;
  const cum = A.cum[i]; // to the end of the same candle as the usual volume it is set against (1 Jan 2027: it was the volume up to now)
  const expected = num(usual) && usual > 0 ? usual : (st.avgVol || 0) * CUM_SHARE[clamp(slot, 0, 74)];
  const rvol = expected > 0 ? cum / expected : null;
  // the last three bars' volume against the same slots' usual
  let surge = null;
  if (i - 3 >= s0) {
    const v3 = A.cum[i] - A.cum[i - 3];
    const usual3 = earlier
      ? (() => {
          const a = usualCumOf(earlier, slot);
          const z = usualCumOf(earlier, slot - 3);
          return num(a) && num(z) ? a - z : null;
        })()
      : null;
    const exp3 = num(usual3) && usual3 > 0 ? usual3 : (st.avgVol || 0) * (CUM_SHARE[clamp(slot, 0, 74)] - CUM_SHARE[clamp(slot - 3, 0, 74)]);
    if (exp3 > 0) surge = v3 / exp3;
  }
  const dayHigh = Math.max(A.dayHigh[i], px);
  const dayLow = Math.min(A.dayLow[i], px);
  const rangePct = ((dayHigh - dayLow) / px) * 100;
  return {
    price: px,
    at: b.t + BAR,
    slot,
    // 1 Jan 2027: over whole candles, as in training. Measured to the price now, the live "5 minutes" were five to ten of them, and at
    // 9:35 twice as many stocks passed as under the rule that was tested
    mom5Pct: pct(b.c, back(1)),
    mom15Pct: pct(b.c, back(3)),
    mom60Pct: pct(b.c, back(12)),
    fromOpenPct: pct(px, A.dayOpen[i]),
    gapPct: pct(A.dayOpen[i], st.prevClose),
    changePct: pct(px, st.prevClose),
    vwap: A.vwap[i],
    vsVwapPct: pct(px, A.vwap[i]),
    rsi: A.rsi[i],
    macdHist: A.hist[i],
    macdSlope: num(A.hist[i]) && num(A.hist[i - 1]) ? /** @type {number} */ (A.hist[i]) - /** @type {number} */ (A.hist[i - 1]) : null,
    adx: A.adx[i],
    pdi: A.pdi[i],
    mdi: A.mdi[i],
    atr,
    atrPct5,
    rvol,
    surge,
    dayHigh,
    dayLow,
    rangePct,
    rangeAtr: st.atrPct ? rangePct / st.atrPct : null,
    pos: dayHigh > dayLow ? (px - dayLow) / (dayHigh - dayLow) : 0.5,
    open: A.dayOpen[i],
    orHigh: A.orHigh[i],
    orLow: A.orLow[i],
    swingLow: Math.min(...A.bars.slice(Math.max(s0, i - 5), i + 1).map((x) => x.l)),
    swingHigh: Math.max(...A.bars.slice(Math.max(s0, i - 5), i + 1).map((x) => x.h)),
    mkt15Pct: mkt && num(mkt.r15) ? mkt.r15 : 0,
    mktOpenPct: mkt && num(mkt.fromOpen) ? mkt.fromOpen : 0,
    trendDailyPct: pct(st.prevClose, st.ema20),
    stats: st,
  };
}

/* ================================================================ eligibility and the features */
/** High price action, volatility and participation — or why not. */
function eligible(/** @type {Shape} */ r, /** @type {{ circuit?: boolean }} */ { circuit = false } = {}) {
  const st = r.stats;
  if (!(r.price >= ELIGIBLE.price)) return { ok: false, why: `price under ₹${ELIGIBLE.price}` };
  if (!(st.turnoverCr >= ELIGIBLE.turnoverCr)) return { ok: false, why: "too thin to trade" };
  if (!(st.atrPct >= ELIGIBLE.atrPct)) return { ok: false, why: "a quiet stock" };
  const move = Math.abs(r.fromOpenPct || 0) / st.atrPct;
  const burst = r.atrPct5 ? Math.abs(r.mom15Pct || 0) / (r.atrPct5 * Math.sqrt(3)) : 0;
  if (!(move >= ELIGIBLE.moveAtr / 2 || burst >= 1 || (r.rangeAtr || 0) >= ELIGIBLE.moveAtr || Math.abs(r.gapPct || 0) >= st.atrPct / 2)) return { ok: false, why: "no price action yet" };
  if (!(r.rvol === null || r.rvol >= ELIGIBLE.rvol)) return { ok: false, why: "volume below usual" };
  if (circuit) return { ok: false, why: "at its circuit limit" };
  return { ok: true, why: "" };
}

const FEATURES = ["mom5", "mom15", "mom60", "fromOpen", "gap", "vwap", "rsi", "rsiChase", "macd", "macdSlope", "adx", "di", "rvol", "surge", "range", "pos", "orb", "prevHL", "trend", "brk20", "mkt15", "mktDay", "rs", "atrPct", "tod", "nr7"];
/** The model's inputs for one side (+1 long, −1 short): directional readings are turned to the side's point of view. */
function vector(/** @type {Shape} */ r, /** @type {number} */ side) {
  const s = side;
  const st = r.stats;
  const u5 = r.atrPct5 || 0.2;
  const day = st.atrPct || 2;
  const z = (/** @type {number | null} */ x, /** @type {number} */ scale, /** @type {number} */ cap = 4) => (num(x) ? clamp((x / scale), -cap, cap) : 0);
  const orb = num(r.orHigh) && num(r.orLow) ? (r.price > r.orHigh ? s : r.price < r.orLow ? -s : 0) : 0;
  const prevHL = r.price > st.prevHigh ? s : r.price < st.prevLow ? -s : 0;
  const brk20 = r.price > st.hi20 ? s : r.price < st.lo20 ? -s : 0;
  return [
    z(r.mom5Pct, u5) * s,
    z(r.mom15Pct, u5 * Math.sqrt(3)) * s,
    z(r.mom60Pct, u5 * Math.sqrt(12)) * s,
    z(r.fromOpenPct, day) * s,
    z(r.gapPct, day) * s,
    z(r.vsVwapPct, u5, 6) * s,
    num(r.rsi) ? ((r.rsi - 50) / 50) * s : 0,
    num(r.rsi) && ((s > 0 && r.rsi > 75) || (s < 0 && r.rsi < 25)) ? 1 : 0,
    z(r.macdHist, r.atr) * s,
    z(r.macdSlope, r.atr / 4) * s,
    num(r.adx) ? clamp((r.adx - 20) / 20, -1, 2) : 0,
    num(r.pdi) && num(r.mdi) ? clamp((r.pdi - r.mdi) / 50, -1, 1) * s : 0,
    num(r.rvol) && r.rvol > 0 ? clamp(Math.log(r.rvol), -2, 2.5) : 0,
    num(r.surge) && r.surge > 0 ? clamp(Math.log(r.surge), -2, 2.5) : 0,
    num(r.rangeAtr) ? clamp(r.rangeAtr, 0, 3) : 0,
    (r.pos - 0.5) * 2 * s,
    orb,
    prevHL,
    z(r.trendDailyPct, day) * s,
    brk20,
    z(r.mkt15Pct, 0.2) * s,
    z(r.mktOpenPct, 0.6) * s,
    z((r.fromOpenPct || 0) - (r.mktOpenPct || 0), day) * s,
    clamp(day / 3, 0, 3),
    clamp((r.slot * 5) / 375, 0, 1),
    st.nr7 ? 1 : 0,
  ];
}

/* ================================================================ the rules: a score with its reasons */
/**
 * @param live optional, live-only readings: { build (futures build-up now: { kind, oiChangePct, changePct }), prevBuild,
 *             buyShare (0..1 of the waiting quantity), news ({ sentiment, high, title }), banned, highDelivery, factors }
 */
function rules(/** @type {Shape} */ r, /** @type {number} */ side, /** @type {Live | null} */ live = null) {
  const s = side;
  const L = s > 0;
  const st = r.stats;
  const f = (live && live.factors) || {};
  /** @type {{ id: string, pts: number, text: string }[]} */ const reasons = [];
  /** @type {{ id: string, pts: number, text: string }[]} */ const against = [];
  let score = 0;
  const add = (/** @type {string} */ id, /** @type {number} */ pts, /** @type {string} */ text) => {
    const k = pts > 0 && num(f[id]) ? f[id] : 1;
    const p = Math.round(pts * k);
    score += p;
    (p >= 0 ? reasons : against).push({ id, pts: p, text });
  };
  const word = L ? "up" : "down";
  const u5 = (r.atrPct5 || 0.2) * Math.sqrt(3);
  const m = ((r.mom15Pct || 0) * s) / u5;
  if (m >= 1) add("momentum", 14, `${sgn(r.mom15Pct)}% in 15 minutes: fast for this stock, ${word}.`);
  else if (m >= 0.5) add("momentum", 8, `${sgn(r.mom15Pct)}% in 15 minutes: moving ${word}.`);
  else if (m <= -0.7) add("momentum", -10, `The last 15 minutes went against it (${sgn(r.mom15Pct)}%).`);
  const day = ((r.fromOpenPct || 0) * s) / st.atrPct;
  if (day >= 0.5) add("dayMove", 10, `${sgn(r.fromOpenPct)}% from the open: half a usual day already, ${word}.`);
  else if (day >= 0.25) add("dayMove", 5, `${sgn(r.fromOpenPct)}% from the open.`);
  const rs = ((r.fromOpenPct || 0) - (r.mktOpenPct || 0)) * s;
  if (rs >= 1) add("strength", 8, `${L ? "Stronger" : "Weaker"} than the market by ${rs.toFixed(1)}% today.`);
  else if (rs >= 0.4) add("strength", 4, `A little ${L ? "stronger" : "weaker"} than the market (${rs.toFixed(1)}%).`);
  const v = (r.vsVwapPct || 0) * s;
  if (v >= 0.1) add("vwap", 8, `${L ? "Above" : "Below"} VWAP (₹${r2(r.vwap)}): today's ${L ? "buyers" : "sellers"} are in profit.`);
  else if (v <= -0.1) add("vwap", -10, `On the wrong side of VWAP (₹${r2(r.vwap)}).`);
  if (num(r.rvol)) {
    if (r.rvol >= 2) add("volume", 12, `Volume ${r.rvol.toFixed(1)}× its usual for this time of day.`);
    else if (r.rvol >= 1.3) add("volume", 7, `Volume ${r.rvol.toFixed(1)}× its usual.`);
    else if (r.rvol < 0.8) add("volume", -8, `Thin today: ${r.rvol.toFixed(1)}× its usual volume.`);
  }
  if (num(r.surge) && r.surge >= 1.8 && (r.mom15Pct || 0) * s > 0) add("surge", 6, `A burst of volume in the last 15 minutes (${r.surge.toFixed(1)}×).`);
  if (num(r.rangeAtr) && r.rangeAtr >= 0.8) add("range", 6, `Today's range is already ${r.rangeAtr.toFixed(1)}× a usual day: price action.`);
  if (num(r.orHigh) && num(r.orLow)) {
    if (L && r.price > r.orHigh) add("openRange", 8, `Above the opening range high (₹${r2(r.orHigh)}).`);
    if (!L && r.price < r.orLow) add("openRange", 8, `Below the opening range low (₹${r2(r.orLow)}).`);
  }
  if (L && r.price > st.prevHigh) add("prevDay", 7, `Above yesterday's high (₹${r2(st.prevHigh)}).`);
  if (!L && r.price < st.prevLow) add("prevDay", 7, `Below yesterday's low (₹${r2(st.prevLow)}).`);
  if (L && r.price > st.hi20) add("breakout20", 5, `Breaking its 20-day high (₹${r2(st.hi20)}).`);
  if (!L && r.price < st.lo20) add("breakout20", 5, `Breaking its 20-day low (₹${r2(st.lo20)}).`);
  if (num(r.macdHist)) {
    if (r.macdHist * s > 0 && num(r.macdSlope) && r.macdSlope * s > 0) add("macd", 7, `MACD ${L ? "above" : "below"} its signal and widening.`);
    else if (r.macdHist * s < 0) add("macd", -5, "MACD points the other way.");
  }
  if (num(r.rsi)) {
    if ((L && r.rsi > 80) || (!L && r.rsi < 20)) add("rsi", -8, `RSI ${r.rsi.toFixed(0)}: stretched — a late entry chases.`);
    else if ((L && r.rsi >= 55) || (!L && r.rsi <= 45)) add("rsi", 6, `RSI ${r.rsi.toFixed(0)}: ${L ? "bullish" : "bearish"} momentum, not yet stretched.`);
  }
  if (num(r.adx) && r.adx >= 25 && num(r.pdi) && num(r.mdi) && (r.pdi - r.mdi) * s > 0) add("trendStrength", 7, `ADX ${r.adx.toFixed(0)}: a trend worth following, ${word}.`);
  if (num(r.trendDailyPct)) {
    if (r.trendDailyPct * s > 1) add("dailyTrend", 5, `The daily trend agrees (${sgn(r.trendDailyPct, 1)}% from the 20-day average).`);
    else if (r.trendDailyPct * s < -3) add("dailyTrend", -4, "Against the daily trend.");
  }
  if ((r.vsVwapPct || 0) * s > 4 * (r.atrPct5 || 0.2)) add("stretched", -8, "Far from VWAP: a pull back toward it is likely before more.");
  if (r.slot >= 66) against.push({ id: "late", pts: 0, text: "Late in the day: little time for the target before the square-off." });
  if (live) {
    const b = live.build || null;
    if (b && b.kind) {
      const sign = { "long build-up": 1, "short covering": 0.5, "long unwinding": -0.5, "short build-up": -1 }[b.kind] || 0;
      const oi = num(b.oiChangePct) ? ` (OI ${sgn(b.oiChangePct, 1)}%)` : "";
      // measured on the stocks' own futures (server/oistudy.js, 28 Dec 2026): a label that has meant nothing gets no points
      const w = b.measured;
      if (w && (w.verdict === "luck" || w.verdict === "opposite")) against.push({ id: "openInterest", pts: 0, text: `Futures ${b.kind}${oi}, not counted. ${w.text}` });
      else if (sign * s > 0) add("openInterest", Math.abs(sign) === 1 ? 8 : 4, `Futures ${b.kind}${oi}.`);
      else if (sign * s < 0) add("openInterest", -6, `Futures show ${b.kind}${oi}, against this side.`);
    }
    if (num(live.buyShare)) {
      if (L && live.buyShare >= 0.58) add("orderBook", 4, `Order book: ${Math.round(live.buyShare * 100)}% of the waiting quantity is to buy.`);
      if (!L && live.buyShare <= 0.42) add("orderBook", 4, `Order book: ${Math.round((1 - live.buyShare) * 100)}% of the waiting quantity is to sell.`);
    }
    const n = live.news;
    if (n && num(n.sentiment) && Math.abs(n.sentiment) >= 0.3) {
      if (n.sentiment * s > 0) add("news", n.high ? 6 : 3, `News is ${n.sentiment > 0 ? "positive" : "negative"}${n.title ? `: “${String(n.title).slice(0, 80)}”` : ""}.`);
      else add("news", n.high ? -8 : -4, `The news points the other way${n.title ? `: “${String(n.title).slice(0, 80)}”` : ""}.`);
    }
    if (live.highDelivery && (r.changePct || 0) * s > 0) add("delivery", 3, `High delivery last session (${live.highDelivery.delivPct}%).`);
    if (live.banned) against.push({ id: "ban", pts: 0, text: "In the F&O ban: no new F&O positions; the shares (MIS) are unaffected." });
  }
  reasons.sort((/** @type {{ id: string, pts: number, text: string }} */ a, /** @type {{ id: string, pts: number, text: string }} */ b) => b.pts - a.pts);
  against.sort((/** @type {{ id: string, pts: number, text: string }} */ a, /** @type {{ id: string, pts: number, text: string }} */ b) => a.pts - b.pts);
  return { score: clamp(score, 0, 100), raw: score, reasons, against };
}

/** Both sides; the stronger one, if it is clearly ahead. */
function bestSide(/** @type {Shape} */ r, /** @type {LiveContextOut | null} */ live = null) {
  const long = rules(r, 1, live);
  const short = rules(r, -1, live);
  const side = long.raw >= short.raw ? 1 : -1;
  const a = side > 0 ? long : short;
  const b = side > 0 ? short : long;
  return { side, ...a, margin: a.raw - b.raw, other: b.score };
}

/* ================================================================ the plan and the levels */
/** The levels around the price, each with every reason for it; nearest first on each side. */
function levelsFor(/** @type {ReadAtOut | ReadOut} */ r) {
  const st = r.stats;
  const p = I.pivots(/** @type {Parameters<typeof I.pivots>[0]} */ ({ h: st.prevHigh, l: st.prevLow, c: st.prevClose }));
  const list = [
    ["VWAP", r.vwap],
    ["Day high", r.dayHigh],
    ["Day low", r.dayLow],
    ["Opening-range high", r.orHigh],
    ["Opening-range low", r.orLow],
    ["Yesterday's high", st.prevHigh],
    ["Yesterday's low", st.prevLow],
    ["Yesterday's close", st.prevClose],
    ["Pivot", p.p],
    ["R1", p.r1],
    ["R2", p.r2],
    ["S1", p.s1],
    ["S2", p.s2],
    ["20-day high", st.hi20],
    ["20-day low", st.lo20],
    ["52-week high", st.hi52],
    ["52-week low", st.lo52],
  ];
  // round numbers near the price (steps that suit its size)
  const step = r.price >= 5000 ? 100 : r.price >= 1000 ? 50 : r.price >= 300 ? 10 : r.price >= 100 ? 5 : 2;
  list.push(["Round number", Math.ceil((r.price * 1.001) / step) * step], ["Round number", Math.floor((r.price * 0.999) / step) * step]);
  const xs = list.filter(([, v]) => num(v) && v > 0 && Math.abs(v - r.price) / r.price < 0.08).sort((a, b) => a[1] - b[1]);
  /** @type {{ names: string[], price: number, sum: number }[]} */ const clusters = [];
  for (const [name, price] of xs) {
    const c = clusters[clusters.length - 1];
    if (c && Math.abs(price - c.price) / c.price <= 0.0015) {
      c.names.push(name);
      c.sum += price;
      c.price = c.sum / c.names.length;
    } else clusters.push({ names: [name], price, sum: price });
  }
  const out = clusters.map((c) => ({ price: r05(c.price), names: [...new Set(c.names)], strength: new Set(c.names).size, awayPct: r2(pct(c.price, r.price)) }));
  return {
    above: out.filter((x) => Number(x.price) > r.price * 1.0005).slice(0, 4),
    below: out.filter((x) => Number(x.price) < r.price * 0.9995).reverse().slice(0, 4),
  };
}

/** The minute every open call is out by on that day: the last 5-minute mark before the broker's square-off (market/session.js). */
/** @type {Map<string, number>} */ const exitMemo = new Map();
function exitOf(/** @type {number} */ ms) {
  const d = dateOf(ms);
  if (!exitMemo.has(d)) exitMemo.set(d, exitMinFor(d));
  return exitMemo.get(d);
}

/** Entry, stop, two targets, and what stands in the way. @param symbol the stock, where it is known: its own spread is then in the cost */
function planFor(/** @type {Shape} */ r, /** @type {number} */ side, /** @type {{ above: LevelsForAboveRow[], below: LevelsForBelowRow[] }} */ levels = levelsFor(r), /** @type {string | null} */ symbol = null) {
  const s = side;
  const px = r.price;
  const min = OPEN_MIN + (num(r.slot) ? r.slot + 1 : 3) * 5;
  let risk = clamp(1.6 * r.atr, px * 0.0035, px * 0.018);
  const swing = s > 0 ? r.swingLow : r.swingHigh;
  if (num(swing)) {
    const d = (px - swing) * s + px * 0.0005;
    if (d >= 0.8 * risk && d <= 1.4 * risk) risk = d;
  }
  const entry = r05(px);
  // 1 Jan 2027: planOf gives null without a usual move. A stock whose bars all closed at one price has none of its own (it threw here):
  // the smallest stop allowed above stands for it
  const p = /** @type {NonNullable<ReturnType<typeof PLAN.planOf>>} */ (PLAN.planOf({ side: s > 0 ? "long" : "short", entry: /** @type {number} */ (entry), stop: Number(entry) - s * risk, atr: r.stats && num(r.stats.atr) && r.stats.atr > 0 ? r.stats.atr : 8 * r.atr || 5 * risk, min: Math.max(min, PLAN.NEXT), symbol }));
  const { stop, risk: r1x } = p;
  const [target, target2] = p.targets;
  const wall = (s > 0 ? levels.above : levels.below).find((x) => x.strength >= 2 && (Number(x.price) - Number(entry)) * s > 0 && (Number(target) - Number(x.price)) * s > 0);
  return {
    entry,
    stop: /** @type {number} */ (stop),
    target: /** @type {number} */ (target),
    target2,
    riskPct: r2((r1x / Number(entry)) * 100),
    rr: p.rr,
    ok: p.ok, // false: what is left of the day does not pay for the risk, so it is no call
    wall: wall ? { price: wall.price, names: wall.names } : null,
    exitBy: "the square-off",
  };
}

/* ================================================================ what happened */
/**
 * What happened after a call, from the bars that came after it (their start time `t`, length `len` ms).
 * The stop and the target are checked bar by bar; a bar holding both counts as the stop. Before the broker's square-off the call is closed.
 * Returns { result: "target"|"stop"|"time"|"open", exit, grossR, netR, win, ret5, ret15, ret30, mfeR, maeR, minutes }
 */
function outcome(/** @type {Bar[]} */ bars, /** @type {{ side: number, entry: number, stop: number, target: number, at: number }} */ { side, entry, stop, target, at }, /** @type {{ len?: number, costPct?: number, done?: boolean }} */ { len = BAR, costPct = costPctNow(), done = true } = {}) {
  const s = side;
  const risk = Math.abs(entry - stop) || entry * 0.005;
  const after = barsSince(bars, at, { len });
  const priceAfter = (/** @type {number} */ mins) => {
    const want = at + mins * 60000;
    const b = after.find((x) => x.t + len >= want);
    return b ? b.c : null;
  };
  let result = "open";
  let exit = after.length ? after[after.length - 1].c : entry;
  let end = after.length ? after[after.length - 1].t + len : at;
  let mfe = 0;
  let mae = 0;
  for (const b of after) {
    const best = s > 0 ? b.h : b.l;
    const worst = s > 0 ? b.l : b.h;
    mfe = Math.max(mfe, ((best - entry) * s) / risk);
    mae = Math.min(mae, ((worst - entry) * s) / risk);
    if ((worst - stop) * s <= 0) {
      result = "stop";
      exit = stopFill(b, stop, s > 0);
      end = b.t + len;
      break;
    }
    if ((best - target) * s >= 0) {
      result = "target";
      exit = target;
      end = b.t + len;
      break;
    }
    if (minuteOfDay(b.t + len) >= /** @type {number} */ (exitOf(b.t))) {
      result = "time";
      exit = b.c;
      end = b.t + len;
      break;
    }
  }
  if (result === "open" && done && after.length) result = "time";
  const gross = ((exit - entry) * s) / risk;
  const net = gross - ((costPct / 100) * entry) / risk;
  const rAt = (/** @type {number} */ m) => {
    const p = priceAfter(m);
    return num(p) ? r3(((p - entry) / entry) * 100 * s) : null;
  };
  return { result, exit: r2(exit), grossR: r3(gross), netR: r3(net), win: net > 0, ret5: rAt(5), ret15: rAt(15), ret30: rAt(30), mfeR: r3(mfe), maeR: r3(mae), minutes: Math.max(0, Math.round((end - at) / 60000)) };
}

/* ================================================================ replaying history */
/** Add one stock's 5-minute closes to the market proxy: Map "date|slot" → { r15, fromOpen, n }. */
function addToMarket(/** @type {Map<string, Proxy>} */ proxy, /** @type {AnalyseOut} */ A) {
  for (let i = 0; i < A.bars.length; i += 1) {
    const s = A.slot[i];
    if (s < 0 || s > 74) continue;
    const key = `${A.date[i]}|${s}`;
    let x = proxy.get(key);
    if (!x) proxy.set(key, (x = { r15: 0, n15: 0, fromOpen: 0, n: 0 }));
    const o = A.dayOpen[i];
    if (o > 0) {
      x.fromOpen += (A.bars[i].c / o - 1) * 100;
      x.n += 1;
    }
    const k = i - 3 >= A.start[i] ? A.bars[i - 3].c : o;
    if (k > 0) {
      x.r15 += (A.bars[i].c / k - 1) * 100;
      x.n15 += 1;
    }
  }
}
const marketAt = (/** @type {Map<string, Proxy>} */ proxy, /** @type {string} */ date, /** @type {number} */ slot) => {
  const x = proxy.get(`${date}|${slot}`);
  return x && x.n ? { r15: x.n15 ? x.r15 / x.n15 : 0, fromOpen: x.fromOpen / x.n } : null;
};

/**
 * Every decision this stock would have offered in its stored history, with what came of it.
 * @returns samples [{ date, slot, side, x, score, netR, win, ret5, ret15, result }]
 */
function replayStock(/** @type {string} */ symbol, /** @type {Bar[]} */ bars, /** @type {Map<string, Proxy>} */ proxy, /** @type {{ from?: string | null, minScore?: number }} */ { from = null, minScore = 30 } = {}) {
  const A = analyse(bars);
  /** @type {Sample[]} */ const out = [];
  // sessions: [start, end]
  /** @type {number[][]} */ const sessions = [];
  for (let i = 0; i < bars.length; i += 1) if (A.start[i] === i) sessions.push([i, i]);
  for (let k = 0; k < sessions.length; k += 1) sessions[k][1] = (k + 1 < sessions.length ? sessions[k + 1][0] : bars.length) - 1;
  /** @type {DayBar[]} */ const daily = [];
  /** @type {Record<string, number>[]} */ const earlier = [];
  for (const [a, z] of sessions) {
    const date = A.date[a];
    const st = daily.length >= 15 ? dayStats(daily.slice(-260)) : null;
    if (st && z - a >= 40 && (!from || date >= from)) {
      for (const slot of DECIDE) {
        let i = a + slot;
        while (i > a && i <= z && A.slot[i] > slot) i -= 1;
        if (i > z || i >= bars.length || A.slot[i] !== slot || i >= z) continue;
        const r = readAt(A, i, st, { mkt: marketAt(proxy, date, slot), usual: usualCumOf(earlier, slot), earlier });
        if (!r || !eligible(r).ok) continue;
        const best = bestSide(r);
        if (best.score < minScore) continue;
        const plan = planFor(r, best.side, { above: [], below: [] }, symbol);
        // 30 Dec 2026: the call is made at this bar's close, so the first price it can be taken at is the next bar's open
        const entry = bars[i + 1].o;
        if (!plan.ok || !((entry - plan.stop) * best.side > 0) || !((plan.target - entry) * best.side > 0)) continue;
        const o = outcome(bars.slice(i + 1, z + 1), { side: best.side, entry, stop: plan.stop, target: plan.target, at: r.at }, { costPct: COSTS.roundTripPct({ symbol }) }); // the stock's own spread (1 Jan 2027)
        if (o.result === "open") continue;
        out.push({ date, slot, side: best.side, symbol, x: vector(r, best.side), score: best.score, netR: o.netR, win: o.win ? 1 : 0, ret5: o.ret5, ret15: o.ret15, result: o.result });
      }
    }
    // the session joins the history after it is read (never before: no peeking)
    let o = null;
    let h = -Infinity;
    let l = Infinity;
    let v = 0;
    for (let i = a; i <= z; i += 1) {
      if (o === null) o = bars[i].o;
      h = Math.max(h, bars[i].h);
      l = Math.min(l, bars[i].l);
      v += bars[i].v || 0;
    }
    daily.push({ t: date, o: /** @type {number} */ (o), h, l, c: bars[z].c, v });
    earlier.push(cumBySlot(A, a, z));
    if (earlier.length > 12) earlier.shift();
  }
  return out;
}

/* ================================================================ the learner */
/** A logistic model over standardised inputs, trained one pass at a time (the caller yields between passes). */
function fitStart(/** @type {Sample[]} */ samples, /** @type {{ weights?: Weights | null }} */ { weights = null } = {}) {
  const d = FEATURES.length;
  const n = samples.length;
  const mean = new Array(d).fill(0);
  const sd = new Array(d).fill(0);
  for (const s of samples) for (let j = 0; j < d; j += 1) mean[j] += s.x[j];
  for (let j = 0; j < d; j += 1) mean[j] /= n || 1;
  for (const s of samples) for (let j = 0; j < d; j += 1) sd[j] += (s.x[j] - mean[j]) ** 2;
  for (let j = 0; j < d; j += 1) sd[j] = Math.sqrt(sd[j] / (n || 1)) || 1;
  const X = new Float64Array(n * d);
  const y = new Float64Array(n);
  const w = new Float64Array(n);
  let pos = 0;
  for (let i = 0; i < n; i += 1) {
    const s = samples[i];
    for (let j = 0; j < d; j += 1) X[i * d + j] = (s.x[j] - mean[j]) / sd[j];
    y[i] = /** @type {number} */ (s.win); // true counts as 1
    w[i] = weights ? /** @type {number[]} */ (/** @type {unknown} */ (weights))[i] : s.weight || 1;
    pos += y[i] * w[i];
  }
  const wsum = w.reduce((a, x) => a + x, 0) || 1;
  const base = clamp(pos / wsum, 0.02, 0.98);
  return { d, n, X, y, w, wsum, mean, sd, coef: new Float64Array(d), b0: Math.log(base / (1 - base)), m: new Float64Array(d + 1), v: new Float64Array(d + 1), t: 0 };
}
/** One full-batch pass (Adam), L2-shrunk so noise is not memorised. */
function fitEpoch(/** @type {FitStartOut} */ st, /** @type {{ lr?: number, l2?: number }} */ { lr = 0.05, l2 = 0.02 } = {}) {
  const { d, n, X, y, w, wsum, coef } = st;
  const g = new Float64Array(d + 1);
  for (let i = 0; i < n; i += 1) {
    let z = st.b0;
    for (let j = 0; j < d; j += 1) z += coef[j] * X[i * d + j];
    const p = 1 / (1 + Math.exp(-z));
    const e = (p - y[i]) * w[i];
    for (let j = 0; j < d; j += 1) g[j] += e * X[i * d + j];
    g[d] += e;
  }
  st.t += 1;
  for (let j = 0; j <= d; j += 1) {
    const grad = g[j] / wsum + (j < d ? l2 * coef[j] : 0);
    st.m[j] = 0.9 * st.m[j] + 0.1 * grad;
    st.v[j] = 0.999 * st.v[j] + 0.001 * grad * grad;
    const mh = st.m[j] / (1 - 0.9 ** st.t);
    const vh = st.v[j] / (1 - 0.999 ** st.t);
    const step = (lr * mh) / (Math.sqrt(vh) + 1e-8);
    if (j < d) coef[j] -= step;
    else st.b0 -= step;
  }
}
const fitModel = (/** @type {FitStartOut} */ st) => ({ features: FEATURES, mean: st.mean.map(r4m), sd: st.sd.map(r4m), coef: [...st.coef].map(r4m), b0: r4m(st.b0), n: st.n });
const r4m = (/** @type {number} */ x) => Math.round(x * 100000) / 100000;
/** The chance the call makes money after costs, or null for a model of another shape. */
function predict(/** @type {Model} */ model, /** @type {number[]} */ x) {
  if (!model || !Array.isArray(model.coef) || model.coef.length !== FEATURES.length || !x) return null;
  let z = model.b0;
  for (let j = 0; j < FEATURES.length; j += 1) z += model.coef[j] * ((x[j] - model.mean[j]) / (model.sd[j] || 1));
  return 1 / (1 + Math.exp(-z));
}

/** n, win rate, average net R, and how often the price was its way 5 and 15 minutes later. */
function stats(/** @type {Sample[]} */ list) {
  const n = list.length;
  if (!n) return { n: 0, winPct: null, avgR: null, totalR: null, up5Pct: null, up15Pct: null, targetPct: null, stopPct: null };
  const known = (/** @type {"ret5" | "ret15"} */ k) => list.filter((s) => num(s[k]));
  const share = (/** @type {"ret5" | "ret15"} */ k) => {
    const xs = known(k);
    return xs.length ? Math.round((xs.filter((s) => Number(s[k]) > 0).length / xs.length) * 100) : null;
  };
  const total = list.reduce((a, s) => a + (s.netR || 0), 0);
  return {
    n,
    winPct: Math.round((list.filter((s) => s.win).length / n) * 100),
    avgR: r3(total / n),
    totalR: r2(total),
    up5Pct: share("ret5"),
    up15Pct: share("ret15"),
    targetPct: Math.round((list.filter((s) => s.result === "target").length / n) * 100),
    stopPct: Math.round((list.filter((s) => s.result === "stop").length / n) * 100),
  };
}
/**
 * What one side's calls have really been worth (30 Dec 2026), judged by whole sessions: the calls of one day share that day's
 * market, so 20 calls of one morning are one piece of evidence (the ratio's error with each session as a cluster).
 * @param list - [{ date, netR, … }]
 * @returns stats(list) + { days, t, word }: "loses" (beyond chance, at least 60 calls over 12 sessions), "earns" (three times its own
 *          error over 20 sessions: the bar for advice that costs money is higher), "unproven", or "early" (too few to say)
 */
function sideRecord(/** @type {Sample[]} */ list) {
  const s = stats(list);
  /** @type {Map<string, { sum: number, n: number }>} */ const by = new Map();
  for (const x of list) {
    const d = /** @type {{ sum: number, n: number }} */ (by.get(x.date) || by.set(x.date, { sum: 0, n: 0 }).get(x.date));
    d.sum += x.netR || 0;
    d.n += 1;
  }
  const days = by.size;
  const avg = s.n ? list.reduce((a, x) => a + (x.netR || 0), 0) / s.n : 0;
  const error = days > 1 ? Math.sqrt((days / (days - 1)) * [...by.values()].reduce((a, d) => a + (d.sum - avg * d.n) ** 2, 0)) / s.n : 0;
  const t = error > 0 ? avg / error : null;
  const word = s.n < 60 || days < 12 || t === null ? "early" : t <= -2 ? "loses" : t >= 3 && days >= 20 ? "earns" : "unproven";
  return { ...s, days, t: t === null ? null : r2(t), word };
}
/**
 * What NIFTY 50 itself did while a call was open, % (30 Dec 2026): longs that lose and shorts that win over the same falling weeks are
 * the market's direction, not the picking. @param bars NIFTY's 5-minute bars in time order @returns null when they do not cover it
 */
function marketOver(/** @type {Bar[]} */ bars, /** @type {number} */ at, /** @type {number} */ minutes) {
  const until = at + Math.max(1, minutes) * 60000;
  if (!bars.length || !num(minutes) || until > bars[bars.length - 1].t + BAR) return null;
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (bars[m].t + BAR <= at) lo = m + 1;
    else hi = m;
  }
  const from = bars[lo]; // the bar in which the call was made
  if (!from || from.t > at + BAR) return null;
  let z = lo;
  while (z + 1 < bars.length && bars[z + 1].t < until) z += 1;
  // inside the first bar its open and close stand for the call's own minute
  const part = Math.max(0, Math.min(1, (at - from.t) / BAR));
  const start = from.o + (from.c - from.o) * part;
  return start > 0 ? r3((bars[z].c / start - 1) * 100) : null;
}
/** What the calls made beyond the market's own move, before costs, judged by whole sessions. @param list - [{ date, side, movePct, market }] */
function beyondMarket(/** @type {ListRow[]} */ list) {
  const xs = list.filter((x) => num(x.movePct) && num(x.market)).map((x) => ({ date: x.date, x: x.side * (Number(x.movePct) - x.market) }));
  const n = xs.length;
  if (!n) return { n: 0, days: 0, avgPct: null, beatPct: null, t: null };
  const avg = xs.reduce((a, x) => a + x.x, 0) / n;
  /** @type {Map<string, number>} */ const by = new Map();
  for (const x of xs) by.set(x.date, (by.get(x.date) || 0) + x.x - avg);
  const days = by.size;
  const error = days > 1 ? Math.sqrt((days / (days - 1)) * [...by.values()].reduce((a, d) => a + d * d, 0)) / n : 0;
  return { n, days, avgPct: r3(avg), beatPct: Math.round((xs.filter((x) => x.x > 0).length / n) * 100), t: error > 1e-9 ? r2(avg / error) : null };
}
const BANDS = [
  { id: "a", label: "Strong (70+)", min: 70, max: 101 },
  { id: "b", label: "Clear (55–69)", min: 55, max: 70 },
  { id: "c", label: "Fair (45–54)", min: 45, max: 55 },
  { id: "d", label: "Weak (under 45)", min: -1, max: 45 },
];
const bandOf = (/** @type {number} */ score) => BANDS.find((b) => score >= b.min && score < b.max) || BANDS[3];
const byBand = (/** @type {Sample[]} */ list) => BANDS.map((b) => ({ id: b.id, label: b.label, ...stats(list.filter((s) => s.score >= b.min && s.score < b.max)) }));

/** On sessions the model never saw: at each decision time, the top 3 by the model against the top 3 by the rules. */
function evaluate(/** @type {FitModelOut} */ model, /** @type {Sample[]} */ test, /** @type {{ top?: number }} */ { top = 3 } = {}) {
  /** @type {Map<string, Sample[]>} */ const groups = new Map();
  for (const s of test) {
    const k = `${s.date}|${s.slot}`;
    /** @type {Sample[]} */ (groups.get(k) || groups.set(k, []).get(k)).push(s);
  }
  /** @type {Sample[]} */ const byModel = [];
  /** @type {Sample[]} */ const byRules = [];
  /** @type {Map<string, { m: number, r: number, n: number }>} */ const byDay = new Map(); // date → the sums of the two lists that day
  for (const [k, g] of groups) {
    const callable = g.filter((s) => s.score >= MIN_CALL - 10);
    const mine = [...callable].sort((a, b) => Number(predict(model, b.x)) - Number(predict(model, a.x))).slice(0, top);
    const theirs = [...callable].sort((a, b) => b.score - a.score).slice(0, top);
    byModel.push(...mine);
    byRules.push(...theirs);
    const date = k.split("|")[0];
    const day = /** @type {{ m: number, r: number, n: number }} */ (byDay.get(date) || byDay.set(date, { m: 0, r: 0, n: 0 }).get(date));
    for (const s of mine) day.m += s.netR || 0;
    for (const s of theirs) day.r += s.netR || 0;
    day.n += mine.length;
  }
  // calibration: what the model said against what happened
  const cal = [0.3, 0.4, 0.45, 0.5, 0.55, 0.6, 0.7].map((lo, i, all) => {
    const hi = all[i + 1] ?? 1.01;
    const xs = test.filter((s) => {
      const p = predict(model, s.x);
      return Number(p) >= lo && Number(p) < hi;
    });
    return { from: lo, n: xs.length, said: xs.length ? Math.round((xs.reduce((a, s) => a + Number(predict(model, s.x)), 0) / xs.length) * 100) : null, happened: xs.length ? Math.round((xs.filter((s) => s.win).length / xs.length) * 100) : null };
  });
  const m = stats(byModel);
  const r = stats(byRules);
  const lead = leadOf(byDay);
  return { topModel: m, topRules: r, all: stats(test), calibration: cal, lead, proven: Boolean(m.n >= 100 && r.n && Number(m.avgR) > Number(r.avgR) + 0.03 && Number(m.avgR) > 0 && lead.sure && lead.ownT !== null && lead.ownT >= 3) };
}

/**
 * The model's lead over the rules, by whole sessions (28 Dec 2026). The picks of one day share that day's market, so they are one
 * piece of evidence, not thirty: judged pick by pick, a model of random numbers passed as proven about one time in ten.
 * Returns { days, perPick, error, sure, ownT } — sure: 30 sessions or more, and a lead beyond twice its own error
 */
function leadOf(/** @type {Map<string, { m: number, r: number, n: number }>} */ byDay) {
  const xs = [...byDay.values()].filter((d) => d.n > 0).map((d) => (d.m - d.r) / d.n);
  const days = xs.length;
  if (days < 2) return { days, perPick: null, error: null, sure: false, ownT: null };
  // 2 Jan 2027: and its own picks' average, by whole sessions, against its own error: beating rules that lose more is not yet paying
  const own = [...byDay.values()].filter((d) => d.n > 0).map((d) => d.m / d.n);
  const mid = own.reduce((a, x) => a + x, 0) / days;
  const off = Math.sqrt(own.reduce((a, x) => a + (x - mid) ** 2, 0) / (days - 1) / days);
  const mean = xs.reduce((a, x) => a + x, 0) / days;
  const error = Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / (days - 1) / days);
  return { days, perPick: r3(mean), error: r3(error), sure: days >= LEAD_DAYS && mean > 2 * error, ownT: off > 1e-9 ? r2(mid / off) : null };
}
const LEAD_DAYS = 30;

const PROOF = 2; // the rule a stored model was judged by; an older one is not taken as proven until it is learned again

module.exports = {
  marketOver,
  leadOf,
  beyondMarket,
  PROOF,
  ELIGIBLE,
  MIN_CALL,
  MIN_MARGIN,
  DECIDE,
  get COST_PCT() {
    return costPctNow();
  },
  FEATURES,
  BANDS,
  CUM_SHARE,
  dayStats,
  analyse,
  usualCumOf,
  cumBySlot,
  readAt,
  eligible,
  vector,
  rules,
  bestSide,
  levelsFor,
  planFor,
  outcome,
  addToMarket,
  marketAt,
  replayStock,
  fitStart,
  fitEpoch,
  fitModel,
  predict,
  evaluate,
  stats,
  sideRecord,
  byBand,
  bandOf,
  dateOf,
  minuteOfDay,
  slotOf,
};

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../daypicks").LearningFactors} LearningFactors */
/** @typedef {import("../daypicks").LiveContextOut} LiveContextOut */
/** @typedef {import("../daypicks").ReadOut} ReadOut */
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {import("../types/market").DayBar} DayBar */
/** @typedef {import("./setup").BuildupsOut} BuildupsOut */
/** @typedef {NonNullable<ReturnType<typeof levelsFor>>} LevelsForOut */
/** @typedef {NonNullable<ReturnType<typeof readAt>>} ReadAtOut */
/** @typedef {NonNullable<ReturnType<typeof fitModel>>} FitModelOut */
/** @typedef {NonNullable<ReturnType<typeof cumBySlot>>} CumBySlotOut */
/** @typedef {NonNullable<ReturnType<typeof analyse>>} AnalyseOut */
/** @typedef {NonNullable<ReturnType<typeof dayStats>>} DayStatsOut */
/** @typedef {ReadAtOut} Shape */
/** @typedef {{ build: { kind: string, oiChangePct: number, measured?: any } | null, buyShare: number | null, prevBuild?: { kind: string, changePct?: number, oiChangePct?: number } | null, banned?: boolean, highDelivery?: { delivPct: number | null } | null, news?: { sentiment: number, high?: boolean, title?: string } | null, factors?: LearningFactors }} Live */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof levelsFor>>["above"]>[number]} LevelsForAboveRow */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof levelsFor>>["below"]>[number]} LevelsForBelowRow */
/** @typedef {{ r15: number, n15: number, fromOpen: number, n: number }} Proxy */
/** @typedef {{ date: string, slot?: number, side: number, symbol?: string, x: number[], score: number, netR: number, win: number | boolean, ret5?: number | null, ret15?: number | null, result: string, exit?: number, grossR?: number, ret30?: number, mfeR?: number, maeR?: number, minutes?: number, fc5?: boolean, fc15?: boolean, checkedAt?: string, market?: number, weight?: number }} Sample */
/** @typedef {{ flat?: number, index?: number, pattern?: number, signals?: number, mom?: number, rev?: number, rel?: number, gap?: number, vol?: number, mkt?: number }} Weights */
/** @typedef {NonNullable<ReturnType<typeof fitStart>>} FitStartOut */
/** @typedef {{ features?: string[], mean: number[], sd: number[], coef: number[], b0: number, n: number }} Model */
/** @typedef {{ date: string, side: number, movePct: number | null, market: number }} ListRow */
