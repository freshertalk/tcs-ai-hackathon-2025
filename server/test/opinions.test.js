"use strict";
// What the AI's opinions were worth after costs (server/ai/opinions.js). Made-up prices, an injected clock, no network.
const test = require("node:test");
const assert = require("node:assert/strict");
/**
 * The value, which must be there.
 * @template T
 * @param {T} x
 * @returns {NonNullable<T>}
 */
const must = (x) => {
  assert.ok(x !== null && x !== undefined);
  return /** @type {NonNullable<T>} */ (x);
};
const { charges } = require("../trading/journal");
const O = require("../ai/opinions");
const { combine } = require("../ai/ensemble");
void combine;

const T = (/** @type {string} */ clock, date = "2026-12-29") => Date.parse(`${date}T${clock}:00+05:30`);
const memory = () => {
  const m = new Map();
  return { m, read: /** @type {(k: any, d?: any) => any} */ ((k, d) => (m.has(k) ? JSON.parse(m.get(k)) : d)), write: (/** @type {any} */ k, /** @type {any} */ v) => m.set(k, JSON.stringify(v)) };
};
/** One-minute bars from 9:15, the close walking by `step` a minute. */
const bars = (/** @type {number} */ from, /** @type {number} */ step, date = "2026-12-29", n = 370) => Array.from({ length: n }, (_, i) => ({ t: T("09:15", date) + i * 60000, o: from + i * step, h: from + i * step + Math.max(step, 0) + 0.05, l: from + i * step + Math.min(step, 0) - 0.05, c: from + (i + 1) * step }));

test("a round trip costs the charges of an intraday share trade and the slippage of both legs: about an eighth of a percent", () => {
  // the app hands the journal's own calculation in; without it a flat figure of the same size is used
  const real = O.costPct(1000, 1000, true, /** @type {any} */ (charges));
  assert.ok(real > 0.1 && real < 0.14, String(real));
  assert.ok(Math.abs(O.costPct(1000) - real) < 0.02, String(O.costPct(1000)));
  assert.equal(new O.Opinions({ docs: /** @type {any} */ (memory()), market: /** @type {any} */ (null), charges: /** @type {any} */ (charges) }).cost(1000), real);
});

test("a trade is followed to its target, its stop or the end of its time, after costs; a bar with both is the stop", () => {
  const up = bars(1000, 0.1);
  const t = must(O.follow({ side: "long", stop: 995, target: 1010 }, up, T("10:00"), T("15:25")));
  assert.equal(t.status, "target");
  assert.ok(/** @type {NonNullable<typeof t.net>} */ (t.net) > 0.3 && /** @type {NonNullable<typeof t.net>} */ (t.net) < 0.6, String(t.net)); // from 1004.6 to 1010, less the costs
  const s = must(O.follow({ side: "short", stop: 1010, target: 990 }, up, T("10:00"), T("15:25")));
  assert.equal(s.status, "stop");
  assert.ok(/** @type {NonNullable<typeof s.net>} */ (s.net) < -0.6);
  assert.equal(must(O.follow({ side: "long" }, up, T("10:00"), T("10:31"))).status, "time");
  const both = [{ t: T("10:01"), o: 1000, h: 1012, l: 994, c: 1000 }];
  assert.equal(must(O.follow({ side: "long", stop: 995, target: 1010 }, both, T("10:00"), T("15:25"))).status, "stop");
});

test("an entry that is never reached is no trade; a gap through a stop is filled at the open", () => {
  const flat = bars(1000, 0);
  assert.deepEqual(O.follow({ side: "long", entry: 1010, stop: 1005, target: 1020 }, flat, T("10:00"), T("15:25")), { status: "never reached" });
  const gap = [
    { t: T("10:01"), o: 1000, h: 1001, l: 999, c: 1000 },
    { t: T("10:02"), o: 980, h: 981, l: 979, c: 980 },
  ];
  assert.ok(must(must(O.follow({ side: "long", stop: 995, target: 1010 }, gap, T("10:00"), T("15:25"))).net) < -2);
  assert.equal(O.follow({ side: "long" }, [], T("10:00"), T("15:25")), null);
});

test("an opinion given in the session is about that session, one given after it about the next trading day", () => {
  assert.equal(O.sessionOf(T("11:00")), "2026-12-29");
  assert.equal(O.sessionOf(T("08:00")), "2026-12-29");
  assert.equal(O.sessionOf(T("18:00")), "2026-12-30");
  assert.equal(O.sessionOf(T("18:00", "2026-12-24")), "2026-12-28", "over Christmas and the weekend");
});

function world({ step = 0.05 } = {}) {
  const clock = { ms: T("11:00") };
  /**
   * @type {any[]}
   */
  const asked = [];
  const market = {
    mode: () => "kite",
    verdict: async () => ({ last: 1000, day: { available: true, state: "long", plan: { stop: 990, targets: [{ price: 1020 }] } } }),
    minuteBarsBetween: async (/** @type {any} */ s, /** @type {number} */ from, /** @type {number} */ to) => (asked.push(s), bars(1000, step).filter((b) => b.t >= from && b.t < to)),
  };
  const docs = memory();
  return { clock, asked, market, docs, o: new O.Opinions({ docs: /** @type {any} */ (docs), market: /** @type {any} */ (market), now: () => clock.ms, log: /** @type {any} */ ({ log() {} }) }) };
}

