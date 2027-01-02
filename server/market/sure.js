"use strict";
// What can be said 95 times in 100 (2 January 2027, docs/architecture/79).
//
// Which way a price goes NEXT cannot: 51 to 52 in 100 on every method tried. Two other questions can, once the day has gone far enough:
//
//   SIDE   will the day end on the side of yesterday's close, and of today's open, where the price stands now?
//   EXTREME is the day's high, or its low, already made?
//   STAY   and how far will the price keep within over the next 5, 15 and 60 minutes and to the close, both sides, on 95 of 100?
//
// SIDE and EXTREME are one reading: how far away the level is, in the distance one side usually still goes from this minute on
// (market/wall.js reachOf: the stock's range, the gap, the time of day, how lively today is), and how often such a level held.
//   MEASURED  the tables are from hourly bars of 375 NSE stocks, 21 February 2024 to 4 November 2025. On the 282 sessions after, which
//             they never saw: where the desk says 95 or more, the day ended on that side 98.1% of the time and the extreme held
//             98.2%. On 5-minute bars of 396 stocks (November and December 2026): 97.7% and 97.9%
//   LIMIT     it is a statement about a level left behind, not about the next move, and no reason to buy or sell. It is said for 8% of stocks
//             at 10:15, 38% over the day, 78% at 3:15 PM
//
// NIGHTLY  the server scores all of it on its own bars; where the last sessions held less than 95%, the distances are stretched until they
//          would have. They are never narrowed. Pure: no clock, no network, no record, no order.

const W = require("./wall");
const PACE = require("./pace");
const { onBand } = require("./ticks");
const { num, r2 } = require("../figures");

const SURE = 95;
const FROM = 585; // 9:45 AM: before it the day has said too little
const UNTIL = 925;
// [distance in usual reaches, how often it held, %]
const SIDE = [[0, 50], [0.05, 55.3], [0.1, 60.8], [0.2, 68.5], [0.3, 75.9], [0.4, 82], [0.5, 86.6], [0.6, 90], [0.7, 93.1], [0.85, 95.5], [1, 97.2], [1.25, 98.5], [1.5, 99.2], [2, 99.6]];
const EXTREME = [[0, 15.4], [0.05, 15.4], [0.1, 21.5], [0.2, 35.9], [0.3, 50.1], [0.4, 61.7], [0.5, 71.1], [0.6, 78.7], [0.7, 84.5], [0.85, 89.5], [1, 93.2], [1.25, 96], [1.5, 98], [2, 99]];
const HELD = { side: 98.1, extreme: 98.2, sessions: 282, stocks: 375 };

/** The chance, whole %, that a level `z` usual reaches away holds. Rounded down: 95 is said only when it is 95. */
const chance = (/** @type {number[][]} */ table, /** @type {number} */ z) => Math.min(99, Math.floor(W.readAt(table, z) + 1e-9));

/**
 * price: the price now; reach: how far one side usually still goes, in logs (wall.reachOf); min: minute of the day; scale: what last
 * night's check asks the reach to be stretched by.
 * Returns { rows: [{ id, side, level, pct, sure }], held } or null when it cannot be said
 */
function sureOf(/** @type {{ price: number, prevClose?: number | null, open?: number | null, high?: number | null, low?: number | null, reach: number | null | undefined, min: number, scale?: number }} */ { price, prevClose = null, open = null, high = null, low = null, reach, min, scale = 1 }) {
  if (!(price > 0) || !(Number(reach) > 0) || !(min >= FROM && min <= UNTIL)) return null;
  const r = Number(reach) * Math.max(1, scale);
  const far = (/** @type {number} */ level) => Math.abs(Math.log(price / level)) / r;
  /** @type {SureRow[]} */ const rows = [];
  const add = (/** @type {SureRow["id"]} */ id, /** @type {number | null} */ level, /** @type {number[][]} */ table) => {
    if (!num(level) || !(level > 0) || level === price) return;
    const pct = chance(table, far(level));
    rows.push({ id, side: price > level ? "above" : "below", level: r2(level), pct, sure: pct >= SURE });
  };
  add("close", prevClose, SIDE);
  add("open", open, SIDE);
  if (num(low) && low <= price) add("low", low, EXTREME);
  if (num(high) && high >= price) add("high", high, EXTREME);
  return rows.length ? { rows, held: HELD } : null;
}

