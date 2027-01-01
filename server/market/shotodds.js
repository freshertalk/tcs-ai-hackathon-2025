"use strict";
// The sniper's odds (28 December 2026) — docs/architecture/39-sniper-desk.md, section 4.
//
// "Of the last N shots like this one, how many reached the target before the stop, how sure is that, and what did they earn
// after costs?" Everything here is counted from replayed 5-minute bars under the bench's own rules (market/bench.js simulate:
// entry at the next bar's open plus slippage, the stop first when one bar holds both, Zerodha-style charges, out before the
// square-off). Nothing is a model's opinion.
//
//   A SHOT      one signal of one named set-up (market/setups.js), on one side, in one stock, on one day
//   LIKE IT     a bucket: set-up · side · backdrop (do the market and the sector agree?) · time of day · quality band
//               A small bucket is not trusted alone: it borrows up to BORROW shots' worth of evidence from its parent
//               (the same bucket without its last word), and so on up to every shot on that side.
//   SURE        stocks move together, so ten shots on one morning are not ten independent tries: each bucket's count is cut to
//               the number of independent shots its day-to-day scatter shows (n ÷ design effect) before the 95% range is taken
//   THE BAR     the LOW end of the range must beat the break-even hit rate of this plan's own reward, risk and costs; the
//               set-up on that side with an agreeing backdrop must have made money after costs with a t that survives
//               Holm's correction for how many such families were tried; and there must be enough shots over enough days
//   HONEST      walk(): every shot is predicted only from days BEFORE its own, then compared with what happened. That gives the
//               calibration table, and what the bar itself would have earned: the only fair test of the sniper
//
// Pure: no clock, no network, no record, no AI, no order.

const B = require("./bench");
const DP = require("./daypicks");
const { BUCKETS } = require("./tradecore");
const { sectorOf } = require("./sectors");

const VERSION = 1;
const DEAD = 0.1; // the market or a sector within ±0.1% of its open agrees with neither side
const STRONG = 0.7; // market/setups.js `quality` at or above this is the "strong" band
const BORROW = 25; // shots' worth of evidence a bucket may borrow from its parent
const BAR = { minShots: 60, minDays: 20, alpha: 0.05 };
const { num, z1: r1, z2: r2, z3: r3 } = require("../figures");

/* ------------------------------------------------------------------------------------------- what makes shots alike */

const bucketOf = (/** @type {number} */ min) => (BUCKETS.find((b) => min >= b.from && min < b.to) || BUCKETS[BUCKETS.length - 1]).id;
const bandOf = (/** @type {number | undefined} */ quality) => (num(quality) && quality >= STRONG ? "strong" : "usual");
/** +1 rising, −1 falling, 0 flat, null unknown: a group's mean move from today's open, in percent. */
const leanOf = (/** @type {number | null} */ pct, /** @type {number} */ dead = DEAD) => (!num(pct) ? null : pct >= dead ? 1 : pct <= -dead ? -1 : 0);

/**
 * The backdrop of a shot: "with" when the market moves its way (and the sector, when it is known, does not stand against it),
 * "against" when the market or the sector moves the other way, "flat" otherwise.
 */
function backdropOf(/** @type {string} */ side, /** @type {number | null} */ marketPct, /** @type {number | null} */ sectorPct = null, /** @type {number} */ dead = DEAD) {
  const s = side === "long" ? 1 : -1;
  const m = leanOf(marketPct, dead);
  const g = leanOf(sectorPct, dead);
  if (m === -s || g === -s) return "against";
  if (m === s) return "with";
  return "flat";
}

/** From every shot on this side down to the shots most like this one. */
function chainOf(/** @type {{ setup: string, side: string, backdrop: string, bucket: string, band: string }} */ { setup, side, backdrop, bucket, band }) {
  return [side, `${side}|${setup}`, `${side}|${setup}|${backdrop}`, `${side}|${setup}|${backdrop}|${bucket}`, `${side}|${setup}|${backdrop}|${bucket}|${band}`];
}
const familyOf = (/** @type {{ setup: string, side: string, backdrop: string }} */ { setup, side, backdrop }) => `${side}|${setup}|${backdrop}`;

/* ------------------------------------------------------------------------------------------- the shots in the history */

