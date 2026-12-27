// The order book in 3D, over time (27 Dec 2026) — inside the Desk's order book panel, under the ladder.
//
// What you see: the five best bids (left) and offers (right) as bars, tallest = most shares waiting. The FRONT row is
// the book as it is now, drawn at its true heights the moment the tick arrives. Each row behind it is an earlier book
// (real history, a new row at most four times a second, about the last 24 changes), so a wall that is being built shows
// as a ridge that rises toward you, and a wall that was pulled as a ridge that stops.
//
// Nothing is fetched or computed on the server for this: it is the same `depth` the ladder above shows. The exact
// quantities stay in the ladder; this picture only makes the change over time visible. It predicts nothing.

import React, { useCallback, useRef } from "react";
import LiveCanvas from "./LiveCanvas";
import { canvasOk, clock, fade } from "./engine";
import { box, camera, mix, paintOrder, project, rgba, trace } from "./scene3d";
import "./motion.css";

export const ROWS = 24; // books kept: the front one is now
export const SAMPLE_MS = 250; // a new row at most four times a second
const TRAIL_MS = 450;
const LEVELS = 5;
const GAP = 0.05; // the spread, as a gap in the middle (world units; each side is 1 wide)
const COL = (1 - GAP) / LEVELS;
const BAR = COL * 0.78;

const sideOf = (rows) => Array.from({ length: LEVELS }, (_, i) => (rows && rows[i] && rows[i][1] > 0 ? rows[i][1] : 0));
/** One book as two rows of five quantities, best level first. */
export const snapOf = (depth, at) => ({ at, rowAt: at, b: sideOf(depth && depth.b), a: sideOf(depth && depth.a) });
const same = (x, y) => x.b.every((q, i) => q === y.b[i]) && x.a.every((q, i) => q === y.a[i]);

/**
 * The history, newest first. A changed book within `sampleMs` of the front row's start REPLACES the front (the front is
 * always the book as it is now); later than that it opens a new row and the oldest falls off. Pure: returns the list
 * to keep (the same list when nothing changed).
 */
export function pushSnap(list, snap, { rows = ROWS, sampleMs = SAMPLE_MS } = {}) {
  if (!list.length) return [snap];
  if (same(list[0], snap)) return list;
  if (snap.at - list[0].rowAt < sampleMs) return [{ ...snap, rowAt: list[0].rowAt }, ...list.slice(1)];
  return [snap, ...list].slice(0, rows);
}

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const n0 = (x) => Math.round(x).toLocaleString("en-IN");

/** The picture in words, for a screen reader (the ladder beside it has every figure). */
export function depthLabel(hist) {
  if (!hist.length) return "Order book depth over time: waiting for the first book.";
  const f = hist[0];
  const secs = hist.length > 1 ? Math.max(1, Math.round((f.at - hist[hist.length - 1].at) / 1000)) : 0;
  const top = Math.max(...f.b, ...f.a);
  const where = top > 0 ? (f.b.includes(top) ? "bid" : "offer") : "";
  return `Order book depth over time. Now: ${n0(sum(f.b))} shares bid and ${n0(sum(f.a))} offered at the five best prices${where ? `; the largest level is ${n0(top)} on the ${where} side` : ""}.${hist.length > 1 ? ` ${hist.length - 1} earlier book${hist.length === 2 ? "" : "s"} from the last ${secs} second${secs === 1 ? "" : "s"} stand behind it.` : ""}`;
}

/** Left edge of level i (0 = best) on one side, in world x: bids run left from the middle, offers right. */
const xOf = (bid, i, w = BAR) => (bid ? -(GAP + (i + 1) * COL) + (COL - w) / 2 : GAP + i * COL + (COL - w) / 2);

