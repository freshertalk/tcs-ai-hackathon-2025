// First-sight charts for Positions (28 Nov 2026), worked out from the readings the page already holds: nothing more is read.
// One file for each page (30 Dec 2026): a page carries its own charts and not the other four.
import React from "react";
import { Bars, Donut } from "../charts";
import { fin, pc, rupees } from "./words";
import "../review.css";

const CATS = ["is-k1", "is-k2", "is-k3", "is-k4", "is-k5", "is-k6"];
/**
 * positions: [{ symbol, product, quantity, pnl }] with the page's own live P&L; holdings: [{ symbol, current, pnlPct }];
 * orders: Zerodha's orders (status).
 */
export default function PositionsInsights({ positions = [], holdings = [], onPick }) {
  const winners = positions.filter((p) => fin(p.pnl) && p.pnl > 0).length;
  const losers = positions.filter((p) => fin(p.pnl) && p.pnl < 0).length;
  const byPnl = [...positions].filter((p) => fin(p.pnl) && p.pnl !== 0).sort((a, b) => b.pnl - a.pnl).slice(0, 12);
  const value = holdings.reduce((a, h) => a + (fin(h.current) ? h.current : 0), 0);
  const big = [...holdings].filter((h) => fin(h.current) && h.current > 0).sort((a, b) => b.current - a.current);
  const top = big.slice(0, 5);
  const rest = big.slice(5).reduce((a, h) => a + h.current, 0);
  const share = (x) => (value ? Math.round((x / value) * 100) : 0);
  if (!byPnl.length && !holdings.length) return null; // 30 Dec 2026: no empty rings; the counts are at the top of the page
  return (
    <section className="an-card rv-ins" aria-labelledby="rv-pos-h">
      <header className="rv-ins__head">
        <h3 id="rv-pos-h">Your book in charts</h3>
        <p className="rv-dim">
          {winners} in profit · {losers} in loss · {holdings.length} holdings
        </p>
      </header>
      <div className="rv-ins__grid">
        {byPnl.length > 0 && (
          <div className="rv-tile rv-tile--wide">
            <h4>Profit and loss by position (today, live)</h4>
            <Bars signed onPick={onPick} rows={byPnl.map((p) => ({ key: `${p.symbol}|${p.product}`, label: `${p.symbol} · ${p.product}`, value: p.pnl, words: rupees(p.pnl), note: `${p.symbol} ${p.product}: ${p.quantity > 0 ? "long" : p.quantity < 0 ? "short" : "closed"} ${Math.abs(p.quantity)}` }))} />
          </div>
        )}
        {holdings.length > 0 && (
          <div className="rv-tile">
            <h4>Holdings by value (% of the portfolio)</h4>
            <Donut label="Holdings by value" centre={holdings.length} sub="holdings" parts={[...top.map((h, i) => ({ id: h.symbol, label: h.symbol, value: share(h.current), cls: CATS[i] })), ...(rest > 0 ? [{ id: "other", label: `Other ${big.length - 5}`, value: share(rest), cls: "is-none" }] : [])]} />
          </div>
        )}
        {holdings.length > 0 && (
          <div className="rv-tile rv-tile--wide">
            <h4>Holdings: gain or loss on what you paid</h4>
            <Bars signed onPick={onPick} rows={[...holdings].filter((h) => fin(h.pnlPct)).sort((a, b) => b.pnlPct - a.pnlPct).slice(0, 12).map((h) => ({ key: h.symbol, label: h.symbol, value: h.pnlPct, words: pc(h.pnlPct, 1), note: `${h.symbol}: ${pc(h.pnlPct, 1)} on cost` }))} />
          </div>
        )}
      </div>
    </section>
  );
}
