// Journal → Green to Red (1 Jan 2027): every day of the period that stood in profit and ended at a loss, with its trades, what took it down
// and what these days share, made to be printed. The server works it all out (server/trading/greentored.js); this page reads and draws.

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Alert, Loading } from "../../ui";
import useRead from "../../useRead";
import { downloadCsv } from "./JournalPeriods";
import { dayWords, printPage } from "../../ux/print";
import "./greentored.css";

const rs = (x) => `₹${Math.round(Math.abs(Number(x) || 0)).toLocaleString("en-IN")}`;
const signed = (x) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${rs(x)}`;
const toneOf = (x) => (x > 0 ? "is-up" : x < 0 ? "is-down" : "");
const dayLabel = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const many = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
const price = (x) => (typeof x === "number" ? x.toFixed(2) : "—");
const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const FLOORS = [
  [1, "any profit"],
  [500, "₹500"],
  [1000, "₹1,000"],
  [2500, "₹2,500"],
  [5000, "₹5,000"],
];
export const CAUSES = {
  one: ["One big loss", "one trade gave back 60% or more of it"],
  many: ["Loss after loss", "three or more losing trades after the best"],
  few: ["A few losses", "one or two losing trades after the best"],
  charges: ["Charges", "the trades made money, the charges took more"],
  untimed: ["Not on record", "the best has no time, so what came after it is not known"],
  open: ["Open profit not booked", "most of the best was on positions not yet closed"],
};

/** Rows of a label, a bar and its figure, on one scale. */
function Bars({ rows, tone = "down" }) {
  const top = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="g2r-bars">
      {rows.map((r) => (
        <li key={r.label}>
          <span>
            {r.label}
            {r.note && <small>{r.note}</small>}
          </span>
          <i aria-hidden="true">
            <b className={`is-${tone}`} style={{ width: `${(r.value / top) * 100}%` }} />
          </i>
          <em>{r.text}</em>
        </li>
      ))}
    </ul>
  );
}

/** A day's best and its end on one line around zero, every day on the same scale. */
function Swing({ d, scale }) {
  return (
    <span className="g2r-swing" aria-hidden="true">
      <i className="is-down" style={{ width: `${(Math.abs(d.final) / scale) * 50}%` }} />
      <i className="is-up" style={{ width: `${(d.peak / scale) * 50}%` }} />
    </span>
  );
}

function TripRows({ d }) {
  return (
    <table className="g2r-trips">
      <thead>
        <tr>
          <th>In</th>
          <th>Out</th>
          <th>Stock</th>
          <th className="is-num">Qty</th>
          <th className="is-num">Entry → exit</th>
          <th className="is-num">Net</th>
          <th className="is-num">Day so far</th>
        </tr>
      </thead>
      <tbody>
        {d.trips.map((t, i) => (
          <tr key={i} className={t.best ? "is-best" : ""}>
            <td>{t.in}</td>
            <td>{t.clock}</td>
            <td>
              {t.symbol} <small>{t.side}</small>
            </td>
            <td className="is-num">{t.qty}</td>
            <td className="is-num">
              {price(t.entry)} → {price(t.exit)}
            </td>
            <td className={`is-num ${toneOf(t.net)}`}>{signed(t.net)}</td>
            <td className={`is-num ${toneOf(t.total)}`}>
              {signed(t.total)}
              {t.best && <small> best</small>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const why = (d) =>
  [
    CAUSES[d.cause][0],
    d.worst && `worst ${d.worst.symbol} ${signed(d.worst.net).replace("−", "−\u2060")}`,
    d.opened.trades > 0 && `${many(d.opened.trades, "new trade")} after the best`,
    d.bigger && "bigger size",
    d.again && "same stock again",
  ]
    .filter(Boolean)
    .join(" · ");

function DayTable({ data, open, onToggle }) {
  const scale = Math.max(1, ...data.days.map((d) => Math.max(d.peak, Math.abs(d.final))));
  const all = open === "all";
  return (
    <table className={onToggle ? "g2r-days is-screen" : "g2r-days"}>
      <thead>
        <tr>
          <th>Day</th>
          <th className="is-num">Best</th>
          <th className="is-num">Ended</th>
          <th className="is-num">Given back</th>
          <th className="is-num">Trades</th>
          <th className="is-num">Charges</th>
          <th className="g2r-swingcol">End and best</th>
          <th>What took it down</th>
        </tr>
      </thead>
      {data.days.map((d) => (
        <tbody key={d.date}>
          <tr>
            <th scope="row">
              {onToggle ? (
                <button type="button" aria-expanded={open === d.date} onClick={() => onToggle(d.date)} aria-label={`Trades of ${dayLabel(d.date)}`}>
                  {dayLabel(d.date)}
                </button>
              ) : (
                dayLabel(d.date)
              )}
            </th>
            <td className="is-num is-up" data-l="Best">
              {signed(d.peak)}
              <small>
                {d.peakClock || "time not known"}
                {d.source === "live" ? " · live" : ""}
              </small>
            </td>
            <td className="is-num is-down" data-l="Ended">
              {signed(d.final)}
              {d.redClock && <small>red from {d.redClock}</small>}
            </td>
            <td className="is-num" data-l="Given back">{rs(d.gaveBack)}</td>
            <td className="is-num" data-l="Trades">
              {d.trades}
              <small>
                {d.wins} won, {d.trades - d.wins} lost
              </small>
            </td>
            <td className="is-num" data-l="Charges">{rs(d.charges)}</td>
            <td className="g2r-swingcol">
              <Swing d={d} scale={scale} />
            </td>
            <td className="g2r-why">{why(d)}</td>
          </tr>
          {(all || open === d.date) && (
            <tr className="g2r-more">
              <td colSpan={8}>
                <TripRows d={d} />
              </td>
            </tr>
          )}
        </tbody>
      ))}
    </table>
  );
}

/** What is known and what is not, said the same on screen and on paper. */
function Notes({ data }) {
  return (
    <div className="g2r-notes">
      <p>
        Each day’s best is worked out from your closed trades in the order you closed them, after charges. Profit on positions still open at the time is not on record for those days, so the real best was often higher. Nothing is filled in by guess.
        {data.liveSince ? ` From ${dayWords(data.liveSince)} the daily goal also records the best live, open positions included: those are marked “live”.` : ""}
      </p>
      {data.bare.length > 0 && (
        <p>
          Recorded live, with no trades in the journal: {data.bare.map((b) => `${dayLabel(b.date)} (best ${signed(b.peak)}, ended ${signed(b.final)}, before charges)`).join("; ")}. They are not in the totals.
        </p>
      )}
      <p>
        A day’s other credits and debits (a delayed payment charge, an account fee) are not counted here; the Journal’s net for the day includes them.
        {data.untimed > 0 ? ` ${many(data.untimed, "day")} of these ${data.untimed === 1 ? "has" : "have"} a best with no time on record, and ${data.untimed === 1 ? "is" : "are"} in no hour below.` : ""}
      </p>
      {data.manual > 0 && <p>{many(data.manual, "losing day")} entered by hand {data.manual === 1 ? "has" : "have"} no trade times, so whether {data.manual === 1 ? "it was" : "they were"} ever green is not known.</p>}
    </div>
  );
}

function Shared({ data }) {
  const s = data.summary;
  const { red, kept } = data.habits;
  const week = data.weekdays.filter((w) => w.green);
  return (
    <div className="g2r-grid">
      <section>
        <h4>What took these days down</h4>
        <Bars rows={data.causes.map((c) => ({ label: CAUSES[c.id][0], note: CAUSES[c.id][1], value: c.days, text: `${many(c.days, "day")} · ${rs(c.gaveBack)}` }))} />
      </section>
      <section>
        <h4>When the best was reached</h4>
        <Bars tone="up" rows={data.hours.map((h) => ({ label: `${String(h.hour).padStart(2, "0")}:00`, value: h.days, text: many(h.days, "day") }))} />
      </section>
      <section>
        <h4>Green days that turned red, by weekday</h4>
        <Bars rows={week.map((w) => ({ label: WEEK[w.day], value: (w.red / w.green) * 100, text: `${w.red} of ${w.green}` }))} />
      </section>
      <section>
        <h4>What these days share</h4>
        <ul className="g2r-facts">
          <li>
            New trades opened after the best: <b>{s.opened.trades}</b> on {many(s.opened.days, "day")}, {s.opened.wins} won, together <b className={toneOf(s.opened.net)}>{signed(s.opened.net)}</b>.
          </li>
          <li>
            Those new trades were at least half as large again: <b>{many(s.bigger, "day")}</b>.
          </li>
          <li>
            Back into a stock that had already lost that day: <b>{many(s.again, "day")}</b>.
          </li>
          {data.keep && data.keep.days >= 5 && (
            <li data-tip="Every day your closed trades stood in profit, ended as you traded it, against ended at the first close that left it at that share of its best or less. Closed trades in their order: a fall on a position still open is not in it. The share the Daily goal warns at is set in Controls.">
              Stopping for the day at a share of its best, on your {data.keep.days} green days (as traded <b className={toneOf(data.keep.actual)}>{signed(data.keep.actual)}</b>):{" "}
              {data.keep.rows.map((r, i) => (
                <span key={r.pct}>
                  {i > 0 && "; "}at {r.pct}% <b className={toneOf(r.gain)}>{signed(r.gain)}</b> ({many(r.stopped, "day")} stopped)
                </span>
              ))}
              .
            </li>
          )}
          {red.trades !== null && kept.trades !== null && (
            <li>
              Trades a day: <b>{red.trades}</b> on these days, <b>{kept.trades}</b> on the {many(kept.days, "day")} that stayed green.
            </li>
          )}
        </ul>
      </section>
      {data.symbols.length > 0 && (
        <section>
          <h4>Stocks that lost the most after the best</h4>
          <Bars rows={data.symbols.map((x) => ({ label: x.symbol, value: -x.net, text: `${signed(x.net)} · ${many(x.trades, "trade")}` }))} />
        </section>
      )}
    </div>
  );
}

function Tiles({ s }) {
  return (
    <dl className="g2r-tiles">
      <div>
        <dt>Green days that turned red</dt>
        <dd>
          {s.red} <small>of {s.green}</small>
        </dd>
        <dd className="dd-sub"><small>{s.green ? Math.round((s.red / s.green) * 100) : 0}% of the days you were in profit</small></dd>
      </div>
      <div>
        <dt>At their best</dt>
        <dd className="is-up">{signed(s.atBest)}</dd>
        <dd className="dd-sub"><small>{s.red === 1 ? "that day" : `all ${s.red} days together`}</small></dd>
      </div>
      <div>
        <dt>Ended at</dt>
        <dd className="is-down">{signed(s.ended)}</dd>
        <dd className="dd-sub"><small>after {rs(s.charges)} of charges</small></dd>
      </div>
      <div>
        <dt>Given back</dt>
        <dd>{rs(s.gaveBack)}</dd>
        <dd className="dd-sub"><small>{s.red ? rs(s.gaveBack / s.red) : rs(0)} a day</small></dd>
      </div>
      <div>
        <dt>Trades</dt>
        <dd>{s.trades}</dd>
        <dd className="dd-sub"><small>{s.after.trades} closed after the best</small></dd>
      </div>
    </dl>
  );
}

export default function GreenToRed({ sel, kind, side, setup, filters, reportName, fileTag }) {
  const [min, setMin] = useState(1);
  const [open, setOpen] = useState("");
  const [trades, setTrades] = useState(true); // on paper: every trade of every day, or one line a day
  const [printing, setPrinting] = useState(false);
  const q = new URLSearchParams({ red: "1", min: String(min), period: sel.period, ...(sel.period === "custom" ? { from: sel.from, to: sel.to } : {}), ...(kind ? { kind } : {}), ...(side ? { side } : {}), ...(setup ? { setup } : {}) });
  const { data: got, error } = useRead(`/api/admin/trading/greendays?${q}`, { topics: ["trading"], hold: true });
  const data = got && Array.isArray(got.days) && got.causes ? got : null;
  const name = reportName("Green to Red");

  useEffect(() => {
    if (!printing) return undefined;
    const root = document.documentElement;
    root.classList.add("jr-printing");
    const end = printPage({ name, orientation: "portrait", margin: "11mm 10mm", onDone: () => setPrinting(false) });
    return () => {
      root.classList.remove("jr-printing");
      end();
    };
  }, [printing]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data) return error ? <Alert>{error}</Alert> : <Loading label="Reading your days…" />;
  const s = data.summary;
  const p = data.period;
  const span = p && p.fromDay ? `${p.label} · ${dayWords(p.fromDay)} to ${dayWords(p.toDay)}` : (p && p.label) || "All days";
  const csv = () =>
    downloadCsv(
      `green-to-red-${fileTag}.csv`,
      ["Day", "Best", "Best at", "Best from", "Red from", "Ended", "Given back", "Trades", "Won", "Charges", "Closed after the best", "Opened after the best", "What took it down", "Worst trade", "Worst trade net"],
      data.days.map((d) => [d.date, d.peak, d.peakClock || "", d.source === "live" ? "live record" : "closed trades", d.redClock || "", d.final, d.gaveBack, d.trades, d.wins, d.charges, d.after.trades, d.opened.trades, CAUSES[d.cause][0], d.worst ? d.worst.symbol : "", d.worst ? d.worst.net : ""])
    );

  return (
    <section className="an-card g2r" aria-label="Green to Red">
      <Alert>{error}</Alert>
      <header className="g2r-head">
        <div>
          <h3 className="jr-h">Green to Red</h3>
          <p>Days that stood in profit and ended at a loss. {span}.</p>
        </div>
        <div className="g2r-tools">
          <label>
            In profit by{" "}
            <select value={min} onChange={(e) => setMin(Number(e.target.value))}>
              {FLOORS.map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                  {v > 1 ? " or more" : ""}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input type="checkbox" checked={trades} onChange={(e) => setTrades(e.target.checked)} /> Print every trade
          </label>
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={csv} disabled={!s.red}>
            CSV
          </button>
          <button type="button" className="adm-btn adm-btn--solid adm-btn--sm" onClick={() => setPrinting(true)} disabled={!s.red || printing}>
            Print (A4)
          </button>
        </div>
      </header>
      {s.red === 0 ? (
        <p className="g2r-none">{s.green ? s.green === 1 ? "Your one green day in this period did not end at a loss." : `None of your ${s.green} green days in this period ended at a loss.` : "No day of this period stood in profit by that much."}</p>
      ) : (
        <>
          <Tiles s={s} />
          <div className="g2r-wrap">
            <DayTable data={data} open={open} onToggle={(d) => setOpen((o) => (o === d ? "" : d))} />
          </div>
          <Shared data={data} />
        </>
      )}
      <Notes data={data} />
      {printing &&
        createPortal(
          <div className="jr-print-root">
            <article className="jr-report g2r g2r-sheet">
              <header>
                <h2>Green to Red</h2>
                <p>
                  Days that stood in profit and ended at a loss · <b>{span}</b> · {filters}
                  {min > 1 ? ` · in profit by ${rs(min)} or more` : ""}
                </p>
              </header>
              <Tiles s={s} />
              <h3>What they have in common</h3>
              <Shared data={data} />
              <h3>Day by day</h3>
              <DayTable data={data} open={trades ? "all" : ""} />
              <Notes data={data} />
              <p className="jr-report__at">Printed {new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })} from your Zerodha trades. Charges are estimated from Zerodha’s rates unless a contract note corrected them.</p>
            </article>
          </div>,
          document.body
        )}
    </section>
  );
}
