// The browser tab while a stock is on the Desk, as Zerodha Kite writes it: "INFY (NSE) 1151.3 - DrishtiAI" (29 Nov 2026, the
// owner). It follows the live stream tick by tick (also while the tab is in the background); without the stream it follows the
// polled quote. Leaving the Desk puts the name back.
import { useEffect } from "react";
import { BRAND } from "../../brand";

const isNum = (x) => typeof x === "number" && Number.isFinite(x) && x > 0;

export function tabTitle(symbol, last) {
  if (!symbol) return BRAND.name;
  return `${symbol} (NSE)${isNum(last) ? ` ${Number(last.toFixed(2))}` : ""} - ${BRAND.name}`;
}

/** @param store the live tick store  @param polled the polled quote's last price, used while there is no tick */
export function useTabTitle(symbol, store, polled) {
  useEffect(() => {
    if (!symbol) return undefined;
    const put = () => {
      const tick = store && store.get(symbol);
      const next = tabTitle(symbol, tick && isNum(tick.last) ? tick.last : polled);
      if (document.title !== next) document.title = next;
    };
    put();
    return store ? store.subscribe(symbol, put) : undefined;
  }, [symbol, store, polled]);

  useEffect(
    () => () => {
      document.title = BRAND.name;
    },
    [symbol]
  );
}
