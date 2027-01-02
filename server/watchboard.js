"use strict";
// The Watchlist page's figures (29 Nov 2026): for every stock on the open watchlist — its name, Zerodha's quote, the daily
// reading (the desk's own technical score, RSI, 52-week range), NSE's delivery figures and the near future's open interest.
// Reads only. Nothing is invented: a figure that cannot be read is null and the page shows a dash.
//
// GROUPS (29 Nov 2026): the page shows your own lists and NSE's indices as tabs. An index group's first row is the index itself,
// then its members. Every member is quoted; the daily reading, delivery and open interest are worked out for the rows on screen
// only (a group can hold 500), and a year of history is read a few stocks at a time in the background.
//
// The daily reading is kept 60 seconds a stock (it walks years of candles); the quote and the open interest are read each time
// (the quote is shared for 2.5 s inside the market service, the futures here for 3 s). Prices on the page move tick by tick on
// the live stream; this feed brings what the stream does not carry.

const { summarize, withToday } = require("./market/analyze");
const { indicesView, INDEX_LIST } = require("./watchindices");

const SLOW_MS = 60000;
const FUT_MS = 3000;
const RETRY_MS = 60000; // a history that could not be read (or was an old copy) is asked for again
const PAGE = 50;
const WAIT_MS = 2500;
const WAIT_AGAIN_MS = 300; // 1 Jan 2027: while a long list fills, only its first look waits; the next ones give what is there (every one took 3.6 s)
const LIVE_RETRY_MS = 20000; // a live call that could not be read, and had none before it, is asked for again after this, not on every look
const DOC = "market/watchgroups.json";
const IST = 5.5 * 3600000;
const SYMBOL_RE = /^[A-Z0-9][A-Z0-9&._ -]{0,24}$/;
// 11 Dec 2026: the Desk's live intraday call per stock on screen. Each refresh reads the Desk's own verdict (two short
// Zerodha reads), one stock at a time, at most every minute — slower for a long list, so the list costs about one
// stock every 4 seconds whatever its length.
const LIVE_MS = 60000;
const CALL_LATE_MS = 2 * 60000; // a call this much past its next reading is not shown any more
const LIVE_EACH_MS = 4000;
const LIVE_MAX = 60;
// the index tabs, in the owner's order; each is named in full, as NSE writes it ("NIFTY BANK", never "Bank")
const INDEX_TABS = [
  "nifty50", "niftynext50", "niftybank", "niftyfinance", "nifty100",
  "nifty200", "nifty500", "niftymidcap50", "niftyit", "niftyfmcg",
  "niftymetal", "niftypsubank", "niftyprivatebank", "niftyauto",
  "niftypharma", "niftyhealthcare", "niftyenergy", "niftyoilgas",
  "niftyrealty", "niftymedia", "niftyconsumerdurables",
  "niftymidcapselect", "niftymidcap100", "niftymidcap150",
  "niftysmallcap100", "niftysmallcap250",
];
// the day's movers in the NIFTY 100 (3 Dec 2026): ranked on every read by the change from yesterday's close
/** @type {Record<string, { name: string, dir: number }>} */ const MOVERS = { gainers: { name: "Top Gainers", dir: 1 }, losers: { name: "Top Losers", dir: -1 } };
const MOVERS_FROM = "nifty100";
const MOVERS_N = 20;
const changeOf = (/** @type {Shape | null} */ q) => (q && num(q.last) && num(q.prevClose) && q.prevClose > 0 ? q.last / q.prevClose - 1 : null);
/**
 * 11 Dec 2026 (the owner: "redesign … for day trading activity"): the prices to act on, from the Desk's own live call, so the
 * Watchlist can show them without opening each stock: the plan when a trade is in play (entry, stop, first target), else the
 * two triggers (long only above, short only below), and the tape's VWAP and 5-minute RSI. Nothing is worked out here.
 */
function actOn(/** @type {Shape2} */ d) {
  /** @type {Record<string, unknown>} */ const out = {};
  const p = d.plan;
  if (p && num(p.entry) && num(p.stop)) {
    const t = Array.isArray(p.targets) && p.targets.length ? p.targets[0] : null;
    out.plan = { side: p.side === "short" ? "short" : "long", entry: p.entry, stop: p.stop, riskPct: num(p.riskPct) ? p.riskPct : null, target: t && num(t.price) ? t.price : null, targetLabel: t && t.label ? String(t.label) : "" };
  }
  const g = d.triggers;
  // 29 Dec 2026: the two triggers are an offer only while a new trade may be started; before 9:30 AM and after 2:45 PM the row says so
  const shut = d.session && d.session.entries === false;
  if (shut) out.shut = d.session?.phase === "opening" ? "range sets at 9:30 AM" : d.session?.phase === "squareoff" ? "square-off window" : "after 2:45 PM";
  else if (g && g.shut) out.shut = g.shut === "quiet" ? "moves too little in a day" : "too little of the day is left";
  else if (g && num(g.long) && num(g.short)) out.triggers = { long: g.long, short: g.short };
  /** @type {Partial<NonNullable<typeof d.movement>>} */ const m = d.movement || {};
  if (num(m.vwap)) out.vwap = m.vwap;
  if (num(m.rsi5)) out.rsi5 = Math.round(m.rsi5);
  if (num(m.m15Pct)) out.m15Pct = m.m15Pct;
  return out;
}
/**
 * What a row shows of a live call (market.verdict → day).
 * @returns {Shape2}
 */
