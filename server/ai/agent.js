"use strict";
// The desk agent: TradeAI works out for itself what it needs to read before it answers.
//
// TradeAI's first plan comes from the words of the question (tradeai.js `plan`). That is fast and
// free, but it only reads what the words name. The agent adds the step an analyst takes next:
//
//   SEED   what is free and nearly always matters is read without asking a model: for every stock
//          the trader HOLDS that the question touches — the exit coach's live reading of the
//          position, the tape (RSI, VWAP, Bollinger, volume, the order book), the level map with
//          each level's measured record — and, for any stock, what the desk's other AI features
//          have already found on it (the shared research: paid for once, read by all).
//   PLAN   the model is shown the question, the list of the desk's READERS and what has been read
//          so far, and names what else it needs (up to four readers a step).
//   READ   the desk runs those readers: its own engines, the broker (read-only, the owner only),
//          the day's replay, the level learner — and, when the thinking level allows it, the web.
//   AGAIN  up to the number of steps the thinking level gives; then the answer is written from
//          everything gathered.
//
// A reader returns facts; it never places an order. Readers that reach the broker, the flight deck
// or the learner are functions app.js hands in (`tradeai.desk`) — this folder cannot load them. How
// many steps run, whether the planner sees the data itself and whether the web may be searched are
// set by the thinking level, so the trader decides how many tokens a question may burn.

const { askOne } = require("./mixture");
const { markOutside } = require("./contract");
const { fitText } = require("./grounded");
const { outsideView, saidBefore, unpriced } = require("./private");

const AGENT_SYSTEM = `You are the planning step of TradeAI, the research agent of a private NSE (India) intraday trading desk. A trader has asked a question. The desk has READERS: functions that return facts from its own engines, from the broker (read-only) and, when offered, from the web. Some have been read already. Decide what ELSE has to be read before a senior analyst can answer well — then stop. You do not answer the question here.

Rules:
- Call a reader only when its facts would change or sharpen the answer. Never call one that ALREADY READ lists for the same stock. At most four calls in a step.
- A question about an open position (exit, hold, book, trail, stop, target, how is it doing): the facts that matter are "position" (the exit coach's live reading: its word, exit price, stop, target and reasons), "tape" (RSI, VWAP, Bollinger bands, volume, the order book) and "levels" (the level map, with how often each kind of level has held) for that stock. Read the ones that are missing.
- "shared" holds what the desk's other AI features have already found on a stock — paid for earlier. Read it before anything marked PAID.
- A reader marked PAID searches the web or asks another model: call it only when the question needs news, the reason for a move or a fact from outside the desk. At most one PAID call for the whole question.
- "symbol" is the NSE symbol in capitals for a reader that needs one, else "". "query" is the search text, or a date as YYYY-MM-DD, for a reader that takes one, else "".
- When nothing more is needed, return an empty "calls" list with "enough": true.
- "thought": one short plain sentence on what is missing and why. The trader sees it as the agent's step.`;

const STEP_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["thought", "calls", "enough"],
  properties: {
    thought: { type: "string" },
    calls: { type: "array", items: { type: "object", additionalProperties: false, required: ["tool", "symbol", "query"], properties: { tool: { type: "string" }, symbol: { type: "string" }, query: { type: "string" } } } },
    enough: { type: "boolean" },
  },
};

const WEB_SYSTEM = `You research one question for an NSE (India) intraday trading desk by searching the web. Report only what the sources say, with the date of each fact, in at most twelve short bullet points; say plainly when the sources disagree or when nothing relevant was found. Prefer exchange filings, company statements and established financial news. No advice, no forecast of your own, no promise.`;

