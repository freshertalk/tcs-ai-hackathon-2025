// Findings of the page audit of 28 December 2026 that live in plain functions (docs/architecture/39-sniper-desk.md).
import { bookNumbers, protection, attention } from "./trade/positionMath";
import { lostAnswer } from "./trade/tradeMath";
import { runIsOld } from "./analyzer/AiBrain";

jest.mock("../api", () => ({ api: () => new Promise(() => {}) }));

test("an order book that could not be read is not the same as no stop-loss order", () => {
  const p = { symbol: "SBIN", exchange: "NSE", product: "MIS", quantity: 100, average: 800, last: 810, pnl: 1000 };
  expect(protection(p, null).state).toBe("unknown");
  expect(protection(p, []).state).toBe("none");
  const n = bookNumbers([p], null);
  expect([n.noStop, n.unread, n.open]).toEqual([[], true, 1]);
  const ids = attention({ numbers: n }).map((x) => x.id);
  expect(ids).toContain("orders-unread");
  expect(ids).not.toContain("no-stop");
});

test("which failures of an order leave its fate open", () => {
  const e = (status, code) => ({ status, code });
  expect([e(422, "over_limit"), e(423, "trading_off"), e(503, "busy"), e(503, "no_price")].map(lostAnswer)).toEqual([false, false, false, false]);
  expect([e(504, "timeout"), e(502), e(undefined), e(409, "uncertain")].map(lostAnswer)).toEqual([true, true, true, true]);
});

test("an AI run past its time no longer leads: 30 minutes live; the next session's until that session has closed", () => {
  const at = (s) => Date.parse(`${s}:00+05:30`);
  const r = (s) => ({ at: new Date(at(s)).toISOString() });
  expect(runIsOld(r("2026-12-28T10:00"), true, at("2026-12-28T10:29"))).toBe(false);
  expect(runIsOld(r("2026-12-28T10:00"), true, at("2026-12-28T10:31"))).toBe(true);
  // made on Friday evening for Monday: good over the weekend and through Monday's session
  expect(runIsOld(r("2026-12-25T18:00"), false, at("2026-12-28T15:00"))).toBe(false);
  expect(runIsOld(r("2026-12-25T18:00"), false, at("2026-12-28T15:31"))).toBe(true);
});
