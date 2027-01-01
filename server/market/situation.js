"use strict";
// Knowledge checks: the desk's knowledge base (market/knowledge.js and market/kb/) applied to ONE stock's
// readings now. The encyclopedia says what VWAP, RSI, ADX, volume, gaps, the time of day, price bands,
// the VIX, costs and the masters' rules mean; this file turns those rules into checks on the numbers the
// desk already has. So every decision — the live scanner, the Top 10, the Advisor, a stock's direction
// and every AI forecast — can say which rules of the trade agree with a call, which argue against it,
// and which only ask for care.
//
// Each check gives a NOTE: { id, topic, title, stance, side, text, weight, counts }
//   topic    the knowledge-base topic the rule comes from (its title is shown with it)
//   stance   "for"      supports that side
//            "against"  argues against that side
//            "caution"  asks for care either way (size, timing, costs) — no direction
//            "info"     context worth knowing (a narrow CPR, a squeeze) — no direction
//   side     "long" | "short" | "both"
//   counts   true when the check reads something the desk's engines do not already weigh — the context
//            the textbook adds: RSI read against the strength of the trend, a stretch from VWAP, the
//            volume behind a break, a gap that fades, a chase, a leader in a weak market, a price band,
//            costs against the target. Only these move the knowledge VOTE, so no reading is counted
//            twice; the others are the textbook's reading of numbers the engines already score. A
//            caller that already scores one of these passes it in `skip`.
//
// The VOTE (−1 … +1, long minus short) is a small weight in the engines that take it, never a veto:
// what the desk has MEASURED on its own history outranks any textbook rule (see "honest-odds").
//
// Pure: no network, no clock (the minute is passed in), no AI, no order. A reading of evidence, not a
// promise and not advice.

const KB = require("./knowledge");

const { num, z1: r1, z2: r2, clamp, pct } = require("../figures");
const sg = (/** @type {number} */ x) => (num(x) ? `${x > 0 ? "+" : ""}${r2(x)}` : "—");
const TITLES = new Map(KB.ALL.map((t) => [t.id, t.title]));
/** @type {Record<string, string>} */ const OPPOSITE = { long: "short", short: "long" };

// minutes after 9:15 IST
const MIDDAY_FROM = 135; // 11:30
const MIDDAY_TO = 255; // 13:30
const LAST_ENTRY = 330; // 14:45

/**
 * The checks. Each reads the facts (all optional — a check whose facts are missing says nothing) and
 * returns { stance, side, text, weight? } or null.
 *
 * Facts: horizon ("intraday" | "swing"), live (the session is open and the numbers are live), minsIn
 * (minutes since 9:15), last, chgPct, gapPct, vsOpenPct, vsVwapPct, vsVwapAtr, rsi, adx, plusDI, minusDI,
 * relVol (volume so far against the usual by this time), relVolDaily (the last session's volume against
 * its average), orb ("above" | "below" | "inside" | "forming"), rangePos (0 = the day's low, 1 = its
 * high), squeeze, cprWidthPct, dailyTrend (1 | −1 | 0), vsEma20, vsEma50, vsEma200, toHi20Pct, toLo20Pct,
 * fromHi52Pct, fromLo52Pct, nr7, inside, closeLoc, rsNifty, market (the market's lean, −100…+100), vix,
 * atrPct (the daily range in %), turnoverCr, circuit ({ upper, lower, toUpperPct, toLowerPct }), plan
 * ({ side, entry, stop, t1 }), events (scheduled company events, in words).
 */