/** Add one stock to the market's and its sector's mean move from the open (one map each, "date|slot" → sums). */
function addGroups(/** @type {NewGroupsOut} */ groups, /** @type {string} */ symbol, /** @type {Bar[]} */ bars) {
  const A = DP.analyse(bars);
  DP.addToMarket(groups.market, A);
  const sector = sectorOf(symbol);
  if (sector !== "Other") {
    if (!groups.sectors.has(sector)) groups.sectors.set(sector, new Map());
    DP.addToMarket(groups.sectors.get(sector), A);
  }
  return groups;
}
const newGroups = () => ({ market: new Map(), sectors: new Map() });
const moveAt = (/** @type {Map<string, MapT> | null} */ map, /** @type {string} */ date, /** @type {number} */ slot) => {
  const x = map ? DP.marketAt(map, date, slot) : null;
  return x ? x.fromOpen : null;
};

/**
 * Every shot one stock offered in its stored bars, traded under the bench's rules.
 * @param prep   bench.prepare(bars) (its frame and set-up signals), or null to work it out here
 * @returns shots [{ date, min, symbol, setup, side, backdrop, bucket, band, rr, how, R, costR, i }] — i is the signal's bar
 */
function shotsOf(/** @type {string} */ symbol, /** @type {Bar[]} */ bars, /** @type {{ groups?: NewGroupsOut, prep?: PrepareOut | null, cost?: (entry: number, exit: number, qty: number, long: boolean) => number, slipPct?: number }} */ { groups, prep = null, cost = B.roughCost, slipPct = B.RULES.slipPct } = {}) {
  const F = prep ? prep.F : B.frame(bars);
  if (F.n < 200) return [];
  const list = prep && prep.su ? prep.su : B.setupSignals(F.b).signals;
  const sectorMap = groups ? groups.sectors.get(sectorOf(symbol)) || null : null;
  const signals = list.map((s) => {
    const slot = DP.slotOf(F.b[s.i].t);
    const date = F.day[s.i];
    const backdrop = backdropOf(s.side, groups ? moveAt(groups.market, date, slot) : null, moveAt(sectorMap, date, slot));
    return { ...s, tag: { setup: s.id, backdrop, bucket: bucketOf(F.min[s.i] + 5), band: bandOf(s.quality), rr: s.rr, i: s.i, stop: s.stop, hold: s.hold || null } };
  });
  return B.simulate(F, /** @type {Parameters<typeof B.simulate>[1]} */ (/** @type {unknown} */ (signals)), { symbol, engine: "shots", cost, slipPct }).trades.map((t) => ({ date: t.date, min: t.min, symbol, side: t.side, how: t.how, R: t.R, costR: t.costR, mfeR: t.mfeR, ... /** @type {import("./bench").Tag} */ (t.tag) }));
}

/* ------------------------------------------------------------------------------------------- counting */

/** Day by day sums of one bucket: enough for the hit rate, the average, and how much its days scatter. */
const newCell = () => ({ n: 0, k: 0, sum: 0, time: 0, timeSum: 0, cost: 0, days: 0, kk: 0, kn: 0, nn: 0, ss: 0, sn: 0 });
/** Add one DAY of a bucket: n shots, k at the target, sum of R, how many ran out of time and their R, costs in R. */
function addDay(/** @type {NewCellOut} */ c, /** @type {Shape} */ d) {
  c.n += d.n;
  c.k += d.k;
  c.sum += d.sum;
  c.time += d.time;
  c.timeSum += d.timeSum;
  c.cost += d.cost;
  c.days += 1;
  c.kk += d.k * d.k;
  c.kn += d.k * d.n;
  c.nn += d.n * d.n;
  c.ss += d.sum * d.sum;
  c.sn += d.sum * d.n;
  return c;
}
/** How many times the scatter of its days exceeds that of independent shots (1 = independent). */
function designOf(/** @type {NewCellOut} */ c) {
  if (c.n < 2 || c.days < 2) return 1;
  const p = c.k / c.n;
  const v = c.n * p * (1 - p);
  if (!(v > 0)) return Math.max(1, c.nn / c.n);
  return Math.max(1, (c.kk - 2 * p * c.kn + p * p * c.nn) / v);
}
/** The t of the average R with a DAY as one observation. */
function tOf(/** @type {NewCellOut} */ c) {
  if (c.n < 2 || c.days < 3) return null;
  const m = c.sum / c.n;
  const v = c.ss - 2 * m * c.sn + m * m * c.nn;
  return v > 0 ? (m * c.n) / Math.sqrt((v * c.days) / (c.days - 1)) : null;
}

