"use strict";
// The bench (phase 3, 4 December 2026): ONE measuring stick for every engine that makes intraday trade calls.
//
// Until now each engine scored itself its own way: one filled at the signal bar's close, another at the next open; costs
// ran from 0.05% a leg to 0.3% a trade; a "win" was counted before charges in one place and after them in others. Records
// from different pages could not be compared, so "better" could not be shown. Here every engine is traded under the same
// rules, on the same stored bars, and summed up with the same figures.
//
//   THE RULES (RULES below, shown with every result)
//     · the call is made at a 5-minute bar's close, from that bar and the ones before it only;
//     · the entry is the NEXT bar's open, moved against the trade by a slippage allowance; a bar that opens through the
//       stop is no trade (counted as "skipped");
//     · the stop keeps the call's distance in rupees; the target keeps the call's reward-to-risk;
//     · bar by bar: the square-off first (out at the open of the first bar at or after the last 5-minute mark before the
//       broker's square-off, market/session.js), then the stop (a gap through it fills at the open; a bar holding both
//       the stop and the target counts as the stop), then the target (a limit: no slippage);
//     · Zerodha-style intraday charges on ₹1 lakh a trade (the journal's own calculation, handed in by the caller);
//     · one trade per engine, stock, call key and day.
//   THE FIGURES
//     trades, sessions, hit rate (net of everything) with its 95% range, average and total R, profit factor, the deepest
//     fall of the running R curve, the false-signal rate (stopped out without ever being 0.5R in profit), how trades
//     ended, a t-statistic over whole sessions (stocks on one day move together, so a day is one observation), the share
//     of months in profit, and the same figures for the earlier 70% and the latest 30% of the sessions.
//   THE CONTROL
//     every engine is also traded with its sides drawn by a fair coin (seeded, so it repeats) at the same moments with the
//     same stop distance. If the engine does no better than its own coin, its choice of side adds nothing.
//   THE VERDICT (words, never an accuracy promise)
//     "passes the bench"  ≥ 100 trades over ≥ 20 sessions, average R after costs above 0 with t ≥ 3, above 0 in both the
//                          earlier and the latest part, and at least 0.05R a trade better than its coin
//     "loses money"       average R below 0 with t ≤ −2
//     "not proven"        everything else (too few trades, or a result that chance explains)
//
// Pure: no clock, no network, no records, no AI, no order. It replays history; it is not a record of anything traded.

const { exitMinFor } = require("./session");
const SU = require("./setups");
const DP = require("./daypicks");
const TE = require("./traderedge");
const COSTS = require("./costs");

const VERSION = 3; // 3 (30 Dec 2026): every stop and target by the one plan (market/planner.js); 2 (4 Dec 2026): the trader's-edge layer and the regime ensemble joined the bench
const RULES = {
  version: VERSION,
  fill: "Signal at a 5-minute bar's close; entry at the next bar's open, moved against the trade by the slippage allowance.",
  // the slippage measured on the desk's own orders once there are enough of them, 0.02% a side until then (costs.js, 31 Dec 2026)
  get slipPct() {
    return COSTS.slipPct();
  },
  notional: 100000,
  exit: "Out at the stop (first when one bar holds both), the target, or the open of the first bar at or after the last 5-minute mark before the broker's square-off.",
  get costs() {
    const s = COSTS.slipSource();
    return `Zerodha-style intraday equity charges on ₹1 lakh a trade (brokerage, STT, exchange, SEBI, GST, stamp), plus ${s.pct}% slippage on each market-order leg (${s.measured ? "measured on your own orders" : "assumed"}).`;
  },
  split: 0.7,
  falseR: 0.5,
  // 1 Jan 2027: one bar for a claim on every page. To pass takes the standing rule's three errors (market/standing.js); to be told it
  // loses still takes two, so a warning comes sooner than a promise.
  pass: { trades: 100, sessions: 20, t: 3, lose: 2, overCoin: 0.05 },
  seeds: 8,
};

const { num, z2: r2, z3: r3, z1: r1 } = require("../figures");
const { istDate: dateOf, istMin: minOf } = require("./istclock");
/** @type {Map<string, number>} */ const exitMemo = new Map();
const exitOf = (/** @type {string} */ date) => {
  if (!exitMemo.has(date)) exitMemo.set(date, exitMinFor(date));
  return exitMemo.get(date);
};

/** A rough stand-in for the charges when the caller hands none in (about 0.1% of the turnover). */
const roughCost = (/** @type {number} */ entry, /** @type {number} */ exit, /** @type {number} */ qty) => 0.0005 * (entry + exit) * qty;