// the readers: `via` names a block the first plan already knows how to gather (tradeai.js `gather`)
const READERS = [
  { id: "shared", needs: "symbol", about: "What the desk's AI features have already found on this stock (AI Live, AI Research, the exit advisor and its checked exit levels, the position coach, TradeAI): summary, call, prices, how old, and whether the price has moved since. Free." },
  { id: "position", needs: "symbol", owner: true, about: "The exit coach's live reading of the trader's OPEN position in this stock: HOLD / TIGHTEN / BOOK PART / EXIT NOW, exit pressure, the price to exit at, the stop, the next target, why leave and why stay, the P&L and its best, the order book, and the AI's checked exit levels. Leave symbol empty for every open position." },
  { id: "tape", needs: "symbol", about: "Today's tape for the stock from its 1-minute bars: RSI on 1 and 5 minutes with divergence, VWAP and its bands, Bollinger bands (%B, squeeze, a close outside), volume against the usual and its biggest minute, momentum over 3–30 minutes, 5-minute price action, and the live quote with the bid, the offer and who holds the order book." },
  { id: "levels", needs: "symbol", about: "The desk's level map around the price: every level above and below (day and previous-day highs and lows, VWAP, pivots, swings, round numbers, Bollinger bands, order walls), its strength, how often the price stopped at levels of that kind and, apart from it, what a trade from them made after charges (the level learner's record; only the second says whether a level is worth trading) and the odds of a touch before {{square-off}}." },
  { id: "learned", needs: "symbol", about: "What the desk has measured from its own history: what a trade from each kind of level made after charges and whether that is proven; how often each kind held or broke (overall, for this stock, by time of day, by volume, by RSI, inside or outside the Bollinger band, by order book), and the record of the AI's exit levels. Symbol may be empty." },
  { id: "snapshot", needs: "symbol", via: ["snapshot"], about: "The desk's engines on the stock: the live intraday call, the multi-timeframe verdict, the ladder of levels, daily indicators, candlestick patterns, the stock's habits and the measured odds of today's set-ups." },
  { id: "outlook", needs: "symbol", via: ["snapshot", "outlook"], about: "The next-session outlook for the stock: lean, range, pivots and scenarios (with the snapshot)." },
  { id: "plan", needs: "symbol", via: ["plan"], about: "The desk's intraday plan for the stock with its measured record." },
  { id: "forecast", needs: "symbol", via: ["forecast"], about: "The desk's consensus level forecast for about 5 and 15 minutes ahead: the price, the likely band, the chance of a rise and its strength, the level likely touched first above and below, the parts it was blended from (the 15-minute forecaster, the evidence desk, the early calls, the order book) and its checked record against the forecaster alone. Free." },
  { id: "delivery", needs: "symbol", via: ["delivery"], about: "NSE's delivery data for the last sessions (published after each close, never today's): the share of traded quantity taken for delivery, its 20-session average and trend, volume against usual, and what the last session's price move with its delivery says (accumulation, distribution, speculative churn). Free." },
  { id: "research", needs: "symbol", via: ["research", "forecast", "delivery"], about: "Deep research on one stock in a single read — every data point the desk has: the order book price by price on NSE and BSE (five bids and offers with quantities, pending totals, imbalance, walls), the consensus forecast, the 15-minute forecaster's path to 30 minutes, the evidence desk's calls with the techniques speaking and their records, futures open interest, the option chain, NIFTY and SENSEX, the sector, India VIX, GIFT NIFTY, Wall Street and Asia, the early calls, the live call and verdict, daily indicators, habits, delivery, the world and the news. Use it when the trader asks to research, analyse or forecast a stock. Free (no model)." },
  { id: "options", needs: "symbol", via: ["options"], about: "The option chain: open interest by strike and its change, PCR, call and put walls, max pain, ATM IV. Symbol may be NIFTY or BANKNIFTY." },
  { id: "market", via: ["market"], about: "The market now: Nifty, Bank Nifty, India VIX, sector moves, breadth and the market's tide." },
  { id: "global", via: ["global"], about: "The NSE forecast from the world: GIFT Nifty, the US, Europe, Asia, the rupee, crude, FII flows." },
  { id: "social", via: ["social"], about: "The organised news and social feed: market mood, the stocks in the news, the latest headlines." },
  { id: "positions", owner: true, via: ["positions", "goal"], about: "Every open position with its P&L, the funds, and the day's goal (target, daily stop, giveback guard)." },
  { id: "pnl", owner: true, via: ["pnl"], about: "The trader's results: the last 30 days, the last seven days one by one, and journal statistics (win rate, expectancy, by hour, mistakes)." },
  { id: "orders", owner: true, via: ["orders"], about: "Orders still waiting at the broker." },
  { id: "picks", about: "The Research tab's Top 10: the desk's ranked stocks to trade in this session (or the next), each with its side, score, reasons with numbers, the plan's entry, stop and target, and the AI's note; the names that just left the list; the list's measured record; and the live RSI extremes of the NIFTY 500 (14-day RSI 15 or less, 80 or more, ₹100 crore a day or more). Free." },
  { id: "scanner", about: "The live NIFTY 100 scanner, read every two seconds from the broker's stream on 5-minute bars (VWAP, EMA 9/21, Supertrend, MACD, RSI, ADX, ATR, Bollinger, the opening range, yesterday's levels and pivots, volume against the usual, strength against the NIFTY, the order book): the market's lean (the NIFTY and the breadth), the stocks ELIGIBLE for an intraday trade now with side, score, agreement, the next-move lean for 15–30 minutes, the plan (entry, stop and two targets: where a strong run from here ends at this time of day, not a multiple of the stop) and reasons; the near misses and the rule each fails; the AI's note; and the scanner's measured record (today's calls followed by their own plan to the first target, the stop or the square-off, how often its leans were right, the last sessions). Free." },
  { id: "playbook", needs: "query", about: "The desk's knowledge base, searched for the question (query: the topic in a few words): the Indian market and its rules (SEBI, NSE/BSE, the session and auctions, T+1 settlement, circuits and bands, surveillance lists, F&O rules and bans, margin), order types and execution, charges and taxes, disclosures and corporate actions, the indices and the data published daily; every major indicator (what it measures, settings, use, pitfalls); price action, levels, pivots and CPR, Fibonacci, candlesticks, chart patterns and gaps; volume, delivery data, open interest, the option chain, volume and market profile, order flow; strategies, day types, news; position sizing, expectancy, stops, pyramiding; psychology and routine; testing; macro drivers and sectors; fundamentals; and the documented methods of well-known traders and investors (Livermore, Wyckoff, O'Neil, Minervini, the Turtles, Market Wizards, Raschke, Crabel, Elder, Graham, Buffett, Lynch, Jhunjhunwala, Kedia and others) — plus what each coded set-up has MEASURED on this desk after costs. Free." },
  { id: "indices", needs: "query", about: "NIFTY 50 or SENSEX in history (query: NIFTY or SENSEX): month to date and year to date, how this calendar month has done each year (win rate, average, median, best and worst), the desk's projection for the month and the year with its 68% and 90% ranges and its measured walk-forward record, the AI's latest projection, the fall from the all-time high. Free." },
  { id: "lab", needs: "query", owner: true, about: "The Execution Lab's replay of a trading day (query: YYYY-MM-DD, or empty for the latest): every trade's best moment to have left, exit efficiency, habits that cost money, and the Coach's comparison with earlier days — what to prevent and what to keep." },
  // the same engines the rest of DrishtiAI shows (5 Dec 2026): Kite's prices, the desk's arithmetic, no model
  { id: "callcard", needs: "symbol", about: "The stock's call card (the prediction layer the Desk shows): direction, chance, 68% and 90% ranges, entry zone, stop and targets for the rest of today (edge-v1 set-ups), the next session, the week and the month (daily-v1/v2, trend-v1), each labelled with the forecast bench's verdict (proven or not); the trend and its month and two-month outlook; the level map (supports and resistances clustered from 55 kinds of level, how often each HELD against its mirror price, which says where a move may pause and not that a trade there pays, distance in ADRs); the day's high and low lines (68%, 90%); the 99% range from the price now to the close (a bound on a loss, no direction); and the card's live record. Free." },
  { id: "morning", needs: "symbol", about: "The morning call and the opening-price forecast: the predicted open (final at 9:00, with its band and the experts it blends), 9:45 and the day's high and low, made before the open, at the 9:08 auction and every 5 minutes to 9:40, with the record. Most useful before 10 AM or for tomorrow's open. Free." },
  { id: "autopilot", needs: "symbol", about: "The stock's autopilot playbook: the lean with its calibrated reliability, the regime, the day's script and its scenarios (breakouts, pullbacks, fades) with entry, stop and targets, what each has learned (trades, average R, win rate), and the events today and upcoming. Never an order. Free." },
  { id: "daypicks", about: "Stocks of the Day: the NIFTY 500's most eligible intraday stocks now, long or short, with score, chance, RSI, relative volume, ADX, distance from VWAP, futures build-up, entry, stop, target, reasons and the calls made today with their results, plus the measured record. Free." },
  { id: "ten", about: "The Ten at 8 AM: the ten NIFTY 100 stocks likeliest to move most in the session, each with its expected range against its usual, the lean (proven or not), the trend, the levels for up and down and the expected open, with the list's record. Free." },
  { id: "session", about: "The calendar: today's market status, the next trading day with its times (pre-open, open, close, the F&O closing auction), the days shut before it and the coming holidays, from NSE's own list. Free." },
  // 1 Jan 2027 (the owner: everything in DrishtiAI within one question): the trader's own file, and the rest of the desk's pages
  { id: "trader", owner: true, about: "The trader's own file from the Journal: results of three months and since the first trade (win rate, average win against loss, expectancy, drawdown, losing runs), by hour, weekday, side, stock and holding time, what follows a win or a loss, mistakes tagged, green days that turned red, learnings, slippage, today's closed trades. Free." },
  { id: "trades", needs: "query", owner: true, about: "The trader's single trades with entry, exit, time and result: of a day or a span (query: YYYY-MM-DD, or two dates), of one stock (symbol), or the latest forty. Free." },
  { id: "guards", owner: true, about: "The guards on the account now: the trading switch, the risk guard and the Loss Shield, whether they are locked and why, and how much of the day's and the week's loss limit is used. Free." },
  { id: "holdings", owner: true, about: "The shares the trader holds overnight or longer (delivery), with their gain and the day's change. Free." },
  { id: "trust", about: "How far each of the desk's engines can be trusted: what every forecast, set-up list and call has been worth after charges on past sessions, proven or not. Free." },
  { id: "practice", owner: true, about: "The autopilot's record on practice money and the paper robot's: trades, win rate and average result, and why calls were refused. Free." },
  { id: "lists", about: "The desk's watchlists with each stock's live price and the day's change. Free." },
  { id: "ahead", needs: "symbol", about: "The stock's outlook for the coming days and weeks with its measured record. Free." },
  { id: "history", needs: "symbol", about: "The stock's past: the last forty daily bars, and how each calendar month and weekday has gone over the years. Free." },
  { id: "events", needs: "symbol", about: "Events of the next thirty days that can move the market or the stock: expiries, policy days, results and company actions filed with the exchange. Symbol may be empty. Free." },
  { id: "news", needs: "symbol", paid: true, via: ["news"], about: "A web search on the company's news today and whether it explains the move (kept for 30 minutes)." },
  { id: "web", needs: "query", paid: true, about: "An open web search for a fact from outside the desk (results, policy, a global event, a sector story). The query must be specific." },
];
const BY_ID = new Map(READERS.map((r) => [r.id, r]));
// readers that are one call of app.js's function of the same name: what the trader sees while it is read, the longest wait, and its name under the answer
/** @type {Record<string, [string, number, string]>} */ const PAGE = {
  trader: ["Reading your own record: results, habits, mistakes", 8000, "your own record"],
  trades: ["Reading your trades one by one", 6000, "your trades"],
  guards: ["Reading the trading switch and your guards", 6000, "your guards"],
  holdings: ["Reading your holdings", 6000, "your holdings"],
  trust: ["Reading what each engine has been worth", 6000, "the engines' own record"],
  practice: ["Reading the practice accounts", 6000, "the practice accounts"],
  lists: ["Reading your watchlists", 6000, "your watchlists"],
  ahead: ["Reading the outlook for the days and weeks ahead", 12000, "the days ahead"],
  history: ["Reading the stock's past months and years", 12000, "past months and years"],
  events: ["Reading the events ahead", 8000, "events ahead"],
};
const PAGES = Object.keys(PAGE);
const SYMBOL = /^[A-Z][A-Z0-9&-]{1,19}$/;
/** @type {Record<string, string>} */ const GIST = {
  market: "the market: indices, VIX, sectors, tide",
  positions: "every open position with its P&L",
  funds: "available margin",
  goal: "the day's goal",
  pnl: "results of the last 30 days and journal statistics",
  orders: "orders waiting",
  alerts: "price alerts",
  options: "the option chain",
  forecast: "the NSE forecast from the world",
  social: "the news and social feed",
  plan: "the intraday plan",
  news: "the company's news today",
  lab: "the Execution Lab's replay and the Coach's comparison",
  picks: "the Research tab's Top 10 and the RSI extremes",
  scanner: "the live NIFTY 100 scanner: eligible intraday stocks, leans, plans, its record",
  playbook: "the desk's intraday knowledge base and each set-up's measured record",
  indices_NIFTY: "NIFTY 50 in history, its projections and their record",
  indices_SENSEX: "SENSEX in history, its projections and their record",
  learned: "what the desk has measured about levels",
  daypicks: "Stocks of the Day: ranked intraday stocks, calls today, record",
  ten: "the Ten at 8 AM: stocks likeliest to move, ranges, leans",
  session: "today's market status, the next trading day, holidays",
  trader: "the trader's own file: results, habits, mistakes, learnings",
  trades: "the trader's single trades",
  guards: "the trading switch, the risk guard and the Loss Shield",
  holdings: "the shares held overnight or longer",
  trust: "what each engine of the desk has been worth",
  practice: "the autopilot and the paper robot on practice money",
  lists: "the watchlists with live prices",
  events: "events of the next thirty days",
};
const gistOf = (/** @type {string} */ key) => {
  const m = key.match(/^(stock|tape|levels|position|shared|learned|web|card|morning|autopilot|trades|events|ahead|history)_(.+)$/);
  if (!m) return GIST[key] || key;
  const what = { stock: "the engines' snapshot (live call, verdict, ladder, indicators, habits, odds)", tape: "the tape (RSI, VWAP, Bollinger, volume, order book)", levels: "the level map with each level's record", position: "the exit coach's live reading of the open position", shared: "what the desk's AI already found", learned: "the measured record of levels", web: "a web search", trades: "the trader's trades in the stock", events: "events ahead for the stock", ahead: "the outlook for days and weeks", history: "its past months and years", card: "the call card: today/next session/week/month calls, measured level map, day range lines", morning: "the morning call and the opening-price forecast", autopilot: "the autopilot playbook: lean, regime, scenarios" }[m[1]];
  return `${what} — ${m[2]}`;
};

