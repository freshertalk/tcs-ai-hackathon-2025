// Risk Guardian · the words and figures its panels share (docs/architecture/26-risk-guardian.md, section 13).

export const URL = "/api/admin/trading/risk-guardian";

export const isNum = (x) => typeof x === "number" && Number.isFinite(x);
const fmt = (x, d) => Math.abs(x).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d });
/** ₹1,234.50 (a minus sign in front of a negative figure). */
export const rs = (x, d = 2) => (isNum(x) ? `${x < 0 ? "−" : ""}₹${fmt(x, d)}` : "—");
/** +₹1,234.50 / −₹1,234.50: a result. */
export const signed = (x, d = 2) => (isNum(x) ? `${x < 0 ? "−" : "+"}₹${fmt(x, d)}` : "—");
export const pc = (x, d = 2) => (isNum(x) ? `${Number(x.toFixed(d))}%` : "—");
export const tone = (x) => (isNum(x) && x > 0 ? "is-up" : isNum(x) && x < 0 ? "is-down" : "");
const IST = { timeZone: "Asia/Kolkata" };
export const clock = (at) => (at ? new Date(at).toLocaleTimeString("en-IN", { ...IST, hour: "numeric", minute: "2-digit", second: "2-digit" }) : "");
export const stamp = (at) => (at ? new Date(at).toLocaleString("en-IN", { ...IST, day: "numeric", month: "short", hour: "numeric", minute: "2-digit", second: "2-digit" }) : "");
export const dayWord = (at) => (at ? new Date(at).toLocaleDateString("en-IN", { ...IST, day: "numeric", month: "short", year: "numeric" }) : "");

export const MODES = {
  off: { label: "Off", text: "The engine does nothing: no stops, no limits, no checks." },
  paper: { label: "Paper", text: "Everything is worked out and recorded, and nothing is sent to Zerodha." },
  trail: { label: "Trailing stops", text: "A stop rests at Zerodha behind every open intraday position, also one opened in Kite, and follows the price. No limits, no square-off." },
  live: { label: "Live", text: "Protective stops, exits and the day's limits are sent to Zerodha by the engine itself." },
};

export const STAGES = {
  none: { label: "No stop yet", tip: "The first reading of this position is still being taken." },
  room: { label: "Full room", tip: "Early in the trade: the stop sits just outside the stock's own normal pullbacks." },
  breakeven: { label: "Break-even", tip: "The trade is at least +1R: the stop is at the entry price plus the estimated charges." },
  locking: { label: "Locking in", tip: "From +2R the band is narrowed step by step so that more of the gain is kept." },
  tight: { label: "Tight", tip: "Momentum is fading or the session is ending: the stop has been moved closer. It is never moved back." },
};

export const SEGMENT_ORDER = ["intraday", "delivery", "futures", "options"];

/** The words for one limit, in the order the form shows them. `unit` is what the figure is in. */
export const LIMIT_FIELDS = [
  { k: "riskPerTradePct", label: "Most one trade may lose", unit: "% of capital", step: 0.1, group: "trade" },
  { k: "maxOpen", label: "Open positions at once", unit: "positions", step: 1, group: "trade" },
  { k: "maxSymbolPct", label: "Exposure in one stock", unit: "% of capital", step: 10, group: "trade" },
  { k: "maxSectorPct", label: "Exposure in one sector", unit: "% of capital", step: 10, group: "trade" },
  { k: "maxLots", label: "F&O lots in one order", unit: "lots", step: 1, group: "trade" },
  { k: "dailyLossPct", label: "Daily loss limit", unit: "% of capital", step: 0.25, group: "day" },
  { k: "lockActivatePct", label: "Profit floor switches on at", unit: "% of capital", step: 0.1, group: "day" },
  { k: "lockKeepPct", label: "Share of the best profit kept", unit: "%", step: 5, group: "day" },
  { k: "lockStepPct", label: "Keep more once profit passes", unit: "% of capital", step: 0.1, group: "day" },
  { k: "lockKeepStepPct", label: "Share kept above that", unit: "%", step: 5, group: "day" },
  { k: "targetPct", label: "Daily target (0 = none)", unit: "% of capital", step: 0.25, group: "day" },
  { k: "weeklyLossPct", label: "Weekly loss limit", unit: "% of capital", step: 0.5, group: "long" },
  { k: "monthlyLossPct", label: "Monthly loss limit", unit: "% of capital", step: 0.5, group: "long" },
  { k: "capitalFloor", label: "Capital floor (0 = none)", unit: "₹", step: 1000, group: "long" },
];

