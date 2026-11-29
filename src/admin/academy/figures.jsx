// Market Academy's diagrams (29 Nov 2026): candles, chart patterns and option payoffs drawn by hand in code, so a shape is never a
// model's guess. They are ILLUSTRATIONS of a shape, not real prices. Colours are the theme's tokens; green and red candles are
// also told apart by their fill (green hollow, red solid), so colour is never the only cue.

import React from "react";

// a candle: [open, high, low, close] on a 0–100 scale (higher = higher price)
const CANDLES = {
  doji: { name: "Doji", note: "Open and close are almost the same: neither side won.", bars: [[50, 78, 22, 50.5]] },
  hammer: { name: "Hammer", note: "After a fall: small body at the top, long lower wick.", bars: [[78, 80, 72, 68], [66, 68, 54, 56], [52, 55, 42, 44], [38, 46, 8, 44]] },
  "hanging-man": { name: "Hanging Man", note: "The hammer's shape after a rise: a warning, not proof.", bars: [[20, 34, 18, 32], [34, 50, 32, 48], [50, 68, 48, 66], [74, 80, 42, 78]] },
  "inverted-hammer": { name: "Inverted Hammer", note: "After a fall: small body at the bottom, long upper wick.", bars: [[78, 80, 66, 68], [66, 68, 52, 54], [52, 54, 40, 42], [30, 68, 28, 36]] },
  "shooting-star": { name: "Shooting Star", note: "After a rise: long upper wick, close near the low.", bars: [[20, 34, 18, 32], [34, 48, 32, 46], [48, 62, 46, 60], [66, 96, 62, 63]] },
  marubozu: { name: "Marubozu (green and red)", note: "Almost no wicks: one side led from open to close.", bars: [[22, 80, 22, 80], [78, 78, 20, 20]] },
  "spinning-top": { name: "Spinning Top", note: "Small body, wicks both sides: indecision.", bars: [[46, 80, 20, 55]] },
  "bullish-engulfing": { name: "Bullish Engulfing", note: "A green body covers the red body before it, after a fall.", bars: [[78, 80, 64, 66], [66, 68, 52, 54], [52, 54, 42, 44], [40, 64, 38, 62]] },
  "bearish-engulfing": { name: "Bearish Engulfing", note: "A red body covers the green body before it, after a rise.", bars: [[22, 36, 20, 34], [34, 48, 32, 46], [46, 58, 44, 56], [60, 62, 36, 38]] },
  "morning-star": { name: "Morning Star", note: "A long red, a small pause lower down, then a strong green.", bars: [[78, 80, 48, 50], [38, 44, 30, 41], [46, 74, 44, 72]] },
  "evening-star": { name: "Evening Star", note: "A long green, a small pause higher up, then a strong red.", bars: [[22, 52, 20, 50], [62, 70, 56, 59], [54, 56, 26, 28]] },
  "inside-bar": { name: "Inside Bar", note: "The second candle stays inside the first one's high and low.", bars: [[24, 84, 16, 76], [60, 68, 40, 48]] },
  "outside-bar": { name: "Outside Bar", note: "The second candle goes above the first one's high and below its low.", bars: [[44, 62, 36, 56], [58, 82, 18, 28]] },
};

