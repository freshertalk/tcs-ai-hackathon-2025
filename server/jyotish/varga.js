"use strict";
// Everything a Kundali counts from the longitudes alone: the sixteen divisional charts, dignity, ashtakavarga and shadbala.
const T = require("./tables");
const { norm } = require("./astro");

const signOf = (/** @type {number} */ lon) => Math.floor(norm(lon) / 30) + 1; // 1 … 12
const degOf = (/** @type {number} */ lon) => norm(lon) % 30;
const houseFrom = (/** @type {number} */ sign, /** @type {number} */ from) => ((((sign - from) % 12) + 12) % 12) + 1;

/* ------------------------------------------------------------------ shodashvarga (Parashara) */
const wrap = (/** @type {number} */ n) => ((n % 12) + 12) % 12; // 0 … 11
function vargaSign(/** @type {number} */ n, /** @type {number} */ lon) {
  const s = signOf(lon) - 1;
  const d = degOf(lon);
  const odd = s % 2 === 0;
  const part = Math.min(n - 1, Math.floor((d * n) / 30 + 1e-9));
  const kind = s % 3; // 0 movable, 1 fixed, 2 dual
  let r;
  if (n === 1) r = s;
  else if (n === 2) r = odd === d < 15 ? 4 : 3; // Simha or Karka
  else if (n === 3) r = s + part * 4;
  else if (n === 4) r = s + part * 3;
  else if (n === 7) r = (odd ? s : s + 6) + part;
  else if (n === 9) r = [0, 9, 6, 3][s % 4] + part;
  else if (n === 10) r = (odd ? s : s + 8) + part;
  else if (n === 12 || n === 60) r = s + part;
  else if (n === 16 || n === 45) r = [0, 4, 8][kind] + part;
  else if (n === 20) r = [0, 8, 4][kind] + part;
  else if (n === 24) r = (odd ? 4 : 3) + part;
  else if (n === 27) r = [0, 3, 6, 9][s % 4] + part;
  else if (n === 30) {
    const steps = odd ? [[5, 0], [10, 10], [18, 8], [25, 2], [30, 6]] : [[5, 1], [12, 5], [20, 11], [25, 9], [30, 7]];
    r = /** @type {number[]} */ (steps.find(([to]) => d < to))[1];
  } else if (n === 40) r = (odd ? 0 : 6) + part;
  else throw new Error(`no varga D${n}`);
  return wrap(r) + 1;
}
/** @type {[number, string][]} */
const VARGAS = [[1, "राशि"], [2, "होरा"], [3, "द्रेष्काण"], [4, "चतुर्थांश"], [7, "सप्तांश"], [9, "नवांश"], [10, "दशमांश"], [12, "द्वादशांश"], [16, "षोडशांश"], [20, "विंशांश"], [24, "चतुर्विंशांश"], [27, "सप्तविंशांश"], [30, "त्रिंशांश"], [40, "खवेदांश"], [45, "अक्षवेदांश"], [60, "षष्ट्यंश"]];

/* ------------------------------------------------------------------ dignity */
/** Five-fold friendship towards the lord of a sign: natural friendship and where the two stand. 2 … -2 */
function compound(/** @type {string} */ id, /** @type {string} */ lord, /** @type {Signs} */ signs) {
  const temporal = [2, 3, 4, 10, 11, 12].includes(houseFrom(signs[lord], signs[id])) ? 1 : -1;
  return T.NATURAL[id][lord] + temporal;
}
/** @type {Record<string, string>} */ const RELATION = { 2: "अधिमित्र राशि", 1: "मित्र राशि", 0: "सम राशि", "-1": "शत्रु राशि", "-2": "अधिशत्रु राशि" };
/** { key, name, rank } — rank 5 (exalted) … -4 (debilitated); nodes have none */
function dignity(/** @type {string} */ id, /** @type {number} */ lon, /** @type {Signs} */ signs) {
  if (!T.EXALT[id]) return { key: "node", name: "छाया ग्रह", rank: 0 };
  const s = signOf(lon);
  const d = degOf(lon);
  const [ms, a, b] = T.MOOLA[id];
  if (T.EXALT[id][0] === s && !(ms === s && d >= a) && !(id === "me" && d >= 20)) return { key: "exalted", name: "उच्च", rank: 5 };
  if (ms === s && d >= a && d < b) return { key: "moola", name: "मूलत्रिकोण", rank: 4 };
  if (T.OWN[id].includes(s)) return { key: "own", name: "स्वराशि", rank: 3 };
  if (houseFrom(s, T.EXALT[id][0]) === 7) return { key: "debilitated", name: "नीच", rank: -4 };
  const c = compound(id, T.LORD_OF[s - 1], signs);
  return { key: `rel${c}`, name: RELATION[c], rank: c };
}
function combust(/** @type {string} */ id, /** @type {Signs} */ lons, /** @type {boolean} */ retro) {
  if (!T.COMBUST[id]) return false;
  const gap = Math.abs(((lons[id] - lons.su + 540) % 360) - 180);
  return gap < ((retro && T.COMBUST_RETRO[id]) || T.COMBUST[id]);
}

