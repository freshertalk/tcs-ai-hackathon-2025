// One clear picture of the stock on the Desk (29 Dec 2026, the owner: "if I open any stock in the Desk, I should get a clear picture").
// A sentence that says what to do now, which way each reading points, and the buy and the sell side by side: where in, where out if
// wrong, two targets and how often each comes before the stop. All of it is worked out on the server (server/market/picture.js) from
// what the Desk already holds; this draws it. No request of its own, no AI, no order.
import React from "react";
import { inr, isNum, pct } from "./format";
import { sideWord } from "./reading";
import { PHONE, useMedia } from "../terminal/useMedia";

const STATE = { "in play": "In play now", watch: "Triggered: watch only", waits: "Waiting", past: "Price ran past it" };
const DIR = { 1: ["▲", "up"], "-1": ["▼", "down"], 0: ["◆", "flat"] };

/** @param line  the side that is not in play, on a phone: one line that opens (30 Dec 2026) */
function Plan({ p, act = true, line = false }) {
  const long = p.side === "long";
  const [a, b] = p.targets;
  const row = (k, v, note, t) => (
    <div className="pc__row">
      <dt>{k}</dt>
      <dd>
        <b className={t ? `is-${t}` : undefined}>{v}</b>
        {note ? <small>{note}</small> : null}
      </dd>
    </div>
  );
  const odds = (t) => (isNum(t.first) ? `${t.first} in 100 before the stop` : "");
  const name = `${long ? "▲" : "▼"} ${sideWord(p.side, act)}`;
  // 31 Dec 2026: the side in play is green or red only with a proven record; while it is watch only it is amber
  const box = { className: `pc__side pc__side--${long ? "buy" : "sell"}${p.state === "in play" ? (act ? " is-on" : " is-watch") : ""}`, "aria-label": long ? "The buy" : "The sell" };
  const rows = (
      <dl>
        {row("In", inr(p.entry), p.state === "past" ? "passed, and the call does not agree: do not chase" : `${p.how}${isNum(p.chance) ? `, reached ${p.chance} in 100 from here` : ""}`)}
        {row("Stop", inr(p.stop), `${p.riskPct}% away`, "down")}
        {row("Target 1", inr(a.price), odds(a), "up")}
        {row("Target 2", inr(b.price), odds(b), "up")}
      </dl>
  );
  if (line)
    return (
      <details {...box}>
        <summary>
          <b>{name}</b> {p.state === "past" ? "ran past" : "waits at"} <b>{inr(p.entry)}</b>, stop {inr(p.stop)}
        </summary>
        {rows}
      </details>
    );
  return (
    <section {...box}>
      <h4>
        {name} <span>{STATE[p.state === "in play" && !act ? "watch" : p.state] || ""}</span>
      </h4>
      {rows}
    </section>
  );
}

/** @param planned  the side whose entry, stop and target the trade plan under this already has ("long" | "short"): not written twice */
export default function Picture({ picture: p, onVerdict, planned = "" }) {
  const phone = useMedia(PHONE);
  const sides = [p.buy, p.sell].filter(Boolean);
  // the side in play is read first
  if (sides.length === 2 && sides[1].state === "in play") sides.reverse();
  return (
    <section className="pc" aria-label="One clear picture">
      <p className="pc__say">{p.say}</p>
      {sides.length > 0 && p.trust && (
        <p className={`pc__trust${p.trust.net > 0 ? "" : " is-cost"}`} data-tip="The live call replayed on NIFTY 100 stocks, in at the next 5-minute bar, aimed at target 1, after charges and slippage. Counted again every evening. docs/architecture/48.">
          <b>{p.trust.net > 0 ? `Such calls made ${pct(p.trust.net)} each after charges` : `Such calls lost ${Math.abs(p.trust.net).toFixed(2)}% each after charges`}</b>: target 1 first {p.trust.hit1} times in 100, {p.trust.chance1} by chance ({p.trust.calls.toLocaleString("en-IN")} calls, {p.trust.sessions} sessions).
          {p.trust.act === false ? (p.trust.proof === "losing" ? " Watch only, or take it on paper." : " Not proven: watch, or take it on paper.") : p.trust.net > 0 ? "" : " Act only with a reason of your own."}
        </p>
      )}
      <ul className="pc__signs" aria-label="Which way each reading points">
        {p.signs.map((s) => (
          <li key={s.name} className={s.dir === null ? undefined : `is-${DIR[s.dir][1]}`}>
            {s.dir === null ? null : <span aria-hidden="true">{DIR[s.dir][0]} </span>}
            <b>{s.name}</b> {s.text}
          </li>
        ))}
      </ul>
      {sides.length > 0 && (
        <div className="pc__sides">
          {sides.map((x) =>
            x.side === planned ? (
              <p key={x.side} className="pc__planned">
                <b>
                  {x.side === "long" ? "▲" : "▼"} {sideWord(x.side, !p.trust || p.trust.act !== false)}
                </b>
                : the entry, the stop and the target are in the trade plan below.
                {x.targets[1] ? ` A further target: ${inr(x.targets[1].price)}${isNum(x.targets[1].first) ? `, ${x.targets[1].first} in 100 before the stop` : ""}.` : ""}
              </p>
            ) : (
            <Plan key={x.side} p={x} act={!p.trust || p.trust.act !== false} line={phone && x.state !== "in play" && sides[0].state === "in play"} />
            )
          )}
        </div>
      )}
      <p className="pc__foot">
        {p.likely ? (
          <span data-tip="From this stock's usual movement at this time of day and how lively today is. Checked against 60 sessions of 100 stocks.">
            Today’s likely low and high: <b>{inr(p.likely.low)}</b> to <b>{inr(p.likely.high)}</b>. Each end is passed about once in 10 days.
          </span>
        ) : null}
        <button type="button" className="dg-link" onClick={onVerdict} data-tip="Open the desk verdict: why, the order book, the movement and every level.">
          Full verdict
        </button>
      </p>
    </section>
  );
}
