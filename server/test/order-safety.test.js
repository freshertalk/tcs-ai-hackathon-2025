"use strict";
// 28 December 2026: what the audit of the orders found (docs/architecture/39-sniper-desk.md, 7a). One test for each finding, on the
// simulated Zerodha: an answer that never came back, an exit refused after its stop was withdrawn, a change that made an entry
// larger, two closes of one position, orders racing each other. No real order, no network.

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
/**
 * A test's own harness: what it was built with, and the helpers hung on it below.
 * @template T
 * @param {T} x
 * @returns {T & Record<string, any>}
 */
const harness = (x) => /** @type {T & Record<string, any>} */ (x);
const { boot } = require("./chattrade-helpers");

let n = 0;
const ref = () => `os-${process.pid}-${String(++n).padStart(6, "0")}`;
const settle = async (k = 25) => {
  for (let i = 0; i < k; i += 1) await new Promise((r) => setImmediate(r));
};
/**
 * @param {test.TestContext} t
 * @param {any} [opts]
 */
async function desk(t, opts) {
  const s = harness(await boot(opts));
  t.after(() => s.close());
  s.t = s.made.trading;
  await s.switchOn();
  s.place = (/** @type {any} */ x) => s.t.place({ confirm: true, exchange: "NSE", symbol: "SBIN", product: "MIS", side: "BUY", type: "MARKET", clientRef: ref(), ...x }, "o@t");
  s.modify = (/** @type {any} */ id, /** @type {any} */ x) => s.t.modify("regular", id, { confirm: true, clientRef: ref(), ...x }, "o@t");
  s.exit = (/** @type {any} */ x) => s.t.exit({ confirm: true, exchange: "NSE", symbol: "SBIN", product: "MIS", clientRef: ref(), ...x }, "o@t");
  s.stop = (/** @type {any} */ quantity, /** @type {any} */ trigger, x = {}) => s.place({ side: "SELL", type: "SL-M", quantity, trigger, reduceOnly: true, ...x });
  s.qty = (y = "SBIN") => (s.sim.position(y) || { quantity: 0 }).quantity;
  s.resting = (y = "SBIN") => s.sim.live(y).filter((/** @type {any} */ o) => o.status === "TRIGGER PENDING");
  /** Zerodha refuses every order that `match` picks. */
  s.refuse = (/** @type {any} */ match) => {
    const route = s.sim._route.bind(s.sim);
    const body = { status: "error", message: "RMS: blocked", error_type: "OrderException" };
    s.sim._route = async (/** @type {any} */ u, /** @type {string} */ m, /** @type {any} */ f) => (m === "POST" && /orders\/regular/.test(u.pathname) && match(f) ? { ok: false, status: 400, json: async () => body, text: async () => JSON.stringify(body) } : route(u, m, f));
  };
  return s;
}
/** Waits for what a fill sets going (orders, reads, a notice): a fixed number of turns is too few on a busy machine. */
const until = async (/** @type {any} */ fn, what = "it") => {
  for (let i = 0; i < 400; i += 1) {
    if (fn()) return;
    await settle(10);
    if (i > 40) await new Promise((r) => setTimeout(r, 5));
  }
  assert.fail(`${what} never happened`);
};
const lost = { method: "POST", path: /^\/orders\/regular/, after: true, status: 504 }; // carried out, but the answer never came back

test("L1: an order whose answer was lost is never sent twice, with the same reference or a new one", async (t) => {
  const s = await desk(t);
  const r = ref();
  s.sim.fail(lost);
  await assert.rejects(() => s.place({ quantity: 10, clientRef: r }), (/** @type {any} */ e) => e.code === "uncertain");
  await assert.rejects(() => s.place({ quantity: 10, clientRef: r }), (/** @type {any} */ e) => e.code === "uncertain", "the same press gets the same answer");
  assert.equal(s.qty(), 10);
  await assert.rejects(() => s.place({ quantity: 10 }), (/** @type {any} */ e) => e.code === "already_sent" && /did reach Zerodha/.test(e.message), "a new press is told the first one arrived");
  assert.equal(s.qty(), 10);
  // another order is not held up by it, and a second one of the same kind is possible once the owner says so
  await s.place({ quantity: 11 });
  await s.place({ quantity: 10, again: true });
  assert.equal(s.qty(), 31);
});

test("L1: when the lost order did not arrive, sending it again works", async (t) => {
  const s = await desk(t);
  s.sim.fail({ ...lost, after: false });
  await assert.rejects(() => s.place({ quantity: 10 }), (/** @type {any} */ e) => e.code === "uncertain");
  await s.place({ quantity: 10 });
  assert.equal(s.qty(), 10);
});

test("L1: an order Zerodha took, whose answer was cut off on its way, is uncertain and not \"refused\" (31 Dec 2026)", async (t) => {
  const cuts = {
    "cut off": () => ({ ok: true, status: 200, json: async () => JSON.parse('{"status":"succ'), text: async () => "" }),
    "empty": () => ({ ok: true, status: 200, json: async () => null, text: async () => "null" }),
    "without its number": () => ({ ok: true, status: 200, json: async () => ({ status: "success", data: {} }), text: async () => "" }),
  };
  for (const [what, answer] of Object.entries(cuts)) {
    const s = await desk(t);
    const route = s.sim._route.bind(s.sim);
    let left = 1;
    s.sim._route = async (/** @type {any} */ u, /** @type {string} */ m, /** @type {any} */ f) => {
      const r = await route(u, m, f);
      return m === "POST" && /^\/orders\/regular/.test(u.pathname) && left-- > 0 ? answer() : r;
    };
    await assert.rejects(() => s.place({ quantity: 10 }), (/** @type {any} */ e) => e.code === "uncertain" && /check the order book/.test(e.message), what);
    assert.equal(s.qty(), 10, "it is at the exchange");
    await assert.rejects(() => s.place({ quantity: 10 }), (/** @type {any} */ e) => e.code === "already_sent", `${what}: a second press does not double it`);
    assert.equal(s.qty(), 10);
  }
});

test("L1: a lost entry that did arrive gets its stop like any other, and one that did not is said (31 Dec 2026)", async (t) => {
  const s = await desk(t);
  /**
   * @type {any}
   */
  /** @type {any[]} */
  /** @type {any[]} */
  const said = [];
  s.t.watchPush((/** @type {any} */ ev) => ev.type === "notice" && said.push(ev.notice));
  const turn = async (/** @type {number} */ ms) => {
    s.clock.t += ms;
    await s.t.sweep();
    await settle(40);
  };
  s.sim.fail(lost);
  await assert.rejects(() => s.place({ quantity: 10, refPrice: 800, stop: 790, autoStop: true }), (/** @type {any} */ e) => e.code === "uncertain");
  assert.deepEqual([s.qty(), s.resting().length], [10, 0]);
  await turn(3000);
  await until(() => s.resting().length === 1, "the stop of the lost entry");
  assert.deepEqual(s.resting().map((/** @type {any} */ o) => [o.transaction_type, o.order_type, o.quantity, o.trigger_price]), [["SELL", "SL-M", 10, 790]]);
  assert.ok(said.some((x) => /the order did reach Zerodha/.test(x.title)));
  await assert.rejects(() => s.place({ quantity: 10, refPrice: 800, stop: 790, autoStop: true }), (/** @type {any} */ e) => e.code === "already_sent", "found by then, a second press is still told so");
  await turn(3000);
  assert.equal(s.resting().length, 1, "one stop, not two");

  said.length = 0;
  s.sim.fail({ ...lost, after: false });
  await assert.rejects(() => s.place({ symbol: "INFY", quantity: 2, refPrice: 1500, stop: 1490, autoStop: true }), (/** @type {any} */ e) => e.code === "uncertain");
  await turn(3000);
  assert.deepEqual(said, /** @type {any[]} */ ([]), "too early to say");
  await turn(4000);
  assert.deepEqual(said.map((x) => x.title), ["INFY: the order did not reach Zerodha"]);
  await turn(4000);
  assert.equal(said.length, 1, "said once");
});

test("L3: an exit that never arrived: the stop withdrawn for it goes back; one that did arrive is followed (31 Dec 2026)", async (t) => {
  const s = await desk(t);
  /**
   * @type {any[]}
   */
  /** @type {any[]} */
  /** @type {any[]} */
  const said = [];
  s.t.watchPush((/** @type {any} */ ev) => ev.type === "notice" && said.push(ev.notice));
  await s.place({ quantity: 20 });
  await s.stop(20, 790);
  s.sim.fail({ ...lost, after: false });
  await assert.rejects(() => s.exit({}), (/** @type {any} */ e) => e.code === "uncertain" && /goes back by itself/.test(e.message));
  assert.equal(s.resting().length, 0);
  for (const ms of [3000, 4000]) {
    s.clock.t += ms;
    await s.t.sweep();
  }
  assert.deepEqual(s.resting().map((/** @type {any} */ o) => [o.quantity, o.trigger_price]), [[20, 790]]);
  assert.ok(said.some((x) => x.level === "danger" && /never reached Zerodha/.test(x.title) && /has been put back/.test(x.text)));
  // a limit exit that did arrive, its answer lost: withdrawn once the position is closed another way
  s.sim.fail(lost);
  await assert.rejects(() => s.exit({ type: "LIMIT", price: 805 }), (/** @type {any} */ e) => e.code === "uncertain");
  s.clock.t += 3000;
  await s.t.sweep();
  assert.equal(s.sim.live("SBIN").length, 1);
  s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 20 });
  await s.t.sweep();
  assert.deepEqual([s.qty(), s.sim.live("SBIN").length], [0, 0]);
});

