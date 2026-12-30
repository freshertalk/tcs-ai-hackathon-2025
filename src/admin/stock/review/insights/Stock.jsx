// First-sight charts for one stock on the Desk (28 Nov 2026), worked out from the readings the page already holds: nothing more is read.
// One file for each page (30 Dec 2026): a page carries its own charts and not the other four.
import React from "react";
import { Bars, Donut } from "../charts";
import { fin, shortDate } from "./words";
import "../review.css";

/** a: the Desk's analysis of the stock (server/market/analyze.js); price: the live price; events (optional): the next 30 days */
export default function StockInsights({ symbol, a, price, events = null }) {
  if (!a || !a.score) return null;
  const groups = [];
  for (const f of a.score.factors || []) {
    let g = groups.find((x) => x.name === f.group);
    if (!g) groups.push((g = { name: f.group, points: 0, max: 0 }));
    g.points += f.points || 0;
    g.max += f.max || 0;
  }
  const lv = a.levels || {};
  const px = fin(price) ? price : null;
  const away = (p) => (px && fin(p) ? ((p - px) / px) * 100 : null);
  const ladder = [...(lv.resistances || []).slice(0, 3).map((x) => ({ ...x, kind: "resistance" })), ...(lv.supports || []).slice(0, 3).map((x) => ({ ...x, kind: "support" }))]
    .map((x) => ({ ...x, d: away(x.price) ?? x.awayPct }))
    .filter((x) => fin(x.d))
    .sort((p, q) => q.d - p.d);
  const setups = a.setups || [];
  const on = setups.filter((s) => s.triggered).length;
  const near = setups.filter((s) => !s.triggered && s.total && s.met >= s.total - 1).length;
  const ind = a.indicators || {};
  const meters = [
    fin(ind.rsi14) && { key: "rsi", label: "RSI 14", value: ind.rsi14, cls: ind.rsi14 >= 70 ? "is-c" : ind.rsi14 <= 30 ? "is-b" : ind.rsi14 >= 50 ? "is-up" : "is-down", words: ind.rsi14.toFixed(1), note: "RSI: above 70 stretched up, below 30 stretched down" },
    fin(ind.adx) && { key: "adx", label: "ADX", value: ind.adx, cls: ind.adx >= 25 ? "is-k2" : "is-none", words: `${ind.adx.toFixed(1)} ${ind.adx >= 25 ? "trending" : "no trend"}`, note: "ADX: 25 or more is a trend worth following" },
    fin(ind.stochK) && { key: "stoch", label: "Stochastic %K", value: ind.stochK, cls: ind.stochK >= 80 ? "is-c" : ind.stochK <= 20 ? "is-b" : "is-k6", words: ind.stochK.toFixed(1), note: "Stochastic: above 80 stretched up, below 20 stretched down" },
    lv.week52 && fin(lv.week52.positionPct) && { key: "w52", label: "Place in 52-week range", value: lv.week52.positionPct, cls: "is-k4", words: `${Math.round(lv.week52.positionPct)}%`, note: "0% = at the 52-week low, 100% = at the high" },
  ].filter(Boolean);
  // the stock's events (expiries, results, your own) grouped by day, the next five days that have any
  const evs = [];
  for (const e of Array.isArray(events) ? events : []) {
    if (!e || !e.date || (fin(e.daysAway) && e.daysAway < 0)) continue;
    let d = evs.find((x) => x.date === e.date);
    if (!d) evs.push((d = { date: e.date, daysAway: e.daysAway, events: [] }));
    d.events.push(e);
  }
  evs.splice(5);
  return (
    <section className="an-card rv-ins" aria-labelledby="rv-stk-h">
      <header className="rv-ins__head">
        <h3 id="rv-stk-h">{symbol} at a glance</h3>
        <p className="rv-dim">
          score {a.score.value > 0 ? "+" : ""}
          {a.score.value} ({a.score.label}) · {on} setup{on === 1 ? "" : "s"} on, {near} one condition away
          {lv.atr ? ` · a usual day moves ${lv.atr.pctOfPrice}%` : ""}
        </p>
      </header>
      <div className="rv-ins__grid">
        <div className="rv-tile rv-tile--wide">
          <h4>What the score is made of (points of each group, − bearish · + bullish)</h4>
          <Bars signed rows={groups.map((g) => ({ key: g.name, label: g.name, value: g.points, cls: g.points >= 0 ? "is-up" : "is-down", words: `${g.points > 0 ? "+" : g.points < 0 ? "−" : ""}${Math.abs(g.points)} of ${g.max}`, note: `${g.name}: ${g.points} of ±${g.max} points` }))} />
        </div>
        <div className="rv-tile">
          <h4>Setups today ({setups.length} rules checked)</h4>
          <Donut label="Setups today" centre={on} sub="on today" parts={[{ id: "on", label: "On today", value: on, cls: "is-long" }, { id: "near", label: "One condition away", value: near, cls: "is-c" }, { id: "off", label: "Not near", value: setups.length - on - near, cls: "is-none" }]} />
        </div>
        <div className="rv-tile rv-tile--wide">
          <h4>Nearest levels (distance from the price)</h4>
          <Bars signed rows={ladder.map((x, i) => ({ key: `${x.kind}${i}`, label: `${x.kind === "support" ? "Support" : "Resistance"} ${x.price}`, value: x.d, cls: x.kind === "support" ? "is-up" : "is-down", words: `${x.d > 0 ? "+" : x.d < 0 ? "−" : ""}${Math.abs(x.d).toFixed(2)}% · ${x.touches || 0} touch${x.touches === 1 ? "" : "es"}`, note: `${x.kind} at ${x.price}, tested ${x.touches || 0} time${x.touches === 1 ? "" : "s"}` }))} empty="No clear support or resistance in the stored history." />
        </div>
        <div className="rv-tile rv-tile--wide">
          <h4>Momentum and trend readings (0–100)</h4>
          <Bars rows={meters} empty="The indicators need more daily bars." />
        </div>
        {evs.length > 0 && (
          <div className="rv-tile">
            <h4>Event days ahead</h4>
            <ul className="rv-days">
              {evs.map((d) => (
                <li key={d.date}>
                  <b>{shortDate(d.date)}</b>
                  <span>{(d.events || []).map((e) => e.label).join(" · ")}</span>
                  <small>{d.daysAway === 0 ? "today" : fin(d.daysAway) ? `in ${d.daysAway} d` : ""}</small>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
