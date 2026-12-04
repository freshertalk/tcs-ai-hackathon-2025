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
//     "passes the bench"  ≥ 100 trades over ≥ 20 sessions, average R after costs above 0 with t ≥ 2, above 0 in both the
//                          earlier and the latest part, and at least 0.05R a trade better than its coin
//     "loses money"       average R below 0 with t ≤ −2
//     "not proven"        everything else (too few trades, or a result that chance explains)
//
// Pure: no clock, no network, no records, no AI, no order. It replays history; it is not a record of anything traded.

const { exitMinFor } = require("./session");
const SU = require("./setups");
const DP = require("./daypicks");
const TE = require("./traderedge");

const IST = 5.5 * 3600 * 1000;
const VERSION = 2; // 2 (4 Dec 2026): the trader's-edge layer and the regime ensemble joined the bench
const RULES = {
  version: VERSION,
  fill: "Signal at a 5-minute bar's close; entry at the next bar's open, moved against the trade by the slippage allowance.",
  slipPct: 0.02,
  notional: 100000,
  exit: "Out at the stop (first when one bar holds both), the target, or the open of the first bar at or after the last 5-minute mark before the broker's square-off.",
  costs: "Zerodha-style intraday equity charges on ₹1 lakh a trade (brokerage, STT, exchange, SEBI, GST, stamp), plus 0.02% slippage on each market-order leg.",
  split: 0.7,
  falseR: 0.5,
  pass: { trades: 100, sessions: 20, t: 2, overCoin: 0.05 },
  seeds: 8,
};

const num = (x) => typeof x === "number" && Number.isFinite(x);
const r2 = (x) => (num(x) ? Math.round(x * 100) / 100 || 0 : null);
const r3 = (x) => (num(x) ? Math.round(x * 1000) / 1000 || 0 : null);
const r1 = (x) => (num(x) ? Math.round(x * 10) / 10 || 0 : null);
const dateOf = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minOf = (ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const exitMemo = new Map();
const exitOf = (date) => {
  if (!exitMemo.has(date)) exitMemo.set(date, exitMinFor(date));
  return exitMemo.get(date);
};

/** A rough stand-in for the charges when the caller hands none in (about 0.1% of the turnover). */
const roughCost = (entry, exit, qty) => 0.0005 * (entry + exit) * qty;

/** Park–Miller: the coin repeats run after run. */
function rng(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** Clean, sorted bars with their IST date and minute. */
function frame(bars) {
  const b = (bars || []).filter((x) => x && num(x.t) && num(x.o) && num(x.h) && num(x.l) && num(x.c) && x.c > 0).sort((a, z) => a.t - z.t);
  return { b, n: b.length, day: b.map((x) => dateOf(x.t)), min: b.map((x) => minOf(x.t)) };
}

/**
 * Trade a stock's calls under the bench's rules.
 * @param F        frame(bars)
 * @param signals  [{ i, side: "long"|"short", stop, target?, rr?, key? }] — i is the bar whose close made the call
 * @returns { trades: [{ symbol, engine, date, min, at, outMin (the bar of the exit), side, how, R, grossR, costR, mfeR }], skipped }
 */
function simulate(F, signals, { symbol = "", engine = "", cost = roughCost, slipPct = RULES.slipPct, notional = RULES.notional } = {}) {
  const trades = [];
  const taken = new Set();
  let skipped = 0;
  const slip = slipPct / 100;
  const list = [...(signals || [])].sort((a, z) => a.i - z.i);
  for (const s of list) {
    const i = s.i;
    const j0 = i + 1;
    if (!(i >= 0 && j0 < F.n) || F.day[j0] !== F.day[i]) continue;
    const date = F.day[i];
    const exitMin = exitOf(date);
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
        break;
      }
      if (long ? z.h >= target : z.l <= target) {
        exit = target;
        how = "target";
        mfe = Math.max(mfe, rr);
        break;
      }
      mfe = Math.max(mfe, ((long ? z.h : z.l) - entry) * sg / risk);
    }
    if (exit === null) exit = F.b[last].c * (1 - sg * slip);
    const outMin = F.min[last];
    const qty = Math.max(1, Math.floor(notional / entry));
    const gross = (exit - entry) * sg * qty;
    const paid = cost(entry, exit, qty, long);
    const per = risk * qty;
    trades.push({ symbol, engine, date, min: F.min[i], at: F.b[j0].t, outMin, side: s.side, how, R: r3((gross - paid) / per), grossR: r3(gross / per), costR: r3(paid / per), mfeR: r2(mfe), ...(s.tag ? { tag: s.tag } : {}) });
  }
  return { trades, skipped };
}

