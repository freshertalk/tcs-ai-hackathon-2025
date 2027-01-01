"use strict";
// The whole NSE cash market, for the screener.
//
// To say what a stock's RSI is "right now" for every stock at once, two things
// are needed: each stock's recent daily closes, and its price this moment.
//
//   • Closes: downloaded once from Zerodha (one request per stock, about a year of
//     daily bars) and kept in one compact file. That first download takes several
//     minutes for ~2,000 stocks because the API allows three requests a second.
//   • After that it rolls forward by itself: every quote carries the previous
//     session's close, so one batch of quotes brings every series up to date with
//     no further downloads.
//   • Price now: a batch quote for the whole list (500 stocks per request).
//
// A series that no longer agrees with the exchange (a split or bonus re-bases
// every past price) is left out of the results and downloaded again in the
// background, rather than shown with a wrong RSI.

const fs = require("fs");
const path = require("path");
const I = require("./indicators");
const { sectorOf } = require("./sectors");
const NH = require("./nse-holidays");
const { dayShare } = require("./session");
const { istMin } = require("./istclock");

const { num, r2, r1, istDate } = require("../figures");
const IST = 5.5 * 3600 * 1000;
const DAY = 86400000;
const KEEP = 260; // closes kept per stock: about a year
const HISTORY_DAYS = 420; // calendar days asked for → roughly 285 sessions
const BATCH = 400; // instruments per quote request: the API allows 500, this keeps the request line comfortably short
const MAX_ROWS = 600;
const ORB_READ = 40; // stocks whose 5-minute bars one scan may read for the opening range: the most traded of those that passed the rest

// "-BE", "-SM", "-GS", "-N1" … are other series, bonds and gilts; "BAJAJ-AUTO" is a company.
const OTHER_SERIES = /-[A-Z0-9]{2}$/;
const isFund = (/** @type {string} */ symbol, /** @type {string} */ name) => /ETF|BEES$|^LIQUID/i.test(symbol) || /\bETF\b|EXCHANGE TRADED|\bBEES\b|\bLIQUID\b/i.test(name || "");

/** Which instruments are in the screener: NSE cash equities, main series only. */
function membersOf(/** @type {Instrument[]} */ instruments) {
  return instruments
    .filter((it) => it.k === "EQ" && it.s && !OTHER_SERIES.test(it.s))
    .map((it) => ({ s: it.s, n: it.n || "", t: it.t, fund: isFund(it.s, it.n) }));
}

/**
 * The trading calendar around "now", read from the Nifty's own daily bars.
 *   d0     the session the quotes' "previous close" belongs to
 *   before the session before that
 *   after  true when a session after d0 has begun (so a live price is a new session's price)
 * The Nifty quote's previous close is matched to a bar by value; that is what tells
 * a pre-open morning (previous close = yesterday, nothing traded yet) from a trading day.
 * @param {DayBar[]} candles
 * @param {NiftyQuote | undefined} niftyQuote
 * @param {string} today
 */
function calendarFrom(candles, niftyQuote, today) {
  const dates = candles.map((c) => c.t);
  let i = -1;
  if (niftyQuote && num(niftyQuote.prevClose) && niftyQuote.prevClose > 0) {
    for (let k = candles.length - 1; k >= Math.max(0, candles.length - 6); k -= 1) {
      if (candles[k].t >= today) continue; // today's forming bar is never the "previous close"
      if (Math.abs(candles[k].c / niftyQuote.prevClose - 1) < 0.0002) {
        i = k;
        break;
      }
    }
  }
  if (i < 0) i = dates[dates.length - 1] === today ? dates.length - 2 : dates.length - 1;
  if (i < 1) return null;
  return { d0: dates[i], before: dates[i - 1], after: i < dates.length - 1, dates: dates.slice(-40) };
}

/**
 * The session the figures are of: the last one begun, or d0 while none has begun since (1 Jan 2027: on a Saturday, or after the close,
 * the board named the day itself and the screener the day before the last session, and called the prices "today's live").
 */
function figuresOf(/** @type {CalendarFromOut} */ cal, /** @type {number} */ now) {
  if (!cal.after) return cal.d0;
  const today = istDate(now);
  const t = new Date(now + IST);
  return NH.isTradingDay(today) && t.getUTCHours() * 60 + t.getUTCMinutes() >= 555 ? today : NH.prevTradingDay(today);
}

