// The Watchlist page (29 Nov 2026, the owner: "before Desk add Watchlist … name, ticker, high low number and percentage, last
// closed price, delivery volume and percentages, open interest, RSI, day high low and open, DrishtiAI's bullish or bearish …
// all in one row on a laptop, and a Desk button in each row"). One row a stock on a laptop, a card on a phone.
//
// GROUPS (29 Nov 2026, "following Zerodha's Kite"): tabs for your own groups and NSE's indices, dragged into your order; an
// index group starts with the index itself, then its members; a stock is dragged up or down by the handle at its left. A long
// group is shown 50 at a time, and its daily figures are read for the page on screen.
//
// LIVE: price, change, open, high, low and volume move with Zerodha's ticks the moment the server receives them (each row
// listens to its own symbol).
//
// INDICES (29 Nov 2026): the "Indices" tab (NIFTY indices, SENSEX, India VIX, GIFT NIFTY, the dollar, crude, gold, silver) has
// its own columns — an index has no circuit, volume, delivery or open interest — in IndexRow.jsx.
//
// Open interest and the rest are read every 5 seconds while the market is open; the daily reading
// (RSI, trend) once a minute on the server; delivery is NSE's file, published once after the close. Reads only.

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { api, peek } from "../../api";
import { adminPath } from "../../paths";
import { everyVisible } from "../../visible";
import { Alert, Loading } from "../../ui";
import { PageHead } from "../../ux/PageKit";
import { SymbolSearch } from "../analyzer/Watchlist";
import GroupTabs from "./GroupTabs";
import { useDragSort } from "./useDragSort";
import { useDialog } from "../../dialog/DialogProvider";
import { TickContext, useLiveTicks, useTick } from "../analyzer/liveTicks";
import { radarLabel, radarScore } from "../analyzer/radar";
import { compact, day, num as figure, pct, signed, tone } from "../analyzer/format";
import { viewOf } from "./view";
import IndexRow, { INDEX_COLUMNS, indexFigures } from "./IndexRow";
import "./watchlist.css";

const URL_ = "/api/admin/market/watchboard";
const GROUPS_URL = "/api/admin/market/watchgroups";
const PAGE = 50;
const remembered = () => {
  try {
    return window.localStorage.getItem("vpt.wl.group") || "";
  } catch (_) {
    return "";
  }
};
const isNum = (x) => typeof x === "number" && Number.isFinite(x);
const FILTERS = [
  ["all", "All"],
  ["bullish", "Bullish"],
  ["bearish", "Bearish"],
  ["neutral", "Neutral"],
];
const COLUMNS = [
  ["symbol", "Stock"],
  ["last", "LTP"],
  ["changePct", "Change"],
  ["open", "Open"],
  ["range", "Day high / low"],
  ["prevClose", "Last close"],
  ["fromHigh", "52W high / low"],
  ["toCircuit", "Circuit limits"],
  ["volume", "Volume"],
  ["delivery", "Delivery"],
  ["oi", "Open interest"],
  ["rsi", "RSI"],
  ["score", "DrishtiAI"],
];

// names and distances are read "smallest first"; every other column "largest first"
const ascFirst = (key) => key === "symbol" || key === "toCircuit";
const SORT_LABELS = { fromHigh: "Nearest 52W high", toCircuit: "Nearest a circuit", range: "Day's range", vs200: "Above 200-day average" };

