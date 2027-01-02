"use strict";
// The record behind "Day's trades" (2 January 2027): what was traded each day, on each account — docs/architecture/84-days-trades.md.
//
// Zerodha gives the trades of the running day only, and the circuit levels of the moment. So both are kept the same day: every few minutes
// while the market is open, once more when the session is over, and whenever the page is read. No page has to be open.
//
//   KEPT     trading/day-trades/<month>.json, under each account's own names: the fills, both circuit levels, the square-off time
//   ADDED    a fill once seen stays. A failed read, an empty answer or a shorter one never takes anything away
//   EARLIER  a day without a record is read from the Journal's fills. Its circuit levels and square-off time were not kept: null, never a guess
//
// It reads Zerodha and writes its own record. It sends, changes and cancels no order. No AI.

const { TradingError } = require("./trading/service");
const { fromKite } = require("./trading/journal");
const { rowsOf, countsOf, fillOf, markOf, keyOf, CASH } = require("./trading/daytrades");
const { hoursOf, holidayName, isWeekend, isTradingDay, nextTradingDay, prevTradingDay } = require("./market/nse-holidays");
const { clockOf } = require("./market/session");

const IST = 5.5 * 3600 * 1000;
const EVERY = 5 * 60000; // between two reads while the market is open
const AFTER = 15; // minutes after the session: the last square-off and the closing auction are through
const BAND_MS = 55000; // the circuit levels are asked for again after this long
const INDEX = "trading/day-trades/days.json"; // { date: fills in shares }
const monthOf = (/** @type {string} */ date) => `trading/day-trades/${date.slice(0, 7)}.json`;
const dayOf = (/** @type {number} */ ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minuteOf = (/** @type {number} */ ms) => Math.floor(((ms + IST) % 86400000) / 60000);
const level = (/** @type {unknown} */ x) => (typeof x === "number" && x > 0 ? x : null);

/** One account's record. */
class DayBook {
  constructor(/** @type {{ trading: Trading, now: () => number }} */ { trading, now }) {
    this.trading = trading;
    this.docs = trading.docs;
    this.now = now;
    this.readAt = 0;
    this.finalDay = ""; // the day whose last read, after the session, is done
    /** @type {{ key: string, at: number, quotes: Record<string, any> }} */ this._band = { key: "", at: 0, quotes: {} };
    /** @type {{ ver: number, days: Set<string> } | null} */ this._jdays = null;
  }

  connected() {
    return Boolean(this.trading.market.kiteAuth());
  }

  /* ------------------------------------------------------------------------------------------- the record */
  /** @returns {DayRecord | null} */
  _kept(/** @type {string} */ date) {
    return (this.docs.read(monthOf(date), null) || {})[date] || null;
  }
  _keep(/** @type {string} */ date, /** @type {Omit<DayRecord, "savedAt">} */ rec) {
    const month = this.docs.read(monthOf(date), null) || {};
    const { savedAt = "", ...was } = month[date] || {};
    if (savedAt && JSON.stringify(was) === JSON.stringify(rec)) return month[date];
    const next = { ...rec, savedAt: new Date(this.now()).toISOString() };
    this.docs.write(monthOf(date), { ...month, [date]: next });
    const days = this.docs.read(INDEX, null) || {};
    const n = rec.fills.filter((f) => CASH.has(f.exchange)).length;
    if (n && days[date] !== n) this.docs.write(INDEX, { ...days, [date]: n });
    return next;
  }
  /** Every day with a trade on record here or in the Journal, oldest first. */
  days() {
    const j = this.trading.journal;
    if (!this._jdays || this._jdays.ver !== j._ver) this._jdays = { ver: j._ver, days: new Set(j.fillDays()) };
    return [...new Set([...Object.keys(this.docs.read(INDEX, null) || {}), ...this._jdays.days])].sort();
  }

  /** The circuit levels of the day, for the stocks traded on NSE. Asked for at most once a minute; what is not answered is left out. */
  async _bands(/** @type {string[]} */ symbols) {
    const key = [...symbols].sort().join(",");
    if (!key) return {};
    if (this._band.key !== key || this.now() - this._band.at >= BAND_MS) {
      try {
        const r = /** @type {{ quotes?: Record<string, any> }} */ (await this.trading.market.quotes(symbols));
        this._band = { key, at: this.now(), quotes: (r && r.quotes) || {} };
      } catch (_) {
        return {}; // what was kept of them stays
      }
    }
    return this._band.quotes;
  }

  /** Reads the running day from Zerodha and keeps it. Throws when the trades could not be read; the record then stays as it was. */
  async capture() {
    const now = this.now();
    const date = dayOf(now);
    const [trades, positions] = await Promise.all([this.trading.trades(), this.trading.positions().catch(() => null)]);
    const seen = /** @type {DayFill[]} */ ((Array.isArray(trades) ? trades : []).map((t) => fillOf(t, fromKite)).filter((f) => f && dayOf(f.at) === date));
    const before = this._kept(date);
    const quotes = await this._bands([...new Set([...seen, ...((before && before.fills) || [])].filter((f) => f.exchange === "NSE").map((f) => f.symbol))]);
    // read only now: nothing waits between here and the write, so two reads at once cannot undo each other
    const was = this._kept(date);
    const ids = new Set(seen.map((f) => f.id));
    const fills = [...seen, ...((was && was.fills) || []).filter((/** @type {DayFill} */ f) => !ids.has(f.id))].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
    if (fills.length) {
      const held = { ...((was && was.held) || {}) };
      const here = new Set(fills.map(markOf));
      for (const p of (positions && positions.net) || []) if (CASH.has(p.exchange) && here.has(markOf(p))) held[keyOf(p)] = p.quantity;
      const marks = { ...((was && was.marks) || {}) };
      for (const f of fills.filter((x) => CASH.has(x.exchange))) {
        const k = markOf(f);
        const q = f.exchange === "NSE" ? quotes[f.symbol] : null;
        const old = marks[k] || { lower: null, upper: null, squareOff: null };
        marks[k] = { lower: (q && level(q.lowerCircuit)) || old.lower, upper: (q && level(q.upperCircuit)) || old.upper, squareOff: clockOf(this.trading.squareOffMinOf(f.symbol)) };
      }
      this._keep(date, { v: 1, fills, held, marks });
    }
    this.readAt = now;
    const h = hoursOf(date);
    if (h && minuteOf(now) >= h.to + AFTER) this.finalDay = date;
  }

  /** Is a read owed now? During the session every five minutes, and once when it is over (also when the login comes later that evening). */
  owed() {
    const now = this.now();
    const date = dayOf(now);
    const h = hoursOf(date);
    if (!h || minuteOf(now) < h.from || !this.connected()) return false;
    return minuteOf(now) < h.to + AFTER ? now - this.readAt >= EVERY : this.finalDay !== date;
  }

  /* ------------------------------------------------------------------------------------------- the page */
  /** One day's list. @param [asked] "YYYY-MM-DD"; today without one */
  async view(asked = "") {
    const today = dayOf(this.now());
    const date = asked || today;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date || date < "2000-01-01") throw new TradingError("Pick a valid date.");
    if (date > today) throw new TradingError("That day has not come yet.");
    const connected = this.connected();
    let error = "";
    if (date === today && connected) {
      try {
        await this.capture();
      } catch (err) {
        error = err instanceof TradingError ? err.message : "Zerodha did not answer just now. The last saved list is shown.";
      }
    }
    const kept = this._kept(date);
    const shares = (/** @type {DayFill[]} */ l) => l.reduce((a, f) => a + f.qty, 0);
    const journal = date === today && connected && !error ? [] : this.trading.journal.fillsOn(date);
    // the server was off for a part of that day and a Console file filled the Journal since: the fuller of the two, with what was kept beside it
    const fuller = journal.length > 0 && (!kept || shares(journal) > shares(kept.fills));
    const fills = fuller ? journal.map((f) => ({ ...f, product: f.product || productIn(kept, f) })) : kept ? kept.fills : [];
    const rows = rowsOf({ fills, marks: kept ? kept.marks : {}, held: kept && !fuller ? kept.held : {} });
    const days = this.days();
    const before = days.filter((d) => d < date);
    return {
      date,
      today,
      live: date === today && connected && !error,
      connected,
      error,
      closed: isTradingDay(date) ? "" : holidayName(date) || (isWeekend(date) ? "Weekend" : "Market holiday"),
      savedAt: kept ? kept.savedAt : null,
      source: !rows.length ? "none" : fuller ? "journal" : "record",
      counts: countsOf(rows),
      rows,
      others: fills.filter((f) => !CASH.has(f.exchange)).length, // futures, options, commodities: not stocks, so not on this list
      first: days[0] || null,
      last: before[before.length - 1] || null, // the day with trades before this one
      prev: prevTradingDay(date),
      next: date < today ? (nextTradingDay(date) < today ? nextTradingDay(date) : today) : null,
    };
  }
}