/**
 * Bring one stored series to "the close of d0", and say whether the live price is a new bar.
 * @param rec - { d: date of the last stored close, c: [closes] }
 * @param q - { last, prevClose, time }
 * Returns { base, live, rolled } or { stale: reason }
 * @returns {ResolveSeriesResult}
 */
function resolveSeries(/** @type {PackOut} */ rec, /** @type {NiftyQuote} */ q, /** @type {CalendarFromOut} */ cal) {
  let base = rec.c;
  let d = rec.d;
  let rolled = false;
  if (!Array.isArray(base) || base.length < 2 || !d) return { stale: "empty" };

  // bars stored for sessions after d0 (downloaded while today's bar was still forming): the live price replaces them
  if (d > cal.d0) {
    const extra = cal.dates.filter((x) => x > cal.d0 && x <= d).length || 1;
    base = base.slice(0, -extra);
    d = cal.d0;
    if (base.length < 2) return { stale: "empty" };
  }
  const lastClose = base[base.length - 1];
  const prev = num(q.prevClose) && q.prevClose > 0 ? q.prevClose : null;

  if (d === cal.d0) {
    // the stored close for d0 and the exchange's previous close are the same number, unless prices were re-based
    if (prev && Math.abs(lastClose / prev - 1) > 0.03) return { stale: "rebased" };
  } else if (d === cal.before) {
    if (!prev) return { stale: "no-previous-close" };
    // no stock moves more than its 20% band in a session: a bigger jump is a split, a bonus or a demerger
    if (Math.abs(prev / lastClose - 1) > 0.22) return { stale: "rebased" };
    base = [...base, prev];
    rolled = true;
  } else return { stale: "old" };

  const traded = q.time ? String(q.time).slice(0, 10) > cal.d0 : cal.after;
  return { base, live: Boolean(traded), rolled };
}

/**
 * RSI now (with the live price as the newest bar) and at the previous close.
 * @returns {{ now: number, prev: number | null } | null}
 */
function rsiNow(/** @type {number[]} */ base, /** @type {number} */ last, /** @type {boolean} */ live, /** @type {number} */ period) {
  const series = live ? [...base, last] : base;
  if (series.length <= period + 1) return null;
  const arr = I.rsi(series, period);
  const now = arr[arr.length - 1];
  const prev = live ? arr[arr.length - 2] : null;
  return num(now) ? { now, prev: num(prev) ? prev : null } : null;
}

/** The last session whose daily bar is finished: today from 4 PM on a trading day, else the trading day before. */
function lastFinished(/** @type {number} */ now) {
  const today = istDate(now);
  const t = new Date(now + IST);
  return NH.isTradingDay(today) && t.getUTCHours() >= 16 ? today : NH.prevTradingDay(today);
}

class Universe {
  /** @param market the MarketService: instruments, quotes, history and the clock all come from it */
  constructor(/** @type {{ dir: string, market: MarketService }} */ { dir, market }) {
    this.file = path.join(dir, "universe.json");
    this.market = market;
    this.data = null;
    /** @type {JobState} */ this.job = { running: false, done: 0, total: 0, failed: 0, error: "", startedAt: null, finishedAt: null };
    this._quotes = null;
    this._healing = false;
  }

  _load() {
    if (this.data) return this.data;
    try {
      const d = JSON.parse(fs.readFileSync(this.file, "utf8"));
      this.data = d && d.symbols ? d : null;
    } catch (_) {
      this.data = null;
    }
    if (!this.data) this.data = { version: 1, syncedAt: null, symbols: {} };
    return this.data;
  }

