"use strict";
// The owner's working hours for the server (8 Dec 2026): "During day time 07:45 AM IST till 03:35 PM IST don't do this
// historical download activity or any heavy computational activity related to learning … You will fetch historical data after
// market hours, let's start from 03:45 PM IST." One rule, used by the training guard, the supervisor and every module that
// downloads or learns on its own clock. A press by the owner ("you asked") is never held back by it.
//
//   HEAVY WORK   learning, training, backtests, big replays: not from 7:45 AM to 3:35 PM on an NSE trading day
//   DOWNLOADS    historical bars from Zerodha or NSE: not from 7:45 AM to 3:45 PM on an NSE trading day (the day's bars are
//                final by then)
// Days that are not trading days (weekends, NSE holidays) have no such hours.

const IST = 5.5 * 3600000;
const HEAVY_FROM = 7 * 60 + 45;
const HEAVY_TO = 15 * 60 + 35;
const DOWNLOAD_FROM = 15 * 60 + 45;

const { istDate } = require("../figures");
const istMin = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const weekday = (/** @type {string} */ date) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d >= 1 && d <= 5;
};
const clock = (/** @type {number} */ m) => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, "0")} ${m < 720 ? "AM" : "PM"}`;

let calendar = weekday; // set by the app to NSE's own calendar

/** Use NSE's calendar (date → is it a trading day?). */
function setCalendar(/** @type {((d: string) => boolean) | null} */ fn) {
  calendar = typeof fn === "function" ? fn : weekday;
}

function tradingDay(/** @type {string} */ date) {
  try {
    return Boolean(calendar(date));
  } catch (_) {
    return weekday(date);
  }
}

/** "" when heavy work may run now; otherwise why not, in plain words. */
function heavyHold(/** @type {number} */ now = Date.now()) {
  if (!tradingDay(istDate(now))) return "";
  const m = istMin(now);
  return m >= HEAVY_FROM && m < HEAVY_TO ? `market hours (${clock(HEAVY_FROM)} to ${clock(HEAVY_TO)} on a trading day) are kept for the trading desk; heavy learning waits until ${clock(HEAVY_TO)}` : "";
}

/** "" when a historical download may run now; otherwise why not. */
function downloadHold(/** @type {number} */ now = Date.now()) {
  if (!tradingDay(istDate(now))) return "";
  const m = istMin(now);
  return m >= HEAVY_FROM && m < DOWNLOAD_FROM ? `historical downloads wait until ${clock(DOWNLOAD_FROM)} on a trading day, when the day's bars are final (market hours are kept for the trading desk)` : "";
}

module.exports = { HEAVY_FROM, HEAVY_TO, setCalendar, heavyHold, downloadHold, tradingDay };
