// Which engines are proven (phase 4, 4 December 2026): the bench's verdicts on the home cockpit, so a call on screen can be
// weighed by its measured record. The bench (server/bench.js) replays every trading engine on the stored NIFTY 100 bars with
// one fill rule and one cost, and scores every forecaster's kept live calls with one set of definitions. It runs by itself
// each night; this panel only reads its record, once when shown. A verdict is a measured past, never a promise.
//
// Levels (4 Dec 2026): the same record now says which kinds of support and resistance held more often than their mirror
// price (only those, the ones that broke more, and the three confluence rows are listed), and which volatility estimator
// draws the day's high and low better than the average-range rule.
//
// Trend (4 Dec 2026): and whether the trend layer (published trend, momentum, change-point and market-state methods, fitted
// and scored walk-forward on the long daily history) beats the usual drift for the next session, week, month and two months.
import React, { useEffect, useState } from "react";
import { api } from "../api";

const TONE = {
  "passes the bench": "is-up",
  "beats a coin": "is-up",
  "holds better than chance": "is-up",
  "beats the average-range rule": "is-up",
  "beats the usual drift": "is-up",
  "worse than the usual drift": "is-down",
  "loses money": "is-down",
  "worse than a coin": "is-down",
  "breaks more than chance": "is-down",
  "worse than the average-range rule": "is-down",
};
const PASSES = new Set(["passes the bench", "holds better than chance", "beats the average-range rule", "beats the usual drift"]);
const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "");

// passes on its own, but not once the number of engines tried at once is counted (the bench's `strict`, 4 Dec 2026)
const luck = (r) => Boolean(r.strict && PASSES.has(r.verdict) && !r.strict.pass);

function Rows({ rows, figure, wrap = false }) {
  return (
    <ul className={`fs-bench__rows${wrap ? " is-wrap" : ""}`}>
      {rows.map((r) => (
        <li key={r.id} title={[r.why, luck(r) ? r.strict.why : ""].filter(Boolean).join(" ")}>
          <span className="fs-bench__name">{r.name || r.id}</span>
          <span className="fs-bench__fig">{figure(r)}</span>
          <b className={`fs-bench__verdict ${luck(r) ? "" : TONE[r.verdict] || ""}`}>
            {r.verdict || "not proven"}
            {luck(r) ? " · may be luck" : ""}
          </b>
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
      .then((r) => live && setD((r && r.bench) || r || {})) // the route answers { bench: {…} } (27 Dec 2026: the panel read the wrapper and always said "not measured")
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
  // levels: the confluence rows, then every kind with a verdict either way (the strongest first); the unproven are counted
  const lev = d.levels && d.levels.available ? d.levels : null;
  const kinds = lev && Array.isArray(lev.rows) ? lev.rows : [];
  const said = kinds.filter((r) => r.verdict && r.verdict !== "not proven").sort((a, z) => Math.abs(z.t || 0) - Math.abs(a.t || 0));
  const levRows = lev ? [...said.slice(0, 12), ...(Array.isArray(lev.zones) ? lev.zones : [])] : [];
  const holding = kinds.filter((r) => r.verdict === "holds better than chance" && (!r.strict || r.strict.pass)).length;
  const rng = d.range && d.range.available && Array.isArray(d.range.rows) ? d.range.rows : [];
  const trend = d.trend || null;
  const trendRows = trend && trend.available && Array.isArray(trend.rows) ? trend.rows : [];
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
        {lev && (
          <article aria-label="Levels">
            <h3>Support and resistance, against a price with no level</h3>
            <Rows wrap rows={levRows} figure={(r) => (r.tests ? `${r.levelTests} first tests · held ${r.holdPct}% · mirror price ${r.mirrorPct}%` : "too few tests")} />
            <p className="fs-dim">
              {holding} of {kinds.length} kinds of level held more often than their mirror price (the same distance on the other side){said.length > 12 ? `; ${said.length - 12} more with a verdict are in the record` : ""}. The rest are not proven and not listed.
            </p>
          </article>
        )}
        {rng.length > 0 && (
          <article aria-label="Day range">
            <h3>The day's high and low, against the average-range rule</h3>
            <Rows wrap rows={rng} figure={(r) => (r.key === "adr" ? `misses by ${r.missPct}% of the price · ${r.lead}` : `${r.skillPct > 0 ? "+" : ""}${r.skillPct}% on the score · ${r.lead}`)} />
          </article>
        )}
        {trend && (
          <article aria-label="Trend ahead">
            <h3>The trend ahead, against the usual drift</h3>
            {trendRows.length > 0 ? (
              <>
                <Rows wrap rows={trendRows} figure={(r) => (r.edge && r.edge.windows ? `${r.edge.dHitPct > 0 ? "+" : ""}${r.edge.dHitPct} points on direction over ${r.edge.windows} separate dates · ${r.lead}` : "too few dates")} />
                <p className="fs-dim">
                  Refitted every {trend.rules ? trend.rules.fold : 126} sessions and scored on the next ones, which it had never seen: {trend.scored} sessions of {trend.stocks} stocks ({day(trend.firstScored)} – {day(trend.to)}). Shares rise on average, so the yardstick is always calling the usual direction, not a coin.
                </p>
              </>
            ) : (
              <p className="fs-dim">{trend.reason || "Not measured yet."}</p>
            )}
          </article>
        )}
      </div>
    </section>
  );
}
