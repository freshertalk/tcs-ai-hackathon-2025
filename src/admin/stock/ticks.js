// The step NSE trades a stock in, by its price (the server's market/ticks.js, for the arithmetic done on the page).
// 5 paise is right only from 250 to 1,000 rupees: a stop shown as 1,200.05 is not a price the exchange takes.
export function bandTick(price) {
  const p = Number(price) || 0;
  if (p < 250) return 0.01;
  if (p < 1000) return 0.05;
  if (p < 5000) return 0.1;
  if (p < 10000) return 0.5;
  if (p < 20000) return 1;
  return 5;
}

/** A price on its band's step (the nearest one); null for what is no number. */
export function onBand(x) {
  if (typeof x !== "number" || !Number.isFinite(x)) return null;
  const t = bandTick(x);
  return Math.round(Math.round(x / t) * t * 100) / 100;
}
