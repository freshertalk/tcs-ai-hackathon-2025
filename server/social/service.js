"use strict";
// Social Media for DrishtiAI: an aggregator of the owner's chosen sources — news sites, Google News
// searches, X accounts, YouTube channels, Reddit communities, NSE's announcements — turned into
// organised information for the trading desk and handed to the AI Engine.
//
//   collect   each source is read on its own interval (feeds.js), new items are kept once (by their
//             id or link), and the last four days are kept (at most 800 items)
//   organise  every item gets the rules' reading (extract.js): stocks, sectors, event, tone, impact,
//             relevance — software only, instant and free. The default AI model (ai/social.js) is
//             asked only when it is needed: an item that matters (your open positions, tracked stocks,
//             or high impact) whose meaning the rules cannot settle (an unclear tone, no stock named
//             for a market-wide event, an unverified social post about a stock) — within an hourly
//             budget. The brief is written by the rules; the AI brief only on request (or by itself,
//             when that is switched on)
//   use       the organised picture (mood, stock radar, sectors, events, alerts, the AI brief) is on
//             the Social Media page, and its signal goes to the NSE forecast, the Intraday plans and
//             TradeAI
//
// Access is by official means only: RSS feeds and X's API with the owner's own token (kept encrypted,
// never shown again). It never logs in to a platform with a password. Read-only: no order, no post.
// New items are announced as an "items" event (app.js: the page's live stream and the news alerts).

const crypto = require("node:crypto");
const { EventEmitter } = require("node:events");
const { readSource, cleanValue, KINDS } = require("./feeds");
const { peek } = require("../docs");
const { PRESETS, HUB, SPARES, DEAD, MIN_EVERY, minEvery } = require("./sources");
const { CATEGORIES, OFFICIAL, catsOf, langOf, hindiSymbols, Stories } = require("./tags");
const { isRoutine } = require("../mail-facts");
const { SECTORS, buildIndex, enrich, aggregate, readingOf, deskBrief } = require("./extract");

const SETTINGS = "social/settings.json";
const FEED = "social/feed.json";
const BRIEF = "social/brief.json";
const ITEMS = "news_items"; // one database record for each headline
const KEEP_ITEMS = 800; // of the sources the desk's signal counts
const KEEP_HUB = 3000; // of the hub's other sources
const KEEP_FILED = 1500; // of NSE's filings
const KEEP_MS = 4 * 86400000;
const AT_ONCE = 8; // sources read at the same time
const OLD_MS = 10 * 86400000; // a feed whose newest item is older than this is not being written any more
const OPEN_AFTER = 5; // failures in a row: the source rests, and is tried once an hour
const REST_MS = 3600000;
const SNIPPET = 280;
const IST = 5.5 * 3600000;
const FILED_ID = "nse-filings";
const MARKS = "social/marks.json"; // each person's saved headlines, muted sources and what was read
const AI_MODES = ["smart", "all", "off"];
const NEEDS_EVENT = ["policy", "regulatory", "macro", "results", "corporate", "order", "rating"];

const DEFAULT_SECTORS = Object.keys(SECTORS);
const NEWEST = (/** @type {ReadItem} */ a, /** @type {ReadItem} */ b) => (b.at || "").localeCompare(a.at || "");
const id8 = () => crypto.randomBytes(5).toString("hex");
// a headline as compared for repeats: letters and digits only
const normTitle = (/** @type {string} */ t) => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 140);
const hash = (/** @type {string} */ s) => crypto.createHash("sha1").update(String(s)).digest("hex").slice(0, 16);

class SocialService extends EventEmitter {
  constructor(/** @type {ConstructorArgs} */ { docs, secrets, fetchImpl = globalThis.fetch, now = () => Date.now(), market = null, ai = null, log = console }) {
    super();
    /** @type {(() => Promise<string[]> | string[]) | null} */ this.focusSymbols = null; // set by app.js: async () => the symbols of the open positions
    this.docs = docs;
    this.secrets = secrets;
    this.fetch = fetchImpl;
    this.now = now;
    this.market = market;
    this.ai = ai;
    /** @type {{ of: ReadItem[], map: Map<string, { it: ReadItem, r: ReadingOfOut }[]> } | null} */ this._stocks = null;
    this.log = log;
    this._index = null;
    /** @type {Map<string, Promise<number>>} */ this._reading = new Map(); // source id → its read on the way
    /** @type {ReadItem[] | null} */ this._items = null; // every headline kept, newest first; a new array whenever something changed
    /** @type {{ of: ReadItem[], list: ReadItem[] } | null} */ this._counted = null;
    /** @type {{ of: ReadItem[], list: ReadItem[][] } | null} */ this._told = null;
    /** @type {Map<string, Promise<unknown>>} */ this._explaining = new Map();
    /** @type {{ ids: Set<string>, titles: Map<string, number>, stories: InstanceType<typeof Stories>, at: number } | null} */ this._known = null;
    /** @type {{ it: ReadItem, here: number, first: boolean }[]} */ this._news = []; // kept a moment ago, about to be announced
    /** @type {{ out: number[], late: number[] }} */ this._delay = { out: [], late: [] }; // ms from "the answer is here" to "sent to the screens"; and from "published" to "here"
  }

  /* ---------------------------------------------------------------------------- the headlines kept */
  /** Every headline, newest first: read from the database once, then kept in memory. Never to be changed in place. */
  _all() {
    if (!this._items) {
      let list = typeof this.docs.items === "function" ? this.docs.items(ITEMS) : [];
      const old = this.docs.read(FEED, null);
      if (!list.length && old && Array.isArray(old.items) && old.items.length) {
        // the feed used to be one record with everything in it
        list = old.items;
        this.docs.putItems(ITEMS, list);
        const { items, ...rest } = old;
        this.docs.write(FEED, rest);
      }
      this._items = list.sort(NEWEST);
      if (this.docs.kind === "mongodb" && /** @type {any} */ (this.docs).db) {
        const col = /** @type {any} */ (this.docs).db.collection(ITEMS);
        if (typeof col.createIndex === "function") for (const k of [{ at: -1 }, { "rules.symbols": 1, at: -1 }, { sourceId: 1, at: -1 }]) Promise.resolve(col.createIndex(k)).catch(() => {});
      }
    }
    return /** @type {ReadItem[]} */ (this._items);
  }
  /** Every headline still kept, to look at only (newsbook.js). */
  kept() {
    return this._all();
  }
  /** The headlines the desk's signal is made of: the sources it was measured with. The hub's other sources and NSE's filings are shown, not counted. */
  _votes() {
    const all = this._all();
    if (!this._counted || this._counted.of !== all) this._counted = { of: all, list: all.filter((it) => !it.hub && it.type !== "filing") };
    return this._counted.list;
  }
  /** Some headlines changed or came: saved, sorted, and the oldest over the limits let go. */
  _keep(/** @type {ReadItem[]} */ put) {
    const now = this.now();
    const ids = new Set(put.map((it) => it.id));
    const left = { votes: KEEP_ITEMS, hub: KEEP_HUB, filing: KEEP_FILED };
    /** @type {string[]} */ const gone = [];
    const all = [...put, ...this._all().filter((it) => !ids.has(it.id))].sort(NEWEST);
    this._items = all.filter((it) => {
      const kind = it.type === "filing" ? "filing" : it.hub ? "hub" : "votes";
      if (now - Date.parse(it.at || it.seenAt) <= KEEP_MS && left[kind] > 0) {
        left[kind] -= 1;
        return true;
      }
      gone.push(it.id);
      return false;
    });
    const out = new Set(gone);
    this.docs.putItems(ITEMS, put.filter((it) => !out.has(it.id)));
    if (gone.length) this.docs.removeItems(ITEMS, gone);
  }
  /** What is already here, to know a repeat: ids, each source's own titles of a day, and the day's stories. Made anew every hour. */
  _seenBefore() {
    const now = this.now();
    if (!this._known || now - this._known.at > 3600000) {
      const k = { ids: new Set(), titles: new Map(), stories: new Stories(), at: now };
      for (const it of this._all().slice().reverse()) {
        k.ids.add(it.id);
        const t = Date.parse(it.at || it.seenAt);
        if (now - t >= 86400000) continue;
        k.titles.set(`${it.sourceId}|${normTitle(it.title)}`, t);
        if (!it.dup) k.stories.place(it);
      }
      this._known = k;
    }
    return this._known;
  }

