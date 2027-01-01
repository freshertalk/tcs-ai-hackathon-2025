// "Turn all off": every switch of Controls in one press, and the same ones back in one more (1 Jan 2027, the owner: "add one master Turn
// OFF button as well which will turn off all the switches in one go"). The server switches each through the part that obeys it, reads all
// of them again and names what did not change (server/trading/controls.js); what is said here is what it read.

import React, { useEffect, useState } from "react";
import { api } from "../api";
import { snack } from "../ux/snack";
import { Dialog } from "../riskguardian/GuardianDialogs";
import InfoButton from "./InfoButton";
import { LIVE_STATUSES } from "../stock/trade/tradeMath";

const many = (n, one = "switch", more = "switches") => `${n} ${n === 1 ? one : more}`;

const READ_MS = 4000;

/**
 * The open positions of the account, for the warning: [] when flat, null when they cannot be read, undefined while they are being read.
 * The press waits for them, four seconds at most: on a slow Zerodha the red button was pressed before "you hold 3 open positions" was there.
 */
function useOpen(asking) {
  const [open, setOpen] = useState(undefined);
  const [waiting, setWaiting] = useState([]);
  useEffect(() => {
    if (!asking) return undefined;
    let alive = true;
    setOpen(undefined);
    setWaiting([]);
    // an order still waiting at Zerodha can fill after the press: what it opens has no stop from here
    api("/api/admin/trading/orders")
      .then((d) => alive && setWaiting([...new Set(((d && d.orders) || []).filter((o) => LIVE_STATUSES.has(o.status)).map((o) => o.symbol))]))
      .catch(() => {});
    const late = setTimeout(() => alive && setOpen((o) => (o === undefined ? null : o)), READ_MS);
    api("/api/admin/trading/positions")
      .then((p) => alive && setOpen(p && Array.isArray(p.net) ? p.net.filter((x) => Number(x.quantity)).map((x) => x.symbol) : null))
      .catch(() => alive && setOpen(null));
    return () => {
      alive = false;
      clearTimeout(late);
    };
  }, [asking]);
  return [open, waiting];
}

export default function AllOff({ view, on, busy, put }) {
  const [asking, setAsking] = useState(""); // "off" | "on" | ""
  const [missed, setMissed] = useState(null); // what the server could not switch: { on, rows }
  const [open, waiting] = useOpen(asking === "off");
  const back = view.back || null;
  const going = Boolean(busy);

  const go = async (to) => {
    try {
      const { all } = await put("all", to);
      if (all.missed.length) setMissed({ on: to, rows: all.missed });
      else {
        setAsking("");
        const tradingOn = view.groups.flatMap((g) => g.items).some((c) => c.main && c.on);
        const live = all.live ? " The Risk Guardian is back as Trailing stops only: go Live yourself." : "";
        snack(to ? `${many(all.count)} turned ON again. ${all.trading || `Trading is ${tradingOn ? "ON" : "still OFF"}.`}${live}` : `Everything is OFF: ${many(all.count)} turned off and checked.`, { tone: to ? "ok" : "warn", key: "ctl-all" });
      }
    } catch (e) {
      snack(e.message || "That could not be switched.", { tone: "error" });
    }
  };
  const close = () => {
    setAsking("");
    setMissed(null);
  };
  const ask = (which) => {
    setMissed(null); // what an earlier press could not switch is not this press's answer
    setAsking(which);
  };
  const reading = asking === "off" && open === undefined;
  const fresh = waiting.filter((s) => !(open || []).includes(s)); // an order in a stock that is held is its stop or its exit

  return (
    <>
      <span className="ctl-alloff">
        <InfoButton id="all" label="Turn all off" />
        {back && (
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" aria-haspopup="dialog" disabled={going} onClick={() => ask("on")}>
            Turn back on ({back.labels.length})
          </button>
        )}
        {on.length > 0 && (
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" aria-haspopup="dialog" disabled={going} onClick={() => ask("off")}>
            Turn all off
          </button>
        )}
      </span>
      {asking && (
        <Dialog title={asking === "off" ? "Turn everything off" : "Turn back on"} onClose={close} locked={going}>
          {missed ? (
            <>
              <p className="tr-note is-bad" role="alert">
                {many(missed.rows.length)} could not be turned {missed.on ? "ON" : "OFF"}. All the others are {missed.on ? "ON" : "OFF"}.
              </p>
              <ul className="gdn-list">
                {missed.rows.map((m) => (
                  <li key={m.id}>
                    <b>{m.label}</b>: {m.why}
                  </li>
                ))}
              </ul>
              <footer className="tr-dialog__foot">
                <button type="button" className="adm-btn adm-btn--solid" onClick={close}>
                  Close
                </button>
              </footer>
            </>
          ) : (
            <>
              {asking === "off" ? (
                <>
                  <p>
                    This turns OFF <b>{many(on.length)}</b>: {on.map((c) => c.label).join(", ")}. They stay OFF, tomorrow too, until you turn them on.
                  </p>
                  {open && open.length > 0 && (
                    <p className="tr-note is-bad">
                      You hold <b>{many(open.length, "open position", "open positions")}</b> ({open.join(", ")}). They stay open and are no longer looked after here: no trailing, no exit before a circuit limit or the square-off. A stop already at Zerodha stays where it is.
                    </p>
                  )}
                  {open === null && <p className="tr-note is-warn">Your positions could not be read just now. Any that are open stay open and are no longer looked after here.</p>}
                  {reading && <p className="tr-note">Reading your positions…</p>}
                  {fresh.length > 0 && (
                    <p className="tr-note is-warn">
                      {many(fresh.length, "stock has", "stocks have")} an order waiting at Zerodha ({fresh.join(", ")}). It can still fill, and a position it opens gets no stop from here. Cancel it first if it should not.
                    </p>
                  )}
                  <p className="tr-note">It closes nothing and cancels nothing at Zerodha.</p>
                </>
              ) : (
                <p>
                  This turns ON what “Turn all off” switched off: {back ? back.labels.join(", ") : ""}. <b>Trading is not among them</b>. {(back && back.trading) || "Switch it ON yourself."}
                  {back && back.live ? " The Risk Guardian was Live: it comes back as Trailing stops only, and you go Live again yourself." : ""}
                </p>
              )}
              <footer className="tr-dialog__foot">
                <button type="button" className={asking === "off" ? "tr-btn tr-btn--danger tr-btn--lg" : "adm-btn adm-btn--solid"} disabled={going || reading || (asking === "on" && !back)} onClick={() => go(asking === "on")}>
                  {going ? "Switching and checking" : asking === "off" ? "Turn everything off" : "Turn them on"}
                </button>
                <button type="button" className="adm-btn adm-btn--ghost" onClick={close} disabled={going}>
                  Cancel
                </button>
              </footer>
            </>
          )}
        </Dialog>
      )}
    </>
  );
}
