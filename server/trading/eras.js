"use strict";
// Trading 2.0 (6 Dec 2026, the owner): "compare the trading health (winning, profit/loss, etc) between trading before Nov 2026 and
// after 1st November 2026 … all earlier trades starting from 2016 or all available trades and all after 1st November 2026 …
// behaviour and strategy, profit/loss".
//
// Pure: the journal's closed round trips in, two eras out. Each era is measured the same way the Journal measures a period
// (journal.js summarize() and retro.js health()), then how it was traded: how often, at what time of day, how long winners and
// losers were held, how big, what came after a loss, which side, which stocks, which setups. Then every change, judged on
// rates per trade and per day (never totals: one era is years long, the other weeks), with how sure it is:
//   results (win rate, profit per trade, per day, green days) are tested against chance (two-proportion and Welch tests);
//   habits (trades a day, the opening rush, holding times, size…) are choices, so a change there is behaviour, not luck;
//   with too few trades or days after the split, a change is "too early" and judged on nothing.
// It describes what was done. It predicts nothing and promises nothing.

const retro = require("./retro");

const IST = 5.5 * 3600 * 1000;
const istDay = (/** @type {number} */ ms) => new Date(ms + IST).toISOString().slice(0, 10);
const istMin = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const { num, r2, r1 } = require("../figures");
const sum = (/** @type {(number | ARow)[]} */ a, /** @type {(x: number) => number} */ f = (x) => x) => a.reduce((s, x) => s + f(x), 0);
const mean = (/** @type {number[]} */ a) => (a.length ? sum(a) / a.length : null);
const median = (/** @type {number[]} */ a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const pct = (/** @type {number} */ part, /** @type {number} */ whole) => (whole ? (part / whole) * 100 : null);
const entryValue = (/** @type {ARow} */ t) => (num(t.entryAvg) && num(t.maxQty || t.qty) ? t.entryAvg * (t.maxQty || t.qty) : 0);
const DERIV = new Set(["NFO", "BFO", "CDS", "BCD", "MCX", "NCO"]);

/** The day Trading 2.0 began, unless the owner picks another. */
const SPLIT = "2026-11-01";
/** Below these the results of the new era are "too early" to judge. */
const MIN_TRADES = 20;
const MIN_DAYS = 10;
/** A day with this many trades or more is a busy day. */
const BUSY = 5;
/** A trade entered this soon after a losing exit, the same day, is a quick re-entry after a loss. */
const AFTER_LOSS_MIN = 15;

/** The parts of the session by entry time (IST, minutes from midnight); a pre-open order counts with the opening rush. */
const SLOTS = [
  { key: "open", label: "9:15–9:30, the opening rush", to: 9 * 60 + 30 },
  { key: "morning", label: "9:30–11:00", to: 11 * 60 },
  { key: "midday", label: "11:00–13:00", to: 13 * 60 },
  { key: "afternoon", label: "13:00–14:30", to: 14 * 60 + 30 },
  { key: "close", label: "14:30 to the close", to: 24 * 60 },
];

/* ------------------------------------------------------------------ chance: the standard tests, written out */

/** The normal distribution's cumulative probability (Abramowitz & Stegun 7.1.26, error under 1.5e-7). */
function normCdf(/** @type {number} */ z) {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}
function logGamma(/** @type {number} */ x) {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x;
  const tmp = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
  let ser = 1.000000000190015;
  for (const k of c) ser += k / ++y;
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}
/** The regularised incomplete beta function (continued fraction, Numerical Recipes betacf). */
function betaInc(/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  const cf = (/** @type {number} */ aa, /** @type {number} */ bb, /** @type {number} */ xx) => {
    let c = 1;
    let d = 1 - ((aa + bb) * xx) / (aa + 1);
    d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d);
    let h = d;
    for (let m = 1; m <= 200; m += 1) {
      const m2 = 2 * m;
      let an = (m * (bb - m) * xx) / ((aa + m2 - 1) * (aa + m2));
      d = 1 + an * d;
      d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d);
      c = 1 + an / c;
      h *= d * (Math.abs(c) < 1e-30 ? 1e-30 : c);
      an = (-(aa + m) * (aa + bb + m) * xx) / ((aa + m2) * (aa + m2 + 1));
      d = 1 + an * d;
      d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d);
      c = 1 + an / c;
      const del = d * (Math.abs(c) < 1e-30 ? 1e-30 : c);
      h *= del;
      if (Math.abs(del - 1) < 3e-12) break;
    }
    return h;
  };
  return x < (a + 1) / (a + b + 2) ? (front * cf(a, b, x)) / a : 1 - (front * cf(b, a, 1 - x)) / b;
}
/** Two-sided p-value of Student's t with df degrees of freedom. */
function tP(/** @type {number} */ t, /** @type {number} */ df) {
  if (!num(t) || !num(df) || df <= 0) return null;
  return betaInc(df / 2, 0.5, df / (df + t * t));
}
/** Welch's test: could two sets of numbers have the same average? → p (two-sided), or null with too little to test. */
function welch(/** @type {number[]} */ a, /** @type {number[]} */ b) {
  if (a.length < 2 || b.length < 2) return null;
  const ma = mean(a);
  const mb = mean(b);
  const va = sum(a, (x) => (x - ma) ** 2) / (a.length - 1);
  const vb = sum(b, (x) => (x - mb) ** 2) / (b.length - 1);
  const se2 = va / a.length + vb / b.length;
  if (!(se2 > 0)) return null;
  const t = (mb - ma) / Math.sqrt(se2);
  const df = se2 ** 2 / ((va / a.length) ** 2 / (a.length - 1) + (vb / b.length) ** 2 / (b.length - 1));
  return tP(t, df);
}
/** Two shares (k1 of n1, k2 of n2): could they be the same? → p (two-sided). */
function twoProp(/** @type {number} */ k1, /** @type {number} */ n1, /** @type {number} */ k2, /** @type {number} */ n2) {
  if (!n1 || !n2) return null;
  const p = (k1 + k2) / (n1 + n2);
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  if (!(se > 0)) return null;
  const z = (k2 / n2 - k1 / n1) / se;
  return 2 * (1 - normCdf(Math.abs(z)));
}
/** Wilson's 95% interval for k successes in n, in percent. */
function wilson(/** @type {number} */ k, /** @type {number} */ n) {
  if (!n) return null;
  const z = 1.96;
  const p = k / n;
  const den = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / den;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return [r1((mid - half) * 100), r1((mid + half) * 100)];
}

