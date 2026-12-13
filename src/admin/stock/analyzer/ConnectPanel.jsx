import React, { useEffect, useRef, useState } from "react";
import "./conn.css";
import { snack } from "../../ux/snack";
import ConnectDialog from "./ConnectDialog";

/**
 * Where the prices come from — kept out of the way: a very small status button at the left of the desk's top row, and
 * everything else (the words, the buttons, the setup steps) in a dialog it opens. Three states:
 *   connected      live Zerodha data until 6 AM tomorrow
 *   configured     key + secret saved; needs today's Kite login
 *   not set up     instructions + the form
 * Demo data can be switched on at any time before Zerodha is connected.
 */
export default function ConnectPanel({ status, flash, onStatus, startOpen, loginHref = "/api/admin/market/kite/login" }) {
  const k = status.kite;
  // the dialog opens by itself only when there is something to act on: nothing set up yet, or the result of a Kite login
  // since 28 Nov 2026 a SUCCESSFUL login leaves the Desk clear: the good news is a short note at the bottom, not a dialog
  // over the page (the dialog still opens for a failed login, where the reason must be read, and on the button any time)
  const [dlg, setDlg] = useState(Boolean(startOpen) || Boolean(flash && flash.kind !== "ok"));
  useEffect(() => {
    if (flash && flash.kind === "ok") snack(flash.text, { tone: "ok", key: "kite-login", ms: 6000 });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const back = useRef(null);
  const [root, setRoot] = useState(null); // where the dialog is drawn: the .adm root, found once the button is on the page
  useEffect(() => {
    setRoot((back.current && back.current.closest(".adm")) || null);
  }, []);
  const dot = status.mode === "kite" ? "is-on" : status.mode === "demo" ? "is-demo" : "";
  const label = status.mode === "kite" ? "Live" : status.mode === "demo" ? "Demo data" : k.configured ? "Log in" : "Connect";
  const words = status.mode === "kite" ? `Live data from Zerodha${k.user ? ` · ${k.user}` : ""}` : status.mode === "demo" ? "Demo data — not real prices" : k.configured ? "Zerodha is not logged in today" : "No market data connected";

  const close = () => {
    setDlg(false);
    if (back.current) back.current.focus();
  };
  return (
    <>
      <button
        ref={back}
        type="button"
        className={`conn-btn ${dot} ${status.mode === "kite" ? "" : "conn-btn--text"}`}
        aria-haspopup="dialog"
        aria-expanded={dlg}
        aria-label={`Market data connection: ${words}. Open details.`}
        data-tip={`${words}. Press for the connection, its buttons and the Zerodha setup.`}
        onClick={() => setDlg(true)}
      >
        <i className="conn__dot" aria-hidden="true" />
        {status.mode !== "kite" && <span>{label}</span>}
      </button>

      {dlg && <ConnectDialog status={status} flash={flash} onStatus={onStatus} startSetup={Boolean(startOpen)} onClose={close} root={root} loginHref={loginHref} />}
    </>
  );
}
