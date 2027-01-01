"use strict";
// Green to Red (1 Jan 2027, the owner: "list of all trading days on which my Green turned into RED will be displayed with all details like
// how much profits, how many trades … so that for analysis I can take print of it"). Every finished day that stood in profit and ended at a
// loss: its best and when, what it ended at, the trades before and after the best, what took it down, and what these days share.
//
// The best comes from the two sources of greendays.js: the closed trades in the order they were closed (the whole history; profit on
// positions still open then is not in it, so the real best was the same or higher), and from 1 Dec 2026 the daily goal's live record (open
// positions included), with the day's charges taken off it. A best that is not on record is never guessed. Arithmetic only: no AI, no order.

const { num } = require("../figures");
const IST = 5.5 * 3600 * 1000;
const r0 = (/** @type {number} */ x) => Math.round(x);
const clockOf = (/** @type {number | null} */ ms) => (num(ms) ? new Date(Number(ms) + IST).toISOString().slice(11, 16) : null);
/** @template T @param {T[]} list @param {(x: T) => number} f */
const sum = (list, f) => list.reduce((a, x) => a + f(x), 0);
const avg = (/** @type {number[]} */ list) => (list.length ? sum(list, (x) => x) / list.length : null);
const one = (/** @type {number | null} */ x) => (x === null ? null : Math.round(x * 10) / 10);
const KEEP = [25, 50, 75]; // % of the day's best
const valueOf = (/** @type {Trip} */ t) => Math.abs((t.qty || 0) * (t.entryAvg || 0));

/**
 * What took the day down, the first that fits. Each is a measured fact about the day, not a reading of why it was traded that way.
 * "charges" needs the charges to be half or more of what was given back: a day of +3,150 and −3,140 before charges was taken down by
 * the losing trade, and read "Charges" with the whole ₹3,290 under it (1 Jan 2027).
 */
function causeOf(/** @type {{ gross: number, final: number, peak: number, closedBest: number, after: Trip[], charges?: number, timed?: boolean }} */ { gross, final, peak, closedBest, after, charges = Infinity, timed = true }) {
  if (gross > 0 && final <= 0 && charges >= 0.5 * (peak - final)) return "charges"; // the trades made money, the charges took more
  if (closedBest < peak / 2) return "open"; // most of the best was on positions not closed yet
  if (!timed) return "untimed"; // the best has no time on record: which trades came after it is not known
  const losers = after.filter((t) => t.net < 0).sort((a, b) => a.net - b.net);
  if (losers.length && -losers[0].net >= 0.6 * (peak - final)) return "one"; // one trade gave back most of it
  return losers.length >= 3 ? "many" : "few";
}

/**
 * One day, read trade by trade in the order they were closed.
 * day: one of journal.days()'s days, with its trades. record: the daily goal's own record of that day, when it may be used for these trades.
 */
