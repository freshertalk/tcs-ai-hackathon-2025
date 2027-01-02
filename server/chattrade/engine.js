"use strict";
// Chat Trade · the engine (docs/architecture/28-chat-trade.md, sections 6 to 10).
//
//   owner's typed message ─► agent.js (the model, with tools) ─► validate.js (pure checks) ─► money checks (Zerodha's margin
//   calculator, the desk's limits, the Risk Guardian) ─► a CARD ─► the owner's press ─► everything checked again ─► the
//   trading service (Trading ON) or the paper book (Trading OFF, SIMULATED) ─► order updates streamed back into the chat
//   ─► a filled entry handed to the Risk Guardian.
//
// Rules that hold whatever the model says:
//   · Exchange NSE and product MIS are written by this code. Nothing else can be sent.
//   · Orders come only from POST /api/admin/chattrade/message (the owner's typed words) and are sent only by
//     POST …/cards/:id/confirm (the owner's press). No other part of the server can start a turn or confirm a card.
//     One other door since 28 Dec 2026: the press on a ready shot (POST /api/admin/market/sniper/:id/take → shots.js). It is a
//     press too, on a popup that shows the whole order, and it goes through the same checks, queue and book.
//   · A card lives for a minute. On Confirm everything is read and checked again; a material change gives a new card.
//   · Every leg is sent with the card's own tag and a request reference made from the card and the leg: a double press or a
//     retried request finds the first answer, and an answer lost on the way is found again in the order book by its tag.
//   · The Risk Guardian's own orders (tag RG…) are never changed or cancelled from chat, except by the kill switch.
//   · The model failing (down, slow, no key, no credit) prepares nothing. The chat says so and points to the manual panel.
//   · Every step is written to an append-only audit log, each line chained to the one before by its hash.

const crypto = require("node:crypto");
const { upTo2 } = require("../figures");
const { InstrumentMaster } = require("./master");
const { clockFor } = require("./clock");
const { sessionFor, clockOf } = require("../market/session");
const V = require("./validate");
const { withPriority } = require("../kite-governor"); // 6 Dec 2026: this loop's Zerodha calls go first (the "trade" lane)
const { runTurn, TurnError } = require("./agent");
const { systemPrompt, inline } = require("./prompt");
const { PaperBook } = require("./paper");
const { VERSION, CONTROL_TOOLS } = require("./tools");
const C = require("./controls"); // 11 Dec 2026: the desk's controls asked for in chat (the Trading switch, trailing, alerts, the watchlist, the goal)
const { INTERNAL, OWN_STOP } = require("../trading/service");
const { CircuitGuard } = require("./circuit"); // 1 Jan 2027: open intraday positions are closed before a circuit limit
const shots = require("./shots"); // 28 Dec 2026: the sniper's press (entry + stop), its timed withdrawal, half, trail, close

const STATE = "chattrade/settings.json";
const CHATS = "ct_chats";
const CARDS = "ct_cards";
const LEARN = "ct_learning";
const AUDIT = "chattrade/audit";
const MAX_TEXT = 1500;
const MAX_TRANSCRIPT = 220; // entries; a longer conversation is closed and a new one begun
const KEEP_CHATS = 200;
const TERMINAL = new Set(["COMPLETE", "REJECTED", "CANCELLED"]);
const OPENING = new Set(["long", "add_long", "short", "add_short"]);
const PANEL = "/vdesk/trading"; // the manual order panel
// the order desk's buttons that need no sentence: → the write tool each one is, and the words shown for it (1 Jan 2027)
/** @type {Record<string, { words: string, tool: string, input: Input }>} */ const QUICK_ACTIONS = {
  exit_all: { words: "Exit all my positions", tool: "square_off", input: { scope: "all", symbol: null, percent: null, order_type: null, price: null } },
  cancel_all: { words: "Cancel all my waiting orders", tool: "cancel_orders", input: { scope: "all_pending", order_id: null, symbol: null } },
};

class ChatTradeError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "invalid", /** @type {number} */ status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/**
 * @template T
 * @param {T} v
 * @returns {T}
 */
const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const rs = (/** @type {number} */ x) => `₹${upTo2(Math.round(Number(x) * 100) / 100)}`;
const id8 = () => crypto.randomBytes(6).toString("hex");
const sha = (/** @type {string} */ s) => crypto.createHash("sha256").update(s).digest("hex");
const median = (/** @type {number[]} */ xs) => {
  const a = xs.filter((x) => x > 0).sort((p, q) => p - q);
  return a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : 0;
};

const KEEP_CARD_DAYS = 30; // cards older than this leave the record store (the audit log keeps every step)
const KEEP_CHAT_DAYS = 90; // conversations not touched for this long leave it too
const UNCERTAIN_MS = 2 * 60000; // an answer lost on the way: looked for by its tag this long, then taken as not sent
const OPEN_LOOK_MS = 60000; // orders still working are read again (the stream's safety net) at most this often

/** Is this failure a definite refusal (nothing was sent), or might the order have reached Zerodha? */
// 6 Dec 2026 (the in-depth review): the trading service now says "uncertain" for a write whose answer never came back (a
// gateway timeout, a 5xx, a dropped connection). That is never definite, whatever its status: the order may be at Zerodha.
const definite = (/** @type {any} */ err) => !(err && (err.uncertain === true || err.code === "uncertain")) && Boolean(err && (err.code === "kite_refused" || err.code === "trading_off" || err.code === "not_connected" || err.code === "over_limit" || err.code === "risk_locked" || err.code === "unconfirmed" || err.code === "no_position" || err.code === "rg_rejected" || err.code === "no_price" || err.code === "invalid" || err.code === "paper_refused" || err.code === "not_pending" || err.code === "unknown_order" || err.code === "bad_quantity" || (Number.isInteger(err.status) && err.status >= 400 && err.status < 500)));

/** The stop orders of an entry's leg: the first, and one more for each part that filled later (1 Jan 2027). */
const stopsOf = (/** @type {Leg} */ leg) => (leg.stop ? [leg.stop, ...(leg.stop.more || [])] : []);
/** How many of the shares that filled have had their stop dealt with. */
const stopsFor = (/** @type {Leg} */ leg) => (leg.stop ? (Number.isFinite(leg.stop.for) ? Number(leg.stop.for) : leg.stop.orderId ? Number(leg.stop.quantity) || Number(leg.filled) || 0 : 0) : 0);
/** After these no further stop is sent for the same entry: an answer is still out, or somebody else looks after the position. */
/** Intraday in stocks, on either exchange: what Zerodha's square-off closes. @template {{ exchange?: string, product?: string }} T @param {T[]} list @returns {T[]} */
const cashMis = (list) => (list || []).filter((x) => x && (x.exchange === "NSE" || x.exchange === "BSE") && x.product === "MIS");
const noMoreStops = (/** @type {Stop} */ s) => Boolean(s.uncertain || ["kill", "eod", "guardian"].includes(String(s.skipped)));
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

class ChatTrade {
  /**
   * @param trading       the TradingService (the site's own Zerodha connection)
   * @param ai            the AiService (toolClient())
   * @param riskGuardian  the Risk Guardian engine, or null
   * @param fetchImpl     for Zerodha's public intraday list
   * @param publish       () → tells open pages to read again
   */
  constructor(/** @type {ConstructorArgs} */ { docs, market, trading, ai, riskGuardian = null, fetchImpl = globalThis.fetch, now = () => Date.now(), log = console, publish = () => {}, toolClient = null, lease = null, tagWaitsMs = null }) {
    this.docs = docs;
    this.market = market;
    this.trading = trading;
    this.ai = ai;
    // 6 Dec 2026 (the in-depth review): one server sends AUTOMATIC orders on this account (server/trading/lease.js); the
    // end-of-day square-off asks it. A press (a card's Confirm, the kill switch) never does.
    this.lease = lease;
    // the account's one queue: a card's re-check and send, the kill switch's flatten, the end-of-day square-off and a stop after
    // a fill run one at a time, so none of them works on a picture of the account another is changing
    /** @type {Promise<unknown>} */ this._acct = Promise.resolve();
    /** @type {Set<string>} */ this._executing = new Set(); // cards being sent right now (the restart look leaves them alone)
    /** @type {Set<string>} */ this._stopBusy = new Set(); // "card-leg" whose stop is being placed
    this._lastOpenLook = 0;
    this._prunedDay = "";
    // an answer lost on the way is looked for in the order book at these moments (milliseconds after the failure)
    this._tagWaits = Array.isArray(tagWaitsMs) ? tagWaitsMs : [0, 700, 1500, 2800];
    this._tagWaitsGiven = Array.isArray(tagWaitsMs);
    this._heldWaits = [600, 1400]; // a fill the positions do not show yet: they are read again after these waits (ms)
    this._flatWaits = [800, 2000]; // the kill switch and the square-off try what did not go once more after these waits (ms)
    // the model client: the AI service's (Anthropic or OpenAI, through the AI Engine); a test hands in a scripted one
    /** @type {(spec: { provider?: string, model?: string, timeoutMs?: number }) => ToolClient} */
    this._toolClient = toolClient || ((spec) => /** @type {any} */ (this.ai.toolClient(spec)));
    this.riskGuardian = riskGuardian;
    this.now = now;
    this.log = log;
    this.publish = publish;
    this._manual = false;
    /** @type {NodeJS.Timeout[]} */ this._timers = [];
    /** @type {Set<string>} */ this._busy = new Set();
    /** @type {{ fails: number[], lastOk: number | null, lastError: string }} */ this._health = { fails: [], lastOk: null, lastError: "" };
    const saved = docs.read(STATE, null) || {};
    this._st = { settings: { ...V.DEFAULT_SETTINGS, ...(saved.settings || {}) }, aliases: Array.isArray(saved.aliases) ? saved.aliases : [], lock: saved.lock || null, eod: saved.eod || null, changedAt: saved.changedAt || null, changedBy: saved.changedBy || "" };
    /** @type {Map<string, Chat>} */ this._chats = new Map(
      docs
        .items(CHATS)
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        .slice(0, KEEP_CHATS)
        .map((c) => [c.id, clone(c)])
    );
    const today = this._day();
    /** @type {Map<string, Card>} */ this._cards = new Map(
      docs
        .items(CARDS)
        .filter((c) => String(c.createdAt || "").slice(0, 10) >= this._dayBefore(today, 7))
        .map((c) => [c.id, clone(c)])
    );
    /** @type {Map<string, { cardId: string, n: number }[]>} */ this._legsByOrder = new Map();
    for (const c of this._cards.values()) for (const l of c.legs || []) this._track(l, c);
    const last = docs.tail(AUDIT, 1)[0];
    this._lastHash = last && last.hash ? last.hash : "";
    this._seq = last && Number.isInteger(last.seq) ? last.seq : 0;
    this.master = new InstrumentMaster({ market, docs, fetchImpl, now, log, settings: () => this.settings() });
    this.paper = new PaperBook({
      docs,
      now,
      capital: () => this.settings().paperCapital,
      quotes: async (/** @type {string[]} */ symbols) => (await market.quotes(symbols))?.quotes || {},
      leverage: async (/** @type {string} */ symbol) => {
        try {
          const r = await this.master.resolve(symbol);
          return r.entry ? r.entry.lev : null;
        } catch (_) {
          return null;
        }
      },
      onUpdate: (/** @type {Shape2} */ u) => this._onUpdate(u, "paper"),
    });
    /** @type {(() => void) | null} */ this._unsub = null;
    /** An open position without its stop (app.js: a critical alert). @type {((t: { cardId: string, symbol: string, simulated: boolean, text: string }) => void) | null} */
    this.onTrouble = null;
    if (trading) trading.stopOwed = (symbol) => this._stopsOwed(symbol);
    if (trading) trading.ownSquareOff = (_symbol, zerodhaMin) => this._ownSquareOff(zerodhaMin);
    this.circuit = new CircuitGuard({
      now,
      log,
      market,
      trading,
      paper: this.paper,
      lease,
      settings: () => this.settings(),
      clock: () => this.clock(),
      mode: () => this.mode(),
      beforeSquareOff: (symbol, c) => now() < this._squareOffPoint(c.zerodhaSquareOff, this._squareOffMin(symbol, c.zerodhaSquareOff.min)),
      isPending: (o) => V.PENDING.has(String(o.status)) && !o.parentId,
      inAccount: (fn) => this._withAccount(fn, { waitMs: 5000 }),
      // with the Risk Guardian Live its own waiting orders are left to it; the exit withdraws a stop of its own like any other
      closeNear: ({ due, how }) => this._flattenLive("chattrade-circuit", { guardianToo: false, unmanagedGuardian: !this._rgLive(), why: "near a circuit limit", due, how, tag: "CTCIRC" }),
      closePaper: (symbol) => this.paper.exit({ symbol, tag: "CTCIRC" }),
      tell: (n) => this._tell(n),
      sayAll: (text) => {
        const chat = this._latestChat("");
        if (chat) {
          this._say(chat, "server", text, { eod: true });
          this._saveChat(chat);
        }
        this.publish();
      },
    });
    if (trading) {
      trading.circuitBars = (o) => this.circuit.bars(o);
      trading.circuitView = () => this.circuit.view();
    }
    this._recovering = false;
    this._recoveredOnce = false;
    try {
      this._prune();
    } catch (err) {
      this.log.error("[chattrade] old records could not be pruned:", err && err.message ? err.message : err);
    }
  }

  /* ================================================================================================ running */

  /** Order updates from the trading service. Never breaks the server's start: a failed subscription is tried again on the next press. */
  _subscribe() {
    if (this._unsub || !this.trading || typeof this.trading.stream !== "function") return;
    try {
      this.trading.status(); // stream() reads it after adding the listener: a failure there would leave a listener with no handle
      this._unsub = this.trading.stream((ev) => ev && ev.type === "order" && ev.update && this._onUpdate(ev.update, "live"));
    } catch (err) {
      this._unsub = null;
      this.log.error("[chattrade] order updates could not be followed yet:", err && err.message ? err.message : err);
    }
  }

  /** In the server: order updates, the paper book's market look every 3 s, and the end-of-day duties every 15 s. */
  start() {
    this._subscribe();
    const every = (/** @type {number} */ ms, /** @type {() => Promise<unknown>} */ fn) => {
      const t = setInterval(() => withPriority("trade", fn).catch((err) => this.log.error("[chattrade]", err && err.message ? err.message : err)), ms);
      if (t.unref) t.unref();
      this._timers.push(t);
    };
    every(3000, async () => {
      if (this.paper.hasWaiting()) await this.paper.tick();
    });
    every(15000, () => this.eodTick());
    every(3000, () => this.circuit.tick()); // the open intraday positions against the day's circuit limits
    // 6 Dec 2026 (the in-depth review): cards left half-sent by a restart, answers lost on the way, fills the stream missed and
    // stops still owed are looked after here (soon after the start, then every 15 s)
    every(15000, () => this.recover());
    const first = setTimeout(() => this.recover().catch((err) => this.log.error("[chattrade]", err && err.message ? err.message : err)), 2000);
    if (first.unref) first.unref();
    this._timers.push(first);
  }

  /** In tests: no timers; the test calls eodTick(), paperTick(), refresh() and recover() itself. */
  manual() {
    this._manual = true;
    if (!this._tagWaitsGiven) this._tagWaits = [0, 25, 60, 120];
    this._heldWaits = [5, 20];
    this._flatWaits = [5, 20];
    this._subscribe();
    this.recover().catch(() => {});
  }

  /**
   * The account's one queue (6 Dec 2026, the in-depth review). `fn` runs once everything queued before it has finished. The
   * kill switch passes waitMs: an emergency waits for the press in flight at most that long, then goes ahead.
   * @template T
   * @param {() => Promise<T>} fn
   * @param {{ waitMs?: number }} [how]
   * @returns {Promise<T>}
   */
  _withAccount(fn, { waitMs = 0 } = {}) {
    const before = this._acct;
    /** @type {(v?: unknown) => void} */ let release = () => {};
    const mine = new Promise((r) => (release = r));
    this._acct = before.then(() => mine);
    let gate = before;
    if (waitMs > 0) {
      gate = Promise.race([
        before,
        new Promise((r) => {
          const t = setTimeout(r, waitMs);
          if (t.unref) t.unref();
        }),
      ]);
    }
    return gate.then(async () => {
      try {
        return await fn();
      } finally {
        release();
      }
    });
  }

  stop() {
    for (const t of this._timers) clearInterval(t);
    this._timers = [];
    if (this._unsub) this._unsub();
    this._unsub = null;
  }

  paperTick() {
    return this.paper.tick();
  }

  /* ================================================================================================ state */

  _day() {
    return clockFor(this.now()).date;
  }

