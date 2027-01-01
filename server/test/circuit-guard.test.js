"use strict";
// 1 Jan 2027, the owner: every open intraday position is watched against the day's circuit limits and closed a little before one is
// reached, when the owner has not closed it. Against the mock Zerodha; no network.

const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, at } = require("./chattrade-helpers");
const { readingOf } = require("../chattrade/circuit");

/** What the pages were told: "level|title|text". */
function told(/** @type {any} */ s) {
  /** @type {string[]} */ const out = [];
  const was = s.made.trading.onNotice;
  s.made.trading.onNotice = (/** @type {any} */ n) => {
    out.push(`${n.level}|${n.title}|${n.text}`);
    return was(n);
  };
  return out;
}
const qty = (/** @type {any} */ s, /** @type {string} */ sym, ex = "NSE") => s.sim.position(sym, "MIS", ex).quantity;
const SBIN = { SBIN: [800, 5], INFY: [1500, 5] }; // the mock's band is 10% either side: SBIN 720 to 880
/** @param {(s: any, said: string[]) => Promise<void>} fn */
async function desk(fn, how = {}) {
  const s = await boot({ stocks: SBIN, clockAt: at("11:00"), ...how });
  try {
    await s.switchOn();
    await fn(s, told(s));
  } finally {
    await s.close();
  }
}
const look = async (/** @type {any} */ s, /** @type {number} */ px, sym = "SBIN", ex = "NSE") => {
  if (px) s.sim.price(ex, sym, px);
  s.clock.t += 3000;
  return s.ct.circuit.look();
};

test("the distance: 1.5% before a limit, less in a narrow band, half of it for a position opened inside, and only the trap side when asked", () => {
  const r = /** @type {any} */ (readingOf({ last: 800, upper: 880, lower: 720, average: 800, quantity: 10, pct: 1.5 }));
  assert.deepEqual([r.hit, r.near, r.up.exit], [null, null, 1.5]);
  assert.ok(Math.abs(r.up.at - 866.995) < 0.01 && Math.abs(r.down.at - 730.964) < 0.01);
  const say = (/** @type {number} */ last, extra = {}) => /** @type {any} */ (readingOf({ last, upper: 880, lower: 720, average: 800, quantity: 10, pct: 1.5, ...extra }));
  assert.deepEqual([say(855).hit, say(855).near, say(867).hit, say(880).hit, say(890).hit], [null, "up", "up", "up", "up"]);
  assert.deepEqual([say(731).hit, say(730.9).hit, say(720).hit], [null, "down", "down"]);
  // a 2% band: 1.5% would close it at once
  const thin = (/** @type {number} */ last) => /** @type {any} */ (readingOf({ last, upper: 102, lower: 98, average: 100, quantity: 10, pct: 1.5 }));
  assert.ok(Math.abs(thin(100).exit - 0.6) < 1e-9);
  assert.deepEqual([thin(100).hit, thin(101).hit, thin(101.5).hit], [null, null, "up"]);
  // bought 1% under the circuit: not closed at once, closed when it is nearer still
  assert.deepEqual([say(872, { average: 872 }).hit, say(874, { average: 872 }).hit], [null, "up"]);
  assert.deepEqual([say(870, { side: "trap" }).hit, say(725, { side: "trap" }).hit, say(870, { side: "trap", quantity: -10 }).hit], [null, "down", "up"]);
  for (const bad of [{ upper: 0 }, { lower: NaN }, { upper: 700 }, { last: 0 }]) assert.equal(readingOf({ last: 800, upper: 880, lower: 720, pct: 1.5, ...bad }), null);
});

