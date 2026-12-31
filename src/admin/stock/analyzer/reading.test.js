import { dailyView, dailyWords, liveWords, recordOf, sideWord } from "./reading";
import { callLabel, callTone, leanOf, relyWord, scoreSays, scoreShown } from "./useVerdict";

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
  expect(liveWords({ available: true, state: "long", side: "long" })).toEqual({ chip: "▲ LONG in play", tone: "bullish", inPlay: true, act: true });
  expect(liveWords({ available: true, state: "short", side: "short" }).chip).toBe("▼ SHORT in play");
  expect(liveWords({ available: true, state: "wait-short", side: "short" })).toEqual({ chip: "▼ WAIT · short side", tone: "wait", inPlay: false, act: false });
  expect(liveWords({ available: true, state: "wait", side: "none" }).chip).toBe("◆ WAIT");
  expect(liveWords({ available: true, state: "no-trade", side: "none" }).chip).toBe("■ NO TRADE");
  expect(liveWords({ available: false, reason: "Market closed" })).toBeNull();
  expect(liveWords(null)).toBeNull();
});

test("30 Dec 2026: a call whose record has not made money after charges says watch, not in play, and names no buy or sell", () => {
  const stand = { proof: "losing", act: false, text: "such calls lost 0.04% each after charges (19,001 calls, 59 sessions)" };
  expect(liveWords({ available: true, state: "long", side: "long", stand })).toEqual({ chip: "▲ LONG · watch", tone: "watch", inPlay: true, act: false });
  expect(liveWords({ available: true, state: "wait-long", side: "long", stand }).chip).toBe("▲ WAIT · long side");
  expect(recordOf({ stand })).toBe(stand.text);
  expect([sideWord("long", true), sideWord("short", true), sideWord("long", false), sideWord("short", false)]).toEqual(["Buy", "Sell", "Long", "Short"]);
  expect(callLabel({ available: true, state: "short", stand })).toBe("SHORT · watch");
  expect(callLabel({ available: true, state: "short", stand: { act: true } })).toBe("SHORT in play");
});

test("31 Dec 2026: the colour and the buttons follow the record as the words do", () => {
  const losing = { proof: "losing", act: false, text: "such calls lost 0.05% each after charges (9,915 calls, 59 sessions)" };
  const proven = { proof: "proven", act: true, text: "such calls made 0.12% each after charges (4,100 calls, 61 sessions)" };
  const call = (state, stand) => ({ available: true, state, side: state.replace("wait-", ""), stand });
  // in play and not proven: amber on the Desk's head, the Watchlist and the Home list; no side's button is filled
  expect(callTone(call("long", losing))).toBe("watch");
  expect(callTone(call("short", losing))).toBe("watch");
  expect(liveWords(call("short", losing)).tone).toBe("watch");
  expect([leanOf(call("long", losing)), leanOf(call("wait-long", proven)), leanOf(null), leanOf({ available: false })]).toEqual(["none", "none", "none", "none"]);
  expect(relyWord(call("long", losing))).toBe("not proven");
  // proven: green or red, and only that side's button is filled
  expect([callTone(call("long", proven)), callTone(call("short", proven))]).toEqual(["long", "short"]);
  expect([liveWords(call("long", proven)).tone, liveWords(call("short", proven)).tone]).toEqual(["bullish", "bearish"]);
  expect([leanOf(call("long", proven)), leanOf(call("short", proven))]).toEqual(["BUY", "SELL"]);
  expect(relyWord(call("short", proven))).toBe("proven record");
  // a call that waits keeps its side's tint and says nothing about proof; with no call there is no colour
  expect([callTone(call("wait-long", losing)), callTone(call("wait-short", losing)), callTone({ available: false }), relyWord(call("wait-long", losing))]).toEqual(["long", "short", "off", ""]);
});

test("31 Dec 2026: the score keeps its place in the head until its own record shows a higher one has done no better", () => {
  const call = (score) => ({ available: true, state: "long", side: "long", stand: { proof: "losing", act: false, text: "such calls lost 0.05% each", ...(score ? { score } : {}) } });
  const said = (word) => ({ word, text: `${word} (30 sessions)` });
  // not counted yet, too early, or shown to sort: the number stays
  expect([scoreShown(call(null)), scoreShown(call(said("too early"))), scoreShown(call(said("sorts"))), scoreShown(null)]).toEqual([true, true, true, true]);
  // counted, and a higher score did no better or did worse: it leaves the line (the tip still has it, with the sentence)
  expect([scoreShown(call(said("not shown"))), scoreShown(call(said("backwards")))]).toEqual([false, false]);
  expect([scoreSays(call(said("not shown"))).text, scoreSays(call(null)), scoreSays(null)]).toEqual(["not shown (30 sessions)", null, null]);
});
