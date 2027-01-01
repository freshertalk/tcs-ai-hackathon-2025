// The Advisor: the whole watchlist read by the measured-odds engine, side by side.
//
// For every stock: the best reading today (swing or day, long or short), how the days most
// like today turned out, the forward test that decides whether to believe it, and a plan
// priced at the latest price with the quantity for your chosen risk. Two records keep the
// engine honest, both on the Record page: the method pooled across your watchlist, and the forward
// record — every favourable call written down the day it was made and scored afterwards.
//
// First, the best graded calls laid out whole (27 Nov 2026). Then one board in three shapes. A phone gets a card per stock; a laptop gets the table, with a
// stock's full reading opening under its row; a wide monitor keeps the table on the left and
// the selected stock's reading open beside it.
//
// It measures and reports. It never places an order, and a grade is not a promise.

import React, { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { api, peek } from "../../api";
import { Alert } from "../../ui";
import { day, inr, isNum, num, pct, when } from "../analyzer/format";
import { TickContext, useLiveTicks, useTick } from "../analyzer/liveTicks";
import { useTrade } from "../trade/TradeContext";
import { PHONE, SPLIT, useMedia } from "../terminal/useMedia";
import PageAi, { usePageReview } from "../review/PageAi";
import EdgeCard, { Grade, OddsBar } from "./EdgeCard";
import { callLabel, dayStillOpen, headline, planAt, qtyForRisk, rankRows, signedR, tally, ticketFor, verdictOf } from "./advisorMath";
import { useRisk } from "./useRisk";
import useRead from "../../useRead";
import "./advisor.css";
import "./advisor-kite.css"; // the Kite layout (27 Nov 2026): this page only, loaded after advisor.css
import { useTopics } from "../../live";
import { PageBar, PagePart, SectionHead, usePageTab } from "../../ux/PageKit";
import { glide } from "../../motion/flow";

// The Journal's anatomy (23 Nov 2026): a head card (your risk per trade and the filter on its right), the sticky bar
// with the headline figures, then the board and the selected stock (three shapes: phone, laptop, wide monitor).
// 1 Jan 2027: the Advisor is a section of Research, and its two records are on the Record page (AdvisorRecord below).
// 30 Dec 2026: the two records and the method are tabs of their own. They stood under the board, with four charts that drew the
// board's own columns a second time: a page of 3,300 px on a phone for three stocks.
const PARTS = [
  { id: "board", label: "Board", tip: "Today's readings: the best first, then every stock of your watchlist." },
  { id: "how", label: "How to read", tip: "Similar days, the two fixed trades, the forward test, and sizing by risk." },
];
const PART_IDS = PARTS.map((p) => p.id);

const SHOW = [
  { id: "all", label: "All" },
  { id: "fav", label: "Favourable" },
  { id: "proven", label: "A and B only" },
];
const VERDICT_TIP = {
  proven: "Enough trades, a clearly positive average after costs, and a t of 2.5 or more: hard to get by luck.",
  promising: "Positive after costs, but the evidence is not strong enough to rule out luck.",
  unproven: "No edge shown: the result is within what chance alone produces.",
  loses: "Clearly negative after costs. Calls of this kind have cost money.",
  none: "No trades yet.",
};
const tone = (x) => (x > 0 ? "is-up" : x < 0 ? "is-down" : "");
const NARROW = "(max-width: 1279px)";

function Price({ symbol, fallback, prev }) {
  const tick = useTick(symbol);
  const last = tick && isNum(tick.last) ? tick.last : fallback;
  const base = tick && isNum(tick.prevClose) ? tick.prevClose : prev;
  const chg = isNum(last) && isNum(base) && base > 0 ? ((last - base) / base) * 100 : null;
  return (
    <small className="av-px">
      {inr(last)} {chg !== null && <b className={tone(chg)}>{pct(chg)}</b>}
    </small>
  );
}

/** Everything a row or a card shows about one stock, worked out once. */
function useReading(row, risk) {
  const trade = useTrade();
  const tick = useTick(row.symbol);
  const h = headline(row);
  const last = tick && isNum(tick.last) ? tick.last : isNum(row.last) ? row.last : row.close;
  if (!row.available) return { trade, h: null, last, shown: null };
  const tradeable = Boolean(h) && !(h.kind === "swing" && h.side === "short");
  const plan = h ? (h.kind === "swing" ? planAt(h.rules, h.side, last, row.atr) || h.plan : h.plan) : null;
  const still = h && h.kind === "day" && plan ? dayStillOpen(h.side, plan, last) : { ok: true, why: "" };
  const qty = plan ? qtyForRisk(risk, plan.riskPerShare) : 0;
  const off = !trade || !trade.enabled || !trade.connected;
  const usable = Boolean(h && h.grade !== "C" && plan && tradeable && still.ok);
  // with no favourable reading the plain swing-long odds are still shown: "nothing here" is information too
  const shown = h || row.kinds.swing.long;
  const ticket = () => trade.openTicket(ticketFor(row.symbol, h.kind, h.side, plan, risk, `Measured odds · ${callLabel(h.kind, h.side)} · grade ${h.grade}`));
  const ticketTip = off
    ? trade && !trade.connected
      ? "Zerodha is not connected."
      : "Trading is switched OFF. Turn it on under Controls on the home page."
    : !usable
      ? still.ok
        ? "A ticket is offered only for a grade A or B reading."
        : still.why
      : "Open an order ticket with this plan: the quantity for your risk, the stop and the target. You confirm before anything is sent.";
  return { trade, h, last, tradeable, plan, still, qty, off, usable, shown, o: shown.oos, ticket, ticketTip };
}

function TicketButton({ v }) {
  if (!v.trade || !v.h || !v.tradeable) return null;
  return (
    <button type="button" className={`tr-btn tr-btn--${v.h.side === "long" ? "buy" : "sell"}`} disabled={v.off || !v.usable} onClick={v.ticket} data-tip={v.ticketTip}>
      Ticket
    </button>
  );
}

/** The call, as words and a grade. */
function Call({ row, h }) {
  return (
    <>
      {h ? (
        <>
          <b className={h.side === "long" ? "av-long" : "av-short"}>{callLabel(h.kind, h.side)}</b> <Grade g={h.grade} short />
        </>
      ) : (
        <span className="av-mute">No favourable reading</span>
      )}
      {row.warning && (
        <small className="av-warn" data-tip={row.warning}>
          downside warning
        </small>
      )}
    </>
  );
}

/** Entry → stop / target. */
function Levels({ plan }) {
  return (
    <span className="av-levels">
      {num(plan.entryRef)} <i aria-hidden="true">→</i> <b className="is-down">{num(plan.stop)}</b>
      {plan.target !== null && (
        <>
          {" "}
          / <b className="is-up">{num(plan.target)}</b>
        </>
      )}
    </span>
  );
}

/** Both horizons in one glance: for day and swing, the side whose similar days won more often, and its grade. */
function bestSideOf(k) {
  if (!k) return null;
  const pick = ["long", "short"].map((side) => ({ side, x: k[side] })).filter((o) => o.x && o.x.live);
  if (!pick.length) return null;
  pick.sort((a, b) => (GRADE_ORDER[b.x.grade] || 0) - (GRADE_ORDER[a.x.grade] || 0) || b.x.live.winPct - a.x.live.winPct);
  return { side: pick[0].side, win: pick[0].x.live.winPct, n: pick[0].x.live.n, grade: pick[0].x.grade };
}
const GRADE_ORDER = { A: 3, B: 2, C: 1 };
function Horizons({ row }) {
  return (
    <span className="av-hz">
      {["day", "swing"].map((kind) => {
        const b = bestSideOf(row.kinds[kind]);
        return (
          <span key={kind} className="av-hz__line" data-tip={b ? `${kind === "day" ? "Day" : "Swing"} ${b.side}: ${num(b.win, 0)}% of ${b.n} similar days made money${b.grade ? `, grade ${b.grade}` : ", not graded"}.` : undefined}>
            <small>{kind === "day" ? "Day" : "Swing"}</small>
            {b ? (
              <>
                <b className={b.side === "long" ? "av-long" : "av-short"}>
                  {b.side === "long" ? "▲" : "▼"} {num(b.win, 0)}%
                </b>
                {b.grade ? <Grade g={b.grade} short /> : <span className="av-mute">–</span>}
              </>
            ) : (
              <span className="av-mute">—</span>
            )}
          </span>
        );
      })}
    </span>
  );
}

/** What the stock did after its similar days, close to close (no stop, no target): 10 sessions on for a swing, the next day for a day call. */
function afterOf(row, h) {
  const f = row.kinds && row.kinds.swing ? row.kinds.swing.forward : null;
  if (!f) return null;
  const k = h && h.kind === "day" ? "d1" : "d10";
  const x = f[k];
  return x ? { sessions: k === "d1" ? 1 : 10, avg: x.avgPct, up: x.upPct } : null;
}
function After({ row, h }) {
  const a = afterOf(row, h);
  if (!a) return <span className="av-mute">—</span>;
  return (
    <span data-tip={`After the days most like today the stock moved ${pct(a.avg)} on average over the next ${a.sessions === 1 ? "session" : "10 sessions"}, closing higher ${num(a.up, 0)}% of the time. Close to close: no stop, no target, no costs.`}>
      <b className={tone(a.avg)}>{pct(a.avg)}</b>
      <small>
        {num(a.up, 0)}% closed up · {a.sessions === 1 ? "next day" : "10 days"}
      </small>
    </span>
  );
}

/** The rupees: at risk to the stop, and to the target, for the quantity your risk buys. */
function moneyOf(plan, qty) {
  if (!plan || !(qty > 0)) return null;
  const risk = qty * plan.riskPerShare;
  const reward = plan.target !== null && plan.target !== undefined ? qty * Math.abs(plan.target - plan.entryRef) : null;
  return { risk, reward, rr: plan.rr };
}

/** One of the best readings today, laid out whole: the call, its evidence, the plan in rupees, and the two buttons. */
function TopPick({ row, risk, onOpen, onShow }) {
  const v = useReading(row, risk);
  const { h, plan, still, shown, o } = v;
  if (!h || !plan) return null;
  const money = moneyOf(plan, v.qty);
  const a = afterOf(row, h);
  const live = shown.live;
  return (
    <article className={`av-pick2 av-pick2--${h.grade}`} aria-label={`${row.symbol}: ${callLabel(h.kind, h.side)}, grade ${h.grade}`}>
      <header className="av-pick2__head">
        <button type="button" className="av-pick2__sym" onClick={() => onShow(row.symbol)} data-tip="Show every reading for this stock on the board.">
          {row.symbol}
        </button>
        <Price symbol={row.symbol} fallback={v.last} prev={row.close} />
        <span className="av-pick2__call">
          <b className={h.side === "long" ? "av-long" : "av-short"}>{callLabel(h.kind, h.side)}</b> <Grade g={h.grade} />
        </span>
      </header>
      <dl className="av-pick2__figs">
        <div data-tip={HEAD[2][1]}>
          <dt>Similar days won</dt>
          <dd>
            <b>{live ? `${num(live.winPct, 0)}%` : "—"}</b>
            <small>{live ? `of ${live.n} · at least ${num(live.winLoPct, 0)}%` : ""}</small>
          </dd>
        </div>
        <div data-tip={HEAD[3][1]}>
          <dt>Average</dt>
          <dd>
            <b className={live ? tone(live.expR) : ""}>{live ? signedR(live.expR) : "—"}</b>
            <small>{live ? `at least ${signedR(live.expRLo)}` : ""}</small>
          </dd>
        </div>
        <div data-tip={HEAD[4][1]}>
          <dt>Forward test</dt>
          <dd>
            <b className={tone(o.expR)}>{o.trades ? signedR(o.expR) : "—"}</b>
            <small>{o.trades ? `× ${o.trades} · ${num(o.winPct, 0)}% won · t ${isNum(o.t) ? o.t.toFixed(1) : "—"}` : "no calls"}</small>
          </dd>
        </div>
        <div>
          <dt>{a ? (a.sessions === 1 ? "Next day after similar days" : "10 sessions after similar days") : "After similar days"}</dt>
          <dd>
            <b className={a ? tone(a.avg) : ""}>{a ? pct(a.avg) : "—"}</b>
            <small>{a ? `closed higher ${num(a.up, 0)}%` : ""}</small>
          </dd>
        </div>
      </dl>
      <dl className="av-pick2__plan">
        <div>
          <dt>{h.kind === "swing" ? "Entry (price now)" : "Entry (the open)"}</dt>
          <dd>{inr(plan.entryRef)}</dd>
        </div>
        <div>
          <dt>Stop-loss</dt>
          <dd className="is-down">{inr(plan.stop)}</dd>
        </div>
        <div>
          <dt>Target</dt>
          <dd className="is-up">{plan.target !== null ? inr(plan.target) : "out at the close"}</dd>
        </div>
        <div>
          <dt>Reward : risk</dt>
          <dd>{isNum(plan.rr) ? `${plan.rr.toFixed(2)} : 1` : "—"}</dd>
        </div>
        <div data-tip="Shares for your risk per trade: the risk divided by the distance to the stop.">
          <dt>Quantity</dt>
          <dd>{num(v.qty, 0)}</dd>
        </div>
        <div>
          <dt>At risk · to target</dt>
          <dd>
            {money ? inr(money.risk, 0) : "—"}
            {money && isNum(money.reward) ? <small className="is-up"> · {inr(money.reward, 0)}</small> : null}
          </dd>
        </div>
      </dl>
      <footer className="av-pick2__foot">
        <small className={still.ok ? "" : "av-warn"}>{still.ok ? (h.kind === "day" ? "From the open, out at the close. " : "Out after 10 sessions if neither level is touched. ") : `${still.why} `}{row.warning ? "A downside warning stands on this stock." : ""}</small>
        <span>
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => onOpen(row.symbol)} data-tip={`Open ${row.symbol} on the Desk: chart, live call, order book.`}>
            Desk
          </button>
          <TicketButton v={v} />
        </span>
      </footer>
    </article>
  );
}

