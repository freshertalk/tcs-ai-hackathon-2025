"use strict";
// 1 Jan 2027, the owner: "even [when] an order is being placed from KITE App … DrishtiAI will place Trailing stop-loss (TSL) … both short and
// long … once position is closed, instantly all pending orders … will be cancelled" (docs/architecture/69-trailing-stops-and-controls.md).
// The Risk Guardian's "trail" mode and trading/closedtrade.js, over the whole app on the MOCK Kite server: no network, no real order.

const test = require("node:test");
const assert = require("node:assert/strict");

const { boot, placeCall, T0 } = require("./chattrade-helpers");
const S = require("../riskguardian/synthetic");
const V = require("../riskguardian/venue");
const { ClosedTrade } = require("../trading/closedtrade");

const OPEN = Date.parse("2026-12-07T03:45:00Z"); // 9:15 AM IST
const RG = "/api/admin/trading/risk-guardian";
const settle = async (n = 12) => {
  for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r));
};
let refs = 0;
const ref = () => `tsl-${process.pid}-${(refs += 1).toString().padStart(6, "0")}`;
const calmBars = (/** @type {number} */ price) => {
  const n = Math.floor((T0 - OPEN) / 60000);
  return S.fromCloses(Array.from({ length: n }, (_, i) => Math.round(price * (1 + 0.0012 * Math.sin(i / 3)) * 20) / 20), { minutes: 1, start: OPEN, wiggle: price * 0.0004 });
};

async function start(/** @type {{ on?: boolean, trail?: boolean, funds?: number }} */ { on = true, trail = true, ...how } = {}) {
  const s = await boot(how);
  for (const [, it] of s.sim.inst) s.sim.history("NSE", it.symbol, calmBars(it.last));
  s.rg = s.made.riskGuardian;
  s.trading = s.made.trading;
  if (on) await s.switchOn();
  s.mode = (/** @type {string} */ mode) => s.request("PUT", `${RG}/mode`, { cookie: s.admin, body: { mode } });
  if (trail) assert.equal((await s.mode("trail")).status, 200);
  s.look = async (ms = 3000) => {
    s.clock.t += ms;
    await s.rg.tick();
    await settle();
  };
  s.price = async (/** @type {string} */ symbol, /** @type {number} */ px, ms = 3000) => {
    s.sim.price("NSE", symbol, Math.round(px * 20) / 20);
    await s.look(ms);
  };
  s.tidy = async () => {
    await settle();
    return s.trading.closedTrade.look();
  };
  s.live = (/** @type {string} */ symbol) => s.sim.live(symbol);
  s.stops = (/** @type {string} */ symbol) => s.live(symbol).filter((/** @type {{ status: string }} */ o) => o.status === "TRIGGER PENDING");
  s.qty = (/** @type {string} */ symbol) => (s.sim.position(symbol) ? s.sim.position(symbol).quantity : 0);
  s.last = (/** @type {string} */ symbol) => s.sim.inst.get(`NSE:${symbol}`).last;
  return s;
}

test("an entry made in Kite's own app, long or short, gets a stop at Zerodha at once; it only ever moves towards the price; when it fires the trade is over", async () => {
  const s = await start();
  try {
    for (const { symbol, side, dir } of [{ symbol: "SBIN", side: "BUY", dir: 1 }, { symbol: "INFY", side: "SELL", dir: -1 }]) {
      const from = s.last(symbol);
      s.sim.manual({ symbol, side, quantity: 100 });
      await s.look();
      let [stop] = s.stops(symbol);
      assert.ok(stop, `${symbol}: a stop rests`);
      assert.ok(V.isOurs(stop.tag));
      assert.equal(stop.quantity, 100);
      assert.equal(stop.transaction_type, dir > 0 ? "SELL" : "BUY");
      assert.ok((from - stop.trigger_price) * dir > 0, "on the losing side of the entry");
      const first = stop.trigger_price;
      let best = first;
      for (const step of [0.004, 0.01, 0.018, 0.026, 0.0245]) {
        await s.price(symbol, from * (1 + dir * step), 15000);
        [stop] = s.stops(symbol);
        assert.ok(stop, "one stop, always");
        assert.equal(s.stops(symbol).length, 1);
        assert.ok((stop.trigger_price - best) * dir >= 0, "never loosened");
        best = stop.trigger_price;
      }
      assert.ok((best - from) * dir > 0, `${symbol}: it followed past the entry (${from} → ${best})`);
      await s.price(symbol, best - dir * 1);
      assert.equal(s.qty(symbol), 0, "the trailing stop closed it");
      await s.look();
      await s.tidy();
      assert.equal(s.live(symbol).length, 0, "nothing waits any more");
    }
  } finally {
    await s.close();
  }
});

test("the stop that came with the trade is its first stop: left as it is until one risk in front, then trailed, never doubled", async () => {
  const s = await start();
  try {
    const from = s.last("SBIN");
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 50 });
    const own = Math.round(from * 0.985 * 20) / 20;
    s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 50, type: "SL-M", trigger: own });
    await s.look();
    await s.price("SBIN", from * 1.002, 15000);
    assert.equal(s.stops("SBIN").length, 1, "no second stop beside it");
    assert.equal(s.stops("SBIN")[0].trigger_price, own, "as the owner placed it");
    assert.equal(V.isOurs(s.stops("SBIN")[0].tag), false);
    await s.price("SBIN", from * 1.03, 15000);
    await s.price("SBIN", from * 1.032, 15000);
    assert.equal(s.stops("SBIN").length, 1);
    assert.ok(s.stops("SBIN")[0].trigger_price > from, "trailed past the entry");
  } finally {
    await s.close();
  }
});

