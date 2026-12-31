"use strict";
// A year of life, read the way the tradition reads a year (30 Dec 2026, the owner: "vistrit varshfal, aane wale samay etc bhi
// add kro"). Worked out by calculation and written by rule: no AI, no cost, the same every time it is asked.
//
//   VARSHA PRAVESH  the moment the Sun comes back to the very degree it held at birth (a sidereal year after the last one).
//                   The sky of that moment over the birth place is the Varsha Kundali, the year's own chart.
//   MUNTHA          in the ascendant at birth, one sign further for every year completed. Its house in the year's chart is the
//                   Tajika texts' first word on a year: 9, 10, 11 the best, 1, 2, 3, 5 good, 4, 6, 7, 8, 12 a year of care.
//   ADHIKARI        the five that hold office over the year: the lords of the Muntha, of the birth ascendant, of the year's
//                   ascendant, of its triplicity (tri-rashi) and of the day or the night.
//   MUDDA DASHA     Vimshottari pressed into the one year: (birth nakshatra + years completed - 2) / 9, the remainder names
//                   the graha that opens it (1 the Sun … 8 Ketu, 0 Venus); each gets its share of the year (years / 120).
//   MAAS            twelve months, each from the Sun's entry into its next thirty degrees.
//   AHEAD           the ten years that follow, each weighed the same open way, and the next thirty days by the Moon (the day's
//                   tara from the birth nakshatra, and the Moon's house from the birth Moon).
//
// Left out on purpose: the one Varshesha (lord of the year). The texts choose it among the five by panchavargiya bala, whose
// hadda tables differ from one text to the next; a name given as calculated and then contradicted by an almanac would be worse
// than none. The five and how each stands are shown, and the reading is written from them.
// With no birth time there is no ascendant and no exact return, so only the dashas, the slow grahas and the days are given.
const astro = require("./astro");
const T = require("./tables");
const D = require("./dasha");
const V = require("./varga");
const { GOCHAR } = require("./gyan-more");
const { lens, standing, joinAnd, houseFrom, ord, sign, SHORT, P } = require("./lens");
const { periodScore, carries, subjects, GRADE } = require("./phal");

const DAY = astro.DAY;
const YEAR = 365.256363 * DAY; // the Sun back at the same star
const AHEAD = 10;
const two = (/** @type {number} */ n) => String(n).padStart(2, "0");
const cap = (/** @type {number} */ v) => Math.max(0, Math.min(1, v));
const gap = (/** @type {number} */ a, /** @type {number} */ b) => ((a - b + 540) % 360) - 180;
const sunAt = (/** @type {number} */ ms) => astro.longitude("su", astro.timeOf(ms));
const words = (/** @type {number[]} */ [y, m, d]) => `${d} ${T.GREGORIAN[m - 1]} ${y}`;
const iso = (/** @type {number[]} */ [y, m, d]) => `${y}-${two(m)}-${two(d)}`;
const wall = (/** @type {number} */ ms, /** @type {string} */ zone) => {
  const d = new Date(ms + astro.offsetAt(zone, ms) * 60000);
  return { ymd: [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()], h: d.getUTCHours(), m: d.getUTCMinutes(), day: d.getUTCDay() };
};
const clock = (/** @type {WallOut} */ w) => `${two(((w.h + 11) % 12) + 1)}:${two(w.m)} ${w.h < 4 ? "रात्रि" : w.h < 12 ? "प्रातः" : w.h < 16 ? "दोपहर" : w.h < 20 ? "सायं" : "रात्रि"}`;

/** The moment near `guess` at which the Sun stands at `lon` (ms; to a fraction of a second). */
function sunAtLon(/** @type {number} */ lon, /** @type {number} */ guess) {
  let t = guess;
  for (let i = 0; i < 12; i += 1) {
    const d = gap(lon, sunAt(t));
    t += (d / 0.9856) * DAY;
    if (Math.abs(d) < 1e-7) break;
  }
  return t;
}