const CHECKS = [
  // ---------------------------------------------------------------- VWAP
  {
    id: "vwap-side",
    topic: "ind-vwap",
    run(/** @type {Shape} */ f) {
      if (!f.live || !num(f.vsVwapPct)) return null;
      if (f.vsVwapPct >= 0.15) return { stance: "for", side: "long", text: `Above VWAP (${sg(f.vsVwapPct)}%): the day's average buyer is in profit — the textbook's intraday line for longs.` };
      if (f.vsVwapPct <= -0.15) return { stance: "for", side: "short", text: `Below VWAP (${sg(f.vsVwapPct)}%): the day's average buyer is under water — the textbook's intraday line for shorts.` };
      return { stance: "info", side: "both", text: `On VWAP (${sg(f.vsVwapPct)}%): neither side is in control yet; the textbook waits for price to pick a side.` };
    },
  },
  {
    id: "vwap-stretch",
    topic: "ind-vwap",
    counts: true,
    weight: 1.5,
    run(/** @type {Shape} */ f) {
      if (!f.live) return null;
      const byAtr = num(f.vsVwapAtr);
      const far = byAtr ? Math.abs(/** @type {number} */ (f.vsVwapAtr)) >= 2 : num(f.vsVwapPct) && Math.abs(/** @type {number} */ (f.vsVwapPct)) >= 2.5;
      if (!far) return null;
      const up = Number(byAtr ? f.vsVwapAtr : f.vsVwapPct) > 0;
      const how = byAtr ? `${r1(Math.abs(/** @type {number} */ (f.vsVwapAtr)))} ATR` : `${r2(Math.abs(/** @type {number} */ (f.vsVwapPct)))}%`;
      return { stance: "against", side: up ? "long" : "short", text: `Stretched ${how} ${up ? "above" : "below"} VWAP: an entry this far out needs a wide stop and price often snaps back toward VWAP — the textbook waits for a pullback.` };
    },
  },
  // ---------------------------------------------------------------- RSI and ADX
  {
    id: "rsi-context",
    topic: "ind-rsi",
    counts: true,
    /** @returns {Shape2 | null} */
    run(/** @type {Shape} */ f) {
      if (!num(f.rsi) || !num(f.adx)) return null;
      const di = num(f.plusDI) && num(f.minusDI) ? f.plusDI - f.minusDI : null;
      if (f.rsi >= 70) {
        if (f.adx >= 25 && (di === null || di > 0)) return { stance: "for", side: "long", weight: 0.5, text: `RSI ${f.rsi} in a strong up-trend (ADX ${f.adx}): RSI stays overbought for long stretches in a trend — on its own it is no reason to short.` };
        if (f.adx < 20) return { stance: "against", side: "long", text: `RSI ${f.rsi} with no trend (ADX ${f.adx}): in a range an overbought RSI tends to fade — a long here buys the top of the range.` };
      }
      if (f.rsi <= 30) {
        if (f.adx >= 25 && (di === null || di < 0)) return { stance: "for", side: "short", weight: 0.5, text: `RSI ${f.rsi} in a strong down-trend (ADX ${f.adx}): RSI stays oversold for long stretches in a trend — on its own it is no reason to buy.` };
        if (f.adx < 20) return { stance: "against", side: "short", text: `RSI ${f.rsi} with no trend (ADX ${f.adx}): in a range an oversold RSI tends to bounce — a short here sells the bottom of the range.` };
      }
      return null;
    },
  },
  {
    id: "adx-regime",
    topic: "ind-adx",
    run(/** @type {Shape} */ f) {
      if (!num(f.adx)) return null;
      if (f.adx < 18) return { stance: "caution", side: "both", text: `ADX ${f.adx}: no trend — breakouts fail more often in a range; the textbook fades the range's edges or waits.` };
      if (f.adx >= 25 && num(f.plusDI) && num(f.minusDI)) {
        const up = f.plusDI > f.minusDI;
        return { stance: "for", side: up ? "long" : "short", text: `ADX ${f.adx} with ${up ? "+DI over −DI" : "−DI over +DI"}: a trend — the textbook trades with it, entering on pullbacks rather than against it.` };
      }
      return null;
    },
  },
  // ---------------------------------------------------------------- volume, breaks, the opening range
  {
    id: "break-volume",
    topic: "vol-analysis",
    counts: true,
    weight: 1.5,
    run(/** @type {Shape} */ f) {
      let side = null;
      let what = "";
      let vol = null;
      if (f.live && (f.orb === "above" || f.orb === "below")) {
        side = f.orb === "above" ? "long" : "short";
        what = f.orb === "above" ? "the opening-range high" : "the opening-range low";
        vol = f.relVol;
      } else if (num(f.toHi20Pct) && f.toHi20Pct <= 0) {
        side = "long";
        what = "its 20-day high";
        vol = f.live && num(f.relVol) ? f.relVol : f.relVolDaily;
      } else if (num(f.toLo20Pct) && f.toLo20Pct < 0) {
        side = "short";
        what = "its 20-day low";
        vol = f.live && num(f.relVol) ? f.relVol : f.relVolDaily;
      }
      if (!side || !num(vol)) return null;
      if (vol >= 1.5) return { stance: "for", side, text: `Through ${what} on ${r2(vol)}× its usual volume: heavy volume is the textbook's first test of a real break.` };
      if (vol < 0.8) return { stance: "against", side, text: `Through ${what} on only ${r2(vol)}× its usual volume: a break on thin volume is the classic false breakout.` };
      return null;
    },
  },
  {
    id: "opening-range",
    topic: "st-intraday",
    run(/** @type {Shape} */ f) {
      if (!f.live) return null;
      if (f.orb === "above") return { stance: "for", side: "long", text: "Above the opening-range high: the opening-range breakout, the textbook's first intraday set-up — its stop sits at the other side of the range." };
      if (f.orb === "below") return { stance: "for", side: "short", text: "Below the opening-range low: the opening-range breakdown, the textbook's first intraday set-up — its stop sits at the other side of the range." };
      if (f.orb === "inside") return { stance: "info", side: "both", text: "Inside the opening range: no break yet — the textbook waits for one, or fades the edges on a range day." };
      return null;
    },
  },
  // ---------------------------------------------------------------- the time of day
  {
    id: "time-of-day",
    topic: "time",
    run(/** @type {Shape} */ f) {
      if (!f.live || !num(f.minsIn) || f.horizon !== "intraday") return null;
      if (f.minsIn < 15) return { stance: "caution", side: "both", text: "The first 15 minutes: the opening range is still forming, spreads are wide and moves reverse — the textbook waits for 9:30." };
      if (f.minsIn >= MIDDAY_FROM && f.minsIn < MIDDAY_TO) return { stance: "caution", side: "both", text: "The midday lull (11:30 AM – 1:30 PM): volume thins and price chops — breakouts fail more often, so the textbook asks for a stronger reading or waits for the 1:30 PM pick-up." };
      if (f.minsIn >= LAST_ENTRY) return { stance: "caution", side: "both", text: "After 2:45 PM: too little time for a target before brokers square off intraday positions (3:25 PM) — the textbook starts nothing new and manages what is open." };
      return null;
    },
  },
  // ---------------------------------------------------------------- gaps and chasing
  {
    id: "gap",
    topic: "pa-gaps",
    counts: true,
    run(/** @type {Shape} */ f) {
      if (!f.live || !num(f.gapPct) || Math.abs(f.gapPct) < 1.5) return null;
      const up = f.gapPct > 0;
      if (num(f.minsIn) && f.minsIn < 30) return { stance: "caution", side: "both", text: `A ${sg(f.gapPct)}% gap: the textbook lets the first 15–30 minutes show whether it holds (gap-and-go) or starts to fill before trading it.` };
      if (!num(f.vsOpenPct)) return null;
      const holds = up ? f.vsOpenPct >= 0 : f.vsOpenPct <= 0;
      return holds
        ? { stance: "for", side: up ? "long" : "short", text: `A ${sg(f.gapPct)}% gap holding ${up ? "above" : "below"} the open (${sg(f.vsOpenPct)}% from it): a gap that holds is a gap-and-go — the textbook trades it the gap's way.` }
        : { stance: "against", side: up ? "long" : "short", text: `A ${sg(f.gapPct)}% gap fading from the open (${sg(f.vsOpenPct)}% from it): big gaps often fill part-way — the textbook does not chase the gap's side once it fades.` };
    },
  },
  {
    id: "round-number",
    topic: "tr-levels-hacks",
    run(/** @type {Shape} */ f) {
      if (!f.live || !num(f.last) || f.last <= 0) return null;
      const step = f.last < 200 ? 10 : f.last < 1000 ? 50 : f.last < 5000 ? 100 : 500;
      const near = Math.round(f.last / step) * step;
      const d = (Math.abs(f.last - near) / f.last) * 100;
      if (!(near > 0) || d > 0.12) return null;
      return { stance: "info", side: "both", text: `Price is within ${d.toFixed(2)}% of the round number ${near}: round numbers attract orders and are where moves stall or reverse, so the textbook takes profit a little sooner or waits for a clean break through it.` };
    },
  },
  {
    id: "climax",
    topic: "vol-analysis",
    counts: true,
    run(/** @type {Shape} */ f) {
      if (!f.live || !num(f.relVol) || f.relVol < 3 || !num(f.vsVwapAtr) || Math.abs(f.vsVwapAtr) < 2.5) return null;
      const up = f.vsVwapAtr > 0;
      return { stance: "against", side: up ? "long" : "short", text: `Volume at ${f.relVol.toFixed(1)}× the usual with price ${sg(f.vsVwapAtr)} ATRs ${up ? "above" : "below"} VWAP: a burst like this is often exhaustion rather than the start of a move — the textbook does not chase a climax, it waits for the first pullback to hold.` };
    },
  },
  {
    id: "chase",
    topic: "psy-biases",
    counts: true,
    run(/** @type {Shape} */ f) {
      if (!f.live || !num(f.chgPct) || !num(f.rangePos)) return null;
      if (f.chgPct >= 3 && f.rangePos >= 0.85) return { stance: "against", side: "long", text: `Already ${sg(f.chgPct)}% up and at the top of the day's range: buying here is the chase the textbook warns about (fear of missing out) — the risk is the whole way back to VWAP.` };
      if (f.chgPct <= -3 && f.rangePos <= 0.15) return { stance: "against", side: "short", text: `Already ${sg(f.chgPct)}% down and at the bottom of the day's range: shorting here is a chase — the risk is the whole way back to VWAP.` };
      return null;
    },
  },
  // ---------------------------------------------------------------- volatility and the day's type
  {
    id: "squeeze",
    topic: "ind-bollinger",
    run(/** @type {Shape} */ f) {
      if (!f.squeeze) return null;
      return { stance: "info", side: "both", text: "A Bollinger squeeze: volatility has contracted, and the next day is about 5% wider than usual (measured on 52 large NSE stocks since 2019), either way — the direction comes from the break, not from the squeeze." };
    },
  },
  {
    id: "narrow-range",
    topic: "m-shortterm",
    run(/** @type {Shape} */ f) {
      if (f.nr7) return { stance: "info", side: "both", text: "NR7, the narrowest daily range of seven sessions. Measured on 52 large NSE stocks since 2019: the next day stays about 5% smaller than usual, not larger, but a break of this day's high or low closes about 0.06% beyond it on average (0.04% on any day) — less than a round trip costs, so the break needs a second reason." };
      if (f.inside) return { stance: "info", side: "both", text: "An inside day (inside the previous day's range). Measured on 52 large NSE stocks since 2019: a break of its high or low closes about 0.08% beyond it on average, twice any other day's — still less than a round trip costs, so the break needs a second reason." };
      return null;
    },
  },
  {
    id: "cpr",
    topic: "st-daytypes",
    run(/** @type {Shape} */ f) {
      if (!num(f.cprWidthPct)) return null;
      if (f.cprWidthPct <= 0.25) return { stance: "info", side: "both", text: `A narrow CPR (${r2(f.cprWidthPct)}% wide): the textbook expects a trend day. Measured on 52 large NSE stocks since 2019 it is no sign of one (20 days in 100, as after any other day).` };
      if (f.cprWidthPct >= 0.8) return { stance: "info", side: "both", text: `A wide CPR (${r2(f.cprWidthPct)}% wide): yesterday closed far from the middle of its range. The textbook expects a range day; measured on 52 large NSE stocks since 2019 the day is about 5% wider than usual and trends as often as any other.` };
      return null;
    },
  },
  // ---------------------------------------------------------------- the bigger picture
  {
    id: "higher-timeframe",
    topic: "pa-timeframes",
    run(/** @type {Shape} */ f) {
      if (f.horizon !== "intraday") return null;
      const t = f.dailyTrend === 1 || f.dailyTrend === -1 ? f.dailyTrend : num(f.vsEma20) && num(f.vsEma50) ? (f.vsEma20 > 0 && f.vsEma50 > 0 ? 1 : f.vsEma20 < 0 && f.vsEma50 < 0 ? -1 : 0) : 0;
      if (t === 1) return { stance: "for", side: "long", text: "The daily chart is up (above its 20- and 50-day averages): the textbook trades the intraday chart in the direction of the higher time frame." };
      if (t === -1) return { stance: "for", side: "short", text: "The daily chart is down (below its 20- and 50-day averages): the textbook trades the intraday chart in the direction of the higher time frame." };
      return null;
    },
  },
  {
    id: "trend-template",
    topic: "m-minervini",
    run(/** @type {Shape} */ f) {
      if (!num(f.vsEma200)) return null;
      if (f.vsEma200 > 0 && num(f.vsEma50) && f.vsEma50 > 0) return { stance: "for", side: "long", text: "Above its 50- and 200-day averages: the long-term trend is up — the trend template that Minervini- and O'Neil-style buying starts from." };
      if (f.vsEma200 < 0) return { stance: "against", side: "long", text: `Below its 200-day average (${sg(f.vsEma200)}%): trend-following buyers (Minervini, O'Neil) do not buy a stock in a long-term down-trend.` };
      return null;
    },
  },
  {
    id: "week52",
    topic: "m-oneil",
    run(/** @type {Shape} */ f) {
      if (num(f.fromHi52Pct) && f.fromHi52Pct >= -3 && (!num(f.vsEma50) || f.vsEma50 > 0) && f.horizon === "intraday") return { stance: "info", side: "both", text: `Within ${r2(Math.abs(f.fromHi52Pct))}% of its 52-week high: swing traders buy strength near highs (O'Neil, Darvas). For a trade within the day it is no help: on 52 large NSE stocks since 2019, those within 2% of the high did 0.07% worse than the others from open to close.` };
      if (num(f.fromHi52Pct) && f.fromHi52Pct >= -3 && (!num(f.vsEma50) || f.vsEma50 > 0)) return { stance: "for", side: "long", text: `Within ${r2(Math.abs(f.fromHi52Pct))}% of its 52-week high: leaders make new highs — O'Neil and Darvas bought strength near highs, where few trapped sellers wait above.` };
      if (num(f.fromLo52Pct) && f.fromLo52Pct <= 3 && (!num(f.vsEma50) || f.vsEma50 < 0)) return { stance: "against", side: "long", text: `Within ${r2(Math.abs(f.fromLo52Pct))}% of its 52-week low: buying here is catching a falling knife — the masters buy strength, not weakness.` };
      return null;
    },
  },
  {
    id: "market-tide",
    topic: "regime",
    run(/** @type {Shape} */ f) {
      if (!num(f.market)) return null;
      if (f.market <= -40) return { stance: "against", side: "long", text: `The market leans down (${sg(f.market)}): most stocks move with the market (O'Neil's "M") — a long fights the tide and needs stronger evidence.` };
      if (f.market >= 40) return { stance: "against", side: "short", text: `The market leans up (${sg(f.market)}): most stocks move with the market — a short fights the tide and needs stronger evidence.` };
      return null;
    },
  },
  {
    id: "leader",
    topic: "selection",
    counts: true,
    run(/** @type {Shape} */ f) {
      if (!num(f.rsNifty) || !num(f.market) || !num(f.chgPct)) return null;
      if (f.market <= -20 && f.rsNifty >= 1 && f.chgPct > 0) return { stance: "for", side: "long", text: `Up ${sg(f.chgPct)}% while the market leans down: strength against a weak market marks a leader — the textbook's first list for longs when the market turns.` };
      if (f.market >= 20 && f.rsNifty <= -1 && f.chgPct < 0) return { stance: "for", side: "short", text: `Down ${sg(f.chgPct)}% while the market leans up: weakness against a strong market marks a laggard — the textbook's list for shorts.` };
      return null;
    },
  },
  {
    id: "close-location",
    topic: "pa-candles",
    run(/** @type {Shape} */ f) {
      if (f.live || !num(f.closeLoc) || !num(f.relVolDaily) || f.relVolDaily < 1.5) return null;
      if (f.closeLoc >= 0.8) return { stance: "for", side: "long", text: `Closed in the top fifth of its range on ${r2(f.relVolDaily)}× its usual volume: buyers were in control into the close.` };
      if (f.closeLoc <= 0.2) return { stance: "for", side: "short", text: `Closed in the bottom fifth of its range on ${r2(f.relVolDaily)}× its usual volume: sellers were in control into the close.` };
      return null;
    },
  },
  // ---------------------------------------------------------------- risk, size, costs, rules
  {
    id: "vix",
    topic: "in-indices",
    run(/** @type {Shape} */ f) {
      if (!num(f.vix)) return null;
      if (f.vix >= 20) return { stance: "caution", side: "both", text: `India VIX ${r2(f.vix)}: the market expects wide swings — the textbook keeps the rupee risk the same, which means a wider stop and fewer shares.` };
      if (f.vix <= 11) return { stance: "info", side: "both", text: `India VIX ${r2(f.vix)}: a calm market — moves tend to travel less, so nearer targets.` };
      return null;
    },
  },
  {
    id: "volatility",
    topic: "risk-sizing",
    run(/** @type {Shape} */ f) {
      if (!num(f.atrPct)) return null;
      if (f.atrPct > 4) return { stance: "caution", side: "both", text: `Moves ${r2(f.atrPct)}% a day on average: size by the stop's distance — the same rupee risk buys fewer shares.` };
      if (f.horizon === "intraday" && f.atrPct < 0.8) return { stance: "caution", side: "both", text: `Moves only ${r2(f.atrPct)}% a day on average: a quiet stock's intraday move may not cover charges and slippage.` };
      return null;
    },
  },
  {
    id: "liquidity",
    topic: "in-execution",
    run(/** @type {Shape} */ f) {
      if (!num(f.turnoverCr) || f.turnoverCr >= 50) return null;
      return { stance: "caution", side: "both", text: `About ₹${Math.round(f.turnoverCr)} crore traded a day: in a thin stock spreads and slippage take a larger share — limit orders and a smaller size.` };
    },
  },
  {
    id: "price-band",
    topic: "in-bands",
    counts: true,
    weight: 2,
    run(/** @type {Shape} */ f) {
      const c = /** @type {VerdictCircuit | null | undefined} */ (f.circuit);
      if (!c) return null;
      if (num(c.toUpperPct) && c.toUpperPct >= 0 && c.toUpperPct < 2) return { stance: "against", side: "long", text: `Only ${r2(c.toUpperPct)}% below its upper price band (${c.upper}): the band caps the rise, leaving a long little room — and a short is trapped if it locks there (no sellers at the band).` };
      if (num(c.toLowerPct) && c.toLowerPct <= 0 && c.toLowerPct > -2) return { stance: "against", side: "short", text: `Only ${r2(Math.abs(c.toLowerPct))}% above its lower price band (${c.lower}): the band caps the fall, leaving a short little room — and a long is trapped if it locks there (no buyers at the band).` };
      return null;
    },
  },
  {
    // whether a trade pays at all, not which way the stock goes: shown, never counted in the vote
    id: "costs",
    topic: "costs",
    weight: 1.5,
    run(/** @type {Shape} */ f) {
      const p = f.plan;
      if (f.horizon !== "intraday" || !p || !num(p.entry) || !num(p.t1) || p.entry <= 0 || !OPPOSITE[p.side]) return null;
      const rewardPct = (Math.abs(p.t1 - p.entry) / p.entry) * 100;
      if (rewardPct >= 0.35) return null;
      return { stance: "against", side: p.side, text: `The first target is only ${r2(rewardPct)}% away: brokerage, STT, exchange charges, GST, stamp duty and slippage (about 0.1% a round trip, more on small orders) take a large share of a move this small.` };
    },
  },
  {
    id: "reward-risk",
    topic: "risk-expectancy",
    run(/** @type {Shape} */ f) {
      const p = f.plan;
      if (!p || !num(p.entry) || !num(p.stop) || !num(p.t1)) return null;
      const risk = Math.abs(p.entry - p.stop);
      if (!risk) return null;
      const rr = Math.abs(p.t1 - p.entry) / risk;
      if (rr >= 1.45) return null; // a 1.5R target rounded to the tick is still 1.5R
      return { stance: "caution", side: "both", text: `The first target is ${r2(rr)}× the risk: below 1.5× a plan must win more than ${Math.round(100 / (1 + rr))}% of the time just to break even, before costs.` };
    },
  },
  {
    id: "event",
    topic: "st-news",
    run(/** @type {Shape} */ f) {
      const list = Array.isArray(f.events) ? f.events.map((e) => (typeof e === "string" ? e : JSON.stringify(e))) : [];
      const hit = list.find((e) => /result|earning|board meeting|dividend|bonus|split|agm|record date|buyback/i.test(e));
      if (!hit) return null;
      return { stance: "caution", side: "both", text: `A company event is scheduled (${hit.slice(0, 90)}): results and corporate actions can gap the price past any stop — the textbook trades smaller or stands aside into the event.` };
    },
  },
];

