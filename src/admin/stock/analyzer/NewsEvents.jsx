// News & events for the stock open on the Desk (27 Dec 2026). What the exchange has filed and today's headlines are here
// at once, free; the AI's read (a web search across filings, press, wires and social media, each item tied to its page) is
// asked by the server itself when a trade decision needs it, or with the one button. Everything is worked out on the server
// (server/desknews.js); this draws it. Links open the source's own page in a new tab.

import React, { useCallback, useEffect, useState } from "react";
import { api, peek } from "../../api";
import { adminPath } from "../../paths";
import { everyVisible } from "../../visible";
import { exchangeNow } from "../../clock/exchangeClock";
import "./intraday-now.css";

const enc = encodeURIComponent;
const FIRST = 3; // rows of each list shown before "Show all"
const safeUrl = (u) => (/^https?:\/\//i.test(String(u || "")) ? u : null);
const IST = { timeZone: "Asia/Kolkata" };
const dayOf = (ms) => new Date(ms).toLocaleDateString("en-CA", IST);
/** "10:42 AM" for today, "27 Dec, 4:48 PM" for another day: exchange time */
export function when(iso, now = exchangeNow()) {
  const t = Date.parse(iso || "");
  if (!Number.isFinite(t)) return "";
  const time = new Date(t).toLocaleTimeString("en-IN", { ...IST, hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase();
  return dayOf(t) === dayOf(now) ? time : `${new Date(t).toLocaleDateString("en-IN", { ...IST, day: "numeric", month: "short" })}, ${time}`;
}
const DIR = { up: ["up", "▲", "Likely up"], down: ["down", "▼", "Likely down"], unclear: ["flat", "◆", "Direction unclear"] };
const NOVEL = { new: "New", "priced-in": "Already in the price", unclear: "" };
const usd = (x) => (typeof x === "number" ? `$${x < 0.01 && x > 0 ? x.toFixed(4) : x.toFixed(2)}` : "");

/** The panel's data for one stock, kept fresh: every 30 seconds in market hours, every 2 minutes otherwise, and on a change. */
function useNews(symbol, marketOpen = true) {
  const url = symbol ? `/api/admin/market/news/${enc(symbol)}` : "";
  const [state, setState] = useState(() => ({ loading: true, data: url ? peek(url, 60000) : null, error: "" }));
  const read = useCallback(() => {
    if (!url) return Promise.resolve();
    return api(url)
      .then((d) => setState({ loading: false, data: d, error: "" }))
      .catch((err) => setState((s) => ({ loading: false, data: s.data, error: err.message || "The news could not be read." })));
  }, [url]);
  useEffect(() => {
    if (!url) return undefined;
    let alive = true;
    setState({ loading: true, data: peek(url, 60000), error: "" });
    const run = () => alive && read();
    run();
    const stop = everyVisible(run, marketOpen ? 30000 : 120000, { topics: ["news"] });
    return () => {
      alive = false;
      stop();
    };
  }, [url, marketOpen, read]);
  return { ...state, reload: read };
}

function Link({ href, children }) {
  const u = safeUrl(href);
  return u ? (
    <a href={u} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ) : (
    <span>{children}</span>
  );
}

export default function NewsEvents({ symbol, marketOpen = true }) {
  const { data: d, error, loading, reload } = useNews(symbol, marketOpen);
  const [all, setAll] = useState(false);
  const [asking, setAsking] = useState(false);
  const [askErr, setAskErr] = useState("");
  useEffect(() => {
    setAll(false);
    setAsking(false);
    setAskErr("");
  }, [symbol]);

  const ask = () => {
    if (asking) return;
    setAsking(true);
    setAskErr("");
    api(`/api/admin/market/news/${enc(symbol)}/ai`, { method: "POST" })
      .catch((err) => setAskErr(err.message || "The AI could not read the news."))
      .then(() => reload())
      .then(() => setAsking(false));
  };

  if (!d) {
    return (
      <section className="an-card nwe" aria-label="News and events">
        <div className="nw__head">
          <h3>News &amp; events</h3>
        </div>
        <p className="nw__quiet">{error || (loading ? "Reading the exchange's filings and today's headlines…" : "Nothing to show.")}</p>
      </section>
    );
  }
  const ai = d.ai;
  const st = d.aiState || {};
  const busy = asking || st.busy;
  const items = ai ? ai.items : [];
  const cut = (list) => (all ? list : list.slice(0, FIRST));
  const hidden = Math.max(0, items.length - FIRST) + Math.max(0, d.official.length - FIRST) + Math.max(0, d.headlines.length - FIRST);
  const off = (d.connected || []).filter((c) => !c.on);

  return (
    <section className="an-card nwe" aria-label="News and events">
      <div className="nw__head">
        <h3>News &amp; events</h3>
        <a className="nw__all" href={adminPath(`/social?symbol=${enc(symbol)}`)}>
          All news on {symbol}
        </a>
        {st.ready && (
          <button type="button" className="adm-btn nw__go" onClick={ask} disabled={busy} data-tip="A web search across exchange filings, the press, the wires and social media, read by the AI. It uses AI credit; the cost is shown with the answer.">
            {busy ? "Reading the news…" : ai && ai.fresh ? "AI news is up to date" : ai ? "Get AI news again" : "Get AI news"}
          </button>
        )}
      </div>

      {d.flag && (
        <p className="nw__flag" role="status">
          <strong>Event risk.</strong> {d.flag.text} <small>{d.flag.from}</small>
        </p>
      )}
      {!d.flag && d.note ? <p className="nw__quiet">{d.note}</p> : null}

      {/* the AI's read */}
      {ai ? (
        <div className="nw__ai">
          <p className="nw__sum">
            <strong>{ai.summary}</strong>{" "}
            <small>
              AI read, {when(ai.at)}
              {ai.ageMin >= 1 ? ` (${ai.ageMin} min ago)` : ""} · {ai.model}
              {usd(ai.usd) ? ` · about ${usd(ai.usd)}` : ""}
              {ai.sec ? ` · ${ai.sec} s` : ""}
              {ai.auto ? " · asked by itself" : ""}
            </small>
          </p>
          {items.length > 0 && (
            <ul className="nw__list">
              {cut(items).map((i) => {
                const [tone, mark, word] = DIR[i.direction] || DIR.unclear;
                return (
                  <li key={i.url + i.headline} className="nw__item">
                    <span className={`nw__dir is-${tone}`} title={word}>
                      <span aria-hidden="true">{mark}</span>
                      <span className="adm-sr">{word}: </span>
                    </span>
                    <div>
                      <Link href={i.url}>{i.headline}</Link>
                      <small>
                        {i.source} · {i.tierLabel}
                        {i.when ? ` · ${i.when}` : i.age ? ` · ${i.age}` : ""}
                        {NOVEL[i.novelty] ? ` · ${NOVEL[i.novelty]}` : ""} · {i.strength} strength, {i.confidence} confidence
                      </small>
                      {i.why ? <span className="nw__why">{i.why}</span> : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {all && ai.upcoming.length > 0 && <p className="nw__quiet">Scheduled: {ai.upcoming.join(" · ")}</p>}
          {all && ai.caveats.map((c) => <p key={c} className="nw__quiet">{c}</p>)}
        </div>
      ) : busy ? (
        <p className="nw__quiet" role="status">
          The AI is searching filings, the press and social media for this stock. It takes about half a minute; the lists below are already complete.
        </p>
      ) : (
        <p className="nw__quiet">
          {st.ready
            ? `No AI read of this stock today. ${st.on ? "It is asked by itself when a trade decision needs it" : "Need-based AI is switched off"}; the button asks now.`
            : "The AI's news read needs a key for an AI company with web search (AI page). The exchange's filings and the headlines below need no AI."}
        </p>
      )}
      {askErr && <p className="nw__err">{askErr}</p>}

      {/* free, at once; with neither a filing nor a headline one line says so */}
      {!d.official.length && !d.headlines.length && !d.headlinesLoading ? (
        <p className="nw__quiet">Nothing filed on this stock in the last 7 days. No headline on this company today.</p>
      ) : (
      <div className="nw__cols">
        <div>
          <h4>From the exchange</h4>
          {d.official.length ? (
            <ul className="nw__list">
              {cut(d.official).map((i) => (
                <li key={i.kind + i.at + i.title} className="nw__item">
                  <div>
                    <Link href={i.link}>
                      {i.label}: {i.title}
                    </Link>
                    <small>
                      NSE · Official · {when(i.at)}
                      {i.text ? ` · ${i.text}` : ""}
                    </small>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="nw__quiet">Nothing filed on this stock in the last 7 days.</p>
          )}
        </div>
        <div>
          <h4>Today's headlines</h4>
          {d.headlines.length ? (
            <ul className="nw__list">
              {cut(d.headlines).map((i) => (
                <li key={i.link} className="nw__item">
                  <div>
                    <Link href={i.link}>{i.title}</Link>
                    <small>
                      {i.source}
                      {i.tier === "other" ? " · Other site" : i.tier === "social" ? " · Social, unverified" : ""} · {when(i.at)}
                    </small>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="nw__quiet">{d.headlinesLoading ? "Reading today's headlines…" : "No headline on this company today."}</p>
          )}
        </div>
      </div>
      )}

      {(hidden > 0 || all) && (
        <button type="button" className="bya__more" aria-expanded={all} onClick={() => setAll((x) => !x)}>
          {all ? "Show fewer" : `Show all (${hidden} more)`}
        </button>
      )}
      <small className="nw__foot">
        {off.length ? <span data-tip={off.map((c) => `${c.label}: ${c.note}`).join(" ")}>Not connected: {off.map((c) => c.label).join(", ")}. </span> : "All sources are connected. "}
        {d.record && d.record.n ? `${d.record.note} ` : ""}
        Headlines belong to their publishers. Not advice.
      </small>
    </section>
  );
}