/* ---- the 95 in 100 range */
// by half hour from 9:15, in the stock's usual 5-minute move: what neither side goes beyond on 95 of 100 occasions. On 40 sessions, each
// judged by a table fitted on the others, it held 95.2, 95.2, 95.1 and 95.1%; 94 to 96% in calm and in lively moments alike. By session
// the three short ones held 87% or more; to the close, 80% on the worst day: the whole market runs together
/** @type {Record<Stay, number[]>} */ const STAY = {
  m5: [4.15, 2.96, 2.43, 2.28, 2.13, 2.09, 2, 1.93, 1.95, 1.97, 2.04, 2.65, 3.42],
  m15: [6.72, 5.06, 4.22, 3.98, 3.76, 3.63, 3.54, 3.38, 3.51, 3.43, 3.62, 4.88, 4.44],
  h60: [11.24, 8.81, 7.85, 7.59, 7.34, 7.16, 6.89, 6.79, 6.94, 7.62, 8.71, 6.87, 4.4],
  rest: [20.65, 18.18, 17, 16.05, 15.13, 14.28, 13.21, 12.23, 11.29, 10.07, 9.37, 6.87, 4.4],
};
// what stretches it: today's pace, the last half hour's, the last bar's, the last bar's volume against its usual, yesterday's pace. Against
// the pace alone the error is 1.9, 1.3, 1.0 and 0.9% smaller, better on 40, 40, 37 and 33 of the 40 sessions
/** @type {Record<Stay, number[]>} */ const WIDER = { m5: [0.224, 0.166, 0.128, 0.083, 0.081], m15: [0.25, 0.161, 0.083, 0.073, 0.092], h60: [0.267, 0.122, 0.038, 0.059, 0.109], rest: [0.26, 0.051, 0.011, 0.057, 0.12] };
const MINUTES = { m5: 5, m15: 15, h60: 60, rest: 0 };
// the share of it that both sides stay inside on 7 of 10 (fitted on one month, 68% on the next, then set a little wider)
const SEVEN = { m5: 0.46, m15: 0.46, h60: 0.47, rest: 0.48 };
/** @type {Stay[]} */ const KEYS = ["m5", "m15", "h60", "rest"];
const LAST_SLOT = 73;

/** The last bar's volume against its usual one, as the tables count it: 0 = usual or not known. */
const volumeOf = (/** @type {number | null | undefined} */ v, /** @type {number | null | undefined} */ usual) => (Number(usual) > 0 && num(v) && v >= 0 ? Math.log((0.3 + Math.min(20, v / Number(usual))) / 1.3) : 0);

/** How far, % of the price, for one period. */
function stayPct(/** @type {Stay} */ key, /** @type {StayIn} */ { sigmaPct, slot, pace = null, volume = 0, eve = 0 }) {
  const [a, b, c, d, e] = WIDER[key];
  const wide = (pace ? a * pace.day + b * pace.recent + c * pace.last : 0) + d * volume + e * eve;
  return STAY[key][Math.min(12, Math.floor(slot / 6))] * Math.exp(wide) * sigmaPct;
}

/** The prices: 95 in 100, and inside it the 7 in 10. */
const linesAt = (/** @type {number} */ price, /** @type {number} */ pct, /** @type {number} */ pct70) => ({ low: onBand(price * (1 - pct / 100)), high: onBand(price * (1 + pct / 100)), low70: onBand(price * (1 - pct70 / 100)), high70: onBand(price * (1 + pct70 / 100)) });

/**
 * The 95 in 100 range from a price: { m5, m15, h60, rest }, each { minutes, pct, pct70, low, high, low70, high70 }; rest is null in the last hour. null when it
 * cannot be said. scale: last night's check, by period
 */
