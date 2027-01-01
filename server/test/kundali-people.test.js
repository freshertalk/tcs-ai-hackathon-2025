"use strict";
// Kundalis made on the page: the form's checks, the reading by an AI (a stand-in here), what is sent to it, what is refused
// from it, and who may use the routes. No network.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { FileDocs } = require("../docs");
const { People, PeopleError, readInput, withReading, NAME } = require("../kundali-people");
const { PARTS, SYSTEM, factsOf, taskOf, wrongClaims, tidy, hindiShare } = require("../jyotish/reader");
const { buildChart } = require("../jyotish/chart");
const { explain } = require("../jyotish/explain");
const { AiError, AiClient } = require("../ai/client");
const { providerOf } = require("../ai/providers");
const { surely } = require("./helpers/surely");

const NOW = Date.parse("2026-12-29T15:00:00Z");
const FORM = { name: "परीक्षण व्यक्ति", gender: "पुरुष", date: "1987-08-14", time: "06:20", timeKind: "exact", place: { name: "वाराणसी, उत्तर प्रदेश", lat: 25.3167, lon: 83.0104, zone: "Asia/Kolkata" }, marital: "विवाहित", work: "अध्यापक", concerns: ["ऋण मुक्ति", "कुछ और"], questions: ["ऋण कब तक उतरेगा?", ""] };
const HINDI = "इस कुंडली में ग्रहों की स्थिति परिश्रम और धैर्य से उन्नति का संकेत देती है और नियमित बचत से आर्थिक आधार दृढ़ होता है। ";

/**
 * An answer of the asked shape, in Hindi, with the keys the data holds.
 * @param {{ type: string; items: any; properties: { [s: string]: any; } | ArrayLike<any>; }} schema
 * @param {{ [x: string]: any; }} facts
 * @returns {any} the JSON the schema asks for
 */
function answer(schema, facts, word = HINDI, at = "") {
  if (schema.type === "string") return word.repeat(2).trim();
  if (schema.type === "array") {
    const from = { antar: "aagami_antardasha", varsh: "agle_barah_mahine", gochar: "gochar", yog: "yog", dosh: "dosh", grah: "upay_ke_grah", uttar: "prashna" }[at];
    if (from) return (facts[from] || []).map((/** @type {{ key: any; }} */ x) => ({ ...answer(schema.items, facts, word), key: x.key }));
    return [answer(schema.items, facts, word), `${answer(schema.items, facts, word)} दूसरा।`];
  }
  return Object.fromEntries(Object.entries(schema.properties).map(([k, s]) => [k, answer(s, facts, word, k)]));
}
/**
 * @param {(...args: any[]) => any} reply
 */
function fakeAi(reply) {
  /**
   * @type {{ spec: any; req: any; }[]}
   */
  const asked = [];
  return {
    asked,
    engine: {
      client: (/** @type {{ model: any; }} */ spec) => ({
        ask: async (/** @type {{ user: string; schema: any; }} */ req) => {
          asked.push({ spec, req });
          const facts = JSON.parse(req.user.split("\n")[1]);
          return { data: await reply({ req, facts, n: asked.length, make: (/** @type {string | undefined} */ w) => answer(req.schema, facts, w) }), usage: { input: 10000, output: 7000 }, model: spec.model, servedBy: spec.model };
        },
      }),
    },
    _key: (/** @type {string} */ pid) => (["anthropic", "deepseek", "nvidia"].includes(pid) ? "key" : ""),
    // what the rest of the desk uses: a free company, and each company's bigger model. The Kundali follows neither.
    _provider: () => "nvidia",
    _modelOf: (/** @type {any} */ pid) => `${pid}-big`,
    modelsFor: (/** @type {any} */ pid) => [{ id: `${pid}-default`, name: "Default" }, { id: `${pid}-big`, name: "Big" }],
    validModel: (/** @type {any} */ pid, /** @type {string} */ id) => [`${pid}-default`, `${pid}-big`].includes(id),
  };
}
function make(reply = (/** @type {{ req: any, facts: any, n: number, make: (word?: string) => any }} */ { make: m }) => m()) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-people-"));
  const docs = new FileDocs(dir);
  let now = NOW;
  const ai = fakeAi(reply);
  /**
   * @type {number[]}
   */
  const waits = []; // how long each second try of a part was put off (nothing really waits here)
  const people = new People(/** @type {any} */ ({ docs, ai, now: () => (now += 1000), build: async (/** @type {import("../jyotish/chart").Shape3} */ b, /** @type {number} */ t) => buildChart(b, t), log: { error: () => {} }, wait: async (/** @type {number} */ ms) => void waits.push(ms) }));
  return { people, docs, ai, waits };
}

