"use strict";
// Chat Trade · the circuit guard (1 Jan 2027, the owner; docs/architecture/68-circuit-guard.md).
//
// A stock that reaches its circuit limit has nobody on the other side: at the upper circuit nobody sells, so a short cannot be
// bought back; at the lower one nobody buys, so a long cannot be sold. The owner asked that every open intraday position, long or
// short, is watched all the time and closed here a little before the price reaches either limit, when they have not closed it.
//
//   · watched: every open MIS position on NSE and BSE, and the simulated ones. Delivery is never touched.
//   · the price is the live stream's; the limits are Zerodha's own, read again every 15 seconds, and at every look once the price is
//     near one (a stock with futures gets its band widened during the day). Nothing is closed on an old price or a guessed limit.
//   · it is an automatic order: only with the Trading switch ON, and only from the server that holds the trading lease.
//   · it only ever closes (trading.exit: the stop-loss is withdrawn first, and put back if the exit could not go).

const { upTo2, round2: r2 } = require("../figures");

const LIMITS_MS = 15000; // the limits are read again this often while nothing is near them
const TICK_MS = 10000; // a streamed price older than this is not a live price
const KNOWN_MS = 10 * 60000; // limits read this long ago still serve when Zerodha does not answer and the stream does
const IDLE_MS = 9000; // with nothing open the positions are looked at this often (an order update asks for a look at once)
const NARROW = 0.3; // the part of a narrow band kept free: a stock with a 2% band would be closed at once by 1.5%
const AGAIN_MS = [0, 3000, 3000, 5000, 10000]; // after a try that did not close it, the next one waits this long

const isPx = (/** @type {unknown} */ x) => typeof x === "number" && Number.isFinite(x) && x > 0;
const rs = (/** @type {number} */ x) => `₹${upTo2(r2(x))}`;
const keyOf = (/** @type {{ exchange: string, symbol: string }} */ p) => `${p.exchange}:${p.symbol}`;

/**
 * Where a price stands between the day's two circuit limits.
 * @param {{ last: number, upper: number, lower: number, average?: number, quantity?: number, pct: number, side?: string }} a
 *   pct: how far from a limit the position is closed, in percent; side: "both", or "trap" (only the limit that would lock this position in)
 * @returns {Reading | null} null when a price or a limit is not known
 */
function readingOf({ last, upper, lower, average = 0, quantity = 0, pct, side = "both" }) {
  if (!isPx(last) || !isPx(upper) || !isPx(lower) || !(upper > lower) || !(pct > 0)) return null;
  const mid = (upper + lower) / 2;
  const half = ((upper - lower) / 2 / mid) * 100;
  const exit = Math.min(pct, half * NARROW);
  const up = { gap: ((upper - last) / last) * 100, limit: upper, at: upper / (1 + exit / 100), exit };
  const down = { gap: ((last - lower) / last) * 100, limit: lower, at: lower / (1 - exit / 100), exit };
  // bought or sold inside the distance already (in Kite, say): closing it at once was not asked for; it goes when the price comes closer still
  if (isPx(average)) {
    for (const [s, gap] of /** @type {const} */ ([[up, ((upper - average) / average) * 100], [down, ((average - lower) / average) * 100]])) {
      if (gap > exit) continue;
      s.exit = exit / 2;
      s.at = s === up ? upper / (1 + s.exit / 100) : lower / (1 - s.exit / 100);
    }
  }
  const wanted = side === "trap" && quantity ? (quantity > 0 ? { down } : { up }) : { up, down };
  const first = (/** @type {number} */ times) => /** @type {"up" | "down" | null} */ (Object.entries(wanted).filter(([, s]) => s.gap <= s.exit * times + 1e-9).sort((a, b) => a[1].gap - b[1].gap).map(([k]) => k)[0] || null);
  return { up, down, exit, watches: /** @type {("up" | "down")[]} */ (Object.keys(wanted)), hit: first(1), near: first(2), close: Math.min(...Object.values(wanted).map((s) => s.gap)) <= exit * 4 };
}

const NAME = { up: "upper", down: "lower" };
/** Is this the limit that locks the position in? */
const isTrap = (/** @type {number} */ quantity, /** @type {"up" | "down"} */ which) => (quantity > 0 ? which === "down" : which === "up");

