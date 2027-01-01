// The group as a skyline, in 3D (27 Dec 2026) — on the Watchlist, above the table.
//
// One tower per stock, in the table's own order: a stock that is up today stands above the ground line, one that is
// down hangs below it, and the height is today's change in percent (the tallest tower is the biggest move in the
// group). The figures under each tower are plain text and change the moment the once-a-second snapshot does; the
// towers are redrawn in the same instant. A faint outline of the last height fades away: that is the only motion.
//
// Nothing is fetched: it reads the rows the table already holds. Each tower is a link to the stock's Desk.

import React, { useCallback, useRef, useState } from "react";
import LiveCanvas from "./LiveCanvas";
import { canvasOk, clock, fade } from "./engine";
import { box, camera, mix, rgba, trace } from "./scene3d";
import { inr, isNum, pct } from "../stock/analyzer/format";
import "./motion.css";

const CELL = 84; // the least width of one tower's plot, so its symbol fits under it
const CELL_WIDE = 116; // … for long names (indices)
export const ROW_H = 128; // one street: the towers' space and the two lines of text under them
const GROUND = 46; // the ground line, from the top of a street
const TALL = 32; // pixels of the tallest tower, above or below the ground
const TRAIL_MS = 500;
const KEY = "wb.skyline";
export const STREETS = 2; // at most two streets, so the table under it stays near the top of the page

/** How many towers fit in one street. */
export const colsFor = (width, wide = false) => Math.max(1, Math.floor((width > 0 ? width : 0) / (wide ? CELL_WIDE : CELL)));

/** The scale: the biggest move in the group, never under 1% (so a quiet day does not look like a storm). */
export const scaleOf = (items) => Math.max(1, ...items.map((x) => (isNum(x.changePct) ? Math.abs(x.changePct) : 0)));

/**
 * The towers that are drawn: all of them when they fit in `cap` plots; otherwise the `cap` biggest moves of the day
 * (up or down), still in the table's order. A stock with no price yet is the first to be left out.
 */
export function pickTowers(items, cap) {
  if (!(cap > 0) || items.length <= cap) return items;
  const size = (x) => (isNum(x.changePct) ? Math.abs(x.changePct) : -1);
  const keep = new Set(
    items
      .map((x, i) => [size(x), i])
      .sort((a, b) => b[0] - a[0] || a[1] - b[1])
      .slice(0, cap)
      .map(([, i]) => i)
  );
  return items.filter((_, i) => keep.has(i));
}

/** A tower's height in pixels: positive up, negative down. A move too small to see still shows as a 2-pixel slab. */
export function heightOf(changePct, scale) {
  if (!isNum(changePct) || changePct === 0) return 0;
  const h = (changePct / scale) * TALL;
  return Math.abs(h) < 2 ? Math.sign(h) * 2 : h;
}

function startOpen() {
  try {
    const saved = window.localStorage.getItem(KEY);
    if (saved === "1" || saved === "0") return saved === "1";
    return typeof window.matchMedia === "function" && window.matchMedia("(min-width: 1024px)").matches;
  } catch (_) {
    return false;
  }
}

