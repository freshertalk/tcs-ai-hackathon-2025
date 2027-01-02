"use strict";
// Turns daily candles into the full reading shown on the Analyzer page:
// trend, momentum, volume, volatility, levels, setups, warnings and history.
//
// Everything here is arithmetic on published prices. The "score" is a transparent
// checklist — each line shows its value and how many points it added or removed —
// so the reader can see exactly why the reading is what it is, and disagree.

const I = require("./indicators");
const { STRATEGIES, WARMUP, buildContext, triggered, bearishEvents } = require("./strategies");

const { num, r2, r1, pct } = require("../figures");

const MIN_BARS = 30; // below this nothing meaningful can be said

function label(/** @type {number} */ score) {
  if (score >= 50) return "Strongly bullish";
  if (score >= 20) return "Bullish";
  if (score > -20) return "Neutral";
  if (score > -50) return "Bearish";
  return "Strongly bearish";
}

/** Slope sign of a series over the last n bars: 1 rising, −1 falling, 0 flat/unknown. */
function slope(/** @type {number[]} */ values, /** @type {number} */ i, /** @type {number} */ n) {
  if (i - n < 0 || !num(values[i]) || !num(values[i - n])) return 0;
  const d = values[i] - values[i - n];
  return d > 0 ? 1 : d < 0 ? -1 : 0;
}

