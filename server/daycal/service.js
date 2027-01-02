"use strict";
// The calendar that fills itself (2 January 2027, the owner: "on each date … all details which are required for trading … so that by seeing
// calendar itself we can get all details … fetch daily at 8:30 AM and 8:30 PM").
//
//   TWICE A DAY  at 8:30 AM and 8:30 PM India time, every day of the week, the supervisor runs fill(). A run that was missed (the server was
//                off, a deploy) is made up as soon as the server is back; a source that failed is asked again 10 and 20 minutes later.
//   AHEAD        NSE's board meetings and results, ex-dates, coming public issues; releases and decisions in India, the US and elsewhere, with
//                the forecast and the last figure; the US market's holidays and the results of its largest companies.
//   ON THE DAY   the headlines that mattered, large bulk and block deals, and the day's figures: indices, VIX, FII and DII, GIFT Nifty, crude,
//                gold, the rupee, Wall Street.
//   KEPT         one record a month (market/daycal/<YYYY-MM>.json), each source's entries apart. A source that fails, or sends far fewer rows
//                than it had, never empties a day. A meeting that moved leaves its old date, because its own source no longer has it there.
//                A day that is over is only added to.
//
// It reads the market only: no account, no order, no AI. Which stocks are the reader's own is added when the page asks, and never stored.

const S = require("./sources");
const { scheduled } = require("./schedule");
const { istDate, r2, num } = require("../figures");