/** A day of shots → { key: day sums } for every link of every shot's chain. */
function dayCells(/** @type {Shot[]} */ shots) {
  /** @type {Map<string, Shape>} */ const out = new Map();
  for (const s of shots) {
    for (const key of chainOf(s)) {
      let d = out.get(key);
      if (!d) out.set(key, (d = { n: 0, k: 0, sum: 0, time: 0, timeSum: 0, cost: 0 }));
      d.n += 1;
      if (s.how === "target") d.k += 1;
      if (s.how === "time") {
        d.time += 1;
        d.timeSum += s.R;
      }
      d.sum += s.R;
      d.cost += num(s.costR) ? s.costR : 0;
    }
  }
  return out;
}
function byDate(/** @type {Shot[]} */ shots) {
  /** @type {Map<string, Shot[]>} */ const m = new Map();
  for (const s of shots) {
    if (!m.has(s.date)) m.set(s.date, []);
    /** @type {Shot[]} */ (m.get(s.date)).push(s);
  }
  return [...m.entries()].sort((a, z) => (a[0] < z[0] ? -1 : 1));
}
function addShots(/** @type {Map<string, NewCellOut>} */ cells, /** @type {Shot[]} */ shots) {
  for (const [key, d] of dayCells(shots)) {
    if (!cells.has(key)) cells.set(key, newCell());
    addDay(/** @type {NewCellOut} */ (cells.get(key)), d);
  }
  return cells;
}
/** The table of every bucket from all the shots given. */
function build(/** @type {Shot[]} */ shots) {
  /** @type {Map<string, NewCellOut>} */ const cells = new Map();
  for (const [, list] of byDate(shots)) addShots(cells, list);
  return cells;
}

/* ------------------------------------------------------------------------------------------- reading the table */

/**
 * The hit rate a plan needs to come out even: `rr` the reward for each rupee risked, `costR` the round trip's charges and
 * slippage in R, `timeShare` how often such a shot reaches neither price in time and `timeR` what it then earns (after costs).
 */
function breakEven(/** @type {{ rr: number, costR?: number, timeShare?: number, timeR?: number }} */ { rr, costR = 0, timeShare = 0, timeR = 0 }) {
  if (!(rr > 0)) return null;
  const x = Math.max(0, Math.min(0.95, timeShare));
  return Math.max(0, Math.min(1, ((1 - x) * (1 + costR) - x * timeR) / (rr + 1)));
}

/**
 * The families that made money after costs once the number of families tried is counted (Holm, one-sided).
 * A family is a set-up on one side with one kind of backdrop. @returns Map family → { t, p, pass }
 */
function families(/** @type {Map<string, NewCellOut>} */ cells, /** @type {{ bar?: { minShots: number, minDays: number, alpha: number } }} */ { bar = BAR } = {}) {
  /** @type {Row[]} */ const rows = [];
  for (const [key, c] of cells) {
    if (key.split("|").length !== 3) continue;
    if (c.n < bar.minShots || c.days < bar.minDays) continue;
    const t = tOf(c);
    if (num(t)) rows.push({ key, t, p: /** @type {number} */ (B.pOfT(t, c.days - 1)), avg: c.sum / c.n });
  }
  rows.sort((a, z) => a.p - z.p);
  /** @type {Map<string, Familie>} */ const out = new Map();
  let open = true;
  rows.forEach((r, k) => {
    if (open && !(r.p <= bar.alpha / (rows.length - k))) open = false;
    out.set(r.key, { t: r2(r.t), p: Math.round(r.p * 10000) / 10000, tried: rows.length, pass: open && r.avg > 0 });
  });
  return out;
}

/** The raw reading of a chain: shrunk hit rate, its independent shots, shrunk average R, and what ran out of time. */
function readChain(/** @type {Map<string, NewCellOut>} */ cells, /** @type {Shot} */ shot) {
  let p = 0.35; // before anything is known: about what a 1.5-to-1 trade needs, held with little weight
  let avg = 0;
  let eff = 0;
  let deep = null;
  let time = 0;
  let timeR = 0;
  let cost = null;
  for (const key of chainOf(shot)) {
    const c = cells.get(key);
    if (!c || !c.n) break;
    const ind = c.n / designOf(c); // independent shots in this bucket
    const m = Math.min(BORROW, eff > 0 ? eff : BORROW / 5);
    p = ((c.k / c.n) * ind + p * m) / (ind + m);
    avg = ((c.sum / c.n) * ind + avg * m) / (ind + m);
    const w = ind / (ind + m);
    time = w * (c.time / c.n) + (1 - w) * time;
    timeR = c.time ? w * (c.timeSum / c.time) + (1 - w) * timeR : timeR;
    cost = c.cost / c.n;
    eff = ind + (key === shot.side ? 0 : m);
    deep = { key, c };
  }
  return deep ? { p, avg, eff, time, timeR, cost, key: deep.key, cell: deep.c } : null;
}

