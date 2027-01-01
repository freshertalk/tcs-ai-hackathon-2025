// One line under a Desk card: how far that card's own record carries it (1 Jan 2027, docs/architecture/76 point 31). It reads the
// trust board (server/market/trustboard.js, the table of the Record page) and brings no stylesheet of its own: each card passes the
// class of its own small print.
import React, { useEffect, useState } from "react";
import { api } from "./api";

const num = (x) => typeof x === "number" && Number.isFinite(x);
export const TRUST_URL = "/api/admin/bench?part=trust";

/**
 * 1 Jan 2027: one line under a Desk card: how far that card's own record carries it, in the board's own words and figures, the same
 * on every card. One read serves every card of a page (kept half an hour); nothing is drawn until it is in, or when it fails.
 */
/** @type {{ at: number, rows: Promise<any[] | null> } | null} */ let shared = null;
export const forgetTrust = () => {
  shared = null;
};
const WORD = { proven: "Proven", losing: "Losing", "not proven": "Not proven" };
export function recordLine(r) {
  if (!r) return "";
  const calls = `${r.n.toLocaleString("en-IN")} call${r.n === 1 ? "" : "s"} over ${r.sessions} session${r.sessions === 1 ? "" : "s"}`;
  const said = !r.n ? "No call has been scored yet." : r.few || !num(r.net) ? `${calls}: too few to judge.` : `${calls} ${r.net > 0 ? "made" : r.net < 0 ? "lost" : "made"} ${r.net === 0 ? "nothing" : `${Math.abs(r.net).toFixed(r.unit === "R" ? 2 : 3)}${r.unit} each`} after charges.`;
  return `${r.name}: ${WORD[r.proof] || "Not proven"}. ${said}`;
}
export default function CardRecord({ ids, className = "vd-note" }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    let on = true;
    if (!shared || Date.now() - shared.at > 30 * 60000) {
      const mine = { at: Date.now(), rows: Promise.resolve().then(() => api(TRUST_URL)).then((d) => (d && d.trust && Array.isArray(d.trust.rows) ? d.trust.rows : null)) };
      mine.rows = mine.rows.catch(() => {
        if (shared === mine) shared = null; // a failed read is tried again by the next card
        return null;
      });
      shared = mine;
    }
    shared.rows.then((r) => on && setRows(r));
    return () => {
      on = false;
    };
  }, []);
  const mine = (rows || []).filter((r) => ids.includes(r.id)).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  if (!mine.length) return null;
  return (
    <p className={className} data-tip="What this card's calls have been worth after charges, by the one rule of the Record page: proven is a profit over at least 20 sessions, clear of chance; losing is a loss over as many. A measured past, not a promise.">
      Its record. {mine.map(recordLine).join(" ")}
    </p>
  );
}
