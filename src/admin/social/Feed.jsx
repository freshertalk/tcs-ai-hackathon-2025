// The live feed of the news hub (2 Jan 2027): one row a story, newest first, with its source, the time in India, its tags and a link to the
// article at its source. Everything here is found and filtered without AI; the AI adds its two lines to ONE headline, when asked.
import React, { useState } from "react";
import { api } from "../api";

export const KIND = { rss: "News", site: "News", google: "Google News", youtube: "YouTube", reddit: "Reddit", x: "X", filing: "NSE filing" };
export const GROUPS = [
  { id: "all", label: "All" },
  { id: "news", label: "News", types: ["rss", "site", "google"] },
  { id: "nse", label: "NSE filings", types: ["filing"] },
  { id: "x", label: "X", types: ["x"] },
  { id: "reddit", label: "Reddit", types: ["reddit"] },
  { id: "youtube", label: "YouTube", types: ["youtube"] },
];
const SPANS = [["", "Any time"], ["60", "Last hour"], ["240", "Last 4 hours"], ["today", "Today"], ["1440", "Last 24 hours"]];
export const NONE = { group: "all", market: true, mine: "", category: "", source: "", lang: "", span: "", show: "", sector: "", symbol: "", q: "" };

const DAY = { timeZone: "Asia/Kolkata", day: "numeric", month: "short" };
const HOUR = { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" };
/** "10:42 am" for today in India, "1 Jan, 10:42 am" for another day. */
export function istTime(at, now) {
  const d = new Date(at);
  if (!Number.isFinite(d.getTime())) return "";
  const day = d.toLocaleDateString("en-IN", DAY);
  const t = d.toLocaleTimeString("en-IN", HOUR);
  return day === new Date(now).toLocaleDateString("en-IN", DAY) ? t : `${day}, ${t}`;
}
const fromOf = (span, now) => (!span ? "" : span === "today" ? "today" : new Date(now - Number(span) * 60000).toISOString());

/** The question for the server: every filter is applied there, over everything kept. */
export function queryOf(f, now = Date.now()) {
  const g = GROUPS.find((x) => x.id === f.group);
  const p = { limit: 150, relevant: f.market && !f.source && f.show !== "saved" ? 1 : "", type: g.types && g.types.length === 1 ? g.types[0] : "", mine: f.mine, category: f.category, source: f.source, lang: f.lang, sector: f.sector, symbol: f.symbol, show: f.show, from: fromOf(f.span, now), q: f.q.trim() };
  return Object.entries(p).filter(([, v]) => v !== "" && v !== undefined).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
}
/** The same filters on this side, for what the live stream brings between two reads (and while typing). */
export function fits(it, f, mine = { held: [], watch: [] }, muted = []) {
  const r = it.reading;
  const g = GROUPS.find((x) => x.id === f.group);
  if (g.types && !g.types.includes(it.type)) return false;
  if (f.show === "saved" && !it.saved) return false;
  if (!f.source && f.show !== "saved" && muted.includes(it.sourceId)) return false;
  if (f.source && it.sourceId !== f.source) return false;
  if (f.market && !f.source && f.show !== "saved" && !r.relevant) return false;
  if (f.category && !(it.cats || []).includes(f.category)) return false;
  if (f.lang && (it.lang || "en") !== f.lang) return false;
  if (f.sector && !r.sectors.includes(f.sector)) return false;
  if (f.symbol && !r.symbols.includes(f.symbol)) return false;
  const own = f.mine === "held" ? mine.held : f.mine === "watch" ? mine.watch : null;
  if (own && !r.symbols.some((s) => own.includes(s))) return false;
  const q = f.q.trim().toLowerCase();
  return !q || `${it.title} ${it.text || ""} ${r.summary || ""} ${it.sourceLabel} ${r.symbols.join(" ")}`.toLowerCase().includes(q);
}
/** What the stream pushed, put into the list: a story already here gets one more source, a new one comes in at its time. */
export function merge(items, pushed, mine = { held: [], watch: [] }) {
  const out = items.slice();
  const added = [];
  for (const it of pushed) {
    const k = out.findIndex((x) => x.id === it.id || (it.dup && (x.id === it.dup || x.dup === it.dup)));
    if (k >= 0) {
      const x = out[k];
      if (x.id === it.id) out[k] = { ...x, ...it, also: x.also, unread: x.unread, saved: x.saved };
      else if (x.sourceLabel !== it.sourceLabel && !(x.also || []).some((a) => a.source === it.sourceLabel)) out[k] = { ...x, also: [...(x.also || []), { source: it.sourceLabel, link: it.link, at: it.at }] };
      continue;
    }
    const s = it.reading.symbols;
    out.push({ ...it, unread: true, saved: false, held: s.some((x) => mine.held.includes(x)), watched: s.some((x) => mine.watch.includes(x)) });
    added.push(it.id);
  }
  return { items: out.sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 300), added };
}

