"use strict";
// Trading: the account (funds, holdings, positions, orders, trades) and — only while the
// trading switch is ON — placing, modifying and cancelling orders, exiting positions and
// selling holdings. Built as a fallback for days when the Kite app or website is down but
// Zerodha's API still answers.
//
// Guard rails, all enforced here on the server (the page only mirrors them):
// - The switch. OFF by default; while it is off every route that would change anything
//   refuses with 423, whatever the page sends. Only the superadmin can turn it on.
// - Every order needs `confirm: true` and a fresh `clientRef`: a double click, a retried
//   request or a second tab cannot place the same order twice (the first answer is
//   returned again for two minutes).
// - A limit on quantity and on value per order, set on the page. An order that only
//   reduces what is already held (an exit) is not stopped by the value limit.
// - Market orders always carry Zerodha's market protection, so they become limit orders
//   at a bounded distance instead of filling at any price.
// - Every change and every order — accepted or refused — is written to an audit log.
//
// Nothing here runs by itself: no timer, no AI. The AI folder can read positions that the
// routes hand it, but it has no way to reach this module.

const path = require("path");
const crypto = require("crypto");
const { sessionFor, clockOf } = require("../market/session");
const { FileDocs } = require("../docs");
const { KiteError } = require("../market/kite");
const { KiteBroker } = require("./broker");
const { filledOf } = require("./checks"); // 1 Jan 2027
const { ReadCache } = require("./readcache"); // 6 Dec 2026: shared account reads (switch "brokerCache")
const { getCurrent: currentFlags } = require("../flags");
const { deadline } = require("../heal");
const { withPriority } = require("../kite-governor"); // 6 Dec 2026: this loop's Zerodha calls go first (the "trade" lane)
const risk = require("./risk");
const discipline = require("./discipline");
const { ClosedTrade, BY: CLOSED_BY } = require("./closedtrade"); // 1 Jan 2027: what still waits of a trade once it is closed
const shield = require("./lossshield"); // 27 Dec 2026: hard stops on new risk, on by default
const { sectorOf } = require("../market/sectors");
const { correlation } = require("../risk-gate");
const { greenDays } = require("./greendays");
const { greenToRed } = require("./greentored"); // 1 Jan 2027: every day in profit that ended at a loss
const { TradeJournal, excursion, EXC_V, chargeParts } = require("./journal");
const { chargesOf } = require("../riskguardian/limits");
const { dayCharges } = require("./daycharges"); // 8 Dec 2026: the day's charges & taxes and the net P&L beside the P&L

const EXCHANGES = ["NSE", "BSE", "NFO", "BFO", "MCX", "CDS", "BCD"];
const CASH = new Set(["NSE", "BSE"]);
const SIDES = ["BUY", "SELL"];
const TYPES = ["MARKET", "LIMIT", "SL", "SL-M"];
const PRODUCTS = ["CNC", "MIS", "NRML"];
const VARIETIES = ["regular", "amo"];
const ICEBERG = "iceberg"; // placed only by a caller inside the server (Chat Trade); changed and cancelled like the others
const OWN_STOP = Symbol("the stop an entry's own press approved"); // set by _sendStop, and by Chat Trade for the stop its confirmed card names: see _requireOn
const INTERNAL = Symbol.for("vpt.trading.internal"); // the mark that a request comes from code inside the server, not from a page
const VALIDITIES = ["DAY", "IOC"];
const SYMBOL_RE = /^[A-Z0-9][A-Z0-9&_.-]{0,39}$/;
const ORDER_ID_RE = /^[0-9A-Za-z]{4,40}$/;
const REF_RE = /^[A-Za-z0-9_-]{8,64}$/;
const LIVE = new Set(["OPEN", "TRIGGER PENDING", "AMO REQ RECEIVED", "OPEN PENDING", "VALIDATION PENDING", "PUT ORDER REQ RECEIVED", "MODIFY PENDING", "MODIFY VALIDATION PENDING"]);
const TAG = "vptdesk";
const TAG_RE = /^[A-Za-z0-9]{1,20}$/;
const REF_MS = 2 * 60000;
/** What was withdrawn for an exit, in words: a stop-loss, a target (a waiting limit exit), or both. */
const withdrawnWord = (/** @type {(KiteOrder | Withdrawn)[]} */ list) => {
  const o = list.map((c) => ("o" in c ? c.o : c));
  const targets = o.filter((x) => x.type === "LIMIT").length;
  return !targets ? "stop-loss" : targets === o.length ? "target" : "stop-loss and target";
};
const withdrawnIds = (/** @type {Withdrawn[]} */ changed) => {
  const of = (/** @type {boolean} */ limit) => changed.filter((c) => (c.o.type === "LIMIT") === limit).map((c) => c.o.id);
  return { ...(of(false).length ? { stopsWithdrawn: of(false) } : {}), ...(of(true).length ? { targetsWithdrawn: of(true) } : {}) };
};
const GONE_MS = 6000; // an order whose answer was lost and which the order book does not show this long after: it never arrived
/** Zerodha's "2026-12-28 10:15:07" is exchange time, whatever the server's own zone. */
const istMs = (/** @type {string} */ t) => {
  const x = String(t || "").replace(" ", "T");
  return Date.parse(/[+-]\d{2}:?\d{2}$|Z$/.test(x) ? x : `${x}+05:30`);
};
const DEFAULTS = { maxQty: 5000, maxValue: 500000, protection: -1 };

// 9 Dec 2026, the owner: "make Trading ON automatically at 9:15 AM on each trading day and make it turn Off by 3:15 PM on each
// trading day automatically. let user decide to manual turn on / off as per its own choice. on all weekends, market holidays keep
// this Trading OFF by default." The schedule moves the switch ONCE at each time (catching up after a restart while the window
// lasts); a change made by hand after that time is never undone the same day. It sends no order itself.
// 1 Jan 2027, the owner: "OFF time 3:25 PM karo". At 3:15 the switch went off before the server's own square-off at 3:20 (chattrade/
// engine.js, eodTick), so a position left open was closed by Zerodha, at a charge for each order. OFF is now Zerodha's own square-off time.
const AUTO_SWITCH = { enabled: true, on: "09:15", off: "15:25" };
const OLD_OFF = "15:15"; // the time before that: one kept from then is the old default, not a choice
const AUTO_BY = "the automatic schedule";
const hhmmOk = /** @param {string} [x] */ (x) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(x || ""));
const clock12 = (/** @type {string} */ hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
const weekdayOf = (/** @type {string} */ date) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d >= 1 && d <= 5;
};

class TradingError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "invalid", /** @type {number} */ status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const num = /** @param {string | number | null} [x] */ (x) => (x === "" || x === null || x === undefined ? NaN : Number(x));
const { round2, with2 } = require("../figures");
// 6 Dec 2026 (the closing rule): an order whose cancel is still being processed can still fill, so it still counts
const MAY_FILL = new Set([...LIVE, "CANCEL PENDING"]);
const OVER = new Set(["COMPLETE", "CANCELLED", "REJECTED"]);
const RG_TAG = /^RG[0-9A-Z]{7}$/; // the Risk Guardian's own orders (riskguardian/venue.js): protective by construction
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** The charges in rupees of an intraday share trade, in and out. */
function roundTrip(/** @type {string} */ exchange, /** @type {number} */ entry, /** @type {number} */ exit, /** @type {number} */ qty, /** @type {boolean} */ long) {
  const p = chargeParts({ exchange, turnoverBuy: (long ? entry : exit) * qty, turnoverSell: (long ? exit : entry) * qty, intraday: true });
  return p.brokerage + p.stt + p.exchange + p.sebi + p.gst + p.stamp;
}

class TradingService {
  /**
   * @param market  the MarketService: the day's Kite login and the live ticker come from it
   */
  /** @param docs  the record store (server/docs.js): the audit log is "trading/audit" */
  constructor(/** @type {ConstructorArgs} */ { dir, store, market, fetchImpl = globalThis.fetch, now = () => Date.now(), log = console, gapMs, docs }) {
    /** @type {Set<string>} */ this._excFailed = new Set(); // trades whose minute bars could not be read in this run
    this.dir = path.join(dir, "trading");
    this.docs = docs || store.docs || new FileDocs(dir);
    this.journal = new TradeJournal(this.docs);
    this.store = store;
    this.market = market;
    this.fetch = fetchImpl;
    this.now = now;
    this.log = log;
    this.gapMs = gapMs;
    /** @type {KiteBroker2 | null} */ this._broker = null;
    this._brokerKey = "";
    /** @type {Map<string, { at: number, promise: Promise<object> }>} */ this._refs = new Map(); // clientRef → { at, result | promise }
    /** @type {Map<string, Promise<void>>} */ this._exitQueue = new Map(); // "NSE:SBIN:MIS" → the tail of that position's exits, so they run one at a time (6 Dec 2026)
    /** @type {Map<string, ExitSent[]>} */ this._exitsSent = new Map(); // "NSE:SBIN:MIS" → [{ at, orderId, quantity, held }] for the last few seconds (6 Dec 2026)
    // 6 Dec 2026, the closing rule: the closing orders sent from here (exits, protective stops), so that once their position is
    // closed another way they are withdrawn before they can fire (sweep()); and how long to wait for Zerodha to show a change
    /** @type {Map<string, { key: string, side: string, at: number, typed?: boolean }>} */ this._closers = new Map(); // order id → { key, side, at }
    // 28 Dec 2026 (the order audit): exits whose stop-losses were withdrawn, until the exchange has taken them (order id → …); writes
    // whose answer never came back; orders this server knows; entries sent a moment ago with what they can lose
    /** @type {Map<string, ExitBack>} */ this._exitBacks = new Map();
    /** @type {Lost[]} */ this._lost = []; // sent, and the answer never came back
    /** @type {Set<string>} */ this._sentIds = new Set();
    /** @type {{ at: number, key: string, id: string, side: string, risk: number }[]} */ this._entries = [];
    /** @type {Promise<unknown>} */ this._entryGate = Promise.resolve();
    this._confirmWaits = gapMs === 0 ? [0, 0, 0] : [0, 250, 600, 1200];
    /** @type {((days: string[]) => unknown) | null} */ this.onJournalMatch = null; // set by the app: the Day book re-reads these days
    /** @type {((r: unknown) => unknown) | null} */ this.onJournalImport = null; // set by the app: new trades came in
    /** @type {InstanceType<typeof import("./livebook").LiveBook> | null} */ this.liveBook = null; // set by the app: the positions at streamed prices
    this.sweepAuto = false; // set by startSweeper(): sweep a moment after each fill or cancel Zerodha reports
    /** @type {() => string} */ this.parked = () => ""; // set by the app: why this server is not the live one (server/clone/standby.js); "" on every server never imported into
    /** @type {InstanceType<typeof import("./lease").TradingLease> | null} */ this.lease = null; // the trading lease (server/trading/lease.js): only its holder sweeps
    /** @type {Update[]} */ this._updates = []; // the latest order updates from Zerodha's stream
    /** @type {Map<string, Opened>} */ this._opened = new Map(); // 30 Dec 2026: order id → an intraday entry whose stop is not at the exchange yet (see _tellOpened)
    /** @type {Map<string, boolean>} */ this._stopChain = new Map(); // order id → true while a stop is being placed for it (see _autoStop)
    /** @type {Map<string, Opened>} */ this._stopping = new Map(); // order id → an entry whose stop is being placed just now (kept for a restart: see _recall)
    /** @type {Map<string, Opened>} */ this._resume = new Map(); // the same, read back after a restart: their stops are looked after at the next sweep
    /** @type {LostStop[]} */ this._lostStops = []; // closing orders whose answer never came back: the sweeper looks for them in the order book
    /** @type {LostSent[]} */ this._lostSent = []; // the same for entries and exits: what follows a sent order is done when it is found (see _findLostSent)
    /** @type {{ net: Position[], from: number, at: number } | null} */ this._seenNet = null; // the last positions read: { net, from, at } (see _heldAsSeen)
    /** @type {Set<string>} */ this._withdrawn = new Set(); // the orders DrishtiAI itself cancelled today (see cancelledHere)
    /** @type {Map<string, AutoStop>} */ this._autoStops = new Map(); // a stop's own order id → the entry it protects, until it is known to rest (see _stopRejected)
    // set by the app, each one only where the part of the desk behind it is there
    /** @type {((date: string) => unknown) | null} */ this.isTradingDay = null;
    /** @type {(() => Promise<Positions>) | null} */ this.livePositions = null;
    /** @type {((lock: Lock) => unknown) | null} */ this.onLock = null;
    /** @type {((lock: Lock) => unknown) | null} */ this.onShield = null;
    /** @type {((e: import("./discipline").EventT) => unknown) | null} */ this.onDiscipline = null;
    /** @type {((n: Notice) => unknown) | null} */ this.onNotice = null;
    /** From which minute this server closes a stock's open intraday position itself (chattrade/engine.js); null: it does not today. @type {((symbol: string, zerodhaMin: number) => number | null) | null} */
    this.ownSquareOff = null;
    /** Why an intraday entry would be closed again at once, this close to a circuit limit (chattrade/circuit.js); null: it would not. @type {((o: { exchange: string, symbol: string, side: string, product: string, variety?: string, price?: number | null, trigger?: number | null }) => Promise<string | null>) | null} */
    this.circuitBars = null;
    /** The watched positions' circuit limits, and where they are closed here. @type {(() => Record<string, unknown>) | null} */
    this.circuitView = null;
    /** @type {((o: Sent) => unknown) | null} */ this.onSent = null;
    /** @type {((symbol: string, side: string) => number | string | null | undefined) | null} */ this.planStop = null;
    /** @type {(() => boolean) | null} */ this.guardianLive = null;
    /** Does the Risk Guardian put a trailing stop behind every open intraday position (its "trail" mode, or Live)? @type {(() => boolean) | null} */
    this.guardianTrails = null;
    /** @type {((key: string, side?: string) => boolean) | null} */ this.stopWaived = null; // has the owner cancelled this position's stop? (riskguardian/engine.js waived)
    /** Is a stop that Chat Trade or the sniper places itself still on its way for this stock? @type {((symbol: string) => boolean) | null} */
    this.stopOwed = null;
    this.closedTrade = new ClosedTrade({
      log,
      mayTidy: () => this.tidies(),
      orders: () => this.orders(),
      waits: (o) => MAY_FILL.has(o.status) && o.status !== "CANCEL PENDING" && !/^AMO/.test(o.status) && o.variety !== "amo" && !o.parentId && this._pendingOf(o) > 0,
      picture: (p) => this._picture(p),
      inTurn: (key, fn) => this._oneAtATime(key, fn),
      cancel: (o, why) => this._send(CLOSED_BY, "cancel (the trade is closed)", { id: o.id, variety: o.variety || "regular", why }, () => this._client().cancel(o.variety || "regular", o.id)),
      notice: (n) => this.notice(n),
      ms: istMs,
    });
    /** @type {((symbol: string) => { text?: string }[] | null) | null} */ this.dayFlags = null;
    /** @type {((symbol: string) => string) | null} */ this.ownLine = null;
    /** @type {((o: { symbol: string, side: string, min: number }) => string) | null} */ this.ownWarn = null; // the owner's own losing record that fits an entry (app.js)
    /** @type {((order: PreTrade, by: string) => unknown) | null} */ this.preTrade = null;
    /** @type {Promise<ReturnType<typeof discipline.assess>["standing"]> | null} */ this._goalBusy = null;
    /** @type {{ at: number, out: ReturnType<typeof discipline.assess>["standing"] } | null} */ this._goalAt = null;
    /** @type {Set<(g: unknown) => unknown> | null} */ this._goalListeners = null;
    /** @type {Set<(ev: PushEvent) => unknown> | null} */ this._pushers = null;
    this._statusSoon = false;
    this._shieldFedAt = 0;
    /** @type {{ day: string, trades: KiteTrade[] } | null} */ this._shieldTrades = null;
    /** @type {string} */ this._fnoDay = "";
    /** @type {Set<string> | null} */ this._fno = null; // the stocks with futures: their square-off is earlier
    /** @type {Promise<Swept> | null} */ this._sweepRun = null;
    /** @type {NodeJS.Timeout | null} */ this._sweepTimer = null;
    /** @type {NodeJS.Timeout | null} */ this._sweepEvery = null;
    this.stopRetryMs = 1200;
    this.cancelLooks = [300, 900]; // a cancel whose answer was lost: the order book is read after these waits (ms)
    this.busyRetryMs = 1100;
    this.shieldRetryMs = 400; // before the Loss Shield calls the account unreadable (see _shieldJudge)
    this._recall();
    // 6 Dec 2026 (real-time rebuild): reads shared for a second between pages; any order update or write clears them
    this.readCache = new ReadCache({ now: this.now });
    /** @type {Set<(u: Update) => unknown>} */ this._listeners = new Set();
    // 6 Dec 2026 (real-time rebuild, switch "streamCatchup"): order updates and notices are numbered and the last EV_KEEP kept, so
    // a page that reconnects (a tab that slept, a network that dropped) is sent exactly what it missed — see catchUp()
    this._evBoot = crypto.randomBytes(4).toString("hex");
    this._evSeq = 0;
    /** @type {{ type: string, seq: number, payload: Update | Notice }[]} */ this._evRing = [];
    if (!this.store.data.trading) this.store.update((d) => (d.trading = { enabled: false, changedAt: null, changedBy: "", ...DEFAULTS }));
    // order updates arrive on the market-data socket as text frames
    if (market && market.ticker) {
      // 1 Jan 2027: in the trade lane. The socket keeps the mark of the page view that opened it, and what follows an order read a stored account.
      const news = (/** @type {any} */ m) => {
        const o = m.data;
        if (this.readCache) this.readCache.invalidate("order-update");
        const filled = filledOf(o);
        const u = { at: new Date(this.now()).toISOString(), id: String(o.order_id || ""), status: String(o.status || ""), symbol: o.tradingsymbol || "", side: o.transaction_type || "", filled: filled || 0, quantity: Number(o.quantity) || 0, average: Number(o.average_price) || 0, message: o.status_message || "", exchange: o.exchange || "", product: o.product || "" };
        if (filled === null) this._readUpdate(u).catch(() => {});
        else this._heard(u);
      };
      market.ticker.on("text", (m) => {
        if (m && m.type === "order" && m.data) withPriority("trade", () => news(m));
      });
    }
  }

  /** An order's news, to the pages, the journal and the stops. */
  _heard(/** @type {Update} */ u) {
    this._number("order", u);
    this._updates.unshift(u);
    this._updates.length = Math.min(this._updates.length, 50);
    for (const fn of this._listeners) fn(u);
    if (u.status === "REJECTED" && !(Number(u.filled) > 0)) this._shieldRejected(u.id);
    this._stopRejected(u);
    this._tellOpened(u);
    if (Number(u.filled) > 0 || u.status === "COMPLETE" || u.status === "CANCELLED" || u.status === "REJECTED") this._sweepSoon();
    if (this.sweepAuto && Number(u.filled) > 0) this.closedTrade.soon();
  }

  /**
   * 1 Jan 2027: an update whose filled count could not be read. Taken as 0 it said that a part-filled entry, cancelled for the rest, had
   * bought nothing: its stop never went and nobody was told. The order book has the count; until it answers, nothing is said of the fill.
   */
  async _readUpdate(/** @type {Update} */ u) {
    this._sweepSoon();
    const o = (await this.orders()).find((/** @type {{ id?: string | number }} */ x) => String(x.id) === u.id);
    if (o) this._heard({ ...u, status: String(o.status || u.status), filled: Number(o.filled) || 0, quantity: Number(o.quantity) || Number(u.quantity), average: Number(o.average) || Number(u.average) });
  }

  /* --------------------------------------------------------------- state */

  /**
   * The closing orders sent from here, and the entries still without a stop, as they stood before a restart (31 Dec 2026). They lived
   * in memory alone: after a restart in market hours a stop whose position was closed another way was no longer withdrawn, and could
   * open one the other way; and an entry that filled afterwards was never said to have no stop-loss.
   */
  _recall() {
    const kept = this.store.data.trading?.following;
    if (!kept) return;
    if (kept.day !== shield.istDay(this.now())) {
      // 1 Jan 2027: an after-market entry fills on the next session. It was forgotten with its day, so nothing said then that it was open
      // with no stop at the exchange. Kept for five days (a weekend with holidays); the order book says when it is over.
      for (const [id, e] of Object.entries(kept.opened || {})) if (e && e.symbol && e.side && e.amo && this.now() - e.at < 5 * 86400000) this._opened.set(id, e);
      return;
    }
    for (const [id, c] of Object.entries(kept.closers || {})) if (c && c.key && c.side) this._closers.set(id, { key: c.key, side: c.side, at: Number(c.at) || this.now(), ...(c.typed ? { typed: true } : {}) });
    for (const [id, e] of Object.entries(kept.opened || {})) if (e && e.symbol && e.side) this._opened.set(id, e);
    for (const id of Array.isArray(kept.withdrawn) ? kept.withdrawn : []) this._withdrawn.add(String(id));
    for (const [id, a] of Object.entries(kept.autoStops || {})) if (a && a.entry) this._autoStops.set(id, a);
    // 1 Jan 2027: the stops withdrawn for an exit that was still waiting: cancelled after a restart, the shares had none and nothing was said
    for (const [id, b] of Object.entries(kept.exitBacks || {})) if (b && b.ctx && b.ctx.key && Array.isArray(b.changed) && b.changed.length) this._exitBacks.set(id, b);
    // 1 Jan 2027: a stop that was on its way when the server stopped. It was counted as sent before it went, so after the restart the
    // shares had no stop and nothing was said. What was not finished is tried again: the closing rule refuses a second one.
    for (const [id, x] of Object.entries(kept.stopping || {})) {
      if (!x || !x.symbol || !x.side || !x.stop || !(x.want > (x.done || 0))) continue;
      const e = this._opened.get(id) || x;
      e.want = Math.max(e.want || 0, x.want);
      e.sent = x.done || 0;
      this._resume.set(id, e);
    }
  }

  _keepFollowing() {
    try {
      const following = { day: shield.istDay(this.now()), closers: Object.fromEntries(this._closers), opened: Object.fromEntries(this._opened), stopping: Object.fromEntries([...this._resume, ...this._stopping]), autoStops: Object.fromEntries(this._autoStops), withdrawn: [...this._withdrawn], exitBacks: Object.fromEntries([...this._exitBacks].map(([id, b]) => [id, { ...b, ctx: { ...b.ctx, away: undefined } }])) };
      this.store.update((d) => {
        d.trading = { ...this._state(), following };
      });
    } catch (err) {
      this.log.warn(`[trading] the closing orders could not be kept for a restart: ${err && err.message ? err.message : err}`);
    }
  }

  _state() {
    const s = { ...DEFAULTS, ...(this.store.data.trading || {}) };
    // a limit that is no number would let every order through: the default stands in for it (1 Jan 2027)
    if (!(s.maxQty >= 1)) s.maxQty = DEFAULTS.maxQty;
    if (!(s.maxValue >= 1)) s.maxValue = DEFAULTS.maxValue;
    if (!(s.protection === -1 || (s.protection > 0 && s.protection <= 100))) s.protection = DEFAULTS.protection;
    return s;
  }

  status() {
    const s = this._state();
    const k = this.market.kiteState();
    return {
      enabled: Boolean(s.enabled),
      changedAt: s.changedAt,
      changedBy: s.changedBy,
      limits: { maxQty: s.maxQty, maxValue: s.maxValue },
      protection: s.protection,
      connected: k.connected,
      user: k.user,
      updates: this._updates.slice(0, 20),
      streaming: Boolean(this.market.ticker && this.market.ticker.isLive()),
      // the risk guard's rules and today's lock, if any (the live standing needs Zerodha: riskStatus())
      risk: this._risk(),
      riskLock: this._riskLock(),
      shield: this._shield(), // 27 Dec 2026: the Loss Shield's limits and its lock, if any (the live standing: shieldStatus())
      shieldLock: this._shieldLock(),
      shieldDay: this._shieldLimits(), // 30 Dec 2026: the same limits in rupees, as far as today's capital is known
      auto: this.autoSwitch(), // 9 Dec 2026: the 9:15 AM ON / 3:25 PM OFF schedule
      cancelOnClose: s.cancelOnClose !== false, // 1 Jan 2027: what still waits of a closed trade is cancelled
    };
  }

  /* ------------------------------------------------- the switch's schedule (9 Dec 2026) */

  /** The schedule as the page shows it: { enabled, on, off, words, today: { trading, on, off } }. */
  autoSwitch() {
    const raw = this._state().autoSwitch || {};
    const cfg = { enabled: raw.enabled === undefined ? AUTO_SWITCH.enabled : Boolean(raw.enabled), on: hhmmOk(raw.on) ? raw.on : AUTO_SWITCH.on, off: hhmmOk(raw.off) && (raw.off !== OLD_OFF || raw.v === 2) ? raw.off : AUTO_SWITCH.off };
    const today = risk.istDay(this.now());
    const done = this._state().autoDone || {};
    return {
      ...cfg,
      words: `ON at ${clock12(cfg.on)} and OFF at ${clock12(cfg.off)} on NSE trading days; OFF on weekends and market holidays.`,
      today: { day: today, trading: this._tradingDay(today), on: done.day === today ? done.on || null : null, off: done.day === today ? done.off || null : null },
    };
  }

  /** Switch the schedule on or off (the owner's choice; the times stay 9:15 AM and 3:25 PM unless given). */
  setAutoSwitch(/** @type {{ enabled?: boolean, on?: string, off?: string }} */ { enabled, on, off } = {}, /** @type {string} */ by) {
    const cur = this.autoSwitch();
    if (on !== undefined && !hhmmOk(on)) throw new TradingError("Give the time as HH:MM (24-hour), for example 09:15.");
    if (off !== undefined && !hhmmOk(off)) throw new TradingError("Give the time as HH:MM (24-hour), for example 15:25.");
    const next = { enabled: enabled === undefined ? cur.enabled : Boolean(enabled), on: on || cur.on, off: off || cur.off };
    if (next.on >= next.off) throw new TradingError("The ON time must come before the OFF time.");
    this.store.update((d) => {
      d.trading = { ...this._state(), autoSwitch: { ...next, v: 2 } };
    });
    this._audit(by, "auto-switch", next, { ok: true });
    this.pushStatus();
    return this.status();
  }

  _tradingDay(/** @type {string} */ date) {
    try {
      return typeof this.isTradingDay === "function" ? Boolean(this.isTradingDay(date)) : weekdayOf(date);
    } catch (_) {
      return weekdayOf(date);
    }
  }

  /**
   * Move the switch when the schedule says (called every 20 s by the app; nothing in tests unless asked).
   * @returns "on" | "off" | "" — what it did now
   */
  autoSwitchTick(/** @type {number} */ now = this.now()) {
    const cfg = this.autoSwitch();
    if (!cfg.enabled) return "";
    const today = risk.istDay(now);
    const st = this._state();
    const done = st.autoDone && st.autoDone.day === today ? { ...st.autoDone } : { day: today };
    const at = (/** @type {string} */ hhmm) => Date.parse(`${today}T${hhmm}:00+05:30`);
    // a change by hand at or after `t` today is the person's choice: the schedule leaves it
    const byHand = (/** @type {number} */ t) => Boolean(st.changedAt && st.changedBy !== AUTO_BY && Date.parse(st.changedAt) >= t);
    const save = () =>
      this.store.update((d) => {
        d.trading = { ...this._state(), autoDone: done };
      });
    const iso = new Date(now).toISOString();
    let did = "";
    if (!this._tradingDay(today)) {
      // weekends and NSE holidays: OFF once at the start of the day (a later switch by hand stays)
      if (done.holiday) return "";
      done.holiday = iso;
      if (st.enabled && !byHand(at("00:00"))) {
        this.setSwitch(false, AUTO_BY);
        did = "off";
      }
      save();
    } else if (now >= at(cfg.off)) {
      if (done.off) return "";
      done.off = iso;
      if (st.enabled && !byHand(at(cfg.off))) {
        this.setSwitch(false, AUTO_BY);
        did = "off";
      }
      save();
    } else if (now >= at(cfg.on)) {
      if (done.on) return "";
      done.on = iso;
      if (!st.enabled && !byHand(at(cfg.on)) && !this.parked()) {
        this.setSwitch(true, AUTO_BY);
        did = "on";
      }
      save();
    }
    if (did) {
      this.pushStatus();
      this.notice({ level: "info", title: did === "on" ? "Trading is ON" : "Trading is OFF", text: did === "on" ? `Turned on by the schedule at ${clock12(cfg.on)}: orders from this site go to your Zerodha account.` : this._tradingDay(today) ? `Turned off by the schedule at ${clock12(cfg.off)}: buy, sell, exit and cancel from this site are refused until you turn it on. Only the stop you named with an entry still waiting goes when that fills. Kite itself still works.` : "No NSE session today: the schedule keeps trading off." });
    }
    return did;
  }

