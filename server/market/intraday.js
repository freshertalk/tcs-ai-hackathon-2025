"use strict";
// The live intraday call: what the tape says RIGHT NOW, for same-day trades.
//
// Inputs are today's 5-minute bars, the live quote, and the clock. The output is
// one of six states — long in play, short in play, wait for a long trigger, wait
// for a short trigger, wait (no edge), or no trade (wrong time, circuit, stale
// feed) — with the score that produced it, every factor in that score, and the
// entry / stop / targets when there is something to act on.
//
// The same rules run every few seconds. They follow price; they do not predict
// it. A call can flip within minutes, and that is the point of a stop-loss.

const I = require("./indicators");
const { sessionFor, clockOf, dayShare } = require("./session");
const { isTradingDay } = require("./nse-holidays");
const PLAN = require("./planner"); // 30 Dec 2026: one rule for every stop and target (docs 52)

const { num, r2, r1, clamp, pct, with2 } = require("../figures");
const { bandTick, onBand } = require("./ticks"); // the step of the stock's price band (28 Dec 2026; it was 5 paise for every stock)
const IST = 5.5 * 3600 * 1000;
const tick = onBand;
const fx = (/** @type {number | null} */ x) => (num(x) ? with2(x) : "—");

// NSE cash session, minutes after midnight IST
const T = { open: 9 * 60 + 15, rangeSet: 9 * 60 + 30, midday: 11 * 60 + 30, afternoon: 13 * 60 + 30, cutoff: 14 * 60 + 45, squareOff: 15 * 60 + 15, close: 15 * 60 + 30 };
const SESSION_MIN = T.close - T.open;

/** @type {Record<string, { label: string, note: string, entries: boolean }>} */ const PHASES = {
  closed: { label: "Market closed", note: "The cash market trades 9:15 AM – 3:30 PM IST, Monday to Friday.", entries: false },
  preopen: { label: "Before the open", note: "The market opens at 9:15 AM. Levels below are for the session ahead.", entries: false },
  opening: { label: "Opening range forming", note: "The first 15 minutes set the day's range. No entries until 9:30 AM — the open is where most false moves happen.", entries: false },
  morning: { label: "Morning session", note: "9:30 – 11:30 AM: the most volume and the cleanest breakouts of the day.", entries: true },
  midday: { label: "Midday lull", note: "11:30 AM – 1:30 PM: volume thins and breakouts fail more often, so a stronger reading is required.", entries: true },
  afternoon: { label: "Afternoon session", note: "1:30 – 2:45 PM: trends often resume. Entries still have time to work.", entries: true },
  late: { label: "Last hour — no fresh entries", note: "After 2:45 PM a new trade has too little time. Manage what is open; do not start anything.", entries: false },
  squareoff: { label: "Square-off window", note: "The broker closes open intraday (MIS) positions automatically from now. Be flat before that.", entries: false },
};

/**
 * 11 Dec 2026 (/vdesk's session rail): the trading day's phases in order, with their clock ranges, for a date. The same
 * boundaries and words sessionAt() answers with, so the home page's rail and every stock's live call name the same phase at
 * the same minute. Minutes after midnight IST. Pure.
 */
function phaseTable(/** @type {string} */ date, /** @type {{ cas?: boolean }} */ { cas = true } = {}) {
  const day = sessionFor(date, { cas });
  /** @type {[string, number, number][]} */ const marks = [
    ["preopen", T.open - 15, T.open],
    ["opening", T.open, T.rangeSet],
    ["morning", T.rangeSet, T.midday],
    ["midday", T.midday, T.afternoon],
    ["afternoon", T.afternoon, T.cutoff],
    ["late", T.cutoff, day.squareOffMin],
    ["squareoff", day.squareOffMin, T.close],
  ];
  return marks
    .filter(([, from, to]) => to > from)
    .map(([id, fromMin, toMin]) => ({
      id,
      label: PHASES[id].label,
      note: id === "squareoff" ? `The broker closes open intraday (MIS) positions automatically from ${day.squareOffClock}. Be flat before that.` : PHASES[id].note,
      entries: PHASES[id].entries,
      fromMin,
      toMin,
      from: clockOf(fromMin),
      to: clockOf(toMin),
    }));
}

/**
 * Where the clock is in the trading day. Holidays are not known here — no bars means no call.
 * The square-off is the broker's for that date (market/session.js): 3:12 PM in a stock with a closing auction (the F&O list)
 * since 3 August 2026, 3:25 PM in the rest; 3:15 PM before. `cas` = the stock has a closing auction (assumed when not known).
 */
function sessionAt(/** @type {number} */ nowMs, /** @type {{ cas?: boolean }} */ { cas = true } = {}) {
  const d = new Date(nowMs + IST);
  const date = d.toISOString().slice(0, 10);
  const day = sessionFor(date, { cas });
  const squareOff = day.squareOffMin;
  const m = d.getUTCHours() * 60 + d.getUTCMinutes();
  const trading = isTradingDay(date); // the exchange's calendar (31 Dec 2026: weekdays, so a holiday read "Midday" and the Budget Sunday "closed")
  let phase = "closed";
  if (trading) {
    if (m >= T.open - 15 && m < T.open) phase = "preopen";
    else if (m >= T.open && m < T.rangeSet) phase = "opening";
    else if (m >= T.rangeSet && m < T.midday) phase = "morning";
    else if (m >= T.midday && m < T.afternoon) phase = "midday";
    else if (m >= T.afternoon && m < T.cutoff) phase = "afternoon";
    else if (m >= T.cutoff && m < squareOff) phase = "late";
    else if (m >= squareOff && m < T.close) phase = "squareoff";
  }
  const open = trading && m >= T.open && m < T.close;
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return {
    ist: `${hh}:${mm}`,
    phase,
    label: PHASES[phase].label,
    note: phase === "squareoff" ? `The broker closes open intraday (MIS) positions automatically from ${day.squareOffClock}${day.closeMin < T.close ? `; continuous trading in this stock ends at ${day.closeClock}` : ""}. Be flat before that.` : PHASES[phase].note,
    open,
    entries: PHASES[phase].entries,
    elapsedPct: open ? Math.round(((m - T.open) / SESSION_MIN) * 100) : null,
    minutesToCutoff: open && m < T.cutoff ? T.cutoff - m : open ? 0 : null,
    minutesToSquareOff: open && m < squareOff ? squareOff - m : open ? 0 : null,
    squareOffClock: clockOf(squareOff),
    minutesToClose: open ? T.close - m : null,
  };
}

