"use strict";
// The AI review and your record for the Advisor and the Screener (28 Nov 2026). The board each page shows is read here again
// (the measured-odds board, or one index's market board), trimmed to what a reader needs, and handed to the AI reviewer
// (server/ai/pagedesk.js): NVIDIA's free models by themselves, once per page, index and session phase; a paid model only on a
// press. Your record on the board's stocks (analysis/retro-days.js) comes with it for the owner. No order, no timer.

const { PageDesk } = require("./ai/pagedesk");
const { phaseOf } = require("./stock-research");

const DOC = "review/pages";
const KEEP = 60;
const RETRY_MS = 30 * 60000;
const IST = 5.5 * 3600000;
const PAGES = ["advisor", "screener", "setup", "positions", "calendar", "daypicks", "home", "ten"]; // Ten at 8 AM since 8 Dec 2026 // Stocks of the Day since 29 Nov 2026
// (the AI reads only the listed stocks and their figures: it cannot add one) // Trade setup and Positions since 28 Nov 2026 (later the same day)
// Your own account goes to an AI company only on a press (phase 8, 4 Dec 2026): the Positions review carries positions, holdings
// and funds, so it never starts by itself, not even on the free models. The market pages' free reviews still start by themselves.
const PRESS_ONLY = new Set(["positions"]);
// "home" (29 Nov 2026): /vdesk's market briefing — the market only, never an account (server/home-brief.js)
const { num, r2, istDate } = require("./figures");
const cleanIndex = (/** @type {string} */ x) => (/^[a-z0-9-]{2,40}$/.test(String(x || "")) ? String(x) : "nifty50");
// 8 Dec 2026: the pages that pick from a stock group have their own default (a request without one means that page's own list,
// never the NIFTY 50's)
/** @type {Record<string, string>} */ const PAGE_INDEX = { daypicks: "nifty500", ten: "nifty100" };
const indexFor = (/** @type {string} */ page, /** @type {string} */ x) => (x === undefined || x === null || x === "" ? PAGE_INDEX[page] || "nifty50" : cleanIndex(x));

// 3 Dec 2026 (safety review): the free review is open to every member, but only a superadmin may choose a paid company. The
// page showed the paid choices to everyone and the route trusted whatever the browser sent.
const freeOnly = (/** @type {Choices} */ choices) => ({ ...choices, companies: (choices.companies || []).filter((c) => c.free) });
function mayChoose(/** @type {Choices} */ choices, /** @type {string} */ provider, /** @type {boolean} */ isOwner) {
  if (!provider || isOwner) return;
  const c = (choices.companies || []).find((x) => x.id === provider);
  if (!(c && c.free)) throw Object.assign(new Error("Only a superadmin can choose a paid AI model. The free review is open to you."), { status: 403, code: "forbidden" });
}

class PageReview {
  constructor(/** @type {ConstructorArgs} */ { docs, ai, market, records = null, setup = null, calendar = null, daypicks = null, home = null, ten = null, now = () => Date.now(), log = console }) {
    this.ten = ten; // 8 Dec 2026: (group) → the Ten at 8 AM in brief, for its AI review
    this.docs = docs;
    this.daypicks = daypicks;
    this.home = home; // () => { symbols, figures } for /vdesk's briefing
    this.calendar = calendar; // the Calendar (28 Nov 2026): () => { expiries, holidays, stats } — stats are the owner's results by kind of day
    this.setup = setup; // the trade setup (server/setup.js): its brief() is what the Trade setup page shows, made compact
    this.desk = new PageDesk({ ai });
    this.market = market;
    this.records = records;
    this.now = now;
    this.log = log;
    /** @type {Set<string>} */ this.busy = new Set();
  }

  _doc() {
    const d = this.docs.read(DOC, null);
    return { items: (d && d.items && typeof d.items === "object" ? d.items : {}) || {} };
  }

  _put(/** @type {string} */ key, /** @type {Value} */ value) {
    const doc = this._doc();
    doc.items[key] = value;
    const keys = Object.keys(doc.items).sort((a, b) => String(doc.items[a].at || "").localeCompare(String(doc.items[b].at || "")));
    for (const k of keys.slice(0, Math.max(0, keys.length - KEEP))) delete doc.items[k];
    this.docs.write(DOC, doc);
  }

