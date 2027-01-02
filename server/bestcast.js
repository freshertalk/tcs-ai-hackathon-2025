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
const SURE = require("./market/sure");
const H = require("./market/horizon");
const { deadline } = require("./heal");
const { onBand } = require("./market/ticks");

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

const { num, r4, istDate } = require("./figures");
const iso = (/** @type {number} */ ms) => new Date(ms).toISOString();
const minuteOfDay = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const weekday = (/** @type {string} */ date) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d !== 0 && d !== 6;
};
const tick = () => new Promise((r) => setImmediate(r));
const pc = (/** @type {unknown} */ p) => (num(p) ? `${Math.round(p * 100)}%` : "—");

const RULE =
  "One forecast per stock for about 5 and about 15 minutes ahead, made from every forecast the desk already has for the same moment — the 15-minute forecaster (learned from about a million NIFTY 100 examples), its update with the live price, the consensus blend with its refiner (order book, today's volatility, conformal band) and the consensus moved by the live price — together with the plain baseline \"the price stays where it is\". Each is weighted by how little it has missed lately (inverse mean squared error, older misses fading); the learned weights are pulled toward what the desk already trusts until the evidence is large, and lead only once they have proved better. The chance of a rise is the same weighted pool of their chances; the band is theirs, re-centred and scaled until it holds about 70% of outcomes. Since 15 Dec 2026 the forecast always starts from the price traded NOW: what leads is carried onto the live price (the share of its move that the time left stands for), every chance of a rise is the chance of ending above the price now, a lean is never stated against the shown price, and the size of the forecast move is calibrated on the record — moves the outcomes did not follow shrink toward \"no change\".";
const CHECK_RULE = "Every forecast is checked against the close of its target 5-minute bar: the miss in the stock's usual moves, whether the stated lean was right against the price at the moment of the call, and whether the band held. \"Skill\" is how much less it missed than simply saying \"no change\" on the same checks. The learned weights lead only after 150 checks over 10 sessions that show them missing at least 2% less than the prior. Since 30 Dec 2026 every lean the arithmetic comes to is judged, stated or not, and a strength of lean that has been right less than half the time lately is not stated until its record shows 53% again.";

class BestcastError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "bestcast", /** @type {number} */ status = 400) {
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
  constructor(/** @type {ConstructorArgs} */ { horizon, consensus = null, market, docs, playbook = null, now = () => Date.now(), log = console, isTradingDay = weekday }) {
    this.horizon = horizon;
    this.consensus = consensus;
    this.market = market;
    this.docs = docs;
    this.playbook = playbook;
    this.now = now;
    this.log = log;
    this.isTradingDay = isTradingDay;
    this._model = null;
    /** @type {Map<string, Call> | null} */
    this._map = null;
    /** @type {Call[]} */
    this._pending = [];
    /** @type {Map<string, { at: number, view: Hv }>} */ this._cache = new Map();
    /** @type {Map<string, Hv>} */ this._latest = new Map(); // symbol → the newest view made (the Desk's table)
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
      const shares = B.seedShares(this._model, /** @type {Parameters<typeof B.seedShares>[1]} */ (/** @type {unknown} */ ([...this._recs().values()]))); // once: the sessions of the kept forecasts
      const help = Object.values(this._model.h).every((x) => x.help && x.help.seeded) ? 0 : B.seedHelp(this._model, typeof this.docs.items === "function" ? this.docs.items("evidence_calls") || [] : [], istDate(this.now())); // once: the evidence desk's
      if (shares || help) this._saveModel();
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
  async _read(/** @type {string} */ symbol) {
    /** @template T @param {() => T} fn @returns {Promise<Awaited<T> | null>} */
    const safe = async (fn) => {
      try {
        return await fn();
      } catch (_) {
        return null;
      }
    };
    // the consensus reads the forecaster's view itself (cached for 15 s), so the two calls share one reading of Zerodha
    const cv = this.consensus ? await safe(() => /** @type {Consensus} */ (this.consensus).view(symbol)) : null;
    const hv = await safe(() => this.horizon.view(symbol));
    return { hv: /** @type {Hv | null} */ (/** @type {unknown} */ (hv)), cv: /** @type {Cons | null} */ (/** @type {unknown} */ (cv)) };
  }

  /** The combined forecast for one stock now. `keep`: record it for checking (once per stock per 5-minute bar). */
  async view(/** @type {string} */ symbol, /** @type {{ keep?: boolean }} */ { keep = true } = {}) {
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
      if (this._latest.size > 120) this._latest.delete(/** @type {string} */ (this._latest.keys().next().value));
    }
    return out;
  }

