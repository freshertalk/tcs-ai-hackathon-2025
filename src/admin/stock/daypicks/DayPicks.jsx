// Research → Stocks of the Day (29 Nov 2026, the owner: "the top most eligible stocks, long or short, for intraday with high price
// action, volatility and momentum … from NIFTY 500 … keep the record of your calls, verify them, keep learning day by day"). The
// server (server/daypicks.js) scans, records, checks and learns; this page shows it, live on Zerodha's tick stream, with Google-like
// charts and the AI review (the default model). It reads only: no order is placed here.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { everyVisible } from "../../visible";
import { useLiveTicks } from "../analyzer/liveTicks";
import { inr, isNum, num, pct } from "../analyzer/format";
import { Bars } from "../review/charts";
import PageAi, { usePageReview } from "../review/PageAi";
import "../review/review.css";
import "./day-picks.css";
import { usePartGate } from "../../ux/partGate";
import GroupPicker, { useGroupChoice } from "../../ux/GroupPicker";
import OneList, { AgreeLine, disagrees } from "../trade/OneList";

const URL = "/api/admin/daypicks";

/** The tab's data, kept current: every 30 s and at once when the server says something changed. */
export function useDayPicks() {
  const gate = usePartGate(); // a hidden page tab stops asking (phase 7, P1)
  const [s, setS] = useState({ d: null, error: "" });
  // 8 Dec 2026: the chosen stock group (NIFTY 50, NIFTY IT …), remembered on this device
  const [group, setGroup] = useGroupChoice("daypicks");
  const seq = useRef(0); // only the newest question may answer: a slow reply for the group just left is dropped (28 Dec 2026)
  const load = useCallback(() => {
    seq.current += 1;
    const mine = seq.current;
    return api(group ? `${URL}?group=${encodeURIComponent(group)}` : URL)
      .then((d) => mine === seq.current && setS({ d: d && d.phase ? d : null, error: "" }))
      .catch((e) => mine === seq.current && setS((p) => ({ d: p.d, error: e.message || "Could not be read." })));
  }, [group]);
  useEffect(() => {
    load();
    return everyVisible(load, 30000, { topics: ["daypicks"], gate });
  }, [load, gate]);
  const busy = Boolean(s.d && s.d.job);
  useEffect(() => {
    if (!busy) return undefined;
    const id = setInterval(load, 4000);
    return () => clearInterval(id);
  }, [busy, load]);
  return { ...s, reload: load, group, setGroup };
}

