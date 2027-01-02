// Which popup an alert is, and how long it stays true (28 Dec 2026). Used by ux/CriticalAlerts.jsx.
import { GOAL_KEY, noticeKey, orderKey, priceKey } from "./snack";

const MIN = 60000;

/** These have their own live card on every page, which knows when they end. */
export const CARDED = new Set(["exit-proposal", "sniper"]);
/** Older than this, a carded alert no longer rings as a desktop notification. */
export const LIFE_FRESH_MS = 2 * MIN;

/** One popup per subject: the plain note of the trading stream uses the same keys (stock/trade/TradeContext.jsx). */
export function keyOf(a) {
  const id = String(a.id || "");
  const order = /^order:([^:]+):/.exec(id);
  if (order) return orderKey(order[1]);
  const price = /^price:([^:]+)(:|$)/.exec(id);
  if (price) return priceKey(price[1]);
  const ops = /^ops:([^:]+):/.exec(id); // "live prices are back" takes the place of "live prices have stopped"
  if (ops) return `ops-${ops[1]}`;
  if (a.kind === "goal" || a.kind === "loss-limit") return GOAL_KEY;
  if (a.kind === "notice") return noticeKey(a.title);
  if (a.kind === "news" && a.symbol) return `news-${a.symbol}`; // the newest headline on a stock takes the older one's place
  return `crit-${a.seq}`;
}

/** How long an alert stays worth showing. Facts (a stop hit, a rejection, a lock, no stop-loss) stay until they are closed. */
export function lifeOf(a) {
  if (a.kind === "notice") return a.level === "danger" ? 60 * MIN : 15 * MIN;
  if (a.kind === "goal" || a.kind === "fill") return 15 * MIN;
  if (a.kind === "news") return 30 * MIN;
  if (a.kind === "price-alert") return 60 * MIN;
  if (a.kind === "ops" && a.level === "ok") return 5 * MIN; // the trouble is over
  return Infinity;
}

/** " · 1:05 pm" — when it happened, IST. */
export function timeOf(at) {
  const t = Date.parse(at);
  return Number.isFinite(t) ? ` · ${new Date(t).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}` : "";
}
