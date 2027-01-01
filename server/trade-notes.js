"use strict";
// What your own orders did, told to your phone (1 Jan 2027): bought or sold short, added, part closed, closed with its profit or loss, the
// stop that rests, the trailing stop that locks a gain in, an order that was refused. For every order of the account, from DrishtiAI and
// from Kite alike: it listens to Zerodha's own order updates and sends nothing to Zerodha.
//
//   EXACT        the figures come from Zerodha's list of today's trades, read once when the fills of a stock have been quiet for three
//                seconds (one message for an order that filled in ten pieces). A trade list that lags is read again; the message waits
//                rather than guess. What an overnight holding cost is not in that list: its result is then left to the Positions page.
//   NOT A FLOOD  a trailing stop moves all day: it is told when it first stands past the entry, then at most once in 15 minutes and only
//                when a good deal more is locked in. The same refusal is told once in ten minutes.
//   HARMLESS     it runs after the fill, beside the order path: a fault here is logged and nothing else.
//
// The words are messages.js's. What is open is kept, so a restart neither repeats nor forgets.

const { num, istDate } = require("./figures");
const { dayCharges } = require("./trading/daycharges");

const NAME = "notify/trade-notes.json"; // { day, open: { "NSE:SBIN:MIS": Open }, told: { orderId: 1 } }
const QUIET_MS = 3000;
const TRIES = 5;
const TRAIL_MS = 15 * 60000;
const REFUSED_MS = 10 * 60000;
const OVER = new Set(["COMPLETE", "CANCELLED", "REJECTED"]);

/**
 * A position, trade by trade, at average cost: what it was before the orders `ids`, what it is after them, and what its round trip has made.
 * @param start  the shares carried into the day (their cost is not known here)
 */
function walk(/** @type {Trade[]} */ trades, /** @type {Set<string>} */ ids, /** @type {number} */ start = 0) {
  let qty = start;
  let avg = /** @type {number | null} */ (null);
  let gross = /** @type {number | null} */ (start ? null : 0);
  /** @type {Trade[]} */ let legs = [];
  let before = /** @type {{ qty: number, avg: number | null } | null} */ (null);
  /** @type {{ qty: number, gross: number | null, legs: Trade[], avg: number | null, side: string }[]} */ const trips = []; // finished by these orders
  let done = 0; // shares these orders closed, and what that part made
  let part = /** @type {number | null} */ (0);
  let [value, count] = [0, 0];
  for (const t of trades) {
    const mine = ids.has(t.orderId);
    if (mine && !before) before = { qty, avg };
    let left = t.side === "BUY" ? t.quantity : -t.quantity;
    if (mine) {
      value += t.quantity * t.price;
      count += t.quantity;
    }
    if (qty && Math.sign(left) !== Math.sign(qty)) {
      const n = Math.min(Math.abs(left), Math.abs(qty));
      const made = avg === null ? null : (t.price - avg) * n * Math.sign(qty);
      gross = gross === null || made === null ? null : gross + made;
      if (mine) {
        done += n;
        part = part === null || made === null ? null : part + made;
      }
      legs.push({ ...t, quantity: n });
      const side = qty > 0 ? "long" : "short";
      qty += Math.sign(left) * n;
      left -= Math.sign(left) * n;
      if (!qty) {
        if (mine) trips.push({ qty: n, gross, legs, avg, side });
        legs = [];
        gross = 0;
        avg = null;
      }
    }
    if (left) {
      avg = qty === 0 ? t.price : avg === null ? null : (avg * Math.abs(qty) + t.price * Math.abs(left)) / (Math.abs(qty) + Math.abs(left));
      qty += left;
      legs.push({ ...t, quantity: Math.abs(left) });
    }
  }
  return { before: before || { qty, avg }, after: { qty, avg }, trips, closed: done, part, price: count ? value / count : 0, count };
}

/** After charges, by Zerodha's published rates (an estimate); null when the result itself is not known. */
const netOf = (/** @type {number | null} */ gross, /** @type {Trade[]} */ legs) => {
  if (gross === null) return null;
  const c = dayCharges({ trades: legs, positions: [], day: gross });
  return c && num(c.net) ? c.net : null;
};

