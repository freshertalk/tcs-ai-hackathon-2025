// The Desk's two top bands made visual (28 Nov 2026, the owner pointed at the market strip and the morning call: "add the
// highlighted sections in the new design … keeping everything else intact"). Added beside what was there — every figure,
// chip and button stays — so the same readings can also be seen at a glance:
//   TideMeter  the market tide on a −100 … +100 scale, with its zero line
//   MoveBar    a chip's change of the day as a small bar either side of zero (±3% fills it)
//   SectorRing the sectors rising against falling, as a small ring
//   RangeMap   the morning call's ranges on ONE price scale: the day's expected range, the first 30 minutes, the 9:45 band,
//              with the expected open, the next 15 minutes and yesterday's close marked on it
// Colour is never the only cue: every mark has its words or number beside it.
import React from "react";
import { isNum, num } from "./format";
import "./desk-top.css";

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export function TideMeter({ score }) {
  if (!isNum(score)) return null;
  const at = clamp((score + 100) / 2, 0, 100);
  return (
    <span className="mkv-tide" role="img" aria-label={`Tide ${score} on a scale from −100 to +100`}>
      <span className="mkv-tide__track">
        <i className="mkv-tide__zero" />
        <b className={`mkv-tide__dot is-${score >= 30 ? "up" : score <= -30 ? "down" : "flat"}`} style={{ left: `${at}%` }} />
      </span>
    </span>
  );
}

export function MoveBar({ pct: p }) {
  if (!isNum(p)) return null;
  const w = clamp((Math.abs(p) / 3) * 50, 2, 50);
  return (
    <span className="mkv-move" aria-hidden="true">
      <i className={p >= 0 ? "is-up" : "is-down"} style={{ width: `${w}%`, [p >= 0 ? "left" : "right"]: "50%" }} />
    </span>
  );
}

export function SectorRing({ up = 0, down = 0, flat = 0 }) {
  const total = up + down + flat;
  if (!total) return null;
  const R = 13;
  const C = 2 * Math.PI * R;
  const upLen = (up / total) * C;
  const downLen = (down / total) * C;
  return (
    <span className="mkv-ring" title={`Sectors: ${up} up, ${down} down${flat ? `, ${flat} flat` : ""}`}>
      <svg viewBox="0 0 34 34" width="34" height="34" role="img" aria-label={`Sectors ${up} up, ${down} down of ${total}`}>
        <circle cx="17" cy="17" r={R} className="mkv-ring__track" />
        <circle cx="17" cy="17" r={R} className="mkv-ring__up" strokeDasharray={`${upLen} ${C}`} />
        <circle cx="17" cy="17" r={R} className="mkv-ring__down" strokeDasharray={`${downLen} ${C}`} strokeDashoffset={-upLen} />
      </svg>
      <span>
        <small>Sectors</small>
        <b>
          <em className="is-up">{up}▲</em> <em className="is-down">{down}▼</em>
        </b>
      </span>
    </span>
  );
}

/** c: the morning call (useMorning().call). */
export function RangeMap({ c }) {
  if (!c || !c.levels) return null;
  const lv = c.levels;
  const open = c.open || {};
  const prev = isNum(open.price) && isNum(open.gapPct) ? open.price / (1 + open.gapPct / 100) : null;
  const bands = [
    lv.day && isNum(lv.day.low) && isNum(lv.day.high) && { key: "day", label: "Day range", lo: lv.day.low, hi: lv.day.high, cls: "is-day" },
    lv.first30 && isNum(lv.first30.low) && isNum(lv.first30.high) && { key: "f30", label: "First 30 min", lo: lv.first30.low, hi: lv.first30.high, cls: "is-f30" },
    lv.at945 && Array.isArray(lv.at945.band) && isNum(lv.at945.band[0]) && { key: "945", label: "At 9:45 (70% band)", lo: lv.at945.band[0], hi: lv.at945.band[1], cls: "is-945" },
  ].filter(Boolean);
  if (!bands.length) return null;
  const marks = [
    isNum(open.price) && { key: "open", label: c.stage === "opening" ? "Opened" : c.stage === "auction" ? "Auction" : "Open", at: open.price, cls: "is-open" },
    lv.next15 && isNum(lv.next15.price) && { key: "n15", label: `Next 15 · ${lv.next15.at || ""}`.trim(), at: lv.next15.price, cls: "is-n15" },
    isNum(prev) && { key: "prev", label: "Prev close", at: prev, cls: "is-prev" },
  ].filter(Boolean);
  const all = [...bands.flatMap((b) => [b.lo, b.hi]), ...marks.map((m) => m.at)];
  let lo = Math.min(...all);
  let hi = Math.max(...all);
  const pad = (hi - lo) * 0.06 || hi * 0.002 || 1;
  lo -= pad;
  hi += pad;
  const x = (p) => ((p - lo) / (hi - lo)) * 100;
  return (
    <div className="mcv" role="img" aria-label={`Morning call ranges: ${bands.map((b) => `${b.label} ${num(b.lo)} to ${num(b.hi)}`).join("; ")}; ${marks.map((m) => `${m.label} ${num(m.at)}`).join("; ")}`}>
      {bands.map((b) => (
        <div key={b.key} className="mcv__row">
          <span className="mcv__k">{b.label}</span>
          <span className="mcv__track">
            <i className={`mcv__band ${b.cls}`} style={{ left: `${x(b.lo)}%`, width: `${Math.max(0.8, x(b.hi) - x(b.lo))}%` }} />
            {marks.map((m) => (
              <i key={m.key} className={`mcv__tick ${m.cls}`} style={{ left: `${x(m.at)}%` }} />
            ))}
          </span>
          <span className="mcv__v">
            {num(b.lo)} – {num(b.hi)}
          </span>
        </div>
      ))}
      <ul className="mcv__keys">
        {marks.map((m) => (
          <li key={m.key}>
            <i className={`mcv__key ${m.cls}`} aria-hidden="true" />
            {m.label} <b>{num(m.at)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}
