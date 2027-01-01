"use strict";
// NSE's cash-market day, by date: when continuous trading in a stock ends, and when Zerodha squares off intraday (MIS)
// positions. One table, so that every part of the desk that counts minutes to the end of the day counts to the same minute.
//
// What changed, and where it is written:
//   · Until 31 July 2026 every stock traded continuously to 3:30 PM and the closing price was a VWAP of the last half-hour.
//     The desk counted to a 3:15 PM square-off (a few minutes before the broker's own).
//   · From 3 August 2026 (SEBI's Closing Auction Session, phase 1) the stocks in the F&O list stop continuous trading at
//     3:15 PM and go into a closing auction (3:15 – 3:35 PM); every other stock trades to 3:30 PM as before.
//     Zerodha squares off intraday positions at 3:12 PM in closing-auction stocks and at 3:25 PM in the rest, and charges
//     ₹50 + GST for each order it has to square off itself.
//     Read on 20 November 2026 from Zerodha's own pages:
//       support.zerodha.com/…/articles/intraday-auto-square-off-timings
//       support.zerodha.com/…/articles/closing-auction-session
//   · From 7 December 2026 the rules change again (SEBI circular of 15 October 2026): every stock, those with a closing
//     auction included, trades continuously to 3:30 PM; the auction starts at 3:31 PM and orders can be placed until a
//     random close between 3:38 and 3:40 PM. Zerodha squares off intraday equity positions at 3:25 PM in ALL stocks (and
//     F&O at 3:26 PM). Until 4 December 2026 this row kept 3:12 PM, because Zerodha had not yet published its times.
//     Read on 4 December 2026 from Zerodha's notice of 2 December 2026:
//       zerodha.com/z-connect/general/changes-to-closing-auction-session-cas
//     (Zerodha's support article on the auction still shows the August times; the later notice is followed.)
//
// "cas" = the stock has a closing auction = it is in the F&O list. When that is not known, assume it is: the earlier time.
// Pure: no clock, no network.

const { HOURS } = require("./nse-holidays");

const IST = 5.5 * 3600 * 1000;
const OPEN_MIN = 9 * 60 + 15;
const m = (/** @type {number} */ h, /** @type {number} */ min) => h * 60 + min;

/** Oldest first. Minutes after midnight IST. */
/** @type {{ id: string, from: string, close: { cas: number, other: number }, squareOff: { cas: number, other: number }, auction: number[] | null, unconfirmed?: string }[]} */
const REGIMES = [
  { id: "vwap-close", from: "0000-01-01", close: { cas: m(15, 30), other: m(15, 30) }, squareOff: { cas: m(15, 15), other: m(15, 15) }, auction: null },
  { id: "closing-auction-1", from: "2026-08-03", close: { cas: m(15, 15), other: m(15, 30) }, squareOff: { cas: m(15, 12), other: m(15, 25) }, auction: [m(15, 15), m(15, 35)] },
  { id: "closing-auction-2", from: "2026-12-07", close: { cas: m(15, 30), other: m(15, 30) }, squareOff: { cas: m(15, 25), other: m(15, 25) }, auction: [m(15, 31), m(15, 40)] },
];

const { istDate } = require("../figures");
/** 912 → "3:12 PM" */
const clockOf = (/** @type {number} */ min) => `${((Math.floor(min / 60) + 11) % 12) + 1}:${String(min % 60).padStart(2, "0")} ${min >= 720 ? "PM" : "AM"}`;
/** A moment as its IST clock, "3:12 PM". */
const clockAt = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return clockOf(d.getUTCHours() * 60 + d.getUTCMinutes());
};

/** The rules in force on a date ("YYYY-MM-DD", IST). */
function regimeFor(/** @type {string} */ date) {
  let r = REGIMES[0];
  for (const x of REGIMES) if (String(date) >= x.from) r = x;
  return r;
}

/**
 * A stock's day on a date.
 * Returns { regime, cas, closeMin, closeSlot (5-minute slots from 9:15: 75 = 3:30 PM, 72 = 3:15 PM), squareOffMin,
 *            closeClock, squareOffClock, auction: [fromMin, toMin] | null, unconfirmed: "" | why }
 */
