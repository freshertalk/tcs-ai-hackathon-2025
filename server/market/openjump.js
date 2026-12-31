"use strict";
// The opening jump (29 December 2026) — docs/architecture/47-the-opening-jump.md. Selling short what opened too high.
//
// THE IDEA    outside the NIFTY 100 a stock that opens far above the others is bought by those who read the news last; much of the
//             jump is given back within the first hour
// THE RULE    every NIFTY 500 stock outside the NIFTY 100 that trades ₹5 crore a day or more: its opening gap less the middle stock's gap. Those
//             1.5% or more above it, the largest against their own usual day range first, ten at most. SELL SHORT at 9:20, stop 2.5%,
//             bought back at 10:15
// FOUND       public hourly bars, sold at the opening price, before costs: 2024 and 2025 +0.40% a day (t 6.4), 2026, kept aside, +0.26% (t 3.1). It has
//             shrunk every year. 5-minute bars, 50 sessions, sold at 9:20, after costs: +0.31% a day (t 3.0). Sold at 9:25: little is left
// NOT THERE   in the NIFTY 100 (nothing in 2026), nor in buying what opened too low
// ITS STATE   paper until proof.js says otherwise
//
// FORMS       the desk searches 36 forms of it by itself (`search`): sell what opened high or buy what opened low, by the gap alone or the
//             gap with the first five minutes, 1, 1.5 or 2.5% from the middle, out at 10:15, 1:15 or 3:10. A form must pay on the older 60%
//             of the days AND on the newer 40% before it goes on trial, and the trial counts only the days after that
//
// The same functions pick in the evening's replay and live. Pure: no clock, no network, no record, no order.

