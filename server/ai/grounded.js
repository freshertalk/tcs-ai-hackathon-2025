"use strict";
// Are the numbers in an AI's answer the numbers it was given? (30 Dec 2026)
//
// WHY: every prompt says "use only the prices in the data", and nothing checked it. A stop on the wrong side of the entry, a
// target taken from thin air or "this wins 70% of the time" reached the screen as written. Everything here is arithmetic on
// two things: the data that was sent and the answer that came back. No clock, no network, no model.
//
//   A PLAN      its prices lie inside the day's possible range (the circuit limits, else 3 daily ATR round the last price),
//               are in order (long: stop, entry, target) and each is within 0.3% of a price that was sent, or follows from the
//               plan (a target at a multiple of the risk, a stop at a multiple of the ATR). A plan that fails is asked for once more with the reasons,
//               then the answer is shown without it and with one plain sentence.
//   A LEVEL     within 0.3% of a price that was sent.
//   A STATISTIC "wins 70% of the time" is marked when no such figure was sent.
//
// It also cuts data that is too long for a request: whole sections, the least important first, and the model is told which.

const NEAR = 0.003; // how close a price must be to one that was sent
const DERIVED = 0.0012; // a price worked out from the plan itself has to be closer
const BAND_ATR = 3;
const BAND_PCT = 0.2; // with neither circuit limits nor an ATR: the widest daily band of the exchange
const R_MULTIPLES = [1, 1.5, 2, 2.5, 3];
const ATR_MULTIPLES = [0.5, 0.75, 1, 1.5, 2];
const PLAN_NOTE = "Its stop and target did not match the prices it was given, so they are not shown.";
const MARK = " (not in the data)";

const { num } = require("../figures");
const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
const toNum = (/** @type {string} */ s) => Number(String(s).replace(/,/g, ""));

// a number stored under one of these names is not a price, so it can not vouch for one
const NOT_A_PRICE = /pct|percent|volume|qty|quantity|count|days|rsi|adx|stoch|score|ratio|turnover|trades|sample|minutes|sec$|orders|^n$|hitrate|share$|weight|^oi|^id$|^at$|time/i;

// and a number under one of these is a share of cases, which can vouch for "works 57% of the time"
const A_RATE = /pct|percent|win|hit|acc|rate|chance|prob|right|held|odds|share|reach|agree|confiden|touch|^p$|^pUp/i;

/** The numbers in the data, sorted: all of them, those that can be prices, and those that are a share of cases (in %). */
function numbersOf(/** @type {(string | GatherData)[] | Record<string, string | number | boolean | (string | DataRow)[] | Record<string, string | number | boolean | (string | number | (string | number)[] | DataRow2)[] | Record<string, string | number | boolean | (string | Horizon)[] | Record<string, string | number | boolean | (number | VerdictSwingTarget)[] | Shape | null> | null | undefined> | null | undefined> | null | undefined>} */ data, /** @type {number} */ limit = 40000) {
  /** @type {number[]} */ const all = [];
  /** @type {number[]} */ const prices = [];
  /** @type {number[]} */ const rates = [];
  const walk = /** @param {string | number | boolean | (string | number | Record<string, string | number | boolean | string[] | XRow | null | undefined>)[] | Record<string, string | number | boolean | (string | number | (string | number)[] | Record<string, string | number | boolean | string[] | SlimProfileRecentNotableDayEvents | FiguresYourRecordRowHabits | null | undefined>)[] | Record<string, string | number | boolean | (string | number | (string | number)[] | XRow2)[] | Record<string, string | number | boolean | (string | number | Horizon)[] | Record<string, string | number | boolean | (number | Horizon)[] | Shape | null> | null | undefined> | null | undefined> | null | undefined> | null | undefined} x @param {string} key @param {number} depth */ (x, key, depth) => {
    if (all.length >= limit || depth > 14 || x === null || x === undefined) return;
    if (num(x)) {
      const v = Math.abs(x);
      all.push(v);
      if (v > 0 && !NOT_A_PRICE.test(key)) prices.push(v);
      if (A_RATE.test(key)) rates.push(v, ...(v > 0 && v <= 1 ? [v * 100] : []));
    } else if (typeof x === "string") {
      if (/^\d{4}-\d\d-\d\d/.test(x) && x.length < 40) return; // a date
      for (const m of x.matchAll(NUMBER)) {
        const v = toNum(m[0]);
        all.push(v);
        if (v > 0 && !NOT_A_PRICE.test(key)) prices.push(v);
        if (/^\s?(?:%|per ?cent)/i.test(x.slice(m.index + m[0].length, m.index + m[0].length + 9))) rates.push(v);
      }
      for (const m of x.matchAll(/\b(\d+) (?:out )?of (\d+)\b/g)) if (Number(m[2]) > 0) rates.push((Number(m[1]) / Number(m[2])) * 100);
    } else if (Array.isArray(x)) for (const v of x) walk(v, key, depth + 1);
    else if (typeof x === "object") for (const [k, v] of Object.entries(x)) walk(v, k, depth + 1);
  };
  walk(data, "", 0);
  const up = (/** @type {number} */ a, /** @type {number} */ b) => a - b;
  return { all: all.sort(up), prices: prices.sort(up), rates: rates.sort(up) };
}

/** The number of a sorted list closest to x, or null. */
function closest(/** @type {number[]} */ sorted, /** @type {number} */ x) {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  const a = sorted[lo - 1];
  const b = sorted[lo];
  if (a === undefined) return b === undefined ? null : b;
  return b === undefined || x - a <= b - x ? a : b;
}

