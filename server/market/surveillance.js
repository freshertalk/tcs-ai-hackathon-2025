"use strict";
// Stocks under the exchange's surveillance (30 Dec 2026): NSE's ASM and GSM lists. A stock on them has higher margins and is mostly
// not open to intraday (MIS) trading at the broker; from the higher stages on, every buy must be taken for delivery. So the desk's
// selectors leave them out, and the order check can say why.
//
//   THE SOURCE   NSE's own public reports, the way server/setup.js reads the FII/DII report (no login, no key):
//                reportASM (long term and short term) and reportGSM. The F&O ban list stays where it is read: server/setup.js.
//   WHEN         from the trade setup's clock: once from 7:30 AM and once from 7:30 PM on a trading day (NSE publishes the changes
//                in the evening, in force from the next session). A failed read is tried again, at most six times.
//   KEPT         the last good copy of each list with its date (market/surveillance.json). A list older than seven days says
//                nothing: `status()` then reads "list not read", and no stock is held back because of it.
//   DEFENSIVE    NSE does not promise a format: every row that names a symbol is taken, wherever it stands in the answer; an answer
//                with no such row is a failed read and changes nothing.

const DOC = "market/surveillance.json";
/** @type {Record<string, string>} */ const URLS = { asm: "https://www.nseindia.com/api/reportASM", gsm: "https://www.nseindia.com/api/reportGSM" };
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const IST = 5.5 * 3600000;
const DAY = 86400000;
const OLD_MS = 7 * DAY;
const MORNING = 7 * 60 + 30;
const EVENING = 19 * 60 + 30;
const TRIES = 6; // for one reading
const ROMAN = ["0", "I", "II", "III", "IV", "V", "VI"];
const { istDate } = require("../figures");
const weekday = (/** @type {string} */ date) => ![0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());

/** "Stage - II", "LTASM-2", "GSM 0" → "II", "II", "0"; "" when the text names no stage. */
function stageOf(/** @type {string} */ text) {
  const all = String(text || "")
    .toUpperCase()
    .match(/\b(?:VI|IV|V|III|II|I|[0-6])\b/g);
  const last = all ? all[all.length - 1] : "";
  return /^\d$/.test(last) ? ROMAN[Number(last)] : last;
}

/** Every row of the answer that names a symbol → { SYMBOL: { stage, term: "long"|"short"|"", series } }. */
function parse(/** @type {JsonRow[] | Json} */ json) {
  /** @type {Record<string, { stage: string, term: string, series: string }>} */ const out = {};
  const walk = (/** @type {string | JsonRow[] | DataRow | null} */ x, /** @type {string} */ path, /** @type {number} */ depth) => {
    if (!x || typeof x !== "object" || depth > 5) return;
    if (Array.isArray(x)) {
      for (const y of x.slice(0, 6000)) walk(y, path, depth + 1);
      return;
    }
    const get = (/** @type {RegExp} */ re) =>
      Object.keys(x)
        .filter((k) => re.test(k) && (typeof x[k] === "string" || typeof x[k] === "number"))
        .map((k) => String(x[k]).trim());
    const sym = (get(/^symbol$/i)[0] || "").toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9&._-]{0,24}$/.test(sym)) {
      for (const k of Object.keys(x)) walk(x[k], `${path} ${k}`, depth + 1);
      return;
    }
    const words = get(/stage|indicator|surv/i);
    const all = `${path} ${words.join(" ")}`;
    const stage = words.map(stageOf).find(Boolean) || "";
    const row = { stage, term: /short|\bST-?ASM/i.test(all) ? "short" : /long|\bLT-?ASM/i.test(all) ? "long" : "", series: (get(/^series$/i)[0] || "").toUpperCase() };
    // a stock on both the long and the short list keeps the higher stage
    if (!out[sym] || ROMAN.indexOf(row.stage) > ROMAN.indexOf(out[sym].stage)) out[sym] = row;
  };
  walk(json, "", 0);
  return out;
}

class Surveillance {
  /** @param fetchImpl fetch, or null where the network must not be touched */
  constructor(/** @type {ConstructorArgs} */ { docs, fetchImpl = null, now = () => Date.now(), log = console, isTradingDay = weekday }) {
    this.docs = docs;
    this.fetch = fetchImpl;
    this.now = now;
    this.log = log;
    this.isTradingDay = isTradingDay;
    this.state = (docs && docs.read(DOC, null)) || {}; // { asm: { at, stocks }, gsm: { at, stocks } }
    this.errors = {};
    this._tried = { slot: "", n: 0 };
  }

  /** Is a reading due? Each of the two a day until it has succeeded; at once when there is no copy at all. */
  due(/** @type {number} */ now = this.now()) {
    if (!this.fetch) return false;
    const have = Object.keys(URLS).map((id) => (this.state[id] ? Date.parse(this.state[id].at) : 0));
    const date = istDate(now);
    const midnight = Date.parse(`${date}T00:00:00Z`) - IST;
    const minute = Math.floor((now - midnight) / 60000);
    let from = null;
    if (Math.min(...have) === 0) from = midnight;
    else if (this.isTradingDay(date) && minute >= MORNING) from = midnight + (minute >= EVENING ? EVENING : MORNING) * 60000;
    if (from === null || Math.min(...have) >= from) return false;
    return this._tried.slot !== String(from) || this._tried.n < TRIES;
  }

