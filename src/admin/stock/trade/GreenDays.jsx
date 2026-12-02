// Journal → Green days (1 Dec 2026): every day you were in profit and what you kept of it, the whole history. The best of
// each day comes from your closed trades in order, and from the daily goal's live record where there is one. Reads only.

import React, { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { Alert, Loading } from "../../ui";
import { everyVisible } from "../../visible";
import "./collect.css";

const rs = (x) => `₹${Math.round(Math.abs(Number(x) || 0)).toLocaleString("en-IN")}`;
const signed = (x) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${rs(x)}`;
const toneOf = (x) => (x > 0 ? "is-up" : x < 0 ? "is-down" : "");
const dayLabel = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const PAGE = 40;
const KINDS = { red: "Turned red", half: "Gave back over half", kept: "Kept", never: "Never green" };
const FILTERS = [
  ["lost", "Given back", (d) => d.kind === "red" || d.kind === "half"],
  ["red", "Turned red", (d) => d.kind === "red"],
  ["kept", "Kept", (d) => d.kind === "kept"],
  ["all", "Every day", () => true],
];

export default function GreenDays() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("lost");
  const [shown, setShown] = useState(PAGE);
  const load = useCallback(
    () =>
      api("/api/admin/trading/greendays")
        .then((d) => {
          if (d && d.summary) setData(d);
          setError("");
        })
        .catch((e) => setError(e.message)),
    []
  );
  useEffect(() => {
    load();
    return everyVisible(load, 120000, { topics: ["trading"] });
  }, [load]);

  if (!data) return error ? <Alert>{error}</Alert> : <Loading label="Reading every day on record…" />;
  const s = data.summary;
  const lost = s.red + s.half;
  const rows = data.days.filter(FILTERS.find((f) => f[0] === filter)[2]);
  const share = (n) => (s.green ? `${Math.round((n / s.green) * 100)}%` : "0%");
  const scale = Math.max(1, ...rows.slice(0, shown).map((d) => Math.max(d.peak, Math.abs(d.final))));

  return (
    <div className="gd">
      <Alert>{error}</Alert>
      {s.green === 0 ? (
        <p className="gd-empty">No day on record has been up by {rs(data.min)} or more yet. Days appear here from your journal’s trades and from the daily goal.</p>
      ) : (
        <>
          <section className="gd-hero" aria-label="What green days cost">
            <h3>
              You were green on <b>{s.green}</b> days. On <b>{lost}</b> of them you gave back more than half.
            </h3>
            <p>
              At their best they added up to <b className="is-up">{signed(s.atPeaks)}</b>; they ended at <b className={toneOf(s.ended)}>{signed(s.ended)}</b>. The difference is <b>{rs(s.gaveBack)}</b>. Nobody exits at the exact best, so not all of it was ever
              yours to keep.
            </p>
            <p className="gd-small">
              {dayLabel(s.from)} to {dayLabel(s.to)}. A day counts as green from {rs(data.min)}.
            </p>
          </section>
          <dl className="gd-tiles">
            <div>
              <dt>Turned red</dt>
              <dd className="is-down">{s.red}</dd>
              <small>
                {share(s.red)} of green days · <span className="gd-money">{signed(s.redDays.atPeaks)}</span> became <span className="gd-money">{signed(s.redDays.ended)}</span>
              </small>
            </div>
            <div>
              <dt>Gave back over half</dt>
              <dd>{s.half}</dd>
              <small>{share(s.half)} of green days</small>
            </div>
            <div>
              <dt>Kept</dt>
              <dd className="is-up">{s.kept}</dd>
              <small>
                {share(s.kept)} · {s.keptStreak} in a row now
              </small>
            </div>
            <div>
              <dt>Usual best time</dt>
              <dd>{s.usualPeakClock || "—"}</dd>
              <small>on the days you gave it back</small>
            </div>
            <div>
              <dt>Trades after the best</dt>
              <dd className={toneOf(s.afterBest.net)}>{signed(s.afterBest.net)}</dd>
              <small>
                {s.afterBest.trades} trades on {s.afterBest.days} of those days
              </small>
            </div>
          </dl>
          {data.whatIf.length > 0 && (
            <section className="gd-card" aria-label="What if you had stopped">
              <h3>If you had stopped for the day at a fixed profit</h3>
              <p className="gd-small">Your own closed trades replayed: the day ends at the first one that took it to the level. This is hindsight on the past, not a promise about tomorrow.</p>
              <ul className="gd-whatif">
                {data.whatIf.map((w) => (
                  <li key={w.level}>
                    <span>
                      Stop at <b>{signed(w.level)}</b>
                    </span>
                    <small>reached on {w.reached} days</small>
                    <span>
                      all days: <b className={toneOf(w.total)}>{signed(w.total)}</b>
                    </span>
                    <span className={toneOf(w.difference)}>
                      {w.difference >= 0 ? "better" : "worse"} by <b>{rs(w.difference)}</b> than your actual {signed(w.actual)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      {data.choices.length > 0 && (
        <section className="gd-card" aria-label="Your answers when asked to collect">
          <h3>When you were asked to collect</h3>
          <ul className="gd-choices">
            {data.choices.slice(0, 20).map((c) => (
              <li key={c.at}>
                <b>{dayLabel(c.day)}</b>
                <span>
                  {c.choice === "done" ? "Stopped for the day" : "Carried on"} at {signed(c.pnl)}
                  {c.pledge ? `, promised to stop at ${rs(c.pledge)}` : ""}
                </span>
                <span className={c.choice === "continue" && c.change !== null ? toneOf(c.change) : ""}>
                  {c.ended === null ? "day not finished" : `day ended ${signed(c.ended)}`}
                  {c.choice === "continue" && c.change !== null ? ` (${signed(c.change)} after)` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="gd-card" aria-label="Every day on record">
        <h3>The whole history</h3>
        <div className="gd-filters" role="group" aria-label="Show">
          {FILTERS.map(([id, label, test]) => (
            <button
              key={id}
              type="button"
              aria-pressed={filter === id}
              onClick={() => {
                setFilter(id);
                setShown(PAGE);
              }}
            >
              {label} <b>{data.days.filter(test).length}</b>
            </button>
          ))}
        </div>
        {rows.length === 0 ? (
          <p className="gd-small">No day of this kind.</p>
        ) : (
          <ol className="gd-days">
            {rows.slice(0, shown).map((d) => (
              <li key={d.date} className={`is-${d.kind}`}>
                <div>
                  <b>{dayLabel(d.date)}</b>
                  <em>{KINDS[d.kind]}</em>
                </div>
                <div className="gd-bars" aria-hidden="true">
                  <i className="gd-bars__peak" style={{ width: `${(Math.max(0, d.peak) / scale) * 100}%` }} />
                  <i className={d.final >= 0 ? "gd-bars__end" : "gd-bars__end is-loss"} style={{ width: `${(Math.abs(d.final) / scale) * 100}%` }} />
                </div>
                <p>
                  Best <b>{signed(d.peak)}</b>
                  {d.peakClock ? ` at ${d.peakClock}` : ""} → ended <b className={toneOf(d.final)}>{signed(d.final)}</b>
                  {d.gaveBack > 0 ? ` · gave back ${rs(d.gaveBack)}` : ""}
                  {d.afterTrades > 0 ? ` · ${d.afterTrades} trade${d.afterTrades === 1 ? "" : "s"} after the best: ${signed(d.afterNet)}` : ""}
                  {d.source === "live" ? " · best seen live" : ""}
                </p>
              </li>
            ))}
          </ol>
        )}
        {rows.length > shown && (
          <button type="button" className="gd-more" onClick={() => setShown((n) => n + PAGE)}>
            Show {Math.min(PAGE, rows.length - shown)} more of {rows.length - shown}
          </button>
        )}
      </section>
      <p className="gd-small">
        For past days the best is worked out from closed trades in the order you closed them, after estimated charges. It cannot see profit on positions that were still open, so the real best was often higher. From now on the daily goal also records each day’s live best (before charges) while Zerodha is
        connected. Days entered by hand have no trade times and are shown only if the daily goal recorded them.
      </p>
    </div>
  );
}