/**
 * What an answer is checked against.
 * @param data     what was sent to the model (object, or text)
 * @param about - { last, atr (daily, in rupees), circuit: { upper, lower } }
 */
function contextOf(/** @type {(string | GatherData)[] | Record<string, string | number | boolean | (string | DataRow)[] | Record<string, string | number | boolean | (string | number | (string | number)[] | DataRow2)[] | Record<string, string | number | boolean | (string | Horizon)[] | Record<string, string | number | boolean | (number | VerdictSwingTarget)[] | Shape | null> | null | undefined> | null | undefined> | null | undefined>} */ data, /** @type {{ last?: number | null, atr?: number | null, circuit?: Circuit | null }} */ { last = null, atr = null, circuit = null } = {}) {
  const sent = numbersOf(data);
  for (const v of [last, circuit && circuit.upper, circuit && circuit.lower]) if (num(v)) sent.prices.push(v);
  sent.prices.sort((a, b) => a - b);
  let band = null;
  if (circuit && num(circuit.lower) && num(circuit.upper) && circuit.upper > circuit.lower) band = { lo: circuit.lower, hi: circuit.upper };
  else if (num(last) && last > 0) {
    const reach = num(atr) && atr > 0 ? BAND_ATR * atr : last * BAND_PCT;
    band = { lo: last - reach, hi: last + reach };
  }
  return { sent, last, atr, band };
}

/** Was this price (within 0.3%) among those that were sent? */
function wasSent(/** @type {number} */ price, /** @type {ContextOfOut} */ ctx) {
  const c = closest(ctx.sent.prices, price);
  return c !== null && Math.abs(c - price) <= price * NEAR;
}

/**
 * What is wrong with a plan's prices: [] when nothing is.
 * @param plan - { side: "long"|"short", entry, stop, targets: [] }
 */
function planProblems(/** @type {Plan} */ plan, /** @type {ContextOfOut} */ ctx) {
  /** @type {string[]} */ const out = [];
  const long = plan.side !== "short";
  const { entry, stop } = plan;
  const targets = (plan.targets || []).filter(num);
  if (num(entry) && num(stop) && (long ? stop >= entry : stop <= entry)) out.push(`the stop ${stop} is on the wrong side of the entry ${entry} for a ${long ? "long" : "short"}`);
  if (num(entry)) for (const t of targets) if (long ? t <= entry : t >= entry) out.push(`the target ${t} is on the wrong side of the entry ${entry} for a ${long ? "long" : "short"}`);
  if (!num(entry) && num(stop) && targets.length && (long ? stop >= targets[0] : stop <= targets[0])) out.push(`the stop ${stop} and the target ${targets[0]} are the wrong way round for a ${long ? "long" : "short"}`);
  const named = [["entry", entry], ["stop", stop], ...targets.map((t) => ["target", t])].filter(([, v]) => num(v));
  const risk = num(entry) && num(stop) ? Math.abs(entry - stop) : null;
  const close = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(a - b) <= b * DERIVED;
  for (const [name, v] of named) {
    if (v <= 0) {
      out.push(`the ${name} ${v} is not a price`);
      continue;
    }
    if (ctx.band && (v < ctx.band.lo || v > ctx.band.hi)) {
      out.push(`the ${name} ${v} is outside the range the price can reach (${Math.round(ctx.band.lo * 100) / 100} to ${Math.round(ctx.band.hi * 100) / 100})`);
      continue;
    }
    if (wasSent(v, ctx)) continue;
    // worked out from the plan itself: a target at a multiple of the risk, either at a multiple of the ATR from the entry
    const way = (long ? 1 : -1) * (name === "stop" ? -1 : 1);
    if (name === "target" && risk && R_MULTIPLES.some((k) => close(v, entry + way * k * risk))) continue;
    if (name !== "entry" && num(entry) && num(ctx.atr) && ATR_MULTIPLES.some((k) => close(v, entry + way * k * ctx.atr))) continue;
    out.push(`the ${name} ${v} is not a price in the data`);
  }
  return out;
}

/* ------------------------------------------------------------------- prices and claims inside sentences */

