// Trading for the whole Stock Report: the switch's state, the order ticket (one, shared by
// every Buy / Sell button), and order updates from Zerodha as they arrive.
//
// Who gets it: the owner (the site's own Zerodha connection), and a person the owner has let use
// their OWN Zerodha account here (server/accounts.js) — for them every figure, the switch and every
// order are their account's, chosen by the server from who is signed in. For anyone else the context
// is null and no Buy / Sell button is drawn. `owner` says which of the two it is: the journal, the AI
// coach and the streamed live book are the owner's only.

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import ExitDialog from "./ExitDialog";
import OrderTicket from "./OrderTicket";
import SoftToast from "../../SoftToast";
import { GOAL_KEY, noticeKey, orderKey, snack } from "../../ux/snack";
import { chime, useDailyGoal } from "./DailyGoal";
import { lostAnswer, newRef, stopTicket } from "./tradeMath";
import { inr } from "../analyzer/format";
import { bookStore, pulseOf } from "./liveBook";
import { bareOf, cover, due, givenBack, newlyCovered, progress, uncover } from "./stopsDue";
import { everyVisible } from "../../visible";
import "./trade.css";
import { openStream } from "../../transport";
import { isExchangeToday } from "../../clock/exchangeClock";

export const TradeContext = createContext(null);

/** null when this user cannot trade (not the superadmin), else the trading controls. */
export const useTrade = () => useContext(TradeContext);

