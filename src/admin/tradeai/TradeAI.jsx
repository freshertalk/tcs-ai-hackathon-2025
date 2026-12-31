// TradeAI — the agentic chat about your trading, on its own page (opened from the /vdesk card in a new
// tab), laid out like a modern AI chat: your chats on the left (saved in the database, grouped by
// day, searchable, pinnable, renamable), one calm column of conversation, and a composer at the foot.
//
// Each question is planned, the desk's data is gathered (positions, P&L history, live calls, levels,
// patterns, habits, odds, outlook, the market, news when asked) and the default AI model (Claude
// Sonnet 5.5 unless another is picked on the AI page) answers through the AI Engine — falling back to
// the other saved companies and to the desk's own arithmetic, so it always answers. Answers are rich Markdown (headings, tables, coloured
// figures) with key numbers, a forecast and actions. The empty chat suggests what you are most
// likely to ask now (your open positions first); every answer ends with related questions.

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LOGO_SRC } from "../DrishtiLogo";
import { api } from "../api";
import { useAuth } from "../auth";
import { useDialog } from "../dialog/DialogProvider";
import Shell from "../Shell";
import Markdown, { inline } from "./markdown";
import { GoalChip } from "../stock/trade/DailyGoal";
import { ACCEPT, LONG_PASTE, MAX_BYTES, MAX_FILES, dropFile, isImage, nameOf, prepareImage, sizeText, uploadFile } from "./attach";
import "./tradeai.css";
import "./tradeai-chat.css";
import { snack } from "../ux/snack";
import { everyVisible } from "../visible";
import { useTopics } from "../live";
import { LiveClock } from "../ux/PageKit";
import ChatTrade from "../chattrade/ChatTrade";
// 11 Dec 2026: one chat for the analyst and the order desk — a command typed here gets its card in this thread
import { DeskTurn, DeskWorking, TradePill, rememberOffer, useTradeSide } from "./TradeSide";
import { QUICK, TRADE_PROMPTS, deskLine, mergeThread } from "./thread";

/**
 * The market at first sight, in the top bar (27 Nov 2026): NIFTY 50, SENSEX, Bank Nifty and India VIX with their change, and NSE's
 * ticking time. Read every 5 seconds while the market is open (once a minute after it), and at once when the market changes.
 */
function MarketLine() {
  const [ctx, setCtx] = useState(null);
  const [at, setAt] = useState(null);
  useEffect(() => {
    let alive = true;
    const read = () =>
      api("/api/admin/market/context")
        .then((d) => {
          if (!alive) return;
          setCtx(d);
          setAt(new Date());
        })
        .catch(() => {});
    read();
    const stop = everyVisible(read, 5000, { topics: ["market"] });
    return () => {
      alive = false;
      if (stop) stop();
    };
  }, []);
  const items = ctx && ctx.available && Array.isArray(ctx.items) ? ctx.items.filter((x) => x.available && /nifty 50|sensex|nifty bank|bank nifty|india vix/i.test(x.name)).slice(0, 4) : [];
  return (
    <span className="tai-mkt" aria-label="The market now">
      {items.map((x) => (
        <span key={x.id || x.name} className={`tai-mkt__i ${x.changePct > 0 ? "is-up" : x.changePct < 0 ? "is-down" : ""}`}>
          <small>{x.name}</small>
          <b>{Number(x.last).toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 })}</b>
          <em>{typeof x.changePct === "number" ? `${x.changePct > 0 ? "+" : ""}${x.changePct.toFixed(2)}%` : ""}</em>
        </span>
      ))}
      <LiveClock at={at} />
    </span>
  );
}

const KIND = { corrective: "Fix now", proactive: "Prepare", watch: "Watch" };
const SUGGEST_ICON = { position: "📈", order: "⏳", review: "📋", probable: "🎯", alert: "🔔", time: "🕘", market: "🌐" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// no typing-out when the device asks for less motion, or when Customize → "Pages and cards ease into place" is off (phase 4, F18)
const reduced = () =>
  typeof window !== "undefined" &&
  ((window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) || Boolean(document.querySelector('.adm[data-motion="off"]')));
const store = {
  get(k, d) {
    try {
      const v = window.localStorage.getItem(k);
      return v === null ? d : JSON.parse(v);
    } catch (_) {
      return d;
    }
  },
  set(k, v) {
    try {
      window.localStorage.setItem(k, JSON.stringify(v));
    } catch (_) {
      /* a private window: fine */
    }
  },
};

const istParts = (d) => {
  const t = new Date(d.getTime() + 5.5 * 3600000);
  return { h: t.getUTCHours(), day: Math.floor(t.getTime() / 86400000) * 86400000 };
};
function greeting(d = new Date()) {
  const h = istParts(d).h;
  return h < 5 ? "Working late" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : h < 22 ? "Good evening" : "Good night";
}
function firstName(user) {
  const raw = ((user && user.name) || "").trim().split(/\s+/)[0] || "there";
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}
function groupOf(iso, now = new Date()) {
  const d = new Date(iso);
  const day = (x) => istParts(x).day; // the exchange's day, whatever the device's clock is set to
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff < 7) return "Previous 7 days";
  if (diff < 30) return "Previous 30 days";
  return "Older";
}
const signClass = (v) => (/^\s*[+▲]/.test(v) ? "is-up" : /^\s*[−▼]|^\s*-\s?[₹\d]/.test(v) ? "is-down" : "");