class DeskAgent {
  constructor(/** @type {TradeAI} */ tradeai) {
    this.t = tradeai;
    this.ai = tradeai.ai;
  }

  /** The readers that may be offered now. */
  catalogue(/** @type {{ owner?: boolean, web?: boolean }} */ { owner = false, web = false } = {}) {
    /** @type {Partial<NonNullable<typeof this.t.desk>>} */ const desk = this.t.desk || {};
    return READERS.filter((r) => {
      if (r.owner && !owner) return false;
      if (r.paid && !web) return false;
      if (r.id === "shared") return Boolean(this.ai.shared);
      if (["position", "tape", "levels", "lab", "learned", "indices", "picks", "scanner", "playbook", "callcard", "morning", "autopilot", "daypicks", "ten", "session", ...PAGES].includes(r.id)) return typeof desk[r.id === "position" ? "reading" : r.id] === "function";
      if (r.id === "web" || r.id === "news") return Boolean(this.ai._searchProvider && this.ai._searchProvider());
      // the consensus forecast, delivery and the deep research: offered where app.js handed them in
      if (r.id === "forecast") return typeof this.ai.deskConsensus === "function";
      if (r.id === "delivery") return typeof this.ai.deskDelivery === "function";
      if (r.id === "research") return typeof this.ai.deskDossier === "function";
      return true;
    });
  }