  _dayBefore(/** @type {string} */ day, /** @type {number} */ n) {
    return new Date(Date.parse(`${day}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);
  }

  _save() {
    this.docs.write(STATE, this._st);
  }

  settings() {
    return { ...this._st.settings };
  }

  /** The owner's settings, each held to its range. */
  setSettings(/** @type {Record<string, any>} */ input = {}, /** @type {string} */ by = "") {
    /** @type {Record<string, any>} */ const s = { ...this._st.settings };
    const num = (/** @type {string} */ k, /** @type {number} */ lo, /** @type {number} */ hi, /** @type {boolean} */ int = false) => {
      if (input[k] === undefined) return;
      const v = Number(input[k]);
      if (!Number.isFinite(v) || v < lo || v > hi || (int && !Number.isInteger(v))) throw new ChatTradeError(`${k} must be a number from ${lo} to ${hi}.`);
      s[k] = v;
    };
    const bool = (/** @type {string} */ k) => {
      if (input[k] !== undefined) s[k] = Boolean(input[k]);
    };
    const pick = (/** @type {string} */ k, /** @type {string[]} */ list) => {
      if (input[k] === undefined) return;
      if (!list.includes(input[k])) throw new ChatTradeError(`${k} must be one of ${list.join(", ")}.`);
      s[k] = input[k];
    };
    pick("provider", ["auto", "anthropic", "openai"]);
    if (input.model !== undefined) {
      const m = String(input.model || "").trim();
      if (m && !/^[A-Za-z0-9._:/-]{2,80}$/.test(m)) throw new ChatTradeError("That is not a model id.");
      s.model = m;
    }
    pick("effort", ["low", "medium", "high"]);
    pick("entryType", ["MARKET", "LIMIT"]);
    pick("exitType", ["MARKET", "LIMIT"]);
    bool("etfs");
    bool("fastConfirm");
    bool("autoSquareOff");
    bool("circuitGuard");
    num("circuitExitPct", 0.5, 3);
    pick("circuitSides", ["both", "trap"]);
    num("fastMax", 0, 500000);
    num("largeValue", 10000, 50000000);
    num("largeTimesUsual", 2, 50);
    num("limitFarPct", 0.5, 20);
    num("entryCutoffMin", 5, 120, true);
    num("warnMin", 2, 60, true);
    num("squareOffMin", 1, 30, true);
    num("paperCapital", 10000, 100000000);
    num("cardSeconds", 20, 300, true);
    num("modelTimeoutSec", 10, 120, true);
    if (s.squareOffMin >= s.warnMin) throw new ChatTradeError("The warning must come before the square-off: warnMin must be larger than squareOffMin.");
    if (s.entryCutoffMin < s.squareOffMin) throw new ChatTradeError("New entries must stop before the square-off: entryCutoffMin must be at least squareOffMin.");
    this._st.settings = s;
    this._st.changedAt = new Date(this.now()).toISOString();
    this._st.changedBy = by;
    this._save();
    this._audit("settings", { settings: s }, by);
    this.publish();
    return this.settings();
  }

  clock() {
    const s = this.settings();
    return clockFor(this.now(), { entryCutoffMin: s.entryCutoffMin, warnMin: s.warnMin, squareOffMin: s.squareOffMin });
  }

  mode() {
    try {
      return this.trading.status().enabled ? "live" : "paper";
    } catch (_) {
      return "paper";
    }
  }

  _rgMode() {
    try {
      return this.riskGuardian ? this.riskGuardian.settings().mode : "off";
    } catch (_) {
      return "off";
    }
  }

  _rgLive() {
    return this._rgMode() === "live";
  }

  _locked() {
    const l = this._st.lock;
    return Boolean(l && l.day === this._day());
  }

  /** @returns {Book} */
  _book(/** @type {string} */ mode) {
    return mode === "live" ? this._liveBook() : this._paperBook();
  }

  /** The kill switch's lock on new positions from chat, while it holds (trading/controls.js). */
  lockNow() {
    return this._locked() ? this._st.lock : null;
  }

  /** The Kill Switch: no new position from chat until the next session, and the cards still waiting are withdrawn. */
  lockForKill(/** @type {string} */ by = "") {
    this._st.lock = { day: this._day(), by, at: new Date(this.now()).toISOString() };
    this._save();
    for (const c of this._cards.values()) {
      if (c.status !== "waiting" && c.status !== "editing") continue;
      c.status = "cancelled";
      this._saveCard(c);
    }
    this.publish();
  }

  /** @returns {Book} */
  _liveBook() {
    const t = this.trading;
    const und = (/** @type {number | null | undefined} */ x) => (x === null || x === undefined ? undefined : x);
    return {
      kind: "live",
      positions: async () => (await t.positions()).net,
      orders: () => t.orders(),
      funds: () => t.funds(),
      // reduceOnly (6 Dec 2026): a stop after a fill, or a stop-type exit, goes only if it still closes what is held
      place: (leg, card, ref, by, { reduceOnly = false, ownStop = false } = {}) =>
        t.place(
          {
            ...(reduceOnly ? { reduceOnly: true } : {}),
            ...(ownStop ? { [OWN_STOP]: true } : {}), // the stop of a confirmed card goes also after the schedule's own OFF at 3:25 PM, as the ticket's does (1 Jan 2027)
            [INTERNAL]: true,
            exchange: V.EXCHANGE,
            product: V.PRODUCT,
            symbol: leg.symbol,
            side: leg.side,
            type: leg.type,
            quantity: leg.quantity,
            price: und(leg.price),
            trigger: und(leg.trigger),
            variety: leg.variety || "regular",
            icebergLegs: leg.iceberg ? leg.iceberg.legs : undefined,
            validity: "DAY",
            tag: card.tag,
            confirm: true,
            clientRef: ref,
            refPrice: und(leg.last),
            // 27 Dec 2026: the stop given in the same sentence, for the Loss Shield (it measures the loss at it; not an order)
            stop: leg.stop && Number(leg.stop.trigger) > 0 ? leg.stop.trigger : undefined,
          },
          by
        ),
      exit: (leg, card, ref, by) => t.exit({ confirm: true, clientRef: ref, exchange: V.EXCHANGE, symbol: leg.symbol, product: V.PRODUCT, quantity: leg.quantity, type: leg.type === "LIMIT" ? "LIMIT" : "MARKET", price: und(leg.price), tag: card.tag }, by),
      modify: (leg, card, ref, by) =>
        t.modify(
          leg.variety || "regular",
          leg.orderId,
          {
            confirm: true,
            clientRef: ref,
            ...(leg.after.type !== leg.before.type ? { type: leg.after.type } : {}),
            ...(leg.after.quantity !== leg.before.quantity ? { quantity: leg.after.quantity } : {}),
            ...(leg.after.price !== null && leg.after.price !== leg.before.price ? { price: leg.after.price } : {}),
            ...(leg.after.trigger !== null && leg.after.trigger !== leg.before.trigger ? { trigger: leg.after.trigger } : {}),
            refPrice: und(leg.last),
          },
          by
        ),
      cancel: (leg, card, ref, by, asked = false) => t.cancel(leg.variety || "regular", leg.orderId, { clientRef: ref, asked }, by),
    };
  }

  /** @returns {Book} */
  _paperBook() {
    const p = this.paper;
    return {
      kind: "paper",
      positions: () => p.positions(),
      orders: () => p.orders(),
      funds: () => p.funds(),
      place: (leg, card, ref, by, { reduceOnly = false } = {}) => p.place({ symbol: leg.symbol, side: leg.side, type: leg.type, quantity: leg.quantity, price: leg.price, trigger: leg.trigger, variety: leg.variety, icebergLegs: leg.iceberg ? leg.iceberg.legs : null, tag: card.tag, opening: OPENING.has(leg.role), reduceOnly }),
      exit: (leg, card, ref, by) => p.exit({ symbol: leg.symbol, quantity: leg.quantity, type: leg.type, price: leg.price, tag: card.tag }),
      modify: (leg, card, ref, by) => p.modify(leg.orderId, { type: leg.after.type, quantity: leg.after.quantity, price: leg.after.price, trigger: leg.after.trigger }),
      cancel: (leg, card, ref, by) => p.cancel(leg.orderId),
    };
  }

  async _quote(/** @type {string} */ symbol) {
    try {
      const r = await this.market.quotes([symbol]);
      return (r && r.quotes && r.quotes[symbol]) || null;
    } catch (_) {
      return null;
    }
  }

  _usual() {
    const vals = [...this._cards.values()].filter((c) => c.kind === "entry" && ["sent", "done", "partly"].includes(c.status)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 20).map((c) => c.value);
    return median(vals);
  }

  /* ================================================================================================ audit */

  _audit(/** @type {string} */ kind, /** @type {Data} */ data = {}, /** @type {string} */ by = "") {
    try {
      this._seq += 1;
      // 6 Dec 2026 (the in-depth review): the data's own keys never overwrite the line's (a turn's step carried `kind` and
      // turned "turn:model" into "model"; a `prev` or `hash` would have broken the chain). They are kept under a prefix.
      const own = clone(data) || {};
      for (const k of ["at", "seq", "v", "kind", "by", "prev", "hash"]) {
        if (Object.prototype.hasOwnProperty.call(own, k)) {
          own[k === "kind" ? "step" : `data_${k}`] = own[k];
          delete own[k];
        }
      }
      const entry = { at: new Date(this.now()).toISOString(), seq: this._seq, v: VERSION, kind, by: by || "", ...own };
      const prev = this._lastHash;
      const hash = sha(prev + JSON.stringify(entry));
      this.docs.append(AUDIT, { ...entry, prev, hash });
      this._lastHash = hash;
    } catch (err) {
      this.log.error("[chattrade] the audit log could not be written:", err && err.message ? err.message : err);
    }
  }

  /** The audit log, newest first, with a check that each line still follows the one before. */
  audit(/** @type {number} */ limit = 200) {
    const rows = this.docs.tail(AUDIT, Math.min(2000, Math.max(1, limit)));
    let ok = true;
    let gaps = 0;
    for (let i = 1; i < rows.length; i += 1) {
      const { prev, hash, ...entry } = rows[i];
      if (prev !== rows[i - 1].hash || sha(prev + JSON.stringify(entry)) !== hash) ok = false;
      // 6 Dec 2026: lines that never reached the store (a crash before a queued write) show as a jump in the numbering
      if (Number.isInteger(rows[i].seq) && Number.isInteger(rows[i - 1].seq) && rows[i].seq !== rows[i - 1].seq + 1) gaps += 1;
    }
    // the newest line's own hash is checked too (the loop above checks each line against the one before it)
    if (rows.length) {
      const { prev, hash, ...entry } = rows[rows.length - 1];
      if (typeof hash === "string" && hash && sha(String(prev || "") + JSON.stringify(entry)) !== hash) ok = false;
    }
    return { intact: ok, gaps, rows: rows.reverse() };
  }

  /* ================================================================================================ chats */

  _newChat(/** @type {string} */ by) {
    const examples = this.docs
      .items(LEARN)
      .filter((x) => x.promoted)
      .map((x) => ({ message: x.message, meant: x.meant }));
    const now = new Date(this.now()).toISOString();
    /** @type {Chat} */ const chat = { id: `t${id8()}`, by, startedAt: now, updatedAt: now, title: "", system: systemPrompt(examples), transcript: [], messages: [], v: VERSION };
    this._chats.set(chat.id, chat);
    return chat;
  }

  _saveChat(/** @type {Chat} */ chat) {
    chat.updatedAt = new Date(this.now()).toISOString();
    this.docs.putItems(CHATS, [chat]);
  }

  _saveCard(/** @type {Card} */ card) {
    this._cards.set(card.id, card);
    this.docs.putItems(CARDS, [card]);
  }

  _track(/** @type {Leg} */ leg, /** @type {Card} */ card) {
    for (const id of [leg.orderId, ...stopsOf(leg).map((s) => s.orderId)]) {
      if (!id) continue;
      const list = this._legsByOrder.get(id) || [];
      if (!list.some((/** @type {{ cardId: string, n: number }} */ x) => x.cardId === card.id && x.n === leg.n)) list.push({ cardId: card.id, n: leg.n });
      this._legsByOrder.set(id, list);
    }
  }

  chats(/** @type {string} */ by) {
    return [...this._chats.values()]
      .filter((c) => !by || c.by === by)
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      .slice(0, 50)
      .map((c) => ({ id: c.id, title: c.title || "New chat", startedAt: c.startedAt, updatedAt: c.updatedAt, messages: c.messages.length }));
  }

  /** A card as a page sees it (the model's raw call is kept out). */
  cardView(/** @type {Card | undefined} */ card) {
    if (!card) return null;
    const { calls, ...rest } = card;
    return clone(rest);
  }

  chatView(/** @type {Chat} */ chat) {
    if (!chat) return null;
    return {
      id: chat.id,
      title: chat.title || "New chat",
      startedAt: chat.startedAt,
      updatedAt: chat.updatedAt,
      messages: chat.messages.map((/** @type {Shape3} */ m) => ({ ...clone(m), cards: (m.cards || []).map((/** @type {string} */ id) => this.cardView(this._cards.get(id))).filter(Boolean) })),
    };
  }

  chat(/** @type {string} */ id, /** @type {string} */ by) {
    const c = this._chats.get(String(id || ""));
    if (!c || (by && c.by !== by)) throw new ChatTradeError("There is no such chat.", "not_found", 404);
    return this.chatView(c);
  }

  newChat(/** @type {string} */ by) {
    const c = this._newChat(by);
    this._saveChat(c);
    this.publish();
    return this.chatView(c);
  }

  _say(/** @type {Chat} */ chat, /** @type {string} */ role, /** @type {string} */ text, /** @type {Shape3} */ extra = {}) {
    const m = { id: `m${id8()}`, at: new Date(this.now()).toISOString(), role, text: String(text || ""), ...extra };
    chat.messages.push(m);
    return m;
  }

  _latestChat(/** @type {string} */ by) {
    return [...this._chats.values()].filter((c) => !by || c.by === by).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0] || null;
  }

  /* ================================================================================================ status */

  /** @returns {ModelStateResult} */
  _modelState() {
    const s = this.settings();
    try {
      const c = this._toolClient({ provider: s.provider, model: s.model });
      const recent = this._health.fails.filter((t) => this.now() - t < 5 * 60000);
      return { ready: true, provider: c.spec.providerId, providerName: c.spec.name, model: c.spec.model, down: recent.length >= 2, lastError: recent.length ? this._health.lastError : "" };
    } catch (err) {
      return { ready: false, reason: err && err.message ? err.message : "The model is not set up." };
    }
  }

  status() {
    const s = this.settings();
    const clock = this.clock();
    const mode = this.mode();
    /** @type {{ enabled: boolean, connected: boolean, streaming?: boolean }} */ let trading = { enabled: false, connected: false };
    try {
      const t = this.trading.status();
      trading = { enabled: t.enabled, connected: t.connected, streaming: t.streaming };
    } catch (_) {
      /* shown as off */
    }
    const eod = this._st.eod && this._st.eod.day === clock.date ? this._st.eod : null;
    const mis = this.master._mis ? { day: this.master._mis.day, count: this.master._mis.count } : null;
    return {
      version: VERSION,
      now: this.now(), // the engine's own clock: a card's countdown on the page runs on it, not on the device's clock
      mode,
      simulated: mode !== "live",
      trading,
      guardian: this._rgMode(),
      clock,
      locked: this._locked() ? this._st.lock : null,
      settings: s,
      model: this._modelState(),
      eod: { warned: Boolean(eod && eod.warned), done: Boolean(eod && eod.done), skipped: Boolean(eod && eod.skipped), auto: s.autoSquareOff, warnAt: clock.warn.clock, squareOffAt: clock.ourSquareOff.clock },
      mis,
      aliases: this._st.aliases,
      panel: PANEL,
      waiting: [...this._cards.values()].filter((c) => c.status === "waiting" && Date.parse(c.expiresAt) > this.now()).length,
    };
  }

  /* ================================================================================================ one message */

  /**
   * The owner's typed message. The ONLY way a turn starts.
   * Returns { chat, reply }
   */
  async message(/** @type {{ chatId?: string, text?: string, context?: unknown[], action?: string, calls?: { tool: string, input: Input2 }[], notes?: string[], doubt?: string }} */ { chatId = "", text = "", context = [], action = "", calls, notes = [], doubt = "" } = {}, /** @type {string} */ by = "") {
    const pressed = Object.prototype.hasOwnProperty.call(QUICK_ACTIONS, String(action || "")) ? QUICK_ACTIONS[action] : null;
    if (action && !pressed) throw new ChatTradeError("There is no such button.");
    const words = pressed ? pressed.words : String(text || "").trim();
    if (!words) throw new ChatTradeError("Type an instruction or a question.");
    if (words.length > MAX_TEXT) throw new ChatTradeError(`Keep a message under ${MAX_TEXT} characters.`);
    let chat = chatId ? this._chats.get(String(chatId)) : null;
    if (chatId && (!chat || chat.by !== by)) throw new ChatTradeError("There is no such chat.", "not_found", 404);
    if (chat && chat.transcript.length > MAX_TRANSCRIPT) {
      this._say(chat, "server", "This conversation is long, so it is closed here; the next message starts a new one.");
      this._saveChat(chat);
      chat = null;
    }
    // a pressed button, and words the rules have read, never wait behind a sentence the model is still reading: they get a chat of their own
    const ready = pressed ? [pressed] : calls;
    if (!chat || (ready && this._busy.has(chat.id))) chat = this._newChat(by);
    if (this._busy.has(chat.id)) throw new ChatTradeError("Still answering the previous message.", "busy", 409);
    this._busy.add(chat.id);
    const mode = this.mode();
    const simulated = mode !== "live";
    try {
      const prevAsk = [...chat.messages].reverse().find((m) => m.role !== "owner");
      const ownerMsg = this._say(chat, "owner", words);
      if (!chat.title) chat.title = words.slice(0, 60);
      this._audit(pressed ? "button" : "message", { chatId: chat.id, messageId: ownerMsg.id, text: words, mode }, by);
      if (ready) return await this._pressed(chat, ready, { words, notes, doubt }, mode, by);

      let client;
      try {
        const s = this.settings();
        client = this._toolClient({ provider: s.provider, model: s.model, timeoutMs: s.modelTimeoutSec * 1000 });
      } catch (err) {
        const reply = this._say(chat, "server", `Chat ordering is unavailable: ${err.message} Nothing was prepared. Use the manual order panel meanwhile.`, { error: "model_unavailable", link: PANEL });
        this._audit("model_unavailable", { chatId: chat.id, error: err.message }, by);
        this._saveChat(chat);
        this.publish();
        return { chat: this.chatView(chat), reply };
      }

      const s = this.settings();
      const facts = { clock: this.clock(), mode, locked: this._locked(), defaults: { entryType: s.entryType, exitType: s.exitType }, aliases: this._st.aliases.filter((/** @type {Alias} */ a) => a.kind === "stock"), sizes: this._st.aliases.filter((/** @type {Alias} */ a) => a.kind === "size"), context: (Array.isArray(context) ? context : []).map((x) => String(x || "").toUpperCase().replace(/[^A-Z0-9&_.-]/g, "").slice(0, 24)).filter(Boolean).slice(0, 5) };
      /** @type {Card[]} */ const cards = [];
      const handlers = {
        read: (/** @type {string} */ name, /** @type {Input} */ input) => this._read(name, input, mode),
        link: (/** @type {Input} */ input) => C.screenLink(input),
        write: async (/** @type {string} */ name, /** @type {Input} */ input) => {
          const res = await this._prepare(name, input, mode);
          if (res.type === "card") {
            res.card.chatId = chat.id;
            res.card.message = words;
            res.card.by = by;
            cards.push(res.card);
            this._saveCard(res.card);
          }
          return res;
        },
      };
      let out;
      try {
        out = await runTurn({ client, chat, message: words, facts, handlers, opts: { effort: s.effort, roundMs: s.modelTimeoutSec * 1000, totalMs: Math.max(60000, s.modelTimeoutSec * 3000), log: (/** @type {any} */ e) => this._audit(`turn:${e.kind}`, { chatId: chat.id, ...e }, by) } });
        this._health.lastOk = this.now();
        this._health.fails = [];
      } catch (err) {
        // nothing was prepared; cards made in a round that then failed are withdrawn with it
        for (const c of cards) {
          c.status = "withdrawn";
          this._saveCard(c);
        }
        const off = Boolean(err && err.code === "ai_off"); // the owner's AI switch (ai/master.js): not a failure of the model
        if (!off) this._health.fails.push(this.now());
        this._health.lastError = err && err.message ? err.message : String(err);
        const why = err instanceof TurnError ? err.message : err && err.message ? err.message : "The model failed.";
        const reply = this._say(chat, "server", off ? "The AI is switched off, so typed orders are not read and nothing was prepared. Turn it on with the AI switch on the AI page, or use the manual order panel: buttons, stops and exits need no AI." : `The model did not answer (${why}). Chat ordering is paused for this message and nothing was prepared; it never guesses on its own. Try again in a moment, or use the manual order panel.`, { error: (err && err.code) || "model_failed", link: PANEL });
        this._audit("model_failed", { chatId: chat.id, error: why, code: (err && err.code) || "" }, by);
        this._saveChat(chat);
        this.publish();
        return { chat: this.chatView(chat), reply };
      }

      // several orders from one message: each is fully confirmed
      if (out.cards.length > 1) {
        for (const c of out.cards) {
          if (c.confirm !== "full") {
            c.confirm = "full";
            c.confirmWhy = [...(c.confirmWhy || []), "one message asked for several orders"];
          }
          this._saveCard(c);
        }
      }
      const reply = this._say(chat, "assistant", out.text, {
        cards: out.cards.map((c) => c.id),
        question: out.question,
        decline: out.decline,
        offer: out.offer,
        ...(out.links && out.links.length ? { links: out.links } : {}),
        ...(out.handoff ? { handoff: out.handoff } : {}),
        // a turn that only changes a control, opens a screen or hands over is not an order: it is not labelled SIMULATED
        simulated: simulated && !out.handoff && !(out.cards.length && out.cards.every((c) => c.kind === "control")),
        model: out.model,
        ms: out.ms,
      });
      // learning: an answered question that ended in a card is kept as a candidate example
      if (prevAsk && prevAsk.question && out.cards.length === 1 && out.cards[0].kind !== "control") {
        const before = [...chat.messages].reverse().find((m) => m.role === "owner" && m.id !== ownerMsg.id);
        if (before) this._candidate({ message: `${before.text} → asked "${prevAsk.question.text}" → "${words}"`, meant: out.cards[0].title, source: "answered" }, by);
      }
      this._audit("reply", { chatId: chat.id, text: out.text, cards: out.cards.map((c) => ({ id: c.id, title: c.title, confirm: c.confirm })), question: out.question, decline: out.decline, handoff: out.handoff || null, links: out.links || [], rounds: out.rounds, ms: out.ms, model: out.model, usage: out.usage }, by);
      this._saveChat(chat);
      this.publish();
      return { chat: this.chatView(chat), reply: { ...clone(reply), cards: out.cards.map((c) => this.cardView(c)) } };
    } finally {
      this._busy.delete(chat.id);
    }
  }

  /**
   * 1 Jan 2027: a button of the order desk (exit every position, cancel every waiting order). No words are read and no model is
   * asked, so it works at once, and also when the model is down. The same checks make the same card, and nothing is sent before
   * the owner's Confirm on it. 2 Jan 2027: words that TradeAI's rules have read (brain/orders.js) come the same way, with the AI off too;
   * several orders in one message are several cards, each fully confirmed, and the first that cannot be prepared is said.
   */
  async _pressed(/** @type {Chat} */ chat, /** @type {{ tool: string, input: Input2 }[]} */ calls, /** @type {{ words: string, notes: string[], doubt: string }} */ { words, notes, doubt }, /** @type {string} */ mode, /** @type {string} */ by) {
    /** @type {Card[]} */ const cards = [];
    /** @type {Exclude<Prepared, { type: "card" }> | null} */ let other = null;
    for (const { tool, input } of calls.slice(0, 6)) {
      const res = await this._prepare(tool, clone(input), mode);
      if (res.type !== "card") {
        other = other || res;
        continue;
      }
      Object.assign(res.card, { chatId: chat.id, message: words, by });
      const why = calls.length > 1 ? "one message asked for several orders" : doubt;
      if (why && res.card.confirm !== "full") Object.assign(res.card, { confirm: "full", confirmWhy: [...(res.card.confirmWhy || []), why] });
      this._saveCard(res.card);
      cards.push(res.card);
    }
    const said = [other ? other.text : "", ...(cards.length ? notes : [])].filter(Boolean).join(" ");
    const control = cards.length > 0 && cards.every((c) => c.kind === "control");
    const reply = this._say(chat, "assistant", said, {
      ...(cards.length ? { cards: cards.map((c) => c.id) } : {}),
      ...(other && other.type === "question" && !cards.length ? { question: { about: other.about, text: other.text, options: other.options, from: "server" } } : {}),
      simulated: mode !== "live" && !control,
    });
    this._audit("button_reply", { chatId: chat.id, result: other ? other.type : "card", code: (other && other.code) || "", text: said || (cards[0] ? cards[0].title : ""), cardId: cards.map((c) => c.id).join(",") }, by);
    this._saveChat(chat);
    this.publish();
    return { chat: this.chatView(chat), reply: { ...clone(reply), cards: cards.map((c) => this.cardView(c)) } };
  }

  /* ================================================================================================ the read tools */

  /** What the model reads. @returns {Promise<Record<string, unknown>>} */
  async _read(/** @type {string} */ name, /** @type {Input} */ input, /** @type {string} */ mode) {
    const book = this._book(mode);
    const sim = mode !== "live" ? { simulated: true } : {};
    if (name === "search_instrument") {
      const r = await this.master.search(String(input.query || ""), { aliases: this._st.aliases.filter((/** @type {Alias} */ a) => a.kind === "stock") });
      return { ...sim, matches: r.matches, notTradableHere: r.notTradable, intradayList: r.mis ? `Zerodha's list of ${r.mis.day}${r.mis.stale ? " (today's could not be read)" : ""}` : "not available: no new intraday position can be opened" };
    }
    if (name === "get_quote") {
      const r = await this.master.resolve(String(input.symbol || ""));
      const sym = r.entry ? r.entry.s : String(input.symbol || "").toUpperCase();
      if (!r.entry) return { error: r.message, nearest: (r.candidates || []).map((c) => c.symbol) };
      const q = await this._quote(sym);
      if (!q) return { symbol: sym, error: "No live price just now." };
      const bid = q.depth && q.depth.b && q.depth.b[0] ? q.depth.b[0][0] : null;
      const ask = q.depth && q.depth.a && q.depth.a[0] ? q.depth.a[0][0] : null;
      return { symbol: sym, name: r.entry.n, last: q.last, bid, ask, changePct: Number.isFinite(q.changePct) ? Math.round(q.changePct * 100) / 100 : null, lowerCircuit: q.lowerCircuit || null, upperCircuit: q.upperCircuit || null, tick: r.entry.z || null, intradayLeverage: r.entry.lev, tradableIntraday: r.ok, ...(r.ok ? {} : { why: r.entry.why }) };
    }
    if (name === "get_positions") {
      const pos = (await book.positions()).filter((/** @type {Shape5} */ p) => p.exchange === V.EXCHANGE && p.product === V.PRODUCT);
      const open = pos.filter((/** @type {Shape5} */ p) => p.quantity !== 0);
      return { ...sim, open: open.map((/** @type {Shape5} */ p) => ({ symbol: p.symbol, side: p.quantity > 0 ? "long" : "short", quantity: Math.abs(p.quantity), average: p.average, last: p.last, unrealisedPnl: Math.round(V.unrealised(p) * 100) / 100, pnl: p.pnl })), closedToday: pos.filter((/** @type {Shape5} */ p) => p.quantity === 0).map((p) => ({ symbol: p.symbol, pnl: p.pnl })), dayPnl: Math.round(pos.reduce((/** @type {number} */ a, /** @type {Shape5} */ p) => a + (Number(p.pnl) || 0), 0) * 100) / 100, note: "NSE intraday (MIS) positions only." };
    }
    if (name === "get_orders") {
      const all = (await book.orders()).filter((/** @type {Shape6} */ o) => o.exchange === V.EXCHANGE && o.product === V.PRODUCT);
      const list = input.which === "pending" ? all.filter((o) => V.PENDING.has(String(o.status))) : all;
      return { ...sim, orders: list.slice(-40).map((/** @type {Shape6} */ o) => ({ id: o.id, status: o.status, side: o.side, symbol: o.symbol, type: o.type, quantity: o.quantity, filled: o.filled, price: o.price || null, trigger: o.trigger || null, average: o.average || null, zerodhaMessage: o.message || "", owner: V.RG_TAG.test(String(o.tag || "")) ? "Risk Guardian (not changeable from chat)" : /^CT/.test(String(o.tag || "")) ? "chat" : "desk or Kite", time: o.placedAt })) };
    }
    if (name === "get_margins") {
      const f = await book.funds();
      /** @type {Partial<NonNullable<typeof f.equity>>} */ const e = f.equity || {};
      return { ...sim, availableForIntraday: e.net, used: e.used || null, note: "Equity segment, as Zerodha reports it." };
    }
    if (name === "get_session") {
      const c = this.clock();
      return { now: c.nowClock, date: c.date, phase: c.phase, summary: c.message, newEntriesUntil: c.entryCutoff.clock, warningAt: c.warn.clock, squareOffHereAt: c.ourSquareOff.clock, zerodhaSquareOffAt: c.zerodhaSquareOff.clock, minutesToZerodhaSquareOff: c.tradingDay ? Math.max(0, Math.round((c.zerodhaSquareOff.at - this.now()) / 60000)) : null, autoSquareOffHere: this.settings().autoSquareOff };
    }
    if (name === "get_protection") return this._protection(mode);
    if (name === "get_levels") {
      const r = await this.master.resolve(String(input.symbol || ""));
      if (!r.entry) return { error: r.message, nearest: (r.candidates || []).map((c) => c.symbol) };
      const desk = this.ai && this.ai.tradeai ? this.ai.tradeai.desk : null;
      if (!desk || typeof desk.levels !== "function") return { symbol: r.entry.s, error: "The desk's level map is not available just now." };
      let map = null;
      try {
        map = await desk.levels(r.entry.s);
      } catch (err) {
        return { symbol: r.entry.s, error: `The level map could not be read (${err && err.message ? err.message : err}).` };
      }
      if (!map) return { symbol: r.entry.s, error: "No live price for this stock just now, so no levels." };
      return { symbol: r.entry.s, last: map.last, minutesToSquareOff: map.minutesToSquareOff, above: (map.above || []).slice(0, 5), below: (map.below || []).slice(0, 5), tick: r.entry.z || null, note: "The desk's own levels, as the Desk screen shows them: readings, not instructions. Offer them; the trader chooses the price." };
    }
    return { error: "unknown tool" };
  }