  /** The page's board, trimmed for the AI, and the symbols on it. */
  async _board(/** @type {string} */ page, /** @type {string} */ index, /** @type {{ trading?: TradingService | null }} */ ctx = {}) {
    if (page === "setup") {
      if (!this.setup || typeof this.setup.brief !== "function") throw Object.assign(new Error("The trade setup is not running."), { status: 409, code: "not_ready" });
      const v = this.setup.brief();
      /** @type {Set<string>} */ const syms = new Set();
      for (const part of [v.buildNow, v.buildLastSession]) if (part && part.top) for (const l of Object.values(part.top)) for (const s of l) syms.add(String(s).split(" ")[0]);
      for (const s of v.highDelivery || []) syms.add(String(s).split(" ")[0]);
      for (const s of v.fnoBan || []) syms.add(s);
      return { symbols: [...syms], figures: v };
    }
    if (page === "positions") return this._account(/** @type {TradingService} */ (ctx.trading));
    if (page === "home") {
      if (!this.home) throw Object.assign(new Error("The market briefing is not running."), { status: 409, code: "not_ready" });
      return this.home();
    }
    if (page === "ten") {
      if (!this.ten) throw Object.assign(new Error("Ten at 8 AM is not running."), { status: 409, code: "not_ready" });
      const b = /** @type {{ picks?: { symbol: string, rank: number }[] }} */ (this.ten(index || ""));
      const symbols = (b.picks || []).map((/** @type {{ symbol: string, rank: number }} */ x) => x.symbol);
      if (!symbols.length) throw Object.assign(new Error("No list is prepared yet: the review comes with the list (prepared each evening, published at 8:00 AM)."), { status: 409, code: "not_ready" });
      return { symbols, figures: b };
    }
    if (page === "daypicks") {
      if (!this.daypicks) throw Object.assign(new Error("Stocks of the Day is not running."), { status: 409, code: "not_ready" });
      // 8 Dec 2026: the stock group chosen on the page (sent as the index; the NIFTY 500 is the scan's own list)
      const b = this.daypicks.brief({ group: index || "" });
      const symbols = [...(b.picks || []).map((/** @type {{ symbol: string, side?: string }} */ x) => x.symbol), ...(b.watchBeforeOpen || []).map((x) => x.symbol)];
      if (!symbols.length) throw Object.assign(new Error("No stock is listed yet: the review comes with the first list."), { status: 409, code: "not_ready" });
      return { symbols, figures: b };
    }
    if (page === "calendar") {
      const c = this._calendar();
      if (!c) throw Object.assign(new Error("The calendar is not ready."), { status: 409, code: "not_ready" });
      return { symbols: [], figures: { today: c.today, expiriesNext30Days: c.expiries, holidaysAhead: c.holidays, policyDays: c.policy, yourResultsByKindOfDay: c.stats } };
    }
    if (page === "advisor") {
      const b = await this.market.edgeBoard();
      const rows = (/** @type {AdvisorRow[]} */ (/** @type {unknown} */ ((b && b.rows) || []))).map((r) => ({ symbol: r.symbol, available: Boolean(r.available), asOf: r.asOf || null, close: r.close ?? null, atr: r.atr ?? null, best: r.best || null, warning: r.warning || null, knowledgeCautions: r.knowledge ? r.knowledge.cautions : null }));
      return { symbols: rows.map((r) => r.symbol), figures: { rows, pooled: b ? b.pooled : null, proof: b ? b.proof : null } };
    }
    const b = await this.market.screenerBoard({ index });
    const rows = (/** @type {ScreenRow[]} */ (/** @type {unknown} */ ((b && b.rows) || []))).map((r) => ({ symbol: r.symbol, changePct: r2(r.changePct), last: r.last ?? null, rsi: r2(r.rsi), rsiPrev: r2(r.rsiPrev), vsVwapPct: r2(r.vsVwapPct), turnoverCr: r2(r.turnoverCr), relTurnover: r2(r.relTurnover), fromHigh52Pct: r2(r.fromHigh52Pct), fromLow52Pct: r2(r.fromLow52Pct) }));
    rows.sort((a, c) => (c.changePct ?? -1e9) - (a.changePct ?? -1e9));
    const pick = rows.length > 60 ? [...rows.slice(0, 30), ...rows.slice(-30)] : rows; // the leaders and the laggards
    return { symbols: rows.map((r) => r.symbol), figures: { index: (b && b.index) || index, live: Boolean(b && b.live), breadth: b ? b.breadth : null, rows: pick } };
  }