export const TRAIL_FIELDS = [
  { k: "pct", label: "Percentile of normal pullbacks", unit: "0.5 to 0.95", step: 0.05, tuned: true },
  { k: "mult", label: "Band multiplier", unit: "× the noise band", step: 0.05, tuned: true },
  { k: "beAt", label: "Break-even at", unit: "R", step: 0.25, tuned: true },
  { k: "tightenFrom", label: "Tightening starts at", unit: "R", step: 0.25 },
  { k: "tightenFull", label: "Tightening is complete at", unit: "R", step: 0.25 },
  { k: "tightenTo", label: "Tightest band", unit: "× the band", step: 0.05, tuned: true },
  { k: "fade", label: "When momentum fades", unit: "× the band", step: 0.05 },
  { k: "lastMin", label: "End-of-session window", unit: "minutes", step: 5 },
  { k: "lastMult", label: "In that window", unit: "× the band", step: 0.05 },
  { k: "minTicks", label: "Never closer than", unit: "ticks", step: 1 },
  { k: "spreadMult", label: "Never closer than", unit: "× the live spread", step: 0.5 },
  { k: "slipTicks", label: "Slippage allowance", unit: "ticks", step: 1 },
  { k: "buffer", label: "Offset beyond a level", unit: "× the expected move", step: 0.05 },
  { k: "bookAt", label: "Book part of the position at (0 = off)", unit: "R", step: 0.5 },
  { k: "bookFraction", label: "Share booked there", unit: "0.1 to 0.9", step: 0.1 },
];

export const ENGINE_FIELDS = [
  { k: "unprotectedSecs", label: "Exit if still without a stop after", unit: "seconds", step: 1 },
  { k: "stuckSecs", label: "A triggered stop that has not filled is replaced after", unit: "seconds", step: 1 },
  { k: "minImproveTicks", label: "Move the stop at Zerodha only for at least", unit: "ticks", step: 1 },
  { k: "minImprovePct", label: "or at least", unit: "% of price", step: 0.01 },
  { k: "minGapSecs", label: "Shortest gap between two changes of one stop", unit: "seconds", step: 0.5 },
  { k: "squareOffLeadMin", label: "Close intraday positions this long before Zerodha does", unit: "minutes", step: 1 },
  { k: "limitBufferPct", label: "Limit beyond the trigger where SL-M is not allowed", unit: "% of price", step: 0.1 },
  { k: "optionBufferPct", label: "The same, for options", unit: "% of premium", step: 0.5 },
  { k: "gttBufferPct", label: "Limit beyond the trigger for an overnight GTT", unit: "% of price", step: 0.25 },
  { k: "maxOrdersPerSecond", label: "The engine's own ceiling on order requests", unit: "a second", step: 1 },
  { k: "fallbackPct", label: "Stand-in distance when a stock has no bars yet", unit: "% of price", step: 0.25 },
];

/**
 * The day meter's scale: from the daily loss limit on the left to a little past the furthest figure on the right.
 * @returns { lo, hi, at: (₹) → % along the track } or null when the day has no capital figure yet
 */
