"use strict";
// The live scanner's engine: the NIFTY 100 kept in a buffer and read, bar by bar and tick by tick, the
// way an intraday desk reads its screen.
//
//   BUFFER     each stock keeps its 5-minute bars — the last few sessions from Zerodha's history, then
//              today's built from the streamed ticks (open, high, low, close; volume from the day's running
//              total) — plus the newest tick: price, VWAP (Zerodha's average traded price), the day's
//              open, high, low and previous close, and the order book's total bids and offers.
//   READ       on 5-minute bars: VWAP and the distance from it in ATRs, EMA 9 against EMA 21 and its slope,
//              Supertrend (10, 3), MACD (12, 26, 9) histogram and its turn, RSI (14), ADX (14) with +DI/−DI,
//              ATR (14), Bollinger (20, 2) %B and the squeeze, the opening range (9:15–9:30) and its break,
//              yesterday's high, low and close, the floor pivots and the CPR, the volume so far against the
//              usual at this time of day, the move against the NIFTY (today and the last 30 minutes),
//              momentum over 15 minutes, the order book's bids against offers, the daily trend.
//   SCORE      each reading votes for up or down (−1…+1) with a weight; the weighted sum is the score
//              (−100…+100) and the share of the weight that agrees with it is the agreement. The reasons are
//              the readings with their numbers, strongest first.
//   NEXT MOVE  the lean for the next 15–30 minutes: up, down or flat, with its strength (weak, moderate,
//              strong) from the score and the agreement, and the range the stock usually covers in that time
//              (from its ATR). A lean, not a forecast: the desk scores every lean it gives (see below).
//   ELIGIBLE   a stock may be traded intraday now only when every rule holds — inside the entry window
//              (9:30 AM – 2:45 PM), a clear score with most of the evidence agreeing, the price on the right
//              side of VWAP, a trend (ADX 18+) or an opening-range break, volume not dead, enough money
//              traded, not stretched, room to the next level against it, and a counter-trend trade only on
//              stronger evidence. Each rule that fails is named.
//   PLAN       entry at the price; the stop behind the nearest structure (the last three bars, Supertrend,
//              VWAP), and the stop's least distance and the two targets from the one plan (market/planner.js);
//              the nearest level against the trade is shown.
//   RECORD     every eligible call is followed by its own plan: to its first target, its stop or the day's
//              square-off (until 31 Dec 2026: or thirty minutes); every lean is checked 15 minutes on. The
//              counts are the scanner's record — measured, never assumed.
//
// Pure arithmetic: no AI, no network, no timer, no order. A reading of the evidence — not a promise, and
// not advice.

const I = require("./indicators");
const { dailyFeatures } = require("./picks");
const PLAN = require("./planner");
const SU = require("./setups");
const LP = require("./labproof");
const { dayShare, squareOffAt } = require("./session");
const KC = require("./situation");
const COSTS = require("./costs");
const { standOf } = require("./standing");

const IST = 5.5 * 3600 * 1000;
const BAR_MS = 5 * 60000;
const OPEN_MIN = 555; // 9:15 IST
const CLOSE_MIN = 930; // 15:30 IST
const ENTRY_FROM = 570; // 9:30: the first fifteen minutes are the opening range, not an entry
const ENTRY_TO = 885; // 14:45: no new intraday entry after this
// Twenty-one sessions (28 Dec 2026, finding N2: "this stock's usual bar at that time of day" needs eight earlier ones; then
// 30 Dec 2026: the set-ups' records are measured with up to 14 earlier sessions for the usual distance from the open and up
// to 20 for the usual bar; live had eleven at most, so the same set-up fired on a slightly different yardstick than the one
// its odds were measured with. Reading the features uses only the last READ_BARS, so the longer history costs nothing there).
const MAX_BARS = 1600;
const READ_BARS = 600; // what the indicators read, as before
const MIN_BARS = 30;
/** @type {Record<string, number>} */ const RULES = { minScore: 35, minAgree: 0.65, minAdx: 18, minRelVol: 0.8, minTurnoverCr: 50, maxRsiLong: 78, minRsiShort: 22, maxStretchAtr: 2.5, counterScore: 55, minRoomR: 1, middayExtra: 10 };
const MIDDAY_FROM = 690; // 11:30: the midday lull, when the knowledge base asks for a stronger reading
const MIDDAY_TO = 810; // 13:30

const { num, z2: r2, z1: r1, clamp, pct, upTo2 } = require("../figures");
const lastOf = (/** @type {(number | null)[]} */ arr) => {
  for (let i = arr.length - 1; i >= 0; i -= 1) if (num(arr[i])) return arr[i];
  return null;
};
const prevOf = (/** @type {(number | null)[]} */ arr) => {
  let seen = false;
  for (let i = arr.length - 1; i >= 0; i -= 1) {
    if (!num(arr[i])) continue;
    if (seen) return arr[i];
    seen = true;
  }
  return null;
};
const { istDate, istMin } = require("./istclock");
const bucket = (/** @type {number} */ ms) => Math.floor((ms + IST) / BAR_MS) * BAR_MS - IST;
const rs = (/** @type {number | null | undefined} */ x) => `₹${num(x) ? upTo2(x) : "—"}`;
const sg = /** @param {number | null} [x] @param {number} [d] */ (x, d = 2) => (num(x) ? `${x > 0 ? "+" : ""}${x.toFixed(d)}` : "—");

/** Zerodha writes "2026-11-12T09:15:00+0530": a colon in the offset makes every engine read it. */
function msOf(/** @type {string | number} */ t) {
  if (num(t)) return t;
  const x = String(t || "").replace(" ", "T").replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  return Date.parse(/[+-]\d{2}:\d{2}$|Z$/.test(x) ? x : `${x}+05:30`);
}

/* ------------------------------------------------------------------------ the buffer */
/** @returns {NewStateOut} */
function newState(/** @type {string} */ symbol, /** @type {number | null} */ token = null) {
  return { symbol, token, bars: [], forming: null, tick: null, prevVol: null, daily: null, seededAt: 0, ticks: 0, dirty: false };
}

/**
 * Seed a stock's buffer with Zerodha's 5-minute bars (the last few sessions, today's so far). A bar still
 * forming becomes the forming bar; ticks carry on from it.
 *
 * 30 Dec 2026: from the bar that was forming when the history was ASKED for, the history and the stream each hold a part. They are
 * put together (its open, both ranges, the later close, the larger volume). Before, whichever was there first stood alone: after a
 * restart at 10:03:50 the 10:00 bar was the stream's last 70 seconds, and a restart at 9:28 made the opening range's high ₹8 too low.
 * @param asked  when the request was sent (the answer may come in the next bar)
 */
function seed(/** @type {NewStateOut} */ st, /** @type {DayBar[]} */ bars, /** @type {number} */ now, /** @type {number} */ asked = now) {
  const rows = (bars || [])
    .map((b) => ({ t: msOf(b.t), o: b.o, h: b.h, l: b.l, c: b.c, v: num(b.v) ? b.v : 0 }))
    .filter((b) => num(b.t) && num(b.c) && b.c > 0)
    .sort((a, b) => a.t - b.t);
  const cur = bucket(now);
  const edge = Math.min(bucket(asked), cur); // from here on the history is not the whole bar
  const both = (/** @type {Bar} */ h, /** @type {Shape} */ x) => ({ t: h.t, o: h.o, h: Math.max(h.h, x.h), l: Math.min(h.l, x.l), c: x.c, v: Math.max(h.v || 0, x.v || 0) });
  const own = new Map(st.bars.filter((b) => b.t >= edge).map((b) => [b.t, b]));
  if (st.forming && st.forming.t >= edge && st.forming.t < cur) own.set(st.forming.t, st.forming);
  const done = rows.filter((b) => b.t < cur).map((b) => {
    const x = own.get(b.t);
    own.delete(b.t);
    return x ? both(b, x) : b;
  });
  for (const x of own.values()) if (x.t < cur) done.push({ t: x.t, o: x.o, h: x.h, l: x.l, c: x.c, v: x.v || 0 }); // finished since the request
  done.sort((a, b) => a.t - b.t);
  const forming = rows.find((b) => b.t === cur) || null;
  st.bars = done.slice(-MAX_BARS);
  const live = st.forming && st.forming.t === cur ? st.forming : null;
  if (forming && live) {
    const m = both(forming, live);
    st.forming = { ...m, v0: num(st.prevVol) && num(live.v0) ? st.prevVol - m.v : null };
  } else if (forming) st.forming = { ...forming, v0: null };
  else if (!live) st.forming = null;
  st.seededAt = now;
  st.dirty = true;
  return st;
}