  /** The hub's own sources, added once to the owner's list (app.js, at the start). One the owner removes later stays removed. */
  startHub() {
    const s = this._raw();
    if (s.hub >= 2) return false;
    const second = s.hub === 1; // it has the first list: what gave nothing there is switched off, and Google News stands in
    if (second) {
      for (const x of s.sources) {
        const nothing = !x.state || !x.state.newest || this.now() - Date.parse(x.state.newest) > OLD_MS;
        if (x.hub && x.enabled !== false && nothing && DEAD.includes(x.value)) x.enabled = false;
      }
    }
    for (const p of second ? SPARES() : HUB) {
      if (s.sources.some((/** @type {ReadSource | RawSource} */ x) => x.type === p.type && x.value.toLowerCase() === p.value.toLowerCase())) continue;
      s.sources.push({ id: id8(), type: p.type, value: p.value, label: p.label, enabled: true, hub: true, lang: p.lang || "", everyMin: p.everyMin || minEvery(p.type, p.value), state: {} });
    }
    s.hub = 2;
    this._save(s);
    return true;
  }

  /* ---------------------------------------------------------------------------- settings */
  _raw() {
    let s = this.docs.read(SETTINGS, null);
    if (!s) {
      s = { sources: PRESETS.filter((p) => p.on).map((p) => ({ id: id8(), type: p.type, value: p.value, label: p.label, enabled: true, everyMin: MIN_EVERY[p.type], state: {} })), sectors: DEFAULT_SECTORS, keywords: [], watch: [], creds: {}, aiMode: "smart", aiPerHour: 4, aiBriefAuto: false, alertMe: true };
      this.docs.write(SETTINGS, s);
    }
    return s;
  }
  _save(/** @type {ReadOut | RawOut} */ s) {
    this.docs.write(SETTINGS, s);
  }
  _xToken() {
    const c = this._raw().creds || {};
    if (!c.x) return "";
    try {
      return this.secrets.decrypt(c.x);
    } catch (_) {
      return "";
    }
  }

  /** What the page shows: everything but the secrets. */
  settings() {
    const s = this._raw();
    const xSet = Boolean(s.creds && s.creds.x);
    return {
      sources: s.sources.map((/** @type {ReadSource | RawSource} */ x) => ({ id: x.id, type: x.type, value: x.value, label: x.label, enabled: x.enabled !== false, everyMin: x.everyMin, lastAt: x.state.lastAt || null, lastOk: x.state.lastOk || null, error: x.state.error || "", count: x.state.count || 0, needsKey: x.type === "x" && !xSet })),
      sectors: s.sectors,
      keywords: s.keywords,
      watch: s.watch,
      aiOn: this._aiMode(s) !== "off",
      aiMode: this._aiMode(s),
      aiPerHour: s.aiPerHour,
      aiBriefAuto: s.aiBriefAuto === true,
      alertMe: s.alertMe !== false,
      creds: { x: xSet },
      kinds: KINDS,
      sectorList: Object.entries(SECTORS).map(([id, x]) => ({ id, name: x.name })),
      presets: [...PRESETS, ...HUB].filter((p) => !s.sources.some((/** @type {RawSource | ReadSource} */ x) => x.type === p.type && x.value.toLowerCase() === p.value.toLowerCase())).map(({ type, value, label, group }) => ({ type, value, label, group })),
      aiReady: Boolean(this.ai && this.ai.social && this.ai.social.ready()),
    };
  }

  /** How the AI is used here: "smart" (only when needed — the default), "all" market items, or "off". */
  _aiMode(/** @type {ReadOut | RawOut} */ s) {
    if (AI_MODES.includes(s.aiMode)) return s.aiMode;
    return s.aiOn === false ? "off" : "smart";
  }

  setSettings(/** @type {{ sectors?: unknown, keywords?: unknown, watch?: string | string[], aiOn?: unknown, aiMode?: unknown, aiPerHour?: unknown, aiBriefAuto?: unknown, alertMe?: unknown }} */ { sectors, keywords, watch, aiOn, aiMode, aiPerHour, aiBriefAuto, alertMe } = {}) {
    const s = this._raw();
    if (sectors !== undefined) s.sectors = (Array.isArray(sectors) ? sectors : []).filter((x) => SECTORS[x]);
    if (keywords !== undefined) s.keywords = (Array.isArray(keywords) ? keywords : String(keywords).split(",")).map((x) => String(x).trim().slice(0, 40)).filter(Boolean).slice(0, 40);
    if (watch !== undefined) s.watch = (Array.isArray(watch) ? watch : String(watch).split(/[\s,]+/)).map((x) => String(x).trim().toUpperCase()).filter((x) => /^[A-Z][A-Z0-9&-]{1,19}$/.test(x)).slice(0, 60);
    if (aiOn !== undefined) s.aiMode = aiOn ? (this._aiMode(s) === "off" ? "smart" : this._aiMode(s)) : "off";
    if (aiMode !== undefined) {
      if (!AI_MODES.includes(/** @type {string} */ (aiMode))) throw Object.assign(new Error("The AI mode is smart, all or off."), { status: 400 });
      s.aiMode = aiMode;
    }
    if (aiBriefAuto !== undefined) s.aiBriefAuto = Boolean(aiBriefAuto);
    if (alertMe !== undefined) s.alertMe = Boolean(alertMe);
    if (aiPerHour !== undefined) {
      const n = Math.round(Number(aiPerHour));
      if (!(n >= 0 && n <= 200)) throw Object.assign(new Error("AI batches an hour: 0 to 200."), { status: 400 });
      s.aiPerHour = n;
    }
    this._save(s);
    return this.settings();
  }

