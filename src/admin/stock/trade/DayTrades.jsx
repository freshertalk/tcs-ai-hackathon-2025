// "Day's trades" (2 January 2027): the stocks traded on one day, each with what became of it — docs/architecture/84-days-trades.md.
// It always opens on today; another day is read from the record (server/daytrades.js). It shows; it sends no order.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { everyVisible } from "../../visible";
import { DateField } from "../../DatePicker";
import { SectionHead } from "../../ux/PageKit";
import Skeleton from "../../ux/Skeleton";
import "./day-trades.css";

const WAY = { long: "Long", short: "Short", holdings: "Sold from holdings" };
const STATUS = { open: "Open", partly: "Partly closed", closed: "Closed" };
const PRODUCT = { MIS: "Intraday", CNC: "Delivery", MTF: "Margin (MTF)" };
const price = (x) => Number(x).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const count = (x) => Number(x).toLocaleString("en-IN");
const clock = (ms) => new Date(ms).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase();
const dayText = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" });
/** "Long", "Long, then short", "Sold from holdings, then long" */
export const wayText = (ways) => ways.map((w, i) => (i ? WAY[w].toLowerCase() : WAY[w])).join(", then ");
const productText = (r) => PRODUCT[r.product] || r.product || (r.intraday ? "Intraday" : "Delivery");

const Side = ({ x }) =>
  x ? (
    <>
      <b>{count(x.qty)}</b> <span className="dt-at">@ {price(x.avg)}</span>
    </>
  ) : (
    "—"
  );

