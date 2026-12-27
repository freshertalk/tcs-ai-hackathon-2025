// Journal → Trading 2.0 (6 Dec 2026, the owner: "compare the trading health (winning, profit/loss, etc) in that page between
// trading before Nov 2026 and after 1st November 2026 … all earlier trades starting from 2016 or all available trades and all
// after 1st November 2026 … behaviour and strategy, profit/loss").
//
// Every closed trade on record before the day Trading 2.0 began against every one since (server/trading/eras.js): the two eras
// side by side as the Journal measures a period, every change with how sure it is (results tested against chance; habits read
// as behaviour), what is done differently in plain words, the time of day, the health score part by part, sides, kinds, stocks
// and setups. Rates per trade and per day are compared, not totals: one era is years long, the other weeks. No AI is asked:
// nothing here spends credit. It describes what was done; it predicts nothing.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { everyVisible } from "../../visible";
import { DateField } from "../../DatePicker";
import "./trading2.css";

const SPLIT_KEY = "vpt.journal.t2split";
const DEFAULT_SPLIT = "2026-11-01";
const fin = (x) => typeof x === "number" && Number.isFinite(x);
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (k) => (k ? `${Number(k.slice(8, 10))} ${MON[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}` : "—");
const dayBefore = (k) => new Date(Date.parse(`${k}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
const inr = (x, d = 0) => `₹${Math.abs(x).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
const signed = (x, d = 0) => (fin(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}${inr(x, d)}` : "—");
const plain = (x) => (fin(x) ? inr(x) : "—");
const lakh = (x) => (!fin(x) ? "—" : x >= 100000 ? `₹${(x / 100000).toFixed(2).replace(/\.?0+$/, "")} L` : inr(x));
const pc = (x) => (fin(x) ? `${Math.round(x * 10) / 10}%` : "—");
const tone = (x) => (fin(x) && x !== 0 ? (x > 0 ? "is-up" : "is-down") : "");

/** A measure's value in its own unit. */
function val(x, unit) {
  if (!fin(x)) return "—";
  if (unit === "pct") return pc(x);
  if (unit === "rs") return signed(x);
  if (unit === "x") return x.toFixed(2);
  if (unit === "min") return `${Math.round(x)} min`;
  if (unit === "n1") return String(Math.round(x * 10) / 10);
  return String(Math.round(x));
}
/** The change from before to now, in the measure's unit (points for shares). */
function delta(c) {
  if (!fin(c.delta)) return "—";
  const s = c.delta > 0 ? "+" : c.delta < 0 ? "−" : "";
  const a = Math.abs(c.delta);
  if (c.unit === "pct") return `${s}${Math.round(a * 10) / 10} pts`;
  if (c.unit === "rs") return `${s}${inr(a)}`;
  if (c.unit === "x") return `${s}${a.toFixed(2)}`;
  if (c.unit === "min") return `${s}${Math.round(a)} min`;
  if (c.unit === "n1") return `${s}${Math.round(a * 10) / 10}`;
  return `${s}${Math.round(a)}`;
}
const VERDICT = { better: ["▲", "Better"], worse: ["▼", "Worse"], same: ["≈", "About the same"], info: ["·", "Shown, not judged"], na: ["", "—"] };
function sureWords(c) {
  if (c.verdict === "na") return "not enough to measure";
  if (c.sure === "early") return "too early to judge";
  if (c.sure === "clear") return `clear beyond chance${fin(c.p) ? ` (p ${c.p < 0.01 ? "< 0.01" : c.p.toFixed(2)})` : ""}`;
  if (c.sure === "maybe") return "could still be chance";
  if (c.sure === "real") return "a real change in habit";
  if (c.sure === "small") return "a small change";
  return "";
}

/** One era: its dates, health score and headline figures. */
function EraCard({ era, now }) {
  const s = era.summary;
  const r = era.results;
  const h = era.health;
  return (
    <section className={`t2-era t2-era--${era.key}`} aria-labelledby={`t2-${era.key}`}>
      <header className="t2-era__head">
        <h4 id={`t2-${era.key}`}>{era.label}</h4>
        <p className="t2-dim">
          {era.trades ? `${day(era.fromDay)} – ${day(era.toDay)}` : now ? "No trade closed yet" : "No trade on record"} · {era.trades.toLocaleString("en-IN")} trade{era.trades === 1 ? "" : "s"} · {era.days.toLocaleString("en-IN")} day{era.days === 1 ? "" : "s"}
        </p>
      </header>
      <div className="t2-health">
        <b className="t2-health__n">{h ? h.score : "—"}</b>
        <span>
          <span className="t2-health__label">{h ? h.label : "No score"}</span>
          <span className="t2-dim">trading health, 0–100{h && !h.enough ? " · fewer than 10 trades" : ""}</span>
        </span>
      </div>
      <dl className="t2-kpis">
        <div>
          <dt>Net realised P&amp;L</dt>
          <dd className={tone(s.net)}>{signed(s.net, 2)}</dd>
        </div>
        <div>
          <dt>Trades won</dt>
          <dd>
            {era.trades ? pc(r.winRate) : "—"}
            {r.winCi ? <small>95% range {r.winCi[0]}–{r.winCi[1]}%</small> : null}
          </dd>
        </div>
        <div>
          <dt>Average per trade</dt>
          <dd className={tone(r.expectancy)}>{signed(r.expectancy)}</dd>
        </div>
        <div>
          <dt>Average per day</dt>
          <dd className={tone(r.perDay)}>{signed(r.perDay)}</dd>
        </div>
        <div>
          <dt>Days in profit</dt>
          <dd>{era.days ? pc(r.greenRate) : "—"}</dd>
        </div>
        <div>
          <dt>Profit factor</dt>
          <dd>{fin(r.profitFactor) ? r.profitFactor.toFixed(2) : era.trades && s.wins ? "no losses" : "—"}</dd>
        </div>
        <div>
          <dt>Largest fall</dt>
          <dd className={s.maxDrawdown ? "is-down" : ""}>{s.maxDrawdown ? `−${inr(s.maxDrawdown)}` : "—"}</dd>
        </div>
        <div>
          <dt>Charges &amp; taxes</dt>
          <dd>{plain(s.charges)}</dd>
        </div>
      </dl>
    </section>
  );
}

/** Two bars on one row: before (grey) and Trading 2.0 (the accent), each with its figure written out. */
function Pair({ label, before, after, max = 100, fmt = pc, sub = "" }) {
  const w = (x) => `${fin(x) && max > 0 ? Math.max(0, Math.min(100, (x / max) * 100)) : 0}%`;
  return (
    <div className="t2-pair">
      <div className="t2-pair__label">
        {label}
        {sub ? <small>{sub}</small> : null}
      </div>
      <div className="t2-pair__bars">
        <div className="t2-bar t2-bar--before">
          <i style={{ width: w(before) }} />
          <span>{fmt(before)}</span>
        </div>
        <div className="t2-bar t2-bar--after">
          <i style={{ width: w(after) }} />
          <span>{fmt(after)}</span>
        </div>
      </div>
    </div>
  );
}
const Legend = () => (
  <p className="t2-legend" aria-hidden="true">
    <span className="t2-key t2-key--before" /> Before <span className="t2-key t2-key--after" /> Trading 2.0
  </p>
);

/** A small table of rows (sides, kinds, stocks, setups) for one era. */
function Rows({ title, rows, empty = "None" }) {
  return (
    <div className="t2-rows">
      <h5>{title}</h5>
      {rows.length ? (
        <table>
          <thead>
            <tr>
              <th scope="col">What</th>
              <th scope="col">Trades</th>
              <th scope="col">Won</th>
              <th scope="col">Net</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <th scope="row">{r.label}</th>
                <td>
                  {r.trades.toLocaleString("en-IN")}
                  {fin(r.share) ? <small>{pc(r.share)}</small> : null}
                </td>
                <td>{pc(r.winRate)}</td>
                <td className={tone(r.net)}>{signed(r.net)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="t2-dim">{empty}</p>
      )}
    </div>
  );
}

export default function Trading2() {
  const [split, setSplit] = useState(() => {
    try {
      const v = window.localStorage.getItem(SPLIT_KEY);
      return /^\d{4}-\d{2}-\d{2}$/.test(v || "") ? v : DEFAULT_SPLIT;
    } catch (_) {
      return DEFAULT_SPLIT;
    }
  });
  const [kind, setKind] = useState("");
  const [state, setState] = useState({ loading: true, data: null, error: "" });
  const seq = useRef(0); // only the newest request may answer (28 Dec 2026): a slow reply for the last split or kind is dropped
  const load = useCallback(() => {
    seq.current += 1;
    const mine = seq.current;
    const q = new URLSearchParams({ split, ...(kind ? { kind } : {}) });
    setState((s) => ({ ...s, loading: true }));
    api(`/api/admin/trading/journal/eras?${q}`)
      .then((d) => mine === seq.current && setState({ loading: false, data: d, error: "" }))
      .catch((e) => mine === seq.current && setState((s) => ({ loading: false, data: s.data, error: (e && e.message) || "Could not be read." })));
  }, [split, kind]);
  useEffect(() => {
    load();
    // a trade saved or imported anywhere is read at once (the live channel); the clock keeps it current otherwise
    return everyVisible(load, 120000, { topics: ["trading"] });
  }, [load]);
  const pickSplit = (v) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v || "")) return;
    setSplit(v);
    try {
      window.localStorage.setItem(SPLIT_KEY, v);
    } catch (_) {
      /* remembered for this visit only */
    }
  };

  const d = state.data;
  const B = d && d.before;
  const A = d && d.after;
  const groups = d ? [...new Set(d.changes.map((c) => c.group))] : [];
  const first = d && d.firstAt ? new Date(d.firstAt + 19800000).toISOString().slice(0, 10) : "";

  return (
    <div className="t2">
      <section className="an-card t2-top" aria-labelledby="t2-h">
        <header className="t2-top__head">
          <div>
            <h3 className="jr-h" id="t2-h">
              Trading 2.0
            </h3>
            <p className="t2-dim">
              Every trade on record before {day(split)} against every trade since, measured the same way. This tab ignores the period and filters above: it always takes the whole history.
            </p>
          </div>
          <div className="t2-tools">
            <DateField label="Trading 2.0 began on" value={split} onChange={pickSplit} min={first || undefined} max={d ? d.today : undefined} className="t2-split" />
            <div className="t2-chips" role="group" aria-label="Which trades">
              {[
                ["", "All trades"],
                ["intraday", "Intraday"],
                ["delivery", "Delivery"],
              ].map(([k, l]) => (
                <button key={k || "all"} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
                  {l}
                </button>
              ))}
            </div>
          </div>
        </header>
        {state.error ? <p className="t2-error">{state.error}</p> : null}
        {!d && state.loading ? <p className="t2-dim">Reading every trade on record…</p> : null}
        {d ? (
          <p className={`t2-verdict${d.verdict.early ? " is-early" : ""}`} role="status">
            {d.verdict.line}
          </p>
        ) : null}
      </section>

      {d && B && A ? (
        <>
          <div className="t2-eras">
            <EraCard era={{ ...B, label: `Before · up to ${day(dayBefore(d.split))}` }} />
            <EraCard era={{ ...A, label: `Trading 2.0 · from ${day(d.split)}` }} now />
          </div>

          {d.changes.length ? (
            <section className="an-card" aria-labelledby="t2-side">
              <header className="jp-head">
                <h3 className="jr-h" id="t2-side">
                  Side by side
                </h3>
              </header>
              <p className="t2-dim">
                Results are tested against chance: “clear” means a difference this size would come from luck alone less than 1 time in 20. Habits are your own choices, so a change there is behaviour, not luck. With fewer than {d.min.trades} trades or {d.min.days} trading days since {day(d.split)}, a result is “too early to judge”.
              </p>
              <div className="t2-table" role="table" aria-label="Every measure before and in Trading 2.0">
                <div className="t2-tr t2-tr--head" role="row">
                  <span role="columnheader">Measure</span>
                  <span role="columnheader">Before</span>
                  <span role="columnheader">Trading 2.0</span>
                  <span role="columnheader">Change</span>
                  <span role="columnheader">Read</span>
                </div>
                {groups.map((g) => (
                  <React.Fragment key={g}>
                    <div className="t2-tr t2-tr--group" role="row">
                      <span role="cell">{g}</span>
                    </div>
                    {d.changes
                      .filter((c) => c.group === g)
                      .map((c) => {
                        const [icon, word] = VERDICT[c.verdict] || VERDICT.info;
                        return (
                          <div key={c.key} className={`t2-tr t2-v-${c.verdict}`} role="row">
                            <span role="cell" className="t2-m">
                              {c.label}
                              {c.hint ? <small>{c.hint}</small> : null}
                            </span>
                            <span role="cell" data-h="Before">
                              {val(c.before, c.unit)}
                            </span>
                            <span role="cell" data-h="Trading 2.0">
                              {val(c.after, c.unit)}
                            </span>
                            <span role="cell" data-h="Change">
                              {delta(c)}
                            </span>
                            <span role="cell" data-h="Read" className="t2-read">
                              <b>
                                {icon ? <span aria-hidden="true">{icon} </span> : null}
                                {word}
                              </b>
                              <small>{sureWords(c)}</small>
                            </span>
                          </div>
                        );
                      })}
                  </React.Fragment>
                ))}
              </div>
            </section>
          ) : null}

          {d.behaviour.length ? (
            <section className="an-card" aria-labelledby="t2-how">
              <header className="jp-head">
                <h3 className="jr-h" id="t2-how">
                  How you trade now
                </h3>
              </header>
              <ul className="t2-how">
                {d.behaviour.map((b) => (
                  <li key={b.key} className={b.tone ? `is-${b.tone}` : ""}>
                    <span className="t2-how__mark" aria-label={b.tone === "up" ? "better" : b.tone === "down" ? "worse" : "for reading"}>
                      {b.tone === "up" ? "▲" : b.tone === "down" ? "▼" : "•"}
                    </span>
                    <span>{b.text}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {B.trades && A.trades ? (
            <div className="t2-two">
              <section className="an-card" aria-labelledby="t2-when">
                <header className="jp-head">
                  <h3 className="jr-h" id="t2-when">
                    When you trade
                  </h3>
                </header>
                <p className="t2-dim">The share of trades entered in each part of the session, and how often they won.</p>
                <Legend />
                {B.habits.slots.map((s, i) => {
                  const a = A.habits.slots[i];
                  return <Pair key={s.key} label={s.label} before={s.share} after={a.share} max={Math.max(100, s.share || 0, a.share || 0)} sub={`won ${pc(s.winRate)} before · ${a.trades ? `${pc(a.winRate)} now` : "none now"}`} />;
                })}
              </section>
              <section className="an-card" aria-labelledby="t2-parts">
                <header className="jp-head">
                  <h3 className="jr-h" id="t2-parts">
                    Health, part by part
                  </h3>
                </header>
                <p className="t2-dim">The six parts of the trading health score, each 0–100.</p>
                <Legend />
                {(B.health ? B.health.parts : []).map((p) => {
                  const a = A.health ? A.health.parts.find((x) => x.key === p.key) : null;
                  return <Pair key={p.key} label={p.label} before={p.score} after={a ? a.score : null} fmt={(x) => (fin(x) ? String(x) : "—")} sub={a ? `now: ${a.value}` : ""} />;
                })}
              </section>
            </div>
          ) : null}

          {B.trades && A.trades ? (
            <section className="an-card" aria-labelledby="t2-what">
              <header className="jp-head">
                <h3 className="jr-h" id="t2-what">
                  What you trade
                </h3>
              </header>
              <div className="t2-whats">
                {[B, A].map((e) => (
                  <div key={e.key} className="t2-what">
                    <h4>{e.key === "before" ? "Before" : "Trading 2.0"}</h4>
                    <Rows title="Long or short" rows={e.habits.sides} />
                    <Rows title="Kind of trade" rows={e.habits.kinds} />
                    <Rows title={`Most traded stocks (${e.habits.symbols.distinct.toLocaleString("en-IN")} in all)`} rows={e.habits.symbols.top} />
                    <Rows title={`Setups named (${pc(e.habits.setups.share)} of trades)`} rows={e.habits.setups.top} empty="No setup named on these trades (Trades tab → tag a trade)." />
                    <p className="t2-dim">
                      Typical size {lakh(e.habits.sizeMedian)} · {fin(e.habits.tradesPerDay) ? e.habits.tradesPerDay : "—"} trades a day (most {e.habits.maxPerDay}) · longest losing run {e.habits.worstLossRun} trade{e.habits.worstLossRun === 1 ? "" : "s"}, {e.habits.worstRedRun} red day{e.habits.worstRedRun === 1 ? "" : "s"} in a row
                    </p>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <section className="an-card t2-notes" aria-label="How this is counted">
            <p className="t2-dim">
              How it is counted: Zerodha’s own trades (Kite and Console tradebooks), each on the day it was closed, as in Zerodha’s P&amp;L; a day’s other credits and debits are in its net, as in the Journal. Days entered by hand have no trades in them and are not counted here. Charges before July 2020 are an estimate at today’s rates. This compares what was done; it does not predict what comes next.
            </p>
          </section>
        </>
      ) : null}
    </div>
  );
}
