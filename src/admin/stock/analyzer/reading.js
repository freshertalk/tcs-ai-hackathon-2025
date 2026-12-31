// ONE READING, ONE SET OF WORDS (11 Dec 2026, the owner: "make sure in both these screens the highlighted score should be
// correct and similar"). The Watchlist's DrishtiAI cell and the Desk's head say the same two things about a stock, in the same
// words and with the same figures:
//   · the live intraday call ("▲ LONG · watch", or "in play" once such calls are proven; live score +78) while the session runs, and
//   · the daily chart's technical score and its word ("▼ Strongly bearish", score -85).
// Both figures come from the server (market/service.js: one daily reading per stock per minute, the same for every page;
// verdict.day for the live call). Nothing is worked out here: these are the words and the marks only.

import { isNum, signed } from "./format";

const LIVE_WORD = { long: "LONG", short: "SHORT", "wait-long": "WAIT", "wait-short": "WAIT", wait: "WAIT", "no-trade": "NO TRADE" };
const LIVE_MARK = { long: "▲", short: "▼", "wait-long": "▲", "wait-short": "▼", wait: "◆", "no-trade": "■" };
const LIVE_TONE = { long: "bullish", short: "bearish", "wait-long": "wait", "wait-short": "wait", wait: "wait", "no-trade": "wait" };

/** 30 Dec 2026: the record decides the words (server/market/standing.js): "in play" only while such calls have made money after charges. */
export const proven = (live) => !(live && live.stand && live.stand.act === false);
/** "such calls lost 0.04% each after charges (…)", or "". */
export const recordOf = (live) => (live && live.stand && live.stand.text) || "";

/** "Buy" and "Sell" are said for a proven call; an unproven one names only the side. */
export const sideWord = (side, act) => (side === "short" ? (act ? "Sell" : "Short") : act ? "Buy" : "Long");

/** The live intraday call in the Desk's words: { chip: "▲ LONG in play", tone: "bullish"|"bearish"|"watch"|"wait", inPlay } or null. */
export function liveWords(live) {
  if (!live || !live.available || !LIVE_WORD[live.state]) return null;
  const inPlay = live.state === "long" || live.state === "short";
  const side = live.side && live.side !== "none" ? ` · ${live.side} side` : "";
  const act = proven(live);
  // 31 Dec 2026: the colour follows the record too. A call in play that is not proven is amber ("watch"), never green or red
  return { chip: `${LIVE_MARK[live.state]} ${LIVE_WORD[live.state]}${inPlay ? (act ? " in play" : " · watch") : side}`, tone: inPlay && !act ? "watch" : LIVE_TONE[live.state], inPlay, act: inPlay && act };
}

/** "bullish" | "bearish" | "neutral" from the daily score (±20 is where it starts to lean), or null without a score. */
export const dailyView = (score) => (!isNum(score) ? null : score >= 20 ? "bullish" : score <= -20 ? "bearish" : "neutral");

const VIEW_MARK = { bullish: "▲", bearish: "▼", neutral: "●" };
const VIEW_WORD = { bullish: "Bullish", bearish: "Bearish", neutral: "Neutral" };

/**
 * The daily reading in the desk's words: { view, chip: "▼ Strongly bearish", word: "Strongly bearish", score: "-85" } or null.
 * `label` is the server's own word for the score (market/analyze.js label()); the band's plain word stands in without it.
 */
export function dailyWords(score, label) {
  const view = dailyView(score);
  if (!view) return null;
  const word = label || VIEW_WORD[view];
  return { view, word, chip: `${VIEW_MARK[view]} ${word}`, score: signed(score, 0) };
}
