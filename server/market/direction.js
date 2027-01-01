"use strict";
// The direction for one stock: every reading the terminal has, looked at through the lenses
// that experienced investors and traders use, weighed into one clear call — with the plan,
// what would cancel it, and where the lenses disagree.
//
// Lenses (each says bullish / bearish / neutral, with its evidence):
//   long-term owner   is this a stock in a durable uptrend worth owning? (200-day line,
//                     long-term checks, place in the 52-week range, depth of its drawdown)
//   trend follower    is the swing trend up, and is it strong? (the swing verdict, ADX)
//   momentum          is buying pressure building or fading? (RSI, MACD, 20-day rate of change)
//   measured odds     did days like today pay, tested forward? (the Advisor's grade)
//   habits            how does this stock usually behave from here? (its 1-year profile)
//   market            is the tide with it or against it? (the Nifty's state)
//   knowledge base    what the rules of the trade say about these readings that the other lenses do not
//                     weigh (market/situation.js: RSI against the trend's strength, the volume behind a
//                     break, a price band close)
//   risk              can it be traded sensibly? (volatility, liquidity, the room to the
//                     next level, circuit limits)
// There is no value investor's lens: it needs company financials — earnings, debt, cash flow,
// valuation — which the terminal's data source (Zerodha) does not provide, and they are not guessed.
// (Until 3 Dec 2026 it was listed as "not available" with weight 0; the owner had it removed.)
//
// Pure arithmetic on the readings passed in: no network, no clock, no order. The call is a
// summary of evidence, not a forecast and not advice; nothing can promise a winning trade.

const { num: isNum, r2, clamp } = require("../figures");
const { onBand: onTick } = require("./ticks"); // the step of the stock's price band

function lens(/** @type {string} */ id, /** @type {string} */ name, /** @type {number} */ weight) {
  return { id, name, weight, score: 0, view: "neutral", evidence: /** @type {string[]} */ ([]), available: true };
}
function settle(/** @type {LensOut} */ l) {
  l.score = clamp(Math.round(l.score), -100, 100);
  l.view = l.score >= 20 ? "bullish" : l.score <= -20 ? "bearish" : "neutral";
  return l;
}

/**
 * @param sheet     the research data sheet (price, atr, indicators, levels, swing, longTerm, …)
 * @param edge      the measured-odds report for the stock, or null
 * @param profile   the behaviour profile, or null
 * @param market - { tide: { score, label } } or null
 * @returns {BuildDirectionResult}
 */
