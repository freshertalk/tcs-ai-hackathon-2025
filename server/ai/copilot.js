"use strict";
// The live co-pilot: the AI, live on the one stock a page has open. Since 1 Jan 2027 the Desk's "AI" button asks it as Desk AI
// (deskai.js): the whole dossier and the open position, and the AI Engine's default model. What follows holds for both.
//
// It is not a loop. The page asks for a reading when something happens — the
// engine's call changes, a level breaks, an early warning appears, the order book
// tilts, or a set time has passed — and the server decides whether that reading
// is allowed:
//   • never sooner than `minGapSec` after the last one for that stock
//   • never more than `dailyCap` readings in a day, across every stock
//   • only while the live call itself exists (market open, Zerodha connected)
// Close the page and nothing runs: nothing in this folder works on a clock.
//
// It never gives prices of its own. It is shown the same snapshot the rule engine
// used — plus the 1-minute tape and the order book — and says whether the call
// deserves trust right now and what to watch. Every "up" or "down" it gives is
// scored against the price ten minutes later, by arithmetic, and the record is
// shown next to it.

const crypto = require("crypto");

const { AiError } = require("./client");
const { markOutside } = require("./contract");
const KC = require("../market/situation");
const D = require("./deskai");
const G = require("./grounded");
const { snapshotView } = require("./private");
const { again, clientFor } = require("./mixture");
const { onArrival, gone, goneNote } = require("./arrival");

const IST = 5.5 * 3600 * 1000;
const SCORE_AFTER_MIN = 10; // a bias is judged on the price this many minutes later
const FLAT_PCT = 0.05; // a move smaller than this, either way, is "flat"
const MANUAL_GAP_SEC = 20; // "Ask now" may be pressed this often
const KEEP_PER_SYMBOL = 20;
const KEEP_SYMBOLS = 30;
/** @type {{ minGapSec: number, dailyCap: number, refreshMin: number, model: string }} */ const DEFAULTS = { minGapSec: 120, dailyCap: 80, refreshMin: 10, model: "" };
/** @type {Record<"minGapSec" | "dailyCap" | "refreshMin", number[]>} */ const LIMITS = { minGapSec: [30, 900], dailyCap: [1, 500], refreshMin: [0, 60] };
/** @type {Record<string, string>} */ const REASONS = {
  manual: "the trader asked for a reading",
  "switched-on": "the co-pilot was just switched on for this stock",
  "call-change": "the rule engine's call changed",
  tripwire: "the price broke one of the call's levels",
  weakening: "an early warning appeared against the trade in play",
  "flow-flip": "the order book tilted hard to one side",
  position: "the trader's position in this stock was opened, closed or changed",
  trouble: "the open position has moved against the trader since the last reading",
  move: "the price has moved sharply since the last reading",
  refresh: "time has passed since the last reading",
};

const { num, r2, istDate } = require("../figures");
const hhmm = (/** @type {number} */ ms) => new Date(ms + IST).toISOString().slice(11, 16);
const str = (/** @type {string} */ x, /** @type {number} */ n) => String(x == null ? "" : x).trim().slice(0, n);
const bounded = /** @param {unknown} x @param {number[]} o1 @param {number} fallback */ (x, [lo, hi], fallback) => {
  const v = Math.round(Number(x));
  return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback;
};

const LIVE_SYSTEM = `You are the co-pilot on a private day-trading desk for NSE (India) cash equities. One trader has one stock open and is watching it live. A rule-based engine on the desk already makes the call (long, short, wait or no trade) with its own entry, stop and targets. You do not replace it, and you never give prices to trade at. Your job is to read the same live snapshot the way an experienced tape reader would and say, in a few plain sentences, whether the engine's call deserves trust right now and what to watch over the next few minutes.

You will receive a JSON snapshot: the engine's call and how its score is built, its early warnings, how far the price has moved in the last seconds and minutes, a read of the 1-minute bars, the order book (best bids and offers, imbalance, signed trade flow, and a small statistical model's 30-second lean with its measured hit rate), the direction of the Indian market, a one-line world and company-news summary when there is one, what triggered this reading, and your own previous reading with how it turned out.

How to work:
- Use only what is in the snapshot and quote its numbers. If something you need is missing, say so in "caution".
- "bias" is your read of the next ten to fifteen minutes: "up", "down" or "unclear". "unclear" is a normal, respectable answer — use it whenever the evidence is mixed or thin, or the session clock says not to trade. Each "up" or "down" is scored against the price ten minutes later and the record is shown to the trader, so do not guess.
- Say whether you agree with the engine's call. Disagree only for a reason that is visible in the snapshot (for example the order book and the 1-minute tape both leaning against it), and name it.
- Treat the order book with suspicion. Resting quantity can be placed to mislead and pulled before it trades, and the 30-second lean matters only when its measured hit rate is clearly above half over a meaningful number of calls.
- The world and company-news lines were gathered by web search and can be stale or wrong: background, never a trigger.
- "watch" is one to three specific things, each with a price taken from the snapshot (a trigger, VWAP, the opening range, a swing low or high, the engine's stop).
- Never invent an entry, stop or target of your own. Never promise or imply a profit or a probability, and never tell the trader to buy or sell. "confidence" is low, medium or high and means only how well the evidence agrees.
- Write for someone glancing away from a chart: short sentences, real numbers, no filler.`;