/** Park–Miller: the coin repeats run after run. */
function rng(/** @type {number} */ seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** Clean, sorted bars with their IST date and minute. */
function frame(/** @type {Bar[]} */ bars) {
  const b = (bars || []).filter((x) => x && num(x.t) && num(x.o) && num(x.h) && num(x.l) && num(x.c) && x.c > 0).sort((a, z) => a.t - z.t);
  return { b, n: b.length, day: b.map((x) => dateOf(x.t)), min: b.map((x) => minOf(x.t)) };
}

/**
 * Trade a stock's calls under the bench's rules.
 * @param F        frame(bars)
 * @param signals - [{ i, side: "long"|"short", stop, target?, rr?, key? }] — i is the bar whose close made the call
 * Returns { trades: [{ symbol, engine, date, min, at, outMin (the bar of the exit), side, how, R, grossR, costR, mfeR }], skipped }
 */
function simulate(/** @type {FrameOut} */ F, /** @type {Signal[]} */ signals, /** @type {{ symbol?: string, engine?: string, cost?: (entry: number, exit: number, qty: number, long: boolean) => number, slipPct?: number, notional?: number }} */ { symbol = "", engine = "", cost = roughCost, slipPct = RULES.slipPct, notional = RULES.notional } = {}) {
  /** @type {Trade[]} */ const trades = [];
  /** @type {Set<string>} */ const taken = new Set();
  let skipped = 0;
  const slip = slipPct / 100;
  const list = [...(signals || [])].sort((a, z) => a.i - z.i);
  for (const s of list) {
    const i = s.i;
    const j0 = i + 1;
    if (!(i >= 0 && j0 < F.n) || F.day[j0] !== F.day[i]) continue;
    const date = F.day[i];
    const exitMin = /** @type {number} */ (exitOf(date));
    if (F.min[j0] >= exitMin) continue; // no time left to trade
    const key = `${date}|${s.key || s.side}`;
    if (taken.has(key)) continue;
    const long = s.side === "long";
    const sg = long ? 1 : -1;
    const ref = F.b[i].c;
    const dist = Math.abs(ref - s.stop);
    if (!(dist > 0)) continue;
    const rr = num(s.rr) && s.rr > 0 ? s.rr : num(s.target) ? Math.abs(s.target - ref) / dist : 1.5;
    const entry = F.b[j0].o * (1 + sg * slip);
    const stop = s.stop;
    const risk = (entry - stop) * sg;
    if (!(risk > 0)) {
      skipped += 1;
      continue;
    }
    taken.add(key);
    const target = entry + sg * rr * risk;
    let exit = null;
    let how = "time";
    let mfe = 0;
    let mae = 0; // the furthest it went against the trade, in units of the risk (2 Jan 2027)
    let last = j0;
    for (let j = j0; j < F.n && F.day[j] === date; j += 1) {
      const z = F.b[j];
      last = j;
      if (F.min[j] >= exitMin) {
        exit = z.o * (1 - sg * slip);
        how = "time";
        break;
      }
      if (long ? z.l <= stop : z.h >= stop) {
        exit = (long ? Math.min(z.o, stop) : Math.max(z.o, stop)) * (1 - sg * slip);
        how = "stop";
        mae = Math.max(mae, ((entry - exit) * sg) / risk);
        break;
      }
      if (long ? z.h >= target : z.l <= target) {
        exit = target;
        how = "target";
        mfe = Math.max(mfe, rr);
        mae = Math.max(mae, ((entry - (long ? z.l : z.h)) * sg) / risk);
        break;
      }
      mfe = Math.max(mfe, ((long ? z.h : z.l) - entry) * sg / risk);
      mae = Math.max(mae, ((entry - (long ? z.l : z.h)) * sg) / risk);
      // a short-lived set-up's time limit (market/setups.js `hold`): out at the close of its last bar
      if (num(s.hold) && s.hold > 0 && j - j0 + 1 >= s.hold) {
        exit = z.c * (1 - sg * slip);
        how = "time";
        break;
      }
    }
    if (exit === null) exit = F.b[last].c * (1 - sg * slip);
    const outMin = F.min[last];
    const qty = Math.max(1, Math.floor(notional / entry));
    const gross = (exit - entry) * sg * qty;
    const paid = cost(entry, exit, qty, long);
    const per = risk * qty;
    trades.push({ symbol, engine, date, min: F.min[i], at: F.b[j0].t, outMin, side: s.side, how, R: r3((gross - paid) / per), grossR: r3(gross / per), costR: r3(paid / per), mfeR: r2(mfe), maeR: r2(mae), ...(s.tag ? { tag: s.tag } : {}) });
  }
  return { trades, skipped };
}

/** The same moments and stop distances, sides drawn by a coin. */
function coinSignals(/** @type {FrameOut} */ F, /** @type {Signal[]} */ signals, /** @type {number} */ seed) {
  const next = rng(seed);
  return (signals || []).map((s) => {
    const ref = F.b[s.i].c;
    const dist = Math.abs(ref - s.stop);
    const rr = num(s.rr) && s.rr > 0 ? s.rr : num(s.target) && dist > 0 ? Math.abs(s.target - ref) / dist : 1.5;
    const side = next() < 0.5 ? "long" : "short";
    return { i: s.i, side, stop: side === "long" ? ref - dist : ref + dist, rr, key: s.key ? `${s.key}~${side}` : side };
  });
}

/* ============================================================ the figures */

/** Wilson's 95% range for a share. */
function wilson(/** @type {number} */ k, /** @type {number} */ n) {
  if (!n) return [null, null];
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const h = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [r1(((c - h) / d) * 100), r1(((c + h) / d) * 100)];
}

/**
 * Trades are summed by day as they arrive, never kept: a year of a hundred stocks with the coin is hundreds of thousands
 * of trades, and the server's memory is capped. Every figure below is worked out from these day sums.
 */
function newAcc() {
  return { days: new Map(), stocks: new Set(), skipped: 0 };
}
function addTrades(/** @type {NewAccOut} */ acc, /** @type {Trade[]} */ trades) {
  for (const t of trades || []) {
    let d = acc.days.get(t.date);
    if (!d) acc.days.set(t.date, (d = { n: 0, won: 0, sum: 0, gw: 0, gl: 0, falseN: 0, stop: 0, target: 0, time: 0 }));
    d.n += 1;
    d.sum += t.R;
    if (t.R > 0) {
      d.won += 1;
      d.gw += t.R;
    } else d.gl -= t.R;
    if (t.how === "stop" && !(t.mfeR >= RULES.falseR)) d.falseN += 1;
    if (t.how in d) d[t.how] += 1;
    acc.stocks.add(t.symbol);
  }
  return acc;
}
const accOf = (/** @type {{ symbol: string, date: string, R: number, how: string, mfeR: number }[]} */ trades) => addTrades(newAcc(), trades);

/**
 * The core figures, from the day sums of the sessions in [from, to) (both optional).
 * @returns {CoreResult}
 */
function core(/** @type {NewAccOut} */ acc, /** @type {{ from?: string | null, to?: string | null }} */ { from = null, to = null } = {}) {
  const dates = [...acc.days.keys()].filter((d) => (!from || d >= from) && (!to || d < to)).sort();
  /** @type {Record<string, number>} */ const T = { n: 0, won: 0, sum: 0, gw: 0, gl: 0, falseN: 0, stop: 0, target: 0, time: 0 };
  let peak = 0;
  let run = 0;
  let dd = 0;
  /** @type {number[]} */ const totals = [];
  /** @type {Map<string, { month: string, n: number, totalR: number }>} */ const byMonth = new Map();
  for (const date of dates) {
    const d = acc.days.get(date);
    for (const k of Object.keys(T)) T[k] += d[k];
    // the running R curve at each day's end
    run += d.sum;
    peak = Math.max(peak, run);
    dd = Math.max(dd, peak - run);
    totals.push(d.sum);
    const m = date.slice(0, 7);
    const x = byMonth.get(m) || { month: m, n: 0, totalR: 0 };
    x.n += d.n;
    x.totalR += d.sum;
    byMonth.set(m, x);
  }
  const n = T.n;
  if (!n) return /** @type {CoreResult} */ ({ n: 0 });
  // a t-statistic over whole sessions: each day's total R is one observation (stocks on one day move together)
  const D = totals.length;
  const mean = totals.reduce((a, x) => a + x, 0) / D;
  const sd = D > 1 ? Math.sqrt(totals.reduce((a, x) => a + (x - mean) ** 2, 0) / (D - 1)) : 0;
  const t = D > 1 && sd > 0 ? mean / (sd / Math.sqrt(D)) : null;
  const months = [...byMonth.values()].map((x) => ({ month: x.month, n: x.n, totalR: r2(x.totalR), avgR: r3(x.totalR / x.n) }));
  return {
    n,
    sessions: D,
    hitPct: r1((T.won / n) * 100),
    hitRange: wilson(T.won, n),
    avgR: r3(T.sum / n),
    totalR: r2(T.sum),
    profitFactor: T.gl > 0 ? r2(T.gw / T.gl) : null,
    maxDrawdownR: r2(dd),
    falsePct: r1((T.falseN / n) * 100),
    stopPct: r1((T.stop / n) * 100),
    targetPct: r1((T.target / n) * 100),
    timePct: r1((T.time / n) * 100),
    t: r2(t),
    monthsUpPct: months.length ? r1((months.filter((x) => x.totalR > 0).length / months.length) * 100) : null,
    months,
  };
}

/** The date at which the latest 30% of the sessions begins. */
function cutOf(/** @type {string[]} */ dates, /** @type {number} */ split = RULES.split) {
  const all = [...new Set(dates)].sort();
  if (all.length < 2) return null;
  return all[Math.min(all.length - 1, Math.floor(all.length * split))];
}

/** Everything for one engine: its figures, its two parts, its coin, and the verdict in words. */
function judge(/** @type {NewAccOut} */ acc, /** @type {NewAccOut} */ coinAcc, /** @type {{ cut?: string | null }} */ { cut = null } = {}) {
  const all = core(acc);
  const earlier = cut ? core(acc, { to: cut }) : /** @type {CoreResult} */ ({ n: 0 });
  const latest = cut ? core(acc, { from: cut }) : /** @type {CoreResult} */ ({ n: 0 });
  const coin = coinAcc ? core(coinAcc) : /** @type {CoreResult} */ ({ n: 0 });
  /** @returns {CoreResult} */
  const strip = (/** @type {CoreOut} */ x) => {
    if (!x || !x.n) return /** @type {CoreResult} */ ({ n: 0 });
    const { months, ...rest } = x;
    void months;
    return rest;
  };
  const P = RULES.pass;
  let verdict = "not proven";
  let why = "";
  if (!all.n) why = "No trades.";
  else if (all.n < P.trades || /** @type {number} */ (all.sessions) < P.sessions) why = `Too few: ${all.n} trades over ${all.sessions} sessions (needs ${P.trades} over ${P.sessions}).`;
  else if (all.avgR < 0 && num(all.t) && all.t <= -P.lose) {
    verdict = "loses money";
    why = `${all.avgR}R a trade after costs, t ${all.t}: more than chance explains.`;
  } else if (!(all.avgR > 0 && num(all.t) && all.t >= P.t)) why = `${all.avgR > 0 ? "+" : ""}${all.avgR}R a trade, t ${all.t ?? "—"}: chance explains it.`;
  else if (!(earlier.avgR > 0 && latest.avgR > 0)) why = "In profit overall, but not in both the earlier and the latest part.";
  else if (coin.n && !(all.avgR >= coin.avgR + P.overCoin)) why = `No better than its own coin (${coin.avgR}R a trade): the choice of side adds nothing.`;
  else {
    verdict = "passes the bench";
    why = `+${all.avgR}R a trade after costs over ${all.n} trades and ${all.sessions} sessions, t ${all.t}, in profit in both parts, ${coin.n ? `${r3(all.avgR - coin.avgR)}R better than its coin` : "no coin run"}. A measured past, not a promise.`;
  }
  return { verdict, why, skipped: acc.skipped, stocks: acc.stocks.size, ...all, earlier: strip(earlier), latest: strip(latest), coin: strip(coin) };
}

/* ============================================================ many engines tested at once (4 Dec 2026) */

/** One-sided p-value of a Student t with df degrees of freedom (a close approximation; exact enough for a verdict). */
function pOfT(/** @type {number | null} */ t, /** @type {number} */ df) {
  if (!num(t) || !(df > 0)) return null;
  const z = (t * (1 - 1 / (4 * df))) / Math.sqrt(1 + (t * t) / (2 * df));
  // the normal tail (Abramowitz & Stegun 26.2.17)
  const x = Math.abs(z);
  const k = 1 / (1 + 0.2316419 * x);
  const tail = (Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI)) * k * (0.31938153 + k * (-0.356563782 + k * (1.781477937 + k * (-1.821255978 + k * 1.330274429))));
  return z >= 0 ? tail : 1 - tail;
}

