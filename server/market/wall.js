"use strict";
// The 99% range (28 December 2026) — docs/architecture/44-the-99-percent-range.md
//
// No method calls a stock's DIRECTION 99 times in 100. How far it can go is another matter: this draws, from the price now, the
// low and the high that the rest of the session stayed inside on 99% of stock-days. It is for protecting money: how much a
// position can lose on all but the rarest days, and where a stop is only noise away. It says nothing about up or down.
//
//   SCALE    the larger of the last 20 and the last 5 sessions' average range, times how wild the WHOLE MARKET was yesterday
//            (never below 1), plus half of this morning's gap
//   WIDTH    the scale times a number for the time of day (MULT), the same up and down
//   MEASURED the numbers come from hourly bars of 2024 and 2025; on 2026, kept aside, the range held 99.3%. The same rule from the
//            open, its number fixed on 2007 to 2019, held 98.8 to 99.2% in every year from 2020 to 2026, March 2020 included
//   ITS LIMIT  stocks break out TOGETHER: on the worst day of 2026 only 72% stayed inside. 99% is over all days, not on a day of panic
//   LIVELY   on a day that had already moved twice its usual by then, the range without this held 97.2% (2024 and 2025) and 97.4% (2026);
//            widened by today's own pace it holds 99.1% and 98.9% there. A quiet day never narrows it
//   EXPIRY   on the month's F&O expiry every width grows through the day (market/expiryday.js): without it the last hour held 98%
//   NIGHTLY  the server scores it on its own stored bars; where the last 60 sessions held less than 99%, every width is stretched
//            until they would have (`stretch`, 1 to 1.6). It is never narrowed
//
// Pure: no clock, no network, no record, no order.

const EXP = require("./expiryday");

const VERSION = "wall-v3"; // v2: wider on the afternoon of a monthly expiry; v3: wider on a day that is already lively
const MULT = [[555, 2.15], [615, 1.68], [675, 1.49], [735, 1.33], [795, 1.19], [855, 0.96], [915, 0.5], [930, 0.25]];
// the chance of a touch has its own numbers: the 99% range is stretched for the rare day, and that room must not leak in here. PACE: how
// far one side usually still goes at each time, as a share of 9:15's. TOUCH: how often it went at least that many scales, %. Hourly bars
// of 2024 and 2025, 100 stocks; 2026 was kept aside
const PACE = [[555, 1], [615, 0.734], [675, 0.625], [735, 0.533], [795, 0.448], [855, 0.35], [915, 0.176], [930, 0.088]];
const TOUCH = [[0, 100], [0.05, 90.2], [0.1, 82.3], [0.2, 66.9], [0.3, 53.3], [0.4, 41.8], [0.5, 32.4], [0.6, 25], [0.7, 19.2], [0.85, 12.9], [1, 8.6], [1.25, 4.5], [1.5, 2.5], [2, 0.9], [2.7, 0.3]];
// today's own range so far, as a share of the scale, at the usual stock (medians of 60 sessions of 5-minute bars; 2024 to 2026 hourly bars
// agree). A stock livelier than that by now keeps being livelier: the power was fitted on 2024 and 2025. On 2026, kept aside, the chance of
// a touch on quiet mornings read 21% and was 15%; with it 17%. On lively ones it read 17% and was 19%; with it 22% (docs 46)
const SOFAR = [[565, 0.33], [570, 0.36], [580, 0.4], [600, 0.45], [615, 0.47], [645, 0.52], [675, 0.54], [735, 0.59], [795, 0.64], [855, 0.67], [900, 0.7]];
const LIVELY = 0.35;
const EVE = 2.59; // from the last close to the end of the next session, the night included
const CHECKS = [570, 615, 675, 735, 795, 855, 900];
const NEED = 20;
const MARKET_MIN = 20;
const LATELY = 60;
const IST = 5.5 * 3600000;
const { num, r2, r4 } = require("../figures");
const minOf = (/** @type {number} */ t) => Math.floor(((t + IST) % 86400000) / 60000);

