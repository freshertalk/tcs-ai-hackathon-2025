// The order desk inside the TradeAI chat (11 Dec 2026, the owner: "centrally we can do everything what we are doing through
// different screens, like placing orders, stoploss, Trading ON or OFF etc.").
//
// A command typed in TradeAI ("100 sbin kharid lo", "trading band karo") is handed by the server to Chat Trade — the same
// engine, the same checks, the same one door (POST /api/admin/chattrade/message) and the same press on a card — and its turns
// are shown in the same thread as the analyst's answers. This file is the page's half of that: the linked Chat Trade chats,
// kept current, and how one of their turns is drawn in TradeAI's column.
//
// Nothing here sends an order: the cards do, on the owner's own press (ChatTrade.jsx, OrderCard / ControlCard).

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { LOGO_SRC } from "../DrishtiLogo";
import { snack } from "../ux/snack";
import { everyVisible } from "../visible";
import { ActionCard, DeskLinks, REASONS } from "../chattrade/ChatTrade";
import { PRESSES, cardOpen } from "./thread";

const BASE = "/api/admin/chattrade";

/**
 * The order desk's half of the open conversation.
 * @param conv     the open TradeAI conversation (its `trade.chats` names the linked Chat Trade chats), or null
 * @param enabled  only a superadmin has an order desk
 * @returns { msgs, now, status, busy, say(text, convId, temp), reload, clear }
 */
