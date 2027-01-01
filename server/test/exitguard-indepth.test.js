"use strict";
const { surely } = require("./helpers/surely");
// The Exit Guard, in depth (6 Dec 2026): what happens AFTER the owner presses Approve, when the world does not hold still —
// the position closed elsewhere while the exit follows the price, Zerodha not answering, a stop that cannot be put back at
// once, a restart in the middle, the Risk Guardian owning the stop, a slow history read, a carried delivery position, a BSE
// position. Everything runs against a FAKE trading service with its own positions and order book (the trading service's
// contract: exit() sells at most what is held, a write without an answer throws code "uncertain"). No network, no real order.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { ExitGuard, NAME } = require("../trading/exitguard");
const R = require("../trading/exitguard-rules");
const { LIVE } = require("../trading/service");
const { FileDocs } = require("../docs");

const T0 = Date.parse("2026-12-07T05:00:00Z"); // Monday 10:30 AM IST: the market is open
const quiet = { log() {}, error() {}, warn() {} };
const uncertainError = () => Object.assign(new Error("Zerodha did not confirm it (The operation was aborted due to timeout)."), { code: "uncertain", status: 504, uncertain: true });

/* ------------------------------------------------------------ a fake trading service with a memory */
function fakeTrading() {
  const t = /** @type {any} */ ({
    on: true,
    connected: true,
    net: [{ exchange: "NSE", symbol: "SBIN", product: "MIS", quantity: 100, average: 1200, overnight: 0 }],
    book: /** @type {any} */ ([]),
    seq: 260000,
    log: [],
    fill: "open", // what a new exit does at once: open | complete
    lose: "", // "exit-after" | "exit-before" | "modify-after": the answer of that write never comes back
    failRestores: 0, // how many changes back into a stop are refused
    positionsDown: false,
  });
  const err = (/** @type {string | undefined} */ message, /** @type {string} */ code, /** @type {number} */ status) => Object.assign(new Error(message), { code, status });
  const requireOn = () => {
    if (!t.on) throw err("Trading is switched OFF. Turn the trading switch on to place, change or cancel orders.", "trading_off", 423);
  };
  t.position = (symbol = "SBIN") => t.net.find((/** @type {{ symbol: string; }} */ x) => x.symbol === symbol) || null;
  t.settle = (/** @type {{ pending: number; price: any; filled: any; average: any; symbol: string; product: string; side: string; status: string; }} */ o, qty = o.pending, price = o.price) => {
    o.filled += qty;
    o.pending -= qty;
    o.average = price;
    const p = t.net.find((/** @type {{ symbol: string; product: string; }} */ x) => x.symbol === o.symbol && x.product === o.product);
    if (p) p.quantity += o.side === "BUY" ? qty : -qty;
    if (o.pending === 0) o.status = "COMPLETE";
  };
  t.status = () => ({ enabled: t.on, connected: t.connected });
  t.positions = async () => {
    if (t.positionsDown) throw err("Kite did not answer", "kite", 502);
    return { net: t.net.map((/** @type {any} */ x) => ({ ...x })) };
  };
  t.orders = async () => t.book.map((/** @type {any} */ o) => ({ ...o }));
  t.exit = async (/** @type {{ exchange: string; symbol: string; product: string; quantity: any; price: any; tag: any; }} */ input, /** @type {any} */ by) => {
    requireOn();
    t.log.push(/** @type {any} */ ({ kind: "exit", input, by }));
    if (t.lose === "exit-before") throw uncertainError();
    const p = t.net.find((/** @type {{ exchange: string; symbol: string; product: string; quantity: number; }} */ x) => x.exchange === input.exchange && x.symbol === input.symbol && x.product === input.product && x.quantity !== 0);
    if (!p) throw err("There is no open position in that symbol and product any more.", "no_position", 409);
    const qty = Number(input.quantity);
    if (qty > Math.abs(p.quantity)) throw err("more than held", "invalid", 400);
    t.seq += 1;
    const o = /** @type {any} */ ({ id: String(t.seq), status: "OPEN", variety: "regular", exchange: input.exchange, symbol: input.symbol, product: input.product, side: p.quantity > 0 ? "SELL" : "BUY", type: "LIMIT", quantity: qty, pending: qty, filled: 0, cancelled: 0, price: Number(input.price), trigger: 0, average: 0, tag: input.tag || "vptdesk" });
    t.book.push(o);
    if (t.fill === "complete") t.settle(o);
    if (t.lose === "exit-after") throw uncertainError();
    return { orderId: o.id };
  };
  t.modify = async (/** @type {any} */ variety, /** @type {any} */ id, /** @type {{ type: string; price: undefined; trigger: undefined; quantity: undefined; }} */ input, /** @type {any} */ by) => {
    requireOn();
    t.log.push(/** @type {any} */ ({ kind: "modify", id, input, by }));
    const o = t.book.find((/** @type {{ id: any; }} */ x) => x.id === id);
    if (!o || !LIVE.has(o.status)) throw err("Zerodha refused it: Order cannot be modified", "kite_refused", 422);
    if (input.type && input.type !== "LIMIT" && t.failRestores > 0) {
      t.failRestores -= 1;
      throw err("Zerodha refused it: Too many requests", "kite_refused", 422);
    }
    if (input.type) o.type = input.type;
    if (input.price !== undefined) o.price = Number(input.price);
    if (input.trigger !== undefined) o.trigger = Number(input.trigger);
    if (input.quantity !== undefined) {
      o.quantity = Number(input.quantity);
      o.pending = o.quantity - o.filled;
    }
    o.status = o.type === "SL" || o.type === "SL-M" ? "TRIGGER PENDING" : "OPEN";
    if (t.lose === "modify-after") {
      t.lose = "";
      throw uncertainError();
    }
    return { orderId: id };
  };
  t.cancel = async (/** @type {any} */ variety, /** @type {any} */ id, /** @type {any} */ input, /** @type {any} */ by) => {
    requireOn();
    t.log.push(/** @type {any} */ ({ kind: "cancel", id, by }));
    const o = t.book.find((/** @type {{ id: any; }} */ x) => x.id === id);
    if (o && LIVE.has(o.status)) Object.assign(o, { status: "CANCELLED", cancelled: o.pending, pending: 0 });
    return { orderId: id };
  };
  t.note = () => {};
  t.writes = (/** @type {any} */ kind) => t.log.filter((/** @type {{ kind: any; }} */ l) => !kind || l.kind === kind);
  return t;
}

