"use strict";
// Live ticks from Zerodha's streaming WebSocket (the "KiteTicker" protocol).
//
// Market data only. This client subscribes to instruments and reads prices; the
// only things it ever sends are subscribe / unsubscribe / mode requests. Text frames
// from Zerodha (order updates, broker messages) are passed on untouched as "text"
// events for whoever listens. It reconnects by itself, notices a silent connection,
// and stops trying when Zerodha refuses the session.
//
// Wire format (https://kite.trade/docs/connect/v3/websocket/):
//   message = int16 packet count, then for each packet: int16 length + bytes
//   tradable packet: 8 bytes (ltp), 44 (quote) or 184 (full, with 5+5 depth levels)
//   index packet:    28 bytes (quote) or 32 (full)
//   prices are integers in paise (÷100), currency segments use more decimals

const { EventEmitter } = require("events");
const { hoursOf, isOpenAt } = require("./nse-holidays");

const ENDPOINT = "wss://ws.kite.trade";
const SEG_CDS = 3;
const SEG_BCD = 6;
const SEG_INDEX = 9;

const divisorFor = (/** @type {number} */ token) => {
  const seg = token & 0xff;
  return seg === SEG_CDS ? 10000000 : seg === SEG_BCD ? 10000 : 100;
};

/** @returns {Tick | null} */
function parsePacket(/** @type {Buffer} */ p) {
  if (p.length < 8) return null;
  const token = p.readUInt32BE(0);
  const div = divisorFor(token);
  const px = (/** @type {number} */ o) => p.readInt32BE(o) / div;
  if (p.length === 8) return { token, last: px(4) };

  if ((token & 0xff) === SEG_INDEX) {
    if (p.length < 28) return null;
    /** @type {Tick} */ const t = { token, index: true, last: px(4), high: px(8), low: px(12), open: px(16), prevClose: px(20) };
    if (p.length >= 32) t.exchangeTime = p.readInt32BE(28) * 1000;
    return t;
  }

  if (p.length < 44) return null;
  /** @type {Tick} */ const t = {
    token,
    last: px(4),
    lastQty: p.readUInt32BE(8),
    avgPrice: px(12),
    volume: p.readUInt32BE(16),
    buyQty: p.readUInt32BE(20),
    sellQty: p.readUInt32BE(24),
    open: px(28),
    high: px(32),
    low: px(36),
    prevClose: px(40),
  };
  if (p.length >= 64) {
    t.lastTradeTime = p.readInt32BE(44) * 1000;
    // open interest and its day's high and low (bytes 48–60): real for futures and options, zero for a share. They were
    // skipped until 27 Dec 2026, so a contract's OI moved only with the 30-second poll while everything else streamed
    const oi = p.readUInt32BE(48);
    if (oi > 0) {
      t.oi = oi;
      t.oiHigh = p.readUInt32BE(52);
      t.oiLow = p.readUInt32BE(56);
    }
    t.exchangeTime = p.readInt32BE(60) * 1000;
  }
  if (p.length >= 184) {
    // market depth: five bids from byte 64, five offers from byte 124. Each level is 12 bytes:
    // quantity, price, a 2-byte count of the resting orders at that price, and 2 bytes of padding.
    const side = (/** @type {number} */ from) => {
      /** @type {number[][]} */ const rows = [];
      for (let k = 0; k < 5; k += 1) {
        const o = from + k * 12;
        const price = px(o + 4);
        if (price > 0) rows.push([price, p.readUInt32BE(o), p.readUInt16BE(o + 8)]);
      }
      return rows;
    };
    const bids = side(64);
    const asks = side(124);
    // depth as [price, quantity, count] rows, best first. A side with nobody on it is EMPTY (null), not "as it was" (30 Dec 2026:
    // locked at the lower circuit, the last bid stayed on and an exit was priced at a buyer who had left)
    Object.assign(t, bookOf({ b: bids, a: asks }));
  }
  return t;
}