/** One streamed tick into the buffer. Returns true when it changed anything. */
function addTick(/** @type {NewStateOut} */ st, /** @type {Shape2} */ t, /** @type {number} */ now) {
  if (!t || !num(t.last) || t.last <= 0) return false;
  const at = num(t.at) ? t.at : now;
  st.tick = {
    last: t.last,
    volume: num(t.volume) ? t.volume : null,
    vwap: num(t.avgPrice) && t.avgPrice > 0 ? t.avgPrice : null,
    open: num(t.open) && t.open > 0 ? t.open : null,
    high: num(t.high) && t.high > 0 ? t.high : null,
    low: num(t.low) && t.low > 0 ? t.low : null,
    prevClose: num(t.prevClose) && t.prevClose > 0 ? t.prevClose : null,
    buyQty: num(t.buyQty) ? t.buyQty : null,
    sellQty: num(t.sellQty) ? t.sellQty : null,
    bid: num(t.bid) ? t.bid : null,
    ask: num(t.ask) ? t.ask : null,
    at,
  };
  st.ticks += 1;
  st.dirty = true;
  const m = istMin(at);
  if (m < OPEN_MIN || m >= CLOSE_MIN) return true; // outside the session: the quote only, no bar
  const b = bucket(at);
  // 1 Jan 2027: a price asked for before the bar changed and answered after it: the quote only. It put the old bar in twice, over the new one
  if (st.forming && st.forming.t > b) return true;
  const vol = st.tick.volume;
  if (!st.forming || st.forming.t !== b) {
    if (st.forming && st.forming.t < b) {
      const { v0, ...done } = st.forming;
      void v0;
      st.bars.push(done);
      if (st.bars.length > MAX_BARS) st.bars.splice(0, st.bars.length - MAX_BARS);
    }
    // 30 Dec 2026: the running total the bar starts from is the one of the tick before it ON THE SAME DAY. A server that was up
    // the day before carried yesterday's total into the first bar of today: its volume came out 0, so the opening bar could never
    // be "in play" and the session VWAP ignored the busiest five minutes until the next read of history. The session's first bar
    // starts from nothing; any other bar with no tick before it today starts from the total at its first tick, as before.
    const carried = num(st.prevVol) && st.prevVolDay === istDate(at) ? st.prevVol : null;
    st.forming = { t: b, o: t.last, h: t.last, l: t.last, c: t.last, v: 0, v0: !num(vol) ? null : carried !== null ? carried : istMin(b) === OPEN_MIN ? 0 : vol };
  } else {
    st.forming.h = Math.max(st.forming.h, t.last);
    st.forming.l = Math.min(st.forming.l, t.last);
    st.forming.c = t.last;
    // a forming bar seeded from history: its volume so far fixes where the running total started
    if (st.forming.v0 === null && num(vol)) st.forming.v0 = vol - (st.forming.v || 0);
  }
  if (num(vol) && num(st.forming.v0)) st.forming.v = Math.max(0, vol - st.forming.v0);
  if (num(vol)) {
    st.prevVol = vol;
    st.prevVolDay = istDate(at);
  }
  return true;
}

/** The same bars with each session moved to open where the one before it closed: every bar's own range kept, the overnight gap gone. */
function gapless(/** @type {Bar[]} */ bars) {
  const out = new Array(bars.length);
  let off = 0;
  let day = null;
  let close = null;
  for (let i = 0; i < bars.length; i += 1) {
    const b = bars[i];
    const d = istDate(b.t);
    if (day !== null && d !== day) off = Number(close) - b.o;
    day = d;
    out[i] = off ? { ...b, o: b.o + off, h: b.h + off, l: b.l + off, c: b.c + off } : b;
    close = b.c + off;
  }
  return out;
}

/** Yesterday (the last completed session before `today`) and the daily trend, from daily candles. */
function dailyContext(/** @type {DayBar[]} */ candles, /** @type {string} */ today) {
  const done = (candles || []).filter((c) => c && num(c.c) && String(c.t || /** @type {{ d?: string }} */ (/** @type {unknown} */ (c)).d || "").slice(0, 10) < today);
  const f = dailyFeatures(done);
  const prev = done[done.length - 1];
  if (!prev) return null;
  const piv = I.pivots(prev);
  return { ...(f || {}), pdh: r2(prev.h), pdl: r2(prev.l), pdc: r2(prev.c), pivots: Object.fromEntries(Object.entries(piv).map(([k, v]) => [k, r2(v)])) };
}

/* ---------------------------------------------------------------------- the readings */
/**
 * Every reading for one stock (or the index) now.
 * @param ctx - { now, nifty: features of the NIFTY 50 (for the stock's strength against it) }
 * @returns {Nifty}
 */
