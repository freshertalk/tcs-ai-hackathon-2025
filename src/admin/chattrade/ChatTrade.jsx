// Chat Trade (5 Dec 2026, docs/architecture/28-chat-trade.md): the owner types an NSE intraday instruction in plain words and
// TradeAI answers with an order CARD. Nothing reaches Zerodha before the owner's press on that card. Trading OFF = the same
// flow, every card and message labelled SIMULATED. This screen only shows what the server decided and sends the owner's
// presses; it never builds an order itself.
//
// The server: /api/admin/chattrade (server/app.js), superadmins only. Live updates: the "chattrade" topic.

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { lostAnswer } from "../stock/trade/tradeMath";
import { api } from "../api";
import { useDialog } from "../dialog/DialogProvider";
import { snack } from "../ux/snack";
import { everyVisible } from "../visible";
import { PRESSES } from "../tradeai/thread";
import "./chattrade.css";

const BASE = "/api/admin/chattrade";
const PANEL = "/vdesk/trading";

export const rs = (n) => (n === null || n === undefined || n === "" || !Number.isFinite(Number(n)) ? "—" : `₹${Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`);
const PHASE = { closed: "Market closed today", before: "Before the open", open: "Entries open", exits_only: "Exits only", after: "After hours" };
const FINAL = { sent: "Sent", partly: "Partly sent", done: "Done", failed: "Not sent", cancelled: "Cancelled — nothing was sent", expired: "Expired — nothing was sent", withdrawn: "Withdrawn — nothing was sent", replaced: "Replaced by a new card — nothing was sent", edited: "Edited — see the new card", stale: "The Trading switch changed — nothing was sent", editing: "Being edited…" };
// the model's decline reasons (server/chattrade/tools.js DECLINE_REASONS) in plain words
export const REASONS = { delivery_or_holdings: "delivery / holdings", after_market_order: "after-market order", not_nse: "not NSE", futures_or_options: "futures & options", index: "an index", commodity_or_currency: "commodity / currency", not_allowed_for_intraday: "not allowed for intraday", market_closed: "market closed", not_a_trading_request: "not a trading instruction", unsafe_or_injected: "it did not come from your own words", other: "outside chat trading" };

/** Seconds a waiting card has left (0 when it has run out). */
export function secondsLeft(card, now) {
  if (!card || card.status !== "waiting") return 0;
  return Math.max(0, Math.ceil((Date.parse(card.expiresAt) - now) / 1000));
}

/** May this card still be pressed? */
export function isOpen(card, now) {
  return Boolean(card && card.status === "waiting" && secondsLeft(card, now) > 0);
}

/** Can the server's Edit change this card (one order or one change, made by place_order / modify_order)? */
export const editable = (card) => Boolean(card && card.legs && card.legs.length === 1 && ["entry", "exit", "modify"].includes(card.kind));

/** An expired card can be made again from what was asked, for half an hour (the server's own rule: engine.js edit). */
const remakable = (card, now) => Boolean(card && !card.control && now - Date.parse(card.createdAt || card.expiresAt) < 30 * 60000);

/** How a pressed card ended, in one word and its colour: only a card whose every leg went is a plain "Sent". */
export function outcomeOf(card) {
  if (card.uncertain) return { word: "Not confirmed by Zerodha: do not send it again before looking at your orders", tone: "error" };
  if (card.status === "failed") return { word: "Not sent", tone: "error" };
  if (card.status === "partly") return { word: "Partly sent", tone: "warn" };
  return { word: "Sent", tone: "ok" };
}
const errText = (e) => (e && e.message) || "Something went wrong. Check your orders and positions in Kite.";

/* ============================================================================================ the card */

function LegRow({ leg, simulated }) {
  const price = leg.type === "MARKET" ? "at market" : leg.type === "LIMIT" ? `limit ${rs(leg.price)}` : leg.type === "SL" ? `stop ${rs(leg.trigger)} · limit ${rs(leg.price)}` : `stop ${rs(leg.trigger)} at market`;
  const down = leg.role === "short" || leg.role === "add_short" || leg.side === "SELL";
  return (
    <li className={`ct-leg ${leg.action === "cancel" ? "is-cancel" : ""}`}>
      <div className="ct-leg__main">
        <b className={`ct-side ${down ? "is-sell" : "is-buy"}`}>{leg.roleText || `${leg.side}`}</b>
        <span className="ct-leg__sym">
          {leg.symbol}
          {leg.name ? <small> {leg.name}</small> : null}
        </span>
      </div>
      <div className="ct-leg__facts">
        {leg.action === "modify" && leg.before && leg.after ? (
          <span>
            {leg.before.quantity} → <b>{leg.after.quantity}</b> shares · {leg.before.type} {leg.before.price ? rs(leg.before.price) : ""} → <b>{leg.after.type} {leg.after.price ? rs(leg.after.price) : ""}</b>
            {leg.after.trigger ? ` · trigger ${rs(leg.after.trigger)}` : ""}
          </span>
        ) : (
          <span>
            <b>{leg.quantity}</b> share{leg.quantity === 1 ? "" : "s"}
            {leg.how && !/^\d+( shares?)?$/.test(String(leg.how).trim()) ? <small> ({leg.how})</small> : null} · {price}
            {leg.value ? <small> · about {rs(leg.value)}</small> : null}
            {leg.last ? <small> · last {rs(leg.last)}</small> : null}
          </span>
        )}
        {leg.orderId && leg.action !== "place" && leg.action !== "exit" ? <small> · order {leg.orderId}</small> : null}
        {leg.iceberg ? <small> · iceberg in {leg.iceberg.legs} parts</small> : null}
        {leg.stop ? (
          <span className="ct-leg__stop">
            {leg.stop.by === "guardian" ? leg.stop.text || "Your stop is not placed: the Risk Guardian is Live and places its own." : `Stop-loss after the fill: SL-M ${leg.role === "short" || leg.role === "add_short" ? "BUY" : "SELL"} at trigger ${rs(leg.stop.trigger)}`}
            {leg.stop.more ? ` · ${[leg.stop, ...leg.stop.more].map((x) => `${x.quantity || ""} ${x.status || "sending"}`.trim()).join(", ")}` : leg.stop.status ? ` · ${leg.stop.status}` : ""}
            {[leg.stop, ...(leg.stop.more || [])].map((x, i) => (x.error ? <em key={i} className="ct-bad"> · not placed: {x.error}</em> : null))}
          </span>
        ) : null}
      </div>
      {(leg.status || leg.error || leg.note) && (
        <div className="ct-leg__out" role="status">
          {leg.status ? (
            <span className={`ct-chip ${/COMPLETE|CANCELLED$|CHANGED/.test(leg.status) && !/NOT/.test(leg.status) ? "is-ok" : /REJECT|NOT|UNCERTAIN/.test(leg.status) ? "is-bad" : ""}`}>
              {simulated ? "SIMULATED · " : ""}
              {leg.status}
            </span>
          ) : null}
          {leg.filled ? (
            <small>
              {" "}
              {leg.filled} filled{leg.average ? ` at ${rs(leg.average)}` : ""}
            </small>
          ) : null}
          {leg.orderId ? <small> · order {leg.orderId}</small> : null}
          {leg.message ? <small className="ct-bad"> · {leg.message}</small> : null}
          {leg.error ? <p className="ct-bad">{leg.error}</p> : null}
          {leg.note ? <p className="ct-dim">{leg.note}</p> : null}
        </div>
      )}
    </li>
  );
}

