"use strict";
// The one-year history store: every NIFTY 100 stock's 5-minute bars for the last year, kept in the database
// (a collection of its own, robot_history, one record per stock) and topped up every evening, so that all the
// robot's learning rests on a year of real sessions rather than the thirty Zerodha lets a single request reach.
//
//   RECORD   one per stock: its bars packed column by column (time, open, high, low, close, volume) and
//            compressed (about 150 KB a stock for a year), the first and last bar, and the session it was
//            last brought up to date for. A stock is saved as soon as it is read, so a download that is
//            interrupted (a restart, Zerodha not reachable) carries on where it stopped.
//   READ     Zerodha's history API gives at most 100 days of 5-minute bars a request, so a year is read in
//            90-day windows, one stock at a time, well inside its limit of three requests a second. Nothing
//            is scraped; the bars come from the owner's own Zerodha connection.
//   KEEP     the last 400 calendar days; older bars are dropped as new ones arrive.
//   TOP UP   every evening the last ten days are read again for each stock and merged by time, so a late
//            correction or a missed day is filled in.
//   SPLITS   (30 Dec 2026) the bars read again are compared with the stored ones: after a split or a bonus the older bars are
//            put on the new scale, and the stock is read from the start again, a few a day (robot/rescale.js).
//
// The pure helpers (pack, unpack, merge, sessions) have no network, clock or database; the store takes the
// MarketService's two reads and the docs. It reads the market only: it cannot place an order.

const zlib = require("zlib");
const BARS = require("../market/bars");
const { metrics: processMetrics } = require("../metrics");
const { align, noteOf, jumpsOf } = require("./rescale");

const IST = 5.5 * 3600 * 1000;
const { num, round2: r2 } = require("../figures");
const dateOf = (/** @type {number} */ ms) => new Date(ms + IST).toISOString().slice(0, 10);
const TABLE = "robot_history";
const KEEP_DAYS = 400;
const YEAR_DAYS = 370; // how far back the first download reaches
const WINDOW_DAYS = 90; // bars read per request (Zerodha allows 100 days of 5-minute bars)
const TOPUP_DAYS = 10;
const MIN_SESSION_BARS = 60; // a whole NSE session has 75 five-minute bars
const AGAIN_A_DAY = 3; // stocks read from the start again on one date, after a split or an unexplained jump
// (28 Dec 2026) the pause between two reads never keeps a finished process alive: a test file used to hang on it now and then
const sleep = (/** @type {number} */ ms) =>
  new Promise((r) => {
    const t = setTimeout(r, ms);
    if (t.unref) t.unref();
  });

const msOf = (/** @type {string | number} */ t) => {
  if (num(t)) return t;
  const x = String(t || "").replace(" ", "T").replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  return Date.parse(/[+-]\d{2}:\d{2}$|Z$/.test(x) ? x : `${x}+05:30`);
};

/** Bars → { n, from, to, z }: columns, compressed. @param bars - [{ t, o, h, l, c, v }] in time order */
function pack(/** @type {Bar[]} */ bars) {
  /** @type {Col} */ const col = { t: [], o: [], h: [], l: [], c: [], v: [] };
  for (const b of bars) {
    col.t.push(Math.round(b.t / 1000));
    col.o.push(r2(b.o));
    col.h.push(r2(b.h));
    col.l.push(r2(b.l));
    col.c.push(r2(b.c));
    col.v.push(Math.round(b.v || 0));
  }
  return { n: bars.length, from: bars.length ? dateOf(bars[0].t) : null, to: bars.length ? dateOf(bars[bars.length - 1].t) : null, z: zlib.gzipSync(Buffer.from(JSON.stringify(col))).toString("base64") };
}