const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" }) : "—");
const dayWords = (k) => (k ? new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short" }) : "—");
// a value that rounds to nothing carries no sign ("0.00R", not "−0.00R")
const rWords = (x) => (isNum(x) ? `${Math.abs(x) < 0.005 ? "" : x > 0 ? "+" : "−"}${Math.abs(x).toFixed(2)}R` : "—");
const tone = (x) => (isNum(x) && x !== 0 ? (x > 0 ? "is-up" : "is-down") : "");
const price = (x) => (isNum(x) ? inr(x) : "—");

const RESULT = { target: { word: "Target hit", cls: "is-win" }, stop: { word: "Stop hit", cls: "is-loss" }, time: { word: "Time exit", cls: "is-flat" }, unchecked: { word: "Not checked", cls: "is-flat" } };

/** The state of a recorded call: settled from 1-minute bars, or provisional from the live price. */
function CallState({ call, last }) {
  if (!call) return <span className="sd-state is-none">No call yet</span>;
  const o = call.outcome;
  if (o) {
    const r = RESULT[o.result] || RESULT.unchecked;
    return (
      <span className={`sd-state ${isNum(o.netR) && o.netR > 0 ? "is-win" : o.netR < 0 ? "is-loss" : r.cls}`}>
        {r.word} · {rWords(o.netR)}
      </span>
    );
  }
  const side = call.side === "long" ? 1 : -1;
  const px = isNum(last) ? last : call.live && call.live.last;
  const risk = Math.abs(call.entry - call.stop) || 1;
  const r = isNum(px) ? ((px - call.entry) * side) / risk : null;
  const hit = call.live && call.live.hit;
  return (
    <span className={`sd-state ${hit === "target" ? "is-win" : hit === "stop" ? "is-loss" : r > 0 ? "is-win" : r < 0 ? "is-loss" : "is-flat"}`}>
      Called {call.clock} · {hit ? `${hit === "target" ? "target" : "stop"} touched` : `open ${rWords(r)}`} <small>(provisional)</small>
    </span>
  );
}

/** The 5 or 15-minute lean, as a reading: "▲ up 56%", or "no lean". */
function leanOf(f) {
  if (!f) return { v: "—" };
  const up = f.lean === "up";
  if (f.lean === "none" || !f.lean) return { v: "no lean" };
  const p = isNum(f.pUp) ? Math.round((up ? f.pUp : 1 - f.pUp) * 100) : null;
  return { v: `${up ? "▲ up" : "▼ down"} ${p}%`, cls: up ? "is-up" : "is-down", tip: isNum(f.price) ? `About ${price(f.price)}${isNum(f.low) ? `, likely ${price(f.low)} – ${price(f.high)}` : ""}` : "" };
}

function Reading({ k, v, cls = "", tip }) {
  return (
    <div data-tip={tip || ""}>
      <dt>{k}</dt>
      <dd className={cls}>{v}</dd>
    </div>
  );
}

const Said = ({ list, cls }) =>
  list.length > 0 && (
    <ul className={cls}>
      {list.map((r) => (
        <li key={r.id}>{r.text}</li>
      ))}
    </ul>
  );

/** 30 Dec 2026: what decides first (the price, the plan, its odds, the lean, why and what is against it); the rest one press away. */
function PickCard({ x, live, onOpen, hold = null }) {
  const d = x.data;
  const long = x.side === "long";
  const s = long ? 1 : -1;
  const px = live && isNum(live.last) ? live.last : x.price;
  const chg = live && isNum(live.changePct) ? live.changePct : x.changePct;
  const p = x.plan;
  const past = x.band && x.band.past;
  const build = d.build;
  const fc = x.forecast || {};
  const split = disagrees(x); // long here and short on another list: no rank, leave it
  const noEdge = "How often a target that far comes before a stop that near, for a call with no edge.";
  return (
    <article className={`sd-card ${long ? "is-long" : "is-short"}${x.watch || split ? " is-watch" : ""}`} aria-label={`${x.symbol} ${x.side}`}>
      <header className="sd-card__head">
        <span className="sd-rank">{x.rank || "–"}</span>
        <button type="button" className="sd-sym" onClick={() => onOpen && onOpen(x.symbol)} data-tip="Open on the Desk">
          {x.symbol}
        </button>
        <span className={`sd-side ${x.watch || split ? "is-watch": long ? "is-long" : "is-short"}`} data-tip={hold && x.watch ? hold.text : x.watch ? `The desk's ${x.side} calls of the last 20 sessions lost money beyond chance, so this one is to watch only.` : ""}>
          {long ? "LONG" : "SHORT"}
          {split ? " · lists disagree" : x.watch ? " · watch only" : ""}
        </span>
        <span className="sd-card__px">
          <b>{price(px)}</b> <span className={tone(chg)}>{pct(chg)}</span>
        </span>
      </header>
      <AgreeLine agree={x.agree} className="sd-dim" />

      <p className="sd-score" data-tip={past ? `Calls this strong on the newest quarter of the stored sessions: ${past.n} cases; the price was their way 15 minutes later ${past.up15Pct}% of the time.` : "The rules' score, 0 to 100."}>
        Strength <b>{x.score}</b>
        {x.chanceProven && (
          <>
            {" "}
            · model: <b>{x.chance}%</b> chance of profit
          </>
        )}
        {past ? (
          <span className="sd-score__past">
            {" "}
            · such calls: {past.winPct}% made money
            {isNum(past.avgR) && (
              <>
                , <b className={tone(past.avgR)}>{rWords(past.avgR)}</b>
              </>
            )}
          </span>
        ) : x.chanceProven ? null : (
          " · record still building"
        )}
      </p>

      <dl className="sd-plan">
        <Reading k="Entry" v={price(p.entry)} />
        <Reading k="Stop" v={price(p.stop)} cls="is-down" tip={`Risk ${p.riskPct}% a share`} />
        <Reading k="Target 1" v={price(p.target)} cls="is-up" tip="Where a strong run from here ends: reached on about one day in seven" />
        <Reading k="Target 2" v={price(p.target2)} cls="is-up" tip="A rare run: reached on about one day in twenty" />
        {p.odds && <Reading k="Stop first" v={`${p.odds.stop} in 100`} tip={noEdge} />}
        {p.odds && <Reading k="Target 1 first" v={`${p.odds.target} in 100`} tip={noEdge} />}
        <Reading k="Next 5 min" {...leanOf(fc.h5)} />
        <Reading k="Next 15 min" {...leanOf(fc.h15)} />
      </dl>
      {p.wall && (
        <p className="sd-wall">
          Several levels before the target: {price(p.wall.price)} ({p.wall.names.join(", ")})
        </p>
      )}

      <div className="sd-why">
        <Said list={x.reasons.slice(0, 2)} cls="sd-why__for" />
        <Said list={x.against.slice(0, 2)} cls="sd-why__against" />
      </div>

      <details className="sd-levels">
        <summary>Readings, levels and more reasons</summary>
        <div className="sd-why">
          <Said list={x.reasons.slice(2, 5)} cls="sd-why__for" />
          <Said list={x.against.slice(2, 4)} cls="sd-why__against" />
          {fc.offForm && <p className="sd-dim">An unusual session: forecasts weigh less today.</p>}
        </div>
        <dl className="sd-reads">
          <Reading k="RSI (5 min)" v={num(d.rsi, 0)} cls={isNum(d.rsi) ? (d.rsi > 80 || d.rsi < 20 ? "is-warn" : (d.rsi - 50) * s > 0 ? "is-up" : "is-down") : ""} />
          <Reading k="MACD" v={isNum(d.macdHist) ? (d.macdHist > 0 ? "above signal" : "below signal") : "—"} cls={isNum(d.macdHist) ? (d.macdHist * s > 0 ? "is-up" : "is-down") : ""} />
          <Reading k="ADX" v={num(d.adx, 0)} tip="25 or more: a trend worth following" />
          <Reading k="Volume" v={isNum(d.rvol) ? `${d.rvol.toFixed(1)}× usual` : "—"} cls={d.rvol >= 1.3 ? "is-up" : ""} />
          <Reading k="vs VWAP" v={pct(d.vsVwapPct)} cls={isNum(d.vsVwapPct) ? (d.vsVwapPct * s > 0 ? "is-up" : "is-down") : ""} tip={isNum(d.vwap) ? `VWAP ${price(d.vwap)}` : ""} />
          <Reading k="15-min move" v={pct(d.mom15Pct)} cls={tone(d.mom15Pct)} />
          <Reading k="From open" v={pct(d.fromOpenPct)} cls={tone(d.fromOpenPct)} />
          <Reading k="Day range" v={isNum(d.rangeAtr) ? `${d.rangeAtr.toFixed(1)}× usual` : "—"} />
          <Reading k="Futures OI" v={build ? `${build.kind}${isNum(build.oiChangePct) ? ` ${build.oiChangePct > 0 ? "+" : ""}${build.oiChangePct.toFixed(1)}%` : ""}` : "not in F&O"} />
          <Reading k="Order book" v={isNum(d.buyShare) ? `${Math.round(d.buyShare * 100)}% buyers` : "—"} cls={isNum(d.buyShare) ? ((d.buyShare - 0.5) * s > 0 ? "is-up" : "is-down") : ""} />
        </dl>
        <ul className="sd-levels__in">
          {[...x.levels.above].reverse().map((l) => (
            <Level key={`a${l.price}`} l={l} />
          ))}
          <li className="is-now">
            <b>{price(px)}</b>
            <span>now</span>
            <em />
          </li>
          {x.levels.below.map((l) => (
            <Level key={`b${l.price}`} l={l} />
          ))}
        </ul>
      </details>

      <footer className="sd-card__foot">
        <CallState call={x.call} last={px} />
        {x.record && x.record.n > 0 && (
          <span className="sd-dim">
            Past calls on {x.symbol}: {x.record.n}, {x.record.wins} won, {rWords(x.record.totalR)}
          </span>
        )}
      </footer>
    </article>
  );
}

const Level = ({ l }) => (
  <li className={l.strength >= 2 ? "is-strong" : ""}>
    <b>{price(l.price)}</b>
    <span>{l.names.join(" · ")}</span>
    <em>{pct(l.awayPct)}</em>
  </li>
);

/** The list to show: today's; outside market hours the latest one (labelled with its date) — never yesterday's during a session. */
const shownSnap = (d) => (d && d.snap && !(d.stale && (d.phase.id === "pre" || d.phase.id === "open")) ? d.snap : null);

const WORD = { loses: "lost money", earns: "made money", unproven: "not proven", early: "too few to judge" };

/** 30 Dec 2026: what such calls have been worth stands above the list, once, not on every card. */
function Worth({ d }) {
  const list = shownSnap(d) ? d.snap.list : [];
  const longs = list.filter((x) => x.side === "long").length;
  const { total, longs: L, shorts: S, beyond: B } = d.record;
  const past = d.model && d.model.evaluation && d.model.evaluation.topRules;
  const lost = Boolean(past && past.n >= 100 && past.avgR < 0);
  const side = (name, r) => ({ k: `${name}, last 20 sessions`, v: r && r.n ? rWords(r.avgR) : "—", cls: r && r.n ? tone(r.avgR) : "", note: r && r.n ? `${r.n} calls · ${WORD[r.word] || `${r.winPct}% made money`}` : "no checked call yet" });
  const rows = [
    { k: "Listed now", v: `${longs} long · ${list.length - longs} short`, note: total.n ? `${total.winPct}% of ${total.n} calls made money` : "no checked call yet" },
    { k: "Past sessions, replayed", v: past && past.n ? rWords(past.avgR) : "Not trained", cls: past && past.n ? tone(past.avgR) : "", note: past && past.n ? `a call after costs · ${past.n.toLocaleString("en-IN")} calls` : "after the history download" },
    side("Longs", L),
    side("Shorts", S),
    // 30 Dec 2026: longs that lose and shorts that win over the same falling weeks are the market, not the picking
    ...(B && B.n ? [{ k: "Beyond NIFTY's own move", v: `${B.avgPct > 0 ? "+" : B.avgPct < 0 ? "−" : ""}${Math.abs(B.avgPct).toFixed(2)}%`, cls: tone(B.avgPct), note: `a call before costs · better than NIFTY ${B.beatPct}% of ${B.n}${isNum(B.t) && Math.abs(B.t) < 2 ? " · chance explains it" : ""}` }] : []),
    { k: "Right after 15 minutes", v: isNum(total.up15Pct) ? `${total.up15Pct}%` : "—", note: isNum(total.up5Pct) ? `after 5 minutes ${total.up5Pct}%` : "measured from the first call" },
  ];
  return (
    <section className={`an-card sd-worth${lost || d.hold ? " is-lost" : ""}`} aria-label="What such calls have been worth" data-jump="Record">
      {d.hold ? (
        <p role="status">
          <b>{d.hold.text}</b>
        </p>
      ) : lost && (
        <p>
          <b>A list to watch, not to follow.</b> On past sessions such calls lost money after costs on average: use it to see what is moving, and trade one only for a reason of your own.
        </p>
      )}
      <ul className="sd-tiles">
        {rows.map((r) => (
          <li key={r.k}>
            <small>{r.k}</small>
            <b className={r.cls || ""}>{r.v}</b>
            <span>{r.note}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Breadth({ market }) {
  if (!market) return null;
  const total = market.adv + market.dec + market.flat || 1;
  return (
    <div className="sd-breadth" role="img" aria-label={`${market.adv} rising, ${market.dec} falling of the Nifty 500`}>
      <span className="sd-breadth__bar">
        <i className="is-up" style={{ width: `${(market.adv / total) * 100}%` }} />
        <i className="is-down" style={{ width: `${(market.dec / total) * 100}%` }} />
      </span>
      <span>
        <b className="is-up">{market.adv} up</b> · <b className="is-down">{market.dec} down</b> · average stock {pct(market.avgFromOpenPct)} from open
        {market.nifty ? ` · NIFTY ${pct(market.nifty.changePct)}` : ""}
        {market.sensex ? ` · SENSEX ${pct(market.sensex.changePct)}` : ""}
      </span>
    </div>
  );
}

function Charts({ d }) {
  const days = d.record.days || [];
  const bands = (d.model && d.model.bands) || [];
  return (
    <section className="an-card rv-ins sd-charts" aria-labelledby="sd-ch" data-jump="Charts">
      <header className="rv-ins__head">
        <h3 id="sd-ch">The record in charts</h3>
        <p className="rv-dim">Hover a bar for its figures.</p>
      </header>
      <div className="rv-ins__grid">
        <div className="rv-tile rv-tile--wide">
          <h4>Net result of the calls, day by day (in R, after costs)</h4>
          <Bars signed rows={days.slice(-12).map((x) => ({ key: x.date, label: dayWords(x.date), value: x.totalR, words: rWords(x.totalR), note: `${dayWords(x.date)}: ${x.wins} of ${x.n} calls made money` }))} empty="The first checked session appears here after its close." />
        </div>
        <div className="rv-tile rv-tile--wide">
          <h4>Past year, unseen sessions: calls of each strength that made money</h4>
          <Bars rows={bands.filter((b) => b.n).map((b) => ({ key: b.id, label: b.label, value: b.winPct, cls: b.avgR > 0 ? "is-up" : "is-down", words: `${b.winPct}% · ${rWords(b.avgR)}`, note: `${b.label}: ${b.n} cases, ${b.winPct}% made money, ${rWords(b.avgR)} a call; right after 15 minutes ${b.up15Pct}%` }))} empty="Measured once the model has trained on the stored history." />
        </div>
      </div>
    </section>
  );
}

function CallsTable({ d, live, onOpen }) {
  const calls = d.calls || [];
  if (!calls.length) return null;
  return (
    <section className="an-card sd-calls" aria-labelledby="sd-calls-h" data-jump="Calls">
      <header className="sd-sec">
        <h3 id="sd-calls-h">Calls of {dayWords(d.callsDate)} — verified</h3>
        <p className="sd-dim">{d.rules.check}</p>
      </header>
      <div className="sd-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Time</th>
              <th scope="col">Stock</th>
              <th scope="col">Side</th>
              <th scope="col">Entry · stop · target</th>
              <th scope="col">Now / result</th>
              <th scope="col">+5 min</th>
              <th scope="col">+15 min</th>
              <th scope="col">Forecast 15</th>
            </tr>
          </thead>
          <tbody>
            {calls.map((c) => {
              const o = c.outcome;
              const tick = live[c.symbol];
              return (
                <tr key={c.id}>
                  <td data-label="Time">{c.clock}</td>
                  <td data-label="Stock">
                    <button type="button" className="sd-sym" onClick={() => onOpen && onOpen(c.symbol)}>
                      {c.symbol}
                    </button>
                  </td>
                  <td data-label="Side">
                    <span className={`sd-side ${c.side === "long" ? "is-long" : "is-short"}`}>{c.side.toUpperCase()}</span>
                  </td>
                  <td data-label="Entry · stop · target">
                    {num(c.entry)} · {num(c.stop)} · {num(c.target)}
                  </td>
                  <td data-label="Now / result">
                    <CallState call={c} last={tick && tick.last} />
                  </td>
                  <td data-label="+5 min" className={o ? tone(o.ret5) : ""}>
                    {o && isNum(o.ret5) ? `${o.ret5 > 0 ? "✓ " : "✗ "}${pct(o.ret5)}` : "—"}
                  </td>
                  <td data-label="+15 min" className={o ? tone(o.ret15) : ""}>
                    {o && isNum(o.ret15) ? `${o.ret15 > 0 ? "✓ " : "✗ "}${pct(o.ret15)}` : "—"}
                  </td>
                  <td data-label="Forecast 15">{o && typeof o.fc15 === "boolean" ? (o.fc15 ? "✓ right" : "✗ wrong") : c.forecast && c.forecast.h15 ? (c.forecast.h15.lean === "none" ? "no lean" : `said ${c.forecast.h15.lean}`) : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Candidates({ d, onOpen }) {
  const list = d.candidates || [];
  if (!list.length) return null;
  return (
    <section className="an-card sd-cand" aria-labelledby="sd-cand-h" data-jump="To watch">
      <header className="sd-sec">
        <h3 id="sd-cand-h">{d.phase.id === "pre" ? "To watch at the open" : "To watch next session"}</h3>
        <p className="sd-dim">From the daily candles{list[0].asOf ? ` to ${dayWords(list[0].asOf)}` : ""}: wide range, momentum and closeness to the 20-day level. No call is made before 9:30.</p>
      </header>
      <ul>
        {list.map((x) => (
          <li key={x.symbol} className={x.side === "long" ? "is-long" : "is-short"}>
            <button type="button" className="sd-sym" onClick={() => onOpen && onOpen(x.symbol)}>
              {x.symbol}
            </button>
            <span className={`sd-side ${x.side === "long" ? "is-long" : "is-short"}`}>{x.side === "long" ? "LONG" : "SHORT"}</span>
            {disagrees(x) && <span className="sd-dim">Lists disagree: leave it</span>}
            <span className="sd-cand__k">
              {price(x.close)} · range {num(x.atrPct, 1)}% a day · 5 days {pct(x.ret5, 1)}
              {isNum(x.nearPct) ? ` · ${x.nearPct <= 0 ? "beyond" : `${num(x.nearPct, 1)}% from`} its 20-day ${x.side === "long" ? "high" : "low"}` : ""}
              {x.nr7 ? " · narrowest day of 7" : ""}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Learning({ d }) {
  const m = d.model;
  const f = Object.entries((d.learning && d.learning.factors) || {}).sort((a, b) => Math.abs(b[1] - 1) - Math.abs(a[1] - 1));
  return (
    <details className="an-card sd-learn" data-jump="Learning">
      <summary>How it learns — the model, its test on unseen sessions, and the rules</summary>
      {m ? (
        <>
          <p>
            Trained {clock(m.trainedAt)} on {m.samples.toLocaleString("en-IN")} past decisions of {m.stocks} stocks over {m.sessions} sessions ({dayWords(m.from)} – {dayWords(m.to)}){m.liveCalls ? ` and ${m.liveCalls} of the desk's own calls` : ""}. The newest quarter (from {dayWords(m.testFrom)}) was held back to measure it.
            {m.peopled && m.peopled.text ? ` ${m.peopled.text}` : ""}
          </p>
          <div className="sd-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">On unseen sessions, three picks at each decision time</th>
                  <th scope="col">Picks</th>
                  <th scope="col">Made money</th>
                  <th scope="col">Average</th>
                  <th scope="col">Right after 15 min</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ["Picked by the model", m.evaluation.topModel],
                  ["Picked by the rules", m.evaluation.topRules],
                  ["Every eligible decision", m.evaluation.all],
                ].map(([label, s]) => (
                  <tr key={label}>
                    <td data-label="Picks by">{label}</td>
                    <td data-label="Picks">{s.n}</td>
                    <td data-label="Made money">{isNum(s.winPct) ? `${s.winPct}%` : "—"}</td>
                    <td data-label="Average" className={tone(s.avgR)}>
                      {rWords(s.avgR)}
                    </td>
                    <td data-label="Right after 15 min">{isNum(s.up15Pct) ? `${s.up15Pct}%` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>{m.proven ? "The model beat the rules on sessions it never saw, by more than luck explains, so it now helps rank the list." : "The model has not beaten the plain rules on unseen sessions by more than luck explains, so the rules rank the list; it is trained again after every close."}</p>
        </>
      ) : (
        <p>The model trains by itself once the NIFTY 100's 5-minute history is stored (Paper trading downloads it; Zerodha must be connected).</p>
      )}
      {f.length > 0 && (
        <p>
          Learned from the desk's own calls: {f.slice(0, 6).map(([k, v]) => `${k} ×${v}`).join(", ")} (above 1 counts for more, below 1 for less).
        </p>
      )}
      <ul>
        <li>Past sessions are measured on the stocks in the index today. Those that have since dropped out are missing, so the past looks better than it was.</li>
        <li>{d.rules.eligible}</li>
        <li>{d.rules.call}</li>
        <li>{d.rules.check}</li>
      </ul>
    </details>
  );
}

export default function DayPicks({ data, error, reload, onOpen, group = "", setGroup = null }) {
  const { user } = useAuth() || {};
  const owner = Boolean(user && user.role === "superadmin");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const d = data;
  const list = useMemo(() => (shownSnap(d) ? d.snap.list : []), [d]);
  const symbols = useMemo(() => [...new Set([...list.map((x) => x.symbol), ...((d && d.calls) || []).map((c) => c.symbol)])].slice(0, 60), [list, d]);
  const ticks = useLiveTicks(symbols, Boolean(d && d.connected && d.phase && d.phase.id === "open" && symbols.length));
  const live = ticks.slow || {};
  const [review, reloadReview] = usePageReview(d && (list.length || (d.candidates || []).length) ? "daypicks" : "", { symbols, index: group || "nifty500" });

  const act = async (what) => {
    setBusy(what);
    setMsg("");
    try {
      await api(`${URL}/${what}`, { method: "POST" });
      setMsg(what === "refresh" ? "Scanning now; the list updates by itself." : "Checking the calls and training; this takes a few minutes.");
      reload();
    } catch (e) {
      setMsg(e.message || "That did not work.");
    } finally {
      setBusy("");
    }
  };

  if (!d) return <section className="an-card sd-empty">{error ? <p className="adm-alert adm-alert--info">{error}</p> : <p className="sd-dim">Reading the day's candidates…</p>}</section>;
  const job = d.job;
  const s = shownSnap(d);

  return (
    <div className="sd">
      <section className={`an-card sd-top is-${d.phase.id}`} aria-labelledby="sd-h" data-jump="Overview">
        <div className="sd-top__row">
          <div>
            <h2 id="sd-h">Stocks of the Day</h2>
            <p className="sd-dim">
              {(s && s.group && s.group.name) || "NIFTY 500"} · long or short intraday candidates with price action, volatility, volume and momentum ·{" "}
              {s ? `${d.stale ? `from ${dayWords(s.date)} ` : ""}scanned ${clock(s.at)}` : "no scan yet"}
              {s && s.group ? ` · ${s.group.members} stocks in the group, ${s.group.read} read in the NIFTY 500 scan → ${s.list.length} qualify` : s ? ` · ${s.counts.universe} stocks → ${s.counts.liquid} liquid and active → ${s.counts.read} read → ${s.counts.qualified} qualify` : ""}
            </p>
          </div>
          <div className="sd-top__acts">
            {setGroup && <GroupPicker id="sd-group" choices={(d.group && d.group.choices) || []} value={group} onChange={setGroup} />}
            <span className={`sd-phase is-${d.phase.id}`}>{d.phase.label}</span>
            {owner && (
              <>
                <button type="button" className="sd-btn is-primary" onClick={() => act("refresh")} disabled={Boolean(busy) || Boolean(job) || !d.connected}>
                  {d.phase.id === "open" ? "Scan now" : "Read the morning data"}
                </button>
                <button type="button" className="sd-btn" onClick={() => act("learn")} disabled={Boolean(busy) || Boolean(job)}>
                  Check & learn now
                </button>
              </>
            )}
          </div>
        </div>
        {d.group && d.group.missing && <p className="sd-dim">The last scan has no list for {((d.group.choices || []).find((c) => c.id === d.group.chosen) || {}).name || "that group"} yet: the next scan (every 3 minutes in market hours) adds it. Until then the NIFTY 500 list is shown.</p>}
        {job && (
          <div className="sd-job" role="status">
            <span>
              {job.step}
              {job.total ? ` · ${job.done} of ${job.total}` : ""}
            </span>
            <span className="sd-meter">
              <i style={{ width: `${job.total ? Math.round((job.done / job.total) * 100) : 30}%` }} />
            </span>
          </div>
        )}
        {msg && <p className="sd-dim">{msg}</p>}
        {error && <p className="adm-alert adm-alert--info">The list could not be refreshed, so it may be old. {error}</p>}
        {!job && d.lastError && <p className="adm-alert adm-alert--info">A run failed since the server started; it is tried again by itself. The reason given: {d.lastError}</p>}
        {!d.connected && <p className="adm-alert adm-alert--info">Zerodha is not connected: log in to Kite on the Desk. The record and the last list stay readable.</p>}
        {s && <Breadth market={s.market} />}
      </section>

      <Worth d={d} />
      <OneList one={d.oneList} onOpen={onOpen} />

      {list.length > 0 ? (
        <section className="sd-list" aria-label="Today's candidates" data-jump="Picks">
          {list.map((x) => (
            <PickCard key={`${x.symbol}${x.side}`} x={x} live={live[x.symbol]} onOpen={onOpen} hold={d.hold} />
          ))}
        </section>
      ) : (
        <section className="an-card sd-empty" data-jump="Picks">
          <h3>{d.phase.id === "open" ? "No stock qualifies right now" : "No list for this session yet"}</h3>
          <p className="sd-dim">
            {d.phase.id === "open"
              ? "The scan runs every three minutes from 9:20. A quiet market can leave the list empty: that is an answer too."
              : d.phase.id === "pre"
                ? "The first scan runs at 9:20 AM. Meanwhile, the stocks to watch are below."
                : "The next list is made during the next market session."}
          </p>
        </section>
      )}

      {s && s.watch && s.watch.length > 0 && (
        <section className="an-card sd-watch" aria-labelledby="sd-watch-h" data-jump="Close">
          <header className="sd-sec">
            <h3 id="sd-watch-h">Close to qualifying</h3>
            <p className="sd-dim">Moving, but not yet strong or clear enough for a call.</p>
          </header>
          <ul>
            {s.watch.map((x) => (
              <li key={x.symbol}>
                <button type="button" className="sd-sym" onClick={() => onOpen && onOpen(x.symbol)}>
                  {x.symbol}
                </button>
                <span className={`sd-side ${x.side === "long" ? "is-long" : "is-short"}`}>{x.side.toUpperCase()}</span>
                <b>{x.score}</b>
                <span className="sd-dim">{x.why}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Candidates d={d} onOpen={onOpen} />
      <CallsTable d={d} live={live} onOpen={onOpen} />
      {(list.length > 0 || (d.candidates || []).length > 0) && <PageAi page="daypicks" title="AI review" index={group || "nifty500"} data={review} onDone={reloadReview} onOpen={onOpen} />}
      <Charts d={d} />
      <Learning d={d} />
      <p className="sd-foot">
        A ranked reading of market evidence with its measured record — not financial advice and not a promise. No method predicts every move, and past results do not guarantee profit: trade only with the stop, and size it so a loss is small. Nothing here places an order.
      </p>
    </div>
  );
}
