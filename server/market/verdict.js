"use strict";
// The "desk verdict": one mechanical reading for a stock, built from three time
// frames, with concrete levels for a swing plan and an intraday plan.
//
// What this is — and is not
//   • It is a fixed set of rules applied the same way every time: weekly trend,
//     daily technical score, and (when the market is live) the intraday picture.
//   • It always shows what argues AGAINST its own conclusion, and the price at
//     which the conclusion stops being valid.
//   • It cannot be "never wrong". Markets gap, news arrives, and rules that work
//     for months stop working. Conviction here means "how much the evidence
//     agrees", not "how likely this is to make money".
//
// Sides
//   swing     long only (delivery). A bearish verdict means stay out / exit.
//   intraday  long or short. In the NSE cash segment a short must be closed the
//             same day (MIS); carrying a short needs futures or options.

const I = require("./indicators");
const { liveCall, openingRange } = require("./intraday");
const { withStanding } = require("./standing");
const { BUILT_IN } = require("./callproof");
const WALL = require("./wall");
const SURE = require("./sure");
const PLAN = require("./planner");
const { pictureOf } = require("./picture");
const { isTradingDay } = require("./nse-holidays");
const { longTermView, toWeekly, weekStart } = require("./longterm");

const { num, r2, clamp, with2 } = require("../figures");
/** The exchange trades at this moment: a trading day by NSE's list, 9:15 AM to 3:30 PM. */
const tradingAt = (/** @type {number} */ ms) => {
  const d = new Date(ms + 5.5 * 3600000);
  const min = d.getUTCHours() * 60 + d.getUTCMinutes();
  return min >= 555 && min < 930 && isTradingDay(d.toISOString().slice(0, 10));
};
/** A trading day, before the 9:15 AM open: the session ahead is today's. */
const opensToday = (/** @type {number} */ ms) => {
  const d = new Date(ms + 5.5 * 3600000);
  return d.getUTCHours() * 60 + d.getUTCMinutes() < 555 && isTradingDay(d.toISOString().slice(0, 10));
};
const { bandTick, onBand } = require("./ticks"); // the step of the stock's price band (28 Dec 2026; it was 5 paise for every stock)
const tick = onBand;
const pctOf = (/** @type {number | null | undefined} */ a, /** @type {number} */ b) => (num(a) && num(b) && b !== 0 ? r2(((a - b) / b) * 100) : null);
/** A price inside a sentence: always two decimals. */
const fx = (/** @type {number | null} */ x) => (num(x) ? with2(x) : "—");
/** The daily score must itself be at least this far from zero before any direction is called. */
const DAILY_MIN = 15;

/* ---------------------------------------------------------- time frames */

const frame = (/** @type {string} */ name, /** @type {string | null} */ dir, /** @type {string} */ basis, /** @type {{ ema10?: number | null, ema30?: number | null, weak?: boolean }} */ extra = {}) => ({
  name,
  dir, // "up" | "down" | "sideways" | null (not enough data)
  label: dir === "up" ? "Up" : dir === "down" ? "Down" : dir === "sideways" ? "Sideways" : "Not enough data",
  basis,
  ...extra,
});

function weeklyTrend(/** @type {DayBar[]} */ candles) {
  const wk = toWeekly(candles);
  if (wk.length < 32) return frame("Weekly", null, `Only ${wk.length} weekly bars — 32 are needed.`);
  const closes = wk.map((w) => w.c);
  const e10 = I.ema(closes, 10);
  const e30 = I.ema(closes, 30);
  const i = wk.length - 1;
  const c = closes[i];
  const up = c > e30[i] && e10[i] > e30[i];
  const down = c < e30[i] && e10[i] < e30[i];
  return frame("Weekly", up ? "up" : down ? "down" : "sideways", `Close ${fx(c)} vs 30-week EMA ${fx(e30[i])}; 10-week EMA ${fx(e10[i])}`, {
    ema10: r2(e10[i]),
    ema30: r2(e30[i]),
  });
}

function dailyTrend(/** @type {Shape} */ a) {
  const ma = a.levels.movingAverages;
  const c = a.price.last;
  if (!num(ma.ema50) || !num(ma.ema20)) return frame("Daily", null, "Fewer than 50 daily bars.");
  const up = c > ma.ema50 && ma.ema20 > ma.ema50;
  const down = c < ma.ema50 && ma.ema20 < ma.ema50;
  const adx = a.indicators.adx;
  const weak = num(adx) && adx < 18;
  return frame("Daily", up ? "up" : down ? "down" : "sideways", `Close ${fx(c)} vs 50 EMA ${fx(ma.ema50)}; 20 EMA ${fx(ma.ema20)}; ADX ${num(adx) ? adx : "—"}${weak ? " (no real trend)" : ""}`, { weak });
}