function stayOf(/** @type {StayIn & { price: number | null | undefined, scale?: Partial<Record<Stay, number>> | null }} */ q) {
  const { price, sigmaPct, slot, scale = null } = q;
  if (!num(price) || !(price > 0) || !(sigmaPct > 0) || !(slot >= 0) || slot > LAST_SLOT) return null;
  const left = (74 - slot) * 5;
  const one = (/** @type {Stay} */ key) => {
    const pct = r2(stayPct(key, q) * Math.max(1, (scale && scale[key]) || 1));
    return { minutes: key === "rest" ? left : Math.min(MINUTES[key], left), pct, pct70: r2(pct * SEVEN[key]), ...linesAt(price, pct, pct * SEVEN[key]) };
  };
  return { m5: one("m5"), m15: one("m15"), h60: one("h60"), rest: left > 60 ? one("rest") : null };
}

/** The same range from the price now: it was worked out at the last finished bar. @param {ReturnType<typeof stayOf> | undefined} stay @param {number} price */
function around(stay, price) {
  if (!stay || !(price > 0)) return stay || null;
  const move = (/** @type {NonNullable<typeof stay>["m5"]} */ x) => ({ ...x, ...linesAt(price, x.pct, x.pct70) });
  return { m5: move(stay.m5), m15: move(stay.m15), h60: move(stay.h60), rest: stay.rest ? move(stay.rest) : null };
}

/* ---- the nightly check */
const CHECKS = [585, 615, 675, 735, 795, 855, 915];
const NIGHTS = 20;
const IST = 5.5 * 3600000;
const minOf = (/** @type {number} */ t) => Math.floor(((t + IST) % 86400000) / 60000);
const logOf = (/** @type {{ c: number }} */ b, /** @type {{ c: number, o: number }[]} */ bars, /** @type {number} */ j) => b.c / (j ? bars[j - 1].c : bars[j].o) - 1;

/** One stock's part: the newest sessions, each against what was known before it. @param acc date → { far, need } */
function tally(/** @type {Acc} */ acc, /** @type {Session[]} */ S) {
  for (let k = Math.max(W.NEED, S.length - NIGHTS); k < S.length; k += 1) {
    const d = S[k];
    const bars = d.bars || [];
    if (bars.length < 60 || Math.abs(Math.log(d.o / S[k - 1].c)) > 0.2) continue;
    const before = S.slice(Math.max(0, k - 40), k).filter((x) => x.bars && x.bars.length >= 60);
    // the usual 5-minute move and volume, and yesterday's pace
    const rets = before.flatMap((x) => /** @type {Bar[]} */ (x.bars).map((b, j, all) => logOf(b, all, j)));
    if (rets.length < 200) continue;
    const rms = (/** @type {number} */ cap) => Math.sqrt(rets.reduce((a, x) => a + Math.min(x * x, cap), 0) / rets.length);
    const sigma = rms((5 * rms(Infinity)) ** 2);
    const slotOf = (/** @type {Bar} */ b) => Math.round((minOf(b.t) - 555) / 5);
    /** @type {number[]} */ const vol = new Array(75).fill(0);
    const late = before.slice(-20);
    for (const x of late) for (const b of /** @type {Bar[]} */ (x.bars)) if (slotOf(b) < 75) vol[slotOf(b)] += (b.v || 0) / late.length;
    const last = before[before.length - 1];
    const eve = paceOf(/** @type {Bar[]} */ (last.bars), sigma);
    const day = acc.get(/** @type {string} */ (d.date)) || { sure: [], need: { m5: [], m15: [], h60: [], rest: [] } };
    acc.set(/** @type {string} */ (d.date), day);
    const read = PACE.reader(sigma);
    let high = 0;
    let low = Infinity;
    for (let j = 0; j < bars.length - 1; j += 1) {
      const b = bars[j];
      const slot = slotOf(b);
      const pace = read(logOf(b, bars, j), slot);
      high = Math.max(high, b.h);
      low = Math.min(low, b.l);
      const min = 560 + slot * 5;
      if (!CHECKS.includes(min)) continue;
      const rest = bars.slice(j + 1);
      const end = d.c;
      const reach = W.reachOf(S, k, d.o, min, { date: d.date, high, low });
      const said = sureOf({ price: b.c, prevClose: S[k - 1].c, open: d.o, high, low, reach, min });
      const held = { close: (x = 0) => (b.c > x ? end > x : end < x), open: (x = 0) => (b.c > x ? end > x : end < x), high: () => Math.max(...rest.map((x) => x.h)) <= high, low: () => Math.min(...rest.map((x) => x.l)) >= low };
      const at = { close: S[k - 1].c, open: d.o, high, low };
      // how far each level was, so that a stretch can be tried on it
      for (const r of said ? said.rows : []) day.sure.push([Math.abs(Math.log(b.c / at[r.id])) / Number(reach), r.id === "close" || r.id === "open" ? 0 : 1, held[r.id](at[r.id]) ? 1 : 0]);
      if (slot > LAST_SLOT) continue;
      for (const key of KEYS) {
        if (key === "rest" && slot > 61) continue;
        const part = key === "rest" ? rest : rest.filter((x) => slotOf(x) <= slot + MINUTES[key] / 5);
        if (!part.length) continue;
        const went = Math.max(Math.max(...part.map((x) => x.h)) / b.c - 1, 1 - Math.min(...part.map((x) => x.l)) / b.c);
        day.need[key].push((went * 100) / stayPct(key, { sigmaPct: sigma * 100, slot, pace, volume: volumeOf(b.v, vol[slot]), eve }));
      }
    }
  }
  return acc;
}

