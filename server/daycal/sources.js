"use strict";
// What the calendar reads from outside, each as a small pure reader: the answer of the source in, a list of entries out (schedule.js Entry).
// An answer in another shape than expected throws, so a changed page is reported and never read as "nothing that day". No login, no key except
// the owner's own one at FMP, and nothing is read round a refusal.

const { inIndia } = require("./schedule");
const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** "15-Jan-2027" → "2027-01-15", or "" */
function dayOf(/** @type {unknown} */ s) {
  const m = /^\s*(\d{1,2})-([A-Za-z]{3})-(\d{4})/.exec(String(s || ""));
  const i = m ? MON.indexOf(m[2].toLowerCase()) : -1;
  return m && i >= 0 ? `${m[3]}-${String(i + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}` : "";
}
const clean = (/** @type {unknown} */ s, /** @type {number} */ max) => String(s ?? "").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim().slice(0, max);
const SYMBOL = /^[A-Z0-9][A-Z0-9&-]{0,19}$/;
/** A list, from an answer that is one or that holds one. @returns {Record<string, unknown>[]} */
function listOf(/** @type {any} */ x) {
  const l = Array.isArray(x) ? x : x && Array.isArray(x.data) ? x.data : null;
  if (!l) throw new Error("the answer has another form than expected");
  return l.filter((/** @type {unknown} */ r) => r && typeof r === "object");
}
/** Rows that were sent, and not one understood: the source has changed. @template T @param {T[]} out @param {unknown[]} rows */
function understood(out, rows) {
  if (rows.length >= 3 && !out.length) throw new Error("none of its rows could be understood");
  return out;
}
const RESULTS = /result/i;

/** NSE's event calendar: the board meetings companies have announced, results among them. @returns {Entry[]} */
function meetings(/** @type {unknown} */ json) {
  const rows = listOf(json);
  /** @type {Entry[]} */ const out = [];
  for (const r of rows) {
    const d = dayOf(r.date ?? r.bm_date);
    const s = clean(r.symbol ?? r.bm_symbol, 20).toUpperCase();
    if (!d || !SYMBOL.test(s)) continue;
    const t = clean(r.purpose ?? r.bm_purpose, 90) || "Board meeting";
    const res = RESULTS.test(t);
    out.push({ d, k: res ? "results" : "board", s, t, w: res ? 2 : 1, co: clean(r.company ?? r.sm_name, 60), n: clean(r.bm_desc, 170) });
  }
  return understood(out, rows);
}

const RESCALED = /split|sub-?\s?division|bonus|consolidation|rights|demerger|arrangement|amalgamation/i;
/** NSE's corporate actions: each ex-date, with what is paid or changed. @returns {Entry[]} */
function actions(/** @type {unknown} */ json) {
  const rows = listOf(json);
  /** @type {Entry[]} */ const out = [];
  for (const r of rows) {
    const d = dayOf(r.exDate);
    const s = clean(r.symbol, 20).toUpperCase();
    if (!d || !SYMBOL.test(s) || (r.series && !/^(EQ|BE|BZ|SM|ST)$/.test(String(r.series)))) continue;
    const t = clean(r.subject ?? r.purpose, 120) || "Corporate action";
    if (/^(annual|extra\s?ordinary) general meeting$/i.test(t)) continue;
    out.push({ d, k: "exdate", s, t, w: RESCALED.test(t) ? 2 : 1, co: clean(r.comp, 60) });
  }
  return understood(out, rows);
}

/** NSE's coming public issues: the first and the last day to apply. @returns {Entry[]} */
function issues(/** @type {unknown} */ json) {
  const rows = listOf(json);
  /** @type {Entry[]} */ const out = [];
  for (const r of rows) {
    const s = clean(r.symbol, 20).toUpperCase();
    const co = clean(r.companyName ?? r.company, 60) || s;
    const small = /SME/i.test(`${r.series ?? ""}${r.securityType ?? ""}`);
    const n = [r.issuePrice ? `price ${clean(r.issuePrice, 40)}` : "", small ? "SME" : ""].filter(Boolean).join(", ");
    for (const [key, word] of /** @type {const} */ ([["issueStartDate", "opens"], ["issueEndDate", "closes"]])) {
      const d = dayOf(r[key]);
      if (d && co) out.push({ d, k: "ipo", s: SYMBOL.test(s) ? s : undefined, c: `ipo-${s || co}-${word}`, t: `IPO ${word}: ${co}`, w: 1, co, n });
    }
  }
  return understood(out, rows);
}