/**
 * Holm's step-down rule over a family of tests: with 20 engines judged at t ≥ 2, about one could pass by luck alone. Each
 * row gets `strict`: its p-value, the family size and whether it still passes once the number of engines tried is counted.
 * The plain verdict is kept exactly as it was; `strict` is an extra, stricter reading used by the ship gate.
 * @param rows - [{ id, verdict, t, sessions }]   @param passWord the verdict that counts as a pass
 * @template {{ verdict?: string, t?: number | null, sessions?: number, strict?: object }} R
 * @param {R[]} rows
 */
function holm(rows, /** @type {{ alpha?: number, passWord?: string, tOf?: (r: R) => number | null | undefined, dfOf?: (r: R) => number }} */ { alpha = 0.025, passWord = "passes the bench", tOf = (r) => r.t, dfOf = (r) => (r.sessions || 0) - 1 } = {}) {
  const tested = rows.map((r) => ({ r, p: pOfT(/** @type {number} */ (tOf(r)), dfOf(r)) })).filter((x) => num(x.p));
  const m = tested.length;
  const order = [...tested].sort((a, z) => /** @type {number} */ (a.p) - /** @type {number} */ (z.p));
  /** @type {Set<R>} */ const kept = new Set();
  for (let k = 0; k < order.length; k += 1) {
    if (/** @type {number} */ (order[k].p) <= alpha / (m - k)) kept.add(order[k].r);
    else break;
  }
  for (const r of rows) {
    const x = tested.find((y) => y.r === r);
    const pass = r.verdict === passWord && kept.has(r);
    r.strict = {
      pass,
      p: x ? Math.round(/** @type {number} */ (x.p) * 10000) / 10000 : null,
      family: m,
      why: r.verdict !== passWord ? "Does not pass the plain bench." : pass ? `Still passes with ${m} engines tried at once (Holm, one-sided 2.5%).` : `Passes on its own, but with ${m} engines tried at once a result this strong can come by luck (p ${x ? /** @type {number} */ (x.p).toFixed(4) : "—"}).`,
    };
  }
  return rows;
}

