"use strict";
// One Kundali, worked out from a birth: { ymd, time, place } → everything the page shows that can be calculated. The shape is
// the one the page has always drawn (src/admin/kundali), so an imported chart and a calculated one look alike.
//
// What is belief and what is measured is kept apart: positions, times and counts are arithmetic and are tested against other
// programs (test/jyotish.test.js); what a yoga or a dosha "means" is the tradition's word, and is given as that.
const astro = require("./astro");
const T = require("./tables");
const V = require("./varga");
const D = require("./dasha");
const { yogasOf, doshasOf } = require("./yogas");

const { signOf, degOf, houseFrom, vargaSign } = V;
const { DAY, norm } = astro;
const SPAN = 360 / 27;
const P = T.PLANETS;
const sign = (/** @type {number} */ n) => T.SIGNS[n - 1];
const two = (/** @type {number} */ n) => String(n).padStart(2, "0");

/** 23.456° → "23°27′" (never 60′). */
function dms(/** @type {number} */ deg) {
  const m = Math.min(30 * 60 - 1, Math.floor(deg * 60 + 1e-6));
  return `${two(Math.floor(m / 60))}°${two(m % 60)}′`;
}
const nakOf = (/** @type {number} */ lon) => Math.floor(norm(lon) / SPAN);
const padaOf = (/** @type {number} */ lon) => Math.floor((norm(lon) % SPAN) / (SPAN / 4)) + 1;

/** A moment on a zone's wall clock. */
function wall(/** @type {number} */ ms, /** @type {number} */ offset) {
  const d = new Date(ms + offset * 60000);
  return { ymd: [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()], h: d.getUTCHours(), m: d.getUTCMinutes(), s: d.getUTCSeconds(), day: d.getUTCDay() };
}
const clock = (/** @type {WallOut} */ w) => `${two(((w.h + 11) % 12) + 1)}:${two(w.m)} ${w.h < 4 ? "रात्रि" : w.h < 12 ? "प्रातः" : w.h < 16 ? "दोपहर" : w.h < 20 ? "सायं" : "रात्रि"}`;
const dateWords = (/** @type {number[]} */ [y, m, d]) => `${d} ${T.GREGORIAN[m - 1]} ${y}`;
const iso = (/** @type {number[]} */ [y, m, d]) => `${y}-${two(m)}-${two(d)}`;
const IST = 330;
const istDate = (/** @type {number} */ ms) => wall(ms, IST).ymd;
const monthYear = (/** @type {number} */ ms) => {
  const [y, m] = istDate(ms);
  return `${T.GREGORIAN[m - 1]} ${y}`;
};

/* ------------------------------------------------------------------ the day of birth */
/** Sunrise that began the day (a Hindu day runs from sunrise to sunrise), sunset, and the next sunrise. */
function dayOf(/** @type {number} */ ms, /** @type {number} */ lat, /** @type {number} */ lon) {
  let rise = null;
  let t = ms - 1.3 * DAY;
  for (let i = 0; i < 4; i += 1) {
    const e = astro.sunEvent(t, lat, lon, true);
    if (!e || e > ms) break;
    rise = e;
    t = e + 3600000;
  }
  if (!rise) return null; // a polar day or night: no sunrise to count from
  const set = astro.sunEvent(rise + 60000, lat, lon, false);
  const next = astro.sunEvent(rise + 3600000, lat, lon, true);
  if (!set || !next) return null;
  return { rise, set, next };
}

function panchangOf(/** @type {number} */ ms, /** @type {PositionsOut} */ pos, /** @type {DayOfOut} */ day, /** @type {number} */ offset) {
  const gap = norm(pos.mo.lon - pos.su.lon);
  const ti = Math.floor(gap / 12); // 0 … 29
  const paksha = ti < 15 ? "शुक्ल" : "कृष्ण";
  const tithi = ti === 14 ? "पूर्णिमा" : ti === 29 ? "अमावस्या" : T.TITHIS[ti % 15];
  const half = Math.floor(gap / 6); // 0 … 59
  const karana = half === 0 ? "किंस्तुघ्न" : half >= 57 ? ["शकुनि", "चतुष्पद", "नाग"][half - 57] : T.KARANAS[(half - 1) % 7];
  const yoga = T.YOGAS[Math.floor(norm(pos.mo.lon + pos.su.lon) / SPAN)];
  const vara = wall(day ? day.rise : ms, offset).day;
  // the lunar month: named by the Sun's sign at the new moon that began it (amanta); north India's month turns at the full moon
  const nm = astro.newMoons(ms);
  const sunAt = (/** @type {number} */ x) => signOf(astro.longitude("su", astro.timeOf(x)));
  const amanta = sunAt(/** @type {number} */ (nm.last)) % 12; // the Sun in Meena → Chaitra (0)
  const adhika = sunAt(/** @type {number} */ (nm.last)) === sunAt(/** @type {number} */ (nm.next));
  const purnimanta = paksha === "कृष्ण" && !adhika ? (amanta + 1) % 12 : amanta;
  const w = wall(ms, offset);
  const vikram = w.ymd[0] + (w.ymd[1] <= 4 && amanta >= 8 ? 56 : 57);
  return { ti, tithi, paksha, karana, yoga, vara, month: `${adhika ? "अधिक " : ""}${T.MONTHS[purnimanta]}`, amanta: T.MONTHS[amanta], vikram, shaka: vikram - 135, ayana: pos.su.lon >= 270 || pos.su.lon < 90 ? "उत्तरायण" : "दक्षिणायन" };
}

