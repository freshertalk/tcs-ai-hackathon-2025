"use strict";
// Splits, bonuses and other price adjustments in the stored 5-minute bars (30 Dec 2026).
//
//   WHY     Zerodha adjusts its history for a split or a bonus when it is READ. Bars stored before the event stay on the old scale,
//           and a top-up brought bars on the new one: a 1:5 split sat in the store as a fall of 80% in one night, and every average,
//           "yesterday's close" and trend across it was wrong for a year
//   HOW     a top-up always reads some sessions again. Where the stored and the fresh copy of the SAME bar differ by one steady
//           factor, the older bars are on another scale: they are multiplied by it (volume divided). A real fall of 20% is the same
//           in both copies, so nothing is touched
//   THEN    the stock is also marked to be read again from the start, a few a day, so that the exchange's own figures replace ours
//   BROKEN  a bar with a price of nothing, or a move of a fifth of the price inside five minutes, is a fault in the record and not a trade
//           anyone could have had (31 Dec 2026: one such session was −51% on the learned ranking's paper record, more than all its other
//           924 sessions together). The learners are not given that bar, or that session
//   JUMPS   a night's move over 25% that no overlap explains is listed, so that a learner can leave that session out
//
// Pure: no clock, no network, no database.

const IST = 19800000;
const DAY = 86400000;
const MIN_PAIRS = 5; // overlapping bars it takes to prove a factor
const SMALL = 0.01; // under 1% (an ordinary dividend, rounding) nothing is touched
const STEADY = 0.015; // a pair this near the middle one belongs to the same factor (low prices are rounded coarsely)
const CLOSE_OFF = 0.03; // against a daily close: that is an average of the last half-hour, so it differs a little from the last bar
const JUMP = 0.25;
const IN_DAY = 0.2; // between two 5-minute prices: the exchange's price bands stop a stock long before that
const NIGHT = 3 * 3600000; // bars this far apart belong to two sessions
const dayNo = (/** @type {number} */ ms) => Math.floor((ms + IST) / DAY);
const dateOfNo = (/** @type {number} */ n) => new Date(n * DAY).toISOString().slice(0, 10);
const median = (/** @type {number[]} */ list) => list.slice().sort((a, b) => a - b)[Math.floor((list.length - 1) / 2)];

/**
 * The stored copy against a fresh download, over the bars both hold. The oldest session they share decides: everything stored
 * before it is on that session's scale. (Zerodha sometimes adjusts a day or two late: then only the older sessions differ.)
 * Returns { pairs, ratio (1 = the same scale), until (ms: the last stored bar on the old scale), unsure } unsure: they differ, but not by one factor
 * @returns {ScaleOfResult}
 */
function scaleOf(/** @type {Bar[]} */ old, /** @type {Bar[]} */ fresh) {
  /** @type {Map<number, number>} */ const was = new Map();
  for (const b of old) was.set(b.t, b.c);
  /** @type {{ t: number, q: number }[]} */ const pairs = [];
  for (const b of fresh) {
    const c = was.get(b.t);
    if (/** @type {number} */ (c) > 0 && b.c > 0) pairs.push({ t: b.t, q: b.c / /** @type {number} */ (c) });
  }
  const none = { pairs: pairs.length, ratio: 1, until: 0, unsure: false };
  if (pairs.length < MIN_PAIRS) return none;
  pairs.sort((a, b) => a.t - b.t);
  const first = dayNo(pairs[0].t);
  let head = pairs.filter((p) => dayNo(p.t) === first);
  if (head.length < MIN_PAIRS) head = pairs.slice(0, MIN_PAIRS);
  const ratio = median(head.map((p) => p.q));
  if (Math.abs(ratio - 1) <= SMALL) return none;
  const near = (/** @type {number} */ q) => Math.abs(q / ratio - 1) <= STEADY;
  if (head.filter((p) => near(p.q)).length < head.length * 0.9) return { ...none, unsure: true };
  let until = pairs[0].t;
  for (const p of pairs) if (Math.abs(p.q - ratio) < Math.abs(p.q - 1)) until = p.t;
  return { pairs: pairs.length, ratio, until, unsure: false };
}