/** The best readings today, first: up to three grade A or B calls that can be traded at this price. */
function TopPicks({ rows, risk, onOpen, onShow }) {
  const picks = rows.filter((r) => {
    if (!r.available || !r.best || r.best.grade === "C") return false;
    const h = headline(r);
    // a call with no plan draws no card (TopPick), so it does not take one of the three places
    return Boolean(h && !(h.kind === "swing" && h.side === "short") && (h.plan || (h.kind === "swing" && planAt(h.rules, h.side, isNum(r.last) ? r.last : r.close, r.atr))));
  }).slice(0, 3);
  return (
    <section className="av-top" aria-labelledby="av-top-h" data-jump="Best today">
      <header className="av-top__head">
        <h3 id="av-top-h">Best readings today</h3>
        <small>Grade A or B only, best first. A grade is a measured frequency, not a promise.</small>
      </header>
      {picks.length ? (
        <div className="av-top__row">
          {picks.map((r) => (
            <TopPick key={r.symbol} row={r} risk={risk} onOpen={onOpen} onShow={onShow} />
          ))}
        </div>
      ) : (
        <p className="av-mute av-top__none">No grade A or B reading today. That is a result too: no trade is a position.</p>
      )}
    </section>
  );
}

/** One stock as a table row (laptops and wider). */
function BoardRow({ row, risk, open, split, onToggle, onOpen }) {
  const v = useReading(row, risk);
  if (!row.available) {
    return (
      <tr className="av-row av-row--idle">
        <th scope="row">
          <button type="button" className="av-sym" onClick={() => onOpen(row.symbol)} data-tip={`Open ${row.symbol} on the Desk.`}>
            {row.symbol}
          </button>
        </th>
        <td colSpan={9} className={row.pending ? "av-pending" : ""}>
          {row.error ? row.error : row.pending ? "Measuring: finding similar days and testing the method forward…" : row.reason}
        </td>
      </tr>
    );
  }
  const { h, plan, still, tradeable, shown, o } = v;
  return (
    <Fragment>
      <tr className={`av-row av-row--${h ? h.grade : "none"} ${open ? "is-open" : ""}`}>
        <th scope="row">
          <button type="button" className="av-sym" aria-expanded={split ? undefined : open} aria-pressed={split ? open : undefined} onClick={onToggle} data-tip="Show every reading for this stock: swing and day, long and short, the similar days and the forward test.">
            <i aria-hidden="true">{split ? (open ? "●" : "○") : open ? "▾" : "▸"}</i>
            {row.symbol}
          </button>
          <Price symbol={row.symbol} fallback={v.last} prev={row.close} />
        </th>
        <td>
          <Call row={row} h={h} />
          {!row.fresh && <small className="av-mute">being refreshed</small>}
        </td>
        <td>
          {shown.live ? (
            <>
              <b>{num(shown.live.winPct, 0)}%</b> <small>of {shown.live.n}</small>
              <OddsBar live={shown.live} />
            </>
          ) : (
            <span className="av-mute">too few</span>
          )}
        </td>
        <td>
          {shown.live ? (
            <>
              <b className={tone(shown.live.expR)}>{signedR(shown.live.expR)}</b>
              <small>at least {signedR(shown.live.expRLo)}</small>
            </>
          ) : (
            "—"
          )}
        </td>
        <td>
          {o.trades ? (
            <>
              <b className={tone(o.expR)}>{signedR(o.expR)}</b> <small>× {o.trades}</small>
              <small>
                {num(o.winPct, 0)}% won · t {isNum(o.t) ? o.t.toFixed(1) : "—"}
              </small>
            </>
          ) : (
            <span className="av-mute">no calls</span>
          )}
        </td>
        <td>
          <Horizons row={row} />
        </td>
        <td>
          <After row={row} h={h} />
        </td>
        <td>
          {h && plan && tradeable ? (
            <>
              <Levels plan={plan} />
              <small className={still.ok ? "" : "av-warn"}>{still.ok ? (h.kind === "day" ? "from the open · out at the close" : `risk ${inr(plan.riskPerShare)} a share`) : "the entry has gone"}</small>
            </>
          ) : h && !tradeable ? (
            <span className="av-mute">a warning, not a trade</span>
          ) : (
            <span className="av-mute">—</span>
          )}
        </td>
        <td className="is-num">
          {h && plan && tradeable ? (
            <>
              <b>{num(v.qty, 0)}</b>
              {moneyOf(plan, v.qty) && <small data-tip="The rupees at risk to the stop for this quantity.">{inr(moneyOf(plan, v.qty).risk, 0)} risk</small>}
            </>
          ) : (
            "—"
          )}
        </td>
        <td className="av-act">
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => onOpen(row.symbol)} data-tip={`Open ${row.symbol} on the Desk: chart, live call, order book.`}>
            Desk
          </button>
          <TicketButton v={v} />
        </td>
      </tr>
      {open && !split && (
        <tr className="av-detail">
          <td colSpan={10}>
            <EdgeCard symbol={row.symbol} report={row} embedded />
          </td>
        </tr>
      )}
    </Fragment>
  );
}