function dayOf(/** @type {DayIn} */ day, /** @type {Record_ | null} */ record, /** @type {number} */ min = 1) {
  const trips = [...day.trips].sort((a, b) => a.exitAt - b.exitAt);
  let total = 0;
  let closedBest = 0;
  /** @type {number | null} */ let peakAt = null;
  let peakIdx = -1;
  const rows = trips.map((t, i) => {
    total += num(t.net) ? t.net : 0;
    // trades closed in the same second (an exit of everything, the square-off) have no order among them: the total is looked at after
    // the last of them, or a best was read that the account never stood at, by the order of the list alone (1 Jan 2027)
    const last = i + 1 >= trips.length || trips[i + 1].exitAt !== t.exitAt;
    if (last && total > closedBest) {
      closedBest = total;
      peakAt = t.exitAt;
      peakIdx = i;
    }
    return { t, total };
  });
  const final = total;
  // 1 Jan 2027: what the day would have ended at had trading stopped once the closed trades fell to a share of the day's best so far
  // (KEEP). On closed trades in their order: a fall on a position still open is not seen, so a real stop would have come no later.
  const ifKept = KEEP.map((pct) => {
    let best = 0;
    for (let i = 0; i < rows.length; i += 1) {
      if (i + 1 < rows.length && trips[i + 1].exitAt === rows[i].t.exitAt) continue; // closed in the same second: read after the last
      best = Math.max(best, rows[i].total);
      if (best >= min && rows[i].total <= (best * pct) / 100 && i + 1 < rows.length) return { pct, net: rows[i].total, stopped: true };
    }
    return { pct, net: final, stopped: false };
  });
  let peak = closedBest;
  let live = false;
  if (record && num(record.peak)) {
    const off = num(record.pnl) ? Math.max(0, record.pnl - final) : 0; // the record is before charges, the trades after them
    if (record.peak - off > peak) {
      peak = record.peak - off;
      peakAt = record.peakAt || null;
      live = true;
    }
  }
  const after = live ? (num(peakAt) ? trips.filter((t) => t.exitAt > Number(peakAt)) : []) : trips.slice(peakIdx + 1);
  const opened = after.filter((t) => t.entryAt > Number(peakAt));
  const before = trips.filter((t) => !after.includes(t));
  const gross = num(day.gross) ? day.gross : sum(trips, (t) => t.gross || 0);
  const charges = num(day.charges) ? day.charges : sum(trips, (t) => t.charges || 0);
  // the figures of a row add up as they are printed: what was given back is the best less the end, and the two halves make the end
  const beforeNet = r0(sum(before, (t) => t.net));
  // the close after which the running total never came back above zero
  let redAt = null;
  for (let i = rows.length - 1; i >= 0 && rows[i].total <= 0; i -= 1) redAt = rows[i].t.exitAt;
  const worst = [...trips].sort((a, b) => a.net - b.net)[0];
  const was = avg(before.map(valueOf).filter((x) => x > 0));
  const then = avg(opened.map(valueOf).filter((x) => x > 0));
  const lostIn = new Set(trips.filter((t) => t.net < 0).map((t) => t.symbol));
  return {
    date: day.date,
    ifKept,
    closedBest,
    peak: r0(peak),
    green: peak, // to the paisa, for "was it green, did it end red": +₹0.30 is not a loss, ₹0.60 is not ₹1 (not shown)
    ended: final,
    peakAt,
    peakClock: clockOf(peakAt),
    source: live ? "live" : "trades",
    redClock: clockOf(redAt),
    final: r0(final),
    gross: r0(gross),
    charges: r0(charges),
    gaveBack: r0(peak) - r0(final),
    trades: trips.length,
    wins: trips.filter((t) => t.net > 0).length,
    before: { trades: before.length, net: beforeNet },
    after: { trades: after.length, losses: after.filter((t) => t.net < 0).length, net: r0(final) - beforeNet },
    opened: { trades: opened.length, wins: opened.filter((t) => t.net > 0).length, net: r0(sum(opened, (t) => t.net)) },
    worst: worst && worst.net < 0 ? { symbol: worst.symbol, side: worst.side, net: r0(worst.net), clock: clockOf(worst.exitAt) } : null,
    cause: causeOf({ gross, final, peak, closedBest, after, charges, timed: !live || Boolean(num(peakAt)) }),
    bigger: was !== null && then !== null && then >= 1.5 * was, // what was opened after the best was half as large again
    again: opened.some((t) => lostIn.has(t.symbol) && trips.some((x) => x.symbol === t.symbol && x.net < 0 && x.exitAt <= t.entryAt)), // back into a stock that had just lost
    trips: rows.map(({ t, total: at }) => ({ clock: clockOf(t.exitAt), in: clockOf(t.entryAt), symbol: t.symbol, side: t.side, qty: t.qty, entry: t.entryAvg, exit: t.exitAvg, net: r0(t.net), total: r0(at), best: !live && rows.findIndex((r) => r.t === t) === peakIdx, after: after.includes(t) })),
  };
}

const CAUSES = ["one", "many", "few", "charges", "open", "untimed"];

/**
 * The share of a day's best to keep, read from the owner's own days: every day whose closed trades stood at `min` or more, ended as it
 * was traded against ended at the first close that left it at that share of its best or less. Returns { days, actual, rows: [{ pct,
 * stopped, net, gain }] }: `stopped` the days the rule would have ended early, `gain` what it would have added (below 0: it cost).
 */
function keepOf(/** @type {Day[]} */ all, /** @type {number} */ min) {
  const days = all.filter((d) => d.closedBest >= min);
  const actual = sum(days, (d) => d.ended);
  return {
    days: days.length,
    actual: r0(actual),
    rows: KEEP.map((pct, k) => {
      const net = sum(days, (d) => d.ifKept[k].net);
      return { pct, stopped: days.filter((d) => d.ifKept[k].stopped).length, net: r0(net), gain: r0(net) - r0(actual) };
    }),
  };
}
const HOURS = [9, 10, 11, 12, 13, 14, 15];

/**
 * days:     journal.days().days for the period and filters asked for, oldest first
 * counts:   how many trades each day had without the filters: the live record is the whole day's, so it is used only for a day shown whole
 * records:  the daily goal's records
 * min:      the smallest best that counts as green, ₹
 * skip:     a day still running: not counted
 */