const UNIT_AFTER = /^\s*(?:%|per ?cent|x\b|×|r\b|k\b|lakhs?|lacs?|crores?|cr\b|shares?|sessions?|minutes?|mins?\b|bars?\b|am\b|pm\b|a\.m|p\.m|st\b|nd\b|rd\b|th\b|trades?|times|points?\b|pts\b|atr\b|hours?|stocks?|of \d)/i;
const SPAN_AFTER = /^[\s-]?(?:day|week|month|year|minute|min\b|period|dma|ema|sma|bar|session|hour)/i;
const NAME_BEFORE = /\b(?:ema|sma|dma|rsi|adx|macd|atr|top|grade|nifty|sensex|banknifty|average of|score(?: of)?|vix)[\s(-]*(?:at|of|is|near)?\s*$/i;

/** The plain numbers of a sentence: without percentages, counts, times, dates and the names of averages. */
function plainNumbers(/** @type {string} */ text) {
  const s = String(text || "")
    .replace(/\d{4}-\d\d-\d\d/g, (m) => " ".repeat(m.length))
    .replace(/\b\d{1,2}:\d\d\b/g, (m) => " ".repeat(m.length))
    .replace(/\b\d{1,2}\s(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s\d{4})?/gi, (m) => " ".repeat(m.length));
  /** @type {{ v: number, i: number, end: number }[]} */ const out = [];
  for (const m of s.matchAll(NUMBER)) {
    const i = m.index;
    const raw = m[0].replace(/,+$/, "");
    const end = i + raw.length;
    const after = s.slice(end, end + 14);
    if (/[A-Za-z]$/.test(s.slice(0, i)) && !/rs\.?$/i.test(s.slice(0, i))) continue; // EMA20, R1
    if (UNIT_AFTER.test(after) || SPAN_AFTER.test(after) || NAME_BEFORE.test(s.slice(Math.max(0, i - 24), i))) continue;
    const v = toNum(raw);
    if (v > 0) out.push({ v, i, end });
  }
  return out;
}

const STOP_WORD = /\b(?:stop(?:-?loss)?|s\/?l|invalidat\w*)\b/i;
const TARGET_WORD = /\b(?:targets?|tp\d?|t[123]|objective|book(?:ing)?)\b/i;
const ENTRY_WORD = /\b(?:entry|enter|buy|sell|short|long|above|below|over|under|break\w*|cross\w*|reclaim\w*|trigger|at|near|around|dip|pullback)\b/i;
const JOINER = /^[\s,/–-]*(?:and|to|then|or|&)?[\s,/₹–-]*(?:rs\.?\s*)?$/i;

/** The plan written in a sentence ("above 1012.5, stop 1004, targets 1025 and 1032"), as numbers. */
function planInText(/** @type {string} */ text) {
  const s = String(text || "");
  /** @type {{ entry: number | null, stop: number | null, targets: number[] }} */ const plan = { entry: null, stop: null, targets: [] };
  let from = 0;
  let role = null;
  for (const n of plainNumbers(s)) {
    const before = s.slice(from, n.i);
    const next = s.slice(n.end, n.end + 16);
    if (STOP_WORD.test(before)) role = "stop";
    else if (TARGET_WORD.test(before)) role = "target";
    else if (ENTRY_WORD.test(before)) role = "entry";
    else if (!JOINER.test(before) || !role) role = /^\s*(?:as (?:a|the) )?stop/i.test(next) ? "stop" : /^\s*(?:as (?:a|the) )?target/i.test(next) ? "target" : null;
    from = n.end;
    // "it trades at 1000: buy above 1012, stop 1008": the entry is the last such price before the stop
    if (role === "target") plan.targets.push(n.v);
    else if (role === "stop" ? plan.stop === null : role && (plan.entry === null || plan.stop === null)) plan[role] = n.v;
  }
  return plan;
}

const TICKER = /\b[A-Z][A-Z0-9&-]{2,}\b/g;
const NOT_A_TICKER = new Set(["VWAP", "RSI", "EMA", "SMA", "DMA", "ATR", "ADX", "MACD", "ORB", "NSE", "BSE", "NIFTY", "BANKNIFTY", "VIX", "BUY", "SELL", "LONG", "SHORT", "STOP", "TARGET", "ENTRY", "NOT", "AND", "THE", "MIS", "IST", "INR", "PDH", "PDL", "LTP", "SL-M", "EXIT", "HOLD", "WAIT", "WATCH", "LIVE"]);

/** The side a plan says in words ("buy at 815, stop 830" is a long with its stop on the wrong side, not a short), or null when it is not plain. */
function saidSide(/** @type {string} */ line) {
  const s = String(line).replace(/\b(?:short|long)(?:er)?[- ]?(?:term|run|covering)\b|\bshort of\b|\b(?:buy|bought)[- ]?back\b|\bbuy to cover\b/gi, " ");
  const long = /\b(?:buy|go long|long (?:entry|above|at|near|from))\b/i.test(s);
  const short = /\bshort(?:s|ing)?\b/i.test(s);
  return long === short || (long && /\bsell\b/i.test(s)) ? null : long ? "long" : "short";
}

/**
 * What is wrong with the plans written in a text, line by line: [] when nothing is.
 * @param side     "long" | "short" when it is known; otherwise read from the order of the prices
 * @param ordered  false for a position already held, whose trailing stop may stand beyond its entry
 * @param many     the text is about several stocks: a line that names two of them is not read as one plan
 * @param lasts - { SYMBOL: last } — a line on one of them is held to its own price ("buy SBIN at 1450" passed on INFY's figure)
 */
function textPlanProblems(/** @type {string} */ text, /** @type {ContextOfOut} */ ctx, /** @type {{ side?: string | null, ordered?: boolean, many?: boolean, lasts?: Record<string, never> }} */ { side = null, ordered: inOrder = true, many = false, lasts = {} } = {}) {
  /** @type {string[]} */ const out = [];
  for (const line of String(text || "").split("\n")) {
    if (!STOP_WORD.test(line) && !TARGET_WORD.test(line)) continue;
    const p = planInText(line);
    if (p.stop === null && !p.targets.length) continue;
    const names = many ? [...new Set((line.match(TICKER) || []).filter((x) => !NOT_A_TICKER.has(x)))] : [];
    const ordered = inOrder && names.length < 2;
    const own = names.length === 1 ? lasts[names[0]] : null;
    const sent = own > 0 ? { ...ctx, last: own, band: { lo: own * (1 - BAND_PCT), hi: own * (1 + BAND_PCT) } } : ctx;
    const from = p.entry ?? p.targets[0];
    const way = side || (ordered && saidSide(line)) || (p.stop !== null && num(from) ? (p.stop < from ? "long" : "short") : p.entry !== null && p.targets[0] < p.entry ? "short" : "long");
    out.push(...planProblems({ side: way, entry: ordered ? p.entry : null, stop: p.stop, targets: ordered ? p.targets : [] }, sent));
    if (!ordered) for (const t of p.targets) out.push(...planProblems({ side: way, entry: null, stop: null, targets: [t] }, sent));
  }
  return [...new Set(out)];
}

const CLAIM = /\b(?:win(?:s|ning|rate)?|won|success\w*|accura\w*|hit[ -]?rate|probab\w*|chance|odds|likel\w*|of the time|historical\w*|strike rate|times out of)\b/i;

/** Percentages said about how often something works which were not in the data. */
function claimsIn(/** @type {string} */ text, /** @type {ContextOfOut} */ ctx) {
  /** @type {{ i: number, end: number, text: string }[]} */ const out = [];
  const s = String(text || "");
  const known = (/** @type {number} */ v) => {
    const c = closest(ctx.sent.rates, v);
    return c !== null && Math.abs(c - v) <= 0.6;
  };
  for (const m of s.matchAll(/(\d{1,3}(?:\.\d+)?)\s?(?:%|per ?cent)/gi)) {
    const from = Math.max(s.lastIndexOf(".  ", m.index), s.lastIndexOf(". ", m.index), s.lastIndexOf("\n", m.index), m.index - 70, 0);
    const to = m.index + m[0].length;
    const rest = s.slice(to, to + 50).split(/[.;\n]/)[0];
    if (!CLAIM.test(s.slice(from, m.index) + " " + rest)) continue;
    if (!known(Number(m[1]))) out.push({ i: m.index, end: to, text: m[0] });
  }
  for (const m of s.matchAll(/\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine)\s+(?:times\s+)?(?:out of|in every)\s+(\d{1,3}|ten)\b/gi)) {
    const words = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
    const v = (/** @type {string} */ x) => (words.indexOf(x.toLowerCase()) > 0 ? words.indexOf(x.toLowerCase()) : Number(x));
    const a = v(m[1]);
    const b = v(m[2]);
    // "7 of 10" may be the desk's own count: both numbers were sent, or their share was
    const both = [a, b].every((x) => closest(ctx.sent.all, x) === x);
    if (b > 0 && a <= b && !both && !known((a / b) * 100)) out.push({ i: m.index, end: m.index + m[0].length, text: m[0] });
  }
  return out;
}

