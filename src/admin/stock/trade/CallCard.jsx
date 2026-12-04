// The call card (4 Dec 2026): for the stock open in Stock research, one box per horizon (rest of today, next session, next
// week, next month) with direction, the 68% and 90% price ranges, the chance of the stated direction, entry zone, stop and
// invalidation, targets with reward-to-risk, and the reasons. Each box says whether the bench has PROVEN that layer on
// held-out sessions; unproven layers show no made-up probability. Read from /api/admin/market/callcard/:symbol. No AI, no order.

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
