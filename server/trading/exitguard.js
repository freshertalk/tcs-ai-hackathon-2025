"use strict";
// The Exit Guard (5 Dec 2026) — docs/architecture/25-exit-guard.md.
//
// WHAT IT IS FOR: "Exit timing, day by day" shows the same loss again and again: a position reaches a good profit, the price
// turns, and the profit is booked late, small, or as a loss. The guard watches every open cash position on every live
// reading; when a position in profit has run far enough and the price turns back with evidence, it PROPOSES closing that one
// position at the best price available. The owner sees a live popup with every figure and presses Approve or Not now.
//
// WHAT IT MAY DO, AND ONLY THIS:
//   · nothing at all while the trading switch is OFF, Zerodha is not connected, or the market is closed
//   · raise a proposal (words on a screen: no order)
//   · on the owner's Approve — and only then — close THAT ONE position with ONE limit order, through TradingService
//     (the switch, the audit, the per-order rules and Zerodha's own checks all apply; this file has no way to the broker)
//   · follow that order for a few seconds inside the band the popup stated, never past the break-even-after-charges floor
//   · give up loudly: cancel what is left (or put a re-used stop-loss back as it was) and say so
// It never opens a position, never places a market order, never acts on two positions at once, never uses an AI model.
//
// 27 Dec 2026, THE LOSS SIDE (the Loss Shield, trading/lossshield.js): the same popup and the same single LIMIT order on the
// owner's press, for a position that is LOSING: its loss reached the limit for one trade, the price reached the stop named
// with the entry, the day's loss limit is reached, or the desk's exit reading says "exit now". Such a proposal has
// kind "protect". It has no break-even floor (the position is already under it): the band the popup states is the bound.
// Everything else above holds unchanged: nothing is sent without the press.
//
// The rules themselves (when it speaks, at what price) are pure arithmetic in exitguard-rules.js; this file is the plumbing:
// the readings in, the proposals, the approval, the order's life, the record.

const { EventEmitter } = require("node:events");
const crypto = require("node:crypto");
const { LIVE } = require("./service");
const R = require("./exitguard-rules");
/** @type {Quote} */ const NO_QUOTE = Object.freeze({ last: null, bid: null, ask: null, at: 0 }); // a position not looked at yet
const { bookNow } = require("../market/flow");
const { withPriority } = require("../kite-governor"); // 6 Dec 2026: this loop's Zerodha calls go first (the "trade" lane)
const { nseOpen } = require("../alert-watch");
const { squareOffAt } = require("../market/session");

const NAME = "exit_guard"; // the record: one item per proposal (docs.js COLLECTIONS)
const SETTINGS = "trading/exitguard.json";
const KEEP = 600; // proposals kept in the record
const STALE_MS = 3000; // a live price older than this is read again before an approval is priced
const DEAD_MS = 10000; // …and older than this cannot price an order at all
const FIRST_MS = 700; // the first look at a placed order
const STEP_MS = 1500; // between two looks at a waiting order
const MAX_STEPS = 4; // how many times a waiting order may be moved
const MAX_FOLLOW_MS = 12000; // a waiting order is given up after this, whatever else
const SHOW_MS = 45000; // a finished proposal stays on the popup this long (the result is read there)
const SCORE_AFTER_MS = 16 * 60000;
const TICK_MS = 500;
const REF_RE = /^[A-Za-z0-9_-]{8,64}$/;
// 7 Dec 2026: why an order was given up is already a sentence; it follows as one (it read "cancelled (It was not filled in time.).")
const sayWhy = (/** @type {string} */ why) => {
  const t = String(why || "").trim();
  return t ? ` ${/[.!?]$/.test(t) ? t : `${t}.`}` : "";
};
const SQUARE_OFF_MIN = 2; // minutes before the broker's own square-off: too late for the guard
// 6 Dec 2026 (the in-depth review): the figures of the follow-ups that keep a closing order honest after the approval
const HAND_MS = MAX_FOLLOW_MS + 20000; // how long one hand-over to the Risk Guardian lasts (renewed while a stop is put back)
const CHECKS = 4; // reads of the order book (about five seconds) for an exit Zerodha did not confirm
const LIMBO_MAX = 20; // reads of an order in a status that is neither waiting nor ended (CANCEL PENDING…) before it is said
const SHORT_LOOKS = 2; // a position smaller than the order must read so twice (Zerodha's positions lag a fill by a moment)
const BLIND_MAX = 4; // rounds without a readable position before the order is given up all the same
const BACKOFF = [1500, 3000, 5000, 10000, 15000]; // between two tries of putting a stop back
const TASK_TRIES = 240; // …about an hour of tries, then it is said plainly and left to the owner
const SCORE_WAIT_MS = 250; // the clock waits at most this long for scoring and follow-up work started in one round
const OVN_MS = 30000; // how often the overnight quantities of delivery positions are read again
const RG_TAG_RE = R.RG_TAG_RE;
const { num, r2 } = require("../figures");
const istDay = (/** @type {number} */ ms) => new Date(ms + 5.5 * 3600000).toISOString().slice(0, 10);
/** Resolves when `promise` settles or after `ms`, whichever is first (the promise itself carries on). The short timer keeps
 *  the process awake for those few milliseconds on purpose: the round must end even when nothing else is running. */
const atMost = (/** @type {Promise<unknown>} */ promise, /** @type {number} */ ms) =>
  /** @type {Promise<void>} */ (new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    promise.then(
      () => {
        clearTimeout(t);
        resolve();
      },
      () => {
        clearTimeout(t);
        resolve();
      }
    );
  }));
const rs = R.rs;
const ENDED = new Set(["filled", "part", "unfilled", "rejected", "failed", "unknown", "dismissed", "expired", "withdrawn"]);
/** @type {Record<string, string>} */ const WORD = { live: "waiting for your answer", placing: "being sent", working: "at Zerodha", filled: "filled", part: "partly filled", unfilled: "not filled", rejected: "rejected by Zerodha", failed: "not sent", unknown: "not confirmed", dismissed: "set aside", expired: "expired", withdrawn: "withdrawn" };

class ExitGuardError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "invalid", /** @type {number} */ status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

class ExitGuard extends EventEmitter {
  /**
   * @param trading  the TradingService of the owner's account: status, positions and orders are read; an order is sent only
   *                 inside approve() and the follow-up of that same order
   * @param flight   the flight deck: its looks at each open position are this guard's readings (flight.on("pos"))
   * @param market   the market service: the order book's depth and order flow (reads only)
   * @param docs     the record store
   * @param publish  () => tell the open pages that something changed (the live channel's "exitguard" topic)
   */
  constructor(/** @type {ConstructorArgs} */ { trading, flight = null, market = null, docs, publish = null, lease = null, riskGuardian = null, shield = null, now = () => Date.now(), log = console }) {
    super();
    this.trading = trading;
    this.flight = flight;
    this.market = market;
    this.docs = docs;
    this.publish = publish;
    this.now = now;
    this.log = log;
    // 27 Dec 2026: what the Loss Shield protects a position at (TradingService.shieldFor); absent = no loss-side popups
    this.shield = typeof shield === "function" ? shield : null;
    // 6 Dec 2026: the trading lease (server/trading/lease.js; absent = held) — asked only by follow-ups picked up after a
    // restart, never by an approval — and the Risk Guardian (set by app.js), told when one of its stops becomes an exit
    this.lease = lease;
    this.riskGuardian = riskGuardian;
    /** @type {Map<string, Task>} */ this._tasks = new Map(); // follow-ups that outlive a proposal: a stop to put back, a left-over exit to withdraw, an order to find
    /** @type {Promise<void> | null} */ this._tasking = null;
    /** @type {OvnState} */ this._ovn = { at: 0, map: new Map(), busy: false }; // delivery positions' overnight quantities (for the charges)
    /** @type {Map<string, Watched>} */ this.watch = new Map(); // position key → { pos, mem, quote, last }
    /** @type {Map<string, Proposal>} */ this.proposals = new Map(); // id → proposal (live, working, or finished a short while ago)
    /** @type {Set<string>} */ this._busy = new Set(); // position keys with an approval in flight
    /** @type {Settings | null} */ this._settings = null;
    /** @type {NodeJS.Timeout | null} */ this._timer = null;
    /** @type {Promise<void> | null} */ this._ticking = null;
    this._seq = 0;
    this._errAt = 0;
    this._manual = false;
    this._recovered = false;
  }

  /* ------------------------------------------------------------------------------ settings */
  /** @returns {Settings} */
  settings() {
    if (!this._settings) {
      let saved = null;
      try {
        saved = this.docs.read(SETTINGS, null);
      } catch (_) {
        saved = null;
      }
      this._settings = R.cleanSettings((saved && saved.settings) || {}, R.DEFAULTS);
    }
    return { ...this._settings };
  }

  setSettings(/** @type {Patch} */ patch = {}, /** @type {string} */ by = "") {
    const before = this.settings();
    this._settings = R.cleanSettings(patch || {}, before);
    this.docs.write(SETTINGS, { settings: this._settings, changedAt: new Date(this.now()).toISOString(), changedBy: by });
    this._note(by, "exit guard: settings", patch, { ok: true, ...this._settings });
    // switched off: what is waiting (a proposal about a LOSING position is the Loss Shield's and stays, 28 Dec 2026) for an answer is withdrawn (an order already at Zerodha is still followed to its end)
    if (!this._settings.enabled) for (const p of this.proposals.values()) if (p.state === "live" && p.kind !== "protect" && !this._busy.has(p.key)) this._end(p, "withdrawn", { why: "The Exit Guard was switched off." });
    this._changed();
    return this.settings();
  }

  /* ------------------------------------------------------------------------------ small helpers */
  _note(/** @type {string} */ by, /** @type {string} */ action, /** @type {object} */ input, /** @type {object} */ result) {
    try {
      if (typeof this.trading.note === "function") this.trading.note(by || "exit guard", action, input, result);
    } catch (_) {
      /* the audit log's own failure is logged there */
    }
  }

  _changed() {
    try {
      if (typeof this.publish === "function") this.publish();
    } catch (_) {
      /* a page that could not be told reads it on its next poll */
    }
  }

  /** @returns {Status} */
  _status() {
    try {
      return this.trading.status();
    } catch (_) {
      return { enabled: false, connected: false };
    }
  }

  /** May the guard speak at all just now? @returns "" or the reason it may not */
  _closed(/** @type {number} */ now, /** @type {string} */ product = "MIS", /** @type {{ protect?: boolean }} */ { protect = false } = {}) {
    const st = this._status();
    // (the Loss Shield's popups have their own switch: switching the profit side off does not switch protection off)
    if (!protect && !this.settings().enabled) return "The Exit Guard is switched off.";
    if (!st.enabled) return "Trading is switched OFF: the Exit Guard only works while it is ON.";
    if (!st.connected) return "Zerodha is not connected.";
    if (!nseOpen(now)) return "The market is closed.";
    if (product === "MIS" && squareOffAt(now, { cas: true }) - now < SQUARE_OFF_MIN * 60000) return "The broker's own square-off is under two minutes away.";
    return "";
  }

  _slot(/** @type {string} */ key) {
    return this.flight && this.flight.slots ? this.flight.slots.get(key) || null : null;
  }

  _flow(/** @type {Slot | null} */ slot) {
    try {
      const f = slot && this.market ? bookNow(this.market, slot.token, this.now()) : null;
      return f ? { pressure: f.pressure, deltaRatio60Pct: f.deltaRatio60Pct } : null;
    } catch (_) {
      return null;
    }
  }

  _depth(/** @type {Slot | null} */ slot) {
    try {
      const t = slot && slot.token && this.market && this.market.ticker ? this.market.ticker.get(slot.token) : null;
      return t && t.depth ? t.depth : null;
    } catch (_) {
      return null;
    }
  }

  _liveFor(/** @type {string} */ key) {
    for (const p of this.proposals.values()) if (p.key === key && !ENDED.has(p.state)) return p;
    return null;
  }

  /* ------------------------------------------------------------------------------ 6 Dec 2026: helpers of the in-depth review */
  /** The streamed tick of a position's own instrument (for a BSE position: the BSE book, never NSE's). */
  _tickOf(/** @type {Slot | null} */ slot) {
    try {
      return slot && slot.token && this.market && this.market.ticker && typeof this.market.ticker.get === "function" ? this.market.ticker.get(slot.token) || null : null;
    } catch (_) {
      return null;
    }
  }

