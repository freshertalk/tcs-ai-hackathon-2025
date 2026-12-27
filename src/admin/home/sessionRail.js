// /vdesk's "Trading now" (11 Dec 2026, the owner: "redesign /vdesk … which could be best for day trading"): the arithmetic
// behind the session rail, the money tiles and the page's order. Pure: no clock of its own, no network. Every figure comes
// from what the page already reads (the next-session answer, your account's summary) — nothing is worked out a second way.

import { num, pnlWords, rupees, tone } from "./homeData";

/* ------------------------------------------------------------------------------------------ the page's order */

export const ORDER_KEY = "vpt.home.order";
export const ORDERS = [
  { id: "auto", label: "Auto", tip: "Live market first from 8:15 AM to 3:45 PM on a trading day; your trading days and exit timing first at every other time." },
  { id: "live", label: "Live first", tip: "Always: the session, your money, the indices, what is in play and your positions first; your trading days and exit timing after them." },
  { id: "review", label: "Review first", tip: "Always: your trading days and exit timing first, then the live market." },
];
const LEAD_MS = 45 * 60000; // from 45 minutes before the pre-open (8:15 AM)…
const TAIL_MS = 15 * 60000; // …to 15 minutes after the close (3:45 PM)

/** Is it the part of a trading day in which the live market should lead the page? `today` is the next-session answer's. */
export function liveHours(today, now) {
  return Boolean(today && today.trading && Number.isFinite(today.preOpenAt) && Number.isFinite(today.closesAt) && now >= today.preOpenAt - LEAD_MS && now < today.closesAt + TAIL_MS);
}
/** "live" | "review": your own choice, or by the clock when it is left to Auto (or is not one of the three). */
export function pageOrder(choice, today, now) {
  return choice === "live" || choice === "review" ? choice : liveHours(today, now) ? "live" : "review";
}
export function readOrder() {
  try {
    const v = window.localStorage.getItem(ORDER_KEY);
    return ORDERS.some((o) => o.id === v) ? v : "auto";
  } catch (_) {
    return "auto";
  }
}
export function saveOrder(id) {
  try {
    if (id === "auto") window.localStorage.removeItem(ORDER_KEY);
    else window.localStorage.setItem(ORDER_KEY, id);
  } catch (_) {
    /* private mode: the choice lasts for this visit */
  }
}

/* --------------------------------------------------------------------------------------------- the session rail */

// what a segment of the bar is called on the bar itself (its full name and its hours are in its tooltip)
const SHORT = { preopen: "Pre-open", opening: "Opening range", morning: "Morning", midday: "Midday", afternoon: "Afternoon", late: "No new entries", squareoff: "Square-off" };
// the clock marks under the bar
const TICKS = ["opening", "midday", "afternoon", "late"];

/**
 * The trading day as a rail, from the next-session answer (`d`) and NSE's clock (`now`).
 *   running  between today's pre-open and close: the phase now (the words every stock's live call uses), how far the day
 *            has run, each phase as a segment of the bar, and the next things by the clock (never more than three)
 *   idle     at every other time: why (before the open, closed for the day, a holiday, the weekend) and when the next
 *            session's pre-open and open come
 * Returns null without an answer.
 */
export function railOf(d, now) {
  if (!d || !d.today || !d.next) return null;
  const t = d.today;
  const phases = t.trading && Array.isArray(t.phases) && t.phases.length ? t.phases : null;
  if (phases && now >= phases[0].fromAt && now < phases[phases.length - 1].toAt) {
    const from = phases[0].fromAt;
    const span = phases[phases.length - 1].toAt - from;
    const at = (ms) => Math.max(0, Math.min(100, ((ms - from) / span) * 100));
    const cur = phases.find((p) => now >= p.fromAt && now < p.toAt) || phases[phases.length - 1];
    const next = phases[phases.indexOf(cur) + 1] || null;
    const late = phases.find((p) => p.id === "late");
    const events = [];
    const add = (id, label, clock, ms) => {
      if (Number.isFinite(ms) && ms > now && !events.some((e) => e.at === ms)) events.push({ id, label, clock, at: ms });
    };
    if (next) add("next", next.id === "squareoff" ? "MIS square-off" : next.id === "late" ? "No new entries from" : `${next.label} from`, next.from, next.fromAt);
    if (late) add("cutoff", "No new entries from", late.from, late.fromAt);
    add("squareoff", "MIS square-off", t.squareOffClock, t.squareOffAt);
    add("close", "Close", t.closeClock, t.closesAt);
    return {
      state: "running",
      date: t.short,
      phase: cur,
      entries: Boolean(cur.entries),
      pct: at(now),
      segments: phases.map((p) => ({ id: p.id, label: p.label, short: SHORT[p.id] || p.label, from: p.from, to: p.to, entries: Boolean(p.entries), left: at(p.fromAt), width: at(p.toAt) - at(p.fromAt), done: now >= p.toAt, now: p === cur })),
      ticks: [...phases.filter((p) => TICKS.includes(p.id)).map((p) => ({ id: p.id, clock: p.from.replace(/ (AM|PM)$/, ""), left: at(p.fromAt) })), { id: "close", clock: t.closeClock.replace(/ (AM|PM)$/, ""), left: 100 }],
      events: events.sort((a, b) => a.at - b.at).slice(0, 3),
    };
  }
  const today = Boolean(phases && now < phases[0].fromAt);
  const s = today ? t : d.next;
  const day = today ? "today" : d.next.daysAway === 1 ? "tomorrow" : d.next.short;
  const label = today ? "Before the open" : t.trading ? "Closed for the day" : t.status === "holiday" ? `Market holiday${t.holiday ? ` · ${t.holiday}` : ""}` : "Weekend · market closed";
  return {
    state: "idle",
    label,
    day,
    events: [
      { id: "preopen", label: "Pre-open", clock: s.preOpenClock, at: s.preOpenAt },
      { id: "open", label: "Opens", clock: s.openClock, at: s.opensAt },
      // the broker's square-off is named ahead only on the day itself (before the open): days ahead it is noise
      ...(today && Number.isFinite(s.squareOffAt) ? [{ id: "squareoff", label: "MIS square-off", clock: s.squareOffClock, at: s.squareOffAt }] : []),
    ],
  };
}

