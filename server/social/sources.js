"use strict";
// The news hub's source registry: what can be read, and how often at most. The owner adds, pauses and removes sources on the page; this file is
// only what the list starts with and what is offered.
//
// Every address is the publisher's own feed, an exchange's or regulator's feed, or a page that names its feed (the kind "site", read only where
// the site's robots.txt allows it). A subscription site is read through its public feed only. Nothing here is a login, a paywall or a search of
// a page. `hub: true`: shown and alerted on, but not counted in the desk's news signal until it has been measured to help (social/service.js).

/** @typedef {{ type: string, value: string, label: string, group: string, lang?: string, everyMin?: number, on?: boolean, hub?: boolean }} Preset */

/** Minutes between two reads of one source at the least. An exchange's own feed may be asked every minute; X's API has its own limits. @type {Record<string, number>} */
const MIN_EVERY = { rss: 3, site: 5, google: 5, youtube: 10, reddit: 5, x: 15 };
const EXCHANGE = /(^|\.)(nseindia|bseindia)\.com$/;
function minEvery(/** @type {string} */ type, /** @type {string} */ value) {
  try {
    if (type === "rss" && EXCHANGE.test(new URL(value).hostname)) return 1;
  } catch (_) {
    /* not an address */
  }
  return MIN_EVERY[type] || 15;
}

/** The sources the desk had before the hub. The ones marked on are there at the start; the rest are offers. @type {Preset[]} */
const PRESETS = [
  { type: "google", value: "Nifty Sensex stock market", label: "Google News · Nifty & Sensex", group: "press", on: true },
  { type: "google", value: "NSE BSE shares results", label: "Google News · results & shares", group: "press", on: true },
  { type: "google", value: "RBI SEBI policy India markets", label: "Google News · RBI & SEBI", group: "press", on: true },
  { type: "google", value: "FII DII flows Indian equities", label: "Google News · FII / DII flows", group: "press" },
  { type: "rss", value: "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms", label: "Economic Times · Markets", group: "press", on: true },
  { type: "rss", value: "https://www.livemint.com/rss/markets", label: "Mint · Markets", group: "press", on: true },
  { type: "reddit", value: "IndianStreetBets", label: "Reddit · r/IndianStreetBets", group: "social" },
  { type: "reddit", value: "IndiaInvestments", label: "Reddit · r/IndiaInvestments", group: "social" },
  ...["NSEIndia", "BSEIndia", "RBI", "SEBI_India", "FinMinIndia", "CNBCTV18Live", "CNBC_Awaaz", "ZeeBusiness", "ETMarkets", "ETNOWlive", "moneycontrolcom", "NDTVProfitIndia", "livemint", "bsindia"].map((h) => ({ type: "x", value: h, label: `X · @${h}`, group: "social" })),
];

