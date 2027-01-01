// Research, one stock at a time (28 Nov 2026, the owner: "only provide individual stock details of research which I will select from
// dropdown or search, which bring data from KITE api stock name list … keep all first sight information upfront"). Pick a stock
// from Zerodha's NSE instrument list (search) or your watchlist (dropdown); everything the desk knows about it comes up in one
// screen, in Kite's look: the price and its ranges, the verdict and live call, the plan and the levels, the chart, the indicators,
// returns against the NIFTY, delivery and futures, the order book, the market around it, the news, the stock's event days, your
// own record on it with the mistakes that repeat (counted), and the AI analyst's reading by the AI page's default model (by
// itself only where that model may run on its own, else on a press). Server: server/dossier.js (the desk's figures), server/stock-research.js (events, record, AI).
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api";
import { askWho, companyLabel, companyOf, SETUP } from "../review/aiChoice";
import { everyVisible } from "../../visible";
import ConsensusCard from "../analyzer/ConsensusCard";
import HorizonCard from "../analyzer/HorizonCard";
import AheadCard from "../analyzer/AheadCard";
import EvidenceCard from "../analyzer/EvidenceCard";
import AiBrain from "../analyzer/AiBrain";
import CallCard from "./CallCard";
import "./stock-research.css";
import { usePartGate } from "../../ux/partGate";
import { useLivePrices } from "../../live/prices";

// the dossier's quote with a live tick's figures put in (only those the tick really has)
const withTick = (q, t) => {
  const ok = (x) => typeof x === "number" && Number.isFinite(x) && x > 0;
  const prevClose = ok(t.prevClose) ? t.prevClose : q.prevClose;
  const out = { ...q, last: t.last, live: true };
  if (ok(t.high)) out.high = Math.max(t.high, t.last);
  if (ok(t.low)) out.low = Math.min(t.low, t.last);
  if (ok(t.open)) out.open = t.open;
  if (ok(prevClose)) {
    out.prevClose = prevClose;
    out.changePct = Math.round(((t.last - prevClose) / prevClose) * 10000) / 100;
  } else if (typeof t.changePct === "number" && Number.isFinite(t.changePct)) out.changePct = t.changePct;
  return out;
};

const fin = (x) => typeof x === "number" && Number.isFinite(x);
const px = (x) => (fin(x) ? x.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—");
const pc = (x, d = 2) => (fin(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(d)}%` : "—");
const rs = (x) => (fin(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}₹${Math.abs(x).toLocaleString("en-IN", { maximumFractionDigits: 0 })}` : "—");
const tone = (x) => (fin(x) && x !== 0 ? (x > 0 ? "is-up" : "is-down") : "");
const vol = (x) => (!fin(x) ? "—" : x >= 1e7 ? `${(x / 1e7).toFixed(2)} Cr` : x >= 1e5 ? `${(x / 1e5).toFixed(2)} L` : x >= 1e3 ? `${(x / 1e3).toFixed(1)} K` : String(x));
const ordinal = (n) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};
const dayWords = (k) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const timeWords = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase() : "");
const SYM_KEY = "vpt.research.symbol";
const RECENT_KEY = "vpt.research.recent";
const read = (k, d) => {
  try {
    const v = window.localStorage.getItem(k);
    return v ? JSON.parse(v) : d;
  } catch (_) {
    return d;
  }
};
const write = (k, v) => {
  try {
    window.localStorage.setItem(k, JSON.stringify(v));
  } catch (_) {
    /* remembered for this visit only */
  }
};