function scoreCard(/** @type {ContextOut} */ ctx, /** @type {number} */ i, /** @type {RelativeStrengthOut | null} */ rel, inProgress = false) {
  const c = ctx.candles[i];
  /** @type {Shape[]} */ const f = [];
  // each factor: points in [-max, +max]; skipped (not counted) when its inputs are missing
  const add = (/** @type {string} */ group, /** @type {string} */ name, /** @type {string | number | null} */ value, /** @type {string} */ reading, /** @type {number} */ points, /** @type {number} */ max, /** @type {boolean} */ available = true) => {
    if (available) f.push({ group, name, value, reading, points, max });
  };
  const sign = (/** @type {boolean} */ cond, /** @type {number} */ pts) => (cond ? pts : -pts);

  // ---- trend (40)
  add("Trend", "Price vs 200 EMA", r2(ctx.ema200[i]), c.c > ctx.ema200[i] ? "Above — long-term uptrend" : "Below — long-term downtrend", sign(c.c > ctx.ema200[i], 10), 10, num(ctx.ema200[i]));
  add("Trend", "50 EMA vs 200 EMA", `${r2(ctx.ema50[i])} / ${r2(ctx.ema200[i])}`, ctx.ema50[i] > ctx.ema200[i] ? "50 above 200" : "50 below 200", sign(ctx.ema50[i] > ctx.ema200[i], 10), 10, num(ctx.ema200[i]));
  add("Trend", "Price vs 20 EMA", r2(ctx.ema20[i]), c.c > ctx.ema20[i] ? "Above — short-term strength" : "Below — short-term weakness", sign(c.c > ctx.ema20[i], 5), 5, num(ctx.ema20[i]));
  add("Trend", "20 EMA vs 50 EMA", `${r2(ctx.ema20[i])} / ${r2(ctx.ema50[i])}`, ctx.ema20[i] > ctx.ema50[i] ? "20 above 50" : "20 below 50", sign(ctx.ema20[i] > ctx.ema50[i], 5), 5, num(ctx.ema50[i]));
  if (num(ctx.adx[i])) {
    const strong = ctx.adx[i] >= 25;
    const up = ctx.plusDI[i] > ctx.minusDI[i];
    add("Trend", "ADX (trend strength)", r1(ctx.adx[i]), strong ? `Strong trend, ${up ? "buyers" : "sellers"} in control` : "Weak / sideways — trend signals are less reliable", strong ? sign(up, 10) : 0, 10);
  }

  // ---- momentum (30)
  if (num(ctx.rsi14[i])) {
    const v = ctx.rsi14[i];
    const pts = v >= 60 ? 10 : v >= 50 ? 5 : v >= 40 ? -5 : -10;
    const reading = v >= 70 ? "Overbought — strong, but late to enter" : v >= 60 ? "Bullish momentum" : v >= 50 ? "Mildly positive" : v >= 40 ? "Mildly negative" : v > 30 ? "Bearish momentum" : "Oversold";
    add("Momentum", "RSI (14)", r1(v), reading, pts, 10);
  }
  if (num(ctx.macdHist[i])) {
    const up = ctx.macdHist[i] > 0;
    add("Momentum", "MACD (12, 26, 9)", r2(ctx.macdHist[i]), up ? "Above its signal line" : "Below its signal line", sign(up, 10), 10);
  }
  if (num(ctx.roc20[i])) add("Momentum", "20-day price change", `${r1(ctx.roc20[i])}%`, ctx.roc20[i] > 0 ? "Higher than a month ago" : "Lower than a month ago", sign(ctx.roc20[i] > 0, 5), 5);
  if (ctx.stDir[i] !== null) add("Momentum", "Supertrend (10, 3)", r2(ctx.stLine[i]), ctx.stDir[i] === 1 ? "Bullish (price above the line)" : "Bearish (price below the line)", sign(ctx.stDir[i] === 1, 5), 5);

  // ---- volume (15)
  if (i >= 20) {
    const s = slope(ctx.obv, i, 20);
    add("Volume", "On-balance volume, 20 days", s > 0 ? "Rising" : s < 0 ? "Falling" : "Flat", s > 0 ? "Volume is flowing in" : s < 0 ? "Volume is flowing out" : "No clear flow", s * 5, 5);
    let upVol = 0;
    let downVol = 0;
    for (let k = i - 19; k <= i; k += 1) {
      if (ctx.candles[k].c > ctx.candles[k - 1].c) upVol += Number(ctx.candles[k].v);
      else if (ctx.candles[k].c < ctx.candles[k - 1].c) downVol += Number(ctx.candles[k].v);
    }
    const ratio = downVol > 0 ? upVol / downVol : upVol > 0 ? 9.99 : 1;
    add("Volume", "Up-day vs down-day volume, 20 days", `${r2(ratio)}×`, ratio >= 1.2 ? "Accumulation — more volume on up days" : ratio <= 0.83 ? "Distribution — more volume on down days" : "Balanced", ratio >= 1.2 ? 5 : ratio <= 0.83 ? -5 : 0, 5);
  }
  // 2 Jan 2027: the last whole day's. Two hours of trading set against whole days read "Ordinary volume" on the busiest morning of a month
  const w = inProgress && i >= 22 ? i - 1 : i;
  if (num(ctx.volAvg20[w - 1]) && ctx.volAvg20[w - 1] > 0) {
    const rv = Number(ctx.candles[w].v) / ctx.volAvg20[w - 1];
    const up = ctx.candles[w].c >= ctx.candles[w - 1].c;
    add("Volume", w === i ? "Today's volume vs 20-day average" : "Last session's volume vs 20-day average", `${r2(rv)}×`, rv >= 1.5 ? `Heavy volume on ${up ? "an up" : "a down"} day` : "Ordinary volume", rv >= 1.5 ? sign(up, 5) : 0, 5);
  }

  // ---- relative strength vs the index (15)
  if (rel && num(rel.m3)) {
    const d = rel.m3;
    const pts = Math.max(-15, Math.min(15, Math.round(d * 1.5)));
    add("Relative strength", `vs ${rel.name}, 3 months`, `${d > 0 ? "+" : ""}${r1(d)} pts`, d > 2 ? "Outperforming the market" : d < -2 ? "Lagging the market" : "In line with the market", pts, 15);
  }

  const got = f.reduce((/** @type {number} */ s, /** @type {Shape} */ x) => s + x.points, 0);
  const max = f.reduce((/** @type {number} */ s, /** @type {Shape} */ x) => s + x.max, 0);
  const value = max ? Math.round((got / max) * 100) : 0;
  return { value, label: label(value), points: got, max, factors: f };
}

