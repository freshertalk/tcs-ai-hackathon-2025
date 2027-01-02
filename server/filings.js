"use strict";
// Exchange filings (27 Dec 2026): what the companies and the exchange themselves have published, for the Desk's
// "News & events" panel. Free, no login, no AI:
//
//   NSE's own RSS feeds   announcements · corporate actions (ex-dates) · board meetings · financial results
//   NSE's daily files     bulk deals · block deals
//
// Each feed carries only its newest items, so they are read every few minutes (a conditional request: an unchanged feed
// answers "304, nothing new" and costs almost nothing) and kept here for ten days. A stock's items are found by the symbol
// in the document's file name or the deal file, else by the company's name looked up in NSE's own list of listed companies
// (read once a day, outside the owner's no-download hours). A name is matched exactly, never loosely: a filing shown under
// the wrong company would be worse than one not shown. Only the exchange's subject line, the date and the link are kept:
// the document stays on the exchange's site. Times are the exchange's own (India time).
//
// The feeds are fixed addresses on nsearchives.nseindia.com; nothing typed by a person is ever fetched here.

const { plain, UA } = require("./social/feeds");
const RB = require("./market/resultsbook"); // 31 Dec 2026: every results day seen is kept, and measured against the stock's usual day

const NAME = "market/filings.json";
const NAMES = "market/filings-names.json";
const RESULTS = "market/results-ledger.json"; // { v, days: { SYM: { date: minute } }, measured, measuredOn }: never pushed out by newer filings
const MEASURE_FROM = 18 * 60; // the results days are measured once an evening, from 6 PM India time
const NAMES_URL = "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv";
const NAMES_EVERY_MS = 20 * 3600000;
const BASE = "https://nsearchives.nseindia.com/content";
const FEEDS = [
  { id: "announcement", label: "Announcement", url: `${BASE}/RSS/Online_announcements.xml`, page: "https://www.nseindia.com/companies-listing/corporate-filings-announcements" },
  { id: "action", label: "Corporate action", url: `${BASE}/RSS/Corporate_action.xml`, page: "https://www.nseindia.com/companies-listing/corporate-filings-actions" },
  { id: "board", label: "Board meeting", url: `${BASE}/RSS/Board_Meetings.xml`, page: "https://www.nseindia.com/companies-listing/corporate-filings-board-meetings" },
  { id: "result", label: "Financial results", url: `${BASE}/RSS/Financial_Results.xml`, page: "https://www.nseindia.com/companies-listing/corporate-filings-financial-results" },
];
const DEALS = [
  { id: "bulk", label: "Bulk deal", url: `${BASE}/equities/bulk.csv`, page: "https://www.nseindia.com/report-detail/display-bulk-and-block-deals" },
  { id: "block", label: "Block deal", url: `${BASE}/equities/block.csv`, page: "https://www.nseindia.com/report-detail/display-bulk-and-block-deals" },
];
const KEEP_MS = 10 * 86400000;
const KEEP_ITEMS = 5000;
const EVERY_MS = 5 * 60000;
const NEWS_EVERY_MS = 60000; // the announcements: the exchange's newest word, asked every minute (an unchanged feed answers 304)
const DEALS_EVERY_MS = 60 * 60000;
const IST = 5.5 * 3600 * 1000;
/** @type {Record<string, number>} */ const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const { istDate } = require("./figures");

