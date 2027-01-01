"use strict";
// The year's reading (Tajika varshaphala) and the matching of two Kundalis for a marriage (ashtakoot): what is calculated is
// held to the rule it comes from, and what is written is checked for what it must never say. No AI and no network.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { FileDocs } = require("../docs");
const { People, PeopleError, withReading } = require("../kundali-people");
const { buildChart } = require("../jyotish/chart");
const { explain } = require("../jyotish/explain");
const astro = require("../jyotish/astro");
const T = require("../jyotish/tables");
const V = require("../jyotish/varsh");
const M = require("../jyotish/milan");
const { surely } = require("./helpers/surely");

const NOW = Date.parse("2026-12-30T06:30:00Z");
const TODAY = [2026, 12, 30];
const PLACE = { name: "वाराणसी, उत्तर प्रदेश", lat: 25.3167, lon: 83.0104, zone: "Asia/Kolkata" };
const born = (/** @type {string} */ name, /** @type {string} */ gender, /** @type {number[]} */ ymd, /** @type {string} */ time, more = {}) => ({ name, gender, ymd, time, timeKnown: true, place: PLACE, ...more });
const A = born("परीक्षण देवी", "स्त्री", [1990, 1, 15], "09:30");
const B = born("परीक्षण कुमार", "पुरुष", [1988, 5, 4], "06:10");
// what a reading must never say (the same words jyotish/reader.js takes out of an AI's answer)
const HARM = /(?<!महा)मृत्यु(?!ंजय|ञ्जय)|मौत|देहांत|प्राणघातक|अल्पायु|जीवित नहीं|विधवा|विधुर|तलाक|गारंटी|शत-प्रतिशत|सौ प्रतिशत|लॉटरी|सट्टा|मारक/;
const gap = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(((a - b + 540) % 360) - 180);
const day = (/** @type {string} */ iso) => Date.parse(`${iso}T00:00:00Z`);

test("the year begins when the Sun is back at its birth degree; the Muntha moves a sign a year; the page gets the year in full", () => {
  const chart = buildChart(A, NOW);
  const v = V.varshOf(chart, TODAY, NOW);
  const sun = surely(chart.planets.find((p) => p.id === "su")).lon;
  // the return itself, to a thousandth of an arc second, and a sidereal year apart
  const at = Date.parse(surely(surely(v).now).pravesh.utc);
  assert.ok(gap(astro.longitude("su", astro.timeOf(at)), sun) < 1e-6);
  const next = V.sunAtLon(sun, at + 365.2564 * 86400000);
  assert.ok(Math.abs((next - at) / 86400000 - 365.2564) < 0.01);
  assert.ok(at <= NOW && next > NOW, "the running year holds today");
  // 36 years completed on 15 January 2026: the 37th year, and the Muntha back in the birth ascendant's sign
  assert.equal(surely(surely(v).now).n, 36);
  assert.equal(surely(surely(v).now).title, "आयु का 37वाँ वर्ष");
  assert.equal(surely(surely(v).now).when, "15 जनवरी 2026 – 15 जनवरी 2027");
  assert.equal(surely(surely(v).now).muntha.sign, chart.lagna.sign);
  assert.equal(surely(surely(v).now).muntha.house, ((surely(surely(v).now).muntha.sign - surely(surely(v).now).chart.lagna + 12) % 12) + 1);
  assert.match(surely(surely(v).now).muntha.text, /^मुंथा .+ भाव में है/);
  // the year's chart: the Sun in its birth sign, every graha placed, and the degrees for the ring
  assert.equal(surely(surely(v).now).chart.at.su, surely(chart.planets.find((p) => p.id === "su")).sign);
  assert.deepEqual(Object.keys(surely(surely(v).now).chart.at).sort(), [...astro.IDS].sort());
  assert.ok(gap(surely(surely(v).now).chart.lons.su, sun) < 0.01);
  // the five that hold office, by their definitions
  const s = V.skyOf(at, PLACE);
  assert.deepEqual(surely(surely(v).now).adhikari.map((a) => a.role), ["मुंथेश", "जन्म लग्नेश", "वर्ष लग्नेश", "त्रिराशिपति", s.din ? "दिनपति" : "रात्रिपति"]);
  assert.deepEqual(surely(surely(v).now).adhikari.map((a) => a.id), [T.LORD_OF[surely(surely(v).now).muntha.sign - 1], T.LORD_OF[chart.lagna.sign - 1], T.LORD_OF[s.lagna - 1], V.TRI[s.lagna - 1][s.din ? 0 : 1], T.LORD_OF[(s.din ? s.signs.su : s.signs.mo) - 1]]);
  for (const a of surely(surely(v).now).adhikari) assert.equal(a.sees, ![2, 6, 8, 12].includes(a.house));
  assert.match(surely(surely(v).now).claim, /किसी एक को गणना का नाम देकर वर्षेश नहीं कहा गया/);
  // six paragraphs, the ten years, the thirty days; nothing dark, nothing promised
  assert.equal(surely(surely(v).now).saar.length, 6);
  assert.equal(surely(v).years.length, 10);
  assert.deepEqual(surely(v).years.map((y) => y.age), [37, 38, 39, 40, 41, 42, 43, 44, 45, 46]);
  for (const y of surely(v).years) {
    assert.ok(y.score >= 0 && y.score <= 100 && ["strong", "mid", "low"].includes(y.tone));
    assert.match(y.line, /^मुंथा .+ भाव में; दशा .+; शनि चंद्र से .+; गुरु चंद्र से .+।$/);
  }
  assert.equal(surely(v).years[0].score, surely(surely(v).now).score);
  assert.ok(!HARM.test(JSON.stringify(v)), "no dark word and no promise");
});