/** A row's figures: the polled quote with the newest tick over it. */
function figuresOf(row, tick, nifty) {
  const q = { ...(row.quote || {}), ...(tick || {}) };
  const d = row.daily || {};
  const prevClose = isNum(q.prevClose) && q.prevClose > 0 ? q.prevClose : (d.prevClose ?? null);
  const last = isNum(q.last) ? q.last : (d.lastClose ?? null);
  const change = isNum(last) && isNum(prevClose) ? last - prevClose : null;
  const changePct = isNum(change) && prevClose ? (change / prevClose) * 100 : null;
  const high52 = isNum(d.high52) ? Math.max(d.high52, isNum(q.high) ? q.high : 0) : null;
  const low52 = isNum(d.low52) ? (isNum(q.low) && q.low > 0 ? Math.min(d.low52, q.low) : d.low52) : null;
  const today = radarScore(q.open ? q : null, nifty);
  // the exchange's day limits, and how far the price is from the nearer one
  const upper = q.upperCircuit > 0 ? q.upperCircuit : null;
  const lower = q.lowerCircuit > 0 ? q.lowerCircuit : null;
  const toUpper = isNum(last) && last > 0 && upper ? ((upper - last) / last) * 100 : null;
  const toLower = isNum(last) && last > 0 && lower ? ((last - lower) / last) * 100 : null;
  return {
    upper,
    lower,
    toUpper,
    toLower,
    toCircuit: isNum(toUpper) && isNum(toLower) ? Math.min(toUpper, toLower) : null,
    symbol: row.symbol,
    last,
    change,
    changePct,
    open: q.open > 0 ? q.open : null,
    high: q.high > 0 ? q.high : null,
    low: q.low > 0 ? q.low : null,
    prevClose,
    high52,
    low52,
    fromHigh: isNum(last) && high52 ? ((last - high52) / high52) * 100 : null,
    fromLow: isNum(last) && low52 ? ((last - low52) / low52) * 100 : null,
    volume: q.volume > 0 ? q.volume : null, // zero means nothing has traded yet, not that we know it
    relVolume: q.volume > 0 && d.avgVolume ? q.volume / d.avgVolume : null,
    delivery: row.delivery ? row.delivery.pct : null,
    oi: row.future ? row.future.oi : null,
    range: isNum(q.high) && isNum(q.low) && q.low > 0 ? ((q.high - q.low) / q.low) * 100 : null,
    rsi: isNum(d.rsi) ? d.rsi : null,
    score: isNum(d.score) ? d.score : null,
    today,
    // 11 Dec 2026, the owner: the word must match the Desk's. The view is the desk's own daily score band (±20), and how the
    // stock trades today is said beside it ("weak today") instead of turning a Bearish score into Neutral.
    view: viewOf(d.score),
  };
}

// 11 Dec 2026, the owner: the Desk's headline is its live intraday call ("LONG in play · score +78"); the Watchlist shows the
// same call, in the same words, above the daily reading — the two answer different questions (today's tape, the daily chart).
const LIVE_WORD = { long: "LONG", short: "SHORT", "wait-long": "WAIT", "wait-short": "WAIT", wait: "WAIT", "no-trade": "NO TRADE" };
const LIVE_MARK = { long: "▲", short: "▼", "wait-long": "▲", "wait-short": "▼", wait: "◆", "no-trade": "■" };
const LIVE_TONE = { long: "bullish", short: "bearish", "wait-long": "wait", "wait-short": "wait", wait: "wait", "no-trade": "wait" };
export function liveWords(live) {
  if (!live || !live.available || !LIVE_WORD[live.state]) return null;
  const inPlay = live.state === "long" || live.state === "short";
  const side = live.side && live.side !== "none" ? ` · ${live.side} side` : "";
  return { chip: `${LIVE_MARK[live.state]} ${LIVE_WORD[live.state]}${inPlay ? " in play" : side}`, tone: LIVE_TONE[live.state] };
}

/** One cell; `label` is what a phone's card shows beside it. */
const Cell = ({ label, className = "", children }) => (
  <td data-label={label} className={className}>
    {children}
  </td>
);

