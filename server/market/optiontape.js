"use strict";
// The option tape (4 December 2026): what the option recorder keeps, minute by minute, so the options market can at last be
// TESTED on the bench instead of only read live. Pure: no network, no clock, no records.
//
//   PLAN     for each underlying: its nearest live expiry, its near-month future, and the strikes around the price
//            (ATM ± 12 for NIFTY and BANK NIFTY, ATM ± 5 for stocks); re-centred when the price moves 3 strikes away
//   KEEP     per reading: spot, future price and OI, and for every strike [last, OI, volume] of the call and of the put,
//            plus the chain's own summary from market/options.js (PCR, PCR by volume, max pain, ATM IV, skew, the ATM
//            straddle, the put and call walls, the options bias score) — the same arithmetic the Desk shows live
//   PACK     one record per session, gzip + base64, for the store's cold shelf (as the market tape)
//   DAYS     each session's closing summary per underlying, for the IV percentile (where today's ATM IV ranks among the
//            past year's closes) and later for the daily forecasts

const zlib = require("zlib");
const { buildOptionChain } = require("./options");

const VERSION = 1;
/** @type {Record<string, string>} */ const INDEX_SPOT = { NIFTY: "NIFTY 50", BANKNIFTY: "NIFTY BANK" };
const { num, r2 } = require("../figures");

/**
 * The contracts to read for one underlying. @param list the NFO contract list ({ n, y, e, k, s, l })
 * Returns { name, spot, exp, fut, lot, strikes, ce:{k:s}, pe:{k:s} } or null
 */
function planOne(/** @type {ListRow[]} */ list, /** @type {string} */ name, /** @type {number} */ spot, /** @type {string} */ today, /** @type {{ strikes?: number, closedToday?: boolean }} */ { strikes = 5, closedToday = false } = {}) {
  if (!num(spot) || spot <= 0) return null;
  const mine = list.filter((x) => x.n === name);
  const opts = mine.filter((x) => (x.y === "CE" || x.y === "PE") && (x.e > today || (x.e === today && !closedToday)));
  if (!opts.length) return null;
  const exp = opts.reduce((a, x) => (x.e < a ? x.e : a), "9999-12-31");
  const ofExp = opts.filter((x) => x.e === exp);
  const ks = [...new Set(ofExp.map((x) => x.k))].sort((a, z) => a - z);
  const ai = ks.reduce((b, k, i) => (Math.abs(k - spot) < Math.abs(ks[b] - spot) ? i : b), 0);
  const pick = ks.slice(Math.max(0, ai - strikes), ai + strikes + 1);
  /** @type {Record<string, string>} */ const ce = {};
  /** @type {Record<string, string>} */ const pe = {};
  for (const x of ofExp) {
    if (!pick.includes(x.k)) continue;
    if (x.y === "CE") ce[x.k] = x.s;
    else pe[x.k] = x.s;
  }
  const futs = mine.filter((x) => x.y === "FUT" && x.e >= today).sort((a, z) => (a.e < z.e ? -1 : 1));
  const fut = futs.find((x) => x.e === exp) || futs[0] || null;
  return { name, spot: INDEX_SPOT[name] || name, exp, fut: fut ? fut.s : null, futExp: fut ? fut.e : null, lot: (ofExp[0] && ofExp[0].l) || 1, strikes: pick, ce, pe, centre: ks[ai] };
}

/** Has the price moved 3 or more strikes away from where the plan was centred? */
function offCentre(/** @type {Plan} */ plan, /** @type {number} */ spot) {
  if (!plan || !num(spot) || plan.strikes.length < 2) return true;
  const step = (plan.strikes[plan.strikes.length - 1] - plan.strikes[0]) / (plan.strikes.length - 1);
  return Math.abs(spot - plan.centre) >= 3 * step;
}

/** The quote keys a plan needs (without the spot). */
function keysOf(/** @type {Plan} */ plan) {
  /** @type {string[]} */ const out = [];
  for (const k of plan.strikes) {
    if (plan.ce[k]) out.push(`NFO:${plan.ce[k]}`);
    if (plan.pe[k]) out.push(`NFO:${plan.pe[k]}`);
  }
  if (plan.fut) out.push(`NFO:${plan.fut}`);
  return out;
}

