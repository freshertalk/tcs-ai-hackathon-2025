// The way around the terminal on a phone or a tablet: the workspaces sit along the bottom
// edge, under the thumb, instead of in a row of tabs at the top. A phone shows the first
// four and keeps the rest under "More"; a tablet has room for the six entries (groups.js). "More" also holds
// what the slim top bar had to drop: the market clock, the Zerodha connection, the theme.

import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { adminPath } from "../../paths";
import { useTrade } from "../trade/TradeContext";
import { entriesOf } from "./groups";
import { kiteLight, useClock, useKite } from "./TopBar";
import { useMedia } from "./useMedia";

const P = { fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round" };
const ICONS = {
  watchlist: <path {...P} d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />,
  analyzer: <path {...P} d="M3 20h18M4 16l5-6 4 3 7-9" />,
  now: <path {...P} d="M13 3L5 13.5h6L10 21l8-10.5h-6z" />,
  setup: <path {...P} d="M4 6l1.5 1.5L8 5M4 12.5L5.5 14 8 11.5M4 19l1.5 1.5L8 18M11.5 6.5H20M11.5 13H20M11.5 19.5H20" />,
  analysis: <path {...P} d="M3 20h18M7 20V9M7 6V4M12 20v-7M12 10V7M17 20V7M17 4V3" />,
  paper: <path {...P} d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h4" />,
  indices: <path {...P} d="M4 20V13M9 20V8M14 20v-9M19 20V4" />,
  loans: <path {...P} d="M3 10l9-6 9 6M5 10v8M10 10v8M14 10v8M19 10v8M3 21h18" />,
  advisor: (
    <>
      <circle {...P} cx="12" cy="12" r="9" />
      <path {...P} d="M8.2 12.4l2.6 2.6 5-6" />
    </>
  ),
  account: (
    <>
      <rect {...P} x="3" y="7" width="18" height="13" rx="2" />
      <path {...P} d="M8 7V5.5A1.5 1.5 0 0 1 9.5 4h5A1.5 1.5 0 0 1 16 5.5V7M3 13h18" />
    </>
  ),
  journal: <path {...P} d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11M9 8h6" />,
  research: (
    <>
      <circle {...P} cx="11" cy="11" r="6.5" />
      <path {...P} d="M20 20l-4.3-4.3" />
    </>
  ),
  screener: <path {...P} d="M3 5h18l-7 8.5V19l-4-2v-3.5z" />,
  debrief: (
    <>
      <circle {...P} cx="12" cy="12" r="9" />
      <path {...P} d="M12 7v5l3.2 2" />
    </>
  ),
  learning: (
    <>
      <path {...P} d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v15H5.5A1.5 1.5 0 0 0 4 20.5zM20 5.5A1.5 1.5 0 0 0 18.5 4H13v15h5.5a1.5 1.5 0 0 1 1.5 1.5z" />
      <path {...P} d="M6.5 8h2.5M15 8h2.5M6.5 11h2.5M15 11h2.5" />
    </>
  ),
  calendar: (
    <>
      <rect {...P} x="3" y="5" width="18" height="16" rx="2" />
      <path {...P} d="M3 10h18M8 3v4M16 3v4" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1.7" fill="currentColor" />
      <circle cx="12" cy="12" r="1.7" fill="currentColor" />
      <circle cx="19" cy="12" r="1.7" fill="currentColor" />
    </>
  ),
};
const Icon = ({ id }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
    {ICONS[id] || ICONS.more}
  </svg>
);

function MoreSheet({ title = "More", rest, view, onView, theme, onTheme, onAlerts, onClose }) {
  const clock = useClock();
  const kite = useKite();
  const trade = useTrade();
  const { connected, quiet, tone } = kiteLight(kite); // quiet: logged in, and Zerodha not answering (29 Dec 2026)
  useEffect(() => {
    const esc = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onClose]);
  const go = (id) => {
    onView(id);
    onClose();
  };
  return (
    <div className="tm-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="tm-sheet__box">
        <i className="tm-sheet__grip" aria-hidden="true" />
        {rest.length > 0 && (
          <div className="tm-sheet__views">
            {[...new Set(rest.map((v) => v.group || ""))].map((g) => (
              <React.Fragment key={g}>
                {g && <h4>{g}</h4>}
                {rest
                  .filter((v) => (v.group || "") === g)
                  .map((v) => (
                    <button key={v.id} type="button" aria-current={view === v.id ? "page" : undefined} onClick={() => go(v.id)}>
                      <Icon id={v.id} />
                      <b>{v.label}</b>
                    </button>
                  ))}
              </React.Fragment>
            ))}
          </div>
        )}
        <ul className="tm-sheet__status">
          <li>
            <i className={`is-${clock.state === "open" ? "ok" : clock.state === "pre-open" ? "warn" : "off"}`} aria-hidden="true" />
            <span>
              NSE {clock.holiday ? `holiday (${clock.holiday})` : clock.state} · <b>{clock.time}</b> IST
            </span>
          </li>
          <li>
            <i className={`is-${tone}`} aria-hidden="true" />
            <span>{quiet ? "Zerodha is logged in but not answering: prices may be old" : connected ? `Zerodha connected${kite.user ? ` · ${kite.user}` : ""}` : kite && kite.mode === "demo" ? "Demo data — Zerodha is not connected" : "Zerodha is not connected"}</span>
            {!connected && (
              <button type="button" onClick={() => go("analyzer")}>
                Connect
              </button>
            )}
          </li>
          {trade && (
            <li>
              <i className={`is-${trade.enabled ? "live" : "off"}`} aria-hidden="true" />
              <span>Trading is {trade.enabled ? "ON — orders go to your Zerodha account" : "OFF"}</span>
              <button type="button" onClick={() => go("account")}>
                {trade.enabled ? "Switch" : "Open"}
              </button>
            </li>
          )}
          {trade && trade.status && trade.status.riskLock && (
            <li>
              <i className="is-live" aria-hidden="true" />
              <span>Risk guard: {trade.status.riskLock.reason}</span>
            </li>
          )}
        </ul>
        <div className="tm-sheet__acts">
          <button
            type="button"
            onClick={() => {
              onAlerts();
              onClose();
            }}
          >
            Price alerts
          </button>
          <button type="button" onClick={onTheme}>
            {theme === "dark" ? "Light theme" : "Dark theme"}
          </button>
          <Link to={adminPath()} onClick={onClose}>
            Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function BottomNav({ views, view, onView, theme, onTheme, onAlerts }) {
  const [more, setMore] = useState(""); // "": closed; "more", or the id of a group
  const roomy = useMedia("(min-width: 700px)"); // a tablet: the six entries fit in the bar, a group opens its own pages (31 Dec 2026)
  const entries = entriesOf(views);
  const shown = roomy ? entries : views.slice(0, 4).map((v) => ({ id: v.id, label: v.label, view: v }));
  const rest = roomy ? [] : views.slice(4);
  const group = entries.find((e) => e.id === more);
  return (
    <>
      <nav className="tm-bnav" aria-label="Workspaces">
        {shown.map((e) =>
          e.view ? (
            <button key={e.id} type="button" aria-current={view === e.id ? "page" : undefined} onClick={() => onView(e.id)}>
              <Icon id={e.id} />
              <span>{e.label}</span>
            </button>
          ) : (
            <button key={e.id} type="button" className={e.views.some((v) => v.id === view) ? "is-on" : ""} aria-expanded={more === e.id} aria-haspopup="dialog" onClick={() => setMore(e.id)}>
              <Icon id={e.views[0].id} />
              <span>{e.label}</span>
            </button>
          )
        )}
        <button type="button" className={rest.some((v) => v.id === view) ? "is-on" : ""} aria-expanded={more === "more"} aria-haspopup="dialog" onClick={() => setMore("more")}>
          <Icon id="more" />
          <span>More</span>
        </button>
      </nav>
      {more && <MoreSheet title={group ? group.label : "More"} rest={group ? group.views : rest} view={view} onView={onView} theme={theme} onTheme={onTheme} onAlerts={onAlerts} onClose={() => setMore("")} />}
    </>
  );
}
