"use strict";
const { Voice } = require("./messages");
const { isOpenAt } = require("./market/nse-holidays");
// Price alerts that fire with no page open.
//
// The open terminal already checks alerts on every tick. This watcher does the same on the server
// during NSE hours (9:15 AM – 3:30 PM IST on a trading day) while Zerodha is connected and alerts
// are waiting. It records a crossing once (the same record the page uses, so a second report changes
// nothing), and sends a Telegram message when that is set up. An open page shows it as usual.
//
// 30 Dec 2026: only the price of one moment in 15 seconds was looked at, so a touch between two looks was never seen. Now the
// stream's ticks are watched (the alerts' stocks are asked of it), and every 15 seconds the day's high and low are compared with
// those of the last look: the exchange's own record of every trade, also while the stream was away. And a message Telegram did
// not take was lost; it is now kept, through a restart too, and tried five times in about four minutes.
//
// It only reads prices. It lives outside server/ai, which holds no timers.

const IST = 5.5 * 3600 * 1000;
const EVERY_MS = 15000;
const TRIES = 5; // then the message is given up; the bell in the app has shown the alert from the first moment
const UNSENT = "market/alerts-unsent.json";
const STREAM = { mode: "quote", priority: "watchlist" };
const { istDate, upTo2 } = require("./figures");

/** 9:15 AM to 3:30 PM IST on a trading day of NSE's calendar; a special session's own hours. */
const nseOpen = isOpenAt;

const rs = (/** @type {number} */ x) => `₹${upTo2(Number(x))}`;
// 1 Jan 2027 (docs/architecture/76, point 24): an alert on a crossing of the day's VWAP has a level that moves, so neither the
// stream's ticks nor the day's high and low are read against the price it was set at: each look reads it against the VWAP of then.
const moving = (/** @type {PriceAlert} */ a) => a.on === "vwap";
const reached = (/** @type {PriceAlert} */ a, /** @type {number} */ price) => !moving(a) && price > 0 && (a.dir === "above" ? price >= a.price : price <= a.price);
const crossedVwap = (/** @type {PriceAlert} */ a, /** @type {number} */ last, /** @type {number} */ vwap) => last > 0 && vwap > 0 && (a.dir === "above" ? last > vwap : last < vwap);
const AFTER_MS = 15 * 60000; // "what followed": the price a quarter of an hour after an alert fired
const AFTER_LATE_MS = 20 * 60000; // later than this the look was missed (the server was away), and nothing is written

class AlertWatch {
  constructor(/** @type {ConstructorArgs} */ { market, notifier, docs = null, now = () => Date.now(), log = console, every = EVERY_MS }) {
    this.market = market;
    this.notifier = notifier;
    this.docs = docs;
    this.now = now;
    this.voice = new Voice({ now });
    this.log = log;
    this.every = every;
    this.timer = null;
    /** @type {(() => unknown)[]} */ this.beside = []; // other short looks on this same 15-second timer (server/ops-watch.js)
    this.busy = false;
    /** @type {LastState} */ this.last = { at: null, checked: 0, fired: 0, error: "" };
    /** @type {Map<string, { day: string, edge: number }>} */ this.edges = new Map(); // alert id → { day, edge }: the day's high (or low) at the last look
    /** @type {Map<number, PriceAlert[]>} */ this.byToken = new Map(); // stream token → the alerts waiting on it
    /** @type {Unsent[]} */
    this.unsent = (docs && docs.read(UNSENT, [])) || []; // [{ id, text, tries, next }]
    this.sending = false;
    this._onTick = (/** @type {Tick} */ t) => this._heard(t);
    this._mine = ""; // the alert this watch is marking as reached just now
    this._onAlerts = (/** @type {{ what: string, id?: string }} */ ev) => {
      if (!ev) return;
      if (ev.what === "fired") this._seenElsewhere(/** @type {string} */ (ev.id));
      else this.tick().catch(() => {}); // set or removed: looked at now
    };
  }

