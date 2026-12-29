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
const { AiError } = require("../ai/client");

const NOW = Date.parse("2026-12-29T15:00:00Z");
const FORM = { name: "परीक्षण व्यक्ति", gender: "पुरुष", date: "1987-08-14", time: "06:20", timeKind: "exact", place: { name: "वाराणसी, उत्तर प्रदेश", lat: 25.3167, lon: 83.0104, zone: "Asia/Kolkata" }, marital: "विवाहित", work: "अध्यापक", concerns: ["ऋण मुक्ति", "कुछ और"], questions: ["ऋण कब तक उतरेगा?", ""] };
const HINDI = "इस कुंडली में ग्रहों की स्थिति परिश्रम और धैर्य से उन्नति का संकेत देती है और नियमित बचत से आर्थिक आधार दृढ़ होता है। ";

/** An answer of the asked shape, in Hindi, with the keys the data holds. */
function answer(schema, facts, word = HINDI, at = "") {
  if (schema.type === "string") return word.repeat(2).trim();
  if (schema.type === "array") {
    const from = { antar: "aagami_antardasha", varsh: "agle_barah_mahine", gochar: "gochar", yog: "yog", dosh: "dosh", grah: "upay_ke_grah", uttar: "prashna" }[at];
    if (from) return (facts[from] || []).map((x) => ({ ...answer(schema.items, facts, word), key: x.key }));
    return [answer(schema.items, facts, word), `${answer(schema.items, facts, word)} दूसरा।`];
  }
  return Object.fromEntries(Object.entries(schema.properties).map(([k, s]) => [k, answer(s, facts, word, k)]));
}
function fakeAi(reply) {
  const asked = [];
  return {
    asked,
    engine: {
      client: (spec) => ({
        ask: async (req) => {
          asked.push({ spec, req });
          const facts = JSON.parse(req.user.split("\n")[1]);
          return { data: await reply({ req, facts, n: asked.length, make: (w) => answer(req.schema, facts, w) }), usage: { input: 10000, output: 7000 }, model: spec.model, servedBy: spec.model };
        },
      }),
    },
    _key: (pid) => (pid === "anthropic" || pid === "nvidia" ? "key" : ""),
    _provider: () => "nvidia",
    _modelOf: (pid) => `${pid}-default`,
    modelsFor: (pid) => [{ id: `${pid}-default`, name: "Default" }, { id: `${pid}-big`, name: "Big" }],
    validModel: (pid, id) => [`${pid}-default`, `${pid}-big`].includes(id),
  };
}
function make(reply = ({ make: m }) => m()) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-people-"));
  const docs = new FileDocs(dir);
  let now = NOW;
  const ai = fakeAi(reply);
  const people = new People({ docs, ai, now: () => (now += 1000), build: async (b, t) => buildChart(b, t), log: { error: () => {} } });
  return { people, docs, ai };
}

test("the form: what is missing or impossible is refused in Hindi, and what was not asked for is dropped", () => {
  const ok = readInput(FORM, NOW);
  assert.deepEqual([ok.ymd, ok.time, ok.timeKnown, ok.timeSure, ok.concerns, ok.questions], [[1987, 8, 14], "06:20", true, true, ["ऋण मुक्ति"], ["ऋण कब तक उतरेगा?"]]);
  const bad = (change, re) => assert.throws(() => readInput({ ...FORM, ...change }, NOW), (e) => e instanceof PeopleError && re.test(e.message));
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
  assert.ok(c.keyPoints.length && c.message && c.houses.every((h) => h.text) && c.analysis.length >= 14);
  assert.ok(c.yogas.every((y) => y.detail && y.when) && c.remedies.every((r) => r.aacharan.length));
  assert.ok(c.dasha.detail.mo.md.length && c.dasha.detail.mo.ad.sa && c.dasha.detail.mo.ad.me, "the running mahadasha and its coming antardashas");
  assert.deepEqual([c.year.length, c.answers.length, c.answers[0].q], [4, 1, "ऋण कब तक उतरेगा?"]);
  assert.ok(c.gochar.rows[0].effect && c.steps.rin.length && c.sadhana.daily.length && c.sadhana.week.length === 7);
  // the figures themselves are the calculation's, whatever was written
  assert.deepEqual(c.planets, buildChart(readInput(FORM, NOW), NOW).planets);
  // the page's words are Hindi
  assert.ok(hindiShare(JSON.stringify(c.analysis.map((a) => a.paras))) > 0.99);
});

