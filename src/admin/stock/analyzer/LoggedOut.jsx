import React from "react";
import { useAuth } from "../../auth";

/** 29 Dec 2026: Zerodha is set up and only its login has ended (each morning, or mid-session): say that, not a tour of the Desk. */
export default function LoggedOut({ status }) {
  const { user } = useAuth();
  const mayLogin = Boolean(user && (user.role === "superadmin" || user.owner)); // the server's own rule, as in ConnectDialog
  return (
    <section className="an-card an-empty" style={{ display: "grid", gap: 10, justifyItems: "start" }}>
      <h2>{status.marketHours ? "The market is open and Zerodha is not logged in" : "Zerodha is not logged in"}</h2>
      <p>Prices, calls and your positions cannot be read until the login is done. Positions and orders already placed stay at Zerodha: check them in Kite if it is urgent.</p>
      {status.kite.lastError && <p className="adm-small">{status.kite.lastError}</p>}
      {mayLogin ? (
        <a className="adm-btn adm-btn--solid" href="/api/admin/market/kite/login">
          Log in to Kite
        </a>
      ) : (
        <p className="adm-small">Only a superadmin can log the site’s Zerodha account in.</p>
      )}
    </section>
  );
}