test("the form: what is missing or impossible is refused in Hindi, and what was not asked for is dropped", () => {
  const ok = readInput(FORM, NOW);
  assert.deepEqual([ok.ymd, ok.time, ok.timeKnown, ok.timeSure, ok.concerns, ok.questions], [[1987, 8, 14], "06:20", true, true, ["ऋण मुक्ति"], ["ऋण कब तक उतरेगा?"]]);
  const bad = (/** @type {{ name?: string; gender?: string; date?: string; time?: string; place?: import("../kundali-people").Place | { name: string; } | { lat: string; name: string; lon: number; zone: string; } | { zone: string; name: string; lat: number; lon: number; }; timeKind?: string; marital?: string | undefined; work?: string | undefined; concerns?: string[] | undefined; questions?: string[] | undefined; id?: string | undefined; read?: { provider: string; model: string; } | undefined; }} */ change, /** @type {RegExp} */ re) => assert.throws(() => readInput(/** @type {any} */ ({ ...FORM, ...change }), NOW), (e) => e instanceof PeopleError && re.test(e.message));
  bad({ name: " " }, /नाम/);
  bad({ gender: "x" }, /लिंग/);
  bad({ date: "2001-02-30" }, /तिथि/);
  bad({ date: "1899-01-01" }, /1900/);
  bad({ date: "2027-01-05" }, /भविष्य/);
  bad({ time: "25:10" }, /समय/);
  bad({ place: { name: "कहीं" } }, /स्थान/);
  bad({ place: { ...FORM.place, lat: "" } }, /स्थान/);
  bad({ place: { ...FORM.place, zone: "Asia/Nowhere" } }, /समय क्षेत्र/);
  assert.equal(readInput({ ...FORM, time: "", timeKind: "unknown" }, NOW).timeKnown, false);
  assert.equal(readInput({ ...FORM, name: "<b>राम</b>" }, NOW).name.includes("<"), false);
});

test("a Kundali is made without any AI, kept as a draft, saved by hand; only the last five drafts stay", async () => {
  const { people, docs, ai } = make();
  const id = await people.create(FORM, "owner@example.com");
  assert.equal(ai.asked.length, 0);
  let v = people.view(id);
  assert.deepEqual([v.saved, v.chart.lagna.sign, v.reading.running, v.reading.parts.length], [false, 5, false, 6]);
  people.save(id, { saved: true, name: "नया नाम" });
  v = people.view(id);
  assert.deepEqual([v.saved, v.input.name, v.chart.person.name, v.chart.birth.rows[0]], [true, "नया नाम", "नया नाम", ["नाम", "नया नाम"]]);
  for (let i = 0; i < 8; i += 1) await people.create({ ...FORM, name: `मसौदा ${i}` });
  const list = people.list();
  assert.deepEqual([list.length, list.filter((x) => x.saved).length], [6, 1]);
  assert.equal(list[0].name, "मसौदा 7");
  // made again from corrected details: the same place in the list, the old reading gone
  await people.create({ ...FORM, id, date: "1990-01-15" });
  assert.deepEqual([people.view(id).saved, people.view(id).chart.birth.ymd], [true, [1990, 1, 15]]);
  people.remove(id);
  assert.throws(() => people.view(id), /नहीं है/);
  assert.equal(docs.items(NAME).length, 5);
});

test("the reading: six parts from the picked company and model, put where the page shows them; the person is not named to the AI", async () => {
  const { people, ai } = make();
  const id = await people.create(FORM);
  await people.read(id, { provider: "anthropic", model: "anthropic-big" });
  const v = people.view(id);
  assert.equal(ai.asked.length, 6);
  assert.ok(ai.asked.every((a) => a.spec.providerId === "anthropic" && a.spec.model === "anthropic-big" && a.req.system === SYSTEM));
  for (const a of ai.asked) assert.ok(!/परीक्षण व्यक्ति|वाराणसी|1987|06:20|25\.31|83\.01/.test(a.req.user), "no name, date, time or place of birth");
  assert.ok(ai.asked.some((a) => a.req.user.includes("ऋण कब तक उतरेगा?")));
  assert.deepEqual([v.reading.running, v.reading.company, v.reading.modelName, v.reading.parts.map((p) => p.state)], [false, "Anthropic", "Big", Array(6).fill("done")]);
  const c = v.chart;
  assert.ok(c.keyPoints.length && c.message && c.houses.every((/** @type {{ text: any; }} */ h) => h.text) && c.analysis.length >= 14);
  assert.ok(c.yogas.every((/** @type {{ detail: any; when: any; }} */ y) => y.detail && y.when) && c.remedies.every((/** @type {{ aacharan: string | any[]; }} */ r) => r.aacharan.length));
  assert.ok(c.dasha.detail.mo.md.length && c.dasha.detail.mo.ad.sa && c.dasha.detail.mo.ad.me, "the running mahadasha and its coming antardashas");
  assert.deepEqual([c.year.length, c.answers.length, c.answers[0].q], [4, 1, "ऋण कब तक उतरेगा?"]);
  assert.ok(c.gochar.rows[0].effect && c.steps.rin.length && c.sadhana.daily.length && c.sadhana.week.length === 7);
  // the figures themselves are the calculation's, whatever was written
  assert.deepEqual(c.planets, buildChart(readInput(FORM, NOW), NOW).planets);
  // the page's words are Hindi
  assert.ok(hindiShare(JSON.stringify(c.analysis.map((/** @type {{ paras: any; }} */ a) => a.paras))) > 0.99);
});