export function meterScale(day) {
  if (!day || !isNum(day.lossLimit) || !(day.lossLimit < 0)) return null;
  const lo = day.lossLimit * 1.08;
  const tops = [day.net, day.peak, day.activateAt, day.targetAt, day.floor].filter(isNum);
  const hi = Math.max(...tops, -day.lossLimit * 0.6) * 1.12;
  const at = (x) => Math.max(0, Math.min(100, ((x - lo) / (hi - lo)) * 100));
  return { lo, hi, at };
}

/** In Paper: the pretend position is fully out (its stop was reached, or the engine would have closed it). */
export const paperOut = (p, mode) => Boolean(mode === "paper" && p.paper && p.paper.out && !(p.paper.qty > 0));

/** How a position is covered right now, in words. */
export function coverWords(p, mode) {
  const c = p.cover || {};
  if (p.waived && mode !== "paper") return `You cancelled this position's stop, so no further one is placed${c.covered ? `; ${c.covered} of ${p.qty} are covered by what still rests${isNum(c.stop) ? ` at ${rs(c.stop)}` : ""}` : ""}`;
  if (mode === "paper") {
    const o = (p.paper && p.paper.orders) || [];
    const out = p.paper && p.paper.out;
    if (paperOut(p, mode)) return `Paper: ${out.how === "stop" ? "the stop" : "the engine"} would have closed it at about ${rs(out.price)} (${clock(out.at)})`;
    const part = out ? `; ${out.qty} already closed on paper at about ${rs(out.price)}` : "";
    if (!o.length && c.covered > 0) return `Paper: a ${c.kind === "GTT" ? "GTT" : "stop order"} for ${c.covered}${isNum(c.stop) ? ` at ${rs(c.stop)}` : ""} would be at Zerodha${part}`;
    if (!o.length) return `Paper: a stop would be placed now${part}`;
    return `Paper: ${o.map((x) => `${x.type} ${x.quantity} at ${rs(x.trigger)}`).join(", ")} would be at Zerodha${part}`;
  }
  // an exit of the owner's own waits for these shares: no stop can rest beside it, and the engine watches the price for them
  const leaving = c.leaving > 0 ? `${c.leaving} wait in your own exit order: no stop can rest beside it, the engine closes them itself at the stop` : "";
  if (!c.covered) return leaving || "No stop at Zerodha yet";
  const part = c.covered < p.qty ? ` (${c.covered} of ${p.qty} covered)` : "";
  // 6 Dec 2026: while the Exit Guard closes the position (a hand-over), its closing order is the cover, not a stop
  if (c.by === "exit") return `Being closed by the Exit Guard: its order at Zerodha covers ${c.covered}${part}`;
  return `${c.kind === "GTT" ? "GTT" : "Stop order"} at Zerodha for ${c.covered}${isNum(c.stop) ? ` at ${rs(c.stop)}` : ""}${part}${leaving ? `; ${leaving}` : ""}`;
}

/** The calibrated profile of a stock, in one line. */
export function profileWords(p) {
  const pr = p.profile;
  if (p.fallback) return "No bars yet for this instrument: a wide stand-in distance is used and it is not called calibrated.";
  if (!pr) return "No profile yet.";
  if (pr.quality === "none") return "Too little history for a profile of its own: the wide default band is used, and it is not called calibrated.";
  const q = pr.quality === "calibrated" ? "Its own profile" : pr.quality === "thin" ? "A thin profile (few sessions)" : "A market-wide profile (too little history of its own)";
  const n = isNum(pr.pullbacks) ? `, the deepest pullback of ${pr.pullbacks} moves measured` : "";
  const s = isNum(pr.sessions) ? ` from ${pr.sessions} sessions` : "";
  const cal = p.calibrated ? (p.calibrated.accepted ? " Dials tuned for this stock and accepted out of sample." : " Default dials: its tuned set did not pass the out-of-sample test.") : " Default dials: not calibrated yet.";
  return `${q}${s}${n}.${cal}`;
}
