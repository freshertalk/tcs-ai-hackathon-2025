// The Calendar's first page (2 January 2027, the owner: "on each date … all details which are required for trading … just by seeing the
// calendar itself"): a month whose days say what is known of them, and beside it everything about the day that is pressed. The server
// fills it at 8:30 AM and 8:30 PM (server/daycal/service.js); nothing here is worked out or fetched from elsewhere.
import React, { useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { adminPath } from "../../paths";
import { everyVisible } from "../../visible";
import { usePartGate } from "../../ux/partGate";
import { MONTHS, entriesOf } from "./Pages";
import { useYear } from "./PrintCalendar";

const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const pad = (n) => String(n).padStart(2, "0");
const utc = (d) => new Date(`${d}T00:00:00Z`);
const words = (d, o) => utc(d).toLocaleDateString("en-IN", { timeZone: "UTC", ...o });
const hour = (hm) => (hm ? `${Number(hm.slice(0, 2)) % 12 || 12}:${hm.slice(3, 5)} ${Number(hm.slice(0, 2)) < 12 ? "AM" : "PM"}` : "");
const when = (iso) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }).replace(/am|pm/, (x) => x.toUpperCase());
const signed = (x, d = 2) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
const tone = (x) => (x > 0 ? "is-up" : x < 0 ? "is-down" : "");

// each kind of line: its filter and its colour (print-calendar.css .mcb [data-k])
const KIND = { holiday: "market", special: "market", "expiry-monthly": "market", "expiry-weekly": "market", "pre-holiday": "market", "month-end": "market", rbi: "india", budget: "india", policy: "india", india: "india", fed: "world", us: "world", world: "world", wnews: "news", results: "results", board: "results", exdate: "exdate", ipo: "money", deal: "money", news: "news", other: "market" };
const FILTERS = [["all", "Everything"], ["market", "Expiries & holidays"], ["india", "India data"], ["world", "US & world"], ["results", "Results"], ["exdate", "Ex-dates"], ["money", "IPOs & deals"], ["news", "News"]];
const SHORT = { "pre-holiday": "Before a holiday", "month-end": "Month-end" };

/** What a day's cell says, the weightiest first. */
function linesOf(day) {
  if (!day) return [];
  const own = entriesOf(day).map((e) => ({ k: e.kind, t: SHORT[e.kind] || (/^expiry/.test(e.kind) ? `${e.label} expiry` : e.label), at: e.time, rule: e.scheduled, w: { "expiry-weekly": 2.2, "pre-holiday": 1, "month-end": 1 }[e.kind] || 4 }));
  return [...own, ...((day.more && day.more.lines) || [])].sort((a, b) => b.w - a.w);
}

function Cell({ d, day, today, chosen, filter, onPick }) {
  const list = linesOf(day).filter((l) => filter === "all" || KIND[l.k] === filter);
  const up = day && day.more && day.more.nifty;
  const off = !day || !day.trading;
  return (
    <button type="button" className={`mcb-cell ${off ? "is-off" : ""} ${day && day.holiday ? "is-shut" : ""} ${d < today ? "is-past" : ""} ${d === today ? "is-today" : ""}`} aria-pressed={chosen} aria-label={`${words(d, { weekday: "long", day: "numeric", month: "long" })}: ${list.map((l) => l.t).join("; ") || "nothing known"}`} onClick={() => onPick(d)}>
      <span className="mcb-cell__top">
        <b>{Number(d.slice(8))}</b>
        {d === today && <em>Today</em>}
        {typeof up === "number" && <small className={tone(up)}>{signed(up)}%</small>}
      </span>
      {list.slice(0, 5).map((l, i) => (
        <span key={i} className={`mcb-line ${l.mine ? "is-mine" : ""}`} data-k={KIND[l.k]}>
          <i />
          <span>
            {l.at ? `${hour(l.at)} ` : ""}
            {l.t}
            {l.rule ? " ◦" : ""}
          </span>
        </span>
      ))}
      {list.length > 5 && <small className="mcb-cell__more">+{list.length - 5} more</small>}
    </button>
  );
}

