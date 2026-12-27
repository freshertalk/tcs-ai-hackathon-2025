// Two live rails for the Desk (27 Dec 2026). Plain elements and CSS, no canvas:
//
//   LevelRail     in Key levels: the gap between the nearest level below the price and the nearest above it, with
//                 today's range shaded, VWAP as a tick and the live price as a marker
//   PlanTracker   in the trade plan: stop – entry – target, with the live price and where it stands in R
//
// The marker is placed at the true price AT ONCE (no easing). The only motion is a streak from where it was, which
// fades by itself: an animation of opacity alone, invisible at rest, so with motion off there is simply no streak.
// Markers move by `transform` only, so a tick costs no layout.

import React, { useRef } from "react";
import { inr, isNum, num } from "../stock/analyzer/format";
import { useTick } from "../stock/analyzer/liveTicks";
import "./motion.css";

const clamp01 = (x) => Math.max(0, Math.min(1, x));
/** Where `v` sits between lo and hi, 0…1 (clamped), or null when the span is not a span. */
export const fracOf = (v, lo, hi) => (isNum(v) && isNum(lo) && isNum(hi) && hi > lo ? clamp01((v - lo) / (hi - lo)) : null);
const pc = (f) => `${Math.round(f * 10000) / 100}%`;
const at = (f) => ({ transform: `translateX(${pc(f)})` });
/** A stretch of the rail from `from`, `width` long (both 0…1): moved and scaled, never laid out again. */
const span = (from, width) => ({ transform: `translateX(${pc(from)}) scaleX(${Math.round(Math.max(0.002, width) * 10000) / 10000})` });

/**
 * The streak of the last move, kept across re-renders: { from, to, id } changes only when the place changes.
 * (Written during render on purpose: the same place twice leaves it alone, so it is safe to render twice.)
 */
function useMove(f) {
  const ref = useRef({ from: f, to: f, id: 0 });
  if (isNum(f) && f !== ref.current.to) ref.current = { from: isNum(ref.current.to) ? ref.current.to : f, to: f, id: ref.current.id + 1 };
  return ref.current;
}

function Streak({ move }) {
  if (!move.id || !isNum(move.from) || move.from === move.to) return null;
  const lo = Math.min(move.from, move.to);
  const w = Math.abs(move.to - move.from);
  return <i key={move.id} className={`mo-rail__trail is-${move.to > move.from ? "up" : "down"}`} style={span(lo, w)} aria-hidden="true" />;
}

/* ------------------------------------------------------------------------------------------ key levels */

/**
 * The rail's figures. `below` and `above` are the nearest rungs ({ price, labels }); without one of them the day's
 * low or high stands in. Returns null when the price has no span to sit in.
 */
export function railOf({ price, below, above, low, high, vwap }) {
  if (!isNum(price) || price <= 0) return null;
  const lo = below && isNum(below.price) && below.price < price ? { price: below.price, name: below.labels.join(" · ") } : isNum(low) && low < price ? { price: low, name: "Day low" } : null;
  const hi = above && isNum(above.price) && above.price > price ? { price: above.price, name: above.labels.join(" · ") } : isNum(high) && high > price ? { price: high, name: "Day high" } : null;
  if (!lo || !hi) return null;
  const f = fracOf(price, lo.price, hi.price);
  const dayLo = isNum(low) && isNum(high) && high > low ? fracOf(Math.max(low, lo.price), lo.price, hi.price) : null;
  const dayHi = dayLo === null ? null : fracOf(Math.min(high, hi.price), lo.price, hi.price);
  const band = dayLo !== null && dayHi !== null && dayHi > dayLo ? { from: dayLo, width: dayHi - dayLo } : null;
  const vw = isNum(vwap) && vwap > lo.price && vwap < hi.price ? fracOf(vwap, lo.price, hi.price) : null;
  return { lo, hi, f, band, vwap: vw, pct: Math.round(f * 100) };
}