  /** 11 Dec 2026: how the open positions are protected, and how the switches stand (the get_protection tool). */
  async _protection(/** @type {string} */ mode) {
    /** @type {Partial<ReturnType<TradingService["status"]>>} */ let t = { enabled: false, connected: false };
    try {
      t = this.trading.status();
    } catch (_) {
      /* shown as off */
    }
    let g = null;
    try {
      g = this.riskGuardian ? this.riskGuardian.state() : null;
    } catch (_) {
      g = null;
    }
    /** @type {Out} */ const out = {
      tradingSwitch: t.enabled ? "ON" : "OFF",
      switchLastChangedBy: t.changedBy || null,
      automaticSchedule: t.auto ? (t.auto.enabled ? t.auto.words : "off") : null,
      zerodhaConnected: Boolean(t.connected),
      chatOrders: mode === "live" ? "LIVE: a confirmed card goes to Zerodha" : "SIMULATED: the Trading switch is OFF, so cards fill on a paper book",
      killSwitchLocked: this._locked(),
      riskGuardian: g
        ? { mode: g.mode, meaning: g.mode === "live" ? "it places and trails a real stop for every position by itself" : g.mode === "trail" ? "it places and trails a real stop for every open intraday position by itself, also one opened in Kite" : g.mode === "paper" ? "it works each stop out and records it; nothing rests at Zerodha" : "off: nothing is trailed", changedOn: "Controls on the home page (/vdesk), by the owner (not from chat)" }
        : { mode: "not available" },
      positions: [],
      unprotected: [],
    };
    try {
      const book = this._book(mode);
      const [positions, orders] = await Promise.all([book.positions(), book.orders()]);
      const pend = V.pendingMis(orders);
      for (const p of V.misPositions(positions)) {
        const qty = Math.abs(p.quantity);
        const closing = p.quantity > 0 ? "SELL" : "BUY";
        const stops = pend.filter((o) => o.symbol === p.symbol && o.side === closing && (o.type === "SL" || o.type === "SL-M"));
        const covered = Math.min(qty, stops.reduce((a, o) => a + Math.max(0, Number(o.quantity) - Number(o.filled || 0)), 0));
        const tr = g ? (g.positions || []).find((x) => x.symbol === p.symbol && x.exchange === V.EXCHANGE) : null;
        const byGuardian = Boolean(tr && g && (g.mode === "live" || g.mode === "trail") && tr.protected);
        out.positions.push({
          symbol: p.symbol,
          side: p.quantity > 0 ? "long" : "short",
          quantity: qty,
          average: p.average,
          last: p.last,
          stopOrdersWaiting: stops.map((o) => ({ id: o.id, type: o.type, trigger: o.trigger || null, quantity: o.quantity, byRiskGuardian: V.RG_TAG.test(String(o.tag || "")) })),
          sharesCoveredByStops: covered,
          guardian: tr ? { stop: tr.stop, stage: tr.stage, distanceRupees: tr.distance ? tr.distance.rs : null, restsAtZerodha: byGuardian } : null,
          protected: covered >= qty || byGuardian,
        });
        if (!(covered >= qty || byGuardian)) out.unprotected.push(p.symbol);
      }
    } catch (err) {
      out.error = `The ${mode === "live" ? "Zerodha" : "paper"} account could not be read (${err && err.message ? err.message : err}).`;
    }
    if (mode !== "live") out.simulated = true;
    return out;
  }

  /* ================================================================================================ the desk's controls (11 Dec 2026) */

  /** What a control is checked against, read now. @returns {Promise<ControlFacts>} */
  async _controlFacts(/** @type {string} */ name, /** @type {Input} */ input, /** @type {string} */ mode) {
    const s = this.settings();
    /** @type {ControlFacts} */ const f = { now: this.now(), settings: s, clock: this.clock(), mode };
    try {
      f.trading = this.trading.status();
    } catch (_) {
      f.trading = { enabled: false, connected: false };
    }
    try {
      f.guardian = this.riskGuardian ? this.riskGuardian.state() : null;
    } catch (_) {
      f.guardian = null;
    }
    if (name === "set_trading_switch" && f.trading.enabled) {
      // turning it OFF: what is open and waiting at Zerodha is named on the card
      try {
        const book = this._liveBook();
        const [positions, orders] = await Promise.all([book.positions(), book.orders()]);
        f.positions = V.misPositions(positions);
        f.pending = V.pendingMis(orders);
      } catch (_) {
        f.positions = [];
        f.pending = [];
        f.unread = true;
      }
    }
    const sym = input && typeof input.symbol === "string" ? input.symbol : "";
    if (sym) {
      f.resolved = await this.master.resolve(sym);
      if (name === "set_price_alert" && f.resolved.entry) f.quote = await this._quote(f.resolved.entry.s);
    }
    const rg = this.riskGuardian;
    if (name === "set_trailing_stop" && f.guardian && rg) {
      const rs = rg.settings();
      const symbols = f.resolved && f.resolved.entry ? [f.resolved.entry.s] : (f.guardian.positions || []).map((/** @type {{ symbol: string }} */ p) => p.symbol);
      f.baseMult = {};
      f.ownMult = {};
      for (const x of symbols) {
        const own = (rs.symbols || {})[x] || {};
        f.ownMult[x] = Number.isFinite(own.mult) ? own.mult : null;
        let cal = null;
        try {
          cal = rg.calibrationOf(x);
        } catch (_) {
          cal = null;
        }
        f.baseMult[x] = cal && cal.verdict && cal.verdict.accepted && cal.params && Number.isFinite(cal.params.mult) ? cal.params.mult : rs.trail.mult;
      }
    }
    if (name === "set_price_alert") {
      try {
        const a = /** @type {any} */ (this.market.alerts());
        f.alerts = Array.isArray(a) ? a : (a && a.alerts) || [];
      } catch (_) {
        f.alerts = [];
      }
    }
    if (name === "change_watchlist") {
      f.watchlist = this.market.watchlist();
      f.watchlistMax = 40;
      try {
        const l = typeof this.market.lists === "function" ? this.market.lists() : null;
        const act = l && l.lists ? l.lists.find((/** @type {ListsList} */ x) => x.id === l.active) : null;
        f.watchlistName = act && l && l.lists.length > 1 ? act.name : "";
      } catch (_) {
        f.watchlistName = "";
      }
    }
    if (name === "set_daily_goal") {
      f.goal = typeof this.trading._discipline === "function" ? this.trading._discipline() : {};
      f.marketOpen = Boolean(f.clock.exitsOpen);
      try {
        const st = f.trading.connected ? await this.trading.disciplineStatus() : null;
        f.capital = st && Number.isFinite(st.base) && Number(st.base) > 0 ? st.base : null;
      } catch (_) {
        f.capital = null;
      }
    }
    return f;
  }

  /** @returns {Promise<Prepared>} */
  async _prepareControl(/** @type {string} */ name, /** @type {Input} */ input, /** @type {string} */ mode) {
    let f;
    try {
      f = await this._controlFacts(name, input, mode);
    } catch (err) {
      return { type: "refusal", code: (err && err.code) || "no_facts", text: `That could not be checked just now (${err && err.message ? err.message : err}). Nothing was prepared.` };
    }
    if (f.unread && name === "set_trading_switch") return { type: "refusal", code: "no_account", text: "Your positions could not be read from Zerodha just now, so I cannot say what turning Trading OFF would leave open. Nothing was prepared: try again, or use the switch on Positions." };
    const res = C.prepareControl(name, input, f);
    if (res.type === "card") res.card.calls = [{ name, input: clone(input) }];
    return res;
  }

  /**
   * The rest of a press on a control card, in the account's queue: checked again on fresh facts, then the desk's own function.
   * @returns {Promise<{ card: CardSeen, refused?: string, replaced?: CardSeen }>}
   */
  async _confirmControl(/** @type {CardCard} */ card, /** @type {string} */ by) {
    const chat = this._chats.get(String(card.chatId || ""));
    const fail = (/** @type {string} */ text, /** @type {string} */ code) => {
      card.status = "failed";
      card.failure = text;
      this._saveCard(card);
      if (chat) {
        this._say(chat, "server", `Not done: ${text}`, { cardId: card.id });
        this._saveChat(chat);
      }
      this._audit("confirm_refused", { cardId: card.id, code, text }, by);
      this.publish();
      return { card: this.cardView(card), refused: text };
    };
    const call = (card.calls || [])[0];
    /** @type {Prepared} */ let fresh;
    try {
      fresh = call ? await this._prepareControl(call.name, call.input, this.mode()) : { type: "refusal", code: "no_call", text: "The card has nothing to check again." };
    } catch (err) {
      card.status = "waiting";
      throw err;
    }
    if (fresh.type !== "card") return fail(fresh.text || "It could not be checked again.", fresh.code || "refused");
    if (C.essence(fresh.card) !== C.essence(card)) {
      card.status = "replaced";
      card.replacedBy = fresh.card.id;
      Object.assign(fresh.card, { chatId: card.chatId, message: card.message, by: card.by, replaces: card.id, confirm: "full", confirmWhy: [...(fresh.card.confirmWhy || []), "things changed since the first card"] });
      this._saveCard(card);
      this._saveCard(fresh.card);
      if (chat) {
        this._say(chat, "server", "Things changed since the card was made, so nothing was done. Here is the card again, as it stands now.", { cards: [fresh.card.id] });
        this._saveChat(chat);
      }
      this._audit("confirm_replaced", { cardId: card.id, newCardId: fresh.card.id }, by);
      this.publish();
      return { card: this.cardView(card), replaced: this.cardView(fresh.card) };
    }
    card.status = "sending";
    card.confirmedAt = new Date(this.now()).toISOString();
    card.confirmedBy = by;
    this._saveCard(card);
    this._audit("confirm", { cardId: card.id, title: card.title, control: card.control }, by);
    let said;
    try {
      said = await this._doControl(card.control || { type: "" }, by);
    } catch (err) {
      return fail(err && err.message ? err.message : String(err), (err && err.code) || "failed");
    }
    card.status = "done";
    card.result = said;
    this._saveCard(card);
    if (chat) {
      this._say(chat, "server", said, { cardId: card.id, done: true });
      this._saveChat(chat);
    }
    this._audit("control_done", { cardId: card.id, control: card.control, text: said }, by);
    this.publish();
    return { card: this.cardView(card) };
  }

  /** The one place a control is carried out: each line calls the function the screen's own button calls. → what to say */
  async _doControl(/** @type {CardCardControl} */ c, /** @type {string} */ by) {
    const who = by || "chat";
    if (c.type === "switch") {
      this.trading.setSwitch(Boolean(c.on), who);
      return c.on ? "Trading is ON. An order card you confirm now goes to Zerodha." : "Trading is OFF. No order can leave the site; chat orders are SIMULATED until it is ON again.";
    }
    if (c.type === "trailing") {
      const rg = this.riskGuardian;
      if (!rg) throw new ChatTradeError("The Risk Guardian is not available.", "guardian_missing", 409);
      const cur = rg.settings().symbols || {};
      /** @type {Record<string, { mult?: number }>} */ const symbols = {};
      for (const [sym, mult] of Object.entries(c.set || {})) {
        const own = { ...(cur[sym] || {}) };
        if (mult === null) delete own.mult;
        else own.mult = mult;
        symbols[sym] = own; // an empty override is removed by the Guardian's own cleaner
      }
      rg.setSettings({ symbols }, who);
      const names = Object.keys(c.set || {});
      const mode = rg.settings().mode;
      return `${names.join(", ")}: the Risk Guardian now trails ${c.tightness === "standard" ? "at its own distance" : c.tightness}${mode === "paper" ? " (it is in PAPER: recorded, nothing rests at Zerodha)" : ""}. It takes effect from its next look.`;
    }
    if (c.type === "alert") {
      await this.market.addAlert({ symbol: String(c.symbol), price: Number(c.price), dir: String(c.dir) }, who);
      return `Alert set: you are told when ${c.symbol} is ${c.dir === "above" ? "at or above" : "at or below"} ₹${upTo2(Number(c.price))}.`;
    }
    if (c.type === "watchlist") {
      const list = this.market.watchlist();
      const symbol = String(c.symbol);
      const next = c.action === "add" ? (list.includes(symbol) ? list : [...list, symbol]) : list.filter((/** @type {string} */ x) => x !== symbol);
      this.market.setWatchlist(next);
      return c.action === "add" ? `${c.symbol} is on your watchlist.` : `${c.symbol} is off your watchlist.`;
    }
    if (c.type === "goal") {
      const next = this.trading.setDiscipline({ targetPct: c.targetPct, stopPct: c.stopPct }, who);
      return `The day's goal is set: target ${next.targetPct}% and stop ${next.stopPct}% of the morning's margin.`;
    }
    throw new ChatTradeError("Not a control this desk knows.", "unknown", 400);
  }

  /* ================================================================================================ preparing a card */