/**
 * Kite sends "2026-11-12 10:15:00" in IST, with no zone.
 * @param {string | null} [s]
 */
function tradeTime(s) {
  if (!s) return null;
  const m = String(s).match(/^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)$/);
  const ms = m ? Date.parse(`${m[1]}T${m[2]}+05:30`) : Date.parse(String(s));
  return Number.isFinite(ms) ? ms : null;
}

/** When a 5-minute bar began. Kite writes the zone as "+0530". */
function barStart(/** @type {string} */ t) {
  const ms = Date.parse(String(t).replace(/([+-]\d\d)(\d\d)$/, "$1:$2"));
  return Number.isFinite(ms) ? ms : null;
}

/**
 * The opening range, by the CLOCK (27 Dec 2026; it was the first three bars by position, whatever time they began): the
 * high and low of the bars that began from 9:15 to before 9:30 IST. `set` is true only once a bar from 9:30 on exists —
 * until then the range is still forming and no page may show it as a level. A stock that did not trade before 9:30
 * has no opening range of its own: its first bars stand in (`standIn`), as before. Bars whose time cannot be read fall
 * back to the first three by position.
 */
function openingRange(/** @type {DayBar[]} */ bars) {
  if (!Array.isArray(bars) || bars.length === 0) return { high: null, low: null, set: false, bars: 0, standIn: false };
  const mins = bars.map((b) => {
    const s = barStart(b.t);
    return s === null ? null : Math.floor((((s + IST) % 86400000) + 86400000) % 86400000 / 60000);
  });
  const known = mins.every((m) => m !== null);
  let opening = known ? bars.filter((_, i) => mins[i] >= 555 && mins[i] < 570) : bars.slice(0, 3);
  const set = known ? mins.some((m) => m >= 570) : bars.length > 3;
  const standIn = opening.length === 0;
  if (standIn) opening = bars.slice(0, 3);
  return { high: Math.max(...opening.map((b) => b.h)), low: Math.min(...opening.map((b) => b.l)), set, bars: opening.length, standIn };
}

/**
 * One session's bars, shaped for the intraday chart: time, OHLC, volume and running VWAP.
 * Works for 5-minute and 1-minute bars alike: the opening range is every bar before 9:30.
 */
function buildTape(/** @type {HistoricalRow[]} */ bars, /** @type {{ prevClose?: number | null }} */ { prevClose = null } = {}) {
  if (!Array.isArray(bars) || bars.length === 0) return null;
  const vw = I.vwap(bars);
  const clock = (/** @type {DayBar} */ b) => String(b.t).slice(11, 16);
  const opening = bars.filter((b) => clock(b) >= "09:15" && clock(b) < "09:30");
  const set = opening.length > 0 && bars.some((b) => clock(b) >= "09:30");
  return {
    date: String(bars[0].t).slice(0, 10),
    bars: bars.map((b, i) => ({ t: clock(b), o: r2(b.o), h: r2(b.h), l: r2(b.l), c: r2(b.c), v: b.v || 0, w: r2(vw[i]) })),
    orHigh: set ? r2(Math.max(...opening.map((b) => b.h))) : null,
    orLow: set ? r2(Math.min(...opening.map((b) => b.l))) : null,
    prevClose: r2(prevClose),
  };
}

/**
 * A quick read of the 1-minute tape — trend, momentum, structure and volume. The fastest
 * view the desk has: it turns before the 5-minute view does, and is wrong more often.
 * @param bars  today's 1-minute bars, oldest first
 * @param last  the live price (it stands in for the close of the bar still forming)
 * @param nowMs the clock, where it is known: the newest minute is then left out of the volume until it is whole
 * @returns {FastReadResult}
 */
function fastRead(/** @type {DayBar[]} */ bars, /** @type {{ last?: number | null, nowMs?: number | null }} */ { last = null, nowMs = null } = {}) {
  if (!Array.isArray(bars) || bars.length < 5) return { available: false, reason: "Fewer than five 1-minute bars so far." };
  const closes = bars.map((b) => b.c);
  const px = num(last) && last > 0 ? last : closes[closes.length - 1];
  closes[closes.length - 1] = px;
  const k = closes.length - 1;
  const warm = closes.length >= 22;
  const e9 = warm ? I.ema(closes, 9)[k] : null;
  const e21 = warm ? I.ema(closes, 21)[k] : null;
  const rsi = closes.length >= 16 ? I.rsi(closes, 14)[k] : null;
  // by the clock (1 Jan 2027): Zerodha has no bar for a minute without a trade, so five bars back may be twenty minutes ago
  const starts = bars.map((b) => barStart(b.t));
  const back = (/** @type {number} */ n) => {
    const end = starts[k];
    if (end === null) return k - n >= 0 ? pct(px, closes[k - n]) : null;
    for (let i = k - 1; i >= 0; i -= 1) if (Number(starts[i]) <= end - n * 60000) return pct(px, closes[i]);
    return null;
  };

  let structure = "not enough bars yet";
  let swingLow = null;
  let swingHigh = null;
  const closed = bars.slice(0, -1);
  if (closed.length >= 10) {
    const sw = I.swings(closed, 3);
    const lows = sw.lows.slice(-2);
    const highs = sw.highs.slice(-2);
    if (lows.length) swingLow = lows[lows.length - 1].price;
    if (highs.length) swingHigh = highs[highs.length - 1].price;
    const hl = lows.length === 2 && lows[1].price > lows[0].price;
    const ll = lows.length === 2 && lows[1].price < lows[0].price;
    const hh = highs.length === 2 && highs[1].price > highs[0].price;
    const lh = highs.length === 2 && highs[1].price < highs[0].price;
    structure = hh && hl ? "higher highs and higher lows" : lh && ll ? "lower highs and lower lows" : hl ? "higher lows" : lh ? "lower highs" : "no clear structure";
  }

  // whole minutes only (2 Jan 2027): the minute still forming counted as one, so the last five read a fifth too quiet at every new minute
  const forming = nowMs !== null && starts[k] !== null && nowMs < Number(starts[k]) + 60000;
  const vols = (forming && bars.length > 5 ? closed : bars).map((b) => b.v || 0);
  const all = vols.reduce((s, v) => s + v, 0) / vols.length;
  const lastFive = vols.slice(-5);
  const recent = lastFive.reduce((s, v) => s + v, 0) / lastFive.length;
  let trend = "warming up";
  if (num(e9) && num(e21)) {
    const gap = (e9 - e21) / px;
    // averages closer than 0.01% of the price are not a trend in either direction
    trend = Math.abs(gap) < 0.0001 ? "flat" : gap > 0 ? (px >= e9 ? "up" : "up, pausing") : px <= e9 ? "down" : "down, pausing";
  }
  const m5 = back(5);
  return {
    available: true,
    bars: bars.length,
    trend,
    ema9: r2(e9),
    ema21: r2(e21),
    rsi: r1(rsi),
    m1Pct: r2(back(1)),
    m5Pct: r2(m5),
    m15Pct: r2(back(15)),
    structure,
    swingLow: r2(swingLow),
    swingHigh: r2(swingHigh),
    volumeSurge: all > 0 ? r2(recent / all) : null,
    summary: `1-minute trend ${trend}; ${structure}${num(rsi) ? `; RSI ${Math.round(rsi)}` : ""}${num(m5) ? `; ${m5 >= 0 ? "+" : ""}${m5.toFixed(2)}% in five minutes` : ""}.`,
  };
}