function EditForm({ card, onSave, onClose, busy }) {
  const leg = card.legs[0];
  const base = card.kind === "modify" && leg.after ? leg.after : leg;
  const [qty, setQty] = useState(String(base.quantity || ""));
  const [type, setType] = useState(base.type || "MARKET");
  const [price, setPrice] = useState(base.price ? String(base.price) : "");
  const [trigger, setTrigger] = useState(base.trigger ? String(base.trigger) : "");
  const [stop, setStop] = useState(leg.stop && leg.stop.trigger ? String(leg.stop.trigger) : "");
  const entry = card.kind === "entry";
  const needPrice = type === "LIMIT" || type === "SL";
  const needTrigger = type === "SL" || type === "SL-M";
  return (
    <form
      className="ct-edit"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ quantity: qty === "" ? undefined : Number(qty), type, price: needPrice ? price : undefined, trigger: needTrigger ? trigger : undefined, stop: entry ? stop : undefined });
      }}
    >
      <label>
        <span>Shares</span>
        <input type="number" inputMode="numeric" min="1" step="1" value={qty} onChange={(e) => setQty(e.target.value)} required />
      </label>
      <label>
        <span>Type</span>
        <select value={type} onChange={(e) => setType(e.target.value)}>
          {["MARKET", "LIMIT", "SL", "SL-M"].map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </label>
      {needPrice && (
        <label>
          <span>Limit price</span>
          <input type="number" inputMode="decimal" min="0" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} required />
        </label>
      )}
      {needTrigger && (
        <label>
          <span>Trigger</span>
          <input type="number" inputMode="decimal" min="0" step="0.01" value={trigger} onChange={(e) => setTrigger(e.target.value)} required />
        </label>
      )}
      {entry && (
        <label>
          <span>Stop-loss</span>
          <input type="number" inputMode="decimal" min="0" step="0.01" value={stop} placeholder={card.stopHint ? String(card.stopHint.price) : "none"} onChange={(e) => setStop(e.target.value)} />
        </label>
      )}
      <div className="ct-edit__do">
        <button type="submit" className="adm-btn adm-btn--sm" disabled={busy}>
          Check again
        </button>
        <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={onClose} disabled={busy}>
          Back
        </button>
      </div>
      <p className="ct-dim">The same checks run again on the changed order and a new card replaces this one. Nothing is sent from here.</p>
    </form>
  );
}