const YONI_OF = (/** @type {number} */ n) => T.YONI[n];
function vashya(/** @type {number} */ s, /** @type {number} */ d) {
  if ([3, 6, 7, 11].includes(s) || (s === 9 && d < 15)) return "मानव";
  if ([1, 2].includes(s) || (s === 9 && d >= 15) || (s === 10 && d < 15)) return "चतुष्पद";
  if ([4, 12].includes(s) || (s === 10 && d >= 15)) return "जलचर";
  return s === 5 ? "वनचर" : "कीट";
}

/* ------------------------------------------------------------------ Saturn over the Moon, and the slow grahas ahead */
function sadesati(/** @type {number} */ moonSign, /** @type {number} */ bornMs, /** @type {number} */ nowMs) {
  const spans = astro.signSpans("sa", bornMs, bornMs + 90 * 365.25 * DAY);
  const rel = (/** @type {number} */ s) => houseFrom(s, moonSign);
  /** @type {Shape[]} */ const rows = [];
  /** @type {Shape | null} */ let run = null;
  const close = () => {
    if (run) rows.push(run);
    run = null;
  };
  for (const s of spans) {
    const h = rel(s.sign);
    const kind = [12, 1, 2].includes(h) ? "sade" : h === 4 || h === 8 ? `dhaiya${h}` : "";
    // Saturn steps back over a border and returns within months: that is one passage, not three
    if (run && kind === run.kind && s.from - run.to < 400 * DAY) {
      run.to = s.to;
      if (run.phases && [12, 1, 2].includes(h)) run.phases.push({ h, from: s.from, to: s.to });
    } else if (kind) {
      if (run && s.from - run.to < 400 * DAY && !(run.kind !== kind)) close();
      if (run) close();
      run = { kind, from: s.from, to: s.to, ...(kind === "sade" ? { phases: [{ h, from: s.from, to: s.to }] } : {}) };
    }
  }
  close();
  const status = (/** @type {Shape} */ r) => (nowMs >= r.to ? "बीत चुकी" : nowMs >= r.from ? "चल रही है" : "आगे");
  /** @type {Record<string, string>} */ const PHASE = { 12: "प्रथम चरण (चढ़ती)", 1: "द्वितीय चरण (शिखर)", 2: "तृतीय चरण (उतरती)" };
  /** @type {string[][]} */ const table = [];
  for (const r of rows) {
    const label = r.kind === "sade" ? "साढ़े साती" : r.kind === "dhaiya4" ? "ढैया (चतुर्थ शनि)" : "ढैया (अष्टम शनि)";
    table.push([label, `${monthYear(r.from)} – ${monthYear(r.to)}`, status(r)]);
  }
  const running = rows.find((r) => status(r) === "चल रही है");
  let note = "अभी न साढ़े साती चल रही है, न ढैया।";
  if (running && running.kind === "sade") {
    const now = /** @type {NonNullable<Shape["phases"]>} */ (running.phases).find((p) => nowMs >= p.from && nowMs < p.to);
    note = `अभी साढ़े साती का ${now ? PHASE[now.h] : "बीच का समय"} चल रहा है, ${monthYear(running.to)} तक।`;
  } else if (running) note = `अभी शनि की ढैया चल रही है, ${monthYear(running.to)} तक।`;
  const next = rows.find((r) => r.kind === "sade" && r.from > nowMs);
  if (next && !(running && running.kind === "sade")) note += ` अगली साढ़े साती ${monthYear(next.from)} से।`;
  return { rows: table, note, running: running ? running.kind : "", next: next ? monthYear(next.from) : "" };
}

function gocharOf(/** @type {{ lagna: number, signs: Signs, av: AshtakavargaOut }} */ natal, /** @type {number} */ nowMs, /** @type {number} */ years = 5) {
  const until = nowMs + years * 365.25 * DAY;
  /** @type {Row[]} */ const rows = [];
  for (const id of ["sa", "ju", "ra", "ke"]) {
    // the passage running now is shown from its true beginning
    const spans = astro.signSpans(id, nowMs - 3 * 365.25 * DAY, until);
    /** @type {Map<number, { first: number, spans: [string, string, number][] }>} */ const bySign = new Map();
    for (const s of spans) {
      if (s.to < nowMs) continue;
      const near = bySign.get(s.sign);
      if (near && s.from - near.spans[near.spans.length - 1][2] < 300 * DAY) near.spans.push([iso(istDate(s.from)), iso(istDate(s.to)), s.to]);
      else if (!near) bySign.set(s.sign, { first: s.from, spans: [[iso(istDate(s.from)), iso(istDate(s.to)), s.to]] });
    }
    for (const [s, r] of bySign) {
      const open = r.spans[r.spans.length - 1][2] >= until - DAY;
      const h = houseFrom(s, natal.lagna);
      const m = houseFrom(s, natal.signs.mo);
      rows.push({
        id, graha: P[id], sign: sign(s), signNo: s,
        house: `${T.ORDINALS[h - 1]} — चंद्र से ${T.ORDINALS[m - 1]}`,
        when: `${r.spans.map(([a, b]) => `${dateWords(a.split("-").map(Number))} – ${dateWords(b.split("-").map(Number))}`).join("; ")}${open ? " और आगे" : ""}`,
        spans: r.spans.map(([a, b]) => [a, b]),
        bindu: natal.av.by[id] ? natal.av.by[id][s - 1] : null,
        sav: natal.av.total[s - 1],
      });
    }
  }
  return { intro: `आज से ${years} वर्ष तक शनि, गुरु, राहु और केतु का गोचर, आपकी कुंडली के भावों से। तिथियाँ भारतीय समय से गणना की हुई हैं।`, rows, notes: [] };
}

