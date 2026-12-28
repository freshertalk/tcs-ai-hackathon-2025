// Critical alerts in every tab (6 Dec 2026, real-time rebuild; the server's switch "criticalAlerts").
//
// The server keeps one numbered list (server/critical.js): stop-loss hits, rejected orders, exits proposed, the day locked, loss
// limits, the guardians' danger notices, price alerts, a missing Zerodha login. This host, mounted once per tab:
//   · reads the list when the live channel says "critical" changed, when the tab is shown again, and when it wakes from a freeze;
//   · shows each new alert as a popup that stays until it is closed — one after another, in order (queued, never lost while the
//     tab was hidden); closing it marks it seen for this person, and the other tabs close theirs (the server pokes them);
//   · while the tab is hidden: a desktop notification (asked for once, by a button — browsers allow it only on a press), shown by
//     ONE tab (a Web Lock per alert), the optional sound from that tab only, and the tab title flashing with the count;
//   · catches up on what arrived while no tab was open (the last 12 hours; older ones are counted, not popped up).
//   · 9 Dec 2026 (the owner: "make sure it must display today's notification only"): only alerts of TODAY's exchange date (IST)
//     are popped up, on every read; an earlier day's are counted as seen, and a popup still open when the date changes (a tab
//     left open overnight) is closed.
// It also keeps the server's switches where the shared connection can read them (transport.js).
// It shows; it never trades.

import { useCallback, useEffect, useRef } from "react";
import { api } from "../api";
import { onTopics, useTopics } from "../live";
import { snack, closeSnack } from "./snack";
import { rememberFlags } from "../transport";
import { chime } from "../stock/trade/DailyGoal";
import { exchangeDay, isExchangeToday } from "../clock/exchangeClock";

const ASKED = "drishti.notify.asked";
const SHOWN = "drishti.notify.shown"; // the day the question was last put
const SOUND = "drishti.crit.sound";
const CATCH_UP_MS = 12 * 3600 * 1000;
const tone = (lvl) => (lvl === "danger" ? "error" : lvl === "warn" ? "warn" : lvl === "ok" ? "ok" : "info");
const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";
const store = (k, v) => {
  try {
    if (v === undefined) return window.localStorage.getItem(k);
    window.localStorage.setItem(k, v);
  } catch (_) {
    /* private mode */
  }
  return null;
};

/** Run `fn` in exactly one tab for this key (the first to ask); the others skip it. */
function once(key, fn) {
  if (typeof navigator !== "undefined" && navigator.locks && navigator.locks.request) {
    navigator.locks
      .request(`drishti-crit-${key}`, { ifAvailable: true }, async (lock) => {
        if (!lock) return;
        fn();
        // hold it a little, so a tab that reads the list a moment later does not take it again
        await new Promise((r) => setTimeout(r, 15000));
      })
      .catch(() => {});
  } else fn();
}