  /** The signed-in person's own account (positions, holdings, orders, funds), trimmed for the AI. */
  async _account(/** @type {TradingService} */ trading) {
    if (!trading || typeof trading.summary !== "function") throw Object.assign(new Error("Connect your Zerodha account to get the review."), { status: 409, code: "not_connected" });
    const s = await trading.summary();
    const net = ((s.positions && s.positions.net) || []).map((p) => ({ symbol: p.symbol, exchange: p.exchange, product: p.product, quantity: p.quantity, average: r2(p.average), last: r2(p.last), close: r2(p.close), pnl: r2(p.pnl), m2m: r2(p.m2m), open: p.quantity !== 0, squareOff: s.squareOff && s.squareOff[p.symbol] ? s.squareOff[p.symbol].clock || null : null }));
    const holdings = (s.holdings || []).map((h) => ({ symbol: h.symbol, quantity: (h.quantity || 0) + (h.t1 || 0), average: r2(h.average), last: r2(h.last), close: r2(h.close), pnl: r2(h.pnl), dayChangePct: r2(h.dayChangePct) }));
    /** @type {Record<string, number>} */ const byStatus = {};
    for (const o of s.orders || []) byStatus[o.status] = (byStatus[o.status] || 0) + 1;
    const eq = s.funds && s.funds.equity ? s.funds.equity : null;
    /** @type {Partial<NonNullable<typeof s.status>>} */ const st = s.status || {};
    return {
      symbols: [...new Set([...net.map((p) => p.symbol), ...holdings.map((h) => h.symbol)])],
      figures: {
        at: s.at,
        positions: net,
        holdings: holdings.slice(0, 60),
        orders: { byStatus, waiting: (s.orders || []).filter((/** @type {{ status: string }} */ o) => ["OPEN", "TRIGGER PENDING", "AMO REQ RECEIVED"].includes(o.status)).map((o) => ({ symbol: o.symbol, side: o.side || /** @type {OldOrder} */ (o).transactionType, type: o.type || /** @type {OldOrder} */ (o).orderType, quantity: o.quantity, price: r2(o.price), trigger: r2(/** @type {OldOrder} */ (o).triggerPrice) })).slice(0, 30) },
        tradesToday: (s.trades || []).length,
        funds: eq ? { available: r2(eq.net), used: r2(/** @type {Used} */ (eq).utilised && /** @type {{ utilised: { debits?: number } }} */ (/** @type {unknown} */ (eq)).utilised.debits) } : null,
        riskRules: st.risk || null,
        tradingSwitch: st.enabled ? "on" : "off",
      },
    };
  }

  /** @returns {Calendar | null} */
  _calendar() {
    try {
      return this.calendar ? /** @type {Calendar} */ (this.calendar()) : null;
    } catch (_) {
      return null;
    }
  }

  _records(/** @type {string[] | null} */ symbols) {
    try {
      return this.records ? this.records(symbols) : null;
    } catch (_) {
      return null;
    }
  }

  /** What the AI reads for a page: its board and (counts only) your record on its stocks. */
  async _figures(/** @type {string} */ page, /** @type {string} */ index, /** @type {{ trading?: TradingService | null }} */ ctx = {}) {
    const { symbols, figures } = /** @type {{ symbols: string[], figures: object }} */ (await this._board(page, index, ctx));
    const rec = this._records(symbols) || {};
    const yourRecord = Object.entries(rec)
      .filter(([, g]) => g.repeats > 0 || g.trades >= 2)
      .map(([symbol, g]) => ({ symbol, trades: g.trades, wins: g.wins, repeats: g.repeats, habits: g.habits.slice(0, 3).map((/** @type {Shape4} */ h) => `${h.title}: ${h.onThisStock} on this stock, ${h.ever} in the whole record`) }));
    return { page, ...figures, yourRecord };
  }

  /**
   * A stored review as this reader may see it (31 Dec 2026). It is made once for everybody, with the owner's own record in it: where that
   * record repeats a mistake is the owner's alone, and the calendar's review is about the owner's results by kind of day from end to end.
   * @returns {{ summary: string, repeating?: RepeatingRow[], best?: unknown[] } | null}
   */
  _seen(/** @type {string} */ page, /** @type {{ summary: string, best?: unknown[], repeating?: RepeatingRow[] }} */ review, /** @type {boolean} */ isOwner) {
    if (!review || isOwner || page === "positions") return review; // Positions is each person's own account, under their own key
    return page === "calendar" ? null : { ...review, repeating: [] };
  }