  _save() {
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this._load()));
    fs.renameSync(tmp, this.file);
  }

  status() {
    const d = this._load();
    const recs = Object.values(d.symbols);
    // the date most series end on
    /** @type {Map<string, number>} */ const counts = new Map();
    recs.forEach((r) => counts.set(r.d, (counts.get(r.d) || 0) + 1));
    const through = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    const j = this.job;
    const perItem = j.running && j.done > 5 ? (this.market.now() - Date.parse(/** @type {string} */ (j.startedAt))) / j.done : 400;
    return {
      ready: recs.length > 0,
      symbols: recs.length,
      funds: recs.filter((r) => r.fund).length,
      syncedAt: d.syncedAt,
      through: through ? through[0] : null,
      wanted: lastFinished(this.market.now()), // the last finished session: where the closes should end
      last: d.last || null, // the last download, whichever way it ended: { at, read, unread, error }
      job: { running: j.running, done: j.done, total: j.total, failed: j.failed, error: j.error, startedAt: j.startedAt, finishedAt: j.finishedAt, etaSeconds: j.running ? Math.round(((j.total - j.done) * perItem) / 1000) : 0 },
    };
  }

  async _history(/** @type {number} */ token) {
    const now = this.market.now();
    // a rate-limit answer is retried after a pause; anything else is the caller's to handle
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.market._call((k) => k.historical(token, "day", new Date(now - HISTORY_DAYS * DAY), new Date(now)));
      } catch (err) {
        if (err && err.status === 429 && attempt < 3) await new Promise((r) => setTimeout(r, /** @type {any} set by tests */ (this.market).universePauseMs || 2500));
        else throw err;
      }
    }
  }

  /** @returns what is stored of a stock; null when it has too few finished bars for an RSI */
  _pack(/** @type {DayBar[]} */ all, /** @type {Shape} */ m, /** @type {string} */ today) {
    // 30 Dec 2026: only finished bars. A download made while the market traded stored today's bar as it stood (and skipped the stock
    // for the rest of that day), so the next morning a midday price was "yesterday's close".
    const upTo = lastFinished(this.market.now());
    const candles = all.filter((c) => c.t <= upTo);
    if (candles.length < 20) return null;
    const tail = candles.slice(-KEEP);
    const last20 = candles.slice(-20);
    const turnover = last20.reduce((s, c) => s + c.c * (c.v || 0), 0) / last20.length / 1e7;
    return { n: m.n, d: tail[tail.length - 1].t, c: tail.map((c) => r2(c.c)), to: r2(turnover), fund: m.fund || undefined, at: today };
  }

  /**
   * Only the stocks the screener covers, when the market service sets a list: every stock in any
   * index the board offers (the Nifty 500 and the sector indices) — so the RSI search over the
   * Nifty 500 and every board row have their history.
   */
  _scope(/** @type {Shape[]} */ members) {
    const set = this.market.indexList ? this.market.indexList.allSymbols() : null;
    return set ? members.filter((m) => set.has(m.s)) : members;
  }

  /** Start (or report) the background download. It resumes where an interrupted run stopped. */
  start(/** @type {{ force?: boolean }} */ { force = false } = {}) {
    if (this.job.running) return this.status();
    if (this.market.mode() !== "kite") throw Object.assign(new Error("Connect Zerodha first: the stock list and prices come from it."), { code: "not_connected", status: 409 });
    this.job = { running: true, done: 0, total: 0, failed: 0, error: "", startedAt: new Date(this.market.now()).toISOString(), finishedAt: null, stop: false };
    this._run(force).catch((err) => {
      this.job.running = false;
      this.job.error = err && err.message ? err.message : "The download stopped.";
      this.job.finishedAt = new Date(this.market.now()).toISOString();
    });
    return this.status();
  }

  stop() {
    if (this.job.running) this.job.stop = true;
    return this.status();
  }

  async _run(/** @type {boolean} */ force) {
    const d = this._load();
    const members = this._scope(membersOf(await this.market.instruments()));
    const job = this.job;
    job.total = members.length;
    const today = istDate(this.market.now());
    const upTo = lastFinished(this.market.now());
    let streak = 0; // requests that failed one after another
    let unread = 0; // stocks Zerodha did not answer for
    let read = 0;
    const note = (/** @type {string} */ error = "") => (d.last = { at: new Date(this.market.now()).toISOString(), read, unread, error });
    for (const m of members) {
      if (job.stop) break;
      const have = d.symbols[m.s];
      // its closes already end on the last finished session: nothing to do (this is what lets an interrupted run resume)
      if (!(have && have.d === upTo && !force)) {
        try {
          const candles = await this._history(m.t);
          streak = 0;
          read += 1;
          const rec = this._pack(candles, m, today);
          if (rec) d.symbols[m.s] = rec;
          else {
            delete d.symbols[m.s]; // too new to have an RSI
            job.failed += 1;
          }
        } catch (err) {
          if (err && (err.code === "not_connected" || err.tokenExpired)) throw new Error("The Kite session ended before the download finished. Log in to Kite and start it again — it carries on from where it stopped.");
          job.failed += 1;
          unread += 1;
          streak += 1;
          if (streak >= 15) {
            note("Zerodha stopped answering");
            this._save();
            throw new Error("Zerodha stopped answering (15 requests failed in a row). Try again in a few minutes — it carries on from where it stopped.");
          }
        }
      }
      job.done += 1;
      if (job.done % 150 === 0) this._save();
    }
    if (!job.stop) {
      // listings that have left the exchange leave the screener
      const keep = new Set(members.map((m) => m.s));
      for (const s of Object.keys(d.symbols)) if (!keep.has(s)) delete d.symbols[s];
      // 30 Dec 2026: "synced" only when nearly every stock was read; a run most stocks failed in used to count as done for a day
      if (unread <= members.length * 0.1) d.syncedAt = new Date(this.market.now()).toISOString();
      else job.error = `${unread} of ${members.length} stocks could not be read; it is tried again by itself.`;
      note(job.error);
    }
    this._save();
    job.running = false;
    job.finishedAt = new Date(this.market.now()).toISOString();
  }

  /** Quotes for a list of stocks (plus the Nifty and any extra names), in batches, shared for 20 seconds per list. */
  async _liveQuotes(/** @type {string[]} */ symbols, /** @type {unknown[]} */ extra = []) {
    const now = this.market.now();
    const keys = [...new Set(["NSE:NIFTY 50", ...extra.map((s) => `NSE:${s}`), ...symbols.map((s) => `NSE:${s}`)])];
    const id = keys.join(",");
    if (!this._quotes || typeof this._quotes.get !== "function") this._quotes = new Map();
    const hit = this._quotes.get(id);
    if (hit && now - hit.at < 20000) return hit.map;
    /** @type {Record<string, NiftyQuote>} */ const map = {};
    for (let i = 0; i < keys.length; i += BATCH) {
      const part = await this.market._call((k) => k.quotes(keys.slice(i, i + BATCH)));
      for (const [k, v] of Object.entries(part)) map[k.replace(/^NSE:/, "")] = /** @type {NiftyQuote} */ (v);
    }
    if (this._quotes.size > 30) this._quotes.clear();
    this._quotes.set(id, { at: now, map });
    return map;
  }

  /** Re-download a few series that no longer agree with the exchange. Runs behind the response. */
  _heal(/** @type {string[]} */ symbols) {
    if (this._healing || this.job.running || symbols.length === 0) return;
    this._healing = true;
    (async () => {
      const d = this._load();
      const byName = new Map(membersOf(await this.market.instruments()).map((m) => [m.s, m]));
      const today = istDate(this.market.now());
      for (const s of symbols.slice(0, 40)) {
        const m = byName.get(s);
        if (!m) continue;
        try {
          const candles = await this._history(m.t);
          const rec = this._pack(candles, m, today);
          if (rec) d.symbols[s] = rec;
        } catch (_) {
          break; // try again on a later search
        }
      }
      this._save();
    })()
      .catch(() => {})
      .finally(() => {
        this._healing = false;
      });
  }

  /**
   * The market board: one index's stocks (NIFTY 50, BANK, NEXT 50, …), with its price, the day's
   * range and volume, VWAP, RSI and 52-week range — live while the market trades, the last
   * session's figures when it is closed. Works before the history download too (RSI and the
   * 52-week range then read "—").
   * @param live  the market is open now (the caller knows the clock)
   * @returns {Promise<BoardResult>}
   */
  async board(/** @type {{ period?: number, live?: boolean, index?: string }} */ { period = 14, live = false, index = "nifty50" } = {}) {
    const d = this._load();
    const lists = this.market.indexList;
    /** @type {Map<string, string>} */ const names = new Map();
    let symbols;
    let meta = null;
    if (lists) {
      meta = lists.meta(index) || lists.meta("nifty50");
      symbols = lists.list(/** @type {NonNullable<typeof meta>} */ (meta).id);
    } else symbols = Object.keys(d.symbols);
    try {
      for (const m of membersOf(await this.market.instruments())) names.set(m.s, m.n);
    } catch (_) {
      /* names are a nicety */
    }
    if (!symbols.length) return { ready: false, rows: [], status: this.status() };
    const quotes = await this._liveQuotes(symbols, meta ? meta.kite : []);
    let cal = null;
    try {
      const nifty = await this.market.daily("NIFTY 50");
      cal = calendarFrom(nifty.candles, quotes["NIFTY 50"], istDate(this.market.now()));
    } catch (_) {
      cal = null;
    }
    /** @type {Shape2[]} */ const rows = [];
    let quoted = 0;
    for (const s of symbols) {
      const q = quotes[s];
      if (!q || !num(q.last) || q.last <= 0) continue;
      quoted += 1;
      const rec = d.symbols[s];
      let rsi = null;
      let hi52 = null;
      let lo52 = null;
      if (rec && cal) {
        const r = resolveSeries(rec, q, cal);
        if (!r.stale) {
          const x = rsiNow(/** @type {number[]} */ (r.base), q.last, /** @type {boolean} */ (r.live), period);
          if (x) rsi = { now: r1(x.now), prev: r1(x.prev) };
          const closes = /** @type {number[]} */ (r.base).slice(-250);
          hi52 = Math.max(...closes, num(q.high) ? q.high : -Infinity, q.last);
          lo52 = Math.min(...closes, num(q.low) && q.low > 0 ? q.low : Infinity, q.last);
        }
      }
      const vwap = num(q.avgPrice) && q.avgPrice > 0 ? q.avgPrice : null;
      const turnoverCr = num(q.volume) && vwap ? (q.volume * vwap) / 1e7 : null;
      rows.push({
        symbol: s,
        name: (rec && rec.n) || names.get(s) || "",
        last: r2(q.last),
        prevClose: r2(q.prevClose),
        change: r2(q.change),
        changePct: r2(q.changePct),
        open: r2(q.open),
        high: r2(q.high),
        low: r2(q.low),
        volume: q.volume ?? null,
        vwap: r2(vwap),
        vsVwapPct: vwap ? r2(((q.last - vwap) / vwap) * 100) : null,
        rsi: rsi ? rsi.now : null,
        rsiPrev: rsi ? rsi.prev : null,
        turnoverCr: r2(turnoverCr),
        // today's value traded against the stock's 20-day average: 2 means twice the usual
        relTurnover: turnoverCr && rec && rec.to > 0 ? r2(turnoverCr / rec.to) : null,
        high52: r2(hi52),
        low52: r2(lo52),
        fromHigh52Pct: hi52 ? r2(((q.last - hi52) / hi52) * 100) : null,
        fromLow52Pct: lo52 ? r2(((q.last - lo52) / lo52) * 100) : null,
        upperCircuit: r2(q.upperCircuit),
        lowerCircuit: r2(q.lowerCircuit),
        time: q.time || null,
        // the NSE sector group (market/sectors.js) for the cockpit's sector heatmap; "Other" outside the table (4 Dec 2026)
        sector: sectorOf(s),
      });
    }
    const up = rows.filter((/** @type {Shape2} */ r) => Number(r.changePct) > 0).length;
    const down = rows.filter((/** @type {Shape2} */ r) => Number(r.changePct) < 0).length;
    return {
      ready: true,
      at: new Date(this.market.now()).toISOString(),
      live,
      session: cal ? figuresOf(cal, this.market.now()) : null,
      period,
      covered: symbols.length,
      quoted,
      withRsi: rows.filter((/** @type {Shape2} */ r) => r.rsi !== null).length,
      breadth: { advances: up, declines: down, unchanged: rows.filter((/** @type {Shape2} */ r) => num(r.changePct)).length - up - down },
      nifty: quotes["NIFTY 50"] ? { last: r2(quotes["NIFTY 50"].last), changePct: r2(quotes["NIFTY 50"].changePct) } : null,
      // the index itself, as the first row of NSE's table
      index: meta ? indexRow(meta, quotes) : null,
      indices: lists ? lists.catalog() : [],
      rows,
      status: this.status(),
    };
  }

  /**
   * Every stock whose RSI is inside [min, max] right now.
   * @param opts - { min, max, period, minPrice, minTurnover (₹ crore a day, 20-day average), funds }
   * @returns {Promise<ScanResult>}
   */
  async scan(/** @type {{ min?: number | null, max?: number | null, period?: number, minPrice?: number, minTurnover?: number, funds?: boolean }} */ { min = null, max = null, period = 14, minPrice = 0, minTurnover = 0, funds = false } = {}) {
    const d = this._load();
    const set = this.market.indexList ? this.market.indexList.symbols() : null;
    const all = Object.entries(d.symbols).filter(([s]) => !set || set.has(s));
    if (all.length === 0) return { ready: false, rows: [], matched: 0, status: this.status() };

    const quotes = await this._liveQuotes(all.map(([s]) => s));
    const nifty = await this.market.daily("NIFTY 50");
    const cal = calendarFrom(nifty.candles, quotes["NIFTY 50"], istDate(this.market.now()));
    if (!cal) throw new Error("The trading calendar could not be read from the Nifty's history.");
    const live = cal.after && NH.isOpenAt(this.market.now());

    /** @type {Row[]} */ const rows = [];
    const skipped = { noQuote: 0, outOfDate: 0, tooShort: 0 };
    /** @type {string[]} */ const mend = [];
    let considered = 0;
    let rolled = 0;
    for (const [s, rec] of all) {
      if (rec.fund && !funds) continue;
      considered += 1;
      const q = quotes[s];
      if (!q || !num(q.last) || q.last <= 0) {
        skipped.noQuote += 1;
        continue;
      }
      const r = resolveSeries(rec, q, cal);
      if (r.stale) {
        skipped.outOfDate += 1;
        mend.push(s);
        continue;
      }
      if (r.rolled) {
        rec.c = /** @type {number[]} */ (r.base).slice(-KEEP);
        rec.d = cal.d0;
        rolled += 1;
      }
      const rsi = rsiNow(/** @type {number[]} */ (r.base), q.last, /** @type {boolean} */ (r.live), period);
      if (!rsi) {
        skipped.tooShort += 1;
        continue;
      }
      if ((min !== null && rsi.now < min) || (max !== null && rsi.now > max)) continue;
      if (q.last < minPrice || (minTurnover > 0 && !(rec.to >= minTurnover))) continue;
      rows.push({
        symbol: s,
        name: rec.n,
        last: r2(q.last),
        changePct: r2(q.changePct),
        rsi: r1(rsi.now),
        rsiPrev: r1(rsi.prev),
        volume: q.volume ?? null,
        avgTurnoverCr: rec.to,
        fund: Boolean(rec.fund),
      });
    }
    if (rolled) this._save();
    this._heal(mend);

    // looking for low readings → lowest first; for high readings → highest first
    const high = min !== null && (max === null || min >= 50);
    rows.sort((/** @type {Row} */ a, /** @type {Row} */ b) => (high ? Number(b.rsi) - Number(a.rsi) : Number(a.rsi) - Number(b.rsi)));
    return {
      ready: true,
      at: new Date(this.market.now()).toISOString(),
      period,
      session: live ? cal.d0 : figuresOf(cal, this.market.now()), // live: the day of the previous close
      live,
      considered,
      matched: rows.length,
      truncated: rows.length > MAX_ROWS,
      rows: rows.slice(0, MAX_ROWS),
      skipped,
      mending: mend.length,
      status: this.status(),
    };
  }

  /**
   * The custom scanner (market/scanner.js): every stock whose daily closes — with today's live price
   * as the newest bar — pass all the conditions.
   */
  async customScan(/** @type {{ conditions?: unknown, minTurnover?: unknown, funds?: unknown }} */ { conditions, minTurnover = 0, funds = false } = {}) {
    const S = require("./scanner");
    const conds = S.validate(/** @type {Parameters<typeof S.validate>[0]} */ (conditions));
    const d = this._load();
    const set = this.market.indexList ? this.market.indexList.symbols() : null;
    const all = Object.entries(d.symbols).filter(([s]) => !set || set.has(s));
    if (all.length === 0) return { ready: false, rows: [], matched: 0, status: this.status() };
    const quotes = await this._liveQuotes(all.map(([s]) => s));
    const nifty = await this.market.daily("NIFTY 50");
    const cal = calendarFrom(nifty.candles, quotes["NIFTY 50"], istDate(this.market.now()));
    if (!cal) throw new Error("The trading calendar could not be read from the Nifty's history.");
    const live = cal.after && NH.isOpenAt(this.market.now());
    const rows = [];
    const skipped = { noQuote: 0, outOfDate: 0 };
    const mend = [];
    let considered = 0;
    // how much of the session is over (1 once it has closed): "the usual volume by now" is read against it
    const today = conds.some((k) => S.DAY_TYPES.has(k.type));
    // the rest of point 12 (1 Jan 2027). The opening range needs the stock's own 5-minute bars, so it is read last, and only for
    // the stocks that passed every other condition; the build-ups and the delivery come from what the server already holds.
    const first = conds.filter((k) => k.type !== "orb");
    const orb = conds.filter((k) => k.type === "orb");
    const extras = typeof this.market.scanExtras === "function" && conds.some((k) => k.type === "oi" || k.type === "delivery") ? this.market.scanExtras() || {} : {};
    const wantMove = conds.some((k) => k.type === "move" || k.type === "range");
    const share = live ? Math.min(1, Math.max(0, (istMin(this.market.now()) - 555) / 375)) : 1;
    for (const [s, rec] of all) {
      if (rec.fund && !funds) continue;
      considered += 1;
      const q = quotes[s];
      if (!q || !num(q.last) || q.last <= 0) {
        skipped.noQuote += 1;
        continue;
      }
      const r = resolveSeries(rec, q, cal);
      if (r.stale) {
        skipped.outOfDate += 1;
        mend.push(s);
        continue;
      }
      if (/** @type {number} */ (minTurnover) > 0 && !(rec.to >= /** @type {number} */ (minTurnover))) continue;
      const series = /** @type {number[]} */ (r.live ? [.../** @type {number[]} */ (r.base), q.last] : r.base);
      // today's own session, for the conditions on it (1 Jan 2027): the volume so far against the stock's usual turnover by this
      // time of day (its average daily turnover times the share of a day's volume usually done by now)
      const vwap = num(q.avgPrice) && Number(q.avgPrice) > 0 ? Number(q.avgPrice) : null;
      const doneCr = num(q.volume) && Number(q.volume) > 0 ? (Number(q.volume) * (vwap || q.last)) / 1e7 : null;
      const relVol = doneCr !== null && rec.to > 0 && share > 0 ? doneCr / (rec.to * (dayShare(share, s) || share)) : null;
      const build = extras.oi && extras.oi[s] ? extras.oi[s].kind : null;
      const delivery = extras.delivery && extras.delivery[s] ? extras.delivery[s].vsAvg : null;
      const day = { last: q.last, open: q.open, high: q.high, low: q.low, prevClose: q.prevClose, vwap, relVol, avgMove: wantMove ? S.avgMove(/** @type {number[]} */ (r.base)) : null, build, delivery };
      if (first.length && !S.passes(series, num(q.changePct) ? q.changePct : NaN, first, day)) continue;
      const rs = S.rsi(series, 14);
      rows.push({ symbol: s, name: rec.n, last: r2(q.last), changePct: r2(q.changePct), rsi: rs === null ? null : r1(rs), volume: q.volume ?? null, avgTurnoverCr: rec.to, fund: Boolean(rec.fund), ...(relVol !== null && today ? { relVol: r2(relVol) } : {}), ...(build ? { build } : {}), ...(delivery ? { delivery: r2(delivery) } : {}) });
    }
    this._heal(mend);
    rows.sort((a, b) => (b.avgTurnoverCr || 0) - (a.avgTurnoverCr || 0));
    /** @type {{ read: number, unread: number } | null} */ let openingRange = null;
    if (orb.length) {
      const reach = rows.slice(0, ORB_READ);
      openingRange = { read: 0, unread: rows.length - reach.length };
      const kept = [];
      for (const row of reach) {
        let range = null;
        try {
          range = typeof this.market.openingRangeOf === "function" ? await this.market.openingRangeOf(row.symbol) : null;
        } catch (_) {
          range = null; // its bars could not be read: it does not pass, and is counted as not read
        }
        if (!range) {
          openingRange.unread += 1;
          continue;
        }
        openingRange.read += 1;
        if (S.passes([Number(row.last)], NaN, orb, { last: row.last, orHigh: range.high, orLow: range.low })) kept.push({ ...row, orHigh: r2(range.high), orLow: r2(range.low) });
      }
      rows.length = 0;
      rows.push(...kept);
    }
    return { ready: true, at: new Date(this.market.now()).toISOString(), session: live ? cal.d0 : figuresOf(cal, this.market.now()), live, considered, matched: rows.length, truncated: rows.length > MAX_ROWS, rows: rows.slice(0, MAX_ROWS), ...(openingRange ? { openingRange } : {}), skipped, mending: mend.length, conditions: conds.map(S.describe), status: this.status() };
  }
}

