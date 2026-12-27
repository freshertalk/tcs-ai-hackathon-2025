// The way today went (28 Dec 2026), on Positions under the daily goal: today's P&L from the first trade to this second.
//
// The line is the server's record (one point every three minutes, server/trading/discipline.js) with the P&L of this second at
// its end; the best of the day, the level to keep and the daily stop are drawn as they are in the figures above. The canvas
// draws the true state at once: nothing slides to it. The words under the picture give the same figures.
import React, { useCallback, useRef } from "react";
import LiveCanvas from "./LiveCanvas";
import { canvasOk } from "./engine";
import { rgba } from "./scene3d";
import { useExchangeNow } from "../clock/exchangeClock";
import "./motion.css";

const OPEN = 9 * 60 + 15;
const CLOSE = 15 * 60 + 30;
const num = (x) => typeof x === "number" && Number.isFinite(x);
export const clockOf = (m) => `${((Math.floor(m / 60) + 11) % 12) + 1}:${String(Math.floor(m % 60)).padStart(2, "0")} ${m < 720 ? "AM" : "PM"}`;
const minuteOf = (ms) => (Math.floor((ms + 330 * 60000) / 60000) % 1440 + 1440) % 1440;

/** The points to draw, and the money scale: zero, the line and the levels near it are always inside it. */
export function pathModel(goal, now) {
  const path = (goal.path || []).filter((p) => Array.isArray(p) && num(p[0]) && num(p[1]));
  if (!path.length) return null;
  const at = Math.min(CLOSE, Math.max(path[path.length - 1][0], minuteOf(now)));
  const pts = [...path, [at, num(goal.pnl) ? goal.pnl : path[path.length - 1][1]]];
  const best = num(goal.peak) && goal.peak > 0 ? { v: goal.peak, m: num(goal.peakAt) ? minuteOf(goal.peakAt) : null } : null;
  const values = [0, ...pts.map((p) => p[1]), ...(best ? [best.v] : []), ...(num(goal.trough) ? [goal.trough] : [])];
  const size = Math.max(...values) - Math.min(...values) || 1;
  const near = (v) => num(v) && v <= Math.max(...values) + size * 0.6 && v >= Math.min(...values) - size * 0.6;
  const floor = near(goal.floor) ? goal.floor : null;
  const stop = num(goal.stop) && near(-goal.stop) ? -goal.stop : null;
  const all = [...values, ...(floor !== null ? [floor] : []), ...(stop !== null ? [stop] : [])];
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const pad = (hi - lo || 1) * 0.08;
  return { pts, best, floor, stop, lo: lo - pad, hi: hi + pad };
}

export function drawPath(ctx, { width: W, height: H, colors: c }, m) {
  if (!m || !(W > 0)) return false;
  const x = (min) => ((Math.min(CLOSE, Math.max(OPEN, min)) - OPEN) / (CLOSE - OPEN)) * (W - 8) + 2;
  const y = (v) => H - 2 - ((v - m.lo) / (m.hi - m.lo)) * (H - 4);
  const level = (v, col, dash) => {
    ctx.beginPath();
    ctx.setLineDash(dash);
    ctx.moveTo(0, Math.round(y(v)) + 0.5);
    ctx.lineTo(W, Math.round(y(v)) + 0.5);
    ctx.lineWidth = 1;
    ctx.strokeStyle = rgba(col, 1);
    ctx.stroke();
    ctx.setLineDash([]);
  };
  // the area between the line and zero, green above it and red below
  const zero = y(0);
  for (const [col, top, h] of [
    [c.up, 0, zero],
    [c.down, zero, H - zero],
  ]) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top, W, Math.max(0, h));
    ctx.clip();
    ctx.beginPath();
    ctx.moveTo(x(m.pts[0][0]), zero);
    for (const [t, v] of m.pts) ctx.lineTo(x(t), y(v));
    ctx.lineTo(x(m.pts[m.pts.length - 1][0]), zero);
    ctx.closePath();
    ctx.fillStyle = rgba(col, 0.16);
    ctx.fill();
    ctx.beginPath();
    m.pts.forEach(([t, v], i) => (i ? ctx.lineTo(x(t), y(v)) : ctx.moveTo(x(t), y(v))));
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    ctx.strokeStyle = rgba(col, 1);
    ctx.stroke();
    ctx.restore();
  }
  level(0, c.line2, []);
  if (m.floor !== null) level(m.floor, c.warn, [5, 4]);
  if (m.stop !== null) level(m.stop, c.down, [5, 4]);
  if (m.best && m.best.m !== null) {
    ctx.beginPath();
    ctx.arc(x(m.best.m), y(m.best.v), 3.5, 0, Math.PI * 2);
    ctx.fillStyle = rgba(c.surface, 1);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = rgba(c.up, 1);
    ctx.stroke();
  }
  const [t, v] = m.pts[m.pts.length - 1];
  ctx.beginPath();
  ctx.arc(x(t), y(v), 4, 0, Math.PI * 2);
  ctx.fillStyle = rgba(v < 0 ? c.down : c.up, 1);
  ctx.fill();
  return false;
}

const rs = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}₹${Math.round(Math.abs(v)).toLocaleString("en-IN")}`;

export default function DayPath({ goal }) {
  const now = useExchangeNow(60000);
  const mem = useRef({ model: null, sig: "", rev: 0 });
  const model = pathModel(goal, now);
  const sig = JSON.stringify(model);
  if (sig !== mem.current.sig) mem.current = { model, sig, rev: mem.current.rev + 1 };
  const draw = useCallback((ctx, view) => drawPath(ctx, view, mem.current.model), []);
  if (!model || !canvasOk()) return null;
  const first = model.pts[0];
  const best = model.best;
  return (
    <figure className="mo-day">
      <LiveCanvas className="mo-day__canvas" draw={draw} data={mem.current.rev} label={`Today's profit and loss since ${clockOf(first[0])}: now ${rs(goal.pnl)}, best ${rs(goal.peak || 0)}, lowest ${rs(goal.trough || 0)}.`} />
      <figcaption>
        <span>{clockOf(OPEN)}</span>
        <span>
          Since {clockOf(first[0])}: now <b className={goal.pnl > 0 ? "is-up" : goal.pnl < 0 ? "is-down" : ""}>{rs(goal.pnl)}</b>
          {best ? <> · best {rs(best.v)}{best.m !== null ? ` at ${clockOf(best.m)}` : ""}</> : null}
          {goal.trough < 0 ? <> · lowest {rs(goal.trough)}</> : null}
          {model.floor !== null ? <> · dashed: keep {rs(model.floor)}</> : null}
        </span>
        <span>{clockOf(CLOSE)}</span>
      </figcaption>
    </figure>
  );
}