  /** @returns {Promise<Prepared>} */
  async _prepare(/** @type {string} */ name, /** @type {Input} */ input, /** @type {string} */ mode) {
    if (CONTROL_TOOLS.includes(name)) return this._prepareControl(name, input, mode);
    const book = this._book(mode);
    const s = this.settings();
    const clock = this.clock();
    let positions;
    let orders;
    try {
      [positions, orders] = await Promise.all([book.positions(), book.orders()]);
    } catch (err) {
      return { type: "refusal", code: (err && err.code) || "no_account", text: `The ${mode === "live" ? "Zerodha" : "paper"} account could not be read (${String((err && err.message) || err).replace(/\.$/, "")}). Nothing was prepared.${name === "square_off" || name === "cancel_orders" ? " Ask again now; if it stays like this, do it in Kite." : ""}` };
    }
    let symbol = null;
    if (name === "place_order") symbol = input.symbol;
    else if (name === "modify_order") {
      const o = orders.find((/** @type {Shape6} */ x) => x.id === String(input.order_id));
      symbol = o ? o.symbol : null;
    }
    // 6 Dec 2026 (the in-depth review): a leg whose answer was lost on the way may be at Zerodha. It is looked for in the book
    // just read; one still not found counts as an order waiting (an exit is never doubled behind it) and is named on any new card
    // for the same stock and side.
    this._matchUncertain(orders, mode);
    const unsure = this._uncertainLegs(mode);
    const rgLive = this._rgLive();
    // the stand-ins count as waiting for a new order and for a change (never doubled behind); a cancel or a square-off card is
    // made from what the book really holds (a stand-in has no id at Zerodha to cancel)
    const counted = unsure.length && (name === "place_order" || name === "modify_order");
    // rgUnmanaged: the Guardian is not Live, so an RG order at Zerodha is nobody's: a square-off card cancels it first, and one
    // such order may be cancelled from chat on its own card (validate.js)
    /** @type {CheckFacts} */ const f = { positions, orders: counted ? [...orders, ...unsure.map((/** @type {Shape7} */ u) => u.order)] : orders, clock, settings: s, mode, rgLive, rgUnmanaged: !rgLive, usualValue: this._usual(), now: this.now() };
    if (symbol) {
      f.resolved = await this.master.resolve(symbol);
      f.quote = await this._quote(f.resolved.entry ? f.resolved.entry.s : String(symbol).toUpperCase());
    }
    if (name === "square_off" && input.order_type === "LIMIT") f.entries = (await this.master.entries()).map;
    /** @type {Prepared} */ let res;
    if (name === "place_order") res = V.preparePlace(input, f);
    else if (name === "modify_order") res = V.prepareModify(input, f);
    else if (name === "cancel_orders") res = V.prepareCancel(input, f);
    else if (name === "square_off") res = V.prepareSquareOff(input, f);
    else return { type: "refusal", code: "unknown", text: "Not a write tool." };
    if (res.type !== "card") return res;
    if (this._locked() && res.card.kind === "entry") return { type: "refusal", code: "locked", text: "Chat ordering is locked by the kill switch until the next session: no new positions. Exits, changes and cancels still work." };
    // a change that makes an opening order larger is a new position too (6 Dec 2026)
    if (this._locked() && res.card.opens) return { type: "refusal", code: "locked", text: "Chat ordering is locked by the kill switch until the next session: an order that opens a position cannot be made larger. Exits, changes that do not add, and cancels still work." };
    for (const l of res.card.legs) {
      const same = unsure.filter((/** @type {Shape7} */ u) => u.leg.symbol === l.symbol && u.leg.side === l.side && (l.action === "place" || l.action === "exit"));
      if (same.length) res.card.flags.push({ level: "danger", text: `An earlier ${l.side} of ${l.symbol} (card ${same[0].card.id}, ${same[0].leg.quantity} shares) got no answer from Zerodha and may already be there; it is still being looked for in the order book. Check the order book before sending this one: it could double the position.` });
    }
    if (res.card.flags.some((/** @type {FinishCardFlag} */ x) => x.level === "danger") && res.card.confirm === "fast") {
      res.card.confirm = "full";
      res.card.confirmWhy = [...(res.card.confirmWhy || []), "it carries a warning"];
    }
    res = await this._money(res, mode, book);
    if (res.type === "card") {
      res.card.calls = [{ name, input: clone(input) }];
      await this._offerStop(res.card, rgLive);
    }
    return res;
  }

  /** 1 Jan 2027: an entry with no stop named says so before the press, with a stop to add in one press (the ticket's own figure). An offer. */
  async _offerStop(/** @type {FinishCard} */ card, /** @type {boolean} */ rgLive) {
    const leg = card.kind === "entry" && card.legs.length === 1 ? card.legs[0] : null;
    if (!leg || leg.stop || rgLive || !this.trading || typeof this.trading.stopHint !== "function") return;
    const px = Number(leg.price || leg.trigger || leg.last);
    try {
      const h = await this.trading.stopHint({ exchange: V.EXCHANGE, product: V.PRODUCT, symbol: leg.symbol, side: leg.side }, px);
      if (h && h.price > 0 && (leg.side === "BUY" ? h.price < px : h.price > px)) card.stopHint = { price: h.price, from: h.from, risk: Math.round(Math.abs(px - h.price) * leg.quantity * 100) / 100 };
    } catch (err) {
      this.log.warn(`[chattrade] no stop to offer for ${leg.symbol}: ${err && err.message ? err.message : err}`);
    }
  }

  /** Margin, the desk's limits and the Risk Guardian, for every leg that opens a position. Adds checks; may refuse. */
  /** @returns {Promise<Prepared>} */
  async _money(/** @type {import("../types/chat").CardAnswer} */ res, /** @type {string} */ mode, /** @type {LiveBookOut} */ book) {
    const card = res.card;
    const s = this.settings();
    /** @returns {Prepared} */ const refuse = (/** @type {string} */ code, /** @type {string} */ text) => ({ type: "refusal", code, text });
    for (const leg of card.legs) {
      if (leg.action !== "place" || !OPENING.has(leg.role)) {
        if (leg.action === "exit" || leg.action === "place") card.checks.push({ name: "Exit", ok: true, text: "Closes or reduces an open position: no new margin needed." });
        if (this._rgLive() && (leg.action === "exit" || leg.action === "place") && (leg.type === "SL" || leg.type === "SL-M")) card.flags.push({ level: "danger", text: `The Risk Guardian is Live and keeps its own stop on ${leg.symbol}; a second stop could fire after the first and open a reverse position.` });
        continue;
      }
      const lev = card.leverage || 5;
      if (mode === "live") {
        let pv;
        try {
          pv = await this.trading.preview({ [INTERNAL]: true, exchange: V.EXCHANGE, product: V.PRODUCT, symbol: leg.symbol, side: leg.side, type: leg.type, quantity: leg.quantity, price: leg.price === null ? undefined : leg.price, trigger: leg.trigger === null ? undefined : leg.trigger, variety: leg.variety, icebergLegs: leg.iceberg ? leg.iceberg.legs : undefined, refPrice: leg.last || undefined, stop: leg.stop && Number(leg.stop.trigger) > 0 ? leg.stop.trigger : undefined });
        } catch (err) {
          return refuse((err && err.code) || "preview_failed", `The order could not be checked with Zerodha: ${err && err.message ? err.message : err}`);
        }
        const failing = (pv.checks || []).filter((c) => !c.ok && c.id !== "switch");
        if (failing.length) return refuse("checks", failing.map((c) => c.text).join(" "));
        if (pv.margin !== null && pv.margin !== undefined) {
          card.margin = { needed: pv.margin, available: pv.available, source: "Zerodha's margin calculator", charges: pv.charges ? pv.charges.total : null };
        } else {
          const est = Math.round((Number(leg.value) / lev) * 100) / 100;
          if (!Number.isFinite(est) || !(est > 0)) return refuse("no_price", "The margin for this order could not be worked out (no usable price). Nothing was prepared."); // 6 Dec 2026
          if (pv.available !== null && pv.available !== undefined && est > pv.available) return refuse("margin", `Not enough margin: about ${rs(est)} needed (value ÷ ${lev}x leverage), ${rs(pv.available)} available.`);
          card.margin = { needed: est, available: pv.available, source: `estimate: value ÷ ${lev}x intraday leverage (Zerodha's calculator did not answer)` };
          if (pv.marginNote) card.notes.push(pv.marginNote);
        }
        card.checks.push({ name: "Margin", ok: true, text: card.margin.available !== null && card.margin.available !== undefined ? `${rs(card.margin.needed)} needed of ${rs(card.margin.available)} available.` : `${rs(card.margin.needed)} needed.` });
        card.checks.push({ name: "Desk limits", ok: true, text: "Inside your per-order limits and the risk guard." });
        card.advice = (pv.nudges || []).slice(0, 4);
      } else {
        /** @type {number | null} */ let avail = null;
        try {
          avail = (await book.funds()).equity?.net ?? null;
        } catch (_) {
          avail = null;
        }
        const need = Math.round((Number(leg.value) / lev) * 100) / 100;
        if (!Number.isFinite(need) || !(need > 0)) return refuse("no_price", "The margin for this order could not be worked out (no usable price). Nothing was prepared."); // 6 Dec 2026
        if (avail !== null && need > avail) return refuse("margin", `Not enough simulated margin: about ${rs(need)} needed, ${rs(avail)} available in the paper account.`);
        card.margin = { needed: need, available: avail, source: `simulated: value ÷ ${lev}x intraday leverage` };
        card.checks.push({ name: "Margin (simulated)", ok: true, text: avail === null ? `${rs(need)} needed.` : `${rs(need)} needed of ${rs(avail)} available.` });
      }
      if (this.riskGuardian && typeof this.riskGuardian.check === "function") {
        let rg = null;
        try {
          rg = await this.riskGuardian.check({ exchange: V.EXCHANGE, symbol: leg.symbol, side: leg.side, product: V.PRODUCT, quantity: leg.quantity, type: leg.type, price: leg.price, trigger: leg.trigger, refPrice: leg.last });
        } catch (err) {
          rg = { mode: this._rgMode(), ok: false, message: `The Risk Guardian could not check it (${err && err.message ? err.message : err}).` };
        }
        if (rg && rg.mode !== "off") {
          if (!rg.ok && !rg.reduces) {
            if (rg.mode === "live" && mode === "live") return refuse("guardian", `The Risk Guardian (Live) would refuse this order: ${rg.message}`);
            card.flags.push({ level: "warn", text: `The Risk Guardian (${rg.mode}) says this breaks a limit: ${rg.message}` });
          }
          card.checks.push({ name: "Risk Guardian", ok: Boolean(rg.ok || rg.reduces), text: rg.ok ? `Within the Guardian's limits (${rg.mode}).` : rg.message || "" });
        }
      }
    }
    // a warning added here makes the confirmation a full one
    if (card.confirm === "fast" && card.flags.some((x) => x.level === "warn" || x.level === "danger")) {
      card.confirm = "full";
      card.confirmWhy = [...(card.confirmWhy || []), "it carries a warning"];
    }
    if (card.confirm === "fast" && card.value > s.fastMax && card.kind === "entry") card.confirm = "full";
    return res;
  }

  /* ================================================================================================ the owner's press */

  /** @returns {Promise<{ card: CardSeen, repeated?: boolean, refused?: string, replaced?: CardSeen }>} */
  async confirm(/** @type {string} */ cardId, /** @type {{ ack?: boolean }} */ { ack = false } = {}, /** @type {string} */ by = "") {
    const card = this._cards.get(String(cardId || ""));
    if (!card || (card.by && by && card.by !== by)) throw new ChatTradeError("There is no such card.", "not_found", 404);
    if (["sending", "sent", "partly", "done", "failed"].includes(card.status) && card.confirmedAt) return { card: this.cardView(card), repeated: true };
    if (card.status !== "waiting") throw new ChatTradeError(`This card is ${card.status}; nothing was sent.`, "not_waiting", 409);
    if (Date.parse(card.expiresAt) < this.now()) {
      card.status = "expired";
      this._saveCard(card);
      this.publish();
      throw new ChatTradeError(`This card has expired (a card lasts ${this.settings().cardSeconds} seconds, because prices move). Nothing was sent: ask again.`, "expired", 410);
    }
    if (card.confirm === "full" && ack !== true) throw new ChatTradeError("Tick the box on the card to confirm what it will do.", "unacknowledged", 400);
    if (card.kind === "control") {
      card.status = "checking"; // a second press now finds it busy
      return this._withAccount(() => this._confirmControl(card, by));
    }
    const mode = this.mode();
    if ((mode !== "live") !== Boolean(card.simulated)) {
      card.status = "stale";
      this._saveCard(card);
      this.publish();
      throw new ChatTradeError(`The Trading switch changed since this card was made (it was ${card.simulated ? "SIMULATED" : "LIVE"}). Nothing was sent: ask again.`, "mode_changed", 409);
    }
    if (this._locked() && card.kind === "entry") throw new ChatTradeError("Chat ordering is locked by the kill switch until the next session.", "locked", 423);
    card.status = "checking"; // a second press now finds it busy
    // 6 Dec 2026 (the in-depth review): the re-check and the send run in the account's one queue. Two cards pressed at once (a
    // stop and a target for the same shares) each read "nothing waiting" and both went out; the kill switch could finish while a
    // press was between its re-check and its send. Now the second press re-checks after the first has sent, and the kill switch
    // and the end-of-day square-off wait for (or come before) a press, never in the middle of one.
    return this._withAccount(() => this._confirmQueued(card, mode, by));
  }

  /**
   * The rest of a press, in the account's queue: everything that may have changed while it waited is checked again.
   * @returns {Promise<{ card: CardSeen, refused?: string, replaced?: CardSeen }>}
   */
  async _confirmQueued(/** @type {FinishCard} */ card, /** @type {string} */ mode, /** @type {string} */ by) {
    if (card.status !== "checking") throw new ChatTradeError(`This card is ${card.status}; nothing was sent.`, "not_waiting", 409);
    if (Date.parse(card.expiresAt) < this.now()) {
      card.status = "expired";
      this._saveCard(card);
      this.publish();
      throw new ChatTradeError(`This card has expired (a card lasts ${this.settings().cardSeconds} seconds, because prices move). Nothing was sent: ask again.`, "expired", 410);
    }
    if ((this.mode() !== "live") !== Boolean(card.simulated)) {
      card.status = "stale";
      this._saveCard(card);
      this.publish();
      throw new ChatTradeError(`The Trading switch changed since this card was made (it was ${card.simulated ? "SIMULATED" : "LIVE"}). Nothing was sent: ask again.`, "mode_changed", 409);
    }
    if (this._locked() && (card.kind === "entry" || card.opens)) {
      card.status = "cancelled";
      card.failure = "The kill switch was pressed before this card was sent.";
      this._saveCard(card);
      this._audit("confirm_refused", { cardId: card.id, code: "locked", text: card.failure }, by);
      this.publish();
      throw new ChatTradeError("Chat ordering is locked by the kill switch until the next session. Nothing was sent.", "locked", 423);
    }
    /** @type {Prepared} */ let fresh;
    try {
      const call = (card.calls || [])[0];
      fresh = call ? await this._prepare(call.name, call.input, mode) : { type: "refusal", code: "no_call", text: "The card has nothing to check again." };
    } catch (err) {
      card.status = "waiting";
      throw err;
    }
    const chat = this._chats.get(String(card.chatId || ""));
    if (fresh.type !== "card") {
      card.status = "failed";
      card.failure = fresh.text;
      this._saveCard(card);
      if (chat) {
        this._say(chat, "server", `Not sent: ${fresh.text}`, { cardId: card.id });
        this._saveChat(chat);
      }
      this._audit("confirm_refused", { cardId: card.id, code: fresh.code, text: fresh.text }, by);
      this.publish();
      return { card: this.cardView(card), refused: fresh.text };
    }
    // 1 Jan 2027: the position closed between the card and the press (its stop fired). "Things changed, here is the card again" then
    // offered a card that OPENS a position the other way, to somebody pressing quickly to get out
    if (card.kind === "exit" && fresh.card.kind === "entry") {
      const text = `${card.legs[0].symbol} is closed already, so there was nothing left to exit. Nothing was sent.`;
      card.status = "failed";
      card.failure = text;
      this._saveCard(card);
      if (chat) {
        this._say(chat, "server", `Not sent: ${text}`, { cardId: card.id });
        this._saveChat(chat);
      }
      this._audit("confirm_refused", { cardId: card.id, code: "no_position", text }, by);
      this.publish();
      return { card: this.cardView(card), refused: text };
    }
    const moved = card.legs.some((l, i) => {
      const n = fresh.card.legs[i];
      return n && l.type === "MARKET" && Number(l.last) > 0 && Number(n.last) > 0 && Math.abs(Number(n.last) - Number(l.last)) / Number(l.last) > 0.01;
    });
    if (V.essence(fresh.card) !== V.essence(card) || moved) {
      card.status = "replaced";
      card.replacedBy = fresh.card.id;
      Object.assign(fresh.card, { chatId: card.chatId, message: card.message, by: card.by, replaces: card.id, confirm: "full", confirmWhy: [...(fresh.card.confirmWhy || []), "things changed since the first card"] });
      this._saveCard(card);
      this._saveCard(fresh.card);
      if (chat) {
        this._say(chat, "server", `Things changed since the card was made${moved ? " (the price moved more than 1%)" : ""}, so nothing was sent. Here is the card again, as it would go now.`, { cards: [fresh.card.id] });
        this._saveChat(chat);
      }
      this._audit("confirm_replaced", { cardId: card.id, newCardId: fresh.card.id }, by);
      this.publish();
      return { card: this.cardView(card), replaced: this.cardView(fresh.card) };
    }
    card.checks = fresh.card.checks;
    card.margin = fresh.card.margin || card.margin;
    card.status = "sending";
    card.confirmedAt = new Date(this.now()).toISOString();
    card.confirmedBy = by;
    this._saveCard(card);
    this._audit("confirm", { cardId: card.id, title: card.title, simulated: card.simulated, legs: card.legs.map((l) => ({ n: l.n, action: l.action, symbol: l.symbol, side: l.side, quantity: l.quantity, type: l.type, price: l.price, trigger: l.trigger, orderId: l.orderId || "" })) }, by);
    await this._execute(card, mode, by);
    return { card: this.cardView(card) };
  }

