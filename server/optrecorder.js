"use strict";
// The option recorder (4 December 2026): keeps the option chain minute by minute, by itself, so open interest, PCR, implied
// volatility, max pain and the writing walls can be measured on the bench later — today they are read live only, and
// nothing that is not stored can be backtested honestly.
//
//   READS    on a trading day from 9:15 to 15:30, with the Zerodha session on:
//              · NIFTY and BANK NIFTY: every minute, the nearest expiry, ATM ± 12 strikes, and the near future
//              · every F&O stock in the NIFTY 100 and the watchlist: every 5 minutes, ATM ± 5 strikes, and its future
//            The stocks' contracts are grouped into requests of up to 480 instruments, so a 5-minute round is a handful
//            of quote requests — far inside Zerodha's limits, and queued behind the desk's own requests.
//   KEEPS    one record per session on the store's cold shelf ("option_tape", in the database, not in memory), saved every
//            five minutes and at the close; a restart reads the morning back. About two years are kept. Each session's
//            closing summary per underlying goes into market/option-days.json (the IV percentile reads it).
//   NEVER    places an order or asks an AI model. It reads quotes only.

const OT = require("./market/optiontape");
const T = require("./market/tapeflow");

const COLD = "option_tape";
const INDEX = "market/option-tape-index.json";
const DAYS = "market/option-days.json";
const INDEXES = ["NIFTY", "BANKNIFTY"];
const MAX_STOCKS = 150;
const CHUNK = 480;
const SAVE_MS = 5 * 60000;
const KEEP_SESSIONS = 500;
const KEEP_CLOSES = 400;
const STOCK_EVERY = 5; // minutes
const TRIES = 3; // a minute whose reading failed is asked for again, ten seconds apart (30 Dec 2026)
const IST = 5.5 * 3600 * 1000;
const SYMBOL_RE = /^[A-Z0-9][A-Z0-9&._-]{0,24}$/;

const { num, istDate } = require("./figures");
const iso = (/** @type {number} */ ms) => new Date(ms).toISOString();
const weekday = (/** @type {string} */ date) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d !== 0 && d !== 6;
};

class OptionRecorder {
  /**
   * @param market    the MarketService (_call(k => k.quotes(keys)), derivatives(), mode(), watchlist())
   * @param universe  () → the NIFTY 100 symbols
   */
  constructor(/** @type {ConstructorArgs} */ { market, docs, universe = () => [], isTradingDay = weekday, now = () => Date.now(), log = console }) {
    this.market = market;
    this.docs = docs;
    this.universe = universe;
    this.isTradingDay = isTradingDay;
    this.now = now;
    this.log = log;
    this.timer = null;
    this.day = null;
    /** @type {Map<string, Plan>} */ this.plans = new Map(); // name → plan (today's)
    this._slot = -1;
    /** @type {{ slot: number, n: number } | null} */ this._try = null; // the tries at the minute in hand
    this._dirty = false;
    this._savedAt = 0;
    this._busy = false;
    this._idx = null;
    this._rev = 0;
    this.lastError = "";
    /** @type {StatsState} */ this.stats = { rounds: 0, failed: 0, lastAt: null, lastChains: 0, lastMs: 0, requests: 0 };
  }

  _connected() {
    try {
      return typeof this.market.mode === "function" && this.market.mode() === "kite";
    } catch (_) {
      return false;
    }
  }

  _index() {
    if (!this._idx) this._idx = this.docs.read(INDEX, null) || { days: {} };
    return this._idx;
  }

  _saveIndex() {
    this._rev += 1;
    this.docs.write(INDEX, this._idx);
  }

  fingerprint() {
    return `${this._rev}|${this.day ? `${this.day.date}:${this.day.taken}` : ""}|${this._connected()}`;
  }