/** The index's own row: its quote under whichever name Zerodha lists it. */
function indexRow(/** @type {{ id: string, name: string, kite: string[] }} */ meta, /** @type {Record<string, NiftyQuote>} */ quotes) {
  const q = meta.kite.map((k) => quotes[k]).find((x) => x && num(x.last) && x.last > 0);
  const base = { id: meta.id, name: meta.name };
  if (!q) return { ...base, available: false };
  return { ...base, available: true, last: r2(q.last), open: r2(q.open), high: r2(q.high), low: r2(q.low), prevClose: r2(q.prevClose), change: r2(q.change), changePct: r2(q.changePct), time: q.time || null };
}

module.exports = { Universe, lastFinished, membersOf, calendarFrom, resolveSeries, rsiNow, KEEP };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./service").MarketService>} MarketService */
/** @typedef {import("../types/market").DayBar} DayBar */
/** @typedef {{ s: string, n: string, t: number, k: string | number, z?: number }} Instrument */
/** @typedef {{ token: number, last: number, prevClose: number, change: number, changePct: number, open: number, high: number, low: number, volume: number | null, avgPrice: number | null, buyQty: number | null, sellQty: number | null, upperCircuit: number | null, lowerCircuit: number | null, time: string | null, oi: number | null, oiHigh: null, oiLow: null, depth: { b: number[][], a: number[][] } | null }} NiftyQuote */
/** @typedef {NonNullable<ReturnType<Universe["_pack"]>>} PackOut */
/** @typedef {NonNullable<ReturnType<typeof calendarFrom>>} CalendarFromOut */
/** @typedef {{ s: string, n: string, t: number, fund: boolean }} Shape */
/** @typedef {{ symbol: string, name: string, last: number | null, prevClose: number | null, change: number | null, changePct: number | null, open: number | null, high: number | null, low: number | null, volume: number | null, vwap: number | null, vsVwapPct: number | null, rsi: number | null, rsiPrev: number | null, turnoverCr: number | null, relTurnover: number | null, high52: number | null, low52: number | null, fromHigh52Pct: number | null, fromLow52Pct: number | null, upperCircuit: number | null, lowerCircuit: number | null, time: string | null, sector: string }} Shape2 */
/** @typedef {{ running: boolean, done: number, total: number, failed: number, error: string, startedAt: string | null, finishedAt: string | null, stop?: boolean }} JobState */
/** @typedef {{ symbol: string, name: string, last: number | null, changePct: number | null, rsi: number | null, rsiPrev: number | null, volume: number | null, avgTurnoverCr: number, fund: boolean }} Row */
/** @typedef {{ base?: number[], live?: boolean, rolled?: boolean, stale?: string }} ResolveSeriesResult */
/** @typedef {{ ready: boolean, rows: Shape2[], status: StatusOut, at?: string, live?: boolean, session?: string | null, period?: number, covered?: number, quoted?: number, withRsi?: number, breadth?: { advances: number, declines: number, unchanged: number }, nifty?: { last: number | null, changePct: number | null } | null, index?: ReturnType<typeof indexRow> | null, indices?: { id: string, name: string, group: string, count: any }[] }} BoardResult */
/** @typedef {NonNullable<ReturnType<Universe["status"]>>} StatusOut */
/** @typedef {{ prevClose?: number, last?: number, changePct?: number, daily?: DayBar[], open?: number, high?: number, low?: number, fromOpenPct?: number, dayPosPct?: number }} Nifty */
/** @typedef {{ ready: boolean, at?: string, period?: number, session?: string, live?: boolean, considered?: number, matched: number, truncated?: boolean, rows: Row[], skipped?: { noQuote: number, outOfDate: number, tooShort: number }, mending?: number, status: StatusOut }} ScanResult */
