// Key levels, in ONE view, right under the decision row (27 Dec 2026, the owner: "display Supports, resistance, Pivots,
// RSI, VWAP, circuit limits etc upfront at best place in one view"). Two things a trader looks for before pressing:
//
//   the readings   RSI (5-minute and daily), VWAP and where the price stands against it, the usual day's range (ATR)
//                  and how much of it today has used, the order book's waiting buy and sell, the circuit limits
//   the ladder     every level around the price — pivots and the central pivot range, supports and resistances with
//                  their touches, yesterday's high, low and close, today's high and low, VWAP, the opening range, the
//                  20/50/200-day averages, the year's high and low, the circuit limits — NEAREST FIRST, above the price
//                  on one side and below it on the other, each with its distance
//
// Nothing here is fetched: the Desk already holds the analysis, the desk verdict (its ladder is built on the server from
// Zerodha's quote and candles) and the live quote. Distances are measured from the price as it ticks. No AI, no order.
import React, { useMemo, useState } from "react";
import { compact, inr, isNum, num, pct } from "./format";
import { LevelRail } from "../../motion/Rail";

const first = (...xs) => xs.find(isNum);
const away = (level, price) => (isNum(level) && isNum(price) && price > 0 ? ((level - price) / price) * 100 : null);
export const rsiWord = (r) => (!isNum(r) ? "" : r >= 70 ? "stretched up" : r <= 30 ? "stretched down" : r >= 55 ? "firm" : r <= 45 ? "soft" : "mid-range");
const KIND_WORD = { pivot: "pivot", resistance: "resistance", support: "support", ref: "today / yesterday", ma: "average", circuit: "circuit limit", options: "open interest" };

/**
 * Every level the Desk knows for this stock, as [{ label, price, kind }]: the desk verdict's ladder when there is one
 * (it holds them all), otherwise the same levels from the daily analysis and the quote.
 */
export function levelsOf({ a, v, quote, high, low, prevClose }) {
  const out = [];
  const add = (label, price, kind, chance = null, held = null) => {
    if (isNum(price) && price > 0) out.push({ label, price, kind, chance, held });
  };
  if (v && v.available && Array.isArray(v.ladder) && v.ladder.length) {
    v.ladder.forEach((r) => r.kind !== "price" && add(r.label, r.price, r.kind, r.chance, r.held));
    return out;
  }
  const lv = (a && a.levels) || {};
  const p = lv.pivots || {};
  [["R3", p.r3], ["R2", p.r2], ["R1", p.r1], ["Pivot", p.p], ["S1", p.s1], ["S2", p.s2], ["S3", p.s3], ["CPR top", p.cprTop], ["CPR bottom", p.cprBottom]].forEach(([k, x]) => add(k, x, "pivot"));
  (lv.resistances || []).forEach((x) => add(`Resistance (${x.touches}×)`, x.price, "resistance"));
  (lv.supports || []).forEach((x) => add(`Support (${x.touches}×)`, x.price, "support"));
  const w = lv.week52 || {};
  add("52-week high", w.high, "resistance");
  add("52-week low", w.low, "support");
  add("Previous close", prevClose, "ref");
  add("Day high", high, "ref");
  add("Day low", low, "ref");
  if (quote) {
    add("VWAP", quote.avgPrice, "ref");
    add("Upper circuit", quote.upperCircuit, "circuit");
    add("Lower circuit", quote.lowerCircuit, "circuit");
  }
  const ma = lv.movingAverages || {};
  add("20 EMA", ma.ema20, "ma");
  add("50 EMA", ma.ema50, "ma");
  add("200 EMA", ma.ema200, "ma");
  return out;
}

/**
 * The ladder around a price: levels above it (nearest first) and below it (nearest first). Levels within one paisa in
 * a thousand of each other are one rung with both names; a level AT the price goes to neither side.
 */
export function ladderOf(levels, price) {
  if (!isNum(price) || price <= 0) return { above: [], below: [], at: [] };
  const sorted = [...levels].filter((l) => isNum(l.price) && l.price > 0).sort((x, y) => x.price - y.price);
  const rungs = [];
  for (const l of sorted) {
    const last = rungs[rungs.length - 1];
    if (last && Math.abs(l.price - last.price) / price < 0.0001) {
      if (!last.labels.includes(l.label)) last.labels.push(l.label);
      if (!last.kinds.includes(l.kind)) last.kinds.push(l.kind);
      if (l.held && !last.held) last.held = l.held;
    } else rungs.push({ price: l.price, labels: [l.label], kinds: [l.kind], chance: isNum(l.chance) ? l.chance : null, held: l.held || null });
  }
  const withAway = rungs.map((r) => ({ ...r, awayPct: away(r.price, price) }));
  const near = (r) => Math.abs(r.awayPct) < 0.005;
  return {
    above: withAway.filter((r) => r.price > price && !near(r)),
    below: withAway.filter((r) => r.price < price && !near(r)).reverse(),
    at: withAway.filter(near),
  };
}

