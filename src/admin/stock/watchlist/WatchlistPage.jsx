// The Watchlist page (29 Nov 2026, the owner: "before Desk add Watchlist … name, ticker, high low number and percentage, last
// closed price, delivery volume and percentages, open interest, RSI, day high low and open, DrishtiAI's bullish or bearish …
// all in one row on a laptop, and a Desk button in each row"). One row a stock on a laptop, a card on a phone.
//
// GROUPS (29 Nov 2026, "following Zerodha's Kite"): tabs for your own groups and NSE's indices, dragged into your order; an
// index group starts with the index itself, then its members; a stock is dragged up or down by the handle at its left. A long
// group is shown 50 at a time, and its daily figures are read for the page on screen.
//
// LIVE: price, change, open, high, low and volume move with Zerodha's ticks the moment the server receives them (each row
// listens to its own symbol).
//
// INDICES (29 Nov 2026): the "Indices" tab (NIFTY indices, SENSEX, India VIX, GIFT NIFTY, the dollar, crude, gold, silver) has
// its own columns — an index has no circuit, volume, delivery or open interest — in IndexRow.jsx.
//
// Open interest and the rest are read every 5 seconds while the market is open; the daily reading
// (RSI, trend) once a minute on the server; delivery is NSE's file, published once after the close. Reads only.
//
// TRADING VIEW (11 Dec 2026, the owner: "redesign … as best as you can for day trading activity … and better space"). The
// page opens on the columns a day trader acts on, two lines a row: price and change, the day's range drawn as a bar (low to
// high, open to price, VWAP marked), the distance from VWAP, volume against its 20-day average with the waiting buy/sell
// split, RSI (daily and 5-minute), the Desk's forecast for about 15 and 5 minutes ahead, the prices to act on from the Desk's
// live call (entry, stop and target, or the two triggers), and DrishtiAI's reading (the live call over the daily score — the
// same words and figures as the Desk's head, analyzer/reading.js). "All figures" is the full table as it was, one press away
// and remembered: 52-week range, circuit limits, delivery, open interest and the rest. The page head card became one slim
// bar, and the counts became the filters themselves (up, down, above VWAP, long or short in play, bullish, bearish, neutral).
// Nothing is worked out here that the server has not already worked out; no orders, no AI.

import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, peek } from "../../api";
import { adminPath } from "../../paths";
import { everyVisible } from "../../visible";
import { Alert, Loading } from "../../ui";
// 11 Dec 2026: the head card (ux/PageKit) gave way to the slim bar, but its stylesheet keeps its place in the page's style
// order (scripts/page-styles.js follows the imports), so no other page's look moves because of this one
import "../../ux/pagekit.css";
import { SymbolSearch } from "../analyzer/Watchlist";
import GroupTabs from "./GroupTabs";
import { useDragSort } from "./useDragSort";
import { useDialog } from "../../dialog/DialogProvider";
import MarketStrip from "../analyzer/MarketStrip";
import { TickContext, useLiveTicks, useTick } from "../analyzer/liveTicks";
import { radarLabel, radarScore } from "../analyzer/radar";
import { compact, day, num as figure, pct, signed, tone } from "../analyzer/format";
import { useLiveBook } from "../trade/liveBook";
import { heldIn } from "../trade/HeldHere";
import { openPnl } from "../trade/positionMath";
import { viewOf } from "./view";
import Trust, { proofOf } from "../../Trust";
import { dailyWords, liveWords, proven, recordOf, sideWord } from "../analyzer/reading";
import IndexRow, { INDEX_COLUMNS, indexFigures } from "./IndexRow";
import "./watchlist.css";
import { canvasOk } from "../../motion/engine";
import { useAuth } from "../../auth";
import { TradeButtons } from "../trade/TradeContext";

// 27 Dec 2026: the group as a 3D skyline. Its own small download, asked for after the table is on screen and only where
// the browser can draw on a canvas; it reads the rows the table already holds (nothing new is fetched).
const Skyline = lazy(() => import("../../motion/scenes").then((m) => ({ default: m.Skyline })));
// 28 Dec 2026: the sniper's board, under the table (its own small download)
const SniperBoard = lazy(() => import("../../sniper/SniperBoard"));
const deskOf = (symbol) => `${adminPath("/stock-report")}?s=${encodeURIComponent(symbol)}`;

