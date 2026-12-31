// Today's Stocks of the Day on /vdesk (29 Nov 2026): the best long and short picks with their plan, the 15-minute forecast and the
// desk's measured record, each opening on the Desk. Before the open, the candidates to watch. Reads only.

import React from "react";
import Trust from "../Trust";
import { num, percent, price, tone } from "./homeData";
import { istTime } from "./MarketPanels";

const rOf = (x) => <b className={tone(x)}>{`${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(2)}R`}</b>;

const LEAN = { up: "▲ up", down: "▼ down", flat: "● flat" };

function Pick({ p, live, deskOf }) {
  const last = live && num(live.last) ? live.last : p.price;
  const pct = live && num(live.changePct) ? live.changePct : p.changePct;
  const f = p.forecast && p.forecast.h15;
  return (
    <li className={`fs-pick is-${p.side}`} aria-label={`${p.symbol} ${p.side}`}>
      <div className="fs-pick__top">
        <span className="fs-pick__side">
          {p.side === "long" ? "Long" : "Short"}
          {p.watch ? " · watch" : ""}
        </span>
        {p.agree && <Trust proof={p.agree.proof} tip={p.agree.text} />}
        <a href={deskOf(p.symbol)} target="_blank" rel="noopener noreferrer">
          {p.symbol}
        </a>
        <b>{price(last)}</b>
        <em className={tone(pct)}>{percent(pct)}</em>
      </div>
      <div className="fs-pick__score" role="img" aria-label={`Strength ${p.score} of 100`}>
        <i style={{ width: `${Math.max(4, Math.min(100, p.score))}%` }} />
        <span>{p.score}</span>
      </div>
      {p.plan && (
        <dl className="fs-pick__plan">
          <div>
            <dt>Entry</dt>
            <dd>{price(p.plan.entry)}</dd>
          </div>
          <div className="is-stop">
            <dt>Stop</dt>
            <dd>{price(p.plan.stop)}</dd>
          </div>
          <div className="is-target">
            <dt>Target</dt>
            <dd>{price(p.plan.target)}</dd>
          </div>
          <div>
            <dt>15 min</dt>
            <dd>{f ? `${LEAN[f.lean] || f.lean}` : "—"}</dd>
          </div>
        </dl>
      )}
    </li>
  );
}

export default function PicksPanel({ picks, error, live = {}, deskOf, allHref }) {
  return (
    <section className="fs-box fs-picks" aria-labelledby="fs-picks-h">
      <header className="fs-box__head">
        <h2 id="fs-picks-h">Stocks of the Day</h2>
        {picks && <span className="fs-pill">{picks.phase}</span>}
        <a href={allHref} target="_blank" rel="noopener noreferrer">
          All picks &amp; record
        </a>
      </header>
      {!picks ? (
        <p className="fs-dim">{error ? `The list could not be read: ${error}` : "Reading the list…"}</p>
      ) : picks.picks.length ? (
        <>
          <ul className="fs-picks__list">
            {picks.picks.map((p) => (
              <Pick key={`${p.symbol}-${p.side}`} p={p} live={live[p.symbol]} deskOf={deskOf} />
            ))}
          </ul>
          <p className="fs-note">
            {picks.asOf ? `Listed ${istTime(picks.asOf)} IST from the NIFTY 500. ` : ""}
            Strength is the desk’s rule score.
            {(picks.split || []).length > 0 ? ` Left out, because the desk’s lists disagree on the side: ${picks.split.join(", ")}.` : ""}
          </p>
        </>
      ) : picks.candidates.length ? (
        <>
          <p className="fs-dim">
            {picks.phaseId === "open"
              ? picks.connected
                ? "No stock qualifies yet. The stocks to watch meanwhile:"
                : "Zerodha is not connected, so no list can be made now. The stocks to watch:"
              : "Before the open: the stocks to watch. No call is made before 9:30."}
          </p>
          <ul className="fs-picks__watch">
            {picks.candidates.map((c) => (
              <li key={c.symbol}>
                <a href={deskOf(c.symbol)} target="_blank" rel="noopener noreferrer">
                  {c.symbol}
                </a>
                <span>{c.why || (num(c.atrPct) ? `moves ${c.atrPct.toFixed(1)}% on a usual day` : "")}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="fs-dim">{picks.connected ? "No stock qualifies yet. The list is read from 9:20 and refreshed every three minutes." : "Stocks of the Day needs the Zerodha connection: log in with the Zerodha bar at the top of this page."}</p>
      )}
      {picks && (
        <p className="fs-picks__rec">
          {picks.record ? (
            <>
              Last 20 sessions: <b>{picks.record.n}</b> calls checked, <b>{Math.round(picks.record.winPct)}%</b> made money after costs, average {rOf(picks.record.avgR)}
              {picks.sides.map((s) => (
                <React.Fragment key={s.name}>
                  {" · "}
                  {s.name} {rOf(s.avgR)} over {s.n}
                </React.Fragment>
              ))}
            </>
          ) : (
            "No call has been checked yet: the record grows with each session."
          )}
          <span> A ranking of evidence, not advice.</span>
        </p>
      )}
    </section>
  );
}
