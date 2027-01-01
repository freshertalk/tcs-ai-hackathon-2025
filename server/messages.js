"use strict";
// The words of every message that reaches the owner's phone, on Telegram and on WhatsApp (1 Jan 2027, the owner: "very crisp, clear,
// direct"; and the same day, after the first messages: "must be more professional. No personal").
//
// One place decides how each kind of moment is told; what is told comes from whoever saw it happen, as figures. No AI writes here, so a
// message is never late, never costs anything and never says a number nobody gave.
//
//   THE ORDER    what happened and in which stock (the lock screen shows two lines), then the figures, then the one thing to do, if any.
//   THE TONE     a broker's contract note: no greeting, no praise, no comfort, no name, nothing about how anybody feels.
//   AN ACTION    only where there is one (ACTION): after a large loss or gain, near a stop, a held stock in the news.
//   NEVER        a promise, a hurry, "win it back", a push towards a trade. test/messages.test.js reads every line for such words.
//   MARKS        🔵 executed · 🟢 profit · 🔴 loss · ⚪ level · 🛡 stop · ⚠️ look at it · 🛑 act now
//
// *bold* is WhatsApp's; Telegram gets the same words without the stars (plain()).

const { BRAND } = require("./brand");
const { num, upTo2 } = require("./figures");
const { clockAt } = require("./market/session");

