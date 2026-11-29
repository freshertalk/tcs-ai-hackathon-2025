// DrishtiAI's one-word view on the Watchlist, from two readings the desk already makes and nothing new: the daily technical
// score (−100…+100; ±20 is where it starts to lean) and how the stock trades today against the index (radar.js). A daily lean
// that today strongly contradicts is called Neutral.

/** "bullish" | "bearish" | "neutral", or null when there is no daily score. */
export function viewOf(score, today = null) {
  if (typeof score !== "number" || !Number.isFinite(score)) return null;
  const now = today ? today.score : 0;
  if (score >= 20 && now > -50) return "bullish";
  if (score <= -20 && now < 50) return "bearish";
  return "neutral";
}
