// Now — the command screen: everything the desk is watching, live, in two tabs.
//   LIVE
//     the market strip   the tide, the sectors, the indices and the rest of the day (MarketStrip.jsx, the Watchlist's own)
//     your positions     each with its P&L at the streamed price and the evidence for its next 15 minutes
//     the day board      the session and its clock, the radar, your checklist before a trade (DayBoard.jsx)
//     the board          every followed stock: its price as it ticks, the forecast price and its band for 15 and 5 minutes with the
//                        evidence's lean under it, how many readings lean each way, any early call — strongest proven leans first
//   AUTOMATIC SYSTEMS    what each of them is doing right now, and the autopilot's playbooks, triggers and proposals
// Prices come down the tick stream; everything else is re-read the moment the server says it changed (the live channel)
// and every 20 seconds as a safety net. Nothing here places an order. Read 58% as 58%.

import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { api, peek } from "../../api";
import { everyVisible } from "../../visible";
import { useLive } from "../../live";
import useRead from "../../useRead";
import { adminPath } from "../../paths";
import { TickContext, useLiveTicks } from "../analyzer/liveTicks";
import DayBoard from "../analyzer/DayBoard";
import MarketStrip from "../analyzer/MarketStrip";
import { CastCell, recordWords, useFollowedCasts } from "../analyzer/NextMoves";
import { TrustLine } from "../../home/TrustBoard";
import AutopilotPanel from "../autopilot/AutopilotPanel";
import { useLiveBook } from "../trade/liveBook";
import { PositionEvidence, usePositionEvidence } from "../analyzer/EvidenceCard";
import { isNum } from "../analyzer/format";
import { PageBar, PageHead, usePageTab } from "../../ux/PageKit";
import "../analyzer/evidence.css";
import "./now.css";
import { canvasOk } from "../../motion/engine";

// the sectors as towers (28 Dec 2026): a small download of its own, over the figures the page already holds
const Skyline = lazy(() => import("../../motion/scenes").then((s) => ({ default: s.Skyline })));

const PARTS = [
  { id: "live", label: "Live", tip: "The market, your positions, the day, and every followed stock with its next 5 and 15 minutes." },
  { id: "systems", label: "Automatic systems", tip: "What every automatic system is doing, and the autopilot: playbooks, the event calendar and order proposals (never orders)." },
];
const IDS = PARTS.map((p) => p.id);
// the index streams the strip and the radar read
const INDICES = ["NIFTY 50", "SENSEX", "NIFTY BANK", "INDIA VIX"];
const INTRO = "Everything the desk is watching, on one page. Prices tick; the forecasts, the calls and the systems refresh the moment they change.";