/**
 * @param bars       today's 5-minute bars, oldest first/**
 * @param bars       today's 5-minute bars, oldest first
 * @param prior      earlier days' 5-minute bars (only to warm up the moving averages and RSI)
 * @param quote      live quote: { last, open, high, low, prevClose, volume, avgPrice, time }
 * @param atr        the daily ATR (a normal day's range)
 * @param done       the last completed daily bar
 * @param pivots     pivots from that bar: { r1, r2, r3, s1, s2, s3, p }
 * @param circuit - { upper, lower } or null
 * @param nowMs      the clock
 * @param dailyDirection  "bullish" | "bearish" | "neutral" — the swing reading, for context only
 * @param avgVolume  average full-day volume over the last 20 completed sessions
 * @param market     the market around the stock, or null:
 *                   { tide: { score, label, summary }, nifty: { fromOpenPct }, vix: { changePct }, world: { mood, time, headline } }
 * @param reach      one side's reach until the close (market/wall.js reachOf), or null: then it is worked out from the ATR
 * @param micro      how far the price moved in the last seconds, from the tick stream, or null: { d30, d60, d180 }
 * @returns {LiveCallResult}
 */
function liveCall(/** @type {LiveCallArgs} */ { bars, prior = [], quote, atr, done, pivots = /** @type {PivotsOut} */ ({}), circuit = null, nowMs, dailyDirection = "neutral", avgVolume = null, market = null, micro = null, fast = null, reach = null, symbol = null }) {
  const session = sessionAt(nowMs);
  const off = (/** @type {string} */ reason) => ({ available: false, reason, session });

  if (!session.open) return off(session.phase === "preopen" ? "The market has not opened yet." : "The market is closed. The live call starts at 9:15 AM IST on the next trading day.");
  if (!Array.isArray(bars) || bars.length === 0) return off("No trades today yet — a market holiday, a suspended stock, or the intraday feed is not available.");
  if (!quote || !num(quote.last) || quote.last <= 0) return off("No live quote for this symbol, so there is nothing to make a live call on.");
  if (!num(atr) || atr <= 0) return off("A normal day's range (ATR) is not known for this stock yet.");

  /* ------------------------------------------------------------ the tape */
  const last = quote.last;
  const lastBar = bars[bars.length - 1];
  const dayOpen = num(quote.open) && quote.open > 0 ? quote.open : bars[0].o;
  const dayHigh = Math.max(num(quote.high) ? quote.high : -Infinity, ...bars.map((b) => b.h), last);
  const dayLow = Math.min(num(quote.low) && quote.low > 0 ? quote.low : Infinity, ...bars.map((b) => b.l), last);
  const prevClose = num(quote.prevClose) && quote.prevClose > 0 ? quote.prevClose : done ? done.c : null;

  // the exchange's own average traded price is the true VWAP; 5-minute bars only approximate it
  const barVwap = I.vwap(bars);
  const fromBars = barVwap[barVwap.length - 1];
  // an index has no volume: fall back to the plain average of the bars so there is always an anchor
  const plain = bars.reduce((t, x) => t + (x.h + x.l + x.c) / 3, 0) / bars.length;
  const vwap = num(quote.avgPrice) && quote.avgPrice > 0 ? quote.avgPrice : num(fromBars) && fromBars > 0 ? fromBars : plain;

  const opened = openingRange(bars);
  const rangeSet = opened.set && session.phase !== "opening";
  // (openingRange gives null only for no bars at all)
  const orHigh = /** @type {number} */ (opened.high);
  const orLow = /** @type {number} */ (opened.low);

  // A breakout counts only once a full 5-minute bar has CLOSED beyond the level.
  // A single tick through it is how most false breakouts begin.
  const closed = bars.filter((b) => {
    const s = barStart(b.t);
    return s === null ? b !== lastBar : s + 300000 <= nowMs;
  });
  const lastClosed = closed.length > 3 ? closed[closed.length - 1] : null;
  const closedAbove = Boolean(lastClosed && lastClosed.c > orHigh);
  const closedBelow = Boolean(lastClosed && lastClosed.c < orLow);

  const closes = [...prior, ...bars].map((b) => b.c);
  closes[closes.length - 1] = last; // the forming bar ends at the live price
  const k = closes.length - 1;
  const e9 = closes.length >= 22 ? I.ema(closes, 9)[k] : null;
  const e21 = closes.length >= 22 ? I.ema(closes, 21)[k] : null;
  const rsiSeries = closes.length >= 16 ? I.rsi(closes, 14) : null;
  const rsi5 = rsiSeries ? rsiSeries[k] : null;

  // the price 15 and 30 minutes back, by the clock (2 Jan 2027; it was three and six bars back): Zerodha has no bar for five minutes
  // without a trade, so in a thin stock six bars could be two hours. The newest bar may be a moment late after a five-minute mark
  const slot = Math.floor(nowMs / 300000) * 300000;
  const newest = barStart(lastBar.t);
  const from = newest !== null && slot - newest <= 300000 ? newest : slot;
  const back = (/** @type {number} */ n) => {
    if (newest === null) return bars.length > n ? bars[bars.length - 1 - n].c : dayOpen;
    for (let i = bars.length - 1; i >= 0; i -= 1) if (Number(barStart(bars[i].t)) <= from - n * 300000) return bars[i].c;
    return dayOpen;
  };
  const ref15 = back(3);
  const ref30 = back(6);

  const barVolume = bars.reduce((s, b) => s + (b.v || 0), 0);
  const volume = num(quote.volume) && quote.volume > 0 ? quote.volume : barVolume;
  // by the second (2 Jan 2027): a whole percent of the day, never under 2%, read a stock trading its usual volume as 0.1× at 9:16 and 0.7× at
  // 9:20. Not before the first whole minute: a few seconds say nothing
  const gone = (((nowMs + IST) % 86400000) / 60000 - T.open) / SESSION_MIN;
  const elapsed = clamp(gone, 1 / SESSION_MIN, 1);
  // the same curve the scanner uses (28 Dec 2026, finding N6): the day's volume comes early, so an even share made every
  // morning look busier than it was
  const volumePace = num(avgVolume) && avgVolume > 0 ? volume / (avgVolume * dayShare(elapsed, symbol)) : null;
  // are the last three bars busier than the rest of the day?
  let surge = null;
  let surgeDir = 0;
  // 30 Dec 2026: completed bars only. The bar still forming was counted as a whole one, so the "last 15 minutes" lost a third of
  // their volume at every 5-minute boundary and built it back over the bar: 2.0× at 10:59:55 read 1.3× ten seconds later.
  const whole = closed.length >= 7 ? closed : bars.length >= 8 && closed.length < 4 ? bars : null;
  if (whole) {
    const recent = whole.slice(-3);
    const rest = whole.slice(0, -3);
    const avgRest = rest.reduce((s, b) => s + (b.v || 0), 0) / rest.length;
    const avgRecent = recent.reduce((s, b) => s + (b.v || 0), 0) / 3;
    if (avgRest > 0) surge = avgRecent / avgRest;
    surgeDir = Math.sign(last - recent[0].o);
  }

  const span = dayHigh - dayLow;
  const dayPos = span > 0 ? (last - dayLow) / span : 0.5;
  const rangeUsedPct = Math.round((span / atr) * 100);

  /* ------------------------------------------------------------ the score */
  /** @type {Factor[]} */ const factors = [];
  const add = (/** @type {string} */ name, /** @type {string} */ reading, /** @type {number} */ pts, /** @type {number} */ max) => factors.push({ name, reading, pts: Math.round(pts), max });

  const vwapDist = pct(last, vwap);
  add("Price vs VWAP", `${last >= vwap ? "above" : "below"} VWAP ${fx(vwap)} by ${Math.abs(vwapDist).toFixed(2)}%`, clamp(vwapDist / 0.25, -1, 1) * 25, 25);

  if (rangeSet) {
    add(
      "Opening range",
      last > orHigh ? `above the first-15-minute high ${fx(orHigh)}` : last < orLow ? `below the first-15-minute low ${fx(orLow)}` : `inside ${fx(orLow)} – ${fx(orHigh)}`,
      last > orHigh ? 20 : last < orLow ? -20 : 0,
      20
    );
  } else add("Opening range", "still forming", 0, 20);

  if (num(e9) && num(e21)) {
    const up = e9 > e21;
    const strong = up ? last > e9 : last < e9;
    add("5-minute trend", `9 EMA ${up ? "above" : "below"} 21 EMA${strong ? `, price ${up ? "above" : "below"} both` : ", price between them"}`, (up ? 1 : -1) * (strong ? 15 : 8), 15);
  } else add("5-minute trend", "not enough bars yet", 0, 15);

  const mom = last - ref30;
  add("Last 30 minutes", `${mom >= 0 ? "+" : ""}${fx(mom)} (${(pct(last, ref30) || 0).toFixed(2)}%)`, clamp(mom / (0.3 * atr), -1, 1) * 15, 15);

  add("Place in today's range", `${Math.round(dayPos * 100)}% of the way from the low ${fx(dayLow)} to the high ${fx(dayHigh)}`, (dayPos - 0.5) * 2 * 10, 10);

  const fromOpen = last - dayOpen;
  add("Since the open", `${fromOpen >= 0 ? "+" : ""}${fx(fromOpen)} from ${fx(dayOpen)}`, clamp(fromOpen / (0.4 * atr), -1, 1) * 10, 10);

  if (num(surge)) add("Volume behind the move", `last 15 min at ${surge.toFixed(1)}× the day's average bar`, surge >= 1.3 ? surgeDir * 5 : 0, 5);
  else add("Volume behind the move", "not enough bars yet", 0, 5);

  const tapeScore = clamp(Math.round(factors.reduce((s, f) => s + f.pts, 0)), -100, 100);

  // The market around the stock. A long needs more of its own evidence while the Nifty is
  // falling, a short needs more while it is rising, and a stock moving against the index is
  // showing real strength or weakness. Kept apart from the tape factors so its effect is visible.
  /** @type {Factor[]} */ const marketFactors = [];
  if (market && market.tide && num(market.tide.score)) {
    marketFactors.push({ name: "Market tide (Nifty)", reading: market.tide.summary || `${market.tide.label} (${market.tide.score})`, pts: Math.round((market.tide.score / 100) * 8), max: 8 });
    const niftyOpen = market.nifty ? market.nifty.fromOpenPct : null;
    const mine = pct(last, dayOpen);
    if (num(niftyOpen) && num(mine)) {
      const unit = Math.max(0.3, 0.4 * (atr / last) * 100); // 0.4 ATR, in percent
      marketFactors.push({
        name: "Strength vs Nifty since the open",
        reading: `stock ${mine >= 0 ? "+" : ""}${mine.toFixed(2)}% vs Nifty ${niftyOpen >= 0 ? "+" : ""}${niftyOpen.toFixed(2)}%`,
        pts: Math.round(clamp((mine - niftyOpen) / unit, -1, 1) * 7),
        max: 7,
      });
    }
  }
  const marketAdj = marketFactors.reduce((/** @type {number} */ s, /** @type {Factor} */ f) => s + f.pts, 0);
  const score = clamp(tapeScore + marketAdj, -100, 100);
  const threshold = session.phase === "midday" ? 45 : 35;
  const bias = score >= threshold ? "long" : score <= -threshold ? "short" : "none";

  /* ---------------------------------------------------------- the triggers */
  const longTrigger = /** @type {number} */ (tick(orHigh + bandTick(orHigh)));
  const shortTrigger = /** @type {number} */ (tick(orLow - bandTick(orLow)));
  const capUp = circuit && num(circuit.upper) ? circuit.upper * 0.998 : Infinity;
  const capDown = circuit && num(circuit.lower) ? circuit.lower * 1.002 : -Infinity;

  const levelsAbove = (/** @type {number} */ from) =>
    /** @type {[string, number][]} */ ([
      ["R1", pivots.r1],
      ["R2", pivots.r2],
      ["R3", pivots.r3],
      ["Previous day high", done && done.h],
      ["Day high", dayHigh],
    ])
      .filter(([, p]) => num(p) && p > from + 0.1 * atr && p < capUp)
      .sort((x, y) => x[1] - y[1])
      .slice(0, 2)
      .map(([label, p]) => ({ label, price: r2(p) }));
  const levelsBelow = (/** @type {number} */ from) =>
    /** @type {[string, number][]} */ ([
      ["S1", pivots.s1],
      ["S2", pivots.s2],
      ["S3", pivots.s3],
      ["Previous day low", done && done.l],
      ["Day low", dayLow],
    ])
      .filter(([, p]) => num(p) && p > 0 && p < from - 0.1 * atr && p > capDown)
      .sort((x, y) => y[1] - x[1])
      .slice(0, 2)
      .map(([label, p]) => ({ label, price: r2(p) }));

  // 30 Dec 2026: the stop is the one that proves the idea wrong, never inside the day's noise, and the targets are where a strong run from
  // here ends (market/planner.js); they were one and two times whatever the stop happened to be
  const nowMin = Math.floor(((nowMs + IST) % 86400000) / 60000);
  function plan(/** @type {string} */ side, /** @type {number} */ entry, /** @type {number} */ stop, /** @type {string} */ entryNote) {
    const p = /** @type {NonNullable<ReturnType<typeof PLAN.planOf>>} */ (PLAN.planOf({ side, entry, stop, atr, min: Math.max(nowMin, PLAN.NEXT), reach })); // atr > 0 here
    const raw = p.targets.map((price, i) => ({ label: `${i + 1}`, price: /** @type {number} */ (price), rr: r2(Math.abs(Number(price) - p.entry) / p.risk) }));
    const targets = raw.filter((t) => (side === "long" ? t.price < capUp : t.price > capDown && t.price > 0));
    return {
      side,
      entry: p.entry,
      entryNote,
      stop: p.stop,
      riskPerShare: p.risk,
      riskPct: p.riskPct,
      costR: p.costR,
      no: p.why, // "late" | "wide" | "quiet" when what the day still offers does not pay for the risk, else null
      targets,
      clipped: targets.length < raw.length,
      nextLevels: side === "long" ? levelsAbove(entry) : levelsBelow(entry),
    };
  }

  /* -------------------------------------------------------------- the call */
  /** @type {string[]} */ const notes = [];
  let state = "wait";
  let headline = "Wait — no edge right now";
  let detail = `The intraday score is ${score}; it needs ${threshold} or more on either side. Long only above ${fx(longTrigger)}, short only below ${fx(shortTrigger)}.`;
  let tradePlan = null;

  const PULL = 0.3 * atr;
  // where the idea is proven wrong: the same for a trigger still to come as for one in play, so the plan does not change as it fires
  const wrongLong = /** @type {number} */ (tick(Math.min(vwap, orHigh) - 0.1 * atr));
  const wrongShort = /** @type {number} */ (tick(Math.max(vwap, orLow) + 0.1 * atr));

  if (bias === "long") {
    if (rangeSet && last > Number(longTrigger) && last > vwap && !closedAbove) {
      state = "wait-long";
      headline = `Wait — breaking out, not yet confirmed above ₹${fx(orHigh)}`;
      detail = `Price is through the opening-range high (score ${score}), but no 5-minute bar has closed above it yet. One tick through a level is how most false breakouts start — wait for the close.`;
      tradePlan = plan("long", longTrigger, wrongLong, "after a 5-minute close above it");
    } else if (rangeSet && last > Number(longTrigger) && last > vwap) {
      const now = plan("long", last, wrongLong, "at the current price");
      if (now.no === "wide") {
        const back = Math.max(vwap, longTrigger);
        state = "wait-long";
        headline = `Wait — long, but only on a pullback toward ₹${fx(back)}`;
        detail = `Buyers are in control (score ${score}), but price is ${((last - Number(wrongLong)) / atr).toFixed(1)} normal days' range above the level that would prove the idea wrong, and even a strong run from here would earn less than 1.5 times that. Buying now risks too much for what it can make.`;
        tradePlan = plan("long", /** @type {number} */ (tick(back + bandTick(back))), /** @type {number} */ (tick(back - PULL)), "on a pullback");
      } else {
        state = "long";
        headline = "Long — in play";
        detail = `Above VWAP and above the opening range with a score of ${score}. The idea is wrong if price falls back under ₹${fx(now.stop)}.`;
        tradePlan = now;
      }
    } else {
      state = "wait-long";
      headline = `Wait — long only above ₹${fx(longTrigger)}`;
      detail = `The tape leans up (score ${score}) but price has not cleared the opening-range high${last <= vwap ? " and is still under VWAP" : ""}. No trigger, no trade.`;
      tradePlan = plan("long", longTrigger, wrongLong, "only if it trades there");
    }
  } else if (bias === "short") {
    if (rangeSet && last < Number(shortTrigger) && last < vwap && !closedBelow) {
      state = "wait-short";
      headline = `Wait — breaking down, not yet confirmed below ₹${fx(orLow)}`;
      detail = `Price is through the opening-range low (score ${score}), but no 5-minute bar has closed below it yet. One tick through a level is how most false breakdowns start — wait for the close.`;
      tradePlan = plan("short", shortTrigger, wrongShort, "after a 5-minute close below it");
    } else if (rangeSet && last < Number(shortTrigger) && last < vwap) {
      const now = plan("short", last, wrongShort, "at the current price");
      if (now.no === "wide") {
        const back = Math.min(vwap, shortTrigger);
        state = "wait-short";
        headline = `Wait — short, but only on a bounce toward ₹${fx(back)}`;
        detail = `Sellers are in control (score ${score}), but price is ${((Number(wrongShort) - last) / atr).toFixed(1)} normal days' range below the level that would prove the idea wrong, and even a strong run from here would earn less than 1.5 times that. Selling now risks too much for what it can make.`;
        tradePlan = plan("short", /** @type {number} */ (tick(back - bandTick(back))), /** @type {number} */ (tick(back + PULL)), "on a bounce");
      } else {
        state = "short";
        headline = "Short — in play";
        detail = `Below VWAP and below the opening range with a score of ${score}. The idea is wrong if price climbs back over ₹${fx(now.stop)}.`;
        tradePlan = now;
      }
    } else {
      state = "wait-short";
      headline = `Wait — short only below ₹${fx(shortTrigger)}`;
      detail = `The tape leans down (score ${score}) but price has not broken the opening-range low${last >= vwap ? " and is still above VWAP" : ""}. No trigger, no trade.`;
      tradePlan = plan("short", shortTrigger, wrongShort, "only if it trades there");
    }
  }

  /* ----------------------------------------- reasons to stand down anyway */
  /** @type {Record<string, string>} */ const HEAD = { wide: "No fresh trade: the stop would be too far", late: "No fresh trade: too little of the day is left", quiet: "No day trade: this stock moves too little" };
  // 31 Dec 2026: the two triggers are an offer only while a trade from them could pay with the nearest sound stop. The Watchlist and the
  // Desk went on saying "long above, short below" for hours after the plan rule had stopped taking either
  const least = /** @type {[string, number][]} */ ([["long", longTrigger], ["short", shortTrigger]]).map(([side, entry]) => PLAN.planOf({ side, entry, atr, min: Math.max(nowMin, PLAN.NEXT), reach }));
  const shut = least.every((p) => p && !p.ok) ? /** @type {NonNullable<typeof least[number]>} */ (least[0]).why : null;
  const block = (/** @type {string} */ why, /** @type {string} */ text) => {
    state = "no-trade";
    headline = why;
    detail = text;
  };
  const leaning = bias === "none" ? "" : ` The tape leans ${bias} (score ${score}).`;

  const tradedAt = tradeTime(quote.time);
  const quoteAgeSec = tradedAt ? Math.max(0, Math.round((nowMs - tradedAt) / 1000)) : null;
  // 1 Jan 2027 (a made-up day with faults): a live price over candles that had stopped was still "in play" on a close of half an hour before
  const lastStart = barStart(lastBar.t);
  const barsLate = lastStart === null ? null : (nowMs - (lastStart + 300000)) / 60000;
  const upRoom = circuit && num(circuit.upper) ? pct(circuit.upper, last) : null;
  const downRoom = circuit && num(circuit.lower) ? pct(last, circuit.lower) : null;

  if (session.phase === "opening") {
    block("No trade yet — the opening range is forming", `${PHASES.opening.note}${leaning}`);
  } else if (!rangeSet) {
    block("No trade — too few bars today", "Fewer than three 5-minute bars have printed, so there is no opening range to trade against.");
  } else if (quoteAgeSec !== null && quoteAgeSec > 300) {
    block("No trade — the last trade is old", `The last trade was ${Math.round(quoteAgeSec / 60)} minutes ago. Either the stock is too thinly traded for a day trade, or the feed is delayed.`);
  } else if (upRoom !== null && upRoom <= 0.15) {
    block("No trade — at the upper circuit", `Price is at its upper circuit (₹${fx(/** @type {Circuit} */ (circuit).upper)}). There are no sellers to buy from, and a short cannot be covered if it stays locked.`);
  } else if (downRoom !== null && downRoom <= 0.15) {
    block("No trade — at the lower circuit", `Price is at its lower circuit (₹${fx(/** @type {Circuit} */ (circuit).lower)}). There are no buyers to sell to; a long cannot exit while it stays locked.`);
  } else if ((state === "long" || state === "wait-long") && upRoom !== null && upRoom < 1.5) {
    block("No long — too close to the upper circuit", `Only ${upRoom.toFixed(2)}% of room to the upper circuit (₹${fx(/** @type {Circuit} */ (circuit).upper)}): the reward is capped.${leaning}`);
  } else if ((state === "short" || state === "wait-short") && downRoom !== null && downRoom < 1.5) {
    block("No short — too close to the lower circuit", `Only ${downRoom.toFixed(2)}% above the lower circuit (₹${fx(/** @type {Circuit} */ (circuit).lower)}): the reward is capped and a lock would trap the short.${leaning}`);
  } else if (!session.entries) {
    const open = state === "long" || state === "short";
    block(
      session.phase === "squareoff" ? "No trade — square-off window" : "No fresh entries — last hour",
      `${PHASES[session.phase].note}${leaning}${open ? ` If you are already ${state}, your stop is ₹${fx(/** @type {Plan} */ (tradePlan).stop)}.` : ""}`
    );
  } else if (barsLate !== null && barsLate >= 15) {
    block("No trade: the 5-minute candles have stopped", `The last candle ended ${Math.round(barsLate)} minutes ago while the price is live, so a break cannot be confirmed. It clears by itself when the candles are back.`);
  } else if (tradePlan && tradePlan.no) {
    // 30 Dec 2026: on 19,001 calls the ones whose target no longer paid for the risk lost 0.09% each after charges, the others 0.05% (docs 52)
    block(HEAD[tradePlan.no], `${PLAN.whyNot({ why: tradePlan.no })}${leaning}`);
  } else if (shut) block(HEAD[shut], `${PLAN.whyNot({ why: shut })}${leaning}`);
  if (state === "no-trade") tradePlan = null;

  /* ------------------------------------------------------- early warnings */
  // The first signs that a move is changing character. They never start a trade — an entry
  // still needs the confirmation above — but they are what to know first when you are in one,
  // and a reason to wait when you are not. Fast to warn, slow to commit.
  /** @type {{ id: string, against: string, text: string }[]} */ const early = [];
  const warn = (/** @type {string} */ id, /** @type {string} */ against, /** @type {string} */ text) => early.push({ id, against, text });
  if (rangeSet) {
    if (dayHigh > orHigh + 0.1 * atr && last < orHigh && last < vwap) {
      warn("failed-breakout", "long", `Broke above the opening range (as far as ₹${fx(dayHigh)}) and is back inside it, under VWAP: a failed breakout. Buyers who chased it are trapped.`);
    }
    if (dayLow < orLow - 0.1 * atr && last > orLow && last > vwap) {
      warn("failed-breakdown", "short", `Broke below the opening range (as far as ₹${fx(dayLow)}) and is back inside it, above VWAP: a failed breakdown. Sellers who chased it are trapped.`);
    }
  }
  if (closed.length >= 8) {
    const sw = I.swings(closed, 2);
    const lows = sw.lows.slice(-2);
    const highs = sw.highs.slice(-2);
    if (lows.length === 2 && lows[1].price > lows[0].price && last < lows[1].price) {
      warn("structure-down", "long", `Fell through the last 5-minute swing low (₹${fx(lows[1].price)}): the run of higher lows is broken.`);
    }
    if (highs.length === 2 && highs[1].price < highs[0].price && last > highs[1].price) {
      warn("structure-up", "short", `Rose through the last 5-minute swing high (₹${fx(highs[1].price)}): the run of lower highs is broken.`);
    }
    if (rsiSeries) {
      // a new extreme made on weaker momentum than the one before it
      const at = (/** @type {{ i: number, price: number, t: string }} */ s) => rsiSeries[prior.length + s.i];
      const recent = (/** @type {{ i: number, price: number, t: string }} */ s) => closed.length - 1 - s.i <= 6;
      if (highs.length === 2 && highs[1].price > highs[0].price && recent(highs[1]) && num(at(highs[0])) && num(at(highs[1])) && at(highs[1]) < at(highs[0]) - 3 && last < highs[1].price) {
        warn("divergence-down", "long", `The latest high (₹${fx(highs[1].price)}) came on weaker momentum than the one before it (5-minute RSI ${Math.round(at(highs[1]))} against ${Math.round(at(highs[0]))}): the push is tiring.`);
      }
      if (lows.length === 2 && lows[1].price < lows[0].price && recent(lows[1]) && num(at(lows[0])) && num(at(lows[1])) && at(lows[1]) > at(lows[0]) + 3 && last > lows[1].price) {
        warn("divergence-up", "short", `The latest low (₹${fx(lows[1].price)}) came on weaker selling than the one before it (5-minute RSI ${Math.round(at(lows[1]))} against ${Math.round(at(lows[0]))}): the selling is tiring.`);
      }
    }
  }
  if (micro && num(micro.d60)) {
    // a whole day's normal range is one ATR; a tenth of that in a minute is a rush
    const speed = micro.d60 / atr;
    if (speed <= -0.12) warn("tape-down", "long", `Dropping fast: ${fx(micro.d60)} in the last minute — ${Math.round(-speed * 100)}% of a normal day's range in sixty seconds.`);
    if (speed >= 0.12) warn("tape-up", "short", `Rising fast: +${fx(micro.d60)} in the last minute — ${Math.round(speed * 100)}% of a normal day's range in sixty seconds.`);
  }
  if (micro && micro.flow && num(micro.flow.pressure)) {
    // the order book and the last minute of trades, from the live stream
    const fp = micro.flow.pressure;
    if (fp <= -50) warn("book-down", "long", `The order book has tilted to sellers (pressure ${fp}): more is offered than bid near the price, and recent volume has been hitting the bid.`);
    if (fp >= 50) warn("book-up", "short", `The order book has tilted to buyers (pressure +${fp}): more is bid than offered near the price, and recent volume has been lifting the offer.`);
  }
  if (fast && fast.available && num(fast.m5Pct)) {
    // the 1-minute tape turns before the 5-minute view does. Three things must agree before it
    // is called a turn: the averages, the swing structure, and the last five minutes.
    if (fast.trend === "down" && /lower highs/.test(/** @type {string} */ (fast.structure)) && fast.m5Pct < 0) {
      warn("fast-down", "long", `The 1-minute tape has turned down: ${fast.structure}, ${fast.m5Pct.toFixed(2)}% in five minutes, and price is under its 9- and 21-minute averages.`);
    }
    if (fast.trend === "up" && /higher lows/.test(/** @type {string} */ (fast.structure)) && fast.m5Pct > 0) {
      warn("fast-up", "short", `The 1-minute tape has turned up: ${fast.structure}, +${fast.m5Pct.toFixed(2)}% in five minutes, and price is over its 9- and 21-minute averages.`);
    }
  }
  if (rangeSet && bars.length >= 6 && Math.abs(vwapDist) <= 0.06) {
    warn("vwap-test", "either", `Sitting on VWAP (₹${fx(vwap)}): the day's fair price is being tested, and whichever side wins it usually sets the next move.`);
  }
  const mySide = state === "long" || state === "wait-long" ? "long" : state === "short" || state === "wait-short" ? "short" : null;
  const threats = mySide ? early.filter((e) => e.against === mySide) : [];
  const weakening = (state === "long" || state === "short") && threats.length > 0;
  if (weakening) detail += ` Early warning: ${threats[0].text}`;

  /* ------------------------------------------------------------- context */
  if (rangeUsedPct >= 150) notes.push(`Today's range is already ${rangeUsedPct}% of a normal day. Moves this stretched often stall or reverse — late entries have less room.`);
  if (num(rsi5) && rsi5 >= 78 && (state === "long" || state === "wait-long")) notes.push(`5-minute RSI is ${Math.round(rsi5)}: short-term overbought. A pause or dip is common before the next push.`);
  if (num(rsi5) && rsi5 <= 22 && (state === "short" || state === "wait-short")) notes.push(`5-minute RSI is ${Math.round(rsi5)}: short-term oversold. A bounce is common before the next leg down.`);
  const against = (bias === "long" && dailyDirection === "bearish") || (bias === "short" && dailyDirection === "bullish");
  const withTrend = (bias === "long" && dailyDirection === "bullish") || (bias === "short" && dailyDirection === "bearish");
  if (against) notes.push(`This is against the daily trend (${dailyDirection}). Counter-trend day trades fail more often: smaller size, quicker exit.`);
  if (num(volumePace) && volumePace < 0.6 && Number(session.elapsedPct) >= 20) notes.push(`Volume is running at ${volumePace.toFixed(1)}× its usual pace. Moves on thin volume are easier to reverse.`);
  const gapPct = pct(dayOpen, prevClose);
  if (num(gapPct) && Math.abs(gapPct) >= 2) {
    const held = gapPct > 0 ? last >= dayOpen : last <= dayOpen;
    notes.push(`Opened with a ${gapPct > 0 ? "+" : ""}${gapPct.toFixed(1)}% gap and is ${held ? "holding it" : "giving it back"} (${fromOpen >= 0 ? "+" : ""}${fx(fromOpen)} since the open).`);
  }
  if (market && market.tide && num(market.tide.score)) {
    if (bias === "long" && market.tide.score <= -50) notes.push(`The market is falling — ${market.tide.summary} A long here swims against it: it has to be clearly stronger than the index, and deserves smaller size.`);
    if (bias === "short" && market.tide.score >= 50) notes.push(`The market is rising — ${market.tide.summary} A short here swims against it: smaller size, quicker exit.`);
  }
  if (market && market.vix && num(market.vix.changePct) && market.vix.changePct >= 7) notes.push(`India VIX is up ${market.vix.changePct.toFixed(1)}% today: swings are wider than usual, so a stop at the normal distance is hit more easily.`);
  if (market && market.world && market.world.mood) {
    const w = market.world;
    if ((bias === "long" && w.mood === "risk_off") || (bias === "short" && w.mood === "risk_on")) {
      notes.push(`World cues at ${w.time} read ${w.mood === "risk_off" ? "risk-off" : "risk-on"} (${w.headline}) — against this ${bias}. That brief comes from a web search, so treat it as background, not as a signal.`);
    }
  }
  if (state === "short" || state === "wait-short") notes.push("A short in the cash market is intraday-only (MIS): it must be bought back before the square-off.");
  if (session.minutesToCutoff !== null && session.minutesToCutoff > 0 && session.minutesToCutoff <= 30) notes.push(`${session.minutesToCutoff} minutes left before the 2:45 PM cut-off for new entries.`);

  return {
    available: true,
    session,
    state,
    side: state === "long" || state === "wait-long" ? "long" : state === "short" || state === "wait-short" ? "short" : "none",
    headline,
    detail,
    score,
    tapeScore,
    marketAdj,
    marketFactors,
    threshold,
    bias,
    withDaily: withTrend ? "with" : against ? "against" : "neutral",
    factors,
    early,
    weakening,
    tapeSpeed: micro ? { last30s: r2(micro.d30), last60s: r2(micro.d60), last3min: r2(micro.d180) } : null,
    fast: fast && fast.available ? fast : null,
    plan: tradePlan,
    triggers: { long: r2(longTrigger), short: r2(shortTrigger), rangeSet, closedAbove, closedBelow, shut },
    circuit: circuit && (num(circuit.upper) || num(circuit.lower)) ? { upper: r2(circuit.upper), lower: r2(circuit.lower) } : null,
    movement: {
      last: r2(last),
      changePct: r2(pct(last, prevClose)),
      gapPct: r2(gapPct),
      fromOpenPct: r2(pct(last, dayOpen)),
      open: r2(dayOpen),
      vwap: r2(vwap),
      vsVwapPct: r2(vwapDist),
      dayHigh: r2(dayHigh),
      dayLow: r2(dayLow),
      dayPosPct: Math.round(dayPos * 100),
      rangeUsedPct,
      atr: r2(atr),
      m15Pct: r2(pct(last, ref15)),
      m30Pct: r2(pct(last, ref30)),
      orHigh: r2(orHigh),
      orLow: r2(orLow),
      orSet: rangeSet, // false from 9:15 to 9:30: the range is still forming, not yet a level
      rsi5: r1(rsi5),
      volume,
      volumePace: r2(volumePace),
      volumeSurge: r2(surge),
      bars: bars.length,
      lastBarAt: lastBar.t,
      quoteAgeSec,
    },
    notes,
  };
}

