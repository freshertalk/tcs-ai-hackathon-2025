"use strict";
// The search over every combination (28 December 2026) — docs/architecture/39-sniper-desk.md, section 4b.
//
// The first measurement (shotodds.js) found that the desk's set-ups lose: their stops sit about 0.2% from the price, so charges
// take 0.4R of every trade. This one asks whether ANY combination of a simple idea, a time of day, a filter, a wider stop and a
// way out has paid.
//
//   THE TRAP      among thousands of combinations some look brilliant by luck alone, and those are the ones that lose real money
//   THE LUCK TEST every day's results get their sign flipped at random, all combinations together, a thousand times. The best
//                 combination of each such made-up history shows what pure luck reaches. A real one must beat 95% of them
//   TWO QUESTIONS the fourteen ideas in their plain form (fixed here, before any result was seen) are judged among themselves, the full
//                 grid among itself; each has half of the 5% allowed for a false alarm
//   ONE LAST LOOK the newest 30% of the sessions have no result worked out unless something passed on the older 70%; then the best
//                 few (one an idea) are judged there once
//   NO FORESIGHT  an idea decides at one fixed time for all stocks, from bars already closed; the entry is the next bar's open
//
// Pure: no clock, no network, no record, no AI, no order.

const { sessions } = require("../robot/history");
const { levelled } = require("../robot/rescale");
const { exitMinFor } = require("./session");
const { pOfT, cutOf, rng } = require("./bench");

const VERSION = 4; // 4: without sessions whose stored bars are broken (robot/rescale.js); 3: each day on the stocks that counted that day (market/asof.js); 2: four level ideas joined the ten, before any result had been seen
const IST = 5.5 * 3600 * 1000;
const OPEN = 555; // 9:15 AM
const LOOK = 14; // sessions behind a "usual"
const TIMES = [570, 585, 615, 675, 780]; // 9:30, 9:45, 10:15, 11:15 AM, 1:00 PM
const STOPS = [
  { id: "near", atr: 0.35, min: 0.75, max: 2, name: "stop a third of a usual day's range away" },
  { id: "wide", atr: 0.5, min: 1, max: 2.5, name: "stop half a usual day's range away" },
  { id: "widest", atr: 1, min: 1.5, max: 4, name: "stop a whole usual day's range away" },
];
const EXITS = [
  { id: "hold", name: "held to the square-off" },
  { id: "target", name: "target at twice the risk" },
  { id: "trail", name: "stop follows one risk behind the best close" },
];
const MARKETS = [
  { id: "any", name: "" },
  { id: "with", name: "the market going the same way" },
  { id: "against", name: "the market going the other way" },
];
const SIDES = [
  { id: "both", name: "" },
  { id: "long", name: "longs only" },
  { id: "short", name: "shorts only" },
];
const PER_DAY = [3, 1];
/** @type {Record<string, string | number>} */ const PLAIN = { market: "any", side: "both", top: 3, stop: "wide", exit: "hold", level: 0 };
const RULE = { version: VERSION, notional: 100000, slipPct: 0.02, stressPct: 0.05, split: 0.7, alpha: 0.05, flips: 1000, finalists: 3, minTrades: 60, minDays: 40, lateTrades: 15, lateDays: 12, gapMax: 12, marketMove: 0.1 };