  /** F&O stocks to read: the NIFTY 100 and the watchlist, those that have options. */
  _stocks(/** @type {ListRow[]} */ list) {
    const fno = new Set(list.filter((x) => x.y === "CE").map((x) => x.n));
    /** @type {Set<string>} */ const set = new Set();
    for (const src of [() => this.universe() || [], () => (this.market.watchlist ? this.market.watchlist() : [])]) {
      try {
        for (const s of src()) if (SYMBOL_RE.test(s) && fno.has(s)) set.add(s);
      } catch (_) {
        /* that list is not ready */
      }
    }
    return [...set].slice(0, MAX_STOCKS);
  }

  async _quotes(/** @type {string[]} */ keys) {
    /** @type {Record<string, { last: number }>} */ const raw = {};
    for (let i = 0; i < keys.length; i += CHUNK) {
      this.stats.requests += 1;
      Object.assign(raw, await this.market._call((/** @type {{ quotes: (keys: string[]) => Promise<Record<string, object>> }} */ k) => k.quotes(keys.slice(i, i + CHUNK))));
    }
    return raw;
  }

  /** One round: the indices always, the stocks on every fifth minute; kept under the minute it came back in. @returns chains recorded */
  async round(/** @type {number} */ slot) {
    const day = this.day;
    if (!day) return 0;
    const started = this.now();
    const today = day.date;
    const closedToday = slot >= T.SLOTS - 1;
    /** @type {ListRow[]} */ let list;
    try {
      list = /** @type {ListRow[]} */ (/** @type {unknown} */ (await this.market.derivatives()));
    } catch (err) {
      this.stats.failed += 1;
      day.failed = (day.failed || 0) + 1;
      this.lastError = `contract list: ${err && err.message ? err.message : err}`;
      return 0;
    }
    const names = [...INDEXES, ...(slot % STOCK_EVERY === 0 ? this._stocks(list) : [])];
    try {
      // the prices first, to centre the strikes
      const spotKey = (/** @type {string} */ n) => `NSE:${OT.INDEX_SPOT[n] || n}`;
      const spots = await this._quotes(names.map(spotKey));
      /** @type {{ plan: Plan, sp: number }[]} */ const plans = [];
      for (const n of names) {
        const q = spots[spotKey(n)];
        const sp = q && num(q.last) && q.last > 0 ? q.last : null;
        if (!sp) continue;
        let plan = this.plans.get(n);
        if (!plan || plan.date !== today || OT.offCentre(plan, sp)) {
          plan = /** @type {Plan} */ (/** @type {unknown} */ (OT.planOne(list, n, sp, today, { strikes: INDEXES.includes(n) ? 12 : 5, closedToday })));
          if (plan) this.plans.set(n, { ...plan, date: today });
          plan = this.plans.get(n);
        }
        if (plan && plan.date === today) plans.push({ plan, sp });
      }
      const raw = await this._quotes(plans.flatMap(({ plan }) => OT.keysOf(plan)));
      let n = 0;
      const got = this.now(); // 30 Dec 2026: a request can wait half a minute for its turn; what it brings is true when it comes
      const at = iso(got);
      const then = T.slotOf(got);
      if (then >= 0) for (const { plan, sp } of plans) if (OT.put(day, plan, then, OT.reading(plan, sp, raw, got), at)) n += 1;
      if (n) {
        this._slot = then;
        if (!day.slots) day.slots = [...new Set(Object.values(day.chains).flatMap((c) => c.rows.map((/** @type {Shape} */ r) => r.slot)))];
        if (!day.slots.includes(then)) day.slots.push(then);
        this._dirty = true;
        this.stats.rounds += 1;
        this.stats.lastAt = at;
        this.stats.lastChains = n;
        this.stats.lastMs = got - started;
        this.lastError = "";
      } else {
        this.stats.failed += 1;
        day.failed = (day.failed || 0) + 1;
      }
      return n;
    } catch (err) {
      this.stats.failed += 1;
      day.failed = (day.failed || 0) + 1;
      this.lastError = `${iso(this.now())} ${err && err.message ? err.message : err}`;
      return 0;
    }
  }