export function TradeProvider({ children }) {
  const { user } = useAuth();
  const owner = Boolean(user && user.role === "superadmin");
  const allowed = owner || Boolean(user && user.trader);
  const [status, setStatus] = useState(null);
  const [ticket, setTicket] = useState(null); // the prefill of the open ticket, or null
  const [leaving, setLeaving] = useState(null); // { pos, last } — the position the exit box is open for
  const [version, setVersion] = useState(0); // goes up whenever the account may have changed
  const [toast, setToast] = useState(null);
  const [pulse, setPulse] = useState(null); // { pnl, open, at } — the day's positions, for the top bar
  // entries whose stop-loss is not at the exchange: once one fills, its stop is OFFERED here and goes on one press, never by
  // itself. 30 Dec 2026: also for an entry with no stop named (the server says a price), and for one this page did not send
  // itself (another tab, WhatsApp, before a reload): the server tells every page of the fill.
  const [follows, setFollows] = useState([]);
  const drop = useCallback((id) => setFollows((l) => l.map((f) => (f.orderId === id ? { ...f, gone: true } : f))), []);
  const taken = useRef(new Map()); // closing order → the shares of it already counted (stopsDue.js)
  const keep = useCallback((f) => setFollows((l) => [...l.filter((x) => x.orderId !== f.orderId), { ...l.find((x) => x.orderId === f.orderId), ...f }].slice(-10)), []);
  // 28 Dec 2026: a market order can fill before Zerodha's answer to it reaches this page. The last word on each order is kept, so
  // a fill that came first is not waited for a second time.
  const seen = useRef(new Map());
  const toastTimer = useRef(null);

  const say = useCallback((text, kind = "info") => {
    setToast({ text, kind, at: Date.now() });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 6000);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const refresh = useCallback(() => {
    if (!allowed) return Promise.resolve(null);
    return api("/api/admin/trading/status")
      .then((s) => {
        setStatus(s);
        return s;
      })
      .catch(() => null);
  }, [allowed]);

  useEffect(() => {
    if (!allowed) return undefined;
    refresh();
    return everyVisible(refresh, 20000, { topics: ["trading", "market"] });
  }, [allowed, refresh]);

  // The live book (liveBook.js): the positions at streamed prices, pushed by the server over the order
  // stream below on every price or position change. Read here once when the page opens and whenever
  // an order changes, and again only if the stream has gone quiet for a while.
  const connectedNow = Boolean(status && status.connected);
  const bookAt = useRef(0);
  const takeBook = useCallback((b) => {
    if (!b) return;
    bookAt.current = Date.now();
    bookStore.set(b);
    // the context's own copy (trade.pulse) is only the fallback for a screen without the book: it
    // changes when the open count does, so the whole page is not redrawn on every price
    setPulse((p) => {
      const n = pulseOf(b);
      if (!n) return null;
      return p && p.open === n.open ? p : n;
    });
  }, []);
  useEffect(() => {
    if (!allowed || !connectedNow) {
      setPulse(null);
      bookStore.set(null);
      return undefined;
    }
    let alive = true;
    const read = (force) => {
      if (!force && Date.now() - bookAt.current < 20000) return; // the stream is bringing it
      api("/api/admin/trading/live")
        .then((b) => alive && takeBook(b))
        .catch(() => {
          // neither the stream nor a read for 20 seconds: the P&L stands still, so it no longer says "live" (31 Dec 2026)
          const b = bookStore.get();
          if (alive && b && b.live && bookAt.current && Date.now() - bookAt.current >= 20000) bookStore.set({ ...b, live: false, streaming: false, quietSince: bookAt.current });
        });
    };
    read(true);
    const stop = everyVisible(() => read(false), 15000, { topics: ["trading", "market"] });
    return () => {
      alive = false;
      stop();
    };
  }, [allowed, connectedNow, version, takeBook]);

  // the daily goal (target, stop, profit protection): pushed by the server as it is worked out (every
  // 5 s in market hours), with a slow read as the fallback; a new reminder is one popup with the daily goal's own (one key)
  const { goal, reload: reloadGoal, push: pushGoal } = useDailyGoal(allowed && connectedNow, (e) => snack(e.text || e.title, { title: e.title, key: GOAL_KEY, tone: e.level === "danger" ? "error" : e.level === "success" ? "ok" : "warn" }));

  // order updates, straight from Zerodha's stream
  useEffect(() => {
    if (!allowed || typeof EventSource === "undefined") return undefined;
    // 6 Dec 2026: one trading stream for every tab through the shared worker when there is one (src/admin/transport.js); the
    // latest hello, status, book and goal are handed at once to a tab that opens later
    const es = openStream("/api/admin/trading/stream", { types: ["book", "goal", "status", "notice", "hello", "order", "resync"], sticky: ["hello", "status", "book", "goal"] });
    if (!es) return undefined;
    // the server could not say what this tab missed while it slept (a restart, too long away): read everything again
    es.addEventListener("resync", () => setVersion((v) => v + 1));
    // the live book and the goal's standing ride on the same connection as the order updates
    es.addEventListener("book", (e) => {
      try {
        takeBook(JSON.parse(e.data));
      } catch (_) {
        /* the next push replaces it */
      }
    });
    es.addEventListener("goal", (e) => {
      try {
        pushGoal(JSON.parse(e.data));
      } catch (_) {
        /* the next push replaces it */
      }
    });
    // the switch, the Zerodha session or the guard changed (here, in another tab, on WhatsApp): at once
    es.addEventListener("status", (e) => {
      try {
        const d = JSON.parse(e.data);
        if (d && d.status) setStatus(d.status);
      } catch (_) {
        /* the next status read catches up */
      }
    });
    // a note for every page: the exit coach stepping up on an open position (TIGHTEN, BOOK PART, EXIT NOW)
    es.addEventListener("notice", (e) => {
      try {
        const n = (JSON.parse(e.data) || {}).notice;
        if (!n) return;
        // 9 Dec 2026: a tab that slept overnight is sent what it missed; an earlier day's notes are not shown (today's only)
        if (n.at && !isExchangeToday(n.at)) return;
        // an entry filled and its stop is not at the exchange: the strip below says it, with the press that sends the stop. One told
        // again to a tab that slept is an ordinary note: that position may be closed by now.
        if (n.entry && Date.now() - Date.parse(n.at) < 120000) {
          const { orderId, stop, from, named, of, auto, ...entry } = n.entry;
          // the server is placing the stop itself (auto), or says why it could not (a warning): the strip says which
          keep({ orderId, entry: { ...entry, quantity: of || entry.quantity }, stop, from, named, filled: true, full: entry.quantity, auto: Boolean(auto), why: n.level === "warn" && named ? n.text : "" });
          return;
        }
        // 31 Dec 2026: the server placed the stop itself: those shares need none any more (counted once, with the order's own update)
        if (n.placed && n.placed.orderId && !taken.current.has(n.placed.orderId)) {
          const { orderId: stopId, entryId, quantity } = n.placed;
          taken.current.set(stopId, quantity);
          setFollows((l) => l.map((f) => (f.orderId === entryId ? { ...f, filled: true, cov: (f.cov || 0) + quantity } : f)));
        }
        // one popup with the critical alert that keeps it (28 Dec 2026)
        snack(n.text || n.title, { title: n.text ? n.title : "", key: noticeKey(n.title), tone: n.level === "danger" ? "error" : n.level === "warn" ? "warn" : n.level === "ok" ? "ok" : "info" });
        let muted = false;
        try {
          muted = JSON.parse(window.localStorage.getItem("vpt.goal.mute") || "false");
        } catch (_) {
          muted = false;
        }
        if (n.level === "danger" && !muted) chime("danger");
      } catch (_) {
        /* a malformed note is skipped */
      }
    });
    // (re)connected: the switch and connection state as the server has them now
    es.addEventListener("hello", (e) => {
      try {
        const d = JSON.parse(e.data);
        if (d && d.status) setStatus(d.status);
      } catch (_) {
        /* the next status read catches up */
      }
    });
    es.addEventListener("order", (e) => {
      try {
        const { update: u } = JSON.parse(e.data);
        if (!u) return;
        if (u.id) seen.current.set(u.id, u.status);
        if (seen.current.size > 100) seen.current.delete(seen.current.keys().next().value);
        setVersion((v) => v + 1);
        // a stop now rests for some of them, or some were closed: those need no stop any more, and only those
        const more = newlyCovered(taken.current, u);
        const back = givenBack(taken.current, u);
        setFollows((l) => uncover(cover(progress(l, u), u, more), u, back));
        if (["COMPLETE", "REJECTED", "CANCELLED"].includes(u.status)) {
          // "sent", "filled" and the critical alert of one order are one popup: the newest words take its place
          const what = `${u.side} ${u.quantity} ${u.symbol}`;
          const title = u.status === "COMPLETE" ? "Filled" : u.status === "REJECTED" ? "Rejected" : "Cancelled";
          snack(`${what}${u.status === "COMPLETE" && u.average ? ` at ₹${u.average}` : u.status === "REJECTED" && u.message ? ` — ${u.message}` : ""}`, { title, key: orderKey(u.id), tone: u.status === "COMPLETE" ? "ok" : u.status === "REJECTED" ? "error" : "info" });
        }
      } catch (_) {
        /* a malformed update is skipped; the next poll catches up */
      }
    });
    return () => es.close();
  }, [allowed, takeBook, pushGoal, keep]);

  const setSwitch = useCallback(
    async (on) => {
      const s = await api("/api/admin/trading/switch", { method: "PUT", body: { on } });
      setStatus(s);
      say(on ? "Trading is ON. Orders go to your Zerodha account." : "Trading is OFF. Buy and Sell are disabled.", on ? "warn" : "info");
      return s;
    },
    [say]
  );

  const value = useMemo(
    () =>
      allowed
        ? {
            status,
            owner,
            enabled: Boolean(status && status.enabled),
            connected: Boolean(status && status.connected),
            refresh,
            setSwitch,
            version,
            bump: () => setVersion((v) => v + 1),
            say,
            pulse,
            goal,
            reloadGoal,
            openExit: (pos, last) => setLeaving({ pos, last }),
            openTicket: (prefill) => setTicket({ ...prefill, key: Date.now() }),
          }
        : null,
    [allowed, owner, status, refresh, setSwitch, version, say, pulse, goal, reloadGoal]
  );

  const waiting = due(follows);
  const follow = waiting.find((f) => f.filled) || waiting[0] || null; // one at a time: a filled one first
  // a stop sent from here counts at once, unless Zerodha's own word of it came first
  const covers = (r, id, order) => {
    const oid = String(r.orderId || "");
    if (taken.current.has(oid) || seen.current.get(oid) === "REJECTED") return;
    taken.current.set(oid, order.quantity);
    setFollows((l) => (id ? l.map((f) => (f.orderId === id ? { ...f, cov: (f.cov || 0) + order.quantity } : f)) : cover(l, order, order.quantity)));
  };
  return (
    <TradeContext.Provider value={value}>
      {children}
      {value && ticket && (
        <OrderTicket
          key={ticket.key}
          prefill={ticket}
          enabled={value.enabled}
          connected={value.connected}
          limits={status ? status.limits : null}
          onClose={() => setTicket(null)}
          onPlaced={(r, t, plan) => {
            setTicket(null);
            setVersion((v) => v + 1);
            const done = seen.current.get(String(r.orderId || ""));
            // its fill or rejection may already be on the screen: "sent" must not write over it
            if (!["COMPLETE", "REJECTED", "CANCELLED"].includes(done)) snack(`${t.side} ${t.quantity} ${t.symbol} (order ${r.orderId}). Check the Orders tab for its status.`, { title: "Order sent to Zerodha", key: orderKey(r.orderId), tone: "ok" });
            if (ticket.closes && t.type === "SL-M") covers(r, null, { ...t, quantity: Number(t.quantity) });
            const bare = r.bare ? r.bare.stop || {} : null; // the server: an entry, and no stop was named with it
            if (((plan && plan.stop) || bare) && !["REJECTED", "CANCELLED"].includes(done))
              keep({ orderId: String(r.orderId || ""), auto: Boolean(plan && plan.auto), entry: { symbol: t.symbol, exchange: t.exchange, side: t.side, product: t.product, quantity: Number(t.quantity) }, named: Boolean(plan && plan.stop), stop: plan && plan.stop ? plan.stop : bare.price || null, from: bare ? bare.from : "", target: plan ? plan.target : null, ...(done === "COMPLETE" ? { filled: true } : {}) });
          }}
        />
      )}
      {value && leaving && (
        <ExitDialog
          pos={leaving.pos}
          last={leaving.last}
          onClose={() => setLeaving(null)}
          onDone={(msg) => {
            setLeaving(null);
            setVersion((v) => v + 1);
            say(msg, "ok");
          }}
        />
      )}
      {value && follow && !ticket && (
        <StopOffer
          key={`${follow.orderId}|${follow.cov || 0}`}
          follow={{ ...follow, entry: { ...follow.entry, quantity: bareOf(follow) } }}
          more={waiting.length - 1}
          can={value.enabled && value.connected}
          onClose={() => drop(follow.orderId)}
          onFilled={() => keep({ orderId: follow.orderId, filled: true })}
          onPlaced={(r) => {
            covers(r, follow.orderId, { quantity: bareOf(follow) });
            setVersion((v) => v + 1);
            snack(`Stop-loss for ${bareOf(follow)} ${follow.entry.symbol} at ${inr(follow.stop)} (order ${r.orderId}). It lasts for today only.`, { title: "Stop sent to Zerodha", key: orderKey(r.orderId), tone: "ok" });
          }}
          onChange={() => {
            setTicket({ ...stopTicket({ ...follow.entry, quantity: bareOf(follow) }, follow.stop || 1), ...(follow.stop ? {} : { trigger: undefined }), note: `Stop-loss for your ${follow.entry.side === "BUY" ? "buy" : "sell"} of ${bareOf(follow)} ${follow.entry.symbol}. A stop order lasts for today only.`, key: Date.now() }); // the strip waits behind the ticket: what it covers comes off
          }}
        />
      )}
      <SoftToast show={Boolean(value && toast)} kind={toast ? toast.kind : "ok"} stamp={toast ? toast.at : null} onClose={() => setToast(null)}>
        <p>{toast ? toast.text : ""}</p>
      </SoftToast>
    </TradeContext.Provider>
  );
}

/**
 * The stop of an entry, one press from the exchange (30 Dec 2026). The press is the confirmation: it says the quantity, the stock and
 * the price it sends. The order goes the way every order goes, marked reduceOnly: the server refuses it when it would close more than is held.
 */
function StopOffer({ follow, more, can, onClose, onFilled, onPlaced, onChange }) {
  const { entry, stop, from, named, target, filled, auto, why } = follow;
  const [busy, setBusy] = useState(false);
  // the server places this stop itself at the fill: the press is held back for a few seconds, then it is there again in any case
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!(auto && filled)) return undefined;
    const id = setTimeout(() => setLate(true), 8000);
    return () => clearTimeout(id);
  }, [auto, filled]);
  const placing = Boolean(auto && !why && !(filled && late));
  const [error, setError] = useState("");
  const ref = useRef(newRef());
  const send = async () => {
    setBusy(true);
    setError("");
    try {
      const { closes, ...order } = stopTicket(entry, stop);
      onPlaced(await api("/api/admin/trading/orders", { method: "POST", body: { ...order, reduceOnly: closes, validity: "DAY", variety: "regular", confirm: true, clientRef: ref.current } }));
    } catch (e) {
      // with no clear answer the reference is kept; and the server counts a stop that already rests, so a second one is refused
      if (!lostAnswer(e)) ref.current = newRef();
      setError(lostAnswer(e) ? `${e.message} Look for the stop in the Orders tab before pressing again.` : e.message);
      setBusy(false);
    }
  };
  return (
    <div className="tr-follow" role="status" aria-live="polite">
      <p>
        <b>{filled ? "Entry filled." : "Entry sent."}</b> {named ? `Your plan has a stop at ${inr(stop)}${target ? ` and a target at ${inr(target)}` : ""}` : <b className="is-down">No stop-loss goes with it</b>}: {entry.side === "BUY" ? "sell" : "buy"} {entry.quantity} {entry.symbol}
        {stop ? ` if the price reaches ${inr(stop)}` : ""}.{!named && stop && from ? ` That is ${from}.` : ""}
        {!filled && <small>{auto ? "It goes to the exchange by itself the moment the entry fills." : "Waiting for the fill — a stop placed before the entry fills can open a position the other way."}</small>}
        {filled && placing && <small>It is being placed at the exchange now.</small>}
        {filled && auto && !why && late && <small>It should rest at the exchange by now: look in the Orders tab, or place it here.</small>}
        {why && (
          <small className="is-down" role="alert">
            {why}
          </small>
        )}
        {error && (
          <small className="is-down" role="alert">
            {error}
          </small>
        )}
        {more > 0 && <small>{more} more to follow.</small>}
      </p>
      <span>
        {stop ? (
          <button type="button" className="tr-btn tr-btn--exit" disabled={!filled || !can || busy || placing} onClick={send} data-tip={can ? "Sends the stop-loss order to Zerodha now: this press is the confirmation. It lasts for today only." : "Turn trading on to place a stop from here."}>
            {busy ? "Sending…" : "Place the stop"}
          </button>
        ) : null}
        <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={!filled || busy} onClick={onChange} data-tip="Open the stop-loss order as a ticket, to change its price or quantity. Nothing is sent until you confirm it.">
          {stop ? "Change…" : "Place the stop…"}
        </button>
        {!filled && (
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={onFilled} data-tip="Use this if the Orders tab shows the entry as COMPLETE and this bar has not caught up.">
            It has filled
          </button>
        )}
        <button type="button" className="tr-follow__x" aria-label="Dismiss" onClick={onClose}>
          ×
        </button>
      </span>
    </div>
  );
}