/** "27-Dec-2026 16:48:47" or "27-DEC-2026" (India time, as NSE writes it) → ms, or null. */
function nseTime(/** @type {string} */ s) {
  const m = /(\d{1,2})-([A-Za-z]{3})-(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(String(s || ""));
  if (!m || MONTHS[m[2].toLowerCase()] === undefined) return null;
  const t = Date.UTC(Number(m[3]), MONTHS[m[2].toLowerCase()], Number(m[1]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0)) - IST;
  return Number.isFinite(t) ? t : null;
}
/** "27-Dec-2026" → "2026-12-27", or "" */
function nseDay(/** @type {string} */ s) {
  const t = nseTime(s);
  return t === null ? "" : istDate(t);
}

/**
 * A company's name as it is compared: lower case, no "Limited", no punctuation.
 * @param {string} [s]
 */
function normName(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/&amp;/g, "&")
    .replace(/&/g, " and ")
    .replace(/\b(limited|ltd|the)\b\.?/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
/** Do two company names mean the same company? Only when they are equal once "Limited" and punctuation are set aside. */
function sameCompany(/** @type {string} */ a, /** @type {string} */ b) {
  const x = normName(a);
  return Boolean(x) && x === normName(b);
}
/** NSE's list of listed companies (SYMBOL, NAME OF COMPANY, …) → { "name as compared": SYMBOL } */
function parseNames(/** @type {string} */ csv) {
  const lines = String(csv || "").split(/\r?\n/);
  if (!/^symbol\s*,\s*name of company/i.test(lines[0] || "")) return {};
  /** @type {Record<string, string>} */ const out = {};
  for (const l of lines.slice(1, 6000)) {
    const [sym, name] = csvLine(l);
    const n = normName(name);
    if (n && /^[A-Z0-9][A-Z0-9&-]{0,19}$/.test(sym || "")) out[n] = sym;
  }
  return out;
}

const tagOf = (/** @type {string} */ block, /** @type {string} */ name) => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, "i").exec(block);
  return m ? m[1] : "";
};
const field = (/** @type {string} */ text, /** @type {string} */ key) => {
  const m = new RegExp(`${key}\\s*:\\s*([^|]*)`, "i").exec(text);
  return m ? m[1].trim() : "";
};
const safeLink = (/** @type {string} */ link, /** @type {string} */ fallback) => {
  try {
    const u = new URL(link);
    return u.protocol === "https:" && /(^|\.)nseindia\.(com|in)$/.test(u.hostname) ? u.toString() : fallback;
  } catch (_) {
    return fallback;
  }
};
/** The symbol in a filed document's name: …/corporate/YESBANK_27122026152245_Intimation.pdf → YESBANK */
function symbolInLink(/** @type {string} */ link) {
  const m = /\/corporate\/([A-Z][A-Z0-9&-]{1,19})_\d{8,}/.exec(String(link || ""));
  return m ? m[1] : "";
}

/** One RSS feed → items. Returns [{ key, kind, company, sym, title, text, link, at (ms), day (the event's own date) }] */
function parseFeed(/** @type {Feed} */ feed, /** @type {string} */ xml) {
  /** @type {Item[]} */ const out = [];
  const blocks = String(xml || "").match(/<item\b[\s\S]*?<\/item>/gi) || [];
  for (const b of blocks.slice(0, 200)) {
    const rawTitle = plain(tagOf(b, "title"), 300);
    const desc = plain(tagOf(b, "description"), 900);
    const at = nseTime(tagOf(b, "pubDate"));
    const rawLink = plain(tagOf(b, "link"), 1000);
    if (!rawTitle || at === null) continue;
    let company = rawTitle;
    let title = "";
    let text = "";
    let day = "";
    if (feed.id === "announcement") {
      title = field(desc, "SUBJECT") || desc.slice(0, 160);
      text = desc.replace(/\|\s*SUBJECT:.*$/i, "").trim();
    } else if (feed.id === "action") {
      const m = /^(.*?)\s*-\s*Ex-Date:\s*(\S+)/i.exec(rawTitle);
      if (m) {
        company = m[1].trim();
        day = nseDay(m[2]);
      }
      title = field(desc, "PURPOSE") || "Corporate action";
      text = day ? `Ex-date ${/** @type {RegExpExecArray} */ (m)[2]}` : "";
    } else if (feed.id === "board") {
      day = nseDay(field(desc, "Meeting Date"));
      title = desc.split("|")[0].trim() || "Board meeting";
      text = day ? `Meeting on ${field(desc, "Meeting Date")}` : "";
    } else {
      const rel = field(desc, "RELATING TO");
      const ended = field(desc, "PERIOD ENDED");
      title = `${rel || "Results"}${ended ? `, period ended ${ended}` : ""}`;
      text = [field(desc, "AUDITED/UNAUDITED"), field(desc, "CONSOLIDATED/NON-CONSOLIDATED")].filter(Boolean).join(", ");
    }
    out.push({ key: `${feed.id}|${company}|${at}|${title}`.slice(0, 300), kind: feed.id, company, sym: symbolInLink(rawLink), title: title.slice(0, 200), text: text.slice(0, 300), link: safeLink(rawLink, feed.page), at, day });
  }
  return out;
}

