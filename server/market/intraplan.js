"use strict";
// The Intraday Plan: what the next session may look like for one stock, and whether — and how — it
// is worth trading intraday. Meant for when the market is shut (evenings, nights, weekends, before
// 9:15), and built by arithmetic from the stock's own history — no AI, no network, no clock, no order.
//
// It sits ON TOP of the Next-Session Outlook (outlook.js), whose lean, agreement and pivots enter
// whole; nothing there changes. What it adds is the inside of a day, measured on this stock:
//   habits     how it trades within a session — its normal range, how often the 9:15–9:30 opening
//              range breaks and holds, how often the day's high or low is set in the first hour,
//              trend days against range days, whether the 10:15 side of VWAP holds to the close,
//              how often gaps fill
//   the record the plan's own rules replayed on every past session it has 5-minute bars for, each
//              day planned only with the bars before it (no look-ahead), after costs, in R; at most one
//              trade a session, so its trades are whole sessions. Beside it the same rules at a RANDOM level as
//              far away (30 Dec 2026): a level that does no better than that is just a price
//   the odds   after past days whose chart read the same way, how often the next session closed up
//   the open   where it may open: GIFT Nifty's overnight move times this stock's measured
//              sensitivity to the Nifty's gaps (when the cue is there), with a normal spread
//   the day    an expected high and low from that open, a wide day's range, and a level ladder
//   options    when the stock has options: the option chain's bias (PCR, fresh writing, futures
//              build-up, the OI walls, max pain) as one more factor, and its walls on the ladder
//   the call   LONG / SHORT on a trigger, trade the OPENING-RANGE break, WAIT, or AVOID — with the
//              reasons for and against, and a checklist to tick before the order
//
// Every number is a measurement of the past, labelled with how many sessions it rests on. It is
// not a promise, not a probability of profit, and not advice; it never places an order.

const I = require("./indicators");
const { buildOutlook } = require("./outlook");

