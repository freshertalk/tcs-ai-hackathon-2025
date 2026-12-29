// Research → Stocks of the Day (29 Nov 2026, the owner: "the top most eligible stocks, long or short, for intraday with high price
// action, volatility and momentum … from NIFTY 500 … keep the record of your calls, verify them, keep learning day by day"). The
// server (server/daypicks.js) scans, records, checks and learns; this page shows it, live on Zerodha's tick stream, with Google-like
// charts and the AI review (NVIDIA's free models by themselves, a paid model on a press). It reads only: no order is placed here.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { everyVisible } from "../../visible";
import { useLiveTicks } from "../analyzer/liveTicks";
import { inr, isNum, num, pct } from "../analyzer/format";
import { Bars, Donut } from "../review/charts";
import PageAi, { usePageReview } from "../review/PageAi";
import "../review/review.css";
import "./day-picks.css";
import { usePartGate } from "../../ux/partGate";
import GroupPicker, { useGroupChoice } from "../../ux/GroupPicker";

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

function Forecast({ label, f }) {
  if (!f) return null;
  const up = f.lean === "up";
  const none = f.lean === "none" || !f.lean;
  const p = isNum(f.pUp) ? Math.round((up || none ? f.pUp : 1 - f.pUp) * 100) : null;
  return (
    <span className={`sd-fc ${none ? "is-flat" : up ? "is-up" : "is-down"}`} data-tip={isNum(f.price) ? `About ${price(f.price)}${isNum(f.low) ? `, likely ${price(f.low)} – ${price(f.high)}` : ""}` : ""}>
      <small>{label}</small>
      <b>{none ? "no lean" : `${up ? "▲ up" : "▼ down"} ${p}%`}</b>
    </span>
  );
}

function Reading({ k, v, cls = "", tip }) {
  return (
    <div data-tip={tip || ""}>
      <dt>{k}</dt>
      <dd className={cls}>{v}</dd>
    </div>
  );
}

