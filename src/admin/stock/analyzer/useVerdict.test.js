// 28 Dec 2026: the live call's sound comes only for a trade that comes into play, or ends, and stands for ten seconds.
import { agedVerdict, callAlert } from "./useVerdict";

test("a call that flips back in seconds, or moves between two ways of waiting, is not an alert", () => {
  let m = null;
  const at = (s, state) => {
    m = callAlert(m, state, s * 1000);
    return m.alert;
  };
  expect(at(0, "wait")).toBe(false);
  expect(at(2, "long")).toBe(false); // just now
  expect(at(6, "wait")).toBe(false); // it flipped back: nothing was said
  expect(at(8, "wait-long")).toBe(false);
  expect(at(20, "wait-long")).toBe(false); // it stood, but it is still waiting
  expect(at(22, "long")).toBe(false);
  expect(at(32, "long")).toBe(true); // ten seconds in play
  expect(at(34, "long")).toBe(false); // said once
  expect(at(36, "wait")).toBe(false);
  expect(at(47, "wait")).toBe(true); // the trade is over: said too
});

test("a verdict that could not be read again for a minute loses its live call, and keeps the daily reading", () => {
  const d = { available: true, live: true, quoteLive: true, dailyScore: 75, day: { available: true, state: "long", session: { phase: "morning" } }, picture: { say: "The buy is in play", buy: { entry: 809 }, sell: { entry: 801 }, likely: {}, signs: [{ name: "Week" }, { name: "Day" }, { name: "VWAP" }] } };
  const a = agedVerdict(d);
  expect(a.day).toMatchObject({ available: false, session: { phase: "morning" } });
  expect(a.day.state).toBeUndefined();
  expect(a.picture.buy || a.picture.sell || a.picture.likely).toBeNull();
  expect(a.picture.say).toMatch(/no trade from here/);
  expect(a.picture.signs.map((s) => s.name)).toEqual(["Week", "Day"]);
  expect(a.dailyScore).toBe(75);
  expect(a.quoteLive).toBe(false);
  expect(agedVerdict(null)).toBeNull();
});
