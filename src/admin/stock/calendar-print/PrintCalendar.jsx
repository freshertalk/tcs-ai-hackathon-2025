// Calendar → Print (28 Nov 2026, the owner: "print monthly (this month), yearly or a chosen month … the trading holidays, major
// events and expiries … one page for one month, the year consolidated in a smaller view … personalised with DrishtiAI … save
// each page as PDF, JPG, PNG, print … not sharable, this is private").
//
// Everything is drawn here and saved to this device only: printing uses the browser's own dialog, and the PDF, PNG and JPG are made
// in the page itself (html2canvas + jsPDF, loaded only when asked). No link is made and nothing is uploaded. The data is
// /api/admin/calendar/year (server/calendar-print.js): NSE's closures, every expiry, month-ends and your own events.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../../api";
import { snack } from "../../ux/snack";
import { PAPER_MM, fitOnSheet, monthWords, periodPart, printName, printPage } from "../../ux/print";
import { everyVisible } from "../../visible";
import { MiniMonth, MonthPage, MONTHS, PAGE_H, PAGE_W, YearPage, entriesOf, KINDS } from "./Pages";
import "./print-calendar.css";

const SCOPES = [
  { id: "month", label: "This month", tip: "The current month on one page." },
  { id: "pick", label: "Pick a month", tip: "Any month of any year from 2014." },
  { id: "year12", label: "Whole year · 12 pages", tip: "Every month of the year, one page each." },
  { id: "glance", label: "Year at a glance", tip: "The whole year on one page." },
];

export function useYear(year) {
  const [s, setS] = useState({ data: null, error: "" });
  const [asked, ask] = useState(0); // read again on a press
  useEffect(() => {
    let alive = true;
    setS((p) => ({ data: p.data && p.data.year === year ? p.data : null, error: "" }));
    const read = () =>
      api(`/api/admin/calendar/year?year=${year}`)
        .then((d) => alive && setS({ data: d, error: "" }))
        .catch((e) => alive && setS((p) => ({ data: p.data, error: p.data ? "" : e.message || "The calendar could not be read." })));
    read();
    // NSE's holiday list or the exchanges' expiry list changed: the pages are made again at once (28 Nov 2026)
    const stop = everyVisible(read, 30 * 60000, { topics: ["holidays", "expiry", "daycal"], catchUp: false });
    return () => {
      alive = false;
      if (stop) stop();
    };
  }, [year, asked]);
  return { ...s, reload: () => ask((n) => n + 1) };
}

/**
 * The years the calendar can be made for, from the server (28 Nov 2026, the owner: "built by itself for every next year once NSE's
 * holiday list is available"): the day NSE publishes a new year, it is in this list — read again the moment the server's copy of
 * NSE's list changes — with no change to the code.
 */
function useYears(fallbackMax) {
  const [d, setD] = useState(null);
  useEffect(() => {
    let alive = true;
    const read = () =>
      api("/api/admin/calendar/years")
        .then((x) => alive && setD(x))
        .catch(() => {});
    read();
    const stop = everyVisible(read, 30 * 60000, { topics: ["holidays"], catchUp: false });
    return () => {
      alive = false;
      if (stop) stop();
    };
  }, []);
  const list = d && Array.isArray(d.years) && d.years.length ? d.years : Array.from({ length: fallbackMax - 2014 + 1 }, (_, i) => ({ year: fallbackMax - i, source: "", nseListSince: null }));
  return { list, newest: d ? d.newest : null };
}
const SEEN_KEY = "vpt.calendar.seenYear";
const seenYear = () => {
  try {
    return Number(window.localStorage.getItem(SEEN_KEY)) || 0;
  } catch (_) {
    return 0;
  }
};
const SOURCE_WORDS = { nse: "NSE's own published list", table: "the list checked by hand", none: "not published by NSE yet — weekends only" };
const dateWords = (iso) => (iso ? new Date(iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" }) : "");

/** A page drawn at its printed size, scaled down to the width the screen has. */
function Scaled({ children }) {
  const box = useRef(null);
  const [s, setS] = useState(0.5);
  const fit = useCallback(() => {
    const w = box.current ? box.current.clientWidth : 0;
    if (w) setS(Math.min(1, w / PAGE_W));
  }, []);
  useLayoutEffect(() => {
    fit();
    window.addEventListener("resize", fit);
    let ro = null;
    if (typeof ResizeObserver === "function" && box.current) {
      ro = new ResizeObserver(fit);
      ro.observe(box.current);
    }
    return () => {
      window.removeEventListener("resize", fit);
      if (ro) ro.disconnect();
    };
  }, [fit]);
  return (
    <div className="pcx-scale" ref={box} style={{ height: PAGE_H * s }}>
      <div className="pcx-scale__in" style={{ transform: `scale(${s})` }}>
        {children}
      </div>
    </div>
  );
}

/** The month as a list, for reading on a phone (the page itself is drawn for paper). */
function Agenda({ data, month }) {
  const y = data.year;
  const rows = [];
  const n = new Date(Date.UTC(y, month, 0)).getUTCDate();
  for (let d = 1; d <= n; d += 1) {
    const s = `${y}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const list = entriesOf(data.days[s]);
    if (list.length) rows.push({ s, list });
  }
  return (
    <section className="pcx-agenda" aria-label={`${MONTHS[month - 1]} ${y}, day by day`}>
      <h4>
        {MONTHS[month - 1]} {y}, day by day
      </h4>
      {rows.length ? (
        <ol>
          {rows.map((r) => (
            <li key={r.s} className={r.s === data.today ? "is-today" : ""}>
              <b>{new Date(`${r.s}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" })}</b>
              <span>
                {r.list.map((e, i) => (
                  <em key={i} className={(KINDS[e.kind] || KINDS.other).cls}>
                    {e.label}
                    {e.scheduled ? " ◦" : ""}
                  </em>
                ))}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="pcx-dim">No holiday, expiry or event this month.</p>
      )}
    </section>
  );
}

