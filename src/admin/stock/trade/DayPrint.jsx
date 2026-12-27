// The Retrospective's Day by day, printed or saved as PDF (28 Nov 2026, the owner: "the Day by day data in a table, printable,
// best fit on A4 … pagination, and Print prints only the displayed data … the Print button within this area … no word or data cut
// … and a PDF download").
//
// What is printed is exactly what the table shows: the days on the current page under the current filter, with the trades of
// any day that is open. The rows are laid out once on an A4 landscape sheet off screen and MEASURED, then packed onto as many
// sheets as they need — a row (and an open day with its trades) is never split across two sheets, and every cell wraps rather
// than cuts. The same sheets go to the printer and, photographed by html2canvas, into the PDF (fixed light colours; no
// box-shadow, outline or color-mix() inside, which html2canvas cannot draw). With "Hide amounts" on, the rupee figures are
// starred on paper too.
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { hideAmounts, privacyOn } from "../../privacy";
import { PAPER_MM, fitOnSheet, printPage } from "../../ux/print";
import "./day-print.css";

export const SHEET_W = 1123; // A4 landscape at 96 dpi
export const SHEET_H = 794;
// 6 Dec 2026 (the owner: a landscape PDF lost its right edge on Letter paper): the sheets are laid out for A4 as before and
// put on the part A4 and Letter share (ux/print.js), scaled to 0.89 inside these margins (day-print.css), so the PDF and the
// printout come out whole at "Actual size" on either paper.
const SHEET_MARGIN = "10mm 7mm";
const LOGO = "/drishti-512.png?v=4";
const fin = (x) => typeof x === "number" && Number.isFinite(x);
const ordinal = (n) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};
const longDay = (k) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function money(mask) {
  const m = (s) => (mask ? hideAmounts(s) : s);
  const inr = (x) => (fin(x) ? m(`${x < 0 ? "−" : ""}₹${Math.abs(x).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`) : "—");
  const signed = (x) => (fin(x) ? m(`${x > 0 ? "+" : x < 0 ? "−" : ""}₹${Math.abs(x).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`) : "—");
  return { inr, signed };
}
const tone = (x) => (fin(x) && x !== 0 ? (x > 0 ? "is-up" : "is-down") : "");

