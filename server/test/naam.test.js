"use strict";
// नामकरण, अंक ज्योतिष and नाम सुधार: three pages beside the Kundali, worked out by rule. No network, no real Google.
// Every birth and name here is made up.

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
/**
 * The value, which must be there.
 * @template T
 * @param {T} x
 * @returns {NonNullable<T>}
 */
const must = (x) => {
  assert.ok(x !== null && x !== undefined);
  return /** @type {NonNullable<T>} */ (x);
};

const { createApp } = require("../app");
const { SUPERADMIN_EMAIL } = require("../config");
const astro = require("../jyotish/astro");
const T = require("../jyotish/tables");
const { buildChart } = require("../jyotish/chart");
const A = require("../jyotish/ank");
const N = require("../jyotish/naam");
const L = require("../jyotish/naam-list");

const NOW = Date.parse("2026-12-30T06:00:00Z");
const TODAY = [2026, 12, 30];
const KASHI = { name: "वाराणसी", lat: 25.3176, lon: 82.9739, zone: "Asia/Kolkata" };
const HARM = /मृत्यु|मौत|देहांत|प्राणघातक|अल्पायु|जीवित नहीं|विधवा|विधुर|तलाक|गारंटी|शत-प्रतिशत|सौ प्रतिशत|लॉटरी|सट्टा|मारक/;

/* ------------------------------------------------------------------ अंक ज्योतिष */