/** The bars of a record. */
function unpack(/** @type {Rec} */ rec) {
  if (!rec || !rec.z) return [];
  const col = JSON.parse(zlib.gunzipSync(Buffer.from(rec.z, "base64")).toString("utf8"));
  const out = new Array(col.t.length);
  for (let i = 0; i < col.t.length; i += 1) out[i] = { t: col.t[i] * 1000, o: col.o[i], h: col.h[i], l: col.l[i], c: col.c[i], v: col.v[i] };
  return out;
}

/** Two lists of bars merged by time (the second wins on the same minute), the oldest beyond `keepDays` dropped. */
function merge(/** @type {Bar[]} */ a, /** @type {Bar[]} */ b, /** @type {{ keepDays?: number, now?: number | null }} */ { keepDays = KEEP_DAYS, now = null } = {}) {
  /** @type {Map<number, Bar>} */ const m = new Map();
  for (const x of a) m.set(x.t, x);
  for (const x of b) m.set(x.t, x);
  let out = [...m.values()].sort((x, y) => x.t - y.t);
  if (out.length && keepDays) {
    const edge = (num(now) ? now : out[out.length - 1].t) - keepDays * 86400000;
    out = out.filter((x) => x.t >= edge);
  }
  return out;
}

/** Whole sessions: Map date → bars, the unfinished ones (too few bars) left out. */
function sessions(/** @type {Bar[]} */ bars, /** @type {{ minBars?: number }} */ { minBars = MIN_SESSION_BARS } = {}) {
  /** @type {Map<string, Bar[]>} */ const m = new Map();
  let day = NaN;
  /** @type {Bar[]} */ let list = /** @type {any} */ (null); // set by the first bar: day starts as NaN
  for (const b of bars) {
    const n = Math.floor((b.t + IST) / 86400000);
    if (n !== day) {
      // the date is written out once a session, not once a bar (30 Dec 2026)
      day = n;
      const d = dateOf(b.t);
      list = /** @type {Bar[]} */ (m.get(d) || m.set(d, []).get(d));
    }
    list.push(b);
  }
  for (const [d, list] of m) if (list.length < minBars) m.delete(d);
  return m;
}

/** The date of the last session that should be in the record: today after 3:35 PM on a weekday, else the weekday before. */
function expectedSession(/** @type {number} */ now, /** @type {((d: string) => boolean | null) | null} */ isTradingDay = null) {
  let d = new Date(now + IST);
  const afterClose = d.getUTCHours() * 60 + d.getUTCMinutes() >= 15 * 60 + 35;
  let day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  // 8 Dec 2026: with the exchange calendar an NSE holiday on a weekday is not a session (before, all ~100 stocks were read
  // again for a day that could not exist, every holiday); weekdays only when no calendar is given, as before
  const wk = (/** @type {Date} */ x) => x.getUTCDay() !== 0 && x.getUTCDay() !== 6 && (typeof isTradingDay !== "function" || isTradingDay(x.toISOString().slice(0, 10)) !== false);
  if (!(wk(day) && afterClose)) {
    do day = new Date(day.getTime() - 86400000);
    while (!wk(day));
  }
  return day.toISOString().slice(0, 10);
}

/** The newest session that at least nine in ten of the wanted stocks hold (null with fewer than half of them stored). */
function fullTo(/** @type {Rec[]} */ stocks, /** @type {number} */ wanted) {
  const tos = stocks.map((r) => r.to).filter(Boolean).sort();
  if (!tos.length || tos.length < Math.max(1, Math.ceil(wanted / 2))) return null;
  const k = Math.max(0, Math.min(tos.length - 1, Math.floor(Math.max(wanted, tos.length) * 0.1)));
  // the k-th oldest "to" among the wanted stocks: 90% of them reach at least this far (missing ones count as not reaching)
  const missing = Math.max(0, wanted - tos.length);
  const idx = k - missing;
  return idx < 0 ? null : tos[idx];
}

/** The records that wait to be read from the start again, as many as today still allows. @param rows - [{ symbol, again, fullOn }] */
function againNow(/** @type {Rec[]} */ rows, /** @type {string} */ today) {
  const done = rows.filter((r) => r.fullOn === today).length;
  return rows.filter((r) => r.again && r.fullOn !== today).slice(0, Math.max(0, AGAIN_A_DAY - done));
}

