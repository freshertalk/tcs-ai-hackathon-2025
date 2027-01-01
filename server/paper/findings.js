"use strict";
// What the paper trades say about the current setup — by arithmetic, with a bar for evidence.
//
// The trades are split a few fixed ways (long or short, with or against the daily trend, the
// time of the entry). A slice becomes a finding only when it has at least MIN_TRADES trades and
// its average result after costs is far enough from zero for chance to be an unlikely
// explanation (|t| ≥ MIN_T). 28 Dec 2026: the trades of one day share its market, so the error is counted by whole sessions; and
// "works", which says to keep the full size, needs WORKS: 20 sessions and t 3. "Loses" only ever says to trade less. The bar is high on purpose: the same desk looks at many slices,
// and a few will always look good by luck. Fewer, sturdier findings are worth more than many.

const MIN_TRADES = 30;
const MIN_T = 2;
const WORKS = { days: 20, t: 3 };

const { num, r2 } = require("../figures");

/**
 * n, average, spread and t of a list of results in R. `dates`: the session of each, so that t is counted by whole sessions.
 * @returns {StatsResult}
 */
function stats(/** @type {number[]} */ rs, /** @type {string[] | null} */ dates = null) {
  const n = rs.length;
  if (!n) return { n: 0, avg: null, sd: null, t: null, winPct: null, sum: 0 };
  const sum = rs.reduce((s, x) => s + x, 0);
  const avg = sum / n;
  const sd = n > 1 ? Math.sqrt(rs.reduce((s, x) => s + (x - avg) ** 2, 0) / (n - 1)) : 0;
  let t = n > 1 && sd > 0 ? avg / (sd / Math.sqrt(n)) : null;
  let days = null;
  if (dates) {
    /** @type {Map<string, number>} */ const by = new Map();
    rs.forEach((x, i) => by.set(dates[i], (by.get(dates[i]) || 0) + (x - avg)));
    days = by.size;
    const error = days > 1 ? Math.sqrt(([...by.values()].reduce((s, v) => s + v * v, 0) * days) / (days - 1)) / n : 0;
    t = error > 1e-9 ? avg / error : null;
  }
  return { n, ...(dates ? { days } : {}), avg: r2(avg), sd: r2(sd), t: num(t) ? r2(t) : null, winPct: Math.round((rs.filter((x) => x > 0).length / n) * 100), sum: r2(sum) };
}

/** The entry window a trade belongs to (IST clock "HH:MM"). */
function windowOf(/** @type {string} */ at) {
  const t = String(at || "");
  if (t < "11:00") return "09:30–11:00";
  if (t < "13:00") return "11:00–13:00";
  return "13:00–14:45";
}

// 1 Jan 2027: a trade carries the daily trend in words ("with", "against", "neutral"), as the live call says it; a kept older one may
// have true or false. Only true and false were read here, so these four slices were always empty.
const withTrend = (/** @type {{ withDaily?: string | boolean | null }} */ t) => t.withDaily === true || t.withDaily === "with";
const againstTrend = (/** @type {{ withDaily?: string | boolean | null }} */ t) => t.withDaily === false || t.withDaily === "against";

const SLICES = [
  { id: "all", label: "every call", test: () => true },
  { id: "long", label: "long calls", test: (/** @type {Shape} */ t) => t.side === "long" },
  { id: "short", label: "short calls", test: (/** @type {Shape} */ t) => t.side === "short" },
  { id: "with", label: "calls with the daily trend", test: (/** @type {Shape} */ t) => withTrend(t) },
  { id: "against", label: "calls against the daily trend", test: (/** @type {Shape} */ t) => againstTrend(t) },
  { id: "w1", label: "calls entered 09:30–11:00", test: (/** @type {Shape} */ t) => windowOf(t.at) === "09:30–11:00" },
  { id: "w2", label: "calls entered 11:00–13:00", test: (/** @type {Shape} */ t) => windowOf(t.at) === "11:00–13:00" },
  { id: "w3", label: "calls entered 13:00–14:45", test: (/** @type {Shape} */ t) => windowOf(t.at) === "13:00–14:45" },
  { id: "long-with", label: "long calls with the daily trend", test: (/** @type {Shape} */ t) => t.side === "long" && withTrend(t) },
  { id: "short-with", label: "short calls with the daily trend", test: (/** @type {Shape} */ t) => t.side === "short" && withTrend(t) },
];

/**
 * @param trades  finished paper trades [{ side, at, withDaily, netR }]
 * Returns { total, slices: [{ id, label, ...stats, verdict }], findings: [{ id, kind, text }] }
 */
function findingsOf(/** @type {(SizeDayRow | ReadLedgerRow)[]} */ trades) {
  const done = trades.filter((t) => num(t.netR) && t.why !== "open");
  const slices = SLICES.map((s) => {
    const mine = done.filter(s.test);
    const st = stats(mine.map((t) => t.netR), mine.map((t) => t.date || ""));
    const loses = num(st.t) && /** @type {number} */ (st.days) >= 5 && st.t <= -MIN_T;
    const works = num(st.t) && /** @type {number} */ (st.days) >= WORKS.days && st.t >= WORKS.t;
    return { id: s.id, label: s.label, ...st, verdict: st.n < MIN_TRADES ? "too few" : works ? "works" : loses ? "loses" : "unclear" };
  });
  const findings = slices
    .filter((s) => s.verdict === "works" || s.verdict === "loses")
    .map((s) => ({
      id: s.id,
      kind: s.verdict,
      text:
        s.verdict === "works"
          ? `${s.label} averaged ${/** @type {number} */ (s.avg) > 0 ? "+" : ""}${s.avg}R after costs over ${s.n} paper trades of ${s.days} sessions (t ${s.t}, ${s.winPct}% won) — this is where the setup has earned; keep taking them at full planned size.`
          : `${s.label} averaged ${s.avg}R after costs over ${s.n} paper trades of ${s.days} sessions (t ${s.t}, ${s.winPct}% won) — they have lost money; skip them or take them at half size until a new paper test says otherwise.`,
    }));
  return { total: done.length, minTrades: MIN_TRADES, minT: MIN_T, works: WORKS, slices, findings };
}

module.exports = { findingsOf, stats, windowOf, MIN_TRADES, MIN_T };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/records").Stored} ReadLedgerRow */
/** @typedef {import("./service").SizeDayRow} SizeDayRow */
/** @typedef {{ side: string, at: string, entry: number, stop: number, target: number, riskPerShare: number, riskPct: number, score: number, withDaily: boolean, phase: string, costR: number, exitAt: string, exit: number, why: string, r: number, netR: number, date?: string, symbol?: string, setup?: string, source?: string, qty?: number, pnl?: number }} Shape */
/** @typedef {{ n: number, avg: number | null, sd: number | null, t: number | null, winPct: number | null, sum: number | null, days?: number | null }} StatsResult */