// The name of the printout and of the saved files (6 Dec 2026, the owner: "the file name should be appropriate with the date
// range"): "DrishtiAI - NSE calendar - March 2026 (1 Mar 2026 to 31 Mar 2026)", "… - 2026 at a glance (1 Jan 2026 to 31 Dec 2026)".
const fileBase = (data, scope, month) => {
  const y = data.year;
  if (scope === "glance" || scope === "year12") return printName("NSE calendar", periodPart(`${y}${scope === "glance" ? " at a glance" : ", all 12 months"}`, `${y}-01-01`, `${y}-12-31`));
  const mm = String(month).padStart(2, "0");
  const last = new Date(Date.UTC(y, Number(month), 0)).getUTCDate();
  return printName("NSE calendar", periodPart(monthWords(`${y}-${mm}`), `${y}-${mm}-01`, `${y}-${mm}-${last}`));
};
// the A4 page is drawn as before and put on the part A4 and Letter share (ux/print.js), scaled to 0.89 inside these margins
// (print-calendar.css), so the printout and the saved PDF come out whole at "Actual size" on either paper (6 Dec 2026)
const SHEET_MARGIN = "10mm 7mm";

export default function PrintCalendar() {
  const now = new Date();
  const thisYear = Number(now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 4));
  const thisMonth = Number(now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(5, 7));
  const [scope, setScope] = useState("month");
  const [year, setYear] = useState(thisYear);
  const [month, setMonth] = useState(thisMonth);
  const [busy, setBusy] = useState("");
  const [stage, setStage] = useState(null); // "print" | "export" — the pages drawn at full size, off screen
  const stageRef = useRef(null);
  const shownYear = scope === "month" ? thisYear : year;
  const shownMonth = scope === "month" ? thisMonth : month;
  const { data, error } = useYear(shownYear);
  const yearsInfo = useYears(thisYear + 1);
  // a year NSE has newly published (next year, or later): a "ready" note, until it is opened or dismissed
  const [seen, setSeen] = useState(seenYear);
  const fresh = yearsInfo.newest && yearsInfo.newest.year > thisYear && yearsInfo.newest.year > seen ? yearsInfo.newest : null;
  const markSeen = (y) => {
    setSeen(y);
    try {
      window.localStorage.setItem(SEEN_KEY, String(y));
    } catch (_) {
      /* remembered for this visit only */
    }
  };
  const pages = scope === "glance" ? ["year"] : scope === "year12" ? MONTHS.map((_, i) => i + 1) : [shownMonth];

  const renderPages = (d) => pages.map((p) => (p === "year" ? <YearPage key="year" data={d} /> : <MonthPage key={p} data={d} month={p} />));

  // printing: the pages alone, one A4 landscape sheet each (print-calendar.css hides the rest of the site while printing)
  const print = () => {
    if (!data) return;
    setStage("print");
  };
  useEffect(() => {
    if (stage !== "print") return undefined;
    const root = document.documentElement;
    root.classList.add("pc-printing");
    const done = () => {
      root.classList.remove("pc-printing");
      setStage(null);
    };
    window.addEventListener("afterprint", done, { once: true });
    // the tab wears the file name and the shared sheet is pinned while the print window is open (6 Dec 2026)
    const stop = data ? printPage({ name: fileBase(data, scope, shownMonth), orientation: "landscape", margin: SHEET_MARGIN, delay: 350, onDone: () => root.classList.contains("pc-printing") && done() }) : () => {};
    return () => {
      stop();
      window.removeEventListener("afterprint", done);
      root.classList.remove("pc-printing");
    };
  }, [stage]); // eslint-disable-line react-hooks/exhaustive-deps

  // PDF, PNG, JPG: each page drawn off screen at full size and photographed at twice its size
  const save = async (kind) => {
    if (!data || busy) return;
    setBusy(kind);
    setStage("export");
    try {
      await new Promise((r) => setTimeout(r, 400)); // the off-screen pages lay out and the logo loads
      const [{ default: html2canvas }, jspdf] = await Promise.all([import("html2canvas"), kind === "pdf" ? import("jspdf") : Promise.resolve(null)]);
      const els = stageRef.current ? [...stageRef.current.querySelectorAll(".pc-page")] : [];
      if (!els.length) throw new Error("Nothing to save.");
      const shots = [];
      // text placement: see the html2canvas rule at the end of print-calendar.css (the owner's report of cut text, 28 Nov 2026)
      for (const el of els) shots.push(await html2canvas(el, { scale: 2, backgroundColor: "#ffffff", useCORS: true, logging: false, width: PAGE_W, height: PAGE_H, windowWidth: PAGE_W }));
      const base = fileBase(data, scope, shownMonth);
      if (kind === "pdf") {
        const { jsPDF } = jspdf;
        // the shared A4/Letter sheet, the page as large as fits inside the margins (6 Dec 2026)
        const format = [PAPER_MM.short, PAPER_MM.long];
        const doc = new jsPDF({ orientation: "landscape", unit: "mm", format, compress: true });
        shots.forEach((c, i) => {
          if (i) doc.addPage(format, "landscape");
          const f = fitOnSheet(c.width, c.height, "landscape", 7);
          doc.addImage(c.toDataURL("image/jpeg", 0.92), "JPEG", f.x, f.y, f.w, f.h);
        });
        doc.setProperties({ title: base, author: "Vinay Kumar Tiwari", creator: "DrishtiAI" });
        doc.save(`${base}.pdf`);
      } else {
        const type = kind === "png" ? "image/png" : "image/jpeg";
        shots.forEach((c, i) => {
          const a = document.createElement("a");
          a.href = c.toDataURL(type, 0.95);
          a.download = `${base}${shots.length > 1 ? ` - page ${String(i + 1).padStart(2, "0")}` : ""}.${kind === "png" ? "png" : "jpg"}`;
          document.body.appendChild(a);
          a.click();
          a.remove();
        });
      }
      snack(`Saved to this device as ${kind.toUpperCase()}${shots.length > 1 ? ` (${shots.length} pages)` : ""}.`, { tone: "ok", key: "pc-save" });
    } catch (e) {
      snack(`Could not save: ${e.message || "the page could not be drawn."}`, { tone: "error", key: "pc-save" });
    } finally {
      setStage(null);
      setBusy("");
    }
  };

  return (
    <section className="an-card pcx" aria-labelledby="pcx-h">
      <header className="pcx-head">
        <div>
          <h3 id="pcx-h">Printable trading calendar</h3>
          <p className="pcx-dim">One page a month, or the whole year on one page — NSE's holidays, every NSE and BSE expiry, month-ends and your own events. Saved and printed on this device only; no link is made.</p>
        </div>
      </header>

      <div className="pcx-bar">
        <div className="pcx-scopes" role="tablist" aria-label="What to print">
          {SCOPES.map((x) => (
            <button key={x.id} type="button" role="tab" aria-selected={scope === x.id} className={scope === x.id ? "is-on" : ""} onClick={() => setScope(x.id)} data-tip={x.tip}>
              {x.label}
            </button>
          ))}
        </div>
        {scope !== "month" && (
          <div className="pcx-pick">
            {scope === "pick" && (
              <label>
                <span>Month</span>
                <select value={month} onChange={(e) => setMonth(Number(e.target.value))} aria-label="Month">
                  {MONTHS.map((n, i) => (
                    <option key={n} value={i + 1}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              <span>Year</span>
              <select value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Year">
                {yearsInfo.list.map((x) => (
                  <option key={x.year} value={x.year}>
                    {x.year}
                    {x.source === "nse" ? " · NSE list" : x.source === "none" ? (x.year > thisYear ? " · not published yet" : " · weekends only") : ""}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        <div className="pcx-acts">
          <button type="button" className="pcx-btn is-primary" onClick={print} disabled={!data || Boolean(busy)}>
            Print
          </button>
          <button type="button" className="pcx-btn" onClick={() => save("pdf")} disabled={!data || Boolean(busy)}>
            {busy === "pdf" ? "Saving…" : "Save PDF"}
          </button>
          <button type="button" className="pcx-btn" onClick={() => save("png")} disabled={!data || Boolean(busy)}>
            {busy === "png" ? "Saving…" : "PNG"}
          </button>
          <button type="button" className="pcx-btn" onClick={() => save("jpg")} disabled={!data || Boolean(busy)}>
            {busy === "jpg" ? "Saving…" : "JPG"}
          </button>
        </div>
      </div>

      {fresh && (
        <div className="pcx-ready" role="status">
          <span className="pcx-ready__dot" aria-hidden="true" />
          <p>
            <b>The {fresh.year} NSE trading calendar is ready.</b> NSE has published its holiday list for {fresh.year}
            {fresh.since ? ` (received ${dateWords(fresh.since)})` : ""}; every month of it can be printed or saved now.
          </p>
          <div className="pcx-ready__acts">
            <button
              type="button"
              className="pcx-btn is-primary"
              onClick={() => {
                setYear(fresh.year);
                setScope("glance");
                markSeen(fresh.year);
              }}
            >
              Open {fresh.year}
            </button>
            <button
              type="button"
              className="pcx-btn"
              onClick={() => {
                setYear(fresh.year);
                setScope("year12");
                markSeen(fresh.year);
              }}
            >
              All 12 months
            </button>
            <button type="button" className="pcx-btn" onClick={() => markSeen(fresh.year)} aria-label={`Dismiss the ${fresh.year} note`}>
              Later
            </button>
          </div>
        </div>
      )}
      {error && <p className="pcx-warn">{error}</p>}
      {!data && !error && <p className="pcx-dim">Reading {shownYear}…</p>}
      {data && (
        <>
          {data.notes && data.notes.length > 0 && <p className="pcx-note">{data.notes.join(" ")}</p>}
          <p className={`pcx-src is-${data.holidaySource || "table"}`}>
            <span aria-hidden="true" />
            {data.year} holidays: {data.holidaySource === "none" && data.year <= thisYear ? "no list is held here for this year — weekends only" : SOURCE_WORDS[data.holidaySource] || SOURCE_WORDS.table}
            {data.nseListSince ? `, received ${dateWords(data.nseListSince)}` : ""}.
            {data.holidaySource === "none" && data.year > thisYear ? " These pages fill by themselves the day NSE publishes the list." : ""}
          </p>
          <div className="pcx-preview">
            <p className="pcx-dim">
              Preview{pages.length > 1 ? ` · ${pages.length} pages, the first shown` : ""} · A4 landscape · today is marked here only, not on the printed or saved page
            </p>
            {/* the preview marks today; the printed and saved pages (renderPages) do not */}
            <Scaled>{pages[0] === "year" ? <YearPage data={data} markToday /> : <MonthPage data={data} month={pages[0]} markToday />}</Scaled>
          </div>
          {pages[0] !== "year" && <Agenda data={data} month={pages[0]} />}
          <section className="pcx-year" aria-label={`${data.year} at a glance`}>
            <h4>
              {data.year} at a glance <small className="pcx-dim">· {data.totals.tradingDays} trading days · {data.totals.holidays} holidays · tap a month to open it</small>
            </h4>
            <div className="pcx-year__grid">
              {data.months.map((x) => (
                <MiniMonth
                  key={x.month}
                  data={data}
                  month={x.month}
                  active={scope !== "glance" && x.month === shownMonth}
                  markToday
                  onPick={(m) => {
                    setYear(data.year);
                    setMonth(m);
                    setScope("pick");
                  }}
                />
              ))}
            </div>
          </section>
        </>
      )}

      {stage && data &&
        createPortal(
          <div className={`pc-print-root ${stage === "export" ? "is-export" : ""}`} ref={stageRef} aria-hidden="true">
            {renderPages(data)}
          </div>,
          document.body
        )}
    </section>
  );
}