  /**
   * A BSE position's quote, from its own streamed BSE tick only. The market service's quotes are keyed "NSE:<symbol>", so a
   * BSE exit used to be priced from NSE's book. No BSE tick, or an old one: no bid or offer (nothing is proposed or priced).
   */
  _bseQuote(/** @type {Slot | null} */ slot, /** @type {number | null} */ last = null) {
    const t = this._tickOf(slot);
    const at = t && num(t.at) && t.at <= this.now() ? t.at : 0;
    const fresh = t && at && this.now() - at <= DEAD_MS;
    return { last: t && num(t.last) && t.last > 0 ? t.last : last, bid: fresh && num(t.bid) && t.bid > 0 ? t.bid : null, ask: fresh && num(t.ask) && t.ask > 0 ? t.ask : null, at: at || 0 };
  }

  /**
   * Shares of a delivery position carried from an earlier day (they pay delivery charges). The flight deck's view does not say,
   * so the positions are read now and then; until they are, a CNC position is charged as delivery — the dearer reading, so a
   * popup never shows more profit than the contract note will.
   */
  _overnightOf(/** @type {Held} */ pos) {
    if (pos.product !== "CNC") return 0;
    this._readFacts();
    const v = this._ovn.map.get(pos.key);
    return v === undefined ? pos.qty : v;
  }

  /**
   * Brokerage the entry side has already paid today, per executed order (₹20 or 0.03%, whichever is lower): what the orders of
   * this side in this position came to, when they can be read. null: not known, one entry order is assumed.
   */
  _entryBrokerageOf(/** @type {Held} */ pos) {
    this._readFacts();
    const list = this._ovn.entries ? this._ovn.entries.get(`${pos.key}:${pos.side === "short" ? "SELL" : "BUY"}`) : null;
    if (!list || list.size < 2) return null;
    return [...list.values()].reduce((a, v) => a + Math.min(20, v * 0.0003), 0);
  }

  _readFacts() {
    const now = this.now();
    if (!this._ovn.busy && now - this._ovn.at >= OVN_MS) {
      this._ovn.busy = true;
      Promise.resolve()
        .then(() => (typeof this.trading.trades === "function" ? this.trading.trades().catch(() => []) : []))
        .then((trades) => {
          /** @type {Map<string, Map<string, number>>} */ const m = new Map();
          for (const t of Array.isArray(trades) ? trades : []) {
            const k = `${t.exchange}:${t.symbol}:${t.product}:${t.side}`;
            let of = m.get(k);
            if (!of) m.set(k, (of = new Map()));
            of.set(t.orderId, (of.get(t.orderId) || 0) + t.quantity * t.price);
          }
          this._ovn.entries = m;
        })
        .then(() => this.trading.positions())
        .then((r) => {
          /** @type {Map<string, number>} */ const map = new Map();
          for (const x of (r && r.net) || []) if (x && x.product === "CNC") map.set(`${x.exchange}:${x.symbol}:${x.product}`, Math.abs(Number(x.overnight) || 0));
          this._ovn.map = map;
        })
        .catch(() => {})
        .finally(() => {
          this._ovn.busy = false;
          this._ovn.at = this.now();
        });
    }
  }

  /** How much of THIS side of the position Zerodha shows now: { ok, qty, flipped }. ok false: the positions could not be read. */
  async _held(/** @type {{ exchange: string, symbol: string, product: string, side: string }} */ x) {
    try {
      const { net } = await this.trading.positions();
      const row = (net || []).find((/** @type {Shape2} */ r) => r.exchange === x.exchange && r.symbol === x.symbol && r.product === x.product && r.quantity !== 0);
      if (!row) return { ok: true, qty: 0, flipped: false };
      const side = row.quantity > 0 ? "long" : "short";
      return { ok: true, qty: side === x.side ? Math.abs(row.quantity) : 0, flipped: side !== x.side };
    } catch (_) {
      return { ok: false, qty: 0, flipped: false }; // not known: `ok` says so, and nobody reads the 0
    }
  }

  /** The price now: Zerodha's, or 0 when it cannot be read. */
  async _lastOf(/** @type {{ symbol: string }} */ x) {
    try {
      const q = this.market ? (await this.market.quotes([x.symbol])).quotes[x.symbol] : null;
      return q && Number(q.last) > 0 ? Number(q.last) : 0;
    } catch (_) {
      return 0;
    }
  }

  /** Tell the Risk Guardian (when it offers the hand-over): { offered, ok, live, why }. Never throws. */
  async _rgSay(/** @type {string} */ kind, /** @type {string | Partial<Payload>} */ payload) {
    const rg = /** @type {Record<string, (x: string | Partial<Payload>) => Promise<Stored>> | null} */ (/** @type {unknown} */ (this.riskGuardian));
    if (!rg || typeof rg[kind] !== "function") return { offered: false, ok: false, live: false, why: "" };
    try {
      const r = await rg[kind](payload);
      return { offered: true, ok: !(r && r.ok === false), live: Boolean(r && r.ok !== false && !r.noop), why: (r && (r.why || r.message || r.reason)) || "" };
    } catch (err) {
      return { offered: true, ok: false, live: false, why: err && err.message ? err.message : String(err) };
    }
  }

  /** Without an order id (the exit never went out) the hand-over is ended by its position (1 Jan 2027: it stood for 32 seconds, and no stop was moved). */
  _rgDone(/** @type {string | null} */ orderId, /** @type {{ exchange: string, symbol: string, product: string } | null} */ x = null) {
    if (orderId) this._rgSay("exitDone", orderId).catch(() => {});
    else if (x) this._rgSay("exitDone", { exchange: x.exchange, symbol: x.symbol, product: x.product }).catch(() => {});
  }

  _handOver(/** @type {{ exchange: string, symbol: string, product: string }} */ x, /** @type {string | null} */ orderId, /** @type {string} */ by) {
    return this._rgSay("exitInProgress", { exchange: x.exchange, symbol: x.symbol, product: x.product, orderId: orderId || null, by: by || "exit guard", until: this.now() + HAND_MS });
  }

  /** A write whose answer never came back (it may well have reached Zerodha). */
  static uncertain(/** @type {Stored} */ err) {
    return Boolean(err && (err.uncertain === true || err.code === "uncertain" || err.name === "TimeoutError" || err.name === "AbortError"));
  }

  static eligible(/** @type {Held} */ v) {
    if (!v || !(v.exchange === "NSE" || v.exchange === "BSE")) return false;
    if (v.product === "MIS") return v.side === "long" || v.side === "short";
    return v.product === "CNC" && v.side === "long"; // a CNC "short" is a sale of holdings, not a position to buy back
  }

  /* ------------------------------------------------------------------------------ the readings in */
  /** One look of the flight deck at one position (at most four a second). Never throws: a reading is never worth a crash. */
  onLook(/** @type {Look} */ view) {
    try {
      this._onLook(view);
    } catch (err) {
      const now = this.now();
      if (now - this._errAt > 60000) {
        this._errAt = now;
        this.log.error("[exit guard] a reading could not be judged:", err && err.message ? err.message : err);
      }
    }
  }

  _onLook(/** @type {Look} */ view) {
    const a = view && view.advice;
    if (!a || !a.metrics || !ExitGuard.eligible(view)) return;
    this._recover(); // after a restart: what the last run left half done (once)
    const now = this.now();
    const m = a.metrics;
    /** @type {Held} */ const pos = { key: view.key, symbol: view.symbol, exchange: view.exchange, product: view.product, side: view.side, qty: Math.abs(view.qty), avg: view.avg, entryAt: view.entryAt };
    const paid = this._entryBrokerageOf(pos);
    if (paid !== null) pos.entryBrokerage = paid;
    pos.overnight = this._overnightOf(pos); // 6 Dec 2026: a carried delivery position is charged as delivery
    let w = this.watch.get(pos.key);
    if (!w || w.pos.side !== pos.side || w.pos.entryAt !== pos.entryAt) {
      // 6 Dec 2026: a new trade in the same stock (reversed, or closed and opened again): what was proposed was about the old one
      if (w) {
        const old = this._liveFor(pos.key);
        if (old && old.state === "live" && !this._busy.has(pos.key)) this._end(old, "withdrawn", { why: `The position is not the one proposed any more (now ${pos.side} ${pos.qty} at ${rs(pos.avg)}, a new trade).` });
        else if (old && old.state === "working" && old.order) old.order.nextAt = now; // the order's follow-up reads the position at once
      }
      w = { pos, mem: null, quote: NO_QUOTE, last: null };
      this.watch.set(pos.key, w);
    } else if (w.pos.qty !== pos.qty || Math.abs(w.pos.avg - pos.avg) > 0.005) {
      // the position was added to or part-closed: what was proposed no longer describes it
      const p = this._liveFor(pos.key);
      if (p && p.state === "live") this._end(p, "withdrawn", { why: `The position changed (${p.qty} at ${rs(p.avg)} → ${pos.qty} at ${rs(pos.avg)}).` });
      else if (p && p.state === "working" && p.order) p.order.nextAt = now; // 6 Dec 2026: the follow-up reads the position at once
      if (w.mem) Object.assign(w.mem, { holdN: 0, holdSince: 0 });
    }
    w.pos = pos;
    // 6 Dec 2026: the flight deck hands the SAME look over again when an AI answer or a level arrives (flight.js `_view`, with
    // the look's own time in `at`). That is not a new reading: it is not judged twice, and its prices keep their own age.
    const lookAt = num(view.at) && view.at > 0 ? view.at : null;
    if (lookAt !== null && w.viewAt === lookAt) return;
    w.viewAt = lookAt;
    const slot = this._slot(pos.key);
    w.quote = { last: m.last, bid: num(m.bid) ? m.bid : null, ask: num(m.ask) ? m.ask : null, at: lookAt !== null && lookAt <= now ? lookAt : now };
    if (pos.exchange === "BSE") w.quote = this._bseQuote(slot, m.last); // 6 Dec 2026: a BSE position, priced from the BSE book only
    const st = this.settings();
    const d = R.detect(pos, { now, last: m.last, bid: w.quote.bid, ask: w.quote.ask, bars: slot && slot.ctx ? slot.ctx.bars : [], unit: m.unit, rsi: m.rsi1, flow: this._flow(slot), coach: { state: a.state, word: a.word, pressure: a.pressure }, peak: m.peak }, w.mem, st);
    w.mem = d.memory;
    w.last = { at: now, armed: d.armed, best: d.best, bestAt: d.bestAt, run: d.run, pull: d.pull, need: d.need, R: d.R, spike: d.spike, score: d.score, wanted: d.wanted, givebackPct: d.givebackPct, blocked: d.blocked, net: d.exit ? d.exit.net : null, held: d.held };
    // 27 Dec 2026, the loss side: the Loss Shield's reading of the same look
    let sh = null;
    try {
      sh = this.shield ? this.shield(pos.key) : null;
    } catch (_) {
      sh = null;
    }
    const g = R.protect(pos, { now, last: m.last, bid: w.quote.bid, ask: w.quote.ask, coach: { state: a.state, reasons: a.reasons && a.reasons.exit } }, sh, w.prot);
    w.prot = g.memory;
    const p = this._liveFor(pos.key);
    if (p) {
      // (an approval in flight owns the proposal: no reading may withdraw or re-price it under the order being sent)
      if (p.state === "live" && !this._busy.has(pos.key)) {
        if (p.kind === "protect") this._refreshProtect(p, w, g, now, slot);
        else this._refresh(p, w, d, now, slot);
      }
      return;
    }
    if (this._busy.has(pos.key)) return;
    if (d.fire && !this._closed(now, pos.product) && this._propose(w, d, now, slot)) return;
    if (g.fire && !this._closed(now, pos.product, { protect: true })) this._propose(w, d, now, slot, { ...g, shield: sh });
  }

