// The market board: any NSE index's stocks in one table, laid out like NSE's live equity market
// page (pick NIFTY 50, NIFTY BANK, NIFTY NEXT 50, a broad or a sectoral index) — the index's own
// row on top, then top gainers and losers, the most traded, volume surges, RSI overbought and
// oversold, above or below VWAP, near the 52-week high or low.
// Live while the market trades (refreshed every 15 seconds); the last session's figures when it
// is closed. Prices, VWAP and volume come from Zerodha's quotes; RSI and the 52-week range from
// the screener's stored daily history with the live price as the newest bar.
//
// 30 Dec 2026: the stocks come first. The price, the change, the side of VWAP and how busy a stock is are the first columns (they
// were the sixth to the sixteenth); on a phone each stock is two lines and the list is chosen from a menu, where eleven tabs took
// five lines; the board as a heatmap, in 3D and in charts are views of it, one press away, instead of standing one under the other.

import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import PageAi, { usePageReview } from "../review/PageAi";
import ScreenerInsights from "../review/insights/Screener";
import { api } from "../../api";
import { Alert, Loading } from "../../ui";
import { day, inr, isNum, num, when } from "./format";
import "./board.css";
import { everyVisible } from "../../visible";
import { useLiveTicks } from "./liveTicks";
import { adminPath } from "../../paths";
import { canvasOk } from "../../motion/engine";
import { PHONE, useMedia } from "../terminal/useMedia";

const Skyline = lazy(() => import("../../motion/scenes").then((m) => ({ default: m.Skyline })));

const TABS = [
  { id: "gainers", label: "Top gainers", tip: "Up the most today, by % change.", test: (r) => r.changePct > 0, sort: ["changePct", -1] },
  { id: "losers", label: "Top losers", tip: "Down the most today, by % change.", test: (r) => r.changePct < 0, sort: ["changePct", 1] },
  { id: "active", label: "Most active", tip: "The most rupees traded today (volume × VWAP).", test: (r) => isNum(r.turnoverCr), sort: ["turnoverCr", -1] },
  { id: "surge", label: "Volume surge", tip: "Trading at least 1.5× its usual value by now (against its 20-day average day).", test: (r) => r.relTurnover >= 1.5, sort: ["relTurnover", -1] },
  { id: "overbought", label: "RSI overbought", tip: "Daily RSI 70 or above, with the live price as today’s bar.", test: (r) => r.rsi >= 70, sort: ["rsi", -1] },
  { id: "oversold", label: "RSI oversold", tip: "Daily RSI 30 or below, with the live price as today’s bar.", test: (r) => isNum(r.rsi) && r.rsi <= 30, sort: ["rsi", 1] },
  { id: "above", label: "Above VWAP", tip: "Trading above the day’s volume-weighted average price.", test: (r) => r.vsVwapPct > 0, sort: ["vsVwapPct", -1] },
  { id: "below", label: "Below VWAP", tip: "Trading below the day’s volume-weighted average price.", test: (r) => r.vsVwapPct < 0, sort: ["vsVwapPct", 1] },
  { id: "high52", label: "Near 52-wk high", tip: "Within 3% of the 52-week high (closing basis, plus today’s high).", test: (r) => isNum(r.fromHigh52Pct) && r.fromHigh52Pct >= -3, sort: ["fromHigh52Pct", -1] },
  { id: "low52", label: "Near 52-wk low", tip: "Within 3% of the 52-week low.", test: (r) => isNum(r.fromLow52Pct) && r.fromLow52Pct <= 3, sort: ["fromLow52Pct", 1] },
  { id: "all", label: "All", tip: "Every stock in the index, A to Z.", test: () => true, sort: ["symbol", 1] },
];