test("opinions are written down with the desk's own call beside them and scored once the session is over", async () => {
  const w = world();
  await w.o.add({ feature: "decision", by: "acme|m1", symbol: "ALPHA", side: "short", stop: 1012, target: 980, price: 1000 });
  await w.o.add({ feature: "decision", by: "acme|m1", symbol: "ALPHA", side: "long", price: 1000 }); // asked again a moment later: the first stands
  await w.o.add({ feature: "decision", by: "acme|m1", symbol: "BETA", side: "avoid", price: 1000 });
  await w.o.add({ feature: "decision", by: "acme|m1", symbol: "GAMMA", side: "hold", price: 1000 });
  const rows = w.docs.read(O.dayDoc("2026-12-29")).rows;
  assert.deepEqual(
    rows.map((/** @type {any} */ r) => [r.symbol, r.side, r.engine.side, r.engine.stop, r.engine.target]),
    [
      ["ALPHA", "short", "long", 990, 1020],
      ["BETA", "avoid", "long", 990, 1020],
    ]
  );
  assert.deepEqual(w.o.due(), [], "the session is not over");
  w.clock.ms = T("15:40");
  assert.deepEqual(w.o.due(), ["2026-12-29"]);
  assert.deepEqual(await w.o.score(), { scored: 2 });
  assert.deepEqual([w.asked, w.o.due()], [["ALPHA", "BETA"], []], "one request a stock");
  const t = w.o.track({ feature: "decision" });
  assert.deepEqual([t.n, t.trades, t.rightPct, t.helps], [2, 1, 0, null]);
  assert.ok(/** @type {NonNullable<typeof t.net>} */ (t.net) < 0 && /** @type {NonNullable<typeof t.deskNet>} */ (t.deskNet) > 0, "the short lost, the desk's long won");
  assert.equal(t.text, "Not enough yet: 2 opinions scored after costs of the 30 needed.");
});

test("prices that could not be read are asked for again the next evening, and given up after some days", async () => {
  const w = world();
  await w.o.add({ feature: "research", by: "acme|m1", symbol: "ALPHA", side: "long", price: 1000 });
  w.market.minuteBarsBetween = async () => {
    throw new Error("not connected");
  };
  w.clock.ms = T("16:00");
  assert.deepEqual(await w.o.score(), { scored: 0 });
  assert.deepEqual(w.o.due(), ["2026-12-29"]);
  w.clock.ms = T("16:00", "2027-01-06");
  await w.o.score();
  assert.deepEqual(w.o.due(), []);
  assert.equal(w.docs.read(O.dayDoc("2026-12-29")).rows[0].out.status, "no prices");
  w.market.mode = () => "demo";
  assert.equal(await w.o.add({ feature: "x", by: "a|b", symbol: "ALPHA", side: "long" }), null, "demo prices are evidence of nothing");
});

const recordOf = (/** @type {number} */ n, /** @type {number} */ days, /** @type {number} */ net, /** @type {number} */ right, key = "decision|acme|m1") => ({
  open: [],
  days: Object.fromEntries(Array.from({ length: days }, (_, i) => [`2026-11-${String(i + 1).padStart(2, "0")}`, { [key]: { n: n / days, right: right / days, trades: n / days, net: (net * n) / days, deskN: n / days, desk: 0 } }])),
});

test("after 30 opinions over 10 sessions a feature that lost against doing nothing says so, and so does its model elsewhere", () => {
  const w = world();
  w.docs.write(O.RECORD, recordOf(40, 10, -0.12, 16));
  const t = w.o.track({ feature: "decision" });
  assert.deepEqual([t.helps, t.text], [false, "Has not helped so far: right after costs 40% of 40, average −0.12% a trade (the desk's own calls then: +0.00%)."]);
  const other = w.o.noteFor("ensemble-live", "acme|m1");
  assert.equal(other.helps, false);
  assert.match(other.text, /^This model's opinions elsewhere on the desk have not helped so far \(right after costs 40%/);
  assert.equal(w.o.noteFor("ensemble-live", "acme|m2").helps, null);
  w.docs.write(O.RECORD, recordOf(40, 5, -0.12, 16));
  assert.equal(w.o.track({ feature: "decision" }).helps, null, "five sessions are too few, however many opinions");
  w.docs.write(O.RECORD, recordOf(40, 10, 0.08, 24));
  assert.deepEqual([w.o.track({ feature: "decision" }).helps, w.o.track({ feature: "decision" }).text.slice(0, 27)], [true, "Right after costs 60% of 40"]);
  // a stock kept on the desk's own list is the desk's trade, so it never counts against the model elsewhere
  w.docs.write(O.RECORD, recordOf(40, 10, -0.12, 16, "picks|acme|m1"));
  assert.equal(w.o.track({ by: "acme|m1" }).n, 0);
  const rows = w.o.record((by) => by.split("|")[1]).rows;
  assert.deepEqual(
    rows.map((r) => [r.feature, r.name, r.n]),
    [["picks", "m1", 40]]
  );
});

test("a reviewer's list: kept stocks are the desk's trades, dropped ones are left alone, near misses are not counted", async () => {
  const w = world();
  const input = {
    candidates: [
      { symbol: "ALPHA", side: "long", last: 1000, plan: { entry: 1000, stop: 990, t1: 1015 }, eligible: true },
      { symbol: "BETA", side: "short", last: 500, plan: { kind: "long", entry: 505 } },
      { symbol: "GAMMA", side: "long", eligible: false },
    ],
  };
  await O.tellPicks(
    { opinions: w.o },
    "scanner",
    "acme|m1",
    {
      picks: [
        { symbol: "ALPHA", keep: true },
        { symbol: "BETA", keep: false },
        { symbol: "GAMMA", keep: true },
      ],
    },
    /** @type {any} */ (input)
  );
  const rows = w.docs.read(O.dayDoc("2026-12-29")).rows;
  assert.deepEqual(
    rows.map((/** @type {any} */ r) => [r.symbol, r.side, r.target, r.engine.side, r.engine.entry]),
    [
      ["ALPHA", "long", 1015, "long", 1000],
      ["BETA", "avoid", null, "short", null],
    ]
  );
});