function liveOut(/** @type {Shape2} */ d, /** @type {number} */ now) {
  return d && d.available
    ? { available: true, state: d.state, side: d.side, headline: d.headline, stand: d.stand || null, score: num(d.score) ? d.score : null, threshold: num(d.threshold) ? d.threshold : null, ...actOn(d), at: new Date(now).toISOString() }
    : { available: false, reason: (d && d.reason) || "No live call now.", at: new Date(now).toISOString() };
}
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const { num, r2 } = require("./figures");

/** { symbol: last traded price } from a map of quotes (for carrying the Desk's kept forecasts onto the price now). */
function lastOf(/** @type {AllQuotesOut | QuotesQuotes} */ quotes) {
  /** @type {Record<string, number>} */ const out = {};
  for (const [s, q] of Object.entries(quotes || {})) if (q && typeof q.last === "number" && Number.isFinite(q.last) && q.last > 0) out[s] = q.last;
  return out;
}

class WatchBoard {
  constructor(/** @type {ConstructorArgs} */ { market, delivery = null, docs = null, now = () => Date.now(), casts = null }) {
    this.market = market;
    this.casts = casts; // () => { rows: [{ symbol, available, asOf, h5, h15 }] } — the Desk's 5- and 15-minute forecasts
    this.delivery = delivery;
    this.docs = docs;
    this.now = now;
    /** @type {Map<string, { at: number, key: string, out: Out }>} */ this._slow = new Map();
    /** @type {Map<string, { day: string, candles: DayBar[], until: number }>} */ this._candles = new Map(); // symbol → { day, candles }
    /** @type {Map<string, Promise<void>>} */ this._queue = new Map(); // symbol → the promise reading its history
    this._chain = Promise.resolve();
    /** @type {{ key: string, at: number, out: Record<string, FutureRow> } | null} */ this._fut = null;
    /** @type {{ key: string, at: number, out: Record<string, Shape> } | null} */ this._quotes = null;
    /** @type {Map<string, Live>} */ this._live = new Map(); // symbol → { at, out } — the Desk's live call
    /** @type {Map<string, Promise<void>>} */ this._liveBusy = new Map();
    this._liveChain = Promise.resolve();
    /** @type {Map<string, number>} */ this._looked = new Map(); // a list, and when it was last shown
  }

  /** How long this look at a list waits for what is still being read: the first one a while, those that follow it hardly. */
  _patience(/** @type {string} */ key) {
    const now = this.now();
    const again = now - (this._looked.get(key) ?? -Infinity) < 60000;
    if (this._looked.size > 50) this._looked.clear();
    this._looked.set(key, now);
    return again ? WAIT_AGAIN_MS : WAIT_MS;
  }

  /**
   * The Desk's live intraday call for a stock (market.verdict → day), kept and refreshed in the background. Only for a
   * stock that has traded today (its quote's last trade is dated today), so nothing is asked before the open, at the
   * weekend or on a holiday. Returns { kept, job }: what is known now and the refresh, if one was started.
   */
  _liveCall(/** @type {string} */ symbol, /** @type {Shape | null} */ quote, /** @type {number} */ count) {
    const hit = this._live.get(symbol);
    const now = this.now();
    const today = new Date(now + IST).toISOString().slice(0, 10);
    const traded = quote && String(quote.time || "").slice(0, 10) === today;
    if (!traded || typeof this.market.verdict !== "function" || this.market.mode() !== "kite") return { kept: hit && hit.day === today ? hit.out : null, job: null };
    const every = hit && !hit.out ? LIVE_RETRY_MS : Math.max(LIVE_MS, count * LIVE_EACH_MS);
    if (hit && hit.day === today && now - hit.at < every) return { kept: hit.out, job: null };
    if (this._liveBusy.has(symbol)) return { kept: hit && hit.day === today ? hit.out : null, job: this._liveBusy.get(symbol) };
    const job = (this._liveChain = this._liveChain.then(async () => {
      try {
        const v = await this.market.verdict(symbol);
        const d = v && v.available !== false && v.day ? v.day : null;
        const out = liveOut(d, this.now());
        if (this._live.size > 700) this._live.clear();
        this._live.set(symbol, { at: this.now(), day: today, out, every });
      } catch (_) {
        // the last call stays shown; it is tried again on the next refresh
        this._live.set(symbol, hit && hit.day === today ? { ...hit, at: this.now() } : { at: this.now(), day: today, out: null });
      } finally {
        this._liveBusy.delete(symbol);
      }
    }));
    this._liveBusy.set(symbol, job);
    return { kept: hit && hit.day === today ? hit.out : null, job };
  }

  _saved() {
    const d = this.docs ? this.docs.read(DOC, null) : null;
    return { tabs: d && Array.isArray(d.tabs) ? d.tabs : [], orders: d && d.orders && typeof d.orders === "object" ? d.orders : {} };
  }

  /** @returns {{ lists: ListsList[], active?: string, max?: number }} */
  _own() {
    if (this.market.mode() !== "kite" || typeof this.market.lists !== "function") return { lists: [], active: "" };
    return this.market.lists();
  }

