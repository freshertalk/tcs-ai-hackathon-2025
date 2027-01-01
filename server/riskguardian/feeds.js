"use strict";
// Risk Guardian · what the engine is told about one instrument at one moment (docs/architecture/26-risk-guardian.md, section 9).
//
// Reads only: live quotes, today's 1-minute bars, the stored 5-minute history, the recorded option tape and the calibration
// the weekly job wrote. Nothing here can send an order, and no AI model is used.
//   · an NSE stock: the last sessions' stored 5-minute bars + today's 1-minute bars (made into 5-minute bars) → the same
//     "frame" the replay harness reads, so what was tested is what runs;
//   · anything else (futures, options, BSE): no stored history here, so its bars are SAMPLED by the engine itself from the
//     last prices it polls. Until enough exist the trail says so and uses a wide stand-in distance. It is never called
//     calibrated.
// Every answer says how old its price is: the engine holds a stop where it is on a stale price, and never moves it on one.

const M = require("./math");
const P = require("./profile");
const C = require("./context");
const T = require("./trail");
const V = require("./venue");
const L = require("./limits");
const { squareOffAt } = require("../market/session");

const MINUTES = 5;
const HISTORY_SESSIONS = 25; // sessions of stored bars under today's (ATR, the previous day's levels, the 20-session base)
const TODAY_MS = 30000; // today's bars are read again this often
const STALE_MS = 15000; // a price older than this is not acted on
const SAMPLE_KEEP = 400;
const VIX_DAYS = "riskguardian/vix.json";
const dayStart = (/** @type {number} */ ms) => Date.parse(`${M.istDay(ms)}T00:00:00Z`) - M.IST_MS;

class Feeds {
  /**
   * @param market       MarketService: quotes(), minuteBarsBetween(), derivatives(), context()
   * @param history      (symbol) → stored 5-minute bars [{ t, o, h, l, c, v }] (sync or async; [] when none)
   * @param optionIv     (symbol) → at-the-money implied volatility in % a year, or null
   * @param calibration  (symbol) → { profile, params, verdict } | null (what the weekly calibration kept)
   * @param marketProfile () → a blended profile for stocks with too little history of their own, or null
   */
  constructor(/** @type {ConstructorArgs} */ { market, history = null, optionIv = null, calibration = null, marketProfile = null, docs = null, now = () => Date.now(), log = console } = /** @type {ConstructorArgs} */ ({})) {
    this.market = market;
    this.history = history;
    this.optionIv = optionIv;
    this.calibration = calibration;
    this.marketProfile = marketProfile;
    this.docs = docs;
    this.now = now;
    this.log = log;
    /** @type {Map<string, { day: string, bars: Bar[], all?: Bar[] }>} */ this._hist = new Map(); // symbol → { day, bars }
    /** @type {Map<string, { at: number, bars: Bar[] }>} */ this._today = new Map(); // symbol → { at, bars }
    /** @type {Map<string, { sig: string, frame: Frame }>} */ this._frames = new Map(); // key → { sig, frame }
    /** @type {Map<string, Bar[]>} */ this._samples = new Map(); // key → [{ t, o, h, l, c, v }] (1-minute bars made from polled prices)
    /** @type {Map<string, { day: string, profile: Profile | null }>} */ this._profiles = new Map(); // symbol → { day, profile }
    /** @type {{ day: string, map: Map<string, number>, names?: Set<string> }} */ this._lots = { day: "", map: new Map() };
    /** @type {{ at: number, value: number | null, usual: number | null }} */ this._vix = { at: 0, value: null, usual: null };
  }

  async _stored(/** @type {string} */ symbol, /** @type {number} */ now) {
    const day = M.istDay(now);
    const hit = this._hist.get(symbol);
    if (hit && hit.day === day) return hit.bars;
    /** @type {Bar[]} */ let bars = [];
    try {
      bars = (this.history ? await this.history(symbol) : []) || [];
    } catch (_) {
      bars = [];
    }
    const from = dayStart(now);
    const prior = bars.filter((b) => b.t < from);
    const days = [...new Set(prior.map((b) => M.istDay(b.t)))].slice(-HISTORY_SESSIONS);
    const keep = new Set(days);
    const out = prior.filter((b) => keep.has(M.istDay(b.t)));
    if (this._hist.size > 200) this._hist.clear();
    this._hist.set(symbol, { day, bars: out, all: bars });
    return out;
  }