/* ------------------------------------------------------------------ ashtakavarga */
/** { by: { su: [12 signs], … }, total: [12 signs] } */
function ashtakavarga(/** @type {Signs} */ signs, /** @type {number} */ lagna) {
  /** @type {Record<string, number[]>} */ const by = {};
  const total = Array(12).fill(0);
  for (const id of T.SEVEN) {
    by[id] = Array(12).fill(0);
    for (const [from, houses] of Object.entries(T.BINDU[id])) {
      const base = from === "as" ? lagna : signs[from];
      for (const h of houses) by[id][wrap(base - 1 + h - 1)] += 1;
    }
    by[id].forEach((n, i) => (total[i] += n));
  }
  return { by, total };
}

/* ------------------------------------------------------------------ shadbala, in rupas (60 virupas) */
// B. V. Raman's working (Graha and Bhava Balas): the Sun and the Moon have no motional strength, and the Sun needs 5 rupas.
// test/jyotish.test.js holds this to his printed example of 16 October 1918, part by part.
/** @type {Record<string, number>} */ const NEED = { su: 5, mo: 6, ma: 5, me: 7, ju: 6.5, ve: 5.5, sa: 5 };
/** @type {Record<string, number>} */ const NAISARGIKA = { su: 60, mo: 51.43, ve: 42.86, ju: 34.29, me: 25.71, ma: 17.14, sa: 8.57 };
const RAD = Math.PI / 180;
const arc = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(((a - b + 540) % 360) - 180);
/** The strength of a glance at an angle (degrees from the one who looks), Parashara's curve, with the special glances. */
function glance(/** @type {string} */ id, /** @type {number} */ angle) {
  const a = norm(angle);
  let v = 0;
  if (a >= 30 && a < 60) v = (a - 30) / 2;
  else if (a >= 60 && a < 90) v = a - 60 + 15;
  else if (a >= 90 && a < 120) v = (120 - a) / 2 + 30;
  else if (a >= 120 && a < 150) v = 150 - a;
  else if (a >= 150 && a < 180) v = (a - 150) * 2;
  else if (a >= 180 && a < 300) v = (300 - a) / 2;
  if (id === "sa" && ((a >= 60 && a < 90) || (a >= 270 && a < 300))) v += 45;
  if (id === "ju" && ((a >= 120 && a < 150) || (a >= 240 && a < 270))) v += 30;
  if (id === "ma" && ((a >= 90 && a < 120) || (a >= 210 && a < 240))) v += 15;
  return Math.min(60, v);
}
/** Mean longitudes (tropical, degrees) for the motional strength. T in Julian centuries. */
/** @type {Record<string, number[]>} */ const MEAN = { su: [280.46646, 36000.76983], ma: [355.45332, 19140.30268], me: [252.25084, 149472.67411], ju: [34.40438, 3034.74612], ve: [181.97973, 58517.81539], sa: [49.94432, 1222.49362] };

/**
 * @param x - { lons, retro, signs, lagnaLon, mc, day: is it day, dayPart / nightPart 0 … 1 of it gone, noonGap (hours from midday,
 *          0 … 12), vara, hora, year, month: the lords of the time, T, ayan }
 */
