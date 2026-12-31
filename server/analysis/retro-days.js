"use strict";
// The Journal's Retrospective (28 Nov 2026, the owner: "the whole idea is to do retrospective of my own trading style … so the
// trader can learn and grow and not make the same mistake again; if it happens again, show that it is repeating, with the
// count"). Day by day:
//
//   THE BEST vs WHAT YOU BOOKED   each trade's best moment while you held it (the most it was up, or the least it was down
//                when it never paid) with its time, against what you booked and when — from the outcome rows the Execution
//                Lab keeps for good (snapshot.js), so a day stays measured after Zerodha's 1-minute bars are gone
//   THE DAY'S EVENTS             weekly and monthly expiries (the exchanges' contract lists) and your own events (results,
//                RBI, budget … from the event calendar)
//   REPEATS                      every costly habit the Lab names (winner turned loser, stayed past the peak, revenge trade,
//                over-trading, …) counted across your WHOLE record, so each new one says which time it is ("3rd time") and a
//                habit seen before is marked repeating
//   THE PERIOD                   the same added up: the money on offer against the money booked, the outcomes' mix, the
//                habits and what they cost, weekdays, event days against plain days, the hour of the exit
//
// Pure arithmetic on your own trades: no AI, no network, no orders. A day without a replay still shows what it booked.

const { OUTCOMES, PATTERNS } = require("./snapshot");

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const { num, r2 } = require("../figures");
const sum = (/** @type {ListRow[]} */ list, /** @type {(t: ListRow) => number} */ f) => list.reduce((a, x) => a + (num(f(x)) ? f(x) : 0), 0);
const weekday = (/** @type {string} */ date) => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
const AVOID = PATTERNS.filter((p) => p.kind === "avoid");
const order = (/** @type {Shape} */ a, /** @type {Shape} */ b) => (a.date === b.date ? (a.entryAt || 0) - (b.entryAt || 0) : a.date < b.date ? -1 : 1);

/**
 * Which time each costly habit happened, over the whole record: { rowId: [{ id, title, nth }] } and the totals by habit.
 * A habit seen before (nth ≥ 2) is a repeat.
 */
function repeatsOf(/** @type {Shape[]} */ allRows) {
  const sorted = [...allRows].sort(order);
  /** @type {Record<string, number>} */ const seen = {};
  /** @type {Record<string, Habit[]>} */ const byRow = {};
  for (const r of sorted) {
    /** @type {Habit[]} */ const hits = [];
    for (const p of AVOID) {
      if (!p.match(r)) continue;
      seen[p.id] = (seen[p.id] || 0) + 1;
      hits.push({ id: p.id, title: p.title, nth: seen[p.id], repeat: seen[p.id] > 1 });
    }
    byRow[r.id] = hits;
  }
  return { byRow, totals: seen };
}

/**
 * @param a.rows      every outcome row on record (any dates): { id, date, symbol, side, qty, entryAt, exitAt, entryClock, exitClock,
 *                    net, pnl, peakClock, peakPnl, leftOnTable, avoided, missed, outcome, text, flags, holdMin }
 * @param a.days      the journal's own days in the range (what was booked, replayed or not): [{ date, net, gross, charges, trades }]
 * @param a.events - { date: [{ label, kind }] } for the range
 * @param a.from / a.to  the range (YYYY-MM-DD)
 */
