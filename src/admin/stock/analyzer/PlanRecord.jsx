// Trade plans, reviewed (27 Dec 2026): every graded trade plan of the day and what followed it, and the record behind
// the grades — by grade, set-up, side, time of day and the AI's word. All of it is arithmetic on 1-minute bars after
// charges (server/tradecore.js); nothing here asks an AI. It is the Debrief's answer to "did the plans pay?", in R
// (1 R = the money the plan put at risk).
import React, { useEffect, useState } from "react";
import { api, peek } from "../../api";
import { everyVisible } from "../../visible";
import { usePartGate } from "../../ux/partGate";
import { Alert, Loading } from "../../ui";
import { inr, isNum } from "./format";

const URL = "/api/admin/market/core?days=30";
const IST = { timeZone: "Asia/Kolkata" };
const istClock = (ms) => (ms ? new Date(ms).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, ...IST }).toUpperCase() : "");

/** "+1.25 R", "−0.4 R", "—" */
export const rText = (r) => (isNum(r) ? `${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r).toFixed(2).replace(/\.?0+$/, "")} R` : "—");
const rupeeText = (v) => (isNum(v) ? `${v > 0 ? "+" : v < 0 ? "−" : ""}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}` : "");
const toneOf = (r) => (!isNum(r) || r === 0 ? "flat" : r > 0 ? "up" : "down");

/** What became of a plan, in words. */
export function outcomeText(c) {
  const o = c && c.outcome;
  if (!o) return "Still open: followed to its stop, its target or the square-off.";
  if (o.how === "missed") return "The entry price never traded: no trade.";
  if (o.how === "unknown") return "Its minutes were not saved, so it could not be followed.";
  const how = o.how === "target" ? "Reached its target" : o.how === "stop" ? "Stopped out" : "Closed at the square-off";
  const money = rupeeText(o.rupees);
  return `${how}: ${rText(o.r)} after charges${money ? ` (${money})` : ""}.`;
}

/** The day in one sentence. */
export function daySentence(today = []) {
  if (!today.length) return "No trade plan was graded today.";
  const taken = today.filter((c) => c.took);
  const paper = taken.filter((c) => c.paper).length;
  const settled = today.filter((c) => c.outcome && isNum(c.outcome.r));
  const sum = settled.reduce((s, c) => s + c.outcome.r, 0);
  const parts = [`${today.length} trade plan${today.length === 1 ? "" : "s"} graded today`];
  parts.push(taken.length ? `${taken.length} taken${paper ? ` (${paper === taken.length ? "all" : paper} on paper)` : ""}` : "none taken");
  parts.push(settled.length ? `${settled.length} finished: ${rText(Math.round(sum * 100) / 100)} in all after charges, had every one been taken` : "none finished yet");
  return `${parts.join(" · ")}.`;
}

const STANDING = { proven: "Proven", losing: "Losing: off the list", "not proven": "Not proven yet" };

