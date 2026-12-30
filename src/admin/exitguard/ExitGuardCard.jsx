// The Exit Guard's own card on the Positions page (5 Dec 2026): its switch and settings, what it is watching right now and
// how close each position is to a proposal, and its record — every proposal, your answer, and what the price did in the
// fifteen minutes after (so "was exiting there right?" is counted, not claimed).
//
// The settings are saved the moment one is changed. Nothing here can send an order: the only way to one is the popup's
// "Approve exit" (ExitGuard.jsx).

import React, { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { everyVisible } from "../visible";
import { snack } from "../ux/snack";
import { URL, rs } from "./ExitGuard";
import "./exitguard.css";

const time = (ms) => (ms ? new Date(ms).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "");
const END = { filled: "Exit done", part: "Partly filled", unfilled: "Not filled", dismissed: "Not now", expired: "Expired", withdrawn: "Withdrawn", rejected: "Rejected", failed: "Not sent", unknown: "Not confirmed", live: "Waiting", working: "At Zerodha", placing: "Sending" };
const WHY_NOT = { no_quote: "no live bid/offer", not_a_profit: "not in net profit", too_small: "profit under your minimum", muted: "quiet after your answer", no_price: "no price yet" };

function standing(w) {
  if (w.muted) return "Quiet after your answer";
  if (!w.armed) return `Watching: not yet a run worth protecting`;
  if (w.blocked && w.blocked !== "muted") return `Armed, but ${WHY_NOT[w.blocked] || w.blocked}`;
  if (w.pull < w.need) return "Armed: waiting for a turn";
  return w.score >= w.wanted ? "Turn confirmed" : `Turning: ${w.score} of ${w.wanted} confirmations`;
}

export default function ExitGuardCard() {
  const [g, setG] = useState(null);
  const [rec, setRec] = useState(null);
  const [saving, setSaving] = useState(false);

  const read = useCallback(() => {
    api(URL)
      .then(setG)
      .catch(() => {});
    api(`${URL}/record?limit=8`)
      .then(setRec)
      .catch(() => {});
  }, []);
  useEffect(() => {
    read();
    const stop = everyVisible(read, 5000, { topics: ["exitguard", "trading"] });
    return () => stop && stop();
  }, [read]);

  const save = async (patch) => {
    setSaving(true);
    try {
      const d = await api(`${URL}/settings`, { method: "PUT", body: patch });
      setG((x) => (x ? { ...x, settings: d.settings } : x));
      snack("Exit Guard: saved.", { tone: "ok" });
      read();
    } catch (e) {
      snack(e.message || "That could not be saved.", { tone: "error" });
    }
    setSaving(false);
  };

  if (!g) return null;
  const s = g.settings;
  const st = (rec && rec.stats) || null;
  const stateWord = !s.enabled ? "Off" : g.active ? `On · ${g.watching.length} position${g.watching.length === 1 ? "" : "s"} watched` : "Standing by";
  return (
    <section className="an-card tr-card xgc" aria-labelledby="xgc-h">
      <header className="xgc__head">
        <h2 id="xgc-h">Exit Guard</h2>
        <span className={`xgc__state${s.enabled && g.active ? " is-on" : ""}`} role="status">
          {stateWord}
        </span>
      </header>
      <p className="xgc__lead">When a position in profit turns back, a popup proposes closing it with a limit order. An order is sent only when you press Approve in the popup, and only while Trading is ON. It never opens a position and never sells at a net loss after charges.</p>
      {s.enabled && !g.active && g.why && <p className="xgc__why">{g.why}</p>}

      <details className="tr-fold" open={!s.enabled}>
      <summary>
        Settings: {s.sensitivity} · from {rs(s.minProfit)} net · {s.approveSecs} s to answer
      </summary>
      <div className="xgc__form">
        <label className="xgc__check">
          <input type="checkbox" checked={s.enabled} disabled={saving} onChange={(e) => save({ enabled: e.target.checked })} /> Exit Guard on
        </label>
        <label>
          How early it speaks
          <select value={s.sensitivity} disabled={saving} onChange={(e) => save({ sensitivity: e.target.value })}>
            <option value="early">Early</option>
            <option value="balanced">Balanced</option>
            <option value="patient">Patient</option>
          </select>
        </label>
        <label>
          Smallest net profit worth a popup (₹)
          <input type="number" min="0" step="50" defaultValue={s.minProfit} key={`mp-${s.minProfit}`} disabled={saving} onBlur={(e) => Number(e.target.value) !== s.minProfit && save({ minProfit: e.target.value })} />
        </label>
        <label>
          Seconds to answer (30 to 180)
          <input type="number" min="30" max="180" step="10" defaultValue={s.approveSecs} key={`as-${s.approveSecs}`} disabled={saving} onBlur={(e) => Number(e.target.value) !== s.approveSecs && save({ approveSecs: e.target.value })} />
        </label>
        <label>
          Quiet after “Not now” (minutes)
          <input type="number" min="1" max="30" step="1" defaultValue={s.snoozeMins} key={`sn-${s.snoozeMins}`} disabled={saving} onBlur={(e) => Number(e.target.value) !== s.snoozeMins && save({ snoozeMins: e.target.value })} />
        </label>
        <label className="xgc__check">
          <input type="checkbox" checked={s.sound} disabled={saving} onChange={(e) => save({ sound: e.target.checked })} /> Sound when it proposes
        </label>
      </div>
      <p className="xgc__hint">
        <strong>Early</strong> speaks on the smallest pullback with 1 confirmation. <strong>Balanced</strong> waits for 2. <strong>Patient</strong> waits for a larger pullback and 3, so it speaks later and less often. Each change is saved at once.
      </p>
      </details>

      {g.watching.length > 0 && (
        <>
          <h3 className="xgc__sub">Watching now</h3>
          <div className="xgc__scroll">
            <table>
              <thead>
                <tr>
                  <th>Stock</th>
                  <th className="is-num">Best</th>
                  <th className="is-num">Run</th>
                  <th className="is-num">Come back / needed</th>
                  <th className="is-num">Floor</th>
                  <th>Standing</th>
                </tr>
              </thead>
              <tbody>
                {g.watching.map((w) => (
                  <tr key={w.key}>
                    <td data-label="Stock">
                      {w.symbol} · {w.side} {w.qty}
                    </td>
                    <td className="is-num" data-label="Best">
                      {rs(w.best)}
                    </td>
                    <td className="is-num" data-label="Run">
                      {rs(w.run)}
                    </td>
                    <td className="is-num" data-label="Come back / needed">
                      {rs(Math.max(0, w.pull))} / {rs(w.need)}
                    </td>
                    <td className="is-num" data-label="Floor">
                      {rs(w.floor)}
                    </td>
                    <td data-label="Standing">{standing(w)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {st && st.proposed > 0 && (
        <>
          <h3 className="xgc__sub">Its record so far</h3>
          <dl className="xgc__stats">
            <div>
              <dt>Proposed</dt>
              <dd>
                {st.proposed}
                <small>
                  {st.approved} approved · {st.notNow} not now · {st.expired} expired · {st.withdrawn} withdrawn
                </small>
              </dd>
            </div>
            <div>
              <dt>Net profit booked through it</dt>
              <dd className={st.booked >= 0 ? "is-up" : "is-down"}>{rs(st.booked)}</dd>
            </div>
            <div>
              <dt>Exits checked 15 minutes later</dt>
              <dd>
                {st.exits.scored ? `${st.exits.right} of ${st.exits.scored} right` : "None yet"}
                {st.exits.scored > 0 && <small>net {rs(st.exits.saved)} kept by exiting</small>}
              </dd>
            </div>
            <div>
              <dt>“Not now” checked 15 minutes later</dt>
              <dd>
                {st.waits.scored ? `${st.waits.right} of ${st.waits.scored} right` : "None yet"}
                {st.waits.scored > 0 && <small>{st.waits.cost > 0 ? `waiting cost ${rs(st.waits.cost)}` : `waiting gained ${rs(-st.waits.cost)}`}</small>}
              </dd>
            </div>
          </dl>
          <div className="xgc__scroll">
            <table>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Stock</th>
                  <th className="is-num">Proposed at</th>
                  <th>What happened</th>
                  <th className="is-num">Net booked</th>
                  <th>15 minutes later</th>
                </tr>
              </thead>
              <tbody>
                {rec.proposals.map((p) => (
                  <tr key={p.id}>
                    <td data-label="When">{time(p.createdAt)}</td>
                    <td data-label="Stock">
                      {p.symbol} · {p.side} {p.qty}
                    </td>
                    <td className="is-num" data-label="Proposed at">
                      {rs(p.price && (p.price.first || p.price.limit))}
                    </td>
                    <td data-label="What happened">{END[p.state] || p.state}</td>
                    <td className={`is-num${p.result ? (p.result.net >= 0 ? " is-up" : " is-down") : ""}`} data-label="Net booked">
                      {p.result ? rs(p.result.net) : "Nothing booked"}
                    </td>
                    <td data-label="15 minutes later">{p.outcome ? `${rs(p.outcome.after15)}: ${p.outcome.verdict === "exit-better" ? "exiting was better" : p.outcome.verdict === "wait-better" ? "waiting was better" : "the same"}` : "Not checked yet"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