test("a part that fails says why in Hindi and is asked again alone; a key rejected by every company stops the rest at once", async () => {
  let down = true;
  const { people, ai } = make(({ make: m, req }) => {
    if (down && req.schema.properties.dhan) throw new AiError("busy", "rate_limited", 429);
    return m();
  });
  const id = await people.create(FORM);
  await people.read(id, { provider: "nvidia" });
  let r = people.view(id).reading;
  assert.deepEqual(r.parts.map((p) => p.state), ["done", "failed", "done", "done", "done", "done"]);
  assert.match(r.parts[1].message, /अनुरोध/);
  assert.equal(r.free, true);
  down = false;
  const before = ai.asked.length;
  await people.read(id, { provider: "nvidia", only: ["dhan"] });
  r = people.view(id).reading;
  assert.equal(ai.asked.length, before + 1);
  assert.ok(r.parts.every((p) => p.state === "done"));

  // a whole new reading that is refused leaves the old one on the page, its dates still matched to its own day; what was spent adds up
  const old = people.view(id);
  down = true;
  await people.read(id, { provider: "nvidia" });
  const later = people.view(id);
  assert.equal(later.reading.parts[1].state, "failed");
  assert.equal(later.reading.parts[1].has, true);
  assert.deepEqual([later.chart.analysis.length, later.chart.year.length], [old.chart.analysis.length, 4]);

  const bad = make(() => {
    throw new AiError("no", "bad_key", 401);
  });
  const id2 = await bad.people.create(FORM);
  await bad.people.read(id2, { provider: "anthropic" });
  assert.ok(bad.ai.asked.length <= 4, "each of the two companies with a key is asked by each lane at most once; the parts left are not sent");
  assert.deepEqual([...new Set(bad.ai.asked.map((a) => a.spec.providerId))].sort(), ["anthropic", "nvidia"]);
  assert.ok(bad.people.view(id2).reading.parts.every((p) => p.state === "failed" && /कुंजी/.test(p.message)));
  assert.ok(bad.people.view(id2).chart.planets.length === 9, "the calculated Kundali stands");
  for (const [x, re] of [[{ provider: "openai" }, /कुंजी/], [{ provider: "nobody" }, /कुंजी/], [{ provider: "anthropic", model: "other" }, /मॉडल/], [{ provider: "anthropic", only: ["none"] }, /भाग/]]) assert.throws(() => bad.people.read(id2, x), (e) => e instanceof PeopleError && re.test(e.message));
});

test("what the AI writes is checked: a graha put in the wrong house is sent back, then taken out; English is asked again; dark words never reach the page", async () => {
  const c = buildChart(readInput(FORM, NOW), NOW);
  const right = "मंगल प्रथम भाव में है। चंद्रमा मीन राशि में है। गोचर में शनि दशम भाव में रहेगा।";
  assert.deepEqual(wrongClaims(right, c), []);
  assert.deepEqual(wrongClaims("मंगल आपकी कुंडली में सप्तम भाव में है। गुरु कर्क राशि में है।", c).map((w) => w.right), ["मंगल प्रथम भाव में है", "गुरु मेष राशि में है"]);

  const lie = `${HINDI}मंगल सप्तम भाव में है। `;
  const once = make(({ make: m, n }) => m(n === 1 ? lie : HINDI));
  const a = await once.people.create(FORM);
  await once.people.read(a, { provider: "anthropic", only: ["ghar"] });
  assert.equal(once.ai.asked.length, 2);
  assert.match(once.ai.asked[1].req.user, /सही: मंगल प्रथम भाव में है/);
  assert.ok(!JSON.stringify(once.people.view(a).chart.analysis).includes("सप्तम भाव में है"));

  const always = make(({ make: m }) => m(lie));
  const b = await always.people.create(FORM);
  await always.people.read(b, { provider: "anthropic", only: ["ghar"] });
  const v = always.people.view(b);
  assert.ok(!JSON.stringify(v.chart.analysis).includes("सप्तम भाव में है"));
  assert.match(v.chart.cautions.find((x) => x.title === "फलादेश की जाँच").text, /वाक्य हटा/);

  const english = make(({ make: m, n }) => m(n === 1 ? "This chart shows steady growth through patient work and saving. " : HINDI));
  const e = await english.people.create(FORM);
  await english.people.read(e, { provider: "anthropic", only: ["jeevan"] });
  assert.equal(english.people.view(e).reading.parts[3].state, "done");
  const only = make(({ make: m }) => m("This chart shows steady growth through patient work and saving. "));
  const f = await only.people.create(FORM);
  await only.people.read(f, { provider: "anthropic", only: ["jeevan"] });
  assert.match(only.people.view(f).reading.parts[3].message, /हिंदी/);

  const gone = [];
  assert.equal(tidy("**धैर्य** रखें। इस वर्ष मृत्यु का योग है। महामृत्युंजय मंत्र का जप करें।", gone), "धैर्य रखें। महामृत्युंजय मंत्र का जप करें।");
  assert.equal(gone.length, 1);
});