/* ------------------------------------------------------------------ how sure the ascendant is */
function timeMargin(/** @type {number} */ ms, /** @type {number} */ lat, /** @type {number} */ lon) {
  const at = (/** @type {number} */ t) => {
    const { asc } = astro.angles(t, lat, lon);
    return [signOf(asc), vargaSign(9, asc)];
  };
  const [s0, n0] = at(ms);
  const reach = (/** @type {number} */ step, /** @type {number} */ k, /** @type {number} */ max) => {
    const base = k === 0 ? s0 : n0;
    for (let i = 1; i <= max; i += 1) if (at(ms + step * i * 60000)[k] !== base) return i;
    return null;
  };
  return { lagna: [reach(-1, 0, 180), reach(1, 0, 180)], navamsa: [reach(-1, 1, 40), reach(1, 1, 40)] };
}

/* ------------------------------------------------------------------ remedies, by rule */
/** Which gem may be worn: only the lords of the good houses (1, 5, 9) that own no evil one beyond them. */
function remediesOf(/** @type {Shape2} */ c) {
  const { lagna, dig, houses, combust, shad, running, dosha } = c;
  const lordOf = (/** @type {number} */ h) => T.LORD_OF[(lagna - 1 + h - 1) % 12];
  const owns = (/** @type {string} */ id) => [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].filter((h) => lordOf(h) === id);
  const good = new Set([lordOf(1), lordOf(5), lordOf(9)]);
  /** @type {OutRow[]} */ const out = [];
  /** @type {Record<string, number>} */ const score = {};
  /** @type {Record<string, string[]>} */ const why = {};
  const mark = (/** @type {string} */ id, /** @type {number} */ n, /** @type {string} */ text) => {
    score[id] = (score[id] || 0) + n;
    (why[id] = why[id] || []).push(text);
  };
  mark(lordOf(1), 3, "लग्नेश — पूरी कुंडली का आधार");
  if (running && running.maha) mark(running.maha.lord, 3, "अभी इसकी महादशा चल रही है");
  if (running && running.antar && running.maha && running.antar.lord !== running.maha.lord) mark(running.antar.lord, 2, "अभी इसकी अंतर्दशा चल रही है");
  for (const id of T.SEVEN) {
    if (dig[id].key === "debilitated") mark(id, 3, "नीच राशि में");
    if (combust[id]) mark(id, 2, "अस्त");
    if (dig[id].rank === -2) mark(id, 1, "अधिशत्रु राशि में");
    if (shad && shad[id].ratio < 0.95) mark(id, 2, "षड्बल आवश्यकता से कम");
  }
  mark(lordOf(6), 1, "षष्ठेश — ऋण और रोग के भाव का स्वामी");
  if (dosha.some((d) => d.key === "mangal" && d.tone === "warn")) mark("ma", 1, "मंगल दोष");
  if (dosha.some((d) => d.key === "kaalsarp" && d.tone === "warn")) mark("ra", 2, "कालसर्प योग");
  for (const [k, id] of /** @type {[string, string][]} */ ([["jura", "ra"], ["mara", "ra"], ["mora", "mo"], ["moke", "mo"], ["sura", "su"], ["suke", "su"], ["mosa", "mo"]])) if (dosha.some((d) => d.key === k)) mark(id, 1, /** @type {DoshaRow} */ (dosha.find((d) => d.key === k)).name);
  const ids = Object.keys(score).sort((a, b) => score[b] - score[a] || T.NINE.indexOf(a) - T.NINE.indexOf(b)).slice(0, 6);
  for (const id of ids) {
    const r = T.REMEDY[id];
    const own = T.SEVEN.includes(id) ? owns(id) : [];
    const bad = own.filter((h) => [6, 8, 12].includes(h) && !(id === lordOf(1)));
    let ratna;
    if (!T.SEVEN.includes(id)) ratna = `${r.ratna} बिना व्यक्तिगत परामर्श और परीक्षण के न पहनें।`;
    else if (!good.has(id)) ratna = `${r.ratna} न पहनें: ${P[id]} इस लग्न के लिए त्रिकोण का स्वामी नहीं है। मंत्र और दान पर्याप्त हैं।`;
    else if (dig[id].key === "debilitated" || [6, 8, 12].includes(houses[id]) || bad.length) ratna = `${r.ratna} योग्य ग्रह का रत्न है, पर ${P[id]} ${dig[id].key === "debilitated" ? "नीच है" : [6, 8, 12].includes(houses[id]) ? `${T.ORDINALS[houses[id] - 1]} भाव में है` : `${T.ORDINALS[bad[0] - 1]} भाव का भी स्वामी है`}; पहले मंत्र करें, रत्न केवल परामर्श के बाद।`;
    else ratna = `${r.ratna} (या ${r.uparatna}) शुभ है: ${r.metal} में, ${r.finger} उँगली में, ${r.day.split(",")[0]} को। अनिवार्य नहीं; अपनी आर्थिक सुविधा से।`;
    out.push({
      id, planet: P[id], why: why[id].join(" · "),
      items: [`${r.day}: ${r.deity} का पूजन और “${r.simple}” का जप।`, `दान: ${r.daan} — अपनी सामर्थ्य के अनुसार।`],
      mantra: r.mantra, ratna, japa: `${r.japa} जप (एक बैठक में नहीं, 40 दिन में बाँटकर)`, vedic: r.vedic, gayatri: r.gayatri, stotra: r.stotra, day: r.day, daan: r.daan, vrat: r.vrat, uparatna: r.uparatna, rudraksha: r.rudraksha,
    });
  }
  return { list: out, good: [...good] };
}

const DIGIT = (/** @type {number} */ n) => (n === 0 ? 0 : ((n - 1) % 9) + 1);
/** @type {Record<string, string>} */ const NUM_LORD = { 1: "su", 2: "mo", 3: "ju", 4: "ra", 5: "me", 6: "ve", 7: "ke", 8: "sa", 9: "ma" };
/** @type {Record<string, string>} */ const DISHA = { su: "पूर्व", mo: "वायव्य (उत्तर-पश्चिम)", ma: "दक्षिण", me: "उत्तर", ju: "ईशान (उत्तर-पूर्व)", ve: "आग्नेय (दक्षिण-पूर्व)", sa: "पश्चिम" };

