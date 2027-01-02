"use strict";
// The trading core's service (27 Dec 2026): it gathers what the desk already knows about one stock — the live call, the
// set-ups that have just fired, the market, the order book, the 15-minute forecast, events, the account — and returns ONE
// card: a grade, a plan sized for the risk budget, the risk gate's answer and an order ticket ready to review.
//
//   CARD      built on request for the stock on the Desk (shared for a few seconds), and every five minutes for the followed
//             stocks, so the record does not depend on which stock was open
//   RECORD    every graded call is kept once (stock, side, set-up, day) and followed on 1-minute bars to its stop, its
//             target or the square-off, in R after Zerodha-style charges — whether or not a ticket was opened
//   REVIEW    expectancy by grade, set-up, side and time of day; a set-up whose own calls lose demotes itself (market/tradecore.js)
//
// It reads the market and the account. It cannot place, change or cancel an order: the card's button only opens the order
// ticket, which keeps every check it already has (role, Trading switch, limits, risk guard, Risk Guardian, your press).
// The arithmetic is in market/tradecore.js; this file holds the clock, the records and the one timer.

const T = require("./market/tradecore");
const SU = require("./market/setups");
const RACE = require("./market/race");
const GL = require("./market/gradelearn");
const { gate, DEFAULTS: GATE_DEFAULTS } = require("./risk-gate");
const { noteAt: expiryNote } = require("./market/expiryday");
const { sessionFor, squareOffAt, sameBar } = require("./market/session");
const { withPriority } = require("./kite-governor");
const { chargeParts } = require("./trading/journal");

const IST = 5.5 * 3600 * 1000;
const COLLECTION = "core_calls";
const KEEP_DAYS = 200;
const SWEEP_MAX = 12; // followed stocks read every five minutes
const SYMBOL_RE = /^[A-Z0-9][A-Z0-9&._ -]{0,24}$/;
const { num, istDate } = require("./figures");
const minuteOf = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const dayStart = (/** @type {string} */ date) => Date.parse(`${date}T00:00:00Z`) - IST;
const weekday = (/** @type {string} */ date) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d >= 1 && d <= 5;
};

/** The round trip's charges in rupees: Zerodha-style intraday equity on NSE (the journal's own calculation). */
function costOf(/** @type {number} */ entry, /** @type {number} */ exit, /** @type {number} */ qty, /** @type {boolean} */ long) {
  const buy = (long ? entry : exit) * qty;
  const sell = (long ? exit : entry) * qty;
  const p = chargeParts({ exchange: "NSE", turnoverBuy: buy, turnoverSell: sell, intraday: true });
  return p.brokerage + p.stt + p.exchange + p.sebi + p.gst + p.stamp;
}

class TradeCoreError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "tradecore", /** @type {number} */ status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** What kind of trade a card is: its set-up, the losing set-up behind it, or a bare level break. */
const kindOf = (/** @type {Shape} */ b) => (b.setup ? b.setup.id : b.losing ? b.losing.id : "level");

class TradeCore {
  /**
   * @param market       MarketService (verdict, context, flowSnapshot, minuteBarsBetween, watchlist)
   * @param scanner      the live scanner (set-ups that fired on the last closed 5-minute bar, NIFTY 100), optional
   * @param bench        the bench (view().rows), optional
   * @param bestcast     the Desk's 5/15-minute forecast (its newest view per stock), optional
   * @param setup        the trade setup (F&O ban per stock), optional
   * @param settings     () => the risk gate's settings (the autopilot's: capital, riskPct, limits)
   * @param events       async (symbol) => { avoidNew, text } for today, optional
   * @param news         (symbol) => { level: "block"|"caution", text } | null — the Desk's News & events flag, optional
   * @param decision     (symbol) => the newest AI decision for the stock ({ side, action, why, at }) | null, optional
   * @param guardian     Risk Guardian (settings().mode), optional
   * @param exitGuard    Exit Guard (settings().on), optional
   */
  constructor(/** @type {ConstructorArgs} */ { market, scanner = null, bench = null, bestcast = null, setup = null, settings = null, events = null, news = null, decision = null, guardian = null, exitGuard = null, docs, now = () => Date.now(), log = console, isTradingDay = weekday }) {
    this.market = market;
    this.scanner = scanner;
    this.bench = bench;
    this.bestcast = bestcast;
    this.setup = setup;
    this.settingsOf = settings;
    this.eventsOf = events;
    /** @type {ConstructorArgs["news"]} */ this.newsOf = news;
    /** @type {ConstructorArgs["decision"]} */ this.decisionOf = decision;
    this.guardian = guardian;
    this.exitGuard = exitGuard;
    this.docs = docs;
    this.now = now;
    this.log = log;
    this.isTradingDay = isTradingDay;
    this.timer = null;
    this._map = null;
    this._rev = 0;
    /** @type {Map<string, { at: number, base: Shape }>} */ this._cards = new Map(); // symbol -> { at, base }
    this._accounts = new WeakMap(); // trading service -> { at, facts }
    /** @type {Map<string, { at: number, value: Value | null }>} */ this._margins = new Map(); // "symbol|side|qty|price" -> { at, value, pending }: Zerodha's own margin figure for a sized plan
    this._coreAt = 0;
    /** @type {Core | null} */ this._core = null;
    /** @type {Map<string, number>} */ this._settledAt = new Map(); // symbol -> ms of the last bars read
    this._sweepAt = 0;
    this._busy = false;
    this._lastError = "";
    /** @type {InstanceType<typeof import("./gradelab").GradeLab> | null} */ this.lab = null; // server/gradelab.js: the odds table, learned weights and proven ideas
    /** @type {((symbol: string, card: Grade, ctx: { holds: string | null, source: string }) => void) | null} */ this.onNeed = null; // (symbol, card) => void — the need-based AI listens here (ai/need.js decides)
    /** @type {(() => Promise<unknown>) | null} */ this.onTick = null; // async () => void — run once a minute after the core's own work (the news read is graded there)
    /** @type {InstanceType<typeof import("./realfeedback").RealFeedback> | null} */ this.own = null; // server/realfeedback.js: the owner's own real trades, said beside the desk's record and never counted in it
    /** @type {Map<string, { at: number, card: CardOut }>} */ this._last = new Map(); // symbol -> { at, card }: the newest card of each stock (the news need test reads it)
  }

