"use strict";
// The shapes the market code shares. Types only: nothing here runs.

/** One bar of an intraday chart, `t` in milliseconds. @typedef {{ t: number, o: number, h: number, l: number, c: number, v?: number }} Bar */
/** One bar whose time is text: a date for a daily bar, date and time for a shorter one. @typedef {{ t: string, o: number, h: number, l: number, c: number, v?: number }} DayBar */

module.exports = {};
