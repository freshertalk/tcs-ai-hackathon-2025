"use strict";
// Every switch of Controls in one press (trading/controls.js "all"; 1 Jan 2027, the owner: "one master Turn OFF button … check … that
// everything has been turned off … similarly in case of turn On … test it in multiple scenarios"). Each state is read from the part that
// obeys it, and what the parts then do is watched at the mock Zerodha; no network, no real order.

const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, at, T0 } = require("./chattrade-helpers");
const S = require("../riskguardian/synthetic");
const controls = require("../trading/controls");

const URL = "/api/admin/trading/controls";
const DAY = 24 * 3600 * 1000;
/** @typedef {{ id: string, on: boolean, label: string, locked?: boolean }} Item */
/** @typedef {any} Desk */
const settle = async (n = 12) => {
  for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r));
};

/** What each switch's own part says, past the list and its words. */
const truth = (/** @type {Desk} */ m) => /** @type {Record<string, boolean>} */ ({
  trading: m.trading.status().enabled,
  schedule: m.trading.autoSwitch().enabled,
  "one-press": m.chatTrade.settings().fastConfirm,
  trail: ["trail", "live"].includes(m.riskGuardian.settings().mode),
  "cancel-on-close": m.trading.status().cancelOnClose,
  circuit: m.chatTrade.settings().circuitGuard,
  "square-off": m.chatTrade.settings().autoSquareOff,
  "exit-guard": m.exitGuard.settings().enabled,
  shield: m.trading._shield().enabled,
  "shield-no-add": m.trading._shield().noAddToLoser,
  "shield-open": m.trading._shield().countOpen,
  "shield-charges": m.trading._shield().afterCharges,
  "shield-exits": m.trading._shield().exits,
  risk: m.trading._risk().enabled,
  goal: m.trading._discipline().enabled,
  "goal-lock": m.trading._discipline().applyToGuard,
  sniper: Boolean(m.sniper.settings().enabled),
  autopilot: Boolean(m.autopilot.settings().on),
});
const onOf = (/** @type {Desk} */ m) => Object.entries(truth(m)).filter(([, on]) => on).map(([id]) => id).sort();

/** The parts of the site's own account, as app.js hands them over. */
const partsOf = (/** @type {Desk} */ m) =>
  /** @type {any} */ ({
    trading: m.trading,
    desk: { guardian: m.riskGuardian, chat: { settings: () => m.chatTrade.settings(), setSettings: (/** @type {any} */ p, /** @type {string} */ by) => m.chatTrade.setSettings(p, by), locked: () => null }, exitGuard: m.exitGuard, sniper: m.sniper, autopilot: m.autopilot, whatsapp: null },
  });

async function start(/** @type {any} */ how = {}) {
  /** @type {Desk} */ const s = await boot(how);
  const open = Date.parse("2026-12-07T03:45:00Z");
  for (const [, it] of s.sim.inst) s.sim.history("NSE", it.symbol, S.fromCloses(Array.from({ length: Math.floor((T0 - open) / 60000) }, (_, i) => Math.round(it.last * (1 + 0.0012 * Math.sin(i / 3)) * 20) / 20), { minutes: 1, start: open, wiggle: it.last * 0.0004 }));
  s.put = (/** @type {string} */ id, /** @type {unknown} */ on) => s.request("PUT", `${URL}/${id}`, { cookie: s.admin, body: { on } });
  s.view = async () => (await s.request("GET", URL, { cookie: s.admin })).json;
  s.shown = async () => (await s.view()).groups.flatMap((/** @type {{ items: Item[] }} */ g) => g.items).filter((/** @type {Item} */ x) => x.on && x.id !== "whatsapp-trade").map((/** @type {Item} */ x) => x.id).sort();
  s.look = async (ms = 3000) => {
    s.clock.t += ms;
    await s.made.riskGuardian.tick();
    await settle();
  };
  s.stops = (/** @type {string} */ sym) => s.sim.live(sym).filter((/** @type {{ status: string }} */ o) => o.status === "TRIGGER PENDING");
  s.qty = (/** @type {string} */ sym) => (s.sim.position(sym) ? s.sim.position(sym).quantity : 0);
  s.everyOn = async () => {
    await s.request("PUT", "/api/admin/trading/risk", { cookie: s.admin, body: { enabled: false, dailyLoss: 2000, maxOrders: 90 } });
    for (const id of Object.keys(truth(s.made))) {
      const r = await s.put(id, true);
      assert.equal(r.status, 200, `${id}: ${JSON.stringify(r.json)}`);
    }
  };
  return s;
}

