"use strict";
// The call card's service (4 December 2026): composes the card for a stock (market/callcard.js), keeps the FIRST card shown
// for each stock, horizon and session (so the record cannot be improved by looking again), and scores those kept calls once
// their horizon has passed. The forecast bench reads the kept calls like every other engine's ("callcard:day" and so on),
// which is the live accuracy beside the backtest.
//
//   READS     the robot's stored 5-minute history for NIFTY 100 stocks; otherwise (and for today's bars) the market's
//             5-minute candles, the same request the Desk already makes
//   KEEPS     collection "callcard_calls": { id, symbol, date, h, horizon, from, direction, pUp, low68…high90, stop, targets,
//             layer, proven, actual?: { date, close, movePct, in68, in90, hitStop, hitT1 } }
//   TREND     (4 Dec 2026) the stock's long daily bars (the market's saved daily candles, the same request the chart makes)
//             go to the card for the trend block (market/trendfc.js); the block's month and two-month outlooks are kept
//             and scored like the other calls, marked `trend: true` (their own live record, never mixed with the horizons')
//   NEVER     places an order or calls the AI

const CC = require("./market/callcard");
const { sessions: wholeSessions } = require("./robot/history");
const { nextTradingDay } = require("./market/nse-holidays");

const COLLECTION = "callcard_calls";
const IST = 5.5 * 3600 * 1000;
const DAY = 86400000;
const { istDate, num, r2, r3 } = require("./figures");
const msOf = (/** @type {unknown} */ t) => (num(t) ? t : typeof t === "string" || t instanceof Date ? Date.parse(/** @type {string} */ (t)) : NaN);

/** The scale from a kept call's share to today's: not 1 after a split or a bonus. By the close kept with it; before 1 Jan 2027 none was, and only a plain split shows. */
function scaleOf(/** @type {ListRow} */ r, /** @type {DayRow[]} */ closes, /** @type {number} */ k) {
  const ref = r.ref;
  const then = ref ? closes.find((d) => d.date === ref.date) : null;
  if (ref && then && ref.c > 0) return Math.abs(then.c / ref.c - 1) > 0.03 ? then.c / ref.c : 1;
  const x = closes[k].date === r.date ? closes[k].c / r.from : 1;
  return x < 0.7 || x > 1.43 ? x : 1;
}

class CallCards {
  /**
   * @param market  the MarketService (candles(symbol, "5minute", { days })) or null
   * @param history () → the robot's HistoryStore (bars(symbol), record(symbol)) or null
   * @param bench   () → the saved bench record (or null)
   */
  constructor(/** @type {ConstructorArgs} */ { docs, market = null, history = () => null, bench = () => null, now = () => Date.now(), log = console }) {
    this.docs = docs;
    this.market = market;
    this.history = history;
    this.bench = bench;
    this.now = now;
    this.log = log;
    /** @type {Map<string, { at: number, card: Card }>} */ this._cache = new Map(); // symbol → { at, card }
    this._ids = null; // the kept ids, read once (4 Dec 2026: a card view no longer scans the whole collection)
    this._scored = 0; // bumps when calls are scored, so the due list is worked out again only when something changed
    /** @type {{ key: string, list: ListRow[] } | null} */
    this._due = null; // { key, list }
  }

  _idSet() {
    if (!this._ids) this._ids = new Set((this.docs.items(COLLECTION) || []).map((r) => r.id));
    return this._ids;
  }

  _store() {
    try {
      return typeof this.history === "function" ? this.history() : null;
    } catch (_) {
      return null;
    }
  }

  /** Stored whole sessions plus the market's recent 5-minute candles (newer bars win), oldest first. */
  async bars(/** @type {string} */ symbol) {
    /** @type {Map<number, Bar>} */ const by = new Map();
    const h = this._store();
    let stored = 0;
    try {
      if (h && (typeof h.record !== "function" || h.record(symbol))) {
        const keep = wholeSessions(h.bars(symbol) || []);
        for (const d of keep.keys()) for (const b of /** @type {Bar[]} */ (keep.get(d))) by.set(b.t, b);
        stored = keep.size;
      }
    } catch (_) {
      /* the market below */
    }
    if (this.market && typeof this.market.candles === "function") {
      try {
        const c = /** @type {Candles} */ (await this.market.candles(symbol, "5minute", { days: stored >= 40 ? 10 : 60 }));
        for (const b of (c && c.candles) || []) {
          const t = msOf(b.t);
          if (num(t)) by.set(t, { t, o: b.o, h: b.h, l: b.l, c: b.c, v: num(b.v) ? b.v : 0 });
        }
      } catch (err) {
        if (!by.size) throw err;
      }
    }
    return [...by.values()].sort((a, z) => a.t - z.t);
  }