function greenToRed(/** @type {Args} */ { days, counts, records, min = 1, skip = "", fromDay = "", toDay = "9999", whole = true }) {
  const rec = new Map(records.map((r) => [r.day, r]));
  const all = days.filter((d) => d.date !== skip && d.trips.length).map((d) => dayOf(d, counts.get(d.date) === d.trips.length ? rec.get(d.date) || null : null, min));
  const green = all.filter((d) => d.green >= min);
  const red = green.filter((d) => d.ended <= 0);
  const kept = green.filter((d) => d.ended > 0);
  // a day the daily goal recorded that has no trade in the journal: its best and its end are known, its trades are not
  const bare = whole ? records.filter((r) => r.day !== skip && r.day >= fromDay && r.day <= toDay && !counts.has(r.day) && num(r.peak) && r.peak >= min && num(r.pnl) && r.pnl <= 0).map((r) => ({ date: r.day, peak: r0(r.peak), peakClock: clockOf(r.peakAt || null), final: r0(Number(r.pnl)), gaveBack: r0(r.peak - Number(r.pnl)) })) : [];
  /** @type {Map<string, { symbol: string, net: number, trades: number }>} */ const bySymbol = new Map();
  for (const d of red) {
    for (const t of d.trips.filter((x) => x.after)) {
      const g = bySymbol.get(t.symbol) || { symbol: t.symbol, net: 0, trades: 0 };
      g.net += t.net;
      g.trades += 1;
      bySymbol.set(t.symbol, g);
    }
  }
  const weekday = (/** @type {string} */ date) => new Date(`${date}T00:00:00Z`).getUTCDay();
  const habit = (/** @type {Day[]} */ list) => ({ days: list.length, trades: one(avg(list.map((d) => d.trades))) }); // not "after the best": a kept day has its best late by definition
  return {
    min,
    summary: {
      days: all.length,
      green: green.length,
      red: red.length,
      atBest: r0(sum(red, (d) => d.peak)),
      ended: r0(sum(red, (d) => d.final)),
      gaveBack: sum(red, (d) => d.gaveBack), // of the rows as printed: the same as the table of causes and the days added up
      charges: r0(sum(red, (d) => d.charges)),
      trades: sum(red, (d) => d.trades),
      after: { trades: sum(red, (d) => d.after.trades), net: r0(sum(red, (d) => d.after.net)) },
      opened: { days: red.filter((d) => d.opened.trades).length, trades: sum(red, (d) => d.opened.trades), wins: sum(red, (d) => d.opened.wins), net: r0(sum(red, (d) => d.opened.net)) },
      bigger: red.filter((d) => d.bigger).length,
      again: red.filter((d) => d.again).length,
      from: all.length ? all[0].date : null,
      to: all.length ? all[all.length - 1].date : null,
    },
    habits: { red: habit(red), kept: habit(kept) },
    keep: keepOf(all, min),
    causes: CAUSES.map((id) => ({ id, days: red.filter((d) => d.cause === id).length, gaveBack: sum(red.filter((d) => d.cause === id), (d) => d.gaveBack) })).filter((c) => c.days),
    // a special session on a Saturday or a Sunday is a day too: the bars add up to the days above
    weekdays: [1, 2, 3, 4, 5, 6, 0].map((n) => ({ day: n, green: green.filter((d) => weekday(d.date) === n).length, red: red.filter((d) => weekday(d.date) === n).length })).filter((w) => (w.day >= 1 && w.day <= 5) || w.green),
    hours: HOURS.map((h) => ({ hour: h, days: red.filter((d) => d.peakClock && Math.max(9, Math.min(15, Number(d.peakClock.slice(0, 2)))) === h).length })),
    untimed: red.filter((d) => !d.peakClock).length, // red days whose best has no time: in no hour
    symbols: [...bySymbol.values()].sort((a, b) => a.net - b.net).filter((x) => x.net < 0).slice(0, 8),
    days: red.reverse().map(({ ifKept: _k, closedBest: _b, ...d }) => d), // the newest first
    bare: bare.reverse(),
  };
}

module.exports = { greenToRed, dayOf, causeOf, keepOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ symbol: string, side: string, qty: number, entryAt: number, exitAt: number, entryAvg?: number | null, exitAvg?: number | null, net: number, gross?: number, charges?: number }} Trip */
/** @typedef {{ date: string, trips: Trip[], gross?: number, charges?: number }} DayIn */
/** @typedef {{ day: string, peak: number, peakAt?: number | null, pnl?: number }} Record_ */
/** @typedef {ReturnType<typeof dayOf>} Day */
/** @typedef {{ days: DayIn[], counts: Map<string, number>, records: Record_[], min?: number, skip?: string, fromDay?: string, toDay?: string, whole?: boolean }} Args */
