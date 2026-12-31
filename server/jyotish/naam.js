"use strict";
// नामकरण: a child's name from the birth details, a section of its own beside the Kundali (30 Dec 2026, the owner:
// "chhote bachcho ka naamkaran unke birth details ke aadhaar par (alag section kundali se alag)").
//
// The tradition is one table, the अवकहड़ा चक्र: each of the 27 nakshatras has four quarters (चरण) and each quarter a
// syllable, 108 in all. The syllable of the quarter the Moon stood in at birth is the name's first sound. So this file
//   FINDS   the Moon's nakshatra and quarter at the moment of birth (the chart's own arithmetic), and when the Moon came
//           into that quarter and left it, so that a birth close to the edge is told so. With no birth time it gives every
//           quarter the Moon crossed that day, each with its hours.
//   MATCHES names to a syllable by their first sound: the consonant and the class of its vowel (अ/आ, इ/ई, उ/ऊ, ए/ऐ, ओ/औ).
//           The usual conventions of the Hindi belt are kept and said on the page: ब is read with व and श with स (the
//           chakra has neither), a conjunct goes by its first consonant (प्र with प, श्र with स), ऋ is read as रि, and a
//           consonant that has one syllable in the whole chakra (घ, छ, ठ, ध, फ …) takes every name that begins with it.
//   OFFERS  names from a built-in list (naam-list.js) in three rings: the quarter's own syllable, the nakshatra's other
//           three, and the rest of the Moon sign's nine. Each with its meaning and its number against the child's birth
//           numbers (ank.js). A name the family already has in mind is tested the same way.
//   DAYS    for the ceremony: the eleventh and twelfth day, and the coming days whose nakshatra, tithi and weekday the
//           muhurta texts allow for a naming, with the day's star counted from the child's.
//
// Nothing is stored and nothing is sent to an AI: a child's details go in, the answer comes back, and that is all.
const astro = require("./astro");
const T = require("./tables");
const ank = require("./ank");
const { BOYS, GIRLS } = require("./naam-list");

const { DAY, norm } = astro;
const SPAN = 360 / 27;
const PADA = SPAN / 4;
const two = (/** @type {number} */ n) => String(n).padStart(2, "0");
const dateWords = (/** @type {number[]} */ [y, m, d]) => `${d} ${T.GREGORIAN[m - 1]} ${y}`;
const iso = (/** @type {number[]} */ [y, m, d]) => `${y}-${two(m)}-${two(d)}`;
function wall(/** @type {number} */ ms, /** @type {string} */ zone) {
  const d = new Date(ms + astro.offsetAt(zone, ms) * 60000);
  return { ymd: [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()], h: d.getUTCHours(), m: d.getUTCMinutes(), day: d.getUTCDay() };
}
const clock = (/** @type {WallOut} */ w) => `${two(((w.h + 11) % 12) + 1)}:${two(w.m)} ${w.h < 4 ? "रात्रि" : w.h < 12 ? "प्रातः" : w.h < 16 ? "दोपहर" : w.h < 20 ? "सायं" : "रात्रि"}`;
const whenWords = (/** @type {number} */ ms, /** @type {string} */ zone) => {
  const w = wall(ms, zone);
  return `${w.ymd[2]} ${T.GREGORIAN[w.ymd[1] - 1]}, ${clock(w)}`;
};