/** A table [[x, y]] read at a point, straight between its rows and flat beyond them. */
function readAt(/** @type {number[][]} */ table, /** @type {number} */ at) {
  if (at <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i += 1) {
    const [a, x] = table[i - 1];
    const [b, y] = table[i];
    if (at <= b) return x + ((y - x) * (at - a)) / (b - a);
  }
  return table[table.length - 1][1];
}
const multAt = (/** @type {number} */ min) => readAt(MULT, min);
/** How far one side usually still goes at that minute, as a share of 9:15's. */
const paceAt = (/** @type {number} */ min) => readAt(PACE, min);
/** How much further prices still go at that time of that day: above 1 only on a monthly expiry. */
const expiryAt = (/** @type {string} */ date, /** @type {number} */ min) => (EXP.isMonthlyExpiry(date) ? readAt(EXP.REACH, min) : 1);
const rangeOf = (/** @type {Shape} */ d) => Math.log(d.h / d.l);
/**
 * The scale before session k (without the market and the gap), and the 20-session average, or null. @param S - [{ o, h, l, c }]
 * @returns {{ adr: number, base: number } | null}
 */
function baseOf(/** @type {Shape[]} */ S, /** @type {number} */ k) {
  if (k < NEED || k > S.length) return null;
  let a = 0;
  let b = 0;
  for (let j = k - NEED; j < k; j += 1) {
    const r = rangeOf(S[j]);
    if (!num(r)) return null;
    a += r;
    if (j >= k - 5) b += r;
  }
  return a > 0 ? { adr: a / NEED, base: Math.max(a / NEED, b / 5) } : null;
}
const gapOf = (/** @type {Shape[]} */ S, /** @type {number} */ k, /** @type {number} */ open) => (S[k - 1].c > 0 && open > 0 ? Math.abs(Math.log(open / S[k - 1].c)) : 0);

/**
 * The 99% range of one stock.
 * @param S      its sessions, oldest first, [{ date, o, h, l, c }]; the last one may be today's, still running
 * @param model - { wild: [[date, x]], stretch } from score(…), or null
 * @param now - { today, min, price }: the date, the minute of the day, the price
 * Returns { available, low, high, pct, from, until, … } — before the open and after the close: the next session, from the last close
 * @returns {WallNowResult}
 */
function wallNow(/** @type {SessionsOfRow[]} */ S, /** @type {Model | null} */ model, /** @type {{ today: string, min: number, price?: number | null }} */ { today, min, price = null } = /** @type {{ today: string, min: number }} */ ({})) {
  const none = (/** @type {string} */ reason) => ({ version: VERSION, available: false, reason });
  if (!S || S.length <= NEED) return none("Too little price history for the 99% range yet.");
  const last = S[S.length - 1];
  const live = last.date === today && min >= 555 && min < 930;
  const k = live ? S.length - 1 : S.length;
  const b = baseOf(S, k);
  if (!b) return none("Too little price history for the 99% range yet.");
  const wild = new Map(/** @type {[string, number][]} */ ((model && model.wild) || []));
  const known = wild.has(S[k - 1].date);
  const m = Math.max(1, wild.get(S[k - 1].date) || 1);
  const stretch = model && num(model.stretch) ? Math.min(1.6, Math.max(1, model.stretch)) : 1;
  const from = live ? (num(price) && price > 0 ? price : last.c) : last.c;
  const scale = live ? b.base * m + 0.5 * gapOf(S, k, last.o) : 0;
  const lively = live ? Math.max(1, livelyOf(scale, min, last.h, last.l)) : 1;
  const w = live ? multAt(min) * expiryAt(today, min) * scale * lively * stretch : EVE * b.base * m * stretch;
  return {
    version: VERSION,
    available: true,
    forSession: live ? "today" : "the next session",
    from: r2(from),
    low: r2(from * Math.exp(-w)),
    high: r2(from * Math.exp(w)),
    pct: r2((Math.exp(w) - 1) * 100),
    ...(live ? { reach: reachOf(S, k, last.o, min, { wild: m, date: today, high: last.h, low: last.l }), ...(expiryAt(today, min) > 1 ? { expiry: r2(expiryAt(today, min)) } : {}) } : {}),
    wild: r2(m),
    marketKnown: known,
    stretch: r2(stretch),
    held: (model && model.held) || null,
  };
}

