"use strict";
// The owner's rule (6 Dec 2026): "if any position is already closed — by the auto trailing stop-loss or by an approved
// popup — the system won't sell or buy again automatically; it always checks the open position(s) before acting."
//
// Each test closes a position one way and then lets the other routes try to close it again, with Zerodha's positions
// LAGGING behind the fill (the dangerous moment: the order book already shows the fill, the positions still show the shares).
// The whole app runs against the MOCK Kite server (chattrade/mockkite.js on riskguardian/sim.js): no network, no real order.

const test = require("node:test");
const assert = require("node:assert/strict");

const { boot, placeCall, T0 } = require("./chattrade-helpers");
const S = require("../riskguardian/synthetic");
const V = require("../riskguardian/venue");
const { LIVE_WORDS } = require("../riskguardian/engine");

const OPEN = Date.parse("2026-12-07T03:45:00Z"); // 9:15 AM IST
const RG = "/api/admin/trading/risk-guardian";

const calmBars = (/** @type {number} */ price) => {
  const n = Math.floor((T0 - OPEN) / 60000);
  const closes = Array.from({ length: n }, (_, i) => Math.round(price * (1 + 0.0012 * Math.sin(i / 3)) * 20) / 20);
  return S.fromCloses(closes, { minutes: 1, start: OPEN, wiggle: price * 0.0004 });
};
const settle = async (n = 10) => {
  for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r));
};
const wait = (/** @type {number | undefined} */ ms) => new Promise((r) => setTimeout(r, ms));
let refs = 0;
const ref = (p = "cr") => `${p}-${process.pid}-${(refs += 1).toString().padStart(6, "0")}`;
const clone = (/** @type {any} */ v) => JSON.parse(JSON.stringify(v));