  _key(/** @type {string} */ page, /** @type {string} */ index, /** @type {string} */ who = "") {
    // Stocks of the Day: the review of the morning's watch list is made afresh once today's own list appears. The briefing likewise:
    // once Zerodha connects, and again once today's list appears, so it never rests on a morning without them.
    const list = (page === "daypicks" || page === "home") && this.daypicks && typeof this.daypicks.stage === "function" ? this.daypicks.stage() : "";
    const stage = page === "home" ? `${this.market && typeof this.market.mode === "function" ? this.market.mode() : ""}:${list}` : list;
    return `${page}|${page === "screener" ? index : page === "positions" ? who : page === "daypicks" && index && index !== "nifty500" ? `${stage}:${index}` : page === "ten" ? index || "nifty100" : stage}|${istDate(this.now())}|${phaseOf(this.now())}`;
  }

  /** Your record on the page's stocks and the AI's review; a free review starts by itself when none is in for this session phase. */
  async view(/** @type {string} */ page, /** @type {{ index?: string, symbols?: string[] | null, isOwner?: boolean, trading?: TradingService | null, who?: string }} */ { index = "", symbols = null, isOwner = false, trading = null, who = "" } = {}) {
    if (!PAGES.includes(page)) throw Object.assign(new Error("There is no review for that page."), { status: 404, code: "not_found" });
    const ix = indexFor(page, index);
    const key = this._key(page, ix, who);
    const items = this._doc().items;
    const have = items[key] || null;
    const last = have && have.review ? have : Object.values(items).filter((x) => x.page === page && (page !== "screener" || x.index === ix) && (page !== "daypicks" || (x.index || "nifty500") === ix || (ix === "nifty500" && !x.index)) && (page !== "ten" || x.index === ix) && (page !== "positions" || x.who === who) && x.review).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] || null;
    const choices = /** @type {Choices} */ (/** @type {unknown} */ (this.desk.choices()));
    const tried = have && !have.review && have.error && Date.parse(have.at) > this.now() - RETRY_MS;
    if (!PRESS_ONLY.has(page) && !(have && have.review) && !tried && choices.free && !this.busy.has(key)) {
      this.busy.add(key);
      this._figures(page, ix, { trading })
        .then((f) => this.desk.review(page, f))
        .then((x) => this._put(key, { page, index: ix, who, at: new Date(this.now()).toISOString(), review: x.data, by: { company: x.company, model: x.model, free: x.free, auto: true } }))
        .catch((err) => this._put(key, { page, index: ix, who, at: new Date(this.now()).toISOString(), error: err && err.message ? err.message : "The free AI could not answer." }))
        .finally(() => this.busy.delete(key));
    }
    const wanted = Array.isArray(symbols) && symbols.length ? symbols.slice(0, 600) : null;
    const cal = page === "calendar" ? this._calendar() : null;
    return {
      page,
      index: ix,
      ...(cal ? { calendar: { today: cal.today, expiries: cal.expiries, holidays: cal.holidays, policy: cal.policy || [], stats: isOwner ? cal.stats : null } } : {}),
      records: isOwner ? this._records(wanted) || {} : null,
      ai: {
        review: last ? this._seen(page, last.review, isOwner) : null,
        by: last ? last.by : null,
        at: last ? last.at : null,
        current: Boolean(have && have.review),
        running: this.busy.has(key),
        pressOnly: PRESS_ONLY.has(page),
        error: have && !have.review ? have.error || null : null,
        choices: isOwner ? choices : freeOnly(choices),
      },
    };
  }

  /** A review on request (a press): NVIDIA's free models by default, or (a superadmin only) the company and model chosen. */
  async analyse(/** @type {string} */ page, /** @type {{ index?: string, provider?: string, model?: string, trading?: TradingService | null, who?: string, isOwner?: boolean }} */ { index = "", provider = "", model = "", trading = null, who = "", isOwner = false } = {}) {
    if (!PAGES.includes(page)) throw Object.assign(new Error("There is no review for that page."), { status: 404, code: "not_found" });
    mayChoose(/** @type {Choices} */ (/** @type {unknown} */ (this.desk.choices())), String(provider || "").slice(0, 20), isOwner);
    const ix = indexFor(page, index);
    const x = await this.desk.review(page, await this._figures(page, ix, { trading }), { provider: String(provider || "").slice(0, 20), model: String(model || "").slice(0, 120) });
    const rec = { page, index: ix, who, at: new Date(this.now()).toISOString(), review: x.data, by: { company: x.company, model: x.model, free: x.free, auto: false } };
    this._put(this._key(page, ix, who), rec);
    return { review: this._seen(page, rec.review, isOwner), by: rec.by, at: rec.at, current: true };
  }
}