const lift = (/** @type {Bar} */ b, /** @type {number} */ ratio) => ({ t: b.t, o: b.o * ratio, h: b.h * ratio, l: b.l * ratio, c: b.c * ratio, v: Math.round((b.v || 0) / ratio) });
/** The bars up to `until` on another scale: prices × ratio, volume ÷ ratio. */
function rescale(/** @type {Bar[]} */ bars, /** @type {number} */ ratio, /** @type {number} */ until = Infinity) {
  return bars.map((b) => (b.t > until ? b : lift(b, ratio)));
}

/** Older bars on the scale of a newer store that overlaps them (the same list when they agree). */
function onScaleOf(/** @type {Bar[]} */ older, /** @type {Bar[]} */ newer) {
  const s = scaleOf(older, newer);
  return s.ratio === 1 ? older : rescale(older, s.ratio, s.until);
}

/**
 * The stored bars on the scale of a fresh download, ready to be merged with it.
 * @param dayClose  async (date) → the exchange's close of that day as Zerodha gives it NOW; asked only when the two share no bars
 * Returns { bars, ratio, again } again: why the stock should be read from the start again, or ""
 */
async function align(/** @type {Bar[]} */ old, /** @type {Bar[]} */ fresh, /** @type {{ dayClose?: ((date: string) => number | null | undefined | Promise<number | null | undefined>) | null }} */ { dayClose = null } = {}) {
  if (!old.length || !fresh.length) return { bars: old, ratio: 1, again: "" };
  const s = scaleOf(old, fresh);
  if (s.unsure) return { bars: old, ratio: 1, again: "the stored bars and a fresh copy of them differ" };
  if (s.ratio !== 1) return { bars: rescale(old, s.ratio, s.until), ratio: s.ratio, again: "a split, bonus or other adjustment" };
  const last = old[old.length - 1];
  if (s.pairs >= MIN_PAIRS || !dayClose || fresh[0].t <= last.t) return { bars: old, ratio: 1, again: "" };
  const close = /** @type {number} */ (await dayClose(dateOfNo(dayNo(last.t)))); // nothing read fails the test below
  const whole = ((last.t + IST) % DAY) / 60000 >= 15 * 60 + 15; // the stored day reaches its last quarter of an hour
  if (!(close > 0) || Math.abs(close / last.c - 1) <= CLOSE_OFF) return { bars: old, ratio: 1, again: "" };
  if (!whole) return { bars: old, ratio: 1, again: "the stored bars and the daily close differ" };
  return { bars: rescale(old, close / last.c), ratio: close / last.c, again: "a split, bonus or other adjustment" };
}

/** The nights with a move over 25% from the last bar of one session to the first of the next: [{ date, pct }], oldest first. */
function jumpsOf(/** @type {Bar[]} */ bars, /** @type {number} */ limit = JUMP) {
  /** @type {{ date: string, pct: number }[]} */ const out = [];
  for (let i = 1; i < bars.length; i += 1) {
    if (bars[i].t - bars[i - 1].t < NIGHT) continue;
    const move = bars[i - 1].c > 0 ? bars[i].o / bars[i - 1].c - 1 : 0;
    if (Math.abs(move) > limit) out.push({ date: dateOfNo(dayNo(bars[i].t)), pct: Math.round(move * 1000) / 10 });
  }
  return out;
}

/**
 * What is broken in a stock's bars: { zero: bars with a price that is not above nothing, days: day numbers with a move over a fifth between
 * two prices five minutes apart }.
 */
function brokenOf(/** @type {Bar[]} */ bars, /** @type {number} */ limit = IN_DAY) {
  /** @type {Set<number>} */ const days = new Set();
  let zero = 0;
  let a = null;
  for (const b of bars) {
    if (!(b.o > 0 && b.h > 0 && b.l > 0 && b.c > 0)) {
      zero += 1;
      continue;
    }
    const far = b.h / Math.max(b.o, b.c) - 1 > limit || 1 - b.l / Math.min(b.o, b.c) > limit || Math.abs(b.c / b.o - 1) > limit;
    if (far || (a && b.t - a.t < NIGHT && Math.abs(b.o / a.c - 1) > limit)) days.add(dayNo(b.t));
    a = b;
  }
  return { zero, days };
}