function returnsTable(/** @type {DayBar[]} */ candles) {
  const n = candles.length;
  const last = candles[n - 1].c;
  const back = (/** @type {number} */ k) => (n - 1 - k >= 0 ? r2(pct(last, candles[n - 1 - k].c)) : null);
  const year = candles[n - 1].t.slice(0, 4);
  const lastOfPrevYear = [...candles].reverse().find((c) => c.t.slice(0, 4) < year);
  return {
    d1: back(1),
    w1: back(5),
    m1: back(21),
    m3: back(63),
    m6: back(126),
    y1: back(252),
    ytd: lastOfPrevYear ? r2(pct(last, lastOfPrevYear.c)) : null,
  };
}

function yearlyReturns(/** @type {DayBar[]} */ candles) {
  /** @type {Map<string, number>} */ const lastByYear = new Map();
  for (const c of candles) lastByYear.set(c.t.slice(0, 4), c.c);
  const years = [...lastByYear.keys()].sort();
  const firstYear = years[0];
  /** @type {{ year: number, returnPct: number | null, partial: boolean }[]} */ const out = [];
  for (let k = 0; k < years.length; k += 1) {
    const y = years[k];
    const base = k === 0 ? candles[0].c : lastByYear.get(years[k - 1]);
    out.push({
      year: Number(y),
      returnPct: r2(pct(lastByYear.get(y), base)),
      // the first year starts wherever the data starts; the last year is still running
      partial: y === firstYear || y === candles[candles.length - 1].t.slice(0, 4),
    });
  }
  return out;
}

function drawdown(/** @type {DayBar[]} */ candles) {
  let peak = -Infinity;
  let peakT = null;
  /** @type {{ pct: number, from: string | null, to: string | null }} */ let worst = { pct: 0, from: null, to: null };
  for (const c of candles) {
    if (c.c > peak) {
      peak = c.c;
      peakT = c.t;
    }
    const dd = ((peak - c.c) / peak) * 100;
    if (dd > worst.pct) worst = { pct: dd, from: peakT, to: c.t };
  }
  const last = candles[candles.length - 1].c;
  return {
    maxPct: r2(worst.pct),
    maxFrom: worst.from,
    maxTo: worst.to,
    currentPct: r2(((peak - last) / peak) * 100),
    peak: r2(peak),
    peakDate: peakT,
  };
}

function annualVolatility(/** @type {DayBar[]} */ candles, /** @type {number} */ n = 252) {
  const slice = candles.slice(-Math.min(n + 1, candles.length));
  if (slice.length < 21) return null;
  /** @type {number[]} */ const rets = [];
  for (let i = 1; i < slice.length; i += 1) rets.push(Math.log(slice[i].c / slice[i - 1].c));
  const mean = rets.reduce((s, x) => s + x, 0) / rets.length;
  const variance = rets.reduce((s, x) => s + (x - mean) ** 2, 0) / (rets.length - 1);
  return r1(Math.sqrt(variance) * Math.sqrt(252) * 100);
}

/**
 * Stock return minus index return over the same dates.
 * @param {DayBar[]} candles
 * @param {IndexScoredOut | DemoIndexOut | null} [index]
 */
function relativeStrength(candles, index) {
  if (!index || !Array.isArray(index.candles) || index.candles.length < 30) return null;
  const idx = new Map(index.candles.map((c) => [c.t, c.c]));
  const n = candles.length;
  const lastT = candles[n - 1].t;
  if (!idx.has(lastT)) return null;
  const over = (/** @type {number} */ k) => {
    if (n - 1 - k < 0) return null;
    const then = candles[n - 1 - k];
    if (!idx.has(then.t)) return null;
    return r2(pct(candles[n - 1].c, then.c) - Number(pct(/** @type {number} */ (idx.get(lastT)), /** @type {number} */ (idx.get(then.t)))));
  };
  return { name: index.name || "the index", m1: over(21), m3: over(63), m6: over(126), y1: over(252) };
}