/** Prices in a sentence (near enough to the last price to be one) that were not in the data. */
function strangePrices(/** @type {string} */ text, /** @type {ContextOfOut} */ ctx) {
  if (!num(ctx.last) || ctx.last <= 0) return [];
  const s = String(text || "");
  return plainNumbers(s)
    .filter((/** @type {{ v: number, i: number, end: number }} */ n) => n.v >= ctx.last * 0.6 && n.v <= ctx.last * 1.6)
    .filter((/** @type {{ v: number, i: number, end: number }} */ n) => !/round/i.test(s.slice(Math.max(0, n.i - 24), n.end + 24)))
    .filter((/** @type {{ v: number, i: number, end: number }} */ n) => !wasSent(n.v, ctx))
    .map((/** @type {{ v: number, i: number, end: number }} */ n) => ({ i: n.i, end: n.end, text: s.slice(n.i, n.end) }));
}

/** A sentence with everything that was not in the data marked as such. */
function markText(/** @type {string} */ text, /** @type {ContextOfOut} */ ctx, /** @type {{ prices?: boolean }} */ { prices = true } = {}) {
  const s = String(text || "");
  const hits = [...claimsIn(s, ctx), ...(prices ? strangePrices(s, ctx) : [])].sort((a, b) => b.i - a.i);
  let out = s;
  for (const h of hits) if (!out.slice(h.end).startsWith(MARK)) out = out.slice(0, h.end) + MARK + out.slice(h.end);
  return { text: out, marked: hits.map((h) => h.text).reverse() };
}

/** The same for every sentence inside an answer. `skip`: field names left as they are. */
function markAll(/** @type {string | string[] | Answer} */ answer, /** @type {ContextOfOut} */ ctx, /** @type {{ skip?: string[], prices?: boolean }} */ { skip = [], prices = true } = {}) {
  /** @type {string[]} */ const marked = [];
  const walk = (/** @type {string | number | (string | number | { kind: string, price: string, why: string })[] | Answer} */ x) => {
    if (typeof x === "string") {
      const m = markText(x, ctx, { prices });
      marked.push(...m.marked);
      return m.text;
    }
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, skip.includes(k) ? v : walk(v)]));
    return x;
  };
  return { answer: walk(answer), marked };
}

/**
 * The notes of a reviewer on a list of candidates: each note is read against its own candidate (so another stock's price can
 * not vouch for it), the sentences on the whole list against everything that was sent.
 */
function markPicks(/** @type {Answer2} */ answer, /** @type {Input} */ input) {
  /** @type {Partial<NonNullable<typeof input>>} */ const { candidates = [], ...rest } = input || {};
  const by = new Map((Array.isArray(candidates) ? candidates : []).map((c) => [String(c.symbol).toUpperCase(), c]));
  const whole = contextOf(input);
  const picks = (Array.isArray(answer.picks) ? answer.picks : []).map((p) => {
    const c = p && by.get(String(p.symbol || "").toUpperCase());
    if (!c) return p;
    const ctx = contextOf({ c, rest }, { last: num(c.last) ? c.last : c.data && num(c.data.last) ? c.data.last : null });
    ctx.sent.all = whole.sent.all;
    ctx.sent.rates = whole.sent.rates;
    return { ...p, thesis: markText(p.thesis, ctx).text, risk: markText(p.risk, ctx).text };
  });
  return { ...answer, picks, summary: markText(answer.summary, whole).text, marketView: markText(answer.marketView, whole).text };
}