/** The bars without the broken ones (the same list when none is). */
function sound(/** @type {Bar[]} */ bars) {
  const { zero, days } = brokenOf(bars);
  return zero || days.size ? bars.filter((b) => b.o > 0 && b.h > 0 && b.l > 0 && b.c > 0 && !days.has(dayNo(b.t))) : bars;
}

/** The dates of the broken sessions and of the bars with no price, for the record: ["2024-06-04", …]. */
function oddDates(/** @type {Bar[]} */ bars) {
  const { zero, days } = brokenOf(bars);
  const all = new Set(days);
  if (zero) for (const b of bars) if (!(b.o > 0 && b.h > 0 && b.l > 0 && b.c > 0)) all.add(dayNo(b.t));
  return [...all].sort((x, y) => x - y).map(dateOfNo);
}

/**
 * For a learner: the bars with nothing broken in them (sound), and no unexplained jump left between two sessions. The older side is
 * put on the newer one's level, so the night counts as no move and no average or trend runs across it. The same list when there is none.
 */
function levelled(/** @type {Bar[]} */ raw, /** @type {number} */ limit = JUMP) {
  const bars = sound(raw);
  let out = bars;
  let k = 1;
  for (let i = bars.length - 1; i > 0; i -= 1) {
    if (k !== 1) out[i] = lift(bars[i], k);
    const [a, b] = [bars[i - 1], bars[i]];
    if (b.t - a.t < NIGHT || !(a.c > 0) || Math.abs(b.o / a.c - 1) <= limit) continue;
    if (out === bars) out = bars.slice();
    k *= b.o / a.c;
  }
  if (k !== 1) out[0] = lift(bars[0], k);
  return out;
}

/**
 * What a record keeps about its scale after a save. A jump found for the first time asks for one full read; one that is still there
 * after it (`read`) is Zerodha's own figure and is not asked about again.
 * @param prev  the record before    @param full  this was a full read
 */
function noteOf(/** @type {Prev | null} */ prev, /** @type {Bar[]} */ bars, /** @type {{ again?: string, ratio?: number, full?: boolean, today: string }} */ { again = "", ratio = 1, full = false, today }) {
  const seen = new Set(((prev && prev.jumps) || []).filter((/** @type {{ date: string, pct: number, read: boolean }} */ j) => j.read).map((/** @type {{ date: string, pct: number, read: boolean }} */ j) => j.date));
  const jumps = jumpsOf(bars).map((/** @type {{ date: string, pct: number }} */ j) => ({ ...j, read: full || seen.has(j.date) }));
  const why = again && !full ? again : jumps.some((/** @type {{ date: string, pct: number, read: boolean }} */ j) => !j.read) ? "a jump over 25% in one night" : full ? "" : (prev && prev.again) || "";
  /** @type {{ jumps: typeof jumps, again?: string, adjusted?: { on: string, ratio: number }, fullOn?: string }} */
  const out = { jumps };
  if (why) out.again = why;
  if (ratio !== 1) out.adjusted = { on: today, ratio: Math.round(ratio * 1e5) / 1e5 };
  else if (prev && prev.adjusted) out.adjusted = prev.adjusted;
  if (full) out.fullOn = today;
  else if (prev && prev.fullOn) out.fullOn = prev.fullOn;
  return out;
}

module.exports = { scaleOf, onScaleOf, align, jumpsOf, levelled, sound, oddDates, noteOf, JUMP };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {{ symbol: string, n: number, from: string, to: string, z: string, sessions: number, asOf: string, shallow: boolean, at: string, jumps?: { date: string, pct: number, read: boolean }[], fullOn?: string, id?: string, again?: string, adjusted?: { on: string, ratio: number } }} Prev */
/** @typedef {{ pairs: number, ratio: number, until: number, unsure: boolean }} ScaleOfResult */
