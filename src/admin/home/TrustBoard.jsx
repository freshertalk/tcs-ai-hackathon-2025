// "How far to rely on it" (31 Dec 2026): every part of the desk that says buy, sell, up or down, with what its calls have been worth after
// charges, in one table (server/market/trustboard.js). It was spread over the bench, three lists, the scanner and the autopilot's card.
import React from "react";
import Trust from "../Trust";
import useRead from "../useRead";
import { TRUST_URL } from "../CardRecord";
import "./summary.css";

const num = (x) => typeof x === "number" && Number.isFinite(x);
const result = (r) => (num(r.net) ? `${r.net > 0 ? "+" : r.net < 0 ? "−" : ""}${Math.abs(r.net).toFixed(r.unit === "R" ? 2 : 3)}${r.unit}` : "—");

export { TRUST_URL };

/** The same answer in one line, for the pages that act on it (1 Jan 2027: the table itself is on the Record page). */
export function TrustLine({ href }) {
  const { data } = useRead(TRUST_URL, { every: 30 * 60000, topics: ["daypicks"] });
  const t = data && data.trust;
  if (!t) return null;
  return (
    <p className="fs-trustline">
      <b>
        {t.proven} of {t.of} proven.
      </b>{" "}
      {t.text} <a href={href}>See the record</a>
    </p>
  );
}

export default function TrustBoard() {
  const { data, error } = useRead(TRUST_URL, { every: 30 * 60000, topics: ["daypicks"] });
  const t = data && data.trust;
  if (!t) return <p className="fs-dim">{error ? `The records could not be read: ${error}` : "Reading the records…"}</p>;
  return (
    <section className="fs-box fs-trust" aria-labelledby="fs-trust-h">
      <header className="fs-box__head">
        <h2 id="fs-trust-h">How far to rely on it</h2>
        <span className="fs-pill">
          {t.proven} of {t.of} proven
        </span>
      </header>
      <p>{t.text}</p>
      {t.rows.length > 0 && (
        <table>
          <thead>
            <tr>
              <th scope="col">What it says</th>
              <th scope="col">A call, after charges</th>
              <th scope="col">Record</th>
              <th scope="col">Rely on it?</th>
            </tr>
          </thead>
          <tbody>
            {t.rows.map((r) => (
              <tr key={r.id}>
                <th scope="row">
                  {r.name} <small>{r.where}</small>
                </th>
                <td className={r.few ? "" : r.net > 0 ? "is-up" : r.net < 0 ? "is-down" : ""}>{result(r)}</td>
                <td>
                  {r.n ? `${r.n.toLocaleString("en-IN")} calls, ${r.sessions} sessions` : "none yet"}
                  {r.note && <small>{r.note}</small>}
                </td>
                <td>
                  <Trust proof={r.proof} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="fs-note">{t.rule} 1R is what the trade risks: entry to stop. A measured past, not a promise.</p>
    </section>
  );
}
