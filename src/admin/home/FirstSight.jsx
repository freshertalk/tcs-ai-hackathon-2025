// /vdesk's first screen (28 Nov 2026, the owner: "all details required for stock analysis must be displayed on front … keep all
// first sight information on upfront"): the indices, the status line, your account beside what to know before a trade, and your open
// positions. Since 29 Nov 2026 also, upfront: each index's day as a line and the tide as a dial, the AI market briefing beside today's
// Stocks of the Day, and the market's charts. Each block can be switched off under Customize; a block that is off reads nothing.
// No order can be sent from here; the briefing runs on NVIDIA's free models by itself, a paid model only on a press.

import React, { useMemo, useRef } from "react";
import "./first-sight.css";
import "./home-desk.css";
import { adminPath } from "../paths";
import { useExchangeNow } from "../clock/exchangeClock";
import { INDICES, accountNumbers, indexCells, watchSummary } from "./homeData";
import { useLiveTicks } from "../stock/analyzer/liveTicks";
import { useAccountData, useDeskData, useInPlay, useMarketData } from "./useHomeData";
import { sparkOf, topPicks, movers } from "./pulse";
import Analytics from "./Analytics";
import PicksPanel from "./PicksPanel";
import TenPanel from "./TenPanel";
import MorningAiPanel from "./MorningAiPanel";
import PageAi, { usePageReview } from "../stock/review/PageAi";
import { IndexStrip, MarketRead, priceStamp } from "./MarketPanels";
import { AccountPanel, PositionsNow } from "./AccountPanels";
import Fold from "./Fold";
import { HomePart } from "./HomeParts";
import BenchPanel from "./BenchPanel";
import { Cockpit, InPlay } from "./Cockpit";
import Ideas from "./Ideas";
import Shortlist from "./Shortlist";
import TrustBoard from "./TrustBoard";

const terminal = (view, symbol) => {
  const q = [view ? `view=${view}` : "", symbol ? `s=${encodeURIComponent(symbol)}` : ""].filter(Boolean).join("&");
  return `${adminPath("/stock-report")}${q ? `?${q}` : ""}`;
};
const deskOf = (symbol) => terminal("", symbol);
const IST = 5.5 * 3600000;

/** The AI market briefing: read here only while it is shown, so a switched-off briefing asks nothing. */
function Briefing({ onOpen }) {
  const [d, reload] = usePageReview("home");
  return (
    <div className="fs-brief">
      <PageAi page="home" title="AI market briefing" data={d} onDone={reload} onOpen={onOpen} compact />
    </div>
  );
}

/** The blocks of each part of the page, in their order: the money and what is at risk first, then the market, then what is in play. */
const PARTS = { today: ["cockpit", "positions", "indices", "inplay", "trust"], ideas: ["ideas", "before"], account: ["account"], market: ["analytics", "bench"] };

/**
 * @param tab         30 Dec 2026: the open part of the page (home/HomeParts.jsx). The blocks then stand in their parts, and what a part
 *                    needs is read once it has been opened. `slots`: { [part]: { top, end } }, what the page itself puts in a part.
 *                    Without a tab every block is drawn, one under the other.
 * @param own         may this person see an account here: the owner, a superadmin, or a member with their own Zerodha account
 * @param statusLine  the page's status row (Dashboard.jsx), shown under the indices
 * @param ns          the next-session answer (11 Dec 2026): the "Trading now" band reads the session's times and phases from it
 * @param launch      [{ label, href }] the trading workspaces "Trading now" opens
 */