  async _open(/** @type {string} */ date) {
    let day = null;
    const rec = typeof this.docs.coldGet === "function" ? await this.docs.coldGet(COLD, date) : null; // not answered: the next tick asks again
    try {
      day = OT.unpack(rec);
    } catch (_) {
      day = null;
    }
    this.day = day || OT.emptyDay(date);
    this.plans = new Map();
    this._slot = -1;
    this._dirty = false;
  }

  async _save() {
    const day = this.day;
    if (!day || !day.taken || typeof this.docs.coldPut !== "function") return;
    const slot = istDate(this.now()) === day.date ? T.slotOf(this.now()) : -1;
    day.missed = Math.max(0, (slot >= 0 ? slot + 1 : T.SLOTS) - (day.slots || []).length); // minutes of the session with no reading
    const rec = await OT.packAsync(day);
    // one attempt: the minute's reading must not wait for a database that is away; the session stays marked unsaved and the next tick tries again
    await /** @type {InstanceType<typeof import("./docs").MongoDocs>} */ (/** @type {unknown} */ (this.docs)).coldPut(COLD, day.date, rec, { most: 1 });
    this._index().days[day.date] = { date: day.date, taken: day.taken, chains: rec.chains, bytes: rec.z.length, first: day.first, last: day.last, missed: day.missed };
    this._saveIndex();
    // the closing summary per underlying, for the IV percentile
    const closes = this.docs.read(DAYS, {}) || {};
    for (const [name, c] of Object.entries(OT.closeOf(day))) {
      const list = (closes[name] || []).filter((/** @type {Shape2} */ x) => x.date !== c.date);
      list.push(c);
      list.sort((/** @type {Shape2} */ a, /** @type {Shape2} */ z) => (a.date < z.date ? -1 : 1));
      closes[name] = list.slice(-KEEP_CLOSES);
    }
    this.docs.write(DAYS, closes);
    this._dirty = false;
    this._savedAt = this.now();
  }

  async _prune() {
    const idx = this._index();
    const dates = Object.keys(idx.days).sort();
    const old = dates.slice(0, Math.max(0, dates.length - KEEP_SESSIONS));
    if (!old.length || typeof this.docs.coldRemove !== "function") return;
    await this.docs.coldRemove(COLD, old);
    for (const d of old) delete idx.days[d];
    this._saveIndex();
  }