  /** Every tab, in your order: your own lists first, then the indices, until you drag them elsewhere. */
  groups() {
    const own = this._own();
    const lists = this.market.indexList;
    const all = [
      ...own.lists.map((l) => ({ id: `list:${l.id}`, name: l.name, kind: "own", count: l.count, active: l.id === own.active, symbols: l.symbols })),
      ...(lists ? INDEX_TABS.filter((id) => lists.has(id)).map((id) => ({ id, name: /** @type {IxMeta} */ (lists.meta(id)).name, kind: "index", index: /** @type {IxMeta} */ (lists.meta(id)).name, count: lists.list(id).length })) : []),
    ];
    const rank = new Map(this._saved().tabs.map((/** @type {string} */ id, /** @type {number} */ i) => [id, i]));
    // the market's gauges as a group of their own: first until you drag it elsewhere
    if (this.market.mode() === "kite") all.unshift({ id: "indices", name: "Indices", kind: "indices", index: "Indices, India VIX, GIFT NIFTY, the dollar, crude, gold and silver", count: INDEX_LIST.length });
    const ordered = all.map((g, i) => ({ g, r: rank.has(g.id) ? rank.get(g.id) : g.id === "indices" ? -1 : 1000 + i })).sort((a, b) => a.r - b.r).map((x) => x.g);
    // Top Gainers and Top Losers stand just after Indices until you drag them elsewhere
    if (this.market.mode() === "kite" && lists && lists.has(MOVERS_FROM)) {
      const movers = Object.entries(MOVERS).map(([id, m]) => ({ id, name: m.name, kind: "movers", index: `${m.name} of the NIFTY 100`, count: MOVERS_N }));
      for (const [i, g] of movers.entries()) {
        const at = rank.has(g.id) ? ordered.findIndex((x) => rank.has(x.id) && rank.get(x.id) > rank.get(g.id)) : ordered.findIndex((x) => x.id === "indices") + 1 + i;
        ordered.splice(at < 0 ? ordered.length : at, 0, g);
      }
    }
    return { groups: ordered, max: own.max || 0 };
  }

  /** Save the order of the tabs, or of the stocks inside one group. */
  arrange(/** @type {{ tabs?: unknown, group?: string, order?: unknown }} */ { tabs, group, order } = {}) {
    if (!this.docs) return this.groups();
    const cur = this._saved();
    const strings = (/** @type {unknown} */ list, /** @type {number} */ n) => [...new Set((Array.isArray(list) ? list : []).filter((x) => typeof x === "string" && x.length <= 60))].slice(0, n);
    if (Array.isArray(tabs)) cur.tabs = strings(tabs, 80);
    if (typeof group === "string" && Array.isArray(order)) {
      const known = this.groups().groups.some((g) => g.id === group);
      if (known) cur.orders[group] = strings(order, 600).filter((s) => SYMBOL_RE.test(s));
    }
    this.docs.write(DOC, cur);
    return this.groups();
  }

  /**
   * The group asked for: its stocks in your order, and the index itself for an index group.
   * @returns {GroupResult}
   */
  _group(/** @type {string} */ id) {
    const own = this._own();
    const lists = this.market.indexList;
    let symbols = this.market.watchlist();
    let meta = null;
    let listId = "";
    if (id.startsWith("list:")) {
      const l = own.lists.find((x) => `list:${x.id}` === id);
      if (l) {
        symbols = l.symbols;
        listId = l.id;
      }
    } else if (MOVERS[id] && lists && lists.has(MOVERS_FROM)) {
      return { id, symbols: lists.list(MOVERS_FROM), meta: lists.meta(MOVERS_FROM), listId: "", movers: MOVERS[id] };
    } else if (id && lists && lists.has(id)) {
      meta = lists.meta(id);
      symbols = lists.list(id);
    } else listId = /** @type {string} */ (own.active);
    // your dragged order for an index group (your own lists are saved in their own order)
    if (meta) {
      const rank = new Map((this._saved().orders[id] || []).map((/** @type {string} */ s, /** @type {number} */ i) => [s, i]));
      symbols = symbols.map((s, /** @type {number} */ i) => ({ s, r: rank.has(s) ? rank.get(s) : 1000 + i })).sort((a, b) => a.r - b.r).map((x) => x.s);
    }
    const key = meta ? id : listId ? `list:${listId}` : "";
    return { id: key, symbols, meta, listId };
  }

  /** Quotes for any number of stocks (Zerodha takes 400 at a time), shared for 3 seconds. */
  /** @returns {Promise<Record<string, Shape>>} */
  async _allQuotes(/** @type {string[]} */ symbols) {
    if (this.market.mode() !== "kite" || symbols.length <= 100) return symbols.length ? /** @type {Record<string, Shape>} */ ((await this.market.quotes(symbols)).quotes) : {};
    const now = this.now();
    const key = symbols.join(",");
    if (this._quotes && this._quotes.key === key && now - this._quotes.at < 3000) return this._quotes.out;
    /** @type {Record<string, Shape>} */ const out = {};
    for (let i = 0; i < symbols.length; i += 400) {
      const raw = await this.market._call((k) => k.quotes(symbols.slice(i, i + 400).map((s) => `NSE:${s}`)));
      for (const [k, v] of Object.entries(raw || {})) out[k.replace(/^NSE:/, "")] = /** @type {Shape} */ (/** @type {unknown} */ (v));
    }
    this._quotes = { key, at: now, out };
    return out;
  }

