// The market in full, on the Research page (1 Jan 2027; it stood on /vdesk's home, which has one line of it now and a link here): what to
// know before a trade, the charts, the AI analysis of 7:30 AM and the market briefing. The panels are the home's own (home/*): the same
// reads, the same figures. Nothing here places an order; the briefing runs on free models by itself, a paid model only on a press.
import React from "react";
import "../../home-kite.css";
import "../../home-soft.css";
import "../../home-compact.css";
import "../../home/first-sight.css";
import "../../home/home-desk.css";
import { adminPath } from "../../paths";
import Analytics from "../../home/Analytics";
import { MarketRead } from "../../home/MarketPanels";
import MorningAiPanel from "../../home/MorningAiPanel";
import { useDeskData, useMarketData } from "../../home/useHomeData";
import PageAi, { usePageReview } from "../review/PageAi";

const page = (view) => `${adminPath("/stock-report")}?view=${view}`;
const deskOf = (symbol) => `${adminPath("/stock-report")}?s=${encodeURIComponent(symbol)}`;

export default function MarketToday({ onOpen }) {
  const { context, setup, expiries, alerts, status } = useMarketData(true);
  const desk = useDeskData({ analytics: true, live: Boolean(status && status.mode === "kite"), open: Boolean(status && status.marketHours) });
  const [brief, reload] = usePageReview("home");
  return (
    <div className="hm hm--kite hm--soft hm--compact hm--house hm--in">
      <div className="hm-main">
        <div className="fs">
          <MarketRead context={context} setup={setup} expiries={expiries} alerts={alerts} setupHref={page("setup")} calendarHref={page("calendar")} />
          <MorningAiPanel onOpen={onOpen} />
          <div className="fs-brief">
            <PageAi page="home" title="AI market briefing" data={brief} onDone={reload} onOpen={onOpen} compact />
          </div>
          <Analytics context={context} setup={setup} board={desk.board} boardError={desk.boardError} social={desk.social} deskOf={deskOf} screenerHref={page("screener")} setupHref={page("setup")} socialHref={adminPath("/social")} />
        </div>
      </div>
    </div>
  );
}