  async _todayBars(/** @type {string} */ symbol, /** @type {number} */ now) {
    const hit = this._today.get(symbol);
    if (hit && now - hit.at < TODAY_MS && M.istDay(hit.at) === M.istDay(now)) return hit.bars;
    let bars = hit && M.istDay(hit.at) === M.istDay(now) ? hit.bars : [];
    try {
      bars = await this.market.minuteBarsBetween(symbol, dayStart(now), now);
    } catch (_) {
      /* the bars already held stand; the price still comes from the quote */
    }
    if (this._today.size > 200) this._today.clear();
    this._today.set(symbol, { at: now, bars });
    return bars;
  }

  /** The stock's measured profile: the calibration's, else built here from stored history, else the market's, else none. */
  async profileOf(/** @type {string} */ symbol, /** @type {number} */ now) {
    const cal = this.calibration ? this.calibration(symbol) : null;
    if (cal && cal.profile && cal.profile.quality === "calibrated") return { profile: cal.profile, cal };
    const day = M.istDay(now);
    const hit = this._profiles.get(symbol);
    if (hit && hit.day === day) return { profile: hit.profile, cal };
    await this._stored(symbol, now);
    const all = this._hist.get(symbol)?.all || [];
    let profile = all.length ? P.build(all, { symbol, minutes: MINUTES, upTo: dayStart(now) }) : null;
    if (!profile || profile.quality !== "calibrated") {
      const m = this.marketProfile ? this.marketProfile() : null;
      if (m) profile = /** @type {Profile} */ ({ ...m, symbol, own: profile || null });
    }
    if (this._profiles.size > 200) this._profiles.clear();
    this._profiles.set(symbol, { day, profile });
    return { profile, cal };
  }

  async _lot(/** @type {string} */ symbol, /** @type {number} */ now) {
    const day = M.istDay(now);
    if (this._lots.day !== day) {
      /** @type {Map<string, number>} */ const map = new Map();
      /** @type {Set<string>} */ const names = new Set();
      try {
        for (const d of (await this.market.derivatives()) || []) {
          if (d.s) map.set(d.s, Number(d.l) > 0 ? /** @type {number} */ (d.l) : 1);
          if (d.n) names.add(d.n);
        }
      } catch (_) {
        /* without the list a lot of 1 is assumed and said */
      }
      this._lots = { day, map, names };
    }
    return { lot: this._lots.map.get(symbol) || 1, fno: Boolean(this._lots.names && this._lots.names.has(symbol)) };
  }

  async _vixNow(/** @type {number} */ now) {
    if (now - this._vix.at < 60000) return this._vix;
    /** @type {number | null} */ let value = null;
    try {
      const q = (await this.market.quotes(["INDIA VIX"])).quotes["INDIA VIX"];
      if (q && q.last > 0) value = q.last;
    } catch (_) {
      value = null;
    }
    // India VIX against its own usual level: the engine keeps one reading a day itself (the last of the day), and the
    // usual level is the average of the last 20 of them. Until five days are kept there is no scaling, and that is all.
    const day = M.istDay(now);
    if (!this._vixDays) {
      try {
        this._vixDays = (this.docs && this.docs.read(VIX_DAYS, null)?.days) || {};
      } catch (_) {
        this._vixDays = {};
      }
    }
    const past = Object.keys(this._vixDays).filter((d) => d < day).sort().slice(-20).map((d) => this._vixDays[d]).filter((x) => x > 0);
    const usual = past.length >= 5 ? M.mean(past) : null;
    if (Number(value) > 0) {
      this._vixDays[day] = /** @type {number} */ (value);
      if (this.docs && now - (this._vixSavedAt || 0) > 600000) {
        this._vixSavedAt = now;
        const keep = Object.keys(this._vixDays).sort().slice(-60);
        try {
          this.docs.write(VIX_DAYS, { days: Object.fromEntries(keep.map((d) => [d, this._vixDays[d]])) });
        } catch (_) {
          /* kept in memory until it can be written */
        }
      }
    }
    this._vix = { at: now, value, usual };
    return this._vix;
  }