class CircuitGuard {
  constructor(/** @type {Desk} */ desk) {
    this.desk = desk;
    /** @type {Map<string, Known>} */ this.known = new Map(); // "NSE:SBIN" → its limits and price as Zerodha last gave them
    /** @type {Map<string, Row>} */ this.rows = new Map(); // what is watched now
    /** @type {Map<string, Work>} */ this.work = new Map(); // what has been done about a position, until it is closed
    /** @type {Set<string>} */ this.told = new Set(); // said today
    this.day = "";
    this._reading = false;
    this._readAt = 0;
    this._blindSince = 0;
    /** @type {Map<string, number>} */ this._unseenSince = new Map(); // a position without a price or limits, and since when
    this._soon = true;
    /** What the guard did, without a stock's name or an amount, for the live report. @type {((what: string) => void) | null} */
    this.onAct = null;
  }

  /** An order filled: the positions are looked at on the next turn of the clock. */
  soon() {
    this._soon = true;
  }

  /** The clock's turn, every 3 seconds (engine.js start). */
  async tick() {
    if (!this.rows.size && !this._soon && this.desk.now() - this._readAt < IDLE_MS && !this.desk.paper.holds()) return null;
    return this.look();
  }

  /** One look at every open intraday position. Returns what was closed, or null with nothing to do. */
  async look() {
    const d = this.desk;
    const s = d.settings();
    const c = d.clock();
    if (this.day !== c.date) {
      this.day = c.date;
      this.told.clear();
      this.known.clear();
      this.work.clear();
      this.rows.clear();
    }
    if (!s.circuitGuard || !c.tradingDay || d.now() < c.open.at || d.market.mode() !== "kite") {
      this.rows.clear();
      return null;
    }
    if (this._reading) return null;
    this._reading = true;
    /** @type {Hit[]} */ let hits = [];
    try {
      hits = await this._read(s, c);
    } finally {
      this._reading = false;
    }
    if (!hits.length) return null;
    const live = hits.filter((h) => !h.row.simulated);
    const done = await Promise.all([live.length ? this._close(live) : [], ...hits.filter((h) => h.row.simulated).map((h) => this._closePaper(h))]);
    return done.flat();
  }

  /** The positions, their prices and limits; what is near is told, and what is to be closed is returned. */
  async _read(/** @type {Settings} */ s, /** @type {Clock} */ c) {
    const d = this.desk;
    const now = d.now();
    this._soon = false;
    /** @type {Row[]} */ const open = [];
    const row = (/** @type {{ exchange: string, symbol: string, quantity: number, average: number, token?: number }} */ p, /** @type {boolean} */ simulated) => ({ key: keyOf(p), exchange: p.exchange, symbol: p.symbol, quantity: Number(p.quantity), average: Number(p.average) || 0, token: p.token || null, simulated, last: null, reading: null, state: "ok" });
    let lost = /** @type {string[]} */ ([]);
    try {
      if (d.trading.status().connected) {
        const held = await d.trading._heldNow();
        lost = held.lost.filter((k) => /^(NSE|BSE):.+:MIS$/.test(k));
        for (const p of held.net) if (p.product === "MIS" && (p.exchange === "NSE" || p.exchange === "BSE") && Number(p.quantity) !== 0 && d.beforeSquareOff(p.symbol, c)) open.push(row(p, false));
      }
      this._readAt = now;
      if (!lost.length) this._blindSince = 0;
      else this._blind(now, `${lost.map((k) => k.split(":")[1]).join(", ")}: Zerodha's line for this position could not be read.`);
    } catch (err) {
      this._blind(now, `The open positions could not be read (${err && err.message ? err.message : err}).`);
      return [];
    }
    if (d.paper.holds()) for (const p of await d.paper.positions()) if (p.quantity) open.push(row(p, true));
    await this._price(open, s, now);
    this.rows = new Map(open.map((x) => [x.simulated ? `sim:${x.key}` : x.key, x]));
    for (const k of this.work.keys()) if (!this.rows.has(k)) this.work.delete(k);
    for (const k of this.known.keys()) if (!open.some((x) => x.key === k)) this.known.delete(k);
    const live = d.mode() === "live";
    /** @type {Hit[]} */ const hits = [];
    for (const x of open) {
      const r = x.reading;
      if (!r || x.last === null) {
        x.state = "unseen";
        this._unseen(x, now);
        continue;
      }
      this._seen(x);
      const which = r.hit || r.near;
      if (!which) continue;
      x.state = r.hit ? "closing" : "near";
      if (x.simulated) {
        if (r.hit) hits.push({ row: x, which: r.hit });
        continue;
      }
      if (!live) this._switchOff(x, which, Boolean(r.hit));
      else if (!r.hit) this._warn(x, which);
      else hits.push({ row: x, which: r.hit });
    }
    return hits;
  }