/* ------------------------------------------------------------------ the tables of the Tajika */
// the triplicity's lord for each sign of the year's ascendant, Mesha first: [when the year begins by day, by night]
const TRI = [["su", "ju"], ["ve", "mo"], ["sa", "me"], ["ve", "ma"], ["ju", "su"], ["mo", "ve"], ["me", "sa"], ["ma", "ve"], ["sa", "sa"], ["ma", "ma"], ["ju", "ju"], ["mo", "mo"]];
const MUDDA = ["su", "mo", "ma", "ra", "ju", "sa", "me", "ke", "ve"]; // remainder 1 … 8, then 0
const SEEN = [1, 3, 4, 5, 7, 9, 10, 11]; // the places a graha looks at the ascendant from, by the Tajika's aspects
const MUNTHA = [
  "मुंथा वर्ष लग्न में है: यह वर्ष स्वयं को आगे रखने का है। स्वास्थ्य और आत्मविश्वास अच्छा रहता है, नए आरंभ फलते हैं और मान बढ़ता है।",
  "मुंथा धन भाव में है: आय, बचत और परिवार का सुख बढ़ाने वाला वर्ष है। वाणी से काम बनते हैं; खान-पान में संयम रखें।",
  "मुंथा तृतीय भाव में है: साहस, परिश्रम और छोटी यात्राओं से सफलता मिलती है। भाई-बहनों और सहयोगियों का साथ रहता है।",
  "मुंथा चतुर्थ भाव में है: घर, माता और मन की शांति ध्यान माँगते हैं। स्थान, संपत्ति या वाहन के निर्णय सोच-समझकर लें और परिवार को समय दें।",
  "मुंथा पंचम भाव में है: बुद्धि, विद्या, संतान और शुभ कार्यों का वर्ष है। नई सीख और सोच-समझकर किया गया निवेश फल देता है।",
  "मुंथा षष्ठ भाव में है: स्वास्थ्य, ऋण और विरोधियों के विषय में सावधानी का वर्ष है। दिनचर्या ठीक रखें, उधार और विवाद से बचें; परिश्रम अधिक रहेगा।",
  "मुंथा सप्तम भाव में है: दांपत्य और साझेदारी में धैर्य का वर्ष है। बड़े समझौते लिखित और स्पष्ट रखें; यात्रा अधिक हो सकती है।",
  "मुंथा अष्टम भाव में है: अचानक बदलाव और खर्च का वर्ष है। स्वास्थ्य की जाँच समय पर कराएँ, जोखिम वाले निवेश और जल्दबाज़ी से बचें।",
  "मुंथा नवम भाव में है: भाग्य साथ देता है। धर्म, गुरु, पिता और लंबी यात्राओं से लाभ होता है और रुके काम बनते हैं।",
  "मुंथा दशम भाव में है: कर्म और पद का वर्ष है। अधिकारियों का सहयोग, नई ज़िम्मेदारी और यश के अवसर मिलते हैं।",
  "मुंथा एकादश भाव में है: लाभ का वर्ष है। आय के नए स्रोत, मित्रों का सहयोग और मन की इच्छाओं के पूरे होने के योग हैं।",
  "मुंथा द्वादश भाव में है: खर्च, दूर की यात्रा और एकांत का वर्ष है। बचत पर ध्यान रखें, नींद और स्वास्थ्य सँभालें; दान और साधना शुभ फल देते हैं।",
];
const munthaWorth = (/** @type {number} */ h) => ([9, 10, 11].includes(h) ? 1 : [1, 2, 3, 5].includes(h) ? 0.75 : [4, 7].includes(h) ? 0.3 : 0.15);
// the Sun passing each place from the birth Moon, a month at a time: [favourable, what the month brings]
const SUN = [
  [0, "सूर्य आपकी चंद्र राशि पर रहेगा: थकान और भागदौड़ बढ़ती है; स्वास्थ्य और मान की रक्षा करें।"],
  [0, "सूर्य चंद्र से दूसरे स्थान में रहेगा: खर्च और परिवार की बातों में संयम रखें; वाणी मधुर रखें।"],
  [1, "सूर्य चंद्र से तीसरे स्थान में शुभ है: साहस, पद और धन के प्रयास सफल होते हैं।"],
  [0, "सूर्य चंद्र से चौथे स्थान में रहेगा: घर और मन की शांति पर ध्यान दें; विवाद से दूर रहें।"],
  [0, "सूर्य चंद्र से पाँचवें स्थान में रहेगा: मन की उलझन और संतान या निवेश की चिंता रह सकती है; निर्णय धैर्य से लें।"],
  [1, "सूर्य चंद्र से छठे स्थान में शुभ है: रोग, ऋण और विरोधियों पर विजय मिलती है; रुके काम सिद्ध होते हैं।"],
  [0, "सूर्य चंद्र से सातवें स्थान में रहेगा: यात्रा और थकान अधिक; दांपत्य और साझेदारी में संवाद स्पष्ट रखें।"],
  [0, "सूर्य चंद्र से आठवें स्थान में रहेगा: स्वास्थ्य पर ध्यान दें, विवाद और जोखिम से बचें।"],
  [0, "सूर्य चंद्र से नौवें स्थान में रहेगा: बड़ों से मतभेद न होने दें; भाग्य धीमा चलता है, इसलिए परिश्रम पर टिके रहें।"],
  [1, "सूर्य चंद्र से दसवें स्थान में शुभ है: कर्म सिद्ध होते हैं; पद, सम्मान और अधिकारियों का सहयोग मिलता है।"],
  [1, "सूर्य चंद्र से ग्यारहवें स्थान में शुभ है: लाभ, नए अवसर और अच्छा स्वास्थ्य।"],
  [0, "सूर्य चंद्र से बारहवें स्थान में रहेगा: खर्च और दूर की यात्रा के योग; नींद और बचत का ध्यान रखें।"],
];
const SHORT_TIME = [
  "इन दिनों में तय काम निभाएँ, नया जोखिम और उधार टालें, और स्वास्थ्य तथा संबंधों में धैर्य रखें।",
  "फल मिला-जुला रहेगा: चल रहे काम पूरे करें और बड़े नए निर्णय सोचकर लें।",
  "ये दिन अनुकूल हैं: रुके काम आगे बढ़ाएँ और नए प्रयास शुरू करें।",
  "ये दिन वर्ष के सबसे अच्छे दिनों में हैं: बड़े निर्णय, नया काम या पद के प्रयास के लिए इन्हें चुनें।",
];
// where the steps stand: weighed over many births the figure runs from about 20 to 95, half of the years between 51 and 71;
// about three in ten come out favourable, a half mixed and a fifth as years of effort
const TONE = (/** @type {number} */ v) => (v >= 70 ? "strong" : v >= 50 ? "mid" : "low");
const TONE_WORD = (/** @type {number} */ v) => (v >= 80 ? "बहुत अनुकूल वर्ष" : v >= 70 ? "अनुकूल वर्ष" : v >= 50 ? "मिश्रित फल का वर्ष" : "परिश्रम और सावधानी का वर्ष");
const TARA = ["परम मित्र", "जन्म", "संपत", "विपत", "क्षेम", "प्रत्यरि", "साधक", "कष्ट (सप्तम)", "मित्र"]; // by the remainder of 9
const TARA_GOOD = [1, 0, 1, 0, 1, 0, 1, 0, 1]; // the birth tara is neither
const CHANDRA_GOOD = [1, 3, 6, 7, 10, 11];
const CHANDRA_BAD = [4, 8, 12];

/* ------------------------------------------------------------------ the sky of a moment */
function skyOf(/** @type {number} */ ms, /** @type {Place} */ place) {
  const pos = astro.positions(ms);
  const lons = Object.fromEntries(astro.IDS.map((id) => [id, pos[id].lon]));
  const signs = Object.fromEntries(astro.IDS.map((id) => [id, V.signOf(lons[id])]));
  const asc = astro.angles(ms, place.lat, place.lon).asc;
  const lagna = V.signOf(asc);
  /** @type {Record<string, Shape>} */ const by = {};
  for (const id of astro.IDS) {
    const node = id === "ra" || id === "ke";
    by[id] = { sign: signs[id], house: houseFrom(signs[id], lagna), retro: pos[id].retro && !node, combust: V.combust(id, lons, pos[id].retro), dig: V.dignity(id, lons[id], signs) };
  }
  // the Sun is above the horizon on the half of the circle that runs from the setting point, over the meridian, to the rising one
  return { lons, signs, lagna, by, din: astro.norm(lons.su - asc) >= 180 };
}
const flags = (/** @type {Shape} */ p) => [p.dig.name, p.combust ? "अस्त" : "", p.retro ? "वक्री" : ""].filter(Boolean).join(", ");
/** 0 … 1: how well a graha is placed in the year's chart to do its work. */
const worth = (/** @type {Shape} */ p) => cap(0.5 + p.dig.rank / 10 + ([6, 8, 12].includes(p.house) ? -0.2 : SEEN.includes(p.house) ? 0.12 : 0) - (p.combust ? 0.15 : 0));