/**
 * The odds of one shot, in figures and in words.
 * @param table - { cells: Map, families: Map, ... } (load())
 * @param shot - { setup, side, backdrop, bucket, band, rr, costR? }
 * Returns { known, enough, clears, p, lo, hi, n, days, avgR, breakEven, family, words, why }
 * @returns {OddsResult}
 */
function odds(/** @type {Table | null} */ table, /** @type {Shot} */ shot, /** @type {{ bar?: { minShots: number, minDays: number, alpha: number } }} */ { bar = BAR } = {}) {
  const none = (/** @type {string} */ why) => ({ known: false, enough: false, clears: false, p: null, lo: null, hi: null, n: 0, days: 0, avgR: null, breakEven: null, words: "Not enough history", why });
  if (!table || !table.cells || !table.cells.size) return none("The odds have not been measured on this server yet.");
  const fam = familyOf(shot);
  const f = table.cells.get(fam);
  const x = readChain(table.cells, shot);
  if (!x || !f || !f.n) return none("No shot like this one is in the measured history.");
  const [lo, hi] = B.wilson(x.p * x.eff, x.eff);
  const costR = num(shot.costR) ? shot.costR : x.cost || 0;
  const need = breakEven({ rr: shot.rr, costR, timeShare: x.time, timeR: x.timeR });
  const enough = f.n >= bar.minShots && f.days >= bar.minDays;
  const seen = (table.families && table.families.get(fam)) || null;
  const demoted = (table.demoted && table.demoted[fam]) || null;
  const leaf = table.cells.get(chainOf(shot)[4]);
  const like = leaf && leaf.n >= 20 ? leaf : f;
  const out = {
    known: true,
    enough,
    clears: false,
    p: r1(x.p * 100),
    lo,
    hi,
    n: like.n,
    hits: like.k,
    days: like.days,
    independent: Math.round(x.eff),
    avgR: r2(x.avg),
    breakEven: num(need) ? r1(need * 100) : null,
    family: { key: fam, n: f.n, days: f.days, avgR: r2(f.sum / f.n), t: seen ? seen.t : r2(tOf(f)), tried: seen ? seen.tried : null, pass: Boolean(seen && seen.pass) },
    words: `Of the last ${like.n.toLocaleString("en-IN")} shots like this one, ${like.k.toLocaleString("en-IN")} reached the target before the stop (${Math.round((like.k / like.n) * 100)}%).`,
    range: `Allowing for the sample, ${Math.round(/** @type {number} */ (lo))} to ${Math.round(/** @type {number} */ (hi))} in 100; average ${x.avg >= 0 ? "+" : "−"}${Math.abs(r2(x.avg))}R after costs.`,
    why: "",
  };
  if (!enough) return { ...out, words: "Not enough history", why: `Only ${f.n} shots of this kind over ${f.days} days; the bar needs ${bar.minShots} over ${bar.minDays}.` };
  if (demoted) return { ...out, why: demoted.why || "Its live record fell below its measured range." };
  if (!(seen && seen.pass)) return { ...out, why: f.sum <= 0 ? `Shots of this kind lost ${Math.abs(r2(f.sum / f.n))}R each after costs.` : `Its profit is within what luck explains, with ${seen ? seen.tried : "many"} kinds of shot tried.` };
  if (!(num(need) && Number(lo) / 100 > need)) return { ...out, why: `The low end, ${Math.round(/** @type {number} */ (lo))} in 100, does not beat the ${num(need) ? r1(need * 100) : "—"} in 100 this plan needs to come out even.` };
  if (!(x.avg > 0)) return { ...out, why: "Shots most like this one have not made money after costs." };
  return { ...out, clears: true, why: `The low end, ${Math.round(/** @type {number} */ (lo))} in 100, beats the ${r1(need * 100)} in 100 this plan needs to come out even.` };
}

/* ------------------------------------------------------------------------------------------- walk forward */

const CAL = [0, 20, 30, 35, 40, 45, 50, 60, 70, 100];

/**
 * Every shot predicted from the days before its own only; then the calibration table and what the bar would have picked.
 * @param warm    days counted before the first prediction
 * @param pause   async () => void, awaited now and then so a server stays responsive
 */
