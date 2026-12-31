"use strict";
// The overnight pair (28 December 2026) — docs/architecture/42-the-overnight-pair.md. One pair of stocks a day, long and short.
//
// THE IDEA    some stocks keep rising between the close and the next open and give it back during the day; others keep falling
//             overnight and are bought back during the day. Published abroad (Lou, Polk & Skouras, "A Tug of War", 2019) and
//             found in the NIFTY 100 in every period since 2008. Buying one and selling the other takes the market's own
//             direction out, which is most of the noise in every other set-up of this desk.
// THE RULE    for each stock: its overnight moves over the last 60 sessions, added up, against the other stocks'. Of those that did
//             it again this morning (a gap on the habit's side, 0.3% or more beyond the middle stock's), BUY the weakest
//             overnight, SELL SHORT the strongest. In at 9:20, stop 1.5%, out at the square-off time
// LEFT OUT    a stock on its ex-dividend day: it opens lower by the dividend, which is no overnight fall (12 such buys in five
//             years lost 0.85% on average)
// WIDE DAYS   (31 Dec 2026) the same pair, counted a second time only on mornings when the stocks' gaps lie further apart than usual: their
//             spread at least 1.25 times the middle one of the 60 mornings before, about one morning in four. On ten years of daily bars it
//             made more there, before costs (hardly more in 2022-25); at 9:20 prices no difference is shown yet. A form of its own, with its own proof
// ITS STATE   the edge is there before costs; costs take most of it. So it is paper until proof.js says otherwise
//
// The same functions pick in the evening's replay and at 9:20 live. Pure: no clock, no network, no record, no order.

const { exitMinFor } = require("./session");