/** The class of a foreign release, so that "CPI m/m", "Core CPI m/m" and "CPI y/y" are one line. @type {[RegExp, string, string, number][]} */
const CLASSES = [
  [/\b(fomc|federal funds rate|fed interest rate)\b/i, "rate", "Fed", 3],
  [/non-?farm|unemployment rate|average hourly earnings/i, "jobs", "jobs report", 3],
  [/\bppi\b|producer price/i, "ppi", "producer prices (PPI)", 2],
  [/\bpce\b/i, "pce", "PCE inflation and spending", 2],
  [/\bcpi\b|consumer price|inflation rate/i, "cpi", "inflation (CPI)", 3],
  [/\bgdp\b/i, "gdp", "GDP", 2],
  [/retail sales/i, "retail", "retail sales", 2],
  [/\bism\b|\bpmi\b/i, "pmi", "PMI", 1],
  [/jobless claims/i, "claims", "jobless claims", 1],
  [/refinancing rate|policy rate|interest rate decision|bank rate|cash rate/i, "rate", "rate decision", 2],
];
/** @type {Record<string, [string, string, string]>} */
const PLACES = { USD: ["us", "us", "US"], US: ["us", "us", "US"], INR: ["india", "in", "India"], IN: ["india", "in", "India"], EUR: ["world", "eu", "Euro area"], EU: ["world", "eu", "Euro area"], EA: ["world", "eu", "Euro area"], GBP: ["world", "gb", "UK"], GB: ["world", "gb", "UK"], UK: ["world", "gb", "UK"], JPY: ["world", "jp", "Japan"], JP: ["world", "jp", "Japan"], CNY: ["world", "cn", "China"], CN: ["world", "cn", "China"], ALL: ["world", "all", "World"] };
const has = (/** @type {unknown} */ x) => x !== null && x !== undefined && String(x).trim() !== "";
/** Releases of any kind → one entry a day and class. @param {{ ms: number, place: string, title: string, impact: string, forecast?: unknown, previous?: unknown, actual?: unknown, unit?: unknown }[]} rows @returns {Entry[]} */
function releases(rows) {
  /** @type {Map<string, Entry>} */ const by = new Map();
  for (const r of rows) {
    const p = PLACES[r.place];
    const high = /high/i.test(r.impact);
    // the US by what matters there at all, India by everything, the rest of the world by what is marked high
    if (!p || !r.title || !(high || ["us", "india"].includes(p[0])) || /^(low|none|holiday)$/i.test(r.impact || "none")) continue;
    // what comes after midnight belongs to the evening before, as a trader counts it
    const night = new Date(r.ms + 5.5 * 3600000).getUTCHours() < 5;
    const s = new Date(r.ms + (night ? -18.5 : 5.5) * 3600000).toISOString();
    const hour = new Date(r.ms + 5.5 * 3600000).toISOString().slice(11, 16);
    const hit = CLASSES.find(([re]) => re.test(r.title));
    const c = `${p[1]}-${hit ? hit[1] : r.title.toLowerCase().replace(/[^a-z]+/g, "-").slice(0, 30)}`;
    const u = has(r.unit) && String(r.unit).length < 4 ? String(r.unit) : "";
    const figs = [has(r.actual) ? `came ${r.actual}${u}` : "", has(r.forecast) ? `expected ${r.forecast}${u}` : "", has(r.previous) ? `last ${r.previous}${u}` : ""].filter(Boolean).join(", ");
    const line = figs ? `${r.title}: ${figs}` : "";
    const key = `${s.slice(0, 10)}|${c}`;
    const w = high ? (hit ? Math.max(2, hit[3]) : 2) : Math.min(2, hit ? hit[3] : 1);
    const e = by.get(key);
    if (!e) by.set(key, { d: s.slice(0, 10), k: p[0], c, t: hit ? `${p[2]} ${hit[2] === "Fed" ? "Fed decision" : hit[2]}` : `${p[2]}: ${clean(r.title, 70)}`, w, at: hour, ...(night ? { night } : {}), more: line ? [line] : [] });
    else {
      e.w = Math.max(e.w, w);
      if (line && e.more && e.more.length < 6 && !e.more.includes(line)) e.more.push(line);
    }
  }
  return [...by.values()].map(({ more = [], ...e }) => ({ ...e, ...(more.length ? { n: clean(more.join("; "), 400) } : {}) }));
}
/** The week's releases, as Forex Factory gives them out for others to use (its weekly export). @returns {Entry[]} */
function week(/** @type {unknown} */ json) {
  const rows = listOf(json);
  const list = rows.map((r) => ({ ms: Date.parse(String(r.date)), place: String(r.country || "").toUpperCase(), title: clean(r.title, 80), impact: String(r.impact || ""), forecast: r.forecast, previous: r.previous })).filter((r) => Number.isFinite(r.ms));
  understood(list, rows);
  return releases(list);
}
/** FMP's economic calendar (its times are UTC). @returns {Entry[]} */
function economy(/** @type {unknown} */ json) {
  const rows = listOf(json);
  const list = rows.map((r) => ({ ms: Date.parse(`${String(r.date).replace(" ", "T")}${/Z|[+-]\d\d:\d\d$/.test(String(r.date)) ? "" : "Z"}`), place: String(r.country || "").toUpperCase(), title: clean(r.event, 80), impact: String(r.impact || ""), forecast: r.estimate, previous: r.previous, actual: r.actual, unit: r.unit })).filter((r) => Number.isFinite(r.ms));
  understood(list, rows);
  return releases(list);
}

