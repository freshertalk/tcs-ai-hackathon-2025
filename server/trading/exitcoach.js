"use strict";
// The exit coach: for a position that is open now, when is it best to leave?
//
// One look (`coach`) reads everything the desk already knows about the stock at this moment and
// answers with one of four words — HOLD, TIGHTEN, BOOK PART, EXIT NOW — an exit pressure from 0 to
// 100, the price to exit at, the stop to keep, the next target, and the reasons on both sides:
//
//   the position   the gain or loss, the best gain so far and how much of it has been given back
//                  (the habit this desk guards against), the time in the trade and to the 3:15 PM
//                  square-off
//   the tape       the last minutes' direction, a break of the last five minutes' low (or high),
//                  lower highs, RSI rolling over, VWAP lost or held, a volume climax with rejection
//   the book       the order-flow engine's reading (market/flow.js): who is pressing in the five
//                  best bids and offers, where the last minute's trades hit, its 30-second lean, a
//                  wall of orders ahead
//   the levels     the next support or resistance on the desk's ladder
//   the forecast   the Live Pulse (the next 15–30 minutes), the market's tide, the NSE forecast from
//                  the world (GIFT Nifty, overseas markets), the news and posts about the stock, the
//                  desk's live call, and the day's goal
//
// It keeps its own protective stop: a first stop, moved to break-even once the trade has paid, then
// trailed behind the best price by a distance taken from the stock's own one-minute ranges. A stop
// that is hit is EXIT NOW whatever else says.
//
// Pure arithmetic: no AI, no network, no timer, no order. The same function replays a finished trade
// on its 1-minute bars (`replay`) to show when the coach would have said EXIT. A reading of the
// evidence — never a promise, and never an instruction that is carried out by itself.

const { squareOffAt, clockAt } = require("../market/session");
const { stopFill } = require("../market/since");
const { breakEvenPct } = require("./exitguard-rules");

const IST = 5.5 * 3600 * 1000;
const { stepOf, onStep } = require("../market/ticks"); // the step of the stock's price band (30 Dec 2026; it was 5 paise for every stock)
const { num, clamp, r2, r1, with2 } = require("../figures");
const rs = (/** @type {number} */ x) => (num(x) ? `₹${with2(Number(x))}` : "—");
const pc = (/** @type {number | null} */ x) => (num(x) ? `${x > 0 ? "+" : ""}${x.toFixed(2)}%` : "—");
const clock = (/** @type {number} */ ms) => new Date(ms + IST).toISOString().slice(11, 16);
// When the broker squares off intraday positions on that day (market/session.js): 3:12 PM in a stock with a closing auction
// (the F&O list) since 3 August 2026, 3:25 PM in the rest; before that the desk counted to 3:15 PM. `cas` = the stock has a
// closing auction; when that is not known it is assumed to (the earlier time: early is safe, late is the broker's market order).
const squareOffOf = (/** @type {number} */ ms, /** @type {boolean} */ cas = true) => squareOffAt(ms, { cas });

/** @type {Record<string, number>} */ const RANK = { hold: 0, tighten: 1, "book-part": 2, "exit-now": 3 };
/** @type {Record<string, string>} */ const WORD = { hold: "HOLD", tighten: "TIGHTEN", "book-part": "BOOK PART", "exit-now": "EXIT NOW" };

/** Wilder's RSI on closes. */
function rsi(/** @type {number[]} */ closes, /** @type {number} */ n = 14) {
  if (closes.length < n + 1) return null;
  let up = 0;
  let dn = 0;
  for (let i = 1; i <= n; i += 1) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) up += d;
    else dn -= d;
  }
  up /= n;
  dn /= n;
  for (let i = n + 1; i < closes.length; i += 1) {
    const d = closes[i] - closes[i - 1];
    up = (up * (n - 1) + Math.max(0, d)) / n;
    dn = (dn * (n - 1) + Math.max(0, -d)) / n;
  }
  return dn === 0 ? 100 : 100 - 100 / (1 + up / dn);
}

function vwapOf(/** @type {Bar[]} */ bars) {
  let pv = 0;
  let v = 0;
  for (const b of bars) {
    const vol = num(b.v) && b.v > 0 ? b.v : 1;
    pv += ((b.h + b.l + b.c) / 3) * vol;
    v += vol;
  }
  return v ? pv / v : null;
}

