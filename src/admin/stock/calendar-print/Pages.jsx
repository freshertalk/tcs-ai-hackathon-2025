// The printable pages of the trading calendar (28 Nov 2026): one A4 landscape page per month, and the whole year on one page.
// Each page is drawn at its printed size (1123 × 794 CSS pixels = A4 at 96 dpi) in fixed light colours, so what is printed or
// saved looks the same in either theme. The screen shows it scaled to fit (see PrintCalendar.jsx).
//
// The design (redone the same day, the owner: "think as the best calendar designer … colourful, elegant, softer, smoother"):
// every month wears its own soft seasonal colour — winter blue, Holi saffron, monsoon teal, Diwali gold … — on its header line,
// its weekday row and its headings, while the meaning colours stay fixed (red holidays, purple monthly expiries, blue weekly ones,
// orange results). Rounded soft cells, pills with a dot, a timeline of key dates, next month in miniature, a serif quote.
// html2canvas draws these pages for PDF/PNG/JPG: no box-shadow, outline or color-mix() inside them (see print-calendar.css).
import React from "react";
import { QUOTES, YEAR_QUOTE, quoteFor } from "./quotes";

export const PAGE_W = 1123;
export const PAGE_H = 794;
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const LOGO = "/drishti-512.png?v=4";
const pad = (n) => String(n).padStart(2, "0");
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const mondayFirst = (y, m) => (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // 0 = Monday
const shortDate = (s) => new Date(`${s}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });

/**
 * Each month's own colour: [accent (lines, dots), deep (headings — readable on white), wash (soft backgrounds)].
 * Seasonal and Indian: winter, Vasant, Holi, spring, mango summer, monsoon, rains, Independence purple, harvest, Navratri,
 * Diwali gold, the year's ruby close.
 */
const MONTH_TONES = [
  ["#3f6fd8", "#2a52a8", "#eef3fc"],
  ["#c2417a", "#9b2c5d", "#fbeef4"],
  ["#d4691f", "#a34e12", "#fdf1e8"],
  ["#2f9e6b", "#1f7a50", "#eaf6f0"],
  ["#d9a017", "#86600a", "#fcf5e3"],
  ["#1f8fa8", "#146f82", "#e8f5f8"],
  ["#2b7a9e", "#1d5e7c", "#e9f2f7"],
  ["#6a4fc4", "#5038a3", "#f1eefb"],
  ["#2e8b57", "#21693f", "#eaf4ee"],
  ["#c8551f", "#9a3e13", "#fbefe8"],
  ["#b8862b", "#875f14", "#faf4e6"],
  ["#a0263a", "#8b1e2f", "#fbecee"],
];
const toneVars = (m) => {
  const [a, d, w] = MONTH_TONES[(m - 1 + 12) % 12];
  return { "--acc": a, "--acc-d": d, "--acc-w": w };
};

/** How each kind of entry looks: its class (colour) and its order in a day. */
export const KINDS = {
  holiday: { cls: "is-hol", label: "Market holiday", order: 0 },
  special: { cls: "is-spl", label: "Special session", order: 1 },
  "expiry-monthly": { cls: "is-mon", label: "Monthly expiry", order: 2 },
  "expiry-weekly": { cls: "is-wk", label: "Weekly expiry", order: 3 },
  results: { cls: "is-res", label: "Results", order: 4 },
  rbi: { cls: "is-mac", label: "RBI policy", order: 4 },
  fed: { cls: "is-mac", label: "US Fed", order: 4 },
  budget: { cls: "is-mac", label: "Budget", order: 4 },
  policy: { cls: "is-mac", label: "Data release", order: 4 },
  india: { cls: "is-mac", label: "India data", order: 4 },
  us: { cls: "is-wk", label: "US", order: 4.2 },
  world: { cls: "is-wk", label: "World", order: 4.3 },
  exdate: { cls: "is-spl", label: "Ex-dates", order: 4.6 },
  other: { cls: "is-res", label: "Your event", order: 5 },
  "pre-holiday": { cls: "is-pre", label: "Session before a holiday", order: 6 },
  "month-end": { cls: "is-end", label: "Month-end session", order: 7 },
};
const kindOf = (e) => KINDS[e.kind] || KINDS.other;

/** The same with what the calendar has filled in (2 January 2027): data and policy, results, ex-dates. News and deals stay on the screen. */
export function filledOf(day) {
  const more = ((day && day.more && day.more.lines) || []).filter((l) => KINDS[l.k]).map((l) => ({ kind: l.k, label: l.t, scheduled: l.rule, w: l.w }));
  return more.length ? [...entriesOf(day), ...more].sort((a, b) => kindOf(a).order - kindOf(b).order) : entriesOf(day);
}

/** "Results 6: TCS, INFY, ITC" in one line of a full day: "Results 6: TCS". */
export function inOne(t) {
  const [, name, n, list] = /^(Results|Ex-date)(?: (\d+))?: (.+)$/.exec(t) || [];
  const all = list ? list.split(", ") : [];
  return list ? `${name}${all.length > 1 ? ` ${n || all.length}` : ""}: ${all[0]}` : t;
}

/** The entries of one day, holiday and special session first. */
export function entriesOf(day) {
  if (!day) return [];
  const out = [];
  if (day.holiday) out.push({ kind: "holiday", label: day.holiday });
  if (day.special) out.push({ kind: "special", label: day.special });
  for (const e of day.events || []) out.push(e);
  return out.sort((a, b) => kindOf(a).order - kindOf(b).order);
}

function Brand({ title, year, sub }) {
  return (
    <header className="pc-hd">
      <div className="pc-hd__brand">
        <img src={LOGO} alt="" width="56" height="56" crossOrigin="anonymous" />
        <div>
          <b>
            Drishti<span>AI</span>
          </b>
          <small>AI TRADING ADVISOR</small>
        </div>
      </div>
      <div className="pc-hd__title">
        <h2>
          {title}
          {year ? <span> {year}</span> : null}
        </h2>
        <p>{sub}</p>
      </div>
      <div className="pc-hd__own">
        <b>Personal trading tool of Vinay Kumar Tiwari</b>
        <small>Private · for personal use only</small>
      </div>
    </header>
  );
}

function Kpis({ items }) {
  return (
    <ul className="pc-kpis">
      {items.map((k) => (
        <li key={k.label} className={k.cls || ""}>
          <i aria-hidden="true" />
          <span>
            <small>{k.label}</small>
            <b>{k.value}</b>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Foot({ quote, data, page }) {
  return (
    <footer className="pc-ft">
      <blockquote>
        <span className="pc-ft__mark" aria-hidden="true">
          “
        </span>
        {quote.text}
        <cite>— {quote.by}</cite>
      </blockquote>
      <p>
        <span>Market 9:15 AM – 3:30 PM IST · closing auction of F&amp;O stocks from 3:31 PM · NSE's holiday list{data.holidaysKnown ? "" : " (not known for this year: weekends only)"}</span>
        <span>
          DrishtiAI · {page} · made {new Date().toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" })}
        </span>
      </p>
    </footer>
  );
}

function Legend() {
  const rows = [
    ["holiday", "Market holiday"],
    ["expiry-monthly", "Monthly expiry"],
    ["expiry-weekly", "Weekly expiry"],
    ["special", "Special session"],
    ["results", "Results · your event"],
    ["rbi", "RBI · Fed · Budget"],
    ["pre-holiday", "Before a holiday"],
    ["month-end", "Month-end"],
  ];
  return (
    <ul className="pc-legend">
      {rows.map(([k, label]) => (
        <li key={k} className={KINDS[k].cls}>
          <i />
          {label}
        </li>
      ))}
      <li className="pc-legend__wide">◦ worked out from the exchange's rule</li>
    </ul>
  );
}

/**
 * One month on one page. `markToday`: the screen's preview marks today; a printed or saved page never does (the owner, 28 Nov
 * 2026: the ring around today should not be on the paper).
 */
export function MonthPage({ data, month, markToday = false }) {
  const y = data.year;
  const m = month;
  const sum = data.months[m - 1];
  const lead = mondayFirst(y, m);
  const n = daysIn(y, m);
  const cells = [];
  for (let i = 0; i < lead; i += 1) cells.push(null);
  for (let d = 1; d <= n; d += 1) cells.push(d);
  while (cells.length % 7) cells.push(null);
  const rows = cells.length / 7;
  const key = [];
  for (let d = 1; d <= n; d += 1) {
    const s = iso(y, m, d);
    for (const e of filledOf(data.days[s])) if (e.w ? e.w >= 3 && !["results", "exdate"].includes(e.kind) : !["pre-holiday", "month-end"].includes(e.kind)) key.push({ date: s, ...e });
  }
  return (
    <section className={`pc-page pc-month pc-rows-${rows}`} style={toneVars(m)} aria-label={`${MONTHS[m - 1]} ${y}`}>
      <i className="pc-band" aria-hidden="true" />
      <Brand title={MONTHS[m - 1]} year={y} sub="NSE trading calendar · holidays, expiries and events" />
      <Kpis
        items={[
          { label: "Trading days", value: sum.tradingDays, cls: "is-k-trade" },
          { label: "Market holidays", value: sum.holidays, cls: "is-k-hol" },
          { label: "Weekly expiries", value: sum.weekly, cls: "is-k-wk" },
          { label: "Monthly expiries", value: sum.monthly, cls: "is-k-mon" },
          { label: "Your events", value: sum.events, cls: "is-k-ev" },
        ]}
      />
      <div className="pc-body">
        <div className="pc-grid" role="table" aria-label={`${MONTHS[m - 1]} ${y} by day`}>
          {WD.map((w, i) => (
            <div key={w} className={`pc-wd ${i >= 5 ? "is-wkend" : ""}`} role="columnheader">
              {w}
            </div>
          ))}
          {cells.map((d, i) => {
            if (!d) return <div key={`x${i}`} className="pc-day is-out" />;
            const s = iso(y, m, d);
            const day = data.days[s] || {};
            const list = filledOf(day);
            const wkend = i % 7 >= 5;
            const full = list.length > 2 || (list.length === 2 && list.some((e) => (e.label || "").length > 24)); // smaller, a line each, so that five fit
            const shown = list.slice(0, rows > 5 ? 4 : 5);
            return (
              <div key={s} className={`pc-day ${wkend ? "is-wkend" : ""} ${day.holiday ? "is-holday" : ""} ${markToday && s === data.today ? "is-today" : ""} ${full ? "is-full" : ""}`} role="cell">
                <span className="pc-day__top">
                  <b className="pc-day__n">{d}</b>
                  {day.holiday ? <small className="pc-day__tag">Closed</small> : markToday && s === data.today ? <small className="pc-day__today">Today</small> : null}
                </span>
                <ul>
                  {shown.map((e, j) => (
                    <li key={j} className={kindOf(e).cls}>
                      <i aria-hidden="true" />
                      <span>
                        {/* in the grid, the session before a holiday is named short: the holiday itself sits on its own day */}
                        {e.kind === "pre-holiday" ? "Before holiday" : e.kind === "month-end" ? "Month-end" : full ? inOne(e.label) : e.label}
                        {e.scheduled ? " ◦" : ""}
                      </span>
                    </li>
                  ))}
                  {list.length > shown.length && <li className="pc-more">+{list.length - shown.length} more</li>}
                </ul>
              </div>
            );
          })}
        </div>
        <aside className="pc-side">
          <h3>Key dates</h3>
          {key.length ? (
            <ol className="pc-key">
              {key.slice(0, 12).map((e, i) => (
                <li key={i} className={kindOf(e).cls}>
                  <i aria-hidden="true" />
                  <b>{shortDate(e.date)}</b>
                  <span>
                    {e.label}
                    {e.scheduled ? " ◦" : ""}
                  </span>
                </li>
              ))}
              {key.length > 12 && <li className="pc-more">and {key.length - 12} more in the grid</li>}
            </ol>
          ) : (
            <p className="pc-dim">No holiday, expiry or event this month.</p>
          )}
          <h3>Legend</h3>
          <Legend />
          {m < 12 && (
            <div className="pc-next" style={toneVars(m + 1)}>
              <h3>Next · {MONTHS[m]}</h3>
              <MiniMonth data={data} month={m + 1} compact />
            </div>
          )}
        </aside>
      </div>
      <Foot quote={quoteFor(m)} data={data} page={`${MONTHS[m - 1]} ${y}`} />
    </section>
  );
}

/** A small month for the year page, the month page's "next month" and the screen's year view. */
export function MiniMonth({ data, month, onPick = null, active = false, markToday = false, compact = false }) {
  const y = data.year;
  const m = month;
  const lead = mondayFirst(y, m);
  const n = daysIn(y, m);
  const sum = data.months[m - 1];
  const cells = [];
  for (let i = 0; i < lead; i += 1) cells.push(null);
  for (let d = 1; d <= n; d += 1) cells.push(d);
  const Tag = onPick ? "button" : "div";
  return (
    <Tag
      type={onPick ? "button" : undefined}
      className={`pc-mini ${active ? "is-active" : ""} ${compact ? "is-compact" : ""}`}
      style={toneVars(m)}
      onClick={onPick ? () => onPick(m) : undefined}
      aria-label={onPick ? `Open ${MONTHS[m - 1]} ${y}` : undefined}
    >
      {!compact && (
        <span className="pc-mini__h">
          <b>{MONTHS[m - 1]}</b>
          <small>{sum.tradingDays} trading days</small>
        </span>
      )}
      <span className="pc-mini__g" aria-hidden={onPick ? "true" : undefined}>
        {WD.map((w) => (
          <i key={w} className="pc-mini__wd">
            {w[0]}
          </i>
        ))}
        {cells.map((d, i) => {
          if (!d) return <i key={`x${i}`} />;
          const s = iso(y, m, d);
          const day = data.days[s] || {};
          const evs = day.events || [];
          const cls = [
            i % 7 >= 5 ? "is-wkend" : "",
            day.holiday ? "is-hol" : day.special ? "is-spl" : "",
            evs.some((e) => e.kind === "expiry-monthly") ? "is-mon" : evs.some((e) => e.kind === "expiry-weekly") ? "is-wk" : "",
            evs.some((e) => KINDS[e.kind] && ["results", "rbi", "fed", "budget", "policy", "other"].includes(e.kind)) ? "is-ev" : "",
            markToday && s === data.today ? "is-today" : "",
          ].join(" ");
          return (
            <i key={s} className={`pc-mini__d ${cls}`} title={entriesOf(day).map((e) => e.label).join(" · ") || undefined}>
              {d}
            </i>
          );
        })}
      </span>
      {!compact && (
        <span className="pc-mini__f">
          {sum.holidays ? <em className="is-hol">{sum.holidays} holiday{sum.holidays === 1 ? "" : "s"}</em> : <em>no holiday</em>}
          {sum.monthly ? <em className="is-mon">{sum.monthly} monthly</em> : null}
          {sum.events ? <em className="is-ev">{sum.events} event{sum.events === 1 ? "" : "s"}</em> : null}
        </span>
      )}
    </Tag>
  );
}

/** The whole year on one page. */
export function YearPage({ data, markToday = false }) {
  const t = data.totals;
  const hols = Object.entries(data.days).filter(([, x]) => x.holiday);
  return (
    <section className="pc-page pc-year" style={toneVars(12)} aria-label={`${data.year} at a glance`}>
      <i className="pc-band pc-band--year" aria-hidden="true" />
      <Brand title={`${data.year} at a glance`} sub="NSE trading year · every holiday, expiry and event" />
      <Kpis
        items={[
          { label: "Trading days", value: t.tradingDays, cls: "is-k-trade" },
          { label: "Market holidays", value: t.holidays, cls: "is-k-hol" },
          { label: "Weekly expiries", value: t.weekly, cls: "is-k-wk" },
          { label: "Monthly expiries", value: t.monthly, cls: "is-k-mon" },
          { label: "Your events", value: t.events, cls: "is-k-ev" },
        ]}
      />
      <div className="pc-ybody">
        <div className="pc-ygrid">
          {data.months.map((x) => (
            <MiniMonth key={x.month} data={data} month={x.month} markToday={markToday} />
          ))}
        </div>
        <aside className="pc-side pc-side--year">
          <h3>Market holidays</h3>
          {hols.length ? (
            <ol className="pc-key">
              {hols.map(([d, x]) => (
                <li key={d} className="is-hol">
                  <i aria-hidden="true" />
                  <b>{shortDate(d)}</b>
                  <span>{x.holiday}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="pc-dim">No weekday holiday known for this year.</p>
          )}
        </aside>
      </div>
      <Foot quote={YEAR_QUOTE} data={data} page={`${data.year} at a glance`} />
    </section>
  );
}

export { QUOTES };
