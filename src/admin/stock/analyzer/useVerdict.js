// One place that fetches the desk verdict for the open stock and keeps it fresh:
// every 2 seconds while the market is open (the price itself streams tick by tick). It also remembers each time the live
// call changes (wait → long in play, and so on) and can sound an alert when it does.

import { useCallback, useEffect, useRef, useState } from "react";
import { api, peek } from "../../api";
import { everyVisible } from "../../visible";
import { proven } from "./reading";

const ALERT_KEY = "vpt.desk.alerts";
const WORD = { long: "LONG in play", short: "SHORT in play", "wait-long": "WAIT · long side", "wait-short": "WAIT · short side", wait: "WAIT · no edge", "no-trade": "NO TRADE" };

/** A short label for a live call: "LONG in play" with a proven record, else "LONG · watch"; "WAIT · short side"; "Off". */
export const callLabel = (day) => (!day || !day.available ? "Off" : !proven(day) && (day.state === "long" || day.state === "short") ? `${day.state.toUpperCase()} · watch` : WORD[day.state] || day.state);
export const callActive = (day) => Boolean(day && day.available && (day.state === "long" || day.state === "short"));
/** The chip's colour. 31 Dec 2026: it follows the record as the words do: a call in play that is not proven is "watch" (amber), not green or red. */
export const callTone = (day) => (!day || !day.available ? "off" : callActive(day) && !proven(day) ? "watch" : day.side === "long" ? "long" : day.side === "short" ? "short" : day.state === "no-trade" ? "off" : "flat");
/** The side a proven call is in play on ("BUY" | "SELL"), else "none": the Desk's order buttons are filled only for that side. */
export const leanOf = (day) => (callActive(day) && proven(day) ? (day.state === "long" ? "BUY" : "SELL") : "none");
/** How far to rely on the call, in two words for the head: "proven record" | "not proven", or "" when no call is in play. */
export const relyWord = (day) => (callActive(day) && day.stand ? (day.stand.act ? "proven record" : "not proven") : "");
/** What the call's own record says of its score (server market/standing.js sortsOf): { word, text } or null where it is not counted. */
export const scoreSays = (day) => (day && day.stand && day.stand.score) || null;
/** The score keeps its place in the head until its record shows that a higher one has done no better (31 Dec 2026). */
export const scoreShown = (day) => !["not shown", "backwards"].includes((scoreSays(day) || {}).word);

const stored = () => {
  try {
    return window.localStorage.getItem(ALERT_KEY) === "1";
  } catch (_) {
    return false;
  }
};

export function beep() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [0, 0.22].forEach((at) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.connect(g);
      g.connect(ctx.destination);
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.16);
      o.start(ctx.currentTime + at);
      o.stop(ctx.currentTime + at + 0.18);
    });
    setTimeout(() => ctx.close().catch(() => {}), 900);
  } catch (_) {
    /* no audio available — the on-screen change log still records it */
  }
}

/** A desktop notification, only while this tab is out of sight (in view, the page itself says it). One per `tag`. */
export function notify(title, body, tag = "vpt-desk") {
  try {
    if (typeof document !== "undefined" && document.visibilityState !== "hidden") return;
    if (typeof Notification !== "undefined" && Notification.permission === "granted") new Notification(title, { body, tag });
  } catch (_) {
    /* notifications blocked — fine */
  }
}

/** How long a new call must stand before it is worth a sound (28 Dec 2026: a call that flips back in seconds is not one). */
export const CALL_HOLD_MS = 10000;
const inPlay = (s) => s === "long" || s === "short";
/**
 * Is this change of the live call worth an alert? Only a trade coming into play or ending, once it has stood for CALL_HOLD_MS.
 * @param m    what was kept from the last reading ({ told, state, since }) or null
 * @returns { told, state, since, alert }
 */
export function callAlert(m, state, now) {
  if (!m) return { told: state, state, since: now, alert: false };
  const since = m.state === state ? m.since : now;
  if (state === m.told) return { told: m.told, state, since, alert: false };
  if (now - since < CALL_HOLD_MS) return { told: m.told, state, since, alert: false };
  return { told: state, state, since, alert: inPlay(state) || inPlay(m.told) };
}