const RULE = { version: 2, max: 10, stop: 2.5, entryMin: 560, look: 20, minCr: 5, slipPct: 0.05, stressPct: 0.1, minStocks: 150, broken: 20, notional: 100000 };
const EXITS = [615, 795, 910]; // 10:15 AM, 1:15 PM, 3:10 PM
/** @type {Shape[]} */ const FORMS = [];
for (const side of ["short", "long"]) for (const five of [false, true]) for (const over of [1.5, 1, 2.5]) for (const exit of EXITS) FORMS.push({ id: `${side}-${five ? "five" : "gap"}-${over}-${exit}`, side, five, over, exit });
const BASE = "short-gap-1.5-615"; // the form found by hand on 29 December 2026: always the first on trial
const formOf = (/** @type {string} */ id) => FORMS.find((f) => f.id === id) || null;
const IST = 5.5 * 3600000;
const { num, z3: r3 } = require("../figures");
const minOf = (/** @type {number} */ t) => Math.round(((t + IST) % 86400000) / 60000);
const dateOf = (/** @type {number} */ t) => new Date(t + IST).toISOString().slice(0, 10);
const mean = (/** @type {number[]} */ a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const median = (/** @type {number[]} */ a) => {
  const s = [...a].sort((x, z) => x - z);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
/** The opening gap, %. Beyond 20% it is a split or a bad print: null. */
const gapOf = (/** @type {number} */ close, /** @type {number} */ open) => (close > 0 && open > 0 && Math.abs(open / close - 1) * 100 <= RULE.broken ? (open / close - 1) * 100 : null);

/** One side on one session's 5-minute bars, % of the entry. A bar beyond the stop pays the stop, or its open when that is worse. Returns { gross, net, stress, how } or null */
function leg(/** @type {Bar[]} */ bars, /** @type {(entry: number, exit: number, qty: number, long: boolean) => number} */ cost, /** @type {string} */ side = "short", /** @type {number} */ exit = EXITS[0]) {
  const j0 = bars.findIndex((b) => minOf(b.t) === RULE.entryMin);
  if (j0 < 0) return null;
  const s = side === "long" ? 1 : -1;
  const entry = bars[j0].o;
  const stop = entry * (1 - (s * RULE.stop) / 100);
  let px = null;
  let how = "time";
  for (let j = j0; j < bars.length && px === null; j += 1) {
    const b = bars[j];
    if (minOf(b.t) >= exit) px = b.o;
    else if (s > 0 ? b.l <= stop : b.h >= stop) {
      px = s > 0 ? Math.min(b.o, stop) : Math.max(b.o, stop);
      how = "stop";
    }
  }
  if (px === null) return null; // the bars end before the way out: not a whole trade
  const gross = ((px - entry) * s * 100) / entry;
  const paid = (cost(entry, px, RULE.notional / entry, s > 0) / RULE.notional) * 100;
  return { gross, net: gross - paid - 2 * RULE.slipPct, stress: gross - paid - 2 * RULE.stressPct, how };
}
// both sides and the three ways out, [gross, net] each: a year of 400 stocks is held at once, so as plain numbers
const legsOf = (/** @type {Bar[]} */ bars, /** @type {(entry: number, exit: number, qty: number, long: boolean) => number} */ cost) => {
  const out = new Float32Array(EXITS.length * 4).fill(NaN);
  ["short", "long"].forEach((side, i) =>
    EXITS.forEach((exit, j) => {
      const l = leg(bars, cost, side, exit);
      if (l) out.set([l.gross, l.net], (i * EXITS.length + j) * 2);
    })
  );
  return out;
};
const legAt = (/** @type {Float32Array} */ legs, /** @type {Shape} */ f) => {
  const k = ((f.side === "long" ? EXITS.length : 0) + EXITS.indexOf(f.exit)) * 2;
  return Number.isNaN(legs[k]) ? null : { gross: legs[k], net: legs[k + 1], stress: legs[k + 1] - 2 * (RULE.stressPct - RULE.slipPct) };
};

/** The first five minutes, %: from the opening price to the price at 9:20; null without both. */
const firstOf = (/** @type {Bar[]} */ bars) => {
  const b = bars.find((x) => minOf(x.t) === RULE.entryMin);
  return b ? (b.o / bars[0].o - 1) * 100 : null;
};
/** One stock's sessions from its bars (oldest first): what the rule knows before the open, and the trade. */
function rowsOf(/** @type {Bar[]} */ bars, /** @type {(entry: number, exit: number, qty: number, long: boolean) => number} */ cost) {
  /** @type {{ date: string, b: Bar[] }[]} */ const days = [];
  for (const b of bars) {
    const date = dateOf(b.t);
    if (!days.length || days[days.length - 1].date !== date) days.push({ date, b: [] });
    days[days.length - 1].b.push(b);
  }
  return days
    .filter((d) => minOf(d.b[0].t) === 555)
    .map((d) => {
      const h = Math.max(...d.b.map((b) => b.h));
      const l = Math.min(...d.b.map((b) => b.l));
      return { date: d.date, o: d.b[0].o, c: d.b[d.b.length - 1].c, range: (h / l - 1) * 100, cr: d.b.reduce((s, b) => s + (b.v || 0) * b.c, 0) / 1e7, first: firstOf(d.b), legs: legsOf(d.b, cost) };
    });
}
/** What is known of a stock before session i: its last close, its usual day range and what it usually trades (₹ crore); or null. */
function before(/** @type {Row[]} */ rows, /** @type {number} */ i) {
  if (i < RULE.look) return null;
  const past = rows.slice(i - RULE.look, i);
  return { c: past[past.length - 1].c, range: /** @type {number} */ (mean(past.map((r) => r.range))), cr: median(past.map((r) => r.cr)) };
}

/** The list. @param list - [{ symbol, gap, first, range, cr }] every stock this morning @returns at most ten { …, over, size }, or null: too few stocks to say what is usual */
function pick(/** @type {ListRow[]} */ list, /** @type {Shape} */ form) {
  const of = (/** @type {ListRow} */ x) => (form.five ? /** @type {number} */ (x.gap) + x.first : /** @type {number} */ (x.gap));
  const all = list.filter((x) => num(x.gap) && x.range > 0 && x.cr >= RULE.minCr && num(of(x)));
  if (all.length < RULE.minStocks) return null;
  const mid = median(all.map(of));
  const s = form.side === "long" ? -1 : 1;
  return all
    .map((x) => ({ ...x, over: (of(x) - mid) * s, size: ((of(x) - mid) * s) / x.range }))
    .filter((x) => x.over >= form.over)
    .sort((a, z) => z.size - a.size || (a.symbol < z.symbol ? -1 : 1))
    .slice(0, RULE.max);
}

/** One stock's part of every morning. @param by Map(date → [{ symbol, gap, range, cr, first, legs }]) */
function add(/** @type {Map<string, ListRow[]>} */ by, /** @type {string} */ symbol, /** @type {Row[]} */ rows) {
  for (let i = RULE.look; i < rows.length; i += 1) {
    const p = /** @type {NonNullable<ReturnType<typeof before>>} */ (before(rows, i));
    const x = { symbol, gap: gapOf(p.c, rows[i].o), range: p.range, cr: p.cr, first: rows[i].first, legs: rows[i].legs };
    /** @type {ListRow[]} */ (by.get(rows[i].date) || by.set(rows[i].date, []).get(rows[i].date)).push(x);
  }
  return by;
}
/** Every morning replayed. Returns [{ date, n, R, stress, gross, net, worst }] oldest first; a day without a jump is no day */
function replay(/** @type {Map<string, ListRow[]>} */ by, /** @type {Shape} */ form) {
  /** @type {OutRow[]} */ const out = [];
  for (const date of [...by.keys()].sort()) {
    const legs = /** @type {NonNullable<ReturnType<typeof legAt>>[]} */ ((pick(/** @type {ListRow[]} */ (by.get(date)), form) || []).map((x) => legAt(x.legs, form)).filter(Boolean));
    if (!legs.length) continue;
    const of = (/** @type {"net" | "stress" | "gross"} */ k) => /** @type {number} */ (mean(legs.map((l) => l[k])));
    out.push({ date, n: legs.length, R: r3(of("net") / RULE.stop), stress: r3(of("stress") / RULE.stop), gross: r3(of("gross")), net: r3(of("net")), worst: r3(Math.min(...legs.map((l) => l.net))) });
  }
  return out;
}

const tOf = (/** @type {number[]} */ v) => {
  const m = /** @type {number} */ (mean(v));
  const sd = v.length > 1 ? Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / (v.length - 1)) : 0;
  return sd > 1e-9 ? (m / sd) * Math.sqrt(v.length) : 0;
};
const SEARCH = { minDays: 100, older: 0.6, tOlder: 2.5, tNewer: 1.5 };
/** Every form on the stored days. It passes when it pays after costs on the older days beyond luck, and on the newer ones again. @returns best first */
async function search(/** @type {Map<string, ListRow[]>} */ by, /** @type {() => Promise<unknown>} */ pause = async () => {}) {
  const dates = [...by.keys()].sort();
  const cut = dates[Math.floor(dates.length * SEARCH.older)];
  /** @type {Shape2[]} */ const out = [];
  for (const f of FORMS) {
    const days = replay(by, f);
    await pause();
    const a = days.filter((d) => d.date < cut).map((d) => d.net);
    const b = days.filter((d) => d.date >= cut).map((d) => d.net);
    if (!a.length || !b.length) continue;
    const pass = days.length >= SEARCH.minDays && /** @type {number} */ (mean(a)) > 0 && /** @type {number} */ (mean(b)) > 0 && tOf(a) >= SEARCH.tOlder && tOf(b) >= SEARCH.tNewer && /** @type {number} */ (mean(days.map((d) => d.stress))) > 0;
    out.push({ id: f.id, days: days.length, older: r3(/** @type {number} */ (mean(a))), newer: r3(/** @type {number} */ (mean(b))), t: r3(tOf(days.map((d) => d.net))), pass });
  }
  return out.sort((/** @type {Shape2} */ x, /** @type {Shape2} */ z) => Number(z.pass) - Number(x.pass) || z.t - x.t);
}

module.exports = { RULE, EXITS, FORMS, BASE, SEARCH, formOf, gapOf, leg, legAt, rowsOf, before, pick, add, replay, search };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {{ id: string, side: string, five: boolean, over: number, exit: number }} Shape */
/** @typedef {{ date: string, o: number, c: number, range: number, cr: number, first: number, legs: Float32Array }} Row */
/** @typedef {{ symbol: string, gap: number | null, range: number, cr: number, first: number, legs: Float32Array }} ListRow */
/** @typedef {{ id: string, days: number, older: number, newer: number, t: number, pass: boolean }} Shape2 */
/** @typedef {{ date: string, n: number, R: number, stress: number, gross: number, net: number, worst: number }} OutRow */