  /** The positions on the board changed: a position that is gone has nothing left to propose. */
  onBoard() {
    this._recover();
    if (!this.flight || !this.flight.slots) return;
    for (const key of [...this.watch.keys()]) {
      if (this.flight.slots.has(key)) continue;
      this.watch.delete(key);
      const p = this._liveFor(key);
      if (p && p.state === "live" && !this._busy.has(key)) this._end(p, "withdrawn", { why: "The position is closed." });
      // 6 Dec 2026: an exit order still working for a position that has gone is looked at now (and withdrawn: it would open one)
      else if (p && p.state === "working" && p.order) p.order.nextAt = this.now();
    }
  }

  /* ------------------------------------------------------------------------------ a proposal */
  /** @returns {Priced} */
  _priced(/** @type {Held} */ pos, /** @type {Quote} */ quote, /** @type {{ floor: number | null, band: number, anchor?: number, depth?: Depth | null }} */ o, /** @type {Slot | null} */ slot) {
    const px = R.priceFor(pos, quote, { floor: o.floor, band: o.band, anchor: o.anchor, depth: o.depth === undefined ? this._depth(slot) : o.depth });
    if (!px.ok) return px;
    // the bid far under the last trade (or the offer far over it): a wide or broken book is no place for an automatic price
    const s = pos.side === "long" ? 1 : -1;
    if (num(quote.last) && s * (quote.last - px.touch) > Math.max(3 * o.band, quote.last * 0.002)) return { ok: false, reason: "wide", touch: px.touch };
    return { ...px, money: R.money(pos, px.limit) };
  }

  /** @param g  27 Dec 2026: the Loss Shield's reading when this is a protective proposal (rules.protect), else null */
  _propose(/** @type {Watched} */ w, /** @type {Detected} */ d, /** @type {number} */ now, /** @type {Slot | null} */ slot, /** @type {Protection | null} */ g = null) {
    const pos = w.pos;
    const st = this.settings();
    const floor = g ? R.protectFloor(pos) : R.floorOf(pos);
    const last = Number(w.quote.last);
    const band = g ? R.protectBand(d.R, last) : R.bandOf(d.R, last);
    const drift = R.driftOf(band, last);
    const px = this._priced(pos, w.quote, { floor, band }, slot);
    if (!px.ok) return null;
    if (!g && (px.money.net <= 0 || px.money.net < st.minProfit)) return null;
    if (g && px.money.net >= 0) return null; // at the price it would get it is not a loss: nothing to protect
    const best = R.money(pos, d.best);
    this._seq += 1;
    /** @type {Proposal} */ const p = {
      id: `xg${now.toString(36)}${crypto.randomBytes(3).toString("hex")}`,
      key: pos.key,
      symbol: pos.symbol,
      exchange: pos.exchange,
      product: pos.product,
      side: pos.side,
      action: pos.side === "long" ? "SELL" : "BUY",
      qty: pos.qty,
      avg: pos.avg,
      overnight: num(pos.overnight) ? pos.overnight : 0,
      ...(num(pos.entryBrokerage) ? { entryBrokerage: pos.entryBrokerage } : {}),
      entryAt: pos.entryAt,
      state: "live",
      kind: g ? "protect" : "profit",
      protect: g ? { rule: g.rule, loss: r2(-px.money.net), cap: g.shield && num(g.shield.tradeCap) ? g.shield.tradeCap : null, stop: g.rule === "stop" && g.shield ? g.shield.stop : null } : null,
      createdAt: now,
      expiresAt: now + st.approveSecs * 1000,
      endAt: null,
      mode: g ? "protect" : d.mode,
      sensitivity: st.sensitivity,
      trigger: { best: d.best, bestAt: d.bestAt, bestClock: d.bestAt ? R.clock(d.bestAt) : "", run: d.run, pull: d.pull, need: d.need, R: d.R, spike: d.spike, givebackPct: d.givebackPct, score: d.score, wanted: d.wanted, checks: d.checks.map((/** @type {{ key: string, text: string }} */ c) => c.key), last: w.quote.last },
      reasons: g ? g.reasons : d.reasons,
      price: { limit: px.limit, touch: px.touch, worst: px.worst, floor: g ? null : floor, band, drift, last: w.quote.last, bid: w.quote.bid, ask: w.quote.ask, swept: px.swept, at: now, first: px.limit },
      money: { ...px.money, bestNet: best.net, givenBack: r2(best.net - px.money.net) },
      plan: null,
      approval: null,
      order: null,
      result: null,
      outcome: null,
      why: "",
      alert: "",
      events: [{ at: now, kind: "proposed", text: g ? `Proposed by the Loss Shield: ${pos.side === "long" ? "sell" : "buy back"} ${pos.qty} ${pos.symbol} at ${rs(px.limit)} (limit), a loss of about ${rs(-px.money.net)} after charges.` : `Proposed: ${pos.side === "long" ? "sell" : "buy back"} ${pos.qty} ${pos.symbol} at ${rs(px.limit)} (limit), net about ${rs(px.money.net)}.` }],
    };
    this.proposals.set(p.id, p);
    this._note("exit guard", g ? "loss shield: proposed" : "exit guard: proposed", { id: p.id, symbol: p.symbol, side: p.side, quantity: p.qty, limit: p.price.limit, floor: p.price.floor, band }, { ok: true, net: p.money.net, mode: p.mode, reasons: p.reasons.slice(0, 3) });
    this.log.log(g ? `[exit guard] ${p.symbol} ${p.side} ${p.qty}: the Loss Shield proposed ${p.action} at ${p.price.limit} (${g.rule}, loss ${p.protect ? p.protect.loss : 0})` : `[exit guard] ${p.symbol} ${p.side} ${p.qty}: proposed ${p.action} at ${p.price.limit} (best ${d.best}, pullback ${d.pull})`);
    this._save(p);
    this._changed();
    this._ensureTimer();
    this.emit("proposal", this._view(p));
    // what is already waiting at Zerodha for this position (a stop-loss, say): read once, shown on the popup
    this._plan(p).catch(() => {});
    return p;
  }

  async _plan(/** @type {Proposal} */ p) {
    try {
      p.plan = R.planFor(p, await this.trading.orders(), (s) => LIVE.has(s));
    } catch (_) {
      p.plan = { reuse: null, blocked: null, notes: [], unread: true };
    }
    this._changed();
    return p.plan;
  }

  /** A live proposal on a new reading: the price and the money follow the market; a turn that failed is withdrawn. */
  _refresh(/** @type {Proposal} */ p, /** @type {Watched} */ w, /** @type {Detected} */ d, /** @type {number} */ now, /** @type {Slot | null} */ slot) {
    const s = p.side === "long" ? 1 : -1;
    if (s * (d.best - p.trigger.best) >= R.TICK - 1e-9) {
      const mem = w.mem;
      if (mem) Object.assign(mem, { mutedUntil: 0, holdN: 0, holdSince: 0 });
      return this._end(p, "withdrawn", { why: `The price went on to a new ${p.side === "long" ? "high" : "low"} (${rs(d.best)}): the turn did not hold, so there is nothing to do yet.` });
    }
    const why = this._closed(now, p.product);
    if (why) return this._end(p, "withdrawn", { why });
    const px = this._priced(p, w.quote, { floor: p.price.floor, band: p.price.band }, slot);
    if (!px.ok) {
      if (px.reason === "below_floor") return this._end(p, "withdrawn", { why: "Closing now would no longer leave a profit after charges: the Exit Guard stands down." });
      p.price.stale = true; // no bid/offer on this reading: the last price stays, an approval reads a fresh one
      return null;
    }
    if (px.money.net <= 0) return this._end(p, "withdrawn", { why: "Closing now would no longer leave a profit after charges: the Exit Guard stands down." });
    Object.assign(p.price, { limit: px.limit, touch: px.touch, worst: px.worst, last: w.quote.last, bid: w.quote.bid, ask: w.quote.ask, swept: px.swept, at: now, stale: false });
    p.money = { ...px.money, bestNet: p.money.bestNet, givenBack: r2(p.money.bestNet - px.money.net) };
    Object.assign(p.trigger, { pull: d.pull, givebackPct: d.givebackPct, last: w.quote.last });
    return p;
  }

  /** A live Loss Shield proposal on a new reading: its price and its loss follow the market; a loss back inside the limit withdraws it. */
  _refreshProtect(/** @type {Proposal} */ p, /** @type {Watched} */ w, /** @type {Protection} */ g, /** @type {number} */ now, /** @type {Slot | null} */ slot) {
    const why = this._closed(now, p.product, { protect: true });
    if (why) return this._end(p, "withdrawn", { why });
    const prot = w.prot || (w.prot = R.newProtect());
    if (!g.breach) {
      // three looks running without the reason: one print back over the line is not a recovery
      prot.okN = (prot.okN || 0) + 1;
      if (prot.okN >= R.PROTECT.clearLooks) return this._end(p, "withdrawn", { why: "The loss is back inside your limit: the Loss Shield stands down. It asks again if the limit is reached again." });
    } else prot.okN = 0;
    const px = this._priced(p, w.quote, { floor: R.protectFloor(p), band: p.price.band }, slot);
    if (!px.ok) {
      p.price.stale = true; // no bid/offer on this reading: the last price stays, an approval reads a fresh one
      return null;
    }
    Object.assign(p.price, { limit: px.limit, touch: px.touch, worst: px.worst, last: w.quote.last, bid: w.quote.bid, ask: w.quote.ask, swept: px.swept, at: now, stale: false });
    p.money = { ...px.money, bestNet: p.money.bestNet, givenBack: r2(p.money.bestNet - px.money.net) };
    p.protect = { ...p.protect, loss: px.money.net < 0 ? r2(-px.money.net) : 0 };
    p.trigger.last = w.quote.last;
    return p;
  }

  _end(/** @type {Proposal} */ p, /** @type {string} */ state, /** @type {{ why?: string, alert?: string }} */ extra = {}) {
    if (ENDED.has(p.state)) return p;
    const now = this.now();
    Object.assign(p, extra, { state, endAt: now });
    p.events.push({ at: now, kind: state, text: extra.why || extra.alert || `The proposal is ${WORD[state]}.` });
    const w = this.watch.get(p.key);
    // how long this position stays quiet afterwards (a new best ends the silence at once: rules.detect)
    const quiet = state === "dismissed" ? this.settings().snoozeMins * 60000 : state === "expired" ? 60000 : state === "withdrawn" ? 0 : 15000;
    if (w && p.kind === "protect") {
      // the loss side keeps its own silence, longer each time it is refused or left unanswered (so one position cannot ring
      // all day); a breach that still holds is asked about again after it, and at once if the loss has grown (rules.protect)
      const q = R.protectQuiet(w.prot, state, this.settings().snoozeMins);
      w.prot = { ...R.newProtect(), ...(w.prot || {}), mutedUntil: q.ms ? now + q.ms : 0, nos: q.nos, unanswered: q.unanswered, lossAtMute: q.ms && p.protect ? p.protect.loss || 0 : 0, holdN: 0, holdSince: 0, okN: 0, rule: "" };
    } else if (w && w.mem) {
      Object.assign(w.mem, { mutedUntil: quiet ? now + quiet : 0, mutedBest: w.mem.best, holdN: 0, holdSince: 0 });
    }
    this._note((p.approval && p.approval.by) || "exit guard", `exit guard: ${state}`, { id: p.id, symbol: p.symbol }, { ok: !["failed", "rejected", "unknown"].includes(state), why: p.why || "", filled: p.order ? p.order.filled : 0, average: p.order ? p.order.average : null });
    // 6 Dec 2026: the Risk Guardian has its order back — unless the order may still be working ("unknown": the hand-over then
    // runs out by itself) or a stop is still being put back (the follow-up says so when it is)
    if (p.order && p.order.id && state !== "unknown" && !this._tasks.has(p.order.id)) this._rgDone(p.order.id);
    this.log.log(`[exit guard] ${p.symbol}: ${state}${p.why ? ` — ${p.why}` : ""}`);
    this._save(p);
    this._changed();
    this.emit("ended", this._view(p));
    return p;
  }