/** Draw the scene. Returns true while the trail of the last change is still fading. */
export function drawDepth(ctx, view, m) {
  const { width: W, height: H, colors: c, now, trails, level } = view;
  const hist = level >= 2 ? m.hist.slice(0, 8) : m.hist;
  if (!hist.length) return false;
  let maxQ = 1;
  for (const r of hist) for (let i = 0; i < LEVELS; i += 1) maxQ = Math.max(maxQ, r.b[i], r.a[i]);
  const cam = camera({ cx: W / 2, baseY: H - 5, unitX: W / 2 - 6, unitY: H * 0.44, rise: H * 0.46, persp: 0.5 });
  const dz = 1 / (ROWS - 1);
  const hOf = (q) => (q > 0 ? Math.max(0.012, q / maxQ) : 0);
  const pt = (x, y, z) => project(cam, x, y, z);

  // the floor: the two halves of the book receding in time, with the spread as the gap between them
  ctx.lineWidth = 1;
  for (const bid of [true, false]) {
    const x0 = bid ? -1 : GAP;
    const x1 = bid ? -GAP : 1;
    trace(ctx, [pt(x0, 0, 0), pt(x1, 0, 0), pt(x1, 0, 1), pt(x0, 0, 1)]);
    ctx.fillStyle = rgba(c.surface2, 1);
    ctx.fill();
    ctx.strokeStyle = rgba(c.line2, 1);
    ctx.stroke();
  }

  // earlier books, furthest first: each side as one stepped ridge
  for (let k = hist.length - 1; k >= 1; k -= 1) {
    const z = k * dz;
    const a = 0.14 + 0.42 * (1 - k / ROWS);
    for (const bid of [true, false]) {
      const row = bid ? hist[k].b : hist[k].a;
      const pts = [];
      // from the middle outward for both sides, so the profile is one unbroken line
      const start = bid ? -GAP : GAP;
      pts.push(pt(start, 0, z));
      for (let i = 0; i < LEVELS; i += 1) {
        const xa = bid ? -(GAP + i * COL) : GAP + i * COL;
        const xb = bid ? -(GAP + (i + 1) * COL) : GAP + (i + 1) * COL;
        const h = hOf(row[i]);
        pts.push(pt(xa, h, z), pt(xb, h, z));
      }
      pts.push(pt(bid ? -1 : 1, 0, z));
      trace(ctx, pts);
      ctx.fillStyle = rgba(bid ? c.up : c.down, a * 0.55);
      ctx.fill();
      ctx.strokeStyle = rgba(bid ? c.up : c.down, Math.min(1, a + 0.25));
      ctx.stroke();
    }
  }

  // the book now, in front: ten boxes at their true heights
  const f = hist[0];
  const bars = [];
  for (let i = 0; i < LEVELS; i += 1) {
    bars.push({ bid: true, i, x: xOf(true, i), w: BAR, z: 0, d: dz * 0.9, h: hOf(f.b[i]) });
    bars.push({ bid: false, i, x: xOf(false, i), w: BAR, z: 0, d: dz * 0.9, h: hOf(f.a[i]) });
  }
  const dark = [0, 0, 0];
  for (const b of paintOrder(bars, 0)) {
    if (!(b.h > 0)) continue;
    const base = b.bid ? c.up : c.down;
    const faces = box(cam, b);
    if (faces.side && level < 2) {
      trace(ctx, faces.side);
      ctx.fillStyle = rgba(mix(base, dark, 0.3), 1);
      ctx.fill();
    }
    trace(ctx, faces.front);
    ctx.fillStyle = rgba(base, 1);
    ctx.fill();
    if (faces.top && level < 2) {
      trace(ctx, faces.top);
      ctx.fillStyle = rgba(mix(base, c.surface, 0.4), 1);
      ctx.fill();
    }
  }

  // the trail: where each front bar stood a moment ago, as an outline that fades
  const g = m.ghost;
  const left = trails && g ? fade(g.at, now, TRAIL_MS) : 0;
  if (!(left > 0)) return false;
  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = rgba(c.ink3, 0.9 * left);
  for (let i = 0; i < LEVELS; i += 1) {
    for (const bid of [true, false]) {
      const was = bid ? g.b[i] : g.a[i];
      if (was === (bid ? f.b[i] : f.a[i])) continue;
      trace(ctx, box(cam, { x: xOf(bid, i), w: BAR, z: 0, d: 0, h: hOf(was) }).front);
      ctx.stroke();
    }
  }
  ctx.setLineDash([]);
  return true;
}

export default function DepthScene({ symbol, depth }) {
  const mem = useRef(null);
  if (!mem.current || mem.current.symbol !== symbol) mem.current = { symbol, hist: [], ghost: null, rev: 0 };
  const m = mem.current;
  // the history is kept here, in step with the render that brought the tick (the same book twice changes nothing)
  if (depth) {
    const next = pushSnap(m.hist, snapOf(depth, Date.now()));
    if (next !== m.hist) {
      if (m.hist[0]) m.ghost = { b: m.hist[0].b, a: m.hist[0].a, at: clock() };
      m.hist = next;
      m.rev += 1;
    }
  }
  const draw = useCallback((ctx, view) => drawDepth(ctx, view, mem.current), []);
  if (!canvasOk() || !m.hist.length) return null;
  return (
    <div className="mo-depth">
      <p className="ob__k">Depth over time · 3D</p>
      <LiveCanvas className="mo-depth__canvas" draw={draw} data={m.rev} label={depthLabel(m.hist)} />
      <p className="mo-key">
        <span>
          <i className="mo-key__sw is-up" aria-hidden="true" />
          Bids
        </span>
        <span>
          <i className="mo-key__sw is-down" aria-hidden="true" />
          Offers
        </span>
        <span className="mo-key__note">The front row is the book now; each row behind it is the book a moment earlier, so a wall being built or pulled shows as a ridge that rises or stops.</span>
      </p>
    </div>
  );
}
