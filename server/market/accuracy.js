"use strict";
// Accuracy, session by session (2 January 2027): what the improvement runs are measured by, and what the "System health and accuracy" page draws.
//
//   FROM   the nightly bench's own replay (bench.js simulate: next bar's open, charges, slippage, out before the square-off) of every set-up
//          together and of Stocks of the Day, and the forecasts' kept calls (forecastbench.js). Nothing is scored twice in another way.
//   SPLITS by time of day, by what the market had done by the moment of the call (never later), by sector and by how much the stock trades.
//   EXCURSIONS the furthest a trade went for it (mfeR) and against it (maeR) before it ended, in units of its risk.
//   FLOOR  a drop is said only when the latest twenty sessions lie below what the sessions before them gave by more than chance (t ≤ −2
//          on whole days): `drift`.
//
// Pure: no clock, no network, no records, no order.

const { num, z2: r2, z3: r3, z1: r1 } = require("../figures");

const ENGINES = { setups: "Set-ups, all together", daypicks: "Stocks of the Day" };
const FORECASTS = ["best:5", "best:15", "horizon:5", "horizon:15", "open"]; // the ones that state a price (forecastbench.js ENGINES)
const RECENT = 20; // sessions in "lately"
const KEEP = 60; // sessions in the trend
const MIN_N = 30; // trades in a split before it is shown
const VERSION = 2; // 2 (2 Jan 2027, the second run): the result before charges, and the split by the stop against the charges
const SPLITS = { time: "Time of day", market: "The market at the call", liquidity: "How much it trades", sector: "Sector", room: "The stop against the charges" };

const TIMES = ["9:15 to 10:00", "10:00 to 12:00", "12:00 to 2:00", "After 2:00"];
const timeOf = (/** @type {number} */ min) => TIMES[min < 600 ? 0 : min < 720 ? 1 : min < 840 ? 2 : 3];
/** @param pct NIFTY 100's average move from the open at that bar, in % */
const marketOf = (/** @type {number | null} */ pct, /** @type {string} */ side) => (!num(pct) ? "Not known" : Math.abs(pct) < 0.25 ? "Flat" : pct > 0 === (side === "long") ? "With the trade" : "Against the trade");

const ROOMS = ["Under 5 times", "5 to 10 times", "10 to 20 times", "Over 20 times"];
/** How many times the round trip's charges fit between the entry and the stop: known at the entry. @param costR the charges, in R */
const roomOf = (/** @type {number | undefined} */ costR) => (!num(costR) || !(costR > 0) ? "Not known" : ROOMS[costR > 0.2 ? 0 : costR > 0.1 ? 1 : costR > 0.05 ? 2 : 3]);

const box = () => ({ n: 0, won: 0, target: 0, sum: 0, gross: 0, mfe: 0, mae: 0 });
/** @returns {Acc} */
const newAcc = () => ({ days: new Map(), by: new Map() });

/** Add one stock's trades. `of` says what is known of the stock and of the market at a minute. */
function add(/** @type {Acc} */ acc, /** @type {Trade[]} */ trades, /** @type {{ sector: string, liquidity: string, marketAt: (date: string, min: number) => number | null }} */ of) {
  const put = (/** @type {Map<string, Box>} */ days, /** @type {Trade} */ t) => {
    let d = days.get(t.date);
    if (!d) days.set(t.date, (d = box()));
    d.n += 1;
    d.sum += t.R;
    d.gross += t.R + (num(t.costR) ? t.costR : 0);
    d.won += t.R > 0 ? 1 : 0;
    d.target += t.how === "target" ? 1 : 0;
    d.mfe += t.mfeR;
    d.mae += t.maeR;
  };
  for (const t of trades) {
    put(acc.days, t);
    for (const k of [`time|${timeOf(t.min)}`, `market|${marketOf(of.marketAt(t.date, t.min), t.side)}`, `liquidity|${of.liquidity}`, `sector|${of.sector}`, `room|${roomOf(t.costR)}`]) {
      let days = acc.by.get(k);
      if (!days) acc.by.set(k, (days = new Map()));
      put(days, t);
    }
  }
  return acc;
}

/** The figures of some sessions; t counts a whole day as one observation. */
function sum(/** @type {Box[]} */ days) {
  const T = box();
  for (const d of days) for (const k of /** @type {(keyof Box)[]} */ (Object.keys(T))) T[k] += d[k];
  if (!T.n) return { n: 0, sessions: 0, hitPct: null, targetPct: null, avgR: null, grossR: null, mfeR: null, maeR: null, t: null };
  const mean = T.sum / days.length;
  const sd = days.length > 1 ? Math.sqrt(days.reduce((a, d) => a + (d.sum - mean) ** 2, 0) / (days.length - 1)) : 0;
  return { n: T.n, sessions: days.length, hitPct: r1((T.won / T.n) * 100), targetPct: r1((T.target / T.n) * 100), avgR: r3(T.sum / T.n), grossR: r3(T.gross / T.n), mfeR: r2(T.mfe / T.n), maeR: r2(T.mae / T.n), t: sd > 0 ? r2(mean / (sd / Math.sqrt(days.length))) : null };
}

/** Are the latest sessions below the ones before them by more than chance? Each day's average result is one observation (Welch). */
function drift(/** @type {number[]} */ before, /** @type {number[]} */ lately) {
  if (before.length < RECENT || lately.length < RECENT) return { known: false, t: null, down: false };
  const of = (/** @type {number[]} */ x) => {
    const m = x.reduce((a, v) => a + v, 0) / x.length;
    return { m, v: x.reduce((a, v) => a + (v - m) ** 2, 0) / (x.length - 1) / x.length };
  };
  const [a, b] = [of(before), of(lately)];
  const se = Math.sqrt(a.v + b.v);
  const t = se > 0 ? r2((b.m - a.m) / se) : null;
  return { known: true, t, down: num(t) && t <= -2 };
}