/** What the coach remembers about one position between two looks. */
function newMemory(/** @type {Pos} */ pos) {
  return { peak: pos.avg, peakAt: pos.entryAt, trough: pos.avg, troughAt: pos.entryAt, trail: null, state: "hold", stateAt: pos.entryAt, seeded: false };
}

/**
 * One look at one open position.
 * @param pos - { symbol, side: "long" | "short", qty, avg, entryAt (ms), product }
 * @param bars  today's 1-minute bars [{ t (ms), o, h, l, c, v }], oldest first, up to now
 * @param tick - { last, bid, ask, vwap } — the latest price (bid / ask when the book is streamed)
 * @param opts - { now, memory, flow, levels: [{ label, price }], pulse: { score, lean, window: { low, high } },
 *                tide: { score }, forecast: { score, word, firm }, news: { sentiment, high, title, at },
 *                goal: { state }, liveCall: { side, active }, costPct (default: this order's own charges), bar: { h, l } (a replay's bar) }
 * Returns { state, word, pressure, headline, exit, stop, target, reasons: { exit, hold }, parts, metrics, memory }
 */
function coach(/** @type {Pos} */ pos, /** @type {Bar[]} */ bars, /** @type {Tick} */ tick, /** @type {Opts} */ opts = {}) {
  const now = opts.now || Date.now();
  const s = pos.side === "short" ? -1 : 1;
  const e = pos.avg;
  const qty = Math.abs(pos.qty);
  /** @type {Memory} */ const mem = { ...(opts.memory || newMemory(pos)) };
  const onTick = (/** @type {number} */ x) => onStep(x, pos);
  const since = bars.filter((b) => b.t >= pos.entryAt - 60000 && b.t <= now);
  const last = tick && num(tick.last) ? tick.last : bars.length ? bars[bars.length - 1].c : e;
  const done = bars.filter((b) => b.t <= now - 60000 || opts.bar); // completed bars (in a replay every bar handed in is complete)
  const closes = done.map((b) => b.c);

  /* ---- the position: best and worst so far (rebuilt from the bars after a restart) */
  if (!mem.seeded) {
    for (const b of since) {
      // the minute of the entry: its high and low may have come BEFORE the entry, and were counted as a gain given back (a false
      // EXIT NOW seconds after buying a dip, found 28 Dec 2026). Only its close is certainly after it
      const whole = b.t >= pos.entryAt;
      const best = whole ? (s > 0 ? b.h : b.l) : b.c;
      const worst = whole ? (s > 0 ? b.l : b.h) : b.c;
      if (s * (best - mem.peak) > 0) Object.assign(mem, { peak: best, peakAt: b.t });
      if (s * (worst - mem.trough) < 0) Object.assign(mem, { trough: worst, troughAt: b.t });
    }
    // 30 Dec 2026: rebuilt only when there were bars to rebuild from. One failed read after a restart used to count as done, so the
    // best price since the entry, and the trailing stop that hangs from it, were lost for the rest of the trade.
    mem.seeded = bars.length > 0;
  }
  const hiNow = opts.bar ? (s > 0 ? opts.bar.h : opts.bar.l) : last;
  const loNow = opts.bar ? (s > 0 ? opts.bar.l : opts.bar.h) : last;
  // 31 Dec 2026: a replayed minute meets the stop that stood before it began. Its high raised the stop and its own low, which may have
  // come first, then "hit" it: the coach was flattered by ₹3.4 a trade on ₹1 lakh over coin-toss prices
  const known = opts.bar ? mem.peak : s * (hiNow - mem.peak) > 0 ? hiNow : mem.peak;
  if (s * (hiNow - mem.peak) > 0) Object.assign(mem, { peak: hiNow, peakAt: now });
  if (s * (loNow - mem.trough) < 0) Object.assign(mem, { trough: loNow, troughAt: now });
  const gainPct = (s * (last - e)) / e * 100;
  const peakPct = (s * (mem.peak - e)) / e * 100;
  const knownPct = (s * (known - e)) / e * 100;
  const troughPct = (s * (mem.trough - e)) / e * 100;
  const pnl = s * (last - e) * qty;
  const minutesIn = Math.max(0, Math.round((now - pos.entryAt) / 60000));
  const sqAt = opts.squareOffAt || squareOffOf(now, opts.cas !== false);
  const minsToSq = Math.round((sqAt - now) / 60000);
  const sqClock = clockAt(sqAt);
  const intraday = !pos.product || pos.product === "MIS";

  /* ---- the stock's own step: the trail distance from its one-minute ranges */
  const recent = done.slice(-20);
  const avgRange = recent.length ? recent.reduce((a, b) => a + (b.h - b.l), 0) / recent.length : e * 0.001;
  // with no bars at all the stock's step is not known: the widest one, so a guess never says EXIT NOW inside its ordinary noise
  const unit = bars.length ? clamp(avgRange * 2.5, e * 0.0025, e * 0.008) : e * 0.008;

  /* ---- the coach's own stop: first stop → break-even → trailing */
  const costPct = num(opts.costPct) ? opts.costPct : breakEvenPct(pos); // 28 Dec 2026: was a flat 0.06%, below the real charges of an order under about ₹2.5 lakh
  let stop = e - s * Math.max(unit * 1.6, e * 0.005);
  let stopKind = "first stop";
  // 31 Dec 2026: the stop the owner named with the entry is the first stop. The coach had its own (about 0.5% from the entry), so
  // the board could say EXIT NOW where the order resting at the exchange had not fired, or HOLD past the owner's own stop.
  const own = num(opts.ownStop) && s * (e - opts.ownStop) > 0 ? opts.ownStop : null;
  if (own !== null) {
    stop = own;
    stopKind = "your stop";
  }
  if (knownPct >= 0.4) {
    const be = e * (1 + (s * costPct) / 100);
    if (s * (be - stop) > 0) {
      stop = be;
      stopKind = "break-even";
    }
  }
  if (knownPct >= 0.7) {
    const tr = known - s * unit;
    if (s * (tr - stop) > 0) {
      stop = tr;
      stopKind = "trailing stop";
    }
  }
  // (the coach's own first guess, kept from a look before the owner's stop was known, gives way to it)
  if (num(mem.trail) && s * (mem.trail - stop) > 0 && !(own !== null && mem.trailKind === "first stop")) {
    stop = mem.trail; // a stop is only ever moved towards the price
    stopKind = mem.trailKind || stopKind;
  }
  stop = onTick(stop);

  /** @type {{ id: string, pts: number, text: string }[]} */ const parts = [];
  /** @type {string[]} */ const hold = [];
  const add = (/** @type {string} */ id, /** @type {number} */ pts, /** @type {string} */ text) => parts.push({ id, pts, text });

  /* ---- hard exits */
  const stopHit = s * (loNow - stop) <= 0;
  let hard = "";
  if (stopHit) hard = `${stopKind === "your stop" ? "Your stop" : `The ${stopKind}`} at ${rs(stop)} is hit.`;
  else if (intraday && minsToSq <= 5 && minsToSq > -30) hard = `${Math.max(0, minsToSq)} minutes to the ${sqClock} square-off: exit yourself rather than at the broker's market order.`;

  /* ---- the position */
  const giveback = peakPct >= 0.4 ? clamp((peakPct - gainPct) / peakPct, 0, 2) : null;
  if (giveback !== null && giveback >= 0.25) add("giveback", giveback >= 0.6 ? 26 : giveback >= 0.4 ? 16 : 8, `You have given back ${Math.round(Math.min(1, giveback) * 100)}% of the best gain (${pc(peakPct)} at ${clock(mem.peakAt)}, now ${pc(gainPct)}).`);
  else if (peakPct >= 0.4) hold.push(`Holding near its best: ${pc(gainPct)} of a ${pc(peakPct)} peak.`);
  if (gainPct <= -0.8) add("loss", 22, `Down ${pc(gainPct)} from the entry: beyond a normal intraday stop.`);
  else if (gainPct <= -0.5) add("loss", 12, `Down ${pc(gainPct)} from the entry.`);
  if (gainPct < 0 && minutesIn >= 30 && troughPct <= -1) add("heldLoser", 10, `A loser held for ${minutesIn} minutes (it has been ${pc(troughPct)} against you).`);
  if (intraday && minsToSq <= 15 && minsToSq > 5) add("time", 15, `${minsToSq} minutes to the ${sqClock} square-off.`);
  else if (intraday && minsToSq <= 30 && minsToSq > 15) add("time", 6, `${minsToSq} minutes to the ${sqClock} square-off.`);

  /* ---- the tape */
  let m3 = null;
  if (closes.length >= 4) {
    m3 = (s * (last - closes[closes.length - 4])) / e * 100;
    if (m3 <= -0.25) add("momentum", 10, `Moving against you for three minutes (${pc(s * m3)}).`);
    else if (m3 >= 0.15) hold.push(`Still moving your way (${pc(s * m3)} in three minutes).`);
  }
  const afterPeak = done.filter((b) => b.t > mem.peakAt);
  const five = done.slice(-5);
  if (five.length === 5 && afterPeak.length >= 2) {
    const edge = s > 0 ? Math.min(...five.map((b) => b.l)) : Math.max(...five.map((b) => b.h));
    if (s * (last - edge) < 0) add("structure", 12, `Broke the ${s > 0 ? "low" : "high"} of the last five minutes (${rs(edge)}).`);
  }
  if (afterPeak.length >= 3) {
    const t3 = afterPeak.slice(-3);
    const lower = s > 0 ? t3[0].h > t3[1].h && t3[1].h > t3[2].h : t3[0].l < t3[1].l && t3[1].l < t3[2].l;
    if (lower) add("lowerHighs", 6, s > 0 ? "Three lower highs since the peak." : "Three higher lows since the low.");
  }
  const rsiNow = rsi(closes.slice(-60));
  if (num(rsiNow) && closes.length >= 20) {
    /** @type {(number | null)[]} */ const earlier = [];
    for (let k = 2; k <= 6; k += 1) earlier.push(rsi(closes.slice(-60 - k, -k)));
    const ext = earlier.filter(num);
    if (s > 0 && ext.some((x) => x >= 75) && rsiNow < 65) add("rsi", 8, `Momentum rolled over from overbought (1-minute RSI ${Math.round(Math.max(...ext))} → ${Math.round(rsiNow)}).`);
    if (s < 0 && ext.some((x) => x <= 25) && rsiNow > 35) add("rsi", 8, `Momentum turned up from oversold (1-minute RSI ${Math.round(Math.min(...ext))} → ${Math.round(rsiNow)}).`);
  }
  const vw = tick && num(tick.vwap) && tick.vwap > 0 ? tick.vwap : vwapOf(bars);
  const vsVwap = num(vw) ? ((last - vw) / vw) * 100 : null;
  if (num(vw)) {
    const wasRight = s * (mem.peak - vw * (1 + s * 0.001)) > 0;
    if (s * (last - vw) < 0 && wasRight) add("vwap", 10, `Lost VWAP (${rs(vw)}): the average buyer today is now ${s > 0 ? "underwater" : "in profit"}.`);
    else if (s * (last - vw) < 0) add("vwap", 6, `On the wrong side of VWAP (${rs(vw)}).`);
    else hold.push(`${s > 0 ? "Above" : "Below"} VWAP ${rs(vw)} (${pc(vsVwap)}).`);
  }
  const lastDone = done[done.length - 1];
  if (lastDone && done.length >= 21) {
    const avgVol = done.slice(-21, -1).reduce((a, b) => a + (b.v || 0), 0) / 20;
    const range = lastDone.h - lastDone.l;
    const closeAt = range > 0 ? (lastDone.c - lastDone.l) / range : 0.5; // 0 = closed on its low
    const rejected = s > 0 ? closeAt <= 0.4 : closeAt >= 0.6;
    const nearPeak = Math.abs(lastDone[s > 0 ? "h" : "l"] - mem.peak) <= unit;
    if (avgVol > 0 && Number(lastDone.v) >= avgVol * 3 && rejected && nearPeak) add("climax", 10, `Volume climax with rejection near ${rs(mem.peak)} (${(Number(lastDone.v) / avgVol).toFixed(1)}× the usual minute): the move may be exhausted.`);
  }

  /* ---- the book (the order-flow engine, when the depth is streamed) */
  const flow = opts.flow && opts.flow.available ? opts.flow : null;
  let wallAhead = null;
  if (flow) {
    const against = -s * flow.pressure;
    const sidePct = Math.round(((s > 0 ? flow.sellTotal : flow.buyTotal) / Math.max(1, flow.buyTotal + flow.sellTotal)) * 100);
    if (against >= 60) add("book", 14, `The order book is against you: ${s > 0 ? "sellers" : "buyers"} hold ${sidePct}% of the five best levels (pressure ${flow.pressure}).`);
    else if (against >= 30) add("book", 10, `${s > 0 ? "Sellers" : "Buyers"} are pressing in the order book (pressure ${flow.pressure}; ${sidePct}% of the five best levels).`);
    else if (against <= -30) hold.push(`${s > 0 ? "Buyers" : "Sellers"} are pressing in the order book (pressure ${flow.pressure}).`);
    if (num(flow.deltaRatio60Pct) && s * flow.deltaRatio60Pct <= -35 && Number(flow.volume60) > 0) add("trades", 6, `The last minute's trades hit the ${s > 0 ? "bid" : "offer"} (${Math.abs(flow.deltaRatio60Pct)}% net ${s > 0 ? "selling" : "buying"}).`);
    const lean = flow.lean;
    if (lean && lean.trained && ((s > 0 && lean.dir === "down") || (s < 0 && lean.dir === "up")) && (!num(lean.hitRatePct) || lean.hitRatePct >= 55)) add("lean", 6, `The 30-second order-flow lean is ${lean.dir}${num(lean.hitRatePct) ? ` (right ${lean.hitRatePct}% of the time today)` : ""}.`);
    if (flow.wall && num(flow.wall.price)) {
      const ahead = s > 0 ? flow.wall.side === "ask" && flow.wall.price > last : flow.wall.side === "bid" && flow.wall.price < last;
      if (ahead && (Math.abs(flow.wall.price - last) / last) * 100 <= 0.3) {
        wallAhead = flow.wall;
        add("wall", 5, `A wall of ${Number(flow.wall.qty || 0).toLocaleString("en-IN")} shares waits at ${rs(flow.wall.price)}, just ${s > 0 ? "above" : "below"}.`);
      }
    }
  }

  /* ---- the levels */
  const levels = (opts.levels || []).filter((l) => num(l.price) && l.price > 0);
  const nearby = levels.filter((l) => s * (l.price - last) > last * 0.0005 && Math.abs(l.price - last) / last <= 0.02).sort((a, b) => Math.abs(a.price - last) - Math.abs(b.price - last));
  const ahead = nearby[0] || null;
  if (ahead && (Math.abs(ahead.price - last) / last) * 100 <= 0.15 && gainPct > 0) add("level", 6, `At ${ahead.label} ${rs(ahead.price)}: a level where the price can pause or turn.`);

  /* ---- the forecast: the next 15–30 minutes, the market, the world, the news, the day */
  const pulse = opts.pulse && num(opts.pulse.score) ? opts.pulse : null;
  if (pulse) {
    if (s * pulse.score <= -28) add("pulse", 10, `The desk's pulse for the next 15–30 minutes leans ${pulse.score < 0 ? "DOWN" : "UP"} (score ${pulse.score}).`);
    else if (s * pulse.score >= 28) hold.push(`The pulse for the next 15–30 minutes leans your way (score ${pulse.score}).`);
  }
  if (opts.tide && num(opts.tide.score) && s * opts.tide.score <= -40) add("tide", 5, `The market's tide is against you (${opts.tide.score}).`);
  if (opts.forecast && opts.forecast.firm && num(opts.forecast.score) && s * opts.forecast.score < 0) add("world", 3, `The NSE forecast from the world leans ${opts.forecast.word || (opts.forecast.score < 0 ? "down" : "up")} for the rest of the day.`);
  const news = opts.news;
  if (news && Number(news.high) > 0 && num(news.sentiment) && s * news.sentiment <= -0.2 && (!news.at || now - Date.parse(news.at) <= 90 * 60000)) add("news", 8, `High-impact news against the position: “${String(news.title || "").slice(0, 110)}”.`);
  const goal = opts.goal && opts.goal.state;
  if (goal === "stop" || goal === "stop-hit") add("goal", 12, "The day's stop is reached: close and stop for the day.");
  else if (goal && /target|protect|giveback|near-target/.test(goal) && gainPct > 0) add("goal", 6, "The day's target is in hand: protect it.");
  if (opts.liveCall && opts.liveCall.active && ((s > 0 && opts.liveCall.side === "short") || (s < 0 && opts.liveCall.side === "long"))) add("liveCall", 10, `The desk's live call is now ${/** @type {string} */ (opts.liveCall.side).toUpperCase()} — the other way.`);

  /* ---- the word */
  const pressure = hard ? 100 : clamp(Math.round(parts.reduce((a, p) => a + p.pts, 0)), 0, 99);
  let state;
  // a part is booked only for a gain that is still a gain after this order's own charges (30 Dec 2026: any gain above nothing would do)
  const paid = gainPct > costPct;
  if (hard) state = "exit-now";
  else if (gainPct < 0) state = pressure >= 55 ? "exit-now" : pressure >= 25 ? "tighten" : "hold";
  else state = pressure >= 70 ? "exit-now" : pressure >= 45 && paid ? "book-part" : pressure >= 25 ? "tighten" : "hold";
  // steady: it steps up at once, but steps down only after a while (a minute; three after EXIT NOW)
  // and only once the pressure is clearly under the line it crossed — no flicker around a threshold
  // 7 Dec 2026: what made it rise is remembered (mem.why), so a word that is being KEPT says why, instead of borrowing a reason
  // to stay ("EXIT NOW — … Holding near its best" read as a contradiction, seen in the simulator after a stop was hit).
  const whyNow = hard || parts.slice().sort((a, b) => b.pts - a.pts)[0]?.text || "";
  let kept = false;
  if (RANK[state] < RANK[mem.state]) {
    const floor = { tighten: 25, "book-part": 45, "exit-now": gainPct < 0 ? 55 : 70 }[mem.state] || 0;
    const waited = now - mem.stateAt >= (mem.state === "exit-now" ? 180000 : 60000);
    if (!waited || pressure > floor - 8) {
      state = mem.state === "book-part" && !paid ? "tighten" : mem.state;
      kept = true;
    }
  }
  if (state !== mem.state) Object.assign(mem, { state, stateAt: now, why: whyNow });
  else if (!kept && whyNow) mem.why = whyNow;

  /* ---- the prices */
  if (RANK[state] >= 1 && !hard) {
    const tight = last - s * unit * 0.7;
    if (s * (tight - stop) > 0) {
      stop = onTick(tight);
      stopKind = "tightened stop";
    }
  }
  if (mem.seeded && (!num(mem.trail) || s * (stop - mem.trail) > 0)) Object.assign(mem, { trail: stop, trailKind: stopKind });
  const step = stepOf(last, pos);
  const bid = tick && num(tick.bid) ? tick.bid : null;
  const ask = tick && num(tick.ask) ? tick.ask : null;
  const touch = s > 0 ? bid : ask; // what a market order would get
  const wide = num(bid) && num(ask) && ask - bid >= Math.max(3 * step, last * 0.0005) - 1e-9;
  const pulseEdge = pulse && pulse.window ? (s > 0 ? pulse.window.high : pulse.window.low) : null;
  // 30 Dec 2026: a place to take profit is one that pays. The nearest level ahead was named whatever it left: long 50 at ₹1,000 with a
  // pivot at ₹1,000.70, "the next place to take profit" lost ₹18 after charges. Now it is the nearest one past the entry and its costs.
  const floor = e * (1 + (s * (costPct + 0.04)) / 100);
  const pays = (/** @type {number | null} */ x) => num(x) && s * (x - floor) >= 0;
  const goalAt = nearby.find((l) => pays(l.price)) || null;
  const wallStop = wallAhead ? wallAhead.price - s * step : null;
  const atWall = num(wallStop) && pays(wallStop) && (!goalAt || s * (wallStop - goalAt.price) < 0);
  let target = atWall ? wallStop : goalAt ? goalAt.price : null;
  if (!num(target) && num(pulseEdge) && s * (pulseEdge - last) > 0 && pays(pulseEdge)) target = pulseEdge;
  if (!num(target)) target = s * (last + s * unit * 2 - floor) > 0 ? last + s * unit * 2 : floor;
  target = onTick(target);
  let exit;
  if (state === "exit-now") {
    const px = stopHit && opts.bar ? stopFill(opts.bar, stop, s > 0) : num(touch) ? touch : last;
    exit = { price: onTick(px), qty, how: wide ? "limit" : "market", limit: wide ? onTick(s > 0 ? ask - step : bid + step) : null, note: wide ? `The spread is wide: a limit at ${rs(onTick(s > 0 ? ask - step : bid + step))} may get a better price than the market's ${rs(Number(touch))}.` : `At market: about ${rs(onTick(px))}.` };
  } else if (state === "book-part") {
    const half = Math.max(1, Math.floor(qty / 2));
    exit = { price: onTick(num(touch) ? touch : last), qty: half, how: "market", limit: null, note: `Book ${half} of ${qty} near ${rs(onTick(num(touch) ? touch : last))}; trail the rest at ${rs(stop)}.` };
  } else {
    exit = { price: target, qty, how: "limit", limit: target, note: `The next place to take profit is ${rs(target)}${atWall ? " (just before the wall of orders)" : goalAt ? ` (${goalAt.label})` : ""}; the stop is ${rs(stop)}.` };
  }

  const exitReasons = parts.slice().sort((a, b) => b.pts - a.pts).map((p) => p.text);
  if (hard) exitReasons.unshift(hard);
  // a kept word with no reason of its own any more: the reason it rose, and when (in the past tense)
  const keptWhy = kept && !exitReasons.length && mem.why ? `Since ${clock(mem.stateAt)}: ${String(mem.why).replace(/ is hit\.$/, " was hit.")} The word eases after a calm ${mem.state === "exit-now" ? "three minutes" : "minute"}.` : "";
  const top = exitReasons[0] || keptWhy || hold[0] || "";
  const headline =
    state === "exit-now"
      ? `EXIT NOW — about ${rs(exit.price)}. ${top}`
      : state === "book-part"
        ? `BOOK PART — ${exit.qty} of ${qty} near ${rs(exit.price)}, trail the rest at ${rs(stop)}. ${top}`
        : state === "tighten"
          ? `TIGHTEN — move the stop to ${rs(stop)}. ${top}`
          : `HOLD — stop ${rs(stop)}, next target ${rs(target)}. ${hold[0] || ""}`;

  return {
    state,
    word: WORD[state],
    pressure,
    headline: headline.trim(),
    hard: Boolean(hard),
    hardKind: stopHit ? "stop" : hard ? "time" : "",
    exit,
    stop,
    stopKind,
    target,
    reasons: { exit: exitReasons.slice(0, 6), hold: hold.slice(0, 5) },
    parts,
    metrics: {
      last: r2(last),
      pnl: r2(pnl),
      gainPct: r2(gainPct),
      peak: { price: r2(mem.peak), at: mem.peakAt, clock: clock(mem.peakAt), gainPct: r2(peakPct), pnl: r2(s * (mem.peak - e) * qty) },
      trough: { price: r2(mem.trough), at: mem.troughAt, clock: clock(mem.troughAt), gainPct: r2(troughPct), pnl: r2(s * (mem.trough - e) * qty) },
      givebackPct: giveback === null ? null : Math.round(clamp(giveback, 0, 1) * 100),
      minutesIn,
      minutesToSquareOff: intraday ? minsToSq : null,
      vwap: r2(vw),
      vsVwapPct: r2(vsVwap),
      rsi1: r1(rsiNow),
      move3Pct: r2(num(m3) ? s * m3 : null),
      unit: r2(unit),
      bid: r2(bid),
      ask: r2(ask),
      book: flow ? { pressure: flow.pressure, label: flow.label, buyersPct: Math.round((flow.buyTotal / Math.max(1, flow.buyTotal + flow.sellTotal)) * 100), delta60: flow.delta60, lean: flow.lean ? flow.lean.dir : null, wall: flow.wall || null, spread: flow.spread } : null,
      pulse: pulse ? { score: pulse.score, lean: pulse.lean, low: pulse.window ? pulse.window.low : null, high: pulse.window ? pulse.window.high : null } : null,
    },
    memory: mem,
  };
}