/* ------------------------------------------------------------------ the picker: Zerodha's list, your watchlist, recent */
function StockPicker({ value, onPick, watchlist = [] }) {
  const [q, setQ] = useState("");
  const [list, setList] = useState([]);
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    const term = q.trim();
    if (!term) {
      setList([]);
      return undefined;
    }
    const mine = ++seq.current;
    const t = setTimeout(() => {
      api(`/api/admin/market/search?q=${encodeURIComponent(term)}`)
        .then((r) => mine === seq.current && (setList((r && r.results) || []), setHi(0)))
        .catch(() => mine === seq.current && setList([]));
    }, 180);
    return () => clearTimeout(t);
  }, [q]);
  const pick = (it) => {
    onPick(it.symbol, it.name || "");
    setQ("");
    setOpen(false);
  };
  const key = (e) => {
    if (!list.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setHi((h) => Math.min(list.length - 1, h + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHi((h) => Math.max(0, h - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(list[hi]);
    } else if (e.key === "Escape") setOpen(false);
  };
  return (
    <div className="rx-pick">
      <div className="rx-search">
        <span aria-hidden="true">⌕</span>
        <input
          type="search"
          value={q}
          placeholder="Search any NSE stock: name or symbol"
          aria-label="Search a stock"
          role="combobox"
          aria-expanded={open && list.length > 0}
          aria-autocomplete="list"
          aria-controls="rx-results"
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={key}
        />
        {open && list.length > 0 && (
          <ul className="rx-results" id="rx-results" role="listbox" aria-label="Stocks">
            {list.map((it, i) => (
              <li key={it.symbol} role="option" aria-selected={i === hi} className={i === hi ? "is-hi" : ""} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(it)} onMouseEnter={() => setHi(i)}>
                <b>{it.symbol}</b>
                <span>{it.name}</span>
                <small>NSE</small>
              </li>
            ))}
          </ul>
        )}
      </div>
      <label className="rx-wl">
        <span className="adm-sr">Your watchlist</span>
        <select value={watchlist.includes(value) ? value : ""} onChange={(e) => e.target.value && onPick(e.target.value, "")} aria-label="Your watchlist">
          <option value="">Your watchlist</option>
          {watchlist.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

/* ------------------------------------------------------------------ small marks */
function Range({ low, high, at, label }) {
  if (![low, high, at].every(fin) || high <= low) return null;
  const place = Math.max(0, Math.min(100, ((at - low) / (high - low)) * 100));
  return (
    <div className="rx-range" role="img" aria-label={`${label}: ${px(low)} to ${px(high)}, the price ${Math.round(place)}% of the way up`}>
      <span className="rx-range__k">{label}</span>
      <span className="rx-range__bar" aria-hidden="true">
        <i style={{ left: `${place}%` }} />
      </span>
      <span className="rx-range__n">{px(low)}</span>
      <span className="rx-range__n is-r">{px(high)}</span>
    </div>
  );
}

/** A 0–100 meter with its zones (RSI, Stochastic, ADX, %B). */
function Meter({ label, value, max = 100, zones = [], note }) {
  const v = fin(value) ? Math.max(0, Math.min(max, value)) : null;
  return (
    <div className="rx-meter">
      <span className="rx-meter__k">{label}</span>
      <b className="rx-meter__v">{fin(value) ? (max === 1 ? value.toFixed(2) : value.toFixed(1)) : "—"}</b>
      <span className="rx-meter__bar" aria-hidden="true">
        {zones.map((z, i) => (
          <em key={i} className={`is-${z.tone}`} style={{ left: `${(z.from / max) * 100}%`, width: `${((z.to - z.from) / max) * 100}%` }} />
        ))}
        {v !== null && <i style={{ left: `${(v / max) * 100}%` }} />}
      </span>
      {note && <small>{note}</small>}
    </div>
  );
}

/* ------------------------------------------------------------------ the chart: daily closes with a crosshair */
const SPANS = [
  ["1M", 22],
  ["3M", 66],
  ["6M", 130],
  ["1Y", 252],
  ["5Y", 1260],
];
function PriceChart({ candles, levels }) {
  const [span, setSpan] = useState(252);
  const [hover, setHover] = useState(null);
  const box = useRef(null);
  const data = useMemo(() => (candles || []).slice(-span), [candles, span]);
  if (data.length < 2) return <p className="rx-dim">The daily history is not available for this stock yet.</p>;
  const W = 760;
  const H = 230;
  const pad = { l: 8, r: 58, t: 10, b: 22 };
  const lo = Math.min(...data.map((c) => c.l));
  const hiP = Math.max(...data.map((c) => c.h));
  const x = (i) => pad.l + (i / (data.length - 1)) * (W - pad.l - pad.r);
  const y = (v) => pad.t + ((hiP - v) / (hiP - lo || 1)) * (H - pad.t - pad.b);
  const line = data.map((c, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(c.c).toFixed(1)}`).join("");
  const up = data[data.length - 1].c >= data[0].c;
  const chg = ((data[data.length - 1].c - data[0].c) / data[0].c) * 100;
  const move = (e) => {
    const r = box.current.getBoundingClientRect();
    const fx = ((e.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(data.length - 1, Math.round(((fx - pad.l) / (W - pad.l - pad.r)) * (data.length - 1))));
    setHover(i);
  };
  const h = hover !== null ? data[hover] : null;
  const marks = (levels || []).filter((l) => fin(l.price) && l.price > lo && l.price < hiP);
  return (
    <div className="rx-chart">
      <div className="rx-chart__bar">
        <span className={`rx-chart__chg ${up ? "is-up" : "is-down"}`}>
          {pc(chg)} <small>over {SPANS.find((s) => s[1] === span)[0]}</small>
        </span>
        <div className="rx-seg" role="group" aria-label="Chart range">
          {SPANS.map(([l, n]) => (
            <button key={l} type="button" aria-pressed={span === n} onClick={() => setSpan(n)}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <svg ref={box} viewBox={`0 0 ${W} ${H}`} className="rx-svg" role="img" aria-label={`Daily closes, ${pc(chg)} over the range`} onMouseMove={move} onMouseLeave={() => setHover(null)} onTouchStart={(e) => move(e.touches[0])} onTouchMove={(e) => move(e.touches[0])}>
        <defs>
          <linearGradient id="rx-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={up ? "#4caf50" : "#df514c"} stopOpacity="0.28" />
            <stop offset="1" stopColor={up ? "#4caf50" : "#df514c"} stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const v = lo + (hiP - lo) * (1 - f);
          return (
            <g key={f}>
              <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} className="rx-grid" />
              <text x={W - pad.r + 6} y={y(v) + 4} className="rx-tick">
                {v.toLocaleString("en-IN", { maximumFractionDigits: 0 })}
              </text>
            </g>
          );
        })}
        {marks.map((l, i) => (
          <g key={i}>
            <line x1={pad.l} x2={W - pad.r} y1={y(l.price)} y2={y(l.price)} className={`rx-lvl is-${l.kind}`} />
          </g>
        ))}
        <path d={`${line}L${x(data.length - 1)} ${H - pad.b}L${x(0)} ${H - pad.b}Z`} fill="url(#rx-fill)" />
        <path d={line} className={up ? "rx-line is-up" : "rx-line is-down"} />
        {[0, Math.floor(data.length / 2), data.length - 1].map((i) => (
          <text key={i} x={x(i)} y={H - 6} className="rx-tick" textAnchor={i === 0 ? "start" : i === data.length - 1 ? "end" : "middle"}>
            {new Date(`${data[i].t}T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" })}
          </text>
        ))}
        {h && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} className="rx-cross" />
            <circle cx={x(hover)} cy={y(h.c)} r="4" className={up ? "rx-dot is-up" : "rx-dot is-down"} />
          </g>
        )}
      </svg>
      {h && (
        <p className="rx-chart__tip">
          <b>{dayWords(h.t)}</b> O {px(h.o)} · H {px(h.h)} · L {px(h.l)} · C <b>{px(h.c)}</b> · Vol {vol(h.v)}
        </p>
      )}
      {marks.length > 0 && (
        <p className="rx-dim">
          <i className="rx-key is-support" /> supports <i className="rx-key is-resistance" /> resistances drawn across the chart
        </p>
      )}
    </div>
  );
}