export function useTradeSide(conv, enabled) {
  const ids = useMemo(() => (enabled && conv && conv.trade && Array.isArray(conv.trade.chats) ? conv.trade.chats.slice(-5) : []), [enabled, conv]);
  const key = ids.join(",");
  const [chats, setChats] = useState({}); // id → the chat as the server gave it
  const [local, setLocal] = useState([]); // the owner's words while they are being sent (an exit may be pressed while a sentence is read)
  const [status, setStatus] = useState(null);
  const busy = local.length > 0;
  const skew = useRef(0);
  const [now, setNow] = useState(() => Date.now());
  const idsRef = useRef(ids);
  idsRef.current = ids;

  const loadStatus = useCallback(() => {
    if (!enabled) return;
    api(`${BASE}/status`)
      .then((d) => {
        if (d && Number.isFinite(d.now)) {
          skew.current = d.now - Date.now();
          setNow(d.now);
        }
        setStatus(d || null);
      })
      .catch(() => {});
  }, [enabled]);
  // 1 Jan 2027: reads of one chat can come back out of order. A late one never covers what is newer on the screen: a card just sent
  // showed as waiting again, and an answer just given went away until the next read
  const turn = useRef(0);
  const shown = useRef({});
  const show = useCallback((chat, n) => {
    if (!chat || n < (shown.current[chat.id] || 0)) return;
    shown.current[chat.id] = n;
    setChats((c) => ({ ...c, [chat.id]: chat }));
  }, []);
  const loadChats = useCallback(() => {
    for (const id of idsRef.current) {
      const n = (turn.current += 1);
      api(`${BASE}/chats/${id}`)
        .then((d) => d && show(d.chat, n))
        .catch(() => {}); // a chat cleared with the old records is simply not shown
    }
  }, [show]);
  const reload = useCallback(() => {
    loadStatus();
    loadChats();
  }, [loadStatus, loadChats]);

  // the status once and on every change the server publishes (a fill, the kill switch, the Trading switch)
  useEffect(() => {
    if (!enabled) return undefined;
    reload();
    const stop = everyVisible(reload, 30000, { topics: ["chattrade", "trading"] });
    return () => {
      if (stop) stop();
    };
  }, [enabled, reload]);
  // another conversation: its own chats
  useEffect(() => {
    setChats((c) => Object.fromEntries(Object.entries(c).filter(([id]) => idsRef.current.includes(id))));
    loadChats();
  }, [key, loadChats]);

  const msgs = useMemo(() => {
    const out = [];
    for (const id of ids) for (const m of (chats[id] && chats[id].messages) || []) out.push(m);
    out.sort((a, b) => String(a.at).localeCompare(String(b.at)));
    out.push(...local);
    return out;
  }, [ids, chats, local]);

  // a waiting card counts down on the engine's clock
  const waiting = msgs.some((m) => (m.cards || []).some((c) => c.status === "waiting"));
  useEffect(() => {
    if (!waiting) return undefined;
    const t = setInterval(() => setNow(Date.now() + skew.current), 1000);
    return () => clearInterval(t);
  }, [waiting]);

  /** The owner's words (or a pressed button: `action`) to the order desk's own door. → the server's answer ({ chat, reply, conv, title, trade }) */
  const say = useCallback(async (text, convId, temp, action = "") => {
    const id = `local${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    setLocal((l) => [...l, { id, role: "owner", text, at: new Date(Date.now() + skew.current).toISOString(), local: true }]);
    try {
      const d = await api(`${BASE}/message`, { method: "POST", body: { conv: convId || "", ...(action ? { action } : { text }), ...(temp ? { temp: true } : {}) } });
      if (d) show(d.chat, (turn.current += 1));
      setNow(Date.now() + skew.current);
      return d;
    } finally {
      setLocal((l) => l.filter((x) => x.id !== id));
    }
  }, [show]);
  const clear = useCallback(() => {
    setChats({});
    setLocal([]);
  }, []);

  return { msgs, now, status, busy, say, reload, clear };
}

/** The Trading switch and the mode, beside the composer: where a confirmed card would go. A press only writes words in the box. */
export function TradePill({ status, onAsk }) {
  if (!status) return null;
  const on = Boolean(status.trading && status.trading.enabled);
  const locked = Boolean(status.locked);
  return (
    <button
      type="button"
      className={`tai-tpill ${on ? "is-live" : "is-sim"}`}
      onClick={() => onAsk(on ? "Turn trading off" : "Turn trading on")}
      aria-label={`Trading is ${on ? "ON: a confirmed order card goes to Zerodha" : "OFF: order cards are simulated"}. Press to ask for it to be turned ${on ? "off" : "on"}.`}
      data-tip={on ? "Trading is ON: an order card you confirm goes to Zerodha. Press to ask for it to be turned OFF (a card, nothing changes before your Confirm)." : "Trading is OFF: order cards fill on a paper book and are labelled SIMULATED. Press to ask for it to be turned ON (a card, nothing changes before your Confirm)."}
    >
      <i aria-hidden="true" />
      <b>{on ? "LIVE" : "SIMULATED"}</b>
      <span>Trading {on ? "ON" : "OFF"}</span>
      {locked ? <span className="tai-tpill__lock">locked</span> : null}
    </button>
  );
}

/** A line the server wrote with nothing in it to press. */
const isNote = (m) => m.role === "server" && Boolean(m.text) && !m.error && !m.link && !m.eod && !(m.cards || []).length && !(m.links || []).length && !m.question && !m.decline && !m.offer;
const atTime = (iso) => {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "";
};

/** One turn of the order desk, drawn in TradeAI's column. */
export function DeskTurn({ m, last, now, busy, onAsk, onDone, onRemember, onPress = null, follows = false }) {
  if (m.role === "owner") {
    return (
      <article className={`tai-msg tai-msg--me ${m.local ? "is-sending" : ""}`}>
        <div className="tai-q">{m.text}</div>
        <span className="tai-desk-tag">to the order desk</span>
      </article>
    );
  }
  const server = m.role === "server";
  const anyOpen = (m.cards || []).some((c) => cardOpen(c, now));
  // what follows a card (sent, filled, its stop placed) is one line each, with its time, not a new turn with a face and a name
  if (follows && isNote(m)) {
    return (
      <article className="tai-msg tai-msg--ai tai-msg--desk is-server is-note">
        <time className="tai-note-at" dateTime={m.at}>
          {atTime(m.at)}
        </time>
        <p className="tai-desk-text">{m.text}</p>
      </article>
    );
  }
  return (
    <article className={`tai-msg tai-msg--ai tai-msg--desk ${server ? "is-server" : ""}`}>
      <img className="tai-avatar" src={LOGO_SRC} alt="" width="30" height="30" />
      <div className="tai-ans">
        <div className={`ct ct--in ${anyOpen ? "has-open" : ""}`}>
          <p className="tai-desk-head">
            <b>Order desk</b>
            {/* a card wears its own SIMULATED label: the head says it only for a turn of words */}
            {m.simulated && !(m.cards || []).length && !(m.links || []).length ? <span className="ct-mode is-sim">SIMULATED</span> : null}
            {server && m.eod ? <span className="ct-dim">end of day</span> : null}
          </p>
          {m.text ? <p className={`tai-desk-text ${m.error ? "is-bad" : ""}`}>{m.text}</p> : null}
          {m.decline && m.decline.text && m.decline.text !== m.text ? <p className="tai-desk-text">{m.decline.text}</p> : null}
          {m.decline ? <p className="ct-decline">Not done here: {REASONS[m.decline.reason] || m.decline.reason}. Nothing was prepared.</p> : null}
          {server && m.link ? (
            // the model did not answer: what needs no model is still a press away
            <div className="ct-q__opts">
              {m.error && onPress
                ? PRESSES.map((p) => (
                    <button key={p.action} type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => onPress(p)}>
                      {p.long}…
                    </button>
                  ))
                : null}
              <a className="adm-btn adm-btn--sm" href={m.link}>
                Open the manual order panel
              </a>
            </div>
          ) : null}
          {(m.cards || []).map((c) => (
            <ActionCard key={c.id} card={c} now={now} onDone={onDone} />
          ))}
          <DeskLinks links={m.links} />
          {m.question ? (
            <div className="ct-q">
              {m.question.text && m.question.text !== m.text ? <p className="tai-desk-text">{m.question.text}</p> : null}
              {last && m.question.options && m.question.options.length ? (
                <div className="ct-q__opts" role="group" aria-label="Answers">
                  {m.question.options.map((o) => (
                    <button key={o} type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={busy} onClick={() => onAsk(o)}>
                      {o}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          {m.offer && m.offer.phrase ? (
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm ct-offer" onClick={() => onRemember(m.offer)}>
              Remember “{m.offer.phrase}” = {m.offer.kind === "size" ? `${m.offer.shares} shares` : m.offer.symbol}?
            </button>
          ) : null}
          {m.ms ? (
            <small className="ct-dim">
              {(m.ms / 1000).toFixed(1)} s{m.model ? ` · ${m.model}` : ""} · nothing is sent before your Confirm
            </small>
          ) : null}
        </div>
      </div>
    </article>
  );
}

/** "Remember this?" pressed under a turn: the owner's own phrase, saved by Chat Trade. */
export async function rememberOffer(offer, after) {
  try {
    await api(`${BASE}/remember`, { method: "POST", body: offer });
    snack(`Saved: “${offer.phrase}” = ${offer.kind === "size" ? `${offer.shares} shares` : offer.symbol}.`, { tone: "ok" });
    if (after) after();
  } catch (e) {
    snack((e && e.message) || "It could not be saved.", { tone: "error", title: "Not saved" });
  }
}

/** The order desk reading an instruction (the model is asked; a card or a question follows). */
export function DeskWorking() {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    const t0 = Date.now();
    const id = setInterval(() => setSec(Math.round((Date.now() - t0) / 1000)), 500);
    return () => clearInterval(id);
  }, []);
  return (
    <article className="tai-msg tai-msg--ai is-working" aria-live="polite">
      <img className="tai-avatar is-spin" src={LOGO_SRC} alt="" width="30" height="30" />
      <div className="tai-ans">
        <p className="tai-shimmer">
          The order desk is reading your instruction
          <span className="tai-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        </p>
        <small className="tai-dim">{sec}s · it prepares a card and checks it against Zerodha; nothing is sent before your Confirm</small>
      </div>
    </article>
  );
}