test("the ticket's own stop comes first: one stop at Zerodha, the one the ticket named", async () => {
  const s = await start();
  try {
    const from = s.last("SBIN");
    const named = Math.round(from * 0.99 * 20) / 20;
    // once with "place the stop by itself" ticked, once with the stop only named: then the Guardian places it, at the same level
    for (const [symbol, autoStop] of /** @type {[string, boolean][]} */ ([["SBIN", true], ["TATASTEEL", false]])) {
      const px = symbol === "SBIN" ? from : s.last(symbol);
      const stop = symbol === "SBIN" ? named : Math.round(px * 0.99 * 20) / 20;
      const r = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: { confirm: true, clientRef: ref(), exchange: "NSE", symbol, side: "BUY", product: "MIS", type: "MARKET", quantity: 20, stop, autoStop, refPrice: px } });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      for (let i = 0; i < 5; i += 1) await s.look();
      assert.equal(s.qty(symbol), 20);
      assert.equal(s.stops(symbol).length, 1);
      assert.equal(s.stops(symbol)[0].trigger_price, stop);
      assert.equal(V.isOurs(s.stops(symbol)[0].tag), !autoStop);
    }
  } finally {
    await s.close();
  }
});

test("trailing stops and nothing else: no size is cut, no entry refused, delivery is left alone, a refused stop closes nothing", async () => {
  const s = await start();
  try {
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 3000 }); // far above any risk limit of the Guardian's own
    s.sim.manual({ symbol: "TATASTEEL", side: "BUY", quantity: 5, product: "CNC" });
    for (let i = 0; i < 4; i += 1) await s.look();
    assert.equal(s.qty("SBIN"), 3000);
    assert.equal(s.live("TATASTEEL").length, 0);
    assert.equal(await s.rg.preTrade({ exchange: "NSE", symbol: "INFY", side: "BUY", product: "MIS", quantity: 1e6, type: "MARKET" }, "x"), null);
    assert.equal(s.made.trading.guardianLive(), false, "the end-of-day exit and the circuit guard stay as they were");
    // Zerodha refuses every stop for a while: tried again and said, the position stays; the first accepted one rests
    s.sim.fail({ method: "POST", path: /^\/orders\//, times: 12, status: 400, message: "RMS: blocked", type: "OrderException" });
    s.sim.manual({ symbol: "INFY", side: "SELL", quantity: 10 });
    for (let i = 0; i < 6; i += 1) await s.look();
    assert.equal(s.qty("INFY"), -10, "still open, 18 seconds without a stop");
    assert.ok(s.rg.alerts.some((/** @type {{ level: string, symbol: string }} */ a) => a.level === "danger" && a.symbol === "INFY"), "and said so");
    for (let i = 0; i < 12 && !s.stops("INFY").length; i += 1) await s.look(10000);
    assert.equal(s.stops("INFY").length, 1);
  } finally {
    await s.close();
  }
});