function shadbala(/** @type {Shape} */ x) {
  /** @type {Record<string, Out>} */ const out = {};
  const elong = arc(x.lons.mo, x.lons.su);
  // the waxing Moon helps, the waning one does not; Mercury takes the nature of those he sits with
  /** @type {Record<string, boolean>} */ const benefic = { ju: true, ve: true, mo: norm(x.lons.mo - x.lons.su) < 180 };
  const beside = (/** @type {string} */ id) => x.signs[id] === x.signs.me;
  benefic.me = !["su", "ma", "sa"].some(beside) || ["ju", "ve"].some(beside);
  const vsign = (/** @type {string} */ id, /** @type {number} */ n) => vargaSign(n, x.lons[id]);
  /** @type {Record<string, number>} */ const ayana = {};
  for (const id of T.SEVEN) {
    const north = ["su", "ma", "ju", "ve"].includes(id);
    // the classical declination: from the longitude alone, a graha's own latitude left out
    const kranti = (Math.asin(Math.sin(23.45 * RAD) * Math.sin((x.lons[id] + x.ayan) * RAD)) / RAD);
    const dec = id === "me" ? Math.abs(kranti) : north ? kranti : -kranti;
    ayana[id] = Math.max(0, Math.min(60, ((23.45 + dec) / 46.9) * 60)) * (id === "su" ? 2 : 1);
  }
  for (const id of T.SEVEN) {
    const lon = x.lons[id];
    const deep = (T.EXALT[id][0] - 1) * 30 + T.EXALT[id][1];
    const uchcha = (180 - arc(lon, deep)) / 3;
    let sapta = 0;
    for (const n of [1, 2, 3, 7, 9, 12, 30]) {
      const s = vsign(id, n);
      const lord = T.LORD_OF[s - 1];
      if (n === 1 && T.MOOLA[id][0] === s && degOf(lon) >= T.MOOLA[id][1] && degOf(lon) < T.MOOLA[id][2]) sapta += 45;
      else if (lord === id) sapta += 30;
      else sapta += /** @type {Record<string, number>} */ ({ 2: 22.5, 1: 15, 0: 7.5, "-1": 3.75, "-2": 1.875 })[compound(id, lord, x.signs)];
    }
    const wantEven = id === "mo" || id === "ve";
    const oja = [x.signs[id], vsign(id, 9)].reduce((a, s) => a + ((s % 2 === 0) === wantEven ? 15 : 0), 0);
    const h = houseFrom(x.signs[id], signOf(x.lagnaLon));
    const kendra = h % 3 === 1 ? 60 : h % 3 === 2 ? 30 : 15;
    const decan = Math.floor(degOf(lon) / 10);
    const drek = (["su", "ju", "ma"].includes(id) && decan === 0) || (["me", "sa"].includes(id) && decan === 1) || (["mo", "ve"].includes(id) && decan === 2) ? 15 : 0;
    const sthana = uchcha + sapta + oja + kendra + drek;

    const weak = /** @type {Record<string, number>} */ ({ su: x.mc + 180, ma: x.mc + 180, mo: x.mc, ve: x.mc, me: x.lagnaLon + 180, ju: x.lagnaLon + 180, sa: x.lagnaLon })[id];
    const dig = arc(lon, weak) / 3;

    const noon = (12 - x.noonGap) * 5; // 60 at midday
    const nato = id === "me" ? 60 : ["su", "ju", "ve"].includes(id) ? noon : 60 - noon;
    const paksha = (benefic[id] ? elong / 3 : 60 - elong / 3) * (id === "mo" ? 2 : 1);
    const third = Math.min(2, Math.floor((x.day ? x.dayPart : x.nightPart) * 3));
    const tri = id === "ju" || (x.day ? ["me", "su", "sa"] : ["mo", "ve", "ma"])[third] === id ? 60 : 0;
    const lords = (x.year === id ? 15 : 0) + (x.month === id ? 30 : 0) + (x.vara === id ? 45 : 0) + (x.hora === id ? 60 : 0);
    const kaala = nato + paksha + tri + lords + ayana[id];

    let cheshta;
    if (id === "su" || id === "mo") cheshta = 0;
    else {
      const mean = (/** @type {string} */ k) => norm(MEAN[k][0] + MEAN[k][1] * x.T - x.ayan);
      const inner = id === "me" || id === "ve";
      const own = inner ? mean("su") : mean(id);
      const apex = inner ? mean(id) : mean("su");
      const mid = own + (((lon - own + 540) % 360) - 180) / 2;
      cheshta = arc(apex, mid) / 3;
    }
    let drik = 0;
    for (const o of T.SEVEN) if (o !== id) drik += (benefic[o] ? 1 : -1) * glance(o, lon - x.lons[o]);
    drik /= 4;
    const total = sthana + dig + kaala + cheshta + NAISARGIKA[id] + drik;
    out[id] = { sthana, dig, kaala, cheshta, naisargika: NAISARGIKA[id], drik, rupa: total / 60, need: NEED[id], ratio: total / 60 / NEED[id] };
  }
  return out;
}

module.exports = { signOf, degOf, houseFrom, vargaSign, VARGAS, compound, dignity, combust, ashtakavarga, shadbala, glance, arc, NEED };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {NonNullable<ReturnType<typeof dignity>>} DignityOut */
/** @typedef {NonNullable<ReturnType<typeof ashtakavarga>>} AshtakavargaOut */
/** @typedef {NonNullable<ReturnType<typeof shadbala>>} ShadbalaOut */
/** @typedef {Record<string, number>} Signs */
/** @typedef {{ lons: Signs, signs: Signs, lagnaLon: number, mc: number, day: boolean, dayPart: number, nightPart: number, noonGap: number, vara: string, hora: string, year: string, month: string, T: number, ayan: number }} Shape */
/** @typedef {{ sthana: number, dig: number, kaala: number, cheshta: number, naisargika: number, drik: number, rupa: number, need: number, ratio: number }} Out */