const DIR = "market/daycal";
const STATE = `${DIR}/state.json`;
const SLOTS = ["08:30", "20:30"];
const IST = 5.5 * 3600000;
const DAY = 86400000;
const RETRY_MS = 10 * 60000;
const AWAY = "Zerodha is not connected";
const TRIES = 3;
const AHEAD_DAYS = 120;
const REFUSED_FOR = 7 * DAY; // a source the owner's plan does not include is asked once a week
const PER_DAY = 400; // entries of one source on one day, at most
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const NSE = "https://www.nseindia.com/api";
const WEEK = "https://nfs.faireconomy.media/ff_calendar_thisweek.json";
const plus = (/** @type {string} */ d, /** @type {number} */ n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const dmy = (/** @type {string} */ d) => d.split("-").reverse().join("-");
const keyOf = (/** @type {Entry} */ e) => `${e.k}|${e.s || ""}|${e.c || e.t}`;

/** The kinds, in the order a day shows them, with what each means to an intraday trade. @type {{ id: string, label: string, short: string, means: string }[]} */
const KINDS = [
  { id: "india", label: "India: data and policy", short: "India", means: "Quick moves in the minutes around the time given. What comes after 3:30 PM is met by the next session's open." },
  { id: "results", label: "Results", short: "Results", means: "The price can jump the minute the result is out, past a stop. Levels and forecasts do not know the result." },
  { id: "exdate", label: "Ex-dates", short: "Ex-date", means: "The price opens lower by what is paid or split; that fall is not selling, and yesterday's levels no longer line up." },
  { id: "us", label: "US: data, results, holidays", short: "US", means: "It comes after our close: an intraday trade does not meet it, the next morning's open does." },
  { id: "world", label: "Rest of the world", short: "World", means: "It reaches our market through the index futures and the rupee." },
  { id: "board", label: "Other board meetings", short: "Board", means: "Fund raising, buybacks and bonus issues are decided here; the outcome can come during the session." },
  { id: "ipo", label: "Public issues", short: "IPO", means: "Money moves to large issues while they are open. It has no measured effect on a single stock's day." },
  { id: "deal", label: "Large bulk and block deals", short: "Deals", means: "Known after the close. A large seller may not be finished the next day." },
  { id: "news", label: "News: India and companies", short: "News", means: "" },
  { id: "wnews", label: "News: US and the world", short: "World news", means: "" },
];
const LABEL = Object.fromEntries(KINDS.map((k) => [k.id, k]));

class DayCalendar {
  constructor(/** @type {Deps} */ { docs, fetchImpl = null, filings = () => null, news = null, global = null, holidays = null, market = null, setup = null, list = () => [], isTradingDay = () => true, lastSession = (d) => d, connected = () => false, now = () => Date.now(), log = console }) {
    this.docs = docs;
    this.fetch = fetchImpl;
    this.filings = filings;
    this.news = news;
    this.global = global;
    this.holidays = holidays;
    this.market = market;
    this.setup = setup;
    this.list = list;
    this.isTradingDay = isTradingDay;
    this.lastSession = lastSession;
    this.connected = connected;
    this.now = now;
    this.log = log;
    /** @type {Map<string, Month>} */ this._months = new Map();
    /** @type {State | null} */ this._s = null;
    /** @type {Promise<unknown> | null} */ this._busy = null;
  }

  /* ------------------------------------------------------------------------------------------ the record */
  /** @returns {State} */
  _state() {
    if (!this._s) this._s = { slot: "", at: "", tries: 0, sources: {}, runs: [], rev: 0, ...(this.docs.read(STATE, null) || {}) };
    return /** @type {State} */ (this._s);
  }
  /** @returns {Month} */
  _month(/** @type {string} */ ym) {
    let m = this._months.get(ym);
    if (!m) {
      const r = this.docs.read(`${DIR}/${ym}.json`, null);
      m = r && r.days ? /** @type {Month} */ (r) : { v: 1, days: {} };
      if (this._months.size > 30) this._months.clear();
      this._months.set(ym, m);
    }
    return m;
  }
  fingerprint() {
    return `${this._state().rev}|${istDate(this.now())}`;
  }

  /* ------------------------------------------------------------------------------------------ when */
  /** The last of the two moments that has passed: "2027-01-02 20:30". */
  slot(now = this.now()) {
    const t = new Date(now + IST).toISOString();
    const hm = t.slice(11, 16);
    const day = t.slice(0, 10);
    const s = SLOTS.filter((x) => x <= hm).pop();
    return s ? `${day} ${s}` : `${plus(day, -1)} ${SLOTS[1]}`;
  }
  next(now = this.now()) {
    const [day, hm] = this.slot(now).split(" ");
    return hm === SLOTS[0] ? `${day} ${SLOTS[1]}` : `${plus(day, 1)} ${SLOTS[0]}`;
  }
  /** For the supervisor: why a run is due now, or "". */
  due() {
    const s = this._state();
    const slot = this.slot();
    if (s.slot !== slot) return `the reading of ${slot} is not made`;
    const waits = Date.parse(s.at) + RETRY_MS <= this.now();
    // the owner signs in to Zerodha after the morning's reading: what waited for it is read then
    if (waits && s.sources.figures && s.sources.figures.error === AWAY && this.connected()) return "Zerodha is connected now";
    const failed = Object.values(s.sources).filter((x) => x.error && !x.refused && x.error !== AWAY).length;
    if (failed && s.tries < TRIES && waits) return `${failed} source${failed === 1 ? "" : "s"} to ask again`;
    return "";
  }

  /* ------------------------------------------------------------------------------------------ the sources */
  async _json(/** @type {string} */ url, /** @type {Record<string, string>} */ headers = {}) {
    if (!this.fetch) throw new Error("nothing is read from outside here");
    const res = await this.fetch(url, { headers: { "User-Agent": UA, Accept: "application/json, text/plain, */*", "Accept-Language": "en-US,en;q=0.9", ...headers }, redirect: "follow", signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`it answered HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > 8 * 1024 * 1024) throw new Error("the answer is larger than expected");
    try {
      return JSON.parse(text);
    } catch (_) {
      throw new Error("it did not answer with data");
    }
  }
  /**
   * What is read, in turn. `to`: until which day the source knows everything, so that what it no longer names there is taken out; without it a
   * reading only adds. @returns {Source[]}
   */
  _sources() {
    const today = istDate(this.now());
    const nse = { Referer: "https://www.nseindia.com/" };
    const far = plus(today, AHEAD_DAYS);
    const fmp = (/** @type {string} */ path) => {
      const g = this.global;
      if (!g || !g.configured()) return null;
      return async () => g.extra(path);
    };
    const eco = fmp(`/economic-calendar?from=${plus(today, -2)}&to=${plus(today, 30)}`);
    const earn = fmp(`/earnings-calendar?from=${today}&to=${plus(today, 30)}`);
    return [
      { id: "nse-events", label: "NSE: board meetings and results", read: async () => ({ rows: S.meetings(await this._json(`${NSE}/event-calendar?index=equities`, nse)), to: "last" }) },
      { id: "nse-actions", label: "NSE: ex-dates", read: async () => ({ rows: S.actions(await this._json(`${NSE}/corporates-corporateActions?index=equities&from_date=${dmy(today)}&to_date=${dmy(far)}`, nse)), to: far }) },
      { id: "nse-ipo", label: "NSE: public issues", read: async () => ({ rows: S.issues(await this._json(`${NSE}/all-upcoming-issues?category=ipo`, nse)) }) },
      { id: "filings", label: "NSE: filings of the day", read: async () => ({ rows: this._filed() }) },
      { id: "economy", label: "World economic calendar, this week", read: async () => ({ rows: S.week(await this._json(WEEK)) }) },
      ...(eco ? [{ id: "fmp-economy", label: "FMP: economic calendar", plan: true, read: async () => ({ rows: S.economy(await eco()), to: plus(today, 30) }) }] : []),
      ...(earn ? [{ id: "fmp-results", label: "FMP: US results", plan: true, read: async () => ({ rows: S.usResults(await earn()), to: plus(today, 30) }) }] : []),
      { id: "us-holidays", label: "Nasdaq: holidays", read: async () => ({ rows: this._usHolidays() }) },
      { id: "news", label: "News of the day", read: async () => ({ rows: [plus(today, -1), today].flatMap((d) => this._news(d)) }) },
      { id: "figures", label: "Zerodha: the market's figures", kite: true, read: async () => this._figures(today) },
    ];
  }
  /** Board meetings, ex-dates and large deals from the exchange's own feeds, which the server reads all day (filings.js). @returns {Entry[]} */
  _filed() {
    const f = this.filings();
    if (!f) return [];
    /** @type {Entry[]} */ const out = f.ahead().map((i) => {
      const res = i.kind === "board" && /result/i.test(i.title);
      return { d: i.day, k: i.kind === "action" ? "exdate" : res ? "results" : "board", s: i.sym, t: i.title.slice(0, 120), w: res || (i.kind === "action" && S.RESCALED.test(i.title)) ? 2 : 1, co: i.company.slice(0, 60), l: i.link };
    });
    /** @type {Map<string, { e: Entry, net: number }>} */ const deals = new Map();
    for (const i of f.recent(4)) {
      if (!["bulk", "block"].includes(i.kind) || !i.sym || !i.value || !i.day) continue;
      const key = `${i.day}|${i.sym}|${i.text}`;
      const had = deals.get(key) || deals.set(key, { e: { d: i.day, k: "deal", s: i.sym, t: "", w: 1, co: i.company, o: i.kind }, net: 0 }).get(key);
      if (!had) continue;
      had.net += i.side === "buy" ? i.value : -i.value;
      had.e.c = `deal-${i.sym}-${i.text}`.slice(0, 120);
      had.e.n = i.text.replace(/^By /, "").slice(0, 90);
    }
    // a client who bought and sold the same shares that day has only traded them: what is left over counts, from ₹25 crore
    const big = [...deals.values()].filter((x) => Math.abs(x.net) >= 25e7).sort((a, b) => Math.abs(b.net) - Math.abs(a.net));
    /** @type {Record<string, number>} */ const many = {};
    for (const { e, net } of big) if ((many[e.d] = (many[e.d] || 0) + 1) <= 15) out.push({ ...e, v: Math.round(net / 1e7), t: `${net > 0 ? "Bought" : "Sold"} for ₹${Math.round(Math.abs(net) / 1e7).toLocaleString("en-IN")} crore` });
    return out;
  }
  /** @returns {Entry[]} */
  _usHolidays() {
    const years = this.holidays ? this.holidays.snapshot().nasdaq.years : {};
    return Object.values(years).flatMap((y) => S.usHolidays(y.entries || []));
  }
  /** The headlines of one day that mattered most: told by several sources, marked as high impact, or about policy and results. @returns {Entry[]} */
  _news(/** @type {string} */ d) {
    if (!this.news) return [];
    const feed = this.news;
    const start = Date.parse(`${d}T00:00:00Z`) - IST;
    // by the three hours: the hub gives at most 200 at a time, and a busy day has more
    const all = Array.from({ length: 8 }, (_, i) => start + (i * DAY) / 8).flatMap((t) => feed.feed({ from: new Date(t).toISOString(), to: new Date(t + DAY / 8 - 1).toISOString(), limit: 200 }).items).filter((it) => it.type !== "filing" && it.lang !== "hi");
    const mark = (/** @type {NewsItem} */ it) => it.also.length * 2 + (it.reading.impact === "high" ? 3 : it.reading.impact === "medium" ? 1 : 0) + (it.cats.some((c) => ["results", "regulatory", "macro", "order", "action"].includes(c)) ? 1 : 0) + (it.reading.relevant ? 1 : -3);
    /** @type {Entry[]} */ const out = [];
    for (const [k, most] of /** @type {[string, number][]} */ ([["news", 14], ["wnews", 8]])) {
      const world = (/** @type {NewsItem} */ it) => !it.reading.symbols.length && it.cats.some((c) => ["global", "commodity", "currency"].includes(c)) && !it.cats.includes("macro");
      const l = all.filter((it) => world(it) === (k === "wnews") && mark(it) > 0).sort((a, b) => mark(b) - mark(a) || (String(a.at) < String(b.at) ? 1 : -1)).slice(0, most);
      for (const it of l) {
        const at = new Date(Date.parse(String(it.at || it.seenAt)) + IST).toISOString().slice(11, 16);
        out.push({ d, k, c: it.id, t: String(it.title).slice(0, 180), w: mark(it) >= 6 ? 2 : 1, s: it.reading.symbols[0] || undefined, at, o: `${it.sourceLabel}${it.also.length ? ` and ${it.also.length} more` : ""}`.slice(0, 70), l: /^https?:\/\//.test(String(it.link)) ? String(it.link).slice(0, 500) : "" });
      }
    }
    return out;
  }
  /** The market's own figures: each past session's indices, and the morning's or the evening's readings of today. */
  async _figures(/** @type {string} */ today) {
    /** @type {Record<string, Figures>} */ const facts = {};
    const of = (/** @type {string} */ d) => facts[d] || (facts[d] = {});
    const m = this.market;
    if (!m || !this.connected()) throw new Error(AWAY);
    const hm = new Date(this.now() + IST).toISOString().slice(11, 16);
    const over = hm >= "15:45";
    /** @type {string[]} */ const bad = [];
    for (const [id, sym] of [["nifty", "NIFTY 50"], ["bank", "NIFTY BANK"], ["vix", "INDIA VIX"]]) {
      try {
        const c = (await m.daily(sym)).candles.slice(-320);
        for (let i = 1; i < c.length; i += 1) {
          const d = String(c[i].t).slice(0, 10);
          if (d > today || (d === today && !over) || !(c[i - 1].c > 0)) continue;
          of(d)[/** @type {"nifty"} */ (id)] = [r2(c[i].c), r2((c[i].c / c[i - 1].c - 1) * 100), ...(id === "vix" ? [] : [r2(((c[i].h - c[i].l) / c[i - 1].c) * 100)])];
        }
      } catch (err) {
        bad.push(`${sym}: ${String((err && err.message) || err).slice(0, 80)}`);
      }
    }
    try {
      const x = await m.context();
      const rows = (x.items || []).filter((i) => ["gift", "usdinr", "crude", "gold"].includes(i.id) && num(i.changePct)).map((i) => [i.id, r2(i.last), r2(i.changePct)]);
      if (rows.length && (over || hm < "09:15") && this.isTradingDay(today)) of(today)[over ? "after" : "before"] = /** @type {[string, number, number][]} */ (rows);
    } catch (err) {
      bad.push(`world prices: ${String((err && err.message) || err).slice(0, 80)}`);
    }
    const s = this.setup ? this.setup.view() : null;
    if (s && s.ban && s.ban.date) of(s.ban.date).ban = s.ban.symbols.slice(0, 40);
    const fd = s && s.flows ? S.dayOf(s.flows.date) : "";
    if (fd) of(fd).flows = [s.flows.fii ? r2(s.flows.fii.net) : null, s.flows.dii ? r2(s.flows.dii.net) : null];
    const h = this.global && this.global.configured() ? await this.global.history().catch(() => null) : null;
    for (const id of ["spx", "ixic"]) {
      const l = (h && h[id]) || [];
      for (let i = Math.max(1, l.length - 300); i < l.length; i += 1) if (l[i - 1].c > 0) of(l[i].d)[/** @type {"spx"} */ (id)] = [l[i].c, r2((l[i].c / l[i - 1].c - 1) * 100)];
    }
    if (bad.length === 3 && !Object.keys(facts).length) throw new Error(bad[0]);
    return { rows: [], facts, note: bad.join("; ") };
  }

  /* ------------------------------------------------------------------------------------------ a run */
  /** Read every source (or, on a second try, those that failed) into the record. One run at a time. */
  fill({ trigger = "itself" } = {}) {
    if (!this._busy) this._busy = this._fill(trigger).finally(() => (this._busy = null));
    return this._busy;
  }
  async _fill(/** @type {string} */ trigger) {
    const s = this._state();
    const slot = this.slot();
    const again = s.slot === slot && trigger === "itself";
    const began = this.now();
    const today = istDate(began);
    let changed = false;
    let added = 0;
    let gone = 0;
    for (const src of this._sources()) {
      const st = s.sources[src.id] || (s.sources[src.id] = { label: src.label });
      st.label = src.label;
      if (again && !st.error) continue;
      if (st.refused && src.plan && this.now() - Date.parse(st.at || "0") < REFUSED_FOR) continue;
      st.at = new Date(this.now()).toISOString();
      try {
        const got = await src.read();
        /** @type {Set<string>} */ const dirty = new Set();
        const r = this._put(src.id, got, today, dirty);
        added += r.added;
        gone += r.gone;
        for (const ym of dirty) this.docs.write(`${DIR}/${ym}.json`, this._month(ym)); // at once: a month read by a page meanwhile is this one
        changed = changed || dirty.size > 0;
        Object.assign(st, { ok: st.at, error: "", refused: false, rows: got.rows.length, note: [r.short ? `it sent ${got.rows.length} rows where it had ${r.had}: nothing was taken out` : "", got.note || ""].filter(Boolean).join("; ") });
      } catch (err) {
        const said = String((err && err.name === "TimeoutError" ? "no answer within 20 seconds" : err && err.message) || err).slice(0, 180);
        // a plan that does not include it is the owner's choice, not a fault to try again
        Object.assign(st, { error: said, refused: Boolean(src.plan && /plan|subscri|premium|exclusive|402|403|upgrade|restricted/i.test(said)) });
      }
    }
    const failed = Object.values(s.sources).filter((x) => x.error && !x.refused).length;
    s.tries = s.slot === slot ? s.tries + 1 : 1;
    s.slot = slot;
    s.at = new Date(this.now()).toISOString();
    if (changed) s.rev += 1;
    s.runs = [{ at: s.at, slot, by: trigger, added, gone, failed, ms: this.now() - began }, ...s.runs].slice(0, 40);
    this.docs.write(STATE, s);
    this.log.log(`[daycal] ${slot}: ${added} added, ${gone} taken out, ${failed} source${failed === 1 ? "" : "s"} failed`);
    return s.runs[0];
  }
  /** One source's reading into the months it touches. */
  _put(/** @type {string} */ id, /** @type {Got} */ { rows, to, facts }, /** @type {string} */ today, /** @type {Set<string>} */ dirty) {
    let added = 0;
    let gone = 0;
    /** @type {Map<string, Entry[]>} */ const by = new Map();
    for (const e of rows) (by.get(e.d) || /** @type {Entry[]} */ (by.set(e.d, []).get(e.d))).push(e);
    const until = to === "last" ? [...by.keys()].sort().pop() || "" : to || "";
    /** @type {string[]} */ const span = [];
    for (let d = today; until && d <= until && span.length < 400; d = plus(d, 1)) span.push(d);
    const at = (/** @type {string} */ d) => this._month(d.slice(0, 7)).days[d];
    const had = span.reduce((a, d) => a + ((at(d) && at(d).e[id]) || []).length, 0);
    const now = span.reduce((a, d) => a + (by.get(d) || []).length, 0);
    const short = had >= 20 && now < had / 2; // half an answer is no proof that the rest was called off
    for (const d of new Set([...by.keys(), ...span])) {
      const fresh = (by.get(d) || []).slice(0, PER_DAY).map(({ d: _d, ...e }) => /** @type {Entry} */ (JSON.parse(JSON.stringify({ ...e, l: e.l || undefined, n: e.n || undefined, co: e.co || undefined, at: e.at || undefined }))));
      const day = at(d);
      const old = (day && day.e[id]) || [];
      const names = new Set(fresh.map(keyOf));
      const keep = until && !short && d >= today && d <= until ? [] : old.filter((e) => !names.has(keyOf(e)));
      const next = [...fresh, ...keep].slice(0, PER_DAY * 2);
      if (JSON.stringify(next) === JSON.stringify(old) || (!next.length && !old.length)) continue;
      const before = new Set(old.map(keyOf));
      added += [...names].filter((k) => !before.has(k)).length;
      gone += old.length - old.filter((e) => names.has(keyOf(e)) || keep.includes(e)).length;
      const m = this._month(d.slice(0, 7));
      const x = m.days[d] || (m.days[d] = { e: {} });
      if (next.length) x.e[id] = next;
      else delete x.e[id];
      dirty.add(d.slice(0, 7));
    }
    for (const [d, f] of Object.entries(facts || {})) {
      const m = this._month(d.slice(0, 7));
      const x = m.days[d] || (m.days[d] = { e: {} });
      const next = { ...(x.f || {}), ...f };
      if (JSON.stringify(next) === JSON.stringify(x.f || {})) continue;
      x.f = next;
      dirty.add(d.slice(0, 7));
    }
    return { added, gone, had, short };
  }

  /* ------------------------------------------------------------------------------------------ what the page asks */
  /** What is known from the published schedules, by day. @returns {Map<string, Entry[]>} */
  _plan(/** @type {number} */ year) {
    if (!this._planned || this._planned.year !== year) {
      /** @type {Map<string, Entry[]>} */ const by = new Map();
      for (const e of scheduled({ year, isWorkday: this.isTradingDay, lastSession: this.lastSession })) (by.get(e.d) || /** @type {Entry[]} */ (by.set(e.d, []).get(e.d))).push(e);
      this._planned = { year, by };
    }
    return this._planned.by;
  }
  /** One day's entries, each thing once: the source with more to say is kept. @returns {Entry[]} */
  entries(/** @type {string} */ d) {
    const day = this._month(d.slice(0, 7)).days[d];
    const e = day ? day.e : {};
    const live = d === istDate(this.now()) ? { ...e, news: this._today(d) || e.news } : e;
    /** @type {Map<string, Entry>} */ const by = new Map();
    /** @type {Map<string, string>} */ const from = new Map();
    for (const id of ["nse-events", "nse-actions", "fmp-economy", "economy", "filings", "nse-ipo", "fmp-results", "us-holidays", "news"]) {
      for (const x of live[id] || []) {
        const key = ["results", "board", "exdate"].includes(x.k) ? `${x.k}|${x.s}` : `${x.c || x.t}|${x.s || ""}`;
        const had = by.get(key);
        if (!had) {
          by.set(key, x);
          from.set(key, id);
        } else if (x.k === "exdate" && from.get(key) === id) by.set(key, { ...had, t: `${had.t} · ${x.t}`.slice(0, 200), w: Math.max(had.w, x.w) }); // a dividend and a bonus on one day
        else if (!had.l && x.l && ["results", "board", "exdate"].includes(x.k)) by.set(key, { ...had, l: x.l });
      }
    }
    for (const x of this._plan(Number(d.slice(0, 4))).get(d) || []) if (!by.has(`${x.c}|`)) by.set(`${x.c}|`, x);
    // a stock whose results come that day is not listed a second time under its other business
    return [...by.values()].filter((x) => x.k !== "board" || !by.has(`results|${x.s}`));
  }
  /** Today's headlines as they stand now, looked at again at most once a minute. */
  _today(/** @type {string} */ d) {
    const now = this.now();
    if (!this._live || this._live.d !== d || now - this._live.at > 60000) {
      let list = null;
      try {
        list = this._news(d);
      } catch (err) {
        this.log.error(`[daycal] today's news: ${(err && err.message) || err}`);
      }
      this._live = { d, at: now, list: list && list.length ? list : null };
    }
    return this._live.list;
  }
  /** Which stocks come first: the reader's own, then NIFTY 50, then NIFTY 500. */
  _rank(/** @type {Set<unknown>} */ mine) {
    const [a, b] = [new Set(this.list("nifty50")), new Set(this.list("nifty500"))];
    return (/** @type {string | undefined} */ s) => (!s ? 4 : mine.has(s) ? 0 : a.has(s) ? 1 : b.has(s) ? 2 : 3);
  }
  /** The year for the month grid: for each day, its lines in short, how many of each kind, and how NIFTY closed. */
  year(/** @type {number} */ year, mine = new Set()) {
    const rank = this._rank(mine);
    /** @type {Record<string, { lines: Line[], n: Record<string, number>, nifty?: number | null, w: number }>} */ const out = {};
    for (let d = `${year}-01-01`; d <= `${year}-12-31`; d = plus(d, 1)) {
      const all = this.entries(d);
      const rec = this._month(d.slice(0, 7)).days[d];
      const f = rec && rec.f;
      if (!all.length && !(f && f.nifty)) continue;
      /** @type {Record<string, number>} */ const n = {};
      for (const e of all) n[e.k] = (n[e.k] || 0) + 1;
      /** @type {Line[]} */ const lines = [];
      for (const e of all) if (["india", "us", "world"].includes(e.k) && e.w >= 2 && e.c !== "us-rate") lines.push({ k: e.k, t: e.t, w: e.w, ...(e.at ? { at: e.at } : {}), ...(e.rule ? { rule: true } : {}) });
      for (const k of ["results", "exdate"]) {
        const l = all.filter((e) => e.k === k).sort((a, b) => rank(a.s) - rank(b.s) || b.w - a.w || String(a.s).localeCompare(String(b.s)));
        if (l.length) lines.push({ k, t: `${LABEL[k].short}${l.length > 2 ? ` ${l.length}` : ""}: ${l.slice(0, 3).map((e) => e.s).join(", ")}`, w: l.some((e) => rank(e.s) < 2) ? 2.5 : 1.5, mine: l.some((e) => mine.has(e.s)) || undefined });
      }
      for (const k of ["ipo", "deal"]) if (n[k]) lines.push({ k, t: k === "ipo" && n[k] === 1 ? /** @type {Entry} */ (all.find((e) => e.k === k)).t : `${LABEL[k].short} ${n[k]}`, w: 1 });
      const top = all.filter((e) => e.k === "news" || e.k === "wnews").sort((a, b) => b.w - a.w)[0];
      if (top) lines.push({ k: top.k, t: top.t.slice(0, 90), w: 0.5 });
      lines.sort((a, b) => b.w - a.w);
      out[d] = { lines: lines.slice(0, 7), n, w: Math.max(0, ...all.map((e) => (["india", "us", "world"].includes(e.k) ? e.w : 1))), ...(f && f.nifty ? { nifty: f.nifty[1] } : {}) };
    }
    return out;
  }
  /** Everything about one day. */
  day(/** @type {string} */ d, mine = new Set()) {
    const rank = this._rank(mine);
    const all = this.entries(d);
    const rec = this._month(d.slice(0, 7)).days[d];
    const order = (/** @type {Entry} */ a, /** @type {Entry} */ b) => (["results", "exdate", "board"].includes(a.k) ? rank(a.s) - rank(b.s) || b.w - a.w || String(a.s).localeCompare(String(b.s)) : ["news", "wnews"].includes(a.k) ? b.w - a.w || String(b.at).localeCompare(String(a.at)) : String(a.at || "99").localeCompare(String(b.at || "99")) || b.w - a.w);
    return {
      date: d,
      groups: KINDS.map((k) => {
        const rows = all.filter((e) => e.k === k.id).sort(order);
        return { ...k, total: rows.length, rows: rows.slice(0, 250).map(({ d: _d, c: _c, k: _k, v: _v, ...e }) => ({ ...e, ...(e.s && mine.has(e.s) ? { mine: true } : {}) })) };
      }).filter((g) => g.total),
      figures: (rec && rec.f) || null,
      status: this.status(),
    };
  }
  status() {
    const s = this._state();
    const on = (/** @type {string} */ x) => `${x.replace(" ", "T")}:00+05:30`;
    return {
      at: s.at || null,
      next: on(this.next()),
      running: Boolean(this._busy),
      sources: Object.entries(s.sources).map(([id, x]) => ({ id, label: x.label, ok: !x.error, at: x.ok || null, rows: x.rows || 0, error: x.error || "", refused: Boolean(x.refused), note: x.note || "" })),
    };
  }
  /** For the server's own report: how the last runs went. Names and counts only. */
  health() {
    const s = this._state();
    return { slot: s.slot, tries: s.tries, runs: s.runs.slice(0, 4), sources: this.status().sources.map(({ id, ok, rows, error, refused, note }) => ({ id, ok, rows, error, refused, note })) };
  }
}

module.exports = { DayCalendar, KINDS, SLOTS, DIR, STATE };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./schedule").Entry} Entry */
/** @typedef {{ nifty?: (number | null)[], bank?: (number | null)[], vix?: (number | null)[], spx?: (number | null)[], ixic?: (number | null)[], flows?: (number | null)[], ban?: string[], before?: [string, number, number][], after?: [string, number, number][] }} Figures */
/** @typedef {{ v: number, days: Record<string, { e: Record<string, Entry[]>, f?: Figures }> }} Month */
/** @typedef {{ label: string, at?: string, ok?: string, error?: string, refused?: boolean, rows?: number, note?: string }} SourceState */
/** @typedef {{ slot: string, at: string, tries: number, rev: number, sources: Record<string, SourceState>, runs: { at: string, slot: string, by: string, added: number, gone: number, failed: number, ms: number }[] }} State */
/** @typedef {{ rows: Entry[], to?: string, facts?: Record<string, Figures>, note?: string }} Got */
/** @typedef {{ id: string, label: string, plan?: boolean, kite?: boolean, read: () => Promise<Got> }} Source */
/** @typedef {{ k: string, t: string, w: number, at?: string, rule?: boolean, mine?: boolean }} Line */
/** @typedef {{ id: string, title: string, type: string, lang?: string, link?: string, at?: string | null, seenAt?: string, sourceLabel: string, cats: string[], also: unknown[], reading: { impact: string, relevant: boolean, symbols: string[] } }} NewsItem */
/**
 * @typedef {{
 *   docs: Pick<InstanceType<typeof import("../docs").FileDocs>, "read" | "write">, fetchImpl?: Function | null,
 *   filings?: () => { ahead: () => Filed[], recent: (days: number) => Filed[] } | null,
 *   news?: { feed: (a: { from: string, to: string, limit: number }) => { items: NewsItem[] } } | null,
 *   global?: { configured: () => boolean, extra: (path: string) => Promise<unknown>, history: () => Promise<Record<string, { d: string, c: number }[]> | null> } | null,
 *   holidays?: { snapshot: () => { nasdaq: { years: Record<string, { entries: { date: string, name: string, kind: string }[] }> } } } | null,
 *   market?: { daily: (s: string) => Promise<{ candles: { t: string, h: number, l: number, c: number }[] }>, context: () => Promise<{ items: { id: string, last?: number | null, changePct?: number | null }[] }> } | null,
 *   setup?: { view: () => any } | null, list?: (id: string) => string[], isTradingDay?: (d: string) => boolean, lastSession?: (d: string) => string,
 *   connected?: () => boolean, now?: () => number, log?: import("../types/http").Log
 * }} Deps
 */
/** @typedef {{ kind: string, sym: string, company: string, title: string, text: string, link: string, day: string, value?: number, side?: string }} Filed */
