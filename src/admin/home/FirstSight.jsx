// /avp's first screen (28 Nov 2026, the owner: "all details required for stock analysis must be displayed on front … keep all
// first sight information on upfront"): the indices, the status line, your account beside what to know before a trade, and your open
// positions. Each block can be switched off under Customize; a block that is
// off reads nothing. Reads only: no AI is asked and no order can be sent from here.

import React, { useMemo } from "react";
import "./first-sight.css";
import { adminPath } from "../paths";
import { useExchangeNow } from "../clock/exchangeClock";
import { INDICES, accountNumbers, indexCells, watchSummary } from "./homeData";
import { useLiveTicks } from "../stock/analyzer/liveTicks";
import { useAccountData, useMarketData } from "./useHomeData";
import { IndexStrip, MarketRead, priceStamp } from "./MarketPanels";
import { AccountPanel, PositionsNow } from "./AccountPanels";

const terminal = (view, symbol) => {
  const q = [view ? `view=${view}` : "", symbol ? `s=${encodeURIComponent(symbol)}` : ""].filter(Boolean).join("&");
  return `${adminPath("/stock-report")}${q ? `?${q}` : ""}`;
};
const deskOf = (symbol) => terminal("", symbol);

/**
 * @param own         may this person see an account here: the owner, a superadmin, or a member with their own Zerodha account
 * @param statusLine  the page's status row (Dashboard.jsx), shown under the indices
 */
export default function FirstSight({ own, show, statusLine = null }) {
  const market = show.market !== false;
  const mine = own && show.account !== false;
  const data = useMarketData(market);
  const acct = useAccountData(mine);
  const now = useExchangeNow(60000);
  const { context, setup, expiries, alerts, status } = data;
  // LIVE (28 Nov 2026, the owner: "in sync with Kite without any delay"): the indices, the watchlist and the open positions on
  // Zerodha's tick stream, merged over the timed read — so each figure moves with the ticks (redrawn once a second) instead of
  // waiting for the next read. Outside market hours, or without the stream, the timed read alone is shown as before.
  const positionSyms = ((acct.summary && acct.summary.positions && acct.summary.positions.net) || []).filter((p) => p.exchange === "NSE" && p.quantity !== 0).map((p) => p.symbol);
  const tickSyms = market ? [...new Set([...INDICES.map((i) => i.symbol), ...((status && status.watchlist) || []), ...positionSyms])].slice(0, 80) : [];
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
  if (!market && !mine && !statusLine) return null;
  return (
    <div className="fs">
      {market && <IndexStrip cells={cells} context={context} watch={summary} stamp={priceStamp(status, quotes, context)} deskHref={terminal("")} />}
      {statusLine}
      {(market || mine) && (
        <div className={`fs-pair ${market && mine ? "" : "is-single"}`}>
          {mine && <AccountPanel status={acct.status} account={account} error={acct.errors.summary || acct.errors.status} positionsHref={terminal("account")} deskHref={terminal("")} />}
          {market && <MarketRead context={context} setup={setup} expiries={expiries} alerts={alerts} setupHref={terminal("setup")} calendarHref={terminal("calendar")} />}
        </div>
      )}
      {mine && <PositionsNow account={account} deskOf={deskOf} positionsHref={terminal("account")} />}
    </div>
  );
}