/** A day's close as Zerodha gives it now (adjusted), 0 when it has none. One request. */
async function dayClose(/** @type {MarketService} */ market, /** @type {string} */ symbol, /** @type {string} */ date) {
  const it = await market._instrument(symbol);
  const at = Date.parse(`${date}T00:00:00+05:30`);
  const rows = await market._call((/** @type {any} */ k) => k.historical(it.t, "day", new Date(at), new Date(at + 86400000 - 1000)));
  const row = (/** @type {any[]} */ (rows) || []).find((r) => (num(r.t) ? dateOf(r.t) : String(r.t).slice(0, 10)) === date);
  return row && num(row.c) ? row.c : 0;
}

/**
 * The last few stocks' bars, unpacked (30 Dec 2026). Opening a year of a stock takes 10 to 20 ms of the server's one thread, and one
 * page could ask for the same stock several times. Bounded by stocks and by size; what nobody asked for in two minutes is let go at
 * the next call. The lists are shared: a caller must not change them.
 */
class OpenBars {
  constructor(/** @type {{ max?: number, maxBars?: number, idleMs?: number, now?: () => number }} */ { max = 24, maxBars = 375000, idleMs = 120000, now = () => Date.now() } = {}) {
    this.max = max;
    this.maxBars = maxBars;
    this.idleMs = idleMs;
    this.now = now;
    /** @type {Map<string, { z?: string, bars: Bar[], at: number }>} */ this.kept = new Map();
    this.size = 0; // 375,000 bars are about 60 MB
  }
  _drop(/** @type {string} */ id) {
    const x = this.kept.get(id);
    if (x) this.size -= x.bars.length;
    this.kept.delete(id);
  }
  /** Lets go of what has not been asked for lately. */
  cool() {
    const now = this.now();
    for (const [id, x] of this.kept) if (now - x.at > this.idleMs || now < x.at) this._drop(id);
  }
  get(/** @type {Rec} */ rec) {
    this.cool();
    const hit = this.kept.get(rec.id);
    const bars = hit && hit.z === rec.z ? hit.bars : unpack(rec);
    this._drop(rec.id);
    if (bars.length > this.maxBars) return bars;
    this.kept.set(rec.id, { z: rec.z, bars, at: this.now() });
    this.size += bars.length;
    while (this.kept.size > this.max || this.size > this.maxBars) this._drop(/** @type {string} */ (this.kept.keys().next().value));
    return bars;
  }
}

class HistoryStore {
  /**
   * @param market    the MarketService: instruments(), _instrument(symbol), _call(fn) — reads only
   * @param universe  () → the symbols to keep
   */
  constructor(/** @type {ConstructorArgs} */ { docs, market, universe, now = () => Date.now(), log = console, gapMs = 450, isTradingDay = null }) {
    this.isTradingDay = isTradingDay; // 8 Dec 2026: the exchange calendar (app.js sets it); weekdays without it
    this.docs = docs;
    this.market = market;
    this.universe = universe;
    this.now = now;
    this.log = log;
    this.gapMs = gapMs;
    /** @type {Job | null} */ this.job = null;
    this.lastError = "";
    /** @type {Map<string, { n: number, at: number }>} */ this._tries = new Map(); // symbol → { n, at } (a stock that fails is tried again, a few times, ten minutes apart)
    this._open = new OpenBars({ now: () => this.now() });
  }

  _tbl() {
    return typeof this.docs.items === "function" ? this.docs.items(TABLE) : [];
  }

  record(/** @type {string} */ symbol) {
    return this._tbl().find((r) => r.id === symbol) || null;
  }

  /** A stock's bars, oldest first. The list is shared between callers: copy it before changing anything in it. */
  bars(/** @type {string} */ symbol) {
    const rec = this.record(symbol);
    return rec && rec.z ? this._open.get(rec) : [];
  }

