// The Desk's intraday data (2 January 2027). The owner: "ye chart … ko hta kr yha pe Intraday trading ke hisab se best data
// display krwa dena, chart mai kite se le lunga." It stands where the chart stood, beside the call and the plan, and answers what a
// chart is read for, in figures:
//
//   the clock      what is left for new entries and before the square-off
//   the move       1, 5, 15, 30 and 60 minutes, and since the open
//   the ranges     how far the price may go in 5, 15 and 60 minutes and by the close, on one scale
//   the tape       pace, volume against the usual, trend, the market and the sector
//   the book       five bids and offers, live, and the pressure
//   the volume     at which prices the day's shares changed hands
//   the day        quarter of an hour by quarter of an hour
//
// Nothing is fetched here: every figure comes from what the Desk already holds. The levels stand in Key levels, right under it.
import React, { useMemo, useState } from "react";
import { adminPath } from "../../paths";
import { compact, day, inr, isNum, num, pct, tone } from "./format";
import { moveOver, profile, ranges, spell, steps } from "./dayData";
import OrderBook from "./OrderBook";

const enc = encodeURIComponent;
const STEPS = 6; // an hour and a half; the rest on a press
/** The stock's own chart in Kite (it opens with the trader's Kite login). */
const kiteChart = (symbol, token) => `https://kite.zerodha.com/markets/ext/chart/web/ciq/NSE/${enc(symbol)}/${token}`;
const clock12 = (t) => {
  const [h, m] = t.split(":").map(Number);
  return `${h > 12 ? h - 12 : h}:${String(m).padStart(2, "0")}`;
};
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "");

function Part({ title, note, wide = false, children }) {
  return (
    <section className={`idt__part${wide ? " is-wide" : ""}`} aria-label={title}>
      <h4>
        {title}
        {note ? <small>{note}</small> : null}
      </h4>
      {children}
    </section>
  );
}

