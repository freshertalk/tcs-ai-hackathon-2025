"use strict";
// Every switch of trading in one list (trading/controls.js, 1 Jan 2027): each reads from, and writes to, the part that obeys it.
const test = require("node:test");
const assert = require("node:assert/strict");
const { boot } = require("./chattrade-helpers");
const { topicsForRoute } = require("../live");

const URL = "/api/admin/trading/controls";
/** @typedef {{ id: string, on: boolean, mode?: string, locked?: boolean, needs?: string, parent?: string, group?: string, set?: unknown }} Item */
const items = (/** @type {{ groups: { items: Item[] }[] }} */ v) => v.groups.flatMap((g) => g.items);
const find = (/** @type {any} */ v, /** @type {string} */ id) => /** @type {Item} */ (items(v).find((x) => x.id === id));

test("each switch turned there is the one the feature obeys, and the other way round; nothing else of it changes", async () => {
  const s = await boot();
  try {
    const m = s.made;
    const put = (/** @type {string} */ id, /** @type {unknown} */ on, cookie = s.admin) => s.request("PUT", `${URL}/${id}`, { cookie, body: { on } });
    /** @type {Record<string, () => boolean>} */ const real = {
      trading: () => m.trading.status().enabled,
      schedule: () => m.trading.autoSwitch().enabled,
      "one-press": () => m.chatTrade.settings().fastConfirm,
      trail: () => ["trail", "live"].includes(m.riskGuardian.settings().mode),
      "cancel-on-close": () => m.trading.status().cancelOnClose,
      circuit: () => m.chatTrade.settings().circuitGuard,
      "square-off": () => m.chatTrade.settings().autoSquareOff,
      "exit-guard": () => m.exitGuard.settings().enabled,
      shield: () => m.trading._shield().enabled,
      "shield-no-add": () => m.trading._shield().noAddToLoser,
      "shield-open": () => m.trading._shield().countOpen,
      "shield-charges": () => m.trading._shield().afterCharges,
      "shield-exits": () => m.trading._shield().exits,
      goal: () => m.trading._discipline().enabled,
      "goal-lock": () => m.trading._discipline().applyToGuard,
      sniper: () => Boolean(m.sniper.settings().enabled),
      autopilot: () => m.autopilot.settings().on,
    };
    let v = (await s.request("GET", URL, { cookie: s.admin })).json;
    assert.deepEqual(items(v).map((x) => x.id).filter((id) => !["risk", "whatsapp-trade"].includes(id)).sort(), Object.keys(real).sort());
    assert.ok(items(v).every((x) => !("set" in x) && typeof x.on === "boolean"));
    const figures = JSON.stringify({ ...m.chatTrade.settings(), fastConfirm: 0, circuitGuard: 0, autoSquareOff: 0 });
    for (const id of Object.keys(real)) {
      for (const on of [!real[id](), real[id]()]) {
        const r = await put(id, on);
        assert.equal(r.status, 200, `${id}: ${JSON.stringify(r.json)}`);
        assert.equal(real[id](), on, `${id} → ${on}`);
        assert.equal(find(r.json, id).on, on);
      }
    }
    assert.equal(JSON.stringify({ ...m.chatTrade.settings(), fastConfirm: 0, circuitGuard: 0, autoSquareOff: 0 }), figures, "the figures beside them stand");
    // changed from its own route: the list says so at once
    await s.switchOn();
    v = (await s.request("GET", URL, { cookie: s.admin })).json;
    assert.equal(find(v, "trading").on, true);
  } finally {
    await s.close();
  }
});

test("the risk guard keeps its figures when switched, and waits for them when it has none; WhatsApp waits for its PIN", async () => {
  const s = await boot();
  try {
    const put = (/** @type {string} */ id, /** @type {unknown} */ on) => s.request("PUT", `${URL}/${id}`, { cookie: s.admin, body: { on } });
    assert.equal((await put("risk", true)).json.error, "not_set_up");
    assert.equal((await put("whatsapp-trade", true)).json.error, "not_set_up");
    await s.request("PUT", "/api/admin/trading/risk", { cookie: s.admin, body: { enabled: false, dailyLoss: 2000, maxOrders: 9 } });
    assert.equal((await put("risk", true)).status, 200);
    assert.deepEqual([s.made.trading._risk().enabled, s.made.trading._risk().dailyLoss, s.made.trading._risk().maxOrders], [true, 2000, 9]);
    assert.equal((await put("nothing", true)).status, 404);
    assert.equal((await put("trading", "yes")).status, 400, "on or off, nothing else");
  } finally {
    await s.close();
  }
});

test("who may: signed out no; trailing stops only the owner; a page that shows any of them hears of a change at once", async () => {
  const s = await boot();
  try {
    assert.equal((await s.request("GET", URL)).status, 401);
    const C = require("../trading/controls");
    const m = s.made;
    const parts = /** @type {any} */ ({ trading: m.trading, desk: { guardian: m.riskGuardian, chat: { settings: () => m.chatTrade.settings(), setSettings: () => {}, locked: () => null }, exitGuard: m.exitGuard, sniper: m.sniper, autopilot: m.autopilot, whatsapp: null } });
    await assert.rejects(() => C.put(parts, "trail", true, { by: "x", owner: false }), /Only the owner/);
    // a person with their own Zerodha account here: their own switches, none of the site's
    const own = C.view({ trading: m.trading, desk: null });
    assert.deepEqual(own.groups.map((g) => g.id), ["trading", "limits"]);
    assert.equal(own.kill, false);
    for (const t of ["controls", "trading", "riskguardian", "exitguard", "chattrade", "sniper", "autopilot"]) assert.ok(topicsForRoute(`${URL}/trail`).includes(t), t);
  } finally {
    await s.close();
  }
});

test("one Kill Switch: it locks new positions from chat too, and the trailing stops stay on for the next trade", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    await s.request("PUT", `${URL}/trail`, { cookie: s.admin, body: { on: true } });
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    const r = await s.request("POST", "/api/admin/trading/risk-guardian/kill", { cookie: s.admin, body: { confirm: "KILL" } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(s.sim.position("SBIN").quantity, 0);
    const v = (await s.request("GET", URL, { cookie: s.admin })).json;
    assert.ok(v.chatLocked);
    assert.equal(find(v, "trail").mode, "trail");
  } finally {
    await s.close();
  }
});

test("every control has its own description behind the “i” on the page: what, why, ON, OFF and how to use it", async () => {
  const s = await boot();
  try {
    const words = require("node:fs").readFileSync(require("node:path").join(__dirname, "../../src/admin/controls/about.js"), "utf8");
    const about = /** @type {Record<string, Record<string, unknown>>} */ (new Function(`${words.replace("export const ABOUT =", "return")}`)());
    const ids = items((await s.request("GET", URL, { cookie: s.admin })).json).map((x) => x.id);
    for (const id of [...ids, "trail-mode", "all", "kill", "desk-ai", "ai-limit", "ai-master"]) {
      const a = about[id];
      assert.ok(a, `no description for ${id}`);
      for (const k of ["what", "why", "use", ...(a.lines ? [] : ["on", "off"])]) assert.ok(String(a[k] || "").length > 10, `${id}: ${k}`);
    }
    assert.deepEqual(Object.keys(about).filter((id) => !ids.includes(id)).sort(), ["ai-limit", "ai-master", "all", "desk-ai", "kill", "trail-mode"], "none for a control that is gone");
  } finally {
    await s.close();
  }
});