function retroDays(/** @type {{ rows?: Shape[], days?: Day[], events?: EventsByDateOut, from: string, to: string, dates?: null }} */ { rows = [], days = [], events = {}, from, to, dates = null }) {
  // `dates`: only these days (the page's own filter); the repeat counts still run over the whole record
  const inRange = (/** @type {string} */ d) => (!from || d >= from) && (!to || d <= to) && (!dates || dates.has(d));
  const { byRow, totals } = repeatsOf(rows);
  const mine = rows.filter((r) => inRange(r.date)).sort(order);
  /** @type {Map<string, ByDate>} */ const byDate = new Map();
  for (const d of days.filter((x) => inRange(x.date))) byDate.set(d.date, { date: d.date, booked: { net: r2(d.net), gross: r2(d.gross), charges: r2(d.charges) }, tradesBooked: d.trades || 0, rows: [] });
  for (const r of mine) {
    if (!byDate.has(r.date)) byDate.set(r.date, { date: r.date, booked: null, tradesBooked: 0, rows: [] });
    byDate.get(r.date).rows.push(r);
  }

  const out = [...byDate.values()].sort((a, b) => (a.date < b.date ? 1 : -1)).map((g) => {
    const trades = g.rows.map((r) => {
      const measured = num(r.peakPnl) && r.outcome !== "unmeasured";
      const won = (r.net || 0) > 0;
      return {
        id: r.id,
        symbol: r.symbol,
        side: r.side,
        qty: r.qty,
        entryClock: r.entryClock || null,
        exitClock: r.exitClock || null,
        holdMin: num(r.holdMin) ? r.holdMin : null,
        booked: r2(r.net),
        gross: r2(r.pnl),
        // the best moment while held: a profit when the trade ever paid, otherwise the least loss it ever showed
        best: measured ? { pnl: r2(r.peakPnl), clock: r.peakClock || null, kind: r.peakPnl > 0 ? "profit" : "least-loss" } : null,
        left: measured && r.peakPnl > 0 ? r2(Math.max(0, r.peakPnl - (r.pnl || 0))) : null,
        // a loss booked worse than the least loss that was on offer
        extraLoss: measured && !won && r.peakPnl <= 0 ? r2(Math.max(0, r.peakPnl - (r.pnl || 0))) : null,
        outcome: r.outcome || "unmeasured",
        outcomeName: (OUTCOMES[r.outcome] || OUTCOMES.unmeasured).name,
        tone: (OUTCOMES[r.outcome] || OUTCOMES.unmeasured).tone,
        text: r.text || "",
        habits: byRow[r.id] || [],
      };
    });
    const measured = trades.filter((t) => t.best);
    const profitable = measured.filter((t) => t.best.kind === "profit");
    const losers = trades.filter((t) => (t.booked || 0) < 0);
    const best = profitable.length ? profitable.reduce((a, t) => (t.best.pnl > a.best.pnl ? t : a)) : null;
    const peak = sum(profitable, (t) => t.best.pnl);
    const bookedNet = g.booked ? g.booked.net : r2(sum(trades, (t) => t.booked));
    // 11 Dec 2026 (the owner: "under Booked display P&L (not net P&L), before tax and charges … below each P&L, display actual
    // Net P&L"): the day's P&L before charges and taxes (the journal's gross; the trades' own gross when the journal has no day),
    // set against Best possible, which is a price move and so also before charges; the charges are what lies between the two.
    const bookedGross = g.booked && num(g.booked.gross) ? g.booked.gross : trades.some((t) => num(t.gross)) ? r2(sum(trades, (t) => t.gross)) : null;
    const charges = g.booked && num(g.booked.charges) ? g.booked.charges : num(bookedGross) && num(bookedNet) ? r2(bookedGross - bookedNet) : null;
    const bookedProfit = sum(trades.filter((t) => (t.gross || 0) > 0), (t) => t.gross);
    // set against the best possible only where that was measured (31 Dec 2026): a delivery sale nobody replayed made "kept" 153%
    const keptProfit = sum(trades.filter((t) => t.best && (t.gross || 0) > 0), (t) => t.gross);
    /** @type {Record<string, Habit>} */ const habits = {};
    for (const t of trades) for (const h of t.habits) {
      const x = habits[h.id] || (habits[h.id] = { id: h.id, title: h.title, count: 0, upTo: 0, repeat: false });
      x.count += 1;
      x.upTo = Math.max(x.upTo, h.nth);
      x.repeat = x.repeat || h.repeat;
    }
    const exits = trades.filter((t) => t.exitClock).map((t) => t.exitClock).sort();
    return {
      date: g.date,
      weekday: weekday(g.date),
      events: events[g.date] || [],
      trades: trades.length || g.tradesBooked,
      replayed: measured.length,
      booked: bookedNet,
      gross: bookedGross,
      charges,
      bookedProfit: r2(bookedProfit),
      keptProfit: r2(keptProfit),
      bookedLoss: r2(sum(losers, (t) => t.booked)),
      peak: measured.length ? r2(peak) : null,
      bestTrade: best ? { symbol: best.symbol, pnl: best.best.pnl, clock: best.best.clock, bookedAt: best.exitClock, booked: best.gross } : null,
      left: measured.length ? r2(sum(trades, (t) => t.left)) : null,
      leastLoss: losers.some((t) => t.best && t.best.kind === "least-loss") ? r2(sum(losers.filter((t) => t.best && t.best.kind === "least-loss"), (t) => t.best.pnl)) : null,
      extraLoss: measured.length ? r2(sum(trades, (t) => t.extraLoss)) : null,
      capture: peak > 0 ? Math.round((keptProfit / peak) * 100) : null,
      firstExit: exits[0] || null,
      lastExit: exits[exits.length - 1] || null,
      habits: Object.values(habits).sort((a, b) => b.upTo - a.upTo),
      tradesList: trades,
    };
  });

  // the period added up
  const all = out.flatMap((d) => d.tradesList);
  const outcomes = Object.keys(OUTCOMES)
    .map((id) => ({ id, name: OUTCOMES[id].name, tone: OUTCOMES[id].tone, rule: OUTCOMES[id].rule, count: all.filter((t) => t.outcome === id).length, net: r2(sum(all.filter((t) => t.outcome === id), (t) => t.booked)) }))
    .filter((x) => x.count);
  const rowOf = new Map(mine.map((r) => [r.id, r]));
  const habitRows = AVOID.map((p) => {
    const hits = all.filter((t) => t.habits.some((h) => h.id === p.id));
    if (!hits.length) return null;
    const dates = [...new Set(out.filter((d) => d.habits.some((h) => h.id === p.id)).map((d) => d.date))].sort();
    return {
      id: p.id,
      title: p.title,
      text: p.text,
      rule: p.rule,
      count: hits.length,
      ever: totals[p.id] || hits.length,
      days: dates.length,
      lastDate: dates[dates.length - 1] || null,
      net: r2(sum(hits, (t) => t.booked)),
      // by the register's own rule for this habit (30 Dec 2026: a winner that became a loser counted its loss twice)
      cost: r2(sum(hits, (t) => p.cost(rowOf.get(t.id) || {}))),
      repeating: (totals[p.id] || 0) > 1,
    };
  })
    .filter(Boolean)
    .sort((a, b) => b.count - a.count || b.cost - a.cost);
  const group = (/** @type {(d: ListRow) => string} */ key) => {
    /** @type {Map<string, Shape3>} */ const m = new Map();
    for (const d of out) {
      const k = key(d);
      if (k == null) continue;
      const g = m.get(k) || { key: k, days: 0, net: 0, peak: 0, profit: 0, wins: 0 };
      g.days += 1;
      g.net += d.booked || 0;
      g.peak += d.peak || 0;
      g.profit += d.keptProfit || 0;
      if ((d.booked || 0) > 0) g.wins += 1;
      m.set(k, g);
    }
    return [...m.values()].map((g) => ({ ...g, net: r2(g.net), avg: r2(g.net / g.days), capture: g.peak > 0 ? Math.round((g.profit / g.peak) * 100) : null }));
  };
  const weekdays = group((d) => d.weekday).sort((a, b) => WEEKDAYS.indexOf(a.key) - WEEKDAYS.indexOf(b.key));
  const kinds = group((d) => (d.events.length ? (d.events.some((e) => e.kind === "monthly") ? "Monthly expiry" : d.events.some((e) => e.kind === "weekly") ? "Weekly expiry" : d.events.some((e) => e.kind === "results") ? "Results day" : "Your event") : "Plain day"));
  /** @type {Map<number, Hour>} */ const hours = new Map();
  for (const t of all) {
    if (!t.exitClock) continue;
    const h = Number(t.exitClock.slice(0, 2));
    const g = hours.get(h) || { hour: h, trades: 0, net: 0, left: 0 };
    g.trades += 1;
    g.net += t.booked || 0;
    g.left += t.left || 0;
    hours.set(h, g);
  }
  const peak = sum(out, (d) => d.peak);
  const keptProfit = sum(out, (d) => d.keptProfit);
  const repeatsInRange = all.reduce((a, t) => a + t.habits.filter((h) => h.repeat).length, 0);
  return {
    from: from || null,
    to: to || null,
    days: out,
    totals: {
      days: out.length,
      trades: sum(out, (d) => d.trades),
      replayedDays: out.filter((d) => d.replayed).length,
      booked: r2(sum(out, (d) => d.booked)),
      gross: r2(sum(out, (d) => (num(d.gross) ? d.gross : d.booked))),
      charges: r2(sum(out, (d) => d.charges)),
      peak: r2(peak),
      left: r2(sum(out, (d) => d.left)),
      extraLoss: r2(sum(out, (d) => d.extraLoss)),
      capture: peak > 0 ? Math.round((keptProfit / peak) * 100) : null,
      winnersToLosers: all.filter((t) => t.outcome === "winner-to-loser").length,
      greenDays: out.filter((d) => (d.booked || 0) > 0).length,
      redDays: out.filter((d) => (d.booked || 0) < 0).length,
      repeats: repeatsInRange,
      habits: habitRows.length,
    },
    outcomes,
    habits: habitRows,
    weekdays,
    eventKinds: kinds,
    hours: [...hours.values()].sort((a, b) => a.hour - b.hour).map((g) => ({ ...g, net: r2(g.net), left: r2(g.left) })),
  };
}

