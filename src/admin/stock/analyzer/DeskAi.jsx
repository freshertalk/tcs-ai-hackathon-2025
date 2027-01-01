// Desk AI (1 Jan 2027, the owner: "ek button do … jab button se main ON karun … AI live for that particular stock"): one ON/OFF button for
// the stock on screen. OFF, the Desk works as it always has, on its own engines, and nothing is asked of an AI company. ON, the AI
// Engine's default model reads everything the desk holds on this stock (server/ai/deskai.js) and gives its forecast, levels, one plan,
// the hazards, and what to do about an open position. It never sends an order: each step it advises opens the usual box, and nothing
// goes to Zerodha until it is confirmed there. Every "up" or "down" is scored against the price ten minutes later, and the record shown.

import React, { useState } from "react";
import { api } from "../../api";
import { adminPath } from "../../paths";
import InfoButton from "../../controls/InfoButton";
import { LIMITS_HREF } from "../../controls/useControls";
import ModifyDialog from "../trade/ModifyDialog";
import { protection } from "../trade/positionMath";
import { useTrade } from "../trade/TradeContext";
import { snack } from "../../ux/snack";
import { inr, isNum, num } from "./format";
import { REASON_LABEL } from "./deskAiTriggers";

const BIAS = { up: "▲ UP", down: "▼ DOWN", unclear: "◆ UNCLEAR" };
const AGREES = { yes: "agrees with the live call", partly: "partly agrees with the live call", no: "disagrees with the live call" };
const ACTION = { hold: "HOLD", tighten: "TIGHTEN THE STOP", "book-part": "BOOK A PART", "exit-now": "EXIT NOW" };
const WAY = { up: "▲", down: "▼", sideways: "◆" };
const SIDE = { long: "Long idea", short: "Short idea", wait: "Wait" };

const ago = (ms) => {
  if (ms === null) return "";
  const s = Math.round(ms / 1000);
  if (s < 90) return `${s} s ago`;
  const m = Math.round(s / 60);
  return m < 90 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
};

function Outcome({ o }) {
  if (!o) return null;
  if (o.status === "unscored") return <span className="cp__score">not scored: {o.note}</span>;
  return (
    <span className={`cp__score is-${o.status}`}>
      {o.status} · {o.movePct > 0 ? "+" : ""}
      {num(o.movePct)}% by {o.at}
    </span>
  );
}

