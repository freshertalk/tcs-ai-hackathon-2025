// Printing "Exit timing, day by day" (3 Dec 2026, the owner: "a print icon … proper table … visible in print preview, save to
// PDF"). The table is written as a page of its own in a hidden frame and that frame is printed, so nothing of the app's dark
// theme, cards or scrolling can hide or cut it: black on white, A4 (portrait since 6 Dec 2026), the headings repeated on every sheet, every day
// that matches the filter (not only the page on screen). With "Hide amounts" on, the rupees are starred on paper too.

import { hideAmounts } from "../privacy";
import { nameTab, pageRule, paperPx } from "../ux/print";

const fin = (x) => typeof x === "number" && Number.isFinite(x);
const inr = (x) => (fin(x) ? `${x < 0 ? "−" : ""}₹${Math.abs(x).toLocaleString("en-IN", { maximumFractionDigits: 0 })}` : "—");
const signed = (x) => (fin(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}₹${Math.abs(x).toLocaleString("en-IN", { maximumFractionDigits: 0 })}` : "—");
const tone = (x) => (fin(x) && x !== 0 ? (x > 0 ? "up" : "down") : "");
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const dayLong = (k) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

// 6 Dec 2026 (the owner: "best for Print Perspective; the filtered time duration, Month, Year … must be displayed on top when giving
// print"): A4 portrait, the period chosen in a box at the top and again in a line at the head of every sheet, the six columns of
// the screen with a one-line description under each heading, a row of totals at a glance, and how to read each column at the end.
// The sheet (6 Dec 2026): the part A4 and Letter share (ux/print.js), so the saved PDF prints whole at "Actual size" on either.
const CSS = `
${pageRule("portrait", "12mm 10mm")}
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; background: #fff; color: #111; font: 10.5px/1.4 "Open Sans", "Segoe UI", Arial, sans-serif; }
.top { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; padding-bottom: 5px; border-bottom: 2px solid #111; }
.brand { color: #555; font-size: 9.5px; letter-spacing: 0.03em; }
h1 { margin: 1px 0 0; font-size: 18px; line-height: 1.2; }
.printed { color: #555; font-size: 9.5px; text-align: right; white-space: nowrap; }
.period { display: grid; grid-template-columns: max-content 1fr; gap: 3px 14px; margin: 8px 0; padding: 8px 10px; border: 1px solid #999; border-left: 5px solid #111; background: #f3f3f3; break-inside: avoid; }
.period dt { color: #444; font-weight: 600; }
.period dd { margin: 0; }
.period dd.main { font-size: 13px; font-weight: 700; }
.kpis { display: grid; grid-template-columns: repeat(7, 1fr); margin: 0 0 10px; border: 1px solid #bbb; break-inside: avoid; }
.kpis div { padding: 5px 8px; border-left: 1px solid #ddd; }
.kpis div:first-child { border-left: 0; }
.kpis div > span { display: block; color: #555; font-size: 8.5px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; }
.kpis b { display: block; font-size: 13px; }
table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
thead { display: table-header-group; }
tr { break-inside: avoid; page-break-inside: avoid; }
th, td { padding: 4px 6px; border: 1px solid #c4c4c4; text-align: right; vertical-align: top; }
thead th { background: #e9e9e9; font-weight: 700; line-height: 1.25; }
thead th small { font-weight: 400; }
thead tr.cap th { padding: 0 0 3px; border: 0; background: #fff; color: #555; font-size: 9px; font-weight: 400; text-align: left; }
td.l, th.l { text-align: left; }
tbody tr:nth-child(even) td { background: #f8f8f8; }
small { display: block; color: #555; font-size: 9px; }
small.net { color: #222; font-size: 9.5px; font-weight: 600; }
.ev { display: inline-block; margin-left: 4px; padding: 0 4px; border: 1px solid #999; border-radius: 2px; color: #333; font-size: 8.5px; }
.dim { color: #666; }
.up { color: #1b6e24; }
.down { color: #a8231c; }
tbody tr.total td { border-top: 2px solid #111; background: #e9e9e9; font-weight: 700; }
tr.total small { font-weight: 400; }
.cost { margin-top: 10px; padding: 7px 10px; border: 1px solid #a8231c; border-left-width: 5px; font-size: 11.5px; break-inside: avoid; }
.cost b { color: #a8231c; font-size: 15px; }
.cost small { margin-top: 2px; font-size: 9.5px; }
.notes { margin-top: 10px; break-inside: avoid; }
.notes h2 { margin: 0 0 4px; font-size: 11px; }
.notes dl { display: grid; grid-template-columns: max-content 1fr; gap: 2px 12px; margin: 0; font-size: 9.5px; }
.notes dt { font-weight: 700; }
.notes dd { margin: 0; color: #333; }
`;

/** The headings of the printed table: a name and one line under it, as on the screen. */
const HEAD = [
  ["Day", "date · event", "l"],
  ["Trades", "count", ""],
  ["Best possible", "at each trade’s peak", ""],
  ["Booked", "P&L before charges · net below", ""],
  ["Kept", "of best possible", ""],
  ["Cost of late exit", "given back + extra loss", ""],
];

/** The whole print page, as HTML. Pure, for the tests. `period`: { title, dates } (6 Dec 2026); `range` alone still prints.
 *  `fileName` (6 Dec 2026): the page's title, the name "Save as PDF" offers (exitPrintName()). */
export function printHtml({ days, sum, period = null, range = "", filter, at, hide = false, fileName = "" }) {
  const m = (s) => (hide ? hideAmounts(s) : s);
  const money = (x) => esc(m(inr(x)));
  const plus = (x) => esc(m(signed(x)));
  const pTitle = period ? period.title : range;
  const pDates = period ? period.dates : "";
  const cost = (left, extra, least) => {
    const l = fin(left) && left > 0 ? left : 0;
    const e = fin(extra) && extra > 0 ? extra : 0;
    if (!l && !e) return `<span class="dim">—</span>`;
    const why = l && e ? `${money(l)} given back + ${money(e)} extra loss` : l ? "profit given back" : `extra loss${fin(least) ? ` (could have been ${money(least)})` : ""}`;
    return `<span class="down">${money(l + e)}</span><small>${why}</small>`;
  };
  // Booked (11 Dec 2026): the P&L before charges and taxes, the net under it, then the charges and the last exit
  const booked = (gross, net, charges, last = "") => {
    const g = fin(gross) ? gross : net;
    const c = fin(charges) && Math.abs(charges) >= 0.5 ? charges : null;
    const tail = [c != null ? `${money(c)} charges` : "", last ? `last exit ${esc(last)}` : ""].filter(Boolean).join(" · ");
    return `<span class="${tone(g)}">${plus(g)}</span><small class="net">Net <span class="${tone(net)}">${plus(net)}</span></small>${tail ? `<small>${tail}</small>` : ""}`;
  };
  const rows = days
    .map(
      (d) => `<tr>
<td class="l"><b>${esc(dayLong(d.date))}</b><small>${esc(String(d.weekday || "").slice(0, 3))}${d.events.map((e) => `<span class="ev">${esc(e.label)}</span>`).join("")}</small></td>
<td>${esc(d.trades)}</td>
<td>${fin(d.peak) ? (d.peak > 0 ? `<span class="up">${plus(d.peak)}</span>` : "₹0") : `<span class="dim">not replayed</span>`}${d.bestTrade ? `<small>${esc(d.bestTrade.symbol)} at ${esc(d.bestTrade.clock)}</small>` : fin(d.peak) && d.peak <= 0 ? "<small>never in profit</small>" : ""}</td>
<td>${booked(d.gross, d.booked, d.charges, d.lastExit)}</td>
<td>${fin(d.capture) ? `${esc(d.capture)}%` : `<span class="dim">—</span>`}</td>
<td>${cost(d.left, d.extraLoss, d.leastLoss)}</td>
</tr>`
    )
    .join("");
  // the totals are an ordinary last row: a table foot would be printed again on every sheet
  const total = `<tr class="total">
<td class="l">Total<small>${sum.days} day${sum.days === 1 ? "" : "s"}</small></td>
<td>${sum.trades}</td>
<td><span class="up">${sum.replayed ? plus(sum.peak) : "—"}</span>${sum.replayed < sum.days ? `<small>${sum.replayed} of ${sum.days} days replayed</small>` : ""}</td>
<td>${booked(sum.gross, sum.booked, sum.charges)}</td>
<td>${fin(sum.kept) ? `${sum.kept}%` : "—"}</td>
<td>${cost(sum.left, sum.extra)}</td>
</tr>`;
  const kpis = [
    ["Days", esc(sum.days)],
    ["Trades", esc(sum.trades)],
    ["Best possible", sum.replayed ? `<span class="up">${plus(sum.peak)}</span>` : "—"],
    ["Booked P&L", `<span class="${tone(fin(sum.gross) ? sum.gross : sum.booked)}">${plus(fin(sum.gross) ? sum.gross : sum.booked)}</span>`],
    ["Net P&L", `<span class="${tone(sum.booked)}">${plus(sum.booked)}</span>`],
    ["Kept", fin(sum.kept) ? `${sum.kept}%` : "—"],
    ["Cost of late exit", `<span class="down">${money(sum.late)}</span>`],
  ]
    .map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`)
    .join("");
  const name = fileName || `Exit timing - ${pTitle}${pDates ? ` - ${pDates}` : ""}`;
  const line = `Exit timing, day by day · ${esc(pTitle)}${pDates ? ` · ${esc(pDates)}` : ""} · ${esc(filter)}`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(name)}</title><style>${CSS}</style></head><body>
<header class="top"><div><div class="brand">DrishtiAI · AI Trading Advisor</div><h1>Exit timing, day by day</h1></div><div class="printed">Printed ${esc(at)}</div></header>
<dl class="period">
<dt>Period</dt><dd class="main">${esc(pTitle)}</dd>
${pDates ? `<dt>Dates</dt><dd>${esc(pDates)}</dd>` : ""}
<dt>Days shown</dt><dd>${esc(filter)} · ${days.length} day${days.length === 1 ? "" : "s"}</dd>
</dl>
<div class="kpis">${kpis}</div>
<table><thead><tr class="cap"><th colspan="${HEAD.length}">${line}</th></tr><tr>${HEAD.map(([n, l, c]) => `<th${c ? ` class="${c}"` : ""}>${n}<small>${l}</small></th>`).join("")}</tr></thead>
<tbody>${rows}${total}</tbody></table>
<div class="cost">Exiting late cost you <b>${money(sum.late)}</b><small>${money(sum.left)} of profit given back after the best moment + ${money(sum.extra)} of extra loss on losing trades${sum.leastDays ? ` (they booked ${money(sum.bookedLoss)}; the smallest loss on offer was ${money(sum.leastLoss)})` : ""}.</small></div>
<section class="notes"><h2>How to read this table</h2><dl>
<dt>Best possible</dt><dd>What each trade was up at its best moment while you held it, added up for the day. Replayed on Zerodha’s 1-minute prices: the last 60 days by themselves, older days with the Replay button on the page; until then a day shows “not replayed”.</dd>
<dt>Booked</dt><dd>The day’s profit or loss before charges and taxes, so it compares straight with Best possible. “Net” under it is what reached your account after the charges; “last exit” is the time of the day’s last exit.</dd>
<dt>Kept</dt><dd>The profit you booked as a share of the best possible.</dd>
<dt>Cost of late exit</dt><dd>Profit given back after the best moment, plus loss beyond the smallest loss a losing trade showed.</dd>
</dl></section>
</body></html>`;
}

/**
 * Print a page of HTML from a hidden frame (Print, or Save as PDF from the same window). The frame is removed afterwards.
 * size: the frame's own size before printing (the shared A4/Letter sheet, portrait by default; Trading days prints
 * landscape, 6 Dec 2026).
 * name (6 Dec 2026): the file name "Save as PDF" offers. Chrome names the file after the tab, not the frame, so the tab's
 * title wears it while the print window is open (and the frame's, for browsers that read the frame's).
 */
export function printInFrame(html, doc = document, size = paperPx("portrait"), name = "") {
  doc.querySelectorAll("iframe[data-rd-print]").forEach((f) => f.remove());
  const frame = doc.createElement("iframe");
  frame.setAttribute("data-rd-print", "");
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("tabindex", "-1");
  // off screen rather than hidden: some browsers print a hidden frame blank
  frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${size.width}px;height:${size.height}px;border:0;`;
  doc.body.appendChild(frame);
  const win = frame.contentWindow;
  win.document.open();
  win.document.write(html);
  win.document.close();
  if (name) win.document.title = name;
  const restore = nameTab(name, doc);
  let fallback = null;
  win.addEventListener("afterprint", () => {
    clearTimeout(fallback);
    restore();
    setTimeout(() => frame.remove(), 500);
  });
  setTimeout(() => {
    win.focus();
    win.print();
    fallback = setTimeout(restore, 1500); // browsers that never say the print window closed
  }, 150);
  return frame;
}