  /* ------------------------------------------------------------------------------------------- records */
  _recs() {
    if (!this._map) this._map = new Map(this.docs.items(COLLECTION).map((r) => [r.id, r]));
    return this._map;
  }
  _save(/** @type {Shape2} */ r) {
    this._rev += 1;
    this._recs().set(r.id, r);
    this.docs.putItems(COLLECTION, [r]);
    this._core = null;
  }
  /** Changes whenever a call is recorded or settled (the live hub compares it). */
  fingerprint() {
    return String(this._rev);
  }
  calls(/** @type {{ days?: number }} */ { days = 30 } = {}) {
    const since = istDate(this.now() - days * 86400000);
    return [...this._recs().values()].filter((r) => r.date >= since).sort((a, b) => a.at - b.at);
  }
  _prune() {
    const cut = istDate(this.now() - KEEP_DAYS * 86400000);
    const old = [...this._recs().values()].filter((r) => r.date < cut).map((r) => r.id);
    if (!old.length) return;
    for (const id of old) this._recs().delete(id);
    if (typeof this.docs.removeItems === "function") this.docs.removeItems(COLLECTION, old);
  }

  /**
   * What Zerodha would block for the sized plan, and what is available: { required, available, leverage, enough } or null
   * while it is not known. Nothing is sent or reserved (trading.preview is the order ticket's own pre-trade check).
   */
  _margin(/** @type {TradingService | null} */ trading, /** @type {Ticket} */ ticket) {
    if (!trading || typeof trading.preview !== "function") return null;
    const key = `${ticket.symbol}|${ticket.side}|${ticket.quantity}|${ticket.price}`;
    const now = this.now();
    const hit = this._margins.get(key);
    if (hit && now - hit.at < (hit.value ? 5 * 60000 : 60000)) return hit.value; // a failed read is not repeated for a minute
    this._margins.set(key, { at: now, value: hit ? hit.value : null });
    if (this._margins.size > 60) this._margins.delete(/** @type {string} */ (this._margins.keys().next().value));
    Promise.resolve()
      .then(() => /** @type {Promise<Preview | null>} */ (withPriority("background", () => trading.preview({ symbol: ticket.symbol, exchange: ticket.exchange, side: ticket.side, product: ticket.product, type: ticket.type, quantity: ticket.quantity, price: ticket.price, refPrice: ticket.price }))))
      .then((p) => {
        if (!p || !num(p.margin)) return;
        const available = num(p.available) ? p.available : null;
        this._margins.set(key, { at: this.now(), value: { required: p.margin, available, leverage: num(p.leverage) ? p.leverage : null, enough: available === null ? null : p.margin <= available } });
        this._rev += 1; // the Desk reads the card again and shows it
      })
      .catch(() => {
        /* the order ticket still shows it, or says why not */
      });
    return hit ? hit.value : null;
  }

  /* -------------------------------------------------------------------------------------- the core six */
  settings() {
    let s = null;
    try {
      s = typeof this.settingsOf === "function" ? this.settingsOf() : null;
    } catch (_) {
      s = null;
    }
    return { ...GATE_DEFAULTS, ...(s || {}) };
  }

  _benchRows() {
    try {
      const v = this.bench && typeof this.bench.view === "function" ? this.bench.view() : null;
      return v && Array.isArray(v.rows) ? v.rows : [];
    } catch (_) {
      return [];
    }
  }

  /** The six (at most) set-ups of the core today, with what proves each. Worked out again a minute later at the earliest. */
  /** @returns {Core} */
  core() {
    const now = this.now();
    if (this._core && now - this._coreAt < 60000) return this._core;
    const rv = T.review(this.calls({ days: KEEP_DAYS }), { names: SU.NAMES });
    this._core = /** @type {Core} */ (T.chooseCore({ names: SU.NAMES, bench: this._benchRows(), record: rv.record, recent: rv.recent }));
    const level = T.standingOf(rv.recent.level);
    this._core.level = level.proof === "losing" ? { id: "level", name: "A level break with no set-up behind it", why: level.why } : null;
    this._coreAt = now;
    return this._core;
  }

  /* ---------------------------------------------------------------------------------------- the account */
  async _account(/** @type {TradingService | null} */ trading) {
    if (!trading) return null;
    const now = this.now();
    const hit = this._accounts.get(trading);
    if (hit && now - hit.at < 15000) return hit.facts;
    /** @type {Facts2} */ const facts = { positions: [], standing: null, funds: null, tradingOn: null };
    try {
      const p = await trading.positions();
      facts.positions = ((p && p.net) || []).filter((x) => Number(x.quantity) !== 0).map((x) => ({ symbol: x.symbol, side: Number(x.quantity) > 0 ? "long" : "short", qty: Number(x.quantity), avg: x.average, last: x.last }));
    } catch (_) {
      /* the gate works with what it has */
    }
    try {
      facts.standing = typeof trading.riskStatus === "function" ? await trading.riskStatus() : null;
    } catch (_) {
      facts.standing = null;
    }
    try {
      const f = await trading.funds();
      facts.funds = f && f.equity && num(f.equity.net) ? f.equity.net : null;
    } catch (_) {
      facts.funds = null;
    }
    try {
      facts.tradingOn = Boolean(trading.status().enabled);
    } catch (_) {
      facts.tradingOn = null;
    }
    this._accounts.set(trading, { at: now, facts });
    return facts;
  }