function Row({ r, live, past, open, onToggle, onOpen }) {
  const id = `dt-${r.key.replace(/[^A-Za-z0-9]/g, "-")}`;
  const none = live ? <span data-tip="Not read from Zerodha yet.">—</span> : <small className="dt-none">Not recorded</small>;
  return (
    <>
      <tr className={`dt-row ${open ? "is-open" : ""}`} onClick={(e) => !e.target.closest("button") && onToggle()}>
        <th scope="row">
          {onOpen && r.exchange === "NSE" ? (
            <button type="button" className="dt-name" onClick={() => onOpen(r.symbol)} aria-label={`Open ${r.symbol} on the Desk`}>
              {r.symbol}
            </button>
          ) : (
            <b>{r.symbol}</b>
          )}{" "}
          <small>{r.exchange === "BSE" ? `${productText(r)} · BSE` : productText(r)}</small>
        </th>
        <td data-label="Status">
          <span className={`dt-status dt-status--${r.status}`}>{STATUS[r.status]}</span>
        </td>
        <td data-label="Position">{wayText(r.ways)}</td>
        <td data-label="Bought" className="is-num">
          <Side x={r.bought} />
        </td>
        <td data-label="Sold" className="is-num">
          <Side x={r.sold} />
        </td>
        <td data-label="Still open" className="is-num">{count(r.open)}</td>
        <td data-label="Circuit (lower – upper)" className="is-num">{r.lower && r.upper ? `${price(r.lower)} – ${price(r.upper)}` : none}</td>
        <td data-label="MIS square-off" className="is-num">{!r.squares ? <span data-tip="Delivery shares are not squared off.">—</span> : r.squareOff || none}</td>
        <td className="dt-more">
          <button type="button" aria-expanded={open} aria-controls={id} aria-label={`${open ? "Hide" : "Show"} the orders of ${r.symbol}`} onClick={onToggle}>
            <i aria-hidden="true" />
          </button>
        </td>
      </tr>
      {open && (
        <tr className="dt-detail" id={id}>
          <td colSpan={9}>
            <div className="dt-fills">
              {r.moved && (
                <p>
                  {count(r.moved.qty)} converted from {PRODUCT[r.product].toLowerCase()} to {PRODUCT[r.moved.to].toLowerCase()}.
                </p>
              )}
              {past && r.intraday && r.open > 0 && !r.moved && <p>No closing trade is on record: the shares were converted to delivery, or a trade is missing here.</p>}
              <ol aria-label={`Orders in ${r.symbol}, oldest first`}>
                {r.orders.map((o) => (
                  <li key={`${o.at}${o.side}${o.qty}`}>
                    <time>{clock(o.at)}</time>
                    <span className={`tr-side-tag tr-side-tag--${o.side === "SELL" ? "sell" : "buy"}`}>{o.side === "SELL" ? "Sell" : "Buy"}</span>
                    <span>
                      <Side x={o} />
                    </span>
                    {o.n > 1 && <small>{o.n} fills</small>}
                  </li>
                ))}
              </ol>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

export default function DayTrades({ onOpen }) {
  const [asked, setAsked] = useState(""); // "" = today, whatever day that is when it is read
  const [st, setSt] = useState({ data: null, error: "" });
  const [openRow, setOpenRow] = useState("");
  const turn = useRef(0);

  const load = useCallback((day) => {
    const mine = (turn.current += 1); // an answer for a day no longer asked for is dropped
    return api(`/api/admin/trading/day-trades${day ? `?date=${day}` : ""}`)
      .then((data) => mine === turn.current && setSt({ data, error: "" }))
      .catch((e) => mine === turn.current && setSt((s) => ({ data: s.data, error: e.message })));
  }, []);
  useEffect(() => {
    load(asked);
    return asked ? undefined : everyVisible(() => load(""), 15000, { topics: ["trading"] }); // only the running day changes by itself
  }, [asked, load]);

  const go = (day) => {
    const d = st.data;
    setOpenRow("");
    setSt({ data: null, error: "" });
    setAsked(d && day === d.today ? "" : day);
  };
  const d = st.data;
  const [nav, setNav] = useState(null); // the day's neighbours stay usable while the next day is read
  useEffect(() => {
    if (d) setNav(d);
  }, [d]);
  const shown = asked || (nav && nav.today) || "";
  const isToday = !asked;
  const c = d && d.counts;

  const head = (
    <SectionHead
      title="Day’s trades"
      sub={d && c.stocks ? `${c.stocks} stock${c.stocks === 1 ? "" : "s"} traded · ${c.open} open · ${c.closed} closed` : d ? dayText(d.date) : "Reading the day…"}
      actions={
        <span className="dt-nav">
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" aria-label="The trading day before" disabled={!d || !d.first || d.date <= d.first} onClick={() => go(d.prev)}>
            ‹
          </button>
          <DateField value={shown} min={(nav && nav.first) || undefined} max={(nav && nav.today) || undefined} onChange={(v) => v && v !== shown && go(v)} title="Day" />
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" aria-label="The next trading day" disabled={!d || !d.next} onClick={() => go(d.next)}>
            ›
          </button>
          {!isToday && (
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => go((nav && nav.today) || "")}>
              Today
            </button>
          )}
        </span>
      }
    />
  );

  const note = !d
    ? ""
    : d.error
    ? d.error
    : isToday && !d.connected
    ? `Zerodha is not connected${d.rows.length ? d.savedAt ? `: the list as last saved at ${clock(Date.parse(d.savedAt))}` : ": the trades already in the Journal" : ". Log in to Kite to see today’s trades"}.`
    : "";
  return (
    <section className="an-card tr-card dt">
      {head}
      {st.error && <p className="adm-alert">{st.error}</p>}
      {note && <p className="tr-note is-warn">{note}</p>}
      {!d && !st.error && <Skeleton label="Reading the day’s trades…" lines={4} />}
      {d && d.rows.length === 0 && (
        <p className="tr-empty">
          {d.closed ? `The market was closed on this day (${d.closed}).` : isToday ? "No trades today." : "No trades on this day."}{" "}
          {d.last && (
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => go(d.last)}>
              Last day with trades: {dayText(d.last)}
            </button>
          )}
        </p>
      )}
      {d && d.rows.length > 0 && (
        <div className="bt__scroll">
          <table className="an-table tr-table dt-table">
            <thead>
              <tr>
                <th scope="col">Stock</th>
                <th scope="col">Status</th>
                <th scope="col">Position</th>
                <th scope="col" className="is-num">Bought</th>
                <th scope="col" className="is-num">Sold</th>
                <th scope="col" className="is-num">Still open</th>
                <th scope="col" className="is-num">Circuit (lower – upper)</th>
                <th scope="col" className="is-num">MIS square-off</th>
                <th scope="col">
                  <span className="adm-sr">Orders</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {d.rows.map((r) => (
                <Row key={r.key} r={r} live={d.live} past={!isToday} open={openRow === r.key} onToggle={() => setOpenRow((k) => (k === r.key ? "" : r.key))} onOpen={onOpen} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {d && d.others > 0 && <p className="tr-note">{d.others} trade{d.others === 1 ? "" : "s"} outside shares (futures, options) not listed here.</p>}
    </section>
  );
}