/** How lively today is against the usual by this time, as a factor on the reach (0.6 to 1.8); 1 when today's range is not known. */
function livelyOf(/** @type {number} */ scale, /** @type {number} */ min, /** @type {number | null} */ high, /** @type {number | null} */ low) {
  if (!(scale > 0) || !(Number(high) >= Number(low)) || !(Number(low) > 0) || min < 565) return 1;
  const range = Math.log(Number(high) / Number(low));
  return Math.min(1.8, Math.max(0.6, (range / scale / readAt(SOFAR, min)) ** LIVELY));
}
/** One side's usual reach in logs from `min` until `left` minutes later (the close when not given): what touchPct measures against.
 *  high, low: today's so far. */
function reachOf(/** @type {Shape[]} */ S, /** @type {number} */ k, /** @type {number} */ open, /** @type {number} */ min, /** @type {{ wild?: number, left?: number | null, date?: string, high?: number | null, low?: number | null }} */ { wild = 1, left = null, date = "", high = null, low = null } = {}) {
  const b = baseOf(S, k);
  if (!b || !(min < 930) || (num(left) && left <= 0)) return null;
  const scale = b.base * Math.max(1, wild) + 0.5 * gapOf(S, k, open);
  const w = readAt(PACE, min) * expiryAt(date, min) * scale * livelyOf(scale, min, high, low);
  return num(left) ? w * Math.sqrt(Math.min(1, left / (930 - Math.max(555, min)))) : w;
}
/** The same from two figures a list already has: the stock's usual day range and today's so far, both as fractions of the price. */
function reachFrom(/** @type {number} */ usual, /** @type {number} */ soFar, /** @type {number} */ min, /** @type {string} */ date = "") {
  if (!(usual > 0) || !(min >= 565 && min < 915)) return null;
  return readAt(PACE, min) * expiryAt(date, min) * usual * (soFar > 0 ? livelyOf(usual, min, 1 + soFar, 1) : 1);
}
/** The chance, %, that `price` is touched from `last` before then. Measured; no direction assumed. */
function touchPct(/** @type {number} */ last, /** @type {number} */ price, /** @type {number} */ reach) {
  if (!(last > 0) || !(price > 0) || !(reach > 0)) return null;
  return Math.round(readAt(TOUCH, Math.abs(Math.log(price / last)) / reach));
}
// 29 Dec 2026: the chance of a touch corrects itself. Every night the reach that would have fitted the newest 20 sessions best is found on
// the server's own bars, and used the next day. Learned that way on 60 sessions of 5-minute bars it was more accurate on 33 of the 40 days
// after, and what had read 5 points too high read 1; over 700 sessions of hourly bars it changed little and did no harm (docs 48)
const FITS = [0.75, 0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.25];
const FIT_DAYS = 20;
const FIT_AT = [0.1, 0.25, 0.4, 0.6, 0.8, 1, 1.25]; // levels this many reaches away
/** @param days - [{ sides: [how many reaches one side still went] }], oldest first Returns { scale, days, highBy, wasHighBy } points too high, or null */
function fitTouch(/** @type {Day[]} */ days) {
  const late = days.slice(-FIT_DAYS);
  const seen = late.flatMap((d) => d.sides);
  if (late.length < FIT_DAYS || seen.length < 2000) return null;
  const hit = FIT_AT.map((z) => seen.filter((x) => x >= z).length / seen.length);
  const off = (/** @type {number} */ f) => FIT_AT.map((z, i) => readAt(TOUCH, z / f) / 100 - hit[i]);
  const cost = (/** @type {number} */ f) => off(f).reduce((a, x) => a + x * x, 0);
  const scale = FITS.reduce((best, f) => (cost(f) < cost(best) - 1e-9 ? f : best), 1);
  const high = (/** @type {number} */ f) => Math.round((off(f).reduce((a, x) => a + x, 0) / FIT_AT.length) * 1000) / 10;
  return { scale, days: late.length, highBy: high(scale), wasHighBy: high(1) };
}
/** What tonight's check says the reach is worth now: 1 until there is one. */
const touchScale = (/** @type {Model | null} */ model) => (model && model.touch && num(model.touch.scale) ? Math.min(1.25, Math.max(0.75, model.touch.scale)) : 1);