  /** A stock's history for today: kept, or read in the background, one after another (Zerodha allows 3 a second). */
  _history(/** @type {string} */ symbol, /** @type {number | null} */ token = null) {
    const day = new Date(this.now() + IST).toISOString().slice(0, 10);
    const hit = this._candles.get(symbol);
    // 30 Dec 2026: only a good read is kept for the day. A read that failed, or an old copy handed out because Zerodha was not
    // logged in yet (the page opened at 8:50, the login at 9:05), used to stand until the next day; it is tried again in a minute.
    if (hit && hit.day === day && !(hit.until && this.now() >= hit.until)) return Promise.resolve();
    if (this._queue.has(symbol)) return this._queue.get(symbol);
    const job = (this._chain = this._chain.then(async () => {
      try {
        // a futures contract is asked for by its own token; everything else by its symbol
        // 11 Dec 2026: a stock is scored on the Desk's own saved history (about ten years, daily()), not a 420-day read —
        // the 200-day averages, and so the score and its word, came out different from the Desk's. The short read stays
        // as the fallback when the saved history cannot be had.
        const lite = async () => (typeof this.market.historyLite === "function" ? this.market.historyLite(symbol) : (await this.market.daily(symbol)).candles);
        let candles;
        let old = false;
        if (token) {
          candles = (await this.market._call((k) => k.historical(token, "day", new Date(this.now() - 420 * 86400000), new Date(this.now())))).map((/** @type {import("./types/records").Stored} */ c) => ({ ...c, t: String(c.t).slice(0, 10) }));
        } else if (typeof this.market.daily === "function") {
          try {
            const d = await this.market.daily(symbol);
            old = Boolean(d && d.stale);
            candles = d && Array.isArray(d.candles) && d.candles.length ? d.candles : await lite();
          } catch (_) {
            candles = await lite();
          }
        } else {
          candles = await lite();
        }
        if (this._candles.size > 700) this._candles.clear();
        this._candles.set(symbol, { day, candles: candles || [], until: old || !(candles && candles.length) ? this.now() + RETRY_MS : 0 });
      } catch (_) {
        this._candles.set(symbol, { day, candles: hit ? hit.candles : [], until: this.now() + RETRY_MS });
      } finally {
        this._queue.delete(symbol);
      }
    }));
    this._queue.set(symbol, job);
    return job;
  }

  /** @returns {Promise<Map<string, string>>} */
  async _names() {
    try {
      return new Map(/** @type {Shape3[]} */ (/** @type {unknown} */ (await this.market.instruments())).map((/** @type {Shape3} */ x) => [x.s, x.n]));
    } catch (_) {
      return new Map();
    }
  }

  _daily(/** @type {string} */ symbol, /** @type {IndexScoredOut | null} */ index, /** @type {Shape | null} */ quote) {
    const hit = this._slow.get(symbol);
    const now = this.now();
    const kept = this._candles.get(symbol);
    // 11 Dec 2026 (the owner: "the score should be correct and similar"): the bar scored is the one the Desk scores this
    // minute (market.scoreQuote keeps one quote per stock per minute for every page), so the reading is worked out again when
    // that bar, the index's bar or the history changes, not on this page's own clock. A market without that rule (a test
    // double) keeps the old one: at most once a minute.
    const shared = typeof this.market.scoreQuote === "function";
    if (shared) quote = /** @type {Shape | null} */ (this.market.scoreQuote(symbol, /** @type {Parameters<MarketService["scoreQuote"]>[1]} */ (quote)));
    const ix = index && index.candles && index.candles.length ? index.candles[index.candles.length - 1] : null;
    // 2 Jan 2027: whether today's bar is still being made, as the Desk asks it: the volume is then the last whole session's
    const forming = Boolean(kept && quote && typeof this.market._inProgress === "function" && this.market._inProgress(/** @type {Parameters<MarketService["_inProgress"]>[0]} */ (/** @type {unknown} */ ({ source: this.market.mode(), candles: withToday(kept.candles, /** @type {Parameters<typeof withToday>[1]} */ (quote), new Date(now + IST).toISOString().slice(0, 10)) }))));
    const key = shared ? `${forming}|${kept ? `${kept.day}|${kept.candles.length}` : ""}|${quote ? `${quote.last}|${quote.high}|${quote.low}|${quote.volume}|${quote.time || ""}` : ""}|${ix ? `${ix.t}|${ix.c}` : ""}` : "";
    if (hit && (shared ? hit.key === key : now - hit.at < SLOW_MS)) return hit.out;
    if (!kept || !kept.candles.length) return null;
    // today's bar moves with the price — the same rule the Desk uses (market/analyze.js withToday), which also adds
    // today's bar when the history was read before the open
    const today = new Date(now + IST).toISOString().slice(0, 10);
    const c = /** @type {DayBar[]} */ (withToday(kept.candles, /** @type {Parameters<typeof withToday>[1]} */ (quote), today));
    const year = c.slice(-252);
    const before = c.slice(-21, -1).map((x) => x.v).filter(num);
    const s = summarize(c, { index, inProgress: forming });
    const out = {
      asOf: c.length ? String(c[c.length - 1].t).slice(0, 10) : null,
      lastClose: c.length ? c[c.length - 1].c : null,
      prevClose: c.length > 1 ? c[c.length - 2].c : null,
      high52: year.length ? r2(Math.max(.../** @type {number[]} */ (year.map((x) => x.h)))) : null,
      low52: year.length ? r2(Math.min(.../** @type {number[]} */ (year.map((x) => x.l)))) : null,
      avgVolume: before.length ? Math.round(before.reduce((a, b) => a + b, 0) / before.length) : null,
      score: s.enoughData ? s.score : null,
      label: s.enoughData ? s.label : null,
      rsi: s.enoughData ? r2(s.rsi14) : null,
      setups: s.enoughData ? s.triggered.map((/** @type {SummarizeTriggeredRow} */ t) => t.name) : [],
      warnings: s.enoughData ? s.bearishToday : [],
    };
    if (this._slow.size > 700) this._slow.clear();
    this._slow.set(symbol, { at: now, key, out });
    return out;
  }