/** Buy and Sell buttons for one instrument. Greyed out and inert while trading is off. `plans`: { BUY, SELL }, an exit plan for that side's ticket. */
/** @param lean  on the Desk (31 Dec 2026): "BUY" | "SELL" = the side a proven call is in play on, "none" = no proven call. A button
 *               not on that side is outlined, not filled: it opens the ticket all the same, but the page does not push it. */
export function TradeButtons({ symbol, exchange = "NSE", product, quantity, price, plans = {}, small = false, lean = "" }) {
  const t = useTrade();
  if (!t) return null;
  const off = !t.enabled || !t.connected;
  const what = symbol || "any instrument";
  const why = !t.connected ? "Zerodha is not connected. Log in to Kite first." : !t.enabled ? "Trading is switched OFF. Turn it on in Positions & orders." : "";
  const open = (side) => !off && t.openTicket({ symbol, exchange, side, product, quantity, price, ...(plans[side] ? { plan: plans[side] } : {}) });
  const quiet = (side) => (!off && lean && lean !== side ? " tr-btn--quiet" : "");
  const unproven = (side) => (quiet(side) ? " No proven call is behind this side now, so the button is outlined: the choice is yours." : "");
  return (
    <span className={`tr-bs ${small ? "tr-bs--sm" : ""}`}>
      <button type="button" className={`tr-btn tr-btn--buy${quiet("BUY")}`} disabled={off} aria-disabled={off} onClick={() => open("BUY")} data-tip={why || `Open an order ticket to buy ${what}. You confirm before anything is sent.${unproven("BUY")}`}>
        {small ? "B" : "Buy"}
      </button>
      <button type="button" className={`tr-btn tr-btn--sell${quiet("SELL")}`} disabled={off} aria-disabled={off} onClick={() => open("SELL")} data-tip={why || `Open an order ticket to sell ${what}. You confirm before anything is sent.${unproven("SELL")}`}>
        {small ? "S" : "Sell"}
      </button>
    </span>
  );
}