/* ============================================================ the engines' calls, bar by bar */

/** The set-up detector's signals (market/setups.js), exactly as the live scanner reads them. */
function setupSignals(/** @type {Bar[]} */ bars) {
  const P = SU.prep(bars);
  /** @type {Signal[]} */ const out = [];
  for (let i = 1; i < P.n - 1; i += 1) {
    if (P.sess[i] < 1) continue; // yesterday's levels are needed
    for (const s of SU.detect(P, i)) out.push({ i, side: s.side, stop: s.stop, rr: s.rr, hold: s.hold || null, key: `${s.id}:${s.side}`, id: s.id, quality: s.quality });
  }
  return { P, signals: out };
}

/**
 * Stocks of the Day's rule calls (market/daypicks.js): at each decision bar, an eligible stock with MIN_CALL points and
 * MIN_MARGIN ahead of the other side, once per stock and side a day, with the plan's stop and target. The live list
 * also ranks the stocks against each other and keeps the top few; the bench takes every call that qualifies.
 * @param proxy  the market's move (daypicks.addToMarket over the whole universe)
 */
function daypickSignals(/** @type {Bar[]} */ bars, /** @type {Map<string, Proxy>} */ proxy) {
  const A = DP.analyse(bars);
  /** @type {OutRow[]} */ const out = [];
  /** @type {number[]} */ const starts = [];
  for (let i = 0; i < bars.length; i += 1) if (A.start[i] === i) starts.push(i);
  /** @type {DayBar[]} */ const daily = [];
  /** @type {CumBySlotOut[]} */ const earlier = [];
  for (let k = 0; k < starts.length; k += 1) {
    const a = starts[k];
    const z = (k + 1 < starts.length ? starts[k + 1] : bars.length) - 1;
    const date = A.date[a];
    const st = daily.length >= 15 ? DP.dayStats(daily.slice(-260)) : null;
    if (st && z - a >= 40) {
      for (const slot of DP.DECIDE) {
        let i = a + slot;
        while (i > a && i <= z && A.slot[i] > slot) i -= 1;
        if (i > z || A.slot[i] !== slot || i >= z) continue;
        const r = DP.readAt(A, i, st, { mkt: DP.marketAt(proxy, date, slot), usual: DP.usualCumOf(earlier, slot), earlier });
        if (!r || !DP.eligible(r).ok) continue;
        const best = DP.bestSide(r);
        if (!(best.score >= DP.MIN_CALL && best.margin >= DP.MIN_MARGIN)) continue;
        const plan = DP.planFor(r, best.side, { above: [], below: [] });
        if (!plan.ok) continue;
        out.push({ i, side: best.side > 0 ? "long" : "short", stop: plan.stop, rr: plan.rr, key: best.side > 0 ? "long" : "short" });
      }
    }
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
    earlier.push(DP.cumBySlot(A, a, z));
    if (earlier.length > 12) earlier.shift();
  }
  return out;
}

/**
 * A naive yardstick, so the engines have something plain to beat: at 9:45 AM, go the way the first half hour went
 * (needs a move of at least 0.3%), stop beyond the half hour's far end, 1.5R.
 */