/* ------------------------------------------------------------------ one era */

const groupBy = (/** @type {ARow[]} */ list, /** @type {(t: ARow) => string} */ keyOf) => {
  /** @type {Map<string, ARow[]>} */ const m = new Map();
  for (const t of list) {
    const k = keyOf(t);
    if (k === null || k === undefined || k === "") continue;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(t);
  }
  return m;
};
const rowOf = (/** @type {string} */ key, /** @type {string} */ label, /** @type {ARow[]} */ list, /** @type {number} */ total) => {
  const wins = list.filter((t) => t.net > 0).length;
  return { key, label, trades: list.length, share: r1(pct(list.length, total)), winRate: list.length ? r1(pct(wins, list.length)) : null, net: r2(sum(list, (t) => t.net)), avg: list.length ? r2(sum(list, (t) => t.net) / list.length) : null };
};

/**
 * One era's figures. @param list closed trips (exit inside the era)  @param summarize journal.js summarize()
 */
function measure(/** @type {ARow[]} */ list, /** @type {(closed: object[]) => Summarize} */ summarize, /** @type {{ key: string, label: string }} */ { key, label }) {
  const trips = [...list].sort((a, b) => a.exitAt - b.exitAt);
  const n = trips.length;
  const summary = summarize(trips);
  const health = retro.health(summary);
  // days: the net of each day the era traded (with the day's other credits & debits, as the Journal's days)
  const byDay = groupBy(trips, (t) => istDay(t.exitAt));
  const days = [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([date, l]) => ({ date, trades: l.length, net: sum(l, (t) => t.net + (t.other || 0)) }));
  const dayNets = days.map((d) => d.net);
  const wins = trips.filter((t) => t.net > 0);
  const losses = trips.filter((t) => t.net <= 0);

  // how often: trades a day, busy days
  const perDay = days.map((d) => d.trades);
  const busy = days.filter((d) => d.trades >= BUSY);
  // when: the part of the session each trade was entered in
  const slotOf = (/** @type {ARow} */ t) => SLOTS.find((s) => istMin(t.entryAt) < s.to) || SLOTS[SLOTS.length - 1];
  const bySlot = groupBy(trips, (t) => slotOf(t).key);
  const slots = SLOTS.map((s) => rowOf(s.key, s.label, bySlot.get(s.key) || [], n));
  // how long: winners and losers held (intraday trades, minutes)
  const intra = trips.filter((t) => t.intraday && num(t.holdMin));
  const holdWin = median(intra.filter((t) => t.net > 0).map((t) => t.holdMin));
  const holdLoss = median(intra.filter((t) => t.net <= 0).map((t) => t.holdMin));
  // how big: the money put into a trade at entry
  const sizes = trips.map(entryValue).filter((x) => x > 0);
  const sizeMed = median(sizes);
  const sizeMean = mean(sizes);
  const sizeCv = sizes.length > 1 && sizeMean ? Math.sqrt(sum(sizes, (x) => (x - sizeMean) ** 2) / (sizes.length - 1)) / sizeMean : null;
  // losses that took more than a typical win brings
  const avgWin = wins.length ? sum(wins, (t) => t.net) / wins.length : null;
  const bigLosses = avgWin ? losses.filter((t) => -t.net > avgWin) : [];
  // after a loss: a trade entered within 15 minutes of a losing exit, the same day; the same stock again after a loss on it
  /** @type {ARow[]} */ const quick = [];
  /** @type {ARow[]} */ const again = [];
  for (const [, l] of byDay) {
    const exits = l.filter((t) => t.net <= 0).map((t) => ({ at: t.exitAt, symbol: t.symbol }));
    for (const t of l) {
      const before = exits.filter((x) => x.at <= t.entryAt);
      if (before.some((x) => t.entryAt - x.at <= AFTER_LOSS_MIN * 60000)) quick.push(t);
      if (before.some((x) => x.symbol === t.symbol)) again.push(t);
    }
  }
  // the next trading day after a red day, inside the era
  const afterRed = days.filter((d, i) => i > 0 && days[i - 1].net < 0);
  // streaks: losing trades in a row, red days in a row
  let run = 0;
  let worstRun = 0;
  for (const t of trips) {
    run = t.net <= 0 ? run + 1 : 0;
    worstRun = Math.max(worstRun, run);
  }
  let redRun = 0;
  let worstRed = 0;
  for (const d of days) {
    redRun = d.net < 0 ? redRun + 1 : 0;
    worstRed = Math.max(worstRed, redRun);
  }
  // which side, which kind, which stocks, which setups
  const sides = ["long", "short"].map((s) => rowOf(s, s === "long" ? "Buy first (long)" : "Sell first (short)", trips.filter((t) => t.side === s), n)).filter((r) => r.trades);
  const kinds = [
    ["intraday", "Intraday", (/** @type {ARow} */ t) => t.intraday && !DERIV.has(t.exchange)],
    ["delivery", "Delivery (kept overnight)", (/** @type {ARow} */ t) => !t.intraday && !DERIV.has(t.exchange)],
    ["deriv", "F&O, currency, commodity", (/** @type {ARow} */ t) => DERIV.has(t.exchange)],
  ].map(([k, l, test]) => rowOf(k, l, trips.filter(test), n)).filter((r) => r.trades);
  const bySym = [...groupBy(trips, (t) => t.symbol).entries()].map(([s, l]) => rowOf(s, s, l, n)).sort((a, b) => b.trades - a.trades || b.net - a.net);
  const top5 = sum(bySym.slice(0, 5), (r) => r.trades);
  const bySetup = [...groupBy(trips, (t) => (t.tags && t.tags.setup) || null).entries()].map(([s, l]) => rowOf(s, s, l, n)).sort((a, b) => b.trades - a.trades);
  const tagged = trips.filter((t) => t.tags && t.tags.setup).length;
  const mistakes = [...groupBy(trips.flatMap((t) => ((t.tags && t.tags.mistakes) || []).map((m) => ({ ...t, _m: m }))), (t) => t._m).entries()].map(([m, l]) => ({ key: m, trades: l.length, net: r2(sum(l, (t) => t.net)) })).sort((a, b) => b.trades - a.trades);
  // exits: the share of the best move kept, where MAE / MFE was measured
  const caught = trips.map((t) => t.exc && t.exc.captured).filter(num);

  return {
    key,
    label,
    fromDay: days.length ? days[0].date : null,
    toDay: days.length ? days[days.length - 1].date : null,
    trades: n,
    days: days.length,
    summary,
    health,
    results: {
      winRate: summary.winRate,
      winCi: wilson(wins.length, n),
      expectancy: n ? r2(sum(trips, (t) => t.net) / n) : null,
      perDay: days.length ? r2(sum(dayNets) / days.length) : null,
      greenRate: days.length ? r1(pct(days.filter((d) => d.net > 0).length, days.length)) : null,
      profitFactor: summary.profitFactor,
      payoff: summary.avgLoss ? r2(summary.avgWin / Math.abs(summary.avgLoss)) : null,
      chargesPerTrade: n ? r2(summary.charges / n) : null,
      chargesPct: summary.chargesPct,
    },
    habits: {
      tradesPerDay: r1(mean(perDay)),
      maxPerDay: perDay.length ? Math.max(...perDay) : 0,
      busy: { at: BUSY, days: busy.length, share: r1(pct(busy.length, days.length)), net: r2(sum(busy, (d) => d.net)) },
      openShare: slots[0].share,
      slots,
      holdWin: r1(holdWin),
      holdLoss: r1(holdLoss),
      sizeMedian: r2(sizeMed),
      sizeCv: r2(sizeCv),
      bigLosses: { trades: bigLosses.length, share: r1(pct(bigLosses.length, losses.length)), net: r2(sum(bigLosses, (t) => t.net)) },
      quick: { minutes: AFTER_LOSS_MIN, ...rowOf("quick", "Within 15 min of a loss", quick, n) },
      again: rowOf("again", "Same stock again after a loss on it", again, n),
      afterRed: { days: afterRed.length, avg: afterRed.length ? r2(mean(afterRed.map((d) => d.net))) : null, greenRate: afterRed.length ? r1(pct(afterRed.filter((d) => d.net > 0).length, afterRed.length)) : null },
      worstLossRun: worstRun,
      worstRedRun: worstRed,
      sides,
      kinds,
      symbols: { distinct: bySym.length, top: bySym.slice(0, 5), topShare: r1(pct(top5, n)) },
      setups: { tagged, share: r1(pct(tagged, n)), top: bySetup.slice(0, 5) },
      mistakes: mistakes.slice(0, 5),
      captured: { measured: caught.length, median: r1(median(caught)) },
    },
    _tripNets: trips.map((t) => t.net),
    _dayNets: dayNets,
    _wins: wins.length,
    _green: days.filter((d) => d.net > 0).length,
  };
}

