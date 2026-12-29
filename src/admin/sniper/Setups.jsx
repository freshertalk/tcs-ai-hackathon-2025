// The set-ups that must prove themselves (28 Dec 2026; server/setupfactory.js), under the sniper on the Watchlist. What is on
// trial is paper and says so; only a proven one gets a button, and that opens the order ticket: nothing is sent from here.
import React from "react";
import { useTrade } from "../stock/trade/TradeContext";
import { rs } from "../exitguard/ExitGuard";

const isNum = (x) => typeof x === "number" && Number.isFinite(x);
const R = (x) => (isNum(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(2)}R` : "—");
const STAGE = { proven: "Proven", trial: "On trial (paper)", retired: "Retired", dropped: "Dropped" };
const n = (x) => Number(x || 0).toLocaleString("en-IN");

const pct = (x) => (isNum(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(2)}%` : "—");

/** The overnight pair (server/market/nightpair.js): one stock bought, one sold short, paper until it has proved itself. */
export function Pair({ p, trade }) {
  if (!p) return null;
  const proven = p.stage === "proven";
  return (
    <div className="sn-pair" role="group" aria-label="Overnight pair">
      <h4>
        Overnight pair: {STAGE[p.stage]}
      </h4>
      <p className="sn-note">Buys the stock that keeps falling overnight and is bought back by day, and sells short the one that does the opposite. In at 9:20 AM, stop {p.stopPct}% on each, out at the square-off. The market’s own direction cancels out.</p>
      {p.picks.length > 0 && (
        <ul className="sn-shots">
          {p.picks.map((x) => (
            <li key={x.symbol}>
              <b>{x.symbol}</b> {x.side === "long" ? "▲ buy" : "▼ sell short"} near {rs(x.entry)}, stop {rs(x.stop)}.{" "}
              {proven && trade ? (
                <button type="button" className="adm-btn" onClick={() => trade.openTicket({ symbol: x.symbol, exchange: "NSE", side: x.side === "long" ? "BUY" : "SELL", product: "MIS", type: "LIMIT", quantity: 1, price: x.entry, plan: { stop: x.stop, target: null, risk: null, source: "factory" }, note: "One half of the overnight pair. Take both or neither, with the same rupees in each." })}>
                  Open the ticket
                </button>
              ) : (
                <b>Paper only.</b>
              )}
            </li>
          ))}
        </ul>
      )}
      {p.note && <p className="sn-note">{p.note}</p>}
      <p className="sn-note">
        {p.past && p.past.days ? `Replayed on ${n(p.past.days)} past days: ${pct(p.past.gross)} a trade before costs, ${pct(p.past.net)} after them, ${p.past.won}% of days won, worst day ${pct(p.past.worst)}. ` : "There is not enough stored history to replay it yet. "}
        {p.now && p.now.days ? `Since it went on trial: ${pct(p.now.net)} a trade after costs over ${p.now.days} days. ` : "No new day on trial yet. "}
        {p.why || (p.next ? `Judged after ${p.next} more days with a pair.` : "")}
      </p>
    </div>
  );
}

/** The opening jump (server/market/openjump.js): what opened too high outside the NIFTY 100, sold short for the first hour, on paper until proven. */
export function Jump({ p, trade }) {
  if (!p) return null;
  const proven = p.stage === "proven";
  return (
    <div className="sn-pair" role="group" aria-label="Opening jump">
      <h4>Opening jump: {STAGE[p.stage]}</h4>
      <p className="sn-note">
        Sells short NIFTY 500 stocks outside the NIFTY 100 that opened {p.overPct}% or more above the middle stock. In at 9:20 AM, stop {p.stopPct}%, bought back at 10:15 AM. The list is ready from 9:16. Five minutes late, most of it is gone.
      </p>
      {p.picks.length > 0 && (
        <ul className="sn-shots">
          {p.picks.map((x) => (
            <li key={x.symbol}>
              <b>{x.symbol}</b> ▼ sell short near {rs(x.entry)}, stop {rs(x.stop)} (opened {x.over}% above the middle).{" "}
              {proven && trade ? (
                <button type="button" className="adm-btn" onClick={() => trade.openTicket({ symbol: x.symbol, exchange: "NSE", side: "SELL", product: "MIS", type: "LIMIT", quantity: 1, price: x.entry, plan: { stop: x.stop, source: "factory" } })}>
                  Open the ticket
                </button>
              ) : (
                <b>Paper only.</b>
              )}
            </li>
          ))}
        </ul>
      )}
      {p.note && <p className="sn-note">{p.note}</p>}
      <p className="sn-note">
        {p.past && p.past.days ? `Replayed on ${n(p.past.days)} past days: ${pct(p.past.gross)} a trade before costs, ${pct(p.past.net)} after them, ${p.past.won}% of days won, worst day ${pct(p.past.worst)}. ` : "Not enough stored history yet. "}
        {p.now && p.now.days ? `Since it went on trial: ${pct(p.now.net)} a trade after costs over ${p.now.days} days. ` : "No new day on trial yet. "}
        {p.why || (p.next ? `Judged after ${p.next} more days with a jump.` : "")}
      </p>
    </div>
  );
}