class TradeNotes {
  /**
   * @param voice     messages.js Voice
   * @param send      (text) → a promise
   * @param wanted    () → would anybody receive it now?
   * @param trades    async () → today's trades
   * @param rows      () → the live book's positions: for what was open before this was listening
   * @param capital   () → the trading capital or null · day () → the day's result after charges, or null
   */
  constructor(/** @type {ConstructorArgs} */ { voice, send, wanted = () => true, trades, rows = () => [], capital = () => null, day = () => null, docs = null, now = () => Date.now(), log = console, quiet = QUIET_MS }) {
    this.voice = voice;
    this.send = send;
    this.wanted = wanted;
    this.trades = trades;
    this.rows = rows;
    this.capital = capital;
    this.day = day;
    this.docs = docs;
    this.now = now;
    this.log = log;
    this.quiet = quiet;
    /** @type {Kept} */ this.d = (docs && docs.read(NAME, null)) || { day: "", open: {}, told: {} };
    /** @type {Map<string, Group>} */ this.groups = new Map();
    /** @type {Map<string, number>} */ this.refused = new Map();
    /** @type {Set<string>} */ this.stopIds = new Set();
  }

  /** One of Zerodha's order updates. Never throws. */
  order(/** @type {Update} */ o) {
    try {
      if (!o || !o.order_id || !/^(NSE|BSE)$/.test(String(o.exchange || "NSE")) || !this.wanted()) return;
      const today = istDate(this.now());
      if (this.d.day !== today) this.d = { day: today, open: Object.fromEntries(Object.entries(this.d.open || {}).filter(([k]) => !k.endsWith(":MIS"))), told: {} }; // no intraday position outlives its day
      const st = String(o.status || "").toUpperCase();
      const filled = Number(o.filled_quantity) || (st === "COMPLETE" ? Number(o.quantity) : 0) || 0;
      const key = `${o.exchange || "NSE"}:${o.tradingsymbol}:${o.product || "MIS"}`;
      const stop = /^SL/.test(String(o.order_type || "").toUpperCase());
      if (stop && st === "TRIGGER PENDING") {
        this.stopIds.add(o.order_id);
        return this._stop(key, String(o.transaction_type), Number(o.trigger_price));
      }
      if (!OVER.has(st) || this.d.told[o.order_id]) return;
      if (!filled) return st === "REJECTED" ? this._refusal(key, o) : undefined;
      this.d.told[o.order_id] = 1;
      const g = this.groups.get(key) || /** @type {Group} */ ({ want: {}, stop: false, limit: false, tries: 0, timer: null });
      g.want[o.order_id] = filled;
      g.stop = g.stop || stop || this.stopIds.has(o.order_id);
      g.limit = String(o.order_type).toUpperCase() === "LIMIT";
      g.tries = 0;
      this.groups.set(key, g);
      this._later(key, g);
    } catch (err) {
      this.log.error(`[trade-notes] ${err && err.message ? err.message : err}`);
    }
  }

  _later(/** @type {string} */ key, /** @type {Group} */ g) {
    if (g.timer) clearTimeout(g.timer);
    g.timer = setTimeout(() => this.settle(key).catch((err) => this.log.error(`[trade-notes] ${err && err.message ? err.message : err}`)), this.quiet);
    if (g.timer.unref) g.timer.unref();
  }

