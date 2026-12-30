// First-sight charts for the Trade setup (28 Nov 2026), worked out from the readings the page already holds: nothing more is read.
// One file for each page (30 Dec 2026): a page carries its own charts and not the other four.
import React from "react";
import { Bars } from "../charts";
import { fin, pc } from "./words";
import "../review.css";

export default function SetupInsights({ d, onPick }) {
  // 30 Dec 2026: only the stocks that stand out. The lean's votes, the build-up counts and the flows stood here a second time.
  const b = (d && (d.build || d.prevBuild)) || null;
  const deliv = ((d && d.delivery) || []).slice(0, 10);
  const banned = new Set(d && d.ban ? d.ban.symbols : []);
  const strongest = b ? [...((b.lists && b.lists["long build-up"]) || []).slice(0, 5), ...((b.lists && b.lists["short build-up"]) || []).slice(0, 5)].filter((x) => fin(x.changePct)) : [];
  if (!strongest.length && !deliv.length) return null;
  return (
    <section className="an-card rv-ins" aria-labelledby="rv-set-h">
      <header className="rv-ins__head">
        <h3 id="rv-set-h">Stocks that stand out</h3>
        <p className="rv-dim">{d.build ? "now" : "last session"} · a press opens the stock on the Desk</p>
      </header>
      <div className="rv-ins__grid">
        {strongest.length > 0 && (
          <div className="rv-tile rv-tile--wide">
            <h4>Strongest build-ups (price move, open interest)</h4>
            <Bars
              signed
              onPick={onPick}
              rows={strongest.map((x) => ({ key: x.symbol, label: x.symbol, value: x.changePct, words: `${pc(x.changePct)} · OI ${x.oiChangePct > 0 ? "+" : ""}${fin(x.oiChangePct) ? x.oiChangePct.toFixed(1) : "—"}%${banned.has(x.symbol) ? " · in the F&O ban" : ""}`, note: `${x.symbol}: price ${pc(x.changePct)}, open interest ${fin(x.oiChangePct) ? x.oiChangePct.toFixed(1) : "—"}%` }))}
            />
          </div>
        )}
        {deliv.length > 0 && (
          <div className="rv-tile rv-tile--wide">
            <h4>High delivery (delivered share of the volume)</h4>
            <Bars onPick={onPick} rows={deliv.map((x) => ({ key: x.symbol, label: x.symbol, value: x.delivPct, cls: x.changePct >= 0 ? "is-up" : "is-down", words: `${x.delivPct}% · ${x.vsAvg}×`, note: `${x.symbol}: ${x.delivPct}% delivered, ${x.vsAvg}× its average, ${pc(x.changePct)} on the day` }))} />
          </div>
        )}
      </div>
    </section>
  );
}