function naiveSignals(/** @type {FrameOut} */ F) {
  /** @type {OutRow[]} */ const out = [];
  let a = 0;
  for (let i = 0; i < F.n; i += 1) {
    if (i > 0 && F.day[i] !== F.day[i - 1]) a = i;
    if (F.min[i] !== 9 * 60 + 40) continue; // the 9:40 bar closes at 9:45
    const open = F.b[a].o;
    const move = (F.b[i].c - open) / open;
    if (Math.abs(move) < 0.003) continue;
    let hi = -Infinity;
    let lo = Infinity;
    for (let k = a; k <= i; k += 1) {
      hi = Math.max(hi, F.b[k].h);
      lo = Math.min(lo, F.b[k].l);
    }
    out.push(move > 0 ? { i, side: "long", stop: lo, rr: 1.5 } : { i, side: "short", stop: hi, rr: 1.5 });
  }
  return out;
}

/** The engines on the bench, in the order shown. */
const ENGINES = [
  { id: "daypicks", name: "Stocks of the Day (rules)", what: "The Research tab's intraday long/short list: its point rules, eligibility and plan." },
  { id: "setups", name: "Set-ups, all together", what: "Every set-up the live scanner looks for (market/setups.js), as one engine." },
  ...Object.entries(SU.NAMES).map(([id, name]) => ({ id: `setup:${id}`, name: `Set-up: ${name}`, what: "One set-up of the live scanner, on its own." })),
  { id: "naive", name: "Yardstick: go with the first half hour", what: "Not an engine of the desk: a plain rule every engine should beat." },
  // the trader's edge, layer v1 (4 Dec 2026): new set-ups beside the old ones, nothing old changed (market/traderedge.js)
  { id: "edge:all", name: "Trader's edge v1, all together", what: "Structure, timeframes, VWAP, volume profile, zones and the opening range, read by regime." },
  ...Object.entries(TE.SETUPS).map(([id, name]) => ({ id: `edge:${id}`, name: `Trader's edge v1: ${name}`, what: "One set-up of the trader's-edge layer, on its own." })),
  { id: "stack", name: "Regime ensemble v1 (walk-forward)", what: "Takes a call from any engine only in a market regime where that engine made money after costs in the earlier months (pooled over every stock, never the month it trades)." },
  { id: "stack2", name: "Weighted ensemble v2 (walk-forward, agreement)", what: "Scores every call by its engine's shrunk average R in that regime over the earlier months, adds the scores of other engines calling the same side on the same stock in the last 30 minutes, and takes it only when the total clears a bar." },
];
const STACK_RULES = { minTrades: 40, minAvgR: 0.05 };

/**
 * One stock through every engine, added into the running sums.
 * @param accs - { [engineId]: { acc, coin } } (made here on first use)
 */
/**
 * Work out a stock's frame, readings and every engine's signals ONCE, for all three passes (4 Dec 2026: the set-up
 * detector alone took about 270 ms a stock-year and ran three times). `comp` is the ensemble's tagged list, slimmed to the
 * fields the simulator reads, so it can be kept for every stock between pass 2 and pass 3 without much memory.
 */
const slim = (/** @type {Signal} */ s) => ({ i: s.i, side: s.side, stop: s.stop, target: s.target, rr: s.rr, hold: s.hold || null, key: s.key, engine: s.engine, tag: s.tag });
/**
 * @param member  (date) → does the stock count that day (market/asof.js); without it every day counts
 * @returns {PrepareResult}
 */
function prepare(/** @type {Bar[]} */ bars, /** @type {Map<string, Proxy> | null} */ proxy = null, /** @type {{ member?: ((date: string) => boolean | null) | null }} */ { member = null } = {}) {
  const F = frame(bars);
  if (F.n < 200) return /** @type {PrepareResult} */ ({ F, n: F.n });
  const X = TE.readings(F.b);
  const { P, signals } = setupSignals(F.b);
  const keep = (/** @type {Signal[]} */ list) => (member ? list.filter((s) => member(F.day[s.i])) : list);
  const su = keep(signals);
  const dp = proxy ? keep(daypickSignals(F.b, proxy)) : null;
  const ed = keep(TE.signals(F.b, { X }));
  /** @type {Signal[]} */ const comp = [];
  const tag = (/** @type {string} */ id, /** @type {Signal[]} */ list) => {
    for (const s of list) comp.push(slim({ ...s, engine: id, tag: TE.regimeOf(X, s.i), key: `${id}|${s.side}` }));
  };
  for (const id of Object.keys(SU.NAMES)) tag(`setup:${id}`, su.filter((s) => s.id === id));
  if (dp) tag("daypicks", dp);
  for (const id of Object.keys(TE.SETUPS)) tag(`edge:${id}`, ed.filter((s) => s.id === id));
  return { F, X, P, n: F.n, su, dp, ed, comp, keep };
}

function benchStock(/** @type {Record<string, { acc: NewAccOut, coin: NewAccOut }>} */ accs, /** @type {string} */ symbol, /** @type {Bar[]} */ bars, /** @type {{ proxy?: Map<string, Proxy> | null, cost?: (entry: number, exit: number, qty: number, long: boolean) => number, seeds?: number, prep?: PrepareOut | null, onTrades?: ((id: string, trades: Trade[]) => void) | null }} */ { proxy = null, cost = roughCost, seeds = RULES.seeds, prep = null, onTrades = null } = {}) {
  const P = prep || prepare(bars, proxy);
  const F = P.F;
  if (P.n < 200) return accs;
  const run = (/** @type {string} */ id, /** @type {Signal[]} */ signals) => {
    const box = accs[id] || (accs[id] = { acc: newAcc(), coin: newAcc() });
    const sim = simulate(F, signals, { symbol, engine: id, cost });
    addTrades(box.acc, sim.trades);
    if (onTrades) onTrades(id, sim.trades);
    box.acc.skipped += sim.skipped;
    for (let k = 1; k <= seeds; k += 1) addTrades(box.coin, simulate(F, coinSignals(F, signals, k * 7919 + symbol.length), { symbol, engine: `${id}~coin`, cost }).trades);
  };
  const { su, ed } = P;
  run("setups", su);
  for (const id of Object.keys(SU.NAMES)) run(`setup:${id}`, su.filter((s) => s.id === id));
  if (P.dp) run("daypicks", P.dp);
  run("naive", P.keep(naiveSignals(F)));
  run("edge:all", ed);
  for (const id of Object.keys(TE.SETUPS)) run(`edge:${id}`, ed.filter((s) => s.id === id));
  return accs;
}