const RULE = { version: 2, look: 60, habit: 1, gap: 0.3, stop: 1.5, entryMin: 560, notional: 100000, slipPct: 0.02, stressPct: 0.05, broken: 20, minStocks: 40, wide: 1.25, usual: 60 };
const IST = 5.5 * 3600000;
const { num, z3: r3 } = require("../figures");
const minOf = (/** @type {number} */ t) => Math.round(((t + IST) % 86400000) / 60000);
const mean = (/** @type {number[]} */ a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const median = (/** @type {number[]} */ a) => {
  const s = [...a].sort((x, z) => x - z);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
/** From a close to the next open, %. A jump beyond 20% is a split or a bad print, not a move: null. */
const nightOf = (/** @type {number} */ close, /** @type {number} */ open) => {
  if (!(close > 0) || !(open > 0)) return null;
  const p = Math.log(open / close) * 100;
  return Math.abs(p) > RULE.broken ? null : p;
};

/** One leg on one session's 5-minute bars, % of the entry after charges and slippage. Returns { net, stress, gross, how } or null */
function leg(/** @type {string} */ date, /** @type {Bar[]} */ bars, /** @type {number} */ s, /** @type {(entry: number, exit: number, qty: number, long: boolean) => number} */ cost) {
  const j0 = bars.findIndex((b) => minOf(b.t) === RULE.entryMin);
  if (j0 < 0) return null;
  const out = exitMinFor(date);
  const entry = bars[j0].o;
  const stop = entry * (1 - (s * RULE.stop) / 100);
  let px = null;
  let how = "time";
  for (let j = j0; j < bars.length && px === null; j += 1) {
    const b = bars[j];
    if (minOf(b.t) >= out) px = b.o;
    else if (s > 0 ? b.l <= stop : b.h >= stop) {
      px = s > 0 ? Math.min(b.o, stop) : Math.max(b.o, stop);
      how = "stop";
    }
  }
  if (px === null) px = bars[bars.length - 1].c;
  const gross = ((px - entry) * s * 100) / entry;
  const paid = (cost(entry, px, RULE.notional / entry, s > 0) / RULE.notional) * 100;
  return { gross, net: gross - paid - 2 * RULE.slipPct, stress: gross - paid - 2 * RULE.stressPct, how };
}

/** A stock's sessions [{ date, b }] (oldest first) as this rule needs them, each with both possible legs already worked out. */
function rowsOf(/** @type {Day[]} */ days, /** @type {(entry: number, exit: number, qty: number, long: boolean) => number} */ cost) {
  return days
    .filter((d) => d.b.length && minOf(d.b[0].t) === 555)
    .map((d) => ({ date: d.date, o: d.b[0].o, c: d.b[d.b.length - 1].c, up: leg(d.date, d.b, 1, cost), down: leg(d.date, d.b, -1, cost) }));
}
/** The habit known before session i: the last 60 overnight moves added up, or null without them. */
function habitBefore(/** @type {Row[]} */ rows, /** @type {number} */ i) {
  if (i < RULE.look + 1) return null;
  let sum = 0;
  for (let k = i - RULE.look; k < i; k += 1) sum += nightOf(/** @type {number} */ (rows[k - 1].c), rows[k].o) || 0;
  return sum;
}

/** How far apart one morning's gaps lie: their standard deviation, a gap 8% or more from the middle one left out (news, not the market). */
function spreadOf(/** @type {number[]} */ gaps) {
  const all = gaps.filter(num);
  if (all.length < RULE.minStocks) return null;
  const mid = median(all);
  const near = all.filter((x) => Math.abs(x - mid) < 8);
  const m = /** @type {number} */ (mean(near));
  return r3(Math.sqrt(/** @type {number} */ (mean(near.map((x) => (x - m) ** 2))))); // rounded here: the morning and the evening compare the same figure
}
/** This morning's spread against the usual one. @param before the spreads of the mornings before, oldest first @returns 1 = as usual, or null */
function wideOf(/** @type {number} */ spread, /** @type {number[]} */ before) {
  const last = before.filter((x) => x > 0).slice(-RULE.usual);
  return num(spread) && last.length === RULE.usual ? r3(spread / median(last)) : null;
}
/** Every stored morning's spread. Returns [{ date, s }] oldest first */
function spreadsOf(/** @type {Record<string, Row[]>} */ rows) {
  /** @type {Map<string, number[]>} */ const by = new Map();
  for (const list of Object.values(rows)) for (let i = 1; i < list.length; i += 1) /** @type {number[]} */ (by.get(list[i].date) || by.set(list[i].date, []).get(list[i].date)).push(/** @type {number} */ (nightOf(/** @type {number} */ (list[i - 1].c), list[i].o)));
  return [...by.keys()].sort().map((date) => ({ date, s: spreadOf(/** @type {number[]} */ (by.get(date))) })).filter((x) => x.s !== null);
}

/**
 * The pair. @param list - [{ symbol, habit, gap }] every stock this morning Returns { long, short } each { symbol, habit, z, gap }, or null
 * @returns {{ long: ListRow, short: ListRow } | null}
 */
function pick(/** @type {ListRow[]} */ list) {
  const all = list.filter((x) => num(x.habit) && num(x.gap));
  if (all.length < RULE.minStocks) return null;
  const m = /** @type {number} */ (mean(all.map((x) => x.habit)));
  const sd = Math.sqrt(/** @type {number} */ (mean(all.map((x) => (x.habit - m) ** 2))));
  if (!(sd > 0)) return null;
  const mid = median(all.map((x) => x.gap));
  const seen = all.map((x) => ({ ...x, z: (x.habit - m) / sd, rel: x.gap - mid })).filter((x) => Math.abs(x.z) >= RULE.habit && Math.abs(x.rel) >= RULE.gap && Math.sign(x.z) === Math.sign(x.rel));
  const by = seen.sort((a, z) => a.z - z.z || (a.symbol < z.symbol ? -1 : 1));
  const long = by[0];
  const short = by[by.length - 1];
  return long && long.z < 0 && short.z > 0 ? { long, short } : null;
}

/** Every session replayed. @param rows - { symbol: rowsOf(…) } @param ex - { date: [symbols on their ex-date] } Returns [{ date, n, R, stress, gross, net, long, short, wide }] oldest first */
function replay(/** @type {Record<string, Row[]>} */ rows, /** @type {ExDatesOut} */ ex = {}) {
  /** @type {Map<string, ListRow[]>} */ const by = new Map();
  for (const [symbol, list] of Object.entries(rows))
    for (let i = RULE.look + 1; i < list.length; i += 1) {
      if (ex[list[i].date] && ex[list[i].date].includes(symbol)) continue;
      const x = { symbol, habit: habitBefore(list, i), gap: nightOf(/** @type {number} */ (list[i - 1].c), list[i].o), row: list[i] };
      /** @type {ListRow[]} */ (by.get(list[i].date) || by.set(list[i].date, []).get(list[i].date)).push(/** @type {ListRow} */ (x));
    }
  /** @type {Day2[]} */ const out = [];
  const spreads = spreadsOf(rows);
  const at = new Map(spreads.map((x, i) => [x.date, i]));
  const wide = (/** @type {string} */ date) => (at.has(date) ? wideOf(/** @type {number} */ (spreads[/** @type {number} */ (at.get(date))].s), /** @type {number[]} */ (spreads.slice(Math.max(0, /** @type {number} */ (at.get(date)) - RULE.usual), at.get(date)).map((x) => x.s))) : null);
  for (const date of [...by.keys()].sort()) {
    const p = pick(/** @type {ListRow[]} */ (by.get(date)));
    if (!p || !p.long.row.up || !p.short.row.down) continue;
    const legs = [p.long.row.up, p.short.row.down];
    const of = (/** @type {string} */ k) => /** @type {number} */ (mean(legs.map((l) => /** @type {Record<string, number>} */ (/** @type {unknown} */ (l))[k])));
    out.push({ date, n: 2, R: r3(of("net") / RULE.stop), stress: r3(of("stress") / RULE.stop), gross: r3(of("gross")), net: r3(of("net")), long: p.long.symbol, short: p.short.symbol, wide: wide(date) });
  }
  return out;
}

/** What tomorrow at 9:20 needs of each stock: its habit and its last close. @param to the last session of the store */
function tailOf(/** @type {Record<string, Row[]>} */ rows, /** @type {string} */ to) {
  /** @type {Record<string, { habit: number, c: number }>} */ const out = {};
  for (const [symbol, list] of Object.entries(rows)) {
    const last = list[list.length - 1];
    const habit = last && last.date === to ? habitBefore(/** @type {Row[]} */ ([...list, { o: last.c }]), list.length) : null;
    if (habit !== null) out[symbol] = { habit: /** @type {number} */ (r3(habit)), c: /** @type {number} */ (last.c) };
  }
  return out;
}

/**
 * The figures of a list of replayed sessions.
 * @returns {SumResult}
 */
function sum(/** @type {Day2[]} */ days) {
  const n = days.length;
  if (!n) return { days: 0, gross: null, net: null, t: null, won: null, worst: null };
  const net = days.map((d) => d.net);
  const m = /** @type {number} */ (mean(net));
  const sd = n > 1 ? Math.sqrt(net.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1)) : 0;
  return { days: n, from: days[0].date, to: days[n - 1].date, gross: r3(mean(days.map((d) => d.gross))), net: r3(m), t: sd > 1e-9 ? r3((m / sd) * Math.sqrt(n)) : null, won: Math.round((net.filter((x) => x > 0).length / n) * 100), worst: r3(Math.min(...net)) };
}

module.exports = { RULE, nightOf, leg, rowsOf, spreadOf, wideOf, spreadsOf, pick, replay, tailOf, sum };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../setupfactory").ExDatesOut} ExDatesOut */
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {{ date: string, b: Bar[], at: Map<number, number>, so: SoRow[], o: number, h: number, l: number, c: number, v: number }} Day */
/** @typedef {{ c: number, v: number, vwap: number, hi: number, lo: number, far: number }} SoRow */
/** @typedef {{ date: string, o: number, c?: number, up?: Up, down?: Up }} Row */
/** @typedef {{ gross: number, net: number, stress: number, how: string }} Up */
/** @typedef {{ symbol: string, habit: number, gap: number, row: Row, z?: number, rel?: number }} ListRow */
/** @typedef {{ date: string, n: number, R: number, stress: number, gross: number, net: number, long?: string, short?: string, wide?: number | null, worst?: number }} Day2 */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof pick>>["long"]> & { last: number }} PickLong */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof pick>>["short"]> & { last: number }} PickShort */
/** @typedef {NonNullable<ReturnType<typeof tailOf>>} TailOfOut */
/** @typedef {{ days: number, gross: number | null, net: number | null, t: number | null, won: number | null, worst: number | null, from?: string, to?: string }} SumResult */
