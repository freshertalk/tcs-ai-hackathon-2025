// The Desk's charts and AI analyst for the open stock (28 Nov 2026, the owner: "Desk … NVIDIA free AI by default automatically,
// the option to choose paid models; Google-like charts; vibrant colours"). The charts come from the Desk's own analysis of the
// stock; the AI analyst is the same one as Research → Stock research (server/stock-research.js), so a reading written on either
// page shows on both: NVIDIA's free models read the stock by themselves once per session phase, a paid model only on a press.
// Below the analyst, your record on the stock with its repeated mistakes (owner only).
// 30 Dec 2026: a tab of the Desk ("At a glance"). It is still read when a stock is opened, because that read is what starts the free
// analyst; the Desk holds it (useDeskReview) and only its drawing waits for the tab.
import React, { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { everyVisible } from "../../visible";
import { Analyst, RecordDonut } from "../trade/StockResearch";
import StockInsights from "./insights/Stock";
import "./review.css";

export function useDeskReview(symbol) {
  const [d, setD] = useState(null);
  const load = useCallback(
    () =>
      api(`/api/admin/research/stock/${encodeURIComponent(symbol)}`)
        .then(setD)
        .catch(() => {}),
    [symbol]
  );
  useEffect(() => {
    setD(null);
    load();
    return everyVisible(load, 120000, { topics: ["research"] });
  }, [load]);
  const running = Boolean(d && d.ai && d.ai.running);
  useEffect(() => {
    if (!running) return undefined;
    const id = setInterval(load, 8000);
    return () => clearInterval(id);
  }, [running, load]);
  return { d, load };
}

export default function DeskReview({ symbol, a, price, review: { d, load } }) {
  const h = d && d.history;
  return (
    <div className="rv-desk">
      <StockInsights symbol={symbol} a={a} price={price} events={d ? d.events : null} />
      {d && <Analyst ai={d.ai} symbol={symbol} onDone={load} />}
      {h && h.totals && h.totals.trades > 0 && (
        <section className="an-card rv-ins" aria-labelledby="rv-rec-h">
          <header className="rv-ins__head">
            <h3 id="rv-rec-h">Your record on {symbol}</h3>
            <p className="rv-dim">
              {h.totals.trades} trades · {h.totals.wins} won · {h.totals.repeats} repeated mistake{h.totals.repeats === 1 ? "" : "s"}
              {h.habits && h.habits[0] ? ` · most often: ${h.habits[0].title} (${h.habits[0].onThisStock}× here)` : ""}
            </p>
          </header>
          <RecordDonut outcomes={h.outcomes || []} />
        </section>
      )}
    </div>
  );
}