function features(/** @type {NewStateOut} */ st, /** @type {Ctx} */ ctx = /** @type {Ctx} */ ({})) {
  const now = num(ctx.now) ? ctx.now : Date.now();
  const kept = st.bars.length > READ_BARS ? st.bars.slice(-READ_BARS) : st.bars;
  const all = st.forming ? [...kept, { t: st.forming.t, o: st.forming.o, h: st.forming.h, l: st.forming.l, c: st.forming.c, v: st.forming.v || 0 }] : kept.slice();
  if (all.length < MIN_BARS) return /** @type {Nifty} */ ({ ready: false, reason: all.length ? `${all.length} of ${MIN_BARS} bars in the buffer` : "waiting for the buffer" });
  const today = istDate(now);
  const todays = all.filter((b) => istDate(b.t) === today);
  /** @type {Partial<NonNullable<typeof st.tick>>} */ const tk = st.tick || {};
  const last = num(tk.last) ? tk.last : all[all.length - 1].c;
  const closes = all.map((b) => b.c);
  const e9 = I.ema(closes, 9);
  const e21 = I.ema(closes, 21);
  const rsiA = I.rsi(closes, 14);
  const mac = I.macd(closes, 12, 26, 9);
  const sup = I.supertrend(all, 10, 3);
  const dmi = I.adx(all, 14);
  // 30 Dec 2026: the 5-minute range is measured with the overnight gap taken out. The gap is not a 5-minute move, but it went
  // into the first bar's true range and stayed in the average for an hour: after a 2% gap the stop and the next-move range came
  // out about twice as wide as on the same bars with no gap.
  const atrA = I.atr(gapless(all), 14);
  const bb = I.bollinger(closes, 20, 2);
  const atr5 = lastOf(atrA);
  const widths = bb.width.slice(-60).filter(num);
  const width = lastOf(bb.width);
  /** @type {Partial<NonNullable<typeof st.daily>>} */ const d = st.daily || {};
  const prevClose = num(tk.prevClose) ? tk.prevClose : num(d.pdc) ? d.pdc : null;
  const dayOpen = num(tk.open) ? tk.open : todays.length ? todays[0].o : null;
  const dayHigh = num(tk.high) ? Math.max(tk.high, last) : todays.length ? Math.max(...todays.map((b) => b.h), last) : null;
  const dayLow = num(tk.low) ? Math.min(tk.low, last) : todays.length ? Math.min(...todays.map((b) => b.l), last) : null;
  const vw = num(tk.vwap) ? tk.vwap : todays.length && todays.some((b) => b.v > 0) ? lastOf(I.vwap(todays)) : null;
  const m = istMin(now);
  const minsIn = clamp(m - OPEN_MIN, 0, CLOSE_MIN - OPEN_MIN);
  // the opening range: 9:15–9:30, the first three 5-minute bars
  const orBars = todays.filter((b) => istMin(b.t) >= OPEN_MIN && istMin(b.t) < ENTRY_FROM);
  const orDone = m >= ENTRY_FROM && orBars.length > 0;
  const orh = orDone ? Math.max(...orBars.map((b) => b.h)) : null;
  const orl = orDone ? Math.min(...orBars.map((b) => b.l)) : null;
  // volume so far against the usual by this time (the day's volume is heavier early: a gentle curve)
  const dayVol = num(tk.volume) ? tk.volume : todays.reduce((a, b) => a + (b.v || 0), 0);
  const frac = dayShare(minsIn / (CLOSE_MIN - OPEN_MIN), st.symbol);
  const relVol = num(d.avgVol) && d.avgVol > 0 && frac > 0 && dayVol > 0 ? dayVol / (d.avgVol * frac) : null;
  const chgPct = pct(last, prevClose);
  // 30 Dec 2026: "the last 30 minutes" and "the last 15" stay inside today. Before 9:45 (9:30 for the 15) the bar counted back to
  // was yesterday's, so the overnight gap came out as the half-hour's move: a stock that gapped up 1% and had fallen 0.6% since
  // the open read +0.4% "over 30 minutes" and voted as the stronger one. Until there are that many bars today, it is since the open.
  const backIn = (/** @type {number} */ n) => (todays.length > n ? todays[todays.length - 1 - n].c : todays.length ? todays[0].o : all.length > n ? all[all.length - 1 - n].c : null);
  const ret30 = pct(last, backIn(6));
  const roc3 = pct(last, backIn(3));
  const nifty = ctx.nifty && ctx.nifty.ready !== false ? ctx.nifty : null;
  const book = num(tk.buyQty) && num(tk.sellQty) && tk.buyQty + tk.sellQty > 0 ? (tk.buyQty / (tk.buyQty + tk.sellQty)) * 100 : null;
  const recent = all.slice(-4, -1); // the last three closed bars
  return {
    ready: true,
    symbol: st.symbol,
    at: now,
    last: /** @type {number} */ (r2(last)),
    prevClose: r2(prevClose),
    chgPct: r2(chgPct),
    gapPct: r2(pct(dayOpen, prevClose)),
    dayOpen: r2(dayOpen),
    dayHigh: r2(dayHigh),
    dayLow: r2(dayLow),
    rangePos: num(dayHigh) && num(dayLow) && dayHigh > dayLow ? r2((last - dayLow) / (dayHigh - dayLow)) : null,
    vwap: r2(vw),
    vsVwapPct: r2(pct(last, vw)),
    vsVwapAtr: num(vw) && num(atr5) && atr5 > 0 ? r2((last - vw) / atr5) : null,
    ema9: r2(lastOf(e9)),
    ema21: r2(lastOf(e21)),
    ema9Slope: num(lastOf(e9)) && num(prevOf(e9)) ? r2(Number(lastOf(e9)) - Number(prevOf(e9))) : null,
    rsi: r1(lastOf(rsiA)),
    macdHist: r2(lastOf(mac.hist)),
    macdHistPrev: r2(prevOf(mac.hist)),
    supertrend: lastOf(sup.dir),
    supertrendLine: r2(lastOf(sup.line)),
    adx: r1(lastOf(dmi.adx)),
    plusDI: r1(lastOf(dmi.plusDI)),
    minusDI: r1(lastOf(dmi.minusDI)),
    atr5: r2(atr5),
    dayAtr: num(d.atr) ? d.atr : null, // a normal day's range: what the stop and the targets are measured in
    atrPct: num(atr5) && last > 0 ? r2((atr5 / last) * 100) : null,
    bbPctB: r2(lastOf(bb.pctB)),
    bbWidth: num(width) ? r2(width * 100) : null,
    squeeze: num(width) && widths.length >= 20 ? width <= Math.min(...widths) * 1.15 : false,
    orh: r2(orh),
    orl: r2(orl),
    orb: orDone ? (last > Number(orh) ? "above" : last < Number(orl) ? "below" : "inside") : "forming",
    pdh: r2(d.pdh),
    pdl: r2(d.pdl),
    pdc: r2(d.pdc),
    pivots: d.pivots || null,
    relVol: r2(relVol),
    dayVol: num(dayVol) ? Math.round(dayVol) : null,
    rsNifty: nifty && num(chgPct) && num(nifty.chgPct) ? r2(chgPct - nifty.chgPct) : null,
    rs30: nifty && num(ret30) && num(nifty.ret30) ? r2(ret30 - nifty.ret30) : null,
    ret30: r2(ret30),
    roc3: r2(roc3),
    bookBuyPct: r1(book),
    swingLow: recent.length ? r2(Math.min(...recent.map((b) => b.l))) : null,
    swingHigh: recent.length ? r2(Math.max(...recent.map((b) => b.h))) : null,
    turnoverCr: r2(d.turnoverCr),
    dailyTrend: num(d.vsEma20) && num(d.vsEma50) ? (d.vsEma20 > 0 && d.vsEma50 > 0 ? 1 : d.vsEma20 < 0 && d.vsEma50 < 0 ? -1 : 0) : null,
    dailyRsi: r1(d.rsi14),
    bars: all.length,
    todayBars: todays.length,
    minsIn,
    tickAge: num(tk.at) ? Math.round((now - tk.at) / 1000) : null,
  };
}

/* ---------------------------------------------------------------------------- the score */
/**
 * Each reading's vote (−1 down … +1 up) and weight, with its reason in words.
 * @param market - { score } the market's lean (the NIFTY and the breadth), −100…+100, optional
 * @param edges  each set-up's proof ("orb:long"), and the knowledge base's own ("knowledge": scanner.js), optional
 */
