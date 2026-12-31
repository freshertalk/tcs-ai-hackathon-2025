// The Zerodha bar at the top of /vdesk (13 Dec 2026, the owner: "connecting with Zerodha account should be from here itself
// on top … make some arrangement that from here itself we can connect with Zerodha account").
//
// One slim line under the greeting that says whether Zerodha is connected and, when it is not, carries the button that
// connects it — without a trip to the Desk:
//   a superadmin   the SITE's connection: "Log in to Kite" (one press each trading morning; the login comes back to this
//                  page), "Connect Zerodha" when no key is saved yet, and the same dialog the Desk opens for the details,
//                  the key and Disconnect. Beside it the Trading switch as it stands (read here; changed on Positions or
//                  by a card in TradeAI; left out while "Trading now" below already shows it), and "People's accounts" (who may trade on their own Kite ID).
//   a member whose own account the owner switched on: THEIR connection, with their own "Log in to Kite" and "Manage".
//   anyone else    whether the site's live prices are connected: words only, no button (the server would refuse one).
// Zerodha's password and 2FA are typed on Zerodha's own page, never here. This bar reads; it sends no order.
// It replaces the "Zerodha" and "Trading switch" cells of the old status row and the "Zerodha accounts" card lower down.

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import "./zerodha-bar.css";
import { api } from "../api";
import { useAuth } from "../auth";
import { adminPath } from "../paths";
import { everyVisible } from "../visible";
import { snack } from "../ux/snack";
import ConnectDialog from "../stock/analyzer/ConnectDialog";
import ZerodhaAccounts from "../ZerodhaAccounts";

export const HOME_LOGIN = "/api/admin/market/kite/login?from=home";
const OWN_LOGIN = "/api/admin/accounts/kite/login";
const positions = () => `${adminPath("/stock-report")}?view=account`;
const until = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", hour: "numeric", minute: "2-digit" }) : "");

/** What the bar says for the site's connection (a superadmin's), from GET /api/admin/market/status. */
export function siteWords(st) {
  if (!st) return { tone: "wait", head: "Reading the connection…", sub: "Prices and account in a moment" };
  const k = st.kite || {};
  if (st.mode === "kite") return { tone: "on", head: `Connected${k.user ? ` · ${k.user}` : ""}`, sub: `Live prices and your account${k.expiresAt ? `, until ${until(k.expiresAt)}` : ""}` };
  if (st.mode === "demo") return { tone: "demo", head: "Demo data", sub: k.configured ? "Made-up prices. Log in to Kite for the real market." : "Made-up prices. Connect Zerodha for the real market." };
  if (k.configured) return { tone: "off", head: "Not logged in today", sub: "Zerodha ends every session at 6 AM: one login each trading morning" };
  return { tone: "off", head: "Not set up", sub: "Save your Kite Connect key once, then log in each trading morning" };
}

/** What it says for a member's OWN account, from GET /api/admin/accounts/me. */
export function ownWords(me) {
  if (me.connected) return { tone: "on", head: `Connected${me.user ? ` · ${me.user}` : ""}`, sub: `Your own account${me.expiresAt ? `, until ${until(me.expiresAt)}` : ""}` };
  if (me.configured) return { tone: "off", head: "Not logged in today", sub: "Zerodha ends every session at 6 AM: one login each trading morning" };
  return { tone: "off", head: "No key yet", sub: "Add your own Kite Connect key, then log in each trading morning" };
}

