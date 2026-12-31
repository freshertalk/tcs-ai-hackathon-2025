"use strict";
// 28 December 2026: what the audit of the orders found (docs/architecture/39-sniper-desk.md, 7a). One test for each finding, on the
// simulated Zerodha: an answer that never came back, an exit refused after its stop was withdrawn, a change that made an entry
// larger, two closes of one position, orders racing each other. No real order, no network.

const test = require("node:test");
const assert = require("node:assert/strict");
const { boot } = require("./chattrade-helpers");

let n = 0;
const ref = () => `os-${process.pid}-${String(++n).padStart(6, "0")}`;
const settle = async (k = 25) => {
  for (let i = 0; i < k; i += 1) await new Promise((r) => setImmediate(r));
};
async function desk(t, opts) {
  const s = await boot(opts);
  t.after(() => s.close());
  s.t = s.made.trading;
  await s.switchOn();
  s.place = (x) => s.t.place({ confirm: true, exchange: "NSE", symbol: "SBIN", product: "MIS", side: "BUY", type: "MARKET", clientRef: ref(), ...x }, "o@t");
  s.modify = (id, x) => s.t.modify("regular", id, { confirm: true, clientRef: ref(), ...x }, "o@t");
  s.exit = (x) => s.t.exit({ confirm: true, exchange: "NSE", symbol: "SBIN", product: "MIS", clientRef: ref(), ...x }, "o@t");
  s.stop = (quantity, trigger, x = {}) => s.place({ side: "SELL", type: "SL-M", quantity, trigger, reduceOnly: true, ...x });
  s.qty = (y = "SBIN") => (s.sim.position(y) || { quantity: 0 }).quantity;
  s.resting = (y = "SBIN") => s.sim.live(y).filter((o) => o.status === "TRIGGER PENDING");
  /** Zerodha refuses every order that `match` picks. */
  s.refuse = (match) => {
    const route = s.sim._route.bind(s.sim);
    const body = { status: "error", message: "RMS: blocked", error_type: "OrderException" };
    s.sim._route = async (u, m, f) => (m === "POST" && /orders\/regular/.test(u.pathname) && match(f) ? { ok: false, status: 400, json: async () => body, text: async () => JSON.stringify(body) } : route(u, m, f));
  };
  return s;
}
const lost = { method: "POST", path: /^\/orders\/regular/, after: true, status: 504 }; // carried out, but the answer never came back

test("L1: an order whose answer was lost is never sent twice, with the same reference or a new one", async (t) => {
  const s = await desk(t);
  const r = ref();
  s.sim.fail(lost);
  await assert.rejects(() => s.place({ quantity: 10, clientRef: r }), (e) => e.code === "uncertain");
  await assert.rejects(() => s.place({ quantity: 10, clientRef: r }), (e) => e.code === "uncertain", "the same press gets the same answer");
  assert.equal(s.qty(), 10);
  await assert.rejects(() => s.place({ quantity: 10 }), (e) => e.code === "already_sent" && /did reach Zerodha/.test(e.message), "a new press is told the first one arrived");
  assert.equal(s.qty(), 10);
  // another order is not held up by it, and a second one of the same kind is possible once the owner says so
  await s.place({ quantity: 11 });
  await s.place({ quantity: 10, again: true });
  assert.equal(s.qty(), 31);
});

test("L1: when the lost order did not arrive, sending it again works", async (t) => {
  const s = await desk(t);
  s.sim.fail({ ...lost, after: false });
  await assert.rejects(() => s.place({ quantity: 10 }), (e) => e.code === "uncertain");
  await s.place({ quantity: 10 });
  assert.equal(s.qty(), 10);
});

test("L2: Exit All that Zerodha refuses for one stock leaves that stock's stop in place", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 100 });
  await s.place({ symbol: "TATASTEEL", quantity: 100 });
  await s.stop(100, 790);
  await s.stop(100, 148, { symbol: "TATASTEEL" });
  await s.place({ symbol: "INFY", type: "LIMIT", price: 1400, quantity: 5 }); // an entry still waiting: cancelled as asked
  s.refuse((f) => f.tradingsymbol === "SBIN" && f.order_type === "MARKET");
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
  const said = [];
  s.t.watchPush((ev) => ev.type === "notice" && said.push(ev.notice));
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
  await assert.rejects(() => s.place({ type: "LIMIT", price: 799, quantity: 600, stop: 780 }), (e) => e.code === "shield_loss");
  const r = await s.place({ type: "LIMIT", price: 799, quantity: 10, stop: 780 });
  await assert.rejects(() => s.modify(r.orderId, { quantity: 600 }), (e) => e.code === "shield_loss");
  let asked = null;
  s.t.preTrade = async (o) => (asked = o);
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
  await assert.rejects(() => s.modify(r.orderId, { price: 801 }), (e) => e.code === "shield_day");
  await s.t.cancel("regular", r.orderId, { confirm: true, clientRef: ref() }, "o@t");
  assert.equal(s.qty(), 0);
});

test("L5: a second close beside a waiting close is refused: it could open a short", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 100 });
  await s.place({ side: "SELL", type: "LIMIT", price: 805, quantity: 100 });
  await assert.rejects(() => s.place({ side: "SELL", quantity: 100 }), (e) => e.code === "exit_waiting");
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
  const one = () => s.place({ quantity, stop: 775 }).then(() => "sent", (e) => e.code);
  const got = await Promise.all([one(), one(), one()]);
  assert.equal(got.filter((x) => x === "sent").length, 2, JSON.stringify(got));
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
  await assert.rejects(() => s.place({ quantity: 10 }), (e) => e.code === "trading_off");
  assert.equal(s.qty(), 0);
});