/* ------------------------------------------------------------------ a name's first sound */
/** @type {Record<string, string>} */ const VOWEL = { अ: "a", आ: "a", इ: "i", ई: "i", उ: "u", ऊ: "u", ए: "e", ऐ: "e", ओ: "o", औ: "o", ऑ: "o", ॐ: "o" };
/** @type {Record<string, string>} */ const MATRA = { "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "ृ": "i", "े": "e", "ै": "e", "ो": "o", "ौ": "o", "ॉ": "o" };
/** @type {Record<string, string>} */ const READ_AS = { ब: "व", श: "स" };
const CONSONANT = /[\u0915-\u0939]/;
/** The first sound of a word in Devanagari: its consonant ("" for a vowel) and its vowel's class. null when there is none. */
function soundOf(/** @type {string} */ word) {
  const s = [...String(word === undefined || word === null ? "" : word).normalize("NFC").replace(/[^\u0900-\u097F]/g, "")];
  const first = s[0];
  if (!first) return null;
  if (first === "ऋ") return { c: "र", v: "i" };
  if (VOWEL[first]) return { c: "", v: VOWEL[first] };
  if (!CONSONANT.test(first)) return null;
  let i = 1;
  if (s[i] === "़") i += 1;
  while (s[i] === "्" && CONSONANT.test(s[i + 1] || "")) {
    i += 2;
    if (s[i] === "़") i += 1;
  }
  return { c: READ_AS[first] || first, v: MATRA[s[i]] || "a" };
}

/* ------------------------------------------------------------------ the chakra's 108 syllables */
/** @type {Shape[]} */
const CHAKRA = T.LETTERS.flatMap((row, nak) => row.map((akshar, i) => ({ akshar, nak, pada: i + 1, ...soundOf(akshar) })));
const times = CHAKRA.reduce((m, e) => m.set(e.c, (m.get(e.c) || 0) + 1), new Map());
for (const e of CHAKRA) e.any = Boolean(e.c) && times.get(e.c) === 1; // घ, छ, ठ, ध, फ …: the consonant's only syllable
// अभिजित, the twenty-eighth: the last quarter of उत्तराषाढ़ा and the first fifteenth of श्रवण, with four syllables of its own
const ABHIJIT = { from: 276 + 40 / 60, to: 280 + 53 / 60 + 20 / 3600, letters: ["जू", "जे", "जो", "खा"].map((akshar, i) => ({ akshar, nak: -1, pada: i + 1, ...soundOf(akshar), any: false })) };
const fits = (/** @type {SoundOfOut} */ sound, /** @type {Shape} */ e) => Boolean(sound) && sound.c === e.c && (e.any || sound.v === e.v);

/** @type {Record<string, Shape3[]>} */
const LIST = {
  पुरुष: BOYS.map((n) => ({ ...n, for: "पुरुष" })),
  स्त्री: GIRLS.map((n) => ({ ...n, for: "स्त्री" })),
};
for (const n of [...LIST.पुरुष, ...LIST.स्त्री]) {
  n.sound = soundOf(n.hi);
  n.total = ank.chaldean([n.en]);
}
const listFor = (/** @type {string} */ gender) => (gender === "पुरुष" ? LIST.पुरुष : gender === "स्त्री" ? LIST.स्त्री : [...LIST.पुरुष, ...LIST.स्त्री]);

/* ------------------------------------------------------------------ the Moon */
const moonAt = (/** @type {number} */ ms) => astro.longitude("mo", astro.timeOf(ms));
/** When the Moon stands at a longitude, near a guess: it moves 12 to 15 degrees a day, so a few steps settle it. */
function whenAt(/** @type {number} */ target, /** @type {number} */ guess) {
  let t = guess;
  for (let k = 0; k < 9; k += 1) {
    const d = ((target - moonAt(t) + 540) % 360) - 180;
    t += (d / 13.2) * DAY;
  }
  return t;
}
const padaAt = (/** @type {number} */ lon) => Math.floor(norm(lon) / PADA); // 0 to 107
const NAK_LORD = (/** @type {number} */ nak) => T.PLANETS[T.DASHA_ORDER[nak % 9]];

/* ------------------------------------------------------------------ the days for the ceremony */
// the nakshatras the muhurta texts name for a naming: the fixed, the movable, the gentle and the light ones
const GOOD_NAK = [0, 3, 4, 6, 7, 11, 12, 13, 14, 16, 20, 21, 22, 23, 25, 26];
const GOOD_DAY = [1, 3, 4, 5]; // Monday, Wednesday, Thursday, Friday
const RIKTA = [3, 8, 13]; // the fourth, ninth and fourteenth tithi of either half
const TARA = ["परम मित्र", "जन्म", "संपत", "विपत", "क्षेम", "प्रत्यरि", "साधक", "कष्ट (सप्तम)", "मित्र"];
function daysOf(/** @type {number} */ birthMs, /** @type {number} */ birthNak, /** @type {ReadBirthPlace} */ place, /** @type {number} */ nowMs) {
  const zone = place.zone;
  const first = wall(Math.max(birthMs + 10 * DAY, nowMs), zone).ymd;
  const start = Date.UTC(first[0], first[1] - 1, first[2]);
  /** @type {OutRow[]} */ const out = [];
  for (let k = 0; k < 75 && out.length < 8; k += 1) {
    const d = new Date(start + k * DAY);
    const ymd = [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
    const midnight = astro.utcOf({ year: ymd[0], month: ymd[1], day: ymd[2], hour: 0, minute: 0 }, zone).ms;
    const rise = astro.sunEvent(midnight, place.lat, place.lon, true) || midnight + DAY / 4;
    const t = astro.timeOf(rise);
    const [mo, su] = [astro.longitude("mo", t), astro.longitude("su", t)];
    const nak = Math.floor(mo / SPAN);
    const ti = Math.floor(norm(mo - su) / 12);
    const r = birthNak < 0 ? -1 : (((nak - birthNak + 27) % 27) + 1) % 9; // with no birth star, the day's own strength alone
    if (!GOOD_NAK.includes(nak) || !GOOD_DAY.includes(d.getUTCDay()) || RIKTA.includes(ti % 15) || ti === 29 || [3, 5, 7].includes(r)) continue;
    out.push({ d: iso(ymd), date: dateWords(ymd), vara: T.VARAS[d.getUTCDay()], nak: T.NAKSHATRAS[nak], tithi: `${ti < 15 ? "शुक्ल" : "कृष्ण"} ${ti === 14 ? "पूर्णिमा" : T.TITHIS[ti % 15]}`, tara: r < 0 ? "" : TARA[r], rise: clock(wall(rise, zone)) });
  }
  return out;
}

/* ------------------------------------------------------------------ the answer */
class NaamError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "invalid", /** @type {number} */ status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
const GENDERS = ["पुरुष", "स्त्री", "अन्य"];
/** @param {Shape2 | undefined} x @param {number} now */
function readBirth(x, now) {
  const b = /** @type {Shape2} */ (x && typeof x === "object" ? x : {});
  if (!GENDERS.includes(b.gender)) throw new NaamError("बालक या बालिका चुनें।");
  const ymd = ank.readDate(b.date, now);
  const known = b.timeKind !== "unknown";
  const time = String(b.time || "");
  if (known && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new NaamError("जन्म समय लिखें, या “पता नहीं” चुनें।");
  const p = /** @type {{ name?: string, lat?: number | string | null, lon?: number | string | null, zone?: string }} */ (b.place && typeof b.place === "object" ? b.place : {});
  const [lat, lon] = [Number(p.lat), Number(p.lon)];
  if (p.lat === "" || p.lon === "" || p.lat === null || p.lon === null || p.lat === undefined || p.lon === undefined || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 66 || Math.abs(lon) > 180) throw new NaamError("जन्म स्थान सूची से चुनें।");
  const zone = String(p.zone || "");
  if (!astro.validZone(zone)) throw new NaamError("समय क्षेत्र सही नहीं है।");
  const clean = /** @param {string | undefined} s @param {number} max */ (s, max) => String(s === undefined || s === null ? "" : s).normalize("NFC").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
  const surname = clean(b.surname, 40);
  const idea = clean(b.idea, 40);
  const ideaEn = clean(b.ideaEn, 40);
  return {
    gender: b.gender, ymd, time: known ? time : "", known, sure: b.timeKind !== "about",
    place: { name: clean(p.name, 120) || "जन्म स्थान", lat: Math.round(lat * 10000) / 10000, lon: Math.round(lon * 10000) / 10000, zone },
    surname: surname ? ank.readName(surname) : [],
    idea: idea && /[\u0900-\u097F]/.test(idea) ? idea : "",
    ideaEn: ideaEn ? ank.readName(ideaEn) : (idea && !/[\u0900-\u097F]/.test(idea) ? ank.readName(idea) : []),
  };
}

const RING_TITLE = { pada: "जन्म चरण का अक्षर", day: "उस दिन के चरणों के अक्षर", abhijit: "अभिजित के अक्षर", nak: "नक्षत्र के अन्य अक्षर", rashi: "राशि के अन्य अक्षर" };
const RING_NOTE = {
  pada: "नामकरण का पहला और सबसे मान्य अक्षर: जन्म के समय चंद्रमा जिस नक्षत्र के जिस चरण में था, उसी का अक्षर।",
  day: "जन्म समय ज्ञात नहीं है, इसलिए उस दिन चंद्रमा जिन चरणों से गुज़रा, उन सबके अक्षर दिए हैं। जन्म जिस पहर का हो, उसी चरण का अक्षर लें।",
  abhijit: "जन्म के समय चंद्रमा अभिजित नक्षत्र के क्षेत्र में भी था। जो परंपराएँ अभिजित को मानती हैं, वे उसके चरण का अक्षर भी लेती हैं।",
  nak: "जन्म चरण के अक्षर से मनचाहा नाम न मिले तो उसी नक्षत्र के बाक़ी तीन चरणों के अक्षर लिए जाते हैं।",
  rashi: "नक्षत्र के अक्षरों के बाद चंद्र राशि के बाक़ी अक्षर: राशि वही रहती है, इसलिए ये नाम भी राशि के अनुकूल माने जाते हैं।",
};

/**
 * @param b - { gender, date: "YYYY-MM-DD", time: "HH:MM", timeKind: exact|about|unknown, place: { name, lat, lon, zone },
 *               surname (Latin, optional), idea (a name in mind, Devanagari, optional), ideaEn (its English spelling, optional) }
 * @param now  ms
 */
function naamkaranOf(/** @type {Shape2} */ b, /** @type {number} */ now = Date.now()) {
  const x = readBirth(b, now);
  const zone = x.place.zone;
  const [hour, minute] = (x.known ? x.time : "12:00").split(":").map(Number);
  const ms = astro.utcOf({ year: x.ymd[0], month: x.ymd[1], day: x.ymd[2], hour, minute }, zone).ms;
  if (ms > now + DAY) throw new NaamError("जन्म तिथि भविष्य की है।");
  const lon = moonAt(ms);
  const g = padaAt(lon);
  const { mool, bhagya } = ank.birthOf(x.ymd);
  const extra = x.surname.length ? ank.chaldean(x.surname) : 0;
  const pool = listFor(x.gender);
  /** @type {Set<string>} */ const shown = new Set();
  const nameRow = (/** @type {Shape3} */ n) => {
    const fit = ank.fitOf(/** @type {number} */ (n.total) + extra, mool, bhagya);
    return { hi: n.hi, en: n.en, meaning: n.meaning, for: n.for, total: fit.total, n: fit.n, lord: fit.lord, compound: fit.compound ? { n: fit.compound.n, kind: fit.compound.kind } : null, score: fit.score, tone: fit.tone };
  };
  const syllable = (/** @type {Shape} */ e, /** @type {{ span?: string }} */ more = {}) => {
    const names = pool.filter((n) => fits(/** @type {SoundOfOut} */ (n.sound), e) && !shown.has(`${n.for}|${n.hi}`)).map(nameRow).sort((p, q) => /** @type {number} */ (q.score) - /** @type {number} */ (p.score) || (p.hi < q.hi ? -1 : 1));
    for (const n of names) shown.add(`${n.for}|${n.hi}`);
    return { akshar: e.akshar, where: e.nak < 0 ? `अभिजित, चरण ${e.pada}` : `${T.NAKSHATRAS[e.nak]}, चरण ${e.pada}`, any: /** @type {boolean} */ (e.any), names, ...more };
  };

  /** @type {Ring[]} */ const rings = [];
  let moon;
  /** @type {{ title: string, text: string }[]} */ let cautions = [];
  if (x.known) {
    const e = CHAKRA[g];
    const [enter, leave] = [whenAt(g * PADA, ms), whenAt((g + 1) * PADA, ms)];
    const [sinceMin, leftMin] = [Math.round((ms - enter) / 60000), Math.round((leave - ms) / 60000)];
    moon = { sign: Math.floor(lon / 30) + 1, nak: e.nak, pada: e.pada, akshar: e.akshar, from: whenWords(enter, zone), to: whenWords(leave, zone), sinceMin, leftMin };
    rings.push({ key: "pada", title: RING_TITLE.pada, note: RING_NOTE.pada, syllables: [syllable(e, { span: `${whenWords(enter, zone)} से ${whenWords(leave, zone)} तक` })] });
    const edge = Math.min(sinceMin, leftMin);
    if (edge <= 20) {
      const other = CHAKRA[(g + (leftMin < sinceMin ? 1 : 107)) % 108];
      cautions.push({ title: "जन्म चरण की सीमा के पास है", text: `चंद्रमा ने यह चरण ${leftMin < sinceMin ? `जन्म के ${leftMin} मिनट बाद छोड़ा` : `जन्म से ${sinceMin} मिनट पहले ही लिया`}। जन्म समय में इतना अंतर हो तो अक्षर “${other.akshar}” (${T.NAKSHATRAS[other.nak]}, चरण ${other.pada}) हो जाता है। अस्पताल के काग़ज़ से समय मिला लें।` });
    } else if (!x.sure) cautions.push({ title: "समय अनुमानित है", text: `आपने जन्म समय अनुमानित बताया है। यह चरण ${whenWords(enter, zone)} से ${whenWords(leave, zone)} तक रहा; जन्म इसी बीच का हो तो अक्षर यही रहेगा।` });
    if (lon >= ABHIJIT.from && lon < ABHIJIT.to) {
      const a = ABHIJIT.letters[Math.min(3, Math.floor((lon - ABHIJIT.from) / ((ABHIJIT.to - ABHIJIT.from) / 4)))];
      rings.push({ key: "abhijit", title: RING_TITLE.abhijit, note: RING_NOTE.abhijit, syllables: [syllable(a)] });
    }
    rings.push({ key: "nak", title: RING_TITLE.nak, note: RING_NOTE.nak, syllables: CHAKRA.filter((o) => o.nak === e.nak && o.pada !== e.pada).map((o) => syllable(o)) });
    const rashi = Math.floor(g / 9);
    rings.push({ key: "rashi", title: RING_TITLE.rashi, note: RING_NOTE.rashi, syllables: CHAKRA.filter((o, i) => Math.floor(i / 9) === rashi && o.nak !== e.nak).map((o) => syllable(o)) });
  } else {
    const start = astro.utcOf({ year: x.ymd[0], month: x.ymd[1], day: x.ymd[2], hour: 0, minute: 0 }, zone).ms;
    const end = start + DAY;
    const [g0, g1] = [padaAt(moonAt(start)), padaAt(moonAt(end - 60000))];
    const count = ((g1 - g0 + 108) % 108) + 1;
    const day = Array.from({ length: count }, (_, k) => {
      const i = (g0 + k) % 108;
      const [from, to] = [k === 0 ? start : whenAt(i * PADA, start + (k / count) * DAY), k === count - 1 ? end : whenAt((i + 1) * PADA, start + ((k + 1) / count) * DAY)];
      return { i, e: CHAKRA[i], span: `${k === 0 ? "दिन के आरंभ" : clock(wall(from, zone))} से ${k === count - 1 ? "दिन के अंत" : clock(wall(to, zone))} तक` };
    });
    const signs = [...new Set(day.map((d) => Math.floor(d.i / 9)))];
    const naks = [...new Set(day.map((d) => d.e.nak))];
    moon = { sign: signs.length === 1 ? signs[0] + 1 : 0, signs: signs.map((s) => s + 1), nak: naks.length === 1 ? naks[0] : -1, naks, pada: 0, akshar: day.map((d) => d.e.akshar).join(", ") };
    rings.push({ key: "day", title: RING_TITLE.day, note: RING_NOTE.day, syllables: day.map((d) => syllable(d.e, { span: d.span })) });
    const used = new Set(day.map((d) => d.i));
    rings.push({ key: "rashi", title: RING_TITLE.rashi, note: RING_NOTE.rashi, syllables: CHAKRA.filter((o, i) => signs.includes(Math.floor(i / 9)) && !used.has(i)).map((o) => syllable(o)) });
    cautions.push({ title: "जन्म समय ज्ञात नहीं", text: "नामकरण का अक्षर चंद्रमा के चरण से तय होता है और चरण लगभग छह घंटे में बदल जाता है। जन्म का पहर (सुबह, दोपहर, शाम, रात) भी पता हो तो ऊपर दिए घंटों से सही अक्षर चुन लें।" });
  }

  const sameNak = moon.nak >= 0;
  if (sameNak && T.GANDMOOL.includes(moon.nak)) cautions.push({ title: "गंडमूल नक्षत्र", text: `${T.NAKSHATRAS[moon.nak]} गंडमूल नक्षत्रों में गिना जाता है। परंपरा में ऐसे जन्म पर सत्ताईसवें दिन, जब वही नक्षत्र लौटता है, मूल शांति का पूजन किया जाता है। यह एक विधि है, चिंता की बात नहीं; अपने कुल पुरोहित से पूछकर करें।` });
  const signName = (/** @type {number} */ s) => T.SIGNS[s - 1];
  const rows = [
    ["चंद्र राशि", moon.sign ? `${signName(moon.sign)} (स्वामी ${T.PLANETS[T.LORD_OF[moon.sign - 1]]})` : /** @type {number[]} */ (moon.signs).map(signName).join(" या ")],
    ["नक्षत्र", sameNak ? `${T.NAKSHATRAS[moon.nak]} (स्वामी ${NAK_LORD(moon.nak)})` : /** @type {number[]} */ (moon.naks).map((n) => T.NAKSHATRAS[n]).join(" या ")],
    ...(x.known ? [["चरण", `${moon.pada}`], ["नामाक्षर", moon.akshar]] : [["संभावित अक्षर", moon.akshar]]),
    ...(sameNak ? [["गण", T.GANA[moon.nak]], ["नाड़ी", T.NADI[moon.nak]], ["योनि", T.YONI[moon.nak]]] : []),
    ...(moon.sign ? [["वर्ण", T.VARNA[(moon.sign - 1) % 4]], ["तत्व", T.TATTVA[(moon.sign - 1) % 4]]] : []),
    ["जन्म वार", T.VARAS[wall(ms, zone).day]],
  ];

  // a name the family has in mind, held to the same two tests
  let idea = null;
  if (x.idea || x.ideaEn.length) {
    const sound = soundOf(x.idea);
    const all = rings.flatMap((r) => r.syllables.map((/** @type {Shape4} */ s) => ({ ring: r.key, s })));
    const entryOf = (/** @type {string} */ akshar) => CHAKRA.find((e) => e.akshar === akshar) || ABHIJIT.letters.find((e) => e.akshar === akshar);
    const hit = sound ? all.find(({ s }) => fits(sound, /** @type {Shape} */ (entryOf(s.akshar)))) : null;
    const home = sound && !hit ? CHAKRA.find((e) => fits(sound, e)) : null;
    const fit = x.ideaEn.length ? ank.fitOf(ank.chaldean(x.ideaEn) + extra, mool, bhagya) : null;
    idea = {
      hi: x.idea, en: x.ideaEn.join(" "),
      akshar: !x.idea ? null : !sound ? { tone: "mid", text: "नाम का पहला अक्षर पढ़ा नहीं जा सका। नाम हिंदी (देवनागरी) में लिखें।" }
        : hit ? { tone: hit.ring === "rashi" ? "mid" : "strong", text: `“${x.idea}” का पहला अक्षर “${hit.s.akshar}” से मिलता है, जो ${{ pada: "जन्म चरण का अक्षर है: नामकरण के लिए सबसे उपयुक्त", day: "उस दिन के चरणों में से एक का अक्षर है", abhijit: "अभिजित के चरण का अक्षर है", nak: "जन्म नक्षत्र के दूसरे चरण का अक्षर है: उपयुक्त", rashi: "चंद्र राशि का अक्षर है: राशि के अनुकूल" }[hit.ring]}।` }
          : { tone: "low", text: home ? `“${x.idea}” का पहला अक्षर “${home.akshar}” (${T.NAKSHATRAS[home.nak]}, ${T.SIGNS[Math.floor(CHAKRA.indexOf(home) / 9)]} राशि) का है, जो इस जन्म के नक्षत्र और राशि के अक्षरों में नहीं आता। इसे पुकारने का नाम रखा जा सकता है और जन्म नाम ऊपर के अक्षर से।` : `“${x.idea}” का पहला अक्षर अवकहड़ा चक्र के 108 अक्षरों में नहीं मिलता, इसलिए इसे जन्म के अक्षर से नहीं जोड़ा जा सकता। इसे पुकारने का नाम रखा जा सकता है।` },
      number: fit ? { total: fit.total, n: fit.n, lord: fit.lord, compound: fit.compound, score: fit.score, tone: fit.tone, word: fit.word, lines: fit.lines } : null,
    };
  }

  const birthDay = Date.UTC(x.ymd[0], x.ymd[1] - 1, x.ymd[2]);
  const nth = (/** @type {number} */ n) => {
    const d = new Date(birthDay + (n - 1) * DAY);
    const ymd = [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
    return { n, d: iso(ymd), date: dateWords(ymd), vara: T.VARAS[d.getUTCDay()] };
  };
  const total = rings.reduce((a, r) => a + r.syllables.reduce((/** @type {number} */ s, /** @type {Shape4} */ y) => s + y.names.length, 0), 0);
  return {
    birth: { gender: x.gender, text: `${dateWords(x.ymd)}${x.known ? `, ${clock(/** @type {Parameters<typeof clock>[0]} */ ({ h: hour, m: minute }))}${x.sure ? "" : " (अनुमानित)"}` : ", समय ज्ञात नहीं"}, ${x.place.name}`, known: x.known },
    moon: { ...moon, signName: moon.sign ? signName(moon.sign) : "", nakName: sameNak ? T.NAKSHATRAS[moon.nak] : "", lon: Math.round(lon * 100) / 100, deg: x.known ? `${Math.floor(lon % 30)}°${two(Math.floor(((lon % 30) % 1) * 60))}′` : "" },
    rows,
    numbers: { mool, moolLord: T.PLANETS[ank.LORD[mool]], bhagya, bhagyaLord: T.PLANETS[ank.LORD[bhagya]], surname: x.surname.join(" "), text: `मूलांक ${mool} (${T.PLANETS[ank.LORD[mool]]}) और भाग्यांक ${bhagya} (${T.PLANETS[ank.LORD[bhagya]]})। हर नाम के आगे उसका नामांक${x.surname.length ? ` (उपनाम ${x.surname.join(" ")} सहित)` : ""} और इन दोनों से उसका मेल दिया है।` },
    rings, total, idea, cautions,
    sanskar: {
      text: "नामकरण संस्कार परंपरा में जन्म के ग्यारहवें या बारहवें दिन किया जाता है, जब सूतक पूरा हो जाता है। उस दिन न हो सके तो नीचे दिए शुभ दिनों में से कोई चुना जाता है।",
      days: [nth(11), nth(12)],
      good: daysOf(ms, sameNak ? moon.nak : -1, x.place, now),
      rule: `शुभ दिन इन नियमों से चुने गए हैं: नक्षत्र अश्विनी, रोहिणी, मृगशिरा, पुनर्वसु, पुष्य, तीनों उत्तरा, हस्त, चित्रा, स्वाति, अनुराधा, श्रवण, धनिष्ठा, शतभिषा या रेवती; वार सोम, बुध, गुरु या शुक्र; रिक्ता तिथि (चतुर्थी, नवमी, चतुर्दशी) और अमावस्या नहीं${sameNak ? "; और शिशु के जन्म नक्षत्र से विपत, प्रत्यरि और सप्तम (कष्ट) तारा नहीं" : ""}। ${sameNak ? "" : "जन्म नक्षत्र निश्चित नहीं है, इसलिए तारा बल नहीं देखा गया। "}पंचांग उस दिन के सूर्योदय का है; लग्न और घड़ी अपने पुरोहित से निश्चित कराएँ।`,
    },
    notes: [
      "अक्षर अवकहड़ा चक्र से लिए गए हैं: 27 नक्षत्र, हर एक के चार चरण, हर चरण का एक अक्षर।",
      "नाम को अक्षर से मिलाने में हिंदी क्षेत्र की प्रचलित रीति रखी गई है: ब को व के साथ और श को स के साथ पढ़ा जाता है; संयुक्त अक्षर अपने पहले व्यंजन से गिना जाता है (प्र प के साथ, श्र स के साथ); ऋ को रि माना जाता है; और जिस व्यंजन का चक्र में एक ही अक्षर है (घ, छ, ठ, ध, फ …), उसके सभी नाम उसी में आते हैं।",
      "नामों की सूची इस पृष्ठ में बनी हुई एक चुनी हुई सूची है, संपूर्ण नहीं। अपने सोचे हुए नाम को ऊपर के खाने में लिखकर परखा जा सकता है।",
      "नामांक का मेल अंक ज्योतिष की मान्यता है। जन्म का अक्षर परंपरा का आधार है; नाम का अर्थ, उच्चारण की सहजता और परिवार की रुचि उतनी ही महत्वपूर्ण है।",
      "शिशु का कोई विवरण यहाँ सहेजा नहीं जाता और किसी एआई को नहीं भेजा जाता।",
    ],
  };
}

module.exports = { naamkaranOf, soundOf, fits, CHAKRA, ABHIJIT, NaamError, whenAt, daysOf, GOOD_NAK };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {NonNullable<ReturnType<typeof wall>>} WallOut */
/** @typedef {NonNullable<ReturnType<typeof soundOf>>} SoundOfOut */
/** @typedef {{ akshar: string, nak: number, pada: number, c?: string, v?: string, any?: boolean }} Shape */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof readBirth>>["place"]>} ReadBirthPlace */
/** @typedef {{ gender: string, date: string, time?: string, timeKind: string, place: Place | null, surname?: string, idea?: string, ideaEn?: string }} Shape2 */
/** @typedef {import("./lens").Place} Place */
/** @typedef {{ hi: string, en: string, meaning: string, for: string, sound?: SoundOfOut | null, total?: number, n?: number, lord?: string, compound?: { n: number, kind: string } | null, score?: number, tone?: string }} Shape3 */
/** @typedef {{ akshar: string, where: string, any: boolean, names: Shape3[], span?: string }} Shape4 */
/** @typedef {{ d: string, date: string, vara: string, nak: string, tithi: string, tara: string, rise: string }} OutRow */
/** @typedef {{ key: string, title: string, note: string, syllables: Shape4[] }} Ring */
