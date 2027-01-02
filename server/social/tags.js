"use strict";
// What a headline is about, by rules and dictionaries only (2 Jan 2027, no AI): its categories, its language, the NSE companies a Hindi headline
// names, and whether two headlines tell the same story. extract.js stays what the desk's signal is made of; this is what the news hub shows
// and filters by, so a new word here can never move a forecast.

const { NAMES } = require("../brain/stocks");

const DEV = /[\u0900-\u097f]/;
const L = "(?:^|[^\\p{L}\\p{N}])";
const R = "(?![\\p{L}\\p{N}])";
const words = (/** @type {string} */ list) => new RegExp(`${L}(?:${list})${R}`, "iu");

/** id, its name on the page, and the words that make it. A headline may carry several. */
/** @type {[string, string, RegExp][]} */ const CATEGORIES = [
  ["results", "Results", words("results?|earnings|net (?:profit|loss)|(?:profit|revenue|sales|ebitda|margins?|pat|income) (?:jumps?|rises?|rose|falls?|fell|drops?|dropped|declines?|declined|surges?|surged|slumps?|slumped|grows?|grew|up|down|widens?|narrows?|doubles?|zooms?|tanks?)|q[1-4](?: ?fy ?\\d+)?|quarterly|(?:first|second|third|fourth|june|march|september|december)[- ]quarter|नतीजे|नतीजों|तिमाही|मुनाफा|मुनाफ़ा|घाटा|आय")],
  ["action", "Corporate action", words("dividends?|bonus (?:issue|shares?)|stock split|share split|sub-?division|buy-?backs?|rights issue|record date|ex-?date|ex-?dividend|demergers?|mergers?|amalgamation|acquires?|acquired|acquisition|takeover|open offer|stake (?:sale|buy|purchase)|qip|preferential (?:issue|allotment)|fund ?rais\\w*|ipo|listing|delisting|लाभांश|डिविडेंड|बोनस|स्प्लिट|बायबैक|विलय|अधिग्रहण|आईपीओ|हिस्सेदारी")],
  ["order", "Order win", words("order wins?|wins? (?:an? |new |big |major |multiple |rs\\.? ?[\\d,.]+ ?\\w* |₹ ?[\\d,.]+ ?\\w* )*(?:orders?|contracts?|deals?|projects?|tenders?)|(?:bags?|bagged|secures?|secured|receives?|received|awarded|gets?|lands?) (?:[\\w₹$.,-]+ ){0,6}(?:orders?|contracts?|projects?|loa|letter of (?:award|intent|acceptance))|letter of (?:award|acceptance)|order book|lowest bidder|ऑर्डर|ठेका|अनुबंध")],
  ["management", "Management change", words("(?:appoints?|appointed|appointment|names?|named|elevates?|re-?appoint\\w*) (?:[\\w'.-]+ ){0,8}(?:ceo|cfo|coo|cto|md|chair(?:man|person|woman)?|director|president|chief \\w+|head|auditors?|company secretary)|(?:ceo|cfo|coo|md|chair(?:man|person)?|director|chief executive|chief financial officer|managing director|company secretary|auditors?) (?:[\\w'.-]+ ){0,4}(?:resigns?|resigned|quits?|steps? down|stepped down|retires?|appointed|takes? charge|dies|passes away)|resignation|change in (?:management|directors?|director)|key managerial personnel|इस्तीफा|इस्तीफ़ा|नियुक्त|नियुक्ति|सीईओ")],
  ["regulatory", "Regulatory", words("sebi|nclt|nclat|cci|probes?|penalt(?:y|ies)|fined|show[- ]cause|notices?|raids?|cbi|enforcement directorate|investigat\\w+|tribunals?|supreme court|high court|settlement order|insider trading|adjudication|usfda|fda|ban(?:s|ned)?|circulars?|surveillance|asm|gsm|सेबी|जुर्माना|छापा|नोटिस|जांच|जाँच|कोर्ट|प्रतिबंध")],
  ["block", "Block deal", words("block deals?|bulk deals?|offloads?|offloaded|(?:sells?|sold|buys?|bought|picks? up) (?:[\\w₹$.,%-]+ ){0,6}(?:stake|shares)|promoters? (?:sells?|buys?|pledge\\w*)|pledged?|ब्लॉक डील|बल्क डील")],
  ["rating", "Broker view", words("upgrades?|upgraded|downgrades?|downgraded|target price|price target|brokerages?|initiates? coverage|overweight|underweight|outperform|underperform|(?:buy|sell|hold) (?:rating|call)|ब्रोकरेज|टारगेट")],
  ["macro", "Macro", words("rbi|repo rate|mpc|inflation|cpi|wpi|gdp|iip|pmi|fiscal|budget|gst|trade deficit|current account|bond yields?|g-?secs?|fiis?|fpis?|diis?|monsoon|unemployment|finance minister|reserve bank|आरबीआई|रेपो|महंगाई|जीडीपी|बजट|जीएसटी|रिजर्व बैंक|एफआईआई")],
  ["global", "Global", words("fed|federal reserve|fomc|powell|wall street|dow|nasdaq|s&p ?500|nikkei|hang seng|kospi|ftse|dax|ecb|boj|bank of japan|bank of england|china|chinese|u\\.?s\\.?|america|trump|white house|tariffs?|europe|eurozone|japan|russia|ukraine|israel|iran|middle east|asian (?:stocks|markets|shares)|global (?:markets?|stocks|cues)|gift nifty|अमेरिका|अमेरिकी|चीन|फेड|ग्लोबल|वैश्विक|एशियाई")],
  ["commodity", "Commodity", words("crude|brent|wti|opec\\+?|oil prices?|gold|silver|copper|alumini?um|zinc|steel prices?|natural gas|iron ore|commodit(?:y|ies)|mcx|sugar prices?|palm oil|cotton|सोना|सोने|चांदी|चाँदी|कच्चा तेल|क्रूड")],
  ["currency", "Currency", words("rupee|dollar index|us dollar|dxy|forex|foreign exchange reserves?|usd[/-]?inr|yen|yuan|currency|currencies|रुपया|रुपये में|डॉलर|विदेशी मुद्रा")],
];
const NAME_OF = Object.fromEntries(CATEGORIES.map(([id, name]) => [id, name]));
/** NSE's own feeds say what they are: a filing's kind is its first category. @type {Record<string, string>} */
const FILED = { result: "results", action: "action", bulk: "block", block: "block", official: "regulatory" };
/** A regulator's or an exchange's own feed: whatever it says is a regulatory item, even where the words do not show it. */
const OFFICIAL = /^(?:site:rbi\.org\.in$|https:\/\/(?:[a-z]+\.)?(?:sebi\.gov\.in|rbi\.org\.in|nsearchives\.nseindia\.com|bseindia\.com)\/)/i;