/* ------------------------------------------------------------------ Jaimini: karakas and arudhas */
const KARAKA = ["आत्मकारक", "अमात्यकारक", "भ्रातृकारक", "मातृकारक", "पुत्रकारक", "ज्ञातिकारक", "दाराकारक"];
/** The seven grahas by the degrees gone in their signs, the furthest first. */
const karakasOf = (/** @type {Signs} */ lons) => T.SEVEN.slice().sort((a, b) => degOf(lons[b]) - degOf(lons[a])).map((id, i) => ({ role: KARAKA[i], id }));
/** Where a house's image falls: as far from its lord as the lord is from it; the house itself or its seventh gives the tenth from there. */
function arudha(/** @type {number} */ h, /** @type {number} */ lagna, /** @type {Signs} */ signs) {
  const s = ((lagna - 1 + h - 1) % 12) + 1;
  const away = houseFrom(signs[T.LORD_OF[s - 1]], s) - 1;
  let a = ((s - 1 + away * 2) % 12) + 1;
  if (a === s || houseFrom(a, s) === 7) a = ((a - 1 + 9) % 12) + 1;
  return a;
}

/* ------------------------------------------------------------------ how well each side of life is supported */
/** @type {[string, string, number[], string[]][]} */
const AREAS = [
  ["swasthya", "स्वास्थ्य", [1], ["su"]], ["dhan", "धन", [2, 11], ["ju"]], ["karma", "कर्म और पद", [10], ["sa", "su"]], ["bhagya", "भाग्य", [9], ["ju"]],
  ["shiksha", "शिक्षा", [4, 5], ["me", "ju"]], ["vivah", "दांपत्य", [7], ["ve"]], ["santan", "संतान", [5], ["ju"]], ["sampatti", "भूमि और वाहन", [4], ["ma", "ve"]],
  ["rin", "ऋण और विरोध पर विजय", [6], ["ma"]], ["samaj", "यश और समाज", [11, 10], ["mo", "su"]],
];
/**
 * 0 … 100 for each side of life, from counts alone: the ashtakavarga of its houses (how far above or below the ordinary 28), the
 * strength of their lords and of the graha that stands for it, and where the lords sit. A comparison within one Kundali, not a mark
 * against other people, and not a chance of anything happening: the page says so.
 */
function areasOf(/** @type {{ lagna: number, houses: Signs, av: AshtakavargaOut, shad: ShadbalaOut | null, dig: Record<string, DignityOut>, combust: Record<string, boolean> }} */ { lagna, houses, av, shad, dig, combust }) {
  const cap = (/** @type {number} */ v) => Math.max(0, Math.min(1, v));
  return AREAS.map(([id, title, hs, stands]) => {
    const lords = hs.map((/** @type {number} */ h) => T.LORD_OF[(lagna - 1 + h - 1) % 12]);
    const avg = (/** @type {number[]} */ l) => l.reduce((a, b) => a + b, 0) / l.length;
    const bindu = cap((avg(hs.map((/** @type {number} */ h) => av.total[(lagna - 1 + h - 1) % 12])) - 18) / 20);
    const force = (/** @type {string} */ g) => cap(((shad ? shad[g].ratio : 1) - 0.6) / 0.9) * 0.6 + cap((dig[g].rank + 4) / 9) * 0.4 - (combust[g] ? 0.12 : 0);
    const seat = avg(lords.map((/** @type {string} */ g) => ([1, 4, 5, 7, 9, 10].includes(houses[g]) ? 1 : [2, 3, 11].includes(houses[g]) ? 0.65 : 0.2)));
    return { id, title, houses: hs, value: Math.round(100 * cap(bindu * 0.4 + avg([...lords, ...stands].map(force)) * 0.4 + seat * 0.2)) };
  });
}

/**
 * The whole chart.
 * @param b - { name, gender, ymd: [y, m, d], time: "HH:MM[:SS]", timeKnown, place: { name, lat, lon, zone, state } }
 * @param nowMs the moment the running dasha and the transits are for
 */
