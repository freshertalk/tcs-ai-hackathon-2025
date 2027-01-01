"use strict";
// What your own orders did, told to your phone (1 Jan 2027): bought or sold short, added, part closed, closed with its profit or loss, the
// stop that rests, the trailing stop that secures a gain, an order that was rejected. For every order of the account, from DrishtiAI and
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
const SOON_MS = 1500; // a stop that goes out in two orders is one message
const TRIES = 5;
const TRAIL_MS = 15 * 60000;
const REFUSED_MS = 10 * 60000;
const BACK_MS = 60000;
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
  /** @type {{ qty: number, price: number, gross: number | null, legs: Trade[], avg: number | null, side: string }[]} */ const trips = []; // finished by these orders
  let [shut, got] = [0, 0]; // what these orders closed of the round trip now open, and what it fetched: one order comes as several trades
  let [put, paid] = [0, 0]; // and what they opened since the position was last flat
  let done = 0; // shares these orders closed, and what that part made
  let part = /** @type {number | null} */ (0);
  let [value, count, closedFor] = [0, 0, 0];
  let crossed = false; // one order that closed the position and went on to open the other side
  let shutBy = ""; // the order that closed the last round trip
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
        shut += n;
        got += n * t.price;
        closedFor += n * t.price;
        part = part === null || made === null ? null : part + made;
      }
      legs.push({ ...t, quantity: n });
      const side = qty > 0 ? "long" : "short";
      qty += Math.sign(left) * n;
      left -= Math.sign(left) * n;
      if (!qty) {
        shutBy = t.orderId;
        if (mine) trips.push({ qty: shut, price: got / shut, gross, legs, avg, side });
        [shut, got, put, paid] = [0, 0, 0, 0];
        legs = [];
        gross = 0;
        avg = null;
      }
    }
    if (left) {
      if (mine && trips.length && !qty && legs.length === 0 && shutBy === t.orderId) crossed = true;
      avg = qty === 0 ? t.price : avg === null ? null : (avg * Math.abs(qty) + t.price * Math.abs(left)) / (Math.abs(qty) + Math.abs(left));
      qty += left;
      if (mine) {
        put += Math.abs(left);
        paid += Math.abs(left) * t.price;
      }
      legs.push({ ...t, quantity: Math.abs(left) });
    }
  }
  return { before: before || { qty, avg }, after: { qty, avg }, trips, closed: done, closedAt: done ? closedFor / done : 0, opened: put, openedAt: put ? paid / put : 0, part, price: count ? value / count : 0, count, crossed };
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
   * @param toldElsewhere  (update) → is the refusal of this order told by the part of the desk that sent it?
   * @param capital   () → the trading capital or null · day () → the day's result after charges, or null
   */
  constructor(/** @type {ConstructorArgs} */ { voice, send, wanted = () => true, trades, rows = () => [], capital = () => null, day = () => null, toldElsewhere = () => false, docs = null, now = () => Date.now(), log = console, quiet = QUIET_MS, soon = SOON_MS }) {
    this.voice = voice;
    this.send = send;
    this.wanted = wanted;
    this.trades = trades;
    this.rows = rows;
    this.capital = capital;
    this.day = day;
    this.toldElsewhere = toldElsewhere;
    this.docs = docs;
    this.now = now;
    this.log = log;
    this.quiet = quiet;
    this.soon = soon;
    /** @type {Promise<unknown>} */ this.last = Promise.resolve();
    /** @type {Kept} */ this.d = (docs && docs.read(NAME, null)) || { day: "", open: {}, told: {} };
    /** @type {Map<string, Group>} */ this.groups = new Map();
    /** @type {Map<string, number>} */ this.refused = new Map();
    /** @type {Map<string, string>} */ this.stopIds = new Map(); // a resting stop order → its stock
    this._known();
  }

  /** After a restart the stops on record are known by their order again; a record of before 1 Jan 2027, noon, kept one stop in another shape. */
  _known() {
    for (const [key, p] of Object.entries(this.d.open || {})) {
      const old = /** @type {{ stopId?: string | null }} */ (p).stopId;
      if (!p.stops) p.stops = num(p.stop) && old ? { [old]: { at: p.stop, qty: p.cover || null } } : {};
      for (const id of Object.keys(p.stops)) this.stopIds.set(id, key);
    }
    for (const [key, w] of Object.entries(this.d.wait || {})) for (const id of Object.keys(w.stops || {})) this.stopIds.set(id, key);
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
        if (this.stopIds.size > 500) this.stopIds.clear();
        this.stopIds.set(o.order_id, key);
        return this._stop(key, o);
      }
      // a stop changed into a limit order, here or in Kite, is no stop any more: it does not guard, and what it fills at is no stop's price
      if (!OVER.has(st) && this.stopIds.has(o.order_id) && String(o.order_type || "").toUpperCase() === "LIMIT" && o.trigger_price !== undefined && !(Number(o.trigger_price) > 0)) return this._gone(key, o.order_id);
      if (!OVER.has(st) || this.d.told[o.order_id]) return;
      if (!filled) return st === "REJECTED" ? this._refusal(key, o, stop) : this._gone(key, o.order_id);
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
    g.timer = this._in(this.quiet, () => this.settle(key));
  }

  _in(/** @type {number} */ ms, /** @type {() => unknown} */ fn) {
    const t = setTimeout(() => Promise.resolve().then(fn).catch((err) => this.log.error(`[trade-notes] ${err && err.message ? err.message : err}`)), ms);
    if (t.unref) t.unref();
    return t;
  }

  /** A stop order was cancelled: nothing said later may still count on it. */
  _gone(/** @type {string} */ key, /** @type {string} */ id) {
    if (!this.stopIds.delete(id)) return;
    const w = this.d.wait && this.d.wait[key];
    if (w && w.stops) delete w.stops[id];
    const p = this.d.open[key];
    if (!p || !p.stops || !p.stops[id]) return;
    delete p.stops[id];
    const was = p.stop;
    this._guard(p);
    if (!num(p.stop)) p.lost = { at: was, t: this.now() };
    this._keep();
  }

  /** What the resting stops of a position come to: the level nearest the price, and the shares they cover together (null: not known). */
  _guard(/** @type {Pick<Open, "side" | "stop" | "stops" | "cover">} */ p) {
    const all = Object.values(p.stops || {});
    p.stop = all.length ? (p.side === "long" ? Math.max : Math.min)(...all.map((x) => x.at)) : null;
    p.cover = all.length && all.every((x) => num(x.qty)) ? all.reduce((n, x) => n + Number(x.qty), 0) : null;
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
    // an exit refused while the position was closing another way is no news; one refused while it stays open is
    if (g.refused) setImmediate(() => (g.refused || []).forEach((o) => (this.d.open[key] || (!have && this._row(key))) && this._refusal(key, o, /^SL/.test(String(o.order_type || "").toUpperCase()))));
    if (!have) {
      delete this.d.open[key]; // what is open now is read from the live book when it is next needed
      this._keep();
      return this._send(this.voice.note({ level: "ok", title: `ORDER EXECUTED · ${symbol}`, text: "Zerodha's trade list is delayed. The figures are on the Positions page." }));
    }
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
      this._keep();
      return this._send(this.voice.note({ icon: "🔵", title: `SELL EXECUTED · ${symbol}`, text: `${w.count} share${w.count === 1 ? "" : "s"} at ₹${Math.round(w.price * 100) / 100} · Delivery, from holdings\nThe profit or loss appears in the Journal after the day closes.` }));
    }
    for (const t of w.trips) {
      const first = was && num(was.first) && num(was.avg) ? Math.abs(/** @type {number} */ (was.avg) - /** @type {number} */ (was.first)) * Math.max(was.most || 0, t.qty) : null;
      const entry = was && num(was.avg) ? was.avg : t.avg;
      const at = t.legs[0] && Date.parse(`${String(t.legs[0].at || "").replace(" ", "T")}+05:30`);
      const end = t.legs.length && Date.parse(`${String(t.legs[t.legs.length - 1].at || "").replace(" ", "T")}+05:30`);
      this._send(this.voice.closed({ symbol, side: t.side, qty: t.qty, entry: num(t.avg) ? t.avg : entry, price: t.price, net: netOf(t.gross, t.legs), gross: t.gross, by: g.stop ? "stop" : "order", risk: first, capital: this.capital(), minutes: at && end && end >= at ? (end - at) / 60000 : null, day: this.day() }));
    }
    if (!w.after.qty) {
      delete this.d.open[key];
      return this._keep();
    }
    const total = Math.abs(w.after.qty);
    const avg = num(w.after.avg) ? w.after.avg : w.price;
    const turned = w.before.qty && Math.sign(w.before.qty) !== Math.sign(w.after.qty);
    const fresh = !w.before.qty || turned || w.trips.length;
    // (the rest of an entry that had filled in part is cancelled: the position may be known already, by the stop that rests for it)
    const known = was && was.side === side && !w.trips.length && Object.keys(was.stops || {}).some((id) => this.stopIds.get(id) === key);
    const kept = was && (!fresh || known) ? was : null;
    // a stop that came before its entry was told; only the side that closes this position is its stop (a stop order can also open one)
    const seen = this.d.wait && this.d.wait[key];
    const waiting = seen && seen.closes === side ? seen : null;
    const stops = { ...((kept && kept.stops) || {}), ...((waiting && waiting.stops) || {}) };
    for (const id of Object.keys(g.want)) delete stops[id]; // one that filled guards nothing more
    const guard = /** @type {Pick<Open, "side" | "stop" | "stops" | "cover">} */ ({ side, stop: null, stops, cover: null });
    this._guard(guard);
    const { stop, cover } = guard;
    if (this.d.wait) delete this.d.wait[key];
    this.d.open[key] = { side, avg, qty: total, most: Math.max(total, (kept && kept.most) || 0), stop, stops, cover, first: kept && num(kept.first) ? kept.first : stop, past: Boolean(kept && kept.past), said: (kept && kept.said) || 0, saidStop: kept ? kept.saidStop : null, at: kept ? kept.at : now };
    if (turned && w.crossed) this._send(this.voice.reversed({ symbol, side, qty: total, price: w.price, avg }));
    else if (fresh) this._send(this.voice.opened({ symbol, side, qty: total, price: avg, product, stop, cover, limit: g.limit }));
    else if (total > Math.abs(w.before.qty)) this._send(this.voice.opened({ symbol, side, qty: w.opened, price: w.openedAt, total, avg, added: true, product, stop, cover }));
    else {
      const gross = w.part;
      const at = num(w.before.avg) ? w.before.avg : null;
      const leg = /** @type {Trade} */ ({ orderId: "a", exchange: key.slice(0, key.indexOf(":")), symbol, product, quantity: w.closed, price: at || 0, side: side === "long" ? "BUY" : "SELL" });
      this._send(this.voice.reduced({ symbol, side, qty: w.closed, left: total, price: w.closedAt, net: gross === null || !at ? null : netOf(gross, [leg, { ...leg, orderId: "b", price: w.closedAt, side: side === "long" ? "SELL" : "BUY" }]) }));
    }
    return this._keep();
  }

  /** A stop order rests at Zerodha, or rests somewhere else than before. */
  _stop(/** @type {string} */ key, /** @type {Update} */ o) {
    const [id, at, covers] = [o.order_id, Number(o.trigger_price), Number(o.quantity) || null];
    if (!(at > 0)) return;
    const symbol = key.slice(key.indexOf(":") + 1, key.lastIndexOf(":"));
    const closes = o.transaction_type === "SELL" ? "long" : "short";
    let p = this.groups.has(key) ? null : this.d.open[key];
    if (!p && !this.groups.has(key)) {
      const r = this._row(key);
      if (r && num(r.average) && r.average > 0) p = this.d.open[key] = { side: r.quantity > 0 ? "long" : "short", avg: r.average, qty: Math.abs(r.quantity), most: Math.abs(r.quantity), stop: null, stops: {}, cover: null, first: null, past: false, said: 0, saidStop: null, at: this.now() };
    }
    if (!p) {
      const w = this.d.wait && this.d.wait[key];
      this.d.wait = { ...(this.d.wait || {}), [key]: { closes, stops: { ...(w && w.closes === closes ? w.stops : {}), [id]: { at, qty: covers } } } }; // its entry is being read: the two go in one message
      return;
    }
    if (p.side !== closes) return;
    const before = p.stop;
    p.stops = { ...(p.stops || {}), [id]: { at, qty: covers } };
    this._guard(p);
    const level = /** @type {number} */ (p.stop);
    if (before === level) return this._keep();
    // cancelled and put back at once (a changed quantity, a changed kind) is the same stop: no second message
    const back = p.lost && this.now() - p.lost.t < BACK_MS ? p.lost.at : null;
    p.lost = null;
    const had = num(before) ? before : back;
    const past = p.side === "long" ? level > p.avg : level < p.avg;
    if (!num(p.first) && !past) p.first = level;
    const of = { symbol, side: p.side, stop: level, avg: p.avg, qty: p.qty, cover: p.cover };
    const now = this.now();
    const gain = (/** @type {number} */ s) => (p.side === "long" ? s - p.avg : p.avg - s);
    if (past && !p.past) {
      p.past = true;
      Object.assign(p, { said: now, saidStop: level });
      this._send(this.voice.stopMoved({ ...of, first: true }));
    } else if (!num(had)) this._placed(key, symbol);
    else if (past && num(p.saidStop) && now - p.said >= TRAIL_MS && gain(level) >= 1.25 * gain(/** @type {number} */ (p.saidStop))) {
      Object.assign(p, { said: now, saidStop: level });
      this._send(this.voice.stopMoved(of));
    }
    this._keep();
  }

  /** "Stop-loss placed", a moment later: one that goes out in two orders is told once, with what both cover. */
  _placed(/** @type {string} */ key, /** @type {string} */ symbol) {
    const p = this.d.open[key];
    this._in(this.soon, () => {
      // told meanwhile with a fill or as a trailing stop, or withdrawn, or the position is over: nothing to add
      if (this.d.open[key] !== p || !num(p.stop) || p.past) return;
      this._send(this.voice.stopPlaced({ symbol, side: p.side, stop: p.stop, avg: p.avg, qty: p.qty, cover: p.cover }));
    });
  }

  /** The live book's open position of this stock and product. */
  _row(/** @type {string} */ key) {
    return this.rows().find((x) => `${x.exchange}:${x.symbol}:${x.product}` === key && x.quantity);
  }

  _refusal(/** @type {string} */ key, /** @type {Update} */ o, /** @type {boolean} */ stop) {
    if (this.toldElsewhere(o)) return;
    const open0 = this.d.open[key];
    const g = this.groups.get(key);
    if (g && open0 && (open0.side === "long") === (o.transaction_type === "SELL")) {
      g.refused = [...(g.refused || []), o]; // fills of this stock are being read: is it still open?
      return;
    }
    const why = String(o.status_message || "").slice(0, 200);
    const id = `${key}:${o.transaction_type}:${why}`;
    const now = this.now();
    if (now - (this.refused.get(id) || -Infinity) < REFUSED_MS) return;
    if (this.refused.size > 200) this.refused.clear();
    this.refused.set(id, now);
    const row = this._row(key);
    const open = this.d.open[key] || (row && { side: row.quantity > 0 ? "long" : "short" }); // one opened before this was listening
    this._send(this.voice.rejected({ symbol: String(o.tradingsymbol), side: String(o.transaction_type), qty: Number(o.quantity) || 0, why, stop, closing: Boolean(open && (open.side === "long") === (o.transaction_type === "SELL")) }));
  }

  _send(/** @type {string} */ text) {
    // one after another: "closed" must not arrive after the "opened" that followed it
    this.last = this.last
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
/** @typedef {{ side: string, avg: number, qty: number, most: number, stop: number | null, stops: Record<string, Rest>, cover: number | null, lost?: { at: number | null, t: number } | null, first: number | null, past: boolean, said: number, saidStop: number | null, at: number }} Open */
/** @typedef {{ day: string, open: Record<string, Open>, told: Record<string, number>, wait?: Record<string, Wait> }} Kept */
/** @typedef {{ at: number, qty: number | null }} Rest */
/** @typedef {{ closes: string, stops: Record<string, Rest> }} Wait */
/** @typedef {{ want: Record<string, number>, stop: boolean, limit: boolean, tries: number, timer: NodeJS.Timeout | null, refused?: Update[] }} Group */
/** @typedef {{ order_id: string, status: string, exchange?: string, tradingsymbol: string, product?: string, transaction_type: string, order_type?: string, quantity: number, filled_quantity?: number, trigger_price?: number, status_message?: string | null, tag?: string | null }} Update */
/** @typedef {{ exchange: string, symbol: string, product: string, quantity: number, average: number, overnight?: number }} Row */
/** @typedef {{ voice: Voice, send: (text: string) => unknown, wanted?: () => boolean, trades: () => Promise<Trade[]>, rows?: () => Row[], capital?: () => number | null, day?: () => number | null, toldElsewhere?: (o: Update) => boolean, docs?: FileDocs | null, now?: () => number, log?: Log, quiet?: number, soon?: number }} ConstructorArgs */
