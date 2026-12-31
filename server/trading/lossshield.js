"use strict";
// The Loss Shield (27 Dec 2026) — docs/architecture/38-live-motion-and-loss-shield.md.
//
// WHY: the desk already had every protection a trading desk uses, but none of them was in force on a real order unless the
// owner had switched it on: the risk guard ships switched off, the Risk Guardian ships in Paper (it says what it would have
// refused and lets the order through), and the daily goal only reminds. The owner asked for protection "in actual trade as
// well", by popup and confirmation, never by an order sent on its own.
//
// WHAT IT DOES — two halves, and neither ever sends an order by itself:
//   · BEFORE A TRADE (this file, asked by TradingService): a NEW position, or an addition to one, is refused when it breaks a
//     limit below. Anything that closes or reduces a position always goes through.
//   · DURING A TRADE (exitguard.js, proposals of kind "protect"): when a position's loss reaches a limit, when the price
//     reaches the stop named with the entry, or when the desk's own exit reading says "exit now" on a losing position, the
//     owner gets the Exit Guard's popup with the closing order already set. One press sends ONE limit order at the best
//     price in the order book. Without the press nothing is sent.
//
// The limits (0 switches one off; while a day is locked they can be tightened but not loosened):
//   dayLossPct      today's loss, % of capital  → no new position until tomorrow
//   weekLossPct     this week's loss, % of capital → no new position until Monday
//   tradeLossPct    the most one order may lose at its stop, % of capital (and never more than what is left of the day's limit)
//   assumedStopPct  an entry that names no stop is measured as if its stop were this far from the price
//   noAddToLoser    no adding to a position that is losing (averaging down)
//   streak, coolMin after this many losing trades in a row today: no new position for coolMin minutes
//   countOpen       (28 Dec 2026) the day's room is what is left AFTER what the open positions and waiting entries can still lose
//                   at their stops; without it, three trades at once could each use the whole of it
//   afterCharges    (28 Dec 2026) the day's and the week's loss are counted after the charges of the orders already done
//   tradesPerDay    (28 Dec 2026) this many new intraday (MIS) positions in a day, then no more until tomorrow
//   costPct         (28 Dec 2026) an intraday share entry whose charges are this share of what it risks at its stop is refused: a
//                   year of real history showed charges taking 0.4 of the risk of every trade with a close stop
//   sectorMax       (30 Dec 2026) this many open intraday positions the same way in one sector (market/sectors.js), then no more:
//                   five longs in five banks are one bet, whatever the number of positions says
//   sectorLossPct   (30 Dec 2026) the most the positions one way in one sector may lose together at their stops, % of capital
//   corrMax         (30 Dec 2026) no third position the same way in a stock whose daily returns move with one already open by this
//                   much or more (correlation of the last 60 sessions): it catches what the sector table does not
//   circuitPct      no short this close under the upper circuit, no long this close above the lower one
//
// PURE ARITHMETIC: nothing here can reach Zerodha, a record or a clock. The trading service supplies the numbers.