/* ------------------------------------------------------------------ what runs inside a span of time */
/** The antardashas that fall in [from, to): { m, a, from, to, w (its share of the span), v (its worth) }. */
function dashaIn(/** @type {Shape2} */ L, /** @type {number} */ from, /** @type {number} */ to) {
  const born = D.stamp(L.chart.birth.ymd);
  /** @type {ListRow[]} */ const out = [];
  for (const m of L.run.list) for (const a of D.antardashas(m)) {
    const s = Math.max(D.stamp(a.from), from, born);
    const e = Math.min(D.stamp(a.to), to);
    if (e > s) out.push({ m: m.lord, a: a.lord, from: s, to: e, w: (e - s) / (to - from), v: periodScore(L, [m.lord, a.lord]) });
  }
  return out;
}
/** Saturn and Jupiter from the birth Moon through a span, month by month: { sa: [houses in order], ju: [...] } and their worth. */
function slowIn(/** @type {Shape2} */ L, /** @type {number} */ from, /** @type {number} */ to) {
  const moon = L.by.mo.sign;
  /** @type {{ sa: number[], ju: number[] }} */ const seen = { sa: [], ju: [] };
  for (let k = 0; k < 12; k += 1) {
    const t = astro.timeOf(from + ((k + 0.5) / 12) * (to - from));
    for (const id of ["sa", "ju"]) seen[id].push(houseFrom(V.signOf(astro.longitude(id, t)), moon));
  }
  const sa = seen.sa.reduce((s, h) => s + (GOCHAR.sa[h - 1][0] ? 1 : [12, 1, 2].includes(h) ? 0.1 : [4, 8].includes(h) ? 0.2 : 0.5), 0) / 12;
  const ju = seen.ju.reduce((s, h) => s + (GOCHAR.ju[h - 1][0] ? 1 : 0.35), 0) / 12;
  return { sa: [...new Set(seen.sa)], ju: [...new Set(seen.ju)], saWorth: sa, juWorth: ju };
}
const dashaWorth = (/** @type {ListRow[]} */ list) => cap((list.reduce((s, x) => s + x.w * x.v, 0) + 1.5) / 5.5);
const dashaNames = (/** @type {ListRow[]} */ list) => joinAnd(list.filter((x) => x.w >= 0.04).map((x) => `${P[x.m]}–${P[x.a]}`));

/** What a chart must hold for a year to be worked out, or null. */
function natalOf(/** @type {Chart} */ chart) {
  const by = Object.fromEntries((chart.planets || []).map((p) => [p.id, p]));
  /** @type {Partial<NonNullable<typeof chart.birth>>} */ const b = chart.birth || {};
  const ms = Date.parse(b.utc || "");
  if (!by.su || !by.mo || !Number.isFinite(by.su.lon) || !Number.isFinite(by.mo.lon) || !Number.isFinite(ms) || !b.place || !chart.dasha) return null;
  return { ms, sun: by.su.lon, moon: by.mo.lon, nak: Math.floor(by.mo.lon / (360 / 27)), place: b.place, known: b.timeKnown !== false, lagna: chart.lagna.sign };
}

/**
 * One year: its span, its sky, its Muntha and what weighs on it.
 * @returns {YearOfResult}
 */
function yearOf(/** @type {Shape2} */ L, /** @type {NatalOfOut} */ N, /** @type {number} */ n, /** @type {number} */ from, /** @type {number} */ to) {
  const dasha = dashaIn(L, from, to);
  const slow = slowIn(L, from, to);
  const w = wall(from, N.place.zone);
  const base = { n, from, to, y: `${w.ymd[0]}–${String(wall(to, N.place.zone).ymd[0]).slice(2)}`, dasha, slow };
  if (!N.known) {
    const score = Math.round(100 * (0.6 * dashaWorth(dasha) + 0.24 * slow.saWorth + 0.16 * slow.juWorth));
    return { ...base, score };
  }
  const sky = skyOf(from, N.place);
  const munthaSign = ((N.lagna - 1 + n) % 12) + 1;
  const muntha = { sign: munthaSign, house: houseFrom(munthaSign, sky.lagna), lord: T.LORD_OF[munthaSign - 1] };
  const lagnesh = T.LORD_OF[sky.lagna - 1];
  const score = Math.round(100 * (0.4 * dashaWorth(dasha) + 0.18 * munthaWorth(muntha.house) + 0.08 * worth(sky.by[muntha.lord]) + 0.1 * worth(sky.by[lagnesh]) + 0.14 * slow.saWorth + 0.1 * slow.juWorth));
  return { ...base, sky, muntha, lagnesh, score };
}
/** The years of life from the one that holds `nowMs`: [{ n, from, to, … }]. */
function yearsFrom(/** @type {Shape2} */ L, /** @type {NatalOfOut} */ N, /** @type {number} */ nowMs, /** @type {number} */ count) {
  let n = Math.max(0, Math.floor((nowMs - N.ms) / YEAR));
  const at = (/** @type {number} */ k) => (k === 0 ? N.ms : sunAtLon(N.sun, N.ms + k * YEAR));
  if (at(n) > nowMs && n > 0) n -= 1;
  else if (at(n + 1) <= nowMs) n += 1;
  const edges = Array.from({ length: count + 1 }, (_, k) => at(n + k));
  return edges.slice(0, count).map((from, k) => yearOf(L, N, n + k, from, edges[k + 1]));
}