test("the numbers of a birth and of a name are plain arithmetic", () => {
  assert.deepEqual(A.birthOf([1987, 8, 14]), { mool: 5, bhagya: 2 }); // 1+4; 1+9+8+7 + 8 + 1+4 = 38, 11, 2
  assert.deepEqual(A.birthOf([2000, 1, 1]), { mool: 1, bhagya: 4 });
  assert.deepEqual(A.birthOf([1999, 12, 29]), { mool: 2, bhagya: 6 }); // 28 + 3 + 11 = 42
  assert.equal(A.chaldean(["Aarav"]), 11); // 1 1 2 1 6
  assert.equal(A.chaldean(["Aarav", "Sharma"]), 27); // + 3 5 1 2 4 1
  assert.equal(A.digit(27), 9);
  assert.equal(A.digit(38), 2);
  // every letter has a value, 1 to 8 for the Chaldean table (nine is never given to a letter) and 1 to 9 for the other
  for (const c of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
    assert.ok(A.CHALDEAN[c] >= 1 && A.CHALDEAN[c] <= 8, c);
    assert.ok(A.PYTHA[c] >= 1 && A.PYTHA[c] <= 9, c);
  }
  assert.equal("ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((c) => A.PYTHA[c]).join(""), "12345678912345678912345678");
});

test("two numbers are friends as their lords are: the same both ways, and a number is its own best friend", () => {
  for (let a = 1; a <= 9; a += 1) {
    assert.equal(A.pair(a, a), 2);
    for (let b = 1; b <= 9; b += 1) {
      assert.equal(A.pair(a, b), A.pair(b, a));
      assert.ok(A.pair(a, b) >= -2 && A.pair(a, b) <= 2);
    }
  }
  assert.equal(A.pair(1, 2), 2); // the Sun and the Moon
  assert.equal(A.pair(1, 8), -2); // the Sun and Saturn
  assert.equal(A.pair(5, 6), 2); // Mercury and Venus
  assert.equal(A.pair(3, 9), 2); // Jupiter and Mars
  assert.equal(A.pair(3, 6), -1); // Jupiter holds Venus an enemy, Venus holds Jupiter even
});

test("a compound number is read from 10 to 52, and a larger total is brought within the table", () => {
  assert.equal(A.compound(9), null);
  assert.equal(must(A.compound(19)).tone, "strong");
  assert.equal(must(A.compound(16)).tone, "low");
  assert.equal(must(A.compound(30)).tone, "mid");
  assert.equal(must(A.compound(52)).text, must(A.compound(43)).text); // the later ones repeat the earlier
  assert.equal(must(A.compound(33)).text, must(A.compound(24)).text);
  assert.equal(must(A.compound(68)).n, 14);
  assert.equal(A.compound(53), null); // 5 + 3 = 8
  for (let n = 10; n <= 52; n += 1) assert.ok(must(A.compound(n)).text.length > 20, `no meaning for ${n}`);
  for (const [n, same] of Object.entries(A.SAME)) assert.ok(A.COMPOUND[/** @type {keyof typeof A.COMPOUND} */ (same)], `${n} points at ${same}`);
});

test("the whole reading: both numbers, the name letter by letter, the grid, the lucky things and the years", () => {
  const r = A.ankOf({ name: "  aarav   SHARMA ", date: "1987-08-14" }, TODAY, NOW);
  assert.equal(r.name, "Aarav Sharma");
  assert.deepEqual([r.mool.n, r.mool.lord, r.bhagya.n, r.bhagya.lord], [5, "बुध", 2, "चंद्र"]);
  assert.deepEqual(r.naam.words.map((w) => [w.word, w.total]), [["Aarav", 11], ["Sharma", 16]]);
  assert.deepEqual(r.naam.words[0].letters.map((l) => l.v), [1, 1, 2, 1, 6]);
  assert.deepEqual([r.naam.fit.total, r.naam.fit.n, must(r.naam.fit.compound).n], [27, 9, 27]);
  assert.equal(r.naam.fit.lines.length, 3);
  assert.equal(r.naam.pytha.total, 40); // 1 1 9 1 4 + 1 8 1 9 4 1
  assert.equal(r.naam.soul.n, 5); // a a a + a a = 5
  assert.equal(r.naam.outer.n, 8); // 9 4 + 1 8 9 4 = 35
  // the grid: 1 4 0 8 1 9 8 7, with the मूलांक (the day has two digits) and the भाग्यांक
  const count = Object.fromEntries(r.loshu.grid.flat().map((c) => [c.n, c.count]));
  assert.deepEqual(count, { 1: 2, 2: 1, 3: 0, 4: 1, 5: 1, 6: 0, 7: 1, 8: 2, 9: 1 });
  assert.deepEqual(r.loshu.grid.map((row) => row.map((c) => c.n)), [[4, 9, 2], [3, 5, 7], [8, 1, 6]]);
  assert.deepEqual(r.loshu.added, [5, 2]);
  assert.deepEqual(r.loshu.missing.map((m) => m.n), [3, 6]);
  assert.deepEqual(r.loshu.repeats.map((m) => m.n), [1, 8]);
  assert.equal(r.loshu.lines.length, 8);
  assert.equal(must(r.loshu.lines.find((l) => l.name === "संकल्प की रेखा")).state, "full"); // 9 5 1
  // a day of one digit, or a ten, does not put the मूलांक in twice
  assert.deepEqual(A.ankOf({ name: "Tara Devi", date: "2000-01-01" }, TODAY, NOW).loshu.added, [4]);
  assert.deepEqual(A.ankOf({ name: "Tara Devi", date: "2000-01-20" }, TODAY, NOW).loshu.added, [5]);
  // the personal year: the day and month of birth with the running year
  assert.equal(r.time.now.year, 2026);
  assert.equal(r.time.now.n, 5); // 1+4 + 8 + 2+0+2+6 = 23
  assert.equal(r.time.now.months.length, 12);
  assert.equal(r.time.now.months.filter((m) => m.now).length, 1);
  assert.equal(r.time.now.months[11].now, true);
  assert.deepEqual(r.time.ahead.map((y) => y.n), [5, 6, 7, 8, 9, 1, 2, 3, 4]);
  for (const y of r.time.ahead) assert.ok(y.value >= 0 && y.value <= 100 && ["strong", "mid", "low"].includes(y.tone));
  assert.ok(r.lucky.numbers.includes(5) && r.lucky.numbers.includes(2));
  assert.deepEqual(r.lucky.days, ["बुधवार", "सोमवार"]);
  assert.match(r.note, /मान्यता/);
  assert.doesNotMatch(JSON.stringify(r), HARM);
});

test("what is typed is checked, and the answer to a mistake is a sentence in Hindi", () => {
  const says = (/** @type {any} */ b, /** @type {RegExp} */ re) => assert.throws(() => A.ankOf(b, TODAY, NOW), (e) => e instanceof A.AnkError && e.status === 400 && re.test(e.message));
  says({ name: "", date: "1990-01-01" }, /नाम लिखें/);
  says({ name: "आरव", date: "1990-01-01" }, /अंग्रेज़ी अक्षरों में/);
  says({ name: "Aarav2", date: "1990-01-01" }, /केवल अंग्रेज़ी अक्षर/);
  says({ name: "A", date: "1990-01-01" }, /कम से कम दो/);
  says({ name: "a".repeat(61), date: "1990-01-01" }, /बहुत लंबा/);
  says({ name: "Aarav", date: "1990-02-30" }, /जन्म तिथि सही नहीं/);
  says({ name: "Aarav", date: "1890-02-10" }, /1900/);
  says({ name: "Aarav", date: "2027-02-10" }, /भविष्य/);
  says(null, /नाम लिखें/);
  assert.deepEqual(A.readName("o'brien-smith"), ["O", "Brien", "Smith"]);
});

/* ------------------------------------------------------------------ नाम सुधार */

const bones = (/** @type {string} */ w) => w.toLowerCase().replace(/(.)\1/g, "$1").replace(/[aeiouy]/g, "").replace(/x/g, "ksh").replace(/f/g, "ph").replace(/w/g, "v").replace(/(.)\1/g, "$1").replace(/h$/, "");
test("a spelling is changed only in ways that keep the sound, and never into something nobody would write", () => {
  const of = (/** @type {string} */ w) => A.variants(w).map((v) => v.word);
  assert.ok(of("Rohit").includes("Rohitt") && of("Rohit").includes("Rohith") && of("Rohit").includes("Roheet"));
  assert.ok(of("Lakshmi").includes("Laxmi") && of("Lakshmi").includes("Laakshmi"));
  assert.ok(of("Raj").includes("Raaj") && of("Raj").includes("Rajj"));
  assert.equal(of("Vivek").includes("Wivek"), false); // the first letter is never swapped
  assert.ok(of("Vivek").includes("Viwek"));
  assert.equal(of("Rohit").some((w) => /oo|Rohita/.test(w)), false); // "oo" is read as another vowel, and an added "a" makes another name
  assert.ok(of("Sunil").includes("Soonil")); // but "oo" for "u" is the same sound
  for (const w of ["Rohit", "Lakshmi", "Sunil", "Priya", "Neha", "Aarav", "Vivek", "Chetan", "Phalguni", "Akshay"]) {
    const all = A.variants(w);
    assert.ok(all.length > 0, w);
    assert.equal(new Set(all.map((v) => v.word)).size, all.length, `${w}: a spelling twice`);
    for (const v of all) {
      assert.notEqual(v.word.toLowerCase(), w.toLowerCase());
      assert.doesNotMatch(v.word.toLowerCase(), /(.)\1\1|vw|wv|[^aeiou]{5}/, `${w} → ${v.word}`);
      assert.ok(v.word.length <= w.length + 3 && v.changes.length >= 1 && v.changes.length <= 2);
      assert.equal(v.word[0], w[0], `${w} → ${v.word}: the first letter stays`);
      // the consonants are the same ones in the same order: the name is still said the same way
      assert.equal(bones(v.word), bones(w), `${w} → ${v.word}: the consonants changed`);
    }
  }
});

test("name correction: the present spelling is weighed, and only better spellings are offered", () => {
  const low = A.sudharOf({ name: "Ritesh Verma", date: "1995-11-23" }, TODAY, NOW);
  assert.deepEqual([low.birth.mool, low.birth.bhagya], [5, 4]);
  assert.equal(low.now.total, 38);
  assert.equal(low.now.tone, "low");
  assert.match(low.verdict, /मेल नहीं खाता/);
  assert.ok(low.options.length > 0);
  assert.equal(low.options[0].name, "Rittesh Verma");
  for (const o of low.options) {
    assert.ok(o.score > low.now.score && o.tone !== "low", o.name);
    assert.ok(!o.compound || o.compound.tone !== "low", `${o.name}: a compound number of caution is never offered`);
    assert.match(o.name, / Verma$/); // only the chosen word changes
    assert.equal(o.total, A.chaldean(o.name.split(" ")));
    assert.equal(o.lines.length, 3);
  }
  for (let i = 1; i < low.options.length; i += 1) assert.ok(low.options[i - 1].score >= low.options[i].score, "best first");
  for (const i of low.initials) assert.equal(i.total, low.now.total + A.CHALDEAN[i.letter]);
  assert.ok(low.best.every((b) => A.pair(b.n, 5) + A.pair(b.n, 4) >= 2));
  // the other word, when it is the one chosen
  const sur = A.sudharOf(/** @type {any} */ ({ name: "Ritesh Verma", date: "1995-11-23", part: 1 }), TODAY, NOW);
  assert.equal(sur.part, 1);
  for (const o of sur.options) assert.match(o.name, /^Ritesh /);
  // a name that already suits is told so
  const good = A.sudharOf({ name: "Neha Joshi", date: "1999-12-05" }, TODAY, NOW);
  assert.equal(good.now.tone, "strong");
  assert.match(good.verdict, /आवश्यकता नहीं/);
  // the honest notes are always there
  assert.ok(low.notes.some((n) => /क़ानूनी प्रक्रिया/.test(n)) && low.notes.some((n) => /मान्यता/.test(n)));
  assert.doesNotMatch(JSON.stringify([low, sur, good]), HARM);
});

/* ------------------------------------------------------------------ नामकरण */

test("a name's first sound: the consonant and its vowel's class, by the conventions of the Hindi belt", () => {
  assert.deepEqual(N.soundOf("माधव"), { c: "म", v: "a" });
  assert.deepEqual(N.soundOf("मीरा"), { c: "म", v: "i" });
  assert.deepEqual(N.soundOf("आरव"), { c: "", v: "a" });
  assert.deepEqual(N.soundOf("ऐश्वर्या"), { c: "", v: "e" });
  assert.deepEqual(N.soundOf("श्रेया"), { c: "स", v: "e" }); // श with स, a conjunct by its first consonant
  assert.deepEqual(N.soundOf("बलराम"), { c: "व", v: "a" }); // ब with व
  assert.deepEqual(N.soundOf("प्रियांश"), { c: "प", v: "i" });
  assert.deepEqual(N.soundOf("ऋषभ"), { c: "र", v: "i" });
  assert.deepEqual(N.soundOf("क्षितिज"), { c: "क", v: "i" });
  assert.deepEqual(N.soundOf("कृष्ण"), { c: "क", v: "i" });
  assert.deepEqual(N.soundOf("ज्ञान"), { c: "ज", v: "a" });
  assert.equal(N.soundOf("Aarav"), null);
  assert.equal(N.soundOf(""), null);
  // the chakra: 108 syllables, four to a nakshatra, each read back to a sound
  assert.equal(N.CHAKRA.length, 108);
  for (const e of N.CHAKRA) assert.ok(typeof e.c === "string" && e.v, e.akshar);
  assert.equal(N.CHAKRA.filter((e) => e.any).map((e) => e.akshar).join(" "), "घ ङ छ ष ण ठ धा फा ढा थ झ ञ");
  assert.equal(N.fits(must(N.soundOf("ध्रुव")), must(N.CHAKRA.find((e) => e.akshar === "धा"))), true); // ध has one syllable: every ध name is its
  assert.equal(N.fits(must(N.soundOf("मीरा")), must(N.CHAKRA.find((e) => e.akshar === "मा"))), false);
});

test("the list of names: each with its English spelling and meaning, each with a syllable of the chakra to stand under", () => {
  assert.ok(L.BOYS.length >= 350 && L.GIRLS.length >= 350);
  const all = [...N.CHAKRA, ...N.ABHIJIT.letters];
  for (const [who, list] of [["boys", L.BOYS], ["girls", L.GIRLS]]) {
    assert.equal(new Set(/** @type {Extract<typeof list, { map: unknown }>} */ (list).map((n) => n.hi)).size, list.length, `${who}: a name twice`);
    for (const n of list) {
      assert.match(/** @type {Extract<typeof n, { hi: unknown }>} */ (n).hi, /^[\u0900-\u097F]+$/, /** @type {Extract<typeof n, { hi: unknown }>} */ (n).hi);
      assert.match(/** @type {Extract<typeof n, { en: unknown }>} */ (n).en, /^[A-Z][a-z]+$/, /** @type {Extract<typeof n, { en: unknown }>} */ (n).en);
      assert.ok(/** @type {Extract<typeof n, { meaning: unknown }>} */ (n).meaning && /** @type {Extract<typeof n, { meaning: unknown }>} */ (n).meaning.length >= 2 && /** @type {Extract<typeof n, { meaning: unknown }>} */ (n).meaning.length <= 60, /** @type {Extract<typeof n, { hi: unknown }>} */ (n).hi);
      assert.ok(all.some((e) => N.fits(must(N.soundOf(/** @type {Extract<typeof n, { hi: unknown }>} */ (n).hi)), e)), `${/** @type {Extract<typeof n, { hi: unknown }>} */ (n).hi} has no syllable`);
    }
  }
  assert.doesNotMatch(JSON.stringify(L), HARM);
});

test("the syllable is the one the Kundali gives for the same birth, at many births", () => {
  const births = [["1987-08-14", "06:20"], ["2026-11-03", "06:20"], ["2026-12-25", "23:45"], ["2025-03-09", "00:10"], ["2024-02-29", "12:00"], ["2026-06-21", "18:30"], ["2023-10-01", "03:33"], ["2026-01-15", "09:09"], ["2026-09-09", "21:21"], ["2022-07-07", "07:07"]];
  for (const [date, time] of births) {
    for (const place of [KASHI, { name: "लंदन", lat: 51.5072, lon: -0.1276, zone: "Europe/London" }]) {
      const r = N.naamkaranOf({ gender: "स्त्री", date, time, timeKind: "exact", place }, NOW);
      const chart = buildChart({ name: "शिशु", gender: "स्त्री", ymd: date.split("-").map(Number), time, timeKnown: true, timeSure: true, place }, NOW);
      const row = Object.fromEntries(chart.avakhada);
      const mo = must(chart.planets.find((p) => p.id === "mo"));
      assert.equal(r.moon.akshar, row["नामाक्षर"], `${date} ${time} ${place.name}`);
      assert.deepEqual([r.moon.nakName, r.moon.pada, r.moon.sign], [mo.nak, mo.pada, mo.sign]);
      assert.equal(r.rings[0].syllables[0].akshar, r.moon.akshar);
      assert.equal(Object.fromEntries(r.rows)["गण"], row["गण"]);
      assert.equal(Object.fromEntries(r.rows)["नाड़ी"], row["नाड़ी"]);
    }
  }
});

test("नामकरण: the syllable, three rings of names, each name once, the numbers, the days and the honest notes", () => {
  const r = N.naamkaranOf({ gender: "पुरुष", date: "2026-11-03", time: "06:20", timeKind: "exact", place: KASHI, surname: "Sharma", idea: "विहान", ideaEn: "Vihaan" }, NOW);
  assert.deepEqual([r.moon.nakName, r.moon.pada, r.moon.akshar, r.moon.signName], ["मघा", 1, "मा", "सिंह"]);
  assert.deepEqual(r.rings.map((g) => g.key), ["pada", "nak", "rashi"]);
  assert.deepEqual(r.rings[1].syllables.map((s) => s.akshar), ["मी", "मू", "मे"]);
  assert.deepEqual(r.rings[2].syllables.map((s) => s.akshar), ["मो", "टा", "टी", "टू", "टे"]); // the rest of Leo's nine
  const names = r.rings.flatMap((g) => g.syllables.flatMap((s) => s.names));
  assert.equal(names.length, r.total);
  assert.equal(new Set(names.map((n) => n.hi)).size, names.length, "a name is offered once");
  assert.ok(r.rings[0].syllables[0].names.length >= 5);
  for (const s of r.rings.flatMap((g) => g.syllables)) {
    for (const n of s.names) {
      assert.equal(n.for, "पुरुष");
      assert.equal(n.total, A.chaldean([n.en, "Sharma"]), `${n.hi}: the surname is counted`);
      assert.ok(N.fits(must(N.soundOf(n.hi)), must(N.CHAKRA.find((e) => e.akshar === s.akshar))), `${n.hi} under ${s.akshar}`);
    }
    for (let i = 1; i < s.names.length; i += 1) assert.ok(must(s.names[i - 1].score) >= must(s.names[i].score), "the best number first");
  }
  assert.deepEqual([r.numbers.mool, r.numbers.bhagya], [3, 6]);
  // the name in mind: not of this birth's letters, and it is said so; its number is weighed all the same
  assert.equal(must(must(r.idea).akshar).tone, "low");
  assert.match(must(must(r.idea).akshar).text, /रोहिणी/);
  assert.equal(must(must(r.idea).number).total, A.chaldean(["Vihaan", "Sharma"]));
  const fits = N.naamkaranOf({ gender: "पुरुष", date: "2026-11-03", time: "06:20", timeKind: "exact", place: KASHI, idea: "मयंक" }, NOW);
  assert.equal(must(must(fits.idea).akshar).tone, "strong");
  assert.equal(must(fits.idea).number, null);
  // Magha is a gandmool star: said, calmly
  assert.ok(r.cautions.some((c) => c.title === "गंडमूल नक्षत्र" && /चिंता की बात नहीं/.test(c.text)));
  // the ceremony: the eleventh and twelfth day, then days the rules allow
  assert.deepEqual(r.sanskar.days.map((d) => d.d), ["2026-11-13", "2026-11-14"]);
  assert.ok(r.sanskar.good.length >= 3 && r.sanskar.good.length <= 8);
  for (const d of r.sanskar.good) {
    assert.ok(d.d >= "2026-12-30", d.d);
    assert.ok(["सोमवार", "बुधवार", "गुरुवार", "शुक्रवार"].includes(d.vara), d.vara);
    assert.ok(N.GOOD_NAK.map((n) => T.NAKSHATRAS[n]).includes(d.nak), d.nak);
    assert.doesNotMatch(d.tithi, /चतुर्थी|नवमी|चतुर्दशी|अमावस्या/);
    assert.ok(["परम मित्र", "जन्म", "संपत", "क्षेम", "साधक", "मित्र"].includes(d.tara), d.tara);
  }
  assert.ok(r.notes.some((n) => /सहेजा नहीं जाता/.test(n)));
  assert.doesNotMatch(JSON.stringify([r, fits]), HARM);
  // a girl gets girls' names, and "अन्य" both
  const girl = N.naamkaranOf({ gender: "स्त्री", date: "2026-11-03", time: "06:20", timeKind: "exact", place: KASHI }, NOW);
  assert.ok(girl.rings[0].syllables[0].names.every((n) => n.for === "स्त्री"));
  const any = N.naamkaranOf({ gender: "अन्य", date: "2026-11-03", time: "06:20", timeKind: "exact", place: KASHI }, NOW);
  assert.equal(any.rings[0].syllables[0].names.length, r.rings[0].syllables[0].names.length + girl.rings[0].syllables[0].names.length);
});

test("a birth near the edge of a quarter is told so, and one in Abhijit gets its syllable too", () => {
  const g = 37; // any quarter: find when the Moon leaves it, and be born five minutes before
  const leave = N.whenAt((g + 1) * (360 / 108), Date.parse("2026-10-10T00:00:00Z"));
  const at = (/** @type {number} */ ms) => {
    const d = new Date(ms + 330 * 60000);
    return { date: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`, time: `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}` };
  };
  const near = N.naamkaranOf({ gender: "पुरुष", ...at(leave - 6 * 60000), timeKind: "exact", place: KASHI }, NOW);
  assert.equal(near.moon.akshar, N.CHAKRA[g].akshar);
  assert.ok(/** @type {Extract<typeof near.moon, { leftMin: unknown }>} */ (near.moon).leftMin >= 4 && /** @type {Extract<typeof near.moon, { leftMin: unknown }>} */ (near.moon).leftMin <= 8, String(/** @type {Extract<typeof near.moon, { leftMin: unknown }>} */ (near.moon).leftMin));
  assert.ok(near.cautions.some((c) => c.title === "जन्म चरण की सीमा के पास है" && c.text.includes(`“${N.CHAKRA[g + 1].akshar}”`)));
  const far = N.naamkaranOf({ gender: "पुरुष", ...at(leave - 3 * 3600000), timeKind: "about", place: KASHI }, NOW);
  assert.ok(far.cautions.some((c) => c.title === "समय अनुमानित है"));
  // the Moon at 278 degrees: the last quarter of Uttarashadha, and Abhijit's second
  const abhijit = N.naamkaranOf({ gender: "स्त्री", ...at(N.whenAt(278, Date.parse("2026-10-20T00:00:00Z"))), timeKind: "exact", place: KASHI }, NOW);
  assert.deepEqual(abhijit.rings.map((r) => r.key), ["pada", "abhijit", "nak", "rashi"]);
  assert.equal(abhijit.moon.akshar, "जी");
  assert.equal(abhijit.rings[1].syllables[0].akshar, "जे");
});

test("with no birth time, every quarter the Moon crossed that day is given with its hours", () => {
  const r = N.naamkaranOf({ gender: "स्त्री", date: "2026-11-03", timeKind: "unknown", place: KASHI }, NOW);
  assert.equal(r.birth.known, false);
  assert.deepEqual(r.rings.map((g) => g.key), ["day", "rashi"]);
  assert.deepEqual(r.rings[0].syllables.map((s) => s.akshar), ["डो", "मा", "मी", "मू", "मे"]);
  assert.match(must(r.rings[0].syllables[0].span), /^दिन के आरंभ से /);
  assert.match(must(r.rings[0].syllables[4].span), / से दिन के अंत तक$/);
  assert.equal(r.rings[0].syllables[1].span, "03:46 रात्रि से 09:39 प्रातः तक");
  assert.equal(Object.fromEntries(r.rows)["संभावित अक्षर"], "डो, मा, मी, मू, मे");
  assert.equal(Object.fromEntries(r.rows)["गण"], undefined); // two nakshatras that day: nothing that hangs on one is said
  assert.ok(r.cautions.some((c) => c.title === "जन्म समय ज्ञात नहीं"));
  const names = r.rings.flatMap((g) => g.syllables.flatMap((s) => s.names.map((n) => n.hi)));
  assert.equal(new Set(names).size, names.length);
  // the days for the ceremony are still given, by the day's own strength: there is no birth star to count a tara from
  assert.ok(r.sanskar.good.length >= 3 && r.sanskar.good.every((d) => d.tara === ""));
});

test("नामकरण checks what is typed", () => {
  const says = (/** @type {any} */ b, /** @type {RegExp} */ re) => assert.throws(() => N.naamkaranOf(b, NOW), (e) => (e instanceof N.NaamError || e instanceof A.AnkError) && e.status === 400 && re.test(e.message));
  const ok = { gender: "पुरुष", date: "2026-11-03", time: "06:20", timeKind: "exact", place: KASHI };
  says({ ...ok, gender: "x" }, /बालक या बालिका/);
  says({ ...ok, date: "2026-13-03" }, /जन्म तिथि सही नहीं/);
  says({ ...ok, time: "25:00" }, /जन्म समय लिखें/);
  says({ ...ok, place: {} }, /जन्म स्थान सूची से चुनें/);
  says({ ...ok, place: { ...KASHI, zone: "Mars/Olympus" } }, /समय क्षेत्र/);
  says({ ...ok, date: "2027-03-03" }, /भविष्य/);
  says({ ...ok, surname: "शर्मा" }, /अंग्रेज़ी अक्षरों में/);
  says(undefined, /बालक या बालिका/);
});

test("no sentence of these pages foretells harm", () => {
  for (const f of ["ank.js", "naam.js", "naam-list.js"]) assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "..", "jyotish", f), "utf8"), HARM, f);
  for (let m = 1; m <= 9; m += 1) {
    for (let b = 1; b <= 9; b += 1) for (let t = 10; t <= 60; t += 1) assert.doesNotMatch(JSON.stringify(A.fitOf(t, m, b)), HARM);
  }
  for (let n = 1; n <= 9; n += 1) assert.ok(A.number(n).nature.length > 40 && A.number(n).mantra && A.number(n).day && A.number(n).gem);
});

/* ------------------------------------------------------------------ over the wire */

function fakeGoogle() {
  let lastNonce = "";
  return () => ({
    authUrl: (/** @type {any} */ { state, nonce }) => {
      lastNonce = nonce;
      return `https://accounts.google.com/fake?state=${state}`;
    },
    exchange: async (/** @type {any} */ code) => ({ email: code, emailVerified: true, name: "Test Person", picture: "", nonce: lastNonce }),
  });
}

