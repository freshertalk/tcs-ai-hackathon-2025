"use strict";
// What is left of a trade once its position is closed (1 Jan 2027, the owner; docs/architecture/69-trailing-stops-and-controls.md).
//
// "Once position is closed, instantly all pending orders … anything related to that trade will be cancelled automatically." The closing
// rule (service.js sweep) already withdraws the closing orders sent from here. This goes further: every order still waiting in that stock,
// intraday, on that exchange, whoever placed it and on whichever side: a stop or a target placed in Kite's own app, the rest of an entry
// that filled in part, an entry meant to add to the trade.
//
//   · a trade is over when both of Zerodha's books say nothing is held any more (the positions, with the fills of the order book counted);
//   · an order belongs to it when it was waiting while the position was open, or was placed before the fill that closed it. One placed
//     afterwards is a new trade and is left alone; so is every order in a stock that was never held today;
//   · a position that turned over in one fill (long to short) is a trade closed as well: what would now ADD to the new one is withdrawn;
//   · it only cancels. Nothing is ever sent, changed or closed from here. Delivery, futures and options are not touched.

/** @param {{ exchange: string, symbol: string, product: string }} o */
const keyOf = (o) => `${o.exchange}:${o.symbol}:${o.product}`;
const cash = (/** @type {{ exchange: string, product: string }} */ o) => o.product === "MIS" && (o.exchange === "NSE" || o.exchange === "BSE");
const BY = "trading (closed trade)";
const IDLE_TURNS = 3; // with nothing held and nothing heard, every third turn of the clock is enough
const AGAIN_MS = 1200; // after a fill the books are looked at once more: the positions can be a moment behind

class ClosedTrade {
  constructor(/** @type {Desk} */ desk) {
    this.desk = desk;
    /** What waited in a stock while it was held, and which way it was held. @type {Map<string, { side: number, ids: Set<string> }>} */
    this.held = new Map();
    /** @type {Promise<Done> | null} */ this._run = null;
    /** @type {NodeJS.Timeout[]} */ this._timers = [];
    this._turn = 0;
    /** @type {Set<string>} */ this._told = new Set(); // an order that could not be cancelled is said once
    /** What was withdrawn, without a stock's name, for the live report. @type {((what: string, n: number) => void) | null} */
    this.onAct = null;
  }

  /** A fill was heard: looked at in a moment, and once more when Zerodha's positions have caught up. */
  soon() {
    if (this._timers.length) return;
    this._timers = [150, AGAIN_MS].map((ms, i) => {
      const t = setTimeout(() => {
        if (i) this._timers = [];
        this.look().catch((err) => this.desk.log.warn(`[trading] closed trade: ${err && err.message ? err.message : err}`));
      }, ms);
      if (t.unref) t.unref();
      return t;
    });
  }

  /** The clock's turn, every three seconds (service.js startSweeper). */
  turn() {
    this._turn += 1;
    return this.held.size || this._turn % IDLE_TURNS === 0 ? this.look() : Promise.resolve(null);
  }

  stop() {
    for (const t of this._timers) clearTimeout(t);
    this._timers = [];
  }

  look() {
    if (!this._run) {
      this._run = this._look().finally(() => {
        this._run = null;
      });
    }
    return this._run;
  }

  /** @returns {Promise<Done>} */
  async _look() {
    const d = this.desk;
    /** @type {Done} */ const out = { cancelled: [], failed: [] };
    if (!d.mayTidy()) return out;
    const book = await d.orders();
    const waiting = book.filter((o) => cash(o) && d.waits(o));
    const keys = new Set(waiting.map(keyOf));
    for (const k of this.held.keys()) if (!keys.has(k)) this.held.delete(k); // nothing waits there: nothing to withdraw
    for (const key of keys) {
      // never held today and nothing filled: an order on its own, waiting to open a trade
      if (!this.held.has(key) && !book.some((o) => keyOf(o) === key && Number(o.filled) > 0)) continue;
      await d.inTurn(key, () => this._stock(key, out)).catch((/** @type {Error} */ err) => d.log.warn(`[trading] closed trade: ${err && err.message ? err.message : err}`));
    }
    return out;
  }

