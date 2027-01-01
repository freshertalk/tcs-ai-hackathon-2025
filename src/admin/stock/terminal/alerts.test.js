import { alertText, crossed, distancePct, due } from "./alerts";

const up = { id: "a", symbol: "SBIN", dir: "above", price: 800, firedAt: null };
const down = { id: "b", symbol: "INFY", dir: "below", price: 1450, firedAt: null };

test("an alert is reached at its level or beyond, on its own side only", () => {
  expect(crossed(up, 799.95)).toBe(false);
  expect(crossed(up, 800)).toBe(true);
  expect(crossed(up, 812)).toBe(true);
  expect(crossed(down, 1450.05)).toBe(false);
  expect(crossed(down, 1450)).toBe(true);
  expect(crossed(down, 1400)).toBe(true);
  // no price, or already fired: nothing happens
  expect(crossed(up, null)).toBe(false);
  expect(crossed({ ...up, firedAt: "2026-11-13T05:00:00Z" }, 900)).toBe(false);
  expect(crossed(null, 900)).toBe(false);
});

test("only the alerts whose price has arrived are due", () => {
  const prices = { SBIN: 801, INFY: 1500 };
  expect(due([up, down], (s) => prices[s]).map((a) => a.id)).toEqual(["a"]);
  expect(due([up, down], () => null)).toEqual([]);
  expect(due(null, () => 1)).toEqual([]);
});

test("wording and distance", () => {
  expect(alertText(up)).toBe("SBIN at or above ₹800");
  expect(alertText(down)).toBe("INFY at or below ₹1450");
  expect(distancePct(up, 790)).toBe(1.3);
  expect(distancePct(up, null)).toBeNull();
});

test("1 Jan 2027: an alert on a crossing of the day's VWAP is never fired by the page; conditions have their own words; what followed is said", () => {
  const { afterText, alertWords, moving } = require("./alerts");
  const vw = { id: "v", symbol: "SBIN", on: "vwap", dir: "above", price: 800, firedAt: null };
  expect(moving(vw)).toBe(true);
  expect(crossed(vw, 900)).toBe(false); // its level moves: the server reads it
  expect(due([vw, up], () => 900)).toEqual([up]);
  expect(distancePct(vw, 790)).toBe(null);
  expect(alertText(vw)).toBe("SBIN crossed above today’s VWAP");
  expect(alertWords(vw)).toBe("crosses above today’s VWAP");
  expect(alertWords({ ...vw, dir: "below" }, true)).toBe("crossed below today’s VWAP");
  // a break of the day's high or low is a price alert with its own words
  const hi = { ...up, on: "dayhigh" };
  expect(crossed(hi, 800)).toBe(true);
  expect(alertWords(hi)).toBe("breaks today’s high:");
  expect(alertWords({ ...down, on: "daylow" }, true)).toBe("broke today’s low:");
  expect(alertWords(up)).toBe("rises to");
  expect(alertWords(down, true)).toBe("fell to");
  // what followed, in the alert's own direction
  expect(afterText({ afterPct: 0.43 })).toBe("15 minutes later: 0.43% further");
  expect(afterText({ afterPct: -0.2 })).toBe("15 minutes later: 0.20% back");
  expect(afterText({ afterPct: 0 })).toBe("15 minutes later: unchanged");
  expect(afterText({ afterPct: null })).toBe("");
  expect(afterText({})).toBe("");
});
