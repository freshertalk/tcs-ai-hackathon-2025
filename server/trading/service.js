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
const { sessionFor } = require("../market/session");
const { FileDocs } = require("../docs");
const { KiteError } = require("../market/kite");
const { KiteBroker } = require("./broker");
const risk = require("./risk");
const discipline = require("./discipline");
const { greenDays } = require("./greendays");
const { TradeJournal, excursion } = require("./journal");

const EXCHANGES = ["NSE", "BSE", "NFO", "BFO", "MCX", "CDS", "BCD"];
const CASH = new Set(["NSE", "BSE"]);
const SIDES = ["BUY", "SELL"];
const TYPES = ["MARKET", "LIMIT", "SL", "SL-M"];
const PRODUCTS = ["CNC", "MIS", "NRML"];
const VARIETIES = ["regular", "amo"];
const ICEBERG = "iceberg"; // placed only by a caller inside the server (Chat Trade); changed and cancelled like the others
const INTERNAL = Symbol.for("vpt.trading.internal"); // the mark that a request comes from code inside the server, not from a page
const VALIDITIES = ["DAY", "IOC"];
const SYMBOL_RE = /^[A-Z0-9][A-Z0-9&_.-]{0,39}$/;
const ORDER_ID_RE = /^[0-9A-Za-z]{4,40}$/;
const REF_RE = /^[A-Za-z0-9_-]{8,64}$/;
const LIVE = new Set(["OPEN", "TRIGGER PENDING", "AMO REQ RECEIVED", "OPEN PENDING", "VALIDATION PENDING", "PUT ORDER REQ RECEIVED", "MODIFY PENDING", "MODIFY VALIDATION PENDING"]);
const TAG = "vptdesk";
const TAG_RE = /^[A-Za-z0-9]{1,20}$/;
const REF_MS = 2 * 60000;
const DEFAULTS = { maxQty: 5000, maxValue: 500000, protection: -1 };

class TradingError extends Error {
  constructor(message, code = "invalid", status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const num = (x) => (x === "" || x === null || x === undefined ? NaN : Number(x));
const round2 = (x) => Math.round(x * 100) / 100;

class TradingService {
  /**
   * @param market  the MarketService: the day's Kite login and the live ticker come from it
   */
  /** @param docs  the record store (server/docs.js): the audit log is "trading/audit" */
  constructor({ dir, store, market, fetchImpl = globalThis.fetch, now = () => Date.now(), log = console, gapMs, docs }) {
    this.dir = path.join(dir, "trading");
    this.docs = docs || store.docs || new FileDocs(dir);
    this.journal = new TradeJournal(this.docs);
    this.store = store;
    this.market = market;
    this.fetch = fetchImpl;
    this.now = now;
    this.log = log;
    this.gapMs = gapMs;
    this._broker = null;
    this._brokerKey = "";
    this._refs = new Map(); // clientRef → { at, result | promise }
    this._exitQueue = new Map(); // "NSE:SBIN:MIS" → the tail of that position's exits, so they run one at a time (6 Dec 2026)
    this._exitsSent = new Map(); // "NSE:SBIN:MIS" → [{ at, orderId, quantity, held }] for the last few seconds (6 Dec 2026)
    this._updates = []; // the latest order updates from Zerodha's stream
    this._listeners = new Set();
    if (!this.store.data.trading) this.store.update((d) => (d.trading = { enabled: false, changedAt: null, changedBy: "", ...DEFAULTS }));
    // order updates arrive on the market-data socket as text frames
    if (market && market.ticker) {
      market.ticker.on("text", (m) => {
        if (!m || m.type !== "order" || !m.data) return;
        const o = m.data;
        const u = { at: new Date(this.now()).toISOString(), id: String(o.order_id || ""), status: String(o.status || ""), symbol: o.tradingsymbol || "", side: o.transaction_type || "", filled: Number(o.filled_quantity) || 0, quantity: Number(o.quantity) || 0, average: Number(o.average_price) || 0, message: o.status_message || "" };
        this._updates.unshift(u);
        this._updates.length = Math.min(this._updates.length, 50);
        for (const fn of this._listeners) fn(u);
      });
    }
  }

  /* --------------------------------------------------------------- state */

  _state() {
    return { ...DEFAULTS, ...(this.store.data.trading || {}) };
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
    };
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
    const dayPnl = net.reduce((a, p) => a + (Number.isFinite(p.m2m) ? p.m2m : p.pnl), 0);
    const openSymbols = new Set(net.filter((p) => p.quantity !== 0).map((p) => `${p.exchange}:${p.symbol}`));
    const ordersToday = orders.filter((o) => o.status === "COMPLETE").length;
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
      if (typeof this.onLock === "function") Promise.resolve().then(() => this.onLock(lock)).catch(() => {});
    }
    return { ...st, config: cfg, openSymbols: [...openSymbols] };
  }

