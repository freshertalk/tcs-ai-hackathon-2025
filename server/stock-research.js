"use strict";
// The Research page's one-stock view (28 Nov 2026): the stock's event days and the AI analyst's reading of the desk's research
// dossier. The dossier itself (server/dossier.js) and the trader's record on the stock (analysis/retro-days.js) are read
// through what is handed in. A free reading (NVIDIA) is started by itself once per stock and session phase; a paid one only
// on a press. No order, no timer.

const crypto = require("node:crypto");
const { StockDesk } = require("./ai/stockdesk");

const DOC = "research/stock-ai";
const KEEP = 80;
const RETRY_MS = 30 * 60000;
const IST = 5.5 * 3600000;
const DAY = 86400000;

const { istDate } = require("./figures");
/** The session phase a reading belongs to: before the open, during, after the close (a new reading is due at each). */
function phaseOf(/** @type {number} */ ms) {
  const d = new Date(ms + IST);
  const m = d.getUTCHours() * 60 + d.getUTCMinutes();
  return m < 555 ? "pre" : m < 930 ? "open" : "post";
}

/** The stock's event days in a window: its own (results, …) and the exchange's expiries. */
function stockEvents(/** @type {{ symbol: string, expiries?: Expiry[], custom?: CustomRow[], today: string, days?: number, back?: number }} */ { symbol, expiries = [], custom = [], today, days = 30, back = 0 }) {
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - back * DAY).toISOString().slice(0, 10);
  const to = new Date(Date.parse(`${today}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
  /** @type {Shape[]} */ const out = [];
  /** @type {Set<string>} */ const seen = new Set();
  for (const x of expiries) {
    if (!x || !x.date || x.date < from || x.date > to) continue;
    const kind = x.kind === "monthly" ? "monthly" : "weekly";
    const k = `${x.date}|${kind}|${x.exchange || ""}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ date: x.date, kind, label: `${x.exchange ? `${x.exchange} ` : ""}${kind} expiry`, daysAway: Math.round((Date.parse(`${x.date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY) });
  }
  for (const c of custom) {
    if (!c || !c.date || c.date < from || c.date > to) continue;
    const syms = Array.isArray(c.symbols) ? c.symbols : [];
    if (syms.length && !syms.includes(symbol)) continue; // a stock's own event only for that stock; a market-wide one for all
    out.push({ date: c.date, kind: c.kind === "results" ? "results" : "yours", label: `${c.title || "Event"}${c.time ? ` · ${c.time}` : ""}`, daysAway: Math.round((Date.parse(`${c.date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY), impact: c.impact || null });
  }
  return out.sort((/** @type {Shape} */ a, /** @type {Shape} */ b) => (a.date < b.date ? -1 : 1));
}

// 3 Dec 2026 (safety review): the free review is open to every member, but only a superadmin may choose a paid company. The
// page showed the paid choices to everyone and the route trusted whatever the browser sent.
const freeOnly = (/** @type {Choices} */ choices) => ({ ...choices, companies: (choices.companies || []).filter((c) => c.free) });
function mayChoose(/** @type {Choices} */ choices, /** @type {string} */ provider, /** @type {boolean} */ isOwner) {
  if (!provider || isOwner) return;
  const c = (choices.companies || []).find((x) => x.id === provider);
  if (!(c && c.free)) throw Object.assign(new Error("Only a superadmin can choose a paid AI model. The free review is open to you."), { status: 403, code: "forbidden" });
}

class StockResearch {
  constructor(/** @type {ConstructorArgs} */ { docs, ai, dossier, events, history = null, now = () => Date.now(), log = console }) {
    this.docs = docs;
    this.desk = new StockDesk({ ai });
    this.dossier = dossier;
    this.events = events;
    this.history = history;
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

  _events(/** @type {string} */ symbol) {
    /** @type {{ expiries: Expiry[], custom: CustomRow[] }} */ let ev = { expiries: [], custom: [] };
    try {
      ev = (this.events && this.events()) || ev;
    } catch (_) {
      /* the page shows the stock without its events */
    }
    return stockEvents({ symbol, ...ev, today: istDate(this.now()), days: 30, back: 0 });
  }

  _history(/** @type {string} */ symbol) {
    try {
      return this.history ? this.history(symbol) : null;
    } catch (_) {
      return null;
    }
  }

  /** A stored reading as this reader may see it: what it says of the owner's own record is the owner's alone (31 Dec 2026). */
  _seen(/** @type {{ summary: string, yourRecord?: string }} */ review, /** @type {boolean} */ isOwner) {
    return review && !isOwner ? { ...review, yourRecord: "" } : review;
  }

  /** What the AI reads: the dossier, the stock's events, and your record on it (counts only, no account figures). */
  async _figures(/** @type {string} */ symbol) {
    const dossier = await this.dossier(symbol);
    const h = this._history(symbol);
    return {
      dossier,
      events: this._events(symbol),
      // 31 Dec 2026: counts only, as this says: the totals' net and best result in rupees went along, to the free company too
      yourRecord: h ? { totals: { trades: h.totals.trades, wins: h.totals.wins, capturePct: h.totals.capture, repeats: h.totals.repeats }, habits: h.habits, outcomes: h.outcomes.map((/** @type {Shape2} */ o) => ({ outcome: o.name, trades: o.count })) } : null,
    };
  }

  /**
   * The stock's events, your record and the AI's reading. Without a reading for this stock and session phase, a free one is
   * started by itself when NVIDIA's key is saved (never a paid one).
   */
  view(/** @type {string} */ symbol, /** @type {{ isOwner?: boolean }} */ { isOwner = false } = {}) {
    const key = `${symbol}|${istDate(this.now())}|${phaseOf(this.now())}`;
    const have = this._doc().items[key] || null;
    const last = have && have.review ? have : Object.values(this._doc().items).filter((x) => x.symbol === symbol && x.review).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] || null;
    const choices = this.desk.choices();
    const tried = have && !have.review && have.error && Date.parse(have.at) > this.now() - RETRY_MS;
    if (!(have && have.review) && !tried && choices.free && !this.busy.has(key)) {
      this.busy.add(key);
      this._figures(symbol)
        .then((f) => this.desk.review(f))
        .then((x) => this._put(key, { symbol, at: new Date(this.now()).toISOString(), review: x.data, by: { company: x.company, model: x.model, free: x.free, auto: true, id: x.by } }))
        .catch((err) => this._put(key, { symbol, at: new Date(this.now()).toISOString(), error: err && err.message ? err.message : "The free AI could not answer." }))
        .finally(() => this.busy.delete(key));
    }
    return {
      symbol,
      events: this._events(symbol),
      history: isOwner ? this._history(symbol) : null,
      ai: {
        review: last ? this._seen(last.review, isOwner) : null,
        by: last ? last.by : null,
        at: last ? last.at : null,
        track: last ? this.desk.track(last.by && last.by.id) : null, // what its opinions were worth after costs (30 Dec 2026)
        current: Boolean(have && have.review),
        running: this.busy.has(key),
        error: have && !have.review ? have.error || null : null,
        choices: isOwner ? choices : freeOnly(choices),
      },
    };
  }

  /** A reading on request (a press): NVIDIA's free models by default, or (a superadmin only) the company and model chosen. */
  async analyse(/** @type {string} */ symbol, /** @type {{ provider?: string, model?: string, isOwner?: boolean }} */ { provider = "", model = "", isOwner = false } = {}) {
    mayChoose(this.desk.choices(), String(provider || "").slice(0, 20), isOwner);
    const key = `${symbol}|${istDate(this.now())}|${phaseOf(this.now())}`;
    const x = await this.desk.review(await this._figures(symbol), { provider: String(provider || "").slice(0, 20), model: String(model || "").slice(0, 120) });
    const rec = { symbol, at: new Date(this.now()).toISOString(), review: x.data, by: { company: x.company, model: x.model, free: x.free, auto: false, id: x.by } };
    this._put(key, rec);
    return { review: this._seen(rec.review, isOwner), by: rec.by, at: rec.at, current: true };
  }
}

module.exports = { StockResearch, stockEvents, phaseOf, sig: (/** @type {unknown} */ x) => crypto.createHash("sha1").update(JSON.stringify(x)).digest("hex").slice(0, 12) };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./ai/service").AiService>} AiService */
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<StockResearch["_figures"]>>>["yourRecord"]>} FiguresYourRecord */
/** @typedef {NonNullable<Awaited<ReturnType<StockResearch["_figures"]>>>} FiguresOut */
/** @typedef {{ name?: string, date: string, kind: string, index?: boolean, exchange?: string, status?: string, what?: string }} Expiry */
/** @typedef {{ date: string, kind: string, title: string, symbols?: string[], time?: string, impact?: string | null }} CustomRow */
/** @typedef {{ date: string, kind: string, label: string, daysAway: number, impact?: string | null }} Shape */
/** @typedef {ReturnType<InstanceType<typeof StockDesk>["choices"]>} Choices */
/** @typedef {{ totals: { trades: number, wins: number, capture: number | null, repeats: number }, habits: unknown, outcomes: Shape2[] }} History  your record on one stock */
/** @typedef {{ docs: FileDocs, ai: AiService, dossier: (symbol: string) => unknown, events: () => { expiries: Expiry[], custom: CustomRow[] } | null, history?: ((symbol: string) => History | null) | null, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ symbol: string, at: string, review?: { summary: string, yourRecord?: string }, by?: By, error?: string }} Value */
/** @typedef {{ company: string, model: string, free: boolean, auto: boolean, id: string }} By */
/** @typedef {{ id: string, name: string, tone: string, count: number, net: number }} Shape2 */