function stopOrder(extra = {}) {
  return /** @type {any} */ ({ id: "250777", status: "TRIGGER PENDING", variety: "regular", exchange: "NSE", symbol: "SBIN", side: "SELL", type: "SL", product: "MIS", quantity: 100, pending: 100, filled: 0, cancelled: 0, price: 1194, trigger: 1195, average: 0, tag: "", ...extra });
}

/* --------------------------------------------------------------- harness */
function harness(/** @type {{ trading?: any, market?: any, rg?: any, lease?: any, docs?: any, flight?: any }} */ { trading = fakeTrading(), market = null, rg = null, lease = null, docs = null, flight = null } = {}) {
  const clock = { t: T0 };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-xg-indepth-"));
  const d = docs || new FileDocs(dir);
  const m = market || { quotes: async () => ({ quotes: {} }) };
  const g = new ExitGuard(/** @type {any} */ ({ trading, market: m, docs: d, flight, lease, riskGuardian: rg, now: () => clock.t, log: quiet })).manual();
  const s = /** @type {any} */ ({ g, trading, clock, docs: d, dir });
  s.look = (/** @type {number} */ last, /** @type {{ symbol?: string, side?: string, qty?: number, avg?: number, rsi?: number, bid?: number, ask?: number, step?: number, product?: string, exchange?: string, entryAt?: number, at?: number }} */ { symbol = "SBIN", side = "long", qty = 100, avg = 1200, rsi = 55, bid, ask, step = 1000, product = "MIS", exchange = "NSE", entryAt = T0 - 30 * 60000, at = undefined } = {}) => {
    clock.t += step;
    g.onLook({ key: `${exchange}:${symbol}:${product}`, symbol, exchange, product, side, qty, avg, entryAt, ...(at !== undefined ? { at } : {}), advice: { state: "hold", word: "Hold", pressure: 20, metrics: { last, bid: bid === undefined ? Math.round((last - 0.05) * 100) / 100 : bid, ask: ask === undefined ? Math.round((last + 0.05) * 100) / 100 : ask, unit: 2.5, rsi1: rsi, peak: null } } });
  };
  s.turnLong = (/** @type {{ symbol?: any }} */ o = {}) => {
    s.look(1220, { rsi: 76, ...o });
    for (const px of [1219.6, 1219.2, 1218.5, 1218.45, 1218.4]) s.look(px, { rsi: 70, ...o });
    return s.live(o.symbol || "SBIN");
  };
  s.live = (symbol = "SBIN") => g.state().proposals.find((p) => p.symbol === symbol && p.state === "live") || null;
  s.get = (/** @type {string} */ id) => g.state().proposals.find((p) => p.id === id) || g.record({ limit: 300 }).proposals.find((p) => p.id === id) || null;
  let n = 0;
  s.approve = async (/** @type {{ id: string; price: { touch: any; }; }} */ p, body = {}) => {
    try {
      return { ok: true, view: await g.approve(p.id, { clientRef: `xg-indepth-${(n += 1).toString().padStart(4, "0")}`, seen: p.price.touch, ...body }, "owner@test") };
    } catch (err) {
      return { ok: false, code: err.code, status: err.status, message: err.message };
    }
  };
  s.tick = async (ms = 800) => {
    clock.t += ms;
    await g.tick();
  };
  return s;
}