/** "INTERIM DIVIDEND - RS 7.50 PER SHARE AND SPECIAL DIVIDEND - RE 1 PER SHARE" → 8.5. A face value split's rupees are not a dividend. */
function dividendIn(/** @type {string} */ title) {
  let sum = 0;
  for (const m of String(title || "").matchAll(/DIVIDEND[\s\-–:.]*(?:RS|RE|INR|₹)\.?\s*(\d+(?:\.\d+)?)/gi)) sum += Number(m[1]);
  return Math.round(sum * 10000) / 10000;
}

/** One CSV line, quotes honoured. */
function csvLine(/** @type {string} */ line) {
  /** @type {string[]} */ const out = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

/** The bulk or block deal file → items (one per deal). */
function parseDeals(/** @type {Feed} */ feed, /** @type {string} */ csv) {
  const lines = String(csv || "").split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2 || !/^date\s*,\s*symbol/i.test(lines[0])) return [];
  /** @type {Item[]} */ const out = [];
  for (const l of lines.slice(1, 1500)) {
    const [date, sym, company, client, side, qty, price] = csvLine(l);
    const at = nseTime(date);
    const q = Number(String(qty || "").replace(/,/g, ""));
    const p = Number(String(price || "").replace(/,/g, ""));
    if (at === null || !/^[A-Z][A-Z0-9&-]{1,19}$/.test(sym || "") || !(q > 0) || !(p > 0)) continue;
    const buy = /^b/i.test(side || "");
    out.push({
      key: `${feed.id}|${sym}|${date}|${client}|${side}|${qty}`.slice(0, 300),
      kind: feed.id,
      company: company || sym,
      sym,
      title: `${buy ? "Bought" : "Sold"}: ${q.toLocaleString("en-IN")} shares at ₹${p.toLocaleString("en-IN")}`,
      text: `By ${plain(client, 120)}`,
      link: feed.page,
      at: at + 15.5 * 3600000, // the deal file is for that day's session: shown as of its close
      day: istDate(at),
      side: buy ? "buy" : "sell",
      value: Math.round(q * p),
    });
  }
  return out;
}

class Filings {
  /** @param hold () => a reason the daily name list may not be downloaded now ("" when it may): the owner's hours */
  constructor(/** @type {{ docs: FileDocs, fetchImpl?: Function | null, hold?: (t: number) => string, now?: () => number, log?: Log }} */ { docs, fetchImpl = globalThis.fetch, hold = () => "", now = () => Date.now(), log = console }) {
    this.docs = docs;
    this.fetch = fetchImpl;
    this.hold = hold;
    this.now = now;
    this.log = log;
    this._rec = null;
    this._names = null;
    this._busy = null;
    this._timer = null;
    this._rev = 0;
    this._ledger = null;
    this.onNew = /** @type {((items: Item[]) => unknown) | null} */ (null); // told of what each reading added, never of the first reading ever
    /** @type {((symbol: string) => import("./types/market").DayBar[] | null) | null} */
    this.daysOf = null; // (symbol) => the stock's whole daily sessions, or null: set by the server for the stocks it keeps bars of
  }

  /** Every results day seen so far (market/resultsbook.js). The first time, it starts from the filings still kept. */
  resultsLedger() {
    if (!this._ledger) {
      const kept = this.docs ? this.docs.read(RESULTS, null) : null;
      this._ledger = kept && kept.v === RB.VERSION && kept.days ? kept : RB.empty();
      if (!kept && RB.note(this._ledger, this._load().items, this.now()) && this.docs) this.docs.write(RESULTS, this._ledger);
    }
    return this._ledger;
  }