/** One stock's part of the nightly check: what each moment's further move was, in scales. Kept small: numbers only. */
function tally(/** @type {Map<string, { rel: number[], x: number[][], sides: number[] }>} */ acc, /** @type {Shape[]} */ sessions) {
  const S = sessions;
  for (let k = NEED; k < S.length; k += 1) {
    const d = S[k];
    const b = baseOf(S, k);
    if (!b || !d.bars || d.bars.length < 60) continue;
    const day = /** @type {{ rel: number[], x: number[][], sides: number[] }} */ (acc.get(/** @type {string} */ (d.date)) || acc.set(/** @type {string} */ (d.date), { rel: [], x: [], sides: [] }).get(/** @type {string} */ (d.date)));
    day.rel.push(rangeOf(d) / b.adr);
    const gap = gapOf(S, k, d.o);
    if (gap > 0.2) continue; // a split or a bonus
    /** @type {number[]} */ const up = [];
    /** @type {number[]} */ const dn = [];
    let h = 0;
    let l = Infinity;
    for (let j = d.bars.length - 1; j >= 0; j -= 1) {
      h = Math.max(h, d.bars[j].h);
      l = Math.min(l, d.bars[j].l);
      up[j] = h;
      dn[j] = l;
    }
    for (const t of CHECKS) {
      const j = d.bars.findIndex((z) => minOf(z.t) >= t);
      if (j < 0) continue;
      const p = d.bars[j].o;
      const sofar = d.bars.slice(0, j); // today's range by then
      const reach = reachOf(S, k, d.o, t, { date: d.date, high: j ? Math.max(...sofar.map((z) => z.h)) : null, low: j ? Math.min(...sofar.map((z) => z.l)) : null });
      if (Number(reach) > 0) day.sides.push(Math.log(up[j] / p) / Number(reach), Math.log(p / dn[j]) / Number(reach));
      day.x.push([t, b.base, 0.5 * gap, Math.max(Math.log(up[j] / p), Math.log(p / dn[j])), j ? Math.max(...sofar.map((z) => z.h)) : 0, j ? Math.min(...sofar.map((z) => z.l)) : 0]);
    }
  }
  return acc;
}

/**
 * Every stock counted: how often the range held, and what tomorrow needs. @param acc Map(date → …) from tally
 * @returns {ScoreResult}
 */