/** How fast a finished session ran, over all of it: 0 = usual. @param sigma the stock's usual 5-minute move, as a fraction */
function paceOf(/** @type {Bar[]} */ bars, /** @type {number} */ sigma) {
  if (!bars || !bars.length || !(sigma > 0)) return 0;
  const read = PACE.reader(sigma);
  let day = 0;
  bars.forEach((b, j) => (day = read(logOf(b, bars, j), Math.round((minOf(b.t) - 555) / 5)).day));
  return day;
}

/** Every stock counted. Returns { available, days, sure: { said, right, of }, stay: { m5: held %, … }, model: { sure, stay } } */
function score(/** @type {Acc} */ acc) {
  const days = [...acc.keys()].sort().slice(-NIGHTS).map((d) => /** @type {NonNullable<ReturnType<Acc["get"]>>} */ (acc.get(d)));
  const seen = days.flatMap((d) => d.sure);
  if (days.length < NIGHTS || seen.length < 2000) return { available: false, reason: `Too few sessions to check what is said at 95%: ${days.length} (needs ${NIGHTS}).`, model: null };
  const at = (/** @type {number} */ f) => {
    const said = seen.filter(([z, kind]) => chance(kind ? EXTREME : SIDE, z / f) >= SURE);
    return { said: said.length, right: said.length ? r2((said.reduce((a, x) => a + x[2], 0) / said.length) * 100) : null };
  };
  const now = at(1);
  let f = 1;
  while (f < 1.6 && Number(at(f).right ?? 100) < SURE) f = r2(f + 0.05);
  /** @type {Partial<Record<Stay, number>>} */ const stay = {};
  /** @type {Partial<Record<Stay, number>>} */ const held = {};
  for (const key of KEYS) {
    const need = days.flatMap((d) => d.need[key]).sort((a, b) => a - b);
    if (need.length < 500) continue;
    held[key] = r2((need.filter((x) => x <= 1).length / need.length) * 100);
    stay[key] = r2(Math.min(1.4, Math.max(1, need[Math.ceil(0.95 * need.length) - 1])));
  }
  return { available: true, days: days.length, sure: { ...now, of: seen.length }, stay: held, model: { sure: f, stay } };
}

module.exports = { SURE, HELD, sureOf, stayOf, around, stayPct, volumeOf, paceOf, tally, score };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {"m5" | "m15" | "h60" | "rest"} Stay */
/** @typedef {{ sigmaPct: number, slot: number, pace?: import("./pace").Pace | null, volume?: number, eve?: number }} StayIn */
/** @typedef {{ id: "close" | "open" | "low" | "high", side: "above" | "below", level: number, pct: number, sure: boolean }} SureRow */
/** @typedef {import("./wall").Shape} Session */
/** @typedef {Map<string, { sure: number[][], need: Record<Stay, number[]> }>} Acc */
