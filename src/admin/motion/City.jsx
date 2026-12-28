// A table of figures as a small city you can turn (28 Dec 2026): one tower a cell, rows running away from you, columns across.
//
// The height is the SIZE of the figure and the colour says its side (green up, red down) or its group; a tower never hides its
// own figure: rest on it, tap it, or walk with the arrow keys, and its name and exact figure are text above the picture. The
// same figures stand in the page's own table or chart, so nothing is known only from the picture.
//
// It draws what the page already holds: no request, no timer. Turning it (a drag sideways, or the two buttons) redraws once per
// move; at rest nothing runs. The projection is plain arithmetic on a 2D canvas, like the rest of this folder.

import React, { useCallback, useMemo, useRef, useState } from "react";
import LiveCanvas from "./LiveCanvas";
import { mix, parseColor, rgba, trace } from "./scene3d";
import "./motion.css";

const fin = (x) => typeof x === "number" && Number.isFinite(x);
const WHITE = [255, 255, 255];
const BLACK = [0, 0, 0];
export const TURN = 65; // degrees either way: past this the far rows hide behind the near ones
const PITCH = (34 * Math.PI) / 180;
const FONT = '12px "Open Sans", system-ui, sans-serif';

/** The height scale: the 95th percentile of the sizes, so one huge day does not flatten the rest (taller ones are capped). */
export function topOf(cells) {
  const a = cells.map((c) => Math.abs(c.v)).filter((x) => fin(x) && x > 0).sort((x, y) => x - y);
  return a.length ? a[Math.min(a.length - 1, Math.floor(a.length * 0.95))] : 0;
}

/** Without the empty columns before the first tower and after the last (a name that stood on one of them moves to the first). */
export function crop(cols, cells) {
  if (!cells.length) return { cols, cells };
  const from = Math.min(...cells.map((x) => x.c));
  const to = Math.max(...cells.map((x) => x.c));
  if (from === 0 && to === cols.length - 1) return { cols, cells };
  const cut = cols.slice(from, to + 1);
  if (cut[0] && !cut[0].label) cut[0] = { ...cut[0], label: (cols.slice(0, from).reverse().find((k) => k.label) || cut[0]).label };
  return { cols: cut, cells: cells.map((x) => ({ ...x, c: x.c - from })) };
}

/** Where everything stands on a canvas of W × H for a turn of `deg`: at(x, z, h) → [X, Y]. */
export function plan(W, H, { cols, rows, deg, padL = 0, padB = 20 }) {
  const t = (Math.max(-TURN, Math.min(TURN, deg)) * Math.PI) / 180;
  const cos = Math.cos(t);
  const sin = Math.sin(t);
  // a wide, shallow table gets deeper plots, so its rows can be told apart; never more than 1.6 of the width
  const dz = Math.max(0.55, Math.min(1.6, (0.3 * cols) / Math.max(1, rows)));
  const D = rows * dz;
  const flat = Math.sin(PITCH);
  const corners = [[0, 0], [cols, 0], [0, D], [cols, D]].map(([x, z]) => [x * cos + z * sin, (z * cos - x * sin) * flat]);
  const x0 = Math.min(...corners.map((c) => c[0]));
  const x1 = Math.max(...corners.map((c) => c[0]));
  const y0 = Math.min(...corners.map((c) => c[1]));
  const y1 = Math.max(...corners.map((c) => c[1]));
  const tall = Math.min(90, Math.max(24, H * 0.36));
  const s = Math.max(0.1, Math.min(72, (W - padL - 8) / (x1 - x0), (H - padB - tall - 6) / (y1 - y0)));
  const left = padL + (W - padL - (x1 - x0) * s) / 2 - x0 * s;
  const base = tall + 6 + (H - padB - tall - 6 + (y1 - y0) * s) / 2 + y0 * s;
  return { s, dz, sin, cos, tall, at: (x, z, h = 0) => [left + (x * cos + z * sin) * s, base - (z * cos - x * sin) * flat * s - h] };
}

/** The order that lets nearer towers cover further ones: rows far to near, and in a row the far end first. */
export function order(cells, sin) {
  return [...cells].sort((a, b) => b.r - a.r || (sin >= 0 ? a.c - b.c : b.c - a.c));
}

const inside = (pts, x, y) => {
  let hit = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
};
/** The nearest tower under a point (the last one painted that holds it). */
export function towerAt(hits, x, y) {
  for (let i = hits.length - 1; i >= 0; i -= 1) if (hits[i].faces.some((f) => inside(f, x, y))) return hits[i].i;
  return -1;
}

