// Change a waiting order: its quantity, type, price or trigger. Opened from the order book, and by Desk AI for a stop that belongs closer
// (`suggest`: the trigger price it starts with). Nothing is sent until "Yes, modify order".
import React, { useState } from "react";
import { api } from "../../api";
import { Alert } from "../../ui";
import { Dialog } from "./ExitDialog";
import { newRef } from "./tradeMath";

export default function ModifyDialog({ order, suggest = null, onClose, onDone }) {
  const [f, setF] = useState({ quantity: String(order.quantity), price: order.price ? String(order.price) : "", trigger: suggest ? String(suggest) : order.trigger ? String(order.trigger) : "", type: order.type });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ref] = useState(newRef);
  const go = async () => {
    setBusy(true);
    setErr("");
    try {
      const body = { type: f.type, quantity: f.quantity, confirm: true, clientRef: ref };
      if (f.type === "LIMIT" || f.type === "SL") body.price = f.price;
      if (f.type === "SL" || f.type === "SL-M") body.trigger = f.trigger;
      await api(`/api/admin/trading/orders/${order.variety}/${order.id}`, { method: "PUT", body });
      onDone(`Change sent for order ${order.id}.`);
    } catch (e) {
      setErr(e.message);
      setBusy(false);
    }
  };
  return (
    <Dialog title={`Modify ${order.side} ${order.symbol}`} onClose={onClose}>
      <div className="tr-grid">
        <label className="tr-field">
          <span>Quantity</span>
          <input type="number" min="1" step="1" value={f.quantity} onChange={(e) => setF((x) => ({ ...x, quantity: e.target.value }))} />
        </label>
        <label className="tr-field">
          <span>Order type</span>
          <select value={f.type} onChange={(e) => setF((x) => ({ ...x, type: e.target.value }))}>
            {["LIMIT", "MARKET", "SL", "SL-M"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label className="tr-field">
          <span>Price</span>
          <input type="number" step="any" value={f.price} disabled={!(f.type === "LIMIT" || f.type === "SL")} onChange={(e) => setF((x) => ({ ...x, price: e.target.value }))} />
        </label>
        <label className="tr-field">
          <span>Trigger price</span>
          <input type="number" step="any" value={f.trigger} disabled={!(f.type === "SL" || f.type === "SL-M")} onChange={(e) => setF((x) => ({ ...x, trigger: e.target.value }))} />
        </label>
      </div>
      <Alert>{err}</Alert>
      <footer className="tr-dialog__foot">
        <button type="button" className="adm-btn adm-btn--solid" disabled={busy} onClick={go}>
          {busy ? "Sending…" : "Yes, modify order"}
        </button>
        <button type="button" className="adm-btn adm-btn--ghost" onClick={onClose} disabled={busy}>
          Cancel
        </button>
      </footer>
    </Dialog>
  );
}