function levels(/** @type {ContextOut} */ ctx, /** @type {number} */ i, /** @type {boolean} */ inProgress = false) {
  const c = ctx.candles[i];
  const n = ctx.candles.length;
  const yearSlice = ctx.candles.slice(Math.max(0, n - 252));
  const hi = yearSlice.reduce((m, x) => (x.h > m.h ? x : m), yearSlice[0]);
  const lo = yearSlice.reduce((m, x) => (x.l < m.l ? x : m), yearSlice[0]);
  const sr = I.supportResistance(ctx.candles);
  // while today's bar is still forming, pivots must come from the last COMPLETED session
  const pivotBar = inProgress && i >= 1 ? ctx.candles[i - 1] : c;
  // …and so must the usual day's range (27 Dec 2026): the forming bar's small early range pulled the ATR down through
  // the morning, and every stop and target sized from it with it. The expected range stands around the last full close
  const a = inProgress && i >= 1 && num(ctx.atr14[i - 1]) ? ctx.atr14[i - 1] : ctx.atr14[i];
  const pv = I.pivots(pivotBar);
  const round = (/** @type {PivotsOut} */ o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, r2(v)]));
  return {
    // pivots are calculated FROM the last completed bar and apply to the session after it
    pivots: { ...round(pv), basedOn: pivotBar.t, from: { high: r2(pivotBar.h), low: r2(pivotBar.l), close: r2(pivotBar.c) }, forming: pivotBar !== c },
    lastBar: { date: c.t, open: r2(c.o), high: r2(c.h), low: r2(c.l), close: r2(c.c) },
    week52: {
      high: r2(hi.h),
      highDate: hi.t,
      low: r2(lo.l),
      lowDate: lo.t,
      fromHighPct: r2(pct(c.c, hi.h)),
      fromLowPct: r2(pct(c.c, lo.l)),
      positionPct: hi.h > lo.l ? r1(((c.c - lo.l) / (hi.h - lo.l)) * 100) : null,
      bars: yearSlice.length,
    },
    atr: num(a)
      ? { value: r2(a), pctOfPrice: r2((a / c.c) * 100), nextDayLow: r2(pivotBar.c - a), nextDayHigh: r2(pivotBar.c + a), basedOn: pivotBar.t }
      : null,
    supports: sr.supports.map((s) => ({ price: r2(s.price), touches: s.touches, awayPct: r2(pct(s.price, c.c)) })),
    resistances: sr.resistances.map((s) => ({ price: r2(s.price), touches: s.touches, awayPct: r2(pct(s.price, c.c)) })),
    movingAverages: {
      ema20: r2(ctx.ema20[i]),
      ema50: r2(ctx.ema50[i]),
      ema200: r2(ctx.ema200[i]),
      sma50: r2(ctx.sma50[i]),
      sma200: r2(ctx.sma200[i]),
    },
  };
}

function setupsToday(/** @type {ContextOut} */ ctx, /** @type {number} */ i) {
  const c = ctx.candles[i];
  const ready = i >= WARMUP && num(ctx.atr14[i]);
  return STRATEGIES.map((s) => {
    const conditions = ready ? s.conditions(ctx, i) : [];
    const isOn = ready && conditions.every((x) => x.ok);
    const met = conditions.filter((x) => x.ok).length;

    // the most recent bar (within ~6 weeks) on which this setup fired
    let lastFired = null;
    for (let k = i; k >= Math.max(WARMUP, i - 30); k -= 1) {
      if (triggered(/** @type {Parameters<typeof triggered>[0]} */ (/** @type {unknown} */ (s)), ctx, k)) {
        lastFired = { date: ctx.candles[k].t, barsAgo: i - k };
        break;
      }
    }

    let plan = null;
    if (isOn) {
      const stop = s.stop(ctx, i);
      const entry = c.c;
      const risk = entry - stop;
      if (num(stop) && risk > 0) {
        plan = {
          // the rule buys at the NEXT session's open; the last close is only a reference
          entryRef: r2(entry),
          stop: r2(stop),
          riskPerShare: r2(risk),
          riskPct: r2((risk / entry) * 100),
          targets: [1, 2, 3].map((m) => ({ r: m, price: r2(entry + m * risk) })),
          exitRule: s.exitText,
        };
      }
    }
    return {
      id: s.id,
      name: s.name,
      style: s.style,
      idea: s.idea,
      exitText: s.exitText,
      triggered: isOn,
      met,
      total: conditions.length,
      conditions,
      lastFired,
      plan,
    };
  });
}