/* ------------------------------------------------------------ 1. the position, read on every round of the follow-up */

test("closed elsewhere while the exit follows the price: the LIMIT is withdrawn, never moved lower — the long never becomes a short", async () => {
  const s = harness();
  const p = s.turnLong();
  assert.ok(p);
  const r = await s.approve(p);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(s.trading.writes("exit").length, 1);
  s.trading.position().quantity = 0; // the owner also pressed Exit in Kite: flat
  s.look(1218.3, { rsi: 70, step: 100 }); // the bid steps down inside the band: before, the order was MOVED there
  await s.tick(700);
  assert.equal(s.trading.writes("modify").length, 0, "never moved on a closed position");
  assert.equal(s.trading.writes("cancel").length, 1, "withdrawn instead");
  await s.tick(800);
  const done = s.get(p.id);
  assert.equal(done.state, "unfilled");
  assert.match(done.why, /closed elsewhere/);
  assert.doesNotMatch(done.why, /still open/);
  assert.equal(s.trading.position().quantity, 0, "flat, not short");
  assert.equal(s.trading.writes("exit").length, 1, "nothing else was sent");
});

test("closed elsewhere with a re-used stop-loss: the stop is NOT put back on the closed position — the order is withdrawn and the record says why", async () => {
  const t = fakeTrading();
  t.book.push(stopOrder());
  const s = harness({ trading: t });
  const p = s.turnLong();
  const r = await s.approve(p);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(t.writes("modify").map((/** @type {{ input: { type: any; }; }} */ l) => l.input.type), ["LIMIT"]);
  t.position().quantity = 0;
  s.look(1217.6, { rsi: 66, step: 100 }); // out of the band: before, the stop was restored here — on a flat position
  await s.tick(700);
  assert.deepEqual(t.writes("modify").map((/** @type {{ input: { type: any; }; }} */ l) => l.input.type), ["LIMIT"], "no change back into a stop");
  assert.equal(t.writes("cancel").length, 1);
  await s.tick(800);
  const done = s.get(p.id);
  assert.equal(done.state, "unfilled");
  assert.match(done.why, /stop-loss was NOT put back: on a closed position it would open a new one/);
  assert.equal(t.book[0].status, "CANCELLED", "no SELL stop rests on a flat position");
});

test("the position shrank under the exit: read twice, then a plain exit is withdrawn and a re-used stop goes back for only what is held", async () => {
  // a plain LIMIT exit for 100, and 40 sold elsewhere
  let s = harness();
  let p = s.turnLong();
  await s.approve(p);
  s.trading.position().quantity = 60;
  await s.tick(700);
  assert.equal(s.trading.writes("cancel").length, 0, "one read is not enough: positions can run ahead of the order book");
  await s.tick(1500);
  assert.equal(s.trading.writes("cancel").length, 1, "never sell more than is held");
  assert.equal(s.trading.writes("modify").length, 0);
  await s.tick(800);
  assert.match(s.get(p.id).why, /The position is now 60, smaller than the 100/);

  // a re-used stop, the same
  const t = fakeTrading();
  t.book.push(stopOrder());
  s = harness({ trading: t });
  p = s.turnLong();
  await s.approve(p);
  t.position().quantity = 60;
  await s.tick(700);
  await s.tick(1500);
  const back = t.writes("modify")[1];
  assert.deepEqual(back.input, { type: "SL", confirm: true, clientRef: back.input.clientRef, price: 1194, trigger: 1195, quantity: 60 });
  assert.equal(t.book[0].quantity, 60, "the stop guards the 60 held, not 100");
  assert.match(s.get(p.id).why, /put back for the 60 still held/);
});