function Row({ row, nifty, onRemove, drag = null }) {
  const tick = useTick(row.symbol);
  const f = figuresOf(row, tick, nifty);
  const d = row.daily || {};
  const del = row.delivery;
  const build = row.build;
  const today = radarLabel(f.today);
  const flags = [...(d.setups || []).map((x) => `▲ ${x}`), ...(d.warnings || []).map((x) => `▼ ${x}`)];
  return (
    <tr className={`${row.isIndex ? "is-index" : ""}${drag && drag.dragging ? " is-dragging" : ""}`} {...(drag ? { "data-drag": "row", "data-drag-id": row.symbol } : {})}>
      <th scope="row" className="wb-stock">
        {drag ? (
          <button type="button" className="wb-grip" onPointerDown={drag.onPointerDown} onKeyDown={drag.onKeyDown} aria-label={`Move ${row.symbol}: drag, or use the up and down arrow keys`}>
            <i aria-hidden="true" />
          </button>
        ) : (
          <span className="wb-grip is-none" aria-hidden="true" />
        )}
        <span>
          <b>
            {row.isIndex ? row.name || row.symbol : row.symbol}
            {row.isIndex && <em>Index</em>}
          </b>
          <small>{row.isIndex ? "the group’s index" : row.name || "—"}</small>
        </span>
      </th>
      <Cell label="LTP" className="wb-ltp">
        <b>{figure(f.last)}</b>
      </Cell>
      <Cell label="Change" className={`is-${tone(f.change)}`}>
        <b>{signed(f.change)}</b>
        <small>{pct(f.changePct)}</small>
      </Cell>
      <Cell label="Open">{figure(f.open)}</Cell>
      <Cell label="Day high / low">
        <span>{figure(f.high)}</span>
        <span>{figure(f.low)}</span>
      </Cell>
      <Cell label="Last close">{figure(f.prevClose)}</Cell>
      <Cell label="52W high / low">
        <span>
          {figure(f.high52)} <em className={`is-${tone(f.fromHigh)}`}>{pct(f.fromHigh, 1)}</em>
        </span>
        <span>
          {figure(f.low52)} <em className={`is-${tone(f.fromLow)}`}>{pct(f.fromLow, 1)}</em>
        </span>
      </Cell>
      <Cell label="Circuit limits" className="wb-circ">
        {f.upper || f.lower ? (
          <>
            <span data-tip="Upper circuit: the highest price the exchange allows today, and how far above the price it is.">
              {figure(f.upper)} <em className={isNum(f.toUpper) && f.toUpper < 2 ? "is-near" : ""}>{isNum(f.toUpper) ? (f.toUpper <= 0 ? "at upper" : `${f.toUpper.toFixed(1)}% away`) : ""}</em>
            </span>
            <span data-tip="Lower circuit: the lowest price the exchange allows today, and how far below the price it is.">
              {figure(f.lower)} <em className={isNum(f.toLower) && f.toLower < 2 ? "is-near" : ""}>{isNum(f.toLower) ? (f.toLower <= 0 ? "at lower" : `${f.toLower.toFixed(1)}% away`) : ""}</em>
            </span>
          </>
        ) : (
          "—"
        )}
      </Cell>
      <Cell label="Volume">
        <span>{compact(f.volume)}</span>
        <small>{isNum(f.relVolume) ? `${f.relVolume.toFixed(1)}× 20-day` : ""}</small>
      </Cell>
      <Cell label="Delivery">
        {del ? (
          <>
            <span>
              {isNum(del.pct) ? `${del.pct.toFixed(1)}%` : "—"} <em>{compact(del.qty)}</em>
            </span>
            <small data-tip={`NSE's delivery file of ${day(del.date)}${isNum(del.avgPct) ? ` · usual ${del.avgPct}%` : ""}`}>
              {day(del.date, { day: "numeric", month: "short" })}
              {del.word ? ` · ${del.word}` : ""}
            </small>
          </>
        ) : (
          "—"
        )}
      </Cell>
      <Cell label="Open interest">
        {row.future ? (
          <>
            <span>{compact(row.future.oi)}</span>
            <small className={build && isNum(build.oiChangePct) ? `is-${tone(build.oiChangePct)}` : ""}>
              {build && isNum(build.oiChangePct) ? `${pct(build.oiChangePct, 1)} ${build.kind}` : "near future"}
            </small>
          </>
        ) : (
          <small>{row.isIndex ? "—" : "no future"}</small>
        )}
      </Cell>
      <Cell label="RSI" className={isNum(f.rsi) ? (f.rsi >= 70 ? "wb-rsi is-hot" : f.rsi <= 30 ? "wb-rsi is-cold" : "wb-rsi") : ""}>
        <b>{isNum(f.rsi) ? f.rsi.toFixed(1) : "—"}</b>
      </Cell>
      <Cell label="DrishtiAI" className="wb-view">
        {liveWords(row.live) ? (
          <>
            <span className={`wb-chip is-${liveWords(row.live).tone}`} data-tip={`The Desk's live intraday call — the same as at the top of the Desk: ${row.live.headline || ""}${isNum(row.live.score) ? ` (score ${signed(row.live.score, 0)}${isNum(row.live.threshold) ? `, needs ±${row.live.threshold}` : ""})` : ""}. Read from today's 5-minute tape, refreshed about every minute. A reading, not advice.`}>
              {liveWords(row.live).chip}
            </span>
            <small>{isNum(row.live.score) ? `live score ${signed(row.live.score, 0)}` : "live call"}</small>
            {f.view ? (
              <small className="wb-daily" data-tip={`The daily chart's technical score ${isNum(f.score) ? signed(f.score, 0) : "—"} of ±100 — the Desk's "Daily reading", on the same daily history. It is the bigger picture; the live call above is today's tape.${flags.length ? ` ${flags.join(" · ")}` : ""}`}>
                Daily: {d.label || f.view} {isNum(f.score) ? signed(f.score, 0) : ""}
              </small>
            ) : null}
          </>
        ) : f.view ? (
          <>
            <span className={`wb-chip is-${f.view}`} data-tip={`The desk's daily technical score ${isNum(f.score) ? signed(f.score, 0) : "—"} of ±100${d.label ? ` (${d.label})` : ""} — the same reading the Desk shows, on the same daily history with today's bar at the live price.${today ? ` Today it trades ${today} against the NIFTY.` : ""} A reading, not advice.${flags.length ? ` ${flags.join(" · ")}` : ""}`}>
              {f.view === "bullish" ? "▲" : f.view === "bearish" ? "▼" : "●"} {d.label || (f.view === "bullish" ? "Bullish" : f.view === "bearish" ? "Bearish" : "Neutral")}
            </span>
            <small>
              {isNum(f.score) ? `score ${signed(f.score, 0)}` : ""}
              {today ? ` · ${today} today` : ""}
            </small>
          </>
        ) : (
          <small>{row.pending ? "reading…" : "—"}</small>
        )}
      </Cell>
      <td className="wb-acts">
        {/* in its own tab (29 Nov 2026), so the watchlist stays where it is and the new tab names the stock and its price */}
        <a className="wb-desk" href={`${adminPath("/stock-report")}?s=${encodeURIComponent(row.symbol)}`} target="_blank" rel="noopener noreferrer" aria-label={`Open ${row.symbol} on the Desk in a new tab`}>
          Desk
        </a>
        {onRemove && (
          <button type="button" className="wb-rm" onClick={() => onRemove(row.symbol)} aria-label={`Remove ${row.symbol} from the watchlist`}>
            ×
          </button>
        )}
      </td>
    </tr>
  );
}