const LIVE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["headline", "bias", "confidence", "agrees_with_engine", "reading", "what_changed", "watch", "caution"],
  properties: {
    headline: { type: "string", description: "One line, under 14 words." },
    bias: { type: "string", enum: ["up", "down", "unclear"], description: "The next ten to fifteen minutes." },
    confidence: { type: "string", enum: ["low", "medium", "high"], description: "How well the evidence agrees. Not a probability." },
    agrees_with_engine: { type: "string", enum: ["yes", "partly", "no"] },
    reading: { type: "string", description: "Two to four short sentences with the numbers that matter." },
    what_changed: { type: "string", description: "What is different since your previous reading, or what the trigger means. Empty if there is nothing to add." },
    watch: { type: "array", items: { type: "string" }, description: "One to three things to watch, each with a price from the snapshot." },
    caution: { type: "string", description: "The main reason this reading could be wrong, or what the snapshot lacks." },
  },
};

class Copilot {
  /** @param ai  the AiService: the key, the model, the market service and the clock all come from it */
  constructor(/** @type {AiService} */ ai) {
    this.ai = ai;
    /** What Desk AI (deskai.js) reads beyond the market service, and where its urgent word goes; set by app.js. @type {Desk} */ this.desk = {};
    this.name = "ai/live.json";
    /** @type {Map<string, { at: number, kind: string }>} */ this._phoned = new Map(); // symbol → the last urgent word sent to the phone
    /** @type {Map<string, unknown>} */ this._busy = new Map(); // symbol → the request in flight, so two tabs do not pay twice
  }

  /* ------------------------------------------------------------- settings */

  settings() {
    /** @type {Patch} */ const s = /** @type {{ aiLive?: Patch }} */ (/** @type {unknown} */ (this.ai.store.data.settings)).aiLive || {};
    return {
      minGapSec: bounded(s.minGapSec, LIMITS.minGapSec, DEFAULTS.minGapSec),
      dailyCap: bounded(s.dailyCap, LIMITS.dailyCap, DEFAULTS.dailyCap),
      refreshMin: bounded(s.refreshMin, LIMITS.refreshMin, DEFAULTS.refreshMin),
      // "" means: the same model as the strategist
      // a model of another company (after a switch) also falls back to the strategist's
      model: this.ai.validModel(this.ai._provider(), s.model) ? s.model : "",
    };
  }

  setSettings(/** @type {Patch} */ patch = {}) {
    if (patch.model !== undefined && patch.model !== "" && !this.ai.validModel(this.ai._provider(), patch.model)) throw new AiError("Unknown model for the AI company in use.", "invalid", 400);
    for (const k of /** @type {(keyof typeof LIMITS)[]} */ (Object.keys(LIMITS))) {
      if (patch[k] === undefined) continue;
      const v = Number(patch[k]);
      if (!Number.isFinite(v) || v < LIMITS[k][0] || v > LIMITS[k][1]) throw new AiError(`"${k}" must be between ${LIMITS[k][0]} and ${LIMITS[k][1]}.`, "invalid", 400);
    }
    const next = { ...this.settings() };
    for (const k of /** @type {(keyof typeof LIMITS)[]} */ (Object.keys(LIMITS))) if (patch[k] !== undefined) next[k] = Math.round(Number(patch[k]));
    if (patch.model !== undefined) next.model = patch.model;
    this.ai.store.update((d) => {
      /** @type {{ aiLive?: unknown }} */ (/** @type {unknown} */ (d.settings)).aiLive = next;
    });
    return this.settings();
  }

  /* ---------------------------------------------------------------- state */

  _load() {
    const today = istDate(this.ai.now());
    let s = this.ai.docs.read(this.name, null);
    if (!s || typeof s !== "object") s = {};
    const t = s.tally && typeof s.tally === "object" ? s.tally : {};
    const tally = { right: t.right || 0, wrong: t.wrong || 0, flat: t.flat || 0, since: t.since || today };
    const reads = s.reads && typeof s.reads === "object" ? s.reads : {};
    const prev = s.prev && typeof s.prev === "object" && s.prev.day ? s.prev : null;
    // a new day starts a new count and the running tally stays; the last day that had readings
    // is kept beside it, so that session can still be debriefed the next morning
    if (s.day !== today) {
      const had = s.day && Object.keys(reads).length > 0;
      return { day: today, count: 0, inputTokens: 0, outputTokens: 0, reads: {}, tally, prev: had ? { day: s.day, count: s.count || 0, reads } : prev };
    }
    return { day: today, count: s.count || 0, inputTokens: s.inputTokens || 0, outputTokens: s.outputTokens || 0, reads, tally, prev };
  }

