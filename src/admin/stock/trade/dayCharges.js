// The day's charges & taxes and the net P&L, as the pages word them (8 Dec 2026, the owner: "In navbar where profit loss is
// displayed, below to that display the brokerage+taxes as well and net profit/loss as well … same should apply in Positions").
//
// The figures are the server's (server/trading/daycharges.js), carried by the live book on every price and by the trading
// summary: brokerage, STT, exchange and SEBI fees, GST, stamp duty and the DP charge on today's executed orders, plus what
// closing every open position at the live price would add. NET = the day's P&L minus both: what would be left if everything
// were closed now. An ESTIMATE by Zerodha's published rates; Zerodha's contract note is the final figure.

import { isNum, num } from "../analyzer/format";

/** ₹ with a sign: +₹1,234.50 · −₹289.86 · ₹0.00 */
export const signedRs = (x, d = 2) => (isNum(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}₹${num(Math.abs(x), d)}` : "—");
/** A cost, shown as money going out: −₹289.86 (₹0.00 when there is none). */
export const costRs = (x, d = 2) => (isNum(x) ? `${x > 0 ? "−" : ""}₹${num(Math.abs(x), d)}` : "—");
const rs = (x, d = 2) => `₹${num(Math.abs(x || 0), d)}`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** The heads, largest first, as "Brokerage ₹40.33 · STT ₹170.97 · …" (heads of ₹0 left out). */
export function headsText(c) {
  if (!c) return "";
  const both = (h) => ((c.orders && c.orders[h]) || 0) + ((c.close && c.close[h]) || 0);
  return [
    ["Brokerage", both("brokerage")],
    ["STT", both("stt")],
    ["exchange fees", both("exchange")],
    ["GST", both("gst")],
    ["stamp duty", both("stamp")],
    ["DP charge", both("dp")],
    ["SEBI fee", both("sebi")],
  ]
    .filter(([, v]) => v >= 0.005)
    .map(([k, v]) => `${k} ${rs(v)}`)
    .join(" · ");
}

/** Where the charges come from, in one line: "₹68.76 on 1 order today + ₹221.10 to close 1 open position". */
export function splitText(c) {
  if (!c) return "";
  const done = c.orders ? `${rs(c.orders.total)} on ${plural(c.orders.count || 0, "order", "orders")} today` : "";
  const close = c.close && c.close.count ? `${rs(c.close.total)} to close ${plural(c.close.count, "open position", "open positions")}` : "";
  return [done, close].filter(Boolean).join(" + ");
}

/**
 * The same split as parts, so a page can put each amount in an element of its own (with amounts hidden, the page stars a figure
 * only when it stands alone): [{ amount: 68.76, words: "on 1 order today" }, { amount: 221.1, words: "to close 1 open position" }].
 */
export function splitParts(c) {
  if (!c) return [];
  const out = [];
  if (c.orders) out.push({ amount: c.orders.total, words: `on ${plural(c.orders.count || 0, "order", "orders")} today` });
  if (c.close && c.close.count) out.push({ amount: c.close.total, words: `to close ${plural(c.close.count, "open position", "open positions")}` });
  return out;
}

/** The hover help that goes with the figures: what they are, how they are made, what the net means. */
export function chargesTip(c) {
  if (!c) return "";
  const heads = headsText(c);
  return [
    `Charges & taxes ${rs(c.total)} (an estimate): ${splitText(c)}${c.close && c.close.count ? " at the live price" : ""}.`,
    heads ? `${heads}.` : "",
    `Net P&L ${signedRs(c.net)}: ${c.close && c.close.count ? "what would be left if everything were closed now" : "the day's P&L after the day's charges"}.`,
    "Worked out by Zerodha's published rates; Zerodha's contract note is the final figure, and the Journal takes Zerodha's own charges each evening.",
  ]
    .filter(Boolean)
    .join(" ");
}
