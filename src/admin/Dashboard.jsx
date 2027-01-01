// The home of the private area, laid out as Zerodha Kite lays out its dashboard (fourth design, 27 Nov 2026; look in
// home-kite.css, home-soft.css) and, since 13 Dec 2026, compact and cut down to what a trading day uses (the owner:
// "redesign /vdesk … delete the not required sections or duplicate sections … connecting with Zerodha account should be
// from here itself on top … use compact view … best for day trading"; look in home-compact.css):
//   AT THE TOP   one slim greeting card (the name, the date, the role; the hide-amounts switch; ONE way in, the terminal),
//                then the Zerodha bar (home/ZerodhaBar.jsx): whether Zerodha is connected, the button that connects it, the
//                Trading switch as it stands; then the page's parts as a row of tabs that stays on screen
//   THE PARTS    (30 Dec 2026; home/HomeParts.jsx: before, everything stood one under the other, seven phone screens of it)
//                Today: Trading now, your open positions, the indices, what is in play, and the next trading day by NSE's
//                calendar (first outside trading hours) · Ideas: the day's ideas and what to know before a trade ·
//                Account: your account, your trading days, exit timing · Market: the charts, and which engines are proven ·
//                Workspaces: every way in, once, with learning and the owner's Personal things · Settings
//   TAKEN OUT    on 13 Dec 2026, each because the page already said it elsewhere: the status row "Market & desk" (the
//                session is in Trading now, Zerodha and the Trading switch are in the Zerodha bar), "Today at a glance"
//                (the paper robot, the month, the autopilot and the next session's trenders each have their own page), the
//                three large tiles "TradeAI, Paper & Social Media" (entries of the workspaces list now), the header's
//                "Research" and "Ask TradeAI" buttons, and the "Zerodha accounts" card (opened from the Zerodha bar).
// What you hid under Customize is not drawn; a workspace you may not open never is. Every link into the terminal opens it in its
// own tab.

import "./home.css";
import "./home-kite.css";
import "./home-soft.css";
import "./home-compact.css";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "./api";
import { useAuth } from "./auth";
import { adminPath } from "./paths";
import Shell from "./Shell";
import { useAiStatus } from "./aiStatus";
import SystemRow from "./SystemRow";
import { IconArrow, IconChart, IconKey, IconMail, IconShield, IconUsers } from "./icons";
import { usePrefs } from "./prefs";
import { mayOpen } from "./workspaces";
import CustomizeCard from "./CustomizeCard";
import LearningCard from "./LearningCard";
import { PrivacyToggle } from "./privacy";
import { Avatar } from "./AccountMenu";
import NextSession, { useNextSession } from "./NextSession";
import { exchangeNow, useExchangeNow } from "./clock/exchangeClock";
import Controls from "./controls/Controls";
import FirstSight from "./home/FirstSight";
import TradingDays from "./home/TradingDays";
import RetroDays from "./home/RetroDays";
import Fold from "./home/Fold";
import { HomePart, HomeTabs } from "./home/HomeParts";
import ZerodhaBar from "./home/ZerodhaBar";
import { liveHours } from "./home/sessionRail";
import { usePageTab } from "./ux/PageKit";