/** The categories of a headline, at most four, in the list's own order; "market" when it is none of them. */
function catsOf(/** @type {string} */ text, /** @type {string} */ filedAs = "") {
  const out = FILED[filedAs] ? [FILED[filedAs]] : [];
  for (const [id, , re] of CATEGORIES) if (out.length < 4 && !out.includes(id) && re.test(text)) out.push(id);
  return out.length ? out : ["market"];
}
/** "hi" when a good part of the letters are Devanagari: a Hindi headline names companies and figures in Latin letters. */
function langOf(/** @type {string} */ text) {
  const dev = (String(text || "").match(/[\u0904-\u0939\u0958-\u0961]/g) || []).length;
  const lat = (String(text || "").match(/[a-z]/gi) || []).length;
  return dev > 3 && dev * 2 >= lat ? "hi" : "en";
}

/** The Hindi names of companies, filed under their first word. @type {Map<string, { words: string[], sym: string }[]>} */
const HINDI = new Map();
for (const [sym, list] of Object.entries(NAMES)) {
  for (const n of list.split(",")) {
    if (!DEV.test(n)) continue;
    const w = n.normalize("NFC").trim().split(/\s+/);
    (HINDI.get(w[0]) || /** @type {{ words: string[], sym: string }[]} */ (HINDI.set(w[0], []).get(w[0]))).push({ words: w, sym });
  }
}
for (const l of HINDI.values()) l.sort((a, b) => b.words.length - a.words.length); // the longest name first: "HDFC Bank" before "HDFC"
/** NSE symbols named in Devanagari ("रिलायंस", "एसबीआई"): whole words only, the longest name first. */
function hindiSymbols(/** @type {string} */ text) {
  if (!DEV.test(text)) return [];
  const t = text.normalize("NFC").match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  /** @type {string[]} */ const out = [];
  for (let i = 0; i < t.length; i += 1) {
    const hit = (HINDI.get(t[i]) || []).find((x) => x.words.every((w, j) => t[i + j] === w));
    if (!hit) continue;
    if (!out.includes(hit.sym)) out.push(hit.sym);
    i += hit.words.length - 1;
  }
  return out.slice(0, 8);
}

