"use strict";
// Each person's own preferences for the private area, chosen on /vdesk → Customize and kept on the server, so they follow
// the person to every device: how it looks (dark or light, the accent colour, the text size, how tightly things are
// packed), which workspaces the terminal shows and in what order, where it opens, and how the Desk starts.
//
// Only looks and arrangement live here. Nothing in a preference can widen what a person is allowed to do: a workspace
// the person has no right to stays hidden whatever their list says (the terminal filters by role first), and no
// setting here touches trading, the AI or anyone else's view.
//
// One small record per person (prefs/<slug>.json). Everything is checked on the way in: an unknown value is dropped
// and the default stands, so an old or hand-edited record can never break a page.

const crypto = require("crypto");

// every workspace a person may show, hide, order or open on (Trade setup and Vinaypedia were missing until 24 Nov 2026:
// hiding or moving them was not kept)
const VIEWS = ["watchlist", "analyzer", "now", "setup", "research", "screener", "account", "analysis", "record", "calendar", "journal", "paper", "debrief", "loans", "learning", "engine", "document"];
// 1 Jan 2027: the Advisor is a part of Research and Indices of the Calendar; a record that opened on one opens on its new page
/** @type {Record<string, string>} */ const MOVED = { advisor: "research", indices: "calendar" };
const OPTIONS = {
  theme: ["dark", "light"],
  accent: ["blue", "teal", "green", "amber", "rose", "violet"],
  text: ["small", "normal", "large", "larger"],
  density: ["comfortable", "compact"],
  dock: ["auto", "open", "closed"],
  language: ["auto", "en", "hi", "hinglish"],
  views: VIEWS,
};
const DEFAULTS = Object.freeze({
  theme: "dark",
  accent: "blue",
  text: "normal",
  density: "compact", // the owner's choice, 24 Nov 2026: a trading screen is compact unless a person asks for room
  motion: true, // gentle movement when pages and cards open
  privacy: false, // hide amounts (P&L, charges, capital, funds) with ***** on every page (24 Nov 2026)
  nav: { order: [], hidden: [] }, // [] = the built-in order, nothing hidden
  start: "analyzer", // the workspace the terminal opens on
  desk: { board: true, dock: "auto" },
  home: { status: true, today: true, workspaces: true, market: true, account: true, briefing: true, picks: true, analytics: true, bench: true, cockpit: true }, // the blocks of /vdesk (bench + cockpit: 11 Dec 2026 — "bench" was missing here, so that switch was never kept)
});
// TradeAI (2 Jan 2027): the language of its replies, spoken replies, the usual quantity (0 = none) and the risk per trade in percent,
// both only offered, never filled in. Kept apart: a person's record holds `chat` only once one of these was set.
const CHAT = Object.freeze({ language: "auto", voice: false, quantity: 0, risk: 0.5 });

const DENSITY_V = 2; // records from before compact became the default have no "v" (see Prefs.get)
// 27 Nov 2026: the owner set the terminal's order (Desk, Positions, Screener, Trade setup, Advisor, Research, Indices, Trade
// Analysis, Journal, Calendar, Paper, Debrief); an order saved before it gives way to it once (what is hidden stays hidden)
// 27 Dec 2026: the owner asked for the order that suits use best (Watchlist, Desk, Positions, Now, Trade setup, Research,
// Screener, Advisor, Journal, Debrief, Trade Analysis, Paper, Indices, Calendar); a saved order gives way to it once more
const NAV_V = 4;
const PREFS_V = NAV_V;

const slugOf = (/** @type {string} */ email) => {
  const e = String(email || "").toLowerCase();
  return `${e.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40)}-${crypto.createHash("sha1").update(e).digest("hex").slice(0, 8)}`;
};
const pick = /** @param {string | undefined} v @param {string[]} list @param {string} fallback */ (v, list, fallback) => (list.includes(/** @type {string} */ (v)) ? /** @type {string} */ (v) : fallback);
const bool = /** @param {string | boolean | undefined} v @param {boolean} fallback */ (v, fallback) => (typeof v === "boolean" ? v : fallback);
const within = (/** @type {unknown} */ v, /** @type {number} */ lo, /** @type {number} */ hi, /** @type {number} */ other, /** @type {number} */ d) => (typeof v === "number" && v >= lo && v <= hi ? Number(v.toFixed(d)) : other);
const uniqViews = /** @param {string[]} [list] */ (list) => [...new Set((Array.isArray(list) ? list : []).filter((x) => VIEWS.includes(x)))];