test("no stop can rest at Zerodha: the server watches the price itself, and closes the position when it passes the level", async () => {
  const s = await start();
  try {
    const from = s.last("SBIN");
    s.sim.fail({ method: "POST", path: /^\/orders\//, times: 3, status: 400, message: "RMS: blocked", type: "OrderException" });
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    await s.look();
    assert.equal(s.stops("SBIN").length, 0);
    const level = s.rg.state().positions.find((/** @type {{ symbol: string }} */ p) => p.symbol === "SBIN").stop;
    s.sim.price("NSE", "SBIN", Math.round((level - from * 0.002) * 20) / 20);
    for (let i = 0; i < 8 && s.qty("SBIN"); i += 1) await s.look(5000);
    assert.equal(s.qty("SBIN"), 0);
    assert.equal(s.live("SBIN").length, 0);
  } finally {
    await s.close();
  }
});

test("a position found late, its price already past the stop it would have begun with, is not closed at sight", async () => {
  const s = await start({ trail: false });
  try {
    const from = s.last("SBIN");
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    s.sim.price("NSE", "SBIN", Math.round(from * 0.95 * 20) / 20);
    s.clock.t += 5000;
    await s.mode("trail");
    await s.look();
    await s.look();
    assert.equal(s.qty("SBIN"), 10);
    assert.ok(s.stops("SBIN")[0].trigger_price < from * 0.95);
  } finally {
    await s.close();
  }
});

test("with the Trading switch OFF nothing is sent, and it is said; only the owner switches it on", async () => {
  const s = await start({ on: false });
  try {
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    await s.look();
    await s.look();
    assert.equal(s.live("SBIN").length, 0);
    assert.equal(s.rg.alerts.filter((/** @type {{ title: string }} */ a) => /switch is OFF/.test(a.title)).length, 1, "said once");
    await s.switchOn();
    await s.look();
    assert.equal(s.stops("SBIN").length, 1);
    await s.mode("off");
    await assert.rejects(() => s.rg.setMode("trail", { owner: false }, "second@example.com"), /Only the owner/);
  } finally {
    await s.close();
  }
});

test("once: what ran in Paper, or stood Off from before the ask, becomes trailing stops; an Off chosen afterwards stays, also over a restart", async () => {
  for (const before of ["paper", "off"]) {
    const s = await start({ trail: false });
    try {
      if (before === "off") await s.mode("off");
      // as the file stood from the first version, which had left Off alone
      s.rg._settings = { ...s.rg.settings(), asked: "2027-01-01" };
      assert.equal(s.rg.trailAsAsked().mode, "trail");
      const again = () => {
        s.rg._settings = null; // what a restart does: read from the file
        return s.rg.trailAsAsked().mode;
      };
      assert.equal(again(), "trail");
      for (const own of ["off", "paper"]) {
        await s.mode(own);
        assert.equal(again(), own, "the owner's own choice since then");
      }
    } finally {
      await s.close();
    }
  }
});

test("switched Off with the Trading switch ON: a position with no stop is said at once, and once; the health page names it", async () => {
  const s = await start({ trail: false });
  try {
    await s.mode("off");
    const said = () => s.rg.state().alerts.filter((/** @type {{ title: string }} */ a) => /trailing stops are switched OFF/.test(a.title)).length;
    s.sim.manual({ symbol: "INFY", side: "BUY", quantity: 10 });
    s.sim.manual({ symbol: "INFY", side: "SELL", quantity: 10, type: "SL-M", trigger: Math.round(s.last("INFY") * 0.98) });
    await s.look(11000);
    assert.equal(said(), 0, "it has a stop of the owner's own");
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    for (let i = 0; i < 3; i += 1) await s.look(11000);
    assert.equal(said(), 1);
    assert.equal(s.stops("SBIN").length, 0, "Off sends nothing");
    const row = async () => (await s.request("GET", "/api/admin/health", { cookie: s.admin })).json.checks.find((/** @type {{ id: string }} */ c) => c.id === "guardian");
    assert.equal((await row()).status, "warn");
    await s.mode("trail");
    await s.look();
    assert.equal(s.stops("SBIN").length, 1, "switched on: the open position gets its stop");
    assert.equal((await row()).status, "ok");
  } finally {
    await s.close();
  }
});

// "even for Market orders, Limit Orders also if order get executed successfully, it must be placed a Trailing Stop Loss. This is only for
// fresh order, not like if I am closing my existing positions or offloading some of them"
for (const [side, dir] of /** @type {[string, number][]} */ ([["BUY", 1], ["SELL", -1]])) {
  test(`every kind of fresh ${side} gets one trailing stop when it fills, from Kite and from the ticket; nothing before it fills`, async () => {
    const s = await start();
    const out = dir > 0 ? "SELL" : "BUY";
    const at = (/** @type {number} */ px) => Math.round(px * 20) / 20;
    try {
      s.trading.setShield({ enabled: false }, "test"); // it pauses after a run of trades; this is about the stops
      for (const where of ["Kite", "ticket"]) {
        for (const type of ["MARKET", "LIMIT", "SL-M", "SL"]) {
          const symbol = "SBIN";
          const from = s.last(symbol);
          const pull = type === "LIMIT" ? at(from * (1 - dir * 0.004)) : at(from * (1 + dir * 0.004)); // where the price has to go
          const order = { symbol, side, quantity: 40, type, ...(type === "LIMIT" ? { price: pull } : type === "SL-M" ? { trigger: pull } : type === "SL" ? { trigger: pull, price: at(pull * (1 + dir * 0.002)) } : {}) };
          const name = `${where} ${side} ${type}`;
          if (where === "Kite") s.sim.manual(order);
          else {
            const r = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: { confirm: true, clientRef: ref(), exchange: "NSE", product: "MIS", validity: "DAY", refPrice: from, ...order } });
            assert.equal(r.status, 200, `${name}: ${JSON.stringify(r.json)}`);
          }
          if (type !== "MARKET") {
            await s.look();
            assert.equal(s.qty(symbol), 0, `${name}: waits`);
            assert.equal(s.live(symbol).length, 1, `${name}: nothing beside it before it fills`);
            await s.price(symbol, pull);
          }
          await s.look();
          assert.equal(Math.abs(s.qty(symbol)), 40, `${name}: filled`);
          const [stop, more] = s.stops(symbol);
          assert.ok(stop && !more, `${name}: one stop`);
          assert.equal(stop.transaction_type, out);
          assert.equal(stop.quantity, 40);
          assert.ok((pull - stop.trigger_price) * dir > 0 || type === "MARKET", `${name}: behind the price`);
          // some of it sold: no new stop for the sale, the one there is cut to what is left
          s.sim.manual({ symbol, side: out, quantity: 15 });
          for (let i = 0; i < 3; i += 1) await s.look();
          assert.deepEqual(s.stops(symbol).map((/** @type {{ quantity: number, transaction_type: string }} */ o) => [o.transaction_type, o.quantity]), [[out, 25]], `${name}: after selling some`);
          // closed: nothing is left and nothing new comes
          s.sim.manual({ symbol, side: out, quantity: 25 });
          for (let i = 0; i < 3; i += 1) await s.look();
          await s.tidy();
          assert.equal(s.qty(symbol), 0);
          assert.equal(s.live(symbol).length, 0, `${name}: nothing after the close`);
          await s.price(symbol, from);
        }
      }
    } finally {
      await s.close();
    }
  });
}

