// Small Google-style charts for the Advisor and the Screener (28 Nov 2026): a donut with its legend, horizontal bars (one-sided or
// diverging around zero) and a histogram — plain SVG and CSS, a hover/focus tooltip on every mark, colour never the only cue (every
// mark carries its label and value). Colours come from review.css (validated for colour-blind readers, light and dark).
import React, { useState } from "react";

const fin = (x) => typeof x === "number" && Number.isFinite(x);

/** A donut. parts: [{ id, label, value, cls }] (cls picks the colour); centre: the big figure in the middle.
 *  fmt: how a value is written (an amount, say). */
export function Donut({ parts, centre, sub, label, size = 132, fmt = (x) => x }) {
  const [hi, setHi] = useState(null);
  const list = parts.filter((p) => p.value > 0);
  const total = list.reduce((a, p) => a + p.value, 0);
  const R = size / 2 - 12;
  const C = 2 * Math.PI * R;
  let at = 0;
  const shown = hi ? list.find((p) => p.id === hi) : null;
  return (
    <div className="rv-donut">
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} role="img" aria-label={`${label}: ${list.map((p) => `${p.label} ${fmt(p.value)}`).join(", ") || "nothing yet"}`}>
        <circle cx={size / 2} cy={size / 2} r={R} className="rv-donut__track" />
        {list.map((p) => {
          const len = (p.value / total) * C;
          const seg = (
            <circle
              key={p.id}
              cx={size / 2}
              cy={size / 2}
              r={R}
              className={`rv-donut__seg ${p.cls}${hi === p.id ? " is-hi" : ""}`}
              strokeDasharray={`${Math.max(0, len - (list.length > 1 ? 2 : 0))} ${C}`}
              strokeDashoffset={-at}
              tabIndex={0}
              onMouseEnter={() => setHi(p.id)}
              onFocus={() => setHi(p.id)}
              onMouseLeave={() => setHi(null)}
              onBlur={() => setHi(null)}
            />
          );
          at += len;
          return seg;
        })}
        <text x={size / 2} y={size / 2 + 2} textAnchor="middle" className="rv-donut__n">
          {shown ? fmt(shown.value) : centre ?? fmt(total)}
        </text>
        <text x={size / 2} y={size / 2 + 18} textAnchor="middle" className="rv-donut__k">
          {shown ? `${Math.round((shown.value / (total || 1)) * 100)}%` : sub || ""}
        </text>
      </svg>
      <ul className="rv-legend">
        {parts.map((p) => (
          <li key={p.id} className={hi === p.id ? "is-hi" : ""} onMouseEnter={() => setHi(p.id)} onMouseLeave={() => setHi(null)}>
            <i className={p.cls} aria-hidden="true" />
            <span>{p.label}</span>
            <b>{fmt(p.value)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Horizontal bars. rows: [{ key, label, value, words, cls, note }]. signed: bars grow left (negative) or right (positive) of a
 * centre line; otherwise from the left. onPick (optional) makes each label a button.
 */
export function Bars({ rows, signed = false, onPick, empty = "Nothing to show yet." }) {
  if (!rows.length) return <p className="rv-dim">{empty}</p>;
  const max = Math.max(1e-9, ...rows.map((r) => Math.abs(r.value || 0)));
  return (
    <ul className={`rv-bars${signed ? " is-signed" : ""}`}>
      {rows.map((r) => {
        const v = r.value || 0;
        const w = (Math.abs(v) / max) * (signed ? 50 : 100);
        return (
          <li key={r.key} title={r.note || undefined} data-tip={r.note || ""}>
            {onPick ? (
              <button type="button" className="rv-bars__k" onClick={() => onPick(r.key)}>
                {r.label}
              </button>
            ) : (
              <span className="rv-bars__k">{r.label}</span>
            )}
            <span className="rv-bars__track" aria-hidden="true">
              <i className={r.cls || (signed ? (v >= 0 ? "is-up" : "is-down") : "is-blue")} style={signed ? { width: `${w}%`, [v >= 0 ? "left" : "right"]: "50%" } : { width: `${w}%` }} />
            </span>
            <span className="rv-bars__v">{r.words}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** A histogram: buckets [{ key, label, value, cls }], each a column with its count over it. */
export function Histogram({ buckets, label }) {
  const max = Math.max(1, ...buckets.map((b) => b.value));
  return (
    <div className="rv-hist" role="img" aria-label={`${label}: ${buckets.map((b) => `${b.label} ${b.value}`).join(", ")}`}>
      {buckets.map((b) => (
        <div key={b.key} className="rv-hist__col" data-tip={`${b.label}: ${b.value}`}>
          <b>{b.value}</b>
          <span className="rv-hist__bar">
            <i className={b.cls} style={{ height: `${fin(b.value) ? Math.max(b.value ? 4 : 0, (b.value / max) * 100) : 0}%` }} />
          </span>
          <small>{b.label}</small>
        </div>
      ))}
    </div>
  );
}