const rs = (/** @type {number | null | undefined} */ x) => (num(x) ? `₹${upTo2(/** @type {number} */ (x))}` : "—");
const whole = (/** @type {number} */ x) => `₹${Math.abs(Math.round(x)).toLocaleString("en-IN")}`;
/** A profit or loss: "+₹1,240", "−₹310", "₹0"; not known is a dash. */
const pnl = (/** @type {number | null | undefined} */ x) => (!num(x) ? "—" : `${Math.round(x) > 0 ? "+" : Math.round(x) < 0 ? "−" : ""}${whole(/** @type {number} */ (x))}`);
const plural = (/** @type {number} */ n, /** @type {string} */ one, /** @type {string} */ many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** @type {Record<string, string>} what to do next, for the moments that ask for something */
const ACTION = {
  loss: "Review the trade in the Journal before the next entry.",
  "loss-big": "Large loss. Hold new entries until the trade has been reviewed.",
  "profit-big": "Large gain. Keep the usual position size on the next trade.",
  near: "Leave the stop where it is; do not widen it.",
  call: "Check the chart and the trade plan before placing any order.",
  "news-held-bad": "Open position: check that its stop-loss is in place.",
  "close-bad": "Review the day in the Journal before the next session.",
};

/** How big a result is: "profit-small" | "profit" | "profit-big" | "flat" | "loss-small" | "loss" | "loss-big".
 *  Read against the trade's first risk when it is known, else the capital, else the price's own move. */
function feel(/** @type {{ net: number, risk?: number | null, capital?: number | null, movePct?: number | null }} */ { net, risk = null, capital = null, movePct = null }) {
  if (!num(net) || Math.round(net) === 0) return "flat";
  const side = net > 0 ? "profit" : "loss";
  const size = Math.abs(net);
  /** @type {number[]} */ const marks = []; // 1 = an ordinary result, 2 and more = a big one
  if (num(risk) && /** @type {number} */ (risk) > 0) marks.push(size / /** @type {number} */ (risk) / (net > 0 ? 1 : 0.75)); // a loss of 1.5 times the risk was not meant to be
  if (num(capital) && /** @type {number} */ (capital) > 0) marks.push(size / /** @type {number} */ (capital) / 0.01);
  if (!marks.length && num(movePct)) marks.push(Math.abs(/** @type {number} */ (movePct)) / 1);
  const most = marks.length ? Math.max(...marks) : 1;
  return most >= 2 ? `${side}-big` : most < 0.5 ? `${side}-small` : side;
}
/** Telegram shows no *stars*. Only whole *words* are unwrapped: 5*3*2 in a headline stays as it is. */
const plain = (/** @type {unknown} */ text) => String(text).replace(/(^|[\s(“])\*(\S[^*\n]*\S|\S)\*(?=$|[\s.,:;!?)”])/gm, "$1$2");

class Voice {
  constructor(/** @type {{ now?: () => number }} */ { now = () => Date.now() } = {}) {
    this.now = now;
  }

  /** "DrishtiAI · 10:30 AM IST · alert only, no order sent" */
  foot(/** @type {string} */ note = "") {
    return `${BRAND.name} · ${clockAt(this.now())} IST${note ? ` · ${note}` : ""}`;
  }

  /** The lines that are there, one under another. */
  say(/** @type {(string | null | undefined | false)[]} */ lines, /** @type {{ next?: string, note?: string }} */ { next = "", note = "" } = {}) {
    return [...lines, next && ACTION[next], this.foot(note)].filter(Boolean).join("\n");
  }

  /* ------------------------------------------------------------------ your orders (server/trade-notes.js) */

  /** A new position, or more shares of one. `cover`: the shares the stop is for, when fewer than all. */
  opened(/** @type {Opened} */ { symbol, side, qty, price, total = qty, avg = price, added = false, product = "", stop = null, cover = null, limit = false }) {
    const long = side === "long";
    const kind = [product === "MIS" ? "Intraday" : product === "CNC" ? "Delivery" : product, limit && "limit order"].filter(Boolean).join(" · ");
    const risk = num(stop) ? (avg - /** @type {number} */ (stop)) * (long ? 1 : -1) * (num(cover) ? Math.min(/** @type {number} */ (cover), total) : total) : 0;
    const part = num(cover) && /** @type {number} */ (cover) < total ? ` for ${cover} of ${total}` : "";
    const guard = num(stop) ? `🛡 Stop-loss ${rs(stop)}${part} · ${risk > 0 ? `risk about ${whole(risk)}` : "already in profit"}` : product === "CNC" ? "" : "🛡 No stop-loss at Zerodha yet. A message follows once one is placed.";
    return this.say([`🔵 *${long ? "BUY" : "SHORT SELL"} EXECUTED · ${symbol}*`, `${plural(qty, "share")} at ${rs(price)}${kind ? ` · ${kind}` : ""}`, added && `Position now ${side} ${total} at ${rs(avg)}`, guard]);
  }

  /** Part of a position closed. */
  reduced(/** @type {Reduced} */ { symbol, side, qty, left, price, net }) {
    return this.say([`${mark(net)} *POSITION PART CLOSED · ${symbol}*${num(net) ? ` · ${pnl(net)}` : ""}`, `${side === "long" ? "Sold" : "Bought back"} ${qty} at ${rs(price)} · ${left} ${side} remain${num(net) ? " · net of estimated charges" : ""}`]);
  }

  /** The whole position closed: by your order, a stop, or a stop that stood in profit. */
  closed(/** @type {Closed} */ { symbol, side, qty, entry = null, price, net = null, gross = null, by = "order", risk = null, capital = null, minutes = null, day = null }) {
    const movePct = num(entry) && /** @type {number} */ (entry) > 0 ? ((price - /** @type {number} */ (entry)) / /** @type {number} */ (entry)) * 100 * (side === "short" ? -1 : 1) : null;
    const out = num(net) ? net : gross;
    const known = num(out);
    const f = known ? feel({ net: /** @type {number} */ (out), risk, capital, movePct }) : "";
    const good = /** @type {number} */ (out) > 0;
    const what = by !== "stop" ? "POSITION CLOSED" : known && good ? "TRAILING STOP EXECUTED" : "STOP-LOSS EXECUTED";
    const pct = num(movePct) ? ` (${/** @type {number} */ (movePct) > 0 ? "+" : /** @type {number} */ (movePct) < 0 ? "−" : ""}${Math.abs(/** @type {number} */ (movePct)).toFixed(2)}%)` : "";
    const head = `${mark(out)} *${what} · ${symbol}*${known ? ` · *${pnl(out)}*${pct}` : ""}`;
    const how = `${side === "long" ? "Sold" : "Bought back"} ${qty} at ${rs(price)}${num(entry) ? ` · entry ${rs(entry)}` : ""}${num(minutes) ? ` · held ${held(/** @type {number} */ (minutes))}` : ""}`;
    if (!known) return this.say([head, how, "The profit or loss is on the Positions page."]);
    const r = num(risk) && /** @type {number} */ (risk) > 0 ? `${good ? "+" : "−"}${(Math.abs(/** @type {number} */ (out)) / /** @type {number} */ (risk)).toFixed(1)}× the initial risk` : "";
    return this.say([head, how, [num(net) ? "Net of estimated charges" : "Before charges", r, num(day) && `day P&L ${pnl(day)}`].filter(Boolean).join(" · ")], { next: f });
  }

  reversed(/** @type {Opened} */ { symbol, side, qty, price, avg = price }) {
    return this.say([`⚠️ *POSITION REVERSED · ${symbol}*`, `Now ${side} ${qty} at ${rs(avg)}: more was traded than was held.`, "If this was not intended, close it in Kite."]);
  }

  rejected(/** @type {{ symbol: string, side: string, qty: number, why?: string, closing?: boolean, stop?: boolean }} */ { symbol, side, qty, why = "", closing = false, stop = false }) {
    const order = `${side} ${qty} · ${why || "no reason given by Zerodha"}`;
    if (closing && stop) return this.say([`🛑 *STOP-LOSS ORDER REJECTED · ${symbol}*`, order, "Check that the position has a stop-loss in Kite."]);
    if (closing) return this.say([`🛑 *EXIT ORDER REJECTED · ${symbol}*`, order, "The position is still open. Close it in Kite or send the exit again."]);
    return this.say([`⚠️ *ORDER REJECTED · ${symbol}*`, order, "Nothing was bought or sold."]);
  }

  stopPlaced(/** @type {StopSet} */ { symbol, side, stop, avg, qty, cover = null }) {
    const n = num(cover) ? Math.min(/** @type {number} */ (cover), qty) : qty;
    const risk = (side === "long" ? avg - stop : stop - avg) * n;
    return this.say([`🛡 *STOP-LOSS PLACED · ${symbol}* · ${rs(stop)}`, `${side === "long" ? "Long" : "Short"} ${qty} at ${rs(avg)} · ${risk > 0 ? `risk about ${whole(risk)}` : "stop already in profit"}`, n < qty && `⚠️ It covers ${n} of ${qty} shares.`]);
  }

  /** The stop has followed the price: the first time it passes the entry, and now and then after it. */
  stopMoved(/** @type {StopSet & { first?: boolean }} */ { symbol, side, stop, avg, qty, first = false, cover = null }) {
    const n = num(cover) ? Math.min(/** @type {number} */ (cover), qty) : qty;
    const kept = (side === "long" ? stop - avg : avg - stop) * n;
    return this.say([`🛡 *TRAILING STOP ${side === "long" ? "RAISED" : "LOWERED"} · ${symbol}* · ${rs(stop)}`, `${side === "long" ? "Long" : "Short"} ${qty} at ${rs(avg)} · about ${whole(kept)} secured before charges`, first && "In a fast market the exit price can differ from the stop."]);
  }

  /* ------------------------------------------------------------------ what the desk sees */

  /** Any part's own title and text (guards, switches, faults). */
  note(/** @type {{ level?: string, title: string, text?: string, next?: string, icon?: string, note?: string }} */ { level = "info", title, text = "", next = "", icon = "", note = "" }) {
    const face = icon || (level === "danger" ? "🛑" : level === "warn" || level === "warning" ? "⚠️" : level === "success" || level === "ok" ? "✅" : "ℹ️");
    return this.say([`${face} *${title}*`, text], { next, note });
  }

  nearStop(/** @type {{ symbol: string, side: string, last: number, stop: number, room: number }} */ { symbol, side, last, stop, room }) {
    return this.say([`⚠️ *${room > 0 ? "NEAR STOP" : "AT OR PAST STOP"} · ${symbol}* (${side})`, `Price ${rs(last)} · stop ${rs(stop)}${room > 0 ? ` · ${rs(room)} away` : ""}`, "Check that the stop order is at Zerodha."], { next: room > 0 ? "near" : "", note: ALERT });
  }

  price(/** @type {{ symbol: string, what: string, note?: string }} */ { symbol, what, note = "" }) {
    return this.say([`🔔 *PRICE ALERT · ${symbol}*`, `${what[0].toUpperCase()}${what.slice(1)}`, note && `Note: ${note}`], { note: ALERT });
  }

  news(/** @type {{ symbols: string[], held: boolean, tone: number, impact: string, title: string, source: string, link?: string }} */ { symbols, held: mine, tone, impact, title, source, link = "" }) {
    const kind = tone >= 0.2 ? "positive" : tone <= -0.2 ? "negative" : "neutral";
    return this.say([`📰 *NEWS · ${symbols.join(", ")}*${mine ? " (open position)" : ""} · ${kind}, ${impact} impact`, title, `${source}${link ? ` · ${link}` : ""}`], { next: mine && kind === "negative" ? "news-held-bad" : "", note: ALERT });
  }

  /** The day at its end, in the 3:45 PM report. */
  dayReport(/** @type {{ date: string, net: number, profit: number, loss: number, charges: number, trades: number, wins: number, score?: number | null }} */ d) {
    return this.say([`📊 *DAY REPORT · ${dayName(d.date)}*${d.trades ? ` · *${pnl(d.net)}*` : ""}`, d.trades ? `${plural(d.trades, "trade")} · ${d.wins} profitable` : "No trades today.", d.trades > 0 && `Profit ${whole(d.profit)} · loss ${whole(d.loss)} · charges ${whole(d.charges)}`, num(d.score) ? `Process score ${d.score}` : ""], { next: d.trades && d.net < 0 ? "close-bad" : "" });
  }
}
const ALERT = "alert only, no order sent";
const mark = (/** @type {number | null | undefined} */ x) => (!num(x) || Math.round(/** @type {number} */ (x)) === 0 ? "⚪" : /** @type {number} */ (x) > 0 ? "🟢" : "🔴");

/** 47 → "47 min", 130 → "2 h 10 min" */
const held = (/** @type {number} */ m) => (m < 1 ? "under a minute" : m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`);
const dayName = (/** @type {string} */ d) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }) : d);

module.exports = { Voice, ACTION, feel, plain };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ symbol: string, side: string, qty: number, price: number, total?: number, avg?: number, added?: boolean, product?: string, stop?: number | null, cover?: number | null, limit?: boolean }} Opened */
/** @typedef {{ symbol: string, side: string, qty: number, left: number, price: number, net?: number | null }} Reduced */
/** @typedef {{ symbol: string, side: string, qty: number, entry?: number | null, price: number, net?: number | null, gross?: number | null, by?: string, risk?: number | null, capital?: number | null, minutes?: number | null, day?: number | null }} Closed */
/** @typedef {{ symbol: string, side: string, stop: number, avg: number, qty: number, cover?: number | null }} StopSet */
