// A small 3D scene on a 2D canvas (27 Dec 2026): pure arithmetic, no library, nothing that draws.
//
// The world: x runs across, y is height (up), z is depth (away from you). A camera puts a point on the screen:
//
//   s = 1 / (1 + persp·z)                          things further away are smaller (0 = no shrinking)
//   X = cx + x·unitX·s + z·leanX                   depth also slides sideways (the oblique look of a drawn city)
//   Y = baseY − y·unitY·s − z·rise                 … and upward
//
// A box is its front face, its top (when it stands above the ground) and the ONE side you can see. Boxes are painted
// far to near and, in one row, from the outside in, so nearer faces cover further ones (the painter's order).

const isNum = (x) => typeof x === "number" && Number.isFinite(x);

/**
 * @param o { cx, baseY, unitX, unitY, rise = 0, leanX = 0, persp = 0 }
 *   cx, baseY  where the world's (0, 0, 0) lands on the screen, in pixels
 *   unitX/Y    pixels for one unit of x / of height at the front
 *   rise       pixels a point moves UP for each unit of depth; leanX: pixels it moves sideways
 */
export function camera(o = {}) {
  const n = (v, d) => (isNum(v) ? v : d);
  return { cx: n(o.cx, 0), baseY: n(o.baseY, 0), unitX: n(o.unitX, 1), unitY: n(o.unitY, 1), rise: n(o.rise, 0), leanX: n(o.leanX, 0), persp: Math.max(0, n(o.persp, 0)) };
}

/** A world point on the screen: [X, Y, s] (s: its size against the front, 1 at z = 0). */
export function project(cam, x, y, z = 0) {
  const s = 1 / (1 + cam.persp * Math.max(0, z));
  return [cam.cx + x * cam.unitX * s + z * cam.leanX, cam.baseY - y * cam.unitY * s - z * cam.rise, s];
}

/**
 * A box standing on the ground (h > 0) or hanging under it (h < 0).
 * @param b { x, w, z = 0, d = 0, h }   x: its left edge, w: width, z: its front, d: its depth, h: height
 * @returns { front, top, side, sideOf }  each face is four [X, Y] corners (or null when it cannot be seen)
 */
export function box(cam, b) {
  const x0 = b.x;
  const x1 = b.x + b.w;
  const z0 = isNum(b.z) ? b.z : 0;
  const z1 = z0 + (isNum(b.d) ? Math.max(0, b.d) : 0);
  const h = isNum(b.h) ? b.h : 0;
  const p = (x, y, z) => project(cam, x, y, z).slice(0, 2);
  const front = [p(x0, 0, z0), p(x1, 0, z0), p(x1, h, z0), p(x0, h, z0)];
  if (z1 === z0) return { front, top: null, side: null, sideOf: "" };
  // the top is seen from above: only on a box that stands up
  const top = h > 0 ? [p(x0, h, z0), p(x1, h, z0), p(x1, h, z1), p(x0, h, z1)] : null;
  // the side you can see is the one whose back edge lands OUTSIDE the front face
  const right = project(cam, x1, 0, z1)[0] - project(cam, x1, 0, z0)[0];
  const left = project(cam, x0, 0, z1)[0] - project(cam, x0, 0, z0)[0];
  let side = null;
  let sideOf = "";
  if (right > 1e-9) {
    side = [p(x1, 0, z0), p(x1, 0, z1), p(x1, h, z1), p(x1, h, z0)];
    sideOf = "right";
  } else if (left < -1e-9) {
    side = [p(x0, 0, z0), p(x0, 0, z1), p(x0, h, z1), p(x0, h, z0)];
    sideOf = "left";
  }
  return { front, top, side, sideOf };
}

/**
 * The painter's order: far rows first; in one row, the boxes furthest from the eye line (`eyeX`, in world x) first, so
 * each nearer front face covers its neighbour's side. Returns a new array; `items` need { x, w, z }.
 */
export function paintOrder(items, eyeX = 0) {
  const mid = (b) => b.x + (b.w || 0) / 2;
  return [...items].sort((a, b) => (b.z || 0) - (a.z || 0) || Math.abs(mid(b) - eyeX) - Math.abs(mid(a) - eyeX));
}

/* ------------------------------------------------------------------------------------------- colour */

/** "#0a8", "#00aa88", "rgb(0, 170, 136)", "rgba(…)" or "color(srgb …)" → [r, g, b] (0–255), or null. */
export function parseColor(text) {
  const t = String(text || "").trim();
  let m = /^#([0-9a-f]{3})$/i.exec(t);
  if (m) return m[1].split("").map((c) => parseInt(c + c, 16));
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(t);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(t);
  if (m) return [1, 2, 3].map((i) => Math.max(0, Math.min(255, Math.round(Number(m[i])))));
  // a mixed colour as the browser writes it: color(srgb 0.3 0.69 0.31)
  m = /^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/i.exec(t);
  if (m) return [1, 2, 3].map((i) => Math.max(0, Math.min(255, Math.round(Number(m[i]) * 255))));
  return null;
}

/** `rgb` moved toward `other` by f (0 = rgb, 1 = other): the lighter top and the darker side of one colour. */
export function mix(rgb, other, f) {
  const k = Math.max(0, Math.min(1, f));
  return [0, 1, 2].map((i) => Math.round(rgb[i] + (other[i] - rgb[i]) * k));
}

export const rgba = (rgb, a = 1) => `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${Math.max(0, Math.min(1, Math.round(a * 1000) / 1000))})`;

/** Trace a face on a canvas context (the caller fills or strokes it). */
export function trace(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}
