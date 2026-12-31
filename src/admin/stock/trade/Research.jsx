// Research: pre-market and post-market preparation for the watchlist.
//
// Each stock gets a data sheet straight from the desk (indicators, levels, setups and their
// backtests, the multi-time-frame verdict, the long-term view, the news check). With an
// AI key the model then writes a note per stock — bias, the levels that matter,
// if-then scenarios for the open, triggers and what would cancel the idea — and a summary
// across the list. It is preparation, not orders.

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AutoResearch, DirectionCard } from "./Direction";
import { useAuth } from "../../auth";
import { api } from "../../api";
import { everyVisible } from "../../visible";
import { Alert, Loading } from "../../ui";
import { useAiStatus } from "../../aiStatus";
import AiBrain from "../analyzer/AiBrain";
import IntradayResearch from "./IntradayResearch";
import { RsiWatch, TopPicks } from "./TopPicks";
import { LiveScanner } from "./LiveScanner";
import { SetupLab } from "./SetupLab";
import AutopilotPanel from "../autopilot/AutopilotPanel";
import StockResearch from "./StockResearch";
import DayPicks, { useDayPicks } from "../daypicks/DayPicks";
import MorningTen, { useMorningTen } from "../ten/MorningTen";
import HorizonCard, { HorizonBoard } from "../analyzer/HorizonCard";
import ConsensusCard from "../analyzer/ConsensusCard";
import AheadCard, { AheadBoard } from "../analyzer/AheadCard";
import EvidenceCard, { EvidenceBoard } from "../analyzer/EvidenceCard";
import { inr, isNum, num, pct, when } from "../analyzer/format";
import { PageBar, PageHead, PagePart, usePageTab } from "../../ux/PageKit";
import "./trade.css";

// The Journal's anatomy (23 Nov 2026): a head card, the sticky bar with the headline figures, and the page's sections
// as tabs. Every section stays mounted behind its tab (PagePart), so the live lists, the autopilot and the intraday
// plans' slot keep working exactly as they did on one long page.
const PARTS = [
  // 28 Nov 2026 (the owner): research one stock, picked from Zerodha's list or the watchlist — the first and default section
  { id: "stock", label: "Stock research", tip: "Pick any NSE stock (search Zerodha's list, or your watchlist): its full research on one screen, with the AI analyst." },
  // 29 Nov 2026: the NIFTY 500's most eligible intraday stocks today, long or short, with each call recorded, checked and learned from
  { id: "day", label: "Stocks of the Day", tip: "The NIFTY 500 stocks most eligible for intraday now, long or short — with plans, 5/15-minute forecasts, the verified record and the AI review." },
  // 4 Dec 2026: ten stocks before the open, prepared the evening before from the NIFTY 500's stored history and published at 8:00 AM
  { id: "ten", label: "Ten at 8 AM", tip: "The ten NIFTY 100 stocks expected to move most in the coming session, published at 8:00 AM: levels, lean, trend, reasons and the measured record. No AI." },
  { id: "prep", label: "Preparation", tip: "The research you ran for the next session: the summary, a note per stock, and the intraday plans." },
  { id: "top", label: "Top 10 & RSI watch", tip: "The Top 10 stocks to trade, picked by themselves, and the live RSI extremes of the NIFTY 500." },
  { id: "scanner", label: "Live scanner", tip: "The NIFTY 100 stocks eligible for intraday right now." },
  { id: "autopilot", label: "Autopilot", tip: "Playbooks, the event calendar and order proposals (never orders)." },
  { id: "setups", label: "Set-ups", tip: "The set-ups measured on this desk's own history." },
  { id: "records", label: "How the forecasts did", tip: "What the 15-minute forecaster, the early calls and the evidence desk have learned, and their measured records." },
];
const PART_IDS = PARTS.map((p) => p.id);