/**
 * The touch and the five levels as a tick carries them; null on a side that is empty or not known.
 * @param {{ b: number[][], a: number[][] } | null} [depth]
 */
function bookOf(depth) {
  const top = (/** @type {"b" | "a"} */ side) => (depth && Array.isArray(depth[side]) && depth[side][0] && depth[side][0][0] > 0 ? depth[side][0] : null);
  const b = top("b");
  const a = top("a");
  return { bid: b ? b[0] : null, bidQty: b ? b[1] : null, ask: a ? a[0] : null, askQty: a ? a[1] : null, depth: b || a ? depth : null };
}

/** One binary WebSocket message → the ticks inside it. Heartbeats (1 byte) and junk give []. */
function parseTicks(/** @type {Buffer} */ buf) {
  /** @type {ParsePacketOut[]} */ const out = [];
  if (!Buffer.isBuffer(buf) || buf.length < 4) return out;
  const count = buf.readInt16BE(0);
  let off = 2;
  for (let i = 0; i < count && off + 2 <= buf.length; i += 1) {
    const len = buf.readInt16BE(off);
    off += 2;
    if (len <= 0 || off + len > buf.length) break;
    const t = parsePacket(buf.subarray(off, off + len));
    if (t) out.push(t);
    off += len;
  }
  return out;
}

/** The inverse of parseTicks — builds a message from ticks. Used by the tests and by simulators. */
function encodeTicks(/** @type {Tick[]} */ ticks) {
  /** @type {Buffer[]} */ const parts = [];
  for (const t of ticks) {
    const div = divisorFor(t.token);
    const i = /** @param {number | null} [x] */ (x) => Math.round((x || 0) * div);
    /** @type {Buffer} */ let p;
    if ((t.token & 0xff) === SEG_INDEX) {
      p = Buffer.alloc(32);
      p.writeUInt32BE(t.token, 0);
      [t.last, t.high, t.low, t.open, t.prevClose].forEach((v, k) => p.writeInt32BE(i(v), 4 + k * 4));
      p.writeInt32BE(i(t.last - (t.prevClose || 0)), 24);
      p.writeInt32BE(Math.floor((t.exchangeTime || 0) / 1000), 28);
    } else {
      p = Buffer.alloc(184);
      p.writeUInt32BE(t.token, 0);
      p.writeInt32BE(i(t.last), 4);
      p.writeInt32BE(t.lastQty || 0, 8);
      p.writeInt32BE(i(t.avgPrice), 12);
      p.writeInt32BE(t.volume || 0, 16);
      p.writeInt32BE(t.buyQty || 0, 20);
      p.writeInt32BE(t.sellQty || 0, 24);
      [t.open, t.high, t.low, t.prevClose].forEach((v, k) => p.writeInt32BE(i(v), 28 + k * 4));
      p.writeInt32BE(Math.floor((t.lastTradeTime || 0) / 1000), 44);
      p.writeUInt32BE(t.oi || 0, 48);
      p.writeUInt32BE(t.oiHigh || 0, 52);
      p.writeUInt32BE(t.oiLow || 0, 56);
      p.writeInt32BE(Math.floor((t.exchangeTime || 0) / 1000), 60);
      const levels = (/** @type {(number | null | undefined)[][]} */ rows, /** @type {number} */ from) =>
        rows.slice(0, 5).forEach(([price, qty, count], k) => {
          p.writeInt32BE(qty || 0, from + k * 12);
          p.writeInt32BE(i(price), from + k * 12 + 4);
          p.writeUInt16BE(count || 0, from + k * 12 + 8);
        });
      levels(t.depth ? t.depth.b : t.bid ? [[t.bid, t.bidQty, 0]] : [], 64);
      levels(t.depth ? t.depth.a : t.ask ? [[t.ask, t.askQty, 0]] : [], 124);
    }
    const len = Buffer.alloc(2);
    len.writeInt16BE(p.length, 0);
    parts.push(len, p);
  }
  const head = Buffer.alloc(2);
  head.writeInt16BE(ticks.length, 0);
  return Buffer.concat([head, ...parts]);
}