/* ------------------------------------------------------------------ the words */
const span = (/** @type {NatalOfOut} */ N, /** @type {number} */ a, /** @type {number} */ b) => `${words(wall(a, N.place.zone).ymd)} – ${words(wall(b, N.place.zone).ymd)}`;
const slowLines = (/** @type {Shape2} */ L, /** @type {YearOfOut} */ y) => [...y.slow.sa.map((h) => GOCHAR.sa[h - 1][1]), ...y.slow.ju.map((h) => GOCHAR.ju[h - 1][1])];
/** A year in one line, for its card. */
function yearLine(/** @type {Shape2} */ L, /** @type {YearOfOut} */ y) {
  const parts = [`दशा ${dashaNames(y.dasha)}`];
  if (y.muntha) parts.unshift(`मुंथा ${ord(y.muntha.house)} भाव में`);
  parts.push(`शनि चंद्र से ${joinAnd(y.slow.sa.map(ord))}`, `गुरु चंद्र से ${joinAnd(y.slow.ju.map(ord))}`);
  return `${parts.join("; ")}।`;
}
/** The five that hold office over the year, and how each stands in the year's chart. */
function adhikariOf(/** @type {Shape2} */ L, /** @type {NatalOfOut} */ N, /** @type {YearOfOut} */ y) {
  const s = y.sky;
  const list = [
    ["मुंथेश", y.muntha.lord, `मुंथा ${sign(y.muntha.sign)} राशि में है; उसका स्वामी`],
    ["जन्म लग्नेश", T.LORD_OF[N.lagna - 1], `जन्म लग्न ${sign(N.lagna)} का स्वामी`],
    ["वर्ष लग्नेश", y.lagnesh, `वर्ष लग्न ${sign(s.lagna)} का स्वामी`],
    ["त्रिराशिपति", TRI[s.lagna - 1][s.din ? 0 : 1], `${sign(s.lagna)} लग्न का, ${s.din ? "दिन" : "रात"} के वर्ष प्रवेश में`],
    [s.din ? "दिनपति" : "रात्रिपति", T.LORD_OF[(s.din ? s.signs.su : s.signs.mo) - 1], s.din ? `वर्ष प्रवेश दिन में हुआ; सूर्य की राशि ${sign(s.signs.su)} का स्वामी` : `वर्ष प्रवेश रात में हुआ; चंद्र की राशि ${sign(s.signs.mo)} का स्वामी`],
  ];
  return list.map(([role, id, why]) => {
    const p = s.by[id];
    return { role, id, name: P[id], house: p.house, state: flags(p), sees: SEEN.includes(p.house), why, tone: worth(p) >= 0.62 ? "strong" : worth(p) >= 0.42 ? "mid" : "low" };
  });
}
const muddaScore = (/** @type {Shape2} */ L, /** @type {SkyOfOut} */ sky, /** @type {string} */ id) => {
  const p = sky.by[id];
  return L.dashaScore(id) + ([1, 4, 5, 7, 9, 10, 11].includes(p.house) ? 0.8 : [2, 3].includes(p.house) ? 0.3 : -1) + p.dig.rank / 4 - (p.combust ? 0.5 : 0);
};
/** The year's own dasha: nine spans from the graha the rule names. */
function muddaOf(/** @type {Shape2} */ L, /** @type {NatalOfOut} */ N, /** @type {YearOfOut} */ y) {
  const first = ((((N.nak + 1 + y.n - 2) % 9) + 9) % 9 + 8) % 9; // remainder 1 → the Sun … 0 → Venus
  let at = y.from;
  return MUDDA.map((_, k) => {
    const lord = MUDDA[(first + k) % 9];
    const to = k === 8 ? y.to : at + ((y.to - y.from) * T.DASHA_YEARS[lord]) / 120;
    const c = carries(L, lord);
    const p = y.sky.by[lord];
    const ms = muddaScore(L, y.sky, lord);
    const g = ms >= 5.5 ? 3 : ms >= 4 ? 2 : ms >= 1 ? 1 : 0; // its own steps: the year's place adds to what the dasha weighs
    const row = {
      lord, name: P[lord], from: iso(wall(at, N.place.zone).ymd), to: iso(wall(to, N.place.zone).ymd), when: span(N, at, to), tone: ["low", "mid", "strong", "strong"][g], g,
      text: `जन्म कुंडली में ${standing(L, lord)}${c.via ? `; छाया ग्रह होने से ${P[c.via]} की तरह फल देता है` : ""}। वर्ष कुंडली में यह ${ord(p.house)} भाव में, ${sign(p.sign)} राशि में (${flags(p)}) है। इस अवधि में ${subjects([...c.own, ...c.viaOwn, c.seat, p.house])} के विषय आगे रहेंगे। ${SHORT_TIME[g]}`,
    };
    at = to;
    return row;
  });
}
/** The twelve months of the year, each from the Sun's entry into its next thirty degrees. */
function maasOf(/** @type {Shape2} */ L, /** @type {NatalOfOut} */ N, /** @type {YearOfOut} */ y, /** @type {MuddaRow[]} */ mudda) {
  const edges = Array.from({ length: 13 }, (_, k) => (k === 0 ? y.from : k === 12 ? y.to : sunAtLon(astro.norm(N.sun + 30 * k), y.from + (k * (y.to - y.from)) / 12)));
  const stampOf = (/** @type {string} */ isoDay) => Date.parse(`${isoDay}T00:00:00Z`);
  return edges.slice(0, 12).map((from, k) => {
    const to = edges[k + 1];
    const s = V.signOf(N.sun + 30 * k + 0.001);
    const [hl, hm] = [houseFrom(s, L.lagna), houseFrom(s, L.by.mo.sign)];
    const over = (/** @type {MuddaRow} */ r) => Math.max(0, Math.min(stampOf(r.to), to) - Math.max(stampOf(r.from), from));
    const md = mudda.slice().sort((a, b) => over(b) - over(a))[0];
    const ad = dashaIn(L, from, to).sort((/** @type {ListRow} */ a, /** @type {ListRow} */ b) => b.w - a.w)[0];
    const v = 0.25 * (SUN[hm - 1][0] ? 1 : 0.3) + 0.4 * (md.g / 3) + 0.35 * (ad ? GRADE(ad.v) / 3 : 0.5);
    const tone = v >= 0.62 ? "strong" : v >= 0.42 ? "mid" : "low"; // the chip and the closing words say the same
    const moves = ["sa", "ju", "ra"].map((id) => {
      const [a, b] = [from, to - 60000].map((t) => V.signOf(astro.longitude(id, astro.timeOf(t))));
      return a === b ? "" : `इसी मास ${P[id]} ${sign(b)} राशि में आएगा (चंद्र से ${ord(houseFrom(b, L.by.mo.sign))}): ${GOCHAR[id][houseFrom(b, L.by.mo.sign) - 1][1]}`;
    }).filter(Boolean);
    return {
      n: k + 1, when: span(N, from, to), from: iso(wall(from, N.place.zone).ymd), sun: sign(s), score: Math.round(v * 100), tone, mudda: md.name,
      text: [`${SUN[hm - 1][1]} लग्न से सूर्य ${ord(hl)} भाव में रहेगा, इसलिए ${SHORT[hl - 1]} के विषय इस मास सक्रिय रहेंगे।`, `${md.name} की मुद्दा दशा का प्रभाव रहेगा${ad ? ` और विंशोत्तरी में ${P[ad.m]}–${P[ad.a]} चलेगी` : ""}। ${SHORT_TIME[tone === "low" ? 0 : tone === "mid" ? 1 : v >= 0.8 ? 3 : 2]}`, ...moves].join(" "),
    };
  });
}
/** The next days by the Moon: the day's tara from the birth nakshatra, and the Moon's house from the birth Moon. */
function daysOf(/** @type {NatalOfOut} */ N, /** @type {number[]} */ today, /** @type {number} */ count = 30) {
  const start = Date.UTC(today[0], today[1] - 1, today[2], 0, 30); // six in the morning in India: about sunrise
  return Array.from({ length: count }, (_, k) => {
    const ms = start + k * DAY;
    const lon = astro.longitude("mo", astro.timeOf(ms));
    const nak = Math.floor(lon / (360 / 27));
    const r = (((nak - N.nak + 27) % 27) + 1) % 9;
    const ch = houseFrom(V.signOf(lon), V.signOf(N.moon));
    const d = new Date(ms);
    const [taraBad, chGood] = [!TARA_GOOD[r] && r !== 1, CHANDRA_GOOD.includes(ch)];
    // a day of care: the Moon eighth from the birth Moon, or one strength against the day and the other not for it
    const bad = ch === 8 || (taraBad && !chGood) || (CHANDRA_BAD.includes(ch) && !TARA_GOOD[r]);
    return { d: iso([d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()]), v: T.VARAS[d.getUTCDay()], nak: T.NAKSHATRAS[nak], tara: TARA[r], ch, tone: bad ? "low" : TARA_GOOD[r] && chGood ? "strong" : "mid" };
  });
}