  /**
   * One session's readings, flattened and in time order — for the end-of-day debrief.
   * @returns null when the co-pilot was not used in that session
   */
  dayRecord(/** @type {string} */ date) {
    const state = this._load();
    const day = state.day === date ? state : state.prev && state.prev.day === date ? state.prev : null;
    if (!day) return null;
    const all = Object.values(day.reads).flat();
    if (all.length === 0) return null;
    all.sort((a, b) => (a.at < b.at ? -1 : 1));
    const scored = all.filter((r) => r.outcome && ["right", "wrong", "flat"].includes(r.outcome.status));
    const n = (/** @type {string} */ status) => scored.filter((r) => r.outcome.status === status).length;
    return {
      readings: all.length,
      scored: scored.length,
      right: n("right"),
      wrong: n("wrong"),
      flat: n("flat"),
      unclear: all.filter((r) => r.bias === "unclear").length,
      howScored: `right when the price ${SCORE_AFTER_MIN} minutes later had moved its way by at least ${FLAT_PCT}%`,
      list: all.slice(-40).map((r) => ({
        time: r.time,
        symbol: r.symbol,
        why: r.reason,
        engineCall: r.engine ? r.engine.state : null,
        bias: r.bias,
        confidence: r.confidence,
        agreedWithEngine: r.agrees,
        price: r.price,
        outcome: r.outcome ? r.outcome.status : r.bias === "unclear" ? "not scored (unclear)" : "not scored",
        movePct: r.outcome && typeof r.outcome.movePct === "number" ? r.outcome.movePct : null,
      })),
    };
  }

  _save(/** @type {LoadOut} */ state) {
    this.ai.docs.write(this.name, state);
  }

  /** What the day's use looks like — for the settings page and the card's footer. */
  summary() {
    const state = this._load();
    return { settings: this.settings(), usage: this._usage(state), record: this._record(state) };
  }

  _usage(/** @type {LoadOut} */ state) {
    const cap = this.settings().dailyCap;
    return { day: state.day, used: state.count, cap, left: Math.max(0, cap - state.count), inputTokens: state.inputTokens, outputTokens: state.outputTokens };
  }

  _record(/** @type {LoadOut} */ state) {
    /** @type {Record<string, number>} */ const today = { scored: 0, right: 0, wrong: 0, flat: 0, unclear: 0, pending: 0 };
    for (const list of Object.values(state.reads)) {
      for (const r of list) {
        if (r.bias === "unclear") today.unclear += 1;
        else if (!r.outcome) today.pending += 1;
        else if (["right", "wrong", "flat"].includes(r.outcome.status)) {
          today.scored += 1;
          today[r.outcome.status] += 1;
        }
      }
    }
    return { today, allTime: { ...state.tally, scored: state.tally.right + state.tally.wrong + state.tally.flat }, rule: `A bias is right when the price ${SCORE_AFTER_MIN} minutes later has moved its way by at least ${FLAT_PCT}%, wrong when it has moved the other way by as much, flat otherwise.` };
  }

  _view(/** @type {LoadOut} */ state, /** @type {string} */ symbol, /** @type {boolean} */ mine = true) {
    const s = this.settings();
    // a reading made with the owner's position in it is for the owner alone; one a member asked for does not stand in the owner's place
    const reads = this._of(state, symbol, mine);
    const full = this._lastFull(reads);
    return {
      configured: this.ai.configured(),
      // the server's clock, so a page can tell how old a reading is without trusting its own
      now: new Date(this.ai.now()).toISOString(),
      settings: s,
      model: s.model || this.ai._model(),
      usage: this._usage(state),
      record: this._record(state),
      reads: reads.slice().reverse(),
      full: full ? { at: full.at, time: full.time, ...full.desk } : null,
      held: { gapSec: Math.min(s.minGapSec, D.HELD_GAP_SEC), refreshMin: s.refreshMin ? Math.min(s.refreshMin, D.HELD_REFRESH_MIN) : 0 },
      deskModel: this._deskModel(),
      money: mine ? { usd: this.ai.engine.paidToday().usd, limit: typeof this.ai.paidLimit === "function" ? this.ai.paidLimit() : null } : null,
    };
  }

  /** The readings of a stock that are for the owner (`mine`), or for a member. */
  _of(/** @type {LoadOut} */ state, /** @type {string} */ symbol, /** @type {boolean} */ mine) {
    return (state.reads[symbol] || []).filter((/** @type {ReadReadsSBINRow} */ r) => (mine ? !r.member : !r.held));
  }

  /** The newest full look of Desk AI among these readings. */
  _lastFull(/** @type {ReadReadsSBINRow[]} */ reads) {
    return reads.findLast((r) => r.desk && r.desk.full) || null;
  }

  /** Who answers Desk AI: the AI Engine's default company and model. */
  _deskModel() {
    const first = this.ai.defaultModel();
    return first.ready ? { name: first.name, company: first.company || "", free: Boolean(first.free) } : null;
  }

  /** Is there a reading whose ten minutes are up? */
  _due(/** @type {LoadOut} */ state, /** @type {string} */ symbol) {
    const now = this.ai.now();
    return (state.reads[symbol] || []).some((/** @type {ReadReadsSBINRow} */ r) => !r.outcome && r.bias !== "unclear" && now - Date.parse(r.at) >= SCORE_AFTER_MIN * 60000);
  }

