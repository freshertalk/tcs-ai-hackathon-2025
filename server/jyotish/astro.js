"use strict";
// The astronomy under a Kundali (29 Dec 2026): where the sky stood at one moment over one place, by calculation.
//
//   POSITIONS   astronomy-engine (MIT, no network): the Sun, the Moon and the five planets as seen from the Earth's centre,
//               light-time and aberration included. Checked against the Swiss Ephemeris (test/jyotish.test.js).
//   ZODIAC      sidereal, by the Lahiri (Chitrapaksha) ayanamsa the Government of India's Rashtriya Panchang uses.
//   NODES       Rahu is the MEAN node, as the printed panchangs of north India have it; Ketu is opposite.
//   LAGNA       the degree of the ecliptic rising at the place, from the apparent sidereal time.
//   CLOCK       a birth time is a wall clock's: the zone's own history is applied (India ran an hour ahead in 1942-45).
//
// No AI model works any of this out: a language model asked for a planet's degree makes one up.

const A = require("astronomy-engine");

const RAD = Math.PI / 180;
const norm = (/** @type {number} */ x) => ((x % 360) + 360) % 360;
const DAY = 86400000;

/** Julian centuries (TT) since J2000. */
const centuries = (/** @type {AstroTime} */ time) => time.tt / 36525;

/** General precession in longitude since J2000, in degrees (IAU 2006). */
const precession = (/** @type {number} */ T) => (5028.796195 * T + 1.1054348 * T * T + 0.00007964 * T * T * T) / 3600;
const LAHIRI_T0 = (2435553.5 - 2451545) / 36525; // 21 March 1956, the day the Calendar Reform Committee fixed it on
const LAHIRI_AT_T0 = 23.250182778 - 0.004658035; // its value that day without nutation
/** The mean Lahiri ayanamsa (degrees). */
const ayanamsa = (/** @type {AstroTime} */ time) => LAHIRI_AT_T0 + precession(centuries(time)) - precession(LAHIRI_T0);

/** @type {Record<string, import("astronomy-engine").Body>} */ const BODIES = /** @type {Record<string, any>} */ ({ su: "Sun", mo: "Moon", ma: "Mars", me: "Mercury", ju: "Jupiter", ve: "Venus", sa: "Saturn" });
const IDS = ["su", "mo", "ma", "me", "ju", "ve", "sa", "ra", "ke"];

const timeOf = (/** @type {number} */ ms) => A.MakeTime(new Date(ms));

/** The Moon's mean ascending node, mean equinox of date (degrees). */
function meanNode(/** @type {number} */ T) {
  return norm(125.0445479 - 1934.1362891 * T + 0.0020754 * T * T + (T * T * T) / 467441 - (T * T * T * T) / 60616000);
}

/** One body's sidereal longitude at a moment (degrees, 0 = the start of Mesha). */
function longitude(/** @type {string} */ id, /** @type {AstroTime} */ time) {
  if (id === "ra") return norm(meanNode(centuries(time)) - ayanamsa(time));
  if (id === "ke") return norm(meanNode(centuries(time)) + 180 - ayanamsa(time));
  const v = A.GeoVector(BODIES[id], time, true);
  const e = A.Ecliptic(v); // the true ecliptic and equinox of date
  return norm(e.elon - A.e_tilt(time).dpsi / 3600 - ayanamsa(time));
}

/** Every graha at a moment: { id: { lon, speed (degrees a day), retro } }. */
function positions(/** @type {number} */ ms) {
  const t = timeOf(ms);
  const before = timeOf(ms - DAY / 8);
  const after = timeOf(ms + DAY / 8);
  /** @type {Record<string, { lon: number, speed: number, retro: boolean }>} */ const out = {};
  for (const id of IDS) {
    const lon = longitude(id, t);
    const speed = ((longitude(id, after) - longitude(id, before) + 540) % 360 - 180) * 4;
    out[id] = { lon, speed, retro: speed < 0 };
  }
  return out;
}

/** Declination (degrees) and the equation of the ascendant's pieces, for the strengths that need them. */
function declination(/** @type {string} */ id, /** @type {number} */ ms) {
  const t = timeOf(ms);
  const eq = A.RotateVector(A.Rotation_EQJ_EQD(t), A.GeoVector(BODIES[id], t, true));
  return A.EquatorFromVector(eq).dec;
}