/** The running year in full. */
function nowOf(/** @type {Shape2} */ L, /** @type {NatalOfOut} */ N, /** @type {YearOfOut} */ y, /** @type {YearOfOut} */ next) {
  const s = y.sky;
  const w = wall(y.from, N.place.zone);
  const mudda = muddaOf(L, N, y);
  const adhikari = adhikariOf(L, N, y);
  const [mp, lp] = [s.by[y.muntha.lord], s.by[y.lagnesh]];
  const natalHouse = houseFrom(s.lagna, L.lagna);
  const best = mudda.slice().sort((/** @type {MuddaRow} */ a, /** @type {MuddaRow} */ b) => b.g - a.g || (a.from < b.from ? -1 : 1))[0];
  const hard = mudda.slice().sort((/** @type {MuddaRow} */ a, /** @type {MuddaRow} */ b) => a.g - b.g || (a.from < b.from ? -1 : 1))[0];
  const marks = Object.fromEntries(astro.IDS.filter((id) => s.by[id].retro || s.by[id].combust).map((id) => [id, s.by[id].retro ? "व" : "अ"]));
  const saar = [
    `${words(w.ymd)} (${T.VARAS[w.day]}) को ${clock(w)} पर सूर्य ठीक उसी अंश पर लौटा जहाँ वह आपके जन्म के समय था। इसी क्षण से आपकी आयु का ${y.n + 1}वाँ वर्ष आरंभ हुआ, जो ${words(wall(y.to, N.place.zone).ymd)} तक चलेगा। उस क्षण ${N.place.name} में ${sign(s.lagna)} लग्न उदित था; यही इस वर्ष की कुंडली का लग्न है।`,
    `सब कारकों को तौलने पर यह ${TONE_WORD(y.score)} है (100 में ${y.score})। यह अंक दशा, मुंथा, वर्ष लग्नेश और शनि-गुरु के गोचर से बना है; यह परंपरा की कसौटी है, भविष्य का निश्चित कथन नहीं।`,
    `${MUNTHA[y.muntha.house - 1]} मुंथा का स्वामी ${P[y.muntha.lord]} वर्ष कुंडली में ${ord(mp.house)} भाव में (${flags(mp)}) है: ${worth(mp) >= 0.62 ? "इससे मुंथा के फल को बल मिलता है।" : worth(mp) >= 0.42 ? "इससे मुंथा का फल सामान्य रूप से मिलता है।" : "इससे मुंथा के फल में देर और रुकावट आती है; धैर्य से काम लें।"}`,
    `वर्ष लग्न ${sign(s.lagna)} आपकी जन्म कुंडली का ${ord(natalHouse)} भाव है, इसलिए इस वर्ष ${SHORT[natalHouse - 1]} के विषय केंद्र में रहेंगे। वर्ष लग्नेश ${P[y.lagnesh]} ${ord(lp.house)} भाव में (${flags(lp)}) है: ${worth(lp) >= 0.62 ? "शरीर, मन और प्रयास में बल रहेगा।" : worth(lp) >= 0.42 ? "प्रयास के अनुपात में फल मिलेगा।" : "स्वास्थ्य और ऊर्जा को सँभालकर चलना होगा।"}`,
    `विंशोत्तरी में इस वर्ष ${dashaNames(y.dasha)} की दशा चलेगी: ${["यह दशा परिश्रम और सावधानी माँगती है।", "इस दशा का फल मिला-जुला है।", "यह दशा अनुकूल है।", "यह दशा बहुत अनुकूल है।"][GRADE(y.dasha.reduce((/** @type {number} */ a, /** @type {ListRow} */ x) => a + x.w * x.v, 0))]} ${slowLines(L, y).join(" ")}`,
    `वर्ष के भीतर सबसे अनुकूल समय ${best.name} की मुद्दा दशा (${best.when}) है${hard.lord !== best.lord && hard.g < 2 ? `; ${hard.name} की मुद्दा दशा (${hard.when}) में धैर्य और सावधानी रखें` : ""}।${next ? ` अगला वर्ष (${next.y}) ${TONE_WORD(next.score)} दिखता है।` : ""}`,
  ];
  return {
    n: y.n, title: `आयु का ${y.n + 1}वाँ वर्ष`, when: span(N, y.from, y.to), from: iso(w.ymd), to: iso(wall(y.to, N.place.zone).ymd), score: y.score, tone: TONE(y.score), word: TONE_WORD(y.score),
    pravesh: { at: `${words(w.ymd)}, ${T.VARAS[w.day]}, ${clock(w)}`, utc: new Date(y.from).toISOString(), din: s.din, place: N.place.name },
    chart: { id: "VARSH", title: "वर्ष कुंडली", lagna: s.lagna, at: s.signs, lons: Object.fromEntries(Object.entries(s.lons).map(([k, v]) => [k, Math.round(v * 100) / 100])), marks },
    muntha: { sign: y.muntha.sign, house: y.muntha.house, lord: P[y.muntha.lord], tone: munthaWorth(y.muntha.house) >= 0.7 ? "strong" : "low", text: MUNTHA[y.muntha.house - 1] },
    adhikari,
    claim: `वर्षेश इन्हीं पाँच में से चुना जाता है: जो वर्ष लग्न को देखता हो और पंचवर्गीय बल में सबसे आगे हो। इस वर्ष लग्न को ${joinAnd([...new Set(adhikari.filter((a) => a.sees).map((a) => a.name))]) || "इनमें से कोई नहीं"} देख${adhikari.some((a) => a.sees) ? "ते हैं" : "ता"}। पंचवर्गीय बल की हद्दा-तालिकाएँ ग्रंथों में एक-सी नहीं मिलतीं, इसलिए यहाँ किसी एक को गणना का नाम देकर वर्षेश नहीं कहा गया; पाँचों की स्थिति सामने है और फल इन्हीं से लिखा गया है।`,
    saar, mudda: mudda.map((/** @type {{ g: number }} */ { g, ...r }) => r), maas: maasOf(L, N, y, mudda),
  };
}

/**
 * The year that holds `nowMs`, the years after it, and the next thirty days.
 * @param chart a Kundali as kept (a calculated one); @param today - [y, m, d] in India
 * Returns { known, now, years: [{ n, y, when, score, tone, word, line }], days, note } or null for a chart that cannot be read so
 */