/**
 * 9 Dec 2026 (the owner: "when I scroll the page down table heading is disappeared"): the table's header row stays on screen
 * under the page's sticky top bar. The bar's height changes with the width (rows wrap, the Shubh Labh band), so it is measured:
 * the lowest bottom edge of the sticky bars at the top of the page, handed to the stylesheet as --wb-stick.
 */
export function useStickUnder() {
  useLayoutEffect(() => {
    const el = typeof document !== "undefined" ? document.documentElement : null;
    if (!el || typeof window === "undefined" || typeof document === "undefined") return undefined;
    const bars = () => Array.from(document.querySelectorAll(".tm-top, .adm-head"));
    const put = () => {
      let bottom = 0;
      for (const b of bars()) {
        const cs = window.getComputedStyle(b);
        if ((cs.position !== "sticky" && cs.position !== "fixed") || cs.display === "none") continue;
        const top = parseFloat(cs.top);
        bottom = Math.max(bottom, (Number.isFinite(top) ? top : 0) + (b.offsetHeight || 0));
      }
      el.style.setProperty("--wb-stick", `${Math.ceil(bottom)}px`);
    };
    put();
    window.addEventListener("resize", put);
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(put) : null;
    if (ro) for (const b of bars()) ro.observe(b);
    return () => {
      window.removeEventListener("resize", put);
      if (ro) ro.disconnect();
      el.style.removeProperty("--wb-stick");
    };
  }, []);
}

