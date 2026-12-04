// The call card (4 Dec 2026): for the stock open in Stock research, one box per horizon (rest of today, next session, next
// week, next month) with direction, the 68% and 90% price ranges, the chance of the stated direction, entry zone, stop and
// invalidation, targets with reward-to-risk, and the reasons. Each box says whether the bench has PROVEN that layer on
// held-out sessions; unproven layers show no made-up probability. Read from /api/admin/market/callcard/:symbol. No AI, no order.
//
// Levels (4 Dec 2026): under the horizons, the day's likely high and low (three lines each: half, 68% and 90% of sessions) and
// the nearest resistances and supports. A level shows a hold rate only where the bench found that kind of level holding more
// often than its mirror price; every other level is drawn and marked "not proven".

import React, { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { everyVisible } from "../../visible";
import { usePartGate } from "../../ux/partGate";

const fin = (x) => typeof x === "number" && Number.isFinite(x);
const px = (x) => (fin(x) ? x.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—");
const pct = (x) => (fin(x) ? `${Math.round(x * 100)}%` : "—");
const range = (r) => (r && fin(r.low) && fin(r.high) ? `${px(r.low)} – ${px(r.high)}` : "—");
const dirWord = (d) => (d === "up" ? "Up" : d === "down" ? "Down" : "No clear lean");

function Horizon({ h }) {
  const cls = h.direction === "up" ? "is-long" : h.direction === "down" ? "is-short" : "is-flat";
  return (
    <div className={`rx-planbox rx-cc__box ${cls}`}>
      <h4>
        {h.name} <span className="rx-cc__dir">· {dirWord(h.direction)}</span>
      </h4>
      <span className={`rx-pill${h.proven ? " is-free" : ""}`} data-tip={h.why || ""}>
        {h.proven ? "proven on the bench" : h.verdict || "not proven"}
      </span>
      {h.direction && h.tradeable === false && (
        <span className="rx-pill is-paid" data-tip={h.tradeNote || ""}>
          watch only · reward under 1.5× risk
        </span>
      )}
      <dl>
        <div>
          <dt>Chance</dt>
          <dd data-tip={h.probabilityNote || ""}>{h.probability === null || h.probability === undefined ? "not measured" : pct(h.probability)}</dd>
        </div>
        <div>
          <dt>68% range</dt>
          <dd>{range(h.range68)}</dd>
        </div>
        <div>
          <dt>90% range</dt>
          <dd>{range(h.range90)}</dd>
        </div>
        {h.entry && (
          <div>
            <dt>Entry zone</dt>
            <dd>{range(h.entry)}</dd>
          </div>
        )}
        {fin(h.stop) && (
          <div>
            <dt>Stop · invalidation</dt>
            <dd>{px(h.stop)}</dd>
          </div>
        )}
        {(h.targets || []).length > 0 && (
          <div>
            <dt>Targets (reward : risk)</dt>
            <dd>{h.targets.map((t) => `${px(t.price)} (${fin(t.rr) ? t.rr.toFixed(1) : "—"})`).join(" · ")}</dd>
          </div>
        )}
      </dl>
      <ul className="rx-cc__why">
        {(h.reasons || []).slice(0, 4).map((r, i) => (
          <li key={i}>{r}</li>
        ))}
      </ul>
      <small className="rx-dim">Layer {h.layer}</small>
    </div>
  );
}

const sessionWord = (s) => (s === "today" ? "today" : "next session");

/** The day's likely high and low: where half, 68% and 90% of sessions stayed inside. */
function DayRange({ r }) {
  const past = (side, mark) => (mark ? `${side === "high" ? "Today's high is already above" : "Today's low is already below"} the ${mark === "p90" ? "90%" : "68%"} line: a larger move than usual.` : null);
  const notes = [r.note, r.soFar ? past("high", r.soFar.highPast) : null, r.soFar ? past("low", r.soFar.lowPast) : null].filter(Boolean);
  return (
    <div className="rx-planbox rx-cc__box is-flat">
      <h4>
        Likely high and low <span className="rx-cc__dir">· {sessionWord(r.forSession)}</span>
      </h4>
      <span className={`rx-pill${r.proven ? " is-free" : ""}`} data-tip={r.note || ""}>
        {r.proven ? "proven on the bench" : "average-range rule"}
      </span>
      <dl>
        <div>
          <dt>Measured from</dt>
          <dd>
            {px(r.from)} ({r.fromWhat})
          </dd>
        </div>
        <div>
          <dt>High: half of sessions stay under</dt>
          <dd>{px(r.high.half)}</dd>
        </div>
        <div>
          <dt>High: 68% · 90% stay under</dt>
          <dd>
            {px(r.high.p68)} · {px(r.high.p90)}
          </dd>
        </div>
        <div>
          <dt>Low: half of sessions stay above</dt>
          <dd>{px(r.low.half)}</dd>
        </div>
        <div>
          <dt>Low: 68% · 90% stay above</dt>
          <dd>
            {px(r.low.p68)} · {px(r.low.p90)}
          </dd>
        </div>
        {r.soFar && (
          <div>
            <dt>So far today</dt>
            <dd>
              high {px(r.soFar.high)} · low {px(r.soFar.low)}
            </dd>
          </div>
        )}
      </dl>
      <ul className="rx-cc__why">
        {notes.map((n, i) => (
          <li key={i}>{n}</li>
        ))}
      </ul>
      <small className="rx-dim">
        Layer {r.version} · {r.method}
      </small>
    </div>
  );
}

/** One side of the level map: the nearest zones first, each with its names and what was measured for it. */
function LevelList({ title, zones, cls, measured }) {
  return (
    <div className={`rx-planbox rx-cc__box ${cls}`}>
      <h4>{title}</h4>
      {zones.length === 0 && <p className="rx-dim">None within three average daily ranges.</p>}
      <ol className="rx-cc__lv">
        {zones.map((z) => {
          const more = z.names.length - 3;
          return (
            <li key={`${z.price}-${z.names[0]}`}>
              <div>
                <strong>{px(z.price)}</strong> <span className="rx-dim">{fin(z.awayPct) ? `${z.awayPct > 0 ? "+" : ""}${z.awayPct.toFixed(2)}% away` : ""}</span>
              </div>
              <div className="rx-cc__lvnames">
                {z.names.slice(0, 3).join(" · ")}
                {more > 0 ? ` and ${more} more` : ""}
              </div>
              {z.proven ? (
                <span className="rx-pill is-free" data-tip={`First tests of ${z.provenBy} held ${z.holdPct}% on the bench's latest sessions; its mirror price (the same distance on the other side) held ${fin(z.mirrorPct) ? `${z.mirrorPct}%` : "—"}.`}>
                  held {z.holdPct}% · by chance {fin(z.mirrorPct) ? `${z.mirrorPct}%` : "—"}
                </span>
              ) : (
                <span className="rx-pill" data-tip={measured ? "This kind of level did not hold more often than its mirror price on the bench." : "The bench has not measured levels yet."}>
                  {z.breaksMore ? "breaks more than chance" : measured ? "not proven" : "not measured yet"}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export default function CallCard({ symbol }) {
  const gate = usePartGate();
  const [st, setSt] = useState({ card: null, live: null, error: "" });
  const load = useCallback(() => {
    if (!symbol) return;
    api(`/api/admin/market/callcard/${encodeURIComponent(symbol)}`)
      .then((d) => setSt((old) => (d && d.card && d.card.symbol === symbol ? { card: d.card, live: d.live || null, error: "" } : old)))
      .catch((e) => setSt((old) => ({ ...old, error: e.message || "Could not be read." })));
  }, [symbol]);
  useEffect(() => {
    setSt({ card: null, live: null, error: "" });
    load();
    const stop = everyVisible(load, 120000, { topics: ["callcard"], gate });
    return () => stop && stop();
  }, [load, gate]);

  const card = st.card;
  const live = st.live && (st.live.rows || []).filter((r) => r.scored > 0);
  return (
    <section className="rx-card rx-span2 rx-cc" aria-labelledby="rx-cc-h">
      <header className="rx-card__head">
        <h3 id="rx-cc-h">Call card: today, next session, week, month</h3>
        <span className="rx-pill">new layer · beside the existing forecasts</span>
      </header>
      {!card && !st.error && <p className="rx-dim">Reading…</p>}
      {st.error && !card && <p className="rx-dim">{st.error}</p>}
      {card && !card.available && <p className="rx-dim">{card.reason}</p>}
      {card && card.available && (
        <>
          <div className="rx-plans rx-cc__grid">
            {card.horizons.map((h) => (
              <Horizon key={h.id} h={h} />
            ))}
          </div>
          {card.horizons.length === 1 && <p className="rx-dim">Next session, week and month appear after the bench's first run (once a day outside market hours).</p>}
          {((card.range && card.range.available) || (card.levels && card.levels.available)) && (
            <>
              <h4 className="rx-cc__sub">Levels around the price{card.levels && card.levels.available ? ` · ${sessionWord(card.levels.forSession)}` : ""}</h4>
              <div className="rx-plans rx-cc__grid">
                {card.range && card.range.available && <DayRange r={card.range} />}
                {card.levels && card.levels.available && <LevelList title="Resistance above" zones={card.levels.resistances || []} cls="is-short" measured={card.levels.measured} />}
                {card.levels && card.levels.available && <LevelList title="Support below" zones={card.levels.supports || []} cls="is-long" measured={card.levels.measured} />}
              </div>
              {card.levels && card.levels.available && <p className="rx-dim">{card.levels.note}</p>}
            </>
          )}
          <p className="rx-dim">
            {live && live.length
              ? `Live record so far: ${live.map((r) => `${r.h === 1 ? "next session" : r.h === 5 ? "week" : "month"} ${r.hitPct === null ? "—" : `${r.hitPct}%`} right on direction (${r.leaning} leaning of ${r.scored} scored), 68% range held ${r.band68Pct === null ? "—" : `${r.band68Pct}%`}`).join("; ")}.`
              : "Live record: the first card each session is kept and scored once its horizon has passed."}{" "}
            {card.note}
          </p>
        </>
      )}
    </section>
  );
}