function buildDirection(/** @type {BuildDirectionArgs} */ { sheet, edge = null, profile = null, market = null }) {
  if (!sheet || !sheet.price || !isNum(sheet.price.last)) return { available: false, reason: "No price for this stock." };
  const last = sheet.price.last;
  /** @type {Partial<NonNullable<typeof sheet.indicators>>} */ const ind = sheet.indicators || {};
  /** @type {Partial<NonNullable<typeof sheet.movingAverages>>} */ const ma = sheet.movingAverages || {};
  /** @type {Partial<NonNullable<typeof sheet.week52>>} */ const w52 = sheet.week52 || {};
  const atr = isNum(sheet.atr) ? sheet.atr : isNum(ind.atr14) ? ind.atr14 : null;
  /** @type {LensOut[]} */ const L = [];

  // ---- long-term owner
  const own = lens("owner", "Long-term owner", 1.2);
  const ma200 = isNum(ma.sma200) ? ma.sma200 : ma.ema200;
  if (isNum(ma200)) {
    const away = ((last - ma200) / ma200) * 100;
    own.score += away > 0 ? 35 : -35;
    own.evidence.push(`${away > 0 ? "Above" : "Below"} its 200-day average (${r2(ma200)}), ${Math.abs(away).toFixed(1)}% ${away > 0 ? "over" : "under"}.`);
  }
  if (sheet.longTerm && sheet.longTerm.stance) {
    const up = /uptrend/i.test(sheet.longTerm.stance);
    const down = /downtrend/i.test(sheet.longTerm.stance);
    own.score += up ? 35 : down ? -35 : 0;
    own.evidence.push(`${sheet.longTerm.stance} (${sheet.longTerm.checks || "?"} long-term checks met).`);
  }
  if (isNum(w52.positionPct)) {
    own.score += w52.positionPct >= 70 ? 15 : w52.positionPct <= 25 ? -15 : 0;
    own.evidence.push(`At ${Math.round(w52.positionPct)}% of its 52-week range (${r2(w52.low)} – ${r2(w52.high)}).`);
  }
  if (profile && profile.available && profile.drawdown && isNum(profile.drawdown.currentPct) && profile.drawdown.currentPct < -25) {
    own.score -= 15;
    own.evidence.push(`${Math.abs(profile.drawdown.currentPct).toFixed(0)}% below its highest close of the year.`);
  }
  L.push(settle(own));

  // ---- trend follower
  const tr = lens("trend", "Trend follower", 1.2);
  if (sheet.swing && sheet.swing.stance) {
    const s = sheet.swing.stance;
    tr.score += s === "Bullish" ? 45 : s === "Bearish" ? -45 : 0;
    tr.evidence.push(`Swing reading ${s.toLowerCase()} (score ${sheet.swing.score > 0 ? "+" : ""}${sheet.swing.score}, ${sheet.swing.conviction || "?"} conviction).`);
  }
  if (isNum(ma.ema20) && isNum(ma.ema50)) {
    const up = ma.ema20 > ma.ema50;
    tr.score += up ? 20 : -20;
    tr.evidence.push(`20-day average ${up ? "above" : "below"} the 50-day.`);
  }
  if (isNum(ind.adx)) {
    const strong = ind.adx >= 25;
    tr.score *= strong ? 1.2 : ind.adx < 18 ? 0.6 : 1;
    tr.evidence.push(`ADX ${ind.adx}: ${strong ? "a strong trend" : ind.adx < 18 ? "no real trend — trend signals are weak" : "a moderate trend"}.`);
  }
  L.push(settle(tr));

  // ---- momentum
  const mo = lens("momentum", "Momentum", 0.9);
  if (isNum(ind.rsi14)) {
    const r = ind.rsi14;
    mo.score += r >= 55 && r < 70 ? 30 : r >= 70 ? 10 : r <= 45 && r > 30 ? -30 : r <= 30 ? -10 : 0;
    mo.evidence.push(`RSI ${r}${r >= 70 ? " — overbought: strong, but a chase" : r <= 30 ? " — oversold: weak, but stretched" : ""}.`);
  }
  if (isNum(ind.macdHist)) {
    mo.score += ind.macdHist > 0 ? 25 : -25;
    mo.evidence.push(`MACD histogram ${ind.macdHist > 0 ? "positive" : "negative"} (${ind.macdHist}).`);
  }
  if (isNum(ind.roc20)) {
    mo.score += ind.roc20 > 3 ? 20 : ind.roc20 < -3 ? -20 : 0;
    mo.evidence.push(`${ind.roc20 > 0 ? "+" : ""}${ind.roc20}% over 20 sessions.`);
  }
  L.push(settle(mo));

  // ---- measured odds
  const od = lens("odds", "Measured odds", 1.5);
  if (edge && edge.available) {
    const b = edge.best;
    if (b && (b.grade === "A" || b.grade === "B")) {
      const dir = b.side === "long" ? 1 : -1;
      od.score += dir * (b.grade === "A" ? 70 : 45);
      od.evidence.push(`Grade ${b.grade} ${b.kind} ${b.side}: ${b.winPct}% of ${b.n} similar days paid, ${b.expR > 0 ? "+" : ""}${b.expR}R on average after costs — backed by the forward test.`);
    } else if (b && b.grade === "C") {
      od.evidence.push(`Today looks favourable for a ${b.kind} ${b.side}, but the forward test does not back it (grade C).`);
    } else {
      od.evidence.push("No favourable reading: the days most like today did not pay after costs.");
    }
    if (edge.warning) {
      od.score -= 40;
      od.evidence.push(edge.warning);
    }
  } else {
    od.available = false;
    od.evidence.push(edge && edge.reason ? edge.reason : "Not measured yet.");
  }
  L.push(settle(od));

  // ---- habits
  const hb = lens("habits", "Habits", 0.7);
  if (profile && profile.available) {
    const t = profile.trend && profile.trend.now;
    hb.score += t === "uptrend" ? 30 : t === "downtrend" ? -30 : 0;
    hb.evidence.push(`Its trend by its own 1-year record: ${t || "unknown"}.`);
    const bo = profile.breakouts;
    if (bo && isNum(bo.followThroughPct) && bo.n >= 5) {
      // counted only when it is further from a coin toss than luck takes it (28 Dec 2026): 5 breakouts of 5 up to about 100 of 60
      const far = Math.abs(bo.followThroughPct - 50) >= 100 / Math.sqrt(bo.n);
      hb.score += !far ? 0 : bo.followThroughPct >= 60 ? 15 : bo.followThroughPct <= 40 ? -15 : 0;
      hb.evidence.push(`Its 20-day breakouts followed through ${bo.followThroughPct}% of the time (${bo.n} breakouts${far ? "" : ": too few to count"}).`);
    }
    (profile.facts || []).slice(1, 3).forEach((/** @type {string} */ f) => hb.evidence.push(f));
  } else {
    hb.available = false;
    hb.evidence.push("No behaviour profile yet.");
  }
  L.push(settle(hb));

  // ---- market
  const mk = lens("market", "Market backdrop", 0.8);
  if (market && market.tide && isNum(market.tide.score)) {
    mk.score += clamp(market.tide.score, -60, 60);
    mk.evidence.push(`Market tide ${market.tide.label || ""} (${market.tide.score > 0 ? "+" : ""}${market.tide.score}).`);
  } else {
    mk.available = false;
    mk.evidence.push("The market's state was not available.");
  }
  L.push(settle(mk));

  // ---- the knowledge base: the rules of the trade read against these numbers (market/situation.js) — RSI
  // against the strength of the trend, the volume behind a break, a price band close. It weighs only what
  // the lenses above do not (trend, the 200-day line, the 52-week range and the market are theirs); with
  // nothing directional to say it is shown for its context and weighs nothing.
  const kb = lens("knowledge", "Knowledge base", 0);
  try {
    const kc = require("./situation");
    const res = kc.check(
      /** @type {Parameters<typeof kc.check>[0]} */ (/** @type {unknown} */ (kc.fromDaily(/** @type {Parameters<typeof kc.fromDaily>[0]} */ (/** @type {unknown} */ ({ horizon: "swing", live: Boolean(sheet.price.live), price: sheet.price, indicators: ind, movingAverages: ma, week52: w52, liquidity: sheet.liquidity, circuit: sheet.circuit, market: market && market.tide && isNum(market.tide.score) ? market.tide.score : null }))))),
      { skip: ["trend-template", "week52", "market-tide"] },
    );
    if (isNum(res.vote)) {
      kb.weight = 0.6;
      kb.score = res.vote * 60;
    }
    const notes = /** @type {Shape[]} */ (res.notes);
    const order = notes.filter((n) => n.counts).concat(notes.filter((n) => !n.counts));
    for (const n of order.slice(0, 5)) kb.evidence.push(`${n.text} (${n.title})`);
    if (!kb.evidence.length) kb.evidence.push("No rule of the knowledge base speaks to these readings.");
  } catch (_) {
    kb.available = false;
    kb.evidence.push("The knowledge base could not be read.");
  }
  L.push(settle(kb));

  // ---- risk: it does not pick a direction, it limits how far to trust one
  const rk = lens("risk", "Risk", 0);
  let riskPenalty = 0;
  if (isNum(ind.atrPct)) {
    rk.evidence.push(`Moves ${ind.atrPct}% a day on average (ATR ${r2(atr)}).`);
    if (ind.atrPct > 4) {
      riskPenalty += 15;
      rk.evidence.push("High volatility: size small, stops wide.");
    }
  }
  const sup = (sheet.supports || []).find((x) => isNum(x.price) && x.price < last);
  const res = (sheet.resistances || []).find((x) => isNum(x.price) && x.price > last);
  if (res && atr && res.price - last < 0.6 * atr) {
    riskPenalty += 10;
    rk.evidence.push(`Resistance at ${r2(res.price)} is less than a day's move above: little room.`);
  }
  if (sheet.liquidity && isNum(sheet.liquidity.turnoverCr) && sheet.liquidity.turnoverCr < 5) {
    riskPenalty += 15;
    rk.evidence.push(`Thin trading (₹${sheet.liquidity.turnoverCr} Cr a day).`);
  }
  if (!rk.evidence.length) rk.evidence.push("Nothing unusual.");
  rk.view = riskPenalty >= 20 ? "bearish" : "neutral";
  L.push(rk);

  // ---- weigh it
  const used = L.filter((l) => l.available && l.weight > 0);
  const wsum = used.reduce((a, l) => a + l.weight, 0) || 1;
  let score = used.reduce((a, l) => a + l.score * l.weight, 0) / wsum;
  const bulls = used.filter((l) => l.view === "bullish").length;
  const bears = used.filter((l) => l.view === "bearish").length;
  const agreement = used.length ? Math.max(bulls, bears) / used.length : 0;
  const conflicts = used.filter((l) => (score > 0 && l.view === "bearish") || (score < 0 && l.view === "bullish")).map((l) => `${l.name}: ${l.evidence[0]}`);
  score = clamp(Math.round(score), -100, 100);
  let confidence = Math.round(clamp(Math.abs(score) * (0.5 + agreement / 2) - riskPenalty, 0, 100));

  // the measured odds are the only lens tested forward: without them a "buy" cannot be strong
  const oddsBack = od.available && od.view === "bullish";
  let call;
  if (score >= 35 && confidence >= 35) call = oddsBack ? "buy" : "watch";
  else if (score >= 15) call = "watch";
  else if (score <= -35) call = "avoid";
  else if (score <= -15) call = "caution";
  else call = "no-trade";
  if (!oddsBack && call === "watch" && score >= 35) confidence = Math.min(confidence, 55);

  // ---- the plan, from the stock's own levels
  let plan = null;
  if ((call === "buy" || call === "watch") && atr) {
    const pull = sup && last - sup.price > 1.2 * atr; // far above support: wait for a pullback
    const entry = /** @type {number} */ (call === "watch" && res ? onTick(res.price + 0.1 * atr) : pull ? onTick(sup.price + 0.25 * atr) : onTick(last));
    const stop = /** @type {number} */ (onTick(sup && sup.price < entry ? Math.min(sup.price - 0.25 * atr, entry - 0.8 * atr) : entry - 1.5 * atr));
    const risk = entry - stop;
    const tgts = (sheet.resistances || []).map((x) => x.price).filter((p) => isNum(p) && p > entry + 0.5 * risk).slice(0, 2).map(onTick);
    if (!tgts.length) tgts.push(onTick(entry + 2 * risk));
    plan = {
      how: call === "watch" && res ? `Only on a close above ${r2(res.price)}` : pull ? `On a pullback toward ${r2(sup.price)}` : "Near the current price",
      entry,
      stop,
      targets: tgts,
      riskPerShare: r2(risk),
      rewardToRisk: r2((Number(tgts[0]) - entry) / risk),
      invalidation: `A daily close below ${r2(stop)}.`,
    };
    // a trade whose first target barely pays for its stop is not worth taking yet
    if (plan.rewardToRisk < 1.5) {
      conflicts.unshift(`The first target is only ${plan.rewardToRisk}× the risk from this entry: too little reward for the stop. Wait for a better price or a breakout.`);
      confidence = Math.min(confidence, 40);
      if (call === "buy") call = "watch";
    }
  }

  /** @type {Record<string, string>} */ const WORD = { buy: "Buy", watch: "Watch for entry", "no-trade": "No trade", caution: "Caution", avoid: "Avoid" };
  const why =
    call === "buy"
      ? "Most lenses agree it is rising, and the measured odds — the one test done forward — back a long."
      : call === "watch"
        ? oddsBack
          ? "Leaning up, but not yet a clean entry."
          : "Leaning up, but the measured odds do not back a long yet: wait for the trigger."
        : call === "avoid"
          ? "Most lenses point down. Not a stock to buy now; holders may tighten stops."
          : call === "caution"
            ? "Leaning down. Better left alone until it repairs."
            : "The lenses do not agree on a direction. Doing nothing is a position.";
  return { available: true, call, label: WORD[call], score, confidence, agreement: Math.round(agreement * 100), why, lenses: L, conflicts: conflicts.slice(0, 4), plan, last: r2(last) };
}