function varshOf(/** @type {Chart} */ chart, /** @type {number[]} */ today, /** @type {number} */ nowMs) {
  const N = natalOf(chart);
  if (!N) return null;
  const L = lens(chart, today);
  const list = yearsFrom(L, N, nowMs, AHEAD);
  return {
    known: N.known,
    src: N.known ? "गणना और शास्त्रीय नियम (ताजिक वर्षफल)" : "गणना और शास्त्रीय नियम",
    now: N.known ? nowOf(L, N, list[0], list[1]) : null,
    years: list.map((y) => ({ n: y.n, y: y.y, age: y.n + 1, when: span(N, y.from, y.to), score: y.score, tone: TONE(y.score), word: TONE_WORD(y.score), line: yearLine(L, y) })),
    days: daysOf(N, today),
    note: N.known
      ? "वर्ष प्रवेश, वर्ष लग्न, मुंथा, मुद्दा दशा और मास की तिथियाँ गणना से निकली हैं; फल शास्त्रीय नियमों से लिखा गया है। वर्ष कुंडली जन्म स्थान के लिए बनी है, जैसा परंपरा में होता है।"
      : "जन्म समय ज्ञात न होने से वर्ष प्रवेश का क्षण, वर्ष लग्न और मुंथा नहीं निकाले जा सकते। नीचे के वर्ष विंशोत्तरी दशा और शनि-गुरु के गोचर से तौले गए हैं; उनकी तिथियों में एक दिन का अंतर संभव है।",
  };
}

/* ------------------------------------------------------------------ pressed on the page: the meaning in full */
const block = (/** @type {string} */ h, /** @type {string[]} */ p, /** @type {{ rows?: string[][] }} */ more = {}) => ({ h, p: [].concat(p || []).filter(Boolean), ...more });
const HOW = [
  "हर वर्ष का अंक (0 से 100) इन बातों से बनता है: विंशोत्तरी की जो अंतर्दशाएँ उस वर्ष में चलेंगी उनका बल (40%), मुंथा का भाव (18%), मुंथेश और वर्ष लग्नेश की वर्ष कुंडली में स्थिति (18%), और जन्म के चंद्र से शनि (14%) तथा गुरु (10%) का गोचर।",
  "70 या अधिक अनुकूल वर्ष है, 50 से 69 मिश्रित, और उससे कम परिश्रम तथा सावधानी का। यह तौल परंपरा के नियमों की है; कर्म, परिस्थिति और निर्णय फल को बदलते हैं।",
];
const SHEETS = {
  pravesh: () => ({ title: "वर्ष प्रवेश और वर्ष कुंडली", blocks: [block("वर्ष प्रवेश क्या है", ["हर वर्ष सूर्य जिस क्षण ठीक उसी राशि, अंश और कला पर लौटता है जहाँ वह जन्म के समय था, वही क्षण वर्ष प्रवेश है। यह जन्मदिन की तारीख़ के आसपास पड़ता है, पर हर वर्ष लगभग छह घंटे आगे खिसकता है, इसलिए कभी एक दिन आगे-पीछे भी होता है।", "उस क्षण का आकाश, जन्म स्थान से देखा हुआ, वर्ष कुंडली है। इसका लग्न हर वर्ष बदलता है, इसलिए हर वर्ष जीवन का अलग भाव केंद्र में आता है।"]), block("इसे कैसे पढ़ें", ["वर्ष कुंडली अकेले नहीं पढ़ी जाती। जन्म कुंडली जो वचन देती है, वर्ष कुंडली बताती है कि उसका कौन-सा भाग इस वर्ष सामने आएगा। जो बात जन्म कुंडली में नहीं है, वह वर्ष कुंडली से नहीं आती।"])] }),
  muntha: (/** @type {Varsh} */ v) => ({ title: "मुंथा", sub: v.now ? `${sign(v.now.muntha.sign)} राशि · वर्ष कुंडली का ${ord(v.now.muntha.house)} भाव` : "", blocks: [block("मुंथा क्या है", ["मुंथा ताजिक पद्धति का एक गणितीय बिंदु है। जन्म के समय यह लग्न में होती है और हर वर्ष एक राशि आगे बढ़ती है; बारह वर्ष में पूरा चक्र घूम लेती है।", "वर्ष कुंडली में मुंथा जिस भाव में पड़ती है, उस वर्ष का पहला संकेत वही देता है। नवम, दशम और एकादश में वह सबसे शुभ है; प्रथम, द्वितीय, तृतीय और पंचम में शुभ; चतुर्थ, षष्ठ, सप्तम, अष्टम और द्वादश में सावधानी का वर्ष बताती है।"]), ...(v.now ? [block("इस वर्ष", [v.now.muntha.text, v.now.saar[2].slice(v.now.muntha.text.length + 1)])] : []), block("क्या करें", ["मुंथेश जिस ग्रह का नाम है, उसी ग्रह के वार को उसका मंत्र और दान मुंथा के फल को सँभालता है (उपाय वाले पृष्ठ पर हर ग्रह के उपाय हैं)।"])] }),
  adhikari: (/** @type {Varsh} */ v) => ({ title: "वर्ष के पाँच अधिकारी (पंचाधिकारी)", blocks: [block("ये कौन हैं", ["ताजिक में वर्ष का भार पाँच ग्रह उठाते हैं: मुंथा की राशि का स्वामी (मुंथेश), जन्म लग्न का स्वामी, वर्ष लग्न का स्वामी, वर्ष लग्न के तत्व-त्रिकोण का स्वामी (त्रिराशिपति), और वर्ष प्रवेश दिन में हो तो सूर्य की राशि का, रात में हो तो चंद्र की राशि का स्वामी (दिनपति या रात्रिपति)।"]), ...(v.now ? [block("इस वर्ष के अधिकारी", [], { rows: v.now.adhikari.map((/** @type {AdhikariOfRow} */ a) => [a.role, `${a.name}: ${ord(a.house)} भाव में, ${a.state}; लग्न को ${a.sees ? "देखता है" : "नहीं देखता"}`]) }), block("वर्षेश", [v.now.claim])] : [])] }),
  mudda: (/** @type {Varsh} */ v) => ({ title: "मुद्दा दशा", blocks: [block("मुद्दा दशा क्या है", ["मुद्दा दशा विंशोत्तरी का एक वर्ष में समेटा हुआ रूप है: 120 वर्ष के क्रम को एक वर्ष पर फैला दिया जाता है, इसलिए हर ग्रह को वर्ष का उतना ही भाग मिलता है जितना विंशोत्तरी में (सूर्य लगभग 18 दिन, चंद्र 30, मंगल 21, राहु 54, गुरु 48, शनि 57, बुध 51, केतु 21, शुक्र 60)।", "वर्ष किस ग्रह से खुलेगा, यह इस नियम से निकलता है: जन्म नक्षत्र की संख्या में पूरे हुए वर्ष जोड़ें, 2 घटाएँ और 9 से भाग दें। शेष 1 हो तो सूर्य, 2 चंद्र, 3 मंगल, 4 राहु, 5 गुरु, 6 शनि, 7 बुध, 8 केतु और 0 हो तो शुक्र।", "कुछ ग्रंथ पहली दशा को जन्म नक्षत्र के शेष भाग के अनुपात में छोटा करते हैं; यहाँ हर ग्रह को उसका पूरा भाग दिया गया है, जैसा अधिकांश पंचांगों में मिलता है।"]), ...(v.now ? [block("इस वर्ष का क्रम", [], { rows: v.now.mudda.map((/** @type {MuddaRow} */ m) => [m.name, m.when]) })] : [])] }),
  tara: () => ({ title: "शुभ दिन: तारा बल और चंद्र बल", blocks: [block("तारा बल", ["जन्म नक्षत्र से उस दिन के नक्षत्र तक गिनकर 9 से भाग देने पर जो शेष आता है, वही उस दिन की तारा है। संपत (2), क्षेम (4), साधक (6), मित्र (8) और परम मित्र (9) शुभ हैं; विपत (3), प्रत्यरि (5) और सप्तम तारा (7) में नए और बड़े काम टाले जाते हैं; जन्म तारा (1) मध्यम है।"]), block("चंद्र बल", ["उस दिन चंद्र आपकी जन्म राशि से जिस स्थान पर है, वह चंद्र बल बताता है। 1, 3, 6, 7, 10 और 11वाँ स्थान शुभ है; 4, 8 और 12वाँ अशुभ (आठवाँ चंद्राष्टम कहलाता है); 2, 5 और 9वाँ मध्यम।"]), block("कैसे काम लें", ["जिस दिन दोनों बल शुभ हों, वह शुभ दिन है: नए काम, यात्रा, बातचीत और ख़रीद के लिए चुना जाता है। जिस दिन एक बल शुभ हो और दूसरा नहीं, वह सामान्य दिन है: रोज़ के काम चलते रहें, बड़े आरंभ सोचकर करें। जिस दिन चंद्र आठवें स्थान पर हो (चंद्राष्टम), या एक बल अशुभ हो और दूसरा भी साथ न दे, वह सावधानी का दिन है: बड़े आरंभ और विवाद टालें।", "दिन का नक्षत्र भारतीय समय से सूर्योदय (लगभग छह बजे) का लिया गया है। यह सामान्य दिनों की छँटाई है; विवाह, गृहप्रवेश जैसे संस्कारों का मुहूर्त पंचांग के पूरे विचार से ही निकलता है।"])] }),
  ank: () => ({ title: "वर्ष का अंक कैसे बना", blocks: [block("तौल", HOW)] }),
};
/**
 * What one thing on the year's page means: `key` is a year's place in the list ("0" … "9") or one of SHEETS' names.
 * Returns { title, sub, blocks } or null
 * @returns {{ title: string, sub?: string, blocks: BlockOut[] } | null}
 */
