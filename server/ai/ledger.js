"use strict";
// What the AI used, day by day, kept for good (1 Jan 2027, the owner: "total AI used on daily basis … for which stock's desk how
// much, which model, how much in TradeAI … how much $ spent daily … save these records to database as well").
//
//   - ONE RECORD A DAY ("ai_usage", IST): the day's total and the same figures by place (Desk AI, TradeAI, …), by stock, by model and
//     by hour. ONE RECORD A PAID REQUEST ("ai_requests"), kept for 60 days: the detail behind the newest days.
//   - FED BY THE ENGINE (engine.js) as each request ends, so nothing that reaches a model is left out, failed answers included.
//   - THE MONEY IS AN ESTIMATE from the price list (prices.js); `assumed` is the part whose model has no price on file.
//   - Tokens, models, places and stock names only. Never a question, an answer, a position, an amount or who asked.
//
// No timers and no broker.

const { providerOf, isFree } = require("./providers");
const { countedCost } = require("./prices");
const { istDate, num } = require("../figures");

const DAYS = "ai_usage";
const REQUESTS = "ai_requests";
const KEEP_REQUEST_DAYS = 60;
const SHOW_REQUESTS = 120;
const DAY_MS = 86400000;
const IST_MS = 5.5 * 3600000;

/** The places, in eight groups: a chart's colours, always the same group in the same colour. */
const GROUPS = [
  { id: "desk", name: "Desk AI" },
  { id: "tradeai", name: "TradeAI" },
  { id: "research", name: "Research and ideas" },
  { id: "news", name: "News and the world" },
  { id: "position", name: "Positions and orders" },
  { id: "review", name: "Reviews and journal" },
  { id: "learning", name: "Learning and other" },
  { id: "kundali", name: "Kundali and names" },
];
/** @type {Record<string, string>} */ const GROUP_OF = {
  copilot: "desk", tradeai: "tradeai",
  strategist: "research", decision: "research", research: "research", "stock-research": "research", "ensemble-live": "research", "ensemble-research": "research", tradedecision: "research", picks: "research", scanner: "research", evidence: "research", indices: "research", robot: "research",
  news: "news", desknews: "news", world: "news", social: "news",
  coach: "position", exit: "position", "exit-levels": "position", chattrade: "position", whatsapp: "position",
  review: "review", dayreview: "review", debrief: "review", retro: "review", learn: "review",
};
const groupOf = (/** @type {string} */ f) => GROUP_OF[f] || (/^(kundali|naam|numerology)/.test(f) ? "kundali" : /^review-/.test(f) ? "review" : "learning");

const r6 = (/** @type {number} */ x) => Math.round(x * 1e6) / 1e6;
const n0 = (/** @type {unknown} */ x) => (num(x) && x > 0 ? x : 0);
/** @returns {Cell} */
const cell = () => ({ calls: 0, ok: 0, failed: 0, input: 0, output: 0, cache: 0, searches: 0, usd: 0, assumed: 0, free: 0 });
const KEYS = /** @type {(keyof Cell)[]} */ (Object.keys(cell()));
/** Add one cell to another. */
const plus = (/** @type {Cell} */ a, /** @type {Partial<Cell> | undefined} */ b) => {
  for (const k of KEYS) a[k] = k === "usd" || k === "assumed" ? r6(a[k] + n0(b && b[k])) : a[k] + n0(b && b[k]);
  return a;
};
const into = (/** @type {Record<string, any>} */ box, /** @type {string} */ key, /** @type {Partial<Cell>} */ c) => {
  box[key] = plus(box[key] || cell(), c);
  return box[key];
};
/** A stock's name as the exchange writes it, or "" */
const stockOf = (/** @type {unknown} */ s) => {
  const t = String(s || "").trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9&.-]{0,24}$/.test(t) ? t : "";
};
/** A company's usage, in this ledger's words. */
const usageOf = (/** @type {Usage | undefined} */ u) => ({
  input: n0(u && (u.inputTokens || u.input_tokens || u.prompt_tokens)),
  output: n0(u && (u.outputTokens || u.output_tokens || u.completion_tokens)),
  cacheRead: n0(u && u.cacheReadTokens),
  cacheWrite: n0(u && u.cacheWriteTokens),
  searches: n0(u && u.searches),
});
const dayBefore = (/** @type {string} */ date, /** @type {number} */ n) => new Date(Date.parse(`${date}T00:00:00Z`) - n * DAY_MS).toISOString().slice(0, 10);
const isDate = (/** @type {unknown} */ s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(`${s}T00:00:00Z`));

