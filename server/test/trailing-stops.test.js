"use strict";
// 1 Jan 2027, the owner: "even [when] an order is being placed from KITE App … DrishtiAI will place Trailing stop-loss (TSL) … both short and
// long … once position is closed, instantly all pending orders … will be cancelled" (docs/architecture/69-trailing-stops-and-controls.md).
// The Risk Guardian's "trail" mode and trading/closedtrade.js, over the whole app on the MOCK Kite server: no network, no real order.

const test = require("node:test");
const assert = require("node:assert/strict");

const { boot, placeCall, T0 } = require("./chattrade-helpers");
const S = require("../riskguardian/synthetic");
const V = require("../riskguardian/venue");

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

async function start(/** @type {{ on?: boolean, trail?: boolean }} */ { on = true, trail = true } = {}) {
  const s = await boot();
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
