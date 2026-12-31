// The three lists that pick stocks for a day, told as one (30 Dec 2026): Stocks of the Day, the Ten at 8 AM and the Top 10. The
// server (server/onelist.js) gives every stock one status; each page shows it on the stock, and above its list what the lists
// say together with each list's own record. How strongly a stock is worded is decided by that record.
import React from "react";
import Trust from "../../Trust";

/** One line on a stock of any of the lists. */
export function AgreeLine({ agree, className = "t10-dim" }) {
  if (!agree || agree.status === "flat") return null;
  return <p className={className}>{agree.side && <Trust proof={agree.proof} tip={agree.text} />} {agree.status === "disagree" ? <b>{agree.text}</b> : agree.text}</p>;
}

export const disagrees = (x) => Boolean(x && x.agree && x.agree.status === "disagree");

/** Above a list: what the lists say together; each list's record and the shared shortlist one press away. */
export default function OneList({ one, onOpen }) {
  if (!one || !one.of) return null;
  return (
    <details className="an-card t10-more" data-jump="All lists">
      <summary>
        <b>Three lists, one answer.</b> {one.text}
      </summary>
      <table className="t10-mini">
        <thead>
          <tr>
            <th scope="col">List</th>
            <th scope="col">Its own record</th>
          </tr>
        </thead>
        <tbody>
          {one.lists.map((l) => (
            <tr key={l.id}>
              <th scope="row">
                {l.name} ({l.n})
              </th>
              <td><Trust proof={l.proof} /> {l.text}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {one.shortlist.length > 0 && (
        <table className="t10-mini">
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Stock</th>
              <th scope="col">What the lists say</th>
            </tr>
          </thead>
          <tbody>
            {one.shortlist.map((x) => (
              <tr key={x.symbol}>
                <th scope="row">{x.rank}</th>
                <td>
                  <button type="button" className="sd-sym" style={{ overflowWrap: "normal" }} onClick={() => onOpen && onOpen(x.symbol)}>
                    {x.symbol}
                  </button>
                </td>
                <td><Trust proof={x.proof} /> {x.text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="t10-dim">A stock long on one list and short on another is left out and has no rank. Lists that agree are no proof: only a list&rsquo;s own record is.</p>
    </details>
  );
}
