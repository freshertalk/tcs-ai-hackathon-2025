// The chart on a page of its own (/vdesk/chart/SYMBOL), opened from "Chart page" in the Desk's intraday data (the Desk itself
// shows figures, not candles, since 2 January 2027). It fills the window: the live call's entry, stop and targets, intervals,
// chart types, indicators, drawing tools, compare, patterns, pivots, zoom and the technical
// summary, with live prices while Zerodha is connected. Another stock is one search away.

import React, { useEffect, useRef, useState } from "react";
import { BRAND } from "../../brand";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, peek } from "../../api";
import { adminPath } from "../../paths";
import { TickContext, useLiveTicks, useTick } from "../analyzer/liveTicks";
import { useDeskTheme } from "../analyzer/theme";
import ProChart from "./ProChart";
import "./chart.css";
import { everyVisible } from "../../visible";

const SYMBOL_RE = /^[A-Z0-9][A-Z0-9&._ -]{0,24}$/;
const fmt = (x) => (typeof x === "number" && Number.isFinite(x) ? x.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—");

/** The price in the header: the live tick when streaming, else the last quote. */
function Price({ symbol, quote, late = "" }) {
  const tick = useTick(symbol);
  const last = tick && typeof tick.last === "number" ? tick.last : quote ? quote.last : null;
  const prev = quote && typeof quote.prevClose === "number" ? quote.prevClose : quote && typeof quote.change === "number" && typeof quote.last === "number" ? quote.last - quote.change : null;
  const chg = typeof last === "number" && typeof prev === "number" ? last - prev : null;
  const cls = chg > 0 ? "is-up" : chg < 0 ? "is-down" : "";
  return (
    <p className="kp__px" aria-live="off">
      <b>₹{fmt(last)}</b>
      {chg !== null && <span className={cls}>{`${chg > 0 ? "+" : ""}${fmt(chg)} (${chg > 0 ? "+" : ""}${fmt((chg / prev) * 100)}%)`}</span>}
      {late ? <i className="kp__late">{late}</i> : tick && <i className="kc__live">● live</i>}
    </p>
  );
}

/** Find another stock: NSE symbols and names, as the Desk's search. */
function Search({ onPick }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState([]);
  const timer = useRef(null);
  useEffect(() => {
    clearTimeout(timer.current);
    const term = q.trim();
    setResults([]); // Enter must never open the match of the word before
    if (term.length < 2) return undefined;
    let alive = true;
    timer.current = setTimeout(() => {
      api(`/api/admin/market/search?q=${encodeURIComponent(term)}`)
        .then((d) => alive && setResults((d.results || []).slice(0, 8)))
        .catch(() => alive && setResults([]));
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer.current);
    };
  }, [q]);
  const pick = (s) => {
    setQ("");
    setResults([]);
    onPick(s);
  };
  return (
    <div className="kp__search">
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            const typed = q.trim().toUpperCase();
            if (results[0]) pick(results[0].symbol);
            else if (SYMBOL_RE.test(typed)) pick(typed);
          } else if (e.key === "Escape") setQ("");
        }}
        placeholder="Search a stock…"
        aria-label="Search a stock to chart"
        spellCheck="false"
        autoComplete="off"
      />
      {results.length > 0 && (
        <ul className="kp__results" role="listbox">
          {results.map((r) => (
            <li key={r.symbol}>
              <button type="button" onClick={() => pick(r.symbol)}>
                <b>{r.symbol}</b> <span>{r.name || ""}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function ChartPage() {
  const params = useParams();
  const navigate = useNavigate();
  const symbol = String(params.symbol || "").toUpperCase();
  const valid = SYMBOL_RE.test(symbol);
  const [status, setStatus] = useState(() => peek("/api/admin/market/status"));
  const [quote, setQuote] = useState(null);
  const [picture, setPicture] = useState(null); // the live call, drawn on the candles
  const [read, setRead] = useState({ at: 0, failed: false }); // the last quote that came, and whether the newest read did
  const [theme, toggleTheme] = useDeskTheme();
  const mode = status ? status.mode : "none";
  const live = useLiveTicks(valid ? [symbol] : [], mode === "kite", mode === "kite" && valid ? symbol : "");

  useEffect(() => {
    api("/api/admin/market/status")
      .then(setStatus)
      .catch(() => {});
  }, []);
  // 6 Dec 2026: the status is kept current, so a chart opened before the morning Zerodha login switches to the live tick stream
  // the moment the login happens (the "market" topic fires on Zerodha's connection), with a minute's safety net
  useEffect(
    () =>
      everyVisible(
        () =>
          api("/api/admin/market/status")
            .then((s) => s && setStatus((old) => (old && old.mode === s.mode && old.connected === s.connected ? old : s)))
            .catch(() => {}),
        60000,
        { catchUp: true, topics: ["market"] }
      ),
    []
  );
  useEffect(() => {
    document.title = valid ? `${symbol} · Chart · ${BRAND.name}` : `Chart · ${BRAND.name}`;
    return () => {
      document.title = BRAND.name;
    };
  }, [symbol, valid]);
  useEffect(() => {
    setQuote(null); // never the last stock's price, or its call, under the new name
    setPicture(null);
    setRead({ at: 0, failed: false });
    if (!valid) return undefined;
    let alive = true;
    const ask = () => {
      api(`/api/admin/market/verdict/${encodeURIComponent(symbol)}`)
        .then((v) => alive && setPicture((v && v.available && v.picture) || null))
        .catch(() => alive && setPicture(null));
      return api(`/api/admin/market/quotes?symbols=${encodeURIComponent(symbol)}`)
        .then((d) => {
          if (!alive) return;
          setQuote((d.quotes || {})[symbol] || null);
          setRead({ at: Date.now(), failed: false });
        })
        .catch(() => alive && setRead((r) => ({ ...r, failed: true })));
    };
    ask();
    const id = everyVisible(ask, 30000, { topics: ["market"] });
    return () => {
      alive = false;
      id();
    };
  }, [symbol, valid]);

  // 31 Dec 2026: with the server or the stream gone, the price stood still under a green "Zerodha" for as long as the page was open
  const silent = mode === "kite" && live.state !== "live" && read.failed;
  const late = silent ? (read.at ? `not live · read at ${new Date(read.at).toLocaleTimeString("en-IN", { hour12: true, timeZone: "Asia/Kolkata" })}` : "not live") : "";

  const open = (s) => navigate(adminPath(`/chart/${encodeURIComponent(s)}`));

  return (
    <TickContext.Provider value={live.store}>
      <div className="kp">
        <header className="kp__head">
          <Link className="kp__back" to={adminPath("/stock-report")} aria-label="Back to the trading desk" data-tip="The trading desk">
            ←
          </Link>
          <h1 className="kp__sym">{valid ? symbol : "Chart"}</h1>
          {valid && <Price symbol={symbol} quote={quote} late={late} />}
          <span className="kp__grow" />
          <Search onPick={open} />
          <span className={`kp__state ${mode === "kite" && !silent ? "is-on" : ""}`} data-tip={mode === "kite" ? "Zerodha connected: live prices and every intraday interval." : "Zerodha not connected: daily history only. Connect it on the trading desk."}>
            {silent ? "No answer" : mode === "kite" ? (live.state === "live" ? "Live" : "Zerodha") : mode === "demo" ? "Demo" : "Offline"}
          </span>
          <button type="button" className="kc__icon" onClick={toggleTheme} aria-label={theme === "dark" ? "Light theme" : "Dark theme"} data-tip="Light or dark.">
            {theme === "dark" ? "☀" : "☾"}
          </button>
        </header>
        <main className="kp__main">
          {valid ? <ProChart key={symbol} symbol={symbol} live={mode === "kite"} picture={picture} /> : <p className="kc__note">That is not a valid NSE symbol. Search for a stock above.</p>}
        </main>
      </div>
    </TickContext.Provider>
  );
}
