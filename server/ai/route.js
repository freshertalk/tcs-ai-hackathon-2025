"use strict";
// TradeAI's router: which way a question goes, decided by its words — no model is asked.
//
//   instant  the question only wants the desk's own data (positions, today's P&L against the daily
//            goal, margin, a price, the option chain, the intraday plan, orders, alerts): it is
//            answered at once from that data, in a table, with no model at all
//   fast     a light question: the default model answers briefly (less data, a short answer)
//   advice   a question of judgement (should I…, why…, will…, a forecast, news, a plan): the default
//            model answers with the full data
//   deep     asked for depth (research, compare, review, the week ahead): the default model thinks
//            longer (a higher effort) over the full data and writes a longer answer
// In every tier the default model (Claude Sonnet 5.5 unless the owner picked another on the AI page)
// answers; only if it fails are the AI page's fallback models asked, one at a time.
//
// The trader can also pick: Fast (instant or a brief answer), Deep (always the long one) or Auto.
// Also here: the instant answers themselves, written from the data as Markdown.

const { sessionFor } = require("../market/session");
const { deskVerdict, canVerdict, ladderOf, partsOf } = require("./verdict");

const MODES = ["auto", "fast", "deep"];

const JUDGE = /\b(should|shall|would|could|why|will|predict|forecast|expect|outlook|advice|advise|suggest|recommend|best|worst|which|worth|explain|analy[sz]e|analysis|compare|strategy|risk|risky|safe|good time|enter|entry|exit|book|hold|average|averaging|trail|stop.?loss|tomorrow|next week|next month|news|reason|opinion|think|idea|setup|swing|long.?term|target for|buy|sell|short|go long|fix|mistake|improve|wrong|right)\b/;
const STRONG = /\b(why|should|shall|would|could|recommend|advi[sc]e|suggest|buy|sell|short|hold|exit|enter|entry|book|average|trail|strategy|reason|explain|predict|forecast|will)\b/;
const DEEP = /\b(deep|detailed|in.?depth|research|full analysis|compare|comparison|every stock|week ahead|next week|portfolio review|review (my|all)|all my (stocks|positions|trades)|thorough)\b/;