  /**
   * Score this stock's readings whose ten minutes are up, from today's 1-minute bars.
   * @param tape - { today, bars: [{ t: "HH:MM", o, … }] }
   * @returns true when something was scored
   */
  _score(/** @type {LoadOut} */ state, /** @type {string} */ symbol, /** @type {TapeOut | null | undefined} */ tape) {
    if (!tape || !tape.today || !Array.isArray(tape.bars) || tape.bars.length === 0) return false;
    const now = this.ai.now();
    let changed = false;
    for (const r of state.reads[symbol] || []) {
      if (r.outcome || r.bias === "unclear") continue;
      const made = Date.parse(r.at);
      if (now - made < SCORE_AFTER_MIN * 60000) continue;
      const due = hhmm(made + SCORE_AFTER_MIN * 60000);
      // the bar that opens ten minutes on: its open is the price at that moment
      const bar = tape.bars.find((b) => b.t >= due);
      if (!bar) {
        if (hhmm(now) > "15:30" || now - made > 3600000) {
          r.outcome = { status: "unscored", note: "The session ended before ten minutes had passed." };
          changed = true;
        }
        continue;
      }
      if (!num(r.price) || r.price <= 0 || !num(bar.o)) continue;
      const movePct = ((bar.o - r.price) / r.price) * 100;
      const status = Math.abs(movePct) < FLAT_PCT ? "flat" : movePct > 0 === (r.bias === "up") ? "right" : "wrong";
      r.outcome = { status, movePct: r2(movePct), price: bar.o, at: bar.t };
      state.tally[status] += 1;
      changed = true;
    }
    return changed;
  }

  /** The readings for one stock, with anything that has come due scored. Costs nothing. */
  async view(/** @type {string} */ symbol, /** @type {{ mine?: boolean }} */ { mine = true } = {}) {
    const state = this._load();
    if (this._due(state, symbol) && typeof this.ai.market.tape === "function") {
      try {
        const t = await this.ai.market.tape(symbol, /** @type {string} */ (/** @type {unknown} */ (1)));
        if (t && t.available && this._score(state, symbol, t.tape)) this._save(state);
      } catch (_) {
        /* scored next time */
      }
    }
    return this._view(state, symbol, mine);
  }

  /* ----------------------------------------------------------------- read */

  /**
   * One reading, if it is allowed now.
   * @returns the view, plus { read } for a new reading or { skipped: "too-soon", waitSec } when it is too early
   */
  async read(/** @type {string} */ symbol, /** @type {{ reason?: string, event?: string, desk?: boolean, mine?: boolean }} */ { reason = "manual", event = "", desk = false, mine = true } = {}) {
    const why = Object.prototype.hasOwnProperty.call(REASONS, reason) ? reason : "manual";
    const s = this.settings();
    if (this.ai.master) this.ai.master.check(); // the owner's AI switch
    // fails here, before any data is fetched, when no key is set
    if (desk && !this._deskModel()) throw new AiError("No key is saved for the default AI model. Add it on the AI page.", "not_configured", 409);
    const client = desk ? null : this.ai._client(s.model || undefined);
    const key = mine ? symbol : `${symbol}|member`;
    const running = this._busy.get(key);
    if (running) return running;
    // the detail comes from the page: keep it short and plain before it goes into a prompt
    const detail = String(event || "").replace(/[^\x20-\x7E₹–—·’→]/g, " ").trim().slice(0, 240);
    const job = this._read(symbol, why, detail, s, client, mine).finally(() => this._busy.delete(key));
    this._busy.set(key, job);
    return job;
  }

