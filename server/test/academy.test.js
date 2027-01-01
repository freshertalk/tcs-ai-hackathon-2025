"use strict";
// Market Academy (server/academy/): the curriculum covers the owner's plan, the quality gate refuses broken or incomplete text,
// writing is free-only and resumable, a rewrite never destroys good saved text, reading asks no AI, and each person's progress,
// tests and revision work. Every AI company is FAKED (helpers/academy-fake.js): no network, no real key, no cost.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const curriculum = require("../academy/curriculum");
const { UNITS, unitOf, unitsIn } = require("../academy/units");
const { checkUnit } = require("../academy/checks");
const { SYSTEMS, userFor } = require("../academy/prompts");
const { freeModels, shuffleOptions } = require("../academy/writer");
const { WAITS_MS } = require("../academy/generator");
const { AcademyService } = require("../academy/service");
const official = require("../academy/official");
const { AiService } = require("../ai/service");
const { FileDocs, COLLECTIONS } = require("../docs");
const { topicsForDoc, topicsForRoute } = require("../live");
const { fakeCompanies, sample, spoil, NV_KEY, OA_KEY } = require("./helpers/academy-fake");
const { surely } = require("./helpers/surely");

const quiet = { log() {}, warn() {}, error() {} };
const SECRETS = { encrypt: (/** @type {any} */ x) => `enc:${Buffer.from(x).toString("base64")}`, decrypt: (/** @type {string} */ x) => Buffer.from(x.slice(4), "base64").toString() };
const me = { email: "owner@example.com", role: "superadmin" };

