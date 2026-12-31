"use strict";
// The trader's own behaviour over the days shown (3 Dec 2026, the owner: "AI will analyse everything and display the trading
// behaviour, timings, win rate, system suggestions, what to continue, what to avoid"). The desk works these figures out itself,
// from the Retrospective's days and trades; the page draws them and the AI is given them, so it never has to calculate.
//
// "Continue" and "avoid" are plain rules on the record: a group of trades (a time of entry, a side, a holding time, a weekday,
// a stock) whose net is clear of luck, counted by whole days. They describe what has happened, not what will. Until 28 Dec 2026
// three trades were enough ("Continue: Tuesday trades"); a warning still needs less than praise, because it only saves money.
// Pure arithmetic: no AI, no network, no orders.

const { stats } = require("../market/tradecore");

const KEEP = { trades: 20, days: 10, t: 2 };
const AVOID = { trades: 10, days: 5, t: -1.5 };
const { num, r2 } = require("../figures");
const pct = (/** @type {number} */ a, /** @type {number} */ b) => (b ? Math.round((a / b) * 100) : null);
const total = (/** @type {ListRow[]} */ list, /** @type {(t: ListRow) => number} */ f) => list.reduce((a, x) => a + (num(f(x)) ? f(x) : 0), 0);

const HOLD = [
  ["under 15 min", (/** @type {number} */ m) => m < 15],
  ["15–60 min", (/** @type {number} */ m) => m < 60],
  ["1–3 hours", (/** @type {number} */ m) => m < 180],
  ["over 3 hours", () => true],
];
const ENTRY = [
  ["9:15–9:45", "09:45"],
  ["9:45–10:30", "10:30"],
  ["10:30–12:00", "12:00"],
  ["12:00–13:30", "13:30"],
  ["13:30 onwards", "99:99"],
];

function group(/** @type {ListRow[]} */ trades, /** @type {(t: ListRow) => string} */ key, /** @type {string[] | null} */ order = null) {
  /** @type {Map<string, ListRow[]>} */ const m = new Map();
  for (const t of trades) {
    const k = key(t);
    if (k === null || k === undefined) continue;
    const g = m.get(k) || [];
    g.push(t);
    m.set(k, g);
  }
  const rows = [...m.entries()].map(([k, list]) => {
    const wins = list.filter((t) => t.booked > 0).length;
    const st = stats(list.map((t) => t.booked), list.map((t) => t.date));
    return { days: st.days, t: st.t, key: k, trades: list.length, wins, winRate: pct(wins, list.length), net: r2(total(list, (t) => t.booked)), avg: r2(total(list, (t) => t.booked) / list.length), left: r2(total(list, (t) => t.left)) };
  });
  return order ? rows.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key)) : rows.sort((a, b) => b.net - a.net);
}

