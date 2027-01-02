"use strict";
// 2 Jan 2027 · TradeAI's parity test: every address of the running app stands in brain/coverage.js, beside the action that does it in
// the chat, the screen the chat opens for it, or the reason it is not in the chat. A new feature without one of these fails here.
// And nothing in that list, in the settings or in the jobs may point at something that is not there.

const test = require("node:test");
const assert = require("node:assert/strict");

const { boot } = require("./chattrade-helpers");
const { surely } = require("./helpers/surely");
const { coverage } = require("../brain/coverage");
const { REGISTRY } = require("../brain/service");
const { SETTINGS, JOBS, valueFor, loosens, shown } = require("../brain/settings");
const { SCREENS } = require("../brain/lexicon");
const { parse } = require("../brain/parse");

/** What the running app answers under /api/admin/. */
function routes(/** @type {any} */ app) {
  /** @type {string[]} */ const out = [];
  for (const l of app._router.stack) if (l.route) for (const p of [].concat(l.route.path)) for (const m of Object.keys(l.route.methods)) {
    if (String(p).startsWith("/api/admin/")) out.push(`${m === "get" ? "" : `${m.toUpperCase()} `}${String(p).replace("/api/admin/", "")}`);
  }
  return [...new Set(out)];
}

test("every address of the app has its action, its screen or its reason, and no line is left over", async () => {
  const b = await boot();
  const live = routes(b.made.app);
  await b.close();
  assert.ok(live.length > 400, `${live.length} routes were found`);
  const { done, opens, not } = coverage();
  const known = new Set([...done.keys(), ...opens.keys(), ...not.keys()]);
  assert.deepEqual(live.filter((r) => !known.has(r)), [], "without an action in the chat (add a line to brain/coverage.js)");
  assert.deepEqual([...known].filter((r) => !live.includes(r) && !r.startsWith("/")), [], "a line whose address is gone");
  assert.equal(done.size + opens.size + not.size, known.size, "an address stands twice");
  // most of the trading desk is done in the chat itself, not by a link
  const desk = live.filter((r) => /(^| )(trading|market|chattrade|autopilot|daypicks|picks|ten|scanner|setups)\b/.test(r) && !/journal|learn|train/.test(r));
  const here = desk.filter((r) => done.has(r)).length;
  assert.ok(here / desk.length > 0.75, `${here} of ${desk.length}`);
});

test("every action, screen, setting and job named there exists and can be said", () => {
  const { done, opens } = coverage();
  for (const a of new Set(done.values())) assert.ok(REGISTRY[a], `no action ${a}`);
  for (const o of new Set(opens.values())) assert.ok(SCREENS[/** @type {keyof typeof SCREENS} */ (o.split(" ")[1])], `no screen ${o}`);
  const { done: d } = coverage();
  for (const s of SETTINGS) {
    assert.ok(d.has(`${s.put[0]} ${s.put[1]}`), `${s.id} is written where nothing is`);
    assert.ok(d.has(s.get) || coverage().not.has(s.get), `${s.id} is read where nothing is`);
  }
  for (const j of JOBS) assert.ok(d.has(`POST ${j.post}`), `${j.id} starts nothing`);
});

test("each setting and job is found by each of its names, in every script", () => {
  const index = { phrases: new Map(), words: new Map() };
  for (const s of SETTINGS) for (const n of s.names.split(",")) {
    const r = parse(`${n} dikhao`, {}, /** @type {any} */ (index));
    assert.deepEqual([r.action, r.input?.setting], ["setting.show", s.id], n);
  }
  for (const j of JOBS) for (const n of j.names.split(",")) {
    const r = parse(n, {}, /** @type {any} */ (index));
    assert.deepEqual([r.action, r.input?.job], ["job.run", j.id], n);
  }
});

test("a setting holds only what it may, and says when a change takes protection away", () => {
  const of = (/** @type {string} */ id) => surely(SETTINGS.find((s) => s.id === id));
  assert.equal(valueFor(of("trail.distance"), 0.6), 0.6);
  assert.equal(valueFor(of("trail.distance"), 50), undefined);
  assert.equal(valueFor(of("desk.squareoff"), 2.5), undefined);
  assert.equal(valueFor(of("schedule.off"), "25:10"), undefined);
  assert.equal(valueFor(of("tell.stops"), "yes"), undefined);
  assert.equal(loosens(of("shield.day"), 2, 3), true);
  assert.equal(loosens(of("shield.day"), 2, 1), false);
  assert.equal(loosens(of("desk.squareoff"), 5, 2), true);
  assert.equal(loosens(of("tell.risk"), true, false), true);
  assert.equal(loosens(of("look.motion"), true, false), false);
  assert.equal(shown(of("desk.paper"), 100000), "₹1,00,000");
});