/* ------------------------------------------------------------------ the changes */

/**
 * One measure before and after. better: "up" (higher is better), "down" (lower is better) or null (neither: shown, not judged).
 * kind: "result" (tested against chance) or "habit" (a choice: judged by size once there are enough trades).
 * @returns {Out}
 */
function change(/** @type {ChangeArgs} */ { key, group, label, before, after, unit, better, kind, test = null, base = "trades", hint = "" }, /** @type {MeasureOut} */ B, /** @type {MeasureOut} */ A) {
  /** @type {Out} */ const out = { key, group, label, before, after, unit, better, kind, hint, delta: num(before) && num(after) ? r2(after - before) : null, verdict: "info", sure: "", p: null };
  if (!num(before) || !num(after)) return { ...out, verdict: "na" };
  const enough = base === "days" ? A.days >= MIN_DAYS && B.days >= MIN_DAYS : A.trades >= MIN_TRADES && B.trades >= MIN_TRADES;
  const scale = Math.max(Math.abs(before), Math.abs(after), 1e-9);
  const rel = Math.abs(after - before) / scale;
  const small = unit === "pct" ? Math.abs(after - before) < 2 : rel < 0.05;
  if (better) out.verdict = small ? "same" : (after > before) === (better === "up") ? "better" : "worse";
  if (!enough) out.sure = "early";
  else if (kind === "result") {
    out.p = test ? r2(test()) : null;
    out.sure = out.p === null ? "maybe" : out.p < 0.05 ? "clear" : "maybe";
  } else out.sure = small ? "small" : rel >= 0.2 ? "real" : "small";
  return out;
}