  /** The fills of one stock have come to rest: read the trades and say what became of the position. */
  async settle(/** @type {string} */ key) {
    const g = this.groups.get(key);
    if (!g) return;
    if (g.timer) clearTimeout(g.timer);
    const ids = new Set(Object.keys(g.want));
    const [exchange, symbol, product] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1, key.lastIndexOf(":")), key.slice(key.lastIndexOf(":") + 1)];
    /** @type {Trade[] | null} */ const all = await Promise.resolve()
      .then(() => this.trades())
      .catch(() => null);
    if (this.groups.get(key) !== g) return;
    const mine = (all || []).filter((t) => t.exchange === exchange && t.symbol === symbol && t.product === product);
    const have = [...ids].every((id) => mine.reduce((s, t) => s + (t.orderId === id ? t.quantity : 0), 0) >= g.want[id]);
    if (!have && (g.tries += 1) < TRIES) return this._later(key, g);
    if (Object.keys(g.want).length !== ids.size) return this._later(key, g); // another order filled while the list was read
    this.groups.delete(key);
    if (!have) return this._send(this.voice.note({ level: "ok", title: `${symbol}: your order filled`, text: "Zerodha's list of trades is late, so the figures are on the Positions page." }));
    const order = mine.map((t, i) => ({ t, i })).sort((a, b) => String(a.t.at || "").localeCompare(String(b.t.at || "")) || a.i - b.i).map((x) => x.t);
    const row = this.rows().find((r) => `${r.exchange}:${r.symbol}:${r.product}` === key);
    const w = walk(order, ids, (row && Number(row.overnight)) || 0);
    this._told(key, symbol, product, g, w);
  }

  _told(/** @type {string} */ key, /** @type {string} */ symbol, /** @type {string} */ product, /** @type {Group} */ g, /** @type {ReturnType<typeof walk>} */ w) {
    const was = this.d.open[key];
    const side = w.after.qty > 0 ? "long" : "short";
    const now = this.now();
    if (product === "CNC" && w.after.qty < 0) {
      // shares from the demat account: what they cost is not in today's trades
      delete this.d.open[key];
      return this._send(this.voice.note({ level: "ok", title: `Sold ${w.count} ${symbol} from your holdings`, text: `At ₹${Math.round(w.price * 100) / 100}. Its profit is on the Journal after the day.` }));
    }
    for (const t of w.trips) {
      const first = was && num(was.first) && num(was.avg) ? Math.abs(/** @type {number} */ (was.avg) - /** @type {number} */ (was.first)) * Math.max(was.most || 0, t.qty) : null;
      const entry = was && num(was.avg) ? was.avg : t.avg;
      const at = t.legs[0] && Date.parse(`${String(t.legs[0].at || "").replace(" ", "T")}+05:30`);
      const end = t.legs.length && Date.parse(`${String(t.legs[t.legs.length - 1].at || "").replace(" ", "T")}+05:30`);
      this._send(this.voice.closed({ symbol, side: t.side, qty: w.trips.length > 1 ? t.qty : Math.min(w.closed, t.qty) || t.qty, entry: num(t.avg) ? t.avg : entry, price: w.price, net: netOf(t.gross, t.legs), gross: t.gross, by: g.stop ? "stop" : "order", risk: first, capital: this.capital(), minutes: at && end && end >= at ? (end - at) / 60000 : null, day: this.day() }));
    }
    if (!w.after.qty) {
      delete this.d.open[key];
      return this._keep();
    }
    const total = Math.abs(w.after.qty);
    const avg = num(w.after.avg) ? w.after.avg : w.price;
    const turned = w.before.qty && Math.sign(w.before.qty) !== Math.sign(w.after.qty);
    const fresh = !w.before.qty || turned || w.trips.length;
    const kept = !fresh && was ? was : null;
    const waiting = this.d.wait && this.d.wait[key];
    const stop = kept && num(kept.stop) ? kept.stop : num(waiting) ? waiting : null;
    if (this.d.wait) delete this.d.wait[key];
    this.d.open[key] = { side, avg, qty: total, most: Math.max(total, (kept && kept.most) || 0), stop, first: kept && num(kept.first) ? kept.first : stop, past: Boolean(kept && kept.past), said: (kept && kept.said) || 0, saidStop: kept ? kept.saidStop : null, at: kept ? kept.at : now };
    if (turned) this._send(this.voice.reversed({ symbol, side, qty: total, price: w.price, avg }));
    else if (fresh) this._send(this.voice.opened({ symbol, side, qty: total, price: avg, product, stop, limit: g.limit }));
    else if (total > Math.abs(w.before.qty)) this._send(this.voice.opened({ symbol, side, qty: w.count - w.closed, price: w.price, total, avg, added: true, product, stop }));
    else {
      const gross = w.part;
      const at = num(w.before.avg) ? w.before.avg : null;
      const leg = /** @type {Trade} */ ({ orderId: "a", exchange: key.slice(0, key.indexOf(":")), symbol, product, quantity: w.closed, price: at || 0, side: side === "long" ? "BUY" : "SELL" });
      this._send(this.voice.reduced({ symbol, side, qty: w.closed, left: total, price: w.price, net: gross === null || !at ? null : netOf(gross, [leg, { ...leg, orderId: "b", price: w.price, side: side === "long" ? "SELL" : "BUY" }]) }));
    }
    return this._keep();
  }

  /** A stop order rests at Zerodha, or rests somewhere else than before. */
  _stop(/** @type {string} */ key, /** @type {string} */ orderSide, /** @type {number} */ at) {
    if (!(at > 0)) return;
    const symbol = key.slice(key.indexOf(":") + 1, key.lastIndexOf(":"));
    const closes = orderSide === "SELL" ? "long" : "short";
    let p = this.groups.has(key) ? null : this.d.open[key];
    if (!p && !this.groups.has(key)) {
      const r = this.rows().find((x) => `${x.exchange}:${x.symbol}:${x.product}` === key && x.quantity);
      if (r && num(r.average) && r.average > 0) p = this.d.open[key] = { side: r.quantity > 0 ? "long" : "short", avg: r.average, qty: Math.abs(r.quantity), most: Math.abs(r.quantity), stop: null, first: null, past: false, said: 0, saidStop: null, at: this.now() };
    }
    if (!p) {
      this.d.wait = { ...(this.d.wait || {}), [key]: at }; // its entry is being read: the two go in one message
      return;
    }
    if (p.side !== closes || p.stop === at) return;
    const had = p.stop;
    const past = p.side === "long" ? at > p.avg : at < p.avg;
    p.stop = at;
    if (!num(p.first) && !past) p.first = at;
    const of = { symbol, side: p.side, stop: at, avg: p.avg, qty: p.qty };
    const now = this.now();
    const gain = (/** @type {number} */ s) => (p.side === "long" ? s - p.avg : p.avg - s);
    if (past && !p.past) {
      p.past = true;
      Object.assign(p, { said: now, saidStop: at });
      this._send(this.voice.stopMoved({ ...of, first: true }));
    } else if (!num(had)) this._send(this.voice.stopPlaced(of));
    else if (past && num(p.saidStop) && now - p.said >= TRAIL_MS && gain(at) >= 1.25 * gain(/** @type {number} */ (p.saidStop))) {
      Object.assign(p, { said: now, saidStop: at });
      this._send(this.voice.stopMoved(of));
    }
    this._keep();
  }

  _refusal(/** @type {string} */ key, /** @type {Update} */ o) {
    const why = String(o.status_message || "").slice(0, 200);
    const id = `${key}:${o.transaction_type}:${why}`;
    const now = this.now();
    if (now - (this.refused.get(id) || -Infinity) < REFUSED_MS) return;
    if (this.refused.size > 200) this.refused.clear();
    this.refused.set(id, now);
    const open = this.d.open[key];
    this._send(this.voice.rejected({ symbol: String(o.tradingsymbol), side: String(o.transaction_type), qty: Number(o.quantity) || 0, why, closing: Boolean(open && (open.side === "long") === (o.transaction_type === "SELL")) }));
  }

  _send(/** @type {string} */ text) {
    Promise.resolve()
      .then(() => this.send(text))
      .catch((err) => this.log.error(`[trade-notes] ${err && err.message ? err.message : err}`));
  }

  _keep() {
    if (this.docs) this.docs.write(NAME, this.d);
  }
}

module.exports = { TradeNotes, walk };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./messages").Voice>} Voice */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {import("./types/trading").Trade} Trade */
/** @typedef {{ side: string, avg: number, qty: number, most: number, stop: number | null, first: number | null, past: boolean, said: number, saidStop: number | null, at: number }} Open */
/** @typedef {{ day: string, open: Record<string, Open>, told: Record<string, number>, wait?: Record<string, number> }} Kept */
/** @typedef {{ want: Record<string, number>, stop: boolean, limit: boolean, tries: number, timer: NodeJS.Timeout | null }} Group */
/** @typedef {{ order_id: string, status: string, exchange?: string, tradingsymbol: string, product?: string, transaction_type: string, order_type?: string, quantity: number, filled_quantity?: number, trigger_price?: number, status_message?: string | null }} Update */
/** @typedef {{ exchange: string, symbol: string, product: string, quantity: number, average: number, overnight?: number }} Row */
/** @typedef {{ voice: Voice, send: (text: string) => unknown, wanted?: () => boolean, trades: () => Promise<Trade[]>, rows?: () => Row[], capital?: () => number | null, day?: () => number | null, docs?: FileDocs | null, now?: () => number, log?: Log, quiet?: number }} ConstructorArgs */