  /** @returns {Hv} */
  _build(/** @type {string} */ symbol, /** @type {Hv} */ hv, /** @type {Cons | null} */ cv, /** @type {number} */ now, /** @type {boolean} */ keep) {
    const model = this.model();
    const circuit = null; // the forecasts combined already stay inside the day's price band (the forecaster's live update keeps them there)
    /** @type {Shown[]} */ const horizons = [];
    for (const key of B.KEYS) {
      const c = B.candidatesOf(/** @type {Parameters<typeof B.candidatesOf>[0]} */ (/** @type {unknown} */ ({ hv, cv, key, now })));
      if (!c) continue;
      const w = B.weightsOf(model, key, c.cands, c.updateLeads);
      const scale = B.scaleOf(model, key, Math.min(2, Math.floor((now % BAR) / 100000)));
      // 15 Dec 2026: `raw` is the combination as weighed; `shown` is the same with the size of its move calibrated on the record
      const raw = B.combine(c.cands, /** @type {Weights} */ (w.used), { scale, nowPrice: c.nowPrice, circuit });
      // 30 Dec 2026: …and stated: a lean the record speaks against is held back (`held` says on what record)
      const shown = /** @type {Stated | null} */ (/** @type {unknown} */ (B.withHelp(model, key, /** @type {Parameters<typeof B.withHelp>[2]} */ (B.stated(model, key, /** @type {Parameters<typeof B.stated>[2]} */ (/** @type {unknown} */ (B.combine(c.cands, /** @type {Weights} */ (w.used), { scale, nowPrice: c.nowPrice, circuit, beta: w.beta }))))), c.help)));
      if (!shown) continue;
      const prior = B.combine(c.cands, w.prior, { scale, nowPrice: c.nowPrice });
      const lead = B.combine(c.cands, w.lead, { scale, nowPrice: c.nowPrice });
      const learned = w.learned ? B.combine(c.cands, w.learned, { scale, nowPrice: c.nowPrice }) : null;
      const sum = B.summaryOf(model, key);
      const tierRec = shown.lean !== "none" && !shown.helped && sum && sum.byTier[shown.tier] ? sum.byTier[shown.tier] : null;
      horizons.push({
        key,
        minutes: c.minutes,
        minutesAhead: Math.max(1, Math.round((Date.parse(/** @type {string} */ (c.at)) - now) / 60000)),
        at: /** @type {string} */ (c.at),
        h: c.h,
        from: c.nowPrice,
        ...shown,
        help: c.help,
        weights: Object.entries(/** @type {Record<string, number>} */ (w.used))
          .filter(([, v]) => v > 0.005)
          .sort((a, b) => b[1] - a[1])
          .map(([k, v]) => ({ key: k, name: B.NAMES[k], weight: r4(v) })),
        learnedLeads: w.leads,
        // 15 Dec 2026: what the forecast starts from ("live": the price traded now; "bar": the last bar's close, when no fresh
        // price is at hand), what leads it ("learned" weights, the trusted forecast "carried" onto the price now, or the
        // "prior" as it stood at the bar's close) and how much of its move the record lets it keep
        basis: c.live ? "live" : "bar",
        by: w.by,
        moveKept: w.beta,
        parts: Object.fromEntries(Object.entries(c.cands).map(([k, x]) => [k, { price: x.price, low: x.low, high: x.high, pUp: r4(x.pUp) }])),
        // how often a lean this strong has been right on this desk (null until there is a record)
        tierRecord: tierRec && tierRec.calls >= 20 ? tierRec : null,
        record: sum,
      });
      if (keep) this._keep(symbol, now, c, shown, prior, learned, lead, raw);
    }
    if (!horizons.length) return { available: false, reason: "The session is too close to its end for a 5- or 15-minute forecast." };
    this._flush();
    return {
      available: true,
      price: horizons[0].from,
      livePrice: hv.livePrice || null,
      anchor: hv.anchor || null,
      sigmaPct: hv.sigmaPct ?? null,
      ahead: hv.ahead ? { ...hv.ahead, stay: SURE.around(hv.ahead.stay, Number(horizons[0].from)) } : null, // how far it may go in the next hour and by the close, and the pace of the day (market/aheadrange.js)
      horizons,
      notes: [...(hv.notes || []), ...(cv && cv.offForm ? ["Today is off-form: the forecasts are missing clearly more than usual, so no lean is stronger than slight in the consensus."] : [])],
    };
  }

