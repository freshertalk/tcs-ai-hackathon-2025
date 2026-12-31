"use strict";
// Green days that turned red (1 Dec 2026, the owner: "my green days turn red most often … display the entire history …
// which will ask me to exit and collect those profits").
//
// For every day on record: the best the day ever stood, when that was, and where it ended. Two sources:
//   TRADES  the journal's closed trades in the order they were closed, adding up their net result. Covers the whole
//           history. It cannot see open-position gains, so the true best was the same or higher.
//   LIVE    from 1 Dec 2026 the daily goal also keeps each day's best live P&L (open positions included, before charges).
// The higher best of the two is used; the end of the day is the journal's net where the journal has the day.
//
// "What if you had stopped" replays the CLOSED TRADES only: stop at the first one that took the day to the level.
// It is hindsight on your own past, not a forecast. Pure arithmetic: no AI, no network, no orders.

const IST = 5.5 * 3600 * 1000;
const { num } = require("../figures");
const r0 = (/** @type {number} */ x) => Math.round(x);
const clockOf = (/** @type {number | null} */ ms) => (num(ms) ? new Date(ms + IST).toISOString().slice(11, 16) : null);
/** @template T @param {T[]} list @param {(x: T) => number} f */
const sum = (list, f) => list.reduce((a, x) => a + f(x), 0);

/** The day's running total, trade by trade, in the order they were closed. */
function pathOf(/** @type {{ net: number, exitAt: number }[]} */ trips) {
  const list = [...(trips || [])].sort((a, b) => a.exitAt - b.exitAt);
  let cum = 0;
  let peak = 0;
  /** @type {number | null} */ let peakAt = null;
  let peakIdx = -1;
  const path = list.map((t, i) => {
    cum += num(t.net) ? t.net : 0;
    if (cum > peak) {
      peak = cum;
      peakAt = t.exitAt;
      peakIdx = i;
    }
    return cum;
  });
  return { path, final: cum, peak, peakAt, trades: list.length, afterTrades: peakIdx >= 0 ? list.length - 1 - peakIdx : 0, afterNet: peakIdx >= 0 ? cum - peak : 0 };
}

/** "never" (never green enough to count) · "red" (ended at or below zero) · "half" (under half the best kept) · "kept". */
function kindOf(/** @type {number} */ peak, /** @type {number} */ final, /** @type {number} */ min) {
  if (!(peak >= min)) return "never";
  if (final <= 0) return "red";
  return final < peak / 2 ? "half" : "kept";
}