/** Events by date for a range: weekly/monthly expiries ({ date, kind, what }) and your own ({ date, title|name, type }). */
function eventsByDate(/** @type {{ expiries?: Expiry[], custom?: CustomRow[], from: string, to: string }} */ { expiries = [], custom = [], from, to }) {
  /** @type {Record<string, { kind: string, label: string }[]>} */ const out = {};
  const add = (/** @type {string} */ date, /** @type {{ kind: string, label: string }} */ e) => {
    if ((from && date < from) || (to && date > to)) return;
    (out[date] = out[date] || []).push(e);
  };
  /** @type {Set<string>} */ const seen = new Set();
  for (const x of expiries) {
    if (!x || !x.date) continue;
    const kind = x.kind === "monthly" ? "monthly" : "weekly";
    const label = `${x.exchange ? `${x.exchange} ` : ""}${kind} expiry`;
    const k = `${x.date}|${label}`;
    if (seen.has(k)) continue;
    seen.add(k);
    add(x.date, { kind, label });
  }
  for (const c of custom) {
    if (!c || !c.date) continue;
    const syms = Array.isArray(c.symbols) && c.symbols.length ? ` · ${c.symbols.slice(0, 4).join(", ")}` : "";
    add(c.date, { kind: c.kind === "results" ? "results" : "yours", label: `${String(c.title || c.name || "Event").slice(0, 60)}${syms}` });
  }
  return out;
}