/** @param days the Retrospective's days (each with tradesList), any order */
function insights(/** @type {RetroDaysDay[]} */ days = []) {
  const byDate = [...days].sort((a, b) => (a.date < b.date ? -1 : 1));
  const trades = byDate.flatMap((d) => (d.tradesList || []).filter((t) => num(t.booked)).map((t) => ({ ...t, date: d.date, weekday: d.weekday })));
  const wins = trades.filter((t) => t.booked > 0);
  const losses = trades.filter((t) => t.booked < 0);
  const gain = total(wins, (t) => t.booked);
  const loss = -total(losses, (t) => t.booked);
  const traded = byDate.filter((d) => num(d.booked));
  let run = 0;
  let bestRun = 0;
  let worstRun = 0;
  let cum = 0;
  let peak = 0;
  let drawdown = 0;
  const equity = traded.map((d) => {
    cum += d.booked;
    run = d.booked > 0 ? (run > 0 ? run + 1 : 1) : d.booked < 0 ? (run < 0 ? run - 1 : -1) : 0;
    bestRun = Math.max(bestRun, run);
    worstRun = Math.min(worstRun, run);
    peak = Math.max(peak, cum);
    drawdown = Math.max(drawdown, peak - cum);
    return { date: d.date, net: r2(d.booked), total: r2(cum) };
  });
  const held = (/** @type {ListRow[]} */ list) => {
    const m = list.filter((t) => num(t.holdMin));
    return m.length ? Math.round(total(m, (t) => t.holdMin) / m.length) : null;
  };
  const kpis = {
    days: traded.length,
    trades: trades.length,
    net: r2(cum),
    winRate: pct(wins.length, trades.length),
    greenDays: traded.filter((d) => d.booked > 0).length,
    dayWinRate: pct(traded.filter((d) => d.booked > 0).length, traded.length),
    avgWin: wins.length ? r2(gain / wins.length) : null,
    avgLoss: losses.length ? r2(-loss / losses.length) : null,
    profitFactor: loss > 0 ? r2(gain / loss) : null,
    expectancy: trades.length ? r2((gain - loss) / trades.length) : null,
    tradesPerDay: traded.length ? r2(trades.length / traded.length) : null,
    holdWin: held(wins),
    holdLoss: held(losses),
    bestStreak: bestRun,
    worstStreak: -worstRun,
    drawdown: r2(drawdown),
  };
  const WEEK = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const groups = {
    entry: group(trades, (t) => (t.entryClock ? ENTRY.find((e) => t.entryClock < e[1])[0] : null), ENTRY.map((e) => e[0])),
    side: group(trades, (t) => (t.side === "short" ? "Short" : t.side === "long" ? "Long" : null), ["Long", "Short"]),
    hold: group(trades, (t) => (num(t.holdMin) ? HOLD.find((h) => h[1](t.holdMin))[0] : null), HOLD.map((h) => h[0])),
    weekday: group(trades, (t) => t.weekday || null, WEEK),
    symbol: group(trades, (t) => t.symbol || null),
    perDay: group(trades, (t) => {
      const n = byDate.find((d) => d.date === t.date)?.trades;
      return n >= 4 ? "4 or more a day" : n >= 2 ? "2–3 a day" : "1 a day";
    }, ["1 a day", "2–3 a day", "4 or more a day"]),
  };
  const WORDS = { entry: (/** @type {string} */ k) => `Entries ${k}`, side: (/** @type {string} */ k) => `${k} trades`, hold: (/** @type {string} */ k) => `Trades held ${k}`, weekday: (/** @type {string} */ k) => `${k} trades`, symbol: (/** @type {string} */ k) => `Trading ${k}`, perDay: (/** @type {string} */ k) => `Days with ${k.replace(" a day", " trade(s)")}` };
  const found = Object.entries(groups).flatMap(([g, rows]) => rows.map((r) => ({ days: r.days, t: r.t, group: g, what: WORDS[g](r.key), trades: r.trades, winRate: r.winRate, net: r.net })));
  const keep = found.filter((r) => r.net > 0 && r.trades >= KEEP.trades && r.days >= KEEP.days && num(r.t) && r.t >= KEEP.t).sort((a, b) => b.net - a.net).slice(0, 5);
  const avoid = found.filter((r) => r.net < 0 && r.trades >= AVOID.trades && r.days >= AVOID.days && num(r.t) && r.t <= AVOID.t).sort((a, b) => a.net - b.net).slice(0, 5);
  /** @type {string[]} */ const notes = [];
  if (kpis.avgWin !== null && kpis.avgLoss !== null && -kpis.avgLoss > kpis.avgWin) notes.push("Your average loss is bigger than your average win: cut losses sooner or let a winner pay for more than one loser.");
  if (kpis.holdWin !== null && kpis.holdLoss !== null && kpis.holdLoss > kpis.holdWin * 1.3) notes.push(`You hold losers longer (${kpis.holdLoss} min) than winners (${kpis.holdWin} min).`);
  const left = total(byDate, (d) => d.left);
  if (left > 0 && left > Math.abs(cum)) notes.push("What you left on the table is more than your whole net result: decide the exit before you enter.");
  const turned = trades.filter((t) => t.outcome === "winner-to-loser").length;
  if (turned) notes.push(`${turned} trade${turned === 1 ? "" : "s"} went from profit to loss: move the stop to your entry once a trade has paid.`);
  return { kpis, equity, groups: { ...groups, symbol: [...groups.symbol.slice(0, 5), ...groups.symbol.slice(5).slice(-5)] }, keep, avoid, notes, minTrades: AVOID.trades, need: { keep: KEEP, avoid: AVOID } };
}

module.exports = { insights, KEEP, AVOID };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./retro-days").RetroDaysDayBestTrade} RetroDaysDayBestTrade */
/** @typedef {import("./retro-days").RetroDaysDay} RetroDaysDay */
/** @typedef {{ booked: number, symbol?: string, side?: string, entryClock?: string, holdMin?: number, outcome?: string, date?: string, weekday?: string, trades?: number, left: number | null, tradesList?: ListRow[], id?: string, qty?: number, exitClock?: string, gross?: number, best?: { pnl: number, clock: string, kind: string } | null, extraLoss?: number | null, outcomeName?: string, tone?: string, text?: string, habits?: Habit[], events?: string[], replayed?: number, charges?: number, bookedProfit?: number, keptProfit?: number, bookedLoss?: number, peak?: number | null, bestTrade?: RetroDaysDayBestTrade | null, leastLoss?: number | null, capture?: number | null, firstExit?: string | null, lastExit?: string | null }} ListRow */
/** @typedef {{ id: string, title: string, nth?: number, repeat: boolean, count?: number, upTo?: number }} Habit */
/** @typedef {NonNullable<ReturnType<typeof insights>>} InsightsOut */