  /* ------------------------------------------------------------------------------------------- the card */
  /** Everything about the stock that does not depend on whose account it is. Shared for four seconds. */
  async _base(/** @type {string} */ symbol) {
    const now = this.now();
    const hit = this._cards.get(symbol);
    if (hit && now - hit.at < 4000 && sameBar(hit.at, now)) return hit.base;
    const v = await this.market.verdict(symbol);
    const day = v && v.available && v.day && v.day.available ? v.day : null;
    const base = /** @type {Shape} */ ({ symbol, at: now, date: istDate(now), min: minuteOf(now), available: Boolean(day), reason: day ? "" : (v && v.day && v.day.reason) || (v && v.quoteNote) || "The live call is not available for this stock now.", day, last: day ? day.movement.last : v && v.last ? v.last : null });
    if (day) {
      const core = this.core();
      const coreIds = new Set(core.map((c) => c.id));
      // the set-ups that fired at the last closed 5-minute bar (the scanner holds them for the NIFTY 100)
      /** @type {Fired[]} */ let fired = [];
      let setupsNote = "";
      try {
        const d = this.scanner && typeof this.scanner.detail === "function" ? this.scanner.detail(symbol) : null;
        if (d && Array.isArray(d.setups)) fired = d.setups;
        else if (d && d.ready === false) setupsNote = "The scanner is still warming up: set-ups are not read yet.";
      } catch (_) {
        setupsNote = "Set-ups are read for NIFTY 100 stocks; this one is graded on the live call alone.";
      }
      const called = day.state === "long" || day.state === "short" ? day.state : null;
      // 31 Dec 2026: a set-up PROVEN on this server makes a plan by itself while the live call takes no side. It was measured alone,
      // so waiting for the call would trade something else than what was measured. An unproven one still waits for the call, and a
      // call on the other side still stands against it
      const lone = called ? null : fired.find((s) => !s.again && (s.side === "long" || s.side === "short") && core.some((c) => c.id === s.id && c.proof === "proven")) || null;
      const side = called || (lone ? lone.side : null);
      base.state = called || !lone ? day.state : lone.side;
      base.alone = Boolean(lone);
      // 30 Dec 2026: a set-up that already fired here today (scan.js marks it `again`) is not the one its record measured
      const repeat = fired.filter((s) => s.side === side && coreIds.has(s.id) && s.again).map((s) => s.name);
      const mine = fired.filter((s) => s.side === side && coreIds.has(s.id) && !s.again).sort((a, b) => core.findIndex((c) => c.id === a.id) - core.findIndex((c) => c.id === b.id));
      const outside = fired.filter((s) => s.side === side && !coreIds.has(s.id)).map((s) => s.name);
      const su = mine[0] || null;
      const meta = /** @type {CoreRow} */ (su ? core.find((c) => c.id === su.id) : null);
      base.setup = su ? { id: su.id, name: su.name, what: meta.what, proof: meta.proof, why: meta.why, entry: su.entry, stop: su.stop, target: su.target, side: su.side, hold: su.hold || null, quality: num(su.quality) ? su.quality : null } : null;
      // 28 Dec 2026: nothing the desk trusts fired, but a kind it has measured as losing did (or bare level breaks lose)
      const dead = /** @type {{ s: Fired, d: Losing } | null} */ (su || !side ? null : fired.filter((s) => s.side === side).map((s) => ({ s, d: (core.dropped || []).find((/** @type {{ id: string }} */ x) => x.id === s.id) })).find((x) => x.d) || null);
      base.losing = dead ? { id: dead.d.id, name: dead.d.name, why: dead.d.why } : su || !side ? null : core.level || null;
      base.setupsNote =
        setupsNote ||
        [
          repeat.length ? `${repeat.join(", ")} fired again, but ${repeat.length > 1 ? "each" : "it"} already fired here earlier today: the record counts only the first one of a day, so a later one is not acted on.` : "",
          outside.length ? `${outside.join(", ")} also fired, but ${outside.length > 1 ? "they are" : "it is"} not in the core.` : "",
        ]
          .filter(Boolean)
          .join(" ");
      let ctx = null;
      try {
        ctx = await this.market.context();
      } catch (_) {
        ctx = null;
      }
      base.tide = ctx && ctx.available && ctx.tide && num(ctx.tide.score) ? ctx.tide.score : null;
      let flow = null;
      try {
        flow = this.market.flowSnapshot(symbol);
      } catch (_) {
        flow = null;
      }
      base.spreadPct = flow && num(flow.spreadPct) ? flow.spreadPct : null;
      // the book's pressure with the moment it was read: the grade counts it only while it is fresh
      base.book = flow && flow.available && num(flow.pressure) && num(flow.at) ? { pressure: flow.pressure, at: flow.at } : null;
      // the Desk's 15-minute forecast, as it was last shown (never computed here)
      const bc = this.bestcast && this.bestcast._latest ? this.bestcast._latest.get(symbol) : null;
      // 2 Jan 2027: by its name. `minutes` counts from the last bar's close, so it was 15 only for the second after a close: the grade almost
      // never saw the forecast, and with an older bar took the 5-minute one for it. One whose moment has passed says nothing
      const h15 = bc && Array.isArray(bc.horizons) ? bc.horizons.find((h) => h.key === "15" && Date.parse(h.at) > this.now()) : null;
      base.forecast = h15 ? { lean: h15.lean || "none", proven: Boolean(h15.record && h15.record.leanProven) } : null;
      base.event = await this._event(symbol);
      // every price of the plan on the stock's own price step (Zerodha's instrument list): an order off the step is refused
      let step = null;
      try {
        step = typeof this.market.tickOf === "function" ? await this.market.tickOf(symbol) : null;
      } catch (_) {
        step = null;
      }
      base.plan = T.planOf({ day: base.alone ? { ...day, state: base.state, plan: null } : day, setup: /** @type {NonNullable<Parameters<typeof T.planOf>[0]>["setup"]} */ (/** @type {unknown} */ (base.setup || (dead ? dead.s : null))), tickSize: step || undefined });
    }
    if (this._cards.size > 80) this._cards.clear();
    this._cards.set(symbol, { at: now, base });
    return base;
  }

  /** Today's event risk for the stock: an F&O ban, a results or announcement window, the News & events flag. */
  /** @returns {Promise<Flag | null>} */
  async _event(/** @type {string} */ symbol) {
    try {
      const tags = this.setup && typeof this.setup.forStock === "function" ? this.setup.forStock(symbol) : null;
      // NSE's surveillance lists (30 Dec 2026): the brokers mostly allow no intraday trade there, and the desk's own lists leave these stocks out
      if (tags && tags.surveillance) return { level: "block", text: tags.surveillance.text };
      if (tags && tags.barred) return { level: "block", text: /** @type {{ text: string }} */ (tags.barred).text };
      if (tags && tags.banned) return { level: "caution", text: "In the F&O ban today: moves can be sharp and one-sided." };
    } catch (_) {
      /* no setup reading */
    }
    try {
      const ev = typeof this.eventsOf === "function" ? await this.eventsOf(symbol) : null;
      if (ev && ev.avoidNew) return { level: "block", text: ev.text || "An announcement window today: no new trade around it." };
      if (ev && ev.text) return { level: "caution", text: ev.text };
    } catch (_) {
      /* no calendar */
    }
    try {
      const n = typeof this.newsOf === "function" ? this.newsOf(symbol) : null;
      if (n && n.level) return n;
    } catch (_) {
      /* no news flag */
    }
    return null;
  }