function changes(/** @type {MeasureOut} */ B, /** @type {MeasureOut} */ A) {
  const rb = B.results;
  const ra = A.results;
  const hb = B.habits;
  const ha = A.habits;
  const list = [
    // results: how it went (tested against chance)
    { key: "winRate", group: "Results", label: "Trades won", before: rb.winRate, after: ra.winRate, unit: "pct", better: "up", kind: "result", test: () => twoProp(B._wins, B.trades, A._wins, A.trades) },
    { key: "expectancy", group: "Results", label: "Average result per trade (after charges)", before: rb.expectancy, after: ra.expectancy, unit: "rs", better: "up", kind: "result", test: () => welch(B._tripNets, A._tripNets) },
    { key: "perDay", group: "Results", label: "Average result per trading day", before: rb.perDay, after: ra.perDay, unit: "rs", better: "up", kind: "result", base: "days", test: () => welch(B._dayNets, A._dayNets) },
    { key: "greenRate", group: "Results", label: "Days in profit", before: rb.greenRate, after: ra.greenRate, unit: "pct", better: "up", kind: "result", base: "days", test: () => twoProp(B._green, B.days, A._green, A.days) },
    { key: "profitFactor", group: "Results", label: "Money won for every ₹1 lost (profit factor)", before: rb.profitFactor, after: ra.profitFactor, unit: "x", better: "up", kind: "result" },
    { key: "payoff", group: "Results", label: "Average win ÷ average loss", before: rb.payoff, after: ra.payoff, unit: "x", better: "up", kind: "result" },
    { key: "health", group: "Results", label: "Trading health score (0–100)", before: B.health ? B.health.score : null, after: A.health ? A.health.score : null, unit: "n", better: "up", kind: "result" },
    // risk: how the losses were kept
    { key: "bigLosses", group: "Risk", label: "Losses bigger than an average win", before: hb.bigLosses.share, after: ha.bigLosses.share, unit: "pct", better: "down", kind: "habit", hint: "share of losing trades" },
    { key: "worstLossRun", group: "Risk", label: "Longest run of losing trades", before: hb.worstLossRun, after: ha.worstLossRun, unit: "n", better: null, kind: "habit", hint: "grows with the number of trades: shown, not judged" },
    { key: "chargesPerTrade", group: "Costs", label: "Charges & taxes per trade", before: rb.chargesPerTrade, after: ra.chargesPerTrade, unit: "rs", better: null, kind: "habit", hint: "follows trade size: shown, not judged" },
    { key: "chargesPct", group: "Costs", label: "Charges as a share of realised profit", before: rb.chargesPct, after: ra.chargesPct, unit: "pct", better: "down", kind: "habit" },
    // behaviour: how you trade (choices, not luck)
    { key: "tradesPerDay", group: "Behaviour", label: "Trades a day", before: hb.tradesPerDay, after: ha.tradesPerDay, unit: "n1", better: "down", kind: "habit", base: "days", hint: "fewer, chosen trades" },
    { key: "busyShare", group: "Behaviour", label: `Days with ${BUSY} or more trades`, before: hb.busy.share, after: ha.busy.share, unit: "pct", better: "down", kind: "habit", base: "days" },
    { key: "openShare", group: "Behaviour", label: "Trades entered in the opening rush (9:15–9:30)", before: hb.openShare, after: ha.openShare, unit: "pct", better: null, kind: "habit", hint: "judged by how those trades did, below" },
    { key: "quickShare", group: "Behaviour", label: `Trades within ${AFTER_LOSS_MIN} min of a loss`, before: hb.quick.share, after: ha.quick.share, unit: "pct", better: "down", kind: "habit" },
    { key: "againShare", group: "Behaviour", label: "Same stock again the same day after a loss on it", before: hb.again.share, after: ha.again.share, unit: "pct", better: "down", kind: "habit" },
    { key: "holdLoss", group: "Behaviour", label: "Losing trades held (median, intraday)", before: hb.holdLoss, after: ha.holdLoss, unit: "min", better: "down", kind: "habit", hint: "cut losers sooner" },
    { key: "holdWin", group: "Behaviour", label: "Winning trades held (median, intraday)", before: hb.holdWin, after: ha.holdWin, unit: "min", better: "up", kind: "habit", hint: "let winners run" },
    { key: "sizeMedian", group: "Behaviour", label: "Typical trade size (money at entry)", before: hb.sizeMedian, after: ha.sizeMedian, unit: "rs", better: null, kind: "habit" },
    { key: "sizeCv", group: "Behaviour", label: "How much trade size varies (0 = always the same)", before: hb.sizeCv, after: ha.sizeCv, unit: "x", better: "down", kind: "habit", hint: "steady size" },
    { key: "topShare", group: "Behaviour", label: "Trades in your 5 most-traded stocks", before: hb.symbols.topShare, after: ha.symbols.topShare, unit: "pct", better: null, kind: "habit", hint: "focus: shown, not judged" },
  ];
  return list.map((c) => change(c, B, A));
}

