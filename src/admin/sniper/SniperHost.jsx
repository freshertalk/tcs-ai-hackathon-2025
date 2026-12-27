// The sniper's popup (28 Dec 2026), on every private page for the superadmin — docs/architecture/39-sniper-desk.md.
//
// A READY SHOT  every check holds at once. The card carries the whole order: side, size, the most it may pay, the stop that
//               follows the fill, the target, what it risks, the measured odds with their sample, what cancels it, a countdown.
//               One press sends the entry; the stop goes out when it fills. "Let it pass" costs nothing.
// AFTER IT      "Book half?", "Tighten the stop?", "Reached its target", "Leave this one?", "It has no stop-loss": one line,
//               one button each.
//
// Nothing is sent except on a press. It never takes the keyboard focus, and a card that has just appeared cannot be pressed for
// a moment, so a click already on its way does not become an order. While Trading is OFF everything here says SIMULATED.
import React, { useEffect, useRef, useState } from "react";
import { ARM_MS, ring, rs } from "../exitguard/ExitGuard";
import { snack } from "../ux/snack";
import { press, serverNow, useSniper } from "./store";
import "./sniper.css";

const NOTES = [523, 784, 1047];
const Row = ({ k, v, money = false }) => (
  <div className={`xg-row${money ? " xg-money" : ""}`}>
    <dt>{k}</dt>
    <dd>{v}</dd>
  </div>
);
const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export function ShotCard({ a, left, busy = "", armMs = ARM_MS, onYes, onNo }) {
  const [armed, setArmed] = useState(armMs <= 0);
  useEffect(() => {
    if (armMs <= 0) return undefined;
    const id = setTimeout(() => setArmed(true), armMs);
    return () => clearTimeout(id);
  }, [armMs]);
  const ready = a.kind === "ready";
  const long = a.side === "long";
  const o = a.order || {};
  const over = ready && left <= 0;
  return (
    <section className={`xg-card is-live sn-card sn-card--${a.urgent ? "urgent" : a.kind}`} role="group" aria-label={`${a.symbol}: ${ready ? `a ${a.side} shot is ready` : a.title}`} data-symbol={a.symbol}>
      <header className="xg-head">
        <span className="xg-dot" aria-hidden="true" />
        <h2 className="xg-title">
          {ready ? "Shot ready" : "Your shot"} <span className="xg-sym">{a.symbol}</span>
        </h2>
        {ready && (
          <span className={`xg-left${left <= 15 ? " is-low" : ""}`} role="timer" aria-label={`${left} seconds left`}>
            {mmss(Math.max(0, left))}
          </span>
        )}
      </header>
      {a.simulated && <p className="sn-sim">SIMULATED: Trading is OFF, so this runs on the paper book.</p>}
      {ready ? (
        <>
          <p className="xg-call">
            {long ? "Buy" : "Sell"} {o.quantity} at <strong>{rs(o.price)}</strong> or better
          </p>
          <p className="sn-why">
            {a.setup}, grade {a.grade}. {a.why}
          </p>
          <p className={`sn-odds${a.practice ? " is-none" : ""}`}>
            {a.practice ? <>Odds not measured yet. {a.odds.why} This one is practice.</> : <>{a.odds.words} {a.odds.range}</>}
          </p>
          <dl className="xg-grid">
            <Row k="Price now" v={rs(o.touch)} />
            <Row k="Stop-loss, sent when it fills" v={rs(o.stop)} />
            <Row k="First target" v={rs(o.target)} />
            <Row k="Lost at the stop" v={rs(o.riskRs)} money />
            <Row k="Won at the target" v={rs(o.gainRs)} money />
            {typeof o.charges === "number" && <Row k="Charges (estimate)" v={rs(o.charges)} money />}
            {typeof o.margin === "number" && <Row k="Margin" v={rs(o.margin)} money />}
          </dl>
          <details className="xg-more">
            <summary>All {a.checks.length} checks, and what ends it</summary>
            <ul className="sn-checks">
              {a.checks.map((c) => (
                <li key={c.id} className="is-ok">
                  <b>{c.name}</b> {c.text}
                </li>
              ))}
            </ul>
            <p className="xg-rule">Ended by: {a.cancels}</p>
            {a.second && <p className="xg-rule">Second opinion (AI): {a.second}</p>}
          </details>
        </>
      ) : (
        <>
          <p className="xg-call">{a.title}</p>
          <p className="sn-why">{a.text}</p>
          <dl className="xg-grid">
            <Row k="Shares open" v={a.quantity} />
            {a.nowR !== null && <Row k="Now" v={`${a.nowR > 0 ? "+" : a.nowR < 0 ? "−" : ""}${Math.abs(a.nowR).toFixed(2)}R`} />}
          </dl>
        </>
      )}
      <div className="xg-acts">
        <button type="button" className="adm-btn adm-btn--solid xg-go" disabled={!armed || Boolean(busy) || over} onClick={onYes}>
          {busy === "yes" ? "Sending…" : ready ? `${long ? "Buy" : "Sell"} ${o.quantity} with its stop` : a.yes}
        </button>
        <button type="button" className="adm-btn xg-no" disabled={!armed || Boolean(busy)} onClick={onNo}>
          {ready ? "Let it pass" : "Not now"}
        </button>
      </div>
      <p className="xg-small">{ready ? "This press covers both orders: the entry now, and the stop-loss for what fills. An entry that does not fill in time is withdrawn." : "Nothing is sent until you press."}</p>
    </section>
  );
}