/** A dialog drawn at the private area's root: Escape and the backdrop close it, Tab stays inside, the page behind holds still. */
function Sheet({ title, onClose, root, children }) {
  const box = useRef(null);
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab" && box.current) {
        const f = [...box.current.querySelectorAll('a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => x.offsetParent !== null);
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) {
          e.preventDefault();
          f[f.length - 1].focus();
        } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) {
          e.preventDefault();
          f[0].focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    const t = setTimeout(() => box.current && box.current.focus(), 30);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", onKey);
      clearTimeout(t);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const node = (
    <div className="tr-modal zb-modal" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section ref={box} tabIndex={-1} className="tr-dialog zb-dlg" role="dialog" aria-modal="true" aria-label={title}>
        <header className="zb-dlg__head">
          <h3>{title}</h3>
          <button type="button" className="conn-dlg__x" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>
        {children}
      </section>
    </div>
  );
  return root ? createPortal(node, root) : node;
}

/** @param tradingShown  the page already shows the Trading switch while connected (Trading now does): the bar then leaves it out */
export default function ZerodhaBar({ tradingShown = false } = {}) {
  const { user } = useAuth();
  const isSuper = Boolean(user && user.role === "superadmin");
  const [params, setParams] = useSearchParams();
  // the result of a Kite login that began here arrives as ?kite=connected | error (the site's) or ?account=… (your own)
  const [flash] = useState(() => {
    const k = params.get("kite");
    const a = params.get("account");
    const reason = params.get("reason") || "The Kite login did not complete.";
    if (k === "connected") return { kind: "ok", text: "Zerodha is connected until 6 AM tomorrow." };
    if (k === "error") return { kind: "error", text: reason };
    if (a === "connected") return { kind: "ok", text: "Your Zerodha account is connected until 6 AM tomorrow." };
    if (a === "error") return { kind: "error", text: reason };
    return null;
  });
  useEffect(() => {
    if (flash && flash.kind === "ok") snack(flash.text, { tone: "ok", key: "kite-login", ms: 6000 });
    if (!params.has("kite") && !params.has("account")) return;
    const next = new URLSearchParams(params);
    for (const k of ["kite", "account", "reason"]) next.delete(k);
    setParams(next, { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const [st, setSt] = useState(null); // the site's connection
  const [me, setMe] = useState(null); // a member's own account
  const [trade, setTrade] = useState(null); // the Trading switch (superadmins)
  const [err, setErr] = useState("");
  const load = useCallback(() => {
    api("/api/admin/market/status")
      .then((x) => {
        if (x && x.kite) {
          setSt(x);
          setErr("");
        }
      })
      .catch((e) => setErr(e.message));
    if (isSuper) api("/api/admin/trading/status").then((t) => t && typeof t.enabled === "boolean" && setTrade(t)).catch(() => {});
    else api("/api/admin/accounts/me").then((x) => x && typeof x.allowed === "boolean" && setMe(x)).catch(() => {});
  }, [isSuper]);
  useEffect(() => {
    load();
    return everyVisible(load, 30000, { topics: ["market", "trading", "accounts"] });
  }, [load]);

  const [dlg, setDlg] = useState(""); // "" | "connect" | "setup" | "people"
  const bar = useRef(null);
  const from = useRef(null); // the button that opened the dialog: the focus goes back to it
  const [root, setRoot] = useState(null);
  useEffect(() => {
    setRoot((bar.current && bar.current.closest(".adm")) || null);
  }, []);
  const open = (which) => (e) => {
    from.current = e.currentTarget;
    setDlg(which);
  };
  const close = () => {
    setDlg("");
    if (from.current) from.current.focus();
    load();
  };

  const own = !isSuper && me && me.allowed;
  const w = own ? ownWords(me) : siteWords(st);
  const k = (st && st.kite) || {};
  const live = st && st.mode === "kite";
  // someone with no connection of their own to make: the site's prices, in words
  const reader = !isSuper && !own;
  const head = reader ? (st ? (live ? "Live prices connected" : st.mode === "demo" ? "Demo data" : "Live prices not connected") : w.head) : w.head;
  const sub = reader ? (st ? (live ? "The site's Zerodha connection is on" : "The owner logs the site in each trading morning") : "") : w.sub;
  return (
    <section ref={bar} className={`zb is-${w.tone}`} aria-label="Zerodha connection">
      <div className="zb-row">
        <span className="zb-state" role="status">
          <i className="zb-dot" aria-hidden="true" />
          <span className="zb-name">{own ? "Your Zerodha" : "Zerodha"}</span>
          <b className="zb-head">{head}</b>
          {sub ? <small className="zb-sub">{sub}</small> : null}
        </span>
        <span className="zb-acts">
          {isSuper && st && !live && k.configured && (
            <a className="adm-btn adm-btn--solid adm-btn--sm" href={HOME_LOGIN} data-tip="Opens Zerodha's own login page; your password and 2FA are typed there, never on this site. You come back to this page, connected until 6 AM tomorrow.">
              Log in to Kite
            </a>
          )}
          {isSuper && st && !live && !k.configured && (
            <button type="button" className="adm-btn adm-btn--solid adm-btn--sm" aria-haspopup="dialog" onClick={open("setup")} data-tip="Save your Kite Connect key and secret here (once), then log in to Kite. The steps are in the dialog.">
              Connect Zerodha
            </button>
          )}
          {own && me.configured && !me.connected && (
            <a className="adm-btn adm-btn--solid adm-btn--sm" href={OWN_LOGIN} data-tip="Opens Zerodha's own login page. Your password and 2FA are typed there, never on this site.">
              Log in to Kite
            </a>
          )}
          {own && !me.configured && (
            <button type="button" className="adm-btn adm-btn--solid adm-btn--sm" aria-haspopup="dialog" onClick={open("people")}>
              Connect Zerodha
            </button>
          )}
          {isSuper && trade && !(tradingShown && live) && (
            <a className={`zb-chip ${trade.enabled ? "is-live" : "is-off"}`} href={positions()} target="_blank" rel="noopener noreferrer" data-tip={`The master switch for orders from this site is ${trade.enabled ? "ON: an order you confirm goes to Zerodha" : "OFF: no order can be sent"}. It is changed on Positions, or by a card in TradeAI. Opens Positions in a new tab.`}>
              <i aria-hidden="true" />
              Trading {trade.enabled ? "ON" : "OFF"}
            </a>
          )}
          {isSuper && st && (
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" aria-haspopup="dialog" onClick={open("connect")} data-tip="The connection in full: demo data, Disconnect, and the Zerodha setup (the key and its steps).">
              {live ? "Details" : "Setup"}
            </button>
          )}
          {isSuper && (
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" aria-haspopup="dialog" onClick={open("people")} data-tip="Let someone you have added trade on their own Kite ID from this site. Each account is separate from yours.">
              <span>
                <i>People’s </i>accounts
              </span>
            </button>
          )}
          {own && me.configured && (
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" aria-haspopup="dialog" onClick={open("people")}>
              Manage
            </button>
          )}
        </span>
      </div>
      {flash && flash.kind === "error" && !(own ? me.connected : live) && (
        <p className="adm-alert adm-alert--error zb-note" role="alert">
          {flash.text}
        </p>
      )}
      {isSuper && st && !live && k.lastError && !(flash && flash.kind === "error") && <p className="adm-alert adm-alert--info zb-note">{k.lastError}</p>}
      {err && !st && <p className="adm-alert adm-alert--info zb-note">The connection could not be read: {err}</p>}

      {(dlg === "connect" || dlg === "setup") && st && (
        <ConnectDialog
          status={st}
          flash={flash && flash.kind === "error" ? flash : null}
          onStatus={(x) => x && x.kite && setSt((cur) => ({ ...(cur || {}), ...x }))}
          startSetup={dlg === "setup"}
          onClose={close}
          root={root}
          loginHref={HOME_LOGIN}
        />
      )}
      {dlg === "people" && (
        <Sheet title={isSuper ? "People’s own Zerodha accounts" : "Your Zerodha account"} onClose={close} root={root}>
          <ZerodhaAccounts jump={false} />
        </Sheet>
      )}
    </section>
  );
}
