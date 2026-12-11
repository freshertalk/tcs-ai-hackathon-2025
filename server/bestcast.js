"use strict";
// The Desk's forecast for the next 5 and 15 minutes, as a service (11 Dec 2026). The arithmetic and the sources it rests on
// are in market/bestcast.js; in short, every forecast the desk already makes for the same moment — the 15-minute forecaster,
// its live-price update, the consensus blend with its refiner, the consensus moved by the live price — and "no change" are
// combined by their measured misses, with a band calibrated to hold 70%.
//
//   NOW       for the stock open on the Desk: the forecaster's and the consensus's views (each keeps its own short cache, so
//             nothing more is asked of Zerodha than they already ask) are combined into one forecast for about 5 and about
//             15 minutes ahead.
//   SWEEP     every 5-minute bar in the session, for the stocks followed live (the watchlist and those opened in the last
//             three hours — the forecaster's own list): one forecast each, KEPT, so every one is checked later; the Desk's
//             table of followed stocks shows the newest of them.
//   CHECKING  every kept forecast is checked against the close of its target 5-minute bar: each forecast's miss, the two
//             combinations' misses, the band and the lean. The learned weights lead only once proven (market/bestcast.js).
//
// No AI model is ever asked from here, and nothing here can place, change or cancel an order.

const B = require("./market/bestcast");
const H = require("./market/horizon");
const { deadline } = require("./heal");

const IST = 5.5 * 3600 * 1000;
const MODEL = "market/bestcast-model.json";
const CALLS = "bestcast_calls";
const SYMBOL_RE = /^[A-Z0-9][A-Z0-9&._ -]{0,24}$/;
const BAR = 5 * 60000;
const OPEN_FROM = 9 * 60 + 20;
const OPEN_TO = 15 * 60 + 15;
const KEEP_DAYS = 10;
const SWEEP_MAX = 30;
const SECTION = "## The Desk's forecast for the next 5 and 15 minutes";

const num = (x) => typeof x === "number" && Number.isFinite(x);
const r4 = (x) => (num(x) ? Math.round(x * 10000) / 10000 : null);
const iso = (ms) => new Date(ms).toISOString();
const istDate = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minuteOfDay = (ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const weekday = (date) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d !== 0 && d !== 6;
};
const tick = () => new Promise((r) => setImmediate(r));
const pc = (p) => (num(p) ? `${Math.round(p * 100)}%` : "—");

const RULE =
  "One forecast per stock for about 5 and about 15 minutes ahead, made from every forecast the desk already has for the same moment — the 15-minute forecaster (learned from about a million NIFTY 100 examples), its update with the live price, the consensus blend with its refiner (order book, today's volatility, conformal band) and the consensus moved by the live price — together with the plain baseline \"the price stays where it is\". Each is weighted by how little it has missed lately (inverse mean squared error, older misses fading); the learned weights are pulled toward what the desk already trusts until the evidence is large, and lead only once they have proved better. The chance of a rise is the same weighted pool of their chances; the band is theirs, re-centred and scaled until it holds about 70% of outcomes.";
const CHECK_RULE = "Every forecast is checked against the close of its target 5-minute bar: the miss in the stock's usual moves, whether the stated lean was right against the price at the moment of the call, and whether the band held. \"Skill\" is how much less it missed than simply saying \"no change\" on the same checks. The learned weights lead only after 150 checks over 3 sessions that show them missing at least 2% less than the prior.";

