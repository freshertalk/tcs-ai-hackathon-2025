// The Journal's Retrospective (28 Nov 2026, the owner: "the whole idea is to do retrospective of my own trading style … so the
// trader can learn and grow and don't make the same mistake again; and if it happens again, show that it is getting repeated,
// with the count"). Day by day: each trade's best moment while held (the most it was up, or the least it was down) with its
// time, against what was booked and when; the day's events (expiries, results, your own); every costly habit with which time
// it is in your whole record. Above it, the period in charts, and the AI coach's review by the AI page's default model,
// or any model you choose on a press. Server: server/analysis/retro-days.js, the AI in server/ai/retrodesk.js.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api";
import { askWho, companyLabel, companyOf, SETUP } from "../review/aiChoice";
import { everyVisible } from "../../visible";
import { DateRangeField } from "../../DatePicker";
import "./retrospective.css";
import DayPrint, { pdfSheets, printSheets } from "./DayPrint";
import { dayWords, printName, spanWords, todayIst } from "../../ux/print";
import { snack } from "../../ux/snack";

const fin = (x) => typeof x === "number" && Number.isFinite(x);
const inr = (x, d = 0) => (fin(x) ? `${x < 0 ? "−" : ""}₹${Math.abs(x).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d })}` : "—");
const signed = (x, d = 0) => (fin(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}₹${Math.abs(x).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d })}` : "—");
const tone = (x) => (fin(x) && x !== 0 ? (x > 0 ? "is-up" : "is-down") : "");
const ordinal = (n) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};
const istToday = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const back = (today, days) => new Date(Date.parse(`${today}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
const fyStart = (today) => (Number(today.slice(5, 7)) >= 4 ? `${today.slice(0, 4)}-04-01` : `${Number(today.slice(0, 4)) - 1}-04-01`);
const shortDay = (k) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const longDay = (k) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** The outcomes' colours, in a fixed order (validated for colour-blind readers, light and dark; see retrospective.css). */
const OUTCOME_ORDER = ["near-best", "never-paid", "gave-back", "loss-cut", "winner-to-loser", "kept-most", "scratch", "unmeasured"];

const RANGES = [
  { id: "30", label: "Last 30 days" },
  { id: "90", label: "90 days" },
  { id: "fy", label: "This FY" },
  { id: "all", label: "All time" },
];
export function rangeOf(sel, today) {
  if (sel.id === "custom" && sel.from && sel.to) return { from: sel.from, to: sel.to };
  if (sel.id === "fy") return { from: fyStart(today), to: today };
  if (sel.id === "all") return { from: "", to: "" };
  return { from: back(today, sel.id === "30" ? 30 : 90), to: today };
}

/* ------------------------------------------------------------------ a small tooltip shared by the charts */
function useTip(box) {
  const [tip, setTip] = useState(null);
  const show = useCallback(
    (e, body) => {
      if (!box.current) return;
      const b = box.current.getBoundingClientRect();
      const t = e.currentTarget.getBoundingClientRect();
      const x = Math.max(110, Math.min(b.width - 110, t.left - b.left + t.width / 2));
      const y = t.top - b.top - 8;
      setTip({ x, y: y < 70 ? t.bottom - b.top + 8 : y, below: y < 70, body });
    },
    [box]
  );
  return [tip, show, () => setTip(null)];
}
const Tip = ({ tip }) =>
  tip ? (
    <div className={`rt-tip${tip.below ? " is-below" : ""}`} role="tooltip" style={{ left: tip.x, top: tip.y }}>
      {tip.body}
    </div>
  ) : null;