const quantile = (/** @type {number[]} */ sorted, /** @type {number} */ q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
const median = (/** @type {number[]} */ list) => (list.length ? [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] : null);

/**
 * days:     journal.days(...).days — every day with closed trades, each with its trips
 * records:  the daily goal's own record: [{ day, peak, peakAt, pnl, choices }]
 * min:      the smallest best that counts as a green day, ₹
 * today:    "YYYY-MM-DD": today is still running, so it is not counted
 */
function greenDays(/** @type {{ days?: { date: string, trips: any[] }[], records?: PutDayOut[], min?: number, today?: string }} */ { days = [], records = [], min = 500, today = "" } = {}) {
  /** @type {Map<string, ListRow>} */ const rows = new Map();
  /** @type {PathOfOut[]} */ const paths = [];
  for (const d of days) {
    if (d.date === today) continue;
    const p = pathOf(d.trips);
    paths.push(p);
    rows.set(d.date, { date: d.date, peak: p.peak, peakAt: p.peakAt, final: p.final, trades: p.trades, afterTrades: p.afterTrades, afterNet: p.afterNet, source: "trades" });
  }
  for (const r of records) {
    if (r.day === today) continue;
    const row = rows.get(r.day);
    if (!row) {
      if (num(r.pnl)) rows.set(r.day, { date: r.day, peak: r.peak || 0, peakAt: r.peakAt || null, final: r.pnl, trades: null, afterTrades: null, afterNet: null, source: "live" });
    } else if (num(r.peak)) {
      // the goal's record is before charges, the trades after them: the day's charges come off the peak too (31 Dec 2026: every day
      // seemed to have given its charges back)
      const peak = r.peak - (num(r.pnl) ? Math.max(0, r.pnl - row.final) : 0);
      if (peak > row.peak) Object.assign(row, { peak, peakAt: r.peakAt || null, source: "live", afterTrades: null, afterNet: null });
    }
  }
  const all = [...rows.values()]
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .map((x) => {
      const kind = kindOf(x.peak, x.final, min);
      return { ...x, peak: r0(x.peak), final: r0(x.final), afterNet: num(x.afterNet) ? r0(x.afterNet) : null, peakClock: clockOf(x.peakAt), gaveBack: kind === "never" ? 0 : r0(x.peak - x.final), kind };
    });
  const green = all.filter((x) => x.kind !== "never");
  const lost = green.filter((x) => x.kind === "red" || x.kind === "half");
  const red = green.filter((x) => x.kind === "red");
  const after = lost.filter((x) => num(x.afterTrades) && x.afterTrades > 0);
  const peakMinutes = lost.filter((x) => num(x.peakAt)).map((x) => {
    const d = new Date(Number(x.peakAt) + IST);
    return d.getUTCHours() * 60 + d.getUTCMinutes();
  });
  const at = median(peakMinutes);
  let streak = 0;
  for (const x of green) {
    if (x.kind !== "kept") break;
    streak += 1;
  }
  const summary = {
    days: all.length,
    green: green.length,
    red: red.length,
    half: green.filter((x) => x.kind === "half").length,
    kept: green.filter((x) => x.kind === "kept").length,
    atPeaks: r0(sum(green, (x) => x.peak)),
    ended: r0(sum(green, (x) => x.final)),
    gaveBack: r0(sum(green, (x) => x.peak - x.final)),
    redDays: { atPeaks: r0(sum(red, (x) => x.peak)), ended: r0(sum(red, (x) => x.final)) },
    afterBest: { days: after.length, trades: sum(after, (x) => Number(x.afterTrades)), net: r0(sum(after, (x) => Number(x.afterNet))) },
    usualPeakClock: at === null ? null : `${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`,
    keptStreak: streak,
    from: all.length ? all[all.length - 1].date : null,
    to: all.length ? all[0].date : null,
  };

  // had you stopped at the first closed trade that took the day to a level
  const peaks = paths.map((p) => p.peak).filter((p) => p >= min).sort((a, b) => a - b);
  const levels = peaks.length >= 5 ? [...new Set([0.25, 0.5, 0.75].map((q) => Math.max(100, Math.round(quantile(peaks, q) / 100) * 100)))] : [];
  const actual = sum(paths, (p) => p.final);
  const whatIf = levels.map((level) => {
    let total = 0;
    let reached = 0;
    for (const p of paths) {
      const hit = p.path.find((c) => c >= level);
      if (hit === undefined) total += p.final;
      else {
        total += hit;
        reached += 1;
      }
    }
    return { level, reached, total: r0(total), actual: r0(actual), difference: r0(total - actual) };
  });

  // what happened after each time you chose to carry on
  /** @type {Shape[]} */ const choices = [];
  for (const r of records) {
    const row = rows.get(r.day);
    const end = r.day === today ? null : row ? r0(row.final) : null;
    for (const c of r.choices || []) choices.push({ ...c, day: r.day, ended: end, change: end === null ? null : end - c.pnl });
  }
  choices.sort((/** @type {Shape} */ a, /** @type {Shape} */ b) => (a.at < b.at ? 1 : -1));
  const judged = choices.filter((/** @type {Shape} */ c) => c.choice === "continue" && c.change !== null);
  return { min, summary, whatIf, days: all, choices: choices.slice(0, 200), carriedOn: { times: judged.length, endedLower: judged.filter((/** @type {Shape} */ c) => Number(c.change) < 0).length, net: r0(sum(judged, (c) => Number(c.change))) } };
}

module.exports = { greenDays, pathOf, kindOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./service").PutDayOut} PutDayOut */
/** @typedef {{ date: string, peak: number, peakAt: number | null, final: number, trades?: number | null, afterTrades?: number | null, afterNet?: number | null, source?: string, peakClock?: string | null, gaveBack?: number, kind?: string, path?: number[], at?: string, choice?: string, pnl?: number, day?: string, ended?: number | null, change?: number | null }} ListRow */
/** @typedef {{ at: string, choice: string, pnl: number, pledge?: number, day: string, ended: number | null, change: number | null }} Shape */
/** @typedef {NonNullable<ReturnType<typeof pathOf>>} PathOfOut */