module.exports = { buildDirection };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./service").MarketService>} MarketService */
/** @typedef {import("../riskguardian/profile").TableOut} TableOut */
/** @typedef {NonNullable<ReturnType<typeof lens>>} LensOut */
/** @typedef {{ price: { last: number, live?: boolean }, atr?: number, indicators?: Indicators, movingAverages?: { sma200?: number, ema20?: number, ema50?: number, ema200?: number }, week52?: Week52, circuit?: unknown, supports?: { price: number }[], resistances?: { price: number }[], swing?: { stance: string, score: number, conviction?: string }, longTerm?: { stance: string, checks?: string }, liquidity?: { turnoverCr: number } }} Sheet */
/** @typedef {{ rsi14?: number, macdHist?: number, roc20?: number, adx?: number, atrPct?: number, relVolume?: number, high20?: number, atr14?: number }} Indicators */
/** @typedef {{ positionPct?: number, low?: number, high?: number, fromHighPct?: number, fromLowPct?: number }} Week52 */
/** @typedef {{ grade: string, kind: string, side: string, winPct: number, n: number, expR: number }} Best */
/** @typedef {{ quality: string, sessions: number | null, asOf: number | null, pullbacks?: null, v?: string, symbol?: string, tf?: number, bars?: number, noise?: Noise, ripple?: TableOut, tod?: { b: number, n: number, tr50: number, tr80: number }[], weekday?: number[], trPct?: number, trPct20?: number, dayRange?: { p50: number, p80: number }, legs?: number, available?: boolean, drawdown?: { currentPct?: number }, trend?: { now?: string }, breakouts?: { n: number, followThroughPct?: number }, facts?: string[] }} Profile */
/** @typedef {{ up: TableOut, down: TableOut, all: TableOut }} Noise */
/** @typedef {{ sheet: Sheet | null, edge?: { available: boolean, best: Best | null, warning?: string | null, reason?: string } | null, profile?: Profile | null, market?: { tide?: { score?: number, label?: string } | null } | null }} BuildDirectionArgs */
/** @typedef {{ id: string, topic: string, title: string, stance: string, side: string, text: string, weight: number, counts: boolean }} Shape */
/** @typedef {{ available: boolean, call?: string, label?: string, score?: number, confidence?: number, agreement?: number, why?: string, lenses?: LensOut[], conflicts?: string[], plan?: Plan | null, last?: number, reason?: string }} BuildDirectionResult */
/** @typedef {{ how: string, entry: number, stop: number, targets: (number | null)[], riskPerShare: number | null, rewardToRisk: number, invalidation: string }} Plan */
