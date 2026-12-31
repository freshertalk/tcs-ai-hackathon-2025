// "Today's shortlist" (31 Dec 2026): the one list to start from. Stocks of the Day, the Ten at 8 AM and the Top 10 each picked stocks on a
// page of their own; the server already weighs them together (server/onelist.js: the same side on more lists and the better record first, a
// stock the lists disagree on left out). The three lists stay one tab away, with their reasons and levels.
import React from "react";
import Trust from "../Trust";
import { num, percent, price, tone } from "./homeData";

export default function Shortlist({ view, error, live = {}, deskOf }) {
  const one = view && view.oneList;
  if (!one) return <p className="fs-dim">{error ? `The shortlist could not be read: ${error}` : view ? "No list is made for this session yet." : "Reading the shortlist…"}</p>;
  const snap = view.snap && !view.stale ? view.snap.list || [] : [];
  const today = new Map(snap.map((x) => [x.symbol, x]));
  return (
    <section className="fs-box fs-short" aria-labelledby="fs-short-h">
      <header className="fs-box__head">
        <h2 id="fs-short-h">Today&rsquo;s shortlist</h2>
        <span className="fs-pill">
          {one.shortlist.length} from {one.of} list{one.of === 1 ? "" : "s"}
        </span>
      </header>
      <p>{one.text}</p>
      {one.shortlist.length > 0 ? (
        <table>
          <thead>
            <tr>
              <th scope="col">Stock</th>
              <th scope="col">Price</th>
              <th scope="col">Side</th>
              <th scope="col">Entry · stop · target</th>
              <th scope="col">On</th>
              <th scope="col">Rely on it?</th>
            </tr>
          </thead>
          <tbody>
            {one.shortlist.map((x) => {
              const own = today.get(x.symbol);
              const tick = live[x.symbol] || {};
              const last = num(tick.last) ? tick.last : own ? own.price : null;
              const chg = num(tick.changePct) ? tick.changePct : own ? own.changePct : null;
              const plan = own && own.side === x.side ? own.plan : null;
              return (
                <tr key={x.symbol}>
                  <th scope="row">
                    <a href={deskOf(x.symbol)} target="_blank" rel="noopener noreferrer" aria-label={`Open ${x.symbol} on the Desk`}>
                      {x.symbol}
                    </a>
                  </th>
                  <td>
                    {num(last) ? price(last) : "—"} {num(chg) && <em className={tone(chg)}>{percent(chg)}</em>}
                  </td>
                  <td className={x.side === "long" ? "is-up" : "is-down"}>{x.side === "long" ? "▲ Long" : "▼ Short"}</td>
                  <td>{plan ? `${price(plan.entry)} · ${price(plan.stop)} · ${price(plan.target)}` : "on the Desk"}</td>
                  <td>{x.lists.filter((l) => l.side).map((l) => l.name).join(", ")}</td>
                  <td>
                    <Trust proof={x.proof} tip={x.text} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p className="fs-dim">No stock has a side on any list now.</p>
      )}
      <p className="fs-note">The same side on more lists stands higher. Lists that agree are no proof: only a list&rsquo;s own record is.</p>
    </section>
  );
}