/** @type {Record<string, number>} */ const STANCE_ORDER = { against: 0, caution: 1, for: 2, info: 3 };

/**
 * Every check that has something to say about these facts, and the knowledge vote.
 * @param skip  ids of checks the caller already scores: still shown, never counted
 * Returns { notes, vote (−1…+1 or null when nothing counted), long, short, cautions, voteWhy }
 */
function check(/** @type {Shape} */ facts, /** @type {{ skip?: string[] }} */ { skip = [] } = {}) {
  /** @type {Partial<NonNullable<typeof facts>>} */ const f = facts || {};
  /** @type {Shape2[]} */ const notes = [];
  for (const c of CHECKS) {
    let r = null;
    try {
      r = c.run(f);
    } catch (_) {
      r = null; // a check that cannot read its facts says nothing
    }
    if (!r || !r.text) continue;
    const directional = (r.stance === "for" || r.stance === "against") && (r.side === "long" || r.side === "short");
    notes.push({ id: c.id, topic: c.topic, title: TITLES.get(c.topic) || c.topic, stance: r.stance, side: r.side, text: r.text, weight: num(/** @type {{ weight?: number }} */ (r).weight) ? /** @type {{ weight?: number }} */ (r).weight : num(c.weight) ? c.weight : 1, counts: Boolean(c.counts) && directional && !skip.includes(c.id) });
  }
  let long = 0;
  let short = 0;
  for (const n of notes) {
    if (!n.counts) continue;
    const v = n.stance === "for" ? n.weight : -Number(n.weight);
    if (n.side === "long") long += Number(v);
    else short += Number(v);
  }
  const counted = notes.filter((/** @type {Shape2} */ n) => n.counts);
  const vote = counted.length ? r2(clamp((long - short) / 3, -1, 1)) : null;
  // the reason in words: the counted notes that push the way the vote points, the heaviest first
  const way = num(vote) && vote !== 0 ? (vote > 0 ? "long" : "short") : null;
  const pushing = way ? counted.filter((/** @type {Shape2} */ n) => (n.side === way && n.stance === "for") || (n.side === OPPOSITE[way] && n.stance === "against")).sort((/** @type {Shape2} */ a, /** @type {Shape2} */ b) => Number(b.weight) - Number(a.weight)) : [];
  notes.sort((/** @type {Shape2} */ a, /** @type {Shape2} */ b) => STANCE_ORDER[a.stance] - STANCE_ORDER[b.stance] || Number(b.counts) - Number(a.counts) || Number(b.weight) - Number(a.weight));
  return {
    notes,
    vote,
    long: r1(long),
    short: r1(short),
    cautions: notes.filter((/** @type {Shape2} */ n) => n.stance === "caution").length,
    voteWhy: pushing.length ? `the knowledge base: ${pushing.slice(0, 2).map((/** @type {Shape2} */ n) => n.text.split(":")[0]).join("; ")}` : "",
  };
}