  /* ----------------------------------------------------------- risk guard */

  _risk() {
    return risk.cleanConfig({ ...risk.RISK_DEFAULTS, ...(this._state().risk || {}) });
  }

  _riskLock() {
    const l = this._state().riskLock;
    return l && l.day === risk.istDay(this.now()) ? l : null;
  }

  /** Where the account stands against the guard right now; locks the day on a breach. */
  async riskStatus() {
    const cfg = this._risk();
    const [{ net }, orders] = await Promise.all([this.positions(), this.orders()]);
    const dayPnl = net.reduce((/** @type {number} */ a, /** @type {Position} */ p) => a + (Number.isFinite(p.m2m) ? p.m2m : p.pnl), 0);
    const openSymbols = new Set(net.filter((/** @type {Position} */ p) => p.quantity !== 0).map((p) => `${p.exchange}:${p.symbol}`));
    const ordersToday = orders.filter((/** @type {KiteOrder} */ o) => o.status === "COMPLETE").length;
    const st = risk.standing({ cfg, lock: this._riskLock(), now: this.now(), dayPnl, ordersToday, openSymbols });
    if (cfg.enabled && st.breach && !st.lock) {
      const lock = { day: risk.istDay(this.now()), kind: st.breach.kind, reason: st.breach.reason, at: new Date(this.now()).toISOString() };
      this.store.update((d) => {
        d.trading = { ...this._state(), riskLock: lock };
      });
      this._audit("risk guard", "risk-lock", { dayPnl: Math.round(dayPnl) }, { ok: true, reason: lock.reason });
      this.log.log(`[trading] risk guard locked the day: ${lock.reason}`);
      st.lock = lock;
      // a message to the owner's phone, when notifications are set up (server/notify.js); never blocks
      if (typeof this.onLock === "function") Promise.resolve().then(() => this.onLock && this.onLock(lock)).catch(() => {});
    }
    return { ...st, config: cfg, openSymbols: [...openSymbols] };
  }

  setRisk(/** @type {import("./risk").RiskRules} */ input, /** @type {string} */ by) {
    const cur = this._risk();
    // the page saves figures only since 1 Jan 2027 (its switch is under Controls): on or off stays as it is unless it is named
    const next = risk.cleanConfig({ ...(input || {}), enabled: input && input.enabled !== undefined ? input.enabled : cur.enabled });
    if (this._riskLock() && risk.loosens(cur, next)) {
      throw new TradingError("The day is locked by the risk guard: limits can be tightened now, but not loosened or switched off until tomorrow.", "risk_locked", 409);
    }
    this.store.update((d) => {
      d.trading = { ...this._state(), risk: next };
    });
    this._audit(by, "risk-rules", next, { ok: true });
    return this.status();
  }

  /* --------------------------------------------- daily goal and profit protection */

  _discipline() {
    return discipline.cleanDiscipline(this._state().discipline || {});
  }

  setDiscipline(/** @type {import("./discipline").Settings} */ input, /** @type {string} */ by) {
    const next = discipline.cleanDiscipline({ ...this._discipline(), ...(input || {}) });
    this.store.update((d) => {
      d.trading = { ...this._state(), discipline: next };
    });
    this._audit(by, "daily-goal", next, { ok: true });
    this._goalAt = null; // the next read uses the new rules
    return next;
  }

  /**
   * Today's target, stop and profit protection (discipline.js), and the reminders they raise. The
   * page and the background watcher both ask: one read at a time, and a fresh answer is reused for
   * a few seconds, so a reminder is raised — and sent — once.
   */
  disciplineStatus() {
    const now = this.now();
    if (this._goalBusy) return this._goalBusy;
    if (this._goalAt && now - this._goalAt.at < 5000) return Promise.resolve(this._goalAt.out);
    this._goalBusy = this._discipline_()
      .then((out) => {
        this._goalAt = { at: this.now(), out };
        return out;
      })
      .finally(() => {
        this._goalBusy = null;
      });
    return this._goalBusy;
  }

  async _discipline_() {
    const cfg = this._discipline();
    const stored = this._state().disciplineDay || null;
    const today = discipline.istDay(this.now());
    // the margin is read once a day: the target must not move as the day's trades use margin
    // 9 Dec 2026: and again once in the session when it was read before 9:00 AM (it may be the last session's)
    const needFunds = !stored || stored.day !== today || !(stored.base > 0) || !(stored.baseAt >= discipline.sessionStart(today));
    // the live book (livebook.js) when the app has one: the positions at the streamed prices, so the
    // goal judges the P&L of this second, not of the last read
    const live = typeof this.livePositions === "function" ? this.livePositions : () => this.positions();
    const [positions, funds] = await Promise.all([live(), needFunds ? this.funds().catch(() => null) : null]);
    // 9 Dec 2026: is today an NSE trading day? (the app sets isTradingDay to NSE's calendar; weekdays otherwise)
    let session;
    try {
      session = typeof this.isTradingDay === "function" ? Boolean(this.isTradingDay(today)) : undefined;
    } catch (_) {
      session = undefined;
    }
    const out = discipline.assess({ cfg, day: stored, now: this.now(), funds, positions, session });
    if (JSON.stringify(out.day) !== JSON.stringify(stored)) {
      this.store.update((d) => {
        d.trading = { ...this._state(), disciplineDay: out.day };
      });
    }
    // read again: "turn all off" may have switched it off while the positions were being read, and the Risk guard came back ON (1 Jan 2027)
    if (this._discipline().applyToGuard && out.standing.available) this._goalToGuard(out.standing);
    this._shieldWatch(out.standing); // 27 Dec 2026: the same live reading keeps the Loss Shield's day lock (no extra read)
    this._keepDay(out);
    const mine = this._dayRecord(today);
    const lock = this._riskLock();
    Object.assign(out.standing, { pledge: mine && mine.pledge > 0 ? mine.pledge : null, done: Boolean(lock && lock.kind === "done") });
    if (out.fresh.length) {
      for (const e of out.fresh) this.log.log(`[trading] daily goal: ${e.title}`);
      if (cfg.notify && typeof this.onDiscipline === "function") for (const e of out.fresh) Promise.resolve().then(() => this.onDiscipline && this.onDiscipline(e)).catch(() => {});
    }
    // every open page gets the new standing at once (its reminders included), without waiting to poll
    if (this._goalListeners) for (const fn of this._goalListeners) Promise.resolve().then(() => fn(out.standing)).catch(() => {});
    return out.standing;
  }

  /* --------------------------------------------- green days: what each day's best was, and what was kept */

  _dayHistory() {
    const h = this._state().dayHistory;
    return Array.isArray(h) ? h : [];
  }

  _dayRecord(/** @type {string} */ day) {
    return this._dayHistory().find((r) => r.day === day) || null;
  }

  _putDay(/** @type {string} */ day, /** @type {Partial<DayBest>} */ change) {
    const old = this._dayRecord(day) || { day, peak: 0, peakAt: null, pnl: 0, at: 0, choices: [] };
    const next = { ...old, ...change };
    const list = [...this._dayHistory().filter((r) => r.day !== day), next].sort((a, b) => (a.day < b.day ? -1 : 1)).slice(-1500);
    this.store.update((d) => {
      d.trading = { ...this._state(), dayHistory: list };
    });
    return next;
  }

  /** Keep the day's best and where it stands: at once on a new best, otherwise at most once a minute. */
  _keepDay(/** @type {ReturnType<typeof discipline.assess>} */ out) {
    const s = out.standing;
    if (!s.available) return;
    const old = this._dayRecord(out.day.day);
    if (!old && !s.pnl && !s.peak) return; // nothing traded
    const now = this.now();
    if (old && Number(s.peak) <= old.peak && (now - old.at < 60000 || s.pnl === old.pnl)) return;
    this._putDay(out.day.day, { peak: s.peak, peakAt: s.peakAt, pnl: s.pnl, at: now, base: s.base });
  }

  /** Every day's best against its end, with what you chose when asked to collect. */
  greenDays() {
    const today = discipline.istDay(this.now());
    const days = this.journal.days({ fromDay: "2000-01-01", toDay: today }).days;
    const cfg = this._discipline();
    const out = greenDays({ days, records: this._dayHistory(), min: Math.max(100, cfg.posMinGain), today });
    const mine = this._dayRecord(today);
    return { ...out, note: cfg.note, today: mine ? { peak: mine.peak, pnl: mine.pnl, choices: mine.choices || [] } : null };
  }

  /** Every finished day of a period that stood in profit by `min` or more and ended at a loss, and what those days share. */
  async greenToRed(/** @type {{ fromDay?: string | null, toDay?: string, kind?: string, side?: string, setup?: string, min?: number }} */ { fromDay, toDay, kind = "", side = "", setup = "", min = 1 } = {}) {
    const today = discipline.istDay(this.now());
    // today is among them from 3:30 PM: with its trades as Zerodha has them, as the Journal reads them, not as the last capture left them
    if ((!toDay || toDay >= today) && this.now() >= Date.parse(`${today}T15:30:00+05:30`)) await this._tradesIn();
    const now = this.now();
    const span = { fromDay: fromDay || "2000-01-01", toDay: toDay && toDay < today ? toDay : today };
    const every = this.journal.days(span);
    const some = kind || side || setup ? this.journal.days({ ...span, kind, side, setup }) : every;
    // today counts once the session is over (3:30 PM): until then it has not ended
    const over = now >= Date.parse(`${today}T15:30:00+05:30`);
    const out = greenToRed({ ...span, days: some.days, counts: new Map(every.days.map((d) => [d.date, d.trips.length])), records: this._dayHistory(), min, skip: over ? "" : today, whole: !side && !setup && kind !== "delivery" });
    // days typed in by hand have no trade times: whether one was ever green is not known
    return { ...out, manual: every.manual.filter((m) => m.net < 0).length, liveSince: this._dayHistory()[0]?.day || null };
  }

  /**
   * Your answer to "collect your profit": "continue" (with the amount you promise to stop at) or "done" (stop for the day:
   * the risk guard locks NEW orders from this app until tomorrow; exits, cancels and stop changes always go through).
   * Nothing is bought or sold here.
   */
  async collectChoice(/** @type {{ choice?: string, pledge?: number | string }} */ input, /** @type {string} */ by) {
    const choice = input && input.choice === "done" ? "done" : input && input.choice === "continue" ? "continue" : null;
    if (!choice) throw new TradingError("Choose to stop for the day or to carry on.");
    const s = await this.disciplineStatus();
    if (!s || !s.available) throw new TradingError("Today's P&L is not known yet.", "no_data", 409);
    const day = discipline.istDay(this.now());
    const floor = choice === "continue" ? Math.max(0, Math.min(1e9, Math.round(Number(input.pledge) || 0))) : 0;
    const old = this._dayRecord(day);
    const entry = { at: new Date(this.now()).toISOString(), choice, pnl: s.pnl, ...(floor ? { pledge: floor } : {}) };
    this._putDay(day, { peak: s.peak, peakAt: s.peakAt, pnl: s.pnl, at: this.now(), base: s.base, pledge: floor, choices: [...((old && old.choices) || []), entry].slice(-40) });
    if (choice === "done" && !this._riskLock()) {
      const cur = this._risk();
      const reason = `You stopped for the day with today's P&L at ₹${s.pnl.toLocaleString("en-IN")}.`;
      this.store.update((d) => {
        d.trading = { ...this._state(), risk: { ...cur, enabled: true }, riskLock: { day, kind: "done", reason, at: entry.at } };
      });
    }
    this._goalAt = null;
    this._audit(by, `collect-${choice}`, { pnl: s.pnl, pledge: floor }, { ok: true });
    return { choice, pnl: s.pnl, pledge: floor || null, locked: Boolean(this._riskLock()) };
  }

  /** `send(standing)` whenever the daily goal is worked out again, until the returned function is called. */
  watchGoal(/** @type {(g: unknown) => unknown} */ send) {
    const all = this._goalListeners || (this._goalListeners = new Set());
    all.add(send);
    return () => all.delete(send);
  }

  /** With "lock at the target and the stop" on: the risk guard gets today's two figures. */
  _goalToGuard(/** @type {{ stop?: number, target?: number }} */ st) {
    const cur = this._risk();
    if (cur.enabled && cur.dailyLoss === st.stop && cur.profitLock === st.target) return;
    try {
      this.setRisk({ ...cur, enabled: true, dailyLoss: st.stop, profitLock: st.target }, "daily goal");
    } catch (_) {
      /* the day is locked: limits can be tightened, not loosened, until tomorrow */
    }
  }

  /** Throws when the guard refuses an order that would add risk. */
  async _guard(/** @type {Weighed} */ order) {
    const cfg = this._risk();
    if (!cfg.enabled) return;
    if (await this._reduces(order)) return; // getting out is never blocked
    const st = await this.riskStatus();
    const no = risk.refusal(st, cfg, { opening: true, symbol: `${order.exchange}:${order.symbol}`, openSymbols: new Set(st.openSymbols) });
    if (no) throw new TradingError(no.message, no.code, 423);
  }

  setSwitch(/** @type {boolean} */ on, /** @type {string} */ by) {
    const enabled = Boolean(on);
    this.store.update((d) => {
      d.trading = { ...this._state(), enabled, changedAt: new Date(this.now()).toISOString(), changedBy: by };
    });
    this._audit(by, enabled ? "switch-on" : "switch-off", {}, { ok: true });
    this.log.log(`[trading] switch turned ${enabled ? "ON" : "OFF"} by ${by}`);
    return this.status();
  }

  /** The switches the last "turn all off" switched off (trading/controls.js), or null. */
  allOffNote() {
    const n = this._state().allOff;
    return n && Array.isArray(n.ids) && n.ids.length ? n : null;
  }

  /**
   * Notes them. A second press on the same day adds to the first; a press on another day begins afresh, also one that found nothing
   * but Trading to turn off (Monday's seven were offered again on Friday; 1 Jan 2027); null forgets them.
   * `mode`: what a switch with more than one ON stood at, { trail: "live" }.
   */
  noteAllOff(/** @type {string[] | null} */ ids, /** @type {string} */ by = "", /** @type {Record<string, string>} */ mode = {}) {
    const was = this.allOffNote();
    const today = risk.istDay(this.now());
    const at = was ? Date.parse(was.at) : NaN; // a note without a time is an old one, not an error after everything is off
    const sameDay = Number.isFinite(at) && risk.istDay(at) === today;
    if (ids && !ids.length && (!was || sameDay)) return;
    const kept = ids && was && sameDay ? was : null;
    const next = ids && (ids.length || kept) ? { at: new Date(this.now()).toISOString(), ids: [...new Set([...(kept ? kept.ids : []), ...ids])], was: { ...(kept && kept.was), ...mode } } : null;
    this.store.update((d) => {
      d.trading = { ...this._state(), allOff: next };
    });
    if (ids && ids.length) this._audit(by, "all-off", { switches: ids.length }, { ok: true });
  }

  /** After a turn-back: only these stay noted (what could not be turned on), with the time of the press that switched them off. */
  leftAllOff(/** @type {string[]} */ ids) {
    const was = this.allOffNote();
    if (!was) return;
    const left = was.ids.filter((/** @type {string} */ id) => ids.includes(id));
    this.store.update((d) => {
      d.trading = { ...this._state(), allOff: left.length ? { ...was, ids: left } : null };
    });
  }

  setLimits(/** @type {{ maxQty: number | string, maxValue: number | string }} */ { maxQty, maxValue }, /** @type {string} */ by) {
    const q = Math.floor(num(maxQty));
    const v = Math.floor(num(maxValue));
    if (!(q >= 1 && q <= 1000000)) throw new TradingError("The quantity limit must be between 1 and 10,00,000.");
    if (!(v >= 1000 && v <= 100000000)) throw new TradingError("The value limit must be between ₹1,000 and ₹10 crore.");
    this.store.update((d) => {
      d.trading = { ...this._state(), maxQty: q, maxValue: v };
    });
    this._audit(by, "limits", { maxQty: q, maxValue: v }, { ok: true });
    return this.status();
  }

  /* ------------------------------------------------------------- the loss shield (27 Dec 2026) */
  // trading/lossshield.js: hard stops on NEW risk, on by default. Here it only ever refuses an order that adds risk; the
  // closing popups during a trade are the Exit Guard's (proposals of kind "protect"), which reads shieldFor() below.

  _shield() {
    return shield.clean(this._state().lossShield || {});
  }

  _shieldLock() {
    return shield.lockLive(this._state().lossShieldLock, this.now());
  }

  /** The capital the limits are a share of, without asking Zerodha: the owner's own figure, else the morning's margin as read today. */
  _shieldCapital() {
    const cfg = this._shield();
    if (cfg.capital > 0) return cfg.capital;
    const today = shield.istDay(this.now());
    const s = this._state();
    if (s.disciplineDay && s.disciplineDay.day === today && s.disciplineDay.base > 0) return s.disciplineDay.base;
    if (s.lossShieldDay && s.lossShieldDay.day === today && s.lossShieldDay.base > 0) return s.lossShieldDay.base;
    return null;
  }

  /** The most today, and one trade, may lose in rupees: { day, trade }, each null while the capital is not known or no limit is set. */
  _shieldLimits() {
    const cfg = this._shield();
    const st = shield.standing({ cfg, capital: this._shieldCapital(), now: this.now() });
    return cfg.enabled ? { day: st.day.limit, trade: st.trade.cap } : { day: null, trade: null };
  }

  async _shieldCapitalRead() {
    const have = this._shieldCapital();
    if (have) return have;
    const base = discipline.baseOf(await this.funds());
    if (!(Number(base) > 0)) return null;
    this.store.update((d) => {
      d.trading = { ...this._state(), lossShieldDay: { day: shield.istDay(this.now()), base } };
    });
    return base;
  }

  _shieldLockNow(/** @type {StandingBreach} */ breach) {
    const now = this.now();
    const lock = { kind: breach.kind, day: shield.istDay(now), week: shield.weekStart(now), reason: breach.reason, at: new Date(now).toISOString() };
    this.store.update((d) => {
      d.trading = { ...this._state(), lossShieldLock: lock };
    });
    this._audit("loss shield", "shield-lock", { kind: lock.kind }, { ok: true, reason: lock.reason });
    this.log.log(`[trading] loss shield: ${lock.reason}`);
    // a message to the owner's phone and a critical alert on every open page, when the app has wired them; never blocks
    if (typeof this.onShield === "function") Promise.resolve().then(() => this.onShield && this.onShield(lock)).catch(() => {});
    return lock;
  }

  /** The daily goal's live reading (the P&L of this second) also keeps the day's lock. */
  _shieldWatch(/** @type {ReturnType<typeof discipline.assess>["standing"]} */ s) {
    try {
      const cfg = this._shield();
      if (!cfg.enabled || !(cfg.dayLossPct > 0) || !s || !s.available || !Number.isFinite(s.pnl) || this._shieldLock()) return;
      const st = shield.standing({ cfg, capital: this._shieldCapital() || s.base, dayPnl: s.pnl, now: this.now() });
      if (st.breach) this._shieldLockNow(st.breach);
    } catch (err) {
      this.log.error("[trading] loss shield: the day's standing could not be judged:", err && err.message ? err.message : err);
    }
  }

  /**
   * Where the account stands against the shield now; locks the day (or the week) on a breach. It reads the positions,
   * today's trades and the journal. Nothing is sent. The day's figure is the P&L less the charges of the
   * orders already done today (setting `afterCharges`); `charges` says how much that was.
   */
  async shieldStatus() {
    const cfg = this._shield();
    const now = this.now();
    const today = shield.istDay(now);
    let capital = this._shieldCapital();
    if (!capital && cfg.enabled) capital = await this._shieldCapitalRead().catch(() => null);
    const live = typeof this.livePositions === "function" ? this.livePositions : () => this.positions();
    const { net, unsure } = await live();
    if (unsure) throw new TradingError("Zerodha's profit and loss for a position could not be read.", "unread", 503);
    let dayPnl = discipline.dayPnlOf(net);
    let charges = 0;
    try {
      // today's fills first, so a trade closed a minute ago counts (the journal is otherwise fed when a page reads it);
      // at most one read of Zerodha's trades in twenty seconds, so an order is not held up by it
      if (cfg.enabled && (cfg.streak > 0 || cfg.afterCharges || cfg.tradesPerDay > 0) && this.market.kiteAuth() && !(now - (this._shieldFedAt || 0) < 20000)) {
        this._shieldFedAt = now;
        const trades = await this.trades();
        this._shieldTrades = { day: today, trades };
        this.journal.ingestKite(trades);
      }
    } catch (_) {
      /* the journal as it stands */
    }
    if (cfg.afterCharges && this._shieldTrades && this._shieldTrades.day === today) {
      charges = chargesOf(this._shieldTrades.trades).total || 0;
      dayPnl -= charges;
    }
    /** @type {import("./journal").ClosedTrip[]} */ let trips = [];
    let weekPnl = null;
    try {
      // 31 Dec 2026: a holding of months sold this week is no day trade: its profit hid the week's losses from the limit, its loss
      // locked the week, and three such sales were "three losing trades in a row". F&O carried overnight still counts.
      trips = /** @type {import("./journal").ClosedTrip[]} */ (this.journal.trips({ from: Date.parse(`${shield.weekStart(now)}T00:00:00+05:30`) }).filter((t) => !t.open && (t.intraday || !CASH.has(t.exchange))));
      const earlier = trips.filter((t) => shield.istDay(Number(t.exitAt)) !== today).reduce((a, t) => a + (Number.isFinite(t.net) ? t.net : Number.isFinite(t.pnl) ? t.pnl : 0), 0);
      weekPnl = dayPnl + earlier;
    } catch (_) {
      trips = [];
    }
    const st = shield.standing({ cfg, capital, dayPnl, weekPnl, trips, openNow: (net || []).filter((/** @type {Position} */ p) => p.product === "MIS" && p.quantity !== 0).length, now, lock: this._shieldLock() });
    if (cfg.enabled && st.breach && !st.lock) st.lock = this._shieldLockNow(st.breach);
    return { ...st, charges, config: cfg, net };
  }

  /** New limits. While new positions are locked or cooling off they can be tightened, never loosened. */
  async setShield(/** @type {import("./lossshield").Input} */ input, /** @type {string} */ by) {
    const cur = this._shield();
    const next = shield.clean(input || {}, cur);
    if (shield.loosens(cur, next)) {
      const st = this._shieldLock() ? null : await this.shieldStatus().catch(() => null);
      if (this._shieldLock() || (st && (st.streak.cooling || st.trades.full))) {
        throw new TradingError("The Loss Shield is holding new positions back just now: its limits can be tightened, but not loosened or switched off until that ends.", "shield_locked", 409);
      }
    }
    this.store.update((d) => {
      d.trading = { ...this._state(), lossShield: next };
    });
    this._audit(by, "shield-rules", next, { ok: true });
    return { config: next };
  }

  /** The stops named with today's entries, by position (exchange:symbol:product). */
  _shieldStops() {
    const m = this._state().lossShieldStops;
    return m && m.day === shield.istDay(this.now()) && m.stops ? m.stops : {};
  }

  _shieldKeep(/** @type {Record<string, NamedStop>} */ stops) {
    this.store.update((d) => {
      d.trading = { ...this._state(), lossShieldStops: { day: shield.istDay(this.now()), stops } };
    });
  }

  /** 28 Dec 2026: a named stop belongs to one trade. Once its position has been seen open and is flat again, it is forgotten. */
  _shieldSeen(/** @type {Positions} */ p) {
    try {
      const stops = this._shieldStops();
      const keys = Object.keys(stops);
      if (!keys.length || !p || !Array.isArray(p.net)) return;
      const held = new Map(p.net.map((/** @type {Position} */ x) => [`${x.exchange}:${x.symbol}:${x.product}`, Number(x.quantity) || 0]));
      let changed = false;
      const next = { ...stops };
      for (const k of keys) {
        const open = Boolean(held.get(k));
        if (open && !next[k].seen) {
          next[k] = { ...next[k], seen: true };
          changed = true;
        } else if (!open && next[k].seen) {
          delete next[k];
          changed = true;
        }
      }
      if (changed) this._shieldKeep(next);
    } catch (_) {
      /* the stops stay as they are */
    }
  }

  /** The exchange refused an order that had named a stop: the position's earlier stop counts again, or none. */
  _shieldRejected(/** @type {string} */ orderId) {
    const stops = this._shieldStops();
    const key = Object.keys(stops).find((k) => orderId && stops[k].orderId === String(orderId));
    if (!key) return;
    const next = { ...stops };
    if (stops[key].prev) next[key] = { ...stops[key].prev, orderId: "", seen: true };
    else delete next[key];
    this._shieldKeep(next);
  }

  /**
   * What is open can still lose at its stops, with the entries still waiting and those sent a moment ago (28 Dec 2026: three
   * orders sent together used to pass where one of their size was refused). A stop resting at Zerodha counts first, then the
   * one named with the entry, then the assumed distance. Delivery is left out. Returns { loss, none: [symbols without a stop],
   * waiting: [keys not filled yet], legs: [{ key, symbol, side, loss }] } — legs: each on its own, for the sector rule (30 Dec 2026)
   */
  async _openRisk(/** @type {CleanOut} */ cfg, /** @type {string} */ except = "", /** @type {number | null} */ cap = null) {
    const [pos, book] = await Promise.all([this.positions().catch(() => null), this.orders().catch(() => [])]);
    const named = this._shieldStops();
    /** @type {Map<string, number>} */ const by = new Map();
    /** @type {Set<string>} */ const none = new Set();
    /** @type {Map<string, string>} */ const sides = new Map();
    const add = (/** @type {string} */ key, /** @type {number} */ x, /** @type {string} */ side) => {
      by.set(key, (by.get(key) || 0) + Math.max(0, x));
      sides.set(key, side);
    };
    const live = (book || []).filter((/** @type {KiteOrder} */ o) => LIVE.has(o.status) && o.product !== "CNC" && this._pendingOf(o) > 0);
    /** @type {Map<string, number>} */ const held = new Map();
    for (const p of (pos && pos.net) || []) {
      if (!p.quantity || p.product === "CNC") continue;
      const key = `${p.exchange}:${p.symbol}:${p.product}`;
      held.set(key, p.quantity);
      const long = p.quantity > 0;
      const last = p.last > 0 ? p.last : p.average;
      const mine = named[key] && (named[key].side === "BUY") === long ? named[key].stop : null;
      const mult = p.multiplier > 0 ? p.multiplier : 1;
      const side = long ? "BUY" : "SELL";
      // each resting stop covers its own shares at its own trigger, the nearest first (31 Dec 2026: a stop for ten shares of a hundred
      // used to count for all of them)
      let bare = Math.abs(p.quantity);
      const rests = live.filter((/** @type {KiteOrder} */ o) => `${o.exchange}:${o.symbol}:${o.product}` === key && this._isStop(o) && o.side === (long ? "SELL" : "BUY") && o.trigger > 0);
      for (const o of rests.sort((/** @type {KiteOrder} */ a, /** @type {KiteOrder} */ b) => (long ? b.trigger - a.trigger : a.trigger - b.trigger))) {
        const n = Math.min(bare, this._pendingOf(o));
        add(key, (long ? last - o.trigger : o.trigger - last) * n * mult, side);
        bare -= n;
      }
      const size = bare * mult;
      if (size > 0 && mine) add(key, (long ? last - mine : mine - last) * size, side);
      else if (size > 0) {
        // no stop at all: the assumed distance, but no more than one trade's cap, where the closing popup comes anyway
        none.add(p.symbol);
        add(key, Math.min((last * cfg.assumedStopPct * size) / 100, Number(cap) > 0 ? Number(cap) : Infinity), side);
      }
    }
    for (const o of live) {
      const key = `${o.exchange}:${o.symbol}:${o.product}`;
      const q = held.get(key) || 0;
      if (String(o.id) === except || this._closers.has(String(o.id)) || (q > 0 && o.side === "SELL") || (q < 0 && o.side === "BUY")) continue;
      const px = o.price > 0 ? o.price : o.trigger;
      if (!(px > 0)) continue;
      const stop = named[key] && named[key].side === o.side ? named[key].stop : null;
      if (!stop) none.add(o.symbol);
      add(key, (stop ? Math.abs(px - stop) : (px * cfg.assumedStopPct) / 100) * this._pendingOf(o), o.side);
    }
    // an entry sent in the last seconds that neither view shows yet
    const now = this.now();
    this._entries = this._entries.filter((e) => Math.abs(now - e.at) < 10000 && /* a clock set back must not hold them for ever */ e.id !== except);
    /** @type {Map<string, number>} */ const fresh = new Map();
    for (const e of this._entries) {
      fresh.set(e.key, (fresh.get(e.key) || 0) + e.risk);
      if (!sides.has(e.key)) sides.set(e.key, e.side);
    }
    for (const [key, x] of fresh) if (!by.has(key)) by.set(key, x);
    // intraday entries not filled yet: they count towards the trades of the day
    const waiting = [...by.keys()].filter((k) => !held.has(k) && k.endsWith(":MIS"));
    return { loss: round2([...by.values()].reduce((a, x) => a + x, 0)), none: [...none], waiting, legs: [...by].map(([key, x]) => ({ key, symbol: key.split(":")[1], side: sides.get(key), loss: round2(x) })) };
  }