test("the triplicity lords follow the classical scheme: the day and night lords of an element, turned for its second sign, the third for its last", () => {
  const lords = { fire: ["su", "ju", "sa"], earth: ["ve", "mo", "ma"], air: ["sa", "me", "ju"], water: ["ve", "ma", "mo"] };
  const element = ["fire", "earth", "air", "water"];
  V.TRI.forEach(([dayLord, nightLord], i) => {
    const [d, n, third] = lords[/** @type {keyof typeof lords} */ (element[i % 4])];
    const which = Math.floor(i / 4); // the element's first, second or third sign
    assert.deepEqual([dayLord, nightLord], which === 0 ? [d, n] : which === 1 ? [n, d] : [third, third], T.SIGNS[i]);
  });
});

test("the year's own dasha opens with the graha the rule names, gives each its share, and fills the year exactly; so do the twelve months", () => {
  const chart = buildChart(A, NOW);
  const v = V.varshOf(chart, TODAY, NOW);
  const nak = Math.floor(surely(chart.planets.find((p) => p.id === "mo")).lon / (360 / 27)) + 1;
  // (birth nakshatra + years completed - 2) / 9: remainder 1 the Sun … 8 Ketu, 0 Venus
  const r = (nak + surely(surely(v).now).n - 2) % 9;
  assert.equal(surely(surely(v).now).mudda[0].lord, r === 0 ? "ve" : V.MUDDA[r - 1]);
  assert.deepEqual(surely(surely(v).now).mudda.map((m) => /** @type {import("./helpers/surely").With<typeof m, "lord">} */ (m).lord).sort(), [...V.MUDDA].sort());
  assert.equal(surely(surely(v).now).mudda[0].from, surely(surely(v).now).from);
  assert.equal(surely(surely(v).now).mudda[8].to, surely(surely(v).now).to);
  const year = day(surely(surely(v).now).to) - day(surely(surely(v).now).from);
  surely(surely(v).now).mudda.forEach((m, i) => {
    if (i) assert.equal(/** @type {import("./helpers/surely").With<typeof m, "from">} */ (m).from, surely(surely(v).now).mudda[i - 1].to, "one begins where the last ends");
    assert.ok(Math.abs((day(/** @type {import("./helpers/surely").With<typeof m, "to">} */ (m).to) - day(/** @type {import("./helpers/surely").With<typeof m, "from">} */ (m).from)) / year - T.DASHA_YEARS[/** @type {import("./helpers/surely").With<typeof m, "lord">} */ (m).lord] / 120) < 0.006, `${/** @type {import("./helpers/surely").With<typeof m, "lord">} */ (m).lord} has its share`);
    assert.match(/** @type {import("./helpers/surely").With<typeof m, "text">} */ (m).text, /^जन्म कुंडली में .+ वर्ष कुंडली में यह .+ भाव में/);
  });
  // the textbook's worked case: Hasta (13) and 27 years completed open with the Moon
  assert.equal(V.MUDDA[((13 + 27 - 2) % 9) - 1], "mo");
  // twelve months from the Sun's entries: in order, joined, the first at the year's beginning, the Sun a sign further each
  assert.equal(surely(surely(v).now).maas.length, 12);
  assert.equal(surely(surely(v).now).maas[0].from, surely(surely(v).now).from);
  const sunSign = surely(chart.planets.find((p) => p.id === "su")).sign;
  surely(surely(v).now).maas.forEach((m, i) => {
    assert.equal(m.sun, T.SIGNS[(sunSign - 1 + i) % 12]);
    if (i) assert.ok(day(m.from) - day(surely(surely(v).now).maas[i - 1].from) >= 28 * 86400000 && day(m.from) - day(surely(surely(v).now).maas[i - 1].from) <= 33 * 86400000);
    assert.match(m.text, /^सूर्य .+ लग्न से सूर्य .+ भाव में रहेगा/);
    // the month's weight, its word on the card and its closing sentence are one judgement, not three
    assert.ok(Number.isInteger(m.score) && m.score >= 0 && m.score <= 100);
    assert.equal(m.tone, m.score >= 62 ? "strong" : m.score >= 42 ? "mid" : "low");
    assert.match(m.text, m.tone === "low" ? /नया जोखिम और उधार टालें/ : m.tone === "mid" ? /फल मिला-जुला रहेगा/ : /ये दिन (अनुकूल हैं|वर्ष के सबसे अच्छे दिनों में हैं)/);
    assert.doesNotMatch(m.text, m.tone === "low" ? /फल मिला-जुला रहेगा|ये दिन अनुकूल हैं/ : m.tone === "mid" ? /उधार टालें|ये दिन अनुकूल हैं/ : /उधार टालें|फल मिला-जुला रहेगा/);
  });
});

