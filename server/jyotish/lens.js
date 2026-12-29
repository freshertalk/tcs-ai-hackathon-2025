"use strict";
// A chart read as a Jyotishi reads it: who owns which house, who sits and looks where, how strong each graha and house stands.
// Everything here is counted from the chart as it is kept (a calculated one or an imported one), so the built-in reading
// (phal.js), the explanations (explain.js) and the debt page (rin.js) all speak from the same figures.
const T = require("./tables");
const D = require("./dasha");
const { KENDRA, TRIKONA, DUSTHANA } = require("./gyan");

const P = T.PLANETS;
const RANK = { exalted: 5, moola: 4, own: 3, rel2: 2, rel1: 1, rel0: 0, "rel-1": -1, "rel-2": -2, debilitated: -4, node: 0 };
const BENEFIC = ["ju", "ve", "me", "mo"];
const cap = (v) => Math.max(0, Math.min(1, v));
const houseFrom = (sign, from) => ((((sign - from) % 12) + 12) % 12) + 1;
const ord = (n) => T.ORDINALS[n - 1];
const sign = (n) => T.SIGNS[n - 1];

/** A dignity for a chart that came without one (an imported chart): by sign alone. */
function dignityBySign(id, s) {
  if (!T.EXALT[id]) return "node";
  if (T.EXALT[id][0] === s) return "exalted";
  if (T.OWN[id].includes(s)) return "own";
  if (houseFrom(s, T.EXALT[id][0]) === 7) return "debilitated";
  const n = T.NATURAL[id][T.LORD_OF[s - 1]];
  return n === undefined ? "rel0" : `rel${n}`;
}

/** @param chart a Kundali as kept; @param today [y, m, d] */
function lens(chart, today) {
  const known = !(chart.birth && chart.birth.timeKnown === false);
  const lagna = chart.lagna.sign;
  const by = {};
  for (const p of chart.planets || []) {
    if (!P[p.id] || !Number.isInteger(p.sign)) continue;
    const house = Number.isInteger(p.house) ? p.house : houseFrom(p.sign, lagna);
    const dignity = RANK[p.dignity] !== undefined ? p.dignity : dignityBySign(p.id, p.sign);
    by[p.id] = { ...p, house, dignity, aspects: Array.isArray(p.aspects) ? p.aspects : T.ASPECTS[p.id].map((a) => ((house - 1 + a - 1) % 12) + 1) };
  }
  const ids = T.NINE.filter((id) => by[id]);
  const signOf = (h) => ((lagna - 1 + h - 1) % 12) + 1;
  const lordOf = (h) => T.LORD_OF[signOf(h) - 1];
  const owns = (id) => [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].filter((h) => lordOf(h) === id);
  const rank = (id) => RANK[by[id].dignity];
  const shad = chart.shadbala ? Object.fromEntries(chart.shadbala.rows.map((r) => [r.id, r])) : null;
  const ratio = (id) => (shad && shad[id] ? shad[id].ratio : null);
  const disp = (id) => T.LORD_OF[by[id].sign - 1]; // the lord of the sign a graha sits in
  /** 0 … 1: how able a graha is to give its results (strength, dignity, not combust). A node gives as its sign's lord does. */
  const force = (id) => {
    if (!by[id]) return 0.5;
    if (!T.SEVEN.includes(id)) return by[disp(id)] ? 0.15 + 0.8 * force(disp(id)) : 0.5;
    const r = ratio(id);
    return cap(cap(((r === null ? 1 : r) - 0.6) / 0.9) * 0.6 + cap((rank(id) + 4) / 9) * 0.4 - (by[id].combust ? 0.12 : 0));
  };
  const inHouse = (h) => ids.filter((id) => by[id].house === h);
  const seers = (h) => ids.filter((id) => by[id].house !== h && by[id].aspects.includes(h));
  const av = chart.ashtakavarga && Array.isArray(chart.ashtakavarga.total) ? chart.ashtakavarga : null;
  const sav = (h) => (av ? av.total[signOf(h) - 1] : null);
  const natBenefic = (id) => BENEFIC.includes(id);
  const yogakarak = T.SEVEN.find((id) => owns(id).some((h) => [4, 7, 10].includes(h)) && owns(id).some((h) => [5, 9].includes(h))) || "";
  /** For this ascendant: 1 a giver (a trine's lord), -1 a lord of 6, 8 or 12 alone, else 0. */
  const func = (id) => {
    const o = T.SEVEN.includes(id) ? owns(id) : [];
    if (o.some((h) => TRIKONA.includes(h))) return 1;
    if (o.length && o.every((h) => DUSTHANA.includes(h) || h === 3 || h === 11) && o.some((h) => DUSTHANA.includes(h))) return -1;
    return 0;
  };
  /** How a house stands, 0 … 100, and why: its points, its lord's strength and seat, who sits in it and who looks at it. */
  const houseScore = (h) => {
    const l = lordOf(h);
    const n = sav(h);
    const bindu = n === null ? 0.5 : cap((n - 18) / 20);
    const seat = [1, 4, 5, 7, 9, 10].includes(by[l].house) ? 1 : [2, 3, 11].includes(by[l].house) ? 0.65 : 0.2;
    const here = inHouse(h);
    const look = seers(h);
    const upachaya = [3, 6, 11].includes(h);
    let occ = 0;
    for (const id of here) occ += natBenefic(id) ? (DUSTHANA.includes(h) ? 0 : 0.07) : upachaya ? 0.06 : id === l ? 0.05 : -0.07;
    let asp = 0;
    for (const id of look) asp += id === l ? 0.08 : natBenefic(id) ? 0.05 : -0.04;
    const v = cap(bindu * 0.3 + force(l) * 0.4 + seat * 0.3 + Math.max(-0.2, Math.min(0.2, occ)) + Math.max(-0.15, Math.min(0.15, asp)));
    return { score: Math.round(v * 100), level: v >= 0.66 ? 3 : v >= 0.5 ? 2 : v >= 0.36 ? 1 : 0, lord: l, here, look, sav: n };
  };
  /** The place of `b` counted from `a` (1 … 12). */
  const dist = (a, b) => houseFrom(by[b].sign, by[a].sign);
  /**
   * What a graha's period is worth, by the classical weighing: the houses it owns, where it sits, its dignity and strength.
   * Above 2.5 a giving period, below 0 one of effort and care.
   */
  const dashaScore = (id) => {
    if (!by[id]) return 0;
    const lordly = T.SEVEN.includes(id) ? id : disp(id);
    const o = by[lordly] ? owns(lordly) : [];
    let s = 0;
    for (const h of o) s += (TRIKONA.includes(h) ? 2 : KENDRA.includes(h) ? 1 : h === 2 || h === 11 ? 1 : h === 3 ? 0 : -1.4) * (lordly === id ? 1 : 0.6);
    if (o.includes(1)) s += 1; // the ascendant's lord is on the native's side whatever else it owns
    if (id === yogakarak) s += 2;
    const h = by[id].house;
    const malefic = !natBenefic(id);
    s += KENDRA.includes(h) || TRIKONA.includes(h) ? 1.5 : h === 2 ? 0.8 : h === 11 ? 1.4 : h === 3 ? (malefic ? 1 : 0.2) : h === 6 ? (malefic ? 0.8 : -1.2) : -1.5;
    s += (rank(id) / 2) * (T.SEVEN.includes(id) ? 1 : 0);
    if (by[id].combust) s -= 1;
    const r = ratio(id);
    if (r !== null) s += (r - 1) * 2;
    if (!T.SEVEN.includes(id) && by[disp(id)]) s += (force(disp(id)) - 0.5) * 3;
    return Math.round(s * 10) / 10;
  };
  const run = chart.dasha ? D.runningOn(chart.dasha, today) : { list: [], maha: null, antars: [], antar: null, praty: null };
  const birth = chart.birth && chart.birth.ymd;
  const age = birth ? Math.max(0, today[0] - birth[0] - (today[1] * 100 + today[2] < birth[1] * 100 + birth[2] ? 1 : 0)) : null;
  // the strongest and the weakest of the seven, by the measure the page's own tile uses: shadbala against what each needs
  const order = T.SEVEN.filter((id) => by[id]).sort((p, q) => (shad ? ratio(q) - ratio(p) : force(q) - force(p)));
  const [strongest, weakest] = [order[0], order[order.length - 1]];
  return { chart, today, known, lagna, by, ids, signOf, lordOf, owns, rank, ratio, disp, force, inHouse, seers, sav, natBenefic, func, yogakarak, houseScore, dist, dashaScore, run, age, shad, strongest, weakest };
}