  /** One reader, run. Adds its block(s) to `data` and returns the keys it filled. */
  async read(/** @type {string} */ tool, /** @type {{ symbol?: string, query?: string }} */ { symbol = "", query = "" } = {}, /** @type {{ data: Data, used: string[], owner: boolean, onStep?: (s: string) => void }} */ { data, used, owner, onStep = () => {} }) {
    const r = BY_ID.get(tool);
    if (!r) return [];
    const sym = String(symbol || "").toUpperCase().trim();
    if (r.needs === "symbol" && sym && !SYMBOL.test(sym)) return [];
    /** @type {Partial<NonNullable<typeof this.t.desk>>} */ const desk = this.t.desk || {};
    const put = (/** @type {string} */ key, /** @type {unknown} */ value, /** @type {string} */ label) => {
      if (value === null || value === undefined) return [];
      data[key] = value;
      if (label) used.push(label);
      return [key];
    };
    const within = (/** @type {any} */ p, /** @type {number} */ ms) => this.t._within(Promise.resolve(p), ms).then((x) => (x && x.__timeout ? null : x)).catch(() => null);

    if (r.via) {
      if (r.needs === "symbol" && !sym && !["options"].includes(r.id)) return [];
      const got = await this.t.gather(/** @type {PlanOut} */ (/** @type {unknown} */ ({ symbols: sym ? [sym] : [], tools: r.via, positions: [] })), { owner, onStep, only: r.via });
      const keys = [];
      for (const [k, v] of Object.entries(got.data)) {
        const routing = k === "plan" && (!v || /** @type {any} */ (v).tools); // the question's own plan; the stock's intraday plan stands under the same name
        if (k === "asOf" || routing || (data[k] !== undefined && !(k === "plan" && /** @type {any} */ (data.plan).tools))) continue;
        data[k] = v;
        keys.push(k);
      }
      got.used.forEach((u) => !used.includes(u) && used.push(u));
      return keys;
    }
    if (r.id === "shared") {
      if (!sym || !this.ai.shared) return [];
      const last = data[`position_${sym}`] ? data[`position_${sym}`].numbers && data[`position_${sym}`].numbers.last : data[`stock_${sym}`] && data[`stock_${sym}`].quote ? data[`stock_${sym}`].quote.last : null;
      const found = this.ai.shared.forSymbol(sym, { last, reader: "tradeai", owner });
      if (!found.length) return [];
      return put(`shared_${sym}`, { note: "Findings of the desk's other AI features, already paid for. `moved` = the price has moved more than 0.6% since.", findings: found.map((f) => ({ from: f.source, model: f.by, at: f.clock, minutesAgo: f.ageMin, madeAtPrice: f.last, moved: f.moved, summary: f.summary, ...(Object.keys(f.tags).length ? { call: f.tags } : {}), ...(Object.keys(f.facts).length ? { prices: f.facts } : {}), ...(f.detail ? { detail: f.detail } : {}) })) }, `shared research ${sym}`);
    }
    if (r.id === "position") {
      if (!owner || typeof desk.reading !== "function") return [];
      onStep(sym ? `Reading the exit coach on your ${sym} position` : "Reading the exit coach on your open positions");
      const list = await within(desk.reading(sym || null), 9000);
      const keys = [];
      for (const p of Array.isArray(list) ? list.slice(0, 4) : []) keys.push(...put(`position_${p.symbol}`, p, `exit coach ${p.symbol}`));
      return keys;
    }
    if (r.id === "tape") {
      if (!sym || typeof desk.tape !== "function") return [];
      onStep(`Reading ${sym}'s tape: RSI, VWAP, Bollinger bands, volume, the order book`);
      return put(`tape_${sym}`, await within(desk.tape(sym), 12000), `tape ${sym}`);
    }
    if (r.id === "levels") {
      if (!sym || typeof desk.levels !== "function") return [];
      onStep(`Reading ${sym}'s level map and each level's record`);
      return put(`levels_${sym}`, await within(desk.levels(sym), 12000), `level map ${sym}`);
    }
    if (r.id === "learned") {
      if (typeof desk.learned !== "function") return [];
      const v = await within(desk.learned(sym || null), 5000);
      return v && v.available !== false ? put(sym ? `learned_${sym}` : "learned", v, "what the desk has measured") : [];
    }
    if (r.id === "picks") {
      if (typeof desk.picks !== "function") return [];
      onStep("Reading the Research tab's Top 10 and the RSI extremes");
      const v = await within(desk.picks(), 15000);
      return v && v.available !== false ? put("picks", v, "Top 10") : [];
    }
    if (r.id === "scanner") {
      if (typeof desk.scanner !== "function") return [];
      onStep("Reading the live NIFTY 100 scanner");
      const v = await within(Promise.resolve(desk.scanner()), 5000);
      return v ? put("scanner", v, "live scanner") : [];
    }
    if (r.id === "playbook") {
      if (typeof desk.playbook !== "function") return [];
      onStep("Reading the desk's knowledge base and the set-ups' measured record");
      const v = await within(Promise.resolve(desk.playbook(query || "")), 5000);
      return v ? put("playbook", v, "knowledge base") : [];
    }
    if (r.id === "indices") {
      if (typeof desk.indices !== "function") return [];
      const which = /SENSEX|BSE/i.test(String(query || symbol || "")) ? "SENSEX" : "NIFTY";
      onStep(`Reading ${which === "SENSEX" ? "SENSEX" : "NIFTY 50"} in history: this month in past years, the projections and their record`);
      const v = await within(desk.indices(which), 20000);
      return v && v.available !== false ? put(`indices_${which}`, v, `${which} history`) : [];
    }
    if (r.id === "lab") {
      if (!owner || typeof desk.lab !== "function") return [];
      onStep("Reading the Execution Lab's replay and the Coach");
      return put("lab", await within(desk.lab(/^\d{4}-\d{2}-\d{2}$/.test(query) ? query : null), 20000), "Execution Lab");
    }
    // the engines the rest of DrishtiAI shows (5 Dec 2026): read from Kite's prices by the desk's own arithmetic
    if (r.id === "callcard") {
      if (!sym || typeof desk.callcard !== "function") return [];
      onStep(`Reading ${sym}'s call card, level map and range lines`);
      // one read for everyone who wants this card in the same ten seconds (a scan, a comparison and a forecast often do)
      return put(`card_${sym}`, await this.t._memo(`card:${sym}`, 10000, () => within(/** @type {Required<typeof desk>} */ (desk).callcard(sym), 15000)).catch(() => null), `call card ${sym}`);
    }
    if (r.id === "morning") {
      if (!sym || typeof desk.morning !== "function") return [];
      onStep(`Reading the morning call and the opening forecast for ${sym}`);
      return put(`morning_${sym}`, await within(desk.morning(sym), 9000), `morning call ${sym}`);
    }
    if (r.id === "autopilot") {
      if (!sym || typeof desk.autopilot !== "function") return [];
      onStep(`Reading ${sym}'s playbook`);
      return put(`autopilot_${sym}`, await within(desk.autopilot(sym), 12000), `playbook ${sym}`);
    }
    if (r.id === "daypicks" || r.id === "ten" || r.id === "session") {
      if (typeof desk[r.id] !== "function") return [];
      onStep({ daypicks: "Reading Stocks of the Day", ten: "Reading the Ten at 8 AM", session: "Reading NSE's calendar" }[r.id]);
      return put(r.id, await within(Promise.resolve(desk[r.id]()), 8000), { daypicks: "Stocks of the Day", ten: "Ten at 8 AM", session: "the calendar" }[r.id]);
    }
    if (PAGE[r.id]) {
      if ((r.owner && !owner) || typeof desk[r.id] !== "function") return [];
      if (r.needs === "symbol" && !sym && r.id !== "events") return [];
      const [say, ms, label] = PAGE[r.id];
      onStep(say);
      const key = [sym && r.id !== "trader" ? `${r.id}_${sym}` : r.id, r.id === "trades" && query ? String(query).trim().slice(0, 24).replace(/\s+/g, "-") : ""].filter(Boolean).join("_"); // two days asked for are two lists
      if (data[key] !== undefined && r.id !== "trades") return [];
      const ask = { symbol: sym, query: String(query || "").slice(0, 60) };
      const v = await this.t._memo(`page:${key}:${sym}:${ask.query}`, 5000, () => within(Promise.resolve().then(() => desk[r.id](ask)), ms)).catch(() => null);
      return put(key, v, `${label}${sym && r.id !== "trader" ? ` ${sym}` : ""}`);
    }
    if (r.id === "web") {
      const q = String(query || "").replace(/\s+/g, " ").trim().slice(0, 240);
      if (q.length < 6 || !this.ai._searchClient) return [];
      onStep(`Searching the web: ${q}`);
      const stamp = new Date(this.ai.now() + 5.5 * 3600000).toISOString().slice(0, 16).replace("T", " ");
      const found = await within(this.ai._searchClient().search({ system: WEB_SYSTEM, user: `It is ${stamp} India time. Research: ${q}`, maxUses: 3, maxTokens: 3000, effort: "low" }), 90000);
      if (!found || !found.text) return [];
      const n = Object.keys(data).filter((k) => k.startsWith("web_")).length + 1;
      return put(`web_${n}`, { query: q, findings: String(found.text).slice(0, 4000), sources: (found.sources || []).slice(0, 6).map((/** @type {{ title?: string, url?: string }} */ s) => ({ title: s.title, url: s.url })) }, `web: ${q.slice(0, 40)}`);
    }
    return [];
  }