// a pattern: a price path [x, y] on 0–100, with guide lines [[x1, y1, x2, y2]]
const SHAPES = {
  "head-shoulders": { name: "Head and Shoulders", note: "Three peaks, the middle one highest; the neckline joins the lows.", path: [[2, 15], [20, 60], [30, 40], [48, 85], [64, 40], [76, 62], [86, 40], [98, 12]], lines: [[20, 40, 94, 40]] },
  "inverse-head-shoulders": { name: "Inverse Head and Shoulders", note: "Three troughs, the middle one lowest.", path: [[2, 85], [20, 40], [30, 60], [48, 15], [64, 60], [76, 38], [86, 60], [98, 88]], lines: [[20, 60, 94, 60]] },
  "double-top": { name: "Double Top", note: "Two highs near the same level, then a break of the low between them.", path: [[4, 15], [28, 80], [48, 45], [68, 80], [84, 45], [96, 14]], lines: [[18, 80, 80, 80], [30, 45, 92, 45]] },
  "double-bottom": { name: "Double Bottom", note: "Two lows near the same level, then a break of the high between them.", path: [[4, 85], [28, 20], [48, 55], [68, 20], [84, 55], [96, 86]], lines: [[18, 20, 80, 20], [30, 55, 92, 55]] },
  "triple-top": { name: "Triple Top", note: "Three attempts fail at one level.", path: [[2, 15], [16, 78], [30, 45], [46, 78], [60, 45], [76, 78], [88, 45], [98, 15]], lines: [[8, 78, 86, 78], [24, 45, 94, 45]] },
  "triple-bottom": { name: "Triple Bottom", note: "Three falls stop at one level.", path: [[2, 85], [16, 22], [30, 55], [46, 22], [60, 55], [76, 22], [88, 55], [98, 85]], lines: [[8, 22, 86, 22], [24, 55, 94, 55]] },
  "ascending-triangle": { name: "Ascending Triangle", note: "A flat top with rising lows.", path: [[4, 20], [20, 72], [32, 36], [48, 72], [58, 50], [70, 72], [78, 62], [96, 92]], lines: [[14, 72, 82, 72], [4, 18, 80, 63]] },
  "descending-triangle": { name: "Descending Triangle", note: "A flat bottom with falling highs.", path: [[4, 80], [20, 28], [32, 64], [48, 28], [58, 50], [70, 28], [78, 38], [96, 8]], lines: [[14, 28, 82, 28], [4, 82, 80, 37]] },
  "symmetrical-triangle": { name: "Symmetrical Triangle", note: "Lower highs and higher lows; the break can go either way.", path: [[4, 15], [18, 85], [32, 25], [46, 72], [60, 38], [72, 60], [80, 48], [96, 76]], lines: [[14, 87, 84, 56], [4, 13, 84, 46]] },
  flag: { name: "Flag (bullish shape)", note: "A sharp move, a short sloping channel, then possibly more.", path: [[4, 8], [32, 70], [40, 56], [50, 64], [58, 50], [68, 58], [76, 46], [96, 88]], lines: [[32, 72, 80, 55], [38, 55, 80, 41]] },
  pennant: { name: "Pennant (bullish shape)", note: "A sharp move, then a small triangle.", path: [[4, 8], [32, 76], [42, 54], [52, 71], [60, 59], [68, 67], [74, 63], [96, 92]], lines: [[32, 77, 78, 66], [40, 52, 78, 63]] },
  "cup-handle": { name: "Cup and Handle", note: "A rounded base, a small dip, then a break of the rim.", path: [[3, 78], [12, 52], [22, 32], [34, 24], [46, 26], [56, 40], [66, 62], [72, 76], [80, 62], [86, 66], [97, 94]], lines: [[3, 78, 86, 78]] },
  "rising-wedge": { name: "Rising Wedge", note: "Both lines rise and close in; often watched for a downward break.", path: [[4, 12], [20, 52], [30, 34], [46, 66], [56, 55], [68, 75], [76, 70], [96, 36]], lines: [[14, 47, 80, 82], [4, 11, 80, 72]] },
  "falling-wedge": { name: "Falling Wedge", note: "Both lines fall and close in; often watched for an upward break.", path: [[4, 88], [20, 48], [30, 66], [46, 34], [56, 45], [68, 25], [76, 30], [96, 66]], lines: [[14, 53, 80, 18], [4, 89, 80, 28]] },
  rectangle: { name: "Rectangle", note: "Price moves between a flat support and a flat resistance.", path: [[3, 20], [16, 72], [28, 34], [42, 72], [56, 34], [70, 72], [82, 40], [97, 90]], lines: [[10, 72, 86, 72], [10, 34, 86, 34]] },
};

// an option buyer's profit or loss at expiry: flat at minus the premium, then a straight line
const PAYOFFS = {
  "call-payoff": { name: "Buying a call, at expiry", note: "The most a buyer can lose is the premium; profit starts above the strike plus the premium.", path: [[6, 34], [48, 34], [96, 90]], strike: 48, seller: "The seller's result is the mirror image: a limited gain and a loss that can be very large." },
  "put-payoff": { name: "Buying a put, at expiry", note: "The most a buyer can lose is the premium; profit starts below the strike minus the premium.", path: [[6, 90], [52, 34], [96, 34]], strike: 52, seller: "The seller's result is the mirror image: a limited gain and a very large possible loss." },
};

const Y = (v) => 100 - v;