/* ------------------------------------------------------------------ words shared by the engines */
const SHORT = ["स्वयं और स्वास्थ्य", "धन और परिवार", "पराक्रम और भाई-बहन", "घर, माता और संपत्ति", "बुद्धि और संतान", "ऋण, रोग और प्रतिस्पर्धा", "विवाह और साझेदारी", "अचानक परिवर्तन और शोध", "भाग्य और धर्म", "कर्म और पद", "आय और लाभ", "खर्च और विदेश"];
const joinAnd = (list) => (list.length <= 1 ? list.join("") : `${list.slice(0, -1).join(", ")} और ${list[list.length - 1]}`);
/** "शनि (लग्न और द्वादश भाव का स्वामी) एकादश भाव में, धनु में, शत्रु राशि, अस्त" */
function standing(L, id, { own = true } = {}) {
  const p = L.by[id];
  const o = own && T.SEVEN.includes(id) ? L.owns(id) : [];
  const flags = [p.state, p.combust ? "अस्त" : "", p.retro && id !== "ra" && id !== "ke" ? "वक्री" : ""].filter(Boolean).join(", ");
  return `${P[id]}${o.length ? ` (${joinAnd(o.map(ord))} भाव का स्वामी)` : ""} ${ord(p.house)} भाव में, ${sign(p.sign)} राशि में (${flags})`;
}
/** How strong, in a clause. */
function strength(L, id) {
  const r = L.ratio(id);
  const f = L.force(id);
  const word = f >= 0.66 ? "बली" : f >= 0.45 ? "मध्यम बल का" : "निर्बल";
  return r === null ? word : `${word} (षड्बल आवश्यकता का ${r} गुना)`;
}
const dateWords = (ymd) => {
  const [y, m, d] = D.realDate(ymd);
  return `${d} ${T.GREGORIAN[m - 1]} ${y}`;
};
const monthYear = (ymd) => {
  const [y, m] = D.realDate(ymd);
  return `${T.GREGORIAN[m - 1]} ${y}`;
};

module.exports = { lens, standing, strength, joinAnd, dateWords, monthYear, houseFrom, ord, sign, SHORT, P, RANK };
