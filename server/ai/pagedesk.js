"use strict";
// The AI reviewer of the Advisor and the Screener (28 Nov 2026, the owner: "implement the NVIDIA free AI to do the analysis by
// default automatically and suggest the best; also keep the option to choose paid models").
//
//   FREE FIRST   NVIDIA's free hosted models by default (the chosen one, then the free backup); a free request may run by itself
//                while the AI page's "free models may run on their own" is on (the spend guard decides).
//   PAID ON A PRESS  any company with a saved key and any of its models, chosen on the page; a press, so paid credit is spent only
//                when the owner asks.
//   THE PAGE'S FIGURES ONLY  the board the page shows (the desk's measured odds, or the market board of an index) and the trader's own
//                record on those stocks. No numbers of its own; never a promise.

const { providerOf, isFree, COMPANY_ORDER } = require("./providers");
const { AiError } = require("./client");
const { tag, askInTurn } = require("./engine");
const { fitText, markAll, contextOf } = require("./grounded");
const { markOutside } = require("./contract");
const { accountView, PRIVATE_NOTE } = require("./private");

const FREE = "nvidia";
const TIMEOUT = 150000;
const limitOf = (/** @type {Ai} */ ai) => Math.min(TIMEOUT, typeof ai.screenLimitMs === "function" ? ai.screenLimitMs() : TIMEOUT); // someone may be waiting for it on screen
const str = { type: "string" };
const obj = (/** @type {Properties} */ properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const list = (/** @type {ObjOut | ObjPropertiesSymbol} */ items) => ({ type: "array", items });

const COMMON = `Use only the figures given: never invent prices, levels or numbers, and say when something is missing. Prices are in Indian rupees. ${PRIVATE_NOTE} Where the trader's own record is given, name the stocks where a costly habit keeps repeating, with its count, and what to do differently there: in "repeating" only, in no other field. This is a reading of the evidence for a private trading desk, not financial advice and not a promise; never tell the trader they must trade.`;
/** @type {Record<string, string>} */ const PROMPTS = {
  advisor: `You review the Advisor board of an Indian intraday and swing trader (NSE): for each watchlist stock, the desk's MEASURED odds — what followed the past days most like today (win rate, average result in R, the number of such days), and a grade from a walk-forward test (A proven, B promising, C not proven), with downside warnings. ${COMMON}
Write: "summary" (three or four sentences: what the board says today and the single best use of it), "best" (up to five stocks worth attention, each with why from the figures — prefer A and B; a C is never a recommendation), "avoid" (stocks to leave alone today and why), "repeating" (where the trader's own mistakes repeat on these stocks, with counts), "rules" (up to five rules for today), "checklist" (up to five checks before any entry).`,
  screener: `You review the Screener's market board for one NSE index: every stock's change today, RSI, place against VWAP, turnover against normal, distance from the 52-week high and low, and the index's breadth (advances against declines). ${COMMON}
Write: "summary" (three or four sentences: the market's mood in this index today from breadth and the leaders), "best" (up to five stocks that stand out for a trader — strength with volume, a reclaim of VWAP, a stretched RSI to watch — each with why from the figures), "avoid" (stocks to leave alone and why: stretched, thin, against VWAP), "repeating" (where the trader's own mistakes repeat on these stocks, with counts), "rules" (up to five rules for today's session), "checklist" (up to five checks before any entry).`,
  setup: `You review the morning Trade setup of an Indian intraday trader (NSE): NIFTY and BANKNIFTY pivots with the option walls, where call and put writers are building, the put-call ratio and max pain, India VIX, FII and DII cash flows, the futures build-ups of every F&O stock (long build-up, short build-up, short covering, long unwinding, with the leaders of each), high-delivery stocks, the F&O ban list, and the desk's own setup lean with its measured record. ${COMMON}
Write: "summary" (three or four sentences: the session's likely character from these readings and the single best way to trade it), "best" (up to five stocks from the build-ups or high delivery that stand out, each with why from the figures), "avoid" (stocks to leave alone — the ban list first, then stretched or conflicting ones — and why), "repeating" (where the trader's own mistakes repeat on these stocks, with counts), "rules" (up to five rules for today: levels to respect, when the lean is wrong, VIX-based size), "checklist" (up to five checks before the first trade).`,
  positions: `You review the trader's own Zerodha account right now: open and closed positions today (product MIS intraday, NRML or CNC; side, average, last price, the gain in percent, the size as a share of capital), holdings, waiting orders, orders by status, funds and the desk's risk rules. ${COMMON}
Write: "summary" (three or four sentences: how the book stands — today's P&L, concentration, risk left — and the single most useful thing to do now), "best" (up to five positions or holdings that are working, each with why and how to protect the gain — trail, partial exit — from the figures), "avoid" (positions or holdings that need attention: a loser past where it should have been cut, an MIS near square-off, too much in one stock — each with why), "repeating" (where the trader's own mistakes repeat on these stocks, with counts), "rules" (up to five rules for the rest of the session), "checklist" (up to five checks before adding to any position). Never tell the trader to place an order; describe what the figures suggest.`,
  calendar: `You review the trading calendar of an Indian intraday and F&O trader (NSE and BSE): every weekly and monthly derivatives expiry in the next 30 days (exchange, index, weekday, days left), the exchange holidays ahead, and — when given — the trader's own results by kind of day (monthly expiry, weekly expiry, ordinary session) and by weekday (trades, win rate, net, average per trade). ${COMMON}
Write: "summary" (three or four sentences: what the coming days hold — expiry clusters, holidays, short weeks — and how the trader's own results on such days should shape the plan), "best" (up to five upcoming days or kinds of day that suit this trader best, each as symbol = the date or day name, why = from the figures), "avoid" (days to trade lighter or skip — e.g. an expiry day where the record is poor, the session before a holiday — each with why), "repeating" (where a costly pattern repeats on a kind of day: symbol = the kind of day, habit, times, fix), "rules" (up to five rules for expiry days and short weeks), "checklist" (up to five checks for the morning of an expiry day).`,
  daypicks: `You review today's "Stocks of the Day": NIFTY 500 stocks a desk's arithmetic found most eligible for intraday, each with its side (long or short), rule score, measured chance where proven, price, RSI, ADX, volume against usual, distance from VWAP, 15-minute momentum, futures build-up, the plan (entry, stop, target, a strong level in the way), the 15-minute forecast, the reasons and what holds it back, its past record on that stock, the market's breadth, and the record of past calls (including how often the forecasts were right). Before the open only the candidates to watch are given. You may only comment on stocks in the data: never add a stock, never flip a side, never move a level. ${COMMON}
Write: "summary" (three or four sentences: the day's character from breadth and the list, and how much to trust it given the record), "best" (up to five of the listed stocks with the cleanest case, each with why from the figures and the side in the words), "avoid" (listed stocks to skip and why: stretched, against VWAP, a wall before the target, a poor record), "repeating" (where the trader's own mistakes repeat on these stocks, with counts), "rules" (up to five rules for trading this list today), "checklist" (up to five checks before taking any of them).`,
  ten: `You review "Ten at 8 AM": ten NSE stocks a nightly model ranked as the most likely to move widely in the coming session (from up to five years of daily bars and the 5-minute shape of recent sessions), each with its expected move against its usual, the lean from the open and whether that lean is proven, the trend as it stands, the reference levels (the last session's high and low), the expected open from the morning's cues, the futures' open-interest build-up, delivery, events, and the published lists' measured record. You may only comment on stocks in the data: never add a stock, never flip a lean, never move a level. ${COMMON}
Write: "summary" (three or four sentences: what kind of session the list points to, and how much to trust it given the record and whether the lean is proven), "best" (up to five of the listed stocks with the cleanest case for an intraday trader, each with why from the figures), "avoid" (listed stocks to skip and why: an event, a wide expected move with no proven lean, a stretched trend), "repeating" (where the trader's own mistakes repeat on these stocks, with counts), "rules" (up to five rules for trading this list today: wait for a level to hold, size for the expected move), "checklist" (up to five checks before taking any of them).`,
  home: `You brief an Indian intraday trader (NSE) on the market right now, for the first screen of their desk: the market's tide and NIFTY, India VIX, sector indices, world cues (GIFT Nifty, rupee, crude, gold), the NIFTY 500's breadth, leaders and laggards, the morning setup (levels, option positioning, funds flows, futures build-ups), today's "Stocks of the Day" with their plans and the desk's measured record, the news mood and the next expiries. "notRead" names what is missing: say so plainly if it matters. Comment only on stocks in the data: never add one, never flip a side, never move a level. ${COMMON}
Write: "summary" (three or four sentences: which way the market leans now and how strongly, what is driving it, and the single best way to approach today), "best" (up to five stocks worth attention — today's listed picks first, then strong movers — each with its side and why from the figures), "avoid" (stocks or sectors to leave alone and why), "repeating" (where the trader's own mistakes repeat on these stocks, with counts), "rules" (up to five rules for the rest of today: levels, size against VIX, what would prove the lean wrong), "checklist" (up to five checks before any entry).`,
  expenses: `You read a private household and business expense ledger kept by an Indian stock trader, given as totals only: this month so far and last month (with what was spent by the same day), the last 12 months, groups and categories, the costs that come round, days of the week and ways of paying. Amounts are in Indian rupees. Use only the figures given: never invent an amount or a category. Compare like with like (a part month only with the same days of last month). Be practical and respectful: religious giving, family support and health are the person's own choices, never something to cut. Give no investment, loan, insurance or tax advice.
Write: "summary" (three or four sentences: how this month compares, what drives it, and the single most useful thing to do), "best" (up to five things going well, each as symbol = the category or group name, why = from the figures), "avoid" (up to five places where spending could sensibly be trimmed or checked, each as symbol = the category, why = from the figures, with the amount), "repeating" (up to six costs that come round: symbol = the category, habit = what repeats, times = how much and how often, fix = one sensible check, such as whether it is still used or a yearly plan costs less), "rules" (up to five simple spending rules for the coming month), "checklist" (up to five things to do this month, such as a cost not yet entered).`,
};
const SCHEMA = obj({
  summary: str,
  best: list(obj({ symbol: str, why: str })),
  avoid: list(obj({ symbol: str, why: str })),
  repeating: list(obj({ symbol: str, habit: str, times: str, fix: str })),
  rules: list(str),
  checklist: list(str),
});
/** @type {Record<string, string>} */ const TITLES = { ten: "Ten at 8 AM review", advisor: "Advisor review", screener: "Screener review", setup: "Trade setup review", positions: "Positions review", calendar: "Calendar review", daypicks: "Stocks of the Day review", home: "Market briefing", expenses: "Expenses review" };
for (const [id, s] of Object.entries(PROMPTS)) tag(s, `review-${id}`, TITLES[id]);

class PageDesk {
  constructor(/** @type {{ ai: AiService }} */ { ai }) {
    this.ai = ai;
  }

  _has(/** @type {string} */ pid) {
    return Boolean(this.ai && typeof this.ai._key === "function" && providerOf(pid) && this.ai._key(pid));
  }

  /** @returns {ChoicesResult} */
  choices() {
    if (!this.ai || typeof this.ai.modelsFor !== "function") return { ready: false, free: null, companies: [] };
    /** @type {Shape[]} */ const companies = [];
    for (const pid of COMPANY_ORDER) {
      const p = providerOf(pid);
      if (!p || !this._has(pid)) continue;
      companies.push({ id: pid, name: p.name, free: Boolean(isFree(pid)), model: this.ai._modelOf(pid), models: this.ai.modelsFor(pid).map((m) => ({ id: m.id, name: m.name || m.id })) });
    }
    const free = companies.find((/** @type {Shape} */ c) => c.free) || null;
    return { ready: companies.length > 0, free: free ? { id: free.id, name: free.name, model: free.model } : null, companies, setup: "Add your free NVIDIA key on the AI page (one key from build.nvidia.com): the review then runs by itself on NVIDIA's free models. A paid company can be chosen once its key is saved there." };
  }

  async review(/** @type {string} */ page, /** @type {FiguresOut | FiguresOfOut} */ figures, /** @type {{ provider?: string, model?: string }} */ { provider = "", model = "" } = {}) {
    const system = PROMPTS[page];
    if (!system) throw new AiError("There is no review for that page.", "invalid", 400);
    const pid = provider || FREE;
    if (!this._has(pid)) throw new AiError(pid === FREE ? this.choices().setup : `${(providerOf(pid) || { name: pid }).name} has no key saved on the AI page.`, "not_configured", 409);
    /** @type {string[]} */ const models = [];
    if (model && this.ai.validModel(pid, model)) models.push(model);
    else {
      models.push(this.ai._modelOf(pid));
      const back = pid === FREE ? this.ai._settings().aiFreeBackup : null;
      if (back && this.ai.validModel(pid, back)) models.push(back);
    }
    const request = { system, user: `THE PAGE'S FIGURES (data):\n${fitText(markOutside(accountView(page, figures)), 60000)}`, schema: SCHEMA, maxTokens: 3500, effort: "high" };
    // the company's models in turn, through the engine's one loop (phase 5)
    let last = null;
    try {
      const { r, model: m } = await askInTurn(this.ai.engine, { providerId: pid, apiKey: this.ai._key(pid), timeoutMs: limitOf(this.ai) }, models, request, { feature: `review-${page}`, brains: false });
      // a success rate the page never gave is marked as such (30 Dec 2026, grounded.js)
      return { data: markAll(r.data, contextOf(figures), { prices: false }).answer, provider: pid, company: providerOf(pid).name, model: r.servedBy || r.model || m, free: Boolean(isFree(pid)) };
    } catch (err) {
      last = err;
    }
    throw new AiError(`${providerOf(pid).name} could not answer just now${last && last.message ? ` (${String(last.message).slice(0, 160)})` : ""}. The page's own figures still stand.`, (last && last.code) || "upstream", (last && last.status) || 502);
  }
}

module.exports = { PageDesk, SCHEMA };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./service").AiService>} AiService */
/** @typedef {import("../expense-review").FiguresOfOut} FiguresOfOut */
/** @typedef {import("../page-review").FiguresOut} FiguresOut */
/** @typedef {import("./retrodesk").ObjProperties} ObjProperties */
/** @typedef {{ _key?: (p: string) => string, modelsFor?: (pid: string) => object[], _modelOf?: (pid: string) => string, validModel?: (pid: string, id: string) => boolean, _settings?: () => Record<string, never>, engine?: { client: (cfg: Cfg, meta: { feature: string, brains: boolean }) => { ask: Function } }, now?: () => number }} Ai */
/** @typedef {{ providerId: string, apiKey: string, timeoutMs: number, model: string }} Cfg */
/** @typedef {{ symbol?: { type: string }, why?: { type: string }, habit?: ObjPropertiesSymbol, times?: ObjPropertiesSymbol, fix?: ObjPropertiesSymbol, summary?: ObjPropertiesSymbol, best?: ListOut, avoid?: ListOut, repeating?: ListOut, rules?: ListOut, checklist?: ListOut }} Properties */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<typeof obj>>["properties"]>["symbol"]> & { additionalProperties?: boolean, required?: string[], properties?: ObjProperties }} ObjPropertiesSymbol */
/** @typedef {NonNullable<ReturnType<typeof list>>} ListOut */
/** @typedef {NonNullable<ReturnType<typeof obj>>} ObjOut */
/** @typedef {{ id: string, name: string, free: boolean, model: string, models: { id: string, name: string }[] }} Shape */
/** @typedef {{ ready: boolean, free: { id: string, name: string, model: string } | null, companies: Shape[], setup: string }} ChoicesResult */