/** The notes as they bear on one side: what agrees, what argues against, what asks for care, the context. */
function forSide(/** @type {Result} */ result, /** @type {string} */ side) {
  const notes = (result && result.notes) || [];
  const other = OPPOSITE[side];
  return {
    agree: notes.filter((/** @type {Shape2} */ n) => n.stance === "for" && n.side === side).concat(notes.filter((/** @type {Shape2} */ n) => n.stance === "against" && n.side === other)),
    against: notes.filter((/** @type {Shape2} */ n) => n.stance === "against" && n.side === side).concat(notes.filter((/** @type {Shape2} */ n) => n.stance === "for" && n.side === other)),
    cautions: notes.filter((/** @type {Shape2} */ n) => n.stance === "caution"),
    info: notes.filter((/** @type {Shape2} */ n) => n.stance === "info"),
  };
}

/** A short form for an engine's output or a screen: at most `limit` notes, the fields a reader needs. */
function brief(/** @type {Result} */ result, /** @type {{ limit?: number }} */ { limit = 6 } = {}) {
  if (!result || !result.notes.length) return null;
  return {
    vote: result.vote,
    cautions: result.cautions,
    notes: result.notes.slice(0, limit).map((n) => ({ id: n.id, topic: n.topic, title: n.title, stance: n.stance, side: n.side, text: n.text })),
  };
}