/* ------------------------------------------------------------------ the read, in words */

const rs = (/** @type {number} */ x) => (num(x) ? `${x < 0 ? "−" : ""}₹${Math.round(Math.abs(x)).toLocaleString("en-IN")}` : "—");
const lakh = (/** @type {number} */ x) => (!num(x) ? "—" : x >= 100000 ? `₹${(x / 100000).toFixed(x >= 1000000 ? 1 : 2).replace(/\.?0+$/, "")} lakh` : rs(x));
const p0 = (/** @type {number | null} */ x) => (num(x) ? `${Math.round(x)}%` : "—");
const mins = (/** @type {number} */ x) => (num(x) ? `${Math.round(x)} min` : "—");

/** What changed in how the trading is done, in plain sentences: the habits first, each with what it did to the results. */
function behaviour(/** @type {MeasureOut} */ B, /** @type {MeasureOut} */ A) {
  const hb = B.habits;
  const ha = A.habits;
  /** @type {{ key: string, text: string, tone: string }[]} */ const out = [];
  const add = (/** @type {string} */ key, /** @type {string} */ text, /** @type {string} */ tone = "") => out.push({ key, text, tone });
  if (num(hb.tradesPerDay) && num(ha.tradesPerDay)) add("freq", `You take ${ha.tradesPerDay} trades a day now; before, ${hb.tradesPerDay}. Busy days (${BUSY}+ trades) were ${p0(hb.busy.share)} of days${hb.busy.days ? `, together ${rs(hb.busy.net)}` : ""}; now ${p0(ha.busy.share)}.`, ha.tradesPerDay < hb.tradesPerDay ? "up" : ha.tradesPerDay > hb.tradesPerDay * 1.2 ? "down" : "");
  const ob = hb.slots[0];
  const oa = ha.slots[0];
  if (ob.trades || oa.trades) add("open", `The opening rush (9:15–9:30) holds ${p0(oa.share)} of your trades now (before ${p0(ob.share)}). There, trades won ${p0(ob.winRate)} of the time before${oa.trades ? ` and ${p0(oa.winRate)} now` : ""}.`, oa.share < ob.share && ob.winRate !== null && ob.winRate < B.results.winRate ? "up" : "");
  const bestB = [...hb.slots].filter((s) => s.trades >= 10).sort((a, b) => (b.avg || 0) - (a.avg || 0))[0];
  const worstB = [...hb.slots].filter((s) => s.trades >= 10).sort((a, b) => (a.avg || 0) - (b.avg || 0))[0];
  if (bestB && worstB && bestB.key !== worstB.key) add("slots", `Before, your best part of the day was ${bestB.label} (${rs(bestB.avg)} a trade) and your worst ${worstB.label} (${rs(worstB.avg)} a trade); now ${p0(ha.slots.find((s) => s.key === worstB.key)?.share)} of trades are in that worst part.`);
  if (num(hb.holdLoss) && num(ha.holdLoss)) add("hold", `Losing trades are closed after ${mins(ha.holdLoss)} now and winners kept ${mins(ha.holdWin)} (medians). Before: losers ${mins(hb.holdLoss)}, winners ${mins(hb.holdWin)}.${ha.holdLoss < ha.holdWin ? " Losers go faster than winners: the way round that protects money." : ha.holdLoss > ha.holdWin ? " Losers are still held longer than winners." : ""}`, ha.holdLoss <= ha.holdWin ? "up" : "down");
  if (num(hb.quick.share) && num(ha.quick.share)) add("quick", `Trades taken within ${AFTER_LOSS_MIN} minutes of a loss: ${ha.quick.trades} now (${p0(ha.quick.share)} of trades), ${hb.quick.trades} before (${p0(hb.quick.share)}), which won ${p0(hb.quick.winRate)} of the time and made ${rs(hb.quick.net)}.`, ha.quick.share < hb.quick.share ? "up" : ha.quick.share > hb.quick.share ? "down" : "");
  if (hb.again.trades || ha.again.trades) add("again", `The same stock again on a day it had already lost: ${ha.again.trades} now, ${hb.again.trades} before (won ${p0(hb.again.winRate)}, made ${rs(hb.again.net)}).`, ha.again.share < hb.again.share ? "up" : "");
  if (num(hb.sizeMedian) && num(ha.sizeMedian)) add("size", `A typical trade puts ${lakh(ha.sizeMedian)} to work now (before ${lakh(hb.sizeMedian)}); size varies ${num(ha.sizeCv) && num(hb.sizeCv) ? (ha.sizeCv < hb.sizeCv ? "less" : ha.sizeCv > hb.sizeCv ? "more" : "as much") : "—"} than before.`, num(ha.sizeCv) && num(hb.sizeCv) && ha.sizeCv < hb.sizeCv ? "up" : "");
  if (num(hb.bigLosses.share) && num(ha.bigLosses.share)) add("big", `Losses bigger than an average win: ${p0(ha.bigLosses.share)} of losing trades now, ${p0(hb.bigLosses.share)} before (together ${rs(hb.bigLosses.net)} before).`, ha.bigLosses.share < hb.bigLosses.share ? "up" : ha.bigLosses.share > hb.bigLosses.share ? "down" : "");
  const sideOf = (/** @type {MeasureHabits} */ h, /** @type {string} */ k) => h.sides.find((s) => s.key === k) || { share: 0, winRate: null };
  if (hb.sides.length || ha.sides.length) add("side", `Short trades (sell first) are ${p0(sideOf(ha, "short").share)} of trades now, ${p0(sideOf(hb, "short").share)} before; longs won ${p0(sideOf(hb, "long").winRate)} and shorts ${p0(sideOf(hb, "short").winRate)} before.`);
  if (hb.symbols.distinct || ha.symbols.distinct) add("stocks", `${ha.symbols.distinct} different stock${ha.symbols.distinct === 1 ? "" : "s"} traded now (top five: ${p0(ha.symbols.topShare)} of trades); ${hb.symbols.distinct} before (${p0(hb.symbols.topShare)}).${ha.symbols.top[0] ? ` Most traded now: ${ha.symbols.top.slice(0, 3).map((s) => `${s.key} (${s.trades})`).join(", ")}.` : ""}`);
  if (hb.afterRed.days && ha.afterRed.days) add("red", `The day after a red day averaged ${rs(ha.afterRed.avg)} now and ${rs(hb.afterRed.avg)} before.`, ha.afterRed.avg > hb.afterRed.avg ? "up" : ha.afterRed.avg < hb.afterRed.avg ? "down" : "");
  if (ha.setups.tagged || hb.setups.tagged) add("setup", `Setups named: ${p0(ha.setups.share)} of trades now (before ${p0(hb.setups.share)}).${ha.setups.top[0] ? ` Used most now: ${ha.setups.top.slice(0, 3).map((s) => `${s.key} (${s.trades}, won ${p0(s.winRate)})`).join(", ")}.` : ""}`);
  if (ha.captured.measured >= 3 && hb.captured.measured >= 3) add("exit", `Of the best move while a trade was open, you kept ${p0(ha.captured.median)} now and ${p0(hb.captured.median)} before (median, trades with MAE / MFE measured).`, ha.captured.median > hb.captured.median ? "up" : "down");
  return out;
}