  /** Read both lists now. Each stands on its own: one that fails keeps its last good copy. */
  async refresh() {
    if (!this.fetch) return this.status();
    const now = this.now();
    const midnight = Date.parse(`${istDate(now)}T00:00:00Z`) - IST;
    const minute = Math.floor((now - midnight) / 60000);
    const slot = String(Object.keys(URLS).some((id) => !this.state[id]) ? midnight : midnight + (minute >= EVENING ? EVENING : MORNING) * 60000);
    this._tried = { slot, n: this._tried.slot === slot ? this._tried.n + 1 : 1 };
    for (const id of Object.keys(URLS)) {
      try {
        const res = await this.fetch(URLS[id], { headers: { "User-Agent": UA, Accept: "application/json, text/plain, */*", "Accept-Language": "en-US,en;q=0.9", Referer: "https://www.nseindia.com/" }, redirect: "follow", signal: AbortSignal.timeout(20000) });
        if (!res.ok) throw new Error(`NSE answered HTTP ${res.status}`);
        const stocks = parse(await res.json());
        if (!Object.keys(stocks).length) throw new Error("the answer names no stock");
        // since when: the day a stock first stood on the list here. For those already on the first list read it is not known.
        const old = this.state[id];
        for (const [s, x] of Object.entries(stocks)) x.since = old ? (old.stocks[s] ? old.stocks[s].since : istDate(now)) : null;
        this.state = { ...this.state, [id]: { at: new Date(now).toISOString(), stocks } };
        delete this.errors[id];
      } catch (err) {
        this.errors[id] = String((err && err.message) || err).slice(0, 160);
      }
    }
    const failed = Object.keys(this.errors);
    if (this.docs && failed.length < Object.keys(URLS).length) this.docs.write(DOC, this.state);
    if (failed.length) throw new Error(`NSE's ${failed.map((x) => x.toUpperCase()).join(" and ")} list could not be read: ${this.errors[failed[0]]}`);
    return this.status();
  }

  _fresh(/** @type {string} */ id) {
    const l = this.state[id];
    return l && this.now() - Date.parse(l.at) <= OLD_MS ? l : null;
  }

  /** @returns null, or { list: "ASM"|"GSM", stage, text, since (YYYY-MM-DD, or null: longer than this desk has looked) } */
  flagOf(/** @type {string} */ symbol) {
    const s = String(symbol || "").toUpperCase();
    for (const id of ["gsm", "asm"]) {
      const l = this._fresh(id);
      const x = l && Object.prototype.hasOwnProperty.call(l.stocks, s) ? l.stocks[s] : null;
      if (!x) continue;
      const list = id.toUpperCase();
      const where = [x.term ? `${x.term} term` : "", x.stage ? `stage ${x.stage}` : ""].filter(Boolean).join(", ");
      const t2t = /^(BE|BZ|ST|SZ)$/.test(x.series);
      return { list, stage: x.stage, text: `On NSE's surveillance list ${list}${where ? ` (${where})` : ""}: ${t2t ? "every buy must be taken for delivery, no intraday" : "higher margin, and mostly no intraday (MIS) at the broker"}.`, since: x.since || null };
    }
    return null;
  }

  /** For a page: { read, text, asm, gsm: { at, stocks }, error }. */
  status() {
    const one = (/** @type {string} */ id) => (this.state[id] ? { at: this.state[id].at, stocks: Object.keys(this.state[id].stocks).length } : null);
    const missing = Object.keys(URLS)
      .filter((id) => !this._fresh(id))
      .map((id) => id.toUpperCase());
    return { read: !missing.length, text: missing.length ? `${missing.join(" and ")}: list not read` : "", asm: one("asm"), gsm: one("gsm"), error: Object.values(this.errors)[0] || "" };
  }
}

module.exports = { Surveillance, parse, stageOf, URLS, DOC };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {{ symbol?: string, companyName?: string, series?: string, gsmStage?: string, note?: string }} JsonRow */
/** @typedef {{ srno?: number, symbol?: string, companyName?: string, series?: string, asmSurvIndicator?: string, survCode?: string, gsmStage?: string, note?: string, name?: string, longterm?: { data: DataRow[] }, shortterm?: { data: { symbol: string, series: string, asmSurvIndicator: string }[] }, data?: DataRow[], a?: { b: { c: { d: object } } }, b?: { c: { d: { e: object } } }, c?: { d: { e: { f: object[] } } }, d?: { e: { f: object[] } }, e?: { f: { symbol: string }[] }, f?: { symbol: string }[] }} DataRow */
/** @typedef {{ longterm?: { data: DataRow[] }, shortterm?: { data: { symbol: string, series: string, asmSurvIndicator: string }[] }, data?: unknown[] }} Json */
/** @typedef {{ docs: FileDocs, fetchImpl?: ((...rest: unknown[]) => unknown) | null, now?: () => number, log?: Log, isTradingDay?: (d: string) => boolean }} ConstructorArgs */