  _shieldRemember(/** @type {Weighed} */ order, /** @type {number} */ stop, /** @type {string} */ orderId = "") {
    // the exchange's "rejected" can arrive before Zerodha's own answer to the order
    if (orderId && this._updates.some((u) => u.id === String(orderId) && u.status === "REJECTED" && !(Number(u.filled) > 0))) return;
    const key = `${order.exchange}:${order.symbol}:${order.product}`;
    const cur = this._shieldStops()[key] || null;
    // `prev`: an order the exchange then rejects gives the position back the stop it had; `seen`: the position has been seen open
    const stops = { ...this._shieldStops(), [key]: { stop: round2(stop), side: order.side, at: this.now(), orderId: orderId ? String(orderId) : "", seen: false, prev: cur ? { stop: cur.stop, side: cur.side, at: cur.at } : null } };
    const keep = Object.entries(stops).sort((a, b) => b[1].at - a[1].at).slice(0, 100);
    this.store.update((d) => {
      d.trading = { ...this._state(), lossShieldStops: { day: shield.istDay(this.now()), stops: Object.fromEntries(keep) } };
    });
  }

  /**
   * For the Exit Guard, on every look at a position, without asking Zerodha: what the shield would protect it at.
   * Returns { on: false } | { on: true, tradeCap, lock, stop, stopSide }
   */
  /** The stop the owner named with today's entry in that position ("NSE:SBIN:MIS"), whether or not the shield is on: { stop, side } or null. */
  namedStop(/** @type {string} */ key) {
    const named = this._shieldStops()[key] || null;
    return named && num(named.stop) > 0 ? { stop: named.stop, side: named.side } : null;
  }

  /** @returns {ShieldForResult} */
  shieldFor(/** @type {string} */ key) {
    const cfg = this._shield();
    if (!cfg.enabled || !cfg.exits) return { on: false };
    const capital = this._shieldCapital();
    const named = this._shieldStops()[key] || null;
    return { on: true, tradeCap: capital && cfg.tradeLossPct > 0 ? round2((capital * cfg.tradeLossPct) / 100) : null, lock: this._shieldLock(), stop: named ? named.stop : null, stopSide: named ? named.side : null };
  }

