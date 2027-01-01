// Controls: every switch of trading in one place, at the top of /vdesk (1 Jan 2027, the owner: "Provide all kind of control switches …
// together at one place in /vdesk together on top itself in a separate section … remove duplicate switches from the other pages").
//
// The list, its words and its state come from the server (server/trading/controls.js), which reads each from the part that obeys it. What
// a switch does beside on and off (a limit in rupees, minutes, percent) is set on that feature's own page; the day's limit for paid AI is here. Turning Trading ON is asked
// once more here; going Live and the Kill Switch have their own dialogs (riskguardian/GuardianDialogs.jsx), and so has "Turn all off"
// (AllOff.jsx), which switches every one of them in one press.

import React, { useEffect, useId, useState } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { snack } from "../ux/snack";
import { KillDialog, LiveDialog } from "../riskguardian/GuardianDialogs";
import { URL as GUARDIAN } from "../riskguardian/guardianFormat";
import AiLimit from "./AiLimit";
import AllOff from "./AllOff";
import InfoButton from "./InfoButton";
import { useControls } from "./useControls";
import "./controls.css";
import { holdHeight, reach } from "../motion/flow";

const MODES = [
  ["trail", "Trailing stops only"],
  ["live", "Live: stops and the Risk Guardian's limits"],
  ["paper", "Paper: recorded, nothing is sent"],
];

// the whole section as one line (1 Jan 2027): the Trading switch and the Kill Switch stay in it, and what is off is named. Kept per device.
const FOLD = "vpt.controls.fold";
const wasFolded = () => {
  try {
    return window.localStorage.getItem(FOLD) === "1" && window.location.hash !== "#controls";
  } catch (_) {
    return false;
  }
};

function Row({ c, busy, onFlip, children }) {
  const id = useId();
  return (
    <li className={`ctl-row ${c.parent ? "is-sub" : ""} ${c.main ? "is-main" : ""}`}>
      <span className="ctl-words">
        <span className="ctl-name">
          <span id={id}>{c.label}</span>
          <InfoButton id={c.id} label={c.label} />
        </span>
        {c.needs ? <small className="ctl-needs">{c.needs}</small> : c.text ? <small>{c.text}</small> : null}
        {children}
      </span>
      <button type="button" role="switch" aria-checked={c.on} aria-labelledby={id} className="ctl-switch" disabled={busy || (c.locked && !c.on)} onClick={() => onFlip(c)}>
        <i aria-hidden="true" />
        <span>{c.on ? "ON" : "OFF"}</span>
      </button>
    </li>
  );
}

