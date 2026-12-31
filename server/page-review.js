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
const num = (x) => typeof x === "number" && Number.isFinite(x);
const r2 = (x) => (num(x) ? Math.round(x * 100) / 100 : null);
const istDate = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const cleanIndex = (x) => (/^[a-z0-9-]{2,40}$/.test(String(x || "")) ? String(x) : "nifty50");
// 8 Dec 2026: the pages that pick from a stock group have their own default (a request without one means that page's own list,
// never the NIFTY 50's)
const PAGE_INDEX = { daypicks: "nifty500", ten: "nifty100" };
const indexFor = (page, x) => (x === undefined || x === null || x === "" ? PAGE_INDEX[page] || "nifty50" : cleanIndex(x));

// 3 Dec 2026 (safety review): the free review is open to every member, but only a superadmin may choose a paid company. The
// page showed the paid choices to everyone and the route trusted whatever the browser sent.
const freeOnly = (choices) => ({ ...choices, companies: (choices.companies || []).filter((c) => c.free) });
function mayChoose(choices, provider, isOwner) {
  if (!provider || isOwner) return;
  const c = (choices.companies || []).find((x) => x.id === provider);
  if (!(c && c.free)) throw Object.assign(new Error("Only a superadmin can choose a paid AI model. The free review is open to you."), { status: 403, code: "forbidden" });
}

class PageReview {
  constructor({ docs, ai, market, records = null, setup = null, calendar = null, daypicks = null, home = null, ten = null, now = () => Date.now(), log = console }) {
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
    this.busy = new Set();
  }

  _doc() {
    const d = this.docs.read(DOC, null);
    return { items: (d && d.items && typeof d.items === "object" ? d.items : {}) || {} };
  }

  _put(key, value) {
    const doc = this._doc();
    doc.items[key] = value;
    const keys = Object.keys(doc.items).sort((a, b) => String(doc.items[a].at || "").localeCompare(String(doc.items[b].at || "")));
    for (const k of keys.slice(0, Math.max(0, keys.length - KEEP))) delete doc.items[k];
    this.docs.write(DOC, doc);
  }

  /** The page's board, trimmed for the AI, and the symbols on it. */
  async _board(page, index, ctx = {}) {
    if (page === "setup") {
      if (!this.setup || typeof this.setup.brief !== "function") throw Object.assign(new Error("The trade setup is not running."), { status: 409, code: "not_ready" });
      const v = this.setup.brief();
      const syms = new Set();
      for (const part of [v.buildNow, v.buildLastSession]) if (part && part.top) for (const l of Object.values(part.top)) for (const s of l) syms.add(String(s).split(" ")[0]);
      for (const s of v.highDelivery || []) syms.add(String(s).split(" ")[0]);
      for (const s of v.fnoBan || []) syms.add(s);
      return { symbols: [...syms], figures: v };
    }
    if (page === "positions") return this._account(ctx.trading);
    if (page === "home") {
      if (!this.home) throw Object.assign(new Error("The market briefing is not running."), { status: 409, code: "not_ready" });
      return this.home();
    }
    if (page === "ten") {
      if (!this.ten) throw Object.assign(new Error("Ten at 8 AM is not running."), { status: 409, code: "not_ready" });
      const b = this.ten(index || "");
      const symbols = (b.picks || []).map((x) => x.symbol);
      if (!symbols.length) throw Object.assign(new Error("No list is prepared yet: the review comes with the list (prepared each evening, published at 8:00 AM)."), { status: 409, code: "not_ready" });
      return { symbols, figures: b };
    }
    if (page === "daypicks") {
      if (!this.daypicks) throw Object.assign(new Error("Stocks of the Day is not running."), { status: 409, code: "not_ready" });
      // 8 Dec 2026: the stock group chosen on the page (sent as the index; the NIFTY 500 is the scan's own list)
      const b = this.daypicks.brief({ group: index || "" });
      const symbols = [...(b.picks || []).map((x) => x.symbol), ...(b.watchBeforeOpen || []).map((x) => x.symbol)];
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
      const rows = ((b && b.rows) || []).map((r) => ({ symbol: r.symbol, available: Boolean(r.available), asOf: r.asOf || null, close: r.close ?? null, atr: r.atr ?? null, best: r.best || null, warning: r.warning || null, knowledgeCautions: r.knowledge ? r.knowledge.cautions : null }));
      return { symbols: rows.map((r) => r.symbol), figures: { rows, pooled: b ? b.pooled : null, proof: b ? b.proof : null } };
    }
    const b = await this.market.screenerBoard({ index });
    const rows = ((b && b.rows) || []).map((r) => ({ symbol: r.symbol, changePct: r2(r.changePct), last: r.last ?? null, rsi: r2(r.rsi), rsiPrev: r2(r.rsiPrev), vsVwapPct: r2(r.vsVwapPct), turnoverCr: r2(r.turnoverCr), relTurnover: r2(r.relTurnover), fromHigh52Pct: r2(r.fromHigh52Pct), fromLow52Pct: r2(r.fromLow52Pct) }));
    rows.sort((a, c) => (c.changePct ?? -1e9) - (a.changePct ?? -1e9));
    const pick = rows.length > 60 ? [...rows.slice(0, 30), ...rows.slice(-30)] : rows; // the leaders and the laggards
    return { symbols: rows.map((r) => r.symbol), figures: { index: (b && b.index) || index, live: Boolean(b && b.live), breadth: b ? b.breadth : null, rows: pick } };
  }