function votes(/** @type {Nifty} */ f, /** @type {MarketView | null} */ market = null, /** @type {EdgesOut | null} */ edges = null) {
  /** @type {Shape3[]} */ const out = [];
  const add = (/** @type {string} */ id, /** @type {number} */ w, /** @type {number} */ v, /** @type {string} */ why) => {
    if (!num(v)) return;
    out.push({ id, w, v: clamp(v, -1, 1), why });
  };
  const atr = num(f.atr5) && f.atr5 > 0 ? f.atr5 : null;
  if (num(f.vwap) && atr) add("vwap", 14, (f.last - f.vwap) / (0.5 * atr), `${f.last >= f.vwap ? "above" : "below"} VWAP ${rs(f.vwap)} (${sg(f.vsVwapPct)}%, ${sg(f.vsVwapAtr, 1)} ATR)`);
  if (num(f.ema9) && num(f.ema21) && atr) add("ema", 12, (f.ema9 - f.ema21) / (0.3 * atr), `EMA 9 ${f.ema9 >= f.ema21 ? "above" : "below"} EMA 21 (${rs(f.ema9)} vs ${rs(f.ema21)})${num(f.ema9Slope) ? `, ${f.ema9Slope >= 0 ? "rising" : "falling"}` : ""}`);
  if (f.supertrend === 1 || f.supertrend === -1) add("supertrend", 10, f.supertrend, `Supertrend ${f.supertrend === 1 ? "up" : "down"} (line ${rs(f.supertrendLine)})`);
  if (num(f.macdHist)) {
    const turning = num(f.macdHistPrev) && Math.sign(f.macdHist) === Math.sign(f.macdHist - f.macdHistPrev);
    add("macd", 8, Math.sign(f.macdHist) * (turning ? 1 : 0.5), `MACD histogram ${sg(f.macdHist)}${turning ? (f.macdHist > 0 ? ", growing" : ", deepening") : ", fading"}`);
  }
  if (num(f.rsi)) {
    const v = f.rsi >= 75 ? 0.3 : f.rsi <= 25 ? -0.3 : (f.rsi - 50) / 15;
    add("rsi", 8, v, `RSI(14) ${f.rsi}${f.rsi >= 75 ? " — stretched up" : f.rsi <= 25 ? " — stretched down" : f.rsi >= 55 ? " — momentum up" : f.rsi <= 45 ? " — momentum down" : ""}`);
  }
  if (num(f.adx) && num(f.plusDI) && num(f.minusDI)) add("adx", 8, f.adx >= 20 ? Math.sign(f.plusDI - f.minusDI) * Math.min(1, (f.adx - 15) / 20) : 0, `ADX ${f.adx} (${f.adx >= 25 ? "trending" : f.adx >= 20 ? "a trend forming" : "no trend"}), +DI ${f.plusDI} / −DI ${f.minusDI}`);
  if (f.orb === "above" || f.orb === "below" || f.orb === "inside") add("orb", 10, f.orb === "above" ? 1 : f.orb === "below" ? -1 : 0, f.orb === "inside" ? `inside the opening range ${rs(f.orl)}–${rs(f.orh)}` : `${f.orb === "above" ? "above the opening-range high" : "below the opening-range low"} ${rs(f.orb === "above" ? f.orh : f.orl)}`);
  if (num(f.pdh) && num(f.pdl) && f.pdh > f.pdl) {
    const v = f.last > f.pdh ? 1 : f.last < f.pdl ? -1 : ((f.last - (f.pdh + f.pdl) / 2) / (f.pdh - f.pdl)) * 1.2;
    add("prevday", 6, v, f.last > f.pdh ? `above yesterday's high ${rs(f.pdh)}` : f.last < f.pdl ? `below yesterday's low ${rs(f.pdl)}` : `inside yesterday's range ${rs(f.pdl)}–${rs(f.pdh)}`);
  }
  if (f.pivots && num(f.pivots.r1) && num(f.pivots.s1)) {
    const p = f.pivots;
    const v = f.last > p.r1 ? 0.8 : f.last > p.cprTop ? 0.4 : f.last < p.s1 ? -0.8 : f.last < p.cprBottom ? -0.4 : 0;
    add("pivots", 5, v, f.last > p.r1 ? `above R1 ${rs(p.r1)}` : f.last > p.cprTop ? `above the CPR (${rs(p.cprBottom)}–${rs(p.cprTop)})` : f.last < p.s1 ? `below S1 ${rs(p.s1)}` : f.last < p.cprBottom ? `below the CPR (${rs(p.cprBottom)}–${rs(p.cprTop)})` : `inside the CPR ${rs(p.cprBottom)}–${rs(p.cprTop)}`);
  }
  if (num(f.rsNifty)) add("rs", 10, f.rsNifty / 1 + (num(f.rs30) ? f.rs30 / 0.6 : 0) * 0.5, `${sg(f.rsNifty)}% against the NIFTY today${num(f.rs30) ? `, ${sg(f.rs30)}% over 30 minutes` : ""}`);
  if (num(f.relVol) && f.relVol > 1 && num(f.vsVwapPct)) add("volume", 6, Math.sign(f.vsVwapPct || f.chgPct || 0) * Math.min(1, f.relVol - 1), `volume ${f.relVol}× its usual by now, ${f.vsVwapPct >= 0 ? "with buyers above VWAP" : "with sellers below VWAP"}`);
  if (num(f.bookBuyPct)) add("book", 5, (f.bookBuyPct - 50) / 20, `order book ${Math.round(f.bookBuyPct)}% bids`);
  if (num(f.roc3) && num(f.atrPct) && f.atrPct > 0) add("momentum", 6, f.roc3 / (f.atrPct * 0.8), `${sg(f.roc3)}% in 15 minutes`);
  if (num(f.bbPctB)) add("bollinger", 4, f.squeeze && (f.bbPctB > 1 || f.bbPctB < 0) ? (f.bbPctB > 1 ? 1 : -1) : (f.bbPctB - 0.5) * 1.2, `Bollinger %B ${f.bbPctB}${f.squeeze ? " out of a squeeze" : ""}`);
  if (f.dailyTrend === 1 || f.dailyTrend === -1) add("daily", 4, f.dailyTrend, `daily trend ${f.dailyTrend === 1 ? "up (above the 20- and 50-day averages)" : "down (below the 20- and 50-day averages)"}`);
  if (market && num(market.score)) add("market", 6, market.score / 60, `the market leans ${market.score > 10 ? "up" : market.score < -10 ? "down" : "nowhere"} (${sg(market.score, 0)})`);
  // a classic set-up on the last closed bar (market/setups.js) votes only when the lab has proven that it pays, on sessions that did
  // not choose it (30 Dec 2026). An unproven one is shown on the row and moves nothing: not even as a vote of 0, whose weight would
  // pull the average down. One proven to lose lowers its own side's score instead (score(), below)
  let best = null;
  for (const su of f.setups || []) {
    const e = edges ? edges[`${su.id}:${su.side}`] : null;
    if (e && e.proof === "proven" && e.avgR > 0 && (!best || e.avgR > best.e.avgR)) best = { su, e };
  }
  if (best) add("setup", 12, (best.su.side === "long" ? 1 : -1) * (0.4 + 0.6 * Math.min(1, best.e.avgR / 0.25)), `${best.su.name} ${best.su.side} — ${best.su.why}; ${LP.words(best.e)}`);
  // the knowledge base read against these numbers (market/situation.js): textbook rules, shown with the reading. 31 Dec 2026: they vote only
  // when that vote has been proven to pay after costs on this desk (knowledgeTrust, below); until then it moves no score
  const kb = edges && edges.knowledge;
  if (kb && kb.proof === "proven" && f.knowledge && num(f.knowledge.vote) && f.knowledge.vote !== 0) add("knowledge", 8, f.knowledge.vote, f.knowledge.voteWhy || "the knowledge base");
  return out;
}

/**
 * The weighted score (−100…+100), the agreement (0…1), and the reasons for and against.
 * @returns {Shape5}
 */
function score(/** @type {Nifty} */ f, /** @type {MarketView | null} */ market = null, /** @type {EdgesOut | null} */ edges = null) {
  const vs = votes(f, market, edges);
  const W = vs.reduce((/** @type {number} */ a, /** @type {Shape3} */ x) => a + x.w, 0);
  if (!W) return /** @type {Shape5} */ (/** @type {unknown} */ ({ score: 0, agree: 0, reasons: [], against: [] }));
  const s = (vs.reduce((/** @type {number} */ a, /** @type {Shape3} */ x) => a + x.w * x.v, 0) / W) * 100;
  const sign = Math.sign(s) || 1;
  const strong = vs.reduce((/** @type {number} */ a, /** @type {Shape3} */ x) => a + x.w * Math.abs(x.v), 0);
  const agree = strong ? vs.filter((/** @type {Shape3} */ x) => Math.sign(x.v) === sign).reduce((/** @type {number} */ a, /** @type {Shape3} */ x) => a + x.w * Math.abs(x.v), 0) / strong : 0;
  const by = (/** @type {Shape3} */ x) => -x.w * Math.abs(x.v);
  // a set-up behind this side that has been proven to lose money: the score falls, and never rises or turns
  const side = sign > 0 ? "long" : "short";
  const behind = (f.setups || []).filter((/** @type {Setup} */ su) => su.side === side).map((/** @type {Setup} */ su) => ({ su, e: (edges && edges[`${su.id}:${su.side}`]) || null }));
  const bad = behind.some((/** @type {{ su: Setup, e: Shape4 | null }} */ x) => x.e && x.e.proof === "proven") ? null : behind.filter((/** @type {{ su: Setup, e: Shape4 | null }} */ x) => SU.edgeFactor(x.e) < 1).sort((/** @type {{ su: Setup, e: Shape4 | null }} */ a, b) => SU.edgeFactor(a.e) - SU.edgeFactor(b.e))[0];
  const factor = bad ? SU.edgeFactor(bad.e) : 1;
  return {
    score: Math.round(s * factor),
    ...(bad ? { factor } : {}),
    agree: r2(agree),
    reasons: vs.filter((/** @type {Shape3} */ x) => Math.sign(x.v) === sign && Math.abs(x.v) >= 0.15).sort((/** @type {Shape3} */ a, /** @type {Shape3} */ b) => by(a) - by(b)).map((/** @type {Shape3} */ x) => ({ id: x.id, text: x.why, weight: Math.round(x.w * Math.abs(x.v) * 10) / 10 })),
    against: [
      ...(bad ? [{ id: "setup", text: `${bad.su.name} ${side} ${LP.words(bad.e)}; the score is lowered to ${Math.round(factor * 100)}%`, weight: 12 }] : []),
      ...vs.filter((/** @type {Shape3} */ x) => Math.sign(x.v) === -sign && Math.abs(x.v) >= 0.15).sort((/** @type {Shape3} */ a, /** @type {Shape3} */ b) => by(a) - by(b)).map((/** @type {Shape3} */ x) => ({ id: x.id, text: x.why, weight: Math.round(x.w * Math.abs(x.v) * 10) / 10 })),
    ],
    votes: /** @type {Votes} */ (/** @type {unknown} */ (Object.fromEntries(vs.map((/** @type {Shape3} */ x) => [x.id, r2(x.v)])))),
  };
}