export default function Controls() {
  const { user } = useAuth() || {};
  const isSuper = Boolean(user && user.role === "superadmin");
  const owner = isSuper && user.owner !== false;
  const allowed = isSuper || Boolean(user && user.trader);
  const { view, err, busy, put, load } = useControls(allowed);
  const [asking, setAsking] = useState(false); // Trading ON waits for a second press
  const [dialog, setDialog] = useState(null); // { kind: "live" | "kill", g }
  const [shut, setShut] = useState(() => ({ stops: true, limits: !/[?&]open=limits\b/.test(window.location.search), ideas: true })); // on a phone only: which groups are folded

  const [line, setLine] = useState(wasFolded);
  const [hold] = useState(() => holdHeight("controls", 3000, [535, 660, 420])); // its rows come with the answer: their place is kept
  const fold = (on) => {
    setLine(on);
    try {
      window.localStorage.setItem(FOLD, on ? "1" : "");
    } catch (_) {
      /* private mode: kept for this visit */
    }
  };

  // "#controls" in the address (the link on every other page): the section is brought into sight once it has something to show
  const there = Boolean(view);
  useEffect(() => {
    if (!there || window.location.hash !== "#controls") return undefined;
    // in market hours "Trading now" stands above it and is still growing: it is held at the top while that arrives
    return reach(document.getElementById("controls"), 300);
  }, [there]);

  if (!allowed) return null;
  if (!view) return err ? <p className="adm-alert adm-alert--info ctl-err">The controls could not be read: {err}</p> : <section className="ctl" id="controls" aria-label="Controls" aria-busy="true" ref={hold} />;

  const turn = async (c, on) => {
    try {
      await put(c.id, on);
      snack(`${c.label}: ${on ? "ON" : "OFF"}.`, { tone: on || !c.main ? "ok" : "warn", key: `ctl-${c.id}` });
    } catch (e) {
      snack(e.message || "That could not be switched.", { tone: "error", title: c.label });
    }
  };
  const flip = (c) => {
    if (c.main && !c.on) return setAsking(true);
    if (c.main) setAsking(false);
    return turn(c, !c.on);
  };
  const open = async (kind) => {
    try {
      setDialog({ kind, g: await api(GUARDIAN) });
    } catch (e) {
      snack(e.message || "The Risk Guardian could not be read.", { tone: "error" });
    }
  };
  const setMode = async (mode) => {
    if (mode === "live") return open("live");
    try {
      await api(`${GUARDIAN}/mode`, { method: "PUT", body: { mode } });
    } catch (e) {
      snack(e.message || "That could not be switched.", { tone: "error" });
    }
    return load();
  };
  const unlock = async () => {
    try {
      await api("/api/admin/chattrade/unlock", { method: "POST", body: { confirm: "UNLOCK" } });
      snack("TradeAI may open positions again today.", { tone: "ok" });
    } catch (e) {
      snack(e.message || "That could not be unlocked.", { tone: "error" });
    }
    load();
  };
  const done = (words) => () => {
    if (words) setDialog(null);
    if (words) snack(words, { tone: "ok" });
    load();
  };

  const all = view.groups.flatMap((g) => g.items);
  const row = (c) => (
    <Row key={c.id} c={c} busy={Boolean(busy[c.id])} onFlip={flip}>
      {c.id === "trail" && owner && c.mode !== "off" && (
        <span className="ctl-mode">
          <select aria-label="How the stops are handled" value={c.mode} onChange={(e) => setMode(e.target.value)}>
            {MODES.map(([k, t]) => (
              <option key={k} value={k}>
                {t}
              </option>
            ))}
          </select>
          <InfoButton id="trail-mode" label="How the stops are handled" />
        </span>
      )}
      {c.main && asking && !c.on && (
        <span className="ctl-ask" role="alertdialog" aria-label="Turn trading on?">
          <span>{c.ask}</span>
          <button
            type="button"
            className="tr-btn tr-btn--danger"
            onClick={() => {
              setAsking(false);
              turn(c, true);
            }}
          >
            Yes, turn trading on
          </button>
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => setAsking(false)}>
            Cancel
          </button>
        </span>
      )}
    </Row>
  );
  // a rule inside a guard counts while its guard is on: an OFF is always named
  const others = all.filter((c) => !c.main && (!c.parent || (all.find((x) => x.id === c.parent) || {}).on));
  const tradingOn = all.some((c) => c.main && c.on);
  const off = others.filter((c) => !c.on);
  return (
    <section className={`ctl ${line ? "is-line" : ""}`.trim()} id="controls" aria-labelledby="ctl-h" ref={hold}>
      <header className="ctl-head">
        <h2 id="ctl-h">Controls</h2>
        {view.chatLocked && (
          <span className="ctl-lock">
            The Kill Switch locked new positions from TradeAI for today.
            {owner && (
              <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={unlock}>
                Unlock
              </button>
            )}
          </span>
        )}
        {!view.connected && <span className="ctl-note">Zerodha is not connected: nothing can be sent until you log in.</span>}
        {line && (
          <>
            <ul className="ctl-one">{all.filter((c) => c.main).map(row)}</ul>
            <span className="ctl-note">
              {others.length - off.length} of {others.length} others on{off.length ? `. Off: ${off.map((c) => c.label).join(", ")}` : ""}{tradingOn ? "" : ". None of them sends an order while Trading is OFF"}
            </span>
          </>
        )}
        <button type="button" className="ctl-line" aria-expanded={!line} aria-controls="ctl-all" onClick={() => fold(!line)}>
          {line ? "Show all" : "Fold"}
        </button>
        <AllOff view={view} on={all.filter((c) => c.on)} busy={Object.values(busy).some(Boolean)} put={put} />
        {view.kill && (
          <span className="ctl-kill">
            <InfoButton id="kill" label="Kill Switch" />
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" aria-haspopup="dialog" onClick={() => open("kill")}>
              Kill Switch
            </button>
          </span>
        )}
      </header>

      <div className="ctl-groups" id="ctl-all" hidden={line}>
        {view.groups.map((g) => {
          const mains = g.items.filter((c) => !c.parent);
          const folded = Boolean(shut[g.id]);
          return (
            <div key={g.id} className={`ctl-group ${folded ? "is-shut" : ""}`} role="group" aria-label={g.label}>
              <h3>{g.label}</h3>
              <button type="button" className="ctl-fold" aria-expanded={!folded} onClick={() => setShut((s) => ({ ...s, [g.id]: !folded }))}>
                <b>{g.label}</b>
                <small>
                  {mains.filter((c) => c.on).length} of {mains.length} on
                </small>
              </button>
              <ul>
                {g.items
                  .filter((c) => !c.parent || (g.items.find((x) => x.id === c.parent) || {}).on)
                  .map(row)}
                {g.id === "limits" && isSuper && <AiLimit />}
              </ul>
            </div>
          );
        })}
      </div>

      {dialog && dialog.kind === "live" && <LiveDialog g={dialog.g} onClose={() => setDialog(null)} onDone={done("The Risk Guardian is LIVE.")} />}
      {dialog && dialog.kind === "kill" && <KillDialog g={dialog.g} onClose={() => setDialog(null)} onDone={done("")} />}
    </section>
  );
}