function Table({ title, sub, rows, first }) {
  if (!rows || !rows.length) return null;
  return (
    <div className="pr-block">
      <h4>{title}</h4>
      {sub ? <p className="pr-sub">{sub}</p> : null}
      <table className="pr-table">
        <thead>
          <tr>
            <th scope="col">{first}</th>
            <th scope="col">Plans</th>
            <th scope="col">Won</th>
            <th scope="col">Each</th>
            <th scope="col">In all</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <th scope="row">
                {r.label}
                <small className={`pr-stand is-${r.proof === "proven" ? "up" : r.proof === "losing" ? "down" : "flat"}`}>{STANDING[r.proof] || r.proof}</small>
              </th>
              <td>{r.n}</td>
              <td>{isNum(r.hitPct) ? `${Math.round(r.hitPct)}%` : "—"}</td>
              <td className={`is-${toneOf(r.avgR)}`}>{rText(r.avgR)}</td>
              <td className={`is-${toneOf(r.totalR)}`}>{rText(r.totalR)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const pctText = (v, d = 2) => (isNum(v) ? `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}%` : "—");

/**
 * 30 Dec 2026: the owner's own trades at Zerodha and what their orders gave away (server/realfeedback.js). A card of its own: real trades
 * and the plans followed on bars are never one number. @param own board().own, or null for anyone but the owner
 */
export function OwnTrades({ own }) {
  if (!own) return null;
  const { trades: t, slippage: s } = own;
  const cuts = [
    ["Grade", t.byGrade],
    ["Set-up", t.bySetup],
    ["Entered", t.byTime],
  ].filter(([, rows]) => rows.length);
  const gave = [...s.byType, ...s.bySide, ...s.byTime];
  return (
    <section className="an-card pr">
      <header className="an-card__head">
        <div>
          <h3>Your own trades, last {own.days} days</h3>
          <p>{t.all.text.charAt(0).toUpperCase() + t.all.text.slice(1)}</p>
        </div>
      </header>
      <div className="pr-grid">
        {cuts.map(([first, rows]) => (
          <table className="pr-table" key={first} aria-label={`Your own trades by ${first.toLowerCase()}`}>
            <thead>
              <tr>
                <th scope="col">{first}</th>
                <th scope="col">Trades</th>
                <th scope="col">Won</th>
                <th scope="col">Each</th>
                <th scope="col">In all</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row">
                    {r.label}
                    <small className={`pr-stand is-${r.proof === "proven" ? "up" : r.proof === "losing" ? "down" : "flat"}`}>{r.proof === "losing" ? "Losing" : STANDING[r.proof]}</small>
                  </th>
                  <td data-tip={`Over ${r.sessions} session${r.sessions === 1 ? "" : "s"}`}>{r.n}</td>
                  <td>{r.wonPct}%</td>
                  <td className={`is-${toneOf(r.avgPct)}`}>{pctText(r.avgPct)}</td>
                  <td className={`is-${toneOf(r.net)}`}>{rupeeText(r.net) || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
        {gave.length > 0 && (
          <table className="pr-table" aria-label="What your orders gave away">
            <thead>
              <tr>
                <th scope="col">Slippage</th>
                <th scope="col">Orders</th>
                <th scope="col">Each</th>
              </tr>
            </thead>
            <tbody>
              {gave.map((r) => (
                <tr key={r.id}>
                  <th scope="row">{r.label}</th>
                  <td>{r.n}</td>
                  <td>{pctText(r.avgPct, 3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="pr-rule">
        Slippage counted in the desk’s costs: {s.inUsePct}% a side, {s.text}. It is the fill against the price shown when you sent the order (a stop-loss: against its trigger); plus is worse. {own.rule}
      </p>
    </section>
  );
}

export default function PlanRecord({ onOpen = null }) {
  const gate = usePartGate(); // behind a hidden tab it stops asking
  const [s, setS] = useState(() => {
    const seen = peek(URL, 60000);
    return { loading: !seen, data: seen || null, error: "" };
  });
  useEffect(() => {
    let alive = true;
    const read = () =>
      api(URL)
        .then((d) => alive && setS({ loading: false, data: d, error: "" }))
        .catch((e) => alive && setS((p) => ({ ...p, loading: false, error: e.message })));
    read();
    const stop = everyVisible(read, 60000, { topics: ["core"], gate });
    return () => {
      alive = false;
      if (stop) stop();
    };
  }, [gate]);

  const d = s.data;
  if (s.loading && !d) return <Loading label="Reading the trade plans…" />;
  if (!d) return <Alert>{s.error || "The trade plans could not be read."}</Alert>;
  const rv = d.review || {};
  const today = d.today || [];
  const demoted = (rv.demoted || []).map((id) => (rv.bySetup || []).find((x) => x.id === id)).filter(Boolean);

  return (
    <>
      <section className="an-card pr">
        <header className="an-card__head">
          <div>
            <h3>Today’s trade plans</h3>
            <p>{daySentence(today)}</p>
          </div>
        </header>
        {today.length ? (
          <ul className="pr-list">
            {today.map((c) => (
              <li key={c.id} className={`pr-item is-${c.outcome && isNum(c.outcome.r) ? toneOf(c.outcome.r) : "flat"}`}>
                <p className="pr-item__head">
                  <span className={`pr-grade is-${c.grade}`}>{c.grade}</span>
                  {onOpen ? (
                    <button type="button" className="pr-sym" onClick={() => onOpen(c.symbol)} data-tip={`Open ${c.symbol} on the Desk`}>
                      {c.symbol}
                    </button>
                  ) : (
                    <b>{c.symbol}</b>
                  )}
                  <span>
                    {c.side === "long" ? "Buy" : "Sell"} · {c.setup} · {istClock(c.at)}
                  </span>
                </p>
                <p className="pr-item__plan">
                  Entry {inr(c.entry)}, stop {inr(c.stop)}, target {inr(c.target)}
                  {c.took ? ` · ${c.paper ? "taken on paper" : "order ticket opened"}${c.qty ? `, ${c.qty.toLocaleString("en-IN")} shares` : ""}` : " · not taken"}
                  {c.ai ? ` · the AI said ${c.ai}` : ""}
                </p>
                <p className="pr-item__end">{outcomeText(c)}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="vd-note">A plan is recorded when the Desk grades one A, B or C for a stock you have open, or for a stock you hold. Nothing was graded today.</p>
        )}
      </section>

      <section className="an-card pr">
        <header className="an-card__head">
          <div>
            <h3>What has paid, last {d.days} days</h3>
            <p>
              {rv.settled || 0} finished plan{rv.settled === 1 ? "" : "s"} of {rv.calls || 0}
              {rv.missed ? ` · ${rv.missed} never reached their entry` : ""}
              {rv.open ? ` · ${rv.open} still open` : ""}. {rv.gradesNote}
            </p>
          </div>
        </header>
        {rv.settled ? (
          <div className="pr-grid">
            <Table title="By grade" first="Grade" rows={rv.byGrade} sub="A should pay more than B, and B more than C. When it does not, trust the letter less." />
            <Table title="By set-up" first="Set-up" rows={rv.bySetup} />
            <Table title="By side" first="Side" rows={rv.bySide} />
            <Table title="By time of day" first="Entered" rows={rv.byTime} />
            <Table title="When the AI was asked" first="Its word" rows={rv.byAi} sub="What followed each answer. “Avoid” and “wait” should have done worse than “take”." />
          </div>
        ) : (
          <p className="vd-note">No plan has finished yet. The record fills by itself as graded plans reach their stop, their target or the square-off.</p>
        )}
        {demoted.length ? (
          <p className="pr-note is-down" role="status">
            Off the list until {demoted.length === 1 ? "it recovers" : "they recover"}: {demoted.map((x) => x.label).join(", ")}. {demoted.length === 1 ? "Its" : "Their"} newest plans lost money after charges, so the Desk no longer grades {demoted.length === 1 ? "it" : "them"}.
          </p>
        ) : null}
        <p className="pr-rule">{rv.rule}</p>
      </section>

      <OwnTrades own={d.own} />

      <section className="an-card pr">
        <header className="an-card__head">
          <div>
            <h3>The set-ups the Desk grades</h3>
            <p>At most six, each with a mirror for selling. One is “proven” only on its own record after charges; an unproven one can never earn an A.</p>
          </div>
        </header>
        <ul className="pr-core">
          {(d.core || []).map((c) => (
            <li key={c.id}>
              <b>{c.name}</b>
              <small className={`pr-stand is-${c.proof === "proven" ? "up" : "flat"}`}>{STANDING[c.proof] || c.proof}</small>
              <span>{c.what}</span>
              <span className="pr-why">{c.why}</span>
            </li>
          ))}
        </ul>
        {(d.dropped || []).length ? <p className="pr-rule">Left out: {d.dropped.map((x) => `${x.name} (${x.why})`).join("; ")}</p> : null}
      </section>
    </>
  );
}
