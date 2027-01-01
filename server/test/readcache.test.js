"use strict";
// Shared account reads (trading/readcache.js, 6 Dec 2026): page views share, decisions read fresh, changes clear.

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
const { ReadCache } = require("../trading/readcache");
const { withPriority } = require("../kite-governor");
const { Metrics } = require("../metrics");

/**
 * @template T
 * @param {() => T} fn
 */
const view = (fn) => withPriority("interactive", fn, { display: true });

test("page views within a second share one read; each gets its own copy", async () => {
  let t = 1000;
  const c = new ReadCache({ now: () => t, metrics: new Metrics() });
  let reads = 0;
  const load = async () => ({ net: [{ symbol: "SBIN", qty: 10 }], n: ++reads });
  const [a, b] = await view(() => Promise.all([c.get("positions", load), c.get("positions", load)]));
  assert.equal(reads, 1, "the second view shared the read on its way");
  a.net[0].qty = 999;
  assert.equal(b.net[0].qty, 10, "a caller cannot change what another sees");
  const again = await view(() => c.get("positions", load));
  assert.equal(reads, 1);
  assert.equal(again.net[0].qty, 10);
  t += 1001;
  await view(() => c.get("positions", load));
  assert.equal(reads, 2, "older than a second: read again");
});

test("protection, approvals and writes always read fresh; page views may share that read", async () => {
  const c = new ReadCache({ metrics: new Metrics() });
  let reads = 0;
  /** @type {((v?: any) => void) | undefined} */
  let release;
  const gate = new Promise((r) => (release = r));
  const load = async () => {
    reads += 1;
    await gate;
    return { n: reads };
  };
  await view(() => c.get("orders", async () => ({ n: 0 })));
  const guard = withPriority("trade", () => c.get("orders", load));
  const approval = withPriority("interactive", () => c.get("orders", load)); // a POST: not a display
  const page = view(() => c.get("orders", load));
  must(release)();
  const [g, a, p] = await Promise.all([guard, approval, page]);
  assert.equal(reads, 2, "the guard and the approval each read for themselves; the page shared one of theirs");
  assert.ok(g.n >= 1 && a.n >= 1 && p.n >= 1);
});

test("an order update or a write clears everything: nothing read before it is handed out again", async () => {
  let t = 1000;
  const c = new ReadCache({ now: () => t, metrics: new Metrics() });
  let n = 0;
  const load = async () => ({ n: ++n });
  await view(() => c.get("positions", load));
  c.invalidate("order-update");
  const after = await view(() => c.get("positions", load));
  assert.equal(after.n, 2);
  // a read that started BEFORE the change is not shared with a view that asks after it
  t += 1500; // the stored answer is now too old for a view, so the next view sends a read
  /** @type {((v?: any) => void) | undefined} */
  let release;
  const slow = () => new Promise((r) => (release = () => r({ n: "old" })));
  const first = view(() => c.get("positions", slow));
  c.invalidate("write");
  const second = view(() => c.get("positions", load));
  await new Promise((r) => setImmediate(r)); // the reads start on the next turn
  must(release)();
  assert.equal((await first).n, "old");
  assert.equal((await second).n, 3, "the view after the change got a read sent after it");
  // and the old read did not overwrite the newer answer in the store
  assert.equal((await view(() => c.get("positions", load))).n, 3);
});

test("a failed read is not stored; the next asks again", async () => {
  const c = new ReadCache({ metrics: new Metrics() });
  let n = 0;
  await assert.rejects(view(() => c.get("funds", async () => { n += 1; throw new Error("Zerodha down"); })));
  const ok = await view(() => c.get("funds", async () => ({ n: ++n })));
  assert.equal(ok.n, 2);
});