module.exports = { PageReview, PAGES };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./ai/service").AiService>} AiService */
/** @typedef {InstanceType<typeof import("./daypicks").DayPicks>} DayPicks */
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("./setup").TradeSetup>} TradeSetup */
/** @typedef {InstanceType<typeof import("./trading/service").TradingService>} TradingService */
/** @typedef {import("./expense-review").FiguresOfLastMonth} FiguresOfLastMonth */
/** @typedef {import("./expense-review").FiguresOfThisMonth} FiguresOfThisMonth */
/** @typedef {import("./market/callcard").TrendBlockWarning} TrendBlockWarning */
/** @typedef {import("./market/trendfc").BenchWarning} BenchWarning */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {NonNullable<NonNullable<NonNullable<Awaited<ReturnType<PageReview["_figures"]>>>["yourRecord"]>[number]["habits"]>} FiguresYourRecordRowHabits */
/** @typedef {NonNullable<Awaited<ReturnType<PageReview["_figures"]>>> & { currency?: string, thisMonth?: FiguresOfThisMonth, lastMonth?: FiguresOfLastMonth, last12Months?: string[], last12MonthsByGroup?: string[], last12MonthsByCategory?: string[], costsThatComeRound?: string[], last90DaysByWeekday?: string[], last90DaysByWayOfPaying?: string[], moneyUnit?: string }} FiguresOut */
/** @typedef {NonNullable<NonNullable<NonNullable<Awaited<ReturnType<PageReview["_account"]>>>["figures"]>["positions"]>[number]} AccountFiguresPosition */
/** @typedef {{ ready?: boolean, free: { id: string, name?: string, model?: string }, companies: Company[], setup?: string }} Choices */
/** @typedef {{ id: string, name: string, free: boolean, model: string, models: { id: string, name: string }[] }} Company */
/** @typedef {{ docs: FileDocs, ai: AiService, market: MarketService, records?: ((symbols: unknown) => unknown) | null, setup?: TradeSetup | null, calendar?: (() => unknown) | null, daypicks?: DayPicks | null, home?: (() => unknown) | null, ten?: ((group: string) => unknown) | null, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ page: string, index: string, who: string, at: string, review?: { summary: string, best?: unknown[], repeating?: RepeatingRow[] }, by?: By, error?: string }} Value */
/** @typedef {{ symbol: string, habit: string, times: string, fix: string }} RepeatingRow */
/** @typedef {{ company: string, model: string, free: boolean, auto: boolean }} By */
/** @typedef {{ symbol: string, exchange: string, product: string, quantity: number, average: number, last: number, pnl: number, close?: null, m2m?: number | null, open?: boolean, squareOff?: number | null }} Shape */
/** @typedef {{ grade: string, kind: string, side: string, winPct: number, n: number }} Best */
/** @typedef {{ symbol: string, available: boolean, asOf: string | null, close: null, atr: null, best: Best | null, warning: BenchWarning | TrendBlockWarning | null, knowledgeCautions: null }} Shape2 */
/** @typedef {{ symbol: string, changePct: number, last: number | null, rsi: number, rsiPrev: number | null, vsVwapPct: number | null, turnoverCr: number | null, relTurnover: number | null, fromHigh52Pct: number | null, fromLow52Pct: number | null }} Shape3 */
/** @typedef {{ title: string, onThisStock: number, ever: number, id?: string }} Shape4 */
/** @typedef {{ today?: string, expiries?: unknown, holidays?: unknown, policy?: unknown[], stats?: unknown }} Calendar */
/** @typedef {{ symbol: string, available?: boolean, asOf?: string | null, close?: number | null, atr?: number | null, best?: Best | null, warning?: BenchWarning | TrendBlockWarning | null, knowledge?: { cautions?: unknown } | null }} AdvisorRow */
/** @typedef {{ symbol: string, changePct?: number, last?: number | null, rsi?: number, rsiPrev?: number | null, vsVwapPct?: number | null, turnoverCr?: number | null, relTurnover?: number | null, fromHigh52Pct?: number | null, fromLow52Pct?: number | null }} ScreenRow */
/** @typedef {{ transactionType?: string, orderType?: string, triggerPrice?: number }} OldOrder */
/** @typedef {{ utilised?: { debits?: number } }} Used */
