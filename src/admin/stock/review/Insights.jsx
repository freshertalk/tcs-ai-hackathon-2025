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
          <Bars signed onPick={onPick} rows={byR.map((r) => ({ key: r.symbol, label: r.symbol, value: r.best.expR, words: `${r.best.expR > 0 ? "+" : r.best.expR < 0 ? "−" : ""}${Math.abs(r.best.expR).toFixed(2)}R`, note: `${r.symbol}: average ${r.best.expR.toFixed(2)}R over ${r.best.n} like days` }))} empty="No average result yet." />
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

/* ------------------------------------------------------------------ the Trade setup (28 Nov 2026, later the same day) */
const BUILD_KINDS = [
  ["long build-up", "Long build-up", "is-long"],
  ["short covering", "Short covering", "is-swing"],
  ["short build-up", "Short build-up", "is-short"],
  ["long unwinding", "Long unwinding", "is-c"],
];
const crore = (x) => (fin(x) ? `${x >= 0 ? "+" : "−"}₹${Math.abs(Math.round(x)).toLocaleString("en-IN")} cr` : "—");
export function SetupInsights({ d, onPick }) {
  const lean = (d && d.lean) || { votes: [] };
  const b = (d && (d.build || d.prevBuild)) || null;
  const counts = (b && b.counts) || {};
  const total = BUILD_KINDS.reduce((a, [k]) => a + (counts[k] || 0), 0);
  const bulls = (counts["long build-up"] || 0) + (counts["short covering"] || 0);
  const fii = d && d.flows && d.flows.fii ? d.flows.fii.net : null;
  const dii = d && d.flows && d.flows.dii ? d.flows.dii.net : null;
  const deliv = ((d && d.delivery) || []).slice(0, 8);
  const ban = d && d.ban ? d.ban.symbols : [];
  return (
    <section className="an-card rv-ins" aria-labelledby="rv-set-h">
      <header className="rv-ins__head">
        <h3 id="rv-set-h">The setup at a glance</h3>
        <p className="rv-dim">
          lean {lean.label || "—"} · {total ? `${Math.round((bulls / total) * 100)}% of F&O futures building up or covering` : "build-ups being read"} · {ban.length} in the F&amp;O ban
        </p>
      </header>
      <div className="rv-ins__grid">
        <div className="rv-tile rv-tile--wide">
          <h4>What each reading says (votes in the lean, − bearish · + bullish)</h4>
          <Bars signed rows={lean.votes.filter((v) => fin(v.vote)).map((v) => ({ key: v.id, label: v.label || v.id, value: v.vote, words: `${v.vote > 0 ? "+" : v.vote < 0 ? "−" : ""}${Math.abs(v.vote).toFixed(2)}`, note: v.why }))} empty="The lean's readings come in with the first candles." />
        </div>
        <div className="rv-tile">
          <h4>Futures build-ups {d && d.build ? "now" : "last session"}</h4>
          <Donut label="Futures build-ups" centre={total} sub="F&O futures" parts={BUILD_KINDS.map(([k, label, cls]) => ({ id: k, label, value: counts[k] || 0, cls }))} />
        </div>
        <div className="rv-tile">
          <h4>Institutional cash flow {d && d.flows && d.flows.date ? `· ${d.flows.date}` : ""}</h4>
          <Bars signed rows={[fin(fii) && { key: "fii", label: "FII / FPI", value: fii, words: crore(fii) }, fin(dii) && { key: "dii", label: "DII", value: dii, words: crore(dii) }].filter(Boolean)} empty="NSE publishes the flows after the close." />
          {d && d.vix && (
            <p className="rv-dim">
              India VIX {d.vix.last} · {d.vix.last >= 20 ? "high: wide swings, smaller size" : d.vix.last <= 12 ? "low: calm session" : "normal"}
            </p>
          )}
        </div>
        <div className="rv-tile rv-tile--wide">
          <h4>High delivery (delivered share of the volume)</h4>
          <Bars onPick={onPick} rows={deliv.map((x) => ({ key: x.symbol, label: x.symbol, value: x.delivPct, cls: x.changePct >= 0 ? "is-up" : "is-down", words: `${x.delivPct}% · ${x.vsAvg}×`, note: `${x.symbol}: ${x.delivPct}% delivered, ${x.vsAvg}× its average, ${pc(x.changePct)} on the day` }))} empty="No F&O stock stood out, or NSE's delivery file is not read yet." />
        </div>
        {b && (
          <div className="rv-tile rv-tile--wide">
            <h4>Strongest build-ups (price move, futures)</h4>
            <Bars
              signed
              onPick={onPick}
              rows={[...((b.lists && b.lists["long build-up"]) || []).slice(0, 5), ...((b.lists && b.lists["short build-up"]) || []).slice(0, 5)].filter((x) => fin(x.changePct)).map((x) => ({ key: x.symbol, label: x.symbol, value: x.changePct, words: `${pc(x.changePct)} · OI ${x.oiChangePct > 0 ? "+" : ""}${fin(x.oiChangePct) ? x.oiChangePct.toFixed(1) : "—"}%`, note: `${x.symbol}: price ${pc(x.changePct)}, open interest ${fin(x.oiChangePct) ? x.oiChangePct.toFixed(1) : "—"}%` }))}
              empty="No build-up stands out yet."
            />
          </div>
        )}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ Positions (28 Nov 2026, later the same day) */
const CATS = ["is-k1", "is-k2", "is-k3", "is-k4", "is-k5", "is-k6"];
const rupees = (x) => (fin(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}₹${Math.abs(Math.round(x)).toLocaleString("en-IN")}` : "—");
/**
 * positions: [{ symbol, product, quantity, pnl }] with the page's own live P&L; holdings: [{ symbol, current, pnlPct }];
 * orders: Zerodha's orders (status).
 */
export function PositionsInsights({ positions = [], holdings = [], orders = [], onPick }) {
  const open = positions.filter((p) => p.quantity !== 0);
  const prod = (k) => open.filter((p) => p.product === k).length;
  const long = open.filter((p) => p.quantity > 0).length;
  const winners = positions.filter((p) => fin(p.pnl) && p.pnl > 0).length;
  const losers = positions.filter((p) => fin(p.pnl) && p.pnl < 0).length;
  const byPnl = [...positions].filter((p) => fin(p.pnl) && p.pnl !== 0).sort((a, b) => b.pnl - a.pnl).slice(0, 12);
  const value = holdings.reduce((a, h) => a + (fin(h.current) ? h.current : 0), 0);
  const big = [...holdings].filter((h) => fin(h.current) && h.current > 0).sort((a, b) => b.current - a.current);
  const top = big.slice(0, 5);
  const rest = big.slice(5).reduce((a, h) => a + h.current, 0);
  const share = (x) => (value ? Math.round((x / value) * 100) : 0);
  const st = (s) => orders.filter((o) => o.status === s).length;
  const waiting = orders.filter((o) => ["OPEN", "TRIGGER PENDING", "AMO REQ RECEIVED", "OPEN PENDING", "VALIDATION PENDING", "PUT ORDER REQ RECEIVED"].includes(o.status)).length;
  return (
    <section className="an-card rv-ins" aria-labelledby="rv-pos-h">
      <header className="rv-ins__head">
        <h3 id="rv-pos-h">Your book at a glance</h3>
        <p className="rv-dim">
          {open.length} open · {winners} in profit · {losers} in loss · {holdings.length} holdings · {orders.length} orders today
        </p>
      </header>
      <div className="rv-ins__grid">
        <div className="rv-tile rv-tile--wide">
          <h4>Profit and loss by position (today, live)</h4>
          <Bars signed onPick={onPick} rows={byPnl.map((p) => ({ key: `${p.symbol}|${p.product}`, label: `${p.symbol} · ${p.product}`, value: p.pnl, words: rupees(p.pnl), note: `${p.symbol} ${p.product}: ${p.quantity > 0 ? "long" : p.quantity < 0 ? "short" : "closed"} ${Math.abs(p.quantity)}` }))} empty="No position with a profit or loss today." />
        </div>
        <div className="rv-tile">
          <h4>Open positions</h4>
          <Donut label="Open positions by product" centre={open.length} sub="open" parts={[{ id: "MIS", label: "MIS · intraday", value: prod("MIS"), cls: "is-day" }, { id: "NRML", label: "NRML · carry", value: prod("NRML"), cls: "is-b" }, { id: "CNC", label: "CNC · delivery", value: prod("CNC"), cls: "is-swing" }]} size={112} />
          <Donut label="Long against short" centre={open.length ? `${Math.round((long / open.length) * 100)}%` : "—"} sub="long" parts={[{ id: "long", label: "Long", value: long, cls: "is-long" }, { id: "short", label: "Short", value: open.length - long, cls: "is-short" }]} size={112} />
        </div>
        <div className="rv-tile">
          <h4>Orders today</h4>
          <Donut
            label="Orders today"
            centre={orders.length}
            sub="orders"
            parts={[
              { id: "done", label: "Complete", value: st("COMPLETE"), cls: "is-long" },
              { id: "wait", label: "Waiting", value: waiting, cls: "is-b" },
              { id: "cancel", label: "Cancelled", value: st("CANCELLED"), cls: "is-none" },
              { id: "rej", label: "Rejected", value: st("REJECTED"), cls: "is-short" },
            ]}
          />
        </div>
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
