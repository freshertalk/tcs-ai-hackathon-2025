// The 1-minute read: the fastest view of the tape the desk has — trend, momentum and RSI from one-minute bars. It turns before
// the 5-minute view does, and it is wrong more often. The live call still waits for a 5-minute close.

import React from "react";
import { isNum, num, pct, tone } from "./format";

const TREND_TONE = { up: "up", "up, pausing": "up", down: "down", "down, pausing": "down" };
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "—");

function Tile({ k, v, sub, t }) {
  return (
    <div className={t ? `is-${t}` : ""}>
      <dt>{k}</dt>
      <dd>{v}</dd>
      {sub && <dd className="dd-sub"><small>{sub}</small></dd>}
    </div>
  );
}

/** @param fast the server's quick read of the 1-minute bars */
export default function FastRead({ fast }) {
  if (!fast || !fast.available) return null;
  const rsiWord = !isNum(fast.rsi) ? "warming up" : fast.rsi >= 70 ? "overbought" : fast.rsi <= 30 ? "oversold" : "mid-range";
  return (
    <dl className="vd-tiles fr__tiles">
      <Tile k="1-min trend" v={cap(fast.trend)} t={TREND_TONE[fast.trend] || ""} sub={isNum(fast.ema9) ? `9-min avg ${num(fast.ema9)} · 21-min ${num(fast.ema21)}` : "averages need 22 bars"} />
      <Tile k="Last 1 min" v={pct(fast.m1Pct)} t={tone(fast.m1Pct)} />
      <Tile k="Last 5 min" v={pct(fast.m5Pct)} t={tone(fast.m5Pct)} />
      <Tile k="1-min RSI" v={isNum(fast.rsi) ? num(fast.rsi, 0) : "—"} sub={rsiWord} />
    </dl>
  );
}