test("a child is written of to the parents, without marriage, debts or trade; an unknown time asks for no houses", () => {
  const child = buildChart(readInput({ ...FORM, date: "2018-05-05" }, NOW), NOW);
  const f = factsOf(child, readInput({ ...FORM, date: "2018-05-05" }, NOW), [2026, 12, 29]);
  const all = PARTS.map((p) => Object.keys(taskOf(p, f).schema.properties)).flat();
  assert.ok(all.includes("bachpan") && !["vivah", "santan", "rin", "vyapar", "rinmukti"].some((t) => all.includes(t)));
  const none = readInput({ ...FORM, time: "", timeKind: "unknown" }, NOW);
  const g = factsOf(buildChart(none, NOW), none, [2026, 12, 29]);
  assert.deepEqual([g.lagna, g.navansh, "bhav" in taskOf(PARTS[0], g).schema.properties], [undefined, undefined, false]);
});

test("a reading cut off by a restart is shown as stopped, not as running for ever; a chart taken away mid-way ends quietly", async () => {
  let open;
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
  const after = new People({ docs, ai, now: () => NOW, build: async (b, t) => buildChart(b, t) });
  assert.deepEqual([after.view(id).reading.running, after.view(id).reading.parts[0].state], [false, "stopped"]);
  people.remove(id);
  open();
  await done;
  assert.equal(docs.items(NAME).length, 0, "a removed Kundali does not come back with its last part");
});

test("every company is offered, the ones without a key switched off, with what a reading would cost", () => {
  const { people } = make();
  const c = people.choices();
  assert.equal(c.provider, "nvidia");
  assert.ok(c.companies.length >= 6);
  assert.deepEqual(c.companies.filter((x) => x.ready).map((x) => x.id).sort(), ["anthropic", "nvidia"]);
  assert.equal(c.companies.find((x) => x.id === "nvidia").models[0].usd, 0);
  assert.deepEqual(new People({ docs: { items: () => [] } }).choices(), { companies: [], provider: "" });
  assert.equal(typeof withReading, "function");
});

test("a key rejected by one company moves the reading to the next one with a key, and the page says so", async () => {
  const { people, ai } = make(({ make: m, req, n }) => {
    const who = ai.asked[n - 1].spec.providerId;
    if (who === "anthropic") throw new AiError("no", "bad_key", 401);
    return m();
  });
  const id = await people.create(FORM);
  await people.read(id, { provider: "anthropic" });
  const v = people.view(id);
  assert.ok(v.reading.parts.every((p) => p.state === "done"), "every part was written");
  assert.equal(v.reading.provider, "nvidia");
  assert.equal(v.reading.model, "nvidia-default");
  assert.equal(v.reading.free, true, "the company that wrote it is a free one");
  assert.match(v.reading.note, /Anthropic ने सहेजी हुई कुंजी अस्वीकार की, इसलिए यह फलादेश NVIDIA/);
  assert.ok(ai.asked.filter((a) => a.spec.providerId === "anthropic").length <= 2, "the rejected company is asked by each lane once, not for every part");
  assert.equal(ai.asked.filter((a) => a.spec.providerId === "nvidia").length, 6);
  assert.ok(v.chart.analysis.every((a) => a.src === "एआई"));
  // an empty account is the same; a busy company is not (that part alone fails, and the reading by rule stands in its place)
  const two = make(({ make: m, n }) => {
    const who = two.ai.asked[n - 1].spec.providerId;
    if (who === "nvidia") throw new AiError("no", "no_credit", 402);
    return m();
  });
  const id2 = await two.people.create(FORM);
  await two.people.read(id2, { provider: "nvidia" });
  assert.equal(two.people.view(id2).reading.provider, "anthropic");
  assert.equal(two.people.view(id2).reading.free, false, "a paid company wrote it");
});

