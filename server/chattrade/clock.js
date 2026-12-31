"use strict";
// Chat Trade · the clock (docs/architecture/28-chat-trade.md, sections 5 and 7). Pure: the time is handed in.
//
//   9:15 AM ───────────── new entries ─────────────┤ entry cut-off ├ warn ├ our square-off ├ Zerodha's square-off
//                                                   └──────── exits, changes and cancels only ────────┘
//
// Zerodha's own MIS square-off comes from market/session.js (one table for the whole desk; 3:25 PM for every stock from
// 7 December 2026). The other three are minutes before it, from the owner's settings.

const { sessionFor, clockOf, OPEN_MIN } = require("../market/session");
const holidays = require("../market/nse-holidays");

const IST = 5.5 * 3600000;
const DEFAULT_TIMES = { entryCutoffMin: 15, warnMin: 10, squareOffMin: 5 };

const { istDate } = require("../figures");
const istMinute = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60;
};
/** A minute of the IST day `date` as a moment. */
const at = (/** @type {string} */ date, /** @type {number} */ min) => Date.parse(`${date}T00:00:00Z`) - IST + Math.round(min * 60000);

/**
 * Where the day stands for chat trading.
 * @param times - { entryCutoffMin, warnMin, squareOffMin }: minutes before Zerodha's square-off
 * Returns {
 *   date, tradingDay, holiday, nowClock,
 *   phase: "closed" | "before" | "open" | "exits_only" | "after",
 *   entriesOpen, exitsOpen,
 *   open, entryCutoff, warn, ourSquareOff, zerodhaSquareOff: { min, clock, at },
 *   message: one plain sentence
 * }
 */
function clockFor(/** @type {number} */ nowMs, /** @type {{ entryCutoffMin?: number, warnMin?: number, squareOffMin?: number }} */ times = {}) {
  const t = { ...DEFAULT_TIMES, ...(times || {}) };
  const date = istDate(nowMs);
  const nowMin = istMinute(nowMs);
  const tradingDay = holidays.isTradingDay(date);
  const sess = sessionFor(date, { cas: true }); // the earlier time when a stock's group is not known
  const zMin = sess.squareOffMin;
  const point = (/** @type {number} */ min) => ({ min, clock: clockOf(Math.floor(min)), at: at(date, min) });
  const cutoff = Math.max(OPEN_MIN, zMin - clamp(t.entryCutoffMin, 0, 120));
  const warn = Math.max(OPEN_MIN, zMin - clamp(t.warnMin, 0, 120));
  const ours = Math.max(OPEN_MIN, zMin - clamp(t.squareOffMin, 1, 60));
  let phase;
  if (!tradingDay) phase = "closed";
  else if (nowMin < OPEN_MIN) phase = "before";
  else if (nowMin < cutoff) phase = "open";
  else if (nowMin < zMin) phase = "exits_only";
  else phase = "after";
  const out = {
    phase,
    entriesOpen: phase === "open",
    exitsOpen: phase === "open" || phase === "exits_only",
    message: "",
    date,
    tradingDay,
    holiday: tradingDay ? "" : holidays.holidayName ? holidays.holidayName(date) || (holidays.isWeekend && holidays.isWeekend(date) ? "a weekend" : "an exchange holiday") : "a market holiday",
    nowClock: clockOf(Math.floor(nowMin)),
    open: point(OPEN_MIN),
    entryCutoff: point(cutoff),
    warn: point(warn),
    ourSquareOff: point(ours),
    zerodhaSquareOff: point(zMin),
    marketClose: point(sess.closeMin),
  };
  out.message =
    phase === "closed"
      ? `The market is closed today (${out.holiday}). Intraday chat trading is closed.`
      : phase === "before"
        ? `The market opens at ${out.open.clock}. Intraday chat trading is closed until then.`
        : phase === "open"
          ? `The market is open. New intraday entries until ${out.entryCutoff.clock}; open positions are squared off here at ${out.ourSquareOff.clock} (Zerodha's own square-off is ${out.zerodhaSquareOff.clock}).`
          : phase === "exits_only"
            ? `It is past ${out.entryCutoff.clock}: no new intraday positions today. You can still exit, change or cancel until ${out.zerodhaSquareOff.clock}.`
            : `Intraday trading is over for today (Zerodha squares off at ${out.zerodhaSquareOff.clock}). Intraday chat trading is closed.`;
  return out;
}

function clamp(/** @type {number} */ x, /** @type {number} */ lo, /** @type {number} */ hi) {
  const n = Number(x);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo;
}

module.exports = { clockFor, istDate };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {NonNullable<ReturnType<typeof clockFor>>} ClockForOut */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof clockFor>>["open"]>} ClockForOpen */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof clockFor>>["entryCutoff"]>} ClockForEntryCutoff */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof clockFor>>["warn"]>} ClockForWarn */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof clockFor>>["ourSquareOff"]>} ClockForOurSquareOff */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof clockFor>>["zerodhaSquareOff"]>} ClockForZerodhaSquareOff */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof clockFor>>["marketClose"]>} ClockForMarketClose */