  /* ------------------------------------------------------------------------------ the owner's answer */
  /** "Not now": this position is left alone for the snooze time, or until it makes a new best and turns again. */
  dismiss(/** @type {string} */ id, /** @type {string} */ by = "") {
    const p = this.proposals.get(String(id || ""));
    if (!p) throw new ExitGuardError("That exit proposal is no longer there.", "gone", 404);
    if (p.state !== "live") return this._view(p);
    p.approval = { by, at: this.now(), answer: "not-now" };
    const mins = this.settings().snoozeMins;
    const w = this.watch.get(p.key);
    const wait = Math.round(R.protectQuiet(w && w.prot, "dismissed", mins).ms / 60000);
    const step = R.protectStep(p.protect && num(p.protect.cap) ? p.protect.cap : null, p.protect ? p.protect.loss : 0);
    this._end(p, "dismissed", { why: p.kind === "protect" ? `You chose Not now. ${p.symbol} is left alone for ${wait} minutes. The Loss Shield asks again after that if it is still over the limit, and at once if the loss grows by another ${rs(step)}.` : `You chose Not now. ${p.symbol} is left alone for ${mins} minutes, or until it makes a new ${p.side === "long" ? "high" : "low"} and turns again.` });
    return this._view(p);
  }

  /**
   * "Approve": the ONLY place an order is created. The position, the waiting orders and the price are all read again.
   * @param input - { clientRef, seen? }  seen: the limit price the popup was showing when the button was pressed
   * @returns the proposal's view; `repriced: true` when the price had moved too far and the owner is asked again
   */
  async approve(/** @type {string} */ id, /** @type {{ clientRef?: string, seen?: number }} */ input = {}, /** @type {string} */ by = "") {
    const p = this.proposals.get(String(id || ""));
    if (!p) throw new ExitGuardError("That exit proposal is no longer there. Nothing was sent.", "gone", 404);
    const ref = String((input && input.clientRef) || "");
    if (!REF_RE.test(ref)) throw new ExitGuardError("Missing request reference. Reload the page and try again.", "invalid", 400);
    if (p.approval && p.approval.ref === ref) return this._view(p); // the same press, sent twice
    if (p.state !== "live") throw new ExitGuardError(`This proposal is ${WORD[p.state] || p.state}. Nothing more was sent.`, "not_live", 409);
    const now = this.now();
    if (now > p.expiresAt) {
      this._end(p, "expired", { why: "The proposal expired before it was answered." });
      throw new ExitGuardError("This proposal has expired. Nothing was sent.", "expired", 410);
    }
    if (this._busy.has(p.key)) throw new ExitGuardError("This exit is already being handled.", "busy", 409);
    this._busy.add(p.key);
    try {
      return await this._approve(p, input, ref, by);
    } finally {
      this._busy.delete(p.key);
    }
  }

  async _fresh(/** @type {Proposal} */ p) {
    const now = this.now();
    const w = this.watch.get(p.key);
    let q = w && w.quote !== NO_QUOTE ? w.quote : null;
    if (!q || now - q.at > STALE_MS || !num(p.side === "long" ? q.bid : q.ask)) {
      if (p.exchange === "BSE") {
        // 6 Dec 2026: the market service's quotes are NSE's book ("NSE:<symbol>"): a BSE exit is read from its own BSE tick only
        const t = this._bseQuote(this._slot(p.key), q ? q.last : null);
        if (num(p.side === "long" ? t.bid : t.ask) && t.at) q = t;
      } else {
        try {
          const got = this.market ? (await this.market.quotes([p.symbol])).quotes[p.symbol] : null;
          // 1 Jan 2027: the best bid and ask stand in the book's first rows; read under other names, this price was never found and the
          // approval of an exit was refused whenever the stream had been quiet for a few seconds
          const book = (got && got.depth) || null;
          const bid = book && book.b && book.b[0] ? book.b[0][0] : null;
          const ask = book && book.a && book.a[0] ? book.a[0][0] : null;
          if (got && num(got.last) && num(p.side === "long" ? bid : ask)) q = { last: got.last, bid, ask, at: this.now() };
        } catch (_) {
          /* the streamed reading stands, if it is not too old */
        }
      }
    }
    return q && this.now() - q.at <= DEAD_MS ? q : null;
  }

  /** @returns {Promise<View & { repriced?: boolean }>} */
  async _approve(/** @type {Proposal} */ p, /** @type {{ clientRef?: string, seen?: number }} */ input, /** @type {string} */ ref, /** @type {string} */ by) {
    const s = p.side === "long" ? 1 : -1;
    const refuse = (/** @type {string} */ message, /** @type {string} */ code, /** @type {number} */ status = 409, /** @type {string | null} */ end = null) => {
      if (end) this._end(p, end, { why: message });
      else p.events.push({ at: this.now(), kind: "refused", text: message });
      this._note(by, "exit guard: approval refused", { id: p.id, symbol: p.symbol }, { ok: false, error: message });
      this._changed();
      return new ExitGuardError(message, code, status);
    };
    const st = this._status();
    if (!st.enabled) throw refuse("Trading is switched OFF. Turn the trading switch on first. Nothing was sent.", "trading_off", 423);
    const prot = p.kind === "protect"; // 27 Dec 2026: a Loss Shield exit closes a LOSING position (no break-even floor)
    const closed = this._closed(this.now(), p.product, { protect: prot });
    if (closed) throw refuse(`${closed} Nothing was sent.`, "closed", 409);

    /* ---- the position as Zerodha has it now */
    const { net } = await this.trading.positions();
    const row = (net || []).find((/** @type {Shape2} */ x) => x.exchange === p.exchange && x.symbol === p.symbol && x.product === p.product && x.quantity !== 0);
    if (!row) throw refuse("There is no open position in this stock any more. Nothing was sent.", "no_position", 409, "withdrawn");
    if ((row.quantity > 0 ? "long" : "short") !== p.side || Math.abs(row.quantity) !== p.qty) throw refuse(`The position has changed (it is now ${row.quantity}). Nothing was sent: a fresh proposal follows if the turn still holds.`, "position_changed", 409, "withdrawn");
    // 6 Dec 2026: the same size but another average is another trade (closed and opened again): the popup was not about it
    if (num(row.average) && row.average > 0 && num(p.avg) && p.avg > 0 && Math.abs(row.average - p.avg) > 0.005) throw refuse(`The position has changed (its average is now ${rs(row.average)}, not ${rs(p.avg)}: a new trade). Nothing was sent: a fresh proposal follows if the turn still holds.`, "position_changed", 409, "withdrawn");
    const pos = { key: p.key, symbol: p.symbol, exchange: p.exchange, product: p.product, side: p.side, qty: Math.abs(row.quantity), avg: num(row.average) && row.average > 0 ? row.average : p.avg, entryAt: p.entryAt, overnight: row.overnight };
    p.overnight = Math.abs(Number(row.overnight) || 0); // the charges of the result are delivery charges for carried shares

    /* ---- what is already waiting for it */
    const book = await this.trading.orders();
    const plan = R.planFor(pos, book, (x) => LIVE.has(x));
    p.plan = plan;
    if (plan.blocked) throw refuse(`${plan.blocked} Nothing was sent.`, "orders_waiting", 409);
    if (plan.reuse) {
      // 6 Dec 2026: an order an earlier exit turned into a LIMIT and could not put back is never taken for the owner's order:
      // the stop it was is put back first (a second exit would otherwise "restore" the LIMIT and the stop would be gone)
      const was = this._convertedFrom(plan.reuse);
      if (was) throw refuse(`Your ${was.kind} (order ${plan.reuse.id}) is still the LIMIT of an earlier exit and is being put back first. Nothing was sent: approve again once it is back.`, "restoring", 409);
      // a Risk Guardian stop changes hands only through the Guardian's own hand-over
      if (RG_TAG_RE.test(String(plan.reuse.tag || "")) && !(this.riskGuardian && typeof this.riskGuardian.exitInProgress === "function")) throw refuse(`This position's stop-loss (order ${plan.reuse.id}) is the Risk Guardian's, and the Guardian cannot hand it over to the Exit Guard just now: changing it here would look to the Guardian like a stop that fired and did not fill. Nothing was sent: close this one from the Risk Guardian or Kite.`, "guardian_stop", 409);
    }

    /* ---- the price, read now */
    const quote = await this._fresh(p);
    if (!quote) throw refuse("The live price is too old to price this exit safely. Nothing was sent: use Kite if you want to close now.", "stale", 409);
    const floor = prot ? R.protectFloor(pos) : R.floorOf(pos);
    const px = this._priced(pos, quote, { floor, band: p.price.band }, this._slot(p.key));
    if (!px.ok) {
      if (px.reason === "below_floor") throw refuse("Closing now would no longer leave a profit after charges. Nothing was sent.", "not_a_profit", 409, "withdrawn");
      if (px.reason === "wide") throw refuse(`The best ${p.side === "long" ? "bid" : "offer"} (${rs(Number(px.touch))}) is far from the last traded price (${rs(Number(quote.last))}): the spread is too wide for an automatic price. Nothing was sent: use Kite if you want to close now.`, "wide", 409);
      throw refuse("There is no live bid or offer to price this exit against. Nothing was sent.", "no_quote", 409);
    }
    if (!prot && px.money.net <= 0) throw refuse("Closing now would no longer leave a profit after charges. Nothing was sent.", "not_a_profit", 409, "withdrawn");
    // 6 Dec 2026: the owner's own minimum holds at the press too (charges read now: a carried delivery position pays more)
    const minProfit = Number(this.settings().minProfit) || 0;
    if (!prot && px.money.net < minProfit) throw refuse(`Closing now would leave about ${rs(px.money.net)} after charges, under your minimum of ${rs(minProfit)}. Nothing was sent.`, "too_small", 409);
    if (prot) p.protect = { ...(p.protect || {}), loss: px.money.net < 0 ? r2(-px.money.net) : 0 };
    const seen = num(Number(input.seen)) && Number(input.seen) > 0 ? Number(input.seen) : p.price.touch;
    const moved = r2(s * (seen - px.touch)); // + : against the owner since he looked
    if (moved > p.price.drift + 1e-9) {
      // more than "slightly": he is shown the new figures and asked again — an approval is for the price he saw
      const now = this.now();
      Object.assign(p.price, { limit: px.limit, touch: px.touch, worst: px.worst, last: quote.last, bid: quote.bid, ask: quote.ask, floor: prot ? null : floor, at: now, stale: false, repricedFrom: seen });
      p.money = { ...px.money, bestNet: p.money.bestNet, givenBack: r2(p.money.bestNet - px.money.net) };
      p.expiresAt = Math.max(p.expiresAt, now + 30000);
      p.events.push({ at: now, kind: "repriced", text: `The price moved ${rs(moved)} against you while you were deciding (${rs(seen)} → ${rs(px.touch)}): more than the ${rs(p.price.drift)} allowed, so nothing was sent. Approve the new price if you still want it.` });
      this._note(by, "exit guard: asked again", { id: p.id, symbol: p.symbol, seen, now: px.touch }, { ok: true, drift: p.price.drift });
      this._changed();
      return { ...this._view(p), repriced: true };
    }

    /* ---- the one order */
    // 6 Dec 2026: the Risk Guardian is told BEFORE its stop is changed into the exit (or a closing LIMIT goes out), so it does
    // not take the order for a stop that fired and did not fill, and keeps its own stop to what the exit leaves
    const hand = await this._handOver(pos, plan.reuse ? plan.reuse.id : null, by);
    if (plan.reuse && RG_TAG_RE.test(String(plan.reuse.tag || "")) && !hand.ok) {
      this._rgDone(plan.reuse.id);
      throw refuse(`The Risk Guardian did not hand over its stop-loss (order ${plan.reuse.id})${hand.why ? `: ${hand.why}` : ""}. Nothing was sent.`, "guardian_stop", 409);
    }
    if (p.state !== "live") {
      this._rgDone(plan.reuse ? plan.reuse.id : null, pos);
      throw refuse(`This proposal is ${WORD[p.state] || p.state}. Nothing was sent.`, "not_live", 409);
    }
    const placedAt = this.now();
    p.state = "placing";
    p.approval = { by, at: placedAt, ref, answer: "approve", seen, touch: px.touch };
    Object.assign(p.price, { limit: px.limit, touch: px.touch, worst: px.worst, floor: prot ? null : floor, last: quote.last, bid: quote.bid, ask: quote.ask, at: placedAt, stale: false });
    p.money = { ...px.money, bestNet: p.money.bestNet, givenBack: r2(p.money.bestNet - px.money.net) };
    // 6 Dec 2026: written down BEFORE Zerodha is asked — with the orders already there, so the one this sends can be told apart
    // afterwards (an answer that never came back, or a restart in this very second)
    p.sending = { at: placedAt, side: p.action, qty: pos.qty, price: px.limit, reuse: plan.reuse ? plan.reuse.id : null, known: (book || []).filter((/** @type {Order5} */ x) => x && x.symbol === p.symbol).map((/** @type {Order5} */ x) => String(x.id)) };
    this._save(p);
    let orderId = "";
    try {
      if (plan.reuse) {
        const r = await this.trading.modify(plan.reuse.variety, plan.reuse.id, { type: "LIMIT", price: px.limit, confirm: true, clientRef: ref }, by);
        orderId = r.orderId || plan.reuse.id;
      } else {
        const r = await this.trading.exit({ exchange: pos.exchange, symbol: pos.symbol, product: pos.product, type: "LIMIT", price: px.limit, quantity: pos.qty, confirm: true, clientRef: ref }, by);
        orderId = r.orderId || "";
      }
    } catch (err) {
      if (ExitGuard.uncertain(err)) {
        // 6 Dec 2026: no answer is not "no order". It may be at the exchange: it is looked for in the order book (a few reads
        // over about five seconds) and followed if found. It is never sent again, and never reported as not sent.
        const now = this.now();
        p.order = { id: plan.reuse ? plan.reuse.id : "", variety: plan.reuse ? plan.reuse.variety : "regular", reused: plan.reuse, placedAt, price: px.limit, anchor: px.touch, worst: px.worst, floor, qty: pos.qty, filled: 0, average: null, status: "unconfirmed", message: "", moves: [], steps: 0, misses: 0, nextAt: now + FIRST_MS, asked: "", unconfirmed: true, checks: 0 };
        p.state = "working";
        p.alert = "Zerodha did not confirm the exit. The Exit Guard is reading the order book for it: do not close this position by hand until this card says what it found.";
        p.events.push({ at: now, kind: "unconfirmed", text: `Approved by you, but Zerodha did not confirm the ${plan.reuse ? `change of your ${plan.reuse.kind}` : "order"} (${err && err.message ? err.message : "no answer"}). It may be in the market: the order book is being read. Nothing will be sent again.` });
        this._note(by, "exit guard: not confirmed", { id: p.id, symbol: p.symbol, side: p.action, quantity: pos.qty, limit: px.limit, reused: plan.reuse ? plan.reuse.id : null }, { ok: false, error: err && err.message ? err.message : "no answer" });
        this._save(p);
        this._changed();
        this._ensureTimer();
        throw new ExitGuardError("Zerodha did not confirm the exit. It may be in the market: the Exit Guard is reading the order book and will say what it finds. Do not send it again.", "uncertain", 504);
      }
      const message = `${err && err.message ? err.message : "The order could not be sent."} ${plan.reuse ? "Your waiting order is as it was." : "No order is in the market."}`;
      this._end(p, "failed", { why: message });
      this._rgDone(plan.reuse ? plan.reuse.id : null, pos);
      throw new ExitGuardError(message, (err && err.code) || "send_failed", (err && err.status) || 502);
    }
    if (!orderId) {
      this._end(p, "unknown", { why: "Zerodha accepted the request but gave no order id.", alert: "Check the order book in Kite now: the exit may or may not be in the market." });
      throw new ExitGuardError("Zerodha gave no order id. Check the order book in Kite now.", "unknown", 502);
    }
    p.order = { id: orderId, variety: plan.reuse ? plan.reuse.variety : "regular", reused: plan.reuse, placedAt, price: px.limit, anchor: px.touch, worst: px.worst, floor, qty: pos.qty, filled: 0, average: null, status: "sent", message: "", moves: [], steps: 0, misses: 0, nextAt: placedAt + FIRST_MS, asked: "" };
    p.state = "working";
    p.events.push({ at: placedAt, kind: "approved", text: `Approved by you. ${plan.reuse ? `Your waiting ${plan.reuse.kind} was changed into` : "Sent"} ${p.action} ${pos.qty} ${p.symbol} LIMIT ${rs(px.limit)}${Math.abs(px.touch - seen) > 1e-9 ? ` (the best price had moved from ${rs(seen)} to ${rs(px.touch)})` : ""}. It may follow the price to ${rs(px.worst)} at most.` });
    this._note(by, "exit guard: approved", { id: p.id, symbol: p.symbol, side: p.action, quantity: pos.qty, limit: px.limit, seen, worst: px.worst, floor, reused: plan.reuse ? plan.reuse.id : null }, { ok: true, orderId });
    if (!plan.reuse) this._handOver(pos, orderId, by).catch(() => {}); // the Guardian now knows the new order by its id
    this._save(p);
    this._changed();
    this._ensureTimer();
    return this._view(p);
  }