  /** @returns {Promise<ReadResult>} */
  async _read(/** @type {string} */ symbol, /** @type {string} */ why, /** @type {string} */ detail, /** @type {SettingsOut} */ s, /** @type {AiClient | null} */ client, mine = true) {
    const market = this.ai.market;
    let state = this._load();
    const now = this.ai.now();
    const list = this._of(state, symbol, mine);
    const prev = list[list.length - 1] || null;
    const desk = !client; // Desk AI: the whole dossier and the open position, asked of the AI Engine's default model
    const pos = desk && mine && this.desk.position ? await this.desk.position(symbol).catch(() => null) : null;
    const heldKey = pos ? pos.key : "";
    if (pos && this.ai.master) this.ai.master.touch(); // a held stock is being watched: the AI switch stays as it is (ai/master.js)
    const gapSec = why === "manual" || (desk && (why === "position" || why === "switched-on")) ? MANUAL_GAP_SEC : pos ? Math.min(s.minGapSec, D.HELD_GAP_SEC) : s.minGapSec;
    if (prev && now - Date.parse(prev.at) < gapSec * 1000) {
      return { ...this._view(state, symbol, mine), skipped: "too-soon", waitSec: Math.ceil((gapSec * 1000 - (now - Date.parse(prev.at))) / 1000) };
    }
    if (state.count >= s.dailyCap) {
      throw new AiError(`Desk AI has used all ${s.dailyCap} of today's readings. Raise the daily limit in the AI settings, or carry on with the rule engine — it does not need the AI.`, "cap_reached", 429);
    }

    const v = await market.verdict(symbol);
    const day = /** @type {LiveDay | null} */ (v.available && v.day ? v.day : null);
    if (v.source !== "kite" || !day || !day.available) {
      throw new AiError(`Desk AI reads the live session only: it needs the market open and Zerodha connected.${day && day.reason ? ` (${day.reason})` : ""}`, "live_only", 409);
    }

    // the 1-minute tape: the newest bars for the snapshot, and the prices that score earlier readings
    let minute = null;
    if (typeof market.tape === "function") {
      try {
        const t = await market.tape(symbol, /** @type {string} */ (/** @type {unknown} */ (1)));
        if (t && t.available && /** @type {TapeOut} */ (t.tape).today) minute = t;
      } catch (_) {
        minute = null;
      }
    }
    if (minute && this._score(state, symbol, minute.tape)) this._save(state);

    let flow = /** @type {Flow | null} */ (null);
    try {
      flow = /** @type {Flow | null} */ (typeof market.flowSnapshot === "function" ? market.flowSnapshot(symbol) : null);
    } catch (_) {
      flow = null;
    }
    let india = null;
    if (typeof market.context === "function") {
      try {
        const c = /** @type {{ available?: boolean, tide?: unknown, nifty?: unknown, vix?: unknown }} */ (await market.context());
        if (c.available) india = { tide: c.tide, nifty: c.nifty, indiaVix: c.vix };
      } catch (_) {
        india = null;
      }
    }
    const world = this.ai.worldSummary();
    const news = this.ai.newsSummary(symbol);
    const m = day.movement;
    const fast = day.fast || (minute && minute.fast && minute.fast.available ? minute.fast : null);

    const snapshot = {
      symbol,
      timeIST: hhmm(now),
      session: { phase: day.session.label, minutesToEntryCutOff: day.session.minutesToCutoff, minutesToSquareOff: day.session.minutesToSquareOff },
      price: {
        last: m.last,
        changePct: m.changePct,
        sinceOpenPct: m.fromOpenPct,
        vwap: m.vwap,
        vsVwapPct: m.vsVwapPct,
        dayHigh: m.dayHigh,
        dayLow: m.dayLow,
        placeInDayRangePct: m.dayPosPct,
        openingRange: [m.orLow, m.orHigh],
        atr: m.atr,
        rangeUsedPct: m.rangeUsedPct,
        rsi5min: m.rsi5,
        last15minPct: m.m15Pct,
        last30minPct: m.m30Pct,
        volumePace: m.volumePace,
      },
      engine: {
        call: day.headline,
        state: day.state,
        side: day.side,
        score: day.score,
        needs: day.threshold,
        tapeScore: day.tapeScore,
        marketAdjustment: day.marketAdj,
        factors: (day.factors || []).map((/** @type {Shape} */ f) => ({ name: f.name, points: f.pts, of: f.max, reading: f.reading })),
        plan: day.plan ? { side: day.plan.side, entry: day.plan.entry, stop: day.plan.stop, targets: day.plan.targets.map((/** @type {{ price: number }} */ t) => t.price) } : null,
        triggers: day.triggers.shut ? null : { longAbove: day.triggers.long, shortBelow: day.triggers.short },
        earlyWarnings: (day.early || []).map((/** @type {{ against: string, text: string }} */ e) => ({ against: e.against, text: e.text })),
        weakening: Boolean(day.weakening),
        dailyTrend: day.withDaily,
        notes: day.notes || [],
      },
      rupeesMovedRecently: day.tapeSpeed || null,
      oneMinuteTape: fast ? { trend: fast.trend, structure: fast.structure, rsi: fast.rsi, last1minPct: fast.m1Pct, last5minPct: fast.m5Pct, last15minPct: fast.m15Pct, swingLow: fast.swingLow, swingHigh: fast.swingHigh, volumeLast5minVsSession: fast.volumeSurge } : null,
      lastOneMinuteBars: minute ? { columns: ["time", "open", "high", "low", "close", "volume"], rows: /** @type {TapeOut} */ (minute.tape).bars.slice(-12).map((b) => [b.t, b.o, b.h, b.l, b.c, b.v]) } : null,
      orderBook: flow
        ? {
            bid: flow.bid,
            ask: flow.ask,
            spreadTicks: flow.spreadTicks,
            quantityNearPrice: { bids: flow.bidQty, offers: flow.askQty, imbalancePct: flow.imbalancePct },
            wholeBook: { bids: flow.buyTotal, offers: flow.sellTotal, imbalancePct: flow.imbalanceTotalPct },
            averageSize: { bid: flow.avgBid, offer: flow.avgAsk },
            wall: flow.wall,
            signedVolume: { last30s: flow.delta30, last60s: flow.delta60, last5min: flow.delta300, volumeLast60s: flow.volume60 },
            pressure: flow.pressure,
            pressureLabel: flow.label,
            thirtySecondLean: { direction: flow.lean.dir, upPct: flow.lean.upPct, callsScored: flow.lean.calls, hitRatePct: flow.lean.hitRatePct, reliable: flow.lean.reliable },
            note: "Five best levels only; resting quantity can be pulled before it trades.",
          }
        : null,
      indianMarket: india,
      worldToday: world ? { mood: world.mood, headline: world.headline, gatheredAt: world.time, source: "web search — can be stale or wrong" } : null,
      companyNews: news ? { tone: news.tone, headline: news.headline, explainsTodaysMove: news.explainsMove, gatheredAt: news.time, source: "web search — can be stale or wrong" } : null,
      trigger: { why: REASONS[why], detail: detail || null },
      yourPreviousReading: prev
        ? { minutesAgo: Math.round((now - Date.parse(prev.at)) / 60000), bias: prev.bias, confidence: prev.confidence, headline: prev.headline, priceThen: prev.price, priceNow: m.last, outcome: prev.outcome ? prev.outcome.status : "not scored yet" }
        : null,
      yourRecordToday: this._record(state).today,
      // the knowledge base's checks on this stock now (market/situation.js), with the rules behind them
      knowledge: KC.forVerdict(/** @type {Parameters<typeof KC.forVerdict>[0]} */ (/** @type {unknown} */ (v)), /** @type {Parameters<typeof KC.forVerdict>[1]} */ (india), /** @type {Parameters<typeof KC.forVerdict>[2]} */ ({ plan: day.plan && day.plan.targets && day.plan.targets.length ? { side: day.plan.side, entry: day.plan.entry, stop: day.plan.stop, t1: day.plan.targets[0].price } : null })),
    };

    if (desk) return this._desk({ symbol, why, detail, s, now, day, flow, fast, snapshot, prev, pos, heldKey, mine, list });
    const answer = /** @type {Reply} */ (await /** @type {AiClient} */ (client).ask({ system: LIVE_SYSTEM, user: `Live snapshot for ${symbol}:\n\n${JSON.stringify(markOutside(snapshot))}\n\nGive your reading.`, schema: LIVE_SCHEMA, maxTokens: 4000, effort: "low", about: symbol }));
    const d = answer.data;
    /** @type {Read} */ const read = {
      id: crypto.randomBytes(6).toString("hex"),
      at: new Date(now).toISOString(),
      time: hhmm(now),
      symbol,
      reason: why,
      event: detail,
      price: m.last,
      engine: { state: day.state, side: day.side, score: day.score, call: day.headline },
      bias: ["up", "down", "unclear"].includes(d.bias) ? d.bias : "unclear",
      confidence: ["low", "medium", "high"].includes(d.confidence) ? d.confidence : "low",
      agrees: ["yes", "partly", "no"].includes(d.agrees_with_engine) ? d.agrees_with_engine : "partly",
      headline: str(d.headline, 160),
      reading: str(d.reading, 900),
      whatChanged: str(d.what_changed, 400),
      watch: (Array.isArray(d.watch) ? d.watch : []).map((/** @type {string} */ x) => str(x, 200)).filter(Boolean).slice(0, 3),
      caution: str(d.caution, 400),
      sawOrderBook: Boolean(flow),
      sawOneMinute: Boolean(fast),
      model: answer.model,
      usage: answer.usage,
      outcome: null,
    };
    this._keep(read, answer.usage);
    this.ai.log.log(`[ai] co-pilot ${symbol} (${why}) by ${answer.model}: ${answer.usage.inputTokens} in / ${answer.usage.outputTokens} out tokens — ${this._load().count}/${s.dailyCap} today`);
    return { ...this._view(this._load(), symbol), read };
  }