/**
 * A finished trade replayed bar by bar: what the coach would have said, minute by minute, from the
 * entry to 3:15 PM (bars only — no order book in the past). Stops at its first EXIT NOW.
 * Returns { changes: [{ at, clock, state, price, why }], exit: { at, clock, price, pnl, why, kind: "signal" | "stop" | "time" } | null }
 */
function replay(/** @type {Trade} */ trade, /** @type {Bar[]} */ bars, /** @type {{ costPct?: number }} */ { costPct } = {}) {
  const s = trade.side === "short" ? -1 : 1;
  const pos = { symbol: trade.symbol, side: trade.side, qty: trade.qty, avg: trade.entryAvg, entryAt: trade.entryAt, product: "MIS" };
  const sq = squareOffOf(trade.entryAt);
  const day = bars.filter((b) => b.t <= sq).sort((a, b) => a.t - b.t);
  /** @type {Memory} */ let memory = { ...newMemory(pos), seeded: true };
  /** @type {Change[]} */ const changes = [];
  let exit = null;
  let state = "hold";
  for (let i = 0; i < day.length; i += 1) {
    const b = day[i];
    if (b.t < trade.entryAt) continue;
    const now = b.t + 60000;
    const a = coach(pos, day.slice(0, i + 1), { last: b.c }, { now, memory, bar: b, costPct, squareOffAt: sq });
    memory = a.memory;
    if (a.state !== state) {
      state = a.state;
      changes.push({ at: now, clock: clock(now), state, price: r2(a.state === "exit-now" ? a.exit.price : b.c), why: a.reasons.exit[0] || a.reasons.hold[0] || "" });
    }
    if (a.state === "exit-now") {
      exit = { at: now, clock: clock(now), price: a.exit.price, pnl: r2(s * (a.exit.price - trade.entryAvg) * trade.qty), why: a.reasons.exit[0] || "", kind: a.hardKind || "signal" };
      break;
    }
  }
  return { changes, exit };
}

