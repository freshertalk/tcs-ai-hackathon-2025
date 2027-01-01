"use strict";
// What an AI company is told about the trader's own money: percentages and R (server/ai/private.js). Made-up figures, no network.
const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../ai/private");
const { DayReview } = require("../ai/dayreview");

test("a position is told by its side, its gain in percent and its share of capital", () => {
  assert.deepEqual(P.positionView(/** @type {any} */ ({ quantity: 50, average: 200, last: 210, pnl: 500 }), { capital: 42000 }), { side: "long", average: 200, last: 210, gainPct: 5, size: "25% of capital" });
  assert.equal(P.positionView({ quantity: -10, average: 200, last: 210 }).gainPct, -5, "a short loses when the price rises");
  assert.equal(P.positionView({ quantity: 0, average: 200, last: 210 }).side, "closed");
  assert.equal(P.capitalOf({ net: 30000, used: { debits: 12000 } }), 42000);
});

test("a sentence keeps the market's prices and loses the trader's rupees", () => {
  const unit = P.unitOf({ avgLoss: -1000 });
  const w = (/** @type {string | undefined} */ s) => P.words(s, unit, [812, 805.5]);
  assert.equal(w("BOOK PART — 50 of 100 near ₹812.00, trail the rest at ₹805.50. It made +₹900."), "BOOK PART — part near ₹812.00, trail the rest at ₹805.50. It made +0.9R.");
  assert.equal(w("Lost ₹2,400 on 300 shares."), "Lost 2.4R on a number of shares.");
  assert.equal(w("A wall of 5,000 shares waits at ₹815.00."), "A wall of 5,000 shares waits at ₹815.00.", "the market's own order book is no secret");
  assert.equal(P.words("Down ₹2,400", null), "Down an amount");
});

test("a record goes out in R and its answer comes back with the rupees beside it", () => {
  const unit = P.unitOf({ avgLoss: -500, capital: 100000 });
  assert.deepEqual(P.masked({ trades: 12, winRatePct: 40, net: -1500, avgWin: 750, byHour: [{ hour: 10, net: 250, qty: 5 }] }, { unit }), { trades: 12, winRatePct: 40, net: "-3R", avgWin: "1.5R", byHour: [{ hour: 10, net: "0.5R" }] });
  assert.deepEqual(P.withRupees({ hurt: ["The last trades lost 2.4R"], n: 3 }, unit), { hurt: ["The last trades lost 2.4R (₹1,200)"], n: 3 });
});

test("TradeAI's data: no quantity, no cash, no rupees of gain; the desk's own copy is not changed", () => {
  const data = {
    asOf: "11:00",
    positions: [{ symbol: "SBIN", exchange: "NSE", product: "MIS", side: "long", quantity: 40, average: 800, last: 812, pnl: 480 }],
    funds: { available: 47520, used: { debits: 32480 } },
    goal: { enabled: true, available: true, base: 80000, pnl: 480, peak: 1600, target: 2400, stop: 1200, text: "Today's best was +₹1,600; now +₹480.", positions: [], events: [] },
    position_SBIN: { symbol: "SBIN", side: "long", qty: 40, avg: 800, coach: { headline: "HOLD — stop ₹806.00" }, numbers: { last: 812, pnl: 480, best: { price: 815, pnl: 600, gainPct: 1.88 } } },
    stock_SBIN: { quote: { last: 812, volume: 123456 } },
  };
  const before = JSON.stringify(data);
  const out = /** @type {{ positions: object[], goal: { bestPct: number }, stock_SBIN: object, position_SBIN: { coach: { headline: string }, numbers: { best: { price: number } } } }} */ (P.outsideView(data));
  const text = JSON.stringify(out);
  assert.equal(JSON.stringify(data), before);
  for (const secret of ["47520", "32480", "80000", "1600", "1,600", '"qty"', '"quantity"', '"pnl":480', "₹480"]) assert.ok(!text.includes(secret), `${secret} left in ${text}`);
  assert.deepEqual(out.positions[0], { symbol: "SBIN", exchange: "NSE", product: "MIS", side: "long", average: 800, last: 812, gainPct: 1.5, size: "41% of capital" });
  assert.equal(out.goal.bestPct, 2);
  assert.equal(out.position_SBIN.coach.headline, "HOLD — stop ₹806.00");
  assert.equal(out.position_SBIN.numbers.best.price, 815);
  assert.deepEqual(out.stock_SBIN, data.stock_SBIN);
  assert.equal(P.spoken("- SBIN long 40 @ ₹800 → ₹812 (₹480)\nLast 30 days: net ₹−5,200"), "- SBIN long @ ₹800 → ₹812\nLast 30 days: net ₹−5,200".replace("₹−5,200", "an amount"));
  const snap = P.snapshotView({ position: { symbol: "SBIN", side: "long", quantity: 40, average: 800, last: 812, pnl: 480, gainPct: 1.5, best: 600, worst: -100 }, tape: { vwap: 809 } });
  assert.deepEqual(snap, { position: { symbol: "SBIN", side: "long", average: 800, last: 812, pnl: "1.5% of the position", gainPct: 1.5, best: "1.88% of the position", worst: "-0.31% of the position" }, tape: { vwap: 809 } });
});

test("the requests themselves carry neither quantities nor rupees of the account", async () => {
  /**
   * @type {any[]}
   */
  const seen = [];
  const reply = { positions: [], overall: "", headline: "h", why_today: "lost 2R", what_worked: [], what_hurt: [], advice: [], tomorrow: [], caveat: "" };
  const client = { ask: async (/** @type {any} */ r) => (seen.push(r.user), { data: reply, model: "m", usage: {} }) };
  const ai = { now: () => Date.parse("2026-12-30T16:00:00+05:30"), _client: () => client, _provider: () => "x", playbook: { forPrompt: () => "" }, defaultSpec: () => null };
  const day = {
    date: "2026-12-30",
    summary: { net: -1234.5, avgLoss: -700, avgWin: 350, winRatePct: 33 },
    margin: { available: 98765, opening: 99999 },
    trades: [{ key: "SBIN|1", symbol: "SBIN", qty: 777, entryAvg: 800, exitAvg: 790, pnl: -7770, charges: 45, net: -7815 }],
    practices: { good: [], bad: [{ title: "t", detail: "after two losses, netting −₹1,400", impact: -1400 }] },
    why: ["Net loss of ₹1,235"],
  };
  const out = await new DayReview(/** @type {any} */ (ai)).write(day);
  assert.ok(seen[0].includes('"net":"-1.76R"') && seen[0].includes("−2R") && seen[0].includes('"entryAvg":800'), seen[0]);
  assert.ok(!/777|98765|99999|1,400|1,235|7815/.test(seen[0]), seen[0]);
  assert.equal(out.why, "lost 2R (₹1,400)");
  assert.equal(out.caveat, "1R here is your average losing trade (₹700).");
});