function buildChart(/** @type {Shape3} */ b, /** @type {number} */ nowMs) {
  const [year, month, day] = b.ymd;
  const timeKnown = b.timeKnown !== false;
  const [hour, minute, second = 0] = (timeKnown ? b.time : "12:00").split(":").map(Number);
  const { lat, lon, zone } = b.place;
  const { ms, offset } = astro.utcOf({ year, month, day, hour, minute, second }, zone);
  const pos = astro.positions(ms);
  const lons = Object.fromEntries(astro.IDS.map((id) => [id, pos[id].lon]));
  const signs = Object.fromEntries(astro.IDS.map((id) => [id, signOf(lons[id])]));
  const ang = astro.angles(ms, lat, lon);
  // with no birth time there is no ascendant: the Moon's sign stands in for it, as the tradition allows (Chandra Kundali)
  const lagnaLon = timeKnown ? ang.asc : lons.mo;
  const lagna = signOf(lagnaLon);
  const houses = Object.fromEntries(astro.IDS.map((id) => [id, houseFrom(signs[id], lagna)]));
  const combust = Object.fromEntries(astro.IDS.map((id) => [id, V.combust(id, lons, pos[id].retro)]));
  const dig = Object.fromEntries(astro.IDS.map((id) => [id, V.dignity(id, lons[id], signs)]));
  const lordOf = (/** @type {number} */ h) => T.LORD_OF[(lagna - 1 + h - 1) % 12];
  const owns = (/** @type {string} */ id) => [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].filter((h) => T.SEVEN.includes(id) && lordOf(h) === id);

  const sun = dayOf(ms, lat, lon);
  const pan = panchangOf(ms, pos, /** @type {DayOfOut} */ (sun), offset);
  const nak = nakOf(lons.mo);
  const pada = padaOf(lons.mo);
  const local = wall(ms, offset);

  /* strengths: only with a known time (they lean on the ascendant and the hour) */
  /** @type {ShadbalaOut | null} */ let shad = null;
  if (timeKnown && sun) {
    const noon = (sun.rise + sun.set) / 2;
    let gap = Math.abs(ms - noon) / 3600000;
    if (gap > 12) gap = 24 - gap;
    const isDay = ms < sun.set;
    const HORA = ["su", "ve", "me", "mo", "sa", "ju", "ma"];
    const vara = T.VARA_LORD[pan.vara];
    const [ry, rm, rd] = wall(sun.rise, offset).ymd;
    const kali = Math.floor(Date.UTC(ry, rm - 1, rd) / DAY) + 2440588 - 588466; // days of the Kali era; it began on a Friday
    const creation = 714402296627 + kali; // the Surya Siddhanta's count, a Sunday at its head
    const t = astro.timeOf(ms);
    shad = V.shadbala({
      lons, signs, lagnaLon, mc: ang.mc, day: isDay, dayPart: (ms - sun.rise) / (sun.set - sun.rise), nightPart: (ms - sun.set) / (sun.next - sun.set), noonGap: gap,
      vara, hora: HORA[(HORA.indexOf(vara) + Math.floor((ms - sun.rise) / 3600000)) % 7],
      year: T.VARA_LORD[(Math.floor(creation / 360) * 3) % 7], month: T.VARA_LORD[(Math.floor(creation / 30) * 2) % 7],
      T: t.tt / 36525, ayan: astro.ayanamsa(t),
    });
  }
  const av = V.ashtakavarga(signs, lagna);

  /* bhava chalit (Sripati): a graha near a sign's edge may serve the house beside it */
  /** @type {Record<string, number>} */ const chalit = {};
  if (timeKnown) {
    const q = norm(lagnaLon - ang.mc) / 3; // from the tenth's middle to the first's
    /** @type {(number | undefined)[]} */ const mids = [];
    const ic = norm(ang.mc + 180);
    const down = norm(ic - lagnaLon) / 3;
    for (let h = 1; h <= 12; h += 1) {
      if (h <= 3) mids[h] = norm(lagnaLon + down * (h - 1));
      else if (h <= 6) mids[h] = norm(ic + (norm(lagnaLon + 180 - ic) / 3) * (h - 4));
      else if (h <= 9) mids[h] = norm(lagnaLon + 180 + down * (h - 7));
      else mids[h] = norm(ang.mc + q * (h - 10));
    }
    const edge = (/** @type {number} */ h) => {
      const a = /** @type {number} */ (mids[h]);
      const n = /** @type {number} */ (mids[(h % 12) + 1]);
      return norm(a + norm(n - a) / 2);
    };
    for (const id of astro.IDS) for (let h = 1; h <= 12; h += 1) {
      const start = edge(((h + 10) % 12) + 1);
      if (norm(lons[id] - start) < norm(edge(h) - start)) chalit[id] = h;
    }
  }

  const x = { signs, lons, houses, lagna, dig, combust, shad, nakshatra: nak, pada };
  const yogas = yogasOf(x);
  const doshas = doshasOf(x);

  const dasha = D.startOf(lons.mo, b.ymd);
  const today = istDate(nowMs);
  const running = D.runningOn(dasha, today);
  const sade = sadesati(signs.mo, ms, nowMs);
  doshas.push({
    key: "sadesati", name: sade.running.startsWith("dhaiya") ? "शनि की ढैया" : "शनि की साढ़े साती", status: sade.running ? "चल रही है" : "अभी नहीं", tone: sade.running ? "info" : "ok",
    basis: sade.note, detail: "यह समय परिश्रम, अनुशासन और धैर्य माँगता है; बली शनि में इसी समय बड़ी उन्नति भी होती है।", ...(sade.running ? { remedy: "शनिवार को हनुमान चालीसा, सरसों के तेल का दीपक, श्रमिकों और वृद्धों की सहायता।" } : {}),
  });
  const gochar = gocharOf({ lagna, signs, av }, nowMs);
  const margin = timeKnown ? timeMargin(ms, lat, lon) : null;
  const rem = remediesOf({ lagna, dig, houses, combust, shad, running, dosha: doshas });

  /* ---- words */
  const HNAME = T.ORDINALS;
  const lordWords = (/** @type {string} */ id) => (owns(id).length ? `${owns(id).map((h) => HNAME[h - 1]).join("/")} भाव के स्वामी` : "");
  const planets = astro.IDS.map((id) => {
    const s = signs[id];
    const n = nakOf(lons[id]);
    const seen = T.ASPECTS[id].map((/** @type {number} */ a) => ((houses[id] - 1 + a - 1) % 12) + 1).sort((/** @type {number} */ p, /** @type {number} */ q) => p - q);
    return {
      id, sign: s, deg: dms(degOf(lons[id])), lon: Math.round(lons[id] * 10000) / 10000, nak: T.NAKSHATRAS[n], pada: padaOf(lons[id]), house: houses[id],
      state: dig[id].name, dignity: dig[id].key, retro: pos[id].retro, combust: combust[id],
      lords: `${P[T.LORD_OF[s - 1]]} / ${P[T.DASHA_ORDER[n % 9]]}`,
      navamsa: vargaSign(9, lons[id]), aspects: seen, ...(chalit[id] ? { chalit: chalit[id] } : {}),
      note: [lordWords(id), chalit[id] && chalit[id] !== houses[id] ? `चलित में ${HNAME[chalit[id] - 1]} भाव` : "", vargaSign(9, lons[id]) === s ? "वर्गोत्तम" : "", `दृष्टि ${seen.join(", ")}`].filter(Boolean).join("; "),
    };
  });
  const at = (/** @type {number} */ n) => Object.fromEntries(astro.IDS.map((id) => [id, vargaSign(n, lons[id])]));
  const figure = (/** @type {number} */ n, /** @type {string} */ id, /** @type {string} */ title, /** @type {string} */ sub, /** @type {string} */ note) => ({ id, title, sub, lagna: vargaSign(n, lagnaLon), at: at(n), note });
  const charts = [
    figure(1, "D1", timeKnown ? "लग्न कुंडली" : "चंद्र कुंडली", timeKnown ? "राशि चक्र — पूरा जीवन" : "जन्म समय अज्ञात: चंद्र राशि से", ""),
    ...(timeKnown ? [
      figure(9, "D9", "नवांश", "विवाह, भाग्य और ग्रहों का भीतरी बल", ""),
      { id: "moon", title: "चंद्र कुंडली", sub: "मन और गोचर का आधार", lagna: signs.mo, at: at(1), note: "" },
      figure(10, "D10", "दशमांश", "कर्म, पद और व्यवसाय", ""),
      figure(2, "D2", "होरा", "धन और संचय", ""),
      figure(7, "D7", "सप्तांश", "संतान", ""),
    ] : []),
  ];
  const vargas = timeKnown ? { cols: ["लग्न", ...astro.IDS.map((id) => P[id])], rows: V.VARGAS.map(([n, w]) => [`D${n} ${w}`, vargaSign(n, lagnaLon), ...astro.IDS.map((id) => vargaSign(n, lons[id]))]), note: "अंक राशि बताते हैं (1 मेष … 12 मीन)। D16 से आगे के वर्ग एक मिनट के अंतर से बदल सकते हैं; उन्हें पक्के जन्म समय पर ही देखें।" } : null;

  const order = [...av.total].map((n, i) => [n, i]).sort((p, q) => q[0] - p[0]);
  const houseRows = HNAME.map((_, i) => {
    const s = ((lagna - 1 + i) % 12) + 1;
    const l = T.LORD_OF[s - 1];
    const inside = astro.IDS.filter((id) => houses[id] === i + 1);
    const lookers = astro.IDS.filter((id) => T.ASPECTS[id].some((/** @type {number} */ a) => ((houses[id] - 1 + a - 1) % 12) + 1 === i + 1));
    return { n: i + 1, sign: s, lord: P[l], lordId: l, lordIn: `${HNAME[houses[l] - 1]} भाव (${sign(signs[l])}, ${dig[l].name})`, has: inside.length ? inside.map((id) => P[id]).join(", ") : "कोई नहीं", sees: lookers.length ? lookers.map((id) => P[id]).join(", ") : "कोई नहीं", sav: av.total[s - 1], bala: shad ? Math.round(shad[l].ratio * 100) / 100 : null, rank: order.findIndex(([, k]) => k === s - 1) + 1, text: "" };
  });

  const rows = (/** @type {string[][]} */ list) => list.filter(([, v]) => v !== "" && v !== null && v !== undefined);
  const zone0 = offset === IST ? "भारतीय मानक समय (+5:30)" : `यूटीसी ${offset < 0 ? "−" : "+"}${Math.floor(Math.abs(offset) / 60)}:${two(Math.round(Math.abs(offset) % 60))}`;
  const coord = (/** @type {number} */ v, /** @type {string} */ a, /** @type {string} */ c) => `${Math.floor(Math.abs(v))}°${two(Math.floor((Math.abs(v) % 1) * 60))}′ ${v < 0 ? c : a}`;
  const ishta = sun ? (ms - sun.rise) / DAY * 60 : null; // ghatis since sunrise
  const age = nowMs > ms ? Math.floor((nowMs - ms) / (365.2425 * DAY)) : 0;
  const mool = DIGIT(day);
  const bhagya = DIGIT(String(year).split("").concat(String(month).split(""), String(day).split("")).reduce((a, c) => a + Number(c), 0));
  const lucky = [...new Set([lordOf(1), lordOf(9), lordOf(5)])];

  /** @type {{ title: string, text: string }[]} */ const cautions = [];
  if (!timeKnown) cautions.push({ title: "जन्म समय ज्ञात नहीं", text: "यह कुंडली दोपहर 12 बजे की ग्रह स्थिति और चंद्र राशि से बनी है। लग्न, भाव, नवांश और षड्बल सही समय के बिना नहीं बताए जा सकते, इसलिए नहीं दिखाए गए।" });
  else {
    const near = /** @type {NonNullable<typeof margin>} */ (margin).lagna.filter((v) => v !== null && v <= 10);
    if (near.length) cautions.push({ title: "लग्न की सीमा के पास", text: `जन्म समय में केवल ${Math.min(.../** @type {number[]} */ (near))} मिनट का अंतर हो तो लग्न बदल जाएगा और सभी भाव बदल जाएँगे। समय जन्म प्रमाणपत्र या अस्पताल के रिकॉर्ड से मिला लें।` });
    else cautions.push({ title: "लग्न पक्का है", text: `लग्न ${sign(lagna)} तब तक यही रहेगा जब तक समय में ${/** @type {NonNullable<typeof margin>} */ (margin).lagna[0] || "180 से अधिक"} मिनट पहले या ${/** @type {NonNullable<typeof margin>} */ (margin).lagna[1] || "180 से अधिक"} मिनट बाद का अंतर न हो।` });
    const n = /** @type {NonNullable<typeof margin>} */ (margin).navamsa.filter((v) => v !== null);
    if (n.length) cautions.push({ title: "नवांश लग्न", text: `नवांश लग्न हर 10–15 मिनट में बदलता है; यहाँ ${Math.min(...n)} मिनट का अंतर उसे बदल देगा। विवाह के सूक्ष्म फल इसी सीमा के साथ पढ़ें।` });
  }
  if (b.timeSure === false && timeKnown) cautions.push({ title: "समय अनुमानित है", text: "आपने बताया है कि जन्म समय अनुमानित है। भाव और दशा की सूक्ष्म तिथियाँ आगे-पीछे हो सकती हैं।" });
  if (!sun) cautions.push({ title: "सूर्योदय नहीं", text: "इस स्थान पर उस दिन सूर्योदय नहीं होता, इसलिए वार और इष्टकाल सामान्य तिथि से लिए गए हैं।" });
  const moonEdge = Math.min(lons.mo % SPAN, SPAN - (lons.mo % SPAN));
  if (!timeKnown) {
    const start = astro.utcOf({ year, month, day, hour: 0, minute: 0 }, zone).ms;
    const [a, z] = [start, start + DAY - 60000].map((t) => astro.longitude("mo", astro.timeOf(t)));
    if (nakOf(a) !== nakOf(z)) cautions.push({ title: "उस दिन नक्षत्र बदला था", text: `दिन के आरंभ में ${T.NAKSHATRAS[nakOf(a)]} और अंत में ${T.NAKSHATRAS[nakOf(z)]} नक्षत्र था। समय के बिना दशा पक्की नहीं है।` });
    if (signOf(a) !== signOf(z)) cautions.push({ title: "उस दिन चंद्र राशि बदली थी", text: `दिन के आरंभ में चंद्र ${sign(signOf(a))} और अंत में ${sign(signOf(z))} राशि में था।` });
  } else if (moonEdge < 0.12) cautions.push({ title: "चंद्र नक्षत्र की सीमा पर", text: "चंद्र नक्षत्र के किनारे पर है; कुछ मिनट के अंतर से जन्म की महादशा बदल सकती है।" });

  const chart = {
    version: 2,
    made: { by: "गणना", at: new Date(nowMs).toISOString(), asOf: iso(today) },
    person: { name: b.name, gender: b.gender },
    source: { name: "खगोलीय गणना", pages: "", printed: "", ayanamsa: `लाहिरी (चित्रपक्ष) ${dms(astro.ayanamsa(astro.timeOf(ms)))}`, note: "ग्रहों की स्थिति खगोलीय गणना से निकाली गई है, अनुमान या एआई से नहीं। राहु–केतु मध्यम गति के हैं और भाव राशि के अनुसार गिने गए हैं।" },
    birth: {
      ymd: b.ymd, time: timeKnown ? b.time : "", place: { name: b.place.name, lat, lon, zone }, utc: new Date(ms).toISOString(), timeKnown,
      rows: rows([
        ["नाम", b.name], ["लिंग", b.gender], ["जन्म तिथि", dateWords(b.ymd)], ["जन्म समय", timeKnown ? `${clock(local)}${b.timeSure === false ? " (अनुमानित)" : ""}` : "ज्ञात नहीं"],
        ["जन्म स्थान", b.place.name], ["अक्षांश / देशांतर", `${coord(lat, "उ.", "द.")} / ${coord(lon, "पू.", "प.")}`], ["समय क्षेत्र", zone0],
        ["सूर्योदय / सूर्यास्त", sun ? `${clock(wall(sun.rise, offset))} / ${clock(wall(sun.set, offset))}` : ""],
        ["इष्टकाल", ishta !== null && timeKnown ? `${Math.floor(ishta)} घटी ${Math.floor((ishta % 1) * 60)} पल` : ""], ["आयु", `${age} वर्ष`],
      ]),
    },
    panchang: rows([["विक्रम / शक संवत", `${pan.vikram} / ${pan.shaka}`], ["मास", `${pan.month}${pan.amanta !== pan.month && !pan.month.startsWith("अधिक") ? ` (अमांत ${pan.amanta})` : ""}`], ["पक्ष", pan.paksha], ["तिथि", pan.tithi], ["वार", T.VARAS[pan.vara]], ["नक्षत्र", `${T.NAKSHATRAS[nak]}, चरण ${pada}`], ["योग", pan.yoga], ["करण", pan.karana], ["अयन", pan.ayana]]),
    avakhada: rows([
      ["लग्न", timeKnown ? `${sign(lagna)} (${P[lordOf(1)]})` : ""], ["चंद्र राशि", `${sign(signs.mo)} (${P[T.LORD_OF[signs.mo - 1]]})`], ["सूर्य राशि", sign(signs.su)], ["नक्षत्र स्वामी", P[T.DASHA_ORDER[nak % 9]]],
      ["वर्ण", T.VARNA[(signs.mo - 1) % 4]], ["वश्य", vashya(signs.mo, degOf(lons.mo))], ["योनि", YONI_OF(nak)], ["गण", T.GANA[nak]], ["नाड़ी", T.NADI[nak]], ["तत्व", T.TATTVA[(signs.mo - 1) % 4]],
      ["पाया", timeKnown ? { 1: "स्वर्ण", 6: "स्वर्ण", 11: "स्वर्ण", 2: "रजत", 5: "रजत", 9: "रजत", 3: "ताम्र", 7: "ताम्र", 10: "ताम्र" }[houses.mo] || "लौह" : ""], ["नामाक्षर", T.LETTERS[nak][pada - 1]],
    ]),
    lagna: { sign: lagna, deg: timeKnown ? dms(degOf(lagnaLon)) : "", nak: T.NAKSHATRAS[nakOf(lagnaLon)], pada: padaOf(lagnaLon), lord: P[lordOf(1)], lon: Math.round(lagnaLon * 10000) / 10000 },
    planets,
    charts,
    ...(vargas ? { vargas } : {}),
    summary: [
      { k: timeKnown ? "लग्न" : "लग्न (चंद्र से)", v: sign(lagna), d: `स्वामी ${P[lordOf(1)]}, ${HNAME[houses[lordOf(1)] - 1]} भाव में` },
      { k: "चंद्र राशि", v: sign(signs.mo), d: `${T.NAKSHATRAS[nak]}, चरण ${pada}` },
      { k: "सूर्य राशि", v: sign(signs.su), d: `${dig.su.name}` },
      { k: "अभी की दशा", v: running.maha ? `${P[running.maha.lord]}–${running.antar ? P[running.antar.lord] : ""}` : "—", d: running.antar ? `${dateWords(D.realDate(running.antar.to))} तक` : "" },
      { k: "साढ़े साती", v: sade.running === "sade" ? "चल रही है" : sade.running ? "ढैया" : "नहीं", d: sade.next && sade.running !== "sade" ? `अगली ${sade.next}` : "" },
      ...(shad ? [{ k: "सबसे बली ग्रह", v: P[T.SEVEN.slice().sort((p, q) => shad[q].ratio - shad[p].ratio)[0]], d: "षड्बल के अनुपात से" }] : []),
    ],
    keyPoints: [],
    ...(timeKnown ? { areas: areasOf({ lagna, houses, av, shad, dig, combust }), karakas: karakasOf(lons), arudha: { lagna: arudha(1, lagna, signs), upapada: arudha(12, lagna, signs) } } : {}),
    houses: houseRows,
    housesNote: "बिंदु सर्वाष्टकवर्ग के हैं (औसत 28; 30 से ऊपर बली)। भावेश बल उसके स्वामी के षड्बल का अनुपात है (1 से ऊपर पर्याप्त)।",
    ...(shad ? { shadbala: { rows: T.SEVEN.map((id) => ({ id, rupa: Math.round(shad[id].rupa * 100) / 100, need: shad[id].need, ratio: Math.round(shad[id].ratio * 100) / 100 })), note: "अनुपात 1 या अधिक हो तो ग्रह अपना फल देने में समर्थ है।" } } : {}),
    ashtakavarga: { rows: T.SEVEN.map((id) => ({ id, by: av.by[id], sum: av.by[id].reduce((p, q) => p + q, 0) })), total: av.total },
    yogas, doshas,
    doshasNote: "हर दोष नियम से जाँचा गया है: जो नहीं है वह भी लिखा है, ताकि किसी के डराने पर आप स्वयं देख सकें।",
    dasha,
    sadesati: { rows: sade.rows, note: sade.note },
    gochar,
    analysis: [],
    remedies: rem.list,
    remediesNote: "मंत्र, दान और व्रत परंपरा के निश्चित पाठ हैं। सबसे पहले वे उपाय करें जिनमें खर्च नहीं है; रत्न अनिवार्य नहीं।",
    favourable: rows([
      ["शुभ वार", [...new Set(lucky.map((id) => T.VARAS[T.VARA_LORD.indexOf(id)]))].join(", ")], ["शुभ अंक", [...new Set([mool, bhagya])].join(", ")], ["शुभ रंग", lucky.map((id) => T.REMEDY[id].colour).join("; ")],
      ["शुभ दिशा", [...new Set(lucky.map((id) => DISHA[id]))].join(", ")], ["इष्ट देव", T.REMEDY[lordOf(5)].deity], ["शुभ रत्न (परामर्श के बाद)", rem.good.map((/** @type {string} */ id) => T.REMEDY[id].ratna).join(", ")], ["शुभ ग्रह", rem.good.map((/** @type {string} */ id) => P[id]).join(", ")],
    ]),
    numerology: { rows: [["मूलांक", `${mool} (${P[NUM_LORD[mool]]})`], ["भाग्यांक", `${bhagya} (${P[NUM_LORD[bhagya]]})`]], note: "अंक ज्योतिष पाराशरी ज्योतिष से अलग पद्धति है।" },
    cautions,
  };
  return chart;
}