  /** The live price and the limits of each position; the quotes are read anew when a limit is near, the stream is silent, or 15 s have passed. */
  async _price(/** @type {Row[]} */ open, /** @type {Settings} */ s, /** @type {number} */ now) {
    if (!open.length) return;
    const d = this.desk;
    const judge = (/** @type {Row} */ x, /** @type {number | null} */ last, /** @type {Known | undefined} */ k) => (k && last !== null ? readingOf({ last, upper: k.upper, lower: k.lower, average: x.average, quantity: x.quantity, pct: s.circuitExitPct, side: s.circuitSides }) : null);
    /** @type {Map<string, number>} */ const ticks = new Map();
    for (const x of open) {
      const t = d.market.ticker && x.token ? d.market.ticker.get(x.token) : null;
      if (t && isPx(t.last) && Number(t.at) > 0 && now - Number(t.at) <= TICK_MS) ticks.set(x.key, t.last);
    }
    const stale = open.some((x) => {
      const k = this.known.get(x.key);
      if (!k || now - k.at >= LIMITS_MS) return true;
      const t = ticks.get(x.key);
      if (t === undefined) return true;
      const r = judge(x, t, k);
      return !r || r.close;
    });
    let read = false;
    if (stale) {
      try {
        const got = await d.market.freshQuotes([...new Set(open.map((x) => x.key))]);
        for (const x of open) {
          const q = got[x.key];
          if (q && isPx(q.last) && isPx(q.upperCircuit) && isPx(q.lowerCircuit)) this.known.set(x.key, { at: now, last: Number(q.last), upper: Number(q.upperCircuit), lower: Number(q.lowerCircuit) });
        }
        read = true;
      } catch (err) {
        d.log.warn(`[circuit] the limits could not be read just now: ${err && err.message ? err.message : err}`);
      }
    }
    for (const x of open) {
      const k = this.known.get(x.key);
      if (!k) continue;
      const t = ticks.get(x.key);
      if (read && k.at === now) x.last = k.last;
      else if (t !== undefined && now - k.at <= KNOWN_MS) x.last = t;
      x.reading = judge(x, x.last, k);
    }
  }

  /* ---------------------------------------------------------------- closing */

  /** The exits, in the account's queue: a press in flight finishes first, for at most a few seconds. */
  async _close(/** @type {Hit[]} */ hits) {
    const d = this.desk;
    const now = d.now();
    if (d.lease && !d.lease.held()) {
      const why = typeof d.lease.why === "function" ? d.lease.why() : "";
      this._once(`lease:${hits.map((h) => h.row.key).join()}`, { level: "danger", title: `Near a circuit limit: ${hits.map((h) => h.row.symbol).join(", ")}`, text: `Another DrishtiAI server holds the right to send automatic orders, so this one does not close it. ${why} Check Kite now.` });
      return [];
    }
    const due = hits.filter((h) => {
      const w = this.work.get(h.row.key);
      return !w || now >= w.next;
    });
    if (!due.length) return [];
    return d.inAccount(async () => {
      /** @type {Map<string, Hit>} */ const go = new Map();
      const orders = await d.trading.orders().catch(() => null);
      for (const h of due) {
        if (orders && this._alreadyGoing(h, orders)) this._waiting(h);
        else go.set(h.row.key, h);
      }
      if (!go.size) return [];
      const out = await d.closeNear({
        due: (symbol, exchange) => go.has(`${exchange}:${symbol}`),
        // at the limit that locks it in the order is priced AT the limit: as quick as a market order, never outside the band, and it
        // keeps its place in the queue when nobody is on the other side. If one kind was not taken, the next try sends the other.
        how: (p) => {
          const h = go.get(keyOf(p));
          const r = h && h.row.reading;
          if (!h || !r || !isTrap(h.row.quantity, h.which)) return { type: "MARKET" };
          const tries = (this.work.get(h.row.key) || { tries: 0 }).tries;
          return tries % 2 ? { type: "MARKET" } : { type: "LIMIT", price: r[h.which].limit };
        },
      });
      for (const h of go.values()) this._after(h, out);
      return out;
    });
  }