  /** The signed-in person's own account (positions, holdings, orders, funds), trimmed for the AI. */
  async _account(trading) {
    if (!trading || typeof trading.summary !== "function") throw Object.assign(new Error("Connect your Zerodha account to get the review."), { status: 409, code: "not_connected" });
    const s = await trading.summary();
    const net = ((s.positions && s.positions.net) || []).map((p) => ({ symbol: p.symbol, exchange: p.exchange, product: p.product, quantity: p.quantity, average: r2(p.average), last: r2(p.last), close: r2(p.close), pnl: r2(p.pnl), m2m: r2(p.m2m), open: p.quantity !== 0, squareOff: s.squareOff && s.squareOff[p.symbol] ? s.squareOff[p.symbol].clock || null : null }));
    const holdings = (s.holdings || []).map((h) => ({ symbol: h.symbol, quantity: (h.quantity || 0) + (h.t1 || 0), average: r2(h.average), last: r2(h.last), close: r2(h.close), pnl: r2(h.pnl), dayChangePct: r2(h.dayChangePct) }));
    const byStatus = {};
    for (const o of s.orders || []) byStatus[o.status] = (byStatus[o.status] || 0) + 1;
    const eq = s.funds && s.funds.equity ? s.funds.equity : null;
    const st = s.status || {};
    return {
      symbols: [...new Set([...net.map((p) => p.symbol), ...holdings.map((h) => h.symbol)])],
      figures: {
        at: s.at,
        positions: net,
        holdings: holdings.slice(0, 60),
        orders: { byStatus, waiting: (s.orders || []).filter((o) => ["OPEN", "TRIGGER PENDING", "AMO REQ RECEIVED"].includes(o.status)).map((o) => ({ symbol: o.symbol, side: o.side || o.transactionType, type: o.type || o.orderType, quantity: o.quantity, price: r2(o.price), trigger: r2(o.triggerPrice) })).slice(0, 30) },
        tradesToday: (s.trades || []).length,
        funds: eq ? { available: r2(eq.net), used: r2(eq.utilised && eq.utilised.debits) } : null,
        riskRules: st.risk || null,
        tradingSwitch: st.enabled ? "on" : "off",
      },
    };
  }

  _calendar() {
    try {
      return this.calendar ? this.calendar() : null;
    } catch (_) {
      return null;
    }
  }

