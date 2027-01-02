"use strict";
// How the e-mail of the hour reads (2 Jan 2027): the owner by name, the few sentences that matter, then a short table for each part. Plain
// words and figures put together by rule from mail-facts.js; no AI. The same mail as text for a reader that shows no HTML.
//
// An e-mail program is not a browser: tables and inline styles only, 600 px wide, no picture, no script, nothing fetched when it is opened.

const { BRAND } = require("./brand");
const { num, upTo2, istDate } = require("./figures");
const { plural, pnl, rs, dayName, ACTION } = require("./messages");
const { clockAt } = require("./market/session");

const esc = (/** @type {unknown} */ s) => String(s ?? "").replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const link = (/** @type {unknown} */ u) => (/^https:\/\/[^\s"'<>]+$/.test(String(u || "")) ? String(u) : "");
const sign = (/** @type {number | null | undefined} */ x) => (!num(x) ? "—" : `${/** @type {number} */ (x) > 0 ? "+" : /** @type {number} */ (x) < 0 ? "−" : ""}${Math.abs(/** @type {number} */ (x)).toFixed(2)}%`);
const crore = (/** @type {number} */ x) => `${x > 0 ? "+" : x < 0 ? "−" : ""}₹${Math.abs(Math.round(x)).toLocaleString("en-IN")} cr`;
const GREEN = "#0b7a43";
const RED = "#b3261e";
const INK = "#17212b";
const SOFT = "#5b6b7c";
const tint = (/** @type {number | null | undefined} */ x) => (!num(x) || x === 0 ? INK : /** @type {number} */ (x) > 0 ? GREEN : RED);

const urgent = (/** @type {Item} */ i) => i.level === "danger" || Boolean(i.hot);

/** The sentences at the top: where the market is, what is open, what came in. */
function opening(/** @type {Facts} */ f, /** @type {Item[]} */ items) {
  /** @type {string[]} */ const out = [];
  const n = f.nifty;
  if (n && num(n.last)) {
    const c = n.changePct;
    const how = !num(c) || Math.abs(Number(c)) < 0.05 ? "unchanged" : `${Number(c) > 0 ? "up" : "down"} ${Math.abs(Number(c)).toFixed(2)}%`;
    const b = f.breadth;
    out.push(`NIFTY ${f.open ? "is" : "last stood"} ${how} at ${upTo2(n.last)}${b ? `; ${b.advances} stocks up and ${b.declines} down in the NIFTY 500` : ""}.`);
  }
  if (f.report && f.report.trades) out.push(`The day closed at ${pnl(f.report.net)} after charges: ${plural(f.report.trades, "trade")}, ${f.report.wins || 0} profitable.`);
  else if (f.book && f.book.rows.length) out.push(`${plural(f.book.rows.length, "position is", "positions are")} open${num(f.book.day) ? `, and the day stands at ${pnl(f.book.day)}${f.book.net ? " after charges" : ""}` : ""}.`);
  else if (f.book && f.trading) out.push(num(f.book.day) && f.book.day !== 0 ? `No position is open; the day stands at ${pnl(f.book.day)}${f.book.net ? " after charges" : ""}.` : "No position is open.");
  const hot = items.filter(urgent).length;
  if (items.length) out.push(`${plural(items.length, "alert or message", "alerts and messages")} since the last e-mail${hot ? `, ${hot} of them urgent` : ""}.`);
  const own = f.news ? f.news.rows.filter((r) => r.mine).length : 0;
  const filed = f.filed ? f.filed.own.length : 0;
  if (own || filed) out.push(`On your stocks: ${[own && plural(own, "news story", "news stories"), filed && plural(filed, "exchange filing")].filter(Boolean).join(" and ")}.`);
  return out;
}

/** What the mail is called in the inbox. */
function subjectOf(/** @type {Facts} */ f, /** @type {Item[]} */ items, /** @type {{ name: string, label: string, kind: string }} */ { name, label, kind }) {
  const hot = items.filter(urgent);
  const who = name ? `${name}, ` : "";
  if (kind === "urgent" && hot.length) return `${who}${name ? "look at this" : "Look at this"}: ${hot[hot.length - 1].title}${hot.length > 1 ? ` (+${hot.length - 1} more)` : ""}`.slice(0, 180);
  const bits = [f.nifty && num(f.nifty.last) ? `NIFTY ${upTo2(f.nifty.last)} (${sign(f.nifty.changePct)})` : "", f.book && num(f.book.day) && (f.book.rows.length || f.book.day) ? `day P&L ${pnl(f.book.day)}` : "", items.length ? plural(items.length, "alert") : ""].filter(Boolean);
  return `${who}${name ? "your " : "Your "}${label}${bits.length ? `: ${bits.join(" · ")}` : ""}`.slice(0, 180);
}

/** One part of the mail: a title and rows of cells. @returns {Part | null} */
const section = (/** @type {string} */ title, /** @type {(Cell[] | null | false | undefined | "")[]} */ rows, /** @type {string} */ note = "") => {
  const kept = /** @type {Cell[][]} */ (rows.filter(Boolean));
  return kept.length ? { title, rows: kept, note } : null;
};
const c = (/** @type {unknown} */ text, /** @type {Omit<Cell, "text">} */ o = {}) => ({ text: String(text ?? ""), ...o });

/** @returns {Part[]} */
function partsOf(/** @type {Facts} */ f, /** @type {Item[]} */ items, /** @type {number} */ now) {
  // the time, and the day too when it was another one
  const when = (/** @type {number} */ at) => `${istDate(at) === istDate(now) ? "" : `${dayName(istDate(at)).split(",")[0]} `}${clockAt(at)}`;
  const move = (/** @type {string[]} */ rows) => rows.map((x) => x.split(" ").slice(0, 2).join(" ").replace("-", "−")).join(", ");
  const line = (/** @type {Item} */ i) => [c(when(i.at), { soft: true, narrow: true }), c(i.title, { strong: true, under: i.body, color: i.level === "danger" ? RED : undefined })];
  const hot = items.filter(urgent);
  const rest = items.filter((i) => !urgent(i)).reverse();
  const MOST = 120;
  const pair = (/** @type {string} */ name, /** @type {number | null} */ last, /** @type {number | null | undefined} */ ch) => [c(name), c(last === null ? "" : upTo2(last), { right: true }), c(sign(ch), { right: true, color: /VIX/.test(name) ? INK : tint(ch), strong: true })]; // a higher VIX is no gain
  const fact = (/** @type {string} */ k, /** @type {string} */ v) => [c(k, { soft: true, narrow: true }), c(v)];
  const b = f.book;
  const r = f.report;
  return /** @type {Part[]} */ ([
    section("Look at these first", hot.reverse().slice(0, MOST).map(line)),
    b && b.rows.length
      ? section("Your open positions", [
          [c("Stock", { head: true }), c("Entry", { head: true, right: true }), c("Now", { head: true, right: true }), c("P&L", { head: true, right: true })],
          ...b.rows.slice(0, 20).map((p) => [c(p.symbol, { strong: true, under: `${p.side} ${p.qty}` }), c(rs(p.avg), { right: true }), c(rs(p.last), { right: true }), c(pnl(p.pnl), { right: true, strong: true, color: tint(p.pnl) })]),
          num(b.day) && [c("The day", { strong: true, under: b.net ? `after estimated charges${num(b.charges) ? ` of ${rs(Math.round(Number(b.charges)))}` : ""}` : "before charges" }), c(""), c(""), c(pnl(b.day), { right: true, strong: true, color: tint(b.day) })],
        ], b.rows.length > 20 ? `And ${b.rows.length - 20} more on the Positions page.` : "")
      : null,
    r && r.trades
      ? section("The day's result", [[c("Net result"), c(pnl(r.net), { right: true, strong: true, color: tint(r.net) })], [c("Trades"), c(`${r.trades}, ${r.wins || 0} profitable`, { right: true })], [c("Profit · loss · charges"), c(`${rs(r.grossProfit || 0)} · ${rs(Math.abs(r.grossLoss || 0))} · ${rs((r.charges && r.charges.total) || 0)}`, { right: true })]], Number(r.net) < 0 ? ACTION["close-bad"] : "")
      : null,
    section("Alerts and messages", rest.slice(0, MOST).map(line), rest.length > MOST ? `And ${rest.length - MOST} more under Alerts in ${BRAND.name}.` : ""),
    section("The market", [...f.india.map((x) => pair(x.name, x.last, x.changePct)), ...f.world.map((x) => pair(x.name, x.last, x.changePct))], f.tide),
    section("Inside the market", [
      f.sectors.length > 1 && fact("Sectors", `${f.sectors.slice(0, 3).map((s) => `${s.name} ${sign(s.changePct)}`).join(", ")} · weakest ${f.sectors.slice(-2).reverse().map((s) => `${s.name} ${sign(s.changePct)}`).join(", ")}`),
      f.breadth && fact("Strongest", move(f.breadth.gainers)),
      f.breadth && fact("Weakest", move(f.breadth.losers)),
      f.levels && f.levels.supports.length + f.levels.resistances.length > 0 && fact("NIFTY levels", `support ${f.levels.supports.map(upTo2).join(", ") || "—"} · resistance ${f.levels.resistances.map(upTo2).join(", ") || "—"}`),
      (num(f.pcr) || num(f.maxPain)) && fact("NIFTY options", [num(f.pcr) && `put-call ratio ${f.pcr}`, num(f.maxPain) && `max pain ${upTo2(f.maxPain)}`].filter(Boolean).join(" · ")),
      f.flows && fact("FII and DII", `FII ${crore(f.flows.fii)}${num(f.flows.dii) ? ` · DII ${crore(Number(f.flows.dii))}` : ""}${f.flows.date ? ` (${f.flows.date})` : ""}`),
      f.ban.length > 0 && fact("F&O ban", f.ban.join(", ")),
    ]),
    section(`News${f.news && f.news.mood ? ` · mood ${f.news.mood.toLowerCase()}` : ""}`, (f.news ? f.news.rows : []).map((n) => [c(when(n.at), { soft: true, narrow: true }), c(n.title, { link: link(n.link), strong: n.mine, under: [n.symbols.slice(0, 4).join(", "), n.held && "open position", n.source, `${n.impact} impact`].filter(Boolean).join(" · ") })]), f.news && f.news.more ? `And ${plural(f.news.more, "smaller story", "smaller stories")} on the News page.` : ""),
    f.filed
      ? section("From the exchange", [
          ...f.filed.own.map((i) => [c(i.symbol, { strong: true, narrow: true }), c(`${i.label}: ${i.title}`, { link: link(i.link), under: [i.held && "open position", i.text].filter(Boolean).join(" · ") })]),
          f.filed.results.length > 0 && fact("Results filed", `${f.filed.results.slice(0, 20).join(", ")}${f.filed.results.length > 20 ? ` and ${f.filed.results.length - 20} more` : ""}`),
          ...f.filed.deals.map((i) => [c(i.symbol, { strong: true, narrow: true }), c(`${i.title} (${crore(i.value / 1e7).replace("+", "")})`, { under: i.text })]),
        ], f.filed.ownMore ? `And ${plural(f.filed.ownMore, "more filing")} on your stocks.` : "")
      : null,
    f.picks && f.picks.list.length
      ? section("Stocks of the Day", [
          [c("Stock", { head: true }), c("Entry", { head: true, right: true }), c("Stop", { head: true, right: true }), c("Target", { head: true, right: true })],
          ...f.picks.list.map((p) => [c(p.symbol, { strong: true, under: `${p.side} · now ${rs(p.price)} (${sign(p.changePct)})` }), c(rs(p.entry), { right: true }), c(rs(p.stop), { right: true }), c(rs(p.target), { right: true })]),
        ], "Stocks to watch. No list is proven to make money after costs.")
      : f.picks && f.picks.before.length
        ? section("To watch at the open", [[c(f.picks.before.join(", "))]], "Stocks to watch. No list is proven to make money after costs.")
        : null,
    f.ahead ? section("What comes next", [...f.ahead.today.map((x, i) => fact(i ? "" : "Today", x)), ...f.ahead.next.map((x, i) => fact(i ? "" : "Ahead", x))]) : null,
  ].filter(Boolean));
}

const cell = (/** @type {Cell} */ x, /** @type {boolean} */ last) => {
  const style = [`padding:7px ${last ? "0" : "10px"} 7px 0`, "border-top:1px solid #edf0f4", "vertical-align:top", `font-size:${x.head ? 12 : 14}px`, "line-height:1.45", `color:${x.color || (x.soft || x.head ? SOFT : INK)}`, x.strong ? "font-weight:600" : "font-weight:400", x.right ? "text-align:right;white-space:nowrap" : "", x.narrow ? "width:1%;white-space:nowrap" : ""].filter(Boolean).join(";");
  const text = esc(x.text).replace(/\n/g, "<br>");
  return `<td style="${style}">${x.link ? `<a href="${esc(x.link)}" style="color:#1557b0;text-decoration:none">${text}</a>` : text}${x.under ? `<div style="font-size:12.5px;font-weight:400;color:${SOFT}">${esc(x.under).replace(/\n/g, "<br>")}</div>` : ""}</td>`;
};

/**
 * The whole mail.
 * @param o - { name, label ("10 AM update"), kind, late: the labels of the mails that could not be sent, url: the desk's address or "", next: "11 AM" }
 * @returns {{ subject: string, text: string, html: string }}
 */
function compose(/** @type {Facts} */ f, /** @type {Item[]} */ items, /** @type {Options} */ o) {
  const { name, label, late = [], url = "", next = "", at } = o;
  const subject = subjectOf(f, items, o);
  const hello = name ? `${name},` : "";
  const say = opening(f, items);
  const held = late.length ? `This e-mail also holds what the ${late.slice(-6).map((l) => l.replace(/ update$/, "")).join(", ")} ${late.length === 1 ? "e-mail" : "e-mails"} could not bring: the mail server did not take ${late.length === 1 ? "it" : "them"}.` : "";
  const parts = partsOf(f, items, at);
  const gaps = f.missing.length ? `Could not be read just now: ${f.missing.join(", ")}.` : "";
  const foot = [gaps, next ? `The next e-mail comes at ${next}, or at once when something is urgent.` : "", "Information only, no order is sent from here. Nothing in it is a promise of profit.", `Switch these e-mails on or off under Alerts on your phone in ${BRAND.name}.`].filter(Boolean);
  const title = `Your ${label}`;
  const text = [hello, hello && "", ...say, held, "", ...parts.flatMap((p) => [p.title.toUpperCase(), ...p.rows.filter((row) => !row.every((x) => x.head)).map((row) => `- ${row.filter((x) => x.text).map((x) => `${x.text}${x.under ? ` (${x.under.replace(/\n/g, "; ")})` : ""}`).join("  ")}`), p.note, ""]), url, "", ...foot, "", `${BRAND.name} · ${f.dayName}, ${clockAt(at)} IST`].join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#f2f4f7;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${INK}">
<div style="display:none;max-height:0;overflow:hidden">${esc(say.join(" "))}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f2f4f7"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #dfe4ea;border-radius:12px">
<tr><td style="padding:22px 24px 4px;font-size:13px;color:${SOFT}"><b style="color:#0f2f57">${esc(BRAND.name)}</b> · ${esc(f.dayName)}, ${esc(clockAt(at))} IST</td></tr>
<tr><td style="padding:2px 24px 10px;font-size:21px;font-weight:600;line-height:1.3">${hello ? `${esc(hello)} here is your ${esc(label)}` : esc(title)}</td></tr>
<tr><td style="padding:0 24px 8px;font-size:15px;line-height:1.55">${say.map((s) => `<div style="padding-bottom:4px">${esc(s)}</div>`).join("") || "Nothing new since the last e-mail."}${held ? `<div style="margin-top:8px;padding:9px 12px;background:#fff6e0;border-radius:8px;font-size:13.5px">${esc(held)}</div>` : ""}</td></tr>
${parts
  .map(
    (p) => `<tr><td style="padding:14px 24px 2px"><div style="font-size:15px;font-weight:600;color:#0f2f57;padding-bottom:6px">${esc(p.title)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0">${p.rows.map((row) => `<tr>${row.map((x, i) => cell(x, i === row.length - 1)).join("")}</tr>`).join("")}</table>${p.note ? `<div style="font-size:12.5px;color:${SOFT};padding-top:6px;line-height:1.5">${esc(p.note)}</div>` : ""}</td></tr>`
  )
  .join("\n")}
${url ? `<tr><td style="padding:18px 24px 4px"><a href="${esc(url)}" style="display:inline-block;background:#0f4c9a;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 18px;border-radius:8px">Open ${esc(BRAND.name)}</a></td></tr>` : ""}
<tr><td style="padding:16px 24px 20px;font-size:12px;line-height:1.55;color:${SOFT}">${foot.map(esc).join("<br>")}</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html: html.replace(/([+−])₹/g, "$1&#8288;₹") }; // the sign stays with its amount at a line's end
}

module.exports = { compose };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./mail-facts").Facts} Facts */
/** One message kept for the mail. @typedef {{ id: number, at: number, kind: string, level: string, title: string, body: string, hot?: boolean }} Item */
/** @typedef {{ text: string, strong?: boolean, soft?: boolean, head?: boolean, right?: boolean, narrow?: boolean, color?: string, link?: string, under?: string }} Cell */
/** @typedef {{ title: string, rows: Cell[][], note: string }} Part */
/** @typedef {{ name: string, label: string, kind: string, at: number, late?: string[], url?: string, next?: string }} Options */
