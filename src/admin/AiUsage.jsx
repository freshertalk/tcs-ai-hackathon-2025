// The AI usage dashboard of the AI page (1 Jan 2027, the owner: "total AI used on daily basis … which stock's desk how much, which
// model, how much in TradeAI … how much $ spent daily … with required charts"). The record is the server's (ai/ledger.js): one entry a
// day in the database, divided by place, stock, model and hour.
//
// The charts keep four rules: a group of places has one colour in every chart; money and tokens never share an axis; text is written
// in ink with the colour in a mark beside it; and every figure a hover shows can also be read in a list or a table below.
import React, { useMemo, useState } from "react";
import { Alert } from "./ui";
import useRead from "./useRead";
import { useAuth } from "./auth";

const RANGES = [
  [7, "7 days"],
  [30, "30 days"],
  [90, "90 days"],
  [365, "1 year"],
];
const H = 176; // the height of a day chart's plot, px

const whole = (x) => Math.abs(x - Math.round(x)) < 1e-9;
/** `step`: the gap between the marks of an axis. Marks closer than a cent, or at half cents, get the decimals that tell them apart. */
export const usd = (x, step = 0) =>
  !(x > 0) ? "$0" : step > 0 && x < 1000 && !whole(step * 100) ? `$${x.toFixed(whole(step * 1000) ? 3 : 4)}` : x < 0.01 ? "<$0.01" : x >= 1000 ? `$${Math.round(x).toLocaleString("en-US")}` : `$${x.toFixed(2)}`;
