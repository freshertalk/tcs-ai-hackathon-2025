"use strict";
const { BRAND } = require("./brand");
const { upTo2 } = require("./figures");
// The API behind /vdesk, plus static hosting of the built site.
//
// Roles
//   owner       SUPERADMIN_EMAIL: the first superadmin. Cannot be removed or changed, and is the only one who can
//               make someone a superadmin, make a superadmin an admin again, or remove a superadmin.
//   superadmin  The owner, and anyone the owner has made one. Everything the owner can do (settings, people, the
//               site's own trading account, the private pages) except what is said above.
//   admin       Anyone a superadmin has added. Full access except admin management.
//   (nobody else can sign in — a valid Google account is not enough on its own.)

const fs = require("fs");
const path = require("path");
const express = require("express");

const { Store } = require("./store");
const { FileDocs } = require("./docs");
const {
  loadKey,
  encrypt,
  decrypt,
  sign,
  verify,
  safeEqual,
  randomToken,
} = require("./crypto");
const {
  ADMIN_BASE,
  isAdminPath,
  SUPERADMIN_EMAIL,
  EMAIL_RE,
  GA_RE,
  CLIENT_ID_RE,
  CLIENT_SECRET_RE,
  canonicalEmail,
} = require("./config");
const defaultGoogle = require("./google");
const { Mailer } = require("./mailer");
const { mountEmailAuth } = require("./email-auth");
const { HolidayService } = require("./holidays/service");
const { NseHolidayService } = require("./holidays/nse-service");
const { nextSession } = require("./market/next-session");
const { ExchangeClock } = require("./clock");
const { MarketService, MarketError } = require("./market/service");
const { mountMarket } = require("./market/routes");
const { AiService } = require("./ai/service");
const { mountAi } = require("./ai/routes");
const { ResearchAuto } = require("./research-auto");
const { PaperService, PaperError } = require("./paper/service");
const { DayAnalysis } = require("./analysis/service");
const { mountAnalysis } = require("./analysis/routes");
const { StockResearch } = require("./stock-research");
const { stockHistory, recordsBySymbol, dayTypeStats } = /** @type {RetroDays} */ (require("./analysis/retro-days"));
const { together } = require("./reads");
const { nearIdeas, kindSaid } = require("./pilotrecord");
const { calendarYear, calendarYears } = require("./calendar-print");
const { DayPicks, DayPicksError } = require("./daypicks");
const { PageReview } = require("./page-review");
const { homeBrief } = require("./home-brief");
const { WatchBoard } = require("./watchboard");
const { putAway } = require("./retired");
const { Kundali, mountKundali } = require("./kundali");
const { mountNaam } = require("./naam");
const { Expenses, mountExpenses } = require("./expenses");
const { ExpenseReview } = require("./expense-review");
const { Loans, mountLoans } = require("./loans");
const { LoanIntake, mountLoanIntake } = require("./loan-intake");
const { LoanDesk } = require("./ai/loandesk");
const { Notifier, mountNotify } = require("./notify");
const { AlertWatch, nseOpen } = require("./alert-watch");
const { CallWatch } = require("./call-watch");
const { Pulse } = require("./pulse"); // 2 Jan 2027: the brief before the open, a large move, news and filings, told to the phone
const { MailDigest } = require("./mail-digest"); // 2 Jan 2027: the e-mail of the hour
const { aheadOf } = require("./mail-facts");
const { DayCalendar } = require("./daycal/service");
const { standing } = require("./market/standing");
const { BUILT_IN: CALL_RECORD } = require("./market/callproof");
const { OpsWatch } = require("./ops-watch");
const { DisciplineWatch } = require("./discipline-watch");
const { LiveBook } = require("./trading/livebook");
const { dayCharges } = require("./trading/daycharges"); // 8 Dec 2026: the day's charges & taxes and the net P&L
const { Scanner, ScannerError } = require("./scanner");
const { SetupLab, SetupLabError } = require("./setuplab");
const { Bench, BenchError } = require("./bench");
const { touchScale } = require("./market/wall");
const { GradeLab } = require("./gradelab"); // 29 Dec 2026: the grade that learns every night
const { CallCards } = require("./callcard");
const { LongHistory } = require("./longhistory");
const { WideHistory } = require("./widehistory");
const { MorningTen } = require("./morningten");
const { Members } = require("./members");
const { OneList } = require("./onelist");
const INDEX_SNAP = require("./market/index-snapshots.json");
const { Usage } = require("./usage");
const { PaperRobot } = require("./robot/service");
const { mountRobot } = require("./robot/routes");
const knowledge = require("./market/knowledge");
const { LearningService } = require("./learning/service");
const { AcademyService } = require("./academy/service");
const { mountAcademy } = require("./academy/routes");
const { GlobalFeed } = require("./market/global");
const { SocialService } = require("./social/service");
const { previewFor, previewTags, injectPreview } = require("./previews");
const { readingOf: socialReading } = require("./social/extract");
const { SocialWatch } = require("./social-watch");
const { FlightDeck, FlightError } = require("./flight");
const { LearnWatch } = require("./learn");
const { OpenForecast } = require("./open-forecast");
const { Morning } = require("./morning");
const { Horizon } = require("./horizon");
const { Ahead } = require("./ahead");
const { Evidence } = require("./evidence");
const { ExpiryCalendar } = require("./expiry");
const { askDefault, team: aiTeam } = require("./ai/mixture");
const lingo = require("./ai/lingo"); // 11 Dec 2026: which desk a typed message is for (a signpost; the order itself is read by the model)
const { LiveHub, watchDocs } = require("./live");
const { safeRoutes } = require("./safe-routes");
const { openSse } = require("./sse"); // 28 Dec 2026: a stream that ends itself when its page stops reading
const { Supervisor } = require("./supervisor");
const { lastStop, plainStop } = require("./lifecycle");
const { TrainGuard, guardHeavyDuties } = require("./train-guard");
const { groupsOf } = require("./market/groups");
const { MorningAI } = require("./morning-ai");
const { Consensus } = require("./consensus");
const { Bestcast } = require("./bestcast"); // 11 Dec 2026: the Desk's combined 5- and 15-minute forecast
const { Surveillance } = require("./market/surveillance");
const { TradeSetup } = require("./setup");
const { MemoryGovernor } = require("./memory");
const { DeliveryStore } = require("./market/delivery");
const { dossier } = require("./dossier");
const { Recorder } = require("./recorder");
const { Nowcast } = require("./nowcast");
const { OptionRecorder } = require("./optrecorder");
const { Accounts, AccountError } = require("./accounts");
const { Prefs, DEFAULTS: PREF_DEFAULTS, OPTIONS: PREF_OPTIONS } = require("./prefs");
const { Brain, REGISTRY, asReply } = require("./brain/service");
const { groupName } = require("./brain/chat");
const { Vault } = require("./vault");
const zlibLib = require("zlib");
const { Autopilot } = require("./autopilot");
const { TradeCore } = require("./tradecore");
const { NeedGate, aiVerdict } = require("./ai/need");
const { TradeDecider } = require("./ai/tradedecision");
const tradeCoreMath = require("./market/tradecore");
const { Filings, FILED_AS } = require("./filings");
const { DeskNews } = require("./desknews");
const { tradeNeed } = require("./ai/need");
const { eventsOn: coreEventsOn } = require("./market/events");
const { policyDays } = require("./market/policydays");
const { DailyCheck } = require("./dailycheck"); // 28 Dec 2026: "ready to trade?" at 8:50 AM, "did the forecasts keep their promises?" at 7 PM
const { byDay, stretchOf } = require("./market/promises");
const { isMonthlyExpiry, NOTE: EXPIRY_NOTE, learn: learnExpiries } = require("./market/expiryday");
const { DayTrades } = require("./daytrades"); // 2 Jan 2027: the stocks traded each day, kept the same day
const { Improver } = require("./improver"); // 2 Jan 2027: once an evening, what needs work, from every record there is
const { NewsBook } = require("./newsbook"); // 2 Jan 2027: what each kind of news was followed by
const { CATEGORIES } = require("./social/tags");
const { NewInfo } = require("./newinfo"); // 2 Jan 2027: deliveries, futures and options of every session, and whether they are worth anything
const { OiStudy } = require("./oistudy"); // 28 Dec 2026: what the futures' open interest labels have been worth
const { SetupFactory, runJob } = require("./setupfactory"); // 28 Dec 2026: set-ups searched, proved on paper and dropped by themselves
const { DeepHistory } = require("./deephistory"); // 28 Dec 2026: five years of 5-minute bars, for that search only
const { Sniper } = require("./sniper"); // 28 Dec 2026: watched stocks, ready shots, their record
const nseCalendar = require("./market/nse-holidays");
const hours = require("./market/hours"); // 8 Dec 2026: the owner's hours (no heavy work 7:45 AM–3:35 PM, downloads from 3:45 PM)
const { makeDeskReaders } = require("./desk-readers");
const { makeTraderFile } = require("./trader-file");
const { IndexHistory, IndexError } = require("./index-history");
const { WorldLean } = require("./worldlean");
const { TopPicks, PicksError } = require("./picks");
const { JournalCapture } = require("./journal-capture");
const { RealFeedback } = require("./realfeedback");
const { WhatsAppService, mountWhatsApp } = require("./whatsapp");
const { buildHealth } = require("./health");
const opsReport = require("./ops-report");
const deployRequest = require("./deploy-request");
const { chargeParts, charges } = require("./trading/journal");
const { TradingService } = require("./trading/service");
const { mountTrading } = require("./trading/routes");
const controls = require("./trading/controls"); // 1 Jan 2027: every switch of trading in one list
const { ExitGuard, ExitGuardError } = require("./trading/exitguard");
const { TradingLease } = require("./trading/lease");
const { Standby, ownAddress } = require("./clone/standby");
const { CloneService } = require("./clone/service");
const { RiskGuardian, GuardianError } = require("./riskguardian/engine");
const { isOurs: isGuardians } = require("./riskguardian/venue");
const { ChatTrade, ChatTradeError, QUICK_ACTIONS } = require("./chattrade/engine");
const { Feeds: GuardianFeeds } = require("./riskguardian/feeds");
const { Calibrator: GuardianCalibrator } = require("./riskguardian/calibrate");
// the front guard (5 Dec 2026): CR/LF and other control characters, path tricks, foreign host names, methods, overload shedding
const { createShield, addressKey, PUBLIC_HEADERS, PRIVATE_CSP, API_CSP } = require("./shield");
// 6 Dec 2026 (real-time rebuild, docs/architecture/31-realtime-rebuild.md): switches, metrics, the Zerodha budget
const { Flags, setCurrent: setCurrentFlags } = require("./flags");
const { metrics } = require("./metrics");
const { withPriority, governors } = require("./kite-governor");
const { Warmup } = require("./warmup"); // 6 Dec 2026: warm start, readiness, Kite login alert, pre-market warm-up
const { Voice } = require("./messages"); // 1 Jan 2027: the words of every message to the phone
const { TradeNotes } = require("./trade-notes");
const { CriticalAlerts, alertForOrder } = require("./critical"); // 6 Dec 2026: one numbered list of critical alerts for every tab
const { Idempotency } = require("./idempotency"); // 6 Dec 2026: an action pressed in two tabs is carried out once
const { WarmTier } = require("./warmtier"); // 6 Dec 2026: the NIFTY 500 streamed, readings kept step by step (switch "warmTier", off)

const SESSION_COOKIE = "vpt_session";
const OAUTH_COOKIE = "vpt_oauth";
const SESSION_TTL = 7 * 24 * 60 * 60; // seconds
const SHORT_SESSION_TTL = 12 * 60 * 60; // "don't keep me signed in": until the browser closes, and at most this long
const OAUTH_TTL = 10 * 60;
const AUDIT_KEEP = 300;

/* ------------------------------------------------------------- helpers */

/** @param {string} [header] */
function parseCookies(header) {
  /** @type {Record<string, string>} */ const out = {};
  String(header || "")
    .split(";")
    .forEach((part) => {
      const i = part.indexOf("=");
      if (i < 0) return;
      try {
        out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
      } catch (_) {
        /* ignore a malformed cookie */
      }
    });
  return out;
}

function cookie(/** @type {string} */ name, /** @type {string} */ value, /** @type {{ maxAge: number, path?: string, secure: boolean }} */ { maxAge, path: p = "/", secure }) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${p}`,
    "HttpOnly",
    "SameSite=Lax",
    ...(maxAge === undefined ? [] : [`Max-Age=${maxAge}`]), // none: a session cookie, gone when the browser closes
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

/**
 * Is this request coming from a machine the developer is sitting at?
 * Used so Google Analytics is never switched on while running locally.
 */
function isLocalHost(/** @type {string} */ hostHeader) {
  let h = String(hostHeader || "").toLowerCase();
  // a real host name only (letters, digits, dots, hyphens, an optional port, or a bracketed IPv6): "evil.com?.local" is not local
  if (!/^(\[[0-9a-f:.]+\]|[a-z0-9.-]*)(:\d{1,5})?$/.test(h)) return false;
  h = h.startsWith("[") ? h.slice(0, h.indexOf("]") + 1) : h.replace(/:\d+$/, "");
  if (["localhost", "127.0.0.1", "[::1]", "::1", "0.0.0.0", ""].includes(h)) return true;
  if (h.endsWith(".localhost") || h.endsWith(".local")) return true;
  const m = h.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

/** Tiny in-memory rate limiter: `max` hits per `windowMs`, per client address. */
function limiter(/** @type {number} */ max, /** @type {number} */ windowMs) {
  /** @type {Map<string, number[]>} */ const hits = new Map();
  return (/** @type {Req} */ req, /** @type {Response2} */ res, /** @type {Function} */ next) => {
    const now = Date.now();
    const key = addressKey(/** @type {string} */ (req.ip));
    const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) {
      res.status(429).json({ error: "rate_limited", message: "Too many attempts. Try again later." });
      return;
    }
    list.push(now);
    hits.delete(key);
    hits.set(key, list); // the newest at the end
    // never let it grow without bound — by dropping the OLDEST entries, never all of them (clearing every bucket at once let a
    // stream of new addresses reset everyone's limits, sign-in included)
    if (hits.size > 5000) for (const k of hits.keys()) {
      if (hits.size <= 4500) break;
      hits.delete(k);
    }
    next();
  };
}

/**
 * A fixed-window counter per client: cheap enough to sit in front of every request.
 * Memory stays bounded (oldest windows are dropped), and the answer to an excess is 429
 * with Retry-After — never a slow reply that would tie the server up.
 */
function budget(/** @type {number} */ max, /** @type {number} */ windowMs) {
  /** @type {Map<string, { start: number, n: number }>} */ const seen = new Map(); // key → { start, n }
  return (/** @type {string} */ key, /** @type {number} */ now = Date.now()) => {
    let w = seen.get(key);
    if (!w || now - w.start >= windowMs) {
      w = { start: now, n: 0 };
      seen.delete(key);
      seen.set(key, w);
      if (seen.size > 20000) seen.delete(/** @type {string} */ (seen.keys().next().value));
    }
    w.n += 1;
    return w.n <= max ? 0 : Math.ceil((w.start + windowMs - now) / 1000);
  };
}

/** Text from a request, made safe for a log line: no CR/LF (log forging), no control characters. */
// 30 Dec 2026: an event stream stays open for as long as the page does: "GET /api/admin/live took 3434.2 s" is no slow answer.
// 1 Jan 2027: nor is a page waiting for the next step of a TradeAI answer, which is held up to eight seconds on purpose
const isSlow = (/** @type {number} */ ms, /** @type {{ path: string, query: Record<string, unknown> }} */ req, type = "") =>
  ms >= (req.query.wait && /\/tradeai\/job\//.test(req.path) ? 11000 : 3000) && !/\/stream$/.test(req.path) && !/^text\/event-stream/.test(type);
const logSafe = /** @param {string} [x] */ (x) => String(x == null ? "" : x).replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 200);

const normaliseEmail = (/** @type {string} */ e) => String(e || "").trim().toLowerCase();

/* ----------------------------------------------------------------- app */

function createApp(/** @type {Opts} */ opts = {}) {
  const env = /** @type {Record<string, string>} */ (opts.env || process.env);
  const dataDir = opts.dataDir || path.join(__dirname, "data");
  const buildDir = opts.buildDir || path.join(__dirname, "..", "build");
  const makeGoogle = opts.google || defaultGoogle;

  // where records live: MongoDB when the caller opened it (server/index.js with MONGO_URI), files otherwise
  const docs = opts.docs || new FileDocs(dataDir);
  const store = new Store(dataDir, docs);
  // 6 Dec 2026 (real-time rebuild): the switches for every new piece (server/flags.js). The owner's live switch wins over the
  // environment (FLAG_…=0/1), which wins over the default. A change is published on the live channel ("system").
  const flags = opts.flags || new Flags({ docs: store.docs, env, onChange: (/** @type {string} */ name) => live && live.publish("system", `flag:${name}`) });
  setCurrentFlags(flags);
  if (opts.metricsLoop !== false) metrics.watchLoop();
  // exchange holiday data, kept in step with the exchange's own publication
  const holidays = opts.holidays || new HolidayService({ dir: dataDir, fetchImpl: opts.holidayFetch });
  // NSE's own trading-holiday list (23 Nov 2026): read every six hours and handed to the server's trading-day rules
  // (market/nse-holidays.js), so the /vdesk next-session strip, the Calendar page and every service read one calendar.
  // A change at NSE is published on the live channel ("holidays") — `live` is created further down, before start().
  const nseHolidays = opts.nseHolidays || new NseHolidayService({ dir: dataDir, fetchImpl: opts.holidayFetch, onChange: () => live && live.publish("holidays", "watch") });
  const settingsKey = loadKey(dataDir, "settings.key", env.SETTINGS_KEY);
  const sessionKey = loadKey(dataDir, "session.key", env.SESSION_SECRET);

  // market data for the Analyzer (Zerodha Kite, read-only). Its API secret and
  // daily token are encrypted with the same key as the Google client secret.
  const market = /** @type {MarketPlus} */ (
    opts.market ||
    new MarketService({
      dir: dataDir,
      store,
      secrets: { encrypt: (/** @type {string} */ t) => encrypt(t, settingsKey), decrypt: (/** @type {string} */ b) => decrypt(b, settingsKey) },
      fetchImpl: opts.marketFetch,
      now: opts.now,
      gaps: opts.marketGaps,
      // a custom fetch means "not the real Zerodha" (tests, simulators): then the real
      // WebSocket must not be used either, unless a stand-in is supplied
      wsImpl: opts.marketWs !== undefined ? opts.marketWs : opts.marketFetch ? null : undefined,
      tickerOptions: opts.tickerOptions,
      // the screener: NSE index lists (RSI search over the Nifty 500), re-read weekly from NSE (not from tests or simulators)
      screenerIndex: opts.screenerIndex || "nse",
      indexFetch: opts.indexFetch !== undefined ? opts.indexFetch : opts.marketFetch ? null : globalThis.fetch,
      // demo mode (made-up prices): off on the production server unless ALLOW_DEMO=1 (phase 8); tests may say either way
      allowDemo: typeof opts.allowDemo === "boolean" ? opts.allowDemo : undefined,
    }));

  // overseas indices (US, Europe, Japan, Singapore, Hong Kong, Korea, China) from the owner's own
  // Financial Modeling Prep key, kept encrypted like the other secrets (server/market/global.js)
  if (!market.global) market.global = opts.globalFeed || new GlobalFeed({ docs: store.docs, secrets: { encrypt: (/** @type {unknown} */ t) => encrypt(/** @type {string} */ (t), settingsKey), decrypt: (/** @type {unknown} */ b) => decrypt(/** @type {string} */ (b), settingsKey) }, fetchImpl: opts.globalFetch || globalThis.fetch, now: opts.now });

  // the AI (one default model for every feature: Claude Sonnet 5.5 unless the owner picks another of Anthropic,
  // OpenAI, Gemini, DeepSeek or Moonshot). Optional: without a key every other feature works as before.
  const ai =
    opts.ai ||
    new AiService({
      dir: dataDir,
      store,
      secrets: { encrypt: (/** @type {string} */ t) => encrypt(t, settingsKey), decrypt: (/** @type {string} */ b) => decrypt(b, settingsKey) },
      market,
      docs,
      fetchImpl: opts.aiFetch,
      now: opts.now,
      charges, // Zerodha's charges for a trade: what an AI opinion is worth is counted after them (server/ai/opinions.js)
    });

  // AI credit protection (server/ai/spend.js): a request to an AI company leaves only when a person pressed an AI button.
  // On unless a test or tool built its own AI service or asks for it off; the owner can lift it on the AI page.
  if (!opts.ai) ai.guard.enforce = opts.aiGuard !== false;
  // The owner's AI switch (server/ai/master.js): every trading feature's AI waits for it. Tests of the features themselves run without it.
  if (ai.master) {
    ai.master.enforce = opts.aiMaster !== undefined ? Boolean(opts.aiMaster) : !opts.ai && !process.env.NODE_TEST_CONTEXT;
    ai.master.isTradingDay = (d) => nseCalendar.isTradingDay(d);
  }

  // the account and trading (Zerodha). Reads always; writes only while its switch is on.
  // Tests and simulators pass their own fetch: then orders go to the fake, never to Zerodha.
  const trading = /** @type {TradingPlus} */ (
    opts.trading ||
    new TradingService({
      dir: dataDir,
      store,
      market,
      docs,
      fetchImpl: opts.tradingFetch || opts.marketFetch,
      now: opts.now,
      gapMs: opts.marketGaps ? 0 : undefined,
    }));
  // 9 Dec 2026: the daily goal counts only NSE trading days (from 9:00 AM IST); tests keep weekdays unless they pass a calendar
  if (trading && !trading.isTradingDay && !opts.trading) trading.isTradingDay = (/** @type {string} */ d) => nseCalendar.isTradingDay(d);
  // 9 Dec 2026, the owner: Trading ON at 9:15 AM and OFF at 3:25 PM on each NSE trading day, OFF on weekends and holidays, by
  // itself (trading/service.js autoSwitchTick); a change by hand is never undone the same day. Every account: the site's and each
  // person's own (accounts.js). Not under tests unless asked (opts.autoSwitch).
  const autoSwitchAll = () => {
    const list = [trading];
    try {
      if (typeof accounts !== "undefined" && accounts && accounts._services) for (const t of accounts._services.values()) list.push(/** @type {TradingPlus} */ (t));
    } catch (_) {
      /* accounts not ready yet */
    }
    for (const t of list) {
      if (!t || typeof t.autoSwitchTick !== "function") continue;
      if (!t.isTradingDay) t.isTradingDay = (/** @type {string} */ d) => nseCalendar.isTradingDay(d);
      try {
        t.autoSwitchTick();
      } catch (err) {
        (opts.log || console).error(`[trading] the switch's schedule: ${err && err.message ? err.message : err}`);
      }
    }
  };
  if (opts.autoSwitch === true || (opts.autoSwitch !== false && !process.env.NODE_TEST_CONTEXT && !opts.trading)) {
    const autoTimer = setInterval(autoSwitchAll, 20000);
    if (autoTimer.unref) autoTimer.unref();
    setTimeout(autoSwitchAll, 3000).unref?.();
  }
  // 6 Dec 2026 (server/trading/lease.js): one server sends AUTOMATIC orders on this data folder's Zerodha account. A second
  // DrishtiAI started on the same data (an overlapping pm2 restart, a start by hand) stands by and says so. Pressed orders never ask.
  // 2 Jan 2027 (server/clone/standby.js): an imported copy, or a retired server, sends nothing by itself until the owner says it is live
  const standby = new Standby(dataDir);
  const parked = () => standby.why();
  const tradingLease = opts.tradingLease || new TradingLease({ file: path.join(dataDir, "trading.lease"), now: opts.now, log: opts.log || console, standby: parked });
  if (ai.master) ai.master.parked = parked;
  if (trading) trading.parked = parked;

  // A person's OWN Zerodha account (server/accounts.js): someone on the admin list, switched on by the owner, connects
  // their own Kite ID and trades on it — their key, their switch, their limits, their audit trail. Each gets a trading
  // service of their own; the owner's (above) is untouched. And each person's preferences for the private area.
  const accounts =
    opts.accounts ||
    new Accounts({
      docs: store.docs,
      secrets: { encrypt: (/** @type {string} */ t) => encrypt(t, settingsKey), decrypt: (/** @type {string} */ b) => decrypt(b, settingsKey) },
      market,
      dataDir,
      isAdmin: (/** @type {string} */ email) => roleOf(email) === "admin",
      fetchImpl: /** @type {typeof fetch | undefined} */ (/** @type {unknown} */ (opts.tradingFetch || opts.marketFetch)),
      now: opts.now,
      log: opts.log || console,
      gapMs: opts.marketGaps ? 0 : undefined,
    });
  accounts.parked = parked;
  const prefs = opts.prefs || new Prefs({ docs: store.docs });

  // What AI Live and AI Research may know about the trader, READ-ONLY: this stock's position and the
  // available margin. Nothing here places, changes or cancels anything; a failure is simply "not known".
  /** @type {AccountRead | null} */
  let accountRead = null; // shared for 15 seconds: the page's pulse asks every 20, for every stock it opens
  ai.ensemble.account = async (/** @type {string} */ symbol) => {
    try {
      const nowMs = Date.now();
      if (!accountRead || nowMs - accountRead.at > 15000) accountRead = { at: nowMs, ask: Promise.all([trading.funds(), trading.positions()]) };
      const [f, p] = await accountRead.ask;
      const row = ((p && p.net) || []).find((/** @type {Held} */ x) => x.symbol === symbol && Number(x.quantity) !== 0) || null;
      const eq = f && f.equity && f.equity.available ? f.equity.available : null;
      const available = eq ? (Number.isFinite(eq.live) ? eq.live : eq.cash) : null;
      return { position: row ? { quantity: row.quantity, average: row.average, product: row.product, pnl: row.pnl } : null, funds: { available: Number.isFinite(available) ? available : null, net: f && f.equity ? f.equity.net : null } };
    } catch (_) {
      return null;
    }
  };

  // Trade Analysis: one report per trading day, saved by itself at 3:45 PM IST and editable by hand.
  // It reads the owner's own closed trades, margin and positions through this narrow door — read-only.
  const istDay = (/** @type {number} */ ms) => new Date(ms + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  const analysis =
    opts.analysis ||
    new DayAnalysis({
      docs: store.docs,
      ai,
      now: opts.now,
      log: opts.log || console,
      source: {
        async closedTrips(/** @type {string} */ date, /** @type {{ stored?: boolean }} */ { stored = false } = {}) {
          // Zerodha only ever returns today's trades: bring them into the journal first, when connected (not for an old day
          // being replayed: `stored` reads the journal only, 6 Dec 2026)
          if (!stored && market.kiteAuth()) {
            try {
              trading.journal.ingestKite(/** @type {Parameters<typeof trading.journal.ingestKite>[0]} */ (/** @type {unknown} */ (await trading.trades())));
            } catch (_) {
              /* the stored journal still holds the earlier fills */
            }
          }
          return /** @type {Trip[]} */ (/** @type {unknown} */ (trading.journal
            .trips({})))
            .filter((/** @type {Trip} */ t) => !t.open && t.exitAt && istDay(t.exitAt) === date)
            .map((/** @type {Trip} */ t) => /** @type {import("./analysis/service").Trip} */ (/** @type {unknown} */ ({ ...t, parts: t.parts || chargeParts(/** @type {Parameters<typeof chargeParts>[0]} */ (/** @type {unknown} */ (t))) }))); // the journal's own heads: corrected to Console's when a ledger or P&L statement was read
        },
        // that day's 1-minute bars, for the Execution Lab's replay
        minuteBars: (/** @type {string} */ symbol, /** @type {number} */ fromMs, /** @type {unknown} */ toMs) => market.minuteBarsBetween(symbol, fromMs, /** @type {number} */ (toMs)),
        // is Zerodha connected (the replay of old days needs it; 6 Dec 2026)
        connected: () => Boolean(market.kiteAuth()),
        // the live board's recorded flights of that day (signals, levels, alerts), for the day snapshot's timeline.
        // `flight` is created further down; this is only called later, by the sweep or a request.
        flightDay: (/** @type {string} */ date) => flight.day(date),
        // the Journal's own days (what was booked, replayed or not) and the day's events, for the Retrospective
        journalDays(/** @type {string} */ fromDay, /** @type {string} */ toDay) {
          return trading.journal.days({ fromDay, toDay }).days.map((/** @type {DaysDay} */ d) => ({ date: d.date, net: d.net, gross: d.gross, charges: d.charges, trades: d.trades }));
        },
        events() {
          const ex = expiryCal.view();
          const expiries = (ex.exchanges || []).flatMap((/** @type {ExchangeRows} */ e) => (e.rows || []).map((/** @type {{ date: string, kind: string }} */ r) => ({ date: r.date, kind: r.kind, exchange: e.id })));
          return { expiries, custom: autopilot.customEvents() };
        },
        // the daily goal's percentages (target and stop), for the lab's "after the stop / target" flags
        discipline: () => trading._discipline(),
        // the days that have closed trades in the journal (for saving the days that were missed)
        daysWithTrips(/** @type {string} */ fromDate, /** @type {string} */ toDate) {
          /** @type {Set<string>} */ const set = new Set();
          for (const t of trading.journal.trips({})) {
            if (t.open || !t.exitAt) continue;
            const d = istDay(t.exitAt);
            if (d >= fromDate && d <= toDate) set.add(d);
          }
          return [...set].sort();
        },
        async funds() {
          const f = await trading.funds();
          return f && f.equity ? f.equity : null;
        },
        async positions() {
          const p = await trading.positions();
          return ((p && p.net) || []).filter((/** @type {Held} */ x) => Number(x.quantity) !== 0).map((/** @type {Held} */ x) => ({ symbol: x.symbol, quantity: x.quantity, product: x.product }));
        },
        async market() {
          const q = await market.quotes(["NIFTY 50"]);
          const n = q && q.quotes ? q.quotes["NIFTY 50"] : null;
          return n && Number.isFinite(n.changePct) ? { niftyChangePct: n.changePct } : null;
        },
      },
    });
  if (opts.analysisAuto !== false) analysis.start();
  // a tradebook import: the Day book saves the new days, and the lab replays the recent ones, at once (not on the next hourly sweep)
  trading.onJournalImport = async () => {
    for (let i = 0; i < 25; i += 1) if (!(await analysis.backfill()).length) break; // 20 days a round, until none is missing
    for (let i = 0; i < 25; i += 1) if (!(await analysis.refresh()).length) break; // …and the saved days the import changed
    await analysis.labBackfill({ max: 10 });
    await analysis.snapshotBackfill({ max: 10 });
  };
  // a ledger matched to the journal: the Day book re-reads the days whose charges changed
  trading.onJournalMatch = async (/** @type {string[]} */ days) => {
    for (const day of days) await /** @type {Promise<unknown>} */ (analysis.capture(day, { by: "manual" })).catch(() => {});
  };
  // figures are no longer entered by hand: days edited by hand in an earlier version are rebuilt from the journal once
  if (typeof analysis.dropHandFigures === "function") analysis.dropHandFigures().catch((/** @type {Error} */ err) => (opts.log || console).error(`[analysis] ${err.message}`));

  // the live call mentions the latest world brief when it argues against a trade
  if (market && typeof ai.worldSummary === "function") market.worldProvider = () => ai.worldSummary();

  /* --- Google credentials: the database wins, environment variables fill the gaps */
  function credentials() {
    const s = store.data.settings;
    let secret = "";
    let fromDb = false;
    if (s.googleClientSecretEnc) {
      try {
        secret = decrypt(s.googleClientSecretEnc, settingsKey);
        fromDb = true;
      } catch (_) {
        secret = ""; // key changed or file damaged: treat as not set
      }
    }
    if (s.googleClientId) fromDb = true;
    const id = s.googleClientId || env.GOOGLE_CLIENT_ID || "";
    if (!secret) secret = env.GOOGLE_CLIENT_SECRET || "";
    return { id, secret, source: id && secret ? (fromDb ? "database" : "environment") : "none" };
  }
  const isConfigured = () => {
    const c = credentials();
    return Boolean(c.id && c.secret);
  };

  // First-run guard: until Google is configured, saving credentials needs a
  // one-time token that is only ever printed to the server console.
  let setupToken = isConfigured() ? null : env.SETUP_TOKEN || randomToken(18);

  /* --- who is this? */
  // One person, however they arrive: the same mailbox is the same user whether they came through Google, a
  // password or an emailed code, and spellings of one mailbox (capitals; for Gmail dots, +tags, googlemail.com)
  // are one mailbox. Returns the address as it is LISTED (the superadmin's, or the admin list's), which is the
  // key of every record about that person, or null when they are not allowed in.
  function identify(/** @type {string} */ email) {
    const c = canonicalEmail(email);
    if (!c) return null;
    if (c === canonicalEmail(SUPERADMIN_EMAIL)) return { email: SUPERADMIN_EMAIL, role: "superadmin", owner: true };
    const a = store.data.admins.find((/** @type {Shape} */ x) => canonicalEmail(x.email) === c);
    // a person the owner has made a superadmin: the same role, but never the owner
    return a ? { email: a.email, role: a.role === "superadmin" ? "superadmin" : "admin", owner: false } : null;
  }
  const roleOf = (/** @type {string} */ email) => identify(email)?.role || null;

  // Signing out ends that session for good (28 Dec 2026): until now it only cleared the cookie in that browser, and a copy
  // of the cookie taken earlier went on working for up to a week. Each signed-out cookie's fingerprint is kept until the
  // cookie would have expired anyway (in the store, so a restart does not bring it back).
  const fingerprint = (/** @type {unknown} */ raw) => require("crypto").createHash("sha256").update(String(raw)).digest("hex").slice(0, 32);
  const signedOut = new Map((Array.isArray(store.data.signedOut) ? store.data.signedOut : []).map((/** @type {{ h: string, until: number }} */ x) => [x.h, x.until]));
  function endSession(/** @type {unknown} */ raw) {
    if (!raw) return;
    const t = Date.now();
    signedOut.set(fingerprint(raw), t + SESSION_TTL * 1000);
    for (const [h, until] of signedOut) if (until <= t || signedOut.size > 2000) signedOut.delete(h);
    store.update((d) => {
      d.signedOut = [...signedOut].map(([h, until]) => ({ h, until }));
    });
  }

  function currentUser(/** @type {Req} */ req) {
    const raw = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    const p = verify(raw, sessionKey);
    // (a cookie signed for another purpose — the Zerodha hand-over carries "state" — is never a session)
    if (!p || !p.email || p.state) return null;
    if (signedOut.size && signedOut.has(fingerprint(raw))) return null;
    const id = identify(p.email); // looked up every time: removing an admin takes effect at once
    if (!id) return null;
    // "sign out everywhere" and a changed password raise this number; older cookies stop working
    if ((p.v || 0) !== (store.data.users[id.email]?.sessionVer || 0)) return null;
    return {
      email: id.email,
      name: String(p.name || ""),
      picture: /^https:\/\//.test(p.picture || "") ? p.picture : "",
      role: id.role,
      owner: Boolean(id.owner),
    };
  }

  /* --- the audit trail, and signing someone in */
  function audit(/** @type {Req} */ req, /** @type {string} */ type, /** @type {string} */ email, /** @type {Extra} */ extra = {}) {
    store.update((d) => {
      if (!Array.isArray(d.audit)) d.audit = [];
      /** @type {unknown[]} */ (d.audit).push({
        at: new Date(authNow()).toISOString(),
        type,
        email: logSafe(email).slice(0, 120),
        ip: logSafe(req && req.ip).slice(0, 60),
        ua: logSafe(req && req.get && req.get("user-agent")).slice(0, 90),
        ...extra,
      });
      if (d.audit.length > AUDIT_KEEP) d.audit.splice(0, d.audit.length - AUDIT_KEEP);
    });
  }

  /** The one place a session starts: Google, a password and an emailed code all end here. */
  function startSession(/** @type {Req} */ req, /** @type {Response2} */ res, /** @type {{ email: string, role: string, owner: boolean }} */ id, /** @type {{ method: string, remember?: boolean, quiet?: boolean, name?: string, picture?: string }} */ { method, remember = true, quiet = false, name, picture } = /** @type {{ method: string }} */ ({})) {
    const rec = store.data.users[id.email] || {};
    if (!quiet) {
      store.update((d) => {
        const users = /** @type {Record<string, object>} */ (d.users);
        users[id.email] = { ...(users[id.email] || {}), lastLogin: new Date(authNow()).toISOString() };
      });
    }
    const who = name !== undefined ? name : rec.name || id.email.split("@")[0]; // by email there is no profile name: show the part before the @
    const pic = picture !== undefined ? picture : rec.picture || "";
    const ttl = remember ? SESSION_TTL : SHORT_SESSION_TTL;
    res.append(
      "Set-Cookie",
      cookie(SESSION_COOKIE, sign({ email: id.email, name: who, picture: pic, v: rec.sessionVer || 0 }, sessionKey, ttl), {
        maxAge: /** @type {number} */ (remember ? SESSION_TTL : undefined),
        secure: isSecure(req),
      })
    );
    if (!quiet) audit(req, "signin", id.email, { method });
  }
  const authNow = () => (opts.authNow ? opts.authNow() : Date.now());

  // the sign-in address to put in emailed links: what the owner set, else PUBLIC_ORIGIN, else — only on a
  // development machine, or for the signed-in owner — this request's own address. Never an outsider's Host header.
  function trustedOrigin(/** @type {Req} */ req, /** @type {{ owner?: boolean }} */ { owner = false } = {}) {
    const set = store.data.settings.publicUrl;
    if (set) return set;
    if (env.PUBLIC_ORIGIN) return String(env.PUBLIC_ORIGIN).replace(/\/$/, "");
    if (owner || isLocalHost(/** @type {string} */ (req.get("host")))) return `${req.protocol}://${req.get("host")}`;
    return null;
  }

  // outgoing email (sign-in links and codes, invitations, notices); the owner sets the server in the admin panel
  const secretBox = { encrypt: (/** @type {unknown} */ t) => encrypt(/** @type {string} */ (t), settingsKey), decrypt: (/** @type {unknown} */ b) => decrypt(/** @type {string} */ (b), settingsKey) };
  const mailer = opts.mailer || new Mailer({ store, secrets: secretBox, env, createTransport: opts.mailTransport, log: opts.log || console });

  const origin = (/** @type {Req} */ req) =>
    (env.PUBLIC_ORIGIN || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "");
  const redirectUri = (/** @type {Req} */ req) => `${origin(req)}/api/auth/google/callback`;
  const isSecure = (/** @type {Req} */ req) => req.protocol === "https";

  /* --------------------------------------------------------- express */
  const app = safeRoutes(express()); // 28 Dec 2026: an async handler that throws is answered, never the end of the process
  app.disable("x-powered-by");
  // Exchange time (23 Nov 2026): this server's clock corrected by time servers (clock.js). The receive moment of a clock
  // request is stamped HERE, before any other work, so the page's arithmetic can take the server's own handling time out.
  const exchangeClock = opts.exchangeClock || new ExchangeClock({ log: opts.log || console });
  app.use("/api/admin/clock", (req, res, next) => {
    /** @type {Req & { clockT1?: number }} */ (req).clockT1 = exchangeClock.exchangeNow();
    next();
  });
  // pm2 and .env give every value as text. Express reads the TEXT "1" as an address list, not
  // as "one proxy hop", so "true" and a plain number are turned into numbers here.
  if (env.TRUST_PROXY) {
    const hops = String(env.TRUST_PROXY).trim();
    app.set("trust proxy", hops === "true" ? 1 : /^\d+$/.test(hops) ? Number(hops) : env.TRUST_PROXY);
  }

  // The front guard (server/shield.js, 5 Dec 2026): before anything else reads the request, an address with CR/LF or other
  // control characters (raw or %-encoded), "..", a foreign Host header or an unused method is refused; when the server falls
  // behind under a flood, visitors who are not signed in get a quick "try again" (503) so the process never piles up work
  // until it falls over, and one address cannot hold dozens of requests open. SHIELD=off in server/.env switches it off.
  const shield =
    opts.shield === false || String(env.SHIELD || "").toLowerCase() === "off"
      ? null
      : createShield({ env, who: (/** @type {Req} */ req) => (parseCookies(req.headers.cookie)[SESSION_COOKIE] ? currentUser(req) : null), lag: /** @type {undefined} */ (opts.shieldLag) });
  if (shield) app.use(shield.middleware);
  // 6 Dec 2026 (real-time rebuild): a request from a page is served in the "interactive" lane of the Zerodha budget
  // (kite-governor.js): after orders and protection, before scheduled jobs
  // A plain page view (GET) is marked "display": only it may be served an account read a moment old (trading/readcache.js)
  app.use((req, res, next) => withPriority("interactive", /** @type {() => Promise<unknown>} */ (/** @type {unknown} */ (next)), { display: req.method === "GET" || req.method === "HEAD" }));

  // baseline headers on everything
  app.use((req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Permissions-Policy": "geolocation=(), microphone=(), camera=(), payment=(), usb=()",
      "Cross-Origin-Opener-Policy": "same-origin",
      "X-DNS-Prefetch-Control": "off",
      // 5 Dec 2026: no Flash/PDF cross-domain policy files are honoured for this site
      "X-Permitted-Cross-Domain-Policies": "none",
    });
    // over HTTPS, the browser is told to use nothing else for a year
    if (isSecure(req)) res.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    next();
  });

  // Flood control in front of the API. Someone who is not signed in gets a small budget per
  // address (enough to sign in, far too little to hammer the server); a signed-in person gets room
  // for the live pages' polling — counted per person, not per address, and wide enough for the
  // terminal open in several tabs at once. The long-lived streams count once.
  // (Behind nginx, TRUST_PROXY makes req.ip the visitor's address, not nginx's.)
  const anonBudget = budget(Number(env.RATE_ANON_PER_MIN) || 90, 60000);
  const userBudget = budget(Number(env.RATE_USER_PER_MIN) || 3000, 60000);
  app.use("/api", (req, res, next) => {
    if (opts.rateLimit === false) return next();
    const user = parseCookies(req.headers.cookie)[SESSION_COOKIE] ? currentUser(req) : null;
    const wait = user ? userBudget(`u:${user.email}`) : anonBudget(`a:${addressKey(/** @type {string} */ (req.ip))}`);
    if (!wait) return next();
    res.set("Retry-After", String(wait));
    res.status(429).json({ error: "rate_limited", message: "Too many requests. Please wait a moment." });
  });

  // the private area and the API: never cached, never indexed, never framed
  app.use((req, res, next) => {
    if (isAdminPath(req.path) || req.path.startsWith("/api/")) {
      res.set({
        "Cache-Control": "no-store",
        // 28 Nov 2026: the older forms of "never keep a copy" too, for any cache or proxy on the way
        Pragma: "no-cache",
        Expires: "0",
        "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet, noimageindex",
        "X-Frame-Options": "DENY",
        // shield v2 (28 Dec 2026): a full policy. The pages run only this site's own scripts; the API's answers run nothing.
        "Content-Security-Policy": req.path.startsWith("/api/") ? API_CSP : PRIVATE_CSP,
        // no other site may load these answers into its own pages, and each page gets a process of its own
        "Cross-Origin-Resource-Policy": "same-origin",
        "Origin-Agent-Cluster": "?1",
      });
    } else {
      // the public site (5 Dec 2026): scripts and styles only from here (and Google's fonts and analytics), never framed —
      // the same rules nginx adds when it serves these files itself (server/shield.js PUBLIC_CSP)
      res.set(PUBLIC_HEADERS);
    }
    next();
  });

  // WhatsApp Cloud API webhook (server/whatsapp.js): Meta calls it with every message to the bot.
  // It needs the raw body for the signature check, so it sits before the JSON parser and the CSRF
  // rule (Meta cannot send our header). A wrong signature is refused; only the owner's number is
  // ever answered.
  /** @type {WhatsAppService2 | null} */ let whatsappRef = null;
  const waLimit = limiter(120, 60 * 1000);
  app.get("/api/whatsapp/webhook", waLimit, (req, res) => {
    const c = whatsappRef ? whatsappRef.verify(/** @type {Record<string, string>} */ (req.query || {})) : null;
    if (!c) return res.status(403).type("text/plain").send("forbidden");
    res.type("text/plain").send(c);
  });
  app.post("/api/whatsapp/webhook", waLimit, express.raw({ type: () => true, limit: "512kb" }), (req, res) => {
    if (!whatsappRef || !Buffer.isBuffer(req.body) || !whatsappRef.signed(req.body, req.get("x-hub-signature-256"))) return res.status(401).end();
    let body;
    try {
      body = JSON.parse(req.body.toString("utf8"));
    } catch (_) {
      return res.status(400).end();
    }
    res.status(200).end(); // Meta wants a quick 200; the reply goes out as a new message
    whatsappRef.receive(body).catch((err) => console.warn(`[whatsapp] ${logSafe(err && err.message)}`));
  });

  // the review of several loan documents, a loan's details and the trading-skills file (it could not be saved, 31 Dec 2026) are longer than an ordinary request
  app.use(["/api/admin/loans/documents/apply-all", "/api/admin/ai/skills", /^\/api\/admin\/loans\/[^/]+\/details$/], express.json({ limit: "96kb" }));

  app.use(express.json({ limit: "10kb" }));

  // a slow API answer is logged with its path, so a sluggish page can be traced to its cause
  app.use("/api", (req, res, next) => {
    const t0 = Date.now();
    res.on("finish", () => {
      const ms = Date.now() - t0;
      metrics.inc("http.answers");
      if (res.statusCode >= 500 && res.statusCode !== 503) metrics.inc("http.failed"); // 503: not ready or not connected, said as such
      if (isSlow(ms, req, String(res.getHeader("Content-Type") || ""))) console.warn(`[slow] ${logSafe(req.method)} ${logSafe(req.baseUrl + req.path)} took ${(ms / 1000).toFixed(1)} s (${res.statusCode})`);
    });
    next();
  });

  // CSRF: a state-changing request must carry a header a cross-site form cannot
  // set, and, when the browser sends an Origin, it must be this site.
  let brainPort = 0; // where this server listens, for the questions it asks itself (scheduled questions)
  app.use("/api", (req, res, next) => {
    brainPort = brainPort || Number(req.socket.localPort) || 0;
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    const o = req.get("origin");
    let sameOrigin = true;
    if (o) {
      try {
        sameOrigin = new URL(o).host === req.get("host");
      } catch (_) {
        sameOrigin = false;
      }
    }
    if (req.get("x-requested-with") !== "vpt" || !sameOrigin) {
      return res.status(403).json({ error: "csrf", message: "Request blocked." });
    }
    next();
  });

  // Which requests are a person pressing a button: a signed-in, state-changing request with the site's header (CSRF above). Whatever such a
  // request starts keeps that. The co-pilot's automatic readings (its Go live mode) come as the same kind of request with a reason other than
  // "manual": they are NOT a click. A page that is only being read (GET) is not one either. With the Desk's AI button ON for the stock
  // in front of them (`desk: true`, 1 Jan 2027) the page's own readings are allowed in a "desk" context (server/ai/spend.js).
  app.use("/api", (req, res, next) => {
    const g = ai.guard;
    // the site's own pages say when somebody has just used them (src/admin/api.js): the owner's activity keeps the AI switch on
    if (ai.master && req.get("x-active")) {
      const u = currentUser(req);
      if (u && u.role === "superadmin") ai.master.touch();
    }
    const route = `${req.method} ${logSafe(req.baseUrl + req.path)}`;
    const user = ["GET", "HEAD", "OPTIONS"].includes(req.method) ? null : currentUser(req);
    const auto = Boolean(user && req.path.startsWith("/admin/ai/live/") && req.body && req.body.reason && req.body.reason !== "manual");
    // opening a stock on the Desk is not a click either: it is its own kind of request, which the evidence desk may answer with ONE
    // AI read of that stock when its own test says the AI is needed (the owner's instruction; server/ai/spend.js, server/evidence.js)
    const opened = Boolean(user && req.method === "POST" && /^\/admin\/market\/evidence\/[^/]+\/open$/.test(req.path));
    g.run(/** @type {{ click: boolean, opened?: boolean, desk?: boolean, by?: string, route: string }} */ (opened ? { click: false, opened: true, by: /** @type {{ email: string }} */ (user).email, route } : user && !auto ? { click: true, by: user.email, route } : { click: false, ...(auto && req.body.desk === true ? { desk: true } : {}), route }), /** @type {() => Promise<unknown>} */ (/** @type {unknown} */ (next)));
  });

  // The live hub (server/live.js): every successful state-changing request under /api/admin tells every open page which topics changed,
  // so they re-read at once; the watchers further down publish what no request caused. Registered before any route.
  const live = opts.liveHub || new LiveHub({ now: opts.now, log: opts.log || console });
  app.use("/api/admin", live.middleware());
  // 6 Dec 2026 (real-time rebuild): once-only trading actions (switch "idempotency"): a request with an Idempotency-Key header is
  // carried out once; the same key again (another tab, a double press, a retry) gets the first answer
  const idempotency = opts.idempotency || new Idempotency({ docs: store.docs, now: opts.now, flags, metrics, userOf: (/** @type {Req} */ req) => /** @type {NonNullable<ReturnType<typeof currentUser>>} */ (currentUser(req)) });
  app.use(["/api/admin/trading", "/api/admin/chattrade"], idempotency.middleware());
  // the warm start (switch "warmup"): while the first warm-up after a start runs, private API requests wait for it (up to 10 s)
  // instead of being served from a cold cache. Never held: the live channel, the build check, the switches, health and metrics,
  // the Kite login and its return (they must work for the warm-up to finish), and anything outside /api/admin.
  const warmup = opts.warmup || new Warmup({ now: opts.now, log: opts.log || console, metrics, publish: () => live.publish("health", "warmup") });
  const NEVER_HELD = /^\/(live|build|flags|metrics|warmup|health|market\/kite|accounts\/kite|alerts\/critical)(\/|$)/;
  app.use("/api/admin", warmup.gate((/** @type {Req} */ req) => NEVER_HELD.test(req.path || "")));
  // every saved record publishes its topic (server/live.js watchDocs): a change made by a timer, the clock or a learner reaches
  // the open pages at once, exactly as one made by a button does
  if (opts.liveDocs !== false) watchDocs(store.docs, live);

  const requireAdmin = (/** @type {Req} */ req, /** @type {Response2} */ res, /** @type {NextFunction} */ next) => {
    const u = currentUser(req);
    if (!u) return res.status(401).json({ error: "unauthenticated", message: "Please sign in." });
    /** @type {Signed} */ (req).user = u;
    next();
  };
  const requireSuper = (/** @type {Req} */ req, /** @type {Response2} */ res, /** @type {NextFunction} */ next) =>
    requireAdmin(req, res, () => {
      if (/** @type {Signed} */ (req).user.role !== "superadmin") {
        return res.status(403).json({ error: "forbidden", message: "Only the superadmin can do this." });
      }
      next();
    });
  // the owner alone: who is a superadmin is decided by one person, and a superadmin cannot make another
  const requireOwner = (/** @type {Req} */ req, /** @type {Response2} */ res, /** @type {Function} */ next) =>
    requireSuper(req, res, () => {
      if (!/** @type {Signed} */ (req).user.owner) return res.status(403).json({ error: "forbidden", message: "Only the owner can do this." });
      next();
    });

  // Whose account? The owner's is the site's own Zerodha connection; a person the owner has switched it on for gets
  // THEIR OWN (server/accounts.js). The account comes from the session and from nothing else; anyone else is refused.
  const requireTrader = (/** @type {Req} */ req, /** @type {Response2} */ res, /** @type {Function} */ next) =>
    requireAdmin(req, res, () => {
      if (/** @type {Signed} */ (req).user.role === "superadmin") {
        /** @type {Signed} */ (req).trading = trading;
        return next();
      }
      try {
        /** @type {Signed} */ (req).trading = accounts.tradingFor(/** @type {Signed} */ (req).user.email);
      } catch (err) {
        return res.status(err.status || 403).json({ error: err.code || "forbidden", message: err.message });
      }
      next();
    });

  // 6 Dec 2026 (real-time rebuild): the switches. Every signed-in page reads which are on; superadmins see the full list with
  // where each value comes from; only the owner changes one (null = back to the environment or the default).
  app.get("/api/admin/flags", requireAdmin, (req, res) => res.json({ on: flags.client(), ...(/** @type {Signed} */ (req).user.role === "superadmin" ? { flags: flags.list() } : {}) }));
  app.put("/api/admin/flags/:name", requireOwner, limiter(60, 10 * 60 * 1000), (req, res) => {
    try {
      const v = req.body && Object.prototype.hasOwnProperty.call(req.body, "on") ? req.body.on : null;
      res.json({ on: flags.client(), flags: flags.set(req.params.name, v, /** @type {Signed} */ (req).user.email) });
    } catch (err) {
      res.status(err.status || 400).json({ error: err.code || "invalid", message: err.message });
    }
  });

  /* ------------------------------------------------------- public API */

  // What the public site needs: the analytics ID (never on a local machine,
  // never for a signed-in admin, so neither pollutes the page counts).
  app.get("/api/public-config", (req, res) => {
    const id = store.data.settings.gaMeasurementId;
    const skip = isLocalHost(/** @type {string} */ (req.get("host"))) || Boolean(currentUser(req));
    // (the public navbar's sign-in icon and its switch were removed on 28 Nov 2026: the owner opens the private area by its address)
    res.json({ ga: id && !skip ? id : null });
  });

  app.get("/api/auth/status", (req, res) => {
    // Google or a working email setup is enough to sign in; the first-run page appears only when neither is
    const configured = isConfigured() || mailer.configured();
    const u = currentUser(req);
    res.json({
      configured,
      needsSetup: !configured,
      // trader: this person may use their OWN Zerodha account here (the owner uses the site's own connection)
      user: u ? { ...u, hasPassword: Boolean(store.data.users[u.email]?.passwordHash), trader: u.role !== "superadmin" && accounts.allowed(u.email) } : null,
      methods: emailAuth.methods(),
      captcha: emailAuth.captchaOn(), // the email sign-in asks for a security check (a picture and a proof of work)
      emailReady: mailer.configured(), // links by email can be sent (to choose or reset a password)
    });
  });

  app.get("/api/auth/google/start", limiter(30, 15 * 60 * 1000), (req, res) => {
    const c = credentials();
    if (!c.id || !c.secret) return res.redirect(`${ADMIN_BASE}?error=not-configured`);
    if (!emailAuth.methods().google) return res.redirect(`${ADMIN_BASE}?error=google-off`);
    const state = randomToken(18);
    const nonce = randomToken(18);
    res.append(
      "Set-Cookie",
      cookie(OAUTH_COOKIE, sign({ state, nonce }, sessionKey, OAUTH_TTL), {
        maxAge: OAUTH_TTL,
        path: "/api/auth/google",
        secure: isSecure(req),
      })
    );
    res.redirect(makeGoogle(c.id, c.secret, redirectUri(req)).authUrl({ state, nonce }));
  });

  app.get("/api/auth/google/callback", limiter(30, 15 * 60 * 1000), async (req, res) => {
    const clear = cookie(OAUTH_COOKIE, "", { maxAge: 0, path: "/api/auth/google", secure: isSecure(req) });
    const fail = (/** @type {string} */ code) => {
      res.append("Set-Cookie", clear);
      res.redirect(`${ADMIN_BASE}?error=${code}`);
    };

    if (req.query.error) return fail("denied");
    const c = credentials();
    if (!c.id || !c.secret) return fail("not-configured");

    const pending = verify(parseCookies(req.headers.cookie)[OAUTH_COOKIE], sessionKey);
    if (!pending || typeof req.query.state !== "string" || !safeEqual(req.query.state, pending.state)) {
      return fail("state");
    }
    if (typeof req.query.code !== "string") return fail("google");
    // the owner's "Connect Google Drive" comes back here too (one address is registered at Google): it starts no session and signs nobody in
    if (pending.drive) {
      const u = currentUser(req);
      if (!u || !u.owner) return fail("unauthorized");
      const why = await clone.connected(req.query.code, redirectUri(req));
      audit(req, "backup_drive", u.email, { ok: !why });
      res.append("Set-Cookie", clear);
      return res.redirect(`${ADMIN_BASE}?part=settings#data`);
    }

    /** @type {Profile | undefined} */ let profile;
    try {
      profile = await makeGoogle(c.id, c.secret, redirectUri(req)).exchange(req.query.code);
    } catch (err) {
      console.error("[auth] Google exchange failed:", err.message);
      return fail("google");
    }
    if (!profile.nonce || !safeEqual(profile.nonce, pending.nonce)) return fail("state");
    if (!profile.emailVerified) return fail("unverified");

    const id = identify(profile.email);
    if (!id) {
      console.warn(`[auth] sign-in refused for ${logSafe(normaliseEmail(profile.email))}: not an admin`);
      audit(req, "signin_failed", canonicalEmail(profile.email), { method: "google", known: false });
      return fail("unauthorized");
    }

    // the same person as any password or code they use: one record, merged (never replaced)
    store.update((d) => {
      const users = /** @type {Record<string, UserRec>} */ (d.users);
      users[id.email] = {
        ...(users[id.email] || {}),
        name: profile.name || users[id.email]?.name || "",
        picture: profile.picture,
        googleAt: new Date().toISOString(),
        emailVerifiedAt: users[id.email]?.emailVerifiedAt || new Date().toISOString(),
      };
    });
    startSession(req, res, id, { method: "google", name: profile.name, picture: profile.picture });
    res.append("Set-Cookie", clear);
    res.redirect(ADMIN_BASE);
  });

  app.post("/api/auth/logout", (req, res) => {
    const u = currentUser(req);
    if (u) audit(req, "signout", u.email, {});
    if (u) endSession(parseCookies(req.headers.cookie)[SESSION_COOKIE]);
    res.append("Set-Cookie", cookie(SESSION_COOKIE, "", { maxAge: 0, secure: isSecure(req) }));
    res.json({ ok: true });
  });

  // Sign in with an email address (password or emailed code), account security, and the admin panel's
  // "Email & sign-in" settings: server/email-auth.js
  const emailAuth = mountEmailAuth(app, {
    captcha: opts.captcha, // false: off (tests of the email routes); otherwise the security gate is always on
    store,
    mailer,
    sessionKey,
    limiter,
    requireAdmin,
    requireSuper,
    identify,
    startSession,
    trustedOrigin,
    audit,
    googleReady: isConfigured,
    encrypt: (/** @type {unknown} */ t) => encrypt(/** @type {string} */ (t), settingsKey),
    envMailReady: () => Boolean(env.SMTP_HOST && EMAIL_RE.test(String(env.SMTP_FROM || env.SMTP_USER || ""))),
    envOrigin: Boolean(env.PUBLIC_ORIGIN),
    now: authNow,
    log: opts.log || console,
  });

  /* ---------------------------------------------------- first-run setup */
  app.post("/api/setup", limiter(10, 15 * 60 * 1000), (req, res) => {
    if (!setupToken) {
      return res.status(409).json({ error: "already_configured", message: "Google sign-in is already set up." });
    }
    /** @type {Partial<NonNullable<typeof req.body>>} */ const b = req.body || {};
    if (!safeEqual(String(b.token || ""), setupToken)) {
      return res.status(403).json({ error: "bad_token", message: "That setup token is not right." });
    }
    const problem = validateGoogle(b.googleClientId, b.googleClientSecret, true);
    if (problem) return res.status(400).json({ error: "invalid", message: problem });
    const ga = String(b.gaMeasurementId || "").trim().toUpperCase();
    if (ga && !GA_RE.test(ga)) {
      return res.status(400).json({ error: "invalid", message: "That Google Analytics ID does not look right (expected G-XXXXXXXXXX)." });
    }
    store.update((d) => {
      d.settings.googleClientId = String(b.googleClientId).trim();
      d.settings.googleClientSecretEnc = encrypt(String(b.googleClientSecret).trim(), settingsKey);
      if (ga) d.settings.gaMeasurementId = ga;
    });
    setupToken = null; // single use
    res.json({ ok: true });
  });

  /* ----------------------------------------------------- admin: settings */
  function validateGoogle(/** @type {string} */ clientId, /** @type {string} */ clientSecret, /** @type {boolean} */ secretRequired) {
    if (!CLIENT_ID_RE.test(String(clientId || "").trim())) {
      return "The Client ID should end in .apps.googleusercontent.com.";
    }
    const s = String(clientSecret || "").trim();
    if (secretRequired || s) {
      if (!CLIENT_SECRET_RE.test(s)) return "The Client Secret looks wrong (8–200 characters, no spaces).";
    }
    return null;
  }

  app.get("/api/admin/settings", requireAdmin, (req, res) => {
    const c = credentials();
    res.json({
      googleClientId: c.id,
      googleSecretSet: Boolean(c.secret), // the secret itself is never sent to a browser
      googleSource: c.source,
      gaMeasurementId: store.data.settings.gaMeasurementId || "",
    });
  });

  app.put("/api/admin/settings/google", requireSuper, (req, res) => {
    /** @type {Partial<NonNullable<typeof req.body>>} */ const b = req.body || {};
    const hadSecret = Boolean(credentials().secret);
    const newSecret = String(b.googleClientSecret || "").trim();
    const problem = validateGoogle(b.googleClientId, newSecret, !hadSecret);
    if (problem) return res.status(400).json({ error: "invalid", message: problem });
    store.update((d) => {
      d.settings.googleClientId = String(b.googleClientId).trim();
      if (newSecret) d.settings.googleClientSecretEnc = encrypt(newSecret, settingsKey);
    });
    console.log(`[settings] Google credentials updated by ${/** @type {Signed} */ (req).user.email}`);
    res.json({ ok: true });
  });

  app.put("/api/admin/settings/analytics", requireSuper, (req, res) => {
    const id = String(req.body?.gaMeasurementId || "").trim().toUpperCase();
    if (id && !GA_RE.test(id)) {
      return res.status(400).json({ error: "invalid", message: "That does not look like a GA4 measurement ID (G-XXXXXXXXXX)." });
    }
    store.update((d) => {
      d.settings.gaMeasurementId = id;
    });
    console.log(`[settings] Analytics ID ${id ? "set" : "cleared"} by ${/** @type {Signed} */ (req).user.email}`);
    res.json({ ok: true, gaMeasurementId: id });
  });

  /* ------------------------------------------------ stock report: holidays */
  // The official copies the server has fetched, and when each source was last checked.
  // `nse` (23 Nov 2026): NSE's own trading-holiday list — the one the server's trading-day rules use — with its check
  // against the built-in table.
  app.get("/api/admin/stock/holidays", requireAdmin, (req, res) => res.json({ ...holidays.snapshot(), nse: nseHolidays.snapshot() }));

  // Exchange time for the pages (23 Nov 2026): t1 = when this request arrived, t2 = when the answer leaves, both on this
  // server's corrected clock. The page computes its offset NTP-style: ((t1 − t0) + (t2 − t3)) / 2. Never cached.
  app.get("/api/admin/clock", requireAdmin, (req, res) => {
    const st = exchangeClock.status();
    res.set("Cache-Control", "no-store");
    res.json({ t1: /** @type {Req & { clockT1?: number }} */ (req).clockT1 || exchangeClock.exchangeNow(), source: st.source, accuracyMs: st.accuracyMs, offsetMs: st.offsetMs, syncedAt: st.syncedAt, zone: st.zone, t2: exchangeClock.exchangeNow() });
  });

  // The next trading session by NSE's calendar (23 Nov 2026): today's state, the next trading day after today with its
  // times, the days skipped and why, and whether the calendar is NSE's own list (verified) or the built-in table.
  app.get("/api/admin/market/next-session", requireAdmin, (req, res) => {
    res.json(nextSession({ now: opts.now ? opts.now() : exchangeClock.exchangeNow(), official: nseHolidays.snapshot() }));
  });

  // "Check now". Limited per client, and the service itself refuses to ask the
  // exchange more than once a minute.
  app.post("/api/admin/stock/holidays/refresh", requireAdmin, limiter(6, 10 * 60 * 1000), async (req, res) => {
    res.json(await holidays.refresh());
  });
  // "Check now" for NSE's own list (the BSE / NSE calendar's button). Limited the same way; the service itself asks NSE
  // at most once a minute and keeps the last good copy when NSE does not answer.
  app.post("/api/admin/stock/holidays/nse/refresh", requireAdmin, limiter(6, 10 * 60 * 1000), async (req, res) => {
    res.json({ nse: await nseHolidays.refresh() });
  });

  /* ------------------------------------------- superadmin: admin users */
  const adminRow = (/** @type {string} */ email, /** @type {string} */ role, /** @type {Partial<Shape>} */ extra = {}) => {
    const u = /** @type {Record<string, UserRec>} */ (store.data.users)[email] || {};
    const owner = email === SUPERADMIN_EMAIL;
    return {
      email,
      role,
      owner,
      locked: owner, // the owner cannot be removed or changed; a superadmin the owner made can be, by the owner
      lastLogin: u.lastLogin || null,
      hasPassword: Boolean(u.passwordHash),
      googleLinked: Boolean(u.googleAt),
      // too many wrong passwords: locked for a while (for one visitor or for everyone — server/email-auth.js counts both)
      lockedOut: Boolean(u.fails && u.fails.until > authNow()) || Boolean(emailAuth && typeof emailAuth.isLocked === "function" && emailAuth.isLocked(/** @type {Id} */ ({ email }))),
      ...extra,
    };
  };
  const isSuperRec = (/** @type {Shape} */ a) => a.role === "superadmin";
  const adminRows = () => [
    adminRow(SUPERADMIN_EMAIL, "superadmin"),
    // the superadmins first, then the admins, each in the order they were added
    ...[.../** @type {Shape[]} */ (store.data.admins).filter(isSuperRec), .../** @type {Shape[]} */ (store.data.admins).filter((/** @type {Shape} */ a) => !isSuperRec(a))].map((a) =>
      adminRow(a.email, isSuperRec(a) ? "superadmin" : "admin", { addedBy: a.addedBy, addedAt: a.addedAt, ...(isSuperRec(a) ? { madeSuperBy: a.madeSuperBy || a.addedBy, madeSuperAt: a.madeSuperAt || a.addedAt } : {}) })
    ),
  ];
  // what the page needs to know about the one asking: only the owner is offered the superadmin choices
  const peopleView = (/** @type {Req} */ req, /** @type {{ invited?: boolean, inviteProblem?: string, emailReady?: boolean }} */ extra = {}) => ({ admins: adminRows(), canManageSupers: Boolean(/** @type {Signed} */ (req).user.owner), ...extra });

  app.get("/api/admin/admins", requireSuper, (req, res) => res.json(peopleView(req, { emailReady: mailer.configured() })));

  app.post("/api/admin/admins", requireSuper, async (req, res) => {
    const email = normaliseEmail(req.body?.email);
    if (!EMAIL_RE.test(email) || email.length > 254) {
      return res.status(400).json({ error: "invalid", message: "Enter a valid email address." });
    }
    const asked = req.body?.role;
    if (asked !== undefined && asked !== "admin" && asked !== "superadmin") {
      return res.status(400).json({ error: "invalid", message: "A person is added as an admin or as a superadmin." });
    }
    const asSuper = asked === "superadmin";
    if (asSuper && !/** @type {Signed} */ (req).user.owner) {
      return res.status(403).json({ error: "forbidden", message: "Only the owner can add a superadmin." });
    }
    // the same mailbox is the same person: capitals, and for Gmail dots, +tags and googlemail.com, do not make a new one
    const same = identify(email);
    if (same && same.owner) {
      return res.status(400).json({ error: "invalid", message: "That is the superadmin — it already has full access." });
    }
    if (same) {
      const what = same.role === "superadmin" ? "a superadmin" : "an admin";
      return res.status(409).json({ error: "exists", message: same.email === email ? `That person is already ${what}.` : `That is the same mailbox as ${same.email}, who is already ${what}.` });
    }
    const at = new Date().toISOString();
    store.update((d) => {
      /** @type {Shape[]} */ (d.admins).push({ email, addedBy: /** @type {Signed} */ (req).user.email, addedAt: at, ...(asSuper ? { role: "superadmin", madeSuperBy: /** @type {Signed} */ (req).user.email, madeSuperAt: at } : {}) });
    });
    audit(req, asSuper ? "superadmin_added" : "admin_added", email, { by: /** @type {Signed} */ (req).user.email });
    // an invitation by email, when email is set up and the superadmin did not decline it
    let invited = false;
    let inviteProblem = "";
    if (req.body?.invite !== false && mailer.configured()) {
      try {
        await emailAuth.sendInvite(req, /** @type {Id} */ (identify(email)), /** @type {Signed} */ (req).user.name || /** @type {Signed} */ (req).user.email);
        invited = true;
        audit(req, "invite_sent", email, { by: /** @type {Signed} */ (req).user.email });
      } catch (err) {
        inviteProblem = err.message;
      }
    }
    res.status(201).json(peopleView(req, { invited, inviteProblem }));
  });

  // An admin becomes a superadmin, or a superadmin an admin again. The owner alone decides this: a superadmin can do
  // everything the owner can, the site's own trading account included, so nobody but the owner hands that out.
  app.put("/api/admin/admins/:email", requireOwner, limiter(30, 10 * 60 * 1000), (req, res) => {
    const role = req.body?.role;
    if (role !== "admin" && role !== "superadmin") {
      return res.status(400).json({ error: "invalid", message: "Choose admin or superadmin." });
    }
    const id = identify(normaliseEmail(req.params.email));
    if (!id) return res.status(404).json({ error: "not_found", message: "No such admin." });
    if (id.owner) return res.status(400).json({ error: "locked", message: "The owner cannot be changed." });
    if (id.role === role) return res.json(peopleView(req));
    // a superadmin works on the site's own Zerodha account; a Zerodha account of their own is an admin's. One or the
    // other, said before it happens — never both at once.
    if (role === "superadmin" && accounts.allowed(id.email)) {
      return res.status(409).json({ error: "own_account", message: "This person trades on a Zerodha account of their own. Switch that off first (Zerodha accounts): a superadmin uses the site's own account." });
    }
    const at = new Date().toISOString();
    store.update((d) => {
      const a = /** @type {Shape[]} */ (d.admins).find((x) => x.email === id.email);
      if (!a) return;
      if (role === "superadmin") Object.assign(a, { role: "superadmin", madeSuperBy: /** @type {Signed} */ (req).user.email, madeSuperAt: at });
      else {
        delete a.role;
        delete a.madeSuperBy;
        delete a.madeSuperAt;
      }
    });
    audit(req, role === "superadmin" ? "superadmin_made" : "superadmin_unmade", id.email, { by: /** @type {Signed} */ (req).user.email });
    res.json(peopleView(req));
  });

  app.delete("/api/admin/admins/:email", requireSuper, (req, res) => {
    const email = normaliseEmail(req.params.email);
    const id = identify(email);
    if (id && id.owner) {
      return res.status(400).json({ error: "locked", message: "The superadmin cannot be removed." });
    }
    if (id && id.role === "superadmin" && !/** @type {Signed} */ (req).user.owner) {
      return res.status(403).json({ error: "forbidden", message: "Only the owner can remove a superadmin." });
    }
    if (!id) {
      return res.status(404).json({ error: "not_found", message: "No such admin." });
    }
    store.update((d) => {
      d.admins = /** @type {typeof d.admins} */ (/** @type {unknown} */ (/** @type {Shape[]} */ (d.admins).filter((a) => a.email !== id.email)));
      // their password, codes and open sessions go with their access (the sign-in history stays in the trail);
      // the session number only ever goes up, so an old cookie cannot come back to life if they are added again
      const users = /** @type {Record<string, UserRec>} */ (d.users);
      const old = users[id.email] || {};
      users[id.email] = { name: old.name || "", lastLogin: old.lastLogin || null, sessionVer: (old.sessionVer || 0) + 1 };
    });
    accounts.forget(id.email); // their Zerodha key, token and trading settings go with their access
    audit(req, id.role === "superadmin" ? "superadmin_removed" : "admin_removed", id.email, { by: /** @type {Signed} */ (req).user.email });
    res.json(peopleView(req));
  });

  /* ------------------------------------------- each person's own Zerodha account (server/accounts.js) */
  const ACC_COOKIE = "vpt_kite_acc";
  const ACC_PATH = "/api/admin/accounts/kite";
  const accWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      if (err instanceof AccountError) return res.status(err.status).json({ error: err.code, message: err.message });
      console.error("[accounts]", err && err.message ? err.message : err);
      res.status(502).json({ error: "kite_error", message: err && err.message ? `Zerodha said: ${err.message}` : "Could not reach Zerodha." });
    }
  };
  const accRedirect = (/** @type {Req} */ req) => `${origin(req)}${ACC_PATH}/callback`;
  // who can be given a Zerodha account of their own: the admins (a superadmin works on the site's own account)
  const ownAccountPeople = () => /** @type {Shape[]} */ (store.data.admins).filter((/** @type {Shape} */ a) => a.role !== "superadmin").map((/** @type {Shape} */ a) => a.email);
  // the owner: who has an account of their own, and the switch for each (never a key, a position or an order)
  app.get("/api/admin/accounts", requireSuper, accWrap(async (req) => ({ people: accounts.list(), admins: ownAccountPeople(), redirectUrl: accRedirect(req) })));
  app.put("/api/admin/accounts/people/:email", requireSuper, limiter(60, 10 * 60 * 1000), accWrap(async (req) => {
    const id = identify(normaliseEmail(req.params.email));
    if (!id || id.role !== "admin") throw new AccountError("Add this person under People first: only someone who can sign in can be given an account.", "not_admin", 404);
    const on = Boolean(req.body?.allowed);
    const people = on ? accounts.grant(id.email, /** @type {Signed} */ (req).user.email) : accounts.revoke(id.email, /** @type {Signed} */ (req).user.email);
    audit(req, on ? "account_granted" : "account_revoked", id.email, { by: /** @type {Signed} */ (req).user.email });
    return { people, admins: ownAccountPeople(), redirectUrl: accRedirect(req) };
  }));
  // the person: their own connection
  app.get("/api/admin/accounts/me", requireAdmin, accWrap(async (req) => ({ ...accounts.state(/** @type {Signed} */ (req).user.email), owner: /** @type {Signed} */ (req).user.role === "superadmin", redirectUrl: accRedirect(req) })));
  app.put("/api/admin/accounts/me/kite", requireAdmin, limiter(20, 15 * 60 * 1000), accWrap(async (req) => {
    /** @type {Partial<NonNullable<typeof req.body>>} */ const b = req.body || {};
    return { ...accounts.setCredentials(/** @type {Signed} */ (req).user.email, b.apiKey, b.apiSecret), owner: false, redirectUrl: accRedirect(req) };
  }));
  app.post("/api/admin/accounts/me/disconnect", requireAdmin, accWrap(async (req) => ({ ...accounts.disconnect(/** @type {Signed} */ (req).user.email), owner: false, redirectUrl: accRedirect(req) })));
  app.delete("/api/admin/accounts/me/kite", requireAdmin, accWrap(async (req) => ({ ...accounts.removeKeys(/** @type {Signed} */ (req).user.email), owner: false, redirectUrl: accRedirect(req) })));
  // the daily login: the password and 2FA are typed on kite.zerodha.com, never here; Zerodha sends the browser back with a one-time token
  app.get(`${ACC_PATH}/login`, limiter(20, 15 * 60 * 1000), (req, res) => {
    const u = currentUser(req);
    if (!u) return res.redirect(ADMIN_BASE);
    try {
      const state = randomToken(18);
      res.append("Set-Cookie", cookie(ACC_COOKIE, sign({ state, email: u.email }, sessionKey, 600), { maxAge: 600, path: ACC_PATH, secure: isSecure(req) }));
      res.redirect(accounts.loginUrl(u.email, state));
    } catch (err) {
      res.redirect(`${ADMIN_BASE}?account=error&reason=${encodeURIComponent(err.message)}`);
    }
  });
  app.get(`${ACC_PATH}/callback`, async (req, res) => {
    const clear = cookie(ACC_COOKIE, "", { maxAge: 0, path: ACC_PATH, secure: isSecure(req) });
    const fail = (/** @type {string} */ reason) => {
      res.append("Set-Cookie", clear);
      res.redirect(`${ADMIN_BASE}?account=error&reason=${encodeURIComponent(reason)}`);
    };
    const u = currentUser(req);
    if (!u) return res.redirect(ADMIN_BASE);
    const pending = verify(parseCookies(req.headers.cookie)[ACC_COOKIE], sessionKey);
    // the attempt must have started here, in this browser, by this same person
    if (!pending || pending.email !== u.email || typeof req.query.state !== "string" || !safeEqual(req.query.state, pending.state)) return fail("That login attempt expired or did not start here. Please try again.");
    if (req.query.status && req.query.status !== "success") return fail("The Kite login was cancelled.");
    try {
      await accounts.completeLogin(u.email, /** @type {string} */ (req.query.request_token));
      res.append("Set-Cookie", clear);
      res.redirect(`${ADMIN_BASE}?account=connected`);
    } catch (err) {
      console.error("[accounts] Kite login failed:", err.message);
      fail(err instanceof AccountError ? err.message : `Zerodha said: ${err.message || "the login could not be completed"}`);
    }
  });

  /* ------------------------------------------- each person's preferences (server/prefs.js; /vdesk → Customize) */
  app.get("/api/admin/prefs", requireAdmin, (req, res) => res.json({ prefs: prefs.get(/** @type {Signed} */ (req).user.email), stored: prefs.stored(/** @type {Signed} */ (req).user.email), defaults: PREF_DEFAULTS, options: PREF_OPTIONS }));
  app.put("/api/admin/prefs", requireAdmin, limiter(240, 10 * 60 * 1000), (req, res) => res.json({ prefs: prefs.set(/** @type {Signed} */ (req).user.email, req.body || {}), defaults: PREF_DEFAULTS, options: PREF_OPTIONS }));
  app.delete("/api/admin/prefs", requireAdmin, limiter(60, 10 * 60 * 1000), (req, res) => res.json({ prefs: prefs.reset(/** @type {Signed} */ (req).user.email), defaults: PREF_DEFAULTS, options: PREF_OPTIONS }));

  /* ------------------------------------------- stock report: the AI strategist */
  mountAi(app, { ai, requireAdmin, requireSuper, limiter });
  mountAnalysis(app, { analysis, requireSuper, limiter });

  putAway({ docs, dir: dataDir, now: opts.now, log: opts.log || console }); // the removed Mandir's own record and files, once (server/retired.js)
  // the owner's Kundali: his birth chart, its reading and the papers it comes from — superadmins only (server/kundali.js)
  const kundali = opts.kundali || new Kundali({ docs, dir: dataDir, ai, now: opts.now });
  mountKundali(app, { kundali, requireSuper, limiter, audit });
  // beside it, three pages of their own: a child's naming, numerology and name correction, by rule, nothing kept (server/naam.js)
  mountNaam(app, { requireSuper, limiter, now: opts.now });
  // the owner's expense ledger, beside it under "Personal" on /vdesk — superadmins only (server/expenses.js)
  const expenses = opts.expenses || new Expenses({ docs, now: opts.now });
  mountExpenses(app, { expenses, review: new ExpenseReview({ docs, ai, expenses, now: opts.now }), requireSuper, limiter });
  // the loan book: loans, their monthly EMIs (made by itself) and what is still owed — superadmins only (server/loans.js)
  const loans = opts.loans || new Loans({ docs, now: opts.now, log: opts.log || console });
  mountLoans(app, { loans, requireSuper, limiter });
  // …and its documents: repayment schedules and other papers read by the desk, with NVIDIA's free AI only (server/loan-intake.js)
  const loanIntake = opts.loanIntake || new LoanIntake({ loans, desk: opts.loanDesk || new LoanDesk({ ai }), docs, now: opts.now, log: opts.log || console });
  mountLoanIntake(app, { intake: loanIntake, loans, requireSuper, limiter });
  if (opts.loanWatch !== false && opts.alertWatch !== false) loans.start();

  /* ------------------------------------------------ messages to the owner's phone (Telegram) */
  const notifier = opts.notifier || new Notifier({ docs, secrets: { encrypt: (/** @type {unknown} */ t) => encrypt(/** @type {string} */ (t), settingsKey), decrypt: (/** @type {unknown} */ b) => decrypt(/** @type {string} */ (b), settingsKey) }, fetchImpl: opts.notifyFetch || globalThis.fetch, now: opts.now, log: opts.log || console });
  notifier.parked = parked;
  mountNotify(app, { notifier, requireSuper, limiter });
  const voice = notifier.voice || new Voice({ now: opts.now }); // the words of every message to the phone (server/messages.js)
  // every message speaks to the signed-in owner by name: the sign-in record's, unless another was typed on the card (notify.js `name`)
  notifier.who = () => (store.data.users[SUPERADMIN_EMAIL] || {}).name || "";
  /** @type {InstanceType<typeof Pulse> | null} */ let pulse = null; // what the phone is told of by itself; made further down, with the filings
  trading.onLock = (lock) => notifier.send(voice.note({ level: "danger", title: "The risk guard locked the day", text: `${lock.reason}\nNew trades are refused until tomorrow; exits and cancels still work.` }), "risk");
  // the trading capital the Risk Guardian last read: how big a result is, is measured against it
  const capitalNow = () => {
    try {
      const d = riskGuardian.state().day;
      return d && Number(d.capital) > 0 ? Number(d.capital) : null;
    } catch (_) {
      return null; // not read yet
    }
  };
  /** @type {AnalysisPlus} */ (analysis).onReport = (/** @type {Report} */ d) => {
    /** @type {Partial<NonNullable<Report["summary"]>>} */ const s = d.summary || {};
    return notifier.send(voice.dayReport({ date: d.date, net: s.net || 0, profit: s.grossProfit || 0, loss: s.grossLoss || 0, charges: (s.charges && s.charges.total) || 0, trades: s.trades || 0, wins: s.wins || 0, score: d.score }), "dayReport");
  };
  // price alerts checked on the server every 15 s in market hours, even with no page open
  const alertWatch = opts.alertWatchService || new AlertWatch({ market, notifier, docs: store.docs, now: opts.now, log: opts.log || console });
  if (opts.alertWatch !== false) alertWatch.start();
  app.get("/api/admin/market/alerts/watch", requireAdmin, (req, res) => res.json(alertWatch.status()));
  // the daily goal (target, stop, profit protection): reminders every 15 s in market hours, even with
  // no page open, to Telegram / WhatsApp when set up — reminders only, it never trades
  trading.onDiscipline = (/** @type {Discipline} */ e) =>
    notifier.send(voice.note({ level: e.level, title: e.title, text: e.text, note: "reminder only, no order sent" }), "risk");
  // the live book (trading/livebook.js): Zerodha's positions re-priced on every streamed tick — the one
  // source of the day's P&L for every screen and for the goal check below. It reaches the pages over
  // the trading stream (/api/admin/trading/stream), so a page opens no extra connection for it.
  const liveBook = opts.liveBookService || new LiveBook({ trading, market, now: opts.now, log: opts.log || console });
  // the e-mail of the hour (server/mail-digest.js): everything the phone was told, the market, the positions, the news and NSE's filings
  const marketNow = () => withPriority("background", () => market.context());
  const setupNow = () => /** @type {import("./mail-facts").Setup | null} */ (/** @type {unknown} */ (setup && setup.view ? setup.view() : null));
  // the positions as the pages show them, read again when no page has kept them fresh
  const bookNow = async () => {
    if (!trading.status().connected) return null; // yesterday's book is not today's
    await liveBook.fresh(60000);
    return liveBook.view();
  };
  const mailDigest = new MailDigest({
    docs: store.docs,
    mailer,
    to: SUPERADMIN_EMAIL,
    name: () => notifier.name(),
    alerts: (seq) => critical.since(seq, 300),
    url: () => {
      const base = store.data.settings.publicUrl || env.PUBLIC_ORIGIN;
      return base ? `${String(base).replace(/\/$/, "")}${ADMIN_BASE}` : "";
    },
    sources: /** @type {import("./mail-facts").Sources} */ (/** @type {unknown} */ ({
      focus: () => focusStocks(),
      context: marketNow,
      board: () => withPriority("background", () => market.screenerBoard({ index: "nifty500" })),
      setup: setupNow,
      book: bookNow,
      report: (/** @type {string} */ day) => (analysis.list({ from: day, to: day })[0] || {}).summary || null,
      picks: () => daypicks.brief(),
      news: (/** @type {number} */ hours) => social.digest({ hours }),
      filed: (/** @type {number} */ since) => (filings ? filings.since(since) : []),
      ahead: (/** @type {string} */ day) => aheadOf({ day, filings: /** @type {NonNullable<typeof filings>} */ (filings), expiries: expiryCal.view(), cal: nseCalendar, mine: new Set([...social.settings().watch, ...market.watchlist(), ...posCache.list]) }),
      isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d),
    })),
    now: opts.now,
    log: opts.log || console,
  });
  mailDigest.parked = parked;
  notifier.mail = mailDigest;
  liveBook.needed = () => {
    try {
      return Boolean(trading._discipline().enabled);
    } catch (_) {
      return false;
    }
  };
  trading.liveBook = liveBook;
  // the Zerodha session starting or ending changes every page's status at once
  if (market.events && typeof trading.pushStatus === "function") market.events.on("kite", () => trading.pushStatus());
  trading.livePositions = () => /** @type {Promise<import("./types/trading").Positions>} */ (liveBook.fresh());
  if (opts.liveBook !== false && opts.alertWatch !== false) liveBook.start();
  app.get("/api/admin/trading/live", requireTrader, async (req, res) => {
    // a person's own account has no streamed book: its positions are read from Zerodha as they are
    if (/** @type {Signed} */ (req).user.role !== "superadmin") return res.json(await accounts.book(/** @type {Signed} */ (req).user.email));
    try {
      if (!liveBook.base || req.query.fresh === "1") await liveBook.refresh();
      res.json(liveBook.view());
    } catch (err) {
      res.status(502).json({ error: "no_data", message: err && err.message ? err.message : "Could not read the positions." });
    }
  });
  // with the live book the check is cheap (no call to Zerodha unless its base is old): every 5 seconds
  const disciplineWatch = opts.disciplineWatchService || new DisciplineWatch({ trading, now: opts.now, log: opts.log || console, every: 5000 });
  if (opts.disciplineWatch !== false && opts.alertWatch !== false) disciplineWatch.start();

  // overseas markets: the feed's state and its numbers; the key is written by the superadmin only and never read back
  const gWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      res.status(err.status || 400).json({ error: err.code || "global_failed", message: err.message || "The overseas feed failed." });
    }
  };
  app.get("/api/admin/market/global", requireAdmin, limiter(120, 60 * 1000), gWrap(async () => ({ feed: market.global.status(), quotes: await market.global.quotes() })));
  app.post("/api/admin/market/global/refresh", requireAdmin, limiter(20, 60 * 60 * 1000), gWrap(async () => ({ feed: market.global.status(), quotes: await market.global.quotes({ refresh: true }) })));
  app.put("/api/admin/market/global/key", requireSuper, limiter(20, 60 * 60 * 1000), gWrap(async (/** @type {Req} */ req) => ({ feed: market.global.setKey(req.body || {}) })));

  /* ------------------------------------------------ Social Media (server/social/) */
  // the aggregator: news sites, Google News, X, YouTube, Reddit and NSE announcements, organised for
  // trading by the rules and the default AI model; its signal goes to the forecast, plans and TradeAI.
  // Official access only (RSS, X's API with the owner's token); it never logs in or posts.
  const social =
    opts.socialService ||
    new SocialService({ docs: store.docs, secrets: { encrypt: (/** @type {string} */ t) => encrypt(t, settingsKey), decrypt: (/** @type {string} */ b) => decrypt(b, settingsKey) }, fetchImpl: /** @type {NonNullable<ConstructorParameters<typeof SocialService>[0]>["fetchImpl"]} */ (/** @type {unknown} */ (opts.socialFetch || globalThis.fetch)), now: opts.now, market, ai, log: opts.log || console });
  market.social = social;
  // the open positions' symbols (for which items need the AI, and for the news alerts), read at most once a minute
  /** @type {{ at: number, list: unknown[] }} */ let posCache = { at: 0, list: [] };
  const openSymbols = async () => {
    const t = opts.now ? opts.now() : Date.now();
    if (t - posCache.at < 60000) return posCache.list;
    /** @type {string[]} */
    let list = [];
    try {
      if (trading.status().connected) list = (await trading.positions()).net.filter((/** @type {Held} */ p) => p.quantity !== 0).map((/** @type {Held} */ p) => p.symbol);
    } catch (_) {
      list = [];
    }
    posCache = { at: t, list };
    return list;
  };
  /** @type {{ focusSymbols?: () => Promise<unknown[]> }} */ (social).focusSymbols = openSymbols;

  // the stocks the owner has something in or follows: open positions, the Watchlist, and the News page's own list
  const focusStocks = async () => ({ held: /** @type {string[]} */ (await openSymbols()), watch: [...new Set(/** @type {string[]} */ ([...social.settings().watch, ...market.watchlist()]))] });
  // one person's own open positions (a member's from their own account), for what "mine" means on their News page
  /** @type {Map<string, { at: number, list: string[] }>} */ const ownOpen = new Map();
  const heldBy = async (/** @type {Req} */ req) => {
    const t = /** @type {any} */ (req).trading || trading;
    if (t === trading) return /** @type {string[]} */ (await openSymbols());
    const key = /** @type {Signed} */ (req).user.email;
    const now = opts.now ? opts.now() : Date.now();
    const hit = ownOpen.get(key);
    if (hit && now - hit.at < 60000) return hit.list;
    /** @type {string[]} */ let list = [];
    try {
      if (t.status().connected) list = (await t.positions()).net.filter((/** @type {Held} */ p) => p.quantity !== 0).map((/** @type {Held} */ p) => p.symbol);
    } catch (_) {
      list = [];
    }
    ownOpen.set(key, { at: now, list });
    return list;
  };

  // LISTENER: what matters to them, and policy or macro news for the whole market, goes to Telegram / WhatsApp at once while "Alert me"
  // is on (server/pulse.js says what, and how often)
  social.on("items", async (/** @type {Item[]} */ items) => {
    try {
      if (!pulse || !social.settings().alertMe) return;
      // one message a story; NSE's filings have their own (pulse.filed below); the hub's wider sources speak only when they name a stock
      const tell = items.filter((it) => it.type !== "filing" && !it.dup && (!it.hub || socialReading(it).symbols.length));
      if (tell.length) await pulse.news(tell.map((it) => {
        const r = socialReading(it);
        return { relevant: r.relevant, at: Date.parse(it.at || it.seenAt), symbols: r.symbols, impact: r.impact, event: r.event, tone: r.sentiment, title: it.title, source: it.sourceLabel, link: it.link };
      }));
    } catch (_) {
      /* an alert is a convenience: it never stops the feed */
    }
  });

  // LISTENER: breaking news on an open position pops up on every open page (2 Jan 2027): a story's first report only, fresh, and not routine
  // paperwork. The phone has its own message (above), so this one rings no second time.
  social.on("items", async (/** @type {Item[]} */ items) => {
    try {
      const now = opts.now ? opts.now() : Date.now();
      const fresh = items.filter((it) => !it.dup && now - Date.parse(it.at || it.seenAt) < 2 * 3600000 && socialReading(it).relevant && socialReading(it).impact !== "low");
      if (!fresh.length) return;
      const held = new Set(await openSymbols());
      for (const it of fresh.slice(0, 40)) {
        const r = socialReading(it);
        const sym = r.symbols.find((/** @type {string} */ x) => held.has(x));
        if (sym) critical.add({ id: `news:${it.id}`, kind: "news", level: r.sentiment <= -0.2 && r.impact === "high" ? "warn" : "info", symbol: sym, title: `News on ${sym}, which you hold`, body: `${it.title} (${it.sourceLabel})`, notify: true });
      }
    } catch (_) {
      /* an alert is a convenience: it never stops the feed */
    }
  });

  // LISTENER: the Social Media page's live stream: the new items themselves, pushed the moment they are kept, so they are on the
  // screen without another question (Server-Sent Events; the page falls back to asking)
  /** @type {Set<ReturnType<typeof openSse>>} */ const streams = new Set();
  const push = (/** @type {string} */ event, /** @type {{ count?: number, at: string, items?: unknown[] }} */ data) => {
    for (const line of [...streams]) line.send(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  social.on("items", (/** @type {Item[]} */ items) => push("items", { count: items.length, at: new Date().toISOString(), items: items.slice(0, 60).map((it) => social.shown(it)) }));
  social.on("organised", (/** @type {{ count?: number, at: string }} */ x) => push("organised", x));
  const beat = setInterval(() => push("ping", { at: new Date().toISOString() }), 25000);
  if (beat.unref) beat.unref();
  app.get("/api/admin/social/stream", requireAdmin, (req, res) => {
    if (streams.size >= 60) return res.status(429).json({ error: "busy", message: "Too many open live streams." });
    res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    res.flushHeaders && res.flushHeaders();
    const line = openSse(req, res, { beatMs: 0, onClose: () => streams.delete(line) });
    line.send(`event: hello\ndata: ${JSON.stringify({ at: new Date().toISOString() })}\n\n`);
    streams.add(line);
  });
  const socialWatch = opts.socialWatchService || new SocialWatch({ social, now: opts.now, log: opts.log || console });
  // the watcher reads real feeds: never under the test runner, unless a test hands it a fake fetch
  const underTest = Boolean(process.env.NODE_TEST_CONTEXT) && !opts.socialFetch;
  // 6 Dec 2026, the closing rule (trading/service.js): closing orders sent from here are withdrawn once their position is closed
  // another way — a moment after each fill Zerodha reports and every few seconds; only on the server holding the trading lease
  if (typeof trading.startSweeper === "function") {
    trading.lease = tradingLease;
    if (opts.tradingSweep !== false && opts.alertWatch !== false && !underTest) trading.startSweeper();
  }
  if (opts.socialWatch !== false && opts.alertWatch !== false && !underTest) {
    if (typeof social.startHub === "function") social.startHub(); // the news hub's own sources, added once
    socialWatch.start();
  }
  const sWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      res.status(err.status || 400).json({ error: err.code || "social_failed", message: err.message || "Social Media failed." });
    }
  };
  const sq = (/** @type {Req} */ req) => req.query || {};
  app.get("/api/admin/social", requireAdmin, limiter(240, 60 * 1000), sWrap(async () => ({ settings: social.settings(), status: social.status(), watch: socialWatch.status(), health: { ...social.health(), filings: filings ? filings.status() : null } })));
  app.get("/api/admin/social/feed", requireAdmin, limiter(240, 60 * 1000), sWrap(async (/** @type {Req} */ req) => {
    const text = (/** @type {string} */ k, n = 40) => String(sq(req)[k] || "").slice(0, n);
    const held = await heldBy(req);
    const watch = market.watchlist();
    const out = social.feed({ ...Object.fromEntries(["since", "before", "from", "to", "type", "source", "category", "lang", "sector", "symbol", "mine", "show"].map((k) => [k, text(k)])), q: text("q", 80), limit: Number(sq(req).limit) || 80, relevant: sq(req).relevant === "1", me: /** @type {Signed} */ (req).user.email, held, watch });
    return { ...out, mine: { held, watch: [...new Set([...watch, ...social.settings().watch])] } };
  }));
  // one person's own marks: saved headlines, muted sources, what was read. And what the AI can add to one headline, on a press
  app.put("/api/admin/social/marks", requireAdmin, limiter(240, 60 * 1000), sWrap(async (/** @type {Req} */ req) => social.setMarks(/** @type {Signed} */ (req).user.email, req.body || {})));
  app.post("/api/admin/social/items/:id/ai", requireAdmin, limiter(40, 10 * 60 * 1000), sWrap(async (/** @type {Req} */ req) => ({ more: await social.explain(String(req.params.id).slice(0, 64)) })));
  app.get("/api/admin/social/digest", requireAdmin, limiter(120, 60 * 1000), sWrap(async (/** @type {Req} */ req) => ({ ...social.digest({ hours: Number(sq(req).hours) || 24 }), calendar: filings ? filings.meetings().filter((/** @type {{ results: boolean }} */ m) => m.results) : [] })));
  app.post("/api/admin/social/refresh", requireAdmin, limiter(20, 10 * 60 * 1000), sWrap(async () => {
    const polled = await social.poll({ force: true });
    const read = await social.process();
    return { polled, ai: { read: read.read, batches: read.batches }, status: social.status(), settings: social.settings() };
  }));
  app.post("/api/admin/social/brief", requireAdmin, limiter(10, 10 * 60 * 1000), sWrap(async () => ({ brief: await social.brief({ refresh: true }) })));
  app.put("/api/admin/social/settings", requireSuper, limiter(60, 10 * 60 * 1000), sWrap(async (/** @type {Req} */ req) => ({ settings: social.setSettings(req.body || {}) })));
  app.post("/api/admin/social/sources", requireSuper, limiter(60, 10 * 60 * 1000), sWrap(async (/** @type {Req} */ req) => ({ settings: social.addSource(req.body || {}) })));
  app.put("/api/admin/social/sources/:id", requireSuper, limiter(120, 10 * 60 * 1000), sWrap(async (/** @type {Req} */ req) => ({ settings: social.updateSource(String(req.params.id), req.body || {}) })));
  app.delete("/api/admin/social/sources/:id", requireSuper, limiter(60, 10 * 60 * 1000), sWrap(async (/** @type {Req} */ req) => ({ settings: social.removeSource(String(req.params.id)) })));
  // the X API Bearer Token: written by the superadmin only, never read back (only "set" or not)
  app.put("/api/admin/social/creds", requireSuper, limiter(20, 60 * 60 * 1000), sWrap(async (/** @type {Req} */ req) => {
    const out = social.setCreds(req.body || {});
    console.log(`[social] X token ${req.body?.remove === "x" ? "removed" : "saved"}`);
    return { settings: out };
  }));

  /* ------------------------------------------------ the flight deck (server/flight.js) */
  // every open position watched tick by tick by the exit coach, pushed to the Execution Lab's Live
  // board, and recorded (the CCTV). It reads the account and the market; it cannot place an order.
  const flight =
    opts.flightDeck ||
    new FlightDeck({ trading, market, ai, docs: store.docs, notifier, goal: () => (disciplineWatch.status().state || null), now: opts.now, log: opts.log || console });
  if (opts.flightWatch !== false && opts.alertWatch !== false) flight.start();
  // the level learner: after every close the day's tests of each level are counted (server/learn.js);
  // the flight deck's level map and TradeAI read its record. Arithmetic only — it asks no model.
  const learn = opts.learn || new LearnWatch({ market, docs: store.docs, flight, trading, playbook: ai.playbook, isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d), now: opts.now, log: opts.log || console });
  flight.learn = learn;
  market.levelHold = (/** @type {string} */ symbol, /** @type {string[]} */ sources) => learn.holdOf(symbol, sources, { at: (opts.now || Date.now)() });
  if (opts.learnWatch !== false && opts.alertWatch !== false) learn.start();
  // the opening-price forecast (server/open-forecast.js): made before every open, scored at 9:16, learned from.
  // The Desk shows it for the stock that is open; the intraday plan's expected open reads it too.
  const openForecast = opts.openForecast || new OpenForecast({ market, docs: store.docs, ai, playbook: ai.playbook, world: () => (typeof ai.worldSummary === "function" && ai.worldSummary() && typeof ai.world === "function" ? ai.world() : null), now: opts.now, log: opts.log || console });
  market.openHint = (/** @type {string} */ symbol) => openForecast.peek(symbol);
  // the custom scanner's conditions on what the server already holds (1 Jan 2027): the futures' build-ups of now and NSE's delivery
  market.scanExtras = () => {
    const live = typeof setup._builds === "function" && typeof setup._inSession === "function" && setup._inSession((opts.now || Date.now)()) ? setup._builds().live : null;
    return { oi: live ? live.all : null, delivery: typeof delivery.vsAverage === "function" ? delivery.vsAverage() : null };
  };
  if (opts.openForecastWatch !== false && opts.alertWatch !== false) openForecast.start();
  // the autopilot (server/autopilot.js): playbooks, the event calendar, the risk gate, order PROPOSALS (never orders),
  // and the grading of the research. It reads the market and the account; it cannot place an order.
  const autopilot = opts.autopilot || new Autopilot({ market, docs: store.docs, trading, notifier, playbook: ai.playbook, now: opts.now, log: opts.log || console });
  if (opts.autopilotWatch !== false && opts.alertWatch !== false) autopilot.start();
  const aWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      if (!err.status) console.error("[autopilot]", err && err.message ? err.message : err);
      res.status(err.status || 500).json({ error: err.code || "autopilot_failed", message: err.message || "The autopilot failed." });
    }
  };
  // AI credit protection on the AI page: the rule, what it has held back today, what the AI has used
  // ?days=: the record of use instead (1 Jan 2027, ai/ledger.js): the stocks and the single requests are the owner's alone
  app.get("/api/admin/ai/spend", requireAdmin, aWrap((/** @type {Req} */ req) => req.query.days ? ai.engine.ledger.report({ days: Number(req.query.days), day: String(req.query.day || ""), full: /** @type {Signed} */ (req).user.role === "superadmin", limit: typeof ai.paidLimit === "function" ? ai.paidLimit() : null }) : ({ ...ai.guard.status(), today: ai.engine.status().today, saved: ai.engine.status().saved, open: evidence.aiStatus() })));
  app.put("/api/admin/ai/spend", requireSuper, limiter(20, 15 * 60 * 1000), aWrap((/** @type {Req} */ req) => ai.guard.setAuto(Boolean(req.body?.auto), /** @type {Signed} */ (req).user.email)));
  // The AI asks (23 Nov 2026): what an automatic feature would like the AI for — shown as a popup on every private page for the
  // superadmin. "Allow once" runs it inside this request's click (credit is spent only now, by the owner's press); "Not now" snoozes it.
  ai.guard.onAsk = () => live.publish("ai-ask", "ask");
  app.get("/api/admin/ai/asks", requireSuper, (req, res) => res.json({ asks: ai.guard.asks(), auto: ai.guard.status().auto, enforced: ai.guard.enforce }));
  app.post("/api/admin/ai/asks/:key/allow", requireSuper, limiter(30, 15 * 60 * 1000), (req, res) => {
    const key = String(req.params.key || "").slice(0, 80);
    const job = ai.guard.allowAsk(key);
    if (!job) return res.status(404).json({ error: "gone", message: "That request is no longer waiting (it was answered or it expired)." });
    job.catch((err) => (opts.log || console).error(`[ai] the allowed request "${key}" failed: ${err.message}`));
    res.json({ started: true, asks: ai.guard.asks() });
  });
  app.post("/api/admin/ai/asks/:key/dismiss", requireSuper, (req, res) => {
    const key = String(req.params.key || "").slice(0, 80);
    // ?for=today: quiet until midnight in India (one ask, or every ask with the key "all"); otherwise two hours
    if (req.query.for === "today") ai.guard.quietToday(key);
    else ai.guard.dismissAsk(key);
    res.json({ ok: true, asks: ai.guard.asks() });
  });
  const symOf = (/** @type {Req} */ req) => String(req.params.symbol || "").trim().toUpperCase().slice(0, 25);
  app.get("/api/admin/autopilot", requireAdmin, aWrap((/** @type {Req} */ req) => autopilot.board({ withAccount: /** @type {Signed} */ (req).user.role === "superadmin" })));
  app.get("/api/admin/autopilot/playbook/:symbol", requireAdmin, limiter(120, 60 * 1000), aWrap((/** @type {Req} */ req) => autopilot.playbook(symOf(req), { withAccount: /** @type {Signed} */ (req).user.role === "superadmin" })));
  app.put("/api/admin/autopilot/settings", requireSuper, limiter(40, 15 * 60 * 1000), aWrap((/** @type {Req} */ req) => ({ settings: autopilot.setSettings(req.body || {}, /** @type {Signed} */ (req).user.email) })));
  app.post("/api/admin/autopilot/events", requireSuper, limiter(60, 15 * 60 * 1000), aWrap((/** @type {Req} */ req) => ({ event: autopilot.addEvent(req.body || {}, /** @type {Signed} */ (req).user.email) })));
  app.delete("/api/admin/autopilot/events/:id", requireSuper, aWrap((/** @type {Req} */ req) => {
    autopilot.removeEvent(String(req.params.id || "").slice(0, 40));
    return { ok: true };
  }));
  app.post("/api/admin/autopilot/proposals/:id/:action", requireSuper, limiter(120, 15 * 60 * 1000), aWrap((/** @type {Req} */ req) => ({ proposal: autopilot.decide(String(req.params.id).slice(0, 120), String(req.params.action), /** @type {Signed} */ (req).user.email) })));
  // "Study now": grade the outlook on a year of history again and read the proposals' results
  app.post("/api/admin/autopilot/recalibrate", requireSuper, limiter(8, 10 * 60 * 1000), aWrap(async () => {
    await autopilot.recalibrate();
    await autopilot.grade();
    return autopilot.board({ withAccount: true });
  }));
  const oWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      if (!err.status) console.error("[open]", err && err.message ? err.message : err);
      res.status(err.status || 500).json({ error: err.code || "open_forecast_failed", message: err.message || "The opening forecast failed." });
    }
  };
  app.get("/api/admin/market/open-forecast/:symbol", requireAdmin, limiter(180, 60 * 1000), oWrap(async (req) => openForecast.view(String(req.params.symbol || "").trim().toUpperCase().slice(0, 25))));
  // "score now": write the real opens beside the waiting forecasts and learn again (it also happens by itself)
  app.post("/api/admin/market/open-forecast/learn", requireSuper, limiter(12, 10 * 60 * 1000), oWrap(async () => {
    const scored = await openForecast.score();
    openForecast.relearn();
    return { scored, ...openForecast.board() };
  }));
  const fWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      if (!(err instanceof FlightError)) console.error("[flight]", err && err.message ? err.message : err);
      res.status(err.status || 500).json({ error: err.code || "flight_failed", message: err.message || "The flight deck failed." });
    }
  };
  app.get("/api/admin/flight", requireSuper, limiter(240, 60 * 1000), fWrap(async () => flight.board()));
  app.post("/api/admin/flight/sync", requireSuper, limiter(60, 60 * 1000), fWrap(async () => flight.sync()));
  app.post("/api/admin/flight/ai", requireSuper, limiter(40, 10 * 60 * 1000), fWrap(async (/** @type {Req} */ req) => ({ opinion: await flight.askAi(String(req.body?.key || "")), settings: flight.settings() })));
  app.get("/api/admin/flight/settings", requireSuper, fWrap(async () => flight.settings()));
  app.put("/api/admin/flight/settings", requireSuper, limiter(40, 10 * 60 * 1000), fWrap(async (/** @type {Req} */ req) => flight.setSettings(req.body || {})));
  // the AI Engine researches one position's exit levels (chosen from the desk's level map, checked before they are shown)
  app.post("/api/admin/flight/levels", requireSuper, limiter(30, 10 * 60 * 1000), fWrap(async (/** @type {Req} */ req) => ({ levels: await flight.researchLevels(String(req.body?.key || "")), settings: flight.settings(), record: flight.levelsRecord() })));
  app.get("/api/admin/flight/day/:date", requireSuper, limiter(60, 60 * 1000), fWrap(async (/** @type {Req} */ req) => {
    await flight.settleLevels(req.params.date).catch(() => {}); // a finished day's AI levels are scored on its bars the first time it is opened
    return flight.day(req.params.date);
  }));
  // what the desk has learned about levels, and Study now
  app.get("/api/admin/learn", requireAdmin, limiter(120, 60 * 1000), fWrap(async (/** @type {Req} */ req) => ({ ...learn.view(/^[A-Z][A-Z0-9&-]{1,19}$/.test(String(req.query.symbol || "")) ? String(req.query.symbol) : null), status: learn.status() })));
  app.post("/api/admin/learn/run", requireSuper, limiter(6, 10 * 60 * 1000), fWrap(async () => learn.run({ force: true })));
  // the shared research: what the AI has already found, for every workspace to read (findings about
  // the owner's own positions go to the owner only)
  app.get("/api/admin/ai/shared", requireAdmin, limiter(240, 60 * 1000), fWrap(async (/** @type {Req} */ req) => {
    const owner = /** @type {Signed} */ (req).user.role === "superadmin";
    const sym = String(req.query.symbol || "").toUpperCase();
    const one = /^[A-Z][A-Z0-9&-]{1,19}$/.test(sym);
    return { symbol: one ? sym : null, findings: one ? ai.shared.forSymbol(sym, { all: true, limit: 12, owner }) : ai.shared.recent({ all: true, owner }), stats: ai.shared.stats() };
  }));
  // the Live board's stream: the whole board on connecting, then every look at every open position
  // as it happens (Server-Sent Events; at most four a second per position)
  /** @type {Set<ReturnType<typeof openSse>>} */ const boards = new Set();
  const fPush = (/** @type {unknown} */ event, /** @type {unknown} */ data) => {
    for (const line of [...boards]) line.send(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  flight.on("pos", (v) => boards.size && fPush("pos", v));
  // the exit coach's step ups (TIGHTEN, BOOK PART, EXIT NOW) reach every open page as a popup, not only the Live board
  /** @type {Record<string, string>} */ const STATE_WORD = { tighten: "TIGHTEN", "book-part": "BOOK PART", "exit-now": "EXIT NOW", hold: "HOLD" };
  flight.on("escalated", (e) => {
    if (typeof trading.notice !== "function") return;
    const money = (/** @type {unknown} */ x) => `₹${upTo2(Number(x))}`;
    trading.notice({
      level: e.state === "exit-now" ? "danger" : "warn",
      symbol: e.symbol,
      title: `${STATE_WORD[e.state] || String(e.state).toUpperCase()} — ${e.symbol} ${e.side} ${e.qty}`,
      text: `${e.headline || ""}${Number.isFinite(e.last) ? ` Now ${money(e.last)}` : ""}${Number.isFinite(e.pnl) ? `, P&L ${e.pnl >= 0 ? "+" : "−"}${money(Math.abs(e.pnl))}` : ""}${Number.isFinite(e.stop) ? `, stop ${money(e.stop)}` : ""}. The exit coach's reading: nothing was traded.`,
    });
  });
  flight.on("board", (b) => boards.size && fPush("board", b));

  /* ------------------------------------------------ the Exit Guard (server/trading/exitguard.js, 5 Dec 2026) */
  // Every look the flight deck takes at an open position is also judged here: has a position in profit turned back? Then a
  // PROPOSAL reaches every open private page as a popup. An order is sent only when the owner presses Approve there, and only
  // through the trading service (the switch must be ON). It reads the readings above; it asks no AI model.
  /** @type {SetupFactory2 | null} */ let factory = null; // made further down, beside the sniper (28 Dec 2026)
  /** @type {Sniper2 | null} */ let sniper = null; // made further down, once the trade core and Chat Trade exist (28 Dec 2026)
  const exitGuard = opts.exitGuard || new ExitGuard({ trading, flight, market, docs: store.docs, publish: () => live.publish("exitguard", "guard"), lease: tradingLease, shield: /** @type {Args<typeof ExitGuard>["shield"]} */ (/** @type {unknown} */ ((/** @type {string} */ key) => ({ ...trading.shieldFor(key), leave: sniper ? sniper.leaveFor(key) : null }))), now: opts.now, log: opts.log || console });
  flight.on("pos", (v) => exitGuard.onLook(v));
  flight.on("board", () => exitGuard.onBoard());
  const xWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      if (!(err instanceof ExitGuardError) && !(err && Number.isInteger(err.status) && err.status < 500)) console.error("[exit guard]", err && err.message ? err.message : err);
      res.status((err && Number.isInteger(err.status) && err.status) || 502).json({ error: (err && err.code) || "exit_guard_failed", message: (err && err.message) || "The Exit Guard failed. Check the order book in Kite before trying again." });
    }
  };
  app.get("/api/admin/trading/exit-guard", requireSuper, limiter(600, 60 * 1000), xWrap(async () => exitGuard.state()));
  app.get("/api/admin/trading/exit-guard/record", requireSuper, limiter(60, 60 * 1000), xWrap(async (/** @type {Req} */ req) => exitGuard.record({ limit: Number(req.query.limit) || 100 })));
  app.put("/api/admin/trading/exit-guard/settings", requireSuper, limiter(40, 10 * 60 * 1000), xWrap(async (/** @type {Req} */ req) => ({ settings: exitGuard.setSettings(req.body || {}, /** @type {Signed} */ (req).user.email) })));
  // the owner's answers. Approve is the only request that can lead to an order; it is refused while the switch is OFF
  app.post("/api/admin/trading/exit-guard/:id/approve", requireSuper, limiter(60, 60 * 1000), xWrap(async (/** @type {Req} */ req) => exitGuard.approve(req.params.id, req.body || {}, /** @type {Signed} */ (req).user.email)));
  app.post("/api/admin/trading/exit-guard/:id/not-now", requireSuper, limiter(120, 60 * 1000), xWrap(async (/** @type {Req} */ req) => exitGuard.dismiss(req.params.id, /** @type {Signed} */ (req).user.email)));
  const fBeat = setInterval(() => boards.size && fPush("board", flight.board()), 15000); // the paths, frames and events, and a heartbeat
  if (fBeat.unref) fBeat.unref();
  app.get("/api/admin/flight/stream", requireSuper, (req, res) => {
    if (boards.size >= 30) return res.status(429).json({ error: "busy", message: "Too many open Live boards." });
    res.set({ "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    res.flushHeaders && res.flushHeaders();
    const line = openSse(req, res, { beatMs: 0, onClose: () => boards.delete(line) });
    line.send("retry: 2000\n\n");
    line.send(`event: board\ndata: ${JSON.stringify(flight.board())}\n\n`);
    boards.add(line);
    flight.sync().catch(() => {}); // a page just opened: read the positions now rather than at the next round
  });

  // research that runs by itself before the open and after the close (server/research-auto.js)
  const researchAuto = new ResearchAuto({ ai, market, docs: store.docs, now: opts.now, log: opts.log || console, isHoliday: (/** @type {string} */ date) => !nseCalendar.isTradingDay(date) });
  if (opts.researchAuto !== false) researchAuto.start();
  // paper trading: the live call followed with play money. A separate system: it reads prices only,
  // and is not connected to the trading service or its switch in any way.
  const paper = opts.paper || new PaperService({ market, playbook: ai.playbook, docs: store.docs, now: opts.now, log: opts.log || console });
  if (opts.paperAuto !== false) paper.start();
  const paperWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      if (err instanceof PaperError || err instanceof MarketError) return res.status(err.status || 400).json({ error: err.code, message: err.message });
      res.status(500).json({ error: "paper_failed", message: err && err.message ? err.message : "Paper trading failed." });
    }
  };
  app.get("/api/admin/paper", requireAdmin, paperWrap(async () => paper.status()));
  app.put("/api/admin/paper/settings", requireAdmin, paperWrap(async (/** @type {Req} */ req) => {
    /** @type {Partial<NonNullable<typeof req.body>>} */ const b = req.body || {};
    return paper.setSettings(/** @type {Parameters<typeof paper.setSettings>[0]} */ (/** @type {unknown} */ ({ capital: b.capital, riskPct: b.riskPct, costPct: b.costPct, sessions: b.sessions })), b.symbols);
  }));
  app.put("/api/admin/paper/auto", requireAdmin, paperWrap(async (/** @type {Req} */ req) => paper.setAuto(Boolean(req.body?.on))));
  app.post("/api/admin/paper/history", requireAdmin, limiter(20, 60 * 60 * 1000), paperWrap(async () => paper.startHistory({ by: "manual" })));
  app.post("/api/admin/paper/live", requireAdmin, limiter(60, 60 * 60 * 1000), paperWrap(async () => {
    await paper.liveStep({ force: true });
    return paper.status();
  }));
  app.post("/api/admin/paper/reset", requireAdmin, paperWrap(async () => paper.reset()));

  app.get("/api/admin/research/auto", requireAdmin, (req, res) => res.json(researchAuto.status()));
  app.put("/api/admin/research/auto", requireSuper, (req, res) => {
    /** @type {Partial<NonNullable<typeof req.body>>} */ const b = req.body || {};
    // AI notes written by a timer would spend credit nobody asked for: refused while AI credit protection is on
    if (b.withAi === true && ai.guard.enforce && !ai.guard.autoAllowed()) {
      return res.status(409).json({ error: "not_asked", message: "AI credit protection is on: the AI is asked only when you press an AI button, so the automatic run cannot write AI notes. Press Research on the stocks to get them, or lift the protection on the AI page." });
    }
    res.json(researchAuto.set({ enabled: typeof b.enabled === "boolean" ? b.enabled : undefined, withAi: typeof b.withAi === "boolean" ? b.withAi : undefined }));
  });

  /* ------------------------------------------- stock report: the account and trading */
  // the journal reads today's trades from Kite by itself (Kite keeps only the current day's)
  const journalCapture = opts.journalCaptureService || new JournalCapture({ trading, market, now: opts.now, log: opts.log || console });
  // 30 Dec 2026: what the owner's own orders gave away and what their trades made (server/realfeedback.js). Real fills only; the
  // slippage kept from the last run is in use from here on, and it is measured again after each read of the trades. No timer.
  const realFeedback = opts.realFeedback || (trading.journal && new RealFeedback({ docs: store.docs, journal: trading.journal, planOf: (/** @type {string} */ s, /** @type {number} */ ms) => tradeCore.lastCard(s, ms), now: opts.now, log: opts.log || console }));
  if (realFeedback) {
    /** @type {{ onSent?: (o: Shape2) => unknown }} */ (trading).onSent = (/** @type {Shape2} */ o) => realFeedback.sent(o);
    /** @type {{ ownLine?: (s: string) => unknown }} */ (trading).ownLine = (/** @type {string} */ s) => {
      const c = tradeCore.lastCard(s, 10 * 60000);
      return realFeedback.line({ grade: /** @type {string} */ (c && c.grade), setup: /** @type {string} */ (c && (c.setup ? c.setup.id : "level")) });
    };
    /** @type {{ ownWarn?: (o: { symbol: string, side: string, min: number }) => string }} */ (trading).ownWarn = (o) => realFeedback.warn(o);
    journalCapture.after = () => realFeedback.refresh();
  }
  // 2 Jan 2027: the page "Day's trades" and its record, for the owner's account and for each connected member's own
  const dayTrades = new DayTrades({ services: () => [trading, ...accounts.connected()], now: opts.now, log: opts.log || console });
  // the stop-loss a ticket offers with an entry: the desk's own plan, when its newest card is on that side
  /** @type {{ planStop?: Function }} */ (trading).planStop = (/** @type {string} */ s, /** @type {string} */ side) => {
    const c = tradeCore.lastCard(s, 10 * 60000);
    return c && c.plan && c.plan.side === (side === "BUY" ? "long" : "short") ? c.plan.stop : null;
  };
  if (opts.journalCapture !== false) journalCapture.start();
  mountTrading(app, { trading, ai, requireSuper, requireTrader, limiter, capture: journalCapture, dayTrades });

  /* ------------------------------------------- stock report: the analyzer */
  mountMarket(app, {
    market,
    requireAdmin,
    requireSuper,
    limiter,
    currentUser,
    origin,
    adminBase: ADMIN_BASE,
    helpers: { cookie, parseCookies, sign, verify, safeEqual, randomToken, sessionKey, isSecure },
  });

  /* ------------------------------------------------ WhatsApp Trading (server/whatsapp.js) */
  const whatsapp = opts.whatsapp || new WhatsAppService({ docs, secrets: { encrypt: (/** @type {unknown} */ t) => encrypt(/** @type {string} */ (t), settingsKey), decrypt: (/** @type {unknown} */ b) => decrypt(/** @type {string} */ (b), settingsKey) }, fetchImpl: opts.whatsappFetch || globalThis.fetch, now: opts.now, log: opts.log || console, market, trading, ai, analysis });
  whatsappRef = whatsapp;
  whatsapp.who = () => notifier.name();
  mountWhatsApp(app, { whatsapp, requireSuper, limiter });
  whatsapp.parked = parked;
  if (opts.whatsappAuto !== false) whatsapp.start();
  // price alerts, the risk-guard lock and the 3:45 PM report go to WhatsApp as well as Telegram
  /** @type {{ also?: Function }} */ (notifier).also = (/** @type {string} */ text, /** @type {string} */ kind) => (kind === "alerts" || kind === "risk" || kind === "dayReport" || kind === "ops" || kind === "stops" || kind === "calls" || kind === "trades" || kind === "market" ? whatsapp.send(text, { kind }) : null);
  /** @type {{ alsoOn?: () => boolean }} */ (notifier).alsoOn = () => { const w = whatsapp.status(); return w.configured && w.enabled; };

  /* --------------------------------------- the Indices page (server/index-history.js) */
  // NIFTY 50 and SENSEX year by year and month by month, the desk's and the AI's projections, and the
  // ledger that scores them. Reads the market only.
  const indices = opts.indexHistory || new IndexHistory({ market, ai, docs: store.docs, now: opts.now, log: opts.log || console });
  if (opts.indexWatch !== false && opts.alertWatch !== false) indices.start();
  const ixWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      if (!(err instanceof IndexError)) console.error("[indices]", err && err.message ? err.message : err);
      res.status(err.status || 500).json({ error: err.code || "indices_failed", message: err.message || "The index history failed." });
    }
  };
  const ixId = (/** @type {unknown} */ x) => (String(x || "").toUpperCase() === "SENSEX" ? "SENSEX" : "NIFTY");
  app.get("/api/admin/indices", requireAdmin, limiter(120, 60 * 1000), ixWrap(async (req) => indices.view(ixId(req.query.index))));
  // The days NSE actually held a session (28 Nov 2026, /vdesk's trading days): the dates of the NIFTY 50's daily candles
  // saved by the Indices page (as far back as Zerodha keeps them). Read from the database only: no Zerodha call.
  app.get("/api/admin/market/sessions", requireAdmin, limiter(120, 60 * 1000), (req, res) => {
    const okDay = (/** @type {string} */ x) => /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(String(x || ""));
    const rec = store.docs.read("indices/candles-NIFTY.json", null);
    const all = rec && Array.isArray(rec.candles) ? rec.candles.map((/** @type {(string | number)[]} */ c) => (Array.isArray(c) ? c[0] : null)).filter(okDay) : [];
    const from = okDay(/** @type {string} */ (req.query.from)) ? String(req.query.from) : "0000-00-00";
    const to = okDay(/** @type {string} */ (req.query.to)) ? String(req.query.to) : "9999-99-99";
    res.json({ source: all.length ? "nifty" : "none", first: all[0] || null, last: all[all.length - 1] || null, dates: all.filter((/** @type {string} */ d) => d >= from && d <= to) });
  });
  app.get("/api/admin/indices/compare", requireAdmin, limiter(60, 60 * 1000), ixWrap(async () => indices.compare()));
  app.post("/api/admin/indices/refresh", requireAdmin, limiter(20, 10 * 60 * 1000), ixWrap(async (req) => indices.view(ixId(req.body?.index), { refresh: true })));
  app.post("/api/admin/indices/ai", requireSuper, limiter(12, 10 * 60 * 1000), ixWrap(async (req) => ({ entry: await indices.askAi(ixId(req.body?.index), req.body?.horizon === "year" ? "year" : "month"), settings: indices.settings() })));
  app.put("/api/admin/indices/settings", requireSuper, limiter(30, 10 * 60 * 1000), ixWrap(async (req) => indices.setSettings(req.body || {})));

  /* -------------------------------------------- the Research tab's Top 10 (server/picks.js) */
  // ranked by itself before the open, every five minutes in the session and after the close; the AI
  // reviews it on need; each list is scored on its session. Also the live RSI extremes of the NIFTY 500.
  const picks = opts.topPicks || new TopPicks({ market, ai, docs: store.docs, now: opts.now, log: opts.log || console });
  if (opts.picksWatch !== false && opts.alertWatch !== false) picks.start();
  const pkWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      if (!(err instanceof PicksError)) console.error("[picks]", err && err.message ? err.message : err);
      res.status(err.status || 500).json({ error: err.code || "picks_failed", message: err.message || "The Top 10 failed." });
    }
  };
  app.get("/api/admin/picks", requireAdmin, limiter(240, 60 * 1000), pkWrap(async () => picks.view()));
  app.post("/api/admin/picks/refresh", requireSuper, limiter(12, 10 * 60 * 1000), pkWrap(async () => {
    picks.build({ trigger: "asked" }).catch(() => {});
    return picks.view();
  }));
  app.put("/api/admin/picks/settings", requireSuper, limiter(30, 10 * 60 * 1000), pkWrap(async (/** @type {Req} */ req) => picks.setSettings(req.body || {})));
  app.get("/api/admin/picks/rsi", requireAdmin, limiter(240, 60 * 1000), pkWrap(async () => picks.rsiExtremes()));

  // The live scanner (server/scanner.js): the NIFTY 100 kept in a buffer from Zerodha's live stream and
  // read every two seconds — eligible intraday stocks, next-move leans, plans, its own record — with the
  // AI Engine on need. It reaches the pages on the live-price stream they already hold (?scan=1).
  const scanner = opts.scannerService || new Scanner({ market, ai, docs: store.docs, now: opts.now, log: opts.log || console });
  /** @type {{ scanner?: object }} */ (market).scanner = scanner;
  // it needs the live stream: never started without one (the test suite has none)
  if (market.ticker && opts.scanner !== false && opts.alertWatch !== false) scanner.start();
  const scWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      if (!(err instanceof ScannerError)) console.error("[scanner]", err && err.message ? err.message : err);
      res.status(err.status || 500).json({ error: err.code || "scanner_failed", message: err.message || "The scanner failed." });
    }
  };
  app.get("/api/admin/scanner", requireAdmin, limiter(300, 60 * 1000), scWrap(async () => scanner.view()));
  app.get("/api/admin/scanner/stock/:symbol", requireAdmin, limiter(240, 60 * 1000), scWrap(async (/** @type {Req} */ req) => scanner.detail(String(req.params.symbol || "").slice(0, 25))));
  app.post("/api/admin/scanner/ai", requireSuper, limiter(10, 10 * 60 * 1000), scWrap(async () => ({ ai: await scanner.review("you asked"), view: scanner.view() })));
  app.put("/api/admin/scanner/settings", requireSuper, limiter(30, 10 * 60 * 1000), scWrap(async (/** @type {Req} */ req) => scanner.setSettings(req.body || {})));

  // The paper robot (server/robot): takes the live scanner's calls with play money, records everything like a
  // flight recorder, is compared with the trader's real day after the close, corrects its own mistakes and
  // studies the NIFTY 100's levels each evening. It reads the scanner through this narrow door and has no way
  // to reach the broker, the trading switch or an order.
  const robot =
    opts.robot ||
    new PaperRobot({
      docs: store.docs,
      market,
      ai,
      now: opts.now,
      log: opts.log || console,
      gapMs: opts.robotGapMs,
      feed: {
        live: () => scanner.state === "live" && scanner._live(),
        picks: () => /** @type {import("./robot/engine").PickT[]} */ (scanner.view().picks),
        rowOf: (/** @type {unknown} */ s) => scanner.rowOf(/** @type {string} */ (s)),
        priceOf: (/** @type {unknown} */ s) => scanner.priceOf(/** @type {string} */ (s)),
        detail: (/** @type {unknown} */ s) => scanner.detail(/** @type {string} */ (s)),
        lean: () => (scanner.lean && typeof scanner.lean.score === "number" ? scanner.lean.score : null),
      },
      // the trader's real trades of a day, from Trade Analysis's snapshot (the comparison after the close)
      actual: async (/** @type {string} */ date) => {
        const s = await analysis.snapshot(date);
        return s && s.available ? s.trades : [];
      },
    });
  if (market.ticker && opts.robotAuto !== false && opts.alertWatch !== false) robot.start();
  mountRobot(app, { robot, requireSuper, limiter });

  // The 15-minute forecast (server/horizon.js): learns from the stored NIFTY 100 history the robot keeps, forecasts the
  // price, the high and the low for the stock on the Desk, scores itself and learns again each evening. Reads the market;
  // never trades, never asks an AI model.
  // Automatic training and evening learning (forecaster, early calls, evidence desk) wait 5 minutes after a start and are never
  // started again at once after a run the server did not live through (server/train-guard.js: the once-a-minute 502 loop of
  // 21 Nov 2026). Under the test runner there is none unless a test passes one, so the tests' timing is as before.
  // 8 Dec 2026: the owner's hours — under the test runner only when a test asks (opts.hours), so the tests' clocks are as before
  const ownerHours = opts.hours !== undefined ? Boolean(opts.hours) : !process.env.NODE_TEST_CONTEXT;
  if (ownerHours) hours.setCalendar((d) => nseCalendar.isTradingDay(d));
  const heavyHold = (/** @type {number} */ t) => (ownerHours ? hours.heavyHold(t) : "");
  const downloadHold = (/** @type {number} */ t) => (ownerHours ? hours.downloadHold(t) : "");
  // a deploy or a restart by hand is no fault of the job it cuts short (the supervisor and the training guard both ask this)
  const stoppedPlainly = (/** @type {unknown} */ since) => plainStop(lastStop(path.join(dataDir, "last-stop.json")), since);
  const trainGuard = opts.trainGuard !== undefined ? opts.trainGuard : process.env.NODE_TEST_CONTEXT ? null : new TrainGuard({ docs: store.docs, now: opts.now, log: opts.log || console, hold: /** @type {Args<typeof TrainGuard>["hold"]} */ (heavyHold), downloadHold: /** @type {Args<typeof TrainGuard>["downloadHold"]} */ (downloadHold), stoppedPlainly: /** @type {Args<typeof TrainGuard>["stoppedPlainly"]} */ (/** @type {unknown} */ (stoppedPlainly)) });
  if (ownerHours && robot && !/** @type {Held2} */ (robot).heavyHold) /** @type {Held2} */ (robot).heavyHold = heavyHold;
  // what kind of day it is for a stock: its results are due, or the monthly expiry (the filings are read further down)
  /** @type {Filings2 | null} */ let filings = null;
  const dayKind = (/** @type {string} */ symbol) => {
    const today = new Date((opts.now || Date.now)() + 5.5 * 3600000).toISOString().slice(0, 10);
    if (filings && filings.meetings().some((m) => m.symbol === symbol && m.date === today && m.results)) return "results";
    return isMonthlyExpiry(today) ? "expiry" : "";
  };
  // the forecaster's evening lesson asks for the index's own bars of the day before it starts (31 Dec 2026)
  const indexUpToDate = async () => {
    if (!indices.five || typeof indices.behind5 !== "function" || downloadHold((opts.now || Date.now)())) return;
    for (let i = 0; i < 60 && indices.five.running(); i += 1) await new Promise((r) => setTimeout(r, 2000));
    if (indices.behind5()) await indices.five.sync({ trigger: "the forecaster" });
  };
  const horizon =
    opts.horizon ||
    new Horizon({ market, docs: store.docs, history: /** @type {Args<typeof Horizon>["history"]} */ (/** @type {unknown} */ (() => robot.history)), universe: () => robot.universe(), ai, playbook: ai.playbook, guard: /** @type {Args<typeof Horizon>["guard"]} */ (/** @type {unknown} */ (trainGuard)), index: { bars: () => indices.bars5("NIFTY"), sync: indexUpToDate, sessions: () => (indices.five && indices.five.entry("NIFTY 50"))?.sessions || 0 }, isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d), kindOf: (/** @type {string} */ symbol) => dayKind(symbol), now: opts.now, log: opts.log || console });
  if (market.ticker && opts.horizonWatch !== false && opts.alertWatch !== false) horizon.start();
  const hWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      if (!err.status) console.error("[horizon]", err && err.message ? err.message : err);
      res.status(err.status || 500).json({ error: err.code || "horizon_failed", message: err.message || "The forecast failed." });
    }
  };
  app.get("/api/admin/market/horizon", requireAdmin, hWrap(async () => horizon.board()));
  app.get("/api/admin/market/horizon/:symbol", requireAdmin, limiter(240, 60 * 1000), hWrap(async (/** @type {Req} */ req) => horizon.view(String(req.params.symbol || "").trim().toUpperCase().slice(0, 25))));
  // learn from the stored history now (a full training), or learn the sessions since the last one (it also happens by itself)
  // (the work runs in the background; a refusal that comes at once, such as "no history yet", is returned at once)
  const startJob = async (/** @type {() => Promise<unknown>} */ run) => {
    const p = run();
    const early = await Promise.race([p.then(() => null, (e) => e), new Promise((r) => setTimeout(() => r(null), 120))]);
    if (early) throw early;
    p.catch(() => {});
    return horizon.board();
  };
  app.post("/api/admin/market/horizon/train", requireSuper, limiter(6, 60 * 60 * 1000), hWrap(async () => startJob(() => horizon.train({ trigger: "you asked" }))));
  app.post("/api/admin/market/horizon/learn", requireSuper, limiter(12, 60 * 60 * 1000), hWrap(async () => startJob(() => horizon.learnDays({ trigger: "you asked" }))));

  // The early calls (server/ahead.js): 5 and 15 minutes before it happens — will the move that is on turn or carry on,
  // is a large move or a quiet stretch coming — beside the forecaster's trend call. Learns from the same stored
  // sessions through the forecaster, keeps and checks every call, learns again each evening. Reads the market; never
  // trades, never asks an AI model.
  const ahead = opts.ahead || new Ahead({ horizon, docs: store.docs, guard: /** @type {Args<typeof Ahead>["guard"]} */ (/** @type {unknown} */ (trainGuard)), now: /** @type {() => number} */ (opts.now), log: opts.log || console });
  if (market.ticker && opts.horizonWatch !== false && opts.alertWatch !== false) ahead.start();
  const startAhead = async (/** @type {() => Promise<unknown>} */ run) => {
    const p = run();
    const early = await Promise.race([p.then(() => null, (/** @type {Error} */ e) => e), new Promise((r) => setTimeout(() => r(null), 120))]);
    if (early) throw early;
    p.catch(() => {});
    return ahead.board();
  };
  app.get("/api/admin/market/ahead", requireAdmin, hWrap(async () => ahead.board()));
  app.get("/api/admin/market/ahead/:symbol", requireAdmin, limiter(240, 60 * 1000), hWrap(async (/** @type {Req} */ req) => ahead.view(String(req.params.symbol || "").trim().toUpperCase().slice(0, 25))));
  app.post("/api/admin/market/ahead/train", requireSuper, limiter(6, 60 * 60 * 1000), hWrap(async () => startAhead(() => ahead.train({ trigger: "you asked" }))));
  app.post("/api/admin/market/ahead/learn", requireSuper, limiter(12, 60 * 60 * 1000), hWrap(async () => startAhead(() => ahead.learnDays({ trigger: "you asked" }))));

  // The evidence desk (server/evidence.js): everything weighed into one call for the next 5 and 15 minutes — 40 day-trading
  // techniques measured on the stored history and stacked on the forecaster's call, with the order book price by price (NSE and
  // BSE), open interest, the option chain, NIFTY, the sector, India VIX, GIFT NIFTY, Wall Street and Asia read live, kept and
  // checked. It may ask the AI ONCE about a stock a person has just opened, when its own test says the AI is needed (the owner's
  // instruction of 2026-11-20; switch and limits on the AI page). Never on a timer; never an order.
  const evidence =
    opts.evidence ||
    new Evidence({
      horizon,
      market,
      docs: store.docs,
      ahead,
      ask: opts.evidenceAsk || ((req) => askDefault(/** @type {Parameters<typeof askDefault>[0]} */ (/** @type {unknown} */ (ai)), /** @type {Parameters<typeof askDefault>[1]} */ (req))),
      aiReady: opts.evidenceAsk ? () => true : () => aiTeam(ai).models.length > 0,
      guard: /** @type {Args<typeof Evidence>["guard"]} */ (/** @type {unknown} */ (trainGuard)),
      holding: () => {
        const p = liveBook.positions();
        return ((p && p.net) || []).filter((x) => x.quantity !== 0 && x.exchange === "NSE").map((x) => ({ symbol: x.symbol, side: x.quantity > 0 ? "long" : "short", quantity: Math.abs(x.quantity), average: x.average }));
      },
      now: opts.now,
      log: opts.log || console,
    });
  ai.guard.openAllowed = () => evidence.aiSettings().mode !== "off";
  // the board in brief for the AI's briefs, never holding an answer up for more than six seconds (the AI folder holds no timer of its own)
  /** @type {Desked} */ (ai).deskEvidence = (/** @type {string} */ symbol) => Promise.race([evidence.brief(symbol, { full: true }), new Promise((r) => setTimeout(() => r(null), 6000))]).catch(() => null);
  flight.evidence = /** @type {typeof flight.evidence} */ (/** @type {unknown} */ (evidence));
  if (market.ticker && opts.horizonWatch !== false && opts.alertWatch !== false) evidence.start();

  // The consensus forecast (server/consensus.js, 21 Nov 2026): ONE level forecast for the next 5 and 15 minutes — price, band,
  // chance of a rise, the level likely touched first — from the 15-minute forecaster, the evidence desk, the early calls and the
  // live order book, by a blend that learns from its own checked forecasts how much each deserves, and leads only once its record
  // beats the forecaster alone. It sweeps the stocks followed live every 5-minute bar. Arithmetic only: no AI, no order.
  const consensus = opts.consensus || new Consensus({ horizon, evidence, ahead, market, docs: store.docs, playbook: ai.playbook, now: opts.now, log: opts.log || console, isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d) });
  if (market.ticker && opts.horizonWatch !== false && opts.alertWatch !== false) consensus.start();
  // The Desk's forecast for the next 5 and 15 minutes (server/bestcast.js, 11 Dec 2026, the owner: "most accurate predictions for
  // next 5 minutes and 15 minutes for each stock in Desk screen"): every forecast the desk has for the same moment and "no
  // change", combined by their measured misses, with a band calibrated to hold 70%; checked on every bar; no AI.
  const bestcast = opts.bestcast || new Bestcast({ horizon, consensus, market, docs: store.docs, playbook: ai.playbook, now: opts.now, log: opts.log || console, isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d) });
  if (market.ticker && opts.horizonWatch !== false && opts.alertWatch !== false) bestcast.start();
  // Delivery (server/market/delivery.js): NSE's public daily file of traded and delivered quantity for every stock — the one
  // daily reading the broker does not give. No login, no AI; under test it touches no network unless a fetch is handed to it.
  const delivery =
    opts.delivery ||
    new DeliveryStore({ dir: dataDir, fetchImpl: opts.deliveryFetch !== undefined ? opts.deliveryFetch : underTest || opts.marketFetch ? null : globalThis.fetch, now: opts.now, log: opts.log || console, isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d) });
  if (!underTest && opts.deliveryWatch !== false) delivery.start();
  // NSE's surveillance lists, ASM and GSM (server/market/surveillance.js, 30 Dec 2026), read on the trade setup's clock: the three
  // selectors leave those stocks out, and `setup.forStock(symbol).surveillance` carries the flag to whoever asks about one stock.
  const setupFetch = opts.setupFetch !== undefined ? opts.setupFetch : underTest || opts.marketFetch ? async () => ({ ok: false, status: 0 }) : null;
  const surveillance = opts.surveillance || new Surveillance({ docs: store.docs, fetchImpl: /** @type {Args<typeof Surveillance>["fetchImpl"]} */ (/** @type {unknown} */ (setupFetch || ((/** @type {Parameters<typeof fetch>} */ ...a) => globalThis.fetch(...a)))), now: opts.now, log: opts.log || console, isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d) });
  // 31 Dec 2026: and those Zerodha takes no intraday order for (its own list, which Chat Trade already reads each day)
  /** @type {(symbol: string) => unknown | null} */ let notIntraday = /** @type {(symbol: string) => unknown} */ (/** @type {unknown} */ (null)); // set below, once Chat Trade and its list stand
  const barOf = (/** @type {string} */ symbol) => surveillance.flagOf(symbol) || (notIntraday ? notIntraday(symbol) : null);
  picks.flagOf = barOf;
  // The trade setup (server/setup.js, 23 Nov 2026): the fifteen morning readings — NIFTY and BANKNIFTY levels, their option
  // writing, PCR, VIX, FII/DII flows, every F&O stock's build-up, high delivery and the F&O ban — kept fresh BY ITSELF from Zerodha
  // and NSE's public files, with a market lean that is recorded and scored. No AI, no button. It feeds the consensus refiner,
  // TradeAI and the dossier.
  const setup =
    opts.setup ||
    new TradeSetup({ market, delivery, surveillance, docs: store.docs, playbook: ai.playbook, fetchImpl: /** @type {Args<typeof TradeSetup>["fetchImpl"]} */ (/** @type {unknown} */ (setupFetch)), now: opts.now, log: opts.log || console, isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d) });
  if (market.ticker && opts.horizonWatch !== false && opts.alertWatch !== false && opts.setupWatch !== false) setup.start();
  /** @type {{ setup?: object }} */ (consensus).setup = setup;
  // the Watchlist page (29 Nov 2026): every figure for the open watchlist in one read (server/watchboard.js)
  const watchboard = new WatchBoard({ market, delivery, docs: store.docs, now: opts.now, casts: (/** @type {LastOfOut | null} */ prices = null) => ({ rows: bestcast.rows({ prices }) }) });
  // the Watchlist's groups: your own lists and NSE's indices, with the order you dragged them into
  const groupWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      res.status(err && err.status ? err.status : 502).json({ error: (err && err.code) || "watchgroups_failed", message: (err && err.message) || "The watchlists could not be read." });
    }
  };
  app.get("/api/admin/market/watchgroups", requireAdmin, groupWrap(async () => watchboard.groups()));
  app.put("/api/admin/market/watchgroups", requireAdmin, limiter(600, 60 * 1000), groupWrap(async (/** @type {Req} */ req) => watchboard.arrange(req.body || {})));
  app.put("/api/admin/market/watchgroups/list", requireAdmin, limiter(600, 60 * 1000), groupWrap(async (/** @type {Req} */ req) => market.setListSymbols(String(req.body?.id || ""), req.body?.symbols)));
  // /vdesk's "Trading now" (11 Dec 2026): the followed stocks with a trade in play, from the same live calls and scores
  app.get("/api/admin/market/watchboard/inplay", requireAdmin, limiter(300, 60 * 1000), async (req, res) => {
    try {
      res.json(await watchboard.inPlay({ limit: Number(req.query.limit) || 6 }));
    } catch (err) {
      res.status(err && err.status ? err.status : 502).json({ error: (err && err.code) || "inplay_failed", message: (err && err.message) || "The stocks in play could not be read." });
    }
  });
  app.get("/api/admin/market/watchboard", requireAdmin, limiter(600, 60 * 1000), async (req, res) => {
    try {
      res.json(await watchboard.view({ setup, group: String(req.query.group || "").slice(0, 60), show: String(req.query.show || "").split(",").filter(Boolean).slice(0, 60) }));
    } catch (err) {
      res.status(err && err.status ? err.status : 502).json({ error: (err && err.code) || "watchboard_failed", message: (err && err.message) || "The watchlist could not be read." });
    }
  });
  /** @type {Desked} */ (ai).deskSetup = () => setup.brief();
  // Stocks of the Day (server/daypicks.js, 29 Nov 2026): the NIFTY 500's most eligible intraday stocks, long or short, from Kite's
  // quotes and 5-minute bars, the futures build-ups, delivery and news; every call recorded, checked on 1-minute bars and learned
  // from (with a year of the NIFTY 100's stored history). Reads only; no AI model, never an order.
  const daypicks =
    opts.daypicks ||
    new DayPicks({ market, docs: store.docs, history: () => robot.history, historySymbols: () => robot.universe(), wide: () => (opts.daypicksWide === false ? null : wideHistory), groups: () => groupsOf(/** @type {Parameters<typeof groupsOf>[0]} */ (market.indexList)), setup, consensus, guard: /** @type {Args<typeof DayPicks>["guard"]} */ (/** @type {unknown} */ (trainGuard)), playbook: ai.playbook, isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d), now: opts.now, log: opts.log || console, gapMs: opts.daypicksGapMs });
  daypicks.flagOf = /** @type {typeof daypicks.flagOf} */ (/** @type {unknown} */ (barOf));
  daypicks.indexBars = () => indices.bars5("NIFTY 50");
  if (market.ticker && opts.daypicksWatch !== false && opts.alertWatch !== false) daypicks.start();
  const dpWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      if (!(err instanceof DayPicksError)) console.error("[daypicks]", err && err.message ? err.message : err);
      res.status(err.status || 500).json({ error: err.code || "daypicks_failed", message: err.message || "Stocks of the Day failed." });
    }
  };
  // a scan or a training runs in the background; a refusal that comes at once is returned at once
  const dpStart = async (/** @type {() => Promise<unknown>} */ run) => {
    const p = run();
    const early = await Promise.race([p.then(() => null, (/** @type {Error} */ e) => e), new Promise((r) => setTimeout(() => r(null), 150))]);
    if (early) throw early;
    p.catch(() => {});
    return daypicks.view();
  };
  app.get("/api/admin/daypicks", requireAdmin, limiter(240, 60 * 1000), dpWrap(async (/** @type {Req} */ req) => daypicks.view({ group: /** @type {string | undefined} */ (req.query.group) })));
  app.post("/api/admin/daypicks/refresh", requireSuper, limiter(12, 10 * 60 * 1000), dpWrap(async () => dpStart(() => (daypicks.phase().id === "open" ? daypicks.scan({ trigger: "you asked" }) : daypicks.prepare()))));
  app.post("/api/admin/daypicks/learn", requireSuper, limiter(6, 60 * 60 * 1000), dpWrap(async () => dpStart(() => daypicks.settle().then(async () => daypicks.train({ trigger: "you asked" })))));
  /** @type {Desked} */ (ai).deskSetupFor = (/** @type {string} */ symbol) => setup.forStock(symbol);
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("setup", () => setup.fingerprint());
  // the morning call (server/morning.js): for the stock on the Desk, the open, 9:45 and the day's high and low — before the
  // open, at the auction's price (9:08) and at every 5-minute mark to 9:40; scored, and learned again every evening from the
  // stored NIFTY 100 history. Before 9:35 the Live Pulse (and so the AI live read) stands on it. No AI, no orders.
  const morning =
    opts.morning ||
    new Morning({ market, docs: store.docs, history: /** @type {Args<typeof Morning>["history"]} */ (/** @type {unknown} */ (() => robot.history)), universe: () => robot.universe(), openForecast, setup, guard: /** @type {Args<typeof Morning>["guard"]} */ (/** @type {unknown} */ (trainGuard)), playbook: ai.playbook, now: opts.now, log: opts.log || console, isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d) });
  /** @type {{ openingPulse?: Function }} */ (market).openingPulse = (/** @type {string} */ symbol, /** @type {{ session?: { entries: boolean } }} */ day) => morning.pulseLike(symbol, day);
  if (opts.morningWatch !== false && opts.alertWatch !== false) morning.start();
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("morning", () => morning.fingerprint());
  const mWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      if (!err.status) console.error("[morning]", err && err.message ? err.message : err);
      res.status(err.status || 500).json({ error: err.code || "morning_failed", message: err.message || "The morning call failed." });
    }
  };
  app.get("/api/admin/market/morning/:symbol", requireAdmin, limiter(240, 60 * 1000), mWrap(async (req) => {
    const v = await morning.view(String(req.params.symbol || "").trim().toUpperCase().slice(0, 25));
    const ready = v && v.show && /** @type {Signed} */ (req).user.role === "superadmin" ? dailyCheck.today() : null; // "ready to trade?", the owner's own login and limits
    return ready ? { ...v, ready } : v;
  }));
  app.post("/api/admin/market/morning/learn", requireSuper, mWrap(async () => morning.train({ trigger: "you asked" })));
  // The memory governor (server/memory.js): drops these caches when memory is tight, holds heavy jobs back, and outside market
  // hours restarts the server cleanly before pm2's hard limit would kill it mid-work. Every cache here refills from its source.
  const memory =
    opts.memory ||
    new MemoryGovernor({
      log: opts.log || console,
      now: opts.now,
      inSession: () => {
        const t = new Date((opts.now ? opts.now() : Date.now()) + 5.5 * 3600000);
        const m = t.getUTCHours() * 60 + t.getUTCMinutes();
        // from 8:30 (was 9:00, changed 6 Dec 2026): a planned restart must not throw away the pre-market warm-up (8:45–9:10)
        return nseCalendar.isTradingDay(t.toISOString().slice(0, 10)) && m >= 8 * 60 + 30 && m < 15 * 60 + 45;
      },
    });
  const dropMap = (/** @type {Horizon2 | Evidence2 | Ahead2 | Consensus2 | Bestcast2 | MarketService2 | DeliveryStore2 | IndexHistory2 | DayPicks2} */ o, /** @type {string} */ k) => () => o && /** @type {Clearable} */ (/** @type {unknown} */ (o))[k] && typeof /** @type {Clearable} */ (/** @type {unknown} */ (o))[k].clear === "function" && /** @type {Clearable} */ (/** @type {unknown} */ (o))[k].clear?.();
  memory.register("forecaster views", dropMap(horizon, "_cache")).register("evidence views", dropMap(evidence, "_cache")).register("early-call views", dropMap(ahead, "_cache")).register("consensus views", dropMap(consensus, "_cache")).register("desk forecast views", dropMap(bestcast, "_cache")).register("option chains", dropMap(market, "_chainAt")).register("delivery days", dropMap(delivery, "_days")).register("index analyses", dropMap(indices, "cache")).register("stocks of the day tape", dropMap(daypicks, "tape"));
  if (trainGuard) /** @type {{ memory?: object }} */ (trainGuard).memory = memory;
  if (!underTest && opts.memoryWatch !== false) memory.start();
  app.get("/api/admin/system/memory", requireSuper, (req, res) => res.json(memory.status()));
  // deploy from a phone or tablet (server/deploy-request.js): a note for the VPS's own timer; no command is run from here
  const deployRoot = opts.deployRoot || path.join(__dirname, "..");
  app.get("/api/admin/system/deploy", requireSuper, (req, res) => res.json(deployRequest.status(deployRoot)));
  app.post("/api/admin/system/deploy", requireSuper, limiter(10, 60 * 1000), (req, res) => {
    const r = deployRequest.request(deployRoot);
    if (!r.ok) return res.status(409).json({ error: r.state, message: r.state === "deploying" ? "A deploy is already running." : "The server's deploy timer is not running. On the VPS, once: stock-deploy --auto-on" });
    audit(req, "deploy_asked", /** @type {Signed} */ (req).user.email);
    res.json(r);
  });
  app.get("/api/admin/market/setup", requireAdmin, limiter(240, 60 * 1000), hWrap(async () => setup.view()));
  // The research dossier (server/dossier.js): everything the desk knows about one stock in one read — for TradeAI's deep research
  const researchOf = (/** @type {string} */ symbol) => dossier(symbol, { market, horizon, evidence, ahead: /** @type {Parameters<typeof dossier>[1]["ahead"]} */ (/** @type {unknown} */ (ahead)), consensus, delivery, setup, ensemble: ai.ensemble, now: opts.now });
  /** @type {Desked} */ (ai).deskConsensus = (/** @type {string} */ symbol) => consensus.view(symbol);
  /** @type {Desked} */ (ai).deskDelivery = (/** @type {string} */ symbol) => delivery.forSymbol(symbol);
  /** @type {Desked} */ (ai).deskDossier = researchOf;
  // Desk AI (server/ai/deskai.js), switched on by the owner for the stock open on the Desk: the dossier, the filings and headlines,
  // the open intraday position with the stop that rests for it, and the phone for what can not wait
  if (ai.copilot)
    ai.copilot.desk = {
      dossier: researchOf,
      filings: (/** @type {string} */ symbol) => deskNews.briefFor(symbol),
      position: async (/** @type {string} */ symbol) => {
        const p = await flight.deskRead(symbol);
        const g = p && riskGuardian ? riskGuardian.state().positions.find((/** @type {{ key: string }} */ x) => x.key === `NSE:${symbol}:MIS`) : null;
        const c = g && g.cover;
        return p && { ...p, stop: c ? { at: c.stop, covers: c.covered >= c.qty ? "the whole position" : c.covered > 0 ? "a part of the position" : "nothing: no stop rests at the exchange", trailing: !g.waived, ...(g.waived ? { note: "the trader cancelled the automatic stop on purpose" } : {}) } : null };
      },
      urgent: (note) => notifier.send(voice.note(note), "risk"),
    };
  const csSym = (/** @type {Req} */ req) => String(req.params.symbol || "").trim().toUpperCase().slice(0, 25);
  app.get("/api/admin/market/consensus/:symbol", requireAdmin, limiter(240, 60 * 1000), hWrap(async (/** @type {Req} */ req) => consensus.view(csSym(req))));
  // 11 Dec 2026: the Desk's combined forecast — one stock (the Desk's panel) and the followed stocks (the Desk's table)
  // 15 Dec 2026: the followed stocks' prices now (one shared reading of the quotes, never a failure of the table), so each kept
  // forecast in the Desk's table is carried onto the price traded now
  const castPrices = async () => {
    let timer = null;
    try {
      const list = bestcast.watching();
      if (!list.length || typeof market.quotes !== "function") return null;
      const late = new Promise((done) => {
        timer = setTimeout(() => done(null), 2500);
      });
      const r = await Promise.race([market.quotes(list), late]);
      /** @type {Record<string, unknown>} */ const out = {};
      for (const [s, q] of Object.entries((r && r.quotes) || {})) if (q && typeof q.last === "number" && q.last > 0 && !q.stale) out[s] = q.last;
      return out;
    } catch (_) {
      return null;
    } finally {
      if (timer) clearTimeout(timer); // no timer left behind once the quotes have answered
    }
  };
  app.get("/api/admin/market/bestcast", requireAdmin, limiter(240, 60 * 1000), hWrap(async () => bestcast.board({ prices: /** @type {Record<string, number> | null} */ (/** @type {unknown} */ (await castPrices())) })));
  app.get("/api/admin/market/bestcast/:symbol", requireAdmin, limiter(360, 60 * 1000), hWrap(async (/** @type {Req} */ req) => bestcast.view(csSym(req))));
  // "Read now": the delivery files that are missing (a few hundred KB of public data each; no AI, no login)
  app.post("/api/admin/market/delivery/refresh", requireAdmin, limiter(6, 60 * 60 * 1000), hWrap(async () => ({ read: await delivery.refresh({ trigger: "you asked" }), ...delivery.status() })));
  app.get("/api/admin/market/dossier/:symbol", requireAdmin, limiter(60, 60 * 1000), hWrap(async (/** @type {Req} */ req) => researchOf(csSym(req))));
  const startEvidence = async (/** @type {() => Promise<unknown>} */ run) => {
    const p = run();
    const early = await Promise.race([p.then(() => null, (/** @type {Error} */ e) => e), new Promise((r) => setTimeout(() => r(null), 120))]);
    if (early) throw early;
    p.catch(() => {});
    return evidence.board();
  };
  const evSym = (/** @type {Req} */ req) => String(req.params.symbol || "").trim().toUpperCase().slice(0, 25);
  app.get("/api/admin/market/evidence", requireAdmin, hWrap(async () => evidence.board()));
  // the next 15 minutes for each open position: ?list=RELIANCE:long,TCS:short (the page sends what it shows; nothing of an account is read here)
  app.get(
    "/api/admin/market/evidence/positions",
    requireAdmin,
    limiter(120, 60 * 1000),
    hWrap(async (/** @type {Req} */ req) => ({
      rows: await evidence.forPositions(
        String(req.query.list || "")
          .split(",")
          .slice(0, 30)
          .map((x) => x.split(":"))
          .filter((x) => x[0])
          .map(([symbol, side]) => ({ symbol: symbol.trim().toUpperCase().slice(0, 25), side: side === "short" ? "short" : "long" }))
      ),
    }))
  );
  app.get("/api/admin/market/evidence/:symbol", requireAdmin, limiter(240, 60 * 1000), hWrap(async (/** @type {Req} */ req) => evidence.forReader(/** @type {Parameters<typeof evidence.forReader>[0]} */ (/** @type {unknown} */ (await evidence.view(evSym(req)))), /** @type {Signed} */ (req).user.role === "superadmin")));
  // a stock was opened on the Desk: the AI is asked once about it when (and only when) the evidence desk's own test says it is needed
  app.post("/api/admin/market/evidence/:symbol/open", requireAdmin, limiter(120, 60 * 1000), hWrap(async (/** @type {Req} */ req) => {
    // 27 Dec 2026: one automatic AI request per opened stock, not two. While need-based AI is on, the trade plan's decision
    // (ai/tradedecision.js) is that request; the evidence desk's own read stays on its button. Switch need-based AI off and
    // this read runs by itself again, exactly as before.
    if (app.locals.needCovers && app.locals.needCovers()) return { asked: false, why: "The trade plan's AI decision covers an opened stock while need-based AI is on (AI page)." };
    return evidence.opened(evSym(req), { isOwner: /** @type {Signed} */ (req).user.role === "superadmin" });
  }));
  // "Ask the AI" on the board: a click
  app.post("/api/admin/market/evidence/:symbol/ai", requireAdmin, limiter(30, 15 * 60 * 1000), hWrap(async (/** @type {Req} */ req) => evidence.askNow(evSym(req), { isOwner: /** @type {Signed} */ (req).user.role === "superadmin" })));
  app.put("/api/admin/market/evidence/ai", requireSuper, limiter(30, 15 * 60 * 1000), hWrap(async (/** @type {Req} */ req) => evidence.setAi(req.body || {}, /** @type {Signed} */ (req).user.email)));
  app.post("/api/admin/market/evidence/train", requireSuper, limiter(6, 60 * 60 * 1000), hWrap(async () => startEvidence(() => evidence.train({ trigger: "you asked" }))));
  app.post("/api/admin/market/evidence/learn", requireSuper, limiter(12, 60 * 60 * 1000), hWrap(async () => startEvidence(() => evidence.learnDays({ trigger: "you asked" }))));

  // The expiry calendar (server/expiry.js): every weekly and monthly derivatives expiry on NSE and BSE, read from the exchanges'
  // own contract lists (a public file: no login, no key, no AI). It reads them by itself every morning and twice a day, works
  // the rest of the year out from the weekday those contracts fall on and the holiday calendar, and keeps every date that changes.
  // Under test it touches no network unless a fetch is handed to it.
  const expiryCal =
    opts.expiryCalendar ||
    new ExpiryCalendar({
      docs: store.docs,
      cal: { isTradingDay: nseCalendar.isTradingDay, holidayName: nseCalendar.holidayName, known: nseCalendar.known },
      fetchImpl: opts.expiryFetch !== undefined ? opts.expiryFetch : underTest || opts.marketFetch ? null : globalThis.fetch,
      now: opts.now,
      log: opts.log || console,
    });
  if (!underTest && opts.expiryWatch !== false) expiryCal.start();
  app.get("/api/admin/market/expiries", requireAdmin, limiter(120, 60 * 1000), hWrap(async () => expiryCal.view()));

  // The Research page's one-stock view (28 Nov 2026): the stock's event days, your record on it, and the AI analyst's reading of the
  // desk's dossier — the AI page's default model (once per stock and session phase; by itself only where it may run on its own).
  const stockResearch = new StockResearch({
    docs: store.docs,
    ai,
    dossier: (/** @type {string} */ symbol) => researchOf(symbol),
    events: () => {
      const ex = expiryCal.view();
      return { expiries: (ex.exchanges || []).flatMap((/** @type {ExchangeRows} */ e) => (e.rows || []).map((/** @type {{ date: string, kind: string }} */ r) => ({ date: r.date, kind: r.kind, exchange: e.id }))), custom: [...autopilot.customEvents(), ...(autopilot.filedEvents ? autopilot.filedEvents() : [])] };
    },
    history: (/** @type {string} */ symbol) => stockHistory({ rows: typeof store.docs.items === "function" ? store.docs.items("analysis_outcomes") : [], symbol }),
    now: opts.now,
    log: opts.log || console,
  });
  // The Advisor's and the Screener's AI review and your record on their stocks (28 Nov 2026): the default model, by itself
  // only where it may run on its own (once per page, index and session phase), else on a press; the record for the owner only.
  const pageReview = new PageReview({
    ten: (/** @type {string} */ group) => morningTen.brief({ group }), // 8 Dec 2026: the Ten at 8 AM's AI review (free by itself, paid on a press)
    docs: store.docs,
    ai,
    market,
    daypicks, // Stocks of the Day (29 Nov 2026): the list and its record in brief
    // /vdesk's market briefing (29 Nov 2026): the market only, never an account
    home: () => homeBrief({ market, setup, daypicks, social, expiries: () => expiryCal.view() }),
    records: (/** @type {unknown} */ symbols) => recordsBySymbol({ rows: typeof store.docs.items === "function" ? store.docs.items("analysis_outcomes") : [], symbols: /** @type {string[] | null | undefined} */ (symbols) }),
    setup,
    // the Calendar (28 Nov 2026): the expiries of the next 30 days, the holidays ahead and your results by kind of day
    calendar: () => {
      const ev = expiryCal.view();
      const today = ev.today;
      const until = new Date(Date.parse(`${today}T00:00:00Z`) + 30 * 86400000).toISOString().slice(0, 10);
      const all = (ev.exchanges || []).flatMap((e) => (e.rows || []).map((r) => ({ date: r.date, kind: r.kind, exchange: e.id, day: r.day, what: r.what, indices: r.indices, daysLeft: r.daysLeft, past: r.past })));
      const ns = nextSession({ now: opts.now ? opts.now() : exchangeClock.exchangeNow(), official: nseHolidays.snapshot(), upcomingCount: 6 });
      // the days the whole market waits for (1 Jan 2027): the Budget, the RBI, the US Fed, and what the owner typed of that kind
      const typed = (typeof autopilot.customEvents === "function" ? autopilot.customEvents() : []).filter((/** @type {{ kind: string, date: string }} */ e) => ["budget", "rbi", "fed"].includes(e.kind) && e.date >= today);
      const far = new Date(Date.parse(`${today}T00:00:00Z`) + 120 * 86400000).toISOString().slice(0, 10);
      const clock12 = (/** @type {string} */ hm) => (/^\d{1,2}:\d{2}$/.test(hm || "") ? `${Number(hm.split(":")[0]) % 12 || 12}:${hm.split(":")[1]} ${Number(hm.split(":")[0]) < 12 ? "AM" : "PM"}` : "");
      const policy = [...typed, ...policyDays({ from: today, to: far, typed })].sort((a, b) => (a.date < b.date ? -1 : 1)).slice(0, 5);
      return {
        today,
        policy: policy.map((p) => ({ date: p.date, kind: p.kind, title: p.title, time: clock12(p.time), what: p.kind === "budget" ? "smaller, no new trades" : p.kind === "rbi" ? "an ordinary day" : "after our close", advice: p.advice || "", daysAway: Math.round((Date.parse(`${p.date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000) })),
        // the next 30 days, and each exchange's next monthly expiry even when it falls a little later
        expiries: all.filter((r) => !r.past && (r.date <= until || (ev.exchanges || []).some((e) => e.id === r.exchange && e.nextMonthly && e.nextMonthly.date === r.date && r.kind === "monthly"))).map((/** @type {{ past: unknown }} */ { past, ...r }) => r),
        holidays: (ns.upcoming || []).map((h) => ({ date: h.date, weekday: h.weekday, name: h.name, daysAway: h.daysAway })),
        stats: dayTypeStats({ rows: typeof store.docs.items === "function" ? store.docs.items("analysis_outcomes") : [], expiries: all }),
      };
    },
    now: opts.now,
    log: opts.log || console,
  });
  const dayCal = new DayCalendar({
    docs: store.docs,
    fetchImpl: opts.dayCalendarFetch !== undefined ? opts.dayCalendarFetch : underTest || opts.marketFetch ? null : globalThis.fetch,
    filings: () => filings,
    news: social,
    global: market.global,
    holidays,
    market: /** @type {any} */ ({ daily: (/** @type {string} */ s) => withPriority("background", () => market.daily(s)), context: marketNow }),
    setup,
    list: (/** @type {string} */ id) => (market.indexList ? market.indexList.list(id) : null) || [],
    isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d),
    lastSession: (/** @type {string} */ d) => nseCalendar.lastTradingDayOfMonth(d),
    connected: () => market.mode() === "kite",
    now: opts.now,
    log: opts.log || console,
  });
  // The printable trading calendar (28 Nov 2026): one year day by day — NSE's closures, expiries, month-ends and the owner's events
  // Since 2 January 2027 with everything else known of each day (daycal/service.js), which fills itself at 8:30 AM and 8:30 PM; `?day=`: all of one day
  const mineNow = () => new Set([...social.settings().watch, ...market.watchlist(), .../** @type {string[]} */ (posCache.list)]);
  app.get("/api/admin/calendar/year", requireAdmin, limiter(60, 60 * 1000), hWrap(async (/** @type {Req} */ req) => {
    if (/^20\d\d-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/.test(String(req.query.day || ""))) return dayCal.day(String(req.query.day), mineNow());
    const now = opts.now ? opts.now() : Date.now();
    const thisYear = Number(new Date(now + 5.5 * 3600000).toISOString().slice(0, 4));
    // any year up to the latest one NSE has published (or next year): a newly published year opens by itself
    const nseYears = nseHolidays.snapshot()?.years || {};
    const { max } = calendarYears({ thisYear, nseYears });
    const year = Math.min(max, Math.max(2014, Number(req.query.year) || thisYear));
    const known = dayCal.year(year, mineNow());
    const out = calendarYear({
      nseList: /** @type {NonNullable<Parameters<typeof calendarYear>[0]>["nseList"]} */ (/** @type {unknown} */ (/** @type {Record<number, object>} */ (nseYears)[year] || null)),
      year,
      today: new Date(now + 5.5 * 3600000).toISOString().slice(0, 10),
      cal: /** @type {NonNullable<Parameters<typeof calendarYear>[0]>["cal"]} */ (/** @type {unknown} */ (nseCalendar)),
      expiries: expiryCal.forYear(year),
      custom: ((typed) => [...typed, ...policyDays({ from: `${year}-01-01`, to: `${year}-12-31`, typed })])(typeof autopilot.customEvents === "function" ? autopilot.customEvents() : []),
    });
    return { ...out, days: Object.fromEntries(Object.entries(out.days).map(([d, x]) => [d, known[d] ? { ...x, more: known[d] } : x])), filled: dayCal.status() };
  }));
  app.post("/api/admin/calendar/fill", requireAdmin, limiter(6, 60 * 60 * 1000), hWrap(async () => {
    dayCal.fill({ trigger: "you asked" }).catch((/** @type {Error} */ err) => (opts.log || console).error(`[daycal] ${err.message}`));
    return dayCal.status();
  }));
  // the years the printable calendar can be made for, and the newest one NSE has published (the Print tab shows "ready" for it)
  app.get("/api/admin/calendar/years", requireAdmin, limiter(60, 60 * 1000), hWrap(async () => {
    const now = opts.now ? opts.now() : Date.now();
    const thisYear = Number(new Date(now + 5.5 * 3600000).toISOString().slice(0, 4));
    return calendarYears({ thisYear, nseYears: nseHolidays.snapshot()?.years || {}, sourceOf: nseCalendar.sourceOf });
  }));
  const reviewSyms = (/** @type {unknown} */ q) => String(q || "").split(",").map((s) => s.trim().toUpperCase()).filter((s) => /^[A-Z0-9&._-]{1,25}$/.test(s)).slice(0, 600);
  // Positions (28 Nov 2026): each trader's own account, so the trader's own Zerodha service is read and the review is kept per person
  // (a short fingerprint of the sign-in, never the address itself).
  const whoOf = (/** @type {Req} */ req) => require("crypto").createHash("sha256").update(String(/** @type {Signed} */ (req).user.email || /** @type {Signed} */ (req).user.id || "")).digest("hex").slice(0, 12);
  app.get("/api/admin/review/positions", requireTrader, limiter(120, 60 * 1000), hWrap(async (/** @type {Req} */ req) => pageReview.view("positions", { symbols: reviewSyms(req.query.symbols), isOwner: /** @type {Signed} */ (req).user.role === "superadmin", trading: /** @type {Signed} */ (req).trading, who: whoOf(req) })));
  app.post("/api/admin/review/positions/ai", requireTrader, limiter(20, 60 * 60 * 1000), hWrap(async (/** @type {Req} */ req) => pageReview.analyse("positions", { provider: req.body?.provider, model: req.body?.model, trading: /** @type {Signed} */ (req).trading, who: whoOf(req), isOwner: /** @type {Signed} */ (req).user.role === "superadmin" })));
  // 8 Dec 2026 (the owner): the 7:30 AM analysis — one request to the default model each trading morning (switchable)
  const morningAi =
    opts.morningAi ||
    new MorningAI({ docs: store.docs, review: pageReview, ai, ten: () => morningTen.brief(), kiteOn: () => kiteOn(), isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d), now: opts.now, log: opts.log || console });
  if (opts.morningAiWatch !== false && opts.alertWatch !== false && !underTest) morningAi.start();
  app.get("/api/admin/morning-ai", requireAdmin, limiter(120, 60 * 1000), hWrap(async (/** @type {Req} */ req) => {
    const v = morningAi.view();
    return /** @type {Signed} */ (req).user.role === "superadmin" ? v : { ...v, settings: { mode: v.settings.mode } };
  }));
  app.post("/api/admin/morning-ai/run", requireSuper, limiter(6, 60 * 60 * 1000), hWrap(async () => {
    morningAi.run({ trigger: "you asked", press: true }).catch(() => {});
    return morningAi.view();
  }));
  app.put("/api/admin/morning-ai/settings", requireOwner, limiter(30, 10 * 60 * 1000), hWrap(async (/** @type {Req} */ req) => morningAi.setSettings(req.body || {})));
  app.get("/api/admin/review/:page", requireAdmin, limiter(120, 60 * 1000), hWrap(async (/** @type {Req} */ req) => pageReview.view(String(req.params.page), { index: /** @type {string | undefined} */ (req.query.index), symbols: reviewSyms(req.query.symbols), isOwner: /** @type {Signed} */ (req).user.role === "superadmin" })));
  app.post("/api/admin/review/:page/ai", requireAdmin, limiter(20, 60 * 60 * 1000), hWrap(async (/** @type {Req} */ req) => pageReview.analyse(String(req.params.page), { index: req.body?.index, provider: req.body?.provider, model: req.body?.model, isOwner: /** @type {Signed} */ (req).user.role === "superadmin" })));
  app.get("/api/admin/research/stock/:symbol", requireAdmin, limiter(120, 60 * 1000), hWrap(async (/** @type {Req} */ req) => stockResearch.view(csSym(req), { isOwner: /** @type {Signed} */ (req).user.role === "superadmin" })));
  app.post("/api/admin/research/stock/:symbol/ai", requireAdmin, limiter(20, 60 * 60 * 1000), hWrap(async (/** @type {Req} */ req) => stockResearch.analyse(csSym(req), { provider: req.body?.provider, model: req.body?.model, isOwner: /** @type {Signed} */ (req).user.role === "superadmin" })));
  // "Check now": read the exchanges' lists this minute (a few megabytes of public data; no AI, no login)
  app.post("/api/admin/market/expiries/refresh", requireAdmin, limiter(12, 60 * 60 * 1000), hWrap(async () => {
    const r = await expiryCal.refresh({ trigger: "you asked" });
    return { ...expiryCal.view(), refreshed: r };
  }));

  // The market recorder (server/recorder.js): every minute of every session it reads every NIFTY 100 stock, the watchlist, the indices
  // and each one's near-month future — price, volume, the quantity waiting to buy and to sell, open interest — with no page open, keeps
  // the session in the database, and each evening learns what those readings add to the forecaster. It reads only; it asks no AI model.
  const recorder =
    opts.recorder ||
    new Recorder({ market, docs: store.docs, universe: () => robot.universe(), horizon, playbook: ai.playbook, isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d), now: opts.now, log: opts.log || console, costs: /** @type {Args<typeof Recorder>["costs"]} */ (/** @type {unknown} */ (require("./market/costs"))) });
  if (typeof recorder.model === "function") recorder.model(); // each stock's usual spread, as recorded so far, is in every cost from the start (market/costs.js useSpreads)
  horizon.flow = /** @type {typeof horizon.flow} */ (/** @type {unknown} */ (recorder)); // the forecast shows the order book and open interest of the bar's close, and uses them once they are proven
  // The live-price update (server/nowcast.js, 8 Dec 2026): between bar closes the 5- and 15-minute forecast is updated with the price
  // traded now; each evening the recorded sessions are replayed to measure it, and it leads the Desk only once it is proven to miss less.
  const nowcast = opts.nowcast || new Nowcast({ docs: store.docs, recorder, horizon, now: opts.now, log: opts.log || console });
  /** @type {{ nowcast?: object }} */ (horizon).nowcast = nowcast;
  app.get("/api/admin/market/nowcast", requireAdmin, (req, res) => res.json(nowcast.status()));
  app.post("/api/admin/market/nowcast/learn", requireSuper, limiter(12, 60 * 60 * 1000), async (req, res) => {
    nowcast.learn({ trigger: "you asked" }).catch(() => {});
    await new Promise((r) => setTimeout(r, 120));
    res.json(nowcast.status());
  });
  if (market.ticker && opts.recorderWatch !== false && opts.alertWatch !== false && !underTest) recorder.start();
  app.get("/api/admin/recorder", requireAdmin, (req, res) => res.json(recorder.status()));
  app.post("/api/admin/recorder/learn", requireSuper, limiter(12, 60 * 60 * 1000), async (req, res) => {
    recorder.learn({ trigger: "you asked" }).catch(() => {});
    await new Promise((r) => setTimeout(r, 120));
    res.json(recorder.status());
  });
  // The option recorder (server/optrecorder.js, 4 Dec 2026): NIFTY and BANK NIFTY chains every minute, F&O stocks every five,
  // kept on the cold shelf so OI, PCR, implied volatility and max pain can be measured on the bench later. Reads quotes only.
  const optionRecorder =
    opts.optionRecorder || new OptionRecorder({ market, docs: store.docs, universe: () => robot.universe(), isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d), now: opts.now, log: opts.log || console });
  if (market.ticker && opts.recorderWatch !== false && opts.alertWatch !== false && !underTest) optionRecorder.start();
  app.get("/api/admin/option-recorder", requireAdmin, limiter(120, 60 * 1000), (req, res) => {
    if (!req.query.symbol) return res.json(optionRecorder.status());
    const sym = String(req.query.symbol).toUpperCase(); // one underlying's stored summaries
    if (!/^[A-Z0-9&._ -]{1,30}$/.test(sym)) return res.status(400).json({ error: "bad_symbol", message: "Unknown symbol." });
    res.json(optionRecorder.history(sym));
  });
  // one request for a screen's first reads (server/reads.js): each is made as the same person, so its own checks still apply
  app.get("/api/admin/reads", requireAdmin, limiter(240, 60 * 1000), async (req, res) => res.json(await together(req, /** @type {Parameters<typeof together>[1]} */ (/** @type {unknown} */ (req.query.p || [])))));

  // The vault (server/vault.js): every dataset in the database as a download, and backups of all of it — made by itself once a day,
  // kept on the server's disk and downloadable. A restore is done with the server stopped (server/restore.js).
  // Owner only (phase 8, 4 Dec 2026, as this comment always said): making, downloading and deleting backups, and downloading any
  // record, log or collection — they hold other people's accounts, the WhatsApp PIN's hash and private records. Superadmins keep
  // the vault's status and the market-data downloads (bars and order-book tapes).
  const vault = opts.vault || new Vault({ docs: store.docs, dataDir, recorder, now: opts.now, log: opts.log || console });
  if (!/** @type {{ options?: object }} */ (vault).options) /** @type {{ options?: object }} */ (vault).options = optionRecorder; // the option tape's downloads (4 Dec 2026)
  // The whole backup, its way in, and the nightly copy in the owner's Google Drive (server/clone/service.js, 2 Jan 2027)
  const clone = opts.clone || new CloneService({
    docs: store.docs,
    dataDir,
    keys: { settings: settingsKey, session: sessionKey },
    google: credentials,
    now: opts.now,
    log: opts.log || console,
    standby,
    fetchImpl: opts.driveFetch,
    busy: () => (supervisor.running ? `"${(supervisor.duties.find((/** @type {{ id: string }} */ x) => x.id === /** @type {{ id: string }} */ (supervisor.running).id) || { name: "A job" }).name}" is running now. Try again when it is done.` : ""),
    tell: (text) => notifier.send(voice.note({ level: "warn", title: "Nightly backup", text }), "ops"),
    // not connected: nothing can be asked; the screen says to look in Kite first
    trades: async () => {
      if (market.mode() !== "kite") return "";
      const [p, o] = await Promise.all([trading.positions(), trading.orders()]);
      const open = p.net.filter((x) => x.quantity !== 0).length;
      const waits = o.filter((x) => /^(OPEN|TRIGGER PENDING|AMO REQ RECEIVED|MODIFY PENDING|VALIDATION PENDING)/.test(String(x.status))).length;
      return open || waits ? `This waits until nothing is open at Zerodha: ${open} position${open === 1 ? "" : "s"} and ${waits} order${waits === 1 ? "" : "s"} are.` : "";
    },
    ...(process.env.NODE_TEST_CONTEXT ? { restart: () => false } : {}),
  });
  const vWrap = (/** @type {(req: Req, res: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (!err.status) console.error("[vault]", err && err.message ? err.message : err);
      if (!res.headersSent) res.status(err.status || 500).json({ error: err.code || "vault_failed", message: err.message || "The download failed." });
      else res.end();
    }
  };
  // the whole backups are the owner's alone; anybody else is not even told that there are some
  const fullOf = (/** @type {Req} */ req) => (/** @type {Signed} */ (req).user.owner ? { full: { ...clone.status(), ready: standby.on() ? beforeLive() : null } } : {});
  // what the owner looks at before "Make this server live"
  const beforeLive = () => {
    const c = clone.status().plan;
    const clock = exchangeClock.status();
    const off = Math.abs(clock.offsetMs || 0);
    const kite = market.mode() === "kite";
    const ip = ownAddress();
    return [
      ...(c && c.lines ? [{ what: "Clone check", ok: c.lines.every((l) => l.ok), text: c.lines.every((l) => l.ok) ? "passed, every record compared" : "not passed" }] : []),
      { what: "Zerodha", ok: kite, text: kite ? "signed in" : "not signed in on this server yet" },
      { what: "Clock", ok: Boolean(clock.syncedAt) && off < 2000, text: clock.syncedAt ? `${(off / 1000).toFixed(1)} s away from the time servers` : "not compared with a time server yet" },
      { what: "Address", ok: Boolean(ip), text: ip ? `${ip}. The Kite developer console must have this one, or Zerodha refuses the orders.` : "this machine does not show its public address: look in the hosting company's panel, and enter it in the Kite developer console." },
    ];
  };
  const sendFile = (/** @type {Response2} */ res, /** @type {string} */ name, /** @type {string} */ type, /** @type {string} */ body) => {
    res.set({ "Content-Type": type, "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" });
    res.send(body);
  };
  const missing = (/** @type {Response2} */ res, /** @type {string} */ message = "There is nothing stored under that name.") => res.status(404).json({ error: "not_found", message });
  // a big download is written through gzip a piece at a time, so it never sits whole in memory
  const gzStream = async (/** @type {Response2} */ res, /** @type {string} */ name, /** @type {AsyncIterable<string | Buffer | null> | Iterable<string | Buffer | null>} */ pieces) => {
    res.set({ "Content-Type": "application/gzip", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" });
    const gz = zlibLib.createGzip();
    gz.pipe(res);
    for await (const piece of pieces) if (piece && !gz.write(piece)) await new Promise((r) => gz.once("drain", r));
    gz.end();
  };
  app.get("/api/admin/vault", requireSuper, limiter(60, 60 * 1000), vWrap(async (req, res) => res.json({ ...vault.status(), datasets: await vault.datasets(), recorder: recorder.status(), ...fullOf(req) })));
  app.get("/api/admin/vault/status", requireSuper, limiter(120, 60 * 1000), vWrap(async (req, res) => res.json({ ...vault.status(), ...fullOf(req) })));
  app.put("/api/admin/vault/settings", requireOwner, limiter(30, 10 * 60 * 1000), vWrap(async (req, res) => {
    /** @type {Partial<NonNullable<typeof req.body>>} */ const b = req.body || {};
    vault.setSettings({ auto: /** @type {boolean} */ (typeof b.auto === "boolean" ? b.auto : undefined), keep: Number.isInteger(b.keep) ? b.keep : undefined });
    res.json(vault.status());
  }));
  app.post("/api/admin/vault/backup", requireOwner, limiter(12, 60 * 60 * 1000), vWrap(async (req, res) => {
    await vault.backup({ trigger: "you asked" });
    res.json(vault.status());
  }));
  app.get("/api/admin/vault/backups/:file", requireOwner, limiter(30, 10 * 60 * 1000), vWrap(async (req, res) => {
    const whole = clone.pathOf(req.params.file);
    if (whole) {
      audit(req, "backup_download", /** @type {Signed} */ (req).user.email, { file: path.basename(whole) });
      // (sendFile answers a request for a part: a broken download goes on where it stopped)
      return res.sendFile(whole, { dotfiles: "allow", headers: { "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="${path.basename(whole)}"`, "Cache-Control": "no-store" } }, () => {});
    }
    const p = vault.pathOf(String(req.params.file || ""));
    if (!p) return missing(res, "There is no backup with that name.");
    res.set({ "Content-Type": "application/gzip", "Content-Disposition": `attachment; filename="${path.basename(p)}"`, "Cache-Control": "no-store" });
    fs.createReadStream(p).on("error", () => res.end()).pipe(res);
  }));
  app.delete("/api/admin/vault/backups/:file", requireOwner, limiter(30, 10 * 60 * 1000), vWrap(async (req, res) => {
    const f = String(req.params.file || "");
    if (!clone.remove(f) && !vault.remove(f)) return missing(res, "There is no backup with that name.");
    res.json({ ...vault.status(), ...fullOf(req) });
  }));
  // everything the two buttons do, one word each; what takes long goes on in the background and vault/status says how far it is
  const DO = /** @type {Record<string, (b: any, req: Req, res: Response2) => unknown>} */ ({
    passphrase: (b) => clone.setPass(b.pass, b.again),
    full: () => void clone.backup().catch(() => {}),
    cancel: () => clone.cancel(),
    send: (b) => void clone.sendNow(String(b.file || "")).catch(() => {}),
    drive: (b) => clone.setDrive(b),
    connect: (b, req, res) => {
      const state = randomToken(18);
      const url = clone.connectUrl(redirectUri(req), state, b.wide === true);
      res.append("Set-Cookie", cookie(OAUTH_COOKIE, sign(/** @type {any} */ ({ state, drive: true }), sessionKey, OAUTH_TTL), { maxAge: OAUTH_TTL, path: "/api/auth/google", secure: isSecure(req) }));
      return { url };
    },
    disconnect: () => clone.disconnect(),
    list: async () => ({ copies: await clone.driveList() }),
    fetch: (b) => void clone.fetchDrive(String(b.id || "")).catch(() => {}),
    upload: (b) => clone.uploadBegin(b),
    check: (b) => void clone.check(b.file, String(b.pass || "")).catch(() => {}),
    test: (b) => void clone.rehearse(b.file, String(b.pass || "")).catch(() => {}),
    import: (b) => void clone.importFile(b.file, String(b.pass || ""), b.word).catch(() => {}),
    back: () => clone.goBack(),
    forget: () => clone.forget(),
    remove: (b) => void clone.remove(String(b.file || "")),
    live: (b) => {
      if (b.sure !== true) throw Object.assign(new Error("Say first that the other server is stopped or retired."), { status: 400, code: "sure" });
      standby.live();
    },
    retire: () => standby.retire(),
  });
  const QUIET = new Set(["list", "upload", "cancel"]);
  app.post("/api/admin/vault/do/:what", requireOwner, limiter(60, 10 * 60 * 1000), vWrap(async (req, res) => {
    const what = String(req.params.what);
    if (!Object.prototype.hasOwnProperty.call(DO, what)) return missing(res, "There is no such action.");
    const more = await DO[what](req.body || {}, req, res);
    if (!QUIET.has(what)) audit(req, `backup_${what}`, /** @type {Signed} */ (req).user.email, {});
    res.json({ ...vault.status(), ...fullOf(req), ...(more && typeof more === "object" ? more : {}) });
  }));
  app.put("/api/admin/vault/piece", requireOwner, limiter(3000, 10 * 60 * 1000), express.raw({ type: () => true, limit: "5mb" }), vWrap(async (req, res) => res.json(clone.uploadPiece(Number(req.query.at), String(req.query.sha || ""), req.body))));
  app.get("/api/admin/vault/collection/:name", requireOwner, limiter(60, 10 * 60 * 1000), vWrap(async (req, res) => {
    const name = String(req.params.name || "");
    const items = vault.items(name);
    if (!items) return missing(res);
    if (req.query.format === "csv") {
      const csv = vault.collectionCsv(name);
      if (csv === null) return missing(res, "This list has its own downloads.");
      return sendFile(res, `${name}.csv`, "text/csv; charset=utf-8", csv);
    }
    sendFile(res, `${name}.json`, "application/json; charset=utf-8", JSON.stringify(items));
  }));
  app.get("/api/admin/vault/doc", requireOwner, limiter(120, 10 * 60 * 1000), vWrap(async (req, res) => {
    const name = String(req.query.name || "");
    const d = vault.doc(name);
    if (!d) return missing(res);
    sendFile(res, name.replace(/\//g, "-"), d.type, d.body);
  }));
  app.get("/api/admin/vault/log", requireOwner, limiter(30, 10 * 60 * 1000), vWrap(async (req, res) => {
    const name = String(req.query.name || "");
    const body = vault.log_(name);
    if (body === null) return missing(res);
    sendFile(res, `${name.replace(/\//g, "-")}.jsonl`, "application/x-ndjson; charset=utf-8", body);
  }));
  // the big files, every session or stock in one: /tape.csv.gz, /options.csv.gz, /history.csv.gz (one route, the same addresses)
  const everyOne = /** @type {Record<string, (res: Response2) => Promise<void>>} */ ({});
  app.get("/api/admin/vault/:which.csv.gz", requireSuper, limiter(18, 10 * 60 * 1000), vWrap(async (req, res) => {
    const which = String(req.params.which);
    return Object.prototype.hasOwnProperty.call(everyOne, which) ? everyOne[which](res) : missing(res);
  }));
  // the recorded tape: one session as a spreadsheet, or every session in one compressed file
  everyOne.tape = async (res) => {
    const dates = recorder.status().days.map((/** @type {{ date: string }} */ d) => d.date).concat(Object.keys(recorder._index().days)).filter((/** @type {string} */ d, /** @type {number} */ i, /** @type {string[]} */ a) => a.indexOf(d) === i).sort();
    await gzStream(res, "recorded-tape.csv.gz", (async function* pieces() {
      let first = true;
      for (const date of dates) {
        const csv = await recorder.csv(date);
        if (!csv) continue;
        yield first ? csv : csv.slice(csv.indexOf("\n") + 1);
        first = false;
      }
    })());
  };
  // the option tape: one session's chain summaries as a spreadsheet, or every session in one compressed file
  everyOne.options = async (res) => {
    const dates = optionRecorder.status().days.map((/** @type {{ date: string }} */ d) => d.date).sort();
    await gzStream(res, "recorded-option-chains.csv.gz", (async function* pieces() {
      let first = true;
      for (const date of dates) {
        const csv = await optionRecorder.csv(date);
        if (!csv) continue;
        yield first ? csv : csv.slice(csv.indexOf("\n") + 1);
        first = false;
      }
    })());
  };
  app.get("/api/admin/vault/options/:date", requireSuper, limiter(60, 10 * 60 * 1000), vWrap(async (req, res) => {
    const date = String(req.params.date || "");
    const csv = /^\d{4}-\d{2}-\d{2}$/.test(date) ? await optionRecorder.csv(date) : null;
    if (!csv) return missing(res, "No option chains are recorded for that date.");
    sendFile(res, `recorded-option-chains-${date}.csv`, "text/csv; charset=utf-8", csv);
  }));
  app.get("/api/admin/vault/tape/:date", requireSuper, limiter(60, 10 * 60 * 1000), vWrap(async (req, res) => {
    const date = String(req.params.date || "");
    const csv = /^\d{4}-\d{2}-\d{2}$/.test(date) ? await recorder.csv(date) : null;
    if (!csv) return missing(res, "No session is recorded for that date.");
    sendFile(res, `recorded-tape-${date}.csv`, "text/csv; charset=utf-8", csv);
  }));
  // the NIFTY 100's stored 5-minute history: one stock as a spreadsheet, or every stock in one compressed file
  everyOne.history = async (res) => {
    const symbols = vault.historySymbols();
    await gzStream(res, "nifty100-5minute-history.csv.gz", (async function* pieces() {
      for (let i = 0; i < symbols.length; i += 1) {
        yield vault.historyCsv(symbols[i], i === 0);
        await new Promise((r) => setImmediate(r));
      }
    })());
  };
  app.get("/api/admin/vault/history/:symbol", requireSuper, limiter(120, 10 * 60 * 1000), vWrap(async (req, res) => {
    const symbol = String(req.params.symbol || "").toUpperCase().slice(0, 25);
    const csv = vault.historyCsv(symbol);
    if (!csv) return missing(res, "That stock's history is not stored.");
    sendFile(res, `${symbol.replace(/[^A-Z0-9&_-]/g, "_")}-5minute.csv`, "text/csv; charset=utf-8", csv);
  }));

  // The desk's intraday knowledge base (market/knowledge.js) and the set-up lab (server/setuplab.js):
  // every classic set-up measured on the NIFTY 100's recent sessions after costs, each weekday evening.
  // Its record weighs each set-up in the live scanner and is written into the trading-skills file.
  const setupLab = opts.setupLabService || new SetupLab({ market, ai, docs: store.docs, now: opts.now, log: opts.log || console });
  scanner.edges = () => setupLab.edges();
  if (market.ticker && opts.setupLab !== false && opts.alertWatch !== false) setupLab.start();
  const labWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      if (!(err instanceof SetupLabError)) console.error("[setuplab]", err && err.message ? err.message : err);
      res.status(err.status || 500).json({ error: err.code || "setuplab_failed", message: err.message || "The set-up lab failed." });
    }
  };
  app.get("/api/admin/setups", requireAdmin, limiter(120, 60 * 1000), labWrap(async () => ({ lab: setupLab.view(), knowledge: knowledge.all() })));
  // the whole knowledge base by area, or (?q=) the pages that answer a question best — the same search the AI uses
  app.get("/api/admin/knowledge", requireAdmin, limiter(240, 60 * 1000), labWrap(async (/** @type {Req} */ req) => {
    const q = String(req.query.q || "").slice(0, 200);
    if (q.trim()) return { q, results: knowledge.search(q, { limit: 8 }) };
    const all = knowledge.all();
    return { count: all.count, areas: all.areas, packs: Object.keys(knowledge.PACKS) };
  }));
  app.post("/api/admin/setups/run", requireSuper, limiter(4, 60 * 60 * 1000), labWrap(async () => {
    setupLab.run({ trigger: "asked" }).catch(() => {});
    return { lab: setupLab.view() };
  }));

  // The bench (server/bench.js, phase 3, 4 Dec 2026): every engine that makes intraday trade calls traded under ONE set of
  // rules on the stored year of NIFTY 100 5-minute bars, beside a coin-flip control, so their records can be compared.
  // The long daily history (server/longhistory.js, 4 Dec 2026): up to ten years of saved daily bars per NIFTY 100 stock, kept
  // filled once a day; the bench's trend layer (market/trendfc.js) is fitted and scored on it. Reads the market's own cache.
  const longHistory = opts.longHistoryService || new LongHistory({ market, universe: () => robot.universe(), now: opts.now, log: opts.log || console });
  const bench = opts.benchService || new Bench({ docs: store.docs, history: /** @type {Args<typeof Bench>["history"]} */ (/** @type {unknown} */ (() => robot.history)), universe: () => robot.universe(), long: (/** @type {string} */ symbol) => longHistory.days(symbol), longAt: () => longHistory.filledAt, wide: (/** @type {string} */ symbol) => daily500.days(symbol), wideSymbols: () => (opts.benchWide === false ? [] : nifty500()), now: opts.now, log: opts.log || console });
  const benchWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      if (!(err instanceof BenchError)) console.error("[bench]", err && err.message ? err.message : err);
      res.status(err.status || 500).json({ error: err.code || "bench_failed", message: err.message || "The bench failed." });
    }
  };
  // Page and tab opens (server/usage.js, phase 4, 4 Dec 2026): a count per day, no names, kept here and sent nowhere —
  // so what to keep, merge or hide rests on what is actually used.
  const usage = opts.usageService || new Usage({ docs: store.docs, now: opts.now, log: opts.log || console });
  app.post("/api/admin/usage/open", requireAdmin, limiter(600, 60 * 1000), (req, res) => {
    /** @type {Partial<NonNullable<typeof req.body>>} */ const b = req.body || {};
    res.json({ counted: usage.open(typeof b.page === "string" ? b.page : "", typeof b.tab === "string" ? b.tab : "") });
  });
  app.get("/api/admin/usage", requireSuper, limiter(60, 60 * 1000), (req, res) => {
    const days = Math.max(1, Math.min(90, Number(req.query.days) || 14));
    res.json(usage.summary({ days }));
  });
  // ?part=trust (31 Dec 2026): only what each engine has been worth, by the one rule of the record (market/trustboard.js), for the home page
  const { trustBoard } = require("./market/trustboard");
  const champions = new (require("./champions").Champions)({ docs: store.docs, now: opts.now });
  champions.started(require("./build-mark").buildMark());
  daypicks.holdOf = () => require("./market/accuracy").holdOf(bench.view().accuracy, "daypicks");
  const trustNow = () => trustBoard({ call: () => (/** @type {Trusted} */ (market).callTrust && /** @type {Trusted} */ (market).callTrust?.()) || CALL_RECORD, bench: () => bench.view(), daypicks: () => daypicks.sides(), ten: () => morningTen.measured(), autopilot: () => autopilot.record() });
  app.get("/api/admin/bench", requireAdmin, limiter(120, 60 * 1000), benchWrap(async (req) => {
    if (req.query.part === "trust") return { trust: trustNow() };
    const view = bench.view();
    if (req.query.part === "accuracy") return { at: view.at || null, accuracy: view.accuracy || null, models: champions.list(), review: improver.view() }; // the page "System health and accuracy"
    return { bench: view };
  }));
  app.post("/api/admin/bench/run", requireSuper, limiter(4, 60 * 60 * 1000), benchWrap(async () => {
    bench.run({ trigger: "asked" }).catch(() => {});
    return { bench: bench.view() };
  }));
  // The call card (server/callcard.js, 4 Dec 2026): direction, 68%/90% ranges, entry, stop, targets and reasons for today,
  // the next session, week and month, from the new layers (edge-v1, daily-v1), each labelled with the bench's verdict.
  // A view on top of the existing engines: nothing they do changes. No order, no AI.
  const callcards = opts.callcardService || new CallCards({ docs: store.docs, market, history: () => robot.history, bench: () => {
    const v = bench.view();
    return v && v.available ? v : null;
  }, now: opts.now, log: opts.log || console });
  app.get("/api/admin/market/callcard/:symbol", requireAdmin, limiter(120, 60 * 1000), async (req, res) => {
    try {
      res.json({ card: await callcards.card(req.params.symbol), live: callcards.live() });
    } catch (err) {
      res.status(err.status || 502).json({ error: err.code || "callcard_failed", message: err.status ? err.message : "The call card could not be made just now." });
    }
  });

  /* ------------------------------------------------ TradeAI (server/ai/tradeai.js) */
  // the chat reads the account through these read-only functions (the AI folder cannot load the broker)
  ai.tradeai.account = {
    positions: async () => (await trading.positions()).net,
    funds: () => trading.funds(),
    // 8 Dec 2026: the day's charges & taxes and the net P&L (trading/daycharges.js, an estimate) — the live book's when it has
    // them (the same figures as the top bar), else from today's trades and positions read now
    charges: /** @type {NonNullable<typeof ai.tradeai.account>["charges"]} */ (/** @type {unknown} */ (async () => {
      const v = liveBook && typeof liveBook.view === "function" ? liveBook.view() : null;
      if (v && v.available && v.charges) return { day: v.day, ...v.charges };
      const [p, trades] = await Promise.all([trading.positions(), trading.trades()]);
      const net = (p && p.net) || [];
      const day = Math.round(net.reduce((/** @type {number} */ a, x) => a + (Number.isFinite(x.m2m) ? x.m2m : Number.isFinite(x.pnl) ? x.pnl : 0), 0) * 100) / 100;
      const c = dayCharges({ trades, positions: net, day });
      return c ? { day, ...c } : null;
    })),
    history: async () => {
      const days = analysis.list({}).slice(0, 31);
      const sum = (/** @type {(s: DaySum) => number | null | undefined} */ f) => days.reduce((s, /** @type {Saved} */ d) => s + (f(d.summary || {}) || 0), 0);
      let journal = null;
      try {
        const st = trading.journal.view({ from: (opts.now ? opts.now() : Date.now()) - 92 * 86400000 }).stats;
        journal = { trades: st.trades, winRate: st.winRate, net: st.net, profitFactor: st.profitFactor, expectancy: st.expectancy, maxDrawdown: st.maxDrawdown, byHour: (st.by.hour || []).slice(0, 8), mistakes: (st.by.mistake || []).slice(0, 6) };
      } catch (_) {
        journal = null;
      }
      return { last30: { days: days.length, net: sum((s) => s.net), profit: sum((s) => s.grossProfit), loss: sum((s) => s.grossLoss), charges: sum((s) => s.charges && s.charges.total), trades: sum((s) => s.trades) }, recentDays: days.slice(0, 7).map((/** @type {Saved} */ d) => ({ date: d.date, net: d.summary && d.summary.net, trades: d.summary && d.summary.trades, score: d.score })), journal3m: journal };
    },
    // the daily goal: today's P&L against the target and stop, and the giveback guard (read-only)
    goal: () => trading.disciplineStatus(),
    // for the suggested questions: orders still waiting, and today's closed round trips
    orders: async () => (await trading.orders()).filter((o) => /^(OPEN|TRIGGER PENDING|AMO REQ RECEIVED)$/.test(o.status)).map((o) => ({ symbol: o.symbol, side: o.side, quantity: o.quantity, price: o.price || o.trigger || 0, type: o.type })),
    today: async () => {
      const now = opts.now ? opts.now() : Date.now();
      const dayStart = Date.parse(`${new Date(now + 5.5 * 3600000).toISOString().slice(0, 10)}T00:00:00+05:30`);
      return trading.journal.trips({ from: dayStart }).filter((t) => !t.open).map((t) => ({ symbol: t.symbol, side: t.side, net: t.net, exitAt: t.exitAt }));
    },
  };
  // the agent's readers outside the AI folder: the exit coach's reading, the tape, the level map, the Lab, the learner
  ai.tradeai.desk = makeDeskReaders({ market, flight, analysis, learn, now: opts.now || (() => Date.now()) });
  // …and the index history: NIFTY 50 and SENSEX month by month, the projections and their record
  ai.tradeai.desk.scanner = () => scanner.brief();
  // every watchlist the trader keeps (the Watchlist page's tabs): TradeAI knows their stocks by name and scans them (6 Dec 2026)
  ai.tradeai.desk.watchlists = () => market.lists();
  // …and the engines the rest of DrishtiAI shows (5 Dec 2026), so TradeAI says what the Desk says: the call card (the prediction
  // layer, the measured level map, the range lines), the morning call with the opening forecast, the autopilot playbook, Stocks of
  // the Day and the calendar. All read Kite's prices with the desk's arithmetic; none asks a model or places an order.
  ai.tradeai.desk.callcard = async (/** @type {string} */ symbol) => ({ card: await callcards.card(symbol), live: callcards.live() });
  ai.tradeai.desk.morning = async (/** @type {string} */ symbol) => {
    const [m, o] = await Promise.all([morning.view(symbol).catch(() => null), openForecast.view(symbol).catch(() => null)]);
    // the opening forecast without its history, walk-forward test and learning tables (the page has those)
    const open = o ? { available: o.available, target: o.target, phase: o.phase, final: o.final, reason: o.reason, current: o.current, preopen: o.preopen, todayOpen: o.todayOpen, last: o.last, scored: o.learning ? o.learning.scored : 0 } : null;
    return { morning: m ? { available: m.available, stage: m.stage, reason: m.reason, call: m.call || null, record: m.record || null } : null, open };
  };
  ai.tradeai.desk.autopilot = async (/** @type {string} */ symbol) => {
    const p = await autopilot.playbook(symbol);
    if (!p || !p.available) return p;
    return { available: true, symbol: p.symbol, date: p.date, open: p.open, last: p.last, lean: p.lean, regime: p.regime, script: p.script, scenarios: (p.scenarios || []).slice(0, 8).map((s) => ({ id: s.id, label: s.label, kind: s.kind, side: s.side, plan: s.plan, status: s.status, learned: s.learned })), events: p.events };
  };
  ai.tradeai.desk.daypicks = () => daypicks.brief();
  // 1 Jan 2027 (the owner): everything else DrishtiAI holds, so one question is enough (trader-file.js; the readers' list is in ai/agent.js)
  const traderFile = makeTraderFile({ trading, analysis, feedback: realFeedback || null, now: opts.now || (() => Date.now()) });
  ai.tradeai.desk.trader = (/** @type {{ symbol: string }} */ { symbol }) => traderFile.trader(symbol || null);
  ai.tradeai.desk.trades = (/** @type {{ symbol: string, query: string }} */ x) => traderFile.trades(x);
  ai.tradeai.desk.guards = () => traderFile.guards();
  ai.tradeai.desk.holdings = () => traderFile.holdings();
  ai.tradeai.desk.trust = () => trustNow();
  ai.tradeai.desk.practice = () => {
    const a = autopilot.record();
    const p = paper.status();
    return { autopilot: { fired: a.fired, graded: a.graded, refusedFor: a.refusedFor, overall: a.overall, byScenario: a.byScenario, onPracticeMoney: a.practice }, paperRobot: { tested: p.tested, on: p.auto } };
  };
  ai.tradeai.desk.lists = async () => {
    const lists = market.lists().lists || [];
    const all = [...new Set(lists.flatMap((l) => l.symbols))].slice(0, 200);
    const q = all.length ? (await market.quotes(all)).quotes : {};
    return lists.map((l) => ({ name: l.name, stocks: l.symbols.slice(0, 60).map((s) => ({ symbol: s, last: q[s] ? q[s].last : null, changePct: q[s] ? q[s].changePct : null })) }));
  };
  ai.tradeai.desk.ahead = (/** @type {{ symbol: string }} */ { symbol }) => ahead.view(symbol);
  ai.tradeai.desk.history = async (/** @type {{ symbol: string }} */ { symbol }) => {
    const d = await market.daily(symbol);
    const s = require("./market/seasonality").seasonality(d.candles);
    return { lastDays: d.candles.slice(-40).map((c) => ({ date: String(c.t).slice(0, 10), open: c.o, high: c.h, low: c.l, close: c.c, volume: c.v })), byMonth: s.months, byWeekday: s.weekdays, since: s.from };
  };
  ai.tradeai.desk.events = async (/** @type {{ symbol: string }} */ { symbol }) => (await autopilot.events({ days: 30, symbols: symbol ? [symbol] : [] })).slice(0, 40);
  // 1 Jan 2027: what a question means is read by a model (ai/understand.js); a company it names is found by its name here
  ai.tradeai.reads = true;
  ai.tradeai.onReading = (how, ms) => {
    metrics.inc("tradeai.reading", 1, { what: how });
    metrics.inc("tradeai.reading_ms", Math.round(ms), { what: how });
  };
  ai.tradeai.desk.resolve = async (/** @type {string} */ name) => {
    const r = await chatTrade.master.resolve(name);
    if (r.entry) return r.entry.s;
    const [near] = (await chatTrade.master.search(name, { limit: 1 })).matches;
    return near && (near.how === "company name" || (near.how === "close spelling" && name.length >= 5)) ? near.symbol : "";
  };
  ai.tradeai.desk.session = () => nextSession({ now: opts.now ? opts.now() : exchangeClock.exchangeNow(), official: nseHolidays.snapshot(), upcomingCount: 4 });
  /* ---------------------------------------------------------------- Vinaypedia: Vinay's own learning (server/learning/service.js) */
  // the desk's knowledge base by area, official updates read from NSE/SEBI/Zerodha/RBI's own feeds every six hours (no AI), lessons the
  // AI writes on a click (or an "Allow once" popup when new circulars that matter arrive), and the admins' own learnings
  const learningFetch = opts.learningFetch !== undefined ? opts.learningFetch : process.env.NODE_TEST_CONTEXT ? null : globalThis.fetch;
  const learning = opts.learning || new LearningService({ docs: store.docs, fetchImpl: /** @type {Args<typeof LearningService>["fetchImpl"]} */ (/** @type {unknown} */ (learningFetch)), ai, now: opts.now, log: opts.log || console });
  if (opts.learningWatch !== false && opts.alertWatch !== false && learningFetch) learning.start();
  const lWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      const status = err.status || 500;
      if (status >= 500) console.error("[vinaypedia]", err && err.message ? err.message : err);
      res.status(status).json({ error: err.code || "learning_failed", message: err.status ? err.message : "Vinaypedia could not do that just now." });
    }
  };
  const noteId = (/** @type {Req} */ req) => String(req.params.id || "").replace(/[^a-f0-9]/gi, "").slice(0, 20);
  app.get("/api/admin/learning", requireAdmin, limiter(240, 60 * 1000), lWrap(async (req) => learning.view(/** @type {Parameters<typeof learning.view>[0]} */ (/** @type {unknown} */ (/** @type {Signed} */ (req).user)))));
  app.post("/api/admin/learning/notes", requireAdmin, limiter(120, 10 * 60 * 1000), lWrap(async (req) => ({ note: learning.addNote(req.body || {}, /** @type {Parameters<typeof learning.view>[0]} */ (/** @type {unknown} */ (/** @type {Signed} */ (req).user))) })));
  app.put("/api/admin/learning/notes/:id", requireAdmin, limiter(240, 10 * 60 * 1000), lWrap(async (req) => ({ note: learning.updateNote(noteId(req), req.body || {}, /** @type {Parameters<typeof learning.view>[0]} */ (/** @type {unknown} */ (/** @type {Signed} */ (req).user))) })));
  app.delete("/api/admin/learning/notes/:id", requireAdmin, limiter(240, 10 * 60 * 1000), lWrap(async (req) => ({ removed: learning.removeNote(noteId(req), /** @type {Parameters<typeof learning.view>[0]} */ (/** @type {unknown} */ (/** @type {Signed} */ (req).user))) })));
  app.post("/api/admin/learning/refresh", requireAdmin, limiter(6, 10 * 60 * 1000), lWrap(async () => learning.refresh()));
  app.post("/api/admin/learning/lessons", requireAdmin, limiter(20, 60 * 60 * 1000), lWrap(async (req) => ({ lesson: await learning.writeLesson(String(req.body?.area || "").slice(0, 80), { by: /** @type {Signed} */ (req).user.email }) })));
  app.post("/api/admin/learning/digest", requireAdmin, limiter(10, 60 * 60 * 1000), lWrap(async (req) => ({ digest: await learning.writeDigest({ by: /** @type {Signed} */ (req).user.email }) })));

  /* ---------------------------------------------------------------- Market Academy (server/academy/) */
  // the full stock-market course: written once into the database (free NVIDIA models by default, a paid company only on its own
  // confirmed button), then read with no AI at all, with each person's progress, tests and revision
  const academy = opts.academy || new AcademyService({ docs: store.docs, ai, now: opts.now, log: opts.log || console, gapMs: opts.academyGapMs, sleep: /** @type {Args<typeof AcademyService>["sleep"]} */ (/** @type {unknown} */ (opts.academySleep)) });
  mountAcademy(app, { academy, requireAdmin, requireSuper, limiter, log: opts.log || console });
  // a FREE writing job the server was stopped in carries on a minute after it starts again (never under the test runner)
  if (!process.env.NODE_TEST_CONTEXT && opts.academyResume !== false && opts.alertWatch !== false) {
    const t = setTimeout(() => academy.generator.resumeIfWanted(), 60000);
    if (t.unref) t.unref();
  }

  // TradeAI's "playbook" reader: the knowledge base searched for the question, the desk's essentials, and
  // what each set-up has measured on this desk
  ai.tradeai.desk.playbook = (/** @type {string} */ query) => ({ found: knowledge.searchText(String(query || ""), { limit: 5, maxChars: 5000 }), essentials: knowledge.relevant(/** @type {Parameters<typeof knowledge.relevant>[0]} */ (/** @type {unknown} */ ({ question: String(query || "") })), 1500), measuredSetups: setupLab.brief() });
  ai.tradeai.desk.picks = async () => ({ ...picks.brief(), rsiExtremes: await picks.rsiExtremes().then((r) => (r.available ? { rule: r.rule, oversold: /** @type {Movers} */ (r.oversold).slice(0, 10), overbought: /** @type {Movers} */ (r.overbought).slice(0, 10) } : { available: false, reason: r.reason })).catch(() => null) });
  ai.tradeai.desk.indices = (/** @type {string} */ name) => indices.brief(/SENSEX|BSE/i.test(String(name || "")) ? "SENSEX" : "NIFTY");
  const taWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      res.status(err.status || 400).json({ error: err.code || "tradeai_failed", message: err.message || "TradeAI failed." });
    }
  };
  const who = (/** @type {Req} */ req) => (/** @type {Signed} */ (req).user && /** @type {Signed} */ (req).user.email) || "";
  // Who is asking (6 Dec 2026): their first name, for the answer's words; and — for a person the owner has given their OWN Zerodha
  // account — that account, read-only (positions, funds, pending orders). A superadmin reads the site's account as before; anyone
  // else reads no account at all. The account comes from the session and from nothing else.
  const taPerson = (/** @type {Req} */ req) => {
    const name = String((/** @type {Signed} */ (req).user && /** @type {Signed} */ (req).user.name) || "").trim();
    const first = name.includes("@") ? "" : (name.split(/\s+/)[0] || "").replace(/[^\p{L}\p{M}'-]/gu, "").slice(0, 24);
    return { name: name.slice(0, 60), first };
  };
  const taAccount = (/** @type {Req} */ req) => {
    if (/** @type {Signed} */ (req).user.role === "superadmin") return { account: null, own: false };
    try {
      const email = /** @type {Signed} */ (req).user.email;
      if (!accounts.allowed(email) || !accounts.state(email).connected) return { account: null, own: false };
      const t = accounts.tradingFor(email);
      return {
        own: true,
        account: {
          positions: async () => (await t.positions()).net,
          funds: () => t.funds(),
          // 8 Dec 2026: their day's charges & taxes and net P&L, from their own account (accounts.js book)
          charges: async () => {
            const b = await accounts.book(email);
            return b && b.available && b.charges ? { day: b.day, ...b.charges } : null;
          },
          orders: async () => (await t.orders()).filter((o) => /^(OPEN|TRIGGER PENDING|AMO REQ RECEIVED)$/.test(o.status)).map((o) => ({ symbol: o.symbol, side: o.side, quantity: o.quantity, price: o.price || o.trigger || 0, type: o.type })),
        },
      };
    } catch (_) {
      return { account: null, own: false };
    }
  };
  const taScope = (/** @type {Req} */ req, /** @type {(acc: ReturnType<typeof taAccount>) => unknown} */ fn) => {
    const acc = taAccount(req);
    return ai.tradeai.as({ who: who(req), account: /** @type {NonNullable<Parameters<typeof ai.tradeai.as>[0]>["account"]} */ (/** @type {unknown} */ (acc.account)), person: taPerson(req) }, () => /** @type {Promise<unknown>} */ (/** @type {unknown} */ (fn(acc))));
  };
  /** 11 Dec 2026: is the order desk's half of this chat waiting for the owner (a question it asked, a card not yet pressed)? */
  const soonOr = /** @template T @param {Promise<T>} p @param {null} other @param {number} [ms] @returns {Promise<T | null>} */ async (p, other, ms = 1500) => {
    const r = await ai.tradeai._within(p, ms);
    return r && r.__timeout ? other : r;
  };
  const tradePending = async (/** @type {Req} */ req, /** @type {string} */ convId) => {
    try {
      if (!convId) return null;
      const side = await soonOr(ai.tradeai.tradeSide(convId, who(req)), null);
      if (!side || !side.chat) return null;
      const chat = /** @type {NonNullable<ReturnType<typeof chatTrade.chat>>} */ (chatTrade.chat(side.chat, /** @type {Signed} */ (req).user.email));
      const last = chat.messages[chat.messages.length - 1];
      if (!last || last.role === "owner" || String(last.at) < String(side.lastAt)) return null; // the analyst spoke since
      const nowMs = opts.now ? opts.now() : Date.now();
      return { question: Boolean(last.question), card: (last.cards || []).some((c) => c && c.status === "waiting" && Date.parse(c.expiresAt) > nowMs) };
    } catch (_) {
      return null;
    }
  };
  // 1 Jan 2027: an order typed here is not counted with the questions. The 31st message of ten busy minutes was refused ("Too many
  // attempts"), and it could be "exit now". The words go on to the order desk's own door; only what the analyst answers is counted below.
  const askLimit = limiter(60, 10 * 60 * 1000);
  const toDesk = async (/** @type {Req} */ req, /** @type {Response2} */ res, /** @type {Function} */ next) => {
    try {
      const to = await deskFirst(req);
      if (to) res.json(to);
      else next();
    } catch (_) {
      next(); // the analyst's own path answers, as for any question
    }
  };
  /** @returns {Promise<{ handoff: string, kind: string, why: string } | null>} */
  const deskFirst = async (/** @type {Req} */ req) => {
    /** @type {Partial<NonNullable<typeof req.body>>} */ const b = req.body || {};
    const text = String(b.text || "").trim();
    // 11 Dec 2026: one chat for everything. A COMMAND typed here (an order, a stop, the Trading switch, an alert…) is not
    // answered by the analyst: the page is told to take the same words to the order desk's own door (POST …/chattrade/message,
    // still the only place a turn of it starts), whose card appears in this thread. Only the signed-in superadmin's own typed
    // words get there; `as: "ask"` keeps a message with the analyst (the order desk handing a question back, or the owner's choice).
    if (/** @type {Signed} */ (req).user.role !== "superadmin" || b.as === "ask" || !text || (Array.isArray(b.attachments) && b.attachments.length) || Number.isInteger(b.from)) return null;
    const d = b.as === "trade" ? { to: "trade", kind: "order", why: "You asked for it as an order." } : lingo.desk(text, { pending: await tradePending(req, b.conv ? String(b.conv) : "") });
    return d.to === "trade" ? { handoff: "trade", kind: d.kind, why: d.why } : null;
  };
  /**
   * 1 Jan 2027: an instruction said in words the list above does not know ("get me out of half the bank position"). What the message
   * means is read first (ai/understand.js); an order, a control or a screen goes to the order desk in the trader's OWN words, which
   * reads them itself and asks for the confirmation. Nothing is prepared or sent here. Undefined: nobody has read it yet.
   */
  const readFirst = async (/** @type {Req} */ req, /** @type {ReturnType<typeof taAccount>} */ acc) => {
    /** @type {Partial<NonNullable<typeof req.body>>} */ const b = req.body || {};
    const text = String(b.text || "").trim();
    if (/** @type {Signed} */ (req).user.role !== "superadmin" || b.as === "ask" || !text || (Array.isArray(b.attachments) && b.attachments.length) || Number.isInteger(b.from)) return undefined;
    const conv = b.conv ? await soonOr(ai.tradeai.get(String(b.conv), who(req)).catch(() => null), null) : null;
    const wait = b.conv ? await tradePending(req, String(b.conv)) : null;
    const model = b.model && typeof b.model === "object" ? { provider: String(b.model.provider || "").slice(0, 40), model: String(b.model.model || "").slice(0, 80) } : null;
    return ai.tradeai.as({ who: who(req), account: null, person: taPerson(req) }, () => ai.tradeai.understand(text, { owner: true, own: acc.own, history: (conv && conv.messages) || [], mode: ["auto", "fast", "deep"].includes(b.mode) ? b.mode : null, model: /** @type {any} */ (model), waiting: Boolean(wait && wait.card) }));
  };
  /* ---- 2 Jan 2027: the rules and DrishtiAI's own data first (brain/service.js); works with the AI off. The page says v: 2 when it can show it. */
  const brain = new Brain({
    docs: store.docs,
    now: opts.now,
    log: opts.log || console,
    listed: () => (market._instruments && market._instruments.list) || [],
    prefs: (email) => prefs.get(email),
    mode: () => chatTrade.mode(),
  });
  const brainWho = (/** @type {Req} */ req) => ({ email: /** @type {Signed} */ (req).user.email, role: String(/** @type {Signed} */ (req).user.role), port: Number(req.socket.localPort), cookie: `${SESSION_COOKIE}=${parseCookies(req.headers.cookie)[SESSION_COOKIE] || ""}`, forwarded: String(req.ip || "") });
  /** An answer of the brain, kept in the chat and given back as any other. */
  const brainKeep = async (/** @type {Req} */ req, /** @type {any} */ out, /** @type {string} */ text) => {
    /** @type {Partial<NonNullable<typeof req.body>>} */ const b = req.body || {};
    const kept = await ai.tradeai.start(/** @type {Parameters<typeof ai.tradeai.start>[0]} */ (/** @type {unknown} */ ({ conv: b.conv ? String(b.conv) : null, text, owner: who(req), isOwner: /** @type {Signed} */ (req).user.role === "superadmin", from: Number.isInteger(b.from) ? b.from : null, temp: b.temp === true, waitMs: 3000, ready: asReply(out.reply, out.mem.lang) })));
    brain.settle(out, kept.conv);
    return kept;
  };
  const brainFirst = async (/** @type {Req} */ req, /** @type {Response2} */ res, /** @type {Function} */ next) => {
    /** @type {Partial<NonNullable<typeof req.body>>} */ const b = req.body || {};
    const text = String(b.text || "").trim();
    if (b.v !== 2 || b.as || !text || text.length > 600 || (Array.isArray(b.attachments) && b.attachments.length)) return next();
    try {
      const conv = b.conv ? await soonOr(ai.tradeai.get(String(b.conv), who(req)).catch(() => null), null) : null;
      const history = ((conv && conv.messages) || []).slice(0, Number.isInteger(b.from) ? b.from : undefined);
      let out = await brain.turn(brainWho(req), { conv: b.conv ? String(b.conv) : null, text, history });
      // the AI, when its switch is on, only reads what the rules could not; what it read takes the same path
      if (!out && ai.master && ai.master.on()) {
        const acc = taAccount(req);
        const reading = await readFirst(req, acc).catch(() => undefined);
        /** @type {any} */ (req).brainReading = reading || null;
        if (reading && ["order", "control", "screen"].includes(reading.kind)) out = await brain.interpret(brainWho(req), { conv: b.conv ? String(b.conv) : null, text, history }, (system, user, schema) => ai.tradeai.readForm(system, user, schema));
      }
      if (!out && !(ai.master && ai.master.on()) && !ai.tradeai.atOnce(text)) out = brain.unsure(brainWho(req), { conv: b.conv ? String(b.conv) : null, text, history });
      if (!out) return next();
      res.json(out.handoff || (await brainKeep(req, out, text)));
    } catch (err) {
      (opts.log || console).error(`[brain] ${err && err.message}`);
      next(); // the next reader answers, as it did before
    }
  };
  app.post("/api/admin/tradeai/confirm/:id", requireAdmin, limiter(60, 60 * 1000), taWrap(async (req) => {
    const r = await brain.confirm(brainWho(req), String(req.params.id || "").slice(0, 40), { go: req.body?.go === true, word: String(req.body?.word || "").slice(0, 40) });
    if (r.conv) await soonOr(ai.tradeai.cardSettled(r.conv, who(req), String(req.params.id), r.confirm || { status: r.status, result: r.say }).catch(() => null), null);
    return r;
  }));
  // what a person keeps here: saved questions, questions asked by themselves, and the list of everything TradeAI can do
  const brainMine = (/** @type {Req} */ req) => ({ ...brain.mine(/** @type {Signed} */ (req).user.email), actions: Object.values(REGISTRY).map(({ id, title, group, kind, say }) => ({ id, title, group: groupName(group, "en"), kind, say })) });
  app.get("/api/admin/tradeai/mine", requireAdmin, limiter(120, 60 * 1000), taWrap(async (req) => brainMine(req)));
  app.put("/api/admin/tradeai/mine", requireAdmin, limiter(60, 60 * 1000), taWrap(async (req) => {
    brain.change(/** @type {Signed} */ (req).user.email, req.body);
    return brainMine(req);
  }));
  app.post("/api/admin/tradeai/ask", requireAdmin, limiter(600, 10 * 60 * 1000), brainFirst, toDesk, askLimit, taWrap(async (req) => {
    /** @type {Partial<NonNullable<typeof req.body>>} */ const b = req.body || {};
    const text = String(b.text || "").trim();
    const attachments = Array.isArray(b.attachments) ? b.attachments.map((x) => String(x).slice(0, 40)).slice(0, 8) : []; // files read by /tradeai/attach
    if (!text && !attachments.length) throw Object.assign(new Error("Ask a question."), { status: 400 });
    const from = Number.isInteger(b.from) ? b.from : null; // edit / retry: go back to this question first
    const acc = taAccount(req);
    const read = /** @type {any} */ (req).brainReading;
    const reading = read !== undefined ? read : await readFirst(req, acc).catch(() => undefined); // read once (brainFirst)
    if (reading && ["order", "control", "screen"].includes(reading.kind)) return { handoff: "trade", kind: reading.kind, why: "Read as an instruction to the desk: the order desk prepares it for your confirmation." };
    // waitMs: an answer from the desk's own data is ready in well under a second, so it comes back in this same response
    return ai.tradeai.start(/** @type {Parameters<typeof ai.tradeai.start>[0]} */ (/** @type {unknown} */ ({ conv: b.conv ? String(b.conv) : null, text, attachments, owner: who(req), isOwner: /** @type {Signed} */ (req).user.role === "superadmin", person: taPerson(req), account: /** @type {Parameters<typeof ai.tradeai.start>[0]["account"]} */ (/** @type {unknown} */ (acc.account)), own: acc.own, waitMs: 1500, ...(reading !== undefined ? { reading } : {}), from, temp: b.temp === true, mode: ["auto", "fast", "deep"].includes(b.mode) ? b.mode : null, ...(/** @type {Signed} */ (req).user.role === "superadmin" ? { model: b.model && typeof b.model === "object" ? { provider: String(b.model.provider || "").slice(0, 40), model: String(b.model.model || "").slice(0, 80) } : null, effort: ["auto", "low", "medium", "high"].includes(b.effort) ? b.effort : null } : {}) }))); // the model and the thinking level are the owner's to choose: their key, their tokens
  }));
  // a file attached to a question (an image, Word, Excel, PowerPoint, CSV or text): its bytes in, its description out; the file is read
  // on the server (ai/attach.js), kept for a few hours for the owner's questions, and never run or opened
  app.post("/api/admin/tradeai/attach", requireAdmin, limiter(60, 10 * 60 * 1000), express.raw({ type: () => true, limit: "8mb" }), taWrap(async (req) => {
    const name = String(req.query.name || "file").slice(0, 120);
    return { file: ai.tradeai.attach.put(who(req), name, Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)) };
  }));
  app.delete("/api/admin/tradeai/attach/:id", requireAdmin, limiter(120, 10 * 60 * 1000), taWrap(async (req) => {
    ai.tradeai.attach.forget(who(req), String(req.params.id || "").slice(0, 40));
    return { ok: true };
  }));
  // how TradeAI answers: the default mode, and whether (and how often a day) the paid model may be used
  app.get("/api/admin/tradeai/settings", requireAdmin, limiter(120, 60 * 1000), taWrap(async () => ai.tradeai.status()));
  app.put("/api/admin/tradeai/settings", requireSuper, limiter(30, 10 * 60 * 1000), taWrap(async (req) => ai.tradeai.setSettings(req.body || {})));
  // ?wait=1&seen=N: the reply waits (8 s at most) for a step beyond the N the page has, or for the end — one request instead of many
  app.get("/api/admin/tradeai/job/:id", requireAdmin, limiter(600, 60 * 1000), taWrap(async (req) => (req.query.wait ? ai.tradeai.jobWait(String(req.params.id), who(req), { seen: Math.max(0, Number(req.query.seen) || 0), ms: 8000 }) : ai.tradeai.job(String(req.params.id), who(req)))));
  app.post("/api/admin/tradeai/job/:id/stop", requireAdmin, limiter(60, 60 * 1000), taWrap(async (req) => ai.tradeai.cancel(String(req.params.id), who(req))));
  // the questions you are most likely to ask now (positions, orders, today's trades, movers, alerts)
  app.get("/api/admin/tradeai/suggest", requireAdmin, limiter(60, 60 * 1000), taWrap(async (req) => taScope(req, (acc) => ai.tradeai.suggest({ isOwner: /** @type {Signed} */ (req).user.role === "superadmin", own: acc.own }))));
  // the ready-made prompts of the person signed in: the questions THEY ask most, their last ones, and prompts written from their
  // open positions and the stocks of their watchlists (no AI is asked)
  app.get("/api/admin/tradeai/prompts", requireAdmin, limiter(60, 60 * 1000), taWrap(async (req) => taScope(req, async (acc) => ({ ...(await ai.tradeai.prompts(who(req), { isOwner: /** @type {Signed} */ (req).user.role === "superadmin", own: acc.own })), person: { first: taPerson(req).first } }))));
  // every chat is its own record in the database; deleting one deletes it there
  app.get("/api/admin/tradeai/convs", requireAdmin, limiter(240, 60 * 1000), taWrap(async (req) => ai.tradeai.list(who(req), { q: String(req.query.q || "") })));
  // the sidebar's Desk cards: the latest card of each stock across your chats
  app.get("/api/admin/tradeai/cards", requireAdmin, limiter(60, 60 * 1000), taWrap(async (req) => ai.tradeai.cards(who(req))));
  app.get("/api/admin/tradeai/convs/:id", requireAdmin, limiter(240, 60 * 1000), taWrap(async (req) => ai.tradeai.get(String(req.params.id), who(req))));
  app.put("/api/admin/tradeai/convs/:id", requireAdmin, limiter(60, 60 * 1000), taWrap(async (req) => ai.tradeai.rename(String(req.params.id), who(req), req.body?.title)));
  app.put("/api/admin/tradeai/convs/:id/pin", requireAdmin, limiter(60, 60 * 1000), taWrap(async (req) => (req.body?.archived !== undefined ? ai.tradeai.archive(String(req.params.id), who(req), req.body.archived) : ai.tradeai.pin(String(req.params.id), who(req), req.body?.pinned))));
  app.delete("/api/admin/tradeai/convs/:id", requireAdmin, limiter(60, 60 * 1000), taWrap(async (req) => ai.tradeai.remove(String(req.params.id), who(req))));

  /* ------------------------------------------------ liveness (deploy/watchdog.sh) */
  // Is the process alive and answering? No sign-in, no database, nothing private: the watchdog asks
  // it every minute and restarts the app when it stops answering (a hang pm2 cannot see).
  app.get("/api/live", (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({ ok: true, up: Math.round(process.uptime()), at: new Date().toISOString() });
  });

  /* ------------------------------------------------ site health (server/health.js) */
  // The automation supervisor (server/supervisor.js): every minute it asks each duty whether it is behind and runs the first that is —
  // so an evening's learning missed because the server or Zerodha was down is caught up by itself, and the one download that used to
  // wait for a page to be opened starts on its own. It calls the services' own methods only: no order, no AI model.
  // 8 Dec 2026: `assumeKite` is set only for one synchronous look (kiteBlocked below): "what would be due if Zerodha were connected?"
  let assumeKite = false;
  const kiteOn = () => {
    if (assumeKite) return true;
    try {
      return market.mode() === "kite" && (typeof market.kiteState !== "function" || Boolean(market.kiteState().connected));
    } catch (_) {
      return false;
    }
  };
  if (ai.master) ai.master.zerodha = kiteOn;
  // The NIFTY 500 history and the ten at 8 AM (4 Dec 2026). server/widehistory.js keeps the 5-minute bars of the NIFTY 500 stocks
  // the NIFTY 100 store does not have, in the database, read one stock at a time; a second LongHistory keeps their daily bars;
  // server/morningten.js scores, learns and prepares every evening and publishes ten stocks at 8:00 AM on a trading day.
  // All three read the market only: no order, no AI.
  const nifty500 = () => {
    try {
      const l = market.indexList ? market.indexList.list("nifty500") : null;
      if (l && l.length) return l;
    } catch (_) {
      /* the copy taken on 14 Nov 2026 below */
    }
    return (INDEX_SNAP.indices && INDEX_SNAP.indices.nifty500) || [];
  };
  const wideHistory = opts.wideHistoryService || new WideHistory({ docs: store.docs, market, universe: nifty500, base: () => robot.history, baseSymbols: () => robot.universe(), now: opts.now, log: opts.log || console });
  const daily500 = opts.daily500Service || new LongHistory({ market, universe: nifty500, max: 600, docs: store.docs, index: "market/daily-500.json", name: "daily-500", now: opts.now, log: opts.log || console });
  const morningTen =
    opts.morningTenService ||
    new MorningTen({
      docs: store.docs,
      market,
      daily: daily500,
      wide: wideHistory,
      universe: nifty500,
      // the ten come from the NIFTY 100 only (5 Dec 2026, the owner); NSE's own list, else the copy kept in the repo
      pickFrom: () => {
        try {
          const l = market.indexList ? market.indexList.list("nifty100") : null;
          if (l && l.length) return l;
        } catch (_) {
          /* the stored copy below */
        }
        return (INDEX_SNAP.indices && INDEX_SNAP.indices.nifty100) || [];
      },
      pickName: "NIFTY 100",
      groups: () => groupsOf(/** @type {Parameters<typeof groupsOf>[0]} */ (/** @type {unknown} */ (market.indexList))), // 8 Dec 2026: a ten for each stock group too (the dropdown)
      bench: () => {
        const v = bench.view();
        return v && v.available ? v : null;
      },
      delivery,
      events: () => autopilot.events({ days: 7 }),
      isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d),
      kiteOn,
      now: opts.now,
      log: opts.log || console,
    });
  // which stocks a study may look at on which day (server/members.js, 30 Dec 2026): the dated index lists, and for the months before
  // them the most traded stocks of that month, ranked on the daily bars above
  const members = opts.membersService || new Members({ docs: store.docs, indexList: () => market.indexList, daily: (/** @type {string} */ symbol) => daily500.days(symbol), universe: nifty500, now: opts.now, log: opts.log || console });
  Object.assign(setupLab, { members, stored: (/** @type {string} */ symbol) => wideHistory.bars(symbol) });
  bench.members = members;
  daypicks.members = members;
  morningTen.members = members;
  // what "long build-up" and its three siblings have been worth, measured on every stock future's own history (28 Dec 2026)
  const oiStudy = opts.oiStudy || new OiStudy({ market, docs: store.docs, now: opts.now, log: opts.log || console });
  daypicks.oiWorth = (/** @type {string} */ kind) => oiStudy.worth(kind, "today");
  // 1 Jan 2027: nor a stock whose price scale changes that morning (a split, a bonus): its close, levels and expected open were the old ones
  morningTen.flagOf = (/** @type {string} */ symbol) => barOf(symbol) || (filings && filings.rescaledOn && filings.rescaledOn(symbol, morningTen.target()) ? { text: "A split, bonus or rights issue takes effect that morning." } : null);
  // the evening's stored bars, so that the list stands before the morning's login; not on a stock's ex-date, whose older prices Zerodha restates
  daypicks.storedDaily = (/** @type {string} */ symbol) => (filings && filings.exDay && filings.exDay(symbol, morningTen.target()) ? null : daily500.days(symbol));
  morningTen.oiWorth = (/** @type {string} */ kind) => oiStudy.worth(kind, "next");
  // the three lists that pick stocks for a day, read as one: a stock has one status on every page, and where they disagree it has no rank
  const oneList = new OneList({ sources: /** @type {Args<typeof OneList>["sources"]} */ (/** @type {unknown} */ ([daypicks, morningTen, picks])), session: () => morningTen.target(), now: opts.now, log: opts.log || console });
  for (const s of [daypicks, morningTen, picks]) s.oneList = oneList;
  // its own clock publishes at 8:00 AM whatever the supervisor is busy with; the supervisor's duty below is the catch-up
  if (opts.tenWatch !== false && opts.alertWatch !== false && !underTest) morningTen.start();
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("ten", () => morningTen.fingerprint());
  ai.tradeai.desk.ten = () => morningTen.brief(); // TradeAI reads the Ten at 8 AM as the Research tab shows it
  const tenWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      res.status(err.status || 502).json({ error: err.code || "ten_failed", message: err.message || "The list could not be made just now." });
    }
  };
  app.get("/api/admin/ten", requireAdmin, limiter(240, 60 * 1000), tenWrap(async (req) => morningTen.view({ group: /** @type {string | undefined} */ (req.query.group) })));
  // the ten in brief, for the home page
  app.get("/api/admin/ten/brief", requireAdmin, limiter(240, 60 * 1000), tenWrap(async (req) => morningTen.brief({ group: /** @type {string | undefined} */ (req.query.group) })));
  // a superadmin may run the evening job now, or have the morning's cues read again; the job runs in the background
  app.post(
    "/api/admin/ten/run",
    requireSuper,
    limiter(6, 60 * 60 * 1000),
    tenWrap(async () => {
      if (!morningTen.running()) morningTen.night({ trigger: "you asked" }).catch(() => {});
      return morningTen.view();
    })
  );
  app.post(
    "/api/admin/ten/cues",
    requireSuper,
    limiter(12, 10 * 60 * 1000),
    tenWrap(async () => {
      await morningTen.refreshCues({ force: true });
      return morningTen.view();
    })
  );

  /* ------------------------------------------- the Risk Guardian (server/riskguardian/, 5 Dec 2026) */
  // An adaptive trailing stop for every open position, the day's profit floor, the loss limits and a kill switch
  // (docs/architecture/26-risk-guardian.md). It ships in PAPER: everything is worked out and recorded, and nothing is sent.
  // Live is the owner's own switch with a typed confirmation; every order it then sends goes through the trading service
  // (the switch must be ON), and can only protect, tighten, cancel or close. It reads prices and stored bars; it asks no AI.
  const rgHistory = async (/** @type {string} */ symbol) => {
    const own = robot.history && typeof robot.history.bars === "function" ? robot.history.bars(symbol) : [];
    return own && own.length ? own : wideHistory.bars(symbol);
  };
  const rgCalibrator =
    opts.rgCalibrator ||
    new GuardianCalibrator({
      docs: store.docs,
      history: rgHistory,
      // the watchlist, and whatever NSE stock is held right now
      symbols: () => (market.mode() === "kite" ? [...new Set([...market.watchlist(), ...[...riskGuardian.trackers.values()].filter((t) => t.exchange === "NSE").map((t) => t.symbol)])] : []),
      now: opts.now,
      log: opts.log || console,
    });
  const rgFeeds = new GuardianFeeds({
    market,
    history: rgHistory,
    optionIv: (/** @type {string} */ symbol) => {
      try {
        return optionRecorder.history(symbol).atmIv;
      } catch (_) {
        return null;
      }
    },
    calibration: (/** @type {string} */ symbol) => riskGuardian.calibrationOf(symbol),
    marketProfile: () => rgCalibrator.marketProfile(),
    docs: store.docs,
    now: opts.now,
    log: opts.log || console,
  });
  const riskGuardian =
    opts.riskGuardian ||
    new RiskGuardian({
      trading,
      feeds: rgFeeds,
      docs: store.docs,
      publish: () => live.publish("riskguardian", "guardian"),
      notify: (/** @type {string} */ text, /** @type {Told2 | undefined} */ a) => notifier.send(a ? voice.note({ level: a.level, title: `${a.paper ? "Paper: " : ""}${a.title}`, text: a.text }) : text, "risk"),
      mail: /** @type {(o: unknown) => unknown} */ (/** @type {unknown} */ ((/** @type {{ subject: unknown, text: string }} */ { subject, text }) => (mailDigest.on() ? mailDigest.note(voice.note({ level: "danger", title: String(subject).replace(/^Risk Guardian: /, ""), text }), "risk") : mailer.configured() && !standby.on() ? mailer.send(/** @type {Parameters<typeof mailer.send>[0]} */ ({ to: SUPERADMIN_EMAIL, subject, text })) : null))),
      isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d),
      // the week's and the month's limits are the day trader's: a holding of months sold in between is neither their loss nor their gain
      journalDays: (/** @type {{ fromDay: string, toDay: string }} */ { fromDay, toDay }) =>
        trading.journal.days({ fromDay, toDay }).days.map((/** @type {Booked} */ d) => {
          const held = (d.trips || []).filter((/** @type {NonNullable<Booked["trips"]>[number]} */ t) => !t.intraday && (t.exchange === "NSE" || t.exchange === "BSE"));
          return { day: d.date, net: held.length ? Math.round((d.net - held.reduce((/** @type {number} */ a, /** @type {NonNullable<Booked["trips"]>[number]} */ t) => a + t.net, 0)) * 100) / 100 : d.net };
        }),
      lease: tradingLease,
      now: opts.now,
      log: opts.log || console,
    });
  // every order placed through the desk passes the engine's pre-trade limits (it refuses only in Live; in Paper it warns)
  /** @type {{ preTrade?: Function }} */ (trading).preTrade = (/** @type {Order} */ order, /** @type {string} */ by) => riskGuardian.preTrade(/** @type {Parameters<typeof riskGuardian.preTrade>[0]} */ (/** @type {unknown} */ (order)), by);
  // an entry's own stop is left to the Guardian while it is Live: it places its own, and two could both fire (trading/service.js _autoStop)
  /** @type {{ guardianLive?: Function }} */ (trading).guardianLive = () => riskGuardian.settings().mode === "live";
  /** @type {{ guardianTrails?: Function }} */ (trading).guardianTrails = () => ["trail", "live"].includes(riskGuardian.settings().mode);
  trading.stopWaived = (key, side) => riskGuardian.waived(key, side);
  riskGuardian.onAct = (what, code) => metrics.inc("guardian.act", 1, { what, ...(code ? { code } : {}) }); // counts only, for the live report
  if (trading.closedTrade) trading.closedTrade.onAct = (/** @type {string} */ what, /** @type {number} */ n) => metrics.inc("trading.closed_trade", n, { what }); // counts only, for the live report
  if (!underTest && typeof riskGuardian.trailAsAsked === "function") riskGuardian.trailAsAsked(); // once: see there
  // the Exit Guard tells the Risk Guardian when it turns a resting stop into a closing order (and reads which stops are its)
  if (exitGuard && !exitGuard.riskGuardian) exitGuard.riskGuardian = riskGuardian;
  if (opts.riskGuardianWatch !== false && opts.alertWatch !== false && !underTest) riskGuardian.start();

  // The trading core (server/tradecore.js, 27 Dec 2026): ONE path from a stock to an order ticket — the live call as the
  // confirmation, at most six named set-ups chosen by evidence, one grade (A, B, C or no trade), a plan sized by the risk gate
  // with the settings that already exist, and a record of every graded call followed to its stop, target or square-off in R
  // after costs. It reads; the card's button only opens the order ticket. It cannot place, change or cancel an order.
  const tradeCore =
    opts.tradeCore ||
    new TradeCore({
      market,
      scanner,
      bench,
      bestcast,
      setup,
      settings: () => autopilot.settings(),
      events: async (/** @type {string} */ symbol) => {
        const today = new Date((opts.now ? opts.now() : Date.now()) + 5.5 * 3600000).toISOString().slice(0, 10);
        const ev = coreEventsOn(await autopilot.events({ days: 2, symbols: [symbol] }), today, symbol);
        if (ev.avoidNew) return { avoidNew: true, text: `${ev.top || "An announcement"} today: no new trade around it.` };
        return ev.sizeFactor < 1 && ev.top ? { text: `${ev.top} today: smaller size, or stand aside.` } : null;
      },
      guardian: riskGuardian,
      exitGuard,
      docs: store.docs,
      now: opts.now,
      log: opts.log || console,
      isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d),
    });
  tradeCore.own = realFeedback; // the owner's own trades, in a line of their own beside the desk's record
  if (market.ticker && opts.tradeCoreWatch !== false && opts.alertWatch !== false && !underTest) tradeCore.start();
  const coreWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      if (!err.status) console.error("[tradecore]", err && err.message ? err.message : err);
      res.status(err.status || 500).json({ error: err.code || "tradecore_failed", message: err.message || "The trade plan could not be made." });
    }
  };
  // whose account sizes the card: the owner's is the site's; a person with their own Zerodha account here gets theirs; anyone
  // else gets the card without a size (the account comes from the session and from nothing else)
  const tradingOf = (/** @type {Req} */ req) => {
    if (/** @type {Signed} */ (req).user.role === "superadmin") return trading;
    try {
      return accounts.tradingFor(/** @type {Signed} */ (req).user.email);
    } catch (_) {
      return null;
    }
  };
  // Paid AI on a need basis (server/ai/need.js, 27 Dec 2026): the gate (one off switch, a cool-down per stock, never twice for
  // the same facts, a breaker, the owner's optional limit, a pause when the AI has not helped) and the meter of every request.
  // The spend guard lets an automatic request through only inside the "need" context AND while this gate holds one open.
  const needGate =
    opts.needGate ||
    new NeedGate({
      docs: store.docs,
      modelOk: () => ai.modelChain().length > 0,
      // has the AI helped? Its "take" calls against its "wait" and "avoid" calls, from the day the owner last pressed Resume
      verdict: () => {
        const from = store.docs.read("ai/need.json", null)?.judgedFrom || "";
        const calls = tradeCore.calls({ days: 200 }).filter((c) => c.ai && c.date >= from);
        return aiVerdict(tradeCoreMath.review(calls).byAi);
      },
      // every paid request for trading counts, a press too (server/ai/engine.js)
      spent: ai.engine && typeof ai.engine.paidToday === "function" ? () => ai.engine.paidToday() : null,
      onTrip: (/** @type {string} */ why) => critical.add({ id: `ai-breaker:${Date.now()}`, kind: "notice", level: "warn", title: "Need-based AI stopped itself", body: `${why} Nothing automatic will be asked until you press Resume on the AI page.` }),
      now: opts.now,
      log: opts.log || console,
    });
  ai.guard.needAllowed = () => needGate.open();
  /** @type {{ off?: () => boolean }} */ (needGate).off = () => Boolean(ai.master && !ai.master.allows()); // the owner's AI switch (ai/master.js)
  /** @type {{ paidLimit?: Function }} */ (ai).paidLimit = () => needGate.settings().limitUsd; // the day's money limit, held by the engine for every paid trading request (30 Dec 2026)
  app.locals.needCovers = () => needGate.settings().on && tradeDecider.ready();
  // The trade decision (server/ai/tradedecision.js): take, wait or avoid for the trading core's plan, asked by itself only for
  // a stock a superadmin has open (or holds) when the need test says so, or on anyone's press. It can only lower a grade.
  const tradeDecider =
    opts.tradeDecider ||
    new TradeDecider({
      ai,
      gate: needGate,
      attach: (/** @type {string} */ id, /** @type {Parameters<typeof tradeCore.attachAi>[1]} */ d) => tradeCore.attachAi(id, d),
      news: (/** @type {string} */ symbol) => deskNews.briefFor(symbol),
      nameOf: (/** @type {string} */ symbol) => market.nameOf(symbol),
      now: opts.now,
      log: opts.log || console,
    });
  // News & events for the stock open on the Desk (server/desknews.js): the exchange's own filings and today's headlines at
  // once and free (server/filings.js reads NSE's public feeds), the paid AI web search on need or on a press. Its event-risk
  // flag feeds the trade plan's grade; its lean is checked against the price 30 minutes later.
  const outsideFetch = /** @param {unknown} [given] */ (given) => (given !== undefined ? given : underTest || opts.marketFetch ? null : globalThis.fetch);
  filings = opts.filings || new Filings({ docs: store.docs, fetchImpl: /** @type {Args<typeof Filings>["fetchImpl"]} */ (/** @type {unknown} */ (outsideFetch(opts.filingsFetch))), hold: downloadHold, now: opts.now, log: opts.log || console });
  autopilot.filed = () => filings.meetings(); // 30 Dec 2026: a stock's results day is known without typing it (market/events.js)
  // 31 Dec 2026: every results day seen is kept, and each evening the session that traded on it is set against the stock's usual day
  filings.daysOf = /** @type {typeof filings.daysOf} */ (/** @type {unknown} */ ((/** @type {string} */ symbol) => (robot.universe().includes(symbol) ? longHistory.days(symbol) : null)));
  /** @type {{ resultsSaid?: Function }} */ (autopilot).resultsSaid = () => filings.resultsRecord();
  // 31 Dec 2026: the order ticket itself says what makes today different for the stock (trading/service.js _nudges)
  /** @type {{ dayFlags?: Function }} */ (trading).dayFlags = (/** @type {string} */ symbol) => {
    const sv = barOf(symbol);
    const fl = filings.forSymbol(symbol).flag;
    return [sv ? { level: "warn", text: /** @type {Warned} */ (sv).text } : null, fl && /** @type {Warned} */ (fl).level === "caution" ? { level: "warn", text: /** @type {Warned} */ (fl).text } : null].filter(Boolean);
  };
  openForecast.dividendOn = (/** @type {string} */ symbol, /** @type {string} */ date) => filings.dividendOn(symbol, date); // 28 Dec 2026: the opening forecast takes an ex-dividend drop off
  if (filings.fetch && opts.filingsWatch !== false && opts.alertWatch !== false && !underTest) filings.start();
  const deskNews =
    opts.deskNews ||
    new DeskNews({
      ai,
      gate: needGate,
      filings,
      social,
      market,
      // what the news need test reads: the trading core's newest card for the stock (two minutes old at most)
      factsOf: (/** @type {string} */ symbol) => {
        const card = tradeCore.lastCard(symbol);
        if (!card || !card.available) return null;
        /** @type {Partial<NonNullable<typeof card.facts>>} */ const f = card.facts || {};
        return { decisionNeeded: tradeNeed(/** @type {Parameters<typeof tradeNeed>[0]} */ (card)).need, changePct: f.changePct, usualPct: f.usualPct, volumePace: f.volumePace, event: card.event };
      },
      marketOpen: () => Boolean(market.status().marketHours),
      onRead: (/** @type {unknown} */ legacy) => ai.adoptNews(legacy),
      background: /** @type {<T>(fn: () => Promise<T>) => Promise<T>} */ (/** @type {unknown} */ ((/** @type {() => Promise<unknown>} */ fn) => withPriority("background", fn))),
      fetchImpl: /** @type {Args<typeof DeskNews>["fetchImpl"]} */ (/** @type {unknown} */ (outsideFetch(opts.newsFetch))),
      docs: store.docs,
      now: opts.now,
      log: opts.log || console,
    });
  // 29 Dec 2026: every night the bench's replayed trades teach the grade: the odds of target against stop, what each check is worth, and
  // ideas judged only on later sessions. The paid AI proposes some, on need, through the same gate
  const gradeLab = opts.gradeLab || new GradeLab({ docs: store.docs, ai, gate: needGate, now: opts.now, log: opts.log || console });
  bench.lab = gradeLab;
  // the nightly measuring and three evening learners run beside the server, not in it (30 Dec 2026); under the test runner only
  // when a test asks
  if (opts.workApart !== undefined ? opts.workApart : !process.env.NODE_TEST_CONTEXT) {
    const learners = require("./learn-job");
    bench.apart = /** @type {typeof bench.apart} */ (/** @type {unknown} */ (require("./bench-job").runApart));
    morning.apart = learners.morning;
    recorder.apart = learners.flow;
    nowcast.apart = learners.live;
  }
  tradeCore.lab = gradeLab;
  /** @type {{ raceTable?: Function }} */ (daypicks).raceTable = () => gradeLab.table();
  /** @type {{ raceTable?: Function }} */ (market).raceTable = () => gradeLab.table();
  // how the chance of reaching a level is corrected, from last night's check of the server's own bars (market/wall.js fitTouch)
  /** @type {{ at: number, scale: number, trust: undefined, sure: { sure: number, stay: Partial<Record<import("./market/sure").Stay, number>> } | null }} */ let touch = { at: -Infinity, scale: 1, trust: undefined, sure: null };
  const lastNight = () => {
    const now = (opts.now || Date.now)();
    if (now - touch.at > 10 * 60000 || now < touch.at) {
      const d = bench.view();
      touch = { at: now, scale: touchScale(d.available && d.wall && d.wall.model), trust: d.available && d.calls ? d.calls.trust : undefined, sure: (d.available && d.sure && d.sure.model) || null };
    }
    return touch;
  };
  /** @type {{ touchScale?: Function }} */ (market).touchScale = () => lastNight().scale;
  // what is said at 95 in 100 is stretched until last night's check would have held it (market/sure.js)
  /** @type {{ sureScale?: Function }} */ (market).sureScale = () => (lastNight().sure || { sure: 1 }).sure;
  horizon.stayScale = () => (lastNight().sure || { stay: null }).stay;
  /** @type {{ callTrust?: Function }} */ (market).callTrust = () => lastNight().trust; // the live call's own record
  tradeCore.newsOf = (/** @type {string} */ symbol) => deskNews.flagFor(symbol);
  tradeCore.onTick = async () => {
    if (typeof market.anchorGift === "function") await market.anchorGift().catch(() => {}); // 28 Dec 2026: GIFT and Nifty side by side before the close
    if (factory) factory.minute(); // 28 Dec 2026: at a deciding time, which stocks the set-ups on trial would trade
    if (sniper) await sniper.minute(); // 28 Dec 2026: open shots are looked after and ready ones graded, on this same minute
    return deskNews.scoreDue();
  };
  tradeCore.decisionOf = (/** @type {string} */ symbol) => tradeDecider.latest(symbol);
  tradeCore.onNeed = (/** @type {string} */ symbol, /** @type {Parameters<NonNullable<typeof tradeCore.onNeed>>[1]} */ card, /** @type {{ holds: string | null, source: string }} */ o) => tradeDecider.consider(symbol, /** @type {Parameters<typeof tradeDecider.ask>[1]} */ (/** @type {unknown} */ (card)), /** @type {Parameters<typeof tradeDecider.consider>[2]} */ (/** @type {unknown} */ (o)));
  // a stock's or an index's symbol as the exchange writes it: letters, digits, "&", "-", "_" and single spaces, nothing else
  // (what is typed into the address never reaches a search or an AI brief as free text)
  const coreSym = (/** @type {Req} */ req) => {
    const s = String(req.params.symbol || "").toUpperCase().replace(/\s+/g, " ").trim().slice(0, 30);
    if (!/^[A-Z0-9][A-Z0-9&_ -]*$/.test(s)) throw Object.assign(new Error("That is not a stock symbol."), { status: 400, code: "bad_symbol" });
    return s;
  };
  // before a press spends AI credit: with Zerodha connected, the symbol must be on its instrument list
  const paidSym = async (/** @type {Req} */ req) => {
    const s = coreSym(req);
    if (market.mode() === "kite" && !(await market.nameOf(s))) throw Object.assign(new Error(`${s} is not on the exchange's list.`), { status: 404, code: "unknown_symbol" });
    return s;
  };
  const withAi = (/** @type {CardOut} */ card, /** @type {string} */ symbol) => ({ ...card, aiState: { busy: tradeDecider.busy(symbol), ready: tradeDecider.ready(), on: needGate.settings().on } });
  app.get("/api/admin/market/core", requireAdmin, coreWrap((req) => tradeCore.board({ days: Math.min(200, Math.max(1, Number(req.query.days) || 30)), owner: /** @type {Signed} */ (req).user.role === "superadmin" })));
  app.get("/api/admin/market/core/:symbol", requireAdmin, limiter(240, 60 * 1000), coreWrap(async (req) => withAi(await tradeCore.card(coreSym(req), { trading: tradingOf(req), ai: /** @type {Signed} */ (req).user.role === "superadmin", owner: /** @type {Signed} */ (req).user.role === "superadmin" }), coreSym(req))));
  // a press: the AI's decision on the plan as it stands now (a click, so the spend guard lets it through; it is on the meter)
  app.post("/api/admin/market/core/:symbol/ai", requireAdmin, limiter(30, 15 * 60 * 1000), coreWrap(async (req) => {
    const symbol = await paidSym(req);
    const card = await tradeCore.card(symbol, { trading: tradingOf(req), owner: /** @type {Signed} */ (req).user.role === "superadmin" });
    return { decision: await tradeDecider.ask(symbol, /** @type {Parameters<typeof tradeDecider.ask>[1]} */ (/** @type {unknown} */ (card))) };
  }));
  app.get("/api/admin/market/news/:symbol", requireAdmin, limiter(240, 60 * 1000), coreWrap((req) => deskNews.view(coreSym(req), { auto: /** @type {Signed} */ (req).user.role === "superadmin" })));
  // a press on "Get AI news" (a click for the spend guard; on the meter as not automatic)
  app.post("/api/admin/market/news/:symbol/ai", requireAdmin, limiter(30, 15 * 60 * 1000), coreWrap(async (req) => ({ ai: await deskNews.ask(await paidSym(req)) })));
  app.get("/api/admin/ai/need", requireAdmin, coreWrap(() => needGate.status()));
  app.put("/api/admin/ai/need", requireSuper, limiter(40, 15 * 60 * 1000), coreWrap((req) => needGate.setSettings(req.body || {}, /** @type {Signed} */ (req).user.email)));
  app.post("/api/admin/ai/need/resume", requireSuper, limiter(20, 15 * 60 * 1000), coreWrap((req) => needGate.resume(/** @type {Signed} */ (req).user.email)));
  app.post("/api/admin/market/core/calls/:id/opened", requireSuper, limiter(120, 15 * 60 * 1000), coreWrap((req) => ({ call: tradeCore.opened(String(req.params.id).slice(0, 120), /** @type {Signed} */ (req).user.email, { paper: Boolean(req.body?.paper), qty: req.body?.qty }) })));
  const rgWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      if (!(err instanceof GuardianError) && !(err && Number.isInteger(err.status) && err.status < 500)) console.error("[risk guardian]", err && err.message ? err.message : err);
      res.status((err && Number.isInteger(err.status) && err.status) || 502).json({ error: (err && err.code) || "risk_guardian_failed", message: (err && err.message) || "The Risk Guardian failed. Check your positions and orders in Kite." });
    }
  };
  const RG = "/api/admin/trading/risk-guardian";
  app.get(RG, requireSuper, limiter(600, 60 * 1000), rgWrap(async () => riskGuardian.state()));
  app.get(`${RG}/record`, requireSuper, limiter(60, 60 * 1000), rgWrap(async (/** @type {Req} */ req) => riskGuardian.record({ limit: Number(req.query.limit) || 100 })));
  app.get(`${RG}/audit`, requireSuper, limiter(60, 60 * 1000), rgWrap(async (/** @type {Req} */ req) => riskGuardian.audit({ limit: Number(req.query.limit) || 200 })));
  app.get(`${RG}/calibration`, requireSuper, limiter(60, 60 * 1000), rgWrap(async () => ({ status: rgCalibrator.status(), report: rgCalibrator.report() })));
  app.post(
    `${RG}/calibration/run`,
    requireSuper,
    limiter(6, 10 * 60 * 1000),
    rgWrap(async (/** @type {Req} */ req) => {
      const symbols = Array.isArray(req.body?.symbols) ? req.body.symbols.map((/** @type {unknown} */ s) => String(s).toUpperCase()).filter((/** @type {string} */ s) => /^[A-Z0-9][A-Z0-9&_.-]{0,39}$/.test(s)).slice(0, 50) : null;
      // stored bars only: no network, no order, no AI. It runs behind this answer; the page reads the status.
      if (!rgCalibrator.running()) rgCalibrator.run({ trigger: /** @type {Signed} */ (req).user.email, symbols, budgetMs: 15 * 60000 }).catch((err) => console.error("[risk guardian] calibration:", err && err.message ? err.message : err));
      return { started: true, status: rgCalibrator.status() };
    })
  );
  app.put(`${RG}/settings`, requireSuper, limiter(40, 10 * 60 * 1000), rgWrap(async (/** @type {Req} */ req) => ({ settings: riskGuardian.setSettings(req.body || {}, /** @type {Signed} */ (req).user.email) })));
  // Off / Paper / Live. Live is the owner's alone, with the typed words, and only while the Trading switch is ON
  app.put(`${RG}/mode`, requireSuper, limiter(20, 10 * 60 * 1000), rgWrap(async (/** @type {Req} */ req) => ({ settings: await riskGuardian.setMode(String(req.body?.mode || ""), { confirm: req.body?.confirm, owner: Boolean(/** @type {Signed} */ (req).user.owner) }, /** @type {Signed} */ (req).user.email) })));
  // the Kill Switch: the owner's own press. Cancels every pending order, closes every position, switches the engine Off
  app.post(
    `${RG}/kill`,
    requireSuper,
    limiter(10, 60 * 1000),
    rgWrap(async (/** @type {Req} */ req) => {
      if (req.body?.confirm !== "KILL") throw new GuardianError("The Kill Switch was not confirmed.", "unconfirmed");
      // one Kill Switch (1 Jan 2027): it also locks new positions from chat, before anything else, as the one in TradeAI did
      if (typeof chatTrade.lockForKill === "function") chatTrade.lockForKill(/** @type {Signed} */ (req).user.email);
      return riskGuardian.kill(/** @type {Signed} */ (req).user.email);
    })
  );
  app.post(`${RG}/halt/reset`, requireOwner, limiter(10, 10 * 60 * 1000), rgWrap(async (/** @type {Req} */ req) => ({ settings: riskGuardian.resetHalt(/** @type {Signed} */ (req).user.email) })));
  // the owner had cancelled a position's stop and wants it trailed again (1 Jan 2027)
  app.post(`${RG}/trail-again`, requireOwner, limiter(30, 60 * 1000), rgWrap(async (/** @type {Req} */ req) => riskGuardian.trailAgain(String(req.body?.key || ""), /** @type {Signed} */ (req).user.email)));
  app.post(`${RG}/left/cancel`, requireSuper, limiter(10, 60 * 1000), rgWrap(async (/** @type {Req} */ req) => riskGuardian.cancelLeft(/** @type {Signed} */ (req).user.email)));

  // ── Chat Trade (5 Dec 2026, docs/architecture/28-chat-trade.md): NSE intraday orders from the owner's typed words. The model
  // understands; validate.js decides; nothing is sent before the owner's press on a card. Trading OFF = the same flow, SIMULATED.
  const chatTrade =
    opts.chatTrade ||
    new ChatTrade({
      docs: store.docs,
      market,
      trading,
      ai,
      riskGuardian,
      fetchImpl: /** @type {Args<typeof ChatTrade>["fetchImpl"]} */ (/** @type {unknown} */ (opts.chatTradeFetch || opts.marketFetch || globalThis.fetch)),
      toolClient: /** @type {Args<typeof ChatTrade>["toolClient"]} */ (/** @type {unknown} */ (opts.chatTradeClient || null)),
      lease: tradingLease,
      publish: () => live.publish("chattrade", "chat"),
      now: opts.now,
      log: opts.log || console,
    });
  // what the autopilot's practice money is put on: the set-ups and the side of Stocks of the Day whose own record is above zero
  autopilot.kindSaid = () => kindSaid(bench.view().rows);
  autopilot.near = () => {
    const rec = daypicks.record();
    const today = daypicks.calls().filter((c) => c.date === new Date((opts.now ? opts.now() : Date.now()) + 5.5 * 3600000).toISOString().slice(0, 10));
    return nearIdeas(/** @type {Parameters<typeof nearIdeas>[0]} */ (/** @type {unknown} */ ({ bench: bench.view().rows || [], sides: { long: rec.longs, short: rec.shorts }, calls: today, rows: [...scanner.rows.values()], now: opts.now ? opts.now() : Date.now(), bar: barOf })));
  };
  if (chatTrade.circuit) chatTrade.circuit.onAct = (/** @type {string} */ what) => metrics.inc("circuit.guard", 1, { what }); // counts only, for the live report
  if (chatTrade.master && typeof chatTrade.master.barred === "function") {
    notIntraday = (/** @type {string} */ symbol) => chatTrade.master.barred(symbol);
    /** @type {Barred} */ (setup).barOf = barOf;
    /** @type {Barred} */ (scanner).barOf = barOf;
    if (!underTest) /** @type {{ intraday?: Function }} */ (setup).intraday = () => chatTrade.master.misList(); // read on the trade setup's clock, also on a day nobody opens Chat Trade
  }
  if (opts.chatTradeWatch !== false && opts.alertWatch !== false && !underTest) chatTrade.start();
  else chatTrade.manual();
  const ctWrap = (/** @type {(req: Req, res?: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      const known = err instanceof ChatTradeError || (err && Number.isInteger(err.status) && err.status < 500);
      if (!known) console.error("[chattrade]", err && err.message ? err.message : err);
      res.status((err && Number.isInteger(err.status) && err.status) || 502).json({ error: (err && err.code) || "chattrade_failed", message: (err && err.message) || "Chat Trade failed. Check your orders and positions in Kite." });
    }
  };
  // ── The sniper (28 Dec 2026, docs/architecture/39-sniper-desk.md): it watches the owner's stocks and offers a shot when every
  // check holds. The one POST below is the owner's press; nothing here sends an order without it.
  sniper =
    opts.sniper ||
    new Sniper({
      core: tradeCore,
      scanner,
      chat: chatTrade,
      trading,
      market,
      docs: store.docs,
      group: (/** @type {string} */ id) => watchboard._group(id),
      suggest: () => {
        const rec = morningTen.list(new Date((opts.now ? opts.now() : Date.now()) + 5.5 * 3600000).toISOString().slice(0, 10));
        return ((rec && rec.picks) || []).map((/** @type {{ symbol: string }} */ p) => p.symbol);
      },
      // a ready shot or an unprotected position: kept as a critical alert for every open page, and sent to the phone
      tell: /** @type {(a: unknown) => void} */ ((/** @type {Told} */ a) => {
        critical.add({ id: a.id, kind: a.kind, level: a.level, symbol: a.symbol, title: a.title, body: a.text, paper: a.paper });
        if (a.phone) Promise.resolve(notifier.send(voice.note({ icon: a.level === "danger" ? "🛑" : "🔔", title: a.title, text: a.text, next: a.level === "danger" ? "" : "call" }), "alerts")).catch(() => {});
      }),
      publish: () => live.publish("sniper", "state"),
      now: opts.now,
      log: opts.log || console,
      isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d),
    });
  if (market.ticker && opts.sniperWatch !== false && opts.alertWatch !== false && !underTest) sniper.start();
  // ── The set-up factory (28 Dec 2026, the owner: "automatic become best day by day"; report 39, 4d): every evening the set-ups on
  // trial get the new session on paper; every combination is searched again now and then; only what proves itself is announced.
  // It has no route of its own (the sniper's board carries its view), and sends no order.
  const deepHistory = opts.deepHistoryService || new DeepHistory({ docs: store.docs, market, base: /** @type {Args<typeof DeepHistory>["base"]} */ (/** @type {unknown} */ (() => robot.history)), universe: () => robot.universe(), hold: (/** @type {number} */ t) => (ownerHours ? hours.downloadHold(t) : ""), now: opts.now, log: opts.log || console });
  factory =
    opts.setupFactory ||
    new SetupFactory({
      docs: store.docs,
      scanner,
      newest: () => (robot.history ? robot.history.status().fullTo : null),
      deep: () => deepHistory.status(),
      before: () => supervisor.lastSession(),
      isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d),
      wide: wideHistory, // 29 Dec 2026: the opening jump (market/openjump.js) reads the stocks outside the NIFTY 100
      quotes: /** @type {(list: unknown) => Promise<object>} */ (async (/** @type {string[]} */ list) => {
        /** @type {Record<string, unknown>} */ const out = {};
        for (let i = 0; i < list.length; i += 400) for (const [k, v] of Object.entries((await market._call((/** @type {Quoter} */ z) => z.quotes(list.slice(i, i + 400).map((/** @type {string} */ x) => `NSE:${x}`)))) || {})) out[k.replace(/^NSE:/, "")] = v;
        return out;
      }),
      exOn: (/** @type {string} */ d) => filings.exOn(d), // 28 Dec 2026: an ex-dividend opening is no overnight fall
      tell: /** @type {(a: unknown) => void} */ ((/** @type {Told} */ a) => {
        critical.add({ id: a.id, kind: a.kind, level: a.level, symbol: a.symbol, title: a.title, body: a.text, paper: a.paper });
        if (a.phone) Promise.resolve(notifier.send(voice.note({ icon: "🔔", title: a.title, text: a.text, next: "call" }), "alerts")).catch(() => {});
      }),
      publish: () => live.publish("sniper", "factory"), // read together with the sniper's board
      now: opts.now,
      log: opts.log || console,
    });
  if (!opts.setupFactory) factory.members = members; // each past day on the stocks that counted that day
  // ── Information the price bars do not hold (2 Jan 2027): the exchange's own evening files of every stored session, and what they are worth
  const newInfo = new NewInfo({
    docs: store.docs,
    sessions: () => {
      const from = deepHistory.status().from || "9999"; // nothing to measure it on before the 5-minute bars
      return [...new Set(robot.universe().slice(0, 3).flatMap((/** @type {string} */ s) => (longHistory.days(s) || []).map((d) => d.date)))].filter((d) => d >= from).sort();
    },
    symbols: nifty500,
    newest: () => (robot.history ? robot.history.status().fullTo : null),
    who: async () => {
      await members.refresh();
      return members.plain();
    },
    hold: downloadHold,
    job: runJob,
    tell: (a) => critical.add({ id: a.id, kind: a.kind, level: a.level, symbol: a.symbol, title: a.title, body: a.text, paper: a.paper }),
    now: opts.now,
    log: opts.log || console,
  });
  // ── The evening review (2 Jan 2027): what needs work, read from the whole report; `report` is set where the report is made
  const improver = new Improver({
    docs: store.docs,
    report: async () => ({}),
    session: () => (robot.history ? robot.history.status().fullTo : null),
    mark: () => require("./build-mark").buildMark().slice(0, 8),
    busy: () => supervisor.pending("evening-review"),
    now: opts.now,
    log: opts.log || console,
  });
  // ── What came after the news (2 Jan 2027): one row a story, its outcome from the stored bars. Measured only
  const newsBook = new NewsBook({
    docs: store.docs,
    items: () => (social && typeof social.kept === "function" ? social.kept() : []),
    bars: (symbol) => {
      const own = robot.history && typeof robot.history.bars === "function" ? robot.history.bars(symbol) : null;
      return own && own.length ? own : wideHistory.bars(symbol);
    },
    index: async () => indices.bars5("NIFTY 50"),
    newest: () => (robot.history ? robot.history.status().fullTo : null),
    isTradingDay: (d) => nseCalendar.isTradingDay(d),
    names: Object.fromEntries(CATEGORIES.map(([id, name]) => [id, name])),
    now: opts.now,
    log: opts.log || console,
  });
  // a filled entry whose stop is not at Zerodha: said on every page and on the phone, whoever sent the entry (chat or sniper)
  /** @type {{ onTrouble?: Function }} */ (chatTrade).onTrouble = (/** @type {Trouble} */ x) => {
    critical.add({ id: `no-stop:${x.cardId}`, kind: "no-stop", level: "danger", symbol: x.symbol, paper: x.simulated, title: `${x.symbol} has no stop-loss`, body: x.text });
    if (!x.simulated) Promise.resolve(notifier.send(voice.note({ level: "danger", title: `${x.symbol} has no stop-loss`, text: x.text }), "risk")).catch(() => {});
  };

  // 1 Jan 2027: the square-off and the circuit exits reach the phone too; until now only an open page was told
  /** @type {{ onTell?: Function }} */ (chatTrade).onTell = (/** @type {Told2} */ n) => Promise.resolve(notifier.send(voice.note({ level: n.level, title: n.title, text: n.text }), "risk")).catch(() => {});

  // ── Every switch of trading in one list (1 Jan 2027; trading/controls.js): /vdesk shows it, and nowhere else is one switched
  const controlParts = (/** @type {Req} */ req) => /** @type {import("./trading/controls").Parts} */ ({
    trading: /** @type {Signed} */ (req).trading,
    desk:
      /** @type {Signed} */ (req).user.role === "superadmin"
        ? { guardian: riskGuardian, chat: { settings: () => chatTrade.settings(), setSettings: (patch, by) => chatTrade.setSettings(patch, by), locked: () => chatTrade.lockNow() }, exitGuard, sniper, autopilot, whatsapp }
        : null,
  });
  app.get("/api/admin/trading/controls", requireTrader, limiter(600, 60 * 1000), rgWrap(async (/** @type {Req} */ req) => controls.view(controlParts(req))));
  app.put("/api/admin/trading/controls/:id", requireTrader, limiter(120, 60 * 1000), rgWrap(async (/** @type {Req} */ req) => controls.put(controlParts(req), String(req.params.id), req.body?.on, { by: /** @type {Signed} */ (req).user.email, owner: Boolean(/** @type {Signed} */ (req).user.owner) })));

  const SN = "/api/admin/market/sniper";
  app.get(SN, requireSuper, limiter(600, 60 * 1000), ctWrap(async () => ({ ...(await sniper.view()), factory: { ...factory.view(), info: newInfo.view() } })));
  app.put(`${SN}/settings`, requireSuper, limiter(60, 10 * 60 * 1000), ctWrap(async (/** @type {Req} */ req) => ({ settings: sniper.setSettings(req.body || {}) })));
  app.post(`${SN}/:id/:action`, requireSuper, limiter(60, 60 * 1000), ctWrap(async (/** @type {Req} */ req) => {
    const id = String(req.params.id).slice(0, 120);
    /** @type {Partial<NonNullable<typeof req.body>>} */ const b = req.body || {};
    if (req.params.action === "take") return sniper.take(id, /** @type {Parameters<typeof sniper.take>[1]} */ (/** @type {unknown} */ (b)), /** @type {Signed} */ (req).user.email);
    if (req.params.action === "pass") return sniper.pass(id, String(b.kind || "ready").slice(0, 20));
    return sniper.act(id, req.params.action, /** @type {Signed} */ (req).user.email);
  }));

  const CT = "/api/admin/chattrade";
  app.get(`${CT}/status`, requireSuper, limiter(600, 60 * 1000), ctWrap(async () => chatTrade.status()));
  app.get(`${CT}/chats`, requireSuper, limiter(300, 60 * 1000), ctWrap(async (/** @type {Req} */ req) => ({ chats: chatTrade.chats(/** @type {Signed} */ (req).user.email) })));
  app.get(`${CT}/chats/:id`, requireSuper, limiter(600, 60 * 1000), ctWrap(async (/** @type {Req} */ req) => ({ chat: chatTrade.chat(req.params.id, /** @type {Signed} */ (req).user.email) })));
  app.post(`${CT}/chats`, requireSuper, limiter(30, 60 * 1000), ctWrap(async (/** @type {Req} */ req) => ({ chat: chatTrade.newChat(/** @type {Signed} */ (req).user.email) })));
  // the ONLY door through which a chat turn starts: the signed-in owner's own typed words
  // 11 Dec 2026: the same door serves the one TradeAI chat. Sent with `conv` (a TradeAI conversation, "" for a new one), the
  // turn runs in the Chat Trade chat that conversation is linked to, and is told which stocks the conversation was about.
  app.post(`${CT}/message`, requireSuper, limiter(60, 60 * 1000), ctWrap(async (/** @type {Req} */ req) => {
    /** @type {Partial<NonNullable<typeof req.body>>} */ const b = req.body || {};
    const action = typeof b.action === "string" ? b.action.slice(0, 20) : ""; // a button (chattrade/engine.js QUICK_ACTIONS): no words to read
    const text = action ? (Object.prototype.hasOwnProperty.call(QUICK_ACTIONS, action) ? /** @type {Record<string, { words: string }>} */ (QUICK_ACTIONS)[action].words : "") : String(b.text || "");
    /** @type {{ conv: string | null, title: string, chat: string, context: string[] } | null} */ let side = null;
    if (typeof b.conv === "string" && text.trim()) {
      // 1 Jan 2027: the conversation's record is only where the card is shown. An order (an exit) never waits for it: a chat deleted in
      // another window, or a database that is slow or away, starts a chat of its own instead of refusing the words
      const open = (/** @type {string} */ id) => soonOr(ai.tradeai.tradeSide(id, who(req), { text, temp: b.temp === true }), null);
      side = (await open(b.conv.slice(0, 40)).catch((err) => (err && err.code === "not_found" ? open("").catch(() => null) : null))) || { conv: null, title: "", chat: "", context: [] };
      try {
        if (side.chat) chatTrade.chat(side.chat, /** @type {Signed} */ (req).user.email);
      } catch (_) {
        side.chat = ""; // the linked chat was cleared with the old records: a new one starts
      }
    }
    const run = typeof b.run === "string" ? brain.take(b.run, /** @type {Signed} */ (req).user.email) : null; // read by TradeAI's rules: no model is asked
    if (typeof b.run === "string" && !run) throw new ChatTradeError("This request is no longer waiting. Say it again.", "gone", 410);
    const out = await chatTrade.message({ chatId: side ? side.chat : String(b.chatId || ""), text: run ? run.words : text, action, context: side ? side.context : [], ...(run ? { calls: run.calls, notes: run.notes, doubt: run.doubt } : {}) }, /** @type {Signed} */ (req).user.email);
    if (run && side && side.conv) brain.remember(side.conv, { talk: run.input.symbol, lang: run.lang, ...(out.reply && out.reply.question && ["price", "quantity"].includes(out.reply.question.about) ? { asked: { about: out.reply.question.about, action: run.action, input: run.input } } : {}) });
    if (!side) return out;
    const linked = side.conv ? await soonOr(ai.tradeai.tradeLinked(side.conv, who(req), /** @type {NonNullable<typeof out.chat>} */ (out.chat).id, { preview: (out.reply && out.reply.text) || text }), null).catch(() => null) : null;
    const trade = linked || { chat: /** @type {NonNullable<typeof out.chat>} */ (out.chat).id, chats: [/** @type {NonNullable<typeof out.chat>} */ (out.chat).id] };
    return { ...out, conv: side.conv, title: side.title, trade };
  }));
  // the ONLY door through which a card is sent: the owner's press
  app.post(`${CT}/cards/:id/confirm`, requireSuper, limiter(30, 60 * 1000), ctWrap(async (/** @type {Req} */ req) => chatTrade.confirm(req.params.id, { ack: req.body?.ack === true }, /** @type {Signed} */ (req).user.email)));
  app.post(`${CT}/cards/:id/cancel`, requireSuper, limiter(60, 60 * 1000), ctWrap(async (/** @type {Req} */ req) => chatTrade.cancelCard(req.params.id, /** @type {Signed} */ (req).user.email)));
  app.post(`${CT}/cards/:id/edit`, requireSuper, limiter(30, 60 * 1000), ctWrap(async (/** @type {Req} */ req) => chatTrade.edit(req.params.id, req.body || {}, /** @type {Signed} */ (req).user.email)));
  app.post(`${CT}/cards/:id/refresh`, requireSuper, limiter(60, 60 * 1000), ctWrap(async (/** @type {Req} */ req) => ({ card: await chatTrade.refresh(req.params.id) })));
  app.post(`${CT}/kill`, requireSuper, limiter(10, 60 * 1000), ctWrap(async (/** @type {Req} */ req) => chatTrade.kill(/** @type {Signed} */ (req).user.email, { confirm: req.body?.confirm })));
  app.post(`${CT}/unlock`, requireSuper, limiter(10, 10 * 60 * 1000), ctWrap(async (/** @type {Req} */ req) => {
    if (req.body?.confirm !== "UNLOCK") throw new ChatTradeError("Type UNLOCK to confirm.", "unconfirmed");
    return chatTrade.unlock(/** @type {Signed} */ (req).user.email);
  }));
  app.post(`${CT}/eod/skip`, requireSuper, limiter(10, 60 * 1000), ctWrap(async (/** @type {Req} */ req) => chatTrade.skipSquareOff(/** @type {Signed} */ (req).user.email)));
  app.put(`${CT}/settings`, requireSuper, limiter(40, 10 * 60 * 1000), ctWrap(async (/** @type {Req} */ req) => ({ settings: chatTrade.setSettings(req.body || {}, /** @type {Signed} */ (req).user.email) })));
  app.post(`${CT}/remember`, requireSuper, limiter(30, 60 * 1000), ctWrap(async (/** @type {Req} */ req) => chatTrade.remember(req.body || {}, /** @type {Signed} */ (req).user.email)));
  app.delete(`${CT}/remember/:id`, requireSuper, limiter(30, 60 * 1000), ctWrap(async (/** @type {Req} */ req) => chatTrade.forgetAlias(req.params.id, /** @type {Signed} */ (req).user.email)));
  app.get(`${CT}/learning`, requireSuper, limiter(60, 60 * 1000), ctWrap(async () => ({ items: chatTrade.learning() })));
  app.post(`${CT}/learning/:id/promote`, requireSuper, limiter(60, 60 * 1000), ctWrap(async (/** @type {Req} */ req) => ({ item: chatTrade.promote(req.params.id, req.body?.on !== false, /** @type {Signed} */ (req).user.email) })));
  app.delete(`${CT}/learning/:id`, requireSuper, limiter(60, 60 * 1000), ctWrap(async (/** @type {Req} */ req) => chatTrade.forget(req.params.id, /** @type {Signed} */ (req).user.email)));
  app.get(`${CT}/audit`, requireSuper, limiter(60, 60 * 1000), ctWrap(async (/** @type {Req} */ req) => chatTrade.audit(Number(req.query.limit) || 200)));

  // 8 Dec 2026: the NIFTY 100 history knows NSE's holidays (a weekday holiday is no session to download)
  for (const h of [robot.history, wideHistory, indices.five]) if (h && !h.isTradingDay) h.isTradingDay = (/** @type {string} */ d) => nseCalendar.isTradingDay(d);
  /** 8 Dec 2026: a duty's reason as it would be with Zerodha connected — shown as "blocked: waits for the Zerodha login". */
  const kiteBlocked = (/** @type {() => string} */ due) => () => {
    if (kiteOn()) return "";
    assumeKite = true;
    let r = "";
    try {
      r = String(due() || "");
    } catch (_) {
      r = "";
    } finally {
      assumeKite = false;
    }
    return r ? `waits for the Zerodha login: ${r}` : "";
  };
  /** 8 Dec 2026: the downloads still running that a learner should not learn half of. */
  const downloadsBusy = (/** @type {string[]} */ which) => () => {
    const b = [];
    try {
      // 31 Dec 2026: between 3:35 PM, when a session counts as over, and the download of its bars, the bench and Stocks of the Day learned
      // up to the day BEFORE, counted as that day's, and were not run again: every evening, a session behind
      const last = supervisor.lastSession();
      const evening = kiteOn() && istDay(supervisor.now()) === last && (supervisor.now() + 5.5 * 3600000) % 86400000 < 21 * 3600000;
      const missing = (/** @type {{ stale?: (day: string) => unknown[] } | null | undefined} */ h) => (h && typeof h.stale === "function" ? h.stale(last).length : 0);
      if (evening && which.includes("nifty100") && robot.history && (robot.history.status().fullTo || last) < last) b.push(`the download of the 5-minute bars of ${last}`);
      if (evening && which.includes("daily") && missing(longHistory) > 10) b.push(`the download of the daily bars of ${last}`);
      if (which.includes("nifty100") && robot.history && robot.history.status().running) b.push("the NIFTY 100 5-minute top-up");
      if (which.includes("wide") && wideHistory && typeof wideHistory.running === "function" && wideHistory.running()) b.push("the NIFTY 500 5-minute top-up");
      if (which.includes("daily") && daily500 && typeof daily500.running === "function" && daily500.running()) b.push("the NIFTY 500 daily top-up");
      if (which.includes("daily") && longHistory && typeof longHistory.running === "function" && longHistory.running()) b.push("the NIFTY 100 10-year daily top-up");
    } catch (_) {
      /* a store that cannot say is not waited for */
    }
    return b.length ? `waits for ${b.join(" and ")} to finish` : "";
  };
  const supervisor = /** @type {InstanceType<typeof Supervisor>} */ (
    opts.supervisor ||
    new Supervisor({
      docs: store.docs,
      now: opts.now,
      log: opts.log || console,
      // nothing in the first 5 minutes after a start (none under the test runner unless a test asks)
      graceMs: opts.supervisorGraceMs !== undefined ? opts.supervisorGraceMs : process.env.NODE_TEST_CONTEXT ? 0 : 5 * 60000,
      isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d),
      stoppedPlainly,
      ...(ownerHours ? { quietFrom: hours.HEAVY_FROM, quietTo: hours.HEAVY_TO } : {}), // 8 Dec 2026: the owner's 7:45 AM
      duties: [
        {
          id: "scheduled-questions",
          name: "Scheduled questions",
          what: "Asks the questions people scheduled in TradeAI at their time on trading days, from DrishtiAI's own data. No AI, no order.",
          light: true,
          due: () => (brainPort ? brain.due((/** @type {string} */ d) => nseCalendar.isTradingDay(d)).map((x) => x.q.time).join(", ") : ""),
          run: async () => {
            for (const { email, q } of brain.due((/** @type {string} */ d) => nseCalendar.isTradingDay(d))) {
              brain.asked(email, q.id);
              const id = identify(email);
              if (!id) continue;
              // the person's own sign-in for one minute, made here and used only inside this server, so that every address checks what it always checks
              const cookie = `${SESSION_COOKIE}=${sign({ email, name: "", picture: "", v: store.data.users[email]?.sessionVer || 0 }, sessionKey, 60)}`;
              const out = await brain.turn({ email, role: id.role, port: brainPort, cookie, forwarded: "127.0.0.1" }, { conv: null, text: q.ask });
              if (!out || !out.reply || out.reply.confirm) continue;
              const kept = await ai.tradeai.start(/** @type {Parameters<typeof ai.tradeai.start>[0]} */ (/** @type {unknown} */ ({ text: q.ask, owner: email, isOwner: id.role === "superadmin", waitMs: 3000, ready: asReply(out.reply, out.mem.lang) })));
              brain.settle(out, kept.conv);
              if (id.owner) await notifier.send(voice.note({ icon: "🕘", title: q.ask, text: out.reply.say, next: "" }), "market");
            }
          },
        },
        {
          id: "history",
          name: "NIFTY 100 history (5-minute bars)",
          what: "Tops up the stored year of 5-minute bars the paper robot and the forecaster learn from, and those of NIFTY 50, BANK NIFTY, India VIX and the sector indices.",
          quietOnly: true,
          due: () => {
            if (!robot.history || !kiteOn() || robot.history.status().running) return "";
            const n = robot.history.needs().length;
            const x = indices.behind5 ? indices.behind5() : 0;
            return [n ? `${n} stock${n === 1 ? "" : "s"}` : "", x ? `${x} ${x === 1 ? "index" : "indices"}` : ""].filter(Boolean).join(" and ") + (n || x ? " not up to date" : "");
          },
          run: async () => {
            // the indices after the stocks, and also on an evening when the stocks could not be read (30 Dec 2026)
            const stocks = /** @type {NonNullable<typeof robot.history>} */ (robot.history).needs().length ? await /** @type {NonNullable<typeof robot.history>} */ (robot.history).sync({ trigger: "the supervisor" }).catch((err) => err) : null;
            if (indices.behind5 && indices.behind5()) await indices.five.sync({ trigger: "the supervisor" });
            if (stocks instanceof Error) throw stocks;
            return stocks;
          },
        },
        {
          id: "forecaster-train",
          name: "15-minute forecaster: training",
          what: "Trains the forecaster from the whole stored history when it has no usable model (first start, or its inputs changed).",
          due: () => {
            const p = horizon.pending();
            return !p.busy && p.train ? "no usable model yet" : "";
          },
          run: () => horizon.train({ trigger: "the supervisor" }),
        },
        {
          id: "forecaster-learn",
          name: "15-minute forecaster: evening learning",
          what: "Forecasts, scores and then learns every stored session the model has not seen (normally at 3:40 PM; here when that was missed).",
          quietOnly: true,
          due: () => {
            const p = horizon.pending();
            return !p.busy && p.learn ? `sessions to ${p.to} are stored, learned only to ${p.lastDate}` : "";
          },
          run: () => horizon.learnDays({ trigger: "the supervisor" }),
        },
        {
          id: "early-calls-train",
          name: "Early calls: training",
          what: "Trains the reversal, carry-on and momentum calls from the whole stored history when they have no usable model (first start, or the forecaster's inputs changed). Runs after the forecaster's own training.",
          due: () => {
            const p = ahead.pending();
            return !p.busy && p.train ? "no usable model yet" : "";
          },
          run: () => ahead.train({ trigger: "the supervisor" }),
        },
        {
          id: "early-calls-learn",
          name: "Early calls: evening learning",
          what: "Calls, checks and then learns every stored session the early calls have not seen (normally at 3:45 PM, after the forecaster; here when that was missed).",
          quietOnly: true,
          due: () => {
            const p = ahead.pending();
            return !p.busy && p.learn ? `sessions to ${p.to} are stored, learned only to ${p.lastDate}` : "";
          },
          run: () => ahead.learnDays({ trigger: "the supervisor" }),
        },
        {
          id: "evidence-train",
          name: "Evidence desk: training",
          what: "Measures the 40 day-trading techniques on the whole stored history and fits them with the forecaster's call, when the evidence desk has no usable model (first start, or the forecaster's inputs changed). Runs after the forecaster's own training.",
          due: () => {
            const p = evidence.pending();
            return !p.busy && p.train ? "no usable model yet" : "";
          },
          run: () => evidence.train({ trigger: "the supervisor" }),
        },
        {
          id: "evidence-learn",
          name: "Evidence desk: evening learning",
          what: "Calls, checks and then learns every stored session the evidence desk has not seen (normally at 3:50 PM, after the forecaster and the early calls; here when that was missed).",
          quietOnly: true,
          due: () => {
            const p = evidence.pending();
            return !p.busy && p.learn ? `sessions to ${p.to} are stored, learned only to ${p.lastDate}` : "";
          },
          run: () => evidence.learnDays({ trigger: "the supervisor" }),
        },
        {
          id: "expiry-calendar",
          name: "Expiry calendar: reading the exchanges' contract lists",
          what: "Reads the list of every listed derivatives contract on NSE and BSE (a public file; no login, no AI) and works the expiry calendar out again. Normally every morning before the open and every twelve hours; here when that was missed.",
          due: () => {
            const s = expiryCal.status();
            return s.due ? (s.checkedAt ? `last read ${s.ageHours} hours ago` : "never read yet") : "";
          },
          run: () => expiryCal.refresh({ trigger: "the supervisor" }),
        },
        {
          id: "open-forecast",
          name: "Opening-price forecast: scoring",
          what: "Writes the real open beside forecasts of earlier sessions that were never scored, and learns from them.",
          due: () => {
            const n = openForecast.overdue();
            return n ? `${n} forecast${n === 1 ? "" : "s"} of earlier sessions not scored` : "";
          },
          run: () => openForecast.score(),
        },
        {
          id: "setup-lab",
          name: "Set-up lab",
          what: "Measures every classic set-up on the NIFTY 100's recent sessions (normally each weekday evening).",
          quietOnly: true,
          due: () => (setupLab.behind(supervisor.lastSession()) ? `not measured since before ${supervisor.lastSession()}` : ""),
          run: () => setupLab.run({ trigger: "the supervisor" }),
        },
        {
          // added 4 Dec 2026: before the bench, so that its trend layer finds the bars on the same evening
          id: "long-history",
          name: "Long daily history (for the trend layer)",
          what: "Brings the saved daily bars of every NIFTY 100 stock up to the last finished session: up to ten years per stock from Zerodha's daily candles, about one request per stock on a normal day. The bench's trend layer is fitted and scored on them. No AI, no order.",
          quietOnly: true,
          due: () => {
            if (!kiteOn()) return "";
            const n = longHistory.stale(supervisor.lastSession()).length;
            return n ? `${n} stock${n === 1 ? "" : "s"} without daily bars to ${supervisor.lastSession()}` : "";
          },
          run: () => longHistory.fill({ trigger: "the supervisor", lastSession: supervisor.lastSession() }),
        },
        {
          // added 4 Dec 2026 (phase 3): one measuring stick for every engine
          id: "bench",
          name: "The bench: every engine measured the same way",
          what: "Trades every engine that makes intraday calls (Stocks of the Day, each set-up of the live scanner, and a plain yardstick) under one set of rules on the stored year of NIFTY 100 5-minute bars: entry at the next bar's open with slippage, Zerodha-style charges, out before the broker's square-off, each beside a coin-flip control; and re-scores every forecasting engine's kept live calls with one set of definitions (the forecast bench). It also measures the trend layer walk-forward on the saved long daily history. Reads stored records only: no Zerodha request, no AI, no order.",
          quietOnly: true,
          due: () => (bench.behind(supervisor.lastSession()) ? `not measured since before ${supervisor.lastSession()}` : bench.lacks() ? "the accuracy report is not made yet" : ""),
          run: () => bench.run({ trigger: "the supervisor" }),
        },
        {
          // added 4 Dec 2026: the call card's kept next-day/week/month calls scored once their horizon has passed (live accuracy)
          id: "callcard-score",
          name: "Call card: score the kept calls",
          every: 6 * 3600000,
          what: "Checks each kept next-session, week and month call against the close that came (from the stored history, or Zerodha's daily candles for other stocks), and whether its 68% and 90% ranges held. The forecast bench then reports the live record beside the backtest. No AI, no order.",
          quietOnly: true,
          due: () => {
            const n = callcards.due().length;
            return n ? `${n} call${n === 1 ? "" : "s"} whose horizon has passed` : "";
          },
          run: () => callcards.score(),
        },
        {
          // added 30 Dec 2026: what the AI's opinions were worth after costs (server/ai/opinions.js), and AI Live / AI Research's own record
          id: "ai-opinions",
          name: "AI opinions: scored after costs",
          every: 3600000,
          what: "Follows every buy, sell or leave-it the AI gave about a finished session on that session's 1-minute bars, after charges and slippage, beside the desk's own call at the same moment; scores the calls of AI Live and AI Research and the AI strategist's plans, and drops a lesson that did not make its plans better. One read-only request a stock. No AI, no order.",
          quietOnly: true,
          due: () => {
            const n = ai.opinions.due().length;
            const calls = ai.ensemble.due().length;
            const plans = ai.plansDue();
            if (n) return `${n} session${n === 1 ? "" : "s"} of AI opinions without a result`;
            if (calls) return `${calls} call${calls === 1 ? "" : "s"} of AI Live and AI Research without a result`;
            return plans ? `${plans} AI plan${plans === 1 ? "" : "s"} without a result` : "";
          },
          run: () =>
            withPriority("background", async () => {
              await ai.opinions.score();
              await ai.ensemble.scoreAll();
              await ai.scorePlans(); // the strategist's plans, and which lessons on trial helped (server/ai/lessons.js)
            }),
        },
        {
          id: "level-learner",
          name: "Level learner",
          what: "Studies how the day's levels held on the sessions it has not studied yet (normally after each close).",
          quietOnly: true,
          every: 6 * 3600000,
          due: () => {
            const n = learn.behind();
            return n ? `${n} trading day${n === 1 ? "" : "s"} not studied` : "";
          },
          run: () => learn.run(),
        },
        {
          id: "daypicks",
          name: "Stocks of the Day",
          what: "Scans the Nifty 500 every three minutes in market hours, records each call, checks it after the close on 1-minute bars and learns from it.",
          every: 6 * 3600000,
          due: () => {
            if (!kiteOn()) return "";
            return daypicks.model() ? "" : "the model has not been trained yet";
          },
          run: async () => {
            await daypicks.train().catch(() => {});
          },
        },
        {
          id: "screener-history",
          name: "Screener history (Nifty 500)",
          what: "Downloads the Nifty 500's daily history the RSI search and the custom scanner need; it used to start only when the Screener was opened.",
          every: 2 * 3600000,
          due: () => {
            if (!kiteOn()) return "";
            const u = market.screenerStatus();
            if (u.job && u.job.running) return "";
            if (!u.ready) return "never downloaded";
            // 30 Dec 2026: behind once it does not end on the last finished session. It waited for more than four days, while the
            // RSI search can use closes that are one session old at most (market/universe.js resolveSeries): on 30 December the
            // Nifty 500's closes still ended on the 24th, and the search refuses closes that old.
            return /** @type {string} */ (u.through) < u.wanted ? `daily closes end on ${u.through}, the last session was ${u.wanted}` : "";
          },
          run: async () => {
            market.screenerStart(/** @type {{ force: boolean }} */ ({}));
          },
        },
        {
          // added 4 Dec 2026: the old Desk watchlist started this refresh through GET /market/scan; since it went (29 Nov) nothing did
          id: "behaviour",
          name: "Watchlist behaviour profiles",
          what: "Once a day, outside market hours, rebuilds the behaviour profile (trend, structure, 52-week position, volatility) of every watchlist stock that has none from today, from Zerodha's daily candles (no AI). TradeAI and the research dossier read these profiles.",
          quietOnly: true,
          due: () => {
            if (!kiteOn() || typeof market.behaviourStale !== "function") return "";
            const n = market.behaviourStale().length;
            return n ? `${n} watchlist stock${n === 1 ? "" : "s"} without today's profile` : "";
          },
          run: () => market.refreshBehaviour(),
        },
        {
          id: "flow-learner",
          name: "Order book and open interest: evening learning",
          what: "Sets what the forecaster missed on every recorded session against the order book and open interest recorded at that minute, scores the result out of sample, and decides whether the readings may be used.",
          quietOnly: true,
          due: () => {
            const n = recorder.behind();
            return n ? `${n} recorded session${n === 1 ? "" : "s"} not learned yet` : "";
          },
          run: () => recorder.learn({ trigger: "the supervisor" }),
        },
        {
          id: "nowcast-learner",
          name: "Live-price update: evening learning",
          what: "Replays every recorded session: at each minute after a 5-minute bar's close, the forecaster's call is updated with the price traded then and scored against what happened, out of sample. The update leads the 5- and 15-minute forecast only once it is proven to miss less.",
          quietOnly: true,
          due: () => {
            const n = nowcast.behind();
            return n ? `${n} recorded session${n === 1 ? "" : "s"} not replayed yet` : "";
          },
          run: () => nowcast.learn({ trigger: "the supervisor" }),
        },
        {
          id: "vinaypedia",
          name: "Vinaypedia's official updates",
          what: "Reads the newest NSE circulars, SEBI, Zerodha Z-Connect and Varsity, and RBI press releases from their own feeds and files them under the learning areas (no AI).",
          every: 2 * 3600000,
          due: () => learning.due(),
          run: () => learning.refresh({ force: true }),
        },
        {
          // added 4 Dec 2026: the NIFTY 500's daily bars, which the ten at 8 AM is learned from and ranked on
          id: "daily-500",
          name: "NIFTY 500 daily history",
          what: "Brings the saved daily bars of every NIFTY 500 stock up to the last finished session, from Zerodha's daily candles: about one request per stock on a normal day, two or three for a stock read for the first time. The ten at 8 AM is learned from them. No AI, no order.",
          quietOnly: true,
          maxMs: 60 * 60000,
          due: () => {
            if (!kiteOn()) return "";
            const n = daily500.stale(supervisor.lastSession()).length;
            return n ? `${n} stock${n === 1 ? "" : "s"} without daily bars to ${supervisor.lastSession()}` : "";
          },
          run: () => daily500.fill({ trigger: "the supervisor", lastSession: supervisor.lastSession() }),
        },
        {
          // added 4 Dec 2026: the 5-minute bars of the NIFTY 500 stocks the NIFTY 100 store does not keep, in the database
          id: "wide-history",
          name: "NIFTY 500 history (5-minute bars)",
          what: "Downloads and tops up the 5-minute bars of the NIFTY 500 stocks beyond the NIFTY 100 (about 400), kept in the database one compressed record per stock: a year on the first download (about half an hour, carried on where it stopped if interrupted), then one request a stock each evening, growing to two years. The ten at 8 AM learns the shape of each session from them and draws its levels from them. No AI, no order.",
          quietOnly: true,
          maxMs: 150 * 60000,
          due: () => {
            if (!kiteOn() || wideHistory.running()) return "";
            const n = wideHistory.needs().length;
            return n ? `${n} stock${n === 1 ? "" : "s"} not up to date` : "";
          },
          run: () => wideHistory.sync({ trigger: "the supervisor" }),
        },
        {
          // added 4 Dec 2026: the nightly job of the ten at 8 AM, after the two histories above
          id: "ten-night",
          name: "Ten at 8 AM: score, learn, prepare",
          what: "Every evening, from what is stored: scores the list published that morning against every liquid NIFTY 500 stock, fits the model again on up to five years of daily bars and the stored 5-minute sessions (scored walk-forward against the plain rules), and prepares the ten stocks for the next session with their levels, trend, delivery, open interest and reasons. No AI, no order.",
          quietOnly: true,
          every: 2 * 3600000,
          due: () => morningTen.behind(),
          run: () => morningTen.night({ trigger: "the supervisor" }),
        },
        {
          // the service's own clock publishes at 8:00 AM; this catches up after a restart or a miss
          id: "ten-publish",
          name: "Ten at 8 AM: publish",
          what: "On a trading day from 8:00 AM: publishes the list prepared the evening before with the morning's cues (the expected Nifty open and the day's lean, from GIFT Nifty when Zerodha is connected, else the overseas closes). Needs no Zerodha session. No AI, no order.",
          due: () => morningTen.publishDue(),
          run: () => morningTen.publish({ trigger: "the supervisor" }),
        },
        {
          // added 28 Dec 2026: older 5-minute bars, so that the set-up search can tell an edge from luck
          id: "deep-history",
          name: "NIFTY 100 history, five years (5-minute bars)",
          what: "Downloads the 5-minute bars of every NIFTY 100 stock back to five years, once, for the set-up search: about 20 requests a stock, carried on where it stopped. After that it is extended from the one-year store without asking Zerodha again. Kept in the database, read only by the search. No AI, no order.",
          quietOnly: true,
          maxMs: 120 * 60000,
          due: () => {
            if (!kiteOn() || deepHistory.running()) return "";
            const n = deepHistory.needs().length;
            return n ? `${n} stock${n === 1 ? "" : "s"} without the older bars` : "";
          },
          run: () => deepHistory.sync({ trigger: "the supervisor" }),
        },
        {
          id: "oi-study",
          name: "Open interest: what its labels are worth",
          what: "Once a week, outside market hours: every stock future's daily candles with open interest (up to five years the first time) and its live contract's 5-minute candles. Measures whether long build-up, short build-up, short covering and long unwinding led anywhere. A label that did not gets no points in Stocks of the Day. About 400 read-only requests, no AI, no order.",
          quietOnly: true,
          maxMs: 30 * 60000,
          due: () => oiStudy.due(),
          run: () => oiStudy.run(),
        },
        {
          id: "daily-check-morning",
          name: "Daily check: ready to trade?",
          what: "On a trading day at 8:50 AM (and again from 9:05 when something was missing): the Zerodha login, last session's data, the learning, the loss limits and the forecasts that broke their promise, with today's expiry, ex-dates, board meetings and F&O bans. Sent to your phone. It reads only.",
          light: true,
          due: () => dailyCheck.morningDue(),
          run: async () => dailyCheck.morning(),
        },
        {
          id: "daily-check-evening",
          name: "Daily check: did the forecasts keep their promises?",
          what: "At 7 PM after every session: each range that promises to hold 68, 70 or 99 times in 100 is counted over the last 20 scored sessions. One that broke its promise is named on your phone and in Site health. It reads only.",
          quietOnly: true,
          light: true,
          due: () => dailyCheck.eveningDue(),
          run: async () => dailyCheck.evening(),
        },
        {
          // added 2 Jan 2027: Zerodha gives the running day only, so it is kept the same day, for the owner and each connected member
          id: "day-trades",
          name: "Day's trades: the record",
          what: "Keeps the stocks traded today, with both circuit levels and the square-off time, every five minutes while the market is open and once after it. It reads the account; no order, no AI",
          light: true,
          often: true,
          every: 60000,
          maxMs: 3 * 60000,
          due: () => dayTrades.due(),
          run: () => dayTrades.run(),
        },
        {
          // added 2 Jan 2027: twice a day, every day; what was missed is made up when the server is back
          id: "day-calendar",
          name: "Calendar: everything known of each day",
          what: "At 8:30 AM and 8:30 PM every day it reads what is coming and what happened: results and board meetings, ex-dates, public issues, economic releases and decisions in India, the US and elsewhere, US holidays and results, large deals, the day's headlines and figures, and writes them on their dates. It reads only; no order, no AI",
          light: true,
          maxMs: 5 * 60000,
          due: () => dayCal.due(),
          run: () => dayCal.fill(),
        },
        {
          // added 2 Jan 2027: every record read together, once the evening's work is done (improver.js)
          id: "evening-review",
          name: "Evening review: what needs work",
          what: "Once an evening, after the learning, it reads every record, duty, health check and error there is, says what loses, falls or fails and what is still too young to judge, and keeps how each figure went with the version of the code that ran. It changes no model, call or order",
          quietOnly: true,
          light: true,
          maxMs: 5 * 60000,
          due: () => improver.due(),
          run: () => improver.run(),
        },
        {
          // added 28 Dec 2026: the set-ups that must prove themselves
          id: "setup-factory",
          name: "Set-up factory: prove, drop, search",
          what: "Every evening the finished session is added, on paper, to every set-up on trial; one that keeps paying after costs beyond luck is called proven, one that does not is dropped for good. When enough new history is stored, every combination of ideas, levels, times, stops and ways out is searched again, with a test against luck. Runs in a process of its own. No Zerodha request, no AI, no order.",
          quietOnly: true,
          maxMs: 70 * 60000,
          due: () => factory.behind(),
          run: () => factory.night(),
        },
        {
          // added 2 Jan 2027: what no price bar holds. Light: it waits on the exchange, not on this computer, and holds no other work back
          id: "new-info-files",
          name: "New information: the exchange's evening files",
          what: "NSE's public files of every stored session, back to the first: how much of each stock was delivered, and the day's futures and options. Read once, newest first, seconds apart, never in the hours kept free of downloads. No login, no Zerodha request, no AI, no order.",
          quietOnly: true,
          light: true,
          every: 60000,
          maxMs: 65 * 60000,
          due: () => newInfo.filesDue(),
          run: () => newInfo.files(),
        },
        {
          // added 2 Jan 2027: what came after the news. Its headlines are gone after four days, so a row of each is kept (newsbook.js)
          id: "newsbook",
          name: "News record: what came after each kind of news",
          what: "Once a day every story about a stock leaves one short row (the stock, the minute, its kind, its tone), and the stored 5-minute bars say what the stock did 15 minutes, an hour and the rest of the day later, NIFTY 50's part taken off. Nothing is said of a kind before thirty rows. No request, no AI, no order",
          quietOnly: true,
          light: true,
          maxMs: 10 * 60000,
          due: () => newsBook.due(),
          run: () => newsBook.run(),
        },
        {
          id: "new-info-study",
          name: "New information: is it worth anything?",
          what: "Measures on the stored years what the futures build-up, the options and the deliveries of the evening before were worth the next day, each by itself and as part of the learned ranking, after costs and against luck. Again after every five new sessions. Only what paid goes on paper. Runs in a process of its own. No Zerodha request, no AI, no order.",
          quietOnly: true,
          maxMs: 65 * 60000,
          due: () => newInfo.studyDue(),
          run: () => newInfo.study(),
        },
        {
          // added 5 Dec 2026: the Risk Guardian's weekly calibration (stored bars only; no network, no order, no AI)
          id: "rg-calibrate",
          name: "Risk Guardian: weekly calibration",
          what: "Once a week for every stock on your watchlist, from the stored 5-minute bars: measures the stock's own normal pullbacks and tunes its trailing-stop dials by walk-forward. Dials are kept only when they beat a plain fixed-percentage trail on sessions they had never seen, over at least 100 trades, in every kind of market; otherwise the defaults stay. Carries on where it stopped. No AI, no order.",
          quietOnly: true,
          every: 6 * 3600000,
          maxMs: 45 * 60000,
          due: () => {
            if (rgCalibrator.running()) return "";
            const n = rgCalibrator.dueList().length;
            return n ? `${n} stock${n === 1 ? "" : "s"} due` : "";
          },
          run: () => rgCalibrator.run({ trigger: "the supervisor", budgetMs: 40 * 60000 }),
        },
        {
          // added 2 Jan 2027: a retrain that went wrong could only be undone from a whole backup
          id: "model-versions",
          name: "The models' earlier versions",
          what: "Copies every model that learned something new, and keeps the last five of each, so an earlier one is there to go back to.",
          quietOnly: true,
          due: () => (champions.behind(supervisor.lastSession()) ? `not copied since before ${supervisor.lastSession()}` : ""),
          run: async () => champions.keep(),
        },
        {
          // 2 Jan 2027, the owner: "take automatically backup daily once at 11 PM IST" into their Google Drive, a folder for each day
          id: "full-backup",
          name: "The whole backup, 11:00 PM",
          what: "Writes the whole database, its files and keys to one locked file at 11:00 PM every night and puts a copy into the day's own folder in the owner's Google Drive. Waits for a job that is running; a missed night is made up until 8:30 AM.",
          quietOnly: true,
          maxMs: 3 * 3600000,
          due: () => clone.due(),
          run: () => clone.nightly(),
        },
        {
          // last on purpose: the day's backup is made after everything else has caught up
          id: "backup",
          name: "Backup of the whole database",
          what: "Writes every record, list, log and recorded session to one compressed file on the server's disk and keeps the newest few (downloadable under /vdesk → Data & backups).",
          quietOnly: true,
          every: 2 * 3600000,
          due: () => vault.due(),
          run: async () => {
            const made = await vault.backup({ trigger: "the supervisor" });
            const read = await vault.rehearse(); // about once a week: opened and read through
            if (read && !read.ok) throw new Error(`the backup was made, but ${read.text}`);
            return made;
          },
        },
      ],
    }));
  // the exchange's own monthly expiry dates, read at the start and every morning, in place of the rule (market/expiryday.js)
  const readExpiries = () => {
    try {
      const nse = expiryCal.view().exchanges.find((x) => x.id === "NSE");
      learnExpiries(((nse && nse.rows) || []).filter((/** @type {Next} */ r) => r.kind === "monthly" && r.status === "listed" && r.stocks > 0).map((r) => r.date));
    } catch (_) {
      /* the rule stands */
    }
  };
  readExpiries();
  const dailyCheck = /** @type {InstanceType<typeof DailyCheck>} */ (opts.dailyCheck || new DailyCheck({
    docs: store.docs,
    now: opts.now,
    log: opts.log || console,
    lastSession: () => supervisor.lastSession(),
    isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d),
    tell: (/** @type {string} */ text) => notifier.send(voice.say([text]), "dayReport"),
    checks: () => {
      const last = supervisor.lastSession();
      return [
        { id: "zerodha", name: "Zerodha", read: () => ({ ok: kiteOn(), text: kiteOn() ? "logged in" : "not logged in today", fix: "Log in on the Desk: every live price waits for it" }) },
        {
          id: "data",
          name: "Price history",
          read: () => {
            const to = robot.history ? robot.history.status().fullTo : null;
            return { ok: Boolean(to && to >= last), text: to ? `complete to ${to}` : "nothing stored yet", fix: `The session of ${last} is missing: it is fetched after today's close, and until then the forecasts work from older days` };
          },
        },
        {
          id: "learned",
          name: "Forecaster",
          read: () => {
            const l = horizon._learning(horizon._usable());
            return { ok: Boolean(l.trained && /** @type {string} */ (l.lastDate) >= last), text: l.trained ? `learned to ${l.lastDate}` : "no usable model", fix: "It catches up by itself outside market hours; trust its lean less today" };
          },
        },
        {
          id: "limits",
          name: "Loss limits",
          read: () => {
            const g = riskGuardian ? riskGuardian.settings() : null;
            const l = g && g.limits;
            if (g && g.halt) return { ok: false, text: "new trades are halted by the Risk Guardian", fix: "See Risk Guardian for the reason" };
            return { ok: Boolean(l && l.dailyLossPct > 0 && l.riskPerTradePct > 0), text: l ? `${l.riskPerTradePct}% a trade, ${l.dailyLossPct}% a day, ${l.weeklyLossPct}% a week` : "not set", fix: "Set them in Risk Guardian before the first trade" };
          },
        },
        {
          id: "promises",
          name: "Forecasts",
          read: () => {
            const bad = (dailyCheck.view().evening?.rows || []).filter((/** @type {Check} */ r) => r.verdict === "broken");
            return { ok: !bad.length, text: bad.length ? `${bad.map((/** @type {Check} */ r) => r.name).join(", ")} held less than promised lately` : "none broke its promise", fix: "Do not lean on it today" };
          },
        },
      ];
    },
    notes: () => {
      readExpiries();
      const today = new Date((opts.now ? opts.now() : Date.now()) + 5.5 * 3600000).toISOString().slice(0, 10);
      const mine = new Set(robot.universe());
      const some = (/** @type {string[]} */ list) => `${list.slice(0, 8).join(", ")}${list.length > 8 ? ` and ${list.length - 8} more` : ""}`;
      const of = (/** @type {string} */ kind) => filings.onDay(kind, today).filter((x) => mine.has(x));
      return [
        () => {
          const e = (expiryCal.view().exchanges || []).filter((x) => x.next && x.next.date === today);
          return isMonthlyExpiry(today) ? EXPIRY_NOTE : e.length ? `Expiry today (${e.map((x) => `${x.id} ${/** @type {NonNullable<typeof x.next>} */ (x.next).kind}`).join(", ")})` : "";
        },
        () => gradeLab.news(),
        () => (of("action").length ? `Ex-date today: ${some(of("action"))}. They open lower by the payout, which is no fall` : ""),
        () => (of("board").length ? `Board meeting today: ${some(of("board"))}. News can move them at any minute` : ""),
        () => {
          const b = setup.state && setup.state.ban;
          return b && b.date === today && (b.symbols || []).length ? `F&O ban today: ${some(b.symbols)}` : "";
        },
      ];
    },
    promises: () => {
      const hdays = store.docs.items("horizon_days");
      const cover = (/** @type {number} */ h) => hdays.map((d) => ({ date: d.date, n: d.rows || 1, held: ((d.asShown || d.horizons || []).find((/** @type {{ h: number, coverage: number }} */ x) => x.h === h)?.coverage ?? NaN) * 100 }));
      const w = bench.view();
      return [
        { id: "f15", name: "15-minute range", promise: 70, days: cover(3) },
        { id: "f30", name: "30-minute range", promise: 70, days: cover(6) },
        { id: "open", name: "Opening price range", promise: 70, days: byDay(store.docs.items("open_forecasts").filter((r) => r.actual && !r.void).map((r) => ({ date: r.date, ok: r.inBand }))) },
        { id: "day", name: "Next session's range", promise: 68, days: byDay(store.docs.items("callcard_calls").filter((r) => r.h === 1 && !r.trend && r.actual).map((r) => ({ date: r.actual.date, ok: r.actual.in68 }))) },
        { id: "wall", name: "99% range", promise: 99, days: (w && w.wall && w.wall.recent) || [] },
      ];
    },
  }));
  /** @type {{ promise?: Function }} */ (horizon).promise = (/** @type {string} */ id) => dailyCheck.promise(id);
  /** @type {{ wider?: Function }} */ (callcards).wider = () => stretchOf(dailyCheck.promise("day"));
  // 8 Dec 2026: the owner's hours on the modules that download on their own clocks (minute bars after the close, the set-up
  // lab's 5-minute history, NSE's delivery files): from 3:45 PM on a trading day, never in market hours
  if (ownerHours) for (const x of [learn, setupLab, delivery]) if (x && !/** @type {Holding} */ (x).downloadHold) /** @type {Holding} */ (x).downloadHold = downloadHold;
  // 8 Dec 2026 (additive): downloads say when they only wait for the Zerodha login; learners wait for the downloads they learn from
  if (Array.isArray(supervisor.duties)) {
    const KITE = new Set(["history", "long-history", "daily-500", "wide-history", "deep-history", "screener-history", "daypicks", "behaviour", "own-paths"]);
    /** @type {Record<string, string[]>} */ const WAIT = { "forecaster-learn": ["nifty100"], "forecaster-train": ["nifty100"], "early-calls-learn": ["nifty100"], "early-calls-train": ["nifty100"], "evidence-learn": ["nifty100"], "evidence-train": ["nifty100"], bench: ["nifty100", "daily"], "ten-night": ["wide", "daily"], "ten-groups": ["wide", "daily"], daypicks: ["nifty100"], "morning-learn": ["nifty100"], "setup-factory": ["nifty100"] };
    // Stocks of the Day: also behind when its model is older than the last finished session (its own clock retrains only in the
    // evening of a trading day the server was up for); a failed training is now recorded instead of swallowed
    const dp = supervisor.duties.find((/** @type {Shape5} */ d) => d.id === "daypicks");
    if (dp && !dp.patched && typeof daypicks.model === "function") {
      const baseDue = dp.due;
      dp.due = () => {
        const r = baseDue();
        if (r || !kiteOn()) return r;
        const m = daypicks.model();
        const at = m && m.trainedAt ? new Date(Date.parse(m.trainedAt) + 5.5 * 3600000).toISOString().slice(0, 10) : "";
        return at && at < supervisor.lastSession() ? `learned last on ${at}, before the session of ${supervisor.lastSession()}` : "";
      };
      dp.run = async () => {
        try {
          await daypicks.train();
        } catch (err) {
          if (err && err.code === "deferred") return; // the training guard said "not now": tried again later, not a failure
          throw err;
        }
      };
      dp.patched = true;
    }
    // 8 Dec 2026: a Ten at 8 AM list prepared before the stock-group lists existed gets them, outside market hours
    if (!supervisor.duties.some((/** @type {Shape5} */ d) => d.id === "ten-groups") && typeof morningTen.groupsBehind === "function") {
      const i = supervisor.duties.findIndex((/** @type {Shape5} */ d) => d.id === "ten-night");
      supervisor.duties.splice(i >= 0 ? i + 1 : supervisor.duties.length, 0, {
        id: "ten-groups",
        name: "Ten at 8 AM: a ten for each stock group",
        what: "Cuts the coming session's ranking to each stock group (NIFTY 50, NIFTY 200, NIFTY IT …) when the list was prepared without them. Reads stored bars only.",
        quietOnly: true,
        due: () => morningTen.groupsBehind(),
        run: () => morningTen.fillGroups({ trigger: "the supervisor" }),
      });
    }
    // the morning call's evening learning had no catch-up: a missed evening (or a "not now" from the guard) waited a day
    if (!supervisor.duties.some((/** @type {Shape5} */ d) => d.id === "morning-learn") && morning && typeof morning.behind === "function") {
      const i = supervisor.duties.findIndex((/** @type {Shape5} */ d) => d.id === "daypicks");
      supervisor.duties.splice(i >= 0 ? i : supervisor.duties.length, 0, {
        id: "morning-learn",
        name: "Morning call: evening learning",
        what: "Learns the morning predictions again from the stored history once it holds a new session (normally at 4 PM; here when that was missed).",
        quietOnly: true,
        due: () => morning.behind(),
        run: async () => {
          const r = await morning.train({ trigger: "the supervisor" });
          if (r && r.ok === false && !/^Not now/.test(String(r.reason || ""))) throw new Error(r.reason || "the morning call could not learn");
        },
      });
    }
    // 1 Jan 2027: the price path of the owner's own closed trades (how far each went against and for them) is measured by itself
    // outside market hours; before, only the Journal's "Measure" button did it. Reads minute bars; writes only the journal's own note.
    if (!supervisor.duties.some((/** @type {Shape5} */ d) => d.id === "own-paths") && typeof trading.excursionsBehind === "function") {
      const last = supervisor.duties.findIndex((/** @type {Shape5} */ d) => d.id === "backup"); // the backup is made after everything else
      supervisor.duties.splice(last >= 0 ? last : supervisor.duties.length, 0, {
        id: "own-paths",
        name: "Your trades: how far each went against you and your way",
        what: "Measures, from Zerodha's 1-minute bars, how far each of your closed intraday trades went against you and in your favour while it was open (25 trades a run). The Record page reads it; no plan or order is changed by it.",
        quietOnly: true,
        maxMs: 10 * 60000,
        due: () => {
          if (!kiteOn()) return "";
          const n = trading.excursionsBehind();
          return n ? `${n} closed trade${n === 1 ? "" : "s"} without a price path` : "";
        },
        run: async () => {
          await trading.excursions({ limit: 25 });
        },
      });
    }
    for (const d of supervisor.duties) {
      if (KITE.has(d.id) && !d.blocked && typeof d.due === "function") d.blocked = kiteBlocked(d.due);
      if (WAIT[d.id] && !d.waitFor) d.waitFor = downloadsBusy(WAIT[d.id]);
    }
    // 8 Dec 2026 (the owner): historical downloads start at 3:45 PM on a trading day, when the day's bars are final
    const DOWNLOADS = new Set(["history", "long-history", "daily-500", "wide-history", "screener-history", "setup-lab"]); // the lab reads its own bars
    for (const d of supervisor.duties) {
      if (!DOWNLOADS.has(d.id) || d.hoursHeld) continue;
      const base = typeof d.waitFor === "function" ? d.waitFor : null;
      d.waitFor = () => {
        const w = base ? base() : "";
        if (w) return w;
        const h = downloadHold(supervisor.now());
        return h ? `waits because ${h}` : "";
      };
      d.hoursHeld = true;
    }
    // the heavy jobs the training guard did not cover yet (the forecaster, early calls and evidence already use it): they wait
    // while memory is tight, in the minutes after a start, and after a run that never ended (the server stopped mid-way);
    // each run is recorded begun/ended so such a stop is noticed next time
    if (trainGuard) guardHeavyDuties(/** @type {Parameters<typeof guardHeavyDuties>[0]} */ (/** @type {unknown} */ (supervisor.duties)), trainGuard);
  }
  if (opts.supervisorWatch !== false && opts.alertWatch !== false && !underTest) supervisor.start();
  // every system that runs by itself, in one list: its schedule in words and whether it is on (for /vdesk → Automation)
  const automationSystems = () => {
    /** @returns {SysResult} */
    const sys = (/** @type {string} */ id, /** @type {string} */ name, /** @type {string} */ schedule, /** @type {() => { state: string, detail: string }} */ fn) => {
      try {
        return { id, name, schedule, ...fn() };
      } catch (err) {
        return { id, name, schedule, state: "unknown", detail: `Its state could not be read: ${err && err.message ? err.message : err}` };
      }
    };
    const on = kiteOn();
    const needs = (/** @type {string} */ state, /** @type {string} */ detail = "") => ({ state: on ? state : "needs-zerodha", detail });
    return [
      sys("zerodha", "Zerodha session", "You log in once each trading morning — Zerodha does not allow software to renew a session, so this is the one step that cannot be automatic", () => ({ state: on ? "on" : "needs-you", detail: on ? (typeof market.kiteState === "function" && market.kiteState().answering === false ? "Logged in, but Zerodha is not answering just now: prices may be old" : "Connected") : "Not connected: everything that needs live prices waits for your login" })),
      sys("horizon", "15-minute forecaster", "A forecast on every finished 5-minute bar; every evening at 3:40 PM it forecasts the whole NIFTY 100 day, is scored, then learns it; retrains every five weeks", () => {
        const b = horizon.board();
        return needs(b.trained ? "on" : "learning", b.trained ? `learned to ${b.learning.lastDate}; model in use: ${b.learning.contest?.name || "—"}` : "no usable model yet");
      }),
      sys("ahead", "Early calls (reversal, momentum)", "On every finished 5-minute bar: will the move turn or carry on, is a large move or a quiet stretch coming, 5 and 15 minutes ahead; every call is kept and checked, and every evening at 3:45 PM the whole NIFTY 100 day is called, checked, then learned", () => {
        const b = ahead.board();
        const proven = b.trained ? /** @type {Proven[]} */ (b.learning.targets).filter((t) => t.proven).length : 0;
        return needs(b.trained ? "on" : "learning", b.trained ? `learned to ${b.learning.lastDate}; ${proven} of ${/** @type {Proven[]} */ (b.learning.targets).length} calls proven on unseen sessions` : "no usable model yet (it trains after the forecaster)");
      }),
      sys("evidence", "Evidence desk (techniques, order book, world)", "On every finished 5-minute bar: 40 day-trading techniques (each weighed apart in a trend and in a range), the order book, open interest, the sector, GIFT NIFTY and the world weighed into one call for 5 and 15 minutes; every call and every reading is kept and checked, and every evening at 3:50 PM the whole NIFTY 100 day is called, checked, then learned. The AI is asked only about a stock you open, when needed", () => {
        const b = evidence.board();
        const working = b.techniques.filter((/** @type {BoardTechnique} */ t) => t.record[15].verdict === "works").length;
        return needs(b.trained ? "on" : "learning", b.trained ? `learned to ${b.learning.lastDate}; ${working} of ${b.techniques.length} techniques have a proven record here; AI reads today ${b.ai.usedToday} of ${b.ai.perDay}` : "no usable model yet (it trains after the forecaster)");
      }),
      sys("consensus", "Consensus forecast (5 and 15 minutes)", "On every finished 5-minute bar, for the stocks followed live: the forecaster, the evidence desk, the early calls and the order book blended into one level forecast; every forecast is checked 5 and 15 minutes later and the blend learns from it, leading only once its record beats the forecaster alone (no AI)", () => {
        const r = consensus.record();
        const f = /** @type {Scored} */ (r["15"] || {});
        return needs(f.checks ? "on" : "learning", f.checks ? `${f.checks} checks at 15 minutes over ${f.days} sessions; ${f.proven ? "the blend leads (it misses less than the forecaster alone)" : "the forecaster's numbers lead while the blend proves itself"}` : "no forecast checked yet: it learns from the first session it sees");
      }),
      sys("bestcast", "The Desk's forecast (5 and 15 minutes)", "On every finished 5-minute bar, for the stocks followed live: the forecaster, its live-price update, the consensus and \"no change\" combined by their measured misses into one forecast per stock; each is checked against its target bar and the learned weights lead only once proven (no AI)", () => {
        const r = bestcast.record();
        const f = /** @type {Scored} */ (r["15"] || {});
        return needs(f.checks ? "on" : "learning", f.checks ? `${f.checks} checks at 15 minutes over ${f.sessions} sessions; skill against "no change" ${typeof f.skill === "number" ? `${Math.round(f.skill * 100)}%` : "—"}; ${f.learnedLeads ? "the learned weights lead" : "the prior leads while the learned weights prove themselves"}` : "no forecast checked yet: it learns from the first session it sees");
      }),
      sys("delivery", "Delivery data (NSE)", "Every evening after NSE publishes it: the day's traded and delivered quantity for every stock, from NSE's own public file (no login, no AI); the last 20 sessions are kept for the research and TradeAI", () => {
        const s = delivery.status();
        return { state: s.error && !s.days ? "attention" : s.days ? "on" : "learning", detail: s.days ? `${s.days} sessions kept, newest ${s.newest}${s.error ? ` · the last read failed (${s.error})` : ""}` : s.error ? `not read yet (${s.error})` : "the first read is under way" };
      }),
      sys("expiry", "Expiry calendar (weekly and monthly expiries)", "Every morning before the open and every twelve hours: the exchanges' own contract lists are read (a public file, no login, no AI), the calendar is worked out again, and any expiry date that changed is kept and shown on the Calendar", () => {
        const s = expiryCal.status();
        return { state: !s.on ? "off" : s.error ? "attention" : s.checkedAt ? "on" : "learning", detail: !s.on ? "no network access here: the calendar is worked out from the rule alone" : s.error ? `the last read failed (${s.error}); the last good list is kept` : s.checkedAt ? `last read ${s.ageHours} hours ago · ${s.changes} change${s.changes === 1 ? "" : "s"} kept` : "the first read is under way" };
      }),
      sys("recorder", "Market recorder", "Every minute from 9:15 to 15:30, with no page open: price, volume, the quantity waiting to buy and to sell, and the futures' open interest for every NIFTY 100 stock, your watchlist and the indices — kept in the database", () => {
        const st = recorder.status();
        const kept = `${st.stored.sessions} session${st.stored.sessions === 1 ? "" : "s"} stored`;
        return needs(st.state === "recording" ? "on" : "standing-by", st.state === "recording" ? `${st.today ? st.today.taken : 0} minutes read today · ${kept}` : `${st.detail} · ${kept}`);
      }),
      sys("options-recorder", "Option recorder", "NIFTY and BANK NIFTY option chains every minute and the F&O stocks' every five minutes, from 9:15 to 15:30: prices, open interest and the chain's summary (PCR, max pain, implied volatility) — kept so the options market can be measured later", () => {
        const st = optionRecorder.status();
        const kept = `${st.stored.sessions} session${st.stored.sessions === 1 ? "" : "s"} stored`;
        return needs(st.state === "recording" ? "on" : "standing-by", st.state === "recording" ? `${st.detail} · ${kept}` : `${st.detail} · ${kept}`);
      }),
      sys("flow", "Order book and open interest learner", "Each evening: what the forecaster missed is set against the recorded readings, scored on sessions the weights had not seen, and used in the live forecast only while that really reduces the miss. The same pass measures each stock's usual bid-ask spread (it goes into that stock's costs after three sessions) and what the pre-open auction's lean has been worth (reported, used in no call)", () => {
        const l = recorder.status().learner;
        const sp = l.study.spread;
        const tape = `${sp.stocks ? `${sp.stocks} stocks costed by their own spread` : `spreads ${sp.sessions} of ${sp.needed} sessions`} · auction ${l.study.preopen.sessions} of 20 sessions`;
        return needs(l.days ? "on" : "learning", l.days ? `${l.days} session${l.days === 1 ? "" : "s"} learned · ${l.on ? "in use" : "not in use yet (needs proof)"} · ${tape}` : "waiting for the first recorded session");
      }),
      sys("backup", "Backups", "Once a day after the close, the whole database into one file on the server; the newest few are kept and can be downloaded", () => {
        const v = vault.status();
        return v.settings.auto ? { state: "on", detail: v.last ? `newest: ${v.last.at.slice(0, 10)} · ${v.backups.length} kept` : "the first one is made after the close" } : { state: "off", detail: "switched off under /vdesk → Data & backups" };
      }),
      sys("open", "Opening-price forecast", "Forecasts from 8:30 AM, final at 9:00, scored from 9:16, learns after every scoring", () => needs("on", `${openForecast.learned().n || 0} opens learned from`)),
      sys("morning", "Morning call", "Calls from 8:30 AM, at the auction's price (9:08) and every 5 minutes to 9:40; scored at 9:46 and after the close; learns again every evening", () => {
        const st = morning.status();
        return needs(st.trained ? "on" : "learning", st.trained ? `learned from ${st.sessions} sessions (to ${st.trainedTo}) · ${st.calls} calls kept` : "learns from the stored NIFTY 100 history in the evening; fixed rules until then");
      }),
      sys("autopilot", "Autopilot", "Playbooks before the open, triggers watched all session, proposals checked against your limits and graded afterwards — it never sends an order", () => (autopilot.settings().on ? needs("on") : { state: "off", detail: "switched off under Now → Automatic systems" })),
      sys("tradecore", "Trading core", "The trade plan on the Desk: the live call graded A, B or C, sized by the risk gate, with a ready order ticket. Every graded call is kept and followed to its stop, target or the square-off in R after costs; the followed stocks are read every five minutes from 9:30 to 2:45 PM — it never sends an order", () => {
        const st = tradeCore.status();
        return needs("on", `${st.calls} call${st.calls === 1 ? "" : "s"} kept · ${st.settled} settled · ${st.open} open`);
      }),
      sys("sniper", "Sniper", "Watches the stocks you pinned and offers a shot only when every check holds at once; each ready shot is kept and graded whether you took it or not. It never sends an order without your press", () => {
        const st = sniper.status();
        return st.on ? needs("on", `${st.watching} stock${st.watching === 1 ? "" : "s"} watched · ${st.shots} ready today${st.lastError ? ` · ${st.lastError}` : ""}`) : { state: "off", detail: "switched off on the Watchlist page" };
      }),
      sys("oistudy", "Open interest study", "Once a week it measures what the four open interest labels were followed by, the next day and in the rest of the day, against the other stocks. Labels that meant nothing are not counted", () => {
        const v = oiStudy.view();
        const say = (/** @type {{ kinds: Record<string, { verdict: string }> }} */ x) => Object.entries(x.kinds).map(([k, z]) => `${k}: ${{ works: "a real lean", luck: "no more than chance", opposite: "the opposite", unknown: "not enough days" }[/** @type {keyof Verdicts} */ (z.verdict)]}`).join(", ");
        if (v.error) return { state: "attention", detail: v.error };
        return v.at ? needs("on", `Next day (${v.next.days} days): ${say(v.next)}. Same day (${v.today.days} sessions): ${say(v.today)}`) : needs("learning", "the first reading comes after market hours");
      }),
      sys("newinfo", "New information", "The exchange's evening files (deliveries, futures, options) of every stored session, and what they are worth the next day. Paper only until proven", () => {
        const { files: f, study, forms } = newInfo.view();
        if (f.error && !f.read) return { state: "attention", detail: f.error };
        const read = `${f.read.toLocaleString("en-IN")} of ${f.wanted.toLocaleString("en-IN")} sessions read`;
        return needs(study ? "on" : "learning", study ? `${read} · ${study.passed} of ${study.tried} figures paid after costs · ${forms.filter((/** @type {{ stage: string }} */ x) => x.stage === "trial").length} on trial` : read);
      }),
      sys("newsbook", "News record", "What each kind of news was followed by: how far the stock went after 15 minutes, an hour and the rest of the day, against its usual move and without NIFTY 50's part. Measured only, no call is made from it", () => {
        const v = newsBook.view();
        const all = v.table[0];
        return needs(all && all.enough ? "on" : "learning", all ? `${all.n.toLocaleString("en-IN")} stories over ${all.sessions} sessions${all.enough ? ` · the day was ${all.timesDay} times the usual (middle value)` : `; the first figures after ${v.needs.rows} stories over ${v.needs.sessions} sessions`}` : "the first rows are written in the evening");
      }),
      sys("review", "Evening review", "Reads every record once an evening and says what loses, falls or fails, what is too young to judge, and whether the last change helped. It changes nothing by itself", () => {
        const v = improver.view();
        const n = (/** @type {string[]} */ states) => v.list.filter((f) => !f.of && states.includes(f.state)).length;
        return needs(v.at ? "on" : "learning", v.at ? `${v.list.length} figures read · ${n(["broken", "falling", "losing"])} need work · ${n(["waiting"])} too young to judge` : "the first review comes this evening");
      }),
      sys("factory", "Set-up factory", "Searches every combination of ideas, levels, times, stops and ways out on the stored history, then makes the best ones prove themselves on paper on new sessions; what does not pay is dropped. Only a proven one is announced — it never sends an order", () => {
        const v = factory.view();
        return v.error ? { state: "attention", detail: v.error } : needs(v.search ? "on" : "learning", v.search ? `${v.search.tried.toLocaleString("en-IN")} combinations searched · ${v.trial} on trial · ${v.proven} proven` : "the first search runs in the evening");
      }),
      sys("neednews", "Need-based AI and News & events", "The exchange's filings are read every 5 minutes (free). The paid AI is asked by itself only when the need test says a trade decision or its news needs it: one request per stock every few minutes, never twice for the same facts, a breaker after 8 requests in 10 minutes. It answers take, wait or avoid and never touches an order", () => {
        const n = needGate.status();
        const f = filings.status();
        const spent = `${n.today.calls} AI request${n.today.calls === 1 ? "" : "s"} today (about $${n.today.usd.toFixed(2)})`;
        const filed = f.polledAt ? `${f.items} filings kept` : "filings not read yet";
        if (n.breaker.tripped) return { state: "attention", detail: `stopped by its breaker: ${n.breaker.why} Press Resume on the AI page` };
        return n.settings.on ? { state: "on", detail: `${spent} · ${filed}` } : { state: "off", detail: `need-based AI is switched off on the AI page · ${filed}` };
      }),
      sys("exitguard", "Exit Guard", "Every live reading of an open position while the market is open and Trading is ON — it proposes an exit in a popup; an order is sent only when you press Approve", () => {
        const g = exitGuard.state();
        return g.settings.enabled ? (g.active ? needs("on", `${g.watching.length} position${g.watching.length === 1 ? "" : "s"} watched`) : needs("standing-by", g.why)) : { state: "off", detail: "switched off under Controls, on the home page" };
      }),
      sys("riskguardian", "Risk Guardian", "Every two seconds while the market is open, and at once on every order update: a protective stop for every open position, trailed by that stock's own movement; the day's profit floor and loss limits. Trailing stops: a real stop behind every open intraday position, and nothing else. Paper: recorded only. Live: the stops and the limits", () => {
        const g = riskGuardian.state();
        if (g.mode === "off") return { state: "off", detail: "switched Off under Controls, on the home page" };
        return g.why ? needs("standing-by", g.why) : needs("on", `${g.mode === "live" ? "LIVE" : g.mode === "trail" ? "Trailing stops" : "Paper"} · ${g.positions.length} position${g.positions.length === 1 ? "" : "s"} watched`);
      }),
      sys("robot", "Paper robot", "Trades the live scanner's calls with play money all session; compares, corrects itself and studies the NIFTY 100's levels each evening", () => (robot.settings().on ? needs("on") : { state: "off", detail: "switched off under Paper → Robot" })),
      sys("scanner", "Live scanner", "Reads the NIFTY 100 from the live stream every two seconds while the market is open", () => needs(scanner.state === "live" ? "on" : "standing-by", scanner.state === "live" ? "streaming" : "starts with the session")),
      sys("research", "Research runs", "8:45 AM and 4:00 PM for the watchlist (data only; the AI's notes need your click)", () => (researchAuto.status().enabled ? needs("on") : { state: "off", detail: "switched off under Research" })),
      sys("picks", "Top 10 and RSI watch", "8:35 AM, through the session, and 3:45 PM", () => needs("on")),
      sys("setups", "Set-up lab", "Each weekday evening after the close", () => needs("on")),
      sys("bench", "The bench", "Once a day outside market hours: every engine that makes intraday calls traded under one set of rules on the stored year of bars, beside a coin-flip control, and every forecasting engine's kept calls scored one way (no AI, no order)", () => {
        // it reads stored bars only, so it does not wait for the Zerodha login
        if (bench.running()) return { state: "on", detail: "measuring now" };
        const v = bench.view();
        if (!v.available) return bench.hasData() || bench.hasForecasts() ? { state: "on", detail: "the first run is due outside market hours" } : { state: "standing-by", detail: "waits for the stored NIFTY 100 history and the engines' checked forecasts" };
        const pass = (v.rows || []).filter((r) => r.verdict === "passes the bench").length;
        const fc = v.forecasts && v.forecasts.rows ? v.forecasts.rows : [];
        const beat = fc.filter((/** @type {{ verdict: string }} */ r) => r.verdict === "beats a coin").length;
        return { state: "on", detail: `${/** @type {object[]} */ (v.rows).length} trading engines over ${v.sessions} sessions · ${pass} pass; ${fc.length} forecasts · ${beat} beat a coin` };
      }),
      sys("long-history", "Long daily history", "Once a day outside market hours: up to ten years of daily bars per NIFTY 100 stock, for the bench's trend layer (no AI, no order)", () => {
        if (longHistory.running()) return needs("on", "filling now");
        const st = longHistory.status();
        return needs(st.kept ? "on" : "standing-by", st.kept ? `${st.kept} of ${st.stocks} stocks kept, up to ${st.sessions} sessions, to ${st.to}` : "fills itself after the close while Zerodha is connected");
      }),
      sys("wide-history", "NIFTY 500 history", "Every evening outside market hours: the 5-minute bars of the NIFTY 500 stocks beyond the NIFTY 100, in the database, and every NIFTY 500 stock's daily bars (no AI, no order)", () => {
        if (wideHistory.running() || daily500.running()) return needs("on", "downloading now");
        const w = wideHistory.status();
        const d = daily500.status();
        return needs(w.stocks || d.kept ? "on" : "standing-by", w.stocks || d.kept ? `5-minute bars: ${w.stocks} of ${w.own} stocks, up to ${w.sessions} sessions, to ${w.to || "—"} · daily bars: ${d.kept} of ${d.stocks} stocks, to ${d.to || "—"}` : "fills itself after the close while Zerodha is connected");
      }),
      sys("ten", "Ten at 8 AM", "Every evening: score, learn, prepare. Every trading day at 8:00 AM: ten NIFTY 100 stocks with levels, trend and reasons (no AI, no order)", () => {
        const v = morningTen.view();
        if (v.job) return needs("on", v.job.step);
        return needs(v.list ? "on" : "standing-by", v.list ? `${v.list.stage === "final" ? "published" : "prepared"} for ${v.list.session} from bars to ${v.list.barsTo} · ${v.record.sessions} list${v.record.sessions === 1 ? "" : "s"} scored` : v.why);
      }),
      sys("levels", "Level learner", "After every close", () => needs("on")),
      sys("behaviour", "Watchlist behaviour profiles", "Once a day outside market hours, with no page open: every watchlist stock's behaviour profile from Zerodha's daily candles (no AI); TradeAI and the research dossier read them", () => {
        if (typeof market.behaviourStale !== "function" || typeof market.watchlist !== "function") return needs("on");
        const w = market.watchlist().length;
        if (market._learning) return needs("on", "refreshing now");
        const n = market.behaviourStale().length;
        return needs("on", w ? `${w - n} of ${w} watchlist stocks built today` : "the watchlist is empty");
      }),
      sys("indices", "Indices", "The closing candle, the desk's projections and their scoring after every close", () => needs("on")),
      sys("analysis", "Trade Analysis day snapshot", "3:45 PM every trading day", () => needs("on")),
      sys("alerts", "Price alerts", "Checked every 15 seconds in market hours, with no page open", () => needs(alertWatch.status().running ? "on" : "off")),
      sys("ops", "The desk's own troubles", "On trading days, 7 AM to 11 PM: the login (8:30, 8:50, 9:10), silent prices, saves, disk space, learning, backups and the recorder. Told once in the app, on the phone and by e-mail when those are set up", () => ({ state: opsWatching ? "on" : "off", detail: opsWatch.status().map((x) => x.title).join("; ") })),
      sys("calls-phone", "Calls and stops on the phone", "Every 15 s in the session, when Telegram or WhatsApp is set up: a watchlist call that turned long or short, a trigger touched (off until switched on), a position within a quarter of its risk from its stop. At most one a stock in 20 minutes, 12 a day of each kind", () => ({ state: callWatch.wanted("stops") || callWatch.wanted("calls") ? "on" : "off", detail: `${callWatch.d.n?.stops || 0} stop and ${callWatch.d.n?.calls || 0} call messages on the last day used` })),
      sys("paper", "Paper trading (auto mode)", "Follows the desk's live call with play money by itself", () => ((typeof paper._state === "function" ? paper._state().auto : paper.status().auto) ? needs("on") : { state: "off", detail: "your switch, on the Paper page (play money only)" })),
      sys("vinaypedia", "Vinaypedia's official updates", "Every six hours: NSE circulars, SEBI, Zerodha Z-Connect and Varsity, RBI press releases — filed under the learning areas with no AI", () => {
        const st = learning.status();
        const ok = st.sources.filter((/** @type {StatusSource} */ x) => x.lastSuccessAt);
        if (!learningFetch) return { state: "off", detail: "not read on this server (no network)" };
        return { state: ok.length ? "on" : "standing-by", detail: ok.length ? `${st.updatesKept} updates kept · ${ok.length} of ${st.sources.length} sources read` : "the first read runs shortly after a start" };
      }),
      sys("academy", "Market Academy writer", "Only after you start it: writes the course with the free NVIDIA models, unit by unit, and carries on after a restart — never a paid company by itself", () => {
        const j = academy.generator.status();
        const parts = academy.studio().parts;
        return { state: j.status === "running" || j.status === "waiting" ? "on" : j.status === "paused" && j.why !== "Paused by you." ? "attention" : "standing-by", detail: `${parts.ready} of ${parts.total} parts written${j.why ? ` · ${j.why}` : ""}` };
      }),
      sys("ai", "AI models (paid)", "Only when you press an AI button — your rule; every forecast above is arithmetic and costs nothing", () => ({ state: ai.guard.status().auto ? "on" : "click-only", detail: ai.guard.status().auto ? "allowed to run by itself" : "protected: nothing is spent without a click" })),
    ];
  };
  app.get("/api/admin/automation", requireAdmin, (req, res) => res.json({ ...supervisor.status(), systems: automationSystems() }));
  // The command screen ("Now"): every followed stock with its price and its calls for 5 and 15 minutes, the market's own
  // state, what every automatic system is doing and how today's checks have gone — one read, refreshed the moment any of
  // it changes (the live topics "now", "evidence", "horizon", "market", "automation"). Nothing of an account is in it.
  app.get(
    "/api/admin/market/now",
    requireAdmin,
    limiter(240, 60 * 1000),
    hWrap(async () => {
      /** @type {string[]} */ let symbols = [];
      try {
        symbols = horizon.watching();
      } catch (_) {
        symbols = [];
      }
      const board = await evidence.nowBoard(symbols);
      /** @type {Context | null} */ let ctx = null;
      try {
        ctx = /** @type {Context} */ (/** @type {unknown} */ (await market.context()));
      } catch (_) {
        ctx = null;
      }
      const gift = ctx && ctx.available ? (ctx.items || []).find((/** @type {{ id: string, available?: boolean }} */ x) => x.id === "gift" && x.available !== false) : null;
      const systems = automationSystems().map((s) => ({ id: s.id, name: s.name, state: s.state, detail: s.detail }));
      let forecaster = null;
      let early = null;
      try {
        forecaster = horizon.checkTotals();
        early = ahead.board().live || null;
      } catch (_) {
        forecaster = null;
      }
      return {
        ...board,
        mode: market.mode(),
        market: ctx && ctx.available ? { available: true, session: ctx.session, tide: ctx.tide ? { label: ctx.tide.label, score: ctx.tide.score, summary: ctx.tide.summary } : null, nifty: ctx.nifty, sensex: ctx.sensex || null, vix: ctx.vix, gift: gift ? { last: gift.last, changePct: gift.changePct } : null, breadth: ctx.breadth, sectors: (ctx.sectors || []).map((/** @type {{ name: string, changePct?: number }} */ s) => ({ name: s.name, changePct: s.changePct })) } : { available: false, reason: (ctx && ctx.reason) || "The market could not be read." },
        systems,
        checks: { forecaster, early },
      };
    })
  );
  // look now, instead of at the next minute
  app.post("/api/admin/automation/run", requireSuper, limiter(20, 10 * 60 * 1000), async (req, res) => {
    supervisor.tick().catch(() => {});
    await new Promise((r) => setTimeout(r, 150));
    res.json({ ...supervisor.status(), systems: automationSystems() });
  });

  /* ------------------------------------------------- 6 Dec 2026: critical alerts, warm start, readiness and metrics */
  // Critical alerts (server/critical.js, switch "criticalAlerts"): one numbered, kept list that every tab of a trader reads —
  // stop-loss hits, rejected orders, exits proposed, the day locked, loss limits, the guardians' danger notices, price alerts,
  // a missing Zerodha login. The hub only says "critical changed"; the page reads the list through its sign-in check.
  const critical = opts.critical || new CriticalAlerts({ docs: store.docs, now: opts.now, log: opts.log || console, flags, metrics, publish: () => live.publish("critical", "alert") });
  // the guardians' and the exit coach's popups (trading.notice): the ones that warn or alarm are kept
  /** @type {{ onNotice?: Function }} */ (trading).onNotice = (/** @type {Shape6} */ n) => {
    if (n && (n.level === "danger" || n.level === "warn")) critical.add({ ...(n.kind === "no-stop" ? { id: `no-stop:${n.entry.orderId}`, kind: "no-stop" } : { kind: "notice" }), level: n.level, title: n.title, body: n.text, symbol: n.symbol });
  };
  // what your own orders did, from here and from Kite alike, told to the phone (server/trade-notes.js); it sends nothing to Zerodha
  const tradeNotes = new TradeNotes({
    voice,
    send: (/** @type {string} */ text) => notifier.send(text, "trades"),
    wanted: () => notifier.on("trades") && notifier.reaches(),
    trades: () => withPriority("background", () => trading.trades()),
    rows: () => (liveBook.positions() || { net: [] }).net,
    capital: capitalNow,
    day: () => {
      const v = liveBook.view();
      return v.available && v.charges && v.charges.net !== null ? v.charges.net : null;
    },
    // a stop or an exit of the Risk Guardian's that Zerodha rejected: it says so itself, with what it does next
    toldElsewhere: (/** @type {{ tag?: string | null }} */ o) => isGuardians(String(o.tag || "")) && riskGuardian.settings().alerts.telegram !== false && notifier.on("risk"),
    docs: store.docs,
    now: opts.now,
    log: opts.log || console,
  });
  // Zerodha's order updates on the market socket: rejections and stop-loss fills (and, quieter, other fills)
  if (market.ticker && typeof market.ticker.on === "function") {
    market.ticker.on("text", (/** @type {{ type: string, data: Data }} */ m) => {
      if (!m || m.type !== "order" || !m.data) return;
      const open = flight && flight.slots ? [...flight.slots.values()].find((x) => x.symbol === m.data.tradingsymbol && (!m.data.product || x.product === m.data.product)) : null;
      const a = alertForOrder(m.data, open ? open.side : "");
      if (a) critical.add(a);
      tradeNotes.order(m.data); // your own orders, told to your phone
      sniper.noteOrder(m.data); // what a stop's fill cost against its trigger
      if (realFeedback) realFeedback.noteOrder(m.data);
    });
  }
  {
    const lockWas = trading.onLock;
    trading.onLock = (lock) => {
      critical.add({ id: `lock:${(lock && lock.at) || new Date((opts.now ? opts.now() : Date.now()) + 5.5 * 3600000).toISOString().slice(0, 10)}`, kind: "risk-lock", level: "danger", title: "The risk guard locked the day", body: `${(lock && lock.reason) || ""} New trades are refused until tomorrow; exits and cancels still work.` });
      return typeof lockWas === "function" ? lockWas(lock) : null;
    };
    // 27 Dec 2026: the Loss Shield's lock, in its own words (a critical alert on every open page, and the owner's phone)
    /** @type {{ onShield?: Function }} */ (trading).onShield = (/** @type {ShieldLockNowOut} */ lock) => {
      const until = lock && lock.kind === "week" ? "until Monday" : "until tomorrow";
      critical.add({ id: `shield:${(lock && lock.kind) || "day"}:${new Date((opts.now ? opts.now() : Date.now()) + 5.5 * 3600000).toISOString().slice(0, 10)}`, kind: "risk-lock", level: "danger", title: `The Loss Shield stopped new positions ${until}`, body: `${(lock && lock.reason) || ""} Closing what you hold still works, and each losing position is offered for closing in a popup.` });
      return notifier.send(voice.note({ icon: "🛡️", title: `Loss Shield: no new position ${until}`, text: `${(lock && lock.reason) || ""}\nExits and cancels still work.` }), "risk");
    };
    const discWas = trading.onDiscipline;
    trading.onDiscipline = (/** @type {Discipline} */ e) => {
      if (e) critical.add({ kind: e.level === "danger" ? "loss-limit" : "goal", level: e.level === "danger" ? "danger" : e.level === "success" ? "ok" : "warn", title: e.title, body: e.text });
      return typeof discWas === "function" ? discWas(e) : null;
    };
  }
  if (exitGuard && typeof exitGuard.on === "function") {
    exitGuard.on("proposal", (/** @type {ViewOut} */ v) => {
      if (!v) return;
      critical.add({ id: `xg:${v.id}`, kind: "exit-proposal", level: "warn", symbol: v.symbol, paper: v.mode === "paper", title: `${v.symbol}: the Exit Guard proposes closing`, body: `${(v.events && v.events[0] && v.events[0].text) || "A closing order is proposed."} Open Positions to approve or decline it.` });
      // 28 Dec 2026: a losing position offered for closing also reaches the phone, for when no page is being looked at
      if (v.kind === "protect" && v.mode !== "paper") Promise.resolve(notifier.send(voice.note({ icon: "🛡️", title: `${v.symbol}: close this losing position?`, text: `${(v.reasons || []).slice(0, 2).join(" ")}\nSign in to the desk to approve or decline; no order is sent without approval.` }), "risk")).catch(() => {});
    });
  }
  if (typeof market.fireAlert === "function") {
    const fireWas = market.fireAlert.bind(market);
    market.fireAlert = (/** @type {string} */ id, /** @type {number} */ last) => {
      const r = fireWas(id, last);
      if (r && r.first && r.alert) {
        const a = r.alert;
        critical.add({ id: `price:${id}:${a.firedAt || ""}`, kind: "price-alert", level: "warn", symbol: a.symbol, title: `${a.symbol}: price alert`, body: `${a.symbol} reached ₹${Number(last).toFixed(2)}, ${a.on === "vwap" ? `${a.dir} today's VWAP` : `${a.dir === "above" ? "at or above" : "at or below"} ₹${a.price}`}.${a.note ? ` ${String(a.note).slice(0, 200)}` : ""}` });
      }
      return r;
    };
  }
  app.get("/api/admin/alerts/critical", requireSuper, (req, res) => res.json({ ...critical.since(Number(req.query.after) || 0, Number(req.query.limit) || 100), seen: critical.seen(/** @type {Signed} */ (req).user.email), on: flags.on("criticalAlerts") }));
  app.post("/api/admin/alerts/critical/seen", requireSuper, limiter(240, 60 * 1000), (req, res) => res.json({ seen: critical.markSeen(/** @type {Signed} */ (req).user.email, Number(req.body?.seq) || 0) }));

  // The warm start (server/warmup.js, switch "warmup"): what every page needs first, before the server says it is ready; the steps
  // that need Zerodha wait for its login (the owner is told) and run the moment it completes; again before 9:15 every trading day.
  /** @type {Warming} */ (/** @type {unknown} */ (warmup)).flags = flags;
  /** @type {Warming} */ (/** @type {unknown} */ (warmup)).isTradingDay = (/** @type {string} */ d) => nseCalendar.isTradingDay(d);
  /** @type {Warming} */ (/** @type {unknown} */ (warmup)).kite = () => market.kiteState();
  /** @type {Warming} */ (/** @type {unknown} */ (warmup)).events = market.events || null;
  // the desk's own troubles (server/ops-watch.js), on the price alerts' timer: the bell, the phone, and e-mail when it is set up
  const opsWatch = opts.opsWatch || new OpsWatch({
    docs: store.docs,
    market,
    recorder,
    supervisor,
    dataDir,
    falling: () => bench.view().accuracy?.falling || null,
    answers: () => ({ all: metrics.counters.get("http.answers") || 0, bad: metrics.counters.get("http.failed") || 0 }),
    page: ADMIN_BASE,
    isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d),
    now: opts.now,
    log: opts.log || console,
    tell: /** @type {(x: unknown) => Promise<void>} */ (async (/** @type {OpsAlert} */ x) => {
      critical.add({ id: `ops:${x.id}:${x.at}`, kind: "ops", level: x.level, title: x.title, body: x.body, notify: !x.over });
      if (!notifier.on("ops")) return;
      await notifier.send(voice.note({ level: x.over ? "ok" : "warn", title: x.title, text: x.body }), "ops");
      // with the e-mail of the hour on, this is in it, at once: one mail, not two (server/mail-digest.js)
      if (!mailDigest.on() && mailer.configured() && !standby.on()) await mailer.send(/** @type {Parameters<typeof mailer.send>[0]} */ ({ to: SUPERADMIN_EMAIL, subject: `${BRAND.name}: ${x.title}`, text: x.body }));
    }),
  });
  const opsWatching = Array.isArray(alertWatch.beside) && opts.opsWatch !== false && !underTest;
  if (opsWatching) alertWatch.beside.push(() => opsWatch.look());
  // the pre-market lean, kept before each open and checked after each close (server/worldlean.js): it weighs nothing until it is proven
  const worldLean = opts.worldLean || new WorldLean({ forecast: () => market.marketForecast(), daily: (/** @type {string} */ id, /** @type {unknown} */ o) => market.indexDaily(id, /** @type {{ fromMs: number }} */ (o)), docs: store.docs, isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d), now: opts.now, log: opts.log || console });
  /** @type {{ leanRecord?: Function }} */ (market).leanRecord = () => worldLean.record();
  if (Array.isArray(alertWatch.beside) && opts.worldLean !== false && !underTest) alertWatch.beside.push(() => worldLean.look());
  // for the trader away from the screen (server/call-watch.js): a call that turned, a trigger touched, a position near its stop
  const callWatch = opts.callWatch || new CallWatch({
    docs: store.docs,
    isOpen: nseOpen,
    now: opts.now,
    log: opts.log || console,
    wanted: (/** @type {string} */ kind) => notifier.on(kind) && market.mode() === "kite" && notifier.reaches(),
    send: (/** @type {string} */ text, /** @type {string} */ kind) => notifier.send(text, kind),
    // the Watchlist's own calls, kept and refreshed at its own pace (one stock at a time) also while no page is open
    calls: /** @type {Args<typeof CallWatch>["calls"]} */ (/** @type {unknown} */ (() => withPriority("background", async () => {
      const list = market.watchlist().slice(0, 60);
      const { quotes } = list.length ? await market.quotes(list) : { quotes: {} };
      return Object.fromEntries(list.map((/** @type {string} */ s) => {
        watchboard._liveCall(s, /** @type {Parameters<typeof watchboard._liveCall>[1]} */ (/** @type {Record<string, unknown>} */ (quotes)[s]), list.length);
        return [s, watchboard._liveShown(s)];
      }));
    }))),
    prices: (/** @type {string} */ s, /** @type {number} */ since) => {
      const pts = market.ticker ? /** @type {[number, number][]} */ (/** @type {unknown} */ (market.ticker.recent(/** @type {number} */ (market._token(s))))).filter(([at]) => at >= since).map(([, p]) => p) : [];
      return pts.length ? { last: pts[pts.length - 1], high: Math.max(...pts), low: Math.min(...pts) } : null;
    },
    // the stop resting at Zerodha when there is one, else the Risk Guardian's own; the exit coach's while the Risk Guardian is off
    positions: /** @type {Args<typeof CallWatch>["positions"]} */ (/** @type {unknown} */ (() => {
      const rg = riskGuardian.state();
      if (rg.mode !== "off") return rg.positions.filter((p) => p.qty > 0).map((p) => ({ key: p.key, symbol: p.symbol, side: p.side, last: p.last, stop: (p.cover && p.cover.by !== "none" && p.cover.stop) || p.stop, risk: p.initialStop ? Math.abs(/** @type {number} */ (p.entry) - p.initialStop) : 0 }));
      return flight.board().positions.filter((p) => p.advice && /** @type {Advice} */ (p.advice).metrics).map((p) => ({ key: p.key, symbol: p.symbol, side: p.side, last: /** @type {Advice} */ (p.advice).metrics.last, stop: /** @type {Advice} */ (p.advice).stop, risk: Math.abs(p.avg - /** @type {Advice} */ (p.advice).stop) }));
    })),
  });
  // what such calls have measured, in the words every screen uses (market/standing.js); "calls" turns itself on only when that is proven
  const liveStanding = () => standing((/** @type {Trusted} */ (market).callTrust && /** @type {Trusted} */ (market).callTrust?.()) || CALL_RECORD);
  callWatch.callWord = () => liveStanding().text.replace(/^such calls (have )?/, "");
  notifier.callsProven = () => liveStanding().act;
  if (Array.isArray(alertWatch.beside) && opts.callWatch !== false && !underTest) alertWatch.beside.push(() => callWatch.look().catch(() => {}));
  pulse = new Pulse({
    docs: store.docs,
    voice,
    send: (text, kind, o) => notifier.send(text, kind, { ...o, retry: true }),
    focus: focusStocks,
    context: /** @type {Args<typeof Pulse>["context"]} */ (/** @type {unknown} */ (marketNow)),
    positions: async () => {
      const v = await bookNow();
      if (!v || !v.available) return null;
      const rows = (v.positions || []).filter((p) => p.quantity !== 0).map((p) => ({ symbol: p.symbol, side: p.quantity > 0 ? "long" : "short", qty: Math.abs(p.quantity), avg: p.average, last: p.last, pnl: p.pnl }));
      const net = v.charges && v.charges.net !== null;
      return { rows, day: net ? /** @type {{ net: number }} */ (v.charges).net : v.day ?? null, net: Boolean(net) };
    },
    setup: setupNow,
    picks: () => (daypicks.brief().watchBeforeOpen || []).map((/** @type {{ symbol: string }} */ x) => x.symbol),
    results: (day) => filings.meetings().filter((/** @type {{ date: string, results: boolean }} */ m) => m.date === day && m.results).map((/** @type {{ symbol: string }} */ m) => m.symbol),
    isTradingDay: (d) => nseCalendar.isTradingDay(d),
    isOpen: nseOpen,
    now: opts.now,
    log: opts.log || console,
  });
  filings.onNew = (items) => {
    social.filed(/** @type {any} */ (items), FILED_AS);
    return social.settings().alertMe ? /** @type {InstanceType<typeof Pulse>} */ (pulse).filed(items, FILED_AS) : null;
  };
  if (!opts.socialService) setImmediate(() => { try { social.filed(/** @type {any} */ (filings.recent()), FILED_AS, { quiet: true }); } catch (_) { /* a stand-in without its history */ } }); // the last days' filings, once
  if (Array.isArray(alertWatch.beside) && opts.pulse !== false && !underTest) alertWatch.beside.push(() => /** @type {InstanceType<typeof Pulse>} */ (pulse).look(), () => mailDigest.look());
  /** @type {Warming} */ (/** @type {unknown} */ (warmup)).alert = (/** @type {Told & { body?: string }} */ a) => {
    if (opsWatching && /^kite-login-premarket:/.test(String(a.id))) return; // said at 8:30, 8:50 and 9:10 by the watch above
    critical.add(a);
    Promise.resolve()
      .then(() => notifier.send(voice.note({ icon: "🔑", title: a.title, text: a.body }), "risk"))
      .catch(() => {});
  };
  // 1 Jan 2027: the rows name the stock `symbol`. It was read as Zerodha's `tradingsymbol`, so the held stocks were never warmed
  const positionSymbols = (/** @type {CopyOut} */ p) => [...new Set(((p && p.net) || []).filter((/** @type {CopyNetRow} */ x) => Number(x.quantity) !== 0 && x.exchange !== "NFO").map((/** @type {CopyNetRow} */ x) => x.symbol))];
  /** @type {Warming} */ (/** @type {unknown} */ (warmup)).steps = [
    {
      id: "kite-session",
      name: "Zerodha session",
      run: () => {
        const k = market.kiteState();
        return k.connected ? `connected${k.user ? ` as ${k.user}` : ""}` : k.configured ? "no session: a login is needed" : "Zerodha is not set up";
      },
    },
    { id: "instruments", name: "Instrument list", limitMs: 8000, run: () => withPriority("interactive", async () => `${(await market.instruments()).length} instruments`) },
    {
      id: "account",
      name: "Positions, orders and funds",
      needsKite: true,
      run: () =>
        withPriority("interactive", async () => {
          const [p, o] = await Promise.all([trading.positions(), trading.orders()]);
          await trading.funds().catch(() => null);
          /** @type {Warming} */ (/** @type {unknown} */ (warmup))._positions = positionSymbols(p);
          return `${/** @type {string[]} */ (/** @type {Warming} */ (/** @type {unknown} */ (warmup))._positions).length} open position${/** @type {string[]} */ (/** @type {Warming} */ (/** @type {unknown} */ (warmup))._positions).length === 1 ? "" : "s"}, ${(o || []).length} order${(o || []).length === 1 ? "" : "s"} today`;
        }),
    },
    {
      id: "quotes",
      name: "Quotes: positions, watchlist and indices",
      needsKite: true,
      run: () =>
        withPriority("interactive", async () => {
          const list = [...new Set([...(/** @type {Warming} */ (/** @type {unknown} */ (warmup))._positions || []), ...market.watchlist()])].slice(0, 100);
          if (!list.length) return "nothing to quote";
          const q = await market.quotes(list);
          return `${Object.keys((q && q.quotes) || {}).length} of ${list.length} quoted`;
        }),
    },
    {
      id: "context",
      name: "Market context (indices, VIX, sectors)",
      needsKite: true,
      run: () =>
        withPriority("interactive", async () => {
          const c = /** @type {Context} */ (/** @type {unknown} */ (await market.context()));
          return c && c.available ? `${(c.items || []).length} readings, ${(c.sectors || []).length} sectors` : (c && c.reason) || "not available";
        }),
    },
    {
      id: "screener",
      name: "Screener (NIFTY 500 daily candles)",
      needsKite: true,
      background: true,
      limitMs: 180000,
      run: () =>
        withPriority("background", async () => {
          const b = await market.screenerBoard(/** @type {Parameters<typeof market.screenerBoard>[0]} */ (/** @type {unknown} */ ({ index: "nifty500" })));
          return `${((b && b.rows) || []).length} stocks`;
        }),
    },
  ];
  // The warm tier (server/warmtier.js, switch "warmTier", OFF by default): the screener universe streamed and kept up to date tick by
  // tick, one numbered delta a second. Started when the switch is on and Zerodha is connected; stopped when the switch goes off.
  const warmTier = opts.warmTier || new WarmTier({ market, flags, metrics, now: opts.now, log: opts.log || console, isTradingDay: (/** @type {string} */ d) => nseCalendar.isTradingDay(d) });
  const warmTierFollow = () => {
    if (flags.on("warmTier") && market.mode() === "kite") warmTier.start().catch((err) => (opts.log || console).warn(`[warm tier] ${err && err.message ? err.message : err}`));
    else if (!flags.on("warmTier") && warmTier.state === "on") warmTier.stop();
  };
  flags.watch((/** @type {string} */ name) => name === "warmTier" && warmTierFollow());
  if (market.events && typeof market.events.on === "function") market.events.on("kite", () => setTimeout(warmTierFollow, 100));
  app.get("/api/admin/market/warm", requireAdmin, limiter(240, 60 * 1000), (req, res) => res.json(warmTier.snapshot()));
  app.get("/api/admin/market/warm/stream", requireAdmin, (req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    let off = () => {};
    const line = openSse(req, res, { onClose: /** @type {() => boolean} */ (/** @type {unknown} */ (() => off())) }); // a reader that stopped is ended once: it reconnects and catches up
    line.send("retry: 3000\n\n");
    const last = Number.parseInt(/** @type {string} */ (req.headers["last-event-id"] || req.query.last || "0"), 10) || 0;
    const missed = last ? warmTier.since(last) : null;
    const send = (/** @type {{ seq: number }} */ d) => line.send(`id: ${d.seq}\nevent: delta\ndata: ${JSON.stringify(d)}\n\n`);
    if (missed) missed.forEach(send);
    else line.send(`event: snapshot\ndata: ${JSON.stringify(warmTier.snapshot())}\n\n`);
    off = warmTier.watch(send);
    if (!line.open) off();
  });
  app.post("/api/admin/warmup/run", requireSuper, limiter(10, 10 * 60 * 1000), (req, res) => {
    warmup.run({ reason: "by hand" }).catch(() => {});
    res.json(warmup.status());
  });
  // readiness for pm2/nginx/monitors: as little as a probe needs (no names, no figures)
  const marks = require("./build-mark");
  const build = marks.buildMark(); // read once: the version this process started with; `site`: the last deploy that finished
  app.get("/api/ready", (req, res) => {
    const p = warmup.probe();
    res.status(p.ready ? 200 : 503).json({ ...p, build, site: marks.siteMark() });
  });
  // the read-only report for the owner's assistant (server/ops-report.js): its own key, one GET, nothing private in it
  const reportParts = (/** @type {{ secure: boolean, host: string }} */ how) => ({
    health: () => buildHealth(healthParts(), { ...how, owner: false }),
    process: () => metrics.snapshot(),
    forecaster: () => horizon.board(),
    bestForecast: () => bestcast.status(),
    liveUpdate: () => nowcast.status(),
    opening: () => openForecast.board().learning,
    setups: /** @type {Parameters<typeof opsReport.buildReport>[0]["setups"]} */ (/** @type {unknown} */ (() => (factory ? factory.view() : null))),
    setupLean: () => setup.record(),
    advice: () => require("./advice-report").adviceOf({ bench, gradeLab, daypicks, morningTen, sniper, shots: () => store.docs.read("market/shots.json", null), knowledge: () => scanner._knowledge(), scanner: () => scanner.leanRecord(), autopilot, news: () => newsBook.view(), newInfo: () => newInfo.view(), tape: () => recorder.study(), results: () => filings.resultsRecord() }),
    deepHistory: () => deepHistory.status(),
    longHistory: () => longHistory.status(),
    jobs: () => supervisor.status(),
    calendar: () => dayCal.health(),
    backup: () => clone.ops(), // last night's result, and nothing that says where the copies are
    // which records fill the memory: the market's own only, by name, count and size (30 Dec 2026)
    records: () => (typeof /** @type {Sized} */ (store.docs).sizes === "function" ? /** @type {Required<Sized>} */ (/** @type {unknown} */ (store.docs)).sizes().filter((/** @type {{ name: string }} */ x) => !/kundali|loan|expense|journal|own_|ct_|rg_|auth|user|robot_trades|exit_guard/.test(x.name)) : []),
    // the news hub's own sources (the ones it ships with, never one the owner typed): do their feeds answer, and how fast is a headline here
    news: () => {
      const h = social.health();
      return { ...h, sources: h.sources.filter((/** @type {{ known: boolean }} */ x) => x.known).map((/** @type {any} */ { id, known, ...x }) => x) };
    },
    deploy: () => deployRequest.status(deployRoot), // 30 Dec 2026: a build the server refuses was silent from here
    errors: () => opsReport.errorsOf(process.env.pm_err_log_path),
  });
  const opsReportNow = opsReport.keptReport((now, how) => opsReport.buildReport({ ...reportParts(how), improve: () => improver.view() }, now));
  improver.report = () => opsReport.buildReport(reportParts({ secure: true, host: "" }), opts.now ? opts.now() : Date.now()); // the same report, read by the server itself
  app.get("/api/ops/report", limiter(30, 60 * 1000), async (req, res) => {
    const ok = opsReport.checkKey(dataDir, req.get("authorization"));
    if (ok === "none") return res.status(404).json({ error: "not_found" });
    if (ok !== "yes") return res.status(401).json({ error: "unauthenticated" });
    res.set("Cache-Control", "no-store");
    res.json(await opsReportNow(opts.now ? opts.now() : Date.now(), { secure: isSecure(req), host: req.get("host") || "" }));
  });
  // Site health → Real-time: every number the rebuild is judged by (superadmins)
  app.get("/api/admin/metrics", requireSuper, limiter(240, 60 * 1000), (req, res) => {
    const mem = process.memoryUsage();
    res.json({
      at: new Date(opts.now ? opts.now() : Date.now()).toISOString(),
      uptimeS: Math.round(process.uptime()),
      memory: { rssMB: Math.round(mem.rss / 1048576), heapMB: Math.round(mem.heapUsed / 1048576), externalMB: Math.round(mem.external / 1048576) },
      cache: { accountHitPct: metrics.hitRatio("cache.account") },
      kite: governors().map((g) => g.snapshot()),
      live: live.status(),
      streams: { market: market.ticker && typeof market.ticker.status === "function" ? market.ticker.status() : null },
      warmup: warmup.status(),
      critical: critical.status(),
      idempotency: idempotency.status(),
      warmTier: warmTier.status(),
      flags: flags.list(),
      process: metrics.snapshot(),
    });
  });

  // The live channel (one connection per browser; see src/admin/live.js) and what the hub watches. A watcher's value is a cheap fingerprint of
  // the server's own state: when it changes, its topic is published and every page that shows it re-reads.
  app.get("/api/admin/live", requireAdmin, live.handler());
  app.get("/api/admin/live/status", requireSuper, (req, res) => res.json(live.status()));
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("market", () => {
    const k = market.kiteState();
    return [market.mode(), k.connected, k.user, k.expiresAt, k.answering, Boolean(market.ticker && market.ticker.isLive()), /** @type {{ looksClosed?: unknown }} */ (market).looksClosed || ""];
  });
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("trading", () => {
    const s = trading.status();
    // 29 Dec 2026: the newest order update itself, not how many are kept: the list stops at 20, and after the day's 20th no page was told
    return [s.enabled, s.changedAt, s.riskLock, (s.updates || [])[0] || null, s.connected, s.streaming, s.limits];
  });
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("paper", () => {
    const s = paper.status();
    return [s.auto, s.autoSince, s.tested && s.tested.total];
  });
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("research", () => {
    const s = researchAuto.status();
    return [s.enabled, s.withAi, s.lastRuns, (s.history || []).map((/** @type {{ at?: unknown, startedAt?: unknown, id?: unknown, finishedAt?: unknown }} */ h) => h.at || h.startedAt || h.finishedAt)];
  });
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("alerts", () => market.alerts());
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("robot", () => {
    /** @type {Partial<NonNullable<typeof robot.s>>} */ const st = robot.s || {};
    /** @type {Partial<NonNullable<typeof robot.rec>>} */ const rec = robot.rec || {};
    return [robot.settings && robot.settings().on, (st.open || []).map((/** @type {{ symbol: string, qty: number }} */ p) => `${p.symbol}:${p.qty}`), (st.log || [])[0] || null, Object.keys(rec.trades || {}).length, (rec.decisions || []).slice(-1)[0] || null, /** @type {{ learned?: unknown }} */ (st).learned];
  });
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("horizon", () => horizon.fingerprint());
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("ahead", () => ahead.fingerprint());
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("evidence", () => evidence.fingerprint());
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("automation", () => {
    const st = supervisor.status();
    return [st.running && st.running.id, st.behind, st.events[0] && st.events[0].at, st.duties.map((/** @type {StatusDuty} */ d) => d.state)];
  });
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("data", () => [recorder.fingerprint(), vault.fingerprint()]);
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("accounts", () => accounts.fingerprint());
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("open", () => openForecast.fingerprint());
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("expiry", () => expiryCal.fingerprint());
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("daycal", () => dayCal.fingerprint());
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("autopilot", () => autopilot.fingerprint());
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("core", () => [tradeCore.fingerprint(), tradeDecider.fingerprint()]);
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("news", () => [deskNews.fingerprint(), filings.fingerprint()]);
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("exitguard", () => exitGuard.fingerprint());
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("riskguardian", () => riskGuardian.fingerprint());
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("ai", () => [ai.master ? ai.master.status() : null, ai.guard.status(), ai.status(), needGate.fingerprint()]);
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("social", () => (market.social && typeof /** @type {Stated} */ (market.social).status === "function" ? (({ items, sources, on, failing, aiAt }) => [items, sources, on, failing, aiAt])(/** @type {any} */ (market.social).status()) : null));
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("learning", () => learning.fingerprint());
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("academy", () => academy.fingerprint());
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("daypicks", () => daypicks.fingerprint());
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("system", () => [whatsapp ? whatsapp.status() : null, notifier.status()]);
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("holidays", () => nseHolidays.fingerprint());
  /** @type {Watching} */ (/** @type {unknown} */ (live)).watch("health", () => [market.mode(), trading.status().enabled, trading.status().riskLock, alertWatch ? alertWatch.status() : null, ai.configured(), horizon.fingerprint()]);
  if (opts.liveWatch !== false) live.start();

  const healthParts = () => ({ now: opts.now, dailyCheck, docs, dataDir, memory, trainGuard, supervisor, recorder, vault, clone, horizon, openForecast, autopilot, robot, scanner, market, ai, trading, riskGuardian, analysis, paper, researchAuto, notifier, alertWatch, whatsapp, holidays, nseHolidays, exchangeClock, filings, delivery, setup, googleConfigured: () => credentials().source !== "none" });
  app.get("/api/admin/health", requireAdmin, limiter(60, 60 * 1000), async (req, res) => {
    try {
      res.json(await buildHealth(healthParts(), { secure: isSecure(req), host: req.get("host") || "", owner: /** @type {Signed} */ (req).user.role === "superadmin" }));
    } catch (err) {
      res.status(500).json({ error: "health_failed", message: err.message });
    }
  });

  // Which build of the site is live (28 Nov 2026): an open private page asks every few minutes and reloads to a new one
  // (src/admin/FreshBuild.jsx). The build is the time the private shell was written by the last "npm run build".
  const buildOf = () => {
    try {
      return String(Math.round(fs.statSync(path.join(buildDir, "admin.html")).mtimeMs));
    } catch (_) {
      return "";
    }
  };
  app.get("/api/admin/build", requireAdmin, (req, res) => res.json({ build: buildOf(), ...(standby.on() ? { standby: standby.why() } : {}) }));

  app.use("/api", (req, res) => res.status(404).json({ error: "not_found" }));

  /* --------------------------------------------- the built site, if any */
  const indexFile = path.join(buildDir, "index.html");
  if (fs.existsSync(indexFile)) {
    // host-config files that ship inside build/ are for Netlify/Cloudflare, not visitors; and the private area's shell is
    // only ever served at the private area's own address, never by its file name
    app.use((req, res, next) => {
      let name = req.path; // as the file server will read it: "%2E" and the like decoded
      try {
        name = decodeURIComponent(req.path);
      } catch (_) {
        /* a malformed address names no file */
      }
      return ["/_headers", "/_redirects", "/admin.html"].includes(name.toLowerCase()) ? res.status(404).end() : next();
    });
    // (6 Dec 2026, speed v1) the build's ready-compressed copies (.gz beside each script and stylesheet, written by
    // scripts/precompress.js) for a browser that accepts them, when this app serves the site's files itself. nginx usually
    // serves /static/ (and sends the same copies through gzip_static); without either, a phone on a slow line could wait
    // past the browser's two-minute limit for the private area's scripts and see a blank page.
    const staticRoot = path.join(buildDir, "static");
    const ZIPPED = /\.(?:js|css|svg|json|txt)$/i;
    app.use("/static", (req, res, next) => {
      if ((req.method !== "GET" && req.method !== "HEAD") || !/\bgzip\b/i.test(String(req.headers["accept-encoding"] || ""))) return next();
      let rel = "";
      try {
        rel = decodeURIComponent(req.path);
      } catch (_) {
        return next();
      }
      const file = path.resolve(staticRoot, `.${rel}`);
      if (!file.startsWith(staticRoot + path.sep) || !ZIPPED.test(file)) return next();
      fs.stat(`${file}.gz`, (err, st) => {
        if (err || !st.isFile()) return next();
        res.type(path.extname(file));
        res.set({ "Content-Encoding": "gzip", Vary: "Accept-Encoding", "Content-Length": String(st.size), "Cache-Control": "public, max-age=31536000, immutable" });
        if (req.method === "HEAD") return res.end();
        const stream = fs.createReadStream(`${file}.gz`);
        stream.on("error", () => res.destroy());
        return stream.pipe(res);
      });
    });
    app.use(
      express.static(buildDir, {
        index: false,
        setHeaders(/** @type {Response2} */ res, /** @type {string} */ file) {
          const hashed = file.includes(`${path.sep}static${path.sep}`);
          res.set("Cache-Control", hashed ? "public, max-age=31536000, immutable" : "public, max-age=3600");
          // 7 Dec 2026: a page, the live connection's worker and the app manifest have fixed names, so a browser must ask
          // again each time (a quick "not changed" when nothing did) — an hour-old copy could name scripts a deploy removed
          if (!hashed && /(?:\.html|[\\/]live-worker\.js|[\\/]manifest\.json)$/i.test(file)) res.set("Cache-Control", "no-cache");
          // The static-file library is older than the AVIF format and would send such a file as a
          // nameless download — which a browser told not to guess types (nosniff, above) may refuse
          // to draw as a picture.
          if (/\.avif$/i.test(file)) res.set("Content-Type", "image/avif");
        },
      })
    );
    // the private area gets a bare shell (see scripts/prerender.js); any other
    // path is the single-page app, which sends unknown URLs to "/"
    const adminFile = path.join(buildDir, "admin.html");
    // Each private-area address carries its own link preview (server/previews.js): WhatsApp,
    // Telegram, Slack, X, LinkedIn and iMessage read the HTML without running it, so the page's title,
    // description and picture are written into the shell here. The shell is read once and again only
    // when a new build replaces it. The headers set above (no-store, noindex, no framing) still apply.
    let shell = { mtime: 0, html: "" };
    const shellHtml = () => {
      const m = fs.statSync(adminFile).mtimeMs;
      if (m !== shell.mtime) shell = { mtime: m, html: fs.readFileSync(adminFile, "utf8") };
      return shell.html;
    };
    // the address the preview points at: the configured public origin, else this request's host
    // (https unless it is a development machine, since nginx may hand us plain http)
    const previewOrigin = (/** @type {Req} */ req) => {
      if (env.PUBLIC_ORIGIN) return String(env.PUBLIC_ORIGIN).replace(/\/$/, "");
      const host = String(req.get("host") || "").replace(/[^A-Za-z0-9.:[\]-]/g, "").slice(0, 255);
      if (!host) return "https://vinaytiwari.org";
      return `${req.protocol === "https" || !isLocalHost(host) ? "https" : "http"}://${host}`;
    };
    app.get("*", (req, res) => {
      if (!isAdminPath(req.path) || !fs.existsSync(adminFile)) return res.sendFile(indexFile);
      // the first private page a browser opens after a deploy: it is told to clear its cached files, so no old script,
      // style or picture can mix with the new page (once per build per browser: a cookie remembers the build it has)
      const build = buildOf();
      const had = (/(?:^|;\s*)vdesk_build=([0-9]+)/.exec(String(req.headers.cookie || "")) || [])[1] || "";
      if (build && had !== build) {
        res.set("Clear-Site-Data", '"cache"');
        res.cookie("vdesk_build", build, { path: ADMIN_BASE, httpOnly: true, sameSite: "lax", secure: isSecure(req), maxAge: 365 * 86400000 });
      }
      try {
        const html = injectPreview(shellHtml(), previewTags(previewFor(req.path, req.query), previewOrigin(req)));
        res.type("html").send(html);
      } catch (_) {
        res.sendFile(adminFile); // a preview is a convenience: the page itself must always open
      }
    });
  } else {
    app.get("/", (req, res) =>
      res.type("text").send("API is running. The site has not been built yet — run `npm run build`, or use `npm start` for development.")
    );
  }

  // JSON errors from the body parser etc.
  // eslint-disable-next-line no-unused-vars
  app.use((/** @type {Error & { status?: number, statusCode?: number, type?: string, code?: string }} */ err, /** @type {Req} */ req, /** @type {Response2} */ res, /** @type {NextFunction} */ next) => {
    const status = err.status || 500;
    if (status >= 500) console.error("[server]", err);
    res.status(status).json({ error: status === 400 ? "bad_request" : "server_error", message: status === 400 ? "Bad request." : "Something went wrong." });
  });

  return {
    app,
    shield,
    store,
    holidays,
    learning,
    academy,
    nseHolidays,
    exchangeClock,
    market,
    ai,
    tradeSetup: setup,
    trading,
    scanner,
    setupLab,
    daypicks,
    morningTen,
    openForecast,
    horizon,
    ahead,
    evidence,
    expiryCal,
    kundali,
    expenses,
    loans,
    loanIntake,
    live,
    supervisor,
    dailyCheck,
    recorder,
    optionRecorder,
    vault,
    clone,
    accounts,
    prefs,
    autopilot,
    tradeCore,
    needGate,
    tradeDecider,
    filings,
    deskNews,
    exitGuard,
    callWatch,
    notifier,
    worldLean,
    riskGuardian,
    rgCalibrator,
    sniper,
    factory,
    deepHistory,
    chatTrade,
    flight,
    tradingLease,
    flags,
    warmup,
    critical,
    idempotency,
    warmTier,
    get setupToken() {
      return setupToken;
    },
  };
}

module.exports = {
  budget,
  logSafe, isSlow, createApp, isLocalHost };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {Req & { user: NonNullable<Req["user"]> & { owner?: boolean, id?: string }, trading: InstanceType<typeof import("./trading/service").TradingService> }} Signed a request past requireAdmin (and requireTrader) */
/** @typedef {InstanceType<typeof import("./ahead").Ahead>} Ahead2 */
/** @typedef {InstanceType<typeof import("./bestcast").Bestcast>} Bestcast2 */
/** @typedef {InstanceType<typeof import("./consensus").Consensus>} Consensus2 */
/** @typedef {InstanceType<typeof import("./daypicks").DayPicks>} DayPicks2 */
/** @typedef {InstanceType<typeof import("./evidence").Evidence>} Evidence2 */
/** @typedef {InstanceType<typeof import("./filings").Filings>} Filings2 */
/** @typedef {InstanceType<typeof import("./horizon").Horizon>} Horizon2 */
/** @typedef {InstanceType<typeof import("./index-history").IndexHistory>} IndexHistory2 */
/** @typedef {InstanceType<typeof import("./market/delivery").DeliveryStore>} DeliveryStore2 */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService2 */
/** @typedef {InstanceType<typeof import("./setupfactory").SetupFactory>} SetupFactory2 */
/** @typedef {InstanceType<typeof import("./sniper").Sniper>} Sniper2 */
/** @typedef {InstanceType<typeof import("./whatsapp").WhatsAppService>} WhatsAppService2 */
/** @typedef {import("./evidence").BoardTechnique} BoardTechnique */
/** @typedef {import("./learning/service").StatusSource} StatusSource */
/** @typedef {import("./market/standing").StandingOut} StandingOut */
/** @typedef {import("./market/tradecore").PlanOfOut} PlanOfOut */
/** @typedef {import("./social/extract").EnrichOut} EnrichOut */
/** @typedef {import("./supervisor").StatusDuty} StatusDuty */
/** @typedef {import("./tradecore").CardOut} CardOut */
/** @typedef {import("./trading/exitguard").View} ViewOut */
/** @typedef {import("./trading/journal").DaysDay} DaysDay */
/** @typedef {import("./trading/journal").Trip} Trip */
/** @typedef {import("./trading/readcache").CopyNetRow} CopyNetRow */
/** @typedef {import("./trading/readcache").CopyOut} CopyOut */
/** @typedef {import("./trading/service").ShieldLockNowOut} ShieldLockNowOut */
/** @typedef {import("./types/http").Handler} Handler */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {import("./types/http").Req} Req */
/** @typedef {import("./watchboard").LastOfOut} LastOfOut */
/** @typedef {import("express").NextFunction} NextFunction */
/** @typedef {import("express").Response} Response2 */
/** @typedef {{ clone?: InstanceType<typeof CloneService>, driveFetch?: typeof fetch, academy?: InstanceType<typeof import("./academy/service").AcademyService>, academyGapMs?: number, academyResume?: boolean, academySleep?: (ms: number) => Promise<unknown>, accounts?: InstanceType<typeof import("./accounts").Accounts>, ahead?: InstanceType<typeof import("./ahead").Ahead>, ai?: InstanceType<typeof import("./ai/service").AiService>, aiFetch?: () => Promise<void>, aiGuard?: boolean, aiMaster?: boolean, alertWatch?: boolean, alertWatchService?: InstanceType<typeof import("./alert-watch").AlertWatch>, allowDemo?: boolean, analysis?: InstanceType<typeof import("./analysis/service").DayAnalysis>, analysisAuto?: boolean, authNow?: () => number, autoSwitch?: boolean, autopilot?: InstanceType<typeof import("./autopilot").Autopilot>, autopilotWatch?: boolean, benchService?: InstanceType<typeof import("./bench").Bench>, benchWide?: boolean, bestcast?: InstanceType<typeof import("./bestcast").Bestcast>, buildDir?: string, pulse?: boolean, callWatch?: InstanceType<typeof import("./call-watch").CallWatch> | false, callcardService?: InstanceType<typeof import("./callcard").CallCards>, captcha?: boolean | InstanceType<typeof import("./captcha").Captcha>, chatTrade?: InstanceType<typeof import("./chattrade/engine").ChatTrade>, chatTradeClient?: object, chatTradeFetch?: typeof fetch, chatTradeWatch?: boolean, consensus?: InstanceType<typeof import("./consensus").Consensus>, critical?: InstanceType<typeof import("./critical").CriticalAlerts>, daily500Service?: InstanceType<typeof import("./longhistory").LongHistory>, dailyCheck?: InstanceType<typeof import("./dailycheck").DailyCheck>, dataDir?: string, daypicks?: InstanceType<typeof import("./daypicks").DayPicks>, daypicksGapMs?: number, daypicksWatch?: boolean, daypicksWide?: boolean, deepHistoryService?: InstanceType<typeof import("./deephistory").DeepHistory>, delivery?: InstanceType<typeof import("./market/delivery").DeliveryStore>, deliveryFetch?: typeof fetch, deliveryWatch?: boolean, deployRoot?: string, deskNews?: InstanceType<typeof import("./desknews").DeskNews>, disciplineWatch?: boolean, disciplineWatchService?: InstanceType<typeof import("./discipline-watch").DisciplineWatch>, docs?: InstanceType<typeof import("./docs").FileDocs>, env?: Record<string, string | undefined>, evidence?: InstanceType<typeof import("./evidence").Evidence>, evidenceAsk?: (req: any) => Promise<any>, exchangeClock?: InstanceType<typeof import("./clock").ExchangeClock>, exitGuard?: InstanceType<typeof import("./trading/exitguard").ExitGuard>, expenses?: InstanceType<typeof import("./expenses").Expenses>, expiryCalendar?: InstanceType<typeof import("./expiry").ExpiryCalendar>, expiryFetch?: typeof fetch, expiryWatch?: boolean, filings?: InstanceType<typeof import("./filings").Filings>, dayCalendarFetch?: typeof fetch, filingsFetch?: typeof fetch, filingsWatch?: boolean, flags?: InstanceType<typeof import("./flags").Flags>, flightDeck?: InstanceType<typeof import("./flight").FlightDeck>, flightWatch?: boolean, globalFeed?: InstanceType<typeof import("./market/global").GlobalFeed>, globalFetch?: typeof fetch, google?: typeof defaultGoogle, gradeLab?: InstanceType<typeof import("./gradelab").GradeLab>, holidayFetch?: typeof fetch, holidays?: InstanceType<typeof import("./holidays/service").HolidayService>, horizon?: InstanceType<typeof import("./horizon").Horizon>, horizonWatch?: boolean, hours?: boolean, idempotency?: InstanceType<typeof import("./idempotency").Idempotency>, indexFetch?: typeof fetch, indexHistory?: InstanceType<typeof import("./index-history").IndexHistory>, indexWatch?: boolean, journalCapture?: boolean, journalCaptureService?: InstanceType<typeof import("./journal-capture").JournalCapture>, kundali?: InstanceType<typeof import("./kundali").Kundali>, learn?: InstanceType<typeof import("./learn").LearnWatch>, learnWatch?: boolean, learning?: InstanceType<typeof import("./learning/service").LearningService>, learningFetch?: typeof fetch, learningWatch?: boolean, liveBook?: boolean, liveBookService?: InstanceType<typeof import("./trading/livebook").LiveBook>, liveDocs?: boolean, liveHub?: InstanceType<typeof import("./live").LiveHub>, liveWatch?: boolean, loanDesk?: InstanceType<typeof import("./ai/loandesk").LoanDesk>, loanIntake?: InstanceType<typeof import("./loan-intake").LoanIntake>, loanWatch?: boolean, loans?: InstanceType<typeof import("./loans").Loans>, log?: Log, longHistoryService?: InstanceType<typeof import("./longhistory").LongHistory>, mailTransport?: Function, mailer?: InstanceType<typeof import("./mailer").Mailer>, market?: InstanceType<typeof import("./market/service").MarketService>, marketFetch?: (url: string, init?: Init) => Promise<FetchImpl>, marketGaps?: { quote: number, historical: number, other: number }, marketWs?: Function | null, membersService?: InstanceType<typeof import("./members").Members>, memory?: InstanceType<typeof import("./memory").MemoryGovernor>, memoryWatch?: boolean, metricsLoop?: boolean, morning?: InstanceType<typeof import("./morning").Morning>, morningAi?: InstanceType<typeof import("./morning-ai").MorningAI>, morningAiWatch?: boolean, morningTenService?: InstanceType<typeof import("./morningten").MorningTen>, morningWatch?: boolean, needGate?: InstanceType<typeof import("./ai/need").NeedGate>, newsFetch?: typeof fetch, notifier?: InstanceType<typeof import("./notify").Notifier>, notifyFetch?: typeof fetch, now?: () => number, nowcast?: InstanceType<typeof import("./nowcast").Nowcast>, nseHolidays?: InstanceType<typeof import("./holidays/nse-service").NseHolidayService>, oiStudy?: InstanceType<typeof import("./oistudy").OiStudy>, openForecast?: InstanceType<typeof import("./open-forecast").OpenForecast>, openForecastWatch?: boolean, opsWatch?: InstanceType<typeof import("./ops-watch").OpsWatch> | false, optionRecorder?: InstanceType<typeof import("./optrecorder").OptionRecorder>, paper?: InstanceType<typeof import("./paper/service").PaperService>, paperAuto?: boolean, picksWatch?: boolean, prefs?: InstanceType<typeof import("./prefs").Prefs>, rateLimit?: boolean, realFeedback?: InstanceType<typeof import("./realfeedback").RealFeedback>, recorder?: InstanceType<typeof import("./recorder").Recorder>, recorderWatch?: boolean, researchAuto?: boolean, rgCalibrator?: InstanceType<typeof import("./riskguardian/calibrate").Calibrator>, riskGuardian?: InstanceType<typeof import("./riskguardian/engine").RiskGuardian>, riskGuardianWatch?: boolean, robot?: InstanceType<typeof import("./robot/service").PaperRobot>, robotAuto?: boolean, robotGapMs?: number, scanner?: boolean, scannerService?: InstanceType<typeof import("./scanner").Scanner>, screenerIndex?: string, setup?: InstanceType<typeof import("./setup").TradeSetup>, setupFactory?: InstanceType<typeof import("./setupfactory").SetupFactory>, setupFetch?: typeof fetch, setupLab?: boolean, setupLabService?: InstanceType<typeof import("./setuplab").SetupLab>, setupWatch?: boolean, shield?: boolean, shieldLag?: () => number, sniper?: InstanceType<typeof import("./sniper").Sniper>, sniperWatch?: boolean, socialFetch?: typeof fetch, socialService?: InstanceType<typeof import("./social/service").SocialService>, socialWatch?: boolean, socialWatchService?: InstanceType<typeof import("./social-watch").SocialWatch>, supervisor?: InstanceType<typeof import("./supervisor").Supervisor>, supervisorGraceMs?: number, supervisorWatch?: boolean, surveillance?: InstanceType<typeof import("./market/surveillance").Surveillance>, tenWatch?: boolean, tickerOptions?: { retryMs: number, idleMs: number }, topPicks?: InstanceType<typeof import("./picks").TopPicks>, tradeCore?: InstanceType<typeof import("./tradecore").TradeCore>, tradeCoreWatch?: boolean, tradeDecider?: InstanceType<typeof import("./ai/tradedecision").TradeDecider>, trading?: InstanceType<typeof import("./trading/service").TradingService>, tradingFetch?: (url: string, init?: Init) => Promise<FetchImpl>, tradingLease?: InstanceType<typeof import("./trading/lease").TradingLease>, tradingSweep?: boolean, trainGuard?: InstanceType<typeof import("./train-guard").TrainGuard> | null, usageService?: InstanceType<typeof import("./usage").Usage>, vault?: InstanceType<typeof import("./vault").Vault>, warmTier?: InstanceType<typeof import("./warmtier").WarmTier>, warmup?: InstanceType<typeof import("./warmup").Warmup>, whatsapp?: InstanceType<typeof import("./whatsapp").WhatsAppService>, whatsappAuto?: boolean, whatsappFetch?: typeof fetch, wideHistoryService?: InstanceType<typeof import("./widehistory").WideHistory>, workApart?: boolean, worldLean?: InstanceType<typeof import("./worldlean").WorldLean> | false }} Opts */
/** @typedef {{ method?: string, headers: Record<string, string>, body?: string, signal: AbortSignal }} Init */
/** @typedef {{ ok: boolean, status: number, json: () => Promise<{ status: string, data?: object[] | object, message?: string, error_type?: string }>, text: () => Promise<string> }} FetchImpl */
/** @typedef {{ email: string, addedBy?: string, addedAt?: string, role?: string, madeSuperBy?: string, madeSuperAt?: string }} Shape */
/** @typedef {{ ok?: boolean, file?: string, method?: string, by?: string, known?: boolean, what?: string }} Extra */
/** @typedef {{ id: string, type: string, sourceId: string, sourceLabel: string, title: string, link: string, text: string, author: string, at: string, seenAt: string, metrics: Metrics | null, rules: EnrichOut, dup?: string, hub?: boolean }} Item */
/** @typedef {{ last: number, bid: number | null, ask: number | null, unit: number, rsi1: number, peak: Peak | null, pnl?: number, gainPct?: number, trough?: Peak, givebackPct?: number | null, minutesIn?: number, minutesToSquareOff?: number, vwap?: number, vsVwapPct?: number, move3Pct?: number, book?: Book | null, pulse?: Pulse | null }} Metrics */
/** @typedef {{ price: number, at: number, clock: string, gainPct: number, pnl: number }} Peak */
/** @typedef {{ pressure: number, label: string, buyersPct: number, delta60: undefined, lean: string, wall: null, spread: number }} Book */
/** @typedef {{ score: number, lean: string, low: number, high: number }} Pulse */
/** @typedef {{ id: string, at: number, exchange: string, symbol: string, side: string, product: string, type: string, qty: number, limit: number | null, trigger: number | null, shown: number | null, last: number | null, opens: boolean }} Shape2 */
/** @typedef {{ exchange: string, symbol: string, side: string, product: string, quantity: number, type: string, price: number | null, trigger: number | null, refPrice: number | null }} Order */
/** @typedef {{ id: string, name: string, what: string, proof: string, why: string }} CoreRow */
/** @typedef {{ volumePace: number, rangeUsedPct: number, vsVwapPct: number, changePct: number, gapPct: number, usualPct: number, rsi5: number | null, marketLean: number, dailyTrend: string, rr: number, spreadR: number | null, chaseR: number }} Facts */
/** @typedef {{ target: number, stop: number, neither: number, need: number, costRs: number, setup: string | null }} Odds */
/** @typedef {{ qty: number, value: number, riskRs: number, charges: number, atTarget: number, atStop: number, rrAfterCosts: number, capital: number, capitalFrom: string, riskPct: number }} Size */
/** @typedef {{ minsToSquareOff: number, squareOffClock: string, minsToCutoff: number, bucket: string }} Clock */
/** @typedef {{ setup: string | null, grade: string | null, gradesNote: string, settled: number, own: string }} RecordT */
/** @typedef {{ symbol: string, exchange: string, side: string, product: string, type: string, quantity: number, price: number, tick: number, plan: Plan, proven: boolean, note: string }} Ticket */
/** @typedef {{ stop: number, target: number, risk: number, source: string }} Plan */
/** @typedef {{ id: string, main: string, weekday: string, fromList: boolean, listedTo: null, next: Next, nextMonthly: Next, rows: Next[] }} Shape4 */
/** @typedef {{ exchange: string, date: string, day: string, kind: string, what: string, indices: string[], stocks: number, status: string, nominal: string, moved: boolean, why: string, uncertain: boolean, past: boolean, daysLeft: number }} Next */
/** @typedef {{ id: string, name: string, what: string, quietOnly?: boolean, due: () => string, run: () => Promise<unknown>, every?: number, patched?: boolean, maxMs?: number, light?: boolean }} Shape5 */
/** @typedef {{ level: string, title: string, text: string, symbol: string, at: string, kind?: string, entry: Entry, seq: number, placed?: { orderId: string, entryId: string, quantity: number } }} Shape6 */
/** @typedef {{ orderId: string, exchange: string, symbol: string, side: string, product: string, quantity: number, of: number, stop: number | null, from: string, named: boolean, auto?: boolean }} Entry */
/** @typedef {{ order_id: string, parent_order_id?: null, status: string, status_message?: string, variety?: string, exchange?: string, tradingsymbol: string, instrument_token?: number, transaction_type: string, order_type?: string, product?: string, validity?: string, quantity: number, pending_quantity?: number, filled_quantity?: number, cancelled_quantity?: number, price?: number, trigger_price?: number, average_price?: number, tag?: string, order_timestamp?: string, placed_by?: string, market_protection?: string }} Data */
/** @typedef {NonNullable<ReturnType<typeof createApp>>} CreateAppOut */
/** @typedef {{ email: string, emailVerified: boolean, name: string, picture: string, nonce: string }} Profile */
/** @typedef {{ id: string, name: string, schedule: string, state: string, detail: string }} SysResult */
/** @typedef {InstanceType<typeof import("./market/service").MarketService> & { global: InstanceType<typeof import("./market/global").GlobalFeed>, social?: object }} MarketPlus the market service with the overseas feed this file hangs on it */
/** @typedef {InstanceType<typeof import("./trading/service").TradingService> & { isTradingDay?: (d: string) => boolean, onJournalImport?: () => Promise<void>, onJournalMatch?: (days: string[]) => Promise<void>, onDiscipline?: (e: Discipline) => unknown, liveBook?: object }} TradingPlus */
/** @typedef {{ at: number, ask: Promise<[any, any]> }} AccountRead funds and positions, as Zerodha returns them */
/** @typedef {{ symbol: string, quantity: number, product: string, average?: number, pnl?: number }} Held */
/** @typedef {{ id: string, rows?: { date: string, kind: string }[] }} ExchangeRows */
/** @typedef {typeof import("./analysis/retro-days") & { stockHistory: Function, recordsBySymbol: Function, dayTypeStats: Function }} RetroDays */
/** @typedef {{ picture?: string, emailVerifiedAt?: string, lastLogin?: string | null, passwordHash?: string, googleAt?: string, fails?: { until: number }, sessionVer?: number, name?: string }} UserRec one person's record in the store */
/** @typedef {{ date: string, score?: number | null, summary?: { net?: number, grossProfit?: number, grossLoss?: number, charges?: { total?: number }, trades?: number, wins?: number } }} Report a day's trade analysis */
/** @typedef {InstanceType<typeof import("./analysis/service").DayAnalysis> & { onReport?: (d: Report) => unknown }} AnalysisPlus */
/** @typedef {{ level: string, title: string, text: string }} Discipline */
/** @typedef {import("./email-auth").Id} Id */
/** @template {abstract new (...args: any) => any} T @typedef {NonNullable<ConstructorParameters<T>[0]>} Args what a class is built from */
/** @typedef {{ heavyHold?: (t: number) => unknown }} Held2 */
/** @typedef {{ deskEvidence?: Function, deskSetup?: Function, deskSetupFor?: Function, deskConsensus?: Function, deskDelivery?: Function, deskDossier?: Function }} Desked what the desks hang on the AI service */
/** @typedef {Record<string, { clear?: Function }>} Clearable */
/** @typedef {{ callTrust?: () => any }} Trusted the live track record, where the market service has one */
/** @typedef {{ net?: number, grossProfit?: number, grossLoss?: number, charges?: { total?: number }, trades?: number }} DaySum */
/** @typedef {{ date: string, score?: number | null, summary?: DaySum }} Saved a saved day of Trade Analysis */
/** @typedef {object[]} Movers */
/** @typedef {{ date: string, net: number, trips?: { intraday?: boolean, exchange: string, net: number }[] }} Booked */
/** @typedef {{ level?: string, text?: string }} Warned */
/** @typedef {{ barOf?: (symbol: string) => unknown }} Barred */
/** @typedef {{ id: string, kind: string, level: string, symbol?: string, title: string, text: string, paper?: boolean, phone?: boolean }} Told an alert from the sniper or the factory */
/** @typedef {{ quotes: (keys: string[]) => Promise<object> }} Quoter */
/** @typedef {{ cardId: string, symbol: string, simulated?: boolean, text: string }} Trouble a Chat Trade position left without its stop */
/** @typedef {{ downloadHold?: (t: number) => string }} Holding */
/** @typedef {{ proven?: boolean }} Proven */
/** @typedef {{ works: string, luck: string, opposite: string, unknown: string }} Verdicts */
/** @typedef {{ name: string, verdict: string }} Check */
/** @typedef {{ checks?: number, sessions?: number, skill?: number, learnedLeads?: boolean, days?: number, proven?: boolean }} Scored a forecast's own record */
/** @typedef {{ watch: (topic: string, read: () => unknown) => void }} Watching the live hub as this file uses it: what is read is compared as JSON */
/** @typedef {{ status: () => unknown }} Stated */
/** @typedef {{ available?: boolean, reason?: string, session?: unknown, tide?: { label?: string, score?: number, summary?: string }, nifty?: unknown, sensex?: unknown, vix?: unknown, breadth?: unknown, sectors?: { name: string, changePct?: number }[], items?: { id: string, available?: boolean, last?: number, changePct?: number }[] }} Context the market context, as the page is told it */
/** @typedef {{ flags?: unknown, isTradingDay?: Function, kite?: Function, events?: unknown, steps?: unknown, alert?: Function, _positions?: (string | undefined)[] }} Warming what this file hangs on the warm start */
/** @typedef {{ id: string, at: string, level: string, title: string, body: string, over?: boolean }} OpsAlert */
/** @typedef {NonNullable<ReturnType<typeof import("./flight").FlightDeck.prototype.board>["positions"][number]["advice"]>} Advice */
/** What a guard tells the phone. @typedef {{ level: string, title: string, text: string, paper?: boolean }} Told2 */
/** @typedef {{ sizes?: () => { name: string }[] }} Sized a store that can say how big each record is */