export function LevelRail({ price, below, above, low, high, vwap }) {
  const r = railOf({ price, below, above, low, high, vwap });
  const move = useMove(r ? r.f : null);
  if (!r) return null;
  const words = `The price ${inr(price)} is ${r.pct}% of the way from ${r.lo.name} (${inr(r.lo.price)}) up to ${r.hi.name} (${inr(r.hi.price)}).${r.band && isNum(low) && isNum(high) ? ` Today's range ${inr(low)} to ${inr(high)}.` : ""}${isNum(vwap) ? ` VWAP ${inr(vwap)}.` : ""}`;
  return (
    <div className="mo-rail" data-tip="Where the price stands between the nearest level below it and the nearest above it. It moves with every tick.">
      <div className="mo-rail__track" role="img" aria-label={words}>
        <div className="mo-rail__in">
          {r.band ? <i className="mo-rail__day" style={span(r.band.from, r.band.width)} /> : null}
          {r.vwap !== null ? (
            <i className="mo-rail__lay" style={at(r.vwap)}>
              <b className="mo-rail__vwap" />
            </i>
          ) : null}
          <Streak move={move} />
          <i className="mo-rail__lay" style={at(r.f)}>
            <b className="mo-rail__now" />
          </i>
        </div>
      </div>
      <p className="mo-rail__ends">
        <span>
          {r.lo.name} <b>{inr(r.lo.price)}</b>
        </span>
        <span className="mo-rail__mid">
          <b>{r.pct}%</b> of the way up
        </span>
        <span>
          {r.hi.name} <b>{inr(r.hi.price)}</b>
        </span>
      </p>
      {r.band || r.vwap !== null ? (
        <p className="mo-key">
          {r.band ? (
            <span>
              <i className="mo-key__sw is-day" aria-hidden="true" />
              Today’s range
            </span>
          ) : null}
          {r.vwap !== null ? (
            <span>
              <i className="mo-key__sw is-vwap" aria-hidden="true" />
              VWAP {inr(vwap)}
            </span>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------ trade plan */

/**
 * Where the price stands on a plan, measured in R (the plan's risk: entry to stop) from the entry, positive toward the
 * target. @returns { r, f, marks: { stop, entry, target } (0…1 on the track), word } or null
 */
export function planNow(plan, price) {
  if (!plan || !isNum(plan.entry) || !isNum(plan.stop) || !isNum(plan.target) || plan.entry === plan.stop) return null;
  const dir = plan.target >= plan.entry ? 1 : -1;
  const risk = Math.abs(plan.entry - plan.stop);
  const lo = Math.min(plan.stop, plan.target);
  const hi = Math.max(plan.stop, plan.target);
  const pad = (hi - lo) * 0.12;
  const marks = { stop: fracOf(plan.stop, lo - pad, hi + pad), entry: fracOf(plan.entry, lo - pad, hi + pad), target: fracOf(plan.target, lo - pad, hi + pad) };
  if (!isNum(price) || price <= 0) return { r: null, f: null, marks, word: "" };
  const r = Math.round(((dir * (price - plan.entry)) / risk) * 100) / 100;
  const full = Math.round((Math.abs(plan.target - plan.entry) / risk) * 100) / 100;
  const word = r <= -1 ? "at or past the stop" : r >= full ? "at or past the target" : r === 0 ? "at the entry" : r > 0 ? `${num(r, 2)} R toward the target` : `${num(-r, 2)} R toward the stop`;
  return { r, f: fracOf(price, lo - pad, hi + pad), marks, word };
}

export function PlanTracker({ symbol, plan, last = null }) {
  const tick = useTick(symbol);
  const price = tick && isNum(tick.last) && tick.last > 0 ? tick.last : last;
  const p = planNow(plan, price);
  const move = useMove(p ? p.f : null);
  if (!p) return null;
  const long = plan.target >= plan.entry;
  const zone = (a, b) => span(Math.min(a, b), Math.abs(b - a));
  const names = long ? ["Stop", "Entry", "Target"] : ["Target", "Entry", "Stop"];
  const prices = long ? [plan.stop, plan.entry, plan.target] : [plan.target, plan.entry, plan.stop];
  const words = `Plan track: stop ${inr(plan.stop)}, entry ${inr(plan.entry)}, target ${inr(plan.target)}.${isNum(price) ? ` The price now, ${inr(price)}, is ${p.word}.` : ""}`;
  return (
    <div className="mo-rail mo-rail--plan">
      <div className="mo-rail__track" role="img" aria-label={words}>
        <div className="mo-rail__in">
          <i className="mo-rail__zone is-down" style={zone(p.marks.stop, p.marks.entry)} />
          <i className="mo-rail__zone is-up" style={zone(p.marks.entry, p.marks.target)} />
          {["stop", "entry", "target"].map((k) => (
            <i key={k} className="mo-rail__lay" style={at(p.marks[k])}>
              <b className={`mo-rail__mark is-${k}`} />
            </i>
          ))}
          <Streak move={move} />
          {p.f !== null ? (
            <i className="mo-rail__lay" style={at(p.f)}>
              <b className="mo-rail__now" />
            </i>
          ) : null}
        </div>
      </div>
      <p className="mo-rail__ends">
        {names.map((n, i) => (
          <span key={n} className={`is-${n.toLowerCase()}`}>
            {n} <b>{inr(prices[i])}</b>
          </span>
        ))}
      </p>
      {isNum(price) && p.word ? (
        <p className="mo-rail__say" data-tip="R is the plan’s risk: the distance from the entry to the stop. This is where the price is now, measured in R from the entry.">
          Price now <b>{inr(price)}</b>: {p.word}.
        </p>
      ) : null}
    </div>
  );
}