  /**
   * The near-month future of each stock that has one: open interest now, and the contract's name.
   * @returns {Promise<Record<string, FutureRow>>}
   */
  async _futures(/** @type {string[]} */ symbols) {
    if (this.market.mode() !== "kite") return {};
    const now = this.now();
    const key = symbols.join(",");
    if (this._fut && this._fut.key === key && now - this._fut.at < FUT_MS) return this._fut.out;
    const today = new Date(now + 5.5 * 3600000).toISOString().slice(0, 10);
    /** @type {Map<string, Deriv>} */ const near = new Map();
    const wanted = new Set(symbols);
    for (const x of await this.market.derivatives()) {
      if (x.y !== "FUT" || x.e < today || !wanted.has(x.n)) continue;
      const cur = near.get(x.n);
      if (!cur || x.e < cur.e) near.set(x.n, x);
    }
    const list = [...near.values()];
    /** @type {Record<string, FutureRow>} */ const out = {};
    if (list.length) {
      const raw = await this.market._call((k) => k.quotes(list.map((x) => `NFO:${x.s}`)));
      for (const x of list) {
        const q = raw[`NFO:${x.s}`];
        if (q && num(q.oi)) out[x.n] = { oi: q.oi, oiHigh: num(q.oiHigh) ? q.oiHigh : null, oiLow: num(q.oiLow) ? q.oiLow : null, future: x.s, expiry: x.e };
      }
    }
    this._fut = { key, at: now, out };
    return out;
  }

  _delivery(/** @type {string} */ symbol) {
    if (!this.delivery || this.market.mode() !== "kite") return null;
    try {
      const d = this.delivery.forSymbol(symbol);
      if (!d || !d.available) return null;
      return { date: /** @type {NonNullable<typeof d.last>} */ (d.last).date, qty: /** @type {NonNullable<typeof d.last>} */ (d.last).delivQty, pct: /** @type {NonNullable<typeof d.last>} */ (d.last).delivPct, avgPct: d.avgDelivPct ?? null, word: d.reading ? d.reading.word : null };
    } catch (_) {
      return null;
    }
  }

  _build(/** @type {string} */ symbol, /** @type {TradeSetup | null} */ setup) {
    try {
      const t = setup && setup.forStock(symbol);
      const b = t && (t.live || t.prev);
      return b ? { kind: b.kind, oiChangePct: b.oiChangePct ?? null, live: Boolean(t.live) } : null;
    } catch (_) {
      return null;
    }
  }