function Moves({ items }) {
  return (
    <dl className="idt__moves" aria-label="The move so far">
      {items.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd className={`is-${tone(v)}`}>{pct(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Every horizon on one scale, the price now in the middle: dark is 7 in 10, light is 9 in 10. */
function Ranges({ rows, price }) {
  const far = Math.max(...rows.map((r) => Math.max((r.high90 || r.high) - price, price - (r.low90 || r.low)))) || 1;
  const at = (v) => Math.max(0, Math.min(100, 50 + ((v - price) / far) * 50));
  const box = (lo, hi) => ({ left: `${at(lo).toFixed(1)}%`, width: `${(at(hi) - at(lo)).toFixed(1)}%` });
  return (
    <ul className="idt__ranges">
      {rows.map((r) => (
        <li key={r.id} data-tip={isNum(r.low90) ? `On 9 of 10 occasions it stays between ${inr(r.low90)} and ${inr(r.high90)}.` : undefined}>
          <span className="idt__rk">{r.label}</span>
          <b>{num(r.low)}</b>
          <span className="idt__bar" aria-hidden="true">
            {isNum(r.low90) ? <i className="is-90" style={box(r.low90, r.high90)} /> : null}
            <i style={box(r.low, r.high)} />
          </span>
          <b>{num(r.high)}</b>
          <em>±{(((r.high - r.low) / 2 / price) * 100).toFixed(2)}%</em>
        </li>
      ))}
    </ul>
  );
}

function Tape({ rows }) {
  return (
    <dl className="idt__tape">
      {rows.map(([k, v, sub, t, tip]) => (
        <div key={k} data-tip={tip}>
          <dt>{k}</dt>
          <dd className={t ? `is-${t}` : undefined}>
            {v}
            {sub ? <small>{sub}</small> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Volume({ p, price }) {
  const most = p.top.share || 1;
  const where = price > p.top.high ? "The price is above it." : price < p.top.low ? "The price is below it." : "The price is inside it now.";
  return (
    <>
      <ol className="idt__vol">
        {p.rows.map((r) => {
          const here = price >= r.low && price < r.high;
          return (
            <li key={r.low} className={`${r.top ? "is-top" : ""}${here ? " is-here" : ""}`.trim() || undefined}>
              <span>
                {num(r.low, 1)} – {num(r.high, 1)}
              </span>
              <i aria-hidden="true">
                <u style={{ width: `${((r.share / most) * 100).toFixed(1)}%` }} />
              </i>
              <b>{Math.round(r.share * 100)}%</b>
            </li>
          );
        })}
      </ol>
      <p className="idt__note">
        Most shares changed hands at {inr(p.top.low, 1)} to {inr(p.top.high, 1)}. {where}
      </p>
    </>
  );
}

function Steps({ rows, today }) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, STEPS);
  return (
    <>
      <div className="idt__scroll">
        <table className="idt__steps">
          <thead>
            <tr>
              <th scope="col">Time</th>
              <th scope="col">Close</th>
              <th scope="col">Move</th>
              <th scope="col">Low – high</th>
              <th scope="col">Volume</th>
              <th scope="col">Against VWAP</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((s) => (
              <tr key={s.from}>
                <th scope="row">
                  {clock12(s.from)} – {clock12(s.to)}
                  {s.open && today ? <small>running</small> : null}
                </th>
                <td>{num(s.close)}</td>
                <td className={`is-${tone(s.movePct)}`}>{pct(s.movePct)}</td>
                <td>
                  {num(s.low)} – {num(s.high)}
                </td>
                <td>
                  <span className="idt__v">
                    <i aria-hidden="true">
                      <u style={{ width: `${(s.share * 100).toFixed(0)}%` }} />
                    </i>
                    {compact(s.volume)}
                  </span>
                </td>
                <td className={`is-${tone(s.vsVwapPct)}`}>{pct(s.vsVwapPct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > STEPS ? (
        <button type="button" className="kl__more" aria-expanded={all} onClick={() => setAll((x) => !x)}>
          {all ? "The newest only" : `The whole day (${rows.length} rows)`}
        </button>
      ) : null}
    </>
  );
}

const TREND = { up: "up", "up, pausing": "up", down: "down", "down, pausing": "down" };
const paceWord = (x) => (x >= 1.15 ? "livelier than usual" : x <= 0.87 ? "quieter than usual" : "about usual");

/**
 * @param v       the desk verdict (its day call, its 5-minute bars)
 * @param cast    the combined 5/15-minute forecast with the lines for the hour and the day and the pace, or null when it is old
 * @param book    { streaming, marketHours } while Zerodha is connected, else null
 */
export default function IntradayData({ symbol, v, cast, quote, price, book = null }) {
  const ok = Boolean(v && v.available);
  const tape = ok && v.tape && v.tape.bars && v.tape.bars.length ? v.tape : null;
  const bars = tape ? tape.bars : null;
  const today = Boolean(tape && tape.today);
  const d = ok && v.day && v.day.available ? v.day : null;
  const m = (d && d.movement) || {};
  const fast = d && d.fast && d.fast.available ? d.fast : null;
  const s = d && d.session && d.session.open ? d.session : null;
  const rows = useMemo(() => steps(bars), [bars]);
  const vol = useMemo(() => profile(bars), [bars]);
  const far = (cast && cast.available && cast.ahead) || null;
  const next = ranges(cast && cast.available ? cast.horizons : [], far);
  const pace = far && far.pace ? far.pace : null;
  const first = bars ? bars[0] : null;

  const items = today
    ? [
        ["1 min", fast ? fast.m1Pct : null],
        ["5 min", fast ? fast.m5Pct : moveOver(bars, 5, price)],
        ["15 min", fast && isNum(fast.m15Pct) ? fast.m15Pct : m.m15Pct],
        ["30 min", m.m30Pct],
        ["1 hour", moveOver(bars, 60, price)],
        ["Since open", first && first.t === "09:15" ? ((price - first.o) / first.o) * 100 : m.fromOpenPct],
      ]
    : [];
  const facts = [];
  if (pace) facts.push(["Pace today", `${num(pace.day, 1)}×`, paceWord(pace.day), "", "How large this stock’s 5-minute moves have been today against its usual ones at these hours. The ranges beside it already count it."]);
  if (isNum(m.volumePace)) facts.push(["Volume so far", `${num(m.volumePace, 1)}×`, `the usual by now · ${compact(m.volume)}`, "", "Shares traded today against this stock’s usual by this time of day."]);
  if (fast && isNum(fast.volumeSurge)) facts.push(["Volume, last 5 min", `${num(fast.volumeSurge, 1)}×`, "the day’s average minute"]);
  if (fast) facts.push(["1-minute trend", cap(fast.trend), fast.structure === "no clear structure" ? "" : fast.structure, TREND[fast.trend] || ""]);
  for (const f of (d && d.marketFactors) || []) facts.push([/tide/i.test(f.name) ? "NIFTY" : /strength|nifty/i.test(f.name) ? "Against NIFTY" : f.name, f.reading, "", f.pts > 0 ? "up" : f.pts < 0 ? "down" : ""]);

  const market = (
    <Part title="Tape and market">
      <Tape rows={facts} />
    </Part>
  );
  const nothing = !tape && !next.length && !facts.length;
  return (
    <section className="an-card idt" aria-label="Intraday data">
      <header className="idt__head">
        <div>
          <h3>Intraday data</h3>
          <p>
            {s ? (
              <>
                {s.label}
                {s.minutesToCutoff > 0 ? (
                  <>
                    {" "}
                    · new entries for <b>{spell(s.minutesToCutoff)}</b>
                  </>
                ) : (
                  " · no new entries now"
                )}
                {s.minutesToSquareOff > 0 ? (
                  <>
                    {" "}
                    · square-off in <b>{spell(s.minutesToSquareOff)}</b>
                  </>
                ) : null}
              </>
            ) : tape && !today ? (
              `The session of ${day(tape.date, { weekday: "short", day: "numeric", month: "short" })}`
            ) : (
              "The market is closed"
            )}
          </p>
        </div>
        <nav aria-label="Charts">
          {quote && isNum(quote.token) ? (
            <a href={kiteChart(symbol, quote.token)} target="_blank" rel="noopener noreferrer" data-tip="This stock’s chart in Kite, in a new tab. Kite asks for your login when you are signed out.">
              Kite chart ↗
            </a>
          ) : null}
          <a href={adminPath(`/chart/${enc(symbol)}`)} target="_blank" rel="noopener noreferrer" data-tip="The desk’s own full-page chart, in a new tab.">
            Chart page ↗
          </a>
        </nav>
      </header>
      {s && isNum(s.elapsedPct) ? (
        <span className="idt__clock" role="img" aria-label={`${Math.round(s.elapsedPct)}% of the session is over`}>
          <i style={{ width: `${Math.max(0, Math.min(100, s.elapsedPct))}%` }} />
        </span>
      ) : null}

      {nothing ? (
        <p className="idt__note">The day’s figures come from Zerodha’s live data: they appear here once it is connected and the session has its first 5-minute bar.</p>
      ) : (
        <>
          {items.length ? <Moves items={items} /> : null}
          <div className="idt__grid">
            <div className="idt__col">
              {next.length ? (
                <Part title="How far it may go" note="stays inside 7 times in 10">
                  <Ranges rows={next} price={price} />
                  <p className="idt__note">A range, not a direction. {far ? "The lighter bar is 9 in 10." : ""}</p>
                </Part>
              ) : (
                facts.length > 0 && market
              )}
              {vol ? (
                <Part title={today ? "Where today’s volume traded" : "Where the volume traded"} note="share of the day">
                  <Volume p={vol} price={price} />
                </Part>
              ) : null}
            </div>
            <div className="idt__col">
              {next.length > 0 && facts.length > 0 ? market : null}
              {book ? (
                <section className="idt__part" aria-label="Order book">
                  <OrderBook symbol={symbol} streaming={book.streaming} marketHours={book.marketHours} quote={quote} brief />
                </section>
              ) : null}
            </div>
            {rows.length ? (
              <Part title="The day in quarter hours" note="newest first" wide>
                <Steps rows={rows} today={today} />
              </Part>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}