const BRIEF_RE = /\b(brief me|(morning|market|daily|my|a|the) brief(ing)?\b(?! answer)|give me (a|the|my) (briefing|rundown|run.?down|round.?up|status update)|what (do i|should i) (need to )?know (now|today|right now|this morning)|catch me up|where do (i|things) stand|start my day|my day so far|summar(y|ise|ize) (of )?(my|the) day|what(?:'s| has| have)? changed)\b/;
const SIZE_RE = /\b(position.?siz(e|ing)|how (many|much) (shares?|stocks?|qty|quantity|lots?)|what (qty|quantity|size)|(qty|quantity|size) (for|to|of|should|on) |how much (should|can|do|to) i (buy|risk|trade|put|take)|risk per trade|how many (can|should|do) i (buy|sell|short|trade|take))\b/;
const SCAN_RE = /\b(scan (my |the |all my )?(watch ?lists?|stocks)|(my )?watch ?lists? (scan|now|today|movers|status)|which (of my |of the )?watch ?list stocks?|which stocks? (in|on|from|of) my watch ?lists?|(best|top|strongest|weakest) (stocks? )?(in|on|from|of) my watch ?lists?|what'?s moving (in|on) my watch ?lists?|show (me )?my watch ?lists?|how (is|are) my watch ?lists?( doing)?|(top|biggest|best|worst) (gainers?|losers?|movers?)|which stocks? (are|is) (moving|rising|falling|up|down)|what'?s moving)\b/;
const COMPARE_RE = /\b(compare|comparison|versus|vs\.?|which (one )?is (the )?(better|stronger|weaker|best)|better (stock|buy|pick|trade)|stronger|weaker)\b/;

/** @type {[string, RegExp][]} */
const INTENTS = [
  // managing an open position: answered at once from the exit coach's live reading (tradeai.js seeds it)
  ["exit", /\b(when (should|do|can|to) (i )?(exit|sell|book|close|get out|square off|cover)|where (should|do|can|to) (i )?(exit|book|sell|cover|trail|put (my|the) stop)|should i (exit|book|hold|close|sell|cover|keep holding|stay in|get out)|(exit|booking) (price|level|point|plan)|best (price|time|level) to (exit|sell|book|cover)|trail(ing)? (my |the )?stop|(stop|target) for my|what (do i|should i|to) do with my|manage my (position|trade)s?|riskiest|most at risk|(which|what) (of my )?(positions?|trades?) (is|are) (the )?(worst|weakest|most (risky|in danger))|(worst|weakest) (of my )?positions?)\b/],
  // the consultant's own answers (6 Dec 2026), each written from the desk's data with no model: the briefing (the market, your
  // positions, your watchlists, the day's lists), the position size for a trade, and the scan of your watchlists
  ["brief", BRIEF_RE],
  ["size", SIZE_RE],
  ["scan", SCAN_RE],
  // DrishtiAI's day lists and the calendar (5 Dec 2026): answered at once from Stocks of the Day, the Ten at 8 AM and NSE's own holiday list
  ["daypicks", /\b(stocks? of the day|day ?picks|intraday picks|what (should|can|to) i trade today|best (intraday )?stocks? (to (trade|buy|sell|short) )?(today|now)|top (intraday )?picks( today)?)\b/],
  ["ten", /\b(ten at 8|8 ?am (list|ten|picks)|morning ten|stocks? in play|in.?play stocks?|top ten (for )?today)\b/],
  ["session", /\b((when|which|what) is the next trading (day|session)|is (the )?(market|nse|bse|exchange) (open|closed|a holiday)( (today|tomorrow|on \w+))?|market holiday|trading holiday|holiday (today|tomorrow)|next market holiday)\b/],
  ["goal",/\b((daily|today'?s|my) (target|goal|stop)|how am i doing|how is my day|(my )?(p&l|pnl|profit|loss) today|today'?s (p&l|pnl|profit|loss)|giving back|given back)\b/],
  ["positions", /\b((my|open) positions?|positions? (now|today)|what do i (hold|have)|my portfolio)\b/],
  ["funds", /\b(margin|funds|available (cash|balance)|buying power|how much (cash|money) (do )?i have)\b/],
  ["orders", /\b((my|pending|open) orders?|orders? (pending|open|today))\b/],
  ["alerts", /\b(my (price )?alerts?|alerts? (set|waiting))\b/],
  ["social", /\b(latest (news|headlines|tweets?|posts?)|(market|stock) news (now|today)|what'?s (the )?(news|buzz)|news (feed|now|today)|any news|tweets?|trending (stocks?|now)|most talked|social (media|feed|mood|sentiment)|news (mood|sentiment))\b/],
  ["global", /\b(gift ?nifty|sgx ?nifty|global (markets?|cues?)|world markets?|overseas|us markets?|wall street|dow jones|s&p ?500|nasdaq|nikkei|japan(ese)? markets?|singapore markets?|straits times|hang seng|asian? markets?|europe(an)? markets?|dax|ftse|how will (the )?(market|nifty) open|(market|nifty) open(ing)? (tomorrow|today)|pre.?open|pre.?market)\b/],
  ["options", /\b(option.?chain|options? (data|chain|oi)|pcr|put.?call ratio|max.?pain|open interest|call wall|put wall)\b/],
  // two or three stocks side by side, each from its own desk verdict (6 Dec 2026)
  ["compare", COMPARE_RE],
  // the desk verdict (5 Dec 2026): the call card, the consensus forecast, the level map and the day's range lines in one answer
  ["forecast", /\b(forecast|prediction|predict|price target|target price|targets? (for|of|on)|where (will|is|would) \S+( \S+)? (go|head|be)|which way|direction (of|for)|bullish or bearish|bull or bear|entry,? stop|stop.?loss (for|on|of)|desk(?:'s)? verdict|verdict (on|for)|levels? to (buy|sell|trade)|buy or sell|what will \S+( \S+)? do)\b/],
  ["plan", /\b(intraday plan|plan for|trade plan|trading plan|intraday (setup|levels))\b/],
  ["levels", /\b(support|resistance|supports|resistances|key levels|levels (of|for|in|on)|pivot( points?|s)?)\b/],
  ["outlook", /\b(outlook|next session|next trading (day|session))\b/],
  // NSE's delivery figures (6 Dec 2026): published data, read as it is — no model
  ["delivery", /\b(deliver(y|able)( percentage| percent| %| data| qty| quantity| volume)?)\b/],
  ["call", /\b(live call|desk'?s (call|view|signal)|signal (on|for)|what does the desk say|technicals?|indicators?|rsi|vwap|macd|adx|supertrend|overbought|oversold|trend (of|in|for|on)|momentum|52.?week|order.?book|market depth|buyers|sellers|relative volume|bollinger)\b/],
  ["pnl", /\b(how did i do|my (p&l|pnl|results?|performance|win rate)( this| last| for)?|(this|last) (week|month)'?s? (p&l|pnl|results?)|last (7|30) days|journal (stats|summary))\b/],
  ["market", /\b(how (is|are) (the )?(indian )?(stock )?markets?(?! (cap|maker|order|depth|regulat|work|structur))|how'?s the market|market (today|now|mood|breadth)|nifty (today|now)|sectors? (today|now|leading|lagging|performance)|which sectors?|leading sectors?|lagging sectors?|market tide|(it|tech|banking|bank|auto|pharma|metals?|fmcg|energy|realty|psu( bank)?s?|financials?|mid ?caps?) (sector|stocks|index|pack|space)|(sector|sectoral) (performance|moves?|indices|rotation|wise|heat ?map|strength)|(strongest|weakest|best|worst|top) sectors?|sectors? (is|are) (up|down|strong|weak|leading|lagging|rising|falling)|is (the )?(nifty|sensex|bank ?nifty|market) (up|down|green|red|positive|negative|rising|falling)|where is (the )?(nifty|sensex|bank ?nifty|market)|india vix|what does the market look like|market (looks?|status|trend|direction|update|overview|snapshot))\b/],
  ["quote", /\b(price|ltp|quote|rate|trading at|how much is|volume|day'?s? (range|high|low)|today'?s (range|high|low|volume)|circuit( limits?)?)\b/],
];
const NEEDS_SYMBOL = new Set(["quote", "plan", "levels", "outlook", "call", "forecast", "delivery"]);
// the desk verdict stays instant unless the question asks for a judgement in so many words
const WHYISH = /\b(why|should|shall|would i|could i|recommend|advi[sc]e|suggest|explain|reason|worth)\b/;
// the same for the consultant's own answers: "how many shares should I buy" is still arithmetic, "why" is not
const WHYISH_OWN = /\b(why|recommend|advi[sc]e|explain|reason|worth)\b/;
const DEEP_ONLY = /\b(deep|detailed|in.?depth|research|full analysis|thorough)\b/;

/**
 * @param question the trader's words
 * @param symbols  the stocks the question names (from the plan)
 * @param mode     "auto" | "fast" | "deep"
 * Returns { tier, intent, why }
 */
function classify(/** @type {string} */ question, /** @type {{ symbols?: string[], mode?: string }} */ { symbols = [], mode = "auto" } = {}) {
  const q = ` ${String(question || "").toLowerCase().replace(/\s+/g, " ")} `;
  const m = MODES.includes(mode) ? mode : "auto";
  let intent = /** @type {string | null} */ (null);
  for (const [id, re] of INTENTS) {
    if (!re.test(q)) continue;
    if (NEEDS_SYMBOL.has(id) && !symbols.length) continue; // a price, a plan, levels of what?
    if (id === "compare" && symbols.length < 2) continue; // a comparison needs two stocks
    intent = id;
    break;
  }
  // "order book" is the name of a thing, not the verb "book" (a judgement word)
  const qj = q.replace(/order.?book/g, "orderbook");
  const judge = JUDGE.test(qj);
  if (m === "deep") return { tier: "deep", intent, why: "Deep was chosen: the default model thinks longer and writes a fuller answer." };
  // a plan or the option chain is the desk's own analysis: shown at once even when phrased as "should"
  // the desk's own analysis is shown at once even when phrased as "should"; readings of the market,
  // a stock's indicators or your results too, unless the question asks for a judgement (why, should…)
  // the consultant's answers (briefing, position size, watchlist scan, side-by-side) are the desk's own arithmetic: instant unless
  // the question asks for a judgement in so many words; a scan with a condition ("…if the market opens lower") is a judgement too
  const own = (["brief", "size", "compare"].includes(/** @type {string} */ (intent)) && !WHYISH_OWN.test(q)) || (intent === "scan" && !WHYISH_OWN.test(q) && !/\b(if|because|in case)\b/.test(q));
  const analytic = own || ["exit", "plan", "options", "global", "social", "levels", "outlook", "daypicks", "ten", "session"].includes(/** @type {string} */ (intent)) || (["market", "call", "pnl", "delivery"].includes(/** @type {string} */ (intent)) && !STRONG.test(qj)) || (intent === "forecast" && !WHYISH.test(q));
  // "compare A and B" is a table of the desk's readings; it goes deep only when depth is asked for by name
  const deepish = intent === "compare" ? DEEP_ONLY.test(q) : DEEP.test(q);
  if (intent && (!judge || analytic || m === "fast") && !(deepish && m === "auto")) return { tier: "instant", intent, why: "The desk's own data answers this — no model needed." };
  if (m === "fast") return { tier: "fast", intent, why: "Fast was chosen: a brief answer from the default model." };
  if (DEEP.test(q)) return { tier: "deep", intent, why: "A question for depth: the default model thinks longer and writes a fuller answer." };
  if (judge) return { tier: "advice", intent, why: "A question of judgement: the default model, with the full data." };
  return { tier: "fast", intent, why: "A light question: a brief answer from the default model." };
}

// 1 Jan 2027: are the words alone enough? Only when nothing but the matched phrase, the stocks and small words is left: "my
// positions", "SBIN price now". "How much did my positions cost me in charges yesterday" holds more than the phrase that matched,
// so what it means is read by a model first (understand.js) instead of being answered with the table of that phrase.
const SMALL = new Set(
  "a an the is are am was be of for in on at to from with by and me my i we you it's what whats what's which how how's s show tell give get see check list please pls now today todays today's current currently right live latest do does have has had stock stocks share shares nse desk all any there much many".split(" ")
);
function plainly(/** @type {string} */ question, /** @type {string | null} */ intent, /** @type {string[]} */ symbols = [], /** @type {(phrase: string) => string} */ nameOf = () => "") {
  const re = (INTENTS.find(([id]) => id === intent) || [])[1];
  if (!re) return false;
  // 1 Jan 2027: these tables are of the whole account ("INFY profit today" is not in them), a price is one stock's, and "how many
  // shares do I have" asks for a position, not for a size
  if (symbols.length && ["goal", "funds", "positions", "orders", "pnl"].includes(String(intent))) return false;
  if (intent === "quote" && symbols.length > 1) return false;
  if (/\bhave to\b/i.test(question) || (intent === "size" && /\b(do|does) (i|we) (have|hold|own)\b/i.test(question))) return false;
  const words = ` ${String(question || "").toLowerCase().replace(/\s+/g, " ")} `
    .replace(re, " ")
    .split(/[^a-z0-9&%.'-]+/)
    .map((w) => w.replace(/^[.'-]+|[.'-]+$/g, ""))
    .filter(Boolean);
  const own = (/** @type {string} */ phrase) => symbols.includes(phrase.replace(/ /g, "").toUpperCase()) || symbols.includes(nameOf(phrase)); // the whole phrase is a name: "hdfc ergo" is not HDFC
  for (let i = 0; i < words.length; i += 1) {
    if (SMALL.has(words[i])) continue;
    if (i + 1 < words.length && own(`${words[i]} ${words[i + 1]}`)) {
      i += 1;
      continue;
    }
    if (!own(words[i])) return false;
  }
  return true;
}

/* ------------------------------------------------------------------- the instant answers */
const { num, upTo2, with2 } = require("../figures");
const rs = /** @param {number | null} [x] @param {number} [d] */ (x, d = 2) => (num(x) ? `₹${d === 2 ? with2(x) : x.toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d })}` : "—");
const rs0 = /** @param {number | null} [x] */ (x) => rs(x, 0);
const signed = /** @param {number | null} [x] @param {number} [d] */ (x, d = 0) => (num(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}${rs(Math.abs(x), d)}` : "—");
const pc = /** @param {number | null} [x] */ (x) => (num(x) ? `${x > 0 ? "+" : ""}${x.toFixed(2)}%` : "—");
const reply = (/** @type {string} */ answer, /** @type {Extra} */ extra = {}) => ({ answer, datapoints: [], actions: [], forecast: { lean: "n/a", horizon: "", scenarios: [] }, confidence: "high", followups: [], ...extra });

/**
 * 8 Dec 2026: the day's charges & taxes and the net P&L in one line (data.dayCharges, from trading/daycharges.js), or "".
 * @param {Shape} [c]
 */
function chargesLine(c) {
  if (!c || !num(c.chargesAndTaxes)) return "";
  const parts = [num(c.onOrdersToday) ? `${rs(c.onOrdersToday)} on today's orders` : "", num(c.toCloseOpen) && c.toCloseOpen > 0 ? `${rs(c.toCloseOpen)} to close what is open` : ""].filter(Boolean).join(" + ");
  return `Today's P&L **${signed(c.dayPnl, 2)}** · charges & taxes about **${rs(c.chargesAndTaxes)}**${parts ? ` (${parts})` : ""} · net P&L **${signed(c.netPnl, 2)}**${num(c.toCloseOpen) && c.toCloseOpen > 0 ? " if everything were closed now" : ""}. _An estimate by Zerodha's published rates; the contract note is the final figure._`;
}

function goalLine(/** @type {Shape2} */ g) {
  if (!g || !g.available || !g.enabled) return "";
  return `**Daily goal:** today ${signed(g.pnl)} of the ${rs0(g.target)} target (${g.progressPct}%), daily stop ${rs0(g.stop)}${g.peak > 0 ? `, best today ${signed(g.peak)}` : ""}. ${g.state === "ok" ? "" : `**${g.title}.** ${g.action}`}`;
}

/* ---- DrishtiAI's day lists and the calendar (5 Dec 2026), read as the Research tab and the home page show them */
/** Stocks of the Day (server/daypicks.js brief). */
function dayPicksAnswer(/** @type {Shape3} */ b) {
  if (!b) return null;
  const picks = Array.isArray(b.picks) ? b.picks : [];
  if (!picks.length) {
    const watch = Array.isArray(b.watchBeforeOpen) ? b.watchBeforeOpen.slice(0, 8) : [];
    const names = watch.map((/** @type {any} */ x) => (typeof x === "string" ? x : x && x.symbol)).filter(Boolean);
    return reply(`**Stocks of the Day: no list for this session yet** (${b.phase || "waiting"}).${names.length ? ` Being watched before the open: ${names.join(", ")}.` : ""} The list is made from the NIFTY 500 once the session has enough 5-minute bars.`, { confidence: "high", followups: ["Ten at 8 AM list", "How is the market today?", "When is the next trading day?"] });
  }
  const lines = [`**Stocks of the Day${b.asOf ? `, as of ${new Date(b.asOf).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })}` : ""}** (${b.phase})${b.market ? ` — market: ${typeof b.market === "string" ? b.market : b.market.label || b.market.lean || ""}` : ""}.`, "", "| # | Stock | Side | Score | Entry · Stop · Target | Why |", "|---:|---|---|---:|---|---|"];
  picks.slice(0, 10).forEach((p, i) => lines.push(`| ${i + 1} | **${p.symbol}** ${num(p.changePct) ? pc(p.changePct) : ""} | ${p.side === "long" ? "▲ long" : p.side === "short" ? "▼ short" : p.side || "—"}${p.watchOnly ? " (watch only)" : ""} | ${num(p.score) ? Math.round(p.score) : "—"}${num(p.chancePct) ? ` · ${Math.round(p.chancePct)}%` : ""} | ${rs(p.entry)} · ${rs(p.stop)} · ${rs(p.target)} | ${(p.reasons || []).slice(0, 2).join("; ") || "—"} |`));
  const calls = Array.isArray(b.callsToday) ? b.callsToday : [];
  if (calls.length) lines.push("", `**Calls today:** ${calls.slice(0, 8).map((c) => `${c.symbol} ${c.side} ${c.at || ""} → ${c.result}${num(c.netR) ? ` (${c.netR > 0 ? "+" : ""}${c.netR}R)` : ""}`).join(" · ")}`);
  /** @type {Partial<NonNullable<typeof b.record>>} */ const r = b.record || {};
  const worth = /** @param {Worth | null | undefined} s @param {string} name */ (s, name) => (s && s.n && num(s.avgR) ? `${name} ${s.avgR > 0 ? "+" : ""}${s.avgR.toFixed(2)}R a call after costs over ${s.n} calls (${{ loses: "they lost money", earns: "they made money", unproven: "not proven either way" }[/** @type {"loses" | "earns" | "unproven"} */ (s.word)] || "too few to judge"})` : "");
  const sides = [worth(r.longs, "longs"), worth(r.shorts, "shorts")].filter(Boolean);
  if (sides.length) lines.push("", `**What such calls have been worth, last 20 sessions:** ${sides.join("; ")}.`);
  if (num(r.forecast15RightPct)) lines.push("", `_Record over the last sessions: the 15-minute lean was right ${Math.round(r.forecast15RightPct)}% of the time${num(r.forecast5RightPct) ? `, the 5-minute ${Math.round(r.forecast5RightPct)}%` : ""}; ranking model ${b.modelProven ? "proven" : "still proving itself"}._`);
  lines.push("", "_DrishtiAI's Stocks of the Day (Kite quotes and 5-minute bars, futures build-ups, delivery) — no AI model. Not advice, never a promise._");
  const top = picks[0];
  return reply(lines.join("\n"), { datapoints: picks.slice(0, 4).map((p) => ({ label: `${p.symbol} ${p.side}`, value: rs(p.entry) })), followups: [top && `Forecast for ${top.symbol} today`, top && `Key levels for ${top.symbol}`, "Ten at 8 AM list"].filter(Boolean) });
}

/** The Ten at 8 AM (server/morningten.js brief). */
function tenAnswer(/** @type {Shape4} */ b) {
  if (!b) return null;
  const picks = Array.isArray(b.picks) ? b.picks : [];
  if (!picks.length) return reply(`**Ten at 8 AM: no list for ${b.session || "the next session"} yet.** ${b.why || "It is published at 8:00 AM."}`, { confidence: "high", followups: ["Stocks of the Day", "When is the next trading day?"] });
  const lines = [`**Ten at 8 AM for ${b.session}${b.forToday ? " (today)" : ""}**${b.publishedAt ? `, published ${new Date(b.publishedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })}` : ""}${b.stale ? " — stale" : ""}.`, ""];
  if (b.headline) lines.push(`_${b.headline}_`, "");
  lines.push("| # | Stock | Expected range | Lean | Up above · Down below | Expected open |", "|---:|---|---:|---|---|---:|");
  for (const p of picks.slice(0, 10)) lines.push(`| ${p.rank} | **${p.symbol}**${p.sector ? ` · ${p.sector}` : ""} | ${num(p.expRangePct) ? `${p.expRangePct.toFixed(2)}%` : "—"}${num(p.usualRangePct) ? ` (usual ${p.usualRangePct.toFixed(2)}%)` : ""} | ${p.lean || "—"}${p.leanProven ? " ✓" : ""} | ${rs(p.upAbove)} · ${rs(p.downBelow)} | ${rs(p.expOpen)} |`);
  const r = b.record;
  if (r && r.sessions) lines.push("", `_Record: ${r.sessions} sessions; the ten's range beat the rest ${num(r.rangePct) && num(r.allRangePct) ? `(${r.rangePct.toFixed(2)}% vs ${r.allRangePct.toFixed(2)}%)` : ""}${r.leanCalls ? `; leans right ${num(r.leanRightPct) ? `${Math.round(r.leanRightPct)}%` : "—"} of ${r.leanCalls}${num(r.leanAnyPct) ? ` (any of the ten went that way ${Math.round(r.leanAnyPct)}% of the time)` : ""}` : ""}._`);
  lines.push("", "_DrishtiAI's Ten at 8 AM (NIFTY 100 stocks, ranked by a model learned each evening from the NIFTY 500's history) — no AI model. The stocks likeliest to move, not a promise._");
  return reply(lines.join("\n"), { followups: [`Forecast for ${picks[0].symbol} today`, "Stocks of the Day", "How will the market open tomorrow?"] });
}

/**
 * The next trading day and the holidays (server/market/next-session.js, fed by NSE's own list).
 * @param {Shape5} [s]
 */
function sessionAnswer(s) {
  if (!s || !s.today || !s.next) return null;
  const t = s.today;
  const n = s.next;
  const lines = [`**Today, ${t.label}: ${t.text}.**`, "", `**Next trading day: ${n.label}**${n.daysAway > 1 ? ` (in ${n.daysAway} days)` : ""} — pre-open ${n.preOpenClock}, opens ${n.openClock}, closes ${n.closeClock}.${n.closingAuction ? ` ${n.closingAuction.text}.` : ""}${n.special ? ` ${n.special}.` : ""}`];
  if (Array.isArray(s.skipped) && s.skipped.length) lines.push("", `Shut before then: ${s.skipped.map((/** @type {SkippedRow} */ x) => `${x.short} (${x.reason === "holiday" ? x.name : "weekend"})`).join(", ")}.`);
  if (Array.isArray(s.upcoming) && s.upcoming.length) lines.push("", "| Coming holiday | Day | In |", "|---|---|---:|", ...s.upcoming.map((/** @type {SkippedRow} */ h) => `| ${h.name} | ${h.short} | ${h.daysAway} days |`));
  lines.push("", `_From ${s.calendar && s.calendar.source === "nse" ? "NSE's own holiday list" : "the desk's calendar"} — no model._`);
  return reply(lines.join("\n"), { followups: ["Ten at 8 AM list", "How will the market open tomorrow?", "Stocks of the Day"] });
}

/* ---- the consultant's own answers (6 Dec 2026): a briefing, a watchlist scan, a comparison and a position size — arithmetic on
        what the desk has just read from Kite and its own engines. No model; never an order. */
const istHour = (/** @type {number} */ now) => new Date((Number(now) || Date.now()) + 5.5 * 3600000).getUTCHours();
const hello = (/** @type {{ first: string, name?: string } | null} */ person, /** @type {number} */ now) => {
  const h = istHour(now);
  const part = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  return person && person.first ? `${part}, ${person.first}` : part;
};
const leanCell = (/** @type {Shape6 | null} */ h) => (!h ? "—" : h.direction ? `${h.direction === "up" ? "▲ up" : "▼ down"}${num(h.probability) ? ` ${Math.round(h.probability * 100)}%` : ""}${h.proven ? " ✓" : ""}` : "◆ none");
// 31 Dec 2026: a hold rate only for a level that beat its mirror price, and always beside that price's own rate
const levelCell = (/** @type {Shape7 | null} */ l) => (l && num(l.price) ? `${rs(l.price)}${l.proven && num(l.holdPct) && num(l.mirrorPct) && l.tests ? ` (held ${Math.round(l.holdPct)}%, any price ${Math.round(l.mirrorPct)}%)` : ""}` : "—");

/** "Brief me": the session, the market, your day, your positions, your watchlists and the day's lists in one screen. */
function briefAnswer(/** @type {Blocks} */ d, /** @type {{ person?: { name?: string, first: string } | null, now?: number }} */ { person = null, now = Date.now() } = {}) {
  /** @type {string[]} */ const lines = [];
  /** @type {string[]} */ const attention = [];
  /** @type {ReplyDatapoint[]} */ const points = [];
  const s = d.session;
  lines.push(`**${hello(person, now)}.**${s && s.today ? ` Today, ${s.today.label}: ${s.today.text}.` : ""}${s && s.next && s.today && !/open/i.test(String(s.today.text)) ? ` Next trading day: **${s.next.label}**, opens ${s.next.openClock}.` : ""}`);
  const mk = d.market && d.market.available !== false ? d.market : null;
  if (mk && (mk.tide || (mk.sectors || []).length)) {
    const sec = (mk.sectors || []).filter((/** @type {{ name: string, changePct: number }} */ x) => num(x.changePct)).sort((/** @type {{ name: string, changePct: number }} */ a, /** @type {{ name: string, changePct: number }} */ b) => b.changePct - a.changePct);
    lines.push("", "### The market", `- ${mk.tide ? `**${mk.tide.label || "—"}**${num(mk.tide.score) ? ` (tide ${mk.tide.score})` : ""}${mk.tide.summary ? ` — ${mk.tide.summary}` : ""}` : "No tide reading right now."}`);
    if (mk.vix && num(mk.vix.last)) lines.push(`- India VIX **${mk.vix.last.toFixed(2)}**${num(mk.vix.changePct) ? ` (${pc(mk.vix.changePct)})` : ""}`);
    if (sec.length) lines.push(`- Leading: ${sec.slice(0, 2).map((/** @type {{ name: string, changePct: number }} */ x) => `${x.name} ${pc(x.changePct)}`).join(", ")}${sec.length > 3 ? ` · lagging: ${sec.slice(-2).reverse().map((/** @type {{ name: string, changePct: number }} */ x) => `${x.name} ${pc(x.changePct)}`).join(", ")}` : ""}`);
    if (mk.tide && mk.tide.label) points.push({ label: "Market", value: String(mk.tide.label) });
  }
  const g = d.goal && d.goal.available && d.goal.enabled ? d.goal : null;
  const pos = Array.isArray(d.positions) ? d.positions : null;
  if (g || pos || (d.notRead && d.notRead.positions && d.market && d.market.available !== false)) {
    lines.push("", "### Your day");
    if (g) {
      lines.push(goalLine(g));
      if (g.state !== "ok") attention.push(`**${g.title}.** ${g.action}`);
      points.push({ label: "Today", value: signed(g.pnl) });
    }
    if (pos && !pos.length) lines.push("You have **no open positions**.");
    if (d.notRead && d.notRead.positions) lines.push(`**Your open positions could not be read just now.** ${plainWhy(d.notRead.positions)}`);
    if (chargesLine(d.dayCharges)) lines.push("", chargesLine(d.dayCharges));
    if (pos && pos.length) {
      const tot = pos.reduce((/** @type {number} */ a, /** @type {Shape8} */ p) => a + (p.pnl || 0), 0);
      lines.push("", `**${pos.length} open position${pos.length === 1 ? "" : "s"}, ${signed(tot)} in all.**`, "", "| Stock | Side · Qty | Avg → Last | P&L | Exit coach |", "|---|---|---|---:|---|");
      for (const p of pos.slice(0, 8)) {
        const c = d[`position_${p.symbol}`] && d[`position_${p.symbol}`].coach;
        lines.push(`| **${p.symbol}** | ${p.side} ${Math.abs(p.quantity)} | ${rs(p.average)} → ${rs(p.last)} | ${signed(p.pnl)} | ${c ? `${c.word} · exit ${rs(c.exit && c.exit.price)} · stop ${rs(c.stop)}` : "—"} |`);
        if (c && c.state && c.state !== "hold") attention.push(`**${p.symbol}:** ${c.headline || c.word}`);
      }
      points.push({ label: "Open positions", value: `${pos.length} · ${signed(tot)}` });
    }
  }
  const w = d.watch;
  if (w && Array.isArray(w.movers) && w.movers.length) {
    lines.push("", `### Your watchlist${w.lists && w.lists.length > 1 ? "s" : ""} (${w.total} stocks${w.lists && w.lists.length > 1 ? ` in ${w.lists.length} lists` : ""})`, "", "| Moving most | Price | Day | List |", "|---|---:|---:|---|");
    for (const x of w.movers) lines.push(`| **${x.symbol}** ${x.changePct > 0 ? "▲" : "▼"} | ${rs(x.last)} | ${pc(x.changePct)} | ${x.list || "—"} |`);
  }
  const ten = d.ten && Array.isArray(d.ten.picks) ? d.ten.picks.slice(0, 5) : [];
  const day = d.daypicks && Array.isArray(d.daypicks.picks) ? d.daypicks.picks.slice(0, 4) : [];
  if (ten.length || day.length) {
    lines.push("", "### The desk's lists");
    if (ten.length) lines.push(`- **Ten at 8 AM${d.ten.session ? ` (${d.ten.session})` : ""}:** ${ten.map((/** @type {{ symbol: string, lean: string }} */ p) => `${p.symbol}${p.lean && !/none|flat/i.test(p.lean) ? ` ${/up|long/i.test(p.lean) ? "▲" : /down|short/i.test(p.lean) ? "▼" : ""}` : ""}`).join(", ")}`);
    if (day.length) lines.push(`- **Stocks of the Day:** ${day.map((/** @type {{ symbol: string, side: string }} */ p) => `${p.symbol} ${p.side === "long" ? "▲" : p.side === "short" ? "▼" : ""}`.trim()).join(", ")}`);
  }
  if (lines.length < 2) return null; // nothing could be read: let a model say so with whatever there is
  if (attention.length) lines.splice(1, 0, "", "### Needs your attention", ...attention.slice(0, 5).map((x) => `- ${x}`));
  lines.push("", "_Read from Zerodha's prices and DrishtiAI's own engines just now — no AI model. Measured readings, not promises; nothing here places an order._");
  const p0 = pos && pos[0];
  const m0 = w && w.movers && w.movers[0];
  return reply(lines.join("\n"), {
    datapoints: points.slice(0, 4),
    actions: attention.slice(0, 4).map((x) => ({ kind: "corrective", text: x.replace(/\*\*/g, "") })),
    followups: [p0 ? "When should I exit my positions?" : "Stocks of the Day", m0 ? `Forecast for ${m0.symbol} today` : "How is the market today?", "Scan my watchlist", ten[0] && `Key levels for ${ten[0].symbol}`].filter(Boolean).slice(0, 4),
  });
}

/** "Scan my watchlist": every stock with its price, and the engines' lean on the ones moving most. */
function scanAnswer(/** @type {Sc} */ sc) {
  if (!sc) return null;
  if (!sc.available) return reply(sc.reason || "Your watchlists are empty.", { confidence: "high", followups: ["Stocks of the Day", "Ten at 8 AM list"] });
  const rows = Array.isArray(sc.rows) ? sc.rows : [];
  if (!rows.some((r) => num(r.last))) return null; // no prices: Zerodha is not connected
  const read = rows.filter((r) => r.today || r.next).sort((a, b) => Math.abs(b.changePct || 0) - Math.abs(a.changePct || 0));
  const rest = rows.filter((r) => !(r.today || r.next) && num(r.last)).sort((a, b) => Math.abs(b.changePct || 0) - Math.abs(a.changePct || 0));
  const up = read.filter((r) => r.today && r.today.direction === "up").map((r) => r.symbol);
  const down = read.filter((r) => r.today && r.today.direction === "down").map((r) => r.symbol);
  const many = sc.lists && sc.lists.length > 1;
  const lines = [`**Your watchlist${many ? "s" : ""}: ${sc.total} stock${sc.total === 1 ? "" : "s"}${many ? ` in ${sc.lists.length} lists` : ""}.**${read.length ? ` The engines were read on the ${read.length} moving most: ${up.length ? `**${up.join(", ")}** lean up today` : "none leans up today"}${down.length ? `, **${down.join(", ")}** lean down` : ""}.` : ""}`];
  if (read.length) {
    lines.push("", "| Stock | Price | Day | Today | Next session | Support | Resistance |", "|---|---:|---:|---|---|---:|---:|");
    for (const r of read) lines.push(`| **${r.symbol}**${many && r.list ? ` · ${r.list}` : ""} | ${rs(r.last)} | ${pc(r.changePct)} | ${leanCell(r.today)}${r.today && r.today.tradeable ? " · set-up" : ""} | ${leanCell(r.next)} | ${levelCell(r.support)} | ${levelCell(r.resistance)} |`);
  }
  if (rest.length) {
    lines.push("", read.length ? "### The rest, by today's move" : "### By today's move", "", "| Stock | Price | Day |", "|---|---:|---:|");
    for (const r of rest.slice(0, 20)) lines.push(`| ${r.symbol}${many && r.list ? ` · ${r.list}` : ""} | ${rs(r.last)} | ${pc(r.changePct)} |`);
    if (rest.length > 20) lines.push("", `_${rest.length - 20} more are quieter than these._`);
  }
  lines.push("", "_✓ = the bench has proven that horizon's method; “set-up” = a measured intraday set-up is live. From Zerodha's quotes and the call card — no AI model. Measured past, not a promise; nothing here places an order._");
  const best = read.find((r) => r.today && r.today.tradeable) || read[0] || rest[0];
  return reply(lines.join("\n"), {
    datapoints: read.slice(0, 4).map((r) => ({ label: r.symbol, value: `${rs(r.last)} · ${pc(r.changePct)}` })),
    followups: [best && `Forecast for ${best.symbol} today`, best && `Position size for ${best.symbol}`, read[1] && best && `Compare ${best.symbol} and ${read[1].symbol}`, "Stocks of the Day"].filter(Boolean).slice(0, 4),
  });
}

/** Two or three stocks side by side, each from its own desk verdict. */
function compareAnswer(/** @type {string[]} */ symbols, /** @type {Blocks} */ d) {
  const list = /** @type {Compared[]} */ ((symbols || []).slice(0, 3).map((s) => ({ s, v: deskVerdict(s, d, { ask: "forecast" }) })).filter((x) => x.v && x.v.desk));
  if (list.length < 2) return null;
  const hz = (/** @type {DeskVerdictDesk} */ k, /** @type {string} */ id) => (k.horizons || []).find((/** @type {DeskVerdictDeskHorizon} */ h) => h.id === id) || null;
  const side = (/** @type {DeskVerdictDesk} */ k, /** @type {string} */ which) => {
    const rows = (k.ladder || []).filter((/** @type {Shape7} */ l) => l.side === which);
    return which === "support" ? rows[0] : rows[rows.length - 1];
  };
  const cell = (/** @type {(k: DeskVerdictDesk, s?: string) => string} */ fn) => list.map((x) => fn(x.v.desk, x.s));
  const row = (/** @type {string} */ name, /** @type {(k: DeskVerdictDesk) => string} */ fn) => `| ${name} | ${cell(fn).join(" | ")} |`;
  const lines = [`**${list.map((x) => x.s).join(" vs ")} — the desk's engines, side by side.**`, "", `| | ${list.map((x) => `**${x.s}**`).join(" | ")} |`, `|---|${list.map(() => "---").join("|")}|`];
  lines.push(row("Price · day", (k) => `${rs(k.price)} · ${pc(k.changePct)}`));
  lines.push(row("Engines that lean", (k) => (k.agree && k.agree.of ? `${k.agree.up} up · ${k.agree.down} down of ${k.agree.of}` : "none leans")));
  lines.push(row("Rest of today", (k) => leanCell(hz(k, "intraday"))));
  lines.push(row("Next session", (k) => leanCell(hz(k, "next"))));
  lines.push(row("Next 15 min", (k) => {
    const n = (k.next || []).find((/** @type {DeskVerdictDeskHorizon} */ h) => h.key === "15" || h.minutes === 15) || (k.next || [])[k.next ? k.next.length - 1 : 0];
    return n && num(n.price) ? `${rs(n.price)}${num(n.pUp) ? ` · rise ${Math.round(n.pUp * 100)}%` : ""}` : "—";
  }));
  lines.push(row("Set-up now", (k) => {
    const h = hz(k, "intraday");
    return h && h.tradeable && num(h.stop) ? `stop ${rs(h.stop)}${h.targets && h.targets[0] ? ` · target ${rs(h.targets[0])}` : ""}` : "none live";
  }));
  lines.push(row("Nearest support", (k) => levelCell(side(k, "support"))));
  lines.push(row("Nearest resistance", (k) => levelCell(side(k, "resistance"))));
  // which the engines agree on most — a count of the engines, never a promise
  const score = (/** @type {DeskVerdictDesk} */ k) => (k.agree && k.agree.of ? (Math.max(k.agree.up, k.agree.down) / k.agree.of) * Math.min(k.agree.of, 4) : 0);
  const ranked = list.slice().sort((a, b) => score(b.v.desk) - score(a.v.desk));
  const top = ranked[0].v.desk;
  if (score(top) > 0 && score(top) > score(ranked[1].v.desk)) lines.push("", `**The engines agree most on ${ranked[0].s}:** ${Math.max(top.agree.up, top.agree.down)} of the ${top.agree.of} that lean point ${top.agree.up >= top.agree.down ? "up" : "down"}.`);
  else lines.push("", "**Neither stands out:** the engines agree about as much on each.");
  lines.push("", "_✓ = the bench has proven that horizon's method. Each column is that stock's own desk verdict (call card, consensus forecast, level map) on Zerodha's prices — no AI model. Measured past, not a promise; nothing here places an order. Ask “why” for the AI's judgement on top._");
  return reply(lines.join("\n"), {
    datapoints: list.map((x) => ({ label: x.s, value: `${rs(x.v.desk.price)} · ${x.v.desk.lean === "up" ? "▲ up" : x.v.desk.lean === "down" ? "▼ down" : x.v.desk.lean}` })),
    confidence: "low",
    followups: [`Forecast for ${ranked[0].s} today`, `Position size for ${ranked[0].s}`, `Why do the engines lean that way on ${ranked[0].s}?`, `Key levels for ${ranked[1].s}`],
  });
}

/** A rupee figure in the trader's words: "2000", "2,000", "2k", "1.5 lakh". */
function amount(/** @type {string} */ text) {
  const m = /([\d][\d,]*(?:\.\d+)?)\s*(k|thousand|lakhs?|lacs?|l|cr|crores?)?\b/i.exec(String(text || ""));
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  const u = String(m[2] || "").toLowerCase();
  return n * (u === "k" || u === "thousand" ? 1e3 : /^l/.test(u) ? 1e5 : /^cr/.test(u) ? 1e7 : 1);
}

/**
 * The position size for a trade: the quantity whose loss at the stop equals the risk. The entry and the stop are the
 * trader's own when stated, else the call card's set-up, else the nearest measured level. The risk is the trader's own
 * when stated (₹ or % of margin), else 1% of the available margin, never more than what is left of the daily stop.
 */
function sizeAnswer(/** @type {string} */ symbol, /** @type {Blocks} */ d, /** @type {{ question?: string, person?: { name?: string, first: string } | null }} */ { question = "", person = null } = {}) {
  const q = ` ${String(question || "").toLowerCase().replace(/,/g, "")} `;
  const funds = d.funds && num(d.funds.available) ? d.funds.available : null;
  const g = d.goal && d.goal.available && d.goal.enabled ? d.goal : null;
  const room = g && num(g.stop) ? Math.max(0, Math.abs(g.stop) + Math.min(0, num(g.pnl) ? g.pnl : 0)) : null;
  // the risk: "risk 2000", "₹1500 risk", "risk 0.5%", "1% risk"
  /** @type {number | null} */ let risk = null;
  let riskWhy = "";
  const rp = /risk(?:ing)?(?: of| is| =|:)?\s*(\d+(?:\.\d+)?)\s*(?:%|percent)/.exec(q) || /(\d+(?:\.\d+)?)\s*(?:%|percent)\s*(?:risk|of (?:my )?(?:capital|margin|funds|account))/.exec(q);
  const ra = /(?:risk(?:ing)?|(?:max(?:imum)?|zyada se zyada) loss)(?: of| is| =|:)?\s*(?:rs\.?|₹|inr)?\s*(\d[\d.]*\s*(?:k|thousand|lakhs?|lacs?|cr|crores?)?)\b(?!\s*%)/.exec(q) || /(?:rs\.?|₹|inr)\s*(\d[\d.]*\s*(?:k|thousand|lakhs?|lacs?)?)\s*(?:risk|loss|max loss)/.exec(q);
  const capM = /(?:with|capital(?: of| is)?|using|have)\s*(?:rs\.?|₹|inr)?\s*(\d[\d.]*\s*(?:k|thousand|lakhs?|lacs?|cr|crores?)?)\b(?!\s*%)/.exec(q);
  // 1 Jan 2027: "50000 me SBIN kitna lu", "100 rupay risk par kitna lu": an amount that was not understood was left out, and the size came
  // from the whole margin (645 shares for someone who said ₹50,000). A bare amount beside "risk" is the risk; one many times the price is
  // the capital; any other number that is not a stop, an entry or a target sends the question to the model, never past it
  const rb = !rp && !ra ? /(\d[\d.]*\s*(?:k|thousand|hazaar|hazar|lakhs?|lacs?)?)\s*(?:rs\.?|rupees?|rupaya|rupaye|rupay|rupey|₹)?\s*(?:ka |ki |ke |of |max )?(?:risk|loss)\b/.exec(q) : null;
  const px0 = d[`stock_${symbol}`] && d[`stock_${symbol}`].quote && num(d[`stock_${symbol}`].quote.last) ? d[`stock_${symbol}`].quote.last : null;
  let bare = null;
  let unread = false;
  let rest = q;
  for (const m of [rp, ra, rb, capM]) if (m) rest = rest.replace(m[0], " ");
  rest = rest
    .replace(/(?:stop.?loss|stop|sl|entry|enter|target|tgt|at|near|around|buy|sell|short|long)(?: at| is| of| =|:| price| near| around)?\s*(?:rs\.?|₹)?\s*\d+(?:\.\d+)?(?!\s*(?:k|thousand|hazaar|hazar|lakhs?|lacs?|cr|crores?)\b)/g, (x) => (px0 && Math.abs(Number(/** @type {RegExpExecArray} */ (/\d+(?:\.\d+)?$/.exec(x))[0]) / px0 - 1) > 0.3 ? x : " "))
    .replace(/\b\d+(?:\.\d+)?\s*(?:%|percent|minutes?|min|am|pm|baje|st|nd|rd|th)(?![a-z])/g, " ");
  for (const m of rest.matchAll(/(?<![a-z\d.])\d[\d.]*\s*(?:(?:k|thousand|hazaar|hazar|lakhs?|lacs?|cr|crores?)\b)?/g)) {
    const n = amount(m[0].replace(/hazaa?r/, "thousand"));
    if (px0 && Number(n) > px0 * 0.7 && Number(n) < px0 * 1.3) continue; // the price itself
    if (!capM && bare === null && Number(n) >= 1000 && (!px0 || Number(n) >= px0 * 3)) bare = n;
    else unread = true;
  }
  if (unread) return null;
  const capital = capM ? amount(capM[1]) : bare;
  const base = num(capital) && capital >= 1000 ? capital : funds;
  if (rp && num(base)) {
    risk = (base * Number(rp[1])) / 100;
    riskWhy = `${Number(rp[1])}% of ${rs0(base)}, as you asked`;
  } else if ((ra || rb) && num(amount(/** @type {RegExpExecArray} */ (ra || rb)[1]))) {
    risk = amount(/** @type {RegExpExecArray} */ (ra || rb)[1].replace(/hazaa?r/, "thousand"));
    riskWhy = "the risk you named";
  } else if (num(base)) {
    risk = base * 0.01;
    riskWhy = `1% of ${rs0(base)}${num(capital) && capital >= 1000 ? " (the capital you named)" : ", your available margin"} — the usual ceiling for one intraday trade`;
  }
  let capped = false;
  if (num(risk) && num(room) && room < risk) {
    risk = room;
    capped = true;
  }
  const name = person && person.first ? `${person.first}, ` : "";
  if (!symbol) {
    if (!num(base)) return null;
    const lines = [`**${name}your risk budget for one trade: ${rs0(risk)}** (${riskWhy}${capped ? "; capped at what is left of today's daily stop" : ""}).`, "", "| Risk per trade | Rupees | Shares if the stop is ₹5 away | ₹10 away |", "|---|---:|---:|---:|"];
    for (const p of [0.5, 1, 2]) lines.push(`| ${p}% | ${rs0((base * p) / 100)} | ${Math.floor((base * p) / 100 / 5)} | ${Math.floor((base * p) / 100 / 10)} |`);
    if (g) lines.push("", goalLine(g));
    lines.push("", "Name a stock (“position size for SBIN”) and the desk works out the quantity from its live set-up: entry, stop and target.", "", "_Arithmetic on your available margin — no AI model. Nothing here places an order._");
    return reply(lines.join("\n"), { datapoints: [{ label: "Risk per trade", value: rs0(risk) }], followups: ["Scan my watchlist", "Stocks of the Day", "Show my positions"] });
  }
  const st = d[`stock_${symbol}`];
  const last = st && st.quote && num(st.quote.last) ? st.quote.last : d[`card_${symbol}`] && d[`card_${symbol}`].card && num(d[`card_${symbol}`].card.price) ? d[`card_${symbol}`].card.price : null;
  if (!num(last)) return null;
  const parts = partsOf(symbol, d);
  const today = parts.card ? (parts.card.horizons || []).find((/** @type {Shape6} */ h) => h.id === "intraday") : null;
  const ladder = ladderOf(parts, 10);
  const sup = ladder.filter((/** @type {Shape7} */ l) => l.side === "support" && l.price < last)[0] || null;
  const res = ladder.filter((/** @type {Shape7} */ l) => l.side === "resistance" && l.price > last).slice(-1)[0] || null;
  const said = (/** @type {RegExp} */ re) => {
    const m = re.exec(q);
    return m && Number(m[1]) > 0 ? Number(m[1]) : null;
  };
  const stopSaid = said(/(?:stop.?loss|stop|sl)(?: at| is| of| =|:| price)?\s*(?:rs\.?|₹)?\s*(\d+(?:\.\d+)?)/);
  const near = (/** @type {number | null} */ x) => (num(x) && Math.abs(x / last - 1) <= 0.3 ? x : null); // "buy ₹500 risk" names no entry
  const entrySaid = near(said(/(?:entry|enter|buy|sell|short|long)(?: at| is| of| =|:| price| near| around)?\s*(?:rs\.?|₹)?\s*(\d+(?:\.\d+)?)(?!\s*(?:shares?|qty|%))/));
  const wantShort = /\b(short|sell)\b/.test(q) && !/\b(buy|long)\b/.test(q);
  const wantLong = /\b(buy|long)\b/.test(q) && !/\b(short|sell)\b/.test(q);
  const mid = (/** @type {{ low: number, high: number }} */ z) => (z && num(z.low) && num(z.high) ? (z.low + z.high) / 2 : null);
  /** @type {Plan[]} */ const plans = [];
  // 1 Jan 2027: from the level map, the target is the first level at least as far as the stop. The nearest one of all (₹0.19 away, with
  // ₹7.75 at risk) was a target in name only; what stands before it is said
  /** @returns {{ price: number, before?: Shape7[] }} */
  const ahead = (/** @type {string} */ sideName, /** @type {number} */ entry, /** @type {number} */ stop) => {
    const way = ladder.filter((/** @type {Shape7} */ l) => (sideName === "long" ? l.price > entry : l.price < entry)).sort((/** @type {Shape7} */ a, /** @type {Shape7} */ b) => Math.abs(a.price - entry) - Math.abs(b.price - entry));
    const i = way.findIndex((/** @type {Shape7} */ l) => Math.abs(l.price - entry) >= Math.abs(entry - stop));
    return i < 0 ? { price: way[0] && way[0].price } : { price: way[i].price, before: way.slice(0, i) };
  };
  const build = (/** @type {string} */ sideName, /** @type {number} */ entry, /** @type {number} */ stop, /** @type {number | null} */ target, /** @type {string} */ from) => {
    /** @type {Shape7[]} */ let before = [];
    if (target === null && num(entry) && num(stop)) ({ price: target, before = [] } = ahead(sideName, entry, stop));
    if (!num(entry) || !num(stop)) return;
    const per = Math.abs(entry - stop);
    if (!(per > 0) || (sideName === "long" && stop >= entry) || (sideName === "short" && stop <= entry)) return;
    let qty = num(risk) ? Math.floor(risk / per) : null;
    // no broker lends more than five times the money for an intraday share (a 20% margin): a size past that could not be placed
    const most = num(base) && base > 0 ? Math.floor((base * 5) / entry) : null;
    const held = num(qty) && num(most) && qty > most;
    if (held) qty = most;
    plans.push({ side: sideName, entry, stop, per, qty, cost: num(qty) ? qty * entry : null, target: num(target) ? target : null, r: num(target) ? Math.abs(target - entry) / per : null, from, before, held });
  };
  if (num(stopSaid)) {
    const e = num(entrySaid) ? entrySaid : last;
    build(stopSaid < e ? "long" : "short", e, stopSaid, null, `your stop${num(entrySaid) ? " and entry" : ""}`);
  } else if (today && today.direction && num(today.stop) && !((wantShort && today.direction === "up") || (wantLong && today.direction === "down"))) {
    build(today.direction === "up" ? "long" : "short", num(entrySaid) ? entrySaid : mid(today.entry) || last, today.stop, today.targets && today.targets[0] ? today.targets[0].price : null, `the call card's set-up${today.tradeable ? "" : " (not tradeable right now)"}`);
  }
  if (!plans.length) {
    const e = num(entrySaid) ? entrySaid : last;
    if (!wantShort && sup) build("long", e, sup.price * 0.998, null, `a stop just under the nearest support (${sup.label})`);
    if (!wantLong && res) build("short", e, res.price * 1.002, null, `a stop just over the nearest resistance (${res.label})`);
  }
  if (!plans.length) return null;
  /** @type {string[]} */ const lines = [];
  const p0 = plans[0];
  lines.push(num(p0.qty) ? `**${name}${symbol} at ${rs(last)}: ${p0.qty > 0 ? `${p0.qty} share${p0.qty === 1 ? "" : "s"} ${p0.side}` : "no size fits this risk"}${plans.length > 1 && Number(plans[1].qty) > 0 ? `, or ${plans[1].qty} short` : ""}** — so that a stop-out costs about ${rs0(risk)} (${riskWhy}${capped ? "; capped at what is left of today's daily stop" : ""}).` : `**${symbol} at ${rs(last)}: the risk is ${rs(p0.per)} a share ${p0.side}.** Your funds could not be read, so name a risk (“risk ₹2,000”) for the quantity.`);
  lines.push("", "| Side | Entry | Stop | Risk a share | Quantity | Cost | Target · reward |", "|---|---:|---:|---:|---:|---:|---|");
  for (const p of plans) lines.push(`| **${p.side}** | ${rs(p.entry)} | ${rs(p.stop)} | ${rs(p.per)} (${((p.per / p.entry) * 100).toFixed(2)}%) | **${num(p.qty) ? p.qty : "—"}** | ${num(p.cost) ? rs0(p.cost) : "—"} | ${num(p.target) ? `${rs(p.target)} · ${/** @type {number} */ (p.r).toFixed(1)}R${num(p.qty) ? ` (${signed(p.qty * Math.abs(p.target - p.entry))})` : ""}` : "—"} |`);
  lines.push("", ...plans.map((p) => `- **${p.side}:** from ${p.from}.${num(p.r) && p.r < 1 ? " The target is nearer than the stop: the reward is smaller than the risk." : ""}${p.before.length ? ` On the way: ${p.before.slice(0, 3).map((l) => `${rs(l.price)} (${l.label})`).join(", ")}.` : ""}`));
  const cost = p0.cost;
  if (plans.some((p) => p.held)) lines.push(`- **Held to what five times ${rs0(base)} buys**, the most leverage an intraday share gets; a stop-out then costs less than ${rs0(risk)}.`);
  if (num(cost) && num(base)) lines.push(`- **Margin:** the full value is ${rs0(cost)} against ${rs0(base)}${base === funds ? " available" : " (the capital you named)"}${cost <= base ? ", so it fits without leverage" : ` — ${(cost / base).toFixed(1)}× ${base === funds ? "your margin" : "that"}. Intraday (MIS) leverage differs by stock; Kite's order window shows the exact margin before you place it`}.`);
  if (g) lines.push("", goalLine(g));
  if (num(room) && room <= 0) lines.push("", "**Today's daily stop is already used up: the desk's rule is no new trade today.**");
  lines.push("", "_Quantity = risk ÷ (entry − stop): arithmetic on Zerodha's live price, the call card and the level map — no AI model. A size, not a call to trade; nothing here places an order._");
  return reply(lines.join("\n"), {
    datapoints: /** @type {ReplyDatapoint[]} */ ([{ label: "Quantity", value: num(p0.qty) ? String(p0.qty) : "—" }, { label: "Entry", value: rs(p0.entry) }, { label: "Stop", value: rs(p0.stop) }, num(risk) && { label: "Risk", value: rs0(risk) }].filter(Boolean)),
    followups: [`Forecast for ${symbol} today`, `Key levels for ${symbol}`, `Should I ${p0.side === "long" ? "buy" : "short"} ${symbol} now?`, "How am I doing against my daily goal?"],
  });
}

/* ---- the market, asked about one thing (6 Dec 2026): sectors, one sector or one index — Kite's index quotes, no model */
const nf = /** @param {number | null} [x] */ (x) => (num(x) ? with2(Number(x)) : "—");
const arrow = (/** @type {number} */ x) => (x > 0 ? " ▲" : x < 0 ? " ▼" : "");
/** The indices as a table (when the reading carries them). */
function indexTable(/** @type {Mk} */ mk) {
  const rows = /** @type {Indice[]} */ ((mk.indices || []).filter((x) => x && num(x.last)));
  if (!rows.length) return [];
  return ["| Index | Last | Change |", "|---|---:|---:|", ...rows.map((x) => `| ${x.name}${arrow(x.changePct)} | ${nf(x.last)} | ${pc(x.changePct)} |`), ""];
}
/** @type {[string, RegExp][]} */
const SECTOR_ASK = [
  ["IT", /\b(it|tech|technology|software) (sector|stocks|index|pack|space|companies)\b/],
  ["Auto", /\bauto(mobile)?s?\b/],
  ["Pharma", /\bpharma(ceutical)?s?\b/],
  ["Metals", /\bmetals?\b/],
  ["FMCG", /\bfmcg\b/],
  ["Energy", /\benergy\b/],
  ["Realty", /\b(realty|real estate)\b/],
  ["PSU banks", /\bpsu( bank)?s?\b/],
  ["Financials", /\b(financials?|finance|nbfcs?)\b/],
  ["Midcaps", /\bmid ?caps?\b/],
];
/** @type {[string, RegExp][]} */
const INDEX_ASK = [
  ["Bank Nifty", /\bbank ?nifty\b/],
  ["Sensex", /\bsensex\b/],
  ["India VIX", /\b(india )?vix\b/],
  ["Nifty 50", /\bnifty\b/],
];
function marketFocus(/** @type {Mk} */ mk, /** @type {string} */ question) {
  const q = ` ${String(question || "").toLowerCase().replace(/\s+/g, " ")} `;
  const sec = (mk.sectors || []).filter((x) => x && num(x.changePct)).sort((a, b) => b.changePct - a.changePct);
  const when = mk.live === false ? "at the last close" : "now";
  const asOf = mk.live === false ? "_The market is shut: these are the last session's closing figures._" : "";
  const banks = /\bbank(s|ing)?\b/.test(q) && !/\bbank ?nifty\b/.test(q);
  const named = SECTOR_ASK.filter(([name, re]) => re.test(q) && sec.some((x) => x.name === name)).map(([name]) => name);
  if (banks) for (const n of ["PSU banks", "Financials"]) if (sec.some((x) => x.name === n) && !named.includes(n)) named.push(n);
  const aboutSectors = /\b(sectors?|sectoral)\b/.test(q) || named.length > 0 || banks;
  if (aboutSectors && sec.length) {
    const n = sec.length;
    const up = sec.filter((x) => x.changePct > 0);
    const down = sec.filter((x) => x.changePct < 0).reverse();
    const say = (/** @type {{ name: string, changePct: number }[]} */ list) => list.slice(0, 3).map((x) => `**${x.name}** ${pc(x.changePct)}`).join(", ");
    /** @type {string[]} */ const lines = [];
    const bank = (mk.indices || []).find((x) => x && x.name === "Bank Nifty" && num(x.changePct));
    if (banks && bank) lines.push(`**Bank Nifty is at ${nf(bank.last)}, ${pc(bank.changePct)} on the day.**`);
    for (const name of named) {
      const i = sec.findIndex((x) => x.name === name);
      lines.push(`**${name}: ${pc(sec[i].changePct)} on the day** — ${i === 0 ? "the strongest" : i === n - 1 ? "the weakest" : `number ${i + 1}`} of the ${n} sectors the desk follows.`);
    }
    if (lines.length) lines.push("");
    lines.push(`**Leading ${when}:** ${up.length ? say(up) : "no sector is up"}.`, `**Weak ${when}:** ${down.length ? say(down) : "no sector is down"}.`, "");
    lines.push(`${up.length} of ${n} sectors are up, ${down.length} down${n - up.length - down.length ? `, ${n - up.length - down.length} flat` : ""}.`, "");
    lines.push("| # | Sector | Change |", "|---:|---|---:|", ...sec.map((x, i) => `| ${i + 1} | ${x.name}${arrow(x.changePct)} | ${pc(x.changePct)} |`), "");
    if (mk.tide) lines.push(`**The market ${when}: ${mk.tide.label || ""}${num(mk.tide.score) ? ` (tide ${mk.tide.score})` : ""}.** ${mk.tide.summary || ""}`, "");
    for (const note of (mk.notes || []).slice(0, 2)) lines.push(`- ${note}`);
    if (asOf) lines.push("", asOf);
    lines.push("", "_Sector indices read from Kite just now, ranked by the desk — no AI model._");
    return reply(lines.join("\n"), {
      datapoints: sec.slice(0, 2).concat(sec.slice(-2)).filter((x, i, a) => a.indexOf(x) === i).map((x) => ({ label: x.name, value: pc(x.changePct) })),
      followups: ["Stocks of the day", "Scan my watchlist", "How will the market open tomorrow?", "Why are these sectors moving today?"],
    });
  }
  const qi = q.replace(/(bank|gift) ?nifty/g, (m) => m.replace(/ ?nifty/, "nifty")); // "bank nifty" is not a question about the Nifty 50
  const idx = /** @type {Indice[]} */ (INDEX_ASK.map(([name, re]) => ((name === "Nifty 50" ? re.test(qi) : re.test(q)) ? (mk.indices || []).find((x) => x && x.name === name && num(x.last)) : null)).filter(Boolean));
  if (idx.length) {
    const lines = idx.slice(0, 2).map((x) => `**${x.name} is at ${nf(x.last)}, ${pc(x.changePct)} on the day${num(x.fromOpenPct) ? ` (${pc(x.fromOpenPct)} since the open)` : ""}.**`);
    lines.push("", ...indexTable(mk));
    if (mk.tide) lines.push(`**The market ${when}: ${mk.tide.label || ""}${num(mk.tide.score) ? ` (tide ${mk.tide.score})` : ""}.** ${mk.tide.summary || ""}`);
    if (sec.length) lines.push("", `Sectors: ${sec.filter((x) => x.changePct > 0).length} up, ${sec.filter((x) => x.changePct < 0).length} down of ${sec.length} — strongest ${sec[0].name} ${pc(sec[0].changePct)}, weakest ${sec[sec.length - 1].name} ${pc(sec[sec.length - 1].changePct)}.`);
    if (asOf) lines.push("", asOf);
    lines.push("", "_Index quotes read from Kite just now — no AI model._");
    return reply(lines.join("\n"), { datapoints: idx.slice(0, 2).map((x) => ({ label: x.name, value: `${nf(x.last)} · ${pc(x.changePct)}` })), followups: ["Which sectors are leading today, and which are weak?", "How will the market open tomorrow?", "Show the option chain of NIFTY"] });
  }
  return null;
}

/* ---- a pure data question whose data could not be read (6 Dec 2026): say so at once. A model has no live prices of its own,
   so asking one would cost tokens to say the same. */
const DATA_ONLY = new Set(["market", "quote", "scan", "delivery", "session", "daypicks", "ten", "brief"]);
// 1 Jan 2027: the trader's own account the same way. "You have no open positions" is only said of an account that was read
/** Why a read of Zerodha failed, as a sentence: the desk's own words are kept, a line of the network's is not. */
const plainWhy = (/** @type {string} */ why) => (/^[A-Z][^:]{8,200}[.!]$/.test(String(why || "")) ? String(why) : "Zerodha did not answer.");
/** @type {Record<string, string[]>} */ const ACCOUNT = { positions: ["positions", "your open positions"], exit: ["positions", "your open positions"], orders: ["orders", "your orders"], funds: ["funds", "your funds"], goal: ["goal", "today's result and the day's goal"] };
function missingAnswer(/** @type {string} */ intent, /** @type {Blocks} */ d, /** @type {{ symbol?: string }} */ { symbol = "" } = {}) {
  const own = ACCOUNT[intent];
  if (own && d.notRead && d.notRead[own[0]]) {
    const none = own[0] === "positions" || own[0] === "orders" ? "This does not mean that there are none. " : "";
    return reply(`**TradeAI could not read ${own[1]} just now.** ${plainWhy(d.notRead[own[0]])}\n\n${none}Look in Kite, and ask again in a moment.`, { confidence: "high", followups: ["Show my positions", "What does the market look like?"] });
  }
  if (!DATA_ONLY.has(intent)) return null;
  const what = { market: "the market's indices and sectors", quote: `${symbol || "the stock"}'s live price`, scan: "your watchlists' live prices", delivery: `NSE's delivery figures for ${symbol || "the stock"}`, session: "the trading calendar", daypicks: "Stocks of the Day", ten: "the Ten at 8 AM", brief: "the market and your account" }[intent];
  const st = symbol ? d[`stock_${symbol}`] : null;
  const said = (d.market && d.market.reason) || (st && st.liveError);
  const why = (said && plainWhy(said)) || (intent === "delivery" ? "NSE publishes them after the close, and none is on file for this stock yet." : "Zerodha did not answer in time, or it is not connected.");
  return reply(`TradeAI could not read ${what} just now: ${why}\n\nThis is a question the data answers, so no AI model was asked — a model has no live prices of its own. Check the Zerodha connection and ask again.`, { confidence: "high", followups: ["Is the market open tomorrow?", "Show my positions", "Brief me"] });
}

/** The instant answer for an intent, from the gathered data — or null when the data is not there. */
function instantAnswer(/** @type {string} */ intent, /** @type {Blocks} */ d, /** @type {{ symbol?: string, symbols?: string[], question?: string, person?: { name?: string, first: string } | null, now?: number }} */ { symbol = "", symbols = [], question = "", person = null, now = Date.now() } = {}) {
  if (intent === "brief") return briefAnswer(d, { person, now });
  if (intent === "scan") return scanAnswer(d.scan);
  if (intent === "compare") return compareAnswer(symbols.length ? symbols : [symbol], d);
  if (intent === "size") return sizeAnswer(symbol, d, { question, person });
  // the desk verdict (5 Dec 2026): the call card, the consensus forecast, the level map, the range lines — no model
  if (intent === "forecast") return deskVerdict(symbol, d, { ask: "forecast" });
  if (intent === "levels" && symbol && canVerdict(symbol, d) && d[`card_${symbol}`]?.card && d[`card_${symbol}`].card.available) {
    const v = deskVerdict(symbol, d, { ask: "levels" });
    if (v) return v;
  }
  if (intent === "daypicks") return dayPicksAnswer(d.daypicks);
  if (intent === "ten") return tenAnswer(d.ten);
  if (intent === "session") return sessionAnswer(d.session);
  if (intent === "exit") {
    // the exit coach's live reading of each open position the question is about (DATA.position_SYMBOL)
    const all = Object.keys(d)
      .filter((k) => k.startsWith("position_"))
      .map((k) => d[k])
      .filter((p) => p && p.coach && p.numbers);
    const list = symbol && all.some((p) => p.symbol === symbol) ? all.filter((p) => p.symbol === symbol) : all;
    if (!list.length) return null;
    /** @type {string[]} */ const lines = [];
    // 1 Jan 2027: "hold it overnight?" was answered HOLD, the reading for the next minutes, for a position Zerodha closes the same day
    if (/\b(overnight|over night|btst|stbt|carry (?:it )?(?:forward|over)|(?:till|until|for|kal|to) tomorrow|kal|tomorrow|raat)\b/i.test(question))
      lines.push(`**Not overnight.** An intraday (MIS) position is squared off by Zerodha the same day, at ${sessionFor(new Date(now + 5.5 * 3600000).toISOString().slice(0, 10)).squareOffClock} (with a charge); close it before that. Only a long can be kept, by converting it to CNC in Kite with the full amount. Below is the reading for today.`, "");
    // "which of my positions is the riskiest?": the exit coach's pressure answers — highest first
    if (list.length > 1 && /\b(riskiest|most at risk|worst|weakest|most risky|in danger)\b/i.test(question)) {
      list.sort((a, b) => (b.coach.pressure || 0) - (a.coach.pressure || 0));
      lines.push(`**Riskiest now: ${list[0].symbol}** — exit pressure ${list[0].coach.pressure}/100, the highest of your ${list.length} positions.`, "");
    }
    for (const p of list) {
      const c = p.coach;
      const n = p.numbers;
      const mark = c.state === "exit-now" ? "🛑 " : c.state === "book-part" ? "◆ " : c.state === "tighten" ? "▲ " : "";
      if (list.length > 1) lines.push(`### ${p.symbol}`);
      lines.push(`${mark}**${p.symbol} ${p.side} ${p.qty} @ ${rs(p.avg)} — ${c.word}** · exit pressure ${c.pressure}/100`);
      lines.push(`Now **${rs(n.last)}**: **${signed(n.pnl)}** (${pc(n.gainPct)})${n.best ? `, best ${signed(n.best.pnl)} at ${n.best.clock}` : ""}${num(n.givenBackPct) ? `, ${n.givenBackPct}% given back` : ""} · ${n.minutesIn} min in${num(n.minutesToSquareOff) && n.minutesToSquareOff > 0 ? `, ${n.minutesToSquareOff} to the square-off` : ""}.`);
      lines.push("", "| | Price | Note |", "|---|---|---|");
      const first = c.state === "exit-now" ? "Exit now at" : c.state === "book-part" ? `Book ${c.exit.qty} at` : "Take profit at";
      lines.push(`| **${first}** | **${rs(c.exit.price)}** | ${String(c.exit.note || "").replace(/\|/g, "/")} |`);
      lines.push(`| **Stop** | **${rs(c.stop)}** | ${c.stopKind} — only ever moved towards the price |`);
      if (c.state !== "exit-now") lines.push(`| Next target | ${rs(c.target)} | ${pc(((c.target - n.last) / n.last) * 100)} from here |`);
      const lv = p.aiLevels;
      for (const t of (lv && lv.targets) || []) {
        const rec = t.held && t.held.money ? ` · ${t.held.money.text}` : ""; // the money, not how often the price stopped there
        lines.push(`| AI target ${t.n} | ${rs(t.level)} | ${t.label}${t.status === "reached" ? " — **reached**" : ` · limit ${rs(t.limit)}${num(t.r) ? ` · ${t.r}R` : ""}${num(t.reachPct) ? ` · reach ${t.reachPct}%` : ""}`}${rec} |`);
      }
      lines.push("");
      if (c.whyLeave.length) lines.push(`**Why leave:** ${c.whyLeave.slice(0, 3).join(" ")}`);
      if (c.whyStay.length) lines.push(`**Why stay:** ${c.whyStay.slice(0, 3).join(" ")}`);
      if (!c.whyLeave.length && !c.whyStay.length) lines.push("Nothing is pressing against the position, and nothing on the tape argues for more.");
      const ob = n.orderBook;
      if (ob) lines.push(`**Order book:** buyers ${ob.buyersPct}% of the five best levels · ${ob.label}${ob.lean && !/none|learning/.test(ob.lean) ? ` · next 30 seconds leans ${String(ob.lean).toUpperCase()}` : ""}.`);
      if (lv && lv.turn) lines.push(`**Watch for a turn at ${rs(lv.turn.price)}** (${lv.turn.label})${lv.turn.sign ? `: ${lv.turn.sign}` : "."}`);
      if (lv && lv.summary) lines.push(`_AI levels (${lv.by}, ${lv.at}; ${lv.passed} of its choices passed the desk's check):_ ${lv.summary}`);
      if (p.aiOpinion) lines.push(`_AI's second opinion (${p.aiOpinion.by}, ${p.aiOpinion.at}):_ ${String(p.aiOpinion.action).replace("-", " ").toUpperCase()} — ${p.aiOpinion.reason}`);
      lines.push("");
    }
    if (d.goal && d.goal.available && d.goal.enabled) lines.push(goalLine(d.goal), "");
    lines.push("_The exit coach's live reading — arithmetic on the tape, the order book, the levels and the forecasts — with the AI's levels the desk has checked. A reading with its reasons, not a promise; nothing is traded by itself._");
    const p0 = list[0];
    return reply(lines.join("\n"), {
      datapoints: list.slice(0, 4).map((p) => ({ label: `${p.symbol} ${p.coach.word}`, value: `exit ${rs(p.coach.exit.price)} · stop ${rs(p.coach.stop)}` })),
      actions: list.slice(0, 4).map((p) => ({ kind: p.coach.state === "hold" ? "watch" : "corrective", text: p.coach.headline })),
      followups: [`Give me the AI's second opinion on my ${p0.symbol} ${p0.side}`, `What do the order book and volume say about ${p0.symbol} now?`, `Why would ${p0.symbol} reverse from here?`, list.length > 1 ? "Which of my positions is the riskiest right now?" : "How am I doing against my daily goal?"],
    });
  }
  if (intent === "goal") {
    const g = d.goal;
    if (!g || !g.available) return null;
    const lines = [
      `${g.state === "target-hit" ? "🎯 " : g.level === "danger" ? "🛑 " : g.level === "warning" ? "⚠️ " : ""}**${g.title}.** ${g.text}`,
      "",
      `| Today | Target | Daily stop | Best today | Keep at least |`,
      `|---|---|---|---|---|`,
      `| **${signed(g.pnl)}** | ${rs0(g.target)} (${g.config.targetPct}%) | ${rs0(g.stop)} (${g.config.stopPct}%) | ${signed(g.peak)} | ${g.floor ? rs0(g.floor) : "—"} |`,
      "",
      `**What to do:** ${g.action}`,
    ];
    for (const p of g.positions || []) lines.push(`- ${p.text}`);
    lines.push("", `_Target and stop are ${g.config.targetPct}% and ${g.config.stopPct}% of ${rs0(g.base)}, your available margin at the open._`);
    return reply(lines.join("\n"), { actions: g.state === "ok" ? [] : [{ kind: "corrective", text: g.action }], followups: ["Which of my positions should I book first?", "Where should I trail my stops now?"] });
  }
  if (intent === "positions") {
    if (!Array.isArray(d.positions)) return null;
    if (!d.positions.length) return reply(`You have **no open positions** right now.${d.goal ? `\n\n${goalLine(d.goal)}` : ""}`, { followups: ["Which watchlist stocks look best now?", "What does the market look like?"] });
    const tot = d.positions.reduce((/** @type {number} */ s, /** @type {Shape8} */ p) => s + (p.pnl || 0), 0);
    const rows = d.positions.map((/** @type {Shape8} */ p) => `| ${p.symbol} | ${p.side} | ${Math.abs(p.quantity)} | ${rs(p.average)} | ${rs(p.last)} | ${signed(p.pnl)} |`);
    const worst = d.positions.slice().sort((/** @type {Shape8} */ a, /** @type {Shape8} */ b) => (a.pnl || 0) - (b.pnl || 0))[0];
    return reply(
      [`You have **${d.positions.length} open position${d.positions.length === 1 ? "" : "s"}**, ${signed(tot)} in all.`, "", "| Stock | Side | Qty | Avg | Last | P&L |", "|---|---|---|---|---|---|", ...rows, "", ...(chargesLine(d.dayCharges) ? [chargesLine(d.dayCharges), ""] : []), d.goal ? goalLine(d.goal) : ""].join("\n"),
      { followups: [`What should I do with my ${worst.symbol} ${worst.side}?`, "Which of my positions is the riskiest right now?", "Where should I trail my stops?"] },
    );
  }
  if (intent === "funds") {
    if (!d.funds) return null;
    const f = d.funds;
    const spent = f.used && Object.values(f.used).some((v) => num(v) && v !== 0);
    return reply(`**Available margin:** ${rs0(f.available)}${spent ? `\n\n| Used | |\n|---|---|\n${Object.entries(f.used).filter(([, v]) => num(v) && v !== 0).slice(0, 6).map(([k, v]) => `| ${k} | ${rs0(v)} |`).join("\n")}` : ""}${d.goal ? `\n\n${goalLine(d.goal)}` : ""}`, { followups: ["How much should I risk per trade?", "How are my open positions?"] });
  }
  if (intent === "orders") {
    if (!Array.isArray(d.orders)) return null;
    if (!d.orders.length) return reply("You have **no pending orders**.", { followups: ["How are my open positions?"] });
    return reply(["**Pending orders:**", "", "| Stock | Side | Qty | Price | Type |", "|---|---|---|---|---|", ...d.orders.slice(0, 12).map((o) => `| ${o.symbol} | ${o.side} | ${o.quantity} | ${rs(o.price)} | ${o.type} |`)].join("\n"), { followups: ["Should I keep these orders or cancel them?"] });
  }
  if (intent === "alerts") {
    if (!Array.isArray(d.alerts)) return null;
    if (!d.alerts.length) return reply("No price alerts are waiting.", { followups: ["Which levels should I set alerts at?"] });
    return reply(["**Price alerts waiting:**", "", "| Stock | When | Price | Note |", "|---|---|---|---|", ...d.alerts.map((/** @type {Alert} */ a) => `| ${a.symbol} | ${a.dir} | ${rs(a.price)} | ${a.note || ""} |`)].join("\n"));
  }
  if (intent === "quote") {
    const s = d[`stock_${symbol}`];
    const q = s && s.quote;
    if (!q || !num(q.last)) return null;
    return reply(
      [`**${symbol}** is at **${rs(q.last)}** (${pc(q.changePct)} on the day).`, "", "| Open | High | Low | Prev close | VWAP | Buyers |", "|---|---|---|---|---|---|", `| ${rs(q.open)} | ${rs(q.high)} | ${rs(q.low)} | ${rs(q.prevClose)} | ${rs(q.vwap)} | ${num(q.buyersShare) ? `${q.buyersShare}%` : "—"} |`, "", num(q.volume) ? `Volume today: ${Number(q.volume).toLocaleString("en-IN")} shares.` : "", q.upperCircuit ? `Circuit limits ${rs(q.lowerCircuit)} – ${rs(q.upperCircuit)}.` : ""].filter((x, i) => i < 6 || x).join("\n"),
      { followups: [`Should I buy ${symbol} now?`, `What is the intraday plan for ${symbol}?`, `Show the option chain of ${symbol}`] },
    );
  }
  if (intent === "delivery") {
    const dv = d[`delivery_${symbol}`];
    if (!dv || !dv.last) return null;
    const l = dv.last;
    const lines = [`**${symbol} — delivery on ${dv.asOf}: ${num(l.delivPct) ? `${l.delivPct}%` : "—"} of the traded quantity${num(dv.avgDelivPct) ? ` (its usual ${dv.avgDelivPct}%)` : ""}.**`];
    if (dv.reading && dv.reading.text) lines.push("", `**${String(dv.reading.word || "").replace(/^./, (c) => c.toUpperCase())}:** ${dv.reading.text}`);
    lines.push("", "| Session | Change | Volume | Delivery |", "|---|---:|---:|---:|");
    for (const x of (dv.sessions || []).slice(0, 6)) lines.push(`| ${x.date} | ${pc(x.changePct)} | ${num(x.volume) ? Number(x.volume).toLocaleString("en-IN") : "—"} | ${num(x.delivPct) ? `${x.delivPct}%` : "—"} |`);
    /** @type {string[]} */ const extra = [];
    if (dv.trend) extra.push(`the delivery share has been ${dv.trend} over the last sessions`);
    if (num(dv.upDayShare)) extra.push(`${Math.round(dv.upDayShare * 100)}% of the delivered quantity of the last 10 sessions came on rising days`);
    if (num(l.vsAvgVolume)) extra.push(`the last session's volume was ${l.vsAvgVolume}× the usual`);
    if (extra.length) lines.push("", `${extra.join("; ").replace(/^./, (c) => c.toUpperCase())}.`);
    const q1 = d[`stock_${symbol}`] && d[`stock_${symbol}`].quote;
    if (q1 && num(q1.last)) lines.push("", `Now **${rs(q1.last)}** (${pc(q1.changePct)} on the day).`);
    lines.push("", `_${dv.note || "Delivery is published by NSE after the close."} Read from NSE's own files — no model._`);
    return reply(lines.join("\n"), { followups: [`Desk verdict for ${symbol}`, `What are the key levels for ${symbol}?`, `Should I hold ${symbol} for delivery?`] });
  }
  if (intent === "options") {
    const c = d.options;
    if (!c) return null;
    if (!c.available) return reply(c.reason || "There is no option chain for that.", { confidence: "high" });
    const v = (c.bias.votes || []).map((/** @type {any} */ x) => `- **${x.label}:** ${x.why}`);
    return reply(
      [
        `**Options on ${c.underlying}** (expiry ${c.expiry}, ${Math.round(c.daysToExpiry) < 1 ? "expires today" : `${Math.round(c.daysToExpiry)} days`}): **${c.bias.label}** (bias ${c.bias.score > 0 ? "+" : ""}${c.bias.score}).`,
        "",
        "| PCR (OI) | Max pain | Call wall | Put wall | ATM IV | Expected move |",
        "|---|---|---|---|---|---|",
        `| ${c.pcr ?? "—"} | ${rs0(c.maxPain)} | ${c.resistance ? rs0(c.resistance.strike) : "—"} | ${c.support ? rs0(c.support.strike) : "—"} | ${num(c.atmIv) ? `${c.atmIv}%` : "—"} | ±${rs(c.expectedMove && c.expectedMove.day)} a day |`,
        "",
        "### Why",
        ...v,
        ...(c.bias.cautions || []).map((/** @type {unknown} */ x) => `- ⚠️ ${x}`),
        "",
        "_One factor among the desk's readings — not a call._",
      ].join("\n"),
      { followups: [`What is the intraday plan for ${c.underlying}?`, `Should I trade ${c.underlying} tomorrow?`] },
    );
  }
  if (intent === "global") {
    const f = d.forecast;
    if (!f) return null;
    if (!f.available) return reply(`No overseas reading is available right now. ${(f.cautions || []).join(" ")}`, { confidence: "high" });
    const lines = [`**${f.headline}** — for ${f.for}.`, ""];
    if (f.open && f.nifty) lines.push("| Nifty last close | Expected open | Range of the open | Gap |", "|---|---|---|---|", `| ${rs(f.nifty.prevClose)} | **${rs(f.open.expected)}** | ${rs(f.open.low)} – ${rs(f.open.high)} | ${pc(f.open.gapPct)} |`, "", `_${f.open.basis}_`, "");
    const mk = (f.markets || []).filter((/** @type {Shape10} */ m) => num(m.changePct) || m.flowCr);
    if (mk.length) {
      lines.push("### World markets", "", "| Region | Market | Last | Change | Status |", "|---|---|---|---|---|");
      for (const m of mk.slice(0, 16)) lines.push(`| ${m.region} | ${m.name} | ${typeof m.last === "number" ? upTo2(Number(m.last)) : m.last || "—"} | ${num(m.changePct) ? pc(m.changePct) : m.flowCr ? `₹${Math.round(m.flowCr).toLocaleString("en-IN")} cr` : "—"} | ${m.session || m.asOf || m.source} |`);
      lines.push("");
    }
    lines.push("### Why", ...f.votes.slice(0, 8).map((/** @type {{ label: string, vote: number, why: string }} */ v) => `- **${v.label}** (${v.vote > 0 ? "+" : ""}${v.vote}): ${v.why}`));
    if (f.measured && f.measured.us) lines.push("", `_Measured: the Nifty's opening gap moved ${f.measured.us.beta}× the S&P 500's previous session over ${f.measured.us.days} days${num(f.measured.us.followedPct) ? `; after a move of ${f.measured.us.minMove}% or more it opened the same way ${f.measured.us.followedPct}% of the time` : ""}._`);
    if (f.sectors && f.sectors.length) lines.push("", "### Sectors", ...f.sectors.slice(0, 6).map((/** @type {any} */ x) => `- **${x.sector}** — ${x.bias}: ${x.why}`));
    if (f.news && f.news.headline) lines.push("", "### News", `- ${f.news.headline}`, ...(f.news.indiaRead ? [`- ${f.news.indiaRead}`] : []), ...(f.news.events || []).slice(0, 3).map((/** @type {any} */ e) => `- 📅 ${e}`));
    for (const c of f.cautions || []) lines.push(`- ⚠️ ${c}`);
    lines.push("", "_A reading of the cues, not a promise._");
    return reply(lines.join("\n"), { forecast: { lean: f.lean.word === "up" ? "up" : f.lean.word === "down" ? "down" : "sideways", horizon: f.for, scenarios: [] }, followups: ["Which of my watchlist stocks gain most if the market opens like this?", "What could change this before the open?", "Show the option chain of NIFTY"] });
  }
  if (intent === "social") {
    const x = d.social;
    if (!x) return null;
    const sig = x.signal;
    if (!sig && !(x.latest || []).length && !(x.stocks || []).length) return reply("The Social Media feed has nothing market-related in the last six hours yet. Add or switch on sources on the Social Media page.", { confidence: "high" });
    const tone = (/** @type {number} */ v) => (v >= 0.2 ? "🟢 bullish" : v <= -0.2 ? "🔴 bearish" : "⚪ mixed");
    const when = (/** @type {string} */ t) => (t ? new Date(t).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "");
    /** @type {string[]} */ const lines = [];
    if (sig) lines.push(`**News & social mood (last 6 hours): ${sig.mood.label} (${sig.mood.score > 0 ? "+" : ""}${sig.mood.score})** across ${sig.items} market items${sig.aiRead ? `, ${sig.aiRead} read by the AI` : ""}.`, "");
    if (sig && sig.brief && sig.brief.headline) lines.push(`> ${sig.brief.headline}`, "");
    for (const st of x.stocks || []) {
      lines.push(`### ${st.symbol} — ${st.mentions} item${st.mentions === 1 ? "" : "s"}, ${tone(st.sentiment)}`);
      for (const it of st.items.slice(0, 4)) lines.push(`- ${when(it.at)} · ${it.source}: ${it.summary || it.title}${it.impact === "high" ? " **(high impact)**" : ""}`);
      lines.push("");
    }
    if (sig && sig.stocks && sig.stocks.length) {
      lines.push("### Most talked about", "", "| Stock | Mentions | Tone | Latest |", "|---|---|---|---|");
      for (const r of sig.stocks.slice(0, 6)) lines.push(`| ${r.symbol} | ${r.mentions} | ${tone(r.sentiment)} | ${String(r.headline || "").slice(0, 70)} |`);
      lines.push("");
    }
    if ((x.latest || []).length) {
      lines.push("### Latest market items");
      for (const it of x.latest.slice(0, 6)) lines.push(`- ${when(it.at)} · ${it.source}: ${it.summary || it.title}${it.stocks && it.stocks.length ? ` _(${it.stocks.join(", ")})_` : ""}`);
    }
    lines.push("", "_Headlines and posts as published; social posts are unverified. One input among the desk's readings — not a call._");
    return reply(lines.join("\n"), { followups: [(x.stocks[0] && `Should I trade ${x.stocks[0].symbol} on this news?`) || "Which sectors are in the news today?", "How will the market open tomorrow?", "Show my positions"] });
  }
  const st = symbol ? d[`stock_${symbol}`] : null;
  // the desk's data could not be read (Zerodha not connected, no history): say so at once — a model
  // given no data could only say the same, and would be paid for it
  const noData = (/** @type {string} */ what, /** @type {string} */ why) => reply(`No ${what} right now: ${why}`, { confidence: "high", followups: ["How is the market today?", "Show my positions"] });
  if (["levels", "call", "outlook"].includes(/** @type {string} */ (intent)) && st && !st.levels && !st.daily && !st.liveCall && st.liveError) return noData(`reading for ${symbol}`, st.liveError);
  if (intent === "levels") {
    if (!st || !Array.isArray(st.levels) || !st.levels.length) return null;
    const last = st.quote && st.quote.last;
    const rows = st.levels.slice().sort((/** @type {{ price: number }} */ a, /** @type {{ price: number }} */ b) => b.price - a.price).slice(0, 12);
    const lines = [`**${symbol} — the levels that matter${num(last) ? ` around ${rs(last)}` : ""}.**`, "", "| Level | Price | Away |", "|---|---:|---:|"];
    for (const l of rows) lines.push(`| ${l.name}${num(last) ? (l.price > last ? " ▲" : " ▼") : ""} | ${rs(l.price)} | ${num(l.awayPct) ? pc(l.awayPct) : "—"} |`);
    const pv = st.outlook && st.outlook.pivots;
    if (pv && num(pv.p)) lines.push("", `_Next-session pivots: S2 ${rs(pv.s2)} · S1 ${rs(pv.s1)} · P ${rs(pv.p)} · R1 ${rs(pv.r1)} · R2 ${rs(pv.r2)}._`);
    lines.push("", "_From the desk's own ladder (prior highs and lows, VWAP, pivots, moving averages) — no model._");
    return reply(lines.join("\n"), { followups: [`What is the intraday plan for ${symbol}?`, `What does the desk's live call say on ${symbol}?`, `Should I buy ${symbol} near support?`] });
  }
  if (intent === "call") {
    if (!st || (!st.liveCall && !st.daily && !st.verdict)) return null;
    const lc = st.liveCall;
    const dl = st.daily;
    const v = st.verdict;
    const lines = [`**${symbol}${st.quote && num(st.quote.last) ? ` ${rs(st.quote.last)} (${pc(st.quote.changePct)})` : ""} — what the desk reads now.**`, ""];
    if (lc) lines.push(`- **Live call:** ${lc.headline || lc.state}${num(lc.score) ? ` — score ${lc.score}${num(lc.threshold) ? ` of ${lc.threshold} needed` : ""}` : ""}.`, `- **VWAP:** ${rs(lc.vwap)}${num(lc.vsVwapPct) ? ` (price ${pc(lc.vsVwapPct)} from it)` : ""} · **RSI 5-min:** ${num(lc.rsi5) ? Math.round(lc.rsi5) : "—"}`);
    if (lc && Array.isArray(lc.earlyWarnings) && lc.earlyWarnings.length) lines.push(`- **Early warnings:** ${lc.earlyWarnings.join("; ")}`);
    if (dl) lines.push(`- **Daily:** score ${dl.score ? `${dl.score.value} (${dl.score.label})` : "—"} · RSI 14 ${num(dl.rsi14) ? Math.round(dl.rsi14) : "—"} · MACD histogram ${num(dl.macdHist) ? dl.macdHist.toFixed(2) : "—"} · ADX ${num(dl.adx) ? Math.round(dl.adx) : "—"}${dl.supertrendDir ? ` · Supertrend ${dl.supertrendDir > 0 ? "up" : "down"}` : ""}`);
    const q0 = st.quote;
    if (q0 && num(q0.high) && num(q0.low)) lines.push(`- **Today:** range ${rs(q0.low)} – ${rs(q0.high)}${num(q0.volume) ? ` · volume ${Number(q0.volume).toLocaleString("en-IN")} shares` : ""}${dl && num(dl.relVolume) ? ` (${dl.relVolume.toFixed(1)}× the usual)` : ""}`);
    if (lc && (num(lc.last15Pct) || num(lc.last30Pct))) lines.push(`- **Momentum:** ${pc(lc.last15Pct)} in the last 15 minutes, ${pc(lc.last30Pct)} in the last 30`);
    if (dl && num(dl.rsi14)) lines.push(`- **Overbought or oversold:** 14-day RSI ${Math.round(dl.rsi14)} — ${dl.rsi14 >= 70 ? "overbought" : dl.rsi14 <= 30 ? "oversold" : "neither"} (70 and 30 are the usual marks)`);
    if (q0 && num(q0.buyersShare)) lines.push(`- **Order book:** buyers hold ${q0.buyersShare}% of the pending quantity${num(q0.buyersQty) && num(q0.sellersQty) ? ` (${Number(q0.buyersQty).toLocaleString("en-IN")} to buy, ${Number(q0.sellersQty).toLocaleString("en-IN")} to sell)` : ""}`);
    const w52 = dl && dl.week52;
    if (w52 && num(w52.high) && num(w52.low)) lines.push(`- **52 weeks:** high ${rs(w52.high)}, low ${rs(w52.low)}${num(w52.fromHighPct) ? ` — ${pc(w52.fromHighPct)} from the high` : ""}`);
    if (v && v.stance) lines.push(`- **All timeframes:** ${v.stance}${v.convictionLabel ? ` (${v.convictionLabel})` : ""}${v.summary ? ` — ${v.summary}` : ""}`);
    if (st.odds && st.odds.graded && st.odds.graded.length) lines.push(`- **Measured odds:** ${st.odds.graded.map((/** @type {any} */ g) => `${g.kind} ${g.side} grade ${g.grade}${num(g.winPct) ? ` (${g.winPct}% of ${g.trades})` : ""}`).join("; ")}`);
    lines.push("", "_The desk's own engines — no model. Ask “should I…” for a judgement._");
    return reply(lines.join("\n"), { followups: [`Should I buy ${symbol} now?`, `What are the key levels for ${symbol}?`, `What is the outlook for ${symbol} next session?`] });
  }
  if (intent === "outlook") {
    const o = st && st.outlook;
    if (!o) return null;
    const lines = [`**${symbol} — next session: ${o.headline || o.call || o.lean}.**`, "", `- **Lean:** ${o.lean}${num(o.score) ? ` (score ${o.score})` : ""}${num(o.agreement) ? `, ${o.agreement}% of the evidence agrees` : ""}`];
    if (o.range && num(o.range.low)) lines.push(`- **A normal day's range:** ${rs(o.range.low)} – ${rs(o.range.high)}`);
    if (o.pivots && num(o.pivots.p)) lines.push(`- **Pivots:** S1 ${rs(o.pivots.s1)} · P ${rs(o.pivots.p)} · R1 ${rs(o.pivots.r1)}`);
    if (Array.isArray(o.scenarios) && o.scenarios.length) lines.push("", "### Scenarios", ...o.scenarios.map((/** @type {any} */ x) => `- ${typeof x === "string" ? x : x.text || x.if ? `${x.if || ""} → ${x.then || ""}` : JSON.stringify(x)}`));
    lines.push("", "_The desk's Next-Session Outlook (arithmetic) — not a promise. Ask Deep for the AI's reading._");
    return reply(lines.join("\n"), { forecast: { lean: o.lean === "up" || o.lean === "down" ? o.lean : "sideways", horizon: "next session", scenarios: [] }, followups: [`What is the intraday plan for ${symbol}?`, `What are the key levels for ${symbol}?`, `Deep research on ${symbol}`] });
  }
  if (intent === "market") {
    const mk = d.market;
    if (mk && mk.available === false) return noData("market reading", mk.reason || "the market data is not available.");
    if (!mk) return null;
    // a question about sectors or one index is answered about THAT, from Kite's index quotes (6 Dec 2026) — no model
    const focused = marketFocus(mk, question);
    if (focused) return focused;
    /** @type {string[]} */ const lines = [];
    if (mk.tide) lines.push(`**The market now: ${mk.tide.label || ""}${num(mk.tide.score) ? ` (tide ${mk.tide.score})` : ""}.** ${mk.tide.summary || ""}`, "");
    if (mk.vix && num(mk.vix.last)) lines.push(`India VIX ${mk.vix.last.toFixed(2)}${num(mk.vix.changePct) ? ` (${pc(mk.vix.changePct)})` : ""}.`, "");
    lines.push(...indexTable(mk));
    const sec = (mk.sectors || []).filter((/** @type {{ name: string, changePct: number }} */ x) => num(x.changePct)).sort((/** @type {{ name: string, changePct: number }} */ a, /** @type {{ name: string, changePct: number }} */ b) => b.changePct - a.changePct);
    if (sec.length) {
      lines.push("| Sector | Change |", "|---|---:|");
      for (const x of [...sec.slice(0, 4), ...(sec.length > 8 ? sec.slice(-4) : sec.slice(4))]) lines.push(`| ${x.name}${x.changePct > 0 ? " ▲" : x.changePct < 0 ? " ▼" : ""} | ${pc(x.changePct)} |`);
    }
    for (const n of (mk.notes || []).slice(0, 3)) lines.push(`- ${n}`);
    if (!lines.length) return null;
    lines.push("", "_From the desk's market reading — no model._");
    return reply(lines.join("\n"), { followups: ["Why is the market moving today?", "How will the market open tomorrow?", "Show my positions"] });
  }
  if (intent === "pnl") {
    const h = d.pnl;
    if (!h || h.error || !h.last30) return null;
    const l = h.last30;
    const j = h.journal3m;
    if (!l.days && !(j && j.trades)) return reply("No saved Trade Analysis days in the last 30 days yet, so there are no results to show. They are saved from the 3:45 PM report or the Trade Analysis page.", { confidence: "high", followups: ["Show my positions", "How am I doing against my daily target?"] });
    // 1 Jan 2027: with no day saved the Journal still has the trades; "no results" was said beside three months of them
    const lines = l.days ? [`**Last 30 days: net ${signed(l.net)}** over ${l.days} saved day${l.days === 1 ? "" : "s"} and ${l.trades || 0} trades (profit ${rs0(l.profit)}, loss ${rs0(Math.abs(l.loss || 0))}, charges ${rs0(l.charges)}).`, ""] : [];
    if (Array.isArray(h.recentDays) && h.recentDays.length) {
      lines.push("| Day | Net | Trades |", "|---|---:|---:|");
      for (const x of h.recentDays.slice(0, 7)) lines.push(`| ${x.date} | ${signed(x.net)} | ${x.trades ?? "—"} |`);
      lines.push("");
    }
    if (j && j.trades) lines.push(`**Journal, 3 months:** ${j.trades} trades, win rate ${num(j.winRate) ? `${Math.round(j.winRate)}%` : "—"}, profit factor ${num(j.profitFactor) ? j.profitFactor.toFixed(2) : "—"}, expectancy ${signed(j.expectancy)}, deepest drawdown ${signed(j.maxDrawdown)}.`);
    lines.push("", "_From your saved Trade Analysis days and journal — no model._");
    return reply(lines.join("\n"), { followups: ["What are my biggest mistakes?", "Which hour of the day loses me most?", "How am I doing against my daily target?"] });
  }
  if (intent === "plan") {
    const p = d.plan;
    if (!p) return null;
    if (!p.available) return reply(p.reason || "There is no intraday plan for that.", { confidence: "high" });
    const dd = p.decision;
    const L = p.plans.long;
    const S = p.plans.short;
    return reply(
      [
        `**Intraday plan for ${p.symbol}** (${p.marketOpen ? "today's session, as planned before the open" : `next session, ${p.nextSession}`}): **${dd.headline}**`,
        "",
        `Because ${dd.why}.${num(dd.strength) ? ` Plan strength ${dd.strength}/100.` : ""}`,
        "",
        "| | Trigger | Stop | Target 1 | Target 2 |",
        "|---|---|---|---|---|",
        `| Long | above ${rs(L.entry)} | ${rs(L.stop)} | ${rs(L.targets[0])} | ${rs(L.targets[1])} |`,
        `| Short | below ${rs(S.entry)} | ${rs(S.stop)} | ${rs(S.targets[0])} | ${rs(S.targets[1])} |`,
        "",
        `**Expected open** ${rs(p.open.expected)} · **range** ${rs(p.range.low)} – ${rs(p.range.high)}`,
        "",
        "### For",
        ...(dd.for.length ? dd.for.map((/** @type {unknown} */ x) => `- ${x}`) : ["- Nothing stands out."]),
        "### Against",
        ...(dd.against.length ? dd.against.map((/** @type {unknown} */ x) => `- ${x}`) : ["- Nothing stands out."]),
        "### Before you trade it",
        ...dd.checklist.map((/** @type {unknown} */ x, /** @type {number} */ i) => `${i + 1}. ${x}`),
      ].join("\n"),
      { forecast: { lean: p.lean.chartBucket === "up" ? "up" : p.lean.chartBucket === "down" ? "down" : "sideways", horizon: "next session", scenarios: [] }, followups: [`Explain the ${p.symbol} plan in simple words`, `Show the option chain of ${p.symbol}`, `What could go wrong with this ${p.symbol} plan?`] },
    );
  }
  return null;
}

/* ------------------------------------------------------- knowledge questions (no model) */
// "What is open interest?", "explain T+1", "rules for the F&O ban", "what did Livermore teach?" — a question
// about how markets and trading work, not about the trader's own account or a named stock, is answered
// from the desk's knowledge base (market/knowledge.js) at once, free, even without an AI key.
const EDU = /\b(what is|what are|what's|whats|what does|explain|meaning of|define|definition|how does|how do|how is|how are|difference between|rules? (for|of|on)|tell me about|teach me|basics of|how to (read|use|calculate|trade)|who (was|is))\b/;
const PERSONAL = /\b(my|mine|i have|i hold|i own|should i|can i|do i)\b/;

/** True when a question asks how something works (and is not about the trader's own account). */
function isKnowledgeQuestion(/** @type {string} */ question) {
  const q = ` ${String(question || "").toLowerCase().replace(/\s+/g, " ")} `;
  return EDU.test(q) && !PERSONAL.test(q);
}

// 1 Jan 2027: "How is the market today?" (one of the desk's own suggestions) and "What is GIFT Nifty saying?" were answered from
// the knowledge base, because "how is" and "what is" also open a question about how something works. A question about NOW is one
// for the live data; "What is open interest?" stays a question for the book.
const NOW_WORDS = /\b(today|tonight|tomorrow|now|currently|at the moment|this (morning|afternoon|evening|week|month)|live|latest|saying|doing|looks?( like)?|looking|showing|leading|lagging|(how (is|are)|how's) (the )?(indian )?(stock )?(markets?(?! (cap|maker|order|depth|regulat|work|structur))|nifty( 50)?|bank ?nifty|sensex|sectors?))\b/;
/** True when a question that reads like a definition asks for the state of things now, and the desk has the data for it. */
function asksForNow(/** @type {string} */ question, /** @type {ClassifyOut} */ route) {
  return Boolean(route && route.intent && NOW_WORDS.test(String(question || "").toLowerCase()));
}

/** The instant answer from the knowledge base's best topics. @param hits from knowledge.search() */
function knowledgeAnswer(/** @type {SearchRow[]} */ hits) {
  if (!hits || !hits.length) return null;
  const [top, ...rest] = hits;
  const lines = [`**${top.title}** · _${top.area}_`, "", ...top.rules.slice(0, 6).map((r) => `- ${r}`)];
  const more = rest.filter((h) => h.score >= Math.max(6, top.score / 2)).slice(0, 2);
  if (more.length) lines.push("", ...more.map((h) => `**Related — ${h.title}:** ${h.rules[0]}`));
  lines.push("", "_From the desk's knowledge base: no model was asked. For an explanation applied to today's market or to your positions, ask again with the thinking level set higher._");
  return reply(lines.join("\n"), { confidence: "high", followups: [...more.map((h) => `Explain ${h.title.replace(/\s*\(.*\)$/, "")}`), "How does this apply to today's market?"].slice(0, 3) });
}

module.exports = {
  plainWhy,
  missingAnswer, classify, plainly, instantAnswer, MODES, JUDGE, DEEP, isKnowledgeQuestion, asksForNow, knowledgeAnswer, briefAnswer, scanAnswer, compareAnswer, sizeAnswer };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../academy/curriculum").ChScenario} ChScenario */
/** @typedef {import("../chattrade/validate").MisPosition} MisPosition */
/** @typedef {import("../market/knowledge").SearchRow} SearchRow */
/** @typedef {import("../market/next-session").TimesForClosingAuction} TimesForClosingAuction */
/** @typedef {import("../market/next-session").TimesForPhase} TimesForPhase */
/** @typedef {import("../market/next-session").VerifyForOut} VerifyForOut */
/** @typedef {import("../trading/discipline").CleanDisciplineOut} CleanDisciplineOut */
/** @typedef {import("../trading/livebook").PricedRow} PricedRow */
/** @typedef {import("./tradeai").GatherDataGoalConfig} GatherDataGoalConfig */
/** @typedef {import("./tradeai").GatherDataGoal} GatherDataGoal */
/** @typedef {import("./verdict").DeskVerdictDeskHorizon} DeskVerdictDeskHorizon */
/** @typedef {import("./verdict").DeskVerdictDesk} DeskVerdictDesk */
/** @typedef {import("./verdict").PartsOfStVerdict} PartsOfStVerdict */
/** @typedef {{ followups?: string[], confidence?: string, actions?: { kind: string, text?: string }[], forecast?: { lean: string, horizon: string, scenarios: ChScenario[] }, datapoints?: { label: string, value: string }[] }} Extra */
/** @typedef {{ dayPnl: number, chargesAndTaxes: number, brokerage: number, taxesAndFees: number, onOrdersToday: number, toCloseOpen: number, netPnl: number, note: string }} Shape */
/** @typedef {{ enabled: boolean, available: boolean, day?: string, base?: number, target: number, stop: number, pnl: number, peak: number, trough?: number, floor?: null, collectFrom?: number, peakAt?: number | null, path?: number[][], protectFrom?: number, protecting?: boolean, gaveBackPct?: number, progressPct: number, open?: number, state: string, level?: string, title: string, text?: string, action: string, positions?: (PricedRow | MisPosition)[], events?: string[], config?: GatherDataGoalConfig | CleanDisciplineOut, pledge?: number | null, done?: boolean }} Shape2 */
/** @typedef {{ phase: string, picks: PickT[], asOf?: string, callsToday?: CallsTodayRow[], record?: { forecast15RightPct?: number, forecast5RightPct?: number, longs?: Worth, shorts?: Worth }, market?: any, modelProven?: boolean, watchBeforeOpen?: string[] }} Shape3 */
/** @typedef {{ symbol: string, side: string, watchOnly?: boolean, score?: number, chancePct?: number, changePct: number, entry?: number, stop?: number, target?: number, reasons?: string[] }} PickT */
/** @typedef {{ symbol: string, side: string, at: string, result: string, netR: number }} CallsTodayRow */
/** @typedef {{ session: string, forToday?: boolean, picks: PickT2[], record?: TenRecord | null, why?: string, publishedAt?: string | number, stale?: boolean, headline?: string }} Shape4 */
/** @typedef {{ rank: number, symbol: string, sector: string, expRangePct: number, usualRangePct: number, lean: string, leanProven: boolean, upAbove: number, downBelow: number, expOpen: number }} PickT2 */
/** @typedef {{ at: string, nowClock: string, today: Today, next: Next, session: Session, skipped: SkippedRow[], upcoming: SkippedRow[], calendar: Calendar, verify: VerifyForOut, refreshAt: number }} Shape5 */
/** @typedef {{ date: string, weekday: string, label: string, short: string, trading: boolean, special: string, holiday: string, status: string, text: string }} Today */
/** @typedef {{ date: string, weekday: string, label: string, short: string, daysAway: number, special: string, preOpenAt: number, opensAt: number, closesAt: number, preOpenClock: string, openClock: string, closeClock: string, closingAuction: TimesForClosingAuction, squareOffAt: number, squareOffClock: string, phases: TimesForPhase[] }} Next */
/** @typedef {{ date: string, isToday: boolean, phase: string, preOpenAt: number, opensAt: number, closesAt: number }} Session */
/** @typedef {{ date: string, weekday: string, short: string, reason?: string, name: string, daysAway?: number }} SkippedRow */
/** @typedef {{ source: string, years: Record<string, string>, sourceName: string, sourceUrl: string, lastSuccessAt: string | null, lastAttemptAt: string | null, lastError: string, known: boolean }} Calendar */
/** @typedef {{ direction: string | null, probability?: number | null, proven?: boolean, tradeable?: boolean, id?: string, name: string, low68?: number, high68?: number, entry?: { low: number, high: number } | null, stop?: number | null, targets?: (number | { price: number })[], verdict?: string, target?: number | null, range68?: { low: number, high: number } }} Shape6 */
/** @typedef {{ price: number, holdPct: number | null, mirrorPct?: number | null, tests: number, proven?: boolean, side?: string, label?: string, awayPct?: number, names?: string[] }} Shape7 */
/** @typedef {{ symbol: string, side: string, quantity: number, average: number, last: number, pnl: number, exchange?: string, product?: string, m2m?: number }} Shape8 */
/** @typedef {{ reason?: string, available: boolean, lists: { name: string, count: number }[], total: number, read: number, rows: Row[] }} Sc */
/** @typedef {{ symbol: string, list: string, last: number, changePct: number, today: Shape6, next: Shape6, support: Shape7, resistance: Shape7 }} Row */
/** @typedef {{ tide: { score: number, label: string, summary: string }, sectors: { name: string, changePct: number }[], vix?: { last: number, changePct: number }, live?: boolean, notes?: Note[], indices?: Indice[] }} Mk */
/** @typedef {{ id: string, topic: string, title: string, stance: string, side: string, text: string, weight?: number, counts?: boolean }} Note */
/** @typedef {{ name: string, last: number, changePct: number, fromOpenPct: number }} Indice */
/** @typedef {{ region: string, name: string, last: number, changePct: number, session: string, flowCr?: unknown }} Shape10 */
/** @typedef {NonNullable<ReturnType<typeof classify>>} ClassifyOut */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof reply>>["datapoints"]>[number]} ReplyDatapoint */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof reply>>["forecast"]>} ReplyForecast */
/** @typedef {{ side: string, entry: number, stop: number, per: number, qty: number | null, cost: number | null, target: number | null, r: number | null, from: string, before: Shape7[], held: boolean }} Plan */
/** The data gathered for a question: one block per thing read, many keyed by symbol ("stock_SBIN"), from many sources. @typedef {Record<string, any>} Blocks */
/** What calls of one side have been worth. @typedef {{ n?: number, avgR?: number | null, word?: string }} Worth */
/** @typedef {{ sessions?: number, rangePct?: number, allRangePct?: number, leanCalls?: number, leanRightPct?: number, leanAnyPct?: number }} TenRecord */
/** @typedef {{ s: string, v: NonNullable<ReturnType<typeof deskVerdict>> & { desk: DeskVerdictDesk } }} Compared */
/** @typedef {{ symbol: string, dir: string, price: number, note?: string }} Alert */
