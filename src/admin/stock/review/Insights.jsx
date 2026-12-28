// First-sight charts for the Advisor and the Screener (28 Nov 2026, the owner: "Google like analytics, charts, diagrams, pie charts …
// vibrant appropriate colours"). Worked out from the board each page already holds: nothing more is read.
import React, { useState } from "react";
import { holdHeight } from "../../motion/flow";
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

/* ------------------------------------------------------------------ the Calendar (28 Nov 2026, later the same day) */
const KIND_WORDS = { monthly: "Monthly expiry", weekly: "Weekly expiry", normal: "Ordinary session" };
const shortDate = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
/** cal: { today, expiries: [{date, kind, exchange, what, daysLeft}], holidays: [{date, name, daysAway}], stats (owner only) } */
export function CalendarInsights({ cal }) {
  const keep = useState(() => holdHeight("calendar-insights", 1500, [1140, 560]))[0];
  if (!cal) return <div ref={keep} />; // its place is kept while it is read, so the page does not jump
  const ex = cal.expiries || [];
  const weekly = ex.filter((x) => x.kind === "weekly").length;
  const nse = ex.filter((x) => x.exchange === "NSE").length;
  const nextOf = (exchange, kind) => ex.find((x) => x.exchange === exchange && x.kind === kind);
  const nexts = ["NSE", "BSE"].flatMap((e) => ["weekly", "monthly"].map((k) => nextOf(e, k)).filter(Boolean));
  const dates = [...new Set(ex.map((x) => x.date))];
  const st = cal.stats;
  const hol = (cal.holidays || []).filter((h) => h.daysAway <= 30).length;
  const types = st ? ["monthly", "weekly", "normal"].map((k) => ({ k, ...st.byType[k] })).filter((g) => g.trades) : [];
  return (
    <section className="an-card rv-ins" ref={keep} aria-labelledby="rv-cal-h">
      <header className="rv-ins__head">
        <h3 id="rv-cal-h">The coming days at a glance</h3>
        <p className="rv-dim">
          {ex.length} expiries on {dates.length} days · {hol} exchange holiday{hol === 1 ? "" : "s"} in 30 days · today {shortDate(cal.today)}
        </p>
      </header>
      <div className="rv-ins__grid">
        <div className="rv-tile rv-tile--wide">
          <h4>Next expiry on each exchange (days left)</h4>
          <Bars rows={nexts.map((x) => ({ key: `${x.exchange}${x.kind}`, label: `${x.exchange} ${x.kind}`, value: Math.max(0.3, x.daysLeft), cls: x.kind === "monthly" ? "is-k2" : "is-b", words: `${shortDate(x.date)} · ${x.daysLeft === 0 ? "today" : `${x.daysLeft} d`}`, note: `${x.what || `${x.exchange} ${x.kind} expiry`} on ${shortDate(x.date)} — ${x.daysLeft} days left` }))} empty="The expiry list is being read." />
        </div>
        <div className="rv-tile">
          <h4>Expiries ahead (30 days and the next monthly)</h4>
          <Donut label="Expiries by kind" centre={ex.length} sub="expiries" parts={[{ id: "w", label: "Weekly", value: weekly, cls: "is-b" }, { id: "m", label: "Monthly", value: ex.length - weekly, cls: "is-k2" }]} size={112} />
          <Donut label="Expiries by exchange" centre={`${ex.length ? Math.round((nse / ex.length) * 100) : 0}%`} sub="NSE" parts={[{ id: "nse", label: "NSE", value: nse, cls: "is-c" }, { id: "bse", label: "BSE", value: ex.length - nse, cls: "is-swing" }]} size={112} />
        </div>
        <div className="rv-tile">
          <h4>Exchange holidays ahead</h4>
          {(cal.holidays || []).length ? (
            <ul className="rv-days">
              {cal.holidays.map((h) => (
                <li key={h.date}>
                  <b>{shortDate(h.date)}</b>
                  <span>{h.name}</span>
                  <small>{h.daysAway === 0 ? "today" : `in ${h.daysAway} d`}</small>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rv-dim">No weekday holiday listed ahead.</p>
          )}
        </div>
        {types.length > 0 && (
          <div className="rv-tile rv-tile--wide rv-money">
            <h4>Your results by kind of day (all recorded trades)</h4>
            <Bars signed rows={types.map((g) => ({ key: g.k, label: KIND_WORDS[g.k], value: g.perTrade || 0, words: `${rupees(g.perTrade)} a trade`, note: `${KIND_WORDS[g.k]}: ${g.trades} trades on ${g.days} days, ${g.winPct}% won, net ${rupees(g.net)}` }))} />
            <ul className="rv-kv">
              {types.map((g) => (
                <li key={g.k}>
                  <span>{KIND_WORDS[g.k]}</span>
                  <small>
                    {g.trades} trades · {g.winPct}% won
                  </small>
                  <b className={g.net > 0 ? "is-up" : g.net < 0 ? "is-down" : ""}>{rupees(g.net)}</b>
                </li>
              ))}
            </ul>
          </div>
        )}
        {st && st.byWeekday.length > 0 && (
          <div className="rv-tile rv-tile--wide">
            <h4>How often you win, by weekday</h4>
            <Bars rows={st.byWeekday.map((d) => ({ key: d.day, label: d.day, value: d.winPct || 0, cls: d.winPct >= 50 ? "is-up" : "is-down", words: `${d.winPct}% · ${d.trades} trades`, note: `${d.day}: ${d.trades} trades, ${d.winPct}% won` }))} />
          </div>
        )}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ the Desk, one stock (28 Nov 2026, later the same day) */
/** a: the Desk's analysis of the stock (server/market/analyze.js); price: the live price; events (optional): the next 30 days */
export function StockInsights({ symbol, a, price, events = null }) {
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
