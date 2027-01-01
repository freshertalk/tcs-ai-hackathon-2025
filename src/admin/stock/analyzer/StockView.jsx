import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, peek } from "../../api";
import { readStock } from "../deskReads";
import { useTopics } from "../../live";
import { Alert, Loading } from "../../ui";
import { clock, day, inr, isNum, num, pct, signed, tone, when } from "./format";
import { useTick } from "./liveTicks";
import PriceChart from "./PriceChart";
import DeskGlance from "./DeskGlance";
import { MisChip, useMorning } from "./MorningCall";
import { History, Indicators, Levels, ScoreCard, Setups } from "./Panels";
import PositionSizer from "./PositionSizer";
import BacktestPanel from "./BacktestPanel";
import VerdictPanel, { SlowHorizons } from "./VerdictPanel";
import IntradayChart from "./IntradayChart";
import AiPanel from "./AiPanel";
import Trust, { proofOf } from "../../Trust";
import useVerdict, { callActive, callLabel, callTone, leanOf, relyWord, scoreSays, scoreShown } from "./useVerdict";
import { dailyWords } from "./reading";
import { exchangeNow } from "../../clock/exchangeClock";
import useTripwires from "./useTripwires";
import useTape from "./useTape";
import useDeskAi from "./useDeskAi";
import DeskAi from "./DeskAi";
import OrderBook from "./OrderBook";
import KeyLevels from "./KeyLevels";
import FastRead from "./FastRead";
import HeldHere from "../trade/HeldHere";
import { TradeButtons } from "../trade/TradeContext";
import Behaviour from "./Behaviour";
import ProChart from "../chart/ProChart";
import AiBrain from "./AiBrain";
import SessionHistory from "./SessionHistory";
import HorizonCard, { ForecastChips, useHorizon } from "./HorizonCard";
import ConsensusCard from "./ConsensusCard";
import NextMoves, { useBestcast } from "./NextMoves";
import { isOld } from "./staleNote";
import BeforeYouAct, { minsToSquareOff } from "./BeforeYouAct";
import TradePlan, { planShown, useTradePlan } from "./TradePlan";
import DeskGuide from "./DeskGuide";
import NewsEvents from "./NewsEvents";
import { tradeChecks } from "./intradayChecks";
import { useExchangeNow } from "../../clock/exchangeClock";
import AheadCard, { useAhead } from "./AheadCard";
import EvidenceCard from "./EvidenceCard";
import DeskReview, { useDeskReview } from "../review/DeskReview";
import { callLabel as oddsLabel } from "../advisor/advisorMath";
import { DeskPart, DeskPartsBar, useDeskParts } from "./DeskParts";
import { everyVisible } from "../../visible";
import { glide } from "../../motion/flow";

const TABS = [
  { id: "overview", label: "Reading" },
  { id: "glance", label: "At a glance" },
  { id: "behaviour", label: "Behaviour & AI" },
  { id: "setups", label: "Setups" },
  { id: "levels", label: "Levels" },
  { id: "indicators", label: "Indicators" },
  { id: "ai", label: "AI strategist" },
  { id: "size", label: "Position size" },
  { id: "backtest", label: "Backtest" },
  { id: "history", label: "History" },
];
const RANGES = [
  { bars: 66, label: "3M" },
  { bars: 130, label: "6M" },
  { bars: 260, label: "1Y" },
  { bars: 520, label: "2Y" },
];

const enc = encodeURIComponent;

// the chart you last chose (1 min, 5 min or daily) is remembered on this device
const CHART_KEY = "vpt.desk.chart";
const storedChart = () => {
  try {
    const m = window.localStorage.getItem(CHART_KEY);
    return ["pro", "m1", "m5", "daily"].includes(m) ? m : null;
  } catch (_) {
    return null;
  }
};