  /** One more reading on file. */
  _keep(/** @type {Read} */ read, /** @type {{ inputTokens: number, outputTokens: number }} */ usage) {
    const { symbol } = read;
    // another stock's reading may have landed while this one was being written: start from the file
    const state = this._load();
    state.count += 1;
    state.inputTokens += usage.inputTokens;
    state.outputTokens += usage.outputTokens;
    state.reads[symbol] = [...(state.reads[symbol] || []), read].slice(-KEEP_PER_SYMBOL);
    const symbols = Object.keys(state.reads);
    if (symbols.length > KEEP_SYMBOLS) {
      const lastAt = (/** @type {string} */ k) => Date.parse(state.reads[k][state.reads[k].length - 1].at);
      symbols.sort((a, b) => lastAt(a) - lastAt(b)).slice(0, symbols.length - KEEP_SYMBOLS).forEach((k) => delete state.reads[k]);
    }
    this._save(state);
  }

  /* -------------------------------------------------------------- Desk AI */

  /** One look of Desk AI (deskai.js): gather, ask the default model, check its prices, keep it, and send what is urgent to the phone. */
  async _desk(/** @type {DeskJob} */ { symbol, why, detail, s, now, day, flow, fast, snapshot, prev, pos, heldKey, mine, list }) {
    const lastRead = this._lastFull(list);
    const last = lastRead ? { at: lastRead.at, held: lastRead.heldKey || "", ...lastRead.desk } : null;
    const full = D.fullDue(why, last, heldKey, now);
    const quiet = async (/** @type {(() => unknown) | undefined} */ fn) => {
      try {
        return fn ? await fn() : null;
      } catch (_) {
        return null; // the look goes on without this part
      }
    };
    const bars = async () => {
      const five = await quiet(typeof market.tape === "function" ? () => market.tape(symbol, /** @type {string} */ (/** @type {unknown} */ (5))) : undefined);
      const days = await quiet(typeof market.candles === "function" ? () => market.candles(symbol, "day") : undefined);
      const t = /** @type {any} */ (five);
      return D.chart(t && t.available && t.tape.today ? t.tape.bars : [], (/** @type {any} */ (days) || {}).candles?.slice(-60) || []);
    };
    const market = /** @type {any} */ (this.ai.market);
    const [dossier, filings, pictures] = await Promise.all([quiet(full && this.desk.dossier ? () => /** @type {Function} */ (this.desk.dossier)(symbol) : undefined), quiet(this.desk.filings ? () => /** @type {Function} */ (this.desk.filings)(symbol) : undefined), full ? bars() : {}]);
    const position = pos ? { ...snapshotView(pos.snapshot), restingStop: pos.stop || null } : null;
    const sent = D.request({ ...snapshot, at: now }, { full, dossier: /** @type {Record<string, any> | null} */ (dossier), filings, bars: pictures, position, last });
    const m = day.movement;
    const ctx = D.contextOf(sent, { last: m.last, atr: m.atr });
    const said = D.contextOf(sent, { last: m.last, atr: m.atr }, true);
    const user = `${G.fitText(markOutside(sent), D.MAX_DATA, D.ORDER)}\n\nYour ${full ? "full look" : "short look"} at ${symbol} now.`;
    const begun = Date.now();
    const { answer: r, problems } = await G.askTwice(
      // a wrong price is asked about again only while the market still looks as it did; past that the answer stands without its plan
      async (more) => more && Date.now() - begun > 60000 ? Promise.reject(new AiError("Too late to ask again.", "timeout", 504)) : this._ask({ system: D.SYSTEM, user: user + more, schema: D.SCHEMA, fresh: true, subject: { symbol, last: m.last, own: Boolean(pos) } }, full),
      (a) => D.problems(a.data, sent, ctx)
    );
    const d = r.data;
    const text = (/** @type {unknown} */ x, /** @type {number} */ max) => G.markText(str(/** @type {string} */ (x), max), said).text;
    const out = D.shown(d, sent, ctx, problems, said);
    const moved = await onArrival(this.ai, { symbol, askedAt: now, last: m.last });
    // an entry the price has run through while the model was thinking is no entry
    const late = moved && out.plan && out.plan.entry ? gone({ side: out.plan.side, entry: out.plan.entry, stop: out.plan.stop }, m.last, moved.last) : "";
    if (late) out.plan = { side: "wait", entry: null, stop: null, target: null, target2: null, rr: null, why: goneNote(late) };
    const usage = { inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens };
    /** @type {Read} */ const read = {
      id: crypto.randomBytes(6).toString("hex"),
      at: new Date(now).toISOString(),
      time: hhmm(now),
      symbol,
      reason: why,
      event: detail,
      price: m.last,
      engine: { state: day.state, side: day.side, score: day.score, call: day.headline },
      bias: ["up", "down", "unclear"].includes(d.bias) ? d.bias : "unclear",
      confidence: ["low", "medium", "high"].includes(d.confidence) ? d.confidence : "low",
      agrees: ["yes", "partly", "no"].includes(d.agrees_with_engine) ? d.agrees_with_engine : "partly",
      headline: text(d.headline, 160),
      reading: [text(d.reading, 900), moved ? moved.note : ""].filter(Boolean).join(" "),
      whatChanged: prev ? text(d.what_changed, 400) : "",
      watch: (Array.isArray(d.watch) ? d.watch : []).map((/** @type {string} */ x) => text(x, 200)).filter(Boolean).slice(0, 3),
      caution: text(d.caution, 400),
      sawOrderBook: Boolean(flow),
      sawOneMinute: Boolean(fast),
      model: r.name,
      usage,
      outcome: null,
      held: Boolean(pos),
      heldKey,
      desk: { full, ...out },
      ...(mine ? {} : { member: true }),
    };
    this._keep(read, usage);
    if (mine && (await this._same(symbol, heldKey))) this._phone(read, out, moved ? moved.last : m.last);
    const state = this._load();
    this.ai.log.log(`[ai] Desk AI ${symbol} (${why}, ${full ? "full" : "short"} look) by ${read.model}: ${usage.inputTokens} in / ${usage.outputTokens} out tokens, ${state.count}/${s.dailyCap} today`);
    return { ...this._view(state, symbol, mine), read };
  }