test("the positions cannot be read: nothing is moved or put back blind; after a few rounds a plain exit is withdrawn", async () => {
  const s = harness();
  const p = s.turnLong();
  await s.approve(p);
  s.trading.positionsDown = true;
  s.look(1218.3, { rsi: 70, step: 100 });
  for (let i = 0; i < 3; i += 1) await s.tick(1500);
  assert.equal(s.trading.writes("modify").length, 0);
  assert.equal(s.trading.writes("cancel").length, 0);
  await s.tick(1500);
  assert.equal(s.trading.writes("cancel").length, 1);
  await s.tick(800);
  assert.match(s.get(p.id).why, /positions could not be read/);
});

/* ------------------------------------------------------------ 2. no answer is not "no order" */

test("Zerodha takes the exit but the answer never comes back: not 'nothing sent' — the order is found in the order book, followed, and never sent twice", async () => {
  const t = fakeTrading();
  t.lose = "exit-after";
  const s = harness({ trading: t });
  const p = s.turnLong();
  const r = await s.approve(p);
  assert.equal(r.ok, false);
  assert.equal(r.code, "uncertain");
  assert.match(r.message, /may be in the market/);
  assert.doesNotMatch(r.message, /No order is in the market|Nothing was sent/);
  let v = s.get(p.id);
  assert.equal(v.state, "working");
  assert.match(v.alert, /did not confirm/);
  t.lose = "";
  await s.tick(700);
  v = s.get(p.id);
  assert.equal(v.order.id, t.book[0].id, "the order of this approval, found by what it is and that it was not there before");
  assert.equal(v.alert, "");
  t.settle(t.book[0]);
  await s.tick(800);
  assert.equal(s.get(p.id).state, "filled");
  assert.equal(t.writes("exit").length, 1, "one exit request, never repeated");
  assert.equal(t.position().quantity, 0);
});

test("the answer never comes back and the order is not in the book: said as 'not confirmed — check Kite', never 'nothing sent', and not sent again", async () => {
  const t = fakeTrading();
  t.book.push(/** @type {any} */ ({ ...stopOrder({ id: "250100", side: "BUY", type: "LIMIT", status: "COMPLETE", quantity: 100, pending: 0, filled: 100, price: 1200, trigger: 0 }) })); // this morning's entry
  t.lose = "exit-before";
  const s = harness({ trading: t });
  const p = s.turnLong();
  const r = await s.approve(p);
  assert.equal(r.code, "uncertain");
  for (let i = 0; i < 4; i += 1) await s.tick(1500);
  const v = s.get(p.id);
  assert.equal(v.state, "unknown");
  assert.match(v.alert, /Not confirmed: check the order book in Kite/);
  assert.doesNotMatch(`${v.why} ${v.alert}`, /Nothing was sent|No order is in the market/);
  assert.equal(t.writes("exit").length, 1, "never sent twice");
});

test("a re-used stop whose change was not confirmed: the order book shows the change, the exit is followed, and the stop goes back on give-up", async () => {
  const t = fakeTrading();
  t.book.push(stopOrder());
  t.lose = "modify-after";
  const s = harness({ trading: t });
  const p = s.turnLong();
  const r = await s.approve(p);
  assert.equal(r.code, "uncertain");
  assert.doesNotMatch(r.message, /is as it was/);
  await s.tick(700);
  assert.match(s.get(p.id).events.map((/** @type {{ text: any; }} */ e) => e.text).join(" "), /order book shows the change/);
  s.look(1217.6, { rsi: 66, step: 100 });
  await s.tick(1500);
  await s.tick(800);
  const v = s.get(p.id);
  assert.equal(v.state, "unfilled");
  assert.match(v.why, /stop-loss was put back as it was/);
  assert.deepEqual([t.book[0].type, t.book[0].trigger, t.book[0].status], ["SL", 1195, "TRIGGER PENDING"]);
});