test("a part that fails says why in Hindi and is asked again alone; a rejected key stops the rest at once and no other company is asked", async () => {
  let down = true;
  const { people, ai, waits } = make(({ make: m, req }) => {
    if (down && req.schema.properties.dhan) throw new AiError("busy", "rate_limited", 429);
    return m();
  });
  const id = await people.create(FORM);
  await people.read(id, { provider: "anthropic" });
  let r = people.view(id).reading;
  assert.deepEqual(r.parts.map((p) => p.state), ["done", "failed", "done", "done", "done", "done"]);
  assert.match(surely(r.parts[1].message), /Anthropic ने अभी बहुत अनुरोध/);
  // a busy company is asked again twice, a little later each time, before the part is given up; always the same model
  assert.deepEqual(waits, [30000, 60000]);
  assert.equal(ai.asked.length, 8);
  assert.equal("free" in r, false, "no reading is a free one any more");
  down = false;
  const before = ai.asked.length;
  await people.read(id, /** @type {any} */ ({ provider: "anthropic", only: ["dhan"] }));
  r = people.view(id).reading;
  assert.equal(ai.asked.length, before + 1);
  assert.ok(r.parts.every((p) => p.state === "done"));

  // a whole new reading that is refused leaves the old one on the page, its dates still matched to its own day; what was spent adds up
  const old = people.view(id);
  down = true;
  await people.read(id, { provider: "anthropic" });
  const later = people.view(id);
  assert.equal(later.reading.parts[1].state, "failed");
  assert.equal(later.reading.parts[1].has, true);
  assert.deepEqual([later.chart.analysis.length, later.chart.year.length], [old.chart.analysis.length, 4]);

  const bad = make(() => {
    throw new AiError("no", "bad_key", 401);
  });
  const id2 = await bad.people.create(FORM);
  await bad.people.read(id2, { provider: "anthropic" });
  assert.ok(bad.ai.asked.length <= 2, "each lane meets the refusal once; the parts left are not sent");
  assert.deepEqual([...new Set(bad.ai.asked.map((a) => a.spec.providerId))], ["anthropic"], "the other companies with a key (a paid one, a free one) are never asked");
  assert.deepEqual(bad.waits, [], "a rejected key is not asked again");
  assert.ok(bad.people.view(id2).reading.parts.every((p) => p.state === "failed" && /Anthropic ने सहेजी हुई कुंजी \(API key\) अस्वीकार कर दी/.test(surely(p.message)) && /अपने-आप कुछ नहीं लिखवाया जाता/.test(surely(p.message))));
  assert.equal(bad.people.view(id2).reading.company, "Anthropic");
  assert.ok(bad.people.view(id2).chart.planets.length === 9, "the calculated Kundali stands");
  assert.throws(() => bad.people.read(id2, { provider: "nvidia" }), (e) => e instanceof PeopleError && e.code === "free_not_used" && /निःशुल्क मॉडल से नहीं/.test(e.message));
  for (const [x, re] of [[{ provider: "openai" }, /कुंजी/], [{ provider: "nobody" }, /कुंजी/], [{ provider: "anthropic", model: "other" }, /मॉडल/], [{ provider: "anthropic", only: ["none"] }, /भाग/]]) assert.throws(() => bad.people.read(id2, /** @type {any} */ (x)), (e) => e instanceof PeopleError && /** @type {import("./helpers/surely").Having<typeof re, "test">} */ (re).test(e.message));
});

test("what the AI writes is checked: a graha put in the wrong house is sent back, then taken out; English is asked again; dark words never reach the page", async () => {
  const c = buildChart(readInput(FORM, NOW), NOW);
  const right = "मंगल प्रथम भाव में है। चंद्रमा मीन राशि में है। गोचर में शनि दशम भाव में रहेगा।";
  assert.deepEqual(wrongClaims(right, c), []);
  assert.deepEqual(wrongClaims("मंगल आपकी कुंडली में सप्तम भाव में है। गुरु कर्क राशि में है।", c).map((w) => w.right), ["मंगल प्रथम भाव में है", "गुरु मेष राशि में है"]);

  const lie = `${HINDI}मंगल सप्तम भाव में है। `;
  const once = make(({ make: m, n }) => m(n === 1 ? lie : HINDI));
  const a = await once.people.create(FORM);
  await once.people.read(a, /** @type {any} */ ({ provider: "anthropic", only: ["ghar"] }));
  assert.equal(once.ai.asked.length, 2);
  assert.match(once.ai.asked[1].req.user, /सही: मंगल प्रथम भाव में है/);
  assert.ok(!JSON.stringify(once.people.view(a).chart.analysis).includes("सप्तम भाव में है"));

  const always = make(({ make: m }) => m(lie));
  const b = await always.people.create(FORM);
  await always.people.read(b, /** @type {any} */ ({ provider: "anthropic", only: ["ghar"] }));
  const v = always.people.view(b);
  assert.ok(!JSON.stringify(v.chart.analysis).includes("सप्तम भाव में है"));
  assert.match(v.chart.cautions.find((/** @type {{ title: string; }} */ x) => x.title === "फलादेश की जाँच").text, /वाक्य हटा/);

  const english = make(({ make: m, n }) => m(n === 1 ? "This chart shows steady growth through patient work and saving. " : HINDI));
  const e = await english.people.create(FORM);
  await english.people.read(e, /** @type {any} */ ({ provider: "anthropic", only: ["jeevan"] }));
  assert.equal(english.people.view(e).reading.parts[3].state, "done");
  const only = make(({ make: m }) => m("This chart shows steady growth through patient work and saving. "));
  const f = await only.people.create(FORM);
  await only.people.read(f, /** @type {any} */ ({ provider: "anthropic", only: ["jeevan"] }));
  assert.match(surely(only.people.view(f).reading.parts[3].message), /हिंदी/);

  /**
   * @type {string | any[]}
   */
  const gone = [];
  assert.equal(tidy("**धैर्य** रखें। इस वर्ष मृत्यु का योग है। महामृत्युंजय मंत्र का जप करें।", gone), "धैर्य रखें। महामृत्युंजय मंत्र का जप करें।");
  assert.equal(gone.length, 1);
});