test("everything ON, one press: every part says OFF, the page too, and after a restart; one more press brings back the same ones, but not Trading", async () => {
  const s = await start();
  try {
    await s.everyOn();
    const ids = Object.keys(truth(s.made)).sort();
    assert.deepEqual(onOf(s.made), ids);
    const off = await s.put("all", false);
    assert.equal(off.status, 200);
    assert.deepEqual(off.json.all, { on: false, count: ids.length, missed: [] });
    assert.deepEqual(onOf(s.made), []);
    assert.deepEqual(await s.shown(), []);
    assert.equal(off.json.back.labels.length, ids.length - 1);
    await s.close();

    const t = await boot({ again: { dir: s.dir, sim: s.sim, clock: s.clock } });
    try {
      assert.deepEqual(onOf(t.made), [], "kept over a restart");
      const on = await t.request("PUT", `${URL}/all`, { cookie: t.admin, body: { on: true } });
      assert.equal(on.status, 200, JSON.stringify(on.json));
      assert.deepEqual(on.json.all, { on: true, count: ids.length - 1, missed: [] });
      assert.deepEqual(onOf(t.made), ids.filter((id) => id !== "trading"));
      assert.equal(on.json.back, null, "nothing is left to turn back on");
      assert.equal((await t.request("PUT", `${URL}/all`, { cookie: t.admin, body: { on: true } })).status, 409);
      assert.equal((await t.request("PUT", `${URL}/all`, { cookie: t.admin, body: { on: "off" } })).status, 400);
      assert.equal((await t.request("PUT", `${URL}/all`, { body: { on: false } })).status, 401);
    } finally {
      await t.close();
    }
  } finally {
    await s.close().catch(() => {});
  }
});

test("only what was ON comes back; figures stand; one switched by hand in between is left as the owner put it; a second press the same day forgets nothing", async () => {
  const s = await start();
  try {
    await s.everyOn();
    for (const id of ["autopilot", "shield-open", "goal-lock"]) await s.put(id, false);
    const was = onOf(s.made);
    const figures = () => JSON.stringify([s.made.trading._risk().dailyLoss, s.made.trading._shield(), s.made.chatTrade.settings().squareOffMin, s.made.trading._discipline().target].map((x) => (x && typeof x === "object" ? Object.entries(x).filter(([, v]) => typeof v !== "boolean") : x)));
    const before = figures();
    await s.put("all", false);
    assert.deepEqual(onOf(s.made), []);
    assert.equal(figures(), before);
    await s.put("sniper", true); // by hand
    assert.ok(!(await s.view()).back.labels.includes("Sniper"));
    await s.put("all", false);
    assert.deepEqual(onOf(s.made), []);
    await s.put("all", true);
    assert.deepEqual(onOf(s.made), was.filter((id) => id !== "trading"));
    // another day's press starts afresh: what was off for days is not switched on by it
    await s.put("all", false);
    s.clock.t += 2 * DAY;
    await s.put("sniper", true);
    await s.put("all", false);
    await s.put("all", true);
    assert.deepEqual(onOf(s.made), ["sniper"]);
  } finally {
    await s.close();
  }
});