/** What the AI says of the open position, and the box for it. */
function Position({ d, pos, last }) {
  const trade = useTrade();
  const [change, setChange] = useState(null); // the resting stop order to move, with the price it is given
  const [busy, setBusy] = useState(false);
  if (!d || !pos) return null;
  const can = Boolean(trade && trade.enabled && trade.connected);
  const size = Math.abs(pos.quantity);
  const long = pos.quantity > 0;
  const tip = can ? "Opens the usual box. Nothing is sent until you confirm there." : "Turn trading on to act from here.";
  // a stop that rests is moved; with none, a stop order is opened as a ticket
  const tighten = async () => {
    setBusy(true);
    try {
      const { orders } = await api("/api/admin/trading/orders");
      const g = protection(pos, orders || null);
      const looser = g.stop && (long ? d.stop <= g.stop.price : d.stop >= g.stop.price);
      if (g.state === "unknown") snack("Today's orders could not be read, so the stop was not opened. Try again.", { title: "Desk AI" });
      else if (looser) snack(`Your stop at ${inr(g.stop.price)} is already as close or closer, so it was left as it is.`, { title: "Desk AI" });
      else if (g.stop) setChange({ order: orders.find((o) => o.id === g.stop.id), at: d.stop });
      else trade.openTicket({ symbol: pos.symbol, exchange: pos.exchange, side: long ? "SELL" : "BUY", product: pos.product, type: "SL-M", closes: true, quantity: size, trigger: d.stop || "", ltp: last, note: `Stop-loss for your ${long ? "long" : "short"} of ${size} ${pos.symbol}, at the price Desk AI suggested. Nothing is sent until you confirm.` });
    } catch (e) {
      snack(e.message, { title: "Desk AI" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`cp__pos is-${d.action}`}>
      <p>
        <b>
          Your {long ? "long" : "short"}: {ACTION[d.action] || "HOLD"}
        </b>
        {d.stop ? ` · stop ${inr(d.stop)}` : ""}
        {d.exitPrice && d.action !== "exit-now" ? ` · exit near ${inr(d.exitPrice)}` : ""}
        <span>{d.why}</span>
      </p>
      <div className="cp__ctl">
        {d.stop && d.action !== "exit-now" && !(isNum(last) && (long ? d.stop >= last : d.stop <= last)) && (
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={!can || busy} onClick={tighten} data-tip={tip}>
            Stop to {inr(d.stop)}…
          </button>
        )}
        {(d.action === "exit-now" || d.action === "book-part") && (
          <button type="button" className="tr-btn tr-btn--exit" disabled={!can} onClick={() => trade.openExit({ ...pos, part: d.action === "book-part" ? Math.max(1, Math.floor(size / 2)) : undefined }, last)} data-tip={tip}>
            {d.action === "book-part" ? "Book a part…" : "Exit…"}
          </button>
        )}
      </div>
      {change && change.order && (
        <ModifyDialog
          order={change.order}
          suggest={change.at}
          onClose={() => setChange(null)}
          onDone={(text) => {
            setChange(null);
            snack(text, { title: "Stop-loss" });
            if (trade) trade.bump();
          }}
        />
      )}
    </div>
  );
}

function Plan({ p, symbol, held, last }) {
  const trade = useTrade();
  if (!p) return null;
  const real = p.side !== "wait";
  // the price has been through the stop or the target since: a record, not an entry
  const over = real && isNum(last) && (p.side === "long" ? last <= p.stop || last >= p.target : last >= p.stop || last <= p.target);
  const can = Boolean(trade && trade.enabled && trade.connected);
  return (
    <div className={`cp__box is-${p.side}`}>
      <h4>{SIDE[p.side] || "Wait"}</h4>
      {real && (
        <p className="cp__nums">
          Entry <b>{inr(p.entry)}</b> · stop <b>{inr(p.stop)}</b> · target <b>{inr(p.target)}</b>
          {p.target2 ? ` then ${inr(p.target2)}` : ""}
          {isNum(p.rr) ? ` · ${num(p.rr)}× the risk` : ""}
        </p>
      )}
      <p>{p.why}</p>
      {over && <p>The price has already passed this plan.</p>}
      {real && !held && !over && (
        <button
          type="button"
          className="adm-btn adm-btn--ghost adm-btn--sm"
          disabled={!can}
          onClick={() => trade.openTicket({ symbol, exchange: "NSE", side: p.side === "long" ? "BUY" : "SELL", product: "MIS", plan: { stop: p.stop, target: p.target, risk: null, source: "Desk AI's opinion, not a proven set-up. Check the size yourself." } })}
          data-tip={can ? "Opens the order ticket with this stop and target. Nothing is sent until you confirm there." : "Turn trading on to open a ticket."}
        >
          Open as a ticket…
        </button>
      )}
    </div>
  );
}

export default function DeskAi({ symbol, co, px }) {
  const { view, on, masterOff, toggle, askNow, busy, note, live, ageMs, pos } = co;
  const who = view && view.deskModel;
  const r = view && view.reads[0] ? view.reads[0] : null;
  const full = view && view.full;
  const d = (r && r.desk) || null;
  const plan = (d && d.plan) || (full && full.plan);
  const forecast = d && d.forecast.length ? d.forecast : full ? full.forecast : [];
  const levels = d && d.levels.length ? d.levels : full ? full.levels : [];
  const news = (d && d.news) || (full && full.news);
  // advice on a position is for the position it was given on: closed, turned or changed since, it is not shown
  const posKey = pos ? `${pos.quantity > 0 ? "long" : "short"}|${Math.abs(pos.quantity)}` : "";
  const same = Boolean(r && (r.heldKey || "") === posKey && ageMs !== null && ageMs < 15 * 60000);
  const today = view ? view.record.today : null;
  const all = view ? view.record.allTime : null;
  const older = view ? view.reads.slice(1, 9) : [];
  const shown = Boolean(r && (on || (ageMs !== null && ageMs < 15 * 60000)));

  return (
    <section className={`cp${shown ? ` cp--${r.bias}` : ""}${on ? " is-on" : ""}`} aria-label={`Desk AI for ${symbol}`}>
      <div className="cp__top">
        <p className="cp__name">
          <i className={`cp__dot ${on && live ? "is-on" : ""}`} aria-hidden="true" />
          <b id="cp-name">Desk AI</b>
          <InfoButton id="desk-ai" label="Desk AI" />
          <small>
            {!view
              ? note.text || "Reading…"
              : !who
                ? "no AI key is saved"
                : masterOff
                  ? "off · the AI switch on the AI page is off"
                  : on
                  ? `${who.name} · ${busy ? "reading the stock…" : live ? "watching this stock" : "starts when the market is open and Zerodha is connected"}`
                  : "off · the Desk works on its own engines"}
          </small>
        </p>
        {view && who && masterOff ? (
          <a className="adm-btn adm-btn--ghost adm-btn--sm" href={adminPath("/ai")}>
            Turn on the AI
          </a>
        ) : view && !who ? (
          <a className="adm-btn adm-btn--ghost adm-btn--sm" href={adminPath("/ai")}>
            Set up
          </a>
        ) : (
          <div className="cp__ctl">
            {on && (
              <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={askNow} disabled={busy || !live}>
                {busy ? "Reading…" : "Look now"}
              </button>
            )}
            <button type="button" role="switch" aria-checked={on} aria-labelledby="cp-name" className="cp__switch" disabled={!view} onClick={toggle} data-tip={on ? `Switch the AI off for ${symbol}. Nothing more is asked.` : `Switch the AI on for ${symbol}. It uses paid credit while it is on and this stock is open.`}>
              {on ? "ON" : "OFF"}
            </button>
          </div>
        )}
      </div>

      {note.text && view && <p className={`adm-alert adm-alert--${note.kind === "error" ? "error" : "info"}`}>{note.text}{note.limit && <> <a href={LIMITS_HREF}>Change the limit</a></>}</p>}

      {shown && (
        <div className="cp__body">
          {d && d.urgent && same && ageMs < 5 * 60000 && (
            <p className="cp__urgent" role="alert">
              <b>Act now:</b> {d.urgent}
            </p>
          )}
          {d && same && <Position d={d.position} pos={pos} last={px} />}
          {d && !same && pos && <p className="cp__foot">Your position is not the one this reading was made on. {on ? "It is looked at again shortly, or press Look now." : "Switch Desk AI on for a fresh look."}</p>}
          <p className="cp__head">
            <span className={`cp__bias is-${r.bias}`}>{BIAS[r.bias]}</span>
            {r.headline}
          </p>
          <p className="cp__meta">
            next 10–15 min · {r.confidence} confidence · {AGREES[r.agrees]} · {r.time} IST{ageMs !== null ? ` · ${ago(ageMs)}` : ""} · at {inr(r.price)} · {REASON_LABEL[r.reason] || r.reason}
          </p>
          <p className="cp__read">{r.reading}</p>
          <div className="cp__grid">
            <Plan p={plan} symbol={symbol} held={Boolean(pos)} last={px} />
            {forecast.length > 0 && (
              <div className="cp__box">
                <h4>Forecast</h4>
                <ul>
                  {forecast.map((f) => (
                    <li key={f.horizon} className={`is-${f.direction}`}>
                      <b>
                        {f.horizon} {WAY[f.direction]}
                        {f.level ? ` ${inr(f.level)}` : ""}
                      </b>{" "}
                      {f.why}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {levels.length > 0 && (
              <div className="cp__box">
                <h4>Levels</h4>
                <ul>
                  {levels.map((l) => (
                    <li key={`${l.price}${l.kind}`}>
                      <b>
                        {inr(l.price)} {l.kind}
                      </b>{" "}
                      {l.why}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {((d && d.hazards.length > 0) || news) && (
              <div className="cp__box">
                <h4>Hazards and news</h4>
                <ul>
                  {(d ? d.hazards : []).map((h) => (
                    <li key={h.text} className={`is-${h.severity}`}>
                      {h.text}
                    </li>
                  ))}
                  {news && <li>{news}</li>}
                </ul>
              </div>
            )}
          </div>
          {r.watch.length > 0 && (
            <p className="cp__read">
              <b>Watch:</b> {r.watch.join(" · ")}
            </p>
          )}
          {r.caution && (
            <p className="cp__caution">
              <b>Could be wrong because:</b> {r.caution}
            </p>
          )}
          {full && d && !d.full && <p className="cp__foot">Forecast, levels and plan are from its full look at {full.time} unless it changed them since.</p>}
          <details className="cp__hist">
            <summary>
              Record and cost:{" "}
              {today.scored > 0 ? `today ${today.right} right, ${today.wrong} wrong, ${today.flat} flat` : "nothing scored yet today"}
              {view.money ? ` · paid AI today about $${num(view.money.usd)}${view.money.limit ? ` of $${view.money.limit}` : ""}` : ""}
            </summary>
            <p className="cp__foot">
              {view.usage.used} of {view.usage.cap} readings today.
              {all.scored > 0 ? ` Since ${all.since}: ${all.right} right, ${all.wrong} wrong of ${all.scored} scored.` : ""} {all.scored < 30 ? "Too few to tell skill from luck." : ""} {view.record.rule} It is an AI’s opinion: it can be confidently wrong, and it promises
              no profit.
            </p>
            {older.length > 0 && (
              <ol>
                {older.map((x) => (
                  <li key={x.id}>
                    <time>{x.time}</time>
                    <span className={`cp__bias cp__bias--sm is-${x.bias}`}>{BIAS[x.bias]}</span>
                    <span className="cp__histtext">
                      {x.headline}{" "}
                      <small>
                        at {inr(x.price)} · {x.outcome ? <Outcome o={x.outcome} /> : x.bias === "unclear" ? "not scored" : "waiting to be scored"}
                      </small>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </details>
        </div>
      )}
    </section>
  );
}
