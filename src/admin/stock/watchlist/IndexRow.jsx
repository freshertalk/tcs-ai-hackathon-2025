// One row of the Watchlist's "Indices" group (29 Nov 2026, the owner: "these are indices only … remove the columns not required
// and add other required ones"). An index has no circuit, volume, delivery or open interest; it has the day, the 52-week range,
// the week's, month's and year's move, its 50- and 200-day averages, RSI and the desk's daily reading. India VIX gets no bullish
// or bearish: it measures how wide a swing the market expects, not which way. Reads only.

import React from "react";
import { adminPath } from "../../paths";
import { useTick } from "../analyzer/liveTicks";
import { radarLabel } from "../analyzer/radar";
import { num as figure, pct, signed, tone } from "../analyzer/format";

export const INDEX_COLUMNS = [
  ["symbol", "Index"],
  ["last", "LTP"],
  ["changePct", "Change"],
  ["open", "Open / last close"],
  ["range", "Day high / low"],
  ["fromHigh", "52W high / low"],
  ["ret1w", "1 week"],
  ["ret1m", "1 month"],
  ["ret1y", "1 year"],
  ["vs200", "50 / 200 day avg"],
  ["rsi", "RSI"],
  ["score", "DrishtiAI"],
];

const isNum = (x) => typeof x === "number" && Number.isFinite(x);
const away = (last, avg) => (isNum(last) && avg ? ((last - avg) / avg) * 100 : null);

/** The page's figures, with the ones only an index has. */
export function indexFigures(row, tick, nifty, figuresOf) {
  const f = figuresOf(row, tick, row.desk === false ? null : nifty);
  const d = row.daily || {};
  return {
    ...f,
    symbol: row.name || row.symbol,
    ret1w: isNum(d.ret1w) ? d.ret1w : null,
    ret1m: isNum(d.ret1m) ? d.ret1m : null,
    ret1y: isNum(d.ret1y) ? d.ret1y : null,
    dma50: isNum(d.dma50) ? d.dma50 : null,
    dma200: isNum(d.dma200) ? d.dma200 : null,
    vs50: away(f.last, d.dma50),
    vs200: away(f.last, d.dma200),
  };
}

/** Where the expected swing stands, in words. */
export const fearWord = (vix) => (!isNum(vix) ? "" : vix < 13 ? "Calm" : vix < 18 ? "Normal" : "Nervous");

const Cell = ({ label, className = "", children }) => (
  <td data-label={label} className={className}>
    {children}
  </td>
);

const Move = ({ label, value }) => (
  <Cell label={label} className={`is-${tone(value)}`}>
    <span>{pct(value)}</span>
  </Cell>
);