test("L3: a stop whose withdrawal got no answer counts as withdrawn: the next one stays (31 Dec 2026)", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 15 });
  await s.stop(5, 790);
  await s.stop(10, 788);
  s.sim.fail({ method: "DELETE", path: /^\/orders\//, after: true, status: 504 });
  await s.exit({ quantity: 5 });
  assert.equal(s.qty(), 10);
  assert.equal(s.resting().reduce((/** @type {any} */ n, /** @type {any} */ o) => n + o.pending_quantity, 0), 10, "all that is held is still covered");
});

test("L2: Exit All that Zerodha refuses for one stock leaves that stock's stop in place", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 100 });
  await s.place({ symbol: "TATASTEEL", quantity: 100 });
  await s.stop(100, 790);
  await s.stop(100, 148, { symbol: "TATASTEEL" });
  await s.place({ symbol: "INFY", type: "LIMIT", price: 1400, quantity: 5 }); // an entry still waiting: cancelled as asked
  s.refuse((/** @type {any} */ f) => f.tradingsymbol === "SBIN" && f.order_type === "MARKET");
  const r = await s.t.exitAll({ confirm: "EXIT ALL", cancelOpen: true, clientRef: ref() }, "o@t");
  assert.equal(r.ok, false);
  assert.equal(s.qty("TATASTEEL"), 0);
  assert.equal(s.qty(), 100);
  assert.equal(s.resting().length, 1, "SBIN is still protected");
  assert.equal(s.sim.live("TATASTEEL").length + s.sim.live("INFY").length, 0);
});

test("L3: an exit the exchange rejects after accepting it gets its stop back, and the owner is told", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 100 });
  await s.stop(100, 790);
  /**
   * @type {any[]}
   */
  /** @type {any[]} */
  /** @type {any[]} */
  const said = [];
  s.t.watchPush((/** @type {any} */ ev) => ev.type === "notice" && said.push(ev.notice));
  await s.exit({ type: "LIMIT", price: 2000 }); // outside the day's circuit limits: accepted, then REJECTED
  await settle();
  assert.equal(s.sim.orders[s.sim.orders.length - 1].status, "REJECTED");
  await s.t.sweep();
  assert.equal(s.qty(), 100);
  assert.equal(s.resting().length, 1, "the stop is back");
  assert.equal(s.resting()[0].trigger_price, 790);
  assert.ok(said.some((x) => x.level === "danger" && /SBIN/.test(x.title + x.text) && /rejected/i.test(x.title + x.text)), JSON.stringify(said));
  await s.t.sweep();
  assert.equal(s.resting().length, 1, "once only");
});

test("L4: making a waiting entry larger passes the same checks as a new order", async (t) => {
  const s = await desk(t);
  await assert.rejects(() => s.place({ type: "LIMIT", price: 799, quantity: 600, stop: 780 }), (/** @type {any} */ e) => e.code === "shield_loss");
  const r = await s.place({ type: "LIMIT", price: 799, quantity: 10, stop: 780 });
  await assert.rejects(() => s.modify(r.orderId, { quantity: 600 }), (/** @type {any} */ e) => e.code === "shield_loss");
  /** @type {any} filled by the stand-in below */ let asked = null;
  s.t.preTrade = async (/** @type {any} */ o) => (asked = o);
  await s.modify(r.orderId, { quantity: 20 });
  assert.equal(asked && asked.quantity, 20, "the Risk Guardian is asked too");
  asked = null;
  await s.modify(r.orderId, { quantity: 5 });
  assert.equal(asked, null, "a smaller order adds no risk");
});

test("L4: on a locked day a waiting entry cannot be pushed into the market", async (t) => {
  const s = await desk(t);
  const r = await s.place({ type: "LIMIT", price: 799, quantity: 10, stop: 790 });
  s.t._shieldLockNow({ kind: "day", reason: "test" });
  await assert.rejects(() => s.modify(r.orderId, { price: 801 }), (/** @type {any} */ e) => e.code === "shield_day");
  await s.t.cancel("regular", r.orderId, { confirm: true, clientRef: ref() }, "o@t");
  assert.equal(s.qty(), 0);
});

test("L5: a second close beside a waiting close is refused: it could open a short", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 100 });
  await s.place({ side: "SELL", type: "LIMIT", price: 805, quantity: 100 });
  await assert.rejects(() => s.place({ side: "SELL", quantity: 100 }), (/** @type {any} */ e) => e.code === "exit_waiting");
  s.sim.price("NSE", "SBIN", 806);
  await settle();
  assert.equal(s.qty(), 0);
});

test("L5: a resting stop never stops the owner from closing by the ticket", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 100 });
  await s.stop(100, 790);
  s.t._shieldLockNow({ kind: "day", reason: "test" });
  await s.place({ side: "SELL", quantity: 100 });
  assert.equal(s.qty(), 0);
});

test("L8: orders sent at the same moment share the room that is left, and open risk is counted", async (t) => {
  const s = await desk(t);
  const st = await s.t.shieldStatus();
  assert.ok(st.day.left > 0 && st.trade.cap > 0);
  assert.deepEqual(s.t.status().shieldDay, { day: st.day.limit, trade: st.trade.cap }, "the pages read the same rupees with the plain status");
  // each risks about 0.9 of one trade's cap: the day's limit is two caps, so the third cannot fit
  const quantity = Math.floor((st.trade.cap * 0.9) / 25);
  const one = () => s.place({ quantity, stop: 775 }).then(() => "sent", (/** @type {any} */ e) => e.code);
  const got = await Promise.all([one(), one(), one()]);
  assert.equal(got.filter((/** @type {string} */ x) => x === "sent").length, 2, JSON.stringify(got));
  assert.ok(got.includes("shield_loss"));
});

test("L9: Trading switched OFF while an entry is being checked stops the entry", async (t) => {
  const s = await desk(t);
  const read = s.t.positions.bind(s.t);
  let done = false;
  s.t.positions = async () => {
    const r = await read();
    if (!done) {
      done = true;
      await s.switchOff();
    }
    return r;
  };
  await assert.rejects(() => s.place({ quantity: 10 }), (/** @type {any} */ e) => e.code === "trading_off");
  assert.equal(s.qty(), 0);
});

test("L10: a stop placed while the sweep is reading the order book is still watched", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 100 });
  const read = s.t.orders.bind(s.t);
  /** @type {(v?: any) => void} */
  /** @type {((v?: unknown) => void) | undefined} */
  let release;
  let first = true;
  s.t.orders = async () => {
    const r = await read();
    if (first) {
      first = false;
      await new Promise((z) => (release = z));
    }
    return r;
  };
  const sweep = s.t.sweep();
  await settle();
  await s.stop(100, 790);
  must(release)();
  await sweep;
  s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 100 }); // closed by hand in Kite
  await settle();
  s.t.readCache.invalidate("test");
  await s.t.sweep();
  assert.equal(s.resting().length, 0, "the stop cannot fire later and open a short");
});

test("L11: a stop named with one trade does not belong to the next one", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 10, stop: 790 });
  assert.equal(s.t.shieldFor("NSE:SBIN:MIS").stop, 790);
  await s.t.positions();
  await s.exit({});
  await settle();
  s.t.readCache.invalidate("test");
  await s.t.positions();
  assert.equal(s.t.shieldFor("NSE:SBIN:MIS").stop, null);
  // an entry the exchange rejected leaves none either
  await s.place({ type: "LIMIT", price: 2000, quantity: 1, stop: 790 }).catch(() => {});
  await settle();
  assert.equal(s.t.shieldFor("NSE:SBIN:MIS").stop, null);
});

test("L12: Exit All waits for its own cancels before it plans the exits", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 100 });
  await s.exit({ type: "LIMIT", price: 810 });
  // the exchange takes a moment to cancel: the order reads CANCEL PENDING first
  const route = s.sim._route.bind(s.sim);
  s.t._confirmWaits = [0, 30, 60, 120];
  s.sim._route = async (/** @type {any} */ u, /** @type {string} */ m, /** @type {any} */ f) => {
    if (m !== "DELETE") return route(u, m, f);
    const o = s.sim.live("SBIN")[0];
    const was = o.status;
    o.status = "CANCEL PENDING";
    setTimeout(() => {
      o.status = was;
      route(u, m, f).catch(() => {});
    }, 40);
    return { ok: true, status: 200, json: async () => ({ status: "success", data: { order_id: o.order_id } }), text: async () => "" };
  };
  const r = await s.t.exitAll({ confirm: "EXIT ALL", cancelOpen: true, clientRef: ref() }, "o@t");
  assert.equal(r.ok, true);
  assert.equal(s.qty(), 0, JSON.stringify(r.results));
});