  /* ------------------------------------------------------------------------------ the order's life */
  _followRef(/** @type {Proposal} */ p) {
    const o = /** @type {Order} */ (p.order);
    return `xg-${p.id.slice(2, 22)}-${o.steps}-${o.moves.length}-${Math.round(this.now() % 100000)}`;
  }

  async _follow(/** @type {Proposal} */ p) {
    const now = this.now();
    const o = /** @type {Order} */ (p.order);
    const by = `${(p.approval && p.approval.by) || "owner"} (exit guard, approved ${R.clock(o.placedAt)})`;
    o.nextAt = now + STEP_MS;
    // 6 Dec 2026: an exit Zerodha did not confirm, with no order id: found in the order book first (it is never sent again)
    if (o.unconfirmed && !o.id) return this._findUnconfirmed(p);
    let row = null;
    try {
      row = (await this.trading.orders()).find((/** @type {Order5} */ x) => x.id === o.id) || null;
    } catch (_) {
      row = null;
    }
    if (!row) {
      o.misses += 1;
      if (o.misses >= 4) {
        // 6 Dec 2026: a stop turned into this exit is still put back, by the follow-up that outlives the proposal
        if (o.reused) {
          this._queueRestore(p, { reason: "The order could not be read back from Zerodha." });
          p.events.push({ at: now, kind: "restoring", text: `The Exit Guard keeps trying to put your ${o.reused.kind} back (order ${o.id}) every few seconds.` });
        }
        this._end(p, "unknown", { why: "The order could not be read back from Zerodha.", alert: `Check order ${o.id} in Kite now: it may still be in the market.` });
      }
      return;
    }
    Object.assign(o, { filled: row.filled || 0, average: row.average > 0 ? row.average : o.average, status: row.status, message: row.message || "" });
    const done = (/** @type {string} */ state, /** @type {{ why?: string, alert?: string }} */ extra = {}) => {
      if (o.filled > 0 && num(o.average)) p.result = { ...R.money({ ...p, qty: o.filled }, o.average), filled: o.filled, of: o.qty };
      this._end(p, state, extra);
    };
    if (o.unconfirmed) {
      // 6 Dec 2026: a change of a waiting stop that Zerodha did not confirm: did it happen? (the order book says)
      const converted = row.type === "LIMIT" && Math.abs(Number(row.price) - o.price) < 1e-6;
      if (converted || !LIVE.has(row.status)) {
        o.unconfirmed = false;
        p.alert = "";
        p.events.push({ at: now, kind: "confirmed", text: converted ? `The order book shows the change: order ${o.id} is now the exit, LIMIT ${rs(o.price)}. It is followed as usual.` : `Order ${o.id} reads "${row.status}" in the order book.` });
        this._save(p);
        this._changed();
      } else {
        o.checks = (o.checks || 0) + 1;
        if (o.checks >= CHECKS) return done("failed", { why: `Zerodha did not confirm the change, and your ${o.reused ? o.reused.kind : "order"} (order ${o.id}) still reads as it was after ${o.checks} reads of the order book: nothing was changed.`, alert: "" });
        return;
      }
    }
    if (row.status === "COMPLETE") return done("filled", { why: `Filled: ${p.action === "SELL" ? "sold" : "bought back"} ${o.filled} ${p.symbol} at ${rs(Number(o.average))}.` });
    if (row.status === "REJECTED") return done("rejected", { why: `Zerodha rejected the order: ${row.message || "no reason given"}.`, alert: "The position is still open." });
    // (6 Dec 2026: a position already closed elsewhere is said as it is, and a stop cancelled by someone else is pointed out)
    const after = o.flat ? ` The position had already been closed elsewhere${o.reused ? `, so your ${o.reused.kind} was NOT put back: on a closed position it would open a new one` : ""}.` : " The position is still open.";
    const lost = o.reused && !o.asked ? ` Your ${o.reused.kind} was cancelled with it, not by the Exit Guard: check that the position still has a stop.` : "";
    if (row.status === "CANCELLED") return done(o.filled > 0 ? "part" : "unfilled", { why: o.filled > 0 ? `Partly filled: ${o.filled} of ${o.qty} at ${rs(Number(o.average))}. The rest was cancelled.${sayWhy(o.asked)}` : `Not filled: the order was cancelled.${sayWhy(o.asked)}${after}`, alert: `${o.filled > 0 && !o.flat ? `${o.qty - o.filled} ${p.symbol} are still open.` : ""}${lost}`.trim() });
    if (!LIVE.has(row.status)) {
      // between two states: read again — but an order stuck in such a status (CANCEL PENDING…) is said plainly in the end
      o.limbo = (o.limbo || 0) + 1;
      if (o.limbo >= LIMBO_MAX) {
        if (o.reused) this._queueRestore(p, { reason: `Zerodha showed the order as "${row.status}" for too long.` });
        return done("unknown", { why: `Zerodha has shown this order as "${row.status}" for about half a minute: the Exit Guard stops following it.`, alert: `Check order ${o.id} in Kite now.` });
      }
      return;
    }
    o.limbo = 0;
    if (o.asked) {
      // a cancel was asked for and the order is still waiting: read it a few more times, then say so plainly
      o.misses += 1;
      if (o.misses >= 4) done("unknown", { why: "The rest of the order was asked to be cancelled, but Zerodha still shows it waiting.", alert: `Check order ${o.id} in Kite now.` });
      return;
    }
    // opts (6 Dec 2026): flat — the position is gone, so a re-used stop is NOT put back (it would open a new position): the order
    // is cancelled instead; qty — only this much is still held: a re-used stop goes back for that much, a plain exit is cancelled
    const giveUp = async (/** @type {string} */ reason, /** @type {{ flat?: boolean, qty?: number }} */ opts = {}) => {
      o.asked = reason;
      if (opts.flat) o.flat = true;
      try {
        if (o.reused && !opts.flat) {
          /** @type {Back} */ const back = { type: o.reused.type, confirm: true, clientRef: this._followRef(p) };
          if (o.reused.type === "LIMIT" || o.reused.type === "SL") back.price = o.reused.price;
          if (o.reused.type === "SL" || o.reused.type === "SL-M") back.trigger = o.reused.trigger;
          if (num(opts.qty) && opts.qty > 0) back.quantity = (o.filled || 0) + opts.qty;
          await this.trading.modify(o.variety, o.id, back, by);
          p.restored = true;
          return done(o.filled > 0 ? "part" : "unfilled", { why: `${o.filled > 0 ? `Partly filled: ${o.filled} of ${o.qty} at ${rs(Number(o.average))}.` : "Not filled."} ${reason} Your ${o.reused.kind} was put back ${back.quantity ? `for the ${opts.qty} still held` : "as it was"}.`, alert: o.filled > 0 ? `${o.qty - o.filled} ${p.symbol} are still open.` : "" });
        }
        await this.trading.cancel(o.variety, o.id, { clientRef: this._followRef(p) }, by);
        o.misses = 0;
        o.nextAt = this.now() + FIRST_MS; // the next read confirms the cancel (or a fill that came first)
      } catch (err) {
        if (o.reused && !opts.flat) {
          // 6 Dec 2026: putting the stop back is not tried once only: the follow-up keeps trying until it is back
          this._queueRestore(p, { reason, qty: num(opts.qty) ? opts.qty : null });
          p.events.push({ at: this.now(), kind: "restoring", text: `The Exit Guard keeps trying to put your ${o.reused.kind} back (order ${o.id}) every few seconds.` });
          return done("unknown", { why: `${reason} Your ${o.reused.kind} could NOT be put back: ${err && err.message ? err.message : "Zerodha did not answer"}.`, alert: `Order ${o.id} is still a LIMIT order at ${rs(o.price)}. Check it in Kite now.` });
        }
        o.misses += 1; // perhaps it filled in that instant: the next read says
        o.nextAt = this.now() + FIRST_MS;
      }
      return null;
    };
    // 6 Dec 2026: the position itself, read every round. An exit is never moved, nor a stop put back, on a position that is not
    // there any more (closed in Kite, by the Risk Guardian, by a square-off): it would open a position the other way.
    const held = await this._held(p);
    const pending = R.pendingOf(row) || Math.max(0, o.qty - o.filled);
    if (!held.ok) {
      o.blind = (o.blind || 0) + 1;
      if (o.blind < BLIND_MAX) return; // nothing is moved or put back blind: read again
      if (o.reused) {
        this._queueRestore(p, { reason: "The positions could not be read from Zerodha." });
        p.events.push({ at: now, kind: "restoring", text: `The Exit Guard keeps trying to put your ${o.reused.kind} back (order ${o.id}) once the positions can be read.` });
        return done("unknown", { why: "The positions could not be read from Zerodha for several seconds, so the order was neither moved nor put back here.", alert: `Order ${o.id} is still a LIMIT order at ${rs(o.price)}. Check it in Kite now.` });
      }
      return giveUp("The positions could not be read from Zerodha, so the order was not followed further.");
    }
    o.blind = 0;
    if (held.qty === 0) return giveUp(held.flipped ? "The position is now the other way round (changed elsewhere)." : "The position was closed elsewhere.", { flat: true });
    if (held.qty < pending) {
      o.short = (o.short || 0) + 1;
      if (o.short >= SHORT_LOOKS) return giveUp(`The position is now ${held.qty}, smaller than the ${pending} this order would still ${p.action === "SELL" ? "sell" : "buy"}.`, { qty: held.qty });
      return; // read once more: Zerodha's positions can run a moment ahead of its order book
    }
    o.short = 0;
    if (o.steps >= MAX_STEPS || now - o.placedAt > MAX_FOLLOW_MS) return giveUp("It was not filled in time.");
    const quote = await this._fresh(p);
    o.steps += 1;
    if (!quote) return;
    const px = R.priceFor(p, quote, { floor: o.floor, band: p.price.band, anchor: o.anchor });
    if (!px.ok) {
      if (px.reason === "out_of_band") return giveUp(`The price left the band you approved (${rs(o.worst)} at most; it is ${rs(Number(px.touch))}).`);
      if (px.reason === "below_floor") return giveUp("The price fell past the break-even floor.");
      return;
    }
    const s = p.side === "long" ? 1 : -1;
    if (s * (px.limit - o.price) < -1e-9) {
      // the best price has stepped away from the order: move the order to it (inside the band, above the floor)
      try {
        await this.trading.modify(o.variety, o.id, { price: px.limit, confirm: true, clientRef: this._followRef(p) }, by);
        o.moves.push({ at: now, from: o.price, to: px.limit });
        p.events.push({ at: now, kind: "moved", text: `Not filled at ${rs(o.price)}: moved to the new best price ${rs(px.limit)}.` });
        o.price = px.limit;
        this._changed();
      } catch (_) {
        /* perhaps it filled in that instant: the next read says */
      }
    }
  }

