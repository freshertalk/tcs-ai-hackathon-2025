// /vdesk's first screen: "Trading now", your open positions, the indices, what is in play; then the ideas, the account and the market in
// one line each (Summary.jsx, 1 Jan 2027: the full parts are in the terminal, which has a page for each), and how far to rely on it all.
// In market hours "Trading now" stands above the controls, at the very top; outside them it follows the next trading day's card. Each
// block can be switched off under Customize; a block that is off reads nothing. No order can be sent from here but by a press that opens
// the order window in the terminal.

import React, { useMemo } from "react";
import "./first-sight.css";
import "./home-desk.css";
import { adminPath } from "../paths";
import { useExchangeNow } from "../clock/exchangeClock";
import { INDICES, accountNumbers, indexCells, watchSummary } from "./homeData";
import { useLiveTicks } from "../stock/analyzer/liveTicks";
import { useAccountData, useDeskData, useInPlay, useMarketData } from "./useHomeData";
import { sparkOf } from "./pulse";
import { IndexStrip, priceStamp } from "./MarketPanels";
import { PositionsNow } from "./AccountPanels";
import Fold from "./Fold";
import { HomePart } from "./HomeParts";
import { Cockpit, InPlay } from "./Cockpit";
import Summary from "./Summary";
import { TrustLine } from "./TrustBoard";

const terminal = (view, symbol) => {
  const q = [view ? `view=${view}` : "", symbol ? `s=${encodeURIComponent(symbol)}` : ""].filter(Boolean).join("&");
  return `${adminPath("/stock-report")}${q ? `?${q}` : ""}`;
};
const deskOf = (symbol) => terminal("", symbol);
const IST = 5.5 * 3600000;

const ORDER = ["cockpit", "positions", "indices", "inplay", "summary", "trust"];

/**
 * @param own         may this person see an account here: the owner, a superadmin, or a member with their own Zerodha account
 * @param trades      may this person open the Journal (superadmins)
 * @param ns          the next-session answer: the "Trading now" band reads the session's times and phases from it
 * @param launch      [{ label, href }] the trading workspaces "Trading now" opens
 * @param live        market hours: "Trading now" leads the page, above `controls` and `row`
 * @param shown       is the page's Today part open; `controls`, `row` the page's controls and its row of tabs; `top`, `end` what
 *                    the page itself puts first and last in Today
 */
export default function FirstSight({ own, trades = false, show, ns = null, launch = [], live: leads = false, shown = true, controls = null, row = null, top = null, end = null }) {
  const market = show.market !== false;
  const mine = own && show.account !== false;
  const withPicks = market && show.picks !== false;
  // "Trading now" and "In play" (11 Dec 2026): on unless switched off under Customize; in play belongs to the market's half
  const cockpit = show.cockpit !== false;
  const data = useMarketData(market);
  const acct = useAccountData(mine);
  const now = useExchangeNow(60000);
  const { context, setup, status } = data;
  // LIVE (28 Nov 2026, the owner: "in sync with Kite without any delay"): the indices, the watchlist and the open positions on
  // Zerodha's tick stream, merged over the timed read — so each figure moves with the ticks (redrawn once a second) instead of
  // waiting for the next read. Outside market hours, or without the stream, the timed read alone is shown as before.
  const positionSyms = ((acct.summary && acct.summary.positions && acct.summary.positions.net) || []).filter((p) => p.exchange === "NSE" && p.quantity !== 0).map((p) => p.symbol);
  const desk = useDeskData({ picks: withPicks, sparks: market, live: Boolean(status && status.mode === "kite"), open: Boolean(status && status.marketHours) });
  const inPlay = useInPlay(market && cockpit, Boolean(status && status.marketHours));
  const tickSyms = market ? [...new Set([...INDICES.map((i) => i.symbol), ...positionSyms, ...((status && status.watchlist) || [])])].slice(0, 80) : [];
  const live = useLiveTicks(tickSyms, Boolean(market && status && status.mode === "kite" && tickSyms.length));
  const quotes = useMemo(() => {
    const base = data.quotes;
    const ticks = live.slow || {};
    const keys = Object.keys(ticks);
    if (!keys.length) return base;
    const q = { ...((base && base.quotes) || {}) };
    for (const s of keys) if (ticks[s] && typeof ticks[s].last === "number") q[s] = { ...(q[s] || {}), ...ticks[s] };
    return { ...(base || {}), quotes: q, live: true };
  }, [data.quotes, live.slow]);
  const summary = useMemo(() => watchSummary(quotes, status && status.watchlist), [quotes, status]);
  const cells = useMemo(() => indexCells(quotes), [quotes]);
  const account = useMemo(() => accountNumbers(acct.summary, quotes, now), [acct.summary, quotes, now]);
  const todayIst = new Date(now + IST).toISOString().slice(0, 10);
  const sparks = {};
  for (const c of cells) {
    const line = sparkOf(desk.candles[c.symbol], { last: c.last, today: todayIst });
    if (line) sparks[c.symbol] = line;
  }
  // each block of the first screen, by name; the order below decides where it stands
  const blocks = {
    cockpit: cockpit && (
      <Fold key="cockpit" id="cockpit" title="Trading now" jump="">
        <Cockpit ns={ns} mine={mine} status={acct.status} account={account} accountError={acct.errors.summary || acct.errors.status || ""} launch={launch} deskHref={terminal("")} inPlay={inPlay.data} links={{ desk: deskOf, positions: terminal("account"), review: terminal("debrief") }} />
      </Fold>
    ),
    indices: market && (
      <Fold key="indices" id="indices" title="Indices" jump="">
        <IndexStrip cells={cells} context={context} watch={summary} stamp={priceStamp(status, quotes, context)} deskHref={terminal("")} sparks={sparks} />
      </Fold>
    ),
    inplay: market && cockpit && (
      <Fold key="inplay" id="in-play" title="In play" jump="">
        <InPlay data={inPlay.data} error={inPlay.error} deskOf={deskOf} watchlistHref={terminal("watchlist")} deskHref={terminal("")} />
      </Fold>
    ),
    positions: mine && (
      <Fold key="open-positions" id="open-positions" title="Open positions">
        <PositionsNow account={account} deskOf={deskOf} positionsHref={terminal("account")} />
      </Fold>
    ),
    summary: (withPicks || mine || (market && show.analytics !== false)) && (
      <Fold key="summary" id="summary" title="Ideas, account and market" jump="">
        <Summary
          show={{ ideas: withPicks, account: mine, market: market && show.analytics !== false, trades }}
          href={(view, part) => `${terminal(view)}${part ? `&part=${part}` : ""}`}
          daypicks={desk.daypicks}
          daypicksError={desk.daypicksError}
          status={acct.status}
          account={account}
          accountError={acct.errors.summary || acct.errors.status || ""}
          context={context}
          setup={setup}
        />
      </Fold>
    ),
    // every engine's own record after charges is one table on the Record page (1 Jan 2027); here it is one line
    trust: market && show.bench !== false && <TrustLine key="trust" href={terminal("record")} />,
  };
  const first = leads && blocks.cockpit;
  return (
    <>
      {first && (
        <div className="hm-main hm-lead" hidden={!shown}>
          <div className="fs">{first}</div>
        </div>
      )}
      {controls}
      {row}
      <HomePart id="today" tab={shown ? "today" : ""}>
        {top}
        <div className="fs">{ORDER.map((k) => (k === "cockpit" && first ? null : blocks[k] || null))}</div>
        {end}
      </HomePart>
    </>
  );
}