test("L15: a stop-market entry is measured from its trigger, so its own stop counts", async (t) => {
  const s = await desk(t);
  const judge = (/** @type {any} */ x) => s.t._shieldJudge(s.t._form({ exchange: "NSE", symbol: "SBIN", product: "MIS", side: "SELL", ...x }), x, 800);
  const slm = await judge({ type: "SL-M", trigger: 770, stop: 795, quantity: 100 });
  const sl = await judge({ type: "SL", trigger: 770, price: 770, stop: 795, quantity: 100 });
  assert.equal(slm.risk.named, true);
  assert.equal(slm.risk.loss, sl.risk.loss);
});

test("L16: the stop of a position larger than one order may be, can still be moved", async (t) => {
  const s = await desk(t);
  s.sim.manual({ symbol: "TATASTEEL", side: "BUY", quantity: 6000 });
  s.sim.manual({ symbol: "TATASTEEL", side: "SELL", quantity: 6000, type: "SL-M", trigger: 145 });
  const o = s.sim.live("TATASTEEL")[0];
  assert.ok(o, "a resting stop for 6,000");
  await s.modify(o.order_id, { quantity: 6000, trigger: 146 });
  assert.equal(s.sim.live("TATASTEEL")[0].trigger_price, 146);
  await assert.rejects(() => s.modify(o.order_id, { quantity: 7000 }));
});

test("30 Dec 2026: the Loss Shield counts one sector as one bet, waiting entries included; closing always goes", async (t) => {
  const s = await desk(t, { stocks: { SBIN: [800, 5], HDFCBANK: [1700, 5], AXISBANK: [1150, 5], TATASTEEL: [150, 5], INFY: [1500, 5] } });
  s.t.setShield({ tradesPerDay: 0 }, "o@t");
  await s.place({ quantity: 10, stop: 790 });
  await s.place({ symbol: "HDFCBANK", type: "LIMIT", price: 1690, quantity: 5, stop: 1670 }); // still waiting
  const third = { symbol: "AXISBANK", quantity: 5, stop: 1140 };
  await assert.rejects(() => s.place(third), (/** @type {any} */ e) => e.code === "shield_sector" && e.status === 423 && /SBIN, HDFCBANK/.test(e.message));
  assert.equal(s.qty("AXISBANK"), 0);
  const pre = await s.t.preview({ exchange: "NSE", product: "MIS", side: "BUY", type: "MARKET", refPrice: 1150, ...third });
  assert.ok(pre.checks.some((/** @type {any} */ c) => c.id === "shield" && !c.ok && /Banks/.test(c.text)), "the ticket says it before the press");
  await s.place({ symbol: "AXISBANK", side: "SELL", quantity: 5, stop: 1160 }); // the other way
  // a third long elsewhere: judged by how closely its daily returns move with those open
  const closes = (/** @type {any} */ f) => ({ candles: Array.from({ length: 80 }, (_, i) => ({ t: new Date(Date.UTC(2026, 8, 1 + i)).toISOString(), c: f(i) })) });
  const wave = (/** @type {number} */ i) => 100 + 5 * Math.sin(i * 1.7);
  s.made.market.daily = async (/** @type {string} */ y) => /** @type {any} */ ((y === "TATASTEEL" ? closes((/** @type {any} */ i) => wave(i) * 1.5) : y === "SBIN" ? closes(wave) : closes((/** @type {number} */ i) => 100 + 5 * Math.cos(i * (y === "INFY" ? 0.9 : 2.6)))));
  await assert.rejects(() => s.place({ symbol: "TATASTEEL", quantity: 10, stop: 148 }), (/** @type {any} */ e) => e.code === "shield_alike" && /moves with SBIN/.test(e.message));
  await s.place({ symbol: "INFY", quantity: 2, stop: 1480 });
  assert.equal(s.qty("INFY"), 2);
  s.made.market.daily = async () => {
    throw new Error("no candles");
  };
  await s.exit({});
  assert.equal(s.qty(), 0, "a way out never waits for any of it");
});

test("31 Dec 2026: the Loss Shield refuses a new position when the account cannot be read, and never a way out", async (t) => {
  const s = await desk(t);
  s.t.shieldRetryMs = 0;
  await s.place({ quantity: 10, stop: 790 });
  const body = { exchange: "NSE", symbol: "INFY", product: "MIS", side: "BUY", type: "MARKET", quantity: 2, refPrice: 1500, stop: 1480 };
  assert.equal((await s.t.preview(body)).shield.ok, true, "judged while the account can be read");

  // Zerodha does not answer for the positions: looked at once more, then refused; nothing reaches the exchange
  const { livePositions } = s.t;
  const positions = s.t.positions.bind(s.t);
  let reads = 0;
  const down = async () => {
    reads += 1;
    throw new Error("Gateway timeout.");
  };
  s.t.livePositions = down;
  s.t.positions = down;
  const sentBefore = s.sim.orders.length;
  await assert.rejects(() => s.place({ symbol: "INFY", quantity: 2, stop: 1480 }), (/** @type {any} */ e) => e.code === "shield_unread" && e.status === 423 && /Your positions could not be read from Zerodha \(Gateway timeout\)\. So this order cannot be measured/.test(e.message) && /no new position is opened until it can/.test(e.message));
  assert.equal(s.sim.orders.length, sentBefore);
  const pre = await s.t.preview(body);
  assert.deepEqual([pre.ok, pre.shield.ok, pre.shield.code], [false, false, "shield_unread"]);
  assert.match(pre.checks.find((/** @type {any} */ c) => c.id === "shield").text, /^Loss Shield: Your positions could not be read/);
  assert.deepEqual(await s.t.shieldFit({ symbol: "INFY", side: "BUY", quantity: 2, price: 1500, stop: 1480 }).then((/** @type {any} */ f) => [f.ok, f.standing, /could not be read/.test(f.text)]), [false, false, true]);
  // a way out is still sent: the stop for what is held, marked as a closing order
  reads = 0;
  await s.stop(10, 790);
  assert.equal(s.resting().length, 1);
  s.t.livePositions = livePositions;
  s.t.positions = positions;
  await s.place({ symbol: "INFY", quantity: 2, stop: 1480 });
  assert.equal(s.qty("INFY"), 2, "readable again: judged and sent");

  // the capital is unknown while a limit is a share of it: the loss at the stop cannot be measured, so nothing new opens
  const capital = s.t._shieldCapital.bind(s.t);
  const capitalRead = s.t._shieldCapitalRead.bind(s.t);
  s.t._shieldCapital = () => null;
  s.t._shieldCapitalRead = async () => null;
  await assert.rejects(() => s.place({ symbol: "TATASTEEL", quantity: 5, stop: 148 }), (/** @type {any} */ e) => e.code === "shield_unread" && /Your capital could not be read from Zerodha, and none is set in the Loss Shield's settings\./.test(e.message));
  await s.exit({ symbol: "INFY" });
  assert.equal(s.qty("INFY"), 0, "closing never waits for it");
  s.t._shieldCapital = capital;
  s.t._shieldCapitalRead = capitalRead;
  await s.place({ symbol: "TATASTEEL", quantity: 5, stop: 148 });
  assert.equal(s.qty("TATASTEEL"), 5);
});

test("30 Dec 2026: an intraday entry with no stop is said when it fills, with the stop to place; the desk places none by itself", async (t) => {
  const s = await desk(t);
  /**
   * @type {any[]}
   */
  /** @type {any[]} */
  /** @type {any[]} */
  const said = [];
  s.t.watchPush((/** @type {any} */ ev) => ev.type === "notice" && said.push(ev.notice));
  const body = { exchange: "NSE", symbol: "SBIN", product: "MIS", side: "BUY", type: "MARKET", quantity: 10, refPrice: 800 };
  const pre = await s.t.preview(body);
  assert.deepEqual(pre.stopHint, { price: 784, from: "2% from the price, the distance the Loss Shield assumes" });
  s.t.planStop = (/** @type {string} */ y, /** @type {string} */ side) => (y === "SBIN" && side === "BUY" ? 792.5 : null);
  assert.deepEqual((await s.t.preview(body)).stopHint, { price: 792.5, from: "the desk's plan for this stock" });
  s.t.planStop = () => 802; // on the wrong side of the price: not offered
  assert.equal((await s.t.preview(body)).stopHint.price, 784);

  const r = await s.place({ quantity: 10, refPrice: 800 });
  await settle();
  assert.equal(r.bare.stop.price, 784);
  assert.equal(s.sim.orders.length, 1, "only the entry went");
  const n = said.find((x) => x.kind === "no-stop");
  assert.equal(n.level, "warn");
  assert.match(n.title, /SBIN is open with no stop-loss/);
  assert.deepEqual(n.entry, { orderId: r.orderId, exchange: "NSE", symbol: "SBIN", side: "BUY", product: "MIS", quantity: 10, of: 10, stop: 784, from: "2% from the price, the distance the Loss Shield assumes", named: false });
  assert.ok(s.made.critical.since(0).items.some((/** @type {any} */ x) => x.kind === "no-stop" && x.symbol === "SBIN"), "it stays as a critical alert");

  // the one press the page then sends: an ordinary order that may only reduce; a second one is refused
  await s.stop(10, n.entry.stop);
  assert.equal(s.resting().length, 1);
  await assert.rejects(() => s.stop(10, n.entry.stop), (/** @type {any} */ e) => e.code === "would_open");

  // an entry with its stop named: told quietly, and no alert
  said.length = 0;
  const q = await s.place({ symbol: "INFY", quantity: 2, stop: 1480 });
  await settle();
  assert.equal(q.bare, undefined);
  assert.deepEqual([said[0].kind, said[0].level, said[0].entry.stop, said[0].entry.named], ["stop-due", "info", 1480, true]);
  // a way out, and an entry the exchange refuses: nothing is said
  said.length = 0;
  await s.exit({ symbol: "INFY" });
  await s.place({ symbol: "TATASTEEL", type: "LIMIT", price: 900, quantity: 1, stop: 149 }).catch(() => {});
  await settle();
  assert.deepEqual(said.filter((x) => x.entry), []);
});

/* ------------------------------------------------- 31 December 2026: what a second reading of the orders found */

const fresh = async (/** @type {any} */ s) => {
  await settle();
  s.t.readCache.invalidate("test");
};

test("31 Dec 2026: a restart keeps the closing orders sent from here, so a stop whose position is closed in Kite is still withdrawn", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 100, stop: 790 });
  await s.stop(100, 790);
  const { TradingService } = require("../trading/service");
  const again = () => new TradingService({ dir: s.t.dir, docs: s.t.docs, store: s.t.store, market: s.t.market, fetchImpl: s.t.fetch, now: s.t.now, log: s.t.log, gapMs: 0 });
  assert.deepEqual([...again()._closers], [...s.t._closers], "the new process knows them");
  s.t._closers = new Map(again()._closers);
  s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 100 });
  await fresh(s);
  await s.t.sweep();
  await fresh(s);
  await s.t.sweep(); // the next look finds it withdrawn
  assert.equal(s.resting().length, 0, "withdrawn");
  s.sim.price("NSE", "SBIN", 789);
  await settle();
  assert.equal(s.qty(), 0, "nothing opened the other way");
  assert.equal(again()._closers.size, 0, "and forgotten once it is over");
  // another day's are not read
  s.t._closer("77", { key: "NSE:SBIN:MIS", side: "SELL" });
  s.t.store.update((/** @type {any} */ d) => (d.trading.following.day = "2020-01-01"));
  assert.equal(again()._closers.size, 0);
});