async function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-naam-"));
  const made = createApp({ dataDir: dir, buildDir: path.join(dir, "no-build"), env: { SETUP_TOKEN: "setup-token-123" }, google: fakeGoogle(), now: () => NOW, holidayFetch: async () => { throw new Error("no network in tests"); }, flightWatch: false, liveBook: false });
  const server = await new Promise((res) => {
    const s = made.app.listen(0, "127.0.0.1", () => res(s));
  });
  const port = server.address().port;
  const request = (/** @type {string} */ method, /** @type {string} */ url, /** @type {{ cookie?: any, body?: any, csrf?: any }} */ { cookie, body, csrf = true } = {}) =>
    new Promise((resolve, reject) => {
      const h = {};
      if (cookie) h.cookie = cookie;
      if (csrf && method !== "GET") h["x-requested-with"] = "vpt";
      const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
      if (payload) Object.assign(h, { "content-type": "application/json", "content-length": payload.length });
      const r = http.request({ host: "127.0.0.1", port, method, path: url, headers: h }, (res) => {
        /**
         * @type {any[] | readonly Uint8Array<ArrayBufferLike>[]}
         */
        const parts = [];
        res.on("data", (c) => /** @type {Extract<typeof parts, { push: unknown }>} */ (parts).push(c));
        res.on("end", () => {
          const raw = Buffer.concat(parts).toString("utf8");
          let json = null;
          try {
            json = JSON.parse(raw);
          } catch (_) {
            /* not JSON */
          }
          resolve({ status: res.statusCode, headers: res.headers, json, raw, jar: (res.headers["set-cookie"] || []).map((c) => c.split(";")[0]).filter((c) => !/=$/.test(c)).join("; ") });
        });
      });
      r.on("error", reject);
      if (payload) r.write(payload);
      r.end();
    });
  const login = async (/** @type {string | number | boolean} */ email) => {
    const start = await request("GET", "/api/auth/google/start");
    const state = new URL(start.headers.location).searchParams.get("state");
    return (await request("GET", `/api/auth/google/callback?state=${state}&code=${encodeURIComponent(email)}`, { cookie: start.jar })).jar;
  };
  await request("POST", "/api/setup", { body: { token: "setup-token-123", googleClientId: "1234567890-abcdefgh.apps.googleusercontent.com", googleClientSecret: "GOCSPX-super-secret-value" } });
  return { dir, request, login, close: () => new Promise((r) => server.close(r)) };
}