function cautions(/** @type {ContextOut} */ ctx, /** @type {number} */ i, /** @type {LevelsOut} */ lv, /** @type {number} */ liquidityCr) {
  const c = ctx.candles[i];
  /** @type {string[]} */ const out = [];
  const a = ctx.atr14[i];
  if (num(ctx.rsi14[i]) && ctx.rsi14[i] >= 75) out.push(`RSI is ${r1(ctx.rsi14[i])} — overbought. Strong stocks can stay overbought, but new entries here carry more pullback risk.`);
  if (num(ctx.rsi14[i]) && ctx.rsi14[i] <= 25) out.push(`RSI is ${r1(ctx.rsi14[i])} — deeply oversold. That is not a buy signal by itself; falling stocks can stay oversold.`);
  if (num(a) && a > 0 && num(ctx.ema20[i]) && c.c - ctx.ema20[i] > 2.5 * a) out.push(`Price is ${r1((c.c - ctx.ema20[i]) / a)} ATRs above its 20 EMA — extended. Chasing here usually means a wide stop.`);
  if (num(a) && c.c > 0 && (a / c.c) * 100 >= 5) out.push(`Daily range (ATR) is ${r1((a / c.c) * 100)}% of price — very volatile. Size positions smaller.`);
  if (num(liquidityCr) && liquidityCr < 5) out.push(`Average daily turnover is only ₹${r1(liquidityCr)} crore — thin. Entries and exits may slip.`);
  if (num(ctx.ema200[i]) && c.c < ctx.ema200[i]) out.push("Price is below its 200 EMA — the long-term trend is down. Most long setups are switched off here on purpose.");
  if (lv.week52 && num(lv.week52.fromHighPct) && lv.week52.fromHighPct > -3 && lv.week52.fromHighPct < 0) out.push(`Within ${Math.abs(lv.week52.fromHighPct)}% of its 52-week high — a level where sellers have appeared before.`);
  if (num(ctx.adx[i]) && ctx.adx[i] < 18) out.push(`ADX is ${r1(ctx.adx[i])} — no real trend. Breakouts fail more often in sideways markets.`);
  return out;
}

/**
 * @param candles  daily bars, oldest first: { t, o, h, l, c, v }
 * @param opts - { index: { name, candles }, chartBars }
 * @returns {AnalyzeResult}
 */