  /** Is an order that closes all of it waiting already, at a price that can trade now? It is left in its place in the queue. */
  _alreadyGoing(/** @type {Hit} */ h, /** @type {Waiting[]} */ orders) {
    const { quantity, last, exchange, symbol } = h.row;
    const side = quantity > 0 ? "SELL" : "BUY";
    const open = orders.filter((o) => this.desk.isPending(o) && o.exchange === exchange && o.symbol === symbol && o.product === "MIS" && o.side === side && !/^SL/.test(String(o.type)));
    const can = open.filter((o) => o.type === "MARKET" || !(Number(o.price) > 0) || (side === "SELL" ? Number(o.price) <= Number(last) : Number(o.price) >= Number(last)));
    return can.reduce((n, o) => n + (Number(o.pending) || Number(o.quantity) || 0), 0) >= Math.abs(quantity);
  }

  _waiting(/** @type {Hit} */ h) {
    h.row.state = "waiting";
    this._once(`waiting:${h.row.key}:${h.which}`, { level: "danger", title: `${h.row.symbol}: the exit is waiting for a ${h.row.quantity > 0 ? "buyer" : "seller"}`, text: `The price is at or beside the ${NAME[h.which]} circuit and the exit has not filled. It keeps its place in the queue; nothing else is sent. Check Kite now.` });
    this._act("waiting");
  }

  _after(/** @type {Hit} */ h, /** @type {Result[]} */ out) {
    const d = this.desk;
    const { key, symbol } = h.row;
    const mine = out.filter((r) => r.kind === "exit" && r.symbol === symbol);
    const sent = mine.some((r) => r.ok);
    const bad = mine.find((r) => !r.ok) || (sent ? null : out.find((r) => !r.ok && r.kind === "read"));
    if (!sent && !bad) return; // closed a moment ago: Zerodha's positions have not caught up yet
    const was = this.work.get(key) || { tries: 0, next: 0, trouble: "" };
    const tries = was.tries + 1;
    const r = /** @type {Reading} */ (h.row.reading)[h.which];
    const trouble = bad ? String(bad.error || "") : "";
    this.work.set(key, { tries, next: d.now() + AGAIN_MS[Math.min(tries, AGAIN_MS.length - 1)], trouble });
    const where = `${upTo2(r2(Math.max(0, r.gap)))}% from its ${NAME[h.which]} circuit (${rs(r.limit)})`;
    if (sent && !was.tries) {
      const text = `${symbol} was at ${rs(Number(h.row.last))}, ${where}. This server sent the exit for your ${h.row.quantity > 0 ? "long" : "short"}${isTrap(h.row.quantity, h.which) ? ": at the circuit it could not have been closed" : ""}. Check the fill.`;
      d.tell({ level: "danger", title: `${symbol}: exit sent, near its ${NAME[h.which]} circuit`, text });
      d.sayAll(text);
    } else if (tries > 1 && !bad) this._once(`again:${key}`, { level: "danger", title: `${symbol} is still open near its ${NAME[h.which]} circuit`, text: `An exit was sent and the position is still there, ${where}. It is tried again until it is closed. Check Kite now.` });
    if (bad && trouble !== was.trouble) {
      const text = `${symbol} is ${where} and its exit did not go: ${trouble.slice(0, 200)}. It is tried again at every look. Check Kite now.`;
      d.tell({ level: "danger", title: `${symbol} could not be closed near its ${NAME[h.which]} circuit`, text });
      d.sayAll(text);
    }
    this._act(bad ? "refused" : "sent");
  }