test("the next thirty days by the Moon: the day's tara from the birth nakshatra and the Moon's place from the birth Moon", () => {
  const chart = buildChart(A, NOW);
  const v = V.varshOf(chart, TODAY, NOW);
  const moon = chart.planets.find((p) => p.id === "mo");
  const birthNak = Math.floor(surely(moon).lon / (360 / 27));
  assert.equal(surely(v).days.length, 30);
  assert.equal(surely(v).days[0].d, "2026-12-30");
  assert.equal(surely(v).days[29].d, "2027-01-28");
  const good = ["संपत", "क्षेम", "साधक", "मित्र", "परम मित्र"];
  for (const d of surely(v).days) {
    const nak = T.NAKSHATRAS.indexOf(d.nak);
    const count = ((nak - birthNak + 27) % 27) + 1;
    assert.equal(d.tara, ["परम मित्र", "जन्म", "संपत", "विपत", "क्षेम", "प्रत्यरि", "साधक", "कष्ट (सप्तम)", "मित्र"][count % 9]);
    assert.ok(d.ch >= 1 && d.ch <= 12);
    // both strengths for the day: a good day; the Moon eighth, or one against the day and the other not for it: a day of care
    const [taraGood, taraBad, chGood, chBad] = [good.includes(d.tara), ["विपत", "प्रत्यरि", "कष्ट (सप्तम)"].includes(d.tara), [1, 3, 6, 7, 10, 11].includes(d.ch), [4, 8, 12].includes(d.ch)];
    const bad = d.ch === 8 || (taraBad && !chGood) || (chBad && !taraGood);
    assert.equal(d.tone, bad ? "low" : taraGood && chGood ? "strong" : "mid", d.d);
  }
  // the Moon goes round in 27 days: every tara and both kinds of day are met
  assert.ok(new Set(surely(v).days.map((d) => d.tara)).size === 9);
  assert.ok(surely(v).days.some((d) => d.tone === "strong") && surely(v).days.some((d) => d.tone === "low") && surely(v).days.some((d) => d.tone === "mid"));
  assert.ok(surely(v).days.filter((d) => d.tone === "low").length <= 12, "days of care are the fewer");
});