export default function WatchlistPage() {
  const ask = useDialog();
  useStickUnder(); // 9 Dec 2026: the table's header row stays under the top bar
  const [status, setStatus] = useState(() => peek("/api/admin/market/status"));
  const [groups, setGroups] = useState(null);
  const [max, setMax] = useState(0);
  const [selected, setSelected] = useState(remembered);
  const [board, setBoard] = useState(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState({ key: "", dir: "desc" });
  const [page, setPage] = useState(0);
  const [find, setFind] = useState("");
  const [renaming, setRenaming] = useState(null);
  const [mine, setMine] = useState(null); // your dragged order, shown until the server answers with it
  const [show, setShow] = useState("");

  const mode = status ? status.mode : "";
  const open = Boolean(status && status.marketHours);
  const kite = mode === "kite";

  const loadGroups = useCallback(
    () =>
      api(GROUPS_URL)
        .then((d) => {
          if (!d || !Array.isArray(d.groups)) return;
          setGroups(d.groups);
          setMax(d.max || 0);
        })
        .catch(() => {}),
    []
  );
  useEffect(() => {
    loadGroups();
    return everyVisible(loadGroups, 60000, { topics: ["market"] });
  }, [loadGroups]);

  // the group on screen: the one you chose last, else your open list
  const list = useMemo(() => (kite && groups ? groups : []), [kite, groups]);
  const group = list.find((g) => g.id === selected) || list.find((g) => g.active) || list[0] || null;
  const groupId = group ? group.id : "";
  const count = board ? board.rows.length : 0;

  const load = useCallback(() => {
    api("/api/admin/market/status")
      .then(setStatus)
      .catch((e) => setError(e.message));
    const q = [groupId ? `group=${encodeURIComponent(groupId)}` : "", show ? `show=${encodeURIComponent(show)}` : ""].filter(Boolean).join("&");
    return api(q ? `${URL_}?${q}` : URL_)
      .then((d) => {
        if (d && Array.isArray(d.rows)) setBoard(d);
        setError("");
      })
      .catch((e) => setError(e.message));
  }, [groupId, show]);
  useEffect(() => {
    load();
    return everyVisible(load, open ? (count > 120 ? 10000 : 5000) : 60000, { topics: ["market"] });
  }, [load, open, count > 120]); // eslint-disable-line react-hooks/exhaustive-deps
  // daily figures still being read: look again shortly
  const waiting = Boolean(board && board.rows.some((r) => r.pending));
  useEffect(() => {
    if (!waiting) return undefined;
    const id = setTimeout(load, 3000);
    return () => clearTimeout(id);
  }, [waiting, board, load]);

  const choose = (id) => {
    setSelected(id);
    setPage(0);
    setFind("");
    setShow("");
    setMine(null);
    setRenaming(null);
    setSort({ key: "", dir: "desc" }); // each group has its own columns
    try {
      window.localStorage.setItem("vpt.wl.group", id);
    } catch (_) {
      /* private mode: the choice lasts for this visit */
    }
  };

  const fail = (e) => setError(e.message);
  // the board shown belongs to the chosen group (a slower answer for the last one is not drawn over it)
  const current = board && (!groupId || !board.group || board.group === groupId) ? board : null;
  const own = Boolean(group && group.kind === "own");
  const indices = Boolean(group && group.kind === "indices");
  const columns = indices ? INDEX_COLUMNS : COLUMNS;
  const read = useCallback((r, tick, n) => (indices ? indexFigures(r, tick, n, figuresOf) : figuresOf(r, tick, n)), [indices]);
  const rows = useMemo(() => (current ? current.rows : []), [current]);
  const indexRow = rows.find((r) => r.isIndex) || null;
  const members = useMemo(() => {
    const m = rows.filter((r) => !r.isIndex);
    if (!mine) return m;
    const rank = new Map(mine.map((s, i) => [s, i]));
    return [...m].sort((a, b) => (rank.has(a.symbol) ? rank.get(a.symbol) : 1000) - (rank.has(b.symbol) ? rank.get(b.symbol) : 1000));
  }, [rows, mine]);
  const symbols = members.map((r) => r.symbol);
  const term = find.trim().toUpperCase();
  const found = term ? members.filter((r) => r.symbol.includes(term) || String(r.name).toUpperCase().includes(term)) : members;

  const save = useCallback(
    async (next) => {
      setMine(next);
      try {
        if (own) await api(`${GROUPS_URL}/list`, { method: "PUT", body: { id: group.id.slice(5), symbols: next } });
        else await api(GROUPS_URL, { method: "PUT", body: { group: groupId, order: next } });
        await load();
        await loadGroups();
      } catch (e) {
        setError(e.message);
      }
      setMine(null);
    },
    [own, group, groupId, load, loadGroups]
  );

  const live = useLiveTicks(
    kite ? [...new Set([...(indexRow ? [indexRow.symbol] : []), ...(show ? show.split(",") : symbols.slice(0, PAGE)), "NIFTY 50"])].slice(0, 70) : [],
    kite && rows.length > 0
  );
  const nifty = live.slow["NIFTY 50"] || null;

  // order and page by the once-a-second snapshot; each row itself moves on every tick
  let sorted = found.map((r) => ({ row: r, f: read(r, live.slow[r.symbol], nifty) }));
  if (sort.key) {
    const sign = sort.dir === "asc" ? 1 : -1;
    sorted = [...sorted].sort((a, b) => {
      const x = a.f[sort.key];
      const y = b.f[sort.key];
      if (x === y) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      return sign * (x < y ? -1 : 1);
    });
  }
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE));
  const at = Math.min(page, pages - 1);
  const onPage = sorted.slice(at * PAGE, (at + 1) * PAGE);
  // tell the server which rows are on screen, so it works out their daily figures
  const wanted = members.length > PAGE || term ? onPage.map((x) => x.row.symbol).sort().join(",") : "";
  useEffect(() => {
    setShow(wanted);
  }, [wanted]);

  // Top Gainers and Top Losers are ranked by the market, not by hand
  const movers = Boolean(group && group.kind === "movers");
  const canDrag = !sort.key && !term && filter === "all" && Boolean(group) && !movers;
  const drop = useCallback(
    (next) => {
      // the dragged page put back into the whole group
      const set = new Set(next);
      let i = 0;
      save(symbols.map((s) => (set.has(s) ? next[i++] : s)));
    },
    [save, symbols]
  );
  const drag = useDragSort("row", drop);

  const remove = (x) => save(symbols.filter((y) => y !== x));
  const add = (x) => !symbols.includes(x) && save([...symbols, x]);
  const create = async (name) => {
    const d = await api("/api/admin/market/lists", { method: "POST", body: { action: "add", name } });
    await loadGroups();
    const made = d && d.lists && d.lists.find((l) => l.name.toLowerCase() === name.trim().toLowerCase());
    if (made) choose(`list:${made.id}`);
  };
  const listAction = async (body) => {
    try {
      await api("/api/admin/market/lists", { method: "POST", body });
      await loadGroups();
      await load();
      setRenaming(null);
    } catch (e) {
      fail(e);
    }
  };
  const destroy = async () => {
    const yes = await ask({ tone: "danger", title: `Delete the group “${group.name}”?`, body: <p>The group and its list of stocks are removed. Your other groups stay.</p>, confirmText: "Delete", cancelText: "Keep it" });
    if (!yes) return;
    await listAction({ action: "delete", id: group.id.slice(5) });
    choose("");
  };
  const arrange = (tabs) => {
    setGroups(tabs.map((id) => list.find((g) => g.id === id)).filter(Boolean));
    api(GROUPS_URL, { method: "PUT", body: { tabs } }).then(loadGroups).catch(fail);
  };

  const views = onPage;
  const tally = (v) => views.filter((x) => x.f.view === v).length;
  const up = views.filter((x) => x.f.change > 0).length;
  const down = views.filter((x) => x.f.change < 0).length;
  let shown = filter === "all" ? views : views.filter((x) => x.f.view === filter);
  if (drag.order) {
    const rank = new Map(drag.order.map((s, i) => [s, i]));
    shown = [...shown].sort((a, b) => rank.get(a.row.symbol) - rank.get(b.row.symbol));
  }
  const ids = shown.map((x) => x.row.symbol);
  const order = (key) => setSort((s) => (s.key !== key ? { key, dir: ascFirst(key) ? "asc" : "desc" } : s.dir === (ascFirst(key) ? "asc" : "desc") ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key: "", dir: "desc" }));

  if (!board && !error) return <Loading label="Reading your watchlist…" />;
  const streaming = live.state === "live";

  return (
    <TickContext.Provider value={live.store}>
      <div className="wb">
        <PageHead
          title="Watchlist"
          text="Your own groups and NSE’s indices. Drag a stock or a group to reorder it; press Desk for everything about a stock."
          actions={
            <span className={`wb-live${streaming ? " is-on" : ""}`} role="status">
              <i aria-hidden="true" />
              {mode === "demo" ? "Demo prices" : mode !== "kite" ? "Zerodha not connected" : streaming ? "Live, tick by tick" : open ? "Reading every 5 seconds" : "Market closed"}
            </span>
          }
        />
        {kite && list.length > 0 && <GroupTabs groups={list} selected={groupId} max={max} onSelect={choose} onArrange={arrange} onCreate={create} />}
        <section className="wb-tools" aria-label="Watchlist tools">
          {own && <SymbolSearch id="wb-add" onPick={add} taken={symbols} label="Add a stock" placeholder="Add a stock: name or symbol" />}
          {members.length > 10 && (
            <input type="search" className="wb-find" value={find} onChange={(e) => { setFind(e.target.value); setPage(0); }} placeholder="Find in this group" aria-label="Find in this group" />
          )}
          {own && (
            <span className="wb-own">
              {renaming === null ? (
                <>
                  {!group.active && (
                    <button type="button" onClick={() => listAction({ action: "open", id: group.id.slice(5) })} data-tip="Make this the list the Desk, Advisor, Research and the other pages follow.">
                      Use across the desk
                    </button>
                  )}
                  <button type="button" onClick={() => setRenaming(group.name)}>
                    Rename
                  </button>
                  {list.filter((g) => g.kind === "own").length > 1 && (
                    <button type="button" className="is-danger" onClick={destroy}>
                      Delete group
                    </button>
                  )}
                </>
              ) : (
                <form className="wb-name" onSubmit={(e) => { e.preventDefault(); listAction({ action: "rename", id: group.id.slice(5), name: renaming }); }}>
                  <input value={renaming} onChange={(e) => setRenaming(e.target.value)} maxLength={30} aria-label="Group name" autoFocus />
                  <button type="submit">Save</button>
                  <button type="button" onClick={() => setRenaming(null)}>
                    Cancel
                  </button>
                </form>
              )}
            </span>
          )}
        </section>
        <section className="wb-sum" aria-label="The watchlist at a glance">
          <div className="wb-filters" role="group" aria-label="Show">
            {FILTERS.map(([id, label]) => (
              <button key={id} type="button" className={`is-${id}`} aria-pressed={filter === id} onClick={() => setFilter(id)}>
                {label} <b>{id === "all" ? sorted.length : tally(id)}</b>
              </button>
            ))}
          </div>
          <p>
            <span className="is-up">▲ {up} up</span> <span className="is-down">▼ {down} down</span>
            {pages > 1 && <span>on this page</span>}
          </p>
          <label className="wb-sort">
            Order by
            <select value={sort.key} onChange={(e) => { setSort({ key: e.target.value, dir: ascFirst(e.target.value) ? "asc" : "desc" }); setPage(0); }}>
              <option value="">{movers ? "Biggest move first" : "My order (drag)"}</option>
              {columns.map(([k, l]) => (
                <option key={k} value={k}>
                  {SORT_LABELS[k] || l}
                </option>
              ))}
            </select>
          </label>
        </section>
        <Alert>{error}</Alert>
        {!current ? (
          <p className="wb-empty">{error ? "This group could not be read." : "Reading this group…"}</p>
        ) : rows.length === 0 ? (
          <p className="wb-empty">
            {mode === "none" ? "Connect Zerodha on the Desk, then add stocks here." : own || !group ? "This group is empty. Add a stock above." : movers ? "No NIFTY 100 stock has moved this way yet." : "NSE’s list of this index’s stocks has not been read yet. It is fetched by itself; look again in a minute."}
          </p>
        ) : (
          <table className={`wb-table${indices ? " is-indices" : ""}`}>
            <thead>
              <tr>
                {columns.map(([k, label]) => (
                  <th key={k} scope="col" aria-sort={sort.key === k ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
                    <button type="button" onClick={() => order(k)}>
                      {label}
                      {sort.key === k ? (sort.dir === "asc" ? " ↑" : " ↓") : ""}
                    </button>
                  </th>
                ))}
                <th scope="col">
                  <span className="adm-sr">{indices ? "Desk" : "Desk and remove"}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {indexRow && <Row key={indexRow.symbol} row={indexRow} nifty={nifty} />}
              {shown.map(({ row }) => {
                const handle = canDrag ? { dragging: drag.dragging === row.symbol, onPointerDown: (e) => drag.start(row.symbol, ids, e), onKeyDown: (e) => drag.key(row.symbol, ids, e) } : null;
                return indices ? (
                  <IndexRow key={row.symbol} row={row} nifty={nifty} drag={handle} figuresOf={figuresOf} />
                ) : (
                  <Row key={row.symbol} row={row} nifty={nifty} onRemove={own ? remove : null} drag={handle} />
                );
              })}
            </tbody>
          </table>
        )}
        {pages > 1 && (
          <nav className="wb-pages" aria-label="Pages of this group">
            <button type="button" onClick={() => setPage(at - 1)} disabled={at === 0}>
              ‹ Previous
            </button>
            <span>
              {at * PAGE + 1}–{Math.min((at + 1) * PAGE, sorted.length)} of {sorted.length}
            </span>
            <button type="button" onClick={() => setPage(at + 1)} disabled={at >= pages - 1}>
              Next ›
            </button>
          </nav>
        )}
        <p className="wb-note">
          DrishtiAI’s view is the desk’s daily technical score — the same score and word the Desk shows — with how the stock trades today beside it; arithmetic on prices, not advice and not a promise.{" "}
          {indices
            ? "The dollar (USD/INR), crude, gold and silver are the nearest futures on Zerodha (CDS and MCX), and GIFT NIFTY is the future at GIFT City; a contract lives a few months, so it has no 52-week range or yearly move. India VIX measures expected swings: higher means more fear, not a direction."
            : "Delivery is NSE’s published file (after the close). Open interest is the nearest month’s future; stocks without futures show none."}
          {board && board.failed && Object.keys(board.failed).length ? ` Not read just now: ${Object.keys(board.failed).join(", ")}.` : ""}
        </p>
      </div>
    </TickContext.Provider>
  );
}
