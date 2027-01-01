// Desk AI for the open stock: ON or OFF for each stock, by the trader's own press.
//
// It is event-driven, not a loop: while the switch is ON for the stock on screen, a new reading is asked for when the engine's call
// changes, a level of the call breaks, an early warning appears, the price moves sharply, the position in this stock is opened,
// changed or loses ground, and when a set time has passed with none of those. The server has the last word: it enforces the
// shortest gap, the readings in a day and the day's money limit. Switch it off, leave the stock or close the page, and nothing is
// asked. A tab in the background asks only while a position in this stock is open. The choice is kept for each stock until the tab closes.

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { loadAiStatus, useAiStatus } from "../../aiStatus";
import { heldIn } from "../trade/HeldHere";
import { useLiveBook } from "../trade/liveBook";
import { openPnlPct } from "../trade/positionMath";
import { enqueue, priceEvent, pump, readAgeMs } from "./deskAiTriggers";

const KEY = "vpt.desk.ai";
const enc = encodeURIComponent;

// the stocks it is ON for, in this tab
const stocksOn = () => {
  try {
    const l = JSON.parse(window.sessionStorage.getItem(KEY) || "[]");
    return Array.isArray(l) ? l : [];
  } catch (_) {
    return [];
  }
};

/**
 * @param day     the live intraday call (verdict.day) or null
 * @param log     call changes, newest first (from useVerdict)
 * @param events  level breaks, newest first (from useTripwires)
 * @param active  the session is live: Zerodha connected and the market open
 * @param px      the live price
 */