export default function SniperHost({ armMs = ARM_MS }) {
  const data = useSniper();
  const [, setBeat] = useState(0);
  const [busy, setBusy] = useState({});
  const known = useRef(new Set());
  const title = useRef("");
  const asks = data ? data.asks.filter((a) => a.kind !== "ready" || a.until > serverNow()) : [];
  const counting = asks.some((a) => a.kind === "ready");

  useEffect(() => {
    if (!counting) return undefined;
    const id = setInterval(() => setBeat((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [counting]);

  const ids = asks.map((a) => a.id).join("|");
  useEffect(() => {
    const fresh = asks.filter((a) => !known.current.has(a.id));
    for (const a of asks) known.current.add(a.id);
    if (fresh.length) ring(NOTES);
    if (fresh.length && document.visibilityState === "hidden") {
      if (!title.current) title.current = document.title;
      document.title = `● ${fresh[0].symbol}: ${fresh[0].kind === "ready" ? "shot ready" : "your shot"}`;
    }
    const back = () => {
      if (document.visibilityState === "hidden" || !title.current) return;
      document.title = title.current;
      title.current = "";
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (a, yes) => {
    if (busy[a.id]) return;
    setBusy((b) => ({ ...b, [a.id]: yes ? "yes" : "no" }));
    try {
      if (!yes) await press(a.shotId, "pass", { kind: a.kind });
      else if (a.kind === "ready") {
        await press(a.shotId, "take", { quantity: a.order.quantity, price: a.order.price, stop: a.order.stop, mode: a.mode });
        snack(`The stop-loss at ${rs(a.order.stop)} follows when it fills.`, { tone: "ok", title: `${a.symbol}: entry sent${a.simulated ? " (simulated)" : ""}` });
      } else {
        await press(a.shotId, a.act);
        snack(a.yes, { tone: "ok", title: `${a.symbol}: sent${a.simulated ? " (simulated)" : ""}` });
      }
    } catch (e) {
      snack(e.message, { tone: "error", title: `${a.symbol}: ${/check|may|uncertain/i.test(e.message) && e.code !== "expired" ? "look at your orders" : "nothing was sent"}` });
    } finally {
      setBusy((b) => ({ ...b, [a.id]: "" }));
    }
  };

  return (
    <div className="xg-wrap sn-wrap" aria-live="polite">
      {/* one card is read at a time; the others say how many wait */}
      {asks.length > 0 && <ShotCard key={asks[0].id} a={asks[0]} left={asks[0].until ? Math.ceil((asks[0].until - serverNow()) / 1000) : 0} busy={busy[asks[0].id]} armMs={armMs} onYes={() => act(asks[0], true)} onNo={() => act(asks[0], false)} />}
      {asks.length > 1 && (
        <p className="sn-more">
          {asks.length - 1} more: {asks.slice(1).map((a) => a.symbol).join(", ")}
        </p>
      )}
    </div>
  );
}
