// 28 Dec 2026: the live call's sound comes only for a trade that comes into play, or ends, and stands for ten seconds.
import { callAlert } from "./useVerdict";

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