/* ------------------------------------------------------------ 3. a stop is put back every time, never laundered */

test("putting the stop back is retried until it is back, and meanwhile a new approval never re-uses the LIMIT it became", async () => {
  const t = fakeTrading();
  t.book.push(stopOrder());
  t.failRestores = 2; // the change back is refused twice (a busy Zerodha)
  const s = harness({ trading: t });
  const p = s.turnLong();
  await s.approve(p);
  s.look(1217.6, { rsi: 66, step: 100 });
  await s.tick(700); // give up → the change back is refused → the follow-up takes over
  let v = s.get(p.id);
  assert.equal(v.state, "unknown");
  assert.match(v.events.map((/** @type {{ text: any; }} */ e) => e.text).join(" "), /keeps trying to put your stop-loss back/);
  assert.equal(t.book[0].type, "LIMIT");
  // a fresh turn on the same position while the stop is still a LIMIT: approving it re-uses nothing
  s.clock.t += 16000;
  for (const px of [1217.5, 1217.45, 1217.4, 1217.35]) s.look(px, { rsi: 64 });
  const q = s.live();
  assert.ok(q, "a fresh proposal");
  const r = await s.approve(q);
  assert.equal(r.code, "restoring", JSON.stringify(r));
  assert.match(r.message, /being put back first. Nothing was sent/);
  assert.equal(t.writes("modify").filter((/** @type {{ input: { type: string; }; }} */ l) => l.input.type === "LIMIT").length, 1, "the LIMIT was not taken for the owner's order");
  // the follow-up tries again (refused once more), then puts it back
  await s.tick(1600);
  assert.equal(t.book[0].type, "LIMIT");
  await s.tick(3100);
  assert.deepEqual([t.book[0].type, t.book[0].price, t.book[0].trigger, t.book[0].status], ["SL", 1194, 1195, "TRIGGER PENDING"]);
  v = s.get(p.id);
  assert.equal(v.restored, true);
  assert.equal(v.alert, "");
  assert.match(v.events.map((/** @type {{ text: any; }} */ e) => e.text).join(" "), /was put back as it was, after \d+ tries/);
});

/* ------------------------------------------------------------ 4. the Risk Guardian's stop */

/**
 * @param {any[]} seq
 */
function stubGuardian(seq, { ok = true } = {}) {
  return {
    calls: /** @type {any[]} */ ([]),
    /**
     * @param {{ orderId: any; }} x
     */
    exitInProgress(x) {
      this.calls.push(((/** @type {any} */ (["exitInProgress", x]))));
      seq.push(`rg:in:${x.orderId || "-"}`);
      return { ok };
    },
    /**
     * @param {any} id
     */
    exitDone(id) {
      this.calls.push(((/** @type {any} */ (["exitDone", id]))));
      seq.push(`rg:done:${id}`);
      return { ok: true };
    },
  };
}

test("a Risk Guardian stop: the Guardian is told BEFORE it is changed into the exit, and gets it back when the stop is restored", async () => {
  /**
   * @type {string[]}
   */
  const seq = [];
  const t = fakeTrading();
  const modify = t.modify;
  t.modify = async (/** @type {{ type: any; }[]} */ ...a) => {
    seq.push(`modify:${a[2].type || "price"}`);
    return modify(...a);
  };
  t.book.push(stopOrder({ tag: "RGAB12CD3" }));
  const rg = stubGuardian(seq);
  const s = harness({ trading: t, rg });
  const p = s.turnLong();
  const r = await s.approve(p);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(seq.slice(0, 2), ["rg:in:250777", "modify:LIMIT"], "hand-over first, then the change");
  /**
   * @type {{ exchange: any; symbol: any; product: any; orderId: any; until: number; }}
   */
  const hand = rg.calls[0][1];
  assert.deepEqual([hand.exchange, hand.symbol, hand.product, hand.orderId], ["NSE", "SBIN", "MIS", "250777"]);
  assert.ok(hand.until > s.clock.t && hand.until - s.clock.t <= 40000, "for the follow window");
  s.look(1217.6, { rsi: 66, step: 100 });
  await s.tick(700);
  assert.deepEqual(seq.slice(-2), ["modify:SL", "rg:done:250777"]);
});