/**
 * States:  off (no session) · idle (session, nobody listening) · connecting · live ·
 *          down (lost, retrying) · denied (Zerodha refused the session — no retry until it changes)
 * Events:  "tick" (the latest merged tick for a token), "state" ({ state, reason }),
 *          "silent" (tokens that usually speak every few seconds and have said nothing for 20, while others go on)
 */
// 6 Dec 2026 (real-time rebuild, switch "tickPlanner"): Zerodha allows 3,000 instruments on one connection (3 connections per
// API key). Every subscription now says what it needs and how much it matters; when more is asked than fits, the least important
// is parked (not subscribed at Zerodha, reported in status()) instead of Zerodha refusing the lot. And each instrument is
// streamed in the lightest mode anyone needs: "full" (184 bytes: depth, exchange time, OI — what every page and the guards use),
// "quote" (44 bytes: price, OHLC, volume, buy/sell totals — the screener universe), "ltp" (8 bytes: the price alone).
const CAP_PER_CONNECTION = 3000;
// 30 Dec 2026: a stream that has gone silent must not look live. An instrument is watched by its own pace: one that spoke every few
// seconds and has said nothing for 20 is silent (an index always counts as quick). A stock nobody trades is never called silent.
const SILENT_MS = 20000;
const QUICK_GAP_MS = 4000; // the usual pause between two ticks of an instrument that counts as quick
const QUICK_TICKS = 10; // …known after so many
const MUTE_MS = 45000; // not one price from anything for this long: the stream is not working, whatever is asked for
const MUTE_MAX_MS = 300000; // a reconnect that brought nothing is tried again after 40 s, 80 s … at most this
const sessionStart = (/** @type {number} */ ms) => {
  const day = Math.floor((ms + 19800000) / 86400000) * 86400000;
  return day - 19800000 + (hoursOf(new Date(day).toISOString().slice(0, 10)) || { from: 555 }).from * 60000;
};
/** 09:15–15:30 IST on a trading day (a special session: its own hours): when an index's price moves every second. */
const inSession = isOpenAt;
/** @type {Record<string, number>} */ const PRIORITY = { position: 0, order: 1, page: 2, watchlist: 3, universe: 4 };
/** @type {Mode[]} */ const MODES = ["full", "quote", "ltp"]; // heaviest first
const plannerOn = () => {
  try {
    return require("../flags").getCurrent().on("tickPlanner");
  } catch (_) {
    return false;
  }
};

class KiteTicker extends EventEmitter {
  constructor(/** @type {{ WebSocketImpl?: any, now?: () => number, retryMs?: number, maxRetryMs?: number, idleMs?: number, staleMs?: number }} */ { WebSocketImpl, now = () => Date.now(), retryMs = 1000, maxRetryMs = 30000, idleMs = 30000, staleMs = 15000 } = {}) {
    super();
    this.setMaxListeners(500);
    /** @type {any} */ this.WS = WebSocketImpl || require("ws");
    this.now = now;
    this.retryMs = retryMs;
    this.maxRetryMs = maxRetryMs;
    this.idleMs = idleMs;
    this.staleMs = staleMs;
    this.creds = null;
    /** @type {any} */ this.ws = null;
    this.state = "off";
    this.reason = "";
    this.denied = false;
    this.attempt = 0;
    this.lastMessageAt = 0;
    this.tickAt = 0; // the last price of all, whichever connection brought it
    /** @type {Map<number, number>} */ this.refs = new Map(); // token → how many listeners want it
    /** @type {Map<number, Tick>} */ this.ticks = new Map(); // token → latest merged tick
    /** @type {Map<number, [number, number][]>} */ this.trail = new Map(); // token → [[ms, price], …]: about one point a second, a few minutes deep
    this.late = 0; // packets left out because the exchange made them before the one held (see _late)
    /** @type {Map<number, { n: number, gap: number, at: number }>} */ this.pace = new Map(); // token → { n, gap, at }: ticks heard, the usual pause between two, the last one (kept through a reconnect)
    this.openedAt = 0;
    this.mutes = 0; // reconnects in a row because the stream was silent
    // the planner (6 Dec 2026): token → { full, quote, ltp, pri: [counts by priority] }; what is subscribed at Zerodha and how
    /** @type {Map<number, Need>} */ this.need = new Map();
    /** @type {Map<number, Mode>} */ this.active = new Map(); // token → mode sent to Zerodha
    this.cap = CAP_PER_CONNECTION;
  }