  /** The owner's X API Bearer Token (or its removal). Never returned. */
  setCreds(/** @type {{ xToken?: string, remove?: unknown }} */ { xToken, remove } = {}) {
    const s = this._raw();
    s.creds = s.creds || {};
    if (remove === "x") delete s.creds.x;
    else if (xToken !== undefined) {
      const t = String(xToken || "").trim();
      if (!/^[A-Za-z0-9%._~+/=-]{30,400}$/.test(t)) throw Object.assign(new Error("That does not look like an X API Bearer Token (it is long — copy it whole from developer.x.com)."), { status: 400 });
      s.creds.x = this.secrets.encrypt(t);
      for (const src of s.sources) if (src.type === "x") src.state = { ...src.state, error: "" };
    }
    this._save(s);
    return this.settings();
  }

  addSource(/** @type {{ type?: string, value?: string, label?: string, everyMin?: unknown }} */ { type, value, label, everyMin } = {}) {
    const s = this._raw();
    const v = cleanValue(/** @type {string} */ (type), /** @type {string} */ (value));
    if (s.sources.some((/** @type {ReadSource | RawSource} */ x) => x.type === type && x.value.toLowerCase() === v.toLowerCase())) throw Object.assign(new Error("That source is already in the list."), { status: 400 });
    if (s.sources.length >= 80) throw Object.assign(new Error("At most 80 sources."), { status: 400 });
    const least = minEvery(/** @type {string} */ (type), v);
    const every = Math.max(least, Math.min(240, Math.round(Number(everyMin) || least)));
    const hub = HUB.some((p) => p.type === type && p.value.toLowerCase() === v.toLowerCase()); // an offer of the hub stays outside the signal
    s.sources.push({ id: id8(), type, value: v, label: String(label || "").trim().slice(0, 80) || `${KINDS[/** @type {string} */ (type)].name} · ${v}`.slice(0, 80), enabled: true, ...(hub ? { hub: true } : {}), everyMin: every, state: {} });
    this._save(s);
    return this.settings();
  }

  updateSource(/** @type {string} */ id, /** @type {{ enabled?: boolean, label?: string, everyMin?: unknown }} */ { enabled, label, everyMin } = {}) {
    const s = this._raw();
    const src = s.sources.find((/** @type {ReadSource} */ x) => x.id === id);
    if (!src) throw Object.assign(new Error("That source is not in the list."), { status: 404 });
    if (enabled !== undefined) {
      src.enabled = Boolean(enabled);
      if (src.enabled) src.state = { ...src.state, fails: 0, waitUntil: 0, lastAt: null }; // switched on by hand: tried at once
    }
    if (label !== undefined) src.label = String(label).trim().slice(0, 80) || src.label;
    if (everyMin !== undefined) src.everyMin = Math.max(minEvery(src.type, src.value), Math.min(240, Math.round(Number(everyMin) || src.everyMin)));
    this._save(s);
    return this.settings();
  }

  removeSource(/** @type {string} */ id) {
    const s = this._raw();
    if (!s.sources.some((/** @type {ReadSource} */ x) => x.id === id)) throw Object.assign(new Error("That source is not in the list."), { status: 404 });
    s.sources = s.sources.filter((/** @type {ReadSource} */ x) => x.id !== id);
    this._save(s);
    return this.settings();
  }

  /* ---------------------------------------------------------------------------- collecting */
  /** The headlines and what is noted beside them (when last read, the AI's count). */
  _feed() {
    const f = this.docs.read(FEED, null) || {};
    return { items: this._all(), polledAt: f.polledAt || null, aiAt: f.aiAt || null, ai: f.ai || { hour: "", batches: 0 } };
  }

  /** The same, of the headlines the desk's signal counts. */
  _seen() {
    return { ...this._feed(), items: this._votes() };
  }

  /**
   * The relevant items of the feed by stock, in the feed's own order. Made once for each state of the feed: the lists of stocks ask for one
   * stock after another, and each of them copied and read the whole feed (1.7 s in which the server answered nobody, 1 Jan 2027).
   * @returns {Map<string, { it: ReadItem, r: ReadingOfOut }[]>}
   */
  _byStock() {
    const items = this._votes();
    if (this._stocks && this._stocks.of === items) return this._stocks.map;
    /** @type {Map<string, { it: ReadItem, r: ReadingOfOut }[]>} */ const map = new Map();
    for (const it of items) {
      const r = readingOf(it);
      if (!r.relevant) continue;
      for (const sym of new Set(r.symbols)) {
        const rows = map.get(sym);
        if (rows) rows.push({ it, r });
        else map.set(sym, [{ it, r }]);
      }
    }
    this._stocks = { of: items, map };
    return map;
  }

  async _indexNow() {
    if (this._index && this.now() - this._index.at < 6 * 3600000) return this._index.idx;
    /** @type {import("../market/service").ListRow[]} */ let list = [];
    try {
      list = this.market && this.market.instruments ? await this.market.instruments() : [];
    } catch (_) {
      list = [];
    }
    const idx = buildIndex(list.filter((x) => x.k !== "INDEX"));
    this._index = { at: this.now(), idx };
    return idx;
  }

