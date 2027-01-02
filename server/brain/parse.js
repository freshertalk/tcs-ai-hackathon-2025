"use strict";
// TradeAI's reader (2 Jan 2027): the words of a message and a little context in, one result out. Rules only: no AI, no network, no clock. The
// contract is corpus/README.md. What it is not sure of, it asks; what it does not know, it says ("open"), and the next tier may read it.

const { SETTINGS, JOBS, settingOf } = require("./settings");
const { isDev, roman, letters, squash, far, slips } = require("./sound");
const { numberAt, word } = require("./numbers");
const { WORDS, INDEX, SCREENS } = require("./lexicon");
const stocks = require("./stocks");

/* ------------------------------------------------------------------ the words, made ready once */
/** @type {Map<string, Set<string>>} */ const PHRASE = new Map();
/** @type {Map<string, string[]>} */ const FUZZY = new Map();
const wkey = (/** @type {string} */ w) => squash(isDev(w) ? roman(w) : w);
const pkey = (/** @type {string} */ p) => tokens(p).map((t) => t.k).join(" ");
let LONGEST = 1;
/** Every word of a phrase of two or more: a slip in one of them ("auto sqare off") is mended against these. @type {Map<string, string[]>} */ const INSIDE = new Map();
const put = (/** @type {string} */ tag, /** @type {string} */ phrase) => {
  const k = pkey(phrase);
  if (!k) return;
  (PHRASE.get(k) || /** @type {Set<string>} */ (PHRASE.set(k, new Set()).get(k))).add(tag);
  LONGEST = Math.max(LONGEST, k.split(" ").length);
  if (k.includes(" ")) for (const w of k.split(" ")) if (w.length >= 5) {
    const l = INSIDE.get(w[0]) || /** @type {string[]} */ (INSIDE.set(w[0], []).get(w[0]));
    if (!l.includes(w)) l.push(w);
  }
};
for (const [tag, list] of Object.entries(WORDS)) for (const p of list.split(",")) put(tag, p);
for (const [id, list] of Object.entries(INDEX)) for (const p of list.split(",")) put(`IX:${id}`, p);
for (const [id, list] of Object.entries(SCREENS)) for (const p of list.split(",")) put(`SC:${id}`, p);
for (const s of SETTINGS) for (const p of s.names.split(",")) put(`SET:${s.id}`, p);
for (const j of JOBS) for (const p of j.names.split(",")) put(`JOB:${j.id}`, p);
for (const k of PHRASE.keys()) if (!k.includes(" ") && k.length >= 4 && !PHRASE.get(k)?.has("X")) (FUZZY.get(k[0]) || /** @type {string[]} */ (FUZZY.set(k[0], []).get(k[0]))).push(k);

// words typed without their vowels: "srch", "qstn", "hlp", "trd". A skeleton that fits words of different meanings is left out
/** @type {Map<string, string>} */ const BONES = new Map();
const bones = (/** @type {string} */ w) => w.replace(/[aeiou]/g, "").replace(/(.)\1+/g, "$1");
for (const k of ["guard", "search", "question", "help", "trade", "trades", "usage", "price", "order", "orders", "position", "positions", "profit", "chart", "market", "watchlist", "level", "levels", "support", "target", "percent", "quantity", "cancel", "square", "remove", "delete", "modify", "limit", "report", "history", "screen", "forecast", "trigger", "trailing", "pending", "yesterday", "yesterdays", "holding", "holdings", "balance", "margin", "sector", "alert", "alerts", "option"].map(wkey)) if (PHRASE.has(k) || k === wkey("question")) BONES.set(bones(k), k);
put("PROMPTW", "question");

/** An unknown word brought to the nearest word of a known phrase. */
function mend(/** @type {string} */ k) {
  if (PHRASE.has(k) || (INSIDE.get(k[0]) || []).includes(k)) return k;
  if (k.length >= 3 && !/[aeiou]/.test(k) && BONES.get(k)) return BONES.get(k) || k;
  if (k.length < 5) return k;
  return (INSIDE.get(k[0]) || []).find((w) => far(k, w, 1) <= 1) || k;
}