/** The lean for the next 15–30 minutes, and the range the stock usually covers in that time. */
function nextMove(/** @type {Nifty} */ f, /** @type {Shape5} */ s) {
  const dir = s.score >= 12 ? "up" : s.score <= -12 ? "down" : "flat";
  const a = Math.abs(s.score);
  const strength = dir === "flat" ? "none" : a >= 50 && s.agree >= 0.75 ? "strong" : a >= 30 && s.agree >= 0.6 ? "moderate" : "weak";
  const span = num(f.atr5) ? f.atr5 * Math.sqrt(6) * 0.6 : null; // about six 5-minute bars
  return {
    dir,
    strength,
    horizon: "15–30 min",
    rangeLow: num(span) ? r2(f.last - span) : null,
    rangeHigh: num(span) ? r2(f.last + span) : null,
    text: dir === "flat" ? "No clear lean: the evidence is split." : `Leans ${dir === "up" ? "UP" : "DOWN"} (${strength}) for the next 15–30 minutes: ${s.reasons.slice(0, 2).map((/** @type {{ id: string, text: string, weight: number }} */ x) => x.text).join("; ")}.`,
  };
}

/** Entry, stop and two targets for a side, by the one rule (market/planner.js), and the nearest level against it. */
function plan(/** @type {Nifty} */ f, /** @type {string} */ side) {
  const atr = num(f.atr5) && f.atr5 > 0 ? f.atr5 : null;
  if (!atr || !num(f.last)) return null;
  const long = side === "long";
  const entry = f.last;
  const cands = long ? [f.swingLow, f.supertrend === 1 ? f.supertrendLine : null, num(f.vwap) ? f.vwap - 0.15 * atr : null] : [f.swingHigh, f.supertrend === -1 ? f.supertrendLine : null, num(f.vwap) ? f.vwap + 0.15 * atr : null];
  // the nearest structure that leaves at least 0.4 ATR of room
  const ok = cands.filter(num).filter((x) => (long ? entry - x >= 0.4 * atr : x - entry >= 0.4 * atr));
  const p = PLAN.planOf({ side, entry, stop: ok.length ? (long ? Math.max(...ok) : Math.min(...ok)) : null, atr: num(f.dayAtr) && f.dayAtr > 0 ? f.dayAtr : 7 * atr, min: Math.max(num(f.at) ? istMin(f.at) : PLAN.NEXT, PLAN.NEXT), symbol: f.symbol || null });
  if (!p) return null;
  const { stop, risk } = p;
  const [t1, t2] = p.targets;
  // the nearest level against the trade: day high/low, yesterday's, the opening range, R1/S1
  /** @type {[number | null | undefined, string | number | null | undefined][]} */ const levels = /** @type {[number | null | undefined, string][]} */ (long
    ? [[f.dayHigh, "the day's high"], [f.pdh, "yesterday's high"], [f.orh, "the opening-range high"], [f.pivots && f.pivots.r1, "R1"], [f.pivots && f.pivots.r2, "R2"]]
    : [[f.dayLow, "the day's low"], [f.pdl, "yesterday's low"], [f.orl, "the opening-range low"], [f.pivots && f.pivots.s1, "S1"], [f.pivots && f.pivots.s2, "S2"]]);
  // a level within a quarter of an ATR is the one being broken (a new high, a break of yesterday's high),
  // not one in the way: the nearest level beyond that is the one that counts
  const ahead = levels.filter(([x]) => num(x) && (long ? Number(x) > entry + 0.25 * atr : Number(x) < entry - 0.25 * atr)).sort((a, b) => Math.abs(/** @type {number} */ (a[0]) - entry) - Math.abs(/** @type {number} */ (b[0]) - entry))[0] || null;
  return {
    side,
    entry: r2(entry),
    stop: r2(stop),
    t1: r2(t1),
    t2: r2(t2),
    risk: r2(risk),
    riskPct: p.riskPct,
    rr: p.rr,
    costR: p.costR,
    no: p.ok ? null : PLAN.whyNot(p),
    level: ahead ? { price: r2(ahead[0]), name: ahead[1], roomR: r2(Math.abs(/** @type {number} */ (ahead[0]) - entry) / risk) } : null,
  };
}

/**
 * Whether the stock may be traded intraday now, on which side, and every rule that fails.
 * @param market - { score } the market's lean
 */
function eligibility(/** @type {Nifty} */ f, /** @type {Shape5} */ s, /** @type {Next} */ nm, /** @type {MarketView | null} */ market = null, /** @type {ViewRules} */ rules = RULES) {
  const side = nm.dir === "up" ? "long" : nm.dir === "down" ? "short" : null;
  /** @type {string[]} */ const blocks = [];
  const m = istMin(/** @type {number} */ (f.at));
  if (!side) blocks.push("no clear side: the evidence is split");
  if (m < ENTRY_FROM) blocks.push("before 9:30 AM: the opening range is still forming");
  if (m > ENTRY_TO) blocks.push("after 2:45 PM: too late for a new intraday entry");
  if (Math.abs(s.score) < rules.minScore) blocks.push(`score ${s.score} is under ±${rules.minScore}`);
  if (s.agree < rules.minAgree) blocks.push(`only ${Math.round(s.agree * 100)}% of the evidence agrees (needs ${Math.round(rules.minAgree * 100)}%)`);
  const p = side ? plan(f, side) : null;
  if (side) {
    const long = side === "long";
    if (num(f.vwap) && (long ? f.last < f.vwap : f.last > f.vwap)) blocks.push(`price is on the wrong side of VWAP ${rs(f.vwap)}`);
    const orbWith = long ? f.orb === "above" : f.orb === "below";
    if (!(num(f.adx) && f.adx >= rules.minAdx) && !orbWith) blocks.push(`no trend: ADX ${num(f.adx) ? f.adx : "—"} and no opening-range break`);
    if (num(f.relVol) && f.relVol < rules.minRelVol) blocks.push(`volume is thin (${f.relVol}× its usual by now)`);
    if (num(f.turnoverCr) && f.turnoverCr < rules.minTurnoverCr) blocks.push(`too little money traded (₹${Math.round(f.turnoverCr)} cr a day)`);
    if (num(f.rsi) && (long ? f.rsi > rules.maxRsiLong : f.rsi < rules.minRsiShort)) blocks.push(`stretched: RSI ${f.rsi}`);
    if (num(f.vsVwapAtr) && Math.abs(f.vsVwapAtr) > rules.maxStretchAtr) blocks.push(`stretched: ${Math.abs(f.vsVwapAtr)} ATR from VWAP`);
    if (market && num(market.score) && (long ? market.score <= -40 : market.score >= 40) && Math.abs(s.score) < rules.counterScore) blocks.push(`against a market leaning ${long ? "down" : "up"} (${market.score}) without stronger evidence (score ${rules.counterScore}+)`);
    if (p && p.no) blocks.push(p.no.charAt(0).toLowerCase() + p.no.slice(1).replace(/\.$/, ""));
    if (p && p.level && p.level.roomR < rules.minRoomR) blocks.push(`${p.level.name} ${rs(p.level.price)} is only ${p.level.roomR}R away`);
    // the knowledge base's rule on the midday lull (market/kb, "time"); its rule on costs is in the plan itself (market/planner.js)
    if (num(rules.middayExtra) && m >= MIDDAY_FROM && m < MIDDAY_TO && Math.abs(s.score) >= rules.minScore && Math.abs(s.score) < rules.minScore + rules.middayExtra) blocks.push(`the midday lull (11:30 AM – 1:30 PM): breakouts fail more often, so the score must reach ±${rules.minScore + rules.middayExtra} (it is ${s.score})`);
    if (num(f.tickAge) && f.tickAge > 90) blocks.push(`no tick for ${f.tickAge} s`);
  }
  return { eligible: blocks.length === 0, side, blocks, plan: p };
}

/** The full reading of one stock: readings, score, next move, eligibility, plan. */
/** The set-ups that fired on this stock's last closed bar today (cached until the next bar closes). */
function liveSetups(/** @type {NewStateOut} */ st, /** @type {number} */ now) {
  const last = st.bars[st.bars.length - 1];
  if (!last || istDate(last.t) !== istDate(now) || now - last.t > 2 * BAR_MS) return [];
  const key = `${st.bars.length}:${last.t}`;
  if (st._su && st._su.key === key) return st._su.list;
  /** @type {Setup[]} */ let list = [];
  try {
    const P = SU.prep(st.bars);
    list = SU.detect(P, P.n - 1);
    // 30 Dec 2026: a set-up's record (the bench, the odds) holds ONE trade per set-up, side, stock and day: the first fire. A later
    // fire of the same one is marked, so it is shown but not acted on: its odds were never measured.
    if (list.length) {
      /** @type {Set<string>} */ const seen = new Set();
      for (let i = P.s0[P.n - 1]; i < P.n - 1; i += 1) for (const s of SU.detect(P, i)) seen.add(`${s.id}:${s.side}`);
      list = list.map((/** @type {Setup} */ s) => (seen.has(`${s.id}:${s.side}`) ? { ...s, again: true } : s));
    }
  } catch (_) {
    list = [];
  }
  st._su = { key, list };
  return list;
}