/** The one-line read: how many measures moved which way, and how sure that is. */
function verdict(/** @type {MeasureOut} */ B, /** @type {MeasureOut} */ A, /** @type {ChangeOut[]} */ list) {
  const judged = list.filter((c) => c.verdict === "better" || c.verdict === "worse" || c.verdict === "same");
  const better = judged.filter((c) => c.verdict === "better");
  const worse = judged.filter((c) => c.verdict === "worse");
  const results = list.filter((c) => c.kind === "result" && (c.verdict === "better" || c.verdict === "worse"));
  const clearB = results.filter((c) => c.verdict === "better" && c.sure === "clear").length;
  const clearW = results.filter((c) => c.verdict === "worse" && c.sure === "clear").length;
  const early = A.trades < MIN_TRADES || A.days < MIN_DAYS;
  let line;
  if (!A.trades) line = "No trade has closed since Trading 2.0 began, so there is nothing to compare yet.";
  else if (!B.trades) line = "There are no trades before Trading 2.0 began on record, so there is nothing to compare with.";
  else {
    line = `Trading 2.0 so far (${A.trades} trade${A.trades === 1 ? "" : "s"} over ${A.days} day${A.days === 1 ? "" : "s"}): ${better.length} of ${judged.length} measures are better than before, ${worse.length} worse.`;
    if (early) line += ` That is too few to tell skill from luck in the results; habits can already be read. The results firm up after about ${MIN_TRADES} trades and ${MIN_DAYS} trading days.`;
    else if (clearB || clearW) line += ` ${clearB ? `${clearB} of the better results ${clearB === 1 ? "is" : "are"} clear beyond chance` : ""}${clearB && clearW ? "; " : ""}${clearW ? `${clearW} of the worse ${clearW === 1 ? "is" : "are"} clear beyond chance` : ""}.`;
    else line += " None of the differences in results is yet larger than chance alone could make.";
  }
  return { better: better.length, worse: worse.length, judged: judged.length, clearBetter: clearB, clearWorse: clearW, early, line };
}