  _needOf(/** @type {number} */ t) {
    let n = this.need.get(t);
    if (!n) this.need.set(t, (n = { full: 0, quote: 0, ltp: 0, pri: [0, 0, 0, 0, 0] }));
    return n;
  }

  _note(/** @type {number[]} */ tokens, /** @type {{ mode?: string, priority?: string }} */ { mode = "full", priority = "page" } = {}, /** @type {number} */ dir = 1) {
    const m = /** @type {Mode} */ (MODES.includes(/** @type {Mode} */ (mode)) ? mode : "full");
    const p = PRIORITY[priority] !== undefined ? PRIORITY[priority] : PRIORITY.page;
    for (const t of tokens) {
      const n = this._needOf(t);
      n[m] = Math.max(0, n[m] + dir);
      n.pri[p] = Math.max(0, n.pri[p] + dir);
      if (!n.full && !n.quote && !n.ltp) this.need.delete(t);
    }
  }

  /** The plan: which tokens go to Zerodha and in which mode (the most important first, at most `cap`). */
  plan() {
    /** @type {{ t: number, rank: number, mode: string }[]} */ const rows = [];
    for (const t of this.refs.keys()) {
      const n = this.need.get(t) || { full: 1, quote: 0, ltp: 0, pri: [0, 0, 1, 0, 0] };
      const rank = n.pri.findIndex((/** @type {number} */ c) => c > 0);
      rows.push({ t, rank: rank < 0 ? PRIORITY.page : rank, mode: n.full ? "full" : n.quote ? "quote" : "ltp" });
    }
    rows.sort((a, b) => a.rank - b.rank);
    /** @type {Map<number, string>} */ const keep = new Map();
    /** @type {number[]} */ const parked = [];
    for (const r of rows) {
      if (keep.size < this.cap) keep.set(r.t, r.mode);
      else parked.push(r.t);
    }
    return { keep, parked };
  }

  /** Bring Zerodha's subscriptions in line with the plan: new ones, changed modes, ones no longer wanted (or parked). */
  _reconcile() {
    if (this.state !== "live" || !this.ws) return;
    const { keep, parked } = this.plan();
    this.parked = parked.length;
    /** @type {Record<Mode, number[]>} */ const add = { full: [], quote: [], ltp: [] };
    /** @type {Record<Mode, number[]>} */ const remode = { full: [], quote: [], ltp: [] };
    /** @type {number[]} */ const gone = [];
    for (const [t, mode] of keep) {
      const was = this.active.get(t);
      if (!was) add[/** @type {Mode} */ (mode)].push(t);
      else if (was !== mode) remode[/** @type {Mode} */ (mode)].push(t);
    }
    for (const t of this.active.keys()) if (!keep.has(t)) gone.push(t);
    if (gone.length) {
      this._write({ a: "unsubscribe", v: gone });
      for (const t of gone) {
        this.active.delete(t);
        if (!this.refs.has(t)) {
          this.ticks.delete(t);
          this.trail.delete(t);
        }
      }
    }
    for (const m of MODES) {
      if (add[m].length) {
        this._write({ a: "subscribe", v: add[m] });
        this._write({ a: "mode", v: [m, add[m]] });
      }
      if (remode[m].length) this._write({ a: "mode", v: [m, remode[m]] });
      for (const t of [...add[m], ...remode[m]]) this.active.set(t, m);
    }
  }

