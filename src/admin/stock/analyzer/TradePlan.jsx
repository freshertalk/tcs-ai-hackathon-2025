// The trade plan (27 Dec 2026): the trading core's card for the stock on the Desk — one grade (A, B, C or no trade), the
// plan sized for your risk budget, the risk gate's answer and ONE main button. The grade, the plan and the gate are worked
// out on the server (server/tradecore.js); this draws them. The button only opens the order ticket ready-filled (or, with
// Trading OFF or no Zerodha account here, takes the call on paper): nothing is ever sent without your own press there.

import React, { useCallback, useEffect, useState } from "react";
import { api, peek } from "../../api";
import { everyVisible } from "../../visible";
import { snack } from "../../ux/snack";
import { useTrade } from "../trade/TradeContext";
import { inr, isNum } from "./format";
import { PlanTracker } from "../../motion/Rail";
import "./intraday-now.css";

const enc = encodeURIComponent;
const FIRST = 4; // checks shown before "more"
const MARK = { true: "✓", false: "✕", null: "!" };
const WORD = { true: "In favour", false: "Against", null: "Partly" };
const GRADE_WORD = { A: "Grade A", B: "Grade B", C: "Grade C", none: "No trade" };

const rupees = (x) => (isNum(x) ? `₹${Math.round(x).toLocaleString("en-IN")}` : "—");
const short = (x) => (!isNum(x) ? "—" : x >= 1e7 ? `₹${(x / 1e7).toFixed(2)} Cr` : x >= 1e5 ? `₹${(x / 1e5).toFixed(2)} L` : rupees(x));
/** "2 h 05 min" / "45 min" */
export const span = (mins) => (!isNum(mins) || mins < 0 ? "" : mins >= 60 ? `${Math.floor(mins / 60)} h ${String(Math.round(mins % 60)).padStart(2, "0")} min` : `${Math.round(mins)} min`);
const istClock = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).toUpperCase() : "");
const rLine = (x) => (x && x.n ? `${x.n} settled call${x.n === 1 ? "" : "s"}, ${x.avgR > 0 ? "+" : ""}${x.avgR}R each after costs` : "");

/** The card for one stock, kept fresh: every 6 seconds while the market is open, every minute otherwise, and on a change. */
export function useTradePlan(symbol, marketOpen = true) {
  const url = symbol ? `/api/admin/market/core/${enc(symbol)}` : "";
  const [state, setState] = useState(() => ({ loading: true, data: url ? peek(url, 15000) : null, error: "" }));
  useEffect(() => {
    if (!url) return undefined;
    let alive = true;
    setState({ loading: true, data: peek(url, 15000), error: "" });
    const read = () =>
      api(url)
        .then((d) => alive && setState({ loading: false, data: d, error: "" }))
        .catch((err) => alive && setState((s) => ({ loading: false, data: s.data, error: err.message || "The trade plan could not be read." })));
    read();
    const stop = everyVisible(read, marketOpen ? 6000 : 60000, { topics: ["core"] });
    return () => {
      alive = false;
      stop();
    };
  }, [url, marketOpen]);
  return state;
}

/** True when the card carries a grade or a reason worth the row (the market is open and the live call is in). */
export const planShown = (d) => Boolean(d && d.available);

function Num({ k, v, sub, tone }) {
  return (
    <div className="tp__num">
      <dt>{k}</dt>
      <dd className={tone ? `is-${tone}` : undefined}>
        {v}
        {sub ? <small>{sub}</small> : null}
      </dd>
    </div>
  );
}

/** The plan's odds in words: which comes first with no edge, and what this set-up did in the replayed year. */
export function oddsText(o) {
  if (!o || !isNum(o.target)) return "";
  const own = o.setup ? ` This set-up reached its targets ${o.setup.hitPct} times in 100 over ${o.setup.n.toLocaleString("en-IN")} replayed trades, against ${o.setup.usualPct} by chance.` : "";
  const pays = !isNum(o.need) ? "" : o.need > 100 - (o.neither || 0) ? " After costs it cannot pay at these odds." : o.need > o.target ? ` To pay for its costs the target must come first about ${o.need} times.` : "";
  return `Of 100 such trades about ${o.target} reach the target first, ${o.stop} the stop, and ${o.neither} neither by the square-off.${pays}${own}${isNum(o.costRs) && o.costRs > 0 ? ` Without an edge it costs about ${rupees(o.costRs)} each time.` : ""}`;
}

/**
 * @param state  useTradePlan's value (so the Desk reads it once)
 * @param extra  further checks from the Desk ([{ id, text }], shown as "look twice"): the forecast read against the plan
 */
