"use strict";
// The live book: Zerodha's positions, re-priced on every streamed tick — the one source of the day's
// P&L for every screen (the top bar, the positions dock, the daily goal, the Positions page) and for
// the daily goal's own check on the server.
//
//   BASE   Zerodha's positions (GET /portfolio/positions) carry its own P&L figures and the price they
//          were worked out at. They are read when an order update arrives (at once, then 1.5 s and 5 s
//          later — Zerodha's positions catch up with a fill a moment after the order says COMPLETE),
//          every 15 seconds in market hours while a page is looking or the daily goal is on, and every
//          minute outside market hours while a page is looking.
//   TICK   Zerodha's P&L moves in a straight line with the price: quantity × multiplier × the change.
//          So each position is moved from its base by the streamed price for its instrument (any
//          exchange: the stream is keyed by instrument token). A price older than the base is not used.
//   PUSH   every change goes to the pages over the trading stream they already hold open (at most four
//          pushes a second), so nothing on screen waits for a poll.
//
// In market hours it also keeps one index subscribed, so Zerodha's socket stays up and order updates
// (which arrive on it as text frames) keep coming even with no page open and no position held.
//
// It only reads the account and the market. It never places, changes or cancels an order. It lives
// outside server/ai, which holds no timers.
//
//   CHARGES (8 Dec 2026, the owner: "below the P&L display the brokerage+taxes as well and net profit/loss"): the book also
//          carries the day's charges & taxes and the net P&L (trading/daycharges.js — an estimate by Zerodha's published
//          rates). Today's trades are read once when the book starts, again whenever a fill changes the positions (until the
//          trades list agrees with them), and every two minutes in market hours as a safety net; the cost of closing what is
//          open moves with every streamed price, like the P&L.

const { EventEmitter } = require("node:events");
const { nseOpen } = require("../alert-watch");
const { withPriority } = require("../kite-governor"); // 6 Dec 2026: the live book feeds open screens (the "interactive" lane)
const { dayCharges, tradesMatch, fillsSig } = require("./daycharges");

const BASE_MS = 15000; // the base is read this often in market hours (while needed)
const IDLE_MS = 60000; // … and this often outside them (while a page is looking)
const FRESH_MS = 20000; // a base this young serves the daily goal's check without a new read
const EMIT_MS = 250; // at most four pushes a second
const LOOP_MS = 2000;
const AFTER_ORDER = [0, 1500, 5000];
const KEEPALIVE_TOKEN = 256265; // NIFTY 50: keeps the socket (and its order updates) up in market hours
const TRADES_MS = 120000; // today's trades are read again this often in market hours, even with no fill seen (a safety net)
const TRADES_RETRY_MS = 60000; // after a failed read of the trades, the next try waits this long
const TRADES_TRIES = 2; // reads that may disagree with the positions before the trades list is taken as it is

const { num, round2: r2 } = require("../figures");
const keyOf = (/** @type {PricedRow} */ p) => `${p.exchange}:${p.symbol}:${p.product}`;

/**
 * One position at the price `last`, by Zerodha's own formulas: P&L = sell value − buy value +
 * quantity × price × multiplier; the day's M2M and the unrealised part move by the same amount.
 * A closed position (quantity 0) does not move with the price.
 * @returns {Shape}
 */
function reprice(/** @type {Shape} */ p, /** @type {number} */ last) {
  if (!p || p.quantity === 0 || !num(last) || last <= 0) return { ...p, live: false };
  const mult = num(p.multiplier) && p.multiplier > 0 ? p.multiplier : 1;
  const pnl = num(p.sellValue) && num(p.buyValue) ? p.sellValue - p.buyValue + p.quantity * last * mult : (num(p.pnl) ? p.pnl : 0) + (num(p.last) && p.last > 0 ? p.quantity * mult * (last - p.last) : 0);
  // how far the price has moved the P&L since the base: applied to the figures Zerodha gave
  const base = num(p.last) && p.last > 0 ? p.quantity * mult * (last - p.last) : pnl - (num(p.pnl) ? p.pnl : 0);
  return {
    ...p,
    last,
    pnl: r2(pnl),
    m2m: r2((num(p.m2m) ? p.m2m : num(p.pnl) ? p.pnl : 0) + base),
    unrealised: r2((num(p.unrealised) ? p.unrealised : 0) + base),
    live: true,
  };
}