test("with positions open: OFF sends nothing and leaves the resting stop where it is; ON again, each part works again", async () => {
  const s = await start();
  try {
    await s.everyOn();
    const from = s.sim.inst.get("NSE:SBIN").last;
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
    await s.look();
    const stop = { ...s.stops("SBIN")[0] }; // as it stood: the mock changes its own orders in place
    assert.ok(stop.order_id, "the trailing stop rests");
    const count = () => s.sim.log.filter((/** @type {{ method: string, path: string }} */ r) => r.method !== "GET" && /orders|gtt/.test(r.path)).length;

    assert.deepEqual((await s.put("all", false)).json.all.missed, []);
    const sent = count();
    // the price runs, another entry is made in Kite, a position is closed there with an order left over, a circuit comes near
    s.sim.price("NSE", "SBIN", Math.round(from * 1.02));
    s.sim.manual({ symbol: "INFY", side: "SELL", quantity: 10 });
    s.sim.manual({ symbol: "TATASTEEL", side: "BUY", quantity: 10 });
    s.sim.manual({ symbol: "TATASTEEL", side: "SELL", quantity: 10, type: "LIMIT", price: Math.round(s.sim.inst.get("NSE:TATASTEEL").last * 1.03) });
    s.sim.manual({ symbol: "TATASTEEL", side: "SELL", quantity: 10 });
    for (let i = 0; i < 4; i += 1) {
      await s.look(15000);
      await s.made.trading.closedTrade.look();
    }
    s.sim.price("NSE", "SBIN", Math.round(from * 1.095));
    for (let i = 0; i < 3; i += 1) {
      s.clock.t += 3000;
      await s.ct.circuit.look();
    }
    assert.deepEqual(s.stops("SBIN").map((/** @type {any} */ o) => [o.order_id, o.trigger_price]), [[stop.order_id, stop.trigger_price]], "it stays at Zerodha, where it was");
    assert.equal(s.stops("INFY").length, 0, "no stop for the new one");
    assert.equal(s.sim.live("TATASTEEL").length, 1, "what was left stays");
    const buy = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: { exchange: "NSE", symbol: "INFY", side: "BUY", quantity: 1, product: "MIS", orderType: "MARKET" } });
    assert.ok(buy.status >= 400, String(buy.status));
    assert.equal(s.qty("SBIN"), 20, "no exit before the circuit");
    assert.equal(count(), sent, "not one order, change or cancel left this server");

    s.sim.price("NSE", "SBIN", Math.round(from * 1.02));
    assert.deepEqual((await s.put("all", true)).json.all.missed, []);
    await s.look();
    assert.equal(count(), sent, "Trading is still OFF: nothing goes");
    assert.equal((await s.put("trading", true)).status, 200);
    for (const up of [1.02, 1.03, 1.04, 1.05]) {
      s.sim.price("NSE", "SBIN", Math.round(from * up));
      await s.look(15000);
    }
    assert.equal(s.stops("INFY").length, 1, "the new one has its stop now");
    assert.ok(s.stops("SBIN")[0].trigger_price > stop.trigger_price, "and the first follows the price again");
    s.clock.t = at("15:20");
    await s.ct.eodTick();
    assert.deepEqual([s.qty("SBIN"), s.qty("INFY")], [0, 0], "closed before the square-off");
  } finally {
    await s.close();
  }
});

test("the end of the day with everything OFF: nothing is closed before the square-off; with it back and Trading ON, it is", async () => {
  const s = await start({ clockAt: at("15:10") });
  try {
    await s.everyOn();
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
    await s.put("all", false);
    s.clock.t = at("15:20");
    await s.ct.eodTick();
    assert.equal(s.qty("SBIN"), 20);
    await s.put("all", true);
    await s.put("trading", true);
    s.clock.t = at("15:21");
    await s.ct.eodTick();
    assert.equal(s.qty("SBIN"), 0);
  } finally {
    await s.close();
  }
});

test("the next morning: with the schedule OFF Trading does not come on by itself; brought back, it does", async () => {
  const s = await start({ clockAt: at("14:00") });
  try {
    await s.everyOn();
    await s.put("all", false);
    s.clock.t = at("09:16") + DAY;
    assert.equal(s.made.trading.autoSwitchTick(), "");
    assert.equal(s.made.trading.status().enabled, false);
    await s.put("all", true);
    assert.equal(s.made.trading.status().enabled, false, "not by the press itself");
    assert.equal(s.made.trading.autoSwitchTick(), "on", "by its schedule");
  } finally {
    await s.close();
  }
});

test("Trading already OFF by its schedule: the press makes it OFF by hand, so that not even the stop of a waiting entry goes", async () => {
  const s = await start({ clockAt: at("15:26") });
  try {
    await s.switchOn();
    s.clock.t = at("15:26") - 60 * 60000;
    await s.switchOn();
    s.clock.t = at("15:26");
    assert.equal(s.made.trading.autoSwitchTick(), "off");
    const by = s.made.trading.status().changedBy;
    const r = await s.put("all", false);
    assert.ok(!r.json.back.labels.includes("Trading"));
    assert.notEqual(s.made.trading.status().changedBy, by);
    assert.equal(s.made.trading.status().enabled, false);
  } finally {
    await s.close();
  }
});