function Pick({ label, value, onChange, children }) {
  return (
    <label className={`soc-sel ${value ? "is-on" : ""}`}>
      <span className="soc-vh">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        {children}
      </select>
    </label>
  );
}

/** The filters: one row of kinds, one of quiet choices. What is set is said below, and cleared in one press. */
export function Filters({ f, set, categories, sources, sectors, muted, onUnmute }) {
  const [more, setMore] = useState(false);
  const on = ["mine", "category", "source", "lang", "span", "show"].filter((k) => f[k]).length;
  const name = (id) => (sources.find((x) => x.id === id) || { label: id === "nse-filings" ? "NSE filings" : "a source no longer listed" }).label;
  return (
    <>
      <div className="soc-filters">
        <div className="soc-seg" role="group" aria-label="Kind of source">
          {GROUPS.map((g) => (
            <button key={g.id} type="button" aria-pressed={f.group === g.id} onClick={() => set({ group: g.id })}>
              {g.label}
            </button>
          ))}
        </div>
        <input className="soc-search" type="search" value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder="Search the feed" aria-label="Search the feed" />
        <button type="button" className="soc-more" aria-expanded={more} onClick={() => setMore(!more)}>
          Filters{on ? ` · ${on}` : ""}
        </button>
      </div>
      <div className={`soc-filters soc-filters--more ${more ? "is-open" : ""}`}>
        <Pick label="Whose stocks" value={f.mine} onChange={(v) => set({ mine: v })}>
          <option value="">All stocks</option>
          <option value="held">My open positions</option>
          <option value="watch">My watchlist</option>
        </Pick>
        <Pick label="Category" value={f.category} onChange={(v) => set({ category: v })}>
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Pick>
        <Pick label="Source" value={f.source} onChange={(v) => set({ source: v })}>
          <option value="">All sources</option>
          <option value="nse-filings">NSE filings</option>
          {sources.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </Pick>
        <Pick label="Language" value={f.lang} onChange={(v) => set({ lang: v })}>
          <option value="">Any language</option>
          <option value="en">English</option>
          <option value="hi">Hindi</option>
        </Pick>
        <Pick label="Time" value={f.span} onChange={(v) => set({ span: v })}>
          {SPANS.map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </Pick>
        <Pick label="Read or saved" value={f.show} onChange={(v) => set({ show: v })}>
          <option value="">Read and unread</option>
          <option value="unread">Unread only</option>
          <option value="saved">Saved</option>
        </Pick>
        <label className={`soc-pick soc-only ${f.market ? "is-on" : ""}`}>
          <input type="checkbox" checked={f.market} onChange={(e) => set({ market: e.target.checked })} /> Market-related only
        </label>
      </div>
      {(f.symbol || f.sector || on > 0 || muted.length > 0) && (
        <p className="soc-active">
          {(f.symbol || f.sector || on > 0) && "Showing only "}
          {f.symbol && (
            <button type="button" className="soc-sym" onClick={() => set({ symbol: "" })} aria-label={`Clear the ${f.symbol} filter`}>
              {f.symbol} ×
            </button>
          )}
          {f.sector && (
            <button type="button" className="soc-chip" onClick={() => set({ sector: "" })} aria-label="Clear the sector filter">
              {(sectors.find((x) => x.id === f.sector) || {}).name || f.sector} ×
            </button>
          )}
          {on > 0 && (
            <button type="button" className="soc-chip" onClick={() => set({ ...NONE, group: f.group, q: f.q, market: f.market, symbol: f.symbol, sector: f.sector })}>
              Clear {on} filter{on === 1 ? "" : "s"} ×
            </button>
          )}
          {muted.length > 0 && <span>Muted: </span>}
          {muted.map((id) => (
            <button type="button" key={id} className="soc-chip" onClick={() => onUnmute(id)} aria-label={`Show ${name(id)} again`}>
              {name(id)} ×
            </button>
          ))}
        </p>
      )}
    </>
  );
}

const TONES = { bullish: ["up", "▲ Bullish"], bearish: ["down", "▼ Bearish"], neutral: ["flat", "● Neutral"] };

/** One story. */
export function Item({ it, now, fresh, picked, onPick, onSymbol, onMark, onMore, catName, ToneTag }) {
  const [open, setOpen] = useState(false);
  const [ai, setAi] = useState({ busy: false, err: "" });
  const r = it.reading;
  const read = () => it.unread && onMark({ read: [it.id] }, it.id);
  const ask = async () => {
    setAi({ busy: true, err: "" });
    try {
      const d = await api(`/api/admin/social/items/${encodeURIComponent(it.id)}/ai`, { method: "POST" });
      onMore(it.id, d.more);
      setAi({ busy: false, err: "" });
    } catch (e) {
      setAi({ busy: false, err: e.message });
    }
  };
  const sum = r.summary && r.summary !== it.title ? r.summary : "";
  return (
    <li className={`soc-item ${fresh ? "is-new" : ""} ${it.unread ? "is-unread" : ""} ${it.held ? "is-held" : ""}`}>
      <input type="checkbox" className="soc-item__pick" checked={picked} onChange={() => onPick(it.id)} aria-label={`Select: ${it.title}`} />
      <div className="soc-item__body">
        <div className="soc-item__top">
          {it.unread && <i className="soc-new" title="Not read yet" />}
          <b className="soc-item__src">{it.sourceLabel}</b>
          <time dateTime={it.at} title={`${new Date(it.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST`}>
            {istTime(it.at, now)}
          </time>
          {it.also && it.also.length > 0 && <span>+{it.also.length} more</span>}
          {it.held && <em className="soc-mine">You hold it</em>}
          {!it.held && it.watched && <em className="soc-mine is-watch">Watchlist</em>}
        </div>
        <a className="soc-item__title" lang={it.lang === "hi" ? "hi" : undefined} href={it.link || undefined} target="_blank" rel="noopener noreferrer" onClick={read} onAuxClick={read}>
          {it.title}
        </a>
        {sum && <p className="soc-item__sum">{sum}</p>}
        <div className="soc-item__tags">
          {r.symbols.map((s) => (
            <button type="button" key={s} className="soc-sym" onClick={() => onSymbol(s)} data-tip={`Show only ${s}`}>
              {s}
            </button>
          ))}
          {(it.cats || []).filter((c) => c !== "market").map((c) => (
            <span key={c} className="soc-chip">
              {catName(c)}
            </span>
          ))}
          {r.relevant ? <ToneTag v={r.sentiment} /> : <span className="soc-chip is-dim">Not market-related</span>}
          {r.relevant && r.impact === "high" && <span className="soc-impact is-high">High impact</span>}
          {r.by === "ai" && <span className="soc-by is-ai" data-tip="Tone and impact read by the AI model">AI</span>}
        </div>
        {open && (
          <div className="soc-item__more">
            {!sum && it.text && <p>{it.text.slice(0, 280)}</p>}
            {it.also && it.also.length > 0 && (
              <p>
                Also at{" "}
                {it.also.map((a, i) => (
                  <React.Fragment key={a.source}>
                    {i > 0 && ", "}
                    <a href={a.link || undefined} target="_blank" rel="noopener noreferrer">
                      {a.source}
                    </a>
                  </React.Fragment>
                ))}
              </p>
            )}
            {it.more ? (
              <div className="soc-aiout">
                <p>{it.more.summary}</p>
                <p lang={it.lang === "hi" ? "en" : "hi"}>{it.more.translation}</p>
                <p>
                  <span className={`soc-tone is-${(TONES[it.more.sentiment] || TONES.neutral)[0]}`}>{(TONES[it.more.sentiment] || TONES.neutral)[1]}</span> · {it.more.impact} impact: {it.more.why}
                </p>
                <small>Written by {it.more.model || "the AI"} from the headline alone. Not advice.</small>
              </div>
            ) : (
              <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={ask} disabled={ai.busy} data-tip="One small paid request, kept for next time. Needs the AI switch on.">
                {ai.busy ? "Reading…" : it.lang === "hi" ? "Summary and English (AI)" : "Summary and Hindi (AI)"}
              </button>
            )}
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => onMark({ mute: it.sourceId })}>
              Mute {it.sourceLabel}
            </button>
            {ai.err && <p className="soc-bad">{ai.err}</p>}
          </div>
        )}
      </div>
      <div className="soc-item__do">
        <a className="soc-act is-open" href={it.link || undefined} target="_blank" rel="noopener noreferrer" onClick={read} onAuxClick={read} aria-label={`Open link: ${it.title}`}>
          Open ↗
        </a>
        <button type="button" className="soc-act" aria-pressed={Boolean(it.saved)} onClick={() => onMark(it.saved ? { unsave: it.id } : { save: it.id }, it.id)} aria-label={it.saved ? "Remove from saved" : "Save"} data-tip={it.saved ? "Saved" : "Save"}>
          {it.saved ? "★" : "☆"}
        </button>
        <button type="button" className="soc-act" aria-expanded={open} onClick={() => setOpen(!open)} aria-label="More about this headline" data-tip="More">
          ⋯
        </button>
      </div>
    </li>
  );
}

const STATE = { ok: ["is-ok", "working"], failing: ["is-bad", "failing"], resting: ["is-bad", "resting, tried hourly"], old: ["is-bad", "nothing new for days"], waiting: ["", "not read yet"] };
/** How each source is doing. Folded: the one line says it when all is well. */
export function Health({ h }) {
  if (!h || !h.sources) return null;
  const files = h.filings ? h.filings.feeds.map((x) => ({ id: `nse-${x.id}`, label: `NSE · ${x.label}`, state: x.error ? "failing" : x.good ? "ok" : "waiting", okMinAgo: x.good ? Math.round((Date.now() - Date.parse(x.good)) / 60000) : null, error: x.error })) : [];
  const all = [...files, ...h.sources];
  const ok = all.filter((x) => x.state === "ok").length;
  const d = h.outMs || {};
  return (
    <details className="soc-card soc-health">
      <summary>
        <h3>Source health</h3>
        <span>
          {ok} of {all.length} working
        </span>
      </summary>
      {d.half !== null && d.half !== undefined && (
        <p className="soc-dim">
          From a source’s answer to the push to your screen: {d.half < 1 ? "under 1" : Math.round(d.half)} ms, at most {Math.max(1, Math.round(d.most))} ms for 95 in 100.{h.lateMin !== null ? ` A headline is typically here ${h.lateMin} min after its publisher’s own time.` : ""}
        </p>
      )}
      <ul>
        {all.sort((a, b) => (a.state === "ok") - (b.state === "ok")).map((x) => (
          <li key={x.id}>
            <i className={(STATE[x.state] || STATE.waiting)[0]} aria-hidden="true" />
            <b>{x.label}</b>
            <span>
              {(STATE[x.state] || STATE.waiting)[1]}
              {x.okMinAgo !== null && x.okMinAgo !== undefined ? ` · read ${x.okMinAgo < 1 ? "just now" : `${x.okMinAgo} min ago`}` : ""}
              {x.everyMin ? ` · every ${x.everyMin} min` : ""}
            </span>
            {x.error && <small className="soc-bad">{x.error}</small>}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** The results days ahead, from the exchange's own board-meeting notices. */
export function Results({ rows, onSymbol }) {
  if (!rows || !rows.length) return null;
  const by = {};
  for (const x of rows.slice().sort((a, b) => a.date.localeCompare(b.date)).slice(0, 60)) (by[x.date] = by[x.date] || []).push(x.symbol);
  return (
    <section className="soc-card" aria-labelledby="soc-res-h">
      <h3 id="soc-res-h">Results ahead</h3>
      <dl className="soc-res">
        {Object.entries(by).slice(0, 5).map(([day, list]) => (
          <div key={day}>
            <dt>{new Date(`${day}T06:00:00Z`).toLocaleDateString("en-IN", { ...DAY, weekday: "short" })}</dt>
            <dd>
              {list.slice(0, 10).map((s) => (
                <button type="button" key={s} className="soc-sym" onClick={() => onSymbol(s)}>
                  {s}
                </button>
              ))}
              {list.length > 10 && <small>+{list.length - 10}</small>}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
