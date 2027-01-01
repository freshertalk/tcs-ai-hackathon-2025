"use strict";
// 1 Jan 2027: whatever goes wrong with an exit, a position that is still open keeps a stop at Zerodha (docs/architecture/69). Each of these
// left shares with nothing resting, or a stop that no longer followed. The whole app on the MOCK Kite server: no network, no real order.

const test = require("node:test");
const assert = require("node:assert/strict");

const { boot, T0 } = require("./chattrade-helpers");
const S = require("../riskguardian/synthetic");

const OPEN = Date.parse("2026-12-07T03:45:00Z"); // 9:15 AM IST
const RG = "/api/admin/trading/risk-guardian";
const settle = async (n = 12) => {
  for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r));
};
const calmBars = (/** @type {number} */ price) => {
  const n = Math.floor((T0 - OPEN) / 60000);
  return S.fromCloses(Array.from({ length: n }, (_, i) => Math.round(price * (1 + 0.0012 * Math.sin(i / 3)) * 20) / 20), { minutes: 1, start: OPEN, wiggle: price * 0.0004 });
};
const REFUSED = { method: "POST", path: /orders/, times: 1, status: 400, type: "OrderException", message: "RMS: refused" };

async function start(mode = "trail") {
  const s = await boot({});
  for (const [, it] of s.sim.inst) s.sim.history("NSE", it.symbol, calmBars(it.last));
  s.rg = s.made.riskGuardian;
  s.trading = s.made.trading;
  await s.switchOn();
  assert.equal((await s.request("PUT", `${RG}/mode`, { cookie: s.admin, body: { mode, ...(mode === "live" ? { confirm: "GO LIVE" } : {}) } })).status, 200);
  s.look = async (ms = 3000) => {
    s.clock.t += ms;
    await s.rg.tick();
    await settle();
  };
  s.price = async (/** @type {string} */ symbol, /** @type {number} */ px, ms = 3000) => {
    s.sim.price("NSE", symbol, Math.round(px * 20) / 20);
    await s.look(ms);
  };
  s.stops = (/** @type {string} */ symbol) => s.sim.live(symbol).filter((/** @type {{ status: string }} */ o) => o.status === "TRIGGER PENDING");
  s.qty = (/** @type {string} */ symbol) => (s.sim.position(symbol) ? s.sim.position(symbol).quantity : 0);
  s.last = (/** @type {string} */ symbol) => s.sim.inst.get(`NSE:${symbol}`).last;
  return s;
}
const around = (/** @type {string} */ mode, /** @type {(s: any) => Promise<void>} */ fn) => async () => {
  const s = await start(mode);
  try {
    await fn(s);
  } finally {
    await s.close();
  }
};

for (const kill of [false, true])
  test(
    `${kill ? "the chat kill switch" : "the square-off"}: an exit Zerodha keeps refusing leaves the chat's own stop standing`,
    around("off", async (s) => {
      s.ct._flatWaits = [0, 0];
      s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
      s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 100, type: "SL-M", trigger: Math.round(s.last("SBIN") * 0.985 * 20) / 20 });
      s.sim.live("SBIN")[0].tag = "CT0A1B2C3D";
      const exit = s.trading.exit.bind(s.trading);
      s.trading.exit = (/** @type {any[]} */ ...a) => {
        s.sim.fail(REFUSED);
        return exit(...a);
      };
      await s.ct._flattenLive("x", { guardianToo: kill, unmanagedGuardian: !kill, why: "test", due: kill ? null : () => true });
      assert.equal(s.qty("SBIN"), 100);
      assert.equal(s.stops("SBIN").length, 1);
      assert.equal(s.stops("SBIN")[0].quantity, 100);
    })
  );

test(
  "the square-off: positions that can not be read cost no position its stop; a waiting chat entry still goes",
  around("off", async (s) => {
    s.ct._flatWaits = [0];
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
    s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 100, type: "SL-M", trigger: Math.round(s.last("SBIN") * 0.985 * 20) / 20 });
    s.sim.live("SBIN")[0].tag = "CT0A1B2C3D";
    s.sim.manual({ symbol: "INFY", side: "BUY", quantity: 10, type: "LIMIT", price: Math.round(s.last("INFY") * 0.97 * 20) / 20 });
    s.sim.live("INFY")[0].tag = "CT0A1B2C3E";
    s.trading.positions = () => Promise.reject(new Error("unreadable"));
    await s.ct._flattenLive("x", { guardianToo: false, unmanagedGuardian: true, why: "test", due: () => true });
    assert.equal(s.stops("SBIN").length, 1);
    assert.equal(s.sim.live("INFY").length, 0);
  })
);

for (const { symbol, side } of [{ symbol: "SBIN", side: "BUY" }, { symbol: "INFY", side: "SELL" }])
  test(
    `the Guardian's Kill Switch, ${side === "BUY" ? "long" : "short"}: refused, the stop that was put back stays; taken, nothing is left`,
    around("live", async (s) => {
      s.rg._settle = async () => {};
      s.sim.manual({ symbol, side, quantity: 50 });
      await s.look();
      await s.look();
      s.sim.fail(REFUSED);
      await s.rg.kill("x");
      assert.equal(Math.abs(s.qty(symbol)), 50);
      assert.equal(s.stops(symbol).length, 1);
      await s.rg.kill("x");
      assert.equal(s.qty(symbol), 0);
      assert.equal(s.sim.live(symbol).length, 0);
    })
  );