  /** The readers not yet used, one short line each, for the step that writes the answer: what it lacks it can ask for once. */
  offer(/** @type {Data} */ data, /** @type {{ owner: boolean }} */ { owner }) {
    const have = new Set(Object.keys(data));
    const list = this.catalogue({ owner, web: true }).filter((r) => r.needs || !(r.via || [r.id]).every((k) => have.has(k)));
    return list.map((r) => `- ${r.id}${r.needs ? ` (${r.needs})` : ""}${r.paid ? " [PAID]" : ""}: ${r.about.split(/(?<=[a-z)])\. /)[0].slice(0, 190)}`).join("\n");
  }

  /** What the answering step asked for, read at the same time: at most five readers, one of them paid. Returns what came in. */
  async fetch(/** @type {{ tool: string, symbol: string, query: string }[]} */ calls, /** @type {Ctx} */ ctx) {
    const may = new Map(this.catalogue({ owner: ctx.owner, web: true }).map((r) => [r.id, r]));
    /** @type {Set<string>} */ const asked = new Set();
    let paid = 0;
    /** @type {Call[]} */ const out = [];
    await Promise.all(
      calls.map(async (c) => {
        const r = may.get(c.tool);
        const k = `${c.tool}|${c.symbol}|${c.query}`;
        if (!r || asked.has(k) || asked.size >= 5 || (r.paid && paid >= 1)) return;
        asked.add(k);
        if (r.paid) paid += 1;
        const keys = await this.read(r.id, c, ctx).catch(() => []);
        out.push({ ...c, ok: keys.length > 0, keys });
      }),
    );
    return out;
  }