/** Every single engine's signals on one stock, each tagged with the market regime of its bar (for the ensemble). */
function componentSignals(/** @type {FrameOut} */ F, /** @type {ReadingsOut} */ X, /** @type {Map<string, Proxy>} */ proxy) {
  /** @type {Signal[]} */ const out = [];
  const tag = (/** @type {string} */ id, /** @type {Signal[]} */ list) => {
    for (const s of list) out.push({ ...s, engine: id, tag: TE.regimeOf(X, s.i), key: `${id}|${s.side}` });
  };
  const { signals: su } = setupSignals(F.b);
  for (const id of Object.keys(SU.NAMES)) tag(`setup:${id}`, su.filter((s) => s.id === id));
  if (proxy) tag("daypicks", daypickSignals(F.b, proxy));
  const ed = TE.signals(F.b, { X });
  for (const id of Object.keys(TE.SETUPS)) tag(`edge:${id}`, ed.filter((/** @type {Signal} */ s) => s.id === id));
  return out;
}

/**
 * The ensemble's evidence: every single engine's trades on one stock, summed by engine × regime × month. Pass 2 of the
 * runner fills this for every stock first, so the ensemble's weights are pooled over the whole universe.
 */
function tallyStock(/** @type {Map<string, { n: number, sum: number }>} */ tally, /** @type {string} */ symbol, /** @type {Bar[]} */ bars, /** @type {{ proxy?: Map<string, Proxy> | null, cost?: (entry: number, exit: number, qty: number, long: boolean) => number, prep?: PrepareOut | null }} */ { proxy = null, cost = roughCost, prep = null } = {}) {
  const P = prep || prepare(bars, proxy);
  if (P.n < 200) return tally;
  const F = P.F;
  /** @type {Map<string, Signal[]>} */ const byEngine = new Map();
  for (const s of P.comp) {
    if (!byEngine.has(/** @type {string} */ (s.engine))) byEngine.set(/** @type {string} */ (s.engine), []);
    /** @type {Signal[]} */ (byEngine.get(/** @type {string} */ (s.engine))).push(s);
  }
  for (const [id, list] of byEngine) {
    for (const t of simulate(F, list, { symbol, engine: id, cost }).trades) {
      const k = `${id}|${t.tag}|${t.date.slice(0, 7)}`;
      const x = tally.get(k) || { n: 0, sum: 0 };
      x.n += 1;
      x.sum += t.R;
      tally.set(k, x);
    }
  }
  return tally;
}

/** From the tally: may `engine` be followed in `regime` during `month`? Only months strictly before it count. */
function stackWeights(/** @type {Map<string, { n: number, sum: number }>} */ tally, /** @type {{ minTrades?: number, minAvgR?: number }} */ { minTrades = STACK_RULES.minTrades, minAvgR = STACK_RULES.minAvgR } = {}) {
  /** @type {Map<string, [string, number, number][]>} */ const by = new Map(); // engine|regime → [[month, n, sum]] sorted
  for (const [k, x] of tally) {
    const cut = k.lastIndexOf("|");
    const er = k.slice(0, cut);
    if (!by.has(er)) by.set(er, []);
    /** @type {[string, number, number][]} */ (by.get(er)).push([k.slice(cut + 1), x.n, x.sum]);
  }
  for (const list of by.values()) list.sort((a, z) => (a[0] < z[0] ? -1 : 1));
  /** @type {Map<string, boolean>} */ const memo = new Map();
  return (/** @type {string} */ engine, /** @type {string} */ regime, /** @type {string} */ month) => {
    const key = `${engine}|${regime}|${month}`;
    if (memo.has(key)) return memo.get(key);
    let n = 0;
    let sum = 0;
    for (const [m, k, v] of by.get(`${engine}|${regime}`) || []) {
      if (m >= month) break;
      n += k;
      sum += v;
    }
    const ok = n >= minTrades && sum / n >= minAvgR;
    memo.set(key, ok);
    return ok;
  };
}

/**
 * Ensemble v2's weights (4 Dec 2026): an engine's average R in a regime over the months BEFORE the one traded, shrunk towards
 * zero by STACK2.shrink trades (so 40 trades at +0.2R count +0.1R, and a handful count almost nothing).
 */
const STACK2 = { shrink: 40, window: 6, bar: 0.08 };
function stackScores(/** @type {Map<string, { n: number, sum: number }>} */ tally, /** @type {{ shrink?: number }} */ { shrink = STACK2.shrink } = {}) {
  /** @type {Map<string, [string, number, number][]>} */ const by = new Map();
  for (const [k, x] of tally) {
    const cut = k.lastIndexOf("|");
    const er = k.slice(0, cut);
    if (!by.has(er)) by.set(er, []);
    /** @type {[string, number, number][]} */ (by.get(er)).push([k.slice(cut + 1), x.n, x.sum]);
  }
  for (const list of by.values()) list.sort((a, z) => (a[0] < z[0] ? -1 : 1));
  /** @type {Map<string, number>} */ const memo = new Map();
  return (/** @type {string} */ engine, /** @type {string} */ regime, /** @type {string} */ month) => {
    const key = `${engine}|${regime}|${month}`;
    if (memo.has(key)) return memo.get(key);
    let n = 0;
    let sum = 0;
    for (const [m, k, v] of by.get(`${engine}|${regime}`) || []) {
      if (m >= month) break;
      n += k;
      sum += v;
    }
    const w = sum / (n + shrink);
    memo.set(key, w);
    return w;
  };
}