const WORKSPACES = [
  { view: "watchlist", label: "Watchlist", text: "Your stocks with price, delivery, open interest, RSI and the desk’s view" },
  { view: "", label: "Desk", text: "Chart, live call, order book, 5- and 15-minute forecast" },
  { view: "now", label: "Now", text: "Every followed stock, your positions, the market and the systems, live" },
  { view: "research", label: "Research", text: "Pre- and post-market, autopilot" },
  { view: "advisor", label: "Advisor", text: "Measured odds for the watchlist" },
  { view: "screener", label: "Screener", text: "Top gainers, losers, RSI" },
  { view: "account", label: "Positions", text: "Positions, orders, funds", superOnly: true, traderOk: true },
  { view: "indices", label: "Indices", text: "NIFTY & SENSEX by month and year, projected" },
  { view: "analysis", label: "Trade Analysis", text: "Every day: profit, loss, taxes", superOnly: true },
  { view: "calendar", label: "Calendar", text: "Expiries, holidays and time zones" },
  { view: "journal", label: "Journal", text: "Every trade, scored", superOnly: true },
  { view: "paper", label: "Paper trading", text: "Play money, live and history" },
  { view: "debrief", label: "Debrief", text: "Today’s calls, replayed" },
  { view: "setup", label: "Trade setup", text: "The morning's fifteen readings, kept current" },
  // opened from here in their own tab, not in the terminal's row of workspaces (27 Nov 2026)
  { view: "learning", label: "Vinaypedia", text: "Vinay's own learning: library, NSE/SEBI updates, lessons" },
  { view: "engine", label: "AI Engine", text: "Every AI rule, and the AI brains" },
  { view: "document", label: "Document", text: "The complete guide, in plain English" },
  // 13 Dec 2026: pages outside the terminal that used to have a large tile each ("TradeAI, Paper & Social Media") or a
  // card of their own (Learning): one entry each here, so the page lists every way in once
  { key: "tradeai", path: "/tradeai", label: "TradeAI", text: "Ask, research, and give the desk a command" },
  { key: "social", path: "/social", label: "Social Media", text: "What traders are talking about, gathered" },
  { key: "academy", path: "/academy", label: "Market Academy", text: "The stock-market course, module by module" },
];
/* a small line icon for each workspace (24×24, drawn with the current text colour) */
const ICONS = {
  Desk: "M3 5h18v11H3zM8 20h8M12 16v4",
  Advisor: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8 12.5l2.7 2.7L16 9.5",
  Positions: "M3 8h18v11H3zM9 8V5h6v3M3 13h18",
  Journal: "M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11",
  "Paper trading": "M7 3h8l4 4v14H7zM15 3v4h4M10 13h6M10 17h6",
  Research: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4",
  Screener: "M4 5h16l-6 7v6l-4 2v-8z",
  Debrief: "M4 12a8 8 0 1 0 3-6.2M4 4v4h4M12 8v4l3 2",
  Calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  "Trade Analysis": "M4 20V10M10 20V4M16 20v-7M22 20H2",
  Indices: "M3 17l5-6 4 3 8-9M15 5h5v5",
  "AI Engine": "M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4",
  Document: "M6 3h9l4 4v14H6zM9 12h7M9 16h7M9 8h3",
  Vinaypedia: "M4 5a2 2 0 0 1 2-2h12v16H6a2 2 0 0 0-2 2zM4 19V5M8 7h6M8 11h6",
  "Trade setup": "M4 4h16v16H4zM4 9h16M9 9v11",
  Loans: "M3 10l9-6 9 6M5 10v8M10 10v8M14 10v8M19 10v8M3 21h18",
  Watchlist: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  TradeAI: "M4 5h16v11H9l-5 4zM8 9h8M8 12h5",
  Social: "M4 11a8 8 0 0 1 16 0M4 11v6M20 11v6M8 21h8M12 3v2",
  "Social Media": "M4 11a8 8 0 0 1 16 0M4 11v6M20 11v6M8 21h8M12 3v2",
  "Market Academy": "M3 9l9-5 9 5-9 5zM7 11.5V16c1.5 1.3 3.2 2 5 2s3.5-.7 5-2v-4.5M21 9v6",
  Now: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2",
};
const GROUPS = [
  { id: "trade", name: "Trade", note: "while the market is open", labels: ["Watchlist", "Desk", "Positions", "Now", "Trade setup", "Research", "Screener", "Advisor", "TradeAI", "Paper trading"] },
  { id: "analyse", name: "Analyse", note: "before and after", labels: ["Journal", "Debrief", "Trade Analysis", "Indices", "Calendar", "Social Media"] },
  { id: "learn", name: "Learn", note: "how it thinks", labels: ["Market Academy", "Vinaypedia", "AI Engine", "Document"] },
];
const WsIcon = ({ label }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={ICONS[label] || ICONS.Desk} />
  </svg>
);
const terminal = (view) => `${adminPath("/stock-report")}${view ? `?view=${view}` : ""}`;
/** Where a directory entry opens: a workspace of the terminal, or a page of its own. */
const hrefOf = (w) => (w.path ? adminPath(w.path) : terminal(w.view));
// the workspaces a trading day uses, in the order they are reached for ("Trading now" opens them, 11 Dec 2026)
const LAUNCH = ["Watchlist", "Desk", "Positions", "Now", "Trade setup", "Screener", "TradeAI"];