const HOW = "KNOWLEDGE CHECKS: the desk's knowledge base (the rules of the Indian market, indicators, price action, volume, strategies, risk, costs and the masters' documented methods) applied to this stock's readings now. Each check says which side it supports or argues against, or asks for care, and which topic it comes from. Weigh them with the trading-skills file and the measured records; where the desk's own measurement disagrees with a textbook rule, the measurement wins. Say which checks you relied on, and answer every check that argues against your call — never treat a rule as a promise.";

/**
 * What an AI request is given: the instructions, the checks, and the full rules of the topics behind the
 * checks that matter most (so the model reads the knowledge, not only a one-line summary of it).
 */
function forAi(/** @type {Result} */ result, /** @type {{ maxTopicChars?: number }} */ { maxTopicChars = 2400 } = {}) {
  if (!result || !result.notes.length) return null;
  /** @type {string[]} */ const order = [];
  for (const n of result.notes) if (n.stance !== "info" && !order.includes(/** @type {string} */ (n.topic))) order.push(/** @type {string} */ (n.topic));
  for (const n of result.notes) if (!order.includes(/** @type {string} */ (n.topic))) order.push(/** @type {string} */ (n.topic));
  /** @type {string[]} */ const topics = [];
  let used = 0;
  for (const id of order) {
    const t = KB.ALL.find((x) => x.id === id);
    if (!t) continue;
    const text = `${t.title}: ${t.rules.join(" ")}`;
    if (used + text.length > maxTopicChars) continue;
    topics.push(text);
    used += text.length;
  }
  return {
    how: HOW,
    vote: result.vote,
    checks: result.notes.map((/** @type {Shape2} */ n) => ({ stance: n.stance, side: n.side, says: n.text, from: n.title })),
    rules: topics,
  };
}

/* ------------------------------------------------------------------------------- adapters */

/**
 * From the live scanner's readings (market/scan.js features).
 * @returns {Shape}
 */
function fromScan(/** @type {Shape3} */ f, /** @type {{ market?: { score?: number | null } | null, vix?: number | null, plan?: PlanOut | null }} */ { market = null, vix = null, plan = null } = {}) {
  if (!f) return {};
  const pv = f.pivots;
  return {
    horizon: "intraday",
    live: true,
    minsIn: f.minsIn,
    last: f.last,
    chgPct: f.chgPct,
    gapPct: f.gapPct,
    vsOpenPct: r2(pct(f.last, f.dayOpen)),
    vsVwapPct: f.vsVwapPct,
    vsVwapAtr: f.vsVwapAtr,
    rsi: f.rsi,
    adx: f.adx,
    plusDI: f.plusDI,
    minusDI: f.minusDI,
    relVol: f.relVol,
    orb: f.orb,
    rangePos: f.rangePos,
    squeeze: f.squeeze,
    cprWidthPct: pv && num(pv.cprTop) && num(pv.cprBottom) && num(f.last) && f.last > 0 ? r2((Math.abs(pv.cprTop - pv.cprBottom) / f.last) * 100) : null,
    dailyTrend: f.dailyTrend,
    rsNifty: f.rsNifty,
    market: market && num(market.score) ? market.score : null,
    vix: num(vix) ? vix : null,
    turnoverCr: f.turnoverCr,
    plan: plan || null,
  };
}

/** From the Top 10's daily and live features (market/picks.js). */
function fromPick(/** @type {DailyFeaturesOut} */ df, /** @type {LiveFeaturesOut | null} */ lf, /** @type {Ctx} */ ctx = {}) {
  /** @type {Partial<NonNullable<typeof df>>} */ const d = df || {};
  /** @type {Partial<LiveFeaturesOut>} */ const l = (ctx.live && lf) || {};
  const live = Boolean(ctx.live && lf);
  return {
    horizon: "intraday",
    live,
    minsIn: live && num(ctx.minutesIn) ? ctx.minutesIn : null,
    last: num(l.last) ? l.last : d.close,
    chgPct: live ? l.changePct : null,
    gapPct: live ? l.gapPct : null,
    vsOpenPct: live ? l.vsOpenPct : null,
    vsVwapPct: live ? l.vsVwapPct : null,
    rangePos: live ? l.rangePos : null,
    relVol: live ? l.relVolNow : null,
    relVolDaily: d.relVol,
    rsi: d.rsi14,
    vsEma20: d.vsEma20,
    vsEma50: d.vsEma50,
    vsEma200: d.vsEma200,
    toHi20Pct: d.toHi20Pct,
    toLo20Pct: d.toLo20Pct,
    fromHi52Pct: d.fromHi52Pct,
    fromLo52Pct: d.fromLo52Pct,
    nr7: d.nr7,
    inside: d.inside,
    closeLoc: d.closeLoc,
    atrPct: d.atrPct,
    turnoverCr: d.turnoverCr,
    rsNifty: live && num(l.changePct) && num(ctx.niftyChangePct) ? r2(l.changePct - ctx.niftyChangePct) : null,
    market: live && ctx.tide && num(ctx.tide.score) ? ctx.tide.score : null,
  };
}

/**
 * From a stock's daily analysis (market/analyze.js): the research sheet, the AI brief's `daily` part, or
 * the analysis itself — whichever the caller has.
 * @param x - { price, indicators, movingAverages, week52, liquidity, circuit, session, market, vix, plan, events }
 */