  /** Is the position still the one the answer is about? It may have been closed while the model was thinking. */
  async _same(/** @type {string} */ symbol, /** @type {string} */ heldKey) {
    if (!this.desk.position) return true;
    return this.desk.position(symbol).then((p) => (p ? p.key : "") === heldKey, () => true);
  }

  /**
   * The AI Engine's default model, and no other (1 Jan 2027, the owner: "the paid AI that is selected must work properly"): a failure
   * is asked again of the same model, in the way that suits the failure (mixture.js again), and what it said last is what the page shows.
   */
  async _ask(/** @type {Record<string, any>} */ request, /** @type {boolean} */ full) {
    const model = this.ai.defaultModel();
    /** @type {{ maxTokens: number, effort: string, loose: boolean }} */ let how = { maxTokens: full ? 16000 : 8000, effort: full ? "medium" : "low", loose: false };
    const since = Date.now();
    for (let n = 1; ; n += 1) {
      const limitMs = full ? 120000 : 75000;
      try {
        const r = await clientFor(this.ai, model, limitMs).ask(/** @type {any} */ ({ ...request, ...how, stream: true, limitMs }));
        if (!D.whole(r.data)) throw Object.assign(new AiError("The model's answer was not in the expected format. Try again.", "bad_output", 502));
        this.ai.noteOk(model);
        return { ...r, name: model.name };
      } catch (e) {
        const err = /** @type {{ code?: string, status?: number, message?: string }} */ (e);
        const code = err.code || "upstream";
        const next = Date.now() - since < 150000 ? again(code, n, how) : null;
        this.ai.log.error(`[ai] Desk AI: ${model.provider} ${code}${err.status ? ` ${err.status}` : ""}, try ${n}${next ? ", asked again" : ""}${code === "bad_request" ? `: ${String(err.message || "").slice(0, 200)}` : ""}`);
        if (!next) {
          this.ai.noteFailure(model, /** @type {any} */ (err));
          throw new AiError(code === "daily_limit" ? `${model.name} was not asked. ${err.message}` : `${model.name}: ${String(err.message || "no answer").replace(/\.$/, "")}. The desk's own readings and its safety engine work as before.`, code, err.status || 502);
        }
        const { pauseMs, ...rest } = next;
        how = rest;
        if (pauseMs) await new Promise((res) => AbortSignal.timeout(pauseMs).addEventListener("abort", res, { once: true }));
      }
    }
  }