/** Today's 5-minute bars: VWAP, the first-15-minute range, and short moving averages. */
function intradayPicture(/** @type {DayBar[] | null} */ bars, /** @type {number} */ last, /** @type {number | null} */ avgPrice = null) {
  if (!Array.isArray(bars) || bars.length < 4) return null;
  const v = I.vwap(bars);
  // ONE VWAP on every page (27 Dec 2026): the exchange's own average traded price when the quote carries it — the live
  // call already used it, while the ladder showed the 5-minute approximation, so two values could stand side by side
  const vwap = num(avgPrice) && avgPrice > 0 ? avgPrice : v[v.length - 1];
  // the opening range by the clock, and a level only once it is complete (after 9:30)
  const opened = openingRange(bars);
  const orHigh = opened.high;
  const orLow = opened.low;
  const closes = bars.map((b) => b.c);
  const px = num(last) ? last : closes[closes.length - 1];
  let pts = 0;
  /** @type {string[]} */ const why = [];
  if (num(vwap)) {
    pts += px > vwap ? 1 : px < vwap ? -1 : 0;
    why.push(`price ${px > vwap ? "above" : "below"} VWAP ${fx(vwap)}`);
  }
  if (px > Number(orHigh)) {
    pts += 1;
    why.push(`above the opening range (${fx(/** @type {number} */ (orHigh))})`);
  } else if (px < Number(orLow)) {
    pts -= 1;
    why.push(`below the opening range (${fx(/** @type {number} */ (orLow))})`);
  } else why.push(`inside the opening range (${fx(/** @type {number} */ (orLow))}–${fx(/** @type {number} */ (orHigh))})`);
  if (closes.length >= 21) {
    const e9 = I.ema(closes, 9);
    const e21 = I.ema(closes, 21);
    const k = closes.length - 1;
    pts += e9[k] > e21[k] ? 1 : e9[k] < e21[k] ? -1 : 0;
    why.push(`5-min 9 EMA ${e9[k] > e21[k] ? "above" : "below"} 21 EMA`);
  }
  return {
    dir: pts >= 2 ? "up" : pts <= -2 ? "down" : "sideways",
    basis: why.join("; "),
    vwap: r2(vwap),
    orHigh: r2(orHigh),
    orLow: r2(orLow),
    orSet: opened.set,
    dayHigh: r2(Math.max(...bars.map((b) => b.h))),
    dayLow: r2(Math.min(...bars.map((b) => b.l))),
    bars: bars.length,
  };
}

/* ------------------------------------------------------------- verdict */

const dirScore = (/** @type {string} */ d) => (d === "up" ? 100 : d === "down" ? -100 : 0);
const want = (/** @type {string} */ direction) => (direction === "bullish" ? "up" : direction === "bearish" ? "down" : "sideways");

/**
 * @param analysis      output of analyze() for the daily bars
 * @param candles       the daily bars (oldest first)
 * @param quote         live quote or null: { last, open, high, low, prevClose, upperCircuit, lowerCircuit, … }
 * @param intradayBars  today's 5-minute bars or null
 * @param inProgress    true when the newest daily bar is today's unfinished one
 * @param stale         true when the daily data could not be refreshed
 * @param priorBars     earlier days' 5-minute bars (warm-up for the intraday averages)
 * @param nowMs         the clock; without it there is no live intraday call
 * @returns {BuildVerdictResult}
 */
