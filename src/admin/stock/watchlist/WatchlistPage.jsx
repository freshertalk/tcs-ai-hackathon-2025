// The Watchlist page (29 Nov 2026, the owner: "before Desk add Watchlist … name, ticker, high low number and percentage, last
// closed price, delivery volume and percentages, open interest, RSI, day high low and open, DrishtiAI's bullish or bearish …
// all in one row on a laptop, and a Desk button in each row"). One row a stock on a laptop, a card on a phone.
//
// LIVE: price, change, open, high, low and volume move with Zerodha's ticks the moment the server receives them (each row
// listens to its own symbol). Open interest and the rest are read every 5 seconds while the market is open; the daily reading
// (RSI, trend) once a minute on the server; delivery is NSE's file, published once after the close. Reads only.

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { api, peek } from "../../api";
import { adminPath } from "../../paths";
import { everyVisible } from "../../visible";
import { Alert, Loading } from "../../ui";
import { PageHead } from "../../ux/PageKit";
import { Lists, SymbolSearch } from "../analyzer/Watchlist";
import { TickContext, useLiveTicks, useTick } from "../analyzer/liveTicks";
import { radarLabel, radarScore } from "../analyzer/radar";
import { compact, day, num as figure, pct, signed, tone } from "../analyzer/format";
import { viewOf } from "./view";
import "./watchlist.css";

const URL_ = "/api/admin/market/watchboard";
const isNum = (x) => typeof x === "number" && Number.isFinite(x);
const FILTERS = [
  ["all", "All"],
  ["bullish", "Bullish"],
  ["bearish", "Bearish"],
  ["neutral", "Neutral"],
];
const COLUMNS = [
  ["symbol", "Stock"],
  ["last", "LTP"],
  ["changePct", "Change"],
  ["open", "Open"],
  ["range", "Day high / low"],
  ["prevClose", "Last close"],
  ["fromHigh", "52W high / low"],
  ["toCircuit", "Circuit limits"],
  ["volume", "Volume"],
  ["delivery", "Delivery"],
  ["oi", "Open interest"],
  ["rsi", "RSI"],
  ["score", "DrishtiAI"],
];

/** A row's figures: the polled quote with the newest tick over it. */
function figuresOf(row, tick, nifty) {
  const q = { ...(row.quote || {}), ...(tick || {}) };
  const d = row.daily || {};
  const prevClose = isNum(q.prevClose) && q.prevClose > 0 ? q.prevClose : (d.prevClose ?? null);
  const last = isNum(q.last) ? q.last : (d.lastClose ?? null);
  const change = isNum(last) && isNum(prevClose) ? last - prevClose : null;
  const changePct = isNum(change) && prevClose ? (change / prevClose) * 100 : null;
  const high52 = isNum(d.high52) ? Math.max(d.high52, isNum(q.high) ? q.high : 0) : null;
  const low52 = isNum(d.low52) ? (isNum(q.low) && q.low > 0 ? Math.min(d.low52, q.low) : d.low52) : null;
  const today = radarScore(q.open ? q : null, nifty);
  // the exchange's day limits, and how far the price is from the nearer one
  const upper = q.upperCircuit > 0 ? q.upperCircuit : null;
  const lower = q.lowerCircuit > 0 ? q.lowerCircuit : null;
  const toUpper = isNum(last) && last > 0 && upper ? ((upper - last) / last) * 100 : null;
  const toLower = isNum(last) && last > 0 && lower ? ((last - lower) / last) * 100 : null;
  return {
    upper,
    lower,
    toUpper,
    toLower,
    toCircuit: isNum(toUpper) && isNum(toLower) ? Math.min(toUpper, toLower) : null,
    symbol: row.symbol,
    last,
    change,
    changePct,
    open: q.open > 0 ? q.open : null,
    high: q.high > 0 ? q.high : null,
    low: q.low > 0 ? q.low : null,
    prevClose,
    high52,
    low52,
    fromHigh: isNum(last) && high52 ? ((last - high52) / high52) * 100 : null,
    fromLow: isNum(last) && low52 ? ((last - low52) / low52) * 100 : null,
    volume: isNum(q.volume) ? q.volume : null,
    relVolume: isNum(q.volume) && d.avgVolume ? q.volume / d.avgVolume : null,
    delivery: row.delivery ? row.delivery.pct : null,
    oi: row.future ? row.future.oi : null,
    range: isNum(q.high) && isNum(q.low) && q.low > 0 ? ((q.high - q.low) / q.low) * 100 : null,
    rsi: isNum(d.rsi) ? d.rsi : null,
    score: isNum(d.score) ? d.score : null,
    today,
    view: viewOf(d.score, today),
  };
}