  /** A simulated position, closed the same way in the paper book. */
  async _closePaper(/** @type {Hit} */ h) {
    const d = this.desk;
    try {
      const r = await d.closePaper(h.row.symbol);
      d.sayAll(`SIMULATED: ${h.row.symbol} closed before its ${NAME[h.which]} circuit, at about ${rs(Number(h.row.last))}.`);
      this._act("simulated");
      return [{ kind: "exit", symbol: h.row.symbol, orderId: r.orderId, ok: true }];
    } catch (err) {
      return [{ kind: "exit", symbol: h.row.symbol, ok: false, error: err.message }];
    }
  }

  /* ---------------------------------------------------------------- telling */

  _act(/** @type {string} */ what) {
    try {
      if (this.onAct) this.onAct(what);
    } catch (_) {
      /* counting never stops an exit */
    }
  }

  _once(/** @type {string} */ key, /** @type {{ level: string, title: string, text: string }} */ n) {
    if (this.told.has(key)) return;
    this.told.add(key);
    this.desk.tell(n);
  }

  _warn(/** @type {Row} */ x, /** @type {"up" | "down"} */ which) {
    const r = /** @type {Reading} */ (x.reading)[which];
    if (!this.told.has(`near:${x.key}:${which}:${r.limit}`)) this._act("warned");
    this._once(`near:${x.key}:${which}:${r.limit}`, { level: "warn", title: `${x.symbol} is ${upTo2(r2(r.gap))}% from its ${NAME[which]} circuit`, text: `Your ${x.quantity > 0 ? "long" : "short"}: now ${rs(Number(x.last))}, circuit ${rs(r.limit)}. Close it yourself for your own price; at ${rs(r.at)} this server closes it.` });
  }

  _switchOff(/** @type {Row} */ x, /** @type {"up" | "down"} */ which, /** @type {boolean} */ hit) {
    const r = /** @type {Reading} */ (x.reading)[which];
    x.state = "near";
    this._once(`off:${x.key}:${which}:${hit}`, { level: "danger", title: `${x.symbol} is ${upTo2(r2(Math.max(0, r.gap)))}% from its ${NAME[which]} circuit`, text: `The Trading switch is OFF, so this server will NOT close your ${x.quantity > 0 ? "long" : "short"}. Now ${rs(Number(x.last))}, circuit ${rs(r.limit)}. Close it in Kite, or turn the switch ON.` });
  }

  /** The positions cannot be read: after half a minute it is said, for nothing can be protected then. */
  _blind(/** @type {number} */ now, /** @type {string} */ why) {
    if (!this._blindSince) this._blindSince = now;
    if (now - this._blindSince >= 30000) this._once(`blind:${Math.floor(now / 1800000)}`, { level: "danger", title: "The circuit guard cannot see your positions", text: `${why} An open intraday position is not being watched for its circuit limits. Check Kite.` });
  }

  _unseen(/** @type {Row} */ x, /** @type {number} */ now) {
    if (x.simulated) return;
    const w = this._unseenSince;
    if (!w.has(x.key)) w.set(x.key, now);
    if (now - Number(w.get(x.key)) >= 30000) this._once(`unseen:${x.key}`, { level: "danger", title: `${x.symbol}: no live price or circuit limits`, text: "Zerodha gives no price with circuit limits for this position just now, so it cannot be closed before a circuit. Watch it in Kite." });
  }

  _seen(/** @type {Row} */ x) {
    this._unseenSince.delete(x.key);
  }

  /* ---------------------------------------------------------------- for the rest of the desk */

  /** What the Positions page shows of each watched position: { "NSE:SBIN": { upper, lower, closesUp, closesDown, near, gap, state } } */
  view() {
    /** @type {Record<string, View>} */ const out = {};
    const live = this.desk.mode() === "live";
    for (const x of this.rows.values()) {
      if (x.simulated || !x.reading) continue;
      const { up, down, watches, near } = x.reading;
      out[x.key] = { upper: up.limit, lower: down.limit, closesUp: live && watches.includes("up") ? r2(up.at) : null, closesDown: live && watches.includes("down") ? r2(down.at) : null, near, gap: near ? r2(Math.max(0, x.reading[near].gap)) : null, state: x.state };
    }
    return out;
  }