class BestcastError extends Error {
  constructor(message, code = "bestcast", status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

class Bestcast {
  /**
   * @param horizon    the 15-minute forecaster (view, barsFor, watching)
   * @param consensus  the consensus blend (view) — optional: without it the forecaster's forecasts and "no change" are combined
   * @param market     the MarketService (mode) — reads only
   */
  constructor({ horizon, consensus = null, market, docs, playbook = null, now = () => Date.now(), log = console, isTradingDay = weekday }) {
    this.horizon = horizon;
    this.consensus = consensus;
    this.market = market;
    this.docs = docs;
    this.playbook = playbook;
    this.now = now;
    this.log = log;
    this.isTradingDay = isTradingDay;
    this._model = null;
    this._map = null;
    this._pending = [];
    this._cache = new Map();
    this._latest = new Map(); // symbol → the newest view made (the Desk's table)
    this._slot = "";
    this._busy = null;
    this.timer = null;
    this.lastError = "";
  }

  /* --------------------------------------------------------------------------- the records */
  model() {
    if (!this._model) {
      const m = this.docs.read(MODEL, null);
      this._model = m && m.version === 1 && m.h && m.h["5"] && m.h["15"] ? m : B.emptyModel();
    }
    return this._model;
  }
  _saveModel() {
    this.docs.write(MODEL, this.model());
  }
  _recs() {
    if (!this._map) this._map = new Map((typeof this.docs.items === "function" ? this.docs.items(CALLS) : []).map((r) => [r.id, r]));
    return this._map;
  }
  _flush() {
    if (!this._pending.length) return;
    const list = this._pending.splice(0);
    if (typeof this.docs.putItems === "function") this.docs.putItems(CALLS, list);
  }
  _connected() {
    return typeof this.market.mode === "function" ? this.market.mode() === "kite" : true;
  }

  /* --------------------------------------------------------------------------- one stock now */
  async _read(symbol) {
    const safe = async (fn) => {
      try {
        return await fn();
      } catch (_) {
        return null;
      }
    };
    // the consensus reads the forecaster's view itself (cached for 15 s), so the two calls share one reading of Zerodha
    const cv = this.consensus ? await safe(() => this.consensus.view(symbol)) : null;
    const hv = await safe(() => this.horizon.view(symbol));
    return { hv, cv };
  }

  /** The combined forecast for one stock now. `keep`: record it for checking (once per stock per 5-minute bar). */
  async view(symbol, { keep = true } = {}) {
    if (!SYMBOL_RE.test(symbol)) throw new BestcastError("That is not a valid symbol.", "invalid");
    const now = this.now();
    const hit = this._cache.get(symbol);
    if (hit && now - hit.at < 8000) return hit.view;
    const base = { symbol, asOf: iso(now), rule: RULE, checkRule: CHECK_RULE, record: this.record() };
    let out;
    try {
      const { hv, cv } = await this._read(symbol);
      out = hv && hv.available ? { ...base, ...this._build(symbol, hv, cv, now, keep) } : { ...base, available: false, reason: (hv && hv.reason) || "The forecaster has no reading for this stock now.", closed: Boolean(hv && hv.closed) };
    } catch (err) {
      out = { ...base, available: false, reason: err.message || "The forecast could not be made." };
    }
    this._cache.set(symbol, { at: now, view: out });
    if (this._cache.size > 80) this._cache.clear();
    if (out.available) {
      this._latest.set(symbol, out);
      if (this._latest.size > 120) this._latest.delete(this._latest.keys().next().value);
    }
    return out;
  }

  _build(symbol, hv, cv, now, keep) {
    const model = this.model();
    const circuit = null; // the forecasts combined already stay inside the day's price band (the forecaster's live update keeps them there)
    const horizons = [];
    for (const key of B.KEYS) {
      const c = B.candidatesOf({ hv, cv, key, now });
      if (!c) continue;
      const w = B.weightsOf(model, key, c.cands, c.updateLeads);
      const scale = model.h[key].scale;
      const shown = B.combine(c.cands, w.used, { scale, nowPrice: c.nowPrice, circuit });
      if (!shown) continue;
      const prior = B.combine(c.cands, w.prior, { scale, nowPrice: c.nowPrice });
      const learned = w.learned ? B.combine(c.cands, w.learned, { scale, nowPrice: c.nowPrice }) : null;
      const sum = B.summaryOf(model, key);
      const tierRec = shown.lean !== "none" && sum && sum.byTier[shown.tier] ? sum.byTier[shown.tier] : null;
      horizons.push({
        key,
        minutes: c.minutes,
        minutesAhead: Math.max(1, Math.round((Date.parse(c.at) - now) / 60000)),
        at: c.at,
        h: c.h,
        from: c.nowPrice,
        ...shown,
        weights: Object.entries(w.used)
          .filter(([, v]) => v > 0.005)
          .sort((a, b) => b[1] - a[1])
          .map(([k, v]) => ({ key: k, name: B.NAMES[k], weight: r4(v) })),
        learnedLeads: w.leads,
        parts: Object.fromEntries(Object.entries(c.cands).map(([k, x]) => [k, { price: x.price, low: x.low, high: x.high, pUp: r4(x.pUp) }])),
        // how often a lean this strong has been right on this desk (null until there is a record)
        tierRecord: tierRec && tierRec.calls >= 20 ? tierRec : null,
        record: sum,
      });
      if (keep) this._keep(symbol, now, c, shown, prior, learned);
    }
    if (!horizons.length) return { available: false, reason: "The session is too close to its end for a 5- or 15-minute forecast." };
    this._flush();
    return {
      available: true,
      price: horizons[0].from,
      livePrice: hv.livePrice || null,
      anchor: hv.anchor || null,
      sigmaPct: hv.sigmaPct ?? null,
      horizons,
      notes: [...(hv.notes || []), ...(cv && cv.offForm ? ["Today is off-form: the forecasts are missing clearly more than usual, so no lean is stronger than slight in the consensus."] : [])],
    };
  }

  _keep(symbol, now, c, shown, prior, learned) {
    const slot = Math.floor(now / BAR);
    const id = `${symbol}|${c.key}|${slot}`;
    const recs = this._recs();
    if (recs.has(id)) return;
    const r = {
      id,
      symbol,
      key: c.key,
      date: istDate(now),
      at: iso(now),
      targetAt: Date.parse(c.at),
      h: c.h,
      nowPrice: c.nowPrice,
      sigmaPct: c.sigmaPct,
      preds: Object.fromEntries(Object.entries(c.cands).map(([k, x]) => [k, x.price])),
      prior: prior ? prior.price : null,
      learned: learned ? learned.price : null,
      shown: { price: shown.price, low: shown.low, high: shown.high, lean: shown.lean, tier: shown.tier, pUp: shown.pUp },
      settled: false,
    };
    recs.set(id, r);
    this._pending.push(r);
  }

  /* --------------------------------------------------------------------------- checking */
  async score() {
    const now = this.now();
    const due = [...this._recs().values()].filter((r) => !r.settled && !r.void && num(r.targetAt) && now >= r.targetAt + 20000);
    if (!due.length) return 0;
    const today = istDate(now);
    const barsOf = new Map();
    const model = this.model();
    let done = 0;
    for (const r of due) {
      const k = `${r.symbol}|${r.date}`;
      if (!barsOf.has(k)) {
        let b = null;
        try {
          b = await this.horizon.barsFor(r.symbol, r.date);
        } catch (_) {
          b = null;
        }
        barsOf.set(k, b ? H.cleanBars(b) : null);
      }
      const bars = barsOf.get(k);
      const slot = H.slotOf(r.targetAt - BAR);
      const bar = bars && bars.find((y) => y.s === slot);
      if (!bar || !num(bar.c)) {
        if (r.date < today && (bars || now - r.targetAt > 3 * 86400000)) {
          r.void = true;
          this._pending.push(r);
        }
        continue;
      }
      B.learn(model, r, bar.c, r.date);
      r.actual = bar.c;
      r.settled = true;
      this._pending.push(r);
      done += 1;
      if (done % 25 === 0) await tick();
    }
    if (done) {
      this._saveModel();
      this._cache.clear();
    }
    this._flush();
    return done;
  }

  _prune() {
    const cut = istDate(this.now() - KEEP_DAYS * 86400000);
    const old = [...this._recs().values()].filter((r) => r.date < cut).map((r) => r.id);
    if (!old.length) return;
    for (const id of old) this._recs().delete(id);
    if (typeof this.docs.removeItems === "function") this.docs.removeItems(CALLS, old);
  }

  /* --------------------------------------------------------------------------- the sweep */
  watching() {
    try {
      return (typeof this.horizon.watching === "function" ? this.horizon.watching() : []) || [];
    } catch (_) {
      return [];
    }
  }

  async sweep() {
    let n = 0;
    for (const s of this.watching().slice(0, SWEEP_MAX)) {
      try {
        const v = await this.view(s);
        if (v.available) n += 1;
      } catch (_) {
        /* the next one */
      }
      await tick();
    }
    this._flush();
    return n;
  }

  /**
   * The Desk's table: the newest forecast of each followed stock (made by the sweep or on opening). Asks Zerodha nothing;
   * a stock with no forecast yet says why.
   */
  board() {
    return { asOf: iso(this.now()), rows: this.rows(), record: this.record(), rule: RULE, checkRule: CHECK_RULE };
  }

  /** The latest forecast of every followed stock, without the record (11 Dec 2026: the Watchlist reads these every few seconds). */
  rows() {
    const now = this.now();
    return this.watching().map((s) => {
      const v = this._latest.get(s);
      if (!v || !v.available) return { symbol: s, available: false, reason: "No forecast yet: the next comes a minute after the next 5-minute bar closes." };
      const age = now - Date.parse(v.asOf);
      const h5 = v.horizons.find((x) => x.key === "5") || null;
      const h15 = v.horizons.find((x) => x.key === "15") || null;
      const cut = (x) => (x ? { minutesAhead: Math.max(0, Math.round((Date.parse(x.at) - now) / 60000)), at: x.at, price: x.price, low: x.low, high: x.high, pct: x.pct, pUp: x.pUp, lean: x.lean, tier: x.tier, from: x.from, passed: Date.parse(x.at) <= now } : null);
      return { symbol: s, available: true, asOf: v.asOf, ageMin: Math.round(age / 60000), price: v.price, h5: cut(h5), h15: cut(h15) };
    });
  }

  async tickOnce() {
    if (this._busy) return null;
    this._busy = deadline(
      (async () => {
        const now = this.now();
        const today = istDate(now);
        const min = minuteOfDay(now);
        if (this.isTradingDay(today) && this._connected() && min >= OPEN_FROM && min <= OPEN_TO) {
          const slot = `${today}|${Math.floor(min / 5)}`;
          // after the consensus's own sweep (45 s past the bar), so its forecasts are fresh
          if (slot !== this._slot && now % BAR >= 55000) {
            this._slot = slot;
            await this.sweep();
          }
        }
        await this.score();
        if (this._prunedOn !== today) {
          this._prunedOn = today;
          this._prune();
        }
        if (min >= 15 * 60 + 40 && this._taughtOn !== today) {
          this._taughtOn = today;
          this.teach();
        }
        this._flush();
      })(),
      5 * 60000,
      "the Desk forecast round"
    )
      .catch((err) => {
        this.lastError = err.message || String(err);
        this.log.error(`[bestcast] ${this.lastError}`);
      })
      .finally(() => {
        this._busy = null;
      });
    return this._busy;
  }

  /** The rules and the measured record into the trading-skills file (every AI feature reads it). */
  teach() {
    if (!this.playbook || typeof this.playbook.setSection !== "function") return false;
    const line = (key) => {
      const s = B.summaryOf(this.model(), key);
      if (!s || !s.checks) return `- ${key} minutes: no forecast checked yet.`;
      return `- ${key} minutes: ${s.checks} checks over ${s.sessions} sessions — skill against "no change" ${num(s.skill) ? `${Math.round(s.skill * 100)}%` : "—"}; stated leans right ${pc(s.leanRight)} (${s.leanCalls} calls); the 70% band held ${pc(s.bandHeld)}; ${s.learnedLeads ? "the LEARNED weights lead" : "the prior leads while the learned weights prove themselves"}.`;
    };
    try {
      this.playbook.setSection(SECTION, [`- ${RULE}`, line("5"), line("15"), "- Quote these forecasts with their record; a band edge is not a target and no forecast is a certainty."].join("\n"));
      return true;
    } catch (err) {
      this.log.error(`[bestcast] the skills file could not be written: ${err.message}`);
      return false;
    }
  }

  /* --------------------------------------------------------------------------- for the screen */
  record() {
    const m = this.model();
    return Object.fromEntries(B.KEYS.map((k) => [k, B.summaryOf(m, k)]));
  }

  status() {
    const recs = [...this._recs().values()];
    const today = istDate(this.now());
    return { record: this.record(), kept: recs.length, today: recs.filter((r) => r.date === today).length, checked: recs.filter((r) => r.settled).length, error: this.lastError };
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tickOnce();
    }, 30000);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = { Bestcast, BestcastError, MODEL, CALLS, RULE, CHECK_RULE, SECTION };
