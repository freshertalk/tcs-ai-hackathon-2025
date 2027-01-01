"use strict";
// The price when a slow answer arrives (30 Dec 2026).
//
// WHY: a model can think for a minute, and a 5-minute chart does not wait. The plan was checked against the price it was asked
// at, so an entry the market had already run through was still shown as an entry. A trading answer that took more than twenty
// seconds now has the price read again when it lands: the answer says how far it moved, and an entry that is gone is taken out.
//
// One read-only quote. No model and no order.

const SLOW_MS = 20000;
const CHASED = 0.25; // beyond the entry by more than this share of the risk, an entry is being chased

/** @returns {x is number} */
const pos = (/** @type {unknown} */ x) => typeof x === "number" && Number.isFinite(x) && x > 0;
const { round2: r2 } = require("../figures");

/**
 * @param o - { symbol, askedAt (ms), last (the price the model was given) }
 * Null when the answer was quick or no newer price could be read.
 * @returns {Promise<{ last: number, movedPct: number, note: string } | null>}
 */
async function onArrival(/** @type {AiService} */ ai, /** @type {{ symbol?: string, askedAt: number, last?: number | null }} */ { symbol, askedAt, last }) {
  if (!symbol || !pos(last) || typeof ai.now !== "function" || !(ai.now() - askedAt > SLOW_MS) || !ai.market || typeof ai.market.quotes !== "function") return null;
  let now = null;
  try {
    const q = (await ai.market.quotes([symbol])).quotes[symbol];
    now = q ? q.last : null;
  } catch (_) {
    now = null; // the answer is shown as it is: its own price and time are on it
  }
  if (!pos(now)) return null;
  const movedPct = r2((now / last - 1) * 100) || 0;
  return { last: now, movedPct, note: movedPct ? `The price has moved ${movedPct > 0 ? "+" : "−"}${Math.abs(movedPct).toFixed(2)}% since it was asked (₹${last} then, ₹${now} now).` : "The price has not moved since it was asked." };
}

/** Why a plan is no longer there at the new price, or "". Pure. @param plan - { side, entry, stop } */
function gone(/** @type {Plan} */ plan, /** @type {number | null} */ was, /** @type {number | null} */ now) {
  if (!plan || !pos(plan.entry) || !pos(now) || (plan.side !== "long" && plan.side !== "short")) return "";
  const s = plan.side === "short" ? -1 : 1;
  if (pos(plan.stop) && (now - plan.stop) * s <= 0) return `the price is already beyond its stop of ${plan.stop}`;
  const room = CHASED * (pos(plan.stop) ? Math.abs(plan.entry - plan.stop) : plan.entry * 0.004);
  // a pullback entry the price has not come back to yet was already "beyond" when it was planned
  if ((now - plan.entry) * s > room && !((/** @type {number} */ (was) - plan.entry) * s > room)) return `the price has already passed its entry of ${plan.entry}`;
  return "";
}

/** The sentence shown in place of a plan that is gone. */
const goneNote = (/** @type {string} */ why) => `Its plan is not shown: ${why}.`;

module.exports = { onArrival, gone, goneNote, SLOW_MS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./service").AiService>} AiService */
/** @typedef {{ side?: string | null, entry?: number | null, stop?: number | null, targets?: number[], source?: string, n?: number, horizon?: string, action?: string, entryType?: string, target?: number | null, rationale?: string, invalidation?: string, riskPerShare?: number, riskPct?: number, rewardToRisk?: number }} Plan */