/** The sidereal longitude rising in the east, and the one on the meridian. */
function angles(/** @type {number} */ ms, /** @type {number} */ lat, /** @type {number} */ lon) {
  const t = timeOf(ms);
  const tilt = A.e_tilt(t);
  const ramc = norm(A.SiderealTime(t) * 15 + lon) * RAD;
  const eps = tilt.tobl * RAD;
  const phi = Math.max(-89.9, Math.min(89.9, lat)) * RAD;
  const asc = Math.atan2(Math.cos(ramc), -(Math.sin(ramc) * Math.cos(eps) + Math.tan(phi) * Math.sin(eps))) / RAD;
  const mc = Math.atan2(Math.sin(ramc), Math.cos(ramc) * Math.cos(eps)) / RAD;
  const back = tilt.dpsi / 3600 + ayanamsa(t);
  return { asc: norm(asc - back), mc: norm(mc - back) };
}

/** Sunrise or sunset after a moment, at a place (ms), or null where the Sun does not rise that day. */
function sunEvent(/** @type {number} */ ms, /** @type {number} */ lat, /** @type {number} */ lon, /** @type {boolean} */ up = true) {
  const r = A.SearchRiseSet(BODIES.su, new A.Observer(lat, lon, 0), up ? 1 : -1, timeOf(ms), 1.2);
  return r ? r.date.getTime() : null;
}

/** The last new moon at or before a moment, and the one after it (ms). */
function newMoons(/** @type {number} */ ms) {
  const last = A.SearchMoonPhase(0, timeOf(ms), -31);
  const next = A.SearchMoonPhase(0, timeOf(ms + 60000), 31);
  return { last: last ? last.date.getTime() : null, next: next ? next.date.getTime() : null };
}

/**
 * When a slow graha (Saturn, Jupiter, Rahu) changes sign between two moments.
 * Returns [{ sign: 1 … 12, from, to }] — from and to in ms; the first begins at `from`, the last ends at `to`
 */
function signSpans(/** @type {string} */ id, /** @type {number} */ from, /** @type {number} */ to, /** @type {number} */ step = 8 * DAY) {
  const signAt = (/** @type {number} */ ms) => Math.floor(longitude(id, timeOf(ms)) / 30) + 1;
  /** @type {{ sign: number, from: number, to: number }[]} */ const out = [];
  let start = from;
  let sign = signAt(from);
  for (let t = from + step; ; t += step) {
    const at = Math.min(t, to);
    const s = signAt(at);
    if (s !== sign) {
      let lo = at - step;
      let hi = at;
      while (hi - lo > 60000) {
        const mid = (lo + hi) / 2;
        if (signAt(mid) === sign) lo = mid;
        else hi = mid;
      }
      out.push({ sign, from: start, to: hi });
      start = hi;
      sign = s;
    }
    if (at >= to) break;
  }
  out.push({ sign, from: start, to });
  return out;
}

/* ------------------------------------------------------------------ the clock */
/** @type {Map<string, Intl.DateTimeFormat>} */ const formats = new Map();
/** The zone's offset from UTC at a moment, in minutes. */
function offsetAt(/** @type {string} */ zone, /** @type {number} */ ms) {
  if (!formats.has(zone)) {
    formats.set(zone, new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", era: "short" }));
  }
  const p = Object.fromEntries(/** @type {Intl.DateTimeFormat} */ (formats.get(zone)).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const wall = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return Math.round((wall - Math.floor(ms / 1000) * 1000) / 1000) / 60;
}
function validZone(/** @type {string} */ zone) {
  try {
    return Boolean(zone) && Boolean(new Intl.DateTimeFormat("en-US", { timeZone: zone }));
  } catch (_) {
    return false;
  }
}
/** A wall clock's reading in a zone → { ms, offset (minutes) }. */
function utcOf(/** @type {{ year: number, month: number, day: number, hour: number, minute: number, second?: number }} */ { year, month, day, hour, minute, second = 0 }, /** @type {string} */ zone) {
  const wall = Date.UTC(year, month - 1, day, hour, minute, second);
  let ms = wall - offsetAt(zone, wall) * 60000;
  ms = wall - offsetAt(zone, ms) * 60000; // once more, for a birth beside a change of the clocks
  return { ms, offset: offsetAt(zone, ms) };
}

module.exports = { IDS, positions, longitude, declination, angles, sunEvent, newMoons, signSpans, ayanamsa, timeOf, offsetAt, validZone, utcOf, norm, DAY };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {NonNullable<ReturnType<typeof positions>>} PositionsOut */
/** @typedef {import("astronomy-engine").AstroTime} AstroTime */
