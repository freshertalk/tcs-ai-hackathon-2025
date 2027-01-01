// The terminal's top bar: where you are (workspaces), what state everything is in (market
// open, Zerodha connected, trading switch, the day's P&L) and the few controls that apply
// everywhere (theme, shortcuts, hover help, sign out).

import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api";
import { adminPath } from "../../paths";
import LiveBadge from "../../LiveBadge";
import ShubhLabh from "./ShubhLabh";
import { entriesOf, pageOf, rememberPage } from "./groups";
import BrandMark from "../../BrandMark";
import AccountMenu from "../../AccountMenu";
import { setTipsEnabled, useTipsEnabled } from "../../help/TipLayer";
import { useTrade } from "../trade/TradeContext";
import { useAlerts } from "./AlertsContext";
import AlertsPanel from "./AlertsPanel";
import ResearchButton from "./ResearchPanel";
import { GoalPill } from "../trade/DailyGoal";
import { pulseOf, useLiveBook } from "../trade/liveBook";
import { chargesTip, signedRs } from "../trade/dayCharges";
import { useStreamState } from "../analyzer/liveTicks";
import { everyVisible } from "../../visible";
import { onTopics } from "../../live";
import { exchangeNow, startExchangeClock, clockStatus } from "../../clock/exchangeClock";

const IST = 5.5 * 3600 * 1000;

// NSE's trading calendar for today (23 Nov 2026): the clock alone would call a holiday "open" at 9:15. Today's entry comes
// from the server's next-session answer (market/nse-holidays.js, which reads NSE's own holiday list) — the same answer
// as the /vdesk strip and the Calendar page. Shared by every clock on the page; asked at most once a minute.
let calToday = null; // { date, trading, holiday, special }
let calAsked = 0;
const calListeners = new Set();
function askCalendar(force = false) {
  if (!force && Date.now() - calAsked < 60000) return;
  calAsked = Date.now();
  api("/api/admin/market/next-session")
    .then((d) => {
      if (!d || !d.today || !d.today.date) return;
      calToday = { date: d.today.date, trading: Boolean(d.today.trading), holiday: d.today.holiday || "", special: d.today.special || "" };
      calListeners.forEach((f) => f());
    })
    .catch(() => {});
}

const ENDING = 15 * 60 + 10; // from 3:10 PM the clock of an open market is red and bold: the close is near (1 Jan 2027, the owner)
function istNow() {
  // NSE's time, not this computer's (clock/exchangeClock.js: measured against the server's time-server-checked clock)
  const d = new Date(exchangeNow() + IST);
  const m = d.getUTCHours() * 60 + d.getUTCMinutes();
  const dow = d.getUTCDay();
  const open = dow >= 1 && dow <= 5 && m >= 9 * 60 + 15 && m < 15 * 60 + 30;
  const pre = dow >= 1 && dow <= 5 && m >= 9 * 60 && m < 9 * 60 + 15;
  const time = d.toISOString().slice(11, 19);
  // by NSE's calendar when the server has said what today is: shut on a holiday, open on a special weekend session
  const cal = calToday && calToday.date === d.toISOString().slice(0, 10) ? calToday : null;
  if (cal && !cal.trading) return { time, state: "closed", holiday: cal.holiday || (dow === 0 || dow === 6 ? "" : "Market holiday") };
  if (cal && cal.trading && cal.special) {
    const sOpen = m >= 9 * 60 + 15 && m < 15 * 60 + 30;
    const sPre = m >= 9 * 60 && m < 9 * 60 + 15;
    return { time, state: sOpen ? "open" : sPre ? "pre-open" : "closed", special: cal.special, ending: sOpen && m >= ENDING };
  }
  return { time, state: open ? "open" : pre ? "pre-open" : "closed", ending: open && m >= ENDING };
}