  /** @returns {Promise<ViewResult>} */
  async view(/** @type {{ setup?: TradeSetup | null, group?: string, show?: unknown[] }} */ { setup = null, group = "", show = [] } = {}) {
    if (group === "indices") {
      const out = await indicesView(this, { order: this._saved().orders.indices || [], wait: WAIT_MS });
      return /** @type {ViewResult} */ (/** @type {unknown} */ ({ at: new Date(this.now()).toISOString(), mode: this.market.mode(), group: "indices", listId: "", index: null, ...out }));
    }
    const g = this._group(group);
    /** @type {Record<string, string>} */ const failed = {};
    const tried = /** @template T */ async (/** @type {string} */ part, /** @type {() => Promise<T>} */ read, /** @type {T} */ fallback) => {
      try {
        return await read();
      } catch (err) {
        failed[part] = (err && err.message) || "could not be read";
        return fallback;
      }
    };
    const names = await this._names();
    // the index itself, by the first of the names Zerodha may list it under
    const indexSymbol = g.meta && this.market.mode() === "kite" ? g.meta.kite.find((s) => !names.size || names.has(s)) || g.meta.kite[0] : "";
    const all = indexSymbol ? [indexSymbol, ...g.symbols] : [...g.symbols];
    const quotes = all.length ? await tried("quotes", () => this._allQuotes(all), {}) : {};
    if (g.movers) {
      // only stocks that actually moved that way, the biggest move first
      const dir = g.movers.dir;
      g.symbols = g.symbols
        .map((s) => ({ s, c: changeOf(quotes[s]) }))
        .filter((x) => x.c !== null && x.c * dir > 0)
        .sort((a, b) => (/** @type {number} */ (b.c) - /** @type {number} */ (a.c)) * dir)
        .slice(0, MOVERS_N)
        .map((x) => x.s);
      all.length = 0;
      all.push(...(indexSymbol ? [indexSymbol, ...g.symbols] : g.symbols));
    }
    const asked = new Set(show);
    const onScreen = asked.size ? g.symbols.filter((/** @type {string} */ s) => asked.has(s)) : g.symbols.slice(0, PAGE);
    const focus = indexSymbol ? [indexSymbol, ...onScreen] : onScreen;
    // 11 Dec 2026: the same benchmark the Desk scores against (the index with today's bar at its live value)
    const index = focus.length ? await tried("index", () => (typeof this.market.indexScored === "function" ? this.market.indexScored() : this.market.index()), null) : null;
    // the Desk's forecast for about 5 and 15 minutes ahead, for the stocks it follows (already worked out; nothing is asked)
    /** @type {Map<string, Cast>} */ const casts = new Map();
    if (this.casts) {
      try {
        // 15 Dec 2026: with the prices just read, so each kept forecast is carried onto the price traded now (server/bestcast.js)
        for (const c of this.casts(lastOf(quotes))?.rows || []) if (c && c.available) casts.set(c.symbol, { asOf: /** @type {string} */ (c.asOf), h5: c.h5 || null, h15: c.h15 || null });
      } catch (_) {
        /* the rows are shown without a forecast */
      }
    }
    /** @type {Record<string, LiveOutOut | null>} */ const liveNow = {};
    /** @type {Promise<unknown>[]} */ const liveJobs = [];
    for (const s of onScreen.slice(0, LIVE_MAX)) {
      if (s === indexSymbol) continue;
      const { kept, job } = this._liveCall(s, quotes[s] || null, Math.min(onScreen.length, LIVE_MAX));
      liveNow[s] = kept;
      if (job && !kept) liveJobs.push(job);
    }
    const reading = Promise.all([...focus.map((/** @type {string} */ s) => this._history(s)), ...liveJobs]);
    const wait = this._patience(`${g.id}|${focus.join()}`);
    // 31 Dec 2026: read together, not one after the other: the first look of the morning took 4.5 s
    const [futures] = await Promise.all([onScreen.length ? tried("openInterest", () => this._futures(onScreen), {}) : /** @type {Record<string, FutureRow>} */ ({}), Promise.race([reading, sleep(wait)])]);
    const focused = new Set(focus);
    const rows = all.map((symbol) => {
      const quote = quotes[symbol] || null;
      const isIndex = symbol === indexSymbol;
      /** @type {Row2} */ const row = { symbol, name: isIndex ? /** @type {IxMeta} */ (g.meta).name : names.get(symbol) || "", quote, isIndex, daily: null, delivery: null, future: null, build: null, pending: false };
      if (!focused.has(symbol)) return row;
      try {
        row.daily = this._daily(symbol, isIndex ? null : index, quote);
      } catch (_) {
        row.daily = null;
      }
      row.pending = !row.daily && this._queue.has(symbol);
      if (!isIndex) Object.assign(row, { delivery: this._delivery(symbol), future: futures[symbol] || null, build: this._build(symbol, setup) });
      if (!isIndex) {
        // 11 Dec 2026 (the owner: "the score should be correct and similar"): when the Desk (or anything else) has made a
        // newer live call for this stock than this page's own, that one is shown, so the two screens agree to the second
        row.live = this._liveShown(symbol, liveNow[symbol]);
        row.cast = casts.get(symbol) || null;
      }
      return row;
    });
    return { at: new Date(this.now()).toISOString(), mode: this.market.mode(), group: g.id, listId: g.listId, index: g.meta ? g.meta.name : null, rows, failed };
  }

  /**
   * The live call a row shows: this page's own, or a newer one the Desk (or anything else) has made for the stock today.
   * @returns {Shape2 | null}
   */
  _liveShown(/** @type {string} */ symbol, /** @type {LiveOutOut | null} */ fallback = null) {
    const today = new Date(this.now() + IST).toISOString().slice(0, 10);
    const kept = this._live.get(symbol);
    let live = (kept && kept.day === today ? kept.out : null) || fallback || null;
    const newer = typeof this.market.liveDay === "function" ? this.market.liveDay(symbol) : null;
    if (newer && newer.day && (!kept || !kept.out || newer.at > kept.at) && this.now() - newer.at < LIVE_MS && new Date(newer.at + IST).toISOString().slice(0, 10) === today) live = liveOut(newer.day, newer.at);
    // 29 Dec 2026: a call that could not be read again is not left standing with its entry, stop and target as if it were now's
    const age = live && live.available ? this.now() - Date.parse(/** @type {string} */ (live.at)) : 0;
    if (age > ((kept && kept.every) || LIVE_MS) + CALL_LATE_MS) return { available: false, reason: `The last live call is ${Math.floor(age / 60000)} minutes old and could not be read again.`, at: /** @type {Shape2} */ (live).at };
    return live && age > 0 ? { ...live, ageSec: Math.round(age / 1000) } : live; // 30 Dec 2026: a long list is read slowly, so a row says how old its call is
  }