const PHASES = [
  { id: "pre", label: "Pre-market", tip: "Before the open: what to expect today, from yesterday’s close, the overnight world brief and the news." },
  { id: "post", label: "Post-market", tip: "After the close: what today did, and how to prepare for tomorrow’s session." },
];
const STEP = { starting: "starting", "world brief": "reading world markets", news: "checking the news", data: "gathering data", analysis: "writing the note", summary: "writing the summary", done: "done" };

function Sheet({ s }) {
  if (!s) return null;
  const ind = s.indicators || {};
  const pv = s.pivots || {};
  const cell = (k, v) =>
    v === null || v === undefined || v === "" ? null : (
      <div key={k}>
        <dt>{k}</dt>
        <dd>{v}</dd>
      </div>
    );
  const pick = (...names) => {
    for (const n of names) if (isNum(ind[n])) return ind[n];
    return null;
  };
  return (
    <dl className="rs-sheet">
      {cell("Last", inr(s.price && s.price.last))}
      {cell("Prev close", inr(s.price && s.price.prevClose))}
      {cell("ATR", isNum(s.atr) ? num(s.atr) : null)}
      {cell("Daily reading", s.reading ? `${s.reading.score ?? ""} ${s.reading.label || ""}`.trim() : null)}
      {cell("RSI (14)", isNum(pick("rsi14", "rsi")) ? num(pick("rsi14", "rsi"), 1) : null)}
      {cell("MACD hist.", isNum(pick("macdHist", "macdHistogram")) ? num(pick("macdHist", "macdHistogram")) : null)}
      {cell("ADX", isNum(pick("adx14", "adx")) ? num(pick("adx14", "adx"), 1) : null)}
      {cell("Stoch %K", isNum(ind.stochK) ? num(ind.stochK, 1) : null)}
      {cell("Bollinger %B", isNum(ind.bbPctB) ? num(ind.bbPctB) : null)}
      {cell("Supertrend", isNum(ind.supertrend) ? `${num(ind.supertrend)} ${ind.supertrendDir > 0 ? "▲" : ind.supertrendDir < 0 ? "▼" : ""}` : null)}
      {cell("Rel. volume", isNum(ind.relVolume) ? `${num(ind.relVolume)}×` : null)}
      {cell("ROC (20)", isNum(ind.roc20) ? pct(ind.roc20, 1) : null)}
      {cell("Pivot", isNum(pv.p) ? num(pv.p) : null)}
      {cell("R1 / S1", isNum(pv.r1) && isNum(pv.s1) ? `${num(pv.r1)} / ${num(pv.s1)}` : null)}
      {cell("52-wk range", s.week52 && isNum(s.week52.low) ? `${num(s.week52.low)} – ${num(s.week52.high)}` : null)}
      {cell("Swing view", s.swing ? `${s.swing.stance}${isNum(s.swing.score) ? ` (${s.swing.score > 0 ? "+" : ""}${s.swing.score})` : ""}` : null)}
      {cell("Long term", s.longTerm ? `${s.longTerm.stance} · ${s.longTerm.checks}` : null)}
      {cell("Intraday", s.intraday ? s.intraday.call : null)}
      {cell("Setups on", s.setups && s.setups.length ? s.setups.filter((x) => x.triggered).map((x) => x.name).join(", ") || "none" : null)}
      {cell("Warnings", s.warnings && s.warnings.length ? s.warnings.join(", ") : null)}
      {cell("Best backtest", s.bestBacktests && s.bestBacktests[0] ? `${s.bestBacktests[0].setup}: ${pct(s.bestBacktests[0].avgPerTradePct)} / trade over ${s.bestBacktests[0].trades}` : null)}
      {cell("News", s.news ? `${s.news.tone} — ${s.news.headline}` : null)}
    </dl>
  );
}

/** The next 15 minutes for one stock card: nothing is read until the card is opened (the first card starts open). */
function ResearchHorizon({ symbol, first }) {
  const [open, setOpen] = useState(Boolean(first));
  return (
    <details className="rs-ai" open={Boolean(first)} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Next 5 and 15 minutes — the consensus forecast, price, high, low, levels, the early calls (trend, reversal, momentum) and the check for {symbol}</summary>
      {open && <ConsensusCard symbol={symbol} compact />}
      {open && <HorizonCard symbol={symbol} compact />}
      {open && <AheadCard symbol={symbol} compact />}
      {open && <EvidenceCard symbol={symbol} compact />}
    </details>
  );
}

