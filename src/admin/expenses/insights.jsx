// The closer look of the Expenses page (29 Nov 2026, the owner: "Google like analytics, charts, diagrams, pie charts … vibrant"):
// this month's pace against last month, the month as a calendar of colour, what changed most, the costs that come round, what is
// fixed and what is not, and the ways of paying as a pie. The arithmetic is in ledger.js; nothing here changes an entry.

import React from "react";
import { Donut as Pie } from "../stock/review/charts";
import "../stock/review/review.css";
import { TrendLine } from "./charts";
import { compact, dayName, money, monthName } from "./ledger";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const ordinal = (n) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;

function Card({ id, title, sub, action, className = "", children }) {
  return (
    <section className={`adm-card ex-card ex-ins ${className}`.trim()} aria-labelledby={id}>
      <header className="ex-card__head ex-card__head--row">
        <div>
          <h2 id={id}>{title}</h2>
          {sub && <p>{sub}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

/** The month so far, day by day, beside last month — and where it is heading. */
export function PaceCard({ p, today, onPick }) {
  const rows = p.cur.map((total, i) => {
    const date = `${p.ym}-${String(i + 1).padStart(2, "0")}`;
    return { key: date, from: date, label: String(i + 1), long: `By ${dayName(date)}`, total, count: 0 };
  });
  const prev = rows.map((_, i) => (i < p.prev.length ? p.prev[i] : null));
  const gap = p.spent - p.prevSameDay;
  return (
    <Card id="ex-pace-h" title="This month's pace" sub={`${monthName(p.ym)} day by day beside ${monthName(p.prevYm)}, whatever period is chosen above.`} className="ex-pace">
      <dl className="ex-figs">
        <div>
          <dt>Spent by day {p.day}</dt>
          <dd>{money(p.spent)}</dd>
          {/* each amount stands in its own element, so "Hide amounts" can star it inside a sentence */}
          <dd className="dd-sub"><small>
            {p.prevSameDay || p.spent ? (
              gap === 0 ? (
                "the same as last month by now"
              ) : (
                <>
                  <span>{money(Math.abs(gap))}</span> {gap > 0 ? "more" : "less"} than by now last month
                </>
              )
            ) : (
              "nothing entered yet"
            )}
          </small></dd>
        </div>
        <div>
          <dt>Heading for</dt>
          <dd className="ex-figs__soft">{p.projection === null ? "—" : `about ${money(Math.round(p.projection))}`}</dd>
          <dd className="dd-sub"><small>{p.projection === null ? "needs an earlier month to judge by" : `today's total plus the usual rest of ${p.basedOn === 1 ? "last month" : `the last ${p.basedOn} months`}`}</small></dd>
        </div>
        <div>
          <dt>{monthName(p.prevYm)} in all</dt>
          <dd>{money(p.prevTotal)}</dd>
          <dd className="dd-sub"><small>
            {p.prevTotal ? (
              p.spent > p.prevTotal ? (
                <>
                  passed already, by <span>{money(p.spent - p.prevTotal)}</span>
                </>
              ) : (
                `${Math.round((p.spent / p.prevTotal) * 100)}% of it spent so far`
              )
            ) : (
              "nothing was entered"
            )}
          </small></dd>
        </div>
      </dl>
      {p.spent > 0 || p.prevTotal > 0 ? <TrendLine rows={rows} prev={prev} prevLabel={monthName(p.prevYm)} onPick={onPick} upTo={today} height={170} /> : <p className="ex-empty">The two lines appear with the first entries.</p>}
    </Card>
  );
}

/** One month as a calendar: the darker the day, the more went out. */
export function HeatCard({ weeks, ym, today, onPick }) {
  const days = weeks.flat().filter(Boolean);
  const top = days.reduce((a, d) => (d.total > a.total ? d : a), { total: 0 });
  const quiet = days.filter((d) => !d.total && d.date <= today).length;
  return (
    <Card id="ex-heat-h" title="Day by day" sub={`${monthName(ym)} · the darker the day, the more went out. Press a day to open it.`}>
      <div className="ex-heat" role="group" aria-label={`Spending by day in ${monthName(ym)}`}>
        {WEEKDAYS.map((w) => (
          <span key={w} className="ex-heat__wd" aria-hidden="true">
            {w}
          </span>
        ))}
        {weeks.flat().map((d, i) =>
          d ? (
            <button key={d.date} type="button" className={`ex-heat__d l${d.level}${d.date === today ? " is-today" : ""}${d.date > today ? " is-later" : ""}`} onClick={() => onPick(d.date)} data-tip={`${dayName(d.date)}: ${d.total ? `${money(d.total)} in ${d.count} ${d.count === 1 ? "entry" : "entries"}` : "nothing spent"}`} aria-label={`${dayName(d.date)}: ${money(d.total)} in ${d.count} ${d.count === 1 ? "entry" : "entries"}`}>
              <b>{d.day}</b>
              <small>{d.total ? compact(d.total) : ""}</small>
            </button>
          ) : (
            <span key={`b${i}`} aria-hidden="true" />
          )
        )}
      </div>
      <p className="ex-small">
        {top.total ? (
          <>
            The biggest day: {dayName(top.date)}, <span>{money(top.total)}</span>.{" "}
          </>
        ) : null}
        {quiet} {quiet === 1 ? "day" : "days"} with nothing spent.
      </p>
    </Card>
  );
}

/** What went up and what came down against the period before. */
export function MoversCard({ rows, label, prevLabel, onPick }) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.delta)));
  return (
    <Card id="ex-move-h" title="What changed" sub={prevLabel ? `${label} against ${prevLabel}, by category. Press one to search for it.` : "Pick a month or a year to see what changed against the one before."}>
      {rows.length ? (
        <ul className="ex-moves">
          {rows.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => onPick(r)}>
                <span className="ex-moves__name">
                  <i className={`ex-sw ex-g--${r.group}`} aria-hidden="true" />
                  {r.label}
                </span>
                <span className="ex-moves__bar" aria-hidden="true">
                  <i className={r.delta > 0 ? "is-more" : "is-less"} style={{ width: `${(Math.abs(r.delta) / max) * 50}%`, [r.delta > 0 ? "left" : "right"]: "50%" }} />
                </span>
                <b className={r.delta > 0 ? "is-more" : "is-less"}>
                  {r.delta > 0 ? "▲" : "▼"} {money(Math.abs(r.delta))}
                </b>
                <small>
                  {money(r.before)} → {money(r.now)}
                </small>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ex-empty">{prevLabel ? "No category changed against the period before." : "There is no period before this one to compare with."}</p>
      )}
    </Card>
  );
}

