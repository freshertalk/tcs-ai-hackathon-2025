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
// The same functions pick in the evening's replay and at 9:16 live. Pure: no clock, no network, no record, no order.

const RULE = { version: 1, over: 1.5, max: 10, stop: 2.5, entryMin: 560, exitMin: 615, look: 20, minCr: 5, slipPct: 0.05, stressPct: 0.1, minStocks: 150, broken: 20, notional: 100000 };
const IST = 5.5 * 3600000;
const num = (x) => typeof x === "number" && Number.isFinite(x);
const minOf = (t) => Math.round(((t + IST) % 86400000) / 60000);
const dateOf = (t) => new Date(t + IST).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const r3 = (x) => (num(x) ? Math.round(x * 1000) / 1000 || 0 : null);
const median = (a) => {
  const s = [...a].sort((x, z) => x - z);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
/** The opening gap, %. Beyond 20% it is a split or a bad print: null. */
const gapOf = (close, open) => (close > 0 && open > 0 && Math.abs(open / close - 1) * 100 <= RULE.broken ? (open / close - 1) * 100 : null);

/** The short on one session's 5-minute bars, % of the entry. A bar beyond the stop pays the stop, or its open when that is worse. */
function leg(bars, cost) {
  const j0 = bars.findIndex((b) => minOf(b.t) === RULE.entryMin);
  if (j0 < 0) return null;
  const entry = bars[j0].o;
  const stop = entry * (1 + RULE.stop / 100);
  let px = null;
  let how = "time";
  for (let j = j0; j < bars.length && px === null; j += 1) {
    const b = bars[j];
    if (minOf(b.t) >= RULE.exitMin) px = b.o;
    else if (b.h >= stop) {
      px = Math.max(b.o, stop);
      how = "stop";
    }
  }
  if (px === null) return null; // the bars end before 10:15: not a whole trade
  const gross = ((entry - px) / entry) * 100;
  const paid = (cost(entry, px, RULE.notional / entry, false) / RULE.notional) * 100;
  return { gross, net: gross - paid - 2 * RULE.slipPct, stress: gross - paid - 2 * RULE.stressPct, how };
}

/** One stock's sessions from its bars (oldest first): what the rule knows before the open, and the trade. */
function rowsOf(bars, cost) {
  const days = [];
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
      return { date: d.date, o: d.b[0].o, c: d.b[d.b.length - 1].c, range: (h / l - 1) * 100, cr: d.b.reduce((s, b) => s + (b.v || 0) * b.c, 0) / 1e7, leg: leg(d.b, cost) };
    });
}
/** What is known of a stock before session i: its last close, its usual day range and what it usually trades (₹ crore); or null. */
function before(rows, i) {
  if (i < RULE.look) return null;
  const past = rows.slice(i - RULE.look, i);
  return { c: past[past.length - 1].c, range: mean(past.map((r) => r.range)), cr: median(past.map((r) => r.cr)) };
}

/** The list. @param list [{ symbol, gap, range, cr }] every stock this morning @returns at most ten { …, over, size }, or null: too few stocks to say what is usual */
function pick(list) {
  const all = list.filter((x) => num(x.gap) && x.range > 0 && x.cr >= RULE.minCr);
  if (all.length < RULE.minStocks) return null;
  const mid = median(all.map((x) => x.gap));
  return all
    .map((x) => ({ ...x, over: x.gap - mid, size: (x.gap - mid) / x.range }))
    .filter((x) => x.over >= RULE.over)
    .sort((a, z) => z.size - a.size || (a.symbol < z.symbol ? -1 : 1))
    .slice(0, RULE.max);
}

/** One stock's part of every morning. @param by Map(date → [{ symbol, gap, range, cr, leg }]) */
function add(by, symbol, rows) {
  for (let i = RULE.look; i < rows.length; i += 1) {
    const p = before(rows, i);
    const x = { symbol, gap: gapOf(p.c, rows[i].o), range: p.range, cr: p.cr, leg: rows[i].leg };
    (by.get(rows[i].date) || by.set(rows[i].date, []).get(rows[i].date)).push(x);
  }
  return by;
}
/** Every morning replayed. @returns [{ date, n, R, stress, gross, net, worst }] oldest first; a day without a jump is no day */
function replay(by) {
  const out = [];
  for (const date of [...by.keys()].sort()) {
    const legs = (pick(by.get(date)) || []).map((x) => x.leg).filter(Boolean);
    if (!legs.length) continue;
    const of = (k) => mean(legs.map((l) => l[k]));
    out.push({ date, n: legs.length, R: r3(of("net") / RULE.stop), stress: r3(of("stress") / RULE.stop), gross: r3(of("gross")), net: r3(of("net")), worst: r3(Math.min(...legs.map((l) => l.net))) });
  }
  return out;
}

module.exports = { RULE, gapOf, leg, rowsOf, before, pick, add, replay };