function CandleFigure({ f }) {
  const n = f.bars.length;
  const w = Math.max(100, n * 30 + 20);
  const step = w / (n + 1);
  return (
    <svg viewBox={`0 0 ${w} 100`} role="img" aria-label={`${f.name}: ${f.note}`}>
      {f.bars.map(([o, h, l, c], i) => {
        const x = step * (i + 1);
        const up = c >= o;
        const top = Math.max(o, c);
        const height = Math.max(1.4, Math.abs(c - o));
        return (
          <g key={i} className={up ? "acd-fig__up" : "acd-fig__down"}>
            <line x1={x} x2={x} y1={Y(h)} y2={Y(top)} />
            <line x1={x} x2={x} y1={Y(Math.min(o, c))} y2={Y(l)} />
            <rect x={x - 8} y={Y(top)} width="16" height={height} />
          </g>
        );
      })}
    </svg>
  );
}

function ShapeFigure({ f }) {
  return (
    <svg viewBox="0 0 100 100" role="img" aria-label={`${f.name}: ${f.note}`}>
      {f.lines.map(([x1, y1, x2, y2], i) => (
        <line key={i} className="acd-fig__guide" x1={x1} y1={Y(y1)} x2={x2} y2={Y(y2)} />
      ))}
      <polyline className="acd-fig__path" points={f.path.map(([x, y]) => `${x},${Y(y)}`).join(" ")} />
    </svg>
  );
}

function PayoffFigure({ f }) {
  return (
    <svg viewBox="0 0 100 100" role="img" aria-label={`${f.name}: ${f.note}`}>
      <line className="acd-fig__axis" x1="6" y1="50" x2="96" y2="50" />
      <line className="acd-fig__guide" x1={f.strike} y1="8" x2={f.strike} y2="92" />
      <polyline className="acd-fig__path" points={f.path.map(([x, y]) => `${x},${Y(y)}`).join(" ")} />
      <text x="8" y="46">
        profit ↑
      </text>
      <text x="8" y="57">
        loss ↓
      </text>
      <text x={f.strike + 2} y="97">
        strike
      </text>
    </svg>
  );
}

export const FIGURE_IDS = [...Object.keys(CANDLES), ...Object.keys(SHAPES), ...Object.keys(PAYOFFS), "candle-anatomy"];

function Anatomy() {
  return (
    <svg viewBox="0 0 220 110" role="img" aria-label="Parts of a candle: the high is the top of the upper wick, the low is the bottom of the lower wick, and the body runs between the open and the close. In a green candle the close is above the open; in a red candle the close is below the open.">
      {[
        [55, true, "Green candle"],
        [165, false, "Red candle"],
      ].map(([x, up, name]) => (
        <g key={name} className={up ? "acd-fig__up" : "acd-fig__down"}>
          <line x1={x} x2={x} y1="8" y2="30" />
          <line x1={x} x2={x} y1="72" y2="94" />
          <rect x={x - 11} y="30" width="22" height="42" />
          <text x={x + 15} y="12">
            High
          </text>
          <text x={x + 15} y="34">
            {up ? "Close" : "Open"}
          </text>
          <text x={x + 15} y="74">
            {up ? "Open" : "Close"}
          </text>
          <text x={x + 15} y="96">
            Low
          </text>
          <text x={x - 26} y="108">
            {name}
          </text>
        </g>
      ))}
    </svg>
  );
}

export default function Figures({ ids = [] }) {
  const list = ids.filter((id) => FIGURE_IDS.includes(id));
  if (!list.length) return null;
  return (
    <div className="acd-figs">
      {list.map((id) => {
        const f = CANDLES[id] || SHAPES[id] || PAYOFFS[id];
        return (
          <figure key={id} className={`acd-fig${id === "candle-anatomy" ? " acd-fig--wide" : ""}`}>
            {id === "candle-anatomy" ? <Anatomy /> : CANDLES[id] ? <CandleFigure f={f} /> : SHAPES[id] ? <ShapeFigure f={f} /> : <PayoffFigure f={f} />}
            <figcaption>
              <b>{f ? f.name : "Parts of a candle"}</b>
              <span>{f ? f.note : "The body joins open and close; the wicks reach the high and the low."}</span>
              {f && f.seller && <span>{f.seller}</span>}
            </figcaption>
          </figure>
        );
      })}
      <p className="acd-figs__note">Drawn shapes, not real prices. A shape alone never says what price will do next.</p>
    </div>
  );
}