function score(/** @type {Map<string, { rel: number[], x: number[][], sides: number[] }>} */ acc) {
  const dates = [...acc.keys()].sort();
  const mean = (/** @type {number[]} */ a) => a.reduce((s, x) => s + x, 0) / a.length;
  const wild = dates.filter((d) => /** @type {{ rel: number[] }} */ (acc.get(d)).rel.length >= MARKET_MIN).map((d) => [d, r4(mean(/** @type {{ rel: number[] }} */ (acc.get(d)).rel))]);
  const of = new Map(/** @type {[string, number][]} */ (wild));
  /** @type {Day[]} */ const days = []; // { date, n, held, need: [ratios] }
  const time = new Map(CHECKS.map((t) => [t, [0, 0]]));
  dates.forEach((date, i) => {
    const x = /** @type {{ x: number[][] }} */ (acc.get(date)).x;
    if (!x.length) return;
    const m = Math.max(1, (i && of.get(dates[i - 1])) || 1);
    const need = x.map(([t, base, gap, move, high, low]) => {
      const scale = base * m + gap;
      const r = move / (multAt(t) * expiryAt(date, t) * scale * Math.max(1, livelyOf(scale, t, high, low)));
      const c = /** @type {number[]} */ (time.get(t));
      c[0] += 1;
      if (r <= 1) c[1] += 1;
      return r;
    });
    days.push({ date, sides: /** @type {{ sides: number[] }} */ (acc.get(date)).sides, need, held: need.filter((r) => r <= 1).length / need.length });
  });
  if (days.length < 20) return { version: VERSION, available: false, reason: `Too few sessions to check the 99% range: ${days.length} (needs 20).`, model: { wild: wild.slice(-12), stretch: 1, held: null } };
  const share = (/** @type {Day[]} */ list) => {
    const n = list.reduce((s, d) => s + d.need.length, 0);
    return r2((list.reduce((s, d) => s + d.held * d.need.length, 0) / n) * 100);
  };
  const late = days.slice(-LATELY);
  const all = late.flatMap((d) => d.need).sort((a, z) => a - z);
  const stretch = Math.min(1.6, Math.max(1, all[Math.min(all.length - 1, Math.ceil(0.99 * all.length) - 1)]));
  const worst = [...days].sort((a, z) => a.held - z.held)[0];
  const held = { pct: share(days), days: days.length, latelyPct: share(late), lately: late.length, worstDay: worst.date, worstPct: r2(worst.held * 100), byTime: [...time].filter(([, c]) => c[0]).map(([t, c]) => [t, r2((c[1] / c[0]) * 100)]) };
  const touch = fitTouch(days);
  return { version: VERSION, available: true, from: days[0].date, to: days[days.length - 1].date, ...held, recent: days.slice(-40).map((d) => ({ date: d.date, held: r2(d.held * 100), n: d.need.length })), stretch: r2(stretch), touch, model: { touch, wild: wild.slice(-12), stretch: r4(stretch), held: { pct: held.pct, days: held.days, latelyPct: held.latelyPct, lately: held.lately, worstPct: held.worstPct, worstDay: held.worstDay } } };
}

module.exports = { NEED, readAt, fitTouch, touchScale, VERSION, CHECKS, TOUCH, paceAt, baseOf, reachOf, reachFrom, touchPct, wallNow, tally, score };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {import("./levelmap").SessionsOfRow} SessionsOfRow */
/** @typedef {{ date?: string, wk?: string, mo?: string, bars?: Bar[], o: number, h: number, l: number, c: number, v?: number, t?: string }} Shape */
/** @typedef {{ date: string, sides: number[], need: number[], held: number }} Day */
/** @typedef {NonNullable<ReturnType<typeof wallNow>>} WallNowOut */
/** @typedef {{ version: string, available: boolean, forSession?: string, from?: number, low?: number, high?: number, pct?: number, wild?: number, marketKnown?: boolean, stretch?: number, held?: ScoreModelHeld | null, reach?: number | null, reason?: string, expiry?: number }} WallNowResult */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<typeof score>>["model"]>["held"]>} ScoreModelHeld */
/** @typedef {{ version?: string, available?: boolean, from?: string, to?: string, pct?: number, days?: number, latelyPct?: number, lately?: number, worstDay?: string, worstPct?: number, byTime?: number[][], recent?: { date: string, held: number, n: number }[], stretch?: number, touch?: FitTouchOut | null, model?: Model, reason?: string }} ScoreResult */
/** @typedef {NonNullable<ReturnType<typeof fitTouch>>} FitTouchOut */
/** @typedef {{ touch?: FitTouchOut | null, wild: ((string | number)[])[], stretch: number, held: ScoreResult | null }} Model */
