// The call card (4 Dec 2026): for the stock open in Stock research, one box per horizon (rest of today, next session, next
// week, next month) with direction, the 68% and 90% price ranges, the chance of the stated direction, entry zone, stop and
// invalidation, targets with reward-to-risk, and the reasons. Each box says whether the bench has PROVEN that layer on
// held-out sessions; unproven layers show no made-up probability. Read from /api/admin/market/callcard/:symbol. No AI, no order.
//
// Levels (4 Dec 2026): under the horizons, the day's likely high and low (three lines each: half, 68% and 90% of sessions) and
// the nearest resistances and supports. A level shows a hold rate only where the bench found that kind of level holding more
// often than its mirror price; every other level is drawn and marked "not proven".
//
// Trend (4 Dec 2026): between the horizons and the levels, the trend as it stands (a plain rule of five trend readings and
// how long it has stood), the trend layer's outlook a month and two months ahead (marked proven only where the bench says
// so), and the early warning: the chance that the stock's behaviour changed in the last two weeks, and the market's state.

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
      <small className="rx-dim">
        Layer {h.layer}
        {h.learnedFrom ? ` · learned from ${h.learnedFrom}` : ""}
      </small>
    </div>
  );
}

const sessionWord = (s) => (s === "today" ? "today" : "next session");
const stateWord = (s) => (s === "up" ? "Up" : s === "down" ? "Down" : "Sideways");
const sessions = (n) => `${n} session${n === 1 ? "" : "s"}`;
const boxOf = (d) => (d === "up" ? "is-long" : d === "down" ? "is-short" : "is-flat");
const when = (iso) => (iso ? new Date(`${iso}T12:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "");

/** The trend as it stands: a plain rule (five well-known trend readings), and how long it has stood. */
function TrendNow({ t }) {
  return (
    <div className={`rx-planbox rx-cc__box ${boxOf(t.state)}`}>
      <h4>
        The trend as it stands <span className="rx-cc__dir">· {stateWord(t.state)}</span>
      </h4>
      <span className="rx-pill" data-tip="Up or down needs four of the five readings to agree; otherwise it is sideways.">
        {t.agree} of {t.of} readings agree
      </span>
      <dl>
        <div>
          <dt>Standing for</dt>
          <dd>{sessions(t.age)}</dd>
        </div>
        {(t.votes || []).map((v) => (
          <div key={v.id}>
            <dt>{v.name}</dt>
            <dd>{v.dir}</dd>
          </div>
        ))}
      </dl>
      <ul className="rx-cc__why">
        <li>A plain rule, not a forecast: it says what the price has done.</li>
      </ul>
    </div>
  );
}

/** The trend layer's outlook for one horizon (a month, two months). */
function TrendAhead({ a }) {
  const moved = (a.pushes || []).map((p) => `${p.name} (${p.push > 0 ? "up" : "down"})`);
  return (
    <div className={`rx-planbox rx-cc__box ${boxOf(a.direction)}`}>
      <h4>
        {a.name} <span className="rx-cc__dir">· {dirWord(a.direction)}</span>
      </h4>
      <span className={`rx-pill${a.proven ? " is-free" : ""}`} data-tip={a.why || ""}>
        {a.proven ? "proven on the bench" : a.verdict || "not proven"}
      </span>
      <dl>
        <div>
          <dt>Chance of a rise</dt>
          <dd>{pct(a.pUp)}</dd>
        </div>
        <div>
          <dt>68% range</dt>
          <dd>{range(a.range68)}</dd>
        </div>
        <div>
          <dt>90% range</dt>
          <dd>{range(a.range90)}</dd>
        </div>
      </dl>
      <ul className="rx-cc__why">
        {!a.proven && <li>Not proven yet: the chance is the layer's own estimate, not a measured record.</li>}
        {moved.length > 0 && <li>What moved it most: {moved.join(", ")}.</li>}
      </ul>
    </div>
  );
}

/** The early warning: has the stock's behaviour changed lately, and is the market calm or turbulent. */
function TrendWarning({ t }) {
  const c = t.change || { level: "none", pct: 0, sessions: 0 };
  const w = t.warning;
  return (
    <div className="rx-planbox rx-cc__box is-flat">
      <h4>
        Early warning <span className="rx-cc__dir">· {c.level === "likely" ? "Likely change" : c.level === "possible" ? "Possible change" : "No sign of a change"}</span>
      </h4>
      <span className={`rx-pill${c.level === "none" ? "" : " is-paid"}`} data-tip="The chance that the stock's daily moves stopped looking like the stretch before, within the last 10 sessions (Bayesian change-point detection).">
        {c.pct}% chance of a change in the last two weeks
      </span>
      <dl>
        <div>
          <dt>The present stretch began</dt>
          <dd>about {sessions(c.sessions)} ago</dd>
        </div>
        {t.market && (
          <div>
            <dt>The market's state</dt>
            <dd>
              {t.market.state === "turbulent" ? "Turbulent" : "Calm"} ({t.market.turbulentPct}% turbulent)
            </dd>
          </div>
        )}
      </dl>
      <ul className="rx-cc__why">
        <li>
          {w && w.matters
            ? `On the bench, the trend's month call was right ${w.onHitPct}% of the time with the warning on and ${w.offHitPct}% with it off.`
            : "On the bench, the warning has not yet been shown to change how often the trend holds. Read it as a caution only."}
        </li>
      </ul>
    </div>
  );
}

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