/** The US results an Indian trader meets the next morning: the largest companies, and the Indian ones listed there. @type {Record<string, string>} */
const US_NAMES = { AAPL: "Apple", MSFT: "Microsoft", NVDA: "Nvidia", AMZN: "Amazon", GOOGL: "Alphabet", META: "Meta", TSLA: "Tesla", AVGO: "Broadcom", NFLX: "Netflix", AMD: "AMD", MU: "Micron", TSM: "TSMC", ORCL: "Oracle", JPM: "JPMorgan", BAC: "Bank of America", GS: "Goldman Sachs", C: "Citigroup", ACN: "Accenture (IT services)", CTSH: "Cognizant (IT services)", IBM: "IBM", INFY: "Infosys (ADR)", WIT: "Wipro (ADR)", HDB: "HDFC Bank (ADR)", IBN: "ICICI Bank (ADR)", RDY: "Dr Reddy's (ADR)" };
/** FMP's earnings calendar → those names only. @returns {Entry[]} */
function usResults(/** @type {unknown} */ json) {
  const rows = listOf(json);
  /** @type {Map<string, Entry>} */ const out = new Map();
  for (const r of rows) {
    const s = String(r.symbol || "");
    const d = String(r.date || "").slice(0, 10);
    if (US_NAMES[s] && /^\d{4}-\d\d-\d\d$/.test(d)) out.set(`${d}${s}`, { d, k: "us", c: `us-results-${s}`, t: `Results in the US: ${US_NAMES[s]}`, w: 2, n: has(r.epsEstimated) ? `expected EPS ${r.epsEstimated}` : "" });
  }
  return [...out.values()];
}
/** The days the US market is shut or closes early (the exchange's own list, holidays/service.js). @returns {Entry[]} */
function usHolidays(/** @type {{ date: string, name: string, kind: string }[]} */ entries) {
  return entries.map((e) => (e.kind === "closed" ? { d: e.date, k: "us", c: "us-closed", t: `US market closed: ${clean(e.name, 50)}`, w: 2 } : { d: e.date, k: "us", c: "us-closed", t: `US market closes early: ${clean(e.name, 50)}`, w: 1, at: inIndia(e.date, "13:00", "America/New_York").at }));
}

module.exports = { dayOf, meetings, actions, issues, week, economy, usResults, usHolidays, releases, RESCALED };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./schedule").Entry} Entry */