function PickCard({ x, live, onOpen }) {
  const d = x.data;
  const long = x.side === "long";
  const s = long ? 1 : -1;
  const px = live && isNum(live.last) ? live.last : x.price;
  const chg = live && isNum(live.changePct) ? live.changePct : x.changePct;
  const p = x.plan;
  const past = x.band && x.band.past;
  const build = d.build;
  return (
    <article className={`sd-card ${long ? "is-long" : "is-short"}`} aria-label={`${x.symbol} ${x.side}`}>
      <header className="sd-card__head">
        <span className="sd-rank">{x.rank}</span>
        <div className="sd-card__id">
          <button type="button" className="sd-sym" onClick={() => onOpen && onOpen(x.symbol)} data-tip="Open on the Desk">
            {x.symbol}
          </button>
          <span className={`sd-side ${long ? "is-long" : "is-short"}`}>{long ? "LONG" : "SHORT"}</span>
        </div>
        <div className="sd-card__px">
          <b>{price(px)}</b>
          <span className={tone(chg)}>{pct(chg)}</span>
        </div>
      </header>

      <div className="sd-score" data-tip={past ? `Calls this strong on the newest quarter of the stored sessions: ${past.winPct}% made money after costs (${rWords(past.avgR)} a call, ${past.n} cases); the price was their way 15 minutes later ${past.up15Pct}% of the time.` : "The rules' score, 0 to 100."}>
        <span>
          Strength <b>{x.score}</b> <small>{x.band ? x.band.label : ""}</small>
        </span>
        <span className="sd-meter">
          <i style={{ width: `${x.score}%` }} />
        </span>
        <span className="sd-score__past">
          {x.chanceProven && (
            <>
              Model: <b>{x.chance}%</b> chance of profit.{" "}
            </>
          )}
          {past ? (
            <>
              Past sessions: <b>{past.winPct}%</b> of calls this strong made money
              {isNum(past.avgR) && (
                <>
                  , <b className={tone(past.avgR)}>{rWords(past.avgR)}</b> a call after costs{past.avgR < 0 ? ": they lost on average, so skip it unless you have your own reason" : ""}
                </>
              )}
            </>
          ) : x.chanceProven ? null : (
            "Record still building"
          )}
        </span>
      </div>

      <dl className="sd-plan">
        <Reading k="Entry" v={price(p.entry)} />
        <Reading k="Stop" v={price(p.stop)} cls="is-down" tip={`Risk ${p.riskPct}% a share`} />
        <Reading k="Target 1" v={price(p.target)} cls="is-up" tip="1.5 times the risk" />
        <Reading k="Target 2" v={price(p.target2)} cls="is-up" tip="2.5 times the risk" />
      </dl>
      {p.odds && (
        <p className="sd-dim">
          Realistic odds from here: target 1 before the stop about {p.odds.target} times in 100, target 2 about {p.odds.target2}; the stop first about {p.odds.stop}. This assumes no edge.
        </p>
      )}
      {p.wall && (
        <p className="sd-wall">
          Strong level before the target: {price(p.wall.price)} ({p.wall.names.join(", ")})
        </p>
      )}

      {(x.forecast && (x.forecast.h5 || x.forecast.h15)) && (
        <div className="sd-fcs">
          <Forecast label="Next 5 min" f={x.forecast.h5} />
          <Forecast label="Next 15 min" f={x.forecast.h15} />
          {x.forecast.offForm && <small className="sd-dim">an unusual session: forecasts weigh less today</small>}
        </div>
      )}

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

      <div className="sd-why">
        <ul className="sd-why__for">
          {x.reasons.slice(0, 4).map((r) => (
            <li key={r.id}>{r.text}</li>
          ))}
        </ul>
        {x.against.length > 0 && (
          <ul className="sd-why__against">
            {x.against.slice(0, 3).map((r) => (
              <li key={r.id}>{r.text}</li>
            ))}
          </ul>
        )}
      </div>

      <details className="sd-levels">
        <summary>Levels around the price</summary>
        <div className="sd-levels__in">
          <ul>
            {[...x.levels.above].reverse().map((l) => (
              <li key={`a${l.price}`} className={l.strength >= 2 ? "is-strong" : ""}>
                <b>{price(l.price)}</b>
                <span>{l.names.join(" · ")}</span>
                <em>{pct(l.awayPct)}</em>
              </li>
            ))}
            <li className="is-now">
              <b>{price(px)}</b>
              <span>now</span>
              <em />
            </li>
            {x.levels.below.map((l) => (
              <li key={`b${l.price}`} className={l.strength >= 2 ? "is-strong" : ""}>
                <b>{price(l.price)}</b>
                <span>{l.names.join(" · ")}</span>
                <em>{pct(l.awayPct)}</em>
              </li>
            ))}
          </ul>
        </div>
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

/** The list to show: today's; outside market hours the latest one (labelled with its date) — never yesterday's during a session. */
const shownSnap = (d) => (d && d.snap && !(d.stale && (d.phase.id === "pre" || d.phase.id === "open")) ? d.snap : null);

function Tiles({ d }) {
  const list = shownSnap(d) ? d.snap.list : [];
  const longs = list.filter((x) => x.side === "long").length;
  const r = d.record.total;
  const m = d.model;
  return (
    <ul className="sd-tiles" aria-label="At a glance">
      <li className="is-long">
        <small>Long candidates</small>
        <b>{longs}</b>
      </li>
      <li className="is-short">
        <small>Short candidates</small>
        <b>{list.length - longs}</b>
      </li>
      <li className="is-blue" data-tip="Of the calls checked in the last 20 sessions, how many made money after costs">
        <small>Calls that made money</small>
        <b>{r.n ? `${r.winPct}%` : "—"}</b>
        <span>{r.n ? `${r.n} calls · ${rWords(r.avgR)} each` : "no checked call yet"}</span>
      </li>
      <li className="is-teal" data-tip="How often the price was the call's way 15 minutes after the call">
        <small>Right after 15 minutes</small>
        <b>{isNum(r.up15Pct) ? `${r.up15Pct}%` : "—"}</b>
        <span>{isNum(r.up5Pct) ? `after 5 minutes ${r.up5Pct}%` : "measured from the first call"}</span>
      </li>
      <li className="is-purple" data-tip="When the desk's 15-minute forecast had a lean, how often it was right">
        <small>15-min forecast right</small>
        <b>{d.record.forecast15.n ? `${d.record.forecast15.rightPct}%` : "—"}</b>
        <span>{d.record.forecast15.n ? `of ${d.record.forecast15.n} leans` : "no lean checked yet"}</span>
      </li>
      <li className="is-orange">
        <small>Model</small>
        <b>{m ? (m.proven ? "Leading" : "Rules lead") : "Not trained"}</b>
        <span>{m ? `${m.samples.toLocaleString("en-IN")} past decisions` : "after the history download"}</span>
      </li>
    </ul>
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

function Charts({ d, onOpen }) {
  const list = shownSnap(d) ? d.snap.list : [];
  const longs = list.filter((x) => x.side === "long").length;
  const days = d.record.days || [];
  const bands = (d.model && d.model.bands) || [];
  return (
    <section className="an-card rv-ins sd-charts" aria-labelledby="sd-ch" data-jump="Charts">
      <header className="rv-ins__head">
        <h3 id="sd-ch">The list and the record in charts</h3>
        <p className="rv-dim">Hover a bar for its figures; tap a stock to open it.</p>
      </header>
      <div className="rv-ins__grid">
        <div className="rv-tile">
          <h4>Long against short</h4>
          <Donut label="Long against short" centre={list.length} sub="listed" parts={[{ id: "long", label: "Long", value: longs, cls: "is-long" }, { id: "short", label: "Short", value: list.length - longs, cls: "is-short" }]} />
        </div>
        <div className="rv-tile rv-tile--wide">
          <h4>Strength of each candidate (short to the left)</h4>
          <Bars signed onPick={onOpen} rows={list.map((x) => ({ key: x.symbol, label: x.symbol, value: x.side === "long" ? x.score : -x.score, words: `${x.score} · ${x.side}`, note: `${x.symbol}: ${x.side}, strength ${x.score}` }))} empty="No candidate yet." />
        </div>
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
        <p className="sd-dim">From the daily candles: wide range, momentum and closeness to the 20-day level. No call is made before 9:30.</p>
      </header>
      <ul>
        {list.map((x) => (
          <li key={x.symbol} className={x.side === "long" ? "is-long" : "is-short"}>
            <button type="button" className="sd-sym" onClick={() => onOpen && onOpen(x.symbol)}>
              {x.symbol}
            </button>
            <span className={`sd-side ${x.side === "long" ? "is-long" : "is-short"}`}>{x.side === "long" ? "LONG" : "SHORT"}</span>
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

      <Tiles d={d} />

      {list.length > 0 ? (
        <section className="sd-list" aria-label="Today's candidates" data-jump="Picks">
          {list.map((x) => (
            <PickCard key={`${x.symbol}${x.side}`} x={x} live={live[x.symbol]} onOpen={onOpen} />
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
      <Charts d={d} onOpen={onOpen} />
      <Learning d={d} />
      <p className="sd-foot">
        A ranked reading of market evidence with its measured record — not financial advice and not a promise. No method predicts every move, and past results do not guarantee profit: trade only with the stop, and size it so a loss is small. Nothing here places an order.
      </p>
    </div>
  );
}
