"use strict";
// The trader's own file, for TradeAI (1 Jan 2027, the owner): everything DrishtiAI knows about the trader, in one read.
//
// WHY: "my trade behaviour, area of improvement" was answered with "your journal statistics did not load". The journal was there;
// the words of the question had no "profit", "loss" or "journal" in them, so it was never read. Now the file goes with every question
// of the owner's that a model answers, whatever its words (ai/tradeai.js), and single trades, the guards, the holdings, the desk's
// own record and a stock's history are readers the model asks for by name.
//
// Read-only: the journal, the day records, the Execution Lab and the register of learnings, each on its own, so that one that cannot
// be read takes nothing else with it and is named in `notRead`. Amounts are rupees here; ai/private.js takes them out before
// an AI company sees them. Nothing in this file places or changes an order.

const { num, round2: r2 } = require("./figures");
const { ownWords } = require("./ai/private");

const DAY = 86400000;
const IST = 5.5 * 3600000;
const dayOf = (/** @type {number} */ ms) => new Date(ms + IST).toISOString().slice(0, 10);
const clockOf = (/** @type {number} */ ms) => new Date(ms + IST).toISOString().slice(11, 16);
const pct = (/** @type {number} */ a, /** @type {number} */ b) => (b > 0 ? Math.round((a / b) * 100) : null);

/** One line of a table "by hour", "by stock"…: how many, how many won, what was left after charges. */
const row = (/** @type {Group} */ g) => ({ what: g.label || g.key, trades: g.trades, winPct: pct(g.wins, g.trades), net: r2(g.net) });

/** The figures of a set of closed trades that say how it went. */
function sums(/** @type {Stats} */ s) {
  return { trades: s.trades, tradingDays: s.tradingDays, greenDays: s.greenDays, winPct: s.winRate, net: s.net, charges: s.charges, avgWin: s.avgWin, avgLoss: s.avgLoss, payoff: s.payoff, profitFactor: s.profitFactor, expectancy: s.expectancy, largestWin: s.largestWin, largestLoss: s.largestLoss, maxDrawdown: s.maxDrawdown, longestWinningRun: s.bestStreak, longestLosingRun: s.worstStreak, avgHoldMinutes: s.avgHoldMin };
}

/** What the trader did next after a win and after a loss on the same day, and how the later trades of a day went. Counted, not judged. */
function sequence(/** @type {Trip[]} */ trips) {
  /** @type {Map<string, Trip[]>} */ const days = new Map();
  for (const t of trips) {
    if (t.open || !num(t.entryAt) || !num(t.net)) continue;
    const k = dayOf(t.entryAt);
    days.set(k, [...(days.get(k) || []), t]);
  }
  const cut = () => ({ trades: 0, wins: 0, net: 0 });
  const out = { afterAWin: cut(), afterALoss: cut(), within10MinutesOfALoss: cut(), firstTwoTradesOfTheDay: cut(), fifthTradeAndLater: cut() };
  const add = (/** @type {ReturnType<typeof cut>} */ c, /** @type {Trip} */ t) => {
    c.trades += 1;
    if (t.net > 0) c.wins += 1;
    c.net += t.net;
  };
  for (const list of days.values()) {
    list.sort((a, b) => a.entryAt - b.entryAt);
    list.forEach((t, i) => {
      // the last trade that was over when this one began: what the trader knew then
      const before = list.filter((x) => num(x.exitAt) && Number(x.exitAt) <= t.entryAt).sort((a, b) => Number(b.exitAt) - Number(a.exitAt))[0];
      if (before) add(before.net > 0 ? out.afterAWin : out.afterALoss, t);
      if (before && before.net <= 0 && t.entryAt - Number(before.exitAt) <= 10 * 60000) add(out.within10MinutesOfALoss, t);
      if (i < 2) add(out.firstTwoTradesOfTheDay, t);
      if (i >= 4) add(out.fifthTradeAndLater, t);
    });
  }
  return Object.fromEntries(Object.entries(out).map(([k, c]) => [k, { trades: c.trades, winPct: pct(c.wins, c.trades), net: r2(c.net) }]));
}

// the trader's own words go without their numbers: "lost 1200 on 250" says an amount and a size that no rule could tell from a price
const tradeRow = (/** @type {Trip} */ t) => ({
  date: num(t.exitAt) ? dayOf(t.exitAt) : dayOf(t.entryAt),
  symbol: t.symbol,
  side: t.side,
  in: clockOf(t.entryAt),
  out: num(t.exitAt) ? clockOf(t.exitAt) : null,
  entry: r2(t.entryAvg),
  exit: num(t.exitAvg) ? r2(t.exitAvg) : null,
  movePct: num(t.exitAvg) && t.entryAvg > 0 ? r2(((t.exitAvg - t.entryAvg) / t.entryAvg) * 100 * (t.side === "short" ? -1 : 1)) : null,
  net: num(t.net) ? r2(t.net) : null,
  charges: num(t.charges) ? r2(t.charges) : null,
  heldMinutes: num(t.holdMin) ? Math.round(t.holdMin) : null,
  ...(t.tags && t.tags.setup ? { setup: ownWords(t.tags.setup) } : {}),
  ...(t.tags && t.tags.mistakes && t.tags.mistakes.length ? { mistakes: t.tags.mistakes.map(ownWords) } : {}),
  ...(t.tags && t.tags.note ? { note: ownWords(t.tags.note).slice(0, 160) } : {}),
});