/** The same moments and stop distances, sides drawn by a coin. */
function coinSignals(F, signals, seed) {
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
function wilson(k, n) {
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
function addTrades(acc, trades) {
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
const accOf = (trades) => addTrades(newAcc(), trades);

/** The core figures, from the day sums of the sessions in [from, to) (both optional). */
function core(acc, { from = null, to = null } = {}) {
  const dates = [...acc.days.keys()].filter((d) => (!from || d >= from) && (!to || d < to)).sort();
  const T = { n: 0, won: 0, sum: 0, gw: 0, gl: 0, falseN: 0, stop: 0, target: 0, time: 0 };
  let peak = 0;
  let run = 0;
  let dd = 0;
  const totals = [];
  const byMonth = new Map();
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
  if (!n) return { n: 0 };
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
function cutOf(dates, split = RULES.split) {
  const all = [...new Set(dates)].sort();
  if (all.length < 2) return null;
  return all[Math.min(all.length - 1, Math.floor(all.length * split))];
}

/** Everything for one engine: its figures, its two parts, its coin, and the verdict in words. */
function judge(acc, coinAcc, { cut = null } = {}) {
  const all = core(acc);
  const earlier = cut ? core(acc, { to: cut }) : { n: 0 };
  const latest = cut ? core(acc, { from: cut }) : { n: 0 };
  const coin = coinAcc ? core(coinAcc) : { n: 0 };
  const strip = (x) => {
    if (!x || !x.n) return { n: 0 };
    const { months, ...rest } = x;
    void months;
    return rest;
  };
  const P = RULES.pass;
  let verdict = "not proven";
  let why = "";
  if (!all.n) why = "No trades.";
  else if (all.n < P.trades || all.sessions < P.sessions) why = `Too few: ${all.n} trades over ${all.sessions} sessions (needs ${P.trades} over ${P.sessions}).`;
  else if (all.avgR < 0 && num(all.t) && all.t <= -P.t) {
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

/* ============================================================ the engines' calls, bar by bar */

/** The set-up detector's signals (market/setups.js), exactly as the live scanner reads them. */
function setupSignals(bars) {
  const P = SU.prep(bars);
  const out = [];
  for (let i = 1; i < P.n - 1; i += 1) {
    if (P.sess[i] < 1) continue; // yesterday's levels are needed
    for (const s of SU.detect(P, i)) out.push({ i, side: s.side, stop: s.stop, rr: s.rr, key: `${s.id}:${s.side}`, id: s.id });
  }
  return { P, signals: out };
}

/**
 * Stocks of the Day's rule calls (market/daypicks.js): at each decision bar, an eligible stock with MIN_CALL points and
 * MIN_MARGIN ahead of the other side, once per stock and side a day, with the plan's stop and 1.5R target. The live list
 * also ranks the stocks against each other and keeps the top few; the bench takes every call that qualifies.
 * @param proxy  the market's move (daypicks.addToMarket over the whole universe)
 */
function daypickSignals(bars, proxy) {
  const A = DP.analyse(bars);
  const out = [];
  const starts = [];
  for (let i = 0; i < bars.length; i += 1) if (A.start[i] === i) starts.push(i);
  const daily = [];
  const earlier = [];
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
        out.push({ i, side: best.side > 0 ? "long" : "short", stop: plan.stop, rr: 1.5, key: best.side > 0 ? "long" : "short" });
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
    daily.push({ t: date, o, h, l, c: bars[z].c, v });
    earlier.push(DP.cumBySlot(A, a, z));
    if (earlier.length > 12) earlier.shift();
  }
  return out;
}

/**
 * A naive yardstick, so the engines have something plain to beat: at 9:45 AM, go the way the first half hour went
 * (needs a move of at least 0.3%), stop beyond the half hour's far end, 1.5R.
 */
function naiveSignals(F) {
  const out = [];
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
];
/** The engines the ensemble may draw from (single engines, not the "all together" rows or the yardstick). */
const STACK_FROM = (id) => id.startsWith("setup:") || id === "daypicks" || (id.startsWith("edge:") && id !== "edge:all");
const STACK_RULES = { minTrades: 40, minAvgR: 0.05 };

/**
 * One stock through every engine, added into the running sums.
 * @param accs  { [engineId]: { acc, coin } } (made here on first use)
 */
function benchStock(accs, symbol, bars, { proxy = null, cost = roughCost, seeds = RULES.seeds } = {}) {
  const F = frame(bars);
  if (F.n < 200) return accs;
  const X = TE.readings(F.b);
  const run = (id, signals) => {
    const box = accs[id] || (accs[id] = { acc: newAcc(), coin: newAcc() });
    const sim = simulate(F, signals, { symbol, engine: id, cost });
    addTrades(box.acc, sim.trades);
    box.acc.skipped += sim.skipped;
    for (let k = 1; k <= seeds; k += 1) addTrades(box.coin, simulate(F, coinSignals(F, signals, k * 7919 + symbol.length), { symbol, engine: `${id}~coin`, cost }).trades);
  };
  const { signals: su } = setupSignals(F.b);
  run("setups", su);
  for (const id of Object.keys(SU.NAMES)) run(`setup:${id}`, su.filter((s) => s.id === id));
  if (proxy) run("daypicks", daypickSignals(F.b, proxy));
  run("naive", naiveSignals(F));
  const ed = TE.signals(F.b, { X });
  run("edge:all", ed);
  for (const id of Object.keys(TE.SETUPS)) run(`edge:${id}`, ed.filter((s) => s.id === id));
  return accs;
}

/** Every single engine's signals on one stock, each tagged with the market regime of its bar (for the ensemble). */
function componentSignals(F, X, proxy) {
  const out = [];
  const tag = (id, list) => {
    for (const s of list) out.push({ ...s, engine: id, tag: TE.regimeOf(X, s.i), key: `${id}|${s.side}` });
  };
  const { signals: su } = setupSignals(F.b);
  for (const id of Object.keys(SU.NAMES)) tag(`setup:${id}`, su.filter((s) => s.id === id));
  if (proxy) tag("daypicks", daypickSignals(F.b, proxy));
  const ed = TE.signals(F.b, { X });
  for (const id of Object.keys(TE.SETUPS)) tag(`edge:${id}`, ed.filter((s) => s.id === id));
  return out;
}

/**
 * The ensemble's evidence: every single engine's trades on one stock, summed by engine × regime × month. Pass 2 of the
 * runner fills this for every stock first, so the ensemble's weights are pooled over the whole universe.
 */
function tallyStock(tally, symbol, bars, { proxy = null, cost = roughCost } = {}) {
  const F = frame(bars);
  if (F.n < 200) return tally;
  const X = TE.readings(F.b);
  const byEngine = new Map();
  for (const s of componentSignals(F, X, proxy)) {
    if (!byEngine.has(s.engine)) byEngine.set(s.engine, []);
    byEngine.get(s.engine).push(s);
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
function stackWeights(tally, { minTrades = STACK_RULES.minTrades, minAvgR = STACK_RULES.minAvgR } = {}) {
  const by = new Map(); // engine|regime → [[month, n, sum]] sorted
  for (const [k, x] of tally) {
    const cut = k.lastIndexOf("|");
    const er = k.slice(0, cut);
    if (!by.has(er)) by.set(er, []);
    by.get(er).push([k.slice(cut + 1), x.n, x.sum]);
  }
  for (const list of by.values()) list.sort((a, z) => (a[0] < z[0] ? -1 : 1));
  const memo = new Map();
  return (engine, regime, month) => {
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

/** The ensemble on one stock (pass 3): only the calls its walk-forward weights allow, traded under the same rules. */
function benchStack(accs, symbol, bars, { proxy = null, cost = roughCost, seeds = RULES.seeds, follow } = {}) {
  const F = frame(bars);
  if (F.n < 200 || typeof follow !== "function") return accs;
  const X = TE.readings(F.b);
  const picked = componentSignals(F, X, proxy)
    .filter((s) => follow(s.engine, s.tag, F.day[s.i].slice(0, 7)))
    .map((s) => ({ ...s, key: `stack|${s.side}` }));
  const box = accs.stack || (accs.stack = { acc: newAcc(), coin: newAcc() });
  const sim = simulate(F, picked, { symbol, engine: "stack", cost });
  addTrades(box.acc, sim.trades);
  box.acc.skipped += sim.skipped;
  for (let k = 1; k <= seeds; k += 1) addTrades(box.coin, simulate(F, coinSignals(F, picked, k * 7919 + symbol.length), { symbol, engine: "stack~coin", cost }).trades);
  return accs;
}

/** The whole bench, from the running sums of every engine. */
function report(accs, { cut = null } = {}) {
  const dates = new Set();
  for (const x of Object.values(accs)) for (const d of x.acc.days.keys()) dates.add(d);
  const at = cut || cutOf([...dates]);
  const rows = ENGINES.filter((e) => accs[e.id]).map((e) => ({ id: e.id, name: e.name, what: e.what, ...judge(accs[e.id].acc, accs[e.id].coin, { cut: at }) }));
  const all = [...dates].sort();
  // ship only what beats the baseline (4 Dec 2026): each new layer against the best of the old engines and the yardstick, on the
  // latest part (the sessions no rule was tuned on)
  const lat = (id) => (rows.find((r) => r.id === id) || {}).latest || {};
  const old = rows.filter((r) => r.id === "daypicks" || r.id === "setups" || r.id.startsWith("setup:") || r.id === "naive").filter((r) => r.latest && r.latest.n);
  const best = old.sort((a, z) => (z.latest.avgR ?? -9) - (a.latest.avgR ?? -9))[0] || null;
  const versus = ["edge:all", "stack"].filter((id) => rows.some((r) => r.id === id)).map((id) => {
    const r = rows.find((x) => x.id === id);
    const mine = lat(id);
    const beats = Boolean(best && mine.n && mine.avgR > best.latest.avgR && r.verdict === "passes the bench");
    return { id, latestAvgR: mine.avgR ?? null, latestTrades: mine.n || 0, baseline: best ? { id: best.id, latestAvgR: best.latest.avgR } : null, beats, ship: beats ? "leads where it passes" : "kept running, given no weight" };
  });
  return { version: VERSION, rules: RULES, sessions: all.length, from: all[0] || null, to: all[all.length - 1] || null, cut: at, rows, versus };
}

module.exports = { VERSION, RULES, ENGINES, STACK_FROM, STACK_RULES, componentSignals, tallyStock, stackWeights, benchStack, roughCost, rng, frame, simulate, coinSignals, wilson, newAcc, addTrades, accOf, core, cutOf, judge, setupSignals, daypickSignals, naiveSignals, benchStock, report };