  /** An exit Zerodha did not confirm: the new order of this approval in the order book (orders seen before it do not count). */
  async _findUnconfirmed(/** @type {Proposal} */ p) {
    const o = /** @type {Order} */ (p.order);
    let book = null;
    try {
      book = await this.trading.orders();
    } catch (_) {
      book = null;
    }
    const hit = book ? ExitGuard.matchSent(book, p, p.sending) : null;
    if (hit) {
      o.id = String(hit.id);
      o.unconfirmed = false;
      o.status = hit.status;
      p.alert = "";
      p.events.push({ at: this.now(), kind: "confirmed", text: `Zerodha did not answer, but the order is in the order book: ${hit.id} (${hit.status}). It is followed as usual.` });
      this._handOver(p, o.id, (p.approval && p.approval.by) || "").catch(() => {});
      o.nextAt = this.now(); // followed from the next round on
      this._save(p);
      this._changed();
      return;
    }
    o.checks = (o.checks || 0) + 1;
    if (o.checks >= CHECKS) this._end(p, "unknown", { why: `Zerodha did not confirm the exit, and it was not found in the order book after ${o.checks} reads over about five seconds.`, alert: "Not confirmed: check the order book in Kite before closing this position by hand. The Exit Guard did not send it again." });
  }

  /** The order an approval sent, told apart from the orders already there when it was sent. */
  static matchSent(/** @type {Order5[]} */ book, /** @type {{ exchange: string, symbol: string, product: string }} */ p, /** @type {Sending | null | undefined} */ sending) {
    if (!sending) return null;
    const known = new Set((sending.known || []).map(String));
    return (
      (book || []).find(
        (x) => x && !known.has(String(x.id)) && x.exchange === p.exchange && x.symbol === p.symbol && x.product === p.product && x.side === sending.side && Number(x.quantity) === Number(sending.qty) && x.type === "LIMIT" && Math.abs(Number(x.price) - Number(sending.price)) < 1e-6
      ) || null
    );
  }

  /* ------------------------------------------------------------------------------ 6 Dec 2026: follow-ups that outlive a proposal */
  /** A stop turned into an exit that could not be put back yet: it is tried again until it is back (or nothing is left). */
  _queueRestore(/** @type {Pick<Proposal, "id" | "exchange" | "symbol" | "product" | "side" | "approval"> & { order: { id: string, variety?: string, reused: Reused | null } | null }} */ src, /** @type {{ reason?: string, qty?: number | null, recovered?: boolean }} */ { reason = "", qty = null, recovered = false } = {}) {
    const o = src.order;
    if (!o || !o.id || !o.reused || this._tasks.has(String(o.id))) return;
    const now = this.now();
    this._tasks.set(String(o.id), { key: String(o.id), kind: "restore", id: String(o.id), variety: o.variety || "regular", reused: { ...o.reused }, pid: src.id, exchange: src.exchange, symbol: src.symbol, product: src.product, side: src.side, by: (src.approval && src.approval.by) || "owner", reason, qty, recovered, since: now, tries: 0, nextAt: recovered ? now : now + BACKOFF[0] });
    this._ensureTimer();
  }

  _taskRef(/** @type {Task} */ t) {
    return `xg-t-${String(t.id || t.pid).slice(-24)}-${t.tries}-${Math.round(this.now() % 100000)}`;
  }

  /** Writes what a follow-up did beside its proposal: in memory if it is still there, else in the record. */
  _annotate(/** @type {string} */ pid, /** @type {{ kind: string, text: string } | null} */ ev, /** @type {{ alert?: string, restored?: boolean, order?: Partial<Order> }} */ patch = {}) {
    try {
      const p = this.proposals.get(pid);
      if (p) {
        if (ev) p.events.push({ at: this.now(), ...ev });
        Object.assign(p, patch);
        this._save(p);
      } else {
        const rec = this.docs.items(NAME).find((/** @type {Proposal} */ x) => x.id === pid);
        if (rec) this.docs.putItems(NAME, [{ ...rec, ...patch, events: [...(rec.events || []), ...(ev ? [{ at: this.now(), ...ev }] : [])].slice(-12) }]);
      }
    } catch (err) {
      this.log.error("[exit guard] a follow-up could not be written down:", err && err.message ? err.message : err);
    }
    this._changed();
  }

  _taskDone(/** @type {Task} */ t, /** @type {string} */ text, /** @type {{ restored?: boolean, alert?: string }} */ patch = {}) {
    this._tasks.delete(t.key);
    if (t.id) this._rgDone(t.id);
    this._note(t.by, `exit guard: ${t.kind} done`, { id: t.pid, order: t.id || null, symbol: t.symbol }, { ok: true, text });
    this.log.log(`[exit guard] ${t.symbol}: ${text}`);
    this._annotate(t.pid, { kind: t.kind === "restore" ? "restored" : t.kind === "cancel" ? "withdrawn-order" : "checked", text }, { alert: "", ...patch });
  }

  _taskRetry(/** @type {Task} */ t, /** @type {string} */ why) {
    t.last = why;
    t.nextAt = this.now() + BACKOFF[Math.min(Math.max(0, t.tries - 1), BACKOFF.length - 1)];
    if (t.tries >= TASK_TRIES) {
      this._tasks.delete(t.key);
      this._annotate(t.pid, { kind: "gave-up", text: `The Exit Guard stopped trying after ${t.tries} tries (${why}).` }, { alert: `Order ${t.id || "?"} needs you: ${t.kind === "restore" ? `put your ${t.reused ? t.reused.kind : "stop"} back` : "check it"} in Kite.` });
      return;
    }
    if (t.tries === 1 || t.tries % 10 === 0) this._annotate(t.pid, null, { alert: t.kind === "restore" ? `Your ${t.reused ? t.reused.kind : "stop"} is not back yet (${why}). The Exit Guard keeps trying every few seconds — check order ${t.id} in Kite.` : `Order ${t.id || "?"}: ${why}. The Exit Guard keeps trying — check Kite.` });
  }

  /** One round of the follow-ups (never two at once). */
  _runTasks() {
    if (this._tasking) return this._tasking;
    if (!this._tasks.size) return null;
    this._tasking = (async () => {
      for (const t of [...this._tasks.values()]) {
        if (this.now() < t.nextAt) continue;
        // picked up after a restart: only the server holding the trading lease acts (a person's approval never asks it)
        if (t.recovered && this.lease && typeof this.lease.held === "function" && !this.lease.held()) {
          t.nextAt = this.now() + 5000;
          continue;
        }
        try {
          await this._task(t);
        } catch (err) {
          this._taskRetry(t, err && err.message ? err.message : String(err));
        }
      }
    })().finally(() => {
      this._tasking = null;
    });
    return this._tasking;
  }