  /** What a results session has been like here, as last measured: resultsbook.measure's answer (never worked out on this call). */
  resultsRecord() {
    return this.resultsLedger().measured || RB.measure(RB.empty(), () => null);
  }

  /** New filings into the ledger; and once an evening, with the day's bars in, the measurement. */
  _results(/** @type {Item[]} */ items, /** @type {number} */ now) {
    const led = this.resultsLedger();
    let changed = RB.note(led, /** @type {Parameters<typeof RB.note>[1]} */ (items), now) > 0;
    const t = new Date(now + IST);
    const today = t.toISOString().slice(0, 10);
    if (typeof this.daysOf === "function" && t.getUTCHours() * 60 + t.getUTCMinutes() >= MEASURE_FROM && led.measuredOn !== today) {
      try {
        led.measured = RB.measure(led, /** @type {Parameters<typeof RB.measure>[1]} */ (this.daysOf));
        led.measuredOn = today;
        changed = true;
      } catch (err) {
        this.log.error(`[filings] the results days could not be measured: ${err.message}`);
      }
    }
    if (changed && this.docs) this.docs.write(RESULTS, led);
  }

  _load() {
    if (!this._rec) {
      const r = (this.docs && this.docs.read(NAME, null)) || {};
      this._rec = { items: Array.isArray(r.items) ? r.items : [], state: r.state && typeof r.state === "object" ? r.state : {}, polledAt: r.polledAt || null };
    }
    return this._rec;
  }
  _save() {
    this._rev += 1;
    if (this.docs) this.docs.write(NAME, this._rec);
  }
  fingerprint() {
    return String(this._rev);
  }

  _nameList() {
    if (!this._names) {
      const r = (this.docs && this.docs.read(NAMES, null)) || {};
      this._names = { at: r.at || 0, map: r.map && typeof r.map === "object" ? r.map : {} };
    }
    return this._names;
  }
  /** The symbol of a company named in a feed, from NSE's own list ("" when it is not there). */
  _symOf(/** @type {string} */ company) {
    return this._nameList().map[normName(company)] || "";
  }
  /** NSE's list of listed companies, once a day and never inside the owner's no-download hours. */
  async _refreshNames() {
    const list = this._nameList();
    const now = this.now();
    if (now - list.at < NAMES_EVERY_MS) return false;
    let held = "";
    try {
      held = this.hold(now) || "";
    } catch (_) {
      held = "";
    }
    if (held) return false;
    const res = await /** @type {Function} */ (this.fetch)(NAMES_URL, { headers: { "User-Agent": UA, Accept: "text/csv, */*" }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > 4 * 1024 * 1024) throw new Error("The file is larger than expected.");
    const map = parseNames(text);
    if (Object.keys(map).length < 500) throw new Error("The list of companies looks incomplete.");
    this._names = { at: now, map };
    if (this.docs) this.docs.write(NAMES, this._names);
    return true;
  }

  /** @returns {Promise<{ text: string | null, etag?: string | null, lastModified?: null }>} */
  async _read(/** @type {Feed} */ feed, /** @type {St} */ st) {
    /** @type {Record<string, string>} */ const headers = { "User-Agent": UA, Accept: "application/rss+xml, application/xml, text/xml, text/csv, */*" };
    if (st.etag) headers["If-None-Match"] = st.etag;
    if (st.lastModified) headers["If-Modified-Since"] = st.lastModified;
    const res = await /** @type {Function} */ (this.fetch)(feed.url, { headers, signal: AbortSignal.timeout(15000) });
    const head = (/** @type {string} */ k) => (res.headers && typeof res.headers.get === "function" ? res.headers.get(k) : null);
    if (res.status === 304) return { text: null };
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > 4 * 1024 * 1024) throw new Error("The file is larger than expected.");
    return { text, etag: head("etag"), lastModified: head("last-modified") };
  }