  /** Nights with a move over 25% that no split or bonus explains: [{ date, pct }]. A learner leaves these sessions out. */
  breaks(/** @type {string} */ symbol) {
    const rec = this.record(symbol);
    if (!rec) return [];
    return (rec.jumps || jumpsOf(this.bars(symbol))).map((/** @type {{ date: string, pct: number, read?: boolean }} */ j) => ({ date: j.date, pct: j.pct }));
  }

  /** What is stored and how far it reaches. */
  status() {
    this._open.cool();
    const rows = this._tbl();
    const want = this.universe();
    const have = new Map(rows.map((r) => [r.id, r]));
    const expected = expectedSession(this.now(), this.isTradingDay);
    const target = dateOf(this.now() - YEAR_DAYS * 86400000);
    const stocks = want.map((s) => have.get(s)).filter(Boolean);
    const current = stocks.filter((r) => r.asOf && r.asOf >= expected).length;
    const deep = stocks.filter((r) => r.from && r.from <= dateOf(Date.parse(`${target}T00:00:00Z`) + 20 * 86400000)).length;
    const bars = stocks.reduce((a, r) => a + (r.n || 0), 0);
    const sess = stocks.length ? Math.max(...stocks.map((r) => r.sessions || 0)) : 0;
    return {
      stocks: stocks.length,
      expected: want.length,
      current,
      deep,
      sessions: sess,
      bars,
      kb: Math.round(stocks.reduce((a, r) => a + (r.z ? r.z.length * 0.75 : 0), 0) / 1024),
      from: stocks.length ? stocks.map((r) => r.from).filter(Boolean).sort()[0] : null,
      to: stocks.length ? stocks.map((r) => r.to).filter(Boolean).sort().pop() : null,
      // 8 Dec 2026: the newest session nine stocks in ten already hold — what the learners may learn up to. `to` (the newest of
      // ANY stock) let a learner take a half-downloaded evening, mark it learned, and never see the late stocks of that day.
      fullTo: fullTo(stocks, want.length),
      asOf: expected,
      complete: want.length > 0 && stocks.length === want.length && current === want.length && deep >= Math.floor(want.length * 0.9),
      upToDate: want.length > 0 && current === want.length,
      membership: "today's list", // the learners measure every past day on the stocks that are in the index now (market/indexlist.js membersOn)
      again: stocks.filter((r) => r.again).length, // waiting to be read from the start again (a split, a bonus, a jump)
      jumps: stocks.reduce((a, r) => a + (r.jumps ? r.jumps.length : 0), 0),
      running: Boolean(this.job && !this.job.finishedAt),
      job: this.job ? { ...this.job } : null,
      error: this.lastError,
    };
  }

  /** The stocks that still need reading, with how (a year, or a top-up). */
  needs() {
    const have = new Map(this._tbl().map((r) => [r.id, r]));
    const expected = expectedSession(this.now(), this.isTradingDay);
    const deepEdge = dateOf(Date.parse(`${dateOf(this.now() - YEAR_DAYS * 86400000)}T00:00:00Z`) + 20 * 86400000);
    /** @type {{ symbol: string, mode: string }[]} */ const out = [];
    const want = this.universe();
    const again = new Set(againNow(want.map((s) => have.get(s)).filter(Boolean), dateOf(this.now())).map((r) => r.id));
    for (const s of want) {
      const r = have.get(s);
      const t = this._tries.get(s);
      if (t && t.n >= 3 && this.now() - t.at < 60 * 60000) continue;
      if (t && this.now() - t.at < 10 * 60000) continue;
      if (!r) out.push({ symbol: s, mode: "year" });
      else if (r.from > deepEdge && !r.shallow) out.push({ symbol: s, mode: "year" });
      else if (!r.asOf || r.asOf < expected) out.push({ symbol: s, mode: "topup" });
      else if (again.has(s)) out.push({ symbol: s, mode: "again" });
    }
    return out;
  }