  /** A polled last price added to the engine's own 1-minute bars (instruments without stored history). */
  sample(/** @type {string} */ key, /** @type {number | null} */ given, /** @type {number} */ now) {
    if (!(Number(given) > 0)) return;
    const last = /** @type {number} */ (given);
    const list = this._samples.get(key) || [];
    const t = Math.floor(now / 60000) * 60000;
    const b = list[list.length - 1];
    if (b && b.t === t) {
      b.h = Math.max(b.h, last);
      b.l = Math.min(b.l, last);
      b.c = last;
    } else list.push({ t, o: last, h: last, l: last, c: last, v: 0 });
    if (list.length > SAMPLE_KEEP) list.splice(0, list.length - SAMPLE_KEEP);
    this._samples.set(key, list);
  }

  forget(/** @type {string} */ key) {
    this._samples.delete(key);
    this._frames.delete(key);
  }

  /**
   * Everything the trail needs for one position, now.
   * @param pos - { key, exchange, symbol, product, quantity, last (Zerodha's last price of the position), entryAt }
   * Returns { ok, stale, age, last, bid, ask, tick, tickFrom, lot, upperCircuit, lowerCircuit, frame, i, profile, cal, kind,
   *            source, minutesLeft, squareOffAt, implied, vix, ctx(side, extra) }
   */
  async read(/** @type {Pos} */ pos, /** @type {{ side?: string, extra?: Since }} */ { side = "long", extra = {} } = {}) {
    const now = this.now();
    const kind = L.kindOf(pos.exchange, pos.symbol);
    const nse = pos.exchange === "NSE";
    let q = null;
    let quoteAt = null;
    if (nse) {
      try {
        const got = await this.market.quotes([pos.symbol]);
        q = got.quotes[pos.symbol] || null;
        quoteAt = got.at ? Date.parse(got.at) : null;
      } catch (_) {
        q = null;
      }
    }
    const last = q && q.last > 0 ? q.last : Number(pos.last) > 0 ? pos.last : null;
    const age = q && Number.isFinite(quoteAt) ? Math.max(0, now - Number(quoteAt)) : Number(pos.last) > 0 ? (pos.readAt ? Math.max(0, now - pos.readAt) : 0) : Infinity;
    const depth = q && q.depth ? q.depth : null;
    const bid = depth && depth.b && depth.b[0] && depth.b[0][0] > 0 ? depth.b[0][0] : null;
    const ask = depth && depth.a && depth.a[0] && depth.a[0][0] > 0 ? depth.a[0][0] : null;
    const quoted = depth ? [...(depth.b || []), ...(depth.a || [])].map((l) => l[0]).filter((x) => x > 0) : [];
    const fromBook = M.tickFromQuotes(quoted);
    const safe = V.safeTick(last || pos.average || 0);
    // the book's own grid when it can be read; never finer than what five levels a side show, never a guess finer than safe
    const tick = fromBook && fromBook > 0 ? fromBook : safe;
    const { lot, fno } = await this._lot(pos.symbol, now);
    const cas = nse ? fno : false;
    const sq = squareOffAt(now, { cas: kind === "equity" ? cas : false });

    /** @type {Frame | null} */ let frame = null;
    let i = -1;
    let profile = null;
    let cal = null;
    let source = "none";
    if (nse) {
      const [prior, today, prof] = await Promise.all([this._stored(pos.symbol, now), this._todayBars(pos.symbol, now), this.profileOf(pos.symbol, now)]);
      profile = prof.profile;
      cal = prof.cal;
      const five = M.aggregate(today, MINUTES);
      const bars = prior.concat(five);
      if (bars.length >= 3) {
        const sig = `${bars.length}:${bars[bars.length - 1].t}:${bars[bars.length - 1].c}:${profile ? profile.asOf || profile.quality : ""}`;
        const hit = this._frames.get(pos.key);
        frame = hit && hit.sig === sig ? hit.frame : C.build(bars, { minutes: MINUTES, profile });
        if (!hit || hit.sig !== sig) this._frames.set(pos.key, { sig, frame });
        i = bars.length - 1;
        source = prior.length ? "stored history + today's bars" : "today's bars only";
      }
      // the best and worst price since the position was opened, from finished minutes (a peak between two looks is not lost)
      if (pos.entryAt) {
        const since = today.filter((/** @type {Bar} */ b) => b.t >= Number(pos.entryAt));
        if (since.length) extra = { hiSince: Math.max(...since.map((b) => b.h)), loSince: Math.min(...since.map((b) => b.l)), ...extra };
      }
    } else {
      this.sample(pos.key, last, now);
      const mine = this._samples.get(pos.key) || [];
      const five = M.aggregate(mine, MINUTES);
      if (five.length >= 4) {
        const sig = `${five.length}:${five[five.length - 1].t}:${five[five.length - 1].c}`;
        const hit = this._frames.get(pos.key);
        frame = hit && hit.sig === sig ? hit.frame : C.build(five, { minutes: MINUTES, profile: null });
        if (!hit || hit.sig !== sig) this._frames.set(pos.key, { sig, frame });
        i = five.length - 1;
        source = "prices sampled by the engine (no stored history for this instrument)";
      }
    }

    const vix = await this._vixNow(now);
    let implied = null;
    if (nse && this.optionIv && Number(last) > 0) {
      try {
        const iv = this.optionIv(pos.symbol);
        implied = T.impliedMove(/** @type {Parameters<typeof T.impliedMove>[0]} */ (/** @type {unknown} */ ({ iv, last, minutes: MINUTES, vix: vix.value, vixUsual: vix.usual })));
      } catch (_) {
        implied = null;
      }
    }
    const minutesLeft = (sq - now) / 60000;
    const feed = /** @type {Feed} */ ({ ok: Number(last) > 0, stale: !(age <= STALE_MS), age, last, bid, ask, tick, tickFrom: fromBook ? "the order book's own prices" : "a safe grid for this price (the book was not readable)", lot, cas, fno, upperCircuit: q ? q.upperCircuit : null, lowerCircuit: q ? q.lowerCircuit : null, frame, i, profile, cal, kind, source, minutesLeft, squareOffAt: sq, implied, vix: vix.value });
    feed.ctx = (/** @type {string} */ sideOf, /** @type {More} */ more = /** @type {More} */ ({})) => {
      const base = { tick, bid, ask, upperCircuit: feed.upperCircuit, lowerCircuit: feed.lowerCircuit, implied, minutesLeft: pos.product === "MIS" ? minutesLeft : null, profile };
      const hi = Math.max(Number(last), M.num(extra.hiSince) ? extra.hiSince : Number(last));
      const lo = Math.min(Number(last), M.num(extra.loSince) ? extra.loSince : Number(last));
      if (!frame || i < 0) return /** @type {import("./trail").Ctx} */ (/** @type {unknown} */ ({ t: now, last, high: hi, low: lo, levels: [], fading: { on: false, why: [] }, ...base, ...more }));
      return /** @type {import("./trail").Ctx} */ (/** @type {unknown} */ (C.at(frame, i, sideOf, /** @type {Parameters<typeof C.at>[3]} */ (/** @type {unknown} */ ({ last, high: hi, low: lo, ...base, ...more })))));
    };
    return feed;
  }
}