/** How far the price can go by the close on all but the rarest days. No direction in it. */
function Wall({ w }) {
  const h = w.held;
  return (
    <div className="rx-planbox rx-cc__box is-flat">
      <h4>
        99% range <span className="rx-cc__dir">· {w.forSession === "today" ? "from now to the close" : "the next session"}</span>
      </h4>
      <span className="rx-pill" data-tip="How far the price can go, not which way it will go.">
        no direction
      </span>
      <dl>
        <div>
          <dt>Highest</dt>
          <dd>{px(w.high)}</dd>
        </div>
        <div>
          <dt>Lowest</dt>
          <dd>{px(w.low)}</dd>
        </div>
        <div>
          <dt>From {px(w.from)}, either way</dt>
          <dd>{w.pct}%</dd>
        </div>
        {w.expiry > 1 && (
          <div>
            <dt>Monthly expiry today</dt>
            <dd>widened ×{w.expiry}</dd>
          </div>
        )}
        <div>
          <dt>Largest usual loss on ₹1 lakh</dt>
          <dd>₹{Math.round(w.pct * 1000).toLocaleString("en-IN")}</dd>
        </div>
      </dl>
      <ul className="rx-cc__why">
        <li>
          {h
            ? `On this server's own prices it held ${h.pct}% of the time over ${h.days} sessions (${h.latelyPct}% in the last ${h.lately}). On the worst day only ${h.worstPct}% of stocks stayed inside: in a panic they all break out together.`
            : "Tested on 2026 prices it held 99.3% of the time. This server's own check comes with tonight's bench. In a panic many stocks break out together."}
        </li>
        {w.wild > 1.15 && <li>The whole market was wilder than usual yesterday, so the range is wider.</li>}
        <li>A stop still belongs in every trade: this is where the price rarely goes, not where you should wait for it.</li>
      </ul>
      <small className="rx-dim">Layer {w.version}</small>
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
                <strong>{px(z.price)}</strong> <span className="rx-dim">{fin(z.awayPct) ? `${z.awayPct > 0 ? "+" : ""}${z.awayPct.toFixed(2)}% away` : ""}
                {fin(z.touchPct) ? ` · ${z.touchPct}% chance of a touch by the close` : ""}</span>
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
  const liveTrend = st.live && (st.live.trend || []).filter((r) => r.scored > 0);
  const tr = card && card.trend;
  const seen = tr && tr.available && tr.measured && tr.measured.sessions ? ` Measured on ${tr.measured.sessions} sessions the layer was never fitted on (${when(tr.measured.from)} – ${when(tr.measured.to)}, ${tr.measured.stocks} stocks).` : "";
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
          {tr && (
            <>
              <h4 className="rx-cc__sub">Trend ahead{tr.available ? " · a month and two months" : ""}</h4>
              {tr.available ? (
                <>
                  <div className="rx-plans rx-cc__grid">
                    <TrendNow t={tr} />
                    {(tr.ahead || []).map((a) => (
                      <TrendAhead key={a.id} a={a} />
                    ))}
                    <TrendWarning t={tr} />
                  </div>
                  <p className="rx-dim">
                    {tr.note}
                    {seen}
                  </p>
                </>
              ) : (
                <p className="rx-dim">{tr.reason}</p>
              )}
            </>
          )}
          {((card.range && card.range.available) || (card.wall && card.wall.available) || (card.levels && card.levels.available)) && (
            <>
              <h4 className="rx-cc__sub">Levels around the price{card.levels && card.levels.available ? ` · ${sessionWord(card.levels.forSession)}` : ""}</h4>
              <div className="rx-plans rx-cc__grid">
                {card.range && card.range.available && <DayRange r={card.range} />}
                {card.wall && card.wall.available && <Wall w={card.wall} />}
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
            {liveTrend && liveTrend.length ? `Trend outlook so far: ${liveTrend.map((r) => `${r.h === 21 ? "a month" : "two months"} ${r.hitPct === null ? "—" : `${r.hitPct}%`} right on direction (${r.leaning} leaning of ${r.scored} scored)`).join("; ")}. ` : ""}
            {card.note}
          </p>
        </>
      )}
    </section>
  );
}