/* ------------------------------------------------------------------ charts */
/** Each day: what the best moments offered (outlined) against what was booked (filled green or red). One axis, rupees. */
function OfferChart({ days, onTip, offTip }) {
  const list = [...days].filter((d) => fin(d.booked) || fin(d.peak)).reverse().slice(-40);
  if (!list.length) return <p className="rt-dim">No day in this range has figures yet.</p>;
  const hi = Math.max(1, ...list.map((d) => Math.max(d.peak || 0, d.booked || 0)));
  const lo = Math.min(0, ...list.map((d) => Math.min(d.booked || 0, d.leastLoss || 0)));
  const H = 200;
  const pad = 22;
  const span = hi - lo || 1;
  const y = (v) => pad + ((hi - v) / span) * (H - pad * 2);
  const step = 26;
  const W = Math.max(320, list.length * step + 40);
  return (
    <div className="rt-scroll">
      <svg className="rt-svg" viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label="Each day: the profit on offer at the trades' best moments, against what was booked">
        <line x1="30" x2={W} y1={y(0)} y2={y(0)} className="rt-axis" />
        <text x="26" y={y(hi) + 4} className="rt-tick" textAnchor="end">
          {Math.round(hi / 1000)}k
        </text>
        {lo < 0 && (
          <text x="26" y={y(lo) + 4} className="rt-tick" textAnchor="end">
            {Math.round(lo / 1000)}k
          </text>
        )}
        {list.map((d, i) => {
          const x = 36 + i * step;
          const pk = d.peak || 0;
          const bk = d.booked || 0;
          const body = (
            <>
              <b>
                {d.weekday.slice(0, 3)}, {longDay(d.date)}
              </b>
              <span>
                On offer at the best moments <em className="is-up">{signed(d.peak)}</em>
              </span>
              <span>
                Booked <em className={tone(d.booked)}>{signed(d.booked)}</em>
                {fin(d.capture) ? ` · kept ${d.capture}%` : ""}
              </span>
              {fin(d.left) && d.left > 0 && <span>Left on the table {inr(d.left)}</span>}
              {d.events.length > 0 && <span>{d.events.map((e) => e.label).join(" · ")}</span>}
            </>
          );
          return (
            <g key={d.date} className="rt-hit" tabIndex={0} onMouseEnter={(e) => onTip(e, body)} onFocus={(e) => onTip(e, body)} onMouseLeave={offTip} onBlur={offTip}>
              <rect x={x - 3} y={pad - 6} width={step - 2} height={H - pad * 2 + 12} className="rt-band" />
              {pk > 0 && <rect x={x} y={y(pk)} width="9" height={Math.max(1, y(0) - y(pk))} rx="2" className="rt-peak" />}
              <rect x={x + 10} y={bk >= 0 ? y(bk) : y(0)} width="9" height={Math.max(1, Math.abs(y(bk) - y(0)))} rx="2" className={bk >= 0 ? "rt-up" : "rt-down"} />
              {d.events.length > 0 && <circle cx={x + 10} cy={H - 6} r="3" className={`rt-ev is-${d.events[0].kind}`} />}
              {i % Math.max(1, Math.ceil(list.length / 10)) === 0 && (
                <text x={x + 10} y={H - 12} className="rt-tick" textAnchor="middle">
                  {shortDay(d.date)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function Donut({ outcomes, onTip, offTip }) {
  const list = OUTCOME_ORDER.map((id) => outcomes.find((o) => o.id === id)).filter(Boolean);
  const total = list.reduce((a, o) => a + o.count, 0);
  if (!total) return <p className="rt-dim">No replayed trade in this range.</p>;
  const R = 62;
  const C = 2 * Math.PI * R;
  let at = 0;
  return (
    <div className="rt-donut">
      <svg viewBox="0 0 160 160" width="160" height="160" role="img" aria-label="How the trades ended, against their best moment">
        {list.map((o) => {
          const len = (o.count / total) * C;
          const seg = (
            <circle
              key={o.id}
              cx="80"
              cy="80"
              r={R}
              className={`rt-seg o-${o.id}`}
              strokeDasharray={`${Math.max(0, len - 2)} ${C - Math.max(0, len - 2)}`}
              strokeDashoffset={-at}
              tabIndex={0}
              onMouseEnter={(e) =>
                onTip(
                  e,
                  <>
                    <b>{o.name}</b>
                    <span>
                      {o.count} trade{o.count === 1 ? "" : "s"} · {Math.round((o.count / total) * 100)}%
                    </span>
                    <span>
                      Booked <em className={tone(o.net)}>{signed(o.net)}</em>
                    </span>
                  </>
                )
              }
              onMouseLeave={offTip}
            />
          );
          at += len;
          return seg;
        })}
        <text x="80" y="76" textAnchor="middle" className="rt-donut__n">
          {total}
        </text>
        <text x="80" y="94" textAnchor="middle" className="rt-donut__k">
          trades
        </text>
      </svg>
      <ul className="rt-legend">
        {list.map((o) => (
          <li key={o.id}>
            <i className={`o-${o.id}`} aria-hidden="true" />
            <span>{o.name}</span>
            <b>{o.count}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Horizontal bars: label, a bar for the value, the value in words. */
function Bars({ rows, value, label, words, signedBars = false, onTip, tipOf, offTip }) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(value(r) || 0)));
  return (
    <ul className={`rt-bars${signedBars ? " is-signed" : ""}`}>
      {rows.map((r) => {
        const v = value(r) || 0;
        const w = (Math.abs(v) / max) * (signedBars ? 50 : 100);
        return (
          <li key={label(r)} tabIndex={0} onMouseEnter={tipOf ? (e) => onTip(e, tipOf(r)) : undefined} onMouseLeave={offTip}>
            <span className="rt-bars__k">{label(r)}</span>
            <span className="rt-bars__track">
              <i className={signedBars ? (v >= 0 ? "is-up" : "is-down") : "is-hab"} style={signedBars ? { width: `${w}%`, [v >= 0 ? "left" : "right"]: "50%" } : { width: `${w}%` }} />
            </span>
            <span className="rt-bars__v">{words(r)}</span>
          </li>
        );
      })}
    </ul>
  );
}

/* ------------------------------------------------------------------ the AI coach */
function Coach({ ai, range, onDone }) {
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
    if (!company) return;
    setBusy(true);
    setErr("");
    try {
      await api("/api/admin/analysis/retro/ai", { method: "POST", body: { from: range.from, to: range.to, ...askWho(choices, company, model) } });
      onDone();
    } catch (e) {
      setErr(e.message || "The AI could not answer.");
    } finally {
      setBusy(false);
    }
  };
  const r = ai && ai.review;
  return (
    <section className="rt-card rt-coach" aria-labelledby="rt-coach-h">
      <header className="rt-card__head">
        <h3 id="rt-coach-h">AI coach</h3>
        {ai && ai.by && (
          <span className={`rt-pill ${ai.by.free ? "is-free" : "is-paid"}`}>
            {ai.by.company} · {ai.by.model.split("/").pop()} · {ai.by.free ? "free" : "paid"}
            {ai.by.auto ? " · by itself" : ""}
          </span>
        )}
      </header>
      <div className="rt-coach__bar">
        {choices.companies.length ? (
          <>
            <label>
              <span>Company</span>
              <select value={company ? company.id : ""} onChange={(e) => setPid(e.target.value)}>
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
                {(company ? company.models : []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="rt-go" onClick={run} disabled={busy || !company}>
              {busy ? "Reviewing…" : company && company.free ? "Review again (free)" : "Review with this model (paid)"}
            </button>
          </>
        ) : (
          <p className="rt-dim">{choices.setup || SETUP}</p>
        )}
      </div>
      {(err || (ai && ai.error)) && <p className="rt-warn">{err || ai.error}</p>}
      {ai && ai.running && <p className="rt-dim">The AI is reviewing these figures… it appears here by itself.</p>}
      {ai && ai.review && !ai.current && <p className="rt-dim">This review was written on earlier figures: {choices.auto ? "a new one is on its way." : "press the button for a new one."}</p>}
      {r ? (
        <div className="rt-coach__body">
          <p className="rt-coach__sum">{r.summary}</p>
          {r.repeating && r.repeating.length > 0 && (
            <>
              <h4>Keeps repeating</h4>
              <ul className="rt-cards is-bad">
                {r.repeating.map((x, i) => (
                  <li key={i}>
                    <b>{x.habit}</b>
                    <small>
                      {x.times}
                      {x.cost ? ` · ${x.cost}` : ""}
                    </small>
                    <span>{x.why}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {r.rules && r.rules.length > 0 && (
            <>
              <h4>Rules for the next sessions</h4>
              <ol className="rt-rules">
                {r.rules.map((x, i) => (
                  <li key={i}>
                    <b>{x.rule}</b>
                    <span>{x.why}</span>
                  </li>
                ))}
              </ol>
            </>
          )}
          {r.keep && r.keep.length > 0 && (
            <>
              <h4>Keep doing</h4>
              <ul className="rt-cards is-good">
                {r.keep.map((x, i) => (
                  <li key={i}>
                    <b>{x.title}</b>
                    <span>{x.evidence}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="rt-two">
            {r.events && (
              <p>
                <b>Event days</b> {r.events}
              </p>
            )}
            {r.timing && (
              <p>
                <b>Timing</b> {r.timing}
              </p>
            )}
          </div>
          {r.next && r.next.length > 0 && (
            <>
              <h4>Checklist for tomorrow</h4>
              <ul className="rt-check">
                {r.next.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </>
          )}
          <p className="rt-dim">A review of your own habits from the journal's figures — not a forecast and not financial advice.</p>
        </div>
      ) : (
        !(ai && ai.running) && choices.companies.length > 0 && <p className="rt-dim">{choices.auto ? "The review appears here once the AI has read this range." : "Press the button to have the AI read this range."}</p>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ the day table */
function DayRow({ d, open: openProp, onToggle }) {
  // open/closed is held by the table since 28 Nov 2026 (an open day's trades are printed too); alone, a row keeps its own
  const [openSelf, setOpenSelf] = useState(false);
  const open = typeof openProp === "boolean" ? openProp : openSelf;
  const setOpen = onToggle ? () => onToggle(d.date) : setOpenSelf;
  const repeats = d.habits.filter((h) => h.repeat);
  return (
    <>
      <tr className={open ? "is-open" : ""}>
        <th scope="row">
          <button type="button" className="rt-day" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <span aria-hidden="true">{open ? "▾" : "▸"}</span>
            <b>{longDay(d.date)}</b>
            <small>{d.weekday}</small>
          </button>
        </th>
        <td data-label="Event">{d.events.length ? d.events.map((e, i) => <em key={i} className={`rt-chip is-${e.kind}`}>{e.label}</em>) : <span className="rt-dim">—</span>}</td>
        <td data-label="Trades">{d.trades}</td>
        <td data-label="Best on offer">
          {fin(d.peak) ? <b className="is-up">{signed(d.peak)}</b> : <span className="rt-dim">not replayed</span>}
          {d.bestTrade && <small>max {d.bestTrade.symbol} at {d.bestTrade.clock}</small>}
        </td>
        <td data-label="Booked">
          <b className={tone(d.booked)}>{signed(d.booked)}</b>
          {d.lastExit && <small>last exit {d.lastExit}</small>}
        </td>
        <td data-label="Kept">{fin(d.capture) ? <span className={`rt-meter${d.capture >= 70 ? " is-good" : d.capture < 30 ? " is-bad" : ""}`} style={{ "--w": `${Math.max(0, Math.min(100, d.capture))}%` }}>{d.capture}%</span> : "—"}</td>
        <td data-label="Left on table">{fin(d.left) && d.left > 0 ? inr(d.left) : "—"}</td>
        <td data-label="Least loss vs booked loss">
          {fin(d.leastLoss) ? (
            <>
              {inr(d.leastLoss)} <span className="rt-dim">vs</span> <b className="is-down">{inr(d.bookedLoss)}</b>
            </>
          ) : (
            "—"
          )}
        </td>
        <td data-label="Mistakes">
          {d.habits.length ? (
            d.habits.map((h) => (
              <em key={h.id} className={`rt-hab${h.repeat ? " is-repeat" : ""}`} title={h.repeat ? `Seen ${h.upTo} times in your record` : "First time"}>
                {h.title}
                {h.repeat ? <b> ×{h.upTo}</b> : null}
              </em>
            ))
          ) : (
            <span className="rt-ok">clean</span>
          )}
          {repeats.length > 0 && <small className="rt-rep">⟲ repeating</small>}
        </td>
      </tr>
      {open && (
        <tr className="rt-detail">
          <td colSpan={9}>
            {d.tradesList.length ? (
              <table className="rt-inner">
                <thead>
                  <tr>
                    <th scope="col">Stock</th>
                    <th scope="col">In → out</th>
                    <th scope="col">Best moment</th>
                    <th scope="col">Booked</th>
                    <th scope="col">Left / extra loss</th>
                    <th scope="col">What happened</th>
                    <th scope="col">Habit · which time</th>
                  </tr>
                </thead>
                <tbody>
                  {d.tradesList.map((t) => (
                    <tr key={t.id}>
                      <td data-label="Stock">
                        <b>{t.symbol}</b> <small>{t.side === "short" ? "short" : "long"} · {t.qty}</small>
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
                          <span className="rt-dim">not replayed</span>
                        )}
                      </td>
                      <td data-label="Booked">
                        <b className={tone(t.booked)}>{signed(t.booked)}</b>
                        <small>at {t.exitClock || "—"}</small>
                      </td>
                      <td data-label="Left / extra loss">{fin(t.left) && t.left > 0 ? `left ${inr(t.left)}` : fin(t.extraLoss) && t.extraLoss > 0 ? `${inr(t.extraLoss)} beyond the least loss` : "—"}</td>
                      <td data-label="What happened">
                        <em className={`rt-chip o-${t.outcome}`}>{t.outcomeName}</em>
                      </td>
                      <td data-label="Habit · which time">
                        {t.habits.length
                          ? t.habits.map((h) => (
                              <em key={h.id} className={`rt-hab${h.repeat ? " is-repeat" : ""}`}>
                                {h.title} · {ordinal(h.nth)} time
                              </em>
                            ))
                          : <span className="rt-ok">clean</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="rt-dim">The trades of this day were not replayed (Zerodha keeps 1-minute prices for about 60 days): only what was booked is known.</p>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ the tab */
export default function Retrospective() {
  const today = istToday();
  const [sel, setSel] = useState(() => {
    try {
      const v = JSON.parse(window.localStorage.getItem("vpt.retro.range") || "null");
      return v && v.id ? v : { id: "90" };
    } catch (_) {
      return { id: "90" };
    }
  });
  const [draft, setDraft] = useState({ from: sel.from || "", to: sel.to || "" });
  const [custom, setCustom] = useState(sel.id === "custom");
  const [state, setState] = useState({ data: null, error: "", loading: true });
  const box = useRef(null);
  const [tip, onTip, offTip] = useTip(box);
  const range = rangeOf(sel, today);
  const seq = useRef(0);

  const load = useCallback(() => {
    const mine = ++seq.current;
    const q = new URLSearchParams({ ...(range.from ? { from: range.from } : {}), ...(range.to ? { to: range.to } : {}) });
    setState((s) => ({ ...s, loading: true }));
    api(`/api/admin/analysis/retro${q.toString() ? `?${q}` : ""}`)
      .then((d) => mine === seq.current && setState({ data: d, error: "", loading: false }))
      .catch((e) => mine === seq.current && setState((s) => ({ ...s, error: e.message || "Could not be read.", loading: false })));
  }, [range.from, range.to]);
  useEffect(() => {
    load();
    const stop = everyVisible(load, 60000, { topics: ["analysis", "trading"] });
    return stop;
  }, [load]);
  // while the review is being written, look again a little more often
  const running = Boolean(state.data && state.data.ai && state.data.ai.running);
  useEffect(() => {
    if (!running) return undefined;
    const id = setInterval(load, 8000);
    return () => clearInterval(id);
  }, [running, load]);
  const choose = (next) => {
    setSel(next);
    if (next.id !== "custom") setCustom(false);
    try {
      window.localStorage.setItem("vpt.retro.range", JSON.stringify(next));
    } catch (_) {
      /* remembered for this visit only */
    }
  };

  const d = state.data;
  const t = d && d.totals;
  const [filter, setFilter] = useState("all");
  const days = useMemo(() => {
    const list = (d && d.days) || [];
    if (filter === "repeat") return list.filter((x) => x.habits.some((h) => h.repeat));
    if (filter === "red") return list.filter((x) => (x.booked || 0) < 0);
    if (filter === "events") return list.filter((x) => x.events.length);
    if (filter === "leaky") return list.filter((x) => fin(x.capture) && x.capture < 40);
    return list;
  }, [d, filter]);

  // 28 Nov 2026 (the owner: "pagination, and Print prints only the displayed data … a PDF download"): the days in pages, which
  // days are open, and a print or PDF of exactly what the table shows
  const [perPage, setPerPage] = useState(() => {
    try {
      return Number(window.localStorage.getItem("vpt.retro.perPage")) || 10;
    } catch (_) {
      return 10;
    }
  });
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(days.length / perPage));
  useEffect(() => setPage(1), [filter, range.from, range.to, perPage]);
  const pageNow = Math.min(page, pages);
  const first = (pageNow - 1) * perPage;
  const shown = useMemo(() => days.slice(first, first + perPage), [days, first, perPage]);
  const [openDays, setOpenDays] = useState(() => new Set());
  const toggleDay = useCallback((date) => setOpenDays((s) => {
    const n = new Set(s);
    if (n.has(date)) n.delete(date);
    else n.add(date);
    return n;
  }), []);
  const [job, setJob] = useState(null); // "print" | "pdf" while the sheets are made
  const FILTER_WORDS = { all: "all days", repeat: "repeated mistakes", red: "red days", leaky: "kept under 40%", events: "event days" };
  const rangeWords = range.from || range.to ? `${range.from ? longDay(range.from) : "the start"} – ${range.to ? longDay(range.to) : "today"}` : "all time";
  const meta = { line: `${rangeWords} · ${FILTER_WORDS[filter] || "all days"} · days ${days.length ? first + 1 : 0}–${first + shown.length} of ${days.length}${pages > 1 ? ` (page ${pageNow} of ${pages})` : ""}` };
  // the name of the printout and of the PDF (6 Dec 2026, the owner: "the file name should be appropriate with the date range"):
  // "DrishtiAI - Retrospective day by day - 1 Nov 2026 to 6 Dec 2026 - Red days - page 2 of 3"
  const fileName = useMemo(() => {
    const to = (range.to || todayIst()).slice(0, 10);
    const span = range.from ? spanWords(range.from.slice(0, 10), to) : `All days to ${dayWords(to)}`;
    const which = filter && filter !== "all" && FILTER_WORDS[filter] ? FILTER_WORDS[filter].replace(/^./, (c) => c.toUpperCase()) : "";
    return printName("Retrospective day by day", span, which, pages > 1 ? `page ${pageNow} of ${pages}` : "");
  }, [range.from, range.to, filter, pages, pageNow]); // eslint-disable-line react-hooks/exhaustive-deps
  const onSheets = useCallback(
    (root) => {
      if (job === "print") printSheets(() => setJob(null), fileName);
      else if (job === "pdf") {
        const name = `${fileName}.pdf`;
        pdfSheets(root, name)
          .then((n) => snack(`Saved to this device as PDF (${n} sheet${n === 1 ? "" : "s"}).`, { tone: "ok", key: "rt-pdf" }))
          .catch((e) => snack(`Could not save the PDF: ${e.message || "the sheets could not be drawn."}`, { tone: "error", key: "rt-pdf" }))
          .finally(() => setJob(null));
      }
    },
    [job, fileName]
  );

  return (
    <section className="rt an-card" ref={box} aria-labelledby="rt-h" onMouseLeave={offTip}>
      <header className="rt-head">
        <div>
          <h2 id="rt-h">Retrospective</h2>
          <p>Your best moments against what you booked, day by day — and the habits that keep coming back, counted, so you can stop them.</p>
        </div>
        <div className="rt-tools">
          <div className="rt-chips" role="group" aria-label="Range">
            {RANGES.map((r) => (
              <button key={r.id} type="button" aria-pressed={sel.id === r.id} onClick={() => choose({ id: r.id })}>
                {r.label}
              </button>
            ))}
            <button type="button" aria-pressed={sel.id === "custom" || custom} aria-expanded={custom} onClick={() => setCustom((c) => !c)}>
              Custom
            </button>
          </div>
        </div>
      </header>
      {custom && (
        <form
          className="rt-pick"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.from && draft.to) choose({ id: "custom", from: draft.from, to: draft.to });
          }}
        >
          <DateRangeField value={draft} onChange={(v) => setDraft({ from: v.from || "", to: v.to || "" })} min="2014-01-01" max={today} label="From – to" title="Pick the first and last day" />
          <button type="submit" className="rt-go" disabled={!draft.from || !draft.to}>
            Go
          </button>
        </form>
      )}
      {state.error && <p className="rt-warn">{state.error}</p>}
      {!d && state.loading && <p className="rt-dim">Reading your trades…</p>}

      {d && t && (
        <>
          <dl className="rt-kpis">
            <div className="is-blue">
              <dt>Days · trades</dt>
              <dd>
                {t.days} · {t.trades}
              </dd>
              <dd className="dd-sub"><small>
                {t.greenDays} green · {t.redDays} red
              </small></dd>
            </div>
            <div className="is-green">
              <dt>On offer at the best</dt>
              <dd>{signed(t.peak)}</dd>
              <dd className="dd-sub"><small>{t.replayedDays} days replayed</small></dd>
            </div>
            <div className={t.booked >= 0 ? "is-green" : "is-red"}>
              <dt>Booked</dt>
              <dd className={tone(t.booked)}>{signed(t.booked)}</dd>
              <dd className="dd-sub"><small>{fin(t.capture) ? `kept ${t.capture}% of the profit on offer` : "—"}</small></dd>
            </div>
            <div className="is-amber">
              <dt>Left on the table</dt>
              <dd>{inr(t.left)}</dd>
              <dd className="dd-sub"><small>+ {inr(t.extraLoss)} lost beyond the least loss</small></dd>
            </div>
            <div className="is-red">
              <dt>Winners turned losers</dt>
              <dd>{t.winnersToLosers}</dd>
              <dd className="dd-sub"><small>trades that were up and closed red</small></dd>
            </div>
            <div className="is-purple">
              <dt>Repeated mistakes</dt>
              <dd>{t.repeats}</dd>
              <dd className="dd-sub"><small>{t.habits} habits found</small></dd>
            </div>
          </dl>

          <div className="rt-grid">
            <section className="rt-card rt-span2" aria-labelledby="rt-offer-h">
              <header className="rt-card__head">
                <h3 id="rt-offer-h">On offer vs booked, day by day</h3>
                <span className="rt-key">
                  <i className="rt-peak" /> best moments <i className="rt-up" /> booked profit <i className="rt-down" /> booked loss <i className="rt-ev is-weekly" /> event day
                </span>
              </header>
              <OfferChart days={d.days} onTip={onTip} offTip={offTip} />
            </section>
            <section className="rt-card" aria-labelledby="rt-out-h">
              <header className="rt-card__head">
                <h3 id="rt-out-h">How the trades ended</h3>
              </header>
              <Donut outcomes={d.outcomes} onTip={onTip} offTip={offTip} />
            </section>
            <section className="rt-card" aria-labelledby="rt-hab-h">
              <header className="rt-card__head">
                <h3 id="rt-hab-h">Mistakes that repeat</h3>
              </header>
              {d.habits.length ? (
                <Bars
                  rows={d.habits}
                  value={(h) => h.count}
                  label={(h) => h.title}
                  words={(h) => `${h.count}×${h.ever > h.count ? ` (${h.ever} ever)` : ""}`}
                  onTip={onTip}
                  offTip={offTip}
                  tipOf={(h) => (
                    <>
                      <b>{h.title}</b>
                      <span>
                        {h.count} in this range on {h.days} day{h.days === 1 ? "" : "s"} · {h.ever} in your whole record
                      </span>
                      <span>Cost {inr(h.cost)} · last on {h.lastDate ? longDay(h.lastDate) : "—"}</span>
                      {h.rule && <span className="rt-tip__rule">{h.rule}</span>}
                    </>
                  )}
                />
              ) : (
                <p className="rt-ok">No costly habit found in this range.</p>
              )}
            </section>
            <section className="rt-card" aria-labelledby="rt-wd-h">
              <header className="rt-card__head">
                <h3 id="rt-wd-h">By weekday (average a day)</h3>
              </header>
              {!d.weekdays.length && <p className="rt-dim">No day in this range has figures yet.</p>}
              <Bars signedBars rows={d.weekdays} value={(w) => w.avg} label={(w) => w.key.slice(0, 3)} words={(w) => signed(w.avg)} onTip={onTip} offTip={offTip} tipOf={(w) => <><b>{w.key}</b><span>{w.days} days · net {signed(w.net)} · {w.wins} green</span><span>{fin(w.capture) ? `kept ${w.capture}% of what was on offer` : ""}</span></>} />
            </section>
            <section className="rt-card" aria-labelledby="rt-ev-h">
              <header className="rt-card__head">
                <h3 id="rt-ev-h">Event days vs plain days</h3>
              </header>
              {!d.eventKinds.length && <p className="rt-dim">No day in this range has figures yet.</p>}
              <Bars signedBars rows={d.eventKinds} value={(k) => k.avg} label={(k) => k.key} words={(k) => `${signed(k.avg)} · ${k.days}d`} onTip={onTip} offTip={offTip} tipOf={(k) => <><b>{k.key}</b><span>{k.days} days · net {signed(k.net)} · average {signed(k.avg)}</span><span>{fin(k.capture) ? `kept ${k.capture}% of what was on offer` : ""}</span></>} />
            </section>
            <section className="rt-card" aria-labelledby="rt-hr-h">
              <header className="rt-card__head">
                <h3 id="rt-hr-h">By hour of the exit</h3>
              </header>
              {d.hours.length ? <Bars signedBars rows={d.hours} value={(h) => h.net} label={(h) => `${String(h.hour).padStart(2, "0")}:00`} words={(h) => signed(h.net)} onTip={onTip} offTip={offTip} tipOf={(h) => <><b>Exits {String(h.hour).padStart(2, "0")}:00–{String(h.hour).padStart(2, "0")}:59</b><span>{h.trades} trades · booked {signed(h.net)}</span><span>left on the table {inr(h.left)}</span></>} /> : <p className="rt-dim">No replayed exit yet.</p>}
            </section>
          </div>

          <Coach ai={d.ai} range={range} onDone={load} />

          <section className="rt-card" aria-labelledby="rt-days-h">
            <header className="rt-card__head">
              <h3 id="rt-days-h">Day by day</h3>
              <div className="rt-out" role="group" aria-label="Print or save this table">
                <button type="button" className="rt-outbtn is-primary" onClick={() => setJob("print")} disabled={!shown.length || Boolean(job)} data-tip="Print the days shown now (this page, this filter, with any open day's trades) on A4 landscape sheets.">
                  {job === "print" ? "Preparing…" : "Print"}
                </button>
                <button type="button" className="rt-outbtn" onClick={() => setJob("pdf")} disabled={!shown.length || Boolean(job)} data-tip="Save the days shown now as a PDF on this device.">
                  {job === "pdf" ? "Saving…" : "Save PDF"}
                </button>
              </div>
              <div className="rt-chips" role="group" aria-label="Show days">
                {[
                  ["all", "All"],
                  ["repeat", "Repeated mistakes"],
                  ["red", "Red days"],
                  ["leaky", "Kept under 40%"],
                  ["events", "Event days"],
                ].map(([id, l]) => (
                  <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>
                    {l}
                  </button>
                ))}
              </div>
            </header>
            {days.length ? (
              <div className="rt-scroll">
                <table className="rt-table">
                  <thead>
                    <tr>
                      <th scope="col">Date · day</th>
                      <th scope="col">Event</th>
                      <th scope="col">Trades</th>
                      <th scope="col">Best on offer · when</th>
                      <th scope="col">Booked · when</th>
                      <th scope="col">Kept</th>
                      <th scope="col">Left on table</th>
                      <th scope="col">Least loss vs booked loss</th>
                      <th scope="col">Mistakes (×times in your record)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((x) => (
                      <DayRow key={x.date} d={x} open={openDays.has(x.date)} onToggle={toggleDay} />
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="rt-dim">No day in this range{filter !== "all" ? " under this filter" : ""}.</p>
            )}
            {days.length > 0 && (
              <nav className="rt-pager" aria-label="Day by day pages">
                <span className="rt-pager__count">
                  Showing {first + 1}–{first + shown.length} of {days.length} day{days.length === 1 ? "" : "s"}
                </span>
                <span className="rt-pager__nav">
                  <button type="button" onClick={() => setPage(pageNow - 1)} disabled={pageNow <= 1} aria-label="Previous page">
                    ‹ Prev
                  </button>
                  {Array.from({ length: pages }, (_, i) => i + 1)
                    .filter((n) => n === 1 || n === pages || Math.abs(n - pageNow) <= 1)
                    .map((n, i, arr) => (
                      <React.Fragment key={n}>
                        {i > 0 && n - arr[i - 1] > 1 && <span className="rt-pager__gap">…</span>}
                        <button type="button" aria-current={n === pageNow ? "page" : undefined} className={n === pageNow ? "is-on" : ""} onClick={() => setPage(n)}>
                          {n}
                        </button>
                      </React.Fragment>
                    ))}
                  <button type="button" onClick={() => setPage(pageNow + 1)} disabled={pageNow >= pages} aria-label="Next page">
                    Next ›
                  </button>
                </span>
                <label className="rt-pager__size">
                  <span>Per page</span>
                  <select
                    value={perPage}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setPerPage(v);
                      try {
                        window.localStorage.setItem("vpt.retro.perPage", String(v));
                      } catch (_) {
                        /* remembered for this visit only */
                      }
                    }}
                    aria-label="Days per page"
                  >
                    {[10, 20, 50, 100].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
              </nav>
            )}
            {job && <DayPrint days={shown} open={openDays} meta={meta} onReady={onSheets} />}
            <p className="rt-dim">
              The best moment of a trade is the most it was up while you held it (or the least it was down, when it never paid), from that day's 1-minute prices; Zerodha keeps them for about 60 days, so older days show what was booked. A mistake's count is over your whole record.
            </p>
          </section>
        </>
      )}
      <Tip tip={tip} />
    </section>
  );
}