  /** Read every feed that is due. One run at a time. Returns { added, errors } */
  poll(/** @type {{ force?: boolean }} */ { force = false } = {}) {
    if (!this._busy) this._busy = this._poll(force).finally(() => (this._busy = null));
    return this._busy;
  }
  async _poll(/** @type {boolean} */ force) {
    const rec = this._load();
    const now = this.now();
    const first = !rec.polledAt;
    const have = new Set(rec.items.map((/** @type {Item} */ i) => i.key));
    let added = 0;
    /** @type {string[]} */ const errors = [];
    try {
      // a fresh list may name companies whose filings were kept without a symbol
      if (await this._refreshNames()) for (const it of rec.items) if (!it.sym) it.sym = this._symOf(it.company);
    } catch (err) {
      errors.push(`List of companies: ${String((err && err.message) || err).slice(0, 120)}`);
    }
    for (const feed of [...FEEDS, ...DEALS]) {
      const st = rec.state[feed.id] || (rec.state[feed.id] = {});
      const every = DEALS.includes(feed) ? DEALS_EVERY_MS : feed.id === "announcement" ? NEWS_EVERY_MS : EVERY_MS;
      if (!force && st.at && now - st.at < every - 5000) continue;
      st.at = now;
      try {
        const r = await this._read(feed, st);
        st.error = "";
        if (r.text === null) {
          st.good = now;
          continue;
        }
        st.etag = r.etag || undefined;
        st.lastModified = r.lastModified || undefined;
        const items = DEALS.includes(feed) ? parseDeals(feed, r.text) : parseFeed(feed, r.text);
        st.items = items.length;
        st.good = now; // the last time it was read AND understood (`at` is only the last try)
        for (const it of items) {
          if (have.has(it.key)) continue;
          have.add(it.key);
          rec.items.push({ ...it, sym: it.sym || this._symOf(it.company), seenAt: now });
          added += 1;
        }
      } catch (err) {
        st.error = err && err.name === "TimeoutError" ? "No answer within 15 seconds." : String((err && err.message) || err).slice(0, 160);
        errors.push(`${feed.label}: ${st.error}`);
      }
    }
    const cut = now - KEEP_MS;
    // a date still to come (a results day filed two weeks before) is never pushed out by the newer filings (30 Dec 2026)
    const ahead = (/** @type {Item} */ i) => Boolean(i.day) && i.day >= istDate(now);
    rec.items = rec.items.filter((/** @type {Item} */ i) => i.at >= cut || ahead(i)).sort((/** @type {Item} */ a, /** @type {Item} */ b) => b.at - a.at).filter((/** @type {Item} */ i, /** @type {number} */ k) => k < KEEP_ITEMS || ahead(i));
    rec.polledAt = now;
    this._save();
    const fresh = rec.items.filter((/** @type {Item} */ i) => i.seenAt === now);
    this._results(fresh, now);
    if (this.onNew && fresh.length && !first) {
      try {
        this.onNew(fresh);
      } catch (err) {
        this.log.error(`[filings] ${err && err.message ? err.message : err}`);
      }
    }
    if (added) this.log.log(`[filings] ${added} new exchange filing${added === 1 ? "" : "s"}`);
    return { added, errors };
  }