async function walk(/** @type {Shot[]} */ shots, /** @type {{ warm?: number, bar?: { minShots: number, minDays: number, alpha: number }, pause?: (() => Promise<unknown>) | null }} */ { warm = 40, bar = BAR, pause = null } = {}) {
  /** @type {Map<string, NewCellOut>} */ const cells = new Map();
  const bins = CAL.slice(0, -1).map((from, i) => ({ from, to: CAL[i + 1], n: 0, sumP: 0, k: 0, days: new Set() }));
  /** @type {Shot[]} */ const picked = [];
  let rest = { n: 0, sum: 0, k: 0 };
  const days = byDate(shots);
  /** @type {Map<string, Familie>} */ let fam = new Map();
  for (let d = 0; d < days.length; d += 1) {
    const [date, list] = days[d];
    if (d >= warm) {
      if ((d - warm) % 5 === 0) fam = families(cells, { bar }); // the families are judged again once a week
      const table = { cells, families: fam };
      for (const s of list) {
        const o = odds(table, s, { bar });
        if (!o.known) continue;
        const b = bins.find((x) => Number(o.p) >= x.from && Number(o.p) < x.to) || bins[bins.length - 1];
        b.n += 1;
        b.sumP += /** @type {number} */ (o.p);
        b.days.add(date);
        if (s.how === "target") b.k += 1;
        if (o.clears && s.backdrop === "with") picked.push({ ...s, p: /** @type {number} */ (o.p) });
        else {
          rest.n += 1;
          rest.sum += s.R;
          if (s.how === "target") rest.k += 1;
        }
      }
    }
    addShots(cells, list);
    if (pause && d % 10 === 9) await pause();
  }
  const calibration = bins
    .filter((b) => b.n)
    .map((b) => {
      const eff = Math.max(1, Math.min(b.n, b.days.size * 3)); // three independent shots a day at most: stocks move together
      const [lo, hi] = B.wilson((b.k / b.n) * eff, eff);
      const said = r1(b.sumP / b.n);
      return { from: b.from, to: b.to, n: b.n, days: b.days.size, said, happened: r1((b.k / b.n) * 100), lo, hi, ok: said >= Number(lo) && said <= Number(hi) };
    });
  const acc = B.accOf(/** @type {Parameters<typeof B.accOf>[0]} */ (/** @type {unknown} */ (picked.map((s) => ({ symbol: s.symbol, date: s.date, R: s.R, how: s.how, mfeR: s.mfeR })))));
  const c = picked.length ? B.core(acc) : null;
  return {
    warm,
    days: Math.max(0, days.length - warm),
    calibration,
    picked: c ? { n: c.n, days: c.sessions, hitPct: r1((picked.filter((s) => s.how === "target").length / picked.length) * 100), avgR: c.avgR, t: c.t, totalR: r1(picked.reduce((a, s) => a + s.R, 0)), perWeek: r1((picked.length / Math.max(1, days.length - warm)) * 5) } : { n: 0 },
    rest: rest.n ? { n: rest.n, hitPct: r1((rest.k / rest.n) * 100), avgR: r3(rest.sum / rest.n) } : { n: 0 },
  };
}

/* ------------------------------------------------------------------------------------------- the live record against it */

/**
 * Families whose LIVE shots fall outside the range they were measured at are demoted (not shown as ready) until they are
 * measured again. Judged once a family has `min` settled live shots: its live hit rate's own 95% range must lie wholly below
 * the measured hit rate, or its live average must be under −0.1R.
 */
function demote(/** @type {{ cells: Map<string, NewCellOut> }} */ table, /** @type {LiveRow[]} */ live, /** @type {{ min?: number }} */ { min = 15 } = {}) {
  /** @type {Record<string, Out>} */ const out = {};
  /** @type {Map<string, LiveRow[]>} */ const by = new Map();
  for (const s of live || []) {
    if (!s || !num(s.R) || !s.setup) continue;
    const key = familyOf(s);
    if (!by.has(key)) by.set(key, []);
    /** @type {LiveRow[]} */ (by.get(key)).push(s);
  }
  for (const [key, list] of by) {
    const c = table && table.cells ? table.cells.get(key) : null;
    if (list.length < min || !c || !c.n) continue;
    const k = list.filter((s) => s.how === "target").length;
    const avg = list.reduce((a, s) => a + s.R, 0) / list.length;
    const [, hi] = B.wilson(k, list.length);
    const said = (c.k / c.n) * 100;
    if (Number(hi) < said) out[key] = { n: list.length, hitPct: r1((k / list.length) * 100), measuredPct: r1(said), avgR: r2(avg), why: `Live it hit its target ${k} times in ${list.length}, below the ${r1(said)} in 100 it was measured at: not called ready until it is measured again.` };
    else if (avg < -0.1) out[key] = { n: list.length, hitPct: r1((k / list.length) * 100), measuredPct: r1(said), avgR: r2(avg), why: `Its last ${list.length} live shots lost ${Math.abs(r2(avg))}R each after costs: not called ready until it is measured again.` };
  }
  return out;
}