  /**
   * What is free and nearly always matters, read without asking a model.
   * @param want - { exit: the question is about managing a position }
   */
  async seed(/** @type {PlanOut} */ plan, /** @type {Data} */ data, /** @type {string[]} */ used, /** @type {{ owner: boolean, onStep: (s: string) => void, exit?: boolean, shared?: boolean }} */ { owner, onStep, exit = false, shared = true }) {
    const held = owner ? (plan.positions || []).filter((p) => p.exchange === "NSE" || p.exchange === "BSE").map((p) => p.symbol) : [];
    const asked = plan.named || plan.symbols || []; // what the question names, not every stock held
    // the positions the question is about: the ones it names, or all of them when it names none
    const mine = exit && !asked.some((s) => held.includes(s)) && !asked.length ? held.slice(0, 3) : asked.filter((s) => held.includes(s)).slice(0, 3);
    /** @type {Promise<unknown>[]} */ const jobs = [];
    const ctx = { data, used, owner, onStep };
    if (mine.length) jobs.push(this.read("position", { symbol: mine.length === 1 ? mine[0] : "" }, ctx));
    for (const s of mine.slice(0, 2)) {
      jobs.push(this.read("tape", { symbol: s }, ctx));
      jobs.push(this.read("levels", { symbol: s }, ctx));
    }
    // every stock the question names gets the same engines the Desk shows (5 Dec 2026): its call card (calls by horizon, the
    // measured level map, the range lines) and, for the first, its playbook — free, from Kite's prices, before any model is asked
    for (const s of asked.slice(0, 2)) if (data[`card_${s}`] === undefined) jobs.push(this.read("callcard", { symbol: s }, ctx));
    if (asked[0] && data[`autopilot_${asked[0]}`] === undefined) jobs.push(this.read("autopilot", { symbol: asked[0] }, ctx));
    await Promise.all(jobs.map((j) => j.catch(() => [])));
    // shared: false when the caller reads the shared research itself, after the prices it needs have been read (tradeai.js)
    if (shared) await this.sharedFor([...new Set([...asked, ...mine])].slice(0, 3), ctx);
    return mine;
  }