test("long and short, towards the upper and the lower circuit: warned first, then closed, and never turned the other way", async () => {
  for (const [side, steps, limit] of /** @type {[string, number[], string][]} */ ([["BUY", [750, 745, 731.5, 730], "lower"], ["BUY", [850, 855, 866, 868], "upper"], ["SELL", [850, 855, 866, 868], "upper"], ["SELL", [750, 745, 731.5, 730], "lower"]])) {
    await desk(async (s, said) => {
      s.sim.manual({ symbol: "SBIN", side, quantity: 20 });
      const held = qty(s, "SBIN");
      await look(s, steps[0]);
      assert.equal(said.length, 0, "far away: nothing said");
      for (const px of steps.slice(0, 3)) await look(s, px);
      assert.equal(qty(s, "SBIN"), held, "not yet");
      assert.equal(said.length, 1);
      assert.match(said[0], new RegExp(`^warn\\|SBIN is .*% from its ${limit} circuit\\|.*this server closes it\\.$`));
      await look(s, steps[3]);
      assert.equal(qty(s, "SBIN"), 0, `${side} ${limit}`);
      assert.match(said[1], new RegExp(`^danger\\|SBIN: exit sent, near its ${limit} circuit`));
      const sent = s.placed();
      assert.equal(sent.length, 1);
      // on the side that locks it in the order is priced at the limit itself, inside the band
      const trap = (side === "BUY") === (limit === "lower");
      assert.deepEqual([sent[0].form.order_type, sent[0].form.tag], [trap ? "LIMIT" : "MARKET", "CTCIRC"]);
      if (trap) assert.equal(Number(sent[0].form.price), limit === "lower" ? 720 : 880);
      for (let i = 0; i < 3; i += 1) await look(s, 0);
      assert.equal(s.placed().length, 1, "closed: nothing more is sent");
      assert.equal(said.length, 2);
    });
  }
});

test("its stop-loss and its target are withdrawn with it, a waiting entry too; another stock and delivery are not touched", async () => {
  await desk(async (s) => {
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 5, product: "CNC" });
    s.sim.manual({ symbol: "INFY", side: "SELL", quantity: 4 });
    const t = s.made.trading;
    await t.place({ confirm: true, clientRef: "stop-of-sbin-01", exchange: "NSE", symbol: "SBIN", side: "SELL", type: "SL-M", product: "MIS", quantity: 20, trigger: 790, reduceOnly: true }, "x");
    await t.place({ confirm: true, clientRef: "more-of-sbin-01", exchange: "NSE", symbol: "SBIN", side: "BUY", type: "LIMIT", product: "MIS", quantity: 5, price: 780, refPrice: 800 }, "x");
    await look(s, 870);
    assert.deepEqual([qty(s, "SBIN"), s.sim.position("SBIN", "CNC").quantity, qty(s, "INFY")], [0, 5, -4]);
    const left = s.sim.orders.filter((/** @type {any} */ o) => o.status === "OPEN" || o.status === "TRIGGER PENDING");
    assert.deepEqual(left.map((/** @type {any} */ o) => `${o.tradingsymbol} ${o.order_type}`), [], "nothing is left that could open a position later");
  });
});

test("with the Risk Guardian Live the position is closed all the same, and the Guardian's own stop is withdrawn with it", async () => {
  await desk(async (s) => {
    s.ct._rgMode = () => "live";
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
    await s.made.trading.place({ confirm: true, clientRef: "stop-of-guard-01", exchange: "NSE", symbol: "SBIN", side: "SELL", type: "SL-M", product: "MIS", quantity: 20, trigger: 725, reduceOnly: true, tag: "RG1234567" }, "x");
    await look(s, 729);
    assert.equal(qty(s, "SBIN"), 0);
    assert.equal(s.sim.live("SBIN").length, 0);
  });
});

test("the exit is sent and its answer is lost: the position is closed once, not twice", async () => {
  await desk(async (s) => {
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
    s.sim.fail({ method: "POST", path: /^\/orders\/regular$/, times: 1, thrown: true, after: true });
    for (let i = 0; i < 4; i += 1) await look(s, i ? 0 : 729);
    assert.equal(qty(s, "SBIN"), 0);
    assert.equal(s.placed().length, 1);
  });
});

test("the owner's own exit is waiting at a price that can trade: it is left alone; one that the price has left behind is replaced", async () => {
  await desk(async (s) => {
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
    s.sim.locked.add("NSE:SBIN");
    s.sim.price("NSE", "SBIN", 729);
    s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 20, type: "LIMIT", price: 728 });
    await look(s, 0);
    assert.equal(s.placed().length, 0);
    await look(s, 725);
    assert.equal(s.placed().length, 1);
    assert.equal(s.sim.live("SBIN").length, 1, "one exit, not two");
    s.sim.locked.clear();
    s.sim.price("NSE", "SBIN", 724);
    assert.equal(qty(s, "SBIN"), 0);
  });
});

test("a BSE position is judged by BSE's own price and limits", async () => {
  await desk(async (s) => {
    s.sim.instrument("BSE", "SBIN", { last: 800 });
    s.sim.manual({ exchange: "BSE", symbol: "SBIN", side: "SELL", quantity: 3 });
    s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 7 });
    await look(s, 870, "SBIN", "BSE");
    assert.deepEqual([qty(s, "SBIN", "BSE"), qty(s, "SBIN")], [0, -7]);
  });
});

