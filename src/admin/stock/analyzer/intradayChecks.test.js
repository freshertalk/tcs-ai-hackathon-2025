import { checksHeadline, tradeChecks, TRUST_CHECKS } from "./intradayChecks";

const long = { available: true, plan: { side: "long", entry: 101, stop: 100.2, targets: [{ label: "1", price: 101.8 }, { label: "2", price: 102.6 }] } };
const short = { available: true, plan: { side: "short", entry: 99.5, stop: 100.4, targets: [{ label: "1", price: 98.9 }] } };
const hz = (over = {}) => ({ key: "15", lean: "up", tier: "clear", pUp: 0.62, price: 100.9, low: 100.4, high: 101.4, from: 100.7, record: { checks: 400, skill: 0.03 }, ...over });
const byId = (list) => Object.fromEntries(list.map((c) => [c.id, c]));

test("the call and the forecast agree: said, with the stop and the target read against the likely range", () => {
  const c = byId(tradeChecks({ day: long, h5: hz({ key: "5" }), h15: hz(), price: 100.7 }));
  expect(c.agree.tone).toBe("good");
  expect(c.agree.text).toMatch(/The call \(LONG\) and the next 15 minutes point the same way, and so do the next 5\./);
  expect(c.stop.tone).toBe("good");
  expect(c.stop.text).toMatch(/outside the likely 15-minute range \(₹100\.40 – ₹101\.40\)/);
  expect(c.target.tone).toBe("info");
  expect(c.target.text).toMatch(/Target 1 \(₹101\.80\) is beyond the likely 15-minute range/);
  expect(c.entry.text).toMatch(/The entry \(₹101\.00\) is 0\.30% above the price now\./);
  expect(c.record).toBeUndefined();
});

test("a call against the forecast, and a stop that ordinary movement can reach, are warnings", () => {
  const c = byId(tradeChecks({ day: short, h5: hz({ key: "5", lean: "none", pUp: 0.51 }), h15: hz(), price: 100.7 }));
  expect(c.agree.tone).toBe("warn");
  expect(c.agree.text).toMatch(/The call is SHORT, but the next 15 minutes lean up \(62%\)/);
  expect(c.stop.tone).toBe("warn");
  expect(c.stop.text).toMatch(/The stop \(₹100\.40\) is inside the likely 15-minute range/);
  // only the next 5 minutes disagree: a softer warning about the entry price
  const c5 = byId(tradeChecks({ day: long, h5: hz({ key: "5", lean: "down", pUp: 0.4 }), h15: hz({ lean: "none", pUp: 0.5 }), price: 100.7 }));
  expect(c5.agree.tone).toBe("warn");
  expect(c5.agree.text).toMatch(/next 5 minutes lean down \(60%\): the entry may come at a better price/);
  // no lean at all: the call stands on the tape alone
  const flat = byId(tradeChecks({ day: long, h5: hz({ key: "5", lean: "none" }), h15: hz({ lean: "none" }), price: 100.7 }));
  expect(flat.agree.tone).toBe("info");
  expect(flat.agree.text).toMatch(/stands on the tape alone/);
  // a target inside the range
  expect(byId(tradeChecks({ day: { available: true, plan: { side: "long", entry: 100.8, stop: 100.2, targets: [{ label: "1", price: 101.2 }] } }, h15: hz(), price: 100.7 })).target.tone).toBe("good");
});

test("no call: a lean alone is not a trade; a forecast without a record, or one worse than no change, says so", () => {
  const none = byId(tradeChecks({ day: { available: false }, h5: hz({ key: "5" }), h15: hz(), price: 100.7 }));
  expect(none.agree.text).toMatch(/No live call\. The next 15 minutes lean up, but a lean alone is not a trade/);
  expect(none.stop).toBeUndefined();
  expect(byId(tradeChecks({ day: null, h5: hz({ lean: "none" }), h15: hz({ lean: "none" }) })).agree.text).toMatch(/nothing to act on now/);
  const young = byId(tradeChecks({ day: long, h15: hz({ record: { checks: 12, skill: 0.4 } }), price: 100.7 }));
  expect(young.record.tone).toBe("info");
  expect(young.record.text).toMatch(/has 12 checks on this desk so far: treat its lean as a hint/);
  expect(byId(tradeChecks({ day: long, h15: hz({ record: null }), price: 100.7 })).record.text).toMatch(/has 0 checks/);
  const bad = byId(tradeChecks({ day: long, h15: hz({ record: { checks: TRUST_CHECKS, skill: -0.04 } }), price: 100.7 }));
  expect(bad.record.tone).toBe("warn");
  expect(bad.record.text).toMatch(/has missed 4% more than "no change" over 150 checks: do not lean on it/);
  // nothing known: nothing said
  expect(tradeChecks()).toEqual([]);
  expect(tradeChecks({ day: long }).map((x) => x.id)).toEqual(["agree"]);
});

test("the square-off comes first when it is near; the headline counts what needs a second look", () => {
  const list = tradeChecks({ day: long, h5: hz({ key: "5" }), h15: hz(), price: 100.7, minsToSquareOff: 12 });
  expect(list[0]).toEqual({ id: "mis", tone: "warn", text: "MIS positions are squared off in 12 min: too late for a new intraday entry." });
  expect(tradeChecks({ day: long, h15: hz(), price: 100.7, minsToSquareOff: 90 }).some((x) => x.id === "mis")).toBe(false);
  expect(tradeChecks({ day: long, h15: hz(), price: 100.7, minsToSquareOff: -5 }).some((x) => x.id === "mis")).toBe(false);
  expect(checksHeadline(list)).toEqual({ tone: "warn", text: "1 thing to look at twice" });
  expect(checksHeadline(tradeChecks({ day: long, h5: hz({ key: "5" }), h15: hz(), price: 100.7 }))).toEqual({ tone: "good", text: "Nothing against it" });
  expect(checksHeadline(tradeChecks({ day: null, h15: hz({ lean: "none" }) }))).toEqual({ tone: "info", text: "No call to check" });
  expect(checksHeadline([])).toEqual({ tone: "info", text: "Nothing to check yet" });
});