const IST = 5.5 * 3600 * 1000;
const DAY = 24 * 3600 * 1000;
const { num, round2: r2 } = require("../figures");
const istDay = (/** @type {number} */ ms) => new Date(ms + IST).toISOString().slice(0, 10);
/** The Monday (IST) of the week `ms` falls in, as YYYY-MM-DD. */
function weekStart(/** @type {number} */ ms) {
  const d = new Date(ms + IST);
  return new Date(ms + IST - ((d.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
}
const rs = (/** @type {number} */ x) => `₹${Math.round(x).toLocaleString("en-IN")}`;
const clock = (/** @type {number} */ ms) => new Date(ms).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" }).toUpperCase();

const MIN_STOP_PCT = 0.1; // the least distance a named stop is measured at, in percent of the price
/** @type {Record<string, boolean | number>} */ const DEFAULTS = {
  enabled: true,
  capital: 0, // rupees the limits are measured against; 0 = the morning's available margin (opening balance + collateral)
  dayLossPct: 2,
  weekLossPct: 5,
  tradeLossPct: 1,
  assumedStopPct: 2,
  noAddToLoser: true,
  countOpen: true,
  afterCharges: true,
  streak: 3,
  coolMin: 30,
  circuitPct: 2,
  tradesPerDay: 3,
  costPct: 25,
  sectorMax: 2,
  sectorLossPct: 1.5, // two trades of one sector at their full 1% each would be the whole of the day's limit
  corrMax: 0.7,
  exits: true, // the closing popups during a trade (the Exit Guard sends them; an order goes only on the owner's press)
};
/** @type {Record<string, number[]>} */ const RANGE = { capital: [0, 1e9], dayLossPct: [0, 10], weekLossPct: [0, 25], tradeLossPct: [0, 5], assumedStopPct: [0.25, 10], streak: [0, 10], coolMin: [5, 240], circuitPct: [0, 10], tradesPerDay: [0, 50], costPct: [0, 100], sectorMax: [0, 20], sectorLossPct: [0, 10], corrMax: [0, 0.95] };
const WHOLE = new Set(["capital", "streak", "coolMin", "tradesPerDay", "sectorMax"]);
const ALIKE_FROM = 2; // corrMax speaks from the third position the same way: two that move together are still two

/** Settings as they may be saved: unknown keys dropped, every figure inside its limits. */
function clean(/** @type {Input} */ input, /** @type {Input} */ base = DEFAULTS) {
  /** @type {Partial<NonNullable<typeof input>>} */ const c = input || {};
  const out = { ...DEFAULTS, ...base };
  for (const k of Object.keys(RANGE)) {
    if (c[k] === "" || c[k] === null || c[k] === undefined) continue;
    const v = Number(c[k]);
    if (!Number.isFinite(v)) continue;
    const x = Math.min(RANGE[k][1], Math.max(RANGE[k][0], v));
    out[k] = WHOLE.has(k) ? Math.round(x) : r2(x);
  }
  for (const k of ["enabled", "noAddToLoser", "countOpen", "afterCharges", "exits"]) if (typeof c[k] === "boolean") out[k] = c[k];
  return out;
}

/** Would `next` loosen any protection of `cur`? (0 means "off": the loosest of all.) */
function loosens(/** @type {CleanOut} */ cur, /** @type {CleanOut} */ next) {
  if (cur.enabled && !next.enabled) return true;
  if (cur.exits && !next.exits) return true;
  if (cur.noAddToLoser && !next.noAddToLoser) return true;
  if (cur.countOpen && !next.countOpen) return true;
  if (cur.afterCharges && !next.afterCharges) return true;
  const wider = (/** @type {number} */ a, /** @type {number} */ b) => a > 0 && (b === 0 || b > a); // a limit that grew, or was switched off
  if (wider(cur.dayLossPct, next.dayLossPct) || wider(cur.weekLossPct, next.weekLossPct) || wider(cur.tradeLossPct, next.tradeLossPct) || wider(cur.streak, next.streak) || wider(cur.tradesPerDay, next.tradesPerDay) || wider(cur.costPct, next.costPct)) return true;
  if (wider(cur.sectorMax, next.sectorMax) || wider(cur.sectorLossPct, next.sectorLossPct) || wider(cur.corrMax, next.corrMax)) return true;
  if (cur.circuitPct > 0 && next.circuitPct < cur.circuitPct) return true;
  if (next.assumedStopPct < cur.assumedStopPct) return true; // a closer assumed stop lets a larger order through
  if (next.coolMin < cur.coolMin) return true;
  // the limits are a share of the capital: only a smaller fixed figure is certainly tighter (the morning's margin is not known here)
  if (next.capital !== cur.capital && !(cur.capital > 0 && next.capital > 0 && next.capital < cur.capital)) return true;
  return false;
}

/**
 * A stored lock that still holds: a day's lock for its IST day, a week's lock until that week ends.
 * @param {Lock | null | undefined} lock
 * @param {number} now
 */
function lockLive(lock, now) {
  if (!lock) return null;
  if (lock.kind === "week") return lock.week === weekStart(now) ? lock : null;
  return lock.day === istDay(now) ? lock : null;
}

const netOf = (/** @type {Trip2} */ t) => (num(t.net) ? t.net : num(t.pnl) ? t.pnl : 0);

/**
 * The run of losing trades that ends with today's last closed trade.
 * @param trips  closed round trips (any day; only today's count), each { exitAt, net | pnl }
 * Returns { count, need, lastAt, coolUntil, cooling }
 */
function streakOf(/** @type {Trip[]} */ trips, /** @type {number} */ now, /** @type {CleanOut} */ cfg = DEFAULTS) {
  const today = istDay(now);
  const mine = (trips || []).filter((t) => t && num(t.exitAt) && istDay(t.exitAt) === today).sort((a, b) => a.exitAt - b.exitAt);
  let count = 0;
  for (let i = mine.length - 1; i >= 0 && netOf(mine[i]) < 0; i -= 1) count += 1;
  const lastAt = count ? mine[mine.length - 1].exitAt : null;
  const coolUntil = cfg.streak > 0 && count >= cfg.streak ? lastAt + cfg.coolMin * 60000 : null;
  return { count, need: cfg.streak, lastAt, coolUntil, cooling: Boolean(coolUntil && coolUntil > now) };
}

/**
 * Where the account stands against the shield right now.
 * @param a - { cfg, capital, dayPnl, weekPnl (today included; null when unknown), trips (closed, this week), openNow (open intraday positions), now, lock }
 * Returns { enabled, capital, day{limit,loss,left}, week{limit,loss,left}, trade{cap}, streak, lock, breach, locked }
 */
function standing(/** @type {{ cfg: CleanOut, capital: number | null, dayPnl?: number, weekPnl?: number | null, trips?: Trip2[], openNow?: number, now: number, lock?: Lock | null }} */ { cfg, capital, dayPnl = 0, weekPnl = null, trips = [], openNow = 0, now, lock = null }) {
  const cap = num(capital) && capital > 0 ? capital : null;
  const lim = (/** @type {number} */ pct) => (cap && pct > 0 ? r2((cap * pct) / 100) : null);
  const dayLimit = lim(cfg.dayLossPct);
  const weekLimit = lim(cfg.weekLossPct);
  const dayLoss = r2(Math.max(0, -(num(dayPnl) ? dayPnl : 0)));
  const weekLoss = num(weekPnl) ? r2(Math.max(0, -weekPnl)) : null;
  let breach = null;
  if (cfg.enabled && dayLimit && dayLoss >= dayLimit) breach = { kind: "day", reason: `Today's loss (${rs(dayLoss)}) reached your limit for one day: ${rs(dayLimit)}, ${cfg.dayLossPct}% of ${rs(cap)}.` };
  else if (cfg.enabled && weekLimit && weekLoss !== null && weekLoss >= weekLimit) breach = { kind: "week", reason: `This week's loss (${rs(weekLoss)}) reached your limit for one week: ${rs(weekLimit)}, ${cfg.weekLossPct}% of ${rs(cap)}.` };
  const live = lockLive(lock, now);
  const today = istDay(now);
  const taken = (trips || []).filter((t) => t && num(t.entryAt) && num(t.exitAt) && t.product !== "CNC" && istDay(t.entryAt) === today).length + (num(openNow) ? openNow : 0);
  return {
    enabled: Boolean(cfg.enabled),
    capital: cap,
    day: { limit: dayLimit, loss: dayLoss, left: dayLimit ? r2(Math.max(0, dayLimit - dayLoss)) : null, pnl: num(dayPnl) ? r2(dayPnl) : 0 },
    week: { limit: weekLimit, loss: weekLoss, left: weekLimit && weekLoss !== null ? r2(Math.max(0, weekLimit - weekLoss)) : null, pnl: num(weekPnl) ? r2(weekPnl) : null },
    trade: { cap: lim(cfg.tradeLossPct) },
    sector: { cap: lim(cfg.sectorLossPct) },
    streak: streakOf(trips, now, cfg),
    trades: { count: taken, limit: cfg.tradesPerDay, full: cfg.tradesPerDay > 0 && taken >= cfg.tradesPerDay },
    lock: live,
    breach,
    locked: Boolean(cfg.enabled && (live || breach)),
  };
}

/**
 * May this order go out? Only an order that ADDS risk is ever refused.
 * @param a - {
 *   cfg, st: standing(...), now,
 *   order: { side: "BUY"|"SELL", quantity, price (its own, or the server's reading), stop (named with the entry, or null), exchange, symbol },
 *   reduces: true when it closes or reduces what is held,
 *   position: the open position in this symbol and product, or null: { quantity, average, last },
 *   quote: { last, upperCircuit, lowerCircuit } or null,
 *   open: { loss, none, waiting, legs } what the open positions and waiting entries can still lose at their stops, the intraday
 *         entries (exchange:symbol:product) not filled yet, and each of them on its own: { key, symbol, side, loss }; or null,
 *   sectorOf: (symbol) → the sector, or "Other" when the table does not know the stock,
 *   alike: { symbol: correlation of its daily returns with this stock's } for the open legs, where it could be read,
 *   charges: rupees for the round trip of an intraday share order out at its named stop, or null (not measured),
 * }
 * Returns { ok, code, message, checks: [{ id, ok, text }], risk: { loss, distance, named, allowed, maxQty } | null }
 */
function judge(/** @type {JudgeArgs} */ { cfg, st, order, reduces = false, position = null, quote = null, open = null, charges = null, sectorOf = null, alike = null }) {
  /** @type {{ id: string, ok: boolean, text: string }[]} */ const checks = [];
  const done = (/** @type {boolean} */ ok, /** @type {string} */ code = "", /** @type {string} */ message = "", /** @type {Risk | null} */ risk = null) => ({ ok, code, message, checks, risk });
  if (!cfg.enabled) return done(true);
  if (reduces) {
    checks.push({ id: "reduces", ok: true, text: "It closes or reduces what you hold: the Loss Shield never blocks a way out." });
    return done(true);
  }
  const no = (/** @type {string} */ id, /** @type {string} */ code, /** @type {string} */ text, /** @type {Risk | null} */ risk = null) => {
    checks.push({ id, ok: false, text });
    return done(false, code, `Loss Shield: ${text}`, risk);
  };
  const yes = (/** @type {string} */ id, /** @type {string} */ text) => checks.push({ id, ok: true, text });
  const buy = order.side === "BUY";
  const sym = order.symbol || "This stock";

  /* 1 · the day and the week */
  const b = st.lock || st.breach;
  if (b) return no(b.kind === "week" ? "week" : "day", b.kind === "week" ? "shield_week" : "shield_day", `${b.reason} No new position ${b.kind === "week" ? "until Monday" : "until tomorrow"}. Closing what you hold is always allowed.`);
  if (st.day.limit) yes("day", `Today: ${rs(st.day.loss)} lost of your ${rs(st.day.limit)} limit for one day.`);

  /* 2 · a run of losses */
  if (st.streak.cooling) return no("streak", "shield_cool", `${st.streak.count} losing trades in a row today. No new position until ${clock(st.streak.coolUntil)}, ${cfg.coolMin} minutes after the last one: the trade taken straight after a run of losses is the one most often taken to win it back.`);

  /* 2b · enough trades for one day */
  const opensNew = !(position && num(position.quantity) && position.quantity !== 0 && (position.quantity > 0) === buy);
  if (cfg.tradesPerDay > 0 && order.product === "MIS" && opensNew && st.trades) {
    const key = `${order.exchange}:${order.symbol}:${order.product}`;
    const waiting = ((open && open.waiting) || []).filter((k) => k !== key).length;
    const n = st.trades.count + waiting;
    if (n >= cfg.tradesPerDay) return no("trades", "shield_trades", `${n} intraday trade${n === 1 ? "" : "s"} today${waiting ? ` (${waiting} still waiting to fill)` : ""}, and your limit is ${cfg.tradesPerDay}. No new intraday position until tomorrow: every trade pays its charges whether it wins or not. Closing what you hold is always allowed.`);
    yes("trades", `Trade ${n + 1} of the ${cfg.tradesPerDay} you allow in a day.`);
  }

  /* 2c · the same bet again: the positions already open the same way, this stock's own left out (an addition is not a new position) */
  const mineKey = `${order.exchange}:${order.symbol}:${order.product}`;
  const same = order.product !== "CNC" ? ((open && open.legs) || []).filter((l) => l.side === order.side) : [];
  const others = same.filter((l) => l.key !== mineKey);
  const way = buy ? "long" : "short";
  const sector = typeof sectorOf === "function" ? sectorOf(order.symbol) : "Other";
  const mates = sector && sector !== "Other" ? others.filter((l) => sectorOf(l.symbol) === sector) : [];
  const adds = same.length > others.length;
  if (cfg.sectorMax > 0 && !adds && mates.length >= cfg.sectorMax)
    return no("sector", "shield_sector", `you are already ${way} in ${mates.length} ${sector} ${mates.length === 1 ? "stock" : "stocks"} (${mates.map((l) => l.symbol).join(", ")}), and your limit is ${cfg.sectorMax}. Stocks of one sector mostly move together, so another ${way} there makes the same bet larger; it is not a new one. Take one in another sector, or close one of these first.`);
  if (cfg.corrMax > 0 && !adds && others.length >= ALIKE_FROM && alike) {
    const twin = others.map((l) => ({ symbol: l.symbol, c: alike[l.symbol] })).filter((x) => num(x.c)).sort((a, b) => b.c - a.c)[0];
    if (twin && twin.c >= cfg.corrMax)
      return no("alike", "shield_alike", `you already have ${others.length} positions ${way}, and ${sym} moves with ${twin.symbol}, one of them: their daily moves over 60 sessions match by ${twin.c.toFixed(2)} (1 is always together; your limit is ${cfg.corrMax}). A third ${way} that moves with one you hold makes that bet larger. Take one that moves on its own, or close ${twin.symbol} first.`);
  }
  if (!adds && mates.length) yes("sector", `Your ${way} number ${mates.length + 1} in ${sector}${cfg.sectorMax > 0 ? `, of the ${cfg.sectorMax} you allow` : ""}.`);
  if (!adds && cfg.corrMax > 0 && others.length >= ALIKE_FROM) yes("alike", alike && others.some((l) => num(alike[l.symbol])) ? "It does not move closely with a position you already have this way." : "Its daily prices could not be read just now, so how closely it moves with your open positions is not checked.");

  /* 3 · adding to a loser */
  if (cfg.noAddToLoser && position && num(position.quantity) && position.quantity !== 0 && (position.quantity > 0) === buy && num(position.average) && position.average > 0 && num(position.last) && position.last > 0) {
    const against = position.quantity > 0 ? position.average - position.last : position.last - position.average;
    if (against > position.average * 0.001) return no("add", "shield_add", `your ${position.quantity > 0 ? "long" : "short"} in ${sym} is losing (${rs(Math.abs(against * position.quantity))} down at ₹${r2(position.last)}, average ₹${r2(position.average)}). Adding to a losing position is how a small loss becomes a heavy one. Close it, or wait until the price is back at your average.`);
    yes("add", "The position you are adding to is not losing.");
  }

  /* 4 · a circuit that could lock the position in */
  const cash = order.exchange === "NSE" || order.exchange === "BSE";
  if (cash && cfg.circuitPct > 0 && quote && num(quote.last) && quote.last > 0) {
    const up = num(quote.upperCircuit) && quote.upperCircuit > 0 ? ((quote.upperCircuit - quote.last) / quote.last) * 100 : null;
    const down = num(quote.lowerCircuit) && quote.lowerCircuit > 0 ? ((quote.last - quote.lowerCircuit) / quote.last) * 100 : null;
    if (!buy && up !== null && up < cfg.circuitPct) return no("circuit", "shield_circuit", `${sym} is ${r2(Math.max(0, up))}% under its upper circuit (₹${quote.upperCircuit}). A short there can be locked in: at the circuit nobody sells, so it cannot be bought back, and a short that is not closed goes to the exchange's auction.`);
    if (buy && down !== null && down < cfg.circuitPct) return no("circuit", "shield_circuit", `${sym} is ${r2(Math.max(0, down))}% above its lower circuit (₹${quote.lowerCircuit}). A long there can be locked in: at the circuit nobody buys, so it cannot be sold.`);
    if (up !== null || down !== null) yes("circuit", "Not close to a circuit limit that could lock the position in.");
  }

  /* 5 · what the order can lose at its stop */
  const px = num(order.price) && order.price > 0 ? order.price : quote && num(quote.last) && quote.last > 0 ? quote.last : null;
  const right = px && num(order.stop) && order.stop > 0 && (buy ? order.stop < px : order.stop > px);
  if (cfg.costPct > 0 && right && num(charges) && charges > 0 && order.quantity > 0) {
    const share = (charges / (Math.abs(px - order.stop) * order.quantity)) * 100;
    if (share >= cfg.costPct) {
      const need = charges / order.quantity / (cfg.costPct / 100);
      return no("cost", "shield_cost", `the charges (about ${rs(charges)}) are ${Math.round(share)}% of what this trade risks at its stop of ₹${r2(order.stop)}, above your limit of ${cfg.costPct}%. A trade like that has to win far more often than not only to pay its costs. A stop more than ₹${r2(need)} (${r2((need / px) * 100)}%) from the price would fit; if that is too far for this idea, it is a trade to leave alone.`);
    }
    yes("cost", `Its charges are ${Math.round(share)}% of what it risks.`);
  }
  const held = open && num(open.loss) && open.loss > 0 && num(st.day.left) ? open.loss : 0;
  const room = num(st.day.left) ? Math.max(0, st.day.left - held) : null;
  // the room left in its sector, the same way, once another stock of it is open: what those, and what is already held of this one, can
  // lose at their stops (one stock on its own is held by the trade's and the day's limits)
  const secHeld = mates.length ? r2(same.filter((l) => sectorOf(l.symbol) === sector).reduce((a, l) => a + (num(l.loss) ? l.loss : 0), 0)) : 0;
  const secRoom = secHeld > 0 && st.sector && num(st.sector.cap) ? Math.max(0, st.sector.cap - secHeld) : null;
  const caps = [st.trade.cap, room, secRoom].filter((x) => num(x));
  if (!px || !caps.length) {
    yes("loss", !px ? "No price to measure the loss at the stop against." : st.capital ? "No limit is set for one trade." : "Your capital could not be read from Zerodha yet, so the loss at the stop is not measured.");
    return done(true);
  }
  const allowed = Math.min(...caps);
  const which =
    num(secRoom) && secRoom <= allowed
      ? `what is left of your limit for ${sector} stocks, all ${way} (${rs(st.sector.cap)}, ${cfg.sectorLossPct}% of capital; those you have can still lose ${rs(secHeld)})`
      : num(st.trade.cap) && st.trade.cap <= allowed
      ? `your limit for one trade (${cfg.tradeLossPct}% of capital)`
      : held
      ? `what is left of today's limit once your open positions reach their stops (they can still lose ${rs(held)}${open.none && open.none.length ? `; ${open.none.join(", ")} ${open.none.length === 1 ? "has" : "have"} no stop, so ${cfg.assumedStopPct}% is assumed` : ""})`
      : "what is left of today's limit";
  const named = num(order.stop) && order.stop > 0 && (buy ? order.stop < px : order.stop > px);
  // a named stop nearer than 0.1% of the price is measured as 0.1%: one that close is inside the spread's own noise and
  // is easily jumped, and without this floor a stop a tick away would let any size through
  const floor = px * (MIN_STOP_PCT / 100);
  const tight = named && Math.abs(px - order.stop) < floor;
  const distance = named ? Math.max(Math.abs(px - order.stop), floor) : (px * cfg.assumedStopPct) / 100;
  const loss = r2(distance * order.quantity);
  const maxQty = Math.max(0, Math.floor((allowed + 1e-6) / distance));
  const risk = { loss, distance: r2(distance), named, allowed: r2(allowed), maxQty };
  if (loss > allowed + 0.5) {
    const fit = maxQty >= 1 ? `${maxQty.toLocaleString("en-IN")} or fewer would fit` : "no size fits just now";
    return no(
      "loss",
      "shield_loss",
      named
        ? `at your stop of ₹${r2(order.stop)}${tight ? ` (nearer than ${MIN_STOP_PCT}% of the price, so measured ${MIN_STOP_PCT}% away)` : ""} this order would lose about ${rs(loss)}, above ${which}: ${rs(allowed)}. ${fit.charAt(0).toUpperCase() + fit.slice(1)}.`
        : `no stop is named, so the loss is measured ${cfg.assumedStopPct}% from the price: about ${rs(loss)}, above ${which}: ${rs(allowed)}. Name your stop in the exit plan (a closer stop allows a larger order), or lower the quantity: ${fit}.`,
      risk
    );
  }
  yes("loss", named ? `At your stop${tight ? ` (measured ${MIN_STOP_PCT}% away: it is nearer than that)` : ""} it would lose about ${rs(loss)} of the ${rs(allowed)} allowed.` : `No stop named: measured ${cfg.assumedStopPct}% from the price it would lose about ${rs(loss)} of the ${rs(allowed)} allowed.`);
  return done(true, "", "", risk);
}

/**
 * 31 Dec 2026: the account could not be read, so nothing can be measured against the limits. Until now such an order went through
 * unjudged, which is the one moment the shield is needed most (a broker that answers badly on a fast day). A new position is refused
 * instead; a way out never comes here (see judge: reduces).
 */
function unread(/** @type {string} */ what) {
  const text = `${what} So this order cannot be measured against your limits, and no new position is opened until it can. An order that closes what you hold still goes. Try again in a moment.`;
  return { ok: false, code: "shield_unread", message: `Loss Shield: ${text}`, checks: [{ id: "unread", ok: false, text }], risk: null };
}

/** Does any limit that is switched on need the capital? */
const needsCapital = (/** @type {CleanOut} */ cfg) => cfg.dayLossPct > 0 || cfg.weekLossPct > 0 || cfg.tradeLossPct > 0 || cfg.sectorLossPct > 0;

module.exports = { DEFAULTS, RANGE, MIN_STOP_PCT, ALIKE_FROM, clean, loosens, lockLive, streakOf, standing, judge, unread, needsCapital, istDay, weekStart };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./journal").ChargePartsOut} ChargePartsOut */
/** @typedef {import("./journal").PricedParts} PricedParts */
/** @typedef {import("./journal").Trip} Trip2 */
/** @typedef {import("./service").AlikeOut} AlikeOut */
/** @typedef {import("./service").OpenRiskOut} OpenRiskOut */
/** @typedef {import("./service").ShieldStatusOut} ShieldStatusOut */
/** @typedef {NonNullable<ReturnType<typeof clean>>} CleanOut */
/** @typedef {{ enabled?: boolean, capital?: number, dayLossPct: number, weekLossPct: number, tradeLossPct: number, assumedStopPct: number, noAddToLoser?: boolean, countOpen?: boolean, afterCharges?: boolean, streak: number, coolMin: number, circuitPct: number, tradesPerDay: number, costPct: number, sectorMax: number, sectorLossPct: number, corrMax: number, exits?: boolean }} Input */
/** @typedef {{ kind?: string, day?: string, reason?: string, week?: string, at?: string | number, net?: number, level?: number }} Lock */
/** @typedef {{ key?: string, symbol?: string, exchange?: string, side?: string, qty?: number, maxQty?: number, entryAvg?: number, exitAvg?: number, entryAt?: number, exitAt: number, turnoverBuy?: number, turnoverSell?: number, pnl?: number, open?: boolean, fills?: number, product?: string, intraday?: boolean, sources?: string[], orderBrokerage?: number, orderShares?: ((string | number)[])[], orders?: number, holdMin?: number, charges?: number, chargesEst?: number, chargesPub?: number, partsEst?: ChargePartsOut, brokerage?: number, parts?: PricedParts, net: number, tags?: null, exc?: null }} Trip */
/** @typedef {{ side: string, quantity: number, exchange: string, symbol: string, product: string, price: number | null, stop: number | null }} Order */
/** @typedef {{ token: number, last: number, prevClose: number, change: number, changePct: number, open: number, high: number, low: number, volume: number, avgPrice: number, buyQty: number, sellQty: number, upperCircuit: number, lowerCircuit: number, time: string, oi: number | null, oiHigh: null, oiLow: null, depth: { b: number[][], a: number[][] }, asOf: string }} Quote */
/** @typedef {{ cfg: CleanOut, st: ShieldStatusOut | null, order: Order, reduces?: boolean, position?: { quantity: number, average: number, last: number } | null, quote?: Quote | null, open?: OpenRiskOut | null, charges?: number | null, sectorOf?: ((symbol: string) => string) | null, alike?: AlikeOut | null }} JudgeArgs */
/** @typedef {{ loss: number, distance: number, named: boolean, allowed: number, maxQty: number }} Risk */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof standing>>["breach"]>} StandingBreach */