test("a child is written of to the parents, without marriage, debts or trade; an unknown time asks for no houses", () => {
  const child = buildChart(readInput({ ...FORM, date: "2018-05-05" }, NOW), NOW);
  const f = factsOf(child, /** @type {any} */ (readInput({ ...FORM, date: "2018-05-05" }, NOW)), [2026, 12, 29]);
  const all = PARTS.map((p) => Object.keys(taskOf(p, f).schema.properties)).flat();
  assert.ok(all.includes("bachpan") && !["vivah", "santan", "rin", "vyapar", "rinmukti"].some((t) => all.includes(t)));
  const none = readInput({ ...FORM, time: "", timeKind: "unknown" }, NOW);
  const g = factsOf(buildChart(none, NOW), /** @type {any} */ (none), [2026, 12, 29]);
  assert.deepEqual([g.lagna, g.navansh, "bhav" in taskOf(PARTS[0], g).schema.properties], [undefined, undefined, false]);
});

test("a reading cut off by a restart is shown as stopped, not as running for ever; a chart taken away mid-way ends quietly", async () => {
  /** @type {((v?: unknown) => void) | undefined} */ let open;
  const gate = new Promise((r) => (open = r));
  const { people, docs, ai } = make(async ({ make: m }) => {
    await gate;
    return m();
  });
  const id = await people.create(FORM);
  const done = people.read(id, { provider: "anthropic" });
  assert.equal(people.view(id).reading.running, true);
  assert.throws(() => people.read(id, { provider: "anthropic" }), /पहले से/);
  await assert.rejects(people.create({ ...FORM, id }), /लिखा जा रहा है/);
  const after = new People({ docs, ai: /** @type {any} */ (ai), now: () => NOW, build: async (b, t) => buildChart(b, t) });
  assert.deepEqual([after.view(id).reading.running, after.view(id).reading.parts[0].state], [false, "stopped"]);
  people.remove(id);
  surely(open)();
  await done;
  assert.equal(docs.items(NAME).length, 0, "a removed Kundali does not come back with its last part");
});

test("the paid companies are offered, the ones without a key switched off; the choice is the Kundali's own, apart from the desk's", async () => {
  const { people, docs, ai } = make();
  const c = people.choices();
  assert.deepEqual(c.companies.map((x) => x.id), ["anthropic", "openai", "gemini", "deepseek", "moonshot"], "no free company is listed");
  assert.ok(c.companies.every((x) => !("free" in x) && x.models.every((m) => m.usd !== 0)));
  assert.deepEqual(c.companies.filter((x) => x.ready).map((x) => x.id), ["anthropic", "deepseek"]);
  // the desk uses a free company and each company's bigger model: the Kundali starts from its own first paid one
  assert.deepEqual([ai._provider(), ai._modelOf("anthropic")], ["nvidia", "anthropic-big"]);
  assert.deepEqual([c.provider, c.companies[0].model], ["anthropic", "anthropic-default"]);
  // what is picked for a Kundali is kept for the next one, per company, in the Kundali's own file
  const id = await people.create(FORM);
  await people.read(id, /** @type {any} */ ({ provider: "deepseek", model: "deepseek-big", only: ["saar"] }));
  const d = people.choices();
  assert.deepEqual([d.provider, surely(d.companies.find((x) => x.id === "deepseek")).model, d.companies[0].model], ["deepseek", "deepseek-big", "anthropic-default"]);
  assert.deepEqual(docs.read("kundali/ai.json"), { provider: "deepseek", models: { deepseek: "deepseek-big" } });
  // a press that names no model uses the Kundali's model for that company, never the desk's
  await people.read(id, /** @type {any} */ ({ provider: "deepseek", only: ["dhan"] }));
  await people.read(id, /** @type {any} */ ({ provider: "anthropic", only: ["ghar"] }));
  assert.deepEqual(ai.asked.map((a) => [a.spec.providerId, a.spec.model]), [["deepseek", "deepseek-big"], ["deepseek", "deepseek-big"], ["anthropic", "anthropic-default"]]);
  assert.deepEqual(new People(/** @type {any} */ ({ docs: { items: () => [] } })).choices(), { companies: [], provider: "" });
  assert.equal(typeof withReading, "function");
});

