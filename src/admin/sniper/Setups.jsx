// The set-ups that must prove themselves (28 Dec 2026; server/setupfactory.js), in Research, under Set-ups (1 Jan 2027; it was under the sniper on the Watchlist). What is on
// trial is paper and says so; only a proven one gets a button, and that opens the order ticket: nothing is sent from here.
import React from "react";
import { useTrade } from "../stock/trade/TradeContext";
import { rs } from "../exitguard/ExitGuard";
import { useSniper } from "./store";

const isNum = (x) => typeof x === "number" && Number.isFinite(x);
const R = (x) => (isNum(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(2)}R` : "—");
const STAGE = { proven: "Proven", trial: "On trial (paper)", retired: "Retired", dropped: "Dropped" };
const n = (x) => Number(x || 0).toLocaleString("en-IN");

const pct = (x) => (isNum(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(2)}%` : "—");

/** The overnight pair (server/market/nightpair.js): one stock bought, one sold short, paper until it has proved itself. */
function Pair({ p, trade }) {
  if (!p) return null;
  const w = p.wide;
  const proven = p.stage === "proven" || Boolean(w && w.stage === "proven" && w.on);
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
      {w && (
        <p className="sn-note">
          <b>Only on wide mornings: {STAGE[w.stage]}.</b> The same pair, counted only when the stocks’ gaps lie {w.from} times as far apart as usual or more.{" "}
          {isNum(w.today) ? `This morning: ${w.today.toFixed(2)} times, ${w.on ? "such a morning" : "not one"}. ` : ""}
          {w.past && w.past.days ? `Replayed on ${n(w.past.days)} such days: ${pct(w.past.gross)} before costs, ${pct(w.past.net)} after them. ` : ""}
          {w.now && w.now.days ? `Since it went on trial: ${pct(w.now.net)} after costs over ${w.now.days} days. ` : ""}
          {w.why || (w.next ? `Judged after ${w.next} more such days.` : "")}
        </p>
      )}
    </div>
  );
}

