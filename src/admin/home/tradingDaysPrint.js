// Printing "Trading days" on /vdesk (6 Dec 2026, the owner: "provide a print icon button which prints this section with all grid
// and all data in landscape mode with best possible data available"). Written as a page of its own in a hidden frame (the same
// way as Exit timing's print): black on white, LANDSCAPE, nothing of the app's theme or folding can hide or cut it. The sheet is
// the part A4 and Letter share (ux/print.js, 6 Dec 2026), so the saved PDF prints whole at "Actual size" on either paper.
//
//   the period chosen (in a box at the top, and in a line at the head of every table sheet)
//   the counts of the screen and more: sessions, days traded, profit / loss days, the profit-day rate, realised P&L before
//   charges, the charges, net P&L, the best and the worst day
//   every month's calendar, oldest first, each traded date carrying its net P&L (shaded as on screen, the amount written so
//   it reads without colour too); weekends and NSE holidays greyed, holidays marked H
//   month by month, and every day traded with its trades, wins, realised P&L, charges and net
//   the NSE holidays of the period, and how the figures are counted
// With "Hide amounts" on, every amount is starred on paper too. Pure: the page's HTML from the figures the section already holds.

import { hideAmounts } from "../privacy";
import { fyWords, monthWords, pageRule, periodPart, printName } from "../ux/print";