/** Ensemble v2 on one stock: each call's own score plus the positive scores of other engines on the same side in the last 30 minutes. */
function benchStack2(/** @type {BenchStockOut} */ accs, /** @type {string} */ symbol, /** @type {Bar[]} */ bars, /** @type {BenchStack2Args} */ { proxy = null, cost = roughCost, seeds = RULES.seeds, score, comp = null } = /** @type {BenchStack2Args} */ ({})) {
  const F = frame(bars);
  if (F.n < 200 || typeof score !== "function") return accs;
  const list = [...(comp || prepare(bars, proxy).comp)].sort((a, z) => a.i - z.i);
  const scored = list.map((s) => ({ s, w: score(/** @type {string} */ (s.engine), /** @type {string} */ (s.tag), F.day[s.i].slice(0, 7)) }));
  /** @type {Signal[]} */ const picked = [];
  for (let k = 0; k < scored.length; k += 1) {
    const { s, w } = scored[k];
    if (!(w > 0)) continue;
    let total = w;
    const seen = new Set([s.engine]);
    for (let j = k - 1; j >= 0 && s.i - scored[j].s.i <= STACK2.window; j -= 1) {
      const o = scored[j];
      if (o.s.side === s.side && o.w > 0 && !seen.has(o.s.engine) && F.day[o.s.i] === F.day[s.i]) {
        total += o.w;
        seen.add(o.s.engine);
      }
    }
    if (total >= STACK2.bar) picked.push({ ...s, key: `stack2|${s.side}` });
  }
  const box = accs.stack2 || (accs.stack2 = { acc: newAcc(), coin: newAcc() });
  const sim = simulate(F, picked, { symbol, engine: "stack2", cost });
  addTrades(box.acc, sim.trades);
  box.acc.skipped += sim.skipped;
  for (let k = 1; k <= seeds; k += 1) addTrades(box.coin, simulate(F, coinSignals(F, picked, k * 7919 + symbol.length), { symbol, engine: "stack2~coin", cost }).trades);
  return accs;
}

/** The ensemble on one stock (pass 3): only the calls its walk-forward weights allow, traded under the same rules. */
/** @param comp optional: the stock's `prepare(...).comp` kept from pass 2 (then only the frame is rebuilt) */
function benchStack(/** @type {BenchStockOut} */ accs, /** @type {string} */ symbol, /** @type {Bar[]} */ bars, /** @type {BenchStackArgs} */ { proxy = null, cost = roughCost, seeds = RULES.seeds, follow, comp = null } = /** @type {BenchStackArgs} */ ({})) {
  const F = frame(bars);
  if (F.n < 200 || typeof follow !== "function") return accs;
  const picked = (comp || prepare(bars, proxy).comp)
    .filter((s) => follow(/** @type {string} */ (s.engine), /** @type {string} */ (s.tag), F.day[s.i].slice(0, 7)))
    .map((s) => ({ ...s, key: `stack|${s.side}` }));
  const box = accs.stack || (accs.stack = { acc: newAcc(), coin: newAcc() });
  const sim = simulate(F, picked, { symbol, engine: "stack", cost });
  addTrades(box.acc, sim.trades);
  box.acc.skipped += sim.skipped;
  for (let k = 1; k <= seeds; k += 1) addTrades(box.coin, simulate(F, coinSignals(F, picked, k * 7919 + symbol.length), { symbol, engine: "stack~coin", cost }).trades);
  return accs;
}

/** The whole bench, from the running sums of every engine. */
function report(/** @type {Record<string, { acc: NewAccOut, coin: NewAccOut }>} */ accs, /** @type {{ cut?: string | null }} */ { cut = null } = {}) {
  /** @type {Set<string>} */ const dates = new Set();
  for (const x of Object.values(accs)) for (const d of x.acc.days.keys()) dates.add(d);
  const at = cut || cutOf([...dates]);
  const rows = ENGINES.filter((e) => accs[e.id]).map((e) => ({ id: e.id, name: e.name, what: e.what, ...judge(accs[e.id].acc, accs[e.id].coin, { cut: at }) }));
  holm(rows.filter((r) => r.n));
  const all = [...dates].sort();
  // ship only what beats the baseline (4 Dec 2026): each new layer against the best of the old engines and the yardstick, on the
  // latest part (the sessions no rule was tuned on)
  const lat = (/** @type {string} */ id) => /** @type {CoreResult} */ (rows.find((r) => r.id === id)?.latest || {});
  const old = rows.filter((r) => r.id === "daypicks" || r.id === "setups" || r.id.startsWith("setup:") || r.id === "naive").filter((r) => r.latest && r.latest.n);
  const best = old.sort((a, z) => (z.latest.avgR ?? -9) - (a.latest.avgR ?? -9))[0] || null;
  const versus = ["edge:all", "stack", "stack2"].filter((id) => rows.some((r) => r.id === id)).map((id) => {
    const r = rows.find((x) => x.id === id);
    const mine = lat(id);
    // to lead it must also pass once the number of engines tried is counted, and fall no deeper and earn no less per
    // rupee lost than the old engine it replaces (4 Dec 2026)
    const b = /** @type {CoreResult} */ (best ? best.latest : {});
    const checks = {
      avgR: Boolean(best && mine.n && mine.avgR > b.avgR),
      passes: /** @type {NonNullable<typeof r>} */ (r).verdict === "passes the bench",
      strict: Boolean(/** @type {HolmRow} */ (/** @type {unknown} */ (r)).strict && /** @type {{ pass?: boolean }} */ (/** @type {HolmRow} */ (/** @type {unknown} */ (r)).strict).pass),
      drawdown: !num(b.maxDrawdownR) || (num(mine.maxDrawdownR) && mine.maxDrawdownR <= b.maxDrawdownR),
      profitFactor: !num(b.profitFactor) || (num(mine.profitFactor) && mine.profitFactor >= b.profitFactor),
    };
    const beats = Object.values(checks).every(Boolean);
    return { id, latestAvgR: mine.avgR ?? null, latestTrades: mine.n || 0, latestDrawdownR: mine.maxDrawdownR ?? null, latestProfitFactor: mine.profitFactor ?? null, baseline: best ? { id: best.id, latestAvgR: b.avgR, latestDrawdownR: b.maxDrawdownR ?? null, latestProfitFactor: b.profitFactor ?? null } : null, checks, beats, ship: beats ? "leads where it passes" : "kept running, given no weight" };
  });
  return { version: VERSION, rules: RULES, sessions: all.length, from: all[0] || null, to: all[all.length - 1] || null, cut: at, rows, versus };
}