  /**
   * 11 Dec 2026 (/vdesk's "Trading now"; the owner: "redesign /vdesk … best for day trading"): which of the stocks you follow
   * have a trade in play by the Desk's own live call, the strongest first, then those waiting on a side; and, while no live
   * call is running (before the open, after the close, a holiday), the strongest and the weakest daily readings for the
   * session ahead. These are the SAME calls and scores the Watchlist and the Desk show (one live call a stock, one daily
   * reading a minute, market/service.js): nothing new is worked out here, no AI is asked and no order can come from it.
   * A part that cannot be read is named in `failed`; the rest is still answered.
   * @returns {Promise<Empty>}
   */
  async inPlay(/** @type {{ limit?: number }} */ { limit = 6 } = {}) {
    const n = Math.max(1, Math.min(12, Math.round(Number(limit)) || 6));
    const g = this._group("");
    const symbols = g.symbols.slice(0, LIVE_MAX);
    const at = new Date(this.now()).toISOString();
    /** @type {Empty} */ const empty = { at, mode: this.market.mode(), followed: g.symbols.length, read: 0, session: "none", counts: { long: 0, short: 0, waitLong: 0, waitShort: 0, flat: 0, pending: 0 }, inPlay: [], waiting: [], leaders: { bullish: [], bearish: [] }, failed: {} };
    if (!symbols.length) return empty;
    /** @type {Record<string, string>} */ const failed = {};
    const tried = /** @template T */ async (/** @type {string} */ part, /** @type {() => Promise<T>} */ read, /** @type {T} */ fallback) => {
      try {
        return await read();
      } catch (err) {
        failed[part] = (err && err.message) || "could not be read";
        return fallback;
      }
    };
    const quotes = await tried("quotes", () => this._allQuotes(symbols), {});
    const names = await tried("names", () => this._names(), new Map());
    const index = await tried("index", () => (typeof this.market.indexScored === "function" ? this.market.indexScored() : this.market.index()), null);
    /** @type {Map<string, Cast>} */ const casts = new Map();
    if (this.casts) {
      try {
        // 15 Dec 2026: with the prices just read, so each kept forecast is carried onto the price traded now (server/bestcast.js)
        for (const c of this.casts(lastOf(quotes))?.rows || []) if (c && c.available) casts.set(c.symbol, { asOf: /** @type {string} */ (c.asOf), h5: c.h5 || null, h15: c.h15 || null });
      } catch (_) {
        /* shown without a forecast */
      }
    }
    /** @type {Record<string, LiveOutOut | null>} */ const liveNow = {};
    /** @type {Promise<unknown>[]} */ const jobs = [];
    for (const s of symbols) {
      const { kept, job } = this._liveCall(s, quotes[s] || null, symbols.length);
      liveNow[s] = kept;
      if (job && !kept) jobs.push(job);
    }
    await Promise.race([Promise.all([...symbols.map((/** @type {string} */ s) => this._history(s)), ...jobs]), sleep(this._patience(`now|${symbols.join()}`))]);
    const rows = symbols.map((/** @type {string} */ symbol) => {
      const q = quotes[symbol] || null;
      let daily = null;
      try {
        daily = this._daily(symbol, index, q);
      } catch (_) {
        daily = null;
      }
      const change = changeOf(q);
      return {
        symbol,
        name: names.get(symbol) || "",
        last: q && num(q.last) ? q.last : null,
        changePct: change === null ? null : r2(change * 100),
        daily: daily && num(daily.score) ? { score: daily.score, label: daily.label, rsi: daily.rsi } : null,
        live: this._liveShown(symbol, liveNow[symbol]),
        cast: casts.get(symbol) || null,
        pending: !daily && this._queue.has(symbol),
      };
    });
    // the strongest reading first: how far the live score stands beyond what the call needs, then the score itself
    const margin = (/** @type {Called} */ r) => (num(r.live.score) ? Math.abs(r.live.score) - (num(r.live.threshold) ? Math.abs(r.live.threshold) : 0) : -1e9);
    const strong = (/** @type {Called} */ a, /** @type {Called} */ b) => margin(b) - margin(a) || Math.abs(b.live.score || 0) - Math.abs(a.live.score || 0) || a.symbol.localeCompare(b.symbol);
    const live = /** @type {Called[]} */ (rows.filter((r) => r.live && r.live.available));
    const playing = live.filter((/** @type {Called} */ r) => r.live.state === "long" || r.live.state === "short").sort(strong);
    const waiting = live.filter((/** @type {Called} */ r) => r.live.state === "wait-long" || r.live.state === "wait-short").sort(strong);
    const scored = /** @type {Scored[]} */ (rows.filter((r) => r.daily));
    const counts = {
      long: playing.filter((/** @type {Called} */ r) => r.live.state === "long").length,
      short: playing.filter((/** @type {Called} */ r) => r.live.state === "short").length,
      waitLong: waiting.filter((/** @type {Called} */ r) => r.live.state === "wait-long").length,
      waitShort: waiting.filter((/** @type {Called} */ r) => r.live.state === "wait-short").length,
      flat: live.length - playing.length - waiting.length,
      pending: rows.filter((r) => !r.live && !r.daily).length,
    };
    return {
      at,
      mode: this.market.mode(),
      followed: g.symbols.length,
      read: symbols.length,
      session: live.length ? "live" : scored.length ? "daily" : "none",
      counts,
      inPlay: playing.slice(0, n),
      waiting: waiting.slice(0, n),
      // for the session ahead: the daily chart's leaders on each side (±20 is where the score starts to lean)
      leaders: {
        bullish: scored.filter((/** @type {Scored} */ r) => r.daily.score >= 20).sort((/** @type {Scored} */ a, /** @type {Scored} */ b) => b.daily.score - a.daily.score || a.symbol.localeCompare(b.symbol)).slice(0, Math.ceil(n / 2)),
        bearish: scored.filter((/** @type {Scored} */ r) => r.daily.score <= -20).sort((/** @type {Scored} */ a, /** @type {Scored} */ b) => a.daily.score - b.daily.score || a.symbol.localeCompare(b.symbol)).slice(0, Math.ceil(n / 2)),
      },
      failed,
    };
  }
}