function fromDaily(/** @type {Shape4} */ x = /** @type {Shape4} */ ({})) {
  /** @type {Partial<NonNullable<typeof x.price>>} */ const p = x.price || {};
  /** @type {Partial<NonNullable<typeof x.indicators>>} */ const ind = x.indicators || {};
  /** @type {Partial<NonNullable<typeof x.movingAverages>>} */ const ma = x.movingAverages || {};
  /** @type {Partial<NonNullable<typeof x.week52>>} */ const w = x.week52 || {};
  const last = num(p.last) ? p.last : null;
  const live = Boolean(x.live);
  const ses = x.session || null;
  const minsIn = ses && typeof ses.ist === "string" && /^\d{2}:\d{2}$/.test(ses.ist) ? Number(ses.ist.slice(0, 2)) * 60 + Number(ses.ist.slice(3)) - 555 : null;
  const range = num(p.dayHigh) && num(p.dayLow) && p.dayHigh > p.dayLow ? p.dayHigh - p.dayLow : null;
  return {
    horizon: x.horizon || "swing",
    live,
    minsIn: live && num(minsIn) ? clamp(minsIn, 0, 375) : null,
    last,
    chgPct: live ? r2(pct(last, p.prevClose)) : null,
    gapPct: live ? r2(pct(p.open, p.prevClose)) : null,
    vsOpenPct: live ? r2(pct(last, p.open)) : null,
    vsVwapPct: live && num(x.vwap) ? r2(pct(last, /** @type {number} */ (x.vwap))) : null,
    rangePos: live && range ? r2((Number(last) - Number(p.dayLow)) / range) : null,
    rsi: ind.rsi14,
    adx: ind.adx,
    plusDI: ind.plusDI,
    minusDI: ind.minusDI,
    relVolDaily: ind.relVolume,
    vsEma20: r2(pct(last, ma.ema20)),
    vsEma50: r2(pct(last, ma.ema50)),
    vsEma200: r2(pct(last, num(ma.sma200) ? ma.sma200 : ma.ema200)),
    toHi20Pct: r2(pct(ind.high20, last)),
    toLo20Pct: r2(pct(last, ind.low20)),
    fromHi52Pct: num(w.fromHighPct) ? w.fromHighPct : r2(pct(last, w.high)),
    fromLo52Pct: num(w.fromLowPct) ? w.fromLowPct : r2(pct(last, w.low)),
    atrPct: ind.atrPct,
    turnoverCr: x.liquidity ? (num(x.liquidity.avgTurnoverCr) ? x.liquidity.avgTurnoverCr : x.liquidity.turnoverCr) : null,
    circuit: x.circuit || null,
    market: num(x.market) ? x.market : null,
    rsNifty: num(x.rsNifty) ? x.rsNifty : null,
    vix: num(x.vix) ? x.vix : null,
    plan: x.plan || null,
    events: x.events || null,
  };
}

/**
 * From the desk verdict (market/verdict.js) with its live call (market/intraday.js): what the co-pilot, the
 * AI Live analysts, the coach and the exit advisor see of a stock in the session.
 * @param market the market's tide score (−100…+100); vix the India VIX; niftyChangePct the NIFTY today
 * @returns {Shape}
 */
function fromVerdict(/** @type {Shape5} */ v, /** @type {{ market?: number | null, vix?: number | null, niftyChangePct?: number | null, plan?: PlanOut | null }} */ { market = null, vix = null, niftyChangePct = null, plan = null } = {}) {
  if (!v || v.available === false) return {};
  const day = v.day && v.day.available ? v.day : null;
  /** @type {Partial<NonNullable<NonNullable<typeof day>["movement"]>>} */ const m = (day && day.movement) || {};
  const ses = day ? day.session : null;
  const live = Boolean(day && ses && ses.open);
  const minsIn = live && typeof /** @type {SessionAtOut} */ (ses).ist === "string" && /^\d{2}:\d{2}$/.test(/** @type {SessionAtOut} */ (ses).ist) ? clamp(Number(/** @type {SessionAtOut} */ (ses).ist.slice(0, 2)) * 60 + Number(/** @type {SessionAtOut} */ (ses).ist.slice(3)) - 555, 0, 375) : null;
  const last = num(m.last) ? m.last : v.last;
  const orb = live && num(m.orHigh) && num(m.orLow) && num(minsIn) ? (minsIn < 15 ? "forming" : Number(last) > m.orHigh ? "above" : Number(last) < m.orLow ? "below" : "inside") : null;
  const atr = v.movement && num(v.movement.atr) ? v.movement.atr : null;
  return {
    horizon: "intraday",
    live,
    minsIn,
    last,
    chgPct: live ? m.changePct : null,
    gapPct: live ? m.gapPct : null,
    vsOpenPct: live ? m.fromOpenPct : null,
    vsVwapPct: live ? m.vsVwapPct : null,
    rangePos: live && num(m.dayPosPct) ? r2(m.dayPosPct / 100) : null,
    relVol: live ? m.volumePace : null,
    orb,
    dailyTrend: v.direction === "bullish" ? 1 : v.direction === "bearish" ? -1 : 0,
    atrPct: atr && num(last) && last > 0 ? r2((atr / last) * 100) : null,
    circuit: v.circuit || null,
    market: num(market) ? market : null,
    vix: num(vix) ? vix : null,
    rsNifty: live && num(m.changePct) && num(niftyChangePct) ? r2(m.changePct - niftyChangePct) : null,
    plan: plan || null,
  };
}

/**
 * The India context (market/context.js) as the facts above take it.
 * @returns {{ market: number | null, vix: number | null, niftyChangePct: number | null }}
 */
function marketOf(/** @type {Shape6 | null} */ c) {
  if (!c) return /** @type {ReturnType<typeof marketOf>} */ ({});
  return {
    market: c.tide && num(c.tide.score) ? c.tide.score : null,
    vix: c.vix && num(c.vix.last) ? c.vix.last : c.indiaVix && num(c.indiaVix.last) ? c.indiaVix.last : null,
    niftyChangePct: c.nifty && num(c.nifty.changePct) ? c.nifty.changePct : null,
  };
}

/**
 * From the AI brief of one stock (ai/service.js brief()): its daily reading plus the live session.
 * @returns {Shape}
 */
function fromBrief(/** @type {Shape7} */ b, /** @type {{ horizon?: string, plan?: PlanOut | null }} */ { horizon = "intraday", plan = null } = {}) {
  if (!b) return {};
  /** @type {Partial<NonNullable<typeof b.daily>>} */ const d = b.daily || {};
  /** @type {Partial<NonNullable<typeof d.levels>>} */ const lv = d.levels || {};
  const tape = b.todayTape5min && Array.isArray(b.todayTape5min.rows) ? b.todayTape5min.rows : [];
  const vwap = tape.length ? tape[tape.length - 1][6] : null;
  const m = b.indianMarket || null;
  const nifty = m && m.nifty ? m.nifty : null;
  const live = Boolean(b.price && b.price.live && b.session && b.session.open);
  const facts = fromDaily({
    horizon,
    live,
    price: b.price,
    indicators: d.indicators,
    movingAverages: lv.movingAverages,
    week52: lv.week52,
    liquidity: d.liquidity,
    circuit: b.circuit,
    session: b.session,
    vwap,
    market: m && m.tide && num(m.tide.score) ? m.tide.score : null,
    vix: m && m.indiaVix && num(m.indiaVix.last) ? m.indiaVix.last : null,
    plan,
    events: b.companyNews && b.companyNews.scheduled ? b.companyNews.scheduled : null,
  });
  if (live && nifty && num(nifty.changePct) && num(facts.chgPct)) facts.rsNifty = r2(facts.chgPct - nifty.changePct);
  const pv = /** @type {Record<string, number> | undefined} */ (/** @type {unknown} */ (lv.pivots));
  if (pv && num(pv.cprTop) && num(pv.cprBottom) && num(facts.last) && facts.last > 0) /** @type {Shape} */ (facts).cprWidthPct = r2((Math.abs(pv.cprTop - pv.cprBottom) / facts.last) * 100);
  return facts;
}