  async _task(/** @type {Task} */ t) {
    t.tries += 1;
    const now = this.now();
    let book;
    try {
      book = await this.trading.orders();
    } catch (err) {
      return this._taskRetry(t, "the order book could not be read");
    }
    if (t.kind === "find") {
      // the last run was sending an order when it stopped: is it in the order book?
      const hit = ExitGuard.matchSent(book, t, t.sending);
      if (!hit) {
        if (t.tries >= CHECKS) this._taskDone(t, "After the restart the order book was read: no order from this approval is in it. Nothing was sent.");
        else t.nextAt = now + STEP_MS;
        return null;
      }
      this._tasks.delete(t.key);
      const id = String(hit.id);
      this._annotate(t.pid, { kind: "found", text: `After the restart, order ${id} of this approval was found in the order book (${hit.status}).` }, { order: { id, placedAt: t.sending ? t.sending.at : now, price: Number(hit.price), qty: Number(hit.quantity), filled: Number(hit.filled) || 0, average: hit.average > 0 ? hit.average : null, status: hit.status, moves: [], reused: null } });
      if (LIVE.has(hit.status)) this._tasks.set(id, { ...t, key: id, kind: "cancel", id, variety: hit.variety || "regular", tries: 0, nextAt: now });
      return null;
    }
    const id = String(t.id);
    const was = /** @type {Reused} */ (t.reused || {}); // what the order was, for a stop to put back
    const row = book.find((/** @type {Order5} */ x) => String(x.id) === t.id);
    if (!row) return this._taskRetry(t, `order ${t.id} is not in the order book`);
    if (!LIVE.has(row.status)) {
      if (row.status === "COMPLETE") return this._taskDone(t, `Order ${t.id} filled (${row.filled} at ${rs(row.average)}): there is nothing ${t.kind === "restore" ? "to put back" : "to withdraw"}.`);
      if (row.status === "CANCELLED" || row.status === "REJECTED") return this._taskDone(t, t.kind === "restore" ? `Order ${t.id} is no longer waiting (${row.status}), so your ${was.kind} could not be put back: check that the position has a stop.` : `Order ${t.id} is no longer waiting (${row.status}).`, t.kind === "restore" ? { alert: `Your ${was.kind} (order ${t.id}) is gone (${row.status}): check that the position still has a stop.` } : {});
      t.nextAt = now + STEP_MS; // between two states
      return null;
    }
    const near = (/** @type {number} */ a, /** @type {unknown} */ b) => Math.abs((Number(a) || 0) - (Number(b) || 0)) < 1e-6;
    if (t.kind === "restore" && row.type === was.type && near(row.trigger, was.trigger) && (!(was.type === "LIMIT" || was.type === "SL") || near(row.price, was.price))) return this._taskDone(t, `Your ${was.kind} (order ${t.id}) is back as it was.`, { restored: true });
    const held = await this._held(t);
    if (!held.ok) return this._taskRetry(t, "the positions could not be read");
    const by = `${t.by} (exit guard${t.recovered ? ", after a restart" : ""})`;
    const hand = await this._handOver(t, id, by); // the Risk Guardian keeps off the order while it is changed
    if (t.kind === "cancel" || held.qty === 0) {
      try {
        await this.trading.cancel(String(t.variety), id, { clientRef: this._taskRef(t) }, by);
      } catch (err) {
        return this._taskRetry(t, err && err.message ? err.message : "Zerodha did not answer");
      }
      return this._taskDone(t, held.qty === 0 ? `Order ${t.id} was withdrawn: the position is closed${t.kind === "restore" ? `, so your ${was.kind} was not put back (it would open a new position)` : ""}.` : `Order ${t.id}, left working when the server restarted, was cancelled: its follow-up had stopped. The position is still open.`);
    }
    // 1 Jan 2027: the price is already at or past that stop. Zerodha takes no stop there, and while it was asked again and again the
    // Risk Guardian, kept off by the hand-over, did not close the position either: it fell on with no stop at all. Live, it gets the
    // position back with the book clear; otherwise the owner is told, and the stop goes back if the price does
    if ((was.type === "SL" || was.type === "SL-M") && Number(was.trigger) > 0) {
      const last = await this._lastOf(t);
      if (last > 0 && (t.side === "long" ? last <= Number(was.trigger) : last >= Number(was.trigger))) {
        const past = `the price (${rs(last)}) is already past its ${rs(Number(was.trigger))}`;
        if (!hand.live) return this._taskRetry(t, `${past}: close this position yourself if it is to be out`);
        try {
          await this.trading.cancel(String(t.variety), id, { clientRef: this._taskRef(t) }, by);
        } catch (err) {
          if (!ExitGuard.uncertain(err)) this._rgDone(id);
          return this._taskRetry(t, err && err.message ? err.message : "Zerodha did not answer");
        }
        return this._taskDone(t, `Your ${was.kind} was not put back: ${past}. Order ${t.id} was withdrawn, and the Risk Guardian closes the position.`);
      }
    }
    /** @type {Back} */ const back = { type: was.type, confirm: true, clientRef: this._taskRef(t) };
    if (was.type === "LIMIT" || was.type === "SL") back.price = was.price;
    if (was.type === "SL" || was.type === "SL-M") back.trigger = was.trigger;
    const pending = R.pendingOf(row);
    if (pending > held.qty) back.quantity = (Number(row.filled) || 0) + held.qty; // never more stop than position
    try {
      await this.trading.modify(String(t.variety), id, back, by);
    } catch (err) {
      if (!ExitGuard.uncertain(err)) this._rgDone(id); // a plain refusal: the position is the Risk Guardian's until the next try
      return this._taskRetry(t, err && err.message ? err.message : "Zerodha did not answer");
    }
    return this._taskDone(t, `Your ${was.kind} (order ${t.id}) was put back ${back.quantity ? `for the ${held.qty} still held` : "as it was"}${t.tries > 1 ? `, after ${t.tries} tries` : ""}.`, { restored: true });
  }

  /** Was this waiting order turned into an exit by an earlier proposal and never put back? → what it was, or null */
  _convertedFrom(/** @type {Reused} */ reuse) {
    const id = String(reuse.id || "");
    if (!id) return null;
    const t = this._tasks.get(id);
    if (t && t.kind === "restore") return t.reused;
    const differs = (/** @type {Reused} */ was) => was && (reuse.type !== was.type || Math.abs((Number(reuse.trigger) || 0) - (Number(was.trigger) || 0)) > 1e-6 || ((was.type === "LIMIT" || was.type === "SL") && Math.abs((Number(reuse.price) || 0) - (Number(was.price) || 0)) > 1e-6));
    for (const p of this.proposals.values()) if (p.order && String(p.order.id) === id && p.order.reused && !p.restored && p.state === "unknown" && differs(p.order.reused)) return p.order.reused;
    try {
      const recs = this.docs.items(NAME).filter((/** @type {Proposal} */ x) => x && x.order && String(x.order.id) === id && x.order.reused).sort((/** @type {Proposal} */ a, /** @type {Proposal} */ b) => b.createdAt - a.createdAt);
      const last = recs[0];
      if (last && !last.restored && ["unknown", "working", "placing"].includes(last.state) && differs(last.order.reused)) {
        this._queueRestore(last, { reason: "found while a new exit was being approved" });
        return last.order.reused;
      }
    } catch (_) {
      /* the record could not be read: the order book's own word stands */
    }
    return null;
  }

  /* ------------------------------------------------------------------------------ the clock */
  _ensureTimer() {
    if (this._timer || this._manual) return;
    this._timer = setInterval(() => {
      withPriority("trade", () => this.tick()).catch(() => {});
    }, TICK_MS);
    if (this._timer.unref) this._timer.unref();
  }

  /** For tests: no timer of its own; tick() is called by hand. */
  manual() {
    this._manual = true;
    return this;
  }

  stop() {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
  }

  /** One round: expire what was not answered, follow what is at Zerodha, score what ended, forget what is old. */
  tick() {
    if (this._ticking) return this._ticking;
    this._ticking = this._tick().finally(() => {
      this._ticking = null;
    });
    return this._ticking;
  }

  async _tick() {
    const now = this.now();
    let busy = false;
    const later = []; // 6 Dec 2026: slow work started in this round but not awaited inside it (see below)
    for (const p of [...this.proposals.values()]) {
      if (p.state === "live") {
        busy = true;
        if (now > p.expiresAt && !this._busy.has(p.key)) this._end(p, "expired", { why: "Not answered in time: the proposal expired. Nothing was sent." });
      } else if (p.state === "working") {
        busy = true;
        if (now >= Number(p.order && p.order.nextAt)) await this._follow(p).catch((err) => this.log.error("[exit guard] following an order failed:", err && err.message ? err.message : err));
      } else if (ENDED.has(p.state)) {
        // 6 Dec 2026: the score reads Kite's minute history (a queue shared with the whole desk, a 25-second timeout). It used to
        // be awaited right here, so while one old proposal was scored no order was followed, moved, cancelled or put back.
        // It is started here and finished on its own (_score marks its try at once, so it never starts twice).
        if (!p.outcome && !p.scoreTries && now - Number(p.endAt) >= SCORE_AFTER_MS) later.push(this._score(p).catch(() => {}));
        else if (!p.outcome && now - Number(p.endAt) < SCORE_AFTER_MS) busy = true;
        if (now - Number(p.endAt) > SCORE_AFTER_MS + 5 * 60000) this.proposals.delete(p.id);
      }
    }
    const tasks = this._runTasks(); // the stops to put back and the left-over orders (never two rounds of them at once)
    if (tasks) later.push(tasks);
    // the round waits a moment for that work (a quick answer is written in this round), never long enough to hold up the orders
    if (later.length) await atMost(Promise.allSettled(later), SCORE_WAIT_MS);
    if (!busy && !this.proposals.size && !this._tasks.size) this.stop();
  }

  /** Fifteen minutes on: what did the price do after the proposal ended? Written beside it, for approved and refused alike. */
  async _score(/** @type {Proposal} */ p) {
    p.scoreTries = (p.scoreTries || 0) + 1;
    if (!this.market || typeof this.market.minuteBarsBetween !== "function") return;
    const ref = p.result && num(p.result.price) ? p.result.price : p.price.limit;
    const end = Number(p.endAt);
    const bars = await this.market.minuteBarsBetween(p.symbol, end - 60000, end + SCORE_AFTER_MS);
    const o = R.outcomeOf(p, ref, end, bars);
    if (!o) return;
    p.outcome = { ...o, at: this.now(), took: ["filled", "part"].includes(p.state) ? "exit" : "wait" };
    this._save(p);
    this._changed();
  }

  /* ------------------------------------------------------------------------------ the record and the views */
  _save(/** @type {Proposal} */ p) {
    try {
      this.docs.putItems(NAME, [{ ...this._view(p), id: p.id }]);
      const all = this.docs.items(NAME);
      if (all.length > KEEP + 50) this.docs.removeItems(NAME, all.sort((/** @type {Proposal} */ a, /** @type {Proposal} */ b) => a.createdAt - b.createdAt).slice(0, all.length - KEEP).map((x) => x.id));
    } catch (err) {
      this.log.error("[exit guard] the record could not be saved:", err && err.message ? err.message : err);
    }
  }

  _view(/** @type {Proposal} */ p) {
    const now = this.now();
    const { approval, order, ...rest } = p;
    return {
      ...rest,
      word: WORD[p.state] || p.state,
      secondsLeft: p.state === "live" ? Math.max(0, Math.round((p.expiresAt - now) / 1000)) : 0,
      approval: approval ? { by: approval.by, at: approval.at, answer: approval.answer, seen: approval.seen, touch: approval.touch } : null,
      order: order ? { id: order.id, placedAt: order.placedAt, price: order.price, worst: order.worst, qty: order.qty, filled: order.filled, average: order.average, status: order.status, message: order.message, moves: order.moves, reused: order.reused ? { kind: order.reused.kind, type: order.reused.type, trigger: order.reused.trigger, price: order.reused.price } : null } : null,
      events: p.events.slice(-12),
    };
  }

  /**
   * After a restart: a proposal the last run left unanswered has expired, and an order it was still following is said to be
   * unconfirmed (the order itself is at Zerodha as a LIMIT order; only the following stopped). Done once, on the first read.
   */
  _recover() {
    if (this._recovered) return;
    this._recovered = true;
    try {
      const now = this.now();
      const all = this.docs.items(NAME);
      const left = all.filter((/** @type {Proposal} */ p) => ["live", "placing", "working"].includes(p.state) && !this.proposals.has(p.id));
      // 6 Dec 2026: what the last run left at Zerodha is not only flagged but seen to, by follow-ups that act only while this
      // server holds the trading lease: a stop it had turned into an exit is put back (or, the position being closed, the
      // exit withdrawn); an exit it was following is cancelled, as its follow-up would have done; an order it was sending at
      // that very moment is looked for in the order book (it was written down before Zerodha was asked).
      for (const p of left) {
        if (p.state === "live") continue;
        if (p.order && p.order.id && p.order.reused) this._queueRestore(p, { reason: "The server restarted while this order was being followed.", recovered: true });
        else if (p.order && p.order.id && !this._tasks.has(String(p.order.id))) this._tasks.set(String(p.order.id), { key: String(p.order.id), kind: "cancel", id: String(p.order.id), variety: "regular", pid: p.id, exchange: p.exchange, symbol: p.symbol, product: p.product, side: p.side, by: (p.approval && p.approval.by) || "owner", recovered: true, since: now, tries: 0, nextAt: now });
        else if (p.sending && p.sending.reuse) this._queueRestore({ ...p, order: { id: p.sending.reuse, variety: "regular", reused: p.plan && p.plan.reuse ? p.plan.reuse : null } }, { reason: "The server restarted while the stop was being changed.", recovered: true });
        else if (p.sending) this._tasks.set(`find:${p.id}`, { key: `find:${p.id}`, kind: "find", pid: p.id, exchange: p.exchange, symbol: p.symbol, product: p.product, side: p.side, sending: p.sending, by: (p.approval && p.approval.by) || "owner", recovered: true, since: now, tries: 0, nextAt: now });
      }
      // …and a stop an earlier run could not put back before it stopped (the same day: day orders do not outlive it)
      for (const p of all) if (p.state === "unknown" && p.order && p.order.id && p.order.reused && !p.restored && num(p.endAt) && istDay(p.endAt) === istDay(now)) this._queueRestore(p, { reason: "An earlier run could not put it back.", recovered: true });
      if (this._tasks.size) this._ensureTimer();
      if (!left.length) return;
      this.docs.putItems(
        NAME,
        left.map((/** @type {Proposal} */ p) =>
          p.state === "live"
            ? { ...p, state: "expired", word: WORD.expired, endAt: now, secondsLeft: 0, why: "The server restarted before this was answered. Nothing was sent." }
            : { ...p, state: "unknown", word: WORD.unknown, endAt: now, why: "The server restarted while this order was being followed.", alert: p.order && p.order.id ? `Check order ${p.order.id} in Kite: it may still be in the market.${p.order.reused ? ` It was your ${p.order.reused.kind} (${p.order.reused.type}${p.order.reused.trigger > 0 ? `, trigger ${rs(p.order.reused.trigger)}` : ""}), turned into the exit: the Exit Guard puts it back.` : " The Exit Guard cancels it (its follow-up stopped with the restart)."}` : "The server restarted while the exit was being sent: the Exit Guard is reading the order book for it. Check Kite." }
        )
      );
    } catch (err) {
      this.log.error("[exit guard] the record could not be tidied after a restart:", err && err.message ? err.message : err);
    }
  }