/* ------------------------------------------------------------------------------------------- keeping it */

const FIELDS = Object.keys(newCell());
/** The table as plain JSON (each bucket a short row of numbers). */
function pack(/** @type {Map<string, NewCellOut>} */ cells) {
  /** @type {Record<string, number[]>} */ const rows = {};
  for (const [key, c] of cells) rows[key] = FIELDS.map((f) => (Number.isInteger(/** @type {Record<string, number>} */ (c)[f]) ? /** @type {Record<string, number>} */ (c)[f] : Math.round(/** @type {Record<string, number>} */ (c)[f] * 1000) / 1000));
  return { fields: FIELDS, rows };
}
/** …and back, ready for odds(). @param rec - { table, demoted? } */
function load(/** @type {Rec} */ rec) {
  const t = rec && rec.table;
  if (!t || !t.rows || !Array.isArray(t.fields)) return null;
  /** @type {Map<string, NewCellOut>} */ const cells = new Map();
  for (const [key, row] of Object.entries(t.rows)) {
    const c = newCell();
    t.fields.forEach((/** @type {string} */ f, /** @type {number} */ i) => {
      if (f in c && num(row[i])) /** @type {Record<string, number>} */ (c)[f] = row[i];
    });
    cells.set(key, c);
  }
  return { cells, families: families(cells), demoted: rec.demoted || {}, at: rec.at || null, where: rec.where || "" };
}

module.exports = { VERSION, DEAD, STRONG, BAR, bucketOf, bandOf, leanOf, backdropOf, chainOf, newGroups, addGroups, shotsOf, build, breakEven, families, odds, walk, demote, pack, load, tOf, designOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/records").Stored} ReadTable */
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {import("./bench").PrepareOut} PrepareOut */
/** @typedef {NonNullable<ReturnType<typeof newGroups>>} NewGroupsOut */
/** @typedef {{ r15: number, n15: number, fromOpen: number, n: number }} MapT */
/** @typedef {NonNullable<ReturnType<typeof newCell>>} NewCellOut */
/** @typedef {{ n: number, k: number, sum: number, time: number, timeSum: number, cost: number }} Shape */
/** @typedef {{ date: string, symbol?: string, setup: string, side: string, backdrop: string, bucket: string, band: string, rr: number, how?: string, R: number, costR?: number, mfeR?: number, min?: number, p?: number }} Shot */
/** @typedef {{ cells: Map<string, NewCellOut>, families: Map<string, Familie>, demoted?: LoadDemoted, at?: string, where?: string }} Table */
/** @typedef {{ t: number, p: number, tried: number, pass: boolean }} Familie */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof load>>["demoted"]>} LoadDemoted */
/** @typedef {{ setup: string, side: string, backdrop: string, R: number, how: string }} LiveRow */
/** @typedef {{ at: string, where: string, sessions: number, shots: number, table: ReadTable, demoted: Record<string, Out> }} Rec */
/** @typedef {NonNullable<ReturnType<typeof odds>>} OddsOut */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof odds>>["family"]>} OddsFamily */
/** @typedef {{ key: string, t: number, p: number, avg: number }} Row */
/** @typedef {{ n: number, hitPct: number, measuredPct: number, avgR: number, why: string }} Out */
/** @typedef {{ known: boolean, enough: boolean, clears: boolean, p: number | null, lo: number | null, hi: number | null, n: number, hits?: number, days: number, independent?: number, avgR: number | null, breakEven: number | null, family?: Family, words: string, range?: string, why: string }} OddsResult */
/** @typedef {{ key: string, n: number, days: number, avgR: number, t: number | null, tried: number | null, pass: boolean }} Family */
/** @typedef {NonNullable<Awaited<ReturnType<typeof walk>>>} WalkOut */
/** @typedef {NonNullable<ReturnType<typeof pack>>} PackOut */