function sheet(/** @type {WithReadingOut} */ chart, /** @type {number[]} */ today, /** @type {string} */ key) {
  const v = chart.varsh;
  if (!v) return null;
  if (Object.prototype.hasOwnProperty.call(SHEETS, key)) return SHEETS[key](v);
  const i = /^\d$/.test(String(key)) ? Number(key) : -1;
  const N = natalOf(chart);
  if (i < 0 || !v.years[i] || !N) return null;
  const L = lens(chart, today);
  const edges = [N.ms + v.years[i].n * YEAR, N.ms + (v.years[i].n + 1) * YEAR].map((g, k) => (v.years[i].n + k === 0 ? N.ms : sunAtLon(N.sun, g)));
  const y = yearOf(L, N, v.years[i].n, edges[0], edges[1]);
  const w = wall(y.from, N.place.zone);
  const blocks = [block("यह वर्ष", [`आयु का ${y.n + 1}वाँ वर्ष ${span(N, y.from, y.to)} तक चलेगा। सब कारकों को तौलने पर यह ${TONE_WORD(y.score)} है (100 में ${y.score})।`])];
  if (y.sky) {
    const [mp, lp] = [y.sky.by[y.muntha.lord], y.sky.by[y.lagnesh]];
    const nh = houseFrom(y.sky.lagna, L.lagna);
    blocks.push(
      block("वर्ष प्रवेश और वर्ष लग्न", [`वर्ष प्रवेश ${words(w.ymd)} (${T.VARAS[w.day]}) को ${clock(w)} पर होगा (${N.place.name})। वर्ष लग्न ${sign(y.sky.lagna)} है, जो जन्म कुंडली का ${ord(nh)} भाव है: ${SHORT[nh - 1]} के विषय केंद्र में रहेंगे।`, `वर्ष लग्नेश ${P[y.lagnesh]} ${ord(lp.house)} भाव में (${flags(lp)}) है।`]),
      block("मुंथा", [MUNTHA[y.muntha.house - 1], `मुंथा ${sign(y.muntha.sign)} राशि में है; उसका स्वामी ${P[y.muntha.lord]} ${ord(mp.house)} भाव में (${flags(mp)}) है।`]),
      block("मुद्दा दशा", [], { rows: muddaOf(L, N, y).map((/** @type {MuddaRow} */ m) => [m.name, `${m.when}: ${SHORT_TIME[m.g]}`]) })
    );
  }
  blocks.push(
    block("विंशोत्तरी दशा", [], { rows: y.dasha.map((/** @type {ListRow} */ x) => [`${P[x.m]}–${P[x.a]}`, `${span(N, x.from, x.to)}: ${["परिश्रम और सावधानी", "मिश्रित फल", "अनुकूल", "बहुत अनुकूल"][GRADE(x.v)]}`]) }),
    block("शनि और गुरु का गोचर", slowLines(L, y)),
    block("अंक कैसे बना", HOW)
  );
  return { title: `वर्षफल ${y.y}`, sub: `आयु का ${y.n + 1}वाँ वर्ष · ${TONE_WORD(y.score)}`, blocks };
}

