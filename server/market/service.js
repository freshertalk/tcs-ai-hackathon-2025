"use strict";
// Market data for the Analyzer: where prices come from, how they are cached, and
// what happens when the source is unavailable.
//
// Sources
//   kite   Zerodha Kite Connect, using the owner's own API key (live + historical)
//   demo   synthetic series, clearly labelled, for exploring the tool
//   none   nothing connected yet
//
// Failing safe
//   • every daily series is cached on disk. If Kite is down, the token has expired
//     or the network drops, the last good copy is served and marked `stale` — the
//     page says how old it is instead of showing an error or, worse, a wrong number.
//   • an incremental refresh that disagrees with the cached history (a split or
//     bonus re-adjusts all past prices) triggers a full re-download.
//   • requests are throttled to the API's published limits.

const fs = require("fs");
const { EventEmitter } = require("events");
const path = require("path");

const { KiteClient, KiteError, loginUrl, exchangeToken } = require("./kite");
const { shared, currentPriority, governors, withPriority } = require("../kite-governor");
const { peek } = require("../docs");
const { analyze, summarize, withToday } = require("./analyze");
const { runBacktest } = require("./backtest");
const { STRATEGIES, byId, buildContext } = require("./strategies");
const I = require("./indicators");
const demo = require("./demo");
const { withOptions } = require("./picture");
const { buildVerdict } = require("./verdict");
const { buildTape, fastRead, barStart, openingRange } = require("./intraday");
const { FlowEngine } = require("./flow");
const { lastBarIn, replayDayAsync, combine, defaultCostPct, mirrorR } = require("./replay");
const { standOf, RULE: STAND_RULE } = require("./standing");
const { KiteTicker } = require("./ticker");
const { Universe } = require("./universe");
const { IndexList } = require("./indexlist");
const { buildPulse } = require("./pulse");
const { sameBar } = require("./session");
const { buildOutlook } = require("./outlook");
const { buildIntradayPlan, nextWeekday } = require("./intraplan");
const { buildOptionChain } = require("./options");
const { buildMarketForecast } = require("./premarket");

// option underlyings: the index's name on NSE ↔ its name on the NFO contracts
/** @type {Record<string, string>} */ const OPTION_NAME = { "NIFTY 50": "NIFTY", "NIFTY BANK": "BANKNIFTY", "NIFTY FIN SERVICE": "FINNIFTY", "NIFTY MID SELECT": "MIDCPNIFTY", "NIFTY NEXT 50": "NIFTYNXT50" };
const SPOT_OF = Object.fromEntries(Object.entries(OPTION_NAME).map(([k, v]) => [v, k]));
const ANCHOR_DOC = "market/gift-anchor.json";
const GIFT_KEY = "NSEIX:GIFT NIFTY";
const NIFTY_KEY = "NSE:NIFTY 50";
const OI_DOC = "market/oi-snapshots.json";
const { isTradingDay, prevTradingDay, isOpenAt } = require("./nse-holidays");
/** The trading session today's quotes describe: before 9:15 (and on a day the exchange is shut) it is the last one's. */
function sessionDay(/** @type {number} */ ms) {
  const d = new Date(ms + 5.5 * 3600 * 1000);
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  const day = d.toISOString().slice(0, 10);
  return isTradingDay(day) && mins >= 555 ? day : prevTradingDay(day);
}
const { buildContext: buildMarketContext, contextKeys, front: contextFront } = require("./context");
const { buildProfile } = require("./profile");
const E = require("./edge");

const EDGE_DOC = "market/edge.json";
const SIGNAL_DOC = "market/signals.json";
const SIGNAL_KEEP = 4000;
const ALERT_DOC = "market/alerts.json";
const ALERT_MAX = 60; // waiting at once
const ALERT_KEEP = 40; // fired ones kept for the record
/** @type {Record<string, string>} */ const ALERT_ON = { dayhigh: "high of the day", daylow: "low of the day", vwap: "VWAP of the day" };
const HOW = ["", "target", "stop", "time"];

// The chart's intervals, as Kite names them. Kite answers at most `chunk` days of each per
// request; `days` is how far back the chart reaches by default, `max` the most it may ask for.
/** @type {Record<string, { chunk?: number, days: number, max?: number }>} */ const CANDLE_INTERVALS = {
  minute: { chunk: 60, days: 5, max: 60 },
  "3minute": { chunk: 100, days: 15, max: 100 },
  "5minute": { chunk: 100, days: 30, max: 200 },
  "10minute": { chunk: 100, days: 45, max: 200 },
  "15minute": { chunk: 200, days: 60, max: 400 },
  "30minute": { chunk: 200, days: 120, max: 400 },
  "60minute": { chunk: 400, days: 250, max: 800 },
  day: { days: 3650 },
};

const DAY = 86400000;
const IST = 5.5 * 3600 * 1000;
const HISTORY_DAYS = 3650; // ~10 years of daily bars
const CHUNK_DAYS = 1800; // per historical request
const DAILY_WAIT_MS = 2500; // how long a page waits on a daily top-up before it is shown the saved copy
const SYMBOL_RE = /^[A-Z0-9][A-Z0-9&._ -]{0,24}$/;
const MAX_LISTS = 30; // named watchlists (10 until 29 Nov 2026: the Watchlist page shows them as tabs)
const MAX_WATCHLIST = 40;
const INDEX_SYMBOL = "NIFTY 50";
const SCORE_SLOT_MS = 60000; // the daily score is one reading a minute, the same on every page (scoreQuote)
// SENSEX is BSE's index (29 Nov 2026, shown beside the NIFTY): not in the NSE instrument list, so it is named here
const SENSEX = { s: "SENSEX", n: "SENSEX", t: 265, k: "INDEX" }; // the token in INDEX_TOKENS below
const quoteKey = (/** @type {string} */ s) => (s === "SENSEX" ? "BSE:SENSEX" : `NSE:${s}`);
// Kite instrument tokens of the indices on the Indices page (NIFTY 50 is also looked up in the NSE list)
/** @type {Record<string, number>} */ const INDEX_TOKENS = { NIFTY: 256265, SENSEX: 265 };

const istIso = (/** @type {number} */ ms) => new Date(ms + IST).toISOString();
const istDate = (/** @type {number} */ ms) => istIso(ms).slice(0, 10);
const { num: isNum } = require("../figures");

/** A streamed tick in the same shape as a REST quote, so either can be used anywhere. */
function tickQuote(/** @type {Tick} */ t) {
  /** @type {TickQuoteOut} */ const q = { last: t.last, streamed: !t.polled };
  if (t.at) q.asOf = new Date(t.at).toISOString(); // when this price came in, not when it is shown (30 Dec 2026)
  if (isNum(t.prevClose) && t.prevClose > 0) {
    q.prevClose = t.prevClose;
    q.change = t.last - t.prevClose;
    q.changePct = (/** @type {number} */ (q.change) / t.prevClose) * 100;
  }
  for (const k of ["open", "high", "low", "avgPrice", "bid", "ask"]) if (isNum(/** @type {Record<string, any>} */ (t)[k]) && /** @type {Record<string, any>} */ (t)[k] > 0) /** @type {Record<string, any>} */ (q)[k] = /** @type {Record<string, any>} */ (t)[k];
  for (const k of ["volume", "buyQty", "sellQty", "bidQty", "askQty", "lastQty"]) if (isNum(/** @type {Record<string, any>} */ (t)[k]) && !t.index) /** @type {Record<string, any>} */ (q)[k] = /** @type {Record<string, any>} */ (t)[k];
  // a contract's open interest and its day's high and low (zero for a share: left out, so a polled value is not wiped)
  for (const k of ["oi", "oiHigh", "oiLow"]) if (isNum(/** @type {Record<string, any>} */ (t)[k]) && /** @type {Record<string, any>} */ (t)[k] > 0) /** @type {Record<string, any>} */ (q)[k] = /** @type {Record<string, any>} */ (t)[k];
  const when = t.lastTradeTime || t.exchangeTime;
  if (when) q.time = istIso(when).slice(0, 19).replace("T", " "); // the same format the REST quote uses
  return q;
}

/**
 * A streamed tick over the last polled quote. While a stock streams it is polled every 30 seconds only, so the polled ORDER BOOK is
 * up to 30 seconds old: beside a live price it priced an exit at an offer that was long gone (a sell limit at ₹799.55 with the bid
 * at ₹795.95, found 30 Dec 2026). The book is the stream's own; the polled one only while it is a few seconds old, or none.
 */
function overlay(/** @type {{ at: number, q: Quote }} */ hit, /** @type {TickQuoteOut} */ tick, /** @type {Tick} */ own, /** @type {number} */ now) {
  const { bid, ask, bidQty, askQty, depth, ...q } = hit.q;
  void bid, ask, bidQty, askQty;
  // the poll found the same price later than the stream last spoke of it: it is as fresh as the poll
  const asOf = hit.q.last === tick.last && own && hit.at > /** @type {number} */ (own.at) ? new Date(hit.at).toISOString() : tick.asOf;
  return { ...q, ...tick, asOf, depth: (own && own.depth) || (now - hit.at <= 5000 ? depth : null) || null };
}

/** 09:00–16:00 IST on a trading day by NSE's list (28 Dec 2026, finding N8: a holiday counted as an open market). */
function isMarketHours(/** @type {number} */ ms) {
  const d = new Date(ms + IST);
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  return isOpenAt(ms) || (mins >= 9 * 60 && mins <= 16 * 60 && isTradingDay(d.toISOString().slice(0, 10)));
}

/**
 * Which part of the trading day it is. A measured-odds reading is good for one of these:
 * it changes when the session opens (the gap is known) and when it closes (a new bar).
 */
function sessionPhase(/** @type {number} */ ms) {
  const d = new Date(ms + IST);
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  const date = istDate(ms);
  if (!isTradingDay(date)) return `${date}|closed`;
  if (mins < 9 * 60 + 16) return `${date}|pre`;
  return mins <= 16 * 60 ? `${date}|open` : `${date}|post`;
}

/** A behaviour profile made before today's session was over, read after it: today's candle is missing from it. */
function profileOld(/** @type {Rec} */ rec, /** @type {number} */ now) {
  const part = (/** @type {number} */ ms) => sessionPhase(ms).split("|")[1];
  return part(now) === "post" && part(Date.parse(rec.builtAt)) !== "post";
}

/** A Kite access token dies at 06:00 IST on the day after login. */
function tokenExpiry(/** @type {number} */ loginMs) {
  const d = new Date(loginMs + IST);
  let six = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 6, 0, 0) - IST;
  if (six <= loginMs) six += DAY;
  return six;
}

class MarketError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "market_error", /** @type {number} */ status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** The answer of `job`, or null when it has not come within `ms`; the job itself carries on. */
function soon(/** @type {Promise<any>} */ job, /** @type {number} */ ms) {
  /** @type {NodeJS.Timeout | undefined} */ let timer;
  const late = new Promise((r) => {
    timer = setTimeout(() => r(null), ms);
    if (timer.unref) timer.unref();
  });
  return Promise.race([job, late]).finally(() => clearTimeout(timer));
}

/** The ladder's names as the level learner files them (trading/levellearn.js NAME); a level it does not study has no record. */
/** @type {Record<string, string>} */ const LEVEL_SOURCE = {
  R2: "pivot", R1: "pivot", Pivot: "pivot", S1: "pivot", S2: "pivot",
  "Previous day high": "prev-high", "Previous day low": "prev-low", "Previous close": "prev-close",
  "Day high": "day-high", "Day low": "day-low", VWAP: "vwap", "Opening range high": "opening-range", "Opening range low": "opening-range",
};

class MarketService {
  /**
   * @param store    the app's Store (settings + watchlist live there)
   * @param secrets - { encrypt(text), decrypt(blob) } — API secret and token are stored encrypted
   */
  constructor(/** @type {ConstructorArgs} */ { dir, store, secrets, fetchImpl = globalThis.fetch, now = () => Date.now(), log = console, gaps, wsImpl, tickerOptions, screenerIndex = "nse", indexFetch = null, allowDemo }) {
    this.dir = path.join(dir, "market");
    // made-up prices never on the live site (phase 8, F17): demo mode works in development and tests; on the production server
    // (NODE_ENV=production, deploy/ecosystem.config.cjs) only with ALLOW_DEMO=1 in server/.env
    this.allowDemo = typeof allowDemo === "boolean" ? allowDemo : process.env.NODE_ENV !== "production" || process.env.ALLOW_DEMO === "1";
    this.store = store;
    this.secrets = secrets;
    // changes the open pages are told about at once (app.js passes them on): "kite" when the Zerodha
    // session starts or ends, "alerts" when a price alert is set, fired or removed
    this.events = new EventEmitter();
    this.events.setMaxListeners(500);
    this.fetch = fetchImpl;
    this.now = now;
    this.log = log;
    this.gaps = gaps;
    /** @type {KiteClient2 | null} */ this._client = null;
    this._syncTicker();
    this._clientKey = "";
    /** @type {{ fetchedOn: string, list: ListRow[] } | null} */ this._instruments = null;
    /** @type {Map<string, { at: number, q: Quote | null }>} */ this._quoteAt = new Map(); // symbol → { at, q }: one poll never thrashes another
    /** @type {Map<string, ReadRecentBarsOut>} */ this._barsAt = new Map(); // symbol → { at, day, today, prior }: recent 5-minute bars
    /** @type {Map<string, { key: string, a: AnalyzeResult }>} */ this._analysisAt = new Map(); // symbol → { key, a }: the daily analysis, reused until the bars change
    // Live ticks over Zerodha's WebSocket. wsImpl === null switches streaming off (tests, simulators
    // without a socket); undefined uses the real one.
    this.ticker = wsImpl === null ? null : new KiteTicker({ WebSocketImpl: wsImpl, now, ...(tickerOptions || {}) });
    // order flow for the stock a page has in focus: fed once per tick, whoever is watching
    this.flow = new FlowEngine();
    /** @type {Map<number, number>} */ this._focus = new Map(); // token → how many pages have it in focus
    /** @type {Map<string, ReadMinuteBarsOut>} */ this._minAt = new Map(); // symbol → { at, day, bars, today }: 1-minute bars
    /** @type {Map<string, { at: number, day: string, out: ReplayDayResult }>} */ this._replayAt = new Map(); // symbol|cost → { at, out }: the day replayed
    /** @type {Map<string, { day: string, open: boolean, out: object }>} */ this._deskTests = new Map(); // symbol → the live call tested on its own sessions, kept for the day
    if (this.ticker) {
      this.ticker.on("tick", (t) => {
        if (this._focus.has(t.token)) this.flow.update(t.token, t, t.at);
      });
      this.ticker.on("silent", (tokens) => this._reread(tokens).catch(() => {}));
    }
    this._ctx = null; // { at, data }: the market context, shared for a few seconds
    // the screener's NSE index lists (indexlist.js): the board shows any of them, the RSI search the Nifty 500
    // "all" (tests with a made-up exchange): every NSE stock and no index lists
    this.indexList = screenerIndex === "all" ? null : new IndexList({ dir: this.dir, fetchImpl: indexFetch, now: this.now, log, docs: () => this.store.docs || null });
    this.universe = new Universe({ dir: this.dir, market: this });
    /** @type {((symbol: string, sources: string[]) => { pct: number | null, n: number, scope: string } | null) | null} */ this.levelHold = null; // app.js: the level learner's record
    /** @type {(() => { oi?: Record<string, { kind: string }> | null, delivery?: Record<string, { vsAvg: number }> | null }) | null} */ this.scanExtras = null; // app.js: the futures' build-ups and NSE's delivery, for the custom scanner
    /** @type {((symbol: string) => any) | null} */ this.openHint = null; // (symbol) => the learned opening forecast for the next session, when app.js wires one
    /** @type {(() => any) | null} */ this.worldProvider = null; // () => the latest AI world brief in short form, when the AI service is present
    /** @type {string} the day the exchange looks shut (server/ops-watch.js) */ this.looksClosed = "";
    /** @type {any} the live scanner, when app.js wires one */ this.scanner = null;
    /** @type {Map<string, SharedOut> | null} */ this._dailyBusy = null;
    /** @type {Map<string, SharedOut> | null} */ this._edgeBusy = null;
    /** @type {string[] | null} */ this._edgeQueue = null;
    /** @type {string} */ this._learnedOn = "";
    /** @type {Map<string, { slot: number, quote: Quote }> | null} */ this._scoreQ = null;
    /** @type {{ fetchedOn: string, list: Shape4[] } | null} */ this._nfo = null;
    /** @type {((symbol: string, day: any) => any) | null} */ this.openingPulse = null;
    /** @type {{ key: string, at: number, out: any } | null} */ this._fcAt = null;
    /** @type {any} the social readings, when app.js wires them */ this.social = null;
    /** @type {InstanceType<typeof import("./global").GlobalFeed> | null} */ this.global = null;
    /** @type {(() => any) | null} */ this.leanRecord = null;
    /** @type {(() => any) | null} the live call's own record */ this.callTrust = null;
    /** @type {(() => any) | null} */ this.raceTable = null;
    /** @type {(() => number) | null} */ this.touchScale = null;
    /** @type {(() => number) | null} */ this.sureScale = null; // market/sure.js, last night's check
    /** @type {Map<string, any> | null} */ this._barFlight = null;
    /** @type {Map<string, { at: number, out: CandlesResult }> | null} */ this._candleAt = null;
    /** @type {Map<string, { at: number, job: SharedOut }> | null} */ this._candleBusy = null;
    /** @type {unknown} */ this._tokensFor = null;
    /** @type {Map<string, any> | null} */ this._dailyRefresh = null;
    /** @type {Map<string, any> | null} */ this._quoteFlight = null;
    /** @type {Map<string, { at: number, message: string }> | null} */ this._edgeErrors = null;
    /** @type {string} */ this._edgePhase = "";
    fs.mkdirSync(path.join(this.dir, "candles"), { recursive: true });
    if (!this.store.data.market) this.store.update((d) => (d.market = { watchlist: [], demo: false }));
  }

  /* ------------------------------------------------------------ connection */

  _settings() {
    return /** @type {KiteSettings} */ (this.store.data.settings);
  }

  _secret(/** @type {string} */ field) {
    const blob = this._settings()[field];
    if (!blob) return "";
    try {
      return this.secrets.decrypt(blob);
    } catch (_) {
      return "";
    }
  }

  kiteState() {
    const s = this._settings();
    const configured = Boolean(s.kiteApiKey && this._secret("kiteApiSecretEnc"));
    const loginAt = s.kiteLoginAt ? Date.parse(s.kiteLoginAt) : 0;
    const expiresAt = loginAt ? tokenExpiry(loginAt) : 0;
    const connected = configured && Boolean(this._secret("kiteAccessTokenEnc")) && this.now() < expiresAt;
    return {
      configured,
      connected,
      apiKeyHint: s.kiteApiKey ? `${s.kiteApiKey.slice(0, 3)}…${s.kiteApiKey.slice(-2)}` : "",
      user: connected ? s.kiteUserName || s.kiteUserId || "" : "",
      loginAt: connected ? s.kiteLoginAt : null,
      expiresAt: connected ? new Date(expiresAt).toISOString() : null,
      lastError: s.kiteLastError || "",
      // 29 Dec 2026: logged in, but the last several requests in a row got no answer (the top bar's light stayed green through an outage)
      answering: !(connected && this._silent(/** @type {string} */ (s.kiteApiKey))),
    };
  }

  /** True while Zerodha has stopped answering this key's requests (kite-governor.js). Never makes a governor: none, no claim. */
  _silent(/** @type {string} */ apiKey) {
    try {
      const g = governors().find((x) => x.key === String(apiKey || ""));
      return Boolean(g && g.silent());
    } catch (_) {
      return false;
    }
  }

  mode() {
    if (this.kiteState().connected) return "kite";
    return /** @type {MarketPrefs} */ (this.store.data.market).demo && this.allowDemo ? "demo" : "none";
  }

  status() {
    return {
      mode: this.mode(),
      demo: Boolean(/** @type {MarketPrefs} */ (this.store.data.market).demo && this.allowDemo),
      demoAllowed: this.allowDemo,
      kite: this.kiteState(),
      marketHours: isMarketHours(this.now()),
      looksClosed: this.looksClosed === istDate(this.now()), // a presumed trading day on which nothing trades (server/ops-watch.js)
      today: istDate(this.now()),
      indexName: this.mode() === "demo" ? "Demo index" : INDEX_SYMBOL,
    };
  }

  setKiteCredentials(/** @type {string} */ apiKey, /** @type {string} */ apiSecret) {
    const key = String(apiKey || "").trim();
    const secret = String(apiSecret || "").trim();
    if (!/^[a-z0-9]{6,40}$/i.test(key)) throw new MarketError("The API key should be letters and digits only (copy it from the Kite developer console).", "invalid");
    const hadSecret = Boolean(this._secret("kiteApiSecretEnc"));
    if (secret ? !/^[a-z0-9]{6,80}$/i.test(secret) : !hadSecret) throw new MarketError("The API secret should be letters and digits only.", "invalid");
    this.store.update((d) => {
      const changed = /** @type {KiteSettings} */ (d.settings).kiteApiKey !== key || Boolean(secret);
      /** @type {KiteSettings} */ (d.settings).kiteApiKey = key;
      if (secret) /** @type {KiteSettings} */ (d.settings).kiteApiSecretEnc = this.secrets.encrypt(secret);
      if (changed) {
        // a token belongs to the key that created it
        /** @type {KiteSettings} */ (d.settings).kiteAccessTokenEnc = "";
        /** @type {KiteSettings} */ (d.settings).kiteLoginAt = "";
      }
      /** @type {KiteSettings} */ (d.settings).kiteLastError = "";
    });
    this._client = null;
    this._syncTicker();
  }

  loginUrl(/** @type {string} */ state) {
    const s = this._settings();
    if (!s.kiteApiKey || !this._secret("kiteApiSecretEnc")) throw new MarketError("Add the Kite API key and secret first.", "not_configured");
    return loginUrl(s.kiteApiKey, state);
  }

  async completeLogin(/** @type {string} */ requestToken, /** @type {{ allowOtherUser?: boolean }} */ { allowOtherUser = true } = {}) {
    if (!/^[A-Za-z0-9]{6,64}$/.test(String(requestToken || ""))) throw new MarketError("Kite did not send a valid request token.", "invalid");
    const s = this._settings();
    const r = await exchangeToken({
      apiKey: /** @type {string} */ (s.kiteApiKey),
      apiSecret: this._secret("kiteApiSecretEnc"),
      requestToken,
      fetchImpl: this.fetch,
    });
    const known = s.kiteUserId || "";
    if (!allowOtherUser && known && r.userId && r.userId !== known) {
      this.log.warn(`[market] a Kite login for ${r.userId} was refused: the site's account is ${known}`);
      throw new MarketError(`That login was for Zerodha account ${r.userId}, not the site's account ${known}. Only the owner can switch the site to another Zerodha account.`, "other_account", 403);
    }
    this.store.update((d) => {
      /** @type {KiteSettings} */ (d.settings).kiteAccessTokenEnc = this.secrets.encrypt(r.accessToken);
      /** @type {KiteSettings} */ (d.settings).kiteLoginAt = new Date(this.now()).toISOString();
      /** @type {KiteSettings} */ (d.settings).kiteUserId = r.userId;
      /** @type {KiteSettings} */ (d.settings).kiteUserName = r.userName;
      /** @type {KiteSettings} */ (d.settings).kiteLastError = "";
    });
    this._client = null;
    this._syncTicker();
    this.log.log(`[market] Kite connected for ${r.userId || "user"}`);
    this._tell("kite");
    return this.kiteState();
  }

  disconnect() {
    this.store.update((d) => {
      /** @type {KiteSettings} */ (d.settings).kiteAccessTokenEnc = "";
      /** @type {KiteSettings} */ (d.settings).kiteLoginAt = "";
    });
    this._client = null;
    this._syncTicker();
    this._tell("kite");
  }