const { num, z2: r2, z3: r3, z4: r4 } = require("../figures");
const sign = (/** @type {number} */ x) => (x > 0 ? 1 : x < 0 ? -1 : 0);
const mean = (/** @type {number[]} */ a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const minOf = (/** @type {number} */ t) => {
  const d = new Date(t + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const go = (/** @type {number} */ s, /** @type {number} */ score) => (s ? { s, score } : null);

/**
 * The ideas. `levels` = how unusual it must be (the first is the plain form); `plain` = the plain form's time.
 * x (featuresAt) holds only what was known at that minute; sizes are in units of the stock's usual day's range.
 */
const IDEAS = [
  { id: "gap-go", plain: 570, levels: [0.5, 1], name: "The gap carries on", text: "opened well away from yesterday's close and has gone further the same way since",
    side: (/** @type {Reading} */ x, /** @type {number} */ z) => (Math.abs(x.gap) >= z && x.move * sign(x.gap) > 0 ? go(sign(x.gap), Math.abs(x.gap)) : null) },
  { id: "gap-fade", plain: 570, levels: [0.5, 1], name: "The gap closes", text: "opened well away from yesterday's close and has come back towards it since",
    side: (/** @type {Reading} */ x, /** @type {number} */ z) => (Math.abs(x.gap) >= z && x.move * sign(x.gap) < 0 ? go(-sign(x.gap), Math.abs(x.gap)) : null) },
  { id: "in-play", plain: 570, levels: [2, 3], name: "Unusually busy, with the move", text: "has traded a multiple of its usual volume by this time; the way it has moved",
    side: (/** @type {Reading} */ x, /** @type {number} */ z) => (num(x.rv) && x.rv >= z && Math.abs(x.move) >= 0.1 ? go(sign(x.move), x.rv) : null) },
  { id: "in-play-fade", plain: 570, levels: [2, 3], name: "Unusually busy, against the move", text: "the same stocks, the other way",
    side: (/** @type {Reading} */ x, /** @type {number} */ z) => (num(x.rv) && x.rv >= z && Math.abs(x.move) >= 0.1 ? go(-sign(x.move), x.rv) : null) },
  { id: "strong-close", plain: 570, levels: [1.2, 1.8], name: "Yesterday's strong close carries on", text: "closed yesterday at the end of its range on heavy volume and stands beyond yesterday's high (or low) now",
    side: (/** @type {Reading} */ x, /** @type {number} */ z) => (num(x.yVol) && x.yVol >= z ? (x.yPos >= 0.9 && x.c > x.yHigh ? go(1, x.yVol) : x.yPos <= 0.1 && x.c < x.yLow ? go(-1, x.yVol) : null) : null) },
  { id: "leader", plain: 615, levels: [0.4, 0.8], name: "The leader carries on", text: "well ahead of (or behind) the average stock since the open; the same way",
    side: (/** @type {Reading} */ x, /** @type {number} */ z) => (num(x.rel) && Math.abs(x.rel) >= z ? go(sign(x.rel), Math.abs(x.rel)) : null) },
  { id: "leader-fade", plain: 615, levels: [0.4, 0.8], name: "The leader comes back", text: "the same stocks, the other way",
    side: (/** @type {Reading} */ x, /** @type {number} */ z) => (num(x.rel) && Math.abs(x.rel) >= z ? go(-sign(x.rel), Math.abs(x.rel)) : null) },
  { id: "unusual", plain: 780, levels: [1.5, 2.5], name: "An unusual move keeps going", text: "further from its open than usual at this time, and on the same side of VWAP",
    side: (/** @type {Reading} */ x, /** @type {number} */ z) => (num(x.odd) && x.odd >= z && x.move * x.vw > 0 ? go(sign(x.move), x.odd) : null) },
  { id: "unusual-fade", plain: 780, levels: [1.5, 2.5], name: "An unusual move comes back", text: "the same stocks, the other way",
    side: (/** @type {Reading} */ x, /** @type {number} */ z) => (num(x.odd) && x.odd >= z && x.move * x.vw > 0 ? go(-sign(x.move), x.odd) : null) },
  { id: "week-trend", plain: 585, levels: [1.5, 3], name: "The week's trend carries on", text: "has moved a long way over five sessions and is moving the same way today, on VWAP's side",
    side: (/** @type {Reading} */ x, /** @type {number} */ z) => (num(x.week) && Math.abs(x.week) >= z && x.move * x.week > 0 && x.vw * x.week > 0 ? go(sign(x.week), Math.abs(x.week)) : null) },
  // the levels (28 Dec 2026, the owner: "best stocks levels"): a level is believed only if trading it has paid
  { id: "day-level", plain: 585, levels: [1, 2], name: "Yesterday's high or low breaks and holds", text: "opened inside yesterday's range and stands beyond its high (or low) now, on at least its usual volume",
    side: (/** @type {Reading} */ x, /** @type {number} */ z) => (num(x.rv) && x.rv >= z && x.o <= x.yHigh && x.o >= x.yLow ? (x.c > x.yHigh ? go(1, x.rv) : x.c < x.yLow ? go(-1, x.rv) : null) : null) },
  { id: "level-fail", plain: 615, levels: [0.1, 0.3], name: "A break of yesterday's high or low fails", text: "went beyond yesterday's high (or low) today and has come back inside; the way back",
    side: (/** @type {Reading} */ x, /** @type {number} */ z) => { const up = x.hi > x.yHigh ? (x.yHigh - x.c) / x.unit : -1; const dn = x.lo < x.yLow ? (x.c - x.yLow) / x.unit : -1; return up >= z && up > dn ? go(-1, up) : dn >= z && dn > up ? go(1, dn) : null; } },
  { id: "open-range", plain: 585, levels: [1, 2], name: "The opening range breaks", text: "stands beyond the high (or low) of its first 15 minutes, on at least its usual volume",
    side: (/** @type {Reading} */ x, /** @type {number} */ z) => (x.ti > 0 && num(x.rv) && x.rv >= z && num(x.orHigh) ? (x.c > x.orHigh ? go(1, x.rv) : x.c < Number(x.orLow) ? go(-1, x.rv) : null) : null) },
  { id: "two-weeks", plain: 615, levels: [1, 2], name: "A two-week high or low breaks", text: "stands beyond the highest (or lowest) price of the last 14 sessions, on at least its usual volume",
    side: (/** @type {Reading} */ x, /** @type {number} */ z) => (num(x.rv) && x.rv >= z ? (x.c > x.top ? go(1, x.rv) : x.c < x.floor ? go(-1, x.rv) : null) : null) },
];
/** @type {{ stop: string, exit: string }[]} */ const VARIANTS = [];
for (const s of STOPS) for (const e of EXITS) VARIANTS.push({ stop: s.id, exit: e.id });
const NV = VARIANTS.length;

/* ------------------------------------------------------------------------------------------- what is known when */

/** The stock's whole sessions, oldest first: the bars by minute, the day's figures, and the day so far at each deciding time. */
function daysOf(/** @type {Bar[]} */ bars) {
  const m = sessions(bars || []);
  return [...m.keys()].sort().map((date) => dayOf(date, /** @type {Bar[]} */ (m.get(date))));
}

/** One session, whole or so far (the live desk): the same figures from the same arithmetic.
 * @returns {Day} */
function dayOf(/** @type {string} */ date, /** @type {Bar[]} */ bars) {
  const b = [...bars].sort((x, z) => x.t - z.t);
  const at = new Map(b.map((x, i) => [minOf(x.t), i]));
  const o = at.has(OPEN) ? b[0].o : null;
  const so = TIMES.map((T) => {
    const end = at.get(T - 5); // the bar that ENDS at T must be there
    if (end === undefined) return null;
    let v = 0;
    let pv = 0;
    let hi = -Infinity;
    let lo = Infinity;
    for (let i = 0; i <= end; i += 1) {
      v += b[i].v || 0;
      hi = Math.max(hi, b[i].h);
      lo = Math.min(lo, b[i].l);
      pv += ((b[i].h + b[i].l + b[i].c) / 3) * (b[i].v || 0);
    }
    return { c: b[end].c, v, vwap: v > 0 ? pv / v : null, hi, lo, far: Number(o) > 0 ? Math.abs(b[end].c / Number(o) - 1) : null };
  });
  let h = -Infinity;
  let l = Infinity;
  let v = 0;
  for (const x of b) {
    h = Math.max(h, x.h);
    l = Math.min(l, x.l);
    v += x.v || 0;
  }
  return { date, b, at, so, o, h, l, c: b[b.length - 1].c, v };
}

/** What was known about day k at TIMES[ti]. Null when the past is too short, a price is missing or the jump is not a gap. */
function featuresAt(/** @type {Day[]} */ days, /** @type {number} */ k, /** @type {number} */ ti) {
  const d = days[k];
  const now = d.so[ti];
  if (k < LOOK || !now || !(Number(d.o) > 0) || !(now.c > 0)) return null;
  const past = days.slice(k - LOOK, k);
  const y = past[LOOK - 1];
  /** @type {number[]} */ const tr = [];
  for (let i = 1; i < LOOK; i += 1) tr.push((Math.max(past[i].h, past[i - 1].c) - Math.min(past[i].l, past[i - 1].c)) / past[i - 1].c);
  const atr = mean(tr);
  if (!(Number(atr) > 0) || !(y.c > 0)) return null;
  const jump = Number(d.o) / y.c - 1;
  if (Math.abs(jump) * 100 > RULE.gapMax) return null; // a split, a bonus or bad data
  const usualV = mean(past.map((p) => p.so[ti] && p.so[ti].v).filter(num));
  const usualFar = mean(past.map((p) => p.so[ti] && p.so[ti].far).filter(num));
  const usualDay = mean(past.slice(0, -1).map((p) => p.v));
  const back = past[LOOK - 6];
  const wk = y.c / back.c - 1;
  const raw = now.c / Number(d.o) - 1;
  return {
    date: d.date, ti, atr: Number(atr) * 100, raw, c: now.c, o: /** @type {number} */ (d.o), hi: now.hi, lo: now.lo, unit: Number(atr) * y.c, top: Math.max(...past.map((p) => p.h)), floor: Math.min(...past.map((p) => p.l)),
    orHigh: d.so[0] ? d.so[0].hi : null, orLow: d.so[0] ? d.so[0].lo : null, gap: jump / Number(atr), move: raw / Number(atr), rel: /** @type {number | null} */ (null), mkt: /** @type {number | null} */ (null),
    rv: Number(usualV) > 0 ? now.v / Number(usualV) : null, odd: Number(usualFar) > 0 ? Math.abs(raw) / Number(usualFar) : null, vw: now.vwap ? now.c - now.vwap : 0,
    yVol: Number(usualDay) > 0 ? y.v / Number(usualDay) : null, yPos: y.h > y.l ? (y.c - y.l) / (y.h - y.l) : 0.5, yHigh: y.h, yLow: y.l,
    week: Math.abs(wk) < 0.35 ? wk / Number(atr) : null,
  };
}

/* ------------------------------------------------------------------------------------------- one trade */

/**
 * One trade: in at the open of the bar that starts at minute `at`, the stop first when a bar holds both, out at the square-off.
 * A trailing stop moves only on closed bars. Returns { R, costR, how } after charges and slippage, or null: no such bar
 */
function trade(/** @type {Day} */ day, /** @type {{ at: number, s: number, atr: number, stop: string, exit: string, cost: (entry: number, exit: number, qty: number, long: boolean) => number, slipPct?: number }} */ { at, s, atr, stop, exit, cost, slipPct = RULE.slipPct }) {
  const j0 = day.at.get(at);
  const out = exitMinFor(day.date);
  if (j0 === undefined || at >= out) return null;
  const z0 = /** @type {(typeof STOPS)[number]} */ (typeof stop === "string" ? STOPS.find((x) => x.id === stop) : stop);
  const slip = slipPct / 100;
  const entry = day.b[j0].o * (1 + s * slip);
  const risk = (entry * Math.min(z0.max, Math.max(z0.min, Number(z0.atr) * atr))) / 100;
  let guard = entry - s * risk;
  const target = exit === "target" ? entry + s * 2 * risk : null;
  let px = null;
  let how = "time";
  for (let j = j0; j < day.b.length; j += 1) {
    const z = day.b[j];
    if (minOf(z.t) >= out) {
      px = z.o * (1 - s * slip);
      break;
    }
    if (s > 0 ? z.l <= guard : z.h >= guard) {
      px = (s > 0 ? Math.min(z.o, guard) : Math.max(z.o, guard)) * (1 - s * slip);
      how = "stop";
      break;
    }
    if (target !== null && (s > 0 ? z.h >= target : z.l <= target)) {
      px = target;
      how = "target";
      break;
    }
    if (exit === "trail") guard = s > 0 ? Math.max(guard, z.c - risk) : Math.min(guard, z.c + risk);
  }
  if (px === null) px = day.b[day.b.length - 1].c * (1 - s * slip);
  const qty = Math.max(1, Math.floor(RULE.notional / entry));
  const paid = cost(entry, px, qty, s > 0) / qty / risk;
  return { R: ((px - entry) * s) / risk - paid, costR: paid + (2 * slip * entry) / risk, riskPct: (risk / entry) * 100, how };
}

/* ------------------------------------------------------------------------------------------- the figures */

/** A DAY is one observation, because stocks move together. @returns t of the mean of day results, or null */
function tOf(/** @type {number} */ sum, /** @type {number} */ sq, /** @type {number} */ n) {
  if (n < 2) return null;
  const v = (sq - (sum * sum) / n) / (n - 1);
  return v > 1e-12 ? sum / n / Math.sqrt(v / n) : null;
}

/**
 * @param list trades { d (day index), s, R, costR, riskPct }
 * @returns {FiguresResult}
 */
function figures(/** @type {ListRow[]} */ list) {
  if (!list.length) return /** @type {FiguresResult} */ ({ n: 0, days: 0 });
  /** @type {Map<number, number[]>} */ const by = new Map();
  for (const t of list) (by.get(t.d) || /** @type {number[]} */ (by.set(t.d, []).get(t.d))).push(t.R);
  const xs = [...by.keys()].sort((a, z) => a - z).map((d) => /** @type {number} */ (mean(/** @type {number[]} */ (by.get(d)))));
  const sum = xs.reduce((a, x) => Number(a) + Number(x), 0);
  const t = tOf(sum, xs.reduce((a, x) => Number(a) + Number(x) * Number(x), 0), xs.length);
  let run = 0;
  let top = 0;
  let fall = 0;
  for (const x of xs) {
    run += Number(x);
    top = Math.max(top, run);
    fall = Math.max(fall, top - run);
  }
  const part = (/** @type {number} */ s) => {
    const a = list.filter((x) => x.s === s);
    return { n: a.length, avgR: r3(mean(a.map((x) => x.R))) };
  };
  const half = Math.floor(xs.length / 2);
  const extra = (/** @type {ListRow} */ x) => (2 * (RULE.stressPct - RULE.slipPct)) / x.riskPct;
  return /** @type {FiguresResult} */ ({
    n: list.length, days: xs.length, winPct: r2((100 * list.filter((x) => x.R > 0).length) / list.length), avgR: r3(mean(list.map((x) => x.R))), dayR: r3(Number(sum) / xs.length),
    avgPct: r3(mean(list.map((x) => x.R * x.riskPct))), beforeR: r3(mean(list.map((x) => x.R + x.costR))), costR: r3(mean(list.map((x) => x.costR))), stressR: r3(mean(list.map((x) => x.R - extra(x)))),
    firstHalf: r3(mean(xs.slice(0, half))), secondHalf: r3(mean(xs.slice(half))), t: r2(t), p: t === null ? null : pOfT(t, xs.length - 1), deepestFall: r2(fall), long: part(1), short: part(-1),
  });
}
const pays = (/** @type {FiguresOut} */ f) => f.avgR > 0 && f.dayR > 0 && f.stressR > 0;

/**
 * What luck alone reaches: the best t among all rows, for `flips` made-up histories in which every day's sign is a coin toss
 * (the same toss for every row, so rows that move together still do). @param rows - [{ idx: Int16Array, x: Float32Array, sq }]
 */
async function luckOf(/** @type {Row[]} */ rows, /** @type {number} */ nDays, /** @type {{ flips?: number, seed?: number, pause?: () => Promise<unknown> }} */ { flips = RULE.flips, seed = 20261228, pause = async () => {} } = {}) {
  const next = rng(seed);
  const best = new Float64Array(flips).fill(-Infinity);
  const S = Array.from({ length: flips }, () => Int8Array.from({ length: nDays }, () => (next() < 0.5 ? -1 : 1)));
  for (let r = 0; r < rows.length; r += 1) {
    const { idx, x, sq } = rows[r];
    const n = idx.length;
    for (let f = 0; f < flips; f += 1) {
      const g = S[f];
      let sum = 0;
      for (let i = 0; i < n; i += 1) sum += g[idx[i]] * x[i];
      const t = tOf(sum, sq, n);
      if (t !== null && t > best[f]) best[f] = t;
    }
    if (r % 200 === 199) await pause();
  }
  const sorted = Float64Array.from(best).sort();
  return { best: sorted, usual: r2(sorted[Math.floor(flips / 2)]), pOf: (/** @type {number | null} */ t) => (t === null ? 1 : (1 + sorted.filter((b) => b >= t).length) / (flips + 1)) };
}

/* ------------------------------------------------------------------------------------------- the search */

const nameOf = (/** @type {Combo} */ c) => {
  const idea = /** @type {Idea} */ (IDEAS.find((x) => x.id === c.idea));
  const T = TIMES[c.ti];
  const clock = `${((Math.floor(T / 60) + 11) % 12) + 1}:${String(T % 60).padStart(2, "0")} ${T >= 720 ? "PM" : "AM"}`;
  const word = (/** @type {ListRow2[]} */ list, /** @type {string} */ id) => /** @type {ListRow2} */ (list.find((x) => x.id === id)).name;
  return [`${idea.name} at ${clock}`, c.level ? "only the most unusual" : "", word(MARKETS, c.market), word(SIDES, c.side), c.top === 1 ? "one trade a day" : `up to ${c.top} trades a day`, word(STOPS, /** @type {string} */ (c.stop)), word(EXITS, /** @type {string} */ (c.exit))].filter(Boolean).join(", ");
};

/** Every way of choosing trades: idea × level × time × market × side × how many a day. */
function selections() {
  /** @type {Sel[]} */ const out = [];
  for (const idea of IDEAS) for (let level = 0; level < idea.levels.length; level += 1) for (let ti = 0; ti < TIMES.length; ti += 1) for (const m of MARKETS) for (const s of SIDES) for (const top of PER_DAY) out.push({ idea: idea.id, level, ti, market: m.id, side: s.id, top });
  return out;
}

/** The trades one selection takes: [{ x, s }], the strongest few a day. `lists` = candidates by "idea|level|ti|day", strongest first. */
function picksOf(/** @type {Sel} */ sel, /** @type {Map<string, { x: Reading, s: number, score: number }[]>} */ lists, /** @type {number} */ from, /** @type {number} */ to) {
  /** @type {({ x: Reading, s: number, score: number })[]} */ const out = [];
  for (let d = from; d < to; d += 1) {
    const list = lists.get(`${sel.idea}|${sel.level}|${sel.ti}|${d}`);
    if (!list) continue;
    let n = 0;
    for (const c of list) {
      if (sel.side !== "both" && (sel.side === "long") !== c.s > 0) continue;
      if (sel.market !== "any" && !(c.x.mkt !== null && Math.abs(c.x.mkt) >= RULE.marketMove && c.x.mkt * c.s > 0 === (sel.market === "with"))) continue;
      out.push(c);
      n += 1;
      if (n >= sel.top) break;
    }
  }
  return out;
}

/** Each stock's move against the average stock's by the same minute, for readings of ONE minute of ONE day. */
function relate(/** @type {Reading[]} */ list) {
  if (list.length < 5) return list;
  const avg = list.reduce((a, x) => a + x.raw, 0) / list.length;
  for (const x of list) {
    x.mkt = avg * 100;
    x.rel = (x.raw - avg) / (x.atr / 100);
  }
  return list;
}

/** The candidates of one idea at one level among those readings, the strongest first: [{ x, s, score }]. */
function candidates(/** @type {Idea} */ idea, /** @type {number} */ level, /** @type {Reading[]} */ list) {
  /** @type {{ x: Reading, s: number, score: number }[]} */ const out = [];
  for (const x of list) {
    const v = idea.side(x, idea.levels[level]);
    if (v) out.push({ x, s: v.s, score: v.score });
  }
  return out.sort((/** @type {{ x: Reading, s: number, score: number }} */ a, /** @type {{ x: Reading, s: number, score: number }} */ z) => z.score - a.score || (a.x.symbol < z.x.symbol ? -1 : 1));
}

/**
 * The history made ready once: what was known when, the candidates, and trades worked out only when asked for.
 * @param bars  (symbol) → stored 5-minute bars     @param cost (entry, exit, qty, long) → rupees for the round trip
 * @param pause async () => void, so the computer stays responsive
 * @param tail  true: also each stock's last sessions in short, which the live desk needs to read today
 */
const MOST = Math.max(...PER_DAY);
async function worldOf(/** @type {WorldOfArgs} */ { symbols, bars, cost, slipPct = RULE.slipPct, step = null, pause = async () => {}, tail = false, member = null }) {
  /** @type {Map<string, Reading[]>} */ const byTime = new Map(); // "date|ti" → readings
  /** @type {Record<string, ReturnType<typeof shortDay>[]>} */ const tails = {};
  /** @type {Set<string>} */ const all = new Set();
  let stocks = 0;
  for (const symbol of symbols) {
    const days = daysOf(levelled(bars(symbol)));
    if (days.length > LOOK) stocks += 1;
    for (let k = LOOK; k < days.length; k += 1)
      for (let ti = 0; ti < TIMES.length; ti += 1) {
        // a stock joins a day's comparison only on the days it counted: measured on today's NIFTY 100, five years back are five years of
        // winners (30 Dec 2026)
        if (member && !member(symbol, days[k].date)) break;
        const x = featuresAt(days, k, ti);
        if (!x) continue;
        const key = `${x.date}|${ti}`;
        (byTime.get(key) || /** @type {Reading[]} */ (byTime.set(key, []).get(key))).push(Object.assign(x, { symbol, out: null }));
        all.add(x.date);
      }
    if (tail && days.length >= LOOK) tails[symbol] = days.slice(-LOOK - 1).map(shortDay);
    if (step) step(`what was known at each time: ${symbol}`);
    await pause();
  }
  const dates = [...all].sort();
  const dayNo = new Map(dates.map((d, i) => [d, i]));
  /** @type {Map<string, { x: Reading, s: number, score: number }[]>} */ const lists = new Map();
  for (const [key, list] of byTime) {
    const [date, ti] = key.split("|");
    const d = dayNo.get(date);
    for (const x of list) x.d = /** @type {number} */ (d);
    relate(list);
    for (const idea of IDEAS)
      for (let level = 0; level < idea.levels.length; level += 1) {
        // the average stock's move is one number for this minute, so a choice of market or side keeps or drops a whole side:
        // only the strongest few of each side can ever be taken, and only they are kept in memory
        const left = { 1: MOST, [-1]: MOST };
        const c = candidates(idea, level, list).filter((/** @type {{ x: Reading, s: number, score: number }} */ x) => (/** @type {Record<number, number>} */ (left)[x.s] -= 1) >= 0);
        if (c.length) lists.set(`${idea.id}|${level}|${ti}|${d}`, c);
      }
  }
  // traded: only what a selection takes ever has a result worked out. x.out[1|−1] = NV results
  const run = async (/** @type {{ x: Reading, s: number, score: number }[]} */ picks) => {
    /** @type {Map<string, ({ x: Reading, s: number, score: number })[]>} */ const by = new Map();
    for (const p of picks) {
      p.x.out = p.x.out || {};
      if (p.x.out[p.s]) continue;
      p.x.out[p.s] = new Array(NV).fill(null);
      (by.get(p.x.symbol) || /** @type {typeof picks} */ (by.set(p.x.symbol, []).get(p.x.symbol))).push(p);
    }
    for (const [symbol, list] of by) {
      const days = new Map(daysOf(levelled(bars(symbol))).map((d) => [d.date, d]));
      for (const p of list) {
        const day = days.get(p.x.date);
        VARIANTS.forEach((v, i) => {
          /** @type {Outs} */ (p.x.out)[p.s][i] = trade(/** @type {Day} */ (day), { at: TIMES[p.x.ti], s: p.s, atr: p.x.atr, ...v, cost, slipPct });
        });
      }
      if (step) step(`trades: ${symbol}`);
      await pause();
    }
  };
  const tradesOf = (/** @type {({ x: Reading, s: number, score: number })[]} */ picks, /** @type {number} */ v) => {
    /** @type {ListRow[]} */ const out = [];
    for (const p of picks) {
      const o = /** @type {Outs} */ (p.x.out)[p.s][v];
      if (o) out.push({ d: /** @type {number} */ (p.x.d), s: p.s, ...o });
    }
    return out;
  };
  return { stocks, dates, dayNo, lists, run, tradesOf, slipPct, tails };
}

/** What a later day needs to know about a past one (featuresAt reads nothing else of it). */
const shortDay = (/** @type {Day} */ d) => ({ date: d.date, h: d.h, l: d.l, c: d.c, v: d.v, so: d.so.map((x) => (x ? { v: x.v, far: x.far } : null)) });

/**
 * One combination's trades on the sessions AFTER a date: how it did on days that did not exist when it was chosen.
 * Returns [{ date, n, R (the day's average) , stress (the same with worse slippage) }] oldest first
 */
async function forwardOf(/** @type {Awaited<ReturnType<typeof worldOf>>} */ world, /** @type {Combo} */ c, /** @type {string} */ after) {
  const v = VARIANTS.findIndex((x) => x.stop === c.stop && x.exit === c.exit);
  const from = world.dates.findIndex((/** @type {string} */ d) => d > after);
  if (v < 0 || from < 0) return [];
  const picks = picksOf(c, world.lists, from, world.dates.length);
  await world.run(picks);
  /** @type {Map<number, ListRow[]>} */ const by = new Map();
  for (const t of world.tradesOf(picks, v)) (by.get(t.d) || /** @type {ListRow[]} */ (by.set(t.d, []).get(t.d))).push(t);
  return [...by.keys()].sort((a, z) => a - z).map((d) => {
    const l = /** @type {ListRow[]} */ (by.get(d));
    return { date: world.dates[d], n: l.length, R: r3(mean(l.map((t) => t.R))), stress: r3(mean(l.map((t) => t.R - (2 * (RULE.stressPct - RULE.slipPct)) / t.riskPct))) };
  });
}

/**
 * The whole search. @param world from worldOf, when the caller already has one (else made from symbols, bars, cost).
 * @returns {Promise<Shape3>}
 */
async function measureWide(/** @type {MeasureWideArgs} */ { symbols, bars, cost, slipPct = RULE.slipPct, flips = RULE.flips, now = Date.now(), where = "", step = null, pause = async () => {}, world = null }) {
  const w = world || (await worldOf({ symbols, bars, cost, slipPct, step, pause }));
  const { dates, dayNo, lists, run, tradesOf } = w;
  const cut = cutOf(dates, RULE.split);
  const sels = selections();
  const tried = sels.length * NV;
  /** @type {Shape3} */ const base = /** @type {Shape3} */ (/** @type {unknown} */ ({ kind: "wide", version: VERSION, at: new Date(now).toISOString(), where, stocks: w.stocks, sessions: dates.length, from: dates[0] || null, to: dates[dates.length - 1] || null, cut, slipPct: w.slipPct, rule: { ...RULE, flips }, tried, ideas: IDEAS.map(({ id, name, text, levels, plain }) => ({ id, name, text, levels, plain })), passed: [] }));
  if (!cut) return { ...base, available: false, reason: "Too little stored history: nothing to measure.", rows: [] };
  const nOld = /** @type {number} */ (dayNo.get(cut));
  const older = sels.map((sel) => picksOf(sel, lists, 0, nOld));
  await run(older.flat()); // all of them in one pass: each stock's history is opened once, not once for every way of choosing

  // 5 · every combination's day results on the older sessions
  /** @type {Row[]} */ const rows = [];
  let positive = 0;
  for (let i = 0; i < sels.length; i += 1) {
    if (older[i].length >= RULE.minTrades)
      for (let v = 0; v < NV; v += 1) {
        /** @type {number[]} */ const idx = [];
        /** @type {number[]} */ const x = [];
        let last = -1;
        let n = 0;
        let total = 0;
        for (const p of older[i]) {
          const o = /** @type {Outs} */ (p.x.out)[p.s][v];
          if (!o) continue;
          total += 1;
          if (p.x.d !== last) {
            if (n) x[x.length - 1] /= n;
            idx.push(/** @type {number} */ (p.x.d));
            x.push(0);
            last = /** @type {number} */ (p.x.d);
            n = 0;
          }
          x[x.length - 1] += o.R;
          n += 1;
        }
        if (n) x[x.length - 1] /= n;
        if (total < RULE.minTrades || idx.length < RULE.minDays) continue;
        const sum = x.reduce((a, z) => a + z, 0);
        const sq = x.reduce((a, z) => a + z * z, 0);
        if (sum > 0) positive += 1;
        const c = { ...sels[i], ...VARIANTS[v] };
        const plain = c.ti === TIMES.indexOf(/** @type {Idea} */ (IDEAS.find((q) => q.id === c.idea)).plain) && Object.keys(PLAIN).every((k) => /** @type {Record<string, unknown>} */ (c)[k] === /** @type {Record<string, unknown>} */ (PLAIN)[k]);
        rows.push({ c, sel: i, v, plain, idx: Int16Array.from(idx), x: Float32Array.from(x), sq, t: tOf(sum, sq, idx.length) });
      }
    if (i % 100 === 99) await pause();
  }

  // 6 · the luck test, for the plain forms among themselves and for the whole grid
  if (step) step(`the luck test over ${rows.length} combinations`);
  const luckPlain = await luckOf(rows.filter((r) => r.plain), nOld, { flips, pause });
  const luckAll = await luckOf(rows, nOld, { flips, seed: 20261229, pause });
  const full = (/** @type {Row} */ r) => {
    const f = figures(tradesOf(older[r.sel], r.v));
    return /** @type {Told} */ ({ id: Object.values(r.c).join("|"), ...r.c, name: nameOf(r.c), plain: r.plain, older: f, pPlain: r.plain ? r4(luckPlain.pOf(r.t)) : null, pAll: r4(luckAll.pOf(r.t)), chosen: false, newest: null, pass: false, why: "" });
  };
  const byT = [...rows].filter((r) => r.t !== null).sort((a, z) => Number(z.t) - Number(a.t));
  /** @type {Map<string, Row>} */ const keep = new Map();
  const add = /** @param {Row} [r] */ (r) => r && keep.set(`${r.sel}|${r.v}`, r);
  byT.slice(0, 15).forEach(add);
  for (const idea of IDEAS) add(byT.find((r) => r.c.idea === idea.id));
  rows.filter((r) => r.plain).forEach(add);
  const half = RULE.alpha / 2;
  const lucky = (/** @type {Row} */ r) => (r.plain && luckPlain.pOf(r.t) <= half) || luckAll.pOf(r.t) <= half;
  byT.filter(lucky).forEach(add);
  /** @type {{ r: Row, out: Told, late?: { x: Reading, s: number, score: number }[] }[]} */ const told = [...keep.values()].map((r) => ({ r, out: full(r) })).sort((a, z) => Number(z.r.t) - Number(a.r.t));
  /** @type {Set<string>} */ const used = new Set();
  for (const { r, out } of told) {
    const f = out.older;
    if (!(f.avgR > 0)) out.why = `It lost ${Math.abs(f.avgR)}R a trade after costs.`;
    else if (!lucky(r)) out.why = `Luck alone reaches this in ${Math.round(100 * (r.plain ? Math.min(Number(out.pPlain), out.pAll) : out.pAll))} of 100 made-up histories.`;
    else if (!pays(f)) out.why = "Its profit is gone when slippage is a little worse.";
    else if (!(f.firstHalf > 0 && f.secondHalf > 0)) out.why = "It paid in only one half of the older sessions.";
    else if (used.has(r.c.idea)) out.why = "It passed, but a stronger form of the same idea stands for it.";
    else if (used.size >= RULE.finalists) out.why = `It passed, but only the best ${RULE.finalists} go on to the newest sessions.`;
    else {
      out.chosen = true;
      used.add(r.c.idea);
    }
  }

  // 7 · the newest sessions, once, only for the finalists
  const finalists = told.filter((x) => x.out.chosen);
  for (const x of finalists) {
    x.late = picksOf(sels[x.r.sel], lists, nOld, dates.length);
    await run(x.late);
    x.out.newest = figures(tradesOf(x.late, x.r.v));
  }
  let open = true;
  [...finalists].sort((a, z) => (/** @type {NonNullable<typeof a.out.newest>} */ (a.out.newest).p ?? 1) - (/** @type {NonNullable<typeof z.out.newest>} */ (z.out.newest).p ?? 1)).forEach((x, i) => {
    const f = x.out.newest;
    if (!(num(/** @type {NonNullable<typeof f>} */ (f).p) && /** @type {NonNullable<typeof f>} */ (f).p <= RULE.alpha / (finalists.length - i))) open = false;
    x.out.pass = open && /** @type {NonNullable<typeof f>} */ (f).n >= RULE.lateTrades && /** @type {NonNullable<typeof f>} */ (f).days >= RULE.lateDays && pays(/** @type {FiguresResult} */ (f));
    x.out.why = x.out.pass ? "It paid on the older sessions beyond luck, and again on the newest ones, after costs." : `It passed on the older sessions but not on the newest: ${/** @type {NonNullable<typeof f>} */ (f).n ? `${/** @type {NonNullable<typeof f>} */ (f).avgR}R a trade over ${/** @type {NonNullable<typeof f>} */ (f).n} trades, t ${/** @type {NonNullable<typeof f>} */ (f).t}` : "no trades"}.`;
  });
  const out = told.map((x) => x.out);
  return { ...base, available: true, reason: "", fair: rows.length, positive, bestT: byT.length ? r2(byT[0].t) : null, luck: { all: luckAll.usual, all95: r2(luckAll.best[Math.floor(flips * 0.95)]), plain: luckPlain.usual }, opened: finalists.length > 0, rows: out, passed: out.filter((r) => r.pass).map((r) => r.id) };
}

/** The record in plain lines, for the command line. */
function sayWide(/** @type {Shape3} */ r) {
  if (!r.available) return [r.reason];
  const rs = (/** @type {number} */ x) => (num(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x)}R` : "—");
  const line = (/** @type {Told} */ x) => `  ${x.name}: ${x.older.n} trades, ${rs(x.older.beforeR)} before costs, ${rs(x.older.avgR)} after, t ${x.older.t}. ${x.chosen ? "PASSED the older sessions." : x.why}`;
  const out = [
    `${r.stocks} stocks over ${r.sessions} sessions (${r.from} to ${r.to}); chosen on the sessions before ${r.cut}.`,
    `${r.tried.toLocaleString("en-IN")} combinations tried, ${r.fair.toLocaleString("en-IN")} with enough trades, ${r.positive.toLocaleString("en-IN")} of them above zero after costs.`,
    `The best one's t is ${r.bestT}. Luck alone usually reaches ${r.luck.all}, and ${r.luck.all95} in 1 of 20 made-up histories.`,
    "The best combinations:",
    ...r.rows.slice(0, 10).map(line),
    "The ideas in their plain form:",
    ...r.rows.filter((/** @type {Told} */ x) => x.plain).map(line),
  ];
  for (const x of r.rows.filter((/** @type {Told} */ q) => q.newest)) out.push(`NEWEST SESSIONS, ${x.name}: ${/** @type {NonNullable<typeof x.newest>} */ (x.newest).n} trades, ${rs(/** @type {NonNullable<typeof x.newest>} */ (x.newest).avgR)} after costs, t ${/** @type {NonNullable<typeof x.newest>} */ (x.newest).t}. ${x.pass ? "PASSED." : "Did not hold."}`);
  out.push(r.passed.length ? `${r.passed.length} passed both parts.` : r.opened ? "None passed both parts." : "None passed the older sessions, so the newest ones were not opened.");
  return out;
}

module.exports = { dayOf, shortDay, relate, candidates, worldOf, forwardOf, nameOf, PER_DAY, VERSION, RULE, IDEAS, STOPS, EXITS, TIMES, VARIANTS, LOOK, daysOf, featuresAt, trade, figures, picksOf, measureWide, sayWide };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {NonNullable<ReturnType<typeof featuresAt>> & { symbol: string, out: Outs | null, d?: number }} Reading  what was known of one stock at one minute */
/** @typedef {Record<string, (ReturnType<typeof trade>)[]>} Outs  a reading's results, by side and by stop and exit */
/** @typedef {{ idea: string, level: number, ti: number, market: string, side: string, top: number }} Sel  one way of choosing trades */
/** @typedef {Sel & { stop?: string, exit?: string }} Combo */
/** @typedef {Combo & { id: string, name: string, plain: boolean, older: FiguresResult, pPlain: number | null, pAll: number, chosen: boolean, newest: FiguresResult | null, pass: boolean, why: string }} Told  one combination as the record tells it */
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {NonNullable<ReturnType<typeof featuresAt>>} FeaturesAtOut */
/** @typedef {{ date: string, b: Bar[], at: Map<number, number>, so: (SoRow | null)[], o: number | null, h: number, l: number, c: number, v: number }} Day */
/** @typedef {{ c: number, v: number, vwap: number | null, hi: number, lo: number, far: number | null }} SoRow */
/** @typedef {{ d: number, s: number, R: number, costR: number, riskPct: number, how: string }} ListRow */
/** @typedef {NonNullable<ReturnType<typeof figures>>} FiguresOut */
/** @typedef {{ c: Combo, sel: number, v: number, plain: boolean, idx: Int16Array, x: Float32Array, sq: number, t: number | null }} Row */
/** @typedef {{ n: number, days: number, winPct: number, avgR: number, dayR: number, avgPct: number, beforeR: number, costR: number, stressR: number, firstHalf: number, secondHalf: number, t: number, p: number, deepestFall: number, long: { n: number, avgR: number | null }, short: { n: number, avgR: number | null } }} FiguresResult */
/** @typedef {{ id: string, name: string, atr?: number, min?: number, max?: number }} ListRow2 */
/** @typedef {{ id: string, plain: number, levels: number[], name: string, text: string, side: (x: Reading, z: number) => { s: number, score: number } | null }} Idea */
/** @typedef {{ symbols: string[], bars: (s: string) => Bar[], cost: (entry: number, exit: number, qty: number, long: boolean) => number, slipPct?: number, step?: ((t: string) => void) | null, pause?: () => Promise<unknown>, tail?: boolean, member?: ((symbol: string, date: string) => boolean | null) | null }} WorldOfArgs */
/** @typedef {{ symbols: string[], bars: (s: string) => Bar[], cost: (entry: number, exit: number, qty: number, long: boolean) => number, slipPct?: number, flips?: number, now?: number, where?: string, step?: ((t: string) => void) | null, pause?: () => Promise<unknown>, world?: Awaited<ReturnType<typeof worldOf>> | null }} MeasureWideArgs */
/** @typedef {{ kind: string, version: number, at: string, where: string, stocks: number, sessions: number, from: string | null, to: string | null, cut: string | null, slipPct: number, rule: Rule, tried: number, ideas: Omit<Idea, "side">[], passed: string[], available?: boolean, reason?: string, fair: number, positive: number, bestT?: number | null, luck: { all: number | null, all95: number | null, plain: number | null }, opened?: boolean, rows: Told[] }} Shape3 */
/** @typedef {{ version: number, notional: number, slipPct: number, stressPct: number, split: number, alpha: number, flips: number, finalists: number, minTrades: number, minDays: number, lateTrades: number, lateDays: number, gapMax: number, marketMove: number }} Rule */
/** @typedef {{ big1: { n: number, sy: number, sp: number }, calm1: { n: number, sy: number, sp: number }, big3: { n: number, sy: number, sp: number }, calm3: { n: number, sy: number, sp: number } }} T00 */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<typeof worldOf>>>["tails"]> & { T00?: T00, T01?: T00 }} WorldOfTails */