export const tok = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2)}M` : n >= 1000 ? `${(n / 1000).toFixed(n >= 1e5 ? 0 : 1)}k` : String(n || 0));
const all = (c) => (c ? c.input + c.output + c.cache : 0);
const many = (n, one, more = `${one}s`) => `${Number(n || 0).toLocaleString("en-IN")} ${n === 1 ? one : more}`;
const dayText = (date, long) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short", ...(long ? { weekday: "short", year: "numeric" } : {}) });
const timeText = (iso) => new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
const hourText = (h) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;

/** Round steps for an axis that ends above `most`. */
export function axis(most) {
  if (!(most > 0)) return { max: 1, ticks: [0] };
  const raw = most / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw * 0.999);
  const n = Math.ceil(most / step - 1e-9);
  return { max: n * step, ticks: Array.from({ length: n + 1 }, (_, i) => i * step) };
}

/** The saved file: a day a line, and for the time shown the places, stocks, models and single requests. */
export function csvOf(d) {
  const cell = (v) => {
    const s = String(v === undefined || v === null ? "" : v);
    return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s;
  };
  const head = ["Requests", "Failed", "Tokens in", "Tokens out", "Tokens through cache", "Web searches", "Estimated $"];
  const figures = (c) => [c.calls, c.failed, c.input, c.output, c.cache, c.searches, c.usd.toFixed(4)];
  const rows = [["Day", ...head], ...d.line.map((c) => [c.date, ...figures(c)]), []];
  rows.push([d.day ? `On ${d.day}` : `From ${d.from} to ${d.to}`], ["Place", ...head], ...d.places.map((c) => [c.name, ...figures(c)]), [], ["Model", ...head], ...d.models.map((c) => [`${c.company} ${c.model}`, ...figures(c)]));
  if (d.stocks) rows.push([], ["Stock", ...head], ...d.stocks.map((c) => [c.symbol, ...figures(c)]));
  if (d.requests && d.requests.length) rows.push([], ["Time", "Place", "Stock", "Model", "Answered", "Tokens in", "Tokens out", "Estimated $", "Seconds"], ...d.requests.map((r) => [r.at, r.name, r.symbol, r.model, r.ok ? "yes" : "no", r.input, r.output, r.usd.toFixed(4), (r.ms / 1000).toFixed(1)]));
  return rows.map((r) => r.map(cell).join(",")).join("\n");
}

const Mark = ({ g }) => <i className={`aiu-mark aiu-g--${g}`} aria-hidden="true" />;

/** One measure a day, divided by group; a press shows that day alone in everything below. */
function DayChart({ title, line, groups, measure, format, limit = 0, chosen, onPick }) {
  const [at, setAt] = useState(-1);
  const valueOf = (r) => groups.reduce((a, g) => a + ((r.groups[g.id] || {})[measure] || 0), 0);
  const top = Math.max(0, ...line.map(valueOf));
  // the limit is drawn where it belongs on the scale; on a quiet stretch it would press every column flat, so it is written instead
  const drawn = limit > 0 && top >= limit * 0.2;
  const scale = axis(Math.max(top, drawn ? limit : 0));
  const every = Math.max(1, Math.ceil(line.length / 8));
  const hover = at >= 0 ? line[at] : null;
  return (
    <figure className="aiu-chart" aria-label={title} onPointerLeave={() => setAt(-1)}>
      <figcaption>
        <b>{title}</b>
        {limit > 0 && !drawn ? <small>the day&rsquo;s limit, {usd(limit)}, is far above these</small> : null}
      </figcaption>
      <div className="aiu-plot" style={{ height: H }}>
        {scale.ticks.map((t) => (
          <span key={t} className="aiu-grid" style={{ bottom: `${(t / scale.max) * 100}%` }} aria-hidden="true">
            <small>{t === 0 ? "0" : format(t, scale.max / (scale.ticks.length - 1 || 1))}</small>
          </span>
        ))}
        {drawn ? (
          <span className="aiu-limit" style={{ bottom: `${(limit / scale.max) * 100}%` }}>
            <small>Limit for trading {usd(limit)}</small>
          </span>
        ) : null}
        <div className="aiu-cols">
          {line.map((r, i) => {
            const parts = groups.filter((g) => ((r.groups[g.id] || {})[measure] || 0) > 0);
            return (
              <button
                type="button"
                key={r.date}
                className={`aiu-col${chosen === r.date ? " is-on" : chosen ? " is-off" : ""}`}
                aria-pressed={chosen === r.date}
                aria-label={`${dayText(r.date, true)}: ${format(valueOf(r))}, ${many(r.calls, "request")}`}
                onPointerEnter={() => setAt(i)}
                onFocus={() => setAt(i)}
                onBlur={() => setAt(-1)}
                onClick={() => onPick(chosen === r.date ? "" : r.date)}
              >
                <span>
                  {parts.map((g) => (
                    <i key={g.id} className={`aiu-g--${g.id}`} style={{ height: Math.max(2, (r.groups[g.id][measure] / scale.max) * H) }} />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
        {hover ? (
          <div className={`aiu-tip${at > line.length / 2 ? " is-left" : ""}`} style={{ left: `${((at + 0.5) / line.length) * 100}%` }} role="status">
            <span>{dayText(hover.date, true)}</span>
            <b>{format(valueOf(hover))}</b>
            {groups
              .filter((g) => ((hover.groups[g.id] || {})[measure] || 0) > 0)
              .map((g) => (
                <span key={g.id}>
                  <Mark g={g.id} /> {g.name} <em>{format(hover.groups[g.id][measure])}</em>
                </span>
              ))}
            <small>{hover.calls ? many(hover.calls, "request") : "No AI used"}</small>
          </div>
        ) : null}
      </div>
      <div className="aiu-x" aria-hidden="true">
        {line.map((r, i) => (
          <small key={r.date}>{(line.length - 1 - i) % every === 0 ? dayText(r.date) : ""}</small>
        ))}
      </div>
    </figure>
  );
}

/** Ranked bars: the name, a bar (divided by group where it has groups), the cost, and the tokens under it. */
function Ranked({ title, note, rows, groups, top = 8, empty }) {
  const [more, setMore] = useState(false);
  const byMoney = rows.some((r) => r.usd > 0);
  const size = (r) => (byMoney ? r.usd : all(r));
  const most = Math.max(0, ...rows.map(size)) || 1;
  const sum = rows.reduce((a, r) => a + size(r), 0) || 1;
  const shown = more ? rows : rows.slice(0, top);
  return (
    <section className="aiu-box" aria-label={title}>
      <h3>
        {title} {note ? <small>{note}</small> : null}
      </h3>
      {!rows.length ? <p className="ais-note">{empty}</p> : null}
      <ul className="aiu-rank">
        {shown.map((r) => {
          const parts = r.groups ? groups.filter((g) => r.groups[g.id]).map((g) => [g.id, byMoney ? r.groups[g.id].usd : r.groups[g.id].tokens]) : [[r.group || "one", size(r)]];
          return (
            <li key={r.key} data-tip={`${many(r.calls, "request")}${r.failed ? `, ${r.failed} failed` : ""} · ${tok(r.input)} in, ${tok(r.output)} out${r.cache ? `, ${tok(r.cache)} through the cache` : ""}${r.searches ? ` · ${many(r.searches, "web search", "web searches")}` : ""}`}>
              <span className="aiu-rank__n">
                {r.group ? <Mark g={r.group} /> : null}
                {r.label}
              </span>
              <b>{r.usd > 0 ? usd(r.usd) : r.free && r.free === r.calls ? "Free" : usd(0)}</b>
              <span className="aiu-rank__bar" aria-hidden="true">
                {parts.filter(([, v]) => v > 0).map(([g, v]) => (
                  <i key={g} className={`aiu-g--${g}`} style={{ width: `${Math.max(0.6, (v / most) * 100)}%` }} />
                ))}
              </span>
              <small>
                {tok(all(r))} tokens · {many(r.calls, "request")} · {Math.round((size(r) / sum) * 100)}%{r.detail ? ` · ${r.detail}` : ""}
              </small>
            </li>
          );
        })}
      </ul>
      {rows.length > top ? (
        <button type="button" className="ais-link" onClick={() => setMore(!more)}>
          {more ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      ) : null}
    </section>
  );
}

/** The hours of the day, IST: one measure, one colour. */
function Hours({ hours }) {
  const byMoney = hours.some((h) => h.usd > 0);
  const size = (h) => (byMoney ? h.usd : all(h));
  const used = hours.filter((h) => h.calls > 0).map((h) => h.hour);
  if (!used.length) return null;
  const from = Math.min(8, ...used);
  const to = Math.max(16, ...used);
  const rows = hours.slice(from, to + 1);
  const most = Math.max(...rows.map(size)) || 1;
  return (
    <section className="aiu-box" aria-label="By hour of the day">
      <h3>
        By hour of the day <small>{byMoney ? "cost" : "tokens"}, IST</small>
      </h3>
      <div className="aiu-hours">
        {rows.map((h) => (
          <span key={h.hour} data-tip={`${hourText(h.hour)} to ${hourText((h.hour + 1) % 24)}: ${usd(h.usd)}, ${tok(all(h))} tokens, ${many(h.calls, "request")}`}>
            <em>{size(h) === most ? (byMoney ? usd(h.usd) : tok(all(h))) : ""}</em>
            <i style={{ height: `${size(h) > 0 ? Math.max(2, (size(h) / most) * 84) : 0}px` }} />
            <small>{(h.hour - from) % 2 === 0 ? hourText(h.hour) : ""}</small>
          </span>
        ))}
      </div>
    </section>
  );
}

function Days({ line, chosen, onPick }) {
  return (
    <table className="aiu-table">
      <thead>
        <tr>
          <th scope="col">Day</th>
          <th scope="col">Cost</th>
          <th scope="col">Tokens in</th>
          <th scope="col">Tokens out</th>
          <th scope="col">Through cache</th>
          <th scope="col">Requests</th>
          <th scope="col">Failed</th>
          <th scope="col">Reused free</th>
        </tr>
      </thead>
      <tbody>
        {[...line].reverse().filter((r) => r.calls || r.saved).map((r) => (
          <tr key={r.date} className={chosen === r.date ? "is-on" : ""}>
            <th scope="row">
              <button type="button" className="ais-link" onClick={() => onPick(chosen === r.date ? "" : r.date)}>
                {dayText(r.date, true)}
              </button>
            </th>
            <td>{usd(r.usd)}</td>
            <td>{tok(r.input)}</td>
            <td>{tok(r.output)}</td>
            <td>{tok(r.cache)}</td>
            <td>{r.calls}</td>
            <td>{r.failed}</td>
            <td>{r.saved}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Requests({ rows, total, day }) {
  return (
    <>
      <table className="aiu-table aiu-table--words">
        <thead>
          <tr>
            <th scope="col">{day ? "Time" : "Day and time"}</th>
            <th scope="col">Place</th>
            <th scope="col">Stock</th>
            <th scope="col">Model</th>
            <th scope="col">Cost</th>
            <th scope="col">In</th>
            <th scope="col">Out</th>
            <th scope="col">Took</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <th scope="row">{day ? timeText(r.at) : `${dayText(new Date(Date.parse(r.at) + 19800000).toISOString().slice(0, 10))}, ${timeText(r.at)}`}</th>
              <td>
                <Mark g={r.group} /> {r.name}
                {r.kind === "search" ? " · web search" : ""}
                {r.ok ? "" : " · failed"}
              </td>
              <td>{r.symbol || "—"}</td>
              <td>{r.modelName || r.model}</td>
              <td>{usd(r.usd)}</td>
              <td>{tok(r.input + r.cache)}</td>
              <td>{tok(r.output)}</td>
              <td>{(r.ms / 1000).toFixed(1)} s</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="ais-note">
        {total > rows.length ? `The newest ${rows.length} of ${total}. ` : ""}Paid requests only, kept for 60 days. The daily totals are kept for good.
      </p>
    </>
  );
}

const Tile = ({ label, value, sub, children }) => (
  <div className="aiu-tile">
    <span>{label}</span>
    <b>{value}</b>
    {children}
    <small>{sub}</small>
  </div>
);

export default function AiUsage() {
  const { user } = useAuth();
  const owner = Boolean(user && user.role === "superadmin");
  const [range, setRange] = useState(30);
  const [day, setDay] = useState("");
  const [table, setTable] = useState("days");
  const { data: d, error, loading } = useRead(`/api/admin/ai/spend?days=${range}${day ? `&day=${day}` : ""}`, { every: 60000, topics: ["ai"], hold: true });
  const present = useMemo(() => (d ? d.groups.filter((g) => d.line.some((r) => r.groups[g.id])) : []), [d]);

  const save = () => {
    const url = URL.createObjectURL(new Blob([`\ufeff${csvOf(d)}`], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `ai-usage-${d.day || `${d.from}-to-${d.to}`}.csv`;
    document.body.appendChild(a); // Safari does nothing for a link that is not in the page, or whose address is gone at once
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  if (!d) return <section className="ais-card" aria-labelledby="aiu-h"><h2 id="aiu-h">AI usage and cost</h2>{error ? <Alert>{error}</Alert> : <p className="ais-note">Loading…</p>}</section>;

  const t = d.today;
  const share = t.limit > 0 ? Math.min(1, t.trading / t.limit) : 0;
  const scope = d.day ? dayText(d.day, true) : `Last ${RANGES.find((r) => r[0] === range)[1]}`;
  const was = d.before && d.before.usd > 0 ? Math.round(((d.total.usd - d.before.usd) / d.before.usd) * 100) : null;
  const rows = {
    places: d.places.map((p) => ({ ...p, key: p.id, label: p.name })),
    stocks: (d.stocks || []).map((s) => ({ ...s, key: s.symbol, label: s.symbol, detail: s.places.map((p) => p.name.replace(/ \(.*\)$/, "")).slice(0, 2).join(", ") })),
    models: d.models.map((m) => ({ ...m, key: `${m.provider}|${m.model}`, label: m.name || m.model, detail: m.company })),
  };
  return (
    <section className={`ais-card aiu${loading ? " is-busy" : ""}`} aria-labelledby="aiu-h">
      <header className="aiu-head">
        <div>
          <h2 id="aiu-h">AI usage and cost</h2>
          <p className="ais-note">Every AI request, by day, place, stock and model. Cost is estimated from list prices; the company&rsquo;s own bill is final.</p>
        </div>
        <span className="aiu-tools">
          <span className="aiu-seg" role="group" aria-label="Time shown">
            {RANGES.map(([n, name]) => (
              <button
                type="button"
                key={n}
                aria-pressed={range === n}
                onClick={() => {
                  setRange(n);
                  setDay("");
                }}
              >
                {name}
              </button>
            ))}
          </span>
          <button type="button" className="adm-btn" onClick={save} data-tip="Save what is shown as a spreadsheet file">
            Download CSV
          </button>
        </span>
      </header>
      {error ? <Alert>{error}</Alert> : null}

      <div className="aiu-tiles">
        <Tile label="Spent today" value={usd(t.usd)} sub={t.limit > 0 ? `${usd(t.trading)} of the ${usd(t.limit)} limit for trading` : "no daily limit set"}>
          {t.limit > 0 ? (
            <span className={`aiu-meter${share >= 1 ? " is-full" : share >= 0.8 ? " is-near" : ""}`} role="meter" aria-label="Today's limit used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}>
              <i style={{ width: `${share * 100}%` }} />
            </span>
          ) : null}
        </Tile>
        <Tile label="Tokens today" value={tok(all(t))} sub={`${tok(t.input + t.cache)} in, ${tok(t.output)} out`} />
        <Tile label="Requests today" value={t.calls} sub={`${t.failed} failed, ${t.saved} reused free`} />
        <Tile label={`Last ${RANGES.find((r) => r[0] === range)[1]}`} value={usd(d.total.usd)} sub={was === null ? `${tok(all(d.total))} tokens, ${many(d.total.calls, "request")}` : `${was > 0 ? "+" : ""}${was}% against the time before`} />
        <Tile label="Average a day" value={usd(d.activeDays ? d.total.usd / d.activeDays : 0)} sub={`over ${many(d.activeDays, "day")} with AI`} />
        <Tile label="This month" value={usd(d.month.usd)} sub={`${tok(all(d.month))} tokens`} />
      </div>

      {!d.total.calls ? <p className="ais-note">No AI request in this time yet. The record fills by itself from the next one.</p> : null}
      {present.length > 1 ? (
        <ul className="aiu-legend" aria-label="Groups of places">
          {present.map((g) => (
            <li key={g.id}>
              <Mark g={g.id} /> {g.name}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="aiu-two">
        <DayChart title="Cost a day" line={d.line} groups={d.groups} measure="usd" format={usd} limit={t.limit || 0} chosen={d.day} onPick={setDay} />
        <DayChart title="Tokens a day" line={d.line} groups={d.groups} measure="tokens" format={tok} chosen={d.day} onPick={setDay} />
      </div>

      <p className="aiu-scope" aria-live="polite">
        <b>{scope}</b> · {usd(d.chosen.usd)} · {tok(all(d.chosen))} tokens · {many(d.chosen.calls, "request")}
        {d.day ? (
          <button type="button" className="ais-link" onClick={() => setDay("")}>
            Show all days
          </button>
        ) : (
          <small>Press a day in a chart to see that day alone</small>
        )}
      </p>
      <div className="aiu-four">
        <Ranked title="By place" rows={rows.places} groups={d.groups} empty="No request in this time." />
        {owner ? <Ranked title="By stock" note="coloured by place" rows={rows.stocks} groups={d.groups} empty="No request about a single stock in this time." /> : null}
        <Ranked title="By model" rows={rows.models} groups={d.groups} empty="No request in this time." />
        <Hours hours={d.hours} />
      </div>

      <div className="aiu-detail">
        {owner ? (
          <span className="aiu-seg" role="group" aria-label="Detail">
            <button type="button" aria-pressed={table === "days"} onClick={() => setTable("days")}>
              Day by day
            </button>
            <button type="button" aria-pressed={table === "requests"} onClick={() => setTable("requests")}>
              Each paid request
            </button>
          </span>
        ) : null}
        <div className="aiu-scroll" tabIndex={0} role="region" aria-label={table === "days" || !owner ? "Day by day" : "Each paid request"}>
          {table === "days" || !owner ? <Days line={d.line} chosen={d.day} onPick={setDay} /> : <Requests rows={d.requests || []} total={d.requestCount} day={d.day} />}
        </div>
        {d.total.assumed > 0 ? <p className="ais-note">{usd(d.total.assumed)} of this is for models without a price on file, counted at the dearest price there is.</p> : null}
        {d.line.some((r) => r.seeded) ? <p className="ais-note">The record began on {dayText(d.since, true)}. What had been used earlier that day was taken from the day&rsquo;s counter: its total is right, but only Desk AI could be divided by stock and hour.</p> : null}
      </div>
    </section>
  );
}