/** @param {Args} args */
function makeTraderFile({ trading, analysis = null, feedback = null, now = () => Date.now() }) {
  /** The whole file, or for a question about one stock the short one with this stock's own trades. */
  async function trader(/** @type {string | null} */ symbol = null) {
    /** @type {string[]} */ const notRead = [];
    /** @template T @param {string} what @param {() => T} fn @returns {Promise<T | null>} */
    const part = async (what, fn) => {
      // a long journal takes a while to add up: quotes and orders are served between the parts
      await new Promise((go) => setImmediate(go));
      try {
        return fn();
      } catch (_) {
        notRead.push(what);
        return null;
      }
    };
    const t = now();
    const s3 = await part("the journal's last three months", () => trading.journal.view({ from: t - 92 * DAY }).stats);
    const all = await part("the journal since the first trade", () => trading.journal.view({}).stats);
    const deep = symbol ? null : await part("holding times", () => trading.journal.analytics({ from: t - 92 * DAY }));
    const trips = (await part("the trades one by one", () => trading.journal.trips({ from: t - 92 * DAY }).filter((x) => !x.open))) || [];
    const empty = Boolean(all && !all.trades);
    const by = s3 && s3.by;
    /** @type {Record<string, unknown>} */ const out = {
      about: "The trader's own record from Zerodha's fills (the Journal), after charges. winPct = trades that made money after charges. Few trades prove little: say how many a figure rests on.",
      hasTrades: all ? all.trades > 0 : null,
      last3Months: s3 && s3.trades ? sums(s3) : null,
      sinceTheFirstTrade: all && all.trades ? { from: num(trading.journal.firstAt()) ? dayOf(Number(trading.journal.firstAt())) : null, ...sums(all) } : null,
      today: trips.filter((x) => dayOf(Number(x.exitAt)) === dayOf(t)).map(tradeRow).slice(-12),
    };
    if (symbol) {
      const own = (await part(`your trades in ${symbol}`, () => trading.journal.trips({ symbol }).filter((x) => !x.open && x.symbol === symbol))) || [];
      out.thisStock = own.length ? { symbol, trades: own.length, winPct: pct(own.filter((x) => x.net > 0).length, own.length), net: r2(own.reduce((a, x) => a + x.net, 0)), last: own.slice(-5).reverse().map(tradeRow) } : { symbol, trades: 0 };
    }
    if (by && s3 && s3.trades) {
      out.bySide = by.side.map(row);
      out.byHourOfEntry = by.hour.slice(0, 8).map(row);
      if (!symbol) {
        out.byWeekday = by.weekday.map(row);
        out.byKind = by.kind.map(row);
        out.bestStocks = by.symbol.filter((g) => g.net > 0).slice(0, 6).map(row);
        out.worstStocks = by.symbol.filter((g) => g.net < 0).slice(-6).reverse().map(row);
        out.bySetupTagged = by.setup.slice(0, 8).map(row);
      }
      out.mistakesTagged = by.mistake.slice(0, 8).map(row);
      out.habits = sequence(trips);
    }
    if (deep && deep.holding) out.byHoldingTime = deep.holding.filter((g) => g.trades > 0).map(row);
    if (deep && deep.health) out.journalHealth = { score: deep.health.score, label: deep.health.label, outOf: 100, parts: deep.health.parts.map((x) => ({ what: x.label, score: x.score })) };
    if (!empty) {
      const g = await part("green days that turned red", () => trading.greenDays().summary);
      if (g && g.green) out.greenDays = { daysInProfitAtSomeTime: g.green, endedRed: g.red, gaveBackMoreThanHalf: g.half, kept: g.kept, atTheirBest: g.atPeaks, ended: g.ended, gaveBack: g.gaveBack, tradesAfterTheBest: g.afterBest && { days: g.afterBest.days, trades: g.afterBest.trades, net: g.afterBest.net }, usualTimeOfTheBest: g.usualPeakClock };
    }
    if (!symbol) {
      if (s3) out.lastDays = s3.calendar.slice(-10).reverse().map((d) => ({ date: d.key, trades: d.trades, wins: d.wins, net: r2(d.net) }));
      if (!empty) {
        const e = await part("before and after the change of method", () => trading.journal.eras({}));
        if (e && e.before && e.after && e.before.trades && e.after.trades) out.beforeAndAfter = { changedOn: e.split, verdict: e.verdict, behaviour: (e.behaviour || []).slice(0, 8) };
      }
    }
    if (analysis) {
      const l = await part("the register of learnings", () => /** @type {NonNullable<typeof analysis>} */ (analysis).learnings());
      if (l && l.learnings && l.learnings.length) out.learnings = l.learnings.slice(0, symbol ? 4 : 10).map((/** @type {Any} */ x) => {
        const say = (/** @type {unknown} */ s) => (x.kind === "own" && s ? ownWords(s) : s);
        return { title: say(x.title), text: say(x.text), rule: say(x.rule), status: x.status, seen: x.count };
      });
      const lab = symbol ? null : await part("the Execution Lab's replays", () => /** @type {NonNullable<typeof analysis>} */ (analysis).labRange({}));
      if (lab && lab.worked) out.executionLab = { daysReplayed: lab.worked, habitsThatCost: (lab.flags || []).slice(0, 8).map((/** @type {Any} */ f) => ({ what: f.name, times: f.count, net: f.net })) };
    }
    if (feedback) {
      const f = await part("what your orders cost in slippage", () => /** @type {NonNullable<typeof feedback>} */ (feedback).view());
      if (f) out.ownOrders = { slippage: f.slippage && f.slippage.text, trades: f.trades && f.trades.all ? f.trades.all.text : null, byGrade: ((f.trades && f.trades.byGrade) || []).slice(0, 5).map((/** @type {Any} */ x) => ({ grade: x.id, text: x.text })) };
    }
    if (notRead.length) out.notRead = notRead;
    return out;
  }

  /** Single trades: of a day (YYYY-MM-DD), of a stock, or the latest. */
  function trades(/** @type {{ symbol?: string, query?: string }} */ { symbol = "", query = "" } = {}) {
    const days = (String(query).match(/\d{4}-\d{2}-\d{2}/g) || []).slice(0, 2).sort();
    const from = days[0] ? Date.parse(`${days[0]}T00:00:00+05:30`) : null;
    const to = days[0] ? Date.parse(`${days[1] || days[0]}T23:59:59+05:30`) : null;
    const list = trading.journal.trips({ from, to, symbol }).filter((x) => !x.open && (!symbol || x.symbol === symbol));
    return { ...(query && !days.length ? { note: "No date was given as YYYY-MM-DD: these are the latest trades, not those of a certain day." } : {}), from: days[0] || null, to: days[1] || days[0] || null, symbol: symbol || null, found: list.length, shown: Math.min(40, list.length), trades: list.slice(-40).reverse().map(tradeRow) };
  }

  /** The guards on the account: the switch, the risk guard, the Loss Shield. */
  async function guards() {
    const st = trading.status();
    /** @type {Record<string, unknown>} */ const out = { zerodhaConnected: Boolean(st.connected), tradingSwitch: st.enabled ? "on" : "off" };
    if (!st.connected) return { ...out, note: "Zerodha is not connected: today's standing is not known." };
    const [r, s] = await Promise.all([trading.riskStatus().catch(() => null), trading.shieldStatus().catch(() => null)]);
    out.riskGuard = r ? { on: r.enabled, locked: r.locked, why: (r.lock && r.lock.reason) || (r.breach && r.breach.reason) || null, ordersToday: r.ordersToday, openPositions: r.openCount } : "could not be read just now";
    out.lossShield = s
      ? { on: s.enabled, locked: s.locked, why: (s.lock && s.lock.reason) || (s.breach && s.breach.reason) || null, tradesToday: s.trades && s.trades.count, tradesAllowed: s.trades && s.trades.limit, lossOfTheDayUsedPct: s.day && s.day.limit ? pct(s.day.loss, s.day.limit) : null, lossOfTheWeekUsedPct: s.week && s.week.limit && num(s.week.loss) ? pct(s.week.loss, s.week.limit) : null }
      : "could not be read just now";
    return out;
  }

  async function holdings() {
    const list = await trading.holdings();
    return (Array.isArray(list) ? list : []).slice(0, 40).map((h) => ({ symbol: h.symbol, exchange: h.exchange, quantity: h.quantity, average: h.average, last: h.last, dayChangePct: h.dayChangePct }));
  }

  return { trader, trades, guards, holdings };
}

module.exports = { makeTraderFile, sequence };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./trading/service").TradingService>} TradingService */
/** @typedef {InstanceType<typeof import("./analysis/service").DayAnalysis>} AnalysisService */
/** @typedef {ReturnType<TradingService["journal"]["view"]>["stats"]} Stats */
/** @typedef {ReturnType<TradingService["journal"]["trips"]>[number]} Trip */
/** @typedef {{ key?: string, label?: string, trades: number, wins: number, net: number }} Group */
/** @typedef {import("./types/records").Stored} Any */
/** @typedef {{ trading: TradingService, analysis?: AnalysisService | null, feedback?: { view: () => any } | null, now?: () => number }} Args */
