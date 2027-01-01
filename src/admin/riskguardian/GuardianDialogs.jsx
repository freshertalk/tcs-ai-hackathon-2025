// The Risk Guardian's two confirmations: going Live (the typed words) and the Kill Switch. They were on its card until 1 Jan 2027;
// both are opened from Controls on the home page now (controls/Controls.jsx), the one place where anything of trading is switched.

import React, { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { URL } from "./guardianFormat";
import "./guardian.css";

/**
 * `locked`: a request is on its way. Escape and a click outside then do nothing: the dialog went, and what the server answered (which
 * orders failed, which switch stayed ON) was never shown (1 Jan 2027). Focus goes into the dialog, stays in it, and returns to where it was.
 */
export function Dialog({ title, children, onClose, locked = false }) {
  const box = useRef(null);
  const held = useRef(locked);
  held.current = locked;
  useEffect(() => {
    const k = (e) => {
      if (e.key === "Escape") return held.current ? undefined : onClose();
      if (e.key !== "Tab" || !box.current) return undefined;
      const all = [...box.current.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((el) => !el.disabled);
      if (!all.length) return e.preventDefault();
      const [first, last] = [all[0], all[all.length - 1]];
      const inside = box.current.contains(document.activeElement);
      if (e.shiftKey ? !inside || document.activeElement === first : !inside || document.activeElement === last) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
      return undefined;
    };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  useEffect(() => {
    const before = document.activeElement;
    if (box.current) box.current.focus();
    return () => {
      if (before && typeof before.focus === "function" && document.contains(before)) before.focus();
    };
  }, []);
  return (
    <div className="tr-modal" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.target === e.currentTarget && !locked && onClose()}>
      <div className="tr-dialog gdn-dialog" ref={box} tabIndex={-1}>
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  );
}

/** Going Live: every kind of order the engine will send by itself is spelled out, then the typed words. */
export function LiveDialog({ g, onClose, onDone }) {
  const [words, setWords] = useState("");
  const [read, setRead] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const e = g.settings.engine;
  const ready = g.connected && g.tradingOn;
  const go = async () => {
    setBusy(true);
    setErr("");
    try {
      await api(`${URL}/mode`, { method: "PUT", body: { mode: "live", confirm: words.trim().toUpperCase() } });
      onDone();
    } catch (x) {
      setErr(x.message || "That could not be switched.");
      setBusy(false);
    }
  };
  return (
    <Dialog title="Switch the Risk Guardian to Live" onClose={onClose} locked={busy}>
      <p>
        In Live the engine sends <b>real orders to Zerodha by itself</b>, without asking you each time. This switch and the words you type below are your approval for all of them:
      </p>
      <ul className="gdn-list">
        <li>
          A <b>protective stop</b> for every open position, also for ones you open in Kite: SL-M where the exchange allows it, SL-limit for options and BSE, a GTT for delivery (CNC) and carried F&O.
        </li>
        <li>
          <b>Changes to that stop</b> as the trade develops. It is only ever moved closer, never further away.
        </li>
        <li>
          An <b>exit</b> when a stop cannot be placed within {e.unprotectedSecs} seconds, when a triggered stop has not filled after {e.stuckSecs} seconds, and {e.squareOffLeadMin} minutes before Zerodha's own intraday square-off.
        </li>
        <li>
          A <b>cut in size</b> when a position is larger than your risk per trade allows at its stop.
        </li>
        <li>
          <b>Every pending order cancelled and every position closed</b> when the daily loss limit or the day's profit floor is hit. New entries are then refused for the rest of the day.
        </li>
      </ul>
      <p className="tr-note">It never opens a position. The Exit Guard popup stays as it is: it still asks before each exit it proposes.</p>
      {!ready && <p className="tr-note is-bad">{!g.connected ? "Zerodha is not connected. Log in to Kite first." : "The Trading switch is OFF. Turn it on first: without it no stop can be placed."}</p>}
      <label className="tr-check">
        <input type="checkbox" checked={read} onChange={(x) => setRead(x.target.checked)} /> I have read the Before Live tab and run it in Paper
      </label>
      <label className="tr-field tr-field--wide">
        <span>Type {g.liveWords} to confirm</span>
        <input value={words} onChange={(x) => setWords(x.target.value)} autoComplete="off" />
      </label>
      {err && (
        <p className="tr-note is-bad" role="alert">
          {err}
        </p>
      )}
      <footer className="tr-dialog__foot">
        <button type="button" className="tr-btn tr-btn--danger tr-btn--lg" disabled={busy || !read || !ready || words.trim().toUpperCase() !== g.liveWords} onClick={go}>
          {busy ? "Switching" : "Switch to Live"}
        </button>
        <button type="button" className="adm-btn adm-btn--ghost" onClick={onClose} disabled={busy}>
          Cancel
        </button>
      </footer>
    </Dialog>
  );
}

/** The Kill Switch: one press opens this, one more flattens everything and switches the engine Off. */
export function KillDialog({ g, onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [result, setResult] = useState(null);
  const go = async () => {
    setBusy(true);
    setErr("");
    try {
      const r = await api(`${URL}/kill`, { method: "POST", body: { confirm: "KILL" } });
      setResult(r);
      onDone();
    } catch (x) {
      setErr(x.message || "The Kill Switch could not be run.");
    }
    setBusy(false);
  };
  const can = g.connected && g.tradingOn;
  return (
    <Dialog title="Kill Switch" onClose={onClose} locked={busy}>
      {result ? (
        <>
          <p className={`tr-note ${result.sent ? "" : "is-bad"}`}>{result.text}</p>
          {result.results && result.results.length > 0 && (
            <ul className="tr-results">
              {result.results.map((r, i) => (
                <li key={i} className={r.ok ? "is-ok" : "is-bad"}>
                  {/* a row that waits (its exit is already on the way) sent nothing: its note says so (28 Dec 2026) */}
                  {r.kind === "cancel" ? "Cancel" : r.kind === "gtt" ? "GTT" : `${r.side || "Exit"} ${r.quantity || ""}`} {r.symbol} {r.ok ? (r.waiting ? r.note || "already on its way out" : `sent${r.orderId ? ` (order ${r.orderId})` : ""}`) : r.error}
                </li>
              ))}
            </ul>
          )}
          <p className="tr-note is-warn">Sent is not filled. Check the Orders and Positions tabs. Nothing new is opened from TradeAI until the next session.</p>
          <footer className="tr-dialog__foot">
            <button type="button" className="adm-btn adm-btn--solid" onClick={onClose}>
              Close
            </button>
          </footer>
        </>
      ) : (
        <>
          <p>
            This <b>cancels every pending order</b>, <b>closes every open position</b> with a market order with protection, and locks new positions from TradeAI for today. Live and Paper end with it (the Risk Guardian goes <b>Off</b>); plain trailing stops stay on. These are real orders in every mode, Paper too.
          </p>
          {!can && <p className="tr-note is-bad">{g.connected ? "The Trading switch is OFF, so nothing can be sent from here. The engine will be switched Off; close your positions in Kite." : "Zerodha is not connected, so nothing can be sent from here. The engine will be switched Off; close your positions in Kite."}</p>}
          {err && (
            <p className="tr-note is-bad" role="alert">
              {err}
            </p>
          )}
          <footer className="tr-dialog__foot">
            <button type="button" className="tr-btn tr-btn--danger tr-btn--lg" disabled={busy} onClick={go}>
              {busy ? "Sending" : "Flatten everything now"}
            </button>
            <button type="button" className="adm-btn adm-btn--ghost" onClick={onClose} disabled={busy}>
              Cancel
            </button>
          </footer>
        </>
      )}
    </Dialog>
  );
}