function sessionFor(/** @type {string} */ date, /** @type {{ cas?: boolean }} */ { cas = true } = {}) {
  const r = regimeFor(date);
  const k = cas ? "cas" : "other";
  const h = HOURS[date]; // a Muhurat session: the circular's hours, with no closing auction
  if (h && h.squareOff) {
    return { regime: "special", cas: Boolean(cas), closeMin: h.to, closeSlot: Math.round((h.to - h.from) / 5), squareOffMin: h.squareOff, closeClock: clockOf(h.to), squareOffClock: clockOf(h.squareOff), auction: null, unconfirmed: "" };
  }
  return {
    regime: r.id,
    cas: Boolean(cas),
    closeMin: r.close[k],
    closeSlot: Math.round((r.close[k] - OPEN_MIN) / 5),
    squareOffMin: r.squareOff[k],
    closeClock: clockOf(r.close[k]),
    squareOffClock: clockOf(r.squareOff[k]),
    auction: cas ? r.auction : null,
    unconfirmed: r.unconfirmed || "",
  };
}

/** The moment Zerodha squares off intraday positions on the IST day of `ms`. */
function squareOffAt(/** @type {number} */ ms, /** @type {{ cas?: boolean }} */ { cas = true } = {}) {
  const date = istDate(ms);
  return Date.parse(`${date}T00:00:00Z`) - IST + sessionFor(date, { cas }).squareOffMin * 60000;
}

/** The moment continuous trading ends on the IST day of `ms`. */
function closeAt(/** @type {number} */ ms, /** @type {{ cas?: boolean }} */ { cas = true } = {}) {
  const date = istDate(ms);
  return Date.parse(`${date}T00:00:00Z`) - IST + sessionFor(date, { cas }).closeMin * 60000;
}

/**
 * The slot after which continuous trading ends TODAY for a stock, from where it ended on its previous session (the bars
 * themselves say whether it has a closing auction) — except on the first day of new rules, when the table is used.
 * @param priorSlot  the slot after the previous session's last bar (75 when unknown)
 */
function liveCloseSlot(/** @type {number} */ priorSlot, /** @type {string} */ priorDate, /** @type {string} */ today) {
  const was = Number.isFinite(priorSlot) && priorSlot >= 60 && priorSlot <= 75 ? priorSlot : 75;
  if (!priorDate || regimeFor(priorDate).id === regimeFor(today).id) return was;
  // new rules today: a stock that closed early yesterday is a closing-auction stock; under the old rules nothing closed early
  const cas = was < 75 || regimeFor(priorDate).close.cas === regimeFor(priorDate).close.other;
  return sessionFor(today, { cas }).closeSlot;
}

/**
 * For a SIMULATED trade (a replay, a backtest, the paper robot): the minute of the day at which whatever is still open is
 * closed — the last 5-minute mark at or before the broker's square-off, so the simulation never holds a position the
 * broker would already have closed. 3:15 PM under the old rules (as these simulations always did); 3:10 PM in a
 * closing-auction stock since 3 August 2026 (square-off 3:12 PM); 3:25 PM in a stock with no auction.
 * A simulation that does not know the stock treats it as a closing-auction stock, like the exit coach.
 */
function exitMinFor(/** @type {string} */ date, /** @type {{ cas?: boolean }} */ { cas = true } = {}) {
  const sq = sessionFor(date, { cas }).squareOffMin;
  return sq - ((sq - OPEN_MIN) % 5);
}
/** …the same as a 24-hour clock, "15:10", for the simulations that compare clock strings. */
const exitHmFor = /** @param {string} date @param {{ cas?: boolean }} [opts] */ (date, opts) => {
  const x = exitMinFor(date, opts);
  return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
};
/**
 * …and the moment itself, on the IST day of `ms`.
 * @param {number} ms
 * @param {{ cas?: boolean }} [opts]
 */
function exitAt(ms, opts) {
  const date = istDate(ms);
  return Date.parse(`${date}T00:00:00Z`) - IST + exitMinFor(date, opts) * 60000;
}

/** One sentence for a prompt or a note: when intraday positions are squared off, as of a date. */
function squareOffNote(/** @type {string} */ date) {
  const a = sessionFor(date, { cas: true });
  const b = sessionFor(date, { cas: false });
  if (a.squareOffMin === b.squareOffMin) return `Intraday (MIS) positions are squared off by the broker at about ${a.squareOffClock}.`;
  return `Zerodha squares off intraday (MIS) positions at ${a.squareOffClock} in stocks that have a closing auction (every stock in the F&O list${a.closeMin !== b.closeMin ? `, whose continuous trading ends at ${a.closeClock}` : ""}) and at ${b.squareOffClock} in the rest, and charges for each order it has to close itself.`;
}

/**
 * The share of a usual day's volume traded by the end of each 5-minute slot (0 = 9:15 to 9:20): heavy at the open, thin through
 * the middle of the day, heavy again into the close. ONE curve for every "volume for this time of day" on the desk (1 Jan 2027).
 * The live call, the scanner and the Top 10 read a smooth curve (the share of the session to the power 0.8) while Stocks of the
 * Day read this one, so the same stock at the same minute had two relative volumes. On 23,325 sessions of 396 stocks (5-minute
 * bars, Oct to Dec 2026) the smooth curve expected 12 to 19% more volume than had traded from 11:15 AM to 2:45 PM, so a usual
 * afternoon read "below usual"; this one is within 8% there (within 3% once the first five minutes, which those bars lack, are
 * put at 4% of the day). The morning cannot be settled from those bars; there it is the curve Stocks of the Day already used.
 */