const fin = (x) => typeof x === "number" && Number.isFinite(x);
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dow = (k) => new Date(`${k}T00:00:00Z`).getUTCDay();
const dayLong = (k) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const rupees = (x) => (fin(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}₹${Math.abs(x).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—");
const plain = (x) => (fin(x) ? `₹${Math.abs(x).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—");
const tone = (x) => (fin(x) && x !== 0 ? (x > 0 ? "up" : "down") : "");

/** A day's net in a calendar cell: whole rupees, k = thousand, L = lakh ("+640", "−12.3k", "+1.25L"). */
export function cellAmount(x) {
  if (!fin(x)) return "";
  const a = Math.abs(x);
  const sign = x > 0 ? "+" : x < 0 ? "−" : "";
  const trim = (s) => s.replace(/\.0+$/, "").replace(/(\.\d*[1-9])0+$/, "$1");
  if (a < 1000) return `${sign}${Math.round(a)}`;
  if (a < 100000) return `${sign}${trim((a / 1000).toFixed(1))}k`;
  return `${sign}${trim((a / 100000).toFixed(2))}L`;
}

/** The name "Save as PDF" offers (6 Dec 2026, the owner: "the file name should be appropriate with the date range"):
 *  "DrishtiAI - Trading days - FY 2017-18 (1 Apr 2017 to 31 Mar 2018)"; the month by name for "This month", the dates alone
 *  for your own dates. */
export function daysPrintName(sel, range, today) {
  const p = periodWords(sel, range, today);
  const label = sel && sel.kind === "fy" ? fyWords(sel.y) : sel && sel.kind === "custom" ? "" : sel && sel.n === 1 ? monthWords(p.from) : p.title;
  return printName("Trading days", periodPart(label, p.from, p.to));
}

/** The period in words for the top of the page: { title, dates }. */
export function periodWords(sel, range, today) {
  const yy = (y) => String((y + 1) % 100).padStart(2, "0");
  const title = sel && sel.kind === "fy" ? `Financial year ${sel.y}-${yy(sel.y)}` : sel && sel.kind === "custom" ? "Custom dates" : sel && sel.n === 1 ? "This month" : `Last ${(sel && sel.n) || 3} months`;
  const to = range.to > today ? today : range.to;
  return { title, from: range.from, to, dates: `${dayLong(range.from)} to ${dayLong(to)}${range.to > today ? " (to date)" : ""}` };
}

const CSS = `
${pageRule("landscape", "9mm 10mm")}
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; background: #fff; color: #111; font: 10px/1.35 "Open Sans", "Segoe UI", Arial, sans-serif; }
.top { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; padding-bottom: 4px; border-bottom: 2px solid #111; }
.brand { color: #555; font-size: 9px; letter-spacing: 0.03em; }
h1 { margin: 1px 0 0; font-size: 17px; line-height: 1.2; }
h2 { margin: 12px 0 5px; font-size: 12.5px; break-after: avoid; }
.printed { color: #555; font-size: 9px; text-align: right; white-space: nowrap; }
.period { display: grid; grid-template-columns: max-content 1fr; gap: 2px 14px; margin: 7px 0; padding: 6px 10px; border: 1px solid #999; border-left: 5px solid #111; background: #f3f3f3; break-inside: avoid; }
.period dt { color: #444; font-weight: 600; }
.period dd { margin: 0; }
.period dd.main { font-size: 12.5px; font-weight: 700; }
.kpis { display: grid; grid-template-columns: repeat(5, 1fr); margin: 0 0 6px; border: 1px solid #bbb; break-inside: avoid; }
.kpis div { padding: 4px 8px; border-left: 1px solid #ddd; border-top: 1px solid #ddd; }
.kpis div:nth-child(5n + 1) { border-left: 0; }
.kpis div:nth-child(-n + 5) { border-top: 0; }
.kpis div > span { display: block; color: #555; font-size: 8px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; }
.kpis b { display: block; font-size: 12.5px; }
.kpis small { display: block; color: #555; font-size: 8.5px; }
.up { color: #1b5e20; }
.down { color: #b71c1c; }
.months { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px 10px; }
.month { break-inside: avoid; page-break-inside: avoid; }
.month h3 { display: flex; justify-content: space-between; gap: 6px; margin: 0 0 2px; font-size: 10.5px; }
.month h3 small { color: #444; font-size: 8.5px; font-weight: 400; white-space: nowrap; }
.grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 1px; }
.wd { color: #555; font-size: 7.5px; font-weight: 600; text-align: center; }
.c { position: relative; height: 22px; padding: 1px 2px; border: 1px solid #e3e3e3; background: #fff; overflow: hidden; }
.c .n { display: block; font-size: 7.5px; line-height: 1.1; color: #333; }
.c .v { display: block; font-size: 8px; font-weight: 700; line-height: 1.25; text-align: right; white-space: nowrap; }
.off { background: #f1f1f1; border-color: #f1f1f1; }
.c.off .n { color: #888; }
.hol { background: #e6e6e6; border-color: #d6d6d6; }
.c.hol .n::after { content: " H"; font-weight: 700; color: #555; }
.c.out { border-color: transparent; background: #fff; }
.c.out .n { color: #c8c8c8; }
.c.later .n { color: #aaa; }
.c.flat { background: #fafafa; border-color: #bbb; }
.u1 { background: #e3f4e6; border-color: #c4e8cb; } .u2 { background: #c4e8cb; border-color: #a6dbb2; } .u3 { background: #8fd19c; border-color: #6fc37f; } .u4 { background: #2e7d32; border-color: #2e7d32; }
.d1 { background: #fde4e3; border-color: #f8c4c1; } .d2 { background: #f8c4c1; border-color: #f2a6a1; } .d3 { background: #ef8f8a; border-color: #e57373; } .d4 { background: #c62828; border-color: #c62828; }
.c.u4 .n, .c.u4 .v, .c.d4 .n, .c.d4 .v { color: #fff; }
.legend { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; margin: 7px 0 0; color: #444; font-size: 8.5px; break-inside: avoid; }
.legend i { display: inline-block; width: 16px; height: 10px; border: 1px solid #ccc; vertical-align: middle; }
.legend .sep { margin-left: 10px; }
table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
thead { display: table-header-group; }
tr { break-inside: avoid; page-break-inside: avoid; }
th, td { padding: 3px 6px; border: 1px solid #c4c4c4; text-align: right; vertical-align: top; }
thead th { background: #e9e9e9; font-weight: 700; line-height: 1.25; }
thead tr.cap th { background: #fff; color: #444; font-weight: 400; font-size: 8.5px; text-align: left; border-left: 0; border-right: 0; border-top: 0; }
th:first-child, td:first-child { text-align: left; }
td.wd2 { text-align: left; color: #444; }
tbody tr:nth-child(even) td { background: #f7f7f7; }
tfoot td, tr.total td { background: #ececec; font-weight: 700; border-top: 2px solid #111; }
.notes { margin-top: 10px; padding-top: 6px; border-top: 1px solid #999; color: #333; font-size: 9px; break-inside: avoid; }
.notes p { margin: 0 0 3px; }
.notes b { color: #111; }
table.days th, table.days td { padding: 2px 6px; font-size: 9.5px; }
th.wd2 { text-align: left; }
`;

/**
 * The print page. Every figure is the section's own: the journal's days (net, gross, charges, trades, wins), the NSE holidays
 * and the counts. @param o { sel, range, today, days, holidays: Map, counts, nse, at, hide }
 */
export function daysPrintHtml({ sel, range, today, days = [], holidays = new Map(), counts, nseNote = "", at = "", hide = false, fileName = "" }) {
  const m = (s) => (hide ? hideAmounts(s) : s);
  const p = periodWords(sel, range, today);
  const inside = days.filter((d) => d.date >= p.from && d.date <= p.to).sort((a, b) => (a.date < b.date ? -1 : 1));
  const byDay = new Map(inside.map((d) => [d.date, d]));
  // shades as on screen: by a day's size against the period's large days (95th percentile)
  const abs = inside.map((d) => d.net).filter((x) => fin(x) && x !== 0).map(Math.abs).sort((a, b) => a - b);
  const scale = abs.length ? abs[Math.min(abs.length - 1, Math.floor(abs.length * 0.95))] || abs[abs.length - 1] : 0;
  const level = (v) => {
    if (!fin(v) || v === 0 || !scale) return 0;
    const r = Math.abs(v) / scale;
    return r <= 0.25 ? 1 : r <= 0.5 ? 2 : r <= 0.75 ? 3 : 4;
  };
  const sum = (list, f) => list.reduce((a, x) => a + (fin(f(x)) ? f(x) : 0), 0);
  const gross = sum(inside, (d) => d.gross);
  const charges = sum(inside, (d) => d.charges);
  const trades = sum(inside, (d) => d.trades);
  const c = counts || { sessions: 0, traded: inside.length, green: 0, red: 0, net: sum(inside, (d) => d.net), best: null, worst: null };
  const rate = c.traded ? `${Math.round((c.green / c.traded) * 100)}%` : "—";
  const kpi = (label, value, cls = "", sub = "") => `<div><span>${label}</span><b class="${cls}">${value}</b>${sub ? `<small>${sub}</small>` : ""}</div>`;
  const kpis = [
    kpi("NSE sessions", c.sessions),
    kpi("Days you traded", c.traded, "", `${trades} trade${trades === 1 ? "" : "s"}`),
    kpi("Profit days", c.green, "up"),
    kpi("Loss days", c.red, "down", c.flat ? `${c.flat} flat` : ""),
    kpi("Profit-day rate", rate),
    kpi("Realised P&amp;L", m(c.traded ? rupees(gross) : "—"), tone(gross), "before charges"),
    kpi("Charges &amp; taxes", m(c.traded ? plain(charges) : "—")),
    kpi("Net realised P&amp;L", m(c.traded ? rupees(c.net) : "—"), tone(c.net), "after charges"),
    kpi("Best day", m(c.best ? rupees(c.best.net) : "—"), c.best ? tone(c.best.net) : "", c.best ? dayLong(c.best.date) : ""),
    kpi("Worst day", m(c.worst ? rupees(c.worst.net) : "—"), c.worst ? tone(c.worst.net) : "", c.worst ? dayLong(c.worst.date) : ""),
  ].join("");

  // the months, oldest first (a year reads April to March), each date in a Sunday-first week
  const monthKeys = [];
  let yy0 = Number(p.from.slice(0, 4));
  let mm0 = Number(p.from.slice(5, 7));
  while (`${yy0}-${String(mm0).padStart(2, "0")}` <= range.to.slice(0, 7) && monthKeys.length < 240) {
    monthKeys.push(`${yy0}-${String(mm0).padStart(2, "0")}`);
    mm0 += 1;
    if (mm0 > 12) {
      mm0 = 1;
      yy0 += 1;
    }
  }
  const monthRows = [];
  const cal = monthKeys
    .map((key) => {
      const y = Number(key.slice(0, 4));
      const mo = Number(key.slice(5, 7));
      const len = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      const list = inside.filter((d) => d.date.startsWith(key));
      let sessions = 0;
      const cells = [];
      for (let i = 0; i < dow(`${key}-01`); i += 1) cells.push('<span class="c out"></span>');
      for (let dd = 1; dd <= len; dd += 1) {
        const k = `${key}-${String(dd).padStart(2, "0")}`;
        const x = byDay.get(k);
        const isOut = k < range.from || k > range.to;
        const weekend = dow(k) % 6 === 0;
        const hol = !weekend && holidays.has(k);
        if (!isOut && !weekend && !hol && k <= p.to) sessions += 1;
        let cls = "c";
        if (isOut) cls += " out";
        else if (x) cls += x.net > 0 ? ` u${level(x.net)}` : x.net < 0 ? ` d${level(x.net)}` : " flat";
        else if (hol) cls += " hol";
        else if (weekend) cls += " off";
        if (!isOut && k > today) cls += " later";
        const title = x ? ` title="${esc(`${dayLong(k)}: net ${m(rupees(x.net))}, ${x.trades} trade${x.trades === 1 ? "" : "s"}`)}"` : hol ? ` title="${esc(`NSE holiday: ${holidays.get(k)}`)}"` : "";
        cells.push(`<span class="${cls}"${title}><span class="n">${dd}</span>${x && !isOut ? `<span class="v">${hide ? "•••" : cellAmount(x.net)}</span>` : ""}</span>`);
      }
      const net = sum(list, (d) => d.net);
      const green = list.filter((d) => d.net > 0).length;
      const red = list.filter((d) => d.net < 0).length;
      monthRows.push({ key, label: `${MONTHS[mo - 1]} ${y}`, sessions, traded: list.length, green, red, trades: sum(list, (d) => d.trades), gross: sum(list, (d) => d.gross), charges: sum(list, (d) => d.charges), net });
      const head = list.length ? `${list.length} day${list.length === 1 ? "" : "s"} · <b class="${tone(net)}">${m(rupees(net))}</b>` : "no trades";
      return `<div class="month"><h3>${MONTHS[mo - 1]} ${y}<small>${head}</small></h3><div class="grid">${WD.map((w) => `<span class="wd">${w.slice(0, 2)}</span>`).join("")}${cells.join("")}</div></div>`;
    })
    .join("");
  const legend = `<div class="legend"><span>Loss</span>${[4, 3, 2, 1].map((l) => `<i class="d${l}"></i>`).join("")}${[1, 2, 3, 4].map((l) => `<i class="u${l}"></i>`).join("")}<span>Profit</span><span class="sep">Each traded date shows its net P&amp;L in rupees (k = thousand, L = lakh), deeper for a bigger day.</span><span class="sep"><i class="off"></i> weekend</span><span><i class="hol"></i> NSE holiday (H)</span></div>`;

  const line = `Trading days · ${esc(p.title)} · ${esc(p.dates)}`;
  const mHead = ["Month", "NSE sessions", "Days traded", "Profit days", "Loss days", "Trades", "Realised P&amp;L", "Charges", "Net P&amp;L"];
  const mBody = monthRows
    .map((r) => `<tr><td>${r.label}</td><td>${r.sessions}</td><td>${r.traded || "—"}</td><td class="up">${r.green || "—"}</td><td class="down">${r.red || "—"}</td><td>${r.trades || "—"}</td><td class="${tone(r.gross)}">${r.traded ? m(rupees(r.gross)) : "—"}</td><td>${r.traded ? m(plain(r.charges)) : "—"}</td><td class="${tone(r.net)}"><b>${r.traded ? m(rupees(r.net)) : "—"}</b></td></tr>`)
    .join("");
  const mFoot = `<tr class="total"><td>Total · ${monthRows.length} month${monthRows.length === 1 ? "" : "s"}</td><td>${c.sessions}</td><td>${c.traded}</td><td class="up">${c.green}</td><td class="down">${c.red}</td><td>${trades}</td><td class="${tone(gross)}">${m(rupees(gross))}</td><td>${m(plain(charges))}</td><td class="${tone(c.net)}">${m(rupees(c.net))}</td></tr>`;
  const dHead = ["Date", "Day", "Trades", "Won", "Realised P&amp;L", "Charges", "Net P&amp;L"];
  const dBody = inside
    .map((d) => `<tr><td>${dayLong(d.date)}</td><td class="wd2">${WD[dow(d.date)]}</td><td>${fin(d.trades) ? d.trades : "—"}</td><td>${fin(d.wins) ? d.wins : "—"}</td><td class="${tone(d.gross)}">${m(rupees(d.gross))}</td><td>${m(plain(d.charges))}</td><td class="${tone(d.net)}"><b>${m(rupees(d.net))}</b></td></tr>`)
    .join("");
  const dFoot = `<tr class="total"><td>Total · ${inside.length} day${inside.length === 1 ? "" : "s"}</td><td></td><td>${trades}</td><td>${sum(inside, (d) => d.wins) || "—"}</td><td class="${tone(gross)}">${m(rupees(gross))}</td><td>${m(plain(charges))}</td><td class="${tone(c.net)}">${m(rupees(c.net))}</td></tr>`;
  const hols = [...holidays.entries()].filter(([k]) => k >= p.from && k <= range.to).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const holText = hols.length ? hols.map(([k, n]) => `${dayLong(k)} (${esc(n)})`).join(" · ") : "none on a weekday";

  return `<!doctype html><html lang="en-IN"><head><meta charset="utf-8"><title>${esc(fileName || `Trading days - ${p.title} - ${p.dates}`)}</title><style>${CSS}</style></head><body>
<div class="top"><div><div class="brand">DrishtiAI · AI Trading Advisor</div><h1>Trading days</h1></div><div class="printed">Printed ${esc(at)}</div></div>
<dl class="period">
<dt>Period</dt><dd class="main">${esc(p.title)}</dd>
<dt>Dates</dt><dd>${esc(p.dates)}</dd>
<dt>Counted</dt><dd>Your journal: each trade on the day it was closed, as in Zerodha’s P&amp;L · ${inside.length} day${inside.length === 1 ? "" : "s"} traded</dd>
</dl>
<div class="kpis">${kpis}</div>
<h2>Every month, day by day</h2>
<div class="months">${cal}</div>
${legend}
<h2>Month by month</h2>
<table><thead><tr class="cap"><th colspan="${mHead.length}">${line}</th></tr><tr>${mHead.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${mBody}${mFoot}</tbody></table>
<h2>Every day you traded</h2>
${inside.length ? `<table class="days"><thead><tr class="cap"><th colspan="${dHead.length}">${line}</th></tr><tr>${dHead.map((h, i) => `<th${i === 1 ? ' class="wd2"' : ""}>${h}</th>`).join("")}</tr></thead><tbody>${dBody}${dFoot}</tbody></table>` : "<p>No trade was closed in this period.</p>"}
<section class="notes">
<p><b>NSE holidays in this period:</b> ${holText}.</p>
<p><b>How it is counted.</b> Net P&amp;L is after charges; realised P&amp;L is before them. A day counts once, on the day its trades were closed.${p.from < "2020-07-01" ? " Charges before July 2020 are an estimate at today’s rates unless that year’s Console ledger was matched in the Journal (Day book → Match with Zerodha Console)." : ""}</p>
${nseNote ? `<p><b>NSE sessions.</b> ${esc(nseNote)}</p>` : ""}
</section>
</body></html>`;
}