  /** Sends a confirmed card's legs in order. Never throws: each leg's outcome is written on it. */
  async _execute(/** @type {FinishCard} */ card, /** @type {string} */ mode, /** @type {string} */ by) {
    if (mode === "live") this._subscribe(); // a no-op once following; picks the stream up if the start could not
    const book = this._book(mode);
    /** @type {Set<string>} */ const skip = new Set(); // paper: a stock whose waiting order could not be withdrawn is not exited (it could be sold twice)
    this._executing.add(card.id);
    // 1 Jan 2027: a resting stop is withdrawn WITH the exit it makes way for (the trading service does it, and puts the stop back if the
    // exit is refused), not before it: a refused exit used to leave the shares open with their stop gone
    const guard = (/** @type {FinishCardLeg} */ l) => mode === "live" && l.action === "cancel" && l.guard === true;
    try {
      for (const leg of [...card.legs.filter((l) => !guard(l)), ...card.legs.filter(guard)]) {
        const ref = `${card.id}-${leg.n}`;
        if (guard(leg) && (await this._withdrawn(card, leg, book))) {
          this._saveCard(card);
          continue;
        }
        if (leg.action === "exit" && skip.has(leg.symbol)) {
          leg.ok = false;
          leg.error = "Not sent: a waiting order in this stock could not be cancelled first, and exiting anyway could close it twice. Check the order book.";
          this._saveCard(card);
          continue;
        }
        // 6 Dec 2026 (the in-depth review): the kill switch pressed while this card was being sent: no new position after it
        if (leg.action === "place" && OPENING.has(leg.role) && this._locked()) {
          leg.ok = false;
          leg.error = "Not sent: the kill switch was pressed while this card was being sent.";
          this._saveCard(card);
          continue;
        }
        leg.trying = true; // kept before the request: a restart in the middle knows this leg may have gone
        this._saveCard(card);
        try {
          let r;
          if (leg.action === "cancel") r = await book.cancel(/** @type {import("../types/chat").ModifyLeg} */ (leg), card, ref, by, true);
          else if (leg.action === "modify") r = await book.modify(/** @type {import("../types/chat").ModifyLeg} */ (leg), card, ref, by);
          else if (leg.action === "exit" && leg.type !== "SL" && leg.type !== "SL-M") r = await this._exitHeld(book, leg, card, ref, by);
          else r = await book.place(leg, card, ref, by, { reduceOnly: leg.action === "exit" }); // a stop-type exit only while it still closes
          leg.ok = true;
          if (!leg.orderId) leg.orderId = String((r && r.orderId) || "");
          if (!leg.status || leg.action === "cancel" || leg.action === "modify") leg.status = leg.action === "cancel" ? "CANCEL SENT" : leg.action === "modify" ? "CHANGE SENT" : "PLACED";
          this._track(leg, card);
        } catch (err) {
          let found = null;
          const placing = leg.action === "place" || leg.action === "exit";
          // an answer lost on the way: the order is looked for by its tag for a few seconds (6 Dec 2026: not just once)
          if (!definite(err) && placing) found = await this._findByTag(book, card, leg, { waits: this._tagWaits });
          if (found) {
            leg.ok = true;
            leg.orderId = String(found.id);
            // 6 Dec 2026: "PLACED", not the order's state as found: the read of the book below then carries the fill through
            // _onUpdate, so a stop given with the entry is placed (it never was when the found order had already filled)
            leg.status = "PLACED";
            leg.note = "The answer was lost on the way; the order was found in the order book by its tag.";
            this._track(leg, card);
          } else {
            leg.ok = false;
            leg.error = err && err.message ? err.message : String(err);
            if (!definite(err)) {
              leg.error += " The outcome is not certain: check the order book before trying again.";
              // 6 Dec 2026 (the in-depth review): such an order may be at Zerodha. It is marked UNCERTAIN, looked for by its tag for
              // two more minutes, counted as waiting by the checks, and named on any new card for the same stock and side —
              // the chat never says "Not sent" about it, so asking again does not double it.
              if (placing) {
                leg.uncertain = true;
                leg.status = "UNCERTAIN";
                leg.uncertainSince = new Date(this.now()).toISOString();
                leg.error += " Do NOT send it again: it may already be at Zerodha, and this card keeps looking for it in the order book by its tag.";
              }
            }
            if (err && err.code === "would_open") leg.error = `Not sent: ${leg.symbol} no longer holds what this order would close (the position changed), so it could have opened a position the other way.`;
            // live: the exit counts what is waiting and what is held itself, so an order that could not be withdrawn never holds it up
            if (leg.action === "cancel" && card.kind === "square_off" && mode !== "live") skip.add(leg.symbol);
          }
        }
        delete leg.trying;
        this._saveCard(card); // 6 Dec 2026: each leg's outcome is kept at once — a restart in the middle finds what was sent
      }
    } finally {
      this._executing.delete(card.id);
    }
    card.status = this._statusOf(card);
    card.uncertain = card.legs.some((l) => l.uncertain);
    card.sentAt = new Date(this.now()).toISOString();
    this._saveCard(card);
    this._audit("sent", { cardId: card.id, status: card.status, uncertain: card.uncertain, legs: card.legs.map((l) => ({ n: l.n, action: l.action, symbol: l.symbol, ok: l.ok, uncertain: Boolean(l.uncertain), orderId: l.orderId || "", error: l.error || "" })) }, by);
    const chat = this._chats.get(String(card.chatId || ""));
    if (chat) {
      const failed = card.legs.filter((l) => !l.ok && !l.uncertain);
      const unsure = card.legs.filter((l) => l.uncertain);
      const tag = card.simulated ? "SIMULATED: " : "";
      const unsureText = unsure.length ? `NOT CONFIRMED by Zerodha: ${unsure.map((l) => `${l.roleText || l.side} ${l.quantity} ${l.symbol}`).join("; ")} may or may not have reached it. Do NOT send ${unsure.length === 1 ? "it" : "them"} again: this card keeps looking in the order book by its tag and says here what it finds.` : "";
      let text;
      if (card.status === "failed") text = `${tag}${unsure.length ? unsureText : "Not sent."}${failed.length ? ` ${unsure.length ? "Not sent: " : ""}${failed.map((l) => `${l.symbol}: ${l.error}`).join(" ")}` : ""}`;
      else text = `${tag}Sent to ${card.simulated ? "the paper book" : "Zerodha"}: ${card.title}.${failed.length ? ` Not sent: ${failed.map((l) => `${l.symbol} (${l.error})`).join("; ")}.` : ""}${unsure.length ? ` ${unsureText}` : ""} Status updates follow here.`;
      this._say(chat, "server", text, { cardId: card.id, simulated: card.simulated, ...(unsure.length ? { error: "uncertain" } : {}) });
      this._saveChat(chat);
    }
    // an order can fill before its id is known here (its update arrives inside the very request that placed it): read the book
    // once now, then rely on the stream, with three more reads as a safety net
    await this.refresh(card.id).catch(() => {});
    this.publish();
    if (!this._manual) for (const ms of [1000, 3000, 8000]) {
      const t = setTimeout(() => this.refresh(card.id).catch(() => {}), ms);
      if (t.unref) t.unref();
    }
  }

  /**
   * A stop that goes with the exit (above), after the exit was tried: is it settled? It is when the book shows it gone, or when the exit
   * did not go and the stop is kept for that reason. Otherwise it is cancelled as any other order.
   */
  async _withdrawn(/** @type {FinishCard} */ card, /** @type {FinishCardLeg} */ leg, /** @type {LiveBookOut} */ book) {
    const exit = card.legs.find((l) => l.action === "exit" && l.symbol === leg.symbol);
    const list = await book.orders().catch(() => []);
    const o = list.find((/** @type {Waiting} */ x) => String(x.id) === String(leg.orderId));
    // the exit was refused, and the trading service put the stop back as a new order
    const back = exit && exit.ok !== true ? V.pendingMis(list).find((x) => x.symbol === leg.symbol && x.side === leg.side && /^SL/.test(String(x.type))) : null;
    if (o && back && String(o.status) === "CANCELLED") {
      leg.ok = false;
      leg.error = `The exit of ${leg.symbol} did not go, so its stop was put back (order ${back.id}).`;
      return true;
    }
    if (o && !V.PENDING.has(String(o.status))) {
      leg.ok = true;
      leg.status = String(o.status) === "CANCELLED" ? "CANCELLED" : `NOT CANCELLED: ${o.status}`;
      return true;
    }
    if (exit && exit.ok !== true) {
      leg.ok = false;
      leg.error = `Left in place: the exit of ${leg.symbol} did not go, so this stop still protects it.`;
      return true;
    }
    return false;
  }

  /** An exit; when fewer are held by now than the card says (its stop has just fired for some), it closes those that are left. */
  async _exitHeld(/** @type {LiveBookOut} */ book, /** @type {FinishCardLeg} */ leg, /** @type {FinishCard} */ card, /** @type {string} */ ref, /** @type {string} */ by) {
    try {
      return await book.exit(leg, card, ref, by);
    } catch (err) {
      if (!err || err.uncertain || !["invalid", "bad_quantity"].includes(err.code)) throw err;
      const p = V.misPositions(await book.positions()).find((x) => x.symbol === leg.symbol);
      const held = p && Math.sign(p.quantity) === (leg.side === "SELL" ? 1 : -1) ? Math.abs(p.quantity) : 0;
      if (!(held > 0 && held < leg.quantity)) throw err;
      const r = await book.exit({ ...leg, quantity: held }, card, `${ref}b`, by);
      leg.note = `${held} of ${leg.quantity} were still open, and those are closed.`;
      return r;
    }
  }

  _statusOf(/** @type {FinishCard} */ card) {
    const sent = card.legs.filter((l) => l.ok);
    return sent.length === card.legs.length ? "sent" : sent.length ? "partly" : "failed";
  }

  /** An order of this card in the book, matched by the card's tag, the stock, the side and the quantity, not yet claimed by a leg. */
  _tagMatch(/** @type {Waiting[]} */ orders, /** @type {FinishCard} */ card, /** @type {Want} */ want) {
    const known = new Set(card.legs.flatMap((l) => [l.orderId, ...stopsOf(l).map((s) => s.orderId)]).filter(Boolean));
    return (
      (orders || []).find(
        (o) =>
          o &&
          o.tag === card.tag &&
          o.symbol === want.symbol &&
          o.side === (want.action === "exit" && !want.side ? o.side : want.side) &&
          Number(o.quantity) === Number(want.quantity) &&
          (!want.stopType || o.type === want.stopType) &&
          !known.has(String(o.id))
      ) || null
    );
  }

  /**
   * An answer lost on the way: the order is looked for in the book by its tag. 6 Dec 2026 (the in-depth review): Zerodha's
   * book can lag a moment behind a write, so it is read several times (`waits`, milliseconds after the failure), not once.
   */
  async _findByTag(/** @type {LiveBookOut} */ book, /** @type {FinishCard} */ card, /** @type {Want} */ want, /** @type {{ waits?: number[] }} */ { waits = [0] } = {}) {
    const started = Date.now();
    for (const w of waits) {
      const delay = w - (Date.now() - started);
      if (delay > 0) await sleep(delay);
      try {
        const hit = this._tagMatch(await book.orders(), card, want);
        if (hit) return hit;
      } catch (_) {
        /* the book could not be read this time: the next look */
      }
    }
    return null;
  }

  _dayOf(/** @type {string} */ iso) {
    const t = Date.parse(iso || "");
    return Number.isFinite(t) ? new Date(t + 5.5 * 3600000).toISOString().slice(0, 10) : "";
  }

  /** A leg whose answer was lost, found in the book: it was sent after all. */
  _foundLater(/** @type {Card} */ card, /** @type {Leg} */ leg, /** @type {Waiting} */ o, /** @type {string} */ why) {
    leg.ok = true;
    leg.uncertain = false;
    delete leg.trying;
    leg.orderId = String(o.id);
    leg.status = "PLACED"; // the order's own state follows through _onUpdate below (a fill places the stop)
    leg.note = why;
    if (leg.error) leg.lostAnswer = leg.error;
    delete leg.error;
    this._track(leg, card);
    card.status = this._statusOf(card);
    card.uncertain = card.legs.some((/** @type {Leg} */ l) => l.uncertain);
    this._saveCard(card);
    this._audit("recovered", { cardId: card.id, n: leg.n, orderId: leg.orderId, status: o.status, how: why }, "");
    const chat = this._chats.get(String(card.chatId || ""));
    if (chat) {
      this._say(chat, "server", `${card.simulated ? "SIMULATED: " : ""}Found at ${card.simulated ? "the paper book" : "Zerodha"} by its tag: ${leg.roleText || leg.side} ${leg.quantity} ${leg.symbol} WAS sent (order ${leg.orderId}, ${o.status}). Do not send it again.`, { cardId: card.id, simulated: card.simulated });
      this._saveChat(chat);
    }
    this._onUpdate({ id: o.id, status: o.status, filled: o.filled, quantity: o.quantity, average: o.average, message: o.message, symbol: o.symbol, side: o.side }, card.simulated ? "paper" : "live");
  }

  /** Legs still UNCERTAIN, looked for in a book just read (no request of its own). */
  _matchUncertain(/** @type {Waiting[]} */ orders, /** @type {string} */ mode) {
    for (const card of this._cards.values()) {
      if (Boolean(card.simulated) !== (mode !== "live") || this._executing.has(card.id)) continue;
      for (const leg of card.legs || []) {
        if (!leg.uncertain) continue;
        const o = this._tagMatch(orders, card, leg);
        if (o) this._foundLater(card, leg, o, "The answer was lost on the way; the order was found later in the order book by its tag.");
      }
    }
  }

  /**
   * Legs still UNCERTAIN in this mode (younger than UNCERTAIN_MS), each with a stand-in for the order it may be: counted as
   * waiting by the checks of a new order, and named on a new card for the same stock and side.
   */
  _uncertainLegs(/** @type {string} */ mode) {
    const now = this.now();
    /** @type {Shape7[]} */ const out = [];
    for (const card of this._cards.values()) {
      if (Boolean(card.simulated) !== (mode !== "live")) continue;
      for (const leg of card.legs || []) {
        if (!leg.uncertain) continue;
        const since = Date.parse(leg.uncertainSince || card.sentAt || card.createdAt || "");
        if (!(now - since < UNCERTAIN_MS)) continue;
        const stopType = leg.type === "SL" || leg.type === "SL-M";
        out.push({ card, leg, order: { id: `uncertain-${card.id}-${leg.n}`, status: stopType ? "TRIGGER PENDING" : "OPEN", exchange: V.EXCHANGE, product: V.PRODUCT, variety: leg.variety || "regular", symbol: leg.symbol, side: leg.side, type: leg.type, quantity: leg.quantity, filled: 0, pending: leg.quantity, price: leg.price, trigger: leg.trigger, tag: String(card.tag || ""), uncertain: true } });
      }
    }
    return out;
  }

  /**
   * 6 Dec 2026 (the in-depth review): what a restart, a lost answer or a missed update left behind, put right. Runs soon after
   * the start and every 15 s (manual(): the test calls it).
   *   · a card left "sending" by a restart: each leg that may have gone is looked for by its tag; a leg never tried is "not
   *     sent"; nothing is sent again by itself (the owner's press was for that moment)
   *   · a leg UNCERTAIN: looked for by its tag for UNCERTAIN_MS, then taken as not sent, and the chat says so
   *   · orders still working: read again (the stream's safety net), so a fill while the server was down places the stop owed
   *   · a stop owed after a fill and never placed: placed now (if the position is still open, and nothing says otherwise)
   */
  async recover(/** @type {{ force?: boolean }} */ { force = false } = {}) {
    if (this._recovering) return null;
    this._recovering = true;
    const out = { resolved: 0, notSent: 0, refreshed: 0, stops: 0 };
    try {
      const today = this._day();
      if (this._prunedDay !== today) {
        try {
          this._prune();
        } catch (err) {
          this.log.error("[chattrade] old records could not be pruned:", err && err.message ? err.message : err);
        }
      }
      const first = !this._recoveredOnce;
      this._recoveredOnce = true;
      const look = force || first || this.now() - this._lastOpenLook >= OPEN_LOOK_MS;
      const cards = [...this._cards.values()].filter((c) => !this._executing.has(c.id) && this._dayOf(c.confirmedAt || c.createdAt) === today);
      /** @type {Map<string, Waiting[] | null>} */ const books = new Map();
      const ordersOf = async (/** @type {string} */ mode) => {
        if (!books.has(mode)) {
          try {
            books.set(mode, await this._book(mode).orders());
          } catch (_) {
            books.set(mode, null); // unreadable now: the next look
          }
        }
        return books.get(mode);
      };
      for (const card of cards) {
        const mode = card.simulated ? "paper" : "live";
        if (card.status === "checking" && Date.parse(card.expiresAt) < this.now()) {
          card.status = "expired"; // a press cut short by a restart before anything was sent
          this._saveCard(card);
          continue;
        }
        if (card.kind === "control") {
          // 11 Dec 2026: a control cut short by a restart is not repeated by itself; the card says so
          if (card.status === "sending") {
            card.status = "failed";
            card.failure = "The server restarted while this was being done. Look at how it stands now, and ask again if it is still wanted.";
            this._saveCard(card);
          }
          continue;
        }
        const halfSent = card.status === "sending";
        const unsure = (card.legs || []).filter((/** @type {Leg} */ l) => l.uncertain || stopsOf(l).some((s) => s.uncertain));
        if (!halfSent && !unsure.length) continue;
        const orders = await ordersOf(mode);
        if (!orders) continue;
        /** @type {string[]} */ const notes = [];
        for (const leg of card.legs || []) {
          const placing = leg.action === "place" || leg.action === "exit";
          if (halfSent && leg.ok === undefined && !leg.uncertain) {
            if (!leg.trying) {
              leg.ok = false;
              leg.error = "Not sent: the server restarted before this part was sent. Nothing is sent again by itself: ask again if it is still wanted.";
              notes.push(`${leg.symbol}: not sent (the server restarted first)`);
              out.notSent += 1;
              continue;
            }
            delete leg.trying;
            if (placing) {
              const o = this._tagMatch(orders, card, leg);
              if (o) {
                this._foundLater(card, leg, o, "The server restarted while this was being sent; the order was found in the order book by its tag.");
                out.resolved += 1;
                continue;
              }
              leg.ok = false;
              leg.uncertain = true;
              leg.status = "UNCERTAIN";
              leg.uncertainSince = new Date(this.now()).toISOString();
              leg.error = "The server restarted while this was being sent: the outcome is not certain. Do NOT send it again: this card keeps looking for it in the order book by its tag.";
              notes.push(`${leg.symbol}: NOT CONFIRMED (still looking for it by its tag)`);
              continue;
            }
            // a cancel or a change: what the order looks like now says whether it went
            const target = orders.find((o) => String(o.id) === String(leg.orderId));
            if (leg.action === "cancel" && target && String(target.status) === "CANCELLED") {
              leg.ok = true;
              leg.status = "CANCELLED";
              leg.note = "The server restarted while this was being sent; the order book shows it cancelled.";
            } else {
              leg.ok = false;
              leg.error = `The server restarted while this ${leg.action === "cancel" ? "cancel" : "change"} was being sent; the outcome is not certain${target ? ` (the order is now ${target.status})` : ""}. Check the order book.`;
              notes.push(`${leg.symbol}: the ${leg.action === "cancel" ? "cancel" : "change"} is not certain`);
            }
            continue;
          }
          if (leg.uncertain) {
            const o = this._tagMatch(orders, card, leg);
            if (o) {
              this._foundLater(card, leg, o, "The answer was lost on the way; the order was found later in the order book by its tag.");
              out.resolved += 1;
            } else if (this.now() - Date.parse(leg.uncertainSince || card.sentAt || card.createdAt || "") >= UNCERTAIN_MS) {
              leg.uncertain = false;
              leg.status = "NOT FOUND";
              leg.error = `Not found at ${card.simulated ? "the paper book" : "Zerodha"}: looked for by its tag for ${Math.round(UNCERTAIN_MS / 60000)} minutes after the answer was lost, so it was most likely not sent. Check the order book before asking again.`;
              notes.push(`${leg.symbol}: not found at ${card.simulated ? "the paper book" : "Zerodha"} after ${Math.round(UNCERTAIN_MS / 60000)} minutes, so most likely not sent`);
              out.notSent += 1;
            }
          }
          for (const st of stopsOf(leg).filter((x) => x.uncertain)) {
            const short = leg.role === "short" || leg.role === "add_short";
            const o = this._tagMatch(orders, card, { symbol: leg.symbol, side: short ? "BUY" : "SELL", quantity: st.quantity, stopType: "SL-M" });
            if (o) {
              st.uncertain = false;
              st.orderId = String(o.id);
              st.status = o.status;
              delete st.error;
              this._track(leg, card);
              notes.push(`${leg.symbol}: the stop-loss was found at ${card.simulated ? "the paper book" : "Zerodha"} by its tag (order ${o.id})`);
            } else if (this.now() - Date.parse(st.uncertainSince || "") >= UNCERTAIN_MS) {
              st.uncertain = false;
              st.error = "the stop-loss was not found in the order book after its answer was lost";
              notes.push(`${leg.symbol}: the stop-loss was NOT found at ${card.simulated ? "the paper book" : "Zerodha"}. The position may be unprotected: place a stop or exit`);
            }
          }
        }
        const was = card.status;
        if (halfSent || was === "failed" || was === "partly") card.status = this._statusOf(card);
        card.uncertain = card.legs.some((/** @type {Leg} */ l) => l.uncertain);
        if (halfSent && !card.sentAt) card.sentAt = new Date(this.now()).toISOString();
        this._saveCard(card);
        if (notes.length || was !== card.status) {
          this._audit("recovered", { cardId: card.id, was, status: card.status, notes }, "");
          const chat = this._chats.get(String(card.chatId || ""));
          if (chat && notes.length) {
            this._say(chat, "server", `${card.simulated ? "SIMULATED: " : ""}${halfSent ? "After a restart, " : ""}${card.title}: ${notes.join("; ")}.`, { cardId: card.id, simulated: card.simulated });
            this._saveChat(chat);
          }
        }
      }
      // orders still working, and stops owed after a fill
      if (look) this._lastOpenLook = this.now();
      for (const card of cards) {
        if (!card.confirmedAt) continue;
        const mode = card.simulated ? "paper" : "live";
        const working = (card.legs || []).some((/** @type {Leg} */ l) => (l.orderId && l.ok && !TERMINAL.has(String(l.status)) && l.action !== "cancel" && l.action !== "modify") || stopsOf(l).some((s) => s.orderId && !TERMINAL.has(String(s.status))));
        if (look && working) {
          const orders = await ordersOf(mode);
          if (orders) {
            const byId = new Map(orders.map((o) => [String(o.id), o]));
            for (const leg of card.legs) {
              for (const id of [leg.ok && leg.action !== "cancel" && leg.action !== "modify" ? leg.orderId : null, ...stopsOf(leg).map((s) => s.orderId)].filter(Boolean)) {
                const o = byId.get(String(id));
                if (o) this._onUpdate({ id: o.id, status: o.status, filled: o.filled, quantity: o.quantity, average: o.average, message: o.message, symbol: o.symbol, side: o.side }, mode);
              }
            }
            out.refreshed += 1;
          }
        }
        for (const leg of card.legs || []) {
          const filled = leg.action === "place" && OPENING.has(leg.role) && leg.ok && (leg.status === "COMPLETE" || (Number(leg.filled) > 0 && (leg.status === "CANCELLED" || !card.shot)));
          if (filled && this._stopOwed(leg, card)) {
            out.stops += 1;
            await this._placeStop(card, leg, Number(leg.filled) || leg.quantity);
          }
        }
      }
      if (out.resolved || out.notSent) this.publish();
      return out;
    } finally {
      this._recovering = false;
    }
  }

