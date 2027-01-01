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

/** 1 Jan 2027: the kinds of level on trial (unfilled gaps, anchored VWAP, today's value area): which hold, which break, which say nothing yet. */
export function trialLine(trial) {
  const of = (word) => trial.filter((r) => r.verdict === word && (!r.strict || r.strict.pass || word !== "holds better than chance"));
  const holds = of("holds better than chance");
  const breaks = of("breaks more than chance");
  const rest = trial.length - holds.length - breaks.length;
  const names = (rows) => rows.map((r) => `${r.name} (held ${r.holdPct}% against ${r.mirrorPct}% for its mirror price)`).join("; ");
  return `On trial, drawn on the map only once they hold: ${trial.length} kinds from unfilled gaps, anchored VWAP and today's own value area.${holds.length ? ` Holding: ${names(holds)}.` : ""}${breaks.length ? ` Breaking more than chance: ${names(breaks)}.` : ""}${rest ? ` ${rest} not proven either way.` : ""}`;
}

/**
 * 1 Jan 2027: the 70% band by kind of stock (sector, and the third by what it trades), in one line an engine: the groups where it
 * fails first, each with its share inside and its count; nothing for an engine whose groups are all too few to say.
 */
export function bandLines(fc) {
  return (fc || [])
    .filter((r) => Array.isArray(r.bandBy) && r.bandBy.some((g) => g.word !== "too few to say"))
    .map((r) => {
      const judged = r.bandBy.filter((g) => g.word !== "too few to say");
      const off = judged.filter((g) => g.word !== "as promised");
      const said = off.slice(0, 4).map((g) => `${g.word} for ${g.id} (${g.pct}% inside of ${g.n.toLocaleString("en-IN")})`);
      const rest = judged.length - off.length;
      return `${r.name}, its 70% band by kind of stock: ${off.length ? `${said.join("; ")}${off.length > 4 ? `; and ${off.length - 4} more` : ""}${rest ? `; as promised in the other ${rest}` : ""}` : `as promised in all ${judged.length} groups counted`}.`;
    });
}

function Rows({ rows, figure, wrap = false }) {
  return (
    <ul className={`fs-bench__rows${wrap ? " is-wrap" : ""}`}>
      {rows.map((r) => (
        <li key={r.id} title={[r.why, luck(r) ? r.strict.why : ""].filter(Boolean).join(" ")}>
          <span className="fs-bench__name">{r.name || r.id}</span>
          <span className="fs-bench__fig">{figure(r)}</span>
          <b className={`fs-bench__verdict ${luck(r) ? "" : r.tone || TONE[r.verdict] || ""}`}>
            {r.verdict || "not proven"}
            {luck(r) ? " · may be luck" : ""}
          </b>
        </li>
      ))}
    </ul>
  );
}

const pct = (x) => `${x > 0 ? "+" : ""}${x}%`;
/** What the desk taught itself last night (server/gradelab.js, 29 Dec 2026). */
export function Learned({ d, touch = null }) {
  if (!d || !d.available) return null;
  const t = d.trial || {};
  const living = d.ideas.filter((i) => i.state !== "dropped");
  const dropped = d.ideas.length - living.length;
  return (
    <article aria-label="What the desk has learned">
      <h3>What the desk has learned by itself</h3>
      <p className="fs-dim">
        From {d.trades.toLocaleString("en-IN")} replayed trades of {d.sessions} sessions, again every night.{" "}
        {t.use ? "The grade now uses the learned weights: they chose better than the hand-set ones" : "The grade still uses the hand-set weights: the learned ones have not proven better"}
        {t.days ? ` on ${t.days} sessions they had not seen` : ""}.
      </p>
      {touch && (
        <p className="fs-dim">
          {touch.scale === 1
            ? `The chance of reaching a level needs no correction: over the newest ${touch.days} sessions it was within ${Math.abs(touch.highBy)} points.`
            : `The chance of reaching a level was about ${Math.abs(touch.wasHighBy)} points too ${touch.wasHighBy > 0 ? "high" : "low"} over the newest ${touch.days} sessions, so it is corrected until the next check: ${Math.abs(touch.highBy)} points left.`}
        </p>
      )}
      <Rows wrap rows={d.checks.map((c) => ({ id: c.id, name: c.name, verdict: c.word, effect: c.effect, tone: c.word === "helps" ? "is-up" : c.word === "points the wrong way" ? "is-down" : "" }))} figure={(r) => (r.effect === null ? "" : `${pct(r.effect)} a trade`)} />
      {living.length > 0 && <h3>Ideas on trial, judged only on later sessions</h3>}
      <Rows
        wrap
        rows={living.map((i) => ({ id: i.id, name: `${i.text}: ${i.expect}`, why: i.why, verdict: i.state === "proven" ? "proven" : "on trial", tone: i.state === "proven" ? "is-up" : "", by: i.by, days: i.days, need: i.need }))}
        figure={(r) => `${r.by === "AI" ? "from the AI" : "from the desk"} · ${r.days} of at least ${r.need} sessions`}
      />
      {dropped > 0 && <p className="fs-dim">{dropped} idea{dropped === 1 ? "" : "s"} tried and dropped.</p>}
    </article>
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
        {d.caution && <p>{d.caution}</p>}
      </header>
      <div className="fs-bench__grid">
        <Learned d={d.learned} touch={d.wall && d.wall.touch} />
        {trade.length > 0 && (
          <article aria-label="Trading engines">
            <h3>Trading engines, replayed after costs</h3>
            <Rows rows={trade} figure={(r) => (r.n ? `${r.n} trades · ${r.avgR > 0 ? "+" : ""}${r.avgR}R a trade` : "no trades")} />
          </article>
        )}
        {fc.length > 0 && (
          <article aria-label="Forecasts">
            <h3>Forecasts, scored on their kept live calls</h3>
            <Rows rows={fc} figure={(r) => (r.judged ? `${r.judged} calls · ${r.hitPct}% right${r.netPct == null ? "" : ` · ${r.netPct > 0 ? "+" : ""}${r.netPct}% each after charges`}` : "no calls judged")} />
            {bandLines(fc).map((t) => (
              <p className="fs-dim" key={t}>
                {t}
              </p>
            ))}
          </article>
        )}
        {lev && (
          <article aria-label="Levels">
            <h3>Support and resistance, against a price with no level</h3>
            <Rows wrap rows={levRows} figure={(r) => (r.tests ? `${r.levelTests} first tests · held ${r.holdPct}% · mirror price ${r.mirrorPct}%` : "too few tests")} />
            <p className="fs-dim">
              {holding} of {kinds.length} kinds of level held more often than their mirror price (the same distance on the other side){said.length > 12 ? `; ${said.length - 12} more with a verdict are in the record` : ""}. The rest are not proven and not listed.
            </p>
            {Array.isArray(lev.trial) && lev.trial.length > 0 ? <p className="fs-dim">{trialLine(lev.trial)}</p> : null}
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
