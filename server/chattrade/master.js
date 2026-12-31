"use strict";
// Chat Trade · the list of stocks that can be traded from chat (docs/architecture/28-chat-trade.md, section 3).
//
// Two lists are joined once a day:
//   · Kite's NSE instrument list, which the market service already downloads (EQ rows, main series only; indices dropped).
//   · Zerodha's public intraday list (api.kite.trade/margins/equity): the stocks Zerodha allows for MIS today, each with its
//     MIS margin and leverage. Zerodha leaves trade-for-trade series and most stocks under surveillance (ASM/GSM) off it.
// A stock on both is tradable here. ETFs only when the owner switches them on. Everything else is refused with its reason.
//
// The lookup below is a search over this DATA, given whatever the model chose to look up. It does not read the trader's
// message: the model does that. No pattern here is applied to the trader's words.

const { membersOf } = require("../market/universe");
const LARGE = require("../market/index-snapshots.json").indices.nifty100;

const MIS_URL = "https://api.kite.trade/margins/equity";
const MIS_DOC = "chattrade/mis.json";
const IST = 5.5 * 3600000;
const STALE_DAYS = 3; // an older intraday list is not trusted for new entries
const REFRESH_AFTER_MIN = 8 * 60 + 30; // Zerodha publishes the day's list before the open: a list read earlier is read again after 8:30 AM
const OTHER_SERIES = /-[A-Z0-9]{2}$/; // "-BE", "-SM", "-GS"… on a SYMBOL from Kite's list (data, not the trader's words)

const { istDate } = require("../figures");
const istMin = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const daysBetween = (/** @type {string} */ a, /** @type {string} */ b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

/** NSE's tick by price band (in force since June 2025), used only when Kite's list gave no tick for a stock. */

/** @type {Record<string, string>} */ const REASONS = {
  not_mis: "Zerodha does not allow intraday (MIS) trading in it today",
  other_series: "it trades in a trade-for-trade, SME or debt series, which cannot be traded intraday",
  etf_off: "it is an ETF, and ETFs are switched off for chat trading",
  mis_unknown: "today's intraday list from Zerodha could not be read, so no new intraday position can be opened",
};

/** Upper case, letters and digits only: "Tata Motors Ltd." → "TATAMOTORSLTD". */
const norm = (/** @type {string} */ s) => String(s || "").toUpperCase().replace(/&/g, "AND").replace(/[^A-Z0-9]/g, "");
const words = (/** @type {string} */ s) => String(s || "").toUpperCase().replace(/&/g, " AND ").split(/[^A-Z0-9]+/).filter(Boolean);

/** Edit distance with transpositions (Damerau, restricted), stopped early past `cap`. */
function distance(/** @type {string} */ a, /** @type {string} */ b, /** @type {number} */ cap = 4) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j += 1) d[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    let best = Infinity;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      if (d[i][j] < best) best = d[i][j];
    }
    if (best > cap) return cap + 1;
  }
  return d[a.length][b.length];
}

/** Common company-name words that say nothing about which company is meant. */
const FILLER = new Set(["LTD", "LIMITED", "INDIA", "THE", "AND", "OF", "CO", "CORP", "CORPORATION", "COMPANY", "INDUSTRIES", "IND"]);

const { bandTick } = require("../market/ticks");

class InstrumentMaster {
  /**
   * @param market    the MarketService (its instrument list)
   * @param docs      the record store: today's intraday list is kept as chattrade/mis.json
   * @param fetchImpl for Zerodha's public intraday list (tests hand in the simulator)
   * @param settings  () => { etfs: boolean }
   */
  constructor(/** @type {ConstructorArgs} */ { market, docs, fetchImpl = globalThis.fetch, now = () => Date.now(), log = console, settings = () => ({}) }) {
    this.market = market;
    this.docs = docs;
    this.fetch = fetchImpl;
    this.now = now;
    this.log = log;
    this.settings = settings;
    this._mis = docs ? docs.read(MIS_DOC, null) : null;
    this._misBusy = null;
    /** @type {{ key: string, out: { map: Map<string, Tradable>, mis: any } } | null} */ this._built = null;
  }

  /* ------------------------------------------------------------------ Zerodha's intraday list */

  _misFresh() {
    const m = this._mis;
    if (!m || !m.day || !m.rows) return false;
    const now = this.now();
    if (m.day !== istDate(now)) return false;
    // read before 8:30 AM today: read again once the day's list is out
    return !(istMin(Date.parse(m.at)) < REFRESH_AFTER_MIN && istMin(now) >= REFRESH_AFTER_MIN);
  }

  /** Today's intraday list (read once a day). → { day, at, rows: { SYMBOL: [leverage, marginPct] }, stale, age } | null */
  async misList() {
    if (!this._misFresh()) {
      if (!this._misBusy) {
        this._misBusy = this._readMis().finally(() => {
          this._misBusy = null;
        });
      }
      try {
        await this._misBusy;
      } catch (err) {
        this.log.log(`[chattrade] Zerodha's intraday list could not be read (${err.message}); ${this._mis ? `using the list of ${this._mis.day}` : "no list kept"}`);
      }
    }
    const m = this._mis;
    if (!m || !m.rows) return null;
    const age = daysBetween(m.day, istDate(this.now()));
    return { ...m, age, stale: age > 0, tooOld: age > STALE_DAYS };
  }