class Ledger {
  /** @param {{ docs?: Docs | null, now?: () => number, nameOf?: (feature: string) => string, modelName?: (provider: string, model: string) => string, trading?: (feature: string) => boolean }} o */
  constructor({ docs = null, now = Date.now, nameOf = (f) => f, modelName = (_, m) => m, trading = () => true }) {
    this.docs = docs && typeof docs.items === "function" && typeof docs.putItems === "function" ? docs : null;
    this.now = now;
    this.nameOf = nameOf;
    this.modelName = modelName;
    this.trading = trading;
    this.seq = 0;
    this.pruned = "";
    /** @type {Map<string, Day>} */ this.mem = new Map();
    if (this.docs) for (const d of /** @type {Day[]} */ (this.docs.items(DAYS))) if (d && isDate(d.id)) this.mem.set(d.id, JSON.parse(JSON.stringify(d)));
  }

  /** @returns {Day} */
  _day(/** @type {string} */ date) {
    const have = this.mem.get(date);
    if (have) return have;
    /** @type {Day} */ const d = { id: date, total: cell(), trading: 0, saved: 0, places: {}, stocks: {}, models: {}, hours: {} };
    this.mem.set(date, d);
    return d;
  }

  _save(/** @type {Day} */ d) {
    if (this.docs) this.docs.putItems(DAYS, [d]);
  }

  /** Put figures on a day, in every division of it. */
  _post(/** @type {Day} */ d, /** @type {Partial<Cell>} */ c, /** @type {{ feature: string, symbol?: string, model: string, provider: string, hour?: number | null }} */ at) {
    plus(d.total, c);
    if (this.trading(at.feature)) d.trading = r6(d.trading + n0(c.usd));
    into(d.places, at.feature, c);
    // a full stop or a dollar sign in a key is refused by some databases' tools: the model goes by "company|model" with its stops as they are, in a value
    const key = `${at.provider}|${at.model || at.provider}`.replace(/\./g, "_");
    into(d.models, key, c);
    d.models[key].provider = at.provider;
    d.models[key].model = at.model || at.provider;
    const sym = stockOf(at.symbol);
    if (sym) {
      const s = into(d.stocks, sym.replace(/\./g, "_"), c);
      s.symbol = sym;
      s.places = s.places || {};
      into(s.places, at.feature, c);
    }
    if (num(at.hour)) into(d.hours, String(at.hour), c);
  }

  /** One finished request. Never throws: the count must not fail an answer. */
  add(/** @type {{ feature: string, symbol?: string, model: string, provider: string, kind?: string, ok: boolean, usage?: Usage, ms?: number }} */ q) {
    try {
      const now = this.now();
      const date = istDate(now);
      const u = usageOf(q.usage);
      const free = isFree(q.provider);
      const cost = free || !q.usage ? { usd: 0, assumed: false } : countedCost({ provider: q.provider, model: q.model, usage: u });
      const usd = Number(cost.usd) || 0;
      const d = this._day(date);
      const c = { calls: 1, ok: q.ok ? 1 : 0, failed: q.ok ? 0 : 1, input: u.input, output: u.output, cache: u.cacheRead + u.cacheWrite, searches: u.searches, usd, assumed: cost.assumed ? usd : 0, free: free ? 1 : 0 };
      this._post(d, c, { ...q, hour: new Date(now + IST_MS).getUTCHours() });
      this._save(d);
      if (!free && this.docs) {
        this.docs.putItems(REQUESTS, [{ id: `${date}-${now.toString(36)}-${(++this.seq).toString(36)}`, at: new Date(now).toISOString(), feature: q.feature, symbol: stockOf(q.symbol), provider: q.provider, model: q.model, kind: q.kind || "ask", ok: q.ok, input: c.input, output: c.output, cache: c.cache, searches: c.searches, usd, assumed: cost.assumed, ms: Math.round(q.ms || 0) }]);
        if (this.pruned !== date) this._prune(date);
      }
    } catch (_) {
      /* a count that could not be kept never fails a request */
    }
  }

  /** An answer given again without being paid for again. */
  reused() {
    try {
      const d = this._day(istDate(this.now()));
      d.saved += 1;
      this._save(d);
    } catch (_) {
      /* as above */
    }
  }

  /** The requests older than the days kept, once a day. */
  _prune(/** @type {string} */ date) {
    this.pruned = date;
    const from = dayBefore(date, KEEP_REQUEST_DAYS);
    const old = /** @type {Req[]} */ (this.docs ? this.docs.items(REQUESTS) : []).filter((r) => String(r.id).slice(0, 10) < from).map((r) => r.id);
    if (old.length && this.docs && typeof this.docs.removeItems === "function") this.docs.removeItems(REQUESTS, old);
  }