/* ------------------------------------------------------------- what is left of a closed trade */

test("closed in Kite: its target, its stop and an order to add, all placed in Kite, are cancelled; other stocks and a new trade are not touched", async () => {
  const s = await start({ trail: false });
  try {
    const from = s.last("SBIN");
    const wait = (/** @type {object} */ o) => s.sim.manual({ quantity: 10, type: "LIMIT", ...o });
    wait({ symbol: "INFY", side: "BUY", price: Math.round(s.last("INFY") * 0.97) }); // a lone order: no trade there
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    wait({ symbol: "SBIN", side: "SELL", price: Math.round(from * 1.03) });
    s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 10, type: "SL-M", trigger: Math.round(from * 0.97) });
    wait({ symbol: "SBIN", side: "BUY", price: Math.round(from * 0.96) });
    await s.tidy();
    assert.equal(s.live("SBIN").length, 3, "while it is open nothing is touched");
    s.clock.t += 5000;
    s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 10 });
    const done = await s.tidy();
    assert.equal(done.cancelled.length, 3, JSON.stringify(done));
    assert.equal(s.live("SBIN").length, 0);
    assert.equal(s.live("INFY").length, 1);
    // afterwards: a new trade's order waits in the same stock
    s.clock.t += 5000;
    wait({ symbol: "SBIN", side: "BUY", price: Math.round(from * 0.98) });
    await s.tidy();
    assert.equal(s.live("SBIN").length, 1, "placed after the close: a new trade");
  } finally {
    await s.close();
  }
});

test("its switch OFF, or Trading OFF by hand: nothing is cancelled", async () => {
  const s = await start({ trail: false });
  try {
    const from = s.last("SBIN");
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 10, type: "LIMIT", price: Math.round(from * 1.03) });
    const put = (/** @type {string} */ path, /** @type {boolean} */ on) => s.request("PUT", `/api/admin/trading/${path}`, { cookie: s.admin, body: { on } });
    assert.equal((await put("cancel-on-close", false)).json.cancelOnClose, false);
    await s.tidy();
    s.clock.t += 5000;
    s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 10 });
    await s.tidy();
    assert.equal(s.live("SBIN").length, 1);
    await put("cancel-on-close", true);
    await put("switch", false);
    await s.tidy();
    assert.equal(s.live("SBIN").length, 1);
    await put("switch", true);
    await s.tidy();
    assert.equal(s.live("SBIN").length, 0);
  } finally {
    await s.close();
  }
});

test("turned over from long to short in one fill: the old stop, which would now add, goes; the new position's own orders stay", async () => {
  const s = await start({ trail: false });
  try {
    const from = s.last("SBIN");
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 10, type: "SL-M", trigger: Math.round(from * 0.97) });
    await s.tidy();
    s.clock.t += 5000;
    s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 30 });
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20, type: "SL-M", trigger: Math.round(from * 1.02) });
    await s.tidy();
    const rest = s.live("SBIN");
    assert.equal(rest.length, 1);
    assert.equal(rest[0].transaction_type, "BUY");
  } finally {
    await s.close();
  }
});

test("Chat Trade's entry with its own stop, under trailing stops: one stop, chat's", async () => {
  const s = await start();
  try {
    const from = s.last("SBIN");
    const stop = Math.round(from * 0.99 * 20) / 20;
    const r = await s.say("buy 10 sbin", { calls: [placeCall({ side: "BUY", quantity_value: 10, stop_loss_trigger: stop })] });
    const card = r.json.reply.cards[0];
    assert.ok(card, JSON.stringify(r.json).slice(0, 500));
    await s.confirm(card.id, true);
    for (let i = 0; i < 5; i += 1) await s.look();
    assert.equal(s.qty("SBIN"), 10);
    assert.equal(s.stops("SBIN").length, 1);
  } finally {
    await s.close();
  }
});

// The owner, 1 Jan 2027: "if owner cancels any Trailing Stop Loss Order manually from any place either from DrishtiAI or Kite app, it must be
// reflected both the places and dont put any further Trailing Stop Loss order again as this is understood that this has been done for a purpose"
for (const where of ["Kite", "DrishtiAI"]) {
  test(`a trailing stop the owner cancels in ${where} is not placed again for that position, nor is it closed at that level; the next position is trailed`, async () => {
    const s = await start();
    try {
      const from = s.last("SBIN");
      s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
      await s.look();
      const [stop] = s.stops("SBIN");
      assert.ok(stop);
      if (where === "Kite") s.sim.cancelInKite(stop.order_id);
      else assert.equal((await s.request("DELETE", `/api/admin/trading/orders/regular/${stop.order_id}`, { cookie: s.admin, body: { clientRef: ref() } })).status, 200);
      for (let i = 0; i < 4; i += 1) await s.look();
      assert.equal(s.stops("SBIN").length, 0, "no second stop");
      const p = s.rg.state().positions.find((/** @type {{ symbol: string }} */ x) => x.symbol === "SBIN");
      assert.ok(p.waived);
      assert.equal(s.rg.waived("NSE:SBIN:MIS"), true);
      assert.ok(s.rg.state().alerts.some((/** @type {{ title: string }} */ a) => /you cancelled its stop/.test(a.title)));
      // the price goes through where the stop stood, and more shares are bought: still nothing is sent
      await s.price("SBIN", stop.trigger_price * 0.99);
      await s.look(15000);
      assert.equal(s.qty("SBIN"), 100, "not closed by the engine");
      await s.price("SBIN", from);
      s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
      await s.look();
      // a stop of their own placed afterwards stands where they put it
      s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 120, type: "SL-M", trigger: Math.round(from * 0.97 * 20) / 20 });
      for (const up of [1.01, 1.02, 1.03]) await s.price("SBIN", from * up, 15000);
      assert.deepEqual(s.stops("SBIN").map((/** @type {{ trigger_price: number }} */ o) => o.trigger_price), [Math.round(from * 0.97 * 20) / 20]);
      // closed, and bought again: a new position, trailed like any other
      s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 120 });
      await s.look();
      await s.tidy();
      await s.look();
      assert.equal(s.live("SBIN").length, 0);
      s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 30 });
      await s.look();
      await s.look();
      assert.deepEqual(s.stops("SBIN").map((/** @type {{ quantity: number }} */ o) => o.quantity), [30]);
    } finally {
      await s.close();
    }
  });
}