  /**
   * The stock's long daily bars for the trend block: the market's saved daily candles, with today's bar taken from the
   * 5-minute bars (the price now) in place of a daily bar still forming. null when they cannot be read.
   */
  async long(/** @type {string} */ symbol, /** @type {Bar[]} */ bars) {
    if (!this.market || typeof this.market.candles !== "function") return null;
    /** @type {DayRow[]} */ let days = [];
    try {
      const c = /** @type {Candles} */ (await this.market.candles(symbol, "day"));
      let prev = "";
      for (const b of (c && c.candles) || []) {
        const date = typeof b.t === "string" && /^\d{4}-\d{2}-\d{2}/.test(b.t) ? b.t.slice(0, 10) : num(msOf(b.t)) ? istDate(msOf(b.t)) : "";
        if (!date || date <= prev || !num(b.c) || b.c <= 0) continue;
        days.push({ date, o: num(b.o) ? b.o : b.c, h: num(b.h) ? b.h : b.c, l: num(b.l) ? b.l : b.c, c: b.c, v: num(b.v) ? b.v : 0 });
        prev = date;
      }
    } catch (_) {
      return null;
    }
    if (days.length < 200) return null; // 5-minute candles under another name, or a new listing: not a long history
    const DF = require("./market/dailyfc");
    const today = DF.dailyOf((bars || []).slice(-80)).pop();
    if (today && today.date >= days[days.length - 1].date) {
      while (days.length && days[days.length - 1].date >= today.date) days.pop();
      days.push({ date: today.date, o: today.o, h: today.h, l: today.l, c: today.c, v: today.v || 0 });
    }
    return days;
  }

  /** The card for a stock (cached for a minute), and its calls kept. */
  async card(/** @type {string} */ symbol) {
    const sym = String(symbol || "").toUpperCase().trim();
    if (!/^[A-Z0-9&_.-]{1,30}$/.test(sym)) {
      const e = /** @type {Error & { status?: number, code?: string }} */ (new Error("Unknown stock."));
      e.status = 400;
      e.code = "bad_symbol";
      throw e;
    }
    const now = this.now();
    const hit = this._cache.get(sym);
    if (hit && now - hit.at < 60000) return hit.card;
    const bars = await this.bars(sym);
    const bench = this.bench();
    const days = bench && bench.trend && bench.trend.available ? await this.long(sym, bars) : null;
    const own = /** @type {CallCards & { wider?: () => number }} */ (this); // the app may set how much wider the ranges are
    const card = /** @type {Card} */ (/** @type {unknown} */ (CC.compose({ symbol: sym, bars, days: /** @type {Parameters<typeof CC.compose>[0]["days"]} */ (/** @type {unknown} */ (days)), bench, now, wider: own.wider ? own.wider() : 1 })));
    if (this._cache.size > 200) this._cache.clear();
    this._cache.set(sym, { at: now, card });
    try {
      this.keep(card, bars);
    } catch (err) {
      this.log.error(`[callcard] keep: ${err && err.message ? err.message : err}`);
    }
    return card;
  }

  /** Keep the first card of the session for each horizon (the next day, week and month only: today's is a view). */
  keep(/** @type {Card} */ card, /** @type {Bar[]} */ bars) {
    if (!card || !card.available || !bars.length || !this.docs || typeof this.docs.putItems !== "function") return 0;
    const date = istDate(bars[bars.length - 1].t);
    const have = this._idSet();
    // the last finished close before this session: a split or a bonus later shows in it, and the kept prices follow (1 Jan 2027)
    const before = bars.reduce((/** @type {Bar | null} */ a, b) => (istDate(b.t) < date ? b : a), null);
    const ref = before ? { date: istDate(before.t), c: before.c } : undefined;
    /** @type {ListRow[]} */ const out = [];
    for (const f of card.horizons) {
      if (!f.h) continue;
      const id = `${card.symbol}|${date}|${f.h}`;
      if (have.has(id)) continue;
      out.push({
        id,
        symbol: card.symbol,
        date,
        h: f.h,
        horizon: f.id,
        at: card.at,
        ref,
        from: f.from,
        direction: f.direction,
        pUp: f.pUp,
        predPct: num(f.mid) && num(f.from) ? r3((f.mid / f.from - 1) * 100) : null,
        low68: f.range68 && f.range68.low,
        high68: f.range68 && f.range68.high,
        low90: f.range90 && f.range90.low,
        high90: f.range90 && f.range90.high,
        stop: f.stop,
        targets: (f.targets || []).map((t) => t.price),
        tradeable: Boolean(f.tradeable),
        layer: f.layer,
        proven: Boolean(f.proven),
      });
    }
    // the trend block's outlooks (a month and two months ahead): their own kept calls, marked so that they are never
    // counted with the horizons'
    for (const f of (card.trend && card.trend.available && card.trend.ahead) || []) {
      const id = `${card.symbol}|${date}|T${f.h}`;
      if (have.has(id) || !num(f.from)) continue;
      out.push({ id, trend: true, symbol: card.symbol, date, h: f.h, horizon: `trend:${f.id}`, at: card.at, ref, from: f.from, direction: f.direction, pUp: f.pUp, predPct: num(f.mid) ? r3((f.mid / f.from - 1) * 100) : null, low68: f.range68 && f.range68.low, high68: f.range68 && f.range68.high, low90: f.range90 && f.range90.low, high90: f.range90 && f.range90.high, stop: null, targets: [], tradeable: false, layer: /** @type {NonNullable<Card["trend"]>} */ (card.trend).layer, proven: Boolean(f.proven) });
    }
    if (out.length) {
      this.docs.putItems(COLLECTION, out);
      for (const r of out) have.add(r.id);
    }
    return out.length;
  }