const SHORT = { long: "▲ Long", short: "▼ Short", wait: "Wait", "long-bias": "▲ Up", "short-bias": "▼ Down", neutral: "Neutral" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const INDEX_KEY = "vpt.board.index";
const storedIndex = () => {
  try {
    return window.localStorage.getItem(INDEX_KEY) || "nifty50";
  } catch (_) {
    return "nifty50";
  }
};

const pctText = (x) => (isNum(x) ? `${x > 0 ? "+" : ""}${x.toFixed(2)}%` : "—");
const tone = (x) => (isNum(x) ? (x > 0 ? "is-up" : x < 0 ? "is-down" : "") : "");
const vol = (v) => (!isNum(v) ? "—" : v >= 1e7 ? `${(v / 1e7).toFixed(2)} Cr` : v >= 1e5 ? `${(v / 1e5).toFixed(2)} L` : v >= 1e3 ? `${(v / 1e3).toFixed(1)} K` : String(v));

const signed = (x) => (isNum(x) ? `${x > 0 ? "+" : ""}${num(x, 2)}` : "—");
const rsiTone = (r) => (r.rsi >= 70 ? "mb-rsi--hot" : r.rsi <= 30 ? "mb-rsi--cold" : "");
const rsiArrow = (r) => (isNum(r.rsiPrev) ? (r.rsi > r.rsiPrev ? "↑" : r.rsi < r.rsiPrev ? "↓" : "") : "");
const rsiTip = (r) => (isNum(r.rsi) ? `RSI ${r.rsi}${isNum(r.rsiPrev) ? ` (yesterday ${r.rsiPrev})` : ""}${r.rsi >= 70 ? " — overbought" : r.rsi <= 30 ? " — oversold" : ""}` : undefined);

/** Where the price stands between the day's low and its high. */
function Range({ r }) {
  if (!isNum(r.high) || !isNum(r.low) || r.high <= r.low) return <span className="mb-dim">—</span>;
  const at = Math.max(0, Math.min(100, ((r.last - r.low) / (r.high - r.low)) * 100));
  return (
    <span className="mb-range" data-tip={`Low ${inr(r.low)} · high ${inr(r.high)} · now ${inr(r.last)}`}>
      <i style={{ left: `${at}%` }} />
    </span>
  );
}

/** What the AI said of a stock in this visit. */
function AiChips({ res }) {
  if (!res) return <span className="mb-dim">—</span>;
  return ["live", "research"].map((k) => {
    const x = res[k];
    if (!x) return null;
    return (
      <span key={k} className={`mb-aichip mb-aichip--${/^long/.test(x.call) ? "up" : /^short/.test(x.call) ? "down" : x.lean}`} data-tip={`${k === "live" ? "AI Live (next 30 min)" : "AI Research (next session)"}: ${x.agreement === null ? "" : `${x.agreement}% agree, `}${x.mode === "ensemble" ? `${x.n} AI analysts + the desk's arithmetic` : "desk's arithmetic only"}`}>
        {k === "live" ? "L" : "R"} {SHORT[x.call] || x.call}{x.agreement === null ? "" : ` ${x.agreement}%`}
      </span>
    );
  });
}

const yearTip = (r) => (isNum(r.high52) && isNum(r.low52) ? `52 weeks: low ${inr(r.low52)} · high ${inr(r.high52)}` : undefined);

// what an intraday trader reads first, then NSE's own columns
const COLS = [
  { id: "symbol", label: "Symbol", num: false },
  { id: "last", label: "LTP", index: true, cell: (r) => <b>{num(r.last, 2)}</b> },
  { id: "changePct", label: "% Change", index: true, cell: (r) => <span className={`mb-chip mb-pct ${tone(r.changePct)}`}>{pctText(r.changePct)}</span> },
  { id: "change", label: "Change", index: true, cls: (r) => tone(r.change), cell: (r) => signed(r.change) },
  { id: "vsVwapPct", label: "vs VWAP", cls: (r) => tone(r.vsVwapPct), cell: (r) => pctText(r.vsVwapPct) },
  { id: "relTurnover", label: "× usual", cls: (r) => (r.relTurnover >= 1.5 ? "is-up" : ""), cell: (r) => (isNum(r.relTurnover) ? `${num(r.relTurnover, 1)}×` : "—") },
  { id: "range", label: "Day range", index: true, sortable: false, cell: (r) => <Range r={r} /> },
  { id: "rsi", label: "RSI (14)", cls: (r) => `mb-rsi ${rsiTone(r)}`, tip: rsiTip, cell: (r) => (isNum(r.rsi) ? `${num(r.rsi, 1)} ${rsiArrow(r)}` : "—") },
  { id: "turnoverCr", label: "Value", cell: (r) => (isNum(r.turnoverCr) ? `${num(r.turnoverCr, 2)} Cr` : "—") },
  { id: "volume", label: "Volume", cell: (r) => vol(r.volume) },
  { id: "open", label: "Open", index: true },
  { id: "high", label: "High", index: true },
  { id: "low", label: "Low", index: true },
  { id: "prevClose", label: "Prev. close", index: true },
  { id: "vwap", label: "VWAP" },
  { id: "fromHigh52Pct", label: "From 52w high", tip: yearTip, cell: (r) => pctText(r.fromHigh52Pct) },
  { id: "fromLow52Pct", label: "From 52w low", tip: yearTip, cell: (r) => pctText(r.fromLow52Pct) },
];
const Cell = ({ c, r }) => (
  <td className={`${c.sortable === false ? "" : "is-num"} ${c.cls ? c.cls(r) : ""}`.trim()} data-tip={c.tip ? c.tip(r) : undefined}>
    {c.cell ? c.cell(r) : num(r[c.id], 2)}
  </td>
);

/** One stock on a phone: two lines, the price and the change first, then what an intraday trade turns on. */
function StockLine({ r, onOpen, res }) {
  return (
    <li>
      <button type="button" className="mb-ln" onClick={() => onOpen && onOpen(r.symbol)} aria-label={`${r.symbol}, ${num(r.last, 2)}, ${pctText(r.changePct)}. Open on the desk`}>
        <b className="mb-ln__s">{r.symbol}</b>
        <b className="mb-ln__p">{num(r.last, 2)}</b>
        <span className={`mb-chip mb-pct ${tone(r.changePct)}`}>{pctText(r.changePct)}</span>
        <small className="mb-ln__w">
          <span>
            VWAP <b className={tone(r.vsVwapPct)}>{pctText(r.vsVwapPct)}</b>
          </span>
          {isNum(r.relTurnover) && (
            <span>
              <b className={r.relTurnover >= 1.5 ? "is-up" : ""}>{num(r.relTurnover, 1)}×</b> usual
            </span>
          )}
          {isNum(r.rsi) && (
            <span>
              RSI <b className={rsiTone(r)}>{num(r.rsi, 0)}</b> {rsiArrow(r)}
            </span>
          )}
          {res && <AiChips res={res} />}
        </small>
        <Range r={r} />
      </button>
    </li>
  );
}
const FIRST = 12; // stocks a phone shows before "Show all"

/** The board as a heatmap: one tile per stock, its size by value traded, its colour by the day's change. */
function Heatmap({ rows, onOpen }) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(isNum(r.changePct) ? r.changePct : 0)), 2);
  const vals = rows.map((r) => (isNum(r.turnoverCr) && r.turnoverCr > 0 ? r.turnoverCr : 0.01));
  const top = Math.max(...vals);
  return (
    <div className="mb-heat" role="list" aria-label="Heatmap: size is value traded, colour is the change today">
      {rows.map((r, i) => {
        const c = isNum(r.changePct) ? r.changePct : 0;
        const a = Math.min(1, Math.abs(c) / max);
        const size = Math.sqrt(vals[i] / top); // area follows value traded
        return (
          <button
            key={r.symbol}
            type="button"
            role="listitem"
            className="mb-heat__t"
            style={{ flexGrow: Math.max(1, Math.round(size * 12)), flexBasis: `calc(70px + ${size.toFixed(2)} * var(--mb-heat, 150px))`, background: c === 0 ? "var(--surface-2)" : `color-mix(in srgb, ${c > 0 ? "var(--up)" : "var(--down)"} ${Math.round(18 + a * 62)}%, var(--surface))` }}
            onClick={() => onOpen && onOpen(r.symbol)}
            data-tip={`${r.symbol}: ${c > 0 ? "+" : ""}${num(c, 2)}% · ₹${num(r.last, 2)} · value ₹${num(r.turnoverCr, 1)} Cr`}
          >
            <b>{r.symbol}</b>
            <span>
              {c > 0 ? "+" : c < 0 ? "−" : ""}
              {num(Math.abs(c), 2)}%
            </span>
          </button>
        );
      })}
    </div>
  );
}

