// What the Desk's first screen reads about a stock (31 Dec 2026): asked for in one request (api.js readTogether, server/reads.js)
// instead of one by one as each part of the page appears. A path here must be written exactly as the part that reads it writes it;
// one that nobody asks for within three seconds is simply dropped.
import { readTogether } from "../api";

const enc = encodeURIComponent;
const firstBars = () => (typeof window !== "undefined" && window.innerWidth < 700 ? 130 : 260);

export const stockReads = (symbol) => {
  const s = enc(symbol);
  const m = "/api/admin/market";
  return [`${m}/verdict/${s}`, `${m}/core/${s}`, `${m}/bestcast/${s}`, `${m}/morning/${s}`, `${m}/analysis/${s}?bars=${firstBars()}`, `${m}/intraday/${s}`, `${m}/ahead/${s}`, `${m}/news/${s}`, `${m}/edge/${s}`, `/api/admin/research/stock/${s}`];
};
const PAGE = ["/api/admin/market/status", "/api/admin/market/next-session", "/api/admin/market/context", "/api/admin/market/quotes", "/api/admin/ai/forecast"];

/** A stock opened on the Desk: its reads, before its parts ask for them. */
export const readStock = (symbol) => (symbol ? readTogether(stockReads(symbol)) : null);

/** The page itself opened at a stock's address: the page's reads as well, while its scripts are still arriving. */
export function readForAddress({ pathname = "", search = "" } = {}) {
  if (!/\/stock-report\/?$/.test(pathname)) return null;
  const q = new URLSearchParams(search);
  const symbol = String(q.get("s") || "").toUpperCase();
  if (!/^[A-Z0-9&._ -]{1,30}$/.test(symbol) || (q.get("view") && q.get("view") !== "desk")) return null;
  return readTogether([...PAGE, ...stockReads(symbol)]);
}
