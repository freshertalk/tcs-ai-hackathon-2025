"use strict";
// Vimshottari on the server: the same arithmetic as the page's (src/admin/kundali/jyotish.js), so that the dates a reading
// speaks of are the dates the page shows. test/jyotish.test.js holds the two to each other.
const { DASHA_ORDER, DASHA_YEARS, NAKSHATRAS } = require("./tables");

const toN = (/** @type {number[]} */ [y, m, d]) => y * 360 + (m - 1) * 30 + (Math.min(30, Math.max(1, d)) - 1);
const fromN = (/** @type {number} */ n) => [Math.floor(n / 360), Math.floor((((n % 360) + 360) % 360) / 30) + 1, (((n % 30) + 30) % 30) + 1];
const plus = (/** @type {number[]} */ ymd, /** @type {number} */ days) => fromN(toN(ymd) + Math.ceil(days - 1e-9));
const fromLord = (/** @type {string} */ lord) => {
  const i = DASHA_ORDER.indexOf(lord);
  return [...DASHA_ORDER.slice(i), ...DASHA_ORDER.slice(0, i)];
};
function realDate(/** @type {number[]} */ [y, m, d]) {
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d <= last) return [y, m, d];
  return m === 12 ? [y + 1, 1, d - last] : [y, m + 1, d - last];
}
const stamp = (/** @type {number[]} */ ymd) => {
  const [y, m, d] = realDate(ymd);
  return Date.UTC(y, m - 1, d);
};

/** The dasha's starting point from the Moon's longitude: { system, first, balance: [years, months, days], birth }. */
function startOf(/** @type {number} */ moonLon, /** @type {number[]} */ birth) {
  const span = 360 / NAKSHATRAS.length;
  const n = Math.floor(moonLon / span);
  const first = DASHA_ORDER[n % 9];
  const left = Math.round((1 - (moonLon - n * span) / span) * DASHA_YEARS[first] * 360);
  return { system: "विंशोत्तरी", first, balance: [Math.floor(left / 360), Math.floor((left % 360) / 30), left % 30], birth };
}
function mahadashas(/** @type {Dasha} */ dasha) {
  const [by, bm, bd] = dasha.balance;
  let start = fromN(toN(dasha.birth) - Math.max(0, DASHA_YEARS[dasha.first] * 360 - (by * 360 + bm * 30 + bd)));
  return fromLord(dasha.first).map((lord, i) => {
    const to = plus(start, DASHA_YEARS[lord] * 360);
    const row = { lord, from: i === 0 ? dasha.birth.slice() : start, to, start, years: DASHA_YEARS[lord] };
    start = to;
    return row;
  });
}
function parts(/** @type {string} */ lord, /** @type {number[]} */ start, /** @type {number} */ days) {
  let run = 0;
  let from = start;
  return fromLord(lord).map((sub) => {
    run += (days * DASHA_YEARS[sub]) / 120;
    const to = plus(start, run);
    const row = { lord: sub, from, to, days: (days * DASHA_YEARS[sub]) / 120 };
    from = to;
    return row;
  });
}
const antardashas = (/** @type {Mahadasha | null} */ md) => (md ? parts(md.lord, md.start, md.years * 360) : []);
const pratyantars = (/** @type {Ad | null} */ ad) => (ad ? parts(ad.lord, ad.from, /** @type {number} */ (ad.days)) : []);
const holds = (/** @type {{ from: number[], to: number[] }} */ row, /** @type {number} */ at) => at >= stamp(row.from) && at < stamp(row.to);
/** What runs on a day ([y, m, d]): { list, maha, antars, antar, praty }. */
function runningOn(/** @type {Dasha} */ dasha, /** @type {number[]} */ day) {
  const at = stamp(day);
  const list = mahadashas(dasha);
  const maha = list.find((r) => holds(r, at)) || null;
  const antars = antardashas(maha);
  const antar = antars.find((r) => holds(r, at)) || null;
  const praty = pratyantars(antar).find((r) => holds(r, at)) || null;
  return { list, maha, antars, antar, praty };
}

module.exports = { startOf, mahadashas, antardashas, pratyantars, runningOn, realDate, stamp };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {NonNullable<ReturnType<typeof runningOn>>} RunningOnOut */
/** @typedef {{ system: string, first: string, balance: number[], birth: number[], detail?: Detail }} Dasha */
/** @typedef {{ me: string | { md: string[], ad: Detail }, ke: string | { md: string[], ad: Detail }, ve: string | { md: string[], ad: Detail }, su: string | { md: string[], ad: Detail }, mo: string | { md: string[], ad: Detail }, ma: string | { md: string[], ad: Detail }, ra: string | { md: string[], ad: Detail }, ju: string | { md: string[], ad: Detail }, sa: string | { md: string[], ad: Detail } }} Detail */
/** @typedef {NonNullable<ReturnType<typeof mahadashas>>[number]} Mahadasha */
/** @typedef {{ lord: string, from: number[], to: number[], days?: number, start?: number[], years?: number }} Ad */
/** @typedef {NonNullable<ReturnType<typeof parts>>[number]} Part */
/** @typedef {NonNullable<ReturnType<typeof antardashas>>[number]} Antardasha */