test("a band widened by the exchange: judged by the new limits, not the morning's", async () => {
  await desk(async (s) => {
    s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 7 });
    await look(s, 850);
    s.sim.inst.get("NSE:SBIN").upper = 920;
    await look(s, 870);
    assert.equal(qty(s, "SBIN"), -7);
    await look(s, 907);
    assert.equal(qty(s, "SBIN"), 0);
  });
});

test("locked at the circuit: one exit waits in the queue at the limit, it is said, and nothing is sent again", async () => {
  await desk(async (s, said) => {
    s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 7 });
    s.sim.locked.add("NSE:SBIN");
    for (let i = 0; i < 4; i += 1) await look(s, i ? 0 : 880);
    assert.equal(s.placed().length, 1);
    assert.equal(Number(s.placed()[0].form.price), 880);
    assert.equal(said.filter((x) => /the exit is waiting for a seller/.test(x)).length, 1);
    assert.equal(s.ct.circuit.view()["NSE:SBIN"].state, "waiting");
    s.sim.locked.clear();
    s.sim.price("NSE", "SBIN", 880);
    assert.equal(qty(s, "SBIN"), 0);
    await look(s, 0);
    assert.equal(s.placed().length, 1);
  });
});

test("an exit that Zerodha refuses is said once and tried again until the position is closed", async () => {
  await desk(async (s, said) => {
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
    s.sim.fail({ method: "POST", path: /^\/orders\/regular$/, times: 8, status: 400, message: "RMS: blocked for a test" });
    for (let i = 0; i < 2; i += 1) await look(s, 729);
    assert.equal(qty(s, "SBIN"), 20);
    assert.equal(said.filter((x) => /could not be closed near its lower circuit.*RMS: blocked/.test(x)).length, 1);
    for (let i = 0; i < 6 && qty(s, "SBIN"); i += 1) {
      s.clock.t += 10000;
      await look(s, 0);
    }
    assert.equal(qty(s, "SBIN"), 0);
  });
});

test("the Trading switch OFF, or another server holding the lease: nothing is sent, and it is said", async () => {
  await desk(async (s, said) => {
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
    await s.switchOff();
    for (const px of [740, 729, 728]) await look(s, px);
    assert.equal(s.placed().length, 0);
    assert.equal(said.length, 2);
    for (const x of said) assert.match(x, /^danger\|SBIN is .*The Trading switch is OFF, so this server will NOT close your long/);
    await s.switchOn();
    s.ct.circuit.desk.lease = { held: () => false, why: () => "Another one runs." };
    await look(s, 0);
    assert.equal(s.placed().length, 0);
    assert.match(said[2], /Another DrishtiAI server holds the right/);
    s.ct.circuit.desk.lease = { held: () => true };
    await look(s, 0);
    assert.equal(qty(s, "SBIN"), 0);
  });
});

test("no price or no limits: nothing is guessed, and it is said after half a minute; the same when the positions cannot be read", async () => {
  await desk(async (s, said) => {
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
    s.sim.inst.get("NSE:SBIN").upper = 0;
    for (let i = 0; i < 12; i += 1) await look(s, i ? 0 : 729);
    assert.equal(s.placed().length, 0);
    assert.deepEqual(said.length, 1);
    assert.match(said[0], /^danger\|SBIN: no live price or circuit limits/);
    s.sim.inst.get("NSE:SBIN").upper = 880;
    s.sim.fail({ method: "GET", path: /^\/portfolio\/positions$/, times: 1000, status: 500, message: "down" });
    for (let i = 0; i < 12; i += 1) await look(s, 0);
    assert.equal(said.length, 2);
    assert.match(said[1], /^danger\|The circuit guard cannot see your positions/);
    s.sim.faults.length = 0;
    await look(s, 0);
    assert.equal(qty(s, "SBIN"), 0);
  });
});

test("the live price stands in when Zerodha does not answer for quotes, and a streamed price alone is checked before anything is closed", async () => {
  await desk(async (s) => {
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
    const ticker = s.made.market.ticker;
    const real = ticker.get.bind(ticker);
    /** @type {any} */ let tick = null;
    const token = s.sim.inst.get("NSE:SBIN").token;
    ticker.get = (/** @type {number} */ t) => (t === token ? tick : real(t));
    await look(s, 800);
    tick = { last: 729, at: s.clock.t + 3000 };
    await look(s, 0);
    assert.equal(qty(s, "SBIN"), 20, "one odd tick: Zerodha's quote says 800");
    s.sim.fail({ method: "GET", path: /^\/quote$/, times: 1000, status: 500, message: "down" });
    tick = { last: 728, at: s.clock.t - 60000 };
    await look(s, 0);
    assert.equal(qty(s, "SBIN"), 20, "an old tick is no price");
    tick = { last: 728, at: s.clock.t + 3000 };
    await look(s, 728);
    assert.equal(qty(s, "SBIN"), 0);
  });
});

