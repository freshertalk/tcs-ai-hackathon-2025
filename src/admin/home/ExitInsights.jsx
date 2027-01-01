// The analysis under "Exit timing, day by day" (3 Dec 2026, the owner: "AI will analyse everything … trading behaviour, timings,
// win rate, suggestions, what to continue, what to avoid; analytics like Google; free AI by default and paid to select; on the
// filtered data only"; 1 Jan 2027: the AI page's default model answers). It follows the table's range and filter exactly: pick December 2026 and every figure, chart and the AI's
// review are December's alone.
//
//   Figures and charts   worked out by the journal itself (server/analysis/insights.js): no AI, always there
//   Continue / avoid     plain rules on the record (a group needs a few trades), not predictions
//   AI review            the default model (by itself only where it may run on its own); any other company with a saved key on a press
// It advises on habits only: it never names a stock to buy or sell, and places nothing.

import React, { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { askWho, companyLabel, companyOf, SETUP } from "../stock/review/aiChoice";
import { everyVisible } from "../visible";
import "./exit-insights.css";

const fin = (x) => typeof x === "number" && Number.isFinite(x);
const inr = (x) => (fin(x) ? `${x < 0 ? "−" : ""}₹${Math.abs(x).toLocaleString("en-IN", { maximumFractionDigits: 0 })}` : "—");
const signed = (x) => (fin(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}₹${Math.abs(x).toLocaleString("en-IN", { maximumFractionDigits: 0 })}` : "—");
const tone = (x) => (fin(x) && x !== 0 ? (x > 0 ? "is-up" : "is-down") : "");
const pc = (x) => (fin(x) ? `${x}%` : "—");
const mins = (x) => (fin(x) ? `${x} min` : "—");
const shortDay = (k) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

/** Each day's result as a column, and the running total as a line: two charts, one scale each. */
function Trend({ equity }) {
  const W = 600;
  const H = 110;
  const step = W / equity.length;
  const maxN = Math.max(1, ...equity.map((e) => Math.abs(e.net)));
  const totals = equity.map((e) => e.total);
  const lo = Math.min(0, ...totals);
  const hi = Math.max(0, ...totals);
  const y = (v) => H - 4 - ((v - lo) / (hi - lo || 1)) * (H - 8);
  const line = equity.map((e, i) => `${i ? "L" : "M"}${(i * step + step / 2).toFixed(1)} ${y(e.total).toFixed(1)}`).join(" ");
  const first = equity[0];
  const last = equity[equity.length - 1];
  return (
    <div className="xi-two">
      <figure className="xi-card">
        <figcaption>Booked each day</figcaption>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Booked each day, ${equity.length} days; the largest ${inr(maxN)}`}>
          <line x1="0" x2={W} y1={H / 2} y2={H / 2} className="xi-axis" />
          {equity.map((e, i) => {
            const h = (Math.abs(e.net) / maxN) * (H / 2 - 3);
            return (
              <rect key={e.date} x={i * step + step * 0.15} width={Math.max(1, step * 0.7)} y={e.net >= 0 ? H / 2 - h : H / 2} height={Math.max(1, h)} className={e.net >= 0 ? "xi-up" : "xi-down"}>
                <title>{`${shortDay(e.date)}: ${signed(e.net)}`}</title>
              </rect>
            );
          })}
        </svg>
        <p>
          <span>{shortDay(first.date)}</span>
          <span>{shortDay(last.date)}</span>
        </p>
      </figure>
      <figure className="xi-card">
        <figcaption>
          Running total <b className={tone(last.total)}>{signed(last.total)}</b>
        </figcaption>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Running total from ${signed(first.total)} to ${signed(last.total)}`}>
          <line x1="0" x2={W} y1={y(0)} y2={y(0)} className="xi-axis" />
          <path d={line} className="xi-line" />
          {equity.map((e, i) => (
            <rect key={e.date} x={i * step} width={step} y="0" height={H} fill="transparent">
              <title>{`${shortDay(e.date)}: total ${signed(e.total)}`}</title>
            </rect>
          ))}
        </svg>
        <p>
          <span>{shortDay(first.date)}</span>
          <span>{shortDay(last.date)}</span>
        </p>
      </figure>
    </div>
  );
}

/** One group of trades as signed bars from the middle: the name, the money, the trades and the win rate. */
function Bars({ title, rows }) {
  if (!rows.length) return null;
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.net)));
  return (
    <figure className="xi-card">
      <figcaption>{title}</figcaption>
      <ul className="xi-bars">
        {rows.map((r) => (
          <li key={r.key}>
            <span className="xi-bars__k">{r.key}</span>
            <b className={tone(r.net)}>{signed(r.net)}</b>
            <span className="xi-bars__track" aria-hidden="true">
              <i className={r.net >= 0 ? "is-up" : "is-down"} style={{ width: `${(Math.abs(r.net) / max) * 50}%`, [r.net >= 0 ? "left" : "right"]: "50%" }} />
            </span>
            <small>
              {r.trades} trade{r.trades === 1 ? "" : "s"}
              {fin(r.winRate) ? ` · ${r.winRate}% won` : ""}
            </small>
          </li>
        ))}
      </ul>
    </figure>
  );
}

const Advice = ({ title, rows, good }) => (
  <section className={`xi-card xi-advice ${good ? "is-good" : "is-bad"}`}>
    <h4>{title}</h4>
    {rows.length ? (
      <ul>
        {rows.map((r) => (
          <li key={r.what}>
            <b>{r.what}</b>
            <span>
              <em className={tone(r.net)}>{signed(r.net)}</em> over {r.trades} trades{r.days ? ` on ${r.days} days` : ""} · {pc(r.winRate)} won
            </span>
          </li>
        ))}
      </ul>
    ) : (
      <p className="xi-dim">Nothing stands out yet in these days.</p>
    )}
  </section>
);

const List = ({ title, items, render }) =>
  items && items.length ? (
    <section>
      <h5>{title}</h5>
      <ul>
        {items.map((x, i) => (
          <li key={i}>{render(x)}</li>
        ))}
      </ul>
    </section>
  ) : null;

function Coach({ ai, body, onDone }) {
  const choices = (ai && ai.choices) || { companies: [] };
  const [pid, setPid] = useState("");
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const company = companyOf(choices, pid);
  useEffect(() => {
    if (company && !company.models.some((m) => m.id === model)) setModel(company.model);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [company && company.id]);
  const run = async () => {
    setBusy(true);
    setErr("");
    try {
      await api("/api/admin/analysis/retro/ai", { method: "POST", body: { ...body, ...askWho(choices, company, model) } });
      onDone();
    } catch (e) {
      setErr(e.message || "The AI could not answer.");
    }
    setBusy(false);
  };
  const r = ai && ai.review;
  return (
    <section className="xi-card xi-ai" aria-label="AI review of these days">
      <header>
        <h4>AI review</h4>
        {ai && ai.by && (
          <span className="xi-pill">
            {ai.by.company} · {String(ai.by.model).split("/").pop()} · {ai.by.free ? "free" : "paid"}
          </span>
        )}
      </header>
      {company ? (
        <div className="xi-ask">
          <label>
            <span>Company</span>
            <select value={company.id} onChange={(e) => setPid(e.target.value)}>
              {choices.companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {companyLabel(choices, c)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Model</span>
            <select value={model} onChange={(e) => setModel(e.target.value)}>
              {company.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <button type="button" onClick={run} disabled={busy}>
            {busy ? "Reviewing…" : company.free ? "Review these days (free)" : "Review with this model (paid)"}
          </button>
        </div>
      ) : (
        <p className="xi-dim">{choices.setup || SETUP}</p>
      )}
      {(err || (ai && ai.error)) && (
        <p className="xi-warn" role="alert">
          {err || ai.error}
        </p>
      )}
      {ai && ai.running && <p className="xi-dim">The AI is reviewing these days… it appears here by itself.</p>}
      {r && ai && !ai.current && <p className="xi-dim">Written on earlier figures; {choices.auto ? "a new one is on its way." : "press the button for a new one."}</p>}
      {r && (
        <div className="xi-review">
          <p className="xi-sum">{r.summary}</p>
          {r.behaviour && (
            <p>
              <b>How you trade.</b> {r.behaviour}
            </p>
          )}
          <div className="xi-two">
            <List title="Continue" items={r.keep} render={(x) => (<><b>{x.title}</b> {x.evidence}</>)} />
            <List title="Avoid" items={r.avoid} render={(x) => (<><b>{x.what}</b> {x.why}</>)} />
          </div>
          <List title="Rules for the next sessions" items={r.rules} render={(x) => (<><b>{x.rule}</b> {x.why}</>)} />
          <List title="Keeps repeating" items={r.repeating} render={(x) => (<><b>{x.habit}</b> {x.times}{x.cost ? ` · ${x.cost}` : ""}. {x.why}</>)} />
          {r.timing && (
            <p>
              <b>Timing.</b> {r.timing}
            </p>
          )}
          {r.events && (
            <p>
              <b>Event days.</b> {r.events}
            </p>
          )}
          <List title="Checklist for tomorrow" items={r.next} render={(x) => x} />
        </div>
      )}
      <p className="xi-dim">A review of your own habits from the journal’s figures — not a forecast and not financial advice.</p>
    </section>
  );
}

/** @param from / to / only  exactly what the table shows; label: that in words */
export default function ExitInsights({ from, to, only = "", label }) {
  const [state, setState] = useState({ key: "", data: null, error: "" });
  const seq = useRef(0);
  const key = `${from}|${to}|${only}`;
  const load = useCallback(() => {
    const mine = ++seq.current;
    const q = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}), ...(only ? { only } : {}) });
    api(`/api/admin/analysis/retro${q.toString() ? `?${q}` : ""}`)
      .then((d) => mine === seq.current && setState({ key: `${from}|${to}|${only}`, data: d, error: "" }))
      .catch((e) => mine === seq.current && setState((s) => ({ ...s, error: (e && e.message) || "Could not be read." })));
  }, [from, to, only]);
  useEffect(() => {
    load();
    return everyVisible(load, 60000, { topics: ["analysis", "trading"] });
  }, [load]);
  const running = Boolean(state.data && state.data.ai && state.data.ai.running);
  useEffect(() => {
    if (!running) return undefined;
    const id = setInterval(load, 8000);
    return () => clearInterval(id);
  }, [running, load]);

  // never show one range's figures under another's name while the new ones are on the way
  const d = state.key === key ? state.data : null;
  const x = d && d.insights;
  if (!x)
    return (
      <p className="xi-dim" role="status">
        {state.error || "Working out these days…"}
      </p>
    );
  const k = x.kpis;
  if (!k.trades) return <p className="xi-dim">No trade to analyse in {label}.</p>;
  const tiles = [
    ["Win rate", pc(k.winRate), `${k.trades} trades`],
    ["Green days", pc(k.dayWinRate), `${k.greenDays} of ${k.days}`],
    ["Net booked", signed(k.net), "after charges", tone(k.net)],
    ["Profit factor", fin(k.profitFactor) ? k.profitFactor : "—", "won ÷ lost; above 1 pays"],
    ["Per trade", signed(k.expectancy), "average result", tone(k.expectancy)],
    ["Average win / loss", `${inr(k.avgWin)} / ${inr(k.avgLoss)}`, "per winning and losing trade"],
    ["Held", `${mins(k.holdWin)} / ${mins(k.holdLoss)}`, "winners / losers"],
    ["Worst fall", inr(k.drawdown), `best ${k.bestStreak} green in a row, worst ${k.worstStreak} red`],
  ];
  return (
    <div className="xi">
      <p className="xi-dim">
        Analysis of {label}: {k.days} day{k.days === 1 ? "" : "s"}, {k.trades} trades.
      </p>
      <dl className="xi-tiles">
        {tiles.map(([t, v, s, c]) => (
          <div key={t}>
            <dt>{t}</dt>
            <dd className={c || ""}>{v}</dd>
            <dd className="dd-sub"><small>{s}</small></dd>
          </div>
        ))}
      </dl>
      {x.equity.length > 1 && <Trend equity={x.equity} />}
      <div className="xi-two">
        <Advice title="What to continue" rows={x.keep} good />
        <Advice title="What to avoid" rows={x.avoid} />
      </div>
      {x.notes.length > 0 && (
        <section className="xi-card">
          <h4>System suggestions</h4>
          <ul className="xi-notes">
            {x.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </section>
      )}
      <div className="xi-grid">
        <Bars title="By time of entry" rows={x.groups.entry} />
        <Bars title="By time of exit (hour)" rows={(d.hours || []).map((h) => ({ key: `${String(h.hour).padStart(2, "0")}:00`, net: h.net, trades: h.trades, winRate: null }))} />
        <Bars title="By holding time" rows={x.groups.hold} />
        <Bars title="Long or short" rows={x.groups.side} />
        <Bars title="By weekday" rows={x.groups.weekday} />
        <Bars title="By trades in a day" rows={x.groups.perDay} />
        <Bars title="Stocks: best and worst" rows={x.groups.symbol} />
        {d.outcomes && d.outcomes.length > 0 && <Bars title="How the trades ended" rows={d.outcomes.map((o) => ({ key: o.name, net: o.net, trades: o.count, winRate: null }))} />}
      </div>
      <p className="xi-dim">{x.need ? `“Continue” needs ${x.need.keep.trades} trades over ${x.need.keep.days} days in a group, “avoid” ${x.need.avoid.trades} over ${x.need.avoid.days}, and a result clear of luck.` : `“Continue” and “avoid” need at least ${x.minTrades} trades in a group.`} They describe what has happened, not what will.</p>
      <Coach ai={d.ai} body={{ from, to, ...(only ? { only } : {}) }} onDone={load} />
    </div>
  );
}