  /**
   * What the exchange has for one stock.
   * @param name the company's name (the instrument list's), for the feeds that carry no symbol
   * Returns { items: [{ kind, label, title, text, link, at (ISO), day, tier: "official" }], today: [...], flag: { level, text } | null }
   */
  forSymbol(/** @type {string} */ symbol, /** @type {string} */ name = "", /** @type {{ days?: number }} */ { days = 7 } = {}) {
    const rec = this._load();
    const now = this.now();
    const sym = String(symbol || "").toUpperCase();
    const today = istDate(now);
    const since = now - days * 86400000;
    const labels = Object.fromEntries([...FEEDS, ...DEALS].map((f) => [f.id, f.label]));
    const mine = rec.items.filter((/** @type {Item} */ i) => (i.sym ? i.sym === sym : sameCompany(i.company, name)) && (i.at >= since || (i.day && i.day >= today)));
    const items = mine.slice(0, 30).map((/** @type {Item} */ i) => ({ kind: i.kind, label: labels[i.kind] || i.kind, title: i.title, text: i.text, link: i.link, at: new Date(i.at).toISOString(), day: i.day || "", tier: "official", source: "NSE", ...(i.side ? { side: i.side, value: i.value } : {}) }));
    // what makes TODAY different: a board meeting (results above all), an ex-date
    const board = mine.find((/** @type {Item} */ i) => i.kind === "board" && i.day === today);
    const ex = mine.find((/** @type {Item} */ i) => i.kind === "action" && i.day === today);
    const soon = mine.find((/** @type {Item} */ i) => i.kind === "board" && i.day > today && Date.parse(`${i.day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`) <= 2 * 86400000);
    let flag = null;
    if (board) flag = { level: "caution", text: `Board meeting today (${board.title}): the outcome can move the stock sharply at any minute.` };
    else if (ex) flag = { level: "caution", text: `Ex-date today (${ex.title}): today's price is adjusted for it, so yesterday's levels do not line up.` };
    else if (soon) flag = { level: "note", text: `Board meeting on ${soon.day.slice(8)}/${soon.day.slice(5, 7)} (${soon.title}).` };
    return { items, flag };
  }

  /** The filings of the last days, oldest first: for the news hub, which keeps them beside the press (social/service.js filed). */
  recent(/** @type {number} */ days = 4) {
    const from = this.now() - days * 86400000;
    return this._load().items.filter((/** @type {Item} */ i) => i.at >= from).reverse();
  }

  /** What is filed for today and the days to come: board meetings and ex-dates of companies whose symbol is known (daycal/service.js). */
  ahead() {
    const today = istDate(this.now());
    return this._load().items.filter((/** @type {Item} */ i) => (i.kind === "board" || i.kind === "action") && i.sym && i.day >= today);
  }

  /** What was read after that moment, newest first, with each feed's own name ("Board meeting"): for the e-mail of the hour. */
  since(/** @type {number} */ ms) {
    const labels = Object.fromEntries([...FEEDS, ...DEALS].map((f) => [f.id, f.label]));
    return this._load().items.filter((/** @type {Item} */ i) => Number(i.seenAt) > ms).map((/** @type {Item} */ i) => ({ ...i, label: labels[i.kind] || i.kind }));
  }

  /** Rupees a share a stock pays its holders on that ex-date, as NSE's own notice says it; 0 without a dividend (or without an amount). */
  dividendOn(/** @type {string} */ symbol, /** @type {string} */ date) {
    const titles = new Set(this._load().items.filter((/** @type {Item} */ i) => i.kind === "action" && i.day === date && i.sym === symbol).map((/** @type {Item} */ i) => i.title.toUpperCase()));
    return [...titles].reduce((a, t) => a + dividendIn(t), 0);
  }

  /** The symbols whose ex-date (dividend, bonus, split) is that day, "YYYY-MM-DD": their price falls by the payout, not by selling. */
  exOn(/** @type {string} */ date) {
    return this.onDay("action", date);
  }
  /** Does the stock's price scale change that day (a split, a bonus, rights, a demerger)? Then the levels of the days before do not hold. */
  rescaledOn(/** @type {string} */ symbol, /** @type {string} */ date) {
    return this._load().items.some((/** @type {Item} */ i) => i.kind === "action" && i.day === date && i.sym === symbol && /SPLIT|SUB-?\s?DIVISION|BONUS|CONSOLIDATION|RIGHTS|DEMERGER|ARRANGEMENT/i.test(i.title));
  }
  /** Has the stock an ex-date of any kind that day? */
  exDay(/** @type {string} */ symbol, /** @type {string} */ date) {
    return this._load().items.some((/** @type {Item} */ i) => i.sym === symbol && i.kind === "action" && i.day === date);
  }
  /** The symbols with a filing of that kind for that day: "action" (ex-dates) or "board" (board meetings, results among them). */
  onDay(/** @type {string} */ kind, /** @type {string} */ date) {
    return [...new Set(this._load().items.filter((/** @type {Item} */ i) => i.kind === kind && i.day === date && i.sym).map((/** @type {Item} */ i) => i.sym))].sort();
  }