  setDemo(/** @type {boolean} */ on) {
    if (on && !this.allowDemo) throw new MarketError("Demo mode is off on the live site: made-up prices must never be mistaken for real ones.", "demo_off", 403);
    this.store.update((d) => {
      /** @type {MarketPrefs} */ (d.market).demo = Boolean(on);
    });
    this._tell("kite");
  }

  /** Tell whoever listens (the open pages, through app.js) that something changed. Never throws. */
  _tell(/** @type {string} */ kind, /** @type {Detail} */ detail = {}) {
    try {
      this.events.emit(kind, { kind, at: new Date(this.now()).toISOString(), ...detail });
    } catch (_) {
      /* a listener's failure is not the market's */
    }
  }

  _kite() {
    if (!this.kiteState().connected) throw new MarketError("Zerodha is not connected. Log in to Kite to load live data.", "not_connected", 409);
    const s = this._settings();
    const token = this._secret("kiteAccessTokenEnc");
    const key = `${s.kiteApiKey}:${token}`;
    if (!this._client || this._clientKey !== key) {
      this._client = new KiteClient({ apiKey: /** @type {string} */ (s.kiteApiKey), accessToken: token, fetchImpl: this.fetch, gaps: this.gaps });
      this._clientKey = key;
    }
    return this._client;
  }

  /**
   * The day's Kite login (key + access token), or null when Zerodha is not connected.
   * Used by the trading module in server/trading, which keeps its own client: this folder
   * itself never sends anything but market-data reads.
   */
  /** @returns {{ apiKey: string, accessToken: string } | null} */
  kiteAuth() {
    if (!this.kiteState().connected) return null;
    return { apiKey: /** @type {string} */ (this._settings().kiteApiKey), accessToken: this._secret("kiteAccessTokenEnc") };
  }

  /** Zerodha refused the day's token: forget it everywhere so the page asks for a fresh login. */
  forgetSession() {
    this.store.update((d) => {
      /** @type {KiteSettings} */ (d.settings).kiteAccessTokenEnc = "";
      /** @type {KiteSettings} */ (d.settings).kiteLoginAt = "";
      /** @type {KiteSettings} */ (d.settings).kiteLastError = "The Kite session expired or was closed. Log in again.";
    });
    this._client = null;
    this._syncTicker();
    this._tell("kite");
  }

  /** Run a Kite call; if the day's token has died, forget it so the page asks for a fresh login. */
  /**
   * @template T
   * @param {(k: KiteClient2) => Promise<T> | T} fn
   * @returns {Promise<T>}
   */
  async _call(fn, again = true) {
    let used = null;
    try {
      used = this._kite();
      return await fn(used);
    } catch (err) {
      if (err instanceof KiteError && err.tokenExpired) {
        // 30 Dec 2026: a late refusal of the login BEFORE this one says nothing about this one. It used to wipe a fresh login a
        // second after it was made (requests sent under the old one were still on their way). It is asked once more instead.
        const on = this.kiteState().connected;
        if (on && this._kite() !== used) {
          if (again) return this._call(fn, false);
          throw new MarketError("The Kite login was just renewed. Ask again.", "busy", 503);
        }
        if (on) this.forgetSession();
        throw new MarketError("The Kite session has expired. Log in to Kite again.", "not_connected", 409);
      }
      throw err;
    }
  }

  /* ----------------------------------------------------------- instruments */

  /** @returns {Promise<ListRow[]>} */
  async instruments() {
    if (this.mode() === "demo") return demo.demoInstruments();
    // a day's list is out by 8:30 AM: one read just after midnight is still yesterday's (31 Dec 2026; it stood for the whole day)
    const today = istDate(this.now() - 8.5 * 3600000);
    const file = path.join(this.dir, "instruments.json");
    if (!this._instruments) {
      try {
        this._instruments = JSON.parse(fs.readFileSync(file, "utf8"));
      } catch (_) {
        this._instruments = null;
      }
    }
    const cached = this._instruments;
    if (cached && cached.fetchedOn === today) return cached.list;
    if (this.mode() !== "kite") return cached ? cached.list : [];
    // the list is several megabytes: everyone who needs it while it downloads waits for the one copy
    if (this._instrumentsBusy) return this._instrumentsBusy;
    this._instrumentsBusy = this._fetchInstruments(file, today, cached).finally(() => {
      this._instrumentsBusy = null;
    });
    return this._instrumentsBusy;
  }

  async _fetchInstruments(/** @type {string} */ file, /** @type {string} */ today, /** @type {{ fetchedOn: string, list: ListRow[] } | null} */ cached) {
    try {
      const list = await this._call((k) => k.instruments("NSE"));
      if (list.length < 100) throw new Error("the instrument list looks incomplete");
      this._instruments = { fetchedOn: today, list };
      fs.writeFileSync(file, JSON.stringify(this._instruments));
      return list;
    } catch (err) {
      if (cached) return cached.list; // yesterday's list is still almost entirely right
      throw err;
    }
  }

  async search(/** @type {string} */ q) {
    const term = String(q || "").trim().toUpperCase();
    if (!term) return [];
    const list = await this.instruments();
    /** @type {Instrument[]} */ const starts = [];
    /** @type {Instrument[]} */ const contains = [];
    for (const it of list) {
      if (it.s.startsWith(term)) starts.push(it);
      else if (it.s.includes(term) || it.n.toUpperCase().includes(term)) contains.push(it);
      if (starts.length >= 20) break;
    }
    return [...starts, ...contains].slice(0, 20).map((it) => ({ symbol: it.s, name: it.n, kind: it.k }));
  }

  /** @returns {Promise<ListRow>} */
  async _instrument(/** @type {string} */ symbol) {
    if (symbol === "SENSEX" && this.mode() === "kite") return SENSEX;
    const list = await this.instruments();
    const it = list.find((/** @type {ListRow} */ x) => x.s === symbol);
    if (!it) throw new MarketError(`"${symbol}" is not in the NSE instrument list.`, "unknown_symbol", 404);
    return it;
  }

  /* -------------------------------------------------------------- watchlist */

  watchlist() {
    const all = /** @type {MarketPrefs} */ (this.store.data.market).watchlist || [];
    const demoMode = this.mode() === "demo";
    // demo symbols only make sense in demo mode, and real ones only outside it
    const mine = all.filter((/** @type {string} */ s) => demo.isDemoSymbol(s) === demoMode);
    return demoMode && mine.length === 0 ? demo.DEMO_SYMBOLS : mine;
  }

  setWatchlist(/** @type {string | string[]} */ symbols) {
    if (!Array.isArray(symbols)) throw new MarketError("Send a list of symbols.", "invalid");
    const clean = [...new Set(symbols.map((s) => String(s || "").trim().toUpperCase()))].filter((s) => SYMBOL_RE.test(s));
    if (clean.length > MAX_WATCHLIST) throw new MarketError(`A watchlist can hold up to ${MAX_WATCHLIST} symbols.`, "invalid");
    const demoMode = this.mode() === "demo";
    this.store.update((d) => {
      // keep the other mode's symbols untouched
      const others = (/** @type {MarketPrefs} */ (d.market).watchlist || []).filter((s) => demo.isDemoSymbol(s) !== demoMode);
      /** @type {MarketPrefs} */ (d.market).watchlist = [...others, ...clean.filter((s) => demo.isDemoSymbol(s) === demoMode)];
      // the list that is open follows every edit
      if (!demoMode && Array.isArray(/** @type {MarketPrefs} */ (d.market).lists)) {
        const act = /** @type {WatchList[]} */ (/** @type {MarketPrefs} */ (d.market).lists).find((/** @type {{ id: string, name: string, symbols: string[] }} */ l) => l.id === /** @type {MarketPrefs} */ (d.market).activeList) || /** @type {WatchList[]} */ (/** @type {MarketPrefs} */ (d.market).lists)[0];
        if (act) act.symbols = /** @type {MarketPrefs} */ (d.market).watchlist.filter((s) => !demo.isDemoSymbol(s));
      }
    });
    return this.watchlist();
  }

  /* -------------------------------------------------- several named watchlists */
  // One list is open at a time; the open list is "the watchlist" every engine reads (scan,
  // Advisor, Debrief, Paper, Research). Switching lists swaps which symbols that is.

  lists() {
    /** @type {Partial<MarketPrefs>} */ const m = this.store.data.market || {};
    const real = (m.watchlist || []).filter((/** @type {string} */ s) => !demo.isDemoSymbol(s));
    const lists = Array.isArray(m.lists) && m.lists.length ? m.lists : [{ id: "main", name: "Main", symbols: real }];
    const active = lists.some((/** @type {{ id: string, name: string, symbols: string[] }} */ l) => l.id === m.activeList) ? m.activeList : lists[0].id;
    return { lists: lists.map((/** @type {{ id: string, name: string, symbols: string[] }} */ l) => ({ id: l.id, name: l.name, symbols: l.id === active ? real : l.symbols || [], count: (l.id === active ? real : l.symbols || []).length })), active, max: MAX_LISTS };
  }

  listAction(/** @type {{ action: string, id?: string, name?: string }} */ { action, id, name } = /** @type {{ action: string }} */ ({})) {
    if (this.mode() === "demo") throw new MarketError("Demo mode has one list of demo stocks.", "invalid");
    const cur = this.lists();
    const clean = String(name || "").trim().replace(/\s+/g, " ").slice(0, 30);
    const exists = (/** @type {string} */ x) => cur.lists.find((/** @type {ListsList} */ l) => l.id === x);
    this.store.update((d) => {
      const m = /** @type {MarketPrefs} */ (d.market);
      const real = (m.watchlist || []).filter((s) => !demo.isDemoSymbol(s));
      const demos = (m.watchlist || []).filter((s) => demo.isDemoSymbol(s));
      let lists = cur.lists.map((/** @type {ListsList} */ l) => ({ id: l.id, name: l.name, symbols: l.id === cur.active ? real : l.symbols }));
      let active = cur.active;
      const open = (/** @type {string} */ to) => {
        lists = lists.map((/** @type {{ id: string, name: string, symbols: string[] }} */ l) => (l.id === active ? { ...l, symbols: real } : l));
        active = to;
        m.watchlist = [...demos, ...(/** @type {WatchList} */ (lists.find((/** @type {{ id: string, name: string, symbols: string[] }} */ l) => l.id === to)).symbols || [])];
      };
      if (action === "add") {
        // a new list of your own, without changing which list is open
        if (!clean) throw new MarketError("Give the list a name.", "invalid");
        if (lists.length >= MAX_LISTS) throw new MarketError(`You can keep up to ${MAX_LISTS} lists.`, "invalid");
        if (lists.some((l) => l.name.toLowerCase() === clean.toLowerCase())) throw new MarketError("A list with that name exists.", "invalid");
        lists.push({ id: `l${this.now().toString(36)}`, name: clean, symbols: [] });
      } else if (action === "create") {
        if (!clean) throw new MarketError("Give the list a name.", "invalid");
        if (lists.length >= MAX_LISTS) throw new MarketError(`You can keep up to ${MAX_LISTS} lists.`, "invalid");
        if (lists.some((/** @type {{ id: string, name: string, symbols: string[] }} */ l) => l.name.toLowerCase() === clean.toLowerCase())) throw new MarketError("A list with that name exists.", "invalid");
        const nid = `l${this.now().toString(36)}`;
        lists.push({ id: nid, name: clean, symbols: [] });
        open(nid);
      } else if (action === "rename") {
        if (!exists(/** @type {string} */ (id))) throw new MarketError("That list is not there any more.", "not_found", 404);
        if (!clean) throw new MarketError("Give the list a name.", "invalid");
        lists = lists.map((/** @type {{ id: string, name: string, symbols: string[] }} */ l) => (l.id === id ? { ...l, name: clean } : l));
      } else if (action === "delete") {
        if (!exists(/** @type {string} */ (id))) throw new MarketError("That list is not there any more.", "not_found", 404);
        if (lists.length <= 1) throw new MarketError("The last list cannot be deleted.", "invalid");
        const wasOpen = id === active;
        lists = lists.filter((/** @type {{ id: string, name: string, symbols: string[] }} */ l) => l.id !== id);
        if (wasOpen) {
          active = lists[0].id;
          m.watchlist = [...demos, ...(lists[0].symbols || [])];
        }
      } else if (action === "open") {
        if (!exists(/** @type {string} */ (id))) throw new MarketError("That list is not there any more.", "not_found", 404);
        if (id !== active) open(/** @type {string} */ (id));
      } else throw new MarketError("Unknown action.", "invalid");
      m.lists = lists;
      m.activeList = active;
    });
    return { ...this.lists(), watchlist: this.watchlist() };
  }

  /** One of your own lists' stocks, in your order — the open list or any other. The open list stays what every engine follows. */
  setListSymbols(/** @type {string} */ id, /** @type {unknown} */ symbols) {
    if (this.mode() === "demo") throw new MarketError("Demo mode has one list of demo stocks.", "invalid");
    const cur = this.lists();
    if (!cur.lists.some((l) => l.id === id)) throw new MarketError("That list is not there any more.", "not_found", 404);
    if (id === cur.active) {
      this.setWatchlist(/** @type {string[]} */ (symbols));
      return this.lists();
    }
    if (!Array.isArray(symbols)) throw new MarketError("Send a list of symbols.", "invalid");
    const clean = [...new Set(symbols.map((s) => String(s || "").trim().toUpperCase()))].filter((s) => SYMBOL_RE.test(s) && !demo.isDemoSymbol(s));
    if (clean.length > MAX_WATCHLIST) throw new MarketError(`A watchlist can hold up to ${MAX_WATCHLIST} symbols.`, "invalid");
    this.store.update((d) => {
      /** @type {MarketPrefs} */ (d.market).lists = /** @type {WatchList[]} */ (/** @type {MarketPrefs} */ (d.market).lists).map((l) => (l.id === id ? { ...l, symbols: clean } : l));
    });
    return this.lists();
  }

  /** About a year of one stock's daily candles in one request, for the Watchlist's index groups (nothing is written to disk). */
  async historyLite(/** @type {string} */ symbol) {
    if (this.mode() !== "kite") return (await this.daily(symbol)).candles;
    const it = await this._instrument(symbol);
    const now = this.now();
    const rows = await this._call((k) => k.historical(it.t, "day", new Date(now - 420 * DAY), new Date(now)));
    return rows.map((/** @type {DayBar} */ c) => ({ ...c, t: String(c.t).slice(0, 10) }));
  }

  /* ---------------------------------------------------------------- candles */

  _cacheFile(/** @type {string} */ symbol) {
    return path.join(this.dir, "candles", `${symbol.replace(/[^A-Z0-9]/g, "_")}.json`);
  }

  _readCache(/** @type {string} */ symbol) {
    try {
      const c = JSON.parse(fs.readFileSync(this._cacheFile(symbol), "utf8"));
      return c && Array.isArray(c.candles) && c.symbol === symbol ? c : null;
    } catch (_) {
      return null;
    }
  }