  /**
   * 6 Dec 2026 (the in-depth review): the record store and memory stay bounded. Cards older than KEEP_CARD_DAYS and chats not
   * touched for KEEP_CHAT_DAYS leave the store (the audit log keeps every step); memory keeps a week of cards and the newest
   * KEEP_CHATS chats; the provider's own copy of old answers (`raw`, the model's thinking) is dropped from chats not used today.
   */
  _prune() {
    const now = this.now();
    this._prunedDay = this._day();
    const before = (/** @type {number} */ days) => new Date(now - days * 86400000).toISOString();
    const cardCut = before(KEEP_CARD_DAYS);
    const chatCut = before(KEEP_CHAT_DAYS);
    if (typeof this.docs.removeItems === "function") {
      const oldCards = this.docs
        .items(CARDS)
        .filter((c) => c && c.createdAt && String(c.createdAt) < cardCut && !this._executing.has(c.id))
        .map((c) => c.id);
      if (oldCards.length) this.docs.removeItems(CARDS, oldCards);
      const oldChats = this.docs
        .items(CHATS)
        .filter((c) => c && (c.updatedAt || c.startedAt) && String(c.updatedAt || c.startedAt) < chatCut && !this._busy.has(c.id))
        .map((c) => c.id);
      if (oldChats.length) this.docs.removeItems(CHATS, oldChats);
    }
    const weekAgo = before(7);
    for (const [id, c] of this._cards) {
      if (c.createdAt && String(c.createdAt) < weekAgo && !this._executing.has(id) && !["waiting", "checking", "sending"].includes(c.status)) this._cards.delete(id);
    }
    const chats = [...this._chats.values()].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    for (const c of chats.slice(KEEP_CHATS)) if (!this._busy.has(c.id)) this._chats.delete(c.id);
    const dayAgo = before(1);
    for (const c of this._chats.values()) {
      if (this._busy.has(c.id) || !(String(c.updatedAt || "") < dayAgo)) continue;
      let changed = false;
      for (const e of c.transcript || []) {
        if (e && e.raw) {
          e.raw = null;
          changed = true;
        }
      }
      if (changed) this.docs.putItems(CHATS, [c]); // updatedAt is left as it was
    }
    this._legsByOrder = new Map();
    for (const c of this._cards.values()) for (const l of c.legs || []) this._track(l, c);
  }

  /** Read the order book again for a card's orders (the stream's safety net). */
  async refresh(/** @type {string} */ cardId) {
    const card = this._cards.get(String(cardId || ""));
    if (!card) return null;
    const book = this._book(card.simulated ? "paper" : "live");
    const orders = await book.orders();
    const byId = new Map(orders.map((/** @type {Waiting} */ o) => [o.id, o]));
    for (const leg of card.legs) {
      for (const id of [leg.orderId, ...stopsOf(leg).map((s) => s.orderId)]) {
        const o = id ? byId.get(id) : null;
        if (o) this._onUpdate({ id: o.id, status: o.status, filled: o.filled, quantity: o.quantity, average: o.average, message: o.message, symbol: o.symbol, side: o.side }, card.simulated ? "paper" : "live");
      }
    }
    return this.cardView(card);
  }

  /** An order changed (Zerodha's stream, the paper book, or a read of the book). */
  _onUpdate(/** @type {Shape2} */ u, /** @type {string} */ source) {
    if (!u || !u.id) return;
    this.circuit.soon(); // a position may have opened: its circuit limits are looked at on the next turn
    const hits = this._legsByOrder.get(String(u.id));
    if (!hits) return;
    for (const { cardId, n } of hits) {
      const card = this._cards.get(cardId);
      if (!card || Boolean(card.simulated) !== (source === "paper")) continue;
      const leg = card.legs.find((/** @type {Leg} */ l) => l.n === n);
      if (!leg) continue;
      const isStop = stopsOf(leg).find((s) => s.orderId === String(u.id)) || null;
      const target = isStop || leg;
      const before = target.status;
      const had = Number(target.filled) || 0;
      if (leg.action === "cancel" && !isStop) {
        if (u.status === "CANCELLED") target.status = "CANCELLED";
        else if (TERMINAL.has(String(u.status))) target.status = `NOT CANCELLED: ${u.status}`;
      } else if (leg.action === "modify" && !isStop) {
        target.status = u.status === "OPEN" || u.status === "TRIGGER PENDING" ? "CHANGED" : u.status;
      } else {
        target.status = u.status;
        target.filled = Number(u.filled) || 0;
        target.average = Number(u.average) || 0;
        if (u.message) target.message = String(u.message).slice(0, 300);
      }
      // 1 Jan 2027: the shares that have filled so far get their stop at once. It used to wait for the whole order, so a limit filled in
      // part, or a large market order in a thin stock, stood open with no stop. (A sniper's shot withdraws the rest itself in ten seconds.)
      const got = Number(u.filled) || 0;
      if (!isStop && leg.action === "place" && OPENING.has(leg.role) && got > had && !TERMINAL.has(String(u.status)) && !card.shot) {
        this._saveCard(card);
        if (!had && this.riskGuardian && typeof this.riskGuardian.cue === "function" && !card.simulated) this.riskGuardian.cue();
        if (this._stopOwed(leg, card)) this._placeStop(card, leg, got).catch(() => {});
      }
      if (before === target.status) continue;
      this._saveCard(card);
      this._audit("update", { cardId, n, stop: Boolean(isStop), orderId: u.id, status: target.status, filled: target.filled || 0, average: target.average || 0, message: target.message || "" }, "");
      const chat = this._chats.get(String(card.chatId || ""));
      const sim = card.simulated ? "SIMULATED: " : "";
      if (chat && (leg.action === "place" || leg.action === "exit" || isStop) && TERMINAL.has(String(u.status))) {
        const what = isStop ? `stop-loss for ${leg.stop && leg.stop.more ? `${target.quantity} ` : ""}${leg.symbol}` : `${leg.side} ${leg.quantity} ${leg.symbol}`;
        const text = u.status === "COMPLETE" ? `${sim}${what}: filled at ${rs(Number(target.average))}.` : u.status === "REJECTED" ? `${sim}${what}: rejected by ${card.simulated ? "the paper book" : "Zerodha"}${target.message ? `: ${String(target.message).replace(/\.$/, "")}` : ""}.${isStop ? " The position has no stop: close it or place one now." : ""}` : `${sim}${what}: cancelled${target.filled ? ` after ${target.filled} filled` : ""}.`;
        this._say(chat, "server", text, { cardId, simulated: card.simulated });
        this._saveChat(chat);
      }
      if (isStop && u.status === "REJECTED") this._trouble(card, leg, `The stop-loss was rejected${target.message ? ` (${target.message})` : ""}. The position has no stop: close it or place one now.`);
      // a filled entry: the Risk Guardian looks at once; a stop given in the same sentence follows the fill
      if (!isStop && leg.action === "place" && OPENING.has(leg.role) && (u.status === "COMPLETE" || (u.status === "CANCELLED" && Number(u.filled) > 0))) {
        if (this.riskGuardian && typeof this.riskGuardian.cue === "function" && !card.simulated) this.riskGuardian.cue();
        if (this._stopOwed(leg, card)) this._placeStop(card, leg, Number(u.filled) || leg.quantity).catch(() => {});
      }
    }
    this.publish();
  }

  /**
   * The stop given with an entry, after its fill. 6 Dec 2026 (the in-depth review): it runs in the account's queue (never in the
   * middle of the kill switch or the square-off), once per leg, and only while it still protects something: not after the kill
   * switch or today's square-off here, not when the Risk Guardian (Live) keeps its own, not for a position already closed, and
   * never larger than what is held. Zerodha is asked to send it only if it still closes (reduceOnly).
   */
  async _placeStop(/** @type {Card} */ card, /** @type {Leg} */ leg, /** @type {number} */ qty) {
    const key = `${card.id}-${leg.n}`;
    if (this._stopBusy.has(key)) return; // the one being placed takes the shares that fill meanwhile, below
    this._stopBusy.add(key);
    try {
      let want = qty;
      for (;;) {
        const upto = want;
        await this._withAccount(() => this._placeStopNow(card, leg, upto));
        want = Math.max(Number(leg.filled) || 0, upto);
        if (!(want > upto) || !this._stopOwed(leg, card)) break;
      }
    } finally {
      this._stopBusy.delete(key);
    }
  }

  /** Is a stop from chat still to be placed for shares of this entry that have filled? One that failed or was left out is not tried again by itself. */
  _stopOwed(/** @type {Leg} */ leg, /** @type {Card} */ card) {
    if (!leg.stop || leg.stop.by !== "chat") return false;
    if (card.shot) return !leg.stop.orderId && !leg.stop.error && !leg.stop.skipped && !leg.stop.uncertain; // the sniper keeps one stop, and moves it itself
    if (stopsOf(leg).some(noMoreStops)) return false;
    // 1 Jan 2027: the owner cancelled this position's stop: no further one is placed for it
    if (!card.simulated && this.trading.stopWaived && this.trading.stopWaived(`${leg.exchange || "NSE"}:${leg.symbol}:${leg.product || "MIS"}`, leg.action === "SELL" ? "short" : "long")) return false;
    const filled = Number(leg.filled) || (leg.status === "COMPLETE" ? leg.quantity : 0);
    return filled > stopsFor(leg);
  }

  /** Is a stop of chat's or the sniper's about to go to Zerodha for this stock? (trading/service.js stopComing) */
  _stopsOwed(/** @type {string} */ symbol) {
    for (const card of this._cards.values()) {
      if (card.simulated || !["sending", "sent", "partly"].includes(card.status)) continue;
      for (const leg of card.legs || []) {
        if (leg.symbol !== symbol || leg.action !== "place" || !OPENING.has(leg.role)) continue;
        if (this._stopBusy.has(`${card.id}-${leg.n}`) || (Number(leg.filled) > 0 && this._stopOwed(leg, card))) return true;
      }
    }
    return false;
  }

  async _placeStopNow(/** @type {FinishCard} */ card, /** @type {FinishCardLeg} */ leg, /** @type {number} */ qty) {
    if (!leg.stop || leg.stop.by !== "chat" || stopsOf(leg).some(noMoreStops)) return;
    const upto = qty; // all that has filled; this order is for the shares the earlier ones did not cover
    const done = stopsFor(leg);
    if (!(upto > done)) return;
    const first = leg.stop;
    /** @type {Stop} */ const st = leg.stop.orderId || leg.stop.error ? { trigger: leg.stop.trigger, by: "chat" } : leg.stop;
    delete st.skipped;
    qty = upto - done;
    // what became of this part is on the card before anything is said about it
    const keep = () => {
      first.for = upto;
      if (st !== first && !(first.more || []).includes(st)) first.more = [...(first.more || []), st];
    };
    const mode = card.simulated ? "paper" : "live";
    const short = leg.role === "short" || leg.role === "add_short";
    const chat = this._chats.get(String(card.chatId || ""));
    const say = (/** @type {string} */ text) => {
      if (chat) {
        this._say(chat, "server", `${card.simulated ? "SIMULATED: " : ""}${text}`, { cardId: card.id, simulated: card.simulated });
        this._saveChat(chat);
      }
    };
    const skip = (/** @type {string} */ why, /** @type {string} */ text) => {
      keep();
      st.skipped = why;
      st.status = "NOT PLACED";
      this._saveCard(card);
      this._audit("stop_skipped", { cardId: card.id, symbol: leg.symbol, why }, card.confirmedBy || "");
      say(text);
      this.publish();
    };
    if (this._locked()) return skip("kill", `${leg.symbol}: the stop-loss was NOT placed: the kill switch was pressed, and it closes positions rather than protecting them. Check the position.`);
    const eod = this._st.eod;
    if (eod && eod.day === this._day() && eod.squared && (card.simulated || this._ownTimeCame(leg.symbol))) return skip("eod", `${leg.symbol}: the stop-loss was NOT placed: today's square-off here has already run. Check the position.`);
    if (!card.simulated && this.lease && this.lease.parked && this.lease.parked()) return skip("standby", `${leg.symbol}: no stop-loss is placed from the standby copy. The live server looks after its own; if you pressed this order here, place the stop yourself.`);
    if (!card.simulated && this._rgLive()) return skip("guardian", `${leg.symbol}: the stop-loss was left to the Risk Guardian (Live), which places its own; a second stop could fire after the first and open a reverse position.`);
    const book = this._book(mode);
    let held = null;
    let covered = 0;
    // 1 Jan 2027: a fill can be heard a moment before Zerodha's positions show it. "Already closed" is believed only after they have
    // been read again; it used to leave a just-opened position with no stop
    for (const ms of [0, ...this._heldWaits]) {
      if (ms) await sleep(ms);
      const [pr, or] = await Promise.allSettled([book.positions(), book.orders()]);
      if (pr.status === "rejected") {
        held = null; // unreadable: Zerodha is asked to send it only if it still closes (reduceOnly)
        break;
      }
      const p = V.misPositions(pr.value).find((x) => x.symbol === leg.symbol);
      held = p ? Number(p.quantity) || 0 : 0;
      // the stops already resting for this position (an earlier part's, or one placed by hand) cover their shares
      covered = or.status === "fulfilled" ? V.pendingMis(or.value).filter((o) => o.symbol === leg.symbol && o.side === (short ? "BUY" : "SELL") && /^SL/.test(String(o.type))).reduce((a, o) => a + (Number(o.pending) || Math.max(0, Number(o.quantity) - Number(o.filled || 0))), 0) : 0;
      if ((short ? -held : held) >= covered + qty) break;
    }
    if (held !== null) {
      if (!(short ? held < 0 : held > 0)) return skip("closed", `${leg.symbol}: the stop-loss was NOT placed: the position is already closed${held ? " (it is now the other way)" : ""}, so a stop would open a new one.`);
      const bare = Math.abs(held) - covered;
      if (bare < 1) return skip("covered", `${leg.symbol}: no further stop-loss was placed: orders already resting cover all ${Math.abs(held)} shares held.`);
      qty = Math.min(qty, bare);
    }
    const q = await this._quote(leg.symbol);
    if (q && q.last > 0 && ((short && q.last >= leg.stop.trigger) || (!short && q.last <= leg.stop.trigger))) {
      keep();
      st.error = `the price (${rs(q.last)}) is already beyond the stop (${rs(leg.stop.trigger)})`;
      this._saveCard(card);
      say(`${leg.symbol}: the stop-loss was NOT placed, because ${st.error}. Decide whether to exit now.`);
      this._trouble(card, leg, `The stop-loss was not placed: ${st.error}. Decide now whether to close.`);
      return;
    }
    /** @type {VRow} */ const stopLeg = { n: leg.n, action: "place", symbol: leg.symbol, side: short ? "BUY" : "SELL", type: "SL-M", quantity: qty, price: null, trigger: leg.stop.trigger, variety: "regular", role: "stop", last: q ? q.last : null };
    st.quantity = qty;
    try {
      const r = await book.place(stopLeg, card, `${card.id}-s${leg.n}${st === leg.stop ? "" : `-${upto}`}`, card.confirmedBy || "", { reduceOnly: true, ownStop: true });
      keep();
      st.orderId = String(r.orderId || "");
      st.status = "PLACED";
      this._track(leg, card);
      this._audit("stop_placed", { cardId: card.id, symbol: leg.symbol, trigger: leg.stop.trigger, quantity: qty, orderId: st.orderId }, card.confirmedBy || "");
      say(`${leg.symbol}: stop-loss placed (SL-M ${stopLeg.side} ${qty}, trigger ${rs(leg.stop.trigger)}).`);
    } catch (err) {
      if (err && err.code === "would_open") {
        skip("closed", `${leg.symbol}: the stop-loss was NOT placed: the position is already closed (or smaller than the stop), so a stop could open a new one.`);
        return;
      }
      const found = !definite(err) ? await this._findByTag(book, card, { symbol: stopLeg.symbol, side: stopLeg.side, quantity: qty, stopType: "SL-M" }, { waits: this._tagWaits }) : null;
      keep();
      if (found) {
        st.orderId = String(found.id);
        st.status = found.status;
        st.note = "The answer was lost on the way; the stop was found in the order book by its tag.";
        this._track(leg, card);
        this._audit("stop_placed", { cardId: card.id, symbol: leg.symbol, trigger: leg.stop.trigger, quantity: qty, orderId: st.orderId, foundByTag: true }, card.confirmedBy || "");
        say(`${leg.symbol}: stop-loss placed (SL-M ${stopLeg.side} ${qty}, trigger ${rs(leg.stop.trigger)}); its answer was lost, and it was found in the order book.`);
      } else if (!definite(err)) {
        st.uncertain = true;
        st.status = "UNCERTAIN";
        st.uncertainSince = new Date(this.now()).toISOString();
        this._audit("stop_uncertain", { cardId: card.id, symbol: leg.symbol, error: err && err.message ? err.message : String(err) }, card.confirmedBy || "");
        this._trouble(card, leg, "The stop-loss was sent, but its answer was lost. It is being looked for in the order book; check it now.");
        say(`${leg.symbol}: the stop-loss was sent but ${card.simulated ? "the paper book" : "Zerodha"} did NOT confirm it. It is being looked for in the order book; check it before placing another (two stops could open a reverse position).`);
      } else {
        st.error = err && err.message ? err.message : String(err);
        this._audit("stop_failed", { cardId: card.id, symbol: leg.symbol, error: st.error }, card.confirmedBy || "");
        say(`${leg.symbol}: the stop-loss could NOT be placed (${st.error}). The position is unprotected: place a stop or exit.`);
        this._trouble(card, leg, `The stop-loss could not be placed (${st.error}). The position has no stop: close it or place one now.`);
      }
    }
    this._saveCard(card);
    this.publish();
  }

  /** 28 Dec 2026: an open position without its stop is told loudly (app.js: a critical alert and the phone), not only in the chat. */
  _trouble(/** @type {FinishCard} */ card, /** @type {FinishCardLeg} */ leg, /** @type {string} */ text) {
    if (typeof this.onTrouble !== "function") return;
    try {
      this.onTrouble({ cardId: card.id, symbol: leg.symbol, simulated: Boolean(card.simulated), text });
    } catch (_) {
      /* the telling never breaks the order's own bookkeeping */
    }
  }

  /* ---- the sniper's shots (server/chattrade/shots.js): each of these is one press by the owner, except `shotLook` */
  shot(/** @type {Order} */ order, /** @type {string} */ by = "") {
    return shots.take(this, order, by);
  }
  shotLook(/** @type {string} */ cardId, /** @type {{ fillMs: number, read: boolean }} */ opts) {
    return shots.look(this, cardId, opts);
  }
  shotHalf(/** @type {string} */ cardId, /** @type {{ price: number, stopTo: number }} */ input, /** @type {string} */ by = "") {
    return shots.half(this, cardId, input, by);
  }
  shotTrail(/** @type {string} */ cardId, /** @type {{ trigger: number }} */ input, /** @type {string} */ by = "") {
    return shots.trail(this, cardId, input, by);
  }
  shotClose(/** @type {string} */ cardId, /** @type {{ price: number, why: string }} */ input, /** @type {string} */ by = "") {
    return shots.close(this, cardId, input, by);
  }