  /**
   * The day this ledger began: what the engine's own board had already counted that day goes in once, so the first day is whole.
   * The board has no stocks; Desk AI's own readings have, so those are placed by stock and by the hour.
   * @param board  the engine's day: { date, by: { feature: { calls, ok, failed, input, output, models } }, paid }
   * @param reads  Desk AI's readings of that day: [{ at, symbol, usage }]
   */
  seed(/** @type {{ date?: string, by?: Record<string, any>, paid?: { usd: number } } | null} */ board, /** @type {{ at?: string, symbol?: string, usage?: Usage }[]} */ reads = []) {
    if (!board || !isDate(board.date) || this.mem.has(String(board.date))) return false;
    /** @type {{ c: Cell, at: { feature: string, symbol?: string, model: string, provider: string, hour?: number | null } }[]} */ const rows = [];
    for (const [feature, g] of Object.entries(board.by || {})) {
      // the dearest of the models it used: the board did not say which request went to which (as _recount in engine.js)
      const tried = Object.keys(g.models || {}).map((model) => ({ model, provider: /\//.test(model) ? "nvidia" : providerOf(model) ? model : /^claude/.test(model) ? "anthropic" : /^deepseek/.test(model) ? "deepseek" : /^gemini/.test(model) ? "gemini" : /^(kimi|moonshot)/.test(model) ? "moonshot" : "openai" }));
      const priced = tried.map((t) => ({ ...t, usd: Number(countedCost({ ...t, usage: { input: 1e6, output: 1e5 } }).usd) || 0 })).sort((a, b) => b.usd - a.usd)[0];
      if (!priced || !g.calls) continue;
      const rest = { calls: n0(g.calls), ok: n0(g.ok), failed: n0(g.failed), input: n0(g.input), output: n0(g.output) };
      const put = (/** @type {{ calls: number, ok: number, failed: number, input: number, output: number }} */ x, /** @type {string | undefined} */ symbol, /** @type {number | null} */ hour) => {
        const free = isFree(priced.provider);
        const c = countedCost({ provider: priced.provider, model: priced.model, usage: { input: x.input, output: x.output } });
        rows.push({ c: { ...cell(), ...x, usd: Number(c.usd) || 0, assumed: c.assumed ? Number(c.usd) || 0 : 0, free: free ? x.calls : 0 }, at: { feature, symbol, model: priced.model, provider: priced.provider, hour } });
      };
      if (feature === "copilot") {
        for (const r of reads) {
          const t = Date.parse(String(r.at || ""));
          const u = usageOf(r.usage);
          if (!Number.isFinite(t) || istDate(t) !== board.date || rest.calls < 1) continue;
          const x = { calls: 1, ok: 1, failed: 0, input: Math.min(u.input, rest.input), output: Math.min(u.output, rest.output) };
          for (const k of /** @type {const} */ (["calls", "ok", "input", "output"])) rest[k] = Math.max(0, rest[k] - x[k]);
          put(x, r.symbol, new Date(t + IST_MS).getUTCHours());
        }
      }
      if (rest.calls || rest.input || rest.output) put(rest, undefined, null);
    }
    if (!rows.length) return false;
    // the board's own sum of the money stands (it saw each request); these rows only divide it
    const sum = rows.filter((r) => this.trading(r.at.feature)).reduce((a, r) => a + r.c.usd, 0);
    const scale = board.paid && num(board.paid.usd) && sum > 0 ? board.paid.usd / sum : 1;
    const d = this._day(String(board.date));
    for (const r of rows) this._post(d, this.trading(r.at.feature) ? { ...r.c, usd: r6(r.c.usd * scale), assumed: r6(r.c.assumed * scale) } : r.c, r.at);
    d.seeded = true;
    this._save(d);
    return true;
  }

  /**
   * The AI page's report.
   * @param days  how many days back, today included   @param day  one day to divide instead of the whole time
   * @param full  the stocks and the single requests too (the owner only)
   */
  report({ days = 30, day = "", full = true, limit = null } = /** @type {{ days?: number, day?: string, full?: boolean, limit?: number | null }} */ ({})) {
    const today = istDate(this.now());
    const span = Math.min(366, Math.max(1, Math.round(Number(days)) || 30));
    const from = dayBefore(today, span - 1);
    const all = [...this.mem.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
    const between = (/** @type {string} */ a, /** @type {string} */ b) => all.filter((d) => d.id >= a && d.id <= b);
    const sum = (/** @type {Day[]} */ list) => list.reduce((c, d) => plus(c, d.total), cell());
    const inside = between(from, today);
    const one = isDate(day) && day >= from && day <= today ? day : "";
    const chosen = one ? inside.filter((d) => d.id === one) : inside;
    /** @type {Record<string, any>} */ const places = {};
    /** @type {Record<string, any>} */ const stocks = {};
    /** @type {Record<string, any>} */ const models = {};
    /** @type {Record<string, any>} */ const hours = {};
    for (const d of chosen) {
      for (const [k, c] of Object.entries(d.places)) into(places, k, c);
      for (const [k, c] of Object.entries(d.models)) Object.assign(into(models, k, c), { provider: c.provider, model: c.model });
      for (const [k, c] of Object.entries(d.hours)) into(hours, k, c);
      for (const [k, c] of Object.entries(d.stocks)) {
        const s = into(stocks, k, c);
        s.symbol = c.symbol;
        s.places = s.places || {};
        for (const [f, x] of Object.entries(c.places || {})) into(s.places, f, /** @type {Cell} */ (x));
      }
    }
    const dear = (/** @type {Cell} */ a, /** @type {Cell} */ b) => b.usd - a.usd || b.input + b.output - a.input - a.output;
    const named = (/** @type {[string, any]} */ [id, c]) => ({ ...c, id, name: this.nameOf(id), group: groupOf(id), trading: this.trading(id) });
    const byGroup = (/** @type {Record<string, Cell>} */ box) => {
      /** @type {Record<string, { usd: number, tokens: number, calls: number }>} */ const out = {};
      for (const [f, c] of Object.entries(box)) {
        const g = (out[groupOf(f)] = out[groupOf(f)] || { usd: 0, tokens: 0, calls: 0 });
        g.usd = r6(g.usd + c.usd);
        g.tokens += c.input + c.output + c.cache;
        g.calls += c.calls;
      }
      return out;
    };
    const had = new Map(inside.map((d) => [d.id, d]));
    const first = all.length ? all[0].id : today;
    const line = Array.from({ length: span }, (_, i) => dayBefore(today, span - 1 - i))
      .filter((date, i) => date >= first || i >= span - 7) // no row of empty days before the record began, past a week
      .map((date) => {
        const d = had.get(date);
        return d ? { date, ...d.total, trading: d.trading, saved: d.saved, groups: byGroup(d.places), seeded: Boolean(d.seeded) } : { date, ...cell(), trading: 0, saved: 0, groups: {}, seeded: false };
      });
    const now = had.get(today);
    const used = inside.filter((d) => d.total.calls > 0);
    const requests = full && this.docs ? /** @type {Req[]} */ (this.docs.items(REQUESTS)).filter((r) => (one ? istDate(Date.parse(r.at)) === one : istDate(Date.parse(r.at)) >= from)).sort((a, b) => (a.at < b.at ? 1 : -1)) : [];
    return {
      at: new Date(this.now()).toISOString(),
      today: { date: today, ...(now ? now.total : cell()), trading: now ? now.trading : 0, saved: now ? now.saved : 0, limit },
      from, to: today, days: span, day: one, since: first,
      total: sum(inside),
      activeDays: used.length,
      before: first < from ? sum(between(dayBefore(from, span), dayBefore(from, 1))) : null,
      month: sum(all.filter((d) => d.id.slice(0, 7) === today.slice(0, 7))),
      chosen: sum(chosen),
      line,
      groups: GROUPS,
      places: Object.entries(places).map(named).sort(dear),
      models: Object.values(models).map((m) => ({ ...m, name: this.modelName(m.provider, m.model), company: (providerOf(m.provider) || { name: m.provider }).name, isFree: isFree(m.provider) })).sort(dear),
      hours: Array.from({ length: 24 }, (_, h) => ({ hour: h, usd: 0, calls: 0, input: 0, output: 0, cache: 0, ...(hours[h] || {}) })),
      stocks: full ? Object.values(stocks).sort(dear).map((s) => ({ ...s, groups: byGroup(s.places), places: Object.entries(s.places).map(named).sort(dear) })) : null,
      requests: full ? requests.slice(0, SHOW_REQUESTS).map((r) => ({ ...r, name: this.nameOf(r.feature), modelName: this.modelName(r.provider, r.model), group: groupOf(r.feature), company: (providerOf(r.provider) || { name: r.provider }).name })) : null,
      requestCount: requests.length,
    };
  }
}

module.exports = { Ledger, GROUPS, groupOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./client").Usage} Usage */
/** calls; tokens in, out and through the company's cache; searches; $ estimated, and the part of it without a price on file; free: calls to a free model
 * @typedef {{ calls: number, ok: number, failed: number, input: number, output: number, cache: number, searches: number, usd: number, assumed: number, free: number }} Cell */
/** One IST day. @typedef {{ id: string, total: Cell, trading: number, saved: number, seeded?: boolean, places: Record<string, Cell>, stocks: Record<string, any>, models: Record<string, any>, hours: Record<string, Cell> }} Day */
/** @typedef {{ id: string, at: string, feature: string, symbol: string, provider: string, model: string, kind: string, ok: boolean, input: number, output: number, cache: number, searches: number, usd: number, assumed: boolean, ms: number }} Req */
/** The store, as this file uses it. @typedef {{ items: (name: string) => any[], putItems: (name: string, list: any[]) => void, removeItems?: (name: string, ids: string[]) => void }} Docs */