module.exports = { retroDays, repeatsOf, eventsByDate, WEEKDAYS };

/**
 * Your record on one stock (the Research page): every replayed trade of it, newest first, with which time each costly habit
 * was (counted over your whole record), the habits seen on this stock with their counts, and the outcomes' mix.
 */
function stockHistory(/** @type {{ rows?: Shape[], symbol: string }} */ { rows = [], symbol }) {
  const { byRow } = repeatsOf(rows);
  const mine = rows.filter((r) => r.symbol === symbol).sort(order);
  const trades = mine
    .slice()
    .reverse()
    .map((r) => ({
      id: r.id,
      date: r.date,
      weekday: weekday(r.date),
      side: r.side,
      qty: r.qty,
      entryClock: r.entryClock || null,
      exitClock: r.exitClock || null,
      booked: r2(r.net),
      best: num(r.peakPnl) && r.outcome !== "unmeasured" ? { pnl: r2(r.peakPnl), clock: r.peakClock || null, kind: r.peakPnl > 0 ? "profit" : "least-loss" } : null,
      outcome: r.outcome || "unmeasured",
      outcomeName: (OUTCOMES[r.outcome] || OUTCOMES.unmeasured).name,
      habits: byRow[r.id] || [],
    }));
  /** @type {Record<string, Habit2>} */ const habits = {};
  for (const t of trades) for (const h of t.habits) {
    const x = habits[h.id] || (habits[h.id] = { id: h.id, title: h.title, onThisStock: 0, ever: 0 });
    x.onThisStock += 1;
    x.ever = Math.max(x.ever, h.nth);
  }
  const outcomes = Object.keys(OUTCOMES)
    .map((id) => ({ id, name: OUTCOMES[id].name, tone: OUTCOMES[id].tone, count: trades.filter((t) => t.outcome === id).length, net: r2(sum(trades.filter((t) => t.outcome === id), (t) => t.booked)) }))
    .filter((x) => x.count);
  const peak = sum(trades.filter((t) => t.best && t.best.kind === "profit"), (t) => t.best.pnl);
  const profit = sum(trades.filter((t) => t.best && (t.booked || 0) > 0), (t) => t.booked);
  return {
    symbol,
    trades: trades.slice(0, 60),
    totals: { trades: trades.length, wins: trades.filter((t) => (t.booked || 0) > 0).length, net: r2(sum(trades, (t) => t.booked)), peak: r2(peak), capture: peak > 0 ? Math.round((profit / peak) * 100) : null, repeats: trades.reduce((a, t) => a + t.habits.filter((h) => h.repeat).length, 0) },
    habits: Object.values(habits).sort((a, b) => b.onThisStock - a.onThisStock),
    outcomes,
  };
}