function StockNote({ row, onOpen, first = false }) {
  const n = row.note;
  return (
    <article className="an-card rs-stock">
      <header className="rs-stock__head">
        <h3>{row.symbol}</h3>
        {n && <span className={`rs-bias rs-bias--${n.bias}`}>{n.bias}</span>}
        {n && <small>{n.conviction} conviction</small>}
        {onOpen && (
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => onOpen(row.symbol)} data-tip="Open this stock on the trading desk.">
            Open on desk
          </button>
        )}
      </header>
      {row.error && <p className="adm-alert">{row.error}</p>}
      <DirectionCard d={row.direction} />
      <ResearchHorizon symbol={row.symbol} first={first} />
      <ResearchAi symbol={row.symbol} />
      {n && <p>{n.summary}</p>}
      {n && (
        <div className="rs-sec">
          <h4>Key levels</h4>
          <div className="rs-levels">
            {n.levels.resistances.map((x) => (
              <span key={`r${x}`} className="is-r">
                R {num(x)}
              </span>
            ))}
            {n.levels.pivot && <span className="is-p">Pivot {num(n.levels.pivot)}</span>}
            {n.levels.supports.map((x) => (
              <span key={`s${x}`} className="is-s">
                S {num(x)}
              </span>
            ))}
          </div>
          {n.levels.note && <p className="vd-note">{n.levels.note}</p>}
        </div>
      )}
      {n && n.scenarios.length > 0 && (
        <div className="rs-sec">
          <h4>Scenarios for the session</h4>
          <ul className="rs-scen">
            {n.scenarios.map((x, i) => (
              <li key={i}>
                <b>If</b> {x.if} — <b>then</b> {x.then}
              </li>
            ))}
          </ul>
        </div>
      )}
      {n && (
        <dl className="rs-plan">
          <div>
            <dt>Long trigger</dt>
            <dd>{n.plan.long || "—"}</dd>
          </div>
          <div>
            <dt>Short trigger (intraday)</dt>
            <dd>{n.plan.short || "—"}</dd>
          </div>
          <div>
            <dt>Cancels the idea</dt>
            <dd>{n.plan.invalidation || "—"}</dd>
          </div>
          <div>
            <dt>Stand aside if</dt>
            <dd>{n.plan.standAside || "—"}</dd>
          </div>
        </dl>
      )}
      {n && n.planNote && <p className="vd-note">{n.planNote}</p>}
      {n && (
        <details className="rs-sec">
          <summary>
            <b>Trend, momentum, volume, setups, news, risks</b>
          </summary>
          <p>
            <b>Trend.</b> {n.trend}
          </p>
          <p>
            <b>Momentum.</b> {n.momentum}
          </p>
          <p>
            <b>Volume and volatility.</b> {n.volume}
          </p>
          {n.setups.length > 0 && (
            <>
              <h4>Setups to watch</h4>
              <ul>
                {n.setups.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </>
          )}
          <p>
            <b>News.</b> {n.news}
          </p>
          {n.risks.length > 0 && (
            <>
              <h4>What argues against it</h4>
              <ul>
                {n.risks.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </>
          )}
          {n.checklist.length > 0 && (
            <>
              <h4>Check at the open</h4>
              <ul>
                {n.checklist.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </>
          )}
        </details>
      )}
      {row.sheet && (
        <details className="rs-sec" open={!n}>
          <summary>
            <b>Data sheet</b>
          </summary>
          <Sheet s={row.sheet} />
        </details>
      )}
    </article>
  );
}

/**
 * AI Research for one stock card: the desk's next-session outlook (arithmetic, no AI) and, on a press of
 * the button, every analyst's reading of the same numbers. Nothing loads until the card is opened.
 */
function ResearchAi({ symbol }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="rs-ai" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>AI Research — next trading day for {symbol}</summary>
      {open && <AiBrain symbol={symbol} live={false} marketHours={false} only="research" />}
    </details>
  );
}

/** "4 long · 3 short" from today's list, for the bar. */
/** The 8 AM list in a few words: how many are listed and whether it is published yet. */
const tenKpi = (d) => {
  const l = d && d.list;
  if (!l) return "not prepared yet";
  return `${l.picks.length} stocks · ${l.stage === "final" ? "published" : "draft"}`;
};

const dayKpi = (d) => {
  const list = d && d.snap && !d.stale ? d.snap.list : [];
  if (!list.length) return d && d.phase && d.phase.id === "pre" ? "from 9:20" : "none listed";
  const longs = list.filter((x) => x.side === "long").length;
  return `${longs} long · ${list.length - longs} short`;
};

export default function Research({ onOpen = null }) {
  const { user } = useAuth();
  const [st0, setSt] = useState(null);
  const [slot, setSlot] = useState(null); // where the intraday plans are shown: the wide pane
  const [hasPlans, setHasPlans] = useState(false);
  const aiNow = useAiStatus();
  const st = st0 && aiNow ? { ...st0, configured: aiNow.configured } : st0;
  const [error, setError] = useState("");
  const [phase, setPhase] = useState(null);
  const [picked, setPicked] = useState(null); // Set of symbols
  const [opts, setOpts] = useState({ news: false, world: false, useAi: true });
  const [report, setReport] = useState(null);
  const [shownId, setShownId] = useState("");
  const polling = useRef(null);
  const [part, setPart] = usePageTab("research", PART_IDS);
  // the Stocks of the Day (shared by its tab and the bar's headline figures)
  const day = useDayPicks();
  // the ten at 8 AM (its tab and the bar's figure)
  const ten = useMorningTen();

  const load = useCallback(async () => {
    try {
      const s = await api("/api/admin/ai/research");
      setSt(s);
      setPhase((p) => p || s.defaultPhase);
      setPicked((p) => p || new Set(s.watchlist));
      return s;
    } catch (e) {
      setError(e.message);
      return null;
    }
  }, []);

  const show = useCallback(async (id) => {
    if (!id) return;
    try {
      setReport(await api(`/api/admin/ai/research/${encodeURIComponent(id)}`));
      setShownId(id);
    } catch (e) {
      setError(e.message);
    }
  }, []);

  useEffect(() => {
    load().then((s) => s && s.reports[0] && show(s.reports[0].id));
    return () => clearInterval(polling.current);
  }, [load, show]);

  // while a job runs, follow it
  const running = Boolean(st && st.job && !st.job.finishedAt);
  useEffect(() => {
    if (!running) return undefined;
    polling.current = setInterval(async () => {
      const s = await load();
      if (s && s.job && s.job.finishedAt) {
        clearInterval(polling.current);
        if (s.job.reportId) show(s.job.reportId);
        if (s.job.error) setError(s.job.error);
      }
    }, 2000);
    return () => clearInterval(polling.current);
  }, [running, load, show]);

  // 6 Dec 2026: kept current while the page is open — a report finished elsewhere (the 08:45 / 16:00 automatic runs, or a run
  // started in another tab) shows up without a reload. Re-read quietly on the "research" topic, with a minute's safety net;
  // while a job runs here the 2-second follow above does the work. The newest report replaces the one on screen only when the
  // newest was the one on screen: a report picked from the list stays.
  useEffect(() => {
    if (running) return undefined;
    const quiet = () =>
      api("/api/admin/ai/research")
        .then((s) => s && setSt(s))
        .catch(() => {});
    return everyVisible(quiet, 60000, { catchUp: true, topics: ["research"] });
  }, [running]);
  const shownRef = useRef("");
  shownRef.current = shownId;
  const newestSeen = useRef(null);
  useEffect(() => {
    const newest = st0 && Array.isArray(st0.reports) && st0.reports[0] ? st0.reports[0].id : "";
    if (newestSeen.current === null) {
      if (st0) newestSeen.current = newest; // the first fill: the effect on opening shows it
      return;
    }
    if (!newest || newest === newestSeen.current) return;
    const was = newestSeen.current;
    newestSeen.current = newest;
    if (!shownRef.current || shownRef.current === was) show(newest);
  }, [st0, show]);

  const run = async () => {
    setError("");
    try {
      const s = await api("/api/admin/ai/research", { method: "POST", body: { phase, symbols: [...picked], news: opts.news, world: opts.world, useAi: opts.useAi } });
      setSt(s);
    } catch (e) {
      setError(e.message);
    }
  };

  if (!st) return error ? <Alert>{error}</Alert> : <Loading label="Loading research…" />;
  const job = st.job;
  const watch = st.watchlist;
  const toggle = (s) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(s)) n.delete(s);
      else n.add(s);
      return n;
    });

  const latest = st.reports[0] || null;
  const phaseLabel = (PHASES.find((p) => p.id === phase) || PHASES[0]).label;
  return (
    <>
    <PageHead
      title="Research"
      text="One stock in full, today's best intraday candidates from the NIFTY 500, ten stocks before the open at 8 AM, and what the desk prepared by itself."
    />
    <PageBar
      label={phaseLabel}
      labelTitle="Session"
      kpis={[
        // first sight: today's candidates and how the calls have done
        { label: "Stocks of the day", value: dayKpi(day.d) },
        { label: "Ten at 8 AM", value: tenKpi(ten.d), tip: "The list prepared the evening before and published at 8:00 AM on each trading day." },
        { label: "Calls (20 sessions)", value: day.d && day.d.record.total.n ? `${day.d.record.total.winPct}% made money` : "record building", more: true, tip: "Of the calls checked in the last 20 sessions, how many made money after costs." },
        { label: "Watchlist", value: `${watch.length} stock${watch.length === 1 ? "" : "s"}` },
        { label: "Last report", value: latest ? `${when(latest.at)} · ${latest.phase === "pre" ? "pre" : "post"}` : "none yet" },
        { label: "Researching", value: running ? `${job.done} of ${job.symbols.length}` : "idle", tone: running ? "warn" : "", more: true },
        { label: "AI notes", value: st.configured ? "on request" : "no key", more: true, tip: "AI credit is used only when you press Research with AI notes ticked." },
      ]}
      tabs={PARTS.map((p) => (p.id === "prep" && report ? { ...p, count: report.stocks.length } : p.id === "day" && day.d && day.d.snap ? { ...p, count: day.d.snap.list.length } : p.id === "ten" && ten.d && ten.d.list ? { ...p, count: ten.d.list.picks.length } : p))}
      tab={part}
      onTab={setPart}
      updatedAt={latest ? latest.at : null}
      onRefresh={() => load()}
      loading={running}
      tabsLabel="Research sections"
    />
    {part === "stock" && <StockResearch onOpen={onOpen} watchlist={watch} />}
    {part === "day" && <DayPicks data={day.d} error={day.error} reload={day.reload} onOpen={onOpen} group={day.group} setGroup={day.setGroup} />}
    {part === "ten" && <MorningTen data={ten.d} error={ten.error} reload={ten.reload} onOpen={onOpen} group={ten.group} setGroup={ten.setGroup} />}
    {/* the other sections stay mounted behind their tabs (the live lists and plans keep working) */}
    <div className={`rs${part === "prep" ? " rs--panes" : ""}`} hidden={part === "stock" || part === "day" || part === "ten"}>
      {/* on a wide screen: what to prepare stays in view on the left of "Preparation", and what was prepared fills the right.
          The lists the desk makes by itself (the scanner, the Top 10, …) have the whole width: nothing on the left belongs to them */}
      <div className="rs-side" hidden={part !== "prep"}>
      <IntradayResearch watchlist={watch} onOpen={onOpen} slot={slot} onResults={setHasPlans} />
      <section className="an-card rs-controls">
        <header className="an-card__head">
          <div>
            <h3>Research · pre-market and post-market</h3>
            <AutoResearch canChange={Boolean(user && user.role === "superadmin")} />
            <p>
              Prepare the next session for your watchlist. Each stock gets a data sheet from the desk — indicators, levels, the seven setups and their backtests on that stock, the weekly/daily/intraday verdict, the long-term view and the news check.
              {st.configured ? " The AI then writes a note per stock and a summary across the list." : " Add an AI API key in the AI settings to have the AI write a note per stock."}
            </p>
          </div>
        </header>
        <div className="sv__ranges" role="group" aria-label="Phase">
          {PHASES.map((p) => (
            <button key={p.id} type="button" aria-pressed={phase === p.id} onClick={() => setPhase(p.id)} data-tip={p.tip}>
              {p.label}
            </button>
          ))}
        </div>
        {watch.length === 0 ? (
          <p className="adm-alert adm-alert--info">Your watchlist is empty. Add stocks on the Trading desk first.</p>
        ) : (
          <div className="rs-picks" role="group" aria-label="Stocks to research">
            {watch.map((s) => (
              <label key={s} className={`rs-pick ${picked && picked.has(s) ? "is-on" : ""}`}>
                <input type="checkbox" checked={Boolean(picked && picked.has(s))} onChange={() => toggle(s)} /> {s}
              </label>
            ))}
          </div>
        )}
        <div className="rs-run">
          <label className="tr-check">
            <input type="checkbox" checked={opts.useAi && st.configured} disabled={!st.configured} onChange={(e) => setOpts((o) => ({ ...o, useAi: e.target.checked }))} /> AI notes
          </label>
          <label className="tr-check" data-tip="A web search on each company first: results, orders, rating changes, what is scheduled. Slower, and it uses more tokens.">
            <input type="checkbox" checked={opts.news} disabled={!st.configured || !opts.useAi} onChange={(e) => setOpts((o) => ({ ...o, news: e.target.checked }))} /> Check company news
          </label>
          <label className="tr-check" data-tip="Gather a fresh world-markets brief first (US close, Asia, GIFT Nifty, crude, the rupee, events).">
            <input type="checkbox" checked={opts.world} disabled={!st.configured || !opts.useAi} onChange={(e) => setOpts((o) => ({ ...o, world: e.target.checked }))} /> Refresh world brief
          </label>
          <button type="button" className="adm-btn adm-btn--solid" disabled={running || !picked || picked.size === 0} onClick={run} data-tip="Run the research now. With AI notes on it uses your AI company's tokens — about one request per stock, plus one for the summary.">
            {running ? "Researching…" : `Research ${picked ? picked.size : 0} stock${picked && picked.size === 1 ? "" : "s"}`}
          </button>
        </div>
        {running && (
          <div className="rs-progress" role="status">
            <div className="rs-progress__bar">
              <i style={{ width: `${Math.round((job.done / job.symbols.length) * 100)}%` }} />
            </div>
            <small>
              {job.done} of {job.symbols.length}
              {job.current ? ` · ${job.current}: ${STEP[job.step] || job.step}` : job.step ? ` · ${STEP[job.step] || job.step}` : ""}
            </small>
          </div>
        )}
        <Alert>{error}</Alert>
        {st.reports.length > 0 && (
          <label className="tr-field">
            <span>Earlier reports</span>
            <select value={shownId} onChange={(e) => show(e.target.value)}>
              {st.reports.map((r) => (
                <option key={r.id} value={r.id}>
                  {when(r.at)} · {r.phase === "pre" ? "Pre-market" : "Post-market"} · {r.symbols.length} stocks{r.withAi ? "" : " (data only)"}
                </option>
              ))}
            </select>
          </label>
        )}
      </section>
      </div>
      <div className="rs-main">
        {/* made by themselves: the live NIFTY 100 scanner (eligible intraday stocks now), the Top 10 to
            trade, and the live RSI extremes of the NIFTY 500 */}
        <PagePart id="autopilot" tab={part}>
          <AutopilotPanel />
        </PagePart>
        <PagePart id="scanner" tab={part}>
          <LiveScanner onOpen={onOpen} />
        </PagePart>
        <PagePart id="setups" tab={part}>
          <SetupLab />
        </PagePart>
        <PagePart id="top" tab={part}>
          <TopPicks onOpen={onOpen} />
          <RsiWatch onOpen={onOpen} />
        </PagePart>
        <PagePart id="records" tab={part}>
        <details className="rs-ai rs-hzboard" open>
          <summary>15-minute forecaster — what it has learned and how it has done</summary>
          <HorizonBoard />
        </details>
        <details className="rs-ai rs-hzboard">
          <summary>Early calls (reversal, carry-on, momentum) — what they have learned and how they have done</summary>
          <AheadBoard />
        </details>
        <details className="rs-ai rs-hzboard">
          <summary>Evidence desk (40 techniques, order book, open interest, the world) — what each has measured</summary>
          <EvidenceBoard />
        </details>
        </PagePart>
        <PagePart id="prep" tab={part}>
        <div ref={setSlot} className="rs-slot" data-jump="Intraday plans" />
        {!report && !hasPlans && (
          <section className="an-card rs-empty">
            <h3>Nothing is prepared for this session yet</h3>
            <p>Pick the stocks, then choose what to prepare. Both appear here.</p>
            <ol>
              <li>
                <b>Plan for intraday</b> — for each stock the expected open and range, the trigger to go long or short, the opening-range break, and the record of those exact rules on that stock’s past sessions. Arithmetic only: no AI, no cost.
              </li>
              <li>
                <b>Research</b> — a data sheet per stock: indicators, levels, the seven setups with their backtests, and the verdict on three timeframes{st.configured ? ". With “AI notes” ticked the AI adds a note per stock and a summary across the list" : ""}.
              </li>
            </ol>
            <p className="vd-note">Research also runs by itself at 08:45 and 16:00 IST while Zerodha is connected; the latest report opens here.</p>
          </section>
        )}
      {report && (
        <>
          {report.summary && (
            <section className="an-card rs-summary" data-jump="Report">
              <h3>{report.summary.headline}</h3>
              <p className="vd-note">
                {report.phase === "pre" ? "Pre-market" : "Post-market"} · {when(report.at)} · {report.model}
              </p>
              <p>{report.summary.market}</p>
              <div className="rs-cols">
                <div>
                  <h4>Clearest set-ups</h4>
                  <ul>
                    {report.summary.focus.map((x) => (
                      <li key={x.symbol}>
                        <b>{x.symbol}</b> — {x.why}
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h4>Leave alone</h4>
                  <ul>
                    {report.summary.avoid.map((x) => (
                      <li key={x.symbol}>
                        <b>{x.symbol}</b> — {x.why}
                      </li>
                    ))}
                    {report.summary.avoid.length === 0 && <li>None named.</li>}
                  </ul>
                </div>
                <div>
                  <h4>First 30 minutes</h4>
                  <ul>
                    {report.summary.checklist.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                </div>
              </div>
              {report.summary.caveat && <p className="vd-note">{report.summary.caveat}</p>}
              {report.track && <p className="vd-note">{report.track.text}</p>}
            </section>
          )}
          {report.failures && report.failures.length > 0 && <p className="adm-alert">Not everything worked: {report.failures.map((f) => `${f.symbol} (${f.error})`).join("; ")}</p>}
          <div className="rs-stocks" data-jump="Stock notes">
            {report.stocks.map((r, i) => (
              <StockNote key={r.symbol} row={r} onOpen={onOpen} first={i === 0} />
            ))}
          </div>
          <p className="vd-note">Research is preparation from the data shown, not a recommendation to trade. Notes never imply a probability or a profit; check the levels yourself at the open.</p>
        </>
      )}
        </PagePart>
      </div>
    </div>
    </>
  );
}