export function drawCity(ctx, { width: W, height: H, colors: c, level }, m) {
  const { rows, cols, cells, top, deg, on } = m;
  if (!cells.length || !(W > 0)) return false;
  ctx.font = FONT;
  const wide = (t) => (ctx.measureText ? ctx.measureText(t).width : t.length * 6);
  const padL = Math.min(W * 0.3, Math.max(0, ...rows.map((r) => wide(r.label))) + 10);
  const p = plan(W, H, { cols: cols.length, rows: rows.length, deg, padL });
  const D = rows.length * p.dz;
  const css = typeof window !== "undefined" && ctx.canvas ? window.getComputedStyle(ctx.canvas) : null;
  const seen = {};
  const colour = (x) => {
    if (c[x]) return c[x];
    if (!seen[x]) seen[x] = parseColor(css && /^--/.test(x) ? css.getPropertyValue(x) : x) || c.blue || c.ink3;
    return seen[x];
  };
  // the ground
  trace(ctx, [p.at(0, 0), p.at(cols.length, 0), p.at(cols.length, D), p.at(0, D)]);
  ctx.fillStyle = rgba(c.surface2, 1);
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = rgba(c.line2, 1);
  ctx.stroke();
  ctx.beginPath();
  for (let r = 1; r < rows.length; r += 1) {
    ctx.moveTo(...p.at(0, r * p.dz));
    ctx.lineTo(...p.at(cols.length, r * p.dz));
  }
  ctx.strokeStyle = rgba(c.line, 1);
  ctx.stroke();
  // the towers
  const gap = p.s < 9 ? 0.08 : 0.16;
  m.hits = [];
  const quad = (pts, rgb) => {
    trace(ctx, pts);
    ctx.fillStyle = rgba(rgb, 1);
    ctx.fill();
  };
  for (const it of order(cells, p.sin)) {
    const h = it.v === 0 ? 0 : Math.max(2, Math.min(1.12, Math.abs(it.v) / (top || 1)) * p.tall);
    const [x0, x1, z0, z1] = [it.c + gap, it.c + 1 - gap, (it.r + gap) * p.dz, (it.r + 1 - gap) * p.dz];
    const lid = [p.at(x0, z0, h), p.at(x1, z0, h), p.at(x1, z1, h), p.at(x0, z1, h)];
    const rgb = colour(it.color || (it.v < 0 ? "down" : it.v > 0 ? "up" : "ink3"));
    const faces = [lid];
    if (h > 0) {
      const front = [p.at(x0, z0), p.at(x1, z0), p.at(x1, z0, h), p.at(x0, z0, h)];
      if (Math.abs(p.sin) > 0.02 && level < 2) {
        const x = p.sin > 0 ? x1 : x0;
        const side = [p.at(x, z0), p.at(x, z1), p.at(x, z1, h), p.at(x, z0, h)];
        quad(side, mix(rgb, BLACK, 0.34));
        faces.push(side);
      }
      quad(front, mix(rgb, BLACK, 0.12));
      faces.push(front);
    }
    quad(lid, h > 0 ? mix(rgb, WHITE, 0.26) : mix(c.surface2, c.ink3, 0.35));
    if (it.i === on) {
      ctx.strokeStyle = rgba(c.ink, 1);
      ctx.lineWidth = 1.5;
      for (const f of faces) {
        trace(ctx, f);
        ctx.stroke();
      }
      ctx.lineWidth = 1;
    }
    m.hits.push({ i: it.i, faces });
  }
  // names: every row at its left end, the columns along the near edge, as many as fit without touching
  ctx.fillStyle = rgba(c.ink2, 1);
  ctx.textBaseline = "middle";
  ctx.textAlign = "right";
  let lastY = Infinity;
  rows.forEach((r, i) => {
    const [X, Y] = p.at(0, (i + 0.5) * p.dz);
    if (lastY - Y < 12) return;
    lastY = Y;
    ctx.fillText(r.label, X - 6, Y);
  });
  ctx.textAlign = "center";
  let edge = -Infinity;
  cols.forEach((k, i) => {
    if (!k.label) return;
    const [X, Y] = p.at(i + 0.5, 0);
    const w = wide(k.label);
    if (X - w / 2 < edge + 6 || X + w / 2 > W) return;
    edge = X + w / 2;
    ctx.fillText(k.label, X, Y + 12);
  });
  return false;
}

