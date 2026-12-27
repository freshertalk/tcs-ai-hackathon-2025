// Day by day, on /vdesk (2 Dec 2026, the owner: "display Retrospective's Day by day table's data here, except the Mistakes
// column; compact, mobile friendly, in sync instantly"). The same figures as Journal → Retrospective → Day by day, from the same
// server answer (GET /api/admin/analysis/retro), so the two never differ: for each trading day the event, the trades, the best the
// day had on offer and when, what was booked and when, how much of the best was kept, what was left on the table and the least
// loss against the loss booked. A day opens to its trades. No habit or mistake column here: those stay in the Journal.
// Reads only; a trade saved anywhere is read at once over the live channel.
//
// 6 Dec 2026 (the owner: "more best way … tabular … compact … simple English clear labels and descriptions … best for Print
// Perspective; the filtered time duration, Month, Year … must be displayed on top when giving print"): six columns instead of
// eight. The event moved under the date; "Left on table" and "Least loss vs booked" became one "Cost of late exit" (profit given
// back + extra loss, each still named in the cell, the least loss with it); every heading carries a one-line description; the
// period chosen is written above the table and at the top of every printed sheet. The figures are the same server answer.
//
// 11 Dec 2026 (the owner: "under Booked display P&L (not net P&L), before tax and charges … for analysis, what was the day high and
// how much I booked; below each P&L display the actual Net P&L, and make this table most attractive and best"): Booked now leads
// with the day's P&L before charges and taxes, so it sits beside Best possible on the same footing (both are price moves), and
// the net that reached the account is written under it with the charges between them. A strip of six figures opens the table,
// each day carries a green or red edge, and the bars and amounts read at a glance.

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { everyVisible } from "../visible";
import { DateRangeField } from "../DatePicker";
import { fyLabel, fyList } from "./TradingDays";
import { LINES } from "../stock/trade/collectRules";
import { privacyOn } from "../privacy";
import { printHtml, printInFrame } from "./retroPrint";
import { periodPart, printName } from "../ux/print";
import ExitInsights from "./ExitInsights";
import Fold from "./Fold";
import "./retro-days.css";