test("only the picked company and model write, the first time and when a part is asked again; a refusal is said, never handed on", async () => {
  let key = false;
  let hiccup = 1;
  const { people, docs, ai, waits } = make(({ make: m, req }) => {
    if (!key) throw new AiError("no", "bad_key", 401);
    if (req.schema.properties.dhan && hiccup-- > 0) throw new AiError("overloaded", "upstream", 502);
    return m();
  });
  const id = await people.create(FORM);
  await people.read(id, { provider: "anthropic", model: "anthropic-big" });
  let v = people.view(id);
  assert.ok(v.reading.parts.every((p) => p.state === "failed"), "nothing was written");
  assert.deepEqual([v.reading.provider, v.reading.model, v.reading.company, v.reading.note], ["anthropic", "anthropic-big", "Anthropic", ""]);
  assert.ok(v.chart.analysis.every((/** @type {{ src: string; }} */ a) => a.src === "शास्त्रीय नियम"), "the reading by rule stands in every part's place");
  // the key is put right: the parts left are asked of the same model, and a passing failure is asked again of it too
  key = true;
  await people.read(id, /** @type {any} */ ({ provider: "anthropic", model: "anthropic-big", only: v.reading.parts.map((p) => p.id) }));
  v = people.view(id);
  assert.ok(v.reading.parts.every((p) => p.state === "done"));
  assert.deepEqual(waits, [5000]);
  assert.ok(ai.asked.every((a) => a.spec.providerId === "anthropic" && a.spec.model === "anthropic-big"), "no request went to another company or model");
  assert.ok(v.chart.analysis.every((/** @type {{ src: string; }} */ a) => a.src === "एआई"));
  // every request forbids the company's own hand-over to another model; Claude is read by stream, with room to think
  assert.ok(ai.asked.every((a) => a.req.fallback === false && a.req.stream === true && a.req.limitMs > 0 && a.req.maxTokens === 48000 && a.req.effort === "high"));
  await people.read(id, /** @type {any} */ ({ provider: "deepseek", only: ["saar"] }));
  const other = ai.asked[ai.asked.length - 1];
  assert.deepEqual([other.req.fallback, other.req.stream, other.req.maxTokens], [false, undefined, Math.min(24000, surely(surely(providerOf("deepseek")).maxOut))]);

  // a Kundali from before: a free company had taken over. What it only tried is not shown as this page's attempt…
  const rec = () => docs.items(NAME).find((x) => x.id === id);
  const written = rec().reading.parts.saar;
  const failed = Object.fromEntries(PARTS.map((p) => [p.id, { state: "failed", code: "upstream" }]));
  const before = { provider: "nvidia", company: "NVIDIA", model: "n", modelName: "N", free: true, at: "2026-12-29T10:00:00.000Z", usd: 0 };
  docs.putItems(NAME, [{ ...rec(), reading: { ...before, note: "Anthropic ने सहेजी हुई कुंजी अस्वीकार की, इसलिए यह फलादेश NVIDIA से लिखवाया गया।", parts: failed } }]);
  let old = people.view(id).reading;
  assert.deepEqual([old.company, old.provider, old.model, old.modelName, old.note, old.at], ["", "", "", "", "", null]);
  assert.ok(old.parts.every((p) => p.state === "none" && !p.message));
  // …and what it did write keeps its name, though it is not offered again
  docs.putItems(NAME, [{ ...rec(), reading: { ...before, note: "", parts: { ...failed, saar: written } } }]);
  old = people.view(id).reading;
  assert.deepEqual([old.company, old.modelName, old.provider, old.model], ["NVIDIA", "N", "", ""]);
  assert.deepEqual(old.parts.map((p) => p.state), PARTS.map((p) => (p.id === "saar" ? "done" : "none")));
});

test("Claude is asked by stream: the whole answer is read, only the picked model may answer, and an account without credit says so", async () => {
  /**
   * @type {{ headers: { get: (arg0: string) => any; }; }[] | { url: string; headers: import("undici-types").Headers; body: any; }[]}
   */
  const sent = /** @type {any} */ ([]);
  const sse = (/** @type {any[]} */ events) => new Response(events.map((/** @type {{ type: any; }} */ e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream", "request-id": "req_test" } });
  const answer = JSON.stringify({ ok: "हाँ" });
  const stream = [
    { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-fable-5-2", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 900, output_tokens: 1 } } },
    { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "sig" } },
    { type: "content_block_stop", index: 0 },
    { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: answer.slice(0, 5) } },
    { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: answer.slice(5) } },
    { type: "content_block_stop", index: 1 },
    { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 420 } },
    { type: "message_stop" },
  ];
  let reply = () => sse(stream);
  const fetchImpl = async (/** @type {any} */ url, /** @type {{ headers: import("undici-types").HeadersInit | undefined; body: string; }} */ init) => {
    sent.push({ url: String(url), headers: new Headers(/** @type {any} */ (init.headers)), body: JSON.parse(init.body) });
    return reply();
  };
  const c = new AiClient({ apiKey: "sk-ant-test", model: "claude-fable-5-2", fetchImpl });
  const schema = { type: "object", properties: { ok: { type: "string" } }, required: ["ok"], additionalProperties: false };
  const r = await c.ask({ system: "S", user: "U", schema, maxTokens: 48000, effort: "high", stream: true, limitMs: 60000, fallback: false });
  assert.deepEqual([r.data, r.servedBy, r.usage], [{ ok: "हाँ" }, "claude-fable-5-2", { inputTokens: 900, outputTokens: 420, cacheReadTokens: 0 }]);
  const b = /** @type {import("./helpers/surely").With<(typeof sent)[number], "body">} */ (sent[0]).body;
  assert.deepEqual([b.stream, b.model, b.max_tokens, b.output_config.effort, b.output_config.format.type], [true, "claude-fable-5-2", 48000, "high", "json_schema"]);
  assert.equal(b.fallbacks, undefined, "no other model may answer in its place");
  assert.equal(sent[0].headers.get("anthropic-beta"), null);
  assert.equal(b.thinking, undefined, "thinking is the model's own (adaptive); no budget, no switch");
  assert.equal(b.temperature, undefined);
  // elsewhere in the desk the same model keeps the hand-over it had
  await c.ask({ system: "S", user: "U", schema, stream: true });
  assert.deepEqual([/** @type {import("./helpers/surely").With<typeof sent[number], "body">} */ (sent[1]).body.fallbacks, sent[1].headers.get("anthropic-beta")], ["default", "server-side-fallback-2026-07-01"]);
  // a declined request is reported as declined
  reply = () => sse([stream[0], { type: "message_delta", delta: { stop_reason: "refusal", stop_sequence: null }, usage: { output_tokens: 1 } }, { type: "message_stop" }]);
  await assert.rejects(() => c.ask({ system: "S", user: "U", schema, stream: true, fallback: false }), (/** @type {Error & { code?: string }} */ e) => e.code === "refused");
  // the failures a person can act on keep their own names
  const fail = (/** @type {number} */ status, /** @type {string} */ type, /** @type {string} */ message) => () => new Response(JSON.stringify({ type: "error", error: { type, message } }), { status, headers: { "content-type": "application/json", "request-id": "req_test" } });
  const once = new AiClient({ apiKey: "sk-ant-test", model: "claude-fable-5-2", fetchImpl });
  once.client.maxRetries = 0;
  reply = fail(401, "authentication_error", "invalid x-api-key");
  await assert.rejects(() => once.ask({ system: "S", user: "U", schema, stream: true, fallback: false }), (/** @type {Error & { code?: string }} */ e) => e.code === "bad_key");
  reply = fail(400, "invalid_request_error", "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.");
  await assert.rejects(() => once.ask({ system: "S", user: "U", schema, stream: true, fallback: false }), (/** @type {Error & { code?: string, status?: number }} */ e) => e.code === "no_credit" && e.status === 402);
  reply = fail(400, "invalid_request_error", "max_tokens: too large");
  await assert.rejects(() => once.ask({ system: "S", user: "U", schema, stream: true, fallback: false }), (/** @type {Error & { code?: string }} */ e) => e.code === "bad_request");
});