  /**
   * Read every source that is due (or all, with force), each on its own: what one brings is kept and shown at once, and one that fails or hangs
   * keeps nobody waiting. A source already being read is waited for, not read twice.
   */
  async poll(/** @type {{ force?: boolean }} */ { force = false } = {}) {
    const now = this.now();
    const due = this._raw().sources.filter((/** @type {ReadSource | RawSource} */ x) => x.enabled !== false && !(force ? false : !this._due(x, now)));
    if (!due.length) return { read: 0, added: 0 };
    const index = await this._indexNow();
    const wait = due.slice();
    let added = 0;
    const lane = async () => {
      for (let src = wait.shift(); src; src = wait.shift()) {
        let job = this._reading.get(src.id);
        if (!job) {
          const one = /** @type {ReadSource} */ (src);
          job = this._readOne(one, index).finally(() => this._reading.delete(one.id));
          this._reading.set(src.id, job);
        }
        added += await job;
      }
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, due.length) }, lane));
    this._announce();
    return { read: due.length, added };
  }

  /** Is it time to read this source? After a failure it is tried again later and later; after five in a row it rests for an hour between tries. */
  _due(/** @type {ReadSource | RawSource} */ src, /** @type {number} */ now) {
    const st = src.state || {};
    if (this._reading.has(src.id)) return false;
    if (!st.lastAt) return true;
    if (st.waitUntil && now < st.waitUntil) return false;
    return now - Date.parse(st.lastAt) >= src.everyMin * 60000 || Boolean(st.fails && st.waitUntil);
  }

  async _readOne(/** @type {ReadSource} */ src, /** @type {import("./extract").IndexOut} */ index) {
    const at = this.now();
    const t0 = performance.now();
    const r = await readSource(src, { fetchImpl: this.fetch, xToken: this._xToken() });
    const here = performance.now();
    const fresh = this._take(src, r, index, at);
    if (fresh.length) {
      if (!this._news.length) setImmediate(() => this._announce()); // what arrives in the same instant is told in one note
      const first = !(src.state && src.state.lastOk); // a first reading brings a day's old headlines: no measure of how late news comes
      this._news.push(...fresh.map((it) => ({ it, here, first })));
    }
    // the list as it is now: what the owner changed meanwhile stays
    const s = this._raw();
    const c = s.sources.find((/** @type {ReadSource} */ x) => x.id === src.id);
    if (c) {
      const fails = r.error ? (c.state.fails || 0) + 1 : 0;
      const pause = !r.error ? 0 : Math.max((r.waitSec || 0) * 1000, fails >= OPEN_AFTER ? REST_MS : Math.min(REST_MS, 60000 * 2 ** (fails - 1)));
      const newest = r.items.reduce((/** @type {string} */ a, /** @type {{ at: string | null }} */ x) => (x.at && x.at > a ? x.at : a), c.state.newest || "");
      c.state = { ...r.state, lastAt: new Date(at).toISOString(), lastOk: r.error ? c.state.lastOk || null : new Date(at).toISOString(), error: r.error, fails, waitUntil: pause ? at + Math.min(pause, 6 * REST_MS) : 0, ms: Math.round(here - t0), newest, count: (c.state.count || 0) + fresh.length };
      this._save(s);
    }
    this.docs.write(FEED, { ...(this.docs.read(FEED, null) || {}), polledAt: new Date(at).toISOString() });
    return fresh.length;
  }

  /** Tell the screens and the alerts what has just come, and note how long it took from the source's answer to this. */
  _announce() {
    const list = this._news.splice(0);
    if (!list.length) return;
    this.emit("items", list.map((x) => x.it));
    const t = performance.now();
    for (const { it, here, first } of list) {
      this._delay.out.push(t - here);
      if (!first && it.at && it.at !== it.seenAt) this._delay.late.push(Date.parse(it.seenAt) - Date.parse(it.at));
    }
    for (const k of /** @type {("out" | "late")[]} */ (["out", "late"])) this._delay[k] = this._delay[k].slice(-500);
  }

  /** What one source brought: new headlines, each with the rules' reading, its categories and language, and the story it repeats, if any. */
  _take(/** @type {ReadSource} */ src, /** @type {{ items: import("./feeds").Shape[] }} */ r, /** @type {import("./extract").IndexOut} */ index, /** @type {number} */ now) {
    const s = this._raw();
    const known = this._seenBefore();
    const seenAt = new Date(now).toISOString();
    /** @type {any[]} */ const fresh = [];
    for (const it of r.items) {
      const id = hash(`${src.type}|${it.key || it.link || it.title}`);
      if (known.ids.has(id)) continue;
      // an item older than the four days kept is skipped (a feed's back catalogue)
      if (it.at && now - Date.parse(it.at) > KEEP_MS) continue;
      // a story republished under a new id by the same source within a day is kept once
      const tk = `${src.id}|${normTitle(it.title)}`;
      if (normTitle(it.title) && now - (known.titles.get(tk) || -1e15) < 86400000) continue;
      // a feed that gives the day alone ("2 Jan") says midnight: what is new today came now. A clock that runs ahead is not believed either
      const t = it.at ? Date.parse(it.at) : NaN;
      const at = !Number.isFinite(t) || t > now || ((t + IST) % 86400000 === 0 && now - t < 86400000) ? seenAt : /** @type {string} */ (it.at);
      known.titles.set(tk, Date.parse(at));
      known.ids.add(id);
      const text = src.hub ? it.text.slice(0, SNIPPET) : it.text;
      /** @type {any} */ const item = { id, type: src.type, sourceId: src.id, sourceLabel: src.label, title: it.title, link: it.link, text, author: it.author, at, seenAt, metrics: it.metrics || null, ...(src.hub ? { hub: true } : {}) };
      const rules = enrich(item, { index, watch: s.watch, sectors: s.sectors, keywords: s.keywords });
      const dev = src.hub ? hindiSymbols(`${it.title} ${text}`).filter((x) => !rules.symbols.includes(x)) : [];
      if (dev.length) Object.assign(rules, { symbols: [...rules.symbols, ...dev].slice(0, 8), relevance: Math.max(45, rules.relevance), impact: rules.impact === "low" ? "medium" : rules.impact });
      fresh.push(this._mark({ ...item, rules }, known, src.lang, OFFICIAL.test(src.value) ? "official" : ""));
    }
    if (fresh.length) this._keep(/** @type {ReadItem[]} */ (fresh));
    return fresh;
  }
  /** Its categories and language, and `dup`: the id of the story already here that it repeats. */
  _mark(/** @type {any} */ it, /** @type {NonNullable<SocialService["_known"]>} */ known, lang = "", filedAs = "") {
    const words = `${it.title} ${it.text || ""}`;
    const dup = known.stories.place(it);
    const cats = catsOf(words, filedAs);
    // a hub headline that one of the categories claims (a regulator's order, the Fed, crude) is market news, whether or not it names a stock
    if (it.hub && it.type !== "filing" && cats[0] !== "market" && it.rules.relevance < 30) it = { ...it, rules: { ...it.rules, relevance: 30 } };
    return { ...it, cats, lang: lang || langOf(words), ...(dup ? { dup } : {}) };
  }

  /** NSE's filings as they are read (filings.js, which reads the exchange's feeds already): one more source of the hub, never read twice. */
  filed(/** @type {{ key: string, kind: string, sym: string, company: string, title: string, text: string, link: string, at: number }[]} */ items, /** @type {Record<string, string>} */ names = {}, { quiet = false } = {}) {
    const known = this._seenBefore();
    const now = this.now();
    const seenAt = new Date(now).toISOString();
    /** @type {ReadItem[]} */ const fresh = [];
    for (const f of items) {
      const id = hash(`filing|${f.key}`);
      if (known.ids.has(id) || now - f.at > KEEP_MS) continue;
      known.ids.add(id);
      const quiet = isRoutine(f);
      const title = `${f.company || f.sym}: ${f.title}`.slice(0, 220);
      const event = f.kind === "result" ? "results" : "corporate";
      fresh.push(this._mark({ id, type: "filing", hub: true, sourceId: FILED_ID, sourceLabel: `NSE · ${names[f.kind] || "filing"}`, title, link: f.link, text: f.text && f.text !== f.title ? f.text.slice(0, SNIPPET) : "", author: "", at: new Date(Math.min(f.at, now)).toISOString(), seenAt, metrics: null, rules: { symbols: f.sym ? [f.sym] : [], sectors: [], event, sentiment: 0, certainty: 1, movePct: null, impact: quiet ? "low" : "medium", relevance: quiet ? 20 : 50, terms: [], keywords: [] } }, known, "en", f.kind));
    }
    if (!fresh.length) return 0;
    this._keep(fresh);
    if (!quiet) this.emit("items", fresh);
    return fresh.length;
  }

  /**
   * Whether an item needs the AI model, or the rules' reading is enough (mode "smart"): it must matter
   * (it names one of your open positions or tracked stocks, or the rules rate it high impact) AND be
   * something the rules cannot settle — an unclear tone, a market-wide policy / results / regulatory
   * event with no stock named, or a social post about a stock (is it a rumour?).
   */
  needsAi(/** @type {ReadItem} */ it, /** @type {{ mode?: string, focus?: Set<string> }} */ { mode = "smart", focus = new Set() } = {}) {
    const r = it.rules;
    if (!r || it.ai || mode === "off") return false;
    if (mode === "all") return r.relevance >= 30;
    const yours = r.symbols.some((/** @type {string} */ x) => focus.has(x));
    if (r.relevance < (yours ? 25 : 45)) return false; // any item naming a stock you hold or track counts
    const matters = yours || r.impact === "high";
    if (!matters) return false;
    const unclear = (r.certainty !== undefined ? r.certainty < 0.5 : Math.abs(r.sentiment) < 0.34) || (!r.symbols.length && NEEDS_EVENT.includes(r.event)) || ((it.type === "x" || it.type === "reddit") && r.symbols.length > 0);
    return unclear;
  }

  /**
   * The default AI model reads the items that need it (needsAi), within the hourly budget (batches of
   * eight items an hour; each batch is one paid request). Everything else keeps the rules' reading.
   * Returns { read, batches, used, waiting } — 0 when AI is off, not set up, nothing needs it, or the budget is spent
   * @returns {Promise<ProcessResult>}
   */
  async process(/** @type {{ max?: number }} */ { max = 40 } = {}) {
    const s = this._raw();
    const mode = this._aiMode(s);
    if (mode === "off" || !this.ai || !this.ai.social || !this.ai.social.ready()) return { read: 0, batches: 0, used: [] };
    // the rules read every item for free; the AI reads some only when the owner lifted AI credit protection (or presses Digest now)
    if (this.ai.guard && !this.ai.guard.autoAllowed() && !this.ai.guard.clicked()) return { read: 0, batches: 0, used: [], held: true };
    const feed = this._seen();
    const hour = new Date(this.now()).toISOString().slice(0, 13);
    const spent = feed.ai.hour === hour ? feed.ai.batches : 0;
    const left = Math.max(0, (s.aiPerHour || 0) - spent);
    if (!left) return { read: 0, batches: 0, used: [] };
    let focus = new Set(s.watch);
    if (typeof this.focusSymbols === "function") {
      try {
        for (const x of (await this.focusSymbols()) || []) focus.add(x);
      } catch (_) {
        /* positions unavailable: the tracked stocks alone */
      }
    }
    // newest first, and only from the last day: old items are not worth a paid read
    const fresh = feed.items.filter((/** @type {ReadItem} */ x) => this.now() - Date.parse(x.at || x.seenAt) < 86400000);
    const todo = fresh.filter((/** @type {ReadItem} */ x) => this.needsAi(x, { mode, focus })).slice(0, Math.min(max, left * 8));
    if (!todo.length) return { read: 0, batches: 0, used: [] };
    const { results, used } = await this.ai.social.organise(todo.map((/** @type {ReadItem} */ x) => ({ id: x.id, title: x.title, text: x.text, source: x.sourceLabel, at: x.at })));
    const at = new Date(this.now()).toISOString();
    this._keep(this._all().filter((it) => results.has(it.id)).map((it) => ({ ...it, ai: { ...results.get(it.id), at } })));
    const batches = Math.ceil(todo.length / 8);
    const beside = this._feed();
    this.docs.write(FEED, { polledAt: beside.polledAt, aiAt: at, ai: { hour, batches: spent + batches, day: this._aiDay(beside.ai, batches) } });
    if (results.size) this.emit("organised", { count: results.size });
    return { read: results.size, batches, used };
  }

  /** Today's AI batches (IST day), kept beside the hourly count. */
  _aiDay(/** @type {ReadAi} */ ai, /** @type {number} */ add) {
    const day = new Date(this.now() + 5.5 * 3600000).toISOString().slice(0, 10);
    const d = ai && ai.day && ai.day.date === day ? ai.day : { date: day, batches: 0 };
    return { date: day, batches: d.batches + add };
  }
  _aiToday(/** @type {FeedAi | ReadAi} */ ai) {
    const day = new Date(this.now() + 5.5 * 3600000).toISOString().slice(0, 10);
    return ai && ai.day && ai.day.date === day ? ai.day.batches : 0;
  }

  /** The stored AI brief (any age), or null. */
  lastBrief() {
    return this.docs.read(BRIEF, null);
  }

  /** How many market-related items the AI has organised since `ms`. */
  aiReadSince(/** @type {number} */ ms) {
    return this._seen().items.filter((/** @type {ReadItem} */ it) => it.ai && it.ai.relevant && Date.parse(it.ai.at || 0) >= ms).length;
  }

  /* ---------------------------------------------------------------------------- reading */
  /** The feed's headlines by story: the first report of each, and the others that repeated it. Made once for each state of the feed. */
  _stories() {
    const all = this._all();
    if (!this._told || this._told.of !== all) {
      /** @type {Map<string, ReadItem[]>} */ const by = new Map();
      for (const it of all) (by.get(it.dup || it.id) || /** @type {ReadItem[]} */ (by.set(it.dup || it.id, []).get(it.dup || it.id))).push(it);
      this._told = { of: all, list: [...by.values()].map((l) => (l.length > 1 ? l.sort((a, b) => Number(Boolean(a.dup)) - Number(Boolean(b.dup)) || String(a.seenAt).localeCompare(String(b.seenAt))) : l)) };
    }
    return this._told.list;
  }

  /**
   * The live feed, newest first, one row a story with the other sources that carried it. Everything here is free and works with the AI off.
   * @param me   whose marks count (saved, muted, read); held and watch: that person's open positions and followed stocks
   */
  feed(/** @type {FeedAsk} */ { since = "", before = "", from = "", to = "", limit = 80, type = "", source = "", category = "", lang = "", sector = "", relevant = false, symbol = "", mine = "", show = "", q = "", me = "", held = [], watch = [] } = {}) {
    const f = this._feed();
    const m = this.marks(me);
    const lim = Math.max(1, Math.min(200, Number(limit) || 80));
    const needle = String(q || "").toLowerCase().trim();
    const sym = String(symbol || "").toUpperCase();
    const muted = new Set(source ? [] : m.muted); // a muted source asked for by name is shown
    const have = new Set(held);
    const follow = new Set([...watch, ...this._raw().watch]);
    const want = mine === "held" ? have : mine === "watch" ? follow : mine === "both" ? new Set([...have, ...follow]) : null;
    const gone = new Set(m.read);
    const day = Math.floor((this.now() + IST) / 86400000) * 86400000 - IST;
    if (from === "today") from = new Date(day).toISOString();
    const unread = (/** @type {ReadItem} */ it) => String(it.seenAt) > m.readAt && !gone.has(it.id);
    const fits = (/** @type {ReadItem} */ it) => {
      const at = it.at || it.seenAt;
      if (muted.has(it.sourceId)) return false;
      if (since && (it.seenAt || "") <= since) return false;
      if ((before && at >= before) || (from && at < from) || (to && at > to)) return false;
      if (type && it.type !== type) return false;
      if (source && it.sourceId !== source) return false;
      if (category && !this._cats(it).includes(category)) return false;
      if (lang && (it.lang || "en") !== lang) return false;
      if (show === "unread" && !unread(it)) return false;
      const r = readingOf(it);
      if (relevant && !r.relevant) return false;
      if (sector && !r.sectors.includes(sector)) return false;
      if (sym && !r.symbols.includes(sym)) return false;
      if (want && !r.symbols.some((/** @type {string} */ x) => want.has(x))) return false;
      return !needle || `${it.title} ${it.text} ${it.sourceLabel} ${r.symbols.join(" ")}`.toLowerCase().includes(needle);
    };
    /** @type {{ it: ReadItem, all: ReadItem[] }[]} */ const out = [];
    for (const all of show === "saved" ? m.saved.map((it) => [it]) : this._stories()) {
      const it = all.find(fits);
      if (it) out.push({ it, all: all.filter((x) => x !== it && !muted.has(x.sourceId)) });
    }
    out.sort((a, b) => NEWEST(a.it, b.it));
    const saved = new Set(m.saved.map((x) => x.id));
    const items = out.slice(0, lim).map(({ it, all }) => {
      const r = readingOf(it);
      return { ...this.shown(it, all), held: r.symbols.some((/** @type {string} */ x) => have.has(x)), watched: r.symbols.some((/** @type {string} */ x) => follow.has(x)), unread: unread(it), saved: saved.has(it.id) };
    });
    return { items, total: out.length, polledAt: f.polledAt, aiAt: f.aiAt, at: new Date(this.now()).toISOString(), muted: m.muted, categories: CATEGORIES.map(([id, name]) => ({ id, name })) };
  }
  _cats(/** @type {ReadItem} */ it) {
    return it.cats || catsOf(`${it.title} ${it.text || ""}`); // a headline kept since before the hub
  }
  /** One headline as the screens and the live stream show it. */
  shown(/** @type {ReadItem} */ it, /** @type {ReadItem[]} */ others = []) {
    const seen = new Set([it.sourceLabel]);
    const also = others.filter((x) => !seen.has(x.sourceLabel) && seen.add(x.sourceLabel)).map((x) => ({ source: x.sourceLabel, link: x.link, at: x.at }));
    return { ...it, cats: this._cats(it), lang: it.lang || "en", reading: readingOf(it), also: also.slice(0, 8) };
  }
  /** The newest headlines that name one stock, for the Desk's strip and the chat: every source, filings included. */
  newest(/** @type {string} */ symbol, /** @type {{ hours?: number, limit?: number }} */ { hours = 48, limit = 5 } = {}) {
    return this.feed({ symbol, from: new Date(this.now() - hours * 3600000).toISOString(), limit }).items;
  }

  /* ---------------------------------------------------------------------------- one person's marks */
  /** What one person saved, muted and read. */
  marks(/** @type {string} */ me) {
    const all = this.docs.read(MARKS, {}) || {};
    const m = (me && all[String(me).toLowerCase()]) || {};
    return { saved: /** @type {ReadItem[]} */ (m.saved || []), muted: /** @type {string[]} */ (m.muted || []), readAt: String(m.readAt || ""), read: /** @type {string[]} */ (m.read || []) };
  }
  /** Save or let go a headline, mute or unmute a source, mark some or all as read. A saved headline is kept after the feed has dropped it. */
  setMarks(/** @type {string} */ me, /** @type {{ save?: unknown, unsave?: unknown, mute?: unknown, unmute?: unknown, read?: unknown, readAll?: unknown }} */ { save, unsave, mute, unmute, read, readAll } = {}) {
    if (!me) throw Object.assign(new Error("Sign in first."), { status: 401 });
    const m = this.marks(me);
    if (save !== undefined && !m.saved.some((x) => x.id === save)) {
      const it = this._all().find((x) => x.id === save);
      if (!it) throw Object.assign(new Error("That headline is no longer in the feed."), { status: 404 });
      if (m.saved.length >= 300) throw Object.assign(new Error("At most 300 saved headlines: remove some first."), { status: 400 });
      m.saved = [it, ...m.saved];
    }
    if (unsave !== undefined) m.saved = m.saved.filter((x) => x.id !== unsave);
    if (mute !== undefined) {
      if (mute !== FILED_ID && !this._raw().sources.some((/** @type {ReadSource} */ x) => x.id === mute)) throw Object.assign(new Error("That source is not in the list."), { status: 404 });
      m.muted = [...new Set([...m.muted, String(mute)])].slice(0, 80);
    }
    if (unmute !== undefined) m.muted = m.muted.filter((x) => x !== unmute);
    if (Array.isArray(read)) m.read = [...new Set([...read.map((x) => String(x).slice(0, 64)), ...m.read])].slice(0, 500);
    if (readAll) Object.assign(m, { readAt: new Date(this.now()).toISOString(), read: [] });
    this.docs.write(MARKS, { ...(this.docs.read(MARKS, {}) || {}), [String(me).toLowerCase()]: m });
    return { saved: m.saved.map((x) => x.id), muted: m.muted, readAt: m.readAt };
  }

  /**
   * What only an AI can add to one headline, on a press and with the AI on: two plain lines, the same in the other language, the tone, the likely
   * impact, and which of the day's other headlines tell the same story. Asked once; the answer is kept with the headline for everyone.
   */
  async explain(/** @type {string} */ id) {
    const it = this._all().find((x) => x.id === id) || Object.values(this.docs.read(MARKS, {}) || {}).flatMap((/** @type {any} */ m) => m.saved || []).find((/** @type {ReadItem} */ x) => x.id === id);
    if (!it) throw Object.assign(new Error("That headline is no longer in the feed."), { status: 404 });
    if (it.more) return it.more;
    if (!this.ai || !this.ai.social || !this.ai.social.ready()) throw Object.assign(new Error("This needs the AI: save a key on the AI page and switch the AI on."), { status: 409 });
    const going = this._explaining.get(id);
    if (going) return going;
    const one = this.ai.social;
    const job = (async () => {
      const r = readingOf(it);
      const day = Date.parse(it.at || it.seenAt);
      const others = this._stories()
        .map((l) => l[0])
        .filter((x) => x.id !== (it.dup || it.id) && Math.abs(Date.parse(x.at || x.seenAt) - day) < 86400000 && x.rules.symbols.some((/** @type {string} */ y) => r.symbols.includes(y)))
        .slice(0, 12);
      const out = await one.explain({ id: it.id, title: it.title, text: it.text, source: it.sourceLabel, at: it.at }, others.map((x) => ({ id: x.id, title: x.title, source: x.sourceLabel })));
      if (!out) throw Object.assign(new Error("The AI did not answer just now. Try again in a minute."), { status: 502 });
      const { same, ...more } = { ...out, at: new Date(this.now()).toISOString() };
      const root = it.dup || it.id;
      const join = new Set(same);
      this._keep(this._all().filter((x) => x.id === id || join.has(x.id) || (x.dup && join.has(x.dup))).map((x) => (x.id === id ? { ...x, more } : { ...x, dup: root })));
      // also beside the saved copies: a headline that has left the feed was asked, and paid for, again at each press (2 Jan 2027)
      const marks = /** @type {Record<string, any>} */ (this.docs.read(MARKS, {}) || {});
      const who = Object.keys(marks).filter((k) => (marks[k].saved || []).some((/** @type {ReadItem} */ x) => x.id === id));
      if (who.length) this.docs.write(MARKS, { ...marks, ...Object.fromEntries(who.map((k) => [k, { ...marks[k], saved: marks[k].saved.map((/** @type {ReadItem} */ x) => (x.id === id ? { ...x, more } : x)) }])) });
      return more;
    })().finally(() => this._explaining.delete(id));
    this._explaining.set(id, job);
    return job;
  }

  /** The organised picture for the last `hours`, with the AI brief when one is fresh. */
  digest(/** @type {{ hours?: number }} */ { hours = 24 } = {}) {
    const s = this._raw();
    const f = this._seen();
    const agg = aggregate(f.items, { now: this.now(), hours: Math.max(1, Math.min(96, Number(hours) || 24)), watch: s.watch });
    const b = this.docs.read(BRIEF, null);
    const six = aggregate(f.items, { now: this.now(), hours: 6, watch: s.watch });
    return { ...agg, brief: b && b.at && this.now() - Date.parse(b.at) < 6 * 3600000 ? b : null, deskBrief: deskBrief(six, f.items, { now: this.now(), hours: 6 }), polledAt: f.polledAt, aiAt: f.aiAt, aiToday: this._aiToday(f.ai), sources: s.sources.filter((/** @type {ReadSource} */ x) => x.enabled !== false).length, at: new Date(this.now()).toISOString() };
  }

  /** The AI brief over the last six hours' organised items (kept 20 minutes unless refreshed). */
  async brief(/** @type {{ refresh?: boolean }} */ { refresh = false } = {}) {
    const have = this.docs.read(BRIEF, null);
    if (have && !refresh && this.now() - Date.parse(have.at) < 20 * 60000) return have;
    if (!this.ai || !this.ai.social || !this.ai.social.ready()) throw Object.assign(new Error("The brief needs the AI model: save the Anthropic key (the default model is Claude Sonnet 5.5) on the AI page."), { status: 409 });
    const s = this._raw();
    const f = this._seen();
    const agg = aggregate(f.items, { now: this.now(), hours: 6, watch: s.watch });
    const items = f.items
      .filter((/** @type {ReadItem} */ it) => Date.parse(it.at || it.seenAt) >= this.now() - 6 * 3600000)
      .map((/** @type {ReadItem} */ it) => ({ it, r: readingOf(it) }))
      .filter((/** @type {{ it: ReadItem, r: ReadingOfOut }} */ x) => x.r.relevant)
      .slice(0, 60)
      .map((/** @type {{ it: ReadItem, r: ReadingOfOut }} */ { it, r }) => ({ at: it.at, source: it.sourceLabel, kind: it.type, title: it.title, summary: r.summary, stocks: r.symbols, sectors: r.sectors, event: r.event, sentiment: r.sentiment, impact: r.impact }));
    if (!items.length) throw Object.assign(new Error("No market-related items in the last six hours yet."), { status: 409 });
    const out = await this.ai.social.brief(/** @type {any} */ (items), { mood: agg.mood, stocks: agg.radar.slice(0, 12).map((x) => ({ symbol: x.symbol, mentions: x.mentions, sentiment: x.sentiment })), sectors: agg.sectors.slice(0, 8).map((x) => ({ sector: x.name, mentions: x.mentions, sentiment: x.sentiment })) }, { fresh: refresh });
    if (!out) throw Object.assign(new Error("The AI model did not answer just now. Try again in a minute."), { status: 502 });
    const saved = { ...out, at: new Date(this.now()).toISOString(), items: items.length };
    this.docs.write(BRIEF, saved);
    return saved;
  }

  /**
   * The signal the AI Engine reads (NSE forecast, TradeAI): the last six hours' mood from the news and
   * posts, the stocks most talked about, the sectors, the high-impact alerts. Null with nothing fresh.
   */
  signal() {
    const s = this._raw();
    const f = this._seen();
    const agg = aggregate(f.items, { now: this.now(), hours: 6, watch: s.watch });
    if (agg.items < 3) return null;
    const b = this.docs.read(BRIEF, null);
    return {
      at: f.polledAt,
      items: agg.items,
      aiRead: agg.aiRead,
      mood: agg.mood,
      stocks: agg.radar.slice(0, 10).map((x) => ({ symbol: x.symbol, mentions: x.mentions, sentiment: x.sentiment, tone: x.tone, headline: x.top && x.top.title })),
      sectors: agg.sectors.slice(0, 8).map((x) => ({ id: x.id, name: x.name, mentions: x.mentions, sentiment: x.sentiment, tone: x.tone })),
      alerts: agg.alerts.slice(0, 6).map((x) => ({ title: x.title, source: x.source, at: x.at, impact: x.impact, sentiment: x.sentiment, symbols: x.symbols, summary: x.summary })),
      brief: b && b.at && this.now() - Date.parse(b.at) < 3 * 3600000 ? { headline: b.headline, mood: b.mood, at: b.at, by: "ai" } : (() => {
        const d = deskBrief(agg, f.items, { now: this.now(), hours: 6 });
        return d ? { headline: d.headline, mood: d.mood, at: d.at, by: "rules" } : null;
      })(),
    };
  }

  /** What the news and posts of the last day say about one stock (for its Intraday plan and TradeAI). */
  forSymbol(/** @type {string} */ symbol, /** @type {{ hours?: number }} */ { hours = 24 } = {}) {
    const sym = String(symbol || "").toUpperCase();
    const since = this.now() - hours * 3600000;
    /** @type {any[]} */ const rows = (this._byStock().get(sym) || []).filter(({ it }) => Date.parse(it.at || it.seenAt) >= since);
    if (!rows.length) return null;
    const net = rows.reduce((/** @type {number} */ a, /** @type {{ it: ReadItem, r: ReadingOfOut }} */ x) => a + x.r.sentiment, 0) / rows.length;
    return {
      symbol: sym,
      mentions: rows.length,
      sentiment: Math.round(net * 100) / 100,
      tone: net >= 0.2 ? "bullish" : net <= -0.2 ? "bearish" : "mixed",
      high: rows.filter((/** @type {{ it: ReadItem, r: ReadingOfOut }} */ x) => x.r.impact === "high").length,
      items: rows.slice(0, 5).map((/** @type {{ it: ReadItem, r: ReadingOfOut }} */ { it, r }) => ({ title: it.title, source: it.sourceLabel, at: it.at, link: it.link, sentiment: r.sentiment, impact: r.impact, summary: r.summary })),
    };
  }

  status() {
    const s = this._raw();
    const f = this._feed();
    return { sources: s.sources.length, on: s.sources.filter((/** @type {ReadSource | RawSource} */ x) => x.enabled !== false).length, failing: s.sources.filter((/** @type {ReadSource | RawSource} */ x) => x.enabled !== false && x.state.error).length, items: f.items.length, polledAt: f.polledAt, aiAt: f.aiAt, aiOn: this._aiMode(s) !== "off", aiMode: this._aiMode(s), aiBriefAuto: s.aiBriefAuto === true, aiToday: this._aiToday(f.ai), aiReady: Boolean(this.ai && this.ai.social && this.ai.social.ready()), model: this._modelName() };
  }

  /** How each source is doing, in a few plain figures (no address, no key): for the page's panel and the live report. */
  health() {
    const now = this.now();
    const at = (/** @type {number[]} */ list, /** @type {number} */ share) => (list.length ? list.slice().sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * share))] : null);
    const whole = (/** @type {number | null} */ x) => (x === null ? null : Math.round(x * 10) / 10);
    const mid = at(this._delay.late, 0.5);
    return {
      sources: this._raw().sources.filter((/** @type {ReadSource} */ x) => x.enabled !== false).map((/** @type {ReadSource} */ x) => {
        const st = x.state || {};
        const ok = st.lastOk ? Math.round((now - Date.parse(st.lastOk)) / 60000) : null;
        const known = [...PRESETS, ...HUB].some((p) => p.type === x.type && p.value.toLowerCase() === x.value.toLowerCase()); // one of ours, not one the owner typed
        return { id: x.id, known, label: x.label, type: x.type, state: !st.lastAt ? "waiting" : st.error ? ((st.fails || 0) >= OPEN_AFTER ? "resting" : "failing") : st.newest && now - Date.parse(st.newest) > OLD_MS ? "old" : "ok", okMinAgo: ok, everyMin: x.everyMin, items: st.count || 0, ms: st.ms || null, error: st.error || "", newest: st.newest || null };
      }),
      kept: this._all().length,
      outMs: { half: whole(at(this._delay.out, 0.5)), most: whole(at(this._delay.out, 0.95)) }, // from the source's answer to the screens
      lateMin: mid === null ? null : Math.round(mid / 6000) / 10, // from the publisher's own time to here
    };
  }

  /** The AI model that organises the items (the default model, or the fallback standing in). */
  _modelName() {
    try {
      const m = this.ai && typeof this.ai.modelChain === "function" ? this.ai.modelChain()[0] : null;
      return m ? `${m.name} (${m.company})` : null;
    } catch (_) {
      return null;
    }
  }
}