const CUM_SHARE = (() => {
  /** @type {number[]} */ const w = [];
  for (let s = 0; s < 75; s += 1) w.push(s < 3 ? 3.2 - s * 0.5 : s < 12 ? 1.6 : s < 60 ? 0.85 : s < 70 ? 1.2 : 2.2);
  const total = w.reduce((a, x) => a + x, 0);
  let c = 0;
  return w.map((x) => (c += x) / total);
})();
const along = (/** @type {number[]} */ curve, /** @type {number} */ part) => {
  const x = Math.min(1, part) * curve.length;
  const i = Math.floor(x);
  if (i >= curve.length) return 1;
  const lo = i > 0 ? curve[i - 1] : 0;
  return lo + (x - i) * (curve[i] - lo);
};
/**
 * Each stock's own curve (1 Jan 2027, docs/architecture/76 point 11): the share of its day's volume by the end of each 5-minute
 * slot, from the mean volume of each slot over its last 20 sessions (the forecaster's profile, market/horizon.js buildProfile).
 * On 15,825 stock-days of 396 stocks (40 sessions, each read only from the 20 before it) "the day's volume from the volume so
 * far" missed by 0.585 (log) at 9:35 AM on the one table, 0.567 on the stock's own curve and 0.556 on the two averaged; at 11:20
 * 0.340, 0.345 and 0.328. The stock's own curve alone is worse than the table from 11 AM on (twenty sessions are few for an
 * afternoon), the average of the two is the best at every hour, on 40 of 40 sessions before 10 AM. So the average is what is read.
 */
/** @type {Record<string, number[]>} */ let shares = {};
/** `vols`: the usual volume of each of the 75 slots, by symbol. Returns how many stocks have a curve of their own. */
function useShares(/** @type {Record<string, (number | null)[] | null | undefined> | null} */ vols) {
  /** @type {Record<string, number[]>} */ const next = {};
  for (const [symbol, v] of Object.entries(vols || {})) {
    if (!Array.isArray(v) || v.length !== CUM_SHARE.length || v.filter((x) => typeof x === "number" && x > 0).length < 70) continue; // a stock with holes in its day has no curve
    const total = v.reduce((/** @type {number} */ a, x) => a + (typeof x === "number" && x > 0 ? x : 0), 0);
    let c = 0;
    next[symbol] = v.map((x) => (c += typeof x === "number" && x > 0 ? x : 0) / total);
  }
  shares = next;
  return Object.keys(shares).length;
}
/**
 * How much of a usual day's volume has traded after this share of the session (0 to 1), along the curve above; for a stock with a
 * curve of its own, the average of the two.
 */
const dayShare = (/** @type {number} */ part, /** @type {string | null} */ symbol = null) => {
  if (!(part > 0)) return 0;
  const table = along(CUM_SHARE, part);
  const own = symbol ? shares[symbol] : null;
  return own ? (table + along(own, part)) / 2 : table;
};

const SETTLE_MS = 2000; // Zerodha's own candle takes a moment after the minute to hold its last trades
/**
 * Whether something read at `at` still describes the same bars at `now` (29 Dec 2026). A kept read is only good until the bar
 * that was forming in it ends: after that, "the last finished bar" would be one that is missing its own last seconds. It is read
 * again once more after the settling moment, for a read made in the very second the bar ended.
 * NSE's bars start at 9:15 IST, which falls on a whole 1, 3 and 5 minutes of the clock everywhere.
 */
function sameBar(/** @type {number} */ at, /** @type {number} */ now, /** @type {number} */ stepMs = 300000) {
  return Math.floor(at / stepMs) === Math.floor(now / stepMs) && Math.floor((at - SETTLE_MS) / stepMs) === Math.floor((now - SETTLE_MS) / stepMs);
}

/** Whether a bar that ended at `end` has settled: a forecast from it is only kept, and later scored, once it has. */
const settled = (/** @type {number} */ end, /** @type {number} */ now) => now - end >= SETTLE_MS;

module.exports = {
  sameBar,
  settled, dayShare, useShares, CUM_SHARE, OPEN_MIN, sessionFor, squareOffAt, closeAt, liveCloseSlot, exitMinFor, exitHmFor, exitAt, squareOffNote, clockOf, clockAt };