const { num, r2, r1, clamp, pct, with2 } = require("../figures");
// 30 Dec 2026: every price of a plan is on the step the stock trades in at that price (market/ticks.js: 1 paisa under ₹250, 5 to
// ₹1,000, 10 to ₹5,000, 50 paise, ₹1, ₹5). It was 5 paise for every stock: a trigger of 7,415.85 is no price anyone can trade at,
// and on a ₹2 stock the entry, the stop and both targets all came out at 2.05.
const { onBand, bandTick } = require("./ticks");
const PLAN = require("./planner"); // 30 Dec 2026: one rule for every stop and target (docs 52)
const COSTS = require("./costs");
const onTick = onBand;
const mean = (/** @type {number[]} */ a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const median = (/** @type {number[]} */ a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const quant = (/** @type {number[]} */ a, /** @type {number} */ q) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s[clamp(Math.round((s.length - 1) * q), 0, s.length - 1)];
};
const hmOf = (/** @type {string} */ t) => String(t).slice(11, 16);
const minOf = (/** @type {string} */ t) => Number(hmOf(t).slice(0, 2)) * 60 + Number(hmOf(t).slice(3, 5));
const dayOf = (/** @type {string} */ t) => String(t).slice(0, 10);

const LEAN_AT = 22; // the outlook's own threshold for a lean
const OR_END = "09:30"; // the opening range is 9:15–9:30: the first fifteen minutes
const LAST_ENTRY = "15:00";
const { exitHmFor, exitMinFor, clockOf } = require("./session");
// everything still open is closed at the open of the last bar before the broker's square-off for that day (market/session.js):
// 3:15 PM under the old rules, 3:10 PM since 3 August 2026 (closing-auction stocks are squared off at 3:12 PM)
const exitHmOf = (/** @type {DayBar[]} */ bars) => (bars.length ? exitHmFor(dayOf(bars[0].t)) : "15:15");
const DAILY_WINDOW = 260; // daily bars handed to each past outlook: enough for the 200-day average
const MIN_SESSION_BARS = 60; // of 75: shorter sessions (special or broken days) are left out

/** Normal intraday range of the 20 completed sessions up to index k, in ₹ and as % of the close. */
function dayRange(/** @type {DayBar[]} */ daily, /** @type {number} */ k) {
  /** @type {number[]} */ const rows = [];
  for (let i = Math.max(1, k - 19); i <= k; i += 1) {
    const pc = daily[i - 1].c;
    if (pc > 0 && daily[i].h >= daily[i].l) rows.push(((daily[i].h - daily[i].l) / pc) * 100);
  }
  const p = median(rows);
  return num(p) ? { pct: p, rs: (p / 100) * daily[k].c } : null;
}

/**
 * The plan's rules — the same function draws tomorrow's plan and replays every past one, so the
 * record is the record of exactly what is shown.
 *   long   above the previous session's high (or the pivot, whichever is higher) after 9:30;
 *          stop at the pivot or the previous low, held between 0.35 and 0.5 of a normal day's range;
 *          targets where a strong run from 9:30 ends, by the one rule (market/planner.js, 30 Dec 2026);
 *          entered only while a strong run still pays for the risk (`until`)
 *   short  the mirror image below the previous low — intraday only
 *   exit   at the stop, at target 1, or before the broker's square-off (market/session.js); no new entry after `until`
 */
function plansFor(/** @type {DayBar} */ prev, /** @type {number} */ dayR) {
  const pv = I.pivots(/** @type {Parameters<typeof I.pivots>[0]} */ ({ h: prev.h, l: prev.l, c: prev.c }));
  const buf = Math.max(bandTick(prev.c), 0.03 * dayR);
  const lo = PLAN.MIN_STOP * dayR;
  const hi = 0.5 * dayR;
  const longE = /** @type {number} */ (onTick(Math.max(prev.h, pv.p) + buf));
  const shortE = /** @type {number} */ (onTick(Math.min(prev.l, pv.p) - buf));
  return {
    pivots: pv,
    long: drawn("long", longE, longE - clamp(longE - Math.max(pv.p, prev.l), lo, hi), dayR),
    short: drawn("short", shortE, shortE + clamp(Math.min(pv.p, prev.h) - shortE, lo, hi), dayR),
  };
}

/** One side's plan for a session from 9:30, by the one rule, and the last minute it may be entered at. */
function drawn(/** @type {string} */ side, /** @type {number} */ entry, /** @type {number} */ stop, /** @type {number} */ dayR) {
  const p = /** @type {NonNullable<ReturnType<typeof PLAN.planOf>>} */ (PLAN.planOf({ side, entry, stop, atr: dayR })); // dayR > 0, checked by the caller
  const until = PLAN.goodUntil({ entry, risk: p.risk, atr: dayR });
  return /** @type {Plan} */ ({ side, entry: p.entry, stop: p.stop, targets: p.targets, riskPerShare: p.risk, riskPct: p.riskPct, rewardToRisk: p.rr, ok: p.ok, why: p.why, until: clockOf(until), untilMin: until });
}

/**
 * One side of a plan played on one session's 5-minute bars. Conservative where a bar cannot say
 * which came first: a bar that triggers the entry and touches the stop is a loss, and a target is
 * only counted from the bar after the entry.
 * Returns { idx, fill, exit, how: "target"|"stop"|"time", r } or null when it never triggered
 */
function play(/** @type {DayBar[]} */ bars, /** @type {Plan} */ plan, /** @type {string} */ side, /** @type {number} */ costPct, /** @type {number} */ from = startOf(bars)) {
  const risk = Math.abs(plan.entry - plan.stop);
  if (!(risk > 0)) return null;
  // 30 Dec 2026: the plan's own rule (its checklist: "skip it if the stock opens beyond the trigger by half the risk: it has run
  // away — no chasing") is the replay's rule too. It used to buy the gap at the 9:30 open, a trade the plan tells the trader not to
  // take, and a +5% open came back as a "target" with a loss; those days decided whether the plan said LONG, WAIT or ORB.
  const open = bars.length ? bars[0].o : null;
  if (num(open) && (side === "long" ? open > plan.entry + 0.5 * risk : open < plan.entry - 0.5 * risk)) return null;
  const t1 = plan.targets[0];
  let i = from;
  /** @type {number | null} */ let fill = null;
  let idx = -1;
  for (; i < bars.length; i += 1) {
    const b = bars[i];
    if (hmOf(b.t) >= LAST_ENTRY || (num(plan.untilMin) && minOf(b.t) > plan.untilMin)) return null;
    if (side === "long" ? b.h >= plan.entry : b.l <= plan.entry) {
      fill = side === "long" ? Math.max(plan.entry, b.o) : Math.min(plan.entry, b.o);
      idx = i;
      break;
    }
  }
  if (idx < 0) return null;
  const done = (/** @type {number} */ exit, /** @type {string} */ how) => {
    const paid = /** @type {number} */ (fill); // set before done() is called
    const move = side === "long" ? exit - paid : paid - exit;
    const cost = (costPct / 100) * paid;
    return { idx, fill: /** @type {number} */ (r2(fill)), exit: r2(exit), how, r: r2((move - cost) / risk), at: hmOf(bars[idx].t) };
  };
  const first = bars[idx];
  const exitHm = exitHmOf(bars);
  if (side === "long" ? first.l <= plan.stop : first.h >= plan.stop) return done(plan.stop, "stop");
  for (let j = idx + 1; j < bars.length; j += 1) {
    const b = bars[j];
    if (hmOf(b.t) >= exitHm) return done(b.o, "time");
    if (side === "long") {
      if (b.l <= plan.stop) return done(Math.min(plan.stop, b.o), "stop");
      if (b.h >= t1) return done(Math.max(t1, b.o), "target");
    } else {
      if (b.h >= plan.stop) return done(Math.max(plan.stop, b.o), "stop");
      if (b.l <= t1) return done(Math.min(t1, b.o), "target");
    }
  }
  return done(bars[bars.length - 1].c, "time");
}

/** Index of the first bar at or after 9:30 (the bars before it are the opening range), or -1. */
function startOf(/** @type {DayBar[]} */ bars) {
  return bars.findIndex((b) => hmOf(b.t) >= OR_END);
}

/** The opening-range plan, known only at 9:30: break of the first fifteen minutes' high or low. */
function orbPlan(/** @type {DayBar[]} */ bars, /** @type {number} */ dayR, /** @type {number} */ start = startOf(bars)) {
  const or = bars.slice(0, start);
  const h = Math.max(...or.map((b) => b.h));
  const l = Math.min(...or.map((b) => b.l));
  const span = h - l;
  const stopD = clamp(span, 0.15 * dayR, 0.5 * dayR);
  const buf = Math.max(bandTick(h), 0.02 * dayR);
  const le = h + buf;
  const se = l - buf;
  return {
    h,
    l,
    long: drawn("long", le, le - stopD, dayR),
    short: drawn("short", se, se + stopD, dayR),
  };
}

/** A record in one clause: the days, the days a random level gives, and the money. */
function recordWords(/** @type {StatsOut} */ s) {
  const money = `averaging ${Number(s.avgR) >= 0 ? "+" : ""}${s.avgR}R a trade after costs${num(s.randomR) ? ` (the random level ${s.randomR >= 0 ? "+" : ""}${s.randomR}R)` : ""}`;
  return `${s.chance ? s.chance.text : `made money on ${s.wins} of ${s.trades} days`}, ${money}: ${s.verdict}`;
}

/** Whichever side triggers first; a bar that triggers both is a whipsaw and is left alone. */
function firstOf(/** @type {Shape | null} */ a, /** @type {Shape | null} */ b) {
  if (a && b) {
    if (a.idx === b.idx) return null;
    return a.idx < b.idx ? a : b;
  }
  return a || b || null;
}

/** The chance of `x` or more out of `n` when each comes with probability `p`. */
function luck(/** @type {number} */ x, /** @type {number} */ n, /** @type {number} */ p) {
  if (!(p > 0)) return x > 0 ? 0 : 1;
  if (p >= 1) return 1;
  let term = Math.exp(n * Math.log(1 - p)); // nobody
  let below = 0;
  for (let k = 0; k < x; k += 1) {
    below += term;
    term *= ((n - k) / (k + 1)) * (p / (1 - p));
  }
  return clamp(1 - below, 0, 1);
}

/** `x` of `n` beside what chance gives. @param share how often a random level did (0…1) Returns { random, p, better, text } */
function besides(/** @type {number} */ x, /** @type {number} */ n, /** @type {number} */ share, /** @type {string} */ what) {
  if (!n || !num(share)) return null;
  const p = luck(x, n, share);
  const better = n >= RELIABLE.days && p <= RELIABLE.luck;
  const word = n < RELIABLE.days ? "too few days to tell" : better ? "better than chance" : "no better than chance";
  return { random: Math.round(share * n), p: Math.round(p * 1000) / 1000, better, text: `${what} ${x} of ${n} days, a random level at this distance ${Math.round(share * n)} of ${n}: ${word}` };
}

/**
 * @param list one trade a session   @param rand the same rules at random levels as far away, on the same sessions: [r, …]
 * @returns {Shape2}
 */
function stats(/** @type {Shape[]} */ list, /** @type {number[] | null} */ rand = null) {
  const n = list.length;
  if (!n) return { trades: 0, verdict: "no trades" };
  const rs = list.map((t) => t.r);
  const wins = rs.filter((r) => r > 0).length;
  const avg = /** @type {number} */ (mean(rs)); // n > 0 here
  const sd = n > 1 ? Math.sqrt(rs.reduce((s, r) => s + (r - avg) ** 2, 0) / (n - 1)) : 0;
  const t = n > 1 && sd > 0 ? avg / (sd / Math.sqrt(n)) : null;
  const gain = rs.filter((r) => r > 0).reduce((s, r) => s + r, 0);
  const loss = -rs.filter((r) => r < 0).reduce((s, r) => s + r, 0);
  const how = (/** @type {string} */ h) => Math.round((list.filter((x) => x.how === h).length / n) * 100);
  /** @type {Shape2} */ const out = { trades: n, wins, losses: n - wins, winRate: Math.round((wins / n) * 100), avgR: r2(avg), totalR: r2(rs.reduce((s, r) => s + r, 0)), profitFactor: loss > 0 ? r2(gain / loss) : null, t: r2(t), targetPct: how("target"), stopPct: how("stop"), timePct: how("time") };
  if (rand && rand.length) {
    out.chance = besides(wins, n, rand.filter((r) => r > 0).length / rand.length, "made money on");
    out.randomR = r2(mean(rand));
  }
  const few = n < RELIABLE.days;
  out.verdict = reliable(out) ? "held up" : avg <= 0 && n >= POOR_DAYS ? "did not pay" : few ? "too few to judge" : out.chance && !out.chance.better ? "no better than chance" : "positive, not proven";
  return out;
}
/**
 * A record good enough to call a plan reliable, counted in whole sessions (30 Dec 2026).
 *   days   30. A level that holds on 70 days in 100 where a random one holds on 50 is told from luck three times in four with 30
 *          days, and only four times in ten with 20
 *   t      the average after costs three times its own error, the bar of docs/architecture/51. It was 1.5, which a rule without any
 *          edge passes 7 times in 100: with a hundred stocks and three rules each evening, twenty "held up" by luck alone. At 3 less than one does
 *   luck   and it must make money on more days than the same rules at a random level as far away: under 5 chances in 100
 * `poor` stays quick: it only ever stops a trade.
 */
const RELIABLE = { days: 30, avgR: 0.05, t: 3, luck: 0.05 };
const POOR_DAYS = 8;
const reliable = (/** @type {Shape2 | null} */ s) => Boolean(s && s.trades >= RELIABLE.days && Number(s.avgR) >= RELIABLE.avgR && num(s.t) && s.t >= RELIABLE.t && s.chance && s.chance.better && Number(s.avgR) > Number(s.randomR));
const poor = (/** @type {Shape2 | StatsOut | null} */ s) => s && s.trades >= POOR_DAYS && Number(s.avgR) < 0;

/**
 * A plan's levels as distances from the price at 9:30, in days' ranges, and put back on another session: yesterday's levels of ANOTHER
 * day. They lie as far away as the real ones usually do, and mean nothing on the day they are drawn on.
 */
const DRAWS = [7, 19, 31, 43, 61]; // sessions on, for each random level: fixed, so that the same history gives the same record
const away = (/** @type {Plan} */ pl, /** @type {number} */ at, /** @type {number} */ dayR) => ({ entry: (pl.entry - at) / dayR, stop: (pl.stop - at) / dayR, t1: (pl.targets[0] - at) / dayR, untilMin: pl.untilMin });
const drawnAt = (/** @type {AwayOut} */ x, /** @type {number} */ at, /** @type {number} */ dayR) => ({ entry: at + x.entry * dayR, stop: at + x.stop * dayR, targets: [at + x.t1 * dayR], untilMin: x.untilMin });
function randomRecord(/** @type {KeptRow[]} */ kept, /** @type {number} */ costPct) {
  /** @type {Out} */ const out = { long: [], short: [], first: [], orb: [], broke: 0, held: 0 };
  const n = kept.length;
  kept.forEach((k, i) => {
    for (const step of DRAWS) {
      const o = kept[(i + step) % n];
      if (o === k) continue;
      const one = (/** @type {AwayOut} */ x, /** @type {string} */ side) => play(k.bars, /** @type {Plan} */ (drawnAt(x, k.at, k.dayR)), side, costPct, k.start);
      const L = one(o.long, "long");
      const S = one(o.short, "short");
      const F = firstOf(L, S);
      if (L && k.bucket === "up") out.long.push(L.r);
      if (S && k.bucket === "down") out.short.push(S.r);
      if (F) out.first.push(F.r);
      const B = firstOf(one(o.orbLong, "long"), one(o.orbShort, "short"));
      if (B) out.orb.push(B.r);
      // and the opening range itself: one as wide and as far as another day's, around this day's 9:30 price
      const b = firstBreak(k.bars, k.start, k.at + o.orH * k.dayR, k.at - o.orL * k.dayR);
      if (b.side) {
        out.broke += 1;
        if (b.held) out.held += 1;
      }
    }
  });
  return out;
}

/** The first clean break of a range after 9:30, and whether the close was still beyond it. A bar that takes both sides is no break. */
function firstBreak(/** @type {DayBar[]} */ bars, /** @type {number} */ start, /** @type {number} */ hi, /** @type {number} */ lo) {
  const c = bars[bars.length - 1].c;
  for (let j = start; j < bars.length; j += 1) {
    const up = bars[j].h > hi;
    const down = bars[j].l < lo;
    if (up && down) break;
    if (up) return { side: "up", at: j, held: c > hi };
    if (down) return { side: "down", at: j, held: c < lo };
  }
  return { side: null, at: -1, held: false };
}

/** The next trading day after a date, by NSE's own holiday list (28 Dec 2026, finding N7; it skipped weekends only). */
const nextWeekday = (/** @type {string} */ date) => require("./nse-holidays").nextTradingDay(date);

/** The chart-only lean of the session after daily[k]: the outlook with no research direction or odds. */
function chartLean(/** @type {DayBar[]} */ daily, /** @type {number} */ k) {
  if (k < 40) return null;
  const o = buildOutlook({ candles: daily.slice(Math.max(0, k + 1 - DAILY_WINDOW), k + 1) });
  return o.available ? o.score : null;
}
const bucketOf = (/** @type {number | null | undefined} */ s) => (!num(s) ? null : s >= LEAN_AT ? "up" : s <= -LEAN_AT ? "down" : "flat");

/**
 * @param daily     daily bars, oldest first: { t: "YYYY-MM-DD", o, h, l, c, v }
 * @param forming   true when the newest daily bar is today's and still being written
 * @param bars5     past 5-minute bars (many sessions): { t: "YYYY-MM-DDTHH:MM:SS+0530", o, h, l, c, v }
 * @param outlook   buildOutlook(...) for the next session (with direction and odds), or null
 * @param nifty     the Nifty's daily bars, for this stock's sensitivity to the Nifty's gaps, or null
 * @param gift      the GIFT Nifty context item { available, last, changePct }, or null
 * @param marketOpen true while the session is trading (the overnight cue is then not used)
 * @param costPct   assumed round-trip cost, % of the entry price
 * @param options   buildOptionChain(...) for the stock, or null (no options, or not read)
 * @param marketCue the NSE forecast from the world ({ gapPct, label, basis, score, word, firm, headline }), or null
 * @param news      what the Social Media page's news and posts said about this stock in the last day
 *                  ({ mentions, sentiment −1…+1, tone, high, items: [{ title, source, at }] }), or null
 * @returns {BuildIntradayPlanResult}
 */
function buildIntradayPlan(/** @type {BuildIntradayPlanArgs} */ { daily, forming = false, bars5 = [], outlook = null, nifty = null, gift = null, marketOpen = false, costPct = COSTS.roundTripPct(), options = null, marketCue = null, news = null, openHint = null }) {
  if (!Array.isArray(daily) || daily.length < 60) return { available: false, reason: "Fewer than 60 daily bars: not enough history for an intraday plan." };
  const done = forming ? daily.slice(0, -1) : daily;
  const k = done.length - 1;
  const prev = done[k];
  // the day the plan is for, and the last moment its trades may be open: before the broker's square-off on that day
  const planDay = forming ? dayOf(daily[daily.length - 1].t) : nextWeekday(prev.t);
  const outBy = clockOf(exitMinFor(planDay));
  const atr = I.atr(done.slice(-120), 14).slice(-1)[0];
  const dr = dayRange(done, k);
  if (!num(atr) || !dr || !(dr.rs > 0)) return { available: false, reason: "The daily bars have no range to measure." };
  const out = outlook && outlook.available ? outlook : buildOutlook({ candles: done.slice(-DAILY_WINDOW) });
  const plans = plansFor(prev, dr.rs);
  const idxOf = new Map(done.map((c, i) => [c.t, i]));

  /* ------------------------------------------------- the odds: what followed days that read the same */
  /** @type {Map<string, number>} */ const leans = new Map(); // date of the session -> the chart lean drawn the evening before
  /** @type {Cal} */ const cal = { up: [], down: [], flat: [] };
  for (let i = Math.max(41, k - 249); i <= k; i += 1) {
    const s = chartLean(done, i - 1);
    const b = bucketOf(s);
    if (!b) continue;
    leans.set(done[i].t, /** @type {number} */ (s));
    cal[b].push({ ch: pct(done[i].c, done[i - 1].c), fromOpen: pct(done[i].c, done[i].o) });
  }
  /** @type {Record<string, Odd>} */ const odds = {};
  for (const [b, rows] of Object.entries(cal)) {
    odds[b] = rows.length ? { sessions: rows.length, closedUpPct: Math.round((rows.filter((x) => x.ch > 0).length / rows.length) * 100), aboveOpenPct: Math.round((rows.filter((x) => x.fromOpen > 0).length / rows.length) * 100), avgPct: r2(mean(rows.map((x) => x.ch))) } : { sessions: 0 };
  }
  // on any day at all: what the days that read the same have to beat
  const anyDay = [...cal.up, ...cal.down, ...cal.flat];
  const upAnyDay = anyDay.length ? anyDay.filter((x) => x.ch > 0).length / anyDay.length : null;
  if (num(upAnyDay)) odds.any = { sessions: anyDay.length, closedUpPct: Math.round(upAnyDay * 100) };
  const nowLean = chartLean(done, k);
  const nowBucket = bucketOf(nowLean) || "flat";

  /* --------------------------------------------------------- sessions from the 5-minute history */
  /** @type {Map<string, DayBar[]>} */ const byDay = new Map();
  for (const b of Array.isArray(bars5) ? bars5 : []) {
    if (!b || !num(b.o) || !num(b.h) || !num(b.l) || !num(b.c)) continue;
    const hm = hmOf(b.t);
    if (hm < "09:15" || hm > "15:29") continue;
    const d = dayOf(b.t);
    if (!byDay.has(d)) byDay.set(d, []);
    /** @type {DayBar[]} */ (byDay.get(d)).push(b);
  }
  const sessions = [...byDay.entries()]
    .filter(([d, bars]) => idxOf.has(d) && /** @type {number} */ (idxOf.get(d)) > 41 && bars.length >= MIN_SESSION_BARS)
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .slice(-150)
    .map(([d, bars]) => ({ d, bars: bars.sort((x, y) => (x.t < y.t ? -1 : 1)), i: /** @type {number} */ (idxOf.get(d)) }));

  let habits = null;
  let record = null;
  if (sessions.length >= 15) {
    /** @type {Shape3} */ const H = { ranges: [], orPct: [], up: 0, down: 0, none: 0, held: 0, broke: 0, runs: [], firstHour: 0, trend: 0, vwapSame: 0, vwapN: 0, gaps: 0, filled: 0, drive: 0, highT: { open: 0, mid: 0, late: 0 }, lowT: { open: 0, mid: 0, late: 0 } };
    /** @type {{ long: Shape[], short: Shape[], all: Shape[] }} */ const lean = { long: [], short: [], all: [] };
    /** @type {Shape[]} */ const both = [];
    /** @type {Shape[]} */ const orb = [];
    /** @type {KeptRow[]} */ const kept = []; // each session with its levels as distances, for the random ones
    for (const s of sessions) {
      const p = done[s.i - 1];
      const bars = s.bars;
      const start = startOf(bars);
      if (start < 1) continue;
      const o = bars[0].o;
      const c = bars[bars.length - 1].c;
      let h = -Infinity;
      let l = Infinity;
      let hi = 0;
      let li = 0;
      bars.forEach((b, j) => {
        if (b.h > h) {
          h = b.h;
          hi = j;
        }
        if (b.l < l) {
          l = b.l;
          li = j;
        }
      });
      const span = h - l;
      H.ranges.push((span / p.c) * 100);
      const zone = (/** @type {number} */ j) => (hmOf(bars[j].t) < "10:15" ? "open" : hmOf(bars[j].t) < "14:00" ? "mid" : "late");
      H.highT[zone(hi)] += 1;
      H.lowT[zone(li)] += 1;
      if (zone(hi) === "open" || zone(li) === "open") H.firstHour += 1;
      if (span > 0 && ((c - l) / span >= 0.8 || (c - l) / span <= 0.2)) H.trend += 1;
      // the opening range and its first break
      const orH = Math.max(...bars.slice(0, start).map((b) => b.h));
      const orL = Math.min(...bars.slice(0, start).map((b) => b.l));
      H.orPct.push(((orH - orL) / p.c) * 100);
      const brk = firstBreak(bars, start, orH, orL);
      const rest = brk.side ? bars.slice(brk.at) : [];
      if (brk.held) H.held += 1;
      if (brk.side === "up") {
        H.up += 1;
        H.broke += 1;
        if (orH > orL) H.runs.push((Math.max(...rest.map((b) => b.h)) - orH) / (orH - orL));
      } else if (brk.side === "down") {
        H.down += 1;
        H.broke += 1;
        if (orH > orL) H.runs.push((orL - Math.min(...rest.map((b) => b.l))) / (orH - orL));
      } else H.none += 1;
      // the side of VWAP at 10:15 against the side at the close
      let pv = 0;
      let vv = 0;
      let at1015 = null;
      for (const b of bars) {
        const v = Number(b.v) > 0 ? /** @type {number} */ (b.v) : 1;
        pv += ((b.h + b.l + b.c) / 3) * v;
        vv += v;
        if (at1015 === null && hmOf(b.t) >= "10:10") at1015 = Math.sign(b.c - pv / vv);
      }
      const atClose = Math.sign(c - pv / vv);
      if (at1015 && atClose) {
        H.vwapN += 1;
        if (at1015 === atClose) H.vwapSame += 1;
      }
      // the gap, and whether the day came back to the previous close
      const g = pct(o, p.c);
      if (num(g) && Math.abs(g) >= 0.3) {
        H.gaps += 1;
        if (g > 0 ? l <= p.c : h >= p.c) H.filled += 1;
      }
      const first15 = bars[start - 1].c - o;
      if (Math.sign(first15) !== 0 && Math.sign(first15) === Math.sign(c - o)) H.drive += 1;

      // the record: this day planned with the bars before it only
      const drs = dayRange(done, s.i - 1);
      if (!drs) continue;
      const pl = plansFor(p, drs.rs);
      const L = play(bars, pl.long, "long", costPct, start);
      const S = play(bars, pl.short, "short", costPct, start);
      const first = firstOf(L, S);
      if (first) both.push({ ...first, side: first === L ? "long" : "short", d: s.d });
      const bk = bucketOf(leans.get(s.d));
      if (bk === "up" && L) {
        lean.long.push({ ...L, side: "long", d: s.d });
        lean.all.push({ ...L, side: "long", d: s.d });
      } else if (bk === "down" && S) {
        lean.short.push({ ...S, side: "short", d: s.d });
        lean.all.push({ ...S, side: "short", d: s.d });
      }
      const ob = orbPlan(bars, drs.rs, start);
      const oL = play(bars, ob.long, "long", costPct, start);
      const oS = play(bars, ob.short, "short", costPct, start);
      const of = firstOf(oL, oS);
      if (of) orb.push({ ...of, side: of === oL ? "long" : "short", d: s.d });
      const at = bars[start].o;
      kept.push({ bars, start, at, dayR: drs.rs, bucket: bk, long: away(pl.long, at, drs.rs), short: away(pl.short, at, drs.rs), orbLong: away(ob.long, at, drs.rs), orbShort: away(ob.short, at, drs.rs), orH: (orH - at) / drs.rs, orL: (at - orL) / drs.rs });
    }
    const rand = randomRecord(kept, costPct);
    const n = sessions.length;
    const orChance = rand.broke ? besides(H.held, H.broke, rand.held / rand.broke, "held on") : null;
    const share = (/** @type {number} */ x, /** @type {number} */ of = n) => (of ? Math.round((x / of) * 100) : null);
    habits = {
      sessions: n,
      from: sessions[0].d,
      to: sessions[n - 1].d,
      rangePct: { median: r2(median(H.ranges)), low: r2(quant(H.ranges, 0.2)), high: r2(quant(H.ranges, 0.8)) },
      openingRange: {
        medianPct: r2(median(H.orPct)),
        upPct: share(H.up),
        downPct: share(H.down),
        nonePct: share(H.none),
        heldPct: share(H.held, H.broke),
        held: H.held,
        broke: H.broke,
        chance: orChance,
        avgRun: r2(mean(H.runs)),
        note: H.broke ? `The 9:15–9:30 range broke on ${share(H.broke)}% of days and ran on average ${r1(mean(H.runs))}× its height. The first break ${orChance ? `${orChance.text}` : `held to the close on ${H.held} of ${H.broke} days`}.` : "The opening range rarely broke cleanly.",
      },
      firstHourExtremePct: share(H.firstHour),
      highTime: { openPct: share(H.highT.open), midPct: share(H.highT.mid), latePct: share(H.highT.late) },
      lowTime: { openPct: share(H.lowT.open), midPct: share(H.lowT.mid), latePct: share(H.lowT.late) },
      trendDayPct: share(H.trend),
      vwapHoldPct: share(H.vwapSame, H.vwapN),
      gapFillPct: H.gaps >= 5 ? share(H.filled, H.gaps) : null,
      gaps: H.gaps,
      openDrivePct: share(H.drive),
    };
    const tail = (/** @type {Shape[]} */ list) => list.slice(-12).reverse().map((t) => ({ date: t.d, side: t.side, at: t.at, entry: t.fill, exit: t.exit, r: t.r, how: t.how }));
    record = {
      sessions: n,
      costPct,
      lean: { ...stats(lean.all, [...rand.long, ...rand.short]), long: stats(lean.long, rand.long), short: stats(lean.short, rand.short) },
      both: { ...stats(both, rand.first), long: stats(both.filter((t) => t.side === "long")), short: stats(both.filter((t) => t.side === "short")) },
      orb: stats(orb, rand.orb),
      recent: tail(lean.all.length >= 6 ? lean.all : both),
      recentPolicy: lean.all.length >= 6 ? "lean" : "both",
      rule: `Every past session with 5-minute bars was planned with the daily bars up to the evening before only, by the same rules as tomorrow's plan, then played on that day's bars: an entry only after 9:30 and while a strong run still pays for the risk, out at the stop, at target 1 or before the broker's square-off; a bar that touches both the entry and the stop counts as a loss. "Followed the lean" takes the long only after an up-leaning chart and the short only after a down-leaning one. Results are in R (1R = the planned risk) after a ${costPct}% round-trip cost.`,
    };
  }

  /* ------------------------------------------------------------------- where it may open */
  /** @type {number | null} */ let beta = null;
  let gapSd = null;
  {
    const nIdx = new Map((Array.isArray(nifty) ? nifty : []).map((c, i) => [c.t, i]));
    /** @type {number[]} */ const xs = [];
    /** @type {number[]} */ const ys = [];
    /** @type {number[]} */ const own = [];
    for (let i = Math.max(1, k - 249); i <= k; i += 1) {
      const g = pct(done[i].o, done[i - 1].c);
      if (!num(g)) continue;
      own.push(g);
      const j = nIdx.get(done[i].t);
      if (Number(j) > 0) {
        const n = /** @type {number} */ (j);
        const ng = pct(/** @type {DayBar[]} */ (nifty)[n].o, /** @type {DayBar[]} */ (nifty)[n - 1].c);
        if (num(ng)) {
          xs.push(ng);
          ys.push(g);
        }
      }
    }
    if (xs.length >= 40) {
      const mx = /** @type {number} */ (mean(xs));
      const my = /** @type {number} */ (mean(ys));
      const vx = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
      if (vx > 0) {
        beta = clamp(xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / vx, 0, 3);
        const res = ys.map((y, i) => y - (my + /** @type {number} */ (beta) * (xs[i] - mx)));
        gapSd = Math.sqrt(res.reduce((s, x) => s + x * x, 0) / Math.max(1, res.length - 2));
      }
    }
    if (!num(gapSd) && own.length >= 20) {
      const m = /** @type {number} */ (mean(own));
      gapSd = Math.sqrt(own.reduce((s, x) => s + (x - m) ** 2, 0) / (own.length - 1));
    }
  }
  const fromForecast = !marketOpen && marketCue && num(marketCue.gapPct);
  const cue = fromForecast ? marketCue.gapPct : !marketOpen && gift && gift.available && num(gift.changePct) ? gift.changePct : null;
  // the desk's learned opening forecast (server/open-forecast.js), when one has been made for this session:
  // it has already weighed the index cue, this stock's habits and its own record
  const hinted = !marketOpen && openHint && num(openHint.gapPct) && num(openHint.halfPct);
  // 30 Dec 2026: once the session trades, the open is no forecast: it is the first price of today's bar. The in-session plan
  // used to put the "expected open" back at the last close and go on saying LONG above a trigger the stock had opened ₹46 past.
  const todayBar = forming ? daily[daily.length - 1] : null;
  const opened = marketOpen && todayBar && num(todayBar.o) && todayBar.o > 0 && prev.c > 0 ? todayBar.o : null;
  const gapPct = num(opened) ? pct(opened, prev.c) : hinted ? openHint.gapPct : num(cue) ? (num(beta) ? beta : 1) * cue : 0;
  const sd = hinted ? Math.max(openHint.halfPct, 0.15) : num(gapSd) ? Math.max(gapSd, 0.15) : 0.5; // never a band narrower than ±0.15%
  const openX = num(opened) ? opened : prev.c * (1 + gapPct / 100);
  const open = {
    expected: onTick(openX),
    low: num(opened) ? onTick(opened) : onTick(prev.c * (1 + (gapPct - sd) / 100)),
    high: num(opened) ? onTick(opened) : onTick(prev.c * (1 + (gapPct + sd) / 100)),
    gapPct: r2(gapPct),
    beta: r2(beta),
    cue: num(cue) ? r2(cue) : null,
    known: num(opened), // the open has happened: `expected` is the real one
    basis: num(opened)
      ? `The session is trading: today's open was ₹${onTick(opened)}, ${gapPct >= 0 ? "+" : ""}${r2(gapPct)}% from the last close.`
      : hinted
      ? `The desk's opening-price forecast: ${gapPct >= 0 ? "+" : ""}${r2(gapPct)}% from the last close, blended from the expected index gap, this stock's own opening habits, yesterday's behaviour and the softer evidence, with weights learned from its scored record. The band (±${r2(sd)}%) aims to hold about 70% of opens.`
      : fromForecast
      ? `The NSE forecast from the world expects ${marketCue.label || `a Nifty gap of ${r2(cue)}%`} (${marketCue.basis || "from the overseas cues"}); ${num(beta) ? `this stock's opens have moved about ${r2(beta)}× the Nifty's gap` : "taken one-for-one"}. The band is one normal spread of its opens (±${r2(sd)}%).`
      : num(cue)
      ? `GIFT Nifty is ${cue >= 0 ? "+" : ""}${r2(cue)}% from its last settlement; ${num(beta) ? `this stock's opens have moved about ${r2(beta)}× the Nifty's gap` : "taken one-for-one (too few Nifty sessions to measure this stock's sensitivity)"}. The band is one normal spread of its opens (±${r2(sd)}%). GIFT Nifty is a future: a hint for the open, not the Nifty itself.`
      : marketOpen
        ? "The session is trading: today's open is already known — this is the plan as it stood before the open."
        : `No overnight cue (GIFT Nifty not available): centred on the last close, with one normal spread of this stock's opens (±${r2(sd)}%).`,
  };

  /* ------------------------------------------------------------------ the day's expected range */
  const score = num(out.score) ? out.score : 0;
  const upShare = 0.5 + (clamp(score, -100, 100) / 100) * 0.25; // a lean tilts the range, a little
  const typ = habits ? (Number(habits.rangePct.median) / 100) * prev.c : dr.rs;
  const wide = habits ? (Number(habits.rangePct.high) / 100) * prev.c : 1.5 * dr.rs;
  const range = {
    low: onTick(openX - typ * (1 - upShare)),
    high: onTick(openX + typ * upShare),
    wideLow: onTick(openX - wide * (1 - upShare)),
    wideHigh: onTick(openX + wide * upShare),
    typicalPct: r2(habits ? habits.rangePct.median : dr.pct),
    basis: habits ? `a normal day for this stock spans ${r2(habits.rangePct.median)}% from high to low (median of ${habits.sessions} sessions; one day in five spans ${r2(habits.rangePct.high)}% or more), placed around the expected open and tilted slightly toward the lean` : `about ${r2(dr.pct)}% from high to low (median of the last 20 daily ranges), around the expected open`,
  };

  /* ---------------------------------------------------------------------------- the ladder */
  const pv = plans.pivots;
  const ladder = [
    ["R2", pv.r2, "res"],
    ["R1", pv.r1, "res"],
    ["Long trigger", plans.long.entry, "long"],
    ["Previous high", prev.h, "ref"],
    ["Pivot", pv.p, "ref"],
    ["Previous close", prev.c, "ref"],
    [open.known ? "Today's open" : "Expected open", open.expected, "open"],
    ["Previous low", prev.l, "ref"],
    ["Short trigger", plans.short.entry, "short"],
    ["S1", pv.s1, "sup"],
    ["S2", pv.s2, "sup"],
    ...(options && options.available
      ? /** @type {[string, number, string][]} */ ([
          ["Call wall (most call OI)", options.resistance && options.resistance.strike, "res"],
          ["Put wall (most put OI)", options.support && options.support.strike, "sup"],
          ["Max pain", options.maxPain, "ref"],
        ]).filter((x) => num(x[1]) && Math.abs(pct(x[1], openX)) <= 6)
      : []),
  ]
    .filter((x) => num(x[1]))
    .map(([label, price, kind]) => ({ label: /** @type {string} */ (label), price: /** @type {number} */ (onTick(/** @type {number} */ (price))), kind: /** @type {string} */ (kind), away: /** @type {number} */ (r2(pct(/** @type {number} */ (price), openX))) }))
    .sort((a, b) => b.price - a.price);

  /* ------------------------------------------------------------------------------ the call */
  const call = out.call || "neutral";
  const side = call === "long-bias" ? "long" : call === "short-bias" ? "short" : null;
  const chartSide = bucketOf(nowLean);
  const split = side && chartSide && chartSide !== "flat" && chartSide !== (side === "long" ? "up" : "down");
  const sideRec = record && side ? record.lean[side] : null;
  const orbRec = record ? record.orb : null;
  const plan = side ? plans[side] : null;
  // a stock too quiet for a day trade: with the nearest sound stop, even a strong run from 9:30 earns less than 1.5 times what it risks (30 Dec 2026)
  const least = PLAN.planOf({ side: "long", entry: prev.c, atr: dr.rs });
  const thin = !least || !least.ok;
  /** @type {string[]} */ const reasonsFor = [];
  /** @type {string[]} */ const reasonsAgainst = [];
  const comps = (out.components || []).filter((/** @type {Vote} */ c) => Math.abs(c.vote) >= 0.1).sort((/** @type {Vote} */ a, /** @type {Vote} */ b) => Math.abs(b.vote * b.weight) - Math.abs(a.vote * a.weight));
  const sideSign = side === "long" ? 1 : side === "short" ? -1 : Math.sign(score);
  for (const c of comps) {
    const line = `${c.label}: ${c.why}`;
    if (sideSign && Math.sign(c.vote) === sideSign) reasonsFor.length < 4 && reasonsFor.push(line);
    else if (sideSign) reasonsAgainst.length < 3 && reasonsAgainst.push(line);
  }
  const oddsNow = odds[nowBucket];
  if (oddsNow && oddsNow.sessions >= RELIABLE.days && nowBucket !== "flat") {
    const up = cal[nowBucket].filter((x) => x.ch > 0).length;
    const m = oddsNow.sessions;
    const went = nowBucket === "up" ? up : m - up;
    const agrees = luck(went, m, nowBucket === "up" ? /** @type {number} */ (upAnyDay) : 1 - Number(upAnyDay)) <= RELIABLE.luck;
    const line = `After past days whose chart leaned ${nowBucket} like this one, the next session closed higher on ${up} of ${m} days; on any ${m} days it was ${Math.round(Number(upAnyDay) * m)}: ${agrees ? "better than chance" : "no better than chance"}.`;
    (agrees ? reasonsFor : reasonsAgainst).push(line);
  }
  if (sideRec && sideRec.trades) {
    const line = `These exact ${side} rules, taken after a ${side === "long" ? "up" : "down"}-leaning chart, ${recordWords(sideRec)}.`;
    (reliable(sideRec) ? reasonsFor : reasonsAgainst).push(line);
  }
  if (split) reasonsAgainst.push(`The chart alone leans ${chartSide}, against the full outlook: the evidence is split.`);
  if (thin) reasonsAgainst.push(`Costs of ${costPct}% a round trip ask for a stop ${least ? `${least.riskPct}%` : "too far"} away, and a normal day's range here is ${r2(dr.pct)}%: it moves too little in a day for intraday to pay.`);
  else if (plan && !plan.ok) reasonsAgainst.push(PLAN.whyNot(/** @type {Parameters<typeof PLAN.whyNot>[0]} */ (/** @type {unknown} */ (plan))));
  if (num(open.gapPct) && Math.abs(open.gapPct) >= Math.max(0.8, 1.5 * sd)) reasonsAgainst.push(`${open.known ? `Today opened ${open.gapPct >= 0 ? "+" : ""}${open.gapPct}% from the last close` : `A gap of about ${open.gapPct >= 0 ? "+" : ""}${open.gapPct}% is hinted`}: the levels re-anchor after a big gap — wait for the first 15 minutes.`);
  // the option chain: one more factor, with its reasons
  const opt = options && options.available && options.bias ? options : null;
  let optTilt = 0;
  if (opt) {
    const os = opt.bias.score;
    const top2 = opt.bias.votes.filter((/** @type {Vote} */ v) => Math.abs(v.vote) >= 0.2).sort((/** @type {Vote} */ a, /** @type {Vote} */ b) => Math.abs(b.vote * b.weight) - Math.abs(a.vote * a.weight)).slice(0, 2).map((/** @type {Vote} */ v) => v.why).join("; ");
    const line = `Options: ${opt.bias.label.toLowerCase()} (${os > 0 ? "+" : ""}${os})${top2 ? ` — ${top2}` : ""}.`;
    if (sideSign && Math.abs(os) >= 10) {
      (Math.sign(os) === sideSign ? reasonsFor : reasonsAgainst).push(line);
      optTilt = clamp(Math.round((os * sideSign) / 6), -8, 8);
    } else if (Math.abs(os) >= 10) reasonsFor.push(line);
    for (const c of opt.bias.cautions.slice(0, 2)) if (!/No earlier reading/.test(c)) reasonsAgainst.push(`Options: ${c}`);
  }
  // the world's read of the session: one more reason, for or against
  if (marketCue && marketCue.firm && sideSign) {
    const line = `World markets: ${marketCue.headline}.`;
    (Math.sign(marketCue.score) === sideSign ? reasonsFor : reasonsAgainst).push(line);
  } else if (marketCue && marketCue.headline && !marketOpen) reasonsFor.length < 6 && (marketCue.firm ? reasonsFor : reasonsAgainst).push(`World markets: ${marketCue.headline}.`);
  // the news and posts about this stock (Social Media): one more reason, for or against — never a trigger
  if (news && news.mentions > 0 && news.items && news.items[0]) {
    const tone = news.sentiment >= 0.2 ? 1 : news.sentiment <= -0.2 ? -1 : 0;
    const line = `News & social: ${news.mentions} item${news.mentions === 1 ? "" : "s"} in the last day, ${news.tone}${news.high ? ` (${news.high} high-impact)` : ""} — latest: “${String(news.items[0].title).slice(0, 140)}” (${news.items[0].source}).`;
    if (sideSign && tone) (tone === sideSign ? reasonsFor : reasonsAgainst).push(line);
    else reasonsAgainst.push(`${line} Read it before trading.`);
  }
  // 30 Dec 2026: "the opening hour usually decides the day here" is gone. The day's high or low falls in the first hour on most days of
  // every stock, and it argues for no side. The share stays in the habits

  const orbOk = reliable(orbRec) && habits && Number(habits.openingRange.heldPct) >= 55;
  const sym = (/** @type {number | null} */ x) => (num(x) ? `₹${with2(x)}` : "—");
  /** @type {string | undefined} */ let kind;
  let why;
  let gapRisk = false;
  if (thin) {
    kind = "avoid";
    why = "moves too little in a day to pay for intraday costs";
  } else if (side && !split && !poor(sideRec) && /** @type {Plan} */ (plan).ok) {
    kind = side;
    why = reliable(sideRec) ? "the lean and the measured record agree" : sideRec && sideRec.trades ? `the lean is clear; the record is no proof (${sideRec.chance && !sideRec.chance.better ? sideRec.chance.text : `${Number(sideRec.avgR) >= 0 ? "+" : ""}${sideRec.avgR}R a trade over ${sideRec.trades} days, too close to nothing`})` : "the lean is clear; no intraday record to check it against";
  } else if (side && poor(sideRec)) {
    kind = orbOk ? "orb" : "wait";
    const lost = /** @type {NonNullable<typeof sideRec>} */ (sideRec);
    why = `the lean says ${side}, but these rules lost money on this stock (${lost.avgR}R a trade over ${lost.trades} days)`;
  } else if (orbOk) {
    kind = "orb";
    why = split ? "the evidence is split, but the opening-range break has held up here" : "no clear lean, but the opening-range break has held up here";
  } else {
    kind = "wait";
    why = split ? "the evidence is split" : side && !(/** @type {Plan} */ (plan).ok) ? "the stop it needs is so far away that even a strong run earns less than 1.5 times what it risks" : "no clear lean and no measured edge";
  }
  // the expected open may already be beyond the trigger: then the trigger is stale before 9:15
  if (kind === "long" || kind === "short") {
    const pl = plans[kind];
    const past = (/** @type {number | null} */ x) => (kind === "long" ? Number(x) > pl.entry + 0.5 * pl.riskPerShare : Number(x) < pl.entry - 0.5 * pl.riskPerShare);
    if (past(open.expected)) {
      reasonsAgainst.push(
        open.known
          ? `Today's open (${sym(open.expected)}) was already ${kind === "long" ? "above" : "below"} the trigger by more than half the risk: the ${kind} trigger has been jumped.`
          : `The expected open (${sym(open.expected)}) is already ${kind === "long" ? "above" : "below"} the trigger by more than half the risk: if it opens there, the ${kind} trigger has been jumped.`,
      );
      if (past(kind === "long" ? open.low : open.high)) {
        kind = orbOk ? "orb" : "wait";
        const jump = open.known ? "the stock opened beyond the trigger" : "the expected gap opens beyond the trigger";
        why = orbOk ? `${jump}, so the day's own first fifteen minutes set the levels — and that break has held up here` : `${jump}, and nothing else here has a measured edge — let the open settle`;
      } else gapRisk = true;
    }
  }
  if (kind === "orb" && orbRec) reasonsFor.push(`The 9:15–9:30 break, traded with a stop at the other side, ${recordWords(orbRec)}.`);

  const recEff = (/** @type {Shape2 | StatsOut | null} */ s) => {
    if (!s || !s.trades) return 40;
    if (Number(s.avgR) > 0 && !reliable(s)) return 50; // a gain that luck explains adds nothing
    const w = Math.min(1, s.trades / 20);
    return 50 * (1 - w) + clamp(50 + Number(s.avgR) * 120, 0, 100) * w;
  };
  const strength =
    kind === "long" || kind === "short"
      ? clamp(Math.round(0.5 * (out.agreement || 0) + 0.5 * recEff(sideRec)) - (gapRisk ? 10 : 0) + optTilt, 0, 100)
      : kind === "orb"
        ? Math.round(0.5 * (/** @type {NonNullable<typeof habits>} */ (habits).openingRange.heldPct || 0) + 0.5 * recEff(orbRec))
        : null;
  // the record decides the words (docs 51): without proof the same levels are something to watch
  const proven = kind === "orb" || ((kind === "long" || kind === "short") && reliable(sideRec));
  const watch = proven ? "" : ". Watch only: not proven on this stock";
  const headline =
    kind === "long"
      ? `LONG above ${sym(plans.long.entry)} after 9:30 — stop ${sym(plans.long.stop)}, target ${sym(plans.long.targets[0])}${watch}`
      : kind === "short"
        ? `SHORT below ${sym(plans.short.entry)} after 9:30 — stop ${sym(plans.short.stop)}, target ${sym(plans.short.targets[0])} (intraday only)${watch}`
        : kind === "orb"
          ? "Trade the break of the 9:15–9:30 range, whichever side breaks first"
          : kind === "avoid"
            ? "Avoid intraday in this stock next session"
            : "No intraday trade planned — let the first 30 minutes decide";

  /** @type {string[]} */ const checklist = [];
  if (kind === "long" || kind === "short") {
    const p = plans[kind];
    const word = kind === "long" ? "above" : "below";
    if (gapRisk) checklist.push(`GIFT Nifty points to an open near ${sym(open.expected)}. If it opens beyond ${sym(kind === "long" ? p.entry + 0.5 * p.riskPerShare : p.entry - 0.5 * p.riskPerShare)}, drop this trigger and use the 9:15–9:30 range break instead.`);
    checklist.push(`Price trades ${word} ${sym(p.entry)} after 9:30 and before ${p.until}: a spike in the first 15 minutes does not count, and later the day no longer pays for the risk.`);
    checklist.push(`Skip it if the stock opens ${word} ${sym(kind === "long" ? p.entry + 0.5 * p.riskPerShare : p.entry - 0.5 * p.riskPerShare)}: it has run away — no chasing.`);
    checklist.push(`The Nifty is not moving hard ${kind === "long" ? "down" : "up"} at that moment (more than 0.5% against you argues for waiting).`);
    checklist.push(`The stop at ${sym(p.stop)} goes in with the order; size so that ${sym(p.riskPerShare)} a share is at most 1% of your capital.`);
    const wall = opt ? (kind === "long" ? opt.resistance : opt.support) : null;
    if (wall && (kind === "long" ? wall.strike > p.entry && wall.strike < p.targets[0] : wall.strike < p.entry && wall.strike > p.targets[0])) checklist.push(`The ${kind === "long" ? "call" : "put"} wall at ${sym(wall.strike)} (the most ${kind === "long" ? "call" : "put"} open interest) stands before target 1: expect selling${kind === "long" ? "" : " to dry up"} there — book part at the wall.`);
    checklist.push(`Book at least part at ${sym(p.targets[0])}; everything out by ${outBy}${kind === "short" ? " (a cash-market short must be bought back the same day)" : ""}.`);
  } else if (kind === "orb") {
    checklist.push("Mark the high and low of 9:15–9:30. Enter only on a break after 9:30, on the side that breaks first.");
    checklist.push(`Stop at the other side of that range, but never more than ${sym(0.5 * dr.rs)} away (half a normal day's range).`);
    checklist.push(`Target: where a strong run ends, about ${sym(0.8 * PLAN.REACH_ATR * 0.93 * dr.rs)} from the break at 9:30 and less later; everything out by ${outBy}. If the first break fails back inside the range, do not flip sides on the same day.`);
  } else if (kind === "wait") {
    const jumped = Number(open.expected) > plans.long.entry || Number(open.expected) < plans.short.entry;
    checklist.push(
      jumped
        ? `Let 9:15–9:45 trade. With ${open.known ? "today's open at" : "the open expected near"} ${sym(open.expected)}, yesterday's levels are behind it: the first fifteen minutes' high and low are the levels to watch — on the live desk.`
        : `Let 9:15–9:45 trade. A clean move above ${sym(plans.long.entry)} or below ${sym(plans.short.entry)} with the Nifty behind it is the earliest place to look again — on the live desk.`,
    );
    checklist.push("No trade is a position: nothing here argues for one yet.");
  } else {
    checklist.push("Pick a stock that moves more in a day — the Screener's movers or the Advisor's list.");
  }

  const nextSession = planDay;
  return {
    available: true,
    asOf: prev.t,
    nextSession,
    last: r2(prev.c),
    decision: { kind, why, headline, proven, strength, for: reasonsFor, against: reasonsAgainst, checklist },
    lean: { call, score, agreement: out.agreement ?? null, headline: out.headline || null, chartScore: nowLean, chartBucket: nowBucket, split: Boolean(split) },
    odds: { now: nowBucket, ...odds },
    open,
    range,
    plans: { long: plans.long, short: plans.short, orb: { rule: `Break of the 9:15–9:30 high or low after 9:30; stop at the other side (held between 0.35 and 0.5 of a normal day's range); target where a strong run ends; out by ${outBy}.`, typicalRangePct: habits ? habits.openingRange.medianPct : null } },
    pivots: { p: onTick(pv.p), r1: onTick(pv.r1), r2: onTick(pv.r2), s1: onTick(pv.s1), s2: onTick(pv.s2) },
    ladder,
    habits,
    record,
    news: news && news.mentions ? { mentions: news.mentions, sentiment: news.sentiment, tone: news.tone, high: news.high, items: (news.items || []).slice(0, 3) } : null,
    market: marketCue && !marketOpen ? { headline: marketCue.headline, gapPct: marketCue.gapPct, word: marketCue.word, firm: marketCue.firm, score: marketCue.score } : null,
    options: opt
      ? { expiry: opt.expiry, daysToExpiry: opt.daysToExpiry, label: opt.bias.label, score: opt.bias.score, pcr: opt.pcr, maxPain: opt.maxPain, resistance: opt.resistance && opt.resistance.strike, support: opt.support && opt.support.strike, atmIv: opt.atmIv, dayMove: opt.expectedMove && opt.expectedMove.day, toExpiry: opt.expectedMove && opt.expectedMove.toExpiry }
      : null,
    dayRangePct: r2(dr.pct),
    costPct,
    reason: record ? null : "Too few past sessions of 5-minute bars to measure this stock's intraday habits and the plan's record (it needs the Zerodha connection); the plan below rests on the daily chart only.",
    rule: "Built from completed daily bars and past 5-minute bars only. The lean is the Next-Session Outlook's; the plan's levels come from the previous session's high, low and pivots and a normal day's range; the odds, habits and record are counts over this stock's own past sessions. Strength blends the outlook's agreement with the record (it is not a probability). Nothing here is advice or a promise of profit.",
  };
}

module.exports = { buildIntradayPlan, plansFor, play, orbPlan, nextWeekday, stats, reliable, luck, besides, firstBreak };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./service").MarketService>} MarketService */
/** @typedef {import("../types/market").DayBar} DayBar */
/** @typedef {{ side?: string, entry: number, stop: number, targets: number[], riskPerShare: number, riskPct?: number, rewardToRisk?: number, ok?: boolean, why?: string | null, until?: string, untilMin: number }} Plan */
/** @typedef {NonNullable<ReturnType<typeof stats>>} StatsOut */
/** @typedef {{ idx: number, fill: number, exit: number | null, how: string, r: number, at: string, side?: string, d?: string }} Shape */
/** @typedef {{ trades: number, wins?: number, losses?: number, winRate?: number, avgR?: number | null, totalR?: number | null, profitFactor?: number | null, t?: number | null, targetPct?: number, stopPct?: number, timePct?: number, chance?: BesidesOut | null, randomR?: number | null, verdict?: string, long?: StatsOut, short?: StatsOut }} Shape2 */
/** @typedef {NonNullable<ReturnType<typeof besides>>} BesidesOut */
/** @typedef {NonNullable<ReturnType<typeof away>>} AwayOut */
/** @typedef {{ bars: DayBar[], start: number, at: number, dayR: number, bucket: string | null, long: Long, short: Long, orbLong: Long, orbShort: Long, orH: number, orL: number }} KeptRow */
/** @typedef {{ entry: number, stop: number, t1: number, untilMin: number }} Long */
/** @typedef {{ available: boolean, expiry: string, daysToExpiry: number, spot: number, future: Future, basis: number, lot: number, atm: number, pcr: number, pcrVol: number, maxPain: number, callWalls: { strike: number, oi: number, oiChange: number }[], putWalls: { strike: number, oi: number, oiChange: number }[], resistance: { strike: number, oi: number, oiChange: number }, support: { strike: number, oi: number, oiChange: number }, nearResistance: boolean, nearSupport: boolean, straddle: number | null, expectedMove: ExpectedMove, atmIv: number | null, skew: number | null, freshWriting: { ce: number, pe: number }, oiChangeSince: null, bias: Bias, rows: Row[], rule: string }} Options */
/** @typedef {{ last: number, changePct: number, oi: number, oiChange: number, buildup: string }} Future */
/** @typedef {{ toExpiry: null, low: number | null, high: number | null, day: null }} ExpectedMove */
/** @typedef {{ score: number, label: string, votes: Vote[], cautions: string[] }} Bias */
/** @typedef {{ id: string, label: string, weight: number, vote: number, why: string }} Vote */
/** @typedef {{ strike: number, ce: Ce, pe: Ce, atm: boolean }} Row */
/** @typedef {{ last: number | null, change: number | null, oi: number, oiChange: number, volume: number, iv: number | null, delta: number | null, buildup: string | null }} Ce */
/** @typedef {{ gapPct: number, label?: string, basis?: string, score: number, word: string, firm: boolean, headline: string, agreement?: number | null }} MarketCue */
/** @typedef {{ daily: DayBar[], forming?: boolean, bars5?: DayBar[], outlook?: ReturnType<typeof buildOutlook> | null, nifty?: DayBar[] | null, gift?: { available: boolean, last: number, changePct: number } | null, marketOpen?: boolean, costPct?: number, options?: Options | null, marketCue?: MarketCue | null, news?: { mentions: number, sentiment: number, tone?: string, high?: number, items?: { title?: string, source?: string, at?: string }[] } | null, openHint?: { gapPct: number, halfPct: number } | null }} BuildIntradayPlanArgs */
/** @typedef {{ long: number[], short: number[], first: number[], orb: number[], broke: number, held: number }} Out */
/** @typedef {{ up: { ch: number, fromOpen: number }[], down: { ch: number, fromOpen: number }[], flat: { ch: number, fromOpen: number }[] }} Cal */
/** @typedef {{ sessions: number, closedUpPct?: number, aboveOpenPct?: number, avgPct?: number | null }} Odd */
/** @typedef {{ ranges: number[], orPct: number[], up: number, down: number, none: number, held: number, broke: number, runs: number[], firstHour: number, trend: number, vwapSame: number, vwapN: number, gaps: number, filled: number, drive: number, highT: { open: number, mid: number, late: number }, lowT: { open: number, mid: number, late: number } }} Shape3 */
/** @typedef {{ available: boolean, asOf?: string, nextSession?: string, last?: number, decision?: Decision, lean?: Lean, odds?: Odds, open?: Open, range?: RangeT, plans?: { long: Plan, short: Plan, orb: { rule: string, typicalRangePct: number | null } }, pivots?: Pivots, ladder?: LadderRow[], habits?: Habits | null, record?: RecordT | null, news?: { mentions: number, sentiment: number, tone?: string, high?: number, items: { title?: string, source?: string, at?: string }[] } | null, market?: { headline: string, gapPct: number, word: string, firm: boolean, score: number, label?: string, basis?: string } | null, options?: Options2 | null, dayRangePct?: number, costPct?: number, reason: string | null, rule?: string }} BuildIntradayPlanResult */
/** @typedef {{ kind: string, why: string, headline: string, proven: boolean, strength: number | null, for: string[], against: string[], checklist: string[] }} Decision */
/** @typedef {{ call: string, score: number, agreement: number | null, headline: string | null, chartScore: number | null | undefined, chartBucket: string, split: boolean }} Lean */
/** @typedef {{ now: string, up?: Odd, down?: Odd, flat?: Odd, any?: { sessions: number, closedUpPct: number } }} Odds */
/** @typedef {{ expected: number | null, low: number | null, high: number | null, gapPct: number, beta: number | null, cue: number | null, known: boolean, basis: string }} Open */
/** @typedef {{ low: number | null, high: number | null, wideLow: number | null, wideHigh: number | null, typicalPct: number | null, basis: string }} RangeT */
/** @typedef {{ p: number | null, r1: number | null, r2: number | null, s1: number | null, s2: number | null }} Pivots */
/** @typedef {{ label: string, price: number, kind: string, away: number }} LadderRow */
/** @typedef {{ sessions: number, from: string, to: string, rangePct: { median: number | null, low: number | null, high: number | null }, openingRange: OpeningRange, firstHourExtremePct: number | null, highTime: { openPct: number | null, midPct: number | null, latePct: number | null }, lowTime: { openPct: number | null, midPct: number | null, latePct: number | null }, trendDayPct: number | null, vwapHoldPct: number | null, gapFillPct: number | null, gaps: number, openDrivePct: number | null }} Habits */
/** @typedef {{ medianPct: number | null, upPct: number | null, downPct: number | null, nonePct: number | null, heldPct: number | null, held: number, broke: number, chance: BesidesOut | null, avgRun: number | null, note: string }} OpeningRange */
/** @typedef {{ sessions: number, costPct: number, lean: Shape2, both: Shape2, orb: StatsOut, recent: RecentRow[], recentPolicy: string, rule: string }} RecordT */
/** @typedef {{ date?: string, side?: string, at: string, entry: number, exit: number | null, r: number, how: string }} RecentRow */
/** @typedef {{ expiry: string, daysToExpiry: number, label: string, score: number, pcr: number, maxPain: number, resistance: number, support: number, atmIv: number | null, dayMove: null, toExpiry: null }} Options2 */