function analyze(/** @type {DayBar[]} */ candles, /** @type {Opts} */ opts = /** @type {Opts} */ ({})) {
  const n = candles.length;
  if (n < MIN_BARS) {
    return /** @type {AnalyzeResult} */ ({ enoughData: false, bars: n, message: `Only ${n} daily bars available — at least ${MIN_BARS} are needed for any reading.` });
  }
  const ctx = buildContext(candles);
  const i = n - 1;
  const c = candles[i];
  const p = candles[i - 1];

  const rel = relativeStrength(candles, opts.index);
  const lv = levels(ctx, i, Boolean(opts.inProgress));
  const turnover20 = candles.slice(-20).reduce((s, x) => s + x.c * Number(x.v), 0) / Math.min(20, n);
  const liquidityCr = turnover20 / 1e7;

  const chartBars = Math.min(opts.chartBars || 260, n);
  const from = n - chartBars;
  const cut = (/** @type {(number | null)[]} */ arr, /** @type {number} */ d = 2) => arr.slice(from).map((v) => (num(v) ? Math.round(v * 10 ** d) / 10 ** d : null));

  // setups that fired inside the chart window, to mark on the chart
  /** @type {{ t: string, id: string, name: string }[]} */ const markers = [];
  for (let k = Math.max(from, WARMUP); k <= i; k += 1) {
    for (const s of STRATEGIES) if (triggered(/** @type {Parameters<typeof triggered>[0]} */ (/** @type {unknown} */ (s)), ctx, k)) markers.push({ t: candles[k].t, id: s.id, name: s.name });
  }
  /** @type {Shape2[]} */ const recentBearish = [];
  for (let k = Math.max(1, i - 4); k <= i; k += 1) {
    for (const e of bearishEvents(ctx, k)) recentBearish.push({ ...e, date: candles[k].t, barsAgo: i - k });
  }

  return {
    enoughData: true,
    bars: n,
    fullHistory: n > WARMUP,
    asOf: c.t,
    firstBar: candles[0].t,
    price: {
      last: r2(c.c),
      prevClose: r2(p.c),
      change: r2(c.c - p.c),
      changePct: r2(pct(c.c, p.c)),
      open: r2(c.o),
      high: r2(c.h),
      low: r2(c.l),
      volume: /** @type {number} */ (c.v),
    },
    score: scoreCard(ctx, i, rel, Boolean(opts.inProgress)),
    cautions: cautions(ctx, i, lv, liquidityCr),
    indicators: {
      rsi14: r1(ctx.rsi14[i]),
      rsi2: r1(ctx.rsi2[i]),
      macd: r2(ctx.macd[i]),
      macdSignal: r2(ctx.macdSignal[i]),
      macdHist: r2(ctx.macdHist[i]),
      adx: r1(ctx.adx[i]),
      plusDI: r1(ctx.plusDI[i]),
      minusDI: r1(ctx.minusDI[i]),
      stochK: r1(ctx.stoch.k[i]),
      stochD: r1(ctx.stoch.d[i]),
      atr14: r2(ctx.atr14[i]),
      atrPct: num(ctx.atr14[i]) ? r2((ctx.atr14[i] / c.c) * 100) : null,
      bbUpper: r2(ctx.bb.upper[i]),
      bbMid: r2(ctx.bb.mid[i]),
      bbLower: r2(ctx.bb.lower[i]),
      bbWidthPct: num(ctx.bb.width[i]) ? r1(ctx.bb.width[i] * 100) : null,
      bbPctB: r2(ctx.bb.pctB[i]),
      supertrend: r2(ctx.stLine[i]),
      supertrendDir: ctx.stDir[i],
      roc20: r1(ctx.roc20[i]),
      relVolume: num(ctx.volAvg20[i - 1]) && ctx.volAvg20[i - 1] > 0 ? r2(Number(c.v) / ctx.volAvg20[i - 1]) : null,
      avgVolume20: num(ctx.volAvg20[i]) ? Math.round(ctx.volAvg20[i]) : null,
      high20: r2(ctx.hh20[i]),
      low20: r2(ctx.ll20[i]),
      high55: r2(ctx.hh55[i]),
    },
    levels: lv,
    setups: setupsToday(ctx, i),
    bearish: recentBearish,
    patterns: I.candlePatterns(candles, i),
    returns: returnsTable(candles),
    yearly: yearlyReturns(candles),
    drawdown: drawdown(candles),
    volatilityPct: annualVolatility(candles),
    liquidity: { avgTurnoverCr: r1(liquidityCr), avgVolume20: num(ctx.volAvg20[i]) ? Math.round(ctx.volAvg20[i]) : null },
    relative: rel,
    chart: {
      t: candles.slice(from).map((x) => x.t),
      o: cut(candles.map((x) => x.o)),
      h: cut(candles.map((x) => x.h)),
      l: cut(candles.map((x) => x.l)),
      c: cut(candles.map((x) => x.c)),
      v: candles.slice(from).map((x) => x.v),
      ema20: cut(ctx.ema20),
      ema50: cut(ctx.ema50),
      ema200: cut(ctx.ema200),
      bbUpper: cut(ctx.bb.upper),
      bbLower: cut(ctx.bb.lower),
      supertrend: cut(ctx.stLine),
      supertrendDir: ctx.stDir.slice(from),
      rsi: cut(ctx.rsi14, 1),
      macdHist: cut(ctx.macdHist),
      markers,
    },
  };
}

/** The few numbers a watchlist row needs. */
/**
 * 11 Dec 2026, the owner: "this score and trend is different from desk and other places". Every page that scores a stock's
 * daily chart now scores the SAME bars: the saved daily history (about ten years) with today's bar moved to the live price.
 * Today's bar is replaced when the history already has it, and added when the session has begun today (the quote's last
 * trade is dated today) but the history was read before the open. Without a usable quote the bars are returned unchanged.
 * @param candles daily bars {t:"YYYY-MM-DD",o,h,l,c,v}  @param quote - {last, open, high, low, volume, time}  @param today "YYYY-MM-DD" (IST)
 */