const VIEW_KEY = "vpt.board.view";
const VIEWS = [
  { id: "table", label: "List", tip: "Every stock with its price, change, VWAP, turnover, RSI and range." },
  { id: "heat", label: "Heatmap", tip: "One tile per stock: its size is the value traded, its colour the change today." },
  { id: "sky", label: "3D", tip: "The biggest moves of the group as towers." },
  { id: "charts", label: "Charts", tip: "Breadth, VWAP, RSI, leaders and laggards, and the heaviest trading." },
];
const storedView = () => {
  try {
    const v = window.localStorage.getItem(VIEW_KEY);
    return VIEWS.some((x) => x.id === v) ? v : "table";
  } catch (_) {
    return "table";
  }
};

/** @param onBoard  called with each reading of the board: the page's bar shows its headline figures */
export default function MarketBoard({ onOpen, onBoard }) {
  const phone = useMedia(PHONE);
  const [every, setEvery] = useState(false); // a phone's list opened in full
  const [view, setViewState] = useState(storedView);
  const setView = (v) => {
    setViewState(v);
    try {
      window.localStorage.setItem(VIEW_KEY, v);
    } catch (_) {
      /* remembered for this visit only */
    }
  };
  const [b, setB] = useState(null);
  const [err, setErr] = useState("");
  const [tab, setTab] = useState(() => {
    try {
      return window.sessionStorage.getItem("vpt.board.tab") || "gainers";
    } catch (_) {
      return "gainers";
    }
  });
  const [sort, setSort] = useState(null); // a header the user clicked: [column, direction]
  const [q, setQ] = useState("");
  const [index, setIndex] = useState(storedIndex);
  // AI one stock at a time (the default model; each stock is one of today's AI runs), for the top of the list shown
  const [ai, setAi] = useState({ running: false, kind: "", done: 0, total: 0, current: "", error: "" });
  const [aiRes, setAiRes] = useState({});
  const [aiN, setAiN] = useState(5);
  const stopAi = useRef(false);

  const seq = useRef(0); // only the newest request may answer: a slow reply for the index just left is dropped (28 Dec 2026)
  const load = useCallback(() => {
    seq.current += 1;
    const mine = seq.current;
    return api(`/api/admin/market/screener/board?index=${encodeURIComponent(index)}`)
      .then((d) => {
        if (mine !== seq.current) return;
        setB(d);
        setErr("");
        if (onBoard) onBoard(d);
      })
      .catch((e) => mine === seq.current && setErr(e.message));
  }, [index, onBoard]);
  // leaving the page ends the AI's round too: it would go on asking about stocks nobody is looking at
  useEffect(() => () => {
    stopAi.current = true;
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  // live: every 15 seconds while the page is in front; closed: every 5 minutes, only so that a page left open overnight or
  // before 9:15 notices the new session (it used to stop reading for good)
  const live = Boolean(b && b.live);
  useEffect(() => everyVisible(load, live ? 15000 : 300000, { topics: ["market"] }), [live, load]);

  const chooseIndex = (id) => {
    setIndex(id);
    setSort(null);
    try {
      window.localStorage.setItem(INDEX_KEY, id);
    } catch (_) {
      /* remembered for this visit only */
    }
  };

  const runAi = async (kind, symbols) => {
    stopAi.current = false;
    setAi({ running: true, kind, done: 0, total: symbols.length, current: "", error: "" });
    for (const sym of symbols) {
      if (stopAi.current) break;
      setAi((a) => ({ ...a, current: sym }));
      try {
        let j = await api(`/api/admin/ai/ensemble/${kind}/${encodeURIComponent(sym)}`, { method: "POST", body: {} });
        while (!j.finishedAt && !stopAi.current) {
          await sleep(1500);
          j = await api(`/api/admin/ai/ensemble/job/${j.id}`);
        }
        if (j.result) setAiRes((m) => ({ ...m, [sym]: { ...m[sym], [kind]: { call: j.result.final.call, lean: j.result.final.lean, agreement: j.result.final.agreement, mode: j.result.final.mode, n: j.result.analysts.filter((x) => x.status === "answered").length } } }));
        else if (j.error) setAi((a) => ({ ...a, error: `${sym}: ${j.error}` }));
      } catch (e) {
        setAi((a) => ({ ...a, error: `${sym}: ${e.message}` }));
        if (/Four AI runs|rate/i.test(e.message)) await sleep(8000);
      }
      setAi((a) => ({ ...a, done: a.done + 1 }));
    }
    setAi((a) => ({ ...a, running: false, current: "" }));
  };

  const pick = (id) => {
    setTab(id);
    setSort(null);
    setEvery(false);
    try {
      window.sessionStorage.setItem("vpt.board.tab", id);
    } catch (_) {
      /* remembered for this visit only */
    }
  };

  // LIVE (28 Nov 2026, the owner: "in sync with Kite without any delay"): the rows on screen — the first 80 of the tab in its
  // order, the stream's limit — take Zerodha's ticks between the board's 15-second reads: price, change and place against
  // VWAP move with every tick (redrawn once a second). The other columns (RSI, turnover, 52-week) come with the next read.
  const baseRows = useMemo(() => (b && b.rows ? b.rows : []), [b]);
  const liveSyms = useMemo(() => {
    const d0 = TABS.find((t) => t.id === tab) || TABS[0];
    const term = q.trim().toUpperCase();
    const [col, dir] = sort || d0.sort;
    return baseRows
      .filter(d0.test)
      .filter((r) => !term || r.symbol.includes(term) || String(r.name || "").toUpperCase().includes(term))
      .sort((x, y) => (col === "symbol" ? dir * String(x[col]).localeCompare(String(y[col])) : isNum(x[col]) && isNum(y[col]) ? dir * (x[col] - y[col]) : isNum(x[col]) ? -1 : 1))
      .slice(0, 80)
      .map((r) => r.symbol);
  }, [baseRows, tab, q, sort]);
  const ticks = useLiveTicks(liveSyms, Boolean(b && b.live && liveSyms.length));
  const rowsAll = useMemo(() => {
    const t = ticks.slow || {};
    if (!Object.keys(t).length) return baseRows;
    return baseRows.map((r) => {
      const k = t[r.symbol];
      if (!k || !isNum(k.last)) return r;
      const out = { ...r, last: k.last };
      if (isNum(k.changePct)) out.changePct = Math.round(k.changePct * 100) / 100;
      if (isNum(r.vwap) && r.vwap > 0) out.vsVwapPct = Math.round(((k.last - r.vwap) / r.vwap) * 10000) / 100;
      return out;
    });
  }, [baseRows, ticks.slow]);
  const boardSymbols = useMemo(() => rowsAll.map((r) => r.symbol), [rowsAll]);
  const [review, reloadReview] = usePageReview("screener", { index, symbols: boardSymbols });
  const counts = useMemo(() => Object.fromEntries(TABS.map((t) => [t.id, rowsAll.filter(t.test).length])), [rowsAll]);
  const def = TABS.find((t) => t.id === tab) || TABS[0];
  const rows = useMemo(() => {
    const term = q.trim().toUpperCase();
    const list = rowsAll.filter(def.test).filter((r) => !term || r.symbol.includes(term) || String(r.name || "").toUpperCase().includes(term));
    const [col, dir] = sort || def.sort;
    return list.sort((x, y) => {
      const a = x[col];
      const c = y[col];
      if (col === "symbol") return dir * String(a).localeCompare(String(c));
      if (!isNum(a) && !isNum(c)) return 0;
      if (!isNum(a)) return 1;
      if (!isNum(c)) return -1;
      return dir * (a - c);
    });
  }, [rowsAll, def, sort, q]);

  if (!b && !err) return <Loading label="Reading the index…" />;
  if (!b) return <Alert>{err}</Alert>;
  if (!b.ready) return <p className="adm-alert adm-alert--info">The board fills once the stock list is ready — use the history download under RSI search below (once, a few minutes).</p>;
  const ix = b.index;
  const groups = [...new Set((b.indices || []).map((x) => x.group))];

  const br = b.breadth;
  const total = br.advances + br.declines + br.unchanged || 1;
  const head = (c) => {
    const active = (sort || def.sort)[0] === c.id;
    const dir = (sort || def.sort)[1];
    if (c.sortable === false) return <th key={c.id} scope="col">{c.label}</th>;
    return (
      <th key={c.id} scope="col" className={c.num === false ? "" : "is-num"} aria-sort={active ? (dir > 0 ? "ascending" : "descending") : "none"}>
        <button type="button" className="mb-sort" onClick={() => setSort([c.id, active ? -dir : c.id === "symbol" ? 1 : -1])}>
          {c.label}
          {active ? (dir > 0 ? " ▲" : " ▼") : ""}
        </button>
      </th>
    );
  };

  const vwapKnown = rowsAll.filter((r) => isNum(r.vsVwapPct));
  const moves = rowsAll.filter((r) => isNum(r.changePct));
  const average = moves.length ? moves.reduce((n, r) => n + r.changePct, 0) / moves.length : null;
  const views = VIEWS.filter((v) => v.id !== "sky" || canvasOk());
  const shownView = views.some((v) => v.id === view) ? view : "table";
  const aiShown = Object.keys(aiRes).length > 0;
  const open = (sym) => onOpen && onOpen(sym);
  const list = phone && !every ? rows.slice(0, FIRST) : rows;
  const tools = (
    <>
      <input className="mb-find" value={q} onChange={(e) => setQ(e.target.value)} placeholder={phone ? "Filter" : "Filter by symbol or name"} aria-label="Filter the board" spellCheck="false" />
      <span className="mb-view" role="group" aria-label="View">
        {views.map((v) => (
          <button key={v.id} type="button" aria-pressed={shownView === v.id} onClick={() => setView(v.id)} data-tip={v.tip}>
            {v.label}
          </button>
        ))}
      </span>
    </>
  );

  return (
    <section className="an-card mb">
      <header className="mb-head">
        <h3>
          <span className="mb-head__t">Market board</span>
          <select className="mb-index" value={ix ? ix.id : index} onChange={(e) => chooseIndex(e.target.value)} aria-label="Index">
            {groups.map((g) => (
              <optgroup key={g} label={g}>
                {b.indices
                  .filter((x) => x.group === g)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name} ({x.count})
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
          <span className={`mb-live ${b.live ? "is-on" : ""}`} data-tip={b.live ? `${ticks.state === "live" ? "Prices move with Zerodha's ticks; the other columns are read" : "Read"} every 15 seconds, last at ${when(b.at)}.` : "The figures are the last session's, at its close."}>
            {b.live ? "● Live" : `Closed${b.session ? ` · figures of ${day(b.session)}` : ""}`}
          </span>
        </h3>
        <div className="mb-breadth" data-tip={`${br.advances} up · ${br.declines} down · ${br.unchanged} unchanged`}>
          <span className="mb-bar" aria-hidden="true">
            <i className="is-up" style={{ width: `${(br.advances / total) * 100}%` }} />
            <i className="is-down" style={{ width: `${(br.declines / total) * 100}%` }} />
          </span>
          <small>
            <b className="is-up">{br.advances}</b> up · <b className="is-down">{br.declines}</b> down{br.unchanged ? ` · ${br.unchanged} unchanged` : ""}
            {vwapKnown.length > 0 && ` · ${vwapKnown.filter((r) => r.vsVwapPct > 0).length} of ${vwapKnown.length} above VWAP`}
            {isNum(average) && (
              <>
                {" "}
                · average <b className={tone(average)}>{pctText(average)}</b>
              </>
            )}
          </small>
        </div>
        {!phone && <div className="mb-tools">{tools}</div>}
      </header>
      {(b.quoted < b.covered || b.withRsi < b.quoted) && (
        <p className="vd-note">
          {[b.quoted < b.covered ? `${b.quoted} of ${b.covered} stocks priced` : "", b.withRsi < b.quoted ? `RSI for ${b.withRsi} (the rest after the history download)` : ""].filter(Boolean).join(" · ")}
        </p>
      )}

      {err && <Alert>{`The board could not be read just now, so the figures below are from ${when(b.at)}. ${err}`}</Alert>}

      <div className="mb-bar2">
        {phone ? (
          <select className="mb-pick" value={tab} onChange={(e) => pick(e.target.value)} aria-label="Which stocks">
            {TABS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label} ({counts[t.id]})
              </option>
            ))}
          </select>
        ) : (
          <div className="mb-tabs" role="tablist" aria-label="Board">
            {TABS.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => pick(t.id)} data-tip={t.tip} className={t.id === "gainers" ? "is-g" : t.id === "losers" ? "is-l" : ""}>
                {t.label} <small>{counts[t.id]}</small>
              </button>
            ))}
          </div>
        )}
        {phone && tools}
      </div>

      {shownView === "charts" ? (
        <ScreenerInsights rows={rowsAll} breadth={br} indexName={ix ? ix.name : ""} onPick={onOpen} />
      ) : shownView === "sky" ? (
        <Suspense fallback={<Loading label="Drawing the board…" />}>
          <Skyline bare items={rowsAll} hrefOf={(s) => `${adminPath("/stock-report")}?s=${encodeURIComponent(s)}`} what="The board in 3D" />
        </Suspense>
      ) : rows.length === 0 ? (
        <p className="vd-note">No stock fits “{def.label}” right now.</p>
      ) : shownView === "heat" ? (
        <Heatmap rows={rows} onOpen={onOpen} />
      ) : phone ? (
        <>
          <ul className="mb-list" aria-label={def.label}>
            {list.map((r) => (
              <StockLine key={r.symbol} r={r} onOpen={onOpen} res={aiRes[r.symbol]} />
            ))}
          </ul>
          {rows.length > list.length && (
            <button type="button" data-ico="none" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => setEvery(true)}>
              Show all {rows.length}
            </button>
          )}
        </>
      ) : (
        <div className="mb-scroll">
          <table className="an-table mb-table">
            <thead>
              <tr>
                <th scope="col" className="is-num">#</th>
                {COLS.map(head)}
                {aiShown && <th scope="col">AI</th>}
              </tr>
            </thead>
            <tbody>
              {ix && ix.available && (
                <tr className="mb-ixrow">
                  <td className="is-num mb-dim" />
                  <th scope="row" className="mb-sym">
                    <b>{ix.name}</b>
                  </th>
                  {COLS.slice(1).map((c) => (c.index ? <Cell key={c.id} c={c} r={ix} /> : <td key={c.id} />))}
                  {aiShown && <td />}
                </tr>
              )}
              {rows.map((r, i) => (
                <tr key={r.symbol} onClick={() => open(r.symbol)} className={onOpen ? "is-link" : ""} title={`${r.name || r.symbol}${onOpen ? " · open on the desk" : ""}`}>
                  <td className="is-num mb-dim">{i + 1}</td>
                  <th scope="row" className="mb-sym">
                    <b>{r.symbol}</b>
                  </th>
                  {COLS.slice(1).map((c) => (
                    <Cell key={c.id} c={c} r={r} />
                  ))}
                  {aiShown && (
                    <td className="mb-aicell">
                      <AiChips res={aiRes[r.symbol]} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 28 Nov 2026: the AI's review of the index (NVIDIA's free models by themselves; a paid model on a press) */}
      <PageAi page="screener" title={`AI review · ${ix ? ix.name : "the index"}`} index={ix ? ix.id : index} data={review} onDone={reloadReview} onOpen={onOpen} />

      <div className="mb-ai-bar">
        <span className="mb-ai-bar__t" data-tip="Each stock is read by the default AI model together with the desk's own arithmetic, one stock after another. Each stock counts as one of today's AI runs (a limit on the AI Live / Research settings). Nothing starts until you press a button.">
          AI, one by one
        </span>
        <select value={aiN} onChange={(e) => setAiN(Number(e.target.value))} aria-label="How many stocks, from the top of the list" disabled={ai.running}>
          {[3, 5, 10].map((n) => (
            <option key={n} value={n}>
              top {n} shown
            </option>
          ))}
        </select>
        <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={ai.running || !b.live || rows.length === 0} onClick={() => runAi("live", rows.slice(0, aiN).map((r) => r.symbol))} data-tip={b.live ? "The next 15–30 minutes of each stock." : "AI Live needs the market open."}>
          AI Live
        </button>
        <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={ai.running || rows.length === 0} onClick={() => runAi("research", rows.slice(0, aiN).map((r) => r.symbol))} data-tip="The next trading session of each stock.">
          AI Research
        </button>
        {ai.running && (
          <>
            <span className="mb-ai-bar__p" role="status">
              {ai.kind === "live" ? "AI Live" : "AI Research"} · {ai.done}/{ai.total} · reading {ai.current}…
            </span>
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => (stopAi.current = true)}>
              Stop
            </button>
          </>
        )}
        {ai.error && <span className="mb-ai-bar__e">{ai.error}</span>}
      </div>
      <details className="mb-how">
        <summary>What the columns mean</summary>
        <p className="vd-note">
          Prices, VWAP (the exchange’s average traded price) and volume from Zerodha · RSI is the daily 14-period RSI with today’s price as the newest bar · “× usual” is today’s value traded against the
          stock’s 20-day average day · 52-week range on daily closes plus today’s high and low. Select a stock to open it on the desk. A list of movers is not a recommendation.
        </p>
      </details>
    </section>
  );
}