/**
 * The comparison. @param closed every closed trip on record (any order)  @param summarize journal.js summarize()
 * @param split "YYYY-MM-DD": the first day of Trading 2.0 (a trade counts on the day it was closed, as in Zerodha's P&L)
 */
function compareEras(/** @type {Trip[]} */ closed, /** @type {{ summarize: (closed: object[]) => Summarize, split?: string, now?: number }} */ { summarize, split = SPLIT, now = Date.now() } = {}) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(split || "")) ? String(split) : SPLIT;
  const list = closed.filter((t) => !t.open && num(t.exitAt) && num(t.net));
  const beforeList = list.filter((t) => istDay(t.exitAt) < day);
  const afterList = list.filter((t) => istDay(t.exitAt) >= day);
  const B = measure(beforeList, summarize, { key: "before", label: "Before (Trading 1.0)" });
  const A = measure(afterList, summarize, { key: "after", label: "Trading 2.0" });
  const list2 = B.trades && A.trades ? changes(B, A) : [];
  const read = verdict(B, A, list2);
  const strip = (/** @type {MeasureOut} */ e) => {
    const { _tripNets, _dayNets, _wins, _green, ...rest } = e; // eslint-disable-line no-unused-vars
    return rest;
  };
  return {
    split: day,
    today: istDay(now),
    min: { trades: MIN_TRADES, days: MIN_DAYS },
    before: strip(B),
    after: strip(A),
    changes: list2,
    behaviour: B.trades && A.trades ? behaviour(B, A) : [],
    verdict: read,
  };
}