module.exports = { SocialService, PRESETS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../ai/service").AiService>} AiService */
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("../market/service").MarketService>} MarketService */
/** @typedef {import("../types/records").Stored} ReadAi */
/** @typedef {import("../types/records").Stored} ReadItem */
/** @typedef {import("../types/records").Stored} ReadOut */
/** @typedef {import("../types/records").Stored} ReadSource */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {import("./extract").EnrichOut} EnrichOut */
/** @typedef {import("./extract").ReadingOfOut} ReadingOfOut */
/** @typedef {NonNullable<NonNullable<ReturnType<SocialService["_raw"]>>["sources"]>[number]} RawSource */
/** @typedef {{ y1: number, cagr3: null, cagr5: null, cagrAll: number, years: number, since: string, vsIndex1y: null, indexName: null }} Returns */
/** @typedef {{ docs: FileDocs, secrets: { encrypt: (t: string) => string, decrypt: (b: string) => string }, fetchImpl?: typeof fetch, now?: () => number, market?: MarketService | null, ai?: AiService | null, log?: Log }} ConstructorArgs */
/** @typedef {NonNullable<ReturnType<SocialService["_raw"]>>} RawOut */
/** @typedef {NonNullable<NonNullable<ReturnType<SocialService["_feed"]>>["ai"]>} FeedAi */
/** @typedef {{ id: string, type: string, sourceId: string, sourceLabel: string, title: string, link: string, text: string, author: string, at: string, seenAt: string, metrics: Metrics | null, rules: EnrichOut }} FreshRow */
/** @typedef {{ last: number, bid: number | null, ask: number | null, unit: number, rsi1: number, peak: Peak | null, pnl?: number, gainPct?: number, trough?: Peak, givebackPct?: number | null, minutesIn?: number, minutesToSquareOff?: number, vwap?: number, vsVwapPct?: number, move3Pct?: number, book?: Book | null, pulse?: Pulse | null }} Metrics */
/** @typedef {{ price: number, at: number, clock: string, gainPct: number, pnl: number }} Peak */
/** @typedef {{ pressure: number, label: string, buyersPct: number, delta60: undefined, lean: string, wall: null, spread: number }} Book */
/** @typedef {{ score: number, lean: string, low: number, high: number }} Pulse */
/** @typedef {{ since?: string, before?: string, from?: string, to?: string, limit?: number, type?: string, source?: string, category?: string, lang?: string, sector?: string, relevant?: boolean, symbol?: string, mine?: string, show?: string, q?: string, me?: string, held?: string[], watch?: string[] }} FeedAsk */
/** @typedef {{ read: number, batches: number, used: { model: string, items: number, ok: boolean }[], held?: boolean }} ProcessResult */
