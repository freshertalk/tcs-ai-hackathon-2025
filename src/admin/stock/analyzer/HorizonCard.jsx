// The 5- and 15-minute forecast on the Desk and in Research: the price, the high and the low the stock is expected to
// reach, the chance it is higher, the levels it is likely to touch — and, beside them, THE CHECK: whether each forecast
// already made turned out correct or wrong (by one stated rule), how many of the last twenty were, and what the last
// check taught. The server forecasts, checks and learns (server/horizon.js, server/market/horizon.js); this only shows it.

import React, { useEffect, useState } from "react";
import { api, peek } from "../../api";
import { everyVisible } from "../../visible";
import { useAuth } from "../../auth";
import { inr, isNum, num } from "./format";
import { StaleNote, isOld, missed, took } from "./staleNote";
import "./horizon.css";
import { usePartGate } from "../../ux/partGate";
import useRead from "../../useRead";
import CardRecord from "../../CardRecord";

/** The forecaster's targets, in words (the decision trees' line). */
const TREE_NAME = { r1: "5 min", r2: "10 min", r3: "15 min", r4: "20 min", r6: "30 min", u3: "15-min high", u4: "20-min high", u6: "30-min high", d3: "15-min low", d4: "20-min low", d6: "30-min low" };

const enc = encodeURIComponent;
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }) : "");
const clockS = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "");
const day = (iso) => (iso ? new Date(`${String(iso).slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "—");
const pc = (x, d = 0) => (isNum(x) ? `${(x * 100).toFixed(d)}%` : "—");
const sgn = (x, d = 2) => (isNum(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(d)}%` : "—");
const tone = (x) => (!isNum(x) || x === 0 ? "flat" : x > 0 ? "up" : "down");

/**
 * The forecast for a stock, re-read every 15 seconds while the page is visible: the server keeps one per finished 5-minute
 * bar, and between bars it is updated with the price traded now (server/market/nowcast.js) once that update is proven.
 */
export function useHorizon(symbol, enabled = true) {
  const gate = usePartGate(); // a hidden page tab stops asking (phase 7, P1)
  const url = `/api/admin/market/horizon/${enc(symbol || "")}`;
  const [s, setS] = useState(() => {
    const seen = enabled && symbol ? peek(url, 60000) : null;
    return seen ? { loading: false, data: seen, error: "" } : { loading: Boolean(enabled && symbol), data: null, error: "" };
  });
  useEffect(() => {
    let alive = true;
    if (!enabled || !symbol) return undefined;
    const seen = peek(url, 60000);
    setS(seen ? took(seen) : { loading: true, data: null, error: "" });
    const read = () =>
      api(url)
        .then((d) => alive && setS(took(d)))
        .catch((e) => alive && setS(missed(e)));
    read();
    const stop = everyVisible(read, 15000, { topics: ["horizon"], gate });
    return () => {
      alive = false;
      if (stop) stop();
    };
  }, [url, symbol, enabled, gate]);
  return s;
}

/** The price path: now, 5, 10, 15, 20 and 30 minutes, the band around it, and the headline marked. */
function Path({ d }) {
  // updated with the live price (when that update leads): the path starts from the price now, each point at its minutes from now
  const nc = d.nowcast && d.nowcast.leads && d.nowcast.available && d.nowcast.horizons.length ? d.nowcast : null;
  const anchor = nc ? nc.price : d.anchor.price;
  const from = nc ? Date.parse(nc.at) : Date.parse(d.anchor.at);
  const pts = [
    { m: 0, at: null, price: anchor, low: anchor, high: anchor },
    ...(nc ? nc.horizons : d.horizons).map((h) => ({ m: nc ? Math.max(0, (Date.parse(h.at) - from) / 60000) : h.minutes, at: h.at, price: h.price, low: h.low, high: h.high })),
  ];
  const W = 300;
  const Hh = 78;
  const pad = 6;
  const lo = Math.min(...pts.map((p) => p.low), ...(d.reach || []).map((r) => r.down.price));
  const hi = Math.max(...pts.map((p) => p.high), ...(d.reach || []).map((r) => r.up.price));
  const span = hi - lo || 1;
  const x = (m) => pad + (m / 30) * (W - 2 * pad);
  const y = (v) => Hh - pad - ((v - lo) / span) * (Hh - 2 * pad);
  const band = [...pts.map((p) => `${x(p.m)},${y(p.high)}`), ...[...pts].reverse().map((p) => `${x(p.m)},${y(p.low)}`)].join(" ");
  const line = pts.map((p) => `${x(p.m)},${y(p.price)}`).join(" ");
  const head = d.headline;
  return (
    <svg className="hz-path" viewBox={`0 0 ${W} ${Hh}`} role="img" aria-label="The expected price over the next 30 minutes, with its band">
      <line className="hz-path__base" x1={pad} x2={W - pad} y1={y(anchor)} y2={y(anchor)} />
      <polygon className="hz-path__band" points={band} />
      <polyline className={`hz-path__line hz-path__line--${tone(head ? head.pct : 0)}`} points={line} />
      {pts.map((p) => (
        <circle
          key={p.m}
          className={`hz-path__dot ${head && p.at === head.at ? "is-head" : ""}`}
          cx={x(p.m)}
          cy={y(p.price)}
          r={head && p.at === head.at ? 4 : 2.4}
        />
      ))}
      {[0, 15, 30].map((m) => (
        <text key={m} className="hz-path__t" x={x(m)} y={Hh - 0.5} textAnchor={m === 0 ? "start" : m === 30 ? "end" : "middle"}>
          {m === 0 ? "now" : `+${m}m`}
        </text>
      ))}
    </svg>
  );
}

function Accuracy({ d }) {
  const l = d.learning || {};
  const live = d.live || {};
  const own = d.own || {};
  const g = d.headline && d.headline.grade;
  return (
    <div className="hz-acc">
      {g && <p className="hz-acc__grade">{g.text}</p>}
      <ul className="hz-acc__list">
        {live.n > 0 && (
          <li data-tip="Forecasts the desk really made while the market was open, scored 30 minutes later, for every stock followed.">
            <b>Live record</b>
            <span>
              {live.n.toLocaleString("en-IN")} forecasts · direction {pc(live.dirAcc)}
              {live.strongN ? ` · strong calls ${pc(live.strongAcc)} (${live.strongN})` : ""} · band held {pc(live.coverage)} · miss {num(live.missPct, 3)}% vs{" "}
              {num(live.naivePct, 3)}% if nothing moved
            </span>
          </li>
        )}
        {own.n > 0 && (
          <li>
            <b>This stock</b>
            <span>
              {own.n} forecasts · direction {pc(own.dirAcc)} · band held {pc(own.coverage)}
            </span>
          </li>
        )}
        {d.stock && d.stock.n > 0 && (
          <li data-tip="The model's forecasts for this stock on sessions it learned from afterwards: tested before it learned each day.">
            <b>Tested on its history</b>
            <span>
              {d.stock.n.toLocaleString("en-IN")} examples · direction {pc(d.stock.dirAcc)} · miss {num(d.stock.missPct, 3)}% vs {num(d.stock.naivePct, 3)}%
            </span>
          </li>
        )}
        {l.nowcast && <NowcastLine r={l.nowcast} leads={Boolean(d.nowcast && d.nowcast.leads)} />}
        {l.trained && (
          <li>
            <b>Learning</b>
            <span>
              {l.examples ? `${l.examples.toLocaleString("en-IN")} examples` : ""} · {l.stocks || "?"} stocks · history to {day(l.lastDate)} · {l.daysLearned}{" "}
              evening{l.daysLearned === 1 ? "" : "s"} learned since training{l.live && l.live.n ? ` · ${l.live.n} live forecasts taught it` : ""}
            </span>
          </li>
        )}
      </ul>
    </div>
  );
}

const pct1 = (x) => (isNum(x) ? `${x.toFixed(1)}%` : "—");

/** The live-price update's record: in use or being measured, and what it has cut on the replayed recorded sessions. */
function NowcastLine({ r, leads }) {
  if (!r) return null;
  const measured = r.days > 0 && isNum(r.short.gainPct) && isNum(r.long.gainPct);
  return (
    <li data-tip="Between bar closes the forecast is updated with the price traded now. Each evening every recorded session is replayed minute by minute and the update is scored against the bar's own forecast on sessions it had not learned from. It leads only once it is proven to miss less at 5 and at 15 minutes.">
      <b>Live-price update</b>
      <span>
        {leads ? "in use" : r.leads ? "proven (no live price just now)" : "being measured, not used yet"}
        {measured
          ? ` · on ${r.days} recorded session${r.days === 1 ? "" : "s"} it cut the miss by ${pct1(r.short.gainPct)} at 5–10 min and ${pct1(r.long.gainPct)} at 15–30 min`
          : " · no recorded session replayed yet"}
        {!r.leads && measured ? ` · it needs ${r.need.days} sessions and ${r.need.rows.toLocaleString("en-IN")} scored forecasts with a cut at both` : ""}
      </span>
    </li>
  );
}

/** Was the side right? A small badge; a forecast that named no side is neither right nor wrong ("not yet" while its time has not come). */
function Verdict({ v }) {
  if (!v) return <span className="hz-v hz-v--wait">not yet</span>;
  if (v.ok === null)
    return (
      <span className="hz-v hz-v--wait" data-tip="It leaned to neither side, so there is no side to be right about. Its band is counted apart.">
        no side named
      </span>
    );
  return (
    <span className={`hz-v hz-v--${v.ok ? "ok" : "no"}`} data-tip="It leaned one way, so it is judged on the side the price ended on.">
      {v.ok ? "✓ Right" : "✗ Wrong"}
    </span>
  );
}

/** Whether the move it expects would pay for a trade, in one short line. */
const costLine = (h) => (h && h.cost && !h.cost.covered ? `${sgn(h.pct)} does not cover the ${h.cost.pct.toFixed(2)}% a round trip costs` : "");

const said = (v) => (v.side ? `${v.side === "up" ? "UP" : "DOWN"} (${pc(v.p)})` : "no clear lean");

/** One horizon of the check: the last forecast that has been checked, and the count of the last twenty. */
function CheckSide({ s, compact }) {
  const v = s.last;
  return (
    <li>
      <b>{s.minutes} min</b>
      <Verdict v={v} />
      {v ? (
        !compact && (
          <span>
            at {clock(v.made)} it said {said(v)}: {num(v.from)} → {num(v.forecast)} by {clock(v.for)}. It was {num(v.actual)} ({sgn(v.movePct)}), {v.inBand ? "inside" : "outside"} its band {num(v.low)}–{num(v.high)}
          </span>
        )
      ) : (
        <span>no forecast of this stock has reached its time yet</span>
      )}
      {s.band && s.band.n > 0 && (
        <i data-tip="The band is made to hold about 70 of 100 outcomes: near 70% it is as wide as it says.">
          last {s.band.n}: {s.n ? `side right ${s.ok} of ${s.n}` : "no side named"} · inside the band {s.band.ok}
        </i>
      )}
      {s.all && s.all.n > s.n && (
        <i data-tip="Every forecast that named a side, for every stock followed, over the last 45 days. A coin is right half the time.">
          every stock: side right {s.all.ok.toLocaleString("en-IN")} of {s.all.n.toLocaleString("en-IN")} ({pc(s.all.pct)})
        </i>
      )}
    </li>
  );
}

/** The check: every forecast kept is held against what happened when its time comes, and learned from either way. */
function Checks({ c, compact }) {
  if (!c || !c.h5 || !c.h15) return null;
  return (
    <div className="hz-check" role="group" aria-label="The check: was each forecast right?">
      <h4 data-tip={c.rule}>The check: was it right?</h4>
      <ul>
        <CheckSide s={c.h5} compact={compact} />
        <CheckSide s={c.h15} compact={compact} />
      </ul>
      {!compact && c.learned && <p className="hz-check__learn">{c.learned.text}</p>}
      {!compact && <p className="hz-check__rule">{c.rule}</p>}
    </div>
  );
}

function Details({ d }) {
  const nc = d.nowcast && d.nowcast.leads && d.nowcast.available && d.nowcast.horizons.length ? d.nowcast : null;
  return (
    <div className="hz-more">
      {nc && (
        <p className="hz-dim">
          Updated with the live price {inr(nc.price)} at {clockS(nc.at)}: moves and chances are from that price. The bar that closed at {clock(d.anchor.at)} ({inr(d.anchor.price)}) is where the
          forecaster's own reading starts.
        </p>
      )}
      <div className="hz-scroll">
        <table className="hz-table">
          <thead>
            <tr>
              <th>Time</th>
              <th className="hz-n">Price</th>
              <th className="hz-n">{nc ? "Move from now" : "Move"}</th>
              <th className="hz-n">70% band</th>
              <th className="hz-n">{nc ? "Chance above now" : "Chance up"}</th>
            </tr>
          </thead>
          <tbody>
            {(nc ? nc.horizons : d.horizons).map((h) => (
              <tr key={h.minutes}>
                <th scope="row">
                  {clock(h.at)} <small>+{h.minutes} min</small>
                </th>
                <td className="hz-n">{inr(h.price)}</td>
                <td className={`hz-n is-${tone(h.pct)}`}>{sgn(h.pct)}</td>
                <td className="hz-n">
                  {num(h.low)} – {num(h.high)}
                </td>
                <td className="hz-n">{pc(h.pUp)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {d.levels && d.levels.length > 0 && (
        <>
          <h4>Levels: the chance the price touches them</h4>
          <div className="hz-scroll">
            <table className="hz-table">
              <thead>
                <tr>
                  <th>Level</th>
                  <th className="hz-n">Price</th>
                  <th className="hz-n">From now</th>
                  <th className="hz-n">In 15 min</th>
                  <th className="hz-n">In 30 min</th>
                </tr>
              </thead>
              <tbody>
                {d.levels.map((l) => (
                  <tr key={`${l.name}${l.price}`}>
                    <th scope="row">{l.name}</th>
                    <td className="hz-n">{inr(l.price)}</td>
                    <td className={`hz-n is-${tone(l.distPct)}`}>{sgn(l.distPct)}</td>
                    <td className="hz-n">{pc(l.p15)}</td>
                    <td className="hz-n">{pc(l.p30)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {d.history && d.history.length > 0 && (
        <>
          <h4>The last forecasts for {d.symbol}, and what happened</h4>
          <div className="hz-scroll">
            <table className="hz-table">
              <thead>
                <tr>
                  <th>Made</th>
                  <th className="hz-n">Price then</th>
                  <th className="hz-n">5 min: forecast → actual</th>
                  <th>Check</th>
                  <th className="hz-n">15 min: forecast → actual</th>
                  <th className="hz-n">Miss</th>
                  <th>Check</th>
                </tr>
              </thead>
              <tbody>
                {d.history.map((r) => (
                  <tr key={r.at}>
                    <th scope="row">{clock(r.at)}</th>
                    <td className="hz-n">{num(r.price)}</td>
                    <td className="hz-n">{r.v5 ? `${num(r.v5.forecast)} → ${num(r.v5.actual)}` : "—"}</td>
                    <td>
                      <Verdict v={r.v5} />
                    </td>
                    <td className="hz-n">
                      {num(r.forecast)} → {num(r.actual)}
                    </td>
                    <td className="hz-n">{sgn(r.missPct, 3)}</td>
                    <td>
                      <Verdict v={r.v15 || (r.right === true || r.right === false ? { ok: r.right, basis: "direction" } : null)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className="hz-rule">{d.rule}</p>
    </div>
  );
}

/** The card. `compact` is the Research row's version (no path, details folded). */
/**
 * The forecast in two small chips for the price bar: which way the 5- and the 15-minute calls lean and how surely, and
 * how many of this stock's last checked 15-minute forecasts were correct. Pressing it goes to the full card.
 */
export function ForecastChips({ state, onOpen, ahead = null, cast = null }) {
  const d = state && state.data;
  // 15 Dec 2026: with the Desk's combined forecast at hand (`cast`, server/bestcast.js) the two chips show ITS lean — from the
  // price now — so the head says what the decision row under it says; the forecaster's own bar-close calls stay on its card
  const cz = cast && cast.available ? cast.horizons || [] : [];
  const c5 = cz.find((x) => x.key === "5") || null;
  const c15 = cz.find((x) => x.key === "15") || null;
  if (c5 || c15) {
    const one = (label, h) =>
      h ? (
        <span className={`fc-chip is-${h.lean === "up" ? "up" : h.lean === "down" ? "down" : "flat"}`}>
          <small>{label}</small>
          <b>
            {h.lean === "up" ? "▲" : h.lean === "down" ? "▼" : "●"} {pc(h.lean === "down" ? 1 - h.pUp : h.pUp)}
          </b>
        </span>
      ) : null;
    const lead = c15 || c5;
    return (
      <button
        type="button"
        className="sv__fc"
        onClick={onOpen}
        data-tip={`The Desk's forecast from the price now: about 5 and about 15 minutes ahead (${inr(lead.price)} by ${clock(lead.at)}, ${sgn(lead.pct)}). ▲ a rise is more likely, ▼ a fall, ● no clear lean; the figure is that chance (for ● the chance of a rise). The record is under the forecast.`}
      >
        {one("5m", c5)}
        {one("15m", c15)}
      </button>
    );
  }
  if (!d || !d.available || !d.headline) return null;
  // the early calls (AheadCard.jsx): one more chip, only when something is called for the next 15 minutes
  const ad = ahead && ahead.data && ahead.data.available ? ahead.data : null;
  const ah = ad ? ad.horizons.find((x) => x.key === "15") || ad.horizons[0] : null;
  const rev = ah && ah.reversal && (ah.reversal.tier === "raised" || ah.reversal.tier === "likely") ? ah.reversal : null;
  const early = !ah ? null : rev ? { tone: "warn", label: "turn?", value: pc(rev.p) } : ah.momentum.state === "building" ? { tone: "accent", label: "momentum", value: `▲ ${pc(ah.momentum.big.p)}` } : ah.momentum.state === "fading" ? { tone: "quiet", label: "momentum", value: `▽ ${pc(ah.momentum.calm.p)}` } : null;
  const chip = (label, head) => {
    if (!head || !head.call) return null;
    const c = head.call;
    return (
      <span className={`fc-chip is-${c.side || "flat"}`}>
        <small>{label}</small>
        <b>
          {c.side === "up" ? "▲" : c.side === "down" ? "▼" : "●"} {c.p ? pc(c.p) : "—"}
        </b>
      </span>
    );
  };
  const k = d.checks && d.checks.h15;
  return (
    <button
      type="button"
      className="sv__fc"
      onClick={onOpen}
      data-tip={`The forecast: the 5-minute call for ${d.headline5 ? clock(d.headline5.at) : "—"} and the 15-minute call for ${clock(d.headline.at)} (${inr(d.headline.price)}, ${sgn(d.headline.pct)}). The arrow is the side it leans to, the number the chance it gives that side.${costLine(d.headline) ? ` Too small to trade: ${costLine(d.headline)}.` : ""}${k && k.n ? ` Of this stock's last ${k.band ? k.band.n : 20} checked 15-minute forecasts, ${k.n} named a side and ${k.ok} of those were right.` : ""} ${early ? ` Early call: ${ah.read}` : ""} Press for the full forecast and the check.`}
    >
      {chip("5m", d.headline5)}
      {chip("15m", d.headline)}
      {k && k.n > 0 && (
        <span className="fc-chip fc-chip--check">
          <small>side right</small>
          <b>
            {k.ok}/{k.n}
          </b>
        </span>
      )}
      {early && (
        <span className={`fc-chip fc-chip--early is-${early.tone}`}>
          <small>{early.label}</small>
          <b>{early.value}</b>
        </span>
      )}
    </button>
  );
}

export default function HorizonCard({ symbol, enabled = true, compact = false, state = null }) {
  const own = useHorizon(symbol, enabled && !state);
  const h = state || own;
  const [more, setMore] = useState(false);
  const d = h.data;
  if (!enabled || !symbol) return null;
  if (!d)
    return (
      <section className="hz hz--wait">
        {h.error ? (
          <p className="adm-alert adm-alert--info">The 15-minute forecast is not available: {h.error}</p>
        ) : (
          <p className="hz-dim">Reading the 15-minute forecast…</p>
        )}
      </section>
    );
  const head = d.available ? d.headline : null;
  const call = head ? head.call : null;
  const head5 = d.available ? d.headline5 || null : null;
  const call5 = head5 ? head5.call : null;
  const t = tone(head ? head.pct : 0);
  const old = isOld(h);
  return (
    <section className={`hz hz--${call && call.side ? call.side : "flat"} ${compact ? "hz--compact" : ""}${old ? " is-old" : ""}`} aria-label={`The next 15 minutes for ${symbol}`}>
      <header className="hz-head">
        <h3>Next 5 and 15 minutes</h3>
        {call5 && (
          <span className={`hz-call hz-call--${call5.side || "flat"}`} data-tip={`The 5-minute call: for ${clock(head5.at)}, ${head5.minutesAhead} min ahead. Which way the model leans and the chance it gives that side.`}>
            <small>5 min</small>
            {call5.word}
            {call5.p ? <b> {pc(call5.p)}</b> : null}
          </span>
        )}
        {call && (
          <span
            className={`hz-call hz-call--${call.side || "flat"}`}
            data-tip="Which way the model leans, and the chance it gives that side. Measured: the table below says how often such calls were right."
          >
            {head5 && <small>15 min</small>}
            {call.word}
            {call.p ? <b> {pc(call.p)}</b> : null}
          </span>
        )}
        {head && (
          <small className="hz-when">
            {head.basis === "live" && head.from
              ? `for ${clock(head.at)} · updated with the live price ${inr(head.from.price)} at ${clockS(head.from.at)}`
              : `for ${clock(head.at)} · from the bar that closed at ${clock(d.anchor.at)}`}
            {old ? "" : ` · ${head.minutesAhead} min ahead`}
          </small>
        )}
        {d.available && (
          <button type="button" className="hz-more-btn" onClick={() => setMore((v) => !v)} aria-expanded={more}>
            {more ? "Hide details" : "Details"}
          </button>
        )}
      </header>
      <StaleNote s={h} />

      {!d.available ? (
        <p className="hz-dim" role="status">
          {d.reason || "No forecast right now."}
        </p>
      ) : (
        <>
          <div className="hz-body">
            <div className="hz-left">
              <div className="hz-grid">
                <div className={`hz-box hz-box--main is-${t}`} data-tip="The most probable price at that time.">
                  <small>Price at {clock(head.at)}</small>
                  <b>{inr(head.price)}</b>
                  <span>{sgn(head.pct)}</span>
                </div>
                <div className="hz-box" data-tip="About 70% of outcomes should land inside this band.">
                  <small>70% band</small>
                  <b>
                    {num(head.low)} – {num(head.high)}
                  </b>
                  <span>±{num(head.sdPct, 2)}% typical miss</span>
                </div>
                <div className="hz-box is-up" data-tip="How high the price is expected to reach before then.">
                  <small>Expected high</small>
                  <b>{head.reach ? inr(head.reach.up.price) : "—"}</b>
                  <span>{head.reach ? sgn(head.reach.up.pct) : ""}</span>
                </div>
                <div className="hz-box is-down" data-tip="How low the price is expected to go before then.">
                  <small>Expected low</small>
                  <b>{head.reach ? inr(head.reach.down.price) : "—"}</b>
                  <span>{head.reach ? sgn(head.reach.down.pct) : ""}</span>
                </div>
                <div className="hz-box" data-tip={head.basis === "live" ? "The chance that the price is higher at that time than the price traded now." : "The model's chance that the price is higher at that time than now."}>
                  <small>Chance higher</small>
                  <b>{pc(head.pUp)}</b>
                  <span data-tip={costLine(head)}>{call && call.grade !== "none" ? (costLine(head) ? "too small to trade" : `grade ${call.grade}`) : "no edge"}</span>
                </div>
              </div>
              {head5 && (
                <p className={`hz-five is-${tone(head5.pct)}`} aria-label="The 5-minute forecast">
                  <b>In 5 minutes</b>
                  <span>
                    {inr(head5.price)} <em>{sgn(head5.pct)}</em> at {clock(head5.at)} ({head5.minutesAhead} min ahead)
                  </span>
                  <span>
                    band {num(head5.low)} – {num(head5.high)}
                  </span>
                  <span>chance higher {pc(head5.pUp)}</span>
                  <span data-tip={costLine(head5)}>{call5 && call5.grade !== "none" ? (costLine(head5) ? "too small to trade" : `grade ${call5.grade}`) : "no edge"}</span>
                </p>
              )}
              {d.ahead && [["h60", d.ahead.h60.minutes >= 60 ? "Next 60 minutes" : `Next ${d.ahead.h60.minutes} minutes, to the close`], ["rest", "Rest of the day"]].map(
                ([k, name]) =>
                  d.ahead[k] && (
                    <p
                      key={k}
                      className="hz-five is-flat"
                      aria-label={`The range: ${name}`}
                      data-tip={`Lines the high and the low stay inside on about 7 and on 9 of 10 occasions, from this stock's usual 5-minute move, the time of day and today's pace. Not a target and not a call of a side. Counted on ${d.ahead.held.sessions} sessions the lines were not fitted on: the 7-in-10 lines held ${d.ahead.held[k][0]}%, the 9-in-10 lines ${d.ahead.held[k][1]}%.`}
                    >
                      <b>{name}</b>
                      <span>
                        7 in 10: {num(d.ahead[k].down[0])} – {num(d.ahead[k].up[0])} (±{num(d.ahead[k].pct[0], 2)}%)
                      </span>
                      <span>
                        9 in 10: {num(d.ahead[k].down[1])} – {num(d.ahead[k].up[1])} (±{num(d.ahead[k].pct[1], 2)}%)
                      </span>
                    </p>
                  )
              )}
              {d.levels && d.levels.length > 0 && (
                <ul className="hz-levels" aria-label="Levels and the chance of touching them within 15 minutes">
                  {d.levels
                    .filter((l) => isNum(l.p15))
                    .slice(0, 6)
                    .map((l) => (
                      <li
                        key={`${l.name}${l.price}`}
                        className={`is-${l.side === "above" ? "up" : "down"}`}
                        data-tip={`${l.name} ${inr(l.price)}, ${sgn(l.distPct)} from now: ${pc(l.p15)} chance of touching it within 15 minutes, ${pc(l.p30)} within 30.`}
                      >
                        <span>{l.name}</span> <b>{num(l.price)}</b> <i>{pc(l.p15)}</i>
                      </li>
                    ))}
                </ul>
              )}
              {d.why && d.why.length > 0 && (
                <p className="hz-why">
                  <b>Why (15 min):</b> {d.why.map((w) => `${w.text} ${w.side === "up" ? "↑" : "↓"}`).join(" · ")}.
                </p>
              )}
              {d.flow && (
                <p
                  className="hz-why hz-flow"
                  data-tip="Read by the market recorder at the close of the last 5-minute bar: the whole order book's quantity on each side, and the near-month future's open interest. They are added to the forecast only while they are proven, on sessions not seen before, to reduce its miss."
                >
                  <b>Order book at {d.flow.at}:</b> {isNum(d.flow.buyShare) ? `${Math.round(d.flow.buyShare * 100)}% of the quantity waiting is on the buy side` : "not read"}
                  {isNum(d.flow.oi15Pct) ? ` · futures open interest ${sgn(d.flow.oi15Pct)} in 15 min${d.flow.position ? ` (${d.flow.position})` : ""}` : ""} ·{" "}
                  {d.flow.inUse ? "counted in this forecast (proven on unseen sessions)" : `shown only: not yet proven to improve the forecast (${Number(d.flow.scored || 0).toLocaleString("en-IN")} forecasts scored so far)`}.
                </p>
              )}
            </div>
            {!compact && <Path d={d} />}
          </div>
        </>
      )}
      {d.available && Array.isArray(d.notes) && d.notes.length > 0 && (
        <ul className="hz-notes" role="status" aria-label="What this forecast could not see">
          {d.notes.map((n) => (
            <li key={n.slice(0, 40)}>{n}</li>
          ))}
        </ul>
      )}
      <Checks c={d.checks} compact={compact} />
      <Accuracy d={d} />
      <CardRecord ids={["best:5", "best:15"]} className="hz-five is-flat" />
      {more && d.available && <Details d={d} />}
    </section>
  );
}

const MINUTES = [5, 10, 15, 20, 30];

/** How the forecaster keeps itself honest (8 Dec 2026): the recipe, each horizon's band and chance, and the live-price update. */
function Reliability({ l, owner, busy, replay }) {
  if (!l) return null;
  const nc = l.nowcast;
  return (
    <>
      <p className="hz-why" data-tip="The scale of every session it learns from is taken from the sessions before it only (as the live forecast's is), and the sessions it had not seen alternate between the half that chooses and the half that only measures — so the numbers in the table above are not flattered.">
        <b>How it was tested:</b>{" "}
        {l.recipe >= 2
          ? "honestly — each session scaled only by the sessions before it, choices made on alternate unseen sessions and the numbers measured on the others."
          : "with the older recipe (it trains again by itself with the honest one; the forecasts carry on meanwhile)."}
      </p>
      {Array.isArray(l.bandK) && (
        <p className="hz-why" data-tip="Each forecast horizon keeps its own band width, moved a little every evening by how many outcomes it really held (70% is the aim), and its own calibration of the stated chance (a temperature: below 1 makes the chances humbler, above 1 bolder, chosen on unseen sessions).">
          <b>Bands and chances, per horizon:</b>{" "}
          {MINUTES.map((m, i) => `${m} min ×${num(l.bandK[i], 2)}${Array.isArray(l.temp) && l.temp[i] !== 1 ? `, chance ×${num(l.temp[i], 2)}` : ""}`).join(" · ")}
        </p>
      )}
      {nc && (
        <p className="hz-why" data-tip="Between bar closes the forecast is updated with the price traded now (a Brownian bridge: the part of the horizon already gone is known). Every recorded session is replayed minute by minute and the update is scored, before it is learned, against the bar's own forecast.">
          <b>Live-price update:</b> {nc.leads ? "in use" : "being measured, not used yet"}
          {nc.days > 0
            ? ` — on ${nc.days} recorded session${nc.days === 1 ? "" : "s"} (to ${day(nc.lastDate)}) it cut the miss by ${pct1(nc.short.gainPct)} at 5–10 min and ${pct1(nc.long.gainPct)} at 15–30 min; direction from the price at the moment ${pc(nc.short.dirNow, 1)} at 5–10 min, band held ${pc(nc.short.coverNow, 0)}`
            : " — no recorded session replayed yet (the market recorder keeps every minute; the replay runs after the close)"}
          .
          {owner && (
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm hz-inline-btn" disabled={busy} onClick={replay}>
              Replay recorded sessions
            </button>
          )}
        </p>
      )}
    </>
  );
}

/** What the forecaster has measured about itself, and the two buttons that make it learn. */
export function HorizonBoard() {
  const gate = usePartGate(); // a hidden page tab stops asking (phase 7, P1)
  const { user } = useAuth() || {};
  const owner = Boolean(user && user.role === "superadmin");
  const s = useRead("/api/admin/market/horizon", { every: 20000, topics: ["horizon"], gate });
  const [msg, setMsg] = useState("");
  const run = async (path) => {
    setMsg("");
    try {
      s.set(await api(path, { method: "POST" }));
    } catch (e) {
      setMsg(e.message);
    }
  };
  // the live-price update's replay answers with its own status: the board is read again afterwards
  const replay = async () => {
    setMsg("");
    try {
      await api("/api/admin/market/nowcast/learn", { method: "POST" });
      s.reload();
    } catch (e) {
      setMsg(e.message);
    }
  };
  const d = s.data;
  if (!d)
    return (
      <section className="hz hz--board">
        {s.error ? <p className="adm-alert adm-alert--info">{s.error}</p> : <p className="hz-dim">Reading the forecaster’s record…</p>}
      </section>
    );
  const v = d.validation;
  const busy = d.job && !d.job.finishedAt;
  return (
    <section className="hz hz--board" aria-label="How the 15-minute forecaster has done">
      <header className="hz-head">
        <h3>15-minute forecaster · what it has learned</h3>
        {d.trained ? (
          <small className="hz-when">
            learned from {d.learning.examples.toLocaleString("en-IN")} examples · to {day(d.learning.lastDate)}
          </small>
        ) : (
          <small className="hz-when">not trained yet</small>
        )}
        {owner && (
          <span className="hz-btns">
            <button
              type="button"
              className="adm-btn adm-btn--ghost adm-btn--sm"
              disabled={busy}
              onClick={() => run("/api/admin/market/horizon/train")}
              data-tip="Learn again from every stored session of the NIFTY 100 (about a year of 5-minute bars). It runs in the background and takes a few minutes."
            >
              Learn from all history
            </button>
            <button
              type="button"
              className="adm-btn adm-btn--ghost adm-btn--sm"
              disabled={busy || !d.trained}
              onClick={() => run("/api/admin/market/horizon/learn")}
              data-tip="Forecast and then learn every session newer than the last one learned. It also happens by itself at 3:40 PM."
            >
              Learn new sessions
            </button>
          </span>
        )}
      </header>
      {busy && (
        <p className="hz-job" role="status">
          {d.job.kind === "train" ? "Learning from the stored history" : "Learning the new sessions"}: {d.job.phase} — {d.job.done} of {d.job.total} stocks ·{" "}
          {d.job.rows.toLocaleString("en-IN")} examples
        </p>
      )}
      {(msg || (d.job && d.job.error)) && <p className="adm-alert adm-alert--error">{msg || d.job.error}</p>}
      {!d.trained ? (
        <p className="hz-dim">
          It learns from the NIFTY 100’s stored 5-minute history
          {d.history ? ` (${d.history.stocks} of ${d.history.expected} stocks stored, ${d.history.sessions} sessions)` : ""}. When enough is stored it trains by
          itself; the owner can also start it above. No forecast is shown until it has been tested.
        </p>
      ) : (
        <>
          {v && (
            <>
              <h4>
                Tested on sessions it had not seen ({day(v.from)} – {day(v.to)}, {v.examples.toLocaleString("en-IN")} examples, {v.stocks} stocks)
              </h4>
              <div className="hz-scroll">
                <table className="hz-table">
                  <thead>
                    <tr>
                      <th>Ahead</th>
                      <th className="hz-n">Direction right</th>
                      <th className="hz-n">When it leaned 70%+</th>
                      <th className="hz-n">Miss</th>
                      <th className="hz-n">If nothing moved</th>
                      <th className="hz-n">70% band held</th>
                    </tr>
                  </thead>
                  <tbody>
                    {v.horizons.map((x) => {
                      const strong = (x.bins || []).filter((b) => b.lo >= 0.7);
                      const calls = strong.reduce((a, b) => a + b.calls, 0);
                      const right = strong.reduce((a, b) => a + b.right, 0);
                      return (
                        <tr key={x.h}>
                          <th scope="row">{MINUTES[["1", "2", "3", "4", "6"].indexOf(String(x.h))] || x.minutes} min</th>
                          <td className="hz-n">{pc(x.dirAcc, 1)}</td>
                          <td className="hz-n">{calls ? `${pc(right / calls, 1)} (${calls.toLocaleString("en-IN")})` : "—"}</td>
                          <td className="hz-n">{num(x.missPct, 3)}%</td>
                          <td className="hz-n">{num(x.naivePct, 3)}%</td>
                          <td className="hz-n">{pc(x.coverage, 0)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {d.days.length > 0 && (
            <>
              <h4>Each evening: the whole day forecast before it was learned</h4>
              <div className="hz-scroll">
                <table className="hz-table">
                  <thead>
                    <tr>
                      <th>Day</th>
                      <th className="hz-n">Examples</th>
                      <th className="hz-n">Direction right (15 min)</th>
                      <th className="hz-n">Miss vs no move</th>
                      <th className="hz-n">Band held</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.days.slice(0, 15).map((x) => (
                      <tr key={x.date}>
                        <th scope="row">{day(x.date)}</th>
                        <td className="hz-n">{x.rows.toLocaleString("en-IN")}</td>
                        <td className="hz-n">{x.h15 ? pc(x.h15.dirAcc, 1) : "—"}</td>
                        <td className="hz-n">{x.h15 ? `${num(x.h15.missPct, 3)}% vs ${num(x.h15.naivePct, 3)}%` : "—"}</td>
                        <td className="hz-n">{x.h15 ? pc(x.h15.coverage, 0) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {d.live && d.live.n > 0 && (
            <p className="hz-why">
              <b>Live record:</b> {d.live.n.toLocaleString("en-IN")} forecasts made while the market was open · direction {pc(d.live.dirAcc, 1)}
              {d.live.strongN ? ` · calls of 70%+ right ${pc(d.live.strongAcc, 1)} (${d.live.strongN})` : ""} · band held {pc(d.live.coverage)}.
            </p>
          )}
          {d.learning.experts && (
            <p className="hz-why" data-tip="Beside the one model for the whole day there is a model for the opening hour, the middle of the day and the last ninety minutes. They are blended in only as far as they beat the single model on sessions neither had seen, and that is counted again every evening.">
              <b>Time-of-day experts:</b>{" "}
              {d.learning.experts.horizons.some((x) => x.weight > 0)
                ? d.learning.experts.horizons
                    .filter((x) => x.weight > 0)
                    .map((x) => `${x.minutes} min — weight ${Math.round(x.weight * 100)}%, error cut by ${x.gainPct}%`)
                    .join(" · ")
                : "not in use — on unseen sessions they did not beat the single model, so it stands alone"}
              . Re-judged every evening on {d.learning.experts.examples.toLocaleString("en-IN")} examples.
            </p>
          )}
          {d.learning.contest && (
            <p className="hz-why" data-tip="Several models are fitted from the same examples and judged on sessions none of them has seen. The one that missed least is used; the others keep learning, and the choice is counted again every evening. It changes only when another model is clearly ahead.">
              <b>Model in use:</b> {d.learning.contest.name}
              {d.learning.contest.candidates.filter((c) => !c.inUse && c.moreErrorPct != null).length > 0 &&
                ` — the others on the same unseen examples: ${d.learning.contest.candidates
                  .filter((c) => !c.inUse && c.moreErrorPct != null)
                  .map((c) => `${c.name} ${c.moreErrorPct >= 0 ? "+" : ""}${c.moreErrorPct}% error`)
                  .join(", ")}`}
              .{d.learning.stockScales ? ` Each stock's own scale: ${d.learning.stockScales.on ? `in use for ${d.learning.stockScales.stocks} stocks` : "not in use (it did not make the forecasts miss less)"}.` : ""}
            </p>
          )}
          {d.learning.trees && (
            <p className="hz-why hz-trees" data-tip="Gradient-boosted decision trees learn what the straight-line model still misses (a threshold, an interaction, the time of day). For each forecast they are used only where they cut the miss on sessions they had not seen, confirmed on a second set that chose nothing — and every evening they are checked again on the new sessions, and switched off where they stop helping.">
              <b>Decision trees:</b>{" "}
              {d.learning.trees.inUse
                ? `in use for ${d.learning.trees.inUse} of ${d.learning.trees.targets.length} forecasts — ${d.learning.trees.targets
                    .filter((t) => t.on)
                    .map((t) => `${TREE_NAME[t.target] || t.target} −${t.cutPct}% error`)
                    .join(", ")}`
                : "grown, but not in use: on unseen sessions they did not cut the miss"}
              {d.learning.trees.targets.some((t) => t.offByGuard)
                ? ` · switched off by the nightly check (they stopped helping on new sessions): ${d.learning.trees.targets
                    .filter((t) => t.offByGuard)
                    .map((t) => TREE_NAME[t.target] || t.target)
                    .join(", ")}`
                : ""}
              .
            </p>
          )}
          <Reliability l={d.learning} owner={owner} busy={busy} replay={replay} />
          {d.learning.lessons && d.learning.lessons.length > 0 && (
            <details className="hz-lessons">
              <summary>What it has learned so far ({d.learning.lessons.length} findings — also written into the AI’s skills file)</summary>
              <ul>
                {d.learning.lessons.map((l) => (
                  <li key={l.slice(0, 48)}>{l}</li>
                ))}
              </ul>
            </details>
          )}
          <p className="hz-rule">
            Direction on 5-minute to 30-minute moves is hard: a hit rate well above half is rare and valuable, and it is shown as measured, never rounded up.
            The forecaster learns from its misses every evening, calibrates its stated chances, and widens or narrows its bands to hold 70% of outcomes.
          </p>
        </>
      )}
    </section>
  );
}