module.exports = { compareEras, measure, changes, welch, twoProp, wilson, tP, normCdf, SPLIT, SLOTS, MIN_TRADES, MIN_DAYS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./journal").ChargePartsOut} ChargePartsOut */
/** @typedef {import("./journal").PricedParts} PricedParts */
/** @typedef {import("./journal").Trip} Trip */
/** @typedef {{ key: string, symbol: string, exchange: string, side: string, intraday: boolean, open: boolean, entryAt: number, exitAt: number, entryAvg: number, qty: number, maxQty: number, pnl: number, charges: number, brokerage: number, net: number, holdMin: number, tags: { setup: string } | null, exitAvg?: number, turnoverBuy?: number, turnoverSell?: number, fills?: number, product?: string, sources?: string[], orderBrokerage?: number | null, orderShares?: ((string | number)[])[] | null, orders?: number, chargesEst?: number, chargesPub?: number, partsEst?: ChargePartsOut, parts?: PricedParts, exc?: null }} ARow */
/** @typedef {{ trades: number, wins: number, losses: number, winRate: number, gross: number, charges: number, brokerage: number, taxes: number, net: number, invested: number, netPct: number | null, profitFactor: number | null, expectancy: number, avgWin: number, avgLoss: number, maxDrawdown: number, days: number, greenDays: number, bestDay: { day: string, net: number } | null, worstDay: { day: string, net: number } | null, chargesPct: number | null }} Summarize */
/** @typedef {{ key: string, group: string, label: string, before: number | null, after: number | null, unit: string, better: string | null, kind: string, test?: (() => number) | null, base?: string, hint?: string }} ChangeArgs */
/** @typedef {NonNullable<ReturnType<typeof measure>>} MeasureOut */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof measure>>["habits"]>} MeasureHabits */
/** @typedef {NonNullable<ReturnType<typeof change>>} ChangeOut */
/** @typedef {{ key: string, group: string, label: string, before: number | null, after: number | null, unit: string, better: string | null, kind: string, hint: string, delta: number | null, verdict: string, sure: string, p: number | null }} Out */