  /** Calls whose horizon has passed and which are not scored yet. */
  due() {
    const today = istDate(this.now());
    const key = `${today}|${this._idSet().size}|${this._scored}`;
    if (this._due && this._due.key === key) return this._due.list;
    const list = this._dueNow(today);
    this._due = { key, list };
    return list;
  }

  _dueNow(/** @type {string} */ today) {
    // 31 Dec 2026: due when its h-th SESSION has closed (score() reads whole days before today only). It counted calendar days, so a
    // call looked late from the evening before it could be scored, and a week's call for days: the duty said "behind" with nothing to do.
    /** @type {Map<string, string>} */ const ends = new Map();
    const endOf = (/** @type {string} */ date, /** @type {number} */ h) => {
      const k = `${date}|${h}`;
      if (!ends.has(k)) {
        let d = date;
        for (let i = 0; i < h; i += 1) d = nextTradingDay(d);
        ends.set(k, d);
      }
      return /** @type {string} */ (ends.get(k));
    };
    return (this.docs.items(COLLECTION) || []).filter((r) => !r.actual && !r.unread && r.date < today && endOf(r.date, r.h) < today);
  }

  /** Score the due calls from daily closes (stored history first, then the market's daily candles). */
  async score() {
    const due = this.due();
    /** @type {Map<string, ListRow[]>} */ const by = new Map();
    for (const r of due) {
      if (!by.has(r.symbol)) by.set(r.symbol, []);
      /** @type {ListRow[]} */ (by.get(r.symbol)).push(r);
    }
    /** @type {ListRow[]} */ const done = [];
    /** @type {ListRow[]} */ const set = [];
    for (const [symbol, list] of by) {
      /** @type {DayRow[]} */ let closes = [];
      try {
        closes = await this._closes(symbol, list);
      } catch (_) {
        /* not read: asked again, until it is given up below */
      }
      for (const r of list) {
        const at = closes.findIndex((d) => d.date === r.date);
        const k = at < 0 ? closes.findIndex((d) => d.date > r.date) - 1 : at;
        if (k < 0 || k + r.h >= closes.length) {
          // 2 Jan 2027: a stock whose closes can not be had (renamed, suspended, a day missing) was asked for every six hours for ever, and the
          // duty stood "behind". After a fortnight past its horizon the call is set aside: it counts for nothing, either way
          if (r.date < istDate(this.now() - (14 + 2 * r.h) * DAY)) set.push({ ...r, unread: istDate(this.now()) });
          continue;
        }
        const path = closes.slice(k + 1, k + r.h + 1);
        const end = path[path.length - 1];
        const up = r.direction === "up";
        // 1 Jan 2027: the closes are read on today's share; a call kept before a split or a bonus is set on the same scale
        const x = scaleOf(r, closes, k);
        const from = r.from * x;
        const stop = num(r.stop) ? r.stop * x : null;
        const first = (r.targets || [])[0];
        const t1 = num(first) ? first * x : null;
        const actual = {
          date: end.date,
          close: end.c,
          movePct: r3((end.c / from - 1) * 100),
          in68: num(r.low68) ? end.c >= r.low68 * x && end.c <= Number(r.high68) * x : null,
          in90: num(r.low90) ? end.c >= r.low90 * x && end.c <= Number(r.high90) * x : null,
          hitStop: r.direction && num(stop) ? path.some((d) => (up ? d.l <= stop : d.h >= stop)) : null,
          hitT1: r.direction && num(t1) ? path.some((d) => (up ? d.h >= t1 : d.l <= t1)) : null,
        };
        done.push({ ...r, actual });
      }
    }
    if (done.length || set.length) {
      this.docs.putItems(COLLECTION, [...done, ...set]);
      this._scored += 1;
    }
    return { scored: done.length, waiting: due.length - done.length - set.length };
  }

