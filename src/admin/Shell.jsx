import React, { useState } from "react";
import { BRAND } from "./brand";
import { Link } from "react-router-dom";
import { useAuth } from "./auth";
import { adminPath } from "./paths";
import { setTipsEnabled, useTipsEnabled } from "./help/TipLayer";
import { useDeskTheme } from "./stock/analyzer/theme";
import LiveBadge from "./LiveBadge";
import BrandMark from "./BrandMark";
import AccountMenu from "./AccountMenu";
import ShubhLabh from "./stock/terminal/ShubhLabh";

const HINT_KEY = "vpt.tips.hint";

/** Shown until dismissed: says that resting the pointer on things explains them. */
function TipsHint({ wrap }) {
  const on = useTipsEnabled();
  const [seen, setSeen] = useState(() => {
    try {
      return window.localStorage.getItem(HINT_KEY) === "1";
    } catch (_) {
      return false;
    }
  });
  if (seen || !on) return null;
  const done = () => {
    try {
      window.localStorage.setItem(HINT_KEY, "1");
    } catch (_) {
      /* private mode — it will simply show again next time */
    }
    setSeen(true);
  };
  return (
    <div className="adm-hintbar" role="note">
      <div className={`${wrap} adm-hintbar__row`}>
        <p>
          <b>Help is built in.</b> Rest the pointer on any label, number or button to see what it means. On a phone, tap the label.
        </p>
        <button type="button" onClick={done}>
          Got it
        </button>
      </div>
    </div>
  );
}

/**
 * The frame around every signed-in screen: header, breadcrumb, user chip.
 * `notice` renders ABOVE the header — the dashboard uses it for the
 * "personal setup" strip. `foot={false}`: a page laid out as an app (TradeAI) ends at its own edge.
 */
export default function Shell({ crumb, notice, children, narrow, wide, fluid, shubh = false, foot = true }) {
  // fluid: use the whole window (the trading desk); wide: a roomier column
  const wrap = fluid ? "adm-wrap adm-wrap--fluid" : wide ? "adm-wrap adm-wrap--wide" : "adm-wrap";
  const { user } = useAuth();
  const tips = useTipsEnabled();
  // the same dark / light choice as the trading terminal, on every page of the private area
  const [theme, toggleTheme] = useDeskTheme();

  return (
    <>
      {notice}
      <header className="adm-head">
        <div className={`${wrap} adm-head__row`}>
          <nav className="adm-crumbs" aria-label="Breadcrumb">
            <Link to={adminPath()} className="adm-brand" aria-label={`${BRAND.full}. Back to the dashboard.`} data-tip="Back to the dashboard.">
              {/* the trading area's brand: the DrishtiAI logo, the name, "AI Trading Advisor" under it */}
              <BrandMark />
            </Link>
            {crumb && (
              <span className="adm-crumbs__page">
                <span aria-hidden="true">/</span>
                <span aria-current="page">{crumb}</span>
              </span>
            )}
          </nav>
          {/* शुभ ॥ स्वस्तिक ॥ लाभ in the middle of the header (the terminal's top bar has the same, ShubhLabh.jsx) */}
          {shubh && <ShubhLabh />}
          {user && (
            <div className="adm-user">
              {/* 24 Nov 2026: no full name and no Sign out button in the header — your photo opens the account menu
                  (full name, My profile, Sign out), as in the terminal. */}
              <LiveBadge />
              {/* 5 Dec 2026: the ॐ (Mandir) button is no longer in the header (owner's call); the Mandir card under Settings
                  still plays and pauses it. TempleButton stays in temple/Temple.jsx. */}
              <button type="button" className="tm-icon" onClick={toggleTheme} aria-label={theme === "dark" ? "Light theme" : "Dark theme"} data-tip="Switch between dark and light, here and in the trading terminal.">
                {theme === "dark" ? "☀" : "☾"}
              </button>
              <AccountMenu />
            </div>
          )}
        </div>
      </header>
      <TipsHint wrap={wrap} />
      <main className={`${wrap} adm-main ${narrow ? "adm-main--narrow" : ""} ${fluid ? "adm-main--fluid" : ""}`}>{children}</main>
      {foot && <footer className={`adm-foot ${wrap}`}>
        <span>Private area · not indexed · not for public use</span>
        <button
          type="button"
          className="adm-foot__tips"
          aria-pressed={tips}
          onClick={() => setTipsEnabled(!tips)}
          data-tip="The explanations that appear when the pointer rests on a label or a button. Press to turn them off."
        >
          Hover help: {tips ? "on" : "off"}
        </button>
      </footer>}
    </>
  );
}