test("a short, and the owner's own stop that was being trailed: cancelled, none follows; asked for again, it is trailed again, and a second cancel counts again", async () => {
  const s = await start();
  try {
    const from = s.last("INFY");
    s.sim.manual({ symbol: "INFY", side: "SELL", quantity: 50 });
    const own = s.sim.manual({ symbol: "INFY", side: "BUY", quantity: 50, type: "SL-M", trigger: Math.round(from * 1.01 * 20) / 20 });
    await s.look();
    assert.equal(s.stops("INFY").length, 1);
    s.sim.cancelInKite(own);
    for (let i = 0; i < 3; i += 1) await s.look();
    assert.equal(s.stops("INFY").length, 0);
    const again = () => s.request("POST", `${RG}/trail-again`, { cookie: s.admin, body: { key: "NSE:INFY:MIS" } });
    assert.equal((await again()).status, 200);
    await s.look();
    const [stop] = s.stops("INFY");
    assert.ok(stop, "trailed again");
    assert.equal((await again()).status, 409, "it is trailed already");
    s.sim.cancelInKite(stop.order_id);
    for (let i = 0; i < 3; i += 1) await s.look();
    assert.equal(s.stops("INFY").length, 0);
  } finally {
    await s.close();
  }
});

test("what is not the owner's cancel: an exit that withdraws the stop and is refused, and a cancel Zerodha gives its own reason for; the stop is placed again", async () => {
  const s = await start();
  try {
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
    await s.look();
    let [stop] = s.stops("SBIN");
    await s.trading.cancel("regular", stop.order_id, { clientRef: ref() }, "Risk Guardian");
    assert.equal(s.trading.cancelledHere(stop.order_id), true);
    await s.look();
    await s.look();
    [stop] = s.stops("SBIN");
    assert.ok(stop, "withdrawn by DrishtiAI itself: placed again");
    s.sim.cancelInKite(stop.order_id, "Order cancelled by the exchange");
    await s.look();
    await s.look();
    assert.equal(s.stops("SBIN").length, 1);
    assert.equal(s.rg.waived("NSE:SBIN:MIS"), false);
  } finally {
    await s.close();
  }
});

test("the owner's word about a position outlives a restart of the server", async () => {
  const s = await start();
  try {
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
    await s.look();
    s.sim.cancelInKite(s.stops("SBIN")[0].order_id);
    await s.look();
    // what a start does: nothing in memory, the saved state read back; ten shares were added meanwhile
    s.rg._persist(s.clock.t, true);
    s.rg.trackers.clear();
    s.rg._recovered = false;
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    for (let i = 0; i < 3; i += 1) await s.look();
    assert.equal(s.stops("SBIN").length, 0);
    assert.equal(s.rg.waived("NSE:SBIN:MIS"), true);
  } finally {
    await s.close();
  }
});

/* ── 1 Jan 2027, a second look at the day's own work: each of these went wrong before ─────────────────────────────────────────────── */
/** From now on the exchange rejects what `when` names, a moment after Zerodha has accepted it. */
const rejects = (/** @type {any} */ s, /** @type {(form: any) => boolean} */ when, message = "RMS: blocked", status = "REJECTED") => {
  const place = s.sim._place.bind(s.sim);
  const x = { sent: 0, on: true };
  s.sim._place = (/** @type {any} */ v, /** @type {any} */ f, /** @type {any} */ more) => {
    if (!x.on || !when(f)) return place(v, f, more);
    x.sent += 1;
    const fills = s.sim._try;
    s.sim._try = () => {}; // rejected before anything of it can fill
    const r = place(v, f, more);
    s.sim._try = fills;
    const o = s.sim.order(r.id);
    Object.assign(o, { status, status_message: message, pending_quantity: 0 });
    s.sim._emit(o);
    return r;
  };
  return x;
};
const said = (/** @type {any} */ s, /** @type {RegExp} */ re) => s.rg.alerts.filter((/** @type {any} */ a) => re.test(a.title));