test("31 Dec 2026: an entry still waiting at a restart is told when it has filled, from the order book if the stream said nothing", async (t) => {
  const s = await desk(t);
  const r = await s.place({ type: "LIMIT", price: 795, quantity: 10 });
  await settle();
  assert.deepEqual(Object.keys(s.t.store.data.trading.following.opened), [r.orderId]);
  /**
   * @type {any[]}
   */
  /** @type {any[]} */
  /** @type {any[]} */
  const said = [];
  s.t.watchPush((/** @type {any} */ ev) => ev.type === "notice" && said.push(ev.notice));
  const heard = s.t._tellOpened;
  s.t._tellOpened = () => {}; // the fill is not heard
  s.sim.price("NSE", "SBIN", 794);
  await fresh(s);
  s.t._tellOpened = heard;
  assert.equal(s.qty(), 10);
  await s.t.sweep();
  assert.deepEqual(said.filter((x) => x.entry).map((x) => [x.kind, x.entry.quantity]), [["no-stop", 10]]);
  assert.deepEqual(s.t.store.data.trading.following.opened, {});
});

test("31 Dec 2026: with autoStop the named stop rests at the exchange the moment the entry fills, with no second press", async (t) => {
  const s = await desk(t);
  /**
   * @type {any[]}
   */
  /** @type {any[]} */
  /** @type {any[]} */
  const said = [];
  s.t.watchPush((/** @type {any} */ ev) => ev.type === "notice" && said.push(ev.notice));
  const r = await s.place({ quantity: 10, refPrice: 800, stop: 790, autoStop: true });
  await until(() => said.some((x) => x.level === "ok"), "the stop's own note");
  assert.equal(r.bare, undefined, "a named stop is not a bare entry");
  const rest = s.resting();
  assert.deepEqual(rest.map((/** @type {any} */ o) => [o.transaction_type, o.order_type, o.quantity, o.trigger_price, o.product]), [["SELL", "SL-M", 10, 790, "MIS"]]);
  assert.equal(s.qty(), 10);
  const due = said.find((x) => x.kind === "stop-due");
  assert.deepEqual([due.level, due.entry.auto, due.entry.stop, due.entry.quantity], ["info", true, 790, 10]);
  assert.match(due.title, /your stop is being placed/);
  const ok = said.find((x) => x.level === "ok");
  assert.match(ok.title, /SBIN: stop-loss placed/);
  assert.deepEqual([ok.kind, ok.placed], ["stop-placed", { orderId: rest[0].order_id, entryId: r.orderId, quantity: 10 }], "what a page needs to take its strip away");
  assert.match(ok.text, new RegExp(`sell of 10 at ₹790 rests at the exchange \\(order ${rest[0].order_id}\\)`));
  assert.deepEqual(said.filter((x) => x.level === "warn" || x.level === "danger"), []);
  // the stop is counted like one placed by hand: a second is refused, and closing the position withdraws it
  await assert.rejects(() => s.stop(10, 790), (/** @type {any} */ e) => e.code === "would_open");
  await s.exit({});
  await until(() => s.resting().length === 0, "the stop of a closed position being withdrawn");
  assert.equal(s.qty(), 0);

  // without the choice nothing is sent by itself (as before), and a stop named on the wrong side of the price is never sent
  said.length = 0;
  await s.place({ symbol: "INFY", quantity: 2, stop: 1480 });
  await until(() => said.some((x) => x.entry), "the fill being said");
  await settle(80);
  assert.equal(s.resting("INFY").length, 0);
  assert.deepEqual(said.filter((x) => x.entry).map((x) => [x.kind, x.entry.auto]), [["stop-due", undefined]]);
});

test("31 Dec 2026: a fill that was never heard still gets its stop: the order book says it within seconds", async (t) => {
  const s = await desk(t);
  assert.equal(s.t._stopWaits(1), false, "nothing waits: the sweeper keeps its slow turn");
  const heard = s.t._tellOpened;
  s.t._tellOpened = () => {}; // Zerodha's word of the fill is lost
  await s.place({ quantity: 10, refPrice: 800, stop: 790, autoStop: true });
  await settle(80);
  s.t._tellOpened = heard;
  assert.equal(s.resting().length, 0);
  assert.deepEqual([1, 2, 3].map((n) => s.t._stopWaits(n)), [true, true, true], "looked for on every turn in its first half minute");
  s.clock.t += 31000;
  assert.deepEqual([1, 2, 3].map((n) => s.t._stopWaits(n)), [false, false, true], "then on every third");
  await s.t.sweep("o@t");
  await until(() => s.resting().length === 1, "the stop after the sweep");
  assert.deepEqual(s.resting().map((/** @type {any} */ o) => [o.transaction_type, o.quantity, o.trigger_price]), [["SELL", 10, 790]]);
  assert.equal(s.t._stopWaits(3), false, "placed: nothing waits any more");
});

test("31 Dec 2026: an entry that fills in parts gets a stop for each part as it fills, never for more than is held", async (t) => {
  const s = await desk(t);
  s.sim.liquidity.set("NSE:SBIN", 30);
  const total = () => s.resting().reduce((/** @type {any} */ n, /** @type {any} */ o) => n + o.pending_quantity, 0);
  await s.place({ type: "LIMIT", price: 800, quantity: 100, stop: 790, autoStop: true });
  await until(() => total() === 30, "the first part's stop");
  assert.equal(s.qty(), 30);
  for (const held of [60, 90, 100]) {
    s.sim.price("NSE", "SBIN", 800);
    await until(() => total() === held, `the stop for ${held}`);
    assert.equal(s.qty(), held);
  }
  assert.deepEqual(s.resting().map((/** @type {any} */ o) => o.quantity), [30, 30, 30, 10]);
  s.sim.price("NSE", "SBIN", 800);
  await s.t.sweep("o@t");
  await settle(80);
  assert.equal(total(), 100, "told again, nothing more is sent");
});