  async _read(/** @type {string} */ symbol, /** @type {number} */ from, /** @type {number} */ to) {
    const it = await this.market._instrument(symbol);
    /** @type {Bar[]} */ const out = [];
    for (let end = to; end > from; end -= WINDOW_DAYS * 86400000) {
      const start = Math.max(from, end - WINDOW_DAYS * 86400000);
      const raw = await this.market._call((/** @type {any} */ k) => k.historical(it.t, "5minute", new Date(start), new Date(end)));
      for (const b of raw || []) {
        const t = msOf(b.t);
        if (num(t) && [b.o, b.h, b.l, b.c].every((x) => num(x) && x > 0)) out.push({ t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
      }
      if (this.gapMs && end - WINDOW_DAYS * 86400000 > from) await sleep(this.gapMs);
    }
    return out;
  }

  /**
   * The sessions just read against the stock's own daily candles, as they are kept (1 Jan 2027; no request): what the robot and the
   * forecaster learn from is counted as right or not. Counted in the live report, the days that differ are named in the log.
   */
  _checkDays(/** @type {string} */ symbol, /** @type {Bar[]} */ bars, /** @type {string} */ from, /** @type {string} */ to) {
    try {
      const d = typeof this.market.dailyKept === "function" ? this.market.dailyKept(symbol) : null;
      if (!d || !Array.isArray(d.candles)) return;
      const r = BARS.againstDays(bars, d.candles, { from, to });
      if (r.days) processMetrics.inc("data.stored_days", r.days, { what: "compared" });
      if (!r.off.length) return;
      processMetrics.inc("data.stored_days", r.off.length, { what: "off" });
      this.log.log(`[robot] history: ${symbol}: ${r.off.length} of ${r.days} sessions differ from the daily candles (${r.off.slice(-5).join(", ")})`);
    } catch (_) {
      /* a count only: it never stops the history */
    }
  }

  /**
   * Read what is missing for every stock that needs it — a year for one never read, ten days for the rest — and
   * save each stock as soon as it is read. One run at a time. Resolves with { stocks, failed } when done.
   */
  sync(/** @type {{ trigger?: string, max?: number }} */ { trigger = "itself", max = Infinity } = {}) {
    if (!this.market) return Promise.reject(new Error("The history needs the market connection."));
    if (this.job && !this.job.finishedAt) return Promise.resolve({ busy: true });
    const todo = this.needs().slice(0, max);
    this.job = { trigger, total: todo.length, done: 0, current: "", error: "", startedAt: new Date(this.now()).toISOString(), finishedAt: null, failed: 0 };
    return this._sync(todo).finally(() => {
      /** @type {Job} */ (this.job).finishedAt = new Date(this.now()).toISOString();
    });
  }

  async _sync(/** @type {Need[]} */ todo) {
    if (typeof this.market.instruments === "function") await this.market.instruments();
    const now = this.now();
    const expected = expectedSession(now, this.isTradingDay);
    /** @type {{ symbol: string, error: string }[]} */ const failed = [];
    let saved = 0;
    for (const x of todo) {
      /** @type {Job} */ (this.job).current = x.symbol;
      try {
        const old = this.record(x.symbol);
        // 8 Dec 2026: a top-up reaches back to two days before the stock's last stored session (at least ten days, at most a
        // year), as the wide store does — after an outage longer than ten days the hole used to stay for good
        const lastAt = old && old.to ? Date.parse(`${old.to}T00:00:00+05:30`) : NaN;
        const topFrom = Number.isFinite(lastAt) ? Math.max(now - YEAR_DAYS * 86400000, Math.min(now - TOPUP_DAYS * 86400000, lastAt - 2 * 86400000)) : now - TOPUP_DAYS * 86400000;
        const full = x.mode !== "topup" || !old;
        const from = full ? now - YEAR_DAYS * 86400000 : topFrom;
        const fresh = await this._read(x.symbol, from, now);
        if (!fresh.length && x.mode === "again") throw new Error("Zerodha gave no bars");
        const same = await align(old ? unpack(old) : [], fresh, { dayClose: (/** @type {string} */ date) => dayClose(this.market, x.symbol, date) });
        if (same.ratio !== 1) this.log.log(`[robot] history: ${x.symbol} is on a new scale (× ${Math.round(same.ratio * 1e4) / 1e4}): the older bars follow`);
        const bars = merge(same.bars, fresh, { now });
        this._checkDays(x.symbol, bars, dateOf(from + 86400000), expected);
        const sess = sessions(bars);
        const p = pack(bars);
        // a stock that only has a short history (a recent listing) is not asked for a year again
        // (30 Dec 2026: a top-up keeps that mark; it was lost, and every new listing was read for a whole year every evening)
        const shallow = (old && old.shallow) || (x.mode === "year" && fresh.length > 0 && /** @type {string} */ (p.from) > dateOf(Date.parse(`${dateOf(now - YEAR_DAYS * 86400000)}T00:00:00Z`) + 20 * 86400000));
        this.docs.putItems(TABLE, [{ id: x.symbol, symbol: x.symbol, ...p, sessions: sess.size, asOf: expected, shallow: Boolean(shallow), at: new Date(now).toISOString(), ...noteOf(old, bars, { again: same.again, ratio: same.ratio, full, today: dateOf(now) }) }]);
        this._tries.delete(x.symbol);
        saved += 1;
      } catch (err) {
        const t = this._tries.get(x.symbol) || { n: 0, at: 0 };
        this._tries.set(x.symbol, { n: t.n + 1, at: this.now() });
        failed.push({ symbol: x.symbol, error: String(err && err.message ? err.message : err).slice(0, 80) });
        /** @type {Job} */ (this.job).failed += 1;
        this.lastError = `${x.symbol}: ${err && err.message ? err.message : err}`;
      }
      /** @type {Job} */ (this.job).done += 1;
      if (this.gapMs) await sleep(this.gapMs);
    }
    if (!failed.length) this.lastError = "";
    // 8 Dec 2026: a run in which every stock failed is an error the supervisor records (it used to end as a quiet "partial")
    if (!saved && failed.length && todo.length) throw new Error(`no stock could be read (${failed.length} failed): ${this.lastError}`);
    if (saved) this.log.log(`[robot] history: ${saved} stock${saved === 1 ? "" : "s"} saved${failed.length ? `, ${failed.length} failed` : ""}`);
    return { stocks: saved, failed };
  }
}

module.exports = { HistoryStore, OpenBars, againNow, dayClose, fullTo, pack, unpack, merge, sessions, expectedSession, msOf, dateOf, TABLE, KEEP_DAYS, YEAR_DAYS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("../market/service").MarketService>} MarketService */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {NonNullable<ReturnType<typeof pack>>} PackOut */
/** @typedef {{ symbol?: string, n: number, from: string, to: string, z?: string, sessions?: number, asOf?: string, shallow?: boolean, at?: string, jumps?: { date: string, pct: number, read: boolean }[], fullOn?: string, id: string, again?: string, adjusted?: { on: string, ratio: number }, kb?: number }} Rec */
/** @typedef {{ t: number[], o: number[], h: number[], l: number[], c: number[], v: number[] }} Col */
/** @typedef {{ docs: FileDocs, market: MarketService, universe: () => string[], now?: () => number, log?: Log, gapMs?: number, isTradingDay?: ((date: string) => boolean | null) | null }} ConstructorArgs */
/** @typedef {NonNullable<ReturnType<HistoryStore["needs"]>>[number]} Need */
/** @typedef {NonNullable<NonNullable<ReturnType<HistoryStore["status"]>>["job"]>} StatusJob */
/** A download run. @typedef {{ trigger: string, total: number, done: number, current: string, error: string, startedAt: string, finishedAt: string | null, failed: number }} Job */
