import { dailyView, dailyWords, liveWords } from "./reading";

// 11 Dec 2026, the owner: "in both these screens the highlighted score should be correct and similar". The Watchlist's cell
// and the Desk's head take their words from here, so they cannot drift apart.

test("the daily reading: the desk's word, its mark and the score written one way", () => {
  expect(dailyWords(-85, "Strongly bearish")).toEqual({ view: "bearish", word: "Strongly bearish", chip: "▼ Strongly bearish", score: "-85" });
  expect(dailyWords(69, "Strongly bullish")).toEqual({ view: "bullish", word: "Strongly bullish", chip: "▲ Strongly bullish", score: "+69" });
  expect(dailyWords(3, "Neutral").chip).toBe("● Neutral");
  // without the server's word the band's plain word stands in; without a score there is no reading
  expect(dailyWords(20).chip).toBe("▲ Bullish");
  expect(dailyWords(-20).chip).toBe("▼ Bearish");
  expect(dailyWords(null, "Bullish")).toBeNull();
  expect([dailyView(19.9), dailyView(-19.9), dailyView(undefined)]).toEqual(["neutral", "neutral", null]);
});

test("the live call: the Desk's words, and nothing when there is no call", () => {
  expect(liveWords({ available: true, state: "long", side: "long" })).toEqual({ chip: "▲ LONG in play", tone: "bullish", inPlay: true });
  expect(liveWords({ available: true, state: "short", side: "short" }).chip).toBe("▼ SHORT in play");
  expect(liveWords({ available: true, state: "wait-short", side: "short" })).toEqual({ chip: "▼ WAIT · short side", tone: "wait", inPlay: false });
  expect(liveWords({ available: true, state: "wait", side: "none" }).chip).toBe("◆ WAIT");
  expect(liveWords({ available: true, state: "no-trade", side: "none" }).chip).toBe("■ NO TRADE");
  expect(liveWords({ available: false, reason: "Market closed" })).toBeNull();
  expect(liveWords(null)).toBeNull();
});