/**
 * 29 Dec 2026: a verdict the page could not read again for a minute while the market is open (your connection, or the site). The
 * daily part stands; the live call goes, with its entry, stop and targets: "in play" about a price of minutes ago is not true.
 */
export const VERDICT_KEPT_MS = 60000;
export function agedVerdict(d) {
  if (!d || !d.available) return d;
  const say = "No fresh reading for over a minute, so no trade from here. This fills in by itself when the connection returns.";
  return {
    ...d,
    aged: true,
    live: false,
    quoteLive: false,
    day: d.day ? { available: false, reason: say, session: d.day.session } : d.day,
    picture: d.picture ? { ...d.picture, say, buy: null, sell: null, likely: null, signs: (d.picture.signs || []).filter((s) => s.name === "Week" || s.name === "Day") } : d.picture,
  };
}

export default function useVerdict(symbol, status) {
  const [state, setState] = useState({ loading: true });
  const [log, setLog] = useState([]);
  const [alerts, setAlerts] = useState(stored);
  const open = useRef(false);
  open.current = Boolean(status.marketHours);
  const gotAt = useRef(0); // when the last good answer came
  const prev = useRef(null);
  const told = useRef(null);
  const inFlight = useRef(false);
  const alertsOn = useRef(alerts);
  alertsOn.current = alerts;
  const live = status.mode === "kite";

  const load = useCallback(
    (quiet) => {
      // a slow answer must not pile up behind the next poll
      if (quiet && inFlight.current) return () => {};
      inFlight.current = true;
      let alive = true;
      // coming back to a stock within a minute: its last verdict shows while the new one loads
      const seenBefore = quiet ? null : peek(`/api/admin/market/verdict/${encodeURIComponent(symbol)}`, 60000);
      if (!quiet) setState(seenBefore ? { loading: false, data: seenBefore } : { loading: true });
      api(`/api/admin/market/verdict/${encodeURIComponent(symbol)}`)
        .then((d) => {
          if (!alive) return;
          gotAt.current = Date.now();
          setState({ loading: false, data: d });
          const day = d.available && d.day && d.day.available ? d.day : null;
          if (!day) return;
          const was = prev.current;
          prev.current = { state: day.state, label: callLabel(day) };
          if (was && was.state !== day.state) {
            setLog((l) => [{ at: d.at, from: was.label, to: callLabel(day), state: day.state, side: day.side, headline: day.headline, price: day.movement.last }, ...l].slice(0, 25));
          }
          told.current = callAlert(told.current, day.state, Date.now());
          if (told.current.alert && alertsOn.current) {
            beep();
            notify(`${symbol}: ${callLabel(day)}`, `${day.headline} — at ₹${day.movement.last}`);
          }
        })
        .catch((e) => alive && setState((s) => (quiet && s.data ? { ...s, data: open.current && Date.now() - gotAt.current > VERDICT_KEPT_MS ? agedVerdict(s.data) : s.data, refreshError: e.message } : { loading: false, error: e.message })))
        .finally(() => {
          inFlight.current = false;
        });
      return () => {
        alive = false;
      };
    },
    [symbol]
  );

  useEffect(() => load(false), [load]);

  useEffect(() => {
    if (!live) return undefined;
    // a tab in the background stops asking; shown again, it asks at once
    return everyVisible(() => load(true), status.marketHours ? 2000 : 5 * 60000, { topics: ["market"] });
  }, [live, status.marketHours, load]);

  const toggleAlerts = useCallback(() => {
    setAlerts((on) => {
      const next = !on;
      try {
        window.localStorage.setItem(ALERT_KEY, next ? "1" : "0");
      } catch (_) {
        /* private mode — the choice lasts for this visit */
      }
      if (next) {
        beep(); // so you know what it sounds like, and the browser allows sound later
        try {
          if (typeof Notification !== "undefined" && Notification.permission === "default") Notification.requestPermission();
        } catch (_) {
          /* not supported */
        }
      }
      return next;
    });
  }, []);

  return { state, reload: () => load(Boolean(state.data)), log, alerts, toggleAlerts };
}