test("31 Dec 2026: a stop that cannot be placed by itself is said as a warning that stays, and one press still places it", async (t) => {
  const s = await desk(t);
  s.t.stopRetryMs = 0;
  /**
   * @type {any[]}
   */
  /** @type {any[]} */
  /** @type {any[]} */
  const said = [];
  s.t.watchPush((/** @type {any} */ ev) => ev.type === "notice" && said.push(ev.notice));
  const warned = () => said.filter((x) => x.level === "warn");

  // Zerodha refuses it
  s.refuse((/** @type {any} */ f) => f.order_type === "SL-M");
  await s.place({ quantity: 10, refPrice: 800, stop: 790, autoStop: true });
  await until(() => warned().length === 1, "the warning");
  assert.equal(s.resting().length, 0);
  assert.deepEqual([warned()[0].kind, warned()[0].entry.quantity, warned()[0].entry.stop, warned()[0].entry.named], ["stop-due", 10, 790, true]);
  assert.match(warned()[0].title, /SBIN: the stop was NOT placed/);
  assert.match(warned()[0].text, /10 SBIN have no stop at the exchange: .*RMS: blocked/);
  assert.ok(s.made.critical.since(0).items.some((/** @type {any} */ x) => x.symbol === "SBIN" && /NOT placed/.test(x.title)), "it stays as a critical alert");
  await settle(80);
  assert.equal(warned().length, 1, "it is not tried again by itself");

  // the price is already beyond the stop when the entry fills: nothing is sent, and it is said why
  said.length = 0;
  s.sim._route = Object.getPrototypeOf(s.sim)._route.bind(s.sim);
  await s.place({ symbol: "INFY", quantity: 2, refPrice: 1500, stop: 1490, autoStop: true, type: "LIMIT", price: 1500 });
  await until(() => s.resting("INFY").length === 1, "the stop placed while the price is above it");
  await s.exit({ symbol: "INFY" });
  await until(() => s.resting("INFY").length === 0, "its withdrawal");
  await settle(80);
  said.length = 0;
  const heard = s.t._tellOpened.bind(s.t);
  /**
   * @type {any[]}
   */
  /** @type {any[]} */
  let fills = [];
  s.t._tellOpened = (/** @type {any} */ u) => fills.push(u); // the fill is held back while the price falls through the stop
  await s.place({ symbol: "INFY", quantity: 2, refPrice: 1500, stop: 1490, autoStop: true });
  s.sim.price("NSE", "INFY", 1485);
  const quotes = s.made.market.quotes.bind(s.made.market);
  s.made.market.quotes = async () => /** @type {any} */ (({ quotes: { INFY: { last: 1485 } } })); // the test's clock stands still, and so would the quote kept
  s.t._tellOpened = heard;
  for (const u of fills) heard(u);
  await until(() => warned().length === 1, "the warning that the price has passed the stop");
  s.made.market.quotes = quotes;
  assert.equal(s.resting("INFY").length, 0);
  assert.equal(s.sim.orders.filter((/** @type {any} */ o) => o.tradingsymbol === "INFY" && o.order_type === "SL-M" && o.status === "REJECTED").length, 0, "it was not sent to be refused");
  assert.match(warned()[0].text, /the price \(₹1485\) is already beyond your stop \(₹1490\)/);

  // the trading switch was turned off between the press and the fill
  said.length = 0;
  fills = [];
  s.t._tellOpened = (/** @type {any} */ u) => fills.push(u);
  await s.place({ symbol: "TATASTEEL", quantity: 5, refPrice: 150, stop: 148, autoStop: true });
  await s.switchOff();
  s.t._tellOpened = heard;
  for (const u of fills) heard(u);
  await until(() => warned().length === 1, "the warning that trading is off");
  assert.equal(s.resting("TATASTEEL").length, 0);
  assert.match(warned()[0].title, /TATASTEEL: the stop was NOT placed/);
});

test("31 Dec 2026: a stop the exchange rejects after accepting it is said; one already placed by hand, or a closed position, is no alarm", async (t) => {
  const s = await desk(t);
  s.t.stopRetryMs = 0;
  /**
   * @type {any[]}
   */
  /** @type {any[]} */
  /** @type {any[]} */
  const said = [];
  s.t.watchPush((/** @type {any} */ ev) => ev.type === "notice" && said.push(ev.notice));
  const heard = s.t._tellOpened.bind(s.t);
  /**
   * @type {any[]}
   */
  /** @type {any[]} */
  const held = [];
  const hold = () => (s.t._tellOpened = (/** @type {any} */ u) => held.push(u));
  const release = async (/** @type {RegExp} */ re) => {
    s.t._tellOpened = heard;
    for (const u of held.splice(0)) heard(u);
    await until(() => said.some((x) => re.test(x.title)), `the note ${re}`);
    await settle(40);
  };

  // rejected by the exchange after the answer: the quote the desk saw was still above the stop
  const quotes = s.made.market.quotes.bind(s.made.market);
  hold();
  await s.place({ quantity: 10, refPrice: 800, stop: 790, autoStop: true });
  s.sim.price("NSE", "SBIN", 788);
  s.made.market.quotes = async () => /** @type {any} */ (({ quotes: { SBIN: { last: 800 } } }));
  await release(/the stop was REJECTED/);
  s.made.market.quotes = quotes;
  assert.equal(s.resting().length, 0);
  const rej = said.find((x) => /the stop was REJECTED/.test(x.title));
  assert.deepEqual([rej.level, rej.kind, rej.entry.quantity], ["warn", "stop-due", 10]);
  assert.match(rej.text, /Zerodha rejected it \(Trigger price for stoploss sell orders should be lower/);
  s.sim.price("NSE", "SBIN", 800);
  await s.exit({});
  await until(() => s.qty() === 0, "the exit");

  // the owner placed the stop by hand first: no second one, and no warning
  said.length = 0;
  hold();
  await s.place({ symbol: "INFY", quantity: 2, refPrice: 1500, stop: 1490, autoStop: true });
  await s.place({ symbol: "INFY", side: "SELL", type: "SL-M", quantity: 2, trigger: 1490, reduceOnly: true });
  await release(/INFY: no second stop was placed/);
  assert.equal(s.resting("INFY").length, 1);
  assert.deepEqual(said.filter((x) => x.level === "warn"), []);

  // the position was closed before the fill was heard: nothing to protect
  said.length = 0;
  hold();
  await s.place({ symbol: "TATASTEEL", quantity: 5, refPrice: 150, stop: 148, autoStop: true });
  await s.exit({ symbol: "TATASTEEL" });
  await release(/TATASTEEL: no second stop was placed/);
  assert.equal(s.resting("TATASTEEL").length, 0);
  assert.deepEqual(said.filter((x) => x.level === "warn"), []);

  // with the Risk Guardian in Live the stop is left to it
  said.length = 0;
  s.t.guardianLive = () => true;
  await s.place({ symbol: "TATASTEEL", quantity: 5, refPrice: 150, stop: 148, autoStop: true });
  await until(() => said.some((x) => /the stop is left to the Risk Guardian/.test(x.title)), "the note that the Guardian keeps the stop");
  assert.equal(s.resting("TATASTEEL").length, 0);
});

test("31 Dec 2026: an entry that fills in part is said at once, and once more when more of it has filled", async (t) => {
  const s = await desk(t);
  const r = await s.place({ type: "LIMIT", price: 795, quantity: 100 });
  await settle();
  /**
   * @type {any}
   */
  /** @type {any[]} */
  /** @type {any[]} */
  const said = [];
  s.t.watchPush((/** @type {any} */ ev) => ev.type === "notice" && ev.notice.entry && said.push([ev.notice.entry.quantity, ev.notice.entry.of]));
  const u = (/** @type {string} */ status, /** @type {number} */ filled) => s.t._tellOpened({ id: r.orderId, status, filled, quantity: 100, average: 795 });
  u("OPEN", 0);
  assert.deepEqual(said, []);
  u("OPEN", 30);
  u("OPEN", 60);
  assert.deepEqual(said, [[30, 100]]);
  u("CANCELLED", 60);
  assert.deepEqual(said, [[30, 100], [60, 100]]);
  u("CANCELLED", 60);
  assert.equal(said.length, 2);
});

test("31 Dec 2026: a stop for some of the shares covers only those when the open risk is counted", async (t) => {
  const s = await desk(t);
  s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 200 });
  await fresh(s);
  const cfg = s.t._shield();
  const bare = await s.t._openRisk(cfg);
  assert.deepEqual(bare.none, ["SBIN"]);
  await s.stop(1, 799);
  await fresh(s);
  const one = await s.t._openRisk(cfg);
  assert.deepEqual(one.none, ["SBIN"], "199 of 200 have no stop");
  assert.ok(one.loss > bare.loss * 0.99, `${one.loss} of ${bare.loss}`);
  await s.stop(99, 796);
  await s.stop(100, 790);
  await fresh(s);
  const all = await s.t._openRisk(cfg);
  assert.deepEqual([all.loss, all.none], [1 + 99 * 4 + 100 * 10, []], "each at its own trigger");
});