export default function useDeskAi(symbol, { day, log, events, active, px }) {
  const [view, setView] = useState(null);
  const [on, setOn] = useState(() => stocksOn().includes(symbol));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState({ kind: "", text: "" });
  const [, redraw] = useState(0); // the "38 s ago" label ticks by itself

  const live = Boolean(active && day && day.available);
  const configured = Boolean(view && view.deskModel);
  const book = useLiveBook();
  const pos = heldIn(book, symbol).find((p) => p.product === "MIS") || null;
  const gain = pos ? openPnlPct(pos, px) : null;
  const r = useRef({ waiting: null, nextAt: 0, busy: false, stopped: false, fetchedAt: 0, greeted: false, at: null });
  const now = useRef({});
  now.current = { live, on, view, configured, held: Boolean(pos), px, gain };

  const take = useCallback((d) => {
    r.current.fetchedAt = Date.now();
    setView(d);
  }, []);

  // a company, model or key change made on the AI page: read the view again (no reset, no tokens)
  const aiNow = useAiStatus();
  const aiVer = aiNow ? `${aiNow.version}|${aiNow.provider}|${aiNow.model}|${aiNow.configured}` : "";
  // the AI switch of the AI page stands over the stock's own: OFF, no stock can be ON, and each waits for its own press again after it
  const masterOff = Boolean(aiNow && aiNow.master && !aiNow.master.on);
  useEffect(() => {
    if (!masterOff) return;
    try {
      window.sessionStorage.removeItem(KEY);
    } catch (_) {
      /* private mode */
    }
    setOn(false);
  }, [masterOff, symbol]);
  const seenVer = useRef("");
  useEffect(() => {
    if (!aiVer) return;
    if (!seenVer.current) {
      seenVer.current = aiVer;
      return;
    }
    if (seenVer.current === aiVer) return;
    seenVer.current = aiVer;
    api(`/api/admin/ai/live/${enc(symbol)}`)
      .then(take)
      .catch(() => {});
  }, [aiVer, symbol, take]);

  // what it has said so far about this stock — reading it costs nothing
  useEffect(() => {
    let alive = true;
    r.current = { waiting: null, nextAt: 0, busy: false, stopped: false, fetchedAt: 0, greeted: false, at: null };
    setOn(stocksOn().includes(symbol));
    setBusy(false);
    setView(null);
    setNote({ kind: "", text: "" });
    api(`/api/admin/ai/live/${enc(symbol)}`)
      .then((d) => alive && take(d))
      .catch((e) => alive && setNote({ kind: "error", text: e.message }));
    return () => {
      alive = false;
    };
  }, [symbol, take]);

  const ask = useCallback(
    (reason, event) => {
      if (r.current.busy) return;
      const mine = r.current; // another stock opened meanwhile has its own: a late answer leaves that one alone
      mine.busy = true;
      setBusy(true);
      api(`/api/admin/ai/live/${enc(symbol)}`, { method: "POST", body: { reason, event, desk: true } })
        .then((d) => {
          if (mine !== r.current) return;
          take(d);
          if (d.skipped) {
            // too soon: keep an event waiting until the server allows the next reading
            r.current.nextAt = Date.now() + (d.waitSec || 5) * 1000;
            if (reason !== "manual") r.current.waiting = enqueue(r.current.waiting, reason, event, Date.now());
            setNote(reason === "manual" ? { kind: "info", text: `Asked a moment ago. The next reading is allowed in ${d.waitSec} seconds.` } : { kind: "", text: "" });
          } else {
            const c = now.current;
            r.current.nextAt = Date.now() + (c.held && d.held ? d.held.gapSec : d.settings.minGapSec) * 1000;
            // the position changed while it was reading: that is looked at next, not after the gap
            if (r.current.waiting && r.current.waiting.reason === "position") r.current.nextAt = Date.now() + 5000;
            r.current.at = { px: c.px, gain: c.gain };
            r.current.failed = 0;
            setNote({ kind: "", text: "" });
          }
        })
        .catch((e) => {
          if (mine !== r.current) return;
          if (e.code === "ai_off") loadAiStatus(true).catch(() => {});
          if (["ai_off", "cap_reached", "daily_limit", "not_configured", "not_asked", "no_credit", "bad_key", "forbidden", "bad_model"].includes(e.code)) r.current.stopped = true; // until it is switched on again
          // an error is not a reason to ask faster: 30 seconds, 2 minutes, 5 minutes, then only on a press (the server has asked the model again by itself)
          r.current.failed = (r.current.failed || 0) + 1;
          r.current.nextAt = Date.now() + [30, 120, 300][Math.min(r.current.failed, 3) - 1] * 1000;
          if (r.current.failed >= 4) r.current.stopped = true;
          setNote({ kind: "error", text: `${e.message}${r.current.stopped ? " It will not ask by itself again until you press Look now or switch it on again." : ""}`, limit: e.code === "daily_limit" });
        })
        .finally(() => {
          mine.busy = false;
          if (mine === r.current) setBusy(false);
        });
    },
    [symbol, take]
  );

  const propose = useCallback((reason, event) => {
    const c = now.current;
    if (!c.on || !c.live || !c.configured || r.current.stopped) return;
    r.current.waiting = enqueue(r.current.waiting, reason, event, Date.now());
  }, []);

  /* ---- the events worth a reading */
  const logKey = log && log[0] ? log[0].at : "";
  useEffect(() => {
    if (logKey) propose("call-change", `${log[0].from} → ${log[0].to}`);
  }, [logKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const eventKey = events && events[0] ? `${events[0].id}${events[0].at}` : "";
  useEffect(() => {
    if (eventKey && events[0].urgent) propose("tripwire", events[0].text);
  }, [eventKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const weakening = Boolean(day && day.available && day.weakening);
  useEffect(() => {
    if (!weakening) return;
    const first = (day.early || []).find((e) => e.against === day.side) || (day.early || [])[0];
    propose("weakening", first ? first.text : "");
  }, [weakening]); // eslint-disable-line react-hooks/exhaustive-deps

  // the position in this stock was opened, closed, turned or changed in size
  // (a book that cannot be read says nothing about the position)
  const posKey = book && book.available ? (pos ? `${pos.quantity}` : "") : null;
  const posWas = useRef(null);
  useEffect(() => {
    if (posKey === null) return;
    const was = posWas.current;
    posWas.current = { symbol, posKey };
    if (!was || was.symbol !== symbol || was.posKey === posKey) return;
    propose("position", posKey ? "The position was opened or changed." : "The position was closed.");
    // it does not wait out the gap of an ordinary reading, only the few seconds in which an order may still be filling in pieces
    r.current.nextAt = Date.now() + 8000;
  }, [symbol, posKey, propose]);

  // switched on (or the session came alive while it was on): one reading to start from
  useEffect(() => {
    if (!on) {
      r.current.greeted = false;
      r.current.waiting = null;
      return;
    }
    if (r.current.greeted || !live || !configured) return;
    r.current.greeted = true;
    // back on a stock it was ON for: a reading still fresh is not paid for twice
    const c = now.current.view;
    const age = readAgeMs(c, r.current.fetchedAt, Date.now());
    if (!r.current.pressed && c.reads[0] && c.reads[0].desk && age !== null && age < 5 * 60000) return;
    r.current.pressed = false;
    propose("switched-on", "");
  }, [on, live, configured, propose]);

  // the pump: every few seconds, ask if something is waiting and it is allowed
  useEffect(() => {
    if (!on) return undefined;
    const id = setInterval(() => {
      const c = now.current;
      const t = Date.now();
      const e = r.current.busy || r.current.waiting ? null : priceEvent(r.current.at, c);
      if (e) {
        r.current.at = { px: c.px, gain: c.gain }; // told once: the next is counted from here
        propose(e.reason, e.event);
      }
      const out = pump(
        {
          waiting: r.current.waiting,
          nextAt: r.current.nextAt,
          busy: r.current.busy,
          hidden: typeof document !== "undefined" && document.hidden,
          held: c.held,
          live: c.live,
          stopped: r.current.stopped,
          configured: c.configured,
          refreshMin: !c.view ? 0 : c.held && c.view.held ? c.view.held.refreshMin : c.view.settings.refreshMin,
          ageMs: readAgeMs(c.view, r.current.fetchedAt, t),
        },
        t
      );
      r.current.waiting = out.waiting;
      if (out.ask) ask(out.ask.reason, out.ask.event);
    }, 3000);
    return () => clearInterval(id);
  }, [on, ask, propose]);

  // keep "… ago" honest between readings
  useEffect(() => {
    const id = setInterval(() => redraw((n) => n + 1), 5000);
    return () => clearInterval(id);
  }, []);

  const toggle = useCallback(() => {
    setOn((v) => {
      const next = !v;
      try {
        const rest = stocksOn().filter((s) => s !== symbol);
        window.sessionStorage.setItem(KEY, JSON.stringify(next ? [...rest, symbol] : rest));
      } catch (_) {
        /* private mode — the choice lasts for this visit */
      }
      if (next) Object.assign(r.current, { stopped: false, failed: 0, pressed: true, nextAt: 0 });
      return next;
    });
    setNote({ kind: "", text: "" });
  }, [symbol]);

  const askNow = useCallback(() => {
    Object.assign(r.current, { stopped: false, failed: 0 });
    ask("manual", "");
  }, [ask]);
  const ageMs = readAgeMs(view, r.current.fetchedAt, Date.now());

  return { view, on: on && !masterOff, masterOff, toggle, askNow, busy, note, live, ageMs, pos };
}