/**
 * The unrealised part of ONE position, as Zerodha's P&L report counts it: what the quantity still held would make or lose
 * at the price — quantity × (price − average) × multiplier. A closed position (quantity 0) has none.
 *
 * Why not Kite's own `unrealised` field (23 Nov 2026): Kite puts the WHOLE P&L of a position in it — also for an intraday
 * position already squared off (quantity 0, `realised` 0, `unrealised` = the day's booked profit), and for an open position
 * that was partly booked. Summed, that showed the day's booked profit as "Unrealised P&L" with nothing open (the Journal
 * read +1.63k where Zerodha's Console read 0). Kite's field is the fallback only when the average or the price is unknown.
 */
function openUnrealised(/** @type {PricedRow} */ p) {
  if (!p || p.quantity === 0) return 0;
  const mult = num(p.multiplier) && p.multiplier > 0 ? p.multiplier : 1;
  if (num(p.average) && p.average > 0 && num(p.last) && p.last > 0) return r2(p.quantity * (p.last - p.average) * mult);
  return num(p.unrealised) ? p.unrealised : 0;
}

/** The day's figures over a set of (re-priced) positions. `day` is the day's M2M, as the goal counts it. */
function totals(/** @type {PricedRow[]} */ rows) {
  const sum = (/** @type {"pnl" | "realised" | "unrealised" | "m2m"} */ f) => r2(rows.reduce((a, p) => a + (num(p[f]) ? p[f] : 0), 0));
  const open = rows.filter((p) => p.quantity !== 0);
  // open positions only (see openUnrealised); the rest of the P&L is booked
  const unrealisedOpen = r2(open.reduce((a, p) => a + openUnrealised(p), 0));
  return {
    day: r2(rows.reduce((a, p) => a + (num(p.m2m) ? p.m2m : num(p.pnl) ? p.pnl : 0), 0)),
    pnl: sum("pnl"),
    realised: sum("realised"),
    // Kite's own fields, summed as before (kept for anything that reads them)
    unrealisedKite: sum("unrealised"),
    // Zerodha's P&L-report meaning: open positions only — 0 when nothing is open
    unrealised: unrealisedOpen,
    // booked today = the P&L that is not unrealised (Kite reports `realised` 0 for squared-off intraday positions)
    booked: r2(sum("pnl") - unrealisedOpen),
    open: open.length,
    closed: rows.length - open.length,
    // every open position is moving with the stream (true with none open: nothing can be out of date)
    live: open.every((p) => p.live),
  };
}

class LiveBook extends EventEmitter {
  constructor(/** @type {ConstructorArgs} */ { trading, market, now = () => Date.now(), log = console, isOpen = nseOpen, every = BASE_MS, idleEvery = IDLE_MS, emitMs = EMIT_MS, loopMs = LOOP_MS, afterOrder = AFTER_ORDER, keepAliveToken = KEEPALIVE_TOKEN, tradesEvery = TRADES_MS }) {
    super();
    this.setMaxListeners(200);
    this.trading = trading;
    this.market = market;
    this.now = now;
    this.log = log;
    this.isOpen = isOpen;
    this.every = every;
    this.idleEvery = idleEvery;
    this.emitMs = emitMs;
    this.loopMs = loopMs;
    this.afterOrder = afterOrder;
    this.keepAliveToken = keepAliveToken;
    this.tradesEvery = tradesEvery;
    // today's trades, for the day's charges (see CHARGES above): null until read
    /** @type {Trade[] | null} */ this.trades = null;
    this._tradesSig = null; // the positions' fills (fillsSig) the trades list was last taken for
    this._tradesAt = 0;
    this._tradesFailAt = 0;
    this._tradesTries = 0;
    /** @type {(Positions & { at: number }) | null} */ this.base = null;
    this.error = "";
    /** @type {Map<number, { last: number, at: number }>} */ this.prices = new Map(); // token → { last, at }
    /** @type {Set<number>} */ this.subscribed = new Set(); // tokens this book holds on the ticker
    this.keepAlive = false;
    this.watchers = 0;
    this.needed = () => false; // set by the app: true while the daily goal is on
    /** @type {NodeJS.Timeout[]} */ this.timers = [];
    /** @type {NodeJS.Timeout[]} */ this._after = [];
    /** @type {NodeJS.Timeout | null} */ this._emitTimer = null;
    this._sentAt = -Infinity; // when the book was last pushed
    this._busy = null;
    this._onTick = (/** @type {{ token: number, last: number }} */ t) => this._tick(t);
    this._onState = (/** @type {{ state: string, reason: string }} */ s) => {
      if (!s || s.state !== "live") {
        // a price is only used while the stream is live: until it is back the base's prices stand
        if (this.prices.size) {
          this.prices.clear();
          this._push();
        }
      }
    };
    this._offOrders = null;
  }