function Gauge({ k, v, note, tone = "", tip }) {
  return (
    <div className="kl__g" data-tip={tip}>
      <dt>{k}</dt>
      <dd className={tone ? `is-${tone}` : ""}>{v}</dd>
      {note ? <dd className="dd-sub"><small>{note}</small></dd> : null}
    </div>
  );
}

function Side({ title, rows, empty, side }) {
  const odds = rows.some((r) => isNum(r.chance));
  return (
    <section className={`kl__side kl__side--${side}${odds ? " has-odds" : ""}`} aria-label={title}>
      <h4>
        {title}
        {odds ? <span>chance today</span> : null}
      </h4>
      {rows.length === 0 ? (
        <p className="kl__none">{empty}</p>
      ) : (
        <ol>
          {rows.map((r) => (
            <li key={`${r.price}-${r.labels[0]}`} className={`kl__row is-${r.kinds[0]}`}>
              <span className="kl__name">
                {r.labels.join(" · ")}
                <span className="adm-sr"> ({KIND_WORD[r.kinds[0]] || r.kinds[0]})</span>
                {r.held ? <small data-tip={`Of ${r.held.n} times the price came to a level of this kind (${r.held.own ? "in this stock" : "in all stocks"}), it turned back ${r.held.pct}%. Where it stopped, not whether a trade there paid.`}> held {r.held.pct}%</small> : null}
              </span>
              <b>{inr(r.price)}</b>
              <em>{pct(r.awayPct)}</em>
              {odds ? <i data-tip="How often a level this far is reached before the close, from this stock's usual movement at this time of day.">{isNum(r.chance) ? `${r.chance}%` : ""}</i> : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

const SHOWN = 6;

export default function KeyLevels({ symbol, a, v, quote, price, prevClose, high, low, onAll }) {
  const [all, setAll] = useState(false);
  const ok = Boolean(v && v.available);
  const day = ok && v.day && v.day.available ? v.day.movement || {} : {};
  const base = (ok && v.movement) || {};
  const ind = (a && a.indicators) || {};
  const lv = (a && a.levels) || {};

  const levels = useMemo(() => levelsOf({ a, v, quote, high, low, prevClose }), [a, v, quote, high, low, prevClose]);
  const { above, below, at } = useMemo(() => ladderOf(levels, price), [levels, price]);

  const vwap = first(day.vwap, quote && quote.avgPrice);
  const vsVwap = away(price, vwap) === null ? null : ((price - vwap) / vwap) * 100;
  const atr = first(base.atr, lv.atr && lv.atr.value);
  const used = first(day.rangeUsedPct, base.rangeUsedPct);
  const upper = first(quote && quote.upperCircuit, ok && v.circuit ? v.circuit.upper : null);
  const lower = first(quote && quote.lowerCircuit, ok && v.circuit ? v.circuit.lower : null);
  const bids = quote && isNum(quote.buyQty) ? quote.buyQty : null;
  const asks = quote && isNum(quote.sellQty) ? quote.sellQty : null;
  const buyShare = isNum(bids) && isNum(asks) && bids + asks > 0 ? Math.round((bids / (bids + asks)) * 100) : null;
  const rsi5 = isNum(day.rsi5) ? day.rsi5 : null;
  const rsiD = isNum(ind.rsi14) ? ind.rsi14 : null;
  const rsiTone = (r) => (!isNum(r) ? "" : r >= 70 || r <= 30 ? "warn" : r >= 55 ? "up" : r <= 45 ? "down" : "");
  const forming = day.orSet === false && isNum(day.orHigh);

  const up = above[0] || null;
  const down = below[0] || null;
  const more = Math.max(0, above.length - SHOWN) + Math.max(0, below.length - SHOWN);
  const cut = (rows) => (all ? rows : rows.slice(0, SHOWN));

  return (
    <section className="an-card kl" aria-label="Key levels">
      <header className="kl__head">
        <div>
          <h3>Key levels</h3>
          <p className="kl__sum">
            {symbol} at <b>{inr(price)}</b>
            {up ? (
              <>
                {" "}
                · next above: <b>{up.labels[0]}</b> {inr(up.price)} ({pct(up.awayPct)})
              </>
            ) : null}
            {down ? (
              <>
                {" "}
                · next below: <b>{down.labels[0]}</b> {inr(down.price)} ({pct(down.awayPct)})
              </>
            ) : null}
            {at.length ? <> · standing on {at.map((r) => r.labels.join(" · ")).join(", ")}</> : null}
          </p>
        </div>
        {onAll ? (
          <button type="button" className="kl__all" onClick={onAll} data-tip="Open the levels tab: how each level is calculated, and the averages.">
            How they are made
          </button>
        ) : null}
      </header>

      {/* 27 Dec 2026: where the price stands between the nearest level below and above, moving with every tick */}
      <LevelRail price={price} below={down} above={up} low={low} high={high} vwap={vwap} />

      <div className="kl__grid">
        <dl className="kl__gauges" aria-label="Readings">
          <Gauge k="RSI 5-min" tip="Strength of the last hour’s moves on 5-minute bars, 0 to 100 (14 bars, Wilder). Over 70 is stretched up, under 30 stretched down. Shown while the market is open." v={isNum(rsi5) ? num(rsi5, 0) : "—"} note={isNum(rsi5) ? rsiWord(rsi5) : ok && v.day && v.day.available ? "not enough bars yet" : "in market hours"} tone={rsiTone(rsi5)} />
          <Gauge k="RSI daily" tip="The same measure on daily bars (14 sessions, Wilder)." v={isNum(rsiD) ? num(rsiD, 0) : "—"} note={rsiWord(rsiD)} tone={rsiTone(rsiD)} />
          <Gauge k="VWAP" tip="The average price of every share traded today, weighted by volume — the exchange’s own figure from Zerodha. Above it, buyers are ahead." v={isNum(vwap) ? inr(vwap) : "—"} note={isNum(vsVwap) ? `price ${pct(vsVwap)}` : "after the open"} tone={isNum(vsVwap) ? (vsVwap > 0 ? "up" : vsVwap < 0 ? "down" : "") : ""} />
          <Gauge k="Usual range (ATR)" tip="The stock’s usual high-to-low range in a day, from the last 14 completed sessions, and how much of it today has already used." v={isNum(atr) ? inr(atr) : "—"} note={isNum(used) ? `${used}% used today` : ""} tone={isNum(used) && used >= 100 ? "warn" : ""} />
          <Gauge k="Waiting to buy" tip={`Of all the shares waiting in the order book now, the part waiting to buy.${buyShare === null ? "" : ` ${compact(bids)} to buy, ${compact(asks)} to sell.`}`} v={buyShare === null ? "—" : `${buyShare}%`} note={buyShare === null ? "in market hours" : `${100 - buyShare}% to sell`} tone={buyShare === null ? "" : buyShare >= 55 ? "up" : buyShare <= 45 ? "down" : ""} />
          <Gauge k="Circuit limits" tip="The exchange’s lowest and highest allowed price today. An order beyond them is refused, and a stock locked at one cannot be exited that way." v={isNum(lower) && isNum(upper) ? `${num(lower)} – ${num(upper)}` : "—"} note={isNum(lower) && isNum(upper) && isNum(price) ? `${pct(away(lower, price), 1)} / ${pct(away(upper, price), 1)}` : ""} />
        </dl>

        <Side side="above" title="Above the price" rows={cut(above)} empty="No level above: the price is at the top of everything the desk tracks." />
        <Side side="below" title="Below the price" rows={cut(below)} empty="No level below: the price is under everything the desk tracks." />
      </div>

      <footer className="kl__foot">
        {more > 0 || all ? (
          <button type="button" className="kl__more" aria-expanded={all} onClick={() => setAll((x) => !x)}>
            {all ? "Nearest levels only" : `Show all ${above.length + below.length} levels`}
          </button>
        ) : null}
        <span>
          Nearest first. Pivots are from the last completed session{lv.pivots && lv.pivots.basedOn ? ` (${String(lv.pivots.basedOn).slice(0, 10)})` : ""}
          {forming ? "; the opening range joins the ladder at 9:30, when it is complete" : ""}.
          {above.concat(below).some((r) => isNum(r.chance)) ? " A level is a place to decide at, not a wall: over 60 sessions, prices turned at them no more often than at a price picked at random." : ""}
        </span>
      </footer>
    </section>
  );
}