  /**
   * The board meetings from today on, one a stock and day, for the event calendar (market/events.js filedEvents, 30 Dec 2026).
   * Returns [{ symbol, date, title, results, outAt }] `results`: called to approve results; `outAt`: when today's were filed (ms), or null
   */
  meetings() {
    const today = istDate(this.now());
    const key = `${this._rev}|${today}`;
    if (this._meet && this._meet.key === key) return this._meet.list;
    /** @type {Map<string, Meeting>} */ const by = new Map();
    /** @type {Map<string, number>} */ const out = new Map();
    for (const i of this._load().items) {
      if (!i.sym) continue;
      if (i.kind === "board" && i.day >= today) {
        const k = `${i.sym}|${i.day}`;
        const m = by.get(k) || by.set(k, { symbol: i.sym, date: i.day, title: i.title, results: false, outAt: null }).get(k);
        if (/result/i.test(i.title)) Object.assign(/** @type {Meeting} */ (m), { results: true, title: i.title });
      } else if (istDate(i.at) === today && (i.kind === "result" || (i.kind === "announcement" && /outcome of board meeting|financial results?\b.*update/i.test(i.title)))) out.set(i.sym, Math.min(i.at, out.get(i.sym) || Infinity));
    }
    for (const m of by.values()) if (m.date === today && m.results) m.outAt = out.get(m.symbol) || null;
    /** @type {{ key: string, list: Meeting[] }} */
    this._meet = { key, list: [...by.values()] };
    return this._meet.list;
  }

  status() {
    const rec = this._load();
    return {
      polledAt: rec.polledAt ? new Date(rec.polledAt).toISOString() : null,
      items: rec.items.length,
      feeds: [...FEEDS, ...DEALS].map((f) => {
        const st = rec.state[f.id] || {};
        const good = st.good || (st.error ? 0 : st.at); // `good` is kept since 30 Dec 2026
        const iso = /** @param {number} [ms] */ (ms) => (ms ? new Date(ms).toISOString() : null);
        return { id: f.id, label: f.label, at: iso(st.at), good: iso(good), error: st.error || "" };
      }),
    };
  }

  /** Read the feeds every five minutes between 6 AM and 11 PM India time (filings arrive in the evening and at weekends too). */
  start() {
    if (this._timer) return;
    const run = () => {
      const h = new Date(this.now() + IST).getUTCHours();
      if (h >= 6 && h < 23) this.poll().catch(() => {});
    };
    this._timer = setInterval(run, NEWS_EVERY_MS); // each feed still keeps its own interval (_poll)
    if (typeof this._timer.unref === "function") this._timer.unref();
    run();
  }
  stop() {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
  }
}

const FILED_AS = Object.fromEntries([...FEEDS, ...DEALS].map((f) => [f.id, f.label])); // each kind, as the page names it

module.exports = { Filings, FILED_AS, dividendIn, FEEDS, DEALS, parseFeed, parseDeals, parseNames, nseTime, normName, sameCompany, symbolInLink, NAME, NAMES, NAMES_URL };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {NonNullable<ReturnType<Filings["forSymbol"]>>} ForSymbolOut */
/** @typedef {{ id: string, label: string, url: string, page: string }} Feed */
/** @typedef {{ key: string, kind: string, company: string, sym: string, title: string, text: string, link: string, at: number, day: string, seenAt?: number, side?: string, value?: number }} Item */
/** @typedef {{ at: number, error?: string, etag?: string, lastModified?: undefined, items?: number, good?: number }} St */
/** @typedef {{ symbol: string, date: string, title: string, results: boolean, outAt: number | null }} Meeting */