module.exports = { varshOf, sheet, sunAtLon, skyOf, daysOf, TRI, MUDDA };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../kundali-people").WithReadingAnalysi} WithReadingAnalysi */
/** @typedef {import("../kundali-people").WithReadingAnswer} WithReadingAnswer */
/** @typedef {import("../kundali-people").WithReadingOut} WithReadingOut */
/** @typedef {import("../kundali-people").WithReadingSadhana} WithReadingSadhana */
/** @typedef {import("../kundali-people").WithReadingWrote} WithReadingWrote */
/** @typedef {import("./dasha").RunningOnOut} RunningOnOut */
/** @typedef {import("./varga").DignityOut} DignityOut */
/** @typedef {NonNullable<ReturnType<typeof block>>} BlockOut */
/** @typedef {NonNullable<ReturnType<typeof adhikariOf>>[number]} AdhikariOfRow */
/** @typedef {NonNullable<ReturnType<typeof maasOf>>[number]} MaasOfRow */
/** @typedef {NonNullable<ReturnType<typeof daysOf>>[number]} DaysOfRow */
/** @typedef {NonNullable<ReturnType<typeof wall>>} WallOut */
/** @typedef {{ name: string, lat: number, lon: number, zone: string }} Place */
/** @typedef {{ sign: number, house: number, retro: boolean, combust: boolean, dig: DignityOut }} Shape */
/** @typedef {{ chart: Chart, today: number[], known: boolean, lagna: number, by: At, ids: string[], signOf: (h: number) => number, lordOf: (h: number) => string, owns: (id: string) => number[], rank: (id: string) => number, ratio: (id: string) => number | null, disp: (id: string) => string, force: (id: string) => number, inHouse: (h: number) => string[], seers: (h: number) => string[], sav: (h: number) => number, natBenefic: (id: string) => boolean, func: (id: string) => number, yogakarak: string, houseScore: (h: number) => HouseScore, dist: (a: string, b: string) => number, dashaScore: (id: string) => number, run: RunningOnOut, age: number, shad: At | null, strongest: string, weakest: string }} Shape2 */
/** @typedef {{ version: number, made: { by: string, at: string, asOf: string }, person: { name: string, gender: string }, source: Source, birth: Birth, panchang: string[][], avakhada: string[][], lagna: Lagna, planets: Planet[], charts: Chart2[], vargas?: { cols: string[], rows: ((string | number)[])[], note: string }, summary: { k: string, v: string, d: string }[], keyPoints: string[], areas?: Area[], karakas?: { role: string, id: string }[], arudha?: { lagna: number, upapada: number }, houses: House[], housesNote: string, shadbala?: { rows: Row[], note: string }, ashtakavarga: { rows: { id: string, by: number[], sum: number }[], total: number[] }, yogas: Yoga[], doshas: Dosha[], doshasNote: string, dasha: Dasha, sadesati: { rows: string[][], note: string, text?: string }, gochar: { intro: string, rows: Row2[], notes: Note[] }, analysis: WithReadingAnalysi[], remedies: Remedy[], remediesNote: string, favourable: string[][], numerology: { rows: string[][], note: string }, cautions: { title: string, text: string }[], message?: string, year?: { title: string, when: string[], text: string }[], steps?: { rin: string[], unnati: string[] }, answers?: WithReadingAnswer[], rin?: Rin, grahas?: At, varsh?: Varsh, sadhana?: WithReadingSadhana, wrote?: WithReadingWrote }} Chart */
/** @typedef {{ name: string, pages: string, printed: string, ayanamsa: string, note: string }} Source */
/** @typedef {{ ymd: number[], time: string, place: Place, utc: string, timeKnown: boolean, rows: string[][] }} Birth */
/** @typedef {{ sign: number, deg: string, nak: string, pada: number, lord: string, lon: number }} Lagna */
/** @typedef {{ id: string, sign: number, deg: string, lon: number, nak: string, pada: number, house: number, state: string, dignity: string, retro: boolean, combust: boolean, lords: string, navamsa: number, aspects: number[], chalit?: number, note: string }} Planet */
/** @typedef {{ id: string, title: string, sub?: string, lagna: number, at: At, note?: string, lons: At, marks?: Marks }} Chart2 */
/** @typedef {{ su: string | number | string[] | Planet, mo: string | number | string[] | Planet, ma: string | number | string[] | Planet, me: string | number | string[] | Planet, ju: string | number | string[] | Planet, ve: string | number | string[] | Planet, sa: string | number | string[] | Planet, ra?: string | number | string[] | Planet, ke?: string | number | string[] | Planet }} At */
/** @typedef {{ ma: string, me: string, ju: string, ve: string }} Marks */
/** @typedef {{ id: string, title: string, houses: number[], value: number }} Area */
/** @typedef {{ n: number, sign: number, lord: string, lordId: string, lordIn: string, has: string, sees: string, sav: number, bala: number | null, rank: number, text: string }} House */
/** @typedef {{ id: string, rupa: number, need: number, ratio: number }} Row */
/** @typedef {{ name: string, kind: string, from: string, basis: string, effect: string, strength?: string, detail?: string[], when?: string, do?: string }} Yoga */
/** @typedef {{ key: string, name: string, status: string, tone: string, basis: string, detail: string | string[], remedy?: string }} Dosha */
/** @typedef {{ system: string, first: string, balance: number[], birth: number[], detail?: At }} Dasha */
/** @typedef {{ id: string, graha: string, sign: string, signNo: number, house: string, when: string, spans: string[][], bindu: number | null, sav: number, effect?: string }} Row2 */
/** @typedef {{ id: string, topic: string, title: string, stance: string, side: string, text: string, weight?: number, counts?: boolean }} Note */
/** @typedef {{ id: string, planet: string, why: string, items: string[], mantra: string, ratna: string, japa: string, vedic: string, gayatri: string, stotra: string, day: string, daan: string, vrat: string, uparatna: string, rudraksha: string, aacharan?: string[] }} Remedy */
/** @typedef {{ level: number, head: string, say: string, now: string, relief: string, signs: { tone: string, t: string, d: string }[], basis: string, rows: Row3[], plan: string[], upay: string[][], first: { text: string, months: number }, best: null, covered: string, note: string }} Rin */
/** @typedef {{ from: string, to: string, text: string, kind: string, months: number, v: number, dasha: string, why: string[], far?: boolean }} Row3 */
/** @typedef {{ known: boolean, src: string, now: Now, years: Year[], days: DaysOfRow[], note: string }} Varsh */
/** @typedef {{ n: number, title: string, when: string, from: string, to: string, score: number, tone: string, word: string, pravesh: Pravesh, chart: Chart2, muntha: Muntha, adhikari: AdhikariOfRow[], claim: string, saar: string[], mudda: MuddaRow[], maas: MaasOfRow[] }} Now */
/** @typedef {{ at: string, utc: string, din: boolean, place: string }} Pravesh */
/** @typedef {{ sign: number, house: number, lord: string, tone: string, text: string }} Muntha */
/** @typedef {{ lord: string, name: string, from: string, to: string, when: string, tone: string, text: string, g: number }} MuddaRow */
/** @typedef {{ n: number, y: string, age: number, when: string, score: number, tone: string, word: string, line: string }} Year */
/** @typedef {{ score: number, level: number, lord: string, here: string[], look: string[], sav: number }} HouseScore */
/** @typedef {{ m: string, a: string, from: number, to: number, w: number, v: number }} ListRow */
/** @typedef {NonNullable<ReturnType<typeof natalOf>>} NatalOfOut */
/** @typedef {NonNullable<ReturnType<typeof yearOf>>} YearOfOut */
/** @typedef {NonNullable<ReturnType<typeof skyOf>>} SkyOfOut */
/** @typedef {{ n: number, from: number, to: number, y: string, dasha: ListRow[], slow: SlowInOut, sky: SkyOfOut, muntha: { sign: number, house: number, lord: string }, lagnesh: string, score: number }} YearOfResult */
/** @typedef {NonNullable<ReturnType<typeof slowIn>>} SlowInOut */