test("31 Dec 2026: the stop named with an entry is remembered when the shield does not measure the order", async (t) => {
  const s = await desk(t);
  s.t.funds = async () => {
    throw new Error("funds down");
  };
  // with a limit that is a share of the capital, an unread capital now refuses the entry (see the test above): this is the
  // other case, no such limit set, where nothing is measured and the stop is the owner's all the same
  await s.t.setShield({ dayLossPct: 0, weekLossPct: 0, tradeLossPct: 0, sectorLossPct: 0 }, "o@t");
  await s.place({ quantity: 10, stop: 790, refPrice: 800 });
  assert.equal(s.t._shieldStops()["NSE:SBIN:MIS"].stop, 790);
  await s.place({ symbol: "INFY", quantity: 1, stop: 1600, refPrice: 1500 }).catch(() => {}); // on the wrong side of the price: not a stop
  assert.equal(s.t._shieldStops()["NSE:INFY:MIS"], undefined);
});

test("31 Dec 2026: an intraday entry from the broker's square-off time is refused; a way out and a delivery buy are not", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 10 }); // 10:30 AM: an ordinary entry
  s.made.chatTrade.skipSquareOff("x"); // the day is left to Zerodha: with the square-off here, entries stop at ITS time (square-off-per-stock.test.js)
  s.clock.t = Date.parse("2026-12-07T15:24:00+05:30");
  await s.place({ quantity: 5 });
  assert.equal(s.qty(), 15, "a minute before, it still goes");
  s.clock.t = Date.parse("2026-12-07T15:25:00+05:30");
  const sent = s.placed().length;
  await assert.rejects(() => s.place({ quantity: 5 }), (/** @type {any} */ e) => e.code === "square_off" && e.status === 423 && /Nothing was sent: Zerodha squares off intraday \(MIS\) positions in SBIN from 3:25 PM/.test(e.message));
  await assert.rejects(() => s.place({ symbol: "INFY", side: "SELL", quantity: 5 }), (/** @type {any} */ e) => e.code === "square_off", "a short entry too");
  assert.equal(s.placed().length, sent, "nothing reached Zerodha");
  // the ticket says it before the press: a failed check for an entry, none for the order that closes what is held
  /** @param {any} [x] */
  const look = (x) => s.t.preview({ exchange: "NSE", symbol: "SBIN", product: "MIS", side: "BUY", type: "MARKET", quantity: 5, refPrice: 800, ...x });
  const clock = (await look()).checks.find((/** @type {any} */ c) => c.id === "clock");
  assert.ok(clock && clock.ok === false && /from 3:25 PM/.test(clock.text), JSON.stringify(clock));
  assert.equal((await look({ side: "SELL", quantity: 15 })).checks.find((/** @type {any} */ c) => c.id === "clock"), undefined);
  // getting out is never held up, and an order that is not intraday is not this rule's business
  await s.exit({});
  assert.equal(s.qty(), 0);
  const r = await s.place({ product: "CNC", quantity: 2 });
  assert.ok(r.orderId && s.placed().length === sent + 2, "the exit and the delivery buy both reached Zerodha");
});

test("31 Dec 2026: the ticket itself says what makes today different for the stock, and what the spread costs", async (t) => {
  const s = await desk(t);
  const look = (x = {}) => s.t.preview({ exchange: "NSE", symbol: "SBIN", product: "MIS", side: "BUY", type: "MARKET", quantity: 10, refPrice: 800, ...x });
  /** @param {any} [x] */
  const warns = async (x) => (await look(x)).nudges.filter((/** @type {any} */ n) => n.level === "warn").map((/** @type {any} */ n) => n.text);
  const before = await warns();
  s.t.dayFlags = (/** @type {string} */ symbol) => (symbol === "SBIN" ? [{ level: "warn", text: "Ex-date today (Dividend - Rs 5 Per Share): today's price is adjusted for it, so yesterday's levels do not line up." }, { level: "warn", text: "On NSE's surveillance list ASM (long term, stage 1): higher margin, and mostly no intraday (MIS) at the broker." }] : []);
  const flow = s.made.market.flowSnapshot;
  let spread = 0.31;
  s.made.market.flowSnapshot = (/** @type {string} */ symbol) => (symbol === "SBIN" ? { available: true, spreadPct: spread } : null);
  t.after(() => (s.made.market.flowSnapshot = flow));
  const now = (await warns()).filter((/** @type {any} */ x) => !before.includes(x));
  assert.deepEqual(now, [
    "Ex-date today (Dividend - Rs 5 Per Share): today's price is adjusted for it, so yesterday's levels do not line up.",
    "On NSE's surveillance list ASM (long term, stage 1): higher margin, and mostly no intraday (MIS) at the broker.",
    "The spread is 0.31% of the price now (about ₹2.48 a share): a market order pays about half of it going in and half coming out. A limit order at your price avoids that.",
  ]);
  assert.match((await warns({ type: "LIMIT", price: 800 })).join(" "), /The spread is 0\.31% of the price now \(about ₹2\.48 a share\): an exit at the market will pay about half of it\./);
  spread = 0.05;
  assert.doesNotMatch((await warns()).join(" "), /The spread is/, "an ordinary spread is not worth a line");
  // another stock has neither; and a list that cannot be read costs the ticket nothing
  assert.doesNotMatch((await warns({ symbol: "INFY", refPrice: 1500 })).join(" "), /Ex-date|surveillance|The spread is/);
  s.t.dayFlags = () => {
    throw new Error("lists down");
  };
  assert.ok(Array.isArray((await look()).nudges));
  // an order that only closes what is held gets none of it
  await s.place({ quantity: 10 });
  s.t.dayFlags = () => [{ level: "warn", text: "Board meeting today (Financial Results): the outcome can move the stock sharply at any minute." }];
  spread = 0.4;
  assert.deepEqual((await look({ side: "SELL" })).nudges, []);
});

/* ------------------------------------------------- 1 January 2027: a third reading, of the stop that goes by itself */

const listen = (/** @type {any} */ s) => {
  /**
   * @type {any[]}
   */
  /** @type {any[]} */
  /** @type {any[]} */
  const said = [];
  s.t.watchPush((/** @type {any} */ ev) => ev.type === "notice" && said.push(ev.notice));
  return said;
};
const restarted = (/** @type {any} */ s) => {
  const { TradingService } = require("../trading/service");
  return new TradingService({ dir: s.t.dir, docs: s.t.docs, store: s.t.store, market: s.t.market, fetchImpl: s.t.fetch, now: s.t.now, log: s.t.log, gapMs: 0 });
};

test("1 Jan 2027: with positions unreadable the owner still closes what was last seen held, and no more than that", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 100 });
  await fresh(s);
  await s.t.positions();
  s.clock.t += 5000;
  s.t.shieldRetryMs = 0;
  const read = s.t._read.bind(s.t); // Zerodha answers for everything but the positions
  s.t._read = (/** @type {string} */ kind, /** @type {any} */ fn) => (kind === "positions" ? Promise.reject(new Error("Gateway timeout")) : read(kind, fn));
  s.t.livePositions = () => s.t.positions();
  await assert.rejects(() => s.place({ side: "SELL", quantity: 101 }), (/** @type {any} */ e) => e.code === "shield_unread" && /An order that closes what you hold still goes/.test(e.message), "more than was held is a new position");
  await assert.rejects(() => s.place({ symbol: "INFY", side: "SELL", quantity: 1 }), (/** @type {any} */ e) => e.code === "shield_unread", "another stock too");
  await s.place({ side: "SELL", quantity: 100 });
  assert.equal(s.qty(), 0);
  await settle();
  // the fill just heard counts: the same sale again would open a short
  await assert.rejects(() => s.place({ side: "SELL", quantity: 100, again: true }), (/** @type {any} */ e) => e.code === "shield_unread");
  assert.equal(s.qty(), 0);
});