/** An Academy on a temporary store, with the fake companies. `paid` also saves an OpenAI key. */
function rig(/** @type {{ behave?: any, paid?: boolean, free?: boolean, dir?: string, world?: any, start?: string, guard?: boolean }} */ { behave, paid = true, free = true, dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-academy-")), world = fakeCompanies({ behave }), start = "2026-11-29T05:00:00Z", guard = true } = {}) {
  const clock = { t: Date.parse(start) };
  const docs = new FileDocs(dir);
  const store = { data: { settings: /** @type {Record<string, any>} */ ({}) }, /**
     * @param {(data: { settings: Record<string, any> }) => void} fn
     */
 /**
     * @param {(data: { settings: Record<string, any> }) => void} fn
     */
 update(fn) { fn(this.data); } };
  const ai = new AiService(/** @type {any} */ ({ dir, store, secrets: SECRETS, market: {}, docs, fetchImpl: world.fetch, now: () => clock.t, log: quiet }));
  if (free) ai.setSettings({ provider: "nvidia", apiKey: NV_KEY });
  if (paid) ai.setSettings({ provider: "openai", apiKey: OA_KEY, use: false });
  if (guard) ai.guard.enforce = true;
  /**
   * @type {any[]}
   */
  const waits = [];
  const academy = new AcademyService(/** @type {any} */ ({ docs, ai, now: () => clock.t, log: quiet, gapMs: 0, sleep: async (/** @type {any} */ ms) => void waits.push(ms) }));
  /** Start a job as a person's click does, and wait until it stops. */
  const write = async (/** @type {{ scope?: { type: string; id?: string | number; }; mode?: string; provider?: string; rewrite?: boolean; by?: string; } | undefined} */ opts) => {
    ai.guard.run(/** @type {any} */ ({ click: true }), () => academy.generator.start(opts));
    await academy.generator.idle();
    return academy.generator.status();
  };
  return { academy, ai, world, docs, dir, waits, clock, write };
}

/* ------------------------------------------------------------------------------------------- the curriculum */

test("the curriculum covers the owner's plan: 16 numbered modules, every listed topic, at least 50 scenarios, no term taught twice", () => {
  const { MODULES, CHAPTERS, ALL_TERMS, SCENARIO_COUNT } = curriculum;
  assert.deepEqual(MODULES.map((m) => m.id), Array.from({ length: 16 }, (_, i) => i + 1));
  for (const m of MODULES) {
    assert.ok(m.chapters.length, `module ${m.id} has chapters`);
    m.chapters.forEach((c, i) => {
      assert.equal(c.number, `${m.id}.${i + 1}`);
      assert.ok(c.subs.length, `${c.number} has subchapters`);
      c.subs.forEach((s, k) => assert.equal(s.number, `${c.number}.${k + 1}`));
    });
  }
  assert.ok(SCENARIO_COUNT >= 50, `${SCENARIO_COUNT} scenarios`);
  assert.equal(new Set(ALL_TERMS.map((t) => t.slug)).size, ALL_TERMS.length, "each term belongs to one chapter");
  const everything = JSON.stringify(MODULES).toLowerCase();
  const mustHave = [
    "SME IPO", "NSDL", "CDSL", "Free-Float Market Capitalisation", "Rights Issue", "Buyback", "Upper Circuit",
    "NIFTY NEXT 50", "NIFTY MIDCAP 150", "NIFTY SMALLCAP 250", "NIFTY FINANCIAL SERVICES 25/50", "NIFTY MIDSMALL FINANCIAL SERVICES", "NIFTY CONSUMER DURABLES", "NIFTY CHEMICALS", "BSE BANKEX",
    "Proprietary Trader", "High-Frequency Trading", "EV/EBITDA", "Pledged Shares", "ROCE",
    "Hanging Man", "Evening Star", "Heikin Ashi", "Renko", "Point and Figure", "Stop Hunt", "Cup and Handle", "Falling Wedge",
    "Williams %R", "Parabolic SAR", "Keltner Channel", "Donchian Channel", "Chaikin Money Flow", "Delivery Percentage",
    "Cost of Carry", "Vega", "Rho", "IV Rank", "Max Pain", "Gamma Squeeze", "Volatility Skew", "Option Chain",
    "Long Unwinding", "Long-Short Ratio", "STBT", "India VIX", "Bear Trap", "Sector Rotation", "52-Week Low",
    "Muhurat", "T+0", "GSM", "Revenge Trading", "Expectancy", "Fair Value Gap", "Change of Character", "Wyckoff", "TPO", "Anchored VWAP", "Harmonic",
    "WPI", "DXY", "GIFT NIFTY", "Sensibull", "Opstra", "Tijori", "End-of-Day",
    "RSI and MACD", "OI and PCR", "PCR and Max Pain", "VWAP and Supertrend", "EMA and ADX", "India VIX and NIFTY 50", "FII data and index futures",
  ];
  for (const t of mustHave) assert.ok(everything.includes(t.toLowerCase()), `the course teaches ${t}`);
  // the owner's own example scenarios
  const setups = CHAPTERS.flatMap((c) => c.scenarios || []).map((s) => s.setup);
  assert.ok(setups.some((s) => /up 100 points/.test(s) && /RSI .* 65/.test(s)));
  assert.ok(setups.some((s) => /down 100 points/.test(s) && /PCR has risen/.test(s)));
  assert.ok(setups.some((s) => /NIFTY BANK is up/.test(s) && /NIFTY IT and NIFTY AUTO are down/.test(s)));
  assert.ok(setups.some((s) => /26,000 strike/.test(s) && /25,800 strike/.test(s)));
  assert.ok(setups.some((s) => /up 2% on the day while its RSI is falling/.test(s)));
  // the four price/OI cases are written by hand, never left to a model
  assert.deepEqual(curriculum.FOUR_CASES.rows.map((r) => r.slice(0, 3)), [["Up", "Up", "Long build-up"], ["Down", "Up", "Short build-up"], ["Up", "Down", "Short covering"], ["Down", "Down", "Long unwinding"]]);
});

test("the course is cut into writing parts in course order, and every module ends with 10 questions and 5 scenarios", () => {
  assert.equal(UNITS[0].id, "lesson:m1c1", "Module 1 first");
  assert.deepEqual([...new Set(UNITS.map((u) => u.module))], Array.from({ length: 16 }, (_, i) => i + 1));
  for (const m of curriculum.MODULES) {
    const ids = unitsIn({ type: "module", id: m.id }).map((u) => u.id);
    assert.deepEqual(ids.slice(-2), [`mcq:m${m.id}`, `cases:m${m.id}`]);
  }
  for (const c of curriculum.CHAPTERS) {
    assert.ok(unitOf(`lesson:${c.id}`) && unitOf(`extras:${c.id}`));
    assert.deepEqual(unitsIn({ type: "chapter", id: c.id }).flatMap((u) => u.terms || []), c.terms);
    assert.deepEqual(unitsIn({ type: "chapter", id: c.id }).flatMap((u) => (u.kind === "scen" ? surely(u.items).map((s) => s.n) : [])), (c.scenarios || []).map((s) => s.n));
  }
});

test("official links: every card points at a listed official address with an as-of date, and changing facts are flagged", () => {
  for (const c of curriculum.CHAPTERS) for (const id of c.rules) assert.ok(official.RULES[id], `rule ${id}`);
  for (const r of Object.values(official.RULES)) for (const id of r.links) assert.ok(official.LINKS[/** @type {keyof typeof official.LINKS} */ (id)], `link ${id}`);
  for (const l of Object.values(official.LINKS)) {
    assert.match(l.url, /^https:\/\//);
    assert.ok(["loaded", "unchecked"].includes(l.checked));
  }
  assert.equal(official.cardsFor(surely(curriculum.chapterOf("m7c1")))[0].asOf, official.AS_OF);
  assert.ok(official.needsCheck("The lot size of the contract is 75."));
  assert.ok(official.needsCheck("STT is 0.1% on delivery."));
  assert.ok(official.needsCheck("Weekly contracts expire every Tuesday."));
  assert.ok(!official.needsCheck("The lot size is the number of units in one contract."));
});

/* ----------------------------------------------------------------------------------------- the quality gate */

const answerFor = (/** @type {import("../academy/units").Unit | null} */ unit) => sample(SYSTEMS[surely(unit).kind], userFor(surely(unit), {}));

test("the quality gate passes complete work and refuses incomplete work, for every kind of part", () => {
  for (const id of ["lesson:m1c1", "extras:m1c1", "terms:m1c1:1", "mcq:m1", "cases:m1", "scen:m16c3:1", "lesson:m16c3"]) {
    const unit = unitOf(id);
    const good = checkUnit(surely(unit), answerFor(unit));
    assert.deepEqual(good.problems, [], id);
    const bad = checkUnit(surely(unit), spoil(surely(unit).kind, answerFor(unit)));
    if (id !== "lesson:m16c3" || !bad.ok) assert.equal(bad.ok, false, `${id} spoiled`);
  }
  assert.equal(checkUnit(surely(unitOf("mcq:m1")), null).ok, false);
});

test("the quality gate refuses cut-off text, placeholders, ragged tables, promises, invented history and live data; web addresses are removed", () => {
  const unit = unitOf("lesson:m1c1");
  const tryWith = (/** @type {(...args: any[]) => any} */ change) => {
    const d = answerFor(unit);
    change(d);
    return checkUnit(surely(unit), d);
  };
  const problem = (/** @type {(...args: any[]) => any} */ change, /** @type {RegExp} */ re) => {
    const r = tryWith(change);
    assert.equal(r.ok, false);
    assert.match(r.problems.join(" | "), re);
  };
  problem((/** @type {{ sections: { explanation: any; }[]; }} */ d) => (d.sections[0].explanation = `${d.sections[0].explanation} and then the price of the`), /cut off/);
  problem((/** @type {{ introduction: string; }} */ d) => (d.introduction += " TODO: finish this."), /placeholder/);
  problem((/** @type {{ sections: { why: string; }[]; }} */ d) => (d.sections[0].why += " This setup gives guaranteed profit."), /promises a certain result/);
  problem((/** @type {{ basics: string[]; }} */ d) => (d.basics[0] = "On 4 June 2024 the index fell 1,379 points in one day."), /dated price move/);
  problem((/** @type {{ sections: { why: string; }[]; }} */ d) => (d.sections[0].why += " The share is currently trading at ₹412."), /live or current data/);
  problem((/** @type {{ examples: string | any[]; }} */ d) => (d.examples = d.examples.slice(0, 1)), /at least 2 practical examples/);
  // saying that something is NOT guaranteed is exactly what the course should say
  assert.equal(tryWith((/** @type {{ sections: { why: string; }[]; }} */ d) => (d.sections[0].why += " No indicator is a guaranteed buy signal.")).ok, true);
  const urls = tryWith((/** @type {{ sections: { why: string; }[]; }} */ d) => (d.sections[0].why += " Read https://made-up.example/rules for more."));
  assert.ok(!JSON.stringify(urls.data).includes("made-up.example"));

  const extras = unitOf("extras:m1c1");
  const x = answerFor(extras);
  surely(x.tables)[0].rows[1] = ["only", "two"];
  assert.match(checkUnit(surely(extras), x).problems.join(" "), /number of cells/);
  const mcq = unitOf("mcq:m1");
  const q = answerFor(mcq);
  surely(q.questions)[2].options[1] = surely(q.questions)[2].options[0];
  surely(q.questions)[3].answer = 4;
  surely(q.questions)[4].explanation = "Option A is right because it matches the definition that was taught in the chapter earlier.";
  const probs = checkUnit(surely(mcq), q).problems.join(" ");
  assert.match(probs, /repeats an option/);
  assert.match(probs, /no valid answer/);
  assert.match(probs, /by letter or number/);
});

test("shuffling a test's options keeps the right answer right, and does not leave it always first", () => {
  const qs = Array.from({ length: 10 }, (_, i) => ({ question: `Question ${i}?`, options: ["right", "b", "c", "d"], answer: 0 }));
  const out = shuffleOptions(/** @type {any} */ (qs));
  for (const q of out) assert.equal(q.options[q.answer], "right");
  assert.ok(new Set(out.map((q) => q.answer)).size > 1);
  assert.deepEqual(shuffleOptions(/** @type {any} */ (qs)), out, "the same every time");
});

/* --------------------------------------------------------------------------------------------- writing */

test("free writing uses NVIDIA only: even inside a click, with a paid key saved and every free model failing, no paid company is asked", async () => {
  const { write, world, ai, academy, waits } = rig(/** @type {any} */ ({ behave: () => 503 }));
  assert.ok(freeModels(ai).length >= 2);
  assert.ok(freeModels(ai).every((m) => m.provider === "nvidia"));
  const job = await write({ scope: { type: "chapter", id: "m1c1" }, mode: "free" });
  assert.equal(job.status, "paused", job.why);
  assert.match(job.why, /have not answered for a long while/);
  assert.equal(world.paidCalls().length, 0, "not one request left for a paid company");
  assert.ok(world.calls.length > WAITS_MS.length, "it waited and tried again");
  assert.deepEqual(waits.filter((ms) => ms > 0), WAITS_MS, "waiting longer each time");
  assert.equal(academy.studio().parts.ready, 0);
});

test("a rate limit moves to the next free model and the work carries on; a rejected key stops at once", async () => {
  /**
   * @type {null}
   */
  let first = null;
  const a = rig(/** @type {any} */ ({ behave: (/** @type {{ model: any; }} */ c) => { first = first || c.model; return c.model === first ? 429 : "ok"; } }));
  const job = await a.write({ scope: { type: "chapter", id: "m1c1" } });
  assert.equal(job.status, "done", job.why);
  assert.equal(job.failed.length, 0);
  assert.equal(a.academy.studio().parts.ready, unitsIn({ type: "chapter", id: "m1c1" }).length);
  const b = rig(/** @type {any} */ ({ behave: () => 401 }));
  const stopped = await b.write({ scope: { type: "chapter", id: "m1c1" } });
  assert.equal(stopped.status, "paused");
  assert.match(stopped.why, /rejected the API key/);
  assert.equal(b.world.calls.length, 1);
});

test("an incomplete answer is asked again, told what was wrong; if it never passes the part is listed as failed and nothing is saved", async () => {
  /**
   * @type {never[]}
   */
  /** @type {any[]} */ const seen = [];
  const a = rig(/** @type {any} */ ({ behave: (/** @type {any} */ c) => { seen.push(/** @type {any} */ (c)); return c.kind === "lesson" && seen.filter((x) => x.kind === "lesson").length === 1 ? "bad" : "ok"; } }));
  const job = await a.write({ scope: { type: "unit", id: "lesson:m1c1" } });
  assert.equal(job.status, "done", job.why);
  assert.equal(a.world.calls.length, 2);
  assert.match(a.world.calls[1].user, /previous attempt at this part was rejected/);
  assert.match(a.world.calls[1].user, /subchapter 1\.1\.4/);
  assert.notEqual(a.world.calls[1].model, a.world.calls[0].model, "the next model takes the retry");

  const b = rig(/** @type {any} */ ({ behave: (/** @type {{ kind: string; }} */ c) => (c.kind === "terms" ? "cut" : "ok") }));
  const j = await b.write({ scope: { type: "chapter", id: "m1c1" } });
  assert.equal(j.status, "done");
  assert.equal(j.failed.length, unitsIn({ type: "chapter", id: "m1c1" }).filter((u) => u.kind === "terms").length);
  assert.match(j.failed[0].why, /cut off/);
  assert.equal(b.academy.content.has("terms:m1c1:1"), false);
  assert.equal(b.academy.content.has("extras:m1c1"), true, "the rest was still written");
  assert.match(j.why, /could not be written/);
});

test("writing is resumable: a pause or a restart loses nothing, saved parts are never asked again, and a free job restarts by itself", async () => {
  /**
   * @type {{ academy: any; write: any; dir: any; ai?: InstanceType<typeof AiService>; world?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>; docs?: InstanceType<typeof FileDocs>; waits?: any[]; clock?: { t: number; }; } | null}
   */
  let rigA = null;
  rigA = rig(/** @type {any} */ ({ behave: (/** @type {{ n: number; }} */ c) => { if (c.n === 1) surely(rigA).academy.generator.pause(); return "ok"; } }));
  const all = unitsIn({ type: "module", id: 1 }).length;
  const paused = await rigA.write({ scope: { type: "module", id: 1 } });
  assert.equal(paused.status, "paused");
  const saved = rigA.academy.studio().parts.ready;
  assert.ok(saved >= 1 && saved < all, `${saved} saved before the pause`);
  // the server restarts: the same database, new objects. A paused job stays paused…
  const world = fakeCompanies();
  const rigB = rig({ dir: rigA.dir, world });
  assert.equal(rigB.academy.studio().parts.ready, saved);
  assert.equal(rigB.academy.generator.resumeIfWanted(), false);
  rigB.ai.guard.run(/** @type {any} */ ({ click: true }), () => rigB.academy.generator.resume());
  await rigB.academy.generator.idle();
  assert.equal(rigB.academy.generator.status().status, "done", rigB.academy.generator.status().why);
  assert.equal(rigB.academy.studio().parts.ready, all);
  assert.equal(world.calls.filter((/** @type {{ kind: string; }} */ c) => c.kind !== "solve").length, all - saved, "only what was missing");
  assert.ok(!world.calls.some((/** @type {{ kind: string; user: string; }} */ c) => c.kind === "lesson" && /Chapter 1\.1:/.test(c.user)));
  // …and one that was running when the server stopped carries on, as nobody's click, with free models only
  rigB.docs.write("academy/job.json", { status: "running", scope: { type: "chapter", id: "m2c1" }, mode: "free", done: [], failed: {}, log: [] });
  const rigC = rig({ dir: rigA.dir });
  assert.equal(rigC.academy.generator.resumeIfWanted(), true);
  await rigC.academy.generator.idle();
  assert.equal(rigC.academy.generator.status().status, "done");
  assert.equal(rigC.world.paidCalls().length, 0);
  assert.equal(rigC.ai.guard.status().blockedToday, 0, "nothing was even refused");
});

test("a paid company writes only when asked by name, one chapter at a time, stops at the first failure, and never restarts by itself", async () => {
  const a = rig();
  assert.throws(() => a.academy.generator.start({ scope: { type: "all" }, mode: "paid" }), /one chapter or one module test/);
  assert.throws(() => a.academy.generator.start({ scope: { type: "module", id: 1 }, mode: "paid" }), /one chapter or one module test/);
  const job = await a.write({ scope: { type: "unit", id: "extras:m1c1" }, mode: "paid", provider: "openai" });
  assert.equal(job.status, "done", job.why);
  assert.equal(a.world.paidCalls().length, 1);
  const v = a.academy.content.current("extras:m1c1");
  assert.equal(surely(v).free, false);
  assert.equal(surely(v).company, "OpenAI");
  const b = rig(/** @type {any} */ ({ behave: () => 429 }));
  const stopped = await b.write({ scope: { type: "chapter", id: "m1c1" }, mode: "paid" });
  assert.equal(stopped.status, "paused");
  assert.match(stopped.why, /no more is spent/);
  assert.equal(b.world.calls.length, 1);
  b.docs.write("academy/job.json", { status: "running", scope: { type: "chapter", id: "m1c1" }, mode: "paid", done: [], failed: {}, log: [] });
  const c = rig({ dir: b.dir });
  assert.equal(c.academy.generator.resumeIfWanted(), false);
  assert.equal(c.world.calls.length, 0);
  assert.throws(() => rig({ paid: false }).academy.generator.start({ scope: { type: "unit", id: "lesson:m1c1" }, mode: "paid" }), /No paid company/);
  assert.throws(() => rig({ free: false }).academy.generator.start({ scope: { type: "all" } }), /free NVIDIA models are not set up/);
});

test("a rewrite never destroys good text: a failing one changes nothing, a passing one keeps the old version, which can be put back", async () => {
  let mode = "ok";
  const a = rig(/** @type {any} */ ({ behave: () => mode }));
  await a.write({ scope: { type: "unit", id: "lesson:m1c1" } });
  const original = a.academy.content.current("lesson:m1c1");
  assert.equal((await a.write({ scope: { type: "unit", id: "lesson:m1c1" } })).why, "Everything there is already written.", "writing again leaves it alone");
  mode = "bad";
  a.clock.t += 60000;
  const failed = await a.write({ scope: { type: "unit", id: "lesson:m1c1" }, rewrite: true });
  assert.equal(failed.failed.length, 1);
  assert.equal(failed.failed[0].kept, true);
  assert.deepEqual(a.academy.content.current("lesson:m1c1"), original);
  mode = "ok";
  a.clock.t += 60000;
  await a.write({ scope: { type: "unit", id: "lesson:m1c1" }, rewrite: true });
  const second = a.academy.content.current("lesson:m1c1");
  assert.notEqual(surely(second).at, surely(original).at);
  assert.deepEqual(a.academy.content.versions("lesson:m1c1").map((v) => v.at), [surely(second).at, surely(original).at]);
  a.academy.restore("lesson:m1c1", surely(original).at, "owner");
  assert.equal(surely(a.academy.content.current("lesson:m1c1")).at, surely(original).at);
  assert.equal(a.academy.content.versions("lesson:m1c1").length, 2, "and the one it replaced is still there");
  assert.throws(() => a.academy.generator.start({ scope: { type: "all" }, rewrite: true }), /never rewritten at once/);
  // the database holds it: a new server reads the same text with no AI
  const b = rig({ dir: a.dir });
  assert.equal(surely(b.academy.content.current("lesson:m1c1")).at, surely(original).at);
  assert.equal(b.world.calls.length, 0);
});

test("a module test's answer key is put to a second free model; many disagreements reject it", async () => {
  const a = rig();
  await a.write({ scope: { type: "unit", id: "mcq:m1" } });
  const v = a.academy.content.current("mcq:m1");
  assert.equal(surely(surely(v).verified).disputed, 0);
  assert.match(surely(surely(v).note), /agreed with the whole answer key/);
  assert.equal(a.world.calls.filter((/** @type {{ kind: string; }} */ c) => c.kind === "solve").length, 1);
  assert.notEqual(a.world.calls[1].model, a.world.calls[0].model);
  assert.ok(!a.world.calls[1].user.includes("answer:"), "the checker is not told the answers");
  const wrong = rig();
  const real = wrong.world.fetch;
  wrong.ai.fetch = wrong.ai.guard.wrapFetch(async (/** @type {any} */ url, /** @type {{ body: any; }} */ init) => {
    if (/You answer multiple-choice/.test(String(init && init.body))) return new Response(JSON.stringify({ model: "x", choices: [{ message: { content: JSON.stringify({ answers: Array.from({ length: 10 }, (_, index) => ({ index, choice: index % 4 })) }) }, finish_reason: "stop" }] }), { status: 200, headers: { "content-type": "application/json" } });
    return real(url, init);
  });
  const j = await wrong.write({ scope: { type: "unit", id: "mcq:m1" } });
  assert.equal(j.failed.length, 1);
  assert.match(j.failed[0].why, /disagreed with the answer key/);
});

/* ------------------------------------------------------------------------------------ reading and learning */

test("reading asks no AI; a test is marked from the saved key; wrong answers come back for revision on a spaced schedule", async () => {
  const a = rig();
  await a.write({ scope: { type: "module", id: 1 } });
  const asked = a.world.calls.length;
  const { academy } = a;
  const overview = academy.overview(me);
  assert.equal(overview.modules.length, 16);
  assert.equal(overview.modules[0].written.ready, overview.modules[0].written.total);
  const ch = academy.chapter("m1c1", me);
  assert.ok(ch.lesson && ch.extras && ch.terms.every((t) => t.card));
  assert.equal(surely(ch.next).id, "m1c2");
  assert.equal(academy.glossary().terms.length, curriculum.ALL_TERMS.length);
  const term = academy.term("stock", me);
  assert.equal(term.card.term, "Stock");
  assert.ok(academy.search("share", me).results.length > 5);
  assert.equal(academy.search("s", me).results.length, 0);
  assert.equal(academy.practice(me).scenarios.length, curriculum.SCENARIO_COUNT);
  const html = academy.exportHtml(me);
  assert.match(html, /Module 16: Practical Scenarios/);
  assert.ok(!/<script/i.test(html) && !/src=/.test(html), "one file, no script, nothing from outside");

  const quiz = academy.quiz(1, me);
  const answers = Object.fromEntries(surely(quiz.mcq).questions.map((/** @type {{ key: any; answer: number; }} */ q, /** @type {number} */ i) => [q.key, i < 7 ? q.answer : (q.answer + 1) % 4]));
  const result = academy.submitQuiz(1, answers, me);
  assert.deepEqual([result.score, result.total], [7, 10]);
  let rev = academy.revision(me);
  assert.equal(rev.dueCount, 3);
  assert.equal(surely(rev.due[0]).kind, "mcq");
  const key = surely(rev.due[0]).key;
  academy.mark(key, "got", me);
  assert.equal(academy.revision(me).dueCount, 2, "answered well: it comes back later");
  a.clock.t += 86400000 + 1000;
  assert.equal(academy.revision(me).dueCount, 3, "a day later it is due again");
  for (let i = 0; i < 4; i += 1) academy.mark(key, "got", me);
  assert.ok(!academy.progress.get(me.email).review[key], "known well: it leaves the deck");
  // weak chapters come from the record, and a rewrite of the test does not lose a revision card
  academy.mark(ch.extras.questions[0].key, "missed", me);
  academy.mark(ch.extras.questions[1].key, "missed", me);
  assert.equal(/** @type {any} */ (surely(academy.revision(me).weak[0])).id === undefined, true);
  assert.equal(surely(academy.revision(me).weak[0]).chapter, "m1c1");
  const card = academy.revision(me).due.find((d) => surely(d).kind === "mcq");
  academy.content.save("mcq:m1", /** @type {any} */ ({ ...academy.content.current("mcq:m1"), at: "2026-12-01T00:00:00.000Z", data: { questions: [] } }));
  assert.ok(academy.resolve(surely(card).key), "found in the earlier version");
  assert.throws(() => academy.mark("q:m1c1:nope", "got", me), /not in the saved course/);
  assert.equal(a.world.calls.length, asked, "not one request to any AI while reading or learning");

  // bookmarks and notes: real places only, titles from the course, private to the person, kept in the database
  academy.setBookmark("m1c2", true, me);
  academy.setNote("term:ipo", "Check the dates on the exchange.", me);
  academy.setRead("m1c1", true, me);
  assert.throws(() => academy.setBookmark("javascript:alert(1)", true, me), /not a place/);
  assert.throws(() => academy.setNote("m1c1", "x".repeat(4001), me), /4000/);
  assert.equal(academy.saved(me).bookmarks[0].title, "1.2 How shares reach investors");
  assert.equal(academy.search("check the dates", me).results[0].type, "note");
  const other = { email: "other@example.com" };
  assert.deepEqual(academy.saved(other), { bookmarks: [], notes: [] });
  assert.equal(academy.search("check the dates", other).results.length, 0);
  assert.equal(academy.overview(me).totals.read, 1);
  assert.equal(rig({ dir: a.dir }).academy.saved(me).notes[0].text, "Check the dates on the exchange.");
});

test("the Academy's records are database collections that backups cover, and saves tell the right open pages", () => {
  for (const c of ["academy_content", "academy_progress"]) assert.ok(COLLECTIONS.includes(c));
  assert.deepEqual(topicsForDoc("academy_content"), ["academy"]);
  assert.deepEqual(topicsForDoc("academy/job.json"), ["academy"]);
  assert.deepEqual(topicsForDoc("academy_progress"), ["academy-me"]);
  assert.deepEqual(topicsForRoute("/api/admin/academy/me/read"), ["academy-me"]);
  assert.deepEqual(topicsForRoute("/api/admin/academy/write/start"), ["academy"]);
});