const URL = "/api/admin/market/now";
const TOPICS = ["evidence", "horizon", "ahead", "market", "automation", "trading", "health"];
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }) : "");
const pc = (x) => (isNum(x) ? `${Math.round(x * 100)}%` : "—");
const sgn = (x, d = 2) => (isNum(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(d)}%` : "—");
const px = (x) => (isNum(x) ? x.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—");
const money = (x) => (isNum(x) ? `${Math.round(x) < 0 ? "−" : Math.round(x) > 0 ? "+" : ""}₹${Math.abs(Math.round(x)).toLocaleString("en-IN")}` : "—");
const LEAN = { up: "UP", down: "DOWN", none: "—" };
const STATE = { on: "On", learning: "Learning", "standing-by": "Standing by", "needs-zerodha": "Needs Zerodha", "needs-you": "Needs you", "click-only": "Click only", off: "Off", unknown: "Unknown", attention: "Needs you" };
const LIVE_WORD = { connecting: "Connecting…", reconnecting: "Reconnecting…", offline: "Offline — showing the last reading", idle: "Starting…" };

/** A price that shows it has just moved: a short flash, green up, red down (off when you have turned motion off). */
function LivePrice({ value }) {
  const prev = useRef(value);
  const dir = isNum(value) && isNum(prev.current) && value !== prev.current ? (value > prev.current ? "up" : "down") : "";
  useEffect(() => {
    prev.current = value;
  }, [value]);
  return (
    <span key={dir ? value : "same"} className={`nw-px ${dir ? `is-${dir}` : ""}`}>
      {px(value)}
    </span>
  );
}

/** One horizon's call as a chip: the side, the chance, and whether a lean of that firmness is proven. */
function Lean({ c }) {
  if (!c) return <span className="nw-lean nw-lean--none">—</span>;
  if (c.lean === "none")
    return (
      <span className="nw-lean nw-lean--none" data-tip={`No clear lean: a rise ${pc(c.pUp)} (usual ${pc(c.usualUp)}), a fall ${pc(c.pDown)} (usual ${pc(c.usualDown)}).`}>
        no lean
      </span>
    );
  return (
    <span className={`nw-lean nw-lean--${c.lean} ${c.proven ? "is-proven" : ""}`} data-tip={`The evidence ${c.tier === "strong" ? "points" : c.tier === "clear" ? "leans" : "leans slightly"} ${LEAN[c.lean]} by ${clock(c.at)}: ${pc(c.p)} against a usual ${pc(c.lean === "up" ? c.usualUp : c.usualDown)}. ${c.proven ? "A lean this firm is proven on unseen sessions." : "A lean this firm is not yet proven: read it with care."}`}>
      <b>
        {c.lean === "up" ? "▲" : "▽"} {LEAN[c.lean]} {pc(c.p)}
      </b>
      <small>{c.proven ? "proven" : c.tier}</small>
    </span>
  );
}

/** How many readings lean each way, as two bars from the middle. */
function Split({ up, down }) {
  const total = Math.max(1, up + down);
  return (
    <span className="nw-split" data-tip={`${up} readings lean up, ${down} lean down (techniques and live readings together).`}>
      <span className="nw-split__n is-up">{up}</span>
      <span className="nw-split__bar" aria-hidden="true">
        <i className="is-up" style={{ width: `${Math.round((up / total) * 100)}%` }} />
        <i className="is-down" style={{ width: `${Math.round((down / total) * 100)}%` }} />
      </span>
      <span className="nw-split__n is-down">{down}</span>
    </span>
  );
}

const EARLY = { warn: "turn?", up: "carry on ▲", down: "carry on ▽", alert: "momentum building", quiet: "going quiet" };

const Systems = ({ list }) => (
  <ul className="nw-sys">
    {list.map((x) => (
      <li key={x.id} className={`is-${x.state}`} data-tip={x.detail}>
        <i aria-hidden="true" />
        <b>{x.name}</b>
        <span className="nw-sys__state">{STATE[x.state] || x.state}</span>
        <small>{x.detail}</small>
      </li>
    ))}
  </ul>
);

/** How strongly a row asks to be looked at: a proven lean first, then any lean, then a warning; no reading last. */
const weight = (r) => {
  if (!r.available) return -1;
  const c = r.calls && r.calls[15];
  const edge = c && c.lean !== "none" ? Math.abs(c.p - (c.lean === "up" ? c.usualUp : c.usualDown)) : 0;
  return (c && c.lean !== "none" ? (c.proven ? 2 : 1) : 0) + edge + (r.early && r.early.tone === "warn" ? 0.05 : 0);
};

/**
 * A board that is still being read (partial) says so on the rows it has not reached. Where the page already shows a reading of
 * that stock, the reading stays until the new one comes: at each new 5-minute bar the rows would otherwise go blank and fill again.
 */
export function keepRows(old, d) {
  if (!d || !d.partial || !old || !Array.isArray(old.rows)) return d;
  const had = new Map(old.rows.filter((r) => r.available).map((r) => [r.symbol, r]));
  return { ...d, rows: d.rows.map((r) => (r.pending && had.get(r.symbol)) || r) };
}

export default function NowView({ onOpen }) {
  const [s, setS] = useState(() => {
    const seen = peek(URL, 60000);
    return seen ? { loading: false, d: seen, error: "" } : { loading: true, d: null, error: "" };
  });
  const [show, setShow] = useState("all");
  useEffect(() => {
    let alive = true;
    const read = () =>
      api(URL)
        .then((d) => alive && setS((p) => ({ loading: false, d: keepRows(p.d, d), error: "" })))
        .catch((e) => alive && setS((p) => ({ loading: false, d: p.d, error: e.message })));
    read();
    const stop = everyVisible(read, 20000, { topics: TOPICS });
    return () => {
      alive = false;
      if (stop) stop();
    };
  }, []);
  const conn = useLive();
  const d = s.d;
  const key = d ? d.rows.map((r) => r.symbol).join(",") : "";
  const symbols = useMemo(() => (key ? key.split(",") : []), [key]);
  const ticks = useLiveTicks(useMemo(() => [...new Set([...symbols, ...INDICES])], [symbols]), symbols.length > 0);
  const [part, setPart] = usePageTab("now", IDS);
  const { data: status } = useRead("/api/admin/market/status", { every: 5 * 60000, topics: ["market"], seen: 60000 });
  const kite = Boolean(status && status.mode === "kite");
  const casts = useFollowedCasts(kite);
  // the radar weighs the day so far, which only the quotes carry (the open, the high and the low)
  const { data: q } = useRead(kite && part === "live" ? "/api/admin/market/quotes" : "", { every: status && status.marketHours ? 15000 : 60000, topics: ["market"], hold: true });
  const quotes = useMemo(() => {
    const out = { ...((q && q.quotes) || {}) };
    for (const [x, t] of Object.entries(ticks.slow)) out[x] = { ...(out[x] || {}), ...t };
    return out;
  }, [q, ticks.slow]);
  const book = useLiveBook();
  const held = useMemo(() => (book && book.available && Array.isArray(book.positions) ? book.positions.filter((p) => p.quantity !== 0 && p.exchange === "NSE") : []), [book]);
  const heldEv = usePositionEvidence(held.map((p) => ({ symbol: p.symbol, side: p.quantity > 0 ? "long" : "short" })));

  if (!d)
    return (
      <section className="nw" aria-label="Now">
        <PageHead title="Now" text={INTRO} />
        {s.error ? <p className="adm-alert adm-alert--info">{s.error}</p> : <p className="nw-dim">Reading the market, the followed stocks and the systems…</p>}
      </section>
    );

  // a stock opened in the last three hours has its forecasts before it is on the board: it is listed too
  const listed = new Set(d.rows.map((r) => r.symbol));
  const opened = [...casts.by.values()].filter((r) => !listed.has(r.symbol)).map((r) => ({ symbol: r.symbol, available: false, last: r.price, changePct: null, reason: r.available ? "Opened in the last three hours: not on your watchlist" : r.reason }));
  const rows = [...d.rows, ...opened].sort((a, b) => weight(b) - weight(a));
  const c15 = (r) => (r.available && r.calls ? r.calls[15] : null);
  const count = {
    all: rows.length,
    up: rows.filter((r) => c15(r) && c15(r).lean === "up").length,
    down: rows.filter((r) => c15(r) && c15(r).lean === "down").length,
    warn: rows.filter((r) => r.early && (r.early.tone === "warn" || r.early.tone === "alert")).length,
  };
  const shown = rows.filter((r) => (show === "all" ? true : show === "warn" ? r.early && (r.early.tone === "warn" || r.early.tone === "alert") : c15(r) && c15(r).lean === show));
  const m = d.market || {};
  const t15 = d.liveCalls && d.liveCalls[3];
  const f15 = d.checks && d.checks.forecaster && d.checks.forecaster[3];
  const lastOf = (r) => (ticks.slow[r.symbol] && isNum(ticks.slow[r.symbol].last) ? ticks.slow[r.symbol].last : r.last);
  const dayPct = (r) => {
    const t = ticks.slow[r.symbol];
    return t && isNum(t.last) && isNum(t.prevClose) && t.prevClose > 0 ? ((t.last - t.prevClose) / t.prevClose) * 100 : r.changePct;
  };
  const systems = d.systems || [];
  const working = systems.filter((x) => x.state === "on").length;
  const flagged = systems.filter((x) => ["needs-zerodha", "needs-you", "attention", "unknown"].includes(x.state));
  // the bar's figures, from what the page already holds: the market, the board's count, your positions, the checks
  const heldPnl = held.reduce((sum, p) => sum + (isNum(p.pnl) ? p.pnl : 0), 0);

  return (
    <TickContext.Provider value={ticks.store}>
    <section className="nw" aria-label="Now: everything the desk is watching">
      <PageHead
        title="Now"
        text={INTRO}
        actions={
          // live is the usual state, and the strip under this head says so with NSE's time: only a broken connection is said here
          conn.status === "live" ? null : (
            <span className={`nw-conn is-${conn.status}`} role="status">
              <i aria-hidden="true" /> {LIVE_WORD[conn.status] || conn.status}
              {d.at ? <small> · read {clock(d.at)}</small> : null}
            </span>
          )
        }
      />
      <PageBar
        kpis={[
          { label: "Next 15 min", value: `▲ ${count.up} · ▽ ${count.down}`, tip: "Of the stocks on the board, how many the evidence leans up and down over the next 15 minutes." },
          { label: "Open positions", value: held.length ? `${held.length} · ${money(heldPnl)}` : book && book.available ? "none" : "not read", tone: held.length ? (heldPnl > 0 ? "up" : heldPnl < 0 ? "down" : "") : "", tip: "Your open NSE cash positions and their P&L at the streamed price." },
          { label: "Calls right, 15 min", value: t15 && t15.n ? `${pc(t15.ok / t15.n)} of ${t15.n.toLocaleString("en-IN")}` : "none checked yet", more: true, tip: `Every call is kept and checked 15 minutes later: it is right when the price ended on the side it named.${f15 && f15.n ? ` The forecaster: ${pc(f15.ok / f15.n)} of ${f15.n.toLocaleString("en-IN")}.` : ""} The records are on the Record page.` },
          { label: "AI reads today", value: d.ai ? (d.ai.mode === "off" ? "switched off" : `${d.ai.usedToday} of ${d.ai.perDay}`) : null, more: true, tip: `The AI is asked about a stock you open only when its readings are undecided, within the daily limit (AI page).${d.ai && d.ai.record && d.ai.record.n ? ` Right ${pc(d.ai.record.right)} of ${d.ai.record.n} checked.` : ""}` },
        ]}
        tabs={PARTS.map((p) => (p.id === "systems" && flagged.length ? { ...p, count: `${flagged.length} need${flagged.length === 1 ? "s" : ""} you` } : p))}
        tab={part}
        onTab={setPart}
        updatedAt={d.at || null}
        ariaLabel="Now at a glance"
        tabsLabel="Parts of Now"
      />
      {s.error && <p className="adm-alert adm-alert--info">{s.error}</p>}
      {part === "systems" ? (
        <>
          <div className="nw-card" aria-label="The automatic systems">
            <h3>
              The automatic systems <small>{working} of {systems.length} running{flagged.length ? "" : ", none needs you"}</small>
            </h3>
            <Systems list={[...flagged, ...systems.filter((x) => !flagged.includes(x))]} />
          </div>
          <AutopilotPanel />
        </>
      ) : (
        <>
      {m.available ? kite && <MarketStrip status={status} /> : <p className="adm-alert adm-alert--info">{`The market is not read: ${m.reason || "connect Zerodha to read NIFTY, the sectors, India VIX and GIFT NIFTY."}`}</p>}

      {held.length > 0 && (
        <div className="nw-card" aria-label="Your open positions">
          <h3>
            Your positions <small>{held.length} open · {book && book.live && book.streaming ? "P&L at the streamed price" : book && book.quietSince ? `P&L not live: last moved at ${clock(book.quietSince)}` : book && book.baseAt ? `P&L as Zerodha reported at ${clock(book.baseAt)}` : "P&L"}</small>
          </h3>
          <ul className="nw-pos">
            {held.map((p) => {
              const side = p.quantity > 0 ? "long" : "short";
              return (
                <li key={`${p.symbol}:${p.product}`}>
                  <button type="button" className="nw-sym" onClick={() => onOpen && onOpen(p.symbol)} data-tip="Open this stock on the Desk">
                    {p.symbol}
                  </button>
                  <span className={`nw-side is-${side}`}>
                    {side === "long" ? "▲ LONG" : "▼ SHORT"} {Math.abs(p.quantity)}
                  </span>
                  <span className="nw-dim">
                    avg {px(p.average)} · now <LivePrice value={p.last} />
                  </span>
                  <b className={p.pnl > 0 ? "is-up" : p.pnl < 0 ? "is-down" : undefined}>{money(p.pnl)}</b>
                  <PositionEvidence reading={heldEv[`${p.symbol}|${side}`]} />
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {status && status.mode !== "none" && <DayBoard status={status} quotes={quotes} symbols={status.watchlist || []} onPick={(x) => onOpen && onOpen(x)} />}

      <div className="nw-card" aria-label="The board">
        <div className="nw-bar">
          <h3>
            The board <small>strongest proven leans first{casts.asOf ? ` · forecasts made on every 5-minute bar, read ${clock(casts.asOf)}` : ""}</small>
          </h3>
          <div className="nw-filter" role="group" aria-label="Show">
            {[
              ["all", `All ${count.all}`],
              ["up", `Leaning up ${count.up}`],
              ["down", `Leaning down ${count.down}`],
              ["warn", `Early calls ${count.warn}`],
            ].map(([id, label]) => (
              <button key={id} type="button" className={`nw-chip ${show === id ? "is-on" : ""}`} aria-pressed={show === id} onClick={() => setShow(id)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        {!d.trained && <p className="nw-note">The evidence desk has not learned yet: it trains by itself once the 15-minute forecaster is ready, and the calls appear then. {conn.status === "live" ? `The systems on this page are live now${m.available ? ", and so are the prices" : ""}.` : "This page is showing its last reading."}</p>}
        {rows.length === 0 ? (
          <p className="nw-dim">No stock is followed yet. Add stocks to the watchlist on the Desk: each one appears here with its calls.</p>
        ) : shown.length === 0 ? (
          <p className="nw-dim">Nothing on the board matches that filter right now.</p>
        ) : (
          <div className="nw-scroll">
            <table className="nw-table">
              <thead>
                <tr>
                  <th scope="col">Stock</th>
                  <th scope="col" className="is-num">Price</th>
                  <th scope="col">Next 15 min</th>
                  <th scope="col">Next 5 min</th>
                  <th scope="col">Readings</th>
                  <th scope="col">Early call</th>
                  <th scope="col" className="is-num">vs VWAP</th>
                  <th scope="col" className="is-num">Volume</th>
                  <th scope="col">
                    <span className="adm-sr">Open</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const day = dayPct(r);
                  const cast = casts.by.get(r.symbol);
                  return (
                    <tr key={r.symbol} className={r.available ? "" : "is-off"}>
                      <th scope="row">
                        <button type="button" className="nw-sym" onClick={() => onOpen && onOpen(r.symbol)} data-tip="Open this stock on the Desk: the day in figures, the whole evidence board and the order book">
                          {r.symbol}
                        </button>
                        {r.available && r.top && r.top.length > 0 && <small className="nw-top">{r.top.map((x) => `${x.state > 0 ? "▲" : "▽"} ${x.name}`).join(" · ")}</small>}
                        {!r.available && d.trained && <small className="nw-top">{r.reason}</small>}
                      </th>
                      <td className="is-num">
                        <LivePrice value={lastOf(r)} />
                        <small className={isNum(day) ? (day >= 0 ? "is-up" : "is-down") : ""}>{sgn(day)}</small>
                      </td>
                      <td data-label="15 min">
                        <CastCell h={cast && cast.h15} />
                        {r.available ? <Lean c={r.calls[15]} /> : cast && cast.h15 ? null : "—"}
                      </td>
                      <td data-label="5 min">
                        <CastCell h={cast && cast.h5} />
                        {r.available ? <Lean c={r.calls[5]} /> : cast && cast.h5 ? null : "—"}
                      </td>
                      <td>{r.available ? <Split up={r.up} down={r.down} /> : "—"}</td>
                      <td data-label="Early call" className={r.available && r.early && EARLY[r.early.tone] ? "" : "is-none"}>
                        {r.available && r.early && EARLY[r.early.tone] ? (
                          <span className={`nw-early nw-early--${r.early.tone}`} data-tip={r.early.read}>
                            {EARLY[r.early.tone]}
                          </span>
                        ) : (
                          <span className="nw-dim">{r.available ? "none" : "—"}</span>
                        )}
                      </td>
                      <td data-label="VWAP" className={`is-num ${isNum(r.vsVwapPct) ? (r.vsVwapPct >= 0 ? "is-up" : "is-down") : ""}`}>{r.available ? sgn(r.vsVwapPct) : "—"}</td>
                      <td className="is-num">{r.available && isNum(r.volumeX) ? `${r.volumeX}×` : "—"}</td>
                      <td>
                        <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => onOpen && onOpen(r.symbol)}>
                          Desk
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {casts.record && (
          <p className="nw-dim">
            The forecast prices so far. 5 min: {recordWords(casts.record["5"])}. 15 min: {recordWords(casts.record["15"])}. <a href={`${adminPath("/stock-report")}?view=record&part=forecasts`}>All the records</a>
          </p>
        )}
      </div>

      {/* the sectors as towers: the strip above has them as figures */}
      {m.available && m.sectors && m.sectors.length > 0 && canvasOk() && (
        <Suspense fallback={null}>
          <Skyline items={m.sectors.map((x) => ({ symbol: x.name, changePct: x.changePct }))} title="Sectors today" what="The sectors in 3D" wide />
        </Suspense>
      )}
        </>
      )}
      <TrustLine href={`${adminPath("/stock-report")}?view=record`} />
      <p className="nw-foot">A call is a measured chance, never a promise: most leans are a few points over the usual rate, and each is checked 15 minutes later. Nothing on this page places an order.</p>
    </section>
    </TickContext.Provider>
  );
}