test("1 Jan 2027: an entry that first closes a position the other way gets a stop for the shares that are open", async (t) => {
  const s = await desk(t);
  s.t.stopRetryMs = 0;
  await s.place({ quantity: 100 });
  const said = listen(s);
  const r = await s.place({ side: "SELL", quantity: 150, refPrice: 800, stop: 810, autoStop: true });
  await until(() => said.some((x) => x.kind === "stop-placed"), "the stop");
  assert.equal(s.qty(), -50);
  assert.deepEqual(s.resting().map((/** @type {any} */ o) => [o.transaction_type, o.quantity, o.trigger_price]), [["BUY", 50, 810]]);
  assert.deepEqual(said.filter((x) => x.level === "warn"), []);
  const ok = said.find((x) => x.kind === "stop-placed");
  assert.deepEqual([ok.placed.entryId, ok.placed.quantity], [r.orderId, 150], "the page asks for no more");
  assert.match(ok.text, /buy of 50 at ₹810/);

  // Zerodha refuses that one too: the warning is about the 50, and so is the press it offers
  await s.exit({});
  await until(() => s.qty() === 0 && !s.resting().length, "closed");
  await fresh(s);
  await s.place({ quantity: 100 });
  said.length = 0;
  s.refuse((/** @type {any} */ f) => f.order_type === "SL-M");
  await s.place({ side: "SELL", quantity: 150, refPrice: 800, stop: 810, autoStop: true, again: true });
  await until(() => said.some((x) => x.level === "warn"), "the warning");
  const w = said.find((x) => x.level === "warn");
  assert.equal(w.entry.quantity, 50);
  assert.match(w.text, /^50 SBIN have no stop at the exchange/);
});

test("1 Jan 2027: a stop whose answer was lost is found in the order book, said, and withdrawn once its position is closed elsewhere", async (t) => {
  const s = await desk(t);
  const said = listen(s);
  const r = await s.place({ type: "LIMIT", price: 795, quantity: 100, stop: 790, autoStop: true });
  s.sim.fail(lost);
  s.sim.price("NSE", "SBIN", 795);
  await until(() => said.some((x) => x.level === "warn"), "the answer that never came");
  assert.equal(s.resting().length, 1, "it is at the exchange all the same");
  assert.equal(s.t._closers.size, 0);
  await fresh(s);
  await s.t.sweep();
  assert.equal(s.t._closers.size, 1);
  const ok = said.find((x) => x.kind === "stop-placed");
  assert.match(ok.title, /the stop did reach the exchange/);
  assert.deepEqual(ok.placed, { orderId: s.resting()[0].order_id, entryId: r.orderId, quantity: 100 });
  s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 100 });
  await fresh(s);
  await s.t.sweep();
  await fresh(s);
  s.sim.price("NSE", "SBIN", 789);
  await settle();
  assert.equal(s.qty(), 0, "nothing opened the other way");
});

test("1 Jan 2027: the stop does not wait for a quote that is slow to come", async (t) => {
  const s = await desk(t);
  const quotes = s.made.market.quotes.bind(s.made.market);
  const said = listen(s);
  await s.place({ type: "LIMIT", price: 795, quantity: 10, stop: 790, autoStop: true });
  s.made.market.quotes = () => new Promise((ok) => setTimeout(() => ok(/** @type {any} */ ({ quotes: {} })), 6000).unref());
  t.after(() => (s.made.market.quotes = quotes));
  const from = Date.now();
  s.sim.price("NSE", "SBIN", 795);
  await until(() => said.some((x) => x.kind === "stop-placed"), "the stop");
  assert.ok(Date.now() - from < 3000, `${Date.now() - from} ms`);
});

test("1 Jan 2027: turned off by the schedule, the stop an entry's press approved still goes, and is still looked after; nothing else does", async (t) => {
  const s = await desk(t);
  const said = listen(s);
  await s.place({ type: "LIMIT", price: 795, quantity: 10, stop: 790, autoStop: true });
  s.t.setSwitch(false, "the automatic schedule");
  s.sim.price("NSE", "SBIN", 795);
  await until(() => said.some((x) => x.kind === "stop-placed"), "the stop");
  assert.equal(s.resting().length, 1);
  await assert.rejects(() => s.stop(1, 790), (/** @type {any} */ e) => e.code === "trading_off");
  await assert.rejects(() => s.place({ quantity: 1 }), (/** @type {any} */ e) => e.code === "trading_off");
  s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 10 });
  await fresh(s);
  assert.equal((await s.t.sweep()).cut.length, 1, "withdrawn: its position is closed");
  await fresh(s);
  await s.t.sweep();
  assert.match((await s.t.sweep()).skipped, /switch is OFF/, "then there is nothing more to look after");
});

test("2 Jan 2027: two servers with the same data: the standby copy hears the same fill and sends nothing, and an exit pressed there still goes", async (t) => {
  const s = await desk(t);
  const r = await s.place({ type: "LIMIT", price: 795, quantity: 10, stop: 790, autoStop: true });
  const copy = restarted(s); // the same records, as an import brings them
  copy.parked = () => "not live";
  copy.lease = /** @type {any} */ ({ held: () => false, parked: () => "not live" });
  /** @type {any[]} */ const heard = [];
  copy.watchPush((/** @type {any} */ ev) => ev.type === "notice" && heard.push(ev.notice));
  copy._opened.set(r.orderId, structuredClone(/** @type {any} */ (copy._opened.get(r.orderId)))); // another machine: its own copy of the record
  s.sim.price("NSE", "SBIN", 795);
  copy._tellOpened(/** @type {any} */ ({ id: r.orderId, status: "COMPLETE", filled: 10, quantity: 10 })); // Zerodha tells every server signed in
  await until(() => heard.length > 0, "its word");
  assert.match(heard[0].title, /standby copy/);
  await until(() => s.resting().length > 0, "the live server's own stop");
  assert.equal(s.resting().length, 1, "one stop, the live server's");
  assert.match((await copy.sweep()).skipped, /not live/);
  await copy.exit({ confirm: true, exchange: "NSE", symbol: "SBIN", product: "MIS", clientRef: "standbyexit1" }, "test");
  assert.equal((s.sim.position("SBIN") || { quantity: 0 }).quantity, 0, "a person's exit is never held back");
});

test("1 Jan 2027: a stop that was on its way when the server stopped is taken up again, once", async (t) => {
  const s = await desk(t);
  const r = await s.place({ type: "LIMIT", price: 795, quantity: 10, stop: 790, autoStop: true });
  const real = s.t._sendStop;
  s.t._sendStop = () => new Promise(() => {}); // the server stops while the stop is on its way
  s.sim.price("NSE", "SBIN", 795);
  await until(() => s.t._stopping.size === 1, "the stop on its way");
  assert.equal(s.resting().length, 0);
  assert.deepEqual(Object.keys(s.t.store.data.trading.following.stopping), [r.orderId]);
  const next = restarted(s);
  assert.equal(next._resume.size, 1);
  /**
   * @type {(import("../trading/service").Notice | undefined)[]}
   */
  /** @type {any[]} */
  /** @type {any[]} */
  const said = [];
  next.watchPush((ev) => ev.type === "notice" && said.push(ev.notice));
  await next.sweep();
  await until(() => said.some((x) => must(x).kind === "stop-placed"), "the stop");
  assert.deepEqual(s.resting().map((/** @type {any} */ o) => [o.quantity, o.trigger_price]), [[10, 790]]);
  await until(() => next._stopping.size === 0 && !Object.keys(s.t.store.data.trading.following.stopping).length, "done");
  // it had reached the exchange after all: the next one says so and sends no second
  s.t.store.update((/** @type {any} */ d) => (d.trading.following.stopping = { [r.orderId]: { exchange: "NSE", symbol: "SBIN", side: "BUY", product: "MIS", quantity: 10, named: true, auto: true, stop: { price: 790, from: "your plan" }, want: 10, sent: 10 } }));
  const third = restarted(s);
  third.stopRetryMs = 0;
  /**
   * @type {any}
   */
  /** @type {any[]} */
  const heard = [];
  third.watchPush((ev) => ev.type === "notice" && heard.push(ev.notice));
  await third.sweep();
  await until(() => heard.length > 0, "its word");
  assert.match(heard[0].title, /no second stop was placed/);
  assert.equal(s.resting().length, 1);
  s.t._sendStop = real;
});

test("1 Jan 2027: an after-market entry never carries a stop that goes by itself, and is still known the next morning", async (t) => {
  const s = await desk(t);
  s.t._opened.clear();
  const order = { exchange: "NSE", symbol: "SBIN", side: "BUY", product: "MIS", quantity: 10, variety: "amo", form: {} };
  await s.t._noteOpened({ orderId: "900001" }, order, { stop: 790, autoStop: true }, 800, "o@t");
  await s.t._noteOpened({ orderId: "900002" }, { ...order, variety: "regular", exchange: "BSE" }, { stop: 790, autoStop: true }, 800, "o@t");
  assert.deepEqual([...s.t._opened.values()].map((e) => e.auto), [undefined, undefined]);
  s.clock.t += 14 * 3600000;
  const next = restarted(s);
  assert.deepEqual([...next._opened.keys()], ["900001"], "today's others are over with their day");
  /**
   * @type {any}
   */
  /** @type {any[]} */
  /** @type {any[]} */
  const said = [];
  next.watchPush((ev) => ev.type === "notice" && said.push(ev.notice));
  next._tellOpened({ id: "900001", status: "COMPLETE", filled: 10, quantity: 10, average: 800 });
  assert.deepEqual([said[0].kind, said[0].entry.stop], ["stop-due", 790]);
  s.clock.t += 6 * 86400000;
  assert.equal(restarted(s)._opened.size, 0);
});