  /* ------------------------------------------------------------------ running */
  start() {
    if (this.timers.length) return;
    const tk = this.market && this.market.ticker;
    if (tk) {
      tk.on("tick", this._onTick);
      tk.on("state", this._onState);
    }
    // order updates: straight from the trading service's listeners (its stream() would also send a
    // "hello" with the account's status, which this does not need); never a reason for the app not to start
    try {
      if (this.trading && this.trading._listeners instanceof Set) {
        const fn = (/** @type {object} */ u) => this._order(u);
        this.trading._listeners.add(fn);
        this._offOrders = () => this.trading._listeners.delete(fn);
      } else if (this.trading && typeof this.trading.stream === "function") {
        this._offOrders = this.trading.stream((ev) => {
          if (ev && ev.type === "order") this._order(ev.update);
        });
      }
    } catch (err) {
      this.log.error(`[livebook] order updates not followed: ${err && err.message ? err.message : err}`);
    }
    const t = setInterval(() => withPriority("interactive", () => this._loop()).catch(() => {}), this.loopMs);
    if (t.unref) t.unref();
    this.timers.push(t);
  }

  stop() {
    this.timers.forEach((t) => clearInterval(t));
    this.timers = [];
    this._after.forEach((t) => clearTimeout(t));
    this._after = [];
    if (this._emitTimer) clearTimeout(this._emitTimer);
    this._emitTimer = null;
    const tk = this.market && this.market.ticker;
    if (tk) {
      tk.off("tick", this._onTick);
      tk.off("state", this._onState);
    }
    if (this._offOrders) this._offOrders();
    this._offOrders = null;
    this._hold([]);
    this._keep(false);
  }

  _connected() {
    try {
      return Boolean(this.trading.status().connected);
    } catch (_) {
      return false;
    }
  }

  async _loop() {
    const connected = this._connected();
    const open = this.isOpen(this.now());
    this._keep(connected && open);
    if (!connected) {
      this._forgetTrades();
      if (this.base) {
        this.base = null;
        this.error = "";
        this._hold([]);
        this._push(true);
      }
      return;
    }
    const want = this.watchers > 0 || (open && this.needed());
    const gap = open ? this.every : this.idleEvery;
    if (want && (!this.base || this.now() - this.base.at >= gap)) await this.refresh();
  }

  /** In market hours one index stays subscribed, so the socket — and the order updates on it — stay up. */
  _keep(/** @type {boolean} */ on) {
    const tk = this.market && this.market.ticker;
    if (!tk || on === this.keepAlive) return;
    this.keepAlive = on;
    if (on) tk.subscribe([this.keepAliveToken]);
    else tk.unsubscribe([this.keepAliveToken]);
  }

  /** Hold exactly these tokens on the ticker (the open positions'); let the rest go. */
  _hold(/** @type {number[]} */ tokens) {
    const tk = this.market && this.market.ticker;
    const next = new Set(tokens.filter((t) => Number.isInteger(t) && t > 0));
    const add = [...next].filter((t) => !this.subscribed.has(t));
    const drop = [...this.subscribed].filter((t) => !next.has(t));
    if (tk) {
      if (add.length) tk.subscribe(add);
      if (drop.length) tk.unsubscribe(drop);
    }
    drop.forEach((t) => this.prices.delete(t));
    this.subscribed = next;
  }

  /** An order changed: read the positions now, and again as Zerodha's book catches up with the fill. */
  _order(/** @type {object | null | undefined} */ u) {
    if (!u) return;
    this._after.forEach((t) => clearTimeout(t));
    this._after = this.afterOrder.map((ms) => {
      const t = setTimeout(() => this.refresh().catch(() => {}), ms);
      if (t.unref) t.unref();
      return t;
    });
  }

