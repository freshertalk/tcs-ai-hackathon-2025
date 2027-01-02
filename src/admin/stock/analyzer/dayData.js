// The arithmetic behind the Desk's "Intraday data" panel (IntradayData.jsx). Pure: 5-minute bars in, rows out.
//
//   bars  [{ t: "HH:MM", o, h, l, c, v, w }], oldest first; w is the bar's own average price (its VWAP)
import { isNum } from "./format";
import { minOf } from "./tapeAxis";

const pctOf = (a, b) => (isNum(a) && isNum(b) && b > 0 ? ((a - b) / b) * 100 : null);
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/**
 * The session in steps of a quarter of an hour, newest first. A step's move is measured from the close of the step before it
 * (the first one from its own open), its VWAP is the day's up to its end.
 * @returns [{ from, to, close, movePct, high, low, volume, share, vsVwapPct, open }]  share: of the busiest step, 0–1;
 *          open: the step is still running
 */
export function steps(bars, minutes = 15) {
  const out = [];
  let pv = 0;
  let vol = 0;
  for (const b of bars || []) {
    if (![b.o, b.h, b.l, b.c].every(isNum)) continue;
    const at = minOf(b.t);
    const from = at - ((at - 555) % minutes); // 555 = 9:15 AM
    let s = out[out.length - 1];
    if (!s || s.at !== from) {
      const before = s ? s.close : b.o;
      s = { at: from, from: hhmm(from), to: hhmm(from + minutes), before, high: b.h, low: b.l, volume: 0, n: 0 };
      out.push(s);
    }
    s.high = Math.max(s.high, b.h);
    s.low = Math.min(s.low, b.l);
    s.close = b.c;
    s.volume += isNum(b.v) ? b.v : 0;
    s.n += 1;
    if (isNum(b.v) && b.v > 0) {
      pv += (isNum(b.w) ? b.w : (b.h + b.l + b.c) / 3) * b.v;
      vol += b.v;
    }
    s.vsVwapPct = vol > 0 ? pctOf(b.c, pv / vol) : null;
  }
  const most = Math.max(1, ...out.map((s) => s.volume));
  return out.map((s) => ({ ...s, movePct: pctOf(s.close, s.before), share: s.volume / most, open: s.n < minutes / 5 })).reverse();
}

/**
 * Where the day's shares changed hands: the day's range in equal bands, highest price first. A bar's volume is spread evenly over
 * the prices it covered, which is as fine as 5-minute bars allow.
 * @returns { rows: [{ low, high, share, top }], top } or null; share: of the day's volume, 0–1; top: the busiest band
 */
export function profile(bars, bands = 8) {
  const ok = (bars || []).filter((b) => isNum(b.h) && isNum(b.l) && isNum(b.v) && b.v > 0);
  if (ok.length < 3) return null;
  const lo = Math.min(...ok.map((b) => b.l));
  const hi = Math.max(...ok.map((b) => b.h));
  if (!(hi > lo)) return null;
  const size = (hi - lo) / bands;
  const sum = new Array(bands).fill(0);
  let all = 0;
  for (const b of ok) {
    all += b.v;
    const span = b.h - b.l;
    for (let k = 0; k < bands; k += 1) {
      const from = lo + k * size;
      const to = from + size;
      // a bar that never moved belongs to the one band its price is in
      const part = span > 0 ? Math.max(0, Math.min(b.h, to) - Math.max(b.l, from)) / span : b.l >= from && (b.l < to || k === bands - 1) ? 1 : 0;
      sum[k] += b.v * part;
    }
  }
  const best = sum.indexOf(Math.max(...sum));
  const rows = sum.map((v, k) => ({ low: lo + k * size, high: lo + (k + 1) * size, share: v / all, top: k === best })).reverse();
  return { rows, top: rows.find((r) => r.top) };
}

/** The move from the close `minutes` ago to the price now, % (null while the session is younger than that). */
export function moveOver(bars, minutes, price) {
  const list = bars || [];
  if (!list.length) return null;
  const then = minOf(list[list.length - 1].t) + 5 - minutes; // the end of the bar that closed that long before the newest one ends
  const b = list.find((x) => minOf(x.t) + 5 === then);
  return b ? pctOf(price, b.c) : null;
}

/**
 * How far the price may go from here, one row a horizon, shortest first.
 *   near  the 5- and 15-minute forecast's bands (70 in 100)
 *   far   the lines for the next hour and the rest of the day (server/market/aheadrange.js): 70 and 90 in 100
 * @returns [{ id, label, low, high, low90, high90 }]
 */
export function ranges(near, far) {
  const out = [];
  for (const h of near || []) if (isNum(h.low) && isNum(h.high)) out.push({ id: h.key, label: `Next ${h.key} minutes`, low: h.low, high: h.high });
  const add = (id, label, x) => x && x.up && x.down && out.push({ id, label, low: x.down[0], high: x.up[0], low90: x.down[1], high90: x.up[1] });
  if (far) {
    add("h60", far.h60 && far.h60.minutes < 60 ? "To the close" : "Next hour", far.h60);
    add("rest", "To the close", far.rest);
  }
  return out;
}

/** "3 h 25 min" */
export const spell = (min) => (!isNum(min) || min < 0 ? "" : min < 60 ? `${Math.round(min)} min` : `${Math.floor(min / 60)} h${Math.round(min % 60) ? ` ${Math.round(min % 60)} min` : ""}`);