async function start(o = {}) {
  const s = await boot(o);
  for (const [, it] of s.sim.inst) if (it.exchange === "NSE" || String(it.symbol)) s.sim.history("NSE", it.symbol, calmBars(it.last));
  s.rg = s.made.riskGuardian;
  s.trading = s.made.trading;
  s.look = async (ms = 3000) => {
    s.clock.t += ms;
    await s.rg.tick();
    await settle();
  };
  s.goLive = async () => {
    await s.switchOn();
    const r = await s.request("PUT", `${RG}/mode`, { cookie: s.admin, body: { mode: "live", confirm: LIVE_WORDS } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
  };
  s.stops = (/** @type {any} */ symbol) => s.sim.live(symbol).filter((/** @type {{ status: string; }} */ x) => x.status === "TRIGGER PENDING");
  s.rgStops = (/** @type {any} */ symbol) => s.stops(symbol).filter((/** @type {{ tag: string; }} */ x) => V.isOurs(x.tag));
  s.qty = (/** @type {any} */ symbol) => (s.sim.position(symbol) ? s.sim.position(symbol).quantity : 0);
  s.sells = (/** @type {any} */ symbol) => s.sim.orders.filter((/** @type {{ tradingsymbol: any; transaction_type: string; }} */ x) => x.tradingsymbol === symbol && x.transaction_type === "SELL").reduce((/** @type {any} */ n, /** @type {{ filled_quantity: any; }} */ x) => n + (x.filled_quantity || 0), 0);
  s.exit = (/** @type {any} */ symbol, extra = {}) => s.trading.exit({ confirm: true, exchange: "NSE", symbol, product: "MIS", clientRef: ref(), ...extra }, "owner@test");
  s.stop = (/** @type {any} */ symbol, /** @type {any} */ quantity, /** @type {any} */ trigger, extra = {}) => s.trading.place({ confirm: true, exchange: "NSE", symbol, product: "MIS", side: "SELL", type: "SL-M", quantity, trigger, reduceOnly: true, clientRef: ref(), ...extra }, "chat-trade");
  /** Zerodha's positions frozen as they are NOW (the whole row, its day counts too), while the order book moves on. */
  s.freeze = async () => {
    const real = s.trading.positions.bind(s.trading);
    const snap = clone(await real());
    s.trading.positions = async () => clone(snap);
    return () => {
      s.trading.positions = real;
    };
  };
  s.card = async (/** @type {any} */ call, text = "x") => {
    const r = await s.say(text, { calls: [call] });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.reply.cards.length, 1, `expected a card, got ${JSON.stringify(r.json.reply).slice(0, 400)}`);
    return r.json.reply.cards[0];
  };
  return s;
}

/* ------------------------------------------------ closed by the trailing stop-loss: nothing sells again */

test("closed by the Risk Guardian's trailing stop while Zerodha's positions still show the shares: an approved popup, a chat card and the Guardian itself all send nothing — never short", async () => {
  const s = await start();
  try {
    await s.goLive();
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
    await s.look();
    await s.look();
    const [stop] = s.rgStops("SBIN");
    assert.ok(stop, "the Guardian's stop rests at the broker");
    const thaw = await s.freeze(); // the positions keep showing 100 from here on
    s.sim.price("NSE", "SBIN", Math.round((stop.trigger_price - 3) * 20) / 20); // through the trailing stop: it fills
    assert.equal(s.qty("SBIN"), 0, "the trailing stop closed the position");
    const placedAfterStop = s.placed().length;

    // the Exit Guard's popup approved: it closes with a LIMIT exit (or by changing the stop, already filled)
    await assert.rejects(() => s.exit("SBIN", { type: "LIMIT", price: stop.trigger_price - 1, quantity: 100 }), (/** @type {Error & { code?: string }} */ e) => e.code === "no_position" && /just closed/.test(e.message));
    await assert.rejects(() => s.trading.modify("regular", stop.order_id, { type: "LIMIT", price: stop.trigger_price - 1, confirm: true, clientRef: ref() }, "owner@test"));
    // a chat sell card confirmed on the stale positions
    const sell = await s.card(placeCall({ side: "SELL", purpose: "close_or_reduce", quantity_value: 100 }), "sell all sbin");
    const pressed = await s.confirm(sell.id, true);
    await settle();
    const legs = (pressed.json && pressed.json.card && pressed.json.card.legs) || [];
    assert.ok(!legs.some((/** @type {{ ok: any; orderId: any; }} */ l) => l.ok && l.orderId), `the chat card sent nothing: ${JSON.stringify(pressed.json).slice(0, 600)}`);
    // the Guardian looks again and again on the same stale positions
    for (let i = 0; i < 4; i += 1) await s.look();

    assert.equal(s.qty("SBIN"), 0, "never sold again: not short 100");
    assert.equal(s.sells("SBIN"), 100, "exactly one sale of the 100");
    assert.equal(s.placed().slice(placedAfterStop).filter((/** @type {{ form: { transaction_type: string; }; }} */ l) => l.form && l.form.transaction_type === "SELL").length, 0, "no SELL order reached the broker after the stop filled");
    thaw();
  } finally {
    await s.close();
  }
});

test("the trailing stop fills at the very moment an approved exit withdraws it: the exit is not sent, and no stop is put back on the closed position", async () => {
  const s = await start();
  try {
    await s.switchOn();
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
    const st = await s.stop("SBIN", 100, 780);
    const thaw = await s.freeze();
    const route = s.sim._route.bind(s.sim);
    s.sim._route = async (/** @type {{ pathname: string; }} */ u, /** @type {string} */ method, /** @type {any} */ form) => {
      if (method === "DELETE" && u.pathname.endsWith(`/${st.orderId}`)) s.sim.price("NSE", "SBIN", 780); // the stop fires (and fills) first
      return route(u, method, form);
    };
    await assert.rejects(() => s.exit("SBIN"), (/** @type {Error & { code?: string }} */ e) => e.code === "no_position");
    s.sim._route = route;
    thaw();
    assert.equal(s.qty("SBIN"), 0);
    assert.equal(s.sells("SBIN"), 100, "sold once, by the stop");
    assert.equal(s.stops("SBIN").length, 0, "no stop put back on a closed position");
  } finally {
    await s.close();
  }
});

/* ------------------------------------------------ closed by an approved popup / exit: the trailing stop sells nothing */

test("closed by an approved exit: the Guardian's resting stop is withdrawn BEFORE the exit goes, it places no new one, and a later fall sells nothing", async () => {
  const s = await start();
  try {
    await s.goLive();
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
    await s.look();
    await s.look();
    const [stop] = s.rgStops("SBIN");
    assert.ok(stop);
    const r = await s.exit("SBIN"); // the popup approved at market
    assert.deepEqual(r.stopsWithdrawn, [stop.order_id], "the stop was withdrawn first");
    assert.equal(s.qty("SBIN"), 0);
    for (let i = 0; i < 4; i += 1) await s.look();
    assert.equal(s.rgStops("SBIN").length, 0, "no stop rests on the closed position");
    s.sim.price("NSE", "SBIN", Math.round((stop.trigger_price - 20) * 20) / 20); // far below the old trailing stop
    for (let i = 0; i < 2; i += 1) await s.look();
    assert.equal(s.qty("SBIN"), 0, "not short");
    assert.equal(s.sells("SBIN"), 100, "exactly one sale");
  } finally {
    await s.close();
  }
});

test("an approved LIMIT exit still waiting: the Guardian cannot put a second stop beside it; when it fills, nothing else is left to sell", async () => {
  const s = await start();
  try {
    await s.goLive();
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
    await s.look();
    await s.look();
    assert.equal(s.rgStops("SBIN").length, 1);
    const last = s.sim.inst.get("NSE:SBIN").last;
    await s.exit("SBIN", { type: "LIMIT", price: Math.round((last + 4) * 20) / 20 }); // above the market: it waits
    for (let i = 0; i < 3; i += 1) await s.look();
    const sellsWaiting = s.sim.live("SBIN").filter((/** @type {{ transaction_type: string; }} */ x) => x.transaction_type === "SELL").reduce((/** @type {any} */ n, /** @type {{ pending_quantity: any; }} */ x) => n + x.pending_quantity, 0);
    assert.ok(sellsWaiting <= 100, `the orders closing SBIN never exceed the 100 held (${sellsWaiting})`);
    s.sim.price("NSE", "SBIN", Math.round((last + 5) * 20) / 20); // the LIMIT fills
    for (let i = 0; i < 3; i += 1) await s.look();
    s.sim.price("NSE", "SBIN", Math.round((last - 25) * 20) / 20);
    for (let i = 0; i < 2; i += 1) await s.look();
    assert.equal(s.qty("SBIN"), 0, "closed once, not short");
    assert.equal(s.stops("SBIN").length, 0);
  } finally {
    await s.close();
  }
});

test("a partial exit cuts the resting stop to what is left; an exit Zerodha refuses puts the withdrawn stop back as it was", async () => {
  const s = await start();
  try {
    await s.switchOn();
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
    const st = await s.stop("SBIN", 100, 780);
    const part = await s.exit("SBIN", { quantity: 30 });
    assert.deepEqual(part.stopsWithdrawn, [st.orderId]);
    assert.equal(s.qty("SBIN"), 70);
    assert.equal(s.sim.order(st.orderId).pending_quantity, 70, "the stop now covers the 70 left, not 100");

    s.sim.fail({ method: "POST", path: /^\/orders\//, status: 400, message: "Invalid order", type: "InputException" });
    await assert.rejects(() => s.exit("SBIN"), (/** @type {Error} */ e) => /put back as it was/.test(e.message));
    const back = s.stops("SBIN");
    assert.equal(back.length, 1, "protected again");
    assert.equal(back[0].pending_quantity, 70);
    assert.equal(back[0].trigger_price, 780);
    assert.equal(s.qty("SBIN"), 70);
  } finally {
    await s.close();
  }
});

/* ------------------------------------------------ closed another way: what was sent from here is withdrawn */

test("closed by hand in Kite while Zerodha's positions lag: the sweep withdraws the stop sent from here at once — and never touches an order placed elsewhere", async () => {
  const s = await start();
  try {
    await s.switchOn();
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
    const st = await s.stop("SBIN", 100, 780); // a chat stop-loss after the fill
    const entry = s.sim.manual({ symbol: "INFY", side: "SELL", type: "SL-M", trigger: 1480, quantity: 10 }); // the owner's own short entry, no position
    const thaw = await s.freeze();
    s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 100 }); // sold by hand in Kite
    const out = await s.trading.sweep();
    thaw();
    assert.deepEqual(out.cut.map((/** @type {{ id: any; }} */ c) => c.id), [st.orderId]);
    assert.equal(s.sim.order(st.orderId).status, "CANCELLED");
    assert.equal(s.sim.order(entry).status, "TRIGGER PENDING", "an order placed elsewhere is left alone");
    s.sim.price("NSE", "SBIN", 770);
    assert.equal(s.qty("SBIN"), 0, "not short");
  } finally {
    await s.close();
  }
});

test("a stop on a position already closed cannot be moved or turned into an exit; the owner's own entry order can still be changed", async () => {
  const s = await start();
  try {
    await s.switchOn();
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
    const st = await s.stop("SBIN", 100, 780);
    const entry = s.sim.manual({ symbol: "INFY", side: "BUY", type: "SL-M", trigger: 1520, quantity: 10 });
    const thaw = await s.freeze();
    s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 100 });
    const mod = (/** @type {any} */ id, /** @type {{ trigger?: number; type?: string; price?: number; }} */ x) => s.trading.modify("regular", id, { confirm: true, clientRef: ref(), ...x }, "risk-guardian");
    await assert.rejects(() => mod(st.orderId, { trigger: 795 }), (/** @type {Error & { code?: string }} */ e) => e.code === "would_open" && /already closed/.test(e.message));
    await assert.rejects(() => mod(st.orderId, { type: "LIMIT", price: 790 }), (/** @type {Error & { code?: string }} */ e) => e.code === "would_open");
    await mod(entry, { trigger: 1525 });
    thaw();
    assert.equal(s.sim.order(entry).trigger_price, 1525);
    assert.equal(s.sim.order(st.orderId).trigger_price, 780, "unchanged");
  } finally {
    await s.close();
  }
});

