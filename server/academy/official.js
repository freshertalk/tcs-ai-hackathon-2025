"use strict";
// Where facts that CHANGE are confirmed (29 Nov 2026). The Academy never lets model text stand as the current lot size, expiry,
// charge, timing or rule: a chapter that touches one of these carries this hand-written card — what to confirm, the official
// page, and the date the link was looked at.
//
// LINKS: each says honestly how it was checked on AS_OF. "loaded" = the page was fetched and was the organisation's own;
// "unchecked" = it is the organisation's long-standing address, but the site refused or timed out an automated check.
// No rate, time, size or date of a rule is written here on purpose: it would go stale in this file too.

const AS_OF = "2026-11-29";

const L = (/** @type {string} */ name, /** @type {string} */ url, /** @type {string} */ by, /** @type {string} */ checked = "loaded") => ({ name, url, by, checked });

const LINKS = {
  nse: L("NSE India", "https://www.nseindia.com/", "NSE", "unchecked"),
  "nse-circulars": L("NSE exchange circulars", "https://www.nseindia.com/resources/exchange-communication-circulars", "NSE", "unchecked"),
  "nse-holidays": L("NSE trading holidays", "https://www.nseindia.com/resources/exchange-communication-holidays", "NSE", "unchecked"),
  niftyindices: L("NSE Indices (NIFTY factsheets and methodology)", "https://www.niftyindices.com/", "NSE Indices", "unchecked"),
  nseclearing: L("NSE Clearing", "https://www.nseclearing.in/", "NSE Clearing", "unchecked"),
  nseix: L("NSE International Exchange (GIFT NIFTY)", "https://www.nseix.com/", "NSE IX", "unchecked"),
  bse: L("BSE India", "https://www.bseindia.com/", "BSE", "unchecked"),
  bseindices: L("BSE Indices", "https://www.bseindices.com/", "BSE Index Services"),
  sebi: L("SEBI", "https://www.sebi.gov.in/", "SEBI"),
  "sebi-investor": L("SEBI investor website", "https://investor.sebi.gov.in/", "SEBI"),
  scores: L("SEBI SCORES (complaints)", "https://scores.sebi.gov.in/", "SEBI"),
  nsdl: L("NSDL", "https://nsdl.co.in/", "NSDL", "unchecked"),
  "nsdl-fpi": L("NSDL FPI monitor", "https://www.fpi.nsdl.co.in/", "NSDL", "unchecked"),
  cdsl: L("CDSL", "https://www.cdslindia.com/", "CDSL", "unchecked"),
  mcx: L("MCX", "https://www.mcxindia.com/", "MCX", "unchecked"),
  rbi: L("Reserve Bank of India", "https://www.rbi.org.in/", "RBI"),
  mospi: L("Ministry of Statistics (CPI, GDP)", "https://www.mospi.gov.in/", "MoSPI"),
  eaindustry: L("Office of the Economic Adviser (WPI)", "https://eaindustry.nic.in/", "Government of India", "unchecked"),
  budget: L("Union Budget", "https://www.indiabudget.gov.in/", "Ministry of Finance", "unchecked"),
  incometax: L("Income Tax Department", "https://www.incometax.gov.in/", "Government of India"),
  fed: L("US Federal Reserve", "https://www.federalreserve.gov/", "Federal Reserve"),
  "zerodha-charges": L("Zerodha: brokerage and charges", "https://zerodha.com/charges/", "Zerodha (a broker, not an authority)"),
  "zerodha-margin": L("Zerodha: margin calculator", "https://zerodha.com/margin-calculator/", "Zerodha (a broker, not an authority)"),
  tradingview: L("TradingView", "https://www.tradingview.com/", "TradingView"),
  kite: L("Zerodha Kite", "https://kite.zerodha.com/", "Zerodha"),
  sensibull: L("Sensibull", "https://sensibull.com/", "Sensibull"),
  opstra: L("Opstra", "https://opstra.definedge.com/", "Definedge"),
  chartink: L("Chartink", "https://chartink.com/", "Chartink"),
  moneycontrol: L("Moneycontrol", "https://www.moneycontrol.com/", "Moneycontrol", "unchecked"),
  screener: L("Screener.in", "https://www.screener.in/", "Screener"),
  tijori: L("Tijori Finance", "https://www.tijorifinance.com/", "Tijori Finance"),
};