const URL_ = "/api/admin/market/watchboard";
const GROUPS_URL = "/api/admin/market/watchgroups";
const PAGE = 50;
const remembered = () => {
  try {
    return window.localStorage.getItem("vpt.wl.group") || "";
  } catch (_) {
    return "";
  }
};
const isNum = (x) => typeof x === "number" && Number.isFinite(x);
const OLD_SEC = 90; // 30 Dec 2026: a live call older than this says its age (a long list is read one stock after another)
const VIEW_KEY = "vpt.wl.view";
const rememberedView = () => {
  try {
    return window.localStorage.getItem(VIEW_KEY) === "all" ? "all" : "trade";
  } catch (_) {
    return "trade";
  }
};
// the counts are the filters: each chip says how many rows it would show, and shows them when pressed
const FILTERS = [
  ["all", "All", "", () => true],
  ["up", "▲ Up", "today", (f) => f.change > 0],
  ["down", "▼ Down", "today", (f) => f.change < 0],
  ["aboveVwap", "Above VWAP", "today", (f) => isNum(f.vsVwap) && f.vsVwap > 0],
  ["long", "▲ Long now", "live", (f) => f.liveState === "long"],
  ["short", "▼ Short now", "live", (f) => f.liveState === "short"],
  ["bullish", "Bullish", "daily", (f) => f.view === "bullish"],
  ["bearish", "Bearish", "daily", (f) => f.view === "bearish"],
  ["neutral", "Neutral", "daily", (f) => f.view === "neutral"],
];
const FILTER_TIPS = {
  up: "Stocks above yesterday's close.",
  down: "Stocks below yesterday's close.",
  aboveVwap: "Stocks trading above today's average traded price (VWAP): buyers have had the better of the day so far.",
  long: "Stocks where the Desk's live intraday call has triggered on the long side now.",
  short: "Stocks where the Desk's live intraday call has triggered on the short side now.",
  bullish: "Daily technical score +20 or more.",
  bearish: "Daily technical score −20 or less.",
  neutral: "Daily technical score between −20 and +20.",
};
// the trading view's columns (11 Dec 2026); each sorts by the figure named first
const TRADE_COLUMNS = [
  ["symbol", "Stock"],
  ["changePct", "Price · change"],
  ["pos", "Today’s range"],
  ["vsVwap", "vs VWAP"],
  ["relVolume", "Volume · flow"],
  ["rsi", "RSI"],
  ["cast15", "Next 15 · 5 min"],
  ["liveScore", "Levels now"],
  ["score", "DrishtiAI"],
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

// names and distances are read "smallest first"; every other column "largest first"
const ascFirst = (key) => key === "symbol" || key === "toCircuit";
const SORT_LABELS = {
  fromHigh: "Nearest 52W high",
  toCircuit: "Nearest a circuit",
  range: "Day's range",
  vs200: "Above 200-day average",
  changePct: "Change today",
  pos: "Place in today's range",
  vsVwap: "Distance from VWAP",
  relVolume: "Volume against 20-day",
  cast15: "Forecast, next 15 minutes",
  liveScore: "Live call score",
  score: "Daily score",
};
// every figure can order the table in either view: the ones that are not a column of the view on screen are listed after it
const MORE_SORTS = { trade: ["open", "prevClose", "fromHigh", "toCircuit", "volume", "delivery", "oi"], all: ["pos", "vsVwap", "relVolume", "cast15", "liveScore"] };
const SORT_NAMES = { open: "Open", prevClose: "Last close", volume: "Volume", delivery: "Delivery", oi: "Open interest" };

/** The Desk's forecast for one horizon against the price now: { price, pct, low, high, pUp, mins, tier } or null once its time has passed. */
function castOf(h, last) {
  if (!h || h.passed || !isNum(h.price) || !isNum(last) || last <= 0) return null;
  return { price: h.price, pct: ((h.price - last) / last) * 100, low: h.low, high: h.high, pUp: h.pUp, mins: h.minutesAhead, tier: h.tier, lean: h.lean };
}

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
  // 11 Dec 2026, the trading view: today's average traded price, the price's place in the day's range, the waiting buy/sell
  // split, the Desk's live call and its forecast — all already in the row; nothing new is asked of the server per stock
  const lv = row.live && row.live.available ? row.live : null;
  const vwap = isNum(q.avgPrice) && q.avgPrice > 0 ? q.avgPrice : lv && isNum(lv.vwap) && lv.vwap > 0 ? lv.vwap : null;
  const cast5 = castOf(row.cast && row.cast.h5, last);
  const cast15 = castOf(row.cast && row.cast.h15, last);
  return {
    vwap,
    vsVwap: isNum(last) && vwap ? ((last - vwap) / vwap) * 100 : null,
    pos: isNum(last) && q.high > q.low && q.low > 0 ? Math.max(0, Math.min(100, ((last - q.low) / (q.high - q.low)) * 100)) : null,
    buyPct: q.buyQty > 0 && q.sellQty > 0 ? (q.buyQty / (q.buyQty + q.sellQty)) * 100 : null,
    liveState: lv ? lv.state : "",
    liveScore: lv && isNum(lv.score) ? lv.score : null,
    castFive: cast5,
    castQuarter: cast15,
    cast15: cast15 ? cast15.pct : null,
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
    volume: q.volume > 0 ? q.volume : null, // zero means nothing has traded yet, not that we know it
    relVolume: q.volume > 0 && d.avgVolume ? q.volume / d.avgVolume : null,
    delivery: row.delivery ? row.delivery.pct : null,
    oi: row.future ? row.future.oi : null,
    range: isNum(q.high) && isNum(q.low) && q.low > 0 ? ((q.high - q.low) / q.low) * 100 : null,
    rsi: isNum(d.rsi) ? d.rsi : null,
    score: isNum(d.score) ? d.score : null,
    today,
    // 11 Dec 2026, the owner: the word must match the Desk's. The view is the desk's own daily score band (±20), and how the
    // stock trades today is said beside it ("weak today") instead of turning a Bearish score into Neutral.
    view: viewOf(d.score),
  };
}

// 11 Dec 2026, the owner: the Desk's headline is its live intraday call ("LONG in play · score +78"); the Watchlist shows the
// same call, in the same words, above the daily reading — the two answer different questions (today's tape, the daily chart).
// 11 Dec 2026: the words live in analyzer/reading.js, shared with the Desk's head, so both screens say the same thing.
export { liveWords };

/** One cell; `label` is what a phone's card shows beside it. */
const Cell = ({ label, className = "", children }) => (
  <td data-label={label} className={className}>
    {children}
  </td>
);

/**
 * DrishtiAI's reading, the same cell in both views and the same words as the Desk's head (analyzer/reading.js): the live
 * intraday call leads while there is one, with the daily score under it; otherwise the daily score leads.
 */
function ViewCell({ row, f, today, flags }) {
  const d = row.daily || {};
  const lw = liveWords(row.live);
  const dw = dailyWords(f.score, d.label);
  return (
    <Cell label="DrishtiAI" className="wb-view">
      {lw ? (
        <>
          <span className={`wb-chip is-${lw.tone}`} data-tip={`The Desk's live intraday call — the same as at the top of the Desk: ${row.live.headline || ""}${isNum(row.live.score) ? ` (score ${signed(row.live.score, 0)}${isNum(row.live.threshold) ? `, needs ±${row.live.threshold}` : ""})` : ""}. ${lw.inPlay && !lw.act ? `Watch only: ${recordOf(row.live)}. ` : ""}Read from today's 5-minute tape, one stock after another: a long list takes a few minutes to go round.`}>
            {lw.chip}
          </span>
          {lw.inPlay && <Trust proof={proofOf(row.live.stand)} tip={row.live.stand && `The record: ${row.live.stand.text}.`} />}
          <small>
            {isNum(row.live.score) ? `live score ${signed(row.live.score, 0)}` : "live call"}
            {isNum(row.live.ageSec) && row.live.ageSec >= OLD_SEC ? `, ${Math.round(row.live.ageSec / 60)} min old` : ""}
          </small>
          {dw ? (
            <small className="wb-daily" data-tip={`The daily chart's technical score ${dw.score} of ±100 — the Desk's "Daily" line, on the same daily bars and the same minute's reading. It is the bigger picture; the live call above is today's tape.${flags.length ? ` ${flags.join(" · ")}` : ""}`}>
              Daily: {dw.word} {dw.score}
            </small>
          ) : null}
        </>
      ) : dw ? (
        <>
          <span className={`wb-chip is-${dw.view}`} data-tip={`The desk's daily technical score ${dw.score} of ±100 (${dw.word}) — the same reading the Desk's head shows, on the same daily bars with today's bar at the live price, set once a minute for every page.${today ? ` Today it trades ${today} against the NIFTY.` : ""} A reading, not advice.${flags.length ? ` ${flags.join(" · ")}` : ""}`}>
            {dw.chip}
          </span>
          <small>
            score {dw.score}
            {today ? ` · ${today} today` : ""}
          </small>
        </>
      ) : (
        <small>{row.pending ? "reading…" : "—"}</small>
      )}
    </Cell>
  );
}