const PROMISE = /\b(?:guarantee[ds]?|sure[- ]?shot|risk[- ]?free(?! rate)|no risk|can(?:no|')t (?:lose|fail)|cannot (?:lose|fail)|100 ?% (?:sure|certain|safe|accurate|profit)|assured (?:profit|return)s?|certain (?:profit|to (?:rise|fall|win)))\b/i;
const DENIED = /\b(?:no|not|never|nothing|nobody|none|without|cannot|can't|isn't|aren't|don't|avoid|beware|ignore|nahi|nahin|koi)\b/i;

/** A text without the sentences that promise a result ("guaranteed profit"). One that denies it ("nothing is guaranteed") stays. */
function withoutPromises(/** @type {string} */ text, /** @type {boolean} */ note = true) {
  const s = String(text || "");
  if (!PROMISE.test(s)) return s;
  let dropped = 0;
  const lines = s.split("\n").map((line) => {
    if (!PROMISE.test(line)) return line;
    const kept = line.split(/(?<=[.!?।])\s+/).filter((x) => {
      const m = PROMISE.exec(x);
      return !m || (!/^(?:can|cannot|no risk)/i.test(m[0]) && DENIED.test(x)) || (/^(?:can|cannot|no risk)/i.test(m[0]) && DENIED.test(x.replace(m[0], " ")));
    });
    const out = kept.join(" ");
    if (out === line) return line;
    dropped += 1;
    return out.trim() ? out : null;
  });
  if (!dropped) return s;
  const out = lines.filter((x) => x !== null).join("\n").trim();
  return note ? `${out}${out ? "\n\n" : ""}No trade is certain; a promise of profit was taken out of this answer.` : out;
}

/** Remove from a written answer the sentences that hold a plan which failed (`bad` tells which, else every one), with one plain sentence in their place. */
function withoutPlanLines(/** @type {string} */ markdown, /** @type {((l: string) => boolean) | null} */ bad = null, /** @type {string} */ note = PLAN_NOTE) {
  const planned = (/** @type {string} */ x) => {
    if (!STOP_WORD.test(x) && !TARGET_WORD.test(x)) return false;
    const p = planInText(x);
    return (p.stop !== null || p.targets.length > 0) && (!bad || bad(x));
  };
  let dropped = 0;
  /** @type {string[]} */ const kept = [];
  for (const line of String(markdown || "").split("\n")) {
    if (!planned(line)) {
      kept.push(line);
      continue;
    }
    dropped += 1;
    // a paragraph keeps its other sentences; a list item or a table row goes whole
    const rest = /^\s*(?:[-*|]|\d+[.)])/.test(line)
      ? ""
      : line
          .split(/(?<=[.!?])\s+(?=[A-Z₹*])/)
          .filter((x) => !planned(x))
          .join(" ")
          .trim();
    if (rest) kept.push(rest);
  }
  return { text: dropped ? `${kept.join("\n").trim()}\n\n${note}`.trim() : String(markdown || ""), dropped };
}

/**
 * Why a plan that went through the strategist's arithmetic (service.js `checkPlan`) can not be shown: its failed checks on the
 * prices, and prices that were not sent. The day's entry window is not about the numbers, so it is left out.
 */
function checkedPlanProblems(/** @type {Shape2 | null} */ c, /** @type {ContextOfOut} */ ctx) {
  if (!c || !c.plan || !c.plan.side) return [];
  const failed = c.checks.filter((/** @type {{ name: string, ok: boolean, detail: string }} */ x) => !x.ok && x.name !== "Inside the day's entry window").map((/** @type {{ name: string, ok: boolean, detail: string }} */ x) => `${x.name.toLowerCase()}: ${x.detail}`);
  return failed.length ? failed : planProblems(c.plan, ctx);
}

/* ------------------------------------------------------------------------------------ asking once more */

/** What is added to the request when the plan of the first answer did not pass. */
const askAgain = (/** @type {string[]} */ problems) =>
  `\n\n---\n\nYour previous answer was checked against the data above and its plan did not pass:\n${problems
    .slice(0, 6)
    .map((p) => `- ${p}`)
    .join("\n")}\nAnswer again in full. Take every price from the data, keep the stop on the losing side of the entry and the target beyond it, and give no plan when the data has none.`;

/**
 * Ask; when the plan does not pass, ask once more with the reasons; the caller then shows the answer without a plan that still
 * fails.
 * @param ask       async (more) => the answer; `more` is added to the end of the request
 * @param problems  (answer) => [reasons], [] when the plan is good or there is none
 * Returns { answer, problems, asked }
 */
async function askTwice(/** @type {(more: string) => Promise<unknown>} */ ask, /** @type {(a: Shape3) => string[]} */ problems) {
  const first = await ask("");
  const bad = problems(first);
  if (!bad.length) return { answer: first, problems: [], asked: 1 };
  let second;
  try {
    second = await ask(askAgain(bad));
  } catch (_) {
    return { answer: first, problems: bad, asked: 2 }; // the first answer still stands, without its plan
  }
  // both requests were made, so both are counted
  if (second && second.usage && first && first.usage) for (const k of Object.keys(first.usage)) if (num(first.usage[k])) second.usage = { ...second.usage, [k]: (num(second.usage[k]) ? second.usage[k] : 0) + first.usage[k] };
  return { answer: second, problems: problems(second), asked: 2 };
}

/* ------------------------------------------------------------------------------------ data that does not fit */

/**
 * The data as JSON that fits: whole sections are left out, the least important first, and a long list loses whole rows.
 * Cutting the text at a character count (what was done before) sent half a number and no word about what was missing.
 * @param sections  an object; its sections in `order` (names, most important first), the others after them in their own order
 * Returns { text, leftOut: [names] }
 */
function fitJson(/** @type {{ i: number, c: number }[] | Record<string, string | number | boolean | (string | Record<string, string | number | boolean | string[] | SectionRow | null | undefined>)[] | Record<string, string | number | boolean | (string | SectionRow2)[] | Record<string, string | number | boolean | (string | Horizon)[] | Section | null | undefined> | null | undefined> | null | undefined>} */ sections, /** @type {number} */ max, /** @type {string[]} */ order = []) {
  const json = (/** @type {string | { i: number, c: number }[] | Record<string, string | number | boolean | (string | Record<string, string | number | boolean | string[] | SectionRow | null | undefined>)[] | Record<string, string | number | boolean | (string | SectionRow2)[] | Record<string, string | number | boolean | (string | Horizon)[] | Section | null | undefined> | null | undefined> | null | undefined>} */ x) => JSON.stringify(x === undefined ? null : x);
  const whole = json(sections);
  if (whole.length <= max || !sections || typeof sections !== "object") return { text: whole.length <= max ? whole : json(whole.slice(0, Math.floor(max * 0.8))), leftOut: whole.length <= max ? [] : ["the end of the data"] };
  if (Array.isArray(sections)) {
    /** @type {{ i: number, c: number }[]} */ const rows = [];
    let n = 2;
    for (const r of sections) {
      const l = json(r).length + 1;
      if (n + l > max) break;
      rows.push(r);
      n += l;
    }
    return { text: json(rows), leftOut: [`${sections.length - rows.length} of ${sections.length} rows`] };
  }
  const names = [...order.filter((k) => k in sections), ...Object.keys(sections).filter((k) => !order.includes(k))];
  const room = max - 300; // for the line that says what was left out
  /** @type {Record<string, string | { i: number, c: number }[] | Kept>} */ const kept = {};
  /** @type {string[]} */ const leftOut = [];
  let used = 2;
  for (const k of names) {
    const l = json(sections[k]).length + k.length + 4;
    if (used + l <= room) {
      kept[k] = sections[k];
      used += l;
    } else if (Array.isArray(sections[k]) && room - used > 2000) {
      const part = fitJson(sections[k], room - used - k.length - 4);
      kept[k] = JSON.parse(part.text);
      used += part.text.length + k.length + 4;
      leftOut.push(`${part.leftOut[0]} of ${k}`);
    } else leftOut.push(k);
  }
  return { text: json(kept), leftOut };
}

/** The same as one text: the JSON, and a line on what was left out. */
function fitText(/** @type {Record<string, string | number | boolean | (string | Record<string, string | number | boolean | string[] | SectionRow | null | undefined>)[] | Record<string, string | number | boolean | (string | SectionRow2)[] | Record<string, string | number | boolean | (string | Horizon)[] | Section | null | undefined> | null | undefined> | null | undefined>} */ sections, /** @type {number} */ max, /** @type {string[]} */ order = []) {
  const f = fitJson(sections, max, order);
  return f.leftOut.length ? `${f.text}\n(Left out because the data was too long: ${f.leftOut.join(", ")}. Say so where it matters; do not guess it.)` : f.text;
}

module.exports = { checkedPlanProblems, contextOf, wasSent, planProblems, planInText, textPlanProblems, plainNumbers, markText, markAll, markPicks, withoutPlanLines, withoutPromises, askTwice, fitJson, fitText, PLAN_NOTE, MARK, NEAR };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../market/service").MarketService>} MarketService */
/** @typedef {import("../academy/curriculum").ChScenario} ChScenario */
/** @typedef {import("../callcard").LiveRow} LiveRow */
/** @typedef {import("../callcard").LiveTrendRow} LiveTrendRow */
/** @typedef {import("../evidence").BriefOut} BriefOut */
/** @typedef {import("../market/callcard").TrendBlockWarning} TrendBlockWarning */
/** @typedef {import("../market/edge").RecordBase} RecordBase */
/** @typedef {import("../market/edge").RecordRecent} RecordRecent */
/** @typedef {import("../market/situation").ForAiCheck} ForAiCheck */
/** @typedef {import("../market/trendfc").BenchWarning} BenchWarning */
/** @typedef {import("../market/verdict").VerdictSwingTarget} VerdictSwingTarget */
/** @typedef {import("../page-review").FiguresYourRecordRowHabits} FiguresYourRecordRowHabits */
/** @typedef {import("../setup").BriefOptions} BriefOptions */
/** @typedef {import("../setup").RecordOut} RecordOut */
/** @typedef {import("../setup").ViewMaxPain} ViewMaxPain */
/** @typedef {import("../setup").ViewPcr} ViewPcr */
/** @typedef {import("../types/market").DayBar} DayBar */
/** @typedef {import("./client").AskDataPlan} AskDataPlan */
/** @typedef {import("./client").AskData} AskData */
/** @typedef {import("./decision").SlimProfileRecentNotableDayEvents} SlimProfileRecentNotableDayEvents */
/** @typedef {import("./providers").ReadJsonOut} ReadJsonOut */
/** @typedef {import("./providers").ReadJsonPlan} ReadJsonPlan */
/** @typedef {import("./tradeai").GatherData} GatherData */
/** @typedef {import("./tradeai").SnapshotDaily} SnapshotDaily */
/** @typedef {import("./tradeai").SnapshotLevel} SnapshotLevel */
/** @typedef {import("./tradeai").SnapshotLiveCall} SnapshotLiveCall */
/** @typedef {import("./tradeai").SnapshotOutlook} SnapshotOutlook */
/** @typedef {import("./tradeai").SnapshotQuote} SnapshotQuote */
/** @typedef {import("./tradeai").SnapshotVerdict} SnapshotVerdict */
/** @typedef {NonNullable<ReturnType<typeof contextOf>>} ContextOfOut */
/** @typedef {{ symbols?: string[], tools?: string[], asOf?: string | null, lean?: Lean, record?: RecordOut, nifty?: Nifty | null, bank?: null, options?: BriefOptions, pcr?: ViewPcr, maxPain?: ViewMaxPain, vix?: null, flows?: null, buildNow?: null, buildLastSession?: null, highDelivery?: unknown[], fnoBan?: null, available?: boolean, reason?: string, symbol?: string, quote?: SnapshotQuote, liveError?: string, deskForecastNext15min?: BriefOut, liveCall?: SnapshotLiveCall, verdict?: SnapshotVerdict, levels?: SnapshotLevel[], daily?: SnapshotDaily, outlook?: SnapshotOutlook, knowledge?: Knowledge | null, card?: Card, live?: Live, grade?: string, kind?: string, side?: string, winPct?: number, n?: number, scenarios?: ChScenario[], low?: number, high?: number, stop?: number }} XRow */
/** @typedef {{ label?: string, score?: number, agreement?: number, reasons?: string[], call?: string }} Lean */
/** @typedef {{ prevClose?: number, last?: number, changePct?: number, daily?: DayBar[], open?: number, high?: number, low?: number, fromOpenPct?: number, dayPosPct?: number }} Nifty */
/** @typedef {{ vote?: number | null, cautions?: number, notes?: { id: string, topic: string, title: string, stance: string, side: string, text: string }[], TOPICS?: { id: string, title: string, tags: string[], rules: string[] }[], SETUP_NOTES?: Record<string, { name: string, rules: string, avoid: string }>, ALL?: ALLRow[], AREAS?: string[], PACKS?: PACKS, relevant?: (ctx?: Ctx, maxChars?: number) => string, all?: () => { topics: object[], setups: object[], areas: object[], count: number }, search?: (query: string, o1?: { limit: number }) => object[], searchText?: (query: string, o1?: { limit: number, maxChars: number }) => string, packFor?: (feature: string | null) => string, how?: string, checks?: ForAiCheck[], rules?: string[] }} Knowledge */
/** @typedef {{ id: string, title: string, tags?: string[], rules: string[], area: string, keys: string }} ALLRow */
/** @typedef {{ copilot: string[], "ensemble-live": string[], decision: string[], exit: string[], "exit-levels": string[], coach: string[], research: string[], "ensemble-research": string[], strategist: string[], picks: string[], review: string[], dayreview: string[], debrief: string[], learn: string[], indices: string[], social: string[], tradeai: string[], whatsapp: string[], robot: string[] }} PACKS */
/** @typedef {{ setups: string[], minute: number, market: MarketService }} Ctx */
/** @typedef {{ symbol: string, version?: string, available: boolean, reason?: string, horizons: Horizon[], price?: number, trend?: { available: boolean }, levels?: Levels, range?: { available: boolean } }} Card */
/** @typedef {{ id?: string, name?: string, direction?: string | null, probability?: number | null, range68?: { low: number, high: number }, entry?: { low: number, high: number } | null, stop?: number | null, targets?: object[], tradeable?: boolean, proven?: boolean, verdict?: string, h?: number, kept?: number, scored?: number, leaning?: number, hitPct?: number | null, band68Pct?: number | null, reading?: string, pts?: number, max?: number, dir?: string, label?: string, basis?: string, ema10?: number, ema30?: number, weak?: boolean, date?: string, distance?: number, longR?: number, ok?: boolean, price?: number, touches?: number, names?: string[], awayPct?: number, holdPct?: number, tests?: number, state?: string, from?: string, to?: string, days?: number, r?: number, t?: string }} Horizon */
/** @typedef {{ available: boolean, price: number, resistances: object[], supports: object[] }} Levels */
/** @typedef {{ rows: LiveRow[], trend?: LiveTrendRow[], from?: string | null }} Live */
/** @typedef {{ grade: string, kind: string, side: string, winPct: number, n: number }} Best */
/** @typedef {{ avgPct?: number, upPct?: number, low?: number, high?: number, note?: string, n?: number, winPct?: number, winLoPct?: number, expR?: number, expRLo?: number, targetPct?: number, stopPct?: number, fires?: boolean, trades?: number, avgR?: number, t?: number, profitFactor?: number, maxDrawdownR?: number, lastTwoYears?: RecordRecent, takingEveryDay?: RecordBase, entryRef?: number, stop?: number, target?: number, riskPerShare?: number, rr?: number, close?: number }} Shape */
/** @typedef {{ symbol?: string, side?: string, rank?: number, trades?: number, wins?: number, repeats?: number, habits?: string[], price?: number, last?: number | null, plan?: { stop: number }, available?: boolean, asOf?: string | null, close?: null, atr?: null, best?: Best, warning?: BenchWarning | TrendBlockWarning | null, knowledgeCautions?: null, changePct?: number, rsi?: number, rsiPrev?: number | null, vsVwapPct?: number | null, turnoverCr?: number | null, relTurnover?: number | null, fromHigh52Pct?: number | null, fromLow52Pct?: number | null, exchange?: string, product?: string, quantity?: number, average?: number, pnl?: number, m2m?: number | null, open?: boolean, squareOff?: number | null, date?: string, kind?: string, daysLeft?: number, name?: string }} DataRow */
/** @typedef {{ name?: string, value?: string, change?: string, asOf?: string, read?: string, date?: string, what?: string, triggered?: boolean, conditionsMet?: string, bias?: string, note?: string, price?: number, horizon?: string, side?: string, entry?: number, stop?: number, target?: number, outcome?: string, r?: number | null, stance?: string, says?: string, from?: string, day?: string, n?: number, avgPct?: number, upPct?: number, id?: string, title?: string, onThisStock?: number, ever?: number, t?: string, c?: number, retPct?: number, events?: string[], trades?: number, vote?: number, weight?: number, reading?: string, symbol?: string, wins?: number, days?: number, net?: number, perTrade?: number, winPct?: number }} DataRow2 */
/** @typedef {{ name?: string, price?: number, awayPct?: undefined, triggered?: boolean, conditionsMet?: string, bias?: string, note?: string, touches?: number, stance?: string, side?: string, says?: string, from?: string, ok?: boolean, reading?: string, pts?: number, max?: number, dir?: string, label?: string, basis?: string, ema10?: number, ema30?: number, weak?: boolean, r?: number, day?: string, n?: number, avgPct?: number, upPct?: number, id?: string, title?: string, onThisStock?: number, ever?: number, t?: string, c?: number, retPct?: number, events?: string[], state?: string, to?: string, days?: number, outcome?: string, trades?: number, vote?: number, weight?: number, symbol?: string }} XRow2 */
/** @typedef {{ upper: number, lower: number, toUpperPct?: number, toLowerPct?: number, positionPct?: number }} Circuit */
/** @typedef {{ horizon?: string, action?: string, side: string, entryType?: string, entry: number | null, stop: number | null, targets: number[], target?: number, rationale?: string, invalidation?: string, riskPerShare?: number, riskPct?: number, rewardToRisk?: number }} Plan */
/** @typedef {{ stance?: string, confidence?: string, summary?: string, evidence?: string[], plans?: (AskDataPlan | ReadJsonPlan)[], risks?: string[], would_change_my_mind?: string[], skills_used?: string[], horizon?: string, heading?: string, thesis?: string, live_evidence?: string[], habit_evidence?: string[], conflicts?: unknown[], level_notes?: string, invalidation?: string, watch?: string[], decision?: string, entry?: number, stop?: number, targets?: number[], odds_evidence?: string[], conviction?: string, levels?: { kind: string, price: string, why: string }[], plan?: { long: string, short: string, standAside: string }, events?: string, yourRecord?: string, checklist?: unknown[], planNote?: string, list?: string[], n?: number, kind?: string, price?: string, why?: string, long?: string, short?: string, standAside?: string }} Answer */
/** @typedef {{ picks: { symbol: string, thesis: string, risk: string }[], summary: string, marketView: string }} Answer2 */
/** @typedef {{ market: MarketService, candidates: { symbol: string, last: number, plan: { stop: number } }[] }} Input */
/** @typedef {{ plan: Plan, checks: { name: string, ok: boolean, detail: string }[], status: string, notes: string[] }} Shape2 */
/** @typedef {{ data: AskData | ReadJsonOut, usage: { inputTokens: number, outputTokens: number, cacheReadTokens: number }, model: string, servedBy: string, provider: string, askedOf: string, contract?: string }} Shape3 */
/** @typedef {{ date?: string, amount?: number, principal?: number, interest?: number, interestSavedAbout?: number, monthsSooner?: number, note?: string, grade?: string, kind?: string, side?: string, winPct?: number, n?: number, peak?: string, peakAt?: string, booked?: string, bookedAt?: string }} SectionRow */
/** @typedef {{ name?: string, price?: number, awayPct?: undefined, id?: string, title?: string, onThisStock?: number, ever?: number, outcome?: string, trades?: number, symbol?: string, side?: string, day?: string, wins?: number, days?: number, net?: string, perTrade?: string, winPct?: number, t?: number | null, key?: string, winRate?: number, avg?: string, left?: string }} SectionRow2 */
/** @typedef {{ value?: number, label?: string, called?: number, right?: number, available?: boolean, price?: number, resistances?: Horizon[], supports?: Horizon[], atr?: number, trades?: number, wins?: number, days?: number, net?: string, perTrade?: string, winPct?: number }} Section */
/** @typedef {{ symbol: string, habit: string, times: string, fix: string }} RepeatingRow */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof markAll>>["answer"]> & { best?: unknown[], repeating?: RepeatingRow[] }} MarkAllAnswer */
/** @typedef {{ last?: number, high?: number, low?: number, vwap?: number, upperCircuit?: number, lowerCircuit?: number, entry?: number, atrPct?: number, supports?: { price: number }[], resistances?: { price: number }[] }} Kept */