module.exports.stockHistory = stockHistory;

/**
 * Your record on many stocks at once (the Advisor's and the Screener's "your record" column): { SYMBOL: { trades, wins, net,
 * repeats, habits: [{ title, onThisStock, ever }] } } for the symbols asked (all traded symbols when none are named). Each habit's
 * "ever" is how many times it has happened in the whole record.
 */
function recordsBySymbol(/** @type {{ rows?: Shape[], symbols?: string[] | null }} */ { rows = [], symbols = null }) {
  const { byRow } = repeatsOf(rows);
  const want = Array.isArray(symbols) && symbols.length ? new Set(symbols) : null;
  /** @type {Record<string, Out>} */ const out = {};
  for (const r of [...rows].sort(order)) {
    if (want && !want.has(r.symbol)) continue;
    const g = out[r.symbol] || (out[r.symbol] = { trades: 0, wins: 0, net: 0, repeats: 0, habits: {} });
    g.trades += 1;
    if ((r.net || 0) > 0) g.wins += 1;
    g.net += num(r.net) ? r.net : 0;
    for (const h of byRow[r.id] || []) {
      if (h.repeat) g.repeats += 1;
      const x = g.habits[h.id] || (g.habits[h.id] = { id: h.id, title: h.title, onThisStock: 0, ever: 0 });
      x.onThisStock += 1;
      x.ever = Math.max(x.ever, h.nth);
    }
  }
  for (const s of Object.keys(out)) {
    out[s].net = r2(out[s].net);
    out[s].habits = Object.values(out[s].habits).sort((a, b) => b.onThisStock - a.onThisStock);
  }
  return out;
}

module.exports.recordsBySymbol = recordsBySymbol;

/**
 * Your results by the kind of day (28 Nov 2026, the Calendar): monthly expiry, weekly expiry or an ordinary session, and by
 * weekday — trades, wins, net and the average per trade, from the outcome rows and the expiry list ({date, kind}). Pure.
 */