test("a guard that may not be loosened just now stays ON and is named with its reason; all the others are OFF; a switch that did not take is never called switched", async () => {
  const s = await start();
  try {
    await s.everyOn();
    const t = s.made.trading;
    const day = new Date(s.clock.t + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
    t.store.update((/** @type {any} */ d) => {
      d.trading = { ...t._state(), riskLock: { day, kind: "loss", reason: "The day's loss limit", at: new Date(s.clock.t).toISOString() } };
    });
    assert.ok(t._riskLock(), "the day is locked");
    const r = (await s.put("all", false)).json;
    assert.deepEqual(r.all.missed.map((/** @type {Item} */ x) => x.id), ["risk"]);
    assert.match(r.all.missed[0].why, /locked by the risk guard/);
    assert.deepEqual(onOf(s.made), ["risk"]);
    assert.ok(!r.back.labels.includes("Risk guard"));

    // a part that answers and does nothing
    const real = s.made.sniper.setSettings;
    s.made.sniper.setSettings = () => s.made.sniper.settings();
    const one = await s.put("sniper", true);
    assert.equal(one.status, 409);
    assert.match(one.json.message, /Sniper is still OFF/);
    const back = (await s.put("all", true)).json;
    assert.deepEqual(back.all.missed.map((/** @type {Item} */ x) => x.id), ["sniper"]);
    s.made.sniper.setSettings = real;
    assert.deepEqual(back.back.labels, ["Sniper"], "it can be asked for again");
    assert.deepEqual((await s.put("all", true)).json.all, { on: true, count: 1, missed: [] });
  } finally {
    await s.close();
  }
});

test("who: another superadmin cannot switch the owner's trailing stops with it; a person's own account has only its own switches", async () => {
  const s = await start();
  try {
    await s.everyOn();
    const m = s.made;
    const parts = partsOf(m);
    const r = /** @type {any} */ (await controls.put(parts, "all", false, { by: "x", owner: false }));
    assert.deepEqual(r.all.missed.map((/** @type {Item} */ x) => [x.id, /** @type {any} */ (x).why]), [["trail", "Only the owner can change this switch."]]);
    await s.everyOn();
    await controls.put({ trading: m.trading, desk: null }, "all", false, { by: "x" });
    assert.deepEqual(onOf(m), ["autopilot", "cancel-on-close", "circuit", "exit-guard", "one-press", "shield-exits", "sniper", "square-off", "trail"], "what is not on that person's list is not touched");
  } finally {
    await s.close();
  }
});

test("four hundred presses in any order, two at a time now and then: each switch always stands as it was last asked, in its part, in the answer and on the page", async () => {
  const s = await start();
  try {
    await s.everyOn();
    const ids = Object.keys(truth(s.made));
    const put = (/** @type {string} */ id, /** @type {boolean} */ on) => /** @type {Promise<any>} */ (controls.put(partsOf(s.made), id, on, { by: "owner", owner: true }));
    /** @type {Record<string, boolean>} */ const want = Object.fromEntries(ids.map((id) => [id, true]));
    /** @type {string[]} */ let noted = [];
    let seed = 20270101;
    const rnd = (/** @type {number} */ n) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * n);
    };
    for (let i = 0; i < 400; i += 1) {
      s.clock.t += 700;
      const k = rnd(20);
      if (k === 0) {
        const r = await (rnd(2) ? put("all", false) : Promise.all([put("all", false), put("all", false)]).then((x) => x[1]));
        assert.deepEqual(r.all.missed, []);
        noted = [...new Set([...noted, ...ids.filter((id) => want[id] && id !== "trading")])];
        for (const id of ids) want[id] = false;
      } else if (k === 1) {
        const due = noted.filter((id) => !want[id]);
        if (due.length) assert.deepEqual((await put("all", true)).all, { on: true, count: due.length, missed: [] });
        else await assert.rejects(() => put("all", true), /Nothing was turned off/);
        if (due.length) noted = [];
        for (const id of due) want[id] = true;
      } else {
        const id = ids[rnd(ids.length)];
        const on = Boolean(rnd(2));
        const v = await put(id, on);
        assert.equal(v.groups.flatMap((/** @type {{ items: Item[] }} */ g) => g.items).find((/** @type {Item} */ x) => x.id === id).on, on, `${id} ${on}`);
        want[id] = on;
      }
      assert.deepEqual(truth(s.made), want, `press ${i}`);
    }
    assert.deepEqual(await s.shown(), ids.filter((id) => want[id]).sort());
  } finally {
    await s.close();
  }
});