export default function TradePlan({ symbol, state, extra = [] }) {
  const trade = useTrade();
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [took, setTook] = useState(null); // { id, text }: the call taken on paper. A new call on the same stock is not taken yet
  const [paperErr, setPaperErr] = useState("");
  const [asking, setAsking] = useState(false);
  const [aiErr, setAiErr] = useState("");
  const d = state && state.data;
  useEffect(() => {
    setAll(false);
    setTook(null);
    setPaperErr("");
    setAsking(false);
    setAiErr("");
  }, [symbol]);
  // a press: the AI's take / wait / avoid on the plan as it stands (the card is read again when the answer is in)
  const askAi = useCallback(() => {
    if (asking) return;
    setAsking(true);
    setAiErr("");
    api(`/api/admin/market/core/${enc(symbol)}/ai`, { method: "POST" })
      .catch((err) => setAiErr(err.message || "The AI could not be asked."))
      .then(() => setAsking(false));
  }, [asking, symbol]);

  // true when the server has written it down. Paper says "taken" only then (28 Dec 2026): a failed save followed nothing
  const mark = useCallback(
    (paper) => {
      if (!d || !d.callId) return Promise.resolve(false);
      return api(`/api/admin/market/core/calls/${enc(d.callId)}/opened`, { method: "POST", body: { paper, qty: d.size ? d.size.qty : null } }).then(
        () => true,
        () => false
      );
    },
    [d],
  );

  if (!planShown(d)) return null;
  const grade = d.grade || "none";
  const plan = d.plan;
  const size = d.size;
  const long = plan ? plan.side === "long" : d.side === "long";
  const live = Boolean(trade && trade.enabled && trade.connected);
  const checks = [...(d.checks || []), ...extra.map((c) => ({ id: `x-${c.id}`, ok: null, text: c.text }))];
  const ordered = [...checks.filter((c) => c.ok === false), ...checks.filter((c) => c.ok === null), ...checks.filter((c) => c.ok === true)];
  const shown = all ? ordered : ordered.slice(0, FIRST);
  const more = ordered.length - shown.length;
  const gateNotes = d.gate ? (d.gate.reasons || []).filter((r) => r.level !== "ok") : [];
  const canAct = grade !== "none" && d.ticket;
  // 30 Dec 2026: nothing proven behind it → paper is the main button and the real order the quiet one. 31 Dec 2026: the main
  // button is really filled now (its class had no style, so both looked alike), and the card is amber, not green or red, while watching
  const watch = d.action === "watch";
  const taken = took && took.id === d.callId ? took.text : "";

  const review = () => {
    trade.openTicket(d.ticket);
    mark(false);
  };
  const paper = () => {
    if (busy) return;
    setBusy(true);
    setPaperErr("");
    mark(true).then((ok) => {
      setBusy(false);
      if (!ok) {
        setPaperErr("Not taken: the paper trade could not be saved, so nothing is being followed. Try again.");
        return;
      }
      setTook({ id: d.callId, text: `Taken on paper: ${d.ticket.side === "BUY" ? "buy" : "sell"} ${size.qty} at ${inr(plan.entry)}, stop ${inr(plan.stop)}. It is followed to its stop, its target or the square-off.` });
      snack(`${symbol}: taken on paper with its stop at ${inr(plan.stop)}. No order was sent.`, { title: "Paper trade" });
    });
  };

  return (
    <section className={`tp tp--${grade}${plan ? ` tp--${long ? "long" : "short"}` : ""}${watch && grade !== "none" ? " tp--watch" : ""}`} aria-label="Trade plan">
      <div className="tp__head">
        <span className="tp__grade" aria-hidden="true">
          {grade === "none" ? "–" : grade}
        </span>
        <div className="tp__title">
          <strong>
            Trade plan<span className="adm-sr">: {GRADE_WORD[grade]}</span>
          </strong>
          <span className="tp__headline">{d.headline}</span>
        </div>
        {canAct && (
          <div className="tp__act">
            {live && watch && (
              <button type="button" className="adm-btn adm-btn--ghost tp__go" onClick={review} data-tip="Nothing proven is behind this plan yet. This opens the order ticket ready-filled; nothing is sent until you confirm it there.">
                Review order
              </button>
            )}
            {live && !watch ? (
              <button type="button" className={`adm-btn adm-btn--solid tp__go tp__go--${long ? "buy" : "sell"}`} onClick={review} data-tip="Opens the order ticket ready-filled with this plan. Nothing is sent until you confirm it there.">
                Review {long ? "buy" : "sell"} order
              </button>
            ) : (
              <button type="button" className="adm-btn adm-btn--solid tp__go" onClick={paper} disabled={busy || Boolean(taken)} data-tip={trade && !trade.enabled ? "Trading is switched OFF, so this takes the call on paper: no order is sent. It is followed to its stop, target or the square-off." : "No order is sent: the call is taken on paper and followed to its stop, target or the square-off."}>
                {taken ? "Taken on paper" : "Take on paper"}
              </button>
            )}
          </div>
        )}
      </div>

      {plan && (
        <dl className="tp__nums">
          <Num k={watch ? (long ? "Long at" : "Short at") : long ? "Buy at" : "Sell at"} v={inr(plan.entry)} sub={d.setup ? d.setup.name : d.losing && d.losing.id !== "level" ? d.losing.name : "Level break"} />
          <Num k="Stop" v={inr(plan.stop)} sub={`${plan.riskPct}% away`} tone="down" />
          <Num k="Target" v={inr(plan.target)} sub={size && isNum(size.rrAfterCosts) ? `${size.rrAfterCosts}× the risk after charges` : `${plan.rr}× the risk`} tone="up" />
          {size ? (
            <>
              <Num k="Size" v={`${size.qty.toLocaleString("en-IN")} shares`} sub={short(size.value)} />
              <Num k="Risk" v={rupees(size.riskRs)} sub={`${size.riskPct}% of ${short(size.capital)}${size.capitalFrom === "account" ? " (your funds)" : ""}`} />
              <Num k="At the target" v={rupees(size.atTarget)} sub={`after ${rupees(size.charges)} charges`} />
              {d.margin ? (
                <Num
                  k="Margin"
                  v={rupees(d.margin.required)}
                  sub={d.margin.available === null ? "by Zerodha’s calculator" : d.margin.enough ? `of ${short(d.margin.available)} available` : `only ${short(d.margin.available)} available`}
                  tone={d.margin.enough === false ? "down" : undefined}
                />
              ) : null}
            </>
          ) : null}
          {/* a short-lived set-up is measured over a fixed time: the plan says so, and its record closes it then */}
          {d.plan && isNum(d.plan.holdMin) ? <Num k="Time limit" v={`${d.plan.holdMin} min`} sub="out by then if neither the stop nor the target came" /> : null}
          {d.clock && isNum(d.clock.minsToSquareOff) ? <Num k="Square-off" v={d.clock.squareOffClock} sub={`${span(d.clock.minsToSquareOff)} left`} /> : null}
        </dl>
      )}
      {/* 27 Dec 2026: stop – entry – target with the live price on it (it reads the tick itself, so only it moves) */}
      {plan && <PlanTracker symbol={symbol} plan={plan} last={d.last} />}

      {plan && d.odds && (
        <p className="tp__note">
          <strong>Realistic odds.</strong> {oddsText(d.odds)}
        </p>
      )}

      {state.error && (
        <p className="tp__note is-warn" role="status">
          This plan may be out of date: the last read failed. {state.error}
        </p>
      )}
      {paperErr && (
        <p className="tp__note is-block" role="alert">
          {paperErr}
        </p>
      )}
      {taken && (
        <p className="tp__note is-good" role="status">
          {taken}
        </p>
      )}
      {gateNotes.map((r) => (
        <p key={r.text} className={`tp__note is-${r.level}`}>
          {r.text}
        </p>
      ))}
      {d.ai ? (
        <p className={`tp__note is-ai is-${d.ai.action}`}>
          <strong>AI: {d.ai.action}.</strong> {d.ai.why}{" "}
          <small className="tp__by">
            {d.ai.model}
            {d.ai.at ? `, ${istClock(d.ai.at)}` : ""}. It can only lower the grade.
          </small>
        </p>
      ) : asking || (d.aiState && d.aiState.busy) ? (
        <p className="tp__note is-ai" role="status">
          The AI is weighing this plan. The grade above is the engines' own and stands until it answers.
        </p>
      ) : canAct && d.aiState && d.aiState.ready ? (
        <p className="tp__ask">
          <button type="button" className="bya__more" onClick={askAi} data-tip="Asks the AI to take, wait or avoid this plan as it stands. It reads the plan and its checks, not your account, and it cannot place an order.">
            Ask the AI about this plan
          </button>
          {aiErr ? <span className="tp__askerr"> {aiErr}</span> : null}
        </p>
      ) : null}

      {ordered.length > 0 && (
        <ul className="tp__checks">
          {shown.map((c) => (
            <li key={c.id} className={`tp__check is-${c.ok === true ? "good" : c.ok === false ? "bad" : "warn"}`}>
              <span className="tp__mark" aria-hidden="true">
                {MARK[String(c.ok)]}
              </span>
              <span>
                <span className="adm-sr">{WORD[String(c.ok)]}: </span>
                {c.text}
              </span>
            </li>
          ))}
        </ul>
      )}
      {(more > 0 || all) && ordered.length > FIRST && (
        <button type="button" className="bya__more" aria-expanded={all} onClick={() => setAll((x) => !x)}>
          {all ? "Show fewer" : `${more} more check${more === 1 ? "" : "s"}`}
        </button>
      )}
      {(d.caps || []).map((c) => (
        <p key={c} className="tp__cap">
          {c}
        </p>
      ))}

      <small className="tp__foot">
        {d.record && d.record.setup ? `${d.setup ? d.setup.name : d.losing && d.losing.id !== "level" ? d.losing.name : "Level breaks"}: ${rLine(d.record.setup)}. ` : grade !== "none" ? "No settled calls of this kind yet: its record builds as the desk runs. " : ""}
        {d.stand && watch ? "" : d.setup && d.setup.proof !== "proven" ? "Not proven on your server yet. " : ""}
        A reading, not a promise and not advice.
        {d.record && d.record.own ? ` ${d.record.own}` : ""}
      </small>
    </section>
  );
}
