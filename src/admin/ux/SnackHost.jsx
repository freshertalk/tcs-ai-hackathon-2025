// The snackbar (23 Nov 2026): short notes at the bottom of the screen — "Saved", "Copied", "You are offline", "Started" — one
// look for every private page. Notes stack (three at most on screen; the rest wait), each with its icon, its words and at most
// one action. They leave by themselves after a few seconds (an error stays longer); hovering, focusing or touching one holds it;
// a swipe sideways or the × closes it. Screen readers hear them (errors at once, others politely). On a phone they sit above the
// terminal's bottom bar. The connection is watched too: going offline says so until it is back.
//
// ONE SOFT POPUP FOR EVERYTHING (24 Nov 2026, the owner: "a very soft popup … auto close in 5 seconds … each popup softer,
// smoother, colourful"): the stack sits at the bottom centre, just above the terminal's Positions bar (or the phone's bottom
// bar), so it never covers the page's top. A note may carry a title and two actions; a thin line under it shows the time left
// (5 s by default, 7 s for an error) and stops while it is held. The daily goal's alert, price alerts and order notes all come
// here now.
//
// CLEAR ALL (8 Dec 2026, the owner: "provide single button icon as well which clears all notification together"): while two or
// more notes are listed (on screen or waiting), one small button sits above the stack and closes them all at once, the waiting
// ones too. Each note's onClose is still told once, so an alert closed this way counts as seen, exactly as if its × was pressed.

import React, { useCallback, useEffect, useRef, useState } from "react";
import { SNACK_CLOSE, SNACK_EVENT, closeSnack, snack } from "./snack";

/** How long a popup stays unless it is closed by hand (24 Nov 2026, the owner: 30 seconds, or close it with the ×). */
export const SNACK_MS = 30000;

/** A plain "Saved." for something you just pressed: seen at a glance, then gone (28 Dec 2026). */
export const DONE_MS = 6000;

const MAX = 3;
const ICON = {
  ok: <path d="m7.5 12.5 3 3 6-6.5" />,
  info: <path d="M12 11v5.5M12 7.8v.2" />,
  warn: <path d="M12 8v5M12 16.3v.2" />,
  error: <path d="m9 9 6 6m0-6-6 6" />,
};

let seq = 0;

function Snack({ s, onClose, out = false }) {
  const [hold, setHold] = useState(false);
  const actions = (Array.isArray(s.actions) && s.actions.length ? s.actions : s.action && s.action.label ? [s.action] : []).filter((x) => x && x.label).slice(0, 2);
  const [leaving, setLeaving] = useState(false);
  const left = useRef(s.ms);
  const start = useRef(Date.now());
  const drag = useRef(null);
  const [dx, setDx] = useState(0);
  const close = useCallback(() => {
    setLeaving(true);
    setTimeout(() => onClose(s.id), 180);
  }, [onClose, s.id]);
  // a renewed note gets its full time again. Before the clock below, which reads it: after it, the old deadline was kept
  useEffect(() => {
    left.current = s.ms;
  }, [s.bump, s.ms]);
  // the clock: it runs only while nobody is reading the note
  useEffect(() => {
    if (!s.ms || hold || leaving) return undefined;
    start.current = Date.now();
    const t = setTimeout(close, Math.max(400, left.current));
    return () => {
      clearTimeout(t);
      left.current -= Date.now() - start.current;
    };
  }, [s.ms, hold, leaving, close, s.bump]);
  const down = (e) => {
    drag.current = { x: e.clientX, id: e.pointerId };
    setHold(true);
  };
  const move = (e) => {
    if (!drag.current) return;
    setDx(e.clientX - drag.current.x);
  };
  const up = () => {
    if (!drag.current) return;
    drag.current = null;
    if (Math.abs(dx) > 80) close();
    else setDx(0);
    setHold(false);
  };
  return (
    <div
      className={`ux-snack ux-snack--${s.tone} ${s.title ? "has-title" : ""} ${hold ? "is-held" : ""} ${leaving || out ? "is-leaving" : ""}`}
      role={s.tone === "error" ? "alert" : "status"}
      aria-live={s.tone === "error" ? "assertive" : "polite"}
      style={dx ? { transform: `translateX(${dx}px)`, opacity: Math.max(0.2, 1 - Math.abs(dx) / 200) } : undefined}
      onMouseEnter={() => setHold(true)}
      onMouseLeave={() => !drag.current && setHold(false)}
      onFocus={() => setHold(true)}
      onBlur={() => setHold(false)}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      <svg className="ux-snack__icon" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9.2" />
        {ICON[s.tone] || ICON.info}
      </svg>
      <div className="ux-snack__body">
        {s.title && <p className="ux-snack__title">{s.title}</p>}
        <div className="ux-snack__text">
          {s.text}
          {s.count > 1 && <span className="ux-snack__count"> ×{s.count}</span>}
        </div>
      </div>
      {actions.length > 0 && (
        <span className="ux-snack__acts">
          {actions.map((x, i) => (
            <button
              key={x.label}
              type="button"
              className={`ux-snack__act ${x.primary || (actions.length > 1 && i === 0) ? "is-primary" : ""}`}
              onClick={() => {
                try {
                  if (typeof x.onClick === "function") x.onClick();
                } finally {
                  close();
                }
              }}
            >
              {x.label}
            </button>
          ))}
        </span>
      )}
      <button type="button" className="ux-snack__x" aria-label="Close this note" onClick={close}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="m7 7 10 10M17 7 7 17" />
        </svg>
      </button>
      {s.ms > 0 && <i key={s.bump} className="ux-snack__time" style={{ animationDuration: `${s.ms}ms` }} aria-hidden="true" />}
    </div>
  );
}

