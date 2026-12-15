// Before you act (15 Dec 2026, the owner: "Redesign Desk screen for best intraday uses purposes").
//
// The Desk already has two things for the next minutes: the LIVE CALL with its plan (entry, stop, targets — server/market,
// the desk verdict) and the combined FORECAST for about 5 and about 15 minutes (server/bestcast.js: price, likely range aimed
// at 70%, lean). A trader checks one against the other before pressing a button; this does that reading for them:
//
//   agree    does the call's side match the forecast's lean?
//   stop     is the stop inside the likely 15-minute range (ordinary movement can reach it)?
//   target   is the first target within that range, or does it need more than the usual move?
//   entry    how far is the entry from the price now?
//   record   has the 15-minute forecast earned any trust on this desk yet?
//   mis      is there time left before the automatic square-off?
//
// Rules only, from numbers already on the page: no AI, no order, no new request. A check is a reading, not advice to trade.

const isNum = (x) => typeof x === "number" && Number.isFinite(x);
const rupee = (x) => `₹${x.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pc = (x) => `${Math.round(x * 100)}%`;
const leanOf = (h) => (h && (h.lean === "up" || h.lean === "down") ? h.lean : null);
const chanceOf = (h) => (h.lean === "up" ? h.pUp : 1 - h.pUp);
const way = (lean) => (lean === "up" ? "up" : "down");

/** How many checks a forecast needs on this desk before its lean is more than a hint (the server's own proof bar). */
export const TRUST_CHECKS = 150;

/**
 * @param day   the live call (verdict.day): { available, plan: { side, entry, stop, targets: [{ label, price }] } } or null
 * @param h5    the forecast for about 5 minutes (a bestcast horizon) or null; h15 the same for about 15 minutes
 * @param price the price now
 * @param minsToSquareOff minutes until MIS positions are squared off automatically, or null
 * @returns [{ id, tone: "good" | "warn" | "info", text }] — the most important first
 */
export function tradeChecks({ day = null, h5 = null, h15 = null, price = null, minsToSquareOff = null } = {}) {
  const out = [];
  const plan = day && day.available && day.plan ? day.plan : null;
  const side = plan ? (plan.side === "long" ? "up" : "down") : null;
  const word = plan ? (plan.side === "long" ? "LONG" : "SHORT") : "";
  const l5 = leanOf(h5);
  const l15 = leanOf(h15);
  const band = h15 && isNum(h15.low) && isNum(h15.high) && h15.high > h15.low ? `${rupee(h15.low)} – ${rupee(h15.high)}` : "";

  // too late in the day comes first: nothing else matters then
  if (isNum(minsToSquareOff) && minsToSquareOff > 0 && minsToSquareOff <= 30) {
    out.push({ id: "mis", tone: "warn", text: `MIS positions are squared off in ${minsToSquareOff} min: too late for a new intraday entry.` });
  }

  // does the call agree with the forecast?
  if (plan) {
    if (!h5 && !h15) out.push({ id: "agree", tone: "info", text: `The call is ${word}. The 5- and 15-minute forecast is not available just now.` });
    else if (l15 && l15 !== side) out.push({ id: "agree", tone: "warn", text: `The call is ${word}, but the next 15 minutes lean ${way(l15)} (${pc(chanceOf(h15))}). Wait for them to agree, or trade smaller.` });
    else if (l5 && l5 !== side) out.push({ id: "agree", tone: "warn", text: `The call is ${word}, but the next 5 minutes lean ${way(l5)} (${pc(chanceOf(h5))}): the entry may come at a better price.` });
    else if (l15 === side) out.push({ id: "agree", tone: "good", text: `The call (${word}) and the next 15 minutes point the same way${l5 === side ? ", and so do the next 5" : ""}.` });
    else out.push({ id: "agree", tone: "info", text: `The call is ${word}; the forecast has no clear lean for the next 15 minutes, so the call stands on the tape alone.` });
  } else if (l15 || l5) {
    const l = l15 || l5;
    out.push({ id: "agree", tone: "info", text: `No live call. The next ${l15 ? "15" : "5"} minutes lean ${way(l)}, but a lean alone is not a trade: wait for the call's trigger.` });
  } else if (h5 || h15) {
    out.push({ id: "agree", tone: "info", text: "No live call and no clear lean: nothing to act on now." });
  }

  // the stop against the likely range
  if (plan && isNum(plan.stop) && band) {
    const inside = plan.stop >= h15.low && plan.stop <= h15.high;
    out.push(
      inside
        ? { id: "stop", tone: "warn", text: `The stop (${rupee(plan.stop)}) is inside the likely 15-minute range (${band}): ordinary movement can reach it.` }
        : { id: "stop", tone: "good", text: `The stop (${rupee(plan.stop)}) is outside the likely 15-minute range (${band}).` }
    );
  }

  // the first target against the likely range
  const t1 = plan && Array.isArray(plan.targets) && plan.targets[0] && isNum(plan.targets[0].price) ? plan.targets[0] : null;
  if (t1 && band) {
    const within = t1.price >= h15.low && t1.price <= h15.high;
    out.push(
      within
        ? { id: "target", tone: "good", text: `Target ${t1.label || "1"} (${rupee(t1.price)}) is within the likely 15-minute range.` }
        : { id: "target", tone: "info", text: `Target ${t1.label || "1"} (${rupee(t1.price)}) is beyond the likely 15-minute range: it needs more than the usual move, or more time.` }
    );
  }

  // how far the entry is
  if (plan && isNum(plan.entry) && isNum(price) && price > 0) {
    const d = ((plan.entry - price) / price) * 100;
    if (Math.abs(d) >= 0.05) out.push({ id: "entry", tone: "info", text: `The entry (${rupee(plan.entry)}) is ${Math.abs(d).toFixed(2)}% ${d > 0 ? "above" : "below"} the price now.` });
  }

  // the forecast's own record on this desk
  const r = h15 && h15.record ? h15.record : null;
  if (h15 && r && r.checks >= TRUST_CHECKS && isNum(r.skill) && r.skill < 0) {
    out.push({ id: "record", tone: "warn", text: `On this desk the 15-minute forecast has missed ${pc(-r.skill)} more than "no change" over ${r.checks.toLocaleString("en-IN")} checks: do not lean on it.` });
  } else if (h15 && (!r || !(r.checks >= TRUST_CHECKS))) {
    const n = r && isNum(r.checks) ? r.checks : 0;
    out.push({ id: "record", tone: "info", text: `The 15-minute forecast has ${n.toLocaleString("en-IN")} check${n === 1 ? "" : "s"} on this desk so far: treat its lean as a hint until it has a record.` });
  }
  return out;
}

/** The one line over the checks: how many need a second look. */
export function checksHeadline(list) {
  const warn = (list || []).filter((c) => c.tone === "warn").length;
  const good = (list || []).filter((c) => c.tone === "good").length;
  if (!list || !list.length) return { tone: "info", text: "Nothing to check yet" };
  if (warn) return { tone: "warn", text: `${warn} thing${warn === 1 ? "" : "s"} to look at twice` };
  if (good) return { tone: "good", text: "Nothing against it" };
  return { tone: "info", text: "No call to check" };
}