function buildVerdict(/** @type {BuildVerdictArgs} */ { analysis: a, candles, quote = null, symbol = null, intradayBars = null, inProgress = false, stale = false, priorBars = [], nowMs = null, market = null, micro = null, fast = null, raceTable = undefined, touchScale = 1, sureScale = 1, trust = undefined }) {
  if (!a || !a.enoughData) return { available: false, reason: (a && /** @type {{ message?: string }} */ (a).message) || "Not enough price history for a verdict." };

  const n = candles.length;
  // the last COMPLETED session: yesterday while today's bar is still forming
  const done = inProgress && n >= 2 ? candles[n - 2] : candles[n - 1];
  const live = Boolean(quote && num(quote.last));
  const last = live ? /** @type {Price} */ (quote).last : a.price.last;
  const atr = a.levels.atr ? a.levels.atr.value : null;
  if (!num(atr) || atr <= 0 || !num(last) || last <= 0) return { available: false, reason: "Volatility could not be measured for this stock yet." };

  // Sanity: a live price far from the saved history means the history is wrong for
  // today (a split, bonus or demerger re-bases every past price). Levels built on
  // it would be nonsense, so no verdict is better than a confident wrong one.
  const lastClose = candles[n - 1].c;
  if (live && Math.abs(last / lastClose - 1) > 0.3) {
    return {
      available: false,
      reason: `The live price (${fx(last)}) is ${Math.round(Math.abs(last / lastClose - 1) * 100)}% away from the last close in the saved history (${fx(lastClose)}). That usually means a split, bonus or other corporate action. No verdict until the price history has been refreshed and agrees.`,
    };
  }

  // 1 Jan 2027: a candle that reaches past the exchange's own high or low of the day is a bad print; it moved the target by 1.5%
  if (intradayBars && quote && num(quote.high) && num(quote.low) && quote.low > 0) {
    const top = Math.max(quote.high, last) * 1.005;
    const floor = Math.min(quote.low, last) * 0.995;
    if (intradayBars.some((b) => b.h > top || b.l < floor)) intradayBars = intradayBars.map((b) => (b.h > top || b.l < floor ? { ...b, h: Math.min(b.h, Math.max(top / 1.005, b.o, b.c)), l: Math.max(b.l, Math.min(floor / 0.995, b.o, b.c)) } : b));
  }

  /* ---- 1. the three time frames */
  const weekly = weeklyTrend(candles);
  const daily = dailyTrend(a);
  const pic = intradayPicture(intradayBars, last, quote && num(quote.avgPrice) ? quote.avgPrice : null);
  const intraday = pic ? frame("Intraday (5 min)", pic.dir, pic.basis) : frame("Intraday (5 min)", null, "No live intraday bars — the market is closed or data is not connected.");

  /* ---- 2. one number, then one word */
  const parts = [{ w: 0.5, v: a.score.value }];
  if (weekly.dir) parts.push({ w: 0.3, v: dirScore(weekly.dir) });
  if (intraday.dir) parts.push({ w: 0.2, v: dirScore(intraday.dir) });
  const composite = Math.round(parts.reduce((s, p) => s + p.w * p.v, 0) / parts.reduce((s, p) => s + p.w, 0));
  let direction = composite >= 25 ? "bullish" : composite <= -25 ? "bearish" : "neutral";
  // The daily chart is what gets traded. A higher or lower time frame can strengthen
  // or weaken its reading, but can never create a direction the daily chart lacks.
  let lean = "";
  if ((direction === "bullish" && a.score.value < DAILY_MIN) || (direction === "bearish" && a.score.value > -DAILY_MIN)) {
    lean = direction;
    direction = "neutral";
  }

  /* ---- 3. what argues against it */
  /** @type {string[]} */ const against = [];
  const frames = [weekly, daily, intraday].filter((f) => f.dir);
  let conviction = Math.abs(composite);
  if (direction !== "neutral") {
    const opposite = direction === "bullish" ? "down" : "up";
    const opposing = frames.filter((f) => f.dir === opposite);
    opposing.forEach((f) => against.push(`${f.name} trend is ${f.label.toLowerCase()} — it disagrees with the ${direction} reading.`));
    conviction += frames.length >= 2 && frames.every((f) => f.dir === want(direction)) ? 15 : 0;
    conviction -= 15 * opposing.length;
  }
  const adx = a.indicators.adx;
  if (num(adx) && adx < 18) {
    conviction -= 10;
    against.push(`ADX is ${adx}: the daily chart has no real trend, so breakouts and trend signals fail more often.`);
  }
  const rsi = a.indicators.rsi14;
  if (direction === "bullish" && num(rsi) && rsi >= 72) against.push(`RSI is ${rsi} — already overbought. Late entries usually need a wide stop.`);
  if (direction === "bearish" && num(rsi) && rsi <= 28) against.push(`RSI is ${rsi} — already oversold. A snap-back rally is common from here.`);
  const res1 = a.levels.resistances.find((/** @type {LevelsResistance} */ r) => r.price > last);
  const sup1 = a.levels.supports.find((/** @type {LevelsSupport} */ s) => s.price < last);
  if (direction === "bullish" && res1 && res1.price - last < atr) against.push(`Resistance at ${fx(res1.price)} is less than one day's range (ATR ${fx(atr)}) above the price.`);
  if (direction === "bearish" && sup1 && last - sup1.price < atr) against.push(`Support at ${fx(sup1.price)} is less than one day's range below the price.`);
  if (num(a.liquidity.avgTurnoverCr) && a.liquidity.avgTurnoverCr < 5) against.push(`Thin trading (about ₹${a.liquidity.avgTurnoverCr} crore a day): entries and exits can slip.`);
  if (stale) {
    conviction -= 20;
    against.push("The price history could not be refreshed — this is based on saved data.");
  }
  if (inProgress) against.push("Today's daily bar is unfinished; the daily reading can change before the close.");
  if (!live) against.push("No live quote: levels are measured from the last close, not the current price.");
  if (live && num(/** @type {NonNullable<typeof quote>} */ (quote).prevClose) && /** @type {NonNullable<typeof quote>} */ (quote).prevClose > 0) {
    // the exchange's previous close should be one of the last two closes in the history
    const near = (/** @type {number} */ x) => Math.abs(/** @type {NonNullable<typeof quote>} */ (quote).prevClose / x - 1) < 0.01;
    if (!near(lastClose) && !(n >= 2 && near(candles[n - 2].c))) {
      conviction -= 15;
      against.push(`The exchange's previous close (${fx(/** @type {NonNullable<typeof quote>} */ (quote).prevClose)}) does not match the saved price history (${fx(done.c)}). Prices may have been re-based by a corporate action, or a session is missing — treat every level here with suspicion.`);
    }
  }

  /* ---- 4. circuit limits */
  const circuit = live && num(/** @type {NonNullable<typeof quote>} */ (quote).upperCircuit) && num(/** @type {NonNullable<typeof quote>} */ (quote).lowerCircuit) && Number(/** @type {NonNullable<typeof quote>} */ (quote).upperCircuit) > Number(/** @type {NonNullable<typeof quote>} */ (quote).lowerCircuit)
    ? {
        upper: r2(/** @type {NonNullable<typeof quote>} */ (quote).upperCircuit),
        lower: r2(/** @type {NonNullable<typeof quote>} */ (quote).lowerCircuit),
        toUpperPct: pctOf(/** @type {NonNullable<typeof quote>} */ (quote).upperCircuit, last),
        toLowerPct: pctOf(/** @type {NonNullable<typeof quote>} */ (quote).lowerCircuit, last),
        positionPct: r2(((last - Number(/** @type {NonNullable<typeof quote>} */ (quote).lowerCircuit)) / (Number(/** @type {NonNullable<typeof quote>} */ (quote).upperCircuit) - Number(/** @type {NonNullable<typeof quote>} */ (quote).lowerCircuit))) * 100),
      }
    : null;
  if (circuit && circuit.toUpperPct !== null && circuit.toUpperPct < 2) {
    conviction -= 10;
    against.push(`Only ${circuit.toUpperPct}% below the upper circuit (${circuit.upper}). Buyers have little room, and a short can be trapped if it locks.`);
  }
  if (circuit && circuit.toLowerPct !== null && circuit.toLowerPct > -2) {
    conviction -= 10;
    against.push(`Only ${Math.abs(circuit.toLowerPct)}% above the lower circuit (${circuit.lower}). If it locks there, sellers cannot exit.`);
  }
  // no direction, no conviction: a half-full meter beside "Neutral" would only mislead
  conviction = direction === "neutral" ? 0 : Math.round(clamp(conviction, 0, 100));
  const convictionLabel = direction === "neutral" ? "No edge" : conviction >= 65 ? "High" : conviction >= 40 ? "Medium" : "Low";

  /* ---- 5. pivots from the last completed session */
  const pv = I.pivots(done);

  /* ---- 6. swing plan (delivery, long only) */
  const active = a.setups.find((/** @type {SetupsTodayRow} */ s) => s.triggered && s.plan);
  const ma = a.levels.movingAverages;
  let swing;
  if (direction === "bullish") {
    /** @type {number | undefined} */ let entry;
    let stop;
    let basis;
    if (active) {
      entry = /** @type {NonNullable<typeof active.plan>} */ (active.plan).entryRef;
      stop = /** @type {NonNullable<typeof active.plan>} */ (active.plan).stop;
      basis = `Setup active: ${active.name}. ${/** @type {NonNullable<typeof active.plan>} */ (active.plan).exitRule}`;
    } else {
      entry = tick(Math.max(a.price.high, last) + bandTick(last));
      stop = entry - 1.5 * atr;
      const s = a.levels.supports.find((/** @type {LevelsSupport} */ x) => x.price < Number(entry) - 0.4 * atr && x.price > Number(entry) - 2.5 * atr);
      if (s) stop = s.price - 0.25 * atr;
      stop = tick(stop);
      basis = `No setup has triggered. Strength is confirmed only if price trades above ${fx(entry)} (the latest high); the stop sits ${s ? `just under support at ${fx(s.price)}` : "1.5 ATR below"}.`;
    }
    const risk = entry - stop;
    const resistance = a.levels.resistances.find((/** @type {LevelsResistance} */ r) => r.price > entry);
    const extended = num(ma.ema20) && last - ma.ema20 > atr;
    swing = {
      action: active ? "buy-setup" : "buy-on-trigger",
      headline: active ? `Buy setup is active — ${active.name}` : `Bullish, but wait: buy only above ${fx(entry)}`,
      basis,
      entry: r2(entry),
      stop: r2(stop),
      riskPerShare: r2(risk),
      riskPct: r2((risk / entry) * 100),
      targets: [1, 2, 3].map((m) => ({ r: m, price: r2(entry + m * risk) })),
      firstResistance: resistance ? { price: r2(resistance.price), rewardToRisk: r2((resistance.price - entry) / risk) } : null,
      pullbackZone: extended ? { low: r2(ma.ema20), high: r2(Number(ma.ema20) + 0.5 * atr), note: `Price is ${fx((last - Number(ma.ema20)) / atr)} ATRs above its 20 EMA. A dip into this zone is a lower-risk entry than chasing.` } : null,
      invalidBelow: num(ma.ema50) && ma.ema50 < entry ? r2(ma.ema50) : r2(stop),
      invalidNote: num(ma.ema50) && ma.ema50 < entry ? "A daily close below the 50 EMA ends the bullish case." : "A close below the stop ends the bullish case.",
    };
    if (swing.firstResistance && swing.firstResistance.rewardToRisk < 1.5) {
      against.push(`Reward to first resistance is only ${swing.firstResistance.rewardToRisk}× the risk — thin for a swing trade.`);
    }
  } else if (direction === "bearish") {
    swing = {
      action: "avoid",
      headline: "No fresh longs — stay out or follow your exit rule",
      basis: "The weight of evidence is down. Delivery trades are long-only, so the instruction is to avoid, not to short.",
      holdersExitBelow: sup1 ? r2(sup1.price) : r2(a.indicators.low20),
      holdersNote: sup1 ? `If you hold it: a close below support at ${fx(sup1.price)} is the next warning.` : "If you hold it: a close below the 20-day low is the next warning.",
      improvesAbove: num(ma.ema50) ? r2(ma.ema50) : r2(a.indicators.high20),
      improvesNote: num(ma.ema50) ? "The picture improves only on a daily close back above the 50 EMA." : "The picture improves only above the 20-day high.",
    };
  } else {
    swing = {
      action: "wait",
      headline: "No edge — stand aside",
      basis: lean
        ? `Other time frames lean ${lean}, but the daily chart itself shows no edge (daily score ${a.score.value}). A direction is not called on a flat daily chart. Not trading is a position.`
        : "The time frames do not agree and the score is close to zero. Not trading is a position.",
      bullishAbove: r2(a.indicators.high20),
      bearishBelow: r2(a.indicators.low20),
      note: "A close above the 20-day high or below the 20-day low is what would create a direction.",
    };
  }

  /* ---- 7. intraday plan (long or short, same-day) */
  const usingOpeningRange = Boolean(pic);
  const refHigh = usingOpeningRange ? /** @type {NonNullable<typeof pic>} */ (pic).orHigh : done.h;
  const refLow = usingOpeningRange ? /** @type {NonNullable<typeof pic>} */ (pic).orLow : done.l;
  const longEntry = tick(Number(refHigh) + bandTick(/** @type {number} */ (refHigh)));
  const shortEntry = tick(Number(refLow) - bandTick(/** @type {number} */ (refLow)));
  const half = 0.5 * atr;
  // one side's reach from here today (market/wall.js): the targets and the odds of a plan rest on it; the market's own
  // state is not known here
  const barsToday = intradayBars || [];
  const minNow = num(nowMs) ? Math.floor(((nowMs + 5.5 * 3600000) % 86400000) / 60000) : 0;
  const before = inProgress ? candles.slice(0, -1) : candles;
  const dayOpen = quote && num(quote.open) && quote.open > 0 ? quote.open : barsToday.length ? barsToday[0].o : null;
  const highNow = Math.max(quote && num(quote.high) ? quote.high : 0, last, ...barsToday.map((b) => b.h));
  const lowNow = Math.min(quote && num(quote.low) && quote.low > 0 ? quote.low : Infinity, last, ...barsToday.map((b) => b.l));
  const reachNow =
    live && barsToday.length && num(nowMs)
      ? WALL.reachOf(before, before.length, Number(dayOpen), minNow, {
          date: new Date(nowMs + 5.5 * 3600000).toISOString().slice(0, 10),
          high: highNow,
          low: lowNow,
        })
      : null;

  const capUp = circuit ? Number(circuit.upper) * 0.998 : Infinity;
  const capDown = circuit ? Number(circuit.lower) * 1.002 : -Infinity;
  // 30 Dec 2026: the targets were the pivots, however near: one 0.2 of a day's range away beside a stop 0.5 away paid 0.4 for each 1 risked.
  // They are now where a strong run ends (market/planner.js); the pivots stay on the ladder
  const drawn = (/** @type {string} */ side, /** @type {number} */ entry) => PLAN.planOf({ side, entry, stop: side === "long" ? entry - half : entry + half, atr, min: usingOpeningRange ? Math.max(minNow, PLAN.NEXT) : PLAN.NEXT, reach: usingOpeningRange ? reachNow : null });
  const longPlan = drawn("long", longEntry);
  const shortPlan = drawn("short", shortEntry);
  const longTargets = /** @type {NonNullable<typeof longPlan>} */ (longPlan).targets.filter((x) => x < capUp);
  const shortTargets = /** @type {NonNullable<typeof shortPlan>} */ (shortPlan).targets.filter((x) => x > capDown);
  const longClipped = longTargets.length < /** @type {NonNullable<typeof longPlan>} */ (longPlan).targets.length;
  const shortClipped = shortTargets.length < /** @type {NonNullable<typeof shortPlan>} */ (shortPlan).targets.length;

  const vwapSide = pic && num(pic.vwap) ? (last >= pic.vwap ? "long" : "short") : null;
  let preferred = "either";
  if (direction === "bullish" && vwapSide !== "short") preferred = "long";
  else if (direction === "bearish" && vwapSide !== "long") preferred = "short";

  const intradayPlan = {
    basedOn: usingOpeningRange ? "today's opening range (first 15 minutes)" : `the last completed session (${done.t})`,
    forSession: usingOpeningRange ? "today" : "the next session",
    preferred,
    preferredNote:
      preferred === "long"
        ? "Take only the long trigger; ignore the short side today."
        : preferred === "short"
          ? "Take only the short trigger; ignore the long side. A cash-market short must be closed the same day."
          : "No preferred side: the daily bias and the intraday picture do not line up. If trading the break at all, use smaller size.",
    state: live ? (last > Number(longEntry) ? "above-long" : last < shortEntry ? "below-short" : "between") : "unknown",
    long: {
      entry: /** @type {NonNullable<typeof longPlan>} */ (longPlan).entry,
      stop: /** @type {NonNullable<typeof longPlan>} */ (longPlan).stop,
      riskPerShare: /** @type {NonNullable<typeof longPlan>} */ (longPlan).risk,
      targets: longTargets,
      rr: /** @type {NonNullable<typeof longPlan>} */ (longPlan).rrNet,
      ok: /** @type {NonNullable<typeof longPlan>} */ (longPlan).ok,
      note: !/** @type {NonNullable<typeof longPlan>} */ (longPlan).ok ? PLAN.whyNot(/** @type {Parameters<typeof PLAN.whyNot>[0]} */ (/** @type {unknown} */ (longPlan))) : longClipped ? "Targets beyond the upper circuit were removed." : "",
    },
    short: {
      entry: /** @type {NonNullable<typeof shortPlan>} */ (shortPlan).entry,
      stop: /** @type {NonNullable<typeof shortPlan>} */ (shortPlan).stop,
      riskPerShare: /** @type {NonNullable<typeof shortPlan>} */ (shortPlan).risk,
      targets: shortTargets,
      rr: /** @type {NonNullable<typeof shortPlan>} */ (shortPlan).rrNet,
      ok: /** @type {NonNullable<typeof shortPlan>} */ (shortPlan).ok,
      note: !/** @type {NonNullable<typeof shortPlan>} */ (shortPlan).ok ? PLAN.whyNot(/** @type {Parameters<typeof PLAN.whyNot>[0]} */ (/** @type {unknown} */ (shortPlan))) : shortClipped ? "Targets beyond the lower circuit were removed." : "",
    },
    vwap: pic ? pic.vwap : null,
    stopRule: `Stops are at least half the average daily range (ATR ${fx(atr)}) from the trigger; the first target is where a strong run ends, reached on about one day in seven.`,
  };

  /* ---- 8. how far it has moved, how far it usually moves */
  const dayHigh = live && num(/** @type {NonNullable<typeof quote>} */ (quote).high) ? /** @type {NonNullable<typeof quote>} */ (quote).high : pic ? pic.dayHigh : null;
  const dayLow = live && num(/** @type {NonNullable<typeof quote>} */ (quote).low) ? /** @type {NonNullable<typeof quote>} */ (quote).low : pic ? pic.dayLow : null;
  const movement = {
    atr: r2(atr),
    atrPct: r2((atr / last) * 100),
    expectedLow: r2((live && num(/** @type {NonNullable<typeof quote>} */ (quote).prevClose) ? /** @type {NonNullable<typeof quote>} */ (quote).prevClose : done.c) - atr),
    expectedHigh: r2((live && num(/** @type {NonNullable<typeof quote>} */ (quote).prevClose) ? /** @type {NonNullable<typeof quote>} */ (quote).prevClose : done.c) + atr),
    gapPct: live && num(/** @type {NonNullable<typeof quote>} */ (quote).open) && num(/** @type {NonNullable<typeof quote>} */ (quote).prevClose) ? pctOf(/** @type {NonNullable<typeof quote>} */ (quote).open, /** @type {NonNullable<typeof quote>} */ (quote).prevClose) : null,
    dayHigh: r2(dayHigh),
    dayLow: r2(dayLow),
    rangeUsedPct: num(dayHigh) && num(dayLow) ? Math.round(((dayHigh - dayLow) / atr) * 100) : null,
    relVolume: a.indicators.relVolume,
  };
  if (movement.rangeUsedPct !== null && movement.rangeUsedPct >= 100) {
    against.push(`Today's range is already ${movement.rangeUsedPct}% of a normal day (ATR). Fresh breakouts this late have less room.`);
  }

  /* ---- 9. the ladder: every level, top to bottom */
  /** @type {Rung[]} */ const rungs = [];
  const add = (/** @type {string} */ label, /** @type {number | null} */ price, /** @type {string} */ kind) => {
    if (num(price) && Number(price) > 0) rungs.push({ label, price: /** @type {number} */ (r2(price)), kind, awayPct: pctOf(price, last) });
  };
  if (circuit) {
    add("Upper circuit", circuit.upper, "circuit");
    add("Lower circuit", circuit.lower, "circuit");
  }
  add("R3", pv.r3, "pivot");
  add("R2", pv.r2, "pivot");
  add("R1", pv.r1, "pivot");
  add("Pivot", pv.p, "pivot");
  add("S1", pv.s1, "pivot");
  add("S2", pv.s2, "pivot");
  add("S3", pv.s3, "pivot");
  add("CPR top", pv.cprTop, "pivot");
  add("CPR bottom", pv.cprBottom, "pivot");
  a.levels.resistances.forEach((/** @type {LevelsResistance} */ x) => add(`Resistance (${x.touches}×)`, x.price, "resistance"));
  a.levels.supports.forEach((/** @type {LevelsSupport} */ x) => add(`Support (${x.touches}×)`, x.price, "support"));
  add("52-week high", a.levels.week52.high, "resistance");
  add("52-week low", a.levels.week52.low, "support");
  add("Previous day high", done.h, "ref");
  add("Previous day low", done.l, "ref");
  add("Previous close", done.c, "ref");
  if (num(dayHigh)) add("Day high", dayHigh, "ref");
  if (num(dayLow)) add("Day low", dayLow, "ref");
  if (pic) {
    add("VWAP", /** @type {number} */ (pic.vwap), "ref");
    if (pic.orSet) {
      add("Opening range high", /** @type {number} */ (pic.orHigh), "ref");
      add("Opening range low", /** @type {number} */ (pic.orLow), "ref");
    }
  }
  add("20 EMA", /** @type {number} */ (ma.ema20), "ma");
  add("50 EMA", /** @type {number} */ (ma.ema50), "ma");
  add("200 EMA", /** @type {number} */ (ma.ema200), "ma");
  add(live ? "Last price" : "Last close", last, "price");
  rungs.sort((x, y) => y.price - x.price || (x.kind === "price" ? -1 : 1));

  /* ---- 10. the live intraday call (same-day) and the long-term view (months to years) */
  const completed = inProgress ? candles.slice(0, -1) : candles;
  const vols = completed.slice(-20).map((c) => c.v).filter((x) => num(x) && x > 0);
  const avgVolume = vols.length ? Number(vols.reduce((s, x) => Number(s) + Number(x), 0)) / vols.length : null;
  // 30 Dec 2026: the call says "in play" only while its own record is proven; until then the same reading says "watch only" (market/standing.js)
  /** @type {Day} */ const day = num(nowMs)
    ? /** @type {Day} */ (/** @type {unknown} */ (withStanding(/** @type {Parameters<typeof withStanding>[0]} */ (/** @type {unknown} */ (liveCall(/** @type {Parameters<typeof liveCall>[0]} */ (/** @type {unknown} */ ({ bars: intradayBars, prior: priorBars, quote, atr, done, pivots: pv, circuit, nowMs, dailyDirection: direction, avgVolume, market, micro, fast, reach: reachNow, symbol }))))), /** @type {Parameters<typeof withStanding>[1]} */ (trust || BUILT_IN))))
    : { available: false, reason: "No clock was supplied, so there is no live call.", session: null };
  if (day.available && day.movement && live) {
    day.reach = /** @type {number} */ (reachNow);
    if (Number(day.reach) > 0) day.touchReach = Number(day.reach) * touchScale; // the same as last night's check found it worth, for the chance of a touch
    day.sure = SURE.sureOf({ price: last, prevClose: done.c, open: dayOpen, high: highNow, low: lowNow, reach: reachNow, min: minNow, scale: sureScale }); // what can be said 95 times in 100
  }
  const longTerm = longTermView(candles, /** @type {Parameters<typeof longTermView>[1]} */ (/** @type {unknown} */ (a)), last);
  // the same facts as one clear picture: a sentence, both sides' plans and how often each level is reached (docs 48)
  const { ladder, ...picture } = pictureOf({ day: /** @type {import("./picture").Day} */ (day), next: intradayPlan, frames: [weekly, daily, intraday], ladder: rungs, last, table: raceTable, trust: /** @type {import("./picture").Trust} */ (trust), trading: num(nowMs) && tradingAt(nowMs), opensToday: num(nowMs) && opensToday(nowMs), atr, min: minNow });

  const summary =
    direction === "bullish"
      ? `Bullish${convictionLabel === "Low" ? ", weakly" : ""}. ${swing.headline}.`
      : direction === "bearish"
        ? `Bearish${convictionLabel === "Low" ? ", weakly" : ""}. No delivery longs; shorts are intraday-only in the cash market.`
        : "Neutral. The evidence does not point one way — the disciplined trade is no trade.";

  return {
    available: true,
    direction,
    stance: direction === "bullish" ? "Bullish" : direction === "bearish" ? "Bearish" : "Neutral",
    composite,
    conviction,
    convictionLabel,
    summary,
    live,
    last: r2(last),
    asOf: a.asOf,
    completedSession: done.t,
    frames: [weekly, daily, intraday],
    dailyScore: a.score.value,
    swing,
    intraday: intradayPlan,
    day,
    longTerm,
    circuit,
    movement,
    ladder,
    picture,
    against,
    activeSetups: a.setups.filter((/** @type {SetupsTodayRow} */ s) => s.triggered).map((/** @type {SetupsTodayRow} */ s) => s.name),
    warnings: a.bearish.filter((/** @type {BearishRow} */ b) => b.barsAgo <= 1).map((/** @type {BearishRow} */ b) => b.name),
  };
}