/** Rent, subscriptions and the like: the usual amount, and whether this month's is in. "Enter" fills the form; it saves nothing. */
export function RecurringCard({ rows, onEnter }) {
  const total = rows.reduce((a, r) => a + r.typical, 0);
  const waiting = rows.filter((r) => !r.entered).length;
  return (
    <Card
      id="ex-rec-h"
      title="Costs that come round"
      sub="Found from the last three months: the same category, about the same amount."
      action={
        rows.length ? (
          <div className="ex-mini">
            <b>{money(Math.round(total))}</b>
            <small>{`a month · ${waiting ? `${waiting} not yet in` : "all in"}`}</small>
          </div>
        ) : null
      }
    >
      {rows.length ? (
        <ul className="ex-recur">
          {rows.slice(0, 10).map((r) => (
            <li key={r.id} className={r.entered ? "" : "is-waiting"}>
              <i className={`ex-sw ex-g--${r.group}`} aria-hidden="true" />
              <span className="ex-recur__name">
                {r.label}
                <small>around the {ordinal(r.day)}</small>
              </span>
              <b>{money(r.typical)}</b>
              {r.entered ? (
                <span className="ex-chip is-ok">✓ Entered</span>
              ) : (
                <button type="button" className="ex-chip is-due" onClick={() => onEnter(r)} aria-label={`Fill the form for ${r.label}, ${money(r.typical)}`}>
                  Enter now
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="ex-empty">These appear once a category has been entered, for about the same amount, in two of the last three months.</p>
      )}
    </Card>
  );
}

/** What comes round against everything else, as a pie. */
export function FixedCard({ split, label }) {
  const all = split.fixed + split.flexible;
  return (
    <Card id="ex-fixed-h" title="Fixed and flexible" sub={`${label} · the costs that come round, and the rest you can steer.`}>
      {all > 0 ? (
        <div className="rv-ins">
          <Pie
            label="Fixed and flexible spending"
            size={150}
            fmt={money}
            centre={`${Math.round((split.fixed / all) * 100)}%`}
            sub="fixed"
            parts={[
              { id: "fixed", label: "Comes round", value: split.fixed, cls: "is-b" },
              { id: "flex", label: "Everything else", value: split.flexible, cls: "is-c" },
            ]}
          />
        </div>
      ) : (
        <p className="ex-empty">Nothing to split in this period.</p>
      )}
    </Card>
  );
}

const METHOD_CLASS = { upi: "is-b", card: "is-day", cash: "is-long", netbanking: "is-swing", wallet: "is-c", other: "is-none" };

/** The ways of paying as a pie, beside their bars. */
export function MethodPie({ rows }) {
  if (!rows.length) return null;
  const all = rows.reduce((a, r) => a + r.total, 0);
  return (
    <div className="rv-ins">
      <Pie label="Share by way of paying" size={140} fmt={money} centre={compact(all)} sub="paid" parts={rows.map((r) => ({ id: r.id, label: r.label, value: r.total, cls: METHOD_CLASS[r.id] || "is-none" }))} />
    </div>
  );
}