module.exports = { WatchBoard };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./market/delivery").DeliveryStore>} DeliveryStore */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("./setup").TradeSetup>} TradeSetup */
/** @typedef {import("./ai/tradeai").AnswerMetaAgent} AnswerMetaAgent */
/** @typedef {import("./ai/tradeai").AnswerMetaTiming} AnswerMetaTiming */
/** @typedef {import("./ai/tradeai").AnswerMetaUsage} AnswerMetaUsage */
/** @typedef {{ symbol: string, available?: boolean, asOf?: string, h5?: Cast["h5"] | null, h15?: Cast["h15"] | null }} Row22 */
/** @typedef {import("./daypicks").ItemDataBuild} ItemDataBuild */
/** @typedef {import("./market/analyze").SummarizeTriggeredRow} SummarizeTriggeredRow */
/** @typedef {import("./market/intraday").SessionAtOut} SessionAtOut */
/** @typedef {import("./market/service").IndexScoredOut} IndexScoredOut */
/** @typedef {import("./market/service").ListsList} ListsList */
/** @typedef {import("./market/service").QuotesQuotes} QuotesQuotes */
/** @typedef {import("./market/setup").BuildupsOut} BuildupsOut */
/** @typedef {import("./market/standing").StandingOut} StandingOut */
/** @typedef {import("./types/market").DayBar} DayBar */
/** @typedef {NonNullable<ReturnType<typeof lastOf>> & { SBIN?: number }} LastOfOut */
/** @typedef {{ last: number, prevClose?: number, open?: number, high?: number, low?: number, volume?: number, time?: string, token?: number, change?: number, changePct?: number, avgPrice?: number, buyQty?: number | null, sellQty?: number | null, upperCircuit?: number | null, lowerCircuit?: number | null, oi?: number | null, oiHigh?: null, oiLow?: null, depth?: { b: number[][], a: number[][] } | null, asOf?: string }} Shape */
/** @typedef {{ available: boolean, state?: string, side?: string, headline?: string, score?: number | null, threshold?: number | null, plan?: Plan, movement?: { vwap: number, rsi5: number, m15Pct?: number }, triggers?: { long: number, short: number, shut?: string }, reason?: string, session?: SessionAtOut, stand?: StandingOut | null, vwap?: number, rsi5?: number, at?: string, ageSec?: number }} Shape2 */
/** @typedef {{ side: string, entry: number, stop: number, riskPct?: number, targets: { price: number, label: string }[] }} Plan */
/** @typedef {NonNullable<Awaited<ReturnType<WatchBoard["_allQuotes"]>>>} AllQuotesOut */
/** @typedef {{ market: MarketService, delivery?: DeliveryStore | null, docs?: FileDocs | null, now?: () => number, casts?: ((prices?: LastOfOut | null) => { rows: Row22[] }) | null }} ConstructorArgs */
/** @typedef {{ s: string, n: string, t?: number, k?: string, z?: number }} Shape3 */
/** @typedef {NonNullable<ReturnType<typeof liveOut>> & { ageSec?: number }} LiveOutOut */
/** @typedef {{ symbol: string, name: string, last: number | null, changePct: number | null, daily: { score: number, label: string | null, rsi: number | null } | null, live: LiveOutOut | LiveShownOut | null, cast: Cast | null, pending: boolean }} Shape4 */
/** @typedef {NonNullable<ReturnType<WatchBoard["_liveShown"]>>} LiveShownOut */
/** @typedef {{ asOf: string | null, lastClose: number | null, prevClose: number | null, high52: number | null, low52: number | null, avgVolume: number | null, score: number | null, label: string | null, rsi: number | null, setups: string[], warnings: string[] }} Out */
/** @typedef {{ at: number, day: string, out: LiveOutOut | null, every?: number }} Live */
/** @typedef {{ asOf: string, h5: { pct?: number | null, price?: number } | null, h15: { pct?: number | null, price?: number } | null }} Cast */
/** @typedef {{ symbol: string, name: string, quote: Shape, isIndex: boolean, daily: Out | null, delivery: ReturnType<WatchBoard["_delivery"]>, future: FutureRow | null, build: BuildupsOut | ItemDataBuild | null, pending: boolean, live?: LiveOutOut | LiveShownOut | null, cast?: Cast | null }} Row2 */
/** @typedef {{ at: string, mode: string, followed: number, read: number, session: string, counts: Counts, inPlay: Shape4[], waiting: Shape4[], leaders: { bullish: Shape4[], bearish: Shape4[] }, failed: { quotes?: string } }} Empty */
/** @typedef {{ long: number, short: number, waitLong: number, waitShort: number, flat: number, pending: number }} Counts */
/** @typedef {{ id: string, symbols: string[], meta: IxMeta | null, listId: string, movers?: { name: string, dir: number } }} GroupResult */
/** @typedef {{ used: string[], symbols: string[], tools: string[], by: unknown[], mergedBy: string | null, fallback: boolean, models: { id: string, name: string, note: string }[], usage: AnswerMetaUsage, engineOnly: boolean, tier: string, intent: string | null, why: string, timing?: AnswerMetaTiming, ms: number, sec?: number, steps?: string[], effort?: string, agent?: AnswerMetaAgent, picked?: { n: number } | null, actionable?: boolean }} Meta */
/** @typedef {{ at: string, mode: string, group: string, listId: string, index: string | null, rows: Row2[], failed: { openInterest?: string } }} ViewResult */
/** @typedef {{ id: string, name: string, group: string, file: string, kite: string[] }} IxMeta an index's list */
/** @typedef {{ oi: number, oiHigh: number | null, oiLow: number | null, future: string, expiry: string }} FutureRow */
/** @typedef {{ y: string, e: string, n: string, s: string }} Deriv */
/** @typedef {Shape4 & { live: Shape2 }} Called a row with a live call */
/** @typedef {Shape4 & { daily: { score: number } }} Scored a row with a daily reading */