  /** For Site health: what is streamed, in which modes, and what had to be parked. */
  /**
   * A packet the exchange stamped before the one already held says what the price WAS (2 Jan 2027): it is left out. Only for three seconds
   * after the last good one, so that a wrong stamp from the exchange can never stop an instrument's price.
   */
  _late(/** @type {Tick} */ t) {
    const held = this.ticks.get(t.token);
    if (!held || !t.exchangeTime || !held.exchangeTime || t.exchangeTime >= held.exchangeTime) return false;
    if (Math.abs(held.exchangeTime - Number(held.at)) > 60000 || Number(this.lastMessageAt) - Number(held.at) > 3000) return false;
    this.late += 1;
    return true;
  }

  status() {
    const s = this.state === "live" ? this.silence() : { quick: 0, silent: [] };
    /** @type {Record<string, number>} */ const byMode = { full: 0, quote: 0, ltp: 0 };
    for (const m of this.active.values()) byMode[m] += 1;
    return { state: this.state, late: this.late, planner: plannerOn(), wanted: this.refs.size, subscribed: plannerOn() ? this.active.size : this.state === "live" ? this.refs.size : 0, parked: this.parked || 0, cap: this.cap, byMode, connections: this.ws ? 1 : 0, maxConnections: 3, quick: s.quick, silent: s.silent.length, lastTickAt: this.tickAt ? new Date(this.tickAt).toISOString() : null };
  }

  /** Give (or take away) the session. A changed session drops the socket and starts again. */
  setCredentials(/** @type {string | null} */ apiKey, /** @type {string | null} */ accessToken) {
    const next = apiKey && accessToken ? { apiKey, accessToken } : null;
    const same = (/** @type {{ apiKey: string, accessToken: string } | null} */ a, /** @type {{ apiKey: string, accessToken: string } | null} */ b) => (!a && !b) || (a && b && a.apiKey === b.apiKey && a.accessToken === b.accessToken);
    if (same(this.creds, next)) return;
    this.creds = next;
    this.denied = false;
    this.attempt = 0;
    this.mutes = 0;
    this._drop();
    if (next && this.refs.size) this._connect();
    else this._set(next ? "idle" : "off");
  }

  /** @param opts - { mode: "full" | "quote" | "ltp", priority: "position" | "order" | "page" | "watchlist" | "universe" } — callers
   *  that pass nothing get what everyone got before: full mode, page priority. Pass the same opts to unsubscribe. */
  /** @param {number[]} tokens @param {{ mode?: string, priority?: string }} [opts] */
  subscribe(tokens, opts) {
    this._note(tokens, opts, 1);
    /** @type {number[]} */ const fresh = [];
    for (const t of tokens) {
      const n = this.refs.get(t) || 0;
      this.refs.set(t, n + 1);
      if (!n) fresh.push(t);
    }
    clearTimeout(this._idleTimer);
    if (!this.creds || this.denied) return;
    if (!this.ws && !this._retryTimer) this._connect();
    else if (this.state === "live") {
      if (plannerOn()) this._reconcile();
      else this._ask(fresh);
    }
  }

  /** @param {number[]} tokens @param {{ mode?: string, priority?: string }} [opts] */
  unsubscribe(tokens, opts) {
    this._note(tokens, opts, -1);
    /** @type {number[]} */ const gone = [];
    for (const t of tokens) {
      const n = (this.refs.get(t) || 0) - 1;
      if (n <= 0) {
        if (this.refs.delete(t)) gone.push(t);
      } else this.refs.set(t, n);
    }
    gone.forEach((t) => {
      this.pace.delete(t);
      this.ticks.delete(t);
      this.trail.delete(t);
    });
    if (plannerOn()) this._reconcile();
    else if (gone.length && this.state === "live") this._write({ a: "unsubscribe", v: gone });
    if (this.refs.size === 0) {
      // nobody is watching: hang up after a short grace period
      clearTimeout(this._idleTimer);
      this._idleTimer = setTimeout(() => {
        if (this.refs.size) return;
        this._drop();
        this._set(this.creds ? "idle" : "off");
      }, this.idleMs);
      if (this._idleTimer.unref) this._idleTimer.unref();
    }
  }

