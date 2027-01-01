"use strict";
// The sniper through a whole made-up day (28 December 2026): the server on the Zerodha simulator (server/perf/day.js), the REAL
// scanner reading its set-ups from the day's bars, the real trade plan, checks, press, paper fills and the grading at the end.
// SBIN climbs with the market; INFY falls while the market rises, so no shot in it may be offered. Practice only: the odds were
// never measured here. The prices are made up: this shows that the machinery works, nothing about what it earns.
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
const { bootDay, session, join } = require("../perf/day");
const scan = require("../market/scan");
const S = require("../market/sniper");

const DAY0 = Date.parse("2026-12-07T00:00:00+05:30");
const G = 1.7; // SBIN opens above every pivot, so there is room to the target
// it leaves its opening range in the first hour, while enough of the day is left to pay for the stop (market/planner.js)
const SBIN = [[0, 0.15], [7, 0.3], [15, 0.2], [25, 0.28], [32, 0.45, 25], [45, 0.7], [165, 1.5], [300, 1.8], [375, 1.7]].map(([m, v, h]) => [m, v + G, h]);
const hm = (/** @type {number} */ m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/**
 * Fourteen earlier sessions of 5-minute bars, so the scanner knows what is usual for the stock.
 * @param {number} close
 */
function earlier(close) {
  const out = [];
  for (let k = 0, back = 0; k < 14; k += 1) {
    do back += 1;
    while ([0, 6].includes(new Date(DAY0 + 19800000 - back * 86400000).getUTCDay()));
    const bars = session(close, [[0, 0.1], [100, -0.2], [200, 0.25], [375, 0]], { seed: 7 + k, volume: 24000, noise: 0.2, wick: 0.1 });
    out.unshift(...join(bars, 5).map((b) => ({ ...b, t: b.t - back * 86400000 })));
  }
  return out;
}

test("a whole day: waiting, one press on a ready shot, its stop and way out, the grade at the end; nothing reaches Zerodha", async (t) => {
  const d = await bootDay({ noise: 0.1, wick: 0.05, shapes: { SBIN } });
  t.after(() => d.close());
  const { scanner, sniper } = d.made;
  scanner._live = () => true; // the stream is made up below
  sniper.setSettings(/** @type {any} */ ({ stocks: ["SBIN", "INFY", "TCS"], grade: "B", practice: true, maxShots: 2 }));
  /** @type {Record<string, ReturnType<typeof earlier>>} */
  const old = { SBIN: earlier(800), INFY: earlier(1500), TCS: earlier(3300) };
  const inst = Object.fromEntries([...d.sim.inst.values()].map((x) => [x.symbol, x]));
  /**
   * @type {any}
   */
  const asked = [];
  /**
   * @type {any}
   */
  let sent = null;
  let guarded = false;
  let atTarget = false;
  for (let m = 9 * 60 + 16; m <= 15 * 60 + 40; m += 1) {
    d.setTime(hm(m));
    await scanner._ensure();
    for (const st of [scanner.nifty, ...scanner.states.values()]) st.seededAt = 0;
    if (m % 5 === 0) for (let i = 0; i <= scanner.states.size; i += 1) await scanner._seedNext();
    for (const st of scanner.states.values()) {
      st.bars = [...old[st.symbol], ...st.bars.filter((b) => b.t >= DAY0)];
      const it = inst[st.symbol];
      scan.addTick(/** @type {any} */ (st), /** @type {any} */ ({ last: it.last, volume: 1000000 + m * 20000, open: it.open, high: it.high, low: it.low, prevClose: it.close, avgPrice: it.last }), d.clock.t);
    }
    // the rest of the market: thirty stocks a little up from their open
    for (let i = 0; i < 30; i += 1) scanner.rows.set(`X${i}`, /** @type {any} */ ({ ready: true, score: 0, agree: 0, eligible: false, next: { dir: "flat" }, f: { last: 100.4, dayOpen: 100 } }));
    scanner.readAll();
    await sniper.read();
    d.clock.t += 2500;
    await sniper.read();
    await d.made.chatTrade.paper.tick(); // the loop the server runs every few seconds
    await d.made.chatTrade.eodTick();
    const v = sniper.view();
    for (const a of v.asks) {
      if (a.kind === "target" && sent && a.shotId === sent.shotId) atTarget = true; // proposed, left without an answer on purpose
      if (a.kind === "ready" && !asked.some((/** @type {any} */ x) => x.id === a.id)) asked.push({ ...a, min: m });
      if (a.kind === "ready" && !sent) {
        const r = await d.req("POST", `/api/admin/market/sniper/${encodeURIComponent(a.shotId)}/take`, { cookie: d.admin, body: /** @type {any} */ ({ quantity: must(a.order).quantity, price: must(a.order).price, stop: must(a.order).stop, mode: a.mode }) });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        sent = a;
      }
    }
    const row = v.today.shots.find((x) => sent && x.id === sent.shotId);
    if (row && row.live) guarded = true;
    await sniper.minute();
  }
  assert.ok(sent, "a shot was offered and taken");
  assert.equal(sent.symbol, "SBIN");
  assert.equal(sent.side, "long");
  assert.equal(sent.practice, true, "never measured here: practice, and it says so");
  assert.ok(asked.every((/** @type {any} */ a) => a.symbol !== "INFY"), "no short while the market rises");
  assert.ok(asked.every((/** @type {any} */ a) => a.min >= S.DEFAULTS.fromMin && a.min < S.DEFAULTS.toMin), "never outside its hours");
  assert.ok(sent.order.stop < sent.order.price && sent.order.target > sent.order.price);
  assert.ok(guarded, "it was held, with its stop, on the paper book");
  assert.ok(atTarget, "at the target, closing was proposed; it waited for a press");
  const shots = sniper.shots({ days: 1 });
  const mine = shots.find((x) => x.id === sent.shotId);
  assert.equal(mine.live, false, "flat by the end of the day");
  assert.ok(mine.real && Number.isFinite(mine.real.net) && Number.isFinite(mine.real.r), JSON.stringify(mine));
  assert.match(mine.endWhy, /closed elsewhere/, "nobody pressed, so the end-of-day square-off closed it, and its result is still known");
  assert.ok(shots.filter((x) => x.status !== "open").every((x) => x.outcome && Number.isFinite(x.outcome.r)), "every ready shot is graded, taken or not");
  assert.ok(shots.filter((x) => x.status === "taken").length <= 2);
  assert.deepEqual(d.orders, [], "no order request reached Zerodha");
  t.diagnostic(JSON.stringify({ asked: asked.map((/** @type {any} */ a) => [hm(a.min), a.symbol, a.setup]), mine: { status: mine.status, endWhy: mine.endWhy, real: mine.real, outcome: mine.outcome } }));
});
