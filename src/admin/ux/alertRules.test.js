import { keyOf, lifeOf } from "./alertRules";

test("the end of a trouble takes the place of its beginning, and leaves by itself", () => {
  const begun = { seq: 4, id: "ops:feed:2026-12-30T05:00:00.000Z", kind: "ops", level: "danger" };
  const over = { seq: 5, id: "ops:feed:2026-12-30T05:04:00.000Z", kind: "ops", level: "ok" };
  expect(keyOf(begun)).toBe("ops-feed");
  expect(keyOf(over)).toBe(keyOf(begun));
  expect(keyOf({ ...begun, id: "ops:disk:2026-12-30T05:00:00.000Z" })).not.toBe(keyOf(begun));
  expect(lifeOf(begun)).toBe(Infinity);
  expect(lifeOf(over)).toBe(300000);
});
