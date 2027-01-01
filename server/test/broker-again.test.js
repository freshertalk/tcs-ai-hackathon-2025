"use strict";
// 1 Jan 2027: a read an exit waits for is asked again when Zerodha is silent; a write never is.
const test = require("node:test");
const assert = require("node:assert/strict");
const { KiteBroker } = require("../trading/broker");

const awake = setInterval(() => {}, 1000); // the deadlines do not keep a process alive; the server has its port
test.after(() => clearInterval(awake));

const ok = (/** @type {never[]} */ data) => new Response(JSON.stringify({ status: "success", data }), { status: 200, headers: { "content-type": "application/json" } });
const silent = (/** @type {{ signal: { addEventListener: (arg0: string, arg1: () => void, arg2: { once: boolean; }) => void; reason: any; }; }} */ init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true }));
const broker = (/** @type {(...args: any[]) => any} */ fetchImpl) => Object.assign(new KiteBroker({ apiKey: "k", accessToken: "t", fetchImpl, gapMs: 0 }), { againMs: 40 });

test("positions: the second question answers while the first hangs, and the first is let go", async () => {
  /**
   * @type {any[]}
   */
  const signals = [];
  const b = broker((/** @type {any} */ url, /** @type {{ signal: any; }} */ init) => {
    signals.push(init.signal);
    return signals.length === 1 ? silent(init) : Promise.resolve(ok(/** @type {any} */ ({ net: [], day: [] })));
  });
  assert.deepEqual(await b.positions(), { net: [], day: [] });
  assert.equal(signals.length, 2);
  assert.equal(signals[0].aborted, true);
  assert.equal(signals[1].aborted, false);
});

test("a slow first answer still counts, a quick one asks once, a refusal is not asked again", async () => {
  let n = 0;
  const slow = broker(async (/** @type {any} */ url, /** @type {any} */ init) => {
    n += 1;
    if (n === 2) return silent(init);
    await new Promise((r) => setTimeout(r, 80));
    return ok([]);
  });
  assert.deepEqual(await slow.orders(), []);
  assert.equal(n, 2);
  n = 0;
  const quick = broker(async () => {
    n += 1;
    return ok([]);
  });
  await quick.orders();
  assert.equal(n, 1);
  n = 0;
  const no = broker(async () => {
    n += 1;
    throw new Error("socket hang up");
  });
  await assert.rejects(no.orders(), /socket hang up/);
  assert.equal(n, 1);
});

test("an order, a change, a cancel and any other read are sent once", async () => {
  let n = 0;
  const b = broker(async () => {
    n += 1;
    await new Promise((r) => setTimeout(r, 90));
    return ok(/** @type {any} */ ({ order_id: "1" }));
  });
  await b._req("POST", "/orders/regular", { quantity: 1 });
  await b._req("PUT", "/orders/regular/1", { quantity: 1 });
  await b._req("DELETE", "/orders/regular/1");
  await b._req("GET", "/trades");
  await b._req("POST", "/orders", {});
  assert.equal(n, 5);
});
