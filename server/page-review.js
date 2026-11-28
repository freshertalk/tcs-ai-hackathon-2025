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
const PAGES = ["advisor", "screener"];
const num = (x) => typeof x === "number" && Number.isFinite(x);
const r2 = (x) => (num(x) ? Math.round(x * 100) / 100 : null);
const istDate = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const cleanIndex = (x) => (/^[a-z0-9-]{2,40}$/.test(String(x || "")) ? String(x) : "nifty50");

class PageReview {
  constructor({ docs, ai, market, records = null, now = () => Date.now(), log = console }) {
    this.docs = docs;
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
  async _board(page, index) {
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

  _records(symbols) {
    try {
      return this.records ? this.records(symbols) : null;
    } catch (_) {
      return null;
    }
  }

  /** What the AI reads for a page: its board and (counts only) your record on its stocks. */
  async _figures(page, index) {
    const { symbols, figures } = await this._board(page, index);
    const rec = this._records(symbols) || {};
    const yourRecord = Object.entries(rec)
      .filter(([, g]) => g.repeats > 0 || g.trades >= 2)
      .map(([symbol, g]) => ({ symbol, trades: g.trades, wins: g.wins, repeats: g.repeats, habits: g.habits.slice(0, 3).map((h) => `${h.title}: ${h.onThisStock} on this stock, ${h.ever} in the whole record`) }));
    return { page, ...figures, yourRecord };
  }

  _key(page, index) {
    return `${page}|${page === "screener" ? index : ""}|${istDate(this.now())}|${phaseOf(this.now())}`;
  }

  /** Your record on the page's stocks and the AI's review; a free review starts by itself when none is in for this session phase. */
  async view(page, { index = "nifty50", symbols = null, isOwner = false } = {}) {
    if (!PAGES.includes(page)) throw Object.assign(new Error("There is no review for that page."), { status: 404, code: "not_found" });
    const ix = cleanIndex(index);
    const key = this._key(page, ix);
    const items = this._doc().items;
    const have = items[key] || null;
    const last = have && have.review ? have : Object.values(items).filter((x) => x.page === page && (page !== "screener" || x.index === ix) && x.review).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] || null;
    const choices = this.desk.choices();
    const tried = have && !have.review && have.error && Date.parse(have.at) > this.now() - RETRY_MS;
    if (!(have && have.review) && !tried && choices.free && !this.busy.has(key)) {
      this.busy.add(key);
      this._figures(page, ix)
        .then((f) => this.desk.review(page, f))
        .then((x) => this._put(key, { page, index: ix, at: new Date(this.now()).toISOString(), review: x.data, by: { company: x.company, model: x.model, free: x.free, auto: true } }))
        .catch((err) => this._put(key, { page, index: ix, at: new Date(this.now()).toISOString(), error: err && err.message ? err.message : "The free AI could not answer." }))
        .finally(() => this.busy.delete(key));
    }
    const wanted = Array.isArray(symbols) && symbols.length ? symbols.slice(0, 600) : null;
    return {
      page,
      index: ix,
      records: isOwner ? this._records(wanted) || {} : null,
      ai: {
        review: last ? last.review : null,
        by: last ? last.by : null,
        at: last ? last.at : null,
        current: Boolean(have && have.review),
        running: this.busy.has(key),
        error: have && !have.review ? have.error || null : null,
        choices,
      },
    };
  }

  /** A review on request (a press): NVIDIA's free models by default, or the company and model chosen. */
  async analyse(page, { index = "nifty50", provider = "", model = "" } = {}) {
    if (!PAGES.includes(page)) throw Object.assign(new Error("There is no review for that page."), { status: 404, code: "not_found" });
    const ix = cleanIndex(index);
    const x = await this.desk.review(page, await this._figures(page, ix), { provider: String(provider || "").slice(0, 20), model: String(model || "").slice(0, 120) });
    const rec = { page, index: ix, at: new Date(this.now()).toISOString(), review: x.data, by: { company: x.company, model: x.model, free: x.free, auto: false } };
    this._put(this._key(page, ix), rec);
    return { review: rec.review, by: rec.by, at: rec.at, current: true };
  }
}

module.exports = { PageReview, PAGES };