const PREV_CLOSE_GAP = 0.02; // the exchange's previous close and the saved history's agree within this (the last trade and the official close differ a little)
const REBASE_GAP = 0.3; // further than this from the saved last close is a re-based history, not a day's move (NSE's widest band is 20%)
function withToday(/** @type {DayBar[]} */ candles, /** @type {Quote | null} */ quote, /** @type {string} */ today) {
  const ok = /** @param {number | null} [x] */ (x) => typeof x === "number" && Number.isFinite(x) && x > 0;
  if (!Array.isArray(candles) || !candles.length || !quote || !ok(quote.last) || !today) return candles;
  const bar = candles[candles.length - 1];
  // 11 Dec 2026: a live price far from the saved history means the history is wrong for today (a split, bonus or demerger
  // re-bases every past price). The verdict refuses such a stock by comparing the live price with the saved last close
  // (market/verdict.js, the same 30%); moving today's bar to the live price would hide exactly that, so the saved bars are
  // left as they are and the refusal stands.
  if (ok(bar.c) && Math.abs(quote.last / bar.c - 1) > REBASE_GAP) return candles;
  // The same for a smaller re-basing (a 5:4 bonus moves every past price by 20%, inside the line above): the exchange's
  // previous close must be one of the last two closes in the saved history, as the verdict also checks. When it is not, the
  // history and the exchange are out of step (re-based prices, or a session missing), and a bar at the live price beside
  // them would read as a crash or a surge that never happened. A quote without a previous close is taken as before.
  if (ok(quote.prevClose)) {
    const near = (/** @type {number} */ x) => ok(x) && Math.abs(quote.prevClose / x - 1) < PREV_CLOSE_GAP;
    if (!near(bar.c) && !near(/** @type {number} */ (candles.length >= 2 ? candles[candles.length - 2].c : null))) return candles;
  }
  if (String(bar.t).slice(0, 10) === today) {
    return [...candles.slice(0, -1), { ...bar, h: ok(quote.high) ? quote.high : Math.max(bar.h, quote.last), l: ok(quote.low) ? quote.low : Math.min(bar.l, quote.last), c: quote.last, v: ok(quote.volume) ? /** @type {number} */ (quote.volume) : bar.v }];
  }
  if (String(bar.t).slice(0, 10) < today && String(quote.time || "").slice(0, 10) === today) {
    const last = quote.last;
    return [...candles, { t: today, o: ok(quote.open) ? quote.open : last, h: ok(quote.high) ? quote.high : last, l: ok(quote.low) ? quote.low : last, c: last, v: ok(quote.volume) ? /** @type {number} */ (quote.volume) : 0 }];
  }
  return candles;
}

/** @returns {SummarizeResult} */
function summarize(/** @type {DayBar[]} */ candles, /** @type {{ index?: IndexScoredOut | null, inProgress?: boolean }} */ opts = {}) {
  const a = analyze(candles, { ...opts, chartBars: 1 });
  if (!a.enoughData) return /** @type {SummarizeResult} */ ({ enoughData: false });
  return {
    enoughData: true,
    asOf: /** @type {string} */ (a.asOf),
    last: a.price.last,
    changePct: /** @type {number} */ (a.price.changePct),
    score: a.score.value,
    label: a.score.label,
    rsi14: /** @type {Indicators} */ (a.indicators).rsi14,
    triggered: a.setups.filter((/** @type {SetupsTodayRow} */ s) => s.triggered).map((/** @type {SetupsTodayRow} */ s) => ({ id: s.id, name: s.name })),
    bearishToday: a.bearish.filter((/** @type {Shape2} */ b) => b.barsAgo === 0).map((/** @type {Shape2} */ b) => b.name),
    fromHighPct: /** @type {LevelsOut} */ (a.levels).week52.fromHighPct,
  };
}