test("L10: a stop placed while the sweep is reading the order book is still watched", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 100 });
  const read = s.t.orders.bind(s.t);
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
  release();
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
  s.sim._route = async (u, m, f) => {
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
  const judge = (x) => s.t._shieldJudge(s.t._form({ exchange: "NSE", symbol: "SBIN", product: "MIS", side: "SELL", ...x }), x, 800);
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
  await assert.rejects(() => s.place(third), (e) => e.code === "shield_sector" && e.status === 423 && /SBIN, HDFCBANK/.test(e.message));
  assert.equal(s.qty("AXISBANK"), 0);
  const pre = await s.t.preview({ exchange: "NSE", product: "MIS", side: "BUY", type: "MARKET", refPrice: 1150, ...third });
  assert.ok(pre.checks.some((c) => c.id === "shield" && !c.ok && /Banks/.test(c.text)), "the ticket says it before the press");
  await s.place({ symbol: "AXISBANK", side: "SELL", quantity: 5, stop: 1160 }); // the other way
  // a third long elsewhere: judged by how closely its daily returns move with those open
  const closes = (f) => ({ candles: Array.from({ length: 80 }, (_, i) => ({ t: new Date(Date.UTC(2026, 8, 1 + i)).toISOString(), c: f(i) })) });
  const wave = (i) => 100 + 5 * Math.sin(i * 1.7);
  s.made.market.daily = async (y) => (y === "TATASTEEL" ? closes((i) => wave(i) * 1.5) : y === "SBIN" ? closes(wave) : closes((i) => 100 + 5 * Math.cos(i * (y === "INFY" ? 0.9 : 2.6))));
  await assert.rejects(() => s.place({ symbol: "TATASTEEL", quantity: 10, stop: 148 }), (e) => e.code === "shield_alike" && /moves with SBIN/.test(e.message));
  await s.place({ symbol: "INFY", quantity: 2, stop: 1480 });
  assert.equal(s.qty("INFY"), 2);
  s.made.market.daily = async () => {
    throw new Error("no candles");
  };
  await s.exit({});
  assert.equal(s.qty(), 0, "a way out never waits for any of it");
});

test("30 Dec 2026: an intraday entry with no stop is said when it fills, with the stop to place; the desk places none by itself", async (t) => {
  const s = await desk(t);
  const said = [];
  s.t.watchPush((ev) => ev.type === "notice" && said.push(ev.notice));
  const body = { exchange: "NSE", symbol: "SBIN", product: "MIS", side: "BUY", type: "MARKET", quantity: 10, refPrice: 800 };
  const pre = await s.t.preview(body);
  assert.deepEqual(pre.stopHint, { price: 784, from: "2% from the price, the distance the Loss Shield assumes" });
  s.t.planStop = (y, side) => (y === "SBIN" && side === "BUY" ? 792.5 : null);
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
  assert.ok(s.made.critical.since(0).items.some((x) => x.kind === "no-stop" && x.symbol === "SBIN"), "it stays as a critical alert");

  // the one press the page then sends: an ordinary order that may only reduce; a second one is refused
  await s.stop(10, n.entry.stop);
  assert.equal(s.resting().length, 1);
  await assert.rejects(() => s.stop(10, n.entry.stop), (e) => e.code === "would_open");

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

const fresh = async (s) => {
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
  s.t.store.update((d) => (d.trading.following.day = "2020-01-01"));
  assert.equal(again()._closers.size, 0);
});

test("31 Dec 2026: an entry still waiting at a restart is told when it has filled, from the order book if the stream said nothing", async (t) => {
  const s = await desk(t);
  const r = await s.place({ type: "LIMIT", price: 795, quantity: 10 });
  await settle();
  assert.deepEqual(Object.keys(s.t.store.data.trading.following.opened), [r.orderId]);
  const said = [];
  s.t.watchPush((ev) => ev.type === "notice" && said.push(ev.notice));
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

test("31 Dec 2026: an entry that fills in part is said at once, and once more when more of it has filled", async (t) => {
  const s = await desk(t);
  const r = await s.place({ type: "LIMIT", price: 795, quantity: 100 });
  await settle();
  const said = [];
  s.t.watchPush((ev) => ev.type === "notice" && ev.notice.entry && said.push([ev.notice.entry.quantity, ev.notice.entry.of]));
  const u = (status, filled) => s.t._tellOpened({ id: r.orderId, status, filled, quantity: 100, average: 795 });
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

test("31 Dec 2026: the stop named with an entry is remembered when the shield could not measure the order", async (t) => {
  const s = await desk(t);
  s.t.funds = async () => {
    throw new Error("funds down");
  };
  await s.place({ quantity: 10, stop: 790, refPrice: 800 });
  assert.equal(s.t._shieldStops()["NSE:SBIN:MIS"].stop, 790);
  await s.place({ symbol: "INFY", quantity: 1, stop: 1600, refPrice: 1500 }).catch(() => {}); // on the wrong side of the price: not a stop
  assert.equal(s.t._shieldStops()["NSE:INFY:MIS"], undefined);
});