const fin = (x) => typeof x === "number" && Number.isFinite(x);
const inr = (x) => (fin(x) ? `${x < 0 ? "−" : ""}₹${Math.abs(x).toLocaleString("en-IN", { maximumFractionDigits: 0 })}` : "—");
const signed = (x) => (fin(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}₹${Math.abs(x).toLocaleString("en-IN", { maximumFractionDigits: 0 })}` : "—");
const tone = (x) => (fin(x) && x !== 0 ? (x > 0 ? "is-up" : "is-down") : "");
const IST = 5.5 * 3600000;
const istToday = () => new Date(Date.now() + IST).toISOString().slice(0, 10);
const back = (today, days) => new Date(Date.parse(`${today}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
const dayLong = (k) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

// the table's own filters (2 Dec 2026): a week, a month, 3 and 6 months, a year, any financial year back to 2014-15, or any dates
const RANGES = [
  { id: "1w", label: "Week", short: "1W", days: 7 },
  { id: "1m", label: "Month", short: "1M", days: 30 },
  { id: "3m", label: "3 months", short: "3M", days: 91 },
  { id: "6m", label: "6 months", short: "6M", days: 182 },
  { id: "1y", label: "1 year", short: "1Y", days: 365 },
];
// 6 Dec 2026 (the owner: "similar to [Trading days'] FY filter, implement the same for Exit timing"): the same buttons as Trading
// days — This month · 3 months · 6 months · 12 months · the financial year · Custom — in words, not icons. Week stays in front
// and the month list stays after the year; a choice saved as the last 30 days ("1m") still opens as before.
const BUTTONS = [
  { id: "1w", label: "Week", tip: "The last 7 days" },
  { id: "month", label: "This month", tip: "From the 1st of this month to today" },
  { id: "3m", label: "3 months", tip: "The last 3 months" },
  { id: "6m", label: "6 months", tip: "The last 6 months" },
  { id: "1y", label: "12 months", tip: "The last 12 months" },
];
const KEY = "vpt.home.retro";
const readSel = () => {
  try {
    const v = JSON.parse(window.localStorage.getItem(KEY) || "null");
    if (v && v.kind === "last" && RANGES.some((r) => r.id === v.id)) return v;
    if (v && v.kind === "fy" && Number.isInteger(v.y)) return v;
    if (v && v.kind === "custom" && v.from && v.to) return v;
    if (v && v.kind === "month" && /^\d{4}-\d{2}$/.test(v.m)) return v;
  } catch (_) {
    /* the default */
  }
  return { kind: "last", id: "3m" };
};
export function rangeOf(sel, today) {
  if (sel.kind === "custom" && sel.from && sel.to) return { from: sel.from, to: sel.to };
  if (sel.kind === "fy") return { from: `${sel.y}-04-01`, to: `${sel.y + 1}-03-31` < today ? `${sel.y + 1}-03-31` : today };
  if (sel.kind === "month") {
    const [y, m] = sel.m.split("-").map(Number);
    const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    return { from: `${sel.m}-01`, to: end < today ? end : today };
  }
  const r = RANGES.find((x) => x.id === sel.id) || RANGES[2];
  return { from: back(today, r.days), to: today };
}

const FILTERS = [
  ["all", "All", () => true],
  ["red", "Red days", (x) => (x.booked || 0) < 0],
  ["leaky", "Kept under 40%", (x) => fin(x.capture) && x.capture < 40],
  ["events", "Event days", (x) => x.events.length > 0],
];
const PER = 10;
/** Which days the print holds, in plain words. */
const FILTER_WORDS = { all: "All days", red: "Red days only (days that ended in a loss)", leaky: "Days that kept under 40% of the best possible", events: "Event days only (expiries and other market events)" };
const monthName = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
/** Every month from this one back to April 2014 (where the financial years start), newest first. */
export function monthList(today) {
  const out = [];
  for (let n = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1; n >= 2014 * 12 + 3; n -= 1) out.push(`${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`);
  return out;
}
/** The chosen range in words, for the printed page and the analysis. */
const rangeWords = (sel, range) => (sel.kind === "month" ? monthName(sel.m) : sel.kind === "fy" ? fyLabel(sel.y) : `${dayLong(range.from)} – ${dayLong(range.to)}`);
const LAST_WORDS = { "1w": "Last 7 days", "1m": "Last 30 days", "3m": "Last 3 months", "6m": "Last 6 months", "1y": "Last 12 months" };
/**
 * The period on show, in words for the screen and the printed page (6 Dec 2026): what was chosen (a month, a financial year, the
 * last few months or your own dates) and the first and last day it covers. "to date" when it runs up to today.
 */
export function periodOf(sel, range, today) {
  const title = sel.kind === "month" ? `Month: ${monthName(sel.m)}` : sel.kind === "fy" ? `Financial year ${fyLabel(sel.y).replace(/^FY /, "")}` : sel.kind === "custom" ? "Custom dates" : LAST_WORDS[sel.id] || LAST_WORDS["3m"];
  const toDate = (sel.kind === "month" || sel.kind === "fy") && range.to === today;
  // short: the period's name in a file name (6 Dec 2026): "November 2026", "FY 2017-18", "Last 3 months"; none for your own dates
  const short = sel.kind === "month" ? monthName(sel.m) : sel.kind === "fy" ? fyLabel(sel.y) : sel.kind === "custom" ? "" : title;
  return { title, short, from: range.from, to: range.to, dates: `${dayLong(range.from)} to ${dayLong(range.to)}${toDate ? " (to date)" : ""}` };
}

/** The name "Save as PDF" offers for the printed table (6 Dec 2026, the owner: "the file name should be appropriate with the date
 *  range"): "DrishtiAI - Exit timing - FY 2017-18 (1 Apr 2017 to 31 Mar 2018)", and the days kept when not all of them. */
export function exitPrintName(period, filter = "all") {
  const which = FILTERS.find((f) => f[0] === filter);
  return printName("Exit timing", periodPart(period.short, period.from, period.to), filter !== "all" && which ? which[1] : "");
}

/** A reminder that stays beside the table (2 Dec 2026, the owner: "add this near the new table, to remind always"): one line for the
 *  day, another on a press, and your own words from the daily goal's settings. */
function Reminder() {
  const day = Math.floor((Date.now() + IST) / 86400000);
  const [at, setAt] = useState(day % LINES.length);
  const [note, setNote] = useState("");
  useEffect(() => {
    let alive = true;
    const read = () =>
      api("/api/admin/trading/discipline")
        .then((d) => alive && setNote((d && d.config && d.config.note) || ""))
        .catch(() => {});
    read();
    const stop = everyVisible(read, 120000, { topics: ["trading"] });
    return () => {
      alive = false;
      stop();
    };
  }, []);
  return (
    <aside className="rd-remind" aria-label="A reminder before you trade">
      <p className="rd-remind__line">{LINES[at]}</p>
      {note ? (
        <p className="rd-remind__note">
          <span>Your words</span> “{note}”
        </p>
      ) : null}
      <button type="button" onClick={() => setAt((i) => (i + 1) % LINES.length)}>
        Another reminder
      </button>
    </aside>
  );
}
// how a trade ended: a dot's colour, never the only sign (the name is always written)
const DOT = { "near-best": "up", "kept-most": "up", "loss-cut": "warn", "gave-back": "down", "winner-to-loser": "down", "never-paid": "down" };

/**
 * The sums under the columns, over every day that matches the filter (all its pages). "Not exited in time" is two different
 * trades' worth, never counted twice: what was left on the table by trades that were in profit, and the loss beyond the least
 * loss on trades that never paid.
 */
export function totalsOf(days) {
  const add = (list, f) => list.reduce((a, x) => a + (fin(f(x)) ? f(x) : 0), 0);
  const replayed = days.filter((x) => fin(x.peak));
  const least = days.filter((x) => fin(x.leastLoss));
  const left = add(days, (x) => x.left);
  const extra = add(days, (x) => x.extraLoss);
  // 6 Dec 2026: the share kept over the days chosen, as each day's is worked (profit booked ÷ the best possible)
  const keptDays = days.filter((x) => fin(x.peak) && x.peak > 0 && fin(x.bookedProfit));
  const keptPeak = add(keptDays, (x) => x.peak);
  // 11 Dec 2026: before charges (the day's net where an older answer has no gross) and the charges themselves
  const gross = add(days, (x) => (fin(x.gross) ? x.gross : x.booked));
  return {
    days: days.length,
    trades: add(days, (x) => x.trades),
    replayed: replayed.length,
    peak: add(days, (x) => x.peak),
    booked: add(days, (x) => x.booked),
    gross,
    charges: add(days, (x) => x.charges),
    left,
    leastDays: least.length,
    leastLoss: add(least, (x) => x.leastLoss),
    bookedLoss: add(least, (x) => x.bookedLoss),
    extra,
    late: left + extra,
    kept: keptPeak > 0 ? Math.round((add(keptDays, (x) => x.bookedProfit) / keptPeak) * 100) : null,
  };
}

/** What exiting late cost: profit given back after the best moment and loss beyond the least loss, each named. */
function Cost({ left, extra, least = null }) {
  const l = fin(left) && left > 0 ? left : 0;
  const e = fin(extra) && extra > 0 ? extra : 0;
  if (!l && !e) return <span className="rd-dim">—</span>;
  return (
    <>
      <b className="rd-lost">{inr(l + e)}</b>
      <small>{l && e ? `${inr(l)} given back + ${inr(e)} extra loss` : l ? "profit given back" : `extra loss${fin(least) ? ` (could have been ${inr(least)})` : ""}`}</small>
    </>
  );
}

/** Booked (11 Dec 2026): the P&L before charges in front, the net that reached the account under it, then the charges. */
export function Booked({ gross, net, charges, last = "" }) {
  const g = fin(gross) ? gross : net;
  const c = fin(charges) && Math.abs(charges) >= 0.5 ? charges : null;
  return (
    <>
      <b className={`rd-amt ${tone(g)}`}>{signed(g)}</b>
      <span className={`rd-net ${tone(net)}`}>
        <em>Net</em> {signed(net)}
      </span>
      {c != null || last ? (
        <small className="rd-fees">
          {c != null ? <span>{inr(c)} charges</span> : null}
          {c != null && last ? " · " : ""}
          {last ? <span>last exit {last}</span> : null}
        </small>
      ) : null}
    </>
  );
}

/** The column headings: a short name and one line saying what it holds (on a phone the name labels each figure). */
const COLS = [
  ["Day", "date · event", "The trading day, and any market event on it (an expiry, say). Press a day to see its trades."],
  ["Trades", "count", "How many trades were closed that day."],
  ["Best possible", "at each trade’s peak", "What the day’s trades were up at their best moments while you held them, added up (replayed on Zerodha’s 1-minute prices)."],
  ["Booked", "P&L before charges · net below", "The day’s profit or loss before charges and taxes, on the same footing as Best possible. Under it, the net P&L that reached your account, the charges between the two, and the time of the last exit."],
  ["Kept", "of best possible", "The profit you booked as a share of the best possible."],
  ["Cost of late exit", "given back + extra loss", "Profit given back after the best moment, plus loss beyond the smallest loss a losing trade showed."],
];

/** Six figures over the days chosen (11 Dec 2026), the table's first sight: the best on offer, what was booked before charges,
 *  the charges, the net, the share kept and what late exits cost. */
export function Strip({ s }) {
  const items = [
    ["Best possible", s.replayed ? signed(s.peak) : "—", s.replayed ? "is-up" : "", s.replayed < s.days ? `${s.replayed} of ${s.days} days replayed` : "at each trade’s peak"],
    ["Booked P&L", signed(s.gross), tone(s.gross), "before charges and taxes"],
    ["Charges & taxes", inr(s.charges), "", "brokerage, STT, GST, stamp duty"],
    ["Net P&L", signed(s.booked), tone(s.booked), "what reached your account"],
    ["Kept", fin(s.kept) ? `${s.kept}%` : "—", "", "of the best possible"],
    ["Cost of late exit", inr(s.late), s.late > 0 ? "is-down" : "", "given back + extra loss"],
  ];
  return (
    <dl className="rd-strip" aria-label="The days chosen, added up">
      {items.map(([k, v, c, note]) => (
        <div key={k} className={k === "Net P&L" ? `rd-strip__net ${c}` : ""}>
          <dt>{k}</dt>
          <dd className={c}>{v}</dd>
          <dd className="rd-strip__note">{note}</dd>
          {k === "Kept" && fin(s.kept) ? (
            <dd className={`rd-strip__bar${s.kept >= 70 ? " is-good" : s.kept < 30 ? " is-bad" : ""}`} aria-hidden="true">
              <i style={{ width: `${Math.max(0, Math.min(100, s.kept))}%` }} />
            </dd>
          ) : null}
        </div>
      ))}
    </dl>
  );
}

function Totals({ s }) {
  return (
    <tfoot>
      <tr>
        <th scope="row" className="rd-date">
          <b>Total</b>
          <small>
            {s.days} day{s.days === 1 ? "" : "s"}
          </small>
        </th>
        <td data-label="Trades">
          <b>{s.trades}</b>
        </td>
        <td data-label="Best possible">
          <b className="rd-amt is-up">{s.replayed ? signed(s.peak) : "—"}</b>
          {s.replayed < s.days ? (
            <small>
              {s.replayed} of {s.days} days replayed
            </small>
          ) : null}
        </td>
        <td data-label="Booked">
          <Booked gross={s.gross} net={s.booked} charges={s.charges} />
        </td>
        <td data-label="Kept">
          <b>{fin(s.kept) ? `${s.kept}%` : "—"}</b>
        </td>
        <td data-label="Cost of late exit">
          <Cost left={s.left} extra={s.extra} />
        </td>
      </tr>
    </tfoot>
  );
}

/**
 * Replay old days (6 Dec 2026, the owner: "Yes, add it"): the days of the period with no replay have no Best possible, Kept or
 * Cost — a press replays them one after another on Zerodha's 1-minute prices (the server's job: no AI, no order), with
 * progress and a stop. Days Zerodha has no prices for are counted and can be tried again.
 */
export function ReplayBar({ info, range, onChanged }) {
  const [job, setJob] = useState(info ? info.job : null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const polls = useRef(0);
  useEffect(() => setJob(info ? info.job : null), [info]);
  const running = Boolean(job && job.running);
  useEffect(() => {
    if (!running) return undefined;
    const id = setInterval(() => {
      api("/api/admin/analysis/retro/replay")
        .then((x) => {
          const next = x && x.job;
          setJob(next);
          polls.current += 1;
          // the table follows every few days, and once more at the end
          if (!next || !next.running || polls.current % 4 === 0) onChanged();
        })
        .catch(() => {});
    }, 2500);
    return () => clearInterval(id);
  }, [running, onChanged]);
  const start = (retry = false) => {
    setBusy(true);
    setErr("");
    api("/api/admin/analysis/retro/replay", { method: "POST", body: { from: range.from, to: range.to, retry } })
      .then((x) => {
        setJob(x && x.job);
        if (x && x.job && !x.job.running) onChanged();
      })
      .catch((e) => setErr((e && e.message) || "The replay could not start."))
      .finally(() => setBusy(false));
  };
  const stop = () => api("/api/admin/analysis/retro/replay/stop", { method: "POST", body: {} }).then((x) => setJob(x && x.job)).catch(() => {});
  if (!info) return null;
  const missing = info.missing || 0;
  const noPrices = info.noPrices || 0;
  const finished = job && !job.running && job.total > 0 && job.finishedAt;
  if (!running && !finished && !missing && !noPrices && !err) return null;
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  return (
    <div className="rd-replay" role="status">
      {running ? (
        <>
          <p>
            <b>Replaying day {Math.min(job.done + 1, job.total)} of {job.total}</b>
            {job.current ? ` · ${dayLong(job.current)}` : ""}
            {job.stopping ? " · stopping after this day…" : ""}
          </p>
          <span className="rd-replay__bar" aria-hidden="true">
            <i style={{ width: `${job.total ? Math.round((job.done / job.total) * 100) : 0}%` }} />
          </span>
          <button type="button" onClick={stop} disabled={job.stopping}>
            Stop
          </button>
          <small>Zerodha’s 1-minute prices, one day after another. The table fills in as each day is done.</small>
        </>
      ) : (
        <>
          {finished && (
            <p>
              <b>Replayed {plural(job.measured, "day")}</b>
              {job.noPrices ? ` · ${plural(job.noPrices, "day")} had no prices from Zerodha` : ""}
              {job.failed ? ` · ${job.failed} could not be read` : ""}.
            </p>
          )}
          {missing > 0 && (
            <p>
              <b>{plural(missing, "day")}</b> in this period {missing === 1 ? "has" : "have"} not been replayed yet, so Best possible, Kept and Cost of late exit are blank for {missing === 1 ? "it" : "them"}.
            </p>
          )}
          {missing === 0 && noPrices > 0 && (
            <p>
              <b>{plural(noPrices, "day")}</b> could not be replayed: Zerodha had no 1-minute prices for {noPrices === 1 ? "it" : "them"} (a renamed or delisted stock, or delivery trades only).
            </p>
          )}
          {missing > 0 && (
            <button type="button" className="rd-replay__go" onClick={() => start(false)} disabled={busy}>
              {busy ? "Starting…" : `Replay ${plural(missing, "day")}`}
            </button>
          )}
          {missing === 0 && noPrices > 0 && (
            <button type="button" onClick={() => start(true)} disabled={busy}>
              {busy ? "Starting…" : "Try them again"}
            </button>
          )}
          {missing > 0 && <small>Reads Zerodha’s 1-minute prices for each day, one after another (Zerodha must be connected). No AI, no orders.</small>}
        </>
      )}
      {(err || (job && job.error)) && <p className="rd-warn">{err || job.error}</p>}
    </div>
  );
}

function Trades({ d }) {
  if (!d.tradesList.length) return <p className="rd-dim">This day’s trades have not been replayed yet: only what was booked is known. The last 60 days are replayed by themselves; for an older day press Replay above the table.</p>;
  return (
    <table className="rd-inner">
      <thead>
        <tr>
          <th scope="col">Stock</th>
          <th scope="col">In → out</th>
          <th scope="col">Best moment</th>
          <th scope="col">Booked</th>
          <th scope="col">Left / extra loss</th>
          <th scope="col">What happened</th>
        </tr>
      </thead>
      <tbody>
        {d.tradesList.map((t) => (
          <tr key={t.id}>
            <td data-label="Stock">
              <b>{t.symbol}</b>
              <small>
                {t.side === "short" ? "short" : "long"} · {t.qty}
              </small>
            </td>
            <td data-label="In → out">
              {t.entryClock || "—"} → {t.exitClock || "—"}
              {fin(t.holdMin) ? <small>{t.holdMin} min</small> : null}
            </td>
            <td data-label="Best moment">
              {t.best ? (
                <>
                  <b className={tone(t.best.pnl)}>{signed(t.best.pnl)}</b>
                  <small>
                    {t.best.kind === "profit" ? "max profit" : "least loss"} at {t.best.clock || "—"}
                  </small>
                </>
              ) : (
                <span className="rd-dim">not replayed</span>
              )}
            </td>
            <td data-label="Booked">
              <b className={tone(fin(t.gross) ? t.gross : t.booked)}>{signed(fin(t.gross) ? t.gross : t.booked)}</b>
              <small>
                {fin(t.gross) && fin(t.booked) && Math.abs(t.gross - t.booked) >= 0.5 ? `net ${signed(t.booked)} · ` : ""}at {t.exitClock || "—"}
              </small>
            </td>
            <td data-label="Left / extra loss">{fin(t.left) && t.left > 0 ? `left ${inr(t.left)}` : fin(t.extraLoss) && t.extraLoss > 0 ? `${inr(t.extraLoss)} beyond the least loss` : "—"}</td>
            <td data-label="What happened">
              <span className={`rd-out is-${DOT[t.outcome] || "none"}`}>{t.outcomeName}</span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function DayRow({ d, open, onToggle }) {
  const events = d.events.map((e) => e.label).join(", ");
  return (
    <>
      <tr className={`rd-day${open ? " is-open" : ""}${d.booked > 0 ? " is-green" : d.booked < 0 ? " is-red" : ""}`}>
        <th scope="row" className="rd-date">
          <button type="button" aria-expanded={open} aria-label={`${dayLong(d.date)}, ${d.weekday}: ${open ? "hide" : "show"} its trades${events ? ` (${events})` : ""}`} onClick={() => onToggle(d.date)}>
            <i aria-hidden="true" />
            <b>{dayLong(d.date)}</b>
            <small>
              {String(d.weekday || "").slice(0, 3)}
              {d.events.map((e, i) => (
                <em key={i} className="rd-chip">
                  {e.label}
                </em>
              ))}
            </small>
          </button>
        </th>
        <td data-label="Trades">
          <b className="rd-count">{d.trades}</b>
        </td>
        <td data-label="Best possible">
          {fin(d.peak) ? d.peak > 0 ? <b className="rd-amt is-up">{signed(d.peak)}</b> : <b className="rd-amt">₹0</b> : <span className="rd-dim">not replayed</span>}
          {d.bestTrade ? (
            <small>
              {d.bestTrade.symbol} at {d.bestTrade.clock}
            </small>
          ) : fin(d.peak) && d.peak <= 0 ? (
            <small>never in profit</small>
          ) : null}
        </td>
        <td data-label="Booked">
          <Booked gross={d.gross} net={d.booked} charges={d.charges} last={d.lastExit} />
        </td>
        <td data-label="Kept">
          {fin(d.capture) ? (
            <span className={`rd-kept${d.capture >= 70 ? " is-good" : d.capture < 30 ? " is-bad" : ""}`}>
              <i style={{ width: `${Math.max(0, Math.min(100, d.capture))}%` }} aria-hidden="true" />
              <b>{d.capture}%</b>
            </span>
          ) : (
            <span className="rd-dim">—</span>
          )}
        </td>
        <td data-label="Cost of late exit">
          <Cost left={d.left} extra={d.extraLoss} least={d.leastLoss} />
        </td>
      </tr>
      {open && (
        <tr className="rd-detail">
          <td colSpan={COLS.length}>
            <Trades d={d} />
          </td>
        </tr>
      )}
    </>
  );
}

export default function RetroDays() {
  const [sel, setSel] = useState(readSel);
  const [custom, setCustom] = useState(sel.kind === "custom");
  const [draft, setDraft] = useState(() => (sel.kind === "custom" ? { from: sel.from, to: sel.to } : { from: "", to: "" }));
  const [state, setState] = useState({ data: null, error: "", loading: true });
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [openDays, setOpenDays] = useState(() => new Set());
  const seq = useRef(0);
  const today = istToday();
  const range = rangeOf(sel, today);
  const period = periodOf(sel, range, today);

  const load = useCallback(() => {
    const mine = ++seq.current;
    const key = `${range.from || ""}|${range.to || ""}`;
    const q = new URLSearchParams({ ...(range.from ? { from: range.from } : {}), ...(range.to ? { to: range.to } : {}) });
    api(`/api/admin/analysis/retro${q.toString() ? `?${q}` : ""}`)
      .then((d) => mine === seq.current && setState({ data: d, error: "", loading: false, key }))
      // a failure keeps the figures only when they are this period's: another period's never stay under this title (28 Dec 2026)
      .catch((e) => mine === seq.current && setState((s) => ({ data: s.key === key ? s.data : null, error: (e && e.message) || "Could not be read.", loading: false, key })));
  }, [range.from, range.to]);
  useEffect(() => {
    load();
    // a trade saved or replayed anywhere is read at once (the live channel); the clock keeps it current otherwise
    return everyVisible(load, 60000, { topics: ["analysis", "trading"] });
  }, [load]);
  // the choice made on this table in another tab is followed here
  useEffect(() => {
    const on = (e) => e.key === KEY && setSel(readSel());
    window.addEventListener("storage", on);
    return () => window.removeEventListener("storage", on);
  }, []);
  const choose = (next) => {
    setSel(next);
    if (next.kind !== "custom") setCustom(false);
    setPage(1);
    // the same days again (a second press on the same button) read nothing new, so they are not "reading"
    const r = rangeOf(next, today);
    if (r.from !== range.from || r.to !== range.to) setState((s) => ({ ...s, loading: true }));
    try {
      window.localStorage.setItem(KEY, JSON.stringify(next));
    } catch (_) {
      /* private mode: the choice lasts for this visit */
    }
  };

  const d = state.data;
  const t = d && d.totals;
  const test = FILTERS.find((f) => f[0] === filter)[2];
  const days = useMemo(() => ((d && d.days) || []).filter(test), [d, test]);
  useEffect(() => setPage(1), [filter]);
  const sum = useMemo(() => totalsOf(days), [days]);
  const pages = Math.max(1, Math.ceil(days.length / PER));
  const at = Math.min(page, pages);
  const shown = days.slice((at - 1) * PER, at * PER);
  const print = () => {
    const fileName = exitPrintName(period, filter);
    printInFrame(
      printHtml({
        days,
        sum,
        period,
        range: rangeWords(sel, range),
        filter: FILTER_WORDS[filter],
        at: new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }),
        hide: privacyOn(),
        fileName,
      }),
      document,
      undefined,
      fileName
    );
  };
  const toggle = useCallback(
    (date) =>
      setOpenDays((s) => {
        const n = new Set(s);
        if (n.has(date)) n.delete(date);
        else n.add(date);
        return n;
      }),
    []
  );

  return (
    <section className="rd" aria-labelledby="rd-h">
      <Reminder />
      <header className="rd-head">
        <div>
          <h3 id="rd-h">Exit timing, day by day</h3>
          <p className="rd-period">
            <b>{period.title}</b> · {period.dates}
          </p>
          <p>
            {t
              ? `${t.days} day${t.days === 1 ? "" : "s"} · ${t.trades} trades · ${fin(t.gross) ? `P&L ${signed(t.gross)} before charges · net ${signed(t.booked)}` : `booked ${signed(t.booked)}`}${fin(t.capture) ? ` · kept ${t.capture}% of the best possible` : ""}${state.loading ? " · reading…" : ""}`
              : state.loading
                ? "Reading your trades…"
                : "Your best moments against what you booked."}
          </p>
        </div>
      </header>
      <div className="rd-ranges" role="group" aria-label="Range">
        {BUTTONS.map((b) => {
          const on = b.id === "month" ? sel.kind === "month" && sel.m === today.slice(0, 7) : sel.kind === "last" && sel.id === b.id;
          return (
            <button key={b.id} type="button" className="rd-range" aria-pressed={on} data-tip={b.tip} onClick={() => choose(b.id === "month" ? { kind: "month", m: today.slice(0, 7) } : { kind: "last", id: b.id })}>
              {b.label}
            </button>
          );
        })}
        <label className="rd-fy">
          <span className="adm-sr">Financial year</span>
          <select value={sel.kind === "fy" ? String(sel.y) : ""} onChange={(e) => e.target.value && choose({ kind: "fy", y: Number(e.target.value) })} aria-label="Financial year">
            <option value="">Financial year</option>
            {fyList(today).map((y) => (
              <option key={y} value={y}>
                {fyLabel(y)}
              </option>
            ))}
          </select>
        </label>
        <label className="rd-fy rd-month">
          <span className="adm-sr">Month</span>
          <select value={sel.kind === "month" ? sel.m : ""} onChange={(e) => e.target.value && choose({ kind: "month", m: e.target.value })} aria-label="Month">
            <option value="">Month</option>
            {monthList(today).map((m) => (
              <option key={m} value={m}>
                {monthName(m)}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="rd-range rd-custom" aria-pressed={sel.kind === "custom" || custom} aria-expanded={custom} data-tip="Pick any dates" onClick={() => setCustom((c) => !c)}>
          Custom
        </button>
        <button type="button" className="rd-print" onClick={print} disabled={!days.length || state.loading} aria-label="Print this table or save it as PDF" data-tip="Print every day matching this range and filter, or choose Save as PDF in the print window.">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4.5 6V2.5h7V6M4.5 11.5H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v3.5a1 1 0 0 1-1 1h-1.5M4.5 9.5h7v4h-7z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
          </svg>
          <span>Print</span>
        </button>
      </div>
      {custom && (
        <form
          className="rd-pick"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.from && draft.to && draft.from <= draft.to) choose({ kind: "custom", from: draft.from, to: draft.to });
          }}
        >
          <DateRangeField value={draft} onChange={(v) => setDraft({ from: v.from || "", to: v.to || "" })} min="2014-01-01" max={today} label="From – to" placeholder="Pick the first and last day" title="Pick the first and last day" />
          <button type="submit" disabled={!draft.from || !draft.to || draft.from > draft.to}>
            Go
          </button>
        </form>
      )}
      <ReplayBar info={d && d.replay} range={range} onChanged={load} />
      <div className="rd-filters" role="group" aria-label="Show days">
        {FILTERS.map(([id, label, f]) => (
          <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>
            {label} <b>{((d && d.days) || []).filter(f).length}</b>
          </button>
        ))}
      </div>
      {state.error && (
        <p className="rd-warn" role="alert">
          {state.error}
        </p>
      )}
      {days.length ? (
        <div className="rd-scroll">
          <Strip s={sum} />
          <div className="rd-card">
          <table className="rd-table">
            <thead>
              <tr>
                {COLS.map(([name, line, tip]) => (
                  <th key={name} scope="col" data-tip={tip}>
                    <span>{name}</span>
                    <small>{line}</small>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((x) => (
                <DayRow key={x.date} d={x} open={openDays.has(x.date)} onToggle={toggle} />
              ))}
            </tbody>
            <Totals s={sum} />
          </table>
          </div>
          <p className="rd-cost">
            Exiting late cost you <b>{inr(sum.late)}</b>
            <span>
              {inr(sum.left)} of profit given back after the best moment + {inr(sum.extra)} of extra loss on losing trades
              {sum.leastDays ? ` (they booked ${inr(sum.bookedLoss)}; the smallest loss on offer was ${inr(sum.leastLoss)})` : ""}
            </span>
          </p>
        </div>
      ) : (
        !state.loading && <p className="rd-dim">No day in this range{filter !== "all" ? " under this filter" : ""}.</p>
      )}
      {days.length > PER && (
        <nav className="rd-pager" aria-label="Exit timing pages">
          <span>
            {(at - 1) * PER + 1}–{(at - 1) * PER + shown.length} of {days.length}
          </span>
          <button type="button" onClick={() => setPage(at - 1)} disabled={at <= 1}>
            ‹ Prev
          </button>
          <span aria-current="page">
            {at} / {pages}
          </span>
          <button type="button" onClick={() => setPage(at + 1)} disabled={at >= pages}>
            Next ›
          </button>
        </nav>
      )}
      {/* analytics and the AI review of exactly the days chosen above (range and filter) */}
      <Fold id="exit-ai" title="Analysis and AI review" jump="" note="win rate, timings, what to continue and avoid">
        <ExitInsights from={range.from} to={range.to} only={filter === "all" ? "" : filter} label={`${rangeWords(sel, range)}${filter === "all" ? "" : `, ${FILTERS.find((f) => f[0] === filter)[1].toLowerCase()}`}`} />
      </Fold>
      <p className="rd-dim rd-foot">
        <b>Best possible</b> adds up what each trade was up at its best moment while you held it (replayed on Zerodha’s 1-minute prices: the last 60 days by themselves, older days with the Replay button). <b>Booked</b> is the P&L before charges and taxes, so it compares straight with Best possible; the net under it is what reached your account after the charges. <b>Kept</b> is the profit booked (before charges) as a share of the best possible. <b>Cost of late exit</b> is the profit given back after the best moment plus any loss beyond the smallest loss a losing trade showed. The Journal’s Retrospective adds the mistakes and the AI review.
      </p>
    </section>
  );
}
