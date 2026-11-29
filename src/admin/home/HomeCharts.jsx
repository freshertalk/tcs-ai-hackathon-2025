// Two small charts for /vdesk (29 Nov 2026): an index's day as a sparkline against its previous close, and the market tide as a
// half-dial. Plain SVG; each carries its figures in words for screen readers and in a tooltip, so colour is never the only cue.

import React, { useId, useState } from "react";
import { num, price, signed } from "./homeData";

export function Sparkline({ series, name, height = 46 }) {
  const [hi, setHi] = useState(null);
  const id = `fs-spark-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  if (!series) return <span className="fs-spark is-none" style={{ height }} aria-hidden="true" />;
  const W = 200;
  const values = series.points.map((p) => p.v);
  const base = num(series.prev) ? series.prev : values[0];
  const lo = Math.min(base, ...values);
  const top = Math.max(base, ...values);
  const span = top - lo || 1;
  const x = (i) => (i / (values.length - 1)) * W;
  const y = (v) => 3 + (1 - (v - lo) / span) * (height - 6);
  const line = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join("");
  const last = values[values.length - 1];
  const up = last >= base;
  const at = hi === null ? null : series.points[hi];
  const move = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (!box.width) return;
    setHi(Math.max(0, Math.min(values.length - 1, Math.round(((e.clientX - box.left) / box.width) * (values.length - 1)))));
  };
  return (
    <span className={`fs-spark ${up ? "is-up" : "is-down"}`} onMouseMove={move} onMouseLeave={() => setHi(null)}>
      <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" height={height} role="img" aria-label={`${name} through the day: from ${price(values[0])} to ${price(last)}${num(series.prev) ? `, previous close ${price(series.prev)}` : ""}`}>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" className="fs-spark__s0" />
            <stop offset="1" className="fs-spark__s1" />
          </linearGradient>
        </defs>
        <path d={`${line}L${W} ${height}L0 ${height}Z`} fill={`url(#${id})`} />
        <line x1="0" x2={W} y1={y(base)} y2={y(base)} className="fs-spark__base" />
        <path d={line} className="fs-spark__line" />
        {hi !== null && <line x1={x(hi)} x2={x(hi)} y1="0" y2={height} className="fs-spark__cross" />}
      </svg>
      {at && (
        <span className="fs-spark__tip" role="status">
          {at.t} · {price(at.v)}
        </span>
      )}
    </span>
  );
}

/** The tide from −100 (falling) to +100 (rising) on a half-dial. */
export function TideDial({ score, label }) {
  const known = num(score);
  const s = known ? Math.max(-100, Math.min(100, score)) : 0;
  const arc = (from, to) => {
    const at = (v) => {
      const a = Math.PI * (1 - (v + 100) / 200);
      return `${(60 + 48 * Math.cos(a)).toFixed(1)} ${(58 - 48 * Math.sin(a)).toFixed(1)}`;
    };
    return `M${at(from)}A48 48 0 0 1 ${at(to)}`;
  };
  const a = Math.PI * (1 - (s + 100) / 200);
  return (
    <svg className="fs-dial" viewBox="0 0 120 66" role="img" aria-label={known ? `Market tide ${signed(score, 0)} of 100: ${label}` : "Market tide not read yet"}>
      <path d={arc(-100, -31)} className="fs-dial__arc is-down" />
      <path d={arc(-29, 29)} className="fs-dial__arc is-flat" />
      <path d={arc(31, 100)} className="fs-dial__arc is-up" />
      {known && (
        <>
          <line x1="60" y1="58" x2={(60 + 38 * Math.cos(a)).toFixed(1)} y2={(58 - 38 * Math.sin(a)).toFixed(1)} className="fs-dial__needle" />
          <circle cx="60" cy="58" r="4" className="fs-dial__hub" />
        </>
      )}
    </svg>
  );
}