/** The topics whose facts change: what to confirm, and where. */
/** @type {Record<string, { title: string, verify: string, links: string[] }>} */ const RULES = {
  ipo: { title: "IPO, FPO, OFS and SME rules", verify: "Application limits, lot values, allotment and listing timelines and SME IPO conditions.", links: ["sebi", "sebi-investor", "nse", "bse"] },
  regulators: { title: "Regulators, participants and their rules", verify: "Who regulates what, registration categories, shareholding rules and current SEBI regulations.", links: ["sebi", "sebi-investor", "nse", "bse", "nsdl", "cdsl"] },
  orders: { title: "Order types and order rules", verify: "Which order types the exchange and your broker accept today, and their conditions.", links: ["nse", "nse-circulars", "bse"] },
  indices: { title: "Index constituents and methodology", verify: "Current constituents, weights, number of stocks, selection rules, capping and review dates.", links: ["niftyindices", "bseindices"] },
  corporate: { title: "Corporate actions and their dates", verify: "Record dates, ex-dates, ratios and how each action is processed.", links: ["nse", "bse", "sebi-investor"] },
  circuits: { title: "Circuit breakers and price bands", verify: "Current trigger levels, halt durations and each stock's price band.", links: ["nse", "nse-circulars", "bse"] },
  results: { title: "Results and disclosure deadlines", verify: "Filing deadlines and the company's own filed results.", links: ["nse", "bse", "sebi"] },
  data: { title: "Market data and reports", verify: "Where each report is published, what time it appears and whether figures are provisional.", links: ["nse", "bse", "nsdl-fpi"] },
  lots: { title: "F&O lot sizes", verify: "Lot sizes are revised from time to time. Check the exchange's current contract list before any calculation with real money.", links: ["nse-circulars", "nse", "bse"] },
  expiry: { title: "Expiry days and contract cycles", verify: "Which contracts have weekly or monthly expiry and on which day. These have changed more than once.", links: ["nse-circulars", "nse", "bse", "sebi"] },
  margin: { title: "Margins, leverage and square-off", verify: "Current margin requirements, leverage limits, settlement of expiring contracts and your broker's square-off times.", links: ["nseclearing", "sebi", "zerodha-margin"] },
  charges: { title: "Charges and taxes", verify: "Brokerage, securities transaction tax, exchange charges, GST, stamp duty and income tax change. Check current rates.", links: ["zerodha-charges", "nse", "incometax"] },
  timings: { title: "Market timings", verify: "Current session times for each segment, including the closing auction and the post-market session.", links: ["nse", "nse-circulars", "bse", "mcx"] },
  holidays: { title: "Holidays and special sessions", verify: "This year's trading and settlement holidays and any Muhurat session time.", links: ["nse-holidays", "bse", "mcx"] },
  settlement: { title: "Settlement and auctions", verify: "The settlement cycle that applies to a security today, T+0 eligibility and auction rules.", links: ["nseclearing", "nse-circulars", "sebi"] },
  surveillance: { title: "Surveillance, deals and insider trading", verify: "Current ASM, GSM and trade-for-trade lists, bulk and block deal conditions and insider-trading regulations.", links: ["nse", "bse", "sebi"] },
  rbi: { title: "Policy rates and RBI decisions", verify: "The current repo rate, reverse repo rate, policy stance and meeting calendar.", links: ["rbi"] },
  "data-macro": { title: "Inflation and GDP figures", verify: "The latest CPI, WPI and GDP releases and their release calendar.", links: ["mospi", "eaindustry", "rbi"] },
  budget: { title: "Budget figures and tax changes", verify: "The current year's deficit figures and any tax change affecting investors.", links: ["budget", "incometax"] },
  fed: { title: "US rate decisions", verify: "The current US policy rate, meeting calendar and statements.", links: ["fed"] },
  gift: { title: "GIFT NIFTY", verify: "Trading hours, contract details and the live level.", links: ["nseix", "nse"] },
};

/** The Tools module's own links, beside its chapters. */
/** @type {Record<string, string[]>} */ const TOOL_LINKS = { m15c1: ["nse", "bse", "sebi", "sebi-investor"], m15c2: ["tradingview", "kite"], m15c3: ["sensibull", "opstra"], m15c4: ["chartink", "moneycontrol", "screener", "tijori"] };

const link = (/** @type {string} */ id) => (LINKS[id] ? { id, ...LINKS[id] } : null);

/** The cards a chapter carries. */
function cardsFor(/** @type {Chapter} */ chapter) {
  const out = (chapter.rules || []).filter((id) => RULES[id]).map((id) => ({ id, title: RULES[id].title, verify: RULES[id].verify, links: RULES[id].links.map(link).filter(Boolean), asOf: AS_OF }));
  const tools = TOOL_LINKS[chapter.id];
  if (tools) out.unshift({ id: "tools", title: "The sites this chapter is about", verify: "Features, plans and prices change; the site itself is the authority.", links: tools.map(link).filter(Boolean), asOf: AS_OF });
  return out;
}

/**
 * Does a piece of model-written text state something whose truth changes (a lot size, a charge, a timing, a rate, an expiry day)
 * with a figure? Then the page marks that block "confirm this at the official source".
 */
const CHANGING = /\b(lot size|expir(?:y|e|es|ed|ing)|stt|securities transaction tax|stamp duty|brokerage|gst|margin requirement|price band|circuit (?:breaker|limit|filter)|settlement cycle|repo rate|reverse repo|market (?:hours|timings?)|pre-open|session (?:runs|opens|closes|timings?))\b/i;
const FIGURE = /(\d{1,2}:\d{2}|\d+(?:\.\d+)?\s?(?:%|percent\b|am\b|a\.m|pm\b|p\.m)|\b(?:monday|tuesday|wednesday|thursday|friday)\b|\blot size\b[^.]{0,50}?\b(?:is|of|at)\s+\d+|₹\s?\d+\s+(?:per order|brokerage))/i;
function needsCheck(/** @type {string} */ text) {
  return String(text || "")
    .split(/(?<=[.!?])\s+|\n+/)
    .some((s) => CHANGING.test(s) && FIGURE.test(s));
}

module.exports = { AS_OF, LINKS, RULES, cardsFor, needsCheck, link };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./curriculum").ChFixedRow} ChFixedRow */
/** @typedef {NonNullable<ReturnType<typeof link>>} LinkOut */
/** @typedef {{ title: string, subs: { number: string, title: string }[], terms: string[], rules: string[], figures: string[], note: string, kind: string, fixed: ChFixedRow[], module: number, id: string, number: string }} Chapter */