export default function SnackHost() {
  const [list, setList] = useState([]);
  useEffect(() => {
    const onSnack = (e) => {
      const d = e.detail || {};
      const tone = ["ok", "info", "warn", "error"].includes(d.tone) ? d.tone : "info";
      const ms = d.ms === 0 ? 0 : Number.isFinite(d.ms) ? d.ms : tone === "ok" && !d.title && !d.action && !(d.actions && d.actions.length) ? DONE_MS : SNACK_MS;
      const extra = { title: d.title || "", actions: Array.isArray(d.actions) ? d.actions : null, onClose: typeof d.onClose === "function" ? d.onClose : null, top: Boolean(d.top) };
      setList((cur) => {
        // the same words again (or the same key): the note on screen is renewed instead of a second one stacking
        const i = cur.findIndex((x) => (d.key && x.key === d.key) || (!d.key && x.text === d.text));
        if (i >= 0 && cur[i].top && !d.top) return cur; // the critical alert already says it, in full
        if (i >= 0) {
          const next = [...cur];
          next[i] = { ...next[i], ...extra, text: d.text, tone, ms, action: d.action || null, count: next[i].text === d.text && !d.key ? next[i].count + 1 : 1, bump: (next[i].bump || 0) + 1 };
          return next;
        }
        return [...cur, { id: (seq += 1), key: d.key || "", ...extra, text: d.text, tone, ms, action: d.action || null, count: 1, bump: 0 }];
      });
    };
    const onClose = (e) => {
      const k = e.detail && e.detail.key;
      if (!k) return;
      setList((cur) => {
        if (e.detail.tell)
          for (const gone of cur)
            if (gone.key === k && gone.onClose && !gone.told) {
              gone.told = true;
              setTimeout(() => gone.onClose(), 0);
            }
        return cur.filter((x) => x.key !== k);
      });
    };
    // the connection: going offline is said until it is back
    const off = () => snack("You are offline. Prices and calls will catch up when the connection returns.", { tone: "warn", key: "network", ms: 0 });
    const on = () => {
      closeSnack("network");
      snack("Back online — catching up.", { tone: "ok", key: "network-back", ms: 3000 });
    };
    window.addEventListener(SNACK_EVENT, onSnack);
    window.addEventListener(SNACK_CLOSE, onClose);
    window.addEventListener("offline", off);
    window.addEventListener("online", on);
    return () => {
      window.removeEventListener(SNACK_EVENT, onSnack);
      window.removeEventListener(SNACK_CLOSE, onClose);
      window.removeEventListener("offline", off);
      window.removeEventListener("online", on);
    };
  }, []);
  const remove = useCallback((id) => {
    setList((cur) => {
      const gone = cur.find((x) => x.id === id);
      // tell whoever raised it, once, after this render (a caller may reset its own state)
      if (gone && gone.onClose && !gone.told) {
        gone.told = true;
        setTimeout(() => gone.onClose(), 0);
      }
      return cur.filter((x) => x.id !== id);
    });
  }, []);
  // Clear all: the notes listed at the press fade out together and leave; one arriving meanwhile stays. The newest is told
  // first, so an alert's "seen" mark (the highest number wins) is sent once rather than once per alert.
  const [clearing, setClearing] = useState(null);
  const clearAll = useCallback(() => {
    const ids = new Set(list.map((x) => x.id));
    if (!ids.size) return;
    setClearing(ids);
    setTimeout(() => {
      setList((cur) => {
        cur
          .filter((x) => ids.has(x.id))
          .reverse()
          .forEach((gone) => {
            if (gone.onClose && !gone.told) {
              gone.told = true;
              setTimeout(() => gone.onClose(), 0);
            }
          });
        return cur.filter((x) => !ids.has(x.id));
      });
      setClearing(null);
    }, 180);
  }, [list]);
  const shown = list.slice(0, MAX);
  return (
    <section className="ux-snacks" aria-label="Notifications">
      {list.length > 1 && (
        <button
          type="button"
          className="ux-snacks__clear"
          data-ico="none"
          aria-label={`Clear all ${list.length} notifications`}
          title="Clear all notifications"
          onClick={clearAll}
          disabled={Boolean(clearing)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 7h11M4 12h9M4 17h7" />
            <path d="m15.5 14.5 5 5m0-5-5 5" />
          </svg>
          <span>Clear all</span>
          <b className="ux-snacks__n">{list.length}</b>
        </button>
      )}
      {shown.map((s) => (
        <Snack key={s.id} s={s} onClose={remove} out={Boolean(clearing && clearing.has(s.id))} />
      ))}
      {list.length > MAX && <p className="ux-snacks__more">{list.length - MAX} more waiting</p>}
    </section>
  );
}
