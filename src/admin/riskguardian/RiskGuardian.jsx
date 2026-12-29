// The Risk Guardian's card on the Positions page (5 Dec 2026): the adaptive trailing stop and capital protection engine
// (server/riskguardian/, docs/architecture/26-risk-guardian.md).
//
// What is here: the Off / Paper / Live switch, the Kill Switch, the day's P&L against its profit floor and loss limit, and
// every open position with its entry, stop, stage, rupees at risk and locked in, the distance of its trail and the reason
// for it. Limits, the per-stock calibration, the record and the audit log are the card's other tabs.
//
// Live is the owner's alone: it asks for the typed words and spells out every kind of order the engine will then send by
// itself. Nothing on this card sends an order except the Kill Switch and "cancel the stops left at Zerodha", each after
// its own confirmation.

import React, { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { everyVisible } from "../visible";
import { snack } from "../ux/snack";
import { MODES, STAGES, URL, clock, coverWords, isNum, meterScale, paperOut, pc, profileWords, rs, signed, stamp, tone } from "./guardianFormat";
import GuardianSettings from "./GuardianSettings";
import { GuardianAudit, GuardianCalibration, GuardianRecord } from "./GuardianRecords";
import BeforeLive from "./BeforeLive";
import "./guardian.css";

const TABS = [
  { id: "now", label: "Now" },
  { id: "limits", label: "Limits" },
  { id: "stocks", label: "Per stock" },
  { id: "record", label: "Record" },
  { id: "audit", label: "Audit log" },
  { id: "live", label: "Before Live" },
];

function Dialog({ title, children, onClose }) {
  useEffect(() => {
    const k = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="tr-modal" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="tr-dialog gdn-dialog">
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  );
}

/** Going Live: every kind of order the engine will send by itself is spelled out, then the typed words. */
function LiveDialog({ g, onClose, onDone }) {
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
    <Dialog title="Switch the Risk Guardian to Live" onClose={onClose}>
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
function KillDialog({ g, onClose, onDone }) {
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
    <Dialog title="Kill Switch" onClose={onClose}>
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
          <p className="tr-note is-warn">Sent is not filled. Check the Orders and Positions tabs. The Risk Guardian is now Off.</p>
          <footer className="tr-dialog__foot">
            <button type="button" className="adm-btn adm-btn--solid" onClick={onClose}>
              Close
            </button>
          </footer>
        </>
      ) : (
        <>
          <p>
            This <b>cancels every pending order</b>, <b>closes every open position</b> with a market order with protection, and switches the Risk Guardian <b>Off</b>. These are real orders in every mode, Paper too.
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

/** The day's P&L after charges on one track, with the loss limit, the profit floor and the best figure marked on it. */
export function DayMeter({ day, mode }) {
  const sc = meterScale(day);
  if (!sc) return <p className="gdn-quiet">The day's figures appear once Zerodha is connected and the morning's capital has been read.</p>;
  const net = day.net;
  const zero = sc.at(0);
  const here = sc.at(net);
  const marks = [
    { k: "loss", at: sc.at(day.lossLimit), label: "Loss limit" },
    { k: "zero", at: zero, label: "0" },
    !day.activated && isNum(day.activateAt) ? { k: "arm", at: sc.at(day.activateAt), label: "Floor switches on" } : null,
    day.activated && isNum(day.floor) ? { k: "floor", at: sc.at(day.floor), label: "Profit floor" } : null,
    isNum(day.targetAt) ? { k: "target", at: sc.at(day.targetAt), label: "Target" } : null,
    day.peak > 0 ? { k: "peak", at: sc.at(day.peak), label: "Best" } : null,
  ].filter(Boolean);
  const words = `Day P&L after charges ${signed(net)}. Daily loss limit ${rs(day.lossLimit)}. ${day.activated ? `Profit floor ${rs(day.floor)}, ${day.keepPct}% of the best ${rs(day.peak)}.` : `The profit floor switches on at ${rs(day.activateAt)}.`}`;
  return (
    <div className="gdn-meter">
      <div className="gdn-meter__track" role="img" aria-label={words}>
        <span className={`gdn-meter__fill ${net >= 0 ? "is-up" : "is-down"}`} style={{ left: `${Math.min(zero, here)}%`, width: `${Math.abs(here - zero)}%` }} />
        {marks.map((m) => (
          <i key={m.k} className={`gdn-meter__mark is-${m.k}`} style={{ left: `${m.at}%` }} />
        ))}
        <b className="gdn-meter__now" style={{ left: `${here}%` }} />
      </div>
      <ul className="gdn-meter__key" aria-hidden="true">
        {marks
          .filter((m) => m.k !== "zero")
          .map((m) => (
            <li key={m.k} className={`is-${m.k}`}>
              <i />
              {m.label}
            </li>
          ))}
      </ul>
      <dl className="gdn-figs">
        <div>
          <dt>Day P&L after charges</dt>
          <dd className={tone(net)}>{signed(net)}</dd>
        </div>
        <div>
          <dt>Daily loss limit</dt>
          <dd>{rs(day.lossLimit)}</dd>
        </div>
        <div>
          <dt>{day.activated ? `Profit floor (${day.keepPct}% of the best)` : "Profit floor switches on at"}</dt>
          <dd>{day.activated ? rs(day.floor) : rs(day.activateAt)}</dd>
        </div>
        <div>
          <dt>Best profit today</dt>
          <dd>{day.peak > 0 ? rs(day.peak) : "None yet"}</dd>
        </div>
        <div>
          <dt>Charges so far (estimate)</dt>
          <dd>{rs(day.charges)}</dd>
        </div>
        <div>
          <dt>Capital counted this morning</dt>
          <dd>{rs(day.capital, 0)}</dd>
        </div>
      </dl>
      {day.lock && (
        <p className="tr-note is-bad" role="status">
          The day is locked since {clock(day.lock.at)}: {day.lock.kind === "loss" ? "the daily loss limit was hit" : day.lock.kind === "floor" ? "the day's profit fell back to its floor" : "the daily target was reached"}. {mode === "live" ? "Every position is closed and new entries are refused until the next session." : "In Live every position would now be closed and new entries refused. Paper: nothing was sent."}
        </p>
      )}
      {!day.lock && day.tighten && <p className="tr-note">The daily target is reached: every trail is tightened for the rest of the day.</p>}
    </div>
  );
}

/** Every open position: entry, stop, stage, rupees at risk and locked in, the distance of its trail and why. */
export function GuardianPositions({ positions, mode, connected = true }) {
  if (!connected) return <p className="gdn-quiet">Not read: Zerodha is not connected, so any position you hold is not seen or watched from here. Check in Kite.</p>;
  if (!positions.length) return <p className="gdn-quiet">No open position. The moment one fills, also from Kite's own app, it appears here with its stop.</p>;
  return (
    <div className="gdn-scroll">
      <table className="gdn-pos">
        <thead>
          <tr>
            <th>Position</th>
            <th className="is-num">Entry</th>
            <th className="is-num">Stop now</th>
            <th>Stage</th>
            <th className="is-num">Loss at the stop</th>
            <th className="is-num">Profit locked in</th>
            <th className="is-num">Trail distance</th>
          </tr>
        </thead>
        {positions.map((p) => {
          const st = STAGES[p.stage] || STAGES.none;
          const gone = paperOut(p, mode);
          const flags = [p.stale && "price is stale", p.fallback && "stand-in distance", p.illiquid && "wide spread: distance widened", p.clamped && "held inside the circuit band"].filter(Boolean);
          return (
            <tbody key={p.key} className={p.protected || gone ? "" : "is-open"}>
              <tr>
                <td data-label="Position">
                  <b>{p.symbol}</b> {p.side === "short" ? "Short" : "Long"} {p.qty} · {p.product}
                </td>
                <td className="is-num" data-label="Entry">
                  {rs(p.entry)}
                </td>
                <td className="is-num" data-label="Stop now">
                  {rs(p.stop)}
                </td>
                <td data-label="Stage">
                  <span className={`gdn-stage is-${p.stage}`} data-tip={st.tip}>
                    {st.label}
                  </span>
                  {isNum(p.gainR) && <small>{p.gainR >= 0 ? "+" : "−"}{Math.abs(p.gainR)}R</small>}
                </td>
                <td className="is-num" data-label="Loss at the stop">
                  {gone ? "—" : isNum(p.atRisk) && p.atRisk > 0 ? rs(p.atRisk) : "None"}
                </td>
                <td className="is-num" data-label="Profit locked in">
                  {gone ? "—" : isNum(p.locked) && p.locked > 0 ? rs(p.locked) : "None yet"}
                </td>
                <td className="is-num" data-label="Trail distance">
                  {gone ? (
                    "—"
                  ) : p.distance ? (
                    <>
                      {rs(p.distance.rs)} <small>{pc(p.distance.pct)}</small>
                    </>
                  ) : (
                    "Not set"
                  )}
                </td>
              </tr>
              <tr className="gdn-pos__why">
                <td colSpan={7}>
                  <p>
                    <span className={`gdn-cover ${gone ? "" : p.protected ? "is-ok" : "is-bad"}`}>{gone ? "Out on paper" : p.protected ? "Protected" : mode === "paper" ? "No paper stop yet" : "Not protected yet"}</span> {coverWords(p, mode)}. Last price {rs(p.last)}.
                  </p>
                  {p.reason && (
                    <p>
                      <b>Why this distance:</b> {p.reason}
                    </p>
                  )}
                  <p>
                    <b>This stock:</b> {profileWords(p)}
                    {p.paramsFrom && p.paramsFrom.length > 0 ? ` Dials from: ${p.paramsFrom.join(", ")}.` : ""}
                  </p>
                  {p.risk && isNum(p.risk.maxRisk) && isNum(p.risk.allowed) && p.risk.allowed < p.qty && (
                    <p className="gdn-warn">
                      At this stop the position is larger than your risk per trade allows: {p.risk.allowed} of {p.qty} fit.
                    </p>
                  )}
                  {flags.length > 0 && <p className="gdn-warn">{flags.join(" · ")}</p>}
                  {p.closing && (
                    <p className="gdn-warn">
                      <b>{mode === "paper" ? "In Live it would be closing now:" : "Closing now:"}</b> {p.closing}
                    </p>
                  )}
                </td>
              </tr>
            </tbody>
          );
        })}
      </table>
    </div>
  );
}

function Health({ g }) {
  const h = g.health;
  const c = h.counts;
  const bits = [
    g.connected ? "Zerodha connected" : "Zerodha not connected",
    g.tradingOn ? "Trading switch ON" : "Trading switch OFF",
    h.brokerOk ? `last look ${clock(h.lastTickAt) || "not yet"}` : `Zerodha not answering since ${clock(h.downSince)}`,
    `${c.sent} order request${c.sent === 1 ? "" : "s"} today (${c.placed} placed, ${c.modified} moved, ${c.cancelled} cancelled, ${c.exits} exits)`,
    `ceiling ${h.limits.perSecond} a second of Zerodha's ${h.limits.zerodhaPerSecond}`,
  ];
  return <p className="gdn-health">{bits.join(" · ")}</p>;
}

export default function RiskGuardianCard() {
  const { user } = useAuth() || {};
  const superadmin = Boolean(user && user.role === "superadmin");
  const owner = superadmin && user.owner !== false;
  const [g, setG] = useState(null);
  const [tab, setTab] = useState("now");
  const [dialog, setDialog] = useState("");
  const [busy, setBusy] = useState(false);

  const read = useCallback(
    () =>
      api(URL)
        .then(setG)
        .catch(() => {}),
    []
  );
  useEffect(() => {
    if (!superadmin) return undefined;
    read();
    const stop = everyVisible(read, 4000, { topics: ["riskguardian", "trading"] });
    return () => stop && stop();
  }, [read, superadmin]);

  if (!superadmin || !g) return null;
  const s = g.settings;
  const mode = g.mode;

  const setMode = async (to) => {
    if (to === mode || busy) return;
    if (to === "live") {
      if (!owner) return snack("Only the owner can switch the Risk Guardian to Live.", { tone: "error" });
      return setDialog("live");
    }
    setBusy(true);
    try {
      await api(`${URL}/mode`, { method: "PUT", body: { mode: to } });
      snack(`Risk Guardian: ${MODES[to].label}.`, { tone: "ok" });
      await read();
    } catch (e) {
      snack(e.message || "That could not be switched.", { tone: "error" });
    }
    setBusy(false);
    return undefined;
  };
  const post = async (path, ok) => {
    setBusy(true);
    try {
      const r = await api(`${URL}${path}`, { method: "POST", body: {} });
      snack(typeof ok === "function" ? ok(r) : ok, { tone: r && r.failed && r.failed.length ? "error" : "ok" });
      await read();
    } catch (e) {
      snack(e.message || "That could not be done.", { tone: "error" });
    }
    setBusy(false);
  };
  const left = g.left ? g.left.orders.length + g.left.gtts.length : 0;
  const open = g.positions.filter((p) => !p.protected).length;
  // 8 Dec 2026: positions with nothing resting at Zerodha (no stop of the engine's, none of yours) — in Paper with Trading ON
  const bare = g.positions.filter((p) => !(p.cover && p.cover.covered >= p.qty)).length;

  return (
    <section className={`an-card tr-card gdn is-${mode}`} aria-labelledby="gdn-h">
      <header className="gdn__head">
        <h2 id="gdn-h">Risk Guardian</h2>
        <span className={`gdn__state is-${mode}`} role="status">
          {MODES[mode].label}
          {mode !== "off" && g.positions.length > 0 ? ` · ${g.positions.length} position${g.positions.length === 1 ? "" : "s"}` : ""}
        </span>
        <button type="button" className="tr-btn tr-btn--danger gdn__kill" onClick={() => setDialog("kill")}>
          Kill Switch
        </button>
      </header>
      <p className="gdn__lead">
        An adaptive trailing stop and capital protection engine. For every open position it works out a stop from how that stock is moving right now, keeps it just outside the stock's own normal pullbacks, only ever moves it closer, and guards the day with a profit floor and a loss limit.
      </p>

      <div className="gdn-modes" role="radiogroup" aria-label="Risk Guardian mode">
        {Object.entries(MODES).map(([k, m]) => (
          <button key={k} type="button" role="radio" aria-checked={mode === k} className={`gdn-mode is-${k}`} disabled={busy} onClick={() => setMode(k)}>
            <b>{m.label}</b>
            <span>{m.text}</span>
          </button>
        ))}
      </div>
      {g.why && mode !== "off" && <p className="tr-note">{g.why}</p>}
      {mode === "paper" && g.tradingOn && bare > 0 && (
        <div className="tr-note is-bad gdn-banner gdn-paper-bare" role="alert">
          <p>
            <b>
              {bare} open position{bare === 1 ? " has" : "s have"} no stop at Zerodha.
            </b>{" "}
            The Trading switch lets orders go out, but the Risk Guardian is in <b>Paper</b>: its stops are worked out and recorded only, nothing is sent. Place a stop in Kite yourself, or switch to Live to have stops placed and trailed by the engine.
          </p>
          {owner && (
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={busy} onClick={() => setMode("live")}>
              Switch to Live
            </button>
          )}
        </div>
      )}
      {mode === "live" && open > 0 && (
        <p className="tr-note is-bad" role="alert">
          {open} position{open === 1 ? " is" : "s are"} not fully protected at Zerodha right now. The engine is working on it; if a stop cannot be placed within {s.engine.unprotectedSecs} seconds the position is closed.
        </p>
      )}
      {g.halt && (
        <div className="tr-note is-bad gdn-banner" role="alert">
          <p>
            Capital fell below your floor ({rs(g.halt.floor, 0)}) on {stamp(g.halt.at)}. New entries are refused until this is reset by hand.
          </p>
          {owner && (
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={busy} onClick={() => post("/halt/reset", "The capital-floor halt is reset.")}>
              Reset the halt
            </button>
          )}
        </div>
      )}
      {g.periods && g.periods.block && !g.halt && (
        <p className="tr-note is-bad" role="alert">
          {g.periods.block.text}
        </p>
      )}
      {left > 0 && (
        <div className="tr-note is-bad gdn-banner" role="alert">
          <p>
            {left} stop{left === 1 ? "" : "s"} the engine placed {left === 1 ? "is" : "are"} still at Zerodha ({[...g.left.orders, ...g.left.gtts].map((o) => o.symbol).join(", ")}). They still protect, but nobody moves them now and they are not cancelled when you close those positions.
          </p>
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={busy} onClick={() => post("/left/cancel", (r) => (r.failed && r.failed.length ? `${r.done} cancelled, ${r.failed.length} could not be: cancel them in Kite.` : `${r.done} cancelled.`))}>
            Cancel them now
          </button>
        </div>
      )}

      <nav className="gdn-tabs" role="tablist" aria-label="Risk Guardian sections">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" id={`gdn-tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`gdn-panel-${t.id}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>

      <div role="tabpanel" id={`gdn-panel-${tab}`} aria-labelledby={`gdn-tab-${tab}`} className="gdn-panel">
        {tab === "now" && (
          <>
            <h3 className="gdn__sub">Today against its limits</h3>
            <DayMeter day={g.day} mode={mode} />
            {g.periods && (
              <dl className="gdn-figs gdn-figs--row">
                <div>
                  <dt>This week, net P&L</dt>
                  <dd className={tone(g.periods.week.net)}>
                    {signed(g.periods.week.net)} <small>limit {rs(g.periods.week.limit)}</small>
                  </dd>
                </div>
                <div>
                  <dt>This month, net P&L</dt>
                  <dd className={tone(g.periods.month.net)}>
                    {signed(g.periods.month.net)} <small>limit {rs(g.periods.month.limit)}</small>
                  </dd>
                </div>
              </dl>
            )}
            <h3 className="gdn__sub">Open positions and their stops</h3>
            {mode === "off" ? <p className="gdn-quiet">The engine is Off: nothing is watched. Stops you placed yourself in Kite are untouched.</p> : <GuardianPositions connected={g.connected} positions={g.positions} mode={mode} />}
            <Health g={g} />
            {g.alerts.length > 0 && (
              <>
                <h3 className="gdn__sub">Latest alerts</h3>
                <ul className="gdn-alerts">
                  {g.alerts.slice(0, 6).map((a, i) => (
                    <li key={`${a.at}-${i}`} className={`is-${a.level}`}>
                      <span>{clock(a.at)}</span>
                      <p>
                        <b>
                          {a.symbol && !String(a.title || "").startsWith(a.symbol) ? `${a.symbol}: ` : ""}
                          {a.title}
                        </b>{" "}
                        {a.text}
                      </p>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
        {tab === "limits" && <GuardianSettings g={g} onSaved={read} />}
        {tab === "stocks" && <GuardianCalibration g={g} />}
        {tab === "record" && <GuardianRecord />}
        {tab === "audit" && <GuardianAudit />}
        {tab === "live" && <BeforeLive g={g} />}
      </div>

      {dialog === "live" && (
        <LiveDialog
          g={g}
          onClose={() => setDialog("")}
          onDone={() => {
            setDialog("");
            snack("Risk Guardian is LIVE: protective orders are now sent by the engine.", { tone: "ok", title: "Live" });
            read();
          }}
        />
      )}
      {dialog === "kill" && <KillDialog g={g} onClose={() => setDialog("")} onDone={read} />}
    </section>
  );
}
