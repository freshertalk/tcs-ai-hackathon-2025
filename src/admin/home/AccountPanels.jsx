// Your open positions on /vdesk's home, for the signed-in person's own Zerodha account, one line each at the live price. Figures only
// (nothing here places or changes an order): Manage opens the Positions page, which has the funds, the holdings, what needs a look and
// the orders.
import React from "react";
import { percent, pnlWords, price, tone } from "./homeData";

export function PositionsNow({ account, deskOf, positionsHref }) {
  if (!account || !account.open.length) return null;
  return (
    <section className="fs-box fs-pos" aria-labelledby="fs-pos-h" data-jump="Open positions">
      <header className="fs-box__head">
        <h2 id="fs-pos-h">Open positions ({account.open.length})</h2>
        <a href={positionsHref} target="_blank" rel="noopener noreferrer">
          Manage on Positions
        </a>
      </header>
      <table className="fs-table fs-table--pos">
        <thead>
          <tr>
            <th scope="col">Instrument</th>
            <th scope="col">Qty.</th>
            <th scope="col">Avg. price</th>
            <th scope="col">LTP</th>
            <th scope="col">Day</th>
            <th scope="col">P&amp;L</th>
            <th scope="col">Return</th>
            <th scope="col">Stop order</th>
            <th scope="col">Target order</th>
          </tr>
        </thead>
        <tbody>
          {account.open.map((p) => (
            <tr key={p.key}>
              <th scope="row">
                <a href={deskOf(p.symbol)} target="_blank" rel="noopener noreferrer">
                  {p.symbol}
                </a>
                <small>
                  {p.exchange} · {p.product}
                  {p.squareOff ? ` · squared off ${p.squareOff}` : ""}
                </small>
              </th>
              <td data-label="Qty." className={p.qty > 0 ? "is-long" : "is-short"}>
                {p.qty > 0 ? "+" : "−"}
                {Math.abs(p.qty).toLocaleString("en-IN")}
              </td>
              <td data-label="Avg. price">{price(p.average)}</td>
              <td data-label="LTP">{price(p.last)}</td>
              <td data-label="Day" className={tone(p.dayPct)}>
                {percent(p.dayPct)}
              </td>
              {/* the figure sits in the cell itself: a second element would be starred a second time */}
              <td data-label="P&L" className={`fs-strong ${tone(p.pnl)}`}>
                {pnlWords(p.pnl)}
              </td>
              <td data-label="Return" className={tone(p.pnlPct)}>
                {percent(p.pnlPct)}
              </td>
              <td data-label="Stop order">
                {p.stop ? (
                  <>
                    {price(p.stop.price)}
                    <small>
                      {percent(p.stop.away)} away{p.cover === "partial" ? " · part of the quantity" : ""}
                    </small>
                  </>
                ) : (
                  <span className="fs-flag">No stop order</span>
                )}
              </td>
              <td data-label="Target order">
                {p.target ? (
                  <>
                    {price(p.target.price)}
                    <small>{percent(p.target.away)} away</small>
                  </>
                ) : (
                  "—"
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="fs-note">Stops and targets are the orders waiting in today’s order book. GTT triggers are not part of it.</p>
    </section>
  );
}