/** One stock as a card (phones): the same reading, stacked for a narrow screen and a thumb. */
function BoardCard({ row, risk, open, onToggle, onOpen }) {
  const v = useReading(row, risk);
  if (!row.available) {
    return (
      <li className="av-cd av-cd--idle">
        <button type="button" className="av-cd__top" onClick={() => onOpen(row.symbol)}>
          <b>{row.symbol}</b>
        </button>
        <p className={row.pending ? "av-pending" : ""}>{row.error ? row.error : row.pending ? "Measuring…" : row.reason}</p>
      </li>
    );
  }
  const { h, plan, still, tradeable, shown, o } = v;
  // 30 Dec 2026: a stock with nothing to act on is one line (most stocks, most days); a press brings its figures
  const slim = !h && !open;
  return (
    <li className={`av-cd av-cd--${h ? h.grade : "none"} ${open ? "is-open" : ""} ${slim ? "av-cd--slim" : ""}`.trim()}>
      <button type="button" className="av-cd__top" aria-expanded={open} onClick={onToggle}>
        <span>
          <b>{row.symbol}</b>
          <Price symbol={row.symbol} fallback={v.last} prev={row.close} />
        </span>
        <span>
          <Call row={row} h={h} />
        </span>
        <i aria-hidden="true">{open ? "▾" : "▸"}</i>
      </button>
      {!slim && (
        <>
          <dl className="av-cd__nums">
            <div>
              <dt>Similar days won</dt>
              <dd>
                {shown.live ? (
                  <>
                    <b>{num(shown.live.winPct, 0)}%</b> <small>of {shown.live.n}</small>
                    <OddsBar live={shown.live} />
                  </>
                ) : (
                  "too few"
                )}
              </dd>
            </div>
            <div>
              <dt>Average</dt>
              <dd>
                {shown.live ? (
                  <>
                    <b className={tone(shown.live.expR)}>{signedR(shown.live.expR)}</b>
                    <small>≥ {signedR(shown.live.expRLo)}</small>
                  </>
                ) : (
                  "—"
                )}
              </dd>
            </div>
            <div>
              <dt>Day · Swing</dt>
              <dd>
                <Horizons row={row} />
              </dd>
            </div>
            <div>
              <dt>After similar days</dt>
              <dd>
                <After row={row} h={h} />
              </dd>
            </div>
            <div>
              <dt>Forward test</dt>
              <dd>
                {o.trades ? (
                  <>
                    <b className={tone(o.expR)}>{signedR(o.expR)}</b> <small>× {o.trades}</small>
                    <small>
                      {num(o.winPct, 0)}% · t {isNum(o.t) ? o.t.toFixed(1) : "—"}
                    </small>
                  </>
                ) : (
                  "no calls"
                )}
              </dd>
            </div>
          </dl>
          <div className="av-cd__foot">
            {h && plan && tradeable ? (
              <p className={still.ok ? "" : "is-gone"}>
                <Levels plan={plan} />
                <small>{still.ok ? `${num(v.qty, 0)} shares for ${inr(risk, 0)}` : "the entry has gone"}</small>
              </p>
            ) : (
              <p className="av-mute">{h && !tradeable ? "A warning for longs, not a trade." : "Nothing to act on today."}</p>
            )}
            <span>
              <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => onOpen(row.symbol)}>
                Desk
              </button>
              <TicketButton v={v} />
            </span>
          </div>
        </>
      )}
      {open && <EdgeCard symbol={row.symbol} report={row} embedded />}
    </li>
  );
}

