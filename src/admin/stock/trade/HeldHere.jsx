// "You hold this" on the Desk (29 Dec 2026). With a position open in the stock on screen, the first thing to know is not whether to
// buy it but how the trade stands: the size and the average, the live P&L, whether a stop-loss order is waiting in today's order
// book, and Exit. Prices come from the live book the top bar already reads; the order book is read when the page opens and each time
// an order or the position changes, wherever that was done. Exit and Place stop open the usual boxes: nothing is sent until it is confirmed there.
import React, { useEffect, useState } from "react";
import { api } from "../../api";
import { useTopics } from "../../live";
import { inr, isNum, num, pct, tone } from "../analyzer/format";
import { useLiveBook } from "./liveBook";
import { openPnl, openPnlPct, posKey, protection } from "./positionMath";
import { useTrade } from "./TradeContext";

const money = (x) => `${x > 0 ? "+" : x < 0 ? "−" : ""}₹${num(Math.abs(x))}`;

/** The open NSE positions in one stock, from the live book. */
export const heldIn = (book, symbol) => (book && book.available ? book.positions || [] : []).filter((p) => p.symbol === symbol && p.exchange === "NSE" && p.quantity !== 0);

/** The live call's stop for the side held, when it is on the right side of the price; "" lets the ticket ask for it. */
export function stopFor(p, picture, last) {
  const long = p.quantity > 0;
  const plan = picture && (long ? picture.buy : picture.sell);
  const stop = plan && plan.state === "in play" ? plan.stop : null;
  return isNum(stop) && isNum(last) && (long ? stop < last : stop > last) ? stop : "";
}

export default function HeldHere({ symbol, px, picture = null, old = null }) {
  const trade = useTrade();
  const held = heldIn(useLiveBook(), symbol);
  const any = held.length > 0;
  const version = trade ? trade.version : 0;
  const sizes = held.map((p) => `${p.product}:${p.quantity}`).join(",");
  // an order placed, filled or cancelled anywhere, the Kite app included: Zerodha tells the server, the server tells this page
  const [told, setTold] = useState(0);
  useTopics(["trading"], () => setTold((n) => n + 1));
  const [orders, setOrders] = useState(null); // null: not read, which is not the same as "no stop-loss order"
  const quiet = Boolean(old); // when prices come back the order book is read again too
  useEffect(() => {
    if (!any) return undefined;
    let alive = true;
    api("/api/admin/trading/orders")
      .then((d) => alive && setOrders(d.orders || null))
      .catch(() => alive && setOrders(null));
    return () => {
      alive = false;
    };
  }, [any, symbol, version, sizes, told, quiet]);
  if (!trade || !any) return null;
  const can = trade.enabled && trade.connected;
  return (
    <section className="hh" aria-label={`Your position in ${symbol}`}>
      {held.map((p) => {
        const long = p.quantity > 0;
        const size = Math.abs(p.quantity);
        const last = isNum(px) ? px : p.last;
        const pnl = openPnl(p, last);
        const g = protection(p, old ? null : orders); // Zerodha is not answering: the order book kept here may have changed since
        const bare = Math.max(0, size - g.stopQty);
        return (
          <div key={posKey(p)} className={`hh__row ${pnl > 0 ? "is-up" : pnl < 0 ? "is-down" : ""}`}>
            <p>
              You hold{" "}
              <b>
                {size} {long ? "long" : "short"}
              </b>{" "}
              at {inr(p.average)} <small>{p.product}</small>
            </p>
            <p className={`hh__pnl is-${tone(pnl)}`}>
              <b>{money(pnl)}</b> <small>{pct(openPnlPct(p, last))} before charges{old ? ", at an old price" : ""}</small>
            </p>
            <p className={`hh__stop${g.state === "none" || g.state === "partial" ? " is-bare" : ""}`}>
              {g.state === "covered"
                ? `Stop-loss order at ${inr(g.stop.price)}`
                : g.state === "partial"
                  ? `Stop-loss order covers ${g.stopQty} of ${size}`
                  : g.state === "none"
                    ? "No stop-loss order"
                    : "Order book not read"}
            </p>
            <span className="hh__act">
              {bare > 0 && g.state !== "unknown" && (
                <button
                  type="button"
                  className="adm-btn adm-btn--ghost adm-btn--sm"
                  disabled={!can}
                  onClick={() =>
                    trade.openTicket({
                      symbol: p.symbol,
                      exchange: p.exchange,
                      side: long ? "SELL" : "BUY",
                      product: p.product,
                      type: "SL-M",
                      closes: true,
                      quantity: bare,
                      trigger: stopFor(p, picture, last),
                      ltp: last,
                      note: `Stop-loss for your ${long ? "long" : "short"} of ${size} ${p.symbol}. A stop order lasts for today only. Nothing is sent until you confirm.`,
                    })
                  }
                  data-tip={can ? "Open a stop-loss order as a ticket. Nothing is sent until you confirm it." : "Turn trading on to place a stop from here."}
                >
                  Place stop
                </button>
              )}
              <button
                type="button"
                className="tr-btn tr-btn--exit"
                disabled={!can}
                onClick={() => trade.openExit(p, last)}
                data-tip={can ? `Close this position with a ${long ? "sell" : "buy"} order. You pick the quantity and confirm.` : "Turn trading on to exit from here."}
              >
                Exit
              </button>
            </span>
          </div>
        );
      })}
    </section>
  );
}
