// Price alerts, the part that is plain arithmetic: has the price reached the level?

const fin = (x) => typeof x === "number" && Number.isFinite(x);

/** An alert on a crossing of the day's VWAP (1 Jan 2027): its level moves, so the server watches it, not the page. */
export const moving = (alert) => Boolean(alert) && alert.on === "vwap";

/** Has a waiting alert's level been reached at this price? */
export function crossed(alert, last) {
  if (!alert || alert.firedAt || moving(alert) || !fin(last) || !fin(alert.price)) return false;
  return alert.dir === "above" ? last >= alert.price : last <= alert.price;
}

/** The waiting alerts whose level has been reached. priceOf(symbol) → the latest price or null */
export function due(alerts, priceOf) {
  return (alerts || []).filter((a) => crossed(a, priceOf(a.symbol)));
}

export const alertText = (a) => (moving(a) ? `${a.symbol} crossed ${a.dir} today’s VWAP` : `${a.symbol} ${a.dir === "above" ? "at or above" : "at or below"} ₹${a.price}`);

/** The words of one alert in the list: waiting ("rises to"), or fired ("rose to"). */
export function alertWords(a, fired = false) {
  if (moving(a)) return `${fired ? "crossed" : "crosses"} ${a.dir} today’s VWAP`;
  const to = a.dir === "above" ? (fired ? "rose to" : "rises to") : fired ? "fell to" : "falls to";
  return a.on === "dayhigh" ? `${fired ? "broke" : "breaks"} today’s high:` : a.on === "daylow" ? `${fired ? "broke" : "breaks"} today’s low:` : to;
}

/** What followed a fired alert: the move a quarter of an hour later, in the alert's own direction. */
export function afterText(a) {
  if (!a || !fin(a.afterPct)) return "";
  const way = a.afterPct > 0 ? "further" : a.afterPct < 0 ? "back" : "";
  return `15 minutes later: ${way ? `${Math.abs(a.afterPct).toFixed(2)}% ${way}` : "unchanged"}`;
}

/** How far the price is from the level, as a share of the level: "1.2% away". */
export function distancePct(alert, last) {
  if (!alert || moving(alert) || !fin(last) || !(alert.price > 0)) return null;
  return Math.round((Math.abs(alert.price - last) / alert.price) * 1000) / 10;
}