/** The product the day's own record has for a stock, when it has one only. */
function productIn(/** @type {DayRecord | null} */ kept, /** @type {DayFill} */ f) {
  const all = new Set((kept ? kept.fills : []).filter((x) => markOf(x) === markOf(f)).map((x) => x.product));
  return all.size === 1 ? [...all][0] : "";
}

/** All accounts: the duty that keeps the running day, and the book of whoever asks. */
class DayTrades {
  constructor(/** @type {{ services: () => Trading[], now?: () => number, log?: import("./types/http").Log }} */ { services, now = () => Date.now(), log = console }) {
    this.services = services;
    this.now = now;
    this.log = log;
    /** @type {WeakMap<Trading, DayBook>} */ this._books = new WeakMap();
  }
  of(/** @type {Trading} */ trading) {
    let b = this._books.get(trading);
    if (!b) this._books.set(trading, (b = new DayBook({ trading, now: this.now })));
    return b;
  }
  _owed() {
    return this.services().map((t) => this.of(t)).filter((b) => b.owed());
  }
  due() {
    const n = this._owed().length;
    return n ? `the day's trades of ${n} account${n === 1 ? "" : "s"} to be read` : "";
  }
  async run() {
    let read = 0;
    for (const b of this._owed()) {
      try {
        await b.capture();
        read += 1;
      } catch (err) {
        b.readAt = this.now(); // asked again at the next turn, never at once
        this.log.error(`[day-trades] not read: ${err && err.message ? err.message : err}`);
      }
    }
    return { read };
  }
}

module.exports = { DayTrades, DayBook };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./trading/service").TradingService>} Trading */
/** @typedef {import("./trading/daytrades").DayFill} DayFill */
/** @typedef {{ v: number, fills: DayFill[], held: Record<string, number>, marks: Record<string, import("./trading/daytrades").Mark>, savedAt: string }} DayRecord */