  /** The owner pressed Cancel on a card. */
  cancelCard(/** @type {string} */ cardId, /** @type {string} */ by = "") {
    const card = this._cards.get(String(cardId || ""));
    if (!card || (card.by && by && card.by !== by)) throw new ChatTradeError("There is no such card.", "not_found", 404);
    if (card.status !== "waiting") return { card: this.cardView(card) };
    card.status = "cancelled";
    this._saveCard(card);
    this._audit("card_cancelled", { cardId: card.id }, by);
    this.publish();
    return { card: this.cardView(card) };
  }

  /**
   * The owner changed the card's figures (Edit): the same checks run on the changed order and a new card replaces the old.
   * No model is involved. The change is kept as a candidate example of what the words meant.
   * @returns {Promise<EditResult>}
   */
  async edit(/** @type {string} */ cardId, /** @type {{ quantity?: string | number, stop?: string | number | null, price?: string | number | null, trigger?: string | number | null, type?: string, again?: boolean }} */ changes = {}, /** @type {string} */ by = "") {
    const card = this._cards.get(String(cardId || ""));
    if (!card || (card.by && by && card.by !== by)) throw new ChatTradeError("There is no such card.", "not_found", 404);
    // 1 Jan 2027: an expired card is made again from what was asked, with today's figures and the same checks: no words to type a second
    // time and no model to wait for. Only for a while: after that the ask itself is old.
    const again = changes.again === true;
    const was = card.status;
    if (was !== "waiting" && !(again && was === "expired")) throw new ChatTradeError(`This card is ${card.status}; it cannot be edited.`, "not_waiting", 409);
    if (again && (card.control || this.now() - Date.parse(card.createdAt || card.expiresAt) > 30 * 60000)) throw new ChatTradeError("This card is too old to make again. Ask again.", "too_old", 410);
    const call = (card.calls || [])[0];
    if (!call || (!again && !["place_order", "modify_order"].includes(call.name))) throw new ChatTradeError("Only a single order or a change can be edited here. Cancel this card and type the instruction again.", "not_editable", 400);
    const input = clone(call.input);
    const num = (/** @type {string | number | null | undefined} */ x) => (x === "" || x === null || x === undefined ? null : Number(x));
    const type = changes.type ? String(changes.type).toUpperCase() : null;
    if (type && !["MARKET", "LIMIT", "SL", "SL-M"].includes(type)) throw new ChatTradeError("The order type must be MARKET, LIMIT, SL or SL-M.");
    if (again) {
      /* as it was asked */
    } else if (call.name === "place_order") {
      if (changes.stop !== undefined) input.stop_loss_trigger = num(changes.stop) || null;
      if (changes.quantity !== undefined) {
        const q = num(changes.quantity);
        if (q === null || !(Number.isInteger(q) && q >= 1)) throw new ChatTradeError("The quantity must be a whole number of shares.");
        input.quantity_mode = "shares";
        input.quantity_value = q;
      }
      if (type) input.order_type = type;
      const t = input.order_type;
      input.price = t === "LIMIT" || t === "SL" ? num(changes.price !== undefined ? changes.price : input.price) : null;
      input.trigger_price = t === "SL" || t === "SL-M" ? num(changes.trigger !== undefined ? changes.trigger : input.trigger_price) : null;
      input.inferred_fields = [];
    } else {
      if (changes.quantity !== undefined) input.new_quantity = num(changes.quantity);
      if (type) input.new_order_type = type;
      if (changes.price !== undefined) input.new_price = num(changes.price);
      if (changes.trigger !== undefined) input.new_trigger_price = num(changes.trigger);
    }
    const mode = this.mode();
    // 6 Dec 2026 (the in-depth review): Edit and Confirm pressed together both went through (an order sent AND a new card made
    // from it). The card is now held while the edit is checked: a press finds it busy, and an edit finds a pressed card busy.
    if (card.status !== was) throw new ChatTradeError(`This card is ${card.status}; it cannot be edited.`, "not_waiting", 409);
    card.status = "editing";
    /** @type {Prepared} */ let res;
    try {
      res = await this._prepare(call.name, input, mode);
    } catch (err) {
      if (card.status === "editing") card.status = was;
      throw err;
    }
    // the position closed meanwhile: an exit made again must not come back as a card that opens the other way
    if (res.type === "card" && card.kind === "exit" && res.card.kind === "entry") res = { type: "refusal", code: "no_position", text: `Your ${card.legs[0].symbol} position is closed already, so there is nothing left to exit. Nothing was sent.` };
    if (card.status !== "editing") throw new ChatTradeError(`This card is ${card.status}; it cannot be edited.`, "not_waiting", 409); // the kill switch, meanwhile
    if (res.type !== "card") {
      card.status = was;
      return { card: this.cardView(card), refused: res.text, question: res.type === "question" ? { text: res.text, options: res.options } : null };
    }
    card.status = "edited";
    card.replacedBy = res.card.id;
    Object.assign(res.card, { chatId: card.chatId, message: card.message, by: card.by, replaces: card.id });
    this._saveCard(card);
    this._saveCard(res.card);
    const chat = this._chats.get(String(card.chatId || ""));
    if (chat) {
      this._say(chat, "server", again ? "Made again with the figures of now:" : "Edited card:", { cards: [res.card.id] });
      this._saveChat(chat);
    }
    if (!again) this._candidate({ message: card.message || "", meant: res.card.title, source: "edited", was: card.title }, by);
    this._audit("card_edited", { cardId: card.id, newCardId: res.card.id, changes }, by);
    this.publish();
    return { card: this.cardView(card), replaced: this.cardView(res.card) };
  }

  /* ================================================================================================ kill switch, end of day */

  /** Cancels waiting NSE intraday orders and closes NSE intraday positions on Zerodha. */
  async _flattenLive(/** @type {string} */ by, /** @type {{ guardianToo: boolean, unmanagedGuardian?: boolean, why: string, due?: ((symbol: string, exchange: string) => boolean) | null, how?: ((p: { exchange: string, symbol: string }) => { type: string, price?: number }) | null, tag?: string }} */ { guardianToo, unmanagedGuardian = false, why, due = null, how = null, tag = "CTEOD" }) {
    const t = this.trading;
    // 1 Jan 2027: the end-of-day square-off takes the stocks whose own time has come (`due`), on BSE as on NSE; the kill switch takes all of NSE's
    const positionsOf = (/** @type {import("../types/trading").Position[]} */ net) => (due ? cashMis(net).filter((p) => Number(p.quantity) !== 0 && due(p.symbol, p.exchange)) : /** @type {import("../types/trading").Position[]} */ (V.misPositions(net)));
    const waitingOf = (/** @type {Waiting[]} */ list) => (due ? cashMis(list).filter((o) => V.PENDING.has(String(o.status)) && !o.parentId && due(o.symbol, o.exchange)) : V.pendingMis(list));
    const ref = (/** @type {string} */ k) => `ctx${id8()}${k}`.slice(0, 40);
    /** @type {Map<string, Result>} */ const done = new Map(); // "cancel:id" / "exit:SYMBOL" / "read" → what became of it, the newest word last
    const note = (/** @type {string} */ key, /** @type {Result} */ x) => done.set(key, x);
    const mine = (/** @type {Waiting} */ o) => guardianToo || unmanagedGuardian || !V.RG_TAG.test(String(o.tag || ""));
    // the Risk Guardian's orders: the kill switch takes them too; the square-off takes them only when the Guardian is not Live
    // (a stop it left behind is nobody's, and would fire after the exit and open a reverse position) — 6 Dec 2026
    //
    // 1 Jan 2027: tried up to three times. An account that could not be read for a second, a refusal for too many requests, an answer
    // lost on the way: each used to end it there, with the position open. And a stop that protects an open position is no longer
    // cancelled first: the exit withdraws it, and puts it back if it could not go.
    /** @type {Set<string>} */ const tried = new Set();
    const cancel = async (/** @type {Waiting} */ o) => {
      tried.add(String(o.id));
      try {
        await t.cancel(o.variety || "regular", o.id, { clientRef: ref("c") }, by);
        note(`cancel:${o.id}`, { kind: "cancel", symbol: o.symbol, orderId: o.id, ok: true });
      } catch (err) {
        if (err && err.code === "not_pending") done.delete(`cancel:${o.id}`); // filled, or gone already: nothing was left to cancel
        else note(`cancel:${o.id}`, { kind: "cancel", symbol: o.symbol, orderId: o.id, ok: false, error: err.message });
      }
    };
    for (const wait of [0, ...this._flatWaits]) {
      if (wait) await sleep(wait);
      const [or, pr] = await Promise.allSettled([t.orders(), t.positions()]);
      if (or.status === "rejected") note("read", { kind: "read", ok: false, error: or.reason && or.reason.message ? or.reason.message : String(or.reason) });
      else done.delete("read");
      const pending = or.status === "fulfilled" ? waitingOf(or.value).filter(mine) : [];
      const open = pr.status === "fulfilled" ? positionsOf(pr.value.net) : null;
      if (pr.status !== "fulfilled") note("positions", { kind: "read", ok: false, error: pr.reason && pr.reason.message ? pr.reason.message : String(pr.reason) });
      else done.delete("positions");
      const guards = (/** @type {Waiting} */ o) => /^SL/.test(String(o.type)) && String(o.status) === "TRIGGER PENDING" && (open || []).some((p) => p.symbol === o.symbol && p.exchange === o.exchange && o.side === (p.quantity > 0 ? "SELL" : "BUY"));
      if (open) for (const o of pending.filter((x) => !guards(x))) await cancel(o);
      // an order cancelled a moment ago may have filled first: what is open is read again
      let net = open;
      if (open && pending.length) net = positionsOf((await t.positions().catch(() => ({ net: open }))).net);
      /** @type {Set<string>} */ const kept = new Set(); // stocks still open: their stop stays
      for (const p of net || []) {
        const key = `exit:${p.exchange}:${p.symbol}`;
        try {
          const r = await t.exit({ confirm: true, clientRef: ref("x"), exchange: p.exchange, symbol: p.symbol, product: V.PRODUCT, type: "MARKET", ...(how ? how(p) : {}), tag }, by);
          note(key, { kind: "exit", symbol: p.symbol, quantity: Math.abs(p.quantity), orderId: r.orderId, ok: true });
        } catch (err) {
          if (err && err.code === "no_position") {
            if (done.has(key)) note(key, { kind: "exit", symbol: p.symbol, quantity: Math.abs(p.quantity), ok: true, note: err.message }); // the one before did go
            continue;
          }
          kept.add(`${p.exchange}:${p.symbol}`);
          note(key, { kind: "exit", symbol: p.symbol, ok: false, error: err.message });
        }
      }
      // 1 Jan 2027: an exit Zerodha accepted can be rejected a moment later; it was told as closed, again at every look, with the position open
      const went = [...done.values()].filter((x) => x.kind === "exit" && x.ok && x.orderId);
      if (went.length) {
        if (this._flatWaits.length) await sleep(Math.min(700, this._flatWaits[0]));
        const book = await t.orders().catch(() => []);
        for (const x of went) {
          const o = book.find((/** @type {{ id: string }} */ b) => String(b.id) === String(x.orderId));
          // rejected, or cancelled by the exchange, whole or after a part of it had filled: not closed either way
          if (!o || (o.status !== "REJECTED" && o.status !== "CANCELLED")) continue;
          kept.add(`${o.exchange}:${o.symbol}`); // a stop put back meanwhile stays
          note(`exit:${o.exchange}:${o.symbol}`, { kind: "exit", symbol: o.symbol, ok: false, error: `Zerodha ${o.status === "CANCELLED" ? `cancelled the exit${Number(o.filled) > 0 ? ` after ${o.filled} had filled` : ""}` : "rejected the exit"}: ${o.message || "no reason given"}` });
        }
      }
      // a position tried before and not open now is closed: its exit went after all, or its stop fired
      if (net) for (const [key, x] of done) if (x.kind === "exit" && !x.ok && !net.some((p) => key === `exit:${p.exchange}:${p.symbol}`)) note(key, { kind: "exit", symbol: x.symbol, ok: true, note: "closed by now" });
      // the stops of what is closed now, if any still rest
      if (net && pending.some(guards)) {
        const left = waitingOf(await t.orders().catch(() => [])).filter((o) => mine(o) && !kept.has(`${o.exchange}:${o.symbol}`) && pending.some((x) => x.id === o.id && guards(x)));
        for (const o of left) await cancel(o);
      }
      if (![...done.values()].some((x) => !x.ok)) break;
    }
    // an exit that did not go in the end: the stop withdrawn for it is put back now, not at the next round of the clean-up (1 Jan 2027)
    if ([...done.values()].some((x) => x.kind === "exit" && !x.ok) && typeof t.sweep === "function") await t.sweep(by).catch(() => null);
    const out = [...done.values()];
    // 6 Dec 2026 (the in-depth review): a chat order that reached the book while this ran (a stop placed after a fill, a press
    // that was already on its way) is cancelled too, so nothing of chat's is left to fire after everything was closed
    try {
      const late = waitingOf(await t.orders()).filter((o) => !tried.has(String(o.id)) && /^CT[0-9A-F]{8}$/.test(String(o.tag || "")));
      // 1 Jan 2027: but never the stop of a position that is still open (its exit refused and the stop put back, or an entry that filled
      // meanwhile): cancelled here, the shares were left with nothing. Positions that can not be read: every resting stop stays.
      const held = late.length ? await t.positions().then((/** @type {{ net: import("../types/trading").Position[] }} */ r) => cashMis(r.net).filter((p) => Number(p.quantity) !== 0), () => null) : [];
      const protects = (/** @type {Waiting} */ o) => /^SL/.test(String(o.type)) && String(o.status) === "TRIGGER PENDING" && (!held || held.some((p) => p.symbol === o.symbol && p.exchange === o.exchange && o.side === (p.quantity > 0 ? "SELL" : "BUY")));
      for (const o of late) {
        if (protects(o)) continue;
        try {
          await t.cancel(o.variety || "regular", o.id, { clientRef: ref("l") }, by);
          out.push({ kind: "cancel", symbol: o.symbol, orderId: o.id, ok: true, late: true });
        } catch (err) {
          out.push({ kind: "cancel", symbol: o.symbol, orderId: o.id, ok: false, late: true, error: err.message });
        }
      }
    } catch (_) {
      /* the book could not be read again: what was done above stands */
    }
    this._audit("flatten", { why, results: out }, by);
    return out;
  }

  /** The kill switch: everything intraday on NSE cancelled and closed, and chat ordering locked until the next session. */
  async kill(/** @type {string} */ by = "", /** @type {{ confirm?: string }} */ { confirm } = {}) {
    if (confirm !== "KILL") throw new ChatTradeError("The kill switch was not confirmed.", "unconfirmed");
    // the lock first and at once: a press already on its way sends no new position after this moment (_execute looks)
    this.lockForKill(by);
    /** @type {{ live: Result[], paper: Result[] }} */ const res = { live: [], paper: [] };
    let tradingOn = false;
    try {
      tradingOn = this.trading.status().enabled;
    } catch (_) {
      tradingOn = false;
    }
    // 6 Dec 2026 (the in-depth review): the flatten runs in the account's queue — after a press in flight has sent (so what it
    // opened is closed too), never in the middle of one; an emergency waits for it at most 20 seconds
    await this._withAccount(
      async () => {
        if (tradingOn) res.live = await this._flattenLive(by, { guardianToo: true, why: "the chat kill switch" });
        res.paper = await this.paper.flatten("CTKILL").catch((err) => [{ kind: "paper", ok: false, error: err.message }]);
      },
      { waitMs: 20000 }
    );
    const failed = [...res.live, ...res.paper].filter((r) => !r.ok);
    const text = `Kill switch: ${res.live.filter((r) => r.ok && r.kind === "cancel").length} orders cancelled and ${res.live.filter((r) => r.ok && r.kind === "exit").length} positions closed on Zerodha${tradingOn ? "" : " (the Trading switch is OFF: nothing could be sent to Zerodha)"}; ${res.paper.filter((r) => r.ok).length} simulated actions. Chat ordering is locked until the next session.${failed.length ? ` NOT done: ${failed.map((r) => `${r.symbol || r.kind} (${r.error})`).join("; ")}. Check Kite now.` : ""}`;
    const chat = this._latestChat(by);
    if (chat) {
      this._say(chat, "server", text, { error: failed.length ? "kill_incomplete" : "" });
      this._saveChat(chat);
    }
    this._audit("kill", { results: res, text }, by);
    this.publish();
    return { ...res, text, locked: this._st.lock };
  }

  unlock(/** @type {string} */ by = "") {
    this._st.lock = null;
    this._save();
    this._audit("unlock", {}, by);
    this.publish();
    return this.status();
  }

  skipSquareOff(/** @type {string} */ by = "") {
    const day = this._day();
    const eod = this._st.eod && this._st.eod.day === day ? this._st.eod : { day, warned: false, done: false, skipped: false };
    eod.skipped = true;
    eod.skippedBy = by;
    this._st.eod = eod;
    this._save();
    this._audit("eod_skipped", { day }, by);
    const chat = this._latestChat("");
    if (chat) {
      this._say(chat, "server", `Today's square-off here is skipped. Zerodha squares off open intraday positions itself at ${this.clock().zerodhaSquareOff.clock} (and charges for each order).`);
      this._saveChat(chat);
    }
    this.publish();
    return this.status();
  }

  /** The end-of-day duties: a warning, then the square-off (both once a day). Called every 15 s by start(). */
  async eodTick() {
    // 6 Dec 2026 (the in-depth review): in the account's queue, so a press in flight finishes first and its position is closed too
    return this._withAccount(() => this._eodTickNow(), { waitMs: 20000 });
  }