test("a stop accepted and then rejected is a refusal: said with its reason, tried with growing gaps, not shown as standing", async () => {
  const s = await start();
  try {
    const x = rejects(s, (f) => f.order_type === "SL-M");
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    for (let i = 0; i < 100; i += 1) await s.look(700);
    assert.ok(x.sent >= 8 && x.sent <= 25, `${x.sent} tries in 70 seconds (it was 100)`);
    assert.match(said(s, /the stop was REJECTED/)[0].text, /^RMS: blocked\. No stop rests/);
    assert.equal(s.rg.trackers.get("NSE:SBIN:MIS").cover.covered, 0);
    x.on = false;
    for (let i = 0; i < 10 && !s.stops("SBIN").length; i += 1) await s.look(5000);
    assert.equal(s.stops("SBIN").length, 1, "the first accepted one rests");
  } finally {
    await s.close();
  }
});

test("an exit accepted and then rejected: the owner is told it is still open, and \"closed\" only when it is", async () => {
  const s = await start();
  try {
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    await s.look();
    const x = rejects(s, (f) => f.transaction_type === "SELL" && f.order_type !== "SL-M", "Margin check failed");
    rejects(s, (f) => f.order_type === "SL-M");
    s.sim.cancelInKite(s.stops("SBIN")[0].order_id, "cancelled by the exchange");
    s.sim.price("NSE", "SBIN", 780);
    for (let i = 0; i < 30; i += 1) await s.look(700);
    assert.equal(s.qty("SBIN"), 10);
    assert.ok(x.sent >= 4 && x.sent <= 10, `${x.sent} exits in 21 seconds (it was 30)`);
    assert.match(said(s, /exit was REJECTED, still open/)[0].text, /^Margin check failed\./);
    assert.equal(said(s, /an exit was sent/).length, 1);
    assert.equal(said(s, /closed by the engine/).length, 0);
    x.on = false;
    for (let i = 0; i < 6 && s.qty("SBIN"); i += 1) await s.look(5000);
    await s.look();
    assert.equal(s.qty("SBIN"), 0, "a later exit is still tried");
    assert.equal(said(s, /closed by the engine/).length, 1);
  } finally {
    await s.close();
  }
});

test("at a locked circuit an exit that waits at the limit keeps its place in the queue: the circuit guard's, and the owner's own", async () => {
  for (const own of [false, true]) {
    const s = await start();
    try {
      s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
      await s.look();
      s.sim.locked.add("NSE:SBIN");
      if (own) s.sim.cancelInKite(s.stops("SBIN")[0].order_id, "cancelled by the exchange");
      s.sim.price("NSE", "SBIN", 720);
      if (own) s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 10, type: "LIMIT", price: 720 });
      for (let i = 0; i < 14; i += 1) {
        if (!own) await /** @type {any} */ (s.ct).circuit.look();
        await s.look();
      }
      const exits = s.sim.orders.filter((/** @type {any} */ o) => o.transaction_type === "SELL" && Number(o.price) === 720);
      assert.deepEqual(exits.map((/** @type {any} */ o) => o.status), ["OPEN"], own ? "the owner's" : "the circuit guard's");
    } finally {
      await s.close();
    }
  }
});

test("shares added beyond the limit of one order get their stop too: an order that only closes may be as large as the position", async () => {
  const s = await start({ funds: 50000000 });
  try {
    s.sim.manual({ symbol: "TATASTEEL", side: "BUY", quantity: 3000 });
    await s.look();
    s.sim.manual({ symbol: "TATASTEEL", side: "BUY", quantity: 3000 });
    await s.look();
    await s.look();
    assert.deepEqual(s.stops("TATASTEEL").map((/** @type {any} */ o) => o.quantity), [6000]);
    await assert.rejects(s.made.trading.modify("regular", s.stops("TATASTEEL")[0].order_id, { confirm: true, clientRef: "too-large-1", quantity: 6001 }, "x"), /your limit of 5000/, "one more than is held is still refused");
  } finally {
    await s.close();
  }
});

test("the stop the owner cancelled stays cancelled over a change of mode; the next position is trailed", async () => {
  const s = await start();
  try {
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    await s.look();
    s.sim.cancelInKite(s.stops("SBIN")[0].order_id);
    await s.look();
    await s.mode("off");
    await s.mode("trail");
    for (let i = 0; i < 3; i += 1) await s.look();
    assert.equal(s.stops("SBIN").length, 0);
    assert.equal(s.rg.waived("NSE:SBIN:MIS"), true);
    await s.mode("off");
    s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 10 }); // closed, and bought again, while it was off
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    await s.mode("trail");
    for (let i = 0; i < 3; i += 1) await s.look();
    assert.equal(s.stops("SBIN").length, 1, "another trade");
  } finally {
    await s.close();
  }
});

test("after the schedule's OFF a position that closes raises no false alarm about the stop the clean-up is about to cancel", async () => {
  const s = await start();
  try {
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    await s.look();
    s.made.trading.setSwitch(false, "the automatic schedule");
    await s.look();
    s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 10 });
    await s.look();
    await s.tidy();
    for (let i = 0; i < 6; i += 1) await s.look();
    assert.equal(s.live("SBIN").length, 0);
    assert.equal(said(s, /still resting/).length, 0);
  } finally {
    await s.close();
  }
});