  _tick(/** @type {{ token: number, last: number }} */ t) {
    if (!t || !this.subscribed.has(t.token) || !num(t.last)) return;
    const was = this.prices.get(t.token);
    if (was && was.last === t.last) return;
    this.prices.set(t.token, { last: t.last, at: this.now() });
    this._push();
  }

  /* ------------------------------------------------------------------- reads */
  /** Read Zerodha's positions (one read at a time; callers share it). */
  refresh() {
    if (this._busy) return this._busy;
    this._busy = this._refresh().finally(() => {
      this._busy = null;
    });
    return this._busy;
  }

  async _refresh() {
    if (!this._connected()) {
      this.base = null;
      this.error = "";
      this._forgetTrades();
      this._hold([]);
      this._push(true);
      return this.view();
    }
    const take = (/** @type {Positions} */ p) => {
      this.base = { net: (p && p.net) || [], day: (p && p.day) || [], at: this.now(), ...(p && p.unsure ? { unsure: true } : {}) };
      this._hold(this.base.net.filter((x) => x.quantity !== 0).map((x) => Number(x.token)));
    };
    try {
      take(await this.trading.positions());
      const { at } = /** @type {{ at: number }} */ (this.base);
      this.error = "";
      // a price streamed before this read is older than the base: drop it
      for (const [tok, v] of this.prices) if (v.at < at - 1500) this.prices.delete(tok);
    } catch (err) {
      if (err && err.known && Array.isArray(err.known.net)) take(err.known); // the lines that could be read stay on the page, with the reason
      this.error = err && err.message ? err.message : String(err);
    }
    this._push(true);
    // the positions go out first; the day's charges follow as soon as today's trades are read (when a read is due)
    if (this.base && this._tradesDue(this.now())) await this._readTrades();
    return this.view();
  }

  /* ----------------------------------------------------------- today's trades (the day's charges) */
  _forgetTrades() {
    /** @type {Trade[] | null} */ this.trades = null;
    this._tradesSig = null;
    this._tradesAt = 0;
    this._tradesTries = 0;
  }

  /** A read of today's trades is due: never read, a fill changed the positions, or the safety-net interval has passed. */
  _tradesDue(/** @type {number} */ at) {
    if (!this.base || !this.trading || typeof this.trading.trades !== "function") return false;
    if (this._tradesFailAt && at - this._tradesFailAt < TRADES_RETRY_MS) return false;
    if (this.trades === null || fillsSig(this.base.net) !== this._tradesSig) return true;
    return this.isOpen(at) && at - this._tradesAt >= this.tradesEvery;
  }

  /** Read today's trades. A failed read keeps the last list (and its charges); it is tried again a minute later. */
  async _readTrades() {
    const sig = fillsSig(this.base ? this.base.net : []);
    try {
      const trades = await this.trading.trades();
      this.trades = Array.isArray(trades) ? trades : [];
      this._tradesAt = this.now();
      this._tradesFailAt = 0;
      // Zerodha's trades list and its positions catch up with a fill a moment apart: until they agree, the next read of the
      // positions reads the trades again (twice at most; a converted position, say, never agrees and is taken as it is)
      if (tradesMatch(this.trades, this.base ? this.base.net : []) || this._tradesTries >= TRADES_TRIES) {
        this._tradesSig = sig;
        this._tradesTries = 0;
      } else {
        this._tradesTries += 1;
      }
      this._push(true);
    } catch (_) {
      this._tradesFailAt = this.now() || 1;
    }
  }

  _priced(/** @type {Shape[]} */ net) {
    return net.map((p) => {
      const tick = p.quantity !== 0 ? this.prices.get(Number(p.token)) : null;
      return tick ? reprice(p, tick.last) : { ...p, live: false };
    });
  }

  /** Zerodha's positions at the streamed prices, in its own shape: { net, day }. */
  positions() {
    if (!this.base) return null;
    return { net: this._priced(this.base.net), day: this.base.day, ...(this.base.unsure ? { unsure: true } : {}) };
  }

