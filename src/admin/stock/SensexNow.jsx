// The SENSEX now, beside wherever the NIFTY 50 is shown (29 Nov 2026, the owner). One read of the market's context is shared by
// every place on the page that shows it, every 10 seconds and at once when the market changes. Draws nothing until known.
import React, { useEffect, useState } from "react";
import { api } from "../api";
import { everyVisible } from "../visible";

const URL_ = "/api/admin/market/context";
const isNum = (x) => typeof x === "number" && Number.isFinite(x);
const listeners = new Set();
let latest = null;
let stop = null;

const read = () =>
  Promise.resolve(api(URL_))
    .then((d) => {
      latest = (d && d.sensex) || null;
      listeners.forEach((fn) => fn(latest));
    })
    .catch(() => {});

export function useSensex() {
  const [value, setValue] = useState(latest);
  useEffect(() => {
    listeners.add(setValue);
    if (!stop) {
      read();
      stop = everyVisible(read, 10000, { topics: ["market"] });
    } else setValue(latest);
    return () => {
      listeners.delete(setValue);
      if (!listeners.size && stop) {
        stop();
        stop = null;
        latest = null;
      }
    };
  }, []);
  return value;
}

const fmt = (x) => x.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const change = (x) => (isNum(x) ? `${x > 0 ? "+" : ""}${x.toFixed(2)}%` : "—");

/** as="tile": a small block (label, price, change). Otherwise one line, with the price when `price`. */
export default function SensexNow({ as = "line", price = false, className = "" }) {
  const s = useSensex();
  if (!s || !isNum(s.last)) return null;
  const tone = s.changePct > 0 ? "is-up" : s.changePct < 0 ? "is-down" : "";
  if (as === "tile")
    return (
      <div className={className}>
        <small>SENSEX</small>
        <b>
          {fmt(s.last)} <span className={tone}>{change(s.changePct)}</span>
        </b>
      </div>
    );
  return <span className={`${className} ${tone}`.trim()}>{price ? `SENSEX ${fmt(s.last)} (${change(s.changePct)})` : `SENSEX ${change(s.changePct)}`}</span>;
}