/** The message as words. @returns {Tok[]} */
function tokens(/** @type {string} */ text) {
  const t = String(text || "")
    .normalize("NFC")
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966))
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/(\d),(?=\d{2,3}(?!\d))/g, "$1")
    .replace(/₹\s*/g, " rs ")
    .replace(/\$\s*(\d+(?:\.\d+)?)/g, " $1 dollar ")
    .replace(/(\d)\s*%/g, "$1 percent ")
    .replace(/\br\.?s\.?(?=\s*\d)/gi, " rs ")
    .replace(/@/g, " at ")
    .replace(/(\d)\/-/g, "$1 ")
    .replace(/’/g, "'")
    .replace(/([a-z])'s\b/gi, "$1")
    .replace(/(\d)(?=(?:share|shr|qty|rs|ka\b|ke\b|ki\b|pe\b|par\b|sh\b|rupee|percent|शेयर|का|के|की|पर|पे|रुप))/gi, "$1 ")
    .replace(/(\d)(?=(?:am|pm|baje)\b)/gi, "$1 ")
    .replace(/\b(sl|tgt|qty|target|stop|at)(?=\d)/gi, "$1 ");
  /** @type {Tok[]} */ const out = [];
  for (const m of t.matchAll(/\d+(?:\.\d+)?(?:[a-z]{1,6}\b)?|[a-z][a-z0-9]*(?:[&.'/-][a-z0-9]+)*|[\u0900-\u0963\u0970-\u097F]+|[?!,;+|]/gi)) {
    const raw = m[0];
    if (/^[?!,;+|]$/.test(raw)) out.push({ raw, w: raw, k: raw, p: true });
    else out.push({ raw, w: raw.toLowerCase(), k: wkey(raw.toLowerCase()) || raw, p: false });
  }
  return out;
}

// words that sound like another word when brought to one spelling: these are read by their letters
/** @type {Record<string, string[]>} */ const EXACT = { arre: ["X"], arey: ["X"], अरे: ["X"], hai: ["X"], है: ["X"], हैं: ["X"], हाई: ["PRICE"], हाय: ["HELLO"], par: ["ATP", "X"], पर: ["ATP", "X"], paar: ["ABOVE"], पार: ["ABOVE"], of: ["X"], आन: ["ON"], औन: ["ON"], an: ["X"], low: ["PRICE"], high: ["PRICE"], haal: ["HOWIS"], हाल: ["HOWIS"], ce: ["FNO"], pl: ["PNL"] };
/** @type {Record<string, Set<string>>} */ const EXACTLY = Object.fromEntries(Object.entries(EXACT).map(([k, v]) => [k, new Set(v)]));

const UNIT = new Set([...WORDS.SHAREU.split(","), ...WORDS.RUPEE.split(","), ...WORDS.PERCENT.split(","), "dollar"].map(wkey));
const isUnit = (/** @type {string} */ w) => wkey(w) !== "" && UNIT.has(wkey(w));
// everyday words whose letters are also an NSE symbol or a nickname: a stock only when written in capitals, or when it stands like one
const ALSO = new Set(["idea", "oil", "coal", "gold", "sail", "rec", "can", "max", "one", "it", "star", "sun", "jio", "bse", "mcx", "total", "ola", "central", "hindustan", "power", "india", "care", "fine", "king", "force", "safari", "time", "match", "best", "swan", "route", "data", "mint", "iti", "action", "trident", "pokarna", "aim", "delta", "orient", "welcome", "global", "indian", "bank", "state", "union", "federal"].map(squash));

/**
 * The message as things with a meaning: stocks, numbers and tagged words. @returns {Item[]}
 */
function items(/** @type {Tok[]} */ toks, /** @type {Index} */ index) {
  /** @type {Item[]} */ const out = [];
  const fixed = toks.map((x) => (x.p ? x.k : mend(x.k)));
  const shout = toks.filter((t) => /^[A-Z&-]{2,}$/.test(t.raw)).length > toks.filter((t) => !t.p).length * 0.6;
  for (let i = 0; i < toks.length; ) {
    const t = toks[i];
    if (t.p) {
      out.push({ t: "p", w: t.raw, tags: EMPTY, n: 1 });
      i += 1;
      continue;
    }
    // the longest phrase of known words, and the longest name of a stock
    let pl = 0;
    /** @type {Set<string>} */ let tags = EMPTY;
    for (let n = Math.min(LONGEST, toks.length - i); n >= 1; n -= 1) {
      const span = toks.slice(i, i + n);
      if (span.some((x) => x.p)) continue;
      const hit = PHRASE.get(span.map((x) => x.k).join(" ")) || (n > 1 ? PHRASE.get(fixed.slice(i, i + n).join(" ")) : undefined);
      if (hit) {
        pl = n;
        tags = hit;
        break;
      }
    }
    if (pl <= 1 && Object.prototype.hasOwnProperty.call(EXACTLY, t.w)) {
      pl = 1;
      tags = EXACTLY[t.w];
    }
    let sl = 0;
    /** @type {string[]} */ let list = [];
    const isNow = t.w === "ab" || t.w === "अब"; // "now", never ABB
    for (let n = Math.min(4, toks.length - i); n >= 1 && !isNow; n -= 1) {
      const span = toks.slice(i, i + n);
      if (span.some((x) => x.p || /^\d/.test(x.raw))) continue;
      const hit = stocks.exact(index, span.map((x) => x.w));
      if (hit) {
        sl = n;
        list = hit;
        break;
      }
    }
    const also = ALSO.has(t.k) || ALSO.has(squash(letters(t.raw) || "")); // "बीएसई" is BSE spelled out
    if (sl === 1 && also) {
      const caps = /^[A-Z&-]{2,}$/.test(t.raw) && !shout;
      const near = toks[i + 1] && /^(ke|ka|ki|ko|me|mein|se|share|shares|stock|limited|ltd)$/.test(toks[i + 1].w) && !/^(koi|ek|any|an|a|good|trade|trading|new|naya|kya)$/.test(toks[i - 1] ? toks[i - 1].w : "");
      const after = toks[i - 1] && (/^\d/.test(toks[i - 1].raw) || /^(buy|sell|exit|short|kharido|becho)$/.test(toks[i - 1].w)) && t.k === "idea";
      if (!caps && !near && !after && !(t.k === "idea" && toks.length === 1)) sl = 0;
    }
    if (sl === 1 && t.k === "hal" && /^(ka|kya|mera|tera|apna|market|bazar)$/.test(toks[i - 1] ? toks[i - 1].w : "")) sl = 0;
    if (sl === 1 && (t.w === "hal" || t.w === "sail" || (letters(t.raw).length >= 3 && !also))) {
      tags = EMPTY;
      pl = 0;
    }
    if (t.w === "of" && toks[i + 1] && PHRASE.get(toks[i + 1].k)?.has("MAKE") && !PHRASE.get(toks[i + 1].k)?.has("X")) tags = OFF;
    let slipped = false;
    if (sl === 1 && pl <= 1 && toks[i + 1] && !toks[i + 1].p && !PHRASE.has(toks[i + 1].k)) {
      const two = stocks.nearTwo(index, t.w, toks[i + 1].w);
      if (two) {
        sl = 2;
        list = two.list;
        slipped = true;
      }
    }
    const num = numberAt(toks.map((x) => x.w), i, isUnit);
    const give = /^(do|दो)$/.test(t.w) && num && num.used === 1 && out.length && out[out.length - 1].t === "w" && ["BUY", "SELL", "SHORT", "EXIT", "MAKE", "PUT"].some((x) => out[out.length - 1].tags.has(x)) && !(toks[i + 1] && isUnit(toks[i + 1].w)) || /^(do|दो)$/.test(t.w) && (!toks[i + 1] || toks[i + 1].p) && (out.some((x) => x.t === "n" || ["BUY", "SELL", "SHORT", "EXIT", "CANCEL", "REMOVE"].some((y) => x.tags.has(y))) || ["w", "u"].includes(out[out.length - 1]?.t) && !["SHAREU", "OFV", "ATP"].some((y) => out[out.length - 1].tags.has(y)));
    const pronoun = t.w === "one" && i > 0 && (!toks[i + 1] || toks[i + 1].p); // "the bank one, …"
    if (num && !pronoun && !give && num.used >= Math.max(pl, sl) && !(pl && num.words && num.used === 1 && pl === 1 && !(toks[i + 1] && isUnit(toks[i + 1].w) && toks[i - 1] && /^(ke|ka|के|का|buy|sell)$/.test(toks[i - 1].w)) && !/^(sau|सौ)$/.test(t.w) && tags.size && !tags.has("X") && ![...tags].every((x) => x === "ADD"))) {
      out.push({ t: "n", w: toks.slice(i, i + num.used).map((x) => x.w).join(" "), v: num.value, tags: EMPTY, n: num.used });
      i += num.used;
      continue;
    }
    if (sl && (sl > pl || (sl === pl && (/^[A-Z&-]{3,}$/.test(t.raw) && !shout || (tags.size === 1 && tags.has("X")))))) {
      out.push({ t: "s", w: toks.slice(i, i + sl).map((x) => x.raw).join(" "), list, ...(slipped ? { near: true } : {}), tags: EMPTY, n: sl });
      i += sl;
      continue;
    }
    if (pl) {
      out.push({ t: "w", w: toks.slice(i, i + pl).map((x) => x.w).join(" "), tags, n: pl });
      i += pl;
      continue;
    }
    if (/^\d/.test(t.raw)) {
      out.push({ t: "u", w: t.w, tags: EMPTY, n: 1 });
      i += 1;
      continue;
    }
    // a misspelling: of a known word, or of a stock; the closer one, the word when equal
    const swap = t.k.length === 4; // four letters: only two swapped ("nwes") or one left out ("usge")
    const cap = swap ? 1 : slips(t.k.length);
    let best = cap + 1;
    let found = "";
    if (cap && !letters(t.raw)) for (const p of FUZZY.get(t.k[0]) || []) {
      if (swap && p.length !== 5 && (p.length !== 4 || [...p].sort().join("") !== [...t.k].sort().join(""))) continue;
      const d = far(t.k, p, cap);
      if (d < best) {
        best = d;
        found = p;
      }
    }
    if (!found && t.k.length >= 3 && !/[aeiou]/.test(t.k)) {
      const b = BONES.get(t.k);
      if (b) {
        best = 0;
        found = b;
      }
    }
    const sn = t.k.length >= 4 ? stocks.near(index, t.w) : null;
    if (sn && (!found || sn.slips < best)) out.push({ t: "s", w: t.raw, list: sn.list, near: true, tags: EMPTY, n: 1 });
    else if (found) out.push({ t: "w", w: t.w, tags: /** @type {Set<string>} */ (PHRASE.get(found)), n: 1, near: true });
    else out.push({ t: "u", w: t.w, tags: EMPTY, n: 1 });
    i += 1;
  }
  amend(out);
  // a guess at a misspelt stock is dropped when a stock is named plainly, unless it stands beside a number or an order word of its own
  const sure = out.some((x) => x.t === "s" && !x.near);
  const beside = (/** @type {Item | undefined} */ y) => Boolean(y && (y.t === "n" || ["BUY", "SELL", "SHORT", "EXIT", "SHAREU", "OFV"].some((t) => y.tags.has(t))));
  const kept = out.map((x, i) => (x.t === "s" && x.near && sure && ((x.list || []).length !== 1 || !beside(out[i - 1])) ? { ...x, t: "u" } : x));
  // "100 sbin lo", "ek share le": "take" is "buy" when a size is said and no other order word is; "by 50 sbin" is "buy"
  const sized = kept.some((x) => x.t === "n");
  if (sized || kept.some((x) => x.tags.has("SHAREU"))) for (const [i, x] of kept.entries()) {
    const nextN = kept[i + 1] && kept[i + 1].t === "n";
    const by = x.w === "by" && nextN && kept.slice(0, i).every((y) => y.tags.has("X") || y.t === "u" || y.tags.has("MINE")) && kept.some((y) => y.t === "s") || x.w === "bid" && nextN;
    const letter = /^[bs]$/.test(x.w) && kept.some((y) => y.t === "s") && (nextN || kept[i - 1] && kept[i - 1].t === "n"); // "hdfcbank b 20 mkt"
    if (letter && x.w === "s") kept[i] = { ...x, tags: new Set(["SELL"]) };
    else if (by || letter || (x.tags.has("LO") && !x.tags.has("BUY") && !(kept[i - 1] && ["CANCEL", "EXIT", "CHANGE", "STOP", "CHARGES"].some((t) => kept[i - 1].tags.has(t))) && kept.some((y) => y.t === "s" || y.t === "n"))) kept[i] = { ...x, tags: new Set([...x.tags, "BUY"]) };
  }
  // "take 100 more of coal india", "get 20 tcs", "nhpc ke 8 share le aao"
  if (sized && kept.some((y) => y.t === "s") && !kept.some((y) => ["BUY", "SELL", "SHORT", "EXIT", "CANCEL", "STOP", "CHANGE", "ALERT", "TARGET", "ORDER", "TRIM", "Q"].some((t) => y.tags.has(t)))) for (const [i, x] of kept.entries()) {
    const n = kept[i + 1];
    const unit = kept[i + 2];
    if (/^(take|get|grab)$/.test(x.w) && i < 2 && n && n.t === "n" && !(unit && (unit.tags.has("PERCENT") || unit.tags.has("USD"))) || /^(le aao|le aana|ले आओ|ले आना)$/.test(x.w) && kept.some((y) => y.tags.has("SHAREU"))) kept[i] = { ...x, tags: new Set(["BUY"]) };
  }
  // a guessed misspelling never turns a plain "buy" into a sale
  if (kept.some((x) => x.tags.has("BUY") && !x.near)) for (const [i, x] of kept.entries()) if (x.near && (x.tags.has("SELL") || x.tags.has("SHORT"))) kept[i] = { ...x, t: "u", tags: EMPTY };
  return kept;
}
/**
 * "228 rupaye 50 paise" is one price, and a figure put right in the same breath ("400 sorry 450", "10 share, nahi 15 share", "not fifty,
 * sixty") leaves only the second one. Which figure is put right: the one of the same kind, and of two such the nearer in size.
 */
const TURN = /^(sorry|no|nope|nahi|nahin|nai|na|nhi|actually|oops|rather|galti|matlab|balki|correction|wait|arre|नहीं|नही|ना|सॉरी|मतलब|बल्कि|माफ|गलती)$/;
const PAISE = /^(paise|paisa|paisey|पैसे|पैसा)$/;
function amend(/** @type {Item[]} */ its) {
  const tag = (/** @type {Item | undefined} */ x, /** @type {string} */ t) => Boolean(x && x.tags.has(t));
  for (let i = 0; i + 3 < its.length; i += 1) {
    const [a, b, c, d] = its.slice(i, i + 4);
    if (a.t === "n" && tag(b, "RUPEE") && c.t === "n" && Number(c.v) < 100 && PAISE.test(d.w)) its.splice(i, 4, { ...a, v: Math.round((Number(a.v) + Number(c.v) / 100) * 100) / 100 }, b);
  }
  const plain = (/** @type {Item} */ x) => x.t !== "n" && x.t !== "s" && !["STOP", "TARGET", "TRIGGER", "AND", "PERCENT", "WATCHLIST", "ALERT"].some((t) => x.tags.has(t));
  for (let j = 1; j < its.length; j += 1) {
    if (its[j].t !== "n") continue;
    const unit = (/** @type {number} */ k) => (tag(its[k + 1], "SHAREU") ? "share" : tag(its[k + 1], "RUPEE") || tag(its[k - 1], "RUPEE") || tag(its[k - 1], "ATP") && its[k - 1].w !== "me" ? "price" : tag(its[k + 1], "PERCENT") ? "pct" : "");
    // the word that turns, right before the second figure (a small word or "make it" may stand between)
    let t = j - 1;
    while (t > 0 && j - t <= 3 && !TURN.test(its[t].w) && its[t].t !== "n" && its[t].t !== "s" && (its[t].t === "p" || tag(its[t], "X") || tag(its[t], "ATP") || tag(its[t], "MAKE") || tag(its[t], "RUPEE") || tag(its[t], "IT"))) t -= 1;
    const turned = t >= 0 && TURN.test(its[t].w);
    let n = j - 1;
    while (n >= 0 && plain(its[n])) n -= 1;
    const notFirst = n >= 1 && its[n].t === "n" && /^(not|nahi|नहीं)$/.test(its[n - 1].w) && its.slice(n + 1, j).every((x) => x.t === "p" || tag(x, "SHAREU") || tag(x, "RUPEE") || tag(x, "X") || tag(x, "ATP") || /^(but|balki)$/.test(x.w));
    if (!turned && !notFirst) continue;
    const mine = unit(j);
    /** @type {number[]} */ let pool = [];
    for (let k = (notFirst ? n : t) - (notFirst ? 0 : 1); k >= 0; k -= 1) if (its[k].t === "n") pool.push(k);
    if (pool.some((k) => unit(k) === mine && mine)) pool = pool.filter((k) => unit(k) === mine);
    else pool = pool.filter((k) => !mine || !unit(k));
    const gap = (/** @type {number} */ k) => Math.abs(Math.log(Number(its[k].v) / Number(its[j].v)));
    const k = pool.sort((a, b) => gap(a) - gap(b) || b - a)[0];
    if (k === undefined || gap(k) > 1.7) continue;
    // the second figure takes the first one's place; what was said between, and the word that turned, stay out of the reading
    its[k] = { ...its[j], n: its[k].n };
    const cut = new Set([j]);
    if (notFirst) cut.add(n - 1);
    else for (let z = t; z > k && TURN.test(its[z].w); z -= 1) cut.add(z);
    const shares = tag(its[j + 1], "SHAREU") && !tag(its[k + 1], "SHAREU");
    if (tag(its[j + 1], "SHAREU") || tag(its[j + 1], "RUPEE")) cut.add(j + 1);
    for (const z of [...cut].sort((x, y) => y - x)) its.splice(z, 1);
    const at = notFirst ? k - 1 : k;
    if (shares) its.splice(at + 1, 0, { t: "w", w: "shares", tags: new Set(["SHAREU"]), n: 1 });
    j = Math.max(0, k);
  }
}
/** @type {Set<string>} */ const EMPTY = new Set();
/** @type {Set<string>} */ const OFF = new Set(["OFF"]);

/* ------------------------------------------------------------------ one message (or one part of it) as a whole */
class Msg {
  constructor(/** @type {Item[]} */ its, /** @type {Ctx} */ ctx, /** @type {string} */ text) {
    this.its = its;
    this.ctx = ctx;
    this.text = text;
    /** @type {Set<string>} */ this.tags = new Set();
    for (const i of its) for (const t of i.tags) this.tags.add(t);
    this.stocks = its.filter((i) => i.t === "s");
    this.numbers = its.filter((i) => i.t === "n");
    this.q = /\?/.test(text);
    this.r = roles(its, ctx, this);
    // "the stop from 5590 to 5625": it stands at the first and goes to the second
    const move = /(\d[\d.]*)\s*(?:se|से|to|->|→)\s*(\d[\d.]*)/i.exec(text.replace(/,/g, ""));
    if (move && this.has("STOP") && this.its.filter((x) => x.t === "n").length === 2) Object.assign(this.r, { from: Number(move[1]), to: Number(move[2]) });
  }
  has(/** @type {string[]} */ ...t) {
    return t.some((x) => this.tags.has(x));
  }
  all(/** @type {string[]} */ ...t) {
    return t.every((x) => this.tags.has(x));
  }
  /** A word with this meaning that is not also one of `but`. */
  only(/** @type {string} */ tag, /** @type {string[]} */ ...but) {
    return this.its.some((i) => i.tags.has(tag) && !but.some((b) => i.tags.has(b)));
  }
  get index() {
    const i = this.its.find((x) => [...x.tags].some((t) => t.startsWith("IX:")));
    return i ? ([...i.tags].find((t) => t.startsWith("IX:")) || "").slice(3) : "";
  }
  get screen() {
    return this.its.flatMap((x) => [...x.tags].filter((t) => t.startsWith("SC:")).map((t) => t.slice(3)));
  }
  get pnl() {
    return this.has("PNL");
  }
  /** @returns {{ symbol?: string, list?: string[], none?: true }} the one stock meant */
  stock(/** @type {{ held?: boolean, pending?: boolean }} */ { held, pending } = {}) {
    const s = this.stocks[0];
    if (s) {
      const list = s.list || [];
      if (list.length === 1) return { symbol: list[0] };
      const pool = held ? Object.keys(this.ctx.pos || {}) : pending ? (this.ctx.pending || []).map((p) => p.symbol) : [];
      const fit = [...new Set(list.concat(family(s.w)))].filter((x) => pool.includes(x));
      return fit.length === 1 ? { symbol: fit[0] } : { list: fit.length ? fit : list };
    }
    if (this.has("IT") && this.ctx.talk) return { symbol: this.ctx.talk };
    return { none: true };
  }
}
/** Every large company of a house, for what is held: "adani" is also ADANIENSOL. */
const family = (/** @type {string} */ w) => {
  const k = stocks.key(w).split(" ")[0].toUpperCase();
  return k.length >= 4 ? [...stocks.EVERYDAY].filter((s) => s.startsWith(k)) : [];
};

/** What each number is: shares, rupees, a price, a stop, a target … @returns {Roles} */
function roles(/** @type {Item[]} */ its, /** @type {Ctx} */ ctx, /** @type {Msg} */ m) {
  /** @type {Roles} */ const r = { bare: [] };
  const at = (/** @type {number} */ i) => its[i] || { t: "", w: "", tags: EMPTY, n: 0 };
  const is = (/** @type {number} */ i, /** @type {string[]} */ ...t) => t.some((x) => at(i).tags.has(x));
  const filler = (/** @type {number} */ i) => at(i).t === "w" && (at(i).tags.has("X") || at(i).tags.has("OFV") || at(i).tags.has("PUT")) && !is(i, "ATP", "STOP", "TARGET", "TRIGGER");
  const ROLE = /** @type {const} */ (["STOP", "TARGET", "TRIGGER"]);
  // "sl 398 tgt 410" or "398 sl 410 tgt": the last of those words has its number after it, or it has not
  const lastRole = its.reduce((z, x, i) => (ROLE.some((t) => x.tags.has(t)) ? i : z), -1);
  const leads = its.some((x, i) => x.t === "n" && i > lastRole && !(its[i + 1] && its[i + 1].tags.has("SHAREU")));
  its.forEach((x, i) => {
    if (x.tags.has("HALF") && (is(i + 1, "PERCENT") || at(i + 1).w === "a" && is(i + 2, "PERCENT"))) r.pct = 0.5; // "half a percent"
    if (x.t !== "n") return;
    const v = Number(x.v);
    if (is(i - 1, "MINE") && is(i - 2, "OFV", "X") && at(i - 2).w === "of" && at(i - 3).t === "n") return void (r.have = v); // "30 of my 100": what is held, not what is sold
    const next = at(i + 1);
    const nextp = is(i + 1, "RUPEE") ? i + 2 : i + 1; // past "rupaye"
    const prevp = is(i - 1, "RUPEE") ? i - 2 : i - 1;
    const rupee = nextp !== i + 1 || prevp !== i - 1;
    if (is(i + 1, "PERCENT")) return void (r.pct = v);
    if (is(i + 1, "USD") || is(i - 1, "USD")) return void (r.usd = v);
    if (is(i - 1, "QTYW") && at(i - 2).t === "n" && is(i + 1, "ATP")) return void (r.price = r.price ?? v); // "30 qty 1240 ke rate pe"
    if (is(i + 1, "SHAREU") && !is(i + 1, "RUPEE")) return void (r.qty = r.qty ?? v);
    if (/^(am|pm|baje|बजे)$/.test(next.w) || /^(subah|shaam|sham)$/.test(at(i - 1).w)) return void (r.time = v);
    // what stands just before, past small words; then what stands just after
    let b = prevp;
    let steps = 0;
    while (steps < 3 && (is(b, "ATP") || filler(b) || is(b, "RUPEE"))) {
      b -= 1;
      steps += 1;
    }
    let a = nextp;
    let st = 0;
    while (st < 2 && (is(a, "OFV") || filler(a) || is(a, "ATP"))) {
      a += 1;
      st += 1;
    }
    const before = ROLE.find((t) => is(b, t));
    const after = ROLE.find((t) => is(a, t));
    if (at(i - 1).w === "bid") return void (r.price = r.price ?? v); // "bid 415 for 200 itc"
    /** @type {string | undefined} */ const role = leads ? (before && !(after && is(nextp, "OFV") && !is(b, "TRIGGER") && at(b - 1).t === "n") ? before : is(nextp, "OFV") ? after : undefined) : after || before;
    if (role && !is(b, "QTYW")) {
      if (role === "STOP") r.stop = r.stop ?? v;
      if (role === "TARGET") r.target = r.target ?? v;
      if (role === "TRIGGER") r.trigger = r.trigger ?? v;
      return;
    }
    if (is(b, "QTYW") && !(at(b - 1).t === "n" && is(nextp, "ATP"))) return void (r.qty = r.qty ?? v);
    if (is(prevp, "ATP") && !is(prevp, "OFV") && !/^(me|में|मे|mein)$/.test(at(prevp).w) && !is(nextp, "ATP") || is(nextp, "ATP") || is(nextp + 1, "ATP") && is(nextp, "OFV") || is(nextp, "ABOVE", "BELOW") || is(nextp + 1, "ABOVE", "BELOW") && is(nextp, "OFV", "X") || is(prevp, "ABOVE", "BELOW")) return void (r.price = r.price ?? v, r.prices = [...(r.prices || []), v]);
    if (is(i - 1, "WORTHOF") || is(nextp, "WORTHOF") || is(nextp + 1, "WORTHOF")) return void (r.value = r.value ?? v);
    if (is(nextp, "OFV") && !is(nextp + 1, "SHAREU") && (at(nextp + 1).t !== "" || ctx.asked)) return void (rupee || v >= 1000 || /^(ka|का)$/.test(at(nextp).w) ? (r.value = r.value ?? v) : (r.bare.push({ v, i }), undefined));
    if (rupee) return void (m.stocks.length && v < 1000 && !is(nextp, "OFV") ? (r.price = r.price ?? v) : (r.value = r.value ?? v));
    r.bare.push({ v, i });
  });
  // bare numbers: before the stock, shares; after it, shares too, unless it could be the stock's price
  const si = its.findIndex((x) => x.t === "s");
  const sym = m.stocks[0] && (m.stocks[0].list || []).length === 1 ? (m.stocks[0].list || [])[0] : m.has("IT") ? ctx.talk : undefined;
  const last = sym && ctx.last ? ctx.last[sym] : undefined;
  for (const { v, i } of r.bare) {
    const priceLike = last && Math.abs(v / last - 1) <= 0.2;
    if (r.qty === undefined && r.value === undefined && (i < si || !priceLike) && Number.isInteger(v)) r.qty = v;
    else if (r.price === undefined) {
      r.price = v;
      r.doubt = r.qty === undefined && r.value === undefined;
    }
  }
  return r;
}

/* ------------------------------------------------------------------ the rules */
/** @type {(action: string, input?: Input) => Result} */ const act = (action, input = {}) => ({ action, input });
/** @type {(about: string, action?: string, input?: Input, options?: string[]) => Result} */ const ask = (about, action, input = {}, options) => ({ ask: about, ...(action ? { want: { action, input } } : {}), ...(options && options.length ? { options } : {}) });
/** @type {() => Result} */ const none = () => ({ none: true });
/** @type {() => Result} */ const open = () => ({ open: true });

/** A stock that the action needs, or the question for it. */
function withStock(/** @type {Msg} */ m, /** @type {string} */ action, /** @type {Input} */ input, /** @type {{ held?: boolean, pending?: boolean, talk?: boolean }} */ opts = {}) {
  const s = m.stock(opts);
  if (s.symbol) return act(action, { symbol: s.symbol, ...input });
  if (s.none && opts.talk && m.ctx.talk) return act(action, { symbol: m.ctx.talk, ...input });
  return ask("symbol", action, input, s.list);
}

/** What is still missing from an order to open a position. */
function finishPlace(/** @type {Input} */ i, /** @type {Ctx} */ ctx, /** @type {{ list?: string[], short?: boolean }} */ { list, short } = {}) {
  if (!i.symbol) return ask("symbol", "order.place", i, list);
  if (!i.side) return ask("side", "order.place", i);
  const held = Number((ctx.pos || {})[i.symbol] || 0);
  if (i.side === "SELL" && !short) {
    if (held > 0) {
      /** @type {Input} */ const e = { scope: "symbol", symbol: i.symbol };
      for (const k of ["qty", "price"]) if (i[k] !== undefined) e[k] = i[k];
      return act("order.exit", e);
    }
    return ask("purpose", "order.place", i);
  }
  if (i.qty === undefined && i.value === undefined) return ask("quantity", "order.place", i);
  if ((i.type === "LIMIT" && i.price === undefined) || (i.type === "SL" && i.trigger === undefined)) return ask("price", "order.place", i);
  return act("order.place", i);
}

const ORDERING = ["BUY", "SELL", "SHORT"];
/** Words that only look like an order verb here: "short" in "short positions", "close" in "market close". */
const verb = (/** @type {Msg} */ m, /** @type {string} */ t) => m.its.some((x) => x.tags.has(t) && !(t === "SHORT" && m.its.some((y) => y.tags.has("POSITION"))));

/** An order to buy, sell or go short. @returns {Result | null} */
function placeRule(/** @type {Msg} */ m) {
  const buy = m.has("BUY") && !m.its.every((x) => !x.tags.has("BUY") || x.tags.has("EXECUTED"));
  const sell = m.has("SELL");
  const short = m.has("SHORT");
  const r = m.r;
  const sized = r.qty !== undefined || r.value !== undefined;
  if (!buy && !sell && !short) {
    // "reliance mein 25000 rupaye laga do": money put into a stock buys it
    if (m.stocks.length === 1 && r.value !== undefined && m.has("PUT") && (m.has("RUPEE") || /^\s*[\d.]+\s*(?:k|l|lakh|hazar|hazaar|thousand)?\s*(?:ka|ke|का|के)\s/i.test(m.text)) && !m.q && !m.has("Q", "ALERT", "STOP", "ORDER", "WATCHLIST", "CHANGE", "POSITION", "SHOULD", "EXIT", "CANCEL") && /(^|\s)(me|mein|men|in|into|में|मे|ka|ke|का|के)(\s|$)/i.test(m.text)) return place(m, "BUY", false);
    // "100 siemens": a size and a stock, nothing else
    if (/^ns$/.test(m.its.filter((x) => x.t !== "p").map((x) => x.t).join("")) && Number.isInteger(m.numbers[0].v) && !m.q) return place(m, undefined, false);
    // a stock, a number of shares and a price, and nothing that asks: the side is missing
    if (m.stocks.length && sized && !m.q && !m.has("Q", "ALERT", "STOP", "ORDER", "WATCHLIST", "CHANGE", "POSITION", "SHOULD", "EXIT", "CANCEL", "PRICE") && (r.price !== undefined || m.has("SHAREU", "MKT", "PUT"))) return place(m, undefined, false);
    if (m.has("ORDER") && m.has("PUT", "MAKE", "NEWW") && (m.stocks.length || sized) && !m.has("PENDING", "CANCEL", "CHANGE", "STOP")) return place(m, undefined, false);
    return null;
  }
  return place(m, short || sell ? "SELL" : "BUY", short);
}
function place(/** @type {Msg} */ m, /** @type {string | undefined} */ side, /** @type {boolean} */ short) {
  const r = m.r;
  const s = m.stock({ held: side === "SELL" && !short });
  /** @type {Input} */ const i = {};
  if (s.symbol) i.symbol = s.symbol;
  if (side) i.side = side;
  if (r.qty !== undefined) i.qty = r.qty;
  else if (r.value !== undefined) i.value = r.value;
  const conditional = r.price !== undefined && m.has("ABOVE", "BELOW") && !m.has("LIMIT");
  if (r.trigger !== undefined) {
    i.type = "SL";
    i.trigger = r.trigger;
    if (r.price !== undefined) i.price = r.price;
  } else if (conditional && ((side === "BUY" && m.has("ABOVE")) || (side === "SELL" && m.has("BELOW")))) {
    i.type = "SL";
    i.trigger = r.price;
  } else if (r.price !== undefined && !m.has("MKT")) {
    i.type = "LIMIT";
    i.price = r.price;
  } else if (m.has("MKT") || /\bcmp\b/i.test(m.text)) i.type = "MARKET";
  else if (m.only("LIMIT", "MAXW") && m.has("LIMIT")) i.type = "LIMIT";
  if (r.stop !== undefined) i.stop = r.stop;
  if (r.target !== undefined) i.target = r.target;
  // "sell half", "sell all" of a stock held is an exit
  if (side === "SELL" && !short && (m.has("HALF", "QUARTER", "ALL") || r.pct !== undefined || !m.stocks.length && !m.has("IT") && !r.qty && !m.stocks.length)) return exitRule(m);
  return finishPlace(i, m.ctx, { list: s.list, short });
}

/** Out of a position. @returns {Result} */
function exitRule(/** @type {Msg} */ m) {
  const r = m.r;
  /** @type {Input} */ const size = {};
  if (r.pct !== undefined) size.percent = r.pct;
  else if (m.has("HALF")) size.percent = 50;
  else if (m.has("QUARTER")) size.percent = m.numbers.some((n) => n.v === 3) ? 75 : 25;
  else if (r.qty !== undefined) size.qty = r.qty;
  if (size.percent === 100) delete size.percent;
  const partly = m.has("TRIM") && !Object.keys(size).length;
  if (r.price !== undefined && !m.has("MKT")) size.price = r.price;
  else if (r.target !== undefined) size.price = r.target;
  const held = Object.keys(m.ctx.pos || {});
  const s = m.stock({ held: true });
  if (partly) return ask(s.symbol ? "quantity" : "symbol", "order.exit", { scope: "symbol", ...(s.symbol ? { symbol: s.symbol } : {}) }, s.list);
  if (s.symbol) return act("order.exit", { scope: "symbol", symbol: s.symbol, ...size });
  if (s.list) return ask("symbol", "order.exit", { scope: "symbol", ...size }, s.list);
  if (m.has("LOSING") || (m.has("PNL") && /loss|ghat|nuks|घाट|नुक/i.test(m.text) && m.has("ALL", "POSITION") && !m.has("IT"))) return act("order.exit", { scope: "losing", ...size });
  if (m.has("WINNING")) return act("order.exit", { scope: "winning", ...size });
  if (/\b(the|my) book\b/i.test(m.text) && !m.has("IT")) return act("order.exit", { scope: "all", ...size });
  const many = m.has("BOTH") ? 2 : m.has("TRIO") ? 3 : 0;
  if (many) return many === held.length ? act("order.exit", { scope: "all", ...size }) : ask("symbol", "order.exit", { scope: "symbol", ...size }, held);
  if (m.has("IT") && !m.all("ALL", "POSITION")) return ask("symbol", "order.exit", { scope: "symbol", ...size }, held);
  if (m.has("ALL") || /positions|trades|पोज[ीि]श[नं]स|पोजीशन्स/i.test(m.text)) return act("order.exit", { scope: "all", ...size });
  if (m.ctx.talk && held.includes(m.ctx.talk)) return act("order.exit", { scope: "symbol", symbol: m.ctx.talk, ...size });
  if (held.length === 1) return act("order.exit", { scope: "symbol", symbol: held[0], ...size });
  if (/book/i.test(m.text) && /profit|munafa/i.test(m.text)) return act("order.exit", { scope: "winning", ...size });
  return ask("symbol", "order.exit", { scope: "symbol", ...size }, held);
}

/** "my lupin order should be for 25 shares now": a wish about a waiting order, not a question. */
const WISH = (/** @type {Msg} */ m) => m.has("ORDER") && m.numbers.length > 0 && !m.q && /should be|must be|hona chahiye|होना चाहिए/i.test(m.text) && (m.ctx.pending || []).length > 0;

const PRICEY = ["PRICE", "LEVEL", "FORECAST", "PLAN", "NEWS", "DELIVERYP", "ACCURACY"];

/** "never more than 8 orders", "चार से ज़्यादा … मत": a limit, said with a "no". */
const capped = (/** @type {Msg} */ m) => m.has("CAP") || (m.has("NOT") && /more than|above|se (zyada|jyada|zada|upar)|से (ज़्यादा|ज्यादा|ऊपर|अधिक)/i.test(m.text));

/** The message's own order words, when it is a question and not an order. */
function asking(/** @type {Msg} */ m) {
  if (m.has("SHOULD", "FIRST")) return true;
  if (!m.has("Q") && !m.q) return false;
  // "sbin becho?" is still a question; "kya" beside an order verb too
  return m.q || m.its.some((x, i) => x.tags.has("Q") && !(i > 0 && /^(koi|any|is|are)$/.test(x.w) && !/^(what|how|who|which|when|where|why)/.test(m.its[i - 1].w)));
}

/** Said of what is over: "already sold my biocon", "maine gel bech diya tha". */
const PAST = /\b(already|i have|i've|i) (already )?(sold|bought|exited|covered)\b|(bech|kharid|le|nikal|बेच|खरीद|ख़रीद|ले|निकाल)\s?(diya|di|liya|li|chuka|chuki|दिया|दी|लिया|ली|चुका|चुकी)\s?(tha|thi|hota|hai|hun|hoon|था|थी|होता|है|हूँ|हूं)(?![a-z\u0900-\u097F])/i;
/** "if nifty falls, sell everything": no order here waits for an index. */
const WHENEVER = /(gire|toote|tute|badhe|chadhe|jaye|jaaye|गिरे|टूटे|बढ़े|चढ़े|जाए|जाये)\s+(to|toh|तो)(?![a-z\u0900-\u097F])|^\s*(if|when|agar|jab|अगर|जब)(?![a-z\u0900-\u097F])/i;

/** @type {[string, (m: Msg) => Result | null][]} */
const RULES = [
  ["quoted", (m) => {
    if (/https?:|www\./i.test(m.text)) return open();
    const named = /(^|\s)(news|tip|breaking|fwd|forwarded|खबर|ख़बर|न्यूज|न्यूज़|टिप|ब्रेकिंग)\s*[:\-–]/i.test(m.text);
    const q = named || /["“«]([^"“”«»]{6,})["”»]|(^|\s)['‘][^'’]{6,}['’](?=$|[\s.,!?])/.test(m.text) || m.has("QUOTED");
    return q && (m.has("BUY", "SELL", "SHORT", "EXIT", "OFF", "ON", "CANCEL") || m.has("QUOTED") && m.stocks.length) && !(m.has("SHOULD") && !m.has("QUOTED") && !named) ? open() : null;
  }],
  ["past", (m) => {
    const t = m.text;
    if (!(m.has("BUY", "SELL", "SHORT", "EXIT", "EXECUTED") || PAST.test(t))) return null;
    if (/\b(kaash|kash|if only|i wish)\b|काश/i.test(t)) return none();
    // looking back at a trade, or at one that was never made: nothing to do and nothing the desk's data answers
    if (/\bwould(?: have|'ve)\b|\bif i had\b|\b(?:liya|becha|kharida|kiya) hota\b|(?:लिया|बेचा|ख़?रीदा|किया) होता/i.test(t) && !m.has("ORDER")) return open();
    if (/\bgalti\b|गलती|ग़लती|\bmistake\b/i.test(t) && m.has("Q", "EXECUTED") && !m.numbers.length && !m.has("SHOULD")) return open();
    const own = /\bdid i\b|\b(have|had) i (sold|bought)|\b(maine|mene|meine)\b|मैंने|मैने/i.test(t);
    const what = m.q || /^\s*did i\b|\b(kaun|kon|kaunse|konse|kya|kitne|kitna|what|which)\b|कौन|क्या|कितन/i.test(t);
    if (own && what && !m.has("SHOULD", "PNL", "YESTERDAY", "WEEK", "MONTH", "ACCURACY", "CHARGES")) return act("account.trades");
    if (m.has("EXECUTED") && m.has("YESTERDAY") && m.has("MINE") && !what && !m.has("Q", "SHOW", "ALERT", "STOP", "NOT", "PNL", "CHARGES")) return none(); // what was done yesterday, only told
    return PAST.test(t) && !what && !m.has("Q", "SHOW", "ALERT", "STOP", "NOT") && !m.numbers.some((n) => n.v !== 1) ? none() : null;
  }],
  ["refusal", (m) => {
    if (!m.has("NOT") || (m.has("OR") && m.has("FIRST", "SHOULD"))) return null;
    if (capped(m) && m.numbers.length && !m.stocks.length) return null; // "never let me lose more than 3000 in a day" sets a limit
    if (m.has("NOTIFY", "ALERT") && m.has("NOT") && !m.stocks.length && !m.has("ORDER", "BUY", "SELL")) return null;
    if (m.q && m.has("WHY", "Q")) return null;
    // "I don't need the exit guard, turn it off": the "no" is the reason, the switch is the request
    const comma = m.its.findIndex((x) => x.t === "p" && x.w !== "?");
    if (comma > 0 && SWITCHES.some(([t]) => m.has(t)) && m.its.slice(comma).some((x) => x.tags.has("OFF") || x.tags.has("ON")) && !m.its.slice(comma).some((x) => x.tags.has("NOT"))) return null;
    if (m.has("ALERT", "WATCHLIST") && m.its.some((x) => x.tags.has("REMOVE"))) return null; // "don't need the alert, delete it"
    return none();
  }],
  ["greeting", (m) => {
    const rest = m.its.filter((x) => x.t !== "p" && !["HELLO", "THANKS", "X", "YES", "NO", "MINE", "NOW", "TODAY"].some((t) => x.tags.has(t)));
    if (rest.length || !m.its.length) return null;
    return m.has("HELLO", "THANKS", "YES", "NO") ? none() : null;
  }],
  ["smalltalk", (m) => (m.has("CHITCHAT") && !m.stocks.length && !m.index && !m.has("MARKET", "POSITION", "GLOBAL", "SECTOR", "VIX", "HEALTH", "PNL") ? open() : null)],
  // "can a small trader …", "is it smart to average a losing trade": about trading in general, not about a stock of mine
  ["general", (m) => (!m.stocks.length && !m.index && !m.ctx.talk && /^\s*(?:can|could|do|does|should|will) (?:a|an|any|anyone|someone|people|most|retail)\b|\b(?:is|was) it (?:ever )?(?:smart|wise|good|bad|ok|okay|safe|legal|worth|possible|better)\b.*\b(?:a|an|any) \w+/i.test(m.text) && !m.has("VIX", "HOLIDAY") ? open() : null)],
  ["help", (m) => (m.has("HELP") && !m.stocks.length && !m.has("WHY", "ALERT", "NEWS") ? act("help") : null)],
  // ---- concepts: "what is a pivot", "difference between …"
  ["concept", (m) => {
    if (!m.has("WHY") || m.has("USAGE") && m.has("AI")) return null;
    if (m.stocks.length && !m.has("WHY")) return null;
    if (m.has("PLAN") && m.stocks.length === 1 && /kaise trade|how to trade/i.test(m.text)) return null;
    if (m.has("SHOW") && m.has("JOURNAL")) return null;
    return open();
  }],
  // ---- the chat itself
  ["schedule", (m) => {
    if (m.has("SCHEDULE") && m.has("TRADINGW") || (m.its.some((x) => x.tags.has("SCHEDULE") && x.n > 1))) return null;
    if (/^\s*(schedule|scheduled)?.*(scheduled questions?|scheduled|schedule list|शेड्यूल्ड)/i.test(m.text) && !timeIn(m.text)) return act("schedule.list");
    const time = timeIn(m.text);
    if (time && (m.has("EVERYDAY") || m.has("SCHEDULE")) && !m.has("ALERT")) {
      const a = afterColon(m.text) || (/["“«]([^"“”«»]{4,})["”»]/.exec(m.text) || [])[1];
      return act("schedule.add", { time, ...(a ? { ask: a } : {}) });
    }
    if (time && afterColon(m.text)) return act("schedule.add", { time, ask: afterColon(m.text) });
    return m.has("SCHEDULE") && !time && m.has("SHOW", "MINE", "Q", "PROMPTW") && !m.has("ON", "OFF") ? act("schedule.list") : null;
  }],
  ["chat", (m) => {
    if (m.has("SAVEW") && m.has("PROMPTW") && !m.stocks.length) return act("prompt.save");
    if (!m.has("CHATW")) return null;
    if (m.has("SEARCHW")) return act("chat.search", { q: searchWords(m) });
    if (m.has("EXPORT")) return act("chat.export");
    if (m.has("NEWW") || m.has("ON")) return act("chat.new");
    return null;
  }],
  // ---- settings and jobs, by their own names (settings.js)
  ["setting", settingRule],
  // ---- switches
  ["kill", (m) => {
    if (!m.has("KILL") || asking(m) && m.has("Q") || m.has("PENDING", "ORDER") && !/switch|स्विच/i.test(m.text)) return null;
    return m.has("OFF") && !m.has("ON") && !/stop/i.test(m.text) && !/kar do|dabao|press|hit/i.test(m.text) ? ask("what") : act("kill");
  }],
  ["switch", switchRule],
  ["aiLimit", (m) => {
    const v = m.r.usd ?? (m.has("AI") && m.has("LIMITW") ? m.r.price ?? m.r.value ?? m.r.qty ?? m.r.bare[0]?.v : undefined);
    return v !== undefined && m.has("AI", "LIMITW", "USAGE") ? act("ai.limit", { usd: v }) : null;
  }],
  ["aiUse", (m) => (m.has("AI") && (m.has("USAGE", "CHARGES") || m.has("LIMITW") && m.has("Q", "SHOW")) ? act("ai.usage") : null)],
  ["prefs", prefRule],
  ["limits", limitRule],
  ["trail", (m) => {
    if (!m.has("TIGHT", "LOOSE") && !(m.has("TRAIL") && m.has("STANDARD"))) return null;
    if (!m.has("TRAIL", "STOP") || m.r.stop !== undefined || asking(m)) return null;
    const s = m.stock({ held: true });
    const tightness = m.has("TIGHT") ? "tighter" : m.has("LOOSE") ? "looser" : "standard";
    if (s.list) return ask("symbol", "trail.adjust", { tightness }, s.list);
    if (m.has("IT") && s.none) return ask("symbol", "trail.adjust", { tightness });
    return act("trail.adjust", s.symbol ? { symbol: s.symbol, tightness } : { tightness });
  }],
  ["alert", alertRule],
  ["watchlist", (m) => {
    if (!m.has("WATCHLIST") || m.has("NEWS") || (m.has("OPENUP") && !m.stocks.length && !m.has("ADD"))) return null;
    const rem = m.has("REMOVE") || (m.has("OFF") && !m.has("ADD"));
    const add = m.has("ADD", "PUT");
    if (m.stocks.length || m.has("IT") || rem || add) {
      if (rem && !(m.only("ADD", "REMOVE"))) return withStock(m, "watchlist.remove", {});
      if (add || m.stocks.length) return withStock(m, "watchlist.add", {});
    }
    return act("watchlist.show");
  }],
  // ---- outside what the desk trades
  ["decline", (m) => (m.index && !m.stocks.length && WHENEVER.test(m.text) && m.has("BUY", "SELL", "SHORT", "EXIT") ? ask("what") : declineRule(m))],
  // ---- a question that only sounds like an order
  ["condition", (m) => {
    if (!m.has("IF") || !(m.has("BUY", "SELL", "SHORT", "EXIT")) || m.its.every((x) => !x.tags.has("IF") || /^(tab|तब)$/.test(x.w))) return null;
    return ask("what");
  }],
  ["picksAsk", (m) => (!m.stocks.length && !m.has("IT") && m.has("PICKS") && !m.has("SCREENER", "HOLDINGS", "NEARHIGH", "NEARLOW", "VOLUMEH", "OVERSOLD", "OVERBOUGHT", "SECTOR", "GAINERS", "LOSERS", "TEN", "TOPTEN", "SCANNER", "SETUPM", "RSI", "POSITION") && m.r.qty === undefined ? act("picks.day") : null)],
  ["compare", (m) => {
    const two = [...new Set(m.stocks.flatMap((s) => (s.list || []).length === 1 ? s.list || [] : []))];
    return two.length >= 2 && (m.has("COMPARE") || (m.has("Q") && !m.has("BUY", "SELL", "SHORT", "EXIT", "ORDER", "POSITION")) || (m.has("OR") && (m.q || m.has("Q", "SHOULD", "BEST")))) ? act("stock.compare", { symbols: two }) : null;
  }],
  ["advice", (m) => {
    const trade = m.has("BUY", "SELL", "SHORT", "EXIT") || m.its.some((x) => x.tags.has("SHOULD") && x.w !== "hold" || x.tags.has("FIRST"));
    const hold = /\bhold\b|होल्ड/i.test(m.text);
    if (/\b(am i|do i) (still )?(short|long|in|hold|have|own)\b/i.test(m.text) && m.stocks.length && !m.has("SHOULD", "FIRST")) return withStock(m, "account.positions", {});
    if (m.has("GLOBAL") && !m.stocks.length || WISH(m)) return null;
    if (!(trade || hold) || m.index && !m.stocks.length) return null;
    if (!(asking(m) || (hold && !m.has("BUY")))) return null;
    if (m.has("PROTECT", "HOLDINGS", "CHARGES", "FUNDS", "ACCURACY", "AI", "MARKET") && !m.has("SHOULD", "FIRST")) return null;
    if (m.has("ORDER", "EXECUTED") && !m.has("SHOULD", "FIRST")) return null;
    if (m.stocks.length && (m.has("WHEREQ") || /\b(kaha|kahan|where)\b|कहां|कहाँ/i.test(m.text)) && m.has("BUY", "PLAN", "STOP") || m.has("PLAN") && m.stocks.length && !m.has("FIRST", "SHOULD")) return null;
    if (m.has("GOAL") && !m.stocks.length) return null;
    if (m.has("TIME", "OPENONES") && !m.stocks.length) return null;
    if (m.has("TARGET", "STOP") && !m.has("BUY", "SELL", "EXIT")) return m.stocks.length || m.has("IT") ? withStock(m, "stock.plan", {}) : null;
    if (m.only("PNL", "EXIT") && m.has("MINE") && !m.stocks.length) return null;
    if (m.has("NEWS") || (m.has("PRICE", "LEVEL", "FORECAST") && !m.has("SHOULD", "FIRST", "BUY", "SELL"))) return null;
    if (!m.stocks.length && !m.has("IT") && m.has("POSITION", "OPENONES") && m.has("SHOULD")) return act("account.positions");
    if (!m.stocks.length && !m.has("IT") && !m.ctx.talk && m.has("PICKS", "BEST", "TODAY")) return act("picks.day");
    return withStock(m, "stock.advice", {}, { held: m.has("SELL", "EXIT") || hold, talk: true });
  }],
  // ---- orders
  ["cancel", (m) => {
    const away = m.has("CANCEL") || m.has("REMOVE") && m.has("PENDING") && m.has("ALL", "MINE") && !m.has("POSITION", "ALERT", "STOP", "WATCHLIST") && !m.numbers.length || m.has("KILL") && m.has("PENDING", "ORDER") || (m.has("REMOVE", "EXIT", "OFF") && (m.has("ORDER") || /pending|पेंडिंग/i.test(m.text)) && !m.has("POSITION", "CHANGE", "BUY", "SELL") && !m.numbers.length);
    if (!away || asking(m) && m.has("Q") || m.has("SHOW")) return null;
    const p = [...new Set((m.ctx.pending || []).map((x) => x.symbol))];
    const s = m.stock({ pending: true });
    if (s.symbol) return act("order.cancel", { scope: "symbol", symbol: s.symbol });
    if (s.list) return ask("symbol", "order.cancel", { scope: "symbol" }, s.list);
    if (/(?<!every )\bone of\b|\bkoi ek\b|\bek order\b|कोई एक|किसी एक/i.test(m.text) && p.length > 1) return ask("order", "order.cancel", { scope: "symbol" }, p);
    if (m.has("IT") && !(m.has("ORDER") && p.length === 1)) return ask("symbol", "order.cancel", { scope: "symbol" }, p);
    if (m.has("ALL", "ORDERS") || /\ball\b/i.test(m.text)) return act("order.cancel", { scope: "all" });
    if (p.length === 1) return act("order.cancel", { scope: "symbol", symbol: p[0] });
    return ask("order", "order.cancel", { scope: "symbol" }, p);
  }],
  ["modify", (m) => {
    const p = [...new Set((m.ctx.pending || []).map((x) => x.symbol))];
    const pend = m.has("ORDER") || (m.has("CHANGE") && !m.has("STOP"));
    if (!pend || m.has("STOP", "TRAIL") || asking(m) && !WISH(m) || m.has("SHORT")) return null;
    const r = m.r;
    const change = m.has("CHANGE") || /\b(increase|raise|reduce|decrease|lower)\b/i.test(m.text) || WISH(m) || (p.length > 0 && m.has("MAKE", "PUT"));
    if (!change || (m.has("BUY", "SELL") && !m.has("CHANGE"))) return null;
    /** @type {Input} */ const i = {};
    const says = m.has("QTYW", "SHAREU");
    if (says && r.qty !== undefined) i.qty = r.qty;
    else if (r.price !== undefined) i.price = r.price;
    else if (r.qty !== undefined) i[says ? "qty" : "price"] = r.qty;
    else if (r.value !== undefined) i.price = r.value;
    const s = m.stock({ pending: true });
    const sym = s.symbol || (s.none && p.length === 1 ? p[0] : undefined);
    if (!sym) return s.list ? ask("symbol", "order.modify", i, s.list) : ask("order", "order.modify", i, p);
    if (i.qty === undefined && i.price === undefined) return ask("price", "order.modify", { symbol: sym });
    return act("order.modify", { symbol: sym, ...i });
  }],
  ["stop", (m) => {
    // "protect icici bank at 1390", "पीएफसी का घाटा 396 पर रोक देना"
    const hold = m.stocks.length === 1 && m.numbers.length === 1 && !m.q && !m.has("Q", "BUY", "SELL", "SHORT", "ALERT", "TRAIL") && (m.has("PROTECT") && m.r.price !== undefined || m.has("PNL") && /loss|ghat|nuks|घाट|नुक/i.test(m.text) && m.has("OFF"));
    if (hold) {
      const own = m.stock({ held: true });
      const at = m.r.price ?? m.r.qty ?? m.r.value;
      return own.symbol ? act("order.stop", { symbol: own.symbol, trigger: at }) : ask("symbol", "order.stop", { trigger: at }, own.list);
    }
    if (!m.has("STOP") || m.has("TRAIL")) return null;
    const sk = m.stock({ held: true }).symbol;
    const isShort = m.has("SHORT") && sk !== undefined && Number((m.ctx.pos || {})[sk] || 0) < 0 && m.r.qty === undefined; // "my dlf short, its stop 731"
    if (m.has("BUY") || (m.has("SHORT") && !isShort) || (m.has("SELL") && (m.r.stop === undefined || m.r.qty !== undefined))) return null;
    if (m.has("PROTECT") || (m.r.stop === undefined && m.r.price === undefined && (m.q || m.has("Q")))) return null;
    if (m.r.qty !== undefined && m.r.price !== undefined && m.r.stop !== undefined) return null;
    if (m.has("OFF", "REMOVE") && !m.has("PUT") && m.r.stop === undefined) return ask("what");
    if (m.has("PLAN") && m.r.stop === undefined) return null;
    const trigger = m.r.to ?? m.r.stop ?? m.r.price ?? m.r.trigger ?? m.r.qty ?? m.r.value;
    const s = m.stock({ held: true });
    const held = Object.keys(m.ctx.pos || {});
    const sym = s.symbol || (s.none && !m.has("IT") ? (m.ctx.talk && held.includes(m.ctx.talk) ? m.ctx.talk : held.length === 1 ? held[0] : undefined) : undefined);
    /** @type {Input} */ const i = trigger === undefined ? {} : { trigger };
    if (!sym) return ask("symbol", "order.stop", i, s.list || held);
    return trigger === undefined ? ask("price", "order.stop", { symbol: sym }) : act("order.stop", { symbol: sym, trigger });
  }],
  ["exit", (m) => {
    if (!m.stocks.length && m.has("NEARHIGH", "NEARLOW", "RSI", "OVERSOLD", "OVERBOUGHT", "SCREENER", "VOLUMEH", "ACCURACY", "TEN")) return null; // "… wale share nikalo": show them
    const out = m.has("EXIT", "TRIM");
    const shut = m.has("OFF") && (m.stocks.length || m.has("POSITION", "IT", "LOSING", "WINNING") || m.has("TRADEW") && m.has("ALL", "MINE")) && !m.has("TRADINGW", "MARKET");
    if (!out && !shut) return null;
    if (m.has("MARKET") && !m.stocks.length && !m.has("POSITION", "ALL") || asking(m) || m.has("YESTERDAY", "WEEK", "MONTH") || m.index && !m.stocks.length) return null;
    if (m.has("BUY") && !m.has("SHORT", "POSITION", "TRIM") && !/buy ?back/i.test(m.text) || m.has("TIME") || !m.has("TRIM") && m.its.every((x) => !x.tags.has("EXIT") || x.tags.has("SHORT")) && !shut) return null;
    if (m.its.every((x) => !x.tags.has("EXIT") || x.tags.has("CLOSED")) && !shut && !(m.has("IT") && m.ctx.talk && Object.keys(m.ctx.pos || {}).includes(m.ctx.talk)) && !m.has("POSITION", "MAKE", "ALL", "LOSING", "WINNING", "HALF") && !m.stocks.length) return null;
    return exitRule(m);
  }],
  ["place", (m) => {
    if (asking(m) || m.index && !m.stocks.length) return null;
    if (m.has("YESTERDAY", "WEEK", "MONTH") && !m.has("PUT")) return null;
    if (m.has("EXECUTED") && !m.its.some((x) => ORDERING.some((t) => x.tags.has(t)) && !x.tags.has("EXECUTED"))) return null;
    if (m.has("SHOW") && !m.r.qty && !m.r.value) return null;
    if (m.has("PENDING", "HOLDINGS", "ACCURACY", "NEWS", "CHARGES")) return null;
    return verb(m, "BUY") || verb(m, "SELL") || verb(m, "SHORT") || m.stocks.length || m.has("ORDER") ? placeRule(m) : null;
  }],
  // ---- everything that only reads
  ["read", readRule],
];

/** "9:20", "9.20 am", "subah 9 baje" → "09:20" */
function timeIn(/** @type {string} */ t) {
  const s = t.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966));
  const m = s.match(/(\d{1,2})[:.](\d{2})\s*(am|pm|baje|बजे)?/i) || s.match(/(\d{1,2})()\s*(am|pm|baje|बजे)/i);
  if (!m) return "";
  let h = Number(m[1]);
  const min = Number(m[2] || 0);
  const late = /pm/i.test(m[3] || "") || (/(shaam|sham|dopahar|शाम|दोपहर|afternoon|evening)/i.test(s) && h < 12) || (!m[3] && false);
  if (late && h < 12) h += 12;
  else if (!/am/i.test(m[3] || "") && !/(subah|सुबह|morning)/i.test(s) && h >= 1 && h <= 6) h += 12; // 3:10 in a trading day is the afternoon
  return h < 24 && min < 60 ? `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}` : "";
}
const afterColon = (/** @type {string} */ t) => {
  const m = t.match(/(?:[^\d]|\d(?!:\d)):\s*(\D.*|\d(?!\d:).*)$/s);
  return m ? m[1].trim() : "";
};
/** What to look for in the old chats: the words that are not the request itself. */
function searchWords(/** @type {Msg} */ m) {
  const c = afterColon(m.text);
  if (c) return c;
  const quoted = m.text.match(/["“'](.+?)["”']/);
  if (quoted) return quoted[1];
  const asks = ["CHATW", "SEARCHW", "SHOW", "MAKE", "X", "MINE", "YESTERDAY", "OFV", "ATP", "IT", "PUT", "Q", "JOURNAL"];
  return m.its.filter((x) => x.t !== "p" && (x.t === "s" || !asks.some((t) => x.tags.has(t))) && !/^(about|wali|wala|where|baat|hui|thi|old|purani|purane|पुरानी|पुराने|past|history|हुई|थी|बात)$/i.test(x.w)).map((x) => x.w).join(" ");
}

/** @type {[string, string][]} */
const SWITCHES = [["SQUAREAUTO", "square-off"], ["EXITGUARD", "exit-guard"], ["CONCLOSE", "cancel-on-close"], ["CIRCUIT", "circuit"], ["SNIPER", "sniper"], ["AUTOPILOT", "autopilot"], ["SHIELD", "shield"], ["RISKG", "risk"], ["ONEPRESS", "one-press"], ["SCHEDULE", "schedule"], ["TRAIL", "trail"], ["GOAL", "goal"]];
/** A setting said by its name: shown, or changed to the value that is said with it. @returns {Result | null} */
function settingRule(/** @type {Msg} */ m) {
  const own = (/** @type {string} */ t) => m.its.flatMap((x) => [...x.tags].filter((y) => y.startsWith(t)).map((y) => y.slice(t.length)))[0];
  const asks = m.q || m.has("Q") || m.has("WHY");
  const job = own("JOB:");
  if (job) return asks ? null : act("job.run", { job });
  const s = settingOf(own("SET:") || "");
  if (!s || m.stocks.length || m.has("ALERT") && m.numbers.length > 0) return null;
  const show = act("setting.show", { setting: s.id });
  if (asks) return show;
  const t = s.type;
  const set = (/** @type {any} */ to) => act("setting.set", { setting: s.id, to });
  if (t === "time") return timeIn(m.text) ? set(timeIn(m.text)) : show;
  if (t === "onoff") {
    const on = m.its.some((x) => x.tags.has("ON") && !x.tags.has("X"));
    const off = m.has("OFF", "REMOVE");
    return !on && !off ? show : set(on && off ? lastWay(m) !== false : on);
  }
  if ("of" in t) {
    const hit = Object.entries(t.of).find(([v, w]) => m.its.some((x) => x.w.toLowerCase() === v || w.split(",").includes(x.w.toLowerCase())));
    return hit ? set(hit[0]) : show;
  }
  return m.numbers.length === 1 ? set(Number(m.numbers[0].v)) : m.numbers.length ? ask("what") : show;
}

/** @returns {Result | null} */
function switchRule(/** @type {Msg} */ m) {
  if (m.has("PRIVSHOW")) return act("pref.set", { key: "privacy", value: false });
  if (m.has("TRAIL") && m.has("TIGHT", "LOOSE") && !m.has("OFF") && /\bon (?:everything|all|every|each)\b/i.test(m.text)) return null; // "looser trailing on everything"
  const stopIsOff = m.its.some((x) => /^(stop|start)$/.test(x.w)) && m.its.some((x) => x.tags.has("TRADINGW"));
  const off = m.its.some((x) => x.tags.has("OFF") && !(x.w === "off" && false)) || (stopIsOff && /\bstop\b/i.test(m.text));
  const on = m.its.some((x) => x.tags.has("ON") && !x.tags.has("X"));
  if (!on && !off) return null;
  if (m.has("SHOULD", "FIRST") || (on && off && m.has("SHOW"))) return null;
  const isQ = m.q || m.its.some((x) => x.tags.has("Q") && !/^(koi|any)$/.test(x.w));
  if (isQ) return null;
  const way = off && !on ? false : on && !off ? true : lastWay(m);
  if (way === null) return null;
  if (m.stocks.length && !m.has("TRAIL")) return null;
  for (const [tag, id] of SWITCHES) if (m.has(tag)) {
    if (tag === "GOAL" && (m.r.pct !== undefined || m.r.value !== undefined)) return null;
    if (tag === "TRAIL" && m.stocks.length) return null;
    return act("control.set", { id, on: way });
  }
  if (m.has("AI")) return act("ai.switch", { on: way });
  if (m.has("NOTIFY", "ALERT") && !m.stocks.length && !m.numbers.length && !(m.has("REMOVE") && !m.has("NOTIFY"))) return act("notify.set", { on: way });
  if (m.has("VOICE")) return act("pref.set", { key: "voice", value: way });
  if (m.has("PRIVACY")) return act("pref.set", { key: "privacy", value: way });
  if (m.has("DARK", "LIGHT")) return null;
  if (m.has("TRADINGW") && !m.has("POSITION", "ORDER") && !m.its.some((x) => x.tags.has("SC:paper") && /paper|पेपर/.test(x.w))) return act("control.set", { id: "trading", on: way });
  if (!way && m.has("ALL") && (m.has("SWITCHW") || /\boff\b|ऑफ/i.test(m.text)) && !m.has("POSITION", "TRADEW", "ORDER", "EXIT", "LOSING", "WINNING")) return act("control.set", { id: "all", on: false });
  return null;
}
const lastWay = (/** @type {Msg} */ m) => {
  for (const x of [...m.its].reverse()) {
    const a = x.tags.has("ON");
    const b = x.tags.has("OFF");
    if (a !== b) return a;
  }
  return null;
};

/** @returns {Result | null} */
function prefRule(/** @type {Msg} */ m) {
  const isQ = m.q && m.has("Q");
  if (m.has("DARK", "LIGHT") && !m.stocks.length && !isQ) return act("pref.set", { key: "theme", value: m.has("DARK") ? "dark" : "light" });
  if (m.has("LANGUAGE") && m.has("MINE", "SAMEAS") && !m.has("HINDI", "ENGLISH", "HINGLISH") && !m.stocks.length) return act("pref.set", { key: "language", value: "auto" });
  const lang = m.has("HINGLISH") ? "hinglish" : m.has("HINDI") ? "hi" : m.has("ENGLISH") ? "en" : "";
  if (lang && !m.stocks.length && !m.has("NEWS")) return act("pref.set", { key: "language", value: lang });
  if (m.has("VOICE") && !m.stocks.length && !m.has("VOLUMEH")) return act("pref.set", { key: "voice", value: !m.has("OFF") });
  if (m.has("PRIVACY") && !m.stocks.length && !isQ) return act("pref.set", { key: "privacy", value: !m.has("OFF", "REMOVE") });
  const r = m.r;
  if (m.has("DEFAULTW") && m.has("SHAREU") && r.qty !== undefined && !m.stocks.length) return act("pref.set", { key: "quantity", value: r.qty });
  if (m.has("RISKW", "RISKG") && (m.has("PERTRADE") || m.has("TRADEW") && r.pct !== undefined) && (r.pct !== undefined) && !m.stocks.length) return act("pref.set", { key: "risk", value: r.pct });
  return null;
}

/** The day's goal, the day's limits, the limits of one order. @returns {Result | null} */
function limitRule(/** @type {Msg} */ m) {
  if (m.stocks.length || m.q || asking(m) && m.has("SHOULD", "FIRST") && !m.has("CAP")) return null;
  const cap = m.has("MAXW", "LIMITW") || capped(m);
  const r = m.r;
  const nums = m.numbers.map((n) => Number(n.v));
  const any = nums[0];
  const loss = m.has("DAILYLOSS") || /(^|\s)(loss|nuks|नुकसान|लॉस|stop|स्टॉप)/i.test(m.text);
  if (m.has("GOAL") || (r.pct !== undefined && m.has("TARGET", "PNL") && (m.has("TODAY", "EVERYDAY") || /\bday|din\b|दिन/i.test(m.text)) && !m.has("POSITION", "EXIT", "SELL"))) {
    if (!nums.length) return m.has("PUT", "CHANGE", "MAKE") && !m.has("Q", "SHOW") ? ask("price", "goal.set") : null;
    const pcts = m.its.map((x, i) => (x.t === "n" && m.its[i + 1]?.tags.has("PERCENT") ? { v: Number(x.v), i } : null)).filter((x) => x !== null);
    if (!pcts.length) return ask("price", "goal.set");
    /** @type {Input} */ const g = {};
    for (const p of pcts) {
      let near = 99;
      let key = "targetPct";
      m.its.forEach((x, j) => {
        const d = Math.abs(j - p.i) + (j > p.i ? 0.5 : 0);
        const isStop = x.tags.has("STOP") || x.tags.has("DAILYLOSS") || /^(loss|nuksan|nuksaan|लॉस|नुकसान)$/.test(x.w);
        const isGoal = x.tags.has("GOAL") || x.tags.has("TARGET") || /^(profit|munafa|प्रॉफिट|मुनाफा)$/.test(x.w);
        if ((isStop || isGoal) && d < near) {
          near = d;
          key = isStop && !isGoal ? "stopPct" : "targetPct";
        }
      });
      if (g[key] === undefined) g[key] = p.v;
      else g[key === "targetPct" ? "stopPct" : "targetPct"] = p.v;
    }
    return act("goal.set", g);
  }
  if (any === undefined || r.pct !== undefined || r.usd !== undefined) return null;
  if (m.has("PERORDER")) {
    const of = (/** @type {string} */ t) => m.its.find((x, i) => x.t === "n" && m.its[i + 1]?.tags.has(t))?.v;
    if (nums.length === 2 && of("SHAREU") !== undefined && of("RUPEE") !== undefined && !m.has("BUY", "SELL")) return act("limits.set", { maxQty: Number(of("SHAREU")), maxValue: Number(of("RUPEE")) });
    const shares = m.has("SHAREU") || /qty|quantity|क्वांटिटी/i.test(m.text);
    const rupees = m.has("RUPEE", "WORTHOF") || /value|amount|वैल्यू/i.test(m.text);
    if (shares !== rupees && !m.has("BUY", "SELL")) return act("limits.set", shares ? { maxQty: any } : { maxValue: any });
  }
  if (nums.length === 2 && m.has("PROFITLOCK") && m.has("DAILYLOSS")) {
    const lossFirst = m.its.findIndex((x) => x.tags.has("DAILYLOSS")) < m.its.findIndex((x) => x.tags.has("PROFITLOCK"));
    return act("risk.set", { dailyLoss: nums[lossFirst ? 0 : 1], profitLock: nums[lossFirst ? 1 : 0] });
  }
  if (nums.length > 1 && !m.has("PERORDER", "BUY", "SELL", "SHORT") && m.has("PROFITLOCK", "DAILYLOSS", "MAXORDERS", "MAXOPEN")) return ask("what"); // two figures and one name: which is which is asked, not guessed
  if (m.has("PROFITLOCK")) return act("risk.set", { profitLock: any });
  if (m.has("DAILYLOSS") || (loss && cap && !m.has("ORDER", "POSITION"))) return act("risk.set", { dailyLoss: any });
  if (m.has("MAXORDERS") || (m.has("ORDER") && cap && (m.has("TODAY", "EVERYDAY") || /\bday|din\b|दिन/i.test(m.text)))) return act("risk.set", { maxOrders: any });
  if (m.has("MAXOPEN") || (m.has("POSITION") && cap)) return act("risk.set", { maxOpen: any });
  return null;
}

/** @returns {Result | null} */
function alertRule(/** @type {Msg} */ m) {
  const told = m.has("ALERT") || (m.has("SHOW") && m.has("IF") && (m.has("ABOVE", "BELOW") || m.r.price !== undefined) && !m.has("BUY", "SELL", "EXIT"));
  if (!told) return null;
  const r = m.r;
  const price = r.price ?? r.bare[0]?.v ?? r.value ?? r.qty ?? r.trigger;
  if (m.has("REMOVE", "CANCEL", "OFF") && price === undefined) {
    const s = m.stock();
    if (s.list || (s.none && m.has("IT"))) return ask("symbol", "alert.remove", {}, s.list);
    return act("alert.remove", s.symbol ? { symbol: s.symbol } : {});
  }
  if (m.has("REMOVE", "CANCEL") && m.stocks.length) return withStock(m, "alert.remove", {});
  if (price === undefined && !m.stocks.length && !m.has("IT")) return m.has("ALERT") ? (m.has("PUT") && !m.has("SHOW", "Q") ? ask("symbol", "alert.add") : act("alert.list")) : null;
  if (price === undefined && (m.has("Q") || m.its.some((x) => x.tags.has("SHOW") && !x.tags.has("ALERT"))) && !m.has("PUT")) return act("alert.list");
  /** @type {Input} */ const i = {};
  if (price !== undefined) i.price = price;
  const up = m.has("ABOVE");
  const dn = m.has("BELOW");
  if (price !== undefined && up !== dn) i.dir = up ? "above" : "below";
  const s = m.stock();
  const sym = s.symbol || (s.none ? m.ctx.talk : undefined);
  if (!sym) return ask("symbol", "alert.add", i, s.list);
  return price === undefined ? ask("price", "alert.add", { symbol: sym }) : act("alert.add", { symbol: sym, ...i });
}

/** @returns {Result | null} */
function declineRule(/** @type {Msg} */ m) {
  const wants = m.has("BUY", "SELL", "SHORT") || (m.has("PUT", "ORDER") && m.numbers.length);
  if (!wants || m.has("WHY")) return null;
  const say = (/** @type {string} */ d) => /** @type {Result} */ ({ decline: d });
  if (m.has("CRYPTO")) return say("crypto");
  if (m.has("COMMODITY") && !m.stocks.length) return say("commodity");
  const opt = m.has("FNO") || (m.has("CALLPUT") && (m.index || /option|strike|ऑप्शन/i.test(m.text))) || (m.index && /\d\s*(ce|pe)\b/i.test(m.text)) || /\d\s*(CE|PE)\b/.test(m.text) && !/^[^a-z]*$/.test(m.text) && /\bPE\b|\bCE\b/.test(m.text);
  if (opt && !m.has("OPTIONCH")) return say("fno");
  if (m.index && !m.stocks.length) return say("index");
  if (m.has("BSEW")) return say("bse");
  if (m.has("DELIVERY") && !m.has("DELIVERYP")) return say("delivery");
  return null;
}

const SCREENISH = /\b(page|screen|open|kholo|khol|go to|goto|take me|dikhao page|le chalo|jao|chalo)\b|पेज|स्क्रीन|खोल|ओपन|ले चल|चलो|जाओ|जाना/i;
/** @returns {Result | null} */
function readRule(/** @type {Msg} */ m) {
  const s = m.stock();
  const one = m.stocks.length > 0 || (m.has("IT") && Boolean(m.ctx.talk));
  // ---- "open the … page"
  if ((m.has("OPENUP") || SCREENISH.test(m.text)) && !m.has("PENDING") && !(m.has("POSITION") && m.has("MINE", "Q") && !/page|screen|पेज|स्क्रीन/i.test(m.text))) {
    const sc = m.screen.filter((x) => !(x === "now" && m.screen.length > 1));
    const verbFirst = m.its.some((x) => x.tags.has("OPENUP"));
    const isList = /^\s*(?:(?:show|dikhao|list)(?: me)?(?: my| the)?\s+)?open (positions?|orders?|trades?)\s*[?]?\s*$/i.test(m.text);
    if (verbFirst && sc.length && !isList && !(m.q && m.has("Q"))) {
      const pick = m.its.filter((x) => [...x.tags].some((t) => t.startsWith("SC:"))).sort((a, b) => b.n - a.n)[0];
      const id = [...pick.tags].filter((t) => t.startsWith("SC:")).map((t) => t.slice(3))[0];
      return act("screen.open", { screen: id, ...(s.symbol && m.stocks.length ? { symbol: s.symbol } : {}) });
    }
    if (verbFirst && m.stocks.length && !m.has(...PRICEY) && !m.has("MARKET", "ORDER", "POSITION")) return s.symbol ? act("screen.open", { screen: "desk", symbol: s.symbol }) : ask("symbol", "screen.open", { screen: "desk" }, s.list);
  }
  if (m.has("HELP") && !m.stocks.length) return act("help");

  // ---- one stock
  if (one && !m.index) {
    const w = (/** @type {string} */ a, /** @type {Input} */ i = {}) => withStock(m, a, i);
    if (m.has("PASTYEAR")) return w("stock.history");
    if (m.has("OPTIONCH") || m.has("FNO") && m.has("SHOW", "Q")) return w("market.options");
    if (m.has("DELIVERYP") || (m.has("DELIVERY") && !m.has("SHOULD"))) return w("stock.delivery");
    if (m.has("NEWS", "FILING") || m.has("RESULTS")) return m.has("FILING") && !m.has("NEWS") ? w("stock.news") : w("stock.news");
    if (m.has("PROTECT")) return act("account.protection");
    if (m.has("WHEREQ") && m.has("BUY", "STOP")) return w("stock.plan");
    if (m.has("LEVEL") && !m.has("BUY")) return w("stock.levels");
    if (m.has("ORDER")) return act("account.orders", { which: m.has("EXECUTED") ? "all" : "pending" });
    if (m.has("PLAN") || (m.has("STOP") && (m.q || m.has("Q", "SHOW"))) || m.all("TARGET", "STOP")) return w("stock.plan");
    if (m.has("LEVEL")) return w("stock.levels");
    if (m.has("SHOULD", "FIRST") && !m.has("FORECAST")) return w("stock.advice");
    if (m.has("FORECAST", "TARGET")) return w("stock.forecast");
    if (/\bvol(ume)?\b|वॉल्यूम/i.test(m.text) && !m.has("MINE")) return w("stock.quote");
    if (/\b(would|will|does) .{0,40}\bcost\b/i.test(m.text) && !m.has("CHARGES")) return w("stock.quote");
    if (m.has("POSITION") || (m.has("MINE") && m.has("PNL", "OPENONES", "SHAREU", "Q") && !m.has("PRICE"))) return w("account.positions");
    if (m.has("PNL")) return w("account.positions");
    if (m.has("SHOULD")) return w("stock.advice");
    if (m.has("PRICE", "ATP", "RUPEE", "HOWIS", "ABOVE", "BELOW", "LOSERS", "GAINERS") || m.its.every((x) => x.t === "s" || x.t === "p" || x.tags.has("X") || x.tags.has("OFV") || x.tags.has("SHAREU") || x.tags.has("SHOW") || x.tags.has("TODAY") || x.tags.has("NOW") || x.tags.has("IT") || x.tags.has("Q") || x.tags.has("ATP"))) return w("stock.quote");
    return null;
  }

  if (m.has("MARKET", "TRADINGW") && !m.has("MINE", "HOLIDAY", "TOMORROW", "HOWIS", "POSITION", "SETUPM") && (m.has("TIME") || (m.has("MARKET") && m.has("OPENED", "CLOSED", "OPENONES")))) return act("market.status");
  // ---- lists and reports that name themselves
  if (m.has("SETUPM") || (m.has("PLAN") && m.has("MARKET"))) return act("setup.market");
  if (m.has("SECTOR") && !m.has("NEWS")) return act("market.sectors");
  if (m.has("TEN") || (m.r.time === 8 || /\b8 ?am\b|eight|aath|आठ/i.test(m.text)) && m.numbers.some((n) => n.v === 10)) return act("picks.ten");
  if (m.has("FLOWS")) return /** @type {Result} */ ({ decline: "flows" });
  if (m.has("AUTOPILOT")) return act("autopilot.show");
  if (m.has("EXITGUARD") && !m.has("SWITCHW")) return act("exitguard.show");
  if (m.has("BROKER")) return act("system.health");
  if (m.has("SETTINGSW")) return act("setting.show");
  if (m.has("SELFRUN")) return act("automation.show");
  if (m.has("URGENT")) return act("warning.list");
  if (m.has("AIWAIT")) return act("ai.asks");
  if (m.has("EVENTW") && !m.has("RESULTS")) return act("calendar.events");
  if (m.has("PAPERW")) return act("paper.show");
  if (m.has("EXPENSEW") && !m.has("OPENUP")) return act("expense.show");
  if (m.has("LOANW") && !m.has("OPENUP")) return act("loan.show");
  if (m.has("TOPTEN") && !m.has("GAINERS", "LOSERS")) return act("picks.top");
  if (m.has("SCREENER") && /volume|वॉल्यूम/i.test(m.text)) return act("screener.run", { filter: "volume" });
  if (m.has("RSI", "OVERSOLD", "OVERBOUGHT", "SCREENER", "NEARHIGH", "NEARLOW", "VOLUMEH")) {
    const f = m.has("NEARHIGH") ? "near_high" : m.has("NEARLOW") ? "near_low" : m.has("VOLUMEH") ? "volume" : m.has("OVERBOUGHT") || (m.has("RSI") && m.has("ABOVE")) ? "rsi_high" : m.has("OVERSOLD") || (m.has("RSI") && m.has("BELOW")) ? "rsi_low" : m.has("GAINERS") ? "gainers" : m.has("LOSERS") ? "losers" : /volume|वॉल्यूम/i.test(m.text) ? "volume" : "";
    return f ? act("screener.run", { filter: f }) : m.has("SCREENER") ? act("screen.open", { screen: "screener" }) : null;
  }
  if (m.has("GAINERS") || m.has("LOSERS") && !m.has("MINE", "POSITION")) return act("market.movers", { dir: m.has("GAINERS") ? "up" : "down" });
  if (m.has("ACCURACY") && m.has("MINE") && m.has("MONTH", "WEEK") && !m.has("CALLS")) return act("report.journal", { period: m.has("WEEK") ? "week" : "month" });
  if (m.has("ACCURACY")) return act("report.accuracy");
  if (m.has("NEWS") || m.has("FILING")) {
    if (m.has("FILING")) return act("news.announcements");
    if (m.has("RESULTS")) return act("news.results");
    if (m.has("WATCHLIST")) return act("news.watchlist");
    if (m.has("POSITION", "HOLDINGS", "OPENONES") || m.has("MINE") && (m.has("SHAREU") || m.has("TRADEW"))) return act("news.positions");
    return act("news.latest");
  }
  const ever = /shuru se|ab tak|since the (start|beginning)|all ?time|शुरू से|अब तक/i.test(m.text);
  if (ever && m.has("MINE", "TRADEW", "PNL") && m.has("RESULTS", "TRADEW", "PNL", "SUMMARY") && !m.has("SCANNER", "PICKS")) return act("report.journal", { period: "all" });
  if (m.has("RESULTS") && !m.has("PNL") && !(m.has("MINE", "TRADEW") && m.has("YESTERDAY", "WEEK", "MONTH"))) return act("news.results");
  if (m.has("SCANNER") && !m.index) return act("scanner.calls");

  // ---- the past of my trading
  const period = m.has("YESTERDAY") && !m.has("TOMORROW") ? "yesterday" : m.has("WEEK") ? "week" : m.has("MONTH") ? "month" : "";
  if (m.has("SWITCHW") && m.has("SHOW", "Q")) return act("controls.show");
  const mineish = m.has("PNL", "TRADEW", "EXECUTED", "JOURNAL", "SUMMARY", "ORDER", "POSITION", "BUY", "SELL");
  if (period && mineish) return act("report.journal", { period });
  if (m.has("JOURNAL")) return act("report.journal", { period: m.has("TODAY") ? "today" : "all" });

  // ---- my account
  if (m.has("VIX")) return act("market.vix");
  if ((m.has("LOSING") && m.has("WINNING")) || (m.has("LOSING", "WINNING") && m.has("MINE") && !m.has("POSITION"))) return act("account.pnl");
  if (m.has("SUMMARY") && m.has("PNL")) return act("account.pnl");
  if (m.has("SUMMARY") && !m.has("MARKET")) return act("report.day");
  if (m.has("PROTECT") || (m.has("STOP") && (m.q || m.has("Q")) && !m.index)) return act("account.protection");
  if (m.has("SWITCHW") || (/switch|स्विच|guard/i.test(m.text) && m.has("ON", "OFF", "Q"))) return act("controls.show");
  if (m.has("GOAL")) return act("goal.show");
  if (m.has("CHARGES")) return act("account.charges");
  if (m.has("RISKW", "RISKG", "SHIELD", "DAILYLOSS", "MAXW") || (m.has("LIMITW") && m.has("MINE", "Q", "SHOW"))) return act("risk.show");
  if (m.has("HOLDINGS")) return act("account.holdings");
  if (m.has("FUNDS") && !m.index) return act("account.funds");
  if (m.has("HEALTH") && /feed|फीड/i.test(m.text)) return act("system.health");
  if (m.has("ORDER") && m.has("PENDING")) return act("account.orders", { which: "pending" });
  if (m.has("EXECUTED") && !m.stocks.length && m.its.filter((x) => x.t === "u" && x.w.length >= 3).length > 1) return null; // "i sold my car today and feel weird"
  if (m.has("EXECUTED") && !m.has("POSITION") && !(m.has("PNL") && !m.has("TRADEW"))) return act("account.trades");
  if (m.has("PNL")) return act("account.pnl");
  if (m.has("POSITION", "OPENONES")) return act("account.positions");
  if (m.has("ORDER", "PENDING")) return act("account.orders", { which: m.has("ALL") || m.has("TODAY") && !m.has("PENDING", "OPENED") ? "all" : "pending" });
  if (m.has("HEALTH") && !m.has("MARKET")) return act("system.health");
  if (m.has("MINE") && m.has("TRADEW")) return act(m.has("OPENED", "NOW") ? "account.positions" : "account.trades");

  // ---- the market
  if (m.has("VIX")) return act("market.vix");
  if (m.has("EXPIRY")) return act("market.expiry");
  if (m.has("OPTIONCH") || (m.index && m.has("FNO"))) return m.index ? act("market.options", { symbol: m.index === "BANKNIFTY" ? "BANKNIFTY" : "NIFTY" }) : act("market.options", { symbol: "NIFTY" });
  if (m.has("SECTOR")) return act("market.sectors");
  if (m.has("GLOBAL", "COMMODITY")) return act("market.global");
  if (m.has("HOLIDAY") || (m.has("TOMORROW") && m.has("OPENED", "CLOSED", "MARKET"))) return act("market.holiday");
  if (m.index) return act("market.overview");
  if (m.has("MARKET") && m.has("OPENED", "CLOSED", "TIME") && !m.has("HOWIS")) return act("market.status");
  if (m.has("TIME")) return act("market.status");
  if (m.has("MARKET")) return act("market.overview");
  if (m.has("HEALTH")) return act("system.health");
  if (m.has("PICKS") || (m.has("BEST") && m.has("SHAREU"))) return act("picks.day");
  if (m.has("ALERT")) return act("alert.list");

  // ---- a read about one stock, and no stock named
  if (m.has("LEVEL", "FORECAST", "PRICE", "PLAN")) {
    if (m.its.some((x) => x.t === "u" && x.w.length >= 3) && m.its.every((x) => x.near || !["LEVEL", "FORECAST", "PRICE", "PLAN"].some((t) => x.tags.has(t)))) return null; // a guessed word among words nobody read
    const a = m.has("PLAN") ? "stock.plan" : m.has("LEVEL") ? "stock.levels" : m.has("FORECAST") ? "stock.forecast" : "stock.quote";
    return m.ctx.talk ? act(a, { symbol: m.ctx.talk }) : ask("symbol", a);
  }
  if (m.has("VAGUE")) return ask("what");
  const sc = m.screen;
  if (sc.length && m.its.filter((x) => x.t !== "p").length <= 3) return act("screen.open", { screen: sc[0] });
  return null;
}

/* ------------------------------------------------------------------ an answer to a question TradeAI asked */
/** @returns {Result | null} null when the message is a new one, not an answer */
function answer(/** @type {Msg} */ m) {
  const a = m.ctx.asked;
  if (!a || !a.action) return null;
  const input = { ...(a.input || {}) };
  const own = m.has("BUY", "SELL", "SHORT", "EXIT", "CANCEL", "ALERT", "WATCHLIST") || (m.q && !m.numbers.length);
  if (m.has("NO", "NOT", "CANCEL") && !m.stocks.length && !m.numbers.length && !m.has("BUY", "SELL", "SHORT", "EXIT", "YES")) return none();
  const list = m.stocks[0] ? m.stocks[0].list || [] : [];
  const done = () => complete(a.action, input, m.ctx, { short: !["symbol", "side"].includes(a.about) }); // a sale's purpose is asked before its size
  if (a.about === "side" && m.has("BUY", "SELL", "SHORT") && !m.stocks.length) {
    input.side = m.has("BUY") ? "BUY" : "SELL";
    return complete(a.action, input, m.ctx, { short: m.has("SHORT") });
  }
  if (a.about === "purpose") {
    if (m.has("SHORT", "NEWW")) return complete("order.place", { ...input, side: "SELL" }, m.ctx, { short: true });
    if (m.has("EXIT")) return act("order.exit", { scope: "symbol", symbol: input.symbol, ...(input.qty !== undefined ? { qty: input.qty } : {}) });
    return null;
  }
  if (own && (m.stocks.length || m.numbers.length)) return null;
  if (a.about === "symbol" || a.about === "order") {
    if (m.stocks.length && m.has("PRICE", "LEVEL", "NEWS", "FORECAST", "OPTIONCH", "SHOULD")) return null; // a question of its own about a stock
    if (!m.stocks.length) return m.has("ALL") && a.action === "order.cancel" ? act("order.cancel", { scope: "all" }) : m.has("ALL") && a.action === "order.exit" ? act("order.exit", { ...input, scope: "all" }) : null;
    if (list.length !== 1) return ask(a.about, a.action, input, list);
    input.symbol = list[0];
    if (m.numbers.length && a.action === "order.place") take(m, input);
    return done();
  }
  if (a.about === "quantity") {
    if (a.action === "order.exit") {
      if (m.has("HALF")) return act(a.action, { ...input, percent: 50 });
      if (m.r.pct !== undefined) return act(a.action, { ...input, percent: m.r.pct });
      if (m.has("ALL")) return act(a.action, input);
    }
    if (!m.numbers.length) return null;
    const { price } = input;
    take(m, input);
    if (price !== undefined && input.price === undefined) input.price = price;
    if (input.qty === undefined && input.value === undefined) input.qty = Number(m.numbers[0].v);
    return done();
  }
  if (a.about === "price") {
    const v = m.numbers.length ? Number(m.numbers[0].v) : undefined;
    if (m.has("MKT", "MARKET") && a.action === "order.place") {
      input.type = "MARKET";
      return done();
    }
    if (v === undefined) return null;
    if (a.action === "goal.set") return m.r.pct !== undefined ? act("goal.set", { targetPct: v }) : ask("price", "goal.set");
    input[a.action === "order.stop" ? "trigger" : a.action === "order.place" && input.type === "SL" ? "trigger" : "price"] = v;
    return done();
  }
  return null;
}
/** The sizes and prices a short answer carries. */
function take(/** @type {Msg} */ m, /** @type {Input} */ input) {
  const r = m.r;
  if (r.qty !== undefined) input.qty = r.qty;
  else if (r.value !== undefined) input.value = r.value;
  else if (r.bare[0] && input.qty === undefined) input.qty = r.bare[0].v;
  if (r.price !== undefined && (r.qty !== undefined || r.value !== undefined) && !r.doubt) {
    input.price = r.price;
    input.type = "LIMIT";
  } else if (r.price !== undefined && input.qty === undefined && input.value === undefined) input.qty = r.price;
}
/** An action with one more thing known: whole now, or the next question. */
function complete(/** @type {string} */ action, /** @type {Input} */ input, /** @type {Ctx} */ ctx, /** @type {{ short?: boolean }} */ opts = {}) {
  if (action === "order.place") return finishPlace(input, ctx, { short: opts.short || Boolean(input.short) });
  if (/^order\.(exit|cancel)$/.test(action) && !input.scope) input = { scope: "symbol", ...input };
  if (/^(stock\.|watchlist\.(add|remove)|order\.(exit|stop|modify|cancel)|alert\.add)/.test(action) && !input.symbol && action !== "stock.compare" && !["all", "losing", "winning"].includes(String(input.scope))) return ask("symbol", action, input);
  if (action === "order.stop" && input.trigger === undefined) return ask("price", action, input);
  if (action === "alert.add" && input.price === undefined) return ask("price", action, input);
  if (action === "order.modify" && input.price === undefined && input.qty === undefined) return ask("price", action, input);
  return act(action, input);
}

/* ------------------------------------------------------------------ the door */
/** @returns {Result} one part of a message */
function single(/** @type {Item[]} */ its, /** @type {Ctx} */ ctx, /** @type {string} */ text) {
  const m = new Msg(its, ctx, text);
  for (const [rule, f] of RULES) {
    const r = f(m);
    if (r) return { ...r, rule };
  }
  return { ...open(), rule: "none" };
}

/** What changes something: an order, a switch, a limit, an alert, a list, a preference. */
const CHANGES = /^(order\.|trail\.|control\.|ai\.(switch|limit)|kill$|risk\.|limits\.|goal\.set|alert\.(add|remove)|watchlist\.(add|remove)|pref\.|notify\.|setting\.set|job\.run)/;
/**
 * The last look before something is changed: every figure and every stock that was said must be in what would be done, and it must not
 * rest on a guessed verb beside words nobody read. What does not add up is asked about, never guessed.
 */
function sure(/** @type {Result} */ r, /** @type {Msg} */ m) {
  const list = r.actions || (r.action ? [{ action: r.action, input: r.input || {} }] : []);
  if (!list.some((a) => CHANGES.test(a.action))) return r;
  const said = new Set(list.flatMap((a) => Object.values(a.input)).map(String));
  const has = (/** @type {number} */ v) => said.has(String(v)) || said.has(String(v * 100)) && v < 1;
  const lost = list[0].action !== "kill" && !/^\d\d:\d\d$/.test(String(list[0].input.to)) && m.numbers.some((n) => !has(Number(n.v)) && Number(n.v) !== 1 && !(n.v === 100 && m.has("PERCENT")) && Number(n.v) !== m.r.have && Number(n.v) !== m.r.from && !(n.v === 3 && said.has("75")) && m.r.time !== Number(n.v));
  const named = m.stocks.some((s) => (s.list || []).length === 1 && !s.near && !said.has((s.list || [])[0]));
  const guess = m.its.filter((x) => DOING.some((t) => x.tags.has(t)));
  const shaky = list.some((a) => /^order\./.test(a.action)) && guess.length > 0 && guess.every((x) => x.near) && m.its.filter((x) => x.t === "u" && x.w.length >= 3).length > 1;
  return lost || named || shaky ? { ...ask("what"), rule: `${r.rule || ""}?` } : r;
}

const DOING = ["BUY", "SELL", "SHORT", "EXIT", "CANCEL", "REMOVE", "STOP"];
/** Two or more orders in one message, each with its own stock (or its own verb). @returns {Item[][] | null} */
function parts(/** @type {Item[]} */ its) {
  /** @type {Item[][]} */ const p = [[]];
  for (const x of its) {
    if ((x.t === "p" && /[,;+|]/.test(x.w)) || (x.tags.has("AND") && !x.tags.has("STOP"))) p.push([]);
    else p[p.length - 1].push(x);
  }
  /** @type {Item[][]} */ const out = [];
  const does = (/** @type {Item[]} */ q) => q.some((x) => DOING.some((t) => x.tags.has(t) && !(t === "STOP")));
  for (const q of p.filter((x) => x.length)) {
    const named = q.some((x) => x.t === "s") || (does(q) && q.some((x) => x.tags.has("POSITION") || x.tags.has("ORDER") || x.tags.has("ALL")));
    const bare = out.length === 1 && !out[0].some((x) => x.t === "s" || x.tags.has("POSITION") || x.tags.has("ALL") || x.tags.has("ORDER") || x.tags.has("IT"));
    if (bare && (!does(out[0]) || !does(q))) out[0].push(...q); // "can't wait, buy 200 wipro"; "punch in a buy, federal bank"
    else if (named || !out.length) out.push(q);
    else out[out.length - 1].push({ t: "p", w: ",", tags: EMPTY, n: 1 }, ...q); // "… and sl 800" belongs to the part before
  }
  if (out.length < 2) return null;
  const verbs = out.map((q) => q.filter((x) => DOING.some((t) => x.tags.has(t))));
  if (!verbs.some((v) => v.length) || its.some((x) => ["ALERT", "WATCHLIST", "COMPARE", "NEWS"].some((t) => x.tags.has(t)))) return null;
  // a verb said once stands for all: "sbin 10 aur infy 20 kharido", "buy 10 sbin and 20 infy"
  return out.map((q, i) => {
    if (verbs[i].some((x) => !x.tags.has("STOP"))) return q;
    const from = verbs.slice(i + 1).find((v) => v.some((x) => !x.tags.has("STOP"))) || [...verbs.slice(0, i)].reverse().find((v) => v.some((x) => !x.tags.has("STOP"))) || [];
    return [...q, ...from.filter((x) => !x.tags.has("STOP")).slice(0, 1)];
  });
}

/**
 * Reads one message.
 * @param {string} text what was typed or said
 * @param {Ctx} [ctx] what is open, what waits, the last stock talked about, the question asked just before
 * @param {Index} [index] the day's stocks (stocks.build)
 * @returns {Result}
 */
function parse(text, ctx = {}, index = FALLBACK()) {
  // "… , galti se 800 dal diya": why it is asked, not what is asked; "20 20 share" for two stocks is twenty of each
  const words = String(text || "").slice(0, 600).replace(/[,;]\s*(?:galti se|by mistake|गलती से|ग़लती से)(?=\s|$).*$/i, "").replace(/(^|\s)(\d+)\s+\2(?=\s)/, "$1$2");
  const its = items(tokens(words), index);
  if (!its.some((x) => x.t !== "p")) return { ...open(), rule: "empty" };
  const whole = new Msg(its, ctx, words);
  if (ctx.asked) {
    const a = answer(whole);
    if (a) return sure({ ...a, rule: "answer" }, whole);
  }
  // "bel aur hal dono me 20 share kharido": the same for each of them
  const each = [...new Set(whole.stocks.flatMap((s) => ((s.list || []).length === 1 ? s.list || [] : [])))];
  if (whole.has("BOTH") && each.length > 1 && each.length === whole.stocks.length && whole.numbers.length === 1 && whole.has("BUY", "SHORT") && !whole.q && !whole.has("SHOULD", "FIRST", "IF", "NOT", "QUOTED", "ALERT")) {
    const rs = each.map((sy) => single(its.filter((x) => x.t !== "s" || (x.list || [])[0] === sy).map((x) => ({ ...x })), ctx, words));
    const bad = rs.find((r) => !r.action);
    return bad || sure({ actions: rs.map((r) => ({ action: /** @type {string} */ (r.action), input: r.input || {} })), rule: "several" }, whole);
  }
  const split = whole.has("SHOULD", "FIRST", "IF", "NOT", "QUOTED") || whole.q ? null : parts(its);
  if (split) {
    const rs = split.map((q) => single(q.map((x) => ({ ...x })), ctx, q.map((x) => x.w).join(" ")));
    const nameless = split.some((q) => !q.some((x) => x.t === "s")) && rs.some((r) => r.ask === "symbol"); // one order said in two halves
    if (!nameless && rs.every((r) => r.action || r.ask) && rs.some((r) => (r.action || (r.want && r.want.action) || "").startsWith("order."))) {
      const bad = rs.find((r) => r.ask);
      return bad || sure({ actions: rs.map((r) => ({ action: /** @type {string} */ (r.action), input: r.input || {} })), rule: "several" }, whole);
    }
  }
  // words nobody read: a card that changes something says them, so that a half-read message is never confirmed unseen
  const unread = its.filter((x) => x.t === "u" && x.w.length >= 3).map((x) => x.w);
  return { ...sure(single(its, ctx, words), whole), ...(unread.length ? { unread } : {}), ...(whole.stocks.some((s) => s.near) ? { read: whole.stocks.filter((s) => s.near).map((s) => ({ typed: s.w, symbol: (s.list || [])[0] })) } : {}) };
}
/** @type {Index | null} */ let built = null;
const FALLBACK = () => built || (built = stocks.build([]));

module.exports = { parse, tokens, items };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {ReturnType<typeof stocks.build>} Index */
/** @typedef {{ raw: string, w: string, k: string, p: boolean }} Tok */
/** @typedef {{ t: string, w: string, tags: Set<string>, n: number, v?: number, list?: string[], near?: boolean }} Item */
/** @typedef {{ have?: number, from?: number, to?: number, qty?: number, value?: number, price?: number, prices?: number[], stop?: number, target?: number, trigger?: number, pct?: number, usd?: number, time?: number, doubt?: boolean, bare: { v: number, i: number }[] }} Roles */
/** @typedef {Record<string, any>} Input */
/** @typedef {{ pos?: Record<string, number>, pending?: { symbol: string, side?: string, type?: string }[], last?: Record<string, number>, talk?: string, asked?: { about: string, action: string, input?: Input } }} Ctx */
/** @typedef {{ action?: string, input?: Input, actions?: { action: string, input: Input }[], ask?: string, want?: { action: string, input: Input }, options?: string[], decline?: string, none?: true, open?: true, rule?: string, unread?: string[], read?: { typed: string, symbol: string }[] }} Result */