  /**
   * The trade card of one stock.
   * @param trading the signed-in person's trading service (their Zerodha account), or null: the card is then unsized
   * @param record  keep a graded call for the review (default true)
   * @returns {Promise<Grade>}
   */
  async card(/** @type {string} */ symbol, /** @type {{ trading?: TradingService | null, record?: boolean, source?: string, ai?: boolean, owner?: boolean }} */ { trading = null, record = true, source = "desk", ai: mayAsk = false, owner = true } = {}) {
    if (!SYMBOL_RE.test(symbol)) throw new TradeCoreError("That is not a valid symbol.", "invalid");
    const b = await this._base(symbol);
    const now = this.now();
    const session = b.day ? b.day.session : null;
    const out = /** @type {Grade} */ ({
      symbol,
      at: new Date(now).toISOString(),
      available: b.available,
      reason: b.reason,
      core: this.core().map((c) => ({ id: c.id, name: c.name, what: c.what, proof: c.proof, why: c.why })),
      rule: "A grade counts how many of the desk's checks line up behind the live call. It is not a promise and not advice; what each grade and set-up has been worth is measured below from the core's own calls, after costs.",
    });
    if (!b.available) return { ...out, grade: "none", action: "stand-aside", headline: b.reason, checks: [], caps: [], plan: null, size: null, gate: null, ticket: null };

    const S = this.settings();
    const acct = await this._account(trading);
    // the capital in the settings is the owner's own figure: it never sizes, nor shows on, another person's card (finding R2)
    const capitalFrom = S.capital > 0 && owner ? "settings" : acct && num(acct.funds) && acct.funds > 0 ? "account" : null;
    const capital = capitalFrom === "settings" ? S.capital : capitalFrom === "account" ? Math.floor(acct.funds) : 0;
    const plan = /** @type {Sized | null} */ (b.plan);
    const ai = this._decision(symbol, plan);
    let g = null;
    let size = null;
    if (plan && capital > 0) {
      const first = gate(/** @type {Parameters<typeof gate>[0]} */ (/** @type {unknown} */ ({ symbol, side: plan.side, entry: plan.entry, stop: plan.stop, targets: [plan.target], settings: { ...S, capital }, positions: acct ? acct.positions : [], standing: acct ? acct.standing : null, events: b.event && b.event.level === "block" ? { avoidNew: true } : null, note: expiryNote(this.now()) })));
      const seen = b.day.movement;
      const fiveMin = num(seen.volume) && seen.bars >= 3 ? seen.volume / seen.bars : null;
      g = T.gateExtras({ gate: /** @type {NonNullable<Parameters<typeof T.gateExtras>[0]>["gate"]} */ (/** @type {unknown} */ (first)), plan, standing: acct ? acct.standing : null, min: b.min, symbol, fiveMin });
      if (g.allowed && g.qty > 0) size = { ...T.money(plan, g.qty, costOf), capital, capitalFrom, riskPct: S.riskPct };
    }
    // reward-to-risk after costs: of the sized trade, or of ₹1 lakh of the stock when there is no size yet
    const ref = plan ? size || T.money(plan, Math.max(1, Math.floor(100000 / plan.entry)), costOf) : null;
    const spreadR = plan && num(b.spreadPct) ? ((b.spreadPct / 100) * plan.entry) / plan.riskPerShare : null;
    const mv = b.day.movement;
    const chaseR = plan && num(b.last) ? Math.max(0, (plan.side === "long" ? b.last - plan.entry : plan.entry - b.last) / plan.riskPerShare) : null;
    // which comes first, the target or the stop: what a trade like this gets with no edge. A set-up with a time limit ends sooner: no odds
    const odds = plan && !plan.holdMin && num(b.day.reach) ? RACE.odds(plan, b.day.reach, this.lab ? this.lab.table() : RACE.TABLE) : null;
    const usualPct = num(mv.atr) && num(b.last) && b.last > 0 ? (mv.atr / b.last) * 100 : null;
    const learned = this.lab ? this.lab.forGrade() : { weights: null, ideas: [] };
    const past = this.lab && b.setup ? this.lab.setup(b.setup.id) : null;
    const grade = T.gradeOf({
      odds,
      weights: learned.weights,
      learned: plan ? /** @type {{ id: string, share: number, text: string }[]} */ (GL.learnedChecks(learned.ideas, GL.factsNow({ side: plan.side, volumePace: mv.volumePace, rangeUsedPct: mv.rangeUsedPct, min: b.min, gapPct: mv.gapPct, fromOpenPct: mv.fromOpenPct, vsVwapPct: mv.vsVwapPct, usualPct: /** @type {number} */ (usualPct), riskPct: plan.riskPct }))) : [],
      state: b.state,
      detail: b.day.detail,
      setup: /** @type {NonNullable<Parameters<typeof T.gradeOf>[0]>["setup"]} */ (/** @type {unknown} */ (b.setup)),
      losing: b.losing,
      stand: b.day.stand,
      tide: /** @type {number} */ (b.tide),
      withDaily: /** @type {boolean} */ (b.day.withDaily === "with" ? true : b.day.withDaily === "against" ? false : undefined),
      volumePace: b.day.movement.volumePace,
      rangeUsedPct: b.day.movement.rangeUsedPct,
      rr: /** @type {number | null} */ (ref ? ref.rrAfterCosts : null),
      costR: ref && /** @type {number} */ (ref.riskRs) > 0 && num(ref.charges) ? ref.charges / /** @type {number} */ (ref.riskRs) : null,
      book: b.book ? { pressure: b.book.pressure, ageSec: Math.max(0, (this.now() - b.book.at) / 1000) } : null,
      spreadR,
      chaseR,
      min: b.min,
      minsToSquareOff: /** @type {number} */ (session ? session.minutesToSquareOff : null),
      forecast: /** @type {NonNullable<Parameters<typeof T.gradeOf>[0]>["forecast"]} */ (/** @type {unknown} */ (b.forecast)),
      event: b.event,
      quoteAgeSec: b.day.movement.quoteAgeSec,
      ai: /** @type {NonNullable<Parameters<typeof T.gradeOf>[0]>["ai"]} */ (/** @type {unknown} */ (ai)),
      gate: g,
    });
    const id = plan ? `${b.date}|${symbol}|${plan.side}|${kindOf(b)}` : null;
    if (record && plan && (grade.grade !== "none" || b.losing)) this._record(/** @type {string} */ (id), b, plan, grade, ai, source);
    const kept = id ? this._recs().get(id) : null;
    const rv = { ...this._reviewLite(kindOf(b), grade.grade), own: owner && this.own ? this.own.line({ grade: grade.grade, setup: kindOf(b) }) : "" };
    const tradingOn = acct ? acct.tradingOn : null;
    Object.assign(out, {
      ...grade,
      state: b.day.state,
      stand: b.day.stand || null, // the live call's own record, in words (market/standing.js)
      side: plan ? plan.side : b.day.side,
      last: b.last,
      // the readings behind the checks, as numbers (the need test and the AI's brief read them; nothing of the account is here)
      facts: { volumePace: mv.volumePace, rangeUsedPct: mv.rangeUsedPct, vsVwapPct: mv.vsVwapPct, changePct: mv.changePct, gapPct: mv.gapPct, usualPct: num(mv.atr) && num(b.last) && b.last > 0 ? Math.round((mv.atr / b.last) * 10000) / 100 : null, rsi5: mv.rsi5, marketLean: b.tide, dailyTrend: b.day.withDaily, rr: ref ? ref.rrAfterCosts : null, spreadR: num(spreadR) ? Math.round(spreadR * 1000) / 1000 : null, chaseR: num(chaseR) ? Math.round(chaseR * 100) / 100 : null },
      setup: b.setup ? { id: b.setup.id, name: b.setup.name, what: b.setup.what, proof: b.setup.proof, why: b.setup.why } : null,
      losing: b.losing ? { id: b.losing.id, name: b.losing.name } : null,
      alone: b.alone, // the plan is a proven set-up's own: the live call takes no side
      setupsNote: b.setupsNote,
      plan,
      odds: odds ? { target: odds.target, stop: odds.stop, neither: odds.neither, need: T.needOf(/** @type {Parameters<typeof T.needOf>[0]} */ (ref), odds.neither), costRs: size ? Math.round(/** @type {number} */ (size.charges)) : null, setup: past && past.n >= 100 ? { n: past.n, hitPct: past.hitPct, usualPct: past.usualPct, word: past.word } : null } : null,
      size,
      gate: g ? { allowed: g.allowed, reasons: g.reasons } : plan ? { allowed: null, reasons: [{ level: "warn", text: trading ? "Set your trading capital (Now → Automatic systems) so the size can be worked out." : "Sign in to a Zerodha account here to size the trade for your capital." }] } : null,
      clock: session ? { minsToSquareOff: session.minutesToSquareOff, squareOffClock: session.squareOffClock, minsToCutoff: session.minutesToCutoff, bucket: T.bucketOf(b.min).label } : null,
      event: b.event,
      ai,
      callId: kept ? kept.id : null,
      record: rv,
      management: { tradingOn, guardian: this._guardianMode(), exitGuard: this._exitGuardOn() },
      ticket:
        plan && size && grade.grade !== "none"
          ? {
              symbol,
              exchange: "NSE",
              side: plan.side === "long" ? "BUY" : "SELL",
              product: "MIS",
              type: "LIMIT",
              quantity: size.qty,
              price: plan.entry,
              tick: plan.tickSize, // the stock's own price step: the ticket's fields step by it and accept the plan's prices
              plan: { stop: plan.stop, target: plan.target, risk: size.riskRs, source: "core" },
              proven: grade.action === "enter",
              note: `Trade plan, grade ${grade.grade}${grade.action === "enter" ? "" : ", not proven"}${b.setup ? ` · ${b.setup.name}` : ""}: stop ${T.px(plan.stop)}, target ${T.px(plan.target)}, risk ${T.rs(/** @type {number} */ (size.riskRs))}.`,
            }
          : null,
    });
    // the margin Zerodha would block for this size (its own calculator, the same figure the order ticket shows): read in
    // the background and kept five minutes, so the card never waits for it; shown from the next reading on
    out.margin = out.ticket ? this._margin(trading, out.ticket) : null;
    this._last.set(symbol, { at: this.now(), card: out });
    if (this._last.size > 120) this._last.delete(/** @type {string} */ (this._last.keys().next().value));
    if (mayAsk && typeof this.onNeed === "function" && plan && grade.grade !== "none") {
      try {
        const held = acct ? acct.positions.find((/** @type {Held} */ p) => p.symbol === symbol) : null;
        this.onNeed(symbol, out, { holds: held ? held.side : null, source });
      } catch (err) {
        this._lastError = err && err.message ? err.message : String(err);
      }
    }
    return out;
  }