  isLive() {
    return this.state === "live";
  }

  /** Is this instrument usually quick, and silent now? Only in the session, counted from its first second and from the connection's. */
  silent(/** @type {number} */ token, /** @type {number} */ now = this.now()) {
    const p = this.pace.get(token);
    const quick = (token & 0xff) === SEG_INDEX || Boolean(p && p.n >= QUICK_TICKS && p.gap <= QUICK_GAP_MS);
    return quick && this.state === "live" && inSession(now) && now - Math.max((p && p.at) || 0, this.openedAt, sessionStart(now)) > SILENT_MS;
  }

  /** The quick instruments asked for, and those of them that are silent. */
  silence() {
    const now = this.now();
    const quick = [...this.refs.keys()].filter((t) => {
      const p = this.pace.get(t);
      return (t & 0xff) === SEG_INDEX || (p && p.n >= QUICK_TICKS && p.gap <= QUICK_GAP_MS);
    });
    return { quick: quick.length, silent: quick.filter((t) => this.silent(t, now)) };
  }

  /** Heartbeats but no prices in the session: most of the quick instruments are silent, or nothing at all has spoken for longer. */
  _mute(/** @type {{ quick: number, silent: number[] }} */ { quick, silent }) {
    const now = this.now();
    if (!inSession(now)) return false;
    const from = Math.max(this.openedAt, sessionStart(now));
    if (now - from <= Math.min(MUTE_MAX_MS, SILENT_MS * 2 ** this.mutes)) return false; // give a new connection its time
    return silent.length * 2 > quick || now - Math.max(this.lastTicksAt || 0, from) > MUTE_MS;
  }

  /** One look at a live connection, every few seconds: dead, silent, or silent for some instruments only ("silent": their tokens). */
  _look() {
    if (this.now() - this.lastMessageAt > this.staleMs) return this._retry("no data from Zerodha — reconnecting");
    const s = this.silence();
    if (this._mute(s)) {
      this.mutes += 1;
      return this._retry("only heartbeats from Zerodha, no prices — reconnecting");
    }
    if (s.silent.length) this._safeEmit("silent", s.silent);
    else if (this.now() - this.openedAt > 2 * 60000 && this.now() - Number(this.lastTicksAt) < MUTE_MS) this.mutes = 0; // prices have been coming in: the next silence is a new one
    return undefined;
  }

  /** The latest tick for a token — only while the stream is live, so a stale price is never served as current. */
  get(/** @type {number} */ token) {
    return this.state === "live" ? this.ticks.get(token) || null : null;
  }