/** The opening trades (server/market/openjump.js): what opened far from the others outside the NIFTY 100, either side, on paper until proven. */
function Jump({ p, trade }) {
  if (!p) return null;
  return (
    <div className="sn-pair" role="group" aria-label="Opening trades">
      <h4>Opening trades: {p.forms.some((f) => f.stage === "proven") ? STAGE.proven : p.forms.some((f) => f.stage === "trial") ? STAGE.trial : "None on trial"}</h4>
      <p className="sn-note">
        NIFTY 500 stocks outside the NIFTY 100 that opened far from the others. In at 9:20 AM, stop {p.stopPct}%. The list is ready from 9:16 and priced again at 9:20. Five minutes late, most of it is gone.
      </p>
      {p.picks.length > 0 && (
        <ul className="sn-shots">
          {p.picks.map((x) => (
            <li key={x.form + x.symbol}>
              <b>{x.symbol}</b> {x.side === "long" ? "▲ buy" : "▼ sell short"} near {rs(x.entry)}, stop {rs(x.stop)}, out at {x.out} ({x.over}% from the middle stock).{" "}
              {x.stage === "proven" && trade ? (
                <button type="button" className="adm-btn" onClick={() => trade.openTicket({ symbol: x.symbol, exchange: "NSE", side: x.side === "long" ? "BUY" : "SELL", product: "MIS", type: "LIMIT", quantity: 1, price: x.entry, plan: { stop: x.stop, target: null, risk: null, source: "factory" }, note: `Proven on paper after it was chosen. Out at ${x.out}. Enter your own quantity.` })}>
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
      {p.forms.map((f) => (
        <p className="sn-note" key={f.id}>
          <b>{f.name}: {STAGE[f.stage]}.</b> {f.past && f.past.days ? `Replayed on ${n(f.past.days)} past days: ${pct(f.past.gross)} a trade before costs, ${pct(f.past.net)} after them, ${f.past.won}% of days won, worst day ${pct(f.past.worst)}. ` : "Not enough stored history yet. "}
          {f.now && f.now.days ? `Since it went on trial: ${pct(f.now.net)} a trade after costs over ${f.now.days} days. ` : "No new day on trial yet. "}
          {f.why || (f.next ? `Judged after ${f.next} more days with a trade.` : "")}
        </p>
      ))}
      {p.search && (
        <p className="sn-note">
          Searched by itself on {n(p.search.days)} stored days: {p.search.passed} of {p.search.tried} forms, buying and selling, paid after costs on both the older and the newer days. It searches again after every 20 sessions.
        </p>
      )}
    </div>
  );
}

/** The learned ranking (server/market/dayrank.js): the stock that should do best and the one that should do worst until the square-off. */
function Rank({ p, trade }) {
  if (!p) return null;
  const has = (k) => p.forms.some((f) => f.stage === k);
  const say = (x) => (isNum(x) ? (Math.abs(x) < 0.005 ? "nothing" : x < 0.02 ? "very little" : "a little") : "nothing");
  return (
    <div className="sn-pair" role="group" aria-label="Learned ranking">
      <h4>Learned ranking: {has("proven") ? STAGE.proven : has("trial") ? STAGE.trial : STAGE.dropped}</h4>
      <p className="sn-note">At 10:15 and 11:15 AM the desk puts the NIFTY 100 in order, by what it learned from five years of sessions: the first is the one to buy, the last the one to sell short, both out at the square-off. It learns again every 20 sessions.</p>
      {p.picks.length > 0 && (
        <ul className="sn-shots">
          {p.picks.map((x) => (
            <li key={x.form + x.symbol}>
              {x.when}: <b>{x.symbol}</b> {x.side === "long" ? "▲ buy" : "▼ sell short"} near {rs(x.entry)}, stop {rs(x.stop)} ({x.stopPct}%).{" "}
              {x.stage === "proven" && trade ? (
                <button type="button" className="adm-btn" onClick={() => trade.openTicket({ symbol: x.symbol, exchange: "NSE", side: x.side === "long" ? "BUY" : "SELL", product: "MIS", type: "LIMIT", quantity: 1, price: x.entry, plan: { stop: x.stop, target: null, risk: null, name: "Learned ranking" } })}>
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
      {p.forms.map((f) => (
        <p className="sn-note" key={f.id}>
          <b>
            {f.at}: {STAGE[f.stage]}.
          </b>{" "}
          {f.past && f.past.days ? `Replayed on ${n(f.past.days)} sessions it had not learned from: ${pct(f.past.gross)} a trade before costs, ${pct(f.past.net)} after them, ${f.past.won}% of days won. Its order tells ${say(f.past.ic)} about what follows. ` : ""}
          {f.now && f.now.days ? `Since ${f.since}: ${pct(f.now.net)} a trade after costs over ${f.now.days} days. ` : "No new day on trial yet. "}
          {f.why || (f.next ? `Judged after ${f.next} more days.` : "")}
        </p>
      ))}
    </div>
  );
}

const clock = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")} AM`;
/** What no price bar holds (server/newinfo.js): deliveries, futures and options of the evening before, and what they were worth the next day. */
function Info({ p }) {
  if (!p) return null;
  const { files: f, study: q, forms } = p;
  const passed = q ? q.rows.filter((r) => r.pass) : [];
  return (
    <div className="sn-pair" role="group" aria-label="New information">
      <h4>New information: {forms.some((x) => x.stage === "proven") ? STAGE.proven : forms.some((x) => x.stage === "trial") ? STAGE.trial : q ? "Nothing paid yet" : f.read < f.wanted ? "Being collected" : "Being measured"}</h4>
      <p className="sn-note">What no chart shows: the futures build-up, the options and the deliveries the exchange published the evening before. {n(f.read)} of {n(f.wanted)} sessions read{f.error && f.read < f.wanted ? "; the exchange did not answer last time and is asked again by itself" : ""}.</p>
      {q && (
        <p className="sn-note">
          Measured on {n(q.sessions)} sessions ({q.from} to {q.to}), after costs: {passed.length} of {q.tried} figures paid beyond luck by themselves.{" "}
          {passed.length === 0 && q.rows[0] && isNum(q.rows[0].net) ? `The best was “${q.rows[0].name}” at ${clock(q.rows[0].at)}: ${pct(q.rows[0].net)} a trade, score ${q.rows[0].t}; luck alone reaches ${q.luck95}.` : ""}
        </p>
      )}
      {q &&
        q.ranks
          .filter((r) => r.more)
          .map((r) => (
            <p className="sn-note" key={r.at}>
              <b>Learned ranking, {clock(r.at)}:</b> {pct(r.base.net)} a trade after costs without them, {pct(r.more.net)} with them, over {n(r.more.days)} sessions it had not learned from.
            </p>
          ))}
      {forms.map((x) => (
        <p className="sn-note" key={x.id}>
          <b>{STAGE[x.stage]}:</b> {x.text}. {x.now.days ? `${R(x.now.R)} a day over ${x.now.days} new days. ` : "No new day on trial yet. "}
          {x.why || (x.next ? `Judged after ${x.next} more days.` : "")}
        </p>
      ))}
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
    : `${v.proven ? `${v.proven} proven` : "None proven yet"}, ${v.trial} on trial on paper.${v.proven || (v.pair && v.pair.stage === "proven") || (v.jump && v.jump.forms.some((f) => f.stage === "proven")) || (v.rank && v.rank.forms.some((f) => f.stage === "proven")) ? "" : " Nothing here is ready for real money."}`;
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
      <Info p={v.info} />
      <Rank p={v.rank} trade={trade} />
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
            {q.caution ? ` ${q.caution}` : ""}
          </p>
        )}
        {v.history && v.history.stocks < v.history.wanted && <p className="sn-note">Older history: {v.history.stocks} of {v.history.wanted} stocks downloaded{v.history.running ? ", running now" : ""}. More history makes the test for luck stricter and fairer.</p>}
        <p className="sn-note">Every evening each set-up on trial gets the new session on paper, after charges and slippage. It is judged only after a fixed number of trading days, so a lucky week proves nothing. One that loses is dropped for good, and a proven one is retired when it stops paying. R is the distance from entry to stop. A proven set-up can still lose tomorrow.</p>
      </details>
    </section>
  );
}

/** For a page of its own: read from the sniper's one copy, so no second question is asked of the server. */
export function ProvingSetups() {
  const v = useSniper();
  return v ? <Setups v={v.factory} /> : null;
}