/* -------------------------------------------------------------------------------------------------- the same story */
const TRACKING = /^(utm_\w+|fbclid|gclid|mc_\w+|cmpid|cmp|ref|src|source|from|ito|icid|ncid|smid|mod|share|amp|at_\w+|rss|partner|traffic_source)$/i;
/** An address as it is compared: no "www", "m." or "amp", no tracking words, no trailing slash. "" when it is not one. */
function canonical(/** @type {string} */ link) {
  try {
    const u = new URL(link);
    if (!/^https?:$/.test(u.protocol)) return "";
    const q = [...u.searchParams].filter(([k]) => !TRACKING.test(k)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const path = u.pathname.replace(/\/amp(?=\/|$)/gi, "").replace(/\/+$/, "");
    return `${u.hostname.toLowerCase().replace(/^(www|m|amp)\./, "")}${path}${q.length ? `?${q.map(([k, v]) => `${k}=${v}`).join("&")}` : ""}`;
  } catch (_) {
    return "";
  }
}

const SMALL = new Set("the a an of to in on for and or as at by with from is are its it after over amid says said will be has have had this that was were into up down shares share stock stocks price today live updates news check here why what how के का की में से को पर और ने है हैं भी यह इस एक कर शेयर आज जानिए".split(" "));
/** A headline's own words: no small words, no publisher's tail, figures kept as they are written. */
function wordsOf(/** @type {string} */ title) {
  const t = String(title || "").normalize("NFC").toLowerCase().replace(/(\d),(?=\d)/g, "$1").replace(/\s[-–—|]\s[^-–—|]{2,30}$/, "");
  return new Set((t.match(/\d+(?:\.\d+)?%?|[\p{L}\p{M}][\p{L}\p{M}\p{N}&]*/gu) || []).filter((w) => w.length > 1 && !SMALL.has(w)));
}
const isNumber = (/** @type {string} */ w) => /^\d/.test(w);
/**
 * Do two headlines tell the same story? Most of their words in common, and no figure in one that the other contradicts. Two companies' boards
 * "to meet on Friday to consider fund raising" are two stories: named stocks must be shared, and without one the words must agree much more.
 */
function sameStory(/** @type {Set<string>} */ a, /** @type {Set<string>} */ b, /** @type {string[]} */ symA = [], /** @type {string[]} */ symB = []) {
  if (Math.min(a.size, b.size) < 4) return false;
  const shared = symA.some((x) => symB.includes(x));
  if (!shared && symA.length && symB.length) return false;
  let n = 0;
  for (const w of a) if (b.has(w)) n += 1;
  if (n / Math.min(a.size, b.size) < 0.75 || n / Math.max(a.size, b.size) < (shared ? 0.55 : 0.75)) return false;
  const na = [...a].filter(isNumber);
  const nb = [...b].filter(isNumber);
  const [few, many] = na.length <= nb.length ? [na, b] : [nb, a];
  return few.every((w) => many.has(w));
}

/**
 * The stories of the last day, to find the one a new headline repeats: by its address, else by its words (only headlines sharing a word are
 * compared, so a thousand of them cost nothing).
 */
class Stories {
  constructor() {
    /** @type {Map<string, string>} */ this.links = new Map();
    /** @type {Map<string, { id: string, w: Set<string>, sy: string[] }[]>} */ this.byWord = new Map();
  }
  /** The id of the story this one repeats, or "" (then it is remembered as a new story). */
  place(/** @type {{ id: string, title: string, link?: string, type?: string, rules?: { symbols: string[] } }} */ it) {
    const c = canonical(it.link || "");
    const old = c && this.links.get(c);
    if (old) return old;
    if (it.type === "filing") {
      // two filings of one company read alike and are not the same: only the same document is
      if (c) this.links.set(c, it.id);
      return "";
    }
    const w = wordsOf(it.title);
    const sy = (it.rules && it.rules.symbols) || [];
    /** @type {Map<{ id: string, w: Set<string>, sy: string[] }, number>} */ const seen = new Map();
    for (const x of w) for (const s of this.byWord.get(x) || []) seen.set(s, (seen.get(s) || 0) + 1);
    let best = "";
    let most = 0;
    for (const [s, n] of seen) if (n > most && n >= 3 && sameStory(w, s.w, sy, s.sy)) [best, most] = [s.id, n];
    const id = best || it.id;
    if (c) this.links.set(c, id);
    if (!best && w.size >= 4) {
      const s = { id, w, sy };
      for (const x of w) (this.byWord.get(x) || /** @type {{ id: string, w: Set<string>, sy: string[] }[]} */ (this.byWord.set(x, []).get(x))).push(s);
    }
    return best;
  }
}

module.exports = { CATEGORIES, NAME_OF, OFFICIAL, catsOf, langOf, hindiSymbols, canonical, wordsOf, sameStory, Stories };