function dayTypeStats(/** @type {{ rows?: Shape[], expiries?: { date: string, kind: string }[] }} */ { rows = [], expiries = [] }) {
  /** @type {Record<string, string>} */ const kindOf = {};
  for (const x of expiries) if (x && x.date) kindOf[x.date] = kindOf[x.date] === "monthly" || x.kind === "monthly" ? "monthly" : "weekly";
  const blank = () => ({ trades: 0, wins: 0, net: 0, days: new Set() });
  const types = { monthly: blank(), weekly: blank(), normal: blank() };
  /** @type {Record<string, Shape2>} */ const days = {};
  for (const r of rows) {
    if (!r || !r.date) continue;
    const t = types[kindOf[r.date] || "normal"];
    const wd = WEEKDAYS[new Date(`${r.date}T00:00:00Z`).getUTCDay()];
    const w = days[wd] || (days[wd] = blank());
    for (const g of [t, w]) {
      g.trades += 1;
      if ((r.net || 0) > 0) g.wins += 1;
      g.net += num(r.net) ? r.net : 0;
      g.days.add(r.date);
    }
  }
  const done = (/** @type {Shape2} */ g) => ({ trades: g.trades, wins: g.wins, days: g.days.size, net: r2(g.net), perTrade: g.trades ? r2(g.net / g.trades) : null, winPct: g.trades ? Math.round((g.wins / g.trades) * 100) : null });
  return {
    byType: Object.fromEntries(Object.entries(types).map(([k, g]) => [k, done(g)])),
    byWeekday: WEEKDAYS.filter((d) => days[d]).map((d) => ({ day: d, ...done(days[d]) })),
  };
}
module.exports.dayTypeStats = dayTypeStats;

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<typeof retroDays>>["days"]>[number]["bestTrade"]>} RetroDaysDayBestTrade */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof retroDays>>["days"]>[number]} RetroDaysDay */
/** @typedef {{ date?: string, weekday?: string, events?: { kind: string, label: string }[], trades?: number, replayed?: number, booked: number, gross?: number | null, charges?: number | null, bookedProfit?: number, keptProfit?: number, bookedLoss?: number, peak?: number | null, bestTrade?: BestTrade | null, left?: number | null, leastLoss?: number | null, extraLoss?: number | null, capture?: number | null, firstExit?: string | null, lastExit?: string | null, habits: Habit[], tradesList?: ListRow[], id?: string, symbol?: string, side?: string, qty?: number, entryClock?: string | null, exitClock?: string | null, holdMin?: number | null, best?: { pnl: number, clock: string | null, kind: string } | null, outcome?: string, outcomeName?: string, tone?: string, text?: string }} ListRow */
/** @typedef {{ symbol: string, pnl: number, clock: string | null, bookedAt: string | null, booked: number }} BestTrade */
/** @typedef {{ id: string, title: string, nth: number, repeat: boolean, count?: number, upTo: number }} Habit */
/** @typedef {{ id: string, date: string, symbol: string, side: string, qty: number, entryAt?: number, exitAt?: number, entryClock?: string, exitClock?: string, net: number, charges?: number, outcome: string, flags?: string[], pnl?: number, peakPnl: number | null, peakClock?: string | null, key?: string, holdMin?: number, leftOnTable?: number | null, text?: string, entryAvg?: number, exitAvg?: number, peakPct?: number | null, gapMin?: number | null, efficiency?: number | null, ranOn?: number | null, missed?: number, avoided?: number | null, tone?: string, vsVwapPct?: number | null, opening?: string | null, minutesIn?: number | null }} Shape */
/** @typedef {{ date: string, net: number, gross: number, charges: number, trades: number }} Day */
/** @typedef {NonNullable<ReturnType<typeof eventsByDate>>} EventsByDateOut */
/** @typedef {{ name?: string, date: string, kind: string, index?: boolean, exchange?: string, status?: string, what?: string }} Expiry */
/** @typedef {{ date: string, kind: string, title: string, symbols?: string[] }} CustomRow */
/** @typedef {{ trades: number, wins: number, net: number, days: Set<string> }} Shape2 */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof retroDays>>["totals"]>} RetroDaysTotals */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof retroDays>>["outcomes"]>[number]} RetroDaysOutcome */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof retroDays>>["habits"]>[number]} RetroDaysHabit */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof retroDays>>["weekdays"]>[number]} RetroDaysWeekday */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof retroDays>>["eventKinds"]>[number]} RetroDaysEventKind */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof retroDays>>["hours"]>[number]} RetroDaysHour */
/** @typedef {{ date: string, booked: { net: number, gross: number | null, charges: number | null } | null, tradesBooked: number, rows: Shape[] }} ByDate */
/** @typedef {{ key: string, days: number, net: number, peak: number, profit: number, wins: number }} Shape3 */
/** @typedef {{ hour: number, trades: number, net: number, left: number }} Hour */
/** @typedef {{ id: string, title: string, onThisStock: number, ever: number }} Habit2 */
/** @typedef {{ trades: number, wins: number, net: number, repeats: number, habits: Habit2[] }} Out */