/** One reading of one chain from raw quotes: the compact row and the summary. */
function reading(/** @type {Plan} */ plan, /** @type {number} */ spotLast, /** @type {QuotesOut} */ raw, /** @type {number} */ now) {
  const leg = (/** @type {string} */ s) => {
    const q = s ? /** @type {Record<string, FnoQuote>} */ (raw)[`NFO:${s}`] : null;
    return q ? [num(q.last) ? q.last : null, num(q.oi) ? q.oi : null, num(q.volume) ? q.volume : null] : null;
  };
  const ce = plan.strikes.map((k) => leg(plan.ce[k]));
  const pe = plan.strikes.map((k) => leg(plan.pe[k]));
  const fq = plan.fut ? /** @type {Record<string, FnoQuote>} */ (raw)[`NFO:${plan.fut}`] : null;
  const rows = plan.strikes.map((k, j) => ({
    strike: k,
    ce: ce[j] ? { last: ce[j][0], oi: ce[j][1], volume: ce[j][2], prevClose: null, prevOi: null } : null,
    pe: pe[j] ? { last: pe[j][0], oi: pe[j][1], volume: pe[j][2], prevClose: null, prevOi: null } : null,
  }));
  let sum = null;
  try {
    const c = buildOptionChain({ spot: spotLast, future: fq && fq.last > 0 ? { last: fq.last, prevClose: fq.prevClose, oi: fq.oi, prevOi: null, expiry: plan.futExp || undefined } : null, expiry: plan.exp, now, lot: plan.lot, rows });
    if (c && c.available) {
      sum = {
        pcr: c.pcr,
        pcrVol: c.pcrVol,
        maxPain: c.maxPain,
        atmIv: c.atmIv,
        skew: c.skew,
        straddle: c.straddle,
        support: c.support ? c.support.strike : null,
        resistance: c.resistance ? c.resistance.strike : null,
        score: c.bias ? c.bias.score : null,
        dte: c.daysToExpiry,
      };
    }
  } catch (_) {
    sum = null;
  }
  const answered = ce.filter(Boolean).length + pe.filter(Boolean).length;
  return { sp: r2(spotLast), fu: fq && num(fq.last) ? fq.last : null, foi: fq && num(fq.oi) ? fq.oi : null, ce, pe, sum, answered };
}

/** A new session record. */
const emptyDay = (/** @type {string} */ date) => ({ version: VERSION, date, taken: 0, first: /** @type {string | null} */ (null), last: /** @type {string | null} */ (null), chains: /** @type {Record<string, ChainDay>} */ ({}) });

/** Put one reading into the session: chains[name] holds its plan once per expiry and strike set, and rows by minute slot. */
function put(/** @type {EmptyDayOut | UnpackOut} */ day, /** @type {Plan} */ plan, /** @type {number} */ slot, /** @type {ReadingOut} */ r, /** @type {string} */ atIso) {
  if (!r || !r.answered) return false;
  const key = `${plan.name}|${plan.exp}|${plan.strikes.join(",")}`;
  let c = day.chains[plan.name];
  if (!c) c = day.chains[plan.name] = { sets: [], rows: [] };
  let set = c.sets.findIndex((/** @type {Shape} */ x) => x.key === key);
  if (set < 0) {
    c.sets.push({ key, exp: plan.exp, fut: plan.fut, lot: plan.lot, strikes: plan.strikes });
    set = c.sets.length - 1;
  }
  c.rows.push({ slot, set, sp: r.sp, fu: r.fu, foi: r.foi, ce: r.ce, pe: r.pe, sum: r.sum });
  day.taken += 1;
  if (!day.first) day.first = atIso;
  day.last = atIso;
  return true;
}

function pack(/** @type {EmptyDayOut | UnpackOut} */ day) {
  return { version: VERSION, date: day.date, taken: day.taken, first: day.first, last: day.last, chains: Object.keys(day.chains).length, z: zlib.gzipSync(Buffer.from(JSON.stringify(day))).toString("base64") };
}
/** The same record, compressed off the main thread (the five-minute save must not pause the server). */
function packAsync(/** @type {EmptyDayOut | UnpackOut} */ day) {
  const body = Buffer.from(JSON.stringify(day));
  return new Promise((resolve, reject) =>
    zlib.gzip(body, (err, out) => (err ? reject(err) : resolve({ version: VERSION, date: day.date, taken: day.taken, first: day.first, last: day.last, chains: Object.keys(day.chains).length, z: out.toString("base64") })))
  );
}
function unpack(/** @type {Rec | null} */ rec) {
  if (!rec || !rec.z) return null;
  return JSON.parse(zlib.gunzipSync(Buffer.from(rec.z, "base64")).toString("utf8"));
}