  /**
   * The stream is live but silent for this one instrument, and Zerodha's own quote has a newer price (market/service.js quotes):
   * that price goes out to every listener as this instrument's tick, marked `polled` so nobody takes it for the stream's own.
   */
  correct(/** @type {number} */ token, /** @type {Quote} */ quote, /** @type {number} */ at) {
    const old = this.ticks.get(token);
    if (this.state !== "live" || !old || !(quote.last > 0) || at < Number(old.at)) return;
    // …with the book of the same moment, or none: the old bid beside the new price hid a loss from the Loss Shield (30 Dec 2026)
    const merged = { ...old, ...bookOf(quote.depth), last: quote.last, at, polled: true };
    for (const k of ["volume", "open", "high", "low", "avgPrice"]) if (/** @type {Record<string, number>} */ (/** @type {unknown} */ (quote))[k] > 0) /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (merged))[k] = /** @type {Record<string, number>} */ (/** @type {unknown} */ (quote))[k];
    this.ticks.set(token, merged);
    this._safeEmit("tick", merged);
  }

  /** Recent prices for a token, oldest first — only while the stream is live. */
  /** @returns {[number, number][]} [time, price] */
  recent(/** @type {number} */ token) {
    return this.state === "live" ? this.trail.get(token) || [] : [];
  }

  close() {
    this.creds = null;
    clearTimeout(this._idleTimer);
    this._drop();
    this._set("off");
  }

  _set(/** @type {string} */ state, /** @type {string} */ reason = "") {
    if (this.state === state && this.reason === reason) return;
    this.state = state;
    this.reason = reason;
    this.emit("state", { state, reason });
  }

  _write(/** @type {{ a: string, v: (string | number | number[])[] }} */ obj) {
    try {
      this.ws.send(JSON.stringify(obj));
    } catch (_) {
      /* the socket is going away; the reconnect will resubscribe */
    }
  }

  _ask(/** @type {number[]} */ tokens) {
    if (!tokens.length) return;
    this._write({ a: "subscribe", v: tokens });
    this._write({ a: "mode", v: ["full", tokens] });
  }

  _drop() {
    clearTimeout(/** @type {NodeJS.Timeout} */ (this._retryTimer));
    this._retryTimer = null;
    clearInterval(this._watchTimer);
    const ws = this.ws;
    this.ws = null;
    this.active.clear();
    this.ticks.clear();
    this.trail.clear();
    if (ws) {
      try {
        ws.terminate();
      } catch (_) {
        /* already closed */
      }
    }
  }

  _retry(/** @type {string} */ reason) {
    this._drop();
    this._set("down", reason);
    const wait = Math.min(this.maxRetryMs, this.retryMs * 2 ** this.attempt);
    this.attempt += 1;
    this._retryTimer = setTimeout(() => {
      this._retryTimer = null;
      if (this.creds && this.refs.size && !this.denied) this._connect();
    }, wait);
    if (this._retryTimer.unref) this._retryTimer.unref();
  }

  /**
   * Hand a tick to every listener, each on its own: a listener that throws (a bug in the scanner, the exit coach, the live
   * book…) is logged — at most once a minute — and the others still get the tick. Before, one throw here was an uncaught
   * exception, which ends the process; ticks kept coming after the restart, so it would repeat all session.
   */
  _safeEmit(/** @type {string} */ name, /** @type {number[] | Tick} */ value) {
    for (const fn of this.rawListeners(name)) {
      try {
        fn.call(this, value);
      } catch (err) {
        this.listenerErrors = (this.listenerErrors || 0) + 1;
        const t = Date.now();
        if (!this._listenerErrAt || t - this._listenerErrAt > 60000) {
          this._listenerErrAt = t;
          console.error(`[ticker] a ${name} listener failed (${this.listenerErrors} so far; the others carry on): ${err && err.message ? err.message : err}`);
        }
      }
    }
  }

  _connect() {
    if (this.ws || !this.creds) return;
    this._set("connecting");
    /** @type {any} the ws package's socket, or a stand-in */ let ws;
    try {
      // the session travels in the query string because that is Zerodha's protocol; this URL is never logged
      // handshakeTimeout: an upgrade that never answers ends in an error (and a retry) instead of "connecting" for ever
      ws = new this.WS(`${ENDPOINT}?api_key=${encodeURIComponent(this.creds.apiKey)}&access_token=${encodeURIComponent(this.creds.accessToken)}`, { handshakeTimeout: 15000 });
    } catch (err) {
      this._retry("could not open the connection");
      return;
    }
    this.ws = ws;

    ws.on("open", () => {
      if (this.ws !== ws) return;
      this.lastMessageAt = this.now();
      this.openedAt = this.lastTicksAt = this.now();
      this.firstAt = this.firstAt || this.openedAt; // the first connection since the start: with no tick yet, the silence is counted from it
      this._set("live");
      this.active.clear();
      if (plannerOn()) this._reconcile();
      else this._ask([...this.refs.keys()]);
      // a connection that goes quiet (no ticks and no heartbeat) is dead even if it never closes
      this._watchTimer = setInterval(() => {
        if (this.ws !== ws) return;
        this._look();
      }, Math.max(50, Math.min(5000, this.staleMs / 3)));
      if (this._watchTimer.unref) this._watchTimer.unref();
    });

    ws.on("message", (/** @type {Buffer} */ data, /** @type {boolean} */ isBinary) => {
      if (this.ws !== ws) return;
      this.lastMessageAt = this.now();
      this.attempt = 0; // the connection works. (Not at "open": accepted and closed at once, it was tried again every second for ever)
      if (isBinary === false || !Buffer.isBuffer(data)) {
        // text frames are not market data: JSON notes such as {"type":"order","data":{…}}
        let note = null;
        try {
          note = JSON.parse(String(data));
        } catch (_) {
          note = null;
        }
        if (note && typeof note.type === "string") this.emit("text", note);
        return;
      }
      const ticks = parseTicks(data);
      if (ticks.length) this.tickAt = this.lastTicksAt = this.lastMessageAt;
      for (const t of ticks) {
        if (!this.refs.has(t.token)) continue;
        if (this._late(t)) continue;
        // a packet without the order book (a lighter mode) does not carry the last one along
        const merged = { ...(this.ticks.get(t.token) || {}), ...("depth" in t || t.index ? null : bookOf(null)), ...t, at: this.lastMessageAt, polled: false };
        this.ticks.set(t.token, merged);
        const p = this.pace.get(t.token) || { n: 0, gap: 0, at: 0 };
        if (p.at) p.gap = p.n < 2 ? merged.at - p.at : p.gap * 0.8 + Math.min(60000, merged.at - p.at) * 0.2;
        p.n += 1;
        p.at = merged.at;
        this.pace.set(t.token, p);
        // a short trail of recent prices, for reading how fast the tape is moving
        let tr = this.trail.get(t.token);
        if (!tr) this.trail.set(t.token, (tr = []));
        if (!tr.length || merged.at - tr[tr.length - 1][0] >= 1000) {
          tr.push([merged.at, merged.last]);
          if (tr.length > 360) tr.shift();
        } else tr[tr.length - 1][1] = merged.last;
        this._safeEmit("tick", merged);
      }
    });

    ws.on("unexpected-response", (/** @type {Req} */ req, /** @type {{ statusCode: number }} */ res) => {
      if (this.ws !== ws) return;
      const code = res && res.statusCode;
      if (code === 401 || code === 403) {
        this.denied = true;
        this._drop();
        this._set("denied", "Zerodha refused the live stream — the Kite session has expired or was closed. Log in to Kite again.");
      } else this._retry(`Zerodha answered HTTP ${code}`);
    });

    // an "error" is always followed by "close"; without a listener it would crash the process
    ws.on("error", () => {});

    ws.on("close", () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.creds && this.refs.size && !this.denied) this._retry("the connection closed");
      else this._set(this.creds ? (this.denied ? "denied" : "idle") : "off", this.reason);
    });
  }
}