/** The clean-up of a closed trade on a book made up by hand. */
const cleanUp = async (/** @type {any[]} */ book, /** @type {any} */ over = {}) => {
  /** @type {string[]} */ const cancelled = [];
  const waits = (/** @type {any} */ o) => o.status === "OPEN" || o.status === "TRIGGER PENDING";
  const desk = /** @type {any} */ ({ log: { warn: assert.fail }, mayTidy: () => true, orders: async () => book, waits, picture: async () => ({ adjusted: 0, book, live: book.filter(waits) }), inTurn: (/** @type {any} */ _k, /** @type {any} */ fn) => fn(), cancel: async (/** @type {any} */ o) => cancelled.push(o.id), notice() {}, ms: Date.parse, ...over });
  desk.cancelled = cancelled;
  await new ClosedTrade(desk).look();
  return cancelled;
};
const row = (/** @type {any} */ o) => ({ exchange: "NSE", symbol: "SBIN", product: "MIS", side: "BUY", type: "LIMIT", quantity: 10, filled: 0, pending: 0, ...o });

test("an order of the next trade is not withdrawn because the rest of the old entry was cancelled after it", async () => {
  const at = (/** @type {string} */ t) => `2027-01-04T10:${t}+05:30`;
  const book = [
    row({ id: "1", status: "CANCELLED", filled: 5, placedAt: at("00:00"), exchangeAt: at("05:04") }), // filled in part at 10:01, its rest cancelled at 10:05:04
    row({ id: "2", status: "COMPLETE", side: "SELL", type: "MARKET", filled: 5, placedAt: at("05:00"), exchangeAt: at("05:01") }),
    row({ id: "3", status: "OPEN", quantity: 7, pending: 7, placedAt: at("05:03"), exchangeAt: at("05:03") }),
  ];
  assert.deepEqual(await cleanUp(book), []);
  book[2].placedAt = at("04:00"); // and one that waited while the trade was open goes
  assert.deepEqual(await cleanUp(book), ["3"]);
});

test("Trading switched OFF by hand in the middle of the clean-up: nothing more is sent", async () => {
  const at = "2027-01-04T10:00:00+05:30";
  const book = [row({ id: "0", status: "COMPLETE", filled: 10, placedAt: at, exchangeAt: "2027-01-04T10:30:00+05:30" }), ...["1", "2", "3"].map((id) => row({ id, status: "TRIGGER PENDING", side: "SELL", type: "SL-M", pending: 10, placedAt: at }))];
  let left = 2; // asked once for the look, once before the first cancel
  assert.deepEqual(await cleanUp(book, { mayTidy: () => (left -= 1) >= 0 }), ["1"]);
});

/* ── the same day, a third look ───────────────────────────────────────────────────────────────────────────────────────────────────── */
test("rejected for a quarter of an hour, or cancelled by the exchange each time: counted once each, and a stop rests as soon as one is taken", async () => {
  for (const status of ["REJECTED", "CANCELLED"]) {
    const s = await start();
    try {
      const x = rejects(s, (f) => f.order_type === "SL-M", "17070: out of the range", status);
      s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
      for (let i = 0; i < 280; i += 1) await s.look(3000);
      assert.ok(x.sent > 50 && x.sent < 80, `${x.sent} tries in 14 minutes`);
      assert.match(said(s, new RegExp(`the stop was ${status}`))[0].text, /^17070/);
      assert.equal(s.rg.trackers.get("NSE:SBIN:MIS").mem.failures, x.sent);
      x.on = false;
      for (let i = 0; i < 7; i += 1) await s.look(3000);
      assert.equal(s.stops("SBIN").length, 1);
    } finally {
      await s.close();
    }
  }
});

test("a stop seen on its way to the exchange and rejected after that does not set the tries back", async () => {
  const s = await start();
  try {
    const place = s.sim._place.bind(s.sim);
    /** @type {any} */ let onWay = null;
    let sent = 0;
    s.sim._place = (/** @type {any} */ v, /** @type {any} */ f, /** @type {any} */ more) => {
      const r = place(v, f, more);
      if (f.order_type === "SL-M") {
        sent += 1;
        onWay = s.sim.order(r.id);
        onWay.status = "VALIDATION PENDING";
      }
      return r;
    };
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    for (let i = 0; i < 60; i += 1) {
      const was = onWay;
      await s.look(700);
      if (was && was === onWay && was.status === "VALIDATION PENDING") Object.assign(was, { status: "REJECTED", status_message: "RMS: blocked", pending_quantity: 0 });
    }
    assert.ok(sent >= 4 && sent <= 20, `${sent} stops in 42 seconds (it was 41)`);
  } finally {
    await s.close();
  }
});

test("at a locked circuit a limit for a part of the position keeps its place, and the rest gets its exit", async () => {
  const s = await start();
  try {
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    await s.look();
    s.sim.locked.add("NSE:SBIN");
    s.sim.cancelInKite(s.stops("SBIN")[0].order_id, "cancelled by the exchange");
    s.sim.price("NSE", "SBIN", 720);
    const own = s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 4, type: "LIMIT", price: 720 });
    for (let i = 0; i < 20; i += 1) await s.look(2000);
    const live = s.live("SBIN");
    assert.deepEqual(live.map((/** @type {any} */ o) => o.quantity).sort(), [4, 6]);
    assert.ok(own);
    assert.equal(live.reduce((/** @type {number} */ n, /** @type {any} */ o) => n + o.pending_quantity, 0), 10, "never more than is held");
  } finally {
    await s.close();
  }
});