  _writeCache(/** @type {string} */ symbol, /** @type {DayBar[]} */ candles, /** @type {string} */ fullAt) {
    const rec = { symbol, fetchedAt: new Date(this.now()).toISOString(), fullAt, candles };
    const file = this._cacheFile(symbol);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(rec));
    fs.renameSync(tmp, file);
    return rec;
  }

  async _download(/** @type {number} */ token, /** @type {number} */ fromMs, /** @type {number} */ toMs) {
    // the parts are asked together (28 Dec 2026): Zerodha's three a second is kept by the queue, not by waiting for each in turn
    /** @type {Promise<HistoricalRow[]>[]} */ const parts = [];
    for (let a = fromMs; a < toMs; a += CHUNK_DAYS * DAY) {
      const b = Math.min(a + CHUNK_DAYS * DAY, toMs);
      parts.push(this._call((k) => k.historical(token, "day", new Date(a), new Date(b))));
    }
    const out = (await Promise.all(parts)).flat();
    // de-duplicate by date, keep order
    const byDate = new Map(out.map((c) => [c.t, c]));
    return [...byDate.values()].sort((x, y) => (x.t < y.t ? -1 : 1));
  }

  /**
   * The daily candles already saved for a stock, with NO request to Zerodha (4 Dec 2026: the bench's trend layer reads the
   * long history from here, server/longhistory.js). Returns { candles, fetchedAt } or null
   */
  dailyKept(/** @type {string} */ symbol) {
    if (!SYMBOL_RE.test(symbol)) return null;
    const c = this._readCache(symbol);
    return c ? { candles: c.candles, fetchedAt: c.fetchedAt } : null;
  }

  /**
   * Daily candles for a symbol.
   * Returns { candles, source, fetchedAt, stale, staleReason }
   */
  /**
   * Daily candles. Two callers asking for the same stock at once (the watchlist scan and the
   * behaviour learner, say) share one read: two downloads would race to write the same cache
   * file, and Windows refuses the second rename.
   */
  daily(/** @type {string} */ symbol) {
    if (!this._dailyBusy) this._dailyBusy = new Map();
    const hit = this._dailyBusy.get(symbol);
    if (hit) return /** @type {Promise<DailyResult>} */ (hit.join()); // a page that joins a background read lifts it to the page's place in Zerodha's queue
    const job = shared(() => this._daily(symbol).finally(() => /** @type {Map<string, SharedOut>} */ (this._dailyBusy).delete(symbol)));
    this._dailyBusy.set(symbol, job);
    return /** @type {Promise<DailyResult>} */ (job.promise);
  }

  /** @returns {Promise<DailyResult>} */
  async _daily(/** @type {string} */ symbol) {
    if (!SYMBOL_RE.test(symbol)) throw new MarketError("That is not a valid symbol.", "invalid");
    const mode = this.mode();

    if (demo.isDemoSymbol(symbol)) {
      if (mode !== "demo") throw new MarketError("Demo symbols are only available in demo mode.", "unknown_symbol", 404);
      return { candles: /** @type {DayBar[]} */ (demo.demoCandles(symbol, istDate(this.now()))), source: "demo", fetchedAt: new Date(this.now()).toISOString(), stale: false, staleReason: "" };
    }
    if (mode === "demo") throw new MarketError("Demo mode only has the DEMO-… symbols. Connect Zerodha for real stocks.", "unknown_symbol", 404);

    const cache = this._readCache(symbol);
    const now = this.now();
    const age = cache ? now - Date.parse(cache.fetchedAt) : Infinity;
    const ttl = isMarketHours(now) ? 5 * 60 * 1000 : 3 * 3600 * 1000;
    const served = (/** @type {ReadCacheOut} */ rec, /** @type {boolean} */ stale = false, /** @type {string} */ reason = "") => ({ candles: rec.candles, source: "kite", fetchedAt: rec.fetchedAt, stale, staleReason: reason });

    // 30 Dec 2026: a copy saved while the session was running holds today's bar as it stood THEN. After 4 PM the copy is good
    // for three hours, so one saved at 2 PM was served at 4:30 PM as the finished day: its "close" was the 2 PM price, and
    // tomorrow's pivots, the gap and every "yesterday's close" of the evening's work were measured from it. Once the day is
    // over, a copy with today's bar saved before 4 PM is read again (one top-up a stock).
    const today = istDate(now);
    const n0 = cache && cache.candles ? cache.candles.length : 0;
    const midDay = n0 > 0 && cache.candles[n0 - 1].t === today && !isMarketHours(now) && isMarketHours(Date.parse(cache.fetchedAt));
    if (cache && age < ttl && !midDay) return served(cache);
    if (mode !== "kite") {
      if (cache) return served(cache, true, "Zerodha is not connected — showing the last downloaded data.");
      throw new MarketError("Zerodha is not connected, and there is no saved data for this symbol yet.", "not_connected", 409);
    }
    // During market hours, with a copy saved earlier today, the refresh gets 2.5 seconds. It
    // normally finishes well inside that (and a split or an outage shows at once); when
    // Zerodha's queue is slow the page gets the saved copy now and the refresh carries on —
    // the next read has it. The page never sits waiting on a top-up of bars it mostly has.
    if (cache && isMarketHours(now) && cache.fetchedAt.slice(0, 10) === new Date(now).toISOString().slice(0, 10) && cache.candles.length >= 30) {
      const job = this._refreshDaily(symbol, cache);
      return (await soon(job, DAILY_WAIT_MS)) || served(cache);
    }
    return this._fetchDaily(symbol, cache);
  }

  /** One background refresh per stock at a time; a failure leaves the saved copy in place. */
  _refreshDaily(/** @type {string} */ symbol, /** @type {ReadCacheOut} */ cache) {
    if (!this._dailyRefresh) this._dailyRefresh = new Map();
    if (this._dailyRefresh.has(symbol)) return this._dailyRefresh.get(symbol);
    const p = this._fetchDaily(symbol, cache)
      .catch(() => null)
      .finally(() => /** @type {Map<string, any>} */ (this._dailyRefresh).delete(symbol));
    this._dailyRefresh.set(symbol, p);
    return p;
  }

  /** Download (top up, or rebuild) a stock's daily bars from Zerodha and save them. */
  async _fetchDaily(/** @type {string} */ symbol, /** @type {ReadCacheOut | null} */ cache) {
    const now = this.now();
    const served = (/** @type {WriteCacheOut | ReadCacheOut} */ rec, /** @type {boolean} */ stale = false, /** @type {string} */ reason = "") => ({ candles: rec.candles, source: "kite", fetchedAt: rec.fetchedAt, stale, staleReason: reason });
    try {
      const it = await this._instrument(symbol);
      const fullDue = !cache || !cache.fullAt || now - Date.parse(cache.fullAt) > 7 * DAY || cache.candles.length < 30;
      if (!fullDue) {
        // top up the last few sessions, and check they agree with what is cached
        const lastT = Date.parse(`${cache.candles[cache.candles.length - 1].t}T00:00:00Z`);
        const fresh = await this._download(it.t, lastT - 10 * DAY, now);
        const old = new Map(cache.candles.map((/** @type {DayBar} */ c) => [c.t, c]));
        const overlap = fresh.filter((c) => old.has(c.t)).slice(0, -1); // the newest shared bar may still be forming
        const agrees = overlap.every((c) => Math.abs(c.c - old.get(c.t).c) / old.get(c.t).c < 0.005);
        if (fresh.length && agrees) {
          const merged = new Map(cache.candles.map((/** @type {DayBar} */ c) => [c.t, c]));
          fresh.forEach((c) => merged.set(c.t, c));
          const candles = [...merged.values()].sort((x, y) => (x.t < y.t ? -1 : 1));
          return served(this._writeCache(symbol, candles, cache.fullAt));
        }
        // past prices changed (corporate action) or nothing came back → rebuild from scratch
      }
      const candles = await this._download(it.t, now - HISTORY_DAYS * DAY, now);
      if (candles.length < 2) throw new MarketError(`Kite returned no price history for ${symbol}.`, "no_data", 502);
      return served(this._writeCache(symbol, candles, new Date(now).toISOString()));
    } catch (err) {
      if (cache) {
        const why = err instanceof MarketError && err.code === "not_connected" ? err.message : `Could not refresh from Kite (${err.message}).`;
        return served(cache, true, `${why} Showing data saved on ${cache.fetchedAt.slice(0, 10)}.`);
      }
      throw err;
    }
  }

  /**
   * The daily history of NIFTY 50 or SENSEX from Zerodha (the owner's Kite connection), as far back as
   * Kite keeps it, for the Indices page. NIFTY 50's token is read from the NSE instrument list; SENSEX
   * is a BSE index (Kite token 265). Read-only. Returns [{ t: "YYYY-MM-DD", o, h, l, c }]
   */
  async indexDaily(/** @type {string} */ id, /** @type {{ fromMs?: number }} */ { fromMs } = {}) {
    if (this.mode() !== "kite") throw new MarketError("The index history needs the Zerodha connection.", "not_connected", 409);
    let token = INDEX_TOKENS[id];
    if (!token) throw new MarketError("Unknown index.", "invalid");
    if (id === "NIFTY") {
      try {
        const it = (await this.instruments()).find((x) => x.s === INDEX_SYMBOL);
        if (it && it.t) token = it.t;
      } catch (_) {
        /* the known token stands */
      }
    }
    const from = Number.isFinite(fromMs) ? fromMs : Date.UTC(1995, 0, 1);
    const rows = await this._download(/** @type {number} */ (token), /** @type {number} */ (from), this.now());
    return rows.map((c) => ({ t: String(c.t).slice(0, 10), o: c.o, h: c.h, l: c.l, c: c.c })).filter((c) => /^\d{4}-\d{2}-\d{2}$/.test(c.t));
  }

  /**
   * The price an exit or an order waits for, when a page has already asked for the same stock (1 Jan 2027): that answer, or after a
   * second without one (or when it fails) a request of its own. An exit waited eight seconds on a page's request that hung, then failed.
   */
  async _notStuck(/** @type {string} */ symbol, /** @type {{ join: () => Promise<unknown> }} */ flight) {
    if (await soon(flight.join().then(() => true, () => false), 1000)) return;
    const at = this.now();
    /** @type {QuotesOut} */ const raw = await this._call((k) => k.quotes([quoteKey(symbol)]));
    this._quoteAt.set(symbol, { at, q: /** @type {Quote | null} */ (raw[quoteKey(symbol)] || null) });
  }

  /**
   * The benchmark for relative strength. Never fatal: without it the factor is simply dropped.
   * @returns {Promise<{ name: string, candles: DayBar[] } | null>}
   */
  async index() {
    try {
      if (this.mode() === "demo") return demo.demoIndex(istDate(this.now()));
      const d = await this.daily(INDEX_SYMBOL);
      return { name: INDEX_SYMBOL, candles: d.candles };
    } catch (_) {
      return null;
    }
  }

  /* ----------------------------------------------------------------- quotes */

  /** @returns {Promise<QuotesResult>} */
  async quotes(/** @type {(string | undefined)[]} */ symbols) {
    const list = /** @type {string[]} */ ([...new Set(symbols)].filter((s) => SYMBOL_RE.test(/** @type {string} */ (s))).slice(0, 100));
    const mode = this.mode();
    if (mode === "demo") {
      /** @type {Record<string, Quote>} */ const out = {};
      for (const s of list.filter(demo.isDemoSymbol)) {
        const c = /** @type {NonNullable<ReturnType<typeof demo.demoCandles>>} */ (demo.demoCandles(s, istDate(this.now())));
        const last = c[c.length - 1];
        const prev = c[c.length - 2];
        // a made-up 10% price band, so the circuit display can be explored in demo mode
        const band = (/** @type {number} */ x) => Math.round(x / 0.05) * 0.05;
        out[s] = { last: last.c, prevClose: prev.c, change: last.c - prev.c, changePct: ((last.c - prev.c) / prev.c) * 100, open: last.o, high: last.h, low: last.l, volume: /** @type {number} */ (last.v), time: null, upperCircuit: band(prev.c * 1.1), lowerCircuit: band(prev.c * 0.9) };
      }
      return { quotes: out, live: false, at: new Date(this.now()).toISOString() };
    }
    if (mode !== "kite") return { quotes: {}, live: false, at: null };

    // cached per symbol for 2.5 s: the watchlist poll and a single-stock poll share answers
    const now = this.now();
    if (this._quoteAt.size > 500) this._quoteAt.clear();
    const fresh = (/** @type {string} */ s) => {
      const hit = this._quoteAt.get(s);
      // while ticks are streaming, polling is only needed for what the stream lacks (circuit limits)
      return hit && now - hit.at < (this._liveQuote(s) && !this._quietNow(s) ? 30000 : 2500) ? hit : null;
    };
    const need = list.filter((s) => !fresh(s));
    if (need.length) {
      // callers asking at the same moment share one request per symbol (before, each queued its own behind Zerodha's limit)
      if (!this._quoteFlight) this._quoteFlight = new Map();
      const waitOn = new Set();
      /** @type {string[]} */ const ask = [];
      for (const s of need) {
        const f = this._quoteFlight.get(s);
        if (f) waitOn.add(currentPriority() === "trade" ? this._notStuck(s, f) : f.join());
        else ask.push(s);
      }
      if (ask.length) {
        const job = shared(() => this._call((k) => k.quotes(ask.map(quoteKey)))
          .then((/** @type {QuotesOut} */ raw) => {
            // a symbol Kite did not answer for is remembered too, so it is not asked again at once
            for (const s of ask) this._quoteAt.set(s, { at: now, q: /** @type {Quote | null} */ (raw[quoteKey(s)] || null) });
          })
          .finally(() => {
            for (const s of ask) if (/** @type {Map<string, any>} */ (this._quoteFlight).get(s) === job) /** @type {Map<string, any>} */ (this._quoteFlight).delete(s);
          }));
        for (const s of ask) this._quoteFlight.set(s, job);
        waitOn.add(job.promise);
      }
      try {
        await Promise.all(waitOn);
        this._wakeStalled(need);
      } catch (err) {
        // Zerodha's quote service did not answer: the live stream's prices stand on their own (29 Dec 2026). Without them for
        // every stock asked, the failure is told as before — an old quote never stands in for the price now.
        if (!need.every((s) => this._liveQuote(s))) throw err;
      }
    }
    /** @type {Record<string, Quote>} */ const quotes = {};
    let oldest = "";
    let streamed = false;
    for (const s of list) {
      const hit = this._quoteAt.get(s);
      const tick = this._liveQuote(s);
      // a streamed tick is newer than any polled quote; the poll still supplies what the stream lacks
      if (hit && hit.q) quotes[s] = tick ? /** @type {Quote} */ (overlay(/** @type {{ at: number, q: Quote }} */ (hit), tick, /** @type {Tick} */ (/** @type {Ticker} */ (this.ticker).get(/** @type {number} */ (this._token(s)))), now)) : hit.q;
      else if (tick) quotes[s] = /** @type {Quote} */ (tick);
      if (!quotes[s]) continue;
      // each price carries its own age, and the answer that of its oldest price (it said "now" for all while anything streamed)
      if (!tick) quotes[s] = { ...quotes[s], asOf: new Date(/** @type {{ at: number }} */ (hit).at).toISOString() };
      else streamed = true;
      if (!oldest || /** @type {string} */ (quotes[s].asOf) < oldest) oldest = /** @type {string} */ (quotes[s].asOf);
    }
    return { quotes, live: true, streaming: streamed, at: oldest || new Date(now).toISOString() };
  }

  /** Zerodha's own quotes read now, by exchange ("NSE:SBIN", "BSE:SBIN"): no kept answer, no streamed price. For the circuit guard. */
  async freshQuotes(/** @type {string[]} */ keys) {
    /** @type {QuotesOut} */ const out = keys.length && this.mode() === "kite" ? await this._call((k) => k.quotes(keys.slice(0, 100))) : {};
    return out;
  }

  /* ------------------------------------------------------------ live stream */

  /** Keep the live stream's session in step with the Kite session. */
  _syncTicker() {
    if (!this.ticker) return;
    if (this.kiteState().connected) this.ticker.setCredentials(/** @type {string} */ (this._settings().kiteApiKey), this._secret("kiteAccessTokenEnc"));
    else this.ticker.setCredentials(null, null);
  }

  /** symbol → instrument token, from the instrument list already in memory. */
  _token(/** @type {string} */ symbol) {
    if (symbol === "SENSEX") return SENSEX.t;
    // the market strip's world instruments (GIFT Nifty, USD/INR, crude, gold), streamed by a short name (28 Nov 2026)
    if (this._worldTokens && this._worldTokens.has(symbol)) return this._worldTokens.get(symbol);
    const list = this._instruments && this._instruments.list;
    if (!list) return null;
    if (this._tokensFor !== list) {
      this._tokens = new Map(list.map((/** @type {ListRow} */ it) => [it.s, it.t]));
      this._tokensFor = list;
    }
    return /** @type {Map<string, number>} */ (this._tokens).get(symbol) || null;
  }

  /** How fast the price has moved over the last few minutes, read from the streamed ticks. */
  _micro(/** @type {string} */ symbol) {
    if (!this.ticker || !this.ticker.isLive()) return null;
    const token = this._token(symbol);
    const tr = token ? this.ticker.recent(token) : [];
    if (tr.length < 5) return null;
    const [endAt, last] = tr[tr.length - 1];
    const now = Math.max(this.now(), endAt); // 1 Jan 2027: back from now, not from the last tick: a fall of four minutes ago was "in the last minute"
    const ago = (/** @type {number} */ ms) => {
      let p = null;
      for (const [t, v] of tr) {
        if (t <= now - ms) p = v;
        else break;
      }
      return p;
    };
    const diff = (/** @type {number | null} */ p) => (p === null ? null : last - p);
    return { d30: diff(ago(30000)), d60: diff(ago(60000)), d180: diff(ago(180000)), seconds: Math.round((endAt - tr[0][0]) / 1000) };
  }

  /**
   * Keep the order book and the order-flow reading running for one instrument with no page in focus
   * (the exit coach follows every open position this way). Returns a function that lets it go.
   */
  followBook(/** @type {number | null | undefined} */ token) {
    if (!this.ticker || !token) return () => {};
    this._focus.set(token, (this._focus.get(token) || 0) + 1);
    this._syncTicker();
    // 6 Dec 2026: an open position is the most important thing streamed (the planner never parks it)
    this.ticker.subscribe([token], { mode: "full", priority: "position" });
    let done = false;
    return () => {
      if (done) return;
      done = true;
      /** @type {Ticker} */ (this.ticker).unsubscribe([token], { mode: "full", priority: "position" });
      const left = (this._focus.get(token) || 1) - 1;
      if (left > 0) this._focus.set(token, left);
      else {
        this._focus.delete(token);
        this.flow.reset(token);
      }
    };
  }

  /** The order-flow reading for a symbol, when a page has it in focus on the live stream. */
  flowSnapshot(/** @type {string} */ symbol) {
    if (!this.ticker || !this.ticker.isLive()) return null;
    const token = this._token(symbol);
    return token ? this.flow.fresh(token, this.now()) : null;
  }

  /** The price of this moment without asking Zerodha: the stream's, else a quote read in the last minute; null when neither. */
  _priceNow(/** @type {string} */ symbol) {
    const tick = this._liveQuote(symbol);
    if (tick && isNum(tick.last)) return tick.last;
    const hit = this._quoteAt ? this._quoteAt.get(symbol) : null;
    return hit && hit.q && isNum(hit.q.last) && this.now() - hit.at < 60000 ? hit.q.last : null;
  }

  /** The newest streamed tick for a symbol as a quote, or null when the stream is not live for it. */
  _liveQuote(/** @type {string} */ symbol) {
    if (!this.ticker || !this.ticker.isLive()) return null;
    const token = this._token(symbol);
    const t = token ? this.ticker.get(token) : null;
    if (!t) return null;
    // 29 Dec 2026: the stream can be live and yet silent for one stock. When Zerodha's own quote, asked for later, gives another
    // price, the tick is old: it is not served as the live price until the stream speaks again. (A stock nobody trades has an
    // old tick with the same price, and keeps it.)
    if (t.polled || this._stalled(symbol, t)) return null;
    return tickQuote(t);
  }

  _stalled(/** @type {string} */ symbol, /** @type {Tick} */ t) {
    const polled = this._quoteAt ? this._quoteAt.get(symbol) : null;
    return Boolean(polled && polled.q && isNum(polled.q.last) && polled.q.last !== t.last && isNum(t.at) && polled.at - t.at > 2000);
  }

  /** Is the stream silent for this one stock, though it usually speaks every few seconds? (market/ticker.js) */
  _quietNow(/** @type {string} */ symbol) {
    const token = this._token(symbol);
    return Boolean(token && this.ticker && this.ticker.silent(token));
  }

  /**
   * Stocks the stream has gone silent on while it goes on for others (30 Dec 2026): their quotes are read from Zerodha at once,
   * all in one request and at most every 10 seconds, and go out to the pages and the guards as these stocks' ticks.
   */
  async _reread(/** @type {number[]} */ tokens) {
    const now = this.now();
    if (this.mode() !== "kite" || now - (this._rereadAt || 0) < 10000) return;
    this._rereadAt = now;
    const wanted = new Set(tokens);
    const list = (this._instruments && this._instruments.list) || [];
    const symbols = [...list.filter((/** @type {ListRow} */ it) => wanted.has(it.t)).map((/** @type {Instrument} */ it) => it.s), ...(wanted.has(SENSEX.t) ? [SENSEX.s] : [])].slice(0, 400);
    if (!symbols.length) return;
    const raw = /** @type {QuotesOut} */ (await withPriority("interactive", () => this._call((k) => k.quotes(symbols.map(quoteKey)))));
    for (const s of symbols) {
      const q = raw[quoteKey(s)];
      if (!q) continue;
      this._quoteAt.set(s, { at: now, q: /** @type {Quote} */ (q) });
      /** @type {Ticker} */ (this.ticker).correct(/** @type {number} */ (this._token(s)), /** @type {TickerQuote} */ (/** @type {unknown} */ (q)), now);
    }
  }

  /** After a read of quotes: a stock whose stream has gone silent gets its newer price sent down the stream (ticker.correct). */
  _wakeStalled(/** @type {string[]} */ symbols) {
    if (!this.ticker || !this.ticker.isLive() || typeof this.ticker.correct !== "function") return;
    for (const s of symbols) {
      const token = this._token(s);
      const t = token ? this.ticker.get(token) : null;
      if (!t || !this._stalled(s, t)) continue;
      const { q, at } = /** @type {{ at: number, q: Quote }} */ (this._quoteAt.get(s));
      this.ticker.correct(/** @type {number} */ (token), /** @type {TickerQuote} */ (/** @type {unknown} */ (q)), at);
    }
  }

  /**
   * Push live ticks for these symbols to `send` until the returned handle is closed.
   * send({ type: "tick", symbol, tick }) | send({ type: "status", state, reason })
   * @returns {Promise<{ close: () => void }>}
   */
  async stream(/** @type {string[]} */ symbols, /** @type {(ev: Ev) => void} */ send, /** @type {{ focus?: string, max?: number }} */ { focus = "", max = 80 } = {}) {
    const off = (/** @type {string} */ reason) => {
      send({ type: "status", state: "off", reason });
      return { close() {} };
    };
    if (!this.ticker) return off("Live streaming is not available on this server.");
    const mode = this.mode();
    if (mode !== "kite") return off(mode === "demo" ? "Demo prices do not stream." : "Zerodha is not connected.");
    await this.instruments();
    /** @type {Map<number, string>} */ const byToken = new Map();
    for (const s of [...new Set([...(focus ? [focus] : []), ...symbols])].filter((x) => SYMBOL_RE.test(x)).slice(0, Math.min(240, Math.max(1, Number(max) || 80)))) {
      const t = this._token(s);
      if (t) byToken.set(t, s);
    }
    const tokens = [...byToken.keys()];
    // the stock in focus also gets its order book and the order-flow reading with every tick
    const focusToken = focus && SYMBOL_RE.test(focus) ? this._token(focus) : null;
    if (focusToken) this._focus.set(focusToken, (this._focus.get(focusToken) || 0) + 1);
    const onTick = (/** @type {Tick} */ t) => {
      const s = byToken.get(t.token);
      if (!s) return;
      const tick = tickQuote(t);
      if (t.token === focusToken) {
        tick.depth = t.depth || null;
        tick.flow = /** @type {Flow | null} */ (this.flow.snapshot(t.token));
      }
      send({ type: "tick", symbol: s, tick });
    };
    const onState = (/** @type {{ state: string, reason: string }} */ st) => send({ type: "status", state: st.state, reason: st.reason });
    this.ticker.on("tick", onTick);
    this.ticker.on("state", onState);
    this._syncTicker();
    this.ticker.subscribe(tokens);
    send({ type: "status", state: this.ticker.state, reason: this.ticker.reason });
    for (const t of tokens) {
      const known = this.ticker.get(t);
      if (known) onTick(known);
    }
    let closed = false;
    return {
      close: () => {
        if (closed) return;
        closed = true;
        /** @type {Ticker} */ (this.ticker).off("tick", onTick);
        /** @type {Ticker} */ (this.ticker).off("state", onState);
        /** @type {Ticker} */ (this.ticker).unsubscribe(tokens);
        if (focusToken) {
          const left = (this._focus.get(focusToken) || 1) - 1;
          if (left > 0) this._focus.set(focusToken, left);
          else {
            this._focus.delete(focusToken);
            this.flow.reset(focusToken);
          }
        }
      },
    };
  }

  /** Tape speed and order-book pressure together: the fastest things the live call can be told. */
  _tapeNow(/** @type {string} */ symbol) {
    const micro = this._micro(symbol);
    const flow = this.flowSnapshot(symbol);
    if (!micro && !flow) return null;
    return { ...(micro || {}), flow: flow ? { pressure: flow.pressure, label: flow.label } : null };
  }

  /** Is the newest bar still being built? (Its close is then the live price, not a settled one.) */
  _forming(/** @type {{ t: string | number }[]} */ bars, /** @type {number} */ stepMin) {
    if (!bars.length || !isMarketHours(this.now())) return false;
    const start = barStart(String(bars[bars.length - 1].t));
    return start !== null && start + stepMin * 60000 > this.now();
  }

  /**
   * The stock's own price step, from Zerodha's instrument list (null when it is not known). NSE's step is no longer
   * 5 paise for every stock: it depends on the price band, and an order at a price off the step is refused.
   */
  async tickOf(/** @type {string} */ symbol) {
    try {
      const z = (await this._instrument(symbol)).z;
      return isNum(z) && z > 0 ? z : null;
    } catch (_) {
      return null;
    }
  }

  /** The company's name for a symbol, from the instrument list ("" when it is not known). */
  async nameOf(/** @type {string} */ symbol) {
    try {
      return String((await this._instrument(symbol)).n || "");
    } catch (_) {
      return "";
    }
  }

  /** Today's 1-minute bars — or the last session's, before today's first trade. */
  async _minuteBars(/** @type {string} */ symbol) {
    const now = this.now();
    const today = istDate(now);
    const hit = this._minAt.get(symbol);
    if (hit && hit.day === today && (isMarketHours(now) ? now - hit.at < 10000 && sameBar(hit.at, now, 60000) : now - hit.at < 600000)) return hit;
    return this._oneRead(`1|${symbol}`, now, 60000, () => this._sturdy(() => this._readMinuteBars(symbol, now, today), hit, today, 60000));
  }

  /**
   * A read of bars that one lost request does not break (29 Dec 2026: it took the whole live plan off the Desk). A dropped
   * connection is tried once more; if that fails too, the bars already held are used, but only while no bar has ended since they
   * were read: every finished bar is in them. After that the failure is told, as before.
   * @param {() => Promise<unknown>} read
   * @param {ReadRecentBarsOut | ReadMinuteBarsOut | undefined} held
   * @param {string} today
   * @param {number} stepMs
   */
  async _sturdy(read, held, today, stepMs) {
    try {
      return await read();
    } catch (err) {
      const answered = err instanceof KiteError;
      if (err instanceof MarketError || (answered && err.status !== 429 && !(err.status >= 500))) throw err; // Zerodha's own "no"
      if (!answered && err && err.code !== "circuit_open" && err.code !== "busy") {
        try {
          return await read();
        } catch (_) {
          /* the first failure is the one to tell */
        }
      }
      if (held && held.day === today && sameBar(held.at, this.now(), stepMs)) return held;
      throw err;
    }
  }

  /** Callers that ask for the same bars at the same moment share one request; one begun before a bar ended is not joined after it. */
  _oneRead(/** @type {string} */ key, /** @type {number} */ now, /** @type {number} */ stepMs, /** @type {() => Promise<unknown>} */ read) {
    if (!this._barFlight) this._barFlight = new Map();
    const f = this._barFlight.get(key);
    if (f && sameBar(f.at, now, stepMs)) return f.job.join();
    /** @type {{ at: number, job: SharedOut | null }} */ const e = { at: now, job: null };
    this._barFlight.set(key, e);
    e.job = shared(() =>
      read().finally(() => {
        if (/** @type {Map<string, any>} */ (this._barFlight).get(key) === e) /** @type {Map<string, any>} */ (this._barFlight).delete(key);
      })
    );
    return e.job.promise;
  }

  async _readMinuteBars(/** @type {string} */ symbol, /** @type {number} */ now, /** @type {string} */ today) {
    const it = await this._instrument(symbol);
    const dayStart = Date.parse(`${today}T00:00:00Z`) - IST;
    const dateOf = (/** @type {DayBar} */ b) => String(b.t).slice(0, 10);
    let bars = (await this._call((k) => k.historical(it.t, "minute", new Date(dayStart), new Date(now)))).filter((/** @type {DayBar} */ b) => dateOf(b) === today);
    const isToday = bars.length > 0;
    if (!isToday) {
      /** @type {DayBar[]} */ const older = await this._call((k) => k.historical(it.t, "minute", new Date(now - 5 * DAY), new Date(now)));
      const lastDate = older.length ? dateOf(older[older.length - 1]) : "";
      bars = older.filter((b) => dateOf(b) === lastDate);
    }
    const rec = { at: now, day: today, bars, today: isToday };
    if (this._minAt.size > 60) this._minAt.clear();
    this._minAt.set(symbol, rec);
    return rec;
  }

  /**
   * 1-minute bars of an NSE stock between two times (Zerodha keeps about 60 days of them),
   * as { t: ms, o, h, l, c, v } — for the journal's excursion analysis. Read-only.
   */
  async minuteBarsBetween(/** @type {string} */ symbol, /** @type {number} */ fromMs, /** @type {number} */ toMs) {
    const it = await this._instrument(symbol);
    const bars = await this._call((k) => k.historical(it.t, "minute", new Date(fromMs), new Date(toMs)));
    // Zerodha writes "2026-11-12T09:15:00+0530"; the colon in the offset is added so every engine parses it
    const ms = (/** @type {string} */ t) => {
      const x = String(t).replace(" ", "T").replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
      return Date.parse(/[+-]\d{2}:\d{2}$|Z$/.test(x) ? x : `${x}+05:30`);
    };
    return bars.map((/** @type {DayBar} */ b) => ({ t: ms(b.t), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v })).filter((/** @type {Bar} */ b) => Number.isFinite(b.t));
  }

  /**
   * The intraday tape for the chart, at 1-minute or 5-minute resolution, with a quick read of it.
   * @returns {Promise<TapeResult>}
   */
  async tape(/** @type {string} */ symbol, /** @type {string | number} */ interval = 5) {
    if (this.mode() !== "kite") return { available: false, reason: "Intraday bars need the Zerodha connection." };
    const step = Number(interval) === 1 ? 1 : 5;
    let bars;
    let isToday;
    if (step === 1) {
      const rec = await this._minuteBars(symbol);
      bars = rec.bars;
      isToday = rec.today;
    } else {
      const rec = await this._recentBars(symbol);
      isToday = rec.today.length > 0;
      const lastDate = rec.prior.length ? String(rec.prior[rec.prior.length - 1].t).slice(0, 10) : "";
      bars = isToday ? rec.today : rec.prior.filter((/** @type {DayBar} */ b) => String(b.t).slice(0, 10) === lastDate);
    }
    if (!bars.length) return { available: false, reason: "Zerodha returned no intraday bars for this symbol." };
    let quote = null;
    try {
      quote = (await this.quotes([symbol])).quotes[symbol] || null;
    } catch (_) {
      quote = null; // the chart still draws from the bars
    }
    const live = isToday && quote ? quote : null;
    const tape = /** @type {LiveTape} */ (buildTape(bars, { prevClose: live ? live.prevClose : null }));
    tape.today = isToday;
    tape.step = step;
    tape.forming = isToday && this._forming(bars, step);
    return { available: true, at: new Date(this.now()).toISOString(), step, tape, fast: step === 1 ? fastRead(bars, { last: live ? live.last : null, nowMs: this.now() }) : null };
  }

  /* ---------------------------------------------------------- the chart's candles */

  /**
   * Candles for the chart at any of Kite's intervals: day (the cached daily history, up to
   * ten years) or minute … 60minute (asked of Kite in the chunks it allows, kept for 15 s
   * while the market is open and 10 min after it). Weekly and monthly bars are built from
   * the daily ones on the page. Read-only.
   * Returns { symbol, interval, candles: [{ t, o, h, l, c, v }], source, stale, at }
   * @returns {Promise<CandlesResult | Promise<unknown>>}
   */
  /** @returns {Promise<CandlesResult>} */
  async candles(/** @type {string} */ symbol, /** @type {string} */ interval = "day", /** @type {{ days?: number | string }} */ { days } = {}) {
    if (!SYMBOL_RE.test(symbol)) throw new MarketError("That is not a valid symbol.", "invalid");
    const spec = CANDLE_INTERVALS[interval];
    if (!spec) throw new MarketError(`Unknown interval. Use one of: ${Object.keys(CANDLE_INTERVALS).join(", ")}.`, "invalid");
    const now = this.now();
    if (interval === "day") {
      const d = await this.daily(symbol);
      return { symbol, interval, candles: d.candles, source: d.source, stale: Boolean(d.stale), at: new Date(now).toISOString() };
    }
    if (this.mode() !== "kite") throw new MarketError("Intraday candles need the Zerodha connection.", "not_connected", 409);
    const want = Math.max(1, Math.min(/** @type {number} */ (spec.max), Math.round(Number(days) || /** @type {number} */ (spec.days))));
    const key = `${symbol}|${interval}|${want}`;
    if (!this._candleAt) this._candleAt = new Map();
    const hit = this._candleAt.get(key);
    const step = interval === "minute" ? 60000 : interval === "3minute" ? 180000 : 300000;
    if (hit && (isMarketHours(now) ? now - hit.at < 15000 && sameBar(hit.at, now, step) : now - hit.at < 600000)) return hit.out;
    if (!this._candleBusy) this._candleBusy = new Map();
    // not one begun before a bar ended: its last bar is unfinished (1 Jan 2027; session.js sameBar, as _oneRead has it)
    const busy = this._candleBusy.get(key);
    if (busy && sameBar(busy.at, now, step)) return /** @type {Promise<CandlesResult>} */ (busy.job.join());
    const job = shared(() => (async () => {
      const it = await this._instrument(symbol);
      /** @type {DayBar[][]} */ const parts = [];
      for (let end = now, left = want; left > 0; left -= /** @type {number} */ (spec.chunk)) {
        const span = Math.min(/** @type {number} */ (spec.chunk), left);
        const start = end - span * DAY;
        parts.unshift(await this._call((k) => k.historical(it.t, interval, new Date(start), new Date(end))));
        end = start; // 1 Jan 2027: not a minute before it: the candle that began in that minute was in neither part
      }
      /** @type {Set<string>} */ const seen = new Set();
      const candles = parts.flat().filter((b) => (seen.has(b.t) ? false : (seen.add(b.t), true)));
      const out = { symbol, interval, candles, source: "kite", stale: false, at: new Date(now).toISOString() };
      if (/** @type {Map<string, any>} */ (this._candleAt).size > 120) /** @type {Map<string, any>} */ (this._candleAt).clear();
      /** @type {Map<string, any>} */ (this._candleAt).set(key, { at: now, out });
      return out;
    })().finally(() => {
      const held = /** @type {NonNullable<typeof this._candleBusy>} */ (this._candleBusy);
      if ((held.get(key) || {}).job === job) held.delete(key);
    }));
    this._candleBusy.set(key, { at: now, job });
    return /** @type {Promise<CandlesResult>} */ (job.promise);
  }

  /* ------------------------------------------------------------- day replay */

  /**
   * The latest session replayed through the live call, for one symbol (see replay.js):
   * every call it would have made at a 5-minute close, and how each one ended.
   */
  async replay(/** @type {string} */ symbol, /** @type {{ costPct?: number | string | null }} */ { costPct } = {}) {
    if (!SYMBOL_RE.test(symbol)) throw new MarketError("That is not a valid symbol.", "invalid");
    if (this.mode() !== "kite") return { available: false, symbol, reason: "The replay needs intraday bars, which come with the Zerodha connection." };
    const asked = Number(costPct);
    const cost = costPct !== undefined && costPct !== null && costPct !== "" && Number.isFinite(asked) ? Math.max(0, Math.min(1, asked)) : defaultCostPct();
    const now = this.now();
    const key = `${symbol}|${cost}`;
    const hit = this._replayAt.get(key);
    // a minute while the day is still being written; ten once it is final
    if (hit && hit.day === istDate(now) && now - hit.at < (isMarketHours(now) ? 60000 : 600000)) return hit.out;

    const rec = await this._recentBars(symbol);
    const dateOf = (/** @type {{ t: string | number }} */ b) => String(b.t).slice(0, 10);
    let bars = rec.today;
    let prior = rec.prior;
    if (!bars.length) {
      // before today's first trade: the last session there is
      const lastDate = prior.length ? dateOf(prior[prior.length - 1]) : "";
      bars = prior.filter((/** @type {DayBar} */ b) => dateOf(b) === lastDate);
      prior = prior.filter((/** @type {DayBar} */ b) => dateOf(b) < lastDate);
    }
    if (!bars.length) return { available: false, symbol, reason: "Zerodha returned no 5-minute bars for this symbol." };
    const date = dateOf(bars[0]);
    const isToday = date === istDate(now);

    // the daily picture as it stood BEFORE that session: nothing the day itself decided is used
    const d = await this.daily(symbol);
    const before = d.candles.filter((/** @type {DayBar} */ c) => c.t < date);
    const index = symbol === INDEX_SYMBOL ? null : await this.index();
    const analysis = analyze(before, { index: index ? { ...index, candles: index.candles.filter((/** @type {DayBar} */ c) => c.t < date) } : null, inProgress: false, chartBars: 1 });
    // the price band is only known for today, from the quote
    let circuit = null;
    if (isToday) {
      try {
        const q = (await this.quotes([symbol])).quotes[symbol];
        if (q && isNum(q.upperCircuit) && isNum(q.lowerCircuit)) circuit = { upper: q.upperCircuit, lower: q.lowerCircuit };
      } catch (_) {
        circuit = null;
      }
    }
    const out = { symbol, source: d.source, stale: d.stale, today: isToday, ...(await replayDayAsync({ analysis: /** @type {ReplayAnalysis} */ (/** @type {unknown} */ (analysis)), candles: before, bars, prior, circuit, costPct: cost })) };
    if (this._replayAt.size > 80) this._replayAt.clear();
    this._replayAt.set(key, { at: now, day: istDate(now), out });
    return out;
  }

  /**
   * Many past sessions of one symbol replayed through the live call — the same engine and the
   * same rules as replay(), one session at a time, each judged only on what was known before it.
   * Used by paper trading on history. Finished sessions only (today joins once it has closed).
   * Returns { symbol, available, sessions: [{ date, trades, summary }] }
   */
  async replayHistory(/** @type {string} */ symbol, /** @type {{ sessions?: number, costPct?: number | string | null, mirror?: boolean }} */ { sessions = 20, costPct, mirror = false } = {}) {
    if (!SYMBOL_RE.test(symbol)) throw new MarketError("That is not a valid symbol.", "invalid");
    if (this.mode() !== "kite") return { available: false, symbol, reason: "Paper trading on history replays 5-minute bars, which come with the Zerodha connection." };
    const want = Math.max(1, Math.min(60, Math.round(Number(sessions) || 20)));
    const asked = Number(costPct);
    const cost = costPct !== undefined && costPct !== null && costPct !== "" && Number.isFinite(asked) ? Math.max(0, Math.min(1, asked)) : defaultCostPct();
    const now = this.now();
    const today = istDate(now);
    // about 1.6 calendar days per session, plus room for the warm-up session before the first
    const bars = (await this.candles(symbol, "5minute", { days: Math.min(200, Math.ceil(want * 1.6) + 7) })).candles;
    const byDate = new Map();
    for (const b of bars) {
      const d = String(b.t).slice(0, 10);
      if (!byDate.has(d)) byDate.set(d, []);
      byDate.get(d).push(b);
    }
    const finished = (/** @type {string} */ d) => d < today || (!isMarketHours(now) && lastBarIn((byDate.get(d) || []).slice(-1)[0]?.t));
    const dates = [...byDate.keys()].sort().filter(finished);
    const daily = await this.daily(symbol);
    const index = symbol === INDEX_SYMBOL ? null : await this.index();
    const out = [];
    for (const date of dates.slice(-want)) {
      const at = dates.indexOf(date);
      const prior = at > 0 ? (byDate.get(dates[at - 1]) || []).slice(-150) : [];
      const before = daily.candles.filter((c) => c.t < date);
      if (before.length < 30) continue;
      const analysis = analyze(before, { index: index ? { ...index, candles: index.candles.filter((c) => c.t < date) } : null, inProgress: false, chartBars: 1 });
      const r = await replayDayAsync({ analysis: /** @type {ReplayAnalysis} */ (/** @type {unknown} */ (analysis)), candles: before, bars: byDate.get(date), prior, circuit: null, costPct: cost });
      // `mirror`: each finished trade's result on the other side, over the same bars (replay.js mirrorR)
      const mirrors = mirror ? (r.trades || []).filter((/** @type {{ why: string | null }} */ t) => t.why !== "open").map((/** @type {any} */ t) => mirrorR(t, byDate.get(date))) : null;
      if (r.available) out.push({ date, trades: r.trades, summary: r.summary, ...(mirrors ? { mirrorNetR: mirrors.every((x) => x !== null) ? Math.round(mirrors.reduce((s, x) => s + Number(x), 0) * 100) / 100 : null } : {}) });
    }
    return { symbol, available: out.length > 0, reason: out.length ? "" : "No finished session could be replayed.", costPct: cost, sessions: out };
  }

  /**
   * The live call tested on one stock, from the Desk (1 Jan 2027, docs/architecture/76 point 20): its last forty finished sessions
   * replayed on 5-minute bars, both sides, after charges, each trade set against the same trade on the other side. A session is
   * one observation; the words are those of market/standing.js. Kept for the day: the answer cannot change before the next close.
   */
  async intradayTest(/** @type {string} */ symbol) {
    const day = istDate(this.now());
    const kept = this._deskTests.get(symbol);
    if (kept && kept.day === day && kept.open === isMarketHours(this.now())) return kept.out;
    if (this.mode() !== "kite") return { symbol, available: false, reason: "The intraday test replays 5-minute bars, which come with the Zerodha connection." };
    const r = await this.replayHistory(symbol, { sessions: 40, mirror: true });
    if (!r.available) return { symbol, available: false, reason: r.reason };
    const sessions = r.sessions || [];
    const rows = /** @type {{ date: string, summary: { finished: number, netR: number, wins: number }, mirrorNetR?: number | null }[]} */ (sessions).filter((s) => s.summary.finished > 0);
    const of = (/** @type {number[]} */ xs) => {
      const n = xs.length;
      const mean = n ? xs.reduce((s, x) => s + x, 0) / n : null;
      const sd = n > 1 && mean !== null ? Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1)) : 0;
      return { sessions: n, perSession: mean === null ? null : Math.round(mean * 100) / 100, total: Math.round(xs.reduce((s, x) => s + x, 0) * 100) / 100, t: sd > 0 && mean !== null ? Math.round((mean / (sd / Math.sqrt(n))) * 100) / 100 : null };
    };
    const call = of(rows.map((s) => s.summary.netR));
    const both = rows.filter((s) => isNum(s.mirrorNetR));
    const mirror = of(both.map((s) => Number(s.mirrorNetR)));
    const edge = of(both.map((s) => s.summary.netR - Number(s.mirrorNetR)));
    const trades = rows.reduce((s, x) => s + x.summary.finished, 0);
    const proof = standOf({ sessions: call.sessions, net: call.perSession, t: call.t });
    const out = {
      symbol,
      available: true,
      costPct: r.costPct,
      replayed: sessions.length,
      trades,
      wins: rows.reduce((s, x) => s + x.summary.wins, 0),
      call,
      mirror,
      edge,
      proof,
      rule: STAND_RULE,
      text: !trades
        ? `The live call was never in play on ${symbol} in its last ${sessions.length} sessions.`
        : `The live call on ${symbol}: ${trades} trade${trades === 1 ? "" : "s"} in ${call.sessions} of its last ${sessions.length} sessions ${Number(call.total) > 0 ? "made" : Number(call.total) < 0 ? "lost" : "made"} ${Number(call.total) === 0 ? "nothing" : `${Math.abs(Number(call.total)).toFixed(2)}R`} after charges; the same trades on the other side ${Number(mirror.total) > 0 ? "made" : Number(mirror.total) < 0 ? "lost" : "made"} ${Number(mirror.total) === 0 ? "nothing" : `${Math.abs(Number(mirror.total)).toFixed(2)}R`}.`,
    };
    this._deskTests.set(symbol, { day, open: isMarketHours(this.now()), out });
    const oldest = this._deskTests.keys().next().value;
    if (this._deskTests.size > 40 && oldest !== undefined) this._deskTests.delete(oldest);
    return out;
  }

  /**
   * The watchlist's day in one table: each stock replayed, and every call as one running total.
   * @returns {Promise<ScorecardResult>}
   */
  async scorecard(/** @type {{ costPct?: number | string | null }} */ { costPct } = {}) {
    if (this.mode() !== "kite") return { available: false, reason: "The day's scorecard replays intraday bars, which come with the Zerodha connection." };
    const all = this.watchlist();
    const symbols = all.slice(0, 15);
    if (symbols.length === 0) return { available: false, reason: "The watchlist is empty. Add the stocks you follow and their day is replayed here." };
    /** @type {Shape3[]} */ const rows = [];
    for (const s of symbols) {
      try {
        rows.push(/** @type {Shape3} */ (await this.replay(s, { costPct })));
      } catch (err) {
        // one stock that cannot be replayed does not sink the rest
        rows.push({ symbol: s, available: false, reason: err instanceof KiteError ? `Zerodha said: ${err.message}` : err.message });
      }
    }
    const ok = rows.filter((/** @type {Shape3} */ r) => r.available);
    if (ok.length === 0) return { available: false, reason: rows[0].reason || "None of the watchlist could be replayed.", rows };
    // the session most of the list traded in (a stock that did not trade today shows an older one, and is left out of the totals)
    const date = ok.map((/** @type {ReplayOut} */ r) => r.date).sort().pop();
    const same = rows.map((/** @type {Shape3} */ r) => (r.available && r.date !== date ? { ...r, available: false, reason: `No trades on ${date}; its last session was ${r.date}.` } : r));
    const { totals, curve } = combine(/** @type {Parameters<typeof combine>[0]} */ (same));
    const first = ok.find((/** @type {ReplayOut} */ r) => r.date === date);
    return {
      available: true,
      at: new Date(this.now()).toISOString(),
      date,
      today: date === istDate(this.now()),
      complete: same.filter((/** @type {Shape3} */ r) => r.available).every((/** @type {ReplayOut} */ r) => /** @type {ReplayDayAsyncDay} */ (r.day).complete),
      costPct: /** @type {ReplayOut} */ (first).costPct,
      rows: same,
      totals,
      curve,
      skipped: all.length - symbols.length, // stocks beyond the first fifteen are not replayed
    };
  }

  /* ---------------------------------------------------------------- screener */

  screenerStatus() {
    return { ...this.universe.status(), connected: this.mode() === "kite", scope: this.indexList ? this.indexList.status() : { index: "ALL", source: "all NSE stocks" } };
  }

  screenerStart(/** @type {{ force: boolean }} */ opts) {
    try {
      this.universe.start(opts);
      return this.screenerStatus();
    } catch (err) {
      throw err instanceof MarketError ? err : new MarketError(err.message, err.code || "invalid", err.status || 400);
    }
  }

  screenerStop() {
    this.universe.stop();
    return this.screenerStatus();
  }

  /**
   * The Live Pulse for one stock: the next 15–30 minutes read from the live session by arithmetic
   * (pulse.js) — no AI. It sits on top of the desk's live call. `account` is the trader's own
   * position and margin for this stock, read-only, when the caller has them.
   * @returns {Promise<PulseResult>}
   */
  async pulse(/** @type {string} */ symbol, /** @type {{ account?: null, riskPct?: unknown }} */ { account = null, riskPct } = {}) {
    if (!SYMBOL_RE.test(symbol)) throw new MarketError("That is not a valid symbol.", "invalid");
    if (this.mode() !== "kite") return { available: false, symbol, reason: "The live pulse needs the Zerodha connection and the market open." };
    const v = await this.verdict(symbol);
    const day = v.available && v.day ? v.day : null;
    if (!day || !day.available) return { available: false, symbol, reason: day && day.reason ? day.reason : "The live session is not available: the market is closed or has not traded yet." };
    let t5 = null;
    let t1 = null;
    try {
      t5 = await this.tape(symbol, 5);
    } catch (_) {
      t5 = null;
    }
    try {
      t1 = await this.tape(symbol, 1);
    } catch (_) {
      t1 = null;
    }
    const bars5 = t5 && t5.available && /** @type {LiveTape} */ (t5.tape).today ? /** @type {LiveTape} */ (t5.tape).bars : [];
    const fast = day.fast || (t1 && t1.fast && t1.fast.available ? t1.fast : null);
    let flow = null;
    try {
      flow = this.flowSnapshot(symbol);
    } catch (_) {
      flow = null;
    }
    // the first twenty minutes after the open, with fewer than four 5-minute bars: the morning call stands in (server/morning.js),
    // so the pulse — and the AI live read on top of it — works from 9:15
    if (bars5.length < 4 && typeof this.openingPulse === "function") {
      let early = null;
      try {
        early = await this.openingPulse(symbol, day);
      } catch (_) {
        early = null;
      }
      if (early && early.available) return { ...early, symbol, source: v.source, circuit: v.circuit || null, session: day.session || null, at: new Date(this.now()).toISOString(), lastBar: day.movement ? day.movement.lastBarAt : null };
    }
    const p = buildPulse(/** @type {Parameters<typeof buildPulse>[0]} */ (/** @type {unknown} */ ({ day, bars5, fast, flow, account, riskPct, circuit: v.circuit || null })));
    return { ...p, symbol, source: v.source, circuit: v.circuit || null, session: day.session || null, at: new Date(this.now()).toISOString(), lastBar: day.movement ? day.movement.lastBarAt : null };
  }

  /**
   * The Intraday Plan for the next session (intraplan.js): where the stock may open and trade, how
   * it behaves inside a day, the plan's own rules replayed on its past sessions, and a decision —
   * LONG / SHORT on a trigger, the opening-range break, WAIT or AVOID. Arithmetic only, read-only.
   * `outlook` is the Next-Session Outlook with the research direction and odds when the caller has
   * it (the AI service passes it); without it the outlook is drawn here from the chart and the odds.
   */
  async intradayPlan(/** @type {string} */ symbol, /** @type {{ outlook?: any, world?: any }} */ { outlook = null, world = null } = {}) {
    if (!SYMBOL_RE.test(symbol)) throw new MarketError("That is not a valid symbol.", "invalid");
    const now = this.now();
    const phase = sessionPhase(now);
    const marketOpen = phase.endsWith("|open");
    if (!this._planAt) this._planAt = new Map();
    const key = `${symbol}|${phase}`;
    const hit = this._planAt.get(key);
    // overnight the GIFT Nifty cue moves, so the expected open is redrawn every quarter hour
    if (hit && now - hit.at < (marketOpen ? 5 : 15) * 60000) return hit.out;
    const d = await this.daily(symbol);
    const forming = this._inProgress(d);
    /** @type {DayBar[]} */ let bars5 = [];
    if (this.mode() === "kite") {
      try {
        bars5 = (await this.candles(symbol, "5minute", { days: 150 })).candles;
      } catch (_) {
        bars5 = [];
      }
    }
    const ix = symbol === INDEX_SYMBOL ? null : await this.index();
    let gift = null;
    if (!marketOpen) {
      try {
        const ctx = await this.context();
        gift = ctx && ctx.available ? (ctx.items || []).find((x) => x.id === "gift") || null : null;
      } catch (_) {
        gift = null;
      }
    }
    let out = outlook && outlook.available ? outlook : null;
    if (!out) {
      let edge = null;
      try {
        edge = await this.edge(symbol);
      } catch (_) {
        edge = null;
      }
      out = buildOutlook({ candles: d.candles, forming, edge: /** @type {any} */ (edge), index: symbol === INDEX_SYMBOL || symbol in INDEX_TOKENS });
    }
    let options = null;
    if (this.mode() === "kite") {
      try {
        options = await this.optionChain(symbol);
      } catch (_) {
        options = null; // a stock without options, or the NFO list unreachable: the plan goes on without
      }
    }
    // the NSE forecast from the world: its expected Nifty gap sets this stock's expected open
    /** @type {import("./intraplan").MarketCue | null} */ let marketCue = null;
    if (!marketOpen && symbol !== INDEX_SYMBOL) {
      try {
        const f = await this.marketForecast({ world });
        if (f && f.available) marketCue = /** @type {import("./intraplan").MarketCue} */ ({ gapPct: f.open ? f.open.gapPct : null, label: f.open ? f.open.label : null, basis: f.open ? f.open.basis : null, score: f.lean.score, word: f.lean.word, firm: f.lean.firm, agreement: f.lean.agreement, headline: f.headline });
      } catch (_) {
        marketCue = null;
      }
    }
    let news = null;
    try {
      news = this.social ? this.social.forSymbol(symbol) : null;
    } catch (_) {
      news = null;
    }
    let openHint = null;
    try {
      openHint = !marketOpen && this.openHint ? this.openHint(symbol) : null;
    } catch (_) {
      openHint = null;
    }
    const p = buildIntradayPlan({ daily: d.candles, forming, bars5, outlook: out, nifty: ix ? ix.candles : null, gift, marketOpen, costPct: defaultCostPct(), options, marketCue, news, openHint });
    const res = { ...p, symbol, source: d.source, stale: Boolean(d.stale), marketOpen, outlookBasis: outlook && outlook.available ? "full" : "chart and odds", at: new Date(now).toISOString() };
    if (this._planAt.size > 80) this._planAt.clear();
    this._planAt.set(key, { at: now, out: res });
    return res;
  }

  /**
   * GIFT Nifty and the Nifty at the same moment, kept in the last minutes of the session (28 Dec 2026). What GIFT does after that
   * moment is the overnight move, whichever contract it follows and whatever premium it carries. Called once a minute by the desk.
   */
  async anchorGift() {
    const now = this.now();
    const ist = new Date(now + 5.5 * 3600 * 1000);
    const m = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    if (this.mode() !== "kite" || m < 920 || m >= 930 || !isMarketHours(now) || !this.store.docs) return false;
    const raw = await this._call((k) => k.quotes([GIFT_KEY, NIFTY_KEY]));
    const g = raw[GIFT_KEY];
    const n = raw[NIFTY_KEY];
    if (!g || !n || !(g.last > 0) || !(n.last > 0) || Math.abs(g.last / n.last - 1) > 0.03) return false;
    this.store.docs.write(ANCHOR_DOC, { date: istDate(now), at: new Date(now).toISOString(), gift: g.last, nifty: n.last });
    return true;
  }

  /**
   * GIFT Nifty's move since the NSE close: { pct, vs (against what, in words), … }, or null (no Zerodha connection, no GIFT price).
   * First choice: the anchor above. Without one, the NSE Nifty future's close; in the last days before a monthly expiry it is not
   * known whether GIFT still follows the expiring contract or already the next, whose premium is about 0.4% larger, so both
   * answers are weighed by how usual such a gap is.
   * @returns {Promise<GiftGapResult | null>}
   */
  async _giftGap(/** @type {ItemOut} */ gift, /** @type {{ close?: number | null, closeDate?: string }} */ { close = null, closeDate = "" } = {}) {
    if (this.mode() !== "kite" || !gift || !gift.available || !(gift.last > 0)) return null;
    try {
      const now = this.now();
      const today = istDate(now);
      const ist = new Date(now + 5.5 * 3600 * 1000);
      const closedToday = ist.getUTCHours() * 60 + ist.getUTCMinutes() > 930;
      const futs = (await this.derivatives()).filter((/** @type {Shape4} */ x) => x.n === "NIFTY" && x.y === "FUT" && (x.e > today || (x.e === today && !closedToday))).sort((/** @type {Shape4} */ a, /** @type {Shape4} */ b) => (a.e < b.e ? -1 : 1));
      if (!futs.length) return null;
      const keys = futs.slice(0, 2).map((/** @type {Shape4} */ x) => `NFO:${x.s}`);
      const q = await this._call((k) => k.quotes(keys));
      const gapTo = (/** @type {string} */ k) => (q[k] && q[k].last > 0 ? (gift.last / q[k].last - 1) * 100 : null);
      const near = gapTo(keys[0]);
      const r = (/** @type {number} */ x) => Math.round(x * 100) / 100;
      const a = this.store.docs ? this.store.docs.read(ANCHOR_DOC, null) : null;
      if (a && Number(close) > 0 && a.date === closeDate && a.gift > 0 && a.nifty > 0) {
        const pct = ((a.nifty * (gift.last / a.gift)) / Number(close) - 1) * 100;
        // a contract expired that day: GIFT may have moved to the next one overnight, and the new near future then tells
        const rolled = near !== null && Math.abs(pct - near) > 0.2 && Date.parse(futs[0].e) - Date.parse(a.date) > 21 * 86400000;
        if (!rolled) return { pct: r(pct), giftLast: gift.last, futLast: q[keys[0]] ? q[keys[0]].last : null, futName: futs[0].s, expiry: futs[0].e, how: "anchor", vs: `since ${new Date(Date.parse(a.at) + 5.5 * 3600000).toISOString().slice(11, 16)} on ${a.date}, when it stood at ${Number(a.gift).toLocaleString("en-IN")} with the Nifty at ${Number(a.nifty).toLocaleString("en-IN")}, so its premium does not count` };
      }
      if (near === null) return null;
      const base = { giftLast: gift.last, futLast: q[keys[0]].last, futName: futs[0].s, expiry: futs[0].e };
      const next = keys[1] ? gapTo(keys[1]) : null;
      if (next !== null && (Date.parse(futs[0].e) - Date.parse(today)) / 86400000 <= 4) {
        const usual = (/** @type {number} */ x) => Math.exp(-(x * x) / (2 * 0.4 * 0.4)); // the Nifty's opening gaps are about 0.4% wide
        const w = usual(near) / (usual(near) + usual(next) || 1);
        return { ...base, pct: r(w * near + (1 - w) * next), how: "expiry", vs: `weighed between the expiring Nifty future (${r(near)}%) and next month's (${r(next)}%): this close to expiry GIFT may follow either` };
      }
      return { ...base, pct: r(near), how: "future" };
    } catch (_) {
      return null;
    }
  }

  /** The NFO contract list (futures and options), once a day: several megabytes, one download for everyone. */
  /** @returns {Promise<Shape4[]>} */
  async derivatives() {
    if (this.mode() !== "kite") return [];
    const today = istDate(this.now());
    const file = path.join(this.dir, "nfo.json");
    if (!this._nfo) {
      try {
        this._nfo = JSON.parse(fs.readFileSync(file, "utf8"));
      } catch (_) {
        this._nfo = null;
      }
    }
    if (this._nfo && this._nfo.fetchedOn === today) return this._nfo.list;
    if (this._nfoBusy) return this._nfoBusy;
    this._nfoBusy = (async () => {
      try {
        const list = /** @type {Shape4[]} */ (/** @type {unknown} */ (await this._call((k) => k.derivatives())));
        if (list.length < 20) throw new Error("the NFO list looks incomplete");
        this._nfo = { fetchedOn: today, list };
        fs.writeFileSync(file, JSON.stringify(this._nfo));
        return list;
      } catch (err) {
        if (this._nfo) return this._nfo.list; // yesterday's list is nearly all still right
        throw err;
      }
    })().finally(() => {
      this._nfoBusy = null;
    });
    return this._nfoBusy;
  }

  /**
   * The option chain of one stock or index, read (options.js): every strike around the money with
   * price, OI, OI change, volume, IV and delta, and PCR, max pain, the OI walls, fresh writing, build-up,
   * the expected move, skew and a bias with its reasons. From Zerodha quotes on the NFO contracts —
   * read-only. OI change compares with the last reading saved during the previous session.
   */
  async optionChain(/** @type {string} */ symbol, /** @type {{ expiry?: string, strikes?: number }} */ { expiry = "", strikes = 12 } = {}) {
    if (!SYMBOL_RE.test(symbol)) throw new MarketError("That is not a valid symbol.", "invalid");
    if (this.mode() !== "kite") return { available: false, symbol, reason: "The option chain needs the Zerodha connection." };
    const name = OPTION_NAME[symbol] || symbol;
    const spotSym = SPOT_OF[name] || symbol;
    const now = this.now();
    const key = `${name}|${expiry || "near"}|${strikes}`; // 1 Jan 2027: with its width: PCR, max pain and the walls depend on it, and it was whoever asked first
    if (!this._chainAt) this._chainAt = new Map();
    const hit = this._chainAt.get(key);
    if (hit && now - hit.at < (isMarketHours(now) ? 30000 : 600000)) return hit.out;
    const list = await this.derivatives();
    const mine = list.filter((/** @type {Shape4} */ x) => x.n === name);
    const opts = mine.filter((x) => x.y === "CE" || x.y === "PE");
    if (!opts.length) return { available: false, symbol, reason: `${symbol} has no options on NSE — it is not in the F&O list.` };
    const today = istDate(now);
    const ist = new Date(now + 5.5 * 3600 * 1000);
    const closedToday = ist.getUTCHours() * 60 + ist.getUTCMinutes() > 930;
    const expiries = [...new Set(opts.map((x) => x.e))].filter((e) => e > today || (e === today && !closedToday)).sort();
    if (!expiries.length) return { available: false, symbol, reason: "No live option expiry was found." };
    const exp = expiries.includes(expiry) ? expiry : expiries[0];
    const spotQ = (await this.quotes([spotSym])).quotes[spotSym];
    let spot = spotQ && spotQ.last > 0 ? spotQ.last : null;
    if (!spot) {
      // no quote yet (early morning): the last daily close stands in
      try {
        const d = await this.daily(spotSym);
        spot = d.candles.length ? d.candles[d.candles.length - 1].c : null;
      } catch (_) {
        spot = null;
      }
    }
    if (!spot) return { available: false, symbol, reason: `No price for ${spotSym} right now.` };
    const ofExp = opts.filter((x) => x.e === exp);
    const ks = /** @type {number[]} */ ([...new Set(ofExp.map((x) => x.k))]).sort((a, b) => a - b);
    const ai = ks.reduce((b, k, /** @type {number} */ i) => (Math.abs(k - spot) < Math.abs(ks[b] - spot) ? i : b), 0);
    const pick = new Set(ks.slice(Math.max(0, ai - strikes), ai + strikes + 1));
    const legs = ofExp.filter((x) => pick.has(x.k));
    const futs = mine.filter((x) => x.y === "FUT" && (x.e > today || (x.e === today && !closedToday))).sort((a, b) => (a.e < b.e ? -1 : 1));
    const fut = futs.find((x) => x.e === exp) || futs[0] || null;
    const keys = [...legs.map((x) => `NFO:${x.s}`), ...(fut ? [`NFO:${fut.s}`] : [])];
    const raw = await this._call((k) => k.quotes(keys));

    // the saved OI reading of the previous session, and this session's (written at most once a minute)
    const day = sessionDay(now);
    const all = (this.store.docs && this.store.docs.read(OI_DOC, {})) || {};
    let snap = all[`${name}|${exp}`];
    if (!snap || snap.day !== day) {
      // 1 Jan 2027: "since the last session" only from a reading of the last session at its close (from 3 PM on, or later). Whatever
      // had been saved last stood in, days old: an OI that fell today was told as one that rose, and the build-up the other way round
      const good = snap && snap.at && snap.day === prevTradingDay(day) && Date.parse(snap.at) >= Date.parse(`${snap.day}T15:00:00+05:30`);
      snap = { day, at: null, oi: {}, prevDay: good ? snap.day : null, prevAt: good ? snap.at : null, prev: good ? snap.oi : null };
    }
    const prevOi = (/** @type {string} */ ts) => (snap.prev && Number.isFinite(snap.prev[ts]) ? snap.prev[ts] : null);
    /** @type {Record<string, unknown>} */ const nowOi = {};
    for (const x of [...legs, ...(fut ? [fut] : [])]) {
      const q = raw[`NFO:${x.s}`];
      if (q && Number.isFinite(q.oi)) nowOi[x.s] = q.oi;
    }
    if (!snap.at || now - Date.parse(snap.at) > 60000) {
      snap = { ...snap, at: new Date(now).toISOString(), oi: { ...snap.oi, ...nowOi } };
      all[`${name}|${exp}`] = snap;
      // only near expiries are kept
      for (const k of Object.keys(all)) if (String(k.split("|")[1] || "") < today) delete all[k];
      if (this.store.docs) this.store.docs.write(OI_DOC, all);
    }
    const leg = (/** @type {Shape4 | undefined} */ x) => {
      if (!x) return null;
      const q = raw[`NFO:${x.s}`];
      return q ? { last: q.last, prevClose: q.prevClose, oi: q.oi, volume: q.volume, prevOi: prevOi(x.s) } : null;
    };
    const rows = [...pick].map((k) => ({ strike: k, ce: leg(ofExp.find((x) => x.k === k && x.y === "CE")), pe: leg(ofExp.find((x) => x.k === k && x.y === "PE")) }));
    let dayAtrPct = null;
    try {
      const d = await this.daily(spotSym);
      const c = d.candles.slice(-21);
      const rg = c.slice(1).map((b, /** @type {number} */ i) => ((b.h - b.l) / c[i].c) * 100).sort((/** @type {number} */ a, b) => a - b);
      dayAtrPct = rg.length ? rg[Math.floor(rg.length / 2)] : null;
    } catch (_) {
      dayAtrPct = null;
    }
    const fq = fut ? raw[`NFO:${fut.s}`] : null;
    const futPrev = fut && prevOi(fut.s) === null ? await this._futOiAtClose(fut.t, day) : null;
    const chain = buildOptionChain({ spot, future: fq ? { last: fq.last, prevClose: fq.prevClose, oi: fq.oi, prevOi: prevOi(fut.s) ?? futPrev, expiry: fut.e } : null, expiry: exp, now, lot: (legs[0] && legs[0].l) || 1, rows, dayAtrPct, prevOiAt: snap.prevAt });
    const out = { ...chain, symbol, underlying: name, spotSymbol: spotSym, expiries: expiries.slice(0, 6), futureSymbol: fut ? fut.s : null, futureExpiry: fut ? fut.e : null, source: "kite", at: new Date(now).toISOString() };
    if (this._chainAt.size > 60) this._chainAt.clear();
    this._chainAt.set(key, { at: now, out });
    return out;
  }

  /**
   * Every F&O stock's near-month future, quoted in ONE request (the trade setup's build-ups, 23 Nov 2026): the underlying, the
   * contract, its last price, the previous close and the open interest now. Indices are left out. Read-only.
   * @returns {Promise<FuturesBoardResult>}
   */
  async futuresBoard() {
    if (this.mode() !== "kite") return /** @type {FuturesBoardResult} */ (/** @type {unknown} */ ({ available: false, reason: "The futures board needs the Zerodha connection.", rows: [] }));
    const now = this.now();
    const today = istDate(now);
    const list = await this.derivatives();
    /** @type {Map<string, Shape4>} */ const near = new Map();
    for (const x of list) {
      if (x.y !== "FUT" || x.e < today || SPOT_OF[x.n]) continue;
      const cur = near.get(x.n);
      if (!cur || x.e < cur.e) near.set(x.n, x);
    }
    const futs = [...near.values()].sort((a, b) => (a.n < b.n ? -1 : 1));
    if (!futs.length) return /** @type {FuturesBoardResult} */ (/** @type {unknown} */ ({ available: false, reason: "No stock futures were found in the NFO list.", rows: [] }));
    /** @type {Record<string, Quote>} */ const raw = {};
    for (let i = 0; i < futs.length; i += 450) Object.assign(raw, await this._call((k) => k.quotes(futs.slice(i, i + 450).map((x) => `NFO:${x.s}`))));
    const rows = futs.map((x) => {
      const q = raw[`NFO:${x.s}`] || {};
      return { symbol: x.n, future: x.s, token: x.t, expiry: x.e, lot: x.l, last: q.last ?? null, prevClose: q.prevClose ?? null, oi: q.oi ?? null, volume: q.volume ?? null };
    });
    return { available: true, at: new Date(now).toISOString(), expiry: futs[0].e, rows };
  }

  /** A future's open interest at the close of the session before `day`, from its own daily candles: asked once a day; null when not known. */
  async _futOiAtClose(/** @type {number} */ token, /** @type {string} */ day) {
    if (!this._futOi || this._futOi.day !== day) this._futOi = { day, by: new Map() };
    const by = this._futOi.by;
    if (!by.has(token)) {
      try {
        const rows = (await this.futureDaily(token, { days: 12 })).filter((/** @type {HistoricalRow} */ b) => String(b.t).slice(0, 10) === prevTradingDay(day) && isNum(b.oi));
        by.set(token, rows.length ? Number(rows[rows.length - 1].oi) : null);
      } catch (_) {
        return null; // asked again with the next reading
      }
    }
    return by.get(token) ?? null;
  }

  /** One contract's daily candles WITH open interest (futures), the last `days` calendar days. Read-only. */
  async futureDaily(/** @type {number} */ token, /** @type {{ days?: number, continuous?: boolean }} */ { days = 10, continuous = false } = {}) {
    if (this.mode() !== "kite") return [];
    const to = new Date(this.now());
    const from = new Date(this.now() - days * 86400000);
    return this._call((k) => k.historical(token, "day", from, to, { oi: true, ...(continuous ? { continuous: true } : {}) }));
  }
  /** One live contract's 5-minute candles WITH open interest, the last `days` calendar days. Read-only. */
  async futureMinutes(/** @type {number} */ token, /** @type {{ days?: number }} */ { days = 30 } = {}) {
    if (this.mode() !== "kite") return [];
    const rows = await this._call((k) => k.historical(token, "5minute", new Date(this.now() - days * 86400000), new Date(this.now()), { oi: true }));
    return rows.map((/** @type {HistoricalRow} */ b) => ({ ...b, t: String(b.t).replace(" ", "T").replace(/([+-]\d{2})(\d{2})$/, "$1:$2") }));
  }

  /**
   * The NSE forecast from the world (premarket.js): before the open, the expected Nifty gap and the
   * day's lean from GIFT Nifty, the US, Europe, Japan, Singapore, Hong Kong, Korea, China, the rupee,
   * crude, both VIXes, FII flows, the Nifty's option chain and the world brief; in the session, the lean
   * for the rest of the day. `world` is the AI service's world brief when the caller has a fresh one.
   * Overseas indices come from the owner's FMP key when one is saved (`this.global`, global.js).
   */
  async marketForecast(/** @type {{ world?: any }} */ { world = null } = {}) {
    const now = this.now();
    const phase = sessionPhase(now).split("|")[1];
    // a new world brief, a Zerodha login or a new overseas key each start a fresh reading
    const key = `${phase}|${world && world.at ? world.at : ""}|${this.mode()}|${this.global && this.global.configured() ? this.global.status().setAt : ""}|${this.social ? this.social.status().polledAt || "" : ""}`;
    if (this._fcAt && this._fcAt.key === key && now - this._fcAt.at < (phase === "open" ? 30000 : 120000)) return this._fcAt.out;
    let ctx = null;
    try {
      ctx = await this.context();
    } catch (_) {
      ctx = null;
    }
    /** @type {Record<string, ItemOut>} */ const items = {};
    for (const it of (ctx && ctx.items) || []) items[it.id] = it;
    // without a market context (no Nifty quote yet), the overseas-linked prices are read directly
    if (!(ctx && ctx.available) && this.mode() === "kite") {
      try {
        const plan = contextKeys(now);
        const raw = await this._call((k) => k.quotes([plan.gift, plan.vix, ...plan.usdinr, ...plan.crude, ...plan.gold]));
        const pick = (/** @type {unknown} */ keys, /** @type {string} */ id, /** @type {string} */ name) => {
          for (const k of /** @type {string[]} */ (/** @type {any[]} */ ([]).concat(keys))) {
            const q = raw[k];
            if (q && q.last > 0) {
              const chg = Number.isFinite(q.changePct) ? q.changePct : q.prevClose ? ((q.last - q.prevClose) / q.prevClose) * 100 : null;
              items[id] = /** @type {ItemOut} */ (/** @type {unknown} */ ({ id, name, available: true, last: q.last, changePct: chg === null ? null : Math.round(chg * 100) / 100 }));
              return;
            }
          }
        };
        pick(plan.gift, "gift", "GIFT Nifty");
        pick(plan.vix, "vix", "India VIX");
        pick(plan.usdinr, "usdinr", "USD / INR");
        pick(plan.crude, "crude", "Crude oil (MCX)");
        pick(plan.gold, "gold", "Gold (MCX)");
      } catch (_) {
        /* no overseas-linked prices: the forecast works with what it has */
      }
    }
    const n = items.nifty;
    const kite = { gift: items.gift, usdinr: items.usdinr, crude: items.crude, gold: items.gold, vix: items.vix };
    // GIFT Nifty's move since the NSE close, measured against the NSE Nifty future's close (both are
    // near-month Nifty futures, so the usual futures premium cancels out). Its own "change" is measured
    // from its last settlement, which reads 0.00% once it has settled — every weekend.
    let daily = null;
    let dailyOld = true;
    try {
      const d = await this.daily(INDEX_SYMBOL);
      daily = this._inProgress(d) ? d.candles.slice(0, -1) : d.candles;
      dailyOld = Boolean(d.stale);
    } catch (_) {
      daily = null;
    }
    let nifty = null;
    if (n && n.available && Number.isFinite(n.last)) {
      const prev = Number.isFinite(n.changePct) ? n.last / (1 + n.changePct / 100) : n.last;
      // from about 9:08 the quote's last price is the auction's, not the last close: the last session's own candle says it (31 Dec 2026)
      const today = istDate(now);
      const done = phase === "pre" && !dailyOld && now >= Date.parse(`${today}T09:00:00+05:30`) ? (daily || []).filter((/** @type {DayBar} */ c) => c.t < today) : [];
      const close = done.length && String(done[done.length - 1].t).slice(0, 10) === prevTradingDay(today) ? done[done.length - 1].c : n.last;
      nifty = { prevClose: phase === "open" ? prev : close, last: n.last, changePct: n.changePct, daily };
    } else if (daily && daily.length) nifty = { prevClose: daily[daily.length - 1].c, last: daily[daily.length - 1].c, changePct: null, daily };
    const lastBar = daily && daily.length ? daily[daily.length - 1] : null;
    const giftGap = phase !== "open" ? await this._giftGap(kite.gift, { close: nifty ? nifty.prevClose : null, closeDate: lastBar ? String(lastBar.t).slice(0, 10) : "" }) : null;
    let global = null;
    let history = null;
    /** @type {any} what global.js read */ let feed = null;
    if (this.global && this.global.configured()) {
      try {
        feed = await this.global.quotes();
        global = feed.available ? feed.markets : null;
        history = await this.global.history();
      } catch (_) {
        global = null;
      }
    }
    let options = null;
    if (this.mode() === "kite") {
      try {
        options = await this.optionChain(INDEX_SYMBOL);
      } catch (_) {
        options = null;
      }
    }
    const today = istDate(now);
    const nextSession = phase === "pre" ? today : phase === "open" ? null : nextWeekday(today);
    let social = null;
    try {
      social = this.social ? this.social.signal() : null;
    } catch (_) {
      social = null;
    }
    const f = buildMarketForecast(/** @type {Parameters<typeof buildMarketForecast>[0]} */ (/** @type {unknown} */ ({ phase, nifty, kite, tide: ctx && ctx.tide, global, world, options, history, nextSession, social, giftGap, record: this.leanRecord ? this.leanRecord() : null })));
    const out = { ...f, at: new Date(now).toISOString(), feed: this.global ? { configured: this.global.configured(), stale: Boolean(feed && feed.stale), error: feed && (feed.error || (!feed.available && feed.reason)) ? feed.error || feed.reason : "" } : { configured: false } };
    this._fcAt = { key, at: now, out };
    return out;
  }

  /** The market board: top gainers and losers, RSI, VWAP and more for any NSE index (universe.js). */
  async screenerBoard(/** @type {{ period?: string, index?: string }} */ params = {}) {
    if (this.mode() !== "kite") throw new MarketError("The market board needs the Zerodha connection: every price comes from it.", "not_connected", 409);
    const p = Math.round(Number(params.period) || 14);
    if (!(p >= 2 && p <= 50)) throw new MarketError("The RSI period must be between 2 and 50.", "invalid");
    try {
      const index = String(params.index || "nifty50").toLowerCase();
      if (this.indexList && !this.indexList.has(index)) throw new MarketError("Unknown index.", "invalid");
      return await this.universe.board({ period: p, live: isMarketHours(this.now()), index });
    } catch (err) {
      if (err instanceof MarketError || err instanceof KiteError) throw err;
      throw new MarketError(err && err.message ? err.message : "The market board could not be read.", "screener_failed", 502);
    }
  }

  /** Every NSE stock whose RSI is inside the asked range at this moment. */
  async screenerRsi(/** @type {Params} */ params = {}) {
    if (this.mode() !== "kite") throw new MarketError("The screener needs the Zerodha connection: every stock's price comes from it.", "not_connected", 409);
    const n = /** @param {string} [x] */ (x) => (x === undefined || x === null || String(x).trim() === "" ? null : Number(x));
    const min = n(params.min);
    const max = n(params.max);
    if (min === null && max === null) throw new MarketError("Enter an RSI value to search for.", "invalid");
    for (const v of [min, max]) if (v !== null && !(v >= 0 && v <= 100)) throw new MarketError("RSI runs from 0 to 100.", "invalid");
    if (min !== null && max !== null && min > max) throw new MarketError("The lower RSI value is above the upper one.", "invalid");
    const period = n(params.period) === null ? 14 : Math.round(Number(params.period));
    if (!(period >= 2 && period <= 50)) throw new MarketError("The RSI period must be between 2 and 50.", "invalid");
    const pos = /** @param {string} [x] */ (x) => {
      const v = n(x);
      return v !== null && Number.isFinite(v) && v > 0 ? v : 0;
    };
    try {
      return await this.universe.scan({ min, max, period, minPrice: pos(params.minPrice), minTurnover: pos(params.minTurnover), funds: params.funds === "1" || params.funds === true });
    } catch (err) {
      if (err instanceof MarketError || err instanceof KiteError) throw err;
      throw new MarketError(err && err.message ? err.message : "The screener could not run.", "screener_failed", 502);
    }
  }

  /** The custom scanner over the Nifty 500 (market/scanner.js). */
  async screenerCustom(/** @type {{ conditions?: unknown, minTurnover?: unknown, funds?: unknown }} */ body = {}) {
    if (this.mode() !== "kite") throw new MarketError("The scanner needs the Zerodha connection: every stock's price comes from it.", "not_connected", 409);
    try {
      const to = Number(body.minTurnover);
      return await this.universe.customScan({ conditions: body.conditions, minTurnover: Number.isFinite(to) && to > 0 ? to : 0, funds: body.funds === true });
    } catch (err) {
      if (err instanceof MarketError || err instanceof KiteError) throw err;
      throw new MarketError(err && err.message ? err.message : "The scanner could not run.", "invalid", 400);
    }
  }

  /** Saved scans: a name and its conditions (up to 20). */
  scans() {
    const list = this.store.docs.read("market/scans.json", []);
    return { scans: Array.isArray(list) ? list : [] };
  }

  saveScan(/** @type {{ name?: string, conditions?: unknown }} */ { name, conditions } = {}) {
    const S = require("./scanner");
    const clean = String(name || "").trim().slice(0, 60);
    if (!clean) throw new MarketError("Give the scan a name.", "invalid");
    let conds;
    try {
      conds = S.validate(/** @type {Parameters<typeof S.validate>[0]} */ (conditions));
    } catch (err) {
      throw new MarketError(err.message, "invalid");
    }
    const list = this.scans().scans.filter((x) => x.name.toLowerCase() !== clean.toLowerCase());
    if (list.length >= 20) throw new MarketError("You can keep up to 20 scans. Delete one first.", "invalid");
    const scan = { id: `s${this.now().toString(36)}`, name: clean, conditions: conds, savedAt: new Date(this.now()).toISOString() };
    this.store.docs.write("market/scans.json", [scan, ...list]);
    return this.scans();
  }

  removeScan(/** @type {string} */ id) {
    this.store.docs.write("market/scans.json", this.scans().scans.filter((x) => x.id !== String(id)));
    return this.scans();
  }

  /* --------------------------------------------------------- market context */

  /** The market around every stock: Nifty's tide, India VIX, sectors, GIFT Nifty, the rupee, crude, gold. */
  /** @returns {Promise<ContextResult>} */
  context() {
    // pages asking at the same moment share one reading (28 Dec 2026: before, each took its own turn at Zerodha)
    if (this._ctxBusy) return /** @type {Promise<ContextResult>} */ (this._ctxBusy.join());
    const job = shared(() => this._context().finally(() => (this._ctxBusy = null)));
    this._ctxBusy = job;
    return /** @type {Promise<ContextResult>} */ (job.promise);
  }

  /** @returns {Promise<ContextResult>} */
  async _context() {
    const mode = this.mode();
    if (mode !== "kite") return /** @type {ContextResult} */ (/** @type {unknown} */ ({ available: false, reason: mode === "demo" ? "Demo mode has no market feed." : "Zerodha is not connected.", items: [], sectors: [], notes: [] }));
    const now = this.now();
    const streaming = Boolean(this.ticker && this.ticker.isLive());
    // one request covers every instrument; while ticks stream, the indices stay fresh without it
    const ttl = streaming ? 15000 : 6000;
    let stale = false;
    if (!this._ctx || now - this._ctx.at >= ttl) {
      const plan = /** @type {ContextPlan} */ (contextKeys(now));
      try {
        const raw = await this._call((k) => k.quotes(plan.keys));
        /** @type {{ today: DayBar[], prior: DayBar[] }} */ let bars = { today: [], prior: [] };
        if (isMarketHours(now)) {
          try {
            bars = await this._recentBars(INDEX_SYMBOL);
          } catch (_) {
            /* the tide is then read without the 5-minute trend */
          }
        }
        this._ctx = { at: now, plan, raw, bars };
      } catch (err) {
        // a failed refresh serves the last reading for up to two minutes, marked as such
        if (!this._ctx || now - this._ctx.at >= 120000) throw err;
        stale = true;
      }
    }
    const { plan, raw, bars } = this._ctx;
    const quotes = /** @type {Record<string, any>} */ ({ ...raw });
    for (const it of plan.streamable) {
      const t = this._liveQuote(it.symbol);
      if (t) quotes[it.key] = /** @type {Quote} */ ({ ...(quotes[it.key] || {}), ...t });
    }
    // 28 Nov 2026 (the owner: "live, in sync with Kite, without any delay"): GIFT Nifty, USD/INR, crude and gold stream too.
    // Their contracts are read by exchange key; the quote carries each one's token, which the live stream follows under a short
    // name ("GIFT NIFTY", "USDINR FUT", "CRUDE FUT", "GOLD FUT"). The page's chips then move tick by tick like the indices.
    /** @type {Record<string, { token: number, key: string }>} */ const world = {};
    const pick = (/** @type {string} */ alias, /** @type {string[]} */ keys) => {
      const f = keys.length === 1 ? (raw[keys[0]] ? { key: keys[0], ...raw[keys[0]] } : null) : contextFront(/** @type {Parameters<typeof contextFront>[0]} */ (raw), keys);
      if (f && f.token) world[alias] = { token: f.token, key: f.key };
    };
    pick("GIFT NIFTY", plan.gift ? [plan.gift] : []);
    pick("USDINR FUT", plan.usdinr || []);
    pick("CRUDE FUT", plan.crude || []);
    pick("GOLD FUT", plan.gold || []);
    this._worldTokens = new Map(Object.entries(world).map(([a, w]) => [a, w.token]));
    for (const [alias, w] of Object.entries(world)) {
      const t = this._liveQuote(alias);
      if (t) quotes[w.key] = /** @type {Quote} */ ({ ...(quotes[w.key] || {}), ...t });
    }
    const data = /** @type {ContextResult} */ (buildMarketContext(/** @type {Parameters<typeof buildMarketContext>[0]} */ (/** @type {unknown} */ ({ quotes, plan, niftyBars: bars.today, priorBars: bars.prior, nowMs: now }))));
    /** @type {Record<string, string>} */ const aliasOf = { gift: "GIFT NIFTY", usdinr: "USDINR FUT", crude: "CRUDE FUT", gold: "GOLD FUT" };
    for (const it of data.items || []) if (aliasOf[it.id] && world[aliasOf[it.id]] && !it.symbol) it.symbol = aliasOf[it.id];
    data.world = this.worldProvider ? this.worldProvider() : null;
    data.streaming = streaming;
    if (stale) {
      data.stale = true;
      data.at = new Date(this._ctx.at).toISOString();
    }
    return data;
  }

  /* --------------------------------------------------------------- analysis */

  /**
   * 11 Dec 2026: the daily bars every page scores (Desk, Watchlist, scan): the saved history with today's bar at the live
   * price. `quote` may be given (the Watchlist has one already); otherwise the streamed tick and the last polled quote are
   * used, both already in memory, so this asks Zerodha for nothing beyond daily().
   * @param {string} symbol
   * @param {Quote | null} [quote]
   * @returns {Promise<DailyResult>}
   */
  async dailyScored(symbol, quote) {
    const d = await this.daily(symbol);
    if (d.source !== "kite") return d;
    // one bar to score per stock per minute (scoreQuote below): asked for only when this minute's is not yet kept
    const kept = this._scoreKept(symbol);
    const q = kept || this.scoreQuote(symbol, quote === undefined ? /** @type {Quote | null} */ (await this._quoteNow(symbol)) : quote);
    return { ...d, candles: /** @type {DayBar[]} */ (withToday(d.candles, q, istDate(this.now()))) };
  }

  /**
   * 11 Dec 2026 (the owner: "in both these screens the score should be correct and similar"): ONE READING A MINUTE, THE SAME
   * FOR EVERY PAGE. The daily score is worked out on today's bar at the live price, and each page used to take that price at
   * its own moment (the Desk on its minute, the Watchlist on its own), so near a line (an average, a breakout level) the two
   * could show different scores for up to a minute. Now the quote that moves today's bar is kept per stock for the minute
   * (IST clock minutes): whoever asks first in a minute sets it, and the Desk, the Watchlist, the screener, the Advisor and
   * the live call's daily context all score that same bar until the next minute begins. The live price, the live call's own
   * tape and every order path are untouched: they keep reading each tick.
   */
  scoreQuote(/** @type {string} */ symbol, /** @type {Quote | null} */ quote) {
    const kept = this._scoreKept(symbol);
    if (kept) return kept;
    if (!quote) return null;
    if (!this._scoreQ) this._scoreQ = new Map();
    const slot = Math.floor(this.now() / SCORE_SLOT_MS);
    if (this._scoreQ.size > 900) {
      // earlier minutes' quotes go first, so this minute's reading is never dropped half-way through it
      for (const [k, v] of this._scoreQ) if (v.slot !== slot) this._scoreQ.delete(k);
      if (this._scoreQ.size > 900) this._scoreQ.clear();
    }
    this._scoreQ.set(symbol, { slot, quote });
    return quote;
  }

  _scoreKept(/** @type {string} */ symbol) {
    const hit = this._scoreQ ? this._scoreQ.get(symbol) : null;
    return hit && hit.slot === Math.floor(this.now() / SCORE_SLOT_MS) ? hit.quote : null;
  }

  /** The newest live intraday call made for a stock by anyone (the Desk polls it every few seconds): { at, day } or null. */
  liveDay(/** @type {string} */ symbol) {
    return (this._dayAt && this._dayAt.get(symbol)) || null;
  }

  /** When the minute's reading was set and when the next begins (the Desk reads again just after). */
  scoreClock() {
    const now = this.now();
    const from = Math.floor(now / SCORE_SLOT_MS) * SCORE_SLOT_MS;
    return { everyMs: SCORE_SLOT_MS, from: new Date(from).toISOString(), nextInMs: from + SCORE_SLOT_MS - now };
  }

  /**
   * 11 Dec 2026 (the owner: "make sure in both these screens the score should be correct and similar"): the quote that moves
   * today's bar is no longer a matter of luck. Before, the Desk used a quote only when one happened to be in memory (polled in
   * the last minute, or streaming); after the close that was often not so, and the Desk scored the saved bar (a snapshot up
   * to 3 hours old: an afternoon price and a part of the day's volume) while the Watchlist, which always has a quote, scored
   * the day's last price and full volume. Now a quote is asked for when none is in memory (one light request, shared with
   * every other reader for 2.5 seconds), so both pages score the same bar at any hour. Never fatal: without a quote the
   * saved bars are scored as they are.
   */
  async _quoteNow(/** @type {string} */ symbol) {
    const q = this._todayQuote(symbol);
    if (q || this.mode() !== "kite") return q;
    try {
      return (await this.quotes([symbol])).quotes[symbol] || null;
    } catch (_) {
      return null;
    }
  }

  /**
   * The benchmark with today's bar at the live index value, by the same rule as a stock's (11 Dec 2026). The score's "vs the
   * index, 3 months" part (15 of its 100 points) is only counted when the index has a bar for the stock's last day: with the
   * stock's bar moved to today and the index's saved bars a few minutes or hours behind, that part dropped out on one page
   * and not on another. Never fatal: without the index the factor is dropped, as before.
   * @returns {Promise<{ name: string, candles: DayBar[] } | null>}
   */
  async indexScored() {
    try {
      if (this.mode() !== "kite") return await this.index();
      const d = await this.dailyScored(INDEX_SYMBOL);
      return { name: INDEX_SYMBOL, candles: d.candles };
    } catch (_) {
      return this.index();
    }
  }

  /** The newest quote already in memory for a stock (polled in the last minute, with the streamed tick on top), or null. */
  _todayQuote(/** @type {string} */ symbol) {
    const hit = this._quoteAt && this._quoteAt.get(symbol);
    const polled = hit && hit.q && this.now() - hit.at < 60000 ? hit.q : null;
    const tick = this._liveQuote(symbol);
    return polled || tick ? { ...(polled || {}), ...(tick || {}) } : null;
  }

  async analysis(/** @type {string} */ symbol, /** @type {{ chartBars?: string | number }} */ { chartBars = 260 } = {}) {
    const d = await this.dailyScored(symbol);
    const index = symbol === INDEX_SYMBOL ? null : await this.indexScored();
    const inProgress = this._inProgress(d);
    const a = analyze(d.candles, { index, inProgress, chartBars: Math.max(60, Math.min(520, Number(chartBars) || 260)) });
    return {
      symbol,
      source: d.source,
      fetchedAt: d.fetchedAt,
      stale: d.stale,
      staleReason: d.staleReason,
      barInProgress: inProgress && a.enoughData,
      // 11 Dec 2026: the minute this reading belongs to; the Desk reads again just after the next one begins
      reading: this.scoreClock(),
      ...a,
    };
  }

  /** During market hours the newest daily bar is today's and is still changing. */
  _inProgress(/** @type {DailyScoredOut | DailyOut} */ d) {
    const n = d.candles.length;
    return d.source === "kite" && n > 0 && d.candles[n - 1].t === istDate(this.now()) && isMarketHours(this.now());
  }

  /**
   * Recent 5-minute bars, split into today's and the days before (those only warm up
   * the intraday averages). Shared for 20 seconds between everything that asks.
   */
  async _recentBars(/** @type {string} */ symbol) {
    const now = this.now();
    const today = istDate(now);
    const hit = this._barsAt.get(symbol);
    // 20 seconds while prices are moving; ten minutes once the day's tape is final
    // … and never past the end of the bar that was forming when they were read (session.js sameBar)
    if (hit && hit.day === today && (isMarketHours(now) ? now - hit.at < 20000 && sameBar(hit.at, now) : now - hit.at < 600000)) return hit;
    return this._oneRead(`5|${symbol}`, now, 300000, () => this._sturdy(() => this._readRecentBars(symbol, now, today), hit, today, 300000));
  }

  async _readRecentBars(/** @type {string} */ symbol, /** @type {number} */ now, /** @type {string} */ today) {
    const it = await this._instrument(symbol);
    /** @type {DayBar[]} */ const bars = await this._call((k) => k.historical(it.t, "5minute", new Date(now - 6 * DAY), new Date(now)));
    const rec = { at: now, day: today, today: bars.filter((/** @type {{ t: string | number }} */ b) => String(b.t).slice(0, 10) === today), prior: bars.filter((/** @type {{ t: string | number }} */ b) => String(b.t).slice(0, 10) < today).slice(-150) };
    if (this._barsAt.size > 200) this._barsAt.clear();
    this._barsAt.set(symbol, rec);
    return rec;
  }

  async _todayBars(/** @type {string} */ symbol) {
    return (await this._recentBars(symbol)).today;
  }

  /**
   * The verdict for the stock open on the Desk, with the futures' and options' open interest on its picture. The chain is read behind it, at
   * most every two minutes a stock, and never waited for: the first answer comes without it, the next with it. Other callers use verdict().
   */
  async deskVerdict(/** @type {string} */ symbol) {
    const v = await this.verdict(symbol);
    if (!v.picture || symbol === INDEX_SYMBOL) return v;
    if (!this._deskChain) this._deskChain = new Map();
    const hit = this._deskChain.get(symbol);
    const now = this.now();
    if (!hit || (!hit.busy && now - hit.at > (isMarketHours(now) ? 120000 : 1800000))) {
      if (this._deskChain.size > 60) this._deskChain.clear();
      const e = { at: now, busy: true, chain: hit ? hit.chain : null };
      this._deskChain.set(symbol, e);
      this.optionChain(symbol)
        .then((c) => (e.chain = c), () => {})
        .then(() => (e.busy = false));
    }
    const c = hit && hit.chain;
    // an old reading is not shown as now's
    return c && c.available && now - Date.parse(c.at) < (isMarketHours(now) ? 6 * 60000 : 24 * 3600000) ? withOptions(v, c) : v;
  }

  /**
   * The desk verdict for one symbol: direction, conviction, plans and every level.
   * Built from whatever is available — a missing live quote or missing intraday
   * bars weakens the reading and is stated, it never breaks it.
   */
  async verdict(/** @type {string} */ symbol) {
    // what the reading needs further down is asked for now, beside the daily bars instead of after them (28 Dec 2026)
    if (this.mode() === "kite") {
      this.quotes([symbol, INDEX_SYMBOL]).catch(() => {});
      this.index().catch(() => {});
      if (isMarketHours(this.now())) for (const ask of [this._recentBars(symbol), this.context(), this._minuteBars(symbol)]) ask.catch(() => {});
    }
    // 11 Dec 2026: the same daily bars as the Desk's analysis and the Watchlist (today's bar at the live price)
    const d = await this.dailyScored(symbol);
    const mode = this.mode();
    const index = symbol === INDEX_SYMBOL ? null : await this.indexScored();
    const inProgress = this._inProgress(d);
    // the daily analysis only changes when the daily bars do; the verdict is polled every few seconds
    const lastBar = d.candles[d.candles.length - 1];
    const idxBar = index && index.candles.length ? index.candles[index.candles.length - 1] : null;
    const key = `${d.fetchedAt}|${d.candles.length}|${lastBar ? `${lastBar.c}|${lastBar.h}|${lastBar.l}|${lastBar.v}` : ""}|${inProgress}|${index ? `${index.candles.length}|${idxBar ? idxBar.c : ""}` : 0}`;
    let cached = this._analysisAt.get(symbol);
    if (!cached || cached.key !== key) {
      cached = { key, a: analyze(d.candles, { index, inProgress, chartBars: 1 }) };
      if (this._analysisAt.size > 60) this._analysisAt.clear();
      this._analysisAt.set(symbol, cached);
    }
    const a = cached.a;

    let quote = null;
    let quoteNote = "";
    if (mode !== "none") {
      try {
        quote = (await this.quotes([symbol])).quotes[symbol] || null;
        if (!quote) quoteNote = "The exchange returned no quote for this symbol.";
      } catch (err) {
        quoteNote = `Live quote unavailable (${err.message}).`;
      }
    } else quoteNote = "Zerodha is not connected, so there is no live quote.";

    let bars = null;
    /** @type {DayBar[]} */ let prior = [];
    let barsNote = "";
    /** @type {LiveTape | null} */ let tape = null;
    if (mode === "kite") {
      try {
        const rec = await this._recentBars(symbol);
        prior = rec.prior;
        // the live call only reads today's bars while the market is open…
        if (isMarketHours(this.now())) bars = rec.today;
        // …but the intraday chart shows the latest session at any hour
        const lastDate = rec.prior.length ? String(rec.prior[rec.prior.length - 1].t).slice(0, 10) : "";
        const shown = rec.today.length ? rec.today : rec.prior.filter((/** @type {DayBar} */ b) => String(b.t).slice(0, 10) === lastDate);
        tape = /** @type {LiveTape | null} */ (buildTape(shown, { prevClose: rec.today.length && quote ? quote.prevClose : null }));
        if (tape) {
          tape.today = rec.today.length > 0;
          tape.step = 5;
          tape.forming = tape.today && this._forming(shown, 5);
        }
      } catch (err) {
        barsNote = `Intraday bars unavailable (${err.message}).`; // the verdict says so instead of failing
      }
    }

    // the market around it: Nifty's tide, India VIX, and the latest world brief if there is one
    /** @type {{ tide?: any, nifty?: any, vix?: any, world?: any } | null} */ let market = null;
    if (mode === "kite" && symbol !== INDEX_SYMBOL) {
      try {
        const c = await this.context();
        if (c.available) market = { tide: c.tide, nifty: c.nifty, vix: c.vix, world: c.world || null };
      } catch (_) {
        market = null; // the call is then made on the stock's own tape alone
      }
    }

    // the 1-minute tape, for the fastest read of all — the call still stands without it
    let fast = null;
    if (mode === "kite" && bars && bars.length) {
      try {
        const rec = await this._minuteBars(symbol);
        if (rec.today) fast = fastRead(rec.bars, { last: quote ? quote.last : null, nowMs: this.now() });
      } catch (_) {
        fast = null;
      }
    }

    const v = /** @type {BuiltVerdict} */ (buildVerdict(/** @type {Parameters<typeof buildVerdict>[0]} */ (/** @type {unknown} */ ({ trust: this.callTrust ? this.callTrust() : undefined, touchScale: this.touchScale ? this.touchScale() : 1, sureScale: this.sureScale ? this.sureScale() : 1, raceTable: this.raceTable ? this.raceTable() : undefined, analysis: a, candles: d.candles, quote, symbol, intradayBars: bars, priorBars: prior, inProgress, stale: d.stale, nowMs: this.now(), market, micro: mode === "kite" ? this._tapeNow(symbol) : null, fast }))));
    if (v.available && mode !== "kite") {
      v.picture = /** @type {any} */ (null); // a picture of made-up prices would say nothing
      v.ladder = /** @type {NonNullable<typeof v.ladder>} */ (v.ladder).map(({ chance, ...r }) => r);
    }
    // 1 Jan 2027: how often a level of this kind held, beside the level (the Live Board had it, the Desk's ladder did not)
    if (v.available && mode === "kite" && this.levelHold && v.ladder) {
      const hold = this.levelHold;
      v.ladder = /** @type {NonNullable<typeof v.ladder>} */ (v.ladder.map((r) => {
        const src = LEVEL_SOURCE[r.label];
        const h = src ? hold(symbol, [src]) : null;
        return h && typeof h.pct === "number" ? { ...r, held: { pct: h.pct, n: h.n, own: h.scope === "this stock" } } : r;
      }));
    }
    if (v.available && mode !== "kite") v.day = { available: false, reason: mode === "demo" ? "Demo prices have no live tape. Connect Zerodha for the live intraday call." : "Zerodha is not connected, so there is no live tape to read.", session: v.day.session };
    else if (v.available && !v.day.available && barsNote) v.day.reason = barsNote;
    // 11 Dec 2026: the newest live call of each stock is kept for a short while, so a page that shows it for many stocks (the
    // Watchlist) shows the very call the Desk just made for the stock it has open, not its own from up to a minute before.
    if (v.available && v.day) {
      if (!this._dayAt) this._dayAt = new Map();
      if (this._dayAt.size > 300) this._dayAt.clear();
      this._dayAt.set(symbol, { at: this.now(), day: v.day });
    }
    return {
      symbol,
      source: d.source,
      fetchedAt: d.fetchedAt,
      stale: d.stale,
      staleReason: d.staleReason,
      at: new Date(this.now()).toISOString(),
      marketHours: isMarketHours(this.now()),
      quoteLive: mode === "kite" && Boolean(quote),
      quoteNote,
      streaming: Boolean(quote && quote.streamed),
      tape,
      ...v,
    };
  }

  async backtest(/** @type {string} */ symbol, /** @type {string} */ strategyId, /** @type {{ costPct?: string }} */ { costPct } = {}) {
    const strategy = byId(strategyId);
    if (!strategy) throw new MarketError("Unknown strategy.", "invalid");
    const d = await this.daily(symbol);
    const cost = Number.isFinite(Number(costPct)) ? Math.max(0, Math.min(5, Number(costPct))) : 0.3;
    const r = runBacktest(d.candles, strategy, { costPct: cost });
    // thin the equity curve for the wire: at most ~400 points
    const step = Math.max(1, Math.ceil(r.equity.length / 400));
    const equity = r.equity.filter((_, i) => i % step === 0 || i === r.equity.length - 1).map((p) => ({ t: p.t, v: Math.round(p.v * 10000) / 10000 }));
    return { symbol, source: d.source, stale: d.stale, strategy: { id: strategy.id, name: strategy.name }, costPct: cost, stats: r.stats, open: r.open, trades: r.trades.slice(-200), equity };
  }

  /** Every strategy on one symbol, side by side. */
  async backtestAll(/** @type {string} */ symbol, /** @type {{ costPct?: number | string | null }} */ { costPct } = {}) {
    const d = await this.daily(symbol);
    const cost = Number.isFinite(Number(costPct)) ? Math.max(0, Math.min(5, Number(costPct))) : 0.3;
    const ctx = buildContext(d.candles);
    return {
      symbol,
      source: d.source,
      costPct: cost,
      rows: STRATEGIES.map((s) => {
        const r = runBacktest(d.candles, s, { costPct: cost, ctx });
        return { id: s.id, name: s.name, style: s.style, stats: r.stats, open: Boolean(r.open) };
      }),
    };
  }

  /** One-line reading for every watchlist symbol. A failing symbol never sinks the rest. */
  /* ------------------------------------------------------ behaviour memory */

  /**
   * How a stock has behaved over the past year of daily bars (server/market/profile.js),
   * kept in the database ("market/behaviour.json"): the profile, rebuilt at most once a day,
   * plus one snapshot per day so the record of the stock's behaviour grows over time.
   * Additional to every existing reading — nothing else changes because of it.
   */
  async behaviour(/** @type {string} */ symbol, /** @type {{ refresh?: boolean }} */ { refresh = false } = {}) {
    const docs = this.store.docs;
    const today = istDate(this.now());
    const kept = ((docs && peek(docs, "market/behaviour.json", {})) || {})[symbol];
    const hit = kept && structuredClone(kept); // this stock's only
    if (hit && !refresh && hit.builtOn === today && !profileOld(hit, this.now())) return hit;
    const d = await this.daily(symbol);
    const forming = isMarketHours(this.now()) && d.candles.length && d.candles[d.candles.length - 1].t === today;
    const bars = forming ? d.candles.slice(0, -1) : d.candles; // habits are measured on finished sessions
    const p = /** @type {Required<ReturnType<typeof buildProfile>>} */ (buildProfile(symbol, bars.slice(-520)));
    const history = (hit && Array.isArray(hit.history) ? hit.history : []).filter((/** @type {HistoryRow} */ h) => h.d !== today);
    if (p.available) {
      history.push({ d: today, asOf: p.asOf, c: p.price.last, trend: p.trend.now, pos52Pct: p.price.pos52Pct, atrPct: p.volatility.atrPct, volRatio: p.volume.ratioNow, structure: p.structure.pattern });
    }
    const rec = { ...p, source: d.source, builtAt: new Date(this.now()).toISOString(), builtOn: today, history: history.slice(-250) };
    if (docs) {
      const all = docs.read("market/behaviour.json", {}) || {};
      all[symbol] = rec;
      const keys = Object.keys(all);
      if (keys.length > 80) keys.sort((a, b) => (all[a].builtAt < all[b].builtAt ? -1 : 1)).slice(0, keys.length - 80).forEach((k) => delete all[k]);
      docs.write("market/behaviour.json", all);
    }
    return rec;
  }

  /** The stored profiles in short form, for a list. */
  behaviourList() {
    const all = (this.store.docs && peek(this.store.docs, "market/behaviour.json", {})) || {};
    return Object.values(all)
      .filter((r) => r && r.available)
      .map((r) => ({ symbol: r.symbol, builtAt: r.builtAt, asOf: r.asOf, trend: r.trend.now, structure: r.structure.pattern, pos52Pct: r.price.pos52Pct, atrPct: r.volatility.atrPct, regime: r.volatility.regime, snapshots: (r.history || []).length }));
  }

  /** Learn (or refresh) every watchlist stock, one after another. */
  async learnWatchlist(/** @type {{ refresh?: boolean }} */ { refresh = true } = {}) {
    /** @type {{ symbol: string, ok: boolean, reason: string }[]} */ const out = [];
    for (const s of this.watchlist()) {
      try {
        const r = await this.behaviour(s, { refresh });
        out.push({ symbol: s, ok: Boolean(r.available), reason: r.available ? "" : r.reason });
      } catch (err) {
        out.push({ symbol: s, ok: false, reason: err.message });
      }
    }
    return { learned: out };
  }

  /** Once a day, while the desk is in use: bring stale watchlist profiles up to date in the background. */
  _learnStale() {
    const today = istDate(this.now());
    if (this._learnedOn === today || this._learning) return;
    this._learning = this.learnWatchlist({ refresh: false })
      .then(() => {
        this._learnedOn = today;
      })
      .catch(() => {})
      .finally(() => {
        this._learning = null;
      });
  }

  /**
   * The watchlist stocks whose stored behaviour profile is not from today; none while a refresh is already running.
   * Read by the supervisor's "behaviour" duty (server/app.js). Since 29 Nov 2026 no page calls scan() any more, so the
   * once-a-day refresh above had stopped; the duty brings it back with no page open (added 4 Dec 2026).
   */
  behaviourStale() {
    if (this._learning) return [];
    const today = istDate(this.now());
    const all = (this.store.docs && peek(this.store.docs, "market/behaviour.json", {})) || {};
    return this.watchlist().filter((/** @type {string} */ s) => !all[s] || all[s].builtOn !== today || profileOld(all[s], this.now()));
  }

  /** The same refresh as _learnStale, but one that can be awaited (for the supervisor). It shares its lock, so the two never overlap. */
  refreshBehaviour() {
    if (this._learning) return this._learning;
    const today = istDate(this.now());
    this._learning = this.learnWatchlist({ refresh: false })
      .then((/** @type {{ learned: { symbol: string, ok: boolean, reason: string }[] }} */ r) => {
        this._learnedOn = today;
        return r;
      })
      .finally(() => {
        this._learning = null;
      });
    return this._learning;
  }

  /* ---------------------------------------------------------- measured odds */

  /**
   * The measured odds for one stock (server/market/edge.js): what followed the past days most
   * like today, and how the same favourable calls did when each was made with earlier data
   * only. Built from completed daily bars — today's forming bar is left out, and only its
   * open is used, for the day reading. Kept in the database ("market/edge.json"), good for
   * one part of the trading day. Additional to every other reading; nothing else changes.
   */
  edge(/** @type {string} */ symbol, /** @type {{ refresh?: boolean }} */ { refresh = false } = {}) {
    if (!this._edgeBusy) this._edgeBusy = new Map();
    const hit = this._edgeBusy.get(symbol);
    if (hit) return hit.join();
    const job = shared(() => this._edge(symbol, refresh).finally(() => /** @type {Map<string, SharedOut>} */ (this._edgeBusy).delete(symbol)));
    this._edgeBusy.set(symbol, job);
    return job.promise;
  }

  async _edge(/** @type {string} */ symbol, /** @type {boolean} */ refresh) {
    if (!SYMBOL_RE.test(symbol)) throw new MarketError("That is not a valid symbol.", "invalid");
    const docs = this.store.docs;
    const now = this.now();
    const phase = sessionPhase(now);
    const kept = ((docs && peek(docs, EDGE_DOC, {})) || {})[symbol];
    const saved = kept && structuredClone(kept); // this stock's only
    // during the session a reading made before the open was known is redone once it is
    const awaitsOpen = saved && phase.endsWith("|open") && saved.available && saved.kinds.day.preOpen && now - Date.parse(saved.builtAt) > 120000;
    if (saved && !refresh && saved.phase === phase && !awaitsOpen) return E.atPrice(saved, this._priceNow(symbol));

    const d = await this.daily(symbol);
    let bars = d.candles;
    let forming = null;
    if (this._inProgress(d)) {
      forming = bars[bars.length - 1];
      bars = bars.slice(0, -1);
    }
    const head = { symbol, source: d.source, stale: Boolean(d.stale), phase, builtAt: new Date(now).toISOString() };
    let rec;
    if (bars.length < E.WARMUP + 40) {
      rec = { ...head, available: false, reason: `Measured odds need more than a year of daily bars; ${symbol} has ${bars.length}.` };
    } else {
      const model = await this._edgeModel(symbol, bars);
      const tick = this._liveQuote(symbol);
      const last = tick && isNum(tick.last) ? tick.last : forming ? forming.c : null;
      const report = E.read(model, { open: forming ? forming.o : null, last });
      rec = { ...head, ...report, last: isNum(last) ? Math.round(last * 100) / 100 : null };
      // the knowledge base's checks on the same stock's completed sessions (market/situation.js): context
      // shown beside the measured odds, never part of them
      rec.knowledge = /** @type {typeof rec.knowledge} */ (/** @type {unknown} */ (this._edgeKnowledge(bars)));
      if (d.source === "kite") this._trackSignals(symbol, model, /** @type {Parameters<MarketService["_trackSignals"]>[2]} */ (/** @type {unknown} */ (rec)));
    }
    if (docs) {
      const all = docs.read(EDGE_DOC, {}) || {}; // read again: other stocks were written while this one was computed
      all[symbol] = rec;
      const keys = Object.keys(all);
      if (keys.length > 80) keys.sort((a, b) => (all[a].builtAt < all[b].builtAt ? -1 : 1)).slice(0, keys.length - 80).forEach((k) => delete all[k]);
      docs.write(EDGE_DOC, all);
    }
    return rec;
  }

  /** What the knowledge base says about a stock's completed daily sessions, for the Advisor (null when it cannot say). */
  _edgeKnowledge(/** @type {DayBar[]} */ bars) {
    try {
      const df = require("./picks").dailyFeatures(bars);
      if (!df) return null;
      const KC = require("./situation");
      return KC.brief(KC.check(/** @type {Parameters<typeof KC.check>[0]} */ (/** @type {unknown} */ (KC.fromPick(df, null, { live: false })))), { limit: 6 });
    } catch (_) {
      return null; // the knowledge base never stops a reading of the odds
    }
  }

  /** The learned model for a stock, kept in memory while its history is unchanged. */
  async _edgeModel(/** @type {string} */ symbol, /** @type {DayBar[]} */ bars) {
    if (!this._edgeModels) this._edgeModels = new Map();
    const lastBar = bars[bars.length - 1];
    const key = `${bars.length}|${bars[0].t}|${lastBar.t}|${lastBar.c}`;
    const hit = this._edgeModels.get(symbol);
    if (hit && hit.key === key) return hit.model;
    const index = symbol === INDEX_SYMBOL ? null : await this.index();
    const model = await E.buildModelAsync(bars, index ? index.candles : null);
    if (this._edgeModels.size >= 60) this._edgeModels.delete(this._edgeModels.keys().next().value);
    this._edgeModels.set(symbol, { key, model });
    return model;
  }

  _signalList() {
    const a = this.store.docs && this.store.docs.read(SIGNAL_DOC, []);
    return Array.isArray(a) ? a : [];
  }

  /**
   * The forward record. Every favourable reading is written down once, on the day it is made,
   * before anyone knows how it ends; later it is scored against the real bars by the same
   * rules the engine learned from. Unlike a backtest, this cannot be flattered by hindsight.
   * A swing reading is not logged again while an earlier one for that stock and side is open.
   */
  _trackSignals(/** @type {string} */ symbol, /** @type {ModelAsyncOut} */ model, /** @type {Rec2} */ rec) {
    const docs = this.store.docs;
    if (!docs) return;
    const list = this._signalList();
    const P = model.P;
    const nowIso = new Date(this.now()).toISOString();
    let changed = false;
    for (const s of list) {
      if (s.symbol !== symbol || isNum(s.r)) continue;
      const i = P.dates.lastIndexOf(s.asOf);
      if (i < 0) continue;
      const x = E.outcome(E.KINDS[/** @type {"swing" | "day"} */ (s.kind)], s.side, P.o, P.h, P.l, P.c, P.n, i, P.atr[i]);
      if (!isNum(x.r)) continue;
      Object.assign(s, { r: Math.round(x.r * 100) / 100, exitDate: P.dates[x.exit], how: HOW[x.how], scoredAt: nowIso });
      changed = true;
    }
    if (rec.available) {
      for (const kind of Object.keys(E.KINDS)) {
        const k = rec.kinds[/** @type {"swing" | "day"} */ (kind)];
        if (E.KINDS[/** @type {"swing" | "day"} */ (kind)].usesGap && k.preOpen) continue; // the day reading is logged once its open is known
        for (const side of E.SIDES) {
          const x = k[/** @type {"long" | "short"} */ (side)];
          if (!x.grade) continue;
          const id = `${symbol}|${kind}|${side}|${rec.asOf}`;
          if (list.some((s) => s.id === id)) continue;
          if (kind === "swing" && list.some((s) => s.symbol === symbol && s.kind === kind && s.side === side && !isNum(s.r))) continue;
          list.unshift({ id, at: nowIso, symbol, kind, side, asOf: rec.asOf, grade: x.grade, n: /** @type {Live} */ (x.live).n, winPct: /** @type {Live} */ (x.live).winPct, expR: /** @type {Live} */ (x.live).expR, entryRef: x.plan ? x.plan.entryRef : null, stop: x.plan ? x.plan.stop : null, target: x.plan ? x.plan.target : null });
          changed = true;
        }
      }
    }
    if (changed) docs.write(SIGNAL_DOC, list.slice(0, SIGNAL_KEEP));
  }

  /** The forward record: what was called, and how the calls whose outcome is known turned out. */
  signals(/** @type {{ symbol?: string }} */ { symbol = "" } = {}) {
    const all = this._signalList();
    const mine = symbol ? all.filter((s) => s.symbol === symbol) : all;
    /** @type {Record<string, Group>} */ const groups = {};
    const add = (/** @type {string} */ key, /** @type {ReadRow} */ s) => {
      const g = groups[key] || (groups[key] = { key, calls: 0, open: 0, scored: 0, wins: 0, sum: 0, sq: 0 });
      g.calls += 1;
      if (!isNum(s.r)) {
        g.open += 1;
        return;
      }
      g.scored += 1;
      if (s.r > 0) g.wins += 1;
      g.sum += s.r;
      g.sq += s.r * s.r;
    };
    for (const s of mine) {
      add(`grade ${s.grade}`, s);
      add(`${s.kind} ${s.side}`, s);
      add("all", s);
    }
    const summary = Object.values(groups).map((g) => {
      const mean = g.scored ? g.sum / g.scored : null;
      const sd = g.scored > 1 ? Math.sqrt(Math.max(0, g.sq / g.scored - Number(mean) * Number(mean)) * (g.scored / (g.scored - 1))) : 0;
      return { key: g.key, calls: g.calls, open: g.open, scored: g.scored, winPct: g.scored ? Math.round((g.wins / g.scored) * 1000) / 10 : null, expR: g.scored ? Math.round(Number(mean) * 100) / 100 : null, t: sd > 0 ? Math.round((Number(mean) / (sd / Math.sqrt(g.scored))) * 100) / 100 : null };
    });
    return { since: mine.length ? mine[mine.length - 1].at : null, summary, signals: mine.slice(0, 200) };
  }

  /**
   * The watchlist's readings side by side, from the database, plus the method's pooled
   * walk-forward record across those stocks. Anything missing or out of date is rebuilt
   * behind this call; the answer says how many are still being worked on.
   */
  edgeBoard() {
    const docs = this.store.docs;
    const all = (docs && peek(docs, EDGE_DOC, {})) || {};
    const now = this.now();
    const phase = sessionPhase(now);
    const list = this.watchlist();
    if (!this._edgeErrors) this._edgeErrors = new Map();
    const rows = list.map((/** @type {string} */ symbol) => {
      const r = all[symbol];
      const err = /** @type {Map<string, { at: number, message: string }>} */ (this._edgeErrors).get(symbol);
      if (!r) return { symbol, pending: !err, error: err ? err.message : undefined };
      return { ...E.atPrice(r, this._priceNow(symbol)), fresh: r.phase === phase, error: err ? err.message : undefined };
    });
    const stale = list.filter((/** @type {string} */ s) => {
      const err = /** @type {Map<string, { at: number, message: string }>} */ (this._edgeErrors).get(s);
      if (err && now - err.at < 5 * 60 * 1000) return false;
      return !all[s] || all[s].phase !== phase;
    });
    if (stale.length) this._edgeLearn(stale);
    /** @type {Record<string, Pooled>} */ const pooled = {};
    for (const kind of Object.keys(E.KINDS)) {
      for (const side of E.SIDES) {
        const g = { stocks: 0, trades: 0, wins: 0, sum: 0, sq: 0 };
        for (const r of rows) {
          const seen = /** @type {EdgeSeen} */ (/** @type {unknown} */ (r));
          const p = seen.available ? seen.kinds[kind][side].pool : null;
          if (!p || !p.n) continue;
          g.stocks += 1;
          g.trades += p.n;
          g.wins += p.wins || 0;
          g.sum += p.sum;
          g.sq += p.sq;
        }
        const mean = g.trades ? g.sum / g.trades : null;
        const sd = g.trades > 1 ? Math.sqrt(Math.max(0, g.sq / g.trades - Number(mean) * Number(mean)) * (g.trades / (g.trades - 1))) : 0;
        pooled[`${kind}.${side}`] = { kind, side, stocks: g.stocks, trades: g.trades, winPct: g.trades ? Math.round((g.wins / g.trades) * 1000) / 10 : null, expR: g.trades ? Math.round(Number(mean) * 100) / 100 : null, t: sd > 0 ? Math.round((Number(mean) / (sd / Math.sqrt(g.trades))) * 100) / 100 : null };
      }
    }
    const queue = this._edgeQueue ? this._edgeQueue.length : 0;
    return { rows, pooled, proof: E.PROOF, rules: E.KINDS, building: queue + (this._edgeNow ? 1 : 0), phase, at: new Date(now).toISOString() };
  }

  /* ------------------------------------------------------------ price alerts */

  // A price alert is a note to yourself: "tell me when SBIN reaches 800". It is kept in the
  // database so it survives a reload and shows on every device; the open page watches the
  // price and reports the crossing here, so an alert fires once. Nothing is traded by it.

  _alertList() {
    const a = this.store.docs && this.store.docs.read(ALERT_DOC, []);
    return Array.isArray(a) ? a : [];
  }

  alerts() {
    return { alerts: this._alertList() };
  }

  /** @param input - { symbol, price, dir?: "above" | "below", note? } — without dir, the side is taken from the price now */
  async addAlert(/** @type {{ symbol: string, price?: number, dir?: string, on?: string }} */ input, /** @type {string} */ by = "") {
    const symbol = String((input && input.symbol) || "").trim().toUpperCase();
    let price = Number(input && input.price);
    if (!SYMBOL_RE.test(symbol)) throw new MarketError("That is not a valid symbol.", "invalid");
    let dir = input.dir === "above" || input.dir === "below" ? input.dir : "";
    let from = null;
    // 1 Jan 2027 (docs/architecture/76, point 24): an alert on a condition of today's session. A break of the day's high or low
    // becomes a price alert one step beyond the high or low of now; a crossing of the day's VWAP keeps a level that moves
    // (server/alert-watch.js reads it at every look), set for the side the price is not on now.
    const on = ALERT_ON[String((input && input.on) || "")] ? String(input.on) : "";
    if (on) {
      const q = /** @type {Record<string, any>} */ ((await this.quotes([symbol])).quotes[symbol] || {});
      if (!isNum(q.last) || !(q.last > 0)) throw new MarketError(`The price of ${symbol} could not be read just now.`, "no_price", 409);
      from = q.last;
      const level = on === "dayhigh" ? q.high : on === "daylow" ? q.low : q.avgPrice;
      if (!isNum(level) || !(level > 0)) throw new MarketError(`${symbol} has no ${ALERT_ON[on]} yet: it is known once the stock has traded today.`, "no_level", 409);
      if (on === "vwap") {
        dir = q.last > level ? "below" : "above";
        price = level;
      } else {
        dir = on === "dayhigh" ? "above" : "below";
        const step = (await this.tickOf(symbol)) || 0.05; // one price step beyond, so the high of now does not fire it
        price = level + (on === "dayhigh" ? step : -step);
      }
    }
    if (!(price > 0 && price < 1e7)) throw new MarketError("Enter the price to be told about.", "invalid");
    if (!dir) {
      try {
        const q = (await this.quotes([symbol])).quotes[symbol];
        if (q && isNum(q.last)) from = q.last;
      } catch (_) {
        /* fall through to the last close */
      }
      if (from === null) {
        const cache = this._readCache(symbol);
        if (cache && cache.candles.length) from = cache.candles[cache.candles.length - 1].c;
      }
      if (from === null) throw new MarketError(`The price of ${symbol} could not be read just now. Say whether to alert above or below ${price}.`, "no_price", 409);
      dir = price >= from ? "above" : "below";
    }
    const list = this._alertList();
    if (list.filter((a) => !a.firedAt).length >= ALERT_MAX) throw new MarketError(`You have ${ALERT_MAX} alerts waiting. Remove one first.`, "too_many", 409);
    if (list.some((a) => !a.firedAt && a.symbol === symbol && a.dir === dir && a.price === price)) throw new MarketError("That alert is already set.", "duplicate", 409);
    /** @type {ListRow2} */ const alert = { ...(on ? { on } : {}), id: `${this.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, symbol, dir, price: Math.round(price * 100) / 100, note: String((input && /** @type {{ note?: string }} */ (input).note) || "").trim().slice(0, 120), from: from === null ? null : Math.round(from * 100) / 100, createdAt: new Date(this.now()).toISOString(), by, firedAt: null, firedPrice: null };
    this._saveAlerts([alert, ...list]);
    this._tell("alerts", { id: alert.id, symbol: alert.symbol, what: "added" });
    return { alert, alerts: this._alertList() };
  }

  _saveAlerts(/** @type {ListRow2[]} */ list) {
    const waiting = list.filter((a) => !a.firedAt);
    const fired = list.filter((a) => a.firedAt).sort((a, b) => (/** @type {string} */ (a.firedAt) < /** @type {string} */ (b.firedAt) ? 1 : -1)).slice(0, ALERT_KEEP);
    this.store.docs.write(ALERT_DOC, [...waiting, ...fired]);
  }

  removeAlert(/** @type {string} */ id) {
    const list = this._alertList();
    const next = list.filter((a) => a.id !== String(id));
    if (next.length !== list.length) {
      this._saveAlerts(next);
      this._tell("alerts", { id: String(id), what: "removed" });
    }
    return { alerts: this._alertList() };
  }

  /** The page saw the price cross. Recorded once: a second report (another tab) changes nothing. */
  fireAlert(/** @type {string} */ id, /** @type {number} */ price) {
    const list = this._alertList();
    const a = list.find((x) => x.id === String(id));
    if (!a) throw new MarketError("That alert no longer exists.", "not_found", 404);
    const first = !a.firedAt;
    if (first) {
      a.firedAt = new Date(this.now()).toISOString();
      a.firedPrice = isNum(Number(price)) && Number(price) > 0 ? Math.round(Number(price) * 100) / 100 : null;
      this._saveAlerts(list);
      this._tell("alerts", { id: a.id, symbol: a.symbol, what: "fired", price: a.firedPrice });
    }
    return { alert: a, first, alerts: this._alertList() };
  }

  /** What followed a fired alert (server/alert-watch.js): the move a quarter of an hour later, in the alert's own direction; null when that look was missed. */
  alertAfter(/** @type {string} */ id, /** @type {number | null} */ pct) {
    const list = this._alertList();
    const a = list.find((x) => x.id === String(id));
    if (!a || !a.firedAt || a.afterPct !== undefined) return;
    a.afterPct = isNum(pct) ? Math.round(/** @type {number} */ (pct) * 100) / 100 : null;
    this._saveAlerts(list);
    this._tell("alerts", { id: a.id, symbol: a.symbol, what: "after" });
  }

  /** What became of a fired alert's phone message (server/alert-watch.js): taken, or given up with this reason. */
  alertSent(/** @type {string} */ id, /** @type {string} */ error = "") {
    const list = this._alertList();
    const a = list.find((x) => x.id === String(id));
    if (!a) return;
    if (error) a.sendError = String(error).slice(0, 160);
    else a.sentAt = new Date(this.now()).toISOString();
    this._saveAlerts(list);
  }

  /** Build the readings for these stocks one after another, in the background. */
  _edgeLearn(/** @type {string[]} */ symbols) {
    if (!this._edgeQueue) this._edgeQueue = [];
    if (!this._edgeErrors) this._edgeErrors = new Map();
    for (const s of symbols) if (s !== this._edgeNow && !this._edgeQueue.includes(s)) this._edgeQueue.push(s);
    if (this._edgeRunning) return this._edgeRunning;
    this._edgeRunning = (async () => {
      while (/** @type {string[]} */ (this._edgeQueue).length) {
        const s = /** @type {string} */ (/** @type {string[]} */ (this._edgeQueue).shift());
        this._edgeNow = s;
        try {
          await this.edge(s);
          /** @type {Map<string, any>} */ (this._edgeErrors).delete(s);
        } catch (err) {
          /** @type {Map<string, any>} */ (this._edgeErrors).set(s, { at: this.now(), message: err.message });
        }
      }
    })().finally(() => {
      this._edgeNow = null;
      this._edgeRunning = null;
    });
    return this._edgeRunning;
  }

  /** Once per part of the trading day, while the desk is in use: keep the watchlist's readings (and the forward record) current. */
  _edgeStale() {
    const phase = sessionPhase(this.now());
    if (this._edgePhase === phase) return;
    this._edgePhase = phase;
    const all = (this.store.docs && peek(this.store.docs, EDGE_DOC, {})) || {};
    const stale = this.watchlist().filter((/** @type {string} */ s) => !all[s] || all[s].phase !== phase);
    if (stale.length) this._edgeLearn(stale).catch(() => {});
  }

  async scan() {
    if (this.mode() === "kite") {
      this._learnStale();
      this._edgeStale();
    }
    const symbols = this.watchlist();
    const index = await this.indexScored();
    // 11 Dec 2026: one request for every stock's quote, so each row's bar for today is moved without asking one by one
    if (this.mode() === "kite") {
      for (let i = 0; i < symbols.length; i += 100) {
        try {
          await this.quotes(symbols.slice(i, i + 100));
        } catch (_) {
          /* a row without a quote is scored on its saved bars */
        }
      }
    }
    /** @type {Row[]} */ const rows = [];
    for (const symbol of symbols) {
      try {
        const d = await this.dailyScored(symbol);
        rows.push({ symbol, source: d.source, stale: d.stale, ...summarize(d.candles, { index, inProgress: this._inProgress(d) }) });
      } catch (err) {
        rows.push(/** @type {Row} */ ({ symbol, enoughData: false, error: err.message }));
      }
    }
    return { rows, at: new Date(this.now()).toISOString() };
  }

  /** The first 15 minutes' high and low of today, once that quarter-hour is over (the custom scanner, 1 Jan 2027); else null. */
  async openingRangeOf(/** @type {string} */ symbol) {
    if (this.mode() !== "kite") return null;
    const o = openingRange(await this._todayBars(symbol));
    return o.set && !o.standIn && isNum(o.high) && isNum(o.low) && o.high > o.low ? { high: o.high, low: o.low } : null;
  }

  /**
   * Today's intraday picture from 5-minute bars: VWAP and the opening range. Kite only.
   * @returns {Promise<IntradayResult>}
   */
  async intraday(/** @type {string} */ symbol) {
    if (this.mode() !== "kite") return /** @type {IntradayResult} */ ({ available: false, reason: "Intraday levels need a live Zerodha connection." });
    const now = this.now();
    const bars = await this._todayBars(symbol);
    if (bars.length === 0) return /** @type {IntradayResult} */ ({ available: false, reason: "No trades yet today." });
    const v = I.vwap(bars);
    const opened = openingRange(bars); // 9:15 to 9:30 by the clock; a level only once that quarter-hour is over
    const last = bars[bars.length - 1];
    const r2 = (/** @type {number} */ x) => Math.round(x * 100) / 100;
    return {
      available: true,
      date: istDate(now),
      bars: bars.length,
      last: last.c,
      vwap: r2(/** @type {number} */ (v[v.length - 1])),
      aboveVwap: last.c > /** @type {number} */ (v[v.length - 1]),
      openingRange: opened.set ? { high: opened.high, low: opened.low } : null,
      dayHigh: Math.max(...bars.map((/** @type {HistoricalRow} */ b) => b.h)),
      dayLow: Math.min(...bars.map((/** @type {HistoricalRow} */ b) => b.l)),
      volume: bars.reduce((/** @type {number} */ s, /** @type {HistoricalRow} */ b) => s + b.v, 0),
    };
  }

  /** One past session's 5-minute bars — used to score an intraday plan after the fact. Kite only. */
  async intradayOn(/** @type {string} */ symbol, /** @type {string} */ date) {
    if (this.mode() !== "kite") throw new MarketError("Scoring intraday plans needs the Zerodha connection.", "not_connected", 409);
    if (!/^\d{4}-\d\d-\d\d$/.test(String(date))) throw new MarketError("That is not a valid date.", "invalid");
    const it = await this._instrument(symbol);
    const start = Date.parse(`${date}T00:00:00Z`) - IST;
    const bars = await this._call((k) => k.historical(it.t, "5minute", new Date(start), new Date(start + DAY - 1000)));
    return bars.filter((/** @type {DayBar} */ b) => String(b.t).slice(0, 10) === date);
  }
}

module.exports = { MarketService, MarketError, tokenExpiry, isMarketHours, tickQuote, SYMBOL_RE };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../store").Store>} Store */
/** @typedef {InstanceType<typeof import("./kite").KiteClient>} KiteClient2 */
/** @typedef {import("../types/records").Stored} ReadRow */
/** @typedef {import("../kite-governor").SharedOut} SharedOut */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {import("../types/market").DayBar} DayBar */
/** @typedef {import("./analyze").DrawdownOut} DrawdownOut */
/** @typedef {import("./analyze").LevelsOut} LevelsOut */
/** @typedef {import("./analyze").LevelsResistance} LevelsResistance */
/** @typedef {import("./analyze").RelativeStrengthOut} RelativeStrengthOut */
/** @typedef {import("./analyze").ReturnsTableOut} ReturnsTableOut */
/** @typedef {import("./analyze").SetupsTodayRow} SetupsTodayRow */
/** @typedef {import("./callcard").TrendBlockWarning} TrendBlockWarning */
/** @typedef {import("./context").ItemOut} ItemOut */
/** @typedef {import("./edge").ModelAsyncOut} ModelAsyncOut */
/** @typedef {import("./edge").RecordBase} RecordBase */
/** @typedef {import("./edge").RecordCalibrationRow} RecordCalibrationRow */
/** @typedef {import("./edge").RecordRecent} RecordRecent */
/** @typedef {import("./intraday").FastReadOut} FastReadOut */
/** @typedef {import("./intraday").SessionAtOut} SessionAtOut */
/** @typedef {import("./intraday").TapeOut} TapeOut */
/** @typedef {import("./kite").HistoricalRow} HistoricalRow */
/** @typedef {import("./kite").Instrument} Instrument */
/** @typedef {import("./kite").QuotesOut} QuotesOut */
/** @typedef {import("./replay").CombineTotals} CombineTotals */
/** @typedef {import("./replay").ReplayDayAsyncDay} ReplayDayAsyncDay */
/** @typedef {import("./replay").ReplayDayAsyncStep} ReplayDayAsyncStep */
/** @typedef {import("./replay").ReplayDayAsyncSummary} ReplayDayAsyncSummary */
/** @typedef {import("./situation").BriefOut} BriefOut */
/** @typedef {import("./ticker").BookOfDepth} BookOfDepth */
/** @typedef {import("./trendfc").BenchWarning} BenchWarning */
/** @typedef {NonNullable<NonNullable<ReturnType<MarketService["lists"]>>["lists"]>[number]} ListsList */
/** @typedef {NonNullable<NonNullable<NonNullable<Awaited<ReturnType<MarketService["quotes"]>>>["quotes"]>["ILLIQ"]>} QuotesQuotesILLIQ */
/** @typedef {NonNullable<NonNullable<NonNullable<Awaited<ReturnType<MarketService["quotes"]>>>["quotes"]>["HCLTECH"]>} QuotesQuotesHCLTECH */
/** @typedef {NonNullable<NonNullable<NonNullable<Awaited<ReturnType<MarketService["quotes"]>>>["quotes"]>["TATAPOWER"]>} QuotesQuotesTATAPOWER */
/** @typedef {NonNullable<NonNullable<NonNullable<Awaited<ReturnType<MarketService["quotes"]>>>["quotes"]>["MARUTI"]>} QuotesQuotesMARUTI */
/** @typedef {NonNullable<NonNullable<NonNullable<Awaited<ReturnType<MarketService["quotes"]>>>["quotes"]>["SOAK0"]>} QuotesQuotesSOAK0 */
/** @typedef {NonNullable<NonNullable<NonNullable<Awaited<ReturnType<MarketService["quotes"]>>>["quotes"]>["SOAK2"]>} QuotesQuotesSOAK2 */
/** @typedef {NonNullable<NonNullable<NonNullable<Awaited<ReturnType<MarketService["quotes"]>>>["quotes"]>["STKA"]>} QuotesQuotesSTKA */
/** @typedef {NonNullable<NonNullable<NonNullable<Awaited<ReturnType<MarketService["quotes"]>>>["quotes"]>["STKC"]>} QuotesQuotesSTKC */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<MarketService["quotes"]>>>["quotes"]> & { ILLIQ?: QuotesQuotesILLIQ, HCLTECH?: QuotesQuotesHCLTECH, TATAPOWER?: QuotesQuotesTATAPOWER, MARUTI?: QuotesQuotesMARUTI, SOAK0?: QuotesQuotesSOAK0, SOAK2?: QuotesQuotesSOAK2, STKA?: QuotesQuotesSTKA, STKC?: QuotesQuotesSTKC }} QuotesQuotes */
/** @typedef {NonNullable<Awaited<ReturnType<MarketService["indexScored"]>>>} IndexScoredOut */
/** @typedef {NonNullable<Awaited<ReturnType<MarketService["verdict"]>>>} VerdictOut */
/** @typedef {{ available: boolean, at: number, bid: number, ask: number, spread: number, spreadTicks: number, spreadPct: number, mid: number, micro: number, bidQty: number, askQty: number, buyTotal: number, sellTotal: number, imbalancePct: number, imbalanceTotalPct: number, avgBid: number, avgAsk: number, wall: null, oneSided: null, pressure: number, label: string, delta30: number, delta60: number, delta300: number, volume60: number, deltaRatio60Pct: number, ofi60: null, ofi300: null, lean: Lean }} Flow */
/** @typedef {{ dir: string, upPct: number, horizonSec: number, trained: boolean, samples: number, needed: number, calls: number, hits: number, hitRatePct: null, recentRatePct: null, reliable: boolean }} Lean */
/** @typedef {{ last: number, streamed?: boolean, asOf?: string, prevClose?: number, change?: number, changePct?: number, open?: number, high?: number, low?: number, avgPrice?: number, bid?: number, ask?: number, volume?: number, buyQty?: number, sellQty?: number, bidQty?: number, askQty?: number, lastQty?: number, time?: string, oi?: number, oiHigh?: number, oiLow?: number, depth?: BookOfDepth | null, flow?: Flow | null }} TickQuoteOut */
/** @typedef {{ token?: number | null, last: number, prevClose: number, change: number, changePct: number, open: number, high: number, low: number, volume: number | null, avgPrice?: number | null, buyQty?: number | null, sellQty?: number | null, upperCircuit?: number | null, lowerCircuit?: number | null, time?: string | null, oi?: number | null, oiHigh?: null, oiLow?: null, depth?: { b: number[][], a: number[][] } | null, asOf?: string, streamed?: boolean, bid?: number | null, ask?: number | null, bidQty?: number | null, askQty?: number | null, lastQty?: number }} Quote */
/** @typedef {{ available: boolean, symbol: string, asOf: string, days: number, from: string, price: Price, trend: Trend, structure: Structure, volatility: Volatility, gaps: Gaps, returns: Returns, breakouts: { n: number, followThroughPct: number | null, avg5dPct: number | null }, breakdowns: { n: number, followThroughPct: number | null, avg5dPct: number | null }, ema50Tests: { n: number, heldPct: number | null }, levels: Levels, weekday: WeekdayRow[], volume: Volume, drawdown: { maxPct: number, currentPct: number }, facts: string[], log: LogRow[], source: string, builtAt: string, builtOn: string, history: HistoryRow[] }} Rec */
/** @typedef {{ last: number, high52: number, low52: number, pos52Pct: number, changePct: ChangePct }} Price */
/** @typedef {{ d1: number, w1: number, m1: number, m3: number, m6: number, y1: number }} ChangePct */
/** @typedef {{ now: string, sessions: number, ema20: number, ema50: number, ema200: number, slope50Pct: number, shareUp: number, shareDown: number, shareSideways: number, phases: Phase[] }} Trend */
/** @typedef {{ state: string, from: string, to: string, days: number }} Phase */
/** @typedef {{ pattern: string, swingHighs: { t: string, price: number }[], swingLows: { t: string, price: number }[] }} Structure */
/** @typedef {{ atrPct: number, atrAvgPct: number, dailySdPct: number, bigMovePct: number, avgRangePct: number, regime: string }} Volatility */
/** @typedef {{ up: { n: number, avgPct: number | null, fillRatePct: number | null }, down: { n: number, avgPct: number | null, fillRatePct: number | null } }} Gaps */
/** @typedef {{ upDaysPct: number, avgUpPct: number, avgDownPct: number | null, autocorr1: number, longestUpRun: number, longestDownRun: number, afterBigUp: AfterBigUp, afterBigDown: AfterBigUp }} Returns */
/** @typedef {{ n: number, next1AvgPct: number | null, next1UpPct: number | null, next5AvgPct: number | null }} AfterBigUp */
/** @typedef {{ supports: { price: number, touches: number }[], resistances: LevelsResistance[] }} Levels */
/** @typedef {{ day: string, n: number, avgPct: number, upPct: number }} WeekdayRow */
/** @typedef {{ avg20: number, avg1y: number, ratioNow: number, upVsDown: number | null, spikes: unknown[] }} Volume */
/** @typedef {{ t: string, c: number, retPct: number, events: string[] }} LogRow */
/** @typedef {{ d: string, asOf: string, c: number, trend: string, pos52Pct: number, atrPct: number, volRatio: number, structure: string }} HistoryRow */
/** @typedef {{ dir: string, store: Store, secrets: { encrypt: (t: string) => string, decrypt: (b: string) => string }, fetchImpl?: (url: any, init?: any) => Promise<any>, now?: () => number, log?: Log, gaps?: { quote: number, historical: number, other: number }, wsImpl?: Function | null, tickerOptions?: { retryMs: number, idleMs: number }, screenerIndex?: string, indexFetch?: typeof fetch | null, allowDemo?: boolean }} ConstructorArgs */
/** @typedef {{ id?: string, symbol?: string, what?: string, price?: number }} Detail */
/** @typedef {{ s: string, n: string, t: number, k: string | number, z?: number, e?: string, y?: string, l?: number }} ListRow */
/** @typedef {NonNullable<ReturnType<MarketService["_readCache"]>>} ReadCacheOut */
/** @typedef {NonNullable<ReturnType<MarketService["_writeCache"]>>} WriteCacheOut */
/** @typedef {{ type: string, state?: string, reason?: string, symbol?: string, tick?: TickQuoteOut }} Ev */
/** @typedef {NonNullable<Awaited<ReturnType<MarketService["_readRecentBars"]>>> & { bars?: DayBar[] }} ReadRecentBarsOut */
/** @typedef {NonNullable<Awaited<ReturnType<MarketService["_readMinuteBars"]>>>} ReadMinuteBarsOut */
/** @typedef {{ symbol: string, source?: string, stale?: boolean, today?: boolean, available: boolean, date?: string, costPct?: number, day?: ReplayDayAsyncDay, steps?: ReplayDayAsyncStep[], changes?: Change[], trades?: unknown[], summary?: ReplayDayAsyncSummary, reason?: string }} Shape3 */
/** @typedef {{ t: string, from: string, to: string, price: number }} Change */
/** @typedef {NonNullable<Awaited<ReturnType<MarketService["replay"]>>>} ReplayOut */
/** @typedef {{ n: string, y: string, s: string, e: string, t: number, k: number, l?: number }} Shape4 */
/** @typedef {{ max?: string, min?: string, minPrice?: string, minTurnover?: string, period?: string, index?: string, funds?: string | boolean }} Params */
/** @typedef {NonNullable<Awaited<ReturnType<MarketService["dailyScored"]>>>} DailyScoredOut */
/** @typedef {NonNullable<Awaited<ReturnType<MarketService["_daily"]>>>} DailyOut */
/** @typedef {{ symbol: string, source: string, stale: boolean, phase: string, builtAt: string, available: boolean, asOf: string, bars: number, atr: number, close: number, open: number | null, gapAtr: number | null, kinds: { swing: Swing, day: Swing }, best: Best | null, warning: BenchWarning | TrendBlockWarning | null, last: number | null, knowledge: BriefOut }} Rec2 */
/** @typedef {{ horizon: number, stopAtr: number, targetAtr: number | null, costPct: number, preOpen: boolean, long: Long, short: Long, analogs: { date: string, distance: number, longR: number }[], forward?: Forward }} Swing */
/** @typedef {{ live: Live | null, grade: string | null, why: string, plan: Plan | null, oos: Oos, pool: Pool }} Long */
/** @typedef {{ n: number, winPct: number, winLoPct: number, expR: number, expRLo: number, targetPct: number, stopPct: number, fires: boolean }} Live */
/** @typedef {{ entryRef: number, stop: number, target: number | null, riskPerShare: number, rr: number | null }} Plan */
/** @typedef {{ days: number, signals: number, trades: number, winPct: number | null, expR: number | null, t: number | null, pf: number | null, maxDdR: number | null, recent: RecordRecent, base: RecordBase, calibration: RecordCalibrationRow[], from: string | null }} Oos */
/** @typedef {{ n: number, wins: number, sum: number, sq: number }} Pool */
/** @typedef {{ d1: { avgPct: number, upPct: number }, d3: { avgPct: number, upPct: number }, d5: { avgPct: number, upPct: number }, d10: { avgPct: number, upPct: number } }} Forward */
/** @typedef {{ kind: string, side: string, grade: string, winPct: number, expR: number, n: number }} Best */
/** @typedef {{ id: string, symbol: string, dir: string, price: number, note: string, from: number | null, createdAt: string, by: string, firedAt: string | null, firedPrice: number | null, on?: string, afterPct?: number | null, sendError?: string, sentAt?: string }} ListRow2 */
/** @typedef {NonNullable<NonNullable<NonNullable<Awaited<ReturnType<MarketService["quotes"]>>>["quotes"]>["SBIN"]>} QuotesQuotesSBIN */
/** @typedef {{ value: number, label: string, points: number, max: number, factors: Factor[] }} Score */
/** @typedef {{ group: string, name: string, value: string | number, reading: string, points: number, max: number }} Factor */
/** @typedef {{ rsi14: number, rsi2: number, macd: number, macdSignal: number, macdHist: number, adx: number, plusDI: number, minusDI: number, stochK: number, stochD: number, atr14: number, atrPct: number, bbUpper: number, bbMid: number, bbLower: number, bbWidthPct: number, bbPctB: number, supertrend: number, supertrendDir: number, roc20: number, relVolume: number, avgVolume20: number, high20: number, low20: number, high55: number }} Indicators */
/** @typedef {{ name: string, detail: string, date: string, barsAgo: number }} BearishRow */
/** @typedef {{ t: string[], o: number[], h: number[], l: number[], c: number[], v: number[], ema20: number[], ema50: number[], ema200: number[], bbUpper: number[], bbLower: number[], supertrend: number[], supertrendDir: number[], rsi: number[], macdHist: number[], markers: { t: string, id: string, name: string }[] }} Chart */
/** @typedef {{ key: string, calls: number, open: number, scored: number, wins: number, sum: number, sq: number }} Group */
/** @typedef {{ kind: string, side: string, stocks: number, trades: number, winPct: number | null, expR: number | null, t: number | null }} Pooled */
/** @typedef {{ symbol: string, source?: string, stale?: boolean, enoughData: boolean, asOf: string, last: number, changePct?: number, score?: number, label?: string, rsi14?: number | null, triggered?: unknown[], bearishToday?: unknown[], fromHighPct?: number, error?: string }} Row */
/** @typedef {{ candles: DayBar[], source: string, fetchedAt: string, stale?: boolean, staleReason?: string }} DailyResult */
/** @typedef {{ quotes: Record<string, Quote>, live: boolean, at: string | null, streaming?: boolean }} QuotesResult */
/** @typedef {{ available: boolean, reason?: string, at?: string, step?: number, tape?: TapeOut, fast?: FastReadOut | null }} TapeResult */
/** @typedef {{ symbol: string, interval: string, candles: DayBar[], source: string, stale: boolean, at: string }} CandlesResult */
/** @typedef {{ available: boolean, reason?: string, at?: string, date?: string, today?: boolean, complete?: boolean, costPct?: number, rows?: Shape3[], totals?: CombineTotals, curve?: any[], skipped?: number }} ScorecardResult */
/** @typedef {{ available: boolean, symbol: string, reason?: string, source?: string, circuit?: any, session?: any, at?: string, lastBar?: string | null }} PulseResult */
/** @typedef {{ pct: number, giftLast: number, futLast: number | null, futName: string, expiry: string, how: string, vs?: string }} GiftGapResult */
/** @typedef {{ available: boolean, at: string, expiry: string, rows: Row2[], reason?: string }} FuturesBoardResult */
/** @typedef {{ symbol: string, future: string, token: number, expiry: string, lot?: number, last: number | null, prevClose: number | null, oi: number | null, volume: number | null }} Row2 */
/** @typedef {import("./context").BuildContextResult & { reason?: string, streaming?: boolean, stale?: boolean, at?: string, world?: any }} ContextResult */
/** @typedef {{ name: string, id: string, available: boolean, last: number, changePct: number, fromOpenPct: number, prevClose: number }} Sector */
/** @typedef {{ score: number, label: string, summary: string, factors: Factor2[], live: boolean }} Tide */
/** @typedef {{ name: string, reading: string, pts: number, max: number }} Factor2 */
/** @typedef {{ last: number, open: number, high: number, low: number, prevClose: number, changePct: number, fromOpenPct: number, dayPosPct: number }} Nifty */
/** @typedef {{ up: number, down: number, flat: number, total: number }} Breadth */
/** @typedef {{ available: boolean, date: string, bars: number, last: number, vwap: number | null, aboveVwap: boolean, openingRange: { high: number | null, low: number | null } | null, dayHigh: number, dayLow: number, volume: number, reason?: string }} IntradayResult */
/** @typedef {{ kiteApiKey?: string, kiteApiSecretEnc?: string, kiteAccessTokenEnc?: string, kiteLoginAt?: string, kiteLastError?: string, kiteUserId?: string, kiteUserName?: string, [field: string]: any }} KiteSettings */
/** @typedef {{ watchlist: string[], demo: boolean, lists?: WatchList[], activeList?: string }} MarketPrefs */
/** @typedef {{ id: string, name: string, symbols: string[] }} WatchList */
/** @typedef {import("./ticker").Tick} Tick */
/** @typedef {InstanceType<typeof import("./ticker").KiteTicker>} Ticker */
/** @typedef {import("./ticker").Quote} TickerQuote */
/** @typedef {any} ReplayDayResult */
/** @typedef {NonNullable<ReturnType<typeof buildTape>> & { today?: boolean, step?: number, forming?: any }} LiveTape */
/** @typedef {ReturnType<typeof contextKeys> & { keys: string[], streamable: { key: string, symbol: string }[] }} ContextPlan */
/** @typedef {import("./analyze").AnalyzeResult} AnalyzeResult */
/** @typedef {Parameters<typeof replayDayAsync>[0]["analysis"]} ReplayAnalysis */
/** @typedef {ReturnType<typeof buildVerdict> & { ladder?: any[], day?: any }} BuiltVerdict */
/** @typedef {{ available?: boolean, kinds: Record<string, Record<string, { pool: Pool | null }>> }} EdgeSeen */