/** @returns {Nifty3} */
function read(/** @type {NewStateOut} */ st, /** @type {Ctx} */ ctx = /** @type {Ctx} */ ({})) {
  const f = features(st, ctx);
  if (!f.ready) return /** @type {Nifty3} */ ({ symbol: st.symbol, ready: false, reason: f.reason });
  f.setups = liveSetups(st, num(ctx.now) ? ctx.now : Date.now());
  // the knowledge base's checks on this stock now: shown with the reading, and a small vote in the score
  try {
    f.knowledge = KC.check(KC.fromScan(/** @type {Parameters<typeof KC.fromScan>[0]} */ (f), { market: ctx.market || null, vix: num(ctx.vix) ? ctx.vix : null }));
  } catch (_) {
    f.knowledge = null; // the knowledge base never stops a reading
  }
  const s = score(f, ctx.market || null, ctx.edges || null);
  const nm = nextMove(f, s);
  const e = eligibility(f, s, nm, ctx.market || null, ctx.rules || RULES);
  // with a plan priced, the checks on costs and on reward against risk can speak too (they never vote)
  if (e.plan && f.knowledge) {
    try {
      f.knowledge = { ...KC.check(KC.fromScan(/** @type {Parameters<typeof KC.fromScan>[0]} */ (f), { market: ctx.market || null, vix: num(ctx.vix) ? ctx.vix : null, plan: e.plan })), vote: f.knowledge.vote, voteWhy: f.knowledge.voteWhy };
    } catch (_) {
      /* keep the checks made before the plan */
    }
  }
  return { symbol: st.symbol, ready: true, f, score: s.score, agree: s.agree, reasons: s.reasons, against: s.against, votes: s.votes, next: nm, eligible: e.eligible, side: e.side, blocks: e.blocks, plan: e.plan };
}

/**
 * The market's lean from the NIFTY's own reading and the breadth of the hundred.
 * @param rows the stocks' readings
 */
function marketLean(/** @type {Nifty3} */ nifty, /** @type {Nifty3[]} */ rows) {
  const ready = rows.filter((/** @type {Nifty3} */ r) => r.ready);
  const n = ready.length;
  const up = ready.filter((/** @type {Nifty3} */ r) => num(r.f.chgPct) && r.f.chgPct > 0).length;
  const aboveVwap = ready.filter((/** @type {Nifty3} */ r) => num(r.f.vwap) && r.f.last > r.f.vwap).length;
  const emaUp = ready.filter((/** @type {Nifty3} */ r) => num(r.f.ema9) && num(r.f.ema21) && r.f.ema9 > r.f.ema21).length;
  const breadth = n ? ((up / n - 0.5) * 2 * 0.4 + (aboveVwap / n - 0.5) * 2 * 0.35 + (emaUp / n - 0.5) * 2 * 0.25) * 100 : null;
  const ns = nifty && nifty.ready ? nifty.score : null;
  const sc = num(ns) && num(breadth) ? Math.round(ns * 0.6 + breadth * 0.4) : num(ns) ? ns : num(breadth) ? Math.round(breadth) : null;
  return {
    score: sc,
    dir: !num(sc) ? "flat" : sc >= 12 ? "up" : sc <= -12 ? "down" : "flat",
    nifty: nifty && nifty.ready ? { last: nifty.f.last, chgPct: nifty.f.chgPct, score: nifty.score, agree: nifty.agree, next: nifty.next, vwapSide: null, rsi: nifty.f.rsi, adx: nifty.f.adx, supertrend: nifty.f.supertrend, orb: nifty.f.orb, reasons: nifty.reasons.slice(0, 4) } : null,
    breadth: { n, advancing: up, declining: n - up, aboveVwap, emaUp, score: num(breadth) ? Math.round(breadth) : null },
  };
}

/* ---------------------------------------------------------------------------- the record */
/**
 * How a followed call is judged (31 Dec 2026): by its own plan — the first target, the stop, or the day's square-off — as the Desk's
 * call (market/callproof.js) and the Autopilot's are. Until then it was closed after thirty minutes, at a price its plan never names; the
 * target is one for the rest of the day, so most calls ended on that clock and the record said little about the plan a trader would follow.
 * A session followed under another rule is kept, shown, and not counted with these (server/scanner.js _history).
 */
const FOLLOW = "plan";
const GAP_MS = 10 * 60000; // no price for this long while a call runs: what it met first is not known

/** A fresh record for a day.
 * @returns {NewRecordOut} */
function newRecord(/** @type {string} */ date) {
  return { date, rule: FOLLOW, calls: [], leans: [], leanStats: { strong: { n: 0, right: 0, wrong: 0 }, moderate: { n: 0, right: 0, wrong: 0 }, weak: { n: 0, right: 0, wrong: 0 } } };
}

/** A stock has just become eligible on a side: follow the call. */
function openCall(/** @type {NewRecordOut} */ rec, /** @type {Nifty3} */ r, /** @type {number} */ now, /** @type {MarketView | null} */ market = null) {
  const p = r.plan;
  if (!p) return null;
  /** @type {Shape6} */ const c = { id: `${r.symbol}-${now}`, symbol: r.symbol, side: /** @type {string} */ (r.side), at: now, entry: p.entry, stop: p.stop, t1: p.t1, score: /** @type {number} */ (r.score), agree: r.agree, outcome: null, settledAt: null, moveR: null, reasons: r.reasons.slice(0, 3).map((/** @type {{ id: string, text?: string, weight?: number }} */ x) => x.id), setups: ((r.f && r.f.setups) || []).filter((/** @type {Setup} */ x) => x.side === r.side).map((/** @type {Setup} */ x) => x.id) };
  // did the market lean the call's way when it was made? (counted apart in the record)
  if (market && num(market.score)) c.with = market.dir === "flat" ? "flat" : (market.dir === "up") === (r.side === "long") ? "with" : "against";
  rec.calls.push(c);
  if (rec.calls.length > 400) rec.calls.splice(0, rec.calls.length - 400);
  return c;
}

/**
 * Move every open call along with the stock's price: its first target, its stop, or the day's square-off.
 * @param endAt when intraday positions are squared off on this day (ms): the session's own time when it is not given
 */
function followCalls(/** @type {NewRecordOut} */ rec, /** @type {(s: string) => number | null} */ priceOf, /** @type {number} */ now, /** @type {number} */ endAt = squareOffAt(now)) {
  for (const c of rec.calls) {
    if (c.outcome) continue;
    const px = priceOf(/** @type {string} */ (c.symbol));
    if (now - (c.seen || c.at) > GAP_MS) {
      c.lost = true; // the feed was gone while it ran: what it met first is not known, so it is not counted
      continue;
    }
    if (!num(px)) continue;
    c.seen = now;
    const long = c.side === "long";
    const risk = Math.abs(c.entry - c.stop) || 1;
    if (long ? px >= c.t1 : px <= c.t1) c.outcome = "target";
    else if (long ? px <= c.stop : px >= c.stop) c.outcome = "stop";
    else if (now >= endAt) c.outcome = "time";
    if (c.outcome) {
      c.settledAt = now;
      c.moveR = r2(((long ? px - c.entry : c.entry - px) / risk));
    }
  }
  if (rec.calls.some((c) => c.lost)) rec.calls = rec.calls.filter((c) => !c.lost);
}