  /**
   * Why a stock cannot be traded intraday at Zerodha, from the list already kept: nothing is fetched (31 Dec 2026). The desk's own
   * lists, its scanner and its order ticket ask this for every stock, so a stock that no intraday order would be accepted for is
   * not suggested. No list, an old one, or one that misses a fifth of the NIFTY 100 (cut short, or another kind of answer) bars nothing.
   * Returns { text } or null
   */
  barred(/** @type {string} */ symbol) {
    const m = this._mis;
    if (!m || !m.rows || !m.day || daysBetween(m.day, istDate(this.now())) > STALE_DAYS) return null;
    if (this._whole !== m) {
      this._whole = m;
      this._wholeOk = LARGE.filter((s) => m.rows[s]).length >= LARGE.length * 0.8;
    }
    const s = String(symbol || "").trim().toUpperCase();
    if (!this._wholeOk || !s || Object.prototype.hasOwnProperty.call(m.rows, s)) return null;
    return { text: "Not on Zerodha's list of stocks for intraday (MIS) today: an intraday order in it would be refused." };
  }

  async _readMis() {
    const res = await this.fetch(MIS_URL, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = /** @type {any} */ (await res.json());
    const list = Array.isArray(body) ? body : body && Array.isArray(body.data) ? body.data : null;
    if (!list) throw new Error("the answer was not a list");
    /** @type {Record<string, number[]>} */ const rows = {};
    for (const r of list) {
      const s = r && String(r.tradingsymbol || "").trim().toUpperCase();
      const lev = Number(r && r.mis_multiplier);
      if (!s || !(lev >= 1)) continue;
      const pct = Number(r.mis_margin);
      rows[s] = [Math.round(lev * 100) / 100, Number.isFinite(pct) && pct > 0 ? Math.round(pct * 100) / 100 : Math.round((100 / lev) * 100) / 100];
    }
    if (Object.keys(rows).length < 50) throw new Error("the list looks incomplete");
    const now = this.now();
    this._mis = { day: istDate(now), at: new Date(now).toISOString(), count: Object.keys(rows).length, rows };
    this._built = null;
    if (this.docs) this.docs.write(MIS_DOC, this._mis);
    return this._mis;
  }

  /* ------------------------------------------------------------------ the joined list */

  /**
   * Every NSE stock in Kite's list, each marked tradable or not (with the reason).
   * → { map: Map(SYMBOL → entry), mis: { day, stale, tooOld, count } | null }
   * entry: { s, n, t, z (tick or null), lev, marginPct, fund, tradable, reason, why }
   */
  async entries() {
    const [instruments, mis] = await Promise.all([this.market.instruments(), this.misList()]);
    const etfs = Boolean(this.settings()?.etfs);
    const key = `${(instruments || []).length}:${mis ? `${mis.day}:${mis.count}` : "none"}:${etfs}`;
    if (this._built && this._built.key === key) return this._built.out;
    /** @type {Map<string, Tradable>} */ const map = new Map();
    const main = new Set(membersOf(instruments || []).map((m) => m.s));
    const funds = new Map(membersOf(instruments || []).map((m) => [m.s, m.fund]));
    for (const it of instruments || []) {
      if (!it || it.k !== "EQ" || !it.s) continue;
      const row = mis && !mis.tooOld ? mis.rows[it.s] : null;
      const fund = Boolean(funds.get(it.s));
      let reason = "";
      if (!main.has(it.s) || OTHER_SERIES.test(it.s)) reason = "other_series";
      else if (!mis || mis.tooOld) reason = "mis_unknown";
      else if (!row) reason = "not_mis";
      else if (fund && !etfs) reason = "etf_off";
      map.set(it.s, { s: it.s, n: it.n || "", t: it.t, z: Number(it.z) > 0 ? Number(it.z) : null, lev: row ? row[0] : null, marginPct: row ? row[1] : null, fund, tradable: !reason, reason, why: reason ? REASONS[reason] : "" });
    }
    const out = { map, mis: mis ? { day: mis.day, stale: mis.stale, tooOld: mis.tooOld, age: mis.age, count: mis.count } : null };
    this._built = { key, out };
    return out;
  }

  /**
   * One exact symbol. → { ok: true, entry } | { ok: false, code, message, entry?, candidates }
   * Exact means exactly as Kite lists it (case aside). A near miss is never taken: the nearest stocks come back instead.
   * @returns {Promise<ResolveResult>}
   */
  async resolve(/** @type {string} */ symbol) {
    const s = String(symbol || "").trim().toUpperCase();
    const { map, mis } = await this.entries();
    const entry = map.get(s);
    if (entry && entry.tradable) return { ok: true, entry, mis };
    if (entry) return { ok: false, code: entry.reason, entry, mis, message: `${entry.s} (${entry.n}) cannot be traded here: ${entry.why}.`, candidates: [] };
    const near = await this.search(s, { limit: 5 });
    return { ok: false, code: "unknown_symbol", mis, message: `"${s.slice(0, 40)}" is not an NSE symbol.`, candidates: near.matches };
  }

  /**
   * The lookup behind the search_instrument tool.
   * @param query     what the model chose to look up (a name, a symbol, a misspelling)
   * @param aliases   the owner's saved names: [{ phrase, symbol }]
   * Returns { matches: [{ symbol, name, leverage, marginPct, how }], notTradable: [{ symbol, name, reason }] , mis }
   */
  async search(/** @type {string} */ query, /** @type {{ limit?: number, aliases?: { phrase: string, symbol: string }[] }} */ { limit = 8, aliases = [] } = {}) {
    const { map, mis } = await this.entries();
    const q = norm(query);
    const qWords = words(query).filter((w) => !FILLER.has(w));
    /** @type {Map<string, { score: number, how: string }>} */ const scored = new Map(); // symbol → { score, how }
    const put = (/** @type {string} */ s, /** @type {number} */ score, /** @type {string} */ how) => {
      const cur = scored.get(s);
      if (!cur || score > cur.score) scored.set(s, { score, how });
    };
    if (!q) return { matches: [], notTradable: [], mis };
    for (const a of aliases || []) if (a && norm(a.phrase) === q && map.has(String(a.symbol || "").toUpperCase())) put(String(a.symbol).toUpperCase(), 1000, "your saved name");
    for (const e of map.values()) {
      const ns = norm(e.s);
      const nn = norm(e.n);
      const nWords = words(e.n);
      if (ns === q) put(e.s, 900, "symbol");
      else if (nn && nn === q) put(e.s, 850, "company name");
      else if (ns.startsWith(q) && q.length >= 2) put(e.s, 700 - (ns.length - q.length), "start of the symbol");
      else if (qWords.length && qWords.every((w) => nWords.some((nw) => nw.startsWith(w)))) put(e.s, 600 - Math.abs(nWords.length - qWords.length) * 5, "company name");
      else if (q.length >= 4 && nn.includes(q)) put(e.s, 500, "company name");
      else if (q.length >= 3) {
        // a misspelling: the symbol, the whole name, or the name's first words
        const cap = q.length <= 5 ? 1 : 2;
        const ds = distance(q, ns, cap);
        const head = norm(nWords.filter((w) => !FILLER.has(w)).slice(0, Math.max(1, qWords.length)).join(""));
        const dn = head ? distance(q, head, cap) : cap + 1;
        const d = Math.min(ds, dn);
        if (d <= cap) put(e.s, 400 - d * 50, "close spelling");
      }
    }
    const ranked = [...scored.entries()].sort((a, b) => b[1].score - a[1].score || a[0].localeCompare(b[0]));
    /** @type {Matche[]} */ const matches = [];
    /** @type {{ symbol: string, name: string, reason: string }[]} */ const notTradable = [];
    for (const [s, { how }] of ranked) {
      const e = map.get(s);
      if (!e) continue;
      if (e.tradable) {
        if (matches.length < limit) matches.push({ symbol: e.s, name: e.n, leverage: e.lev, marginPct: e.marginPct, how });
      } else if (notTradable.length < 4) notTradable.push({ symbol: e.s, name: e.n, reason: e.why });
      if (matches.length >= limit && notTradable.length >= 4) break;
    }
    return { matches, notTradable, mis };
  }

  /** The tick a price must sit on for this stock. → { tick, assumed } */
  static tickOf(/** @type {{ z?: number | null } | null | undefined} */ entry, /** @type {number} */ price) {
    if (entry && Number(entry.z) > 0) return { tick: Number(entry.z), assumed: false };
    return { tick: bandTick(price), assumed: true };
  }
}

module.exports = { InstrumentMaster, bandTick, distance, norm, REASONS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("../market/service").MarketService>} MarketService */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {import("./engine").SettingsOut} SettingsOut */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<InstrumentMaster["entries"]>>>["mis"]>} EntriesMis */
/** @typedef {{ y1: number, cagr3: null, cagr5: null, cagrAll: number, years: number, since: string, vsIndex1y: null, indexName: null }} Returns */
/** @typedef {{ market: MarketService, docs: FileDocs, fetchImpl?: typeof globalThis.fetch, now?: () => number, log?: Log, settings?: () => SettingsOut }} ConstructorArgs */
/** @typedef {{ s: string, n: string, t: number, z: number | null, lev: number | null, marginPct: number | null, fund: boolean, tradable: boolean, reason: string, why: string }} Tradable */
/** @typedef {{ symbol: string, name: string, leverage: number | null, marginPct: number | null, how: string }} Matche */
/** @typedef {{ ok: boolean, entry?: Tradable, mis: EntriesMis | null, code?: string, message?: string, candidates?: Matche[] }} ResolveResult */