// On a wide screen the verdict sits in its own column beside the chart. On
// anything narrower it becomes the first tab, so nothing is pushed out of reach.
const BEHIND_KEY = "vpt.desk.behind";
function storedBehind() {
  try {
    return window.localStorage.getItem(BEHIND_KEY) === "open";
  } catch (_) {
    return false;
  }
}
const WIDE = "(min-width: 1280px)";
// the chart is fitted to the screen wherever the positions dock (not the phone's bottom bar) is the bottom edge
const FIT = "(min-width: 1101px)";
function useWide(query = WIDE) {
  const can = typeof window !== "undefined" && typeof window.matchMedia === "function";
  const [wide, setWide] = useState(() => (can ? window.matchMedia(query).matches : true));
  useEffect(() => {
    if (!can) return undefined;
    const mq = window.matchMedia(query);
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [can, query]);
  return wide;
}

/**
 * The cockpit's measurements:
 *   · the head's height, written to --dk-head on the stock's frame, so the rail can sit exactly under it;
 *   · where the three columns start on the page, written to --dk-grid-top on the Desk, so the watchlist column and
 *     the rail end exactly at the bottom of the screen;
 *   · the height the chart may take: what the screen has left under the chart's own top edge, above the positions dock.
 *     It is measured, not guessed, because what stands above the chart changes (a notice, a wrapped line).
 * @returns { frame, head, chartHeight } — two callback refs and a number of pixels (null: let the chart size itself)
 */
function useCockpit(enabled) {
  const [chartHeight, setChartHeight] = useState(null);
  const els = useRef({ frame: null, head: null, ro: null, timer: 0 });
  const measure = useCallback(() => {
    const { frame, head } = els.current;
    if (!frame) return;
    if (head) frame.style.setProperty("--dk-head", `${Math.round(head.offsetHeight)}px`);
    // where the Desk's three columns start on the page (under the search row):
    // the watchlist column and the rail end at the bottom of the screen from THAT line, not from the top bar
    const grid = frame.closest(".an__grid");
    if (grid && grid.parentElement) grid.parentElement.style.setProperty("--dk-grid-top", `${Math.round(grid.getBoundingClientRect().top + window.scrollY)}px`);
    if (!enabled) {
      setChartHeight(null);
      return;
    }
    const plot = frame.querySelector(".sv__chart .kc__plot");
    if (!plot) return;
    // the chart stands right under the first-sight panel (27 Nov 2026): it takes what the screen has left from its own top
    // edge down to the positions dock, so the price, the key figures and the chart are seen together — never less than a
    // readable 380px, never more than 640px
    const dock = document.querySelector(".tm-dock");
    const top = plot.getBoundingClientRect().top + window.scrollY;
    const room = window.innerHeight - (dock ? dock.offsetHeight : 0) - top - 14;
    const next = Math.max(380, Math.min(640, Math.round(room)));
    setChartHeight((cur) => (cur !== null && Math.abs(cur - next) < 6 ? cur : next));
  }, [enabled]);
  // a short timer, not an animation frame: a frame never comes while the tab is in the background, and the layout
  // must be right the moment you switch to it
  const later = useCallback(() => {
    clearTimeout(els.current.timer);
    els.current.timer = setTimeout(measure, 40);
  }, [measure]);
  const watch = useCallback(() => {
    const e = els.current;
    if (e.ro) e.ro.disconnect();
    e.ro = null;
    if (typeof ResizeObserver === "undefined" || !e.frame) return;
    e.ro = new ResizeObserver(later);
    for (const el of [e.head, document.querySelector(".tm-dock"), document.querySelector(".an__desk"), e.frame.querySelector(".dg"), e.frame.querySelector(".nm")]) if (el) e.ro.observe(el);
    later();
  }, [later]);
  const frame = useCallback(
    (el) => {
      els.current.frame = el;
      watch();
    },
    [watch]
  );
  const head = useCallback(
    (el) => {
      els.current.head = el;
      watch();
    },
    [watch]
  );
  useEffect(() => {
    const e = els.current; // one object for the life of the component
    window.addEventListener("resize", later);
    later();
    return () => {
      window.removeEventListener("resize", later);
      clearTimeout(e.timer);
      if (e.ro) e.ro.disconnect();
    };
  }, [later]);
  const element = useCallback(() => els.current.frame, []);
  return { frame, head, chartHeight, measure: later, element };
}

/** The bar that stays on screen: symbol, the live call, and the price — flashing on each tick. */
/**
 * The Advisor's reading for the open stock, beside the live call: the best measured-odds
 * call and its grade (A and B are backed by the forward test, C is not), or "no edge".
 * It opens the full reading. A grade is a measured frequency, not a promise.
 */
function OddsChip({ symbol, onOpen }) {
  const url = `/api/admin/market/edge/${encodeURIComponent(symbol)}`;
  const [r, setR] = useState(() => peek(url, 10 * 60 * 1000));
  useEffect(() => {
    let alive = true;
    setR(peek(url, 10 * 60 * 1000));
    api(url)
      .then((d) => alive && setR(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [url]);
  // 6 Dec 2026: the measured odds are re-worked by the server (market/edge publishes "research") — the chip follows at once
  useTopics(["research"], () =>
    api(url)
      .then((d) => d && setR(d))
      .catch(() => {})
  );
  if (!r || !r.available) return null;
  const b = r.best;
  return (
    <button
      type="button"
      className={`sv__odds sv__odds--${b ? b.grade : "none"}`}
      onClick={onOpen}
      data-tip={
        b
          ? `Measured odds: ${oddsLabel(b.kind, b.side)}, grade ${b.grade} — ${b.winPct}% of ${b.n} similar days made money, ${b.expR > 0 ? "+" : ""}${b.expR}R on average after costs. ${b.grade === "C" ? "The forward test does not back it: treat it as noise." : "The forward test backs it."} Opens the full reading.`
          : "Measured odds: the days most like today do not show a favourable result after costs. Opens the full reading."
      }
    >
      <span>Odds</span>
      {b ? (
        <>
          {oddsLabel(b.kind, b.side)} <b>{b.grade}</b>
        </>
      ) : (
        "no edge"
      )}
    </button>
  );
}

const SCORE_EVERY_MS = 60000; // the server's one daily reading a minute (market/service.js SCORE_SLOT_MS)

function Ticker({ symbol, meta, px: polledPx, chg: polledChg, chgPct: polledPct, sub: polledSub, call, odds = null, forecast = null, mis = null, daily = null, plan = null }) {
  // 11 Dec 2026 (the owner: "in both these screens the score should be correct and similar"): the daily reading the Watchlist
  // shows ("▼ Strongly bearish · score -85") is in the head too, in the same words (reading.js). It leads when there is no
  // live call (after the close, before the open), and stands under the live call while the session runs.
  const dw = daily ? dailyWords(daily.value, daily.label) : null;
  const callOn = Boolean(call && call.available);
  // 31 Dec 2026: how far to rely on the call comes before its score: "not proven · score +94", with the record behind the words
  const rely = relyWord(call);
  // the score stays in the line until the call's own record shows that a higher score has done no better; the tip always has it
  const says = scoreSays(call);
  const scoreTxt = call && isNum(call.score) ? `${call.score > 0 ? "+" : ""}${call.score}` : "";
  // the price reads the live stream directly: each tick lands here at once, without redrawing the page
  const tick = useTick(symbol);
  const streamed = Boolean(tick && isNum(tick.last));
  const px = streamed ? tick.last : polledPx;
  const chg = streamed && isNum(tick.change) ? tick.change : polledChg;
  const chgPct = streamed && isNum(tick.changePct) ? tick.changePct : polledPct;
  const sub = streamed
    ? `${tick.streamed === false ? `the stream is silent for this stock: read from Zerodha at ${clock(tick.asOf)}` : "streaming"}${tick.time ? ` · last trade ${tick.time.slice(11, 19)}` : ""}${isNum(tick.bid) && isNum(tick.ask) ? ` · bid ${num(tick.bid)} · ask ${num(tick.ask)}` : ""}`
    : polledSub;
  const [flash, setFlash] = useState("");
  const was = useRef(null);
  useEffect(() => {
    const before = was.current;
    was.current = px;
    if (before === null || before === px) return undefined;
    setFlash(px > before ? "up" : "down");
    const id = setTimeout(() => setFlash(""), 700);
    return () => clearTimeout(id);
  }, [px]);
  return (
    <header className="sv__ticker">
      <div className="sv__tk-id">
        <h2 className="sv__sym">{symbol}</h2>
        {odds}
        <p className="sv__meta">{meta}</p>
      </div>
      <div className="sv__tk-call">
        {callOn || !dw ? (
          <span className={`callchip is-${callTone(call)} ${callActive(call) ? "is-active" : ""}`}>{callLabel(call)}</span>
        ) : (
          <span
            className={`callchip sv__tk-word is-${dw.view === "bullish" ? "long" : dw.view === "bearish" ? "short" : "flat"}`}
            data-tip={`The daily chart's technical score ${dw.score} of ±100 (${dw.word}): the same reading, on the same bars, as the Watchlist shows. It leads here because there is no live intraday call now. A reading, not advice.`}
          >
            {dw.chip}
          </span>
        )}
        <small data-tip={rely ? `${call.session.label}. The record: ${call.stand.text}. ${call.stand.act ? "Such calls have made money after charges, clear of chance." : "Watch it, or take it on paper."} The score (±100) is how strongly the readings agree, not how often the call is right.${says ? ` Score ${scoreTxt}: on this desk ${says.text}.` : ""}` : undefined}>
          {callOn
            ? <>{call.weakening ? "⚠ weakening · " : ""}{rely ? <Trust proof={proofOf(call.stand)} tip="" /> : call.session.label}{scoreShown(call) ? ` · score ${scoreTxt}` : ""}</>
            : dw
              ? `score ${dw.score} · live call off`
              : "live call off"}
        </small>
        {callOn && dw ? (
          <small className="sv__tk-daily" data-tip={`The daily chart's technical score ${dw.score} of ±100: the same reading, on the same bars, as the Watchlist's "Daily" line. It is the bigger picture; the call above is today's tape.`}>
            Daily: {dw.word} {dw.score}
          </small>
        ) : null}
        {/* when Zerodha squares off intraday positions in this stock (3:12 PM in the F&O list), always in view */}
        <MisChip sq={mis} />
      </div>
      {forecast}
      <div
        className={`sv__px is-${tone(chg)} ${flash ? `is-tick-${flash}` : ""}`}
        data-tip="The live price, and its change from yesterday’s close. It flashes green or red on each tick."
      >
        <b>{inr(px)}</b>
        <span>
          {signed(chg)} ({pct(chgPct)})
        </span>
        <small>{sub}</small>
      </div>
      {/* only drawn for the account owner; greyed out while the trading switch is off */}
      {/* on a phone this row is docked above the bottom bar (house.css), so the price, Buy and Sell stay in reach */}
      <div className="sv__trade">
        {plan && (
          <button type="button" className={`sv__dockplan ${plan.watch ? "is-watch" : ""}`} onClick={plan.onOpen} data-tip="The entry, the stop, the target and the size are in the trade plan.">
            {plan.watch ? "Watch" : "Plan"}: {plan.side}
          </button>
        )}
        <span className="sv__dock" aria-hidden="true">
          {symbol}
          <b className={`is-${tone(chg)}`}>{inr(px)}</b>
        </span>
        {/* 31 Dec 2026: the buttons follow the record: filled only for the side a proven call is in play on, outlined otherwise */}
        <TradeButtons symbol={symbol} exchange="NSE" lean={leanOf(call)} />
      </div>
    </header>
  );
}

export default function StockView({ symbol, quote, quoteOld = null, status, streaming = false, inWatchlist = true, onAdd = null, onNow = null }) {
  const [state, setState] = useState({ loading: true });
  const [intraday, setIntraday] = useState(null);
  // before any part of the page asks (a layout effect runs first): the first screen's reads come in one request
  useLayoutEffect(() => {
    readStock(symbol);
  }, [symbol]);
  const wide = useWide();
  const [tab, setTab] = useState(wide ? "overview" : "verdict");
  // a year of candles is too dense for a phone; start there with six months
  const [bars, setBars] = useState(() => (typeof window !== "undefined" && window.innerWidth < 700 ? 130 : 260));
  const [seed, setSeed] = useState(null);
  const [chartMode, setChartMode] = useState(storedChart); // null = pick for me
  const verdict = useVerdict(symbol, status);
  const review = useDeskReview(symbol);
  // the engines behind the forecast (consensus, forecaster, early calls, evidence desk) sit folded under the analysis; the
  // choice is remembered. 27 Dec 2026: while folded they are not mounted and nothing is read for them — the Desk's combined
  // forecast already carries their weight, so a folded Desk asks the server about ten times a minute less.
  const [behind, setBehind] = useState(storedBehind);
  // 15 Dec 2026: the Desk's combined 5- and 15-minute forecast, read once: the head's chips, the decision row and "before you
  // act" all show this one reading
  const cast = useBestcast(symbol, true);
  // the forecaster and the early calls on their own: read only while their cards are unfolded, or when there is no combined
  // forecast for the head's chips to show
  const ownCasts = behind || (!cast.loading && !(cast.data && cast.data.available));
  const horizon = useHorizon(symbol, ownCasts);
  const ahead = useAhead(symbol, ownCasts);
  // 31 Dec 2026: a forecast that has had no answer for a minute speaks nowhere but on its own card, which says so
  const castNow = isOld(cast) ? null : cast.data;
  // the morning call (MorningCall.jsx): the evening before to 9:45, then how it did; and the MIS square-off time
  const morning = useMorning(symbol, true);
  // the trading core's card for this stock: the grade, the sized plan and the risk gate (server/tradecore.js)
  const core = useTradePlan(symbol, Boolean(status && status.marketHours));
  const nowMs = useExchangeNow(30000);
  // opening a stock still tells the evidence desk while its card is folded away (the card itself says so when it is open):
  // the server may then ask the AI once, by its own test — unless need-based AI already covers an opened stock
  useEffect(() => {
    if (behind || !symbol) return;
    api(`/api/admin/market/evidence/${encodeURIComponent(symbol)}/open`, { method: "POST" }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol]);
  const fcRef = useRef(null);
  const parts = useDeskParts(); // a phone shows the Desk one part at a time
  const cockpit = useCockpit(useWide(FIT));
  // every tick is checked against the call's levels the instant it arrives; a break re-reads the call at once
  const wireEvents = useTripwires(symbol, verdict.state.data, {
    alerts: verdict.alerts,
    refresh: verdict.reload,
  });
  const top = useRef(null);

  const live = status.mode === "kite";
  // the 1-minute tape is fetched only while its chart is the one on screen
  const minute = useTape(symbol, 1, live && chartMode === "m1", Boolean(status.marketHours));
  // Desk AI: ON for this stock by a press, asked when something happens, never on a loop
  const callNow = verdict.state.data && verdict.state.data.available && verdict.state.data.day ? verdict.state.data.day : null;
  const deskAi = useDeskAi(symbol, {
    day: callNow,
    log: verdict.log,
    events: wireEvents,
    active: live && Boolean(status.marketHours),
    px: quote && !quoteOld && isNum(quote.last) ? quote.last : null,
  });
  const pickChart = (m) => {
    setChartMode(m);
    try {
      window.localStorage.setItem(CHART_KEY, m);
    } catch (_) {
      /* private mode — the choice lasts for this visit */
    }
  };

  const load = useCallback(
    (quiet) => {
      let alive = true;
      // a stock that was open a moment ago is drawn at once from its last reading
      const seenBefore = quiet ? null : peek(`/api/admin/market/analysis/${enc(symbol)}?bars=${bars}`);
      if (!quiet) setState(seenBefore ? { loading: false, data: seenBefore } : { loading: true });
      api(`/api/admin/market/analysis/${enc(symbol)}?bars=${bars}`)
        .then((d) => alive && setState({ loading: false, data: d }))
        .catch((e) => alive && setState((s) => (quiet && s.data ? { ...s, refreshError: e.message } : { loading: false, error: e.message })));
      if (live) {
        api(`/api/admin/market/intraday/${enc(symbol)}`)
          .then((d) => alive && setIntraday(d))
          .catch(() => alive && setIntraday(null));
      } else setIntraday(null);
      return () => {
        alive = false;
      };
    },
    [symbol, bars, live]
  );

  useEffect(() => load(false), [load]);

  // while the market is open, refresh the reading once a minute without flicker
  // 11 Dec 2026 (the owner: "the score should be correct and similar"): the server keeps ONE daily reading per stock per clock
  // minute for every page (market/service.js scoreQuote). The Desk now reads it two seconds into each minute on NSE's clock,
  // so its score changes at the same moment as the Watchlist's, not up to a minute apart. Until that first beat the page still
  // listens for the server's "market" events and catches up when the tab is shown again. Outside market hours (when nothing
  // was re-read before) it looks again every five minutes, so a Desk left open over the close ends on the day's final reading.
  useEffect(() => {
    if (!live) return undefined;
    if (!status.marketHours) return everyVisible(() => load(true), 5 * 60000, { topics: ["market"] });
    let stop = everyVisible(() => load(true), 24 * 3600000, { topics: ["market"] });
    const id = setTimeout(() => {
      stop();
      load(true);
      stop = everyVisible(() => load(true), SCORE_EVERY_MS, { topics: ["market"] });
    }, SCORE_EVERY_MS - (exchangeNow() % SCORE_EVERY_MS) + 2000);
    return () => {
      clearTimeout(id);
      stop();
    };
  }, [live, status.marketHours, load]);

  // the verdict tab only exists on narrower screens
  useEffect(() => {
    if (wide && tab === "verdict") setTab("overview");
  }, [wide, tab]);

  const a = state.data;
  const remeasure = cockpit.measure;
  useEffect(() => {
    remeasure();
  }, [remeasure, chartMode, state.loading, wide, Boolean(a && a.stale), Boolean(verdict.state.data)]); // eslint-disable-line react-hooks/exhaustive-deps
  // a link in the first-sight panel opens its analysis tab and brings the tabs into view
  const openTab = (id) => {
    setTab(id);
    parts.show("more");
  };
  // the whole verdict: under the chart on a wide screen, else its own tab
  const showVerdict = () => (wide ? parts.show("levels") : openTab("verdict"));
  const sizeThis = (entry, stop) => {
    setSeed({ entry, stop, at: Date.now() });
    openTab("size");
  };

  if (state.loading) return <Loading label={`Loading ${symbol}…`} />;
  if (state.error) {
    return (
      <div className="an-card">
        <h2 className="sv__sym">{symbol}</h2>
        <Alert>{state.error}</Alert>
        <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => load(false)}>
          Try again
        </button>
      </div>
    );
  }
  if (!a.enoughData) {
    return (
      <div className="an-card">
        <h2 className="sv__sym">{symbol}</h2>
        <p className="adm-alert adm-alert--info">{a.message}</p>
      </div>
    );
  }

  // the live quote, when there is one, leads; otherwise the last daily bar
  const last = quote && isNum(quote.last) ? quote.last : a.price.last;
  const chg = quote && isNum(quote.change) ? quote.change : a.price.change;
  const chgPct = quote && isNum(quote.changePct) ? quote.changePct : a.price.changePct;
  const on = a.setups.filter((s) => s.triggered);

  // everything live comes from the verdict poll (every 5 s in market hours)
  const vd = verdict.state.data || null;
  const dayCall = vd && vd.available && vd.day ? vd.day : null;
  const tape = vd && vd.tape && vd.tape.bars && vd.tape.bars.length ? vd.tape : null;
  const px = quote && quote.streamed && isNum(quote.last) ? quote.last : vd && vd.available && vd.quoteLive && isNum(vd.last) ? vd.last : last;
  const pc = quote && isNum(quote.prevClose) ? quote.prevClose : a.price.prevClose;
  // the trade plan takes the place of "before you act" while the market is open; what the forecast says against the plan
  // (the stop inside the likely range, the lean the other way…) is carried into the plan's own list of checks
  const hasPlan = planShown(core.data) && !(vd && vd.aged); // no plan at a price that is no longer read
  const castHz = castNow && castNow.available ? castNow.horizons || [] : [];
  const forecastWarns = hasPlan && core.data.plan ? tradeChecks({ day: dayCall, h5: castHz.find((x) => x.key === "5") || null, h15: castHz.find((x) => x.key === "15") || null, price: px, minsToSquareOff: minsToSquareOff(morning && morning.squareOff, nowMs) }).filter((c) => c.tone === "warn" && c.id !== "mis") : [];
  const pxChg = isNum(pc) && pc > 0 ? px - pc : chg;
  const pxChgPct = isNum(pc) && pc > 0 ? ((px - pc) / pc) * 100 : chgPct;
  const wanted = chartMode || "pro";
  const mode = (wanted === "m1" && !live) || (wanted === "m5" && !tape) ? "daily" : wanted;
  const m1 = minute.data && minute.data.available ? minute.data : null;
  // today's range
  const dayHigh = quote && isNum(quote.high) ? quote.high : a.price.high;
  const dayLow = quote && isNum(quote.low) ? quote.low : a.price.low;

  // 1 Jan 2027: one place for the entry, the stop and the target: the trade plan while there is one, else the clear picture
  const planned = hasPlan && core.data.plan ? core.data.plan.side : "";
  const planAt = planned ? "the trade plan" : vd && vd.available && vd.picture && (vd.picture.buy || vd.picture.sell) && !(morning && morning.show && morning.stage === "opening") ? "the clear picture" : "";
  const panel = (
    <VerdictPanel
      planAt={planAt}
      className={wide ? "sv__rail" : ""}
      status={status}
      vs={verdict.state}
      onRefresh={verdict.reload}
      log={verdict.log}
      events={wireEvents}
      alerts={verdict.alerts}
      onToggleAlerts={verdict.toggleAlerts}
      onSize={sizeThis}
      book={live ? <OrderBook symbol={symbol} streaming={streaming} marketHours={Boolean(status.marketHours)} quote={quote} /> : null}
    />
  );
  const keyLevels = <KeyLevels symbol={symbol} a={a} v={vd} quote={quote} price={px} prevClose={pc} high={dayHigh} low={dayLow} onAll={() => openTab("levels")} />;
  // 27 Dec 2026: News & events — the exchange's filings and today's headlines at once, the AI's read on need or on a press
  const news = <NewsEvents symbol={symbol} marketOpen={Boolean(status && status.marketHours)} />;
  const tabs = wide ? TABS : [{ id: "verdict", label: "Verdict" }, ...TABS];

  return (
    <>
    <div className="sv sv--desk sv--cockpit sv--now" ref={cockpit.frame}>
      {/* the head: the stock, its live price, the call, the forecasts and the order buttons — it stays on screen */}
      <div className="sv__head" ref={cockpit.head}>
      <Ticker
        forecast={
          <ForecastChips
            state={isOld(horizon) ? null : horizon}
            ahead={isOld(ahead) ? null : ahead}
            cast={castNow}
            onOpen={() => {
              // the chips are the combined forecast: they lead to it; without one, to the forecaster's own card (unfolded)
              const frame = cockpit.element();
              const now = cast.data && cast.data.available && frame ? frame.querySelector(".nm") : null;
              if (!now) setBehind(true);
              if (parts.phone || !now) return parts.show(now ? "plan" : "more");
              if (now.scrollIntoView) now.scrollIntoView({ block: "center", behavior: glide() });
              return undefined;
            }}
          />
        }
        symbol={symbol}
        px={px}
        chg={pxChg}
        chgPct={pxChgPct}
        call={dayCall}
        daily={a && a.enoughData && a.score ? a.score : null}
        mis={morning && morning.squareOff}
        plan={hasPlan && !core.error && core.data.plan ? { ...core.data.plan, watch: core.data.action === "watch" || core.data.grade === "none", onOpen: () => parts.show("plan") } : null}
        odds={
          <OddsChip
            symbol={symbol}
            onOpen={() => openTab("behaviour")}
          />
        }
        sub={
          quote && quote.time
            ? quoteOld
              ? `not live · read at ${clock(quoteOld)}`
              : `live · last trade ${String(quote.time).slice(11, 19) || quote.time}`
            : `close of ${day(a.asOf, { day: "numeric", month: "short" })}`
        }
        meta={
          <>
            {a.source === "demo" ? "Demo data" : "NSE"} · daily bars to {day(a.asOf)}
            {a.barInProgress ? " · today’s bar still forming" : ""}
            {!inWatchlist && onAdd && (
              <button type="button" className="sv__add" onClick={onAdd}>
                + Add to watchlist
              </button>
            )}
          </>
        }
      />
        {/* 29 Dec 2026: with a position in this stock, how it stands comes before whether to buy more */}
        <HeldHere symbol={symbol} px={px} old={quoteOld} picture={vd && vd.available ? vd.picture : null} />
      </div>

      {(a.stale || state.refreshError) && (
        <div className="sv__notes">
          {a.stale && (
            <p className="adm-alert adm-alert--error" role="status">
              <b>Not live.</b> {a.staleReason}
            </p>
          )}
          {state.refreshError && (
            <p className="adm-alert adm-alert--info">
              Could not refresh just now ({state.refreshError}); showing the reading from {when(a.fetchedAt)}.
            </p>
          )}
        </div>
      )}

      {/* 15 Dec 2026, the owner: "Redesign Desk screen for best intraday uses purposes". The decision row comes first, right
          under the price: the live call with its plan, the next 5 and 15 minutes (from the price now), and the call read
          against the forecast — "before you act". The chart follows it; the day's figures follow the chart. */}
      {/* 27 Dec 2026: the Desk in five steps, open above the plan on a first visit only; after "Got it" it lives at the foot */}
      <DeskPartsBar />
      <DeskPart id="plan">
      <DeskGuide place="top" />
      <NextMoves
        symbol={symbol}
        onAll={onNow}
        state={cast}
        lead={
          <>
            {/* 1 Jan 2027: the AI on this stock, ON or OFF by the trader; what it says stands above the plan because it is asked for */}
            {live && <DeskAi symbol={symbol} co={deskAi} px={px} />}
            <DeskGlance a={a} v={vd} intraday={intraday} quote={quote} price={px} prevClose={pc} high={dayHigh} low={dayLow} setupsOn={on} onTab={openTab} onVerdict={showVerdict} morning={morning} planned={planned} parts="call" />
            {/* 27 Dec 2026: the trade plan — one grade, the sized plan, the risk gate and one button — right under the call */}
            {hasPlan && <TradePlan symbol={symbol} state={core} extra={forecastWarns} />}
          </>
        }
        aside={hasPlan ? null : <BeforeYouAct day={dayCall} cast={castNow} price={px} squareOff={morning && morning.squareOff} />}
      />
      {/* 1 Jan 2027: the news stands with the plan: under it on a phone, under the plan and the chart on a wider screen */}
      {parts.phone && news}
      </DeskPart>

      {/* 29 Dec 2026: the chart stands beside the clear picture on a wide screen and right under it on a narrow one */}
      <DeskPart id="chart">
      <div className="sv__low">
        <section className="an-card sv__chart" aria-label="Chart">
          <div className="sv__chartbar">
            <div className="sv__ranges" role="group" aria-label="Chart type">
              <button
                type="button"
                aria-pressed={mode === "pro"}
                onClick={() => pickChart("pro")}
                data-tip="The full chart: every interval from 1 minute to 1 month, live, with indicators, drawing tools, compare, patterns, pivots and a technical summary."
              >
                Chart
              </button>
              <button type="button" aria-pressed={mode === "m1"} disabled={!live} onClick={() => pickChart("m1")}>
                Intraday · 1 min
              </button>
              <button type="button" aria-pressed={mode === "m5"} disabled={!tape} onClick={() => pickChart("m5")}>
                Intraday · 5 min
              </button>
              <button type="button" aria-pressed={mode === "daily"} onClick={() => pickChart("daily")}>
                Daily
              </button>
            </div>
            {mode === "daily" && (
              <div className="sv__ranges" role="group" aria-label="Chart period">
                {RANGES.map((r) => (
                  <button key={r.bars} type="button" aria-pressed={bars === r.bars} onClick={() => setBars(r.bars)}>
                    {r.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          {mode === "pro" ? (
            <ProChart symbol={symbol} live={live} height={cockpit.chartHeight} picture={vd && vd.available ? vd.picture : null} />
          ) : mode === "m1" ? (
            m1 ? (
              <>
                <IntradayChart tape={m1.tape} call={dayCall} last={px} fast={m1.fast} />
                <FastRead fast={m1.fast} asOf={m1.tape.today ? null : m1.tape.date} />
              </>
            ) : minute.loading ? (
              <Loading label="Loading the 1-minute bars…" />
            ) : (
              <p className="adm-alert adm-alert--info">
                {(minute.data && minute.data.reason) || minute.error || "The 1-minute bars are not available right now."}
              </p>
            )
          ) : mode === "m5" && tape ? (
            <>
              <IntradayChart tape={tape} call={dayCall} last={px} />
              {dayCall && dayCall.fast && <FastRead fast={dayCall.fast} />}
            </>
          ) : (
            <PriceChart chart={a.chart} levels={a.levels} />
          )}
          {mode === "m1" && minute.error && m1 && (
            <p className="adm-small">
              Could not refresh the 1-minute bars just now ({minute.error}
              ).
            </p>
          )}
          {a.barInProgress && mode === "daily" && (
            <p className="adm-small">Today’s daily bar is unfinished: setups are judged on the close and can appear or disappear until 3:30 PM.</p>
          )}
        </section>
        {/* 30 Dec 2026: on a wide screen the levels stand under the chart, beside the plan: that room was empty */}
        {wide && keyLevels}
      </div>
      </DeskPart>

      {!parts.phone && news}

      <DeskPartsBar low />
      <DeskPart id="levels">
      {/* 27 Dec 2026: the readings (RSI, VWAP, ATR, order book, circuit limits) and every level above and below the price,
          nearest first, in one view after the chart. The figures after the chart no longer repeat the levels. */}
      {!wide && keyLevels}

      {wide && panel}

      {/* the day's figures (the first-sight panel of 27 Nov 2026, without its call strip: that leads the decision row now) */}
      <DeskGlance a={a} v={vd} intraday={intraday} quote={quote} price={px} prevClose={pc} high={dayHigh} low={dayLow} setupsOn={on} onTab={openTab} onVerdict={showVerdict} morning={morning} parts="figures" levels={false} />
      </DeskPart>

      <DeskPart id="ai">
      {/* the AI strip (AI Live, AI Research, the next session, the plan, the predicted open…) */}
      <div className="sv__top">
        <AiBrain symbol={symbol} live={live} marketHours={Boolean(status.marketHours)} foldable={parts.phone} />
      </div>
      </DeskPart>

      <DeskPart id="more">
      <div className="sv__body" ref={top}>
        <div className="sv__tabs" role="tablist" aria-label="Analysis sections">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`panel-${t.id}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
              {t.id === "setups" && on.length > 0 && <i>{on.length}</i>}
            </button>
          ))}
        </div>

        <div role="tabpanel" key={tab} id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
          {tab === "verdict" && !wide && panel}
          {tab === "overview" && <ScoreCard score={a.score} cautions={a.cautions} />}
          {/* 28 Nov 2026: the stock in charts, the AI analyst (NVIDIA free by itself, a paid model on a press) and your record on it */}
          {tab === "glance" && <DeskReview symbol={symbol} a={a} price={px} review={review} />}
          {tab === "setups" && <Setups setups={a.setups} bearish={a.bearish} patterns={a.patterns} fullHistory={a.fullHistory} onSize={sizeThis} />}
          {tab === "levels" && <Levels levels={a.levels} last={px} intraday={intraday} />}
          {tab === "indicators" && <Indicators ind={a.indicators} liquidity={a.liquidity} volatilityPct={a.volatilityPct} />}
          {tab === "size" && (
            <PositionSizer
              seed={
                seed || {
                  entry: px,
                  stop: a.levels.atr ? Math.round((px - 1.5 * a.levels.atr.value) * 100) / 100 : null,
                  at: symbol,
                }
              }
            />
          )}
          {tab === "ai" && <AiPanel symbol={symbol} onSize={sizeThis} />}
          {tab === "backtest" && <BacktestPanel symbol={symbol} />}
          {/* returns and years, then the last 30 sessions and every daily bar held for this stock */}
          {tab === "history" && (
            <>
              <History a={a} symbol={symbol} />
              <SessionHistory symbol={symbol} live={live} marketHours={Boolean(status.marketHours)} />
            </>
          )}
          {tab === "behaviour" && <Behaviour symbol={symbol} />}
        </div>
      </div>

      <div ref={fcRef} className="sv__fcwrap dkf">
        {/* 15 Dec 2026: the four engines each state their own 5- and 15-minute numbers; the decision row above already combines
            them into one. So they sit folded here, for when you want to see what the one forecast is made of. */}
        <div className="dkf__bar">
          <h3>Behind the forecast</h3>
          <p>The consensus, the 15-minute forecaster, the early calls and the evidence desk, each on its own. The forecast at the top of the Desk already combines them.</p>
          <button
            type="button"
            className="dkf__btn"
            aria-expanded={behind}
            aria-controls="dk-behind"
            onClick={() => {
              const next = !behind;
              setBehind(next);
              try {
                window.localStorage.setItem(BEHIND_KEY, next ? "open" : "shut");
              } catch (_) {
                /* private mode — the choice lasts for this visit */
              }
            }}
          >
            {behind ? "Hide the four engines" : "Show the four engines"}
          </button>
        </div>
        <div id="dk-behind" className="dkf__body" hidden={!behind}>
          {/* the consensus: ONE level forecast for 5 and 15 minutes from the three forecasters and the order book, with who leads */}
          {behind && (
            <>
              <ConsensusCard symbol={symbol} />
              <HorizonCard symbol={symbol} state={horizon} />
              <AheadCard symbol={symbol} state={ahead} />
              {/* everything weighed: the techniques, the order book, open interest, the market and the world; opening the stock tells the
                  server, which may ask the AI once about it when its own test says the AI is needed */}
              <EvidenceCard symbol={symbol} announce />
            </>
          )}
        </div>
      </div>
      </DeskPart>

      {/* 1 Jan 2027: days to years have a part of their own; the Desk itself is for today */}
      <DeskPart id="long">
        <SlowHorizons vs={verdict.state} onSize={sizeThis} />
      </DeskPart>
    </div>
      <DeskPart id="more">
        <DeskGuide place="foot" />
      </DeskPart>
    </>
  );
}