/** Every lean given at a bar's close is checked three bars later: right, wrong, or no move. */
function addLeans(/** @type {NewRecordOut} */ rec, /** @type {Nifty3[]} */ rows, /** @type {number} */ now) {
  for (const r of rows) {
    if (!r.ready || r.next.dir === "flat" || !num(r.f.atr5)) continue;
    rec.leans.push({ s: /** @type {string} */ (r.symbol), at: now, dir: r.next.dir, str: r.next.strength, px: r.f.last, atr: r.f.atr5 });
  }
  if (rec.leans.length > 3000) rec.leans.splice(0, rec.leans.length - 3000);
}
function settleLeans(/** @type {NewRecordOut} */ rec, /** @type {(s: unknown) => unknown} */ priceOf, /** @type {number} */ now) {
  /** @type {KeepRow[]} */ const keep = [];
  for (const l of rec.leans) {
    if (now - l.at < 15 * 60000) {
      keep.push(l);
      continue;
    }
    const px = priceOf(l.s);
    if (!num(px) || now - l.at > 25 * 60000) continue; // no price, or a gap in the feed: dropped, never counted
    const st = rec.leanStats[l.str] || (rec.leanStats[l.str] = { n: 0, right: 0, wrong: 0 });
    const move = (px - l.px) * (l.dir === "up" ? 1 : -1);
    st.n += 1;
    if (move >= 0.1 * l.atr) st.right += 1;
    else if (move <= -0.1 * l.atr) st.wrong += 1;
  }
  rec.leans = keep;
}

/**
 * The knowledge base's vote on its own (31 Dec 2026): written down at a bar's close wherever it leans at least KB_LEAN, and taken as a
 * trade for fifteen minutes. rec.kb adds up the day: { n, sum: % after charges and slippage, all counted alike }.
 */
const KB_LEAN = 0.25;
function addKnowledge(/** @type {NewRecordOut} */ rec, /** @type {Nifty3[]} */ rows, /** @type {number} */ now) {
  if (!Array.isArray(rec.kbOpen)) rec.kbOpen = [];
  for (const r of rows) {
    const v = r.ready && r.f.knowledge ? r.f.knowledge.vote : null;
    if (!num(v) || Math.abs(v) < KB_LEAN || !(r.f.last > 0) || (num(r.f.tickAge) && r.f.tickAge > 90)) continue;
    rec.kbOpen.push({ s: /** @type {string} */ (r.symbol), at: now, v: Math.sign(v), px: r.f.last });
  }
  if (rec.kbOpen.length > 3000) rec.kbOpen.splice(0, rec.kbOpen.length - 3000);
}
function settleKnowledge(/** @type {NewRecordOut} */ rec, /** @type {(s: unknown) => unknown} */ priceOf, /** @type {number} */ now, /** @type {number} */ cost = COSTS.roundTripPct()) {
  if (!Array.isArray(rec.kbOpen) || !rec.kbOpen.length) return;
  /** @type {KbOpenRow[]} */ const keep = [];
  for (const k of rec.kbOpen) {
    if (now - k.at < 15 * 60000) {
      keep.push(k);
      continue;
    }
    const px = priceOf(k.s);
    if (!num(px) || now - k.at > 25 * 60000) continue; // no price, or a gap in the feed: dropped, never counted
    const kb = rec.kb || (rec.kb = { n: 0, sum: 0 });
    kb.n += 1;
    kb.sum += (px / k.px - 1) * 100 * k.v - cost;
  }
  rec.kbOpen = keep;
}
/**
 * The vote's own record over the sessions kept (the followed calls' too): whole sessions are the unit of error. @param days - [{ date, n, net }] Returns { calls, sessions, net, t, proof }
 * @returns {KnowledgeTrustResult}
 */
function knowledgeTrust(/** @type {Day[]} */ days) {
  const d = (days || []).filter((x) => x && x.n > 0 && num(x.net));
  if (!d.length) return { calls: 0, sessions: 0, net: null, t: null, proof: "not proven" };
  const net = d.reduce((a, x) => a + x.net, 0) / d.length;
  const sd = d.length > 1 ? Math.sqrt(d.reduce((a, x) => a + (x.net - net) ** 2, 0) / (d.length - 1)) : 0;
  const out = { calls: d.reduce((a, x) => a + x.n, 0), sessions: d.length, net: Math.round(net * 1000) / 1000, t: sd > 1e-9 ? r2((net / sd) * Math.sqrt(d.length)) : null };
  return { ...out, proof: standOf(out) };
}

/**
 * The lean as it is shown (31 Dec 2026). Once a strength has a record to judge by (300 leans that moved, over ten sessions), it names a
 * side only while that record shows it right clearly more often than a coin: 53% or more, and two of its own errors clear of a half.
 * It was first held back only while right was below wrong, so a strength at 50.1% of 34,000 spoke again: over 150,000 leans every
 * strength has been right 49 to 50% of the time, and a side named on that is noise. It goes on being written down and checked.
 * @param next what `nextMove` gave @param past - { sessions, lean: { strength: { right, wrong } } } the last sessions' record
 */
const LEAN_HOLD = { moved: 300, sessions: 10, right: 0.53, clear: 2 };
/** @returns {Next} */
function shownLean(/** @type {Next} */ next, /** @type {HistorySummary} */ past) {
  if (!next || next.dir === "flat" || !past || !(past.sessions >= LEAN_HOLD.sessions)) return next;
  const r = (past.lean || {})[next.strength];
  const moved = r ? r.right + r.wrong : 0;
  if (moved < LEAN_HOLD.moved) return next;
  if (r.right / moved >= LEAN_HOLD.right && (r.right - r.wrong) / Math.sqrt(moved) >= LEAN_HOLD.clear) return next;
  const pct = Math.round((r.right / moved) * 1000) / 10; // to a tenth: "53%" beside "named from 53%" would read as a mistake
  const close = r.right >= r.wrong ? ` A side is named from ${Math.round(LEAN_HOLD.right * 100)}%.` : "";
  return { ...next, dir: "flat", strength: "none", held: { strength: next.strength, rightPct: pct, calls: moved }, text: `No lean is stated: ${next.strength} leans here have been right ${pct}% of the last ${moved}.${close}` };
}

/**
 * What one followed call made, in % of its price after charges (31 Dec 2026). A target fills at its own price, never better; a stop or
 * the square-off at the price that was seen. null while it runs.
 */
function netOf(/** @type {Shape6} */ c, /** @type {number | null} */ cost = null) {
  // with no figure handed in, the cost is this stock's own at the hour of the call (market/costs.js slipFor)
  if (!num(cost)) cost = COSTS.roundTripPct(c && c.symbol ? { symbol: c.symbol, min: num(c.at) ? istMin(c.at) : null } : {});
  if (!c || !c.outcome || !num(c.moveR) || !(c.entry > 0) || !num(c.stop)) return null;
  const risk = Math.abs(c.entry - c.stop) || 1;
  const r = c.outcome === "target" && num(c.t1) ? Math.min(c.moveR, Math.abs(c.t1 - c.entry) / risk) : c.moveR;
  return ((r * risk) / c.entry) * 100 - cost;
}
/** The groups a call is counted in: its side, its hour, how strong its score was, and whether the market leaned its way. */
const callGroups = (/** @type {Shape6} */ c) => {
  const m = istMin(c.at);
  const s = Math.abs(c.score || 0);
  return [`side:${c.side}`, `time:${m < 660 ? "first" : m < 810 ? "midday" : "last"}`, `score:${s >= 75 ? "75+" : s >= 60 ? "60-74" : "under 60"}`, ...(c.with ? [`market:${c.with}`] : [])];
};
/**
 * A session's calls after charges: { n, net, by: { group: { n, net } } } or null.
 * @param {Shape6[]} calls
 * @param {number} [cost]
 */
function callsNet(calls, cost) {
  const all = { n: 0, sum: 0 };
  /** @type {Record<string, { n: number, sum: number }>} */ const by = {};
  for (const c of calls || []) {
    const x = netOf(c, cost);
    if (!num(x)) continue;
    for (const b of [all, ...callGroups(c).map((g) => by[g] || (by[g] = { n: 0, sum: 0 }))]) {
      b.n += 1;
      b.sum += x;
    }
  }
  if (!all.n) return null;
  const out = (/** @type {{ n: number, sum: number }} */ b) => ({ n: b.n, net: Math.round((b.sum / b.n) * 1000) / 1000 });
  return { ...out(all), by: Object.fromEntries(Object.entries(by).map(([k, b]) => [k, out(b)])) };
}