  /** One stock, in its own queue: never in the middle of an exit that is withdrawing a stop and sending its order. */
  async _stock(/** @type {string} */ key, /** @type {Done} */ out) {
    const d = this.desk;
    const [exchange, symbol, product] = key.split(":");
    const pic = await d.picture({ exchange, symbol, product });
    if (!pic.book) return; // the fills cannot be counted: nothing is withdrawn blind
    const mine = pic.live.filter((o) => d.waits(o));
    const side = Math.sign(pic.adjusted);
    const was = this.held.get(key);
    const ofOld = (/** @type {Order} */ o) => Boolean(was && was.ids.has(String(o.id)));
    /** @type {Order[]} */ let go;
    if (side === 0) {
      // the exchange's time on an order that filled whole is its last fill; on one filled in part and then cancelled it is the cancel, which came
      // later than the close and made an order of the NEXT trade look older than it (1 Jan 2027)
      const closed = Math.max(...pic.book.filter((o) => keyOf(o) === key && Number(o.filled) > 0).map((o) => d.ms(String((o.status === "COMPLETE" && o.exchangeAt) || o.placedAt || ""))).filter(Number.isFinite), -Infinity);
      go = mine.filter((o) => ofOld(o) || d.ms(String(o.placedAt || "")) < closed);
    } else {
      // turned over: what closed the old position would now add to the new one. The order that turned it, filled in part, is the owner's new trade
      go = was && was.side === -side ? mine.filter((o) => ofOld(o) && !(Number(o.filled) > 0) && (o.side === "BUY" ? 1 : -1) === side) : [];
    }
    for (const o of go) {
      if (!d.mayTidy()) break; // switched OFF by hand meanwhile: nothing more is sent
      try {
        await d.cancel(o, `${symbol}: the position is closed`);
        out.cancelled.push({ id: String(o.id), symbol });
      } catch (err) {
        out.failed.push({ id: String(o.id), symbol, error: err && err.message ? err.message : String(err) });
      }
    }
    const gone = out.cancelled.filter((x) => go.some((o) => String(o.id) === x.id));
    const bad = out.failed.filter((x) => go.some((o) => String(o.id) === x.id) && !this._told.has(x.id));
    if (gone.length) {
      d.notice({ level: "info", symbol, title: `${symbol}: closed, ${gone.length === 1 ? "its waiting order is" : `its ${gone.length} waiting orders are`} cancelled`, text: `${go.filter((o) => gone.some((x) => x.id === String(o.id))).map((o) => `${o.side} ${o.pending || o.quantity} ${o.type}`).join(", ")}. Nothing of this trade is left at the exchange.` });
      this._act("cancelled", gone.length);
    }
    for (const x of bad) {
      this._told.add(x.id);
      d.notice({ level: "danger", symbol, title: `${symbol}: an order of a closed trade is still waiting`, text: `Order ${x.id} could not be cancelled (${x.error.slice(0, 160)}). It is tried again; if it fills it opens a new position. Check Kite.` });
      this._act("refused", 1);
    }
    const rest = mine.filter((o) => !gone.some((x) => x.id === String(o.id)));
    if (side !== 0) this.held.set(key, { side, ids: new Set(rest.map((o) => String(o.id))) });
    else if (!out.failed.some((x) => go.some((o) => String(o.id) === x.id))) this.held.delete(key);
  }

  _act(/** @type {string} */ what, /** @type {number} */ n) {
    try {
      if (this.onAct) this.onAct(what, n);
    } catch (_) {
      /* counting never stops a cancel */
    }
  }
}

module.exports = { ClosedTrade, BY };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/trading").Order} Order */
/** @typedef {{ cancelled: { id: string, symbol: string }[], failed: { id: string, symbol: string, error: string }[] }} Done */
/**
 * What it needs of the trading service.
 * @typedef {{
 *   log: { warn: (text: string) => void }, mayTidy: () => boolean, orders: () => Promise<Order[]>, waits: (o: Order) => boolean,
 *   picture: (p: { exchange: string, symbol: string, product: string }) => Promise<{ adjusted: number, book: Order[] | null, live: Order[] }>,
 *   inTurn: <T>(key: string, fn: () => Promise<T>) => Promise<T>, cancel: (o: Order, why: string) => Promise<unknown>,
 *   notice: (n: { level: string, symbol: string, title: string, text: string }) => void, ms: (at: string) => number,
 * }} Desk
 */
