// The Loss Shield on the Positions screen (27 Dec 2026) — server/trading/lossshield.js.
//
// One panel that answers "how much can today still cost me?": the room left before the day's limit, the week's, the most
// one trade may lose, and the run of losing trades. The server enforces all of it on real orders: it refuses a NEW position
// that breaks a limit, and offers a losing one for closing in the Exit Guard's popup (an order goes only on your press).
// This file shows it and lets you set it. It reads nothing itself: the risk guard's own read carries the shield's figures
// (one poll for the screen, not two). The room left moves with every tick: today's P&L comes from the live book the
// header already shows (liveBook.js), so the bars are never a poll behind the price. Only the bars are redrawn by a tick.

import React, { useState } from "react";
import { api } from "../../api";
import { Alert } from "../../ui";
import { num } from "../analyzer/format";
import { useLiveBook } from "./liveBook";

const money = (x) => `₹${num(Math.abs(x || 0), 0)}`;
const clock = (ms) => new Date(ms).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
const isNum = (x) => typeof x === "number" && Number.isFinite(x);

/** A limit as a bar that DRAINS: full is all the room, empty is the limit reached. The figure beside it is exact. */
function Room({ label, left, limit, text, tip }) {
  const pct = limit > 0 ? Math.min(100, Math.max(0, (left / limit) * 100)) : 0;
  const tone = pct <= 25 ? "is-danger" : pct <= 50 ? "is-warn" : "";
  return (
    <div className={`rg-gauge ls-room ${tone}`} data-tip={tip}>
      <div className="rg-gauge__top">
        <span>{label}</span>
        <b>{text}</b>
      </div>
      <div className="rg-gauge__bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label={`${label}: ${Math.round(pct)}% of the room left`}>
        <i style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

const Fact = ({ label, text, note, tone = "", tip }) => (
  <div className={`rg-gauge ls-fact ${tone}`} data-tip={tip}>
    <div className="rg-gauge__top">
      <span>{label}</span>
      <b>{text}</b>
    </div>
    {note ? <small className="ls-note">{note}</small> : null}
  </div>
);

/**
 * The server's standing with today's P&L of THIS moment (the live book's), so the room left is never a poll old.
 * The limits, the run of losses and the lock stay the server's. Pure.
 */
export function liveStanding(s, book) {
  if (!s || !s.day || !book || !book.available || !isNum(book.day)) return s;
  // 28 Dec 2026: the server counts the day after the charges of the orders already done (when that limit is on); so does this,
  // or a price tick would give back room the server has already taken away
  const pnl = Math.round(book.day - (isNum(s.charges) ? s.charges : 0));
  if (pnl === Math.round(s.day.pnl)) return s;
  const dayLoss = Math.max(0, -pnl);
  const day = { ...s.day, pnl, loss: dayLoss, left: isNum(s.day.limit) ? Math.max(0, s.day.limit - dayLoss) : s.day.left };
  let week = s.week;
  if (week && isNum(week.pnl)) {
    const weekLoss = Math.max(0, -(week.pnl - s.day.pnl + pnl));
    week = { ...week, loss: weekLoss, left: isNum(week.limit) ? Math.max(0, week.limit - weekLoss) : week.left };
  }
  return { ...s, day, week };
}

/** The gauges. Its own component, so a tick redraws these few figures and nothing else of the panel. */
function Rooms({ standing, c, cooling }) {
  const s = liveStanding(standing, useLiveBook());
  return (
    <div className="rg__gauges">
      {isNum(s.day.limit) ? (
        <Room label="Room left today" left={s.day.left} limit={s.day.limit} text={`${money(s.day.left)} of ${money(s.day.limit)}`} tip={`Today’s loss so far is ${money(s.day.loss)} (${c.afterCharges ? `the header’s P&L less ${money(s.charges)} of charges on the orders already done` : "the header’s P&L, before charges"}). At ${money(s.day.limit)}, ${c.dayLossPct}% of your capital, new positions stop until tomorrow.`} />
      ) : (
        <Fact label="Room left today" text="—" note={c.dayLossPct > 0 ? "waiting for your capital from Zerodha" : "no limit set for a day"} />
      )}
      {isNum(s.week.limit) && isNum(s.week.left) ? (
        <Room label="Room left this week" left={s.week.left} limit={s.week.limit} text={`${money(s.week.left)} of ${money(s.week.limit)}`} tip={`This week’s loss so far is ${money(s.week.loss)}. At ${money(s.week.limit)}, ${c.weekLossPct}% of your capital, new positions stop until Monday.`} />
      ) : null}
      <Fact
        label="One trade may lose"
        text={isNum(s.trade.cap) ? money(Math.min(s.trade.cap, isNum(s.day.left) ? s.day.left : s.trade.cap)) : "—"}
        note={isNum(s.trade.cap) ? `at its stop: ${c.tradeLossPct}% of capital, never over today’s room` : c.tradeLossPct > 0 ? "waiting for your capital from Zerodha" : "no limit set for one trade"}
        tip={`An order whose loss at its stop would be larger is refused, and the ticket says the size that fits. With no stop named the loss is measured ${c.assumedStopPct}% from the price.`}
      />
      <Fact
        label="Losing trades in a row"
        text={c.streak > 0 ? `${s.streak.count} of ${c.streak}` : `${s.streak.count}`}
        note={cooling ? `no new position until ${clock(s.streak.coolUntil)}` : c.streak > 0 ? `at ${c.streak}, a ${c.coolMin}-minute pause` : "no pause set"}
        tone={cooling ? "is-danger" : c.streak > 0 && s.streak.count === c.streak - 1 ? "is-warn" : ""}
        tip="Counted from today’s closed trades, after charges. The trade taken straight after a run of losses is the one most often taken to win it back."
      />
      {s.trades ? (
        <Fact
          label="Intraday trades today"
          text={c.tradesPerDay > 0 ? `${s.trades.count} of ${c.tradesPerDay}` : `${s.trades.count}`}
          note={c.tradesPerDay > 0 ? (s.trades.full ? "no new intraday position until tomorrow" : "then no more until tomorrow") : "no limit set"}
          tone={s.trades.full ? "is-danger" : c.tradesPerDay > 1 && s.trades.count === c.tradesPerDay - 1 ? "is-warn" : ""}
          tip="Intraday positions opened today, closed or still open. Every trade pays its charges whether it wins or not. Closing is never refused."
        />
      ) : null}
    </div>
  );
}

const PCT = [
  ["dayLossPct", "Stop new trades when the day is down (%)", 0.25],
  ["weekLossPct", "Stop new trades when the week is down (%)", 0.5],
  ["tradeLossPct", "The most one trade may lose (%)", 0.25],
];

// 28 Dec 2026: a box left blank. The server skips a blank, so a cleared limit used to be reported as saved and stayed in force.
const BLANK_IS_OFF = { dayLossPct: "the day’s limit", weekLossPct: "the week’s limit", tradeLossPct: "the limit for one trade", streak: "the pause after losing trades", circuitPct: "the distance from a circuit limit", tradesPerDay: "the trades of a day", costPct: "the share charges may take", sectorMax: "the positions in one sector", sectorLossPct: "the loss of one sector", corrMax: "stocks that move together" };
const NEEDED = { assumedStopPct: "how far from the price to measure a trade with no stop", coolMin: "how many minutes a pause lasts" }; // these two cannot be 0
const isBlank = (v) => v === "" || v === null || v === undefined;

export default function LossShield({ data, onSaved, say }) {
  const [form, setForm] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  if (!data || !data.config) return null;
  const c = data.config;
  const s = data.standing;
  const lock = data.lock || (s && (s.lock || s.breach)) || null;
  const cooling = Boolean(s && s.streak && s.streak.cooling);
  const capital = s && isNum(s.capital) ? s.capital : c.capital > 0 ? c.capital : null;
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const rupees = (pct) => (capital && Number(pct) > 0 ? `= ${money((capital * Number(pct)) / 100)}` : Number(pct) > 0 ? "" : "off");
  const offWord = (v) => (Number(v) > 0 ? null : <small className="ls-note">off</small>);

  const save = async (e) => {
    e.preventDefault();
    const missing = Object.keys(NEEDED).find((k) => isBlank(form[k]));
    if (missing) return setErr(`Not saved: enter ${NEEDED[missing]}. This box cannot be left blank.`);
    const figures = { capital: isBlank(form.capital) ? 0 : form.capital }; // blank or 0: this morning's margin
    for (const k of Object.keys(BLANK_IS_OFF)) figures[k] = isBlank(form[k]) ? 0 : form[k];
    setBusy(true);
    setErr("");
    try {
      const r = await api("/api/admin/trading/shield", { method: "PUT", body: { ...form, ...figures, enabled: Boolean(form.enabled), exits: Boolean(form.exits), noAddToLoser: Boolean(form.noAddToLoser), countOpen: Boolean(form.countOpen), afterCharges: Boolean(form.afterCharges) } });
      setForm(null);
      if (onSaved) onSaved();
      // what is in force now, from the server's own answer: nothing is called saved when nothing changed
      const now = r && r.config;
      const same = Boolean(now) && Object.keys(now).every((k) => now[k] === c[k]);
      const off = now ? Object.keys(BLANK_IS_OFF).filter((k) => !(now[k] > 0)) : [];
      if (say) say(same ? "No limit was changed." : `Loss Shield limits saved.${off.length ? ` Switched off (0): ${off.map((k) => BLANK_IS_OFF[k]).join(", ")}.` : ""}`, same ? "info" : "ok");
    } catch (x) {
      setErr(x.message);
    }
    setBusy(false);
  };

  const state = !c.enabled ? "Off" : lock ? `No new positions ${lock.kind === "week" ? "until Monday" : "until tomorrow"}` : cooling ? `Paused until ${clock(s.streak.coolUntil)}` : "On";
  return (
    <section className={`an-card rg ls ${lock ? "is-locked" : c.enabled ? "is-on" : ""}`} aria-label="Loss Shield">
      <header className="rg__head">
        <div>
          <h3>
            Loss Shield <span className={`ls-chip ${!c.enabled ? "" : lock || cooling ? "is-hold" : "is-on"}`}>{state}</span>
          </h3>
          <p>
            {c.enabled
              ? "Refuses a new position that breaks a limit below, and offers a losing one for closing in a popup. Nothing is sent until you approve; a way out is never blocked."
              : "Off. No limit below is in force: a new position is not checked against them, and a losing one is not offered for closing."}
          </p>
        </div>
        <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => setForm(form ? null : { ...c, capital: c.capital || "" })} aria-expanded={Boolean(form)}>
          {form ? "Close" : c.enabled ? "Limits" : "Switch on"}
        </button>
      </header>

      {c.enabled && lock && (
        <p className="rg__lock" role="status">
          <b>New positions are stopped {lock.kind === "week" ? "until Monday" : "until tomorrow"}.</b> {lock.reason} You can still close, cancel and move stops.
        </p>
      )}

      {c.enabled && s && <Rooms standing={s} c={c} cooling={cooling} />}
      {c.enabled && s && (
        <details className="tr-fold">
          <summary>What is measured and checked</summary>
          {capital ? `Measured against ${money(capital)} (${c.capital > 0 ? "the capital you set" : "this morning’s available margin"}).` : "Your capital has not been read from Zerodha yet: the limits that are a share of it start once it is."}
          {c.noAddToLoser ? " No adding to a losing position." : ""}
          {c.circuitPct > 0 ? ` No position within ${c.circuitPct}% of a circuit limit that could lock it in.` : ""}
          {c.costPct > 0 ? ` No intraday entry whose charges are ${c.costPct}% or more of what it risks at its stop.` : ""}
          {c.sectorMax > 0 ? ` At most ${c.sectorMax} intraday position${c.sectorMax === 1 ? "" : "s"} the same way in one sector${c.sectorLossPct > 0 ? `, losing ${c.sectorLossPct}% of capital at most together at their stops` : ""}.` : ""}
          {c.corrMax > 0 ? ` No third position the same way in a stock whose daily moves match one you hold by ${c.corrMax} or more (1 is always together).` : ""}
          {c.exits ? " A losing position over a limit is offered for closing in a popup." : " Closing popups are off."}
        </details>
      )}
      {c.enabled && !s && <p className="vd-note">Connect Zerodha to see today’s room against these limits.</p>}

      {form && (
        <form className="rg__form" onSubmit={save}>
          <label className="tr-check">
            <input type="checkbox" checked={Boolean(form.enabled)} onChange={set("enabled")} /> Loss Shield on
          </label>
          <label className="tr-check">
            <input type="checkbox" checked={Boolean(form.exits)} onChange={set("exits")} /> Offer a losing position for closing in a popup
          </label>
          <label className="tr-check">
            <input type="checkbox" checked={Boolean(form.noAddToLoser)} onChange={set("noAddToLoser")} /> No adding to a losing position
          </label>
          <label className="tr-check">
            <input type="checkbox" checked={Boolean(form.countOpen)} onChange={set("countOpen")} /> Keep room for what open positions can still lose
          </label>
          <label className="tr-check">
            <input type="checkbox" checked={Boolean(form.afterCharges)} onChange={set("afterCharges")} /> Count today’s charges in the day’s loss
          </label>
          <label className="tr-field">
            <span>Capital to measure against (₹)</span>
            <input type="number" min="0" step="any" value={form.capital} onChange={set("capital")} placeholder="this morning’s margin" />
          </label>
          {PCT.map(([k, label, step]) => (
            <label className="tr-field" key={k}>
              <span>{label}</span>
              <input type="number" min="0" step={step} value={form[k]} onChange={set(k)} />
              <small className="ls-note">{rupees(form[k])}</small>
            </label>
          ))}
          <label className="tr-field">
            <span>With no stop named, measure the loss this far from the price (%)</span>
            <input type="number" min="0.25" step="0.25" value={form.assumedStopPct} onChange={set("assumedStopPct")} />
          </label>
          <label className="tr-field">
            <span>Pause after this many losing trades in a row</span>
            <input type="number" min="0" step="1" value={form.streak} onChange={set("streak")} />
            {offWord(form.streak)}
          </label>
          <label className="tr-field">
            <span>Pause for (minutes)</span>
            <input type="number" min="5" step="5" value={form.coolMin} onChange={set("coolMin")} />
          </label>
          <label className="tr-field">
            <span>Keep this far from a circuit limit (%)</span>
            <input type="number" min="0" step="0.5" value={form.circuitPct} onChange={set("circuitPct")} />
            {offWord(form.circuitPct)}
          </label>
          <label className="tr-field">
            <span>New intraday trades allowed in a day</span>
            <input type="number" min="0" step="1" value={form.tradesPerDay} onChange={set("tradesPerDay")} />
            {offWord(form.tradesPerDay)}
          </label>
          <label className="tr-field">
            <span>Refuse an entry when charges are this much of its risk (%)</span>
            <input type="number" min="0" step="5" value={form.costPct} onChange={set("costPct")} />
            {offWord(form.costPct)}
          </label>
          <label className="tr-field">
            <span>Positions allowed the same way in one sector</span>
            <input type="number" min="0" step="1" value={form.sectorMax} onChange={set("sectorMax")} />
            {offWord(form.sectorMax)}
          </label>
          <label className="tr-field">
            <span>The most one sector may lose, the same way (%)</span>
            <input type="number" min="0" step="0.25" value={form.sectorLossPct} onChange={set("sectorLossPct")} />
            <small className="ls-note">{rupees(form.sectorLossPct)}</small>
          </label>
          <label className="tr-field">
            <span>No third position that moves with one you hold (match, 0 to 0.95)</span>
            <input type="number" min="0" max="0.95" step="0.05" value={form.corrMax} onChange={set("corrMax")} />
            {offWord(form.corrMax)}
          </label>
          <button type="submit" className="adm-btn adm-btn--solid adm-btn--sm" disabled={busy}>
            Save limits
          </button>
          <p className="vd-note">0, or a box left blank, switches one limit off. While new positions are stopped or paused, limits can be tightened but not loosened. A limit is not a promise: a market that gaps or a stock locked at its circuit can lose more than any limit.</p>
        </form>
      )}
      <Alert>{err}</Alert>
    </section>
  );
}