  _keep(/** @type {string} */ symbol, /** @type {number} */ now, /** @type {CandidatesOfOut} */ c, /** @type {Stated} */ shown, /** @type {CombineOut | null} */ prior, /** @type {CombineOut | null} */ learned, /** @type {CombineOut | null} */ lead = null, /** @type {CombineOut | null} */ raw = null) {
    const slot = Math.floor(now / BAR);
    // 15 Dec 2026: once per THIRD of the bar, not once per bar — a stock watched on the Desk is checked in the middle and at
    // the end of the bar too (the sweep still makes one forecast per bar, in the first third)
    const ph = Math.min(2, Math.floor((now % BAR) / 100000));
    const id = `${symbol}|${c.key}|${slot}${ph ? `|${ph}` : ""}`;
    const recs = this._recs();
    if (recs.has(id)) return;
    const r = {
      id,
      symbol,
      key: c.key,
      date: istDate(now),
      at: iso(now),
      targetAt: Date.parse(/** @type {string} */ (c.at)),
      h: c.h,
      nowPrice: c.nowPrice,
      sigmaPct: c.sigmaPct,
      preds: Object.fromEntries(Object.entries(c.cands).map(([k, x]) => [k, x.price])),
      prior: prior ? prior.price : null,
      learned: learned ? learned.price : null,
      lead: lead ? lead.price : null,
      raw: raw ? raw.price : null,
      ph,
      shown: { price: shown.price, low: shown.low, high: shown.high, lean: shown.lean, tier: shown.tier, pUp: shown.pUp },
      ...(shown.would ? { would: { lean: shown.would.lean, tier: shown.would.tier } } : {}), // a lean held back is still judged
      ...(c.help ? { help: c.help } : {}), // …and so is the evidence desk's, stated or not
      ...(shown.helped ? { helped: true } : {}),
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
    /** @type {Map<string, CleanBar[] | null>} */ const barsOf = new Map();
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
      B.learn(model, /** @type {Parameters<typeof B.learn>[1]} */ (/** @type {unknown} */ (r)), bar.c, r.date);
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
  board(/** @type {{ prices?: Record<string, number> | null }} */ { prices = null } = {}) {
    return { asOf: iso(this.now()), rows: this.rows({ prices }), record: this.record(), rule: RULE, checkRule: CHECK_RULE };
  }

  /** The latest forecast of every followed stock, without the record (11 Dec 2026: the Watchlist reads these every few seconds). */
  rows(/** @type {{ prices?: Record<string, number> | null }} */ { prices = null } = {}) {
    const now = this.now();
    return this.watching().map((s) => {
      const v0 = this._latest.get(s);
      if (!v0 || !v0.available) return { symbol: s, available: false, reason: "No forecast yet: the next comes a minute after the next 5-minute bar closes." };
      // 15 Dec 2026: a row's forecast was made up to five minutes ago; with the price traded NOW at hand it is carried onto it
      // (the share of its move that the time left stands for), so the table never shows a forecast "from" a price that has gone
      const v = this._carried(v0, prices ? prices[s] : null, now);
      const age = now - Date.parse(/** @type {string} */ (v0.asOf));
      const h5 = /** @type {Shown[]} */ (v.horizons).find((x) => x.key === "5") || null;
      const h15 = /** @type {Shown[]} */ (v.horizons).find((x) => x.key === "15") || null;
      const cut = (/** @type {Shown | null} */ x) => (x ? { minutesAhead: Math.max(0, Math.round((Date.parse(x.at) - now) / 60000)), at: x.at, price: x.price, low: x.low, high: x.high, pct: x.pct, pUp: x.pUp, lean: x.lean, tier: x.tier, from: x.from, passed: Date.parse(x.at) <= now } : null);
      return { symbol: s, available: true, asOf: v.asOf, ageMin: Math.round(age / 60000), price: v.price, h5: cut(h5), h15: cut(h15) };
    });
  }

  /**
   * A kept view with each forecast carried onto `price` (the price traded now), or the view itself when there is nothing to carry.
   * @returns {Hv}
   */
  _carried(/** @type {Hv} */ v, /** @type {number | null} */ price, /** @type {number} */ now) {
    if (!num(price) || price <= 0 || !v || !Array.isArray(v.horizons)) return v;
    const made = Date.parse(/** @type {string} */ (v.asOf));
    const horizons = v.horizons.map((/** @type {Shown} */ x) => {
      const at = Date.parse(x.at);
      if (!num(x.from) || !(x.from > 0) || !(at > now) || !(at > made) || Math.abs(price - x.from) < 0.025) return x;
      // 31 Dec 2026: stated as the round states it (server/market/bestcast.js finish, stated): a lean the record holds back came out in the
      // table five minutes later as a plain "up, 60%", and one against the shown price stood there too
      const was = x.would || x.own || x;
      const c = B.carry({ price: x.price, low: x.low, high: x.high, pUp: num(was.pUp) ? was.pUp : x.pUp }, { anchor: x.from, nowPrice: price, fl: Math.max(0.05, Math.min(1, (at - now) / (at - made))) });
      if (!c) return x;
      const round05 = onBand; // the stock's own price step (30 Dec 2026; it was 5 paise for every stock)
      const p = Math.max(c.pUp, 1 - c.pUp);
      const at05 = /** @type {number} */ (round05(/** @type {number} */ (c.price)));
      const against = (c.pUp >= 0.5 && at05 < price - 0.025) || (c.pUp < 0.5 && at05 > price + 0.025);
      const tier = against ? "none" : p >= 0.7 ? "strong" : p >= 0.6 ? "clear" : p >= 0.54 ? "slight" : "none";
      const { would, held, own, helped, ...rest } = x;
      return /** @type {Shown} */ (/** @type {unknown} */ (B.withHelp(this.model(), x.key, B.stated(this.model(), x.key, /** @type {Parameters<typeof B.stated>[2]} */ (/** @type {unknown} */ ({ ...rest, from: price, price: at05, low: c.low === null ? null : round05(c.low), high: c.high === null ? null : round05(c.high), pct: r4(((/** @type {number} */ (c.price) - price) / price) * 100), pUp: r4(c.pUp), lean: tier === "none" ? "none" : c.pUp >= 0.5 ? "up" : "down", tier, carried: true }))), x.help)));
    });
    return { ...v, price, horizons };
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
          /** @type {string} */
          this._prunedOn = today;
          this._prune();
        }
        if (min >= 15 * 60 + 40 && this._taughtOn !== today) {
          /** @type {string} */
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
    const line = (/** @type {string} */ key) => {
      const s = B.summaryOf(this.model(), key);
      if (!s || !s.checks) return `- ${key} minutes: no forecast checked yet.`;
      return `- ${key} minutes: ${s.checks} checks over ${s.sessions} sessions — skill against "no change" ${num(s.skill) ? `${Math.round(s.skill * 100)}%` : "—"}; stated leans right ${pc(s.leanRight)} (${s.leanCalls} calls); the 70% band held ${pc(s.bandHeld)}; ${s.learnedLeads ? "the LEARNED weights lead" : "the prior leads while the learned weights prove themselves"}${s.leanHeld && s.leanHeld.length ? `; ${s.leanHeld.join(" and ")} leans are HELD BACK (right less than half the time lately), so no such lean is stated` : ""}.`;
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

module.exports = { Bestcast, MODEL, CALLS, RULE, CHECK_RULE, SECTION };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./ai/playbook").Playbook>} Playbook */
/** @typedef {InstanceType<typeof import("./consensus").Consensus>} Consensus */
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./horizon").Horizon>} Horizon3 */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {import("./market/bestcast").CandidatesOfOut} CandidatesOfOut */
/** @typedef {import("./market/bestcast").CombineOut} CombineOut */
/** @typedef {import("./market/bestcast").HeldOfOut} HeldOfOut */
/** @typedef {import("./market/bestcast").StatedWould} StatedWould */
/** @typedef {import("./market/horizon").CleanBar} CleanBar */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {{ id: string, topic: string, title: string, stance: string, side: string, text: string, weight?: number, counts?: boolean }} Note */
/** @typedef {{ horizon: Horizon3, consensus?: Consensus | null, market: MarketService, docs: FileDocs, playbook?: Playbook | null, now?: () => number, log?: Log, isTradingDay?: (d: string) => boolean }} ConstructorArgs */
/** @typedef {{ available: boolean, anchor?: { at: string, price: number } | null, sigmaPct?: number | null, ahead?: (NonNullable<ReturnType<typeof import("./market/aheadrange").aheadOf>> & { stay?: ReturnType<typeof import("./market/sure").stayOf> }) | null, livePrice?: { price: number, stale: boolean } | null, horizons?: Shown[], nowcast?: { available: boolean, leads: boolean, horizons?: Horizon2[] }, notes?: (string | Note)[], symbol?: string, asOf?: string, rule?: string, checkRule?: string, record?: RecordOut, price?: number, reason?: string, closed?: boolean }} Hv */
/** @typedef {{ price: number, low: number | null, high: number | null, pct?: number | null, pUp: number, lean: string, tier: string, held?: HeldOfOut | null, would?: StatedWould, own?: { lean: string, tier: string, pUp: number }, helped?: Helped, key: string, minutes?: number, minutesAhead?: number, at: string, h?: number, from?: number, help?: string | null, weights?: { key: string, name: string, weight: number }[], learnedLeads?: boolean, basis?: string, by?: string, moveKept?: number, parts?: Record<string, unknown>, tierRecord?: { calls: number, right: number | null } | null, record?: ReturnType<typeof B.summaryOf>, carried?: boolean }} Shown */
/** @typedef {{ by: string, calls: number, right: number, sessions: number, t: null }} Helped */
/** @typedef {{ minutes?: number, at: string, price: number, pct?: number, low: number, high: number, pUp: number, key: string, parts?: { evidence: Evidence } }} Horizon2 */
/** @typedef {{ lean: string, tier: string, pUp: number, pDown: number }} Evidence */
/** @typedef {NonNullable<ReturnType<Bestcast["record"]>>} RecordOut */
/** @typedef {NonNullable<ReturnType<Bestcast["status"]>>} StatusOut */
/** @typedef {{ id: string, symbol: string, key: string, date: string, at: string, targetAt: number, h?: number, nowPrice: number, sigmaPct?: number | null, preds: Record<string, number>, prior: number | null, learned: number | null, lead: number | null, raw: number | null, ph: number, shown: { price: number, low: number | null, high: number | null, lean: string, tier: string, pUp: number }, would?: { lean: string, tier: string }, help?: string | null, helped?: boolean, settled: boolean, void?: boolean, actual?: number }} Call a kept forecast, checked later */
/** @typedef {{ available: boolean, horizons: Horizon2[], offForm?: boolean }} Cons the consensus's view */
/** @typedef {Parameters<typeof B.combine>[1]} Weights */
/** @typedef {Omit<Shown, "key" | "at">} Stated a forecast as market/bestcast states it, before it gets its place */