module.exports = { VERSION, RULES, ENGINES, pOfT, holm, prepare, STACK2, stackScores, benchStack2, componentSignals, tallyStock, stackWeights, benchStack, roughCost, rng, frame, simulate, wilson, newAcc, addTrades, accOf, core, cutOf, judge, setupSignals, benchStock, report };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {import("../types/market").DayBar} DayBar */
/** @typedef {import("./dailyfc").FiguresCalibrationRow} FiguresCalibrationRow */
/** @typedef {import("./dailyfc").FiguresOut} FiguresOut */
/** @typedef {import("./daypicks").CumBySlotOut} CumBySlotOut */
/** @typedef {import("./setups").PrepOut} PrepOut */
/** @typedef {import("./traderedge").ReadingsOut} ReadingsOut */
/** @typedef {NonNullable<HolmRow["drift"]>} HolmRowDrift */
/** @typedef {NonNullable<HolmRow["lin"]>} HolmRowLin */
/** @typedef {NonNullable<HolmRow["v2"]>} HolmRowV2 */
/** @typedef {NonNullable<HolmRow["rule"]>} HolmRowRule */
/** @typedef {NonNullable<HolmRow["chosen"]>} HolmRowChosen */
/** @typedef {NonNullable<HolmRow["trees"]>} HolmRowTrees */
/** @typedef {NonNullable<ReturnType<typeof newAcc>>} NewAccOut */
/** @typedef {NonNullable<HolmRow["strict"]>} HolmRowStrict */
/** @typedef {NonNullable<HolmRow["weights"]>} HolmRowWeights */
/** @typedef {NonNullable<HolmRow["v1"]>} HolmRowV1 */
/** @typedef {Record<string, string | number | boolean | (number | CoreMonth)[] | Record<string, number | (number | FiguresCalibrationRow)[] | null> | null>} HolmRow a row of one of the benches, read by name */
/** @typedef {NonNullable<ReturnType<typeof frame>>} FrameOut */
/** @typedef {{ i: number, side: string, stop: number, rr: number, hold?: number | null, key?: string, id?: string, quality?: number, target?: undefined, engine?: string, tag?: string | Tag, why?: string[] }} Signal */
/** @typedef {{ setup: string, backdrop: string, bucket: string, band: string, rr: number, i: number, stop: number, hold: number | null }} Tag */
/** @typedef {{ symbol: string, engine?: string, date: string, min?: number, at?: number, outMin?: number, side?: string, how: string, R: number, grossR?: number, costR?: number, mfeR: number, maeR?: number, tag?: string | Tag }} Trade */
/** @typedef {NonNullable<ReturnType<typeof core>>} CoreOut */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof core>>["months"]>[number]} CoreMonth */
/** @typedef {{ id: string, h: number, name: string, model: FiguresOut, edge: Edge, walk: FiguresOut, drift: Drift, lin: Drift, v1: Drift | null, v2: Drift | null, rule: { calls: number, dHitPct: number, t: number }, chosen: { folds: number, none: number, drift: number, ridge: number, trees: number }, trees: { folds: number, cutPct: number }, verdict: string, why: string }} Shape */
/** @typedef {{ windows: number, dHitPct: number, t: number | null, missSkill: number, tMiss: number | null }} Edge */
/** @typedef {{ n: number, rmsePct: number, hitPct: number | null, t: number | null, rmseSkill: number, band68Pct: number }} Drift */
/** @typedef {{ r15: number, n15: number, fromOpen: number, n: number }} Proxy */
/** @typedef {NonNullable<ReturnType<typeof prepare>>} PrepareOut */
/** @typedef {NonNullable<ReturnType<typeof benchStock>> & { stack?: { acc: NewAccOut, coin: NewAccOut }, stack2?: { acc: NewAccOut, coin: NewAccOut } }} BenchStockOut */
/** @typedef {{ proxy?: Map<string, Proxy> | null, cost?: (entry: number, exit: number, qty: number, long: boolean) => number, seeds?: number, score: (engine: string, regime: string, month: string) => number, comp?: Signal[] | null }} BenchStack2Args */
/** @typedef {{ proxy?: Map<string, Proxy> | null, cost?: (entry: number, exit: number, qty: number, long: boolean) => number, seeds?: number, follow: (engine: string, regime: string, month: string) => boolean, comp?: Signal[] | null }} BenchStackArgs */
/** @typedef {{ i: number, side: string, stop: number, rr: number, key?: string }} OutRow */
/** @typedef {{ n: number, sessions?: number, hitPct?: number, hitRange?: (number | null)[], avgR: number, totalR?: number, profitFactor?: number | null, maxDrawdownR?: number, falsePct?: number, stopPct?: number, targetPct?: number, timePct?: number, t?: number | null, monthsUpPct?: number | null, months?: Month[] }} CoreResult */
/** @typedef {{ month: string, n: number, totalR: number, avgR: number }} Month */
/** @typedef {{ F: FrameOut, X: ReadingsOut, P: PrepOut, n: number, su: Signal[], dp: OutRow[] | null, ed: Signal[], comp: Signal[], keep: (list: Signal[]) => Signal[] }} PrepareResult */
