// Risk Guardian · three of the card's tabs:
//   Per stock  the weekly walk-forward calibration: the adaptive trail beside a plain fixed-percentage trail, out of sample
//   Record     closed trades, what each shadow model would have done with them, and the days
//   Audit log  every stop placed or moved and every square-off, each with its reason, on a chain that shows tampering
// Every figure here is read from the server's own records. Nothing on these tabs sends an order.

import React, { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { everyVisible } from "../visible";
import { snack } from "../ux/snack";
import { URL, dayWord, isNum, pc, rs, signed, stamp, tone } from "./guardianFormat";

const ratio = (x) => (isNum(x) ? x.toFixed(2) : "—");
const share = (x) => (isNum(x) ? `${Math.round(x * 100)}%` : "—");

function useRead(path, ms, topics) {
  const [d, setD] = useState(null);
  const read = useCallback(
    () =>
      api(path)
        .then(setD)
        .catch(() => {}),
    [path]
  );
  useEffect(() => {
    read();
    const stop = everyVisible(read, ms, { topics });
    return () => stop && stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read, ms]);
  return [d, read];
}

/* ------------------------------------------------------------------ per stock */

function Versus({ a, b, get, fmt = (x) => x, better = "high" }) {
  const x = get(a);
  const y = get(b);
  const win = isNum(x) && isNum(y) && x !== y ? (better === "high" ? x > y : x < y) : null;
  return (
    <>
      <b className={win === true ? "is-up" : win === false ? "is-down" : ""}>{fmt(x)}</b> <small>against {fmt(y)}</small>
    </>
  );
}

export function GuardianCalibration({ g }) {
  const [d, read] = useRead(`${URL}/calibration`, 6000, ["riskguardian"]);
  const [busy, setBusy] = useState(false);
  if (!d) return <p className="gdn-quiet">Reading the calibration.</p>;
  const st = d.status;
  const rep = d.report;
  const run = async () => {
    setBusy(true);
    try {
      await api(`${URL}/calibration/run`, { method: "POST", body: {} });
      snack("Calibration started. It reads stored bars only and runs in the background.", { tone: "ok" });
      await read();
    } catch (e) {
      snack(e.message || "The calibration could not be started.", { tone: "error" });
    }
    setBusy(false);
  };
  const simple = (r) => (r.versus === "fixed 0.5%" ? r.fixedHalf : r.fixedTuned);
  const o = rep.overall || {};
  return (
    <div className="gdn-cal pv-skip">
      <p className="gdn__lead">
        Once a week, in quiet hours, every stock on your watchlist is measured on its own stored 5-minute history: how deep its normal pullbacks go, and which dials keep the most of a move. The dials are tuned on one stretch of sessions and tested on the sessions after it. A stock's tuned dials are used only when they beat the best plain fixed-percentage trail on sessions they had never seen, over at least 100 trades, in every kind of market. Otherwise the default dials stay, with the stock's own measured band.
      </p>
      <div className="gdn-cal__bar">
        <p>
          {st.stocks} stock{st.stocks === 1 ? "" : "s"} measured · {st.accepted} with accepted dials · {st.due} due
          {st.lastAt ? ` · last run ${stamp(st.lastAt)}` : " · not run yet"}
          {st.running && st.progress ? ` · working on ${st.progress.symbol} (${st.progress.done + 1} of ${st.progress.total})` : ""}
        </p>
        <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={busy || st.running} onClick={run}>
          {st.running ? "Calibrating" : "Calibrate now"}
        </button>
      </div>
      {rep.rows.length === 0 ? (
        <p className="gdn-quiet">No stock has enough stored history here yet for a walk-forward test (140 sessions of 5-minute bars are needed). On the server that holds the history, the table fills itself after the first weekly run.</p>
      ) : (
        <>
          <h3 className="gdn__sub">All stocks together, out of sample</h3>
          <div className="gdn-scroll">
            <table className="gdn-table">
              <thead>
                <tr>
                  <th>Trail</th>
                  <th className="is-num">Trades</th>
                  <th className="is-num">Net result</th>
                  <th className="is-num">A trade</th>
                  <th className="is-num">Given back a trade</th>
                  <th className="is-num">Stopped by noise</th>
                  <th className="is-num">Deepest drawdown</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ["Adaptive, tuned per stock", o.adaptive],
                  ["Adaptive, default dials", o.adaptiveDefault],
                  ["Fixed %, tuned per stock", o.fixedTuned],
                  ["Fixed 0.5%", o.fixedHalf],
                ]
                  .filter(([, x]) => x)
                  .map(([name, x]) => (
                    <tr key={name}>
                      <td data-label="Trail">
                        <b>{name}</b>
                      </td>
                      <td className="is-num" data-label="Trades">
                        {x.n}
                      </td>
                      <td className={`is-num ${tone(x.net)}`} data-label="Net result">
                        {signed(x.net)}
                      </td>
                      <td className={`is-num ${tone(x.avg)}`} data-label="A trade">
                        {signed(x.avg)}
                      </td>
                      <td className="is-num" data-label="Given back a trade">
                        {rs(x.gaveBack)}
                      </td>
                      <td className="is-num" data-label="Stopped by noise">
                        {pc(x.noiseRate, 1)}
                      </td>
                      <td className="is-num" data-label="Deepest drawdown">
                        {rs(x.worstDrawdown)}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>

          <h3 className="gdn__sub">Each stock: the adaptive trail against the best plain one</h3>
          <div className="gdn-scroll">
            <table className="gdn-table gdn-table--stocks">
              <thead>
                <tr>
                  <th>Stock</th>
                  <th>Verdict</th>
                  <th className="is-num">Net result</th>
                  <th className="is-num">Capture ratio</th>
                  <th className="is-num">Given back a trade</th>
                  <th className="is-num">Deepest drawdown</th>
                  <th className="is-num">Stopped by noise</th>
                </tr>
              </thead>
              {rep.rows.map((r) => {
                const b = simple(r);
                return (
                  <tbody key={r.symbol}>
                    <tr>
                      <td data-label="Stock">
                        <b>{r.symbol}</b>
                        <small>
                          {r.adaptive.n} trades · {r.sessions} sessions
                        </small>
                      </td>
                      <td data-label="Verdict">
                        <span className={`gdn-cover ${r.accepted ? "is-ok" : "is-flat"}`}>{r.accepted ? "Tuned dials in use" : "Default dials"}</span>
                      </td>
                      <td className="is-num" data-label="Net result">
                        <Versus a={r.adaptive} b={b} get={(x) => x.net} fmt={signed} />
                      </td>
                      <td className="is-num" data-label="Capture ratio">
                        <Versus a={r.adaptive} b={b} get={(x) => x.capture} fmt={share} />
                      </td>
                      <td className="is-num" data-label="Given back a trade">
                        <Versus a={r.adaptive} b={b} get={(x) => x.gaveBack} fmt={rs} better="low" />
                      </td>
                      <td className="is-num" data-label="Deepest drawdown">
                        <Versus a={r.adaptive} b={b} get={(x) => x.maxDrawdown} fmt={rs} better="low" />
                      </td>
                      <td className="is-num" data-label="Stopped by noise">
                        <Versus a={r.adaptive} b={b} get={(x) => x.noiseRate} fmt={(x) => pc(x, 1)} better="low" />
                      </td>
                    </tr>
                    <tr className="gdn-pos__why">
                      <td colSpan={7}>
                        <p>
                          Held against: {r.versus}. Per trade {signed(r.pair.mean)} over {r.pair.n} paired trades (t = {isNum(r.pair.t) ? r.pair.t : "n/a"}). Profit factor {ratio(r.adaptive.profitFactor)} against {ratio(b.profitFactor)}.
                          {r.profile ? ` Its 80th-percentile pullback: ${isNum(r.profile.q80) ? r.profile.q80.toFixed(2) : "n/a"} expected moves (${r.profile.n} measured).` : ""}
                        </p>
                        {r.regimes.length > 0 && <p>By kind of session: {r.regimes.map((x) => `${x.name} ${signed(x.mean)} a trade over ${x.n}${x.enough ? "" : " (too few to judge)"}`).join(" · ")}.</p>}
                        {!r.accepted && r.reasons.length > 0 && <p className="gdn-warn">Not accepted: {r.reasons.join("; ")}.</p>}
                      </td>
                    </tr>
                  </tbody>
                );
              })}
            </table>
          </div>
        </>
      )}
      {rep.thin && rep.thin.length > 0 && (
        <p className="gdn-hint">
          Too little history to test yet: {rep.thin.map((x) => `${x.symbol} (${x.sessions || 0} sessions)`).join(", ")}. These use the default dials.
        </p>
      )}
      <p className="gdn-hint">
        {rep.note} The entries are one fixed breakout rule applied to every trail alike, so only the exits differ; it is a test bed, not a strategy. Zerodha's rules these figures assume were checked on {g.health.rulesAsOf}.
      </p>
    </div>
  );
}

/* --------------------------------------------------------------------- record */

export function GuardianRecord() {
  const [d] = useRead(`${URL}/record?limit=40`, 15000, ["riskguardian"]);
  if (!d) return <p className="gdn-quiet">Reading the record.</p>;
  const models = Object.values((d.models && d.models.models) || {});
  return (
    <div className="gdn-rec">
      <h3 className="gdn__sub">Trail models on your own trades</h3>
      <p className="gdn-hint">
        Beside the trail in use, a tighter and a wider one and a plain fixed 0.5% trail are run on paper against every trade you take. A shadow model takes over by itself only after {d.models.need} trades each over {d.models.needDays || 20} days, and only when it kept more of the available move, had the smaller drawdown and a higher net result by more than chance.
        {d.models.since ? ` Counted since ${dayWord(d.models.since)}.` : ""}
      </p>
      {models.every((m) => !m.n) ? (
        <p className="gdn-quiet">No closed trade yet. The table fills as positions close, in Paper as well as Live.</p>
      ) : (
        <div className="gdn-scroll">
          <table className="gdn-table">
            <thead>
              <tr>
                <th>Model</th>
                <th className="is-num">Trades</th>
                <th className="is-num">Net P&L</th>
                <th className="is-num">Capture ratio</th>
                <th className="is-num">Deepest drawdown</th>
              </tr>
            </thead>
            <tbody>
              {models.map((m) => (
                <tr key={m.name}>
                  <td data-label="Model">
                    <b>{m.label}</b> {m.inUse && <span className="gdn-cover is-ok">In use</span>}
                  </td>
                  <td className="is-num" data-label="Trades">
                    {m.n}
                  </td>
                  <td className={`is-num ${tone(m.net)}`} data-label="Net P&L">
                    {signed(m.net)}
                  </td>
                  <td className="is-num" data-label="Capture ratio">
                    {share(m.capture)}
                  </td>
                  <td className="is-num" data-label="Deepest drawdown">
                    {rs(m.maxDrawdown)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3 className="gdn__sub">Closed trades ({d.total})</h3>
      {d.trades.length === 0 ? (
        <p className="gdn-quiet">Nothing closed yet.</p>
      ) : (
        <div className="gdn-scroll">
          <table className="gdn-table">
            <thead>
              <tr>
                <th>Closed</th>
                <th>Position</th>
                <th className="is-num">Entry</th>
                <th className="is-num">Exit</th>
                <th className="is-num">Net P&L</th>
                <th className="is-num">Capture ratio</th>
                <th>In Paper, the stop</th>
              </tr>
            </thead>
            <tbody>
              {d.trades.map((t) => (
                <tr key={t.id}>
                  <td data-label="Closed">{stamp(t.exitAt)}</td>
                  <td data-label="Position">
                    <b>{t.symbol}</b> {t.side === "short" ? "Short" : "Long"} {t.qty} · {t.product} · {t.mode === "live" ? "Live" : t.mode === "trail" ? "Trailing stops" : "Paper"}
                  </td>
                  <td className="is-num" data-label="Entry">
                    {rs(t.entry)}
                  </td>
                  <td className="is-num" data-label="Exit">
                    {rs(t.exit)}
                  </td>
                  <td className={`is-num ${tone(t.net)}`} data-label="Net P&L">
                    {signed(t.net)}
                  </td>
                  <td className="is-num" data-label="Capture ratio">
                    {share(t.capture)}
                  </td>
                  <td data-label="In Paper, the stop">{t.paper ? (t.paper.out ? `would have closed at ${rs(t.paper.exit)}: ${t.paper.would >= 0 ? "better" : "worse"} by ${rs(Math.abs(t.paper.would))}` : "was never reached") : "Live trade"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {d.days.length > 0 && (
        <>
          <h3 className="gdn__sub">Days</h3>
          <div className="gdn-scroll">
            <table className="gdn-table">
              <thead>
                <tr>
                  <th>Day</th>
                  <th className="is-num">Net P&L</th>
                  <th className="is-num">Best profit</th>
                  <th className="is-num">Profit floor</th>
                  <th className="is-num">Charges</th>
                  <th>How it ended</th>
                </tr>
              </thead>
              <tbody>
                {d.days.slice(0, 20).map((x) => (
                  <tr key={x.day}>
                    <td data-label="Day">{dayWord(`${x.day}T12:00:00+05:30`)}</td>
                    <td className={`is-num ${tone(x.net)}`} data-label="Net P&L">
                      {signed(x.net)}
                    </td>
                    <td className="is-num" data-label="Best profit">
                      {x.peak > 0 ? rs(x.peak) : "None"}
                    </td>
                    <td className="is-num" data-label="Profit floor">
                      {x.activated ? rs(x.floor) : "Not reached"}
                    </td>
                    <td className="is-num" data-label="Charges">
                      {rs(x.charges)}
                    </td>
                    <td data-label="How it ended">{x.lock ? (x.lock.kind === "loss" ? "Locked: daily loss limit" : x.lock.kind === "floor" ? "Locked: profit floor" : "Locked: target reached") : "No lock"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------------- audit */

const KIND = {
  mode: "Mode changed",
  settings: "Settings changed",
  halt: "Capital floor: halted",
  "halt-reset": "Halt reset",
  block: "New entries blocked",
  watch: "Position picked up",
  trail: "Trail moved",
  size: "Size changed",
  place: "Stop placed",
  modify: "Stop moved",
  cancel: "Stop cancelled",
  exit: "Exit sent",
  "gtt-place": "GTT placed",
  "gtt-modify": "GTT moved",
  "gtt-delete": "GTT removed",
  "stop-hit": "Stop reached",
  slice: "Orders sliced",
  reversed: "Position reversed",
  reopened: "Closed and opened again",
  closed: "Position closed",
  "day-lock": "Day locked",
  flatten: "Square-off",
  kill: "Kill Switch",
  "pre-trade": "Order checked",
  "model-promoted": "Model promoted",
  recover: "Restart: state rebuilt",
  "left-cancelled": "Left stops cancelled",
};

function auditFigures(r) {
  const out = [];
  if (isNum(r.quantity)) out.push(`qty ${r.quantity}`);
  if (isNum(r.trigger)) out.push(`trigger ${rs(r.trigger)}`);
  else if (isNum(r.stop)) out.push(`stop ${rs(r.stop)}`);
  if (isNum(r.from) && isNum(r.to)) out.push(r.kind === "size" || r.kind === "reopened" ? `${r.from} to ${r.to}` : `${rs(r.from)} to ${rs(r.to)}`);
  else if (typeof r.from === "string" && typeof r.to === "string") out.push(`${r.from} to ${r.to}`);
  if (isNum(r.price) && r.price > 0) out.push(`price ${rs(r.price)}`);
  if (r.type) out.push(r.type);
  if (r.orderId) out.push(`order ${r.orderId}`);
  if (Array.isArray(r.results) && r.results.length) {
    // a square-off: each order it sent, by name
    const of = (kind) => r.results.filter((x) => x.kind === kind);
    const said = (x) => `${x.symbol || "order"}${isNum(x.quantity) ? ` ${x.quantity}` : ""}${x.ok === false ? " (failed)" : ""}`;
    if (of("cancel").length) out.push(`cancelled: ${of("cancel").map(said).join(", ")}`);
    if (of("exit").length) out.push(`closed: ${of("exit").map(said).join(", ")}`);
    const other = r.results.filter((x) => x.kind !== "cancel" && x.kind !== "exit");
    if (other.length) out.push(other.map((x) => `${x.kind}: ${said(x)}`).join(", "));
  }
  if (r.paper || r.would) out.push("Paper: not sent");
  if (r.refused) out.push("refused");
  if (r.error) out.push(`error: ${r.error}`);
  return out.join(" · ");
}

export function GuardianAudit() {
  const [d] = useRead(`${URL}/audit?limit=200`, 15000, ["riskguardian"]);
  const [only, setOnly] = useState("all");
  if (!d) return <p className="gdn-quiet">Reading the audit log.</p>;
  const ORDERS = new Set(["place", "modify", "cancel", "exit", "gtt-place", "gtt-modify", "gtt-delete", "flatten", "kill", "stop-hit", "day-lock"]);
  const rows = only === "orders" ? d.rows.filter((r) => ORDERS.has(r.kind)) : d.rows;
  return (
    <div className="gdn-audit">
      <p className={`tr-note ${d.intact ? "" : "is-bad"}`} role="status">
        {d.intact ? `The chain is intact: each of the last ${d.rows.length} lines carries the fingerprint of the line before it, and all of them match.` : "The chain is BROKEN: a line in this log was changed or removed after it was written."} {d.total} lines in all. The log is only ever added to; nothing on /vdesk can edit or delete a line.
      </p>
      <div className="gdn-seg" role="radiogroup" aria-label="Which lines">
        {[
          ["all", "Everything"],
          ["orders", "Stops, exits and square-offs"],
        ].map(([k, label]) => (
          <button key={k} type="button" role="radio" aria-checked={only === k} onClick={() => setOnly(k)}>
            {label}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="gdn-quiet">Nothing logged yet.</p>
      ) : (
        <div className="gdn-scroll">
          <table className="gdn-table gdn-table--audit">
            <thead>
              <tr>
                <th className="is-num">No.</th>
                <th>When</th>
                <th>Mode</th>
                <th>What</th>
                <th>Stock</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.n}>
                  <td className="is-num" data-label="No.">
                    {r.n}
                  </td>
                  <td data-label="When">{stamp(r.at)}</td>
                  <td data-label="Mode">{r.mode === "live" ? "Live" : r.mode === "trail" ? "Trailing stops" : r.mode === "paper" ? "Paper" : "Off"}</td>
                  <td data-label="What">
                    <b>{KIND[r.kind] || r.kind}</b>
                    {auditFigures(r) && <small>{auditFigures(r)}</small>}
                  </td>
                  <td data-label="Stock">{r.symbol || "All"}</td>
                  <td data-label="Reason">
                    {r.why || ""}
                    {r.reason ? ` (${r.reason})` : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