export default function Setups({ v }) {
  const trade = useTrade();
  if (!v) return null;
  const q = v.search;
  const sum = v.running
    ? "The evening’s work is running."
    : !q
    ? "The first search has not run yet. It runs in the evening by itself."
    : `${v.proven ? `${v.proven} proven` : "None proven yet"}, ${v.trial} on trial on paper.${v.proven || (v.pair && v.pair.stage === "proven") || (v.jump && v.jump.stage === "proven") ? "" : " Nothing here is ready for real money."}`;
  return (
    <section className="sn" aria-label="Set-ups that prove themselves">
      <header className="sn-top">
        <h3>Set-ups that prove themselves</h3>
        <p className="sn-sum">{sum}</p>
      </header>
      {v.error && <p className="sn-note">Last evening’s work did not finish: {v.error}. It is tried again by itself.</p>}
      {v.note && <p className="sn-note">{v.note}</p>}
      {v.picks.length > 0 && (
        <ul className="sn-shots">
          {v.picks.map((p) => (
            <li key={`${p.setup}${p.symbol}`}>
              <b>{p.symbol}</b> {p.side === "long" ? "▲ long" : "▼ short"} at {new Date(p.at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}: near {rs(p.entry)}, stop {rs(p.stop)}
              {p.target ? `, target ${rs(p.target)}` : ", out by the close"}. {p.name}.{" "}
              {p.stage === "proven" && trade ? (
                <button
                  type="button"
                  className="adm-btn"
                  onClick={() => trade.openTicket({ symbol: p.symbol, exchange: "NSE", side: p.side === "long" ? "BUY" : "SELL", product: "MIS", type: "LIMIT", quantity: 1, price: p.entry, plan: { stop: p.stop, target: p.target, risk: null, source: "factory" }, note: `${p.name}. Proven on paper after it was chosen. Enter your risk to size it.` })}
                >
                  Open the ticket
                </button>
              ) : (
                <b>Paper only.</b>
              )}
            </li>
          ))}
        </ul>
      )}
      <Jump p={v.jump} trade={trade} />
      <Pair p={v.pair} trade={trade} />
      <details className="sn-more-box">
        <summary>How each one is doing{q ? `, and what ${n(q.tried)} combinations showed` : ""}</summary>
        {v.setups.length > 0 && (
          <ul className="sn-shots">
            {v.setups.map((s) => (
              <li key={s.id}>
                <b>{STAGE[s.stage]}:</b> {s.name}. In the past {R(s.past.R)} a trade over {n(s.past.n)} trades; since it was chosen {s.now.days ? `${R(s.now.R)} a day over ${s.now.days} trading days` : "no new session yet"}. {s.why || (s.next ? `Judged after ${s.next} more trading days on which it trades.` : "")}
              </li>
            ))}
          </ul>
        )}
        {q && (
          <p className="sn-note">
            {q.available
              ? `Searched ${q.stocks} stocks over ${n(q.sessions)} sessions (${q.from} to ${q.to}). ${n(q.positive)} of ${n(q.fair)} combinations with enough trades ended above zero after costs. The best one scores ${q.bestT}; luck alone reaches ${q.luck95} in 1 of 20 tries. ${q.passed ? `${q.passed} passed on sessions kept aside for the test.` : "None passed the test for luck."}`
              : q.reason}
          </p>
        )}
        {v.history && v.history.stocks < v.history.wanted && <p className="sn-note">Older history: {v.history.stocks} of {v.history.wanted} stocks downloaded{v.history.running ? ", running now" : ""}. More history makes the test for luck stricter and fairer.</p>}
        <p className="sn-note">Every evening each set-up on trial gets the new session on paper, after charges and slippage. It is judged only after a fixed number of trading days, so a lucky week proves nothing. One that loses is dropped for good, and a proven one is retired when it stops paying. R is the distance from entry to stop. A proven set-up can still lose tomorrow.</p>
      </details>
    </section>
  );
}