  /**
   * The positions for a check that must not act on old numbers (the daily goal): the live book when its
   * base is young enough, else a fresh read. Errors (not connected…) are thrown as the read throws them.
   */
  async fresh(/** @type {number} */ maxAge = FRESH_MS) {
    if (!this.base || this.now() - this.base.at > maxAge || this.error) {
      await this.refresh();
      // the read failed: fail as the read itself would, rather than judge the day on an old base
      if (this.error || !this.base) return this.trading.positions();
    }
    return this.positions();
  }

  /**
   * What the pages are sent.
   * @returns {ViewResult}
   */
  view() {
    const tk = this.market && this.market.ticker;
    if (!this.base) return { at: new Date(this.now()).toISOString(), available: false, connected: this._connected(), error: this.error, streaming: Boolean(tk && tk.isLive && tk.isLive()) };
    const rows = this._priced(this.base.net);
    const sums = totals(rows);
    return {
      at: new Date(this.now()).toISOString(),
      available: true,
      connected: true,
      baseAt: new Date(this.base.at).toISOString(),
      error: this.error,
      streaming: Boolean(tk && tk.isLive && tk.isLive()),
      ...sums,
      // 8 Dec 2026: the day's charges & taxes and the net P&L (trading/daycharges.js), at the same streamed prices; null until
      // today's trades have been read
      charges: this.trades ? dayCharges({ trades: this.trades, positions: rows, day: sums.day }) : null,
      chargesAt: this.trades && this._tradesAt ? new Date(this._tradesAt).toISOString() : null,
      positions: rows.map((p) => ({ key: keyOf(p), ...p, unrealisedOpen: openUnrealised(p) })),
    };
  }

  /* ----------------------------------------------------------------- pushing */
  _push(/** @type {boolean} */ now = false) {
    if (!this.listenerCount("book")) return;
    if (now) {
      if (this._emitTimer) clearTimeout(this._emitTimer);
      this._emitTimer = null;
      this._send();
      return;
    }
    if (this._emitTimer) return;
    // 29 Dec 2026: the first change after a quiet moment goes out at once (it used to wait the whole gap); only changes that
    // follow within `emitMs` of the last push are gathered. The limit, one push per `emitMs`, is the same.
    const wait = Math.max(0, Math.min(this.emitMs, this._sentAt + this.emitMs - performance.now()));
    this._emitTimer = setTimeout(() => {
      this._emitTimer = null;
      this._send();
    }, wait);
    if (this._emitTimer.unref) this._emitTimer.unref();
  }

  _send() {
    this._sentAt = performance.now();
    this.emit("book", this.view());
  }

  /** A page wants the live book: `send(view)` on every change until the returned function is called. */
  watch(/** @type {(v: ViewOut) => boolean} */ send) {
    this.watchers += 1;
    this.on("book", send);
    if (this.base) send(this.view());
    if (!this.base || this.now() - this.base.at > FRESH_MS) this.refresh().catch(() => {});
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.watchers = Math.max(0, this.watchers - 1);
      this.off("book", send);
    };
  }
}

module.exports = { LiveBook, reprice, totals, keyOf, openUnrealised };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("./service").TradingService>} TradingService */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {import("./daycharges").DayChargesOut} DayChargesOut */
/** @typedef {NonNullable<ReturnType<LiveBook["_priced"]>>[number]} PricedRow */
/** @typedef {import("../types/trading").Position & { key?: string, unrealisedOpen?: number }} Shape */
/** @typedef {{ trading: TradingService, market: MarketService, now?: () => number, log?: Log, isOpen?: (ms: number) => boolean, every?: number, idleEvery?: number, emitMs?: number, loopMs?: number, afterOrder?: number[], keepAliveToken?: number, tradesEvery?: number }} ConstructorArgs */
/** @typedef {NonNullable<ReturnType<LiveBook["view"]>>} ViewOut */
/** @typedef {import("../types/trading").Positions} Positions */
/** @typedef {{ at: string, available: boolean, connected: boolean, baseAt?: string, error: string, streaming: boolean, day?: number, pnl?: number, realised?: number, unrealisedKite?: number, unrealised?: number, booked?: number, open?: number, closed?: number, live?: boolean, charges?: DayChargesOut | null, chargesAt?: string | null, positions?: Shape[] }} ViewResult */
/** @typedef {import("../types/trading").Trade} Trade */
