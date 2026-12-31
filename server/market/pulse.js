"use strict";
// The Live Pulse: a deterministic read of where one stock is heading over the next 15–30 minutes,
// from the live session's own numbers — no AI, no network, no clock, no order.
//
// It sits ON TOP of the desk's existing live call (intraday.js liveCall): that call's score is one
// of the components below, so nothing is replaced. What it adds is the short window — the last
// 15 and 30 minutes — looked at six more ways:
//   momentum     how far, and how fast, price moved in 15 and 30 minutes, against a normal 5-minute move
//   VWAP         which side of the day's fair price, and whether it just reclaimed or lost it
//   structure    higher highs / higher lows (or the reverse) on the 1-minute tape
//   volume       is the move on rising volume, and do the up bars carry more of it than the down bars
//   RSI          rising from a healthy level, or stretched (stretched counts against the move)
//   candles      the patterns that closed in the last three 5-minute bars
//   opening range  broken, and held
//   order flow   the five-level book and signed volume, when the tick stream has them
//
// Each component votes between -1 (down) and +1 (up) with a weight. The weighted sum is the lean,
// and how much of the weight AGREES with the lean is the confidence — agreement, not a
// probability of profit. Where the evidence is thin or split the answer is "wait", which is a
// position. A window of expected movement (volatility, not direction) is given alongside.
//
// Plans for BOTH directions are always produced so the trader sees the long and the short side;
// which one (if either) is called depends on the lean. Nothing here can promise a winning trade.

const I = require("./indicators");

const { num, r2, r1, clamp, pct } = require("../figures");
// 30 Dec 2026: every price on the step its band trades in (it was 5 paise for every stock: a ₹2,528 share got a target of 2,540.15)
const { bandTick, onBand: onTick } = require("./ticks");
const PLAN = require("./planner");

const W = { engine: 2, momentum: 2, vwap: 1.5, structure: 1, volume: 1, rsi: 1, candles: 0.75, orb: 1, flow: 0.75 };

/** True range of 5-minute bars: a normal move of one bar, the yardstick for everything else. */
function atr5(/** @type {Bar[]} */ bars, /** @type {number} */ n = 12) {
  const rows = bars.slice(-(n + 1));
  if (rows.length < 3) return null;
  let s = 0;
  let k = 0;
  for (let i = 1; i < rows.length; i += 1) {
    s += Math.max(rows[i].h - rows[i].l, Math.abs(rows[i].h - rows[i - 1].c), Math.abs(rows[i].l - rows[i - 1].c));
    k += 1;
  }
  return k ? s / k : null;
}

/**
 * @param day     verdict.day — the desk's live call and its movement block (must be available)
 * @param bars5   today's 5-minute bars as the tape gives them: { t, o, h, l, c, v, w }
 * @param fast    the 1-minute read (verdict.day.fast or tape.fast), or null
 * @param flow    market.flowSnapshot(symbol), or null
 * @param account - { position, funds } read-only, or null
 * @returns {BuildPulseResult}
 */