/** The record in short, for the page and the AI. */
function recordSummary(/** @type {NewRecordOut} */ rec) {
  const done = rec.calls.filter((c) => c.outcome);
  const tg = done.filter((c) => c.outcome === "target").length;
  const sp = done.filter((c) => c.outcome === "stop").length;
  const tm = done.filter((c) => c.outcome === "time").length;
  const avgR = done.length ? r2(done.reduce((a, c) => a + (c.moveR || 0), 0) / done.length) : null;
  const lean = Object.fromEntries(Object.entries(rec.leanStats).map(([k, v]) => [k, { ...v, rightPct: v.right + v.wrong ? Math.round((v.right / (v.right + v.wrong)) * 100) : null }]));
  // the same calls by the set-up that was on the bar when they were made
  /** @type {Record<string, BySetup>} */ const bySetup = {};
  for (const c of done) {
    for (const id of c.setups && c.setups.length ? c.setups : ["none"]) {
      const b = bySetup[id] || (bySetup[id] = { calls: 0, targets: 0, stops: 0, timedOut: 0, sumR: 0 });
      b.calls += 1;
      if (c.outcome === "target") b.targets += 1;
      else if (c.outcome === "stop") b.stops += 1;
      else b.timedOut += 1;
      b.sumR += c.moveR || 0;
    }
  }
  for (const b of Object.values(bySetup)) {
    b.avgR = r2(b.sumR / b.calls);
    b.hitPct = b.targets + b.stops ? Math.round((b.targets / (b.targets + b.stops)) * 100) : null;
    delete /** @type {{ sumR?: number }} */ (b).sumR;
  }
  return { date: rec.date, rule: rec.rule || "30min", calls: rec.calls.length, settled: done.length, open: rec.calls.length - done.length, targets: tg, stops: sp, timedOut: tm, hitPct: tg + sp ? Math.round((tg / (tg + sp)) * 100) : null, avgR, lean, bySetup, net: callsNet(done), knowledge: rec.kb && rec.kb.n ? { n: rec.kb.n, net: Math.round((rec.kb.sum / rec.kb.n) * 1000) / 1000 } : null };
}

module.exports = { FOLLOW, newState, seed, addTick, dailyContext, features, votes, score, plan, eligibility, read, liveSetups, marketLean, newRecord, openCall, followCalls, addLeans, settleLeans, addKnowledge, settleKnowledge, knowledgeTrust, netOf, callsNet, recordSummary, shownLean, bucket, istDate, istMin, msOf, RULES, OPEN_MIN, CLOSE_MIN };

// ---------------------------------------------------------------- shapes, for the type check only
/** One set-up's proof, as the lab keeps it. @typedef {Parameters<typeof LP.words>[0] & { proof: string, avgR: number, winPct: number }} EdgeRecord */
/** @typedef {import("../scanner").EdgesOut} EdgesOut */
/** @typedef {import("../scanner").HistorySummary} HistorySummary */
/** @typedef {import("../scanner").ViewRules} ViewRules */
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {import("../types/market").DayBar} DayBar */
/** @typedef {NonNullable<ReturnType<typeof knowledgeTrust>>} KnowledgeTrustOut */
/** @typedef {NonNullable<ReturnType<typeof plan>>} PlanOut */
/** @typedef {{ t: number, o: number, h: number, l: number, c: number, v: number, v0?: number | null }} Shape */
/** @typedef {{ token: number, last: number, volume?: number, avgPrice?: number, open?: number, high: number, low: number, prevClose?: number, buyQty?: number, sellQty?: number, at: number, vwap?: number | null, bid?: number | null, ask?: number | null }} Shape2 */
/** @typedef {{ now: number, nifty?: Nifty | null, market?: MarketView | null, vix?: number | null, rules?: ViewRules, edges?: EdgesOut, changed?: boolean }} Ctx */
/** @typedef {{ ready?: boolean, symbol?: string, at?: number | null, last: number, prevClose?: number | null, chgPct?: number | null, gapPct?: number | null, dayOpen?: number | null, dayHigh?: number | null, dayLow?: number | null, rangePos?: number | null, vwap?: number | null, vsVwapPct?: number | null, vsVwapAtr?: number | null, ema9?: number | null, ema21?: number | null, ema9Slope?: number | null, rsi?: number | null, macdHist?: number | null, macdHistPrev?: number | null, supertrend?: number | null, supertrendLine: number | null, adx?: number | null, plusDI?: number | null, minusDI?: number | null, atr5?: number | null, dayAtr?: number | null, atrPct?: number | null, bbPctB?: number | null, bbWidth?: number | null, squeeze?: boolean, orh: number | null, orl: number | null, orb: string, pdh?: number | null, pdl?: number | null, pdc?: number | null, pivots?: DailyContextPivots | null, relVol?: number | null, dayVol?: number | null, rsNifty?: number | null, rs30?: number | null, ret30?: number | null, roc3?: number | null, bookBuyPct?: number | null, swingLow?: number | null, swingHigh?: number | null, turnoverCr?: number | null, dailyTrend?: number | null, dailyRsi?: number | null, bars?: number | null, todayBars?: number | null, minsIn?: number | null, tickAge?: number | null, setups?: Setup[], knowledge?: Knowledge | null, reason?: string }} Nifty */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof dailyContext>>["pivots"]>} DailyContextPivots */
/** @typedef {{ id: string, name: string, side: string, entry?: number, stop?: number, target?: number, risk?: number, rr?: number, quality: number, why: string, again?: boolean, hold?: number }} Setup */
/** @typedef {ReturnType<typeof KC.check>} Knowledge */
/** @typedef {{ dir: string, strength: string, horizon: string, rangeLow: number | null, rangeHigh: number | null, text: string, held?: { strength: string, rightPct: number, calls: number } }} Next */
/** @typedef {{ id: string, w: number, v: number, why: string }} Shape3 */
/** @typedef {{ n: number, days: number, winPct: number, avgR: number, proof?: string }} Shape4 */
/** @typedef {{ score: number, agree: number, reasons: { id: string, text: string, weight: number }[], against: { id: string, text: string, weight: number }[], votes: Votes, factor?: number }} Shape5 */
/** @typedef {{ vwap?: number, ema: number, supertrend?: number, macd?: number, rsi: number, adx?: number, orb?: number, prevday?: number, pivots?: number, bollinger?: number, rs?: number, volume?: number, book?: number, momentum?: number, daily?: number, market?: number }} Votes */
/** @typedef {{ symbol?: string, ready: boolean, reason?: string, f: Nifty, score?: number, agree?: number, reasons: { id: string, text: string, weight: number }[], against?: { id: string, text: string, weight: number }[], votes?: Votes, next: Next, eligible?: boolean, side?: string | null, blocks?: string[], plan?: PlanOut | null }} Nifty3 */
/** @typedef {{ s: string, at: number, v: number, px: number }} KbOpenRow */
/** @typedef {{ date: string, rule: string, calls: Shape6[], leans: KeepRow[], leanStats: Record<string, { n: number, right: number, wrong: number }>, kbOpen?: KbOpenRow[], kb?: { n: number, sum: number } }} NewRecordOut */
/** @typedef {{ date?: string, n: number, net: number, by?: Record<string, { n: number, net: number }> }} Day */
/** @typedef {{ side: string, outcome: string | null, moveR: number | null, at: number, entry: number, stop: number, t1: number, score: number, id?: string, symbol?: string, agree?: number, settledAt?: number | null, reasons: string[], setups?: string[], seen?: number, lost?: boolean, with?: string }} Shape6 */
/** @typedef {NonNullable<ReturnType<typeof openCall>> & { seen?: number, lost?: boolean }} OpenCallOut */
/** @typedef {{ s: string, at: number, dir: string, str: string, px: number, atr: number }} KeepRow */
/** @typedef {{ calls: number, targets: number, stops: number, timedOut: number, sumR: number, avgR?: number | null, hitPct?: number | null }} BySetup */
/** @typedef {NonNullable<ReturnType<typeof dailyContext>>} DailyContextOut */
/** @typedef {{ symbol: string, token: number | null, bars: Shape[], forming: Shape | null, tick: LastTick | null, prevVol: number | null, prevVolDay?: string, daily: DailyContextOut | null, seededAt: number, ticks: number, dirty: boolean, holeAt?: number, _su?: { key: string, list: Setup[] } }} NewStateOut  one stock's buffer */
/** @typedef {{ last: number, volume: number | null, vwap: number | null, open: number | null, high: number | null, low: number | null, prevClose: number | null, buyQty: number | null, sellQty: number | null, bid: number | null, ask: number | null, at: number }} LastTick */
/** @typedef {{ score?: number | null, dir?: string }} MarketView  the market's lean, as marketLean gives it */
/** @typedef {{ calls: number, sessions: number, net: number | null, t: number | null, proof: string }} KnowledgeTrustResult */