  setRisk(input, by) {
    const next = risk.cleanConfig(input || {});
    const cur = this._risk();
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

  setDiscipline(input, by) {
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
    const needFunds = !stored || stored.day !== today || !(stored.base > 0);
    // the live book (livebook.js) when the app has one: the positions at the streamed prices, so the
    // goal judges the P&L of this second, not of the last read
    const live = typeof this.livePositions === "function" ? this.livePositions : () => this.positions();
    const [positions, funds] = await Promise.all([live(), needFunds ? this.funds().catch(() => null) : null]);
    const out = discipline.assess({ cfg, day: stored, now: this.now(), funds, positions });
    if (JSON.stringify(out.day) !== JSON.stringify(stored)) {
      this.store.update((d) => {
        d.trading = { ...this._state(), disciplineDay: out.day };
      });
    }
    if (cfg.applyToGuard && out.standing.available) this._goalToGuard(out.standing);
    this._keepDay(out);
    const mine = this._dayRecord(today);
    const lock = this._riskLock();
    Object.assign(out.standing, { pledge: mine && mine.pledge > 0 ? mine.pledge : null, done: Boolean(lock && lock.kind === "done") });
    if (out.fresh.length) {
      for (const e of out.fresh) this.log.log(`[trading] daily goal: ${e.title}`);
      if (cfg.notify && typeof this.onDiscipline === "function") for (const e of out.fresh) Promise.resolve().then(() => this.onDiscipline(e)).catch(() => {});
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

  _dayRecord(day) {
    return this._dayHistory().find((r) => r.day === day) || null;
  }

  _putDay(day, change) {
    const old = this._dayRecord(day) || { day, peak: 0, peakAt: null, pnl: 0, at: 0, choices: [] };
    const next = { ...old, ...change };
    const list = [...this._dayHistory().filter((r) => r.day !== day), next].sort((a, b) => (a.day < b.day ? -1 : 1)).slice(-1500);
    this.store.update((d) => {
      d.trading = { ...this._state(), dayHistory: list };
    });
    return next;
  }

  /** Keep the day's best and where it stands: at once on a new best, otherwise at most once a minute. */
  _keepDay(out) {
    const s = out.standing;
    if (!s.available) return;
    const old = this._dayRecord(out.day.day);
    if (!old && !s.pnl && !s.peak) return; // nothing traded
    const now = this.now();
    if (old && s.peak <= old.peak && (now - old.at < 60000 || s.pnl === old.pnl)) return;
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

  /**
   * Your answer to "collect your profit": "continue" (with the amount you promise to stop at) or "done" (stop for the day:
   * the risk guard locks NEW orders from this app until tomorrow; exits, cancels and stop changes always go through).
   * Nothing is bought or sold here.
   */
  async collectChoice(input, by) {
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
  watchGoal(send) {
    if (!this._goalListeners) this._goalListeners = new Set();
    this._goalListeners.add(send);
    return () => this._goalListeners.delete(send);
  }

  /** With "lock at the target and the stop" on: the risk guard gets today's two figures. */
  _goalToGuard(st) {
    const cur = this._risk();
    if (cur.enabled && cur.dailyLoss === st.stop && cur.profitLock === st.target) return;
    try {
      this.setRisk({ ...cur, enabled: true, dailyLoss: st.stop, profitLock: st.target }, "daily goal");
    } catch (_) {
      /* the day is locked: limits can be tightened, not loosened, until tomorrow */
    }
  }

  /** Throws when the guard refuses an order that would add risk. */
  async _guard(order) {
    const cfg = this._risk();
    if (!cfg.enabled) return;
    if (await this._reduces(order)) return; // getting out is never blocked
    const st = await this.riskStatus();
    const no = risk.refusal(st, cfg, { opening: true, symbol: `${order.exchange}:${order.symbol}`, openSymbols: new Set(st.openSymbols) });
    if (no) throw new TradingError(no.message, no.code, 423);
  }

  setSwitch(on, by) {
    const enabled = Boolean(on);
    this.store.update((d) => {
      d.trading = { ...this._state(), enabled, changedAt: new Date(this.now()).toISOString(), changedBy: by };
    });
    this._audit(by, enabled ? "switch-on" : "switch-off", {}, { ok: true });
    this.log.log(`[trading] switch turned ${enabled ? "ON" : "OFF"} by ${by}`);
    return this.status();
  }

  setLimits({ maxQty, maxValue }, by) {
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

  /* ----------------------------------------------------------- audit log */

  _audit(by, action, input, result) {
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
  watchPush(send) {
    if (!this._pushers) this._pushers = new Set();
    this._pushers.add(send);
    return () => this._pushers.delete(send);
  }

  _pushOut(ev) {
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

  /** A note for every open page (a popup): { level: info | warn | danger, title, text, symbol? }. */
  notice(n = {}) {
    const title = String(n.title || "").slice(0, 120);
    const text = String(n.text || "").slice(0, 400);
    if (!title && !text) return;
    this._pushOut({ type: "notice", notice: { level: ["info", "warn", "danger", "ok"].includes(n.level) ? n.level : "info", title, text, symbol: n.symbol ? String(n.symbol).slice(0, 25) : "", at: new Date(this.now()).toISOString() } });
  }

  audit(limit = 100) {
    return this.docs.tail("trading/audit", limit).reverse();
  }

  /**
   * One line in the audit log from a part of the desk that acts THROUGH this service (the Exit Guard's proposals, approvals and
   * outcomes — 5 Dec 2026). It writes a line and nothing else: no order is sent by this.
   */
  note(by, action, input, result) {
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
    }
    return this._broker;
  }

  async _call(fn) {
    try {
      return await fn(this._client());
    } catch (err) {
      if (err instanceof KiteError && err.tokenExpired) {
        this.market.forgetSession();
        this._broker = null;
        throw new TradingError("The Kite session has expired. Log in to Kite again.", "not_connected", 409);
      }
      throw err;
    }
  }

  /* --------------------------------------------------------------- reads */

  funds() {
    return this._call((b) => b.funds());
  }
  holdings() {
    return this._call((b) => b.holdings());
  }
  positions() {
    return this._call((b) => b.positions());
  }
  orders() {
    return this._call((b) => b.orders());
  }
  trades() {
    return this._call((b) => b.trades());
  }
  orderHistory(id) {
    if (!ORDER_ID_RE.test(String(id || ""))) throw new TradingError("That is not an order id.");
    return this._call((b) => b.orderHistory(String(id)));
  }

  /** Everything the account screen shows, in one round trip. A part that fails says so. */
  async summary() {
    this._client(); // not connected → one clear error instead of five
    const parts = { funds: () => this.funds(), positions: () => this.positions(), holdings: () => this.holdings(), orders: () => this.orders(), trades: () => this.trades() };
    const out = { at: new Date(this.now()).toISOString(), errors: {} };
    await Promise.all(
      Object.entries(parts).map(async ([k, fn]) => {
        try {
          out[k] = await fn();
        } catch (err) {
          if (err instanceof TradingError && err.code === "not_connected") throw err;
          out[k] = null;
          out.errors[k] = err && err.message ? err.message : "failed";
        }
      })
    );
    out.status = this.status();
    out.squareOff = this._squareOffs((out.positions && out.positions.net) || []);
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
   * @returns { SYMBOL: { clock, min, cas, note } } — empty with no open MIS position on NSE or BSE
   */
  _squareOffs(net) {
    const mis = net.filter((p) => p.product === "MIS" && p.quantity !== 0 && CASH.has(p.exchange));
    if (!mis.length) return {};
    const today = risk.istDay(this.now());
    if (this._fnoDay !== today && this.market && typeof this.market.derivatives === "function") {
      this._fnoDay = today;
      Promise.resolve()
        .then(() => this.market.derivatives())
        .then((list) => {
          const set = new Set((list || []).filter((x) => x.y === "FUT").map((x) => x.n));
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
        return [p.symbol, { clock: s.squareOffClock, min: s.squareOffMin, cas, note: `Zerodha squares off intraday (MIS) positions in ${p.symbol} automatically at ${s.squareOffClock}, and charges for each order it has to close itself. Be flat before that.${s.unconfirmed ? ` ${s.unconfirmed}` : ""}` }];
      })
    );
  }

  /* --------------------------------------------------------------- journal */

  /** The journal, with today's trades brought in first when Zerodha is connected. */
  /**
   * Zerodha's own charges for the orders in the journal that have none yet — its virtual contract note, a calculation that
   * places nothing. Done in small batches; stops quietly at the first failure (the estimate stays for what is left).
   * @returns { done, left, error }
   */
  async refreshCharges({ limit = 100 } = {}) {
    if (!this.market.kiteAuth()) return { done: 0, left: this.journal.chargeQueue(100000).length, error: "Zerodha is not connected." };
    const queue = this.journal.chargeQueue(limit);
    let done = 0;
    const days = new Set();
    let error = "";
    for (let i = 0; i < queue.length; i += 25) {
      const batch = queue.slice(i, i + 25);
      try {
        const rows = await this._call((b) => b.orderCharges(batch.map((q) => q.order)));
        if (!Array.isArray(rows) || rows.length !== batch.length) throw new Error("Zerodha's charge calculator answered with a different number of orders.");
        done += this.journal.setKiteCharges(batch.map((q, j) => ({ key: q.key, sig: q.sig, parts: rows[j].parts, total: rows[j].total })), this.now());
        for (const q of batch) days.add(q.day);
      } catch (err) {
        error = err && err.message ? err.message : String(err);
        break;
      }
    }
    // the Day book reads the days whose charges changed
    if (done && typeof this.onJournalMatch === "function") Promise.resolve().then(() => this.onJournalMatch([...days])).catch(() => {});
    return { done, left: this.journal.chargeQueue(100000).length, error };
  }

  async journalView(filters) {
    if (this.market.kiteAuth()) {
      try {
        const trades = await this.trades();
        this.journal.ingestKite(trades);
        this.journal.markCaptured(new Date(this.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10), trades.length);
      } catch (_) {
        /* the stored journal is still worth showing */
      }
    }
    return this.journal.view(filters);
  }

  /**
   * MAE / MFE for recent closed NSE round trips that do not have them yet, from 1-minute bars
   * (Zerodha keeps about 60 days). Reads only.
   */
  async excursions({ limit = 25 } = {}) {
    const since = this.now() - 58 * 86400000;
    const candidates = this.journal.trips({}).filter((t) => !t.open && !t.exc && t.exchange === "NSE" && t.entryAt >= since);
    const todo = candidates.slice(-Math.max(1, Math.min(60, limit)));
    let done = 0;
    const failed = [];
    for (const t of todo) {
      try {
        const bars = await this.market.minuteBarsBetween(t.symbol, t.entryAt - 60000, t.exitAt + 60000);
        const e = excursion(t, bars);
        this.journal.setExcursion(t.key, e || { none: true });
        done += 1;
      } catch (err) {
        // a symbol Zerodha does not know (renamed, delisted) will never measure: note it and move on
        if (err && err.code === "unknown_symbol") this.journal.setExcursion(t.key, { none: true, reason: err.message });
        failed.push(`${t.symbol}: ${err.message}`);
      }
    }
    return { done, failed: [...new Set(failed)].slice(0, 5), left: candidates.length - todo.length };
  }

  /* --------------------------------------------------------------- writes */

  _requireOn() {
    if (!this._state().enabled) throw new TradingError("Trading is switched OFF. Turn the trading switch on to place, change or cancel orders.", "trading_off", 423);
  }

  /** Checks an order and turns it into Kite's parameters. Throws on anything doubtful. */
  _form(o) {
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
    const form = { exchange, tradingsymbol: symbol, transaction_type: side, order_type: type, product, quantity: String(quantity), validity, tag };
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

  /** Does this order only reduce what is already held? (then the value limit does not apply) */
  async _reduces({ exchange, symbol, product, side, quantity }) {
    try {
      const { net } = await this.positions();
      const p = net.find((x) => x.exchange === exchange && x.symbol === symbol && x.product === product && x.quantity !== 0);
      if (p && ((p.quantity > 0 && side === "SELL") || (p.quantity < 0 && side === "BUY")) && quantity <= Math.abs(p.quantity)) return true;
      if (product === "CNC" && side === "SELL") {
        const h = (await this.holdings()).find((x) => x.exchange === exchange && x.symbol === symbol);
        if (h && quantity <= h.quantity + h.t1) return true;
      }
    } catch (_) {
      return false;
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
  async _pxFor(order, refPrice) {
    const known = [];
    if (order.trigger > 0) known.push(order.trigger);
    if (refPrice > 0) known.push(refPrice);
    let last = null;
    try {
      const q = order.exchange === "NSE" && this.market && typeof this.market._liveQuote === "function" ? this.market._liveQuote(order.symbol) : null;
      if (q && q.last > 0) last = q.last;
    } catch (_) {
      last = null;
    }
    if (!last && !(order.trigger > 0)) {
      try {
        const key = `${order.exchange}:${order.symbol}`;
        const got = await this._call((b) => b.ltp([key]));
        if (got && got[key] > 0) last = got[key];
      } catch (err) {
        if (err instanceof TradingError && err.code === "not_connected") throw err; // said as it is, not as "no price"
      }
    }
    if (last > 0) known.push(last);
    return known.length ? Math.max(...known) : null;
  }

  async _limits(order, refPrice) {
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

  /** Runs one write once per clientRef; a repeat within two minutes gets the first answer. */
  async _once(ref, fn) {
    if (!REF_RE.test(String(ref || ""))) throw new TradingError("Missing request reference. Reload the page and try again.");
    const now = this.now();
    for (const [k, v] of this._refs) if (now - v.at > REF_MS) this._refs.delete(k);
    const hit = this._refs.get(ref);
    if (hit) return { ...(await hit.promise), repeated: true };
    const promise = fn();
    this._refs.set(ref, { at: now, promise });
    try {
      return await promise;
    } catch (err) {
      this._refs.delete(ref); // a refused order can be corrected and sent again
      throw err;
    }
  }

  async _send(by, action, order, fn) {
    try {
      const r = await fn();
      this._audit(by, action, order, { ok: true, ...r });
      this.log.log(`[trading] ${action} by ${by}: ${[order.transaction_type, order.quantity, order.tradingsymbol || order.id].filter(Boolean).join(" ")} → ${r.orderId || "ok"}`);
      return r;
    } catch (err) {
      this._audit(by, action, order, { ok: false, error: err.message });
      if (err instanceof KiteError && err.tokenExpired) {
        this.market.forgetSession();
        this._broker = null;
        throw new TradingError("The Kite session has expired. Log in to Kite again.", "not_connected", 409);
      }
      // 6 Dec 2026 (the in-depth test): a write whose answer never came back — Zerodha's gateway timing out (NetworkException,
      // a 5xx), the 15-second timeout here, a dropped connection — may well have reached the exchange. It used to be reported
      // as "Zerodha refused it", so Chat Trade said "Not sent" and the Exit Guard "No order is in the market" while the order
      // sat at Zerodha; asking again doubled the position. Such an answer is now UNCERTAIN (code "uncertain"), and callers
      // look the order up by its tag before saying anything. A definite refusal (Input, Order, Margin…) reads as before.
      if (this._uncertain(err)) {
        const e = new TradingError(`Zerodha did not confirm it (${err && err.message ? err.message : err}). The order may or may not have reached the exchange: check the order book before sending it again.`, "uncertain", 504);
        e.uncertain = true;
        e.kiteType = err instanceof KiteError ? err.type : err && err.name ? err.name : "";
        e.kiteStatus = err instanceof KiteError ? err.status : 0;
        throw e;
      }
      if (err instanceof KiteError) throw new TradingError(`Zerodha refused it: ${err.message}`, "kite_refused", 422);
      throw err;
    }
  }

  /** Did this write fail without a definite answer from Zerodha? (then it may have gone through) */
  _uncertain(err) {
    if (!err || err instanceof TradingError) return false;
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
  async preview(input) {
    const order = this._form(input || {});
    const f = order.form;
    const refPrice = num((input || {}).refPrice) > 0 ? num(input.refPrice) : null;
    const out = { order: { exchange: order.exchange, symbol: order.symbol, side: order.side, product: order.product, type: f.order_type, quantity: order.quantity, variety: order.variety }, margin: null, charges: null, available: null, enough: null, value: null, reduces: false, checks: [] };
    const px = order.price || refPrice;
    if (px) out.value = round2(px * order.quantity);
    const check = (id, ok, text) => out.checks.push({ id, ok, text });
    const rs = (x) => `₹${Math.round(x).toLocaleString("en-IN")}`;

    check("switch", this._state().enabled, this._state().enabled ? "The trading switch is on." : "The trading switch is OFF: this order would be refused until you turn it on.");
    out.reduces = await this._reduces(order);
    try {
      const leg = { exchange: order.exchange, tradingsymbol: order.symbol, transaction_type: order.side, variety: order.variety, product: order.product, order_type: f.order_type, quantity: order.quantity, price: num(f.price) || 0, trigger_price: num(f.trigger_price) || 0 };
      const [m] = await this._call((b) => b.orderMargins([leg]));
      if (m) {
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
    try {
      await this._guard(order);
      check("risk", true, this._risk().enabled ? "The risk guard allows it." : "The risk guard is switched off.");
    } catch (err) {
      if (!(err instanceof TradingError)) throw err;
      check("risk", false, err.message);
    }
    out.ok = out.checks.every((c) => c.ok);
    out.nudges = await this._nudges(order, out, refPrice).catch(() => []);
    return out;
  }

  /**
   * Warnings at the moment of the order, the way a good desk reminds you (they never block it):
   * the breakeven after charges, a price close to a circuit limit, a limit far from the last
   * price, an intraday entry outside the 9:30 AM – 2:45 PM window, an order against the desk's
   * live call, and a re-entry soon after a loss in the same stock.
   */
  async _nudges(order, out, refPrice) {
    const n = [];
    const say = (level, text) => n.push({ level, text });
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
      if (q.upperCircuit > 0 && (q.upperCircuit - last) / last < 0.02) say("warn", `${order.symbol} is within 2% of its upper circuit (₹${q.upperCircuit}). Orders can stop filling there.`);
      if (q.lowerCircuit > 0 && (last - q.lowerCircuit) / last < 0.02) say("warn", `${order.symbol} is within 2% of its lower circuit (₹${q.lowerCircuit}). Orders can stop filling there.`);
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
        if (st && ((buy && /short/.test(st)) || (!buy && /long/.test(st)))) say("warn", `The desk's live call reads the other way (${v.day.headline || st}). Two methods disagreeing is a reason for a smaller size or no trade.`);
      } catch (_) {
        /* no live call: no nudge */
      }
    }
    try {
      const day = new Date(this.now() + 5.5 * 3600000).toISOString().slice(0, 10);
      const lastLoss = this.journal
        .trips({})
        .filter((t) => !t.open && t.symbol === order.symbol && t.net < 0 && new Date(t.exitAt + 5.5 * 3600000).toISOString().slice(0, 10) === day)
        .sort((a, b) => b.exitAt - a.exitAt)[0];
      if (lastLoss && this.now() - lastLoss.exitAt < 15 * 60000) say("warn", `You closed ${order.symbol} at a loss ${Math.round((this.now() - lastLoss.exitAt) / 60000)} minutes ago. A quick re-entry after a loss is the classic revenge trade — is this in your plan?`);
    } catch (_) {
      /* the journal could not be read: no nudge */
    }
    return n;
  }

  async place(input, by) {
    this._requireOn();
    if (!input || input.confirm !== true) throw new TradingError("The order was not confirmed.", "unconfirmed");
    const order = this._form(input);
    return this._once(input.clientRef, async () => {
      await this._guard(order);
      await this._limits(order, num(input.refPrice) > 0 ? num(input.refPrice) : null);
      // 5 Dec 2026: one more check may be hung here by the server (the Risk Guardian's pre-trade limits). It runs AFTER the
      // desk's own checks and can only refuse an order (by throwing), never change one. Nothing is hung here by default.
      if (typeof this.preTrade === "function") await this.preTrade({ exchange: order.exchange, symbol: order.symbol, side: order.side, product: order.product, quantity: order.quantity, type: order.form.order_type, price: order.price, trigger: order.trigger, refPrice: num(input.refPrice) > 0 ? num(input.refPrice) : null }, by);
      // 6 Dec 2026 (the in-depth test): a protective stop worked out a moment ago (the Risk Guardian's, Chat Trade's stop after
      // a fill) could reach Zerodha after the position it guards was closed — by the kill switch, an exit, a square-off — and
      // then open a position the other way when it fired. Such callers say reduceOnly: the position is read once more here and
      // the order goes only if it still closes (part of) what is held. An unreadable position list lets it through, as before.
      if (input.reduceOnly === true) {
        let p = null;
        let readable = true;
        try {
          const { net } = await this.positions();
          p = net.find((x) => x.exchange === order.exchange && x.symbol === order.symbol && x.product === order.product && x.quantity !== 0) || null;
        } catch (_) {
          readable = false;
        }
        if (readable && !(p && ((p.quantity > 0 && order.side === "SELL") || (p.quantity < 0 && order.side === "BUY")) && order.quantity <= Math.abs(p.quantity))) {
          throw new TradingError(`Not sent: this ${order.form.order_type} ${order.side} ${order.quantity} ${order.symbol} would no longer close anything — ${p ? `${Math.abs(p.quantity)} are held ${p.quantity > 0 ? "long" : "short"}` : "the position is closed"} — and could open a position the other way.`, "would_open", 409);
        }
      }
      const r = await this._send(by, "place", { variety: order.variety, ...order.form }, () => this._client().place(order.variety, order.form));
      return { ...r, variety: order.variety };
    });
  }

  async modify(variety, id, input, by) {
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
      if (!(Number.isInteger(q) && q >= 1 && q <= this._state().maxQty)) throw new TradingError(`The quantity must be a whole number from 1 to your limit of ${this._state().maxQty}.`);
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
    // 3 Dec 2026 (safety review): the per-order value limit holds for a changed order as for a new one. The order as it stands
    // at Zerodha is read, the change is laid over it, and a change that makes the order larger is checked like a new order.
    await this._limitsOnChange(String(id), form, num(input.refPrice) > 0 ? num(input.refPrice) : null);
    // on a locked day an order may still be changed if it closes a position (a stop-loss, say)
    if (this._risk().enabled && this._riskLock()) {
      const o = (await this.orders()).find((x) => x.id === String(id));
      const closes = o && (await this._reduces({ exchange: o.exchange, symbol: o.symbol, product: o.product, side: o.side, quantity: Number(form.quantity || o.pending || o.quantity) }));
      if (!closes) throw new TradingError("Risk guard: the day is locked. Only orders that close a position can be changed until tomorrow.", "risk_locked", 423);
    }
    return this._once(input.clientRef, () => this._send(by, "modify", { id, variety, ...form }, () => this._client().modify(variety, id, form)));
  }

  /** The value limit for a change to a waiting order. A change that leaves the order no larger is always allowed. */
  async _limitsOnChange(id, form, refPrice) {
    const o = (await this.orders()).find((x) => x.id === id);
    if (!o) return; // not one of today's orders: Zerodha itself refuses the change
    const priced = (t) => t === "LIMIT" || t === "SL";
    const typeNew = form.order_type || o.type;
    const qtyNew = form.quantity !== undefined ? Number(form.quantity) : o.quantity;
    const priceNew = priced(typeNew) ? Number(form.price !== undefined ? form.price : o.price) : 0;
    const trigNew = typeNew === "SL" || typeNew === "SL-M" ? Number(form.trigger_price !== undefined ? form.trigger_price : o.trigger) : 0;
    const pxOld = o.price > 0 ? o.price : o.trigger > 0 ? o.trigger : null;
    const pxNew = priceNew > 0 ? priceNew : trigNew > 0 ? trigNew : null;
    if (pxOld && pxNew && qtyNew * pxNew <= o.quantity * pxOld) return;
    await this._limits({ quantity: qtyNew, price: priceNew > 0 ? priceNew : null, trigger: trigNew > 0 ? trigNew : null, side: o.side, exchange: o.exchange, symbol: o.symbol, product: o.product }, refPrice);
  }

  async cancel(variety, id, input, by) {
    this._requireOn();
    if (!VARIETIES.includes(variety) && variety !== ICEBERG) throw new TradingError("The variety must be regular or amo.");
    if (!ORDER_ID_RE.test(String(id || ""))) throw new TradingError("That is not an order id.");
    return this._once((input && input.clientRef) || "", () => this._send(by, "cancel", { id, variety }, () => this._client().cancel(variety, id)));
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
  async _closingWorking({ exchange, symbol, product, side }) {
    let book;
    try {
      book = await this.orders();
    } catch (err) {
      this.log.warn(`[trading] the order book could not be read before an exit of ${symbol} (${err && err.message ? err.message : err}): sent without counting waiting exits`);
      return { orders: [], quantity: 0 };
    }
    const pendingOf = (o) => (o.pending > 0 ? o.pending : Math.max(0, (o.quantity || 0) - (o.filled || 0) - (o.cancelled || 0)));
    const live = book.filter((o) => LIVE.has(o.status) && o.exchange === exchange && o.symbol === symbol && o.product === product && o.side === side && pendingOf(o) > 0);
    const ids = new Set(live.map((o) => o.id));
    const working = live.filter((o) => !(o.status === "TRIGGER PENDING" && (o.type === "SL" || o.type === "SL-M")) && !(o.parentId && ids.has(String(o.parentId))));
    return { orders: working, quantity: working.reduce((n, o) => n + pendingOf(o), 0) };
  }

  /**
   * Zerodha's positions can lag a moment behind a fill. When an exit of this position was sent in the last 10 seconds and the
   * position still reads exactly as it did then, the part of that exit already filled is taken as not yet shown.
   */
  async _notYetShown(key, held) {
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
      const o = book.find((b) => b.id === x.orderId);
      return n + (o ? Math.min(x.quantity, Number(o.filled) || 0) : 0);
    }, 0);
  }

  /** Close (part of) one open position with an opposite order. */
  async exit(input, by) {
    this._requireOn();
    if (!input || input.confirm !== true) throw new TradingError("The exit was not confirmed.", "unconfirmed");
    const exchange = String(input.exchange || "").toUpperCase();
    const symbol = String(input.symbol || "").toUpperCase();
    const product = String(input.product || "").toUpperCase();
    const key = `${exchange}:${symbol}:${product}`;
    return this._once(input.clientRef, () =>
      this._oneAtATime(key, async () => {
        const { net } = await this.positions();
        const p = net.find((x) => x.exchange === exchange && x.symbol === symbol && x.product === product && x.quantity !== 0);
        if (!p) throw new TradingError("There is no open position in that symbol and product any more.", "no_position", 409);
        const held = Math.abs(p.quantity);
        const side = p.quantity > 0 ? "SELL" : "BUY";
        const shown = await this._notYetShown(key, held);
        if (shown >= held) throw new TradingError(`${symbol} was just closed by an earlier exit (Zerodha's positions have not caught up yet). Nothing more was sent.`, "no_position", 409);
        const working = await this._closingWorking({ exchange, symbol, product, side });
        const free = held - shown - working.quantity;
        const asked = input.quantity === undefined || input.quantity === "" ? null : num(input.quantity);
        if (working.quantity > 0 && (free < 1 || (asked !== null && asked > free))) {
          const list = working.orders.map((o) => `${o.id} (${o.type}${o.price > 0 ? ` ₹${o.price}` : ""}, ${o.pending > 0 ? o.pending : o.quantity})`).join(", ");
          throw new TradingError(`An exit for ${working.quantity} of the ${held} ${symbol} held is already waiting: order ${list}. ${free >= 1 ? `At most ${free} more can be closed now. ` : ""}Cancel or change the waiting order first, or let it fill — a second exit could open a position the other way.`, "exit_waiting", 409);
        }
        const want = asked === null ? held - shown - working.quantity : asked;
        if (!(Number.isInteger(want) && want >= 1 && want <= Math.abs(p.quantity))) throw new TradingError(`Exit quantity must be from 1 to ${Math.abs(p.quantity)}.`);
        if (want > held - shown) throw new TradingError(`Exit quantity must be from 1 to ${held - shown}: an earlier exit has just filled ${shown} of them.`);
        const type = String(input.type || "MARKET").toUpperCase() === "LIMIT" ? "LIMIT" : "MARKET";
        const order = this._form({ exchange, symbol, product, side, type, quantity: want, price: input.price, protection: input.protection, tag: input.tag });
        const r = await this._send(by, "exit", { variety: order.variety, ...order.form }, () => this._client().place(order.variety, order.form));
        if (r && r.orderId) this._exitsSent.set(key, [...(this._exitsSent.get(key) || []), { at: this.now(), orderId: String(r.orderId), quantity: want, held }]);
        return { ...r, variety: order.variety, side: order.side, quantity: want };
      })
    );
  }

  /** Emergency: optionally cancel every pending order, then exit every open position at market. */
  async exitAll(input, by) {
    this._requireOn();
    if (!input || input.confirm !== "EXIT ALL") throw new TradingError('Type EXIT ALL to confirm.', "unconfirmed");
    return this._once(input.clientRef, async () => {
      const results = [];
      if (input.cancelOpen) {
        const pending = (await this.orders()).filter((o) => LIVE.has(o.status) && !o.parentId);
        for (const o of pending) {
          try {
            const r = await this._send(by, "cancel (exit all)", { id: o.id, variety: o.variety }, () => this._client().cancel(o.variety, o.id));
            results.push({ kind: "cancel", symbol: o.symbol, orderId: r.orderId, ok: true });
          } catch (err) {
            results.push({ kind: "cancel", symbol: o.symbol, orderId: o.id, ok: false, error: err.message });
          }
        }
      }
      const { net } = await this.positions();
      for (const p of net.filter((x) => x.quantity !== 0)) {
        // 6 Dec 2026: one position at a time with the other exits, and the closing orders still working are not sold twice
        const side = p.quantity > 0 ? "SELL" : "BUY";
        const key = `${p.exchange}:${p.symbol}:${p.product}`;
        await this._oneAtATime(key, async () => {
          try {
            const working = await this._closingWorking({ exchange: p.exchange, symbol: p.symbol, product: p.product, side });
            const shown = await this._notYetShown(key, Math.abs(p.quantity));
            const qty = Math.abs(p.quantity) - working.quantity - shown;
            if (qty < 1) {
              results.push({ kind: "exit", symbol: p.symbol, product: p.product, quantity: 0, side, ok: true, waiting: true, note: shown >= Math.abs(p.quantity) ? "just closed by an earlier exit" : `an exit for ${working.quantity} is already waiting (${working.orders.map((o) => o.id).join(", ")})` });
              return;
            }
            const order = this._form({ exchange: p.exchange, symbol: p.symbol, product: p.product, side, type: "MARKET", quantity: qty });
            const r = await this._send(by, "exit (exit all)", { variety: "regular", ...order.form }, () => this._client().place("regular", order.form));
            if (r && r.orderId) this._exitsSent.set(key, [...(this._exitsSent.get(key) || []), { at: this.now(), orderId: String(r.orderId), quantity: qty, held: Math.abs(p.quantity) }]);
            results.push({ kind: "exit", symbol: p.symbol, product: p.product, quantity: qty, side: order.side, orderId: r.orderId, ok: true, ...(working.quantity ? { waiting: working.quantity } : {}) });
          } catch (err) {
            results.push({ kind: "exit", symbol: p.symbol, product: p.product, quantity: Math.abs(p.quantity), ok: false, error: err.message });
          }
        });
      }
      return { results, ok: results.every((r) => r.ok) };
    });
  }

  /* ------------------------------------------------------------------ GTT */
  // 5 Dec 2026, for the Risk Guardian (docs/architecture/26-risk-guardian.md): a stop for a position that may be carried
  // overnight has to be a GTT, because a day order dies at the close. Only ONE kind of GTT can be placed from here: a single
  // trigger whose LIMIT order CLOSES (part of) something already held. A GTT that would open a position is refused.

  gtts() {
    return this._call((b) => b.gtts());
  }

  async _gttForm(input) {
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

  async placeGtt(input, by) {
    this._requireOn();
    if (!input || input.confirm !== true) throw new TradingError("The GTT was not confirmed.", "unconfirmed");
    const g = await this._gttForm(input);
    return this._once(input.clientRef, () => this._send(by, "gtt place", { tradingsymbol: g.symbol, transaction_type: g.side, quantity: g.quantity, ...g }, () => this._client().placeGtt(g)));
  }

  async modifyGtt(id, input, by) {
    this._requireOn();
    if (!(Number.isInteger(Number(id)) && Number(id) > 0)) throw new TradingError("That is not a GTT id.");
    if (!input || input.confirm !== true) throw new TradingError("The change was not confirmed.", "unconfirmed");
    const g = await this._gttForm(input);
    return this._once(input.clientRef, () => this._send(by, "gtt modify", { id: Number(id), tradingsymbol: g.symbol, transaction_type: g.side, quantity: g.quantity, ...g }, () => this._client().modifyGtt(Number(id), g)));
  }

  async deleteGtt(id, input, by) {
    this._requireOn();
    if (!(Number.isInteger(Number(id)) && Number(id) > 0)) throw new TradingError("That is not a GTT id.");
    return this._once((input && input.clientRef) || "", () => this._send(by, "gtt delete", { id: Number(id) }, () => this._client().deleteGtt(Number(id))));
  }

  /* ------------------------------------------------------- live updates */

  stream(send) {
    const fn = (u) => send({ type: "order", update: u });
    this._listeners.add(fn);
    send({ type: "hello", status: this.status() });
    return () => this._listeners.delete(fn);
  }
}

module.exports = { TradingService, TradingError, LIVE, TAG, TAG_RE, INTERNAL };