export function useClock() {
  const [now, setNow] = useState(istNow);
  useEffect(() => {
    startExchangeClock();
    let timer = null;
    let alive = true;
    // turn over on the exact edge of NSE's second, not on a free-running timer that lags by up to a second
    const tick = () => {
      if (!alive) return;
      setNow(istNow());
      // a new IST day: ask what it is (holiday or not) — once; the server's "holidays" event covers any change
      if (!calToday || calToday.date !== new Date(exchangeNow() + IST).toISOString().slice(0, 10)) askCalendar();
      timer = setTimeout(tick, 1000 - (exchangeNow() % 1000) + 2);
    };
    tick();
    const onCal = () => setNow(istNow());
    calListeners.add(onCal);
    askCalendar();
    // NSE's list changing at the source reaches the clock at once (no polling: the live channel says when)
    const unlive = onTopics(["holidays"], () => askCalendar(true));
    return () => {
      alive = false;
      clearTimeout(timer);
      calListeners.delete(onCal);
      unlive();
    };
  }, []);
  return now;
}

/** How the connection reads, in the top bar and under "More" on a phone: answering, logged in but silent (29 Dec 2026), demo, or off. */
export function kiteLight(kite) {
  const connected = Boolean(kite && kite.mode === "kite");
  const quiet = connected && kite.answering === false;
  return { connected, quiet, tone: quiet ? "warn" : connected ? "ok" : kite && kite.mode === "demo" ? "warn" : "off" };
}

/**
 * Whether Zerodha is connected: re-read every minute (the session dies at 6 AM), and at once whenever the
 * live stream changes state (the session ended, the stream came back) or the account says it changed.
 */
export function useKite() {
  const [k, setK] = useState(null);
  const stream = useStreamState();
  const trade = useTrade();
  const tradeConnected = trade ? Boolean(trade.connected) : null;
  const misses = useRef(0);
  useEffect(() => {
    let alive = true;
    const read = () =>
      api("/api/admin/market/status")
        .then((s) => {
          if (!alive) return;
          misses.current = 0;
          setK({ mode: s.mode, user: s.kite && s.kite.user, expiresAt: s.kite && s.kite.expiresAt, answering: !(s.kite && s.kite.answering === false) });
        })
        .catch(() => {
          // one read that failed on the way is not "Kite offline": only the second in a row is (28 Dec 2026)
          if (!alive) return;
          misses.current += 1;
          if (misses.current > 1) setK(null);
        });
    read();
    const stop = everyVisible(read, 60000, { topics: ["market", "trading", "health"] });
    return () => {
      alive = false;
      stop();
    };
  }, [stream.state, tradeConnected]);
  return k;
}

function UserMenu() {
  const tips = useTipsEnabled();
  // the account menu every header shares (AccountMenu.jsx): your name, email and role, My profile, then the terminal's
  // own two — the dashboard and the hover help — and Sign out
  return (
    <AccountMenu
      className="tm-user"
      extra={(close) => (
        <>
          <Link role="menuitem" className="acm__item" to={adminPath()} onClick={close}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z" />
            </svg>
            <span>Dashboard</span>
          </Link>
          <button type="button" role="menuitemcheckbox" aria-checked={tips} className="acm__item" onClick={() => setTipsEnabled(!tips)}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M9.6 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.4M12 16.6v.2" />
            </svg>
            <span>Hover help: {tips ? "on" : "off"}</span>
          </button>
        </>
      )}
    />
  );
}

/**
 * Today's P&L in the bar, and under it (8 Dec 2026, the owner: "below to that display the brokerage+taxes as well and net
 * profit/loss as well") the day's charges & taxes and the net P&L — an estimate by Zerodha's published rates that moves with
 * every streamed price (trade/dayCharges.js). Until the server has read today's trades the pill is the one line it was.
 */
export function PnlPill({ pulse, onClick }) {
  const c = pulse.charges;
  const tip = `Today’s P&L on all positions, open and closed (the day’s M2M, by Zerodha’s own formula)${pulse.live ? ", live: it moves with every streamed price" : ", as Zerodha last reported it"}.${c ? ` ${chargesTip(c)}` : " Before charges."}`;
  return (
    <button type="button" className={`tm-pill tm-pill--btn tm-pnl ${c ? "tm-pnl--net" : ""} ${pulse.pnl > 0 ? "is-up" : pulse.pnl < 0 ? "is-down" : ""}`} onClick={onClick} data-tip={tip}>
      <span className="tm-pnl__row">
        <span className="tm-x">P&amp;L </span>
        <b>{signedRs(pulse.pnl)}</b>
        <small className="tm-x">{pulse.open} open</small>
      </span>
      {c && (
        <span className="tm-pnl__sub">
          <span className="tm-pnl__chg">
            <span className="tm-pnl__long">Charges</span>
            <span className="tm-pnl__short">Chg</span> <em>₹{Math.abs(c.total).toLocaleString("en-IN", { maximumFractionDigits: 0 })}</em>
          </span>
          <span className="tm-pnl__dot" aria-hidden="true">·</span>
          <span className="tm-pnl__net">
            Net <strong className={c.net > 0 ? "is-up" : c.net < 0 ? "is-down" : ""}>{signedRs(c.net, 0)}</strong>
          </span>
        </span>
      )}
    </button>
  );
}

