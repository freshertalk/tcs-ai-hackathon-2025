// A forecast whose next reading did not come (31 Dec 2026): the card went on saying "in 5 min" and "moves with the live price" for as
// long as the server was silent. It is said at the first miss; after a minute of silence the card is dimmed and no longer called live.
import React from "react";

const clock = (ms) => new Date(ms).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).toUpperCase();

/** What a forecast's hook keeps after an answer, and after a miss: the last answer stays, with when it came. */
export const took = (data) => ({ loading: false, data, error: "", readAt: Date.now() });
export const missed = (e) => (p) => ({ ...p, loading: false, error: e.message });

/** A minute without an answer: what it said of the next minutes has run out. */
export const isOld = (s) => Boolean(s.error && s.data && Date.now() - (s.readAt || 0) > 60000);

export function StaleNote({ s }) {
  if (!s.error || !s.data) return null;
  return (
    <p className="adm-alert adm-alert--info" role="status">
      Could not refresh just now ({String(s.error).replace(/\.$/, "")}): this forecast is from {s.readAt ? clock(s.readAt) : "earlier"}.{isOld(s) ? " Its minutes have run on; do not act on it." : ""}
    </p>
  );
}