module.exports = { KiteTicker, parseTicks, encodeTicks };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/http").Req} Req */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof bookOf>>["depth"]>} BookOfDepth */
/** @typedef {{ token: number, last: number, lastQty?: number, avgPrice?: number, volume?: number, buyQty?: number, sellQty?: number, open?: number, high?: number, low?: number, prevClose?: number, oi?: number, oiHigh?: number, oiLow?: number, lastTradeTime?: number, exchangeTime?: number, mode?: string, bid?: number | null, bidQty?: number | null, ask?: number | null, askQty?: number | null, depth?: { b: number[][], a: number[][] } | null, at?: number, polled?: boolean, index?: boolean }} Tick */
/** @typedef {{ token: number, last: number, prevClose: number, change: number, changePct: number, open: number, high: number, low: number, volume: number, avgPrice: number, buyQty: number, sellQty: number, upperCircuit: number, lowerCircuit: number, time: string, oi: number | null, oiHigh: null, oiLow: null, depth: { b: number[][], a: number[][] } }} Quote */
/** @typedef {NonNullable<ReturnType<typeof parsePacket>>} ParsePacketOut */
/** @typedef {{ full: number, quote: number, ltp: number, pri: number[] }} Need */
/** @typedef {"full" | "quote" | "ltp"} Mode  how much of an instrument is streamed */