  _decision(/** @type {string} */ symbol, /** @type {PlanOfOut | null} */ plan) {
    if (!plan || typeof this.decisionOf !== "function") return null;
    try {
      const d = this.decisionOf(symbol);
      if (!d || d.side !== plan.side || !["take", "wait", "avoid"].includes(d.action)) return null;
      if (this.now() - Date.parse(/** @type {string} */ (d.at)) > 15 * 60000) return null;
      return { action: d.action, why: d.why || "", confidence: d.confidence || null, at: d.at, model: d.model || "" };
    } catch (_) {
      return null;
    }
  }
  _guardianMode() {
    try {
      return this.guardian && typeof this.guardian.settings === "function" ? this.guardian.settings().mode || "off" : null;
    } catch (_) {
      return null;
    }
  }
  _exitGuardOn() {
    try {
      const s = this.exitGuard && typeof this.exitGuard.settings === "function" ? this.exitGuard.settings() : null;
      return s ? Boolean(s.enabled) : null;
    } catch (_) {
      return null;
    }
  }

  _record(/** @type {string} */ id, /** @type {Shape} */ b, /** @type {PlanOfOut} */ plan, /** @type {Grade} */ grade, /** @type {ReturnType<TradeCore["_decision"]>} */ ai, /** @type {string} */ source) {
    if (this._recs().has(id)) return;
    this._save({
      id,
      date: b.date,
      at: b.at,
      symbol: b.symbol,
      side: plan.side,
      setup: kindOf(b) === "level" ? null : kindOf(b),
      proof: b.setup ? b.setup.proof : b.losing ? "losing" : null,
      grade: grade.grade,
      score: grade.score,
      entry: plan.entry,
      stop: plan.stop,
      target: plan.target,
      riskPerShare: plan.riskPerShare,
      holdMin: plan.holdMin || null,
      planFrom: plan.source,
      bucket: T.bucketOf(b.min).id,
      ai: ai ? ai.action : null,
      source,
      took: false,
      outcome: null,
    });
  }