  /**
   * The shield's verdict on one order, or null when it is off or the account could not be read just now (an order is never
   * refused on a failed read: it might be the way out of a position).
   */
  async _shieldJudge(/** @type {Weighed} */ order, /** @type {Input} */ input, /** @type {number | null} */ refPrice, /** @type {string} */ except = "") {
    const cfg = this._shield();
    if (!cfg.enabled) return null;
    const view = { side: order.side, quantity: order.quantity, exchange: order.exchange, symbol: order.symbol, product: order.product, price: order.price || null, stop: num(input?.stop) > 0 ? num(input.stop) : null };
    // a way out is answered first and at once: a protective stop or an exit never waits for the day's figures
    if ((input && input.reduceOnly === true) || (await this._reduces(order))) return shield.judge({ cfg, st: null, order: view, reduces: true });
    // 31 Dec 2026: an account that cannot be read is no reason to let the order through unjudged. One more look, then a new
    // position is refused until the shield can measure it (lossshield.js unread). A way out was answered above.
    let st;
    try {
      st = await this.shieldStatus();
    } catch (_) {
      try {
        if (this.shieldRetryMs > 0) await sleep(this.shieldRetryMs);
        st = await this.shieldStatus();
      } catch (err) {
        const why = String((err && err.message) || err).replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "");
        return shield.unread(`Your positions could not be read from Zerodha${why ? ` (${why})` : ""}.`);
      }
    }
    if (shield.needsCapital(cfg) && !(Number(st.capital) > 0) && !st.lock && !st.breach) return shield.unread("Your capital could not be read from Zerodha, and none is set in the Loss Shield's settings.");
    // a stop order fills from its trigger on: the last price would read a sell-stop's own stop as "on the wrong side"
    if (!view.price && Number(order.trigger) > 0) view.price = order.trigger || null;
    if (!view.price) view.price = await this._pxFor(order, refPrice).catch(() => null);
    const counts = cfg.countOpen && st.day && st.day.limit;
    const alone = !(cfg.sectorMax > 0 || cfg.sectorLossPct > 0 || cfg.corrMax > 0) || order.product === "CNC";
    const read = counts || cfg.tradesPerDay > 0 || !alone ? await this._openRisk(cfg, except, st.trade.cap).catch(() => null) : null;
    const open = read && (counts ? read : { waiting: read.waiting, legs: read.legs });
    const alike = alone || !read ? null : await this._alike(cfg, view, read.legs);
    // the round trip's charges, out at the named stop: an intraday share order only (28 Dec 2026)
    const charges = order.product === "MIS" && (order.exchange === "NSE" || order.exchange === "BSE") && Number(view.price) > 0 && Number(view.stop) > 0 ? roundTrip(order.exchange, Number(view.price), Number(view.stop), order.quantity, order.side === "BUY") : null;
    const held = (st.net || []).find((/** @type {Position} */ p) => p.exchange === order.exchange && p.symbol === order.symbol && p.product === order.product && p.quantity !== 0) || null;
    let quote = null;
    if ((order.exchange === "NSE" || order.exchange === "BSE") && this.market && this.market.quotes) {
      try {
        quote = (await this.market.quotes([order.symbol])).quotes[order.symbol] || null;
      } catch (_) {
        quote = null;
      }
    }
    const last = quote && quote.last > 0 ? quote.last : held && held.last > 0 ? held.last : null;
    return shield.judge({ cfg, st, order: view, reduces: false, open, position: held ? { quantity: held.quantity, average: held.average, last } : null, quote, charges, sectorOf, alike });
  }

  /**
   * How far this stock's daily returns move with those of the positions open the same way: { symbol: correlation }. Asked only from
   * the third position on, from the stored daily candles, and never for long: what cannot be read in time is not judged.
   */
  async _alike(/** @type {CleanOut} */ cfg, /** @type {Sized} */ order, /** @type {OpenRiskOut["legs"]} */ legs) {
    const others = [...new Set(legs.filter((l) => l.side === order.side && l.symbol !== order.symbol).map((l) => l.symbol))];
    if (!(cfg.corrMax > 0) || others.length < shield.ALIKE_FROM || !this.market || typeof this.market.daily !== "function") return null;
    const closes = async (/** @type {string} */ s) => new Map(((await this.market.daily(s))?.candles || []).slice(-90).map((/** @type {{ t: string, c: number }} */ c) => [String(c.t).slice(0, 10), c.c]));
    /** @type {AlikeOut} */ const out = {};
    try {
      await deadline(
        (async () => {
          const mine = await closes(order.symbol);
          for (const s of others) {
            const its = await closes(s);
            const days = [...mine.keys()].filter((d) => its.has(d)); // the same sessions of both, whatever either is missing
            out[s] = correlation(days.map((d) => Number(mine.get(d))), days.map((d) => Number(its.get(d))));
          }
        })(),
        2500,
        "the daily closes"
      );
    } catch (_) {
      /* those read so far */
    }
    return out;
  }

  /**
   * 28 Dec 2026, for the sniper's checklist: would the Loss Shield take this entry, and at what size? It answers for a real order
   * and for a simulated one alike, and sends nothing. Returns { ok, qty, text, standing } — standing: it refuses every size now
   */
  async shieldFit(/** @type {{ symbol: string, side: string, quantity: number, price: number, stop: number }} */ { symbol, side, quantity, price, stop }) {
    const order = { exchange: "NSE", symbol, product: "MIS", side, quantity, price, trigger: 0, form: {} };
    const ask = (/** @type {number} */ q) => this._shieldJudge({ ...order, quantity: q }, { stop }, price);
    let res = await ask(quantity);
    if (!res) return this._shield().enabled ? { ok: false, qty: quantity, text: "The Loss Shield could not read the account just now.", standing: false } : { ok: true, qty: quantity, text: "The Loss Shield is off.", standing: false };
    let qty = quantity;
    if (!res.ok && res.code === "shield_loss" && res.risk && res.risk.maxQty >= 1 && res.risk.maxQty < quantity) {
      qty = res.risk.maxQty;
      res = (await ask(qty)) || res;
    }
    const last = res.checks.length ? res.checks[res.checks.length - 1].text : "";
    return { ok: res.ok, qty, text: res.ok ? last : res.message, standing: !res.ok && ["shield_day", "shield_week", "shield_cool", "shield_trades", "shield_sector", "shield_alike"].includes(res.code) };
  }

  /** Throws when the Loss Shield refuses an order that would add risk. */
  async _shieldGuard(/** @type {Weighed} */ order, /** @type {Input} */ input, /** @type {number | null} */ refPrice, /** @type {string} */ by, /** @type {string} */ except = "") {
    const res = await this._shieldJudge(order, input, refPrice, except);
    if (res && !res.ok) {
      this._audit(by, "shield-refused", { symbol: order.symbol, exchange: order.exchange, side: order.side, quantity: order.quantity, product: order.product }, { ok: false, code: res.code, error: res.message });
      throw new TradingError(res.message, res.code, 423);
    }
    return res;
  }

  /* ----------------------------------------------------------- audit log */

  _audit(/** @type {string} */ by, /** @type {string} */ action, /** @type {object} */ input, /** @type {object} */ result) {
    try {
      this.docs.append("trading/audit", { at: new Date(this.now()).toISOString(), by, action, input, result });
    } catch (err) {
      this.log.error("[trading] could not write the audit log:", err.message);
    }
    // every change worth an audit line (the switch, the limits, the guard and its lock, the goal, an
    // order) changes what the pages show: they are sent the new status at once
    this.pushStatus();
  }

  /* --------------------------------------------------- what the open pages are told */

  /** `send({ type: "status" | "notice", … })` for every change, until the returned function is called. */
  watchPush(/** @type {(ev: PushEvent) => unknown} */ send) {
    const all = this._pushers || (this._pushers = new Set());
    all.add(send);
    return () => all.delete(send);
  }

  _pushOut(/** @type {PushEvent} */ ev) {
    if (!this._pushers || !this._pushers.size) return;
    for (const fn of this._pushers) {
      try {
        fn(ev);
      } catch (_) {
        /* one page's failure is not another's */
      }
    }
  }

  /** The switch, the connection and the guard as they stand now, to every open page (coalesced). */
  pushStatus() {
    if (!this._pushers || !this._pushers.size || this._statusSoon) return;
    this._statusSoon = true;
    setImmediate(() => {
      this._statusSoon = false;
      let st = null;
      try {
        st = this.status();
      } catch (_) {
        return;
      }
      this._pushOut({ type: "status", status: st });
    });
  }

  /** A note for every open page (a popup): { level: info | warn | danger, title, text, symbol? }; `kind` and `entry` with _tellOpened's. */
  notice(/** @type {Notice} */ n = {}) {
    const title = String(n.title || "").slice(0, 120);
    const text = String(n.text || "").slice(0, 400);
    if (!title && !text) return;
    const notice = { level: ["info", "warn", "danger", "ok"].includes(String(n.level)) ? n.level : "info", title, text, symbol: n.symbol ? String(n.symbol).slice(0, 25) : "", at: new Date(this.now()).toISOString(), ...(n.entry ? { kind: n.kind, entry: n.entry } : {}), ...(n.placed ? { kind: n.kind, placed: n.placed } : {}) };
    this._number("notice", notice);
    this._pushOut({ type: "notice", notice });
    if (typeof this.onNotice === "function") {
      try {
        this.onNotice(notice);
      } catch (_) {
        /* the critical-alert list is a listener; its problem is its own */
      }
    }
  }

  /** Give an order update or a notice its number and keep it for pages that reconnect (6 Dec 2026). */
  _number(/** @type {string} */ type, /** @type {Update | Notice} */ payload) {
    payload.seq = ++this._evSeq;
    this._evRing.push({ type, seq: payload.seq, payload });
    if (this._evRing.length > 300) this._evRing.splice(0, this._evRing.length - 300);
    return payload.seq;
  }

  /** The event id a page remembers: "<boot>.<seq>" (a restart starts a new boot, so old numbers are never confused). */
  eventId(/** @type {number} */ seq) {
    return `${this._evBoot}.${seq}`;
  }

  /**
   * What a page that reconnects with `lastId` missed: { events: [{ type, payload }] } in order, or { resync: reason } when that
   * is unknowable (the server restarted, or more was missed than is kept) — the page then reads everything again.
   * @returns {{ events?: { type: string, payload: Update | Notice }[], resync?: string }}
   */
  catchUp(/** @type {string} */ lastId) {
    const m = /^([0-9a-f]{8})\.(\d+)$/.exec(String(lastId || ""));
    if (!m) return { events: [] };
    if (m[1] !== this._evBoot) return { resync: "restarted" };
    const last = Number(m[2]);
    if (last > this._evSeq) return { resync: "restarted" };
    const oldest = this._evRing.length ? this._evRing[0].seq : this._evSeq + 1;
    if (last + 1 < oldest) return { resync: "missed" };
    return { events: this._evRing.filter((e) => e.seq > last).map((e) => ({ type: e.type, payload: e.payload })) };
  }

  audit(/** @type {number} */ limit = 100) {
    return this.docs.tail("trading/audit", limit).reverse();
  }

  /**
   * One line in the audit log from a part of the desk that acts THROUGH this service (the Exit Guard's proposals, approvals and
   * outcomes — 5 Dec 2026). It writes a line and nothing else: no order is sent by this.
   */
  note(/** @type {string} */ by, /** @type {string} */ action, /** @type {object} */ input, /** @type {object} */ result) {
    this._audit(String(by || "desk").slice(0, 120), String(action || "note").slice(0, 80), input, result);
  }

  /* -------------------------------------------------------------- broker */

  _client() {
    const auth = this.market.kiteAuth();
    if (!auth) throw new TradingError("Zerodha is not connected. Log in to Kite on the Trading desk first.", "not_connected", 409);
    const key = `${auth.apiKey}:${auth.accessToken}`;
    if (!this._broker || this._brokerKey !== key) {
      this._broker = new KiteBroker({ ...auth, fetchImpl: this.fetch, ...(this.gapMs !== undefined ? { gapMs: this.gapMs } : {}) });
      this._brokerKey = key;
      // a new session: nothing read under the old one is handed out; every write (order, change, cancel, GTT) clears the reads
      if (this.readCache) {
        this.readCache.invalidate("session");
        this._broker.onWrite = () => this.readCache.invalidate("write");
      }
    }
    return this._broker;
  }

  /** The login in use right now, as one text (never logged): two of them differ when the owner logged in again in between. */
  _login() {
    const auth = this.market.kiteAuth();
    return auth ? `${auth.apiKey}:${auth.accessToken}` : "";
  }

  /** @template T @param {(b: KiteBroker2) => Promise<T>} fn @param {boolean} [again] @returns {Promise<T>} */
  async _call(fn, again = true) {
    const used = this._login();
    try {
      return await fn(this._client());
    } catch (err) {
      if (err instanceof KiteError && err.tokenExpired) {
        const cur = this._login();
        if (cur && cur !== used && again) return this._call(fn, false); // a late refusal of the login before this one
        if (cur === used) this.market.forgetSession();
        this._broker = null;
        throw new TradingError("The Kite session has expired. Log in to Kite again.", "not_connected", 409);
      }
      throw err;
    }
  }

  /* --------------------------------------------------------------- reads */

  /**
   * 6 Dec 2026: a read shared between callers for a second (trading/readcache.js), or straight to Zerodha with the switch off.
   * @template T
   * @param {string} kind
   * @param {(b: KiteBroker2) => Promise<T>} fn
   * @returns {Promise<T>}
   */
  _read(kind, fn) {
    if (this.readCache && currentFlags().on("brokerCache")) return this.readCache.get(kind, () => this._call(fn));
    return this._call(fn);
  }

  funds() {
    return this._read("funds", (b) => b.funds());
  }
  holdings() {
    return this._read("holdings", (b) => b.holdings());
  }
  /** @returns {Promise<Positions>} */
  positions() {
    const from = this.now();
    return this._read("positions", (b) => b.positions()).then((/** @type {Positions} */ p) => {
      if (p && Array.isArray(p.net)) this._seenNet = { net: p.net, from, at: this.now() };
      this._shieldSeen(p);
      return p;
    });
  }
  /**
   * The positions as an exit needs them (1 Jan 2027): when one line of Zerodha's answer cannot be read, the others still can be closed.
   * `lost`: the lines that could not be read ("NSE:SBIN:MIS"); there, what was last seen held, with the fills heard since, is used.
   */
  async _heldNow() {
    let known;
    try {
      return { net: (await this.positions()).net || [], lost: [] };
    } catch (err) {
      known = err && err.known;
      if (!known || !Array.isArray(known.net)) throw err;
    }
    const net = [...known.net];
    const lost = [];
    for (const key of known.lost) {
      const [exchange, symbol, product] = key.split(":");
      const quantity = this._heldAsSeen({ exchange, symbol, product });
      const row = quantity && this._seenNet ? this._seenNet.net.find((x) => x.exchange === exchange && x.symbol === symbol && x.product === product) : null;
      if (row) net.push({ ...row, quantity });
      else lost.push(key);
    }
    return { net, lost };
  }
  /** @returns {Promise<KiteOrder[]>} */
  orders() {
    return this._read("orders", (b) => b.orders());
  }
  /** @returns {Promise<KiteTrade[]>} */
  trades() {
    return this._read("trades", (b) => b.trades());
  }
  orderHistory(/** @type {string} */ id) {
    if (!ORDER_ID_RE.test(String(id || ""))) throw new TradingError("That is not an order id.");
    return this._call((b) => b.orderHistory(String(id)));
  }

  /** Everything the account screen shows, in one round trip. A part that fails says so. */
  async summary() {
    this._client(); // not connected → one clear error instead of five
    const parts = { funds: () => this.funds(), positions: () => this.positions(), holdings: () => this.holdings(), orders: () => this.orders(), trades: () => this.trades() };
    /** @type {Summary} */ const out = { at: new Date(this.now()).toISOString(), errors: {} };
    const put = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (out)); // each part under its own name
    await Promise.all(
      Object.entries(parts).map(async ([k, fn]) => {
        try {
          put[k] = await fn();
        } catch (err) {
          if (err instanceof TradingError && err.code === "not_connected") throw err;
          put[k] = (err && err.known) || null; // the lines that could be read, with the reason beside them
          out.errors[k] = err && err.message ? err.message : "failed";
        }
      })
    );
    out.status = this.status();
    out.squareOff = this._squareOffs((out.positions && out.positions.net) || []);
    const circuit = this.circuitView ? this.circuitView() : {};
    if (Object.keys(circuit).length) out.circuit = circuit;
    // 8 Dec 2026: the day's charges & taxes (an estimate by Zerodha's published rates) and the net P&L, from today's trades and
    // the positions at Zerodha's prices (trading/daycharges.js); null when the trades could not be read
    try {
      const net = (out.positions && out.positions.net) || [];
      const day = Math.round(net.reduce((/** @type {number} */ a, p) => a + (Number.isFinite(p.m2m) ? p.m2m : Number.isFinite(p.pnl) ? p.pnl : 0), 0) * 100) / 100;
      out.charges = Array.isArray(out.trades) && out.positions ? dayCharges({ trades: out.trades, positions: net, day }) : null;
    } catch (err) {
      out.charges = null;
      this.log.error("[trading] day charges:", err && err.message ? err.message : err);
    }
    // Zerodha only ever returns today's trades: keep each one in the journal as it is seen
    if (Array.isArray(out.trades)) {
      try {
        this.journal.ingestKite(out.trades);
      } catch (err) {
        this.log.error("[trading] journal:", err.message);
      }
    }
    return out;
  }

  /**
   * When Zerodha squares off each open intraday (MIS) stock position today (market/session.js: a stock in the F&O list has
   * a closing auction and goes earlier). The F&O list is read in the background and never holds the account up; until it
   * is known, a stock counts as being in it — the earlier time: early is safe, late is the broker's market order.
   * Returns { SYMBOL: { clock, min, cas, note } } — empty with no open MIS position on NSE or BSE
   */
  _squareOffs(/** @type {Position[]} */ net) {
    const mis = net.filter((p) => p.product === "MIS" && p.quantity !== 0 && CASH.has(p.exchange));
    if (!mis.length) return {};
    const today = risk.istDay(this.now());
    if (this._fnoDay !== today && this.market && typeof this.market.derivatives === "function") {
      this._fnoDay = today;
      Promise.resolve()
        .then(() => this.market.derivatives())
        .then((list) => {
          const set = new Set((list || []).filter((/** @type {{ n: string, y: string }} */ x) => x.y === "FUT").map((/** @type {{ n: string, y: string }} */ x) => x.n));
          if (set.size) this._fno = set;
          else this._fnoDay = "";
        })
        .catch(() => {
          this._fnoDay = ""; // asked again at the next read
        });
    }
    return Object.fromEntries(
      mis.map((p) => {
        const cas = this._fno ? this._fno.has(p.symbol) : true;
        const s = sessionFor(today, { cas });
        const own = this.ownSquareOff ? this.ownSquareOff(p.symbol, s.squareOffMin) : null;
        return [p.symbol, { clock: s.squareOffClock, min: s.squareOffMin, cas, ...(own === null ? {} : { ours: clockOf(own) }), note: `Zerodha squares off intraday (MIS) positions in ${p.symbol} automatically at ${s.squareOffClock}, and charges for each order it has to close itself. ${own === null ? "Be flat before that." : `If it is still open at ${clockOf(own)}, this server closes it, with the Trading switch ON.`}${s.unconfirmed ? ` ${s.unconfirmed}` : ""}` }];
      })
    );
  }

  /** The minute of today at which Zerodha squares off one stock, as the positions page shows it. */
  squareOffMinOf(/** @type {string} */ symbol) {
    const one = /** @type {Position} */ (/** @type {unknown} */ ({ symbol, exchange: "NSE", product: "MIS", quantity: 1 }));
    return this._squareOffs([one])[symbol].min;
  }

  /* --------------------------------------------------------------- journal */

  /** The journal, with today's trades brought in first when Zerodha is connected. */
  /**
   * Zerodha's own charges for the orders in the journal that have none yet — its virtual contract note, a calculation that
   * places nothing. Done in small batches; stops quietly at the first failure (the estimate stays for what is left).
   * Returns { done, left, error }
   */
  async refreshCharges(/** @type {{ limit?: number }} */ { limit = 100 } = {}) {
    if (!this.market.kiteAuth()) return { done: 0, left: this.journal.chargeQueue(100000).length, error: "Zerodha is not connected." };
    const queue = this.journal.chargeQueue(limit);
    let done = 0;
    /** @type {Set<string>} */ const days = new Set();
    let error = "";
    for (let i = 0; i < queue.length; i += 25) {
      const batch = queue.slice(i, i + 25);
      try {
        const rows = await this._call((b) => b.orderCharges(batch.map((q) => q.order)));
        if (!Array.isArray(rows) || rows.length !== batch.length) throw new Error("Zerodha's charge calculator answered with a different number of orders.");
        done += this.journal.setKiteCharges(batch.map((q, j) => ({ key: q.key, sig: String(q.sig), parts: rows[j].parts, total: rows[j].total })), this.now());
        for (const q of batch) days.add(q.day);
      } catch (err) {
        error = err && err.message ? err.message : String(err);
        break;
      }
    }
    // the Day book reads the days whose charges changed
    if (done && typeof this.onJournalMatch === "function") Promise.resolve().then(() => this.onJournalMatch && this.onJournalMatch([...days])).catch(() => {});
    return { done, left: this.journal.chargeQueue(100000).length, error };
  }

  async journalView(/** @type {import("./journal").Filters} */ filters) {
    await this._tradesIn();
    return this.journal.view(filters);
  }

  /** Today's trades from Zerodha into the journal, when connected: what is shown of today is then what was traded, not the last capture. */
  async _tradesIn() {
    if (!this.market.kiteAuth()) return;
    try {
      const trades = await this.trades();
      this.journal.ingestKite(trades);
      this.journal.markCaptured(new Date(this.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10), trades.length);
    } catch (_) {
      /* the stored journal is still worth showing */
    }
  }

  /**
   * MAE / MFE for recent closed NSE round trips that do not have them yet, from 1-minute bars
   * (Zerodha keeps about 60 days). Reads only.
   */
  async excursions(/** @type {{ limit?: number }} */ { limit = 25 } = {}) {
    const candidates = this._unmeasured();
    const todo = candidates.slice(-Math.max(1, Math.min(60, limit)));
    let done = 0;
    const failed = [];
    for (const t of todo) {
      try {
        const bars = await this.market.minuteBarsBetween(t.symbol, t.entryAt - 60000, Number(t.exitAt) + 60000);
        const e = excursion(t, bars);
        this.journal.setExcursion(t.key, e || { none: true });
        done += 1;
      } catch (err) {
        // a symbol Zerodha does not know (renamed, delisted) will never measure: note it and move on
        if (err && err.code === "unknown_symbol") this.journal.setExcursion(t.key, { none: true, reason: err.message });
        else this._excFailed.add(t.key);
        failed.push(`${t.symbol}: ${err.message}`);
      }
    }
    return { done, failed: [...new Set(failed)].slice(0, 5), left: candidates.length - todo.length };
  }

  /** The closed NSE round trips of the last 58 days whose price path is not measured yet (Zerodha keeps about 60 days of minute bars). */
  _unmeasured() {
    const since = this.now() - 58 * 86400000;
    return this.journal.trips({}).filter((t) => !t.open && (!t.exc || (!t.exc.none && t.exc.v !== EXC_V)) && t.exchange === "NSE" && t.entryAt >= since);
  }

  /**
   * 1 Jan 2027: how many trades the supervisor still has to measure by itself after the close (until then only the Journal's button
   * did it, so "how far your trades went against you" stayed empty). A trade that could not be read in this run of the server is not
   * asked for again until the next start or a press of the button.
   */
  excursionsBehind() {
    return this._unmeasured().filter((t) => !this._excFailed.has(t.key)).length;
  }

  /* --------------------------------------------------------------- writes */

  /**
   * 1 Jan 2027: `ownStop`, the stop that the press on an entry approved, still goes when it was the schedule that turned the switch off
   * (3:25 PM): an entry waiting then could fill until the square-off with no stop at all. Turned off by hand, nothing goes.
   */
  _requireOn(/** @type {boolean} */ ownStop = false) {
    const s = this._state();
    if (!s.enabled && !(ownStop && s.changedBy === AUTO_BY)) throw new TradingError("Trading is switched OFF. Turn the trading switch on to place, change or cancel orders.", "trading_off", 423);
  }

  /** Checks an order and turns it into Kite's parameters. Throws on anything doubtful. */
  /** @returns {FormOut} */
  _form(/** @type {Input} */ o) {
    const exchange = String(o.exchange || "").toUpperCase();
    const symbol = String(o.symbol || "").trim().toUpperCase();
    const side = String(o.side || "").toUpperCase();
    const type = String(o.type || "").toUpperCase();
    const product = String(o.product || "").toUpperCase();
    const validity = String(o.validity || "DAY").toUpperCase();
    const quantity = num(o.quantity);
    const price = num(o.price);
    const trigger = num(o.trigger);
    if (!EXCHANGES.includes(exchange)) throw new TradingError("Choose an exchange: NSE, BSE, NFO, BFO, MCX, CDS or BCD.");
    if (!SYMBOL_RE.test(symbol)) throw new TradingError("That is not a valid trading symbol.");
    if (!SIDES.includes(side)) throw new TradingError("The order must be a BUY or a SELL.");
    if (!TYPES.includes(type)) throw new TradingError("The order type must be MARKET, LIMIT, SL or SL-M.");
    if (!PRODUCTS.includes(product)) throw new TradingError("The product must be CNC (delivery), MIS (intraday) or NRML (F&O carry-forward).");
    if (product === "CNC" && !CASH.has(exchange)) throw new TradingError("CNC (delivery) is for NSE and BSE stocks. Use NRML or MIS for F&O.");
    if (product === "NRML" && CASH.has(exchange)) throw new TradingError("NRML is for F&O and commodities. Use CNC (delivery) or MIS (intraday) for stocks.");
    if (!VALIDITIES.includes(validity)) throw new TradingError("Validity must be DAY or IOC.");
    if (!(Number.isInteger(quantity) && quantity >= 1 && quantity <= 1000000)) throw new TradingError("The quantity must be a whole number above zero.");
    // 5 Dec 2026: a caller inside the server may mark its orders with a tag of its own (letters and digits, 20 at most — Kite's
    // rule), so it can find them again in the order book. Anything else, and every order from a page, carries the desk's tag.
    const tag = TAG_RE.test(String(o.tag || "")) ? String(o.tag) : TAG;
    /** @type {KiteForm} */ const form = { exchange, tradingsymbol: symbol, transaction_type: side, order_type: type, product, quantity: String(quantity), validity, tag };
    if (type === "LIMIT" || type === "SL") {
      if (!(price > 0)) throw new TradingError("A LIMIT or SL order needs a price above zero.");
      form.price = String(round2(price));
    }
    if (type === "SL" || type === "SL-M") {
      if (!(trigger > 0)) throw new TradingError("An SL or SL-M order needs a trigger price above zero.");
      form.trigger_price = String(round2(trigger));
    }
    if (type === "SL") {
      // a buy stop triggers on the way up and is filled at or below its limit; a sell stop the reverse
      if (side === "BUY" && trigger > price) throw new TradingError("For an SL buy, the trigger price must be at or below the limit price.");
      if (side === "SELL" && trigger < price) throw new TradingError("For an SL sell, the trigger price must be at or above the limit price.");
    }
    if (type === "MARKET" || type === "SL-M") {
      const p = o.protection === undefined || o.protection === null || o.protection === "" ? this._state().protection : num(o.protection);
      if (!(p === -1 || (p > 0 && p <= 100))) throw new TradingError("Market protection must be -1 (Zerodha's automatic limit) or a percentage above 0 and up to 100.");
      form.market_protection = String(p);
    }
    // 5 Dec 2026, for Chat Trade: an iceberg order (Zerodha splits it into legs at the exchange). Only when a caller inside the
    // server asks for it with its legs; LIMIT or SL only, 2 to 50 legs, as Zerodha takes them. The page's varieties are unchanged.
    if (String(o.variety || "") === ICEBERG) {
      // a request body is JSON and cannot carry this mark: only code inside the server can ask for an iceberg
      if (o[INTERNAL] !== true) throw new TradingError("The variety must be regular or amo (after-market order).");
      const legs = num(o.icebergLegs);
      if (!(type === "LIMIT" || type === "SL")) throw new TradingError("An iceberg order must be LIMIT or SL.");
      if (!(Number.isInteger(legs) && legs >= 2 && legs <= 50)) throw new TradingError("An iceberg order has 2 to 50 legs.");
      if (quantity < legs) throw new TradingError("An iceberg order needs at least one share a leg.");
      form.iceberg_legs = String(legs);
      form.iceberg_quantity = String(Math.ceil(quantity / legs));
      return { variety: ICEBERG, form, quantity, price: Number.isFinite(price) ? price : null, trigger: type === "SL" && Number.isFinite(trigger) ? trigger : null, side, exchange, symbol, product };
    }
    const variety = VARIETIES.includes(String(o.variety || "regular")) ? String(o.variety || "regular") : null;
    if (!variety) throw new TradingError("The variety must be regular or amo (after-market order).");
    return { variety, form, quantity, price: Number.isFinite(price) ? price : null, trigger: (type === "SL" || type === "SL-M") && Number.isFinite(trigger) ? trigger : null, side, exchange, symbol, product };
  }

  /**
   * What was held when the positions were last read today, with the fills heard since: signed, 0 when it cannot be said (1 Jan 2027).
   * Where a fill may or may not be in that read, the smaller holding is taken.
   */
  _heldAsSeen(/** @type {{ exchange: string, symbol: string, product: string }} */ { exchange, symbol, product }) {
    const s = this._seenNet;
    if (!s || shield.istDay(s.at) !== shield.istDay(this.now())) return 0;
    const row = s.net.find((/** @type {Position} */ x) => x.exchange === exchange && x.symbol === symbol && x.product === product);
    const q = row ? Number(row.quantity) || 0 : 0;
    const since = (/** @type {(t: number) => boolean} */ known) => {
      /** @type {Map<string, { side?: string, all: number, old: number }>} */ const by = new Map();
      for (const u of this._updates) {
        if (u.exchange !== exchange || u.symbol !== symbol || u.product !== product) continue;
        const o = by.get(u.id) || { side: u.side, all: 0, old: 0 };
        o.all = Math.max(o.all, Number(u.filled));
        if (known(Date.parse(String(u.at)))) o.old = Math.max(o.old, Number(u.filled));
        by.set(u.id, o);
      }
      return [...by.values()].reduce((n, o) => n + (o.side === "BUY" ? 1 : -1) * (o.all - o.old), q);
    };
    const [a, b] = [since((t) => t < s.from), since((t) => t <= s.at)];
    return a > 0 && b > 0 ? Math.min(a, b) : a < 0 && b < 0 ? Math.max(a, b) : 0;
  }

  /** Does this order only reduce what is already held? (then the value limit does not apply) */
  async _reduces(/** @type {{ exchange: string, symbol: string, product: string, side: string, quantity: number }} */ { exchange, symbol, product, side, quantity }) {
    try {
      const { net } = await this.positions();
      const p = net.find((/** @type {Position} */ x) => x.exchange === exchange && x.symbol === symbol && x.product === product && x.quantity !== 0);
      if (p && ((p.quantity > 0 && side === "SELL") || (p.quantity < 0 && side === "BUY")) && quantity <= Math.abs(p.quantity)) return true;
      if (product === "CNC" && side === "SELL") {
        const h = (await this.holdings()).find((x) => x.exchange === exchange && x.symbol === symbol);
        if (h && quantity <= h.quantity + h.t1) return true;
      }
    } catch (_) {
      // 1 Jan 2027: positions that cannot be read made a sale of what is held look like a new short, and the Loss Shield refused the
      // owner's own way out at the one moment it is needed. What was last seen held decides then.
      const q = this._heldAsSeen({ exchange, symbol, product });
      return ((q > 0 && side === "SELL") || (q < 0 && side === "BUY")) && quantity <= Math.abs(q);
    }
    return false;
  }

  /**
   * The price an order's value is judged at when it carries none of its own (MARKET, SL-M). 3 Dec 2026 (safety review): the
   * page's reference price used to be the only one, so an order sent without it — from a script, or by WhatsApp — skipped the
   * value limit. Now the server finds the price itself: a stop order's trigger, the streamed last price, else Zerodha's own
   * last price. The page's figure still counts, and the HIGHEST of what is known is used. Reads only.
   * @returns a price, or null when none could be found
   */
  async _pxFor(/** @type {Sized} */ order, /** @type {number | null} */ refPrice) {
    /** @type {number[]} */ const known = [];
    if (order.trigger && order.trigger > 0) known.push(order.trigger);
    if (refPrice && refPrice > 0) known.push(refPrice);
    let last = null;
    try {
      const q = order.exchange === "NSE" && this.market && typeof this.market._liveQuote === "function" ? this.market._liveQuote(order.symbol) : null;
      if (q && q.last > 0) last = q.last;
    } catch (_) {
      last = null;
    }
    if (!last && !(Number(order.trigger) > 0)) {
      try {
        const key = `${order.exchange}:${order.symbol}`;
        const got = await this._call((b) => b.ltp([key]));
        if (got && got[key] > 0) last = got[key];
      } catch (err) {
        if (err instanceof TradingError && err.code === "not_connected") throw err; // said as it is, not as "no price"
      }
    }
    if (last && last > 0) known.push(last);
    return known.length ? Math.max(...known) : null;
  }

  async _limits(/** @type {Sized} */ order, /** @type {number | null} */ refPrice) {
    const s = this._state();
    if (order.quantity > s.maxQty) {
      if (!(await this._reduces(order))) throw new TradingError(`The quantity ${order.quantity} is above your limit of ${s.maxQty} per order. Raise the limit on the page if this is intended.`, "over_limit", 422);
    }
    let px = order.price || null;
    if (!px) {
      // no price of its own: the server's own reading (never the page's word alone), and no silent pass when there is none
      px = await this._pxFor(order, refPrice);
      if (!px && !(await this._reduces(order))) {
        throw new TradingError("This order's value could not be checked against your per-order limit: Zerodha gave no price for it just now. Try again in a moment, or send it as a LIMIT order.", "no_price", 503);
      }
    }
    if (px && order.quantity * px > s.maxValue) {
      if (!(await this._reduces(order))) throw new TradingError(`This order is worth about ₹${Math.round(order.quantity * px).toLocaleString("en-IN")}, above your limit of ₹${s.maxValue.toLocaleString("en-IN")} per order. Raise the limit on the page if this is intended.`, "over_limit", 422);
    }
  }

  /**
   * Runs one write once per clientRef; a repeat within two minutes gets the first answer.
   * @template {object} T
   * @param {string | undefined} ref
   * @param {() => Promise<T>} fn
   * @param {{ keepUncertain?: boolean }} [opts]
   * @returns {Promise<T & { repeated?: boolean }>}
   */
  async _once(ref, fn, { keepUncertain = false } = {}) {
    if (!ref || !REF_RE.test(String(ref))) throw new TradingError("Missing request reference. Reload the page and try again.");
    const now = this.now();
    for (const [k, v] of this._refs) if (now - v.at > REF_MS) this._refs.delete(k);
    const hit = this._refs.get(ref);
    if (hit) return { .../** @type {T} */ (await hit.promise), repeated: true };
    const promise = fn();
    this._refs.set(ref, { at: now, promise });
    try {
      return await promise;
    } catch (err) {
      // a refused order can be corrected and sent again; one whose answer never came back may be at the exchange (28 Dec 2026)
      if (!(keepUncertain && err && err.uncertain)) this._refs.delete(ref);
      throw err;
    }
  }

  /**
   * 28 Dec 2026 (audit L1): an order whose answer never came back, sent again within two minutes. The order book decides: it is
   * there → refused, with its number; the book cannot be read → refused; not there → it goes. `again: true` sends it anyway.
   */
  async _notLost(/** @type {FormOut} */ order, /** @type {Input} */ input) {
    const now = this.now();
    this._lost = this._lost.filter((x) => now - x.at < REF_MS);
    if (input.again === true) return;
    const same = this._lost.find((x) => x.exchange === order.exchange && x.symbol === order.symbol && x.product === order.product && x.side === order.side && x.quantity === order.quantity);
    if (!same) return;
    let book;
    try {
      book = await this.orders();
    } catch (_) {
      throw new TradingError(`Your last ${order.side} ${order.quantity} ${order.symbol} got no answer from Zerodha, and the order book cannot be read just now. Nothing was sent: look in Kite first.`, "uncertain", 409);
    }
    // one the sweeper has found already is known by its number
    const hit = same.orderId ? book.find((/** @type {KiteOrder} */ o) => String(o.id) === same.orderId) || { id: same.orderId, status: "sent" } : book.find((/** @type {KiteOrder} */ o) => !this._sentIds.has(String(o.id)) && o.exchange === order.exchange && o.symbol === order.symbol && o.product === order.product && o.side === order.side && o.quantity === order.quantity && !(istMs(String(o.placedAt)) < same.at - 15000));
    if (!hit) return;
    throw new TradingError(`Your last ${order.side} ${order.quantity} ${order.symbol} did reach Zerodha: order ${hit.id}, ${hit.status}. Nothing more was sent. To buy or sell the same again, wait two minutes or change the quantity.`, "already_sent", 409);
  }

  /** @template {{ orderId?: string, gttId?: number }} T @param {string} by @param {string} action @param {{ transaction_type?: string, quantity?: string | number, tradingsymbol?: string, id?: string | number, variety?: string, why?: string, asked?: boolean }} order @param {() => Promise<T>} fn @returns {Promise<T>} */
  async _send(by, action, order, fn) {
    const used = this._login();
    // 1 Jan 2027: a stop that DrishtiAI withdraws by itself (an exit's way out, a clean-up, the Guardian) is told apart from one the owner
    // cancelled, here or in Kite: see cancelledHere. Marked before it goes: Zerodha can report the cancel before it answers.
    const withdrawn = action.startsWith("cancel (") || (action === "cancel" && !order.asked) ? String(order.id) : "";
    const already = withdrawn && this._withdrawn.has(withdrawn); // a second cancel of one already accepted, or whose answer was lost
    if (withdrawn) this._withdrew(withdrawn);
    try {
      const r = await fn();
      if (withdrawn) this._keepFollowing();
      if (r && r.orderId) {
        this._sentIds.add(String(r.orderId));
        if (this._sentIds.size > 2000) this._sentIds.delete(String(this._sentIds.values().next().value));
      }
      this._audit(by, action, order, { ok: true, ...r });
      this.log.log(`[trading] ${action} by ${by}: ${[order.transaction_type, order.quantity, order.tradingsymbol || order.id].filter(Boolean).join(" ")} → ${r.orderId || "ok"}`);
      return r;
    } catch (err) {
      this._audit(by, action, order, { ok: false, error: err.message });
      if (withdrawn && !already && err instanceof KiteError && err.status && err.status < 500) this._withdrawn.delete(withdrawn); // refused outright: it still rests
      if (err instanceof KiteError && err.tokenExpired) {
        this._broker = null;
        const cur = this._login();
        if (cur && cur !== used) throw new TradingError("The Kite login was renewed while this was on its way, and Zerodha refused the old one. Nothing was sent: press again.", "kite_refused", 409);
        this.market.forgetSession();
        throw new TradingError("The Kite session has expired. Log in to Kite again.", "not_connected", 409);
      }
      // 6 Dec 2026 (the in-depth test): a write whose answer never came back — Zerodha's gateway timing out (NetworkException,
      // a 5xx), the 15-second timeout here, a dropped connection — may well have reached the exchange. It used to be reported
      // as "Zerodha refused it", so Chat Trade said "Not sent" and the Exit Guard "No order is in the market" while the order
      // sat at Zerodha; asking again doubled the position. Such an answer is now UNCERTAIN (code "uncertain"), and callers
      // look the order up by its tag before saying anything. A definite refusal (Input, Order, Margin…) reads as before.
      if (this._uncertain(err)) {
        /** @type {TradingError & { uncertain?: boolean, busy?: boolean, kiteType?: string, kiteStatus?: number }} */ const e = new TradingError(`Zerodha did not confirm it (${err && err.message ? err.message : err}). The order may or may not have reached the exchange: check the order book before sending it again.`, "uncertain", 504);
        e.uncertain = true;
        e.kiteType = err instanceof KiteError ? err.type : err && err.name ? err.name : "";
        e.kiteStatus = err instanceof KiteError ? err.status : 0;
        throw e;
      }
      if (err instanceof KiteError) {
        /** @type {TradingError & { uncertain?: boolean, busy?: boolean, kiteType?: string, kiteStatus?: number }} */ const e = new TradingError(err.status === 429 ? "Zerodha turned it away: too many requests in one second. Nothing was sent; press again." : `Zerodha refused it: ${err.message}`, "kite_refused", 422);
        if (err.status === 429) e.busy = true;
        throw e;
      }
      throw err;
    }
  }

  /** The stock's last price on the stream, for an NSE share; null when there is none. Never asks Zerodha. */
  _lastNow(/** @type {{ exchange: string, symbol: string }} */ { exchange, symbol }) {
    try {
      const q = exchange === "NSE" && this.market && typeof this.market._liveQuote === "function" ? this.market._liveQuote(symbol) : null;
      return q && q.last > 0 ? q.last : null;
    } catch (_) {
      return null;
    }
  }

  /**
   * 30 Dec 2026 (server/realfeedback.js, hung here by the app for the owner's account): an order went, with the price the page showed at
   * the press and the last price on the stream. What its fill gave away is measured against them later. It only takes a note: a
   * fault in it never reaches the order.
   */
  _tellSent(/** @type {{ orderId?: string } | null | undefined} */ r, /** @type {FormOut} */ order, /** @type {{ at: number, last: number | null, shown?: number | string | null, opens?: boolean, mixed?: boolean }} */ { at, last, shown = null, opens = false, mixed = false }) {
    if (typeof this.onSent !== "function" || !r || !r.orderId || order.variety === "amo") return; // an after-market order fills tomorrow
    const f = order.form;
    try {
      this.onSent({ id: String(r.orderId), at, exchange: order.exchange, symbol: order.symbol, side: order.side, product: order.product, type: f.order_type, qty: Number(f.quantity) || 0, limit: num(f.price) || null, trigger: num(f.trigger_price) || null, shown: num(shown) > 0 ? num(shown) : null, last, opens: Boolean(opens), ...(mixed ? { mixed } : {}) });
    } catch (err) {
      this.log.warn(`[trading] the order's price was not noted: ${err && err.message ? err.message : err}`);
    }
  }

  /**
   * 30 Dec 2026: a stop-loss price to offer with an intraday share entry: the desk's own plan for this stock and side when it has one
   * (`planStop`, hung by the app), else as far from the price as the Loss Shield assumes when no stop is named. It is an offer on the
   * page: nothing is sent with it. Returns { price, from } | null
   */
  stopHint(/** @type {Omit<Sized, "quantity">} */ order, /** @type {number} */ px) {
    return this._stopHint(order, px);
  }

  async _stopHint(/** @type {Omit<Sized, "quantity">} */ order, /** @type {number | null} */ px) {
    if (order.product !== "MIS" || (order.exchange !== "NSE" && order.exchange !== "BSE") || !px || !(px > 0)) return null;
    const away = (/** @type {number} */ x) => ((order.side === "BUY" ? px - x : x - px) / px) * 100;
    const pct = this._shield().assumedStopPct;
    let plan = null;
    try {
      plan = typeof this.planStop === "function" ? num(this.planStop(order.symbol, order.side)) : null;
    } catch (_) {
      plan = null;
    }
    const own = plan !== null && plan > 0 && away(plan) >= 0.2 && away(plan) <= 5;
    const form = { trigger_price: String(round2(own && plan ? plan : px * (1 + ((order.side === "BUY" ? -1 : 1) * pct) / 100))) };
    await this._onStep({ exchange: order.exchange, symbol: order.symbol, side: order.side === "BUY" ? "SELL" : "BUY" }, form);
    return { price: num(form.trigger_price), from: own ? "the desk's plan for this stock" : `${pct}% from the price, the distance the Loss Shield assumes` };
  }

  /**
   * 30 Dec 2026: an intraday share entry went. Its stop is an order of its own, for the owner's own press after the fill: one resting
   * before it could open a position the other way. So every open page is told when it fills, with the stop to place, and an entry with
   * no stop named is said plainly and kept as a critical alert. Chat Trade places the stop it was given itself, and is left out.
   * @returns {Promise<{ stop: StopHintOut | null } | null>}
   */
  async _noteOpened(/** @type {{ orderId?: string } | null | undefined} */ r, /** @type {FormOut} */ order, /** @type {Input} */ input, /** @type {number | null} */ px, /** @type {string} */ by = "") {
    if (!r || !r.orderId || order.product !== "MIS" || (order.exchange !== "NSE" && order.exchange !== "BSE")) return null;
    const named = num(input.stop) > 0;
    if (named && input[INTERNAL] === true) return null;
    const hint = named ? { price: round2(num(input.stop)), from: "your plan" } : await this._stopHint(order, px).catch(() => null);
    const id = String(r.orderId);
    // the stop goes by itself at the fill only when the ticket asked for it with a stop on the losing side of the price (see _autoStop)
    // an after-market entry fills on another day, and BSE takes no stop-market order: there the stop waits for a press
    const auto = named && input.autoStop === true && order.variety !== "amo" && order.exchange === "NSE" && !(hint && px && px > 0 && (order.side === "BUY" ? hint.price >= px : hint.price <= px));
    this._opened.set(id, { exchange: order.exchange, symbol: order.symbol, side: order.side, product: order.product, quantity: order.quantity, named, stop: hint, ...(order.variety === "amo" ? { amo: true, at: this.now() } : {}), ...(auto ? { auto: true, by: String(by || ""), at: this.now() } : {}) });
    if (this._opened.size > 50) this._opened.delete(String(this._opened.keys().next().value));
    this._keepFollowing();
    const u = this._updates.find((x) => x.id === id && (OVER.has(x.status) || Number(x.filled) > 0)); // told before Zerodha's own answer
    if (u) this._tellOpened(u);
    return named ? null : { stop: hint };
  }

  /** Said at the first shares that fill (31 Dec 2026: an entry that filled in part and then waited was open with nothing said), and once
   *  more when the order is over, if more had filled by then. */
  _tellOpened(/** @type {Update} */ u) {
    const e = this._opened.get(u.id);
    const over = OVER.has(u.status);
    if (!e || !(over || Number(u.filled) > 0)) return;
    const quantity = Number(u.filled) > 0 ? Number(u.filled) : u.status === "COMPLETE" ? Number(u.quantity) : 0;
    if (e.auto) this._autoStop(u.id, e, quantity); // first: whatever ends the server now, the entry is on record in one place or the other
    if (over) this._opened.delete(u.id);
    const told = e.told || 0;
    if (!over && told) return;
    e.told = quantity;
    this._keepFollowing();
    if (!(quantity > told)) return;
    const at = Number(u.average) > 0 ? ` at ₹${u.average}` : "";
    const at0 = e.stop ? e.stop.price : null;
    const entry = { orderId: u.id, exchange: e.exchange, symbol: e.symbol, side: e.side, product: e.product, quantity, of: e.quantity || quantity, stop: e.stop ? e.stop.price : null, from: e.stop ? e.stop.from : "", named: e.named, ...(e.auto ? { auto: true } : {}) };
    // 31 Dec 2026: with the Risk Guardian in Live the stop is its to place. "Your stop is on its way" and "nothing limits the loss" stood beside
    // "the stop is left to the Risk Guardian"
    if (this._guardianHolds()) {
      if (!e.auto) this.notice({ level: "info", symbol: e.symbol, title: `${e.symbol}: filled, the Risk Guardian places the stop`, text: `${quantity} filled${at}. The Risk Guardian (Live) works out a stop for them and sends it now; its page shows where it rests.` });
      return;
    }
    // 1 Jan 2027: no stop follows while the owner has cancelled this position's, or has switched Trading off: that is said, not "it is being placed"
    const barred = e.auto || !this.guardianTrails || this.guardianTrails() !== true ? "" : this.stopWaived && this.stopWaived(`${e.exchange}:${e.symbol}:${e.product}`, e.side === "SELL" ? "short" : "long") ? "You cancelled the stop of this position, so none is placed for these shares either. To have it trailed again: Risk Guardian, on the Positions page." : !this._state().enabled ? "The Trading switch is OFF, so no stop can be placed from here. Protect the position in Kite." : "";
    if (barred) return this.notice({ level: "warn", symbol: e.symbol, title: `${e.symbol}: filled, no stop is placed`, text: `${quantity} filled${at}. ${barred}` });
    // 1 Jan 2027: a trailing stop follows by itself: no second press is asked for, and no alarm is raised for the second it takes
    if (!e.auto && this.guardianTrails && this.guardianTrails() === true) return this.notice({ level: "info", symbol: e.symbol, title: `${e.symbol}: filled, its trailing stop is being placed`, text: `${quantity} filled${at}. The server works out the stop from the way this stock moves and sends it now; you are told if it could not be placed.` });
    if (e.auto) this.notice({ kind: "stop-due", entry, level: "info", symbol: e.symbol, title: `${e.symbol}: filled, your stop is being placed`, text: `${quantity} filled${at}. Your stop at ₹${at0} is on its way to the exchange: you are told the moment it rests there, or if it could not be placed.` });
    else if (e.named) this.notice({ kind: "stop-due", entry, level: "info", symbol: e.symbol, title: `${e.symbol}: filled, place the stop`, text: `${quantity} filled${at}. Your stop at ₹${at0} is not at the exchange yet: “Place the stop” sends it.` });
    else this.notice({ kind: "no-stop", entry, level: "warn", symbol: e.symbol, title: `${e.symbol} is open with no stop-loss`, text: `${quantity} filled${at}, and no stop was named with the entry: nothing limits the loss at the exchange.${e.stop ? ` A stop at ₹${e.stop.price} is ${e.stop.from}.` : ""} “Place the stop” on the page sends one, or use Positions.` });
  }

  /**
   * 31 Dec 2026: the stop named with an entry goes to the exchange by itself at the fill, when the ticket asked for it (`autoStop`).
   * The press that sent the entry approved both, and the ticket says so. Until now the stop waited for a second press, and a fast fall
   * between the fill and that press met no stop at all. It is the very order “Place the stop” sends: a stop-market for the shares that
   * filled, marked reduceOnly, through every check an order passes, so it is refused rather than sent when it would close more than is
   * held. Shares that fill later get a stop of their own; those that fill while one is being sent share the next. With the Risk Guardian in Live it is left to the
   * Guardian, which places its own (two stops can both fire and open a position the other way). Whatever stops it is said as a
   * warning, kept as a critical alert, with “Place the stop” still one press away. Nothing is tried a second time by itself.
   */
  _autoStop(/** @type {string} */ id, /** @type {Opened} */ e, /** @type {number} */ quantity) {
    if (!(quantity > (e.want || 0)) || !e.stop || !(e.stop.price > 0)) return;
    e.want = quantity; // all that has filled so far
    this._stopLoop(id, e);
  }

  /** Is the Risk Guardian in Live, so that the stops are its to place? */
  _guardianHolds() {
    try {
      return typeof this.guardianLive === "function" && this.guardianLive() === true;
    } catch (_) {
      return false;
    }
  }

  /** Places what is still wanted of an entry's stop, one order at a time. */
  _stopLoop(/** @type {string} */ id, /** @type {Opened} */ e) {
    this._stopping.set(id, e); // kept until it is done, and `done` counts what was answered: a restart in between takes it up again
    this._keepFollowing();
    if (this._stopChain.has(id)) return; // the one being sent picks the new shares up when it is done: one order for them, not one a fill
    this._stopChain.set(id, true);
    (async () => {
      try {
        while ((e.want || 0) > (e.sent || 0)) {
          const upto = Number(e.want);
          const more = upto - (e.sent || 0);
          e.sent = upto; // counted before it goes: a second update for the same shares sends nothing
          await withPriority("trade", () => this._sendStop(id, e, more, upto));
          e.done = upto;
          this._keepFollowing();
        }
      } catch (err) {
        this.log.warn(`[trading] the stop of ${e.symbol} could not be said: ${err && err.message ? err.message : err}`);
      } finally {
        if (!((e.want || 0) > (e.done || 0))) this._stopping.delete(id);
        this._keepFollowing();
        this._stopChain.delete(id); // with the loop's last look, in one step: a fill heard after it starts a new one
      }
    })();
  }

  async _sendStop(/** @type {string} */ id, /** @type {Opened} */ e, /** @type {number} */ more, /** @type {number} */ quantity) {
    const stop = /** @type {StopHintOut} */ (e.stop); // _autoStop lets nothing through without one
    const side = e.side === "BUY" ? "SELL" : "BUY";
    // the page counts the shares a resting stop covers itself: it is told all that has filled, and in words how many are bare
    let send = more; // fewer when fewer are bare (below)
    const entry = { orderId: id, exchange: e.exchange, symbol: e.symbol, side: e.side, product: e.product, quantity, of: e.quantity || quantity, stop: stop.price, from: stop.from, named: true };
    // all that has filled by now, less the shares of this order that need no stop
    const failed = (/** @type {string} */ why) => this.notice({ kind: "stop-due", entry: { ...entry, quantity: Math.max(e.want || 0, quantity) - (more - send) }, level: "warn", symbol: e.symbol, title: `${e.symbol}: the stop was NOT placed`, text: `${send} ${e.symbol} ${send === 1 ? "has" : "have"} no stop at the exchange: ${why} “Place the stop” sends it, or close the position.` });
    const quiet = (/** @type {string} */ title, /** @type {string} */ text) => this.notice({ level: "info", symbol: e.symbol, title: `${e.symbol}: ${title}`, text });
    const order = (/** @type {number} */ n) => this.place({ exchange: e.exchange, symbol: e.symbol, side, product: e.product, type: "SL-M", quantity: send, trigger: stop.price, validity: "DAY", variety: "regular", reduceOnly: true, confirm: true, [OWN_STOP]: true, clientRef: `autostop-${id}-${quantity}${n ? `-${n}` : ""}`.slice(-64) }, e.by || "auto-stop");
    // a standby copy hears the live server's fills too: a stop from here would be the second one (server/clone/standby.js)
    if (this.parked()) return quiet("no stop is placed from the standby copy", `The live server looks after it. If you pressed this order here, place a stop for the ${more} that filled yourself.`);
    if (this.stopWaived && this.stopWaived(`${e.exchange}:${e.symbol}:${e.product}`, e.side === "SELL" ? "short" : "long")) return quiet("no further stop is placed", `You cancelled the stop of this position, so none is placed for the ${more} that filled since.`);
    if (this._guardianHolds()) return quiet("the stop is left to the Risk Guardian", `The Risk Guardian (Live) places its own stop for the ${more} that filled. A second one beside it could fire as well and open a position the other way.`);
    // the exchange refuses a stop the price has already passed, and says so only after accepting it: said here, before it is sent
    // 1 Jan 2027: the price on the stream, else Zerodha's within 0.7 s: a stop is never held up for a quote that does not come
    let last = this._lastNow(e);
    if (!last) {
      const q = await deadline((async () => this.market.quotes([e.symbol]))(), 700, "the price")
        .then((r) => (r && r.quotes ? r.quotes[e.symbol] : null))
        .catch(() => null);
      last = q && q.last > 0 ? q.last : null;
    }
    if (last && (side === "SELL" ? last <= stop.price : last >= stop.price)) return failed(`the price (₹${last}) is already beyond your stop (₹${stop.price}). Decide now:`);
    try {
      /** @type {OrderAnswer | undefined} */ let r;
      try {
        r = await order(0);
      } catch (err) {
        if (!(err && err.code === "would_open")) throw err;
        // a fill can be heard a moment before Zerodha's own books show it: they are read once more before it is believed
        await sleep(this.stopRetryMs);
        try {
          r = await order(1);
        } catch (e2) {
          // 1 Jan 2027: fewer are open than this entry filled (it closed a position the other way first, or some were sold meanwhile):
          // the stop goes for those that are, where it was refused outright and none had one
          const bare = e2 && e2.code === "would_open" ? await this._bareOf(e, side).catch(() => null) : null;
          if (bare === null || !(bare > 0 && bare < more)) throw e2;
          send = bare;
          r = await order(2);
        }
      }
      if (r && r.orderId) {
        this._autoStops.set(String(r.orderId), { entry: { ...entry, quantity: Math.max(e.want || 0, quantity) - (more - send) }, more: send, symbol: e.symbol, at: this.now() });
        if (this._autoStops.size > 50) this._autoStops.delete(String(this._autoStops.keys().next().value));
        // the exchange's refusal can be heard before Zerodha's answer to the order itself: then it was never at rest
        const refused = this._updates.find((x) => x.id === String(r.orderId) && x.status === "REJECTED");
        if (refused) return this._stopRejected(refused);
      }
      const moved = r && r.stepped ? (r.stepped.moved || []).find((m) => m.field === "trigger") : null; // onto the stock's own price step
      // `placed` lets a page take its "Place the stop" strip away at once, also when Zerodha's own word of the order is lost. It counts
      // every share this order settled, those that needed no stop too
      return this.notice({ kind: "stop-placed", placed: { orderId: String((r && r.orderId) || ""), entryId: id, quantity: more }, level: "ok", symbol: e.symbol, title: `${e.symbol}: stop-loss placed`, text: `A stop-market ${side === "SELL" ? "sell" : "buy"} of ${send} at ₹${moved ? moved.to : stop.price} rests at the exchange (order ${r && r.orderId}), for today only.` });
    } catch (err) {
      const msg = String((err && err.message) || err).replace(/\s+/g, " ").trim();
      if (err && err.code === "would_open") {
        // nothing is bare when the position is closed, or a stop placed by hand covers it already; otherwise it is a warning
        const bare = await this._bareOf(e, side).catch(() => null);
        if (bare === 0) return quiet("no second stop was placed", msg);
      }
      // it may be at the exchange: the sweeper looks for it, and says so when it is there
      if (err && err.uncertain && this._lostStops.length) this._lostStops[this._lostStops.length - 1].placed = { entryId: id, quantity: more, price: stop.price };
      return failed(err && err.uncertain ? "the answer never came back, so it may be there. Look in the Orders tab before pressing." : /[.!?]$/.test(msg) ? msg : `${msg}.`);
    }
  }

  /** How many held shares of this entry no resting closing order covers (0 when it is closed). */
  async _bareOf(/** @type {Opened} */ e, /** @type {string} */ side) {
    const pic = await this._picture(e);
    const closes = (pic.adjusted > 0 && side === "SELL") || (pic.adjusted < 0 && side === "BUY");
    if (!closes) return 0;
    return Math.max(0, Math.abs(pic.adjusted) - (pic.book ? this._waitingOn(pic, side) : 0));
  }

  /** The exchange refused a stop placed here after accepting it (a trigger the price had passed, a frozen stock): said as a warning. */
  _stopRejected(/** @type {Update} */ u) {
    const a = this._autoStops.get(String(u.id));
    if (!a || u.status !== "REJECTED") return;
    this._autoStops.delete(String(u.id));
    const why = String(u.message || "").replace(/\s+/g, " ").trim();
    this.notice({ kind: "stop-due", entry: a.entry, level: "warn", symbol: a.symbol, title: `${a.symbol}: the stop was REJECTED`, text: `${a.more} ${a.symbol} ${a.more === 1 ? "has" : "have"} no stop at the exchange: Zerodha rejected it${why ? ` (${why})` : ""}. “Place the stop” sends it again, or close the position.` });
  }

  /** An exit; sent once more after a second when Zerodha turned it away unread, for too many requests in one second (31 Dec 2026). */
  async _sendExit(/** @type {string} */ by, /** @type {string} */ action, /** @type {string} */ variety, /** @type {KiteForm} */ form) {
    const go = () => this._send(by, action, { variety, ...form }, () => this._client().place(variety, form));
    try {
      return await go();
    } catch (err) {
      if (!(err && err.busy === true)) throw err;
      await sleep(this.busyRetryMs);
      return go();
    }
  }

  /** Did this write fail without a definite answer from Zerodha? (then it may have gone through) */
  _uncertain(/** @type {Caught} */ err) {
    if (!err || err instanceof TradingError) return false;
    if (err instanceof KiteError && err.status === 429) return false; // too many requests: turned away at the door, never at the exchange
    if (err instanceof KiteError) return err.type === "NetworkException" || err.status === 0 || err.status >= 500;
    const name = String(err.name || "");
    const code = String(err.code || (err.cause && err.cause.code) || "");
    return name === "TimeoutError" || name === "AbortError" || /fetch failed|network|socket|time ?out|timed out|ECONNRESET|ETIMEDOUT|EPIPE|ECONNABORTED|ECONNREFUSED|UND_ERR/i.test(`${err.message || ""} ${code}`);
  }

  /**
   * The pre-trade check: what this order would need in margin and cost in charges (Zerodha's
   * own calculator), what is available, and whether the desk's own rules — the switch, the
   * per-order limits, the risk guard — would let it through. Nothing is sent or reserved,
   * and it works with the trading switch OFF. Each part that cannot be read says so.
   */
  async preview(/** @type {Input} */ input) {
    const order = this._form(input || {});
    const f = order.form;
    const stepped = await this._onStep(order, f);
    this._stepped(order, stepped);
    const refPrice = num(input?.refPrice) > 0 ? num(input.refPrice) : null;
    /** @type {Out} */ const out = { order: { exchange: order.exchange, symbol: order.symbol, side: order.side, product: order.product, type: f.order_type, quantity: order.quantity, variety: order.variety }, margin: null, charges: null, available: null, enough: null, value: null, reduces: false, checks: [] };
    const px = order.price || refPrice;
    if (px) out.value = round2(px * order.quantity);
    const check = (/** @type {string} */ id, /** @type {boolean} */ ok, /** @type {string} */ text) => out.checks.push({ id, ok, text });
    const rs = (/** @type {number} */ x) => `₹${Math.round(x).toLocaleString("en-IN")}`;

    if (stepped) check("step", true, `NSE trades this stock in steps of ₹${stepped.step.toFixed(2)}: ${stepped.moved.map((m) => `the ${m.field} goes as ₹${m.to.toLocaleString("en-IN")}, not ₹${m.from.toLocaleString("en-IN")}`).join("; ")}.`);
    check("switch", this._state().enabled, this._state().enabled ? "The trading switch is on." : "The trading switch is OFF: this order would be refused until you turn it on.");
    out.reduces = await this._reduces(order);
    try {
      const leg = { exchange: order.exchange, tradingsymbol: order.symbol, transaction_type: order.side, variety: order.variety, product: order.product, order_type: f.order_type, quantity: order.quantity, price: num(f.price) || 0, trigger_price: num(f.trigger_price) || 0 };
      const [m] = await this._call((b) => b.orderMargins([leg]));
      if (m) {
        if (m.required === null) throw new TradingError("Zerodha's margin calculator answered without the margin.");
        out.margin = round2(m.required);
        out.leverage = m.leverage;
        out.charges = { ...m.charges, total: round2(m.charges.total) };
      }
    } catch (err) {
      out.marginNote = err instanceof TradingError ? err.message : `Zerodha's margin calculator did not answer (${err.message}).`;
    }
    try {
      const funds = await this.funds();
      const seg = order.exchange === "MCX" ? funds.commodity : funds.equity;
      if (seg) out.available = round2(seg.net);
    } catch (_) {
      /* shown as unknown */
    }
    if (out.margin !== null && out.available !== null) {
      out.enough = out.reduces || out.margin <= out.available;
      check("funds", out.enough, out.enough ? (out.reduces ? "It closes or reduces what you hold." : `Margin needed ${rs(out.margin)} of ${rs(out.available)} available.`) : `Not enough margin: ${rs(out.margin)} needed, ${rs(out.available)} available.`);
    }
    try {
      await this._limits(order, refPrice);
      check("limits", true, "Inside your per-order limits.");
    } catch (err) {
      if (!(err instanceof TradingError)) throw err;
      check("limits", false, err.message);
    }
    // 31 Dec 2026: an intraday entry from the broker's square-off time is refused when sent, so the ticket says it before the press
    if (!out.reduces) {
      try {
        this._notAfterSquareOff(order);
      } catch (err) {
        if (!(err instanceof TradingError)) throw err;
        check("clock", false, err.message);
      }
      try {
        await this._notAtCircuit(order);
      } catch (err) {
        if (!(err instanceof TradingError)) throw err;
        check("circuit", false, err.message);
      }
    }
    try {
      await this._guard(order);
      check("risk", true, this._risk().enabled ? "The risk guard allows it." : "The risk guard is switched off.");
    } catch (err) {
      if (!(err instanceof TradingError)) throw err;
      check("risk", false, err.message);
    }
    try {
      // 27 Dec 2026: the Loss Shield's verdict, with what the order could lose at its stop and the size that would fit
      const sh = await this._shieldJudge(order, input || {}, refPrice);
      if (sh) {
        const said = sh.checks[sh.checks.length - 1];
        check("shield", sh.ok, sh.ok ? `Loss Shield: ${said ? said.text : "allowed."}` : sh.message);
        out.shield = { ok: sh.ok, code: sh.code, risk: sh.risk };
      }
    } catch (_) {
      /* not judged: said by its absence */
    }
    out.ok = out.checks.every((c) => c.ok);
    out.nudges = await this._nudges(order, out, refPrice).catch(() => []);
    // 30 Dec 2026: the stop-loss the ticket offers with an entry
    if (!out.reduces) out.stopHint = await this._stopHint(order, order.price || order.trigger || refPrice).catch(() => null);
    return out;
  }

  /**
   * Warnings at the moment of the order, the way a good desk reminds you (they never block it):
   * the breakeven after charges, a price close to a circuit limit, a limit far from the last
   * price, an intraday entry outside the 9:30 AM – 2:45 PM window, an order against the desk's
   * live call, and a re-entry soon after a loss in the same stock.
   */
  async _nudges(/** @type {FormOut} */ order, /** @type {Out} */ out, /** @type {number | null} */ refPrice) {
    /** @type {{ level: string, text: string }[]} */ const n = [];
    const say = (/** @type {string} */ level, /** @type {string} */ text) => n.push({ level, text });
    const f = order.form;
    const cash = order.exchange === "NSE" || order.exchange === "BSE";
    const px = num(f.price) || refPrice || null;
    if (out.reduces) return n; // closing what you hold: no nudges, nothing should slow an exit
    if (out.charges && out.charges.total > 0 && order.quantity > 0 && px) {
      const perShare = out.charges.total / order.quantity;
      say("info", `Breakeven after charges: the price must move ₹${perShare.toFixed(2)} a share (${((perShare / px) * 100).toFixed(2)}%) in your favour before this trade makes anything.`);
    }
    let q = null;
    if (cash && this.market && this.market.quotes) {
      try {
        q = (await this.market.quotes([order.symbol])).quotes[order.symbol] || null;
      } catch (_) {
        q = null;
      }
    }
    const last = q && q.last > 0 ? q.last : refPrice;
    if (q && last) {
      if (q.upperCircuit && q.upperCircuit > 0 && (q.upperCircuit - last) / last < 0.02) say("warn", `${order.symbol} is within 2% of its upper circuit (₹${q.upperCircuit}). Orders can stop filling there.`);
      if (q.lowerCircuit && q.lowerCircuit > 0 && (last - q.lowerCircuit) / last < 0.02) say("warn", `${order.symbol} is within 2% of its lower circuit (₹${q.lowerCircuit}). Orders can stop filling there.`);
    }
    // 31 Dec 2026: what makes today different for this stock, on the ticket itself (it stood only on the Desk's plan): the
    // exchange's surveillance list, a board meeting (results above all) or an ex-date today
    if (cash && typeof this.dayFlags === "function") {
      try {
        for (const fl of this.dayFlags(order.symbol) || []) if (fl && fl.text) say("warn", fl.text);
      } catch (_) {
        /* the lists could not be read: no nudge */
      }
    }
    // the spread of this moment: what a market order gives away on each leg, before the price has moved at all
    if (cash && last && this.market && typeof this.market.flowSnapshot === "function") {
      try {
        const flow = this.market.flowSnapshot(order.symbol);
        const sp = flow ? Number(flow.spreadPct) : NaN;
        if (sp >= 0.15) {
          const market = f.order_type === "MARKET" || f.order_type === "SL-M";
          say("warn", `The spread is ${sp.toFixed(2)}% of the price now (about ₹${((sp / 100) * last).toFixed(2)} a share): ${market ? "a market order pays about half of it going in and half coming out. A limit order at your price avoids that" : "an exit at the market will pay about half of it"}.`);
        }
      } catch (_) {
        /* no live book: no nudge */
      }
    }
    if (last && num(f.price) > 0 && f.order_type === "LIMIT" && Math.abs(num(f.price) - last) / last > 0.03) say("warn", `Your limit price is ${((Math.abs(num(f.price) - last) / last) * 100).toFixed(1)}% away from the last price (₹${last}). Check it is the price you meant.`);
    if (order.product === "MIS" && cash) {
      const d = new Date(this.now() + 5.5 * 3600000);
      const m = d.getUTCHours() * 60 + d.getUTCMinutes();
      if (m >= 555 && m < 570) say("warn", "The opening range is still forming (9:15–9:30 AM): the desk does not take intraday entries yet.");
      else if (m >= 885 && m < 930) {
        // the broker's square-off today (market/session.js): 3:12 PM in a closing-auction stock, 3:25 PM in the rest
        const day = sessionFor(d.toISOString().slice(0, 10));
        const other = sessionFor(d.toISOString().slice(0, 10), { cas: false });
        say("warn", m >= day.squareOffMin ? `Square-off window: Zerodha closes intraday positions from ${day.squareOffClock} in stocks with futures and options${other.squareOffMin !== day.squareOffMin ? ` (they stop trading at ${day.closeClock}) and from ${other.squareOffClock} in the rest` : ""}.` : "Last hour: the desk takes no fresh intraday entries after 2:45 PM.");
      }
    }
    if (cash && this.market && this.market.verdict) {
      try {
        const v = await Promise.race([this.market.verdict(order.symbol), new Promise((r) => setTimeout(() => r(null), 2500))]);
        const st = v && v.day && v.day.available ? v.day.state : "";
        const buy = order.side === "BUY";
        const stand = v && v.day && v.day.stand;
        // 30 Dec 2026: the record of what the desk calls stands on the ticket itself, before the press, and not only on the Desk
        if (order.product === "MIS" && !out.reduces && stand && st === (buy ? "long" : "short")) say(stand.act ? "info" : "warn", `The desk's own record: ${stand.text}.${stand.act ? "" : " Not proven: take it on paper, or with the smallest size."}`);
        else if (order.product === "MIS" && !out.reduces && st && !(buy ? /short/ : /long/).test(st)) say("warn", `The desk sees no entry on this side now: ${v.day.headline}.`);
        // 30 Dec 2026: the owner's own trades of this kind, in a line of their own: real and followed trades are never one number
        const own = order.product === "MIS" && typeof this.ownLine === "function" ? this.ownLine(order.symbol) : "";
        if (own) say("info", own);
        if (st && ((buy && /short/.test(st)) || (!buy && /long/.test(st)))) say("warn", `The desk's live call reads the other way (${v.day.headline || st}). Two methods disagreeing is a reason for a smaller size or no trade.`);
      } catch (_) {
        /* no live call: no nudge */
      }
    }
    // 1 Jan 2027: the owner's own record in this stock, on this side and at this time of day, where it is a loss beyond its own error
    if (cash && order.product === "MIS" && typeof this.ownWarn === "function") {
      try {
        const d = new Date(this.now() + 5.5 * 3600000);
        const own = this.ownWarn({ symbol: order.symbol, side: order.side === "BUY" ? "long" : "short", min: d.getUTCHours() * 60 + d.getUTCMinutes() });
        if (own) say("warn", own);
      } catch (_) {
        /* the record could not be read: no nudge */
      }
    }
    try {
      const day = new Date(this.now() + 5.5 * 3600000).toISOString().slice(0, 10);
      const lastLoss = this.journal
        .trips({})
        .filter((t) => !t.open && t.symbol === order.symbol && t.net < 0 && new Date(Number(t.exitAt) + 5.5 * 3600000).toISOString().slice(0, 10) === day)
        .sort((a, b) => Number(b.exitAt) - Number(a.exitAt))[0];
      if (lastLoss && this.now() - Number(lastLoss.exitAt) < 15 * 60000) say("warn", `You closed ${order.symbol} at a loss ${Math.round((this.now() - Number(lastLoss.exitAt)) / 60000)} minutes ago. A quick re-entry after a loss is the classic revenge trade — is this in your plan?`);
    } catch (_) {
      /* the journal could not be read: no nudge */
    }
    return n;
  }

  async place(/** @type {Input} */ input, /** @type {string} */ by) {
    const ownStop = Boolean(input && input.reduceOnly === true && input[OWN_STOP] === true);
    this._requireOn(ownStop);
    if (!input || input.confirm !== true) throw new TradingError("The order was not confirmed.", "unconfirmed");
    const order = this._form(input);
    const stepped = await this._onStep(order, order.form);
    this._stepped(order, stepped);
    // 28 Dec 2026: entries are checked and sent one after another across the whole account, so two sent at the same moment cannot
    // both use the room that is left (audit L8). A way out never waits behind them.
    const opens = input.reduceOnly !== true && !(await this._reduces(order));
    const run = async () => {
      if (input.reduceOnly !== true) {
        if (!opens) await this._noSecondClose(order);
        await this._notLost(order, input);
      }
      if (opens) this._notAfterSquareOff(order);
      if (opens) await this._notAtCircuit(order);
      if (opens) this._stopOnItsSide(order, input);
      // 1 Jan 2027: a closing order that Zerodha's books show to close (_mustClose) is no new risk, whatever it is worth: a stop a little
      // above the entry's own value was refused by the per-order limit when the positions had not caught up with the fill
      const sure = input.reduceOnly === true && (await this._mustClose(order).catch(() => false)); // refused only below, in its turn
      if (!sure) {
        await this._guard(order);
        await this._limits(order, num(input.refPrice) > 0 ? num(input.refPrice) : null);
      }
      // 27 Dec 2026: the Loss Shield (trading/lossshield.js). Like the checks around it, it can only refuse an order that adds risk.
      const shielded = await this._shieldGuard(order, input, num(input.refPrice) > 0 ? num(input.refPrice) : null, by);
      // 5 Dec 2026: one more check may be hung here by the server (the Risk Guardian's pre-trade limits). It runs AFTER the
      // desk's own checks and can only refuse an order (by throwing), never change one. Nothing is hung here by default.
      if (typeof this.preTrade === "function" && !sure) await this.preTrade({ exchange: order.exchange, symbol: order.symbol, side: order.side, product: order.product, quantity: order.quantity, type: order.form.order_type, price: order.price, trigger: order.trigger, refPrice: num(input.refPrice) > 0 ? num(input.refPrice) : null }, by);
      // 6 Dec 2026 (the in-depth test): a protective stop worked out a moment ago (the Risk Guardian's, Chat Trade's stop after
      // a fill) could reach Zerodha after the position it guards was closed — by the kill switch, an exit, a square-off — and
      // then open a position the other way when it fired. Such callers say reduceOnly: the position is read once more here and
      // the order goes only if it still closes (part of) what is held. An unreadable position list lets it through, as before.
      // 6 Dec 2026, the closing rule: reduceOnly is checked against the position as both Zerodha views show it, counting every
      // order already waiting to close it, one position at a time with its exits (an exit that is withdrawing its stop-loss
      // finishes before a new stop is weighed). An unreadable position list lets it through, as before.
      const send = async () => {
        if (input.reduceOnly === true) await this._mustClose(order);
        this._requireOn(ownStop); // the switch may have been turned off while the checks ran (audit L9)
        const startedAt = this.now();
        const last = this._lastNow(order);
        // what follows an order that went: also done when its answer was lost and the order book shows it a moment later
        const went = async (/** @type {{ orderId?: string } | null | undefined} */ r) => {
          this._tellSent(r, order, { at: startedAt, last, shown: input.refPrice, opens });
          // 1 Jan 2027: also one typed on the ticket (a stop, a target): its position closed in Kite, it stayed and could open one the other
          // way. Not delivery: what is sold from holdings is no position here
          if ((input.reduceOnly === true || (!opens && order.product !== "CNC")) && r && r.orderId) this._closer(r.orderId, { key: `${order.exchange}:${order.symbol}:${order.product}`, side: order.side, ...(input.reduceOnly === true ? {} : { typed: true }) });
          // the stop named with an entry is remembered for the day: the Exit Guard asks to close when the price reaches it
          // (31 Dec 2026: also when the shield could not measure the order, the funds unread say: the stop is the owner's all the same)
          const at = order.price || order.trigger || num(input.refPrice) || last;
          const stop = num(input.stop);
          const right = shielded && shielded.risk ? shielded.risk.named : opens && Number(at) > 0 && (order.side === "BUY" ? stop < Number(at) : stop > Number(at));
          if (stop > 0 && right) this._shieldRemember(order, stop, (r && r.orderId) || undefined);
          if (shielded && shielded.risk) this._entries.push({ at: startedAt, key: `${order.exchange}:${order.symbol}:${order.product}`, id: String((r && r.orderId) || ""), side: order.side, risk: shielded.risk.loss });
          return opens ? this._noteOpened(r, order, input, order.price || order.trigger || num(input.refPrice) || last, by).catch(() => null) : null;
        };
        let r;
        try {
          r = await this._send(by, "place", { variety: order.variety, ...order.form }, () => this._client().place(order.variety, order.form));
        } catch (err) {
          if (err && err.uncertain) {
            /** @type {Lost} */ const lost = { at: startedAt, exchange: order.exchange, symbol: order.symbol, product: order.product, side: order.side, quantity: order.quantity };
            this._lost.push(lost);
            // 31 Dec 2026: an entry that did arrive was open with no stop, although the ticket had sent one with it, and nothing was said
            if (input.reduceOnly !== true) {
              this._lostSent.push({
                ...lost,
                since: this.now(),
                tag: order.form.tag,
                found: async (/** @type {KiteOrder} */ o) => {
                  lost.orderId = String(o.id);
                  this.notice({ level: "info", symbol: order.symbol, title: `${order.symbol}: the order did reach Zerodha`, text: `The answer to your ${order.side} ${order.quantity} was lost, and the order book shows it: order ${o.id}, ${String(o.status).toLowerCase()}. It is followed like any other from here.` });
                  await went({ orderId: String(o.id) });
                },
                gone: async () => this.notice({ level: "info", symbol: order.symbol, title: `${order.symbol}: the order did not reach Zerodha`, text: `The answer to your ${order.side} ${order.quantity} was lost, and the order book does not show it. Nothing was bought or sold by it.` }),
              });
            }
            // 1 Jan 2027: a closing order that may be there is looked for (_findLostStops): unknown here, it was never withdrawn when its
            // position was closed another way, and could then open one the other way
            if (input.reduceOnly === true) this._lostStops.push({ at: startedAt, key: `${order.exchange}:${order.symbol}:${order.product}`, side: order.side, quantity: order.quantity, tag: order.form.tag });
          }
          throw err;
        }
        const bare = await went(r);
        return { ...r, variety: order.variety, ...(stepped ? { stepped } : {}), ...(bare ? { bare } : {}) };
      };
      return input.reduceOnly === true ? this._oneAtATime(`${order.exchange}:${order.symbol}:${order.product}`, send) : send();
    };
    // 1 Jan 2027: a closing order typed on the ticket takes its turn with the position's exits: pressed beside "Exit", both went and the
    // long became a short
    return this._once(input.clientRef, () => (opens ? this._inTurn(run) : input.reduceOnly === true ? run() : this._oneAtATime(`${order.exchange}:${order.symbol}:${order.product}`, run)), { keepUncertain: input.reduceOnly !== true });
  }

  /** A stop named with an entry lies where the trade loses: below a buy, above a sell. One on the other side was left out without a word (1 Jan 2027). */
  _stopOnItsSide(/** @type {FormOut} */ order, /** @type {Input} */ input) {
    if (input.stop === undefined || input.stop === null || input.stop === "" || input.stop === 0) return;
    const stop = num(input.stop);
    if (!(Number.isFinite(stop) && stop > 0)) throw new TradingError("Nothing was sent: the stop-loss must be a price above zero.", "bad_stop");
    const at = order.price || order.trigger || num(input.refPrice) || this._lastNow(order);
    if (!at || !(at > 0) || (order.side === "BUY" ? stop < at : stop > at)) return;
    const rs = (/** @type {number} */ x) => `₹${with2(x)}`;
    throw new TradingError(`Nothing was sent: a stop-loss for this ${order.side} belongs ${order.side === "BUY" ? "below" : "above"} the price (${rs(at)}), and ${rs(stop)} is not.`, "bad_stop");
  }

  /**
   * An intraday entry at or after the broker's own square-off time is refused (31 Dec 2026). Zerodha closes every intraday position
   * from that minute and charges for each order it has to close, so such an entry can only lose its charges. It was a line on the
   * ticket that a press went straight past. Entries only: an order that closes what is held never comes here. Where the stock's
   * list is not at hand, the later of the two times is taken, so no entry is refused that the broker would still have carried.
   */
  _notAfterSquareOff(/** @type {FormOut} */ order) {
    if (order.product !== "MIS" || order.variety === "amo" || !(order.exchange === "NSE" || order.exchange === "BSE")) return;
    const d = new Date(this.now() + 5.5 * 3600000);
    const m = d.getUTCHours() * 60 + d.getUTCMinutes();
    const s = sessionFor(d.toISOString().slice(0, 10), { cas: this._fno ? this._fno.has(order.symbol) : false });
    // 1 Jan 2027: the switch stays on until Zerodha's own time now, and this server closes what is open some minutes before it
    const own = this.ownSquareOff ? this.ownSquareOff(order.symbol, s.squareOffMin) : null;
    if (own !== null && m >= own && m < s.squareOffMin) {
      throw new TradingError(`Nothing was sent: this server closes open intraday (MIS) positions in ${order.symbol} from ${clockOf(own)}, before Zerodha does at ${s.squareOffClock}, so a new intraday entry now would be closed again at once.`, "square_off", 423);
    }
    if (m >= s.squareOffMin && m < s.closeMin) {
      throw new TradingError(`Nothing was sent: Zerodha squares off intraday (MIS) positions in ${order.symbol} from ${s.squareOffClock}, so a new intraday entry now would be closed again at once, at a charge for the order.`, "square_off", 423);
    }
  }

  /** An intraday entry so close to a circuit limit that the circuit guard would close it again is refused (1 Jan 2027). Entries only; a price not known refuses nothing. */
  async _notAtCircuit(/** @type {FormOut} */ order) {
    if (!this.circuitBars || order.product !== "MIS") return;
    const ask = this.circuitBars;
    const why = await deadline((async () => ask({ exchange: order.exchange, symbol: order.symbol, side: order.side, product: order.product, variety: order.variety, price: order.price, trigger: order.trigger }))(), 1500, "the circuit limits").catch(() => null);
    if (why) throw new TradingError(why, "circuit", 423);
  }

  /**
   * The order's prices on the stock's own step (30 Dec 2026). NSE's step depends on the price band (10 paise from 1,000 rupees, 50
   * from 5,000, a rupee and more above that) and the exchange refuses a price between two steps: a stop-loss at 1,200.05 was not
   * an order at all, and the position it was meant for stayed open without one. A buy goes down to the step and a sell up to it:
   * a limit is never worse than the one asked for, and a stop never fires later. The step is Zerodha's own (the instrument
   * list's); where that is not at hand nothing is changed. Only NSE stocks: the list holds no other exchange's steps.
   * Returns { step, moved: [{ field, from, to }] } when a price was moved, else null
   * @returns {Promise<{ step: number, moved: { field: string, from: number, to: number }[] } | null>}
   */
  async _onStep(/** @type {{ exchange: string, symbol: string, side: string }} */ { exchange, symbol, side }, /** @type {KiteForm} */ form) {
    const fields = /** @type {const} */ (["price", "trigger_price"]).filter((k) => form[k] !== undefined && num(form[k]) > 0);
    if (!fields.length || String(exchange).toUpperCase() !== "NSE" || !this.market || typeof this.market.tickOf !== "function") return null;
    // an order never waits long for it: the list is in memory all day, and is read anew only once a morning
    const step = await deadline((async () => this.market.tickOf(symbol))(), 1500, "the price step").catch(() => null);
    if (!(num(step) > 0)) return null;
    /** @type {{ field: string, from: number, to: number }[]} */ const moved = [];
    for (const k of fields) {
      const from = num(form[k]);
      const n = from / step;
      if (Math.abs(n - Math.round(n)) < 1e-6) continue;
      const to = round2((side === "BUY" ? Math.floor(n) : Math.ceil(n)) * step);
      if (!(to > 0)) continue;
      form[k] = String(to);
      moved.push({ field: k === "price" ? "price" : "trigger", from, to });
    }
    return moved.length ? { step, moved } : null;
  }

  /** One entry at a time over the whole account: its checks and its sending together. */
  /** @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
  _inTurn(fn) {
    const run = this._entryGate.then(fn, fn);
    this._entryGate = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  /** An order that closes, beside one already waiting to close the same shares: once both fill, a position the other way is open. */
  async _noSecondClose(/** @type {Weighed} */ order) {
    let pic;
    try {
      pic = await this._picture(order);
    } catch (_) {
      return; // unreadable: as before
    }
    if (!pic.book || (!pic.q && order.product === "CNC")) return; // delivery holdings: Zerodha itself refuses to sell more than is held
    const held = Math.abs(pic.adjusted);
    const working = pic.live.filter((o) => o.side === order.side && !this._isStop(o));
    const waiting = working.reduce((n, o) => n + this._pendingOf(o), 0);
    if (order.quantity + waiting <= held) return;
    // 1 Jan 2027: it was weighed as a closing order, and an exit has filled since: what is left of it would open the other way
    if (!waiting) throw new TradingError(`Not sent: ${held ? `only ${held}` : "no"} ${order.symbol} ${held === 1 ? "is" : "are"} open now (another exit has just filled), and this ${order.side} ${order.quantity} would open a position the other way.`, "would_open", 409);
    throw new TradingError(`Not sent: ${waiting} of the ${held} ${order.symbol} held are already being closed by order ${working.map((o) => o.id).join(", ")}. Cancel or change that order first; both together could open a position the other way.`, "exit_waiting", 409);
  }

  /** reduceOnly: the order goes only if, with the orders already waiting to close the position, it closes no more than is held.
   *  @returns true when both of Zerodha's books say so; false when they could not be read (it goes all the same) */
  async _mustClose(/** @type {Weighed} */ order) {
    let pic;
    try {
      pic = await this._picture(order);
    } catch (_) {
      return false; // unreadable: as before
    }
    const type = order.form.order_type;
    const base = type === "MARKET" || type === "LIMIT" ? pic.exec : pic.adjusted; // one that executes now: only what both views agree on
    const closes = (base > 0 && order.side === "SELL") || (base < 0 && order.side === "BUY");
    const held = Math.abs(base);
    const waiting = closes && pic.book ? this._waitingOn(pic, order.side) : 0;
    if (closes && order.quantity + waiting <= held) return Boolean(pic.book);
    const what = base === 0 ? "the position is closed" : `${held} are held ${base > 0 ? "long" : "short"}${waiting ? `, ${Math.min(waiting, held)} of them already covered by orders waiting to close them` : ""}`;
    throw new TradingError(`Not sent: this ${type} ${order.side} ${order.quantity} ${order.symbol} would ${closes ? "close more than is open" : "no longer close anything"} — ${what} — and could open a position the other way.`, "would_open", 409);
  }

  async modify(/** @type {string} */ variety, /** @type {string} */ id, /** @type {Input} */ input, /** @type {string} */ by) {
    this._requireOn();
    if (!VARIETIES.includes(variety) && variety !== ICEBERG) throw new TradingError("The variety must be regular or amo.");
    if (!ORDER_ID_RE.test(String(id || ""))) throw new TradingError("That is not an order id.");
    if (!input || input.confirm !== true) throw new TradingError("The change was not confirmed.", "unconfirmed");
    const form = {};
    const type = input.type ? String(input.type).toUpperCase() : "";
    if (type) {
      if (!TYPES.includes(type)) throw new TradingError("The order type must be MARKET, LIMIT, SL or SL-M.");
      form.order_type = type;
    }
    if (input.quantity !== undefined && input.quantity !== "") {
      const q = num(input.quantity);
      // an order already larger than the limit (a stop for a big position) may keep its size or be made smaller (audit L16)
      let most = this._state().maxQty;
      if (q > most) {
        const o = (await this.orders().catch(() => [])).find((/** @type {KiteOrder} */ x) => x.id === String(id));
        // 1 Jan 2027: and one that only closes what is held may grow with it, as it may be placed for all of it: the stop of a position added
        // to stayed at its first size, and the shares above it had none
        most = Math.max(most, Number(o && o.quantity) || 0, o && (await this._reduces({ exchange: o.exchange, symbol: o.symbol, product: o.product, side: o.side, quantity: q })) ? q : 0);
      }
      if (!(Number.isInteger(q) && q >= 1 && q <= most)) throw new TradingError(`The quantity must be a whole number from 1 to your limit of ${this._state().maxQty}.`);
      form.quantity = String(q);
    }
    if (input.price !== undefined && input.price !== "") {
      if (!(num(input.price) > 0)) throw new TradingError("The price must be above zero.");
      form.price = String(round2(num(input.price)));
    }
    if (input.trigger !== undefined && input.trigger !== "") {
      if (!(num(input.trigger) > 0)) throw new TradingError("The trigger price must be above zero.");
      form.trigger_price = String(round2(num(input.trigger)));
    }
    if (type === "MARKET" || type === "SL-M") form.market_protection = String(this._state().protection);
    if (!Object.keys(form).length) throw new TradingError("Nothing to change.");
    if (form.price !== undefined || form.trigger_price !== undefined) {
      const was = ((await this.orders().catch(() => [])) || []).find((/** @type {KiteOrder} */ x) => x.id === String(id)); // which stock, and which side of it
      if (was) await this._onStep(was, form);
    }
    // 3 Dec 2026 (safety review): the per-order value limit holds for a changed order as for a new one. The order as it stands
    // at Zerodha is read, the change is laid over it, and a change that makes the order larger is checked like a new order.
    await this._limitsOnChange(String(id), form, num(input.refPrice) > 0 ? num(input.refPrice) : null);
    // on a locked day an order may still be changed if it closes a position (a stop-loss, say)
    if (this._risk().enabled && this._riskLock()) {
      const o = (await this.orders()).find((x) => x.id === String(id));
      const closes = o && (await this._reduces({ exchange: o.exchange, symbol: o.symbol, product: o.product, side: o.side, quantity: Number(form.quantity || o.pending || o.quantity) }));
      if (!closes) throw new TradingError("Risk guard: the day is locked. Only orders that close a position can be changed until tomorrow.", "risk_locked", 423);
    }
    // 6 Dec 2026, the closing rule: a change to an order that closes a position (a stop-loss moved, a stop turned into an exit,
    // an exit's price followed) is checked against the position as both Zerodha views show it, one position at a time with
    // its exits — so a stop or an exit is never moved, enlarged or made executable on a position that is already closed.
    /** @type {KiteOrder | null} */ let o0 = null;
    try {
      o0 = (await this.orders()).find((/** @type {KiteOrder} */ x) => x.id === String(id)) || null;
    } catch (_) {
      /* unreadable: as before */
    }
    const send = async () => {
      const closing = o0 ? await this._mayChange(o0, form) : null;
      if (o0 && !closing) await this._guardChange(o0, form, input, by);
      this._requireOn();
      const known = o0 ? { at: this.now(), last: this._lastNow(o0), shown: input.refPrice, mixed: Number(o0.filled) > 0 } : null; // part filled at the old price: not measured
      const r = await this._send(by, "modify", { id, variety, ...form }, () => this._client().modify(variety, id, form));
      // a new price or type is measured from here on (one made smaller keeps the price it was sent with)
      if (o0 && known && (form.order_type || form.price !== undefined || form.trigger_price !== undefined)) {
        /** @type {KiteForm} */ const was = { order_type: o0.type, quantity: String(o0.quantity), price: String(o0.price), trigger_price: String(o0.trigger) };
        this._tellSent({ orderId: id }, { ...o0, variety, form: { ...was, ...form } }, known);
      }
      if (closing) this._closer(String(id), closing);
      return r;
    };
    const mine = () => (o0 ? this._oneAtATime(`${o0.exchange}:${o0.symbol}:${o0.product}`, send) : send());
    return this._once(input.clientRef, mine);
  }

  /** What _onStep moved, on the checked order too. */
  _stepped(/** @type {FormOut} */ order, /** @type {Stepped | null} */ stepped) {
    for (const m of (stepped && stepped.moved) || []) order[m.field === "price" ? "price" : "trigger"] = m.to;
  }

  /**
   * The closing rule for a change. An order that opens (the owner's own entry, say) is not its business. One that closes —
   * on the closing side of the position, or one sent from here to close — may be changed only if, with the other orders
   * waiting to close the position, it closes no more than is held. Making it smaller is always allowed.
   * Returns { key, side } when the order closes (to remember it), else null
   */
  async _mayChange(/** @type {KiteOrder} */ o0, /** @type {KiteForm} */ form) {
    let pic;
    try {
      pic = await this._picture(o0);
    } catch (_) {
      return null; // unreadable: as before
    }
    if (!pic.book) return null;
    const o = pic.book.find((x) => String(x.id) === String(o0.id)) || o0;
    if (!MAY_FILL.has(o.status)) return null; // ended: Zerodha itself refuses the change
    const ours = this._closers.has(String(o.id)) || RG_TAG.test(String(o.tag || ""));
    const closesNow = (pic.adjusted > 0 && o.side === "SELL") || (pic.adjusted < 0 && o.side === "BUY");
    if (!closesNow && !ours) return null;
    const typeNew = form.order_type || o.type;
    const pendNew = form.quantity !== undefined ? Math.max(0, Number(form.quantity) - (Number(o.filled) || 0)) : this._pendingOf(o);
    const pendOld = this._pendingOf(o);
    const resting = (o.status === "TRIGGER PENDING" || o.status === "CANCEL PENDING") && (typeNew === "SL" || typeNew === "SL-M");
    const base = resting ? pic.adjusted : pic.exec; // one that executes now: only what both views agree on
    const closes = (base > 0 && o.side === "SELL") || (base < 0 && o.side === "BUY");
    const held = closes ? Math.abs(base) : 0;
    const others = this._waitingOn(pic, o.side, o.id);
    const key = `${o.exchange}:${o.symbol}:${o.product}`;
    if (pendNew + others <= held) return { key, side: o.side };
    if (pendNew < pendOld && (resting || !this._isStop(o))) return { key, side: o.side }; // smaller is always safer
    // 1 Jan 2027: a resting stop that only moves closes no more than it did. With the owner's own target for every share beside it, its
    // trail was refused at every look, without a word, and the stop stayed where it began.
    if (pendNew === pendOld && resting && pendNew <= held) return { key, side: o.side };
    throw new TradingError(`Not changed: order ${o.id} (${o.side} ${pendNew} ${o.symbol}) would close more than is open — ${held ? `${held} ${held === 1 ? "is" : "are"} held${others ? `, ${Math.min(others, held)} of them already covered by other orders waiting to close them` : ""}` : "the position is already closed"} — and could open a position the other way. Cancel it instead.`, "would_open", 409);
  }

  /**
   * 28 Dec 2026 (audit L4): a waiting ENTRY made larger, or moved to a price where it may fill, passes the same three checks as a
   * new order — the risk guard, the Loss Shield, the Risk Guardian. Only making it smaller is free.
   */
  async _guardChange(/** @type {KiteOrder} */ o0, /** @type {KiteForm} */ form, /** @type {Input} */ input, /** @type {string} */ by) {
    const pend = this._pendingOf(o0);
    const quantity = form.quantity !== undefined ? Math.max(0, Number(form.quantity) - (Number(o0.filled) || 0)) : pend;
    const type = form.order_type || o0.type;
    const price = type === "LIMIT" || type === "SL" ? Number(form.price !== undefined ? form.price : o0.price) || null : null;
    const trigger = type === "SL" || type === "SL-M" ? Number(form.trigger_price !== undefined ? form.trigger_price : o0.trigger) || null : null;
    const moved = type !== o0.type || (form.price !== undefined && Number(form.price) !== Number(o0.price)) || (form.trigger_price !== undefined && Number(form.trigger_price) !== Number(o0.trigger));
    if (!quantity || (quantity <= pend && !moved)) return;
    const order = { exchange: o0.exchange, symbol: o0.symbol, product: o0.product, side: o0.side, quantity, price, trigger, form: { order_type: type } };
    if (await this._reduces(order)) return;
    await this._guard(order);
    const kept = this._shieldStops()[`${o0.exchange}:${o0.symbol}:${o0.product}`];
    const stop = num(input.stop) > 0 ? num(input.stop) : kept && kept.side === o0.side ? kept.stop : undefined;
    const ref = num(input.refPrice) > 0 ? num(input.refPrice) : null;
    await this._shieldGuard(order, { ...input, stop }, ref, by, String(o0.id)); // its own room, taken when it was placed, is not counted against it
    if (typeof this.preTrade === "function") await this.preTrade({ exchange: order.exchange, symbol: order.symbol, side: order.side, product: order.product, quantity, type, price, trigger, refPrice: ref }, by);
  }

  /** The value limit for a change to a waiting order. A change that leaves the order no larger is always allowed. */
  async _limitsOnChange(/** @type {string} */ id, /** @type {KiteForm} */ form, /** @type {number | null} */ refPrice) {
    const o = (await this.orders()).find((/** @type {KiteOrder} */ x) => x.id === id);
    if (!o) return; // not one of today's orders: Zerodha itself refuses the change
    const priced = (/** @type {string} */ t) => t === "LIMIT" || t === "SL";
    const typeNew = form.order_type || o.type;
    const qtyNew = form.quantity !== undefined ? Number(form.quantity) : o.quantity;
    const priceNew = priced(typeNew) ? Number(form.price !== undefined ? form.price : o.price) : 0;
    const trigNew = typeNew === "SL" || typeNew === "SL-M" ? Number(form.trigger_price !== undefined ? form.trigger_price : o.trigger) : 0;
    const pxOld = o.price > 0 ? o.price : o.trigger > 0 ? o.trigger : null;
    const pxNew = priceNew > 0 ? priceNew : trigNew > 0 ? trigNew : null;
    if (pxOld && pxNew && qtyNew * pxNew <= o.quantity * pxOld) return;
    await this._limits({ quantity: qtyNew, price: priceNew > 0 ? priceNew : null, trigger: trigNew > 0 ? trigNew : null, side: o.side, exchange: o.exchange, symbol: o.symbol, product: o.product }, refPrice);
  }

  _withdrew(/** @type {string} */ id) {
    this._withdrawn.add(id);
    if (this._withdrawn.size > 300) this._withdrawn.delete(String(this._withdrawn.values().next().value));
  }

  /** Was this order cancelled by DrishtiAI itself, and not by the owner's own press here or in Kite? */
  cancelledHere(/** @type {string} */ id) {
    return this._withdrawn.has(String(id));
  }

  /** `asked`: the owner's own press on this order (the Orders page, a card they confirmed), not a step of something DrishtiAI does. */
  async cancel(/** @type {string} */ variety, /** @type {string} */ id, /** @type {{ clientRef?: string, asked?: boolean } | undefined} */ input, /** @type {string} */ by) {
    this._requireOn();
    if (!VARIETIES.includes(variety) && variety !== ICEBERG) throw new TradingError("The variety must be regular or amo.");
    if (!ORDER_ID_RE.test(String(id || ""))) throw new TradingError("That is not an order id.");
    const go = () => this._send(by, "cancel", { id, variety, ...(input && input.asked === true ? { asked: true } : {}) }, () => this._client().cancel(variety, id));
    return this._once((input && input.clientRef) || "", async () => {
      try {
        return await go();
      } catch (err) {
        // 1 Jan 2027: the answer never came back. A cancel can be asked twice without harm, so the order book is read, and what still
        // waits there is cancelled once more: "not certain" left a square-off stopped half way, with the stop gone and the shares open
        if (!(err && err.uncertain)) throw err;
        const look = async () => {
          const o = (await this.orders().catch(() => [])).find((/** @type {KiteOrder} */ x) => String(x.id) === String(id));
          return o ? String(o.status) : "";
        };
        for (const ms of this.cancelLooks) {
          if (ms) await sleep(ms);
          const st = await look();
          if (st === "CANCELLED") return { orderId: String(id), lostAnswer: true };
          if (st && !MAY_FILL.has(st)) throw new TradingError(`Order ${id} is ${st}: there was nothing left to cancel.`, "not_pending", 409);
        }
        try {
          return await go();
        } catch (e2) {
          if ((await look()) === "CANCELLED") return { orderId: String(id), lostAnswer: true };
          throw e2;
        }
      }
    });
  }

  /**
   * 6 Dec 2026 (the in-depth test of the Risk Guardian, the Exit Guard and Chat Trade together): every feature closes positions
   * through exit(), and two of them could close the same one at the same moment — a chat card and an Exit Guard approval, a
   * WhatsApp exit and the manual panel. Both read "100 held", both sold 100, and the long became an unasked-for short of 100.
   * A LIMIT exit still waiting plus a second exit did the same once the limit filled. The rule the Risk Guardian already keeps
   * for its own exits now holds for everyone: the exits of one position run one at a time, and the closing orders already
   * working (LIMIT or MARKET, or a stop that has fired) are counted before another is sent. A stop still resting is NOT
   * counted: it protects, it does not close, and an exit must never be blocked by one.
   */
  /** @template T @param {string} key @param {() => Promise<T>} fn @returns {Promise<T>} */
  _oneAtATime(key, fn) {
    const before = this._exitQueue.get(key) || Promise.resolve();
    const run = before.then(fn, fn);
    const tail = run.then(
      () => undefined,
      () => undefined
    );
    this._exitQueue.set(key, tail);
    tail.then(() => {
      if (this._exitQueue.get(key) === tail) this._exitQueue.delete(key);
    });
    return run;
  }

  /** The closing orders already working for one position: { orders, quantity }. An unreadable order book counts as none. */
  async _closingWorking(/** @type {{ exchange: string, symbol: string, product: string, side: string }} */ { exchange, symbol, product, side }) {
    let book;
    try {
      book = await this.orders();
    } catch (err) {
      this.log.warn(`[trading] the order book could not be read before an exit of ${symbol} (${err && err.message ? err.message : err}): sent without counting waiting exits`);
      return { orders: [], quantity: 0 };
    }
    const pendingOf = (/** @type {KiteOrder} */ o) => (o.pending > 0 ? o.pending : Math.max(0, (o.quantity || 0) - (o.filled || 0) - (o.cancelled || 0)));
    const live = book.filter((o) => LIVE.has(o.status) && o.exchange === exchange && o.symbol === symbol && o.product === product && o.side === side && pendingOf(o) > 0);
    const ids = new Set(live.map((o) => o.id));
    const working = live.filter((o) => !(o.status === "TRIGGER PENDING" && (o.type === "SL" || o.type === "SL-M")) && !(o.parentId && ids.has(String(o.parentId))));
    return { orders: working, quantity: working.reduce((n, o) => n + pendingOf(o), 0) };
  }

  /**
   * Zerodha's positions can lag a moment behind a fill. When an exit of this position was sent in the last 10 seconds and the
   * position still reads exactly as it did then, the part of that exit already filled is taken as not yet shown.
   */
  async _notYetShown(/** @type {string} */ key, /** @type {number} */ held) {
    const now = this.now();
    const recent = (this._exitsSent.get(key) || []).filter((x) => now - x.at < 10000);
    if (recent.length) this._exitsSent.set(key, recent);
    else this._exitsSent.delete(key);
    const stale = recent.filter((x) => x.held === held);
    if (!stale.length) return 0;
    let book = [];
    try {
      book = await this.orders();
    } catch (_) {
      return 0;
    }
    return stale.reduce((n, x) => {
      const o = book.find((/** @type {KiteOrder} */ b) => b.id === x.orderId);
      return n + (o ? Math.min(x.quantity, Number(o.filled) || 0) : 0);
    }, 0);
  }

  /* ------------------------------------------------- the closing rule (6 Dec 2026) */
  // The owner's rule (6 Dec 2026): "if a position is already closed — by the auto trailing stop-loss or by an approved popup —
  // the system won't sell or buy again by itself; it always checks the open position before acting." Kept here, where every
  // order of every engine passes:
  //   1. every order that closes is checked against the OPEN position right before it goes, and the orders closing one
  //      position never add up to more than is held (exits, protective stops, a stop changed into an exit);
  //   2. "held" is read on Zerodha's positions AND its order book — the book shows a fill the moment it happens, the positions
  //      a little later, so a stop-loss that has just filled already counts while the positions still show the shares;
  //   3. an exit withdraws the position's resting stop-losses first (read back from the order book), so a stop and an exit can
  //      never both fill; a stop that filled meanwhile means the position is closed, and nothing is sent;
  //   4. closing orders sent from here that close more than is held after the position was closed another way are withdrawn
  //      at once (sweep()), before they can fire.

  _pendingOf(/** @type {KiteOrder} */ o) {
    return o.pending > 0 ? o.pending : Math.max(0, (Number(o.quantity) || 0) - (Number(o.filled) || 0) - (Number(o.cancelled) || 0));
  }

  _isStop(/** @type {KiteOrder} */ o) {
    return (o.status === "TRIGGER PENDING" || o.status === "CANCEL PENDING") && (o.type === "SL" || o.type === "SL-M");
  }

  /**
   * One position as both of Zerodha's views show it.
   * Returns { row, q, adjusted, exec, book, live }: q the positions' quantity (signed); adjusted with the fills the positions
   *   have not shown yet; exec what both views agree on (for an order that executes at once); live the position's orders that
   *   may still fill (children of a waiting parent left out); book null when the order book could not be read.
   */
  async _picture(/** @type {{ exchange: string, symbol: string, product: string }} */ { exchange, symbol, product }, { exit = false } = {}) {
    const [pr, br] = await Promise.allSettled([exit ? this._heldNow() : this.positions(), this.orders()]);
    if (pr.status === "rejected") throw pr.reason;
    const same = (/** @type {KiteOrder | Position} */ x) => x.exchange === exchange && x.symbol === symbol && x.product === product;
    const rows = (pr.value.net || []).filter(same);
    const row = rows.find((/** @type {Position} */ x) => x.quantity !== 0) || rows[0] || null;
    const q = row ? Number(row.quantity) || 0 : 0;
    const book = br.status === "fulfilled" && Array.isArray(br.value) ? br.value : null;
    if (!book) this.log.warn(`[trading] the order book could not be read for ${symbol} (${br.status === "rejected" ? (br.reason && br.reason.message ? br.reason.message : br.reason) : "no list"}): its positions alone are used`);
    let adjusted = q;
    /** @type {KiteOrder[]} */ let live = [];
    if (book) {
      const all = book.filter(same);
      const ids = new Set(book.map((o) => String(o.id)));
      const counted = all.filter((o) => !(o.parentId && ids.has(String(o.parentId)))); // a child's fill is not counted twice
      const filled = (/** @type {string} */ side) => counted.filter((o) => o.side === side).reduce((n, o) => n + (Number(o.filled) || 0), 0);
      const ov = row ? Number(row.overnight) || 0 : 0;
      const dayBuy = row ? Number(row.dayBuyQty) || (ov === 0 ? Number(row.buyQty) || 0 : 0) : 0;
      const daySell = row ? Number(row.daySellQty) || (ov === 0 ? Number(row.sellQty) || 0 : 0) : 0;
      adjusted = q + Math.max(0, filled("BUY") - dayBuy) - Math.max(0, filled("SELL") - daySell);
      const liveIds = new Set(book.filter((o) => MAY_FILL.has(o.status)).map((o) => String(o.id)));
      live = all.filter((o) => MAY_FILL.has(o.status) && this._pendingOf(o) > 0 && !(o.parentId && liveIds.has(String(o.parentId))));
    }
    const exec = q > 0 && adjusted > 0 ? Math.min(q, adjusted) : q < 0 && adjusted < 0 ? Math.max(q, adjusted) : 0;
    return { row, q, adjusted, exec, book, live };
  }

  /** What the orders waiting on one side of the position would close, all of them (stops too), one order left out. */
  _waitingOn(/** @type {PictureOut} */ pic, /** @type {string} */ side, /** @type {string | null} */ exceptId = null) {
    return pic.live.filter((o) => o.side === side && String(o.id) !== String(exceptId || "")).reduce((n, o) => n + this._pendingOf(o), 0);
  }

  /** Remember a closing order sent from here (for sweep()). */
  _closer(/** @type {string} */ id, /** @type {{ key: string, side: string, typed?: boolean }} */ { key, side, typed = false }) {
    if (!id) return;
    const now = this.now();
    for (const [k, v] of this._closers) if (now - v.at > 24 * 3600000) this._closers.delete(k);
    this._closers.set(String(id), { key, side, at: now, ...(typed ? { typed } : {}) });
    this._keepFollowing();
  }

  /**
   * The plan for one exit, or the refusal: what is held (counting fills the positions have not shown), what already closes it
   * (waiting exits, resting stop-losses), and how much this exit closes.
   */
  async _exitPlan(/** @type {PictureOut} */ pic, /** @type {Ctx} */ ctx) {
    const { key, symbol, asked } = ctx;
    const p = pic.row && pic.row.quantity !== 0 ? pic.row : null;
    if (!p) throw new TradingError("There is no open position in that symbol and product any more.", "no_position", 409);
    const held = Math.abs(p.quantity);
    const side = p.quantity > 0 ? "SELL" : "BUY";
    // 1 Jan 2027: where both of Zerodha's books agree and the day's own buys and sells add up to what is held, nothing is behind: the
    // same size bought again within ten seconds of an exit was "just closed", and could not be closed
    const own = (Number(p.overnight) || 0) + (Number(p.dayBuyQty) || 0) - (Number(p.daySellQty) || 0);
    const shown = pic.book && pic.adjusted === pic.q && own === pic.q ? 0 : await this._notYetShown(key, held);
    const unseen = pic.book ? held - Math.abs(pic.exec) : 0; // closed already, the positions not caught up (a stop-loss filled, say)
    const gone = Math.max(shown, unseen);
    if (gone >= held) {
      if (shown >= unseen) throw new TradingError(`${symbol} was just closed by an earlier exit (Zerodha's positions have not caught up yet). Nothing more was sent.`, "no_position", 409);
      throw new TradingError(`${symbol} was just closed — Zerodha's order book shows the closing fill (its stop-loss, an exit), its positions have not caught up yet. Nothing more was sent.`, "no_position", 409);
    }
    const workingOrders = pic.book ? pic.live.filter((o) => o.side === side && !this._isStop(o)) : [];
    // 31 Dec 2026: "Exit" pressed at the market while a target waits (a limit the price is not at) was refused until the target was
    // cancelled by hand. When the exit needs those shares, the target is withdrawn first, as
    // a resting stop-loss is. A closing order that can fill now is still waited for: two of them could open a position the other way
    const targets = this._targetsFor(ctx, p, workingOrders, held - gone, side);
    const working = { orders: workingOrders.filter((o) => !targets.includes(o)), quantity: 0 };
    working.quantity = working.orders.reduce((n, o) => n + this._pendingOf(o), 0);
    if (!pic.book) this.log.warn(`[trading] the order book could not be read before an exit of ${symbol}: sent without counting waiting exits`);
    const free = held - gone - working.quantity;
    if (working.quantity > 0 && (free < 1 || (asked !== null && asked > free))) {
      const list = working.orders.map((o) => `${o.id} (${o.type}${o.price > 0 ? ` ₹${o.price}` : ""}, ${o.pending > 0 ? o.pending : o.quantity})`).join(", ");
      throw new TradingError(`An exit for ${working.quantity} of the ${held} ${symbol} held is already waiting: order ${list}. ${free >= 1 ? `At most ${free} more can be closed now. ` : ""}Cancel or change the waiting order first, or let it fill — a second exit could open a position the other way.`, "exit_waiting", 409);
    }
    const want = asked === null ? held - gone - working.quantity : asked;
    if (!(Number.isInteger(want) && want >= 1 && want <= held)) throw new TradingError(`Exit quantity must be from 1 to ${held}.`);
    if (want > held - gone) throw new TradingError(shown >= unseen ? `Exit quantity must be from 1 to ${held - shown}: an earlier exit has just filled ${shown} of them.` : `Exit quantity must be from 1 to ${held - gone}: ${gone} of them have just been closed (Zerodha's order book shows the fill).`);
    const stops = pic.book ? targets.concat(pic.live.filter((o) => o.side === side && this._isStop(o))) : [];
    const stopsQty = stops.reduce((n, o) => n + this._pendingOf(o), 0);
    return { p, held, side, gone, working, want, stops, stopsQty, remaining: held - gone - working.quantity - want };
  }

  /**
   * The waiting exits that a market exit withdraws first: limits on the far side of the price, when what they leave free is too little for
   * it (or it is for the whole position). Once withdrawn for this exit an order stays on the list (`ctx.away`), wherever the price goes.
   */
  _targetsFor(/** @type {Ctx} */ ctx, /** @type {Position} */ p, /** @type {KiteOrder[]} */ working, /** @type {number} */ open, /** @type {string} */ side) {
    if (!ctx.market || !working.length) return [];
    const free = open - working.reduce((n, o) => n + this._pendingOf(o), 0);
    if (ctx.asked !== null && ctx.asked <= free) return [];
    const last = this._lastNow(ctx) || Number(p.last) || 0;
    const away = ctx.away || (ctx.away = new Set());
    for (const o of working) if (last > 0 && o.type === "LIMIT" && o.price > 0 && (side === "SELL" ? o.price > last : o.price < last)) away.add(String(o.id));
    return working.filter((o) => away.has(String(o.id)));
  }

  /**
   * Before an exit: the position's resting stop-losses are cut so that, with the exit, nothing closes more than is held — a
   * stop left beside a filled exit fires later and opens a position the other way. Whole stops are cancelled while the cut
   * allows, the last one made smaller. Each change is then read back from the order book; a stop that filled meanwhile closed
   * the position (or part of it), and the plan is made again from what is held then.
   * Returns { plan, changed: [{ o, kind: "cancel"|"cut", quantity }] }
   */
  async _clearStops(/** @type {string} */ by, /** @type {Ctx} */ ctx, /** @type {ExitPlanOut} */ plan) {
    /** @type {Withdrawn[]} */ const changed = [];
    // one line for each stop, as it was before the first change to it: put back twice, it would close more than is held
    const note = (/** @type {Withdrawn} */ c) => {
      const had = changed.find((/** @type {Withdrawn} */ x) => String(x.o.id) === String(c.o.id));
      if (had) Object.assign(had, { kind: c.kind, quantity: c.quantity });
      else changed.push(c);
    };
    let last = null; // the order book as last read
    for (let round = 0; round < 2 && plan.stopsQty > plan.remaining; round += 1) {
      let left = plan.stopsQty - plan.remaining;
      for (const o of plan.stops) {
        if (left <= 0) break;
        if (o.status === "CANCEL PENDING") continue; // already on its way out
        const pend = this._pendingOf(o);
        const variety = o.variety || "regular";
        const quantity = pend <= left ? 0 : (Number(o.filled) || 0) + pend - left;
        const done = () => {
          note({ o, kind: quantity ? "cut" : "cancel", quantity });
          left = quantity ? 0 : left - pend;
        };
        try {
          if (!quantity) {
            await this._send(by, `cancel (${withdrawnWord([o])} withdrawn before an exit)`, { id: o.id, variety }, () => this._client().cancel(variety, o.id));
          } else {
            await this._send(by, `modify (${withdrawnWord([o])} cut before an exit)`, { id: o.id, variety, quantity: String(quantity) }, () => this._client().modify(variety, o.id, { quantity: String(quantity) }));
          }
          done();
        } catch (err) {
          // 31 Dec 2026: the answer was lost and the change may have been made. Counted as made: the next stop was withdrawn for it as well,
          // and shares were left with none. The book is read below, and says if this one still stands
          if (err && err.uncertain) done();
          this.log.warn(`[trading] stop-loss ${o.id} of ${ctx.symbol} could not be withdrawn before an exit: ${err && err.message ? err.message : err}`);
        }
      }
      for (const ms of this._confirmWaits) {
        if (ms) await sleep(ms);
        let pic;
        try {
          pic = await this._picture(ctx, { exit: true });
        } catch (_) {
          continue;
        }
        last = pic.book;
        try {
          plan = await this._exitPlan(pic, ctx);
        } catch (err) {
          // closed meanwhile (its stop-loss filled), or now closing by an order already working: nothing more is sent, and a
          // stop is never put back on a closed position
          if (err && err.code !== "no_position" && changed.length) await this._restoreStops(by, changed, last);
          throw err;
        }
        if (plan.stopsQty <= plan.remaining) break;
      }
    }
    if (plan.stopsQty > plan.remaining) {
      const ids = plan.stops.map((o) => o.id).join(", ");
      const back = changed.length ? await this._restoreStops(by, changed, last) : [];
      const failedBack = back.filter((b) => !b.ok);
      throw new TradingError(
        `Not sent: the ${withdrawnWord(plan.stops)} order ${ids} of ${ctx.symbol} could not be withdrawn first, and an exit beside it could close the position twice — once by each. ${failedBack.length ? `Order ${failedBack.map((b) => b.id).join(", ")} could NOT be put back: place it again in Kite now. ` : back.length ? "What was withdrawn for it was put back as it was. " : ""}Cancel it in Kite, or try the exit again in a moment.`,
        "stop_busy",
        409
      );
    }
    return { plan, changed };
  }

  /** The stop-losses withdrawn for an exit that was then not sent, put back as they were (only those Zerodha shows as withdrawn). */
  async _restoreStops(/** @type {string} */ by, /** @type {Withdrawn[]} */ changed, /** @type {KiteOrder[] | null} */ book) {
    /** @type {PutBack[]} */ const out = [];
    for (const c of changed) {
      const now = book ? book.find((x) => String(x.id) === String(c.o.id)) : null;
      if (!now) {
        out.push({ id: c.o.id, ok: false, why: "its state is unknown" });
        continue;
      }
      let left = 0;
      try {
        if (c.kind === "cancel") {
          if (now.status !== "CANCELLED") {
            out.push({ id: c.o.id, ok: now.status === "TRIGGER PENDING", why: now.status });
            continue;
          }
          left = this._pendingOf(c.o) - Math.max(0, (Number(now.filled) || 0) - (Number(c.o.filled) || 0)); // what filled meanwhile needs no stop
          if (!(left > 0)) {
            out.push({ id: c.o.id, ok: true });
            continue;
          }
          const order = this._form({ exchange: c.o.exchange, symbol: c.o.symbol, product: c.o.product, side: c.o.side, type: c.o.type, quantity: left, price: c.o.type === "SL" || c.o.type === "LIMIT" ? c.o.price : undefined, trigger: c.o.type === "LIMIT" ? undefined : c.o.trigger, tag: c.o.tag, validity: "DAY" });
          const r = await this._send(by, `place (${withdrawnWord([c])} put back: the exit was not sent)`, { variety: order.variety, ...order.form }, () => this._client().place(order.variety, order.form));
          if (r && r.orderId) this._closer(r.orderId, { key: `${c.o.exchange}:${c.o.symbol}:${c.o.product}`, side: c.o.side });
          out.push({ id: c.o.id, ok: true, orderId: r && r.orderId });
        } else {
          if (!MAY_FILL.has(now.status)) {
            out.push({ id: c.o.id, ok: false, why: now.status });
            continue;
          }
          const variety = c.o.variety || "regular";
          await this._send(by, "modify (stop-loss size put back: the exit was not sent)", { id: c.o.id, variety, quantity: String(c.o.quantity) }, () => this._client().modify(variety, c.o.id, { quantity: String(c.o.quantity) }));
          out.push({ id: c.o.id, ok: true });
        }
      } catch (err) {
        // 1 Jan 2027: the answer was lost on the way, and the order may be there. "Could NOT be put back: place it again" beside an order that
        // rests would close the position twice: the book is read once more for it
        const lost = Boolean(err && (err.uncertain || err.code === "uncertain"));
        if (lost) await sleep(this.stopRetryMs);
        const again = lost ? await this.orders().catch(() => null) : null;
        const there = (again || []).find((/** @type {KiteOrder} */ x) => (c.kind === "cancel" ? !(book || []).some((y) => String(y.id) === String(x.id)) && x.symbol === c.o.symbol && x.side === c.o.side && x.type === c.o.type && Number(x.quantity) === left : String(x.id) === String(c.o.id) && Number(x.quantity) === Number(c.o.quantity)) && MAY_FILL.has(x.status));
        if (there && c.kind === "cancel") this._closer(there.id, { key: `${c.o.exchange}:${c.o.symbol}:${c.o.product}`, side: c.o.side });
        out.push(there ? { id: c.o.id, ok: true, orderId: there.id } : { id: c.o.id, ok: false, why: err && err.message ? err.message : String(err) });
      }
    }
    return out;
  }

  /** An exit that failed after stop-losses were withdrawn for it: put them back if it surely did not go, else say so. */
  async _afterFailedExit(/** @type {string} */ by, /** @type {Caught} */ err, /** @type {Ctx} */ ctx, /** @type {Withdrawn[]} */ changed) {
    if (err && (err.uncertain || err.code === "uncertain")) {
      err.message += ` The ${withdrawnWord(changed)} order${changed.length > 1 ? "s" : ""} ${changed.map((c) => c.o.id).join(", ")} ${changed.length > 1 ? "were" : "was"} withdrawn before it. The order book is read for the exit now: if it never arrived, what was withdrawn goes back by itself and you are told.`;
      return;
    }
    let book = null;
    try {
      book = await this.orders();
    } catch (_) {
      /* unknown: nothing put back blind */
    }
    const back = await this._restoreStops(by, changed, book);
    const failed = back.filter((/** @type {PutBack} */ b) => !b.ok);
    if (err && typeof err.message === "string") err.message += failed.length ? ` The ${withdrawnWord(changed)} ${failed.map((b) => b.id).join(", ")} withdrawn for it could NOT be put back: place it again in Kite now.` : ` The ${withdrawnWord(changed)} withdrawn for it was put back as it was.`;
  }

  /**
   * 28 Dec 2026 (audit L3): Zerodha may take an exit and the exchange reject it a moment later (a price outside the circuit, off
   * the tick). The stop-losses withdrawn for it are remembered with its number until it has filled; sweep() puts them back if the
   * exchange rejected it, and tells the owner either way.
   */
  _backFor(/** @type {string} */ orderId, /** @type {Back} */ back) {
    for (const [id, b] of this._exitBacks) if (this.now() - b.at > 12 * 3600000) this._exitBacks.delete(id);
    this._exitBacks.set(String(orderId), { ...back, at: this.now() });
    this._keepFollowing();
  }

  async _settleBacks(/** @type {KiteOrder[]} */ book) {
    for (const [id, b] of [...this._exitBacks]) {
      const o = book.find((x) => String(x.id) === id);
      if (!o || MAY_FILL.has(o.status)) continue;
      this._exitBacks.delete(id);
      this._keepFollowing();
      if (o.status !== "REJECTED" && o.status !== "CANCELLED") continue; // it filled: nothing to put back
      await this._settleBack(b, o);
    }
  }

  /**
   * What was withdrawn for an exit, fitted to the shares that stand with no closing order now (`bare`): put back whole after an exit that
   * filled in part, it would close more than is held.
   */
  _fitStops(/** @type {Withdrawn[]} */ changed, /** @type {number} */ bare) {
    /** @type {Withdrawn[]} */ const out = [];
    let left = bare;
    for (const c of changed) {
      const cancelled = c.kind === "cancel";
      const base = cancelled ? 0 : Number(c.quantity) || 0;
      const n = Math.min(left, cancelled ? this._pendingOf(c.o) : Math.max(0, (Number(c.o.quantity) || 0) - base));
      if (!(n > 0)) continue;
      left -= n;
      out.push({ ...c, o: cancelled ? { ...c.o, quantity: (Number(c.o.filled) || 0) + n, pending: n } : { ...c.o, quantity: base + n } });
    }
    return out;
  }

  /**
   * One exit that did not close what it was sent for: rejected, cancelled (whole, or after a part of it had filled: 1 Jan 2027, until then
   * nothing was put back and nothing said) or never arrived ("GONE"). Its stop-losses go back for the shares still open, and the owner is told.
   */
  async _settleBack(/** @type {Back} */ b, /** @type {{ id: string, status: string, message?: string, filled?: number }} */ o) {
    const id = o.id;
    const { ctx } = b;
    await this._oneAtATime(ctx.key, async () => {
      let pic;
      try {
        pic = await this._picture(ctx);
      } catch (_) {
        pic = null;
      }
      if (pic && pic.book && !pic.adjusted) return; // closed another way: nothing is put back
      const why = o.message || "";
      const side = b.changed[0].o.side;
      const covered = pic && pic.book ? this._waitingOn(pic, side) : 0;
      const ids = b.changed.map((c) => c.o.id).join(", ");
      const gone = o.status === "GONE";
      if (gone && covered && pic && covered >= Math.abs(pic.adjusted)) return; // another order closes all of it by now
      if (pic && pic.book && (pic.adjusted > 0 ? side !== "SELL" : side !== "BUY")) return; // turned round since: a stop on this side would add to it
      const bare = pic && pic.book ? Math.abs(pic.adjusted) - covered : 0;
      if (pic && pic.book && !(bare > 0) && o.status !== "REJECTED") return; // other orders close all that is open
      const fit = bare > 0 ? this._fitStops(b.changed, bare) : [];
      if (pic && fit.length) {
        const back = await this._restoreStops(b.by, fit, pic.book);
        const failed = back.filter((/** @type {PutBack} */ x) => !x.ok);
        const part = Number(o.filled) > 0 ? ` after ${o.filled} had filled` : "";
        const cancelled = o.status === "CANCELLED";
        return this.notice({ level: failed.length || !cancelled ? "danger" : "info", symbol: ctx.symbol, title: gone ? `${ctx.symbol}: the exit never reached Zerodha` : cancelled ? `${ctx.symbol}: the exit was cancelled${part ? " part way" : ""}` : `${ctx.symbol}: the exit was rejected`, text: `${gone ? "The order book does not show it" : cancelled ? `Order ${id} was cancelled${part}` : `The exchange rejected order ${id}${why ? ` (${why})` : ""}`}. ${part ? `${Math.abs(pic.adjusted)} are` : "The position is"} still open. ${failed.length ? `Its ${withdrawnWord(b.changed)} could NOT be put back: place it again now.` : `Its ${withdrawnWord(b.changed)} has been put back.`}` });
      }
      return this.notice({ level: "danger", symbol: ctx.symbol, title: `${ctx.symbol}: the exit did not happen`, text: `${gone ? "It never reached Zerodha," : `Order ${id} was ${o.status.toLowerCase()}`} and the position is still open. The ${withdrawnWord(b.changed)} ${ids} withdrawn for it is not back${covered ? `; ${covered} are covered by another order` : ": place one now"}.` });
    });
  }

  /** Close (part of) one open position with an opposite order. */
  async exit(/** @type {Input} */ input, /** @type {string} */ by) {
    this._requireOn();
    if (!input || input.confirm !== true) throw new TradingError("The exit was not confirmed.", "unconfirmed");
    const exchange = String(input.exchange || "").toUpperCase();
    const symbol = String(input.symbol || "").toUpperCase();
    const product = String(input.product || "").toUpperCase();
    const key = `${exchange}:${symbol}:${product}`;
    return this._once(input.clientRef, () =>
      this._oneAtATime(key, async () => {
        const asked = input.quantity === undefined || input.quantity === "" ? null : num(input.quantity);
        const type = String(input.type || "MARKET").toUpperCase() === "LIMIT" ? "LIMIT" : "MARKET";
        const ctx = { exchange, symbol, product, key, asked, market: type === "MARKET" };
        let plan = await this._exitPlan(await this._picture(ctx, { exit: true }), ctx);
        /** @type {Withdrawn[]} */ let changed = [];
        if (plan.stopsQty > plan.remaining) ({ plan, changed } = await this._clearStops(by, ctx, plan));
        const order = this._form({ exchange, symbol, product, side: plan.side, type, quantity: plan.want, price: input.price, protection: input.protection, tag: input.tag });
        await this._onStep(order, order.form);
        const known = { at: this.now(), last: this._lastNow(order), shown: input.refPrice };
        const went = (/** @type {{ orderId?: string } | null | undefined} */ r) => {
          this._tellSent(r, order, known);
          if (!r || !r.orderId) return;
          this._exitsSent.set(key, [...(this._exitsSent.get(key) || []), { at: this.now(), orderId: String(r.orderId), quantity: plan.want, held: plan.held }]);
          this._closer(r.orderId, { key, side: plan.side });
          if (changed.length) this._backFor(r.orderId, { by, ctx, changed });
        };
        let r;
        try {
          r = await this._sendExit(by, "exit", order.variety, order.form);
        } catch (err) {
          this._lostExit(err, order, ctx, { at: known.at, by, changed, went });
          if (changed.length) await this._afterFailedExit(by, err, ctx, changed);
          throw err;
        }
        went(r);
        return { ...r, variety: order.variety, side: order.side, quantity: plan.want, ...withdrawnIds(changed) };
      })
    );
  }

  /** Emergency: optionally cancel every pending order, then exit every open position at market. */
  async exitAll(/** @type {{ confirm?: string, cancelOpen?: boolean, clientRef?: string }} */ input, /** @type {string} */ by) {
    this._requireOn();
    if (!input || input.confirm !== "EXIT ALL") throw new TradingError('Type EXIT ALL to confirm.', "unconfirmed");
    return this._once(input.clientRef, async () => {
      /** @type {ExitLine[]} */ const results = [];
      if (input.cancelOpen) {
        // a stop-loss that protects an open position is left to that position's own exit below: withdrawn here, it was lost for good
        // when Zerodha then refused the exit (28 Dec 2026, audit L2)
        const open = new Map((await this._heldNow()).net.filter((x) => x.quantity !== 0).map((x) => [`${x.exchange}:${x.symbol}:${x.product}`, x.quantity]));
        const guards = (/** @type {KiteOrder} */ o) => {
          const q = open.get(`${o.exchange}:${o.symbol}:${o.product}`) || 0;
          return this._isStop(o) && ((q > 0 && o.side === "SELL") || (q < 0 && o.side === "BUY"));
        };
        // 1 Jan 2027: an order book that could not be read stopped "Exit all" before the first exit. The positions are closed all the same;
        // each exit looks at the book again for itself
        /** @type {KiteOrder[]} */ const book = await this.orders().catch((err) => {
          results.push({ kind: "cancel", symbol: "", ok: false, error: `The waiting orders could not be read (${err && err.message ? err.message : err}): look in Kite for any that are left.` });
          return (err && Array.isArray(err.known) && err.known) || [];
        });
        const pending = book.filter((o) => LIVE.has(o.status) && !o.parentId && !guards(o));
        const asked = new Set();
        for (const o of pending) {
          try {
            const r = await this._send(by, "cancel (exit all)", { id: o.id, variety: o.variety }, () => this._client().cancel(o.variety, o.id));
            results.push({ kind: "cancel", symbol: o.symbol, orderId: r.orderId, ok: true });
            asked.add(String(o.id));
          } catch (err) {
            results.push({ kind: "cancel", symbol: o.symbol, orderId: o.id, ok: false, error: err.message });
          }
        }
        // the exits are planned once the exchange has finished cancelling: an exit still "cancel pending" read as one that was
        // closing the position, so nothing was sent for it (audit L12)
        for (const ms of asked.size ? this._confirmWaits : []) {
          if (ms) await sleep(ms);
          const left = (await this.orders().catch(() => [])).filter((/** @type {KiteOrder} */ o) => asked.has(String(o.id)) && MAY_FILL.has(o.status));
          if (!left.length) break;
        }
      }
      const { net, lost } = await this._heldNow();
      for (const key of lost) results.push({ kind: "exit", symbol: key.split(":")[1] || "", product: key.split(":")[2] || "", ok: false, error: "Zerodha's answer for this position could not be read: close it in Kite." });
      for (const p of net.filter((x) => x.quantity !== 0)) {
        // 6 Dec 2026: one position at a time with the other exits; the closing orders still working are not sold twice; the
        // resting stop-losses are withdrawn first (the closing rule above), and a position its stop has just closed is left
        const side = p.quantity > 0 ? "SELL" : "BUY";
        const key = `${p.exchange}:${p.symbol}:${p.product}`;
        /** @type {Ctx} */ const ctx = { exchange: p.exchange, symbol: p.symbol, product: p.product, key, asked: null };
        await this._oneAtATime(key, async () => {
          let plan, pic;
          try {
            pic = await this._picture(ctx, { exit: true });
            plan = await this._exitPlan(pic, ctx);
          } catch (err) {
            // 2 Jan 2027: what waits is a target the price is not at, so nothing closes this position: it was listed as done. Said plainly;
            // what is sent is unchanged (taking the target away first, as "Exit" does, is a change of the order path: improvement/BACKLOG.md)
            const far = err && err.code === "exit_waiting" && pic ? this._targetsFor({ ...ctx, market: true, away: undefined }, p, pic.live.filter((o) => o.side === side && !this._isStop(o)), 0, side) : [];
            if (far.length) return results.push({ kind: "exit", symbol: p.symbol, product: p.product, quantity: Math.abs(p.quantity), side, ok: false, waiting: true, error: `STILL OPEN: a target away from the price (₹${far[0].price}, order ${far[0].id}) holds these shares. Cancel it, or tick "cancel the waiting orders", then exit again.` });
            if (err && err.code === "exit_waiting") return results.push({ kind: "exit", symbol: p.symbol, product: p.product, quantity: 0, side, ok: true, waiting: true, note: err.message });
            if (err && err.code === "no_position") return results.push({ kind: "exit", symbol: p.symbol, product: p.product, quantity: 0, side, ok: true, waiting: true, note: "just closed by an earlier exit or its stop-loss" });
            return results.push({ kind: "exit", symbol: p.symbol, product: p.product, quantity: Math.abs(p.quantity), ok: false, error: err && err.message ? err.message : String(err) });
          }
          /** @type {Withdrawn[]} */ let changed = [];
          try {
            if (plan.stopsQty > plan.remaining) ({ plan, changed } = await this._clearStops(by, ctx, plan));
          } catch (err) {
            if (err && err.code === "no_position") return results.push({ kind: "exit", symbol: p.symbol, product: p.product, quantity: 0, side, ok: true, waiting: true, note: "just closed by its stop-loss" });
            return results.push({ kind: "exit", symbol: p.symbol, product: p.product, quantity: Math.abs(p.quantity), ok: false, error: err && err.message ? err.message : String(err) });
          }
          const qty = plan.want;
          try {
            // the side and the size are the plan's, read a moment ago: a position turned round meanwhile was made larger (1 Jan 2027)
            const order = this._form({ exchange: p.exchange, symbol: p.symbol, product: p.product, side: plan.side, type: "MARKET", quantity: qty });
            const known = { at: this.now(), last: this._lastNow(order) };
            const went = (/** @type {{ orderId?: string } | null | undefined} */ r) => {
              this._tellSent(r, order, known);
              if (!r || !r.orderId) return;
              this._exitsSent.set(key, [...(this._exitsSent.get(key) || []), { at: this.now(), orderId: String(r.orderId), quantity: qty, held: plan.held }]);
              this._closer(r.orderId, { key, side: plan.side });
              if (changed.length) this._backFor(r.orderId, { by, ctx, changed });
            };
            let r;
            try {
              r = await this._sendExit(by, "exit (exit all)", "regular", order.form);
            } catch (err) {
              this._lostExit(err, order, ctx, { at: known.at, by, changed, went });
              if (changed.length) await this._afterFailedExit(by, err, ctx, changed);
              throw err;
            }
            went(r);
            results.push({ kind: "exit", symbol: p.symbol, product: p.product, quantity: qty, side: order.side, orderId: r.orderId, ok: true, ...(plan.working.quantity ? { waiting: plan.working.quantity } : {}), ...withdrawnIds(changed) });
          } catch (err) {
            results.push({ kind: "exit", symbol: p.symbol, product: p.product, quantity: Math.abs(p.quantity), ok: false, error: err.message });
          }
        });
      }
      return { results, ok: results.every((r) => r.ok) };
    });
  }

  /**
   * The closing rule's sweep: closing orders sent from here (exits, protective stops, a stop changed into an exit) that now
   * close MORE than is held — the position was closed another way: by its stop-loss, an approved Exit Guard popup, a chat
   * card, by hand in Kite — are cancelled, or made smaller, at once, so none of them can fire later and open a position the
   * other way. Orders placed elsewhere are never touched (a resting stop with no position may be someone's entry). Runs a
   * moment after each fill or cancel Zerodha reports, and every few seconds (startSweeper); only with the Trading switch ON
   * and only on the server holding the trading lease. Never opens or enlarges anything.
   */
  sweep(/** @type {string} */ by = "trading (closing rule)") {
    if (this._sweepRun) return this._sweepRun;
    this._sweepRun = this._sweep(by).finally(() => {
      this._sweepRun = null;
    });
    return this._sweepRun;
  }

  /** @returns {Promise<Swept>} */
  async _sweep(/** @type {string} */ by) {
    /** @type {Swept} */ const out = { cut: [], failed: [], skipped: "" };
    const barred = this._maySweep();
    if (barred) return { ...out, skipped: barred };
    let book;
    const readAt = this.now();
    try {
      book = await this.orders();
    } catch (err) {
      return { ...out, skipped: `the order book could not be read (${err && err.message ? err.message : err})` };
    }
    // the Risk Guardian's resting stops are closing orders by construction (this also covers them after a restart)
    for (const o of book) if (RG_TAG.test(String(o.tag || "")) && MAY_FILL.has(o.status) && !this._closers.has(String(o.id))) this._closer(o.id, { key: `${o.exchange}:${o.symbol}:${o.product}`, side: o.side });
    this._findLostStops(book);
    if (this._lostSent.length) await this._findLostSent(book, readAt);
    for (const [id, e] of this._resume) {
      this._resume.delete(id);
      this._stopLoop(id, e);
    }
    const had = this._closers.size;
    for (const [id, c] of this._closers) {
      const o = book.find((/** @type {KiteOrder} */ x) => String(x.id) === id);
      // one sent while this book was being read is not in it yet: it is kept, not forgotten (28 Dec 2026, audit L10)
      if (o ? !MAY_FILL.has(o.status) : this.now() - c.at > 10000) this._closers.delete(id);
    }
    if (this._closers.size !== had) this._keepFollowing();
    // an entry whose fill was never heard here (a restart, a dropped stream): the order book says it
    for (const id of [...this._opened.keys()]) {
      const o = book.find((/** @type {KiteOrder} */ x) => String(x.id) === id);
      if (o) this._tellOpened({ id, status: o.status, filled: Number(o.filled) || 0, quantity: Number(o.quantity) || 0, average: Number(o.average) || 0 });
    }
    // a stop placed here that was refused while nobody was listening
    for (const id of [...this._autoStops.keys()]) {
      const o = book.find((/** @type {KiteOrder} */ x) => String(x.id) === id);
      if (o && o.status === "REJECTED") this._stopRejected({ id, status: o.status, message: o.message || "" });
      else if (o && !MAY_FILL.has(o.status)) this._autoStops.delete(id);
    }
    if (this._exitBacks.size) await this._settleBacks(book);
    const keys = new Set([...this._closers.values()].map((c) => c.key));
    for (const key of keys) {
      const [exchange, symbol, product] = key.split(":");
      await this._oneAtATime(key, async () => {
        let pic;
        try {
          pic = await this._picture({ exchange, symbol, product });
        } catch (_) {
          return;
        }
        if (!pic.book) return; // the fills cannot be counted: nothing is cut blind
        for (const side of ["BUY", "SELL"]) {
          const closes = (pic.adjusted > 0 && side === "SELL") || (pic.adjusted < 0 && side === "BUY");
          const held = closes ? Math.abs(pic.adjusted) : 0;
          let excess = this._waitingOn(pic, side) - held;
          if (excess <= 0) continue;
          // 1 Jan 2027: while shares are held, what the owner typed on the ticket is left alone, as it was, but for two: a size larger than
          // what is held, and a target beside a stop placed here. Of those two the target goes: the stop went, and nobody was told
          const typed = (/** @type {KiteOrder} */ o) => Boolean((this._closers.get(String(o.id)) || {}).typed);
          const mine = pic.live.filter((o) => o.side === side && this._closers.has(String(o.id)) && o.status !== "CANCEL PENDING");
          const guarded = mine.some((o) => this._isStop(o) && !typed(o));
          const rank = (/** @type {KiteOrder} */ o) => (held && typed(o) && !this._isStop(o) ? 2 : this._isStop(o) ? 1 : 0);
          const ours = mine
            .filter((o) => !held || !typed(o) || this._pendingOf(o) > held || (guarded && !this._isStop(o)))
            .sort((a, b) => rank(b) - rank(a)); // a typed target beside a stop, then resting stops, then working exits
          for (const o of ours) {
            if (excess <= 0 || this._maySweep()) break; // switched OFF by hand meanwhile: nothing more is sent
            const pend = this._pendingOf(o);
            const variety = o.variety || "regular";
            const why = held ? `${symbol}: ${held} held, the closing orders came to ${held + excess}` : `${symbol}: the position is closed`;
            try {
              if (pend <= excess) {
                await this._send(by, "cancel (closing rule: the position is already closed)", { id: o.id, variety, why }, () => this._client().cancel(variety, o.id));
                out.cut.push({ id: o.id, symbol, kind: "cancel", why });
                excess -= pend;
                if (held && typed(o)) this.notice({ level: "warn", symbol, title: `${symbol}: your ${this._isStop(o) ? "stop" : "target"} was withdrawn`, text: `Order ${o.id} (${o.side} ${pend}) and the other closing orders came to more than the ${held} held; both filling would open a position the other way.${this._isStop(o) ? "" : " The stop-loss stays. To close at a limit instead, use Exit: it takes the stop away with it."}` });
              } else {
                const quantity = (Number(o.filled) || 0) + pend - excess;
                await this._send(by, "modify (closing rule: cut to what is held)", { id: o.id, variety, quantity: String(quantity), why }, () => this._client().modify(variety, o.id, { quantity: String(quantity) }));
                out.cut.push({ id: o.id, symbol, kind: "cut", quantity, why });
                excess = 0;
              }
            } catch (err) {
              out.failed.push({ id: o.id, symbol, error: err && err.message ? err.message : String(err) });
            }
          }
        }
      });
    }
    if (out.cut.length) this.log.warn(`[trading] closing rule: ${out.cut.map((/** @type {Cut} */ c) => `${c.symbol} ${c.kind === "cancel" ? "cancelled" : `cut to ${c.quantity}`} ${c.id}`).join("; ")}`);
    if (out.failed.length) this.log.error(`[trading] closing rule: could not withdraw ${out.failed.map((f) => `${f.symbol} ${f.id} (${f.error})`).join("; ")} — check Kite`);
    return out;
  }

  /** Would the clean-up of a closed trade act now? */
  tidies() {
    return this._maySweep() === "" && this._state().cancelOnClose !== false;
  }

  /** Why nothing may be withdrawn by this server's own clock now; "" when it may. */
  _maySweep() {
    // turned off by the schedule (3:25 PM), what this server itself still has at the exchange is looked after until it is over
    if (!this._state().enabled && !(this._state().changedBy === AUTO_BY && (this._looksAfter() || this.closedTrade.held.size))) return "the Trading switch is OFF";
    if (this.lease && typeof this.lease.held === "function" && !this.lease.held()) return (this.lease.parked && this.lease.parked()) || "another DrishtiAI server holds the trading lease";
    return "";
  }

  /** Cancel whatever still waits of a trade once its position is closed (closedtrade.js): on or off. */
  setCancelOnClose(/** @type {boolean} */ on, /** @type {string} */ by) {
    this.store.update((d) => {
      d.trading = { ...this._state(), cancelOnClose: Boolean(on) };
    });
    this._audit(by, on ? "cancel-on-close-on" : "cancel-on-close-off", {}, { ok: true });
    return this.status();
  }

  /** Is a stop of this desk's own (the ticket's, Chat Trade's, the sniper's) about to go for this position? The Risk Guardian waits for it. */
  stopComing(/** @type {{ exchange: string, symbol: string, product: string }} */ p) {
    const same = (/** @type {Opened} */ e) => e.exchange === p.exchange && e.symbol === p.symbol && e.product === p.product;
    if ([...this._stopping.values(), ...this._resume.values()].some(same)) return true;
    if ([...this._opened.values()].some((e) => e.auto && same(e))) return true;
    return Boolean(this.stopOwed && this.stopOwed(p.symbol));
  }

  /** Is anything of this server's own at the exchange, or on its way there, that could still need it? */
  _looksAfter() {
    return Boolean(this._closers.size || this._exitBacks.size || this._resume.size || this._lostStops.length || this._lostSent.length || [...this._opened.values()].some((e) => e.auto));
  }

  /** Closing orders whose answer never came back, found in the order book: from here on they are withdrawn like the others. */
  _findLostStops(/** @type {KiteOrder[]} */ book) {
    if (!this._lostStops.length) return;
    this._lostStops = this._lostStops.filter((x) => {
      const o = book.find((b) => !this._sentIds.has(String(b.id)) && !this._closers.has(String(b.id)) && b.tag === x.tag && `${b.exchange}:${b.symbol}:${b.product}` === x.key && b.side === x.side && b.quantity === x.quantity && !(istMs(String(b.placedAt)) < x.at - 15000));
      if (!o) return this.now() - x.at < REF_MS; // looked for as long as a lost answer is remembered
      this._sentIds.add(String(o.id));
      if (MAY_FILL.has(o.status)) this._closer(o.id, { key: x.key, side: x.side });
      if (x.placed && (MAY_FILL.has(o.status) || o.status === "COMPLETE")) this.notice({ kind: "stop-placed", placed: { orderId: String(o.id), entryId: x.placed.entryId, quantity: x.placed.quantity }, level: "ok", symbol: o.symbol, title: `${o.symbol}: the stop did reach the exchange`, text: `The order book shows it: ${o.side === "SELL" ? "sell" : "buy"} ${o.quantity} at ₹${x.placed.price} (order ${o.id}). Nothing more is needed.` });
      return false;
    });
  }

  /**
   * 31 Dec 2026: an entry or an exit whose answer never came back, looked for in the order book. Found: everything that follows a sent
   * order is done then (the entry's stop at its fill, the exit withdrawn when its position is closed another way). Not there GONE_MS
   * after the answer was given up: it never arrived, and that is said, with the stop-loss withdrawn for an exit put back. It is looked
   * for a while longer all the same.
   */
  async _findLostSent(/** @type {KiteOrder[]} */ book, /** @type {number} */ readAt) {
    for (const x of [...this._lostSent]) {
      const o = book.find((b) => !this._sentIds.has(String(b.id)) && b.tag === x.tag && b.exchange === x.exchange && b.symbol === x.symbol && b.product === x.product && b.side === x.side && b.quantity === x.quantity && !(istMs(String(b.placedAt)) < x.at - 15000));
      const drop = () => (this._lostSent = this._lostSent.filter((y) => y !== x));
      try {
        if (o) {
          drop();
          this._sentIds.add(String(o.id));
          await x.found(o);
        } else {
          if (!x.told && readAt - x.since >= GONE_MS) {
            x.told = true;
            await x.gone();
          }
          if (this.now() - x.since >= REF_MS) drop();
        }
      } catch (err) {
        this.log.warn(`[trading] an order whose answer was lost (${x.symbol}) could not be followed: ${err && err.message ? err.message : err}`);
      }
    }
  }

  /** An exit whose answer was lost: see _findLostSent. */
  _lostExit(/** @type {Caught} */ err, /** @type {FormOut} */ order, /** @type {Ctx} */ ctx, /** @type {LostExit} */ { at, by, changed, went }) {
    if (!err || !err.uncertain) return;
    this._lostSent.push({
      at,
      since: this.now(),
      exchange: order.exchange,
      symbol: order.symbol,
      product: order.product,
      side: order.side,
      quantity: order.quantity,
      tag: order.form.tag,
      found: async (/** @type {KiteOrder} */ o) => went({ orderId: String(o.id) }),
      gone: async () => {
        if (changed.length) return this._settleBack({ by, ctx, changed }, { id: "", status: "GONE", message: "" });
        return this.notice({ level: "warn", symbol: ctx.symbol, title: `${ctx.symbol}: the exit never reached Zerodha`, text: `The answer to ${order.side} ${order.quantity} was lost, and the order book does not show it. If the position is still open, press the exit again.` });
      },
    });
  }

  /** A sweep a moment after a fill or a cancel (debounced), when the sweeper runs. */
  _sweepSoon() {
    if (!this.sweepAuto || !(this._closers.size || this._exitBacks.size || this._lostStops.length || this._lostSent.length) || this._sweepTimer) return;
    this._sweepTimer = setTimeout(() => {
      this._sweepTimer = null;
      this.sweep().catch((err) => this.log.warn(`[trading] closing rule sweep: ${err && err.message ? err.message : err}`));
    }, 200);
    if (this._sweepTimer.unref) this._sweepTimer.unref();
  }

  /** The sweeper: after each reported fill or cancel, and every few seconds while closing orders sent from here wait. */
  startSweeper(/** @type {number} */ everyMs = 3000) {
    this.sweepAuto = true;
    if (this._sweepEvery) return;
    let n = 0;
    this._sweepEvery = setInterval(() => {
      n += 1;
      // every few seconds while closers wait; now and then anyway, to pick up the Risk Guardian's stops after a restart
      // 31 Dec 2026: and while an entry waits whose stop goes by itself at the fill. Its fill is normally heard on Zerodha's
      // stream; if that word is lost, the order book says it within seconds (see _sweep), not after half a minute.
      if (this._closers.size || this._exitBacks.size || this._resume.size || this._lostStops.length || this._lostSent.length || this._stopWaits(n) || n % 10 === 0) withPriority("trade", () => this.sweep()).catch((err) => this.log.warn(`[trading] closing rule sweep: ${err && err.message ? err.message : err}`));
      withPriority("trade", () => this.closedTrade.turn()).catch((err) => this.log.warn(`[trading] closed trade: ${err && err.message ? err.message : err}`));
    }, everyMs);
    if (this._sweepEvery.unref) this._sweepEvery.unref();
  }

  /** Is an entry waiting whose stop is placed at its fill? Every turn in its first half minute, every third one after. */
  _stopWaits(/** @type {number} */ n) {
    const now = this.now();
    for (const e of this._opened.values()) if (e.auto && (now - (e.at || 0) < 30000 || n % 3 === 0)) return true;
    return false;
  }

  stopSweeper() {
    this.sweepAuto = false;
    this.closedTrade.stop();
    if (this._sweepEvery) clearInterval(this._sweepEvery);
    this._sweepEvery = null;
    if (this._sweepTimer) clearTimeout(this._sweepTimer);
    this._sweepTimer = null;
  }

  /* ------------------------------------------------------------------ GTT */
  // 5 Dec 2026, for the Risk Guardian (docs/architecture/26-risk-guardian.md): a stop for a position that may be carried
  // overnight has to be a GTT, because a day order dies at the close. Only ONE kind of GTT can be placed from here: a single
  // trigger whose LIMIT order CLOSES (part of) something already held. A GTT that would open a position is refused.

  gtts() {
    return this._call((b) => b.gtts());
  }

  async _gttForm(/** @type {Input} */ input) {
    const exchange = String(input.exchange || "").toUpperCase();
    const symbol = String(input.symbol || "").trim().toUpperCase();
    const side = String(input.side || "").toUpperCase();
    const product = String(input.product || "").toUpperCase();
    const quantity = num(input.quantity);
    const trigger = num(input.trigger);
    const price = num(input.price);
    const last = num(input.last);
    if (!EXCHANGES.includes(exchange)) throw new TradingError("Choose an exchange: NSE, BSE, NFO, BFO, MCX, CDS or BCD.");
    if (!SYMBOL_RE.test(symbol)) throw new TradingError("That is not a valid trading symbol.");
    if (!SIDES.includes(side)) throw new TradingError("The GTT must be a BUY or a SELL.");
    if (!(product === "CNC" || product === "NRML")) throw new TradingError("A GTT is for CNC (delivery) and NRML (F&O carry-forward) only. Intraday (MIS) positions are protected by a stop-loss order.");
    if (product === "CNC" && !CASH.has(exchange)) throw new TradingError("CNC (delivery) is for NSE and BSE stocks.");
    if (product === "NRML" && CASH.has(exchange)) throw new TradingError("NRML is for F&O and commodities.");
    if (!(Number.isInteger(quantity) && quantity >= 1 && quantity <= 1000000)) throw new TradingError("The quantity must be a whole number above zero.");
    if (!(trigger > 0) || !(price > 0) || !(last > 0)) throw new TradingError("A GTT needs a trigger price, a limit price and the last price, all above zero.");
    if (side === "SELL" ? !(trigger < last && price <= trigger) : !(trigger > last && price >= trigger)) throw new TradingError("A protective GTT triggers on the losing side of the last price, and its limit lies at or beyond the trigger.");
    if (!(await this._reduces({ exchange, symbol, product, side, quantity }))) throw new TradingError("This desk places a GTT only to close something already held. This one would open a position.", "gtt_opens", 422);
    return { exchange, symbol, side, quantity, product, trigger: round2(trigger), price: round2(price), last: round2(last) };
  }

  async placeGtt(/** @type {Input} */ input, /** @type {string} */ by) {
    this._requireOn();
    if (!input || input.confirm !== true) throw new TradingError("The GTT was not confirmed.", "unconfirmed");
    const g = await this._gttForm(input);
    return this._once(input.clientRef, () => this._send(by, "gtt place", { tradingsymbol: g.symbol, transaction_type: g.side, ...g }, () => this._client().placeGtt(g)));
  }

  async modifyGtt(/** @type {number} */ id, /** @type {Input} */ input, /** @type {string} */ by) {
    this._requireOn();
    if (!(Number.isInteger(Number(id)) && Number(id) > 0)) throw new TradingError("That is not a GTT id.");
    if (!input || input.confirm !== true) throw new TradingError("The change was not confirmed.", "unconfirmed");
    const g = await this._gttForm(input);
    return this._once(input.clientRef, () => this._send(by, "gtt modify", { id: Number(id), tradingsymbol: g.symbol, transaction_type: g.side, ...g }, () => this._client().modifyGtt(Number(id), g)));
  }

  async deleteGtt(/** @type {number} */ id, /** @type {{ clientRef?: string } | undefined} */ input, /** @type {string} */ by) {
    this._requireOn();
    if (!(Number.isInteger(Number(id)) && Number(id) > 0)) throw new TradingError("That is not a GTT id.");
    return this._once((input && input.clientRef) || "", () => this._send(by, "gtt delete", { id: Number(id) }, () => this._client().deleteGtt(Number(id))));
  }

  /* ------------------------------------------------------- live updates */

  stream(/** @type {(ev: { type: string, status?: StatusOut, update?: Update }) => unknown} */ send) {
    const fn = (/** @type {Update} */ u) => send({ type: "order", update: u });
    this._listeners.add(fn);
    send({ type: "hello", status: this.status() });
    return () => this._listeners.delete(fn);
  }
}