function Row({ r, desk }) {
  return (
    <li className={r.w >= 3 ? "is-top" : ""}>
      {r.s && (
        <a className={`mcb-sym ${r.mine ? "is-mine" : ""}`} href={desk(r.s)} title={r.mine ? "On your lists: open it on the Desk" : "Open it on the Desk"}>
          {r.s}
        </a>
      )}
      <span>
        {r.l ? (
          <a href={r.l} target="_blank" rel="noopener noreferrer">
            {r.t}
          </a>
        ) : (
          r.t
        )}
        {(r.n || r.o || r.co) && <small>{[r.co, r.n, r.o].filter(Boolean).join(" · ")}</small>}
      </span>
      {(r.at || r.rule) && (
        <time>
          {hour(r.at)}
          {r.night ? " that night" : ""}
          {r.rule ? " ◦" : ""}
        </time>
      )}
    </li>
  );
}
function Group({ g, desk }) {
  const [all, setAll] = useState(false);
  const rows = all ? g.rows : g.rows.slice(0, 6);
  return (
    <section className="mcb-group" data-k={KIND[g.id]}>
      <h4>
        <i />
        {g.label} <small>{g.total}</small>
      </h4>
      {g.means && <p>{g.means}</p>}
      <ul>
        {rows.map((r, i) => (
          <Row key={i} r={r} desk={desk} />
        ))}
      </ul>
      {g.rows.length > 6 && (
        <button type="button" className="mcb-all" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${g.rows.length}`}
        </button>
      )}
    </section>
  );
}

const WORLD = { gift: "GIFT Nifty", usdinr: "USD/INR", crude: "Crude oil", gold: "Gold" };
function Figures({ f }) {
  if (!f) return null;
  const idx = [["NIFTY 50", f.nifty], ["BANK NIFTY", f.bank], ["India VIX", f.vix], ["S&P 500", f.spx], ["Nasdaq", f.ixic]].filter(([, x]) => x);
  const flow = f.flows ? [["FII", f.flows[0]], ["DII", f.flows[1]]].filter(([, x]) => typeof x === "number") : [];
  return (
    <>
      {(idx.length > 0 || flow.length > 0) && (
        <dl className="mcb-figs">
          {idx.map(([n, [v, p, range]]) => (
            <div key={n}>
              <dt>{n}</dt>
              <dd className={tone(p)}>{signed(p)}%</dd>
              <small>
                {v.toLocaleString("en-IN")}
                {range ? ` · range ${range}%` : ""}
              </small>
            </div>
          ))}
          {flow.map(([n, v]) => (
            <div key={n}>
              <dt>{n} net</dt>
              <dd className={tone(v)}>{signed(v, 0)}</dd>
              <small>₹ crore</small>
            </div>
          ))}
        </dl>
      )}
      {[["Before the open", f.before], ["In the evening", f.after]].map(([t, l]) => l && <p key={t} className="mcb-note">{`${t}: ${l.map(([id, , p]) => `${WORLD[id]} ${signed(p)}%`).join(", ")}`}</p>)}
      {f.ban && f.ban.length > 0 && <p className="mcb-note">F&amp;O ban: {f.ban.join(", ")}</p>}
    </>
  );
}

function DayPanel({ d, day, today, filter }) {
  const [s, setS] = useState({});
  const gate = usePartGate();
  useEffect(() => {
    let alive = true;
    const read = () =>
      api(`/api/admin/calendar/year?day=${d}`)
        .then((x) => alive && setS({ d, x }))
        .catch((e) => alive && setS((p) => (p.d === d && p.x ? p : { d, error: e.message || "This day could not be read." })));
    read();
    const stop = everyVisible(read, 10 * 60000, { topics: ["daycal"], catchUp: false, gate });
    return () => {
      alive = false;
      if (stop) stop();
    };
  }, [d, gate]);
  const x = s.d === d ? s.x : null;
  const away = Math.round((utc(d) - utc(today)) / 86400000);
  const own = entriesOf(day).filter((e) => e.kind !== "holiday" && (filter === "all" || KIND[e.kind] === filter));
  const groups = x ? x.groups.filter((g) => filter === "all" || KIND[g.id] === filter) : [];
  const desk = (sym) => `${adminPath("/stock-report")}?s=${encodeURIComponent(sym)}`;
  return (
    <aside className="mcb-day" aria-live="polite">
      <header>
        <h3>{words(d, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</h3>
        <p>
          <b className={day && day.trading ? "is-open" : ""}>{day && day.holiday ? `Market closed: ${day.holiday}` : day && day.trading ? day.special || "Trading day" : "No trading"}</b>
          {away === 0 ? "today" : away === 1 ? "tomorrow" : away > 0 ? `in ${away} days` : `${-away} day${away === -1 ? "" : "s"} ago`}
        </p>
      </header>
      {x && filter === "all" && <Figures f={x.figures} />}
      {own.length > 0 && (
        <section className="mcb-group" data-k="market">
          <h4>
            <i />
            The market's own dates
          </h4>
          <ul>
            {own.map((e, i) => (
              <Row key={i} r={{ t: /^expiry/.test(e.kind) ? `${e.label} expiry` : e.label, n: e.what, at: e.time, rule: e.scheduled }} desk={desk} />
            ))}
          </ul>
        </section>
      )}
      {groups.map((g) => (
        <Group key={`${d}${g.id}`} g={g} desk={desk} />
      ))}
      {s.d === d && s.error && <p className="mcb-note">{s.error}</p>}
      {x && !groups.length && !own.length && <p className="mcb-note">{away > 0 ? "Nothing is known for this day yet. It is looked at again at 8:30 AM and 8:30 PM every day." : "Nothing was recorded for this day."}</p>}
      {x && away > 0 && <p className="mcb-note">Headlines, large deals and the day's figures come on the day itself. ◦ worked out from the usual rule: it may move.</p>}
    </aside>
  );
}

export default function MonthBoard() {
  const now = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const [ym, setYm] = useState(now.slice(0, 7));
  const [d, setD] = useState(now);
  const [filter, setFilter] = useState("all");
  const [asked, setAsked] = useState(false);
  const panel = useRef(null);
  const [y, m] = ym.split("-").map(Number);
  const { data, error, reload } = useYear(y);
  const today = (data && data.today) || now;
  const go = (n) => {
    const t = new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
    setYm(t);
    setD(t === today.slice(0, 7) ? today : `${t}-01`);
  };
  const home = () => {
    setYm(today.slice(0, 7));
    setD(today);
  };
  const pick = (x) => {
    setD(x);
    // on a phone the day stands under the month
    if (window.innerWidth < 900 && panel.current && panel.current.scrollIntoView) panel.current.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const lead = (utc(`${ym}-01`).getUTCDay() + 6) % 7;
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const f = data && data.filled;
  const bad = f ? f.sources.filter((x) => !x.ok && !x.refused) : [];
  const fill = () => {
    setAsked(true);
    api("/api/admin/calendar/fill", { method: "POST" })
      .catch(() => {})
      .then(() => {
        setTimeout(() => {
          reload();
          setAsked(false);
        }, 15000);
      });
  };
  return (
    <section className="an-card mcb" aria-label="Trading calendar">
      <header className="mcb-head">
        <div className="mcb-nav">
          <button type="button" onClick={() => go(-1)} aria-label="The month before">
            ‹
          </button>
          <h3>
            {MONTHS[m - 1]} <span>{y}</span>
          </h3>
          <button type="button" onClick={() => go(1)} aria-label="The month after">
            ›
          </button>
          {ym !== today.slice(0, 7) && (
            <button type="button" className="is-word" onClick={home}>
              Today
            </button>
          )}
        </div>
        {f && (
          <details className="mcb-src">
            <summary data-tip="Press for the sources">
              <i className={bad.length || !f.at ? "is-warn" : ""} />
              {f.at ? `Filled ${when(f.at)}` : "Not filled yet"} · next {when(f.next)}
              {bad.length ? ` · ${bad.length} of ${f.sources.length} sources failed` : ""}
            </summary>
            <div>
              <ul>
                {f.sources.map((x) => (
                  <li key={x.id}>
                    <i className={x.ok ? "" : x.refused ? "is-dim" : "is-warn"} />
                    <b>{x.label}</b>
                    <small>{x.ok ? `${x.rows} rows, ${when(x.at)}` : x.refused ? "not in your plan there" : x.error}</small>
                  </li>
                ))}
              </ul>
              <button type="button" className="pcx-btn" onClick={fill} disabled={asked || f.running}>
                {asked || f.running ? "Reading…" : "Read all now"}
              </button>
            </div>
          </details>
        )}
        <div className="mcb-filters" role="group" aria-label="What to show">
          {FILTERS.map(([id, label]) => (
            <button key={id} type="button" data-k={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>
              {id !== "all" && <i />}
              {label}
            </button>
          ))}
        </div>
      </header>
      {error && <p className="pcx-warn">{error}</p>}
      <div className="mcb-body">
        <div className="mcb-grid" aria-busy={!data}>
          {WD.map((w) => (
            <b key={w} className="mcb-wd">
              {w}
            </b>
          ))}
          {Array.from({ length: lead }, (_, i) => (
            <span key={`x${i}`} />
          ))}
          {Array.from({ length: n }, (_, i) => `${ym}-${pad(i + 1)}`).map((x) => (
            <Cell key={x} d={x} day={data && data.days[x]} today={today} chosen={x === d} filter={filter} onPick={pick} />
          ))}
        </div>
        <div ref={panel}>{data && <DayPanel d={d} day={data.days[d]} today={today} filter={filter} />}</div>
      </div>
    </section>
  );
}