/** Buyers against sellers waiting: a donut. */
function Waiting({ buy, sell }) {
  if (!fin(buy) || !fin(sell) || buy + sell <= 0) return <p className="rx-dim">The waiting orders are read from the live quote.</p>;
  const share = buy / (buy + sell);
  const R = 34;
  const C = 2 * Math.PI * R;
  return (
    <div className="rx-donut">
      <svg viewBox="0 0 90 90" width="90" height="90" role="img" aria-label={`Buyers waiting ${Math.round(share * 100)}%, sellers ${Math.round((1 - share) * 100)}%`}>
        <circle cx="45" cy="45" r={R} className="rx-ring is-down" />
        <circle cx="45" cy="45" r={R} className="rx-ring is-up" strokeDasharray={`${share * C - 1.5} ${C}`} />
        <text x="45" y="50" textAnchor="middle" className="rx-donut__n">
          {Math.round(share * 100)}%
        </text>
      </svg>
      <ul>
        <li>
          <i className="is-up" /> Buyers waiting <b>{vol(buy)}</b>
        </li>
        <li>
          <i className="is-down" /> Sellers waiting <b>{vol(sell)}</b>
        </li>
      </ul>
    </div>
  );
}

const OUTCOME_ORDER = ["near-best", "never-paid", "gave-back", "loss-cut", "winner-to-loser", "kept-most", "scratch", "unmeasured"];
export function RecordDonut({ outcomes }) {
  const list = OUTCOME_ORDER.map((id) => outcomes.find((o) => o.id === id)).filter(Boolean);
  const total = list.reduce((a, o) => a + o.count, 0);
  if (!total) return null;
  const R = 46;
  const C = 2 * Math.PI * R;
  let at = 0;
  return (
    <div className="rx-donut">
      <svg viewBox="0 0 120 120" width="120" height="120" role="img" aria-label="How your trades in this stock ended">
        {list.map((o) => {
          const len = (o.count / total) * C;
          const el = <circle key={o.id} cx="60" cy="60" r={R} className={`rx-seg2 o-${o.id}`} strokeDasharray={`${Math.max(0, len - 2)} ${C}`} strokeDashoffset={-at} />;
          at += len;
          return el;
        })}
        <text x="60" y="64" textAnchor="middle" className="rx-donut__n">
          {total}
        </text>
      </svg>
      <ul>
        {list.map((o) => (
          <li key={o.id}>
            <i className={`o-${o.id}`} /> {o.name} <b>{o.count}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ the AI analyst */
export function Analyst({ ai, symbol, onDone }) {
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
      await api(`/api/admin/research/stock/${encodeURIComponent(symbol)}/ai`, { method: "POST", body: askWho(choices, company, model) });
      onDone();
    } catch (e) {
      setErr(e.message || "The AI could not answer.");
    } finally {
      setBusy(false);
    }
  };
  const r = ai && ai.review;
  return (
    <section className="rx-card rx-ai" aria-labelledby="rx-ai-h">
      <header className="rx-card__head">
        <h3 id="rx-ai-h">AI analyst</h3>
        {ai && ai.by && (
          <span className={`rx-pill ${ai.by.free ? "is-free" : "is-paid"}`}>
            {ai.by.company} · {String(ai.by.model).split("/").pop()} · {ai.by.free ? "free" : "paid"}
            {ai.by.auto ? " · by itself" : ""} · {timeWords(ai.at)}
          </span>
        )}
      </header>
      <div className="rx-ai__bar">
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
            <button type="button" className="rx-go" onClick={run} disabled={busy || !company}>
              {busy ? "Analysing…" : company && company.free ? "Analyse again (free)" : "Analyse with this model (paid)"}
            </button>
          </>
        ) : (
          <p className="rx-dim">{choices.setup || SETUP}</p>
        )}
      </div>
      {(err || (ai && ai.error)) && <p className="rx-warn">{err || ai.error}</p>}
      {ai && ai.running && <p className="rx-dim">The AI is reading {symbol}'s research… it appears here by itself.</p>}
      {r ? (
        <div className="rx-ai__body">
          <p className="rx-ai__head">
            <span className={`rx-stance is-${r.stance}`}>{r.stance}</span>
            <span className="rx-dim">{r.conviction} conviction</span>
            {ai && !ai.current && <span className="rx-dim"> · from an earlier session</span>}
          </p>
          <p className="rx-ai__sum">{r.summary}</p>
          {ai && ai.track && <p className="rx-dim">{ai.track.text}</p>}
          <div className="rx-ai__grid">
            <div>
              <h4>Plan</h4>
              <dl className="rx-plan">
                <div>
                  <dt>Long</dt>
                  <dd>{r.plan && r.plan.long}</dd>
                </div>
                <div>
                  <dt>Short</dt>
                  <dd>{r.plan && r.plan.short}</dd>
                </div>
                <div>
                  <dt>Stand aside</dt>
                  <dd>{r.plan && r.plan.standAside}</dd>
                </div>
              </dl>
              {r.moved && <p className="rx-dim">{r.moved}</p>}
              {r.planNote && <p className="rx-dim">{r.planNote}</p>}
            </div>
            <div>
              <h4>Levels that matter</h4>
              <ul className="rx-lvlist">
                {(r.levels || []).map((l, i) => (
                  <li key={i} className={`is-${l.kind}`}>
                    <b>{l.price}</b> <span>{l.why}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <div className="rx-ai__grid">
            {r.events && (
              <p>
                <b>Event days</b> {r.events}
              </p>
            )}
            {r.yourRecord && (
              <p>
                <b>Your record</b> {r.yourRecord}
              </p>
            )}
          </div>
          {r.risks && r.risks.length > 0 && (
            <>
              <h4>Risks</h4>
              <ul className="rx-risks">
                {r.risks.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </>
          )}
          {r.checklist && r.checklist.length > 0 && (
            <>
              <h4>Checklist before entering</h4>
              <ul className="rx-check">
                {r.checklist.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </>
          )}
          <p className="rx-dim">A reading of the desk's evidence — not financial advice and not a promise.</p>
        </div>
      ) : (
        !(ai && ai.running) && <p className="rx-dim">The analysis appears here once the AI has read this stock.</p>
      )}
    </section>
  );
}

/** A section that is drawn (and reads its data) only once it is opened. */
function More({ summary, children }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="rx-card rx-more" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{summary}</summary>
      {open && children}
    </details>
  );
}

/* ------------------------------------------------------------------ the view */
export default function StockResearch({ onOpen = null, watchlist = [] }) {
  const gate = usePartGate(); // a hidden page tab stops asking (phase 7, P1)
  const [symbol, setSymbol] = useState(() => read(SYM_KEY, { s: "" }).s || "");
  const [name, setName] = useState(() => read(SYM_KEY, { n: "" }).n || "");
  const [recent, setRecent] = useState(() => read(RECENT_KEY, []));
  const [dos, setDos] = useState({ d: null, error: "", loading: false });
  const [extra, setExtra] = useState({});
  const [candles, setCandles] = useState(null);
  const [edge, setEdge] = useState(null);
  const seq = useRef(0);

  const pick = (s, n) => {
    setSymbol(s);
    setName(n || "");
    write(SYM_KEY, { s, n: n || "" });
    const next = [s, ...recent.filter((x) => x !== s)].slice(0, 8);
    setRecent(next);
    write(RECENT_KEY, next);
  };

  const loadDossier = useCallback(() => {
    if (!symbol) return;
    const mine = ++seq.current;
    setDos((x) => ({ ...x, loading: true }));
    api(`/api/admin/market/dossier/${encodeURIComponent(symbol)}`)
      .then((d) => mine === seq.current && setDos({ d, error: "", loading: false }))
      .catch((e) => mine === seq.current && setDos((x) => ({ ...x, error: e.message || "Could not be read.", loading: false })));
  }, [symbol]);
  const loadExtra = useCallback(() => {
    if (!symbol) return;
    api(`/api/admin/research/stock/${encodeURIComponent(symbol)}`)
      .then((x) => setExtra((old) => (x && x.symbol === symbol ? x : old)))
      .catch(() => {});
  }, [symbol]);

  useEffect(() => {
    if (!symbol) return undefined;
    setDos({ d: null, error: "", loading: true });
    setExtra({});
    setCandles(null);
    setEdge(null);
    let alive = true; // an answer for the stock before this one is dropped
    loadDossier();
    loadExtra();
    api(`/api/admin/market/candles/${encodeURIComponent(symbol)}?interval=day&days=1900`)
      .then((r) => alive && setCandles((r && r.candles) || []))
      .catch(() => alive && setCandles([]));
    api(`/api/admin/market/edge/${encodeURIComponent(symbol)}`)
      .then((e) => alive && setEdge(e))
      .catch(() => alive && setEdge(null));
    const a = everyVisible(loadDossier, 30000, { topics: ["market"], gate });
    const b = everyVisible(loadExtra, 60000, { topics: ["research", "expiry"], gate });
    return () => {
      alive = false;
      a();
      b();
    };
  }, [symbol, loadDossier, loadExtra, gate]);
  // while the reading is being written, look again a little more often
  const running = Boolean(extra.ai && extra.ai.running);
  useEffect(() => {
    if (!running) return undefined;
    const id = setInterval(loadExtra, 8000);
    return () => clearInterval(id);
  }, [running, loadExtra]);

  // 6 Dec 2026: the headline price, change and day's range follow Zerodha's ticks the moment they arrive (the dossier is read
  // every 30 s); without the stream, or for a field a tick does not carry (the circuit band), the dossier's own figures stand
  const { prices: livePx } = useLivePrices(symbol ? [symbol] : [], Boolean(symbol));
  const d = dos.d;
  const q0 = (d && d.quote) || {};
  const tk = d && symbol ? livePx[symbol] : null;
  const q = tk && fin(tk.last) && tk.last > 0 ? withTick(q0, tk) : q0;
  const day = (d && d.daily) || {};
  const v = d && d.session && d.session.verdict;
  const live = d && d.session && d.session.liveCall;
  const plan = v && v.intraday;
  const last = fin(q.last) ? q.last : null;
  const levels = [...((day.resistances || []).map((x) => ({ ...x, kind: "resistance" }))), ...((day.supports || []).map((x) => ({ ...x, kind: "support" })))];
  const best = edge && edge.best;
  const events = extra.events || [];
  const hist = extra.history;

  return (
    <div className="rx">
      <section className="rx-card rx-top" aria-label="Pick a stock">
        <StockPicker value={symbol} onPick={pick} watchlist={watchlist} />
        {recent.length > 0 && (
          <div className="rx-recent" role="group" aria-label="Recently researched">
            <span>Recent</span>
            {recent.map((s) => (
              <button key={s} type="button" aria-pressed={s === symbol} onClick={() => pick(s, "")}>
                {s}
              </button>
            ))}
          </div>
        )}
      </section>

      {!symbol && (
        <section className="rx-card rx-empty">
          <h2>Research one stock</h2>
          <p>Search any NSE stock by name or symbol (Zerodha's own instrument list), or pick one from your watchlist. Its full research comes up here: the price and its ranges, the verdict and the plan, levels, the chart, indicators, returns against the NIFTY, delivery and futures, the order book, the news, the stock's event days, your own record on it, and the AI analyst's reading.</p>
        </section>
      )}

      {symbol && dos.error && !d && <p className="rx-warn">{`${symbol} could not be read: ${dos.error}`}</p>}
      {symbol && !d && !dos.error && <p className="rx-dim">Reading {symbol}…</p>}

      {symbol && d && (
        <>
          {/* the head: the price and everything about today's trading */}
          <section className="rx-card rx-head" aria-labelledby="rx-sym">
            <div className="rx-head__id">
              <h2 id="rx-sym">
                {symbol} <small>NSE</small>
              </h2>
              {name && <p>{name}</p>}
            </div>
            <div className="rx-head__px">
              <b className={tone(q.changePct)}>{px(last)}</b>
              <span className={tone(q.changePct)}>
                {fin(last) && fin(q.prevClose) ? `${last - q.prevClose >= 0 ? "+" : "−"}${px(Math.abs(last - q.prevClose))}` : ""} ({pc(q.changePct)})
              </span>
              {/* 6 Dec 2026: with a live tick in, the price is not the dossier's read time any more */}
              <small>{q.live ? `live · Zerodha ticks · details read ${timeWords(d.asOf)} IST` : `read ${timeWords(d.asOf)} IST`}</small>
            </div>
            <div className="rx-head__act">
              {onOpen && (
                <button type="button" className="rx-go" onClick={() => onOpen(symbol)}>
                  Open on Desk
                </button>
              )}
              <button type="button" className="rx-ghost" onClick={() => {
                  loadDossier();
                  loadExtra();
                }} disabled={dos.loading}>
                {dos.loading ? "Reading…" : "Refresh"}
              </button>
            </div>
            <dl className="rx-stats">
              {[
                ["Open", px(q.open)],
                ["Prev close", px(q.prevClose)],
                ["High", px(q.high)],
                ["Low", px(q.low)],
                // before the first trade Zerodha reports an average price of 0: there is no VWAP yet, so none is shown
                ["VWAP", px(q.vwap > 0 ? q.vwap : null)],
                ["Volume", vol(q.volume)],
                ["Upper circuit", px(q.upperCircuit)],
                ["Lower circuit", px(q.lowerCircuit)],
              ].map(([k, val]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{val}</dd>
                </div>
              ))}
            </dl>
            <div className="rx-ranges">
              <Range label="Day's range" low={q.low} high={q.high} at={last} />
              <Range label="52-week range" low={day.week52 && day.week52.low} high={day.week52 && day.week52.high} at={last} />
              <Range label="Circuit band" low={q.lowerCircuit} high={q.upperCircuit} at={last} />
            </div>
            {events.length > 0 && (
              <ul className="rx-events" aria-label="Event days ahead">
                {events.map((e, i) => (
                  <li key={i} className={`is-${e.kind}`}>
                    <b>{e.label}</b> {dayWords(e.date)} · {e.daysAway === 0 ? "today" : e.daysAway === 1 ? "tomorrow" : `in ${e.daysAway} days`}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* first sight: the readings that decide */}
          <dl className="rx-tiles">
            <div className="is-blue">
              <dt>Multi-timeframe verdict</dt>
              <dd className={v ? (v.stance === "Bullish" ? "is-up" : v.stance === "Bearish" ? "is-down" : "") : ""}>{v ? v.stance : "—"}</dd>
              <dd className="dd-sub"><small>{v ? `${v.conviction}% conviction` : "not available"}</small></dd>
            </div>
            <div className="is-purple">
              <dt>Live call</dt>
              <dd>{live ? live.state : "—"}</dd>
              <dd className="dd-sub"><small>{live ? live.headline : "the market is closed: no live call"}</small></dd>
            </div>
            <div className="is-teal">
              <dt>Daily reading</dt>
              <dd>{day.score ? day.score.label : "—"}</dd>
              <dd className="dd-sub"><small>{day.score ? `score ${day.score.value > 0 ? "+" : ""}${day.score.value}` : ""}</small></dd>
            </div>
            <div className="is-green">
              <dt>Advisor odds</dt>
              <dd>{best ? `${best.grade} · ${best.kind === "day" ? "Day" : "Swing"} ${best.side}` : "—"}</dd>
              <dd className="dd-sub"><small>{best ? `${Math.round(best.winPct)}% made money on ${best.n} like days${best.grade === "C" ? " · not proven" : ""}` : "measured odds not built yet"}</small></dd>
            </div>
            <div className="is-amber">
              <dt>Trend by timeframe</dt>
              <dd className="rx-frames">{v && v.frames && v.frames.length ? v.frames.map((f) => <em key={f.frame}>{String(f.frame).slice(0, 1).toUpperCase()}: {f.trend}</em>) : "—"}</dd>
              <dd className="dd-sub"><small>weekly · daily · intraday</small></dd>
            </div>
            <div className="is-red">
              <dt>News</dt>
              <dd>{d.news ? d.news.tone : "—"}</dd>
              <dd className="dd-sub"><small>{d.news ? `${d.news.mentions} mention${d.news.mentions === 1 ? "" : "s"} · last 24 h` : "no feed"}</small></dd>
            </div>
          </dl>
          {v && v.summary && <p className="rx-summary">{v.summary}</p>}

          <div className="rx-grid">
            <CallCard symbol={symbol} />
            <section className="rx-card" aria-labelledby="rx-plan-h">
              <header className="rx-card__head">
                <h3 id="rx-plan-h">Intraday plan</h3>
                {plan && plan.preferred && <span className="rx-pill">prefers {plan.preferred}</span>}
              </header>
              {plan ? (
                <div className="rx-plans">
                  {["long", "short"].map((side) =>
                    plan[side] ? (
                      <div key={side} className={`rx-planbox is-${side}`}>
                        <h4>{side === "long" ? "Buy (long)" : "Sell (short)"}</h4>
                        <dl>
                          <div>
                            <dt>Entry</dt>
                            <dd>{px(plan[side].entry)}</dd>
                          </div>
                          <div>
                            <dt>Stop</dt>
                            <dd>{px(plan[side].stop)}</dd>
                          </div>
                          <div>
                            <dt>Targets</dt>
                            <dd>{(plan[side].targets || []).map((t) => px(fin(t) ? t : t && t.price)).join(" · ") || "—"}</dd>
                          </div>
                        </dl>
                      </div>
                    ) : null
                  )}
                </div>
              ) : (
                <p className="rx-dim">No plan for this stock right now.</p>
              )}
              {v && v.warnings && v.warnings.length > 0 && (
                <ul className="rx-warns">
                  {v.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rx-card" aria-labelledby="rx-lv-h">
              <header className="rx-card__head">
                <h3 id="rx-lv-h">Key levels</h3>
              </header>
              <ul className="rx-ladder">
                {[...(day.resistances || [])].reverse().map((l, i) => (
                  <li key={`r${i}`} className="is-resistance">
                    <span>Resistance</span>
                    <b>{px(l.price)}</b>
                    <small>{pc(l.awayPct)} away · {l.touches} touches</small>
                  </li>
                ))}
                <li className="is-now">
                  <span>Now</span>
                  <b>{px(last)}</b>
                  <small />
                </li>
                {(day.supports || []).map((l, i) => (
                  <li key={`s${i}`} className="is-support">
                    <span>Support</span>
                    <b>{px(l.price)}</b>
                    <small>{pc(l.awayPct)} away · {l.touches} touches</small>
                  </li>
                ))}
              </ul>
              {day.movingAverages && (
                <dl className="rx-mas">
                  {[
                    ["EMA 20", day.movingAverages.ema20],
                    ["EMA 50", day.movingAverages.ema50],
                    ["EMA 200", day.movingAverages.ema200],
                    ["SMA 50", day.movingAverages.sma50],
                    ["SMA 200", day.movingAverages.sma200],
                  ].map(([k, val]) => (
                    <div key={k} className={fin(val) && fin(last) ? (last >= val ? "is-above" : "is-below") : ""}>
                      <dt>{k}</dt>
                      <dd>{px(val)}</dd>
                      <dd className="dd-sub"><small>{fin(val) && fin(last) ? (last >= val ? "price above" : "price below") : ""}</small></dd>
                    </div>
                  ))}
                </dl>
              )}
            </section>

            <section className="rx-card rx-span2" aria-labelledby="rx-ch-h">
              <header className="rx-card__head">
                <h3 id="rx-ch-h">Price chart (daily)</h3>
              </header>
              {candles === null ? <p className="rx-dim">Reading the history…</p> : <PriceChart candles={candles} levels={levels} />}
            </section>

            <section className="rx-card" aria-labelledby="rx-ind-h">
              <header className="rx-card__head">
                <h3 id="rx-ind-h">Indicators (daily)</h3>
              </header>
              <div className="rx-meters">
                <Meter label="RSI (14)" value={day.rsi14} zones={[{ from: 0, to: 30, tone: "down" }, { from: 70, to: 100, tone: "up" }]} note={fin(day.rsi14) ? (day.rsi14 >= 70 ? "stretched up" : day.rsi14 <= 30 ? "stretched down" : "in the middle") : ""} />
                <Meter label="Stochastic %K" value={day.stochK} zones={[{ from: 0, to: 20, tone: "down" }, { from: 80, to: 100, tone: "up" }]} />
                <Meter label="ADX (trend strength)" value={day.adx} max={60} zones={[{ from: 25, to: 60, tone: "blue" }]} note={fin(day.plusDI) ? `+DI ${day.plusDI.toFixed(1)} · −DI ${fin(day.minusDI) ? day.minusDI.toFixed(1) : "—"}` : ""} />
                <Meter label="Bollinger %B" value={day.bbPctB} max={1} zones={[{ from: 0, to: 0.05, tone: "down" }, { from: 0.95, to: 1, tone: "up" }]} />
              </div>
              <dl className="rx-kv">
                <div>
                  <dt>MACD histogram</dt>
                  <dd className={tone(day.macdHist)}>{fin(day.macdHist) ? day.macdHist.toFixed(2) : "—"}</dd>
                </div>
                <div>
                  <dt>Supertrend</dt>
                  <dd className={day.supertrendDir > 0 ? "is-up" : day.supertrendDir < 0 ? "is-down" : ""}>{day.supertrendDir > 0 ? "▲ up" : day.supertrendDir < 0 ? "▼ down" : "—"}</dd>
                </div>
                <div>
                  <dt>Relative volume</dt>
                  <dd>{fin(day.relVolume) ? `${day.relVolume.toFixed(2)}×` : "—"}</dd>
                </div>
                <div>
                  <dt>Average daily range</dt>
                  <dd>{fin(day.atrPct) ? `${day.atrPct.toFixed(2)}%` : "—"}</dd>
                </div>
              </dl>
            </section>

            <section className="rx-card" aria-labelledby="rx-ret-h">
              <header className="rx-card__head">
                <h3 id="rx-ret-h">Returns, and against the NIFTY</h3>
              </header>
              {day.returns ? (
                <ul className="rx-rets">
                  {[
                    ["1D", "d1"],
                    ["1W", "w1"],
                    ["1M", "m1"],
                    ["3M", "m3"],
                    ["6M", "m6"],
                    ["1Y", "y1"],
                    ["YTD", "ytd"],
                  ].map(([k, f]) => {
                    const val = day.returns[f];
                    const rel = day.relative ? day.relative[f] : null;
                    const max = Math.max(5, ...Object.values(day.returns).filter(fin).map(Math.abs));
                    return (
                      <li key={k}>
                        <span>{k}</span>
                        <span className="rx-rets__bar" aria-hidden="true">
                          <i className={fin(val) && val >= 0 ? "is-up" : "is-down"} style={{ width: `${fin(val) ? (Math.abs(val) / max) * 50 : 0}%`, [fin(val) && val >= 0 ? "left" : "right"]: "50%" }} />
                        </span>
                        <b className={tone(val)}>{pc(val, 1)}</b>
                        <small className={tone(rel)}>{fin(rel) ? `${pc(rel, 1)} vs NIFTY` : ""}</small>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="rx-dim">Not available.</p>
              )}
            </section>

            <section className="rx-card" aria-labelledby="rx-flow-h">
              <header className="rx-card__head">
                <h3 id="rx-flow-h">Order flow, delivery and futures</h3>
              </header>
              <Waiting buy={q.buyQty} sell={q.sellQty} />
              <dl className="rx-kv">
                <div>
                  <dt>Delivery</dt>
                  <dd>{d.delivery && d.delivery.reading ? d.delivery.reading.word : "—"}</dd>
                  <dd className="dd-sub"><small>{d.delivery && d.delivery.last ? `${d.delivery.last.delivPct}% delivered last session · average ${d.delivery.avgDelivPct}%` : "NSE's delivery files"}</small></dd>
                </div>
                <div>
                  <dt>Futures build-up</dt>
                  <dd>{d.setup && (d.setup.live || d.setup.prev) ? (d.setup.live || d.setup.prev).label || (d.setup.live || d.setup.prev).kind : "—"}</dd>
                  <dd className="dd-sub"><small>{d.setup && d.setup.live ? "now" : d.setup && d.setup.prev ? "last session" : "not an F&O stock, or not read yet"}</small></dd>
                </div>
                <div>
                  <dt>F&amp;O ban</dt>
                  <dd className={d.setup && d.setup.banned ? "is-down" : ""}>{d.setup ? (d.setup.banned ? "In ban" : "No") : "—"}</dd>
                </div>
              </dl>
            </section>

            <section className="rx-card" aria-labelledby="rx-sig-h">
              <header className="rx-card__head">
                <h3 id="rx-sig-h">Patterns, set-ups and habits</h3>
              </header>
              <div className="rx-chips">
                {(day.patterns || []).map((p) => (
                  <em key={p} className="is-pattern">
                    {p}
                  </em>
                ))}
                {(day.setupsOn || []).map((p) => (
                  <em key={p} className="is-setup">
                    {p}
                  </em>
                ))}
                {!(day.patterns || []).length && !(day.setupsOn || []).length && <span className="rx-dim">No pattern or set-up on the last daily bar.</span>}
              </div>
              {d.habits && d.habits.length > 0 && (
                <ul className="rx-habits">
                  {d.habits.map((h, i) => (
                    <li key={i}>{typeof h === "string" ? h : h.text || h.title || JSON.stringify(h)}</li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rx-card" aria-labelledby="rx-mkt-h">
              <header className="rx-card__head">
                <h3 id="rx-mkt-h">The market around it</h3>
              </header>
              <dl className="rx-kv">
                <div>
                  <dt>Market tide</dt>
                  <dd className={d.market && d.market.tide ? tone(d.market.tide.score) : ""}>{d.market && d.market.tide ? d.market.tide.label : "—"}</dd>
                  <dd className="dd-sub"><small>{d.market && d.market.tide ? d.market.tide.summary : ""}</small></dd>
                </div>
                <div>
                  <dt>India VIX</dt>
                  <dd>{d.market && d.market.vix ? px(d.market.vix.last) : "—"}</dd>
                  <dd className="dd-sub"><small>{d.market && d.market.vix ? `${pc(d.market.vix.changePct)} · ${d.market.vix.level}` : ""}</small></dd>
                </div>
                <div>
                  <dt>Overseas cues</dt>
                  <dd>{d.world && d.world.lean ? d.world.lean.word : "—"}</dd>
                  <dd className="dd-sub"><small>{d.world ? d.world.headline : ""}</small></dd>
                </div>
              </dl>
            </section>
          </div>

          <Analyst ai={extra.ai} symbol={symbol} onDone={loadExtra} />

          {hist && (
            <section className="rx-card" aria-labelledby="rx-rec-h">
              <header className="rx-card__head">
                <h3 id="rx-rec-h">Your record on {symbol}</h3>
                {hist.totals.trades > 0 && (
                  <span className="rx-dim">
                    {hist.totals.trades} replayed trades · {hist.totals.wins} won · net <b className={tone(hist.totals.net)}>{rs(hist.totals.net)}</b>
                    {fin(hist.totals.capture) ? ` · kept ${hist.totals.capture}% of the profit on offer` : ""}
                  </span>
                )}
              </header>
              {hist.totals.trades ? (
                <>
                  <div className="rx-grid rx-grid--rec">
                    <RecordDonut outcomes={hist.outcomes} />
                    <div>
                      <h4>Mistakes on this stock</h4>
                      {hist.habits.length ? (
                        <ul className="rx-habits rx-habits--count">
                          {hist.habits.map((h) => (
                            <li key={h.id} className={h.ever > 1 ? "is-repeat" : ""}>
                              <b>{h.title}</b> <span>{h.onThisStock}× on {symbol}</span> <em>{h.ever}× in your whole record{h.ever > 1 ? " · repeating" : ""}</em>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="rx-ok">No costly habit on this stock.</p>
                      )}
                    </div>
                  </div>
                  <div className="rx-scroll">
                    <table className="rx-table">
                      <thead>
                        <tr>
                          <th scope="col">Day</th>
                          <th scope="col">In → out</th>
                          <th scope="col">Best moment</th>
                          <th scope="col">Booked</th>
                          <th scope="col">What happened</th>
                          <th scope="col">Mistake · which time</th>
                        </tr>
                      </thead>
                      <tbody>
                        {hist.trades.slice(0, 15).map((t) => (
                          <tr key={t.id}>
                            <td data-label="Day">
                              {dayWords(t.date)} <small>{t.side}</small>
                            </td>
                            <td data-label="In → out">
                              {t.entryClock || "—"} → {t.exitClock || "—"}
                            </td>
                            <td data-label="Best moment">{t.best ? <><b className={tone(t.best.pnl)}>{rs(t.best.pnl)}</b> <small>{t.best.kind === "profit" ? "max" : "least loss"} at {t.best.clock}</small></> : "—"}</td>
                            <td data-label="Booked" className={tone(t.booked)}>
                              {rs(t.booked)}
                            </td>
                            <td data-label="What happened">
                              <em className={`rx-oc o-${t.outcome}`}>{t.outcomeName}</em>
                            </td>
                            <td data-label="Mistake · which time">
                              {t.habits.length ? t.habits.map((h) => <em key={h.id} className={`rx-hab${h.repeat ? " is-repeat" : ""}`}>{h.title} · {ordinal(h.nth)}{h.repeat ? " ⟲" : ""}</em>) : <span className="rx-ok">clean</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <p className="rx-dim">No replayed trade of {symbol} yet. Trades you close are replayed after the session (Trade Analysis), and appear here.</p>
              )}
            </section>
          )}

          {d.news && d.news.items && d.news.items.length > 0 && (
            <section className="rx-card" aria-labelledby="rx-news-h">
              <header className="rx-card__head">
                <h3 id="rx-news-h">News and social</h3>
              </header>
              <ul className="rx-news">
                {d.news.items.slice(0, 8).map((n, i) => (
                  <li key={i} className={n.sentiment > 0 ? "is-up" : n.sentiment < 0 ? "is-down" : ""}>
                    <a href={n.link} target="_blank" rel="noopener noreferrer">
                      {n.title}
                    </a>
                    <small>
                      {n.source} · {timeWords(n.at)}
                    </small>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <More summary="The next 5 to 30 minutes: consensus forecast, the 15-minute forecaster, early calls and the evidence desk">
            <ConsensusCard symbol={symbol} compact />
            <HorizonCard symbol={symbol} compact />
            <AheadCard symbol={symbol} compact />
            <EvidenceCard symbol={symbol} compact />
          </More>
          <More summary="AI Research note for the next trading day (as on the Preparation tab: nothing is read until you open it)">
            <AiBrain symbol={symbol} live={false} marketHours={false} only="research" />
          </More>

          {d.missing && d.missing.length > 0 && <p className="rx-dim">Not available right now: {d.missing.join("; ")}.</p>}
        </>
      )}
    </div>
  );
}
