// The trading days, inside /vdesk's "Next trading day" strip (28 Nov 2026, the owner: "automatically display total number of
// count of trading days and in form of grid and date. on hovering on each date it will show that day's profit / loss. red
// for loss, green for profits. use zerodha colors"). One small month calendar per month, newest first, every date
// numbered: a day you closed trades on is green (net profit) or red (net loss) in Kite's own green and red, deeper for a
// bigger result; weekends and NSE holidays are marked. Hover, tap or focus a date for that day's figures. The counts
// above say how many sessions NSE held and how many of them you traded.
//
// Every figure is the Journal's own (GET /api/admin/trading/journal/days: trades on the day they were closed, as in
// Zerodha's P&L). Reads only; superadmins only (the server refuses everyone else).
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { everyVisible } from "../visible";
import { holdHeight } from "../motion/flow";
import { indiaHolidays } from "../stock/holidays";
import { DateRangeField } from "../DatePicker";
import { privacyOn } from "../privacy";
import { printInFrame } from "./retroPrint";
import { paperPx } from "../ux/print";
import { daysPrintHtml, daysPrintName } from "./tradingDaysPrint";
import "./trading-days.css";

const DAY = 86400000;
const WD = ["S", "M", "T", "W", "T", "F", "S"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const RANGES = [
  { id: 1, label: "This month" },
  { id: 3, label: "3 months" },
  { id: 6, label: "6 months" },
  { id: 12, label: "12 months" },
];
const utc = (k) => Date.parse(`${k}T00:00:00Z`);
const keyOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const dow = (k) => new Date(utc(k)).getUTCDay();
const fin = (x) => typeof x === "number" && Number.isFinite(x);
const rupees = (x) => (fin(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}₹${Math.abs(x).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—");
const amount = (x) => (fin(x) ? `₹${Math.abs(x).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—");
const tone = (x) => (fin(x) && x !== 0 ? (x > 0 ? "is-up" : "is-down") : "");
export const longDay = (k) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** The first day of the month `back` months before the month of `today` (back 0 = this month). */
export function monthStart(today, back) {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1 - back;
  return keyOf(Date.UTC(y, m, 1));
}

/** NSE's full-day closures on weekdays, by date (the built-in table, which the server keeps in step with NSE's list). */
export function holidayMap(fromDay, toDay) {
  const out = new Map();
  for (let y = Number(fromDay.slice(0, 4)); y <= Number(toDay.slice(0, 4)); y += 1) {
    for (const h of indiaHolidays(y)) if (h.kind === "closed" && h.date >= fromDay && h.date <= toDay && dow(h.date) % 6 !== 0) out.set(h.date, h.name);
  }
  return out;
}

/**
 * The counts over a range: the sessions NSE held (weekdays that were not holidays, up to today), the days traded, the
 * green and red days, and the net. Pure, for the tests.
 */
export function countDays({ fromDay, toDay, days, holidays }) {
  let sessions = 0;
  for (let t = utc(fromDay); t <= utc(toDay); t += DAY) {
    const k = keyOf(t);
    if (dow(k) % 6 !== 0 && !holidays.has(k)) sessions += 1;
  }
  const mine = days.filter((d) => d.date >= fromDay && d.date <= toDay);
  const green = mine.filter((d) => d.net > 0);
  const red = mine.filter((d) => d.net < 0);
  const sum = (list) => list.reduce((a, d) => a + (fin(d.net) ? d.net : 0), 0);
  return {
    sessions,
    traded: mine.length,
    green: green.length,
    red: red.length,
    flat: mine.length - green.length - red.length,
    net: sum(mine),
    best: mine.length ? mine.reduce((a, d) => (d.net > a.net ? d : a)) : null,
    worst: mine.length ? mine.reduce((a, d) => (d.net < a.net ? d : a)) : null,
  };
}

/** 1–4 by a day's size against the range's large days (95th percentile), so one huge day does not wash the rest out. */
export function levelOf(v, all) {
  const abs = all.filter((x) => fin(x) && x !== 0).map(Math.abs).sort((a, b) => a - b);
  if (!fin(v) || v === 0 || !abs.length) return 0;
  const scale = abs[Math.min(abs.length - 1, Math.floor(abs.length * 0.95))] || abs[abs.length - 1];
  const r = Math.abs(v) / scale;
  return r <= 0.25 ? 1 : r <= 0.5 ? 2 : r <= 0.75 ? 3 : 4;
}

/** The months of the range, newest first, each with its dates placed in a Sunday-first week grid. */
export function monthsOf(today, count) {
  const out = [];
  for (let back = 0; back < count; back += 1) {
    const first = monthStart(today, back);
    const y = Number(first.slice(0, 4));
    const m = Number(first.slice(5, 7));
    const len = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const cells = [];
    for (let i = 0; i < dow(first); i += 1) cells.push(null);
    for (let d = 1; d <= len; d += 1) cells.push(`${first.slice(0, 8)}${String(d).padStart(2, "0")}`);
    out.push({ key: first.slice(0, 7), label: `${MONTHS[m - 1]} ${y}`, cells });
  }
  return out;
}

/* ------------------------------------------------------------------ the range: last months, a financial year, or custom */
export const FIRST_FY = 2014; // the oldest financial year offered: FY 2014-15
export const istToday = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
/** The financial year a day falls in, by its first calendar year: 2026-11-28 → 2026 (FY 2026-27), 2026-02-10 → 2025. */
export const fyOf = (day) => (Number(day.slice(5, 7)) >= 4 ? Number(day.slice(0, 4)) : Number(day.slice(0, 4)) - 1);
export const fyLabel = (y) => `FY ${y}-${String((y + 1) % 100).padStart(2, "0")}`;
export function fyList(today) {
  const out = [];
  for (let y = fyOf(today); y >= FIRST_FY; y -= 1) out.push(y);
  return out;
}
const shortDay = (k) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
/** { from, to, label } for a choice: { kind: "last", n } | { kind: "fy", y } | { kind: "custom", from, to } */
export function rangeOf(sel, today) {
  if (sel && sel.kind === "fy") return { from: `${sel.y}-04-01`, to: `${sel.y + 1}-03-31`, label: `${fyLabel(sel.y)} · 1 Apr ${sel.y} – 31 Mar ${sel.y + 1}` };
  if (sel && sel.kind === "custom" && sel.from && sel.to) return { from: sel.from, to: sel.to, label: `${shortDay(sel.from)} – ${shortDay(sel.to)}` };
  const n = sel && sel.kind === "last" && sel.n ? sel.n : 3;
  const r = RANGES.find((x) => x.id === n) || RANGES[1];
  return { from: monthStart(today, n - 1), to: today, label: r.label };
}
/** The months from `from` to `to`, newest first, each with its dates in a Sunday-first week grid. */
export function monthsBetween(from, to) {
  const out = [];
  let y = Number(to.slice(0, 4));
  let m = Number(to.slice(5, 7));
  const stop = from.slice(0, 7);
  for (let guard = 0; guard < 240; guard += 1) {
    const first = `${y}-${String(m).padStart(2, "0")}-01`;
    if (first.slice(0, 7) < stop) break;
    const len = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const cells = [];
    for (let i = 0; i < dow(first); i += 1) cells.push(null);
    for (let d = 1; d <= len; d += 1) {
      const k = `${first.slice(0, 8)}${String(d).padStart(2, "0")}`;
      cells.push(k >= from && k <= to ? k : k < from || k > to ? `~${k}` : k);
    }
    out.push({ key: first.slice(0, 7), label: `${MONTHS[m - 1]} ${y}`, cells });
    m -= 1;
    if (m < 1) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}
/** Reads the journal's days for any range: the server answers three years at most at a time, so a longer one is read in parts. */
async function readDays(from, to) {
  const parts = [];
  for (let a = from; a <= to; ) {
    const b0 = keyOf(utc(a) + 3 * 365 * DAY);
    const b = b0 < to ? b0 : to;
    parts.push(api(`/api/admin/trading/journal/days?from=${a}&to=${b}`));
    a = keyOf(utc(b) + DAY);
  }
  const all = await Promise.all(parts);
  const days = new Map();
  for (const p of all) for (const d of (p && p.days) || []) days.set(d.date, d);
  return { today: (all[0] && all[0].today) || istToday(), days: [...days.values()].sort((x, y) => (x.date < y.date ? -1 : 1)) };
}
const readChoice = () => {
  try {
    const raw = window.localStorage.getItem("vpt.home.days");
    if (!raw) return { kind: "last", n: 3 };
    if (/^[0-9]+$/.test(raw)) return { kind: "last", n: Number(raw) }; // the first version kept the number of months
    const v = JSON.parse(raw);
    return v && (v.kind === "last" || v.kind === "fy" || (v.kind === "custom" && v.from && v.to)) ? v : { kind: "last", n: 3 };
  } catch (_) {
    return { kind: "last", n: 3 };
  }
};

export default function TradingDays() {
  const [sel, setSel] = useState(readChoice);
  const [draft, setDraft] = useState(() => (sel.kind === "custom" ? { from: sel.from, to: sel.to } : { from: "", to: "" }));
  const [custom, setCustom] = useState(sel.kind === "custom");
  const [state, setState] = useState({ data: null, error: "", loading: true });
  const [nse, setNse] = useState(null);
  const [tip, setTip] = useState(null);
  const shownAt = useRef(0);
  const box = useRef(null);
  const [hold] = useState(() => holdHeight("trading-days", 2500, 366)); // the months come with the days: their place is kept
  const setBox = useCallback(
    (el) => {
      box.current = el;
      hold(el);
    },
    [hold]
  );
  const today0 = istToday();
  const rng = rangeOf(sel, today0);

  useEffect(() => {
    let alive = true;
    const key = `${rng.from}|${rng.to}`; // the range these figures are of
    const load = () => {
      setState((s) => ({ ...s, loading: true }));
      readDays(rng.from, rng.to < today0 ? rng.to : today0)
        .then((d) => alive && setState({ data: d, key, error: "", loading: false }))
        .catch((e) => alive && setState((s) => ({ data: s.key === key ? s.data : null, key, error: (e && e.message) || "Could not be read.", loading: false })));
      api(`/api/admin/market/sessions?from=${rng.from}&to=${rng.to}`)
        .then((x) => alive && setNse(x && x.source === "nifty" ? { first: x.first, last: x.last, set: new Set(x.dates) } : null))
        .catch(() => alive && setNse(null));
    };
    load();
    // a trade saved anywhere (the Journal's records) is read at once; the clock keeps it current otherwise
    const stop = everyVisible(load, 120000, { topics: ["analysis", "trading"] });
    return () => {
      alive = false;
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rng.from, rng.to]);
  const [open, setOpen] = useState(false);
  const choose = (next) => {
    setSel(next);
    setTip(null);
    if (next.kind !== "custom") setCustom(false);
    try {
      window.localStorage.setItem("vpt.home.days", JSON.stringify(next));
    } catch (_) {
      /* private mode: the choice lasts for this visit */
    }
  };

  const d = state.data;
  const today = d ? d.today : today0;
  const fromDay = rng.from;
  const toDay = rng.to < today ? rng.to : today;
  const byDay = useMemo(() => new Map(((d && d.days) || []).map((x) => [x.date, x])), [d]);
  // NSE's closures: the built-in holiday table, and every weekday the NIFTY 50 did not trade (where its history reaches)
  const holidays = useMemo(() => {
    const h = holidayMap(fromDay, rng.to);
    if (nse) for (let t = utc(fromDay > nse.first ? fromDay : nse.first); t <= utc(toDay < nse.last ? toDay : nse.last); t += DAY) {
      const k = keyOf(t);
      if (dow(k) % 6 !== 0 && !nse.set.has(k) && !h.has(k)) h.set(k, "no NSE session that day");
    }
    return h;
  }, [fromDay, rng.to, toDay, nse]);
  const months = useMemo(() => monthsBetween(fromDay, rng.to), [fromDay, rng.to]);
  const counts = useMemo(() => countDays({ fromDay, toDay, days: (d && d.days) || [], holidays }), [d, fromDay, toDay, holidays]);
  const nets = useMemo(() => ((d && d.days) || []).filter((x) => x.date >= fromDay && x.date <= toDay).map((x) => x.net), [d, fromDay, toDay]);
  const goOk = draft.from && draft.to && draft.from <= draft.to;

  const describe = (k) => {
    const x = byDay.get(k);
    if (x) return { k, day: x };
    if (k > today) return { k, note: "Not yet" };
    if (dow(k) % 6 === 0) return { k, note: "Weekend · market closed" };
    if (holidays.has(k)) return { k, note: `NSE holiday · ${holidays.get(k)}` };
    return { k, note: "Market open · no trade closed" };
  };
  const show = (k, el) => {
    if (!box.current || !el) return;
    const b = box.current.getBoundingClientRect();
    const c = el.getBoundingClientRect();
    // the card stays inside the panel's width (a phone included), and drops under the date near the top of the screen
    const half = Math.min(120, b.width / 2);
    const x = Math.max(half, Math.min(b.width - half, c.left - b.left + c.width / 2));
    const below = c.top - b.top < 96 || c.top < 150;
    if (!tip || tip.k !== k) shownAt.current = Date.now();
    setTip({ ...describe(k), x, y: below ? c.bottom - b.top + 6 : c.top - b.top - 6, below });
  };
  // a tap first focuses the date (which opens its card) and then clicks it: the click closes the card only when it was
  // already open before this tap, so one tap opens it and a second tap on the same date closes it
  const tapDay = (k, el) => {
    if (tip && tip.k === k && Date.now() - shownAt.current > 450) setTip(null);
    else show(k, el);
  };
  // how the NSE sessions are counted: the same words under the calendar and on paper
  const nseNote = nse
    ? `NSE sessions are the days the NIFTY 50 traded (its daily history${nse.last < toDay ? ` to ${shortDay(nse.last)}; after that by the calendar` : ""}).`
    : "NSE sessions are counted from the calendar (weekdays less the holiday list). Open the Indices page once while Zerodha is connected to count them from NSE's own trading history.";
  // 6 Dec 2026 (the owner: "a print icon button which prints this section with all grid and all data in landscape mode"):
  // every month of the range with each day's net, the counts, month by month and every day traded, on A4 landscape
  const print = () => {
    const at = new Date().toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
    const fileName = daysPrintName(sel, rng, today);
    const html = daysPrintHtml({ sel, range: rng, today, days: (d && d.days) || [], holidays, counts, nseNote, at, hide: privacyOn(), fileName });
    printInFrame(html, document, paperPx("landscape"), fileName);
  };
  const words = (k) => {
    const t = describe(k);
    return t.day ? `${longDay(k)}: net ${rupees(t.day.net)}, realised ${rupees(t.day.gross)}, ${t.day.trades} trade${t.day.trades === 1 ? "" : "s"}` : `${longDay(k)}: ${t.note}`;
  };

  return (
    <div className="td" ref={setBox} onMouseLeave={() => setTip(null)}>
      <div className="td__head">
        <div className="td__titles">
          <h3 className="td__title">Trading days</h3>
          <p className="td__range">
            {rng.label}
            {state.loading ? " · reading…" : ""}
          </p>
        </div>
        <div className="td__tools">
          <div className="td__ranges" role="group" aria-label="Show">
            {RANGES.map((r) => (
              <button key={r.id} type="button" aria-pressed={sel.kind === "last" && sel.n === r.id} onClick={() => choose({ kind: "last", n: r.id })}>
                {r.label}
              </button>
            ))}
          </div>
          <label className="td__fy">
            <span className="adm-sr">Financial year</span>
            <select value={sel.kind === "fy" ? String(sel.y) : ""} onChange={(e) => e.target.value && choose({ kind: "fy", y: Number(e.target.value) })} aria-label="Financial year">
              <option value="">Financial year</option>
              {fyList(today0).map((y) => (
                <option key={y} value={y}>
                  {fyLabel(y)}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="td__custom" aria-pressed={sel.kind === "custom" || custom} aria-expanded={custom} onClick={() => setCustom((c) => !c)}>
            Custom
          </button>
          <button type="button" className="td__print" onClick={print} disabled={!d || state.loading} aria-label="Print the trading days" data-tip="Print every month of this range with each day's P&L, the counts, month by month and every day traded — on A4 landscape. Choose Save as PDF in the print window for a file.">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4.5 6V2.5h7V6M4.5 11.5H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v3.5a1 1 0 0 1-1 1h-1.5M4.5 9.5h7v4h-7z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
      </div>

      {custom && (
        <form
          className="td__pick"
          onSubmit={(e) => {
            e.preventDefault();
            if (goOk) choose({ kind: "custom", from: draft.from, to: draft.to });
          }}
        >
          <DateRangeField value={draft} onChange={(v) => setDraft({ from: v.from || "", to: v.to || "" })} min="2014-01-01" max={today0} label="From – to" placeholder="Pick the first and last day" title="Pick the first and last day" />
          <button type="submit" className="td__go" disabled={!goOk}>
            Go
          </button>
          <span className="td__dim">Any dates from 2014 to today: pick a day, then the last day. The year and month at the top of the calendar open a year list.</span>
        </form>
      )}

      {state.error && <p className="td__dim">{`Your trading days could not be read: ${state.error}`}</p>}
      <dl className="td__counts">
        <div>
          <dt>NSE sessions</dt>
          <dd>{counts.sessions}</dd>
        </div>
        <div>
          <dt>Days you traded</dt>
          <dd>{counts.traded}</dd>
        </div>
        <div>
          <dt>Profit days</dt>
          <dd className="is-up">{counts.green}</dd>
        </div>
        <div>
          <dt>Loss days</dt>
          <dd className="is-down">{counts.red}</dd>
        </div>
        <div>
          <dt>Net realised P&amp;L</dt>
          <dd className={tone(counts.net)}>{counts.traded ? rupees(counts.net) : "—"}</dd>
        </div>
        <div>
          <dt>Profit-day rate</dt>
          <dd>{counts.traded ? `${Math.round((counts.green / counts.traded) * 100)}%` : "—"}</dd>
        </div>
      </dl>

      {/* on a phone the months are three screens long: folded behind this until asked for, so the market stays near the top */}
      <button type="button" className="td__toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? "Hide the calendar" : "Show the calendar"}
      </button>
      <div className={`td__months${open ? "" : " is-folded"}`}>
        {months.map((mo) => (
          <div className="td__month" key={mo.key} role="group" aria-label={mo.label}>
            <p className="td__mname">{mo.label}</p>
            <div className="td__grid">
              {WD.map((w, i) => (
                <span key={`w${i}`} className="td__wd" aria-hidden="true">
                  {w}
                </span>
              ))}
              {mo.cells.map((k, i) => {
                if (!k) return <span key={`b${i}`} aria-hidden="true" />;
                if (k.startsWith("~")) return <span key={k} className="td__out" aria-hidden="true">{Number(k.slice(9))}</span>;
                const x = byDay.get(k);
                const lvl = x ? levelOf(x.net, nets) : 0;
                const cls = [
                  "td__day",
                  x ? (x.net > 0 ? `is-up l${lvl}` : x.net < 0 ? `is-down l${lvl}` : "is-flat") : "",
                  !x && dow(k) % 6 === 0 ? "is-off" : "",
                  !x && holidays.has(k) ? "is-hol" : "",
                  k > today ? "is-later" : "",
                  k === today ? "is-today" : "",
                ]
                  .filter(Boolean)
                  .join(" ");
                return (
                  // data-tip="": the site's hover help stays away (it would draw the same words a second time, over this card)
                  <button key={k} type="button" className={cls} aria-label={words(k)} data-tip="" onMouseEnter={(e) => show(k, e.currentTarget)} onFocus={(e) => show(k, e.currentTarget)} onBlur={() => setTip(null)} onClick={(e) => tapDay(k, e.currentTarget)}>
                    {Number(k.slice(8))}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className={`td__legend${open ? "" : " is-folded"}`} aria-hidden="true">
        <span>Loss</span>
        {[4, 3, 2, 1].map((l) => (
          <i key={`d${l}`} className={`td__key is-down l${l}`} />
        ))}
        {[1, 2, 3, 4].map((l) => (
          <i key={`u${l}`} className={`td__key is-up l${l}`} />
        ))}
        <span>Profit</span>
        <span className="td__legend-note">net of charges · weekends and NSE holidays greyed · hover or tap a date</span>
      </div>
      <p className={`td__dim td__how${open ? "" : " is-folded"}`}>
        {nseNote}
      </p>

      {tip && (
        <div className={`td__tip${tip.below ? " is-below" : ""}`} role="tooltip" style={{ left: tip.x, top: tip.y }}>
          <b>{longDay(tip.k)}</b>
          {tip.day ? (
            <>
              <span>
                Net P&amp;L <em className={tone(tip.day.net)}>{rupees(tip.day.net)}</em>
              </span>
              <span>
                Realised <em className={tone(tip.day.gross)}>{rupees(tip.day.gross)}</em> · charges {amount(tip.day.charges)}
              </span>
              <span>
                {tip.day.trades} trade{tip.day.trades === 1 ? "" : "s"}
                {fin(tip.day.wins) ? ` · ${tip.day.wins} won` : ""}
              </span>
            </>
          ) : (
            <span>{tip.note}</span>
          )}
        </div>
      )}
    </div>
  );
}