test("a second exit, long after the first was rejected, is told with its own reason", async () => {
  const s = await start();
  try {
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    await s.look();
    const stops = rejects(s, (f) => f.order_type === "SL-M");
    const exits = rejects(s, (f) => f.transaction_type === "SELL" && f.order_type !== "SL-M");
    s.sim.cancelInKite(s.stops("SBIN")[0].order_id, "cancelled by the exchange");
    await s.price("SBIN", 780);
    await s.price("SBIN", 805);
    [stops.on, exits.on] = [false, false];
    for (let i = 0; i < 8; i += 1) await s.look(5000);
    assert.equal(s.stops("SBIN").length, 1);
    stops.on = true;
    s.clock.t += 30 * 60000;
    s.sim.cancelInKite(s.stops("SBIN")[0].order_id, "cancelled by the exchange");
    for (let i = 0; i < 4 && s.qty("SBIN"); i += 1) await s.price("SBIN", 750);
    await s.look();
    assert.equal(s.qty("SBIN"), 0);
    assert.match(said(s, /an exit was sent/).pop().text, /₹750/);
    assert.match(said(s, /closed by the engine/).pop().text, /₹750/);
  } finally {
    await s.close();
  }
});

test("Live: a cut to the risk limit that is rejected a moment later is tried again", async () => {
  const s = await start({ trail: false, funds: 200000 });
  try {
    const x = rejects(s, (f) => f.transaction_type === "SELL" && f.order_type === "MARKET");
    const r = await s.request("PUT", `${RG}/mode`, { cookie: s.admin, body: { mode: "live", confirm: "GO LIVE" } });
    assert.equal(r.status, 200, JSON.stringify(r.body || r.json || ""));
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 400 });
    for (let i = 0; i < 5; i += 1) await s.look();
    assert.equal(s.qty("SBIN"), 400);
    assert.equal(said(s, /the reduction was REJECTED/).length, 1);
    x.on = false;
    for (let i = 0; i < 20; i += 1) await s.look();
    assert.ok(s.qty("SBIN") < 400);
  } finally {
    await s.close();
  }
});

test("the chat's kill switch: an exit the exchange cancels is not told as closed, and the stop withdrawn for it is back", async () => {
  const s = await start({ trail: false });
  try {
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 10, type: "SL-M", trigger: 790 });
    rejects(s, (f) => f.transaction_type === "SELL" && f.order_type === "MARKET", "out of the range", "CANCELLED");
    const r = await s.ct.kill("x", { confirm: "KILL" });
    assert.match(r.text, /0 positions closed on Zerodha[\s\S]*cancelled the exit/);
    assert.equal(s.qty("SBIN"), 10);
    assert.equal(s.stops("SBIN").length, 1);
  } finally {
    await s.close();
  }
});

test("a stop the exchange takes away is back at the very look that sees it gone", async () => {
  const s = await start();
  try {
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    for (let i = 0; i < 4; i += 1) await s.look();
    const [stop] = s.stops("SBIN");
    Object.assign(s.sim.order(stop.order_id || stop.id), { status: "CANCELLED", status_message: "17070: cancelled by the exchange", pending_quantity: 0, cancelled_quantity: 10 });
    await s.look();
    assert.equal(s.stops("SBIN").length, 1);
  } finally {
    await s.close();
  }
});

test("Live: a partial booking that is refused, at once or a moment later, is tried again until it has gone", async () => {
  for (const late of [true, false]) {
    const s = await start({ trail: false, funds: 5e7 });
    try {
      await s.request("PUT", `${RG}/mode`, { cookie: s.admin, body: { mode: "live", confirm: "GO LIVE" } });
      s.rg.setSettings({ trail: { bookAt: 1 }, engine: { oversize: "alert" } }, "x");
      s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 60 });
      for (let i = 0; i < 4; i += 1) await s.look();
      const x = late ? rejects(s, (f) => f.transaction_type === "SELL" && f.order_type === "MARKET") : null;
      if (!late) s.sim.fail({ method: "POST", path: /^\/orders\/regular/, times: 1, status: 400, message: "RMS: blocked", type: "OrderException" });
      s.rg.trackers.get("NSE:SBIN:MIS").bookDue = { qty: 30 };
      if (x) {
        for (let i = 0; i < 3; i += 1) await s.look();
        assert.equal(s.qty("SBIN"), 60, "refused");
        x.on = false;
      }
      for (let i = 0; i < 20; i += 1) await s.look();
      assert.equal(s.qty("SBIN"), 30, late ? "rejected late" : "refused at the call");
    } finally {
      await s.close();
    }
  }
});

test("Live: finding the size Zerodha takes in one order is no failed stop, and closes nothing", async () => {
  const s = await start({ trail: false, funds: 5e7 });
  try {
    await s.request("PUT", `${RG}/mode`, { cookie: s.admin, body: { mode: "live", confirm: "GO LIVE" } });
    s.rg.setSettings({ engine: { oversize: "alert" } }, "x");
    s.sim.freeze.set("NSE:SBIN", 12);
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 80 });
    for (let i = 0; i < 20; i += 1) await s.look();
    assert.equal(s.qty("SBIN"), 80);
    assert.equal(
      s.stops("SBIN").reduce((/** @type {number} */ n, /** @type {any} */ o) => n + o.quantity, 0),
      80
    );
  } finally {
    await s.close();
  }
});