/** Several sets of facts as one: a later set's value wins wherever it has one (null and undefined never do). */
function merge(/** @type {(FromVerdictOut | FromDailyOut | null)[]} */ ...list) {
  /** @type {Record<string, any>} */ const out = {};
  for (const f of list) for (const [k, x] of Object.entries(f || {})) if (x !== null && x !== undefined) out[k] = x;
  return out;
}

/**
 * For an AI request about a stock in the session: the checks from its verdict and the India context, with
 * the rules behind them (null when nothing speaks, or the facts cannot be read).
 */
function forVerdict(/** @type {Shape5} */ v, /** @type {Shape6 | null} */ india = null, /** @type {{ plan?: PlanOut | null }} */ opts = {}) {
  try {
    return forAi(check(fromVerdict(v, { ...marketOf(india), ...opts })), { maxTopicChars: 1800 });
  } catch (_) {
    return null;
  }
}

module.exports = { CHECKS, check, forSide, brief, forAi, forVerdict, merge, fromScan, fromPick, fromDaily, fromBrief, fromVerdict, marketOf, HOW };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./service").MarketService>} MarketService */
/** @typedef {import("../ai/journal").SummarizeOut} SummarizeOut */
/** @typedef {import("../types/records").Stored} ReadCue */
/** @typedef {import("../types/records").Stored} ReadSBINItem */
/** @typedef {import("../evidence").BriefOut} BriefOut2 */
/** @typedef {import("./analyze").LevelsMovingAverages} LevelsMovingAverages */
/** @typedef {import("./analyze").LevelsPivots} LevelsPivots */
/** @typedef {import("./analyze").LevelsResistance} LevelsResistance */
/** @typedef {import("./analyze").LevelsSupport} LevelsSupport */
/** @typedef {import("./analyze").LevelsWeek52} LevelsWeek52 */
/** @typedef {import("./analyze").ReturnsTableOut} ReturnsTableOut */
/** @typedef {import("./intraday").SessionAtOut} SessionAtOut */
/** @typedef {import("./intraday").TapeBar} TapeBar */
/** @typedef {import("./picks").DailyFeaturesOut} DailyFeaturesOut */
/** @typedef {import("./picks").LiveFeaturesOut} LiveFeaturesOut */
/** @typedef {import("./scan").DailyContextPivots} DailyContextPivots */
/** @typedef {import("./scan").PlanOut} PlanOut */
/** @typedef {import("./standing").StandingOut} StandingOut */
/** @typedef {import("./verdict").FrameOut} FrameOut */
/** @typedef {import("./verdict").VerdictCircuit} VerdictCircuit */
/** @typedef {import("./verdict").VerdictIntraday} VerdictIntraday */
/** @typedef {import("./verdict").VerdictMovement} VerdictMovement */
/** @typedef {import("./verdict").VerdictPicture} VerdictPicture */
/** @typedef {import("./verdict").VerdictSwing} VerdictSwing */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof brief>>["notes"]>[number]} BriefNote */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof forAi>>["checks"]>[number] & { reading?: string, verdict?: string }} ForAiCheck */
/** @typedef {NonNullable<ReturnType<typeof brief>>} BriefOut */
/** @typedef {{ horizon?: string, live?: boolean, minsIn?: number | null, last?: number | null, chgPct?: number | null, gapPct?: number | null, vsOpenPct?: number | null, vsVwapPct?: number | null, rangePos?: number | null, relVol?: number | null, relVolDaily?: number, rsi?: number, vsEma20?: number | null, vsEma50?: number | null, vsEma200?: number | null, toHi20Pct?: number | null, toLo20Pct?: number | null, fromHi52Pct?: number | null, fromLo52Pct?: number | null, nr7?: boolean, inside?: boolean, closeLoc?: number, atrPct?: number | null, turnoverCr?: number | null, rsNifty?: number | null, market?: number | null, adx?: number, plusDI?: number, minusDI?: number, circuit?: string | VerdictCircuit | null, vix?: number | null, plan?: PlanOut | null, events?: number | string[] | null, cprWidthPct?: number | null, orb?: string | null, dailyTrend?: number | null, vsVwapAtr?: number, squeeze?: boolean }} Shape */
/** @typedef {{ id?: string, topic?: string, title?: string, stance: string, side: string, text: string, weight?: number, counts?: boolean }} Shape2 */
/** @typedef {{ notes: Shape2[], vote: number | null, long: number, short: number, cautions: number, voteWhy: string }} Result */
/** @typedef {{ ready: boolean, symbol: string, at: number, last: number, prevClose: number, chgPct: number, gapPct: number, dayOpen: number, dayHigh: number, dayLow: number, rangePos: number, vwap: number, vsVwapPct: number, vsVwapAtr: number, ema9: number, ema21: number, ema9Slope: number, rsi: number, macdHist: number, macdHistPrev: number, supertrend: number, supertrendLine: number, adx: number, plusDI: number, minusDI: number, atr5: number, dayAtr: number | null, atrPct: number, bbPctB: number, bbWidth: number, squeeze: boolean, orh: number | null, orl: number | null, orb: string, pdh: number | null, pdl: number | null, pdc: number | null, pivots: DailyContextPivots | null, relVol: number | null, dayVol: number, rsNifty: number | null, rs30: number | null, ret30: number, roc3: number, bookBuyPct: number | null, swingLow: number, swingHigh: number, turnoverCr: number | null, dailyTrend: number | null, dailyRsi: number | null, bars: number, todayBars: number, minsIn: number, tickAge: number, setups: Setup[], knowledge?: Result }} Shape3 */
/** @typedef {{ id: string, name: string, side: string, entry: number, stop: number, target: number, risk: number, rr: number, quality: number, why: string, again?: boolean }} Setup */
/** @typedef {{ world?: World | null, live?: boolean, niftyRet20?: number, sector?: { name: string, vsNiftyPct: number } | null, news?: News | null, niftyChangePct?: number, tide?: { score: number, label?: string } | null, minutesIn?: number | null }} Ctx */
/** @typedef {{ score: number, word: string, firm: boolean, proven?: boolean, headline?: string }} World */
/** @typedef {{ sentiment: number, high: boolean, mentions: number, title: string }} News */
/** @typedef {{ horizon: string, live?: boolean, price: Price, indicators?: Indicators, movingAverages?: LevelsMovingAverages, week52?: LevelsWeek52, liquidity?: { avgTurnoverCr?: number, avgVolume20?: number, turnoverCr?: number }, circuit?: VerdictCircuit, session?: SessionAtOut, vwap?: number | string | null, market?: number | null, vix?: number | null, rsNifty?: number | null, plan?: PlanOut | null, events?: string[] | null }} Shape4 */
/** @typedef {{ last: number, live?: boolean, prevClose?: number, open?: number, dayHigh?: number, dayLow?: number }} Price */
/** @typedef {{ rsi14?: number, rsi2?: number, macd?: number, macdSignal?: number, macdHist?: number, adx?: number, plusDI?: number, minusDI?: number, stochK?: number, stochD?: number, atr14?: number, atrPct?: number, bbUpper?: number, bbMid?: number, bbLower?: number, bbWidthPct?: number, bbPctB?: number, supertrend?: number, supertrendDir?: number, roc20?: number, relVolume?: number, avgVolume20?: number, high20?: number, low20?: number, high55?: number }} Indicators */
/** @typedef {{ symbol?: string, source?: string, stale?: boolean, staleReason?: string, at?: string, quoteLive?: boolean, quoteNote?: string, tape?: Tape, available: boolean, direction?: string, stance?: string, composite?: number, conviction?: number, convictionLabel?: string, summary?: string, live?: boolean, last?: number, asOf?: string, completedSession?: string, frames?: FrameOut[], dailyScore?: number, swing?: VerdictSwing, intraday?: VerdictIntraday, day: Day, longTerm?: LongTerm, circuit?: VerdictCircuit | null, movement?: VerdictMovement, ladder?: LadderRow[], picture?: VerdictPicture, against?: string[], activeSetups?: string[], warnings?: unknown[] }} Shape5 */
/** @typedef {{ date: string, bars: TapeBar[], orHigh: number, orLow: number, prevClose: number, today: boolean }} Tape */
/** @typedef {{ available: boolean, session?: Session, state?: string, side?: string, headline?: string, detail?: string, score?: number, tapeScore?: number, marketAdj?: number, marketFactors?: MarketFactor[], threshold?: number, bias?: string, withDaily?: string, factors?: MarketFactor[], early?: unknown[], weakening?: boolean, tapeSpeed?: null, fast?: Fast | null, plan?: PlanOut | null, triggers?: Triggers, movement?: Movement, notes?: string[], stand?: StandingOut, reach?: number, touchReach?: number }} Day */
/** @typedef {{ ist: string, phase: string, label: string, note?: string, open: boolean, entries: boolean, elapsedPct?: number, minutesToCutoff: number, minutesToSquareOff: number, squareOffClock?: string, minutesToClose?: number }} Session */
/** @typedef {{ name: string, reading: string, pts: number, max: number }} MarketFactor */
/** @typedef {{ available: boolean, trend: string, structure: string, swingLow: number, swingHigh: number }} Fast */
/** @typedef {{ long: number, short: number, rangeSet: boolean, closedAbove: boolean, closedBelow: boolean, shut: string }} Triggers */
/** @typedef {{ last?: number, changePct?: number, gapPct?: number, fromOpenPct?: number, open?: number, vwap: number, vsVwapPct: number, dayHigh?: number, dayLow: number, dayPosPct?: number, rangeUsedPct?: number, atr?: number, m15Pct?: number, m30Pct?: number, orHigh?: number, orLow?: number, orSet?: boolean, rsi5: number, volume?: number, volumePace?: number, volumeSurge?: number, bars?: number, lastBarAt?: string, quoteAgeSec?: number | null }} Movement */
/** @typedef {{ available: boolean, trend: string, stance: string, met: number, total: number, checks: { name: string, ok: boolean, reading: string }[], rule: string, notes: string[], levels: Levels, returns: Returns, risk: { maxDrawdownPct: number, currentDrawdownPct: number, volatilityPct: number }, caveat: string }} LongTerm */
/** @typedef {{ ema200: number, ema50: number, week30: number, week40: number, line: number, lineName: string, zoneLow: number, zoneHigh: number, week52High: number, week52Low: number, peak: number, peakDate: string, fromPeakPct: number, stretchPct: number }} Levels */
/** @typedef {{ y1: number, cagr3: null, cagr5: null, cagrAll: number, years: number, since: string, vsIndex1y: null, indexName: null }} Returns */
/** @typedef {{ label: string, price: number, kind?: string, awayPct?: number, chance?: number }} LadderRow */
/** @typedef {{ tide: { score: number, label: string, summary?: string }, nifty: { changePct?: number, fromOpenPct?: number }, indiaVix: { last?: number, changePct?: number }, vix?: { last?: number } }} Shape6 */
/** @typedef {{ symbol: string, asOf: string, dataSource: string, dataNotes: unknown[], price: Price, circuit: VerdictCircuit, session: SessionAtOut, atr: number, indianMarket: IndianMarket, worldBrief: WorldBrief | null, companyNews: CompanyNews | null, ruleEngine: { intraday: Intraday, swing: Swing, longTerm: LongTerm2 }, daily: Daily, backtestsOnThisStock: unknown[], last30DailyBars: { columns: string[], rows: ((string | number)[])[] }, todayTape5min: { columns: string[], rows: ((string | number)[])[], openingRange: number[] }, yourEarlierPlansHere: { record: SummarizeOut, latest: LatestRow[] }, deskEvidenceNext15min: BriefOut2, knowledge?: ForAiOut }} Shape7 */
/** @typedef {{ tide: { score: number, label: string, summary: string }, nifty: { changePct: number, fromOpenPct: number }, indiaVix: { last: number, changePct: number }, instruments: unknown[], sectors: (string | { sector: string, bias: string, why: string })[], notes: Shape2[] }} IndianMarket */
/** @typedef {{ gatheredAt: string, source: string, mood: string, headline: string, indiaRead: string, cues: ReadCue[], events: string[], caveats: string[] }} WorldBrief */
/** @typedef {{ gatheredAt: string, source: string, tone: string, headline: string, explainsTodaysMove: string, items: ReadSBINItem[], scheduled: string[], caveats: string[] }} CompanyNews */
/** @typedef {{ call: string, state: string, tapeScore: number, needs: number, factors: MarketFactor[], plan: PlanOut | null, triggers: null, movement: Movement, earlyWarnings: unknown[], oneMinuteTape: null, notes: string[] }} Intraday */
/** @typedef {{ stance: string, score: number, conviction: number, timeFrames: FrameOut[], plan: VerdictSwing, against: string[] }} Swing */
/** @typedef {{ stance: string, checksMet: string, checks: { name: string, ok: boolean, reading: string }[], levels: Levels, returns: Returns, risk: { maxDrawdownPct: number, currentDrawdownPct: number, volatilityPct: number } }} LongTerm2 */
/** @typedef {{ reading: { score: number, label: string }, indicators: Indicators, levels: Levels2, setups: { name: string, triggered: boolean, conditionsMet: string }[], warnings: unknown[], patterns: { name: string, bias: string, note: string }[], returns: ReturnsTableOut, volatilityPct: number, liquidity: { avgTurnoverCr: number, avgVolume20: number }, relativeStrength: null }} Daily */
/** @typedef {{ pivots: LevelsPivots, supports: LevelsSupport[], resistances: LevelsResistance[], movingAverages: LevelsMovingAverages, week52: LevelsWeek52 }} Levels2 */
/** @typedef {{ date: string, horizon: string, side: string, entry: number, stop: number, target: number, outcome: string, r: number | null }} LatestRow */
/** @typedef {NonNullable<ReturnType<typeof forAi>>} ForAiOut */
/** @typedef {NonNullable<ReturnType<typeof fromVerdict>> & { rsi?: number, adx?: undefined, plusDI?: undefined, minusDI?: undefined, relVolDaily?: undefined, vsEma20?: number | null, vsEma50?: number | null, vsEma200?: number | null, toHi20Pct?: number | null, toLo20Pct?: number | null, fromHi52Pct?: number | null, fromLo52Pct?: number | null, turnoverCr?: number | null, events?: string[] | null }} FromVerdictOut */
/** @typedef {NonNullable<ReturnType<typeof fromDaily>> & { cprWidthPct?: number }} FromDailyOut */