const CLOCK = (/** @type {number} */ slot) => {
  const m = 9 * 60 + 15 + slot;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
const CSV_HEAD = "date,time,underlying,expiry,days_to_expiry,spot,future,future_oi,pcr,pcr_volume,max_pain,atm_iv,skew,straddle,put_wall,call_wall,options_score";
/** The session's summaries as a spreadsheet (the per-strike prices and OI stay in the database). */
function csv(/** @type {EmptyDayOut} */ day) {
  const lines = [CSV_HEAD];
  for (const name of Object.keys(day.chains).sort()) {
    const c = day.chains[name];
    for (const r of c.rows) {
      /** @type {Partial<NonNullable<typeof r.sum>>} */ const s = r.sum || {};
      const set = c.sets[r.set] || {};
      lines.push([day.date, CLOCK(r.slot), name, set.exp, s.dte, r.sp, r.fu, r.foi, s.pcr, s.pcrVol, s.maxPain, s.atmIv, s.skew, s.straddle, s.support, s.resistance, s.score].map((v) => (v === null || v === undefined ? "" : v)).join(","));
    }
  }
  return `${lines.join("\n")}\n`;
}

/** The session's closing summary per underlying: the last reading that has a summary. */
function closeOf(/** @type {EmptyDayOut | UnpackOut} */ day) {
  /** @type {Record<string, Close>} */ const out = {};
  for (const [name, c] of Object.entries(day.chains)) {
    for (let j = c.rows.length - 1; j >= 0; j -= 1) {
      const r = c.rows[j];
      if (r.sum && num(r.sum.atmIv)) {
        out[name] = { date: day.date, spot: r.sp, atmIv: r.sum.atmIv, pcr: r.sum.pcr, maxPain: r.sum.maxPain, straddle: r.sum.straddle, skew: r.sum.skew, foi: r.foi };
        break;
      }
    }
  }
  return out;
}

/** Where `iv` ranks among the earlier closes (0–100), or null with fewer than 20 of them. */
function ivPercentile(/** @type {Close[]} */ closes, /** @type {number | null} */ iv, /** @type {string} */ beforeDate = "9999-12-31") {
  const past = (closes || []).filter((c) => c.date < beforeDate && num(c.atmIv)).slice(-252);
  if (past.length < 20 || !num(iv)) return null;
  return Math.round((past.filter((c) => c.atmIv < iv).length / past.length) * 1000) / 10;
}

module.exports = { VERSION, INDEX_SPOT, planOne, offCentre, keysOf, reading, emptyDay, put, pack, packAsync, unpack, csv, closeOf, ivPercentile, CSV_HEAD };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../optrecorder").QuotesOut} QuotesOut */
/** @typedef {{ n: string, y: string, e: string, k: number, s: string, l: number }} ListRow */
/** @typedef {{ name: string, spot: string, exp: string, fut: string, futExp?: string | null, lot: number, strikes: number[], ce: PlanOneCe, pe: PlanOnePe, centre: number, date: string }} Plan */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof planOne>>["ce"]>} PlanOneCe */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof planOne>>["pe"]>} PlanOnePe */
/** @typedef {NonNullable<ReturnType<typeof emptyDay>> & { slots?: number[], missed?: number, failed?: number }} EmptyDayOut */
/** @typedef {NonNullable<ReturnType<typeof unpack>>} UnpackOut */
/** @typedef {NonNullable<ReturnType<typeof reading>>} ReadingOut */
/** @typedef {{ key: string, exp: string, fut: string, lot: number, strikes: number[] }} Shape */
/** @typedef {{ version: number, date: string, taken: number, first: string, last: string, chains: number, z: string }} Rec */
/** @typedef {{ date: string, spot: number, atmIv: number, pcr: number, maxPain: number, straddle: number, skew: number, foi: number }} Close */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof reading>>["sum"]>} ReadingSum */
/** @typedef {{ last: number, oi: number, volume: number, prevClose: number }} FnoQuote */
/** @typedef {{ sets: Shape[], rows: ChainRow[] }} ChainDay */
/** @typedef {{ slot: number, set: number, sp: number | null, fu: number | null, foi: number | null, ce: any[], pe: any[], sum: any }} ChainRow */
