"use strict";
// The race (29 December 2026) — docs/architecture/46-odds-and-self-learning.md. Which comes first, the target or the stop?
//
// A plan said "At the target ₹1,900" and never how often a target that far is reached before its stop. This is that figure.
//
//   DISTANCE  both are measured in the stock's own reach: how far one side usually still goes until the close, at this time of this
//             day (market/wall.js reachOf). Measured so, one table serves every stock and every hour from 9:30 to 2:30 PM
//   TABLE     how often the target came first, how often the stop did, and where the price stood at the close when neither came.
//             Every stock, long AND short from the same moment, so the market's own direction cancels out: it is what a trade gets
//             that has NO edge. A minute-bar that holds both counts as the stop
//   MEASURED  100 stocks, 60 sessions of 5-minute bars to 24 December 2026: the table of the first 36 sessions met the 24 after them
//             within 1 to 2 points in every cell
//   NIGHTLY   measured again on the server's own stored bars (server/bench.js), the newest 250 sessions
//
// What it says of a trade without an edge: before costs it earns nothing whatever its target and stop, so it loses its costs.
// Pure: no clock, no network, no record, no order.

const WALL = require("./wall");

const VERSION = "race-v2"; // v2, 29 Dec 2026: a stop or target nearer than the grid is worked out, not read at its edge
const GRID = [0.1, 0.2, 0.3, 0.45, 0.7, 1, 1.5];
const TIMES = [570, 600, 630, 675, 720, 765, 810, 840, 870];
const END = 925; // 3:25 PM, the square-off
const KEEP = 250;
const MIN_DAYS = 40;
const MIN_N = 20000;
const IST = 5.5 * 3600000;
const { num, round1: r1 } = require("../figures");
const minOf = (/** @type {number} */ t) => Math.floor(((t + IST) % 86400000) / 60000);

// [target first %, stop first %] by stop (row) and target (column), both on GRID
const TABLE = [
  [[49.1, 50.9], [33.8, 65.8], [25.1, 72.9], [16.2, 77.2], [7.1, 78.9], [2.6, 79.1], [0.6, 79.2]],
  [[65.3, 34.3], [48.4, 48.6], [36.3, 55.6], [23, 59.5], [9.8, 60.9], [3.5, 61.2], [0.8, 61.2]],
  [[72.8, 25.2], [55.5, 36.4], [41.7, 41.8], [26, 44.6], [11, 45.6], [3.9, 45.8], [0.9, 45.8]],
  [[77.2, 16.2], [59.4, 23], [44.5, 26.1], [27.7, 27.7], [11.7, 28.3], [4.2, 28.4], [1, 28.4]],
  [[78.9, 7.1], [60.9, 9.9], [45.6, 11.1], [28.3, 11.7], [12, 12], [4.3, 12], [1.1, 12]],
  [[79.1, 2.6], [61.2, 3.5], [45.8, 3.9], [28.4, 4.2], [12, 4.3], [4.3, 4.3], [1.1, 4.4]],
  [[79.2, 0.6], [61.2, 0.8], [45.8, 0.9], [28.4, 1], [12, 1.1], [4.4, 1.1], [1.1, 1.1]],
];

/** How wild the whole market was each day (its stocks' ranges against their usual): added up stock by stock. */
function addWild(/** @type {Map<string, number[]>} */ map, /** @type {Session[]} */ sessions) {
  for (let k = WALL.NEED; k < sessions.length; k += 1) {
    const b = WALL.baseOf(sessions, k);
    const r = Math.log(sessions[k].h / sessions[k].l);
    if (!b || !num(r)) continue;
    const c = /** @type {number[]} */ (map.get(sessions[k].date) || map.set(sessions[k].date, [0, 0]).get(sessions[k].date));
    c[0] += r / b.adr;
    c[1] += 1;
  }
  return map;
}
const wildOn = (/** @type {Map<string, number[]>} */ map, /** @type {string} */ date) => {
  const c = map && map.get(date);
  return c && c[1] >= 20 ? c[0] / c[1] : 1;
};

/** One stock's part: for each session a small table of counts. @param acc Map(date → { n, w: [], l: [] }) */
function tally(/** @type {Map<string, { n: number, w: number[], l: number[] }>} */ acc, /** @type {Session[]} */ sessions, /** @type {Map<string, number[]> | null} */ wild = null) {
  const g = GRID.length;
  for (let k = WALL.NEED; k < sessions.length; k += 1) {
    const d = sessions[k];
    if (!d.bars || d.bars.length < 60 || Math.abs(Math.log(d.o / sessions[k - 1].c)) > 0.2) continue;
    const bars = d.bars.filter((b) => minOf(b.t) < END);
    const day = /** @type {Day} */ (acc.get(d.date) || acc.set(d.date, { n: 0, w: new Array(g * g).fill(0), l: new Array(g * g).fill(0) }).get(d.date));
    for (const t of TIMES) {
      const j = bars.findIndex((b) => minOf(b.t) === t);
      if (j < 0) continue;
      let high = 0;
      let low = Infinity;
      for (let i = 0; i < j; i += 1) {
        high = Math.max(high, bars[i].h);
        low = Math.min(low, bars[i].l);
      }
      const reach = /** @type {number} */ (WALL.reachOf(sessions, k, d.o, t, { wild: wildOn(/** @type {Map<string, number[]>} */ (wild), sessions[k - 1].date), date: d.date, high, low }));
      if (!(reach > 0)) continue;
      const e = bars[j].o;
      const up = new Array(g).fill(Infinity); // the bar that first went that far up, and down
      const dn = new Array(g).fill(Infinity);
      let a = 0;
      let z = 0;
      for (let i = j; i < bars.length && (a < g || z < g); i += 1) {
        const u = Math.log(bars[i].h / e) / reach;
        const v = Math.log(e / bars[i].l) / reach;
        while (a < g && u >= GRID[a]) up[a++] = i;
        while (z < g && v >= GRID[z]) dn[z++] = i;
      }
      day.n += 2;
      for (const [win, lose] of [[up, dn], [dn, up]])
        for (let s = 0; s < g; s += 1)
          for (let q = 0; q < g; q += 1) {
            if (win[q] === Infinity && lose[s] === Infinity) continue;
            if (lose[s] <= win[q]) day.l[s * g + q] += 1;
            else day.w[s * g + q] += 1;
          }
    }
  }
  return acc;
}