/** The six entries; the pages of the open group follow in the same row (terminal/groups.js). */
export function WorkspaceTabs({ views, view, onView }) {
  const { id = "", group = "" } = views.find((v) => v.id === view) || {};
  useEffect(() => rememberPage({ id, group }), [id, group]);
  const entries = entriesOf(views);
  const open = entries.find((e) => e.views && e.views.some((v) => v.id === view));
  const tab = (v, first) => {
    const i = views.indexOf(v);
    return (
      <button key={v.id} type="button" role="tab" aria-selected={view === v.id} data-new={first ? "" : undefined} onClick={() => onView(v.id)} data-tip={i < 9 ? `${v.tip} Shortcut: ${i + 1}.` : v.tip}>
        {v.label}
        {i < 9 && <kbd aria-hidden="true">{i + 1}</kbd>}
      </button>
    );
  };
  return (
    <nav className="tm-tabs" role="tablist" aria-label="Workspaces">
      {entries.map((e, i) =>
        e.view ? (
          tab(e.view)
        ) : (
          <button key={e.id} type="button" role="tab" className="tm-group" aria-selected={false} aria-expanded={open === e} data-new={i > 0 && entries[i - 1].view ? "" : undefined} onClick={() => open !== e && onView(pageOf(e))} data-tip={`${e.views.map((v) => v.label).join(", ")}.`}>
            {e.label}
          </button>
        )
      )}
      {open && open.views.map((v, i) => tab(v, i === 0))}
    </nav>
  );
}

