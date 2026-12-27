// The Exit Guard's popup (5 Dec 2026) — docs/architecture/25-exit-guard.md.
//
// On every private page, for superadmins: when the server's Exit Guard proposes closing an open position (the price ran in
// your favour and has turned back), a card docks at the bottom-right (a sheet at the bottom on a phone) with every figure:
// what would be sold or bought back, at what limit price, the profit, each charge, how far the order may follow the price,
// the floor it never crosses, and why now. Two answers: "Approve exit" and "Not now".
//
// NOTHING IS SENT TO ZERODHA BY THIS FILE EXCEPT ON A PRESS OF "Approve exit": the press calls the server, which re-reads the
// position and the live price and places one limit order through the trading service. The card then shows that order's life
// (at Zerodha, filled, not filled) from the server's own account of it. The card never takes the keyboard focus (you may be
// typing an order) and can be folded to a small chip so it does not sit on a chart.
//
// Three things keep a press honest:
//   · ONE card is open at a time. A second position's proposal arrives as a chip above it (symbol, net profit, countdown),
//     so the card you are reading never moves under your finger, and the stack never grows taller than the screen.
//   · A card that has just appeared cannot be pressed for a moment (ARM_MS): a popup that lands under a click already on
//     its way must not become an approval. After a re-price (the price moved, nothing was sent) the wait is twice as long,
//     so the second half of a double-click cannot approve a price you have not read.
//   · The figures you need to decide are on the card; the rest of the reasons and the price rules are one press away.
//
// 27 Dec 2026, the LOSS SIDE: a proposal of kind "protect" is the Loss Shield's (server/trading/lossshield.js). It is the
// same card with the same two answers, for a position that is LOSING: it says the loss in place of the profit, why the
// shield asks (your limit for one trade, your own stop, the day's limit, the desk's exit reading), and it has no
// break-even floor. Nothing is sent without the press there either.
//
// It reads the guard's state when the live channel says "exitguard", every 20 seconds as a safety net, and once a second
// while a proposal is waiting or an order is at Zerodha.

import React, { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { everyVisible } from "../visible";
import { onTopics } from "../live";
import { snack } from "../ux/snack";
import "./exitguard.css";

export const URL = "/api/admin/trading/exit-guard";
const HOT = new Set(["live", "placing", "working"]);
const BAD = new Set(["rejected", "failed", "unknown"]);

export const rs = (x) => (typeof x === "number" && Number.isFinite(x) ? `₹${x.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—");
const NONE = [];
/** How long a card that has just appeared ignores its two buttons (twice this after a re-price). */
export const ARM_MS = 600;
const FEES = [
  ["brokerage", "Brokerage"],
  ["stt", "STT"],
  ["exchange", "Exchange"],
  ["sebi", "SEBI fee"],
  ["gst", "GST"],
  ["stamp", "Stamp duty"],
  ["dp", "DP charge"],
];
const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
/** A Loss Shield proposal: closing a losing position. */
export const isProtect = (p) => Boolean(p && p.kind === "protect");
const nameOf = (p) => (isProtect(p) ? "Loss Shield" : "Exit Guard");
const WHY = { stop: "Your stop is reached", cap: "Your limit for one trade is reached", day: "Your loss limit is reached", coach: "The desk reads: exit now" };

/** A fresh reference for one press: the same press sent twice can never become two orders. */
function newRef() {
  const c = typeof window !== "undefined" ? window.crypto : null;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `xg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** Three rising notes, twice: a sound of its own, so it is not mistaken for a reminder. Silent where sound is not allowed. */
export function ring(notes = [587, 740, 880]) {
  try {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return;
    const ctx = new C();
    [...notes, ...notes].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const t = ctx.currentTime + i * 0.16 + (i > 2 ? 0.18 : 0);
      o.type = "sine";
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.16);
    });
    setTimeout(() => ctx.close().catch(() => {}), 2000);
  } catch (_) {
    /* no sound on this device */
  }
}