export default function IndexRow({ row, nifty, drag = null, figuresOf }) {
  const tick = useTick(row.symbol);
  const f = indexFigures(row, tick, nifty, figuresOf);
  const d = row.daily || {};
  const vix = row.symbol === "INDIA VIX";
  // the rupee is quoted to a quarter of a paisa
  const price = (x) => (row.symbol === "USDINR FUT" && isNum(x) ? x.toFixed(4) : figure(x));
  const today = radarLabel(f.today);
  const name = row.name || row.symbol;
  const contract = row.contract ? row.contract.replace(/^[A-Z]+:/, "") : "";
  const at = isNum(f.last) && isNum(f.high) && isNum(f.low) && f.high > f.low ? Math.min(100, Math.max(0, ((f.last - f.low) / (f.high - f.low)) * 100)) : null;
  return (
    <tr className={drag && drag.dragging ? "is-dragging" : ""} {...(drag ? { "data-drag": "row", "data-drag-id": row.symbol } : {})}>
      <th scope="row" className="wb-stock">
        {drag ? (
          <button type="button" className="wb-grip" onPointerDown={drag.onPointerDown} onKeyDown={drag.onKeyDown} aria-label={`Move ${name}: drag, or use the up and down arrow keys`}>
            <i aria-hidden="true" />
          </button>
        ) : (
          <span className="wb-grip is-none" aria-hidden="true" />
        )}
        <span>
          <b>{name}</b>
          <small>{contract ? `${row.section} · ${contract}` : row.quote ? row.section : `${row.section} · no quote`}</small>
        </span>
      </th>
      <Cell label="LTP" className="wb-ltp">
        <b>{price(f.last)}</b>
      </Cell>
      <Cell label="Change" className={`is-${tone(f.change)}`}>
        <b>{row.symbol === "USDINR FUT" && isNum(f.change) ? `${f.change >= 0 ? "+" : ""}${f.change.toFixed(4)}` : signed(f.change)}</b>
        <small>{pct(f.changePct)}</small>
      </Cell>
      <Cell label="Open / last close">
        <span>{price(f.open)}</span>
        <small>{price(f.prevClose)}</small>
      </Cell>
      <Cell label="Day high / low">
        <span>{price(f.high)}</span>
        <span>{price(f.low)}</span>
        {at !== null && (
          <i className="wb-meter" aria-hidden="true">
            <i style={{ left: `${at}%` }} />
          </i>
        )}
      </Cell>
      <Cell label="52W high / low">
        {isNum(f.high52) ? (
          <>
            <span>
              {figure(f.high52)} <em className={`is-${tone(f.fromHigh)}`}>{pct(f.fromHigh, 1)}</em>
            </span>
            <span>
              {figure(f.low52)} <em className={`is-${tone(f.fromLow)}`}>{pct(f.fromLow, 1)}</em>
            </span>
          </>
        ) : (
          "—"
        )}
      </Cell>
      <Move label="1 week" value={f.ret1w} />
      <Move label="1 month" value={f.ret1m} />
      <Move label="1 year" value={f.ret1y} />
      <Cell label="50 / 200 day avg">
        {[
          [f.dma50, f.vs50],
          [f.dma200, f.vs200],
        ].map(([avg, gap], i) => (
          <span key={i} data-tip={`${i ? "200" : "50"}-day average, and how far the price is above (+) or below (−) it.`}>
            {price(avg)} <em className={`is-${tone(gap)}`}>{isNum(gap) ? pct(gap, 1) : ""}</em>
          </span>
        ))}
      </Cell>
      <Cell label="RSI" className={isNum(f.rsi) ? (f.rsi >= 70 ? "wb-rsi is-hot" : f.rsi <= 30 ? "wb-rsi is-cold" : "wb-rsi") : ""}>
        <b>{isNum(f.rsi) ? f.rsi.toFixed(1) : "—"}</b>
      </Cell>
      <Cell label="DrishtiAI" className="wb-view">
        {vix && isNum(f.last) ? (
          <>
            <span className="wb-chip" data-tip="India VIX is the swing the options market expects over the next 30 days, as a yearly percentage. Under 13 is calm, 18 and above nervous. It says nothing about direction.">
              {fearWord(f.last)}
            </span>
            <small>fear gauge</small>
          </>
        ) : f.view && !vix ? (
          <>
            <span className={`wb-chip is-${f.view}`} data-tip={`The desk's daily technical score ${isNum(f.score) ? signed(f.score, 0) : "—"} of ±100${d.label ? ` (${d.label})` : ""}, checked against how it trades today. A reading, not advice.`}>
              {f.view === "bullish" ? "▲ Bullish" : f.view === "bearish" ? "▼ Bearish" : "● Neutral"}
            </span>
            <small>
              {isNum(f.score) ? `score ${signed(f.score, 0)}` : ""}
              {today ? ` · ${today} today` : ""}
            </small>
          </>
        ) : (
          <small>{row.pending ? "reading…" : "—"}</small>
        )}
      </Cell>
      <td className="wb-acts">
        {row.desk && (
          <a className="wb-desk" href={`${adminPath("/stock-report")}?s=${encodeURIComponent(row.symbol)}`} target="_blank" rel="noopener noreferrer" aria-label={`Open ${name} on the Desk in a new tab`}>
            Desk
          </a>
        )}
      </td>
    </tr>
  );
}