const Verdict = ({ v }) => (
  <span className={`av-verdict av-verdict--${v.id}`} data-tip={VERDICT_TIP[v.id]}>
    {v.text}
  </span>
);
const Num = ({ children }) => (
  <th scope="col" className="is-num">
    {children}
  </th>
);

function Pooled({ board }) {
  const rows = Object.values(board.pooled || {});
  return (
    <section className="an-card">
      <SectionHead title="Does the method work on your watchlist?" sub="The forward test of every stock on the board, added together. One stock can look good by luck; a method that holds across many is harder to fake." />
      <table className="an-table av-rec">
        <thead>
          <tr>
            <th scope="col">Call</th>
            <Num>Trades</Num>
            <Num>Won</Num>
            <Num>Each</Num>
            <th scope="col" className="is-num" data-tip="The average result divided by its standard error. About 2.5 or more is hard to get by luck.">
              t
            </th>
            <th scope="col">Verdict</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={`${p.kind}.${p.side}`}>
              <th scope="row">
                {callLabel(p.kind, p.side)} <small>{p.stocks} stocks</small>
              </th>
              <td className="is-num">{num(p.trades, 0)}</td>
              <td className="is-num">{isNum(p.winPct) ? `${num(p.winPct, 0)}%` : "—"}</td>
              <td className={`is-num ${tone(p.expR)}`}>{signedR(p.expR)}</td>
              <td className="is-num">{isNum(p.t) ? p.t.toFixed(1) : "—"}</td>
              <td>
                <Verdict v={verdictOf(p, board.proof)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="vd-note">After assumed costs, one trade at a time per stock. Stocks move together, so the pooled t is somewhat flattering: read a borderline result as unproven.</p>
    </section>
  );
}

function Forward({ log, proof }) {
  const groups = (log && log.summary) || [];
  const order = ["all", "grade A", "grade B", "grade C", "swing long", "day long", "day short", "swing short"];
  const shown = order.map((k) => groups.find((g) => g.key === k)).filter(Boolean);
  const recent = (log && log.signals ? log.signals : []).slice(0, 12);
  return (
    <section className="an-card">
      <SectionHead title="Forward record" sub="Every favourable call is written down on the day it is made, before anyone knows how it ends, and scored later against the real bars by the engine’s own rules. Hindsight cannot improve it." />
      {!shown.length ? (
        <p className="adm-alert adm-alert--info">No calls yet. The record starts with the first favourable reading and fills in as each call’s outcome becomes known — a day for a day call, up to ten sessions for a swing.</p>
      ) : (
        <>
          <table className="an-table av-rec">
            <thead>
              <tr>
                <th scope="col">Calls</th>
                <Num>Made</Num>
                <Num>Open</Num>
                <Num>Won</Num>
                <Num>Each</Num>
                <th scope="col">Verdict</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((g) => (
                <tr key={g.key}>
                  <th scope="row">{g.key === "all" ? "All calls" : g.key.replace(/^grade /, "Grade ").replace(/^(swing|day) /, (m) => m[0].toUpperCase() + m.slice(1))}</th>
                  <td className="is-num">{g.calls}</td>
                  <td className="is-num">{g.open}</td>
                  <td className="is-num">{g.scored ? `${num(g.winPct, 0)}% of ${g.scored}` : "—"}</td>
                  <td className={`is-num ${tone(g.expR)}`}>{g.scored ? signedR(g.expR) : "—"}</td>
                  <td>
                    <Verdict v={verdictOf({ trades: g.scored, expR: g.expR, t: g.t }, proof)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <h4>Latest calls</h4>
          <ul className="av-calls">
            {recent.map((s) => (
              <li key={s.id}>
                <time>{day(s.asOf, { day: "numeric", month: "short" })}</time>
                <b>{s.symbol}</b>
                <span>
                  {callLabel(s.kind, s.side)} <Grade g={s.grade} short />
                </span>
                {isNum(s.r) ? (
                  <b className={tone(s.r)} data-tip={`Closed ${day(s.exitDate)} by ${s.how === "time" ? "the time limit" : `the ${s.how}`}.`}>
                    {signedR(s.r)}
                  </b>
                ) : (
                  <span className="av-mute">open</span>
                )}
              </li>
            ))}
          </ul>
          <p className="vd-note">Since {when(log.since)}. A few dozen scored calls are needed before this says anything.</p>
        </>
      )}
    </section>
  );
}

/** The method in four steps. */
function Method({ board }) {
  const a = board.proof.A;
  const b = board.proof.B;
  return (
    <section className="an-card av-method">
      <SectionHead title="How to read this" sub="Similar days, two fixed trades, the forward test, and sizing by risk." />
      <ol>
        <li>
          <b>Similar days.</b> Each past day of a stock is described by twelve numbers known at its close — trend, momentum, place in its 20-day and 52-week range, volume, volatility, and the Nifty. The 50 days most like today (kept apart in time) show what happened next.
        </li>
        <li>
          <b>Two fixed trades.</b> Swing: in at the next open, stop 1.5 ATR away, target 2.25 ATR, out after 10 sessions. Day: in at the open, stop 0.6 ATR away, out at the close. Results are in R — multiples of the amount risked — after costs.
        </li>
        <li>
          <b>The forward test decides.</b> Every past day is read from earlier data only and each favourable call traded on paper. <Grade g="A" short /> needs {a.trades}+ trades with t ≥ {a.t}; <Grade g="B" short /> needs {b.trades}+ with t ≥ {b.t}; <Grade g="C" short /> means today looks good but the test does not back it. On pure noise the engine finds nothing — a test checks that it does.
        </li>
        <li>
          <b>Size by risk.</b> Quantity is your risk per trade divided by the distance to the stop, so a loss costs about what you chose. The risk guard’s daily limits still apply.
        </li>
      </ol>
      <p className="vd-note">Frequencies from past prices, not forecasts. A proven record can stop working; no reading here is a probability of profit, and none of it is investment advice.</p>
    </section>
  );
}

const TALLY_TIP = {
  A: "Favourable today, and the method held up on that stock when tested forward.",
  B: "Favourable today; the forward test is positive but not conclusive.",
  C: "Favourable-looking today, but the forward test does not back it. Treat as noise.",
  none: "No favourable reading today. Most days, for most stocks, this is the honest answer.",
  warn: "Stocks whose similar days fell more often than not, with a forward test that backs it: a reason to avoid new longs there.",
};
const HEAD = [
  ["Stock", ""],
  ["Call", "The best reading for this stock today. Swing: held up to ten sessions. Day: this session only."],
  ["Similar days won", "Of the past days most like today, the share where the fixed-rule trade made money after costs. The tick on the bar is a cautious lower reading; the line is 50%."],
  ["Average", "The average result of the trade on those days, in R (multiples of the risk), after costs."],
  ["Forward test", "How favourable calls of this kind did on this stock when each was made from earlier data only: the average per trade, the number of trades, the win share and the t statistic."],
  ["Day · Swing", "Both horizons at a glance: for a day trade and a swing, the side whose similar days won more often, and its grade (– = not graded)."],
  ["After similar days", "Where the stock went, close to close, after the days most like today: over 10 sessions for a swing call, the next session for a day call, and how often it closed higher. No stop, no target, no costs."],
  ["Plan", "Entry reference → stop / target, by the engine’s rules. A swing plan follows the latest price; a day plan is measured from today’s open."],
];
const EMPTY = "Nothing on the board meets that filter today. That is a result too: no trade is a position.";

export default function Advisor({ onOpen }) {
  const [board, setBoard] = useState(() => peek("/api/admin/market/edge", 10 * 60 * 1000));
  const [log, setLog] = useState(() => peek("/api/admin/market/signals", 10 * 60 * 1000)); // for the bar's one figure
  const [mode, setMode] = useState("");
  const [error, setError] = useState("");
  const [risk, setRisk] = useRisk();
  const [openRow, setOpenRow] = useState("");
  const [show, setShow] = useState("all");
  const [part, setPart] = usePageTab("advisor", PART_IDS);
  const phone = useMedia(PHONE);
  // narrower than the board's ten columns (tablets, small laptops): the stock cards, two to a row, rather than a table that
  // scrolls sideways (27 Nov 2026)
  const narrow = useMedia(NARROW);
  const split = useMedia(SPLIT);

  const load = useCallback(
    () =>
      api("/api/admin/market/edge")
        .then((d) => {
          setBoard(d);
          setError("");
          return d;
        })
        .catch((e) => {
          setError(e.message);
          return null;
        }),
    []
  );

  // while readings are being built the board is re-read every few seconds; after that, once a minute
  useEffect(() => {
    let alive = true;
    let timer = null;
    const loop = async () => {
      const d = await load();
      if (!alive) return;
      if (d && d.building === 0) api("/api/admin/market/signals").then((x) => alive && setLog(x)).catch(() => {});
      timer = setTimeout(loop, d && d.building > 0 ? 3000 : 60000);
    };
    loop();
    api("/api/admin/market/status")
      .then((s) => alive && setMode(s.mode))
      .catch(() => {});
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [load]);

  // live: a Zerodha login (or logout), a fresh research run or new signals change the board at once, not on the next minute
  useTopics(["market", "research"], () => {
    load();
    api("/api/admin/market/status")
      .then((s) => setMode(s.mode))
      .catch(() => {});
  });

  const symbols = useMemo(() => (board ? board.rows.map((r) => r.symbol) : []), [board]);
  const live = useLiveTicks(symbols, mode === "kite");
  const rows = useMemo(() => rankRows(board ? board.rows : []), [board]);
  const t = useMemo(() => tally(rows), [rows]);
  const visible = rows.filter((r) => (show === "all" ? true : show === "fav" ? r.available && r.best : r.available && r.best && r.best.grade !== "C"));
  const asOf = rows.find((r) => r.available);
  // beside the table (wide screens) one stock's reading is always open: the one picked, or the first
  const picked = split ? visible.find((r) => r.symbol === openRow && r.available) || visible.find((r) => r.available) || null : null;
  const isOpen = (r) => (split ? Boolean(picked) && picked.symbol === r.symbol : openRow === r.symbol);
  const toggle = (r) => setOpenRow((x) => (split ? r.symbol : x === r.symbol ? "" : r.symbol));
  // a pick's name opens that stock's full reading on the board (beside it on a wide screen, under its row otherwise)
  const showRow = (symbol) => {
    setShow("all");
    setPart("board");
    setOpenRow(symbol);
    setTimeout(() => {
      const el = document.querySelector(split ? ".av-pick" : `.av-row.is-open, .av-cd.is-open`);
      if (el && el.scrollIntoView) el.scrollIntoView({ block: "start", behavior: glide() });
    }, 60);
  };
  // the bar's figures, from what the page already holds: the board's tally, your risk, the forward record's total
  const fwdAll = ((log && log.summary) || []).find((g) => g.key === "all") || null;
  const [review, reloadReview] = usePageReview("advisor", { symbols });

  return (
    <TickContext.Provider value={live.store}>
      <div className="av-page">
      <PageBar
        flat
        label={(SHOW.find((s) => s.id === show) || SHOW[0]).label}
        labelTitle="Showing"
        kpis={[
          { label: "Stocks", value: board ? num(rows.length, 0) : null, tip: "Stocks on your watchlist, each read by the measured-odds engine." },
          { label: "Grade A or B", value: board ? num(t.A + t.B, 0) : null, tone: board && t.A + t.B > 0 ? "up" : "", tip: "Favourable today, with a forward test that is proven (A) or positive but not conclusive (B) on that stock." },
          { label: "Forward record", value: fwdAll && fwdAll.scored ? `${num(fwdAll.winPct, 0)}% won of ${fwdAll.scored}` : log ? "no scored calls yet" : null, tone: fwdAll && fwdAll.scored ? (fwdAll.expR > 0 ? "up" : fwdAll.expR < 0 ? "down" : "") : "", tip: "Every favourable call, written down the day it was made and scored afterwards: the share that won, of those scored so far." },
        ]}
        tabs={PARTS}
        tab={part}
        onTab={setPart}
        updatedAt={board ? board.at : null}
        onRefresh={() => load()}
        ariaLabel="The Advisor at a glance"
        tabsLabel="Advisor sections"
        tools={
          <div className="av-tools">
            <label className="av-risk" data-tip="The money you accept losing if a trade hits its stop. The quantity on every row is this amount divided by the distance to the stop. Remembered in this browser.">
              <span>Risk per trade</span>
              <span className="av-risk__in">
                ₹
                <input type="number" inputMode="numeric" min="0" step="100" value={risk || ""} onChange={(e) => setRisk(e.target.value)} aria-label="Risk per trade in rupees" />
              </span>
            </label>
            <div className="av-seg" role="radiogroup" aria-label="Show">
              {SHOW.map((s) => (
                <button key={s.id} type="button" role="radio" aria-checked={show === s.id} onClick={() => setShow(s.id)}>
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        }
      />
      <PagePart id="board" tab={part}>
      <p className="av-mute av-lead">{`Your watchlist, read by measured odds: what followed the days most like today, and whether such calls held up when tested forward.${asOf ? ` Readings from completed bars to ${day(asOf.asOf)}.` : ""}`}</p>
      <div className={`av ${split ? "av--split" : ""}`}>
        <div className="av-main">
          <Alert>{error}</Alert>

          {/* first sight (27 Nov 2026): the best graded calls, laid out whole, before the board */}
          {board && rows.length > 0 && <TopPicks rows={rows} risk={risk} onOpen={onOpen} onShow={showRow} />}

          {board && (
            <p className="av-tally" role="status">
              <span className="av-tally__n is-a" data-tip={TALLY_TIP.A}>
                <b>{t.A}</b> proven
              </span>
              <span className="av-tally__n is-b" data-tip={TALLY_TIP.B}>
                <b>{t.B}</b> promising
              </span>
              <span className="av-tally__n is-c" data-tip={TALLY_TIP.C}>
                <b>{t.C}</b> unproven
              </span>
              <span className="av-tally__n" data-tip={TALLY_TIP.none}>
                <b>{t.none}</b> no edge
              </span>
              {t.warnings > 0 && (
                <span className="av-tally__n is-w" data-tip={TALLY_TIP.warn}>
                  <b>{t.warnings}</b> downside {t.warnings === 1 ? "warning" : "warnings"}
                </span>
              )}
              {board.building > 0 && <span className="av-tally__busy">measuring {board.building} more…</span>}
            </p>
          )}

          {!board ? (
            <section className="an-card av-board" data-jump="Board">
              <p className="av-pending av-pending--block">Reading the board…</p>
            </section>
          ) : !rows.length ? (
            <p className="adm-alert adm-alert--info">Your watchlist is empty. Add stocks on the Desk and they are measured here.</p>
          ) : phone || narrow ? (
            <ul className={`av-cards ${phone ? "" : "av-cards--two"}`.trim()} data-jump="Board">
              {visible.map((r) => (
                <BoardCard key={r.symbol} row={r} risk={risk} open={isOpen(r)} onToggle={() => toggle(r)} onOpen={onOpen} />
              ))}
              {!visible.length && <li className="av-cd av-mute av-empty">{EMPTY}</li>}
            </ul>
          ) : (
            <section className="an-card av-board" data-jump="Board">
              <div className="av-scroll">
                <table className="av-table">
                  <thead>
                    <tr>
                      {HEAD.map(([label, tip]) => (
                        <th key={label} scope="col" data-tip={tip || undefined}>
                          {label}
                        </th>
                      ))}
                      <th scope="col" className="is-num" data-tip="Shares for your risk per trade.">
                        Qty
                      </th>
                      <th scope="col">
                        <span className="adm-sr">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((r) => (
                      <BoardRow key={r.symbol} row={r} risk={risk} open={isOpen(r)} split={split} onToggle={() => toggle(r)} onOpen={onOpen} />
                    ))}
                    {!visible.length && (
                      <tr>
                        <td colSpan={10} className="av-mute av-empty">
                          {EMPTY}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* 28 Nov 2026: the AI's review of the board (NVIDIA's free models by themselves; a paid model on a press) */}
          {board && rows.length > 0 && <PageAi page="advisor" title="AI review of the board" data={review} onDone={reloadReview} onOpen={showRow} />}
        </div>

        {split && (
          <aside className="av-side" aria-label="The selected stock’s reading">
            <section className="an-card av-pick" data-jump="Selected stock">
              {picked ? (
                <>
                  <header className="av-pick__head">
                    <h3>{picked.symbol}</h3>
                    <Price symbol={picked.symbol} fallback={isNum(picked.last) ? picked.last : picked.close} prev={picked.close} />
                    <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => onOpen(picked.symbol)}>
                      Open on the Desk
                    </button>
                  </header>
                  <EdgeCard symbol={picked.symbol} report={picked} embedded />
                </>
              ) : (
                <p className="av-mute">Pick a stock on the board to see every reading for it here.</p>
              )}
            </section>
          </aside>
        )}

      </div>
      </PagePart>
      <PagePart id="how" tab={part}>
        <div className="av">{board && <Method board={board} />}</div>
      </PagePart>
      </div>
    </TickContext.Provider>
  );
}

/** The method's record and the forward record of its calls, on the Record page. */
export function AdvisorRecord() {
  const { data: board, error } = useRead("/api/admin/market/edge", { topics: ["research"] });
  const { data: log } = useRead("/api/admin/market/signals", { topics: ["research"] });
  if (!board) return error ? <Alert>{error}</Alert> : <p className="av-pending av-pending--block">Reading the record…</p>;
  return (
    <div className="av-page">
      <div className="av av-recs">
        <Pooled board={board} />
        <Forward log={log} proof={board.proof} />
      </div>
    </div>
  );
}