test("1 Jan 2027: a protective stop is not refused for being worth more than one entry may be", async (t) => {
  const s = await desk(t);
  await s.t.setLimits({ maxQty: 5000, maxValue: 80100 }, "o@t");
  await s.place({ side: "SELL", quantity: 100 });
  const reads = s.t._reduces;
  s.t._reduces = async () => false; // the positions have not caught up with the fill
  await s.place({ side: "BUY", type: "SL-M", quantity: 100, trigger: 810, reduceOnly: true });
  assert.deepEqual(s.resting().map((/** @type {any} */ o) => [o.transaction_type, o.quantity]), [["BUY", 100]]);
  await assert.rejects(() => s.place({ symbol: "INFY", quantity: 100, refPrice: 1500 }), (/** @type {any} */ e) => e.code === "over_limit", "an entry still is");
  s.t._reduces = reads;
});

test("31 Dec 2026: a market exit withdraws a waiting target when it needs its shares; one that can fill now is waited for", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 100 });
  await s.stop(100, 790);
  await s.exit({ type: "LIMIT", price: 808, quantity: 60 });
  const rest = () => s.sim.live("SBIN").map((/** @type {any} */ o) => `${o.order_type} ${o.pending_quantity}`).sort();
  assert.deepEqual(rest(), ["LIMIT 60", "SL-M 40"]);
  // the shares outside the target are enough: it stays as it is
  await s.exit({ quantity: 30 });
  assert.deepEqual(rest(), ["LIMIT 60", "SL-M 10"]);
  // more than those: the target is cut by what is missing
  const part = await s.exit({ quantity: 40 });
  assert.equal(part.targetsWithdrawn.length, 1);
  assert.equal(part.stopsWithdrawn, undefined, "a target is not called a stop-loss");
  assert.deepEqual(rest(), ["LIMIT 20", "SL-M 10"]);
  assert.equal(s.qty(), 30);
  // refused by Zerodha: both are back
  s.clock.t += 5000;
  s.sim.fail({ method: "POST", path: /^\/orders\/regular/, status: 400, type: "OrderException", message: "RMS: blocked" });
  await assert.rejects(() => s.exit({}), (/** @type {any} */ e) => /stop-loss and target withdrawn for it was put back/.test(e.message));
  assert.deepEqual(rest(), ["LIMIT 20", "SL-M 10"]);
  s.clock.t += 5000;
  await s.exit({});
  assert.equal(s.qty(), 0);
  assert.deepEqual(rest(), []);

  // a closing limit at the price, half filled: it may fill any moment, and the second exit still waits for it
  s.clock.t += 5000;
  await s.place({ quantity: 20, again: true });
  s.sim.liquidity.set("NSE:SBIN", 5);
  await s.exit({ type: "LIMIT", price: 800 });
  await assert.rejects(() => s.exit({}), (/** @type {any} */ e) => /already waiting/.test(e.message));
});

test("2 Jan 2027: Exit all names a position that a far target keeps open, and is not ok", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 20 });
  s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 20, type: "LIMIT", price: 830 });
  const r = await s.t.exitAll({ confirm: "EXIT ALL", cancelOpen: false, clientRef: ref() }, "o@t");
  assert.equal(s.qty(), 20, "nothing closed it");
  assert.equal(r.ok, false);
  assert.match(String(r.results[0].error), /STILL OPEN: a target away from the price \(₹830/);
  s.clock.t += 5000;
  const again = await s.t.exitAll({ confirm: "EXIT ALL", cancelOpen: true, clientRef: ref() }, "o@t");
  assert.equal(again.ok, true);
  assert.equal(s.qty(), 0);
});

test("31 Dec 2026: an exit turned away for too many requests is sent once more", async (t) => {
  const s = await desk(t);
  s.t.busyRetryMs = 5;
  await s.place({ quantity: 50 });
  s.sim.fail({ method: "POST", path: /^\/orders\/regular/, status: 429, message: "Too many requests" });
  const r = await s.t.exitAll({ confirm: "EXIT ALL", clientRef: ref() }, "o@t");
  assert.equal(r.ok, true);
  assert.equal(s.qty(), 0);
  assert.equal(s.sim.live("SBIN").length, 0);
  // an entry is never sent again by itself: it is refused, not "uncertain", and the next press goes
  s.clock.t += 5000;
  s.sim.fail({ method: "POST", path: /^\/orders\/regular/, status: 429, message: "Too many requests" });
  await assert.rejects(() => s.place({ quantity: 7 }), (/** @type {any} */ e) => e.code === "kite_refused" && /Nothing was sent/.test(e.message));
  assert.equal(s.qty(), 0);
  await s.place({ quantity: 7 });
  assert.equal(s.qty(), 7);
});

test("31 Dec 2026: with the Risk Guardian in Live one notice says whose stop it is, and none says that nothing limits the loss", async (t) => {
  const s = await desk(t);
  s.t.guardianLive = () => true;
  /**
   * @type {any}
   */
  /** @type {any[]} */
  /** @type {any[]} */
  const said = [];
  s.t.watchPush((/** @type {any} */ ev) => ev.type === "notice" && said.push(ev.notice.title));
  await s.place({ quantity: 10, stop: 790, autoStop: true });
  await until(() => said.length > 0, "the note");
  await settle();
  assert.deepEqual(said, ["SBIN: the stop is left to the Risk Guardian"]);
  said.length = 0;
  await s.place({ symbol: "TATASTEEL", quantity: 5, refPrice: 150 });
  await until(() => said.length > 0, "the note");
  assert.deepEqual(said, ["TATASTEEL: filled, the Risk Guardian places the stop"]);
});

test("1 Jan 2027: the stop put back whose own answer was lost is looked for, and never said to be missing while it rests", async (t) => {
  for (const after of [true, false]) {
    const s = await desk(t);
    s.t.stopRetryMs = 20;
    /**
     * @type {any[]}
     */
    /** @type {any[]} */
    /** @type {any[]} */
    const said = [];
    s.t.watchPush((/** @type {any} */ ev) => ev.type === "notice" && said.push(ev.notice));
    await s.place({ quantity: 20 });
    await s.stop(20, 790);
    s.sim.fail({ ...lost, after: false });
    await assert.rejects(() => s.exit({}), (/** @type {any} */ e) => e.code === "uncertain");
    s.clock.t += 3000;
    await s.t.sweep();
    s.sim.fail({ ...lost, after }); // the put-back's answer is lost too: it arrived, or it did not
    s.clock.t += 4000;
    await s.t.sweep();
    const text = said.filter((x) => /never reached Zerodha/.test(x.title)).map((x) => x.text).join(" ");
    assert.equal(s.resting().length, after ? 1 : 0);
    assert.match(text, after ? /has been put back/ : /could NOT be put back/);
  }
});

test("1 Jan 2027: a part-filled entry, cancelled for the rest, still gets its stop when the update's count cannot be read", async (t) => {
  const s = await desk(t);
  const { ticker } = s.made.market;
  const emit = must(ticker).emit.bind(ticker);
  let cancelled = 0;
  must(ticker).emit = (/** @type {string} */ what, /** @type {any} */ m) => {
    if (what !== "text" || !m || m.type !== "order") return emit(what, m);
    if (m.data.status !== "CANCELLED") return false; // the news of the part is lost
    cancelled += 1;
    return emit(what, { ...m, data: { ...m.data, filled_quantity: "n/a", pending_quantity: undefined } });
  };
  s.sim.liquidity.set("NSE:SBIN", 30);
  const r = await s.place({ type: "LIMIT", price: 800, quantity: 100, stop: 790, autoStop: true });
  await settle(80);
  assert.equal(s.qty(), 30);
  assert.equal(s.resting().length, 0, "the part was not heard of");
  await s.t.cancel("regular", r.orderId, { clientRef: ref() }, "o@t");
  await until(() => s.resting().length === 1, "the stop for the part");
  assert.ok(cancelled > 0);
  assert.deepEqual(s.resting().map((/** @type {any} */ o) => [o.transaction_type, o.quantity, o.trigger_price]), [["SELL", 30, 790]]);
});

test("1 Jan 2027: a minute full of orders and moved stops never leaves Exit refused: the way out has a count of its own", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 10 });
  let refused = 0;
  for (let i = 0; i < 70; i += 1) if ((await s.request("PUT", "/api/admin/trading/orders/regular/none", { cookie: s.admin, body: { confirm: true } })).status === 429) refused += 1;
  assert.ok(refused > 0, "the runaway page is stopped");
  const r = await s.request("POST", "/api/admin/trading/exit", { cookie: s.admin, body: { confirm: true, exchange: "NSE", symbol: "SBIN", product: "MIS", clientRef: ref() } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(s.qty(), 0);
});