test("a Risk Guardian stop and no hand-over (or a refused one): the stop is not touched, nothing is sent, and the owner is told why", async () => {
  const t = fakeTrading();
  t.book.push(stopOrder({ tag: "RGAB12CD3" }));
  let s = harness({ trading: t });
  let p = s.turnLong();
  let r = await s.approve(p);
  assert.equal(r.code, "guardian_stop");
  assert.match(r.message, /Risk Guardian's.*Nothing was sent/);
  assert.equal(t.writes().length, 0);

  /**
   * @type {unknown}
   */
  /** @type {any[]} */ const seq = [];
  const rg = stubGuardian(/** @type {any} */ (seq), { ok: false });
  s = harness({ trading: t, rg });
  p = s.turnLong();
  r = await s.approve(p);
  assert.equal(r.code, "guardian_stop");
  assert.equal(t.writes().length, 0);
  assert.deepEqual(seq, ["rg:in:250777", "rg:done:250777"], "a refused hand-over is closed again");
  // a stop that is not the Guardian's is re-used as before
  const t2 = fakeTrading();
  t2.book.push(stopOrder({ tag: "vptdesk" }));
  s = harness({ trading: t2 });
  p = s.turnLong();
  assert.equal((await s.approve(p)).ok, true);
});

test("a fresh closing LIMIT: the Guardian hears of it before it is sent and again with its order id, and is released when it fills", async () => {
  /**
   * @type {unknown}
   */
  /** @type {any[]} */ const seq = [];
  const t = fakeTrading();
  const exit = t.exit;
  t.exit = async (/** @type {any} */ ...a) => {
    seq.push("exit");
    return exit(...a);
  };
  const rg = stubGuardian(/** @type {any} */ (seq));
  const s = harness({ trading: t, rg });
  const p = s.turnLong();
  await s.approve(p);
  await new Promise((res) => setImmediate(res));
  assert.deepEqual(seq, ["rg:in:-", "exit", `rg:in:${t.book[0].id}`]);
  t.settle(t.book[0]);
  await s.tick(700);
  assert.equal(s.get(p.id).state, "filled");
  assert.equal(seq[seq.length - 1], `rg:done:${t.book[0].id}`);
});

/* ------------------------------------------------------------ 5. a slow history read never holds up an order */

test("scoring an old proposal (Kite's minute history, slow or stuck) does not stop the follow-up of a working exit", async () => {
  const t = fakeTrading();
  t.net.push({ exchange: "NSE", symbol: "TCS", product: "MIS", quantity: 100, average: 1200, overnight: 0 });
  /** @type {((v?: unknown) => void) | null} */ let release = null;
  const market = { quotes: async () => ({ quotes: {} }), minuteBarsBetween: () => new Promise((res) => (release = () => res([]))) };
  const s = harness({ trading: t, market });
  const a = s.turnLong();
  s.g.dismiss(a.id, "owner");
  s.clock.t += 16 * 60000; // A is due for its score
  const b = s.turnLong({ symbol: "TCS" });
  assert.ok(b);
  await s.approve(b);
  for (let i = 0; i < 12; i += 1) await s.tick(1500); // 18 s with A's score hanging the whole time
  assert.equal(s.get(b.id).state, "unfilled", "B was followed, given up and cancelled in time");
  assert.equal(t.book[0].status, "CANCELLED");
  assert.equal(typeof release, "function", "the score did start");
  /** @type {() => void} */ (/** @type {unknown} */ (release))();
});

/* ------------------------------------------------------------ 6. the same position, or a new trade? */

test("the same size but a new average (closed and bought again): the approval sends nothing; a new trade withdraws the popup at once", async () => {
  let s = harness();
  let p = s.turnLong();
  s.trading.position().average = 1212;
  const r = await s.approve(p);
  assert.equal(r.code, "position_changed");
  assert.match(r.message, /average is now ₹1,212\.00/);
  assert.equal(s.trading.writes().length, 0);
  assert.equal(s.get(p.id).state, "withdrawn");

  s = harness();
  p = s.turnLong();
  s.look(1218.4, { rsi: 70, entryAt: T0 - 60000, avg: 1212 }); // the flight deck's next look: a new trip in SBIN
  assert.equal(s.get(p.id).state, "withdrawn");
  assert.match(s.get(p.id).why, /not the one proposed any more/);
});

/* ------------------------------------------------------------ 7. a carried delivery position pays delivery charges */

test("CNC carried overnight: the popup counts delivery charges, and the owner's minimum profit is checked again at the press", async () => {
  const t = fakeTrading();
  t.net = [{ exchange: "NSE", symbol: "SBIN", product: "CNC", quantity: 100, average: 1200, overnight: 100 }];
  const s = harness({ trading: t });
  const p = s.turnLong({ product: "CNC" });
  assert.ok(p);
  const want = R.money({ exchange: "NSE", product: "CNC", side: "long", qty: 100, avg: 1200, overnight: 100 }, p.price.limit);
  assert.equal(p.money.charges.total, want.charges.total, "delivery charges in the popup");
  assert.ok(p.money.charges.dp > 0 && p.money.charges.stt > 200);
  assert.equal(p.price.floor, R.floorOf({ exchange: "NSE", product: "CNC", side: "long", qty: 100, avg: 1200, overnight: 100 }));
  s.g.setSettings({ minProfit: 1000000 }, "owner@test");
  const r = await s.approve(p);
  assert.equal(r.code, "too_small");
  assert.match(r.message, /under your minimum of ₹10,00,000\.00\. Nothing was sent/);
  assert.equal(t.writes().length, 0);
});

/* ------------------------------------------------------------ 8. BSE is priced from the BSE book */

test("a BSE position is priced from its own BSE tick, never from the market service's NSE quote", async () => {
  const t = fakeTrading();
  t.net = [{ exchange: "BSE", symbol: "SBIN", product: "MIS", quantity: 100, average: 1200, overnight: 0 }];
  const clockRef = {};
  let nseAsked = 0;
  const tick = { last: 1218.4, bid: 1218.2, ask: 1218.6, at: 0 };
  const market = { quotes: async () => ((nseAsked += 1), { quotes: { SBIN: { last: 1230, depth: { b: [[1229.95, 100, 1]], a: [[1230.05, 100, 1]] } } } }), ticker: { get: (/** @type {number} */ token) => (token === 532123 ? { ...tick, at: clockRef.now() } : null) } };
  const flight = { slots: new Map([["BSE:SBIN:MIS", { token: 532123 }]]) };
  const s = harness({ trading: t, market, flight });
  clockRef.now = () => s.clock.t;
  const p = s.turnLong({ exchange: "BSE" });
  assert.ok(p);
  assert.equal(p.price.limit, 1218.2, "the BSE bid, not the bid in the flight deck's view");
  // the view goes stale; the BSE tick is still streaming → priced from it, the NSE quote is never asked
  s.clock.t += 11000;
  tick.bid = 1218.15;
  const r = await s.approve(p);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(t.writes("exit")[0].input.price, 1218.15);
  assert.equal(t.writes("exit")[0].input.exchange, "BSE");
  assert.equal(nseAsked, 0, "NSE's book never prices a BSE order");
});

/* ------------------------------------------------------------ 9. a look handed over again keeps its own age */

test("the flight deck hands the same look over again (an AI answer arrived): not a new reading, and its prices keep their age", async () => {
  let asked = 0;
  const market = { quotes: async () => ((asked += 1), { quotes: { SBIN: { last: 1218.3, depth: { b: [[1218.25, 100, 1]], a: [[1218.35, 100, 1]] } } } }) };
  const s = harness({ market });
  s.look(1220, { rsi: 76, at: s.clock.t + 1000 });
  for (const px of [1219.6, 1219.2, 1218.5, 1218.45, 1218.4]) s.look(px, { rsi: 70, at: s.clock.t + 1000 });
  const p = s.live();
  assert.ok(p);
  const lookAt = s.clock.t;
  // eight seconds later the same look is handed over again (same `at`): before, its bid counted as fresh
  s.look(1218.4, { rsi: 70, step: 8000, at: lookAt });
  const r = await s.approve(p);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(asked, 1, "the price was read again, because the look's own time is eight seconds old");
  assert.equal(s.trading.writes("exit")[0].input.price, 1218.25);
});

/* ------------------------------------------------------------ 10. restarts, and orders stuck in between */

test("written down before Zerodha is asked: a restart in that second finds the order by what it is, and withdraws it — only while holding the lease", async () => {
  const t = fakeTrading();
  /** @type {((v?: unknown) => void) | undefined} */ let letGo;
  const exit = t.exit;
  t.exit = (/** @type {any} */ ...a) => exit(...a).then((/** @type {any} */ r) => new Promise((res) => (letGo = () => res(r)))); // the answer is on its way…
  const s = harness({ trading: t });
  const p = s.turnLong();
  const pending = s.approve(p);
  await new Promise((res) => setImmediate(res));
  await new Promise((res) => setImmediate(res));
  const rec = s.docs.items(NAME).find((/** @type {{ id: any; }} */ x) => x.id === p.id);
  assert.equal(rec.state, "placing", "saved before the send");
  assert.equal(rec.sending.qty, 100);
  assert.equal(t.book.length, 1, "…and the order reached Zerodha");
  // the server dies here. A new one starts on the same data, first without the lease
  const lease = { ok: false, held() {
    return this.ok;
  } };
  const g2 = new ExitGuard(/** @type {any} */ ({ trading: t, market: { quotes: async () => (/** @type {any} */ ({ quotes: {} })) }, docs: s.docs, lease, now: () => s.clock.t, log: quiet })).manual();
  const after = g2.record().proposals.find((x) => x.id === p.id);
  assert.equal(after.state, "unknown");
  assert.match(after.alert, /reading the order book for it/);
  for (let i = 0; i < 3; i += 1) {
    s.clock.t += 2000;
    await g2.tick();
  }
  assert.equal(t.writes("cancel").length, 0, "the standby server does not act");
  lease.ok = true;
  for (let i = 0; i < 3; i += 1) {
    s.clock.t += 2000;
    await g2.tick();
  }
  assert.equal(t.writes("cancel").length, 1);
  assert.equal(t.book[0].status, "CANCELLED");
  const evs = g2.record().proposals.find((x) => x.id === p.id).events.map((/** @type {{ text: any; }} */ e) => e.text).join(" ");
  assert.match(evs, /found in the order book/);
  assert.match(evs, /cancelled: its follow-up had stopped/);
  surely(letGo)();
  await pending;
});

test("after a restart, a stop the last run had turned into an exit is put back (lease held), and on a closed position the exit is withdrawn instead", async () => {
  for (const closed of [false, true]) {
    const t = fakeTrading();
    t.book.push(stopOrder({ type: "LIMIT", price: 1218.35, status: "OPEN" })); // the stop, still the exit's LIMIT
    if (closed) t.position().quantity = 0;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-xg-indepth-r-"));
    const docs = new FileDocs(dir);
    docs.putItems(NAME, [{ id: "xgold9", key: "NSE:SBIN:MIS", symbol: "SBIN", exchange: "NSE", product: "MIS", side: "long", action: "SELL", qty: 100, state: "working", createdAt: T0 - 9000, price: { limit: 1218.35 }, approval: { by: "owner@test" }, order: { id: "250777", price: 1218.35, qty: 100, reused: { kind: "stop-loss", type: "SL", trigger: 1195, price: 1194 } }, events: [] }]);
    const g = new ExitGuard(/** @type {any} */ ({ trading: t, docs, lease: { held: () => true }, now: () => T0, log: quiet })).manual();
    const rec = g.record().proposals[0];
    assert.equal(rec.state, "unknown");
    assert.match(rec.alert, /It was your stop-loss \(SL, trigger ₹1,195\.00\), turned into the exit: the Exit Guard puts it back/);
    await g.tick();
    if (closed) {
      assert.equal(t.writes("modify").length, 0, "no stop on a flat position");
      assert.equal(t.book[0].status, "CANCELLED");
    } else {
      assert.deepEqual([t.book[0].type, t.book[0].trigger, t.book[0].price, t.book[0].status], ["SL", 1195, 1194, "TRIGGER PENDING"]);
      assert.equal(g.record().proposals[0].restored, true);
    }
  }
});

test("an order stuck in a status that is neither waiting nor ended (CANCEL PENDING) is said plainly, instead of being read for ever", async () => {
  const s = harness();
  const p = s.turnLong();
  await s.approve(p);
  s.trading.book[0].status = "CANCEL PENDING";
  for (let i = 0; i < 25; i += 1) await s.tick(1500);
  const v = s.get(p.id);
  assert.equal(v.state, "unknown");
  assert.match(v.why, /"CANCEL PENDING" for about half a minute/);
});