module.exports = { buildVerdict, toWeekly, weekStart, weeklyTrend, intradayPicture };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./service").MarketService>} MarketService */
/** @typedef {import("../types/market").DayBar} DayBar */
/** @typedef {import("./analyze").DrawdownOut} DrawdownOut */
/** @typedef {import("./analyze").LevelsOut} LevelsOut */
/** @typedef {import("./analyze").LevelsResistance} LevelsResistance */
/** @typedef {import("./analyze").LevelsSupport} LevelsSupport */
/** @typedef {import("./analyze").RelativeStrengthOut} RelativeStrengthOut */
/** @typedef {import("./analyze").ReturnsTableOut} ReturnsTableOut */
/** @typedef {import("./analyze").SetupsTodayRow} SetupsTodayRow */
/** @typedef {import("./intraday").FastReadOut} FastReadOut */
/** @typedef {import("./intraday").SessionAtOut} SessionAtOut */
/** @typedef {import("./picture").PictureOfLadderRow} PictureOfLadderRow */
/** @typedef {import("./picture").PictureOfLikely} PictureOfLikely */
/** @typedef {import("./picture").PictureOfTrust} PictureOfTrust */
/** @typedef {import("./picture").SideOfOut} SideOfOut */
/** @typedef {import("./standing").StandingOut} StandingOut */
/** @typedef {NonNullable<ReturnType<typeof frame>>} FrameOut */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof buildVerdict>>["swing"]>} VerdictSwing */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof buildVerdict>>["intraday"]>} VerdictIntraday */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof buildVerdict>>["circuit"]>} VerdictCircuit */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof buildVerdict>>["movement"]>} VerdictMovement */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof buildVerdict>>["picture"]>} VerdictPicture */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<typeof buildVerdict>>["swing"]>["targets"]>[number]} VerdictSwingTarget */
/** @typedef {{ enoughData: boolean, bars: number, fullHistory: boolean, asOf: string, firstBar: string, price: Price, score: Score, cautions: string[], indicators: Indicators, levels: LevelsOut, setups: SetupsTodayRow[], bearish: BearishRow[], patterns: { name: string, bias: string, note: string }[], returns: ReturnsTableOut, yearly: { year: number, returnPct: number, partial: boolean }[], drawdown: DrawdownOut, volatilityPct: number, liquidity: { avgTurnoverCr: number, avgVolume20: number }, relative: RelativeStrengthOut | null, chart: Chart }} Shape */
/** @typedef {{ last: number, prevClose: number, change?: number, changePct?: number, open: number, high: number, low: number, volume: number, time?: string | null, token?: number, avgPrice?: number, buyQty?: number | null, sellQty?: number | null, upperCircuit?: number | null, lowerCircuit?: number | null, oi?: number | null, oiHigh?: null, oiLow?: null, depth?: { b: number[][], a: number[][] } | null, asOf?: string }} Price */
/** @typedef {{ value: number, label: string, points: number, max: number, factors: Factor[] }} Score */
/** @typedef {{ group: string, name: string, value: string | number, reading: string, points: number, max: number }} Factor */
/** @typedef {{ rsi14: number, rsi2: number, macd: number, macdSignal: number, macdHist: number, adx: number, plusDI: number, minusDI: number, stochK: number, stochD: number, atr14: number, atrPct: number, bbUpper: number, bbMid: number, bbLower: number, bbWidthPct: number, bbPctB: number, supertrend: number, supertrendDir: number, roc20: number, relVolume: number, avgVolume20: number, high20: number, low20: number, high55: number }} Indicators */
/** @typedef {{ name: string, detail: string, date: string, barsAgo: number }} BearishRow */
/** @typedef {{ t: string[], o: number[], h: number[], l: number[], c: number[], v: number[], ema20: number[], ema50: number[], ema200: number[], bbUpper: number[], bbLower: number[], supertrend: number[], supertrendDir: number[], rsi: number[], macdHist: number[], markers: { t: string, id: string, name: string }[] }} Chart */
/** @typedef {{ name: string, reading: string, pts: number, max: number }} Factor2 */
/** @typedef {{ symbol?: string | null, analysis: Shape, candles: DayBar[], quote?: Price | null, intradayBars?: DayBar[] | null, inProgress?: boolean, stale?: boolean, priorBars?: DayBar[], nowMs?: number | null, market?: MarketService | null, micro?: number | null, fast?: FastReadOut | null, raceTable?: number[][][], touchScale?: number, sureScale?: number, trust?: unknown }} BuildVerdictArgs */
/** @typedef {{ label: string, price: number, kind: string, awayPct: number | null }} Rung */
/** @typedef {{ available: boolean, direction?: string, stance?: string, composite?: number, conviction?: number, convictionLabel?: string, summary?: string, live?: boolean, last?: number, asOf?: string, completedSession?: string, frames?: FrameOut[], dailyScore?: number, swing?: Swing, intraday?: Intraday, day?: Day, longTerm?: ReturnType<typeof longTermView>, circuit?: Circuit | null, movement?: Movement2, ladder?: PictureOfLadderRow[], picture?: Picture, against?: string[], activeSetups?: string[], warnings?: string[], reason?: string }} BuildVerdictResult */
/** @typedef {{ action: string, headline: string, basis: string, entry?: number, stop?: number, riskPerShare?: number, riskPct?: number, targets?: { r: number, price: number }[], firstResistance?: { price: number, rewardToRisk: number } | null, pullbackZone?: { low: number | null, high: number, note: string } | null, invalidBelow?: number, invalidNote?: string, bullishAbove?: number, bearishBelow?: number, note?: string, holdersExitBelow?: number, holdersNote?: string, improvesAbove?: number, improvesNote?: string }} Swing */
/** @typedef {{ basedOn: string, forSession: string, preferred: string, preferredNote: string, state: string, long: Long, short: Long, vwap: number | null, stopRule: string }} Intraday */
/** @typedef {{ entry: number, stop: number, riskPerShare: number, targets: number[], rr: number, ok: boolean, note: string }} Long */
/** @typedef {{ available: boolean, session: SessionAtOut | null, sure?: ReturnType<typeof SURE.sureOf>, state?: string, side?: string, headline?: string, detail?: string, score?: number, tapeScore?: number, marketAdj?: number, marketFactors?: Factor2[], threshold?: number, bias?: string, withDaily?: string, factors?: Factor2[], early?: { id: string, against: string, text: string }[], weakening?: boolean, tapeSpeed?: null, fast?: FastReadOut | null, plan?: Plan | null, triggers?: Triggers, movement?: Movement, notes?: string[], stand?: StandingOut, reach?: number, touchReach?: number, reason?: string }} Day */
/** @typedef {{ side: string, entry: number, entryNote: string, stop: number, riskPerShare: number, riskPct: number, costR: number, no: null, targets: { label: string, price: number, rr: number }[], clipped: boolean, nextLevels: { label: string, price: number }[] }} Plan */
/** @typedef {{ long: number, short: number, rangeSet: boolean, closedAbove: boolean, closedBelow: boolean, shut: string | null }} Triggers */
/** @typedef {{ last: number, changePct: number, gapPct: number, fromOpenPct: number, open: number, vwap: number, vsVwapPct: number, dayHigh: number, dayLow: number, dayPosPct: number, rangeUsedPct: number, atr: number, m15Pct: number, m30Pct: number, orHigh: number, orLow: number, orSet: boolean, rsi5: number | null, volume: number, volumePace: number, volumeSurge: number | null, bars: number, lastBarAt: string, quoteAgeSec: number | null }} Movement */
/** @typedef {{ available: boolean, trend: string, stance: string, met: number, total: number, checks: { name: string, ok: boolean, reading: string }[], rule: string, notes: string[], levels: Levels, returns: Returns, risk: { maxDrawdownPct: number, currentDrawdownPct: number, volatilityPct: number }, caveat: string }} LongTerm */
/** @typedef {{ ema200: number, ema50: number, week30: number, week40: number, line: number, lineName: string, zoneLow: number, zoneHigh: number, week52High: number, week52Low: number, peak: number, peakDate: string, fromPeakPct: number, stretchPct: number }} Levels */
/** @typedef {{ y1: number, cagr3: number | null, cagr5: number | null, cagrAll: number | null, years: number, since: string, vsIndex1y: number | null, indexName: string | null }} Returns */
/** @typedef {{ upper: number | null, lower: number | null, toUpperPct: number | null, toLowerPct: number | null, positionPct: number }} Circuit */
/** @typedef {{ atr: number, atrPct: number, expectedLow: number, expectedHigh: number, gapPct: number | null, dayHigh: number | null, dayLow: number | null, rangeUsedPct: number | null, relVolume: number }} Movement2 */
/** @typedef {{ say: string, signs: ({ name: string, dir: number | null, text: string })[], buy: SideOfOut | null, sell: SideOfOut | null, likely: PictureOfLikely | null, trust: PictureOfTrust }} Picture */