const files = (/** @type {fs.PathLike} */ dir) => fs.readdirSync(dir, { recursive: true }).map(String).sort();

test("the three pages are for superadmins only, answer by rule, and keep nothing", async (t) => {
  const s = await boot();
  t.after(s.close);
  const owner = await s.login(SUPERADMIN_EMAIL);
  await s.request("POST", "/api/admin/admins", { cookie: owner, body: { email: "helper@example.com", invite: false } });
  const helper = await s.login("helper@example.com");
  const birth = { gender: "पुरुष", date: "2026-11-03", time: "06:20", timeKind: "exact", place: KASHI };
  const bodies = { naamkaran: birth, ank: { name: "Aarav Sharma", date: "1987-08-14" }, sudhar: { name: "Ritesh Verma", date: "1995-11-23" } };

  for (const [kind, body] of Object.entries(bodies)) {
    const url = `/api/admin/naam/${kind}`;
    assert.equal((await s.request("POST", url, { body: body })).status, 401, `${kind} without a session`);
    const asAdmin = await s.request("POST", url, { cookie: helper, body });
    assert.equal(asAdmin.status, 403, `${kind} as an admin`);
    assert.equal(/मघा|Aarav|Rittesh/.test(asAdmin.raw), false);
    assert.equal((await s.request("POST", url, { cookie: owner, body, csrf: false })).status, 403, `${kind} without the request header`);
  }

  const before = files(s.dir);
  let r = await s.request("POST", "/api/admin/naam/naamkaran", { cookie: owner, body: birth });
  assert.equal(r.status, 200);
  assert.equal(r.headers["cache-control"], "no-store");
  assert.equal(r.json.naamkaran.moon.akshar, "मा");
  assert.deepEqual(r.json.naamkaran, JSON.parse(JSON.stringify(N.naamkaranOf(birth, NOW))));
  r = await s.request("POST", "/api/admin/naam/ank", { cookie: owner, body: bodies.ank });
  assert.equal(r.status, 200);
  assert.equal(r.json.ank.naam.fit.total, 27);
  assert.equal(r.json.ank.time.now.year, 2026);
  r = await s.request("POST", "/api/admin/naam/sudhar", { cookie: owner, body: bodies.sudhar });
  assert.equal(r.status, 200);
  assert.equal(r.json.sudhar.options[0].name, "Rittesh Verma");

  // a mistake is answered in Hindi; a page that is not there is not found
  r = await s.request("POST", "/api/admin/naam/ank", { cookie: owner, body: { name: "आरव", date: "1987-08-14" } });
  assert.deepEqual([r.status, r.json.error], [400, "invalid"]);
  assert.match(r.json.message, /अंग्रेज़ी अक्षरों में/);
  r = await s.request("POST", "/api/admin/naam/naamkaran", { cookie: owner, body: { ...birth, place: null } });
  assert.equal(r.status, 400);
  assert.equal((await s.request("POST", "/api/admin/naam/constructor", { cookie: owner, body: {} })).status, 404);
  assert.equal((await s.request("POST", "/api/admin/naam/__proto__", { cookie: owner, body: {} })).status, 404);
  assert.equal((await s.request("GET", "/api/admin/naam/ank", { cookie: owner })).status, 404);

  // nothing of a child's birth or of a name was written anywhere
  const after = files(s.dir);
  assert.deepEqual(after.filter((f) => !before.includes(f)), []);
  for (const f of after) {
    const full = path.join(s.dir, f);
    if (fs.statSync(full).isFile()) assert.equal(/Rittesh|Ritesh|Aarav|मघा/.test(fs.readFileSync(full, "utf8")), false, f);
  }
});