export default function FirstSight({ own, show, statusLine = null, ns = null, launch = [], tab = "", slots = {} }) {
  const seen = useRef({});
  if (tab) seen.current[tab] = true;
  const opened = (id) => !tab || Boolean(seen.current[id]);
  const market = show.market !== false;
  const mine = own && show.account !== false;
  // the briefing, the picks and the charts belong to the market's half: off with it
  const briefing = market && show.briefing !== false;
  const withPicks = market && show.picks !== false;
  const analytics = market && show.analytics !== false;
  // the bench's verdicts (phase 4): read once when shown; off with the market half or on its own under Customize
  const bench = market && show.bench !== false;
  // "Trading now" and "In play" (11 Dec 2026): on unless switched off under Customize; in play belongs to the market's half
  const cockpit = show.cockpit !== false;
  const data = useMarketData(market);
  const acct = useAccountData(mine);
  const now = useExchangeNow(60000);
  const { context, setup, expiries, alerts, status } = data;
  // LIVE (28 Nov 2026, the owner: "in sync with Kite without any delay"): the indices, the watchlist and the open positions on
  // Zerodha's tick stream, merged over the timed read — so each figure moves with the ticks (redrawn once a second) instead of
  // waiting for the next read. Outside market hours, or without the stream, the timed read alone is shown as before.
  const positionSyms = ((acct.summary && acct.summary.positions && acct.summary.positions.net) || []).filter((p) => p.exchange === "NSE" && p.quantity !== 0).map((p) => p.symbol);
  const desk = useDeskData({ analytics: analytics && opened("market"), picks: withPicks && opened("ideas"), sparks: market, live: Boolean(status && status.mode === "kite"), open: Boolean(status && status.marketHours) });
  const inPlay = useInPlay(market && cockpit, Boolean(status && status.marketHours));
  const picks = useMemo(() => topPicks(desk.daypicks), [desk.daypicks]);
  const moved = useMemo(() => movers(desk.board), [desk.board]);
  const listed = (desk.daypicks && desk.daypicks.oneList && desk.daypicks.oneList.shortlist) || [];
  const shownSyms = [...((picks && picks.picks) || []), ...listed, ...moved.gainers, ...moved.losers].map((x) => x.symbol);
  const tickSyms = market ? [...new Set([...INDICES.map((i) => i.symbol), ...positionSyms, ...shownSyms, ...((status && status.watchlist) || [])])].slice(0, 80) : [];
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
  // the board's prices move with the ticks too
  const board = useMemo(() => {
    const b = desk.board;
    const ticks = live.slow || {};
    if (!b || !b.rows || !Object.keys(ticks).length) return b;
    return { ...b, rows: b.rows.map((r) => (ticks[r.symbol] && typeof ticks[r.symbol].last === "number" ? { ...r, last: ticks[r.symbol].last, changePct: typeof ticks[r.symbol].changePct === "number" ? ticks[r.symbol].changePct : r.changePct } : r)) };
  }, [desk.board, live.slow]);
  const todayIst = new Date(now + IST).toISOString().slice(0, 10);
  const sparks = {};
  for (const c of cells) {
    const line = sparkOf(desk.candles[c.symbol], { last: c.last, today: todayIst });
    if (line) sparks[c.symbol] = line;
  }
  const openDesk = (symbol) => window.open(deskOf(symbol), "_blank", "noopener,noreferrer");
  if (!tab && !market && !mine && !statusLine && !cockpit) return null;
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
    status: statusLine ? <React.Fragment key="status">{statusLine}</React.Fragment> : null,
    // 13 Dec 2026: the three sections that each list stocks to look at are one, with a tab each (home/Ideas.jsx)
    ideas: (briefing || withPicks) && (
      <Fold key="ideas" id="ideas" title="Ideas for today" jump="Ideas">
        <Ideas
          now={now}
          tabs={[
            withPicks && {
              id: "short",
              label: "Today’s shortlist",
              tip: "One list from the three: the stocks they agree on first, each with what such picks have been worth.",
              node: (
                <div className="fs-duo is-single">
                  <Shortlist view={desk.daypicks} error={desk.daypicksError} live={live.slow || {}} deskOf={deskOf} />
                </div>
              ),
            },
            withPicks && {
              id: "picks",
              label: "Stocks of the Day",
              tip: "Today's intraday long and short calls from the NIFTY 500, each recorded and checked.",
              node: (
                <div className="fs-duo is-single">
                  <PicksPanel picks={picks} error={desk.daypicksError} live={live.slow || {}} deskOf={deskOf} allHref={`${terminal("research")}&part=day`} />
                </div>
              ),
            },
            withPicks && { id: "ten", label: "Ten at 8 AM", tip: "The ten NIFTY 100 stocks published at 8:00 AM for the session.", node: <TenPanel ten={desk.ten} error={desk.tenError} deskOf={deskOf} allHref={`${terminal("research")}&part=ten`} /> },
            briefing && { id: "morning", label: "7:30 AM AI", tip: "The one AI analysis of the morning, run at 7:30 AM on a trading day.", node: <MorningAiPanel onOpen={openDesk} /> },
            briefing && {
              id: "brief",
              label: "AI briefing",
              tip: "The market briefing: NVIDIA's free models write it by themselves; a paid model only when you press.",
              node: (
                <div className="fs-duo is-single">
                  <Briefing onOpen={openDesk} />
                </div>
              ),
            },
          ].filter(Boolean)}
        />
      </Fold>
    ),
    account: mine && (
      <Fold key="account" id="account" title="Account" note="margin, positions, holdings, today's orders">
        <AccountPanel status={acct.status} account={account} error={acct.errors.summary || acct.errors.status} positionsHref={terminal("account")} deskHref={terminal("")} />
      </Fold>
    ),
    before: market && (
      <Fold key="before" id="before-you-trade" title="Before you trade" note="the morning's lean, index levels, option chain, expiries">
        <MarketRead context={context} setup={setup} expiries={expiries} alerts={alerts} setupHref={terminal("setup")} calendarHref={terminal("calendar")} />
      </Fold>
    ),
    positions: mine && (
      <Fold key="open-positions" id="open-positions" title="Open positions">
        <PositionsNow account={account} deskOf={deskOf} positionsHref={terminal("account")} />
      </Fold>
    ),
    analytics: analytics && (
      <Fold key="analytics" id="analytics" title="Market analytics" jump="Analytics" note="breadth, sectors, movers, build-ups, world cues">
        <Analytics context={context} setup={setup} board={board} boardError={desk.boardError} social={desk.social} deskOf={deskOf} screenerHref={terminal("screener")} setupHref={terminal("setup")} socialHref={adminPath("/social")} />
      </Fold>
    ),
    // 31 Dec 2026: every engine's own record after charges in one table; the bench's full account stays in the market part
    trust: bench && (
      <Fold key="trust" id="trust" title="How far to rely on it" jump="">
        <TrustBoard />
      </Fold>
    ),
    bench: bench && (
      <Fold key="bench" id="bench" title="Which engines are proven" jump="Proven" note="the bench's verdicts on every engine and forecast" startClosed>
        <BenchPanel />
      </Fold>
    ),
  };
  if (!tab) return <div className="fs">{["cockpit", "indices", "inplay", "trust", "positions", "account", "before", "status", "ideas", "analytics", "bench"].map((k) => blocks[k] || null)}</div>;
  return Object.keys(PARTS).map((id) => {
    const { top = null, end = null } = slots[id] || {};
    return (
      <HomePart key={id} id={id} tab={tab}>
        {top}
        <div className="fs">{PARTS[id].map((k) => blocks[k] || null)}</div>
        {end}
      </HomePart>
    );
  });
}