/** One day as printed rows: the day, and (when it is open) its trades. */
function DayUnit({ d, open, fmt }) {
  const { inr, signed } = fmt;
  const repeats = d.habits.filter((h) => h.repeat);
  return (
    <tbody className="dp-unit">
      <tr>
        <td>
          <b>{longDay(d.date)}</b>
          <small>{d.weekday}</small>
        </td>
        <td>{d.events.length ? d.events.map((e, i) => <em key={i} className={`dp-chip is-${e.kind}`}>{e.label}</em>) : <span className="dp-dim">—</span>}</td>
        <td className="is-num">{d.trades}</td>
        <td>
          {fin(d.peak) ? <b className="is-up">{signed(d.peak)}</b> : <span className="dp-dim">not replayed</span>}
          {d.bestTrade && (
            <small>
              max {d.bestTrade.symbol} at {d.bestTrade.clock}
            </small>
          )}
        </td>
        <td>
          <b className={tone(d.booked)}>{signed(d.booked)}</b>
          {d.lastExit && <small>last exit {d.lastExit}</small>}
        </td>
        <td className="is-num">{fin(d.capture) ? <span className={`dp-kept${d.capture >= 70 ? " is-good" : d.capture < 30 ? " is-bad" : ""}`}>{d.capture}%</span> : "—"}</td>
        <td className="is-num">{fin(d.left) && d.left > 0 ? inr(d.left) : "—"}</td>
        <td>
          {fin(d.leastLoss) ? (
            <>
              {inr(d.leastLoss)} <span className="dp-dim">vs</span> <b className="is-down">{inr(d.bookedLoss)}</b>
            </>
          ) : (
            "—"
          )}
        </td>
        <td>
          {d.habits.length ? (
            d.habits.map((h) => (
              <em key={h.id} className={`dp-hab${h.repeat ? " is-repeat" : ""}`}>
                {h.title}
                {h.repeat ? <b> ×{h.upTo}</b> : null}
              </em>
            ))
          ) : (
            <span className="dp-ok">clean</span>
          )}
          {repeats.length > 0 && <small className="dp-rep">⟲ repeating</small>}
        </td>
      </tr>
      {open && (
        <tr className="dp-detail">
          <td colSpan={9}>
            {d.tradesList && d.tradesList.length ? (
              <table className="dp-inner">
                <thead>
                  <tr>
                    <th>Stock</th>
                    <th>In → out</th>
                    <th>Best moment</th>
                    <th>Booked</th>
                    <th>Left / extra loss</th>
                    <th>What happened</th>
                    <th>Habit · which time</th>
                  </tr>
                </thead>
                <tbody>
                  {d.tradesList.map((t) => (
                    <tr key={t.id}>
                      <td>
                        <b>{t.symbol}</b> <small>{t.side === "short" ? "short" : "long"} · {t.qty}</small>
                      </td>
                      <td>
                        {t.entryClock || "—"} → {t.exitClock || "—"}
                        {fin(t.holdMin) ? <small>{t.holdMin} min</small> : null}
                      </td>
                      <td>
                        {t.best ? (
                          <>
                            <b className={tone(t.best.pnl)}>{signed(t.best.pnl)}</b>
                            <small>
                              {t.best.kind === "profit" ? "max profit" : "least loss"} at {t.best.clock || "—"}
                            </small>
                          </>
                        ) : (
                          <span className="dp-dim">not replayed</span>
                        )}
                      </td>
                      <td>
                        <b className={tone(t.booked)}>{signed(t.booked)}</b>
                      </td>
                      <td>{fin(t.left) && t.left > 0 ? `left ${inr(t.left)}` : fin(t.extraLoss) && t.extraLoss > 0 ? `${inr(t.extraLoss)} beyond the least loss` : "—"}</td>
                      <td>{t.outcomeName}</td>
                      <td>
                        {t.habits.length
                          ? t.habits.map((h) => (
                              <em key={h.id} className={`dp-hab${h.repeat ? " is-repeat" : ""}`}>
                                {h.title} · {ordinal(h.nth)}
                              </em>
                            ))
                          : <span className="dp-ok">clean</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="dp-dim">The trades of this day were not replayed (Zerodha keeps 1-minute prices for about 60 days): only what was booked is known.</p>
            )}
          </td>
        </tr>
      )}
    </tbody>
  );
}

function Head() {
  return (
    <>
      <colgroup>
        <col style={{ width: "9%" }} />
        <col style={{ width: "9%" }} />
        <col style={{ width: "4.5%" }} />
        <col style={{ width: "10.5%" }} />
        <col style={{ width: "9%" }} />
        <col style={{ width: "5%" }} />
        <col style={{ width: "6.5%" }} />
        <col style={{ width: "9.5%" }} />
        <col style={{ width: "37%" }} />
      </colgroup>
      <thead>
        <tr>
          <th>Date · day</th>
          <th>Event</th>
          <th className="is-num">Trades</th>
          <th>Best on offer · when</th>
          <th>Booked · when</th>
          <th className="is-num">Kept</th>
          <th className="is-num">Left on table</th>
          <th>Least loss vs booked loss</th>
          <th>Mistakes (× times in your record)</th>
        </tr>
      </thead>
    </>
  );
}

function Sheet({ meta, children, index, count, measuring = false }) {
  return (
    <section className={`dp-sheet${measuring ? " is-measure" : ""}`}>
      <header className="dp-hd">
        <div className="dp-hd__brand">
          <img src={LOGO} alt="" width="40" height="40" crossOrigin="anonymous" />
          <div>
            <b>
              Drishti<span>AI</span>
            </b>
            <small>AI TRADING ADVISOR</small>
          </div>
        </div>
        <div className="dp-hd__title">
          <h2>Retrospective · Day by day</h2>
          <p>{meta.line}</p>
        </div>
        <div className="dp-hd__own">
          <b>Personal trading tool of Vinay Kumar Tiwari</b>
          <small>Private · for personal use only</small>
        </div>
      </header>
      <table className="dp-table">
        <Head />
        {children}
      </table>
      <footer className="dp-ft">
        <span>Best moment = the most a trade was up while held (or the least it was down) from that day's 1-minute prices. A mistake's count is over your whole record.</span>
        <span>
          {count ? `Sheet ${index + 1} of ${count} · ` : ""}made {new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}
        </span>
      </footer>
    </section>
  );
}

/**
 * The off-screen sheets, made for one print or one PDF; calls onReady(rootElement) once they are packed.
 * @param days   the days the table shows now (this page, this filter)
 * @param open   Set of the dates that are open (their trades are printed too)
 * @param meta   { line } — the range, the filter and which rows, printed under the title
 */
export default function DayPrint({ days, open, meta, onReady }) {
  const measureRef = useRef(null);
  const rootRef = useRef(null);
  const [groups, setGroups] = useState(null);
  const fmt = money(privacyOn());

  // 1 · lay every unit out once on a full-width sheet and measure it; 2 · pack the units onto sheets, never splitting one
  useLayoutEffect(() => {
    const el = measureRef.current;
    if (!el || groups) return;
    const sheet = el.querySelector(".dp-sheet");
    const table = sheet.querySelector(".dp-table");
    const units = [...table.querySelectorAll(":scope > tbody.dp-unit")];
    const top = table.querySelector("thead").getBoundingClientRect().bottom - sheet.getBoundingClientRect().top;
    const foot = sheet.querySelector(".dp-ft").getBoundingClientRect().height;
    const pad = 22; // the sheet's bottom padding and a little air
    const room = SHEET_H - top - foot - pad;
    const out = [];
    let cur = [];
    let used = 0;
    units.forEach((u, i) => {
      const h = u.getBoundingClientRect().height;
      if (cur.length && used + h > room) {
        out.push(cur);
        cur = [];
        used = 0;
      }
      cur.push(i);
      used += h;
    });
    if (cur.length) out.push(cur);
    setGroups(out.length ? out : [[]]);
  }, [groups]);

  useEffect(() => {
    if (!groups || !rootRef.current) return undefined;
    const id = setTimeout(() => onReady && onReady(rootRef.current), 250); // the logo and fonts settle
    return () => clearTimeout(id);
  }, [groups, onReady]);

  return createPortal(
    <div className="dp-root" aria-hidden="true">
      {!groups ? (
        <div ref={measureRef}>
          <Sheet meta={meta} measuring>
            {days.map((d) => (
              <DayUnit key={d.date} d={d} open={open.has(d.date)} fmt={fmt} />
            ))}
          </Sheet>
        </div>
      ) : (
        <div ref={rootRef}>
          {groups.map((g, i) => (
            <Sheet key={i} meta={meta} index={i} count={groups.length}>
              {g.map((k) => (
                <DayUnit key={days[k].date} d={days[k]} open={open.has(days[k].date)} fmt={fmt} />
              ))}
            </Sheet>
          ))}
        </div>
      )}
    </div>,
    document.body
  );
}

/** Print the packed sheets: only they are shown while the browser's dialog is open (day-print.css).
 *  name (6 Dec 2026): the file name "Save as PDF" offers; the tab wears it while the print window is open. */
export function printSheets(done, name = "") {
  const root = document.documentElement;
  root.classList.add("dp-printing");
  // the shared sheet and the name stay until the print window closes (afterprint), or 1.5 s after it returns without saying so
  printPage({
    name,
    orientation: "landscape",
    margin: SHEET_MARGIN,
    delay: 50,
    onDone: () => {
      root.classList.remove("dp-printing");
      done && done();
    },
  });
}

/** Save the packed sheets as one A4 landscape PDF (html2canvas + jsPDF, loaded only now). */
export async function pdfSheets(root, fileName) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas"), import("jspdf")]);
  const sheets = [...root.querySelectorAll(".dp-sheet")];
  // the shared A4/Letter sheet (6 Dec 2026), landscape
  const format = [PAPER_MM.short, PAPER_MM.long];
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format, compress: true });
  for (let i = 0; i < sheets.length; i += 1) {
    const el = sheets[i];
    const c = await html2canvas(el, { scale: 2, backgroundColor: "#ffffff", useCORS: true, logging: false, width: SHEET_W, height: Math.max(SHEET_H, el.scrollHeight), windowWidth: SHEET_W });
    if (i) doc.addPage(format, "landscape");
    // as large as fits inside the margins, centred; a sheet taller than A4 (one day with very many trades) is scaled down
    // to fit, never cut
    const f = fitOnSheet(c.width, c.height, "landscape", 7);
    doc.addImage(c.toDataURL("image/jpeg", 0.93), "JPEG", f.x, f.y, f.w, f.h);
  }
  doc.setProperties({ title: String(fileName || "DrishtiAI · Retrospective · Day by day").replace(/\.pdf$/i, ""), author: "Vinay Kumar Tiwari", creator: "DrishtiAI" });
  doc.save(fileName);
  return sheets.length;
}