  async _closes(/** @type {string} */ symbol, /** @type {ListRow[]} */ list) {
    const h = this._store();
    const DF = require("./market/dailyfc");
    /** @type {DayRow[]} */ let days = [];
    try {
      if (h && (typeof h.record !== "function" || h.record(symbol))) {
        const keep = wholeSessions(h.bars(symbol) || []);
        /** @type {Bar[]} */ const all = [];
        for (const d of [...keep.keys()].sort()) all.push(.../** @type {Bar[]} */ (keep.get(d)));
        days = DF.dailyOf(all);
      }
    } catch (_) {
      days = [];
    }
    const oldest = list.reduce((a, r) => (r.date < a ? r.date : a), "9999");
    // every call of the list, not only the oldest: a newer one past the end of the stored bars was never asked for anywhere else
    const enough = days.length && days[0].date <= oldest && list.every((r) => days.filter((d) => d.date > r.date).length >= r.h);
    if (!enough && this.market && typeof this.market.candles === "function") {
      const span = Math.ceil((this.now() - Date.parse(`${oldest}T00:00:00+05:30`)) / DAY) + 5;
      const c = /** @type {Candles} */ (await this.market.candles(symbol, "day", { days: Math.min(400, Math.max(10, span)) }));
      days = ((c && c.candles) || [])
        .map((b) => ({ date: istDate(msOf(b.t)), o: b.o, h: b.h, l: b.l, c: b.c }))
        .filter((d) => num(d.c))
        .sort((a, z) => (a.date < z.date ? -1 : 1));
    }
    // a session still being written today is not a close
    const today = istDate(this.now());
    return days.filter((d) => d.date < today);
  }

  /** The live record: scored calls per horizon (the forecast bench gives the full figures). */
  live() {
    const all = this.docs.items(COLLECTION) || [];
    const row = (/** @type {ListRow[]} */ list, /** @type {number} */ h) => {
      const s = /** @type {(ListRow & { actual: Actual })[]} */ (list.filter((r) => r.h === h && r.actual));
      const lean = s.filter((r) => r.direction && Math.abs(r.actual.movePct) >= 0.05);
      const hits = lean.filter((r) => (r.direction === "up") === r.actual.movePct > 0).length;
      const b68 = s.filter((r) => r.actual.in68 !== null);
      return { h, kept: list.filter((r) => r.h === h).length, scored: s.length, leaning: lean.length, hitPct: lean.length ? r2((hits / lean.length) * 100) : null, band68Pct: b68.length ? r2((b68.filter((r) => r.actual.in68).length / b68.length) * 100) : null };
    };
    const calls = all.filter((r) => !r.trend);
    const outlooks = all.filter((r) => r.trend);
    return { rows: [1, 5, 21].map((h) => row(calls, h)), trend: [21, 42].map((h) => row(outlooks, h)), from: all.reduce((a, r) => (!a || r.date < a ? r.date : a), null) };
  }
}

module.exports = { CallCards, COLLECTION };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("./robot/history").HistoryStore>} HistoryStore */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {import("./types/market").Bar} Bar */
/** @typedef {{ docs: FileDocs, market?: MarketService | null, history?: () => HistoryStore | null, bench?: () => Parameters<typeof CC.compose>[0]["bench"], now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ date: string, o: number, h: number, l: number, c: number, v?: number, t?: number, last?: number }} DayRow */
/** @typedef {{ unread?: string, id: string, symbol: string, date: string, h: number, horizon: string, at: string, ref?: { date: string, c: number }, from: number, direction: string | null, pUp: number, predPct: number | null, low68: number | null | undefined, high68: number | null | undefined, low90: number | null | undefined, high90: number | null | undefined, stop: number | null | undefined, targets: number[], tradeable: boolean, layer: string, proven: boolean, actual?: Actual, trend?: boolean }} ListRow */
/** @typedef {{ date: string, close: number, movePct: number, in68: boolean | null, in90: boolean | null, hitStop: boolean | null, hitT1: boolean | null }} Actual */
/** @typedef {{ candles?: { t: unknown, o: number, h: number, l: number, c: number, v: number }[] } | null} Candles */
/** @typedef {{ low: number | null, high: number | null }} Range */
/** @typedef {{ id: string, h: number, from: number, direction: string | null, pUp: number, mid?: number, range68?: Range | null, range90?: Range | null, stop?: number | null, targets?: { price: number }[], tradeable?: boolean, layer: string, proven?: boolean }} CardHorizon */
/** @typedef {{ symbol: string, available: boolean, at: string, horizons: CardHorizon[], trend?: { available: boolean, layer: string, ahead?: CardHorizon[] } }} Card what market/callcard composes, as far as it is kept here */
