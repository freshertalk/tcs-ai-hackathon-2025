// First-sight charts for the Screener (28 Nov 2026), worked out from the readings the page already holds: nothing more is read.
// One file for each page (30 Dec 2026): a page carries its own charts and not the other four.
import React from "react";
import { Bars, Donut, Histogram } from "../charts";
import { fin, pc } from "./words";
import "../review.css";

const RSI_BUCKETS = [
  { key: "lt30", label: "< 30", test: (v) => v < 30, cls: "is-down2" },
  { key: "30", label: "30–40", test: (v) => v >= 30 && v < 40, cls: "is-down1" },
  { key: "40", label: "40–50", test: (v) => v >= 40 && v < 50, cls: "is-mid" },
  { key: "50", label: "50–60", test: (v) => v >= 50 && v < 60, cls: "is-mid" },
  { key: "60", label: "60–70", test: (v) => v >= 60 && v < 70, cls: "is-up1" },
  { key: "gt70", label: "≥ 70", test: (v) => v >= 70, cls: "is-up2" },
];
export default function ScreenerInsights({ rows, breadth, indexName, onPick }) {
  const moved = rows.filter((r) => fin(r.changePct)).sort((a, b) => b.changePct - a.changePct);
  const tops = moved.slice(0, 6);
  const bottoms = moved.slice(-6).reverse().filter((r) => !tops.includes(r));
  const vw = rows.filter((r) => fin(r.vsVwapPct));
  const above = vw.filter((r) => r.vsVwapPct > 0).length;
  const rsi = rows.filter((r) => fin(r.rsi));
  const heavy = rows.filter((r) => fin(r.relTurnover)).sort((a, b) => b.relTurnover - a.relTurnover).slice(0, 8);
  const near = rows.filter((r) => fin(r.fromHigh52Pct) && r.fromHigh52Pct > -2).length;
  const nearLow = rows.filter((r) => fin(r.fromLow52Pct) && r.fromLow52Pct < 2).length;
  const avg = moved.length ? moved.reduce((a, r) => a + r.changePct, 0) / moved.length : null;
  return (
    <section className="rv-ins rv-ins--flat" aria-labelledby="rv-scr-h">
      <header className="rv-ins__head">
        <h3 id="rv-scr-h">{indexName || "The index"} at a glance</h3>
        <p className="rv-dim">
          average move {pc(avg)} · {near} near the 52-week high · {nearLow} near the 52-week low
        </p>
      </header>
      <div className="rv-ins__grid">
        <div className="rv-tile">
          <h4>Breadth</h4>
          <Donut
            label="Breadth"
            centre={breadth ? breadth.advances : 0}
            sub="advancing"
            parts={[
              { id: "up", label: "Advancing", value: breadth ? breadth.advances : 0, cls: "is-long" },
              { id: "down", label: "Declining", value: breadth ? breadth.declines : 0, cls: "is-short" },
              { id: "flat", label: "Unchanged", value: breadth ? breadth.unchanged : 0, cls: "is-none" },
            ]}
          />
        </div>
        {vw.length > 0 && (
          <div className="rv-tile">
            <h4>Against VWAP</h4>
            <Donut label="Against VWAP" centre={above} sub="above VWAP" parts={[{ id: "above", label: "Above VWAP", value: above, cls: "is-long" }, { id: "below", label: "Below VWAP", value: vw.length - above, cls: "is-short" }]} />
          </div>
        )}
        {rsi.length > 0 && (
          <div className="rv-tile">
            <h4>RSI spread ({rsi.length} stocks)</h4>
            <Histogram label="RSI spread" buckets={RSI_BUCKETS.map((b) => ({ key: b.key, label: b.label, value: rsi.filter((r) => b.test(r.rsi)).length, cls: b.cls }))} />
          </div>
        )}
        <div className="rv-tile rv-tile--wide">
          <h4>Leaders and laggards today</h4>
          <Bars signed onPick={onPick} rows={[...tops, ...bottoms].map((r) => ({ key: r.symbol, label: r.symbol, value: r.changePct, words: pc(r.changePct), note: `${r.symbol} ${pc(r.changePct)}${fin(r.rsi) ? ` · RSI ${r.rsi.toFixed(0)}` : ""}` }))} empty="No prices yet." />
        </div>
        {heavy.length > 0 && (
          <div className="rv-tile rv-tile--wide">
            <h4>Heaviest trading against normal (today's value ÷ 20-day average)</h4>
            <Bars onPick={onPick} rows={heavy.map((r) => ({ key: r.symbol, label: r.symbol, value: r.relTurnover, cls: r.changePct >= 0 ? "is-up" : "is-down", words: `${r.relTurnover.toFixed(1)}× · ${pc(r.changePct, 1)}`, note: `${r.symbol}: ${r.relTurnover.toFixed(1)}× its usual value traded` }))} />
          </div>
        )}
      </div>
    </section>
  );
}