function buildPulse(/** @type {{ day: Day, bars5?: Bar[], fast?: Fast | null, flow?: Flow | null, account?: Account | null, riskPct?: number, circuit?: { upper: number, lower: number } | null }} */ { day, bars5 = [], fast = null, flow = null, account = null, riskPct = 1, circuit = null }) {
  if (!day || !day.available) return { available: false, reason: (day && day.reason) || "The live session is not available: it needs the market open and Zerodha connected." };
  const m = day.movement;
  const last = m.last;
  const closed = bars5.length > 1 ? bars5.slice(0, -1) : bars5; // the newest bar is still forming
  if (bars5.length < 4) return { available: false, reason: "Fewer than four 5-minute bars so far: too early for a 15–30 minute read." };

  const a5 = atr5(bars5) || (m.atr ? m.atr / 8 : null);
  if (!num(a5) || a5 <= 0) return { available: false, reason: "The recent bars have no range to measure." };
  /** @type {Shape[]} */ const comps = [];
  const add = (/** @type {string} */ id, /** @type {string} */ label, /** @type {number} */ w, /** @type {number} */ v, /** @type {string} */ why) => comps.push({ id, label, weight: w, vote: r2(clamp(v, -1, 1)), why });
  const k = bars5.length - 1;
  const closeAt = (/** @type {number} */ n) => (k - n >= 0 ? bars5[k - n].c : null);
  const m15 = num(m.m15Pct) ? m.m15Pct : pct(last, closeAt(3));
  const m30 = num(m.m30Pct) ? m.m30Pct : pct(last, closeAt(6));
  const move15 = num(closeAt(3)) ? last - Number(closeAt(3)) : null;
  const move30 = num(closeAt(6)) ? last - Number(closeAt(6)) : null;

  /* 1. the desk's own live call (every factor it already weighs) */
  const eng = num(day.score) ? clamp(day.score / 100, -1, 1) * (day.state === "wait" || day.state === "no-trade" ? 0.5 : 1) : 0;
  add("engine", "Desk live call", W.engine, eng, `${day.headline} (score ${day.score})`);

  /* 2. momentum over 15 and 30 minutes, in units of a normal 5-minute move */
  if (num(move15) || num(move30)) {
    const u15 = num(move15) ? move15 / (a5 * 1.7) : 0; // three bars of drift ≈ 1.7 bar-ranges is a clear push
    const u30 = num(move30) ? move30 / (a5 * 2.4) : 0;
    const v = clamp(0.6 * u15 + 0.4 * u30, -1, 1);
    // the same direction in both windows is momentum; opposite directions is a turn, and counts for less
    const mixed = num(move15) && num(move30) && Math.sign(move15) !== Math.sign(move30) && Math.abs(move15) > a5 * 0.5;
    add("momentum", "Momentum 15 / 30 min", W.momentum, mixed ? v * 0.5 : v, `${num(m15) ? `${m15 >= 0 ? "+" : ""}${m15.toFixed(2)}%` : "—"} in 15 min, ${num(m30) ? `${m30 >= 0 ? "+" : ""}${m30.toFixed(2)}%` : "—"} in 30 min${mixed ? " (the windows disagree: a turn)" : ""}`);
  }

  /* 3. VWAP: the side, and a fresh cross in the last 30 minutes */
  const withW = bars5.filter((b) => num(b.w));
  if (withW.length >= 3 && num(m.vwap)) {
    const dist = pct(last, m.vwap);
    let crosses = 0;
    let lastCross = null;
    const tail = withW.slice(-7);
    for (let i = 1; i < tail.length; i += 1) {
      const was = tail[i - 1].c >= tail[i - 1].w;
      const now = tail[i].c >= tail[i].w;
      if (was !== now) {
        crosses += 1;
        lastCross = now ? "reclaimed" : "lost";
      }
    }
    let v = clamp(dist / 0.4, -1, 1); // 0.4% beyond VWAP is a firm side
    if (crosses >= 3) v *= 0.3; // chopping through VWAP is no side at all
    else if (lastCross && crosses === 1) v += lastCross === "reclaimed" ? 0.3 : -0.3;
    add("vwap", "VWAP", W.vwap, v, `${dist >= 0 ? "+" : ""}${num(dist) ? dist.toFixed(2) : "—"}% from VWAP ₹${r2(m.vwap)}${crosses >= 3 ? `; crossed ${crosses} times in 30 min (choppy)` : lastCross ? `; ${lastCross} it in the last 30 min` : ""}`);
  }

  /* 4. structure on the 1-minute tape */
  if (fast && fast.available) {
    const s = String(fast.structure || "");
    let v = 0;
    if (/higher highs and higher lows/.test(s)) v = 1;
    else if (/lower highs and lower lows/.test(s)) v = -1;
    else if (/higher lows/.test(s)) v = 0.5;
    else if (/lower highs/.test(s)) v = -0.5;
    if (/^up/.test(fast.trend)) v += 0.25;
    else if (/^down/.test(fast.trend)) v -= 0.25;
    add("structure", "1-minute structure", W.structure, v, `${fast.structure}; trend ${fast.trend}`);
  }

  /* 5. volume: is the move on volume, and who carries it */
  // completed bars only (30 Dec 2026): the forming bar counted as a whole one made the surge fall at every 5-minute boundary
  const vols = (closed.length >= 4 ? closed : bars5).map((b) => b.v || 0);
  const total = vols.reduce((s, x) => s + x, 0);
  const avgBar = total / vols.length;
  const recent3 = vols.slice(-3).reduce((s, x) => s + x, 0) / 3;
  const surge = avgBar > 0 ? recent3 / avgBar : null;
  const win = bars5.slice(-6);
  let upVol = 0;
  let downVol = 0;
  for (const b of win) (b.c >= b.o ? (upVol += b.v || 0) : (downVol += b.v || 0));
  if (upVol + downVol > 0) {
    const tilt = (upVol - downVol) / (upVol + downVol); // +1: all the volume on up bars
    const loud = num(surge) ? clamp(surge, 0.4, 1.8) / 1.2 : 0.8; // quiet moves count for less
    add("volume", "Volume", W.volume, tilt * loud, `${num(surge) ? `last 15 min at ${surge.toFixed(1)}× the session's bar volume; ` : ""}${Math.round((upVol / (upVol + downVol)) * 100)}% of the last 30 min's volume on up bars`);
  }

  /* 6. RSI of the 5-minute closes: where, and which way */
  const closes = bars5.map((b) => b.c);
  closes[closes.length - 1] = last;
  const rs = closes.length >= 16 ? I.rsi(closes, 14) : null;
  const rsiNow = rs ? rs[rs.length - 1] : m.rsi5;
  const rsiThen = rs && rs.length > 4 ? rs[rs.length - 4] : null;
  if (num(rsiNow)) {
    const slope = num(rsiThen) ? rsiNow - rsiThen : 0;
    let v = clamp((rsiNow - 50) / 25, -1, 1) * 0.6 + clamp(slope / 15, -1, 1) * 0.4;
    // stretched readings fade the move: above 78 it is more likely to pause than to run
    if (rsiNow >= 78) v -= 0.6;
    else if (rsiNow <= 22) v += 0.6;
    add("rsi", "RSI (5-min)", W.rsi, v, `RSI ${Math.round(rsiNow)}${num(rsiThen) ? ` (${slope >= 0 ? "up" : "down"} ${Math.abs(Math.round(slope))} in 15 min)` : ""}${rsiNow >= 78 ? " — stretched, may pause" : rsiNow <= 22 ? " — stretched, may bounce" : ""}`);
  }

  /* 7. candle patterns that closed in the last three 5-minute bars */
  const found = [];
  for (let i = Math.max(1, closed.length - 3); i < closed.length; i += 1) for (const p of I.candlePatterns(closed, i)) found.push({ ...p, at: closed[i].t });
  const dir = found.filter((p) => p.bias !== "neutral");
  if (dir.length) {
    const net = dir.reduce((s, p) => s + (p.bias === "bullish" ? 1 : -1), 0);
    add("candles", "Candles", W.candles, clamp(net / 2, -1, 1), dir.map((p) => `${p.name} at ${p.at}`).join(", "));
  }

  /* 8. opening range: broken, and held */
  if (num(m.orHigh) && num(m.orLow) && m.orHigh > m.orLow) {
    const room = m.orHigh - m.orLow;
    let v = 0;
    let why = `inside the opening range ${r2(m.orLow)}–${r2(m.orHigh)}`;
    if (last > m.orHigh) {
      v = clamp(0.4 + (last - m.orHigh) / room, 0.4, 1);
      why = `above the opening range high ${r2(m.orHigh)}`;
    } else if (last < m.orLow) {
      v = -clamp(0.4 + (m.orLow - last) / room, 0.4, 1);
      why = `below the opening range low ${r2(m.orLow)}`;
    }
    add("orb", "Opening range", W.orb, v, why);
  }

  /* 9. order flow, when the tick stream has it (resting quantity can be pulled: it counts for little) */
  if (flow && num(flow.pressure)) add("flow", "Order flow", W.flow, clamp(flow.pressure / 100, -1, 1), `${flow.label || "order book"}; signed volume last 5 min ${flow.delta300 ?? "—"}`);

  /* ---------------------------------------------------------------- the lean and its agreement */
  const wsum = comps.reduce((/** @type {number} */ s, /** @type {Shape} */ c) => s + c.weight, 0);
  const lean = wsum ? comps.reduce((/** @type {number} */ s, /** @type {Shape} */ c) => s + c.vote * c.weight, 0) / wsum : 0; // -1..+1
  const score = Math.round(lean * 100);
  const side = score > 0 ? 1 : score < 0 ? -1 : 0;
  const agreeW = side === 0 ? 0 : comps.filter((/** @type {Shape} */ c) => Math.sign(c.vote) === side && Math.abs(c.vote) >= 0.1).reduce((/** @type {number} */ s, /** @type {Shape} */ c) => s + c.weight, 0);
  const againstW = side === 0 ? 0 : comps.filter((/** @type {Shape} */ c) => Math.sign(c.vote) === -side && Math.abs(c.vote) >= 0.1).reduce((s, c) => s + c.weight, 0);
  const agreement = wsum ? Math.round((agreeW / wsum) * 100) : 0;

  /* gates: reasons to stand aside whatever the lean */
  /** @type {string[]} */ const gates = [];
  /** @type {Partial<NonNullable<typeof day.session>>} */ const sess = day.session || {};
  if (sess.entries === false) gates.push(sess.label ? `${sess.label}: no fresh intraday entries now.` : "Outside the entry window.");
  if (num(m.volumePace) && m.volumePace < 0.5) gates.push(`Volume is running at ${m.volumePace.toFixed(1)}× its usual pace: moves on thin volume are easy to reverse.`);
  // 30 Dec 2026: the spread is set against what a short-term trade can make (a typical 5-minute move), not against a count of
  // 5-paise steps. Counted that way, one step on a ₹12,500 share read as "20 ticks" and the call could never fire for any share
  // above ₹5,000; a spread of one or two steps is as tight as a book gets and is never the reason.
  const spread = flow && num(flow.spread) ? flow.spread : flow && num(flow.bid) && num(flow.ask) ? flow.ask - flow.bid : null;
  if (num(spread) && spread > Math.max(2 * bandTick(last) + 1e-9, 0.3 * a5)) gates.push(`The bid–ask spread is ₹${r2(spread)}, ${Math.round((spread / a5) * 100)}% of a typical 5-minute move: slippage would eat a short-term trade.`);
  // 30 Dec 2026: the price bands. The day call refuses a side that has no room to its circuit; this call did not look, so a
  // short 0.5% above the lower circuit came with both targets below it (no trade can happen there, and a lock traps the short).
  const upRoom = circuit && num(circuit.upper) && circuit.upper > 0 ? pct(circuit.upper, last) : null;
  const downRoom = circuit && num(circuit.lower) && circuit.lower > 0 ? pct(last, circuit.lower) : null;
  if (upRoom !== null && upRoom <= 0.15) gates.push(`Price is at its upper circuit (₹${r2(/** @type {{ upper: number, lower: number }} */ (circuit).upper)}): there are no sellers to buy from, and a short cannot be covered while it stays locked.`);
  else if (downRoom !== null && downRoom <= 0.15) gates.push(`Price is at its lower circuit (₹${r2(/** @type {{ upper: number, lower: number }} */ (circuit).lower)}): there are no buyers to sell to, and a long cannot exit while it stays locked.`);
  else if (side > 0 && upRoom !== null && upRoom < 1.5) gates.push(`Only ${upRoom.toFixed(2)}% of room to the upper circuit (₹${r2(/** @type {{ upper: number, lower: number }} */ (circuit).upper)}): the reward of a long is capped.`);
  else if (side < 0 && downRoom !== null && downRoom < 1.5) gates.push(`Only ${downRoom.toFixed(2)}% above the lower circuit (₹${r2(/** @type {{ upper: number, lower: number }} */ (circuit).lower)}): the reward of a short is capped and a lock would trap it.`);
  if (num(m.quoteAgeSec) && m.quoteAgeSec > 90) gates.push(`The last quote is ${m.quoteAgeSec} seconds old.`);
  if (againstW > 0 && againstW >= agreeW * 0.8 && agreeW > 0) gates.push("The evidence is split: nearly as much weight points the other way.");

  const confidence = clamp(Math.round(agreement * (Math.min(Math.abs(score), 60) / 60) * 0.5 + agreement * 0.5), 0, 100);
  const strong = Math.abs(score) >= 28 && agreement >= 62;
  let call = "wait";
  if (strong && gates.length === 0) call = score > 0 ? "long" : "short";
  const lean3 = score >= 28 ? "up" : score <= -28 ? "down" : "sideways";

  /* ------------------------------------------------------------ the window ahead (volatility) */
  const horizon = Math.sqrt(6) * a5 * 0.9; // 30 minutes = six bars; a random walk's typical reach
  const window = { minutes: 30, typicalMove: r2(horizon), low: onTick(last - horizon), high: onTick(last + horizon), basis: `a 5-minute move is typically ₹${r2(a5)}; over 30 minutes that is ₹${r2(horizon)} either way — a measure of how far it may travel, not which way` };

  /* ------------------------------------------------------------------- plans for both sides */
  const dailyAtr = num(m.atr) ? m.atr : a5 * 8;
  const clock = String((day.session && day.session.ist) || "");
  const minNow = /^\d\d:\d\d$/.test(clock) ? Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)) : 0;
  const swingLow = fast && fast.available && num(fast.swingLow) ? fast.swingLow : null;
  const swingHigh = fast && fast.available && num(fast.swingHigh) ? fast.swingHigh : null;
  const minStop = 0.12 * dailyAtr;
  const maxStop = 0.8 * dailyAtr;
  /** @type {Record<string, Plan>} */ const plans = {};
  for (const sideName of ["long", "short"]) {
    const long = sideName === "long";
    const beyond = long ? Math.min(...bars5.slice(-4).map((b) => b.l)) : Math.max(...bars5.slice(-4).map((b) => b.h));
    let stop = long ? Math.min(beyond, swingLow ?? beyond) - 0.15 * a5 : Math.max(beyond, swingHigh ?? beyond) + 0.15 * a5;
    let dist = Math.abs(last - stop);
    dist = clamp(dist, Math.max(minStop, 1.2 * a5), maxStop);
    stop = long ? last - dist : last + dist;
    // the one rule for stops and targets (market/planner.js, 30 Dec 2026): it may move the stop out, and says whether a strong run still pays
    const rule = /** @type {NonNullable<ReturnType<typeof PLAN.planOf>>} */ (PLAN.planOf({ side: sideName, entry: last, stop, atr: dailyAtr, min: Math.max(PLAN.NEXT, minNow), reach: num(day.reach) ? day.reach : null }));
    dist = rule.risk;
    stop = rule.stop;
    const [t1, t2] = /** @type {number[]} */ (rule.targets);
    // a target beyond the day's price band cannot trade: it is left out, and the plan says so
    const reach = (/** @type {number} */ t) => (long ? !(circuit && num(circuit.upper)) || t <= circuit.upper * 0.998 : !(circuit && num(circuit.lower)) || t >= circuit.lower * 1.002);
    const targets = [t1, t2].filter(reach).map(onTick);
    const engineSide = long ? day.plan && day.plan.side === "long" : day.plan && day.plan.side === "short";
    plans[sideName] = {
      side: sideName,
      entry: onTick(last),
      stop: onTick(stop),
      targets: /** @type {number[]} */ (targets),
      clipped: targets.length < 2 ? `${targets.length ? "The second target is" : "Both targets are"} beyond the ${long ? "upper" : "lower"} circuit (₹${r2(long ? /** @type {{ upper: number, lower: number }} */ (circuit).upper : /** @type {{ upper: number, lower: number }} */ (circuit).lower)}) and ${targets.length ? "was" : "were"} left out.` : "",
      riskPerShare: r2(dist),
      riskPct: r2((dist / last) * 100),
      rewardToRisk: rule.rr,
      worth: rule.ok,
      no: PLAN.whyNot(/** @type {Parameters<typeof PLAN.whyNot>[0]} */ (/** @type {unknown} */ (rule))),
      basis: `stop beyond the last four bars' ${long ? "low" : "high"}${(long ? swingLow : swingHigh) ? " and the 1-minute swing" : ""}, never inside a third of a normal day's range; targets where a strong run from here ends (about one day in seven gets to the first)${rule.ok ? "" : `. ${PLAN.whyNot(/** @type {Parameters<typeof PLAN.whyNot>[0]} */ (/** @type {unknown} */ (rule)))}`}`,
      matchesEngine: Boolean(engineSide),
      engine: engineSide ? { entry: /** @type {EnginePlan} */ (day.plan).entry, stop: /** @type {EnginePlan} */ (day.plan).stop, targets: /** @type {EnginePlan} */ (day.plan).targets.map((t) => t.price) } : null,
    };
  }

  if ((call === "long" || call === "short") && !plans[call].worth) {
    gates.push(plans[call].no);
    call = "wait";
  }

  /* -------------------------------------------------- the trader's own position and margin (read only) */
  /** @type {You | null} */ let you = null;
  if (account) {
    const pos = account.position;
    const funds = account.funds;
    const cash = funds && num(funds.available) ? funds.available : null;
    const plan = call === "long" ? plans.long : call === "short" ? plans.short : null;
    you = { hasPosition: false, cash: r2(cash) };
    if (pos && num(pos.quantity) && pos.quantity !== 0) {
      const long = pos.quantity > 0;
      const mineLean = long ? score : -score;
      const pnl = (last - pos.average) * pos.quantity;
      let advice;
      let why;
      if (mineLean >= 28 && agreement >= 60) {
        advice = "hold";
        why = `The short-window read still leans ${long ? "up" : "down"} with your position.`;
      } else if (mineLean <= -28 && agreement >= 55) {
        advice = "exit-or-tighten";
        why = `The short-window read now leans ${long ? "down" : "up"}, against your ${long ? "long" : "short"}: consider tightening the stop or exiting.`;
      } else {
        advice = "hold-stop-in-place";
        why = "No clear short-window lean either way: keep the stop where it is and do not add.";
      }
      you = { ...you, hasPosition: true, side: long ? "long" : "short", quantity: Math.abs(pos.quantity), average: r2(pos.average), pnl: r2(pnl), product: pos.product || null, advice, why };
    }
    if (plan && num(cash) && cash > 0) {
      const riskRs = (cash * riskPct) / 100;
      const byRisk = Math.floor(riskRs / plan.riskPerShare);
      const byCash = Math.floor(cash / last);
      /** @type {You} */ (you).sizing = { riskPct, riskRs: r2(riskRs), qtyByRisk: byRisk, qtyByCash: byCash, qty: Math.max(0, Math.min(byRisk, byCash)), note: "Cash only (no leverage assumed). The order ticket's margin check has the final say." };
    }
  }

  const headline =
    call === "long"
      ? `Leans UP — a long has the weight of evidence (${agreement}% agree)`
      : call === "short"
        ? `Leans DOWN — a short has the weight of evidence (${agreement}% agree)`
        : lean3 !== "sideways" && gates.length
          ? `Leans ${lean3.toUpperCase()}, but stand aside: ${gates[0]}`
          : lean3 !== "sideways"
            ? `Leans ${lean3.toUpperCase()}, not strongly enough to call (${agreement}% agree)`
            : "No clear lean: price is going sideways";

  return {
    available: true,
    symbol: day.symbol || null,
    at: day.movement.lastBarAt || null,
    last: r2(last),
    call, // "long" | "short" | "wait"
    lean: lean3,
    score,
    confidence,
    agreement,
    headline,
    gates,
    components: comps,
    window,
    plans,
    you,
    patterns: found.map((p) => ({ name: p.name, bias: p.bias, at: p.at })),
    stats: { dailyAtr: r2(dailyAtr), atr5: r2(a5), m15Pct: r2(m15), m30Pct: r2(m30), rsi5: r1(rsiNow), volumeSurge: r2(surge), vsVwapPct: m.vsVwapPct ?? null },
    rule: "Each component votes between −1 and +1 with a fixed weight; the lean is their weighted sum, and confidence is how much of the weight agrees with it. A lean of ±28 with 62% agreement and no gate is a call; anything else is 'wait'. Agreement is not a probability of profit.",
  };
}

module.exports = { buildPulse, atr5, W };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../ai/stockdesk").ObjOut} ObjOut */
/** @typedef {import("./scan").PlanOut} PlanOut */
/** @typedef {{ t: string, o: number, h: number, l: number, c: number, v: number, w: number }} Bar */
/** @typedef {{ available: boolean, session?: Session, state?: string, headline?: string, score?: number, plan: EnginePlan | null, reach?: number | null, symbol?: string, fast?: Fast, movement: Movement, reason?: string }} Day */
/** @typedef {{ ist: string, phase: string, label: string, open: boolean, entries: boolean, minutesToCutoff: number, minutesToSquareOff: number }} Session */
/** @typedef {{ available: boolean, trend: string, structure: string, swingLow: number | null, swingHigh: number | null }} Fast */
/** @typedef {{ last: number, vwap: number, vsVwapPct: number, m15Pct: number, m30Pct: number, rsi5: number, atr: number, orHigh: number, orLow: number, volumePace: number, quoteAgeSec: number, lastBarAt: string }} Movement */
/** @typedef {{ available: boolean, bid: number, ask: number, spread: number, spreadTicks: number, pressure: number, label: string, delta300?: number | null }} Flow */
/** @typedef {{ position: { quantity: number, average: number, product: string } | null, funds: { available: number } }} Account */
/** @typedef {{ id: string, label: string, weight: number, vote: number, why: string }} Shape */
/** @typedef {{ side: string, entry: number, stop: number, targets: number[], clipped: string, riskPerShare: number, riskPct: number, rewardToRisk: number, worth: boolean, no: string, basis: string, matchesEngine: boolean, engine: { entry: number, stop: number, targets: number[] } | null }} Plan */
/** @typedef {{ available: boolean, symbol?: string | null, at?: string | null, last?: number | null, call?: string, lean?: string, score?: number, confidence?: number, agreement?: number, headline?: string, gates?: string[], components?: Shape[], window?: Window, plans?: Record<string, Plan>, you?: You | null, patterns?: { name: string, bias: string, at: string }[], stats?: Stats, rule?: string, reason?: string }} BuildPulseResult */
/** @typedef {{ minutes: number, typicalMove: number, low: number, high: number, basis: string }} Window */
/** @typedef {{ hasPosition: boolean, cash: number | null, side?: string, quantity?: number, average?: number, pnl?: number, product?: string | null, advice?: string, why?: string, sizing?: Sizing }} You */
/** @typedef {{ riskPct: number, riskRs: number, qtyByRisk: number, qtyByCash: number, qty: number, note: string }} Sizing */
/** @typedef {{ dailyAtr: number | null, atr5: number | null, m15Pct: number | null, m30Pct: number | null, rsi5: number | null, volumeSurge: number | null, vsVwapPct: number | null }} Stats */
/** @typedef {{ side: string, entry: number, stop: number, targets: { price: number }[] }} EnginePlan  the plan of the stock's engine, as far as it is read here */