for (const { symbol, side, dir } of [{ symbol: "SBIN", side: "BUY", dir: 1 }, { symbol: "INFY", side: "SELL", dir: -1 }])
  test(
    `the owner's own stop and target, both for every share (${side === "BUY" ? "long" : "short"}): the stop is trailed, and made no larger`,
    around("trail", async (s) => {
      const p = s.last(symbol);
      const out = side === "BUY" ? "SELL" : "BUY";
      const at = (/** @type {number} */ x) => Math.round(x * 20) / 20;
      s.sim.manual({ symbol, side, quantity: 100 });
      const first = at(p * (1 - dir * 0.015));
      s.sim.manual({ symbol, side: out, quantity: 100, type: "SL-M", trigger: first });
      s.sim.manual({ symbol, side: out, quantity: 100, type: "LIMIT", price: at(p * (1 + dir * 0.06)) });
      await s.look();
      for (const k of [0.01, 0.02, 0.03]) await s.price(symbol, p * (1 + dir * k), 15000);
      const [stop] = s.stops(symbol);
      assert.ok((stop.trigger_price - first) * dir > 0, "it followed the price");
      assert.equal(stop.quantity, 100);
      const sent = s.rg._counts.sent;
      for (let i = 0; i < 20; i += 1) await s.look();
      assert.ok(s.rg._counts.sent - sent <= 1, "looks that send nothing use up none of the day's orders");
      await assert.rejects(s.trading.modify("regular", stop.order_id, { quantity: 150, confirm: true, clientRef: "stays-0000001" }, "x"), /would close more than is open/);
    })
  );

for (const wish of [false, true])
  test(
    `an intraday trail kept in memory over the night is not the next morning's${wish ? ", and nor is the owner's \u201cno stop\u201d" : ""}`,
    around("trail", async (s) => {
      const p = s.last("SBIN");
      s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
      await s.look();
      for (const k of [1.01, 1.02, 1.03]) await s.price("SBIN", p * k, 15000);
      if (wish) {
        s.sim.cancelInKite(s.stops("SBIN")[0].order_id);
        await s.look();
      }
      assert.equal(Boolean(s.rg.trackers.get("NSE:SBIN:MIS").waived), wish);
      s.rg._rollDay(s.clock.t + 24 * 3600000);
      assert.equal(s.rg.trackers.size, 0);
    })
  );

test(
  "the 3:20 square-off: while Zerodha refuses the exit the stop stands again between the tries, and it goes with the exit in the end",
  around("live", async (s) => {
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
    await s.look();
    await s.look();
    const exit = s.trading.exit.bind(s.trading);
    let refuse = true;
    let tries = 0;
    s.trading.exit = (/** @type {any[]} */ ...a) => {
      tries += 1;
      if (refuse) s.sim.fail(REFUSED);
      return exit(...a);
    };
    s.clock.t = Date.parse("2026-12-07T15:20:10+05:30");
    s.sim.price("NSE", "SBIN", s.last("SBIN"));
    for (let i = 0; i < 15; i += 1) {
      await s.look(2000);
      assert.equal(s.stops("SBIN").length, 1, `look ${i}: one stop rests`);
    }
    assert.ok(tries >= 4, `the exit is still tried (${tries})`);
    refuse = false;
    for (let i = 0; i < 6; i += 1) await s.look(2000);
    assert.equal(s.qty("SBIN"), 0);
    assert.equal(s.sim.live("SBIN").length, 0);
  })
);

test(
  "a cancel of DrishtiAI's own whose answer was lost, refused when asked again as already cancelled, is not taken for the owner's wish",
  around("trail", async (s) => {
    s.trading.cancelLooks = [0, 0];
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
    await s.look();
    const id = s.stops("SBIN")[0].order_id;
    s.sim.fail({ method: "DELETE", path: /orders/, times: 1, status: 504, after: true });
    s.sim.fail({ method: "GET", path: /^\/orders$/, times: 2, status: 503 });
    s.sim.fail({ method: "DELETE", path: /orders/, times: 1, status: 400, type: "OrderException", message: "already cancelled" });
    await s.trading.cancel("regular", id, { clientRef: "stays-0000002" }, "risk-guardian");
    assert.equal(s.trading.cancelledHere(id), true);
    for (let i = 0; i < 4; i += 1) await s.look();
    assert.ok(!s.rg.trackers.get("NSE:SBIN:MIS").waived);
    assert.equal(s.stops("SBIN").length, 1);
  })
);

test(
  "three positions through their stops at once: the last one's exit goes in the same look as its stop is withdrawn",
  around("trail", async (s) => {
    const all = ["SBIN", "INFY", "TATASTEEL"];
    for (const x of all) s.sim.manual({ symbol: x, side: x === "INFY" ? "SELL" : "BUY", quantity: 50 });
    await s.look();
    await s.look();
    for (const x of all) s.sim.price("NSE", x, Math.round(s.last(x) * (x === "INFY" ? 1.05 : 0.95) * 20) / 20);
    for (let i = 0; i < 8; i += 1) {
      await s.look(1000);
      for (const x of all) assert.ok(s.qty(x) === 0 || s.sim.live(x).length > 0, `${x}, look ${i}: open with no order`);
    }
    assert.deepEqual(all.map(s.qty), [0, 0, 0]);
  })
);

test(
  "what follows an order's news reads the account afresh, whoever opened the socket",
  around("trail", async (s) => {
    const { withPriority, currentDisplay, currentPriority } = require("../kite-governor");
    /** @type {unknown[]} */ const seen = [];
    s.trading._listeners.add(() => seen.push([currentDisplay(), currentPriority()]));
    withPriority("interactive", () => s.made.market.ticker.emit("text", { type: "order", data: { order_id: "1", status: "OPEN", tradingsymbol: "SBIN", transaction_type: "BUY", quantity: 1, filled_quantity: 0 } }), { display: true });
    assert.deepEqual(seen, [[false, "trade"]]);
  })
);