  /** What can not wait goes to the phone too. */
  _phone(/** @type {Read} */ read, /** @type {import("./deskai").Shown} */ out, /** @type {number} */ last) {
    if (typeof this.desk.urgent !== "function") return;
    const now = this.ai.now();
    const note = D.phoneNote(read.symbol, out, { last, now, before: this._phoned.get(read.symbol) });
    if (!note) return;
    this._phoned.set(read.symbol, { at: now, kind: note.kind });
    Promise.resolve(this.desk.urgent(note)).catch(() => {});
  }
}

// the owner's AI brains reach these instructions automatically (server/ai/brains.js)
require("./brains").register("copilot", LIVE_SYSTEM, "Live co-pilot");

module.exports = { Copilot, LIVE_SYSTEM, LIVE_SCHEMA, REASONS, FLAT_PCT, DEFAULTS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./client").AiClient>} AiClient */
/** @typedef {InstanceType<typeof import("./service").AiService>} AiService */
/** @typedef {import("../types/records").Stored} ReadReadsSBINRow */
/** @typedef {import("../market/intraday").TapeOut} TapeOut */
/** @typedef {import("./client").Usage} UsageOfOut */
/** @typedef {{ minGapSec?: number, dailyCap?: number, model?: string, refreshMin?: number }} Patch */
/** @typedef {NonNullable<ReturnType<Copilot["_load"]>>} LoadOut */
/** @typedef {NonNullable<ReturnType<Copilot["settings"]>>} SettingsOut */
/** @typedef {{ name: string, reading: string, pts: number, max: number }} Shape */
/** @typedef {{ id: string, at: string, time: string, symbol: string, reason: string, event: string, price: number, engine: ViewReadEngine, bias: string, confidence: string, agrees: string, headline: string, reading: string, whatChanged: string, watch: string[], caution: string, sawOrderBook: boolean, sawOneMinute: boolean, model?: string, usage: Reply["usage"], outcome: null, held?: boolean, heldKey?: string, member?: boolean, desk?: import("./deskai").Shown & { full: boolean, answeredBy?: string } }} Read */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<Copilot["_view"]>>["reads"]>[number]["engine"]>} ViewReadEngine */
/** @typedef {{ configured: boolean, now: string, settings: SettingsOut, model: string, usage: UsageOut, record: RecordOut, reads: (ViewRead | ReadReadsSBINRow)[], read?: ViewRead, skipped?: string, waitSec?: number }} ReadResult */
/** @typedef {NonNullable<ReturnType<Copilot["_usage"]>>} UsageOut */
/** @typedef {NonNullable<ReturnType<Copilot["_record"]>>} RecordOut */
/** @typedef {NonNullable<NonNullable<ReturnType<Copilot["_view"]>>["reads"]>[number]} ViewRead */
/** @typedef {InstanceType<typeof import("../market/service").MarketService>} MarketService */
/** @typedef {NonNullable<Awaited<ReturnType<MarketService["verdict"]>>["day"]>} VerdictDay */
/** A live day that is available has these. @typedef {VerdictDay & { session: NonNullable<VerdictDay["session"]>, movement: NonNullable<VerdictDay["movement"]>, triggers: NonNullable<VerdictDay["triggers"]> }} LiveDay */
/** @typedef {NonNullable<ReturnType<MarketService["flowSnapshot"]>>} FlowSnap */
/** @typedef {FlowSnap & { lean: NonNullable<FlowSnap["lean"]> }} Flow */
/** @typedef {import("./client").Answer & { usage: { inputTokens: number, outputTokens: number } }} Reply */
/** What app.js gives Desk AI. `position`: the trader's open intraday position in a stock (flight.js deskRead) and the stop resting for it.
 * @typedef {{ position?: (symbol: string) => Promise<{ key: string, snapshot: any, stop?: unknown } | null>, dossier?: (symbol: string) => unknown, filings?: (symbol: string) => unknown, urgent?: (note: NonNullable<ReturnType<typeof D.phoneNote>>) => unknown }} Desk */
/** @typedef {{ symbol: string, why: string, detail: string, s: SettingsOut, now: number, day: LiveDay, flow: Flow | null, fast: unknown, snapshot: Record<string, any>, prev: ReadReadsSBINRow | null, pos: { key: string, snapshot: any, stop?: unknown } | null, heldKey: string, mine: boolean, list: ReadReadsSBINRow[] }} DeskJob */