function greeting(date = new Date()) {
  const h = date.getHours();
  if (h < 5) return "Working late";
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  if (h < 22) return "Good evening";
  return "Good night";
}
/** The greeting by the hour in India (NSE's clock), wherever this computer is. */
function greetingIst(ms = exchangeNow()) {
  const h = new Date(ms + 5.5 * 3600000).getUTCHours();
  return greeting({ getHours: () => h });
}
function firstName(user) {
  const raw = (user.name || "").trim().split(/\s+/)[0] || "there";
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/** One settings tile. `to` makes it a link (in-app), `href` opens another page in a new tab. */
function Setting({ to, href, external, icon, title, text, status, tip }) {
  const body = (
    <>
      <span className="hm-set__ico">{icon}</span>
      <span className="hm-set__body">
        <b>{title}</b>
        <small>{text}</small>
      </span>
      {status && <span className={`hm-set__s ${status.on ? "is-on" : ""}`}>{status.label}</span>}
    </>
  );
  return external ? (
    <a className="hm-set" href={href} target="_blank" rel="noopener noreferrer" data-tip={tip}>
      {body}
    </a>
  ) : (
    <Link className="hm-set" to={to} data-tip={tip}>
      {body}
    </Link>
  );
}

function Workspaces({ user, hidden = [] }) {
  const [q, setQ] = useState("");
  const box = useRef(null);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;
      e.preventDefault();
      if (box.current) box.current.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // what you may open (your role; your own Zerodha account opens Positions), less what you hid under Customize
  const hide = hidden.join(",");
  const visible = useMemo(() => WORKSPACES.filter((w) => mayOpen(w, user) && (w.path || !hide.split(",").includes(w.view || "analyzer"))), [user, hide]);
  const needle = q.trim().toLowerCase();
  const hit = (w) => !needle || `${w.label} ${w.text}`.toLowerCase().includes(needle);
  const groups = GROUPS.map((g) => ({ ...g, items: g.labels.map((l) => visible.find((w) => w.label === l)).filter((w) => w && hit(w)) })).filter((g) => g.items.length);
  const known = new Set(GROUPS.flatMap((g) => g.labels));
  const rest = visible.filter((w) => !known.has(w.label) && hit(w));
  if (rest.length) groups.push({ id: "more", name: "More", note: "", items: rest });
  return (
    <nav className="hm-card hm-ws" aria-label="Open a workspace" data-jump="Workspaces">
      <div className="hm-ws__head">
        <h2 className="hm-h">Workspaces</h2>
        <label className="hm-find">
          <span className="adm-sr">Find a workspace</span>
          <input ref={box} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a workspace…" aria-label="Find a workspace" />
          <kbd aria-hidden="true">/</kbd>
        </label>
      </div>
      {groups.map((g) => (
        <div key={g.id || g.name} className="hm-grp" data-g={g.id}>
          <h3>
            <i aria-hidden="true" />
            {g.name}
            {g.note ? <small> · {g.note}</small> : null}
          </h3>
          <div className="hm-grp__tiles">
            {g.items.map((w) => (
              <a key={w.label} className="hm-tile" href={hrefOf(w)} target="_blank" rel="noopener noreferrer" title={w.text}>
                <span className="hm-tile__ico">
                  <WsIcon label={w.label} />
                </span>
                <span className="hm-tile__txt">
                  <b>{w.label}</b>
                  <small>{w.text}</small>
                </span>
              </a>
            ))}
          </div>
        </div>
      ))}
      {!groups.length && <p className="hm-find__none">No workspace matches “{q}”.</p>}
    </nav>
  );
}

/** A phone: the long list of choices about the page's own look starts folded there (30 Dec 2026), its bar says what is inside. */
const onPhone = () => typeof window.matchMedia === "function" && Boolean((window.matchMedia("(max-width: 640px)") || {}).matches);

export default function Dashboard() {
  const { user, emailReady } = useAuth();
  const [s, setS] = useState(null);
  const ai = useAiStatus();
  useEffect(() => {
    api("/api/admin/settings")
      .then(setS)
      .catch(() => {});
  }, []);
  const isSuper = user.role === "superadmin";
  const { prefs } = usePrefs();
  // the date and greeting by NSE's clock (IST), not this computer's
  const dayNow = new Date(useExchangeNow(60000));
  const today = dayNow.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long", year: "numeric" });
  // "Open the terminal" goes to the workspace you chose under Customize (the Desk unless you chose another)
  const start = WORKSPACES.find((w) => !w.path && (w.view || "analyzer") === prefs.start && mayOpen(w, user) && !prefs.nav.hidden.includes(prefs.start));
  const startView = start ? start.view : "";
  // the next trading day by NSE's calendar: one answer for the strip (drawn at the top for every screen) and the status row
  const ns = useNextSession();
  // from 8:15 AM to 3:45 PM on a trading day the live market leads and the next trading day closes the first part; outside it leads
  const live = liveHours(ns && ns.data ? ns.data.today : null, dayNow.getTime());
  // the page's parts: what is switched off under Customize, or is not this person's, has no tab
  const show = prefs.home;
  const own = isSuper || Boolean(user.trader);
  const tabs = [
    { id: "today", label: "Today", tip: "The session, your money, your open positions, the indices and what is in play." },
    show.market !== false && { id: "ideas", label: "Ideas", tip: "The day's ideas, and what to know before a trade." },
    ((own && show.account !== false) || isSuper) && { id: "account", label: "Account", tip: isSuper ? "Your account, your trading days and what late exits cost." : "Your account in full." },
    show.market !== false && (show.analytics !== false || show.bench !== false) && { id: "market", label: "Market", tip: "Breadth, sectors, movers and build-ups; which engines are proven." },
    { id: "open", label: "Workspaces", tip: "Every page of the terminal and beside it." },
    { id: "settings", label: "Settings", tip: "What this page shows, sign-in, the AI model, who may enter, the site's health." },
  ].filter(Boolean);
  const [part, setPart] = usePageTab(
    "home",
    tabs.map((t) => t.id),
  );
  const launch = useMemo(
    () =>
      LAUNCH.map((l) => WORKSPACES.find((w) => w.label === l))
        .filter((w) => w && mayOpen(w, user) && (w.path || !prefs.nav.hidden.includes(w.view || "analyzer")))
        .map((w) => ({ label: w.label, text: w.text, href: hrefOf(w) })),
    [user, prefs.nav.hidden],
  );
  // the days you traded, green and red, with the sessions NSE held, and each day's best on offer against what you booked
  // (superadmins: the Journal is theirs)
  const review = isSuper ? (
    <>
      <Fold id="days" title="Trading days">
        <TradingDays />
      </Fold>
      {/* each day's best on offer against what you booked: the Journal's Retrospective table, without its Mistakes column */}
      <Fold id="day-by-day" title="Exit timing" note="what late exits cost you, day by day (also in Journal → Retrospective)" startClosed>
        <RetroDays />
      </Fold>
    </>
  ) : null;

  return (
    <Shell wide shubh>
      <div className="hm hm--kite hm--soft hm--compact hm--house">
        {/* 13 Dec 2026 (the owner: "use compact view for this page"): the greeting is one slim card — the date, the name, the
            role — with the amounts switch and ONE way in (the terminal). Research and TradeAI, which had a button each here,
            are in "Trading now" and in the list of workspaces. */}
        <header className="hm-me hm-top" aria-labelledby="hm-hero-h">
          {/* the photo of whoever is signed in, beside their own "Namaste" (14 Dec 2026, the owner); their initial when there is
              no photo. The DrishtiAI logo stays in the page's header just above. */}
          <span className="hm-me__art hm-me__photo">
            <Avatar user={user} size={40} />
          </span>
          <div className="hm-top__who">
            <h1 id="hm-hero-h">Namaste, {firstName(user)}</h1>
            <p className="hm-hero__k">
              {greetingIst(dayNow.getTime())} · {today} · <span className="hm-me__role">{isSuper ? (user.owner === false ? "Superadmin" : "Owner") : user.trader ? "Member · own Zerodha account" : "Member"}</span>
            </p>
          </div>
          {/* hide every amount with ***** on every page (privacy.jsx) — also in the account menu */}
          <PrivacyToggle />
          <div className="hm-me__cta">
            <a className="hm-btn hm-btn--go hm-cta" href={terminal(startView)} target="_blank" rel="noopener noreferrer" data-tip={`Open the trading terminal in a new tab${start && startView ? `, on ${start.label}` : ""}. Choose where it opens under Customize.`}>
              <span className="hm-cta__ico" aria-hidden="true">
                <svg viewBox="0 0 24 24">
                  <rect x="3" y="4" width="18" height="13" rx="2" />
                  <path d="M7 13l3-3 2.5 2L17 8M8 21h8M12 17v4" />
                </svg>
              </span>
              <span className="hm-cta__txt">
                <b>
                  <i>Open the </i>terminal
                </b>
              </span>
              <IconArrow />
            </a>
          </div>
        </header>
        {/* Zerodha, from here (13 Dec 2026): whether it is connected, and the button that connects it */}
        <ZerodhaBar />
        {/* every switch of trading, in this one place (1 Jan 2027): the other pages state them and lead here */}
        <Controls />
        {/* the sections as Kite's underline tabs, staying on screen as the page scrolls */}
        <HomeTabs tabs={tabs} tab={part} onTab={setPart} />

        {/* what you need before and while you trade: the indices first, then the status line, then the rest. The account is
            yours only (the server refuses anyone else) */}
        <FirstSight own={own} show={show} ns={ns} launch={launch} tab={part} slots={{ today: { [live ? "end" : "top"]: <NextSession ns={ns} place="main" /> }, account: { end: review } }} />

        <HomePart id="open" tab={part}>
          {prefs.home.workspaces && (
            <Fold id="workspaces" title="Workspaces">
              <Workspaces user={user} hidden={prefs.nav.hidden} />
            </Fold>
          )}

          {/* Personal: what is the owner's own — his Kundali and his expenses — after the workspaces. For superadmins only; the server
            refuses everyone else as well. */}
          {isSuper && (
            <Fold id="personal" title="Personal">
              <section className="hm-about" aria-labelledby="hm-about-h" data-jump="Personal">
                <h2 id="hm-about-h" className="hm-h">
                  Personal
                </h2>
                <div className="hm-about__grid">
                  <a
                    className="hm-kundali"
                    href={adminPath("/kundali")}
                    target="_blank"
                    rel="noopener noreferrer"
                    lang="hi"
                    data-tip="The birth chart, in Hindi: the charts, the dasha running today, the reading, the colours and remedies, and the stored horoscope to read or download. Superadmins only. Opens in a new tab."
                  >
                    <span className="hm-kundali__mark" aria-hidden="true">
                      ॐ
                    </span>
                    <span className="hm-kundali__text">
                      <b>जन्म कुंडली</b>
                      <small>लग्न, ग्रह, दशा, योग, शुभ रंग और उपाय · पत्रिका की प्रति</small>
                    </span>
                    <IconArrow />
                  </a>
                  {/* beside the Kundali, each a page of its own (30 Dec 2026) */}
                  <a
                    className="hm-kundali"
                    href={adminPath("/naamkaran")}
                    target="_blank"
                    rel="noopener noreferrer"
                    lang="hi"
                    data-tip="A child's name from the birth details, in Hindi: the syllable of the Moon's nakshatra and quarter, names under it, and days for the naming ceremony. Worked out by rule; nothing typed is kept. Superadmins only. Opens in a new tab."
                  >
                    <span className="hm-kundali__mark" aria-hidden="true">
                      अ
                    </span>
                    <span className="hm-kundali__text">
                      <b>नामकरण</b>
                      <small>शिशु के जन्म से नाम का अक्षर, नामों के सुझाव और संस्कार के शुभ दिन</small>
                    </span>
                    <IconArrow />
                  </a>
                  <a
                    className="hm-kundali"
                    href={adminPath("/ank-jyotish")}
                    target="_blank"
                    rel="noopener noreferrer"
                    lang="hi"
                    data-tip="Numerology, in Hindi: the birth numbers, the name's number letter by letter, the Lo Shu grid, what suits, and the personal years. Worked out by rule; nothing typed is kept. Superadmins only. Opens in a new tab."
                  >
                    <span className="hm-kundali__mark" aria-hidden="true">
                      ९
                    </span>
                    <span className="hm-kundali__text">
                      <b>अंक ज्योतिष</b>
                      <small>मूलांक, भाग्यांक, नामांक, लो शू ग्रिड और आने वाले वर्ष</small>
                    </span>
                    <IconArrow />
                  </a>
                  <a
                    className="hm-kundali"
                    href={adminPath("/naam-sudhar")}
                    target="_blank"
                    rel="noopener noreferrer"
                    lang="hi"
                    data-tip="Name correction, in Hindi: how the present spelling sits with the birth numbers, and spellings said the same that sit better. Worked out by rule; nothing typed is kept. Superadmins only. Opens in a new tab."
                  >
                    <span className="hm-kundali__mark" aria-hidden="true">
                      Aa
                    </span>
                    <span className="hm-kundali__text">
                      <b>नाम सुधार</b>
                      <small>अभी की वर्तनी की जाँच और उच्चारण वही रखते हुए बेहतर वर्तनियाँ</small>
                    </span>
                    <IconArrow />
                  </a>
                  <a
                    className="hm-kundali hm-kundali--expenses"
                    href={adminPath("/expenses")}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-tip="Your expense tracker: add what you spend with its date, then see it by day, month, year, group and category, search and sort it, and save it as a file. Superadmins only. Opens in a new tab."
                  >
                    <span className="hm-kundali__mark" aria-hidden="true">
                      ₹
                    </span>
                    <span className="hm-kundali__text">
                      <b>Expenses</b>
                      <small>Track what you spend: by day, month, year and category</small>
                    </span>
                    <IconArrow />
                  </a>
                  <a className="hm-kundali hm-kundali--loans" href={adminPath("/loans")} target="_blank" rel="noopener noreferrer" data-tip="Your loan book: each loan month by month, what is paid and what is still owed. Superadmins only. Opens in a new tab.">
                    <span className="hm-kundali__mark" aria-hidden="true">
                      <WsIcon label="Loans" />
                    </span>
                    <span className="hm-kundali__text">
                      <b>Loans</b>
                      <small>EMIs month by month, and what is still owed</small>
                    </span>
                    <IconArrow />
                  </a>
                </div>
              </section>
            </Fold>
          )}

          {/* outside resources for learning, technical and fundamental analysis — each opens in a new tab. Folded until asked for. */}
          <Fold id="learning" title="Learning" note="courses, charts and screeners outside this site" startClosed>
            <LearningCard />
          </Fold>
        </HomePart>

        <HomePart id="settings" tab={part}>
          <Fold id="settings" title="Settings & system" note="sign-in, the AI model, who may enter, the site's health">
            <section className="hm-sets" aria-labelledby="hm-sets-h" data-jump="Settings & system">
              <div className="hm-sets__head">
                <h2 id="hm-sets-h" className="hm-h">
                  Settings &amp; system
                </h2>
                <p>Sign-in, the AI model, who may enter, and the health of every part of the site.</p>
              </div>
              <div className="hm-sets__grid">
                {/* 28 Dec 2026: Google and the AI model are saved by a superadmin only (the server refuses others), so only they see the doors */}
                {isSuper && (
                  <Setting
                    to={adminPath("/google")}
                    icon={<IconKey />}
                    title="Google sign-in"
                    text="The credentials behind the sign-in button."
                    tip="Enter or replace the Google credentials that the sign-in button uses."
                    status={s && { on: s.googleSecretSet, label: s.googleSecretSet ? "Connected" : "Not set up" }}
                  />
                )}
                <Setting
                  to={adminPath("/account")}
                  icon={<IconShield />}
                  title="Your account"
                  text="Password, devices and recent activity."
                  tip="Choose or change your password, sign out of every device, and see the recent sign-ins on your account."
                  status={user && { on: Boolean(user.hasPassword), label: user.hasPassword ? "Password set" : "Google only" }}
                />
                {isSuper && (
                  <Setting
                    to={adminPath("/email")}
                    icon={<IconMail />}
                    title="Email & sign-in"
                    text="Mail server, ways to sign in, sign-in trail."
                    tip="Set the mail server (SMTP) that sends sign-in links and codes, choose which ways of signing in are open, and read the trail of recent sign-ins. Superadmin only."
                    status={{ on: Boolean(emailReady), label: emailReady ? "Email ready" : "Not set up" }}
                  />
                )}
                {isSuper && <Setting to={adminPath("/admins")} icon={<IconUsers />} title="Admin users" text="Who may sign in here." tip="Choose which Google accounts may sign in here. Superadmin only." />}
                {isSuper && (
                  <Setting
                    to={adminPath("/ai")}
                    icon={<IconChart />}
                    title="AI model"
                    text={ai && ai.configured ? `${ai.providerName} · ${ai.modelName}` : "Any AI company and model; advice only."}
                    tip="The default AI model every feature uses (Claude Sonnet 5.5 unless you pick another: Anthropic, OpenAI, Gemini, DeepSeek or Kimi), its key, the fallback, the AI credit protection and the live co-pilot’s limits."
                    status={ai && { on: ai.configured, label: ai.configured ? "On" : "Off" }}
                  />
                )}
              </div>
              <SystemRow isSuper={isSuper} />
            </section>
          </Fold>

          <Fold id="customize" title="Customize" note="what this page and the terminal show" startClosed={onPhone()}>
            <CustomizeCard />
          </Fold>
        </HomePart>

        {/* the owner's disclaimer, word for word (5 Dec 2026), at the very foot of the page: always shown, never folded */}
        <aside className="hm-legal" aria-labelledby="hm-legal-h">
          <h2 id="hm-legal-h" className="hm-legal__h">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 11v5M12 8h.01" />
            </svg>
            Important information
          </h2>
          <p>
            DrishtiAI is a personal informational research platform and not for public use. Nothing on this website or the platform is investment, financial, legal, or tax advice, a personal recommendation, or a solicitation to transact. DrishtiAI is not registered with the Securities and Exchange
            Board of India (SEBI) or the Reserve Bank of India (RBI); it is not a stock broker, research analyst, investment adviser, or portfolio manager; and it does not execute transactions, provide access to any exchange or trading venue, or hold client funds or assets.
          </p>
        </aside>
      </div>
    </Shell>
  );
}