export function OrderCard({ card: given, now, onDone }) {
  // the press's own answer is on the card at once; the chat's next read says the same (1 Jan 2027: until it came the card looked unsent)
  const [answered, setAnswered] = useState(null);
  const card = answered && answered.id === given.id && ["waiting", "checking", "sending"].includes(given.status) ? answered : given;
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const open = isOpen(card, now);
  const left = secondsLeft(card, now);
  const full = card.confirm === "full";
  const live = !card.simulated;
  const passed = (card.checks || []).filter((c) => c.ok); // what passed is one line; what did not is said in full
  const call = async (path, body, what) => {
    // offline, nothing leaves the browser: "it may have reached Zerodha" was said of an order that never went
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      snack("Nothing was sent. The card stays here: press again when the connection is back.", { tone: "error", title: "You are offline" });
      return;
    }
    setBusy(true);
    try {
      const r = await api(`${BASE}/cards/${card.id}/${path}`, { method: "POST", body });
      if (r && r.card && r.card.id === card.id) setAnswered(r.card);
      if (r && r.refused) snack(r.refused, { tone: "warn", title: what === "confirm" ? "Not sent" : "Not changed" });
      else if (r && r.replaced && what === "again") return;
      // what went as meant is on the card and in the chat; a message over the box only when something did not (1 Jan 2027)
      else if (r && r.replaced && what !== "edit") snack("Things changed since the card was made, so nothing was sent. Check the new card.", { tone: "info" });
      else if (what === "confirm" && r && r.card) {
        const o = outcomeOf(r.card);
        if (o.tone !== "ok" || r.repeated) snack(`${card.simulated ? "SIMULATED: " : ""}${o.tone === "ok" && r.repeated ? "Already sent" : o.word} — ${card.title}${o.tone !== "ok" && r.card.failure ? `. ${r.card.failure}` : ""}`, { tone: o.tone });
      }
      if (what === "edit" && r && r.replaced) setEditing(false);
    } catch (e) {
      const lost = what === "confirm" && lostAnswer(e);
      snack(lost ? `${errText(e)} This card shows what happened as soon as the site answers. Pressing it again is safe: one card is sent only once.` : errText(e), { tone: "error", title: lost ? "Not known whether it was sent" : what === "confirm" ? "Not sent" : undefined });
    } finally {
      setBusy(false);
      if (onDone) onDone();
    }
  };
  const status = card.status === "waiting" && !open ? "expired" : card.status;
  // 1 Jan 2027: a card that will never be sent is one line; one that was sent keeps what happened, not what was checked before the press
  if (["edited", "replaced", "cancelled", "withdrawn", "stale"].includes(status) || (status === "expired" && !remakable(card, now)))
    return (
      <article className={`ct-card ct-card--gone ${live ? "is-live" : "is-sim"} is-closed`} aria-label={`${card.simulated ? "Simulated" : "Live"} order card: ${card.title}`}>
        <span className="ct-card__was">{card.title}</span>
        <span className={`ct-final is-${status}`} role="status">
          {FINAL[status]}
          {card.failure ? ` — ${card.failure}` : ""}
        </span>
      </article>
    );
  const before = !["sent", "partly", "done"].includes(status);
  return (
    <article className={`ct-card ${live ? "is-live" : "is-sim"} ${card.short ? "is-short" : ""} ${open ? "is-open" : "is-closed"}`} aria-label={`${card.simulated ? "Simulated" : "Live"} order card: ${card.title}`}>
      <header className="ct-card__head">
        <span className={`ct-mode ${live ? "is-live" : "is-sim"}`}>{live ? "LIVE · Zerodha" : "SIMULATED"}</span>
        <span className="ct-card__where">NSE · Intraday (MIS)</span>
        {open ? (
          <span className={`ct-left ${left <= 10 ? "is-low" : ""}`} aria-live="off">
            {left}s
          </span>
        ) : null}
      </header>
      <h3 className="ct-card__title">{card.title}</h3>
      {card.short ? (
        <p className="ct-short" role="note">
          <b>SHORT SELL.</b> You hold none of these shares: this opens a new short position that gains if the price falls and loses if it rises. It must be bought back today — it is squared off before Zerodha's intraday close.
        </p>
      ) : null}
      <ul className="ct-legs">
        {card.legs.map((l) => (
          <LegRow key={`${l.n}-${l.action}`} leg={l} simulated={card.simulated} />
        ))}
      </ul>
      {before && card.flags && card.flags.length > 0 && (
        <ul className="ct-flags">
          {card.flags.map((f, i) => (
            <li key={i} className={`is-${f.level}`}>
              {f.text}
            </li>
          ))}
        </ul>
      )}
      {before && card.margin ? (
        <p className="ct-margin ct-money">
          Margin {rs(card.margin.needed)}
          {card.margin.available !== null && card.margin.available !== undefined ? ` of ${rs(card.margin.available)} available` : ""}
          {card.margin.charges ? ` · charges about ${rs(card.margin.charges)}` : ""}
          <small> · {card.margin.source}</small>
        </p>
      ) : null}
      {before && card.checks && card.checks.length > 0 && (
        <ul className="ct-checks" aria-label="Checks">
          {card.checks
            .filter((c) => !c.ok || passed.length === 1)
            .map((c, i) => (
              <li key={i} className={c.ok ? "is-ok" : "is-bad"}>
                <span aria-hidden="true">{c.ok ? "✓" : "✗"}</span> <b>{c.name}</b> {c.text}
              </li>
            ))}
          {passed.length > 1 ? (
            <li className="is-ok" title={passed.map((c) => `${c.name}: ${c.text}`).join("\n")}>
              <span aria-hidden="true">✓</span> Checked: {passed.map((c) => c.name).join(", ")}
            </li>
          ) : null}
        </ul>
      )}
      {before && ["defaults", "inferred", "notes", "advice"].some((k) => Array.isArray(card[k]) && card[k].length > 0) && (
        <ul className="ct-notes">
          {(card.defaults || []).map((d, i) => (
            <li key={`d${i}`}>Not said, so your default was used: {d}</li>
          ))}
          {(card.inferred || []).length ? <li className="is-warn">Filled in without your saying so: {card.inferred.join(", ")} — check them.</li> : null}
          {(card.notes || []).map((n, i) => (
            <li key={`n${i}`}>{n}</li>
          ))}
          {(card.advice || []).map((n, i) => (
            <li key={`a${i}`}>{typeof n === "string" ? n : n && n.text}</li>
          ))}
        </ul>
      )}
      {open && !editing && card.stopHint ? (
        <p className="ct-nostop">
          <span>No stop-loss with this order.</span>
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={busy} title={card.stopHint.from} onClick={() => call("edit", { stop: card.stopHint.price }, "edit")}>
            Add a stop at {rs(card.stopHint.price)}
          </button>
          <small>risks about {rs(card.stopHint.risk)}</small>
        </p>
      ) : null}
      {open && !editing ? (
        <div className="ct-do">
          {full ? (
            <label className="ct-ack">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
              <span>
                {card.confirmText}
                {card.confirmWhy && card.confirmWhy.length ? <small> Full check because {card.confirmWhy.join("; ")}.</small> : null}
              </span>
            </label>
          ) : null}
          <div className="ct-do__btns">
            <button type="button" className={`adm-btn ${live ? "adm-btn--danger" : ""} ct-confirm`} disabled={busy || (full && !ack)} onClick={() => call("confirm", { ack: full ? ack : false }, "confirm")}>
              {busy ? "Sending…" : live ? "Confirm — send to Zerodha" : "Confirm (SIMULATED)"}
            </button>
            {editable(card) ? (
              <button type="button" className="adm-btn adm-btn--ghost" disabled={busy} onClick={() => setEditing(true)}>
                Edit
              </button>
            ) : null}
            <button type="button" className="adm-btn adm-btn--ghost" disabled={busy} onClick={() => call("cancel", undefined, "cancel")}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {open && editing ? <EditForm card={card} busy={busy} onClose={() => setEditing(false)} onSave={(changes) => call("edit", changes, "edit")} /> : null}
      {!open && status !== "waiting" ? (
        <p className={`ct-final is-${status}`} role="status">
          {status === "expired" && remakable(card, now) ? (
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={busy} onClick={() => call("edit", { again: true }, "again")}>
              Make it again
            </button>
          ) : null}
          {card.simulated && ["sent", "partly", "done"].includes(status) ? "SIMULATED · " : ""}
          {status === "sending" || status === "checking" ? "Sending…" : card.uncertain ? outcomeOf(card).word : FINAL[status] || status}
          {card.failure ? ` — ${card.failure}` : ""}
        </p>
      ) : null}
    </article>
  );
}

/* ============================================================================================ a control card (11 Dec 2026) */

// The desk's controls asked for in chat: the Trading switch, the Risk Guardian's trailing distance, a price alert, the
// watchlist, the day's goal (server/chattrade/controls.js). The same rule as an order card: nothing changes before the press.
const CONTROL_KIND = { switch: "Trading switch", trailing: "Risk Guardian · trailing stop", alert: "Price alert", watchlist: "Watchlist", goal: "Daily goal" };
const CONTROL_FINAL = { done: "Done", failed: "Not done", cancelled: "Cancelled — nothing was changed", expired: "Expired — nothing was changed", withdrawn: "Withdrawn — nothing was changed", replaced: "Replaced by a new card — nothing was changed", sending: "Doing it…", checking: "Checking…" };

function ControlCard({ card, now, onDone }) {
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const open = isOpen(card, now);
  const left = secondsLeft(card, now);
  const full = card.confirm === "full";
  const c = card.control || {};
  const real = c.type === "switch" && c.on === true; // the one control that lets real orders out
  const call = async (path, body, what) => {
    setBusy(true);
    try {
      const r = await api(`${BASE}/cards/${card.id}/${path}`, { method: "POST", body });
      if (r && r.refused) snack(r.refused, { tone: "warn", title: "Not done" });
      else if (r && r.replaced) snack("Things changed since the card was made, so nothing was done. Check the new card.", { tone: "info" });
      else if (what === "confirm" && r && r.card) snack(r.card.result || `Done — ${card.title}`, { tone: "ok" });
    } catch (e) {
      snack((e && e.message) || "It could not be done. Look at how it stands on its own screen.", { tone: "error", title: what === "confirm" ? "Not done" : undefined });
    } finally {
      setBusy(false);
      if (onDone) onDone();
    }
  };
  const status = card.status === "waiting" && !open ? "expired" : card.status;
  return (
    <article className={`ct-card ct-card--control ${real ? "is-live" : ""} ${open ? "is-open" : "is-closed"}`} aria-label={`Control card: ${card.title}`}>
      <header className="ct-card__head">
        <span className={`ct-mode ${real ? "is-live" : "is-control"}`}>{real ? "REAL MONEY" : "CONTROL"}</span>
        <span className="ct-card__where">{CONTROL_KIND[c.type] || "The desk"}</span>
        {open ? (
          <span className={`ct-left ${left <= 10 ? "is-low" : ""}`} aria-live="off">
            {left}s
          </span>
        ) : null}
      </header>
      <h3 className="ct-card__title">{card.title}</h3>
      {card.lines && card.lines.length > 0 && (
        <ul className="ct-lines">
          {card.lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
      {card.flags && card.flags.length > 0 && (
        <ul className="ct-flags">
          {card.flags.map((f, i) => (
            <li key={i} className={`is-${f.level}`}>
              {f.text}
            </li>
          ))}
        </ul>
      )}
      {((card.notes && card.notes.length > 0) || (card.defaults && card.defaults.length > 0)) && (
        <ul className="ct-notes">
          {(card.defaults || []).map((d, i) => (
            <li key={`d${i}`}>Not said, so it was worked out: {d}</li>
          ))}
          {(card.notes || []).map((n, i) => (
            <li key={`n${i}`}>{n}</li>
          ))}
        </ul>
      )}
      {open ? (
        <div className="ct-do">
          {full ? (
            <label className="ct-ack">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
              <span>
                {card.confirmText}
                {card.confirmWhy && card.confirmWhy.length ? <small> Full check because {card.confirmWhy.join("; ")}.</small> : null}
              </span>
            </label>
          ) : null}
          <div className="ct-do__btns">
            <button type="button" className={`adm-btn ${real ? "adm-btn--danger" : ""} ct-confirm`} disabled={busy || (full && !ack)} onClick={() => call("confirm", { ack: full ? ack : false }, "confirm")}>
              {busy ? "Doing it…" : "Confirm"}
            </button>
            <button type="button" className="adm-btn adm-btn--ghost" disabled={busy} onClick={() => call("cancel", undefined, "cancel")}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {!open && status !== "waiting" ? (
        <p className={`ct-final is-${status}`} role="status">
          {status === "done" ? card.result || "Done" : CONTROL_FINAL[status] || status}
          {card.failure ? ` — ${card.failure}` : ""}
        </p>
      ) : null}
      {card.link && card.link.href ? (
        <a className="adm-btn adm-btn--ghost adm-btn--sm ct-card__link" href={card.link.href}>
          Open {card.link.label}
        </a>
      ) : null}
    </article>
  );
}

/** An order card or a control card, whichever it is. */
export function ActionCard(props) {
  return props.card && props.card.kind === "control" ? <ControlCard {...props} /> : <OrderCard {...props} />;
}

/** The buttons to the desk's screens a turn offered (open_screen): links, nothing more. */
export function DeskLinks({ links }) {
  if (!links || !links.length) return null;
  return (
    <div className="ct-links" role="group" aria-label="Open a screen">
      {links.map((l) => (
        <a key={l.href} className="adm-btn adm-btn--ghost adm-btn--sm" href={l.href}>
          Open {l.label}
        </a>
      ))}
    </div>
  );
}

/* ============================================================================================ messages */

function Message({ m, last, now, onAsk, onRemember, onDone, onAnalyst = null, onPress = null }) {
  if (m.role === "owner") {
    return (
      <div className="ct-msg ct-msg--me">
        <p>{m.text}</p>
      </div>
    );
  }
  if (m.role === "server") {
    return (
      <div className={`ct-msg ct-msg--server ${m.error ? "is-bad" : ""} ${m.eod ? "is-eod" : ""}`} role={m.error ? "alert" : "status"}>
        <p>{m.text}</p>
        {m.link ? (
          // the model did not answer: what needs no model is still a press away (1 Jan 2027)
          <div className="ct-q__opts">
            {m.error && onPress
              ? PRESSES.map((p) => (
                  <button key={p.action} type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => onPress(p)}>
                    {p.long}…
                  </button>
                ))
              : null}
            <a className="adm-btn adm-btn--sm" href={m.link}>
              Open the manual order panel
            </a>
          </div>
        ) : null}
        {(m.cards || []).map((c) => (
          <ActionCard key={c.id} card={c} now={now} onDone={onDone} />
        ))}
      </div>
    );
  }
  return (
    <div className="ct-msg ct-msg--ai">
      {m.simulated ? <span className="ct-mode is-sim ct-msg__tag">SIMULATED</span> : null}
      {m.text ? <p>{m.text}</p> : null}
      {m.decline && m.decline.text && m.decline.text !== m.text ? <p>{m.decline.text}</p> : null}
      {m.decline ? <p className="ct-decline">Not done here: {REASONS[m.decline.reason] || m.decline.reason}. Nothing was prepared.</p> : null}
      {(m.cards || []).map((c) => (
        <ActionCard key={c.id} card={c} now={now} onDone={onDone} />
      ))}
      <DeskLinks links={m.links} />
      {m.handoff ? (
        <div className="ct-q">
          <p className="ct-decline">That is a question for TradeAI's analyst, not an order.</p>
          {onAnalyst ? (
            <div className="ct-q__opts">
              <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => onAnalyst(m.handoff.question)}>
                Ask the analyst
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      {m.question ? (
        <div className="ct-q">
          {m.question.text && m.question.text !== m.text ? <p>{m.question.text}</p> : null}
          {last && m.question.options && m.question.options.length ? (
            <div className="ct-q__opts" role="group" aria-label="Answers">
              {m.question.options.map((o) => (
                <button key={o} type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => onAsk(o)}>
                  {o}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      {m.offer && m.offer.phrase ? (
        <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm ct-offer" onClick={() => onRemember(m.offer)}>
          Remember “{m.offer.phrase}” = {m.offer.kind === "size" ? `${m.offer.shares} shares` : m.offer.symbol}?
        </button>
      ) : null}
      {m.ms ? (
        <small className="ct-dim ct-msg__ms">
          {(m.ms / 1000).toFixed(1)} s{m.model ? ` · ${m.model}` : ""}
        </small>
      ) : null}
    </div>
  );
}

/* ============================================================================================ panels */

function Settings({ st, onSaved }) {
  const s = st.settings || {};
  const save = async (patch) => {
    try {
      await api(`${BASE}/settings`, { method: "PUT", body: patch });
      onSaved();
    } catch (e) {
      snack(errText(e), { tone: "error", title: "Not saved" });
      onSaved();
    }
  };
  const num = (k, label, o = {}) => (
    <label className="ct-set__row" key={k}>
      <span>{label}</span>
      <input type="number" defaultValue={s[k]} min={o.min} max={o.max} step={o.step || 1} onBlur={(e) => {
        // a box left blank is not 0: the saved figure is put back (28 Dec 2026)
        if (e.target.value.trim() === "") e.target.value = String(s[k]);
        else if (Number(e.target.value) !== s[k]) save({ [k]: Number(e.target.value) });
      }} />
    </label>
  );
  const pick = (k, label, list) => (
    <label className="ct-set__row" key={k}>
      <span>{label}</span>
      <select value={s[k]} onChange={(e) => save({ [k]: e.target.value })}>
        {list.map((x) => (
          <option key={x} value={x}>
            {x}
          </option>
        ))}
      </select>
    </label>
  );
  const flag = (k, label) => (
    <label className="ct-set__row ct-set__check" key={k}>
      <input type="checkbox" checked={Boolean(s[k])} onChange={(e) => save({ [k]: e.target.checked })} />
      <span>{label}</span>
    </label>
  );
  return (
    <section className="ct-panel" aria-label="Chat Trade settings">
      <h3>Settings</h3>
      <h4>The model</h4>
      {pick("provider", "Company (auto = the AI page's default with a key)", ["auto", "anthropic", "openai"])}
      <label className="ct-set__row">
        <span>Model id (empty = the company's default)</span>
        <input type="text" defaultValue={s.model} maxLength={80} onBlur={(e) => e.target.value.trim() !== (s.model || "") && save({ model: e.target.value.trim() })} />
      </label>
      {pick("effort", "Thinking", ["low", "medium", "high"])}
      {num("modelTimeoutSec", "Seconds to wait for the model", { min: 10, max: 120 })}
      <h4>Orders</h4>
      {pick("entryType", "Entries, when no type is said", ["MARKET", "LIMIT"])}
      {pick("exitType", "Exits, when no type is said", ["MARKET", "LIMIT"])}
      {flag("etfs", "Allow ETFs (NSE, intraday)")}
      {flag("fastConfirm", "One press for small, plain orders")}
      {num("fastMax", "One press up to (₹)", { min: 0, max: 500000, step: 1000 })}
      {num("largeValue", "Large order warning above (₹)", { min: 10000, max: 50000000, step: 10000 })}
      {num("cardSeconds", "A card lasts (seconds)", { min: 20, max: 300 })}
      {num("paperCapital", "Paper account (₹)", { min: 10000, max: 100000000, step: 10000 })}
      <h4>Circuit limits</h4>
      {flag("circuitGuard", "Close an open intraday position before a circuit limit")}
      {num("circuitExitPct", "How far before the limit (%)", { min: 0.5, max: 3, step: 0.1 })}
      {pick("circuitSides", "Which limit (trap = only the one that locks the position in)", ["both", "trap"])}
      <h4>End of day</h4>
      {flag("autoSquareOff", "Square off here before Zerodha does")}
      {num("entryCutoffMin", "New entries stop (minutes before Zerodha's square-off)", { min: 5, max: 120 })}
      {num("warnMin", "Warning (minutes before)", { min: 2, max: 60 })}
      {num("squareOffMin", "Square-off here (minutes before)", { min: 1, max: 30 })}
      <p className="ct-dim">
        Today: entries until {st.clock && st.clock.entryCutoff ? st.clock.entryCutoff.clock : "—"}, warning {st.eod ? st.eod.warnAt : "—"}, square-off here from {st.eod ? st.eod.squareOffAt : "—"}, Zerodha's own {st.clock && st.clock.zerodhaSquareOff ? st.clock.zerodhaSquareOff.clock : "—"}.
      </p>
    </section>
  );
}

function Learning({ st, onChanged }) {
  const [items, setItems] = useState(null);
  const load = useCallback(() => {
    api(`${BASE}/learning`)
      .then((d) => setItems(Array.isArray(d && d.items) ? d.items : []))
      .catch(() => setItems([]));
  }, []);
  useEffect(load, [load]);
  const act = async (fn) => {
    try {
      await fn();
    } catch (e) {
      snack(errText(e), { tone: "error" });
    }
    load();
    onChanged();
  };
  const aliases = st.aliases || [];
  return (
    <section className="ct-panel" aria-label="What Chat Trade has learned">
      <h3>Saved names and sizes</h3>
      {aliases.length ? (
        <ul className="ct-list">
          {aliases.map((a) => (
            <li key={a.id}>
              <span>
                “{a.phrase}” = <b>{a.kind === "size" ? `${a.shares} shares` : a.symbol}</b>
              </span>
              <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => act(() => api(`${BASE}/remember/${a.id}`, { method: "DELETE" }))}>
                Forget
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ct-dim">None yet. When the model offers “Remember this?”, a press saves it here.</p>
      )}
      <h3>Corrections</h3>
      <p className="ct-dim">Each edit of a card and each answered question is kept here. A promoted one is shown to the model as an example in every new chat.</p>
      {items === null ? (
        <p className="ct-dim">Reading…</p>
      ) : items.length ? (
        <ul className="ct-list">
          {items.map((x) => (
            <li key={x.id}>
              <span>
                “{x.message}” → <b>{x.meant}</b>
                {x.was ? <small> (the card said: {x.was})</small> : null}
              </span>
              <span className="ct-list__do">
                <button type="button" className={`adm-btn adm-btn--sm ${x.promoted ? "" : "adm-btn--ghost"}`} aria-pressed={Boolean(x.promoted)} onClick={() => act(() => api(`${BASE}/learning/${x.id}/promote`, { method: "POST", body: { on: !x.promoted } }))}>
                  {x.promoted ? "Example ✓" : "Use as example"}
                </button>
                <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => act(() => api(`${BASE}/learning/${x.id}`, { method: "DELETE" }))}>
                  Remove
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ct-dim">No corrections yet.</p>
      )}
    </section>
  );
}

/* ============================================================================================ the screen */

export default function ChatTrade({ onAnalyst = null } = {}) {
  const ask = useDialog();
  const [st, setSt] = useState(null);
  const [stErr, setStErr] = useState("");
  const [chats, setChats] = useState([]);
  const [chat, setChat] = useState(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState(null); // "settings" | "learning" | "chats"
  const [armed, setArmed] = useState(false);
  // a card expires on the ENGINE's clock: the page keeps the difference between it and this device's clock (from status)
  const skew = useRef(0);
  const serverNow = () => Date.now() + skew.current;
  const [now, setNow] = useState(() => Date.now());
  const chatRef = useRef(null);
  chatRef.current = chat;
  const scrollRef = useRef(null);
  const inputRef = useRef(null);

  const loadStatus = useCallback(() => {
    api(`${BASE}/status`)
      .then((d) => {
        if (d && Number.isFinite(d.now)) {
          skew.current = d.now - Date.now();
          setNow(d.now);
        }
        setSt(d);
        setStErr("");
      })
      .catch((e) => setStErr(errText(e)));
  }, []);
  const loadChats = useCallback(() => {
    api(`${BASE}/chats`)
      .then((d) => setChats(Array.isArray(d && d.chats) ? d.chats : []))
      .catch(() => {});
  }, []);
  // 28 Dec 2026: the chat meant to be on screen ("" = a new one). A late read or answer for another chat is not drawn over it.
  const want = useRef("");
  const reads = useRef({ asked: 0, shown: 0 }); // reads can come back out of order: a late one never covers a newer one
  const loadChat = useCallback((id) => {
    if (!id) return Promise.resolve();
    want.current = id;
    const n = (reads.current.asked += 1);
    return api(`${BASE}/chats/${id}`)
      .then((d) => {
        if (!d || !d.chat || want.current !== id || n < reads.current.shown) return;
        reads.current.shown = n;
        setChat(d.chat);
      })
      .catch(() => {});
  }, []);
  // everything the server changes (a card's fill, the end-of-day note, the kill switch) arrives on the "chattrade" topic
  const reloadAll = useCallback(() => {
    loadStatus();
    loadChats();
    if (want.current) loadChat(want.current);
  }, [loadStatus, loadChats, loadChat]);
  useEffect(() => {
    reloadAll();
    const stop = everyVisible(reloadAll, 30000, { topics: ["chattrade"] });
    return () => {
      if (stop) stop();
    };
  }, [reloadAll]);
  // open the latest chat once, so a card waiting there is in front of the owner
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || !chats.length) return;
    opened.current = true;
    if (!chatRef.current) loadChat(chats[0].id);
  }, [chats, loadChat]);

  const msgs = useMemo(() => (chat && chat.messages) || [], [chat]);
  const waiting = msgs.some((m) => (m.cards || []).some((c) => c.status === "waiting"));
  useEffect(() => {
    if (!waiting) return undefined;
    const t = setInterval(() => setNow(Date.now() + skew.current), 1000);
    return () => clearInterval(t);
  }, [waiting]);
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs.length]);
  useEffect(() => {
    if (!armed) return undefined;
    const t = setTimeout(() => setArmed(false), 6000);
    return () => clearTimeout(t);
  }, [armed]);

  const send = async (words, action = "") => {
    const t = String(words || "").trim();
    if (!t || busy) return;
    const from = (chatRef.current && chatRef.current.id) || "";
    want.current = from; // written in the chat on screen, not in one still being opened
    setBusy(true);
    setText("");
    // the owner's words are on screen at once; the server's copy replaces them
    setChat((c) => ({ ...(c || { id: "", title: t, messages: [] }), messages: [...((c && c.messages) || []), { id: `local${Date.now()}`, role: "owner", text: t, at: new Date().toISOString() }] }));
    try {
      const d = await api(`${BASE}/message`, { method: "POST", body: { chatId: from, ...(action ? { action } : { text: t }) } });
      if (d && d.chat && want.current === from) {
        want.current = d.chat.id;
        reads.current.shown = reads.current.asked += 1;
        setChat(d.chat);
      }
      setNow(serverNow());
      loadChats();
    } catch (e) {
      snack(errText(e), { tone: "error", title: "Not answered" });
      if (!action) setText(t);
      if (want.current !== from) return; // another chat is open now: it stays as it is
      if (from) loadChat(from);
      else setChat(null);
    } finally {
      setBusy(false);
      setTimeout(() => inputRef.current && inputRef.current.focus(), 0);
    }
  };
  const fresh = () => {
    want.current = "";
    setChat(null);
    setPanel(null);
    setTimeout(() => inputRef.current && inputRef.current.focus(), 0);
  };
  const remember = async (offer) => {
    try {
      await api(`${BASE}/remember`, { method: "POST", body: offer });
      snack(`Saved: “${offer.phrase}” = ${offer.kind === "size" ? `${offer.shares} shares` : offer.symbol}.`, { tone: "ok" });
      loadStatus();
    } catch (e) {
      snack(errText(e), { tone: "error", title: "Not saved" });
    }
  };
  const kill = async () => {
    if (!armed) {
      setArmed(true);
      return;
    }
    setArmed(false);
    try {
      const r = await api(`${BASE}/kill`, { method: "POST", body: { confirm: "KILL" } });
      snack(r && r.text ? r.text : "Kill switch pressed.", { tone: "warn", title: "Kill switch", ms: 0 });
    } catch (e) {
      snack(errText(e), { tone: "error", title: "Kill switch failed — check Kite now", ms: 0 });
    }
    reloadAll();
  };
  const unlock = async () => {
    const yes = await ask({ tone: "danger", title: "Unlock chat ordering today?", body: "The kill switch locked new positions from chat until the next session. Unlocking lets chat open positions again today.", confirmText: "Unlock", cancelText: "Keep it locked" });
    if (!yes) return;
    try {
      setSt(await api(`${BASE}/unlock`, { method: "POST", body: { confirm: "UNLOCK" } }));
    } catch (e) {
      snack(errText(e), { tone: "error" });
    }
  };
  const skip = async () => {
    try {
      setSt(await api(`${BASE}/eod/skip`, { method: "POST" }));
      snack("Today's square-off here is skipped: Zerodha squares off open intraday positions itself.", { tone: "info" });
    } catch (e) {
      snack(errText(e), { tone: "error" });
    }
  };

  const live = Boolean(st && st.mode === "live");
  const model = st && st.model;
  const down = Boolean(model && (!model.ready || model.down));
  const clock = st && st.clock;
  const lastAi = msgs.map((m) => m.role).lastIndexOf("assistant");
  const lastOwner = msgs.map((m) => m.role).lastIndexOf("owner");

  return (
    <div className={`ct ${live ? "is-live" : "is-sim"}`}>
      <div className="ct-bar" role="region" aria-label="Chat Trade status">
        <span className={`ct-mode ${live ? "is-live" : "is-sim"}`} data-tip={live ? "The Trading switch is ON: a confirmed card goes to Zerodha" : "The Trading switch is OFF: cards go to the paper book"}>
          {st ? (live ? "LIVE · Zerodha" : "SIMULATED · paper") : "…"}
        </span>
        {clock ? <span className="ct-chip">{PHASE[clock.phase] || clock.phase}</span> : null}
        {st && st.locked ? <span className="ct-chip is-bad">Locked by the kill switch</span> : null}
        <span className="ct-grow" />
        <button type="button" className={`adm-btn adm-btn--sm adm-btn--ghost ${panel === "chats" ? "is-on" : ""}`} aria-pressed={panel === "chats"} onClick={() => setPanel(panel === "chats" ? null : "chats")}>
          Chats
        </button>
        <button type="button" className={`adm-btn adm-btn--sm adm-btn--ghost ${panel === "learning" ? "is-on" : ""}`} aria-pressed={panel === "learning"} onClick={() => setPanel(panel === "learning" ? null : "learning")}>
          Learned
        </button>
        <button type="button" className={`adm-btn adm-btn--sm adm-btn--ghost ${panel === "settings" ? "is-on" : ""}`} aria-pressed={panel === "settings"} onClick={() => setPanel(panel === "settings" ? null : "settings")}>
          Settings
        </button>
        <button type="button" className={`adm-btn adm-btn--sm adm-btn--danger ct-kill ${armed ? "is-armed" : ""}`} onClick={kill} aria-label={armed ? "Press again: cancel every intraday order and close every intraday position" : "Kill switch"}>
          {armed ? "Press again to close everything" : "Kill switch"}
        </button>
      </div>

      {stErr ? <p className="ct-banner is-bad">{stErr}</p> : null}
      {down ? (
        <p className="ct-banner is-bad" role="alert">
          Chat ordering is unavailable: {model.ready ? `the model failed (${model.lastError || "no answer"}).` : String(model.reason || "the model is not set up").replace(/\.?$/, ".")} It never guesses an order on its own.{" "}
          <a href={(st && st.panel) || PANEL}>Use the manual order panel</a>.
        </p>
      ) : null}
      {st && st.locked ? (
        <p className="ct-banner is-bad">
          The kill switch locked new positions from chat until the next session (exits, changes and cancels still work).{" "}
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={unlock}>
            Unlock…
          </button>
        </p>
      ) : null}
      {st && st.eod && st.eod.auto && clock && clock.tradingDay && !st.eod.done && !st.eod.skipped && (clock.phase === "exits_only" || st.eod.warned) ? (
        <p className="ct-banner is-warn">
          Open intraday positions are squared off here from {st.eod.squareOffAt}
          {st.guardian === "live" ? " (the Risk Guardian, Live, does it itself)" : ""}.{" "}
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={skip}>
            Skip today
          </button>
        </p>
      ) : null}

      <div className="ct-scroll" ref={scrollRef}>
        {panel === "settings" && st ? <Settings st={st} onSaved={loadStatus} /> : null}
        {panel === "learning" && st ? <Learning st={st} onChanged={loadStatus} /> : null}
        {panel === "chats" ? (
          <section className="ct-panel" aria-label="Chat Trade conversations">
            <h3>Conversations</h3>
            <button type="button" className="adm-btn adm-btn--sm" onClick={fresh}>
              New conversation
            </button>
            {chats.length ? (
              <ul className="ct-list">
                {chats.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      className={`ct-chatlink ${chat && chat.id === c.id ? "is-on" : ""}`}
                      onClick={() => {
                        loadChat(c.id);
                        setPanel(null);
                      }}
                    >
                      <span>{c.title}</span>
                      <small>{new Date(c.updatedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="ct-dim">No conversations yet.</p>
            )}
          </section>
        ) : null}
        {!panel && (
          <div className="ct-thread">
            {!msgs.length ? (
              <div className="ct-hello">
                <p>
                  Type an NSE intraday order in your own words: English, Hindi or Hinglish. Nothing is sent until you press <b>Confirm</b> on its card.
                </p>
                <ul className="ct-hello__eg">
                  {["buy 10 SBI at market", "short 20 infy at 1510 with stop 1530", "TCS ke 5 share 3400 pe lo"].map((t) => (
                    <li key={t}>
                      <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => setText(t)}>
                        {t}
                      </button>
                    </li>
                  ))}
                  {PRESSES.map((p) => (
                    <li key={p.action}>
                      <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={busy} onClick={() => send(p.long, p.action)}>
                        {p.long}…
                      </button>
                    </li>
                  ))}
                </ul>
                {live ? null : <p className="ct-dim">The Trading switch is OFF: every card is SIMULATED in the paper book.</p>}
              </div>
            ) : (
              msgs.map((m, i) => <Message key={m.id || i} m={m} last={i === lastAi && lastAi > lastOwner} now={now} onAsk={send} onRemember={remember} onDone={reloadAll} onAnalyst={onAnalyst} onPress={i === msgs.length - 1 && !busy ? (p) => send(p.long, p.action) : null} />)
            )}
            {busy ? (
              <p className="ct-dim ct-working" role="status">
                Reading your words and checking the order…
              </p>
            ) : null}
          </div>
        )}
      </div>

      <form
        className="ct-comp"
        onSubmit={(e) => {
          e.preventDefault();
          send(text);
        }}
      >
        <textarea
          ref={inputRef}
          value={text}
          rows={2}
          maxLength={1500}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send(text);
            }
          }}
          placeholder={live ? "Type an order" : "Type an order (SIMULATED)"}
          aria-label="Your instruction"
          disabled={busy}
        />
        <button type="submit" className="adm-btn" disabled={busy || !text.trim()}>
          {busy ? "…" : "Send"}
        </button>
      </form>
      <p className="ct-foot ct-dim">
        NSE intraday (MIS) only. TradeAI can misread: read the card before you press.
      </p>
    </div>
  );
}