/**
 * @param rows   [{ key, label }], the nearest first
 * @param cols   [{ key, label }], left to right ("" for a column that needs no name)
 * @param cells  [{ r, c, v, name, words, color? }]  r, c: places in rows and cols; v: the figure; name and words: what it says
 *               when it is pointed at; color: a theme colour ("accent") or a custom property ("--ex-1") instead of green and red
 * @param label  the picture in words
 * @param hint   what the height means, shown while nothing is pointed at
 * @param onOpen (cell) → open it: the picture then has a button for it
 */
export default function City({ rows, cols: all, cells: given, label, hint = "", height = 240, onOpen = null, openLabel = "Open" }) {
  const { cols, cells } = useMemo(() => crop(all, given.filter((x) => fin(x.v)).map((x, i) => ({ ...x, i }))), [all, given]);
  const [deg, setDeg] = useState(cols.length > 24 ? -12 : -28);
  const [on, setOn] = useState(-1);
  const mem = useRef({ hits: [] });
  const drag = useRef(null);
  const shown = on >= 0 && on < cells.length ? cells[on] : null;
  Object.assign(mem.current, { rows, cols, cells, top: useMemo(() => topOf(cells), [cells]), deg, on: shown ? on : -1 });
  const sig = useMemo(() => ({ rows, cols, cells, deg, on }), [rows, cols, cells, deg, on]);
  const draw = useCallback((ctx, view) => drawCity(ctx, view, mem.current), []);
  const turn = (by) => setDeg((d) => Math.max(-TURN, Math.min(TURN, d + by)));
  const find = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    return towerAt(mem.current.hits, e.clientX - box.left, e.clientY - box.top);
  };
  const move = (e) => {
    const g = drag.current;
    if (g) {
      const by = e.clientX - g.x;
      if (Math.abs(by) > 4) g.moved = true;
      if (g.moved) setDeg(Math.max(-TURN, Math.min(TURN, g.deg - by * 0.35)));
    } else if (e.pointerType === "mouse") setOn(find(e));
  };
  const down = (e) => {
    drag.current = { x: e.clientX, deg, moved: false };
    if (e.currentTarget.setPointerCapture) e.currentTarget.setPointerCapture(e.pointerId);
  };
  const up = (e) => {
    const g = drag.current;
    drag.current = null;
    if (g && !g.moved) setOn(find(e));
  };
  const key = (e) => {
    const step = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [1, 0], ArrowDown: [-1, 0] }[e.key];
    if (e.key === "Enter" && shown && onOpen) onOpen(shown);
    if (!step) return;
    e.preventDefault();
    if (!shown) return setOn(cells.length - 1);
    // the next tower that way: an empty plot is walked over
    let best = null;
    for (const x of cells) {
      const [dr, dc] = [x.r - shown.r, x.c - shown.c];
      const ahead = step[0] ? dr * step[0] : dc * step[1];
      const aside = Math.abs(step[0] ? dc : dr);
      if (ahead <= 0 || (step[0] === 0 && aside > 0)) continue;
      if (!best || ahead + aside * 3 < best.far) best = { i: x.i, far: ahead + aside * 3 };
    }
    if (best) setOn(best.i);
  };
  return (
    <div className="mo-city">
      <div className="mo-city__say">
        <p aria-live="polite">
          {shown ? (
            <>
              <span>{shown.name}</span> <b className={shown.color ? "" : shown.v < 0 ? "is-down" : shown.v > 0 ? "is-up" : ""}>{shown.words}</b>
            </>
          ) : (
            hint
          )}
        </p>
        {shown && onOpen && (
          <button type="button" className="mo-sky__fold" onClick={() => onOpen(shown)}>
            {openLabel}
          </button>
        )}
        <button type="button" className="mo-sky__fold" onClick={() => turn(12)} disabled={deg >= TURN} aria-label="Turn it to the left" data-tip="Turn it to the left. You can also drag the picture.">
          ↶
        </button>
        <button type="button" className="mo-sky__fold" onClick={() => turn(-12)} disabled={deg <= -TURN} aria-label="Turn it to the right" data-tip="Turn it to the right. You can also drag the picture.">
          ↷
        </button>
      </div>
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div className="mo-city__box" style={{ height }} role="group" aria-label={`${label} The arrow keys walk from tower to tower.`} tabIndex={0} onKeyDown={key} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => (drag.current = null)} onPointerLeave={(e) => e.pointerType === "mouse" && !drag.current && setOn(-1)}>
        <LiveCanvas className="mo-sky__canvas" draw={draw} data={sig} label={label} />
      </div>
    </div>
  );
}
