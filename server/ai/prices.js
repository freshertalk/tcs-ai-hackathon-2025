"use strict";
// What a model request costs, as an ESTIMATE in US dollars (the currency the AI companies bill in). One table, used by the
// need-based AI's meter (ai/need.js) and the Chat Trade evaluation tool.
//
// The figures are list prices per million tokens as they stood when this was written (the same ones the AI page shows beside
// each Claude model). A model that is not in the table has no estimate: the meter then shows its tokens and says the price is
// not on file — it never guesses. Free hosted models cost nothing. Edit the table when a price changes.

const { isFree } = require("./providers");

// $ per million tokens: input, output, cache read
/** @type {Record<string, number[]>} */ const PRICES = {
  "claude-fable-5-2": [8, 40, 0.8],
  "claude-opus-5-6": [4, 20, 0.2], // 1 Jan 2027: chosen on the AI page from Anthropic's own list, but not priced here: every request counted double, and the day's limit came at half
  "claude-opus-5-5": [4, 20, 0.2],
  "claude-sonnet-5-6": [2, 10, 0.1],
  "claude-sonnet-5-5": [2, 10, 0.1],
  "claude-haiku-5-5": [0.1, 0.5, 0.01],
  "deepseek-v4-pro": [1.32, 3.96, 0.044], // published figures differ (1 Jan 2027): the highest is used, so the day's limit errs early, never late
};
// $ per web search the model runs (the search tool is billed per search, on top of the tokens)
const CACHE_WRITE = 1.25; // putting a prompt in the company's cache costs a quarter more than reading it in
const SEARCH_USD = { anthropic: 0.01 };

const { num } = require("../figures");

/** Returns [input, output, cacheRead] in $ per million tokens, or null when the price is not on file */
function priceOf(/** @type {string} */ model) {
  return PRICES[String(model || "")] || null;
}

/**
 * The estimated cost of one request.
 * @param usage - { input, output, cacheRead, searches } (tokens and searches)
 * Returns { usd, priced } — usd is null when the model's price is not on file (priced: false); 0 for a free model
 */
function costOf(/** @type {{ provider?: string, model?: string, usage?: Usage }} */ { provider = "", model = "", usage = {} } = {}) {
  if (provider && isFree(provider)) return { usd: 0, priced: true, free: true };
  const p = priceOf(model);
  const searches = num(usage.searches) ? usage.searches : 0;
  const perSearch = /** @type {Record<string, number>} */ (SEARCH_USD)[provider];
  if (!p || (searches > 0 && !num(perSearch))) return { usd: null, priced: false, free: false };
  const usd = ((usage.input || 0) * p[0] + (usage.cacheWrite || 0) * p[0] * CACHE_WRITE + (usage.output || 0) * p[1] + (usage.cacheRead || 0) * p[2]) / 1e6 + searches * (perSearch || 0);
  return { usd: Math.round(usd * 10000) / 10000, priced: true, free: false };
}

/**
 * What a request counts against the day's limit (30 Dec 2026): its estimated cost, or — when the model's price is not on file — the
 * same tokens at the dearest price on file. A limit that left those requests out would be no limit.
 * Returns { usd, assumed: true when the price was not on file }
 */
function countedCost(/** @type {{ provider?: string, model?: string, usage?: Usage }} */ { provider = "", model = "", usage = {} } = {}) {
  const c = costOf({ provider, model, usage });
  if (c.priced) return { usd: c.usd, assumed: false };
  const top = Object.values(PRICES).reduce((a, p) => (p[1] > a[1] ? p : a), [0, 0, 0]);
  const usd = ((usage.input || 0) * top[0] + (usage.cacheWrite || 0) * top[0] * CACHE_WRITE + (usage.output || 0) * top[1] + (usage.cacheRead || 0) * top[2]) / 1e6 + (usage.searches || 0) * Math.max(...Object.values(SEARCH_USD));
  return { usd: Math.round(usd * 10000) / 10000, assumed: true };
}

module.exports = { countedCost, PRICES, priceOf, costOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ input?: number, output?: number, cacheRead?: number, cacheWrite?: number, searches?: number }} Usage */