test("a new intraday entry inside the distance is refused, on the ticket too; outside it, delivery and an exit are not", async () => {
  await desk(async (s) => {
    const t = s.made.trading;
    const order = (/** @type {string} */ ref, extra = {}) => ({ confirm: true, clientRef: ref, exchange: "NSE", symbol: "SBIN", side: "BUY", type: "MARKET", product: "MIS", quantity: 1, refPrice: 870, ...extra });
    const go = async (/** @type {number} */ px, /** @type {any} */ o) => {
      s.sim.price("NSE", "SBIN", px);
      s.clock.t += 3000;
      return t.place(o, "x");
    };
    await assert.rejects(() => go(870, order("entry-near-00001")), /at ₹870 SBIN is 1\.15% from its upper circuit \(₹880\), and this server closes intraday positions within 1\.5% of it/);
    const seen = await t.preview(order("entry-near-00002"));
    assert.equal(seen.checks.find((/** @type {any} */ c) => c.id === "circuit").ok, false);
    await go(870, order("entry-cnc-000001", { product: "CNC" }));
    await go(850, order("entry-far-000001", { refPrice: 850 }));
    s.clock.t += 3000;
    s.sim.price("NSE", "SBIN", 875);
    await t.exit({ confirm: true, clientRef: "exit-own-000001", exchange: "NSE", symbol: "SBIN", product: "MIS", type: "MARKET" }, "x");
    assert.equal(qty(s, "SBIN"), 0);
  });
});

test("the owner's settings: switched off, the distance, and only the limit that would lock the position in", async () => {
  await desk(async (s) => {
    const set = (/** @type {any} */ body) => s.request("PUT", `${s.CT}/settings`, { cookie: s.admin, body });
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
    assert.equal((await set({ circuitGuard: false })).status, 200);
    await look(s, 870);
    assert.equal(qty(s, "SBIN"), 20);
    assert.equal((await set({ circuitGuard: true, circuitSides: "trap" })).status, 200);
    await look(s, 870);
    assert.equal(qty(s, "SBIN"), 20, "a long at the upper circuit can still be sold");
    assert.equal((await set({ circuitExitPct: 9 })).status, 400);
    assert.equal((await set({ circuitSides: "both", circuitExitPct: 1 })).status, 200);
    await look(s, 870);
    assert.equal(qty(s, "SBIN"), 20);
    await look(s, 872);
    assert.equal(qty(s, "SBIN"), 0);
  });
});

test("the Positions page gets the limits and where each position is closed here; from Zerodha's own square-off nothing is sent", async () => {
  await desk(async (s) => {
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
    await look(s, 855);
    const r = await s.request("GET", "/api/admin/trading/summary", { cookie: s.admin });
    assert.deepEqual(r.json.circuit, { "NSE:SBIN": { upper: 880, lower: 720, closesUp: 867, closesDown: 730.96, near: "up", gap: 2.92, state: "near" } });
    s.clock.t = at("15:26");
    await look(s, 875);
    assert.equal(s.placed().length, 0);
  });
});

test("a simulated position is closed in the paper book, and nothing reaches Zerodha", async () => {
  await desk(async (s) => {
    await s.switchOff();
    await s.ct.paper.place({ symbol: "SBIN", side: "SELL", type: "MARKET", quantity: 10 });
    await look(s, 868);
    assert.equal((await s.ct.paper.positions())[0].quantity, 0);
    assert.equal(s.placed().length, 0);
  });
});

test("the clock: with something open every turn looks, with nothing open every nine seconds, and an order update brings a look at once", async () => {
  await desk(async (s) => {
    const g = s.ct.circuit;
    let looks = 0;
    const real = g.look.bind(g);
    g.look = () => ((looks += 1), real());
    await g.tick();
    for (let i = 0; i < 2; i += 1) {
      s.clock.t += 3000;
      await g.tick();
    }
    assert.equal(looks, 1);
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 }); // bought in Kite: Zerodha's stream says so
    await g.tick();
    assert.equal(looks, 2);
    s.clock.t += 3000;
    await g.tick();
    assert.equal(looks, 3);
    assert.ok(g.view()["NSE:SBIN"]);
  });
});