  /** What the desk's other AI features have already found on these stocks (paid for once, read by all). */
  async sharedFor(/** @type {string[]} */ symbols, /** @type {Ctx} */ ctx) {
    for (const s of symbols || []) await this.read("shared", { symbol: s }, ctx).catch(() => []);
    return symbols || [];
  }

  /**
   * The planning steps.
   * @param level - { steps, seeData, web }
   * Returns { steps: [{ n, thought, calls: [{ tool, symbol, query, ok, keys }] }], usage, tried }
   */
  async run(/** @type {string} */ question, /** @type {RunArgs} */ { data, used, models, level, owner, history = [], onStep = () => {}, fresh = false }) {
    /** @type {{ steps: Step[], usage: { input: number, output: number }, tried: unknown[] }} */ const out = { steps: [], usage: { input: 0, output: 0 }, tried: [] };
    if (!models.length || !level || !(level.steps > 0)) return out;
    let paid = 0;
    const convo = history.slice(-4).map((m) => `${m.role === "user" ? "Trader" : "TradeAI"}: ${saidBefore(m).slice(0, 400)}`).join("\n");
    for (let n = 1; n <= level.steps; n += 1) {
      const readers = this.catalogue({ owner, web: Boolean(level.web) && paid === 0 });
      const have = Object.keys(data).filter((k) => k !== "asOf" && k !== "plan");
      let seen = "";
      if (level.seeData) {
        seen = `\n\nDATA SO FAR:\n${fitText(markOutside(outsideView(data)), 14000)}`;
      }
      const user = `READERS:\n${readers.map((r) => `- ${r.id}${r.needs ? ` (needs ${r.needs})` : ""}${r.paid ? " [PAID]" : ""}: ${r.about}`).join("\n")}\n\nALREADY READ:\n${have.length ? have.map((k) => `- ${k}: ${gistOf(k)}`).join("\n") : "- nothing yet"}${seen}\n\n${convo ? `The conversation so far:\n${convo}\n\n` : ""}The trader asks: ${unpriced(question)}\n\nStep ${n} of ${level.steps}.`;
      onStep(n === 1 ? "The agent is deciding what else it needs" : "The agent is checking what is still missing");
      const r = await askOne(this.ai, models, { system: AGENT_SYSTEM, user, schema: STEP_SCHEMA, maxTokens: 1500, effort: "low", timeoutSec: 40, fresh });
      out.usage.input += r.usage.input;
      out.usage.output += r.usage.output;
      out.tried.push(...(r.tried || []));
      if (!r.data) break;
      const offered = new Set(readers.map((x) => x.id));
      const calls = (Array.isArray(r.data.calls) ? r.data.calls : []).filter((/** @type {any} */ c) => c && offered.has(String(c.tool))).slice(0, 4);
      const step = /** @type {Step} */ ({ n, thought: String(r.data.thought || "").replace(/\s+/g, " ").trim().slice(0, 240), calls: [] });
      if (step.thought) onStep(`Agent: ${step.thought}`);
      const jobs = [];
      for (const c of calls) {
        const reader = /** @type {typeof READERS[number]} */ (BY_ID.get(String(c.tool)));
        /** @type {Call} */ const entry = { tool: reader.id, symbol: String(c.symbol || "").toUpperCase().slice(0, 20), query: String(c.query || "").slice(0, 240), ok: false, keys: [] };
        // what is already there is not read twice
        const key = /** @type {Record<string, string>} */ ({ position: "position", tape: "tape", levels: "levels", shared: "shared", learned: "learned", snapshot: "stock", callcard: "card", morning: "morning", autopilot: "autopilot" })[reader.id];
        if (key && entry.symbol && data[`${key}_${entry.symbol}`] !== undefined) continue;
        if (step.calls.some((x) => x.tool === entry.tool && x.symbol === entry.symbol && x.query === entry.query)) continue;
        if (reader.paid) {
          if (paid >= 1) continue; // one paid reader for the whole question
          paid += 1;
        }
        step.calls.push(entry);
        jobs.push(
          this.read(reader.id, entry, { data, used, owner, onStep })
            .then((keys) => {
              entry.keys = keys;
              entry.ok = keys.length > 0;
            })
            .catch(() => {}),
        );
      }
      await Promise.all(jobs);
      out.steps.push(step);
      if (r.data.enough === true || !step.calls.some((c) => c.ok)) break;
    }
    return out;
  }
}

require("./brains").register("tradeai", AGENT_SYSTEM, "TradeAI agent: choosing what to read");
require("./brains").register("tradeai", WEB_SYSTEM, "TradeAI agent: web research");

module.exports = { DeskAgent, READERS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./tradeai").TradeAI>} TradeAI */
/** @typedef {import("./tradeai").GatherData} GatherData */
/** @typedef {import("./tradeai").LevelOut} LevelOut */
/** @typedef {import("./tradeai").PlanOut} PlanOut */
/** The blocks read so far, by key. @typedef {import("./tradeai").GatherData & { [key: string]: any }} Data */
/** @typedef {{ data: Data, used: string[], owner: boolean, onStep: (s: string) => void }} Ctx */
/** @typedef {{ data: Data, used: string[], models: Parameters<typeof askOne>[1], level: LevelOut, owner: boolean, history?: { role: string, text?: string }[], onStep?: (s: string) => void, fresh?: boolean }} RunArgs */
/** @typedef {{ tool: string, symbol: string, query: string, ok: boolean, keys: string[] }} Call */
/** @typedef {{ n: number, thought: string, calls: Call[] }} Step */
