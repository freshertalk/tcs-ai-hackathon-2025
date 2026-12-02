// Printing "Exit timing, day by day" (3 Dec 2026, the owner: "a print icon … proper table … visible in print preview, save to
// PDF"). The table is written as a page of its own in a hidden frame and that frame is printed, so nothing of the app's dark
// theme, cards or scrolling can hide or cut it: black on white, A4 landscape, the headings repeated on every sheet, every day
// that matches the filter (not only the page on screen). With "Hide amounts" on, the rupees are starred on paper too.

import { hideAmounts } from "../privacy";

const fin = (x) => typeof x === "number" && Number.isFinite(x);
const inr = (x) => (fin(x) ? `${x < 0 ? "−" : ""}₹${Math.abs(x).toLocaleString("en-IN", { maximumFractionDigits: 0 })}` : "—");
const signed = (x) => (fin(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}₹${Math.abs(x).toLocaleString("en-IN", { maximumFractionDigits: 0 })}` : "—");
const tone = (x) => (fin(x) && x !== 0 ? (x > 0 ? "up" : "down") : "");
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const dayLong = (k) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const CSS = `
@page { size: A4 landscape; margin: 10mm; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; background: #fff; color: #111; font: 11px/1.4 "Open Sans", "Segoe UI", Arial, sans-serif; }
h1 { margin: 0 0 2px; font-size: 16px; }
p { margin: 0 0 8px; color: #444; }
table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
thead { display: table-header-group; }
tr { break-inside: avoid; page-break-inside: avoid; }
th, td { padding: 4px 6px; border: 1px solid #bbb; text-align: right; vertical-align: top; }
th { background: #f0f0f0; font-weight: 600; }
td.l, th.l { text-align: left; }
small { display: block; color: #555; font-size: 9.5px; }
.up { color: #1b6e24; }
.down { color: #a8231c; }
tr.total td { border-top: 2px solid #333; background: #f6f6f6; font-weight: 700; }
tr.total small { font-weight: 400; }
.cost { margin-top: 10px; padding: 8px 10px; border: 1px solid #a8231c; border-left-width: 5px; color: #111; font-size: 13px; break-inside: avoid; }
.cost b { color: #a8231c; font-size: 16px; }
`;

/** The whole print page, as HTML. Pure, for the tests. */
export function printHtml({ days, sum, range, filter, at, hide = false }) {
  const m = (s) => (hide ? hideAmounts(s) : s);
  const money = (x) => esc(m(inr(x)));
  const plus = (x) => esc(m(signed(x)));
  const rows = days
    .map(
      (d) => `<tr>
<td class="l"><b>${esc(dayLong(d.date))}</b><small>${esc(d.weekday)}</small></td>
<td class="l">${d.events.length ? d.events.map((e) => esc(e.label)).join("<br>") : "—"}</td>
<td>${esc(d.trades)}</td>
<td>${fin(d.peak) ? `<span class="up">${plus(d.peak)}</span>` : "not replayed"}${d.bestTrade ? `<small>${esc(d.bestTrade.symbol)} at ${esc(d.bestTrade.clock)}</small>` : ""}</td>
<td><span class="${tone(d.booked)}">${plus(d.booked)}</span>${d.lastExit ? `<small>last exit ${esc(d.lastExit)}</small>` : ""}</td>
<td>${fin(d.capture) ? `${esc(d.capture)}%` : "—"}</td>
<td>${fin(d.left) && d.left > 0 ? money(d.left) : "—"}</td>
<td>${fin(d.leastLoss) ? `${money(d.leastLoss)} vs <span class="down">${money(d.bookedLoss)}</span>` : fin(d.extraLoss) && d.extraLoss > 0 ? "" : "—"}${fin(d.extraLoss) && d.extraLoss > 0 ? `<small>${money(d.extraLoss)} extra loss</small>` : ""}</td>
</tr>`
    )
    .join("");
  // the totals are an ordinary last row: a table foot would be printed again on every sheet
  const total = `<tr class="total">
<td class="l">Total<small>${sum.days} day${sum.days === 1 ? "" : "s"}</small></td>
<td></td>
<td>${sum.trades}</td>
<td><span class="up">${sum.replayed ? plus(sum.peak) : "—"}</span><small>${sum.replayed} replayed</small></td>
<td><span class="${tone(sum.booked)}">${plus(sum.booked)}</span><small>net</small></td>
<td></td>
<td><span class="down">${money(sum.left)}</span><small>not exited in time</small></td>
<td>${sum.leastDays ? `${money(sum.leastLoss)} vs ${money(sum.bookedLoss)}<br>` : ""}<span class="down">${money(sum.extra)}</span><small>extra loss from late exits</small></td>
</tr>`;
  const name = `Exit timing ${range}`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(name)}</title><style>${CSS}</style></head><body>
<h1>Exit timing, day by day</h1>
<p>${esc(range)} · ${esc(filter)} · ${days.length} day${days.length === 1 ? "" : "s"} · printed ${esc(at)}</p>
<table><thead><tr><th class="l">Date · day</th><th class="l">Event</th><th>Trades</th><th>Best on offer · when</th><th>Booked · when</th><th>Kept</th><th>Left on table</th><th>Least loss vs booked</th></tr></thead>
<tbody>${rows}${total}</tbody></table>
<div class="cost">Not exiting on time cost <b>${money(sum.late)}</b> — ${money(sum.left)} of profit left on the table + ${money(sum.extra)} of extra loss.</div>
</body></html>`;
}

/** Print a page of HTML from a hidden frame (Print, or Save as PDF from the same window). The frame is removed afterwards. */
export function printInFrame(html, doc = document) {
  doc.querySelectorAll("iframe[data-rd-print]").forEach((f) => f.remove());
  const frame = doc.createElement("iframe");
  frame.setAttribute("data-rd-print", "");
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("tabindex", "-1");
  // off screen rather than hidden: some browsers print a hidden frame blank
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:1120px;height:790px;border:0;";
  doc.body.appendChild(frame);
  const win = frame.contentWindow;
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.addEventListener("afterprint", () => setTimeout(() => frame.remove(), 500));
  setTimeout(() => {
    win.focus();
    win.print();
  }, 150);
  return frame;
}