/** Draw every street. Returns true while the outlines of the last heights are still fading. */
export function drawSkyline(ctx, view, m) {
  const { width: W, colors: c, now, trails, level } = view;
  const { items, cols, scale, ghost } = m;
  if (!items.length || !(W > 0)) return false;
  const cw = W / cols;
  const tw = Math.min(30, cw * 0.44);
  const rows = Math.ceil(items.length / cols);
  const dark = [0, 0, 0];
  const left = trails && ghost ? fade(ghost.at, now, TRAIL_MS) : 0;
  ctx.lineWidth = 1;
  for (let r = 0; r < rows; r += 1) {
    // depth runs up and to the right (the look of a drawn city); 1 unit of depth = 1 tower's footprint
    const cam = camera({ cx: 0, baseY: r * ROW_H + GROUND, unitX: 1, unitY: 1, rise: 5, leanX: 6 });
    // the ground: a thin slab across the street
    trace(ctx, [
      [0, cam.baseY],
      [W, cam.baseY],
      [W, cam.baseY - 5],
      [6, cam.baseY - 5],
    ]);
    ctx.fillStyle = rgba(c.surface2, 1);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, cam.baseY + 0.5);
    ctx.lineTo(W, cam.baseY + 0.5);
    ctx.strokeStyle = rgba(c.line2, 1);
    ctx.stroke();
    for (let k = 0; k < cols; k += 1) {
      const it = items[r * cols + k];
      if (!it) break;
      const x = k * cw + (cw - tw) / 2 - 3;
      const h = heightOf(it.changePct, scale);
      if (h === 0) {
        // no change (or no price yet): a flat mark on the ground, nothing more
        ctx.fillStyle = rgba(c.ink3, 0.55);
        ctx.fillRect(x, cam.baseY - 1, tw, 2);
      } else {
        const base = h > 0 ? c.up : c.down;
        const faces = box(cam, { x, w: tw, z: 0, d: level >= 2 ? 0 : 1, h });
        if (h < 0 && level < 2) {
          // a tower that hangs: its lid lies in the ground, seen from above
          const lid = box(cam, { x, w: tw, z: 0, d: 1, h: 0.0001 }).top;
          if (lid) {
            trace(ctx, lid);
            ctx.fillStyle = rgba(mix(base, dark, 0.45), 1);
            ctx.fill();
          }
        }
        if (faces.side) {
          trace(ctx, faces.side);
          ctx.fillStyle = rgba(mix(base, dark, 0.3), 1);
          ctx.fill();
        }
        trace(ctx, faces.front);
        ctx.fillStyle = rgba(base, 1);
        ctx.fill();
        if (faces.top) {
          trace(ctx, faces.top);
          ctx.fillStyle = rgba(mix(base, c.surface, 0.4), 1);
          ctx.fill();
        }
      }
      if (left > 0 && ghost.h[it.symbol] !== undefined && Math.abs(ghost.h[it.symbol] - h) >= 0.5) {
        trace(ctx, box(cam, { x, w: tw, z: 0, d: 0, h: ghost.h[it.symbol] }).front);
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = rgba(c.ink3, 0.9 * left);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }
  return left > 0;
}

/** The picture in words. */
export function skylineLabel(items, scale) {
  const known = items.filter((x) => isNum(x.changePct));
  if (!known.length) return "This group in 3D: no prices yet.";
  const up = known.filter((x) => x.changePct > 0).length;
  const down = known.filter((x) => x.changePct < 0).length;
  const top = known.reduce((a, b) => (b.changePct > a.changePct ? b : a));
  const low = known.reduce((a, b) => (b.changePct < a.changePct ? b : a));
  return `This group as towers, tallest move ${scale.toFixed(2)}%: ${up} up, ${down} down. Most up: ${top.symbol} ${pct(top.changePct)}. Most down: ${low.symbol} ${pct(low.changePct)}. Every figure is in the list under the towers and in the table.`;
}

/**
 * @param items   [{ symbol, changePct, last }] in the order shown
 * @param hrefOf  (symbol) → the stock's Desk address, or null when a tower is not a link (indices)
 * @param wide    long names: fewer, wider plots
 * @param title   the heading; `what` says what the towers are, for a screen reader
 * @param bare    always open, without its own heading (it stands in a card that has one)
 */
export default function Skyline({ items: all = [], hrefOf = null, wide = false, title = "Today in 3D", what = "This group in 3D", bare = false }) {
  const [open, setOpen] = useState(() => bare || startOpen());
  const [cols, setCols] = useState(() => colsFor(typeof window !== "undefined" ? Math.min(window.innerWidth || 0, 1400) - 40 : 0, wide));
  const mem = useRef({ items: [], cols: 1, scale: 1, ghost: null, last: "", rev: 0 });
  const m = mem.current;
  // the whole group is counted in the header; the towers are the ones that fit in two streets
  const items = pickTowers(all, cols * STREETS);
  const scale = scaleOf(items);
  // one string that changes when any tower would: the order, a height, or the street length
  const sig = `${cols}|${scale}|${items.map((x) => `${x.symbol}:${isNum(x.changePct) ? Math.round(x.changePct * 100) : "-"}`).join(",")}`;
  if (sig !== m.last) {
    const was = {};
    for (const x of m.items) was[x.symbol] = heightOf(x.changePct, m.scale);
    Object.assign(m, { ghost: m.items.length ? { h: was, at: clock() } : null, items, cols, scale, last: sig, rev: m.rev + 1 });
  }
  const draw = useCallback((ctx, view) => drawSkyline(ctx, view, mem.current), []);
  const size = useCallback((w) => setCols(colsFor(w, wide)), [wide]);
  const fold = () => {
    const next = !open;
    setOpen(next);
    try {
      window.localStorage.setItem(KEY, next ? "1" : "0");
    } catch (_) {
      /* the choice simply is not remembered */
    }
  };
  if (!canvasOk() || items.length === 0) return null;
  const known = all.filter((x) => isNum(x.changePct));
  const up = known.filter((x) => x.changePct > 0).length;
  const down = known.filter((x) => x.changePct < 0).length;
  return (
    <section className="mo-sky" aria-label={what}>
      {!bare && (
      <header className="mo-sky__head">
        <h4>{title}</h4>
        <span className="mo-sky__sum">
          <b className="is-up">{up} up</b> · <b className="is-down">{down} down</b> · tallest tower {scale.toFixed(2)}%{open && items.length < all.length ? ` · the ${items.length} biggest moves of ${all.length}` : ""}
        </span>
        <button type="button" className="mo-sky__fold" aria-expanded={open} onClick={fold}>
          {open ? "Hide" : "Show"}
        </button>
      </header>
      )}
      {open ? (
        <div className="mo-sky__city" style={{ "--mo-cols": cols, "--mo-row": `${ROW_H}px` }}>
          {/* a new layout of streets is a new canvas: it measures itself afresh, also where the browser has no ResizeObserver */}
          <LiveCanvas key={`${cols}:${Math.ceil(items.length / cols)}`} className="mo-sky__canvas" draw={draw} data={m.rev} label={skylineLabel(items, scale)} onSize={size} />
          <ul className="mo-sky__grid">
            {items.map((x) => {
              const tone = !isNum(x.changePct) || x.changePct === 0 ? "flat" : x.changePct > 0 ? "up" : "down";
              const say = `${x.symbol} ${isNum(x.changePct) ? `${pct(x.changePct)} today` : "— no price yet"}${isNum(x.last) ? `, ${inr(x.last)}` : ""}`;
              const inside = (
                <>
                  <span className="mo-sky__sym">{x.symbol}</span>{" "}
                  <b className={`mo-sky__chg is-${tone}`}>{isNum(x.changePct) ? pct(x.changePct) : "—"}</b>
                </>
              );
              const href = hrefOf ? hrefOf(x.symbol) : null;
              return (
                <li key={x.symbol}>
                  {href ? (
                    <a className="mo-sky__cell" href={href} target="_blank" rel="noopener noreferrer" data-tip={`${say}. Opens the Desk.`} aria-label={`${say}. Open ${x.symbol} on the Desk.`}>
                      {inside}
                    </a>
                  ) : (
                    <span className="mo-sky__cell" tabIndex={0} data-tip={say} aria-label={say}>
                      {inside}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