test("with no birth time there is no year's chart: the years are weighed by dasha and the slow grahas, and the page says why", () => {
  const chart = buildChart({ ...A, timeKnown: false }, NOW);
  const v = V.varshOf(chart, TODAY, NOW);
  assert.equal(surely(v).known, false);
  assert.equal(surely(v).now, null);
  assert.equal(surely(v).years.length, 10);
  assert.ok(surely(v).years.every((y) => /^दशा /.test(y.line)));
  assert.match(surely(v).note, /जन्म समय ज्ञात न होने से/);
  assert.equal(surely(v).days.length, 30);
  // a chart that came from a file, without degrees, has no year at all
  assert.equal(V.varshOf(/** @type {any} */ ({ ...chart, planets: chart.planets.map(({ lon, ...p }) => p) }), TODAY, NOW), null);
});

test("the page carries the year, and every year and term of it explains itself when pressed", () => {
  const chart = buildChart(A, NOW);
  const c = withReading(/** @type {any} */ (chart), /** @type {any} */ ({ input: { questions: [] }, reading: null }), TODAY);
  assert.equal(c.varsh.now.n, 36);
  assert.equal(/** @type {import("./helpers/surely").With<typeof chart, "varsh">} */ (chart).varsh, undefined, "the kept chart is not touched");
  for (let i = 0; i < 10; i += 1) {
    const x = explain(c, `varsh:${i}`, TODAY);
    assert.equal(surely(x).title, `वर्षफल ${c.varsh.years[i].y}`);
    assert.deepEqual(surely(x).blocks.map((b) => b.h), ["यह वर्ष", "वर्ष प्रवेश और वर्ष लग्न", "मुंथा", "मुद्दा दशा", "विंशोत्तरी दशा", "शनि और गुरु का गोचर", "अंक कैसे बना"]);
    assert.equal(surely(surely(x).blocks[3].rows).length, 9);
    assert.ok(surely(x).sub.includes(c.varsh.years[i].word));
    assert.ok(!HARM.test(JSON.stringify(x)));
  }
  for (const k of ["pravesh", "muntha", "adhikari", "mudda", "tara", "ank"]) {
    const x = explain(c, `varsh:${k}`, TODAY);
    assert.ok(x && x.title && x.blocks.length >= 1 && x.blocks.every((b) => b.p.length || (b.rows && b.rows.length)), k);
  }
  assert.equal(explain(c, "varsh:10", TODAY), null);
  assert.equal(explain(c, "varsh:constructor", TODAY), null);
});

test("the tables of the eight kootas: 36 in all, the yoni table the same either way, each sworn enemy at zero", () => {
  assert.equal(M.YONI.length, 14);
  assert.ok([...new Set(T.YONI)].every((y) => M.YONI.includes(y)), "every nakshatra's yoni is in the table");
  M.YONI_PTS.forEach((row, i) => {
    assert.equal(row.length, 14);
    assert.equal(row[i], 4);
    row.forEach((v, j) => assert.equal(v, M.YONI_PTS[j][i], `${M.YONI[i]}–${M.YONI[j]}`));
  });
  for (const [a, b] of [["अश्व", "महिष"], ["गज", "सिंह"], ["मेष", "वानर"], ["सर्प", "नकुल"], ["श्वान", "मृग"], ["मार्जार", "मूषक"], ["गौ", "व्याघ्र"]]) {
    assert.equal(M.YONI_PTS[M.YONI.indexOf(a)][M.YONI.indexOf(b)], 0, `${a}–${b}`);
  }
  assert.equal(M.YONI_PTS.flat().filter((v) => v === 0).length, 14, "only the seven pairs of sworn enemies");
  M.VASHYA_PTS.forEach((row, i) => assert.equal(row[i], 2));
  M.GANA_PTS.forEach((row, i) => assert.equal(row[i], 6));
  assert.ok(M.VASHYA_PTS.flat().every((v) => [0, 0.5, 1, 2].includes(v)) && M.GANA_PTS.flat().every((v) => [0, 1, 5, 6].includes(v)));
});