module.exports = { coach, replay, newMemory, rsi, squareOffOf, RANK, WORD };

// ---------------------------------------------------------------- shapes, for the type check only
/** The desk's live call on the stock, as the flight deck hands it over. @typedef {{ side?: string | null, active?: boolean, headline?: string, score?: number }} SnapshotLiveCall */
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {{ symbol?: string, side: string, qty: number, avg: number, entryAt: number, product?: string, exchange?: string, index?: boolean, overnight?: number, entryBrokerage?: number }} Pos */
/** @typedef {{ last?: number | null, bid?: number | null, ask?: number | null, vwap?: number | null, volume?: number | null }} Tick */
/** @typedef {{ now?: number, memory?: Memory | null, bar?: Bar, costPct?: number | null, squareOffAt?: number, ownStop?: number | null, cas?: boolean, flow?: Flow | null, levels?: { label: string, price: number }[], pulse?: Pulse | null, tide?: Tide | null, forecast?: { score?: number | null, word?: string, firm?: boolean } | null, news?: { sentiment?: number | null, high?: number, title?: string, at?: string | null } | null, goal?: { state: string } | null, liveCall?: SnapshotLiveCall | null }} Opts */
/** @typedef {{ peak: number, peakAt: number, trough: number, troughAt: number, trail: number | null, state: string, stateAt: number, seeded: boolean, trailKind?: string, why?: string }} Memory */
/** @typedef {{ score: number, lean: string, call?: string, headline?: string, window?: { low: number, high: number }, low?: number, high?: number }} Pulse */
/** @typedef {{ score: number, label?: string, summary?: string, factors?: { name: string, reading: string, pts: number, max: number }[], live?: boolean }} Tide */
/** @typedef {{ at: number, clock: string, state: string, price: number, why: string }} Change */
/** @typedef {{ symbol?: string, side: string, qty: number, entryAvg: number, entryAt: number }} Trade */
/** @typedef {{ available?: boolean, pressure: number, label?: string, buyTotal: number, sellTotal: number, deltaRatio60Pct?: number | null, volume60?: number, delta60?: number, lean?: { trained?: boolean, dir?: string | null, hitRatePct?: number | null } | null, wall?: { price: number, side: string, qty?: number } | null, spread?: number | null }} Flow */