/** One cell; `label` is what a phone's card shows beside it. */
const Cell = ({ label, className = "", children }) => (
  <td data-label={label} className={className}>
    {children}
  </td>
);

function Row({ row, nifty, onRemove }) {
  const tick = useTick(row.symbol);
  const f = figuresOf(row, tick, nifty);
  const d = row.daily || {};
  const del = row.delivery;
  const build = row.build;
  const today = radarLabel(f.today);
  const flags = [...(d.setups || []).map((x) => `▲ ${x}`), ...(d.warnings || []).map((x) => `▼ ${x}`)];
  return (
    <tr>
      <th scope="row" className="wb-stock">
        <b>{row.symbol}</b>
        <small>{row.name || "—"}</small>
      </th>
      <Cell label="LTP" className="wb-ltp">
        <b>{figure(f.last)}</b>
      </Cell>
      <Cell label="Change" className={`is-${tone(f.change)}`}>
        <b>{signed(f.change)}</b>
        <small>{pct(f.changePct)}</small>
      </Cell>
      <Cell label="Open">{figure(f.open)}</Cell>
      <Cell label="Day high / low">
        <span>{figure(f.high)}</span>
        <span>{figure(f.low)}</span>
      </Cell>
      <Cell label="Last close">{figure(f.prevClose)}</Cell>
      <Cell label="52W high / low">
        <span>
          {figure(f.high52)} <em className={`is-${tone(f.fromHigh)}`}>{pct(f.fromHigh, 1)}</em>
        </span>
        <span>
          {figure(f.low52)} <em className={`is-${tone(f.fromLow)}`}>{pct(f.fromLow, 1)}</em>
        </span>
      </Cell>
      <Cell label="Circuit limits" className="wb-circ">
        {f.upper || f.lower ? (
          <>
            <span data-tip="Upper circuit: the highest price the exchange allows today, and how far above the price it is.">
              {figure(f.upper)} <em className={isNum(f.toUpper) && f.toUpper < 2 ? "is-near" : ""}>{isNum(f.toUpper) ? (f.toUpper <= 0 ? "at upper" : `${f.toUpper.toFixed(1)}% away`) : ""}</em>
            </span>
            <span data-tip="Lower circuit: the lowest price the exchange allows today, and how far below the price it is.">
              {figure(f.lower)} <em className={isNum(f.toLower) && f.toLower < 2 ? "is-near" : ""}>{isNum(f.toLower) ? (f.toLower <= 0 ? "at lower" : `${f.toLower.toFixed(1)}% away`) : ""}</em>
            </span>
          </>
        ) : (
          "—"
        )}
      </Cell>
      <Cell label="Volume">
        <span>{compact(f.volume)}</span>
        <small>{isNum(f.relVolume) ? `${f.relVolume.toFixed(1)}× 20-day` : ""}</small>
      </Cell>
      <Cell label="Delivery">
        {del ? (
          <>
            <span>
              {isNum(del.pct) ? `${del.pct.toFixed(1)}%` : "—"} <em>{compact(del.qty)}</em>
            </span>
            <small data-tip={`NSE's delivery file of ${day(del.date)}${isNum(del.avgPct) ? ` · usual ${del.avgPct}%` : ""}`}>
              {day(del.date, { day: "numeric", month: "short" })}
              {del.word ? ` · ${del.word}` : ""}
            </small>
          </>
        ) : (
          "—"
        )}
      </Cell>
      <Cell label="Open interest">
        {row.future ? (
          <>
            <span>{compact(row.future.oi)}</span>
            <small className={build && isNum(build.oiChangePct) ? `is-${tone(build.oiChangePct)}` : ""}>
              {build && isNum(build.oiChangePct) ? `${pct(build.oiChangePct, 1)} ${build.kind}` : "near future"}
            </small>
          </>
        ) : (
          <small>no future</small>
        )}
      </Cell>
      <Cell label="RSI" className={isNum(f.rsi) ? (f.rsi >= 70 ? "wb-rsi is-hot" : f.rsi <= 30 ? "wb-rsi is-cold" : "wb-rsi") : ""}>
        <b>{isNum(f.rsi) ? f.rsi.toFixed(1) : "—"}</b>
      </Cell>
      <Cell label="DrishtiAI" className="wb-view">
        {f.view ? (
          <>
            <span className={`wb-chip is-${f.view}`} data-tip={`The desk's daily technical score ${isNum(f.score) ? signed(f.score, 0) : "—"} of ±100${d.label ? ` (${d.label})` : ""}, checked against how it trades today. A reading, not advice.${flags.length ? ` ${flags.join(" · ")}` : ""}`}>
              {f.view === "bullish" ? "▲ Bullish" : f.view === "bearish" ? "▼ Bearish" : "● Neutral"}
            </span>
            <small>
              {isNum(f.score) ? `score ${signed(f.score, 0)}` : ""}
              {today ? ` · ${today} today` : ""}
            </small>
          </>
        ) : (
          "—"
        )}
      </Cell>
      <td className="wb-acts">
        {/* in its own tab (29 Nov 2026), so the watchlist stays where it is and the new tab names the stock and its price */}
        <a className="wb-desk" href={`${adminPath("/stock-report")}?s=${encodeURIComponent(row.symbol)}`} target="_blank" rel="noopener noreferrer" aria-label={`Open ${row.symbol} on the Desk in a new tab`}>
          Desk
        </a>
        {onRemove && (
          <button type="button" className="wb-rm" onClick={() => onRemove(row.symbol)} aria-label={`Remove ${row.symbol} from the watchlist`}>
            ×
          </button>
        )}
      </td>
    </tr>
  );
}

