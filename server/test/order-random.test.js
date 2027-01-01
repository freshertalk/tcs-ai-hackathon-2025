"use strict";
// 31 December 2026: made-up trading sessions of random presses on the simulated Zerodha (no real order, no network): entries with a stop
// that goes by itself, exits, stops placed by hand, cancels, changes, "Exit all", two exits at once, a moving price, fills in parts, and
// answers that are lost before or after the order was carried out. After every step three things hold:
//   1. no position is ever turned the other way;
//   2. the closing orders at rest never come to more than is held (while no entry waits);
//   3. with every entry's stop left to the desk, what is held is covered by closing orders, or the owner has been warned.
// The sequences come from a seed, so a failure repeats itself. More of them: ORDER_SEEDS=500 node --test server/test/order-random.test.js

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
const { boot } = require("./chattrade-helpers");
/**
 * A test's own harness: what it was built with, and the helpers hung on it below.
 * @template T
 * @param {T} x
 * @returns {T & Record<string, any>}
 */
const harness = (x) => /** @type {T & Record<string, any>} */ (x);

const SYMBOL = "SBIN";
const rng = (/** @type {number} */ a) => () => {
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const settle = async (k = 30) => {
  for (let i = 0; i < k; i += 1) await new Promise((r) => setImmediate(r));
  await new Promise((r) => setTimeout(r, 3));
  for (let i = 0; i < k; i += 1) await new Promise((r) => setImmediate(r));
};

/**
 * One session. `covered`: every entry leaves its stop to the desk and nothing else touches the stops (rule 3).
 * @param {number} seed
 */
async function session(seed, /** @type {any} */ { covered }) {
  const R = rng(seed);
  const pick = (/** @type {string | any[]} */ a) => a[Math.floor(R() * a.length)];
  const s = harness(await boot());
  await s.switchOn();
  const T = s.made.trading;
  const sim = s.sim;
  /**
   * @type {string[]}
   */
  const log = [];
  const warned = [];
  T.watchPush((/** @type {any} */ ev) => ev.type === "notice" && (must(ev.notice).level === "warn" || must(ev.notice).level === "danger") && warned.push(must(ev.notice).title));
  let n = 0;
  let px = 800;
  let dir = 0;
  const ref = () => `rand-${seed}-${String((n += 1)).padStart(5, "0")}`;
  const qty = () => (sim.position(SYMBOL) || { quantity: 0 }).quantity;
  const live = () => sim.live(SYMBOL);
  const base = (/** @type {any} */ x) => ({ confirm: true, exchange: "NSE", symbol: SYMBOL, product: "MIS", clientRef: ref(), refPrice: px, ...x });
  const call = async (/** @type {string} */ name, /** @type {any} */ fn) => {
    try {
      await fn();
      log.push(`${name}: ok`);
    } catch (err) {
      log.push(`${name}: ${err.code || err.name}`);
      assert.ok(err.code || err.name === "KiteError", `seed ${seed}, ${name}: ${err.stack}`);
    }
  };
  const check = (/** @type {string} */ what) => {
    const q = qty();
    const closing = live().filter((/** @type {any} */ o) => o.transaction_type === ((Math.sign(q) || dir) > 0 ? "SELL" : "BUY"));
    const entries = live().length - closing.length;
    const waiting = closing.reduce((/** @type {any} */ a, /** @type {any} */ o) => a + o.pending_quantity, 0);
    log.push(`  ${what} → held ${q}, ${live().map((/** @type {any} */ o) => `${o.transaction_type} ${o.order_type} ${o.pending_quantity}@${o.trigger_price || o.price}`).join("; ") || "nothing waits"}, price ${px}`);
    const say = (/** @type {string} */ why) => `seed ${seed}: ${why}\n${log.slice(-14).join("\n")}`;
    assert.ok(!(dir && Math.sign(q) === -dir), say("the position was turned the other way"));
    assert.ok(entries > 0 || waiting <= Math.abs(q), say("more waits to close than is held"));
    if (covered) assert.ok(waiting >= Math.abs(q) || warned.length > 0, say("shares are held with no stop and nothing was said"));
  };
  const sweeps = async (/** @type {number} */ k) => {
    for (let i = 0; i < k; i += 1) {
      s.clock.t += 3100;
      await T.sweep();
      await settle();
    }
  };
  try {
    const steps = 12 + Math.floor(R() * 8);
    for (let i = 0; i < steps; i += 1) {
      s.clock.t += 3000 + Math.floor(R() * 20000);
      if (R() < 0.22) sim.fail({ method: pick(["POST", "PUT", "DELETE"]), path: /^\/orders\//, after: R() < 0.6, status: 504, thrown: R() < 0.3, message: "fetch failed" });
      if (R() < 0.15) sim.liquidity.set(`NSE:${SYMBOL}`, pick([3, 7, Infinity]));
      const q = qty();
      if (q === 0 && !live().length) dir = 0;
      const k = covered ? pick([0.1, 0.1, 0.1, 0.35, 0.78, 0.9, 0.9, 0.9]) : R();
      let what;
      if (k < 0.3 || (!q && !live().length)) {
        dir = dir || pick([1, -1]);
        const type = pick(["MARKET", "MARKET", "LIMIT", "SL"]);
        const o = base({ side: dir > 0 ? "BUY" : "SELL", type, quantity: pick([5, 10, 20]), stop: px - dir * pick([4, 8, 12]), autoStop: covered || R() < 0.8, ...(type === "LIMIT" ? { price: px - dir * pick([0, 2]) } : type === "SL" ? { trigger: px + dir * 2, price: px + dir * 3 } : {}) });
        what = `enter ${o.side} ${type} ${o.quantity} stop ${o.stop}`;
        await call(what, () => T.place(o, "o@t"));
        if (R() < 0.15) await call("the same press again", () => T.place(o, "o@t"));
      } else if (k < 0.45) {
        const type = covered ? "MARKET" : pick(["MARKET", "MARKET", "LIMIT"]);
        const o = base({ type, ...(R() < 0.5 ? { quantity: Math.max(1, Math.floor(Math.abs(q) * R())) } : {}), ...(type === "LIMIT" ? { price: px + dir * pick([0, 3]) } : {}) });
        what = `exit ${o.quantity || "all"} ${type}`;
        await call(what, () => T.exit(o, "o@t"));
      } else if (k < 0.55) {
        what = "a stop by hand";
        await call(what, () => T.place(base({ side: dir > 0 ? "SELL" : "BUY", type: "SL-M", quantity: pick([5, 10, Math.max(1, Math.abs(q))]), trigger: px - dir * pick([3, 6]), reduceOnly: true }), "o@t"));
      } else if (k < 0.72 && live().length) {
        const o = pick(live());
        what = k < 0.62 ? `cancel ${o.order_type}` : `change ${o.order_type}`;
        const change = R() < 0.5 ? { quantity: pick([3, 10, 25]) } : o.status === "TRIGGER PENDING" ? { trigger: px + (o.transaction_type === "BUY" ? 1 : -1) * pick([2, 5]) } : { price: px + pick([-1, 0, 1]) };
        await call(what, () => (k < 0.62 ? T.cancel("regular", o.order_id, /** @type {any} */ ({ confirm: true, clientRef: ref() }), "o@t") : T.modify("regular", o.order_id, { confirm: true, clientRef: ref(), ...change }, "o@t")));
      } else if (k < 0.76) {
        what = "exit all";
        await call(what, () => T.exitAll({ confirm: "EXIT ALL", cancelOpen: R() < 0.7, clientRef: ref() }, "o@t"));
      } else if (k < 0.82) {
        what = "two exits at once";
        const both = await Promise.allSettled([T.exit(base({}), "o@t"), T.exit(base({}), "o@t")]);
        for (const r of both) assert.ok(r.status === "fulfilled" || r.reason.code || r.reason.name === "KiteError", `seed ${seed}: ${/** @type {Extract<typeof r, { reason: unknown }>} */ (r).reason && /** @type {Extract<typeof r, { reason: unknown }>} */ (r).reason.stack}`);
      } else {
        px += pick([-6, -3, -1, 1, 3, 6]);
        what = `the price goes to ${px}`;
        sim.price("NSE", SYMBOL, px);
      }
      await settle();
      await sweeps(3);
      check(what);
    }
    // then the price runs through everything that waits, both ways
    sim.faults.length = 0;
    sim.liquidity.set(`NSE:${SYMBOL}`, Infinity);
    for (const move of [-30, 60, -70]) {
      px += move * (dir || 1);
      sim.price("NSE", SYMBOL, px);
      await settle(60);
      await sweeps(1);
      check(`the price runs to ${px}`);
    }
  } finally {
    await s.close();
  }
}

const COUNT = Math.max(2, Number(process.env.ORDER_SEEDS) || 16);
test("random presses: never turned the other way, never more waiting to close than is held", async () => {
  for (let i = 0; i < COUNT; i += 1) await session(100 + i, { covered: false });
});
test("random presses with the stop left to the desk: every held share is covered, or the owner is warned", async () => {
  for (let i = 0; i < COUNT; i += 1) await session(500 + i, { covered: true });
});