export default function TopBar({ views, view, onView, theme, onTheme, onHelp, onPalette, symbol, alertsOpen, onAlerts }) {
  const alerts = useAlerts();
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || "");
  const clock = useClock();
  const kite = useKite();
  const trade = useTrade();
  // today's P&L from the live book: it moves with every streamed tick (liveBook.js)
  const book = useLiveBook();
  const pulse = trade ? pulseOf(book) || trade.pulse : null;
  // 29 Dec 2026: logged in, but Zerodha has not answered the last several requests: amber, not green
  const { connected, quiet, tone: kiteTone } = kiteLight(kite);
  return (
    <header className="tm-top">
      <Link to={adminPath()} className="tm-brand" data-tip="Back to the dashboard.">
        <BrandMark size="sm" />
      </Link>

      <WorkspaceTabs views={views} view={view} onView={onView} />

      <button type="button" className="tm-cmd" onClick={onPalette} data-tip="Search any stock, jump to a workspace, or type a command: “buy sbin 10” opens the order ticket, “alert infy 1500” sets a price alert. Nothing typed here is ever sent as an order without the ticket’s own confirmation.">
        <span aria-hidden="true">⌕</span>
        <span className="tm-cmd__text">
          Find a stock<span className="tm-x"> or type a command</span>
        </span>
        <kbd>{mac ? "⌘" : "Ctrl"} K</kbd>
      </button>

      {/* शुभ ॥ स्वस्तिक ॥ लाभ in the bar's free middle (ShubhLabh.jsx) */}
      <ShubhLabh />


      <div className="tm-status">
        <LiveBadge />
        <span
          className={`tm-pill tm-pill--clock tm-pill--${clock.state}${clock.ending ? " tm-ending" : ""}`}
          data-tip={`${clock.ending ? "The market closes at 3:30 PM. " : ""}NSE’s session (9:15 AM – 3:30 PM IST) by NSE’s trading calendar: weekends and NSE’s own holiday list are counted.${clock.holiday ? ` Today is a market holiday: ${clock.holiday}.` : ""}${clock.special ? ` Today: ${clock.special}.` : ""} The clock is NSE’s time (IST), kept in step with India’s time servers${clockStatus().synced && clockStatus().accuracy != null ? ` to within ±${clockStatus().accuracy} ms` : ""}, not this computer’s. The full list and the next trading day are on the Calendar and on /vdesk.`}
        >
          <i aria-hidden="true" />
          <span className="tm-x">NSE </span>
          {clock.holiday ? "holiday" : clock.state}
          <span className="tm-x"> ·</span> <b>{clock.time}</b>
          <span className="tm-x"> IST</span>
        </span>
        <button
          type="button"
          className={`tm-pill tm-pill--btn tm-pill--kite tm-pill--${kiteTone}`}
          onClick={() => onView("analyzer")}
          data-tip={quiet ? "Zerodha is logged in but has not answered the last several requests. Prices and calls on screen may be old; it is tried again by itself. If you must act now, use Kite." : connected ? `Zerodha is connected${kite.expiresAt ? ` until ${new Date(kite.expiresAt).toLocaleString(undefined, { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}` : ""}. Live prices and the account come from it.` : "Zerodha is not connected. Open the Desk to log in to Kite (once each trading morning)."}
        >
          <i aria-hidden="true" />
          {connected ? (
            <>
              {/* the words stay at every width: an amber dot alone does not say what is wrong */}
              Kite{quiet ? " not answering" : <span className="tm-x">{kite.user ? ` · ${kite.user}` : ""}</span>}
            </>
          ) : kite && kite.mode === "demo" ? (
            <>
              Demo<span className="tm-x"> data</span>
            </>
          ) : (
            <>
              <span className="tm-x">Kite </span>offline
            </>
          )}
        </button>
        {trade && trade.status && trade.status.riskLock && (
          <button type="button" className="tm-pill tm-pill--btn tm-pill--locked" onClick={() => onView("account")} data-tip={`Risk guard: ${trade.status.riskLock.reason} New trades are refused until tomorrow; exits still work.`}>
            <i aria-hidden="true" />
            <span className="tm-x">Risk </span>locked
          </button>
        )}
        {trade && (
          <button type="button" className={`tm-pill tm-pill--btn ${trade.enabled ? "tm-pill--live" : "tm-pill--off"}`} onClick={() => onView("account")} data-tip={trade.enabled ? "Trading is ON: Buy, Sell, Exit and Cancel send real orders. Open Positions to turn it off." : "Trading is OFF: Buy and Sell are disabled. Open Positions to turn it on."}>
            <i aria-hidden="true" />
            <span className="tm-x">Trading </span>
            {trade.enabled ? "ON" : "OFF"}
          </button>
        )}
        {trade && pulse && <PnlPill pulse={pulse} onClick={() => onView("account")} />}
        {trade && trade.goal && <GoalPill goal={trade.goal} onClick={() => onView("account")} />}
        {/* "collect your profit": its alert button is drawn here, so it never lies over the page (CollectGuard.jsx) */}
        <span id="cg-slot" className="cg-slot" />
        {alerts && (
          <span className="tm-bell">
            <button type="button" className={`tm-icon ${alerts.waiting.length ? "has-some" : ""}`} data-alerts-toggle aria-expanded={alertsOpen} aria-label={`Price alerts: ${alerts.waiting.length} waiting`} onClick={() => onAlerts(!alertsOpen)} data-tip="Price alerts: be told when a stock reaches a level. Kept in the database, checked while this terminal is open.">
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8" />
                <path d="M10 20a2 2 0 0 0 4 0" />
              </svg>
              {alerts.waiting.length > 0 && <b>{alerts.waiting.length}</b>}
            </button>
            {alertsOpen && <AlertsPanel symbol={symbol} onClose={() => onAlerts(false)} />}
          </span>
        )}
        <ResearchButton symbol={symbol} />
        {/* 5 Dec 2026: no ॐ (Mandir) button in the header any more; the Mandir card under Settings plays and pauses it. */}
        <button type="button" className="tm-icon" onClick={onTheme} aria-label={theme === "dark" ? "Light theme" : "Dark theme"} data-tip="Switch between dark and light. Shortcut: T.">
          {theme === "dark" ? "☀" : "☾"}
        </button>
        <button type="button" className="tm-icon" onClick={onHelp} aria-label="Keyboard shortcuts" data-tip="Keyboard shortcuts. Shortcut: ?">
          ?
        </button>
        <UserMenu />
      </div>
    </header>
  );
}