module.exports = { analyze, summarize, withToday, MIN_BARS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").DayBar} DayBar */
/** @typedef {import("./demo").DemoIndexOut} DemoIndexOut */
/** @typedef {import("./indicators").PivotsOut} PivotsOut */
/** @typedef {import("./service").IndexScoredOut} IndexScoredOut */
/** @typedef {import("./strategies").ContextOut} ContextOut */
/** @typedef {NonNullable<ReturnType<typeof levels>>} LevelsOut */
/** @typedef {NonNullable<ReturnType<typeof setupsToday>>[number]} SetupsTodayRow */
/** @typedef {NonNullable<ReturnType<typeof returnsTable>>} ReturnsTableOut */
/** @typedef {NonNullable<ReturnType<typeof drawdown>>} DrawdownOut */
/** @typedef {NonNullable<ReturnType<typeof relativeStrength>>} RelativeStrengthOut */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof levels>>["supports"]>[number]} LevelsSupport */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof levels>>["resistances"]>[number]} LevelsResistance */
/** @typedef {{ group: string, name: string, value: string | number | null, reading: string, points: number, max: number }} Shape */
/** @typedef {{ index?: IndexScoredOut | DemoIndexOut | null, inProgress?: boolean, chartBars: number }} Opts */
/** @typedef {{ token?: number | null, last: number, prevClose: number, change?: number, changePct?: number, open?: number, high?: number, low?: number, volume: number | null | undefined, avgPrice?: number | null, buyQty?: number | null, sellQty?: number | null, upperCircuit?: number | null, lowerCircuit?: number | null, time?: string | null, oi?: number | null, oiHigh?: null, oiLow?: null, depth?: { b: number[][], a: number[][] } | null, asOf?: string }} Quote */
/** @typedef {{ name: string, detail: string, date: string, barsAgo: number }} Shape2 */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof levels>>["movingAverages"]>} LevelsMovingAverages */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof levels>>["week52"]>} LevelsWeek52 */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof levels>>["pivots"]>} LevelsPivots */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof summarize>>["triggered"]>[number]} SummarizeTriggeredRow */
/** @typedef {{ enoughData: boolean, bars: number, fullHistory?: boolean, asOf?: string, firstBar?: string, price: Quote, score: Score, cautions?: string[], indicators?: Indicators, levels?: LevelsOut, setups: SetupsTodayRow[], bearish: Shape2[], patterns?: { name: string, bias: string, note: string }[], returns?: ReturnsTableOut, yearly?: { year: number, returnPct: number | null, partial: boolean }[], drawdown?: DrawdownOut, volatilityPct?: number | null, liquidity?: { avgTurnoverCr: number, avgVolume20: number | null }, relative?: RelativeStrengthOut | null, chart?: Chart, message?: string }} AnalyzeResult */
/** @typedef {{ value: number, label: string, points: number, max: number, factors: Shape[] }} Score */
/** @typedef {{ rsi14: number | null, rsi2: number | null, macd: number | null, macdSignal: number | null, macdHist: number | null, adx: number | null, plusDI: number | null, minusDI: number | null, stochK: number | null, stochD: number | null, atr14: number | null, atrPct: number | null, bbUpper: number | null, bbMid: number | null, bbLower: number | null, bbWidthPct: number | null, bbPctB: number | null, supertrend: number | null, supertrendDir: number | null, roc20: number | null, relVolume: number | null, avgVolume20: number | null, high20: number | null, low20: number | null, high55: number | null }} Indicators */
/** @typedef {{ t: string[], o: (number | null)[], h: (number | null)[], l: (number | null)[], c: (number | null)[], v: (number | undefined)[], ema20: (number | null)[], ema50: (number | null)[], ema200: (number | null)[], bbUpper: (number | null)[], bbLower: (number | null)[], supertrend: (number | null)[], supertrendDir: (number | null)[], rsi: (number | null)[], macdHist: (number | null)[], markers: { t: string, id: string, name: string }[] }} Chart */
/** @typedef {{ enoughData: boolean, asOf: string, last: number, changePct: number, score: number, label: string, rsi14: number | null, triggered: { id: string, name: string }[], bearishToday: string[], fromHighPct: number }} SummarizeResult */