  async tickOnce() {
    if (this._busy) return;
    this._busy = true;
    try {
      const now = this.now();
      const date = istDate(now);
      const slot = T.slotOf(now);
      const open = this.isTradingDay(date) && slot >= 0;
      if (open && this._connected()) {
        if (!this.day || this.day.date !== date) await this._open(date);
        if (slot !== this._slot) {
          if (!this._try || this._try.slot !== slot) this._try = { slot, n: 0 };
          this._try.n += 1;
          if (this._try.n <= TRIES) await this.round(slot);
        }
        if (this._dirty && (now - this._savedAt >= SAVE_MS || slot >= T.SLOTS - 1)) await this._save();
      } else if (this.day) {
        if (this._dirty) await this._save();
        if (this.day.date !== date) {
          this.day = null;
          this._slot = -1;
          await this._prune();
        }
      }
    } finally {
      this._busy = false;
    }
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tickOnce().catch((err) => {
        this.lastError = err.message;
        this.log.error(`[option-recorder] ${err.message}`);
      });
    }, 10000);
    if (this.timer.unref) this.timer.unref();
  }

  /** Stop and put what is in memory on the shelf. */
  async stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this._dirty) await this._save().catch(() => {});
  }

  async dayOf(/** @type {string} */ date) {
    if (this.day && this.day.date === date) return this.day;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date)) || typeof this.docs.coldGet !== "function") return null;
    return OT.unpack(await this.docs.coldGet(COLD, date));
  }

  async csv(/** @type {string} */ date) {
    const day = await this.dayOf(date);
    return day ? OT.csv(day) : null;
  }

  /** An underlying's kept closes and where today's ATM IV ranks among them. */
  history(/** @type {string} */ symbol) {
    const name = { "NIFTY 50": "NIFTY", "NIFTY BANK": "BANKNIFTY" }[symbol] || symbol;
    const closes = ((this.docs.read(DAYS, {}) || {})[name] || []).slice(-252);
    let nowIv = null;
    if (this.day && this.day.chains[name]) {
      const rows = this.day.chains[name].rows;
      for (let j = rows.length - 1; j >= 0 && nowIv === null; j -= 1) if (rows[j].sum && num(rows[j].sum.atmIv)) nowIv = rows[j].sum.atmIv;
    }
    const last = closes[closes.length - 1] || null;
    const iv = nowIv !== null ? nowIv : last ? last.atmIv : null;
    const before = nowIv !== null ? this.day.date : last ? last.date : "9999-12-31";
    const pct = OT.ivPercentile(closes, iv, before);
    return {
      symbol: name,
      closes,
      atmIv: iv,
      ivPercentile: pct,
      note: pct === null ? `The IV percentile needs 20 recorded sessions; ${closes.length} so far.` : `Today's ATM implied volatility ranks above ${pct}% of the last ${Math.min(252, closes.filter((/** @type {Shape2} */ c) => c.date < before).length)} recorded closes.`,
    };
  }

  status() {
    const idx = this._index();
    const days = Object.values(idx.days).sort((a, z) => (a.date < z.date ? 1 : -1));
    const kb = Math.round(days.reduce((s, d) => s + (d.bytes || 0), 0) / 1024);
    const on = this._connected();
    const today = this.day ? { date: this.day.date, readings: this.day.taken, chains: Object.keys(this.day.chains).length } : null;
    const recording = Boolean(this.day && on && this.stats.lastAt && this.now() - Date.parse(this.stats.lastAt) < 3 * 60000);
    return {
      state: recording ? "recording" : on ? "standing-by" : "needs-zerodha",
      detail: recording ? `${/** @type {{ chains: number }} */ (today).chains} chains, ${/** @type {{ readings: number }} */ (today).readings} readings today` : on ? "records from 9:15 to 15:30 on trading days" : "waits for the Zerodha login",
      what: "NIFTY and BANK NIFTY option chains every minute (ATM ± 12 strikes), and every F&O stock in the NIFTY 100 and the watchlist every 5 minutes (ATM ± 5): prices, open interest, volume, the futures' OI, and the chain's summary (PCR, max pain, ATM IV, skew, straddle, walls).",
      today,
      stored: { sessions: days.length, kb },
      days: days.slice(0, 60).map((d) => ({ date: d.date, readings: d.taken, chains: d.chains, missed: num(d.missed) ? d.missed : null, kb: Math.round((d.bytes || 0) / 1024) })),
      stats: { ...this.stats },
      lastError: this.lastError,
    };
  }
}

module.exports = { OptionRecorder, COLD, DAYS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {import("./market/optiontape").PlanOneCe} PlanOneCe */
/** @typedef {import("./market/optiontape").PlanOnePe} PlanOnePe */
/** @typedef {import("./market/optiontape").ReadingSum} ReadingSum */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {NonNullable<Awaited<ReturnType<OptionRecorder["_quotes"]>>>} QuotesOut */
/** @typedef {{ market: MarketService, docs: FileDocs, universe?: () => string[] | null, isTradingDay?: (d: string) => boolean, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ n: string, y: string, e: string, k: number, s: string, l: number }} ListRow */
/** @typedef {{ slot: number, set: number, sp: number, fu: number, foi: number, ce: number[][], pe: number[][], sum: ReadingSum }} Shape */
/** @typedef {{ date: string, spot: number, atmIv: number, pcr: number, maxPain: number, straddle: number, skew: number, foi: number }} Shape2 */
/** @typedef {{ rounds: number, failed: number, lastAt: string | null, lastChains: number, lastMs: number, requests: number }} StatsState */
/** @typedef {Parameters<typeof OT.keysOf>[0] & { date: string }} Plan */