module.exports = { TradingService, TradingError, LIVE, TAG, TAG_RE, INTERNAL, OWN_STOP, istMs };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs2 */
/** @typedef {InstanceType<typeof import("../market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("../store").Store>} Store */
/** @typedef {InstanceType<typeof import("./broker").KiteBroker>} KiteBroker2 */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {import("../types/trading").Position} Position */
/** @typedef {import("../types/trading").Positions} Positions */
/** @typedef {import("../types/trading").Order} KiteOrder */
/** @typedef {import("../types/trading").Trade} KiteTrade */
/** @typedef {import("./lossshield").CleanOut} CleanOut */
/** @typedef {import("./lossshield").StandingBreach} StandingBreach */
/** @typedef {import("./lossshield").Lock} Lock */
/** What was thrown, whoever threw it. @typedef {Error & { code?: string, status?: number, type?: string, uncertain?: boolean, busy?: boolean, tokenExpired?: boolean, cause?: any }} Caught */

/* What is kept of trading in the site's store */
/** @typedef {{ enabled: boolean, changedAt: string | null, changedBy: string, maxQty: number, maxValue: number, protection: number, cancelOnClose?: boolean, allOff?: { at: string, ids: string[], was?: Record<string, string> } | null, autoSwitch?: { enabled?: boolean, on?: string, off?: string, v?: number }, autoDone?: { day: string, on?: string, off?: string, holiday?: string }, risk?: import("./risk").RiskRules, riskLock?: Lock, discipline?: import("./discipline").Settings, disciplineDay?: import("./discipline").Day, dayHistory?: DayBest[], lossShield?: import("./lossshield").Input, lossShieldLock?: Lock, lossShieldDay?: { day: string, base: number }, lossShieldStops?: { day: string, stops: Record<string, NamedStop> }, following?: Following }} TradingState */
/** What a restart must not forget. @typedef {{ day: string, closers: Record<string, { key: string, side: string, at: number, typed?: boolean }>, opened: Record<string, Opened>, stopping: Record<string, Opened>, autoStops: Record<string, AutoStop>, withdrawn?: string[], exitBacks?: Record<string, ExitBack> }} Following */
/** One day's best and what was kept of it. @typedef {{ day: string, peak: number, peakAt: number | null, pnl: number, at: number, base?: number | null, pledge?: number, choices?: Choice[] }} DayBest */
/** @typedef {{ at: string, choice: string, pnl: number, pledge?: number }} Choice */
/** The stop named with an entry. @typedef {{ stop: number, side: string, at: number, orderId: string, seen: boolean, prev: { stop: number, side: string, at: number } | null }} NamedStop */