module.exports = { Feeds, MINUTES, STALE_MS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("../market/service").MarketService>} MarketService */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {import("./math").Bar} Bar */
/** @typedef {import("./math").AggregateRow} AggregateRow */
/** @typedef {import("./math").SupertrendRow} SupertrendRow */
/** @typedef {import("./profile").TableOut} TableOut */
/** @typedef {{ market: MarketService, history?: ((symbol: string) => Bar[] | null | Promise<Bar[] | null>) | null, optionIv?: ((symbol: string) => number | null) | null, calibration?: ((symbol: string) => Calibration | null) | null, marketProfile?: (() => Profile | null) | null, docs?: FileDocs | null, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ key: string, exchange: string, symbol: string, product: string, quantity: number, average: number | null, last: number | null, readAt: number, entryAt: number }} Pos */
/** @typedef {ReturnType<typeof import("./context").build>} Frame */
/** @typedef {import("./profile").Profile & { own?: import("./profile").Profile | null }} Profile */
/** @typedef {{ profile?: Profile | null, params?: object | null, verdict?: { accepted?: boolean } | null }} Calibration what the weekly calibration kept for a stock */
/** @typedef {{ hiSince?: number, loSince?: number }} Since the best and worst price since the position was opened */
/** @typedef {{ costPerShare: number, fallbackPct: number, tightenAll?: number | null }} More */
/** @typedef {{ ok: boolean, stale: boolean, age: number, last: number | null, bid: number | null, ask: number | null, tick: number, tickFrom: string, lot: number, cas: boolean, fno: boolean, upperCircuit: number | null, lowerCircuit: number | null, frame: Frame | null, i: number, profile: Profile | null, cal: Calibration | null, kind: string, source: string, minutesLeft: number, squareOffAt: number, implied: number | null, vix: number | null, ctx: (sideOf: string, more?: More) => import("./trail").Ctx }} Feed one instrument at one moment */