/** One engine's record: all of it, lately, each split, and a line for each of the last sessions. */
function engineOf(/** @type {string} */ id, /** @type {Acc} */ acc) {
  const dates = [...acc.days.keys()].sort();
  const at = (/** @type {string} */ d) => /** @type {Box} */ (acc.days.get(d));
  const per = (/** @type {string} */ d) => at(d).sum / at(d).n;
  /** @type {Record<string, (ReturnType<typeof sum> & { id: string })[]>} */ const splits = {};
  for (const [k, days] of acc.by) {
    const [kind, name] = k.split("|");
    const s = sum([...days.values()]);
    if (s.n >= MIN_N && name) (splits[kind] = splits[kind] || []).push({ id: name, ...s });
  }
  for (const [kind, list] of Object.entries(splits)) list.sort((a, b) => (kind === "time" || kind === "room" ? [...TIMES, ...ROOMS].indexOf(a.id) - [...TIMES, ...ROOMS].indexOf(b.id) : Number(b.avgR) - Number(a.avgR)));
  return {
    id,
    name: /** @type {Record<string, string>} */ (ENGINES)[id] || id,
    all: sum(dates.map(at)),
    lately: sum(dates.slice(-RECENT).map(at)),
    drift: drift(dates.slice(0, -RECENT).map(per), dates.slice(-RECENT).map(per)),
    splits,
    days: dates.slice(-KEEP).map((d) => ({ date: d, n: at(d).n, hitPct: r1((at(d).won / at(d).n) * 100), avgR: r3(per(d)) })),
  };
}

/** A forecast's kept calls, a line a session: its miss beside "no change", and how often the band held. @param usualPct the middle stock's usual day range, % of its price */
function forecastOf(/** @type {string} */ id, /** @type {string} */ name, /** @type {{ days: Map<string, FDay> } | undefined} */ acc, /** @type {number | null} */ usualPct) {
  const days = acc ? [...acc.days.entries()].filter(([, d]) => d.eN > 0).sort(([a], [b]) => (a < b ? -1 : 1)) : [];
  if (!days.length) return null;
  const figures = (/** @type {FDay[]} */ list) => {
    const T = { n: 0, e: 0, rw: 0, b: 0, bn: 0, h: 0, j: 0 };
    for (const d of list) {
      T.n += d.eN;
      T.e += d.eAbs;
      T.rw += d.rwAbs;
      T.b += d.bIn;
      T.bn += d.bN;
      T.h += d.hits;
      T.j += d.judged;
    }
    return { n: T.n, sessions: list.length, missPct: r3(T.e / T.n), stillPct: r3(T.rw / T.n), missOfRange: usualPct ? r1((T.e / T.n / usualPct) * 100) : null, bandPct: T.bn ? r1((T.b / T.bn) * 100) : null, rightPct: T.j ? r1((T.h / T.j) * 100) : null, judged: T.j };
  };
  const gain = (/** @type {[string, FDay]} */ [, d]) => (d.rwAbs - d.eAbs) / d.eN; // above nothing: nearer than "no change"
  return { id, name, all: figures(days.map(([, d]) => d)), lately: figures(days.slice(-RECENT).map(([, d]) => d)), drift: drift(days.slice(0, -RECENT).map(gain), days.slice(-RECENT).map(gain)), days: days.slice(-KEEP).map(([date, d]) => ({ date, ...figures([d]) })) };
}

/**
 * "No trade" for an engine whose latest sessions fell below its earlier ones by more than chance; null otherwise. Measured anew every evening,
 * so it ends by itself. @returns {{ text: string } | null}
 */
function holdOf(/** @type {{ engines?: ReturnType<typeof engineOf>[] } | null | undefined} */ rep, /** @type {string} */ id) {
  const e = ((rep && rep.engines) || []).find((x) => x.id === id);
  // one that still pays after charges has come down, it has not broken
  if (!e || !e.drift.down || !num(e.lately.avgR) || e.lately.avgR >= 0) return null;
  const R = (/** @type {number} */ x) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(2)}R`;
  return { text: `No trade: replayed after charges, such calls made ${R(e.lately.avgR)} each over the last ${e.lately.sessions} sessions (${R(Number(e.all.avgR))} over all ${e.all.sessions}), a fall larger than chance. Measured again every evening.` };
}

/** Everything for the record. */
function report(/** @type {Record<string, Acc>} */ accs, /** @type {(ReturnType<typeof forecastOf>)[]} */ forecasts, /** @type {number | null} */ usualPct) {
  const engines = Object.keys(ENGINES).filter((id) => accs[id] && accs[id].days.size).map((id) => engineOf(id, accs[id]));
  const list = forecasts.filter((f) => f !== null);
  return { version: VERSION, usualPct: r2(usualPct), names: SPLITS, engines, forecasts: list, falling: [...engines, ...list].filter((x) => x.drift.down).map((x) => x.name) };
}

module.exports = { VERSION, roomOf, ENGINES, FORECASTS, RECENT, newAcc, add, sum, drift, engineOf, forecastOf, holdOf, report, timeOf, marketOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ date: string, min: number, side: string, how: string, R: number, costR?: number, mfeR: number, maeR: number }} Trade */
/** @typedef {{ n: number, won: number, target: number, sum: number, gross: number, mfe: number, mae: number }} Box */
/** @typedef {{ days: Map<string, Box>, by: Map<string, Map<string, Box>> }} Acc */
/** @typedef {{ eN: number, eAbs: number, rwAbs: number, bIn: number, bN: number, hits: number, judged: number }} FDay */