test("two Kundalis are matched koota by koota from their calculated Moons; a man and a woman take the groom's and the bride's place", () => {
  const [a, b] = [A, B].map((x) => ({ input: { name: x.name, gender: x.gender }, chart: buildChart(x, NOW) }));
  const m = M.milan(a, b);
  assert.deepEqual(surely(m).labels, ["वर", "वधू"]);
  assert.deepEqual(surely(m).sides.map((s) => s.name), ["परीक्षण कुमार", "परीक्षण देवी"], "the man in the groom's place, whichever was asked first");
  assert.deepEqual(M.milan(b, a), m);
  assert.deepEqual(surely(m).sides.map((s) => [s.rashi, s.nakshatra, s.pada, s.varna, s.vashya, s.yoni, s.gana, s.nadi]), [
    ["वृश्चिक", "अनुराधा", 4, "ब्राह्मण", "कीट", "मृग", "देव", "मध्य"],
    ["सिंह", "पूर्वा फाल्गुनी", 2, "क्षत्रिय", "वनचर", "मूषक", "मनुष्य", "मध्य"],
  ]);
  // worked by hand: a Brahmin groom over a Kshatriya bride 1; Keeta with Vanachara 0; the seventh tara one way, the fourth the
  // other 1.5; deer and rat 2; Mars and the Sun friends 5; Deva groom, Manushya bride 6; fourth from each other 7; one nadi 0
  assert.deepEqual(surely(m).koots.map((k) => [k.id, k.max, k.got]), [["varna", 1, 1], ["vashya", 2, 0], ["tara", 3, 1.5], ["yoni", 4, 2], ["maitri", 5, 5], ["gana", 6, 6], ["bhakoot", 7, 7], ["nadi", 8, 0]]);
  assert.equal(surely(m).koots.reduce((s, k) => s + k.max, 0), 36);
  assert.equal(surely(m).total, 22.5);
  assert.equal(surely(m).verdict.title, "मध्यम मिलान: परंपरा में स्वीकार्य");
  assert.match(surely(m).verdict.text[0], /^36 में से 22\.5 गुण मिले/);
  assert.match(surely(m).verdict.text[1], /नाड़ी दोष बना हुआ है और उसका कोई परिहार यहाँ नहीं मिलता/);
  assert.deepEqual(surely(m).koots.filter((k) => k.fault).map((k) => [k.fault, k.parihar]), [["नाड़ी दोष", ""]]);
  for (const k of surely(m).koots) assert.ok(k.what && k.why && k.means && ["strong", "mid", "low"].includes(k.tone), k.id);
  assert.equal(surely(surely(m).mangal).tone, "ok");
  assert.match(surely(surely(m).mangal).text, /^दोनों कुंडलियों में मंगल दोष है/);
  assert.ok(!HARM.test(JSON.stringify(m)), "no dark word and no promise");
});