/* ------------------------------------------------------------------------------------------------ your money */

const whole = (x) => rupees(x, 0);

/**
 * The money tiles, from the account the page already shows further down (homeData.accountNumbers) and the trading status:
 * the same object, so a figure here and the same figure below can never differ. Each tile: { id, k, v, tone, sub, meter
 * (0–100) , level ("" | "warn" | "danger"), tip }. A tile whose figure is not known is left out.
 */
export function moneyTiles(account, status) {
  if (!account) return [];
  const out = [];
  const n = account.numbers;
  const c = account.charges;
  if (n && num(n.total)) {
    const net = c && num(c.total) ? Math.round((n.total - c.total) * 100) / 100 : null;
    out.push({
      id: "pnl",
      k: "Today’s P&L",
      v: pnlWords(n.total),
      tone: tone(n.total),
      sub: num(net) ? `Net ${pnlWords(net)} after charges ${whole(c.total)}` : `Booked ${pnlWords(n.booked)} · open ${pnlWords(n.unrealised)}`,
      tip: "All of today’s positions, open and closed, before charges and taxes. The net beside it takes off the day’s estimated brokerage and taxes.",
    });
  }
  const g = status && status.goal;
  if (g && g.available && g.enabled && num(g.progressPct) && num(g.target)) {
    const p = Math.max(0, Math.min(100, g.progressPct));
    out.push({ id: "goal", k: "Daily goal", v: `${Math.round(p)}%`, tone: p >= 100 ? "is-up" : "", sub: `of the ${whole(g.target)} target`, meter: p, level: "", tip: "How much of today’s target is in hand, as the daily goal counts it (before charges). The goal is set on the Positions page." });
  }
  const r = account.room;
  if (r && r.locked) out.push({ id: "risk", k: "Risk guard", v: "Locked", tone: "is-down", sub: r.reason || "New trades are refused today.", level: "danger", tip: "The risk guard has locked today: new trades from this site are refused." });
  else if (r && r.on && num(r.loss)) {
    const used = num(r.lossUsedPct) ? r.lossUsedPct : 0;
    out.push({ id: "risk", k: "Loss room left", v: whole(r.loss), tone: "", sub: `${Math.round(used)}% of today’s loss limit used`, meter: used, level: used >= 75 ? "danger" : used >= 50 ? "warn" : "", tip: "How much more today’s P&L may fall before the risk guard’s daily loss limit is reached." });
  } else if (r) out.push({ id: "risk", k: "Daily loss limit", v: "Not set", tone: "", sub: "set it under Risk on Positions", level: "", tip: "No daily loss limit is on. The risk guard on the Positions page can refuse new trades once a loss you choose is reached." });
  if (n) {
    const bare = (n.noStop || []).length;
    const part = (n.partStop || []).length;
    out.push({
      id: "open",
      k: "Open positions",
      v: String(n.open || 0),
      tone: "",
      sub: !n.open ? (n.closed ? `${n.closed} closed today` : "none today") : n.unread ? "stop orders could not be read" : bare ? `${bare} without a stop-loss order` : part ? `${part} only part covered by a stop` : "each has a stop-loss order",
      level: n.open && bare ? "danger" : n.open && (part || n.unread) ? "warn" : "",
      tip: "Positions still open, and whether today’s order book holds a stop-loss order for each. Read from your order book; nothing is placed from here.",
    });
  }
  const e = account.equity;
  if (e && num(e.available)) {
    const used = num(e.usedPct) ? e.usedPct : null;
    out.push({ id: "margin", k: "Margin available", v: whole(e.available), tone: "", sub: used === null ? "equity segment" : `${Math.round(used)}% in use`, meter: used === null ? undefined : used, level: used !== null && used >= 80 ? "danger" : "", tip: "The equity margin Zerodha reports as free now, and the share of it in use." });
  }
  out.push({ id: "switch", k: "Trading switch", v: account.trading ? "ON" : "OFF", tone: "", sub: account.trading ? "orders can be sent" : "no order can be sent", level: account.trading ? "warn" : "", tip: "The master switch for orders from this site. It turns on at 9:15 AM and off at 3:15 PM on trading days by itself, and is changed on the Positions page." });
  return out;
}