test("a protective stop right after an entry fills is allowed although the positions have not shown the buy yet (the order book has)", async () => {
  const s = await start();
  try {
    await s.switchOn();
    const thaw = await s.freeze(); // flat, as the positions still say
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
    const st = await s.stop("SBIN", 100, 780);
    assert.ok(st.orderId, "protected at once");
    await assert.rejects(() => s.stop("SBIN", 1, 779), (/** @type {Error & { code?: string }} */ e) => e.code === "would_open", "but never more than the 100 bought");
    thaw();
  } finally {
    await s.close();
  }
});

test("Exit All (the kill switch without cancelling first): the Guardian's stops are withdrawn before the exits, nothing sells twice", async () => {
  const s = await start();
  try {
    await s.goLive();
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
    s.sim.manual({ symbol: "INFY", side: "BUY", quantity: 40 });
    await s.look();
    await s.look();
    assert.equal(s.rgStops("SBIN").length + s.rgStops("INFY").length, 2);
    const r = await s.trading.exitAll({ confirm: "EXIT ALL", cancelOpen: false, clientRef: ref() }, "owner@test");
    assert.ok(r.ok, JSON.stringify(r.results));
    assert.equal(s.qty("SBIN"), 0);
    assert.equal(s.qty("INFY"), 0);
    assert.equal(s.stops("SBIN").length + s.stops("INFY").length, 0, "no stop left resting");
    s.sim.price("NSE", "SBIN", 700);
    s.sim.price("NSE", "INFY", 1300);
    for (let i = 0; i < 2; i += 1) await s.look();
    assert.equal(s.qty("SBIN"), 0);
    assert.equal(s.qty("INFY"), 0);
  } finally {
    await s.close();
  }
});

test("the sweeper runs by itself a moment after Zerodha reports a fill (and only with the Trading switch ON)", async () => {
  const s = await start();
  try {
    await s.switchOn();
    s.trading.startSweeper(60000);
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
    const st = await s.stop("SBIN", 100, 780);
    s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 100 }); // the fill is reported on the order stream
    await wait(450);
    assert.equal(s.sim.order(st.orderId).status, "CANCELLED", "withdrawn without anyone asking");

    s.sim.manual({ symbol: "INFY", side: "BUY", quantity: 10 });
    const st2 = await s.stop("INFY", 10, 1480);
    await s.switchOff();
    assert.equal((await s.trading.sweep()).skipped, "the Trading switch is OFF");
    assert.equal(s.sim.order(st2.orderId).status, "TRIGGER PENDING");
    s.trading.stopSweeper();
  } finally {
    s.trading.stopSweeper();
    await s.close();
  }
});