module.exports = { buildChart, arudha, dateWords, iso, istDate, monthYear, nakOf, vashya };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./astro").PositionsOut} PositionsOut */
/** @typedef {import("./dasha").RunningOnOut} RunningOnOut */
/** @typedef {import("./varga").AshtakavargaOut} AshtakavargaOut */
/** @typedef {import("./varga").DignityOut} DignityOut */
/** @typedef {import("./varga").ShadbalaOut} ShadbalaOut */
/** @typedef {NonNullable<ReturnType<typeof wall>>} WallOut */
/** @typedef {NonNullable<ReturnType<typeof dayOf>>} DayOfOut */
/** @typedef {{ kind: string, from: number, to: number, phases?: { h: number, from: number, to: number }[] }} Shape */
/** @typedef {Record<string, number>} Signs */
/** @typedef {{ lagna: number, dig: Record<string, DignityOut>, houses: Signs, combust: Record<string, boolean>, shad: ShadbalaOut | null, running: RunningOnOut, dosha: DoshaRow[] }} Shape2 */
/** @typedef {{ key: string, name: string, status: string, tone: string, basis: string, detail: string, remedy?: string }} DoshaRow */
/** @typedef {{ name: string, gender: string, ymd: number[], time: string, place: Place, timeKnown?: boolean, timeSure?: boolean, marital?: string, work?: string, concerns?: string[], questions?: string[] }} Shape3 */
/** @typedef {import("./lens").Place} Place */
/** @typedef {{ id: string, graha: string, sign: string, signNo: number, house: string, when: string, spans: string[][], bindu: number | null, sav: number }} Row */
/** @typedef {{ id: string, planet: string, why: string, items: string[], mantra: string, ratna: string, japa: string, vedic: string, gayatri: string, stotra: string, day: string, daan: string, vrat: string, uparatna: string, rudraksha: string }} OutRow */