test("what softens a fault is named and never counted; a pair that is not a man and a woman is held in the order asked, and told so", () => {
  const moon = (/** @type {string} */ name, /** @type {string} */ gender, /** @type {number} */ lon, /** @type {{ mangal?: any, timeKnown?: any }} */ more = {}) => (/** @type {any} */ ({ input: { name, gender }, chart: { planets: [{ id: "mo", lon }], doshas: [{ key: "mangal", status: more.mangal || "नहीं है" }], birth: { timeKnown: more.timeKnown !== false } } }));
  // the same Moon on both sides: every koota full but the nadi, and nothing softens one nakshatra and pada
  const same = M.milan(moon("क", "पुरुष", 225), moon("ख", "स्त्री", 225));
  assert.equal(surely(same).total, 28);
  assert.deepEqual(surely(same).koots.map((k) => k.got), [1, 2, 3, 4, 5, 6, 7, 0]);
  assert.equal(surely(same).koots[7].parihar, "");
  // Krittika and Rohini in Vrisha: one nadi, one sign, two nakshatras
  const nadi = surely(M.milan(moon("क", "पुरुष", 35), moon("ख", "स्त्री", 45))).koots[7];
  assert.deepEqual([nadi.got, nadi.fault], [0, "नाड़ी दोष"]);
  assert.match(surely(nadi.parihar), /राशि एक है पर नक्षत्र अलग/);
  // Mesha and Vrishchika, sixth and eighth from each other, both Mars's
  const bh = M.milan(moon("क", "पुरुष", 5), moon("ख", "स्त्री", 215));
  assert.deepEqual([surely(bh).koots[6].got, surely(bh).koots[6].fault], [0, "भकूट दोष"]);
  assert.match(surely(surely(bh).koots[6].parihar), /स्वामी एक ही हैं/);
  assert.match(surely(bh).verdict.text[1], /परिहार मिलता है|बना हुआ है/);
  // gana depends on who stands where: a Rakshasa bride with a Deva groom 0, a Deva bride with a Rakshasa groom 1
  const [deva, rakshasa] = [3, 30]; // Ashwini, Krittika
  assert.equal(surely(M.milan(moon("क", "पुरुष", deva), moon("ख", "स्त्री", rakshasa))).koots[5].got, 0);
  assert.equal(surely(M.milan(moon("क", "पुरुष", rakshasa), moon("ख", "स्त्री", deva))).koots[5].got, 1);
  // two men: the first asked stands in the groom's place, and the answer says the order matters
  const two = M.milan(moon("क", "पुरुष", rakshasa), moon("ख", "पुरुष", deva));
  assert.deepEqual([surely(two).byGender, surely(two).labels, surely(two).sides[0].name], [false, ["पहला पक्ष", "दूसरा पक्ष"], "क"]);
  assert.match(surely(two).notes[0], /वर और वधू के क्रम से बनी हैं/);
  assert.equal(surely(M.milan(moon("ख", "पुरुष", deva), moon("क", "पुरुष", rakshasa))).koots[5].got, 0);
  // Mangal dosha on one side only is a caution; an unknown time is said; a chart without a calculated Moon cannot be matched
  const one = M.milan(moon("क", "पुरुष", 5, { mangal: "है" }), moon("ख", "स्त्री", 100, { timeKnown: false }));
  assert.equal(surely(surely(one).mangal).tone, "warn");
  assert.match(surely(one).notes.join(" "), /ख का जन्म समय ज्ञात नहीं है/);
  assert.equal(M.milan(moon("क", "पुरुष", 5), { input: {}, chart: { planets: [{ id: "mo", sign: 4 }] } }), null);
});

test("the people's book matches two of its Kundalis and refuses one with itself or one that is gone", async () => {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-milan-")));
  let now = NOW;
  const people = new People(/** @type {any} */ ({ docs, now: () => (now += 1000), build: async (/** @type {import("../jyotish/chart").Shape3} */ b, /** @type {number} */ t) => buildChart(b, t), log: { error: () => {} } }));
  const form = (/** @type {{ name: any; gender: any; ymd: any; time: any; timeKnown?: boolean; place?: { name: string; lat: number; lon: number; zone: string; }; }} */ x) => ({ name: x.name, gender: x.gender, date: x.ymd.map((/** @type {any} */ n) => String(n).padStart(2, "0")).join("-"), time: x.time, timeKind: "exact", place: PLACE });
  const [a, b] = [await people.create(form(A)), await people.create(form(B))];
  const m = people.match(a, b);
  assert.equal(m.total, 22.5);
  assert.deepEqual(m.ids, [a, b]);
  assert.throws(() => people.match(a, a), (e) => e instanceof PeopleError && e.status === 400);
  assert.throws(() => people.match(a, "0123456789abcdef"), (e) => e instanceof PeopleError && e.status === 404);
  // a child's Kundali is not matched for a marriage, and the list says who is of age
  const child = await people.create(form(born("परीक्षण बालक", "पुरुष", [2015, 3, 2], "10:00")));
  assert.throws(() => people.match(a, child), (e) => e instanceof PeopleError && e.code === "not_adult" && e.status === 422);
  assert.deepEqual(people.list().map((p) => [p.id, p.gender, p.adult]).sort(), [[a, "स्त्री", true], [b, "पुरुष", true], [child, "पुरुष", false]].sort());
  // and the page of one of them carries its year
  assert.equal(people.view(a).chart.varsh.now.n, 36);
});