/* What comes in */
/** What a page or another part of the desk sends for an order; every field is read and checked (_form). The marks are symbols no page can send. @typedef {{ exchange?: string, symbol?: string, side?: string, type?: string, product?: string, quantity?: number | string | null, price?: number | string | null, confirm?: boolean, clientRef?: string, trigger?: number | string | null, variety?: string, icebergLegs?: number | string, refPrice?: number | string | null, stop?: number | string | null, validity?: string, tag?: string, reduceOnly?: boolean, autoStop?: boolean, again?: boolean, protection?: number | string | null, last?: number | string | null, [mark: symbol]: boolean | undefined }} Input */
/** @typedef {{ dir: string, store: Store, market: MarketService, fetchImpl?: (url: string, init?: any) => Promise<import("../market/kite").Res>, now?: () => number, log?: Log, gapMs?: number, docs?: FileDocs2 }} ConstructorArgs */

/* An order on its way */
/** Kite's own form of an order: all text. @typedef {{ exchange?: string, tradingsymbol?: string, transaction_type?: string, order_type?: string, product?: string, quantity?: string, validity?: string, tag?: string, price?: string, trigger_price?: string, market_protection?: string, iceberg_legs?: string, iceberg_quantity?: string }} KiteForm */
/** What one order is, as far as its size and its price go. @typedef {{ exchange: string, symbol: string, product: string, side: string, quantity: number, price?: number | null, trigger?: number | null }} Sized */
/** An order to be weighed: a checked one, or one worked out. @typedef {Sized & { variety?: string, form: KiteForm }} Weighed */
/** A checked order. @typedef {Sized & { variety: string, form: KiteForm, price: number | null, trigger: number | null }} FormOut */
/** @typedef {{ step: number, moved: { field: string, from: number, to: number }[] }} Stepped */
/** What the answer to an order says. @typedef {{ orderId: string, variety?: string, side?: string, quantity?: number, stepped?: Stepped, bare?: { stop: StopHintOut | null }, stopsWithdrawn?: string[], targetsWithdrawn?: string[], repeated?: boolean, lostAnswer?: boolean }} OrderAnswer */
/** What the feedback on real fills is told of a sent order. @typedef {{ id: string, at: number, exchange: string, symbol: string, side: string, product: string, type?: string, qty: number, limit: number | null, trigger: number | null, last: number | null, shown: number | null, opens?: boolean, mixed?: boolean }} Sent */
/** What the Risk Guardian is asked before an entry. @typedef {{ exchange: string, symbol: string, side: string, product: string, quantity: number, type?: string, price?: number | null, trigger?: number | null, refPrice?: number | null }} PreTrade */
/** @typedef {{ at: number, exchange: string, symbol: string, product: string, side: string, quantity: number, orderId?: string }} Lost */
/** @typedef {Lost & { since: number, tag?: string, found: (o: KiteOrder) => Promise<unknown>, gone: () => Promise<unknown>, told?: boolean }} LostSent */
/** @typedef {{ at: number, key: string, side: string, quantity: number, tag?: string, placed?: { entryId: string, quantity: number, price: number } }} LostStop */