  /** Why a new intraday entry cannot go: it would be closed again at once. null: it can, or its price is not known. */
  async bars(/** @type {{ exchange: string, symbol: string, side: string, product: string, variety?: string, price?: number | null, trigger?: number | null }} */ o) {
    const d = this.desk;
    const s = d.settings();
    if (!s.circuitGuard || o.product !== "MIS" || o.variety === "amo" || (o.exchange !== "NSE" && o.exchange !== "BSE") || d.market.mode() !== "kite") return null;
    const key = keyOf(o);
    const q = o.exchange === "NSE" ? (await d.market.quotes([o.symbol])).quotes[o.symbol] : (await d.market.freshQuotes([key]))[key];
    if (!q || !isPx(q.last)) return null;
    // where it would fill: a resting limit or a trigger at its own price, else here
    const last = Number(q.last);
    const own = Number(o.trigger) > 0 ? Number(o.trigger) : Number(o.price) > 0 ? (o.side === "BUY" ? Math.min(Number(o.price), last) : Math.max(Number(o.price), last)) : last;
    const r = readingOf({ last: own, upper: Number(q.upperCircuit), lower: Number(q.lowerCircuit), quantity: o.side === "BUY" ? 1 : -1, pct: s.circuitExitPct, side: s.circuitSides });
    if (!r || !r.hit) return null;
    const at = r[r.hit];
    this._act("entry_refused");
    return `Nothing was sent: at ${rs(own)} ${o.symbol} is ${upTo2(r2(Math.max(0, at.gap)))}% from its ${NAME[r.hit]} circuit (${rs(at.limit)}), and this server closes intraday positions within ${upTo2(r2(at.exit))}% of it, so a new entry would be closed again at once.`;
  }
}

module.exports = { CircuitGuard, readingOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ gap: number, limit: number, at: number, exit: number }} Side */
/** @typedef {{ up: Side, down: Side, exit: number, watches: ("up" | "down")[], hit: "up" | "down" | null, near: "up" | "down" | null, close: boolean }} Reading */
/** @typedef {{ at: number, last: number, upper: number, lower: number }} Known */
/** @typedef {{ key: string, exchange: string, symbol: string, quantity: number, average: number, token: number | null, simulated: boolean, last: number | null, reading: Reading | null, state: string }} Row */
/** @typedef {{ row: Row, which: "up" | "down" }} Hit */
/** @typedef {{ tries: number, next: number, trouble: string }} Work */
/** @typedef {{ upper: number, lower: number, closesUp: number | null, closesDown: number | null, near: string | null, gap: number | null, state: string }} View */
/** @typedef {import("../types/chat").Waiting} Waiting */
/** @typedef {{ kind: string, symbol?: string, orderId?: string, ok: boolean, error?: string }} Result */
/** @typedef {{ type: string, price?: number }} How */
/** @typedef {{ circuitGuard: boolean, circuitExitPct: number, circuitSides: string }} Settings */
/** @typedef {{ date: string, tradingDay: boolean, open: { at: number }, zerodhaSquareOff: { min: number, at: number } }} Clock */
/**
 * What the guard needs of Chat Trade (engine.js).
 * @typedef {{
 *   now: () => number, log: import("../types/http").Log, settings: () => Settings, clock: () => Clock, mode: () => string,
 *   market: InstanceType<typeof import("../market/service").MarketService>, trading: InstanceType<typeof import("../trading/service").TradingService>,
 *   paper: InstanceType<typeof import("./paper").PaperBook>, lease: InstanceType<typeof import("../trading/lease").TradingLease> | null,
 *   beforeSquareOff: (symbol: string, c: Clock) => boolean, isPending: (o: Waiting) => boolean,
 *   inAccount: <T>(fn: () => Promise<T>) => Promise<T>,
 *   closeNear: (a: { due: (symbol: string, exchange: string) => boolean, how: (p: { exchange: string, symbol: string }) => How }) => Promise<Result[]>,
 *   closePaper: (symbol: string) => Promise<{ orderId: string }>,
 *   tell: (n: { level: string, title: string, text: string }) => void, sayAll: (text: string) => void,
 * }} Desk
 */