/* ---------------------------------------------------------------------------------- icons */
const I = ({ d, size = 18, fill = "none" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={fill} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);
const IcNew = () => <I d={<path d="M12 5v14M5 12h14" />} />;
const IcSide = () => <I d={<><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16" /></>} />;
const IcSearch = () => <I size={16} d={<><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>} />;
const IcSend = () => <I d={<path d="M12 19V5M5 12l7-7 7 7" />} />;
const IcPlus = () => <I size={22} d={<path d="M12 5v14M5 12h14" />} />;
const IcFile = () => <I size={16} d={<><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" /><path d="M14 3v5h5" /></>} />;
const IcX = () => <I size={14} d={<path d="M6 6l12 12M18 6 6 18" />} />;
const IcStop = () => <I fill="currentColor" d={<rect x="7" y="7" width="10" height="10" rx="2" />} />;
const IcCopy = () => <I size={16} d={<><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h9" /></>} />;
const IcCheck = () => <I size={16} d={<path d="m5 12 5 5 9-10" />} />;
const IcEdit = () => <I size={16} d={<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z" />} />;
const IcRetry = () => <I size={16} d={<><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></>} />;
const IcPin = () => <I size={15} d={<path d="M9 4h6l-1 6 4 3H6l4-3-1-6ZM12 13v7" />} />;
const IcTrash = () => <I size={15} d={<><path d="M4 7h16M10 11v6M14 11v6" /><path d="M6 7l1 13h10l1-13M9 7V4h6v3" /></>} />;
const IcMore = () => <I size={16} d={<><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>} />;
const IcDown = () => <I d={<path d="M12 5v14M5 12l7 7 7-7" />} />;
const IcArrow = () => <I size={16} d={<path d="M5 12h14M13 6l6 6-6 6" />} />;
const IcRefresh = () => <I size={15} d={<><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></>} />;
const IcMic = () => <I size={17} d={<><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>} />;
const IcGear = () => <I size={16} d={<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></>} />;
const IcExport = () => <I size={16} d={<><path d="M12 3v12M7 10l5 5 5-5" /><path d="M5 21h14" /></>} />;
// the chat layout of 5 Dec 2026: the sidebar's entries, a private chat, voice mode, the menus in the composer
const IcGhost = () => <I size={18} d={<><path d="M5 20V10a7 7 0 0 1 14 0v10l-2.3-1.6L14.4 20 12 18.4 9.6 20l-2.3-1.6L5 20Z" /><circle cx="9.5" cy="10.5" r="0.6" fill="currentColor" /><circle cx="14.5" cy="10.5" r="0.6" fill="currentColor" /></>} />;
const IcWave = () => <I size={17} d={<path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2" />} />;
const IcChev = () => <I size={14} d={<path d="m6 9 6 6 6-6" />} />;
const IcEngines = () => <I size={17} d={<><rect x="3" y="3" width="7" height="7" rx="2" /><rect x="14" y="3" width="7" height="7" rx="2" /><rect x="3" y="14" width="7" height="7" rx="2" /><path d="M14 17.5h7M17.5 14v7" /></>} />;
const IcBook = () => <I size={17} d={<><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5v-15Z" /><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5" /></>} />;
const IcCards = () => <I size={17} d={<><rect x="3" y="5" width="14" height="14" rx="2.5" /><path d="M7 3h11a3 3 0 0 1 3 3v11" /></>} />;
const IcFilter = () => <I size={15} d={<path d="M4 6h16M7 12h10M10 18h4" />} />;
const IcAt = () => <I size={16} d={<><circle cx="12" cy="12" r="4" /><path d="M16 12v1.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-3.5 7.1" /></>} />;
const IcBolt = () => <I size={16} d={<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />} />;
// Chat Trade (5 Dec 2026): NSE intraday orders from the owner's typed words, each sent only after a press on its card
const IcTrade = ({ size = 17 }) => <I size={size} d={<><path d="M3 17l6-6 4 4 8-8" /><path d="M15 7h6v6" /></>} />;
// the phone and tablet app bar (6 Dec 2026)
const IcChat = () => <I size={20} d={<path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12Z" />} />;
const IcList = () => <I size={20} d={<><path d="M8 6h12M8 12h12M8 18h12" /><circle cx="4" cy="6" r="0.8" fill="currentColor" /><circle cx="4" cy="12" r="0.8" fill="currentColor" /><circle cx="4" cy="18" r="0.8" fill="currentColor" /></>} />;

// how a question is answered (server/ai/route.js): Auto picks for each question
const MODES = [
  { id: "auto", label: "Auto", tip: "Each question goes the best way: data at once with no model, light questions briefly, advice with the full data, depth with longer thinking — all on the default model." },
  { id: "fast", label: "Fast", tip: "The quickest answer: the desk's data at once, or a brief answer from the default model." },
  { id: "deep", label: "Deep", tip: "The most thorough: the default model thinks longer and writes a fuller answer. Slower." },
];
// the chats' filter and how many recent chats show before "View all" (5 Dec 2026)
const FILTERS = [
  { id: "all", label: "All chats" },
  { id: "pinned", label: "Pinned" },
  { id: "today", label: "Today" },
  { id: "week", label: "Last 7 days" },
];
const RECENT = 14;
// what TradeAI reads, as the Engines panel lists them: the same engines the rest of DrishtiAI shows (server/ai/agent.js READERS)
const ENGINES = [
  { id: "callcard", name: "Call card", what: "Today, next session, week and month: direction, chance, 68%/90% ranges, entry, stop, targets — each with the bench's verdict.", ask: (s) => `Desk verdict for ${s}` },
  { id: "forecast", name: "Consensus forecast", what: "Price, band and chance of a rise 5 and 15 minutes ahead; the level likely touched first.", ask: (s) => `Where will ${s} be in the next 15 minutes?` },
  { id: "levels", name: "Level map", what: "Supports and resistances from 55 kinds of level, each with how often it HELD when tested.", ask: (s) => `Key levels for ${s}` },
  { id: "snapshot", name: "Live call and verdict", what: "The live intraday call, the multi-timeframe verdict, daily indicators, patterns, habits and measured odds.", ask: (s) => `What does the desk's live call say on ${s}?` },
  { id: "morning", name: "Morning call and open forecast", what: "The predicted open (final at 9:00), 9:45 and the day's high and low, scored every day.", ask: (s) => `Opening price forecast for ${s}` },
  { id: "autopilot", name: "Autopilot playbook", what: "The lean, the regime and the day's scenarios with entry, stop and targets. Proposals only, never orders.", ask: (s) => `Playbook scenarios for ${s}` },
  { id: "research", name: "Deep research dossier", what: "Order book on NSE and BSE, forecaster path, evidence desk, futures OI, options, sector, VIX, GIFT NIFTY, the world.", ask: (s) => `Deep research on ${s}` },
  { id: "daypicks", name: "Stocks of the Day", what: "The NIFTY 500's most eligible intraday stocks, long or short, with entry, stop, target and record.", ask: () => "Stocks of the Day" },
  { id: "ten", name: "Ten at 8 AM", what: "The ten stocks likeliest to move most in the session, published at 8:00 AM.", ask: () => "Ten at 8 AM list" },
  { id: "scanner", name: "NIFTY 100 scanner", what: "Eligible intraday stocks now from the live stream, with plans and the scanner's record.", ask: () => "Which stocks does the live scanner show as eligible now?" },
  { id: "options", name: "Option chain", what: "OI by strike and its change, PCR, call and put walls, max pain, ATM IV.", ask: () => "Show the option chain of NIFTY" },
  { id: "global", name: "World and GIFT NIFTY", what: "GIFT NIFTY, the US, Europe, Asia, the rupee, crude and FII flows into an expected open.", ask: () => "How will the market open tomorrow?" },
  { id: "position", name: "Exit coach (your positions)", what: "HOLD / TIGHTEN / BOOK PART / EXIT NOW for each open position, with the stop and the next target.", ask: () => "When should I exit my positions?", owner: true },
  { id: "brief", name: "Briefing", what: "The session, the market, your day against the goal, each open position with the exit coach's word, your watchlists' movers and the day's lists — in one screen, no AI model.", ask: () => "Brief me — the market, my positions and my watchlist now" },
  { id: "scan", name: "Watchlist scan", what: "Every stock of every watchlist you keep with its live price; the engines' lean for today and the next session on the ones moving most.", ask: () => "Scan my watchlist" },
  { id: "compare", name: "Side by side", what: "Two or three stocks, each from its own desk verdict: the engines that lean, today, the next session, the next 15 minutes, the nearest measured levels.", ask: (s) => `Compare ${s} and NIFTYBEES` },
  { id: "size", name: "Position size", what: "Quantity = risk ÷ (entry − stop): from the call card's set-up or your own figures, your available margin and what is left of the daily stop.", ask: (s) => `Position size for ${s}` },
  { id: "session", name: "NSE calendar", what: "Today's status, the next trading day and its times, the coming holidays — from NSE's own list.", ask: () => "When is the next trading day?" },
];
// the chips under the composer, Claude's "Code · Strategize · Write · Learn" place: each opens its prompts
const CHIPS = [
  { id: "trade", label: "Trade", owner: true, prompts: (s) => TRADE_PROMPTS(s) },
  { id: "forecast", label: "Forecast", prompts: (s) => [`Desk verdict for ${s}`, `Where will ${s} be in the next 15 minutes?`, `Forecast for ${s} next session and this week`, `Opening price forecast for ${s}`, "How will the market open tomorrow?"] },
  { id: "levels", label: "Levels", prompts: (s) => [`Key levels for ${s}`, `Target and stop loss for ${s}`, `Position size for ${s}`, `Intraday plan for ${s}`, `Which levels held best on ${s}?`, "Support and resistance of NIFTY 50"] },
  { id: "positions", label: "Positions", owner: true, prompts: () => ["Show my positions", "When should I exit my positions?", "How am I doing against my daily target?", "Review my trades today — what did I do well and badly?", "How did my trading go this month, and what should I fix?"] },
  { id: "research", label: "Research", prompts: (s) => [`Deep research on ${s}`, "Scan my watchlist", "Stocks of the Day", "Ten at 8 AM list", `Compare ${s} with its sector today`, `Latest news on ${s}`] },
  { id: "market", label: "Market", prompts: () => ["How is the market today?", "Which sectors are leading today, and which are weak?", "Show the option chain of NIFTY", "What is GIFT Nifty saying?", "When is the next trading day?"] },
  { id: "learn", label: "Learn", prompts: () => ["What is open interest and how do I read it?", "Explain VWAP in simple words", "How should I size an intraday position?", "What is the F&O ban list?", "How does the closing auction work?"] },
];
const ROUTE_ETA = { instant: "from the desk's data — no AI model", fast: "a brief answer · usually 3–12 s", advice: "the full data · usually 6–25 s", deep: "longer thinking · usually 20–60 s" };
// the browser's own speech recognition, looked up when it is needed (voice is for ASKING only: nothing is ever read aloud)
const speech = () => (typeof window !== "undefined" ? window.SpeechRecognition || window.webkitSpeechRecognition || null : null);

/* ------------------------------------------------------------------------------ copy button */
function CopyBtn({ text, label = "Copy" }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      snack("Copied to the clipboard.", { tone: "ok", key: "copied", ms: 2500 });
    } catch (_) {
      const t = document.createElement("textarea");
      t.value = text;
      document.body.appendChild(t);
      t.select();
      try {
        document.execCommand("copy");
      } catch (__) {
        /* nothing more to try */
      }
      t.remove();
    }
    setDone(true);
    setTimeout(() => setDone(false), 1500);
  };
  return (
    <button type="button" className="tai-icon" onClick={copy} aria-label={done ? "Copied" : label} data-tip={done ? "Copied" : label}>
      {done ? <IcCheck /> : <IcCopy />}
    </button>
  );
}

/* --------------------------------------------------------------------------------- composer */
/** "@SB…" while typing: NSE stocks to pick from. */
function useMention(value) {
  const [list, setList] = useState([]);
  const m = /(^|\s)@([A-Za-z0-9&-]{1,20})$/.exec(value);
  const term = m ? m[2] : "";
  useEffect(() => {
    if (!term) {
      setList([]);
      return undefined;
    }
    let alive = true;
    const id = setTimeout(() => {
      api(`/api/admin/market/search?q=${encodeURIComponent(term)}`)
        .then((d) => alive && setList(((d && d.results) || []).slice(0, 6)))
        .catch(() => alive && setList([]));
    }, 150);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [term]);
  return { term, list };
}

/** The chips of the attached files: a thumbnail or a file icon, the name, what is happening to it, and a way to take it off. */
function FileChips({ files, onRemove }) {
  if (!files || !files.length) return null;
  return (
    <ul className="tai-files" aria-label="Attached files">
      {files.map((f) => (
        <li key={f.key} className={`tai-file is-${f.status}`}>
          {f.thumb ? <img src={f.thumb} alt="" className="tai-file__thumb" /> : <span className="tai-file__ico" aria-hidden="true"><IcFile /></span>}
          <span className="tai-file__txt">
            <b>{f.name}</b>
            <small>{f.status === "up" ? "Reading…" : f.status === "err" ? f.error : f.kind === "image" ? `Picture · ${sizeText(f.size)}` : `${f.chars ? `${f.chars.toLocaleString("en-IN")} characters` : sizeText(f.size)}${f.truncated ? " · shortened" : ""}`}</small>
          </span>
          {f.status === "up" && <i className="tai-file__spin" aria-hidden="true" />}
          {onRemove && (
            <button type="button" className="tai-file__x" onClick={() => onRemove(f.key)} aria-label={`Remove ${f.name}`}>
              <IcX />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Closes a menu on a click outside it or on Esc. */
function useOutside(open, setOpen) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    const esc = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open, setOpen]);
  return ref;
}

/** Where a composer menu opens: toward the larger room, above or below its button, and no taller than that room, so
 * the top bar never covers its first items (the composer sits mid-screen on a new chat and at the foot in a chat). */
function usePlace(open, ref) {
  const [place, setPlace] = useState({ up: true, maxHeight: 420 });
  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const bar = document.querySelector(".tai-top");
    const top = bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
    const above = r.top - top - 14;
    const below = window.innerHeight - r.bottom - 14;
    const up = above >= below;
    setPlace({ up, maxHeight: Math.max(160, Math.min(420, Math.floor(up ? above : below))) });
  }, [open, ref]);
  return place;
}

/** The model and the thinking level in one menu, inside the composer (the owner's: their key, their tokens). */
function ModelMenu({ choices, model, onModel, effort, onEffort, defaultName }) {
  const [open, setOpen] = useState(false);
  const ref = useOutside(open, setOpen);
  const place = usePlace(open, ref);
  const picked = choices.models.find((m) => `${m.provider}|${m.model}` === model);
  const name = (picked && picked.name) || defaultName || "Default model";
  const eff = choices.efforts.find((x) => x.id === effort) || choices.efforts[0] || { name: "Auto" };
  return (
    <span className="tai-mm" ref={ref}>
      <button type="button" className="tai-mm__btn" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label={`AI model ${name}, thinking ${eff.name}`} data-tip="The AI model that answers and how hard it thinks: your control over tokens. Data questions never use a model.">
        <span className="tai-mm__name">{name.replace(/^Claude /, "")}</span>
        <span className="tai-mm__short" aria-hidden="true">Model</span>
        <span className="tai-mm__eff">{eff.name}</span>
        <IcChev />
      </button>
      {open && (
        <div className={`tai-pop ${place.up ? "tai-pop--up" : ""} tai-pop--right tai-pop--mm`} style={{ maxHeight: place.maxHeight }} role="menu" aria-label="Model and thinking">
          <h6>Model</h6>
          <button type="button" role="menuitemradio" aria-checked={!picked} onClick={() => onModel("")}>
            <span>Default{defaultName ? ` — ${defaultName}` : ""}</span>
            <small>Picked on the AI page; free NVIDIA models lead when set up</small>
          </button>
          {choices.models.map((m) => (
            <button key={`${m.provider}|${m.model}`} type="button" role="menuitemradio" aria-checked={picked === m} onClick={() => onModel(`${m.provider}|${m.model}`)}>
              <span>{m.name}</span>
              <small>{m.company}</small>
            </button>
          ))}
          <h6>Thinking</h6>
          {choices.efforts.map((x) => (
            <button key={x.id} type="button" role="menuitemradio" aria-checked={x.id === effort} onClick={() => onEffort(x.id)}>
              <span>{x.name}</span>
              {x.text ? <small>{x.text}</small> : null}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}

/** "+": files, a stock, a desk prompt. The file input stays in the composer so a drop, a paste and the picker all reach it. */
function PlusMenu({ onPick, onMention, onPrompt, disabled }) {
  const [open, setOpen] = useState(false);
  const ref = useOutside(open, setOpen);
  const place = usePlace(open, ref);
  const act = (fn) => () => {
    setOpen(false);
    fn();
  };
  return (
    <span className="tai-plus" ref={ref}>
      <button type="button" className="tai-icon tai-attach" onClick={() => setOpen((o) => !o)} disabled={disabled} aria-label="Attach files" aria-haspopup="menu" aria-expanded={open} data-tip={`Add pictures, PDF, Word, Excel, PowerPoint, CSV or text (up to ${MAX_FILES}, ${Math.round(MAX_BYTES / 1048576)} MB each), a stock, or a desk prompt — files can also be dropped or pasted here`}>
        <IcPlus />
      </button>
      {open && (
        <div className={`tai-pop ${place.up ? "tai-pop--up" : ""}`} style={{ maxHeight: place.maxHeight }} role="menu" aria-label="Add">
          <button type="button" role="menuitem" onClick={act(onPick)}>
            <IcFile /> <span>Add files or photos</span>
          </button>
          <button type="button" role="menuitem" onClick={act(onMention)}>
            <IcAt /> <span>Mention a stock</span>
          </button>
          <button type="button" role="menuitem" onClick={act(() => onPrompt("Desk verdict for @"))}>
            <IcBolt /> <span>Desk verdict for a stock</span>
          </button>
          <button type="button" role="menuitem" onClick={act(() => onPrompt("Stocks of the Day"))}>
            <IcCards /> <span>Stocks of the Day</span>
          </button>
        </div>
      )}
    </span>
  );
}

// the ready-made prompts' headings, by where each prompt comes from (server/ai/tradeai.js prompts())
const READY_HEAD = { frequent: "You ask often", recent: "You asked lately", you: "For you", position: "Your positions", watchlist: "Your watchlists", desk: "From the desk" };

function Composer({ value, onChange, onSend, onStop, busy, disabled, big, inputRef, hint, mode, onMode, choices = null, model = "", onModel, effort = "auto", onEffort, defaultName = "", files = [], onFiles = null, onRemoveFile = null, voice = false, onVoice = null, prompts = null, quick = null, pill = null, lang = "en-IN", onLang = null, ph = "" }) {
  const [listening, setListening] = useState(false);
  const [drag, setDrag] = useState(false);
  const picker = useRef(null);
  const uploading = files.some((f) => f.status === "up");
  const ready = files.filter((f) => f.status === "ok").length;
  const canSend = !disabled && !uploading && Boolean(value.trim() || ready);
  const [pick, setPick] = useState(0);
  const rec = useRef(null);
  const { term, list } = useMention(value);
  const showList = Boolean(term && list.length);
  // Ready-made prompts (6 Dec 2026): the questions YOU ask most, your last ones, and prompts written from your open positions and
  // the stocks of your watchlists. They pop up when the box is focused and empty, and narrow as you type; one press asks.
  const [pOpen, setPOpen] = useState(false);
  const [pPick, setPPick] = useState(-1);
  // on a phone the box is one line high until you type: its hint is short enough to fit that line whole
  const [small, setSmall] = useState(() => typeof window !== "undefined" && window.innerWidth < 640);
  useEffect(() => {
    const on = () => setSmall(window.innerWidth < 640);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  const boxRef = useRef(null);
  const typed = value.trim().toLowerCase();
  const pItems = useMemo(() => {
    if (!prompts) return [];
    const words = typed.split(/\s+/).filter(Boolean);
    const seen = new Set();
    const out = [];
    for (const p of [...(prompts.frequent || []), ...(prompts.recent || []), ...(prompts.ready || [])]) {
      const k = String(p.text || "").toLowerCase();
      if (!k || seen.has(k) || k === typed) continue;
      seen.add(k);
      if (words.length && !words.every((w) => k.includes(w))) continue;
      out.push(p);
    }
    return out.slice(0, words.length ? 6 : 14);
  }, [prompts, typed]);
  const pSyms = useMemo(() => {
    if (!prompts || typed) return [];
    const open = (prompts.watchlists || []).find((l) => l.open) || (prompts.watchlists || [])[0];
    const held = (prompts.positions || []).map((s) => ({ s, held: true }));
    const rest = ((open && open.symbols) || []).filter((s) => !(prompts.positions || []).includes(s)).map((s) => ({ s, held: false }));
    return [...held, ...rest].slice(0, 8);
  }, [prompts, typed]);
  const showReady = pOpen && !busy && !disabled && !showList && !value.includes("\n") && value.length < 70 && (pItems.length > 0 || pSyms.length > 0);
  useEffect(() => setPPick(-1), [typed, pOpen]);
  useEffect(() => {
    if (!pOpen) return undefined;
    const away = (e) => boxRef.current && !boxRef.current.contains(e.target) && setPOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("touchstart", away, { passive: true });
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("touchstart", away);
    };
  }, [pOpen]);
  const askReady = (t) => {
    setPOpen(false);
    if (!busy) onSend(t);
  };
  const editReady = (t) => {
    setPOpen(false);
    onChange(t);
    if (inputRef.current) inputRef.current.focus();
  };
  // the box grows with the text, smoothly (the height is measured, then eased to — CSS transition on height), up to 40% of the screen,
  // and only then scrolls inside
  const fit = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    const prev = el.offsetHeight;
    el.style.height = "auto";
    const max = Math.max(120, Math.min(340, Math.round(window.innerHeight * 0.4)));
    const next = Math.min(el.scrollHeight, max);
    el.style.overflowY = el.scrollHeight > max ? "auto" : "hidden";
    if (prev && Math.abs(prev - next) > 1) {
      el.style.height = `${prev}px`;
      void el.offsetHeight; // the starting height is committed before the new one is set, so the change is eased
    }
    el.style.height = `${next}px`;
  }, [inputRef]);
  useLayoutEffect(() => {
    fit();
  }, [value, fit]);
  // the width can change after the text did (the page settling, the window resized, the chats panel opened): fit again
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return undefined;
    let w = el.offsetWidth;
    const again = () => {
      if (el.offsetWidth !== w) {
        w = el.offsetWidth;
        fit();
      }
    };
    window.addEventListener("resize", again);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(again) : null;
    if (ro) ro.observe(el);
    return () => {
      window.removeEventListener("resize", again);
      if (ro) ro.disconnect();
    };
  }, [inputRef, fit]);
  const take = (list) => {
    const picked = [...(list || [])];
    if (picked.length && onFiles) onFiles(picked);
  };
  const onPaste = (e) => {
    const cd = e.clipboardData;
    if (!cd || !onFiles) return;
    const fs = [...(cd.files || [])];
    if (fs.length) {
      e.preventDefault();
      onFiles(fs.map((f, i) => (f.name && !/^image\.(png|jpe?g)$/i.test(f.name) ? f : new File([f], nameOf(f, i), { type: f.type }))));
      return;
    }
    const t = cd.getData ? cd.getData("text") : "";
    if (t && t.length > LONG_PASTE) {
      e.preventDefault();
      onFiles([new File([t], "pasted-text.txt", { type: "text/plain" })]);
    }
  };
  const hasFiles = (e) => Boolean(e.dataTransfer && [...(e.dataTransfer.types || [])].includes("Files"));
  useEffect(() => setPick(0), [term]);
  useEffect(() => () => rec.current && rec.current.abort && rec.current.abort(), []);
  const choose = (sym) => {
    onChange(value.replace(/@([A-Za-z0-9&-]{1,20})$/, `${sym} `));
    if (inputRef.current) inputRef.current.focus();
  };
  const listen = () => {
    const SR = speech();
    if (!SR) return;
    if (listening && rec.current) {
      rec.current.stop();
      return;
    }
    const r = new SR();
    r.lang = lang; // English (India) or Hindi: the owner's choice beside the microphone
    r.interimResults = false;
    r.maxAlternatives = 1;
    r.onresult = (e) => {
      const said = Array.from(e.results)
        .map((x) => x[0].transcript)
        .join(" ")
        .trim();
      if (said) onChange(`${value ? `${value.trim()} ` : ""}${said}`);
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    rec.current = r;
    setListening(true);
    r.start();
  };
  return (
    <div className={`tai-cw ${big ? "tai-cw--big" : ""}`} ref={boxRef}>
      {(quick || pill) && (
        // 11 Dec 2026: the desk's commands a thumb away. A chip only writes the first words in the box; nothing is sent by it.
        <div className="tai-quick" role="group" aria-label="Quick commands">
          {pill}
          {(quick || []).map((k) => (
            <button
              key={k.id}
              type="button"
              className={`tai-quick__b ${k.tone ? `is-${k.tone}` : ""}`}
              disabled={busy || disabled}
              onClick={() => {
                if (k.send) return onSend(k.text);
                onChange(k.text);
                if (inputRef.current) inputRef.current.focus();
                return null;
              }}
            >
              {k.label}
            </button>
          ))}
        </div>
      )}
    <form
      className={`tai-comp ${big ? "tai-comp--big" : ""} ${drag ? "is-drag" : ""}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && canSend) onSend(value);
      }}
      onDragEnter={(e) => {
        if (onFiles && hasFiles(e)) {
          e.preventDefault();
          setDrag(true);
        }
      }}
      onDragOver={(e) => {
        if (onFiles && hasFiles(e)) e.preventDefault();
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setDrag(false);
      }}
      onDrop={(e) => {
        if (!onFiles || !hasFiles(e)) return;
        e.preventDefault();
        setDrag(false);
        take(e.dataTransfer.files);
      }}
    >
      {drag && <div className="tai-drop" aria-hidden="true">Drop to attach — pictures, PDF, Word, Excel, CSV, text</div>}
      <FileChips files={files} onRemove={onRemoveFile} />
      {showList && (
        <ul className="tai-mention" role="listbox" aria-label="Stocks">
          {list.map((x, i) => (
            <li key={x.symbol} role="option" aria-selected={i === pick}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => choose(x.symbol)}>
                <b>{x.symbol}</b>
                <small>{x.name}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      {showReady && (
        <div className="tai-ready" role="listbox" aria-label="Ready-made prompts">
          {pSyms.length > 0 && (
            <div className="tai-ready__syms" role="group" aria-label="Desk verdict for one of your stocks">
              <span>Desk verdict</span>
              {pSyms.map((x) => (
                <button key={x.s} type="button" className={x.held ? "is-held" : ""} onMouseDown={(e) => e.preventDefault()} onClick={() => askReady(`Desk verdict for ${x.s}`)} data-tip={x.held ? `${x.s}: you hold it` : `${x.s}: on your watchlist`}>
                  {x.s}
                </button>
              ))}
            </div>
          )}
          <ul>
            {pItems.map((p, i) => (
              <React.Fragment key={p.text}>
                {!typed && (i === 0 || pItems[i - 1].kind !== p.kind) && <li className="tai-ready__h" role="presentation">{READY_HEAD[p.kind] || "Prompts"}</li>}
                <li role="option" aria-selected={i === pPick} className={i === pPick ? "is-pick" : ""}>
                  <button type="button" className="tai-ready__ask" onMouseDown={(e) => e.preventDefault()} onClick={() => askReady(p.text)}>
                    <span className="tai-ready__t">{p.text}</span>
                    {p.n > 1 && <small aria-label={`asked ${p.n} times`}>×{p.n}</small>}
                    {p.instant && (
                      <small className="tai-ready__fast" aria-label="answered at once from the desk's data" data-tip="Answered at once from the desk's data — no AI model">
                        ⚡
                      </small>
                    )}
                  </button>
                  <button type="button" className="tai-ready__edit" onMouseDown={(e) => e.preventDefault()} onClick={() => editReady(p.text)} aria-label={`Edit before asking: ${p.text}`} data-tip="Put it in the box to change it first">
                    <IcEdit />
                  </button>
                </li>
              </React.Fragment>
            ))}
          </ul>
        </div>
      )}
      <textarea
        ref={inputRef}
        rows={1}
        value={value}
        maxLength={4000}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setPOpen(true)}
        onPaste={onPaste}
        onKeyDown={(e) => {
          if (showReady && e.key === "Escape") {
            e.stopPropagation();
            setPOpen(false);
            return;
          }
          if (showReady && pItems.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setPPick((p) => (e.key === "ArrowDown" ? (p + 1) % pItems.length : (p <= 0 ? pItems.length : p) - 1));
            return;
          }
          if (showReady && pPick >= 0 && pItems[pPick] && (e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
            e.preventDefault();
            if (e.key === "Enter") askReady(pItems[pPick].text);
            else editReady(pItems[pPick].text);
            return;
          }
          if (showList && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setPick((p) => (p + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length);
            return;
          }
          if (showList && (e.key === "Enter" || e.key === "Tab")) {
            e.preventDefault();
            choose(list[pick].symbol);
            return;
          }
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (!busy && canSend) onSend(value);
          }
        }}
        placeholder={small ? (big ? (ph ? "Ask, or tell the desk what to do…" : "Ask TradeAI anything…") : "Reply to TradeAI…") : big ? ph || "Ask about your positions, a stock, the market or your results… (@ for a stock, or attach a file)" : ph ? "Ask, or give the desk a command — English, Hinglish or हिंदी" : "Reply to TradeAI… (@ for a stock, or attach a file)"}
        aria-label="Your question"
        title={hint || undefined}
        disabled={disabled}
      />
      <div className="tai-comp__row">
        {onFiles && (
          <>
            <input ref={picker} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { take(e.target.files); e.target.value = ""; }} />
            <PlusMenu
              disabled={busy || files.length >= MAX_FILES}
              onPick={() => picker.current && picker.current.click()}
              onMention={() => {
                onChange(`${value}${value && !/\s$/.test(value) ? " " : ""}@`);
                if (inputRef.current) inputRef.current.focus();
              }}
              onPrompt={(t) => {
                onChange(t);
                if (inputRef.current) inputRef.current.focus();
              }}
            />
          </>
        )}
        {/* how to answer, Claude's "Chat | Cowork" place: Auto, Fast (the desk's data at once), Deep (the agent reads further) */}
        {onMode && (
          <div className="tai-seg" role="group" aria-label="How to answer">
            {MODES.map((x) => (
              <button key={x.id} type="button" aria-pressed={mode === x.id} onClick={() => onMode(x.id)} data-tip={x.tip}>
                {x.label}
              </button>
            ))}
          </div>
        )}
        <span className="tai-comp__spacer" />
        {value.length > 3400 && <span className="tai-comp__count">{value.length}/4000</span>}
        {choices && onModel && onEffort && <ModelMenu choices={choices} model={model} onModel={onModel} effort={effort} onEffort={onEffort} defaultName={defaultName} />}
        {speech() && !busy && onLang && (
          <button type="button" className="tai-lang" onClick={() => onLang(lang === "hi-IN" ? "en-IN" : "hi-IN")} aria-label={`The microphone listens for ${lang === "hi-IN" ? "Hindi" : "English"}. Press for ${lang === "hi-IN" ? "English" : "Hindi"}.`} data-tip={lang === "hi-IN" ? "The microphone listens for Hindi. Press for English." : "The microphone listens for English (and Hinglish). Press for Hindi."}>
            {lang === "hi-IN" ? "हि" : "EN"}
          </button>
        )}
        {speech() && !busy && (
          <button type="button" className={`tai-icon tai-mic ${listening ? "is-on" : ""}`} onClick={listen} aria-label={listening ? "Stop listening" : "Speak your question"} aria-pressed={listening} data-tip={listening ? "Listening… press to stop" : "Speak your question"}>
            <IcMic />
          </button>
        )}
        {onVoice && !busy && (
          <button type="button" className={`tai-icon tai-voice ${voice ? "is-on" : ""}`} onClick={onVoice} aria-label={voice ? "Turn voice mode off" : "Voice mode"} aria-pressed={voice} data-tip={voice ? "Voice mode is on: speak each question, hands-free; the answers are shown, not spoken. Press to turn off." : "Voice mode: ask by voice, hands-free — each question is sent as you finish speaking; the answers are shown, not spoken"}>
            <IcWave />
          </button>
        )}
        {busy ? (
          <button type="button" className="tai-send is-stop" onClick={onStop} aria-label="Stop the answer" data-tip="Stop (Esc)">
            <IcStop />
          </button>
        ) : (
          <button type="submit" className="tai-send" disabled={!canSend} aria-label="Send" data-tip={uploading ? "Reading your files…" : "Send (Enter)"}>
            <IcSend />
          </button>
        )}
      </div>
    </form>
    </div>
  );
}

/* ----------------------------------------------------------------------------- an answer */
function useReveal(text, on, atOnce = false) {
  const [n, setN] = useState(on && !atOnce ? 0 : String(text || "").length);
  useEffect(() => {
    const len = String(text || "").length;
    // an answer from the desk's own data is shown whole, at once (6 Dec 2026): typing it out made an instant answer wait
    if (!on || atOnce || reduced()) {
      setN(len);
      return undefined;
    }
    // by the clock, on a timer (animation frames stop in a hidden tab): a model's answer is written out in well under a
    // second, however busy the page is (it was up to 1.8 s)
    const t0 = Date.now();
    const ms = Math.min(700, 220 + len * 0.5);
    const id = setInterval(() => {
      const i = Math.min(len, Math.ceil((len * (Date.now() - t0)) / ms));
      setN(i);
      if (i >= len) clearInterval(id);
    }, 30);
    return () => clearInterval(id);
  }, [text, on, atOnce]);
  return n;
}

function Process({ meta }) {
  const used = meta.used || [];
  const n = (meta.by || []).length;
  const sec = Number.isFinite(meta.ms) ? Math.round(meta.ms / 100) / 10 : null;
  const u = meta.usage || {};
  const tokens = u.input || u.output ? ` · ${(u.input || 0).toLocaleString("en-IN")} in / ${(u.output || 0).toLocaleString("en-IN")} out tokens` : "";
  const agentSteps = (meta.agent && meta.agent.steps) || [];
  const agentRead = agentSteps.reduce((a, x) => a + x.calls.filter((c) => c.ok).length, 0);
  // where the time went (6 Dec 2026): reading the desk's data (all at once), and the model
  const tm = meta.timing;
  const s1 = (ms) => `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
  const where = tm && Number.isFinite(tm.readMs) ? ` · read in ${s1(tm.readMs)}${tm.modelMs ? `, model ${s1(tm.modelMs)}` : ""}` : "";
  const label =
    meta.tier === "instant"
      ? `⚡ Instant — from the desk’s data (${used.length ? used.join(", ") : "the desk"}), no AI model${sec !== null ? ` · ${sec}s` : ""}`
      : meta.reused
        ? `♻ Reused — the same question on ${meta.sameData ? "the same data" : "nearly the same data (within 3 minutes)"}, answered ${meta.reusedAt ? new Date(meta.reusedAt).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }) : "earlier"} — no new AI call (Retry asks again)`
        : meta.engineOnly
        ? "Answered with the desk’s own arithmetic (no AI model answered)"
        : `Read ${used.length ? used.join(", ") : "the desk"} · ${n > 1 ? `${n} models${meta.mergedBy ? ` · merged by ${meta.mergedBy}` : ""}` : `answered by ${(meta.by || [])[0] || "a model"}${meta.tier === "deep" ? " · thinking longer" : ""}`}${meta.answeredBy ? ` · ${meta.answeredBy}` : meta.fallback ? " · after a fallback" : ""}${meta.effort ? ` · thinking: ${meta.effort}` : ""}${agentSteps.length ? ` · agent: ${agentSteps.length} step${agentSteps.length === 1 ? "" : "s"}${agentRead ? `, read ${agentRead} more` : ""}` : ""}${where}${tokens}`;
  return (
    <details className="tai-proc">
      <summary>
        <span className="tai-proc__ok">✓</span>
        <span className="tai-proc__t">{label}</span>
        {Number.isFinite(meta.sec) && <span className="tai-proc__s">{meta.sec}s</span>}
      </summary>
      <div className="tai-proc__body">
        {meta.steps && meta.steps.length > 0 && (
          <ol>
            {meta.steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        )}
        {agentSteps.length > 0 && (
          <ul className="tai-proc__agent">
            {agentSteps.map((x) => (
              <li key={x.n}>
                <b>Agent step {x.n}:</b> {x.thought || "checked what was still missing."}
                {x.calls.length > 0 && <small> Read: {x.calls.map((c) => `${c.tool}${c.symbol ? ` ${c.symbol}` : ""}${c.ok ? "" : " (nothing there)"}`).join(", ")}.</small>}
              </li>
            ))}
          </ul>
        )}
        {meta.models && meta.models.length > 0 && (
          <ul className="tai-proc__models">
            {meta.models.map((m, i) => (
              <li key={i} className={m.ok ? "is-ok" : "is-bad"}>
                {m.ok ? "✓" : "✕"} {m.name} <small>{(m.ms / 1000).toFixed(1)}s{m.error ? ` · ${m.error}` : ""}</small>
              </li>
            ))}
          </ul>
        )}
        <p>Through the AI Engine: the owner’s brains and the trading-skills rules went with every request.</p>
      </div>
    </details>
  );
}

/* ------------------------------------------------------------------- the desk card (5 Dec 2026) */
const inr2 = (x) => (typeof x === "number" && Number.isFinite(x) ? `₹${x.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—");
const dirIcon = (d) => (d === "up" ? "▲" : d === "down" ? "▼" : "◆");

/**
 * The engines' verdict on one stock, drawn: the calls by horizon with the bench's word, the next 5 and 15 minutes, the day's
 * range lines and the level ladder with each level's measured hold rate. The same engines the Desk shows; no model.
 */
function DeskCard({ desk, onAsk, busy }) {
  if (!desk || !desk.symbol) return null;
  const lean = desk.lean === "up" || desk.lean === "down" ? desk.lean : "flat";
  const r = desk.range;
  const span = r && [r.low90, r.low68, r.high68, r.high90].every((x) => typeof x === "number") ? r.high90 - r.low90 : 0;
  const at = (x) => (span > 0 ? Math.max(0, Math.min(100, ((x - r.low90) / span) * 100)) : 50);
  return (
    <section className={`tai-desk is-${lean}`} aria-label={`Desk card for ${desk.symbol}`}>
      <header className="tai-desk__head">
        <span className="tai-desk__sym">
          <b>{desk.symbol}</b> {inr2(desk.price)}
          {typeof desk.changePct === "number" && <em className={desk.changePct > 0 ? "is-up" : desk.changePct < 0 ? "is-down" : ""}>{`${desk.changePct > 0 ? "+" : ""}${desk.changePct.toFixed(2)}%`}</em>}
        </span>
        <span className={`tai-desk__lean is-${lean}`}>
          {lean === "up" ? "▲ Engines lean up" : lean === "down" ? "▼ Engines lean down" : desk.lean === "mixed" ? "◆ Engines mixed" : "◆ No clear lean"}
          {desk.agree && desk.agree.of ? <small> · {Math.max(desk.agree.up, desk.agree.down)} of {desk.agree.of}</small> : null}
        </span>
      </header>
      {desk.horizons && desk.horizons.length > 0 && (
        <ul className="tai-desk__hz" aria-label="Calls by horizon">
          {desk.horizons.map((h) => (
            <li key={h.id} className={`is-${h.direction || "flat"}`}>
              <small>{h.name}</small>
              <b>
                {dirIcon(h.direction)} {h.direction || "no lean"}
                {typeof h.probability === "number" ? ` ${Math.round(h.probability * 100)}%` : ""}
              </b>
              <span>{typeof h.low68 === "number" ? `${inr2(h.low68)} – ${inr2(h.high68)}` : "—"}</span>
              {typeof h.stop === "number" && <span className="tai-desk__plan">stop {inr2(h.stop)}{h.targets && h.targets[0] ? ` · target ${inr2(h.targets[0])}` : ""}</span>}
              <i className={h.proven ? "is-proven" : ""}>{h.proven ? "✓ proven" : "not proven"}</i>
            </li>
          ))}
        </ul>
      )}
      {desk.next && desk.next.length > 0 && (
        <div className="tai-desk__next" aria-label="The next minutes">
          {desk.next.map((n) => (
            <span key={n.minutes}>
              <small>{n.minutes} min</small>
              <b className={n.pUp > 0.5 ? "is-up" : n.pUp < 0.5 ? "is-down" : ""}>{inr2(n.price)}</b>
              <em>{typeof n.pUp === "number" ? `${Math.round(n.pUp * 100)}% rise` : ""}</em>
            </span>
          ))}
        </div>
      )}
      {span > 0 && typeof desk.price === "number" && (
        <div className="tai-desk__range" aria-label={`Day range lines: ${inr2(r.low90)} to ${inr2(r.high90)}`}>
          <div className="tai-desk__bar">
            <span className="tai-desk__band" style={{ left: `${at(r.low68)}%`, right: `${100 - at(r.high68)}%` }} />
            <span className="tai-desk__now" style={{ left: `${at(desk.price)}%` }} aria-hidden="true" />
          </div>
          <div className="tai-desk__ticks">
            <span>{inr2(r.low90)}</span>
            <span>{inr2(r.low68)}</span>
            <span>{inr2(r.high68)}</span>
            <span>{inr2(r.high90)}</span>
          </div>
        </div>
      )}
      {desk.ladder && desk.ladder.length > 0 && (
        <ol className="tai-desk__ladder" aria-label="Levels">
          {desk.ladder.map((l, i) => {
            const before = i > 0 && desk.ladder[i - 1].side === "resistance" && l.side === "support";
            return (
              <React.Fragment key={`${l.price}-${i}`}>
                {(before || (i === 0 && l.side === "support")) && (
                  <li className="tai-desk__price">
                    <span>Price now</span>
                    <b>{inr2(desk.price)}</b>
                  </li>
                )}
                <li className={`is-${l.side}`}>
                  <span className="tai-desk__lbl">{l.label}</span>
                  <b>{inr2(l.price)}</b>
                  <span className="tai-desk__hold" title={typeof l.holdPct === "number" ? `The price stopped here on ${Math.round(l.holdPct)}% of ${l.tests} tests${typeof l.mirrorPct === "number" ? `; at any price as far away, ${Math.round(l.mirrorPct)}%` : ""}. It says where a move may pause, not that a trade pays.` : "Not proven better than any other price"}>
                    {typeof l.holdPct === "number" ? (
                      <>
                        <i style={{ width: `${Math.max(2, Math.min(100, l.holdPct) / 2)}px` }} />
                        <small>
                          {Math.round(l.holdPct)}% held{typeof l.mirrorPct === "number" ? ` · ${Math.round(l.mirrorPct)}% by chance` : ""}
                        </small>
                      </>
                    ) : (
                      <small>not proven</small>
                    )}
                  </span>
                </li>
                {i === desk.ladder.length - 1 && l.side === "resistance" && (
                  <li className="tai-desk__price">
                    <span>Price now</span>
                    <b>{inr2(desk.price)}</b>
                  </li>
                )}
              </React.Fragment>
            );
          })}
        </ol>
      )}
      <footer className="tai-desk__foot">
        <span>Call card · consensus · level map — no AI model</span>
        {onAsk && (
          <button type="button" onClick={() => onAsk(`Why does the desk lean ${desk.lean === "up" || desk.lean === "down" ? desk.lean : "nowhere"} on ${desk.symbol}?`)} disabled={busy}>
            Ask the AI why
          </button>
        )}
      </footer>
    </section>
  );
}

function Answer({ m, fresh, last, onAsk, onRetry, busy, onFill = null }) {
  const r = m.reply || { answer: m.text, datapoints: [], actions: [], forecast: null, followups: [], related: [], meta: {} };
  const meta = r.meta || {};
  const text = String(r.answer || "");
  const n = useReveal(text, fresh, Boolean(m.reply && m.reply.meta && m.reply.meta.tier === "instant"));
  const done = n >= text.length;
  const related = r.related && r.related.length ? r.related : r.followups || [];
  const groups = ["corrective", "proactive", "watch"].map((k) => [k, (r.actions || []).filter((a) => a.kind === k)]).filter(([, l]) => l.length);
  const conf = { low: 1, medium: 2, high: 3 }[r.confidence] || 1;
  return (
    <article className={`tai-msg tai-msg--ai ${fresh ? "is-fresh" : ""}`}>
      <img className="tai-avatar" src={LOGO_SRC} alt="" width="30" height="30" />
      <div className="tai-ans">
        <Process meta={meta} />
        <Markdown text={done ? text : text.slice(0, n)} className={done ? "" : "is-typing"} />
        {done && (
          <div className="tai-extra">
            {r.desk && <DeskCard desk={r.desk} onAsk={last ? onAsk : null} busy={busy} />}
            {r.datapoints && r.datapoints.length > 0 && (
              <section className="tai-dp" aria-label="Key numbers">
                {r.datapoints.map((d, i) => (
                  <div key={i} style={{ animationDelay: `${i * 40}ms` }}>
                    <span>{d.label}</span>
                    <b className={signClass(d.value)}>{d.value}</b>
                  </div>
                ))}
              </section>
            )}
            {r.forecast && r.forecast.lean && r.forecast.lean !== "n/a" && (
              <section className={`tai-fc is-${r.forecast.lean}`} aria-label="Forecast">
                <span className="tai-fc__arrow" aria-hidden="true">
                  {r.forecast.lean === "up" ? "▲" : r.forecast.lean === "down" ? "▼" : "◆"}
                </span>
                <div>
                  <b>
                    Leans {r.forecast.lean}
                    {r.forecast.horizon ? <small> · {r.forecast.horizon}</small> : null}
                  </b>
                  {r.forecast.scenarios && r.forecast.scenarios.length > 0 && (
                    <ul>
                      {r.forecast.scenarios.map((s, i) => (
                        <li key={i}>{inline(s, `fc${i}`)}</li>
                      ))}
                    </ul>
                  )}
                  <span className="tai-conf" aria-label={`Confidence ${r.confidence || "low"}`}>
                    Confidence
                    {[1, 2, 3].map((x) => (
                      <i key={x} className={x <= conf ? "is-on" : ""} />
                    ))}
                    <small>{r.confidence || "low"} — how well the evidence agrees, not a promise</small>
                  </span>
                </div>
              </section>
            )}
            {groups.length > 0 && (
              <section className="tai-acts" aria-label="Actions">
                {groups.map(([k, list]) => (
                  <div key={k} className={`tai-acts__g is-${k}`}>
                    <span className="tai-acts__k">{KIND[k]}</span>
                    <ul>
                      {list.map((a, i) => (
                        <li key={i}>{inline(a.text, `a${k}${i}`)}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </section>
            )}
            <div className="tai-bar">
              <CopyBtn text={text} />
              {last && (
                <button type="button" className="tai-icon" onClick={onRetry} disabled={busy} aria-label="Retry" data-tip="Ask again">
                  <IcRetry />
                </button>
              )}
              <span className="tai-bar__note">{meta.engineOnly ? "Desk’s arithmetic" : meta.track || "A second opinion, not advice"}</span>
            </div>
            {last && onFill && meta.actionable && (
              // 11 Dec 2026: nothing is prepared by these: each writes the first words of an instruction in the box, for you to finish
              <div className="tai-act" role="group" aria-label="Act on it">
                <span>Act on it:</span>
                {[
                  ["Buy", `Buy ${(meta.symbols && meta.symbols[0]) || ""} `, "buy"],
                  ["Sell / exit", `Exit ${(meta.symbols && meta.symbols[0]) || ""} `, "sell"],
                  ["Stop-loss", `Put a stop loss on ${(meta.symbols && meta.symbols[0]) || ""} at `, ""],
                  ["Alert", `Alert me when ${(meta.symbols && meta.symbols[0]) || ""} crosses `, ""],
                ].map(([label, words, tone]) => (
                  <button key={label} type="button" className={`tai-quick__b ${tone ? `is-${tone}` : ""}`} disabled={busy} onClick={() => onFill(words.replace(/\s+/g, " "))}>
                    {label}
                    {meta.symbols && meta.symbols[0] ? ` ${meta.symbols[0]}` : ""}…
                  </button>
                ))}
              </div>
            )}
            {last && related.length > 0 && (
              <section className="tai-rel" aria-label="Related questions">
                <h4>Related</h4>
                <ul>
                  {related.map((q, i) => (
                    <li key={q} style={{ animationDelay: `${i * 60}ms` }}>
                      <button type="button" onClick={() => onAsk(q)} disabled={busy}>
                        <span className="tai-rel__i" aria-hidden="true">↳</span>
                        <span>{q}</span>
                        <IcArrow />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

function Question({ m, onEdit, busy }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(m.text);
  if (editing)
    return (
      <article className="tai-msg tai-msg--me is-editing">
        <form
          className="tai-edit"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim()) {
              setEditing(false);
              onEdit(draft);
            }
          }}
        >
          <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} maxLength={1500} aria-label="Edit your question" autoFocus />
          <span>
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button type="submit" className="adm-btn adm-btn--solid adm-btn--sm" disabled={!draft.trim() || busy}>
              Send
            </button>
          </span>
        </form>
      </article>
    );
  return (
    <article className="tai-msg tai-msg--me">
      {m.files && m.files.length > 0 && (
        <ul className="tai-qfiles" aria-label="Attached files">
          {m.files.map((f, i) => (
            <li key={`${f.name}-${i}`}>
              {f.thumb ? <img src={f.thumb} alt="" /> : <IcFile />}
              <span>{f.name}</span>
            </li>
          ))}
        </ul>
      )}
      {m.text ? <div className="tai-q">{m.text}</div> : null}
      <div className="tai-bar tai-bar--me">
        <CopyBtn text={m.text} />
        <button
          type="button"
          className="tai-icon"
          onClick={() => {
            setDraft(m.text);
            setEditing(true);
          }}
          disabled={busy}
          aria-label="Edit"
          data-tip="Edit and ask again"
        >
          <IcEdit />
        </button>
      </div>
    </article>
  );
}

function Working({ job }) {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    // counted on this page (the server's clock may differ from this computer's)
    const t0 = Date.now();
    const id = setInterval(() => setSec(Math.round((Date.now() - t0) / 1000)), 500);
    return () => clearInterval(id);
  }, [job.id]);
  const steps = job.steps || [];
  const now = steps[steps.length - 1] || "Working out what this needs";
  const route = job.route;
  return (
    <article className="tai-msg tai-msg--ai is-working" aria-live="polite">
      <img className="tai-avatar is-spin" src={LOGO_SRC} alt="" width="30" height="30" />
      <div className="tai-ans">
        <p className="tai-shimmer">
          {now}
          <span className="tai-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        </p>
        {steps.length > 1 && (
          <ol className="tai-steps">
            {steps.slice(0, -1).map((s, i) => (
              <li key={i}>
                <span>✓</span> {s}
              </li>
            ))}
          </ol>
        )}
        <small className="tai-dim">
          {sec}s
          {route ? ` · ${route.tier === "instant" ? "instant" : route.model ? route.model : route.tier} · ${ROUTE_ETA[route.tier] || ""}` : " · working out the fastest way to answer"}
        </small>
      </div>
    </article>
  );
}

/* ------------------------------------------------------- voice mode and the sidebar's panels (5 Dec 2026) */
function VoiceBar({ state, heard = "", onStop, onSpeak = null }) {
  // voice is for asking only (6 Dec 2026): the answer is shown, never spoken
  const label = { listening: heard ? `“${heard}”` : "Listening — ask your question", thinking: "Working on it…", idle: "Voice mode is on — press Speak for your next question" }[state] || "Voice mode";
  return (
    <div className={`tai-voicebar is-${state}`} role="status" aria-live="polite">
      <span className="tai-voicebar__wave" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </span>
      <span>{label}</span>
      {state === "idle" && onSpeak && (
        <button type="button" className="adm-btn adm-btn--solid adm-btn--sm" onClick={onSpeak}>
          Speak
        </button>
      )}
      <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={onStop}>
        End voice
      </button>
    </div>
  );
}

/** Engines, Desk cards and the Prompt library: Claude's Projects / Artifacts / library places, made for the desk. */
function SidePanel({ panel, onClose, isOwner, sym, cards, onReload, onOpen, onUse, mine = null, onAsk = null }) {
  const [stock, setStock] = useState("");
  const title = { engines: "Engines", cards: "Desk cards", library: "Prompt library" }[panel];
  const sub = {
    engines: "What TradeAI reads before it answers — the same engines the rest of DrishtiAI shows, on Zerodha's prices. Data questions are answered from them at once; the AI is asked only for a judgement.",
    cards: "The latest desk card of each stock from your chats: the engines' calls by horizon, the next 15 minutes and the measured levels.",
    library: "Your own prompts first — what you ask most, your positions, your watchlists: one press asks. Then ready questions by topic: pick one to put it in the box and change the stock before you send.",
  }[panel];
  return (
    <div className="tai-panel" role="region" aria-label={title}>
      <header className="tai-panel__head">
        <div>
          <h2>{title}</h2>
          <p className="tai-dim">{sub}</p>
        </div>
        <button type="button" className="tai-icon" onClick={onClose} aria-label={`Close ${title}`}>
          <IcX />
        </button>
      </header>
      {panel === "engines" && (
        <ul className="tai-eng">
          {ENGINES.filter((e) => !e.owner || isOwner).map((e) => (
            <li key={e.id}>
              <b>{e.name}</b>
              <p>{e.what}</p>
              <button type="button" onClick={() => onUse(e.ask(sym))}>
                {e.ask(sym)} <IcArrow />
              </button>
            </li>
          ))}
        </ul>
      )}
      {panel === "cards" && (
        <>
          <form
            className="tai-panel__new"
            onSubmit={(e) => {
              e.preventDefault();
              const s = stock.trim().toUpperCase();
              if (s) onUse(`Desk verdict for ${s}`);
            }}
          >
            <input value={stock} onChange={(e) => setStock(e.target.value.replace(/[^A-Za-z0-9&-]/g, "").slice(0, 20))} placeholder="A stock, e.g. SBIN" aria-label="Stock for a new desk card" />
            <button type="submit" className="adm-btn adm-btn--solid adm-btn--sm" disabled={!stock.trim()}>
              New card
            </button>
            <button type="button" className="tai-icon" onClick={onReload} aria-label="Refresh the cards" data-tip="Refresh">
              <IcRefresh />
            </button>
          </form>
          {cards === null ? (
            <ul className="tai-cards is-loading" aria-hidden="true">
              {[0, 1, 2].map((i) => (
                <li key={i} />
              ))}
            </ul>
          ) : cards.length ? (
            <ul className="tai-cards">
              {cards.map((c) => (
                <li key={`${c.conv}-${c.symbol}`}>
                  <button type="button" onClick={() => onOpen(c.conv)}>
                    <span className="tai-cards__top">
                      <b>{c.symbol}</b>
                      <span className={`tai-desk__lean is-${c.lean === "up" || c.lean === "down" ? c.lean : "flat"}`}>{c.lean === "up" ? "▲ up" : c.lean === "down" ? "▼ down" : c.lean === "mixed" ? "◆ mixed" : "◆ no lean"}</span>
                    </span>
                    <span className="tai-cards__px">{inr2(c.price)}</span>
                    <small>{c.title}</small>
                    <small className="tai-dim">{c.at ? new Date(c.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""}</small>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="tai-dim">No desk cards yet. Ask “Desk verdict for SBIN” (or any stock) and its card is kept here.</p>
          )}
        </>
      )}
      {panel === "library" && (
        <div className="tai-lib">
          {mine &&
            [
              ["frequent", "You ask often", mine.frequent || []],
              ["recent", "You asked lately", mine.recent || []],
              ["yours", "From your positions and watchlists", (mine.ready || []).filter((p) => p.kind !== "desk")],
            ]
              .filter(([, , list]) => list.length)
              .map(([id, name, list]) => (
                <section key={id} className="tai-lib__mine">
                  <h3>{name}</h3>
                  <ul>
                    {list.map((p) => (
                      <li key={p.text}>
                        <button type="button" onClick={() => (onAsk ? onAsk(p.text) : onUse(p.text))}>
                          {p.text}
                          {p.n > 1 ? <small> ×{p.n}</small> : null}
                          {p.instant ? <small aria-label="answered at once"> ⚡</small> : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
          {CHIPS.filter((c) => !c.owner || isOwner).map((c) => (
            <section key={c.id}>
              <h3>{c.label}</h3>
              <ul>
                {c.prompts(sym).map((t) => (
                  <li key={t}>
                    <button type="button" onClick={() => onUse(t)}>
                      {t}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

/* --------------------------------------------------------------------------------- sidebar */
function ChatItem({ c, open, onOpen, onRename, onPin, onDelete }) {
  const [menu, setMenu] = useState(false);
  const [edit, setEdit] = useState(false);
  const [name, setName] = useState(c.title);
  const ref = useRef(null);
  useEffect(() => {
    if (!menu) return undefined;
    const close = (e) => ref.current && !ref.current.contains(e.target) && setMenu(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu]);
  if (edit)
    return (
      <li className="tai-item is-edit">
        <input
          value={name}
          autoFocus
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => setEdit(false)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && name.trim()) {
              setEdit(false);
              onRename(name);
            }
            if (e.key === "Escape") setEdit(false);
          }}
          aria-label="Chat name"
        />
      </li>
    );
  return (
    <li className={`tai-item ${open ? "is-on" : ""}`} ref={ref}>
      <button type="button" className="tai-item__go" onClick={onOpen} title={c.preview || c.title}>
        {c.pinned && (
          <span className="tai-item__pin" aria-label="Pinned">
            <IcPin />
          </span>
        )}
        <span className="tai-item__t">{c.title || "Chat"}</span>
      </button>
      <button type="button" className="tai-item__more" onClick={() => setMenu((x) => !x)} aria-label={`More for ${c.title}`} aria-expanded={menu}>
        <IcMore />
      </button>
      {menu && (
        <div className="tai-menu" role="menu">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenu(false);
              setName(c.title);
              setEdit(true);
            }}
          >
            <IcEdit /> Rename
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenu(false);
              onPin(!c.pinned);
            }}
          >
            <IcPin /> {c.pinned ? "Unpin" : "Pin"}
          </button>
          <button
            type="button"
            role="menuitem"
            className="is-danger"
            onClick={() => {
              setMenu(false);
              onDelete();
            }}
          >
            <IcTrash /> Delete
          </button>
        </div>
      )}
    </li>
  );
}

/* ------------------------------------------------------------------------------------ page */
export default function TradeAI() {
  const { user } = useAuth() || {};
  const ask = useDialog();
  const isOwner = Boolean(user && user.role === "superadmin");
  const [convs, setConvs] = useState(null);
  const [q, setQ] = useState("");
  const [conv, setConv] = useState(null);
  const [text, setText] = useState("");
  const [job, setJob] = useState(null);
  const [err, setErr] = useState("");
  const [fresh, setFresh] = useState(null);
  const [side, setSide] = useState(() => (typeof window !== "undefined" && window.innerWidth < 1024 ? false : store.get("tai.side", true)));
  const [sugg, setSugg] = useState(null);
  const [atBottom, setAtBottom] = useState(true);
  const [titleEdit, setTitleEdit] = useState(false);
  const [top, setTop] = useState(56);
  const [mode, setModeState] = useState(() => store.get("tai.mode", "auto"));
  const [tset, setTset] = useState(null); // how TradeAI answers: settings, the default model and its fallbacks
  const [setOpen, setSetOpen] = useState(false);
  const setMode = (m) => {
    setModeState(m);
    store.set("tai.mode", m);
  };
  // the trader's control over tokens: which model answers, and how hard it thinks (kept on this device)
  const [picked, setPickedState] = useState(() => store.get("tai.model", ""));
  const [effort, setEffortState] = useState(() => store.get("tai.effort", "auto"));
  const setPicked = (m) => {
    setPickedState(m);
    store.set("tai.model", m);
  };
  const setEffort = (e) => {
    setEffortState(e);
    store.set("tai.effort", e);
  };
  useEffect(() => {
    api("/api/admin/tradeai/settings")
      .then(setTset)
      .catch(() => setTset(null));
  }, []);
  // the chat layout of 5 Dec 2026: a private chat (never listed, deleted when you leave it), voice mode, the sidebar's panels,
  // the chats' filter, the prompt chips, and whether Zerodha is connected (the desk's data comes from Kite)
  const [temp, setTemp] = useState(false);
  // "engines" | "cards" | "library" | "trade" (Chat Trade, the owner's only; /vdesk/tradeai?view=trade opens it)
  const [panel, setPanel] = useState(() => (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("view") === "trade" ? "trade" : null));
  const [filter, setFilter] = useState("all"); // "all" | "pinned" | "today" | "week"
  const [filterOpen, setFilterOpen] = useState(false);
  const filterRef = useOutside(filterOpen, setFilterOpen);
  const [showAll, setShowAll] = useState(false);
  const [chip, setChip] = useState(null);
  const [kite, setKite] = useState(null);
  const [cards, setCards] = useState(null);
  // 11 Dec 2026: the order desk's half of the open chat (a superadmin only), and the language the microphone listens for
  const tside = useTradeSide(conv, isOwner);
  const [vlang, setVlangState] = useState(() => (store.get("tai.voice.lang", "en-IN") === "hi-IN" ? "hi-IN" : "en-IN"));
  const vlangRef = useRef(vlang);
  vlangRef.current = vlang;
  const setVlang = (v) => {
    setVlangState(v);
    store.set("tai.voice.lang", v);
  };
  useEffect(() => {
    let alive = true;
    const read = () =>
      api("/api/admin/market/status")
        .then((d) => alive && d && d.mode && setKite({ connected: d.mode === "kite", demo: d.mode === "demo", open: Boolean(d.marketHours) }))
        .catch(() => {});
    read();
    const stop = everyVisible(read, 60000, { topics: ["market"] });
    return () => {
      alive = false;
      if (stop) stop();
    };
  }, []);
  const inputRef = useRef(null);
  const scrollRef = useRef(null);
  const openRef = useRef(null);
  const stopRef = useRef(false);
  // 28 Dec 2026: which chat is in front. `loadSeq`: only the chat asked for last is drawn. `viewRef` moves on when another chat
  // (or a new one) takes the screen: an answer still on its way for the one left is kept in ITS chat, never drawn over this one.
  const loadSeq = useRef(0);
  const viewRef = useRef(0);
  const narrow = () => typeof window !== "undefined" && window.innerWidth < 1024;

  // the chat fills the window under the site's header, and the page itself does not scroll
  useLayoutEffect(() => {
    const head = document.querySelector(".adm-head");
    const measure = () => setTop(head ? Math.max(0, Math.round(head.getBoundingClientRect().bottom)) : 56);
    measure();
    document.documentElement.classList.add("tai-lock");
    window.addEventListener("resize", measure);
    let ro = null;
    if (head && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(measure);
      ro.observe(head);
    }
    return () => {
      document.documentElement.classList.remove("tai-lock");
      window.removeEventListener("resize", measure);
      if (ro) ro.disconnect();
    };
  }, []);

  const setUrl = (id) => {
    try {
      const u = new URL(window.location.href);
      if (id) u.searchParams.set("c", id);
      else u.searchParams.delete("c");
      window.history.replaceState(null, "", u.toString());
    } catch (_) {
      /* fine */
    }
  };

  const loadList = useCallback((query = "") => {
    return api(`/api/admin/tradeai/convs${query ? `?q=${encodeURIComponent(query)}` : ""}`)
      .then((d) => setConvs(Array.isArray(d && d.convs) ? d.convs : []))
      .catch(() => setConvs((c) => c || []));
  }, []);
  const loadSugg = useCallback(() => {
    setSugg(null);
    api("/api/admin/tradeai/suggest")
      .then((d) => setSugg(Array.isArray(d && d.suggestions) ? d : { suggestions: [] }))
      .catch(() => setSugg({ suggestions: [] }));
  }, []);

  // the ready-made prompts of the person signed in: what they ask most, their positions, their watchlists (6 Dec 2026)
  const [prompts, setPrompts] = useState(null);
  const loadPrompts = useCallback(() => {
    api("/api/admin/tradeai/prompts")
      .then((d) => setPrompts(d && (Array.isArray(d.ready) || Array.isArray(d.frequent)) ? d : null))
      .catch(() => {});
  }, []);
  useEffect(() => {
    loadPrompts();
  }, [loadPrompts]);

  // search the chats as you type (titles and messages)
  useEffect(() => {
    const id = setTimeout(() => loadList(q.trim()), q ? 250 : 0);
    return () => clearTimeout(id);
  }, [q, loadList]);
  // 6 Dec 2026: kept current while the page is open — a chat started or renamed in another tab or on another device shows in the
  // list ("tradeai" topic), and the ready-made prompts follow your positions as they open and close ("trading", gently: 5 s apart)
  useTopics(["tradeai"], () => loadList(q.trim()));
  useTopics(["trading"], loadPrompts, { gap: 5000 });

  const follow = useCallback(
    async (j0, convId, opts = {}) => {
      let j = j0;
      const view = viewRef.current;
      const left = () => view !== viewRef.current;
      setJob(j);
      stopRef.current = false;
      let fails = 0;
      while (!j.finishedAt && !stopRef.current && !left()) {
        // ONE request that waits on the server for the job's next step or its end (6 Dec 2026) — the page used to ask every
        // 350–900 ms, so an answer waited for the next look
        const t0 = Date.now();
        try {
          j = await api(`/api/admin/tradeai/job/${j.id}?wait=1&seen=${(j.steps || []).length}`);
          fails = 0;
        } catch (e) {
          fails += 1;
          if (left()) break;
          if (fails > 2) {
            setErr(e.message);
            break;
          }
        }
        if (!j || !j.id || left()) break;
        setJob(j);
        // a server that answers without waiting (an older one, or a proxy that cut the wait): never spin
        if (!j.finishedAt && Date.now() - t0 < 250) await sleep(400);
      }
      if (left()) {
        loadList(); // the answer is saved in its own chat
        return;
      }
      if (j && j.error) setErr(j.error);
      const ok = j && j.finishedAt && j.message && j.reply && !j.cancelled && !j.error && !stopRef.current;
      if (ok && openRef.current === convId && opts.local) {
        // the job carries the saved answer: it is added to the chat as it is, without reading the whole chat again
        setConv((c) => (c && (c.id === convId || !c.id) ? { ...c, id: convId, messages: [...c.messages.filter((x) => x.id !== j.message.id), { ...j.message, reply: j.reply }] } : c));
        setFresh(j.message.id);
      } else {
        const c = await api(`/api/admin/tradeai/convs/${convId}`).catch(() => null);
        if (left()) return;
        if (c && c.messages && openRef.current === convId) {
          setConv(c);
          const lastMsg = c.messages[c.messages.length - 1];
          if (lastMsg && lastMsg.role === "assistant" && j && !j.cancelled && !stopRef.current) setFresh(lastMsg.id);
        }
      }
      setJob(null);
      loadList();
      loadPrompts();
    },
    [loadList, loadPrompts]
  );

  // a private chat is deleted as soon as you leave it (the server also deletes it six hours after its last turn)
  const convRef = useRef(null);
  convRef.current = conv;
  const leaveTemp = useCallback((nextId = null) => {
    const c = convRef.current;
    if (c && c.id && c.temp && c.id !== nextId) api(`/api/admin/tradeai/convs/${c.id}`, { method: "DELETE" }).catch(() => {});
  }, []);
  const openChat = useCallback(
    async (id) => {
      loadSeq.current += 1;
      const mine = loadSeq.current;
      leaveTemp(id);
      setErr("");
      setPanel(null); // a chat picked from the list shows the chat, not a panel left open over it
      if (narrow()) setSide(false);
      try {
        const c = await api(`/api/admin/tradeai/convs/${id}`);
        if (mine !== loadSeq.current) return;
        viewRef.current += 1;
        setJob(null); // the last chat's; this one's own is followed below
        openRef.current = c.id;
        setConv(c);
        setFresh(null);
        setUrl(c.id);
        setAtBottom(true);
        if (c.job) follow({ id: c.job, finishedAt: null, steps: [], startedAt: null }, c.id);
      } catch (e) {
        if (mine !== loadSeq.current) return;
        setErr(e.message);
        setUrl(null);
      }
    },
    [follow, leaveTemp]
  );

  // first load: the chat in the address (?c=), else a new chat with suggestions
  useEffect(() => {
    let id = null;
    try {
      id = new URL(window.location.href).searchParams.get("c");
    } catch (_) {
      id = null;
    }
    if (id && /^[a-f0-9]{6,32}$/.test(id)) openChat(id);
    loadSugg();
  }, [openChat, loadSugg]);

  const fresh0 = () => {
    if (job) return;
    loadSeq.current += 1;
    viewRef.current += 1;
    leaveTemp();
    setTemp(false);
    setChip(null);
    setPanel(null);
    openRef.current = null;
    setConv(null);
    setErr("");
    setFresh(null);
    setText("");
    setUrl(null);
    tside.clear();
    if (narrow()) setSide(false);
    loadSugg();
    setTimeout(() => inputRef.current && inputRef.current.focus(), 0);
  };

  /* ---- attached files: read by the server as soon as they are added (attach.js); the question carries their ids */
  const [attached, setAttached] = useState([]); // [{ key, name, kind, status: "up" | "ok" | "err", id, size, thumb, chars, truncated, error }]
  const attachedRef = useRef([]);
  attachedRef.current = attached;
  const patchFile = (key, patch) => setAttached((l) => l.map((f) => (f.key === key ? { ...f, ...patch } : f)));
  const addFiles = async (list) => {
    const room = MAX_FILES - attachedRef.current.length;
    const picked = list.slice(0, Math.max(0, room));
    if (list.length > picked.length) snack(`Up to ${MAX_FILES} files go with one question.`, { tone: "warn", key: "attach-max" });
    for (const f0 of picked) {
      const key = `f-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const img = isImage(f0);
      const thumb = img && typeof URL !== "undefined" && URL.createObjectURL ? URL.createObjectURL(f0) : "";
      setAttached((l) => [...l, { key, name: nameOf(f0), kind: img ? "image" : "text", status: "up", size: f0.size, thumb }]);
      if (f0.size > MAX_BYTES) {
        patchFile(key, { status: "err", error: `Larger than ${Math.round(MAX_BYTES / 1048576)} MB` });
        continue;
      }
      (async () => {
        try {
          const f = img ? await prepareImage(f0) : f0;
          const named = f.name === nameOf(f0) ? f : new File([f], nameOf(f0), { type: f.type });
          const d = await uploadFile(named);
          patchFile(key, { status: "ok", id: d.id, kind: d.kind, chars: d.chars, truncated: d.truncated, size: d.bytes || f.size });
        } catch (e) {
          patchFile(key, { status: "err", error: e.message });
        }
      })();
    }
  };
  const removeFile = (key) => {
    const f = attachedRef.current.find((x) => x.key === key);
    if (f && f.thumb && typeof URL !== "undefined" && URL.revokeObjectURL) URL.revokeObjectURL(f.thumb);
    if (f && f.id) dropFile(f.id);
    setAttached((l) => l.filter((x) => x.key !== key));
  };

  /**
   * 11 Dec 2026: a command. The server said these words are for the order desk, so they go to ITS door (the only place a
   * turn of it starts); its card, question or refusal appears in this thread. A question it hands back is asked of the analyst.
   */
  const sendTrade = async (question, base) => {
    const view = viewRef.current;
    try {
      const d = await tside.say(question, base.id, Boolean(base.temp && !base.id));
      if (view !== viewRef.current) {
        loadList(); // its card waits in the chat it was asked in
        return;
      }
      let next = base;
      if (d && d.conv) {
        openRef.current = d.conv;
        setUrl(d.conv);
        next = { ...base, id: d.conv, ...(d.title && !base.id ? { title: d.title } : {}), ...(d.trade ? { trade: d.trade } : {}) };
        setConv((c) => (c ? { ...c, id: next.id, title: next.title, ...(d.trade ? { trade: d.trade } : {}) } : c));
        if (!base.id) loadList();
      }
      setAtBottom(true);
      const back = d && d.reply && d.reply.handoff;
      if (back) await sendRef.current(back.question || question, null, { as: "ask", base: next });
      else if (voiceRef.current) listenRef.current();
    } catch (e) {
      if (view !== viewRef.current) {
        snack(`“${question.slice(0, 60)}”: ${e.message}`, { tone: "error", title: "Not answered" });
        return;
      }
      setErr(e.message);
      setText(question); // the words are back in the box
    }
  };
  const send = async (raw, from = null, opts = {}) => {
    const files = attachedRef.current.filter((f) => f.status === "ok");
    if (attachedRef.current.some((f) => f.status === "up")) return;
    const question = String(raw || "").trim();
    if ((!question && !files.length) || job || (tside.busy && !opts.base)) return;
    loadSeq.current += 1; // a chat still being opened no longer takes the place of the one being written in
    const view = viewRef.current;
    setErr("");
    setText("");
    setAttached([]);
    setFresh(null);
    setAtBottom(true);
    const base = opts.base || conv || { id: null, title: (question || (files[0] && files[0].name) || "Files").slice(0, 60), messages: [], ...(temp ? { temp: true } : {}) };
    const msgs = from !== null ? base.messages.slice(0, from) : base.messages;
    const tmpId = `tmp-${Date.now()}`;
    setConv({ ...base, messages: [...msgs, { id: tmpId, role: "user", text: question, at: new Date().toISOString(), ...(files.length ? { files: files.map((f) => ({ name: f.name, kind: f.kind, chars: f.chars, truncated: f.truncated, thumb: f.thumb })) } : {}) }] });
    try {
      const d = await api("/api/admin/tradeai/ask", { method: "POST", body: { conv: base.id, text: question, from, mode, ...(opts.as ? { as: opts.as } : {}), ...(base.temp && !base.id ? { temp: true } : {}), ...(files.length ? { attachments: files.map((f) => f.id) } : {}), ...(isOwner ? { effort, ...(picked ? { model: { provider: picked.split("|")[0], model: picked.split("|").slice(1).join("|") } } : {}) } : {}) } });
      if (view !== viewRef.current) {
        // you opened another chat meanwhile: the answer is written in its own. A command is NOT passed to the order desk from a
        // chat you have left, and that is said.
        if (d && d.handoff === "trade") snack(`“${question.slice(0, 60)}” was not passed to the order desk, because you opened another chat. Type it again.`, { tone: "warn", title: "Not sent" });
        loadList();
        return;
      }
      if (d && d.handoff === "trade") {
        // a command (an order, a stop, the Trading switch, an alert…): no analyst job was started. The words shown as a
        // question are taken back, and go to the order desk, which shows them as its own.
        setConv((c) => (c ? { ...c, messages: c.messages.filter((x) => x.id !== tmpId) } : c));
        await sendTrade(question, base);
        return;
      }
      openRef.current = d.conv;
      setUrl(d.conv);
      // the server's own copy of the question (its id, its time) takes the place of the one shown while it was sent
      setConv((c) => (c ? { ...c, id: d.conv, ...(d.title && !base.id ? { title: d.title } : {}), messages: d.asked ? [...c.messages.slice(0, -1), { ...c.messages[c.messages.length - 1], ...d.asked }] : c.messages } : c));
      if (!base.id) loadList();
      if (!d.job || !d.job.id) throw new Error("TradeAI did not start the answer. Try again.");
      // an answer from the desk's own data is already in this response: follow() shows it without another request
      await follow(d.job, d.conv, { local: Boolean(d.asked) });
    } catch (e) {
      if (view !== viewRef.current) {
        snack(`“${question.slice(0, 60)}”: ${e.message}`, { tone: "error", title: "Not answered" });
        return;
      }
      setErr(e.message);
      setJob(null);
    }
  };

  const stop = async () => {
    if (!job) return;
    stopRef.current = true;
    await api(`/api/admin/tradeai/job/${job.id}/stop`, { method: "POST" }).catch(() => null);
  };

  /* ---- voice mode (5 Dec 2026; for asking only since 6 Dec 2026): speak a question, read the answer, speak again — the browser's
     own speech recognition. The answer is shown on the screen and is never read aloud. */
  const [voice, setVoice] = useState(false);
  const [voiceState, setVoiceState] = useState("idle"); // "listening" | "thinking" | "idle"
  const [heard, setHeard] = useState(""); // the words as they are recognised
  const voiceRef = useRef(false);
  const recRef = useRef(null);
  const sendRef = useRef(null);
  sendRef.current = send;
  const listenOnce = useCallback(() => {
    const SR = speech();
    if (!SR || !voiceRef.current) return;
    const r = new SR();
    r.lang = vlangRef.current; // English (India) or Hindi
    r.interimResults = true; // the words appear as they are heard
    r.maxAlternatives = 1;
    let sent = false;
    let last = "";
    const go = () => {
      if (sent || !last || !voiceRef.current) return;
      sent = true;
      setHeard("");
      setVoiceState("thinking");
      sendRef.current(last);
    };
    r.onresult = (e) => {
      const rs = Array.from(e.results);
      last = rs
        .map((x) => x[0].transcript)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      setHeard(last);
      if (rs.length && rs[rs.length - 1].isFinal !== false) go();
    };
    r.onend = () => {
      go(); // some browsers end without a final result: what was heard is asked
      if (!sent) {
        setHeard("");
        setVoiceState("idle");
      }
    };
    r.onerror = () => {
      setHeard("");
      setVoiceState("idle");
    };
    recRef.current = r;
    setHeard("");
    setVoiceState("listening");
    try {
      r.start();
    } catch (_) {
      setVoiceState("idle");
    }
  }, []);
  const listenRef = useRef(listenOnce);
  listenRef.current = listenOnce;
  const voiceOff = useCallback(() => {
    voiceRef.current = false;
    setVoice(false);
    setVoiceState("idle");
    setHeard("");
    if (recRef.current && recRef.current.abort) recRef.current.abort();
  }, []);
  const toggleVoice = () => {
    if (voiceRef.current) return voiceOff();
    voiceRef.current = true;
    setVoice(true);
    listenOnce();
    return null;
  };
  useEffect(() => () => voiceOff(), [voiceOff]);
  // a new answer while voice mode is on: it is SHOWN (voice is for asking only — nothing is read aloud), and the desk listens
  // for the next question at once, hands-free
  const answeredRef = useRef(null); // once per answer, whatever else refreshes the chat
  useEffect(() => {
    if (!fresh || !voiceRef.current || answeredRef.current === fresh) return;
    answeredRef.current = fresh;
    listenOnce();
  }, [fresh, listenOnce]);
  // a question that failed leaves voice mode waiting, not "working"
  useEffect(() => {
    if (!job && voiceRef.current) setVoiceState((v) => (v === "thinking" ? "idle" : v));
  }, [job]);

  /* ---- the sidebar's Desk cards: the latest card of each stock across your chats */
  const loadCards = () => {
    setCards(null);
    api("/api/admin/tradeai/cards")
      .then((d) => setCards(Array.isArray(d && d.cards) ? d.cards : []))
      .catch(() => setCards([]));
  };

  const fail = (e) => {
    setErr(e.message);
    return null;
  };
  const rename = async (id, title) => {
    const d = await api(`/api/admin/tradeai/convs/${id}`, { method: "PUT", body: { title } }).catch(fail);
    if (d) setConvs(d.convs);
    if (conv && conv.id === id) setConv((c) => ({ ...c, title: title.trim() }));
  };
  const pin = async (id, pinned) => {
    const d = await api(`/api/admin/tradeai/convs/${id}/pin`, { method: "PUT", body: { pinned } }).catch(fail);
    if (d) setConvs(d.convs);
  };
  const del = async (c) => {
    const yes = await ask({ tone: "danger", title: "Delete this chat?", body: `“${c.title}” is deleted from the database for good.`, confirmText: "Delete the chat", cancelText: "Keep it" });
    if (!yes) return;
    const d = await api(`/api/admin/tradeai/convs/${c.id}`, { method: "DELETE" }).catch(fail);
    if (d) setConvs(d.convs);
    if (conv && conv.id === c.id) fresh0();
  };

  // keyboard: Esc stops (or closes the chats on a phone), Ctrl+Shift+O a new chat, "/" the composer
  useEffect(() => {
    const onKey = (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || "");
      if (e.key === "Escape") {
        if (job) stop();
        else if (side && narrow()) setSide(false);
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "O" || e.key === "o")) {
        e.preventDefault();
        fresh0();
      } else if (e.key === "/" && !typing) {
        e.preventDefault();
        if (inputRef.current) inputRef.current.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // follow the conversation down while you are at the bottom
  const msgs = (conv && conv.messages) || [];
  const thread = useMemo(() => mergeThread((conv && conv.messages) || [], tside.msgs), [conv, tside.msgs]);
  useEffect(() => {
    const el = scrollRef.current;
    /* The welcome screen opens at its top (logo and greeting in sight) —
       only a conversation follows its newest line. */
    if (el && atBottom && (thread.length || job)) el.scrollTo({ top: el.scrollHeight, behavior: reduced() ? "auto" : "smooth" });
  }, [thread.length, job, atBottom, tside.busy]);
  useEffect(() => {
    if (!fresh) return undefined;
    const el = scrollRef.current;
    const id = setInterval(() => el && atBottom && (el.scrollTop = el.scrollHeight), 120);
    const off = setTimeout(() => clearInterval(id), 2500);
    return () => {
      clearInterval(id);
      clearTimeout(off);
    };
  }, [fresh, atBottom]);

  const toggleSide = () =>
    setSide((s) => {
      if (!narrow()) store.set("tai.side", !s);
      return !s;
    });

  const groups = useMemo(() => {
    const out = [];
    const now = new Date();
    for (const c of convs || []) {
      const g = c.pinned ? "Pinned" : groupOf(c.updatedAt, now);
      let grp = out.find((x) => x.name === g);
      if (!grp) {
        grp = { name: g, items: [] };
        out.push(grp);
      }
      grp.items.push(c);
    }
    return out;
  }, [convs]);

  // the chats shown: the filter, then the most recent RECENT of them until "View all"
  const shown = useMemo(() => {
    const now = new Date();
    const keep = (c) => (filter === "pinned" ? c.pinned : filter === "today" ? groupOf(c.updatedAt, now) === "Today" : filter === "week" ? ["Today", "Yesterday", "Previous 7 days"].includes(groupOf(c.updatedAt, now)) : true);
    let left = showAll ? Infinity : RECENT;
    let total = 0;
    const out = [];
    for (const g of groups) {
      const items = g.items.filter(keep);
      total += items.length;
      const take = items.slice(0, Math.max(0, left));
      left -= take.length;
      if (take.length) out.push({ name: g.name, items: take });
    }
    const count = out.reduce((a, g) => a + g.items.length, 0);
    return { groups: out, count, total, more: showAll ? 0 : total - count };
  }, [groups, filter, showAll]);

  const busy = Boolean(job) || tside.busy;
  // which place of the app bar is showing (the bar itself is drawn on a phone and a tablet only)
  const tab = side ? "chats" : panel === "library" ? "prompts" : panel === "engines" ? "engines" : panel === "cards" ? "cards" : panel === "trade" ? "trade" : "chat";
  const trading = panel === "trade" && isOwner; // Chat Trade fills the main column in place of the chat
  const lastAi = msgs.map((m) => m.role).lastIndexOf("assistant");
  // the thread's last line decides what is "the last answer" and whether a question was left without one
  const lastItem = thread[thread.length - 1] || null;
  const lastDesk = thread.map((x) => (x.src === "ct" && x.m.role === "assistant" ? 1 : 0)).lastIndexOf(1);
  const dangling = !busy && lastItem && lastItem.src === "ta" && lastItem.m.role === "user" && conv && conv.id;
  const fill = (words) => {
    setText(words);
    setTimeout(() => inputRef.current && inputRef.current.focus(), 0);
  };
  const retryFrom = (i) => {
    // the question before answer i, asked again
    for (let k = i - 1; k >= 0; k -= 1) if (msgs[k].role === "user") return send(msgs[k].text, k);
    return null;
  };
  // a person the owner has given their OWN Zerodha account is answered from it (server/app.js taAccount)
  const trader = Boolean(user && user.trader);
  const hint = isOwner ? "Reads your positions & P&L · an order or a switch is only prepared as a card, sent on your Confirm" : trader ? "Reads your own Zerodha positions, funds and orders (read-only) · never places an order" : "Never down · account data is the owner’s only";
  const exportChat = () => {
    if (!conv || !thread.length) return;
    const md = [`# ${conv.title}`, "", ...thread.map(({ src, m }) => (src === "ct" ? `## ${m.role === "owner" ? "You (to the order desk)" : "Order desk"} · ${new Date(m.at).toLocaleString("en-IN")}\n\n${m.role === "owner" ? m.text : deskLine(m)}\n` : `## ${m.role === "user" ? "You" : "TradeAI"} · ${new Date(m.at).toLocaleString("en-IN")}\n\n${m.text}\n`))].join("\n");
    const url = URL.createObjectURL(new Blob([md], { type: "text/markdown" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(conv.title || "TradeAI chat").replace(/[^a-z0-9 _-]/gi, "").slice(0, 60) || "TradeAI chat"}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const saveSet = async (patch) => {
    try {
      setTset(await api("/api/admin/tradeai/settings", { method: "PUT", body: patch }));
    } catch (e) {
      setErr(e.message);
    }
  };
  const instantChips = [
    "Brief me",
    (isOwner || trader) && "Show my positions",
    "Scan my watchlist",
    isOwner && "How am I doing against my daily target?",
    "Show the option chain of NIFTY",
    sugg && sugg.suggestions && (sugg.suggestions.find((x) => x.symbol) || {}).symbol ? `Intraday plan for ${sugg.suggestions.find((x) => x.symbol).symbol}` : null,
  ].filter(Boolean);
  // the stock the prompts are written about: the first one the suggestions name (your positions first), else a liquid name
  const focusSym = (sugg && sugg.suggestions && (sugg.suggestions.find((x) => x.symbol) || {}).symbol) || "RELIANCE";
  const pickedName = isOwner && picked && tset && tset.choices ? (tset.choices.models.find((m) => `${m.provider}|${m.model}` === picked) || {}).name : null;
  const model = tset && tset.lead && tset.usePaid ? pickedName || tset.lead.name : "desk's data only";
  const badge = tset ? `${mode === "fast" ? "Fast" : mode === "deep" ? "Deep" : "Auto"} · ${model}${isOwner && effort !== "auto" ? ` · thinking ${effort}` : ""}` : "Auto";

  return (
    <Shell crumb="TradeAI" fluid>
      <div className={`tai-app ${side ? "is-side" : ""}`} style={{ top }}>
        <aside className="tai-side" aria-label="Your chats">
          <div className="tai-side__top">
            <span className="tai-brand">
              <img src={LOGO_SRC} alt="" width="24" height="24" />
              <b>TradeAI</b>
            </span>
            <button type="button" className="tai-icon" onClick={toggleSide} aria-label="Hide the chats" data-tip="Close the sidebar">
              <IcSide />
            </button>
          </div>
          <nav className="tai-nav" aria-label="TradeAI">
            <button type="button" className="tai-nav__i tai-nav__new" onClick={fresh0} disabled={busy} data-tip="New chat (Ctrl Shift O)">
              <span className="tai-nav__plus" aria-hidden="true">
                <IcNew />
              </span>
              <span>New chat</span>
            </button>
            <label className="tai-nav__i tai-nav__search">
              <IcSearch />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search chats" />
            </label>
            <button type="button" className={`tai-nav__i ${panel === "engines" ? "is-on" : ""}`} onClick={() => setPanel(panel === "engines" ? null : "engines")} aria-pressed={panel === "engines"}>
              <IcEngines />
              <span>Engines</span>
            </button>
            <button
              type="button"
              className={`tai-nav__i ${panel === "cards" ? "is-on" : ""}`}
              onClick={() => {
                if (panel !== "cards") loadCards();
                setPanel(panel === "cards" ? null : "cards");
              }}
              aria-pressed={panel === "cards"}
            >
              <IcCards />
              <span>Desk cards</span>
            </button>
            <button type="button" className={`tai-nav__i ${panel === "library" ? "is-on" : ""}`} onClick={() => setPanel(panel === "library" ? null : "library")} aria-pressed={panel === "library"}>
              <IcBook />
              <span>Prompt library</span>
            </button>
            {isOwner && (
              <button type="button" className={`tai-nav__i ${panel === "trade" ? "is-on" : ""}`} onClick={() => setPanel(panel === "trade" ? null : "trade")} aria-pressed={panel === "trade"} data-tip="Type an NSE intraday order; it is sent only after your press on its card">
                <IcTrade />
                <span>Chat Trade</span>
              </button>
            )}
          </nav>
          <div className="tai-side__head">
            <h4>Chats</h4>
            <span className="tai-filter" ref={filterRef}>
              <button type="button" className="tai-icon" onClick={() => setFilterOpen((o) => !o)} aria-haspopup="menu" aria-expanded={filterOpen} aria-label={`Filter the chats: ${FILTERS.find((f) => f.id === filter).label}`} data-tip="Filter the chats">
                <IcFilter />
              </button>
              {filterOpen && (
                <div className="tai-pop tai-pop--right" role="menu" aria-label="Show">
                  {FILTERS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={filter === f.id}
                      onClick={() => {
                        setFilter(f.id);
                        setFilterOpen(false);
                      }}
                    >
                      <span>{f.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </span>
          </div>
          <nav className="tai-list">
            {convs === null && (
              <ul className="tai-skel" aria-hidden="true">
                {[0, 1, 2, 3].map((i) => (
                  <li key={i} />
                ))}
              </ul>
            )}
            {convs && !shown.count && <p className="tai-dim tai-list__empty">{q ? "No chat matches." : filter !== "all" ? "No chat here — try All chats." : "Your chats will appear here — saved in the database, until you delete them."}</p>}
            {shown.groups.map((g) => (
              <div key={g.name} className="tai-group">
                <h5>{g.name}</h5>
                <ul>
                  {g.items.map((c) => (
                    <ChatItem key={c.id} c={c} open={conv && conv.id === c.id} onOpen={() => openChat(c.id)} onRename={(t) => rename(c.id, t)} onPin={(p) => pin(c.id, p)} onDelete={() => del(c)} />
                  ))}
                </ul>
              </div>
            ))}
            {shown.more > 0 && (
              <button type="button" className="tai-viewall" onClick={() => setShowAll(true)}>
                View all <small>({shown.total})</small>
              </button>
            )}
            {showAll && shown.total > RECENT && (
              <button type="button" className="tai-viewall" onClick={() => setShowAll(false)}>
                Show fewer
              </button>
            )}
          </nav>
          <footer className="tai-acct">
            <span className="tai-acct__av" aria-hidden="true">
              {user && user.picture ? <img src={user.picture} alt="" width="32" height="32" referrerPolicy="no-referrer" /> : firstName(user).charAt(0)}
            </span>
            <span className="tai-acct__who">
              <b>{(user && user.name) || firstName(user)}</b>
              <small>
                {isOwner ? "Owner" : "Admin"} · {tset ? (tset.usePaid && tset.lead ? tset.lead.name : "Desk data only") : "TradeAI"}
              </small>
            </span>
            <span className={`tai-acct__dot ${kite && kite.connected ? "is-on" : ""}`} role="img" aria-label={kite && kite.connected ? "Zerodha connected" : "Zerodha not connected"} data-tip={kite && kite.connected ? "Zerodha connected: prices from Kite" : "Zerodha not connected: the desk's data needs the morning login"} />
          </footer>
        </aside>
        <button type="button" className="tai-scrim" aria-label="Close the chats" onClick={() => setSide(false)} tabIndex={-1} />

        <section className="tai-main" aria-label="TradeAI">
          <header className="tai-top">
            {!side && (
              <button type="button" className="tai-icon tai-top__side" onClick={toggleSide} aria-label="Show the chats">
                <IcSide />
              </button>
            )}
            {trading ? (
              <span className="tai-title">Chat Trade</span>
            ) : conv && conv.id && titleEdit ? (
              <input
                className="tai-title-in"
                defaultValue={conv.title}
                autoFocus
                maxLength={80}
                onBlur={() => setTitleEdit(false)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && e.target.value.trim()) {
                    setTitleEdit(false);
                    rename(conv.id, e.target.value);
                  }
                  if (e.key === "Escape") setTitleEdit(false);
                }}
                aria-label="Chat name"
              />
            ) : (
              <button type="button" className="tai-title" onClick={() => conv && conv.id && setTitleEdit(true)} disabled={!conv || !conv.id} data-tip={conv && conv.id ? "Rename" : undefined}>
                {conv ? conv.title : "TradeAI"}
              </button>
            )}
            <span className="tai-grow" />
            {/* Claude's "Free plan · Upgrade" place: where the desk's data comes from and who answers */}
            <span className={`tai-status ${!conv ? "is-center" : ""} ${kite && kite.connected ? "is-on" : "is-off"}`} role="status" aria-label={kite ? (kite.connected ? `Kite connected, market ${kite.open ? "open" : "closed"}` : kite.demo ? "Demo prices" : "Kite not connected") : "Kite"} data-tip={kite && kite.connected ? "Prices, bars and the order book come from Zerodha's Kite API; the desk's engines read them, and AI is used only where a judgement is asked" : "Zerodha is not connected: the desk's engines need the morning login on the Desk"}>
              <i aria-hidden="true" />
              {kite ? (kite.connected ? "Kite connected" : kite.demo ? "Demo prices" : "Kite not connected") : "Kite"}
              {kite && kite.connected ? <small> · {kite.open ? "Market open" : "Market closed"}</small> : null}
              <small> · {tset ? (tset.usePaid && tset.lead ? "AI on need" : "Desk data only") : "AI on need"}</small>
            </span>
            <MarketLine />
            {isOwner && <GoalChip />}
            {!conv && !trading && (
              <button type="button" className={`tai-icon tai-ghost ${temp ? "is-on" : ""}`} onClick={() => setTemp((t) => !t)} aria-pressed={temp} aria-label={temp ? "Private chat on" : "Start a private chat"} data-tip={temp ? "Private chat: not saved in your chats, deleted when you leave it. Press to turn off." : "Private chat: not saved in your chats"}>
                <IcGhost />
              </button>
            )}
            <span className="tai-badge" data-tip="Data questions are answered at once from the desk; everything else by the default AI model — brief for light questions, longer thinking for Deep. If it fails, the other saved companies are tried; if every model fails, the desk’s own arithmetic answers.">
              <i /> {badge}
            </span>
            {conv && thread.length > 0 && (
              <button type="button" className="tai-icon" onClick={exportChat} aria-label="Export this chat" data-tip="Download this chat as a Markdown file">
                <IcExport />
              </button>
            )}
            {isOwner && (
              <span className="tai-setwrap">
                <button
                  type="button"
                  className="tai-icon"
                  onClick={() => {
                    setSetOpen((o) => !o);
                    api("/api/admin/tradeai/settings").then(setTset).catch(() => {});
                  }}
                  aria-expanded={setOpen}
                  aria-label="How TradeAI answers" data-tip="How TradeAI answers: the default mode and the AI model's daily limit">
                  <IcGear />
                </button>
                {setOpen && tset && (
                  <div className="tai-set" role="dialog" aria-label="How TradeAI answers">
                    <h4>How TradeAI answers</h4>
                    <label className="tai-set__row">
                      <span>Default mode</span>
                      <select value={tset.mode} onChange={(e) => saveSet({ mode: e.target.value })}>
                        {MODES.map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="tai-set__row">
                      <span>Thinking level, when a chat picks none</span>
                      <select value={tset.effort || "auto"} onChange={(e) => saveSet({ effort: e.target.value })}>
                        {((tset.choices && tset.choices.efforts) || []).map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="tai-set__row tai-set__check">
                      <input type="checkbox" checked={tset.usePaid} onChange={(e) => saveSet({ usePaid: e.target.checked })} />
                      <span>Use the AI model{tset.lead ? ` (${tset.lead.name}, the default model)` : " — no key saved on the AI page"}; off, TradeAI answers from the desk’s data only</span>
                    </label>
                    <label className="tai-set__row">
                      <span>Model answers a day, at most</span>
                      <input type="number" min="0" max="2000" step="10" defaultValue={tset.paidDailyCap} onBlur={(e) => {
                          // a box left blank is not a limit of 0, and an unchanged one is not a change (28 Dec 2026)
                          if (e.target.value.trim() === "") e.target.value = String(tset.paidDailyCap);
                          else if (Number(e.target.value) !== tset.paidDailyCap) saveSet({ paidDailyCap: Number(e.target.value) });
                        }} />
                    </label>
                    <p className="tai-dim">
                      Model answers today: {tset.paidToday}.
                      {tset.today ? ` ${tset.today.questions} question${tset.today.questions === 1 ? "" : "s"}: ${tset.today.instant} instant, ${tset.today.reused} reused, ${tset.today.model} by the model (${tset.today.agentSteps} agent step${tset.today.agentSteps === 1 ? "" : "s"}) · ${tset.today.tokensIn.toLocaleString("en-IN")} in / ${tset.today.tokensOut.toLocaleString("en-IN")} out tokens.` : ""} The default model is picked on the AI page; a chat can pick another beside the question.
                    </p>
                    <p className="tai-dim">The agent has {tset.readers || 0} readers (the exit coach, the tape, the level map, the Lab, the shared research, the web…). Low thinking asks once; Medium lets it read once more; High up to three times.</p>
                    {tset.models && tset.models.length > 0 && (
                      <>
                        <h5>Models, in order (measured answer time)</h5>
                        <ol className="tai-set__fast">
                          {tset.models.map((f) => (
                            <li key={f.name}>
                              {f.name} <small>{f.fallback ? "fallback · " : "default · "}{f.avgSec !== null ? `${f.avgSec}s` : "not measured yet"}</small>
                            </li>
                          ))}
                        </ol>
                      </>
                    )}
                  </div>
                )}
              </span>
            )}
            {conv && (
              <button type="button" className="tai-icon" onClick={fresh0} disabled={busy} aria-label="New chat" data-tip="New chat">
                <IcNew />
              </button>
            )}
          </header>

          {trading ? (
            <ChatTrade
              onAnalyst={(question) => {
                setPanel(null);
                send(question, null, { as: "ask" });
              }}
            />
          ) : (
          <div
            className="tai-scroll"
            ref={scrollRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
            }}
          >
            {panel && panel !== "trade" ? (
              <SidePanel
                panel={panel}
                onClose={() => setPanel(null)}
                isOwner={isOwner}
                sym={focusSym}
                cards={cards}
                onReload={loadCards}
                onOpen={(id) => {
                  setPanel(null);
                  openChat(id);
                }}
                onUse={(t) => {
                  setPanel(null);
                  if (conv) fresh0();
                  setText(t);
                  setTimeout(() => inputRef.current && inputRef.current.focus(), 0);
                }}
                mine={prompts}
                onAsk={(t) => {
                  setPanel(null);
                  send(t);
                }}
              />
            ) : !conv ? (
              <div className={`tai-welcome ${temp ? "is-private" : ""}`}>
                <div className="tai-mark" aria-hidden="true">
                  <img src={LOGO_SRC} alt="" width="64" height="64" />
                </div>
                <h1>
                  {greeting()}, {firstName(user)}
                </h1>
                <p className="tai-welcome__sub">{temp ? "Private chat — not saved in your chats, deleted when you leave it." : isOwner ? "Ask anything, or tell the desk what to do — buy, sell, stop-loss, trail, alerts, Trading ON or OFF — in English, Hinglish or हिंदी. Every order is a card you confirm." : "Your trading desk's engines, read from Kite — the AI only where a judgement is needed."}</p>
                {voice && <VoiceBar state={voiceState} heard={heard} onStop={voiceOff} onSpeak={listenOnce} />}
                <Composer value={text} onChange={setText} onSend={(v) => send(v)} onStop={stop} busy={busy} big inputRef={inputRef} files={attached} onFiles={addFiles} onRemoveFile={removeFile} hint={hint} mode={mode} onMode={setMode} choices={isOwner && tset ? tset.choices : null} model={picked} onModel={setPicked} effort={effort} onEffort={setEffort} defaultName={tset && tset.lead ? tset.lead.name : ""} voice={voice} onVoice={speech() ? toggleVoice : null} prompts={prompts} quick={isOwner ? QUICK : null} pill={isOwner ? <TradePill status={tside.status} onAsk={(t) => send(t)} /> : null} lang={vlang} onLang={setVlang} ph={isOwner ? "Ask, or tell the desk what to do: “buy 10 SBIN”, “SBIN ka SL 795 laga do”, “ट्रेडिंग बंद करो”… (@ for a stock, or attach a file)" : ""} />
                <div className="tai-chips" role="group" aria-label="Prompts by topic">
                  {CHIPS.filter((c) => !c.owner || isOwner).map((c) => (
                    <button key={c.id} type="button" className={chip === c.id ? "is-on" : ""} aria-pressed={chip === c.id} aria-expanded={chip === c.id} onClick={() => setChip(chip === c.id ? null : c.id)}>
                      {c.label}
                    </button>
                  ))}
                </div>
                {chip && (
                  <ul className="tai-chipq" aria-label={`${(CHIPS.find((c) => c.id === chip) || {}).label} prompts`}>
                    {(CHIPS.find((c) => c.id === chip) || { prompts: () => [] }).prompts(focusSym).map((t) => (
                      <li key={t}>
                        <button
                          type="button"
                          onClick={() => {
                            setText(t);
                            setChip(null);
                            setTimeout(() => inputRef.current && inputRef.current.focus(), 0);
                          }}
                        >
                          {t}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {instantChips.length > 0 && (
                  <div className="tai-instant" aria-label="Instant answers">
                    <span>⚡ Instant</span>
                    {instantChips.map((t) => (
                      <button key={t} type="button" onClick={() => send(t)} disabled={busy}>
                        {t}
                      </button>
                    ))}
                  </div>
                )}
                <section className="tai-sugg" aria-label="Suggested questions">
                  <header>
                    <h2>{sugg && sugg.positions ? `Suggested now — from your ${sugg.positions} open position${sugg.positions === 1 ? "" : "s"} and the market` : "Suggested for you now"}</h2>
                    <button type="button" className="tai-icon" onClick={loadSugg} aria-label="Refresh the suggestions" data-tip="Refresh">
                      <IcRefresh />
                    </button>
                  </header>
                  {!sugg ? (
                    <ul className="tai-sugg__list is-loading" aria-hidden="true">
                      {[0, 1, 2, 3].map((i) => (
                        <li key={i} />
                      ))}
                    </ul>
                  ) : (
                    <ul className="tai-sugg__list">
                      {sugg.suggestions.map((s, i) => (
                        <li key={s.text} style={{ animationDelay: `${i * 50}ms` }}>
                          <button type="button" onClick={() => send(s.text)} className={`is-${s.kind}`}>
                            <span className="tai-sugg__i" aria-hidden="true">
                              {SUGGEST_ICON[s.kind] || "💬"}
                            </span>
                            <span className="tai-sugg__t">{s.text}</span>
                            <span className="tai-sugg__why">{s.why}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            ) : (
              <div className="tai-thread">
                {thread.map(({ src, m, ti }, n) =>
                  src === "ct" ? (
                    <DeskTurn key={`d-${m.id || n}`} m={m} last={n === lastDesk && n === thread.length - 1} now={tside.now} busy={busy} onAsk={(t) => send(t)} onDone={tside.reload} onRemember={(offer) => rememberOffer(offer, tside.reload)} />
                  ) : m.role === "user" ? (
                    <Question key={m.id || n} m={m} busy={busy} onEdit={(t) => send(t, ti)} />
                  ) : (
                    <Answer key={m.id || n} m={m} fresh={fresh === m.id} last={ti === lastAi && n === thread.length - 1} busy={busy} onAsk={(t) => send(t)} onRetry={() => retryFrom(ti)} onFill={isOwner ? fill : null} />
                  )
                )}
                {job && (!conv.id || job.conv === conv.id) && <Working job={job} />}
                {tside.busy && !job && <DeskWorking />}
                {dangling && (
                  <div className="tai-note">
                    <span>No answer is kept for this question{err ? "" : " (it was stopped, or the page was closed while it ran)"}.</span>
                    <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => send(lastItem.m.text, lastItem.ti)}>
                      <IcRetry /> Retry
                    </button>
                  </div>
                )}
                {err && <p className="tai-err">{err}</p>}
              </div>
            )}
          </div>
          )}

          {conv && !panel && (
            <div className="tai-foot">
              {!atBottom && (
                // inside the foot, so it always sits just above the composer however tall the composer grows
                <button type="button" className="tai-down" onClick={() => setAtBottom(true)} aria-label="Jump to the latest">
                  <IcDown />
                </button>
              )}
              {voice && <VoiceBar state={voiceState} heard={heard} onStop={voiceOff} onSpeak={listenOnce} />}
              <Composer value={text} onChange={setText} onSend={(v) => send(v)} onStop={stop} busy={busy} inputRef={inputRef} files={attached} onFiles={addFiles} onRemoveFile={removeFile} hint={hint} mode={mode} onMode={setMode} choices={isOwner && tset ? tset.choices : null} model={picked} onModel={setPicked} effort={effort} onEffort={setEffort} defaultName={tset && tset.lead ? tset.lead.name : ""} voice={voice} onVoice={speech() ? toggleVoice : null} prompts={prompts} quick={isOwner ? QUICK : null} pill={isOwner ? <TradePill status={tside.status} onAsk={(t) => send(t)} /> : null} lang={vlang} onLang={setVlang} ph={isOwner ? "Ask, or tell the desk what to do: “buy 10 SBIN”, “SBIN ka SL 795 laga do”, “ट्रेडिंग बंद करो”… (@ for a stock, or attach a file)" : ""} />
              <p className="tai-dim">{conv.temp ? "Private chat — not saved, deleted when you leave it. " : ""}{isOwner ? "TradeAI can be wrong — a second opinion, not advice. An order or a switch is only prepared as a card: nothing is sent or changed before your Confirm." : "TradeAI can be wrong and never places orders — a second opinion, not advice. You decide."}</p>
            </div>
          )}
          {!conv && err && <p className="tai-err tai-err--welcome">{err}</p>}
        </section>

        {/* On a phone and a tablet TradeAI is laid out as an app (6 Dec 2026): one bar at the foot, a thumb away, takes you to the
            chat, your ready prompts, the engines, the desk cards and your saved chats. Hidden on a desktop, where the sidebar is. */}
        <nav className={`tai-tabs ${isOwner ? "has-trade" : ""}`} aria-label="TradeAI sections">
          {[
            { id: "chat", label: "Chat", icon: <IcChat />, go: () => { setSide(false); setPanel(null); } },
            { id: "prompts", label: "Prompts", icon: <IcBolt />, go: () => { setSide(false); setPanel("library"); } },
            { id: "engines", label: "Engines", icon: <IcEngines />, go: () => { setSide(false); setPanel("engines"); } },
            { id: "cards", label: "Cards", icon: <IcCards />, go: () => { setSide(false); loadCards(); setPanel("cards"); } },
            isOwner && { id: "trade", label: "Trade", icon: <IcTrade size={20} />, go: () => { setSide(false); setPanel("trade"); } },
            { id: "chats", label: "Chats", icon: <IcList />, go: () => setSide((x) => !x) },
          ].filter(Boolean).map((t) => (
            <button key={t.id} type="button" className={tab === t.id ? "is-on" : ""} aria-current={tab === t.id ? "page" : undefined} onClick={t.go}>
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
      </div>
    </Shell>
  );
}
