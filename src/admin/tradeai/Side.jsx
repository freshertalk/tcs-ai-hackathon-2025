// TradeAI's sidebar: your chats, then quiet groups that stay folded until you open one. Every line of them is words sent to the chat
// (side-items.js), so the sidebar can do nothing that typing cannot.

import React, { useEffect, useRef, useState } from "react";
import { LOGO_SRC } from "../DrishtiLogo";
import { api } from "../api";
import { useAiStatus } from "../aiStatus";
import { usePrefs } from "../prefs";
import { snack } from "../ux/snack";
import { useOutside } from "./Composer";
import { inr2 } from "./Answer";
import { canSpeak } from "./speak";
import { KEYS, TIMED, sideGroups } from "./side-items";
import { TRADE_PROMPTS } from "./thread";
import { IcArrow, IcBolt, IcBook, IcBox, IcChart, IcChev, IcClock, IcEdit, IcEngines, IcExport, IcFilter, IcGrid, IcHelp, IcMore, IcNew, IcPin, IcPulse, IcRefresh, IcSearch, IcSide, IcSliders, IcStar, IcTrash, IcX } from "./icons";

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
  { id: "trader", name: "Your own record", what: "Your Journal in every answer: win rate, average win against loss, best and worst hours, days and stocks, what follows a loss, mistakes, learnings.", ask: () => "My trade behaviour: what should I improve?", owner: true },
  { id: "brief", name: "Briefing", what: "The session, the market, your day against the goal, each open position with the exit coach's word, your watchlists' movers and the day's lists — in one screen, no AI model.", ask: () => "Brief me — the market, my positions and my watchlist now" },
  { id: "scan", name: "Watchlist scan", what: "Every stock of every watchlist you keep with its live price; the engines' lean for today and the next session on the ones moving most.", ask: () => "Scan my watchlist" },
  { id: "compare", name: "Side by side", what: "Two or three stocks, each from its own desk verdict: the engines that lean, today, the next session, the next 15 minutes, the nearest measured levels.", ask: (s) => `Compare ${s} and NIFTYBEES` },
  { id: "size", name: "Position size", what: "Quantity = risk ÷ (entry − stop): from the call card's set-up or your own figures, your available margin and what is left of the daily stop.", ask: (s) => `Position size for ${s}` },
  { id: "session", name: "NSE calendar", what: "Today's status, the next trading day and its times, the coming holidays — from NSE's own list.", ask: () => "When is the next trading day?" },
];
// the Prompt library's topics and their prompts
const CHIPS = [
  { id: "trade", label: "Trade", owner: true, prompts: (s) => TRADE_PROMPTS(s) },
  { id: "forecast", label: "Forecast", prompts: (s) => [`Desk verdict for ${s}`, `Where will ${s} be in the next 15 minutes?`, `Forecast for ${s} next session and this week`, `Opening price forecast for ${s}`, "How will the market open tomorrow?"] },
  { id: "levels", label: "Levels", prompts: (s) => [`Key levels for ${s}`, `Target and stop loss for ${s}`, `Position size for ${s}`, `Intraday plan for ${s}`, `Which levels held best on ${s}?`, "Support and resistance of NIFTY 50"] },
  { id: "positions", label: "Positions", owner: true, prompts: () => ["Show my positions", "When should I exit my positions?", "How am I doing against my daily target?", "Review my trades today — what did I do well and badly?", "How did my trading go this month, and what should I fix?"] },
  { id: "research", label: "Research", prompts: (s) => [`Deep research on ${s}`, "Scan my watchlist", "Stocks of the Day", "Ten at 8 AM list", `Compare ${s} with its sector today`, `Latest news on ${s}`] },
  { id: "market", label: "Market", prompts: () => ["How is the market today?", "Which sectors are leading today, and which are weak?", "Show the option chain of NIFTY", "What is GIFT Nifty saying?", "When is the next trading day?"] },
  { id: "learn", label: "Learn", prompts: () => ["What is open interest and how do I read it?", "Explain VWAP in simple words", "How should I size an intraday position?", "What is the F&O ban list?", "How does the closing auction work?"] },
];