/* An open entry and its stop */
/** @typedef {NonNullable<Awaited<ReturnType<TradingService["_stopHint"]>>>} StopHintOut */
/** An intraday entry whose stop is not at the exchange yet. @typedef {{ exchange: string, symbol: string, side: string, product: string, quantity: number, named: boolean, stop: StopHintOut | null, auto?: boolean, amo?: boolean, by?: string, at?: number, want?: number, sent?: number, told?: number, done?: number }} Opened */
/** The same as a page is told of it. @typedef {{ orderId?: string, exchange: string, symbol: string, side: string, product: string, quantity: number, of?: number, stop: number | null, from?: string, named: boolean, auto?: boolean }} Entry */
/** @typedef {{ entry: Entry, more: number, symbol: string, at: number }} AutoStop */

/* An exit */
/** A waiting order taken away (or cut) for an exit, as it was. @typedef {{ o: KiteOrder, kind: string, quantity: number }} Withdrawn */
/** @typedef {{ exchange: string, symbol: string, product: string, key: string, asked: number | null, market?: boolean, away?: Set<string> }} Ctx */
/** @typedef {Awaited<ReturnType<TradingService["_picture"]>>} PictureOut */
/** @typedef {Awaited<ReturnType<TradingService["_exitPlan"]>>} ExitPlanOut */
/** @typedef {{ by: string, ctx: Ctx, changed: Withdrawn[] }} Back */
/** @typedef {Back & { at: number }} ExitBack */
/** @typedef {{ at: number, by: string, changed: Withdrawn[], went: (r: { orderId?: string }) => unknown }} LostExit */
/** @typedef {{ at: number, orderId: string, quantity: number, held: number }} ExitSent */
/** @typedef {{ id: string, ok: boolean, orderId?: string, why?: string }} PutBack */
/** @typedef {{ id: string, symbol: string, kind: string, quantity?: number, why: string }} Cut */
/** @typedef {{ cut: Cut[], failed: { id: string, symbol: string, error: string }[], skipped: string }} Swept */
/** One line of "Exit all". @typedef {{ kind: string, symbol: string, product?: string, quantity?: number, side?: string, orderId?: string, ok: boolean, stopsWithdrawn?: string[], targetsWithdrawn?: string[], waiting?: boolean | number, note?: string, error?: string }} ExitLine */

