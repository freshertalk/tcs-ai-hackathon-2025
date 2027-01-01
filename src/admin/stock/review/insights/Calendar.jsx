// First-sight charts for the Calendar (28 Nov 2026), worked out from the readings the page already holds: nothing more is read.
// One file for each page (30 Dec 2026): a page carries its own charts and not the other four.
import React, { useState } from "react";
import { holdHeight } from "../../../motion/flow";
import { Bars } from "../charts";
import { rupees, shortDate } from "./words";
import "../review.css";

const KIND_WORDS = { monthly: "Monthly expiry", weekly: "Weekly expiry", normal: "Ordinary session" };
/** cal: { today, expiries: [{date, kind, exchange, what, daysLeft}], policy: [{date, title, time, what, advice, daysAway}], holidays: [{date, name, daysAway}], stats (owner only) } */
export default function CalendarInsights({ cal }) {
  const keep = useState(() => holdHeight("calendar-insights", 1500, [420, 460, 240]))[0];
  if (!cal) return <div ref={keep} />; // its place is kept while it is read, so the page does not jump
  const ex = cal.expiries || [];
  const nextOf = (exchange, kind) => ex.find((x) => x.exchange === exchange && x.kind === kind);
  const nexts = ["NSE", "BSE"].flatMap((e) => ["weekly", "monthly"].map((k) => nextOf(e, k)).filter(Boolean));
  const dates = [...new Set(ex.map((x) => x.date))];
  const st = cal.stats;
  const hol = (cal.holidays || []).filter((h) => h.daysAway <= 30).length;
  const types = st ? ["monthly", "weekly", "normal"].map((k) => ({ k, ...st.byType[k] })).filter((g) => g.trades) : [];
  return (
    <section className="an-card rv-ins" ref={keep} aria-labelledby="rv-cal-h">
      <header className="rv-ins__head">
        <h3 id="rv-cal-h">The coming days at a glance</h3>
        <p className="rv-dim">
          {ex.length} expiries on {dates.length} days · {hol} exchange holiday{hol === 1 ? "" : "s"} in 30 days · today {shortDate(cal.today)}
        </p>
      </header>
      <div className="rv-ins__grid">
        <div className="rv-tile rv-tile--wide">
          <h4>Next expiry on each exchange (days left)</h4>
          <Bars rows={nexts.map((x) => ({ key: `${x.exchange}${x.kind}`, label: `${x.exchange} ${x.kind}`, value: Math.max(0.3, x.daysLeft), cls: x.kind === "monthly" ? "is-k2" : "is-b", words: `${shortDate(x.date)} · ${x.daysLeft === 0 ? "today" : `${x.daysLeft} d`}`, note: `${x.what || `${x.exchange} ${x.kind} expiry`} on ${shortDate(x.date)} — ${x.daysLeft} days left` }))} empty="The expiry list is being read." />
          {(cal.policy || []).length > 0 && (
            <>
              <h4 className="rv-ins__sub">Budget, RBI and US Fed</h4>
              <ul className="rv-days">
                {cal.policy.map((p) => (
                  <li key={`${p.date}${p.kind}`} title={p.advice}>
                    <b>{shortDate(p.date)}</b>
                    <span>
                      {p.title}
                      {p.time ? `, ${p.time}` : ""}
                      <small>{p.what}</small>
                    </span>
                    <small>{p.daysAway === 0 ? "today" : `in ${p.daysAway} d`}</small>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
        <div className="rv-tile rv-tile--wide">
          <h4>Exchange holidays ahead</h4>
          {(cal.holidays || []).length ? (
            <ul className="rv-days">
              {cal.holidays.map((h) => (
                <li key={h.date}>
                  <b>{shortDate(h.date)}</b>
                  <span>{h.name}</span>
                  <small>{h.daysAway === 0 ? "today" : `in ${h.daysAway} d`}</small>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rv-dim">No weekday holiday listed ahead.</p>
          )}
        </div>
        {types.length > 0 && (
          <div className="rv-tile rv-tile--wide rv-money">
            <h4>Your results by kind of day (all recorded trades)</h4>
            <Bars signed rows={types.map((g) => ({ key: g.k, label: KIND_WORDS[g.k], value: g.perTrade || 0, words: `${rupees(g.perTrade)} a trade`, note: `${KIND_WORDS[g.k]}: ${g.trades} trades on ${g.days} days, ${g.winPct}% won, net ${rupees(g.net)}` }))} />
            <ul className="rv-kv">
              {types.map((g) => (
                <li key={g.k}>
                  <span>{KIND_WORDS[g.k]}</span>
                  <small>
                    {g.trades} trades · {g.winPct}% won
                  </small>
                  <b className={g.net > 0 ? "is-up" : g.net < 0 ? "is-down" : ""}>{rupees(g.net)}</b>
                </li>
              ))}
            </ul>
          </div>
        )}
        {st && st.byWeekday.length > 0 && (
          <div className="rv-tile rv-tile--wide">
            <h4>How often you win, by weekday</h4>
            <Bars rows={st.byWeekday.map((d) => ({ key: d.day, label: d.day, value: d.winPct || 0, cls: d.winPct >= 50 ? "is-up" : "is-down", words: `${d.winPct}% · ${d.trades} trades`, note: `${d.day}: ${d.trades} trades, ${d.winPct}% won` }))} />
          </div>
        )}
      </div>
    </section>
  );
}