test("the reading by rule is always there: every subject, the dashas, the year, the yogas, the remedies and the debt, in Hindi, with no AI", async () => {
  const { people, ai } = make();
  const id = await people.create(FORM);
  const v = people.view(id);
  const c = v.chart;
  assert.equal(ai.asked.length, 0, "nothing was sent anywhere");
  assert.deepEqual(c.analysis.map((/** @type {{ id: any; }} */ a) => a.id), ["swabhav", "mann", "dhan", "rin", "karma", "vyapar", "sampatti", "shiksha", "vivah", "santan", "parivar", "swasthya", "samaj", "videsh", "vivad", "adhyatma"]);
  for (const a of c.analysis) {
    assert.equal(a.src, "शास्त्रीय नियम");
    assert.ok(a.paras.length >= 2 && a.paras.join(" ").length > 300, `${a.id} is written in full`);
    assert.ok(a.points.length >= 2 && a.when && a.basis, `${a.id} says what to do, when, and on what it rests`);
  }
  assert.ok(c.keyPoints.length >= 7 && c.message.length > 80);
  assert.ok(c.houses.every((/** @type {{ text: string | any[]; }} */ h) => h.text.length > 40));
  assert.deepEqual(Object.keys(c.dasha.detail).sort(), ["ju", "ke", "ma", "me", "mo", "ra", "sa", "su", "ve"]);
  for (const d of Object.values(c.dasha.detail)) {
    assert.equal(d.md.length, 3);
    assert.equal(Object.keys(d.ad).length, 9, "every antardasha of every mahadasha is explained");
  }
  assert.ok(c.gochar.rows.every((/** @type {{ effect: string | any[]; }} */ r) => r.effect.length > 40));
  assert.equal(c.year.length, 4);
  assert.ok(c.year.every((/** @type {{ text: string | any[]; when: string | any[]; }} */ q) => q.text.length > 60 && q.when.length));
  assert.ok(c.sadesati.text.length > 100);
  assert.ok(c.yogas.every((/** @type {{ detail: string | any[]; when: any; do: any; }} */ y) => y.detail.length && y.when && y.do));
  assert.ok(c.doshas.every((/** @type {{ detail: any[]; }} */ d) => Array.isArray(d.detail) && d.detail.every((/** @type {any} */ t) => typeof t === "string")));
  assert.ok(c.remedies.every((/** @type {{ aacharan: string | any[]; }} */ r) => r.aacharan.length >= 2));
  assert.ok(c.steps.rin.length >= 5 && c.steps.unnati.length >= 4);
  assert.equal(c.answers.length, 1);
  assert.match(c.answers[0].a, /शास्त्रीय नियमों की गणना/);
  assert.ok(c.sadhana.daily.length >= 4);
  assert.deepEqual(c.wrote, Object.fromEntries(PARTS.map((p) => [p.id, "शास्त्रीय नियम"])));
  // every graha's place is said in words beside the table of positions: how it stands, what its house makes of it, how strong
  assert.deepEqual(Object.keys(c.grahas).sort(), c.planets.map((/** @type {{ id: any; }} */ p) => p.id).sort());
  for (const p of c.planets) {
    assert.equal(c.grahas[p.id].length, 3, p.id);
    assert.ok(c.grahas[p.id][0].includes("भाव में") && c.grahas[p.id][2].startsWith("बल: "), p.id);
    assert.equal(p.say, undefined, "the calculated positions carry no reading");
  }
  // the debt: a headline, the present, the first easier time, the reasons and the stretches ahead
  const r = c.rin;
  assert.ok([0, 1, 2, 3].includes(r.level) && r.head && r.say && r.now && r.relief && r.note);
  assert.ok(r.rows.length >= 4 && r.rows.every((/** @type {{ kind: string; text: any; dasha: any; }} */ x) => ["राहत", "मिश्रित", "दबाव"].includes(x.kind) && x.text && x.dasha));
  assert.ok(r.signs.length && r.plan.length === 7 && r.upay.length === 5);
  assert.match(r.relief, /निश्चित तिथि नहीं/);
  assert.match(r.note, /परंपरा के नियमों/);
  // the first stretch of ease is named on its own, as the relief line names it; the months of the stretches run on without a gap
  assert.ok(r.first === null || (r.relief.includes(r.first.text.split(" – ")[0]) && r.first.months >= 1));
  r.rows.forEach((/** @type {{ from: unknown; }} */ x, /** @type {number} */ i) => i && assert.equal(x.from, r.rows[i - 1].to));
  assert.ok(r.rows.every((/** @type {{ months: number; }} */ x) => x.months >= 3 || r.rows.length === 1), "no stretch is too short to plan by");
  // all of it in Hindi, nothing left unfilled, and none of the words a reading may not hold
  const all = JSON.stringify([c.analysis, c.keyPoints, c.message, c.houses.map((/** @type {{ text: any; }} */ h) => h.text), c.dasha.detail, c.year, c.sadesati.text, c.yogas, c.doshas, c.steps, c.answers, c.rin, c.grahas]);
  assert.doesNotMatch(all, /undefined|NaN|\[object|null भाव/);
  assert.doesNotMatch(all, /(?<!महा)मृत्यु(?!ंजय|ञ्जय)|मौत|देहांत|प्राणघातक|अल्पायु|जीवित नहीं|विधवा|विधुर|तलाक|गारंटी|शत-प्रतिशत|सौ प्रतिशत|लॉटरी|सट्टा/);
  assert.ok(hindiShare(c.analysis.flatMap((/** @type {{ paras: any; }} */ a) => a.paras).join(" ")) > 0.97);
  // a child, a birth with no time, and a chart at the very edge of the tables all get one too
  for (const change of [{ date: "2019-03-02" }, { time: "", timeKind: "unknown" }, { date: "1931-01-01", time: "23:59" }, { gender: "स्त्री", marital: "अविवाहित", date: "2001-11-30", time: "12:00" }]) {
    const k = people.view(await people.create({ ...FORM, ...change })).chart;
    assert.ok(k.analysis.length >= 9 && k.analysis.every((/** @type {{ paras: string | any[]; }} */ a) => a.paras.length >= 2), JSON.stringify(change));
    assert.doesNotMatch(JSON.stringify([k.analysis, k.keyPoints, k.dasha.detail, k.year, k.rin]), /undefined|NaN|\[object/);
  }
});

test("what an AI wrote takes the place of the same part only: the rest stays as the rules wrote it", async () => {
  const { people } = make(({ make: m, req }) => {
    if (!req.schema.properties.saar) throw new AiError("busy", "rate_limited", 429);
    return m();
  });
  const id = await people.create(FORM);
  await people.read(id, { provider: "anthropic" });
  const c = people.view(id).chart;
  assert.equal(c.wrote.saar, "एआई");
  assert.equal(c.wrote.dhan, "शास्त्रीय नियम");
  assert.deepEqual([...new Set(c.analysis.filter((/** @type {{ id: string; }} */ a) => ["swabhav", "mann"].includes(a.id)).map((/** @type {{ src: any; }} */ a) => a.src))], ["एआई"]);
  assert.deepEqual([...new Set(c.analysis.filter((/** @type {{ id: string; }} */ a) => !["swabhav", "mann"].includes(a.id)).map((/** @type {{ src: any; }} */ a) => a.src))], ["शास्त्रीय नियम"]);
  assert.ok(c.analysis.length >= 15, "no subject is lost when a part fails");
  assert.equal(Object.keys(c.dasha.detail).length, 9);
  assert.ok(c.steps.rin.length >= 5 && c.rin.rows.length >= 4);
});

test("everything on the page explains itself: what it is, how it stands in this chart, what it means for life, when, and what to do", async () => {
  const { people } = make();
  const c = people.view(await people.create(FORM)).chart;
  const day = [2026, 12, 29];
  const NINE = c.planets.map((/** @type {{ id: any; }} */ p) => p.id);
  const all = [
    ...c.summary.map((/** @type {any} */ _, /** @type {any} */ i) => `tile:${i}`), ...NINE.flatMap((/** @type {any} */ id) => [`graha:${id}`, `bala:${id}`]),
    ...Array.from({ length: 12 }, (_, i) => [`bhava:${i + 1}`, `bindu:${i + 1}`]).flat(),
    ...c.charts.flatMap((/** @type {{ id: any; }} */ ch) => [`chart:${ch.id}`, ...Array.from({ length: 12 }, (_, i) => `cell:${ch.id}:${i + 1}`)]),
    ...c.vargas.rows.map((/** @type {any} */ _, /** @type {any} */ i) => `varga:${i}`),
    ...NINE.flatMap((/** @type {any} */ m) => [`dasha:${m}`, ...NINE.flatMap((/** @type {any} */ a) => [`dasha:${m}-${a}`, ...NINE.map((/** @type {any} */ p) => `dasha:${m}-${a}-${p}`)])]),
    ...c.yogas.map((/** @type {any} */ _, /** @type {any} */ i) => `yoga:${i}`), ...c.doshas.map((/** @type {any} */ _, /** @type {any} */ i) => `dosha:${i}`), ...c.gochar.rows.map((/** @type {any} */ _, /** @type {any} */ i) => `gochar:${i}`), ...c.sadesati.rows.map((/** @type {any} */ _, /** @type {any} */ i) => `sade:${i}`),
    ...c.areas.map((/** @type {{ id: any; }} */ a) => `area:${a.id}`), ...c.karakas.map((/** @type {any} */ _, /** @type {any} */ i) => `karak:${i}`), "arudha:lagna", "arudha:upapada", ...c.remedies.map((/** @type {{ id: any; }} */ r) => `upay:${r.id}`),
    ...c.rin.rows.map((/** @type {any} */ _, /** @type {any} */ i) => `rin:samay:${i}`), ...c.rin.signs.map((/** @type {any} */ _, /** @type {any} */ i) => `rin:sanket:${i}`), ...c.rin.upay.map((/** @type {any} */ _, /** @type {any} */ i) => `rin:upay:${i}`),
    ...[["birth", c.birth.rows], ["panchang", c.panchang], ["avakhada", c.avakhada], ["fav", c.favourable], ["ank", c.numerology.rows]].flatMap(([g, rows]) => rows.map((/** @type {any} */ _, /** @type {any} */ i) => `row:${g}:${i}`)),
  ];
  assert.ok(all.length > 1000, "the page has more than a thousand things to press");
  const HARM = /(?<!महा)मृत्यु(?!ंजय|ञ्जय)|मौत|देहांत|प्राणघातक|अल्पायु|जीवित नहीं|विधवा|विधुर|तलाक|गारंटी|शत-प्रतिशत|सौ प्रतिशत|लॉटरी|सट्टा/;
  for (const k of all) {
    const x = explain(c, k, day);
    assert.ok(x && x.title && x.blocks.length >= 2, `${k} is explained`);
    assert.ok(x.blocks.every((b) => b.h && (b.p.length || (b.li && b.li.length) || (b.rows && b.rows.length))), `${k}: no empty block`);
    // a mantra is the tradition's own words, not a statement about the person: it is not held to the reading's list of words
    const said = JSON.stringify({ ...x, blocks: x.blocks.map((b) => (/मंत्र/.test(b.h) ? { ...b, rows: [] } : b)) });
    assert.doesNotMatch(said, /undefined|NaN|\[object|null/, k);
    assert.doesNotMatch(said, HARM, k);
  }
  // a box of a chart says what it shows, what sits in it, what that means for life and what strengthens or guards it
  const cell = explain(c, "cell:D9:7", day);
  assert.deepEqual(surely(cell).blocks.map((b) => b.h).slice(0, 3), ["यह खाना क्या दिखाता है", "आपकी कुंडली के इस खाने में", "जातक के जीवन पर प्रभाव"]);
  assert.match(surely(cell).blocks[3].h, /उपाय/);
  assert.ok(surely(surely(cell).blocks[3].li).length >= 3);
  assert.match(surely(cell).title, /^नवांश \(D9\) · सप्तम भाव$/);
  // a chart says how it differs from the other five and when each is read
  const six = surely(explain(c, "chart:D10", day)).blocks.find((b) => /अंतर/.test(b.h));
  assert.equal(surely(surely(six).rows).length, 6);
  // a figure of a side of life says how it was made, and is the figure the page shows
  const dhan = explain(c, "area:dhan", day);
  assert.match(surely(dhan).sub, new RegExp(`बल ${c.areas.find((/** @type {{ id: string; }} */ a) => a.id === "dhan").value}/100`));
  assert.match(surely(dhan).blocks[0].p.join(" "), /संभावना या प्रतिशत नहीं/);
  // a period by its lords' names; the same period is the one the page lists
  const pd = explain(c, "dasha:ra-ju-sa", day);
  assert.equal(surely(pd).title, "राहु–गुरु–शनि का प्रत्यंतर");
  assert.match(surely(explain(c, "dasha:ra", day)).sub, /से/);
  // a stretch of the debt's months says what it is, why, what to do in it, and never names a date as sure
  const kaal = explain(c, "rin:samay:0", day);
  assert.equal(surely(kaal).title, `${c.rin.rows[0].kind}: ${c.rin.rows[0].text}`);
  assert.deepEqual(surely(kaal).blocks.map((b) => b.h).slice(0, 4), ["यह समय ऋण के लिए कैसा है", "ऐसा क्यों दिखता है", "दशा के स्वामी आपकी कुंडली में", "इस समय क्या करें"]);
  assert.match(surely(kaal).blocks[surely(kaal).blocks.length - 1].p[0], /उपाय कर्म का विकल्प नहीं/);
  assert.equal(surely(explain(c, "rin:sanket:0", day)).title, c.rin.signs[0].t);
  // what is not on the page, or is not a name at all, is refused and never thrown
  for (const k of ["", "x", "graha", "graha:zz", "cell:D9:13", "cell:D99:1", "dasha:zz", "dasha:ra-zz", "dasha:9-1", "row:birth:99", "<script>", "graha:ma:1:2", "tile:-1", "bhava:0", "bhava:13", "area:nothing", `graha:${"a".repeat(60)}`, "__proto__:x", "constructor:1", "graha:constructor", "bala:toString", "arudha:constructor", "upay:valueOf", "area:constructor", "chart:constructor", "cell:constructor:1", "row:constructor:0", "dasha:constructor", "rin:samay:99", "rin:constructor:0", "rin:samay", "rin:upay:9", "rin:sanket:-1"]) assert.equal(explain(c, k, day), null, k);
  // a birth with no time has no houses to explain, and still explains its grahas, its Moon chart and its periods
  const noTime = people.view(await people.create({ ...FORM, time: "", timeKind: "unknown" })).chart;
  assert.equal(explain(noTime, "bhava:4", day), null);
  for (const k of ["graha:mo", "tile:0", "tile:1", "dasha:ra", "dasha:ra-ju", "yoga:0", "dosha:0", "gochar:0", `chart:${noTime.charts[0].id}`, `cell:${noTime.charts[0].id}:5`]) assert.ok(surely(explain(noTime, k, day)).blocks.length >= 2, k);
});