export function VoiceBar({ state, heard = "", onStop, onSpeak = null }) {
  // the answer is shown; it is read aloud only when Spoken replies are on (Preferences)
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
export function SidePanel({ commands = [], panel, onClose, isOwner, sym, cards, onReload, onOpen, onUse, mine = null, onAsk = null }) {
  const [stock, setStock] = useState("");
  const title = { engines: "Engines", cards: "Desk cards", library: "Prompt library", commands: "Command list" }[panel];
  const sub = {
    engines: "What TradeAI reads before it answers — the same engines the rest of DrishtiAI shows, on Zerodha's prices. Data questions are answered from them at once; the AI is asked only for a judgement.",
    cards: "The latest desk card of each stock from your chats: the engines' calls by horizon, the next 15 minutes and the measured levels.",
    library: "Your own prompts first — what you ask most, your positions, your watchlists: one press asks. Then ready questions by topic: pick one to put it in the box and change the stock before you send.",
    commands: "Everything TradeAI can do. Press one to put its words in the box; what changes something shows a card first.",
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
      {panel === "commands" && (
        <div className="tai-lib">
          {[...new Set(commands.map((a) => a.group))].map((g) => (
            <section key={g}>
              <h3>{g}</h3>
              <ul>
                {commands.filter((a) => a.group === g).map((a) => (
                  <li key={a.id}>
                    <button type="button" onClick={() => onUse(a.say[0])}>
                      {a.title} <small>{a.say[0]}</small>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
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

function ChatItem({ c, open, onOpen, onRename, onPin, onArchive, onExport, onDelete }) {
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
            onClick={() => {
              setMenu(false);
              onArchive(!c.archived);
            }}
          >
            <IcBox /> {c.archived ? "Move back" : "Archive"}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenu(false);
              onExport();
            }}
          >
            <IcExport /> Export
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
/* ------------------------------------------------------------------------------------ the groups */
const ICON = { quick: <IcBolt />, market: <IcChart />, modules: <IcGrid />, saved: <IcStar />, timed: <IcClock />, reports: <IcBook />, status: <IcPulse />, prefs: <IcSliders />, help: <IcHelp /> };

/** One folded group: what is in it is drawn, and read, only while it is open. */
function Group({ id, name, icon, children }) {
  const [open, setOpen] = useState(false);
  return (
    <section className={`tai-grp ${open ? "is-open" : ""}`}>
      <button type="button" className="tai-grp__h" aria-expanded={open} aria-controls={`tai-grp-${id}`} onClick={() => setOpen((o) => !o)}>
        {icon}
        <span>{name}</span>
        <IcChev />
      </button>
      <div id={`tai-grp-${id}`} className="tai-grp__b" hidden={!open}>
        {open && children}
      </div>
    </section>
  );
}

/** The saved questions: one press asks, the cross forgets one. */
function Saved({ mine, onChange, onAsk, lastAsked }) {
  const list = mine ? mine.prompts : [];
  return (
    <>
      {list.map((p) => (
        <div key={p.id} className="tai-row">
          <button type="button" className="tai-line" onClick={() => onAsk(p.text)}>
            {p.text}
          </button>
          <button type="button" className="tai-icon" onClick={() => onChange({ remove: p.id })} aria-label={`Forget: ${p.text}`}>
            <IcX />
          </button>
        </div>
      ))}
      {lastAsked && !list.some((p) => p.text.toLowerCase() === lastAsked.toLowerCase()) ? (
        <button type="button" className="tai-line is-add" onClick={() => onChange({ prompt: lastAsked })}>
          Save “{lastAsked.length > 40 ? `${lastAsked.slice(0, 40)}…` : lastAsked}”
        </button>
      ) : null}
      {!list.length && !lastAsked ? <p className="tai-dim">Ask something, then save it here.</p> : null}
    </>
  );
}

/** Questions that ask themselves on every trading day, answered from DrishtiAI's own data. */
function Timed({ mine, onChange }) {
  const [time, setTime] = useState("");
  const [q, setQ] = useState("");
  const list = mine ? mine.scheduled : [];
  const has = (t) => list.some((s) => s.time === t.time && s.ask.toLowerCase() === t.ask.toLowerCase());
  return (
    <>
      {list.map((s) => (
        <div key={s.id} className="tai-row">
          <label className="tai-line">
            <input type="checkbox" checked={s.on} onChange={(e) => onChange({ id: s.id, on: e.target.checked })} />
            <span>
              <b>{s.time}</b> {s.ask}
            </span>
          </label>
          <button type="button" className="tai-icon" onClick={() => onChange({ remove: s.id })} aria-label={`Remove: ${s.time} ${s.ask}`}>
            <IcX />
          </button>
        </div>
      ))}
      {TIMED.filter((t) => !has(t)).map((t) => (
        <button key={t.time} type="button" className="tai-line is-add" onClick={() => onChange({ schedule: { time: t.time, ask: t.ask } })}>
          Add: {t.label}
        </button>
      ))}
      <form
        className="tai-timed"
        onSubmit={(e) => {
          e.preventDefault();
          onChange({ schedule: { time, ask: q } }).then((ok) => ok && setQ(""));
        }}
      >
        <input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Time of the scheduled question" required />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Question" aria-label="The scheduled question" maxLength={300} required />
        <button type="submit" className="adm-btn adm-btn--sm">
          Add
        </button>
      </form>
    </>
  );
}

/** What is on, connected and spent, as it stands now; a press asks about it, and a switch is changed on its card. */
function Status({ owner, trading, kite, onAsk }) {
  const ai = useAiStatus();
  const [use, setUse] = useState(null);
  useEffect(() => {
    let on = true;
    api("/api/admin/ai/need")
      .then((d) => on && setUse(d && d.today ? d : null))
      .catch(() => {});
    return () => {
      on = false;
    };
  }, []);
  const live = Boolean(trading && trading.trading && trading.trading.enabled);
  const aiOn = Boolean(ai && ai.master && ai.master.on);
  const rows = [
    owner && trading && ["Trading", live ? "ON" : "OFF", live ? "on" : "off", live ? "Turn trading off" : "Turn trading on"],
    ai && ai.master && ["AI", aiOn ? "ON" : "OFF", aiOn ? "on" : "off", aiOn ? "Turn AI off" : "Turn AI on"],
    use && ["AI used today", `${use.today.calls} · $${Number((use.limit && use.limit.used) || use.today.usd || 0).toFixed(2)}`, "", "How much AI have I used today?"],
    kite && ["Broker", kite.connected ? "Connected" : kite.demo ? "Demo prices" : "Not connected", kite.connected ? "on" : "bad", "Is Zerodha connected?"],
    kite && ["Live prices", !kite.connected ? "Stopped" : kite.open ? "Running" : "Market closed", !kite.connected ? "bad" : kite.open ? "on" : "off", "Is the live feed working?"],
  ].filter(Boolean);
  return rows.map(([k, v, tone, say]) => (
    <button key={k} type="button" className="tai-line is-state" onClick={() => onAsk(say)}>
      <span>{k}</span>
      <b className={tone ? `is-${tone}` : undefined}>{v}</b>
    </button>
  ));
}

const LANGS = [
  ["auto", "As I write"],
  ["en", "English"],
  ["hi", "हिन्दी"],
  ["hinglish", "Hinglish"],
];
function Preferences({ owner, vlang, onVlang, onAsk }) {
  const { prefs, save } = usePrefs();
  const chat = { language: "auto", voice: false, quantity: 0, risk: 0.5, ...prefs.chat };
  const number = (label, was, unit, say) => (
    <form
      className="tai-pref"
      onSubmit={(e) => {
        e.preventDefault();
        const v = Number(new FormData(e.currentTarget).get("v"));
        if (Number.isFinite(v) && v !== was) onAsk(say(v)); // its card shows the old and the new value first
      }}
    >
      <label>
        <span>{label}</span>
        <span>
          <input key={was} name="v" type="number" min="0" step="any" inputMode="decimal" defaultValue={was || ""} aria-label={label} />
          {unit}
        </span>
      </label>
      <button type="submit" className="adm-btn adm-btn--sm">
        Set
      </button>
    </form>
  );
  const choose = (label, value, options, onPick) => (
    <label className="tai-pref">
      <span>{label}</span>
      <select value={value} onChange={(e) => onPick(e.target.value)}>
        {options.map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <>
      {choose("Replies in", chat.language, LANGS, (language) => save({ chat: { language } }))}
      {choose("Microphone", vlang, [["en-IN", "English, Hinglish"], ["hi-IN", "हिन्दी"]], onVlang)}
      {canSpeak() ? choose("Spoken replies", chat.voice ? "on" : "off", [["off", "Off"], ["on", "On"]], (v) => save({ chat: { voice: v === "on" } })) : null}
      {choose("Theme", prefs.theme, [["dark", "Dark"], ["light", "Light"]], (theme) => save({ theme }))}
      {owner ? choose("Phone messages", "", [["", "Change…"], ["on", "Turn on"], ["off", "Turn off"]], (v) => v && onAsk(`Turn ${v} phone messages`)) : null}
      {owner ? number("Usual quantity", chat.quantity, "", (v) => `My usual quantity is ${v}`) : null}
      {owner ? number("Risk per trade", chat.risk, "%", (v) => `Set my risk per trade to ${v}%`) : null}
    </>
  );
}

// the chats' filter and how many recent chats show before "View all"
const FILTERS = [
  { id: "all", label: "All chats" },
  { id: "pinned", label: "Pinned" },
  { id: "archived", label: "Archived" },
];
const RECENT = 8;
const istDay = (d) => Math.floor((d.getTime() + 5.5 * 3600000) / 86400000); // the exchange's day, whatever the device's clock is set to
const dayName = (iso) => {
  const n = istDay(new Date()) - istDay(new Date(iso));
  return n <= 0 ? "Today" : n === 1 ? "Yesterday" : "Earlier";
};

/** The chats shown: the filter, then the most recent of them until "View all", under Pinned, Today, Yesterday and Earlier. */
function useShown(convs, filter, all) {
  const kept = (convs || []).filter((c) => (filter === "archived" ? c.archived : !c.archived && (filter !== "pinned" || c.pinned)));
  const shown = all ? kept : kept.slice(0, RECENT);
  const groups = [];
  for (const c of shown) {
    const name = c.pinned ? "Pinned" : dayName(c.updatedAt);
    const g = groups.find((x) => x.name === name);
    if (g) g.items.push(c);
    else groups.push({ name, items: [c] });
  }
  return { groups, total: kept.length, more: kept.length - shown.length };
}

export default function Sidebar({ owner, sym, convs, q, onSearch, openId, busy, panel, onPanel, onNew, onHide, onOpen, onRename, onPin, onArchive, onExport, onDelete, onAsk, mine, onMine, lastAsked, trading, kite, vlang, onVlang }) {
  const [filter, setFilter] = useState("all");
  const [filterOpen, setFilterOpen] = useState(false);
  const filterRef = useOutside(filterOpen, setFilterOpen);
  const [all, setAll] = useState(false);
  const shown = useShown(convs, filter, all || Boolean(q));
  const place = (id, label, icon, tip) => (
    <button type="button" className={`tai-nav__i ${panel === id ? "is-on" : ""}`} onClick={() => onPanel(panel === id ? null : id)} aria-pressed={panel === id} data-tip={tip}>
      {icon}
      <span>{label}</span>
    </button>
  );
  const keep = (b) =>
    api("/api/admin/tradeai/mine", { method: "PUT", body: b }).then(
      (d) => {
        onMine(d);
        return true;
      },
      (e) => {
        snack(e.message, { tone: "error", title: "Not saved" });
        return false;
      }
    );
  const body = (g) => {
    if (g.items)
      return g.items.map((i) => (
        <button key={i.label} type="button" className={`tai-line ${i.tone ? `is-${i.tone}` : ""}`} onClick={() => onAsk(i.say)}>
          {i.label}
        </button>
      ));
    if (g.id === "saved") return <Saved mine={mine} onChange={keep} onAsk={onAsk} lastAsked={lastAsked} />;
    if (g.id === "timed") return <Timed mine={mine} onChange={keep} />;
    if (g.id === "status") return <Status owner={owner} trading={trading} kite={kite} onAsk={onAsk} />;
    if (g.id === "prefs") return <Preferences owner={owner} vlang={vlang} onVlang={onVlang} onAsk={onAsk} />;
    return (
      <>
        <button type="button" className="tai-line" onClick={() => onAsk("What can you do?")}>
          What I can ask
        </button>
        <button type="button" className="tai-line" onClick={() => onPanel("commands")}>
          Command list
        </button>
        <dl className="tai-keys" aria-label="Keyboard shortcuts">
          {KEYS.map(([k, v]) => (
            <div key={k}>
              <dt>{v}</dt>
              <dd>
                <kbd>{k}</kbd>
              </dd>
            </div>
          ))}
        </dl>
      </>
    );
  };
  return (
    <aside className="tai-side" aria-label="Your chats">
      <div className="tai-side__top">
        <span className="tai-brand">
          <img src={LOGO_SRC} alt="" width="24" height="24" />
          <b>TradeAI</b>
        </span>
        <button type="button" className="tai-icon" onClick={onHide} aria-label="Hide the chats" data-tip="Close the sidebar">
          <IcSide />
        </button>
      </div>
      <nav className="tai-nav" aria-label="TradeAI">
        <button type="button" className="tai-nav__i tai-nav__new" onClick={onNew} disabled={busy} data-tip="New chat (Ctrl Shift O)">
          <IcNew />
          <span>New chat</span>
        </button>
        <label className="tai-nav__i tai-nav__search">
          <IcSearch />
          <input value={q} onChange={(e) => onSearch(e.target.value)} placeholder="Search chats" aria-label="Search chats" />
        </label>
        <div className="tai-side__scroll">
          <div className="tai-side__head">
            <h4>{filter === "all" ? "Chats" : FILTERS.find((f) => f.id === filter).label}</h4>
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
          {convs === null && (
            <ul className="tai-skel" aria-hidden="true">
              {[0, 1, 2].map((i) => (
                <li key={i} />
              ))}
            </ul>
          )}
          {convs && !shown.total && <p className="tai-dim">{q ? "No chat matches." : filter !== "all" ? "No chat here." : "Your chats appear here."}</p>}
          {shown.groups.map((g) => (
            <div key={g.name} className="tai-group">
              <h5>{g.name}</h5>
              <ul>
                {g.items.map((c) => (
                  <ChatItem key={c.id} c={c} open={openId === c.id} onOpen={() => onOpen(c.id)} onRename={(t) => onRename(c.id, t)} onPin={(p) => onPin(c.id, p)} onArchive={(a) => onArchive(c.id, a)} onExport={() => onExport(c)} onDelete={() => onDelete(c)} />
                ))}
              </ul>
            </div>
          ))}
          {shown.more > 0 ? (
            <button type="button" className="tai-viewall" onClick={() => setAll(true)}>
              View all <small>({shown.total})</small>
            </button>
          ) : all && shown.total > RECENT ? (
            <button type="button" className="tai-viewall" onClick={() => setAll(false)}>
              Show fewer
            </button>
          ) : null}
          <div className="tai-groups">
            {sideGroups({ owner, sym }).map((g) => (
              <Group key={g.id} id={g.id} name={g.name} icon={ICON[g.id]}>
                {body(g)}
              </Group>
            ))}
            <details className="tai-grp">
              <summary className="tai-grp__h">
                <IcEngines />
                <span>Library</span>
                <IcChev />
              </summary>
              <div className="tai-grp__b">
                {place("engines", "Engines", null)}
                {place("cards", "Desk cards", null)}
                {place("library", "Prompt library", null)}
                {owner && place("trade", "Chat Trade", null, "Type an NSE intraday order; it is sent only after your press on its card")}
              </div>
            </details>
          </div>
        </div>
      </nav>
    </aside>
  );
}