export default function WatchlistPage() {
  const [status, setStatus] = useState(() => peek("/api/admin/market/status"));
  const [board, setBoard] = useState(() => peek(URL_));
  const [lists, setLists] = useState(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState({ key: "", dir: "desc" });

  const mode = status ? status.mode : "";
  const open = Boolean(status && status.marketHours);

  const load = useCallback(() => {
    api("/api/admin/market/status")
      .then(setStatus)
      .catch((e) => setError(e.message));
    return api(URL_)
      .then((d) => {
        setBoard(d);
        setError("");
      })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    load();
    return everyVisible(load, open ? 5000 : 60000, { topics: ["market"] });
  }, [load, open]);
  useEffect(() => {
    if (mode && mode !== "demo") api("/api/admin/market/lists").then((d) => setLists(d && Array.isArray(d.lists) ? d : null)).catch(() => setLists(null));
  }, [mode]);

  const rows = useMemo(() => (board && Array.isArray(board.rows) ? board.rows : []), [board]);
  const symbols = useMemo(() => rows.map((r) => r.symbol), [rows]);
  const live = useLiveTicks(mode === "kite" ? [...symbols, "NIFTY 50"] : [], mode === "kite" && symbols.length > 0);
  const nifty = live.slow["NIFTY 50"] || null;

  const change = async (next) => {
    try {
      await api("/api/admin/market/watchlist", { method: "PUT", body: { symbols: next } });
      await load();
      const d = await api("/api/admin/market/lists").catch(() => null);
      if (d && Array.isArray(d.lists)) setLists(d);
    } catch (e) {
      setError(e.message);
    }
  };
  const listAction = async (body) => {
    setLists(await api("/api/admin/market/lists", { method: "POST", body }));
    await load();
  };

  // counts, filter and order use the once-a-second snapshot; each row itself moves on every tick
  const figures = rows.map((r) => ({ row: r, f: figuresOf(r, live.slow[r.symbol], nifty) }));
  const count = (v) => figures.filter((x) => x.f.view === v).length;
  const up = figures.filter((x) => x.f.change > 0).length;
  const down = figures.filter((x) => x.f.change < 0).length;
  let shown = filter === "all" ? figures : figures.filter((x) => x.f.view === filter);
  if (sort.key) {
    const sign = sort.dir === "asc" ? 1 : -1;
    shown = [...shown].sort((a, b) => {
      const x = a.f[sort.key];
      const y = b.f[sort.key];
      if (x === y) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      return sign * (x < y ? -1 : 1);
    });
  }
  const order = (key) => setSort((s) => (s.key !== key ? { key, dir: key === "symbol" || key === "toCircuit" ? "asc" : "desc" } : { key, dir: s.dir === "asc" ? "desc" : "asc" }));

  if (!board && !error) return <Loading label="Reading your watchlist…" />;
  const streaming = live.state === "live";

  return (
    <TickContext.Provider value={live.store}>
      <div className="wb">
        <PageHead
          title="Watchlist"
          text="Your NSE stocks, one row each. Press Desk to open a stock with everything the Desk shows."
          actions={
            <span className={`wb-live${streaming ? " is-on" : ""}`} role="status">
              <i aria-hidden="true" />
              {mode === "demo" ? "Demo prices" : mode !== "kite" ? "Zerodha not connected" : streaming ? "Live, tick by tick" : open ? "Reading every 5 seconds" : "Market closed"}
            </span>
          }
        />
        <section className="wb-tools" aria-label="Watchlist tools">
          {mode !== "demo" && lists && <Lists lists={lists} onAction={listAction} />}
          {mode !== "demo" && <SymbolSearch id="wb-add" onPick={(s) => change([...symbols, s])} disabled={mode !== "kite"} taken={symbols} label="Add a stock" placeholder="Add an NSE stock — name or symbol" />}
        </section>
        <section className="wb-sum" aria-label="The watchlist at a glance">
          <div className="wb-filters" role="group" aria-label="Show">
            {FILTERS.map(([id, label]) => (
              <button key={id} type="button" className={`is-${id}`} aria-pressed={filter === id} onClick={() => setFilter(id)}>
                {label} <b>{id === "all" ? rows.length : count(id)}</b>
              </button>
            ))}
          </div>
          <p>
            <span className="is-up">▲ {up} up</span> <span className="is-down">▼ {down} down</span>
          </p>
          <label className="wb-sort">
            Order by
            <select value={sort.key} onChange={(e) => setSort({ key: e.target.value, dir: e.target.value === "symbol" || e.target.value === "toCircuit" ? "asc" : "desc" })}>
              <option value="">My order</option>
              {COLUMNS.map(([k, l]) => (
                <option key={k} value={k}>
                  {k === "fromHigh" ? "Nearest 52W high" : k === "toCircuit" ? "Nearest a circuit" : k === "range" ? "Day's range" : l}
                </option>
              ))}
            </select>
          </label>
        </section>
        <Alert>{error}</Alert>
        {rows.length === 0 ? (
          <p className="wb-empty">{mode === "none" ? "Connect Zerodha on the Desk, then add stocks here." : "Your watchlist is empty. Add a stock above."}</p>
        ) : (
          <table className="wb-table">
            <thead>
              <tr>
                {COLUMNS.map(([k, label]) => (
                  <th key={k} scope="col" aria-sort={sort.key === k ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
                    <button type="button" onClick={() => order(k)}>
                      {label}
                      {sort.key === k ? (sort.dir === "asc" ? " ↑" : " ↓") : ""}
                    </button>
                  </th>
                ))}
                <th scope="col">
                  <span className="adm-sr">Desk and remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map(({ row }) => (
                <Row key={row.symbol} row={row} nifty={nifty} onRemove={mode !== "demo" ? (x) => change(symbols.filter((y) => y !== x)) : null} />
              ))}
            </tbody>
          </table>
        )}
        <p className="wb-note">
          DrishtiAI’s view is the desk’s daily technical score checked against today’s trading — arithmetic on prices, not advice and not a promise. Delivery is NSE’s published file (after the close). Open interest is the nearest month’s future; stocks without futures show none.
          {board && board.failed && Object.keys(board.failed).length ? ` Not read just now: ${Object.keys(board.failed).join(", ")}.` : ""}
        </p>
      </div>
    </TickContext.Provider>
  );
}
