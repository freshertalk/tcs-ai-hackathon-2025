// "Health and accuracy" (2 January 2027): is DrishtiAI getting better or worse? The evening's measure of the calls, session by session, after
// charges (server/market/accuracy.js); the forecasts beside "no change"; whether the evening's learning ran; the models in use; the health of
// the server. Everything here is read, nothing is changed.
import React, { useState } from "react";
import useRead from "../../useRead";
import { LineChart } from "../analysis/charts";

const day = (d) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }) : "—");
const num = (x) => typeof x === "number" && Number.isFinite(x);
const R = (x) => (num(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(2)}R` : "—");
const pct = (x, d = 1) => (num(x) ? `${x.toFixed(d)}%` : "—");
const tone = (x) => (x > 0 ? "is-up" : x < 0 ? "is-down" : "");
/** The mean of five sessions, so that the line shows the trend and not each day's luck. */
export const smooth = (list, n = 5) => list.map((_, i) => (i < n - 1 ? null : list.slice(i - n + 1, i + 1).reduce((a, x) => a + x, 0) / n));

const trend = (d) => (!d.known ? "Too early to say" : d.down ? "Falling" : "Steady");

function Table({ head, rows, label }) {
  return (
    <div className="rec-scroll">
      <table className="an-table" aria-label={label}>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{rows}</tbody>
      </table>
    </div>
  );
}

function Calls({ a }) {
  const [id, setId] = useState(a.engines[0].id);
  const [by, setBy] = useState("time");
  const e = a.engines.find((x) => x.id === id) || a.engines[0];
  const row = (name, s, bold) => (
    <tr key={name}>
      <th scope="row">{bold ? <b>{name}</b> : name}</th>
      <td>{s.n.toLocaleString("en-IN")}</td>
      <td>{pct(s.targetPct)}</td>
      <td>{pct(s.hitPct)}</td>
      <td>{R(s.grossR)}</td>
      <td className={tone(s.avgR)}>{R(s.avgR)}</td>
      <td>{R(s.mfeR)}</td>
      <td>{R(num(s.maeR) ? -s.maeR : null)}</td>
    </tr>
  );
  return (
    <section className="fs-box" aria-labelledby="rec-calls">
      <header className="fs-box__head">
        <h2 id="rec-calls">Calls, after charges</h2>
        <span className="fs-pill">{trend(e.drift)}</span>
        <select value={e.id} onChange={(x) => setId(x.target.value)} aria-label="Which calls">
          {a.engines.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
        <select value={by} onChange={(x) => setBy(x.target.value)} aria-label="Split by">
          {Object.entries(a.names).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </header>
      <LineChart xs={e.days.map((d) => d.date)} series={[{ label: "Average result, five sessions", c: "a", values: smooth(e.days.map((d) => d.avgR)) }]} height={180} fmt={R} valueFmt={R} label={`${e.name}: average result of a call over five sessions`} />
      <Table label={`${e.name} in parts`} head={["", "Calls", "Target first", "In profit", "Before charges", "A call", "Best moment", "Worst moment"]} rows={[row("All sessions", e.all, true), row("Last 20 sessions", e.lately, true), ...(e.splits[by] || []).map((s) => row(s.id, s))]} />
    </section>
  );
}

const Forecasts = ({ a }) => (
  <section className="fs-box" aria-labelledby="rec-fc">
    <h2 id="rec-fc">Forecasts</h2>
    <Table
      label="Forecasts"
      head={["", "Miss", "Miss of “no change”", "Direction right", "Inside its 70% range", "Last 20 sessions"]}
      rows={a.forecasts.map((f) => (
        <tr key={f.id}>
          <th scope="row">{f.name}</th>
          <td className={f.all.missPct < f.all.stillPct ? "is-up" : "is-down"}>{pct(f.all.missPct, 3)}</td>
          <td>{pct(f.all.stillPct, 3)}</td>
          <td data-tip={f.all.judged < 30 ? `Only ${f.all.judged} calls gave a direction.` : ""}>{f.all.judged < 30 ? "Too few" : pct(f.all.rightPct)}</td>
          <td>{pct(f.all.bandPct)}</td>
          <td>
            {pct(f.lately.missPct, 3)} · {trend(f.drift)}
          </td>
        </tr>
      ))}
    />
    <p className="fs-note">A forecast is worth something only when it misses by less than “no change” does.</p>
  </section>
);

const WORD = { broken: "Not working", falling: "Falling", losing: "Losing", paying: "Paying", waiting: "Too early", steady: "Steady", gone: "Fixed" };
const figure = (f) => (num(f.value) ? `${f.value > 0 && f.unit === "R" ? "+" : f.value < 0 ? "−" : ""}${Math.abs(f.value).toLocaleString("en-IN")}${f.unit}` : "—");
const moved = (w) => (!w ? "—" : w.better === null ? "Same" : w.better ? "Better" : "Worse");

/** The evening review (server/improver.js): what needs work first, what changed, and what is nearly old enough to judge. */
function Review({ v }) {
  const top = v.list.filter((f) => !f.of);
  const work = top.filter((f) => ["broken", "falling", "losing"].includes(f.state));
  const near = top.filter((f) => f.state === "waiting" && f.need && f.need.want > 0).sort((a, b) => b.need.have / b.need.want - a.need.have / a.need.want);
  return (
    <section className="fs-box" aria-labelledby="rec-review">
      <header className="fs-box__head">
        <h2 id="rec-review">What needs work</h2>
        <span className="fs-pill">{work.length} of {top.length}</span>
      </header>
      {work.length > 0 && (
        <Table
          label="What needs work"
          head={["", "State", "Now", "Since", "5 sessions"]}
          rows={work.slice(0, 10).map((f) => (
            <tr key={f.id}>
              <th scope="row" data-tip={f.text}>{f.name}</th>
              <td className="is-down">{WORD[f.state]}</td>
              <td>{figure(f)}</td>
              <td className="rec-nb">{day(f.since)}</td>
              <td className={f.went5 && f.went5.better !== null ? (f.went5.better ? "is-up" : "is-down") : ""}>{moved(f.went5)}</td>
            </tr>
          ))}
        />
      )}
      <ul>
        {v.changes.slice(0, 5).map((c) => (
          <li key={`${c.date}${c.id}`}>
            {day(c.date)}: <b>{c.name}</b> {c.from ? `went from “${WORD[c.from].toLowerCase()}” to “${WORD[c.to].toLowerCase()}”` : `is new: ${WORD[c.to].toLowerCase()}`}.
          </li>
        ))}
        {near.length > 0 && (
          <li>
            Too early to judge: {near.length}. Nearest: {near.slice(0, 3).map((f) => `${f.name} (${f.need.have.toLocaleString("en-IN")} of ${f.need.want.toLocaleString("en-IN")} ${f.need.what})`).join("; ")}.
          </li>
        )}
      </ul>
      <p className="fs-note">Made by itself once an evening from every record on this desk ({day(v.at)}). Each improvement run starts from this list.</p>
    </section>
  );
}

export default function Accuracy() {
  const { data, error } = useRead("/api/admin/bench?part=accuracy", { every: 30 * 60000, topics: ["daypicks"] });
  const auto = useRead("/api/admin/automation", { every: 30 * 60000, topics: ["automation"] }).data;
  const health = useRead("/api/admin/health", { every: 30 * 60000, topics: ["health"] }).data;
  if (!data) return <p className="fs-dim">{error ? `The measure could not be read: ${error}` : "Reading the measure…"}</p>;
  const a = data.accuracy;
  const late = auto ? auto.duties.filter((d) => d.state === "behind" || d.state === "failed") : [];
  const ill = health ? health.checks.filter((c) => c.status === "warn" || c.status === "error") : [];
  return (
    <div className="rec-health">
      <p className={a && a.falling.length ? "is-down" : ""}>
        {a ? (a.falling.length ? `Falling: ${a.falling.join(", ")}. The last 20 sessions are below the ones before by more than chance.` : `Nothing is falling by more than chance. Measured ${day(data.at)}.`) : "Not measured yet: it is made with the next evening's learning."}
      </p>
      {data.review && data.review.list.length > 0 && <Review v={data.review} />}
      {a && a.engines.length > 0 && <Calls a={a} />}
      {a && a.forecasts.length > 0 && <Forecasts a={a} />}
      <section className="fs-box" aria-labelledby="rec-sys">
        <h2 id="rec-sys">Learning and the server</h2>
        <ul>
          <li>{!auto ? "Reading what ran…" : late.length ? `Not finished: ${late.map((d) => `${d.name}${d.lastError ? ` (${d.lastError})` : ""}`).join("; ")}.` : `Every learning job is up to date with ${day(auto.lastSession)}.`}</li>
          {!ill.length && <li>{health ? `All ${health.counts.ok} health checks pass.` : "Reading the server's health…"}</li>}
          {ill.map((c) => (
            <li key={c.id || c.name}>
              <b>{c.name}:</b> {c.detail}
            </li>
          ))}
        </ul>
        {data.models.length > 0 && (
          <Table
            label="Models in use"
            head={["Model", "Version", "Learned to", "Earlier versions kept"]}
            rows={data.models.map((m) => (
              <tr key={m.id}>
                <th scope="row">{m.name}</th>
                <td>{m.version}</td>
                <td>{day(m.to || m.since)}</td>
                <td>{m.before}</td>
              </tr>
            ))}
          />
        )}
      </section>
      <p className="fs-note">1R is what a call risks: entry to stop. Every figure is a measured past, not a promise.</p>
    </div>
  );
}