  /** What the popup reads about once a second while anything is live. */
  state() {
    this._recover();
    const now = this.now();
    const st = this._status();
    const why = this._closed(now, "CNC");
    return {
      at: new Date(now).toISOString(),
      now,
      settings: this.settings(),
      profiles: Object.fromEntries(Object.entries(R.PROFILES).map(([k, v]) => [k, v.label])),
      active: !why,
      why,
      tradingOn: Boolean(st.enabled),
      connected: Boolean(st.connected),
      marketOpen: nseOpen(now),
      proposals: [...this.proposals.values()].filter((p) => !ENDED.has(p.state) || now - Number(p.endAt) <= SHOW_MS).sort((a, b) => a.createdAt - b.createdAt).map((p) => this._view(p)),
      watching: [...this.watch.values()].filter((w) => w.last).map((w) => ({ key: w.pos.key, symbol: w.pos.symbol, side: w.pos.side, qty: w.pos.qty, avg: w.pos.avg, ...w.last, muted: Boolean(w.mem && w.mem.mutedUntil > now), floor: R.floorOf(w.pos) })),
    };
  }

  /** The record: every proposal with its end and its score, newest first, and the counts. */
  record(/** @type {{ limit?: number }} */ { limit = 100 } = {}) {
    this._recover();
    const every = this.docs.items(NAME).sort((/** @type {Proposal} */ a, /** @type {Proposal} */ b) => b.createdAt - a.createdAt);
    // 27 Dec 2026: the Loss Shield's exits are counted apart (a loss taken on purpose is not "booked profit")
    const shielded = every.filter((/** @type {Proposal} */ p) => p.kind === "protect");
    const all = every.filter((/** @type {Proposal} */ p) => p.kind !== "protect");
    const took = all.filter((/** @type {Proposal} */ p) => ["filled", "part"].includes(p.state));
    const passed = all.filter((/** @type {Proposal} */ p) => ["dismissed", "expired"].includes(p.state));
    const scored = (/** @type {Proposal[]} */ list) => list.filter((p) => p.outcome && p.outcome.verdict && p.outcome.verdict !== "unknown");
    const sum = (/** @type {Proposal[]} */ list, /** @type {(p: Proposal) => number} */ f) => r2(list.reduce((a, p) => a + (f(p) || 0), 0));
    return {
      total: every.length,
      stats: {
        protect: {
          proposed: shielded.length,
          approved: shielded.filter((/** @type {Proposal} */ p) => ["filled", "part"].includes(p.state)).length,
          notNow: shielded.filter((/** @type {Proposal} */ p) => p.state === "dismissed").length,
          expired: shielded.filter((/** @type {Proposal} */ p) => p.state === "expired").length,
          closedAt: sum(shielded.filter((/** @type {Proposal} */ p) => ["filled", "part"].includes(p.state)), (p) => (p.result ? p.result.net : 0)),
        },
        proposed: all.length,
        approved: took.length,
        booked: sum(took, (p) => (p.result ? p.result.net : 0)),
        notNow: passed.filter((/** @type {Proposal} */ p) => p.state === "dismissed").length,
        expired: passed.filter((/** @type {Proposal} */ p) => p.state === "expired").length,
        withdrawn: all.filter((/** @type {Proposal} */ p) => p.state === "withdrawn").length,
        notFilled: all.filter((/** @type {Proposal} */ p) => ["unfilled", "rejected", "failed", "unknown"].includes(p.state)).length,
        exits: { scored: scored(took).length, right: scored(took).filter((p) => p.outcome && p.outcome.verdict === "exit-better").length, saved: sum(scored(took), (p) => Number(p.outcome && p.outcome.saved)) },
        waits: { scored: scored(passed).length, right: scored(passed).filter((p) => p.outcome && p.outcome.verdict === "wait-better").length, cost: sum(scored(passed), (p) => Number(p.outcome && p.outcome.saved)) },
      },
      proposals: every.slice(0, Math.max(1, Math.min(300, Number(limit) || 100))),
    };
  }

  /** For the live channel: changes exactly when a page should read again. */
  fingerprint() {
    const st = this._status();
    return [this.settings(), Boolean(st.enabled), Boolean(st.connected), [...this.proposals.values()].map((p) => [p.id, p.state, p.order ? [p.order.status, p.order.filled, p.order.price] : 0, p.outcome ? 1 : 0, p.plan ? 1 : 0, p.price.repricedFrom || 0])];
  }
}

module.exports = { ExitGuard, ExitGuardError, NAME, SETTINGS, ENDED, WORD };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../flight").FlightDeck>} FlightDeck */
/** @typedef {InstanceType<typeof import("../market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("../riskguardian/engine").RiskGuardian>} RiskGuardian */
/** @typedef {InstanceType<typeof import("./lease").TradingLease>} TradingLease */
/** @typedef {InstanceType<typeof import("./service").TradingService>} TradingService */
/** @typedef {NonNullable<ReturnType<FlightDeck["slots"]["get"]>>} Slot */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {import("../types/records").Stored} Stored */
/** @typedef {import("../types/trading").Order} Order5 */
/** @typedef {import("../types/trading").Position} Shape2 */
/** @typedef {import("./exitguard-rules").MoneyOut} MoneyOut */
/** @typedef {import("./exitguard-rules").Settings} Settings */
/** @typedef {import("./exitguard-rules").Patch} Patch */
/** @typedef {import("./exitguard-rules").MemIn} Mem */
/** @typedef {import("./exitguard-rules").Mem} Prot */
/** @typedef {import("./exitguard-rules").Out} Detected */
/** @typedef {import("./exitguard-rules").Shield} Shield */
/** @typedef {import("./exitguard-rules").ProtectResult & { shield?: Shield | null }} Protection */
/** The record store, as far as it is used here. @typedef {{ read: (name: string, fallback: Stored) => Stored, write: (name: string, value: Stored) => unknown, items: (name: string) => Stored[], putItems: (name: string, rows: { id: string }[]) => unknown, removeItems: (name: string, ids: string[]) => unknown }} Docs */
/** @typedef {{ trading: TradingService, flight?: FlightDeck | null, market?: MarketService | null, docs: Docs, publish?: (() => unknown) | null, lease?: TradingLease | null, riskGuardian?: RiskGuardian | null, shield?: ((key: string) => Shield | null) | null, now?: () => number, log?: Log }} ConstructorArgs */
/** The open position this guard watches. @typedef {{ key: string, symbol: string, exchange: string, product: string, side: string, qty: number, avg: number, entryAt?: number, overnight?: number, entryBrokerage?: number }} Held */
/** One look of the flight deck at it. @typedef {Held & { at?: number, advice?: Advice | null }} Look */
/** @typedef {{ state: string, word?: string, pressure?: number, metrics: Metrics, reasons?: { exit?: string[], hold?: string[] } }} Advice */
/** @typedef {{ last: number, bid?: number | null, ask?: number | null, unit?: number | null, rsi1?: number | null, peak?: { price: number, at?: number } | null }} Metrics */
/** @typedef {{ last: number | null, bid: number | null, ask: number | null, at: number }} Quote */
/** @typedef {{ b: number[][], a: number[][] }} Depth */
/** What is remembered of a watched position between two looks. @typedef {{ pos: Held, mem: Mem | null, quote: Quote, last: LastLook | null, viewAt?: number | null, prot?: Prot }} Watched */
/** @typedef {Pick<Detected, "armed" | "best" | "bestAt" | "run" | "pull" | "need" | "R" | "spike" | "score" | "wanted" | "givebackPct" | "blocked" | "held"> & { at: number, net: number | null }} LastLook */
/** A waiting order that was turned into the exit, as it was before. @typedef {{ id: string, variety: string, type: string, price: number, trigger: number, quantity?: number, kind: string, tag?: string }} Reused */
/** @typedef {{ reuse: Reused | null, blocked: string | null, notes: string[], unread?: boolean }} Plan */
/** @typedef {{ best: number, bestAt: number, bestClock: string, run: number, pull: number, need: number, R: number, spike: boolean, givebackPct: number, score: number, wanted: number, checks: string[], last: number | null }} Trigger */
/** @typedef {{ limit: number, touch: number, worst: number, floor: number | null, band: number, drift: number, last: number | null, bid: number | null, ask: number | null, swept?: boolean, at: number, first?: number, stale?: boolean, repricedFrom?: number }} Price */
/** @typedef {MoneyOut & { bestNet: number, givenBack: number }} Money */
/** @typedef {{ rule?: string, loss: number, cap?: number | null, stop?: number | null }} Protect */
/** @typedef {{ by: string, at: number, ref?: string, answer: string, seen?: number, touch?: number }} Approval */
/** The exit at Zerodha. @typedef {{ id: string, variety: string, reused: Reused | null, placedAt: number, price: number, anchor: number, worst: number, floor: number | null, qty: number, filled: number, average: number | null, status: string, message: string, moves: { at: number, from: number, to: number }[], steps: number, misses: number, nextAt: number, asked: string, unconfirmed?: boolean, checks?: number, limbo?: number, blind?: number, short?: number, flat?: boolean }} Order */
/** What was being sent, written down before Zerodha is asked. @typedef {{ at: number, side: string, qty: number, price: number, reuse: string | null, known: string[] }} Sending */
/** @typedef {NonNullable<ReturnType<typeof import("./exitguard-rules").outcomeOf>> & { at: number, took: string }} Outcome */
/** @typedef {{ at: number, kind: string, text: string }} Event */
/** One proposal, from its birth to its score. @typedef {Held & { id: string, action: string, state: string, kind: string, protect: Protect | null, createdAt: number, expiresAt: number, endAt: number | null, mode: string, sensitivity: string, trigger: Trigger, reasons: string[], price: Price, money: Money, plan: Plan | null, approval: Approval | null, order: Order | null, result: (MoneyOut & { filled: number, of: number }) | null, outcome: Outcome | null, why: string, alert: string, events: Event[], sending?: Sending, restored?: boolean, scoreTries?: number }} Proposal */
/** A proposal as a page sees it, and as it is kept. @typedef {ReturnType<ExitGuard["_view"]>} View */
/** A follow-up that outlives its proposal. @typedef {{ key: string, kind: string, id?: string, variety?: string, reused?: Reused, pid: string, exchange: string, symbol: string, product: string, side: string, sending?: Sending, by: string, reason?: string, qty?: number | null, recovered?: boolean, since: number, tries: number, nextAt: number, last?: string }} Task */
/** @typedef {{ exchange: string, symbol: string, product: string, orderId: string | null, by: string, until: number }} Payload */
/** @typedef {{ at: number, map: Map<string, number>, busy: boolean, entries?: Map<string, Map<string, number>> }} OvnState */
/** @typedef {{ enabled: boolean, connected: boolean }} Status */
/** @typedef {{ ok: true, limit: number, touch: number, anchor: number, worst: number, swept: boolean, money: MoneyOut } | { ok: false, reason: string, touch?: number, worst?: number }} Priced */
/** @typedef {{ type: string, confirm: boolean, clientRef: string, price?: number, trigger?: number, quantity?: number }} Back */
