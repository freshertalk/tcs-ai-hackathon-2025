// The rest of the day in one line each, with the way to all of it (1 Jan 2027). Until then the home carried the ideas, the account and the
// market in full, beside the terminal's own pages for each. Every figure is one the server or the page already has; nothing new is asked.
import React from "react";
import { num, percent, pnlWords, rupees, tone } from "./homeData";
import { sectorRows } from "./pulse";

const Row = ({ id, name, children, links }) => (
  <li className={`hs-row hs-row--${id}`}>
    <b>{name}</b>
    <p>{children}</p>
    <span className="hs-links">
      {links
        .filter(Boolean)
        .map(([label, href]) => (
          <a key={label} href={href} target="_blank" rel="noopener noreferrer">
            {label}
          </a>
        ))}
    </span>
  </li>
);

/** The shortlist in a line: each stock with its side, and how many of them have a proven record. */
function ideasLine(view, error) {
  const one = view && view.oneList;
  if (!one) return error ? `The shortlist could not be read: ${error}` : view ? "No list is made for this session yet." : "Reading the shortlist…";
  const list = one.shortlist || [];
  if (!list.length) return one.text;
  const sure = list.filter((x) => x.proof === "proven").length;
  return (
    <>
      {list.slice(0, 5).map((x, i) => (
        <React.Fragment key={x.symbol}>
          {i ? ", " : ""}
          <span className={x.side === "short" ? "is-down" : "is-up"}>{x.side === "short" ? "▼" : "▲"}</span> {x.symbol}
        </React.Fragment>
      ))}
      {list.length > 5 ? ` and ${list.length - 5} more` : ""} · {sure ? `${sure} with a proven record` : "none with a proven record yet: watch, or take them on paper"}
    </>
  );
}

function accountLine(status, account, error) {
  if (!status) return error ? `Your account could not be read: ${error}` : "Reading your account…";
  if (!status.connected) return "Zerodha is not connected: log in with the bar at the top of this page.";
  if (!account) return error ? `Your account could not be read: ${error}` : "Reading your account…";
  const { equity, holdings: h, stats } = account;
  return (
    <span className="hs-money">
      {equity ? (
        <>
          Margin free <span>{rupees(equity.available)}</span>
        </>
      ) : (
        "Margin not read"
      )}
      {h && h.rows && h.rows.length ? (
        <>
          {" "}
          · holdings <span className={tone(h.holdPnl)}>{pnlWords(h.holdPnl)}</span>
        </>
      ) : null}
      {stats ? ` · today's orders: ${stats.complete} filled, ${stats.waiting} waiting${stats.rejected ? `, ${stats.rejected} rejected` : ""}` : ""}
    </span>
  );
}

function marketLine(context, setup) {
  const tide = context && context.tide;
  const breadth = context && context.breadth;
  const lean = setup && setup.lean;
  const sectors = sectorRows(context).slice().sort((a, b) => b.changePct - a.changePct);
  const [best, worst] = [sectors[0], sectors[sectors.length - 1]];
  const parts = [
    tide && `Tide: ${tide.label}`,
    breadth && num(breadth.up) && `${breadth.up} up, ${breadth.down} down`,
    lean && lean.readings ? `morning lean: ${lean.label}` : "",
    best && worst && best !== worst ? `best ${best.name} ${percent(best.changePct)}, weakest ${worst.name} ${percent(worst.changePct)}` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "The market's reading appears with the Zerodha connection.";
}

/** @param href  (view, part) => the address of a page of the terminal; `show` { ideas, account, market, trades } which lines to draw */
export default function Summary({ show, href, daypicks, daypicksError, status, account, accountError, context, setup }) {
  if (!show.ideas && !show.account && !show.market) return null;
  return (
    <section className="fs-box hs" aria-label="Ideas, account and market in short">
      <ul>
        {show.ideas && (
          <Row id="ideas" name="Ideas" links={[["Stocks of the Day", href("research", "day")], ["Ten at 8 AM", href("research", "ten")], ["Top 10", href("research", "top")]]}>
            {ideasLine(daypicks, daypicksError)}
          </Row>
        )}
        {show.account && (
          <Row id="account" name="Account" links={[["Positions & orders", href("account")], show.trades && ["Trading days", href("journal", "days")]]}>
            {accountLine(status, account, accountError)}
          </Row>
        )}
        {show.market && (
          <Row id="market" name="Market" links={[["Before you trade, charts & AI briefing", href("research", "market")], ["Trade setup", href("setup")]]}>
            {marketLine(context, setup)}
          </Row>
        )}
      </ul>
    </section>
  );
}