/** The price flashes green or red for a moment when it moves (the Desk's head does the same). */
function useFlash(value) {
  const [flash, setFlash] = useState("");
  const was = useRef(null);
  useEffect(() => {
    const before = was.current;
    was.current = value;
    if (before === null || value === null || before === value) return undefined;
    setFlash(value > before ? "up" : "down");
    const id = setTimeout(() => setFlash(""), 700);
    return () => clearTimeout(id);
  }, [value]);
  return flash;
}

const at = (x, lo, hi) => `${Math.max(0, Math.min(100, ((x - lo) / (hi - lo)) * 100)).toFixed(1)}%`;

/** Today's range as one bar: low at the left, high at the right, the body from the open to the price, VWAP marked. */
function DayRange({ f }) {
  if (!isNum(f.low) || !isNum(f.high) || !isNum(f.last)) return <span className="wb-none">—</span>;
  const flat = f.high <= f.low;
  const open = isNum(f.open) ? f.open : f.last;
  const a = Math.min(open, f.last);
  const b = Math.max(open, f.last);
  return (
    <span className="wb-rng">
      <em>{figure(f.low)}</em>
      <span
        className="wb-rng__bar"
        role="img"
        aria-label={`Today's range ${figure(f.low)} to ${figure(f.high)}; open ${figure(f.open)}; price ${figure(f.last)}${isNum(f.vwap) ? `; VWAP ${figure(f.vwap)}` : ""}`}
        data-tip={`Today's low (left) to high (right). The thick part runs from the open to the price now: green above the open, red below. ${isNum(f.vwap) ? "The blue mark is VWAP, today's average traded price. " : ""}${isNum(f.pos) ? `The price is ${Math.round(f.pos)}% of the way up the day's range.` : ""}`}
      >
        {!flat && <i className={`wb-rng__body is-${f.last >= open ? "up" : "down"}`} style={{ left: at(a, f.low, f.high), width: `max(3px, calc(${at(b, f.low, f.high)} - ${at(a, f.low, f.high)}))` }} />}
        {!flat && isNum(f.vwap) && f.vwap >= f.low && f.vwap <= f.high && <i className="wb-rng__vwap" style={{ left: at(f.vwap, f.low, f.high) }} />}
        {!flat && <i className="wb-rng__now" style={{ left: at(f.last, f.low, f.high) }} />}
      </span>
      <em>{figure(f.high)}</em>
    </span>
  );
}

const CAST_TIP = "The Desk's combined forecast (the forecaster, its live update, the consensus and \"no change\", weighed by their measured misses), made on each finished 5-minute bar for the stocks the Desk follows live. The change is from the price now. A forecast is an estimate with a measured record, never a promise; open the Desk for its band and its record.";

/** "You hold 50 long" under a stock you have a position in (29 Dec 2026). It reads the live book itself, so a new P&L redraws only this. */
function HeldTag({ symbol }) {
  const held = heldIn(useLiveBook(), symbol);
  return held.map((p) => {
    const pnl = Math.round(openPnl(p));
    return (
      <small key={p.product} className="wb-held">
        You hold {Math.abs(p.quantity)} {p.quantity > 0 ? "long" : "short"} <b className={`is-${tone(pnl)}`}>{`${pnl > 0 ? "+" : pnl < 0 ? "−" : ""}₹${Math.abs(pnl).toLocaleString("en-IN")}`}</b>
      </small>
    );
  });
}

/** One row of the trading view: the figures a day trader acts on, two lines a stock. */
function TradeRow({ row, nifty, onRemove, drag = null }) {
  const tick = useTick(row.symbol);
  const f = figuresOf(row, tick, nifty);
  const d = row.daily || {};
  const lv = row.live && row.live.available ? row.live : null;
  const today = radarLabel(f.today);
  const flash = useFlash(isNum(f.last) ? f.last : null);
  const flags = [...(d.setups || []).map((x) => `▲ ${x}`), ...(d.warnings || []).map((x) => `▼ ${x}`)];
  // what would otherwise need the full table: said only when it matters to a trade today
  const notes = [];
  if (isNum(f.toUpper) && f.toUpper < 2) notes.push(["warn", f.toUpper <= 0 ? "at upper circuit" : `${f.toUpper.toFixed(1)}% to upper circuit`]);
  if (isNum(f.toLower) && f.toLower < 2) notes.push(["warn", f.toLower <= 0 ? "at lower circuit" : `${f.toLower.toFixed(1)}% to lower circuit`]);
  if (isNum(f.fromHigh) && f.fromHigh >= -1) notes.push(["up", "at 52W high"]);
  if (isNum(f.fromLow) && f.fromLow <= 1) notes.push(["down", "at 52W low"]);
  const build = row.build && isNum(row.build.oiChangePct) ? `OI ${pct(row.build.oiChangePct, 1)} ${row.build.kind}` : "";
  const c15 = f.castQuarter;
  const c5 = f.castFive;
  const plan = lv && lv.plan ? lv.plan : null;
  // the live call's own stop and first target go to the ticket of its side (the other side has none here)
  const exits = plan ? { [plan.side === "short" ? "SELL" : "BUY"]: { stop: plan.stop, target: plan.target, risk: "", source: "The stop and first target of the Desk’s live call. Change them, or name your risk to size the order." } } : {};
  const trig = lv && lv.triggers ? lv.triggers : null;
  const play = f.liveState === "long" || f.liveState === "short" ? ` is-play-${f.liveState}` : "";
  return (
    <tr className={`${row.isIndex ? "is-index" : ""}${drag && drag.dragging ? " is-dragging" : ""}${play}`} {...(drag ? { "data-drag": "row", "data-drag-id": row.symbol } : {})}>
      <th scope="row" className="wb-stock">
        {drag ? (
          <button type="button" className="wb-grip" onPointerDown={drag.onPointerDown} onKeyDown={drag.onKeyDown} aria-label={`Move ${row.symbol}: drag, or use the up and down arrow keys`}>
            <i aria-hidden="true" />
          </button>
        ) : (
          <span className="wb-grip is-none" aria-hidden="true" />
        )}
        <span>
          <b>
            {row.isIndex ? (
              row.name || row.symbol
            ) : (
              <a href={deskOf(row.symbol)} target="_blank" rel="noopener noreferrer" data-tip="Open this stock on the Desk in a new tab.">
                {row.symbol}
              </a>
            )}
            {row.isIndex && <em>Index</em>}
          </b>
          <small>{row.isIndex ? "the group’s index" : row.name || "—"}</small>
          {!row.isIndex && <HeldTag symbol={row.symbol} />}
          {notes.length > 0 && (
            <small className="wb-notes">
              {notes.map(([t, text]) => (
                <span key={text} className={`is-${t}`}>
                  {text}
                </span>
              ))}
            </small>
          )}
        </span>
      </th>
      <Cell label="Price · change" className={`wb-ltp${flash ? ` is-tick-${flash}` : ""}`}>
        <b>{figure(f.last)}</b>
        <small className={`is-${tone(f.change)}`}>
          {signed(f.change)} ({pct(f.changePct)})
        </small>
      </Cell>
      <Cell label="Today’s range" className="wb-range">
        <DayRange f={f} />
        <small>
          Open {figure(f.open)} · Prev {figure(f.prevClose)}
        </small>
      </Cell>
      <Cell label="vs VWAP" className="wb-vwap">
        <b className={`is-${tone(f.vsVwap)}`}>{pct(f.vsVwap)}</b>
        <small data-tip="VWAP: today's average traded price. Above it, buyers have had the better of the day; below it, sellers.">{isNum(f.vwap) ? figure(f.vwap) : ""}</small>
      </Cell>
      <Cell label="Volume · flow" className="wb-vol">
        <span>
          {compact(f.volume)}
          {isNum(f.relVolume) ? <em className={f.relVolume >= 1.5 ? "is-hot" : ""}> {f.relVolume.toFixed(1)}×</em> : null}
        </span>
        {isNum(f.buyPct) ? (
          <small className="wb-flow" data-tip={`Of the quantity waiting in the order book, ${Math.round(f.buyPct)}% is on the buy side and ${100 - Math.round(f.buyPct)}% on the sell side. Waiting orders can be withdrawn; it is a lean, not a signal.${build ? ` Futures: ${build}.` : ""}`}>
            <i aria-hidden="true">
              <i style={{ width: `${Math.round(f.buyPct)}%` }} />
            </i>
            {Math.round(f.buyPct)}% buy
          </small>
        ) : (
          <small>{isNum(f.relVolume) ? "of 20-day" : ""}</small>
        )}
      </Cell>
      <Cell label="RSI" className={isNum(f.rsi) ? (f.rsi >= 70 ? "wb-rsi is-hot" : f.rsi <= 30 ? "wb-rsi is-cold" : "wb-rsi") : "wb-rsi"}>
        <b data-tip="RSI on the daily chart (14 days): 70 or more is stretched up, 30 or less stretched down.">{isNum(f.rsi) ? f.rsi.toFixed(1) : "—"}</b>
        <small data-tip="RSI on today's 5-minute bars, from the Desk's live call.">{lv && isNum(lv.rsi5) ? `5m ${lv.rsi5}` : ""}</small>
      </Cell>
      <Cell label="Next 15 · 5 min" className="wb-cast">
        {c15 || c5 ? (
          <>
            {c15 ? (
              <span data-tip={`In about ${c15.mins} minutes: ${figure(c15.price)}${isNum(c15.low) && isNum(c15.high) ? `, likely between ${figure(c15.low)} and ${figure(c15.high)}` : ""}${isNum(c15.pUp) ? `; chance of a rise ${Math.round(c15.pUp * 100)}%` : ""}${c15.tier ? ` (${c15.tier})` : ""}. ${CAST_TIP}`}>
                {figure(c15.price)} <em className={`is-${tone(c15.pct)}`}>{pct(c15.pct)}</em>
              </span>
            ) : (
              <span className="wb-none">—</span>
            )}
            <small data-tip={c5 ? `In about ${c5.mins} minutes: ${figure(c5.price)}${isNum(c5.pUp) ? `; chance of a rise ${Math.round(c5.pUp * 100)}%` : ""}. ${CAST_TIP}` : undefined}>
              {c5 ? (
                <>
                  5m {figure(c5.price)} <em className={`is-${tone(c5.pct)}`}>{pct(c5.pct)}</em>
                </>
              ) : (
                "5m after this bar"
              )}
            </small>
          </>
        ) : (
          <span className="wb-none" data-tip="The Desk forecasts the stocks it follows live, on each finished 5-minute bar while the market is open. None is standing for this stock now.">
            —
          </span>
        )}
      </Cell>
      <Cell label="Levels now" className="wb-act">
        {plan ? (
          <span data-tip={`From the Desk's live call (${row.live.headline || ""}): the entry, the stop-loss and the first target it works with${isNum(plan.riskPct) ? `; the stop is ${plan.riskPct}% away` : ""}. ${proven(row.live) ? "" : `Watch only: ${recordOf(row.live)}. `}B and S open the order ticket with it; an order is sent only when you confirm.`}>
            <span>
              <i className={`is-${plan.side === "short" ? "down" : "up"}`}>{sideWord(plan.side, proven(row.live))}</i> {figure(plan.entry)} <em>SL {figure(plan.stop)}</em>
            </span>
            <small>
              {isNum(plan.target) ? `Target ${figure(plan.target)}` : ""}
              {isNum(plan.riskPct) ? <span className="wb-roomy">{`${isNum(plan.target) ? " · " : ""}risk ${plan.riskPct}%`}</span> : null}
            </small>
          </span>
        ) : trig ? (
          <span data-tip="The Desk's live call is waiting: it turns long only above the first price and short only below the second. A reading, not advice.">
            <span>
              <i className="is-up">Long</i> above {figure(trig.long)}
            </span>
            <small>
              <i className="is-down">Short</i> below {figure(trig.short)}
            </small>
          </span>
        ) : lv && lv.shut ? (
          <span className="wb-none" data-tip="The Desk starts no new intraday trade at this time of day: before 9:30 AM the opening range is still forming, and after 2:45 PM there is too little time before the square-off.">
            <span>No new trade</span>
            <small>{lv.shut}</small>
          </span>
        ) : (
          <span className="wb-none" data-tip="No live intraday call now (the market is closed, the stock has not traded today, or the call is still being read).">
            —
          </span>
        )}
      </Cell>
      <ViewCell row={row} f={f} today={today} flags={flags} />
      <td className="wb-acts">
        {/* 29 Dec 2026: from the list to the order ticket in one press; nothing is sent until the ticket is confirmed */}
        {!row.isIndex && <TradeButtons symbol={row.symbol} product="MIS" plans={exits} small />}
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

/** One row of the full table ("All figures"): every figure, as the page has shown them since 29 Nov 2026. */
function Row({ row, nifty, onRemove, drag = null }) {
  const tick = useTick(row.symbol);
  const f = figuresOf(row, tick, nifty);
  const d = row.daily || {};
  const del = row.delivery;
  const build = row.build;
  const today = radarLabel(f.today);
  const flags = [...(d.setups || []).map((x) => `▲ ${x}`), ...(d.warnings || []).map((x) => `▼ ${x}`)];
  return (
    <tr className={`${row.isIndex ? "is-index" : ""}${drag && drag.dragging ? " is-dragging" : ""}`} {...(drag ? { "data-drag": "row", "data-drag-id": row.symbol } : {})}>
      <th scope="row" className="wb-stock">
        {drag ? (
          <button type="button" className="wb-grip" onPointerDown={drag.onPointerDown} onKeyDown={drag.onKeyDown} aria-label={`Move ${row.symbol}: drag, or use the up and down arrow keys`}>
            <i aria-hidden="true" />
          </button>
        ) : (
          <span className="wb-grip is-none" aria-hidden="true" />
        )}
        <span>
          <b>
            {row.isIndex ? row.name || row.symbol : row.symbol}
            {row.isIndex && <em>Index</em>}
          </b>
          <small>{row.isIndex ? "the group’s index" : row.name || "—"}</small>
        </span>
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
          <small>{row.isIndex ? "—" : "no future"}</small>
        )}
      </Cell>
      <Cell label="RSI" className={isNum(f.rsi) ? (f.rsi >= 70 ? "wb-rsi is-hot" : f.rsi <= 30 ? "wb-rsi is-cold" : "wb-rsi") : ""}>
        <b>{isNum(f.rsi) ? f.rsi.toFixed(1) : "—"}</b>
      </Cell>
      <ViewCell row={row} f={f} today={today} flags={flags} />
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

/**
 * 9 Dec 2026 (the owner: "when I scroll the page down table heading is disappeared"): the table's header row stays on screen
 * under the page's sticky top bar. The bar's height changes with the width (rows wrap, the Shubh Labh band), so it is measured:
 * the lowest bottom edge of the sticky bars at the top of the page, handed to the stylesheet as --wb-stick.
 */
export function useStickUnder() {
  useLayoutEffect(() => {
    const el = typeof document !== "undefined" ? document.documentElement : null;
    if (!el || typeof window === "undefined" || typeof document === "undefined") return undefined;
    const bars = () => Array.from(document.querySelectorAll(".tm-top, .adm-head"));
    const put = () => {
      let bottom = 0;
      for (const b of bars()) {
        const cs = window.getComputedStyle(b);
        if ((cs.position !== "sticky" && cs.position !== "fixed") || cs.display === "none") continue;
        const top = parseFloat(cs.top);
        bottom = Math.max(bottom, (Number.isFinite(top) ? top : 0) + (b.offsetHeight || 0));
      }
      el.style.setProperty("--wb-stick", `${Math.ceil(bottom)}px`);
    };
    put();
    window.addEventListener("resize", put);
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(put) : null;
    if (ro) for (const b of bars()) ro.observe(b);
    return () => {
      window.removeEventListener("resize", put);
      if (ro) ro.disconnect();
      el.style.removeProperty("--wb-stick");
    };
  }, []);
}

/** The board without its live calls and short forecasts: they are about a price that is no longer being read. */
export const withoutCalls = (b) => (b && Array.isArray(b.rows) && b.rows.some((r) => r.live || r.cast) ? { ...b, rows: b.rows.map((r) => ({ ...r, live: null, cast: null })) } : b);

export default function WatchlistPage() {
  const ask = useDialog();
  const { user } = useAuth();
  const owner = Boolean(user && user.role === "superadmin");
  useStickUnder(); // 9 Dec 2026: the table's header row stays under the top bar
  const [status, setStatus] = useState(() => peek("/api/admin/market/status"));
  const [groups, setGroups] = useState(null);
  const [max, setMax] = useState(0);
  const [selected, setSelected] = useState(remembered);
  const [board, setBoard] = useState(null);
  const [error, setError] = useState("");
  const gotAt = useRef(Date.now()); // when the rows were last read
  const [lost, setLost] = useState(false); // the last read of the prices got no answer
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState({ key: "", dir: "desc" });
  const [page, setPage] = useState(0);
  const [find, setFind] = useState("");
  const [renaming, setRenaming] = useState(null);
  const [mine, setMine] = useState(null); // your dragged order, shown until the server answers with it
  const [show, setShow] = useState("");
  const [look, setLook] = useState(rememberedView); // "trade" (the day-trading columns) | "all" (every figure)
  const pickLook = (v) => {
    setLook(v);
    setSort({ key: "", dir: "desc" });
    try {
      window.localStorage.setItem(VIEW_KEY, v);
    } catch (_) {
      /* private mode: the choice lasts for this visit */
    }
  };

  const mode = status ? status.mode : "";
  const open = Boolean(status && status.marketHours);
  const kite = mode === "kite";

  const loadGroups = useCallback(
    () =>
      api(GROUPS_URL)
        .then((d) => {
          if (!d || !Array.isArray(d.groups)) return;
          setGroups(d.groups);
          setMax(d.max || 0);
        })
        .catch(() => {}),
    []
  );
  useEffect(() => {
    loadGroups();
    return everyVisible(loadGroups, 60000, { topics: ["market"] });
  }, [loadGroups]);

  // the group on screen: the one you chose last, else your open list
  const list = useMemo(() => (kite && groups ? groups : []), [kite, groups]);
  const group = list.find((g) => g.id === selected) || list.find((g) => g.active) || list[0] || null;
  const groupId = group ? group.id : "";
  const count = board ? board.rows.length : 0;

  const load = useCallback(() => {
    api("/api/admin/market/status")
      .then(setStatus)
      .catch((e) => setError(e.message));
    const q = [groupId ? `group=${encodeURIComponent(groupId)}` : "", show ? `show=${encodeURIComponent(show)}` : ""].filter(Boolean).join("&");
    return api(q ? `${URL_}?${q}` : URL_)
      .then((d) => {
        if (d && Array.isArray(d.rows)) setBoard(d);
        gotAt.current = Date.now();
        setError("");
        setLost(false);
      })
      .catch((e) => {
        setError(e.message);
        setLost(true);
        // a minute without an answer: the live calls go, with their entries, stops and targets; the daily readings stay
        if (Date.now() - gotAt.current > 60000) setBoard((b) => withoutCalls(b));
      });
  }, [groupId, show]);
  useEffect(() => {
    load();
    return everyVisible(load, open ? (count > 120 ? 10000 : 5000) : 60000, { topics: ["market"] });
  }, [load, open, count > 120]); // eslint-disable-line react-hooks/exhaustive-deps
  // daily figures still being read: look again shortly
  const waiting = Boolean(board && board.rows.some((r) => r.pending));
  useEffect(() => {
    if (!waiting) return undefined;
    const id = setTimeout(load, 3000);
    return () => clearTimeout(id);
  }, [waiting, board, load]);

  const choose = (id) => {
    setSelected(id);
    setPage(0);
    setFind("");
    setShow("");
    setMine(null);
    setRenaming(null);
    setSort({ key: "", dir: "desc" }); // each group has its own columns
    try {
      window.localStorage.setItem("vpt.wl.group", id);
    } catch (_) {
      /* private mode: the choice lasts for this visit */
    }
  };

  const fail = (e) => setError(e.message);
  // the board shown belongs to the chosen group (a slower answer for the last one is not drawn over it)
  const current = board && (!groupId || !board.group || board.group === groupId) ? board : null;
  const own = Boolean(group && group.kind === "own");
  const indices = Boolean(group && group.kind === "indices");
  const trade = look === "trade" && !indices;
  const columns = indices ? INDEX_COLUMNS : trade ? TRADE_COLUMNS : COLUMNS;
  const moreSorts = indices ? [] : MORE_SORTS[trade ? "trade" : "all"];
  const read = useCallback((r, tick, n) => (indices ? indexFigures(r, tick, n, figuresOf) : figuresOf(r, tick, n)), [indices]);
  const rows = useMemo(() => (current ? current.rows : []), [current]);
  const indexRow = rows.find((r) => r.isIndex) || null;
  const members = useMemo(() => {
    const m = rows.filter((r) => !r.isIndex);
    if (!mine) return m;
    const rank = new Map(mine.map((s, i) => [s, i]));
    return [...m].sort((a, b) => (rank.has(a.symbol) ? rank.get(a.symbol) : 1000) - (rank.has(b.symbol) ? rank.get(b.symbol) : 1000));
  }, [rows, mine]);
  const symbols = members.map((r) => r.symbol);
  const term = find.trim().toUpperCase();
  const found = term ? members.filter((r) => r.symbol.includes(term) || String(r.name).toUpperCase().includes(term)) : members;

  const save = useCallback(
    async (next) => {
      setMine(next);
      try {
        if (own) await api(`${GROUPS_URL}/list`, { method: "PUT", body: { id: group.id.slice(5), symbols: next } });
        else await api(GROUPS_URL, { method: "PUT", body: { group: groupId, order: next } });
        await load();
        await loadGroups();
      } catch (e) {
        setError(e.message);
      }
      setMine(null);
    },
    [own, group, groupId, load, loadGroups]
  );

  const live = useLiveTicks(
    kite ? [...new Set([...(indexRow ? [indexRow.symbol] : []), ...(show ? show.split(",") : symbols.slice(0, PAGE)), "NIFTY 50"])].slice(0, 70) : [],
    kite && rows.length > 0
  );
  const nifty = live.slow["NIFTY 50"] || null;

  // order and page by the once-a-second snapshot; each row itself moves on every tick
  let sorted = found.map((r) => ({ row: r, f: read(r, live.slow[r.symbol], nifty) }));
  if (sort.key) {
    const sign = sort.dir === "asc" ? 1 : -1;
    sorted = [...sorted].sort((a, b) => {
      const x = a.f[sort.key];
      const y = b.f[sort.key];
      if (x === y) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      return sign * (x < y ? -1 : 1);
    });
  }
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE));
  const at = Math.min(page, pages - 1);
  const onPage = sorted.slice(at * PAGE, (at + 1) * PAGE);
  // tell the server which rows are on screen, so it works out their daily figures
  const wanted = members.length > PAGE || term ? onPage.map((x) => x.row.symbol).sort().join(",") : "";
  useEffect(() => {
    setShow(wanted);
  }, [wanted]);

  // Top Gainers and Top Losers are ranked by the market, not by hand
  const movers = Boolean(group && group.kind === "movers");
  const canDrag = !sort.key && !term && filter === "all" && Boolean(group) && !movers;
  const drop = useCallback(
    (next) => {
      // the dragged page put back into the whole group
      const set = new Set(next);
      let i = 0;
      save(symbols.map((s) => (set.has(s) ? next[i++] : s)));
    },
    [save, symbols]
  );
  const drag = useDragSort("row", drop);

  // from the newest list there is: an edit still being saved counts (two quick edits used to lose the first)
  const latest = mine || symbols;
  const remove = (x) => save(latest.filter((y) => y !== x));
  const add = (x) => !latest.includes(x) && save([...latest, x]);
  const create = async (name) => {
    const d = await api("/api/admin/market/lists", { method: "POST", body: { action: "add", name } });
    await loadGroups();
    const made = d && d.lists && d.lists.find((l) => l.name.toLowerCase() === name.trim().toLowerCase());
    if (made) choose(`list:${made.id}`);
  };
  const listAction = async (body) => {
    try {
      await api("/api/admin/market/lists", { method: "POST", body });
      await loadGroups();
      await load();
      setRenaming(null);
    } catch (e) {
      fail(e);
    }
  };
  const destroy = async () => {
    const yes = await ask({ tone: "danger", title: `Delete the group “${group.name}”?`, body: <p>The group and its list of stocks are removed. Your other groups stay.</p>, confirmText: "Delete", cancelText: "Keep it" });
    if (!yes) return;
    await listAction({ action: "delete", id: group.id.slice(5) });
    choose("");
  };
  const arrange = (tabs) => {
    setGroups(tabs.map((id) => list.find((g) => g.id === id)).filter(Boolean));
    api(GROUPS_URL, { method: "PUT", body: { tabs } }).then(loadGroups).catch(fail);
  };

  const views = onPage;
  const test = Object.fromEntries(FILTERS.map(([id, , , fn]) => [id, fn]));
  const tally = (v) => views.filter((x) => test[v](x.f)).length;
  // a chip is offered when it could show something: the live-call and VWAP chips only while those are being read
  const chips = FILTERS.filter(([id, , kind]) => id === filter || kind !== "live" || views.some((x) => x.f.liveState)).filter(([id]) => id === filter || id !== "aboveVwap" || views.some((x) => isNum(x.f.vsVwap)));
  const up = tally("up");
  const down = tally("down");
  let shown = filter === "all" || !test[filter] ? views : views.filter((x) => test[filter](x.f));
  if (drag.order) {
    const rank = new Map(drag.order.map((s, i) => [s, i]));
    shown = [...shown].sort((a, b) => rank.get(a.row.symbol) - rank.get(b.row.symbol));
  }
  const ids = shown.map((x) => x.row.symbol);
  const order = (key) => setSort((s) => (s.key !== key ? { key, dir: ascFirst(key) ? "asc" : "desc" } : s.dir === (ascFirst(key) ? "asc" : "desc") ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key: "", dir: "desc" }));

  if (!board && !error) return <Loading label="Reading your watchlist…" />;
  const streaming = live.state === "live";
  // 29 Dec 2026: Zerodha did not answer for these stocks and the stream does not have them all: what is shown is the last price read
  const quiet = Boolean(lost || (board && board.failed && board.failed.quotes));

  return (
    <TickContext.Provider value={live.store}>
      <div className="wb">
        {/* 11 Dec 2026: one slim bar (the title, the group, add, find, the group's own actions, the feed) in place of the head card */}
        <header className="wb-top">
          <h3 className="wb-title">Watchlist</h3>
          {kite && list.length > 0 && <GroupTabs groups={list} selected={groupId} max={max} onSelect={choose} onArrange={arrange} onCreate={create} />}
          <section className="wb-tools" aria-label="Watchlist tools">
            {own && current && <SymbolSearch id="wb-add" onPick={add} taken={symbols} label="Add a stock" placeholder="Add a stock: name or symbol" />}
            {members.length > 10 && (
              <input type="search" className="wb-find" value={find} onChange={(e) => { setFind(e.target.value); setPage(0); }} placeholder="Find in this group" aria-label="Find in this group" />
            )}
            {own && (
              <span className="wb-own">
                {renaming === null ? (
                  <>
                    {!group.active && (
                      <button type="button" onClick={() => listAction({ action: "open", id: group.id.slice(5) })} data-tip="Make this the list the Desk, Advisor, Research and the other pages follow.">
                        Use across the desk
                      </button>
                    )}
                    <button type="button" onClick={() => setRenaming(group.name)}>
                      Rename
                    </button>
                    {list.filter((g) => g.kind === "own").length > 1 && (
                      <button type="button" className="is-danger" onClick={destroy}>
                        Delete group
                      </button>
                    )}
                  </>
                ) : (
                  <form className="wb-name" onSubmit={(e) => { e.preventDefault(); listAction({ action: "rename", id: group.id.slice(5), name: renaming }); }}>
                    <input value={renaming} onChange={(e) => setRenaming(e.target.value)} maxLength={30} aria-label="Group name" autoFocus />
                    <button type="submit">Save</button>
                    <button type="button" onClick={() => setRenaming(null)}>
                      Cancel
                    </button>
                  </form>
                )}
              </span>
            )}
          </section>
          <span className={`wb-live${streaming && !quiet ? " is-on" : ""}`} role="status">
            <i aria-hidden="true" />
            {mode === "demo" ? "Demo prices" : mode !== "kite" ? "Zerodha not connected" : quiet ? lost ? "Prices are not live: no answer from the site" : "Prices are not live: Zerodha is not answering" : streaming ? "Live, tick by tick" : open ? "Reading every 5 seconds" : "Market closed"}
          </span>
        </header>
        {/* 1 Jan 2027: the market's own line (tide, sectors, indices, the rest of the day) stands here; until then it was on every stock's Desk */}
        {kite && <MarketStrip status={status} />}
        {/* what waits for a shot, in one slim line; it stood under the table until 1 Jan 2027, where nobody saw a stock get ready */}
        {kite && owner && (
          <Suspense fallback={null}>
            <SniperBoard groups={list} />
          </Suspense>
        )}
        <section className="wb-sum" aria-label="The watchlist at a glance">
          {/* the day's breadth as one bar: how many are up, how many down */}
          {up + down > 0 && (
            <span className="wb-breadth" role="img" aria-label={`${up} up, ${down} down${pages > 1 ? " on this page" : ""}`} data-tip={`${up} of these stocks are above yesterday's close and ${down} below${pages > 1 ? " (on this page)" : ""}.`}>
              <i style={{ width: `${Math.round((up / (up + down)) * 100)}%` }} />
            </span>
          )}
          <div className="wb-filters" role="group" aria-label="Show">
            {chips.map(([id, label, kind]) => (
              <button key={id} type="button" className={`is-${id}${kind ? ` is-kind-${kind}` : ""}`} aria-pressed={filter === id} onClick={() => setFilter(filter === id && id !== "all" ? "all" : id)} data-tip={FILTER_TIPS[id]}>
                {label} <b>{id === "all" ? sorted.length : tally(id)}</b>
              </button>
            ))}
          </div>
          {!indices && (
            <div className="wb-seg" role="group" aria-label="Columns">
              <button type="button" aria-pressed={trade} onClick={() => pickLook("trade")} data-tip="The columns a day trader acts on: price, today's range, VWAP, volume and flow, RSI, the next 15 and 5 minutes, the prices to act on and DrishtiAI's reading.">
                Trading
              </button>
              <button type="button" aria-pressed={!trade} onClick={() => pickLook("all")} data-tip="Every figure in one row: open, day high and low, last close, 52-week range, circuit limits, volume, delivery, open interest, RSI and DrishtiAI's reading.">
                All figures
              </button>
            </div>
          )}
          <label className="wb-sort">
            <span>Order by</span>
            <select value={sort.key} aria-label="Order by" onChange={(e) => { setSort({ key: e.target.value, dir: ascFirst(e.target.value) ? "asc" : "desc" }); setPage(0); }}>
              <option value="">{movers ? "Biggest move first" : "My order (drag)"}</option>
              {columns.map(([k, l]) => (
                <option key={k} value={k}>
                  {SORT_LABELS[k] || l}
                </option>
              ))}
              {moreSorts.map((k) => (
                <option key={k} value={k}>
                  {SORT_LABELS[k] || SORT_NAMES[k] || k}
                </option>
              ))}
            </select>
          </label>
        </section>
        <Alert>{error}</Alert>
        {!current ? (
          <p className="wb-empty">{error ? "This group could not be read." : "Reading this group…"}</p>
        ) : rows.length === 0 ? (
          <p className="wb-empty">
            {mode === "none" ? "Connect Zerodha on the Desk, then add stocks here." : own || !group ? "This group is empty. Add a stock above." : movers ? "No NIFTY 100 stock has moved this way yet." : "NSE’s list of this index’s stocks has not been read yet. It is fetched by itself; look again in a minute."}
          </p>
        ) : (
          <table className={`wb-table${indices ? " is-indices" : ""}${trade ? " is-trade" : ""}`}>
            <thead>
              <tr>
                {columns.map(([k, label]) => (
                  <th key={k} scope="col" aria-sort={sort.key === k ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
                    <button type="button" onClick={() => order(k)}>
                      {label}
                      {sort.key === k ? (sort.dir === "asc" ? " ↑" : " ↓") : ""}
                    </button>
                  </th>
                ))}
                <th scope="col">
                  <span className="adm-sr">{indices ? "Desk" : "Desk and remove"}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {indexRow && (trade ? <TradeRow key={indexRow.symbol} row={indexRow} nifty={nifty} /> : <Row key={indexRow.symbol} row={indexRow} nifty={nifty} />)}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={columns.length + 1}>No stock of this page passes this filter now.</td>
                </tr>
              )}
              {shown.map(({ row }) => {
                const handle = canDrag ? { dragging: drag.dragging === row.symbol, onPointerDown: (e) => drag.start(row.symbol, ids, e), onKeyDown: (e) => drag.key(row.symbol, ids, e) } : null;
                return indices ? (
                  <IndexRow key={row.symbol} row={row} nifty={nifty} drag={handle} figuresOf={figuresOf} />
                ) : trade ? (
                  <TradeRow key={row.symbol} row={row} nifty={nifty} onRemove={own ? remove : null} drag={handle} />
                ) : (
                  <Row key={row.symbol} row={row} nifty={nifty} onRemove={own ? remove : null} drag={handle} />
                );
              })}
            </tbody>
          </table>
        )}
        {pages > 1 && (
          <nav className="wb-pages" aria-label="Pages of this group">
            <button type="button" onClick={() => setPage(at - 1)} disabled={at === 0}>
              ‹ Previous
            </button>
            <span>
              {at * PAGE + 1}–{Math.min((at + 1) * PAGE, sorted.length)} of {sorted.length}
            </span>
            <button type="button" onClick={() => setPage(at + 1)} disabled={at >= pages - 1}>
              Next ›
            </button>
          </nav>
        )}
        {/* 29 Dec 2026: the stocks first; the day as towers under the table */}
        <div className="wb-after">
          {current && shown.length > 0 && canvasOk() && (
            <Suspense fallback={null}>
              <Skyline items={shown.map(({ row, f }) => ({ symbol: row.symbol, changePct: f.changePct, last: f.last }))} hrefOf={indices ? null : deskOf} wide={indices} />
            </Suspense>
          )}
        </div>
        <p className="wb-note">
          Your own groups and NSE’s indices: drag a stock or a group to reorder it; press Desk for everything about a stock. DrishtiAI’s view is the desk’s daily technical score — the same score and word the Desk shows, set once a minute for every page — with the Desk’s live intraday call above it while the market is open; arithmetic on prices, not advice and not a promise.{" "}
          {trade ? "“Levels now” and “Next 15 · 5 min” are the Desk’s own live call and forecast, shown here so you need not open each stock; “All figures” has the 52-week range, circuit limits, delivery and open interest. " : ""}
          {indices
            ? "The dollar (USD/INR), crude, gold and silver are the nearest futures on Zerodha (CDS and MCX), and GIFT NIFTY is the future at GIFT City; a contract lives a few months, so it has no 52-week range or yearly move. India VIX measures expected swings: higher means more fear, not a direction."
            : "Delivery is NSE’s published file (after the close). Open interest is the nearest month’s future; stocks without futures show none."}
          {board && board.failed && Object.keys(board.failed).length ? ` Not read just now: ${Object.keys(board.failed).join(", ")}.` : ""}
        </p>
      </div>
    </TickContext.Provider>
  );
}