  _records(symbols) {
    try {
      return this.records ? this.records(symbols) : null;
    } catch (_) {
      return null;
    }
  }

  /** What the AI reads for a page: its board and (counts only) your record on its stocks. */
  async _figures(page, index, ctx = {}) {
    const { symbols, figures } = await this._board(page, index, ctx);
    const rec = this._records(symbols) || {};
    const yourRecord = Object.entries(rec)
      .filter(([, g]) => g.repeats > 0 || g.trades >= 2)
      .map(([symbol, g]) => ({ symbol, trades: g.trades, wins: g.wins, repeats: g.repeats, habits: g.habits.slice(0, 3).map((h) => `${h.title}: ${h.onThisStock} on this stock, ${h.ever} in the whole record`) }));
    return { page, ...figures, yourRecord };
  }

  /**
   * A stored review as this reader may see it (31 Dec 2026). It is made once for everybody, with the owner's own record in it: where that
   * record repeats a mistake is the owner's alone, and the calendar's review is about the owner's results by kind of day from end to end.
   */
  _seen(page, review, isOwner) {
    if (!review || isOwner || page === "positions") return review; // Positions is each person's own account, under their own key
    return page === "calendar" ? null : { ...review, repeating: [] };
  }

  _key(page, index, who = "") {
    // Stocks of the Day: the review of the morning's watch list is made afresh once today's own list appears. The briefing likewise:
    // once Zerodha connects, and again once today's list appears, so it never rests on a morning without them.
    const list = (page === "daypicks" || page === "home") && this.daypicks && typeof this.daypicks.stage === "function" ? this.daypicks.stage() : "";
    const stage = page === "home" ? `${this.market && typeof this.market.mode === "function" ? this.market.mode() : ""}:${list}` : list;
    return `${page}|${page === "screener" ? index : page === "positions" ? who : page === "daypicks" && index && index !== "nifty500" ? `${stage}:${index}` : page === "ten" ? index || "nifty100" : stage}|${istDate(this.now())}|${phaseOf(this.now())}`;
  }

  /** Your record on the page's stocks and the AI's review; a free review starts by itself when none is in for this session phase. */
  async view(page, { index = "", symbols = null, isOwner = false, trading = null, who = "" } = {}) {
    if (!PAGES.includes(page)) throw Object.assign(new Error("There is no review for that page."), { status: 404, code: "not_found" });
    const ix = indexFor(page, index);
    const key = this._key(page, ix, who);
    const items = this._doc().items;
    const have = items[key] || null;
    const last = have && have.review ? have : Object.values(items).filter((x) => x.page === page && (page !== "screener" || x.index === ix) && (page !== "daypicks" || (x.index || "nifty500") === ix || (ix === "nifty500" && !x.index)) && (page !== "ten" || x.index === ix) && (page !== "positions" || x.who === who) && x.review).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] || null;
    const choices = this.desk.choices();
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
  async analyse(page, { index = "", provider = "", model = "", trading = null, who = "", isOwner = false } = {}) {
    if (!PAGES.includes(page)) throw Object.assign(new Error("There is no review for that page."), { status: 404, code: "not_found" });
    mayChoose(this.desk.choices(), String(provider || "").slice(0, 20), isOwner);
    const ix = indexFor(page, index);
    const x = await this.desk.review(page, await this._figures(page, ix, { trading }), { provider: String(provider || "").slice(0, 20), model: String(model || "").slice(0, 120) });
    const rec = { page, index: ix, who, at: new Date(this.now()).toISOString(), review: x.data, by: { company: x.company, model: x.model, free: x.free, auto: false } };
    this._put(this._key(page, ix, who), rec);
    return { review: this._seen(page, rec.review, isOwner), by: rec.by, at: rec.at, current: true };
  }
}

module.exports = { PageReview, PAGES, PRESS_ONLY };