  async _eodTickNow() {
    const c = this.clock();
    if (!c.tradingDay) return null;
    const now = this.now();
    const s = this.settings();
    const day = c.date;
    const eod = this._st.eod && this._st.eod.day === day ? this._st.eod : { day, warned: false, done: false, skipped: false };
    this._st.eod = eod;
    const mode = this.mode();
    const rgLive = this._rgLive();
    const open = async () => {
      /** @type {Out2} */ const out = { live: [], paper: [], pending: 0 };
      if (mode === "live") {
        try {
          out.live = cashMis((await this.trading.positions()).net).filter((p) => Number(p.quantity) !== 0);
          out.pending = V.pendingMis(await this.trading.orders()).length;
        } catch (_) {
          /* unknown: said as nothing open */
        }
      }
      out.paper = V.misPositions(await this.paper.positions());
      return out;
    };
    const chat = this._latestChat("");
    const say = (/** @type {string} */ text) => {
      if (chat) {
        this._say(chat, "server", text, { eod: true });
        this._saveChat(chat);
      }
    };
    const row = (/** @type {{ symbol: string, quantity: number }} */ p) => `${p.symbol} ${p.quantity > 0 ? "long" : "short"} ${Math.abs(p.quantity)}`;
    let acted = null;
    if (now >= c.warn.at && now < c.zerodhaSquareOff.at && !eod.warned) {
      eod.warned = true;
      this._save();
      const o = await open();
      const list = [...o.live.map(row), ...o.paper.map((p) => `${row(p)} (simulated)`)];
      if (list.length || o.pending) {
        const how = !s.autoSquareOff ? `Square-off here is switched off: Zerodha squares off at ${c.zerodhaSquareOff.clock}.` : rgLive ? "The Risk Guardian (Live) squares these off itself." : eod.skipped ? `Skipped today: Zerodha squares off at ${c.zerodhaSquareOff.clock}.` : `At ${c.ourSquareOff.clock} they are squared off here and waiting orders cancelled (press "Skip today" to leave it to Zerodha at ${c.zerodhaSquareOff.clock}).`;
        say(`End of day: open intraday positions ${list.join(", ") || "none"}${o.pending ? `; ${o.pending} waiting orders` : ""}. ${how}`);
        acted = "warned";
      }
      await this._eodNotice(o.live, { mode, rgLive, auto: s.autoSquareOff && !eod.skipped });
      this._audit("eod_warn", { open: list, pending: o.pending }, "");
    }
    // From the first stock's own time here to the last one's at Zerodha. Each stock goes `squareOffMin` minutes before ITS square-off at
    // Zerodha (trading.squareOffMinOf; the owner, 1 Jan 2027), and until that minute everything still open is tried again at every
    // look: one try at 3:20 left a position whose exit was refused, or one filled a minute later, to Zerodha and its charge.
    const lastAt = Math.max(c.zerodhaSquareOff.at, this._squareOffPoint(c.zerodhaSquareOff, sessionFor(day, { cas: false }).squareOffMin));
    if (now < c.ourSquareOff.at || now >= lastAt) {
      this._save();
      if (acted) this.publish();
      return acted;
    }
    const first = !eod.done;
    if (!s.autoSquareOff || eod.skipped) {
      if (first) this._audit("eod_left", { why: !s.autoSquareOff ? "switched off" : "skipped today" }, "");
      eod.done = true;
      this._save();
      return acted;
    }
    // 6 Dec 2026 (the in-depth review): the square-off is an AUTOMATIC order, so it goes only from the server that holds the
    // trading lease (two servers on one account would each close the same positions: the second sell opens a short)
    if (mode === "live" && !rgLive && this.lease && !this.lease.held()) {
      if (!eod.otherSaid) {
        eod.otherSaid = true;
        this._save();
        const why = typeof this.lease.why === "function" ? this.lease.why() : "";
        this._audit("eod_standby", { why }, "");
        this.log.warn(`[chattrade] the square-off is left to the other server holding the trading lease. ${why}`);
        say(`Square-off at ${c.ourSquareOff.clock}: another DrishtiAI server is running on this account and holds the right to send automatic orders, so this one does not square off (it would close the same positions twice). ${why} Check Kite.`);
        acted = "standby";
        this.publish();
      }
      return acted;
    }
    /** @type {{ live: Result[], paper: Result[] }} */ const results = { live: [], paper: [] };
    eod.done = true;
    eod.squared = true; // a stop still owed after a fill is not placed after this
    this._save();
    if (mode === "live" && !rgLive) results.live = await this._closeDue(c, s, first);
    if (first) results.paper = await this.paper.flatten("CTEOD").catch((err) => [{ kind: "paper", ok: false, error: err.message }]);
    const failed = [...results.live, ...results.paper].filter((r) => !r.ok);
    const gone = results.live.filter((r) => r.ok && r.kind === "exit");
    const closed = gone.length;
    const simClosed = results.paper.filter((r) => r.ok && r.kind === "exit").length;
    const trouble = failed.map((r) => `${r.symbol || r.kind} (${r.error})`).join("; ");
    const news = trouble !== (eod.trouble || ""); // the same refusal is not said again at every look
    if (closed || simClosed || (failed.length && news) || (first && mode === "live" && rgLive)) {
      say(`Square-off at ${first ? c.ourSquareOff.clock : c.nowClock}: ${mode === "live" ? (rgLive ? "left to the Risk Guardian (Live)" : `${closed} positions closed, ${results.live.filter((r) => r.ok && r.kind === "cancel").length} orders cancelled on Zerodha`) : "nothing on Zerodha (the Trading switch is OFF)"}; ${simClosed} simulated positions closed.${failed.length ? ` NOT done: ${trouble}. It is tried again until Zerodha's own square-off. Check Kite now.` : ""}`);
    }
    // the chat is seen only by who has it open: what was closed, and what could not be, is also told on every page
    // once for each stock: an exit that is sent again is not another close (1 Jan 2027)
    const toldOf = eod.told || [];
    const fresh = gone.filter((r) => !toldOf.includes(String(r.symbol)));
    eod.told = [...toldOf, ...fresh.map((r) => String(r.symbol))];
    if (fresh.length) this._tell({ level: "warn", title: `Exit sent before Zerodha's square-off: ${fresh.map((r) => r.symbol).join(", ")}`, text: `${fresh.length === 1 ? "This intraday position was" : "These intraday positions were"} still open at ${c.nowClock}, so this server sent the exit at the market price. Check the fill.` });
    const liveFailed = results.live.filter((r) => !r.ok);
    if (liveFailed.length && news) this._tell({ level: "danger", title: "An intraday position may still be open", text: `${liveFailed.map((r) => `${r.symbol || r.kind}: ${r.error}`).join("; ").slice(0, 260)}. It is tried again until Zerodha's own square-off. Check Kite now.` });
    eod.trouble = trouble;
    if (first || results.live.length) this._audit("eod_square_off", { results, rgLive }, "");
    if (first || closed || (failed.length && news)) acted = "squared";
    this._save();
    if (acted) this.publish();
    return acted;
  }

  /** Another stock's square-off minute, as a moment of the same day. */
  _squareOffPoint(/** @type {{ min: number, at: number }} */ from, /** @type {number} */ min) {
    return from.at + (min - from.min) * 60000;
  }

  /** One stock's square-off minute at Zerodha; the earliest of the day when its own is not known: early is safe. */
  _squareOffMin(/** @type {string} */ symbol, /** @type {number} */ earliest) {
    try {
      return typeof this.trading.squareOffMinOf === "function" ? this.trading.squareOffMinOf(symbol) : earliest;
    } catch (_) {
      return earliest;
    }
  }

  /** Whether this server closes one stock's open position now: from some minutes before Zerodha's own time for it, until that time. */
  _dueNow(/** @type {string} */ symbol, /** @type {ReturnType<ChatTrade["clock"]>} */ c, /** @type {number} */ lead) {
    const at = this._squareOffPoint(c.zerodhaSquareOff, this._squareOffMin(symbol, c.zerodhaSquareOff.min));
    const now = this.now();
    return now >= at - lead * 60000 && now < at;
  }

  /** Whether one stock's own time here has come: until then a fill in it still gets its stop, also when another stock has gone already. */
  _ownTimeCame(/** @type {string} */ symbol) {
    const c = this.clock();
    return this.now() >= this._squareOffPoint(c.zerodhaSquareOff, this._squareOffMin(symbol, c.zerodhaSquareOff.min)) - this.settings().squareOffMin * 60000;
  }

  /** What is due now is cancelled and closed. With nothing due nothing is sent, and nothing is written down. */
  async _closeDue(/** @type {ReturnType<ChatTrade["clock"]>} */ c, /** @type {ReturnType<ChatTrade["settings"]>} */ s, /** @type {boolean} */ first) {
    const due = (/** @type {string} */ symbol) => this._dueNow(symbol, c, s.squareOffMin);
    if (!first) {
      const [p, o] = await Promise.allSettled([this.trading.positions(), this.trading.orders()]);
      const open = p.status === "fulfilled" ? cashMis(p.value.net).some((x) => Number(x.quantity) !== 0 && due(x.symbol)) : true;
      const waits = o.status === "fulfilled" ? cashMis(o.value).some((x) => V.PENDING.has(String(x.status)) && !x.parentId && due(x.symbol)) : true;
      if (!open && !waits) return [];
    }
    return this._flattenLive("chattrade-eod", { guardianToo: false, unmanagedGuardian: true, why: "the end-of-day square-off", due });
  }

  /** Ten minutes before the end: what is open, and who closes it. Also when nobody here will: the Trading switch is OFF. */
  async _eodNotice(/** @type {{ symbol: string, quantity: number }[]} */ live, /** @type {{ mode: string, rgLive: boolean, auto: boolean }} */ { mode, rgLive, auto }) {
    let list = live;
    try {
      if (mode !== "live" && this.trading.status().connected) list = cashMis((await this.trading.positions()).net).filter((p) => Number(p.quantity) !== 0);
    } catch (_) {
      /* unknown: nothing is said */
    }
    if (!list.length) return;
    const c = this.clock();
    const lead = this.settings().squareOffMin;
    const clocks = list.slice(0, 8).map((p) => {
      const z = typeof this.trading.squareOffMinOf === "function" ? this.trading.squareOffMinOf(p.symbol) : c.zerodhaSquareOff.min;
      return { symbol: p.symbol, here: clockOf(z - lead), zerodha: clockOf(z) };
    });
    const names = list.slice(0, 8).map((p) => p.symbol).join(", ");
    if (mode === "live" && (auto || rgLive)) this._tell({ level: "warn", title: `Still open: ${names}`, text: `Close ${list.length === 1 ? "it" : "them"} yourself now for your own price. ${clocks.map((x) => `${x.symbol}: ${rgLive ? "the Risk Guardian closes it" : `this server closes it at ${x.here}`} (Zerodha at ${x.zerodha})`).join("; ")}.` });
    else this._tell({ level: "danger", title: `Still open: ${names}`, text: `${mode === "live" ? "The square-off here is off for today" : "The Trading switch is OFF"}, so this server will NOT close ${list.length === 1 ? "it" : "them"}. Zerodha does at ${clocks[0].zerodha}, and charges for each order. Close ${list.length === 1 ? "it" : "them"} in Kite${mode === "live" ? "" : ", or turn the switch ON"}.` });
  }

  _tell(/** @type {{ level: string, title: string, text: string }} */ n) {
    try {
      if (typeof this.trading.notice === "function") this.trading.notice(n);
      const phone = /** @type {{ onTell?: (n: unknown) => void }} */ (this).onTell; // 1 Jan 2027: a square-off or a circuit exit was told on the open pages only
      if (typeof phone === "function") phone(n);
    } catch (_) {
      /* telling never stops the square-off */
    }
  }

  /** For the trading service: from which minute a stock's open position is closed here today, or null when it is not. */
  _ownSquareOff(/** @type {number} */ zerodhaMin) {
    const s = this.settings();
    if (this._rgLive()) return zerodhaMin - s.squareOffMin;
    const eod = this._st.eod && this._st.eod.day === this._day() ? this._st.eod : null;
    return s.autoSquareOff && !(eod && eod.skipped) ? zerodhaMin - s.squareOffMin : null;
  }

  /* ================================================================================================ learning */

  _candidate(/** @type {{ message: string, meant: string, source: string, was?: string }} */ { message, meant, source, was = "" }, /** @type {string} */ by) {
    if (!message || !meant) return;
    const item = { id: `l${id8()}`, at: new Date(this.now()).toISOString(), by, message: String(message).slice(0, 400), meant: String(meant).slice(0, 300), was: String(was).slice(0, 300), source, promoted: false };
    this.docs.putItems(LEARN, [item]);
  }

  learning() {
    return this.docs
      .items(LEARN)
      .map(clone)
      .sort((a, b) => String(b.at).localeCompare(String(a.at)))
      .slice(0, 200);
  }

  promote(/** @type {string} */ id, /** @type {boolean} */ on = true, /** @type {string} */ by = "") {
    const item = this.docs.items(LEARN).find((x) => x.id === String(id));
    if (!item) throw new ChatTradeError("There is no such example.", "not_found", 404);
    const next = { ...clone(item), promoted: Boolean(on), promotedBy: by };
    this.docs.putItems(LEARN, [next]);
    this._audit("learning", { id, promoted: next.promoted }, by);
    return next;
  }

  forget(/** @type {string} */ id, /** @type {string} */ by = "") {
    const item = this.docs.items(LEARN).find((x) => x.id === String(id));
    if (!item) throw new ChatTradeError("There is no such example.", "not_found", 404);
    if (typeof this.docs.removeItems === "function") this.docs.removeItems(LEARN, [item.id]);
    this._audit("learning_removed", { id }, by);
    return { removed: item.id };
  }

  /** "Remember this?" pressed: a saved name for a stock or a size. */
  async remember(/** @type {{ kind: string, phrase: string, symbol: string, shares?: unknown }} */ { kind, phrase, symbol, shares } = { kind: "", phrase: "", symbol: "" }, /** @type {string} */ by = "") {
    const p = String(phrase || "").trim();
    if (p.length < 2 || p.length > 60) throw new ChatTradeError("The phrase must be 2 to 60 characters.");
    // 6 Dec 2026 (the in-depth review): a saved name travels inside the server's own block of every later message: one line of
    // plain words only (no line breaks, control characters or angle brackets)
    if (inline(p, 60) !== p || /[<>]/.test(p)) throw new ChatTradeError("A saved name is one line of plain words: no line breaks, tabs or angle brackets.");
    let item;
    if (kind === "stock") {
      const r = await this.master.resolve(symbol);
      if (!r.entry) throw new ChatTradeError(r.message || "That is not an NSE symbol.");
      item = { id: `a${id8()}`, kind, phrase: p, symbol: r.entry.s, at: new Date(this.now()).toISOString(), by };
    } else if (kind === "size") {
      const n = Number(shares);
      if (!(Number.isInteger(n) && n >= 1 && n <= 100000)) throw new ChatTradeError("The size must be a whole number of shares.");
      item = { id: `a${id8()}`, kind, phrase: p, shares: n, at: new Date(this.now()).toISOString(), by };
    } else throw new ChatTradeError("Remember a stock name or a size.");
    this._st.aliases = [...this._st.aliases.filter((/** @type {Alias} */ a) => a.phrase.toLowerCase() !== p.toLowerCase()), item].slice(-100);
    this._save();
    this._audit("remember", { item }, by);
    this.publish();
    return { aliases: this._st.aliases };
  }

  forgetAlias(/** @type {string} */ id, /** @type {string} */ by = "") {
    this._st.aliases = this._st.aliases.filter((/** @type {Alias} */ a) => a.id !== String(id));
    this._save();
    this._audit("alias_removed", { id }, by);
    this.publish();
    return { aliases: this._st.aliases };
  }
}

module.exports = { ChatTrade, ChatTradeError, PANEL, QUICK_ACTIONS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../ai/service").AiService>} AiService */
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("../market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("../riskguardian/engine").RiskGuardian>} RiskGuardian */
/** @typedef {InstanceType<typeof import("../trading/lease").TradingLease>} TradingLease */
/** @typedef {InstanceType<typeof import("../trading/service").TradingService>} TradingService */
/** @typedef {import("../market/service").ListsList} ListsList */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {Record<string, number | null>} CardCardControlSet */
/** @typedef {import("../types/chat").Control} CardCardControl */
/** @typedef {import("../types/chat").Card} CardCard */
/** @typedef {import("./controls").ScreenLinkOut} ScreenLinkOut */
/** @typedef {import("../types/chat").Flag} FinishCardFlag */
/** @typedef {import("../types/chat").Leg} FinishCardLeg */
/** @typedef {import("../types/chat").Card} FinishCard */
/** @typedef {import("../types/chat").Card} CloneOut */
/** @typedef {NonNullable<Awaited<ReturnType<ChatTrade["_controlFacts"]>>>} ControlFactsOut */
/** @typedef {import("../types/chat").Leg} VRow */
/** @typedef {import("../types/chat").Input} Input */
/** @typedef {import("../types/chat").Stop} Stop */
/** @typedef {{ on?: boolean, symbol?: string | null, side?: string, purpose?: string, quantity_mode?: string, quantity_value?: number, order_type?: string | null, price?: number | null, trigger_price?: null, iceberg_legs?: null, stop_loss_trigger?: number | null, inferred_fields?: string[], scope?: string, percent?: number | null, order_id?: string | null, about?: string, text?: string, options?: string[], from?: string, reason?: string, to?: string, question?: string, inputTokens?: number, outputTokens?: number, cacheReadTokens?: number, type?: string, dir?: string, tightness?: string, set?: CardCardControlSet, targetPct?: number, stopPct?: number, needed?: number, available?: number, source?: string, charges?: number, risk?: number, id?: string, touch?: number }} Shape */
/** @typedef {import("../types/chat").Leg} CloneLeg */
/** @typedef {{ docs: FileDocs, market: MarketService, trading: TradingService, ai: AiService, riskGuardian?: RiskGuardian | null, fetchImpl?: typeof globalThis.fetch, now?: () => number, log?: Log, publish?: () => unknown, toolClient?: ((spec: { provider?: string, model?: string, timeoutMs?: number }) => ToolClient) | null, lease?: TradingLease | null, tagWaitsMs?: number[] | null }} ConstructorArgs */
/** @typedef {import("../types/chat").Update} Shape2 */
/** @typedef {import("../types/chat").Leg} Leg */
/** @typedef {{ [field: string]: unknown }} Data */
/** @typedef {import("../types/chat").Question} Question */
/** @typedef {{ kind: string, symbol?: string, orderId?: string, ok: boolean, quantity?: number, error?: string, late?: boolean, note?: string }} Result */
/** @typedef {{ id?: string, at?: string, role?: string, text?: string, cards?: string[], question?: Question | null, decline?: { reason: string, text?: string } | null, offer?: Offer | null, simulated?: boolean, model?: string, ms?: number, cardId?: string, done?: boolean, links?: ScreenLinkOut[], handoff?: { to: string, question: string }, error?: string, eod?: boolean, link?: string }} Shape3 */
/** @typedef {import("../types/chat").Input} Input2 */
/** @typedef {import("../types/chat").Held} Shape5 */
/** @typedef {import("../types/chat").Waiting} Shape6 */
/** @typedef {{ card: FinishCard, leg: FinishCardLeg, order: Shape6 }} Shape7 */
/** @typedef {import("../types/chat").Book} LiveBookOut */
/** @typedef {{ shotId: string, symbol: string, side: string, quantity: number, price: number, stop: number, touch: number, mode: string }} Order */
/** @typedef {import("../types/chat").Flag} CloneFlag */
/** @typedef {import("../types/chat").Check} CloneCheck */
/** @typedef {NonNullable<ReturnType<ChatTrade["cardView"]>> & { opens: boolean }} CardViewOut */
/** @typedef {import("../types/chat").Terms} CardViewLegBefore */
/** @typedef {import("../types/chat").Terms} CardViewLegAfter */
/** @typedef {NonNullable<NonNullable<ReturnType<ChatTrade["cardView"]>>["legs"]>[number] & { before: CardViewLegBefore, after: CardViewLegAfter }} CardViewLeg */
/** @typedef {NonNullable<NonNullable<NonNullable<Awaited<ReturnType<ChatTrade["message"]>>>["reply"]>["question"]>} MessageReplyQuestion */
/** @typedef {NonNullable<NonNullable<NonNullable<Awaited<ReturnType<ChatTrade["message"]>>>["reply"]>["decline"]>} MessageReplyDecline */
/** @typedef {NonNullable<ReturnType<ChatTrade["settings"]>>} SettingsOut */
/** @typedef {{ id: string, by: string, startedAt: string, updatedAt: string, title: string, system: string, transcript: TranscriptRow[], messages: Shape3[], v: string }} Chat */
/** @typedef {{ role: string, text?: string, provider?: string, calls?: { id: string, name: string, input: Input }[], raw?: null, results?: { id: string, content: string, isError: boolean }[] }} TranscriptRow */
/** @typedef {{ tradingSwitch: string, switchLastChangedBy: string | null, automaticSchedule: string | null, zerodhaConnected: boolean, chatOrders: string, killSwitchLocked: boolean, riskGuardian: { mode: string, meaning?: string, changedOn?: string }, positions: Position[], unprotected: string[], error?: string, simulated?: boolean }} Out */
/** @typedef {{ symbol: string, side: string, quantity: number, average: number, last: number, stopOrdersWaiting: unknown[], sharesCoveredByStops: number, guardian: { stop: number | null, stage?: string, distanceRupees: number | null, restsAtZerodha: boolean } | null, protected: boolean }} Position */
/** @typedef {{ live: Shape5[], paper: Shape5[], pending: number }} Out2 */
/** @typedef {{ ready: boolean, reason?: string, provider?: string, providerName?: string, model?: string, down?: boolean, lastError?: string }} ModelStateResult */
/** @typedef {{ card: CardSeen, replaced?: CardSeen, refused?: string, question?: { text: string, options: string[] } | null }} EditResult */
/** @typedef {import("../types/chat").Book} Book */
/** @typedef {import("../types/chat").Offer} Offer */
/** @typedef {import("./controls").Shape} ControlFacts */
/** @typedef {import("../types/chat").Prepared} Prepared */
/** @typedef {{ id: string, kind: string, phrase: string, symbol?: string, shares?: number | null, at?: string, by?: string }} Alias */
/** @typedef {import("../types/chat").Card} Card */
/** @typedef {import("../types/chat").Waiting} Waiting */
/** @typedef {{ spec: { providerId: string, model: string, name: string }, turn: Function }} ToolClient */
/** @typedef {Omit<Card, "calls"> | null} CardSeen */
/** @typedef {import("./validate").Shape} CheckFacts */
/** @typedef {{ symbol: string, side: string, quantity?: number, action?: string, stopType?: string }} Want */