test("the reading by rule is always there: every subject, the dashas, the year, the yogas, the remedies and the debt, in Hindi, with no AI", async () => {
  const { people, ai } = make();
  const id = await people.create(FORM);
  const v = people.view(id);
  const c = v.chart;
  assert.equal(ai.asked.length, 0, "nothing was sent anywhere");
  assert.deepEqual(c.analysis.map((a) => a.id), ["swabhav", "mann", "dhan", "rin", "karma", "vyapar", "sampatti", "shiksha", "vivah", "santan", "parivar", "swasthya", "samaj", "videsh", "vivad", "adhyatma"]);
  for (const a of c.analysis) {
    assert.equal(a.src, "शास्त्रीय नियम");
    assert.ok(a.paras.length >= 2 && a.paras.join(" ").length > 300, `${a.id} is written in full`);
    assert.ok(a.points.length >= 2 && a.when && a.basis, `${a.id} says what to do, when, and on what it rests`);
  }
  assert.ok(c.keyPoints.length >= 7 && c.message.length > 80);
  assert.ok(c.houses.every((h) => h.text.length > 40));
  assert.deepEqual(Object.keys(c.dasha.detail).sort(), ["ju", "ke", "ma", "me", "mo", "ra", "sa", "su", "ve"]);
  for (const d of Object.values(c.dasha.detail)) {
    assert.equal(d.md.length, 3);
    assert.equal(Object.keys(d.ad).length, 9, "every antardasha of every mahadasha is explained");
  }
  assert.ok(c.gochar.rows.every((r) => r.effect.length > 40));
  assert.equal(c.year.length, 4);
  assert.ok(c.year.every((q) => q.text.length > 60 && q.when.length));
  assert.ok(c.sadesati.text.length > 100);
  assert.ok(c.yogas.every((y) => y.detail.length && y.when && y.do));
  assert.ok(c.doshas.every((d) => Array.isArray(d.detail) && d.detail.every((t) => typeof t === "string")));
  assert.ok(c.remedies.every((r) => r.aacharan.length >= 2));
  assert.ok(c.steps.rin.length >= 5 && c.steps.unnati.length >= 4);
  assert.equal(c.answers.length, 1);
  assert.match(c.answers[0].a, /शास्त्रीय नियमों की गणना/);
  assert.ok(c.sadhana.daily.length >= 4);
  assert.deepEqual(c.wrote, Object.fromEntries(PARTS.map((p) => [p.id, "शास्त्रीय नियम"])));
  // every graha's place is said in words beside the table of positions: how it stands, what its house makes of it, how strong
  assert.deepEqual(Object.keys(c.grahas).sort(), c.planets.map((p) => p.id).sort());
  for (const p of c.planets) {
    assert.equal(c.grahas[p.id].length, 3, p.id);
    assert.ok(c.grahas[p.id][0].includes("भाव में") && c.grahas[p.id][2].startsWith("बल: "), p.id);
    assert.equal(p.say, undefined, "the calculated positions carry no reading");
  }
  // the debt: a headline, the present, the first easier time, the reasons and the stretches ahead
  const r = c.rin;
  assert.ok([0, 1, 2, 3].includes(r.level) && r.head && r.say && r.now && r.relief && r.note);
  assert.ok(r.rows.length >= 4 && r.rows.every((x) => ["राहत", "मिश्रित", "दबाव"].includes(x.kind) && x.text && x.dasha));
  assert.ok(r.signs.length && r.plan.length === 7 && r.upay.length === 5);
  assert.match(r.relief, /निश्चित तिथि नहीं/);
  assert.match(r.note, /परंपरा के नियमों/);
  // the first stretch of ease is named on its own, as the relief line names it; the months of the stretches run on without a gap
  assert.ok(r.first === null || (r.relief.includes(r.first.text.split(" – ")[0]) && r.first.months >= 1));
  r.rows.forEach((x, i) => i && assert.equal(x.from, r.rows[i - 1].to));
  assert.ok(r.rows.every((x) => x.months >= 3 || r.rows.length === 1), "no stretch is too short to plan by");
  // all of it in Hindi, nothing left unfilled, and none of the words a reading may not hold
  const all = JSON.stringify([c.analysis, c.keyPoints, c.message, c.houses.map((h) => h.text), c.dasha.detail, c.year, c.sadesati.text, c.yogas, c.doshas, c.steps, c.answers, c.rin, c.grahas]);
  assert.doesNotMatch(all, /undefined|NaN|\[object|null भाव/);
  assert.doesNotMatch(all, /(?<!महा)मृत्यु(?!ंजय|ञ्जय)|मौत|देहांत|प्राणघातक|अल्पायु|जीवित नहीं|विधवा|विधुर|तलाक|गारंटी|शत-प्रतिशत|सौ प्रतिशत|लॉटरी|सट्टा/);
  assert.ok(hindiShare(c.analysis.flatMap((a) => a.paras).join(" ")) > 0.97);
  // a child, a birth with no time, and a chart at the very edge of the tables all get one too
  for (const change of [{ date: "2019-03-02" }, { time: "", timeKind: "unknown" }, { date: "1931-01-01", time: "23:59" }, { gender: "स्त्री", marital: "अविवाहित", date: "2001-11-30", time: "12:00" }]) {
    const k = people.view(await people.create({ ...FORM, ...change })).chart;
    assert.ok(k.analysis.length >= 9 && k.analysis.every((a) => a.paras.length >= 2), JSON.stringify(change));
    assert.doesNotMatch(JSON.stringify([k.analysis, k.keyPoints, k.dasha.detail, k.year, k.rin]), /undefined|NaN|\[object/);
  }
});

test("what an AI wrote takes the place of the same part only: the rest stays as the rules wrote it", async () => {
  const { people } = make(({ make: m, req }) => {
    if (!req.schema.properties.saar) throw new AiError("busy", "rate_limited", 429);
    return m();
  });
  const id = await people.create(FORM);
  await people.read(id, { provider: "nvidia" });
  const c = people.view(id).chart;
  assert.equal(c.wrote.saar, "एआई");
  assert.equal(c.wrote.dhan, "शास्त्रीय नियम");
  assert.deepEqual([...new Set(c.analysis.filter((a) => ["swabhav", "mann"].includes(a.id)).map((a) => a.src))], ["एआई"]);
  assert.deepEqual([...new Set(c.analysis.filter((a) => !["swabhav", "mann"].includes(a.id)).map((a) => a.src))], ["शास्त्रीय नियम"]);
  assert.ok(c.analysis.length >= 15, "no subject is lost when a part fails");
  assert.equal(Object.keys(c.dasha.detail).length, 9);
  assert.ok(c.steps.rin.length >= 5 && c.rin.rows.length >= 4);
});

test("everything on the page explains itself: what it is, how it stands in this chart, what it means for life, when, and what to do", async () => {
  const { people } = make();
  const c = people.view(await people.create(FORM)).chart;
  const day = [2026, 12, 29];
  const NINE = c.planets.map((p) => p.id);
  const all = [
    ...c.summary.map((_, i) => `tile:${i}`), ...NINE.flatMap((id) => [`graha:${id}`, `bala:${id}`]),
    ...Array.from({ length: 12 }, (_, i) => [`bhava:${i + 1}`, `bindu:${i + 1}`]).flat(),
    ...c.charts.flatMap((ch) => [`chart:${ch.id}`, ...Array.from({ length: 12 }, (_, i) => `cell:${ch.id}:${i + 1}`)]),
    ...c.vargas.rows.map((_, i) => `varga:${i}`),
    ...NINE.flatMap((m) => [`dasha:${m}`, ...NINE.flatMap((a) => [`dasha:${m}-${a}`, ...NINE.map((p) => `dasha:${m}-${a}-${p}`)])]),
    ...c.yogas.map((_, i) => `yoga:${i}`), ...c.doshas.map((_, i) => `dosha:${i}`), ...c.gochar.rows.map((_, i) => `gochar:${i}`), ...c.sadesati.rows.map((_, i) => `sade:${i}`),
    ...c.areas.map((a) => `area:${a.id}`), ...c.karakas.map((_, i) => `karak:${i}`), "arudha:lagna", "arudha:upapada", ...c.remedies.map((r) => `upay:${r.id}`),
    ...c.rin.rows.map((_, i) => `rin:samay:${i}`), ...c.rin.signs.map((_, i) => `rin:sanket:${i}`), ...c.rin.upay.map((_, i) => `rin:upay:${i}`),
    ...[["birth", c.birth.rows], ["panchang", c.panchang], ["avakhada", c.avakhada], ["fav", c.favourable], ["ank", c.numerology.rows]].flatMap(([g, rows]) => rows.map((_, i) => `row:${g}:${i}`)),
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
  assert.deepEqual(cell.blocks.map((b) => b.h).slice(0, 3), ["यह खाना क्या दिखाता है", "आपकी कुंडली के इस खाने में", "जातक के जीवन पर प्रभाव"]);
  assert.match(cell.blocks[3].h, /उपाय/);
  assert.ok(cell.blocks[3].li.length >= 3);
  assert.match(cell.title, /^नवांश \(D9\) · सप्तम भाव$/);
  // a chart says how it differs from the other five and when each is read
  const six = explain(c, "chart:D10", day).blocks.find((b) => /अंतर/.test(b.h));
  assert.equal(six.rows.length, 6);
  // a figure of a side of life says how it was made, and is the figure the page shows
  const dhan = explain(c, "area:dhan", day);
  assert.match(dhan.sub, new RegExp(`बल ${c.areas.find((a) => a.id === "dhan").value}/100`));
  assert.match(dhan.blocks[0].p.join(" "), /संभावना या प्रतिशत नहीं/);
  // a period by its lords' names; the same period is the one the page lists
  const pd = explain(c, "dasha:ra-ju-sa", day);
  assert.equal(pd.title, "राहु–गुरु–शनि का प्रत्यंतर");
  assert.match(explain(c, "dasha:ra", day).sub, /से/);
  // a stretch of the debt's months says what it is, why, what to do in it, and never names a date as sure
  const kaal = explain(c, "rin:samay:0", day);
  assert.equal(kaal.title, `${c.rin.rows[0].kind}: ${c.rin.rows[0].text}`);
  assert.deepEqual(kaal.blocks.map((b) => b.h).slice(0, 4), ["यह समय ऋण के लिए कैसा है", "ऐसा क्यों दिखता है", "दशा के स्वामी आपकी कुंडली में", "इस समय क्या करें"]);
  assert.match(kaal.blocks[kaal.blocks.length - 1].p[0], /उपाय कर्म का विकल्प नहीं/);
  assert.equal(explain(c, "rin:sanket:0", day).title, c.rin.signs[0].t);
  // what is not on the page, or is not a name at all, is refused and never thrown
  for (const k of ["", "x", "graha", "graha:zz", "cell:D9:13", "cell:D99:1", "dasha:zz", "dasha:ra-zz", "dasha:9-1", "row:birth:99", "<script>", "graha:ma:1:2", "tile:-1", "bhava:0", "bhava:13", "area:nothing", `graha:${"a".repeat(60)}`, "__proto__:x", "constructor:1", "graha:constructor", "bala:toString", "arudha:constructor", "upay:valueOf", "area:constructor", "chart:constructor", "cell:constructor:1", "row:constructor:0", "dasha:constructor", "rin:samay:99", "rin:constructor:0", "rin:samay", "rin:upay:9", "rin:sanket:-1"]) assert.equal(explain(c, k, day), null, k);
  // a birth with no time has no houses to explain, and still explains its grahas, its Moon chart and its periods
  const noTime = people.view(await people.create({ ...FORM, time: "", timeKind: "unknown" })).chart;
  assert.equal(explain(noTime, "bhava:4", day), null);
  for (const k of ["graha:mo", "tile:0", "tile:1", "dasha:ra", "dasha:ra-ju", "yoga:0", "dosha:0", "gochar:0", `chart:${noTime.charts[0].id}`, `cell:${noTime.charts[0].id}:5`]) assert.ok(explain(noTime, k, day).blocks.length >= 2, k);
});