module.exports = { liveCall, sessionAt, phaseTable, tradeTime, buildTape, fastRead, barStart, openingRange, PHASES };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./service").MarketService>} MarketService */
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {import("../types/market").DayBar} DayBar */
/** @typedef {import("./indicators").PivotsOut} PivotsOut */
/** @typedef {import("./kite").HistoricalRow} HistoricalRow */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof buildTape>>["bars"]>[number]} TapeBar */
/** @typedef {NonNullable<ReturnType<typeof buildTape>> & { today?: boolean, step?: number, forming?: boolean }} TapeOut */
/** @typedef {NonNullable<ReturnType<typeof fastRead>>} FastReadOut */
/** @typedef {NonNullable<ReturnType<typeof sessionAt>> & { minutesToEntryCutOff?: number }} SessionAtOut */
/** @typedef {{ last: number, open: number, high: number, low: number, prevClose: number, volume: number, upperCircuit?: number | null, lowerCircuit?: number | null, time?: string | null, avgPrice?: number, token?: number, change?: number, changePct?: number, buyQty?: number | null, sellQty?: number | null, oi?: number | null, oiHigh?: null, oiLow?: null, depth?: { b: number[][], a: number[][] } | null, asOf?: string }} Quote */
/** @typedef {{ t?: string, o: number, h: number, l: number, c: number, v: number, date?: string, wk?: string, mo?: string, bars?: Bar[] }} Done */
/** @typedef {{ upper: number, lower: number, toUpperPct: number, toLowerPct: number, positionPct: number }} Circuit */
/** @typedef {{ name: string, reading: string, pts: number, max: number }} Factor */
/** @typedef {{ symbol?: string | null, bars: DayBar[] | null, prior?: DayBar[], quote: Quote | null, atr: number, done: Done, pivots?: PivotsOut, circuit?: Circuit | null, nowMs: number, dailyDirection?: string, avgVolume?: number | null, market?: MarketBits | null, micro?: Micro | null, fast?: FastReadOut | null, reach?: number | null }} LiveCallArgs */
/** @typedef {{ available: boolean, bars?: number, trend?: string, ema9?: number | null, ema21?: number | null, rsi?: number | null, m1Pct?: number | null, m5Pct?: number | null, m15Pct?: number | null, structure?: string, swingLow?: number | null, swingHigh?: number | null, volumeSurge?: number | null, summary?: string, reason?: string }} FastReadResult */
/** @typedef {{ available: boolean, circuit?: { upper?: number | null, lower?: number | null } | null, session: SessionAtOut, state?: string, side?: string, headline?: string, detail?: string, score?: number, tapeScore?: number, marketAdj?: number, marketFactors?: Factor[], threshold?: number, bias?: string, withDaily?: string, factors?: Factor[], early?: { id: string, against: string, text: string }[], weakening?: boolean, tapeSpeed?: { last30s: number | null, last60s: number | null, last3min: number | null } | null, fast?: FastReadOut | null, plan?: Plan | null, triggers?: Triggers, movement?: Movement, notes?: string[], reason?: string }} LiveCallResult */
/** @typedef {{ side: string, entry: number, entryNote: string, stop: number | null, riskPerShare: number, riskPct: number, costR: number, no: string | null, targets: { label: string, price: number, rr: number | null }[], clipped: boolean, nextLevels: { label: string, price: number | null }[] }} Plan */
/** @typedef {{ long: number | null, short: number | null, rangeSet: boolean, closedAbove: boolean, closedBelow: boolean, shut: string | null }} Triggers */
/** @typedef {{ last: number, changePct: number | null, gapPct: number | null, fromOpenPct: number | null, open: number | null, vwap: number | null, vsVwapPct: number | null, dayHigh: number | null, dayLow: number | null, dayPosPct: number | null, rangeUsedPct: number | null, atr: number | null, m15Pct: number | null, m30Pct: number | null, orHigh: number | null, orLow: number | null, orSet: boolean, rsi5: number | null, volume: number, volumePace: number | null, volumeSurge: number | null, bars: number, lastBarAt: string, quoteAgeSec: number | null }} Movement */
/** @typedef {{ d30?: number | null, d60?: number | null, d180?: number | null, flow?: { pressure?: number | null } | null }} Micro */
/** @typedef {{ tide?: { score?: number, label?: string, summary?: string } | null, nifty?: { fromOpenPct?: number | null } | null, vix?: { changePct?: number | null } | null, world?: import("../types/records").Stored }} MarketBits */