  start() {
    if (this.timer) return;
    if (this.market.ticker) this.market.ticker.on("tick", this._onTick);
    if (this.market.events) this.market.events.on("alerts", this._onAlerts);
    this.timer = setInterval(() => {
      this.tick().catch(() => {});
      for (const look of this.beside) {
        try {
          look();
        } catch (err) {
          this.log.error(`[watch] ${err && err.message ? err.message : err}`);
        }
      }
    }, this.every);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.market.ticker) this.market.ticker.off("tick", this._onTick);
    if (this.market.events) this.market.events.off("alerts", this._onAlerts);
    this._follow([]);
  }

  status() {
    return { running: Boolean(this.timer), marketOpen: nseOpen(this.now()), ...this.last, unsent: this.unsent.length };
  }

  /** Ask the stream for the stocks of the waiting alerts, and let go of those no alert waits on. */
  _follow(/** @type {PriceAlert[]} */ waiting) {
    const { ticker } = this.market;
    if (!ticker || typeof this.market._token !== "function") return;
    /** @type {Map<number, PriceAlert[]>} */ const next = new Map();
    for (const a of waiting) {
      const t = this.market._token(a.symbol);
      if (t) next.set(t, [...(next.get(t) || []), a]);
    }
    const add = [...next.keys()].filter((t) => !this.byToken.has(t));
    const drop = [...this.byToken.keys()].filter((t) => !next.has(t));
    this.byToken = next;
    if (add.length) ticker.subscribe(add, STREAM);
    if (drop.length) ticker.unsubscribe(drop, STREAM);
  }

  /** One price from the stream. */
  _heard(/** @type {Tick} */ t) {
    const list = this.byToken.get(t.token);
    if (!list) return;
    const hit = list.filter((/** @type {PriceAlert} */ a) => !a.firedAt && reached(a, t.last));
    if (!hit.length || !nseOpen(this.now())) return;
    this.byToken.set(
      t.token,
      list.filter((/** @type {PriceAlert} */ a) => !hit.includes(a))
    );
    for (const a of hit) {
      try {
        this._fire(a, t.last, t.last);
      } catch (_) {
        /* removed a moment ago */
      }
    }
    this._deliver().catch(() => {});
  }

  /** Did the day's high (or low) reach the alert since the last look? Then that high (or low), else 0. */
  _touched(/** @type {PriceAlert} */ a, /** @type {DayRange} */ q, /** @type {number} */ now) {
    const today = istDate(now);
    // before a stock's first trade of the day its quote may still carry the last session's high and low
    if (!q || !String(q.time || "").startsWith(today)) return 0;
    const edge = Number(a.dir === "above" ? q.high : q.low);
    if (!(edge > 0)) return 0;
    const was = this.edges.get(a.id);
    this.edges.set(a.id, { day: today, edge });
    // an alert that waited since before the open is reached by any trade of the day; one set during it, only by a later one
    if (!was || was.day !== today) return Date.parse(a.createdAt) < Date.parse(`${today}T09:15:00+05:30`) && reached(a, edge) ? edge : 0;
    return edge !== was.edge && reached(a, edge) ? edge : 0;
  }

  /**
   * An open page saw it first (31 Dec 2026): the phone is told all the same. A page reports the auction's price at 9:08, before this
   * watch looks, so an alert reached by the opening gap was marked as done and no message ever went out.
   */
  _seenElsewhere(/** @type {string} */ id) {
    if (!id || id === this._mine || !this.notifier || this.unsent.some((m) => m.id === id)) return;
    const a = (this.market.alerts().alerts || []).find((/** @type {PriceAlert} */ x) => x.id === id);
    if (!a || !a.firedAt) return;
    const at = Number(a.firedPrice) > 0 ? a.firedPrice : a.price;
    this._word(a, at, at);
    this._deliver().catch(() => {});
  }

  /** Recorded once; the message waits in `unsent` until it is taken. @returns the alert, or null when a page saw it first */
  _fire(/** @type {PriceAlert} */ a, /** @type {number} */ price, /** @type {number} */ last) {
    this._mine = a.id;
    let r;
    try {
      r = this.market.fireAlert(a.id, price);
    } finally {
      this._mine = "";
    }
    if (!r.first) return null;
    this._word(a, price, last);
    return r.alert;
  }

  _word(/** @type {PriceAlert} */ a, /** @type {number} */ price, /** @type {number} */ last) {
    if (this.notifier) {
      const side = `${a.dir === "above" ? "at or above" : "at or below"} ${rs(a.price)}`;
      const what = moving(a) ? `crossed ${a.dir === "above" ? "above" : "below"} today's VWAP (now ${rs(last)})` : price === last ? `is at ${rs(last)} — ${side}` : `touched ${rs(price)} — ${side} (now ${rs(last)})`;
      this.unsent.push({ id: a.id, text: this.voice.price({ symbol: a.symbol, what, note: a.note }), tries: 0, next: 0 });
      this._keep();
    }
  }

  _keep() {
    if (this.docs) this.docs.write(UNSENT, this.unsent);
  }

  /** Send what waits. A message leaves the list when it was taken, when no phone is set up for it, or after five tries. */
  async _deliver() {
    if (this.sending) return;
    this.sending = true;
    try {
      let due;
      while ((due = this.unsent.find((/** @type {Unsent} */ m) => m.next <= this.now()))) {
        const m = due;
        const r = /** @type {{ sent: boolean, reason?: string }} */ (await /** @type {Pick<Notifier, "send">} */ (this.notifier).send(m.text, "alerts", { again: m.tries > 0 }).catch((err) => ({ sent: false, reason: err.message })));
        m.tries += 1;
        const nobody = !r.sent && (r.reason === "not_configured" || r.reason === "switched_off");
        if (r.sent || nobody || m.tries >= TRIES) {
          this.unsent = this.unsent.filter((/** @type {Unsent} */ x) => x !== m);
          if (!nobody && typeof this.market.alertSent === "function") this.market.alertSent(m.id, r.sent ? "" : r.reason);
          if (!r.sent && !nobody) this.log.error(`[alerts] a price alert's message was not taken after ${m.tries} tries: ${r.reason}`);
        } else m.next = this.now() + EVERY_MS * 2 ** (m.tries - 1);
        this._keep();
      }
    } finally {
      this.sending = false;
    }
  }

  /** One look: returns the alerts that fired now. */
  async tick() {
    if (this.busy) return [];
    /** @type {PriceAlert[]} */ const fired = [];
    const now = this.now();
    const on = nseOpen(now) && this.market.mode() === "kite";
    const all = on ? /** @type {PriceAlert[]} */ (this.market.alerts().alerts) : [];
    const waiting = all.filter((a) => !a.firedAt);
    // what followed: an alert that fired a quarter of an hour ago and has no "after" yet
    const owed = typeof this.market.alertAfter === "function" ? all.filter((a) => a.firedAt && a.afterPct === undefined && Number(a.firedPrice) > 0 && now - Date.parse(a.firedAt) >= AFTER_MS) : [];
    if (this.timer || !waiting.length) this._follow(waiting);
    if (waiting.length || owed.length) {
      this.busy = true;
      try {
        const ids = new Set(waiting.map((/** @type {PriceAlert} */ a) => a.id));
        for (const id of this.edges.keys()) if (!ids.has(id)) this.edges.delete(id);
        const symbols = [...new Set([...waiting, ...owed].map((/** @type {PriceAlert} */ a) => a.symbol))].slice(0, 100);
        const q = (await this.market.quotes(symbols)).quotes || {};
        for (const a of owed) {
          const last = q[a.symbol] && Number(q[a.symbol].last);
          const late = now - Date.parse(String(a.firedAt)) > AFTER_LATE_MS;
          // in the alert's own direction: plus is further the way it fired, minus is back through the level
          if (late || last > 0) this.market.alertAfter(a.id, late ? null : ((last - Number(a.firedPrice)) / Number(a.firedPrice)) * 100 * (a.dir === "above" ? 1 : -1));
        }
        for (const a of waiting) {
          const last = q[a.symbol] && Number(q[a.symbol].last);
          if (!(last > 0)) continue;
          const touch = moving(a) ? 0 : this._touched(a, q[a.symbol], now);
          const price = moving(a) ? (crossedVwap(a, last, Number(q[a.symbol].avgPrice)) ? last : 0) : reached(a, last) ? last : touch;
          const alert = price ? this._fire(a, price, last) : null;
          if (alert) fired.push(alert);
        }
        this.last = { at: new Date(this.now()).toISOString(), checked: waiting.length, fired: fired.length, error: "" };
      } catch (err) {
        this.last = { ...this.last, at: new Date(this.now()).toISOString(), error: err && err.message ? err.message : String(err) };
      } finally {
        this.busy = false;
      }
    }
    if (this.unsent.length && this.notifier) await this._deliver();
    return fired;
  }
}

module.exports = { AlertWatch, nseOpen };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("./notify").Notifier>} Notifier */
/** @typedef {import("./market/ticker").BookOfDepth} BookOfDepth */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {{ id: string, symbol: string, dir: string, price: number, note?: string, firedAt: string | null, createdAt: string, firedPrice?: number, on?: string, afterPct?: number | null }} PriceAlert */
/** @typedef {{ market: MarketService, notifier: Pick<Notifier, "send">, docs?: FileDocs | null, now?: () => number, log?: Log, every?: number }} ConstructorArgs */
/** @typedef {{ token: number, last: number, lastQty?: number, avgPrice?: number, volume?: number, buyQty?: number, sellQty?: number, open?: number, high?: number, low?: number, prevClose?: number, lastTradeTime?: number, exchangeTime?: number, bid?: number | null, bidQty?: number | null, ask?: number | null, askQty?: number | null, depth?: BookOfDepth | null, at?: number, polled?: boolean, index?: boolean }} Tick */
/** @typedef {{ last: number, high?: number, low?: number, time?: string | null }} DayRange */
/** @typedef {{ id: string, text: string, tries: number, next: number }} Unsent */
/** @typedef {{ at: string | null, checked: number, fired: number, error: string }} LastState */