/** Whatever was stored or sent, as a complete, valid set of preferences. */
function clean(/** @type {Input | null} */ input) {
  const p = input && typeof input === "object" ? input : /** @type {Input} */ ({});
  const nav = p.nav && typeof p.nav === "object" ? p.nav : /** @type {Partial<NonNullable<Input["nav"]>>} */ ({});
  const desk = p.desk && typeof p.desk === "object" ? p.desk : /** @type {Partial<NonNullable<Input["desk"]>>} */ ({});
  const home = p.home && typeof p.home === "object" ? p.home : /** @type {Partial<Home>} */ ({});
  const chat = p.chat && typeof p.chat === "object" ? p.chat : null; // there only for someone who has set one of TradeAI's (the defaults fill the rest)
  const hidden = uniqViews(nav.hidden).filter((v) => v !== "analyzer"); // the Desk is the way in: it cannot be hidden
  const start = pick(MOVED[String(p.start)] || p.start, VIEWS, DEFAULTS.start);
  return {
    theme: pick(p.theme, OPTIONS.theme, DEFAULTS.theme),
    accent: pick(p.accent, OPTIONS.accent, DEFAULTS.accent),
    text: pick(p.text, OPTIONS.text, DEFAULTS.text),
    density: pick(p.density, OPTIONS.density, DEFAULTS.density),
    motion: bool(p.motion, DEFAULTS.motion),
    privacy: bool(p.privacy, DEFAULTS.privacy),
    nav: { order: uniqViews(nav.order), hidden },
    start: hidden.includes(start) ? DEFAULTS.start : start, // a hidden workspace cannot be where the terminal opens
    desk: { board: bool(desk.board, DEFAULTS.desk.board), dock: pick(desk.dock, OPTIONS.dock, DEFAULTS.desk.dock) },
    ...(chat ? { chat: { language: pick(chat.language, OPTIONS.language, CHAT.language), voice: bool(chat.voice, CHAT.voice), quantity: within(chat.quantity, 0, 100000, CHAT.quantity, 0), risk: within(chat.risk, 0.1, 2, CHAT.risk, 2) } } : {}),
    home: /** @type {Home} */ (/** @type {unknown} */ (Object.fromEntries(Object.entries(DEFAULTS.home).map(([k, v]) => [k, bool(home[/** @type {keyof Home} */ (k)], v)])))),
  };
}

/** A change laid over what is there: only the parts that were sent move. */
function merge(/** @type {CleanOut} */ cur, /** @type {Patch} */ patch) {
  const p = patch && typeof patch === "object" ? patch : /** @type {Patch} */ ({});
  return clean({
    ...cur,
    ...p,
    nav: { ...cur.nav, ...(p.nav && typeof p.nav === "object" ? p.nav : {}) },
    desk: { ...cur.desk, ...(p.desk && typeof p.desk === "object" ? p.desk : {}) },
    ...(cur.chat || p.chat ? { chat: { ...cur.chat, ...(p.chat && typeof p.chat === "object" ? p.chat : {}) } } : {}),
    home: { ...cur.home, ...(p.home && typeof p.home === "object" ? p.home : {}) },
  });
}

class Prefs {
  constructor(/** @type {{ docs: FileDocs }} */ { docs }) {
    this.docs = docs;
    this._rev = 0;
  }
  _name(/** @type {string} */ email) {
    return `prefs/${slugOf(email)}.json`;
  }
  /** @returns {CleanOut} */
  get(/** @type {string} */ email) {
    const raw = this.docs.read(this._name(email), null);
    // once: compact became the default on 24 Nov 2026, and a record saved before then carries the old default
    // ("comfortable") rather than a choice — it moves to compact one time; whatever is chosen afterwards stands
    if (raw && typeof raw === "object" && !(raw.v >= DENSITY_V)) {
      const next = { ...clean({ ...raw, density: "compact" }), v: DENSITY_V };
      this.docs.write(this._name(email), next);
      return this.get(email);
    }
    if (raw && typeof raw === "object" && !(raw.v >= NAV_V)) {
      const c = clean(raw);
      const next = { ...c, nav: { ...c.nav, order: [] }, v: NAV_V };
      this.docs.write(this._name(email), next);
      return clean(next);
    }
    return clean(raw);
  }
  /** Has this person ever saved a preference? (If not, the page starts from what their device already shows.) */
  stored(/** @type {string} */ email) {
    return this.docs.read(this._name(email), null) !== null;
  }
  set(/** @type {string} */ email, /** @type {Patch} */ patch) {
    const next = merge(this.get(email), patch);
    this.docs.write(this._name(email), { ...next, v: PREFS_V });
    this._rev += 1;
    return next;
  }
  reset(/** @type {string} */ email) {
    if (typeof this.docs.remove === "function") this.docs.remove(this._name(email));
    else this.docs.write(this._name(email), clean(null));
    this._rev += 1;
    return clean(null);
  }
  fingerprint() {
    return String(this._rev);
  }
}

module.exports = { Prefs, clean, merge, DEFAULTS, CHAT, OPTIONS, VIEWS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {{ theme?: string, accent?: string, text?: string, density?: string, motion?: boolean, privacy?: boolean, nav?: { order: string[], hidden?: string[] }, chat?: { language?: string, voice?: boolean, quantity?: number, risk?: number }, start?: string, desk?: { board: boolean, dock: string }, home?: Home, v?: number }} Input */
/** @typedef {{ status: boolean, today: boolean, workspaces: boolean, market: boolean, account: boolean, briefing: boolean, picks: boolean, analytics: boolean, bench: boolean, cockpit: boolean }} Home */
/** @typedef {NonNullable<ReturnType<typeof clean>>} CleanOut */
/** @typedef {{ theme?: string, accent?: string, nav?: { order?: string[], hidden?: string[] }, desk?: Input["desk"], chat?: Input["chat"], home?: Partial<Home>, start?: string }} Patch */