const Row = ({ k, v, tone = "", money = false }) => (
  <div className={`xg-row${money ? " xg-money" : ""}`}>
    <dt>{k}</dt>
    <dd className={tone ? `is-${tone}` : undefined}>{v}</dd>
  </div>
);

/** One proposal. `left` is the seconds left to answer; `armMs` and `armKey` are the just-appeared guard (see the top). */
export function ExitCard({ p, left, busy, onApprove, onNotNow, onClose, onFold, armMs = ARM_MS, armKey = 0 }) {
  const wait = armKey ? armMs * 2 : armMs;
  const [armedFor, setArmedFor] = useState(wait > 0 ? -1 : armKey);
  useEffect(() => {
    if (wait <= 0) return undefined;
    const id = setTimeout(() => setArmedFor(armKey), wait);
    return () => clearTimeout(id);
  }, [armKey, wait]);
  const armed = wait <= 0 || armedFor === armKey;
  const long = p.side === "long";
  const verb = long ? "Sell" : "Buy back";
  const live = p.state === "live";
  const c = (p.money && p.money.charges) || {};
  const blocked = p.plan && p.plan.blocked ? p.plan.blocked : "";
  const notes = (p.plan && p.plan.notes) || [];
  const reasons = p.reasons || [];
  const more = reasons.slice(1);
  const titleId = `xg-t-${p.id}`;
  const done = p.result || null;
  const prot = isProtect(p);
  const pr = (prot && p.protect) || {};
  return (
    <section className={`xg-card is-${p.state}${BAD.has(p.state) ? " is-bad" : ""}${prot ? " xg-card--protect" : ""}`} role="group" aria-labelledby={titleId} data-symbol={p.symbol}>
      <header className="xg-head">
        <span className="xg-dot" aria-hidden="true" />
        <h2 id={titleId} className="xg-title">
          {nameOf(p)} <span className="xg-sym">{p.symbol}</span>
        </h2>
        {live && (
          <span className={`xg-left${left <= 15 ? " is-low" : ""}`} role="timer" aria-label={`${left} seconds left to answer`}>
            {mmss(left)}
          </span>
        )}
        {live ? (
          <button type="button" className="xg-icon" onClick={onFold} aria-label={`Fold the ${p.symbol} exit proposal to a small button`}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12" /></svg>
          </button>
        ) : (
          !HOT.has(p.state) && (
            <button type="button" className="xg-icon" onClick={onClose} aria-label={`Close the ${p.symbol} note`}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17" /></svg>
            </button>
          )
        )}
      </header>
      <p className="xg-pos">
        {long ? "Long" : "Short"} {p.qty} · {p.product} · average {rs(p.avg)}
      </p>

      {live && (
        <>
          <p className="xg-call">
            {verb} {p.qty} at <strong>{rs(p.price.limit)}</strong> <span className="xg-kind">limit</span>
          </p>
          {prot ? (
            <>
              <p className="xg-why1">{WHY[pr.rule] || "Protect this position"}</p>
              <p className="xg-net xg-money">
                <span>Loss if closed now</span> <strong className="is-down">{rs(Math.abs(p.money.net))}</strong> <span>after {rs(c.total)} charges</span>
              </p>
            </>
          ) : (
            <p className="xg-net xg-money">
              <span>Net profit</span> <strong className="is-up">{rs(p.money.net)}</strong> <span>after {rs(c.total)} charges</span>
            </p>
          )}
          {p.price.repricedFrom ? (
            <p className="xg-flag" role="status">
              The price moved from {rs(p.price.repricedFrom)} to {rs(p.price.touch)} while you were deciding, so nothing was sent. This is the new price.
            </p>
          ) : null}
          {reasons[0] && <p className="xg-lead">{reasons[0]}</p>}
          {prot ? (
            <dl className="xg-grid">
              <Row k="Live price" v={rs(p.price.last)} />
              <Row k={long ? "Best bid now" : "Best offer now"} v={rs(p.price.touch)} />
              <Row k={long ? "Lowest it may sell at" : "Highest it may buy at"} v={rs(p.price.worst)} />
              <Row k="Loss before charges" v={rs(Math.abs(p.money.gross))} tone="down" money />
              {typeof pr.cap === "number" ? <Row k="Your limit for one trade" v={rs(pr.cap)} money /> : null}
              {typeof pr.stop === "number" ? <Row k="The stop you named" v={rs(pr.stop)} /> : null}
            </dl>
          ) : (
            <dl className="xg-grid">
              <Row k={long ? "Best reached (high)" : "Best reached (low)"} v={`${rs(p.trigger.best)}${p.trigger.bestClock ? ` · ${p.trigger.bestClock}` : ""}`} />
              <Row k="Live price" v={rs(p.price.last)} />
              <Row k={long ? "Best bid now" : "Best offer now"} v={rs(p.price.touch)} />
              <Row k={long ? "Lowest it may sell at" : "Highest it may buy at"} v={rs(p.price.worst)} />
              <Row k="Gross profit" v={rs(p.money.gross)} money />
              <Row k="Given back from the best" v={`${rs(p.money.givenBack)} (${p.trigger.givebackPct}%)`} money />
            </dl>
          )}
          <ul className="xg-fees xg-money" aria-label="Charges">
            {FEES.filter(([k]) => k !== "dp" || c.dp > 0).map(([k, label]) => (
              <li key={k}>
                {label} <b>{rs(c[k])}</b>
              </li>
            ))}
            <li className="is-total">
              Total charges (estimate) <b>{rs(c.total)}</b>
            </li>
          </ul>
          {notes.map((n, i) => (
            <p className="xg-note" key={i}>
              {n}
            </p>
          ))}
          {blocked && (
            <p className="xg-flag is-stop" role="status">
              {blocked}
            </p>
          )}
          <details className="xg-more">
            <summary>{more.length ? `${more.length} more reason${more.length === 1 ? "" : "s"} and the price rules` : "The price rules"}</summary>
            {more.length > 0 && (
              <ul className="xg-why">
                {more.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            )}
            <p className="xg-rule">
              If it is not filled at once it may follow the price to <strong>{rs(p.price.worst)}</strong> at most
              {prot ? (
                ". This position is already losing, so there is no break-even floor: that price is the only bound"
              ) : (
                <>
                  , and never past <strong>{rs(p.price.floor)}</strong> (break-even after charges)
                </>
              )}
              . A small move before you press (up to {rs(p.price.drift)}) goes at the new best price; more, and you are asked again. The charges are an estimate; the contract note is final.
            </p>
          </details>
          <div className="xg-acts">
            <button type="button" className="adm-btn adm-btn--solid xg-go" disabled={!armed || Boolean(busy) || Boolean(blocked)} onClick={onApprove}>
              {busy === "approve" ? "Sending…" : `Approve exit: ${verb.toLowerCase()} ${p.qty}`}
            </button>
            <button type="button" className="adm-btn xg-no" disabled={!armed || Boolean(busy)} onClick={onNotNow}>
              Not now
            </button>
          </div>
          <p className="xg-small">Nothing is sent to Zerodha until you press Approve. A limit order fixes the price, not the fill.</p>
        </>
      )}

      {(p.state === "placing" || p.state === "working") && (
        <div className="xg-work" role="status">
          <span className="xg-spin" aria-hidden="true" />
          <p>
            <strong>
              {p.action} {p.qty} LIMIT {rs(p.order ? p.order.price : p.price.limit)}
            </strong>{" "}
            is at Zerodha{p.order ? `: ${p.order.filled} of ${p.order.qty} filled` : ""}. It may follow the price to {rs(p.price.worst)} at most.
          </p>
        </div>
      )}

      {!HOT.has(p.state) && (
        <div className="xg-end" role="status">
          <p className={`xg-verdict${p.state === "filled" ? " is-up" : BAD.has(p.state) ? " is-down" : ""}`}>{p.state === "filled" ? "Exit done" : p.state === "part" ? "Partly filled" : p.state === "unfilled" ? "Not filled" : p.state === "dismissed" ? "Set aside" : p.state === "expired" ? "Expired" : p.state === "withdrawn" ? "Withdrawn" : p.state === "rejected" ? "Rejected by Zerodha" : p.state === "failed" ? "Not sent" : "Not confirmed"}</p>
          <p className="xg-whyend">{p.why}</p>
          {done && (
            <p className="xg-net xg-money">
              <span>{done.net >= 0 ? "Net profit" : "Net loss"} on {done.filled}</span> <strong className={done.net >= 0 ? "is-up" : "is-down"}>{rs(Math.abs(done.net))}</strong> <span>after {rs(done.charges.total)} charges</span>
            </p>
          )}
          {p.alert && <p className="xg-flag is-stop">{p.alert}</p>}
        </div>
      )}
    </section>
  );
}

export default function ExitGuard({ armMs = ARM_MS }) {
  const [data, setData] = useState(null);
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState({}); // id → "approve" | "notnow"
  const [closed, setClosed] = useState({}); // finished notes the owner has closed
  const [open, setOpen] = useState(""); // the ONE proposal shown in full ("" = none: you folded it)
  const [rearm, setRearm] = useState({}); // id → how many times it was re-priced under your press
  const skew = useRef(0);
  const known = useRef(new Set());
  const title = useRef("");

  const take = useCallback((d) => {
    if (!d || !Array.isArray(d.proposals)) return;
    if (typeof d.now === "number") skew.current = d.now - Date.now();
    setData(d);
  }, []);
  const read = useCallback(() => {
    api(URL)
      .then(take)
      .catch(() => {});
  }, [take]);

  useEffect(() => {
    read();
    const stop = everyVisible(read, 20000, { topics: ["exitguard"] });
    // a proposal that arrives while this tab is in the background is still read at once, so the sound and the tab's title can say so
    const off = onTopics(["exitguard"], () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") read();
    });
    return () => {
      if (stop) stop();
      if (off) off();
    };
  }, [read]);

  const proposals = (data && data.proposals) || NONE;
  const hot = proposals.some((p) => HOT.has(p.state));
  // once a second while something is waiting: the price, the countdown and the order's progress stay live
  useEffect(() => {
    if (!hot) return undefined;
    const id = setInterval(() => {
      setTick((n) => n + 1);
      if (typeof document === "undefined" || document.visibilityState !== "hidden") read();
    }, 1000);
    return () => clearInterval(id);
  }, [hot, read]);

  // a NEW proposal: the sound, and the tab's title while the tab is in the background
  useEffect(() => {
    const fresh = proposals.filter((p) => p.state === "live" && !known.current.has(p.id));
    for (const p of proposals) known.current.add(p.id);
    if (!fresh.length) return;
    // it opens in full only when no other proposal is open: the card you are reading is never replaced or moved
    setOpen((cur) => (proposals.some((p) => p.state === "live" && p.id === cur) ? cur : fresh[0].id));
    if (!data || !data.settings || data.settings.sound !== false) ring();
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      if (!title.current) title.current = document.title;
      document.title = `● Exit? ${fresh.map((p) => p.symbol).join(", ")}`;
    }
  }, [proposals, data]);
  useEffect(() => {
    const back = () => {
      if (document.visibilityState !== "hidden" && title.current) {
        document.title = title.current;
        title.current = "";
      }
    };
    document.addEventListener("visibilitychange", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      back();
    };
  }, []);

  const merge = (p) => setData((d) => (d ? { ...d, proposals: d.proposals.map((x) => (x.id === p.id ? { ...x, ...p } : x)) } : d));
  const answer = async (p, what) => {
    setBusy((b) => ({ ...b, [p.id]: what }));
    try {
      // 6 Dec 2026: the approval's reference is the proposal and the price it showed, not a random one per tab — the same approval
      // pressed in two tabs is then one approval, and the second tab gets the first answer (a new price makes a new reference)
      const touch = Number(p.price && p.price.touch);
      const body = what === "approve" ? { clientRef: Number.isFinite(touch) ? `xg-${p.id}-${Math.round(touch * 100)}`.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 64) : newRef(), seen: p.price.touch } : {};
      const d = await api(`${URL}/${encodeURIComponent(p.id)}/${what === "approve" ? "approve" : "not-now"}`, { method: "POST", body });
      merge(d);
      if (d.repriced) setRearm((r) => ({ ...r, [p.id]: (r[p.id] || 0) + 1 }));
      if (d.repriced) snack("The price moved while you were deciding, so nothing was sent. Check the new price and approve again if you still want it.", { tone: "warn", title: `${nameOf(p)}: ${p.symbol}` });
      else if (what === "approve") snack(`${p.action} ${p.qty} ${p.symbol} LIMIT ${rs(d.order ? d.order.price : p.price.limit)} sent to Zerodha.`, { tone: "ok", title: nameOf(p) });
    } catch (e) {
      snack(e.message || "That did not go through. Nothing was sent.", { tone: "error", title: `${nameOf(p)}: ${p.symbol}` });
    }
    setBusy((b) => ({ ...b, [p.id]: "" }));
    read();
  };

  const shown = proposals.filter((p) => !closed[p.id]);
  if (!shown.length) return null;
  void tick; // (re-renders once a second while something is waiting, so the countdown runs)
  const nowMs = Date.now() + skew.current;
  const leftOf = (p) => Math.max(0, Math.round((p.expiresAt - nowMs) / 1000));
  const live = shown.filter((p) => p.state === "live");
  const openId = live.some((p) => p.id === open) ? open : "";
  // an order at Zerodha is always shown; of the finished notes, the two newest (each stays in the record on the Positions page)
  const notes = [...shown.filter((p) => p.state !== "live" && HOT.has(p.state)), ...shown.filter((p) => !HOT.has(p.state)).slice(-2)];
  const card = (p) => <ExitCard key={p.id} p={p} left={leftOf(p)} busy={busy[p.id] || ""} armMs={armMs} armKey={rearm[p.id] || 0} onApprove={() => answer(p, "approve")} onNotNow={() => answer(p, "notnow")} onClose={() => setClosed((c) => ({ ...c, [p.id]: true }))} onFold={() => setOpen("")} />;
  return (
    <div className="xg-wrap" role="region" aria-label="Exit Guard">
      <p className="xg-sr" role="status" aria-live="assertive">
        {live.map((p) => `${nameOf(p)}: ${p.symbol}, ${p.side} ${p.qty}. ${p.side === "long" ? "Sell" : "Buy back"} at ${rs(p.price.limit)}, ${isProtect(p) ? `a loss of ${rs(Math.abs(p.money.net))}` : `net profit ${rs(p.money.net)}`}. Approve or Not now.`).join(" ")}
      </p>
      {notes.map(card)}
      {live
        .filter((p) => p.id !== openId)
        .map((p) => (
          <button key={p.id} type="button" className="xg-chip" onClick={() => setOpen(p.id)} aria-label={`Open the ${p.symbol} exit proposal: ${leftOf(p)} seconds left`}>
            <span className="xg-dot" aria-hidden="true" />
            {isProtect(p) ? "Protect?" : "Exit?"} <strong>{p.symbol}</strong> <span className="xg-chip__net xg-money">{isProtect(p) ? `loss ${rs(Math.abs(p.money.net))}` : `net ${rs(p.money.net)}`}</span> <span className="xg-chip__t">{mmss(leftOf(p))}</span>
          </button>
        ))}
      {live.filter((p) => p.id === openId).map(card)}
    </div>
  );
}