export default function CriticalAlerts() {
  const last = useRef(0); // the newest number this tab has read
  const seen = useRef(0); // the person's "seen up to" number (server)
  const shown = useRef(new Set()); // popups open in this tab
  const dayOf = useRef(new Map()); // seq → the exchange date of each open popup
  const pending = useRef(0);
  const baseTitle = useRef("");
  const flash = useRef(null);
  const first = useRef(true);

  const setTitle = useCallback(() => {
    if (typeof document === "undefined") return;
    const n = pending.current;
    const strip = (t) => t.replace(/^(\(\d+\) ⚠ )+/, "");
    if (!n || !hidden()) {
      clearInterval(flash.current);
      flash.current = null;
      document.title = strip(document.title);
      return;
    }
    baseTitle.current = strip(document.title);
    if (flash.current) return;
    let on = false;
    // a hidden tab's title flashes with the count until it is looked at (only while something is waiting)
    flash.current = setInterval(() => {
      on = !on;
      const b = strip(document.title) || baseTitle.current;
      document.title = on ? `(${pending.current}) ⚠ ${b}` : b;
    }, 1200);
  }, []);

  // "Seen" is one high-water mark for every device. Closing a later note must not count an earlier, still open one as seen
  // (28 Dec 2026): the mark stops just below the lowest popup still on the screen, and moves on when that one is closed.
  const top = useRef(0);
  const markSeen = useCallback((upTo) => {
    top.current = Math.max(top.current, upTo);
    const seq = shown.current.size ? Math.min(top.current, Math.min(...shown.current) - 1) : top.current;
    if (seq <= seen.current) return;
    seen.current = seq;
    api("/api/admin/alerts/critical/seen", { method: "POST", body: { seq } }).catch(() => {});
  }, []);

  const show = useCallback(
    (a) => {
      if (shown.current.has(a.seq)) return;
      shown.current.add(a.seq);
      dayOf.current.set(a.seq, exchangeDay(Date.parse(a.at)));
      pending.current += 1;
      snack(a.body || a.title, {
        title: `${a.paper ? "Paper · " : ""}${a.title}`,
        tone: tone(a.level),
        key: `crit-${a.seq}`,
        ms: a.level === "danger" || a.level === "warn" ? 0 : 30000,
        onClose: () => {
          shown.current.delete(a.seq);
          dayOf.current.delete(a.seq);
          pending.current = Math.max(0, pending.current - 1);
          setTitle();
          markSeen(a.seq);
        },
      });
      if (a.notify) {
        once(`n${a.seq}`, () => {
          // the desktop notification: only while this tab is hidden (a visible tab already shows the popup)
          if (hidden() && typeof window.Notification === "function" && window.Notification.permission === "granted") {
            try {
              const n = new window.Notification(a.title, { body: a.body || "", tag: `drishti-crit-${a.seq}`, requireInteraction: a.level === "danger" });
              n.onclick = () => {
                window.focus();
                n.close();
              };
            } catch (_) {
              /* some browsers allow notifications only from a service worker */
            }
          }
          // the sound: off unless switched on; the guardians' own notices already chime on the trading stream
          if (store(SOUND) === "on" && a.kind !== "notice") chime(a.level === "danger" ? "danger" : "warn");
        });
      }
      setTitle();
    },
    [markSeen, setTitle]
  );

  /** Close the popups of an earlier exchange date (a tab left open overnight) and count them as seen. */
  const closeOld = useCallback(() => {
    const today = exchangeDay();
    for (const seq of [...shown.current]) {
      const d = dayOf.current.get(seq);
      if (d && d !== today) {
        shown.current.delete(seq);
        dayOf.current.delete(seq);
        pending.current = Math.max(0, pending.current - 1);
        closeSnack(`crit-${seq}`);
        markSeen(seq);
      }
    }
    setTitle();
  }, [markSeen, setTitle]);

  const read = useCallback(async () => {
    let d;
    try {
      d = await api(`/api/admin/alerts/critical?after=${last.current}&limit=100`);
    } catch (_) {
      return;
    }
    if (!d || d.on === false) return;
    if (d.reset) last.current = 0;
    seen.current = Math.max(seen.current, Number(d.seen) || 0);
    const items = Array.isArray(d.items) ? d.items : [];
    const now = Date.now();
    for (const a of items) {
      last.current = Math.max(last.current, a.seq);
      if (a.seq <= seen.current) continue;
      // only today's alerts are popped up (an earlier session's are counted as seen)
      if (!isExchangeToday(a.at)) {
        markSeen(a.seq);
        continue;
      }
      // on the first read, what is older than 12 hours is not popped up (it is counted as seen)
      if (first.current && now - Date.parse(a.at) > CATCH_UP_MS) {
        markSeen(a.seq);
        continue;
      }
      show(a);
    }
    first.current = false;
    closeOld();
    // seen in another tab (or device): close the popups here too
    for (const seq of [...shown.current]) {
      if (seq <= seen.current) {
        shown.current.delete(seq);
        pending.current = Math.max(0, pending.current - 1);
        closeSnack(`crit-${seq}`);
      }
    }
    setTitle();
  }, [markSeen, setTitle, show, closeOld]);

  // the server's switches, for the shared connection (read at start and whenever they change)
  const readFlags = useCallback(() => {
    api("/api/admin/flags")
      .then((d) => d && d.on && rememberFlags(d.on))
      .catch(() => {});
  }, []);

  useEffect(() => {
    read();
    readFlags();
    const onShow = () => {
      if (!hidden()) {
        closeOld();
        read();
        setTitle();
      }
    };
    const onResume = () => read();
    document.addEventListener("visibilitychange", onShow);
    document.addEventListener("resume", onResume);
    window.addEventListener("pageshow", onResume);
    // desktop alerts are asked for by a button (browsers allow the question only on a press): once a day until it is answered,
    // and the question leaves by itself, so it never sits over page after page
    const day = exchangeDay();
    if (typeof window.Notification === "function" && window.Notification.permission === "default" && !store(ASKED) && store(SHOWN) !== day) {
      store(SHOWN, day);
      snack("Stop-loss hits, exits, rejected orders and loss limits can reach you while this tab is in the background.", {
        title: "Critical alerts",
        tone: "info",
        key: "crit-ask",
        ms: 20000,
        actions: [
          {
            label: "Turn on alerts",
            primary: true,
            onClick: () => {
              store(ASKED, "1");
              try {
                window.Notification.requestPermission().catch(() => {});
              } catch (_) {
                /* older browsers */
              }
            },
          },
          { label: "Not now", onClick: () => store(ASKED, "1") },
        ],
      });
    }
    return () => {
      document.removeEventListener("visibilitychange", onShow);
      document.removeEventListener("resume", onResume);
      window.removeEventListener("pageshow", onResume);
      clearInterval(flash.current);
    };
  }, [read, readFlags, setTitle, closeOld]);

  // read at once even while hidden (useTopics would wait until the tab is shown: a desktop alert must not)
  useEffect(() => onTopics(["critical"], () => read()), [read]);
  // the date changes at midnight IST: yesterday's popups leave even if nothing new arrives
  useEffect(() => {
    const id = setInterval(closeOld, 60000);
    return () => clearInterval(id);
  }, [closeOld]);
  useTopics(["system"], readFlags, { gap: 2000 });
  return null;
}

/** The sound for critical alerts: "on" or "off" (default off). */
export function criticalSound(on) {
  if (on === undefined) return store(SOUND) === "on";
  store(SOUND, on ? "on" : "off");
  return on;
}