const tableOf = (/** @type {Day[]} */ days) => {
  const g = GRID.length;
  const n = days.reduce((s, d) => s + d.n, 0);
  return GRID.map((_, s) => GRID.map((__, q) => ["w", "l"].map((k) => r1((days.reduce((x, d) => x + d[/** @type {"w" | "l"} */ (k)][s * g + q], 0) / n) * 100))));
};
/**
 * Tonight's table, and how the table in use met the newest 20 sessions. @param used the table in use until now
 * @returns {ScoreResult}
 */
function score(/** @type {Map<string, { n: number, w: number[], l: number[] }>} */ acc, /** @type {number[][][]} */ used = TABLE) {
  const dates = [...acc.keys()].filter((d) => /** @type {Day} */ (acc.get(d)).n > 0).sort().slice(-KEEP);
  const days = /** @type {Day[]} */ (dates.map((d) => acc.get(d)));
  const n = days.reduce((s, d) => s + d.n, 0);
  if (dates.length < MIN_DAYS || n < MIN_N) return { version: VERSION, available: false, days: dates.length, n, reason: `${dates.length} sessions are stored; ${MIN_DAYS} are needed.` };
  const late = tableOf(days.slice(-20));
  const gaps = late.flatMap((row, s) => row.map((c, q) => Math.abs(c[0] - used[s][q][0])));
  return { version: VERSION, available: true, from: dates[0], to: dates[dates.length - 1], days: dates.length, n, table: tableOf(days), offBy: r1(gaps.reduce((a, x) => a + x, 0) / gaps.length), offMost: r1(Math.max(...gaps)) };
}

/** Where a distance lies on the grid: [row, share of the next one]. */
const place = (/** @type {number} */ x) => {
  const v = Math.min(GRID[GRID.length - 1], Math.max(GRID[0], x));
  let i = 0;
  while (i < GRID.length - 2 && v > GRID[i + 1]) i += 1;
  return [i, Math.log(v / GRID[i]) / Math.log(GRID[i + 1] / GRID[i])];
};
/**
 * The odds of a plan with no edge. @param p - { entry, stop, target } prices @param reach wall.js reachOf at the entry's time
 * Returns { target, stop, neither } in %, or null. A target beyond the table is read at its edge: `edge` says so
 */
function odds(/** @type {{ entry: number, stop: number, target: number }} */ { entry, stop, target } = /** @type {{ entry: number, stop: number, target: number }} */ ({}), /** @type {number} */ reach, /** @type {number[][][]} */ table = TABLE) {
  if (![entry, stop, target].every((x) => num(x) && x > 0) || !(reach > 0) || !((target - entry) * (entry - stop) > 0)) return null;
  const S = Math.abs(Math.log(stop / entry)) / reach;
  const T = Math.abs(Math.log(target / entry)) / reach;
  const [a, x] = place(S);
  const [b, y] = place(T);
  const read = (/** @type {number} */ k) => (1 - x) * ((1 - y) * table[a][b][k] + y * table[a][b + 1][k]) + x * ((1 - y) * table[a + 1][b][k] + y * table[a + 1][b + 1][k]);
  let pw = read(0);
  let pl = read(1);
  // Nearer than the grid's first step, the share of either side goes by the two distances alone (a fair walk: stop / (stop + target)), and
  // what ends at neither shrinks with the nearer one. Read at the edge instead, 700 real trades with such stops were told 47 and were 37
  const g = GRID[0];
  if (S < g || T < g) {
    const s = Math.max(S, g);
    const t = Math.max(T, g);
    const none = Math.max(0, 100 - pw - pl) * Math.min(1, S / g) * Math.min(1, T / g);
    if (T < g && S >= g) {
      pl *= T / (S + T) / (t / (s + t));
      pw = 100 - none - pl;
    } else {
      pw *= S / (S + T) / (s / (s + t));
      pl = 100 - none - pw;
    }
  }
  const w = Math.round(pw);
  const l = Math.min(100 - w, Math.round(pl));
  return { target: w, stop: l, neither: 100 - w - l, exact: pw, edge: T > GRID[GRID.length - 1] };
}

module.exports = { VERSION, GRID, TIMES, TABLE, addWild, wildOn, tally, score, odds };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {{ date: string, wk: string, mo: string, bars: Bar[], o: number, h: number, l: number, c: number, v: number }} Session */
/** @typedef {NonNullable<ReturnType<typeof odds>>} OddsOut */
/** @typedef {{ version: string, available: boolean, days: number, n: number, reason?: string, from?: string, to?: string, table?: number[][][], offBy?: number | null, offMost?: number | null }} ScoreResult */
/** @typedef {{ n: number, w: number[], l: number[] }} Day */