/* What the pages are told */
/** An order update from Zerodha's stream. @typedef {{ at?: string, id: string, status: string, symbol?: string, side?: string, filled?: number, quantity?: number, average?: number, message?: string, exchange?: string, product?: string, seq?: number }} Update */
/** @typedef {{ level?: string, title?: string, text?: string, symbol?: string, at?: string, seq?: number, kind?: string, entry?: Entry, placed?: { orderId: string, entryId: string, quantity: number } }} Notice */
/** @typedef {{ type: string, notice?: Notice, status?: StatusOut }} PushEvent */
/** @typedef {{ id: string, ok: boolean | null, text: string }} Check */
/** The check before an order is sent. @typedef {{ order: { exchange: string, symbol: string, side: string, product: string, type?: string, quantity: number, variety?: string }, margin: number | null, charges: import("./broker").ChargesParts & { total: number } | null, available: number | null, enough: boolean | null, value: number | null, reduces: boolean, checks: Check[], leverage?: number | null, shield?: { ok: boolean, code: string, risk: import("./lossshield").Risk | null }, ok?: boolean, marginNote?: string, nudges?: { level: string, text: string }[], stopHint?: StopHintOut | null }} Out */
/** @typedef {{ on: false } | { on: true, tradeCap: number | null, lock: Lock | null, stop: number | null, stopSide: string | null }} ShieldForResult */
/** @typedef {ReturnType<TradingService["status"]>} StatusOut */
/** @typedef {ReturnType<TradingService["autoSwitch"]>} AutoSwitchOut */
/** @typedef {ReturnType<TradingService["_shieldLimits"]>} ShieldLimitsOut */
/** @typedef {ReturnType<TradingService["_shieldLockNow"]>} ShieldLockNowOut */
/** @typedef {Awaited<ReturnType<TradingService["shieldFit"]>>} ShieldFitOut */
/** @typedef {Awaited<ReturnType<TradingService["riskStatus"]>>} RiskStatusOut */
/** @typedef {Awaited<ReturnType<TradingService["_openRisk"]>>} OpenRiskOut */
/** @typedef {Record<string, number | null>} AlikeOut */
/** @typedef {Awaited<ReturnType<TradingService["_gttForm"]>>} GttFormOut */
/** @typedef {ReturnType<TradingService["_putDay"]>} PutDayOut */
/** @typedef {KiteForm} FormForm */
/** @typedef {ExitLine} OnceResult */
/** @typedef {Update} StatusLimits */
/** @typedef {Update} StatusUpdate */
/** @typedef {{ at: string, errors: Record<string, string>, funds?: import("../types/trading").Funds | null, positions?: Positions | null, holdings?: import("../types/trading").Holding[] | null, orders?: KiteOrder[] | null, trades?: KiteTrade[] | null, status?: StatusOut, squareOff?: ReturnType<TradingService["_squareOffs"]>, circuit?: Record<string, unknown>, charges?: ReturnType<typeof dayCharges> | null }} Summary */