/** The hub's own sources (2 Jan 2027), all switched on once by `startHub`. @type {Preset[]} */
const HUB = [
  { type: "rss", value: "https://nsearchives.nseindia.com/content/RSS/Circulars.xml", label: "NSE · circulars", group: "official", everyMin: 2 },
  { type: "rss", value: "https://www.bseindia.com/data/xml/notices.xml", label: "BSE · notices", group: "official", everyMin: 2 },
  { type: "rss", value: "https://www.sebi.gov.in/sebirss.xml", label: "SEBI", group: "official", everyMin: 5 },
  { type: "rss", value: "https://www.moneycontrol.com/rss/latestnews.xml", label: "Moneycontrol · Latest", group: "press" },
  { type: "rss", value: "https://www.moneycontrol.com/rss/marketreports.xml", label: "Moneycontrol · Market reports", group: "press", everyMin: 5 },
  { type: "rss", value: "https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms", label: "Economic Times · Stocks", group: "press" },
  { type: "rss", value: "https://www.business-standard.com/rss/markets-106.rss", label: "Business Standard · Markets", group: "press" },
  { type: "rss", value: "https://www.livemint.com/rss/companies", label: "Mint · Companies", group: "press", everyMin: 5 },
  { type: "rss", value: "https://www.thehindubusinessline.com/markets/feeder/default.rss", label: "BusinessLine · Markets", group: "press" },
  { type: "rss", value: "https://www.financialexpress.com/market/feed/", label: "Financial Express · Market", group: "press", everyMin: 5 },
  { type: "rss", value: "https://feeds.feedburner.com/ndtvprofit-latest", label: "NDTV Profit · Latest", group: "press", everyMin: 5 },
  { type: "rss", value: "https://www.cnbctv18.com/commonfeeds/v1/cne/rss/market.xml", label: "CNBC-TV18 · Market", group: "press" },
  { type: "rss", value: "https://hindi.cnbctv18.com/commonfeeds/v1/hin/rss/market.xml", label: "CNBC Awaaz · बाज़ार", group: "press", lang: "hi", everyMin: 5 },
  { type: "site", value: "https://www.zeebiz.com/", label: "Zee Business", group: "press" },
  { type: "site", value: "https://www.etnownews.com/", label: "ET Now", group: "press" },
  { type: "google", value: "site:reuters.com India markets", label: "Reuters · India (by Google News)", group: "wire", everyMin: 10 },
  { type: "rss", value: "https://feeds.bloomberg.com/markets/news.rss", label: "Bloomberg · Markets", group: "wire", everyMin: 5 },
  { type: "rss", value: "https://www.economist.com/finance-and-economics/rss.xml", label: "The Economist · Finance", group: "wire", everyMin: 60 },
  { type: "rss", value: "https://www.ft.com/markets?format=rss", label: "Financial Times · Markets", group: "wire", everyMin: 15 },
  ...[["CNBC-TV18", "CNBC-TV18"], ["CNBCAwaaz", "CNBC Awaaz"], ["ZeeBusiness", "Zee Business"], ["ETNOW", "ET Now"], ["NDTVProfitIndia", "NDTV Profit"], ["moneycontrol", "Moneycontrol"]].map(([h, n]) => ({ type: "youtube", value: `@${h}`, label: `YouTube · ${n}`, group: "video", everyMin: 15 })),
  // 2 Jan 2027, after the first live reading: these publishers' own feeds gave no feed, or nothing new; Google News lists the same pages
  ...SPARES(),
].map((p) => ({ ...p, hub: true }));

/** What the second start of the hub adds, for an installation that had the first list. @returns {Preset[]} */
function SPARES() {
  return [
    { type: "google", value: "site:rbi.org.in", label: "RBI (by Google News)", group: "official", everyMin: 5 },
    { type: "google", value: "site:moneycontrol.com markets", label: "Moneycontrol (by Google News)", group: "press", everyMin: 5 },
    { type: "google", value: "site:financialexpress.com market", label: "Financial Express (by Google News)", group: "press", everyMin: 5 },
    { type: "google", value: "site:zeebiz.com", label: "Zee Business (by Google News)", group: "press", everyMin: 5 },
    { type: "google", value: "site:hindi.cnbctv18.com", label: "CNBC Awaaz (by Google News)", group: "press", lang: "hi", everyMin: 10 },
  ].map((p) => ({ ...p, hub: true }));
}
/** The addresses those stand in for: switched off on that second start, if they have still given nothing (RBI's now lead to its home page). */
const DEAD = ["https://rbi.org.in/pressreleases_rss.xml", "https://rbi.org.in/notifications_rss.xml", "https://www.moneycontrol.com/rss/latestnews.xml", "https://www.moneycontrol.com/rss/marketreports.xml", "https://www.financialexpress.com/market/feed/", "https://www.zeebiz.com/", "https://hindi.cnbctv18.com/commonfeeds/v1/hin/rss/market.xml"];

module.exports = { PRESETS, HUB, SPARES, DEAD, MIN_EVERY, minEvery };