  /** The person pressed "Review order" for this call: kept so the review can set the calls acted on beside the rest. */
  opened(/** @type {string} */ id, /** @type {string} */ by = "", /** @type {{ paper?: unknown, qty?: number | null }} */ { paper = false, qty = null } = {}) {
    let r = this._recs().get(id);
    if (!r) throw new TradeCoreError("That call is no longer there.", "not_found", 404);
    // 30 Dec 2026: the first call of a kind, side and stock in a day keeps the id, so a later card of the same kind comes with it.
    // Taking that later card marked the FIRST call as taken: at its own, older prices, and often after it had already ended, so
    // "the calls you acted on" held a trade that was never made. Once the first has ended, the card being taken now is kept as
    // a call of its own, at its own prices (marked `again`: it counts among the calls acted on, not in the kind's own record).
    if (r.outcome) {
      const card = this.lastCard(r.symbol, 180000);
      const plan = card && card.callId === id && card.grade && card.grade !== "none" && card.plan && card.plan.side === r.side && card.plan.riskPerShare > 0 ? card.plan : null;
      if (plan) {
        let k = 2;
        while (this._recs().has(`${id}|${k}`) && this._recs().get(`${id}|${k}`).outcome) k += 1;
        const nid = `${id}|${k}`;
        const now = this.now();
        if (!this._recs().has(nid)) {
          this._save({
            id: nid,
            date: r.date,
            at: now,
            symbol: r.symbol,
            side: r.side,
            setup: r.setup,
            proof: r.proof,
            grade: /** @type {CardOut} */ (card).grade,
            score: /** @type {CardOut} */ (card).score,
            entry: plan.entry,
            stop: plan.stop,
            target: plan.target,
            riskPerShare: plan.riskPerShare,
            holdMin: plan.holdMin || null,
            planFrom: plan.source,
            bucket: T.bucketOf(minuteOf(now)).id,
            ai: /** @type {CardOut} */ (card).ai ? /** @type {{ action: string }} */ (/** @type {CardOut} */ (card).ai).action : null,
            source: r.source,
            again: true,
            took: false,
            outcome: null,
          });
        }
        r = this._recs().get(nid);
      }
    }
    id = r.id;
    const n = Number(qty);
    // "paper": taken on paper with this size (Trading OFF, or no account here) — a simulated order with its stop, never a real one
    if (!r.took) this._save({ ...r, took: true, paper: Boolean(paper), qty: Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 1e7) : null, tookBy: by, tookAt: new Date(this.now()).toISOString() });
    return this._recs().get(id);
  }

  /** The newest card worked out for a stock, when it is at most `maxAgeMs` old. */
  lastCard(/** @type {string} */ symbol, /** @type {number} */ maxAgeMs = 120000) {
    const h = this._last.get(symbol);
    return h && this.now() - h.at <= maxAgeMs ? h.card : null;
  }

  /** The AI's answer for a call arrives after the call was recorded: it is kept on the call, so the review can judge the AI. */
  attachAi(/** @type {string} */ id, /** @type {Decision | null} */ decision) {
    const r = this._recs().get(id);
    if (!r || r.outcome || !decision || !["take", "wait", "avoid"].includes(decision.action)) return false;
    this._save({ ...r, ai: decision.action, aiBy: decision.model || "", aiAuto: Boolean(decision.auto), aiAt: decision.at || new Date(this.now()).toISOString() });
    this._cards.delete(r.symbol); // the card is graded again with the answer on its next read
    return true;
  }

  /* --------------------------------------------------------------------------------------------- review */
  _reviewLite(/** @type {string} */ setupId, /** @type {string} */ grade) {
    const rv = this.review();
    const s = rv.bySetup.find((x) => x.id === setupId) || null;
    const g = rv.byGrade.find((x) => x.id === grade) || null;
    const line = (/** @type {{ n: number, avgR: number | null, hitPct: number | null, proof: string } | null} */ x) => (x && x.n ? { n: x.n, avgR: x.avgR, hitPct: x.hitPct, proof: x.proof } : null);
    return { setup: line(s), grade: line(g), gradesNote: rv.gradesNote, settled: rv.settled };
  }

  review(/** @type {{ days?: number }} */ { days = KEEP_DAYS } = {}) {
    const now = this.now();
    if (this._review && this._review.rev === this._rev && this._review.days === days && now - this._review.at < 60000) return this._review.value;
    const value = T.review(this.calls({ days }), { names: SU.NAMES });
    this._review = { rev: this._rev, days, at: now, value };
    return value;
  }

  /** The page's view: today's calls, the record, the core six and what was dropped from it. */
  board(/** @type {{ days?: number, owner?: boolean }} */ { days = 30, owner = true } = {}) {
    const today = istDate(this.now());
    const all = this.calls({ days });
    const core = this.core();
    const name = (/** @type {Call} */ c) => (c.setup ? SU.NAMES[c.setup] || c.setup : "Level break");
    return {
      at: new Date(this.now()).toISOString(),
      today: all
        .filter((c) => c.date === today && c.grade !== "none")
        .reverse()
        .map((c) => ({ id: c.id, at: c.at, symbol: c.symbol, side: c.side, setup: name(c), grade: c.grade, entry: c.entry, stop: c.stop, target: c.target, ...(owner ? { took: Boolean(c.took), paper: Boolean(c.paper), qty: c.qty || null } : {}), ai: c.ai, outcome: c.outcome ? { how: c.outcome.how, r: c.outcome.r, price: c.outcome.price, rupees: owner && c.qty && num(c.outcome.r) ? Math.round(c.outcome.r * c.riskPerShare * c.qty) : null } : null })),
      review: this.review({ days }),
      own: owner && this.own ? this.own.view() : null,
      days,
      core: core.map((c) => ({ id: c.id, name: c.name, what: c.what, proof: c.proof, source: c.source, n: c.n, avgR: c.avgR, why: c.why })),
      dropped: core.dropped || [],
      watching: Boolean(this.timer),
      lastError: this._lastError,
    };
  }

  /* -------------------------------------------------------------------------------------------- the clock */
  /** Settle the open calls whose stop, target or square-off has come. */
  async settle() {
    const now = this.now();
    const today = istDate(now);
    const open = [...this._recs().values()].filter((r) => !r.outcome);
    let n = 0;
    for (const r of open) {
      const end = squareOffAt(dayStart(r.date) + 6 * 3600000);
      const done = now >= end;
      // an unsettled call of a past day is given five days to find its bars, then closed as unknown
      if (r.date < istDate(now - 5 * 86400000)) {
        this._save({ ...r, outcome: { how: "unknown", r: null, price: null, at: now } });
        continue;
      }
      const lastRead = this._settledAt.get(r.id) || 0;
      if (!done && now - lastRead < 3 * 60000) continue;
      if (done && r.date === today && now - lastRead < 60000) continue;
      this._settledAt.set(r.id, now);
      /** @type {Parameters<typeof T.settle>[1]} */ let bars = [];
      try {
        bars = /** @type {typeof bars} */ (await withPriority("background", () => this.market.minuteBarsBetween(r.symbol, r.at - 60000, Math.min(now, end))));
      } catch (_) {
        continue;
      }
      const outcome = T.settle(r, bars, { done, cost: costOf });
      if (!outcome) continue;
      this._settledAt.delete(r.id);
      this._save({ ...r, outcome });
      n += 1;
    }
    if (this._settledAt.size > 400) this._settledAt.clear();
    return n;
  }

  /** The followed stocks, read once every five minutes between 9:30 and 2:45 so the record covers them all. */
  async sweep() {
    /** @type {string[]} */ let list = [];
    try {
      list = this.market.watchlist ? this.market.watchlist() : [];
    } catch (_) {
      list = [];
    }
    const symbols = [...new Set(list)].filter((s) => SYMBOL_RE.test(s) && !/^DEMO/.test(s)).slice(0, SWEEP_MAX);
    let n = 0;
    for (const s of symbols) {
      try {
        await withPriority("background", () => this.card(s, { source: "sweep" }));
        n += 1;
      } catch (err) {
        this._lastError = err && err.message ? err.message : String(err);
      }
    }
    return n;
  }

  async tickOnce() {
    if (this._busy) return;
    const now = this.now();
    const today = istDate(now);
    const min = minuteOf(now);
    const s = sessionFor(today);
    const trading = this.isTradingDay(today);
    const connected = typeof this.market.mode === "function" ? this.market.mode() === "kite" : true;
    if (!connected) return;
    this._busy = true;
    try {
      const openCalls = [...this._recs().values()].some((r) => !r.outcome);
      if (openCalls && (!trading || min >= 9 * 60 + 20)) await this.settle();
      if (trading && min >= 9 * 60 + 30 && min < T.LAST_ENTRY_MIN && min < s.squareOffMin && now - this._sweepAt >= 5 * 60000) {
        this._sweepAt = now;
        await this.sweep();
      }
      if (min === 16 * 60) this._prune();
      if (typeof this.onTick === "function") await this.onTick();
    } catch (err) {
      this._lastError = err && err.message ? err.message : String(err);
      this.log.error(`[tradecore] ${this._lastError}`);
    } finally {
      this._busy = false;
    }
  }

  status() {
    const rv = this.review();
    return { watching: Boolean(this.timer), calls: rv.calls, settled: rv.settled, open: rv.open, core: this.core().length, lastError: this._lastError };
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tickOnce().catch(() => {});
    }, 60000);
    if (this.timer.unref) this.timer.unref();
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = { TradeCore, costOf, COLLECTION };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./bench").Bench>} Bench */
/** @typedef {InstanceType<typeof import("./bestcast").Bestcast>} Bestcast */
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("./riskguardian/engine").RiskGuardian>} RiskGuardian */
/** @typedef {InstanceType<typeof import("./scanner").Scanner>} Scanner */
/** @typedef {InstanceType<typeof import("./setup").TradeSetup>} TradeSetup */
/** @typedef {InstanceType<typeof import("./trading/exitguard").ExitGuard>} ExitGuard */
/** @typedef {InstanceType<typeof import("./trading/service").TradingService>} TradingService */
/** @typedef {import("./ai/route").ReplyForecast} ReplyForecast */
/** @typedef {import("./ai/verdict").DeskVerdictForecast} DeskVerdictForecast */
/** @typedef {import("./autopilot").SettingsOut} SettingsOut */
/** @typedef {import("./chattrade/validate").MisPosition} MisPosition */
/** @typedef {import("./market/intraday").FastReadOut} FastReadOut */
/** @typedef {import("./market/standing").StandingOut} StandingOut */
/** @typedef {import("./market/tradecore").PlanOfOut} PlanOfOut */
/** @typedef {import("./trading/livebook").PricedRow} PricedRow */
/** @typedef {import("./trading/service").RiskStatusOut} RiskStatusOut */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {NonNullable<Awaited<ReturnType<TradeCore["card"]>>>} CardOut */
/** @typedef {NonNullable<ReturnType<TradeCore["calls"]>>[number]} Call */
/** @typedef {{ symbol: string, at: number, date: string, min: number, available: boolean, reason: string, day: Day, last: number, state: string, alone: boolean, setup: Setup | null, losing: Losing | null, setupsNote: string, tide: number | null, spreadPct: number | null, book: { pressure: number, at: number } | null, forecast: { lean: string, proven: boolean } | null, event: Flag | null, plan: PlanOfOut | null }} Shape */
/** @typedef {{ available: boolean, session: Session, state: string, side: string, headline?: string, detail: string, score?: number, tapeScore?: number, marketAdj?: number, marketFactors?: MarketFactor[], threshold?: number, bias?: string, withDaily: string, factors?: MarketFactor[], early?: unknown[], weakening?: boolean, tapeSpeed?: null, fast?: FastReadOut, plan: Plan | null, triggers?: Triggers, movement: Movement, notes?: string[], stand?: StandingOut, reach: number, touchReach?: number }} Day */
/** @typedef {{ ist?: string, phase?: string, label?: string, note?: string, open?: boolean, entries?: boolean, elapsedPct?: number, minutesToCutoff: number, minutesToSquareOff: number, squareOffClock: string, minutesToClose?: number }} Session */
/** @typedef {{ name: string, reading: string, pts: number, max: number }} MarketFactor */
/** @typedef {{ side?: string, entry: number, entryNote?: string, stop: number, riskPerShare?: number, riskPct?: number, costR?: number, no?: null, targets: { label?: string, price: number, rr?: number }[], clipped?: boolean, nextLevels?: { label: string, price: number }[] }} Plan */
/** @typedef {{ long: number, short: number, rangeSet: boolean, closedAbove: boolean, closedBelow: boolean, shut: string | null }} Triggers */
/** @typedef {{ last: number, changePct: number, gapPct: number, fromOpenPct: number, open?: number, vwap?: number, vsVwapPct: number, dayHigh?: number, dayLow?: number, dayPosPct?: number, rangeUsedPct: number, atr: number, m15Pct?: number, m30Pct?: number, orHigh?: number, orLow?: number, orSet?: boolean, rsi5: number | null, volume: number, volumePace: number, volumeSurge?: number, bars: number, lastBarAt?: string, quoteAgeSec: number }} Movement */
/** @typedef {{ id: string, name: string, what: string, proof: string, why: string, entry?: number, stop?: number, target?: number, side?: string, hold?: string | null, quality?: number | null }} Setup */
/** @typedef {{ market: MarketService, scanner?: Scanner | null, bench?: Bench | null, bestcast?: Bestcast | null, setup?: TradeSetup | null, settings?: (() => SettingsOut) | null, events?: ((symbol: string) => Promise<{ avoidNew?: boolean, text?: string } | null>) | null, news?: ((symbol: string) => Flag | null) | null, decision?: ((symbol: string) => Decision | null) | null, guardian?: RiskGuardian | null, exitGuard?: ExitGuard | null, docs: FileDocs, now?: () => number, log?: Log, isTradingDay?: (d: string) => boolean }} ConstructorArgs */
/** @typedef {{ id: string, date: string, at: number, symbol: string, side: string, setup: string | null, proof: string | null, grade: string, score?: number, entry: number | null, stop: number | null, target: number | null, riskPerShare: number, holdMin: number | null, planFrom: string, bucket: string, ai: string | null, source: string, took: boolean, outcome: null, again?: boolean }} Shape2 */
/** @typedef {{ symbol: string, exchange: string, side: string, product: string, type: string, quantity: number, price: number, tick: number, plan: Plan2, proven: boolean, note: string }} Ticket */
/** @typedef {{ stop: number, target: number, risk: number, source: string }} Plan2 */
/** @typedef {{ grade: string, action: string, score?: number, max?: number, headline: string, checks: ({ id: string, ok: boolean | null, text: string })[], caps: string[], symbol?: string, at?: string, available?: boolean, reason?: string, core?: Setup[], rule?: string, state?: string, stand?: StandingOut | null, side?: string, last?: number, facts?: Facts, setup?: Setup | null, losing?: Losing | null, alone?: boolean, setupsNote?: string, plan?: PlanOfOut | null, odds?: Odds | null, size?: Size | null, gate?: { allowed: boolean, reasons: { level: string, text: string }[] } | null, clock?: Clock, event?: Flag | null, ai?: Decision | null, callId?: string | null, record?: RecordT, management?: { tradingOn: boolean | null, guardian: string | null, exitGuard: boolean | null }, ticket?: Ticket | null, margin?: Value | null }} Grade */
/** @typedef {{ volumePace: number, rangeUsedPct: number, vsVwapPct: number, changePct: number, gapPct: number, usualPct: number, rsi5: number | null, marketLean: number, dailyTrend: string, rr: number | null, spreadR: number | null, chaseR: number | null }} Facts */
/** @typedef {{ target: number, stop: number, neither: number, need: number, costRs: number, setup: Setup2 | null }} Odds */
/** @typedef {{ n: number, hitPct: number, usualPct: number, word: string }} Setup2 */
/** @typedef {{ qty: number, value: number, riskRs: number, charges: number, atTarget: number, atStop: number, rrAfterCosts: number, capital: number, capitalFrom: string, riskPct: number }} Size */
/** @typedef {{ minsToSquareOff: number, squareOffClock: string, minsToCutoff: number, bucket: string }} Clock */
/** @typedef {{ setup: string | null, grade: string | null, gradesNote: string, settled: number, own: string }} RecordT */
/** @typedef {{ required: number, available: number | null, leverage: number | null, enough: boolean | null }} Value */
/** @typedef {{ positions: Held[], standing: RiskStatusOut | null, funds: number | null, tradingOn: boolean | null }} Facts2 */
/** @typedef {{ symbol: string, side: string, qty: number, avg: number, last: number }} Held a position of the account */
/** @typedef {{ level: string, text: string }} Flag what stands against a new trade today */
/** @typedef {{ id: string, name: string, why: string }} Losing */
/** @typedef {{ id: string, name: string, what: string, proof: string, why: string, source?: string, n?: number, avgR?: number }} CoreRow */
/** @typedef {CoreRow[] & { level?: Losing | null, dropped?: Losing[] }} Core */
/** @typedef {{ id: string, name: string, side: string, again?: boolean, entry?: number, stop?: number, target?: number, hold?: string | null, quality?: number }} Fired a set-up the scanner saw fire */
/** @typedef {{ action: string, side?: string, why?: string, model?: string, auto?: boolean, at?: string, confidence?: string }} Decision the AI's answer on a stock */
/** @typedef {PlanOfOut & { entry: number, stop: number, target: number, riskPct: number }} Sized a plan with its prices */
/** @typedef {{ margin?: number, available?: number, leverage?: number }} Preview what the order ticket's check says of the margin */
