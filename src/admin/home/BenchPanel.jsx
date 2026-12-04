// Which engines are proven (phase 4, 4 December 2026): the bench's verdicts on the home cockpit, so a call on screen can be
// weighed by its measured record. The bench (server/bench.js) replays every trading engine on the stored NIFTY 100 bars with
// one fill rule and one cost, and scores every forecaster's kept live calls with one set of definitions. It runs by itself
// each night; this panel only reads its record, once when shown. A verdict is a measured past, never a promise.
import React, { useEffect, useState } from "react";
import { api } from "../api";

const TONE = { "passes the bench": "is-up", "beats a coin": "is-up", "loses money": "is-down", "worse than a coin": "is-down" };
const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "");

function Rows({ rows, figure }) {
  return (
    <ul className="fs-bench__rows">
      {rows.map((r) => (
        <li key={r.id} title={r.why || ""}>
          <span className="fs-bench__name">{r.name || r.id}</span>
          <span className="fs-bench__fig">{figure(r)}</span>
          <b className={`fs-bench__verdict ${TONE[r.verdict] || ""}`}>{r.verdict || "not proven"}</b>
        </li>
      ))}
    </ul>
  );
}

export default function BenchPanel() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    api("/api/admin/bench")
      .then((r) => live && setD(r || {}))
      .catch((e) => live && setErr(e.status === 403 ? "hidden" : e.message));
    return () => {
      live = false;
    };
  }, []);
  if (err === "hidden") return null;
  if (err) return <p className="fs-dim">The bench could not be read: {err}</p>;
  if (!d) return <p className="fs-dim">Reading the bench…</p>;
  if (!d.available) return <p className="fs-dim">{d.reason || "Not measured yet: the bench runs by itself once a day outside market hours."}</p>;
  const trade = Array.isArray(d.rows) ? d.rows : [];
  const fc = d.forecasts && Array.isArray(d.forecasts.rows) ? d.forecasts.rows : [];
  const proven = [...trade.filter((r) => r.verdict === "passes the bench"), ...fc.filter((r) => r.verdict === "beats a coin")].length;
  return (
    <section className="fs-bench rv-ins" aria-labelledby="fs-bench-h">
      <header className="fs-an__head">
        <h2 id="fs-bench-h">Which engines are proven</h2>
        <p>
          Measured {day(d.at)}
          {d.from && d.to ? ` on ${d.sessions} sessions (${day(d.from)} – ${day(d.to)})` : ""} · {proven} of {trade.length + fc.length} proven · one fill rule, one cost, judged on
          the earlier and the latest part separately. A measured past, not a promise.
        </p>
      </header>
      <div className="fs-bench__grid">
        {trade.length > 0 && (
          <article aria-label="Trading engines">
            <h3>Trading engines, replayed after costs</h3>
            <Rows rows={trade} figure={(r) => (r.n ? `${r.n} trades · ${r.avgR > 0 ? "+" : ""}${r.avgR}R a trade` : "no trades")} />
          </article>
        )}
        {fc.length > 0 && (
          <article aria-label="Forecasts">
            <h3>Forecasts, scored on their kept live calls</h3>
            <Rows rows={fc} figure={(r) => (r.judged ? `${r.judged} calls · ${r.hitPct}% right` : "no calls judged")} />
          </article>
        )}
      </div>
    </section>
  );
}
