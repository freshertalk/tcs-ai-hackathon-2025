// First-sight charts for the Advisor and the Screener (28 Nov 2026, the owner: "Google like analytics, charts, diagrams, pie charts …
// vibrant appropriate colours"). Worked out from the board each page already holds: nothing more is read.
import React from "react";
import { Bars, Donut, Histogram } from "./charts";
import "./review.css";

const fin = (x) => typeof x === "number" && Number.isFinite(x);
const pc = (x, d = 2) => (fin(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(d)}%` : "—");
const GRADE_CLS = { A: "is-a", B: "is-b", C: "is-c" };

/* ------------------------------------------------------------------ the Advisor */
export function AdvisorInsights({ rows, onPick }) {
  const avail = rows.filter((r) => r.available);
  const graded = avail.filter((r) => r.best && r.best.grade);
  const n = (g) => graded.filter((r) => r.best.grade === g).length;
  const none = avail.length - graded.length;
  const fav = graded.filter((r) => r.best.grade !== "C");
  const long = graded.filter((r) => r.best.side === "long").length;
  const short = graded.filter((r) => r.best.side === "short").length;
  const day = graded.filter((r) => r.best.kind === "day").length;
  const swing = graded.filter((r) => r.best.kind === "swing").length;
  const order = { A: 0, B: 1, C: 2 };
  const byWin = [...graded].sort((a, b) => order[a.best.grade] - order[b.best.grade] || (b.best.winPct || 0) - (a.best.winPct || 0)).slice(0, 12);
  const byR = [...graded].filter((r) => fin(r.best.expR)).sort((a, b) => b.best.expR - a.best.expR).slice(0, 12);
  return (
    <section className="an-card rv-ins" aria-labelledby="rv-adv-h">
      <header className="rv-ins__head">
        <h3 id="rv-adv-h">The board at a glance</h3>
        <p className="rv-dim">
          {avail.length} stocks measured · {fav.length} favourable with a forward test behind them (A or B)
        </p>
      </header>
      <div className="rv-ins__grid">
        <div className="rv-tile">
          <h4>Grades today</h4>
          <Donut
            label="Grades today"
            centre={avail.length}
            sub="stocks"
            parts={[
              { id: "A", label: "A · proven", value: n("A"), cls: "is-a" },
              { id: "B", label: "B · promising", value: n("B"), cls: "is-b" },
              { id: "C", label: "C · not proven", value: n("C"), cls: "is-c" },
              { id: "none", label: "No edge", value: none, cls: "is-none" },
            ]}
          />
        </div>
        <div className="rv-tile">
          <h4>Side and horizon of the best reading</h4>
          <Donut label="Long against short" sub="long" centre={`${Math.round((long / (long + short || 1)) * 100)}%`} parts={[{ id: "long", label: "Long", value: long, cls: "is-long" }, { id: "short", label: "Short", value: short, cls: "is-short" }]} size={112} />
          <Donut label="Day against swing" sub="day trades" centre={`${Math.round((day / (day + swing || 1)) * 100)}%`} parts={[{ id: "day", label: "Day trade", value: day, cls: "is-day" }, { id: "swing", label: "Swing (10 days)", value: swing, cls: "is-swing" }]} size={112} />
        </div>
        <div className="rv-tile rv-tile--wide">
          <h4>How often like days made money (best reading of each stock)</h4>
          <Bars
            onPick={onPick}
            rows={byWin.map((r) => ({ key: r.symbol, label: r.symbol, value: r.best.winPct || 0, cls: GRADE_CLS[r.best.grade], words: `${Math.round(r.best.winPct || 0)}% · ${r.best.grade}`, note: `${r.symbol}: ${r.best.kind === "day" ? "day" : "swing"} ${r.best.side}, ${Math.round(r.best.winPct || 0)}% of ${r.best.n} like days made money, grade ${r.best.grade}` }))}
            empty="No stock has a graded reading yet."
          />
        </div>
        <div className="rv-tile rv-tile--wide">
          <h4>Average result of like days, in R (risk units)</h4>
          <Bars signed onPick={onPick} rows={byR.map((r) => ({ key: r.symbol, label: r.symbol, value: r.best.expR, words: `${r.best.expR > 0 ? "+" : ""}${r.best.expR.toFixed(2)}R`, note: `${r.symbol}: average ${r.best.expR.toFixed(2)}R over ${r.best.n} like days` }))} empty="No average result yet." />
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ the Screener */
const RSI_BUCKETS = [
  { key: "lt30", label: "< 30", test: (v) => v < 30, cls: "is-down2" },
  { key: "30", label: "30–40", test: (v) => v >= 30 && v < 40, cls: "is-down1" },
  { key: "40", label: "40–50", test: (v) => v >= 40 && v < 50, cls: "is-mid" },
  { key: "50", label: "50–60", test: (v) => v >= 50 && v < 60, cls: "is-mid" },
  { key: "60", label: "60–70", test: (v) => v >= 60 && v < 70, cls: "is-up1" },
  { key: "gt70", label: "≥ 70", test: (v) => v >= 70, cls: "is-up2" },
];
export function ScreenerInsights({ rows, breadth, indexName, onPick }) {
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
        <div className="rv-tile">
          <h4>Against VWAP</h4>
          <Donut label="Against VWAP" centre={above} sub="above VWAP" parts={[{ id: "above", label: "Above VWAP", value: above, cls: "is-long" }, { id: "below", label: "Below VWAP", value: vw.length - above, cls: "is-short" }]} />
        </div>
        <div className="rv-tile">
          <h4>RSI spread ({rsi.length} stocks)</h4>
          <Histogram label="RSI spread" buckets={RSI_BUCKETS.map((b) => ({ key: b.key, label: b.label, value: rsi.filter((r) => b.test(r.rsi)).length, cls: b.cls }))} />
        </div>
        <div className="rv-tile rv-tile--wide">
          <h4>Leaders and laggards today</h4>
          <Bars signed onPick={onPick} rows={[...tops, ...bottoms].map((r) => ({ key: r.symbol, label: r.symbol, value: r.changePct, words: pc(r.changePct), note: `${r.symbol} ${pc(r.changePct)}${fin(r.rsi) ? ` · RSI ${r.rsi.toFixed(0)}` : ""}` }))} empty="No prices yet." />
        </div>
        <div className="rv-tile rv-tile--wide">
          <h4>Heaviest trading against normal (today's value ÷ 20-day average)</h4>
          <Bars onPick={onPick} rows={heavy.map((r) => ({ key: r.symbol, label: r.symbol, value: r.relTurnover, cls: r.changePct >= 0 ? "is-up" : "is-down", words: `${r.relTurnover.toFixed(1)}× · ${pc(r.changePct, 1)}`, note: `${r.symbol}: ${r.relTurnover.toFixed(1)}× its usual value traded` }))} empty="Turnover against normal needs the stored history." />
        </div>
      </div>
    </section>
  );
}
