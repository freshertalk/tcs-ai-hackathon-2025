// Leaving a position: the one box that asks before an exit order is sent. The Positions page, the Desk's dock and the Desk's
// "you hold this" line (HeldHere.jsx) all open this same box; the server checks the order again (server/trading/service.js).
import React, { useEffect, useState } from "react";
import { api } from "../../api";
import { Alert } from "../../ui";
import { inr, isNum } from "../analyzer/format";
import { newRef } from "./tradeMath";

export function Dialog({ title, children, onClose }) {
  useEffect(() => {
    const k = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="tr-modal" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="tr-dialog">
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  );
}

export default function ExitDialog({ pos, last, onClose, onDone }) {
  const max = Math.abs(pos.quantity);
  const [qty, setQty] = useState(String(pos.part > 0 && pos.part < max ? pos.part : max));
  const [type, setType] = useState("MARKET");
  const [price, setPrice] = useState(isNum(last) ? String(last) : "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ref] = useState(newRef);
  const side = pos.quantity > 0 ? "SELL" : "BUY";
  const go = async () => {
    setBusy(true);
    setErr("");
    try {
      const r = await api("/api/admin/trading/exit", { method: "POST", body: { exchange: pos.exchange, symbol: pos.symbol, product: pos.product, quantity: Number(qty), type, price: type === "LIMIT" ? Number(price) : undefined, confirm: true, clientRef: ref } });
      onDone(`Exit sent: ${r.side} ${r.quantity} ${pos.symbol} (order ${r.orderId}).${r.targetsWithdrawn ? " The limit that waited was withdrawn for it." : ""}`);
    } catch (e) {
      setErr(e.message);
      setBusy(false);
    }
  };
  return (
    <Dialog title={`Exit ${pos.symbol} · ${pos.product}`} onClose={onClose}>
      <p>
        You hold <b>{pos.quantity > 0 ? `${max} long` : `${max} short`}</b> at an average of {inr(pos.average)}. Exiting places a <b>{side}</b> order.
      </p>
      <div className="tr-grid">
        <label className="tr-field">
          <span>Quantity (max {max})</span>
          <input type="number" min="1" max={max} step="1" value={qty} onChange={(e) => setQty(e.target.value)} />
        </label>
        <label className="tr-field">
          <span>Order type</span>
          <select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="MARKET">Market (with protection)</option>
            <option value="LIMIT">Limit</option>
          </select>
        </label>
        {type === "LIMIT" && (
          <label className="tr-field">
            <span>Price</span>
            <input type="number" step="any" value={price} onChange={(e) => setPrice(e.target.value)} />
          </label>
        )}
      </div>
      {type === "LIMIT" && (
        <p className="adm-hint">
          While this limit waits, no stop-loss can rest for the same {qty >= 1 ? qty : ""} shares: if both filled, the position would turn the other way. If the price turns against you, exit at the market; that withdraws this order first.
        </p>
      )}
      <Alert>{err}</Alert>
      <footer className="tr-dialog__foot">
        <button type="button" className={`tr-btn tr-btn--${side === "BUY" ? "buy" : "sell"} tr-btn--lg`} disabled={busy || !(Number(qty) >= 1 && Number(qty) <= max)} onClick={go}>
          {busy ? "Sending…" : `Yes, ${side.toLowerCase()} ${qty} to exit`}
        </button>
        <button type="button" className="adm-btn adm-btn--ghost" onClick={onClose} disabled={busy}>
          Cancel
        </button>
      </footer>
    </Dialog>
  );
}
