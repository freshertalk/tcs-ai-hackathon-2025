import { callLines, startPrefs, withLines } from "./config";

test("the chart opens on 5-minute candles with VWAP; the old daily default is not taken for a choice", () => {
  expect(startPrefs({})).toMatchObject({ v: 2, interval: "5minute", studies: ["vol", "vwap", "ema20"], call: true });
  expect(startPrefs(null).interval).toBe("5minute");
  expect(startPrefs({ interval: "day", studies: ["vol", "ema20", "ema50"] })).toMatchObject({ interval: "5minute", studies: ["vol", "vwap", "ema20"] });
  // what was chosen stays: another interval, other indicators, and "day" picked after the change
  expect(startPrefs({ interval: "15minute", studies: ["rsi"], type: "line" })).toMatchObject({ interval: "15minute", studies: ["rsi"], type: "line" });
  expect(startPrefs({ v: 2, interval: "day", studies: ["vol", "ema20", "ema50"], call: false })).toEqual({ v: 2, interval: "day", studies: ["vol", "ema20", "ema50"], call: false });
  expect(startPrefs({ v: 2, interval: "day", studies: [] }).studies).toEqual([]);
});

test("the live call as lines: the side in play with its stop and targets, else where each side would begin", () => {
  const buy = { side: "long", state: "in play", entry: 100, stop: 99, targets: [{ price: 101 }, { price: 102 }] };
  const sell = { side: "short", state: "waits", entry: 97, stop: 98, targets: [{ price: 96 }] };
  expect(callLines({ buy, sell }).map((x) => [x.title, x.price])).toEqual([["Buy", 100], ["Stop", 99], ["Target 1", 101], ["Target 2", 102]]);
  expect(callLines({ buy: { ...buy, state: "waits" }, sell }).map((x) => [x.title, x.price])).toEqual([["Buy above", 100], ["Sell below", 97]]);
  // a price it ran past is not a level to act on, and a missing number draws nothing
  expect(callLines({ buy: { ...buy, state: "past" }, sell: { ...sell, entry: null } })).toEqual([]);
  expect(callLines(null)).toEqual([]);
});

test("the scale takes in a near line and leaves a far one out", () => {
  expect(withLines({ minValue: 100, maxValue: 104 }, [98, 107, 120])).toEqual({ minValue: 98, maxValue: 107 });
  expect(withLines({ minValue: 100, maxValue: 104 }, [])).toEqual({ minValue: 100, maxValue: 104 });
  expect(withLines(null, [98])).toBeNull();
});
