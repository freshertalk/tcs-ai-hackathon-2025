"use strict";
// The call card (4 December 2026): one plain answer per stock and horizon, composed from the NEW layers (traderedge "edge-v1"
// for today, dailyfc "daily-v1" for the next day, week and month) and labelled with what the bench measured for each. It adds
// a view; it replaces nothing — the Desk's forecaster, evidence desk, consensus, early calls and every other engine keep
// running and showing exactly as before.
//
// Every horizon carries the same fields:
//   direction    "up" | "down" | null (no clear lean)          probability   the chance of the stated direction, or null when
//   range68/90   the price range at 68% and 90%                              nothing measured supports a number
//   entry        a zone { low, high }                           stop / invalidation   the level that says the idea was wrong
//   targets      [{ price, rr }]                                reasons       short sentences, the strongest first
//   proven       true only when the bench's verdict for this layer and horizon is a pass on the held-out sessions
//   layer        the version of the layer that made it
//
// LEVELS (4 Dec 2026): the card also carries the level map (market/levelmap.js: supports and resistances around the price,
// each with what the bench measured for it against its mirror price) and the day's likely high and low (market/rangefc.js).
// Both are views beside the horizons; neither changes a horizon's entry, stop or target.
//
// TREND (4 Dec 2026): with the stock's long daily bars, the card also carries the trend block (market/trendfc.js, "trend-v1"):
// the trend as it stands, how long it has stood, the outlook a month and two months ahead, the change-of-behaviour warning
// and the market's state. trend-v1 takes the next session, week or month ONLY where the bench says it leads there; otherwise
// daily-v2 or daily-v1 keeps the horizon exactly as before.
//
// It never places an order and never calls the AI.

const { exitMinFor } = require("./session");
const TE = require("./traderedge");
const DF = require("./dailyfc");
const DF2 = require("./dailyfc2");
const LM = require("./levelmap");
const RF = require("./rangefc");
const WALL = require("./wall");
const TF = require("./trendfc");
const AH = require("./aheadrange");
const H = require("./horizon");
const PACE = require("./pace");
const { onBand, bandTick } = require("./ticks"); // 2 Jan 2027: what an order is made of stands on the price step; 2,487.37 was refused
/** An entry zone, its ends on the step just outside it. */
const zone = (/** @type {number} */ a, /** @type {number} */ b) => {
  const low = Math.min(a, b);
  const high = Math.max(a, b);
  return { low: r2(Math.floor(low / bandTick(low) + 1e-6) * bandTick(low)), high: r2(Math.ceil(high / bandTick(high) - 1e-6) * bandTick(high)) };
};

const { num, r2 } = require("../figures");
const VERSION = "callcard-v1";
const IST = 5.5 * 3600 * 1000;
const { istDate, istMin } = require("./istclock");

/**
 * What the bench said about one row id: { proven, verdict, why, hitPct }.
 * @returns {BenchSaysResult}
 */
function benchSays(/** @type {Bench | null} */ bench, /** @type {string} */ id, /** @type {{ daily?: boolean, set?: string }} */ { daily = false, set = "daily" } = {}) {
  if (!bench) return { proven: false, verdict: "not measured yet", why: "The bench has not run yet; it runs once a day outside market hours." };
  const sets = /** @type {Record<string, { rows?: unknown[] } | undefined>} */ (/** @type {unknown} */ (bench));
  const rows = /** @type {BenchRow[]} */ (/** @type {unknown} */ (daily ? (sets[set] && sets[set].rows) || [] : bench.rows || []));
  const r = rows.find((x) => x.id === id);
  if (!r) return { proven: false, verdict: "not measured yet", why: "Not in the latest bench run." };
  // proven = the plain verdict AND the stricter reading that counts how many engines were tried at once (4 Dec 2026);
  // a record from before the stricter reading existed has no `strict` and is read by its plain verdict
  const strictOk = !r.strict || r.strict.pass;
  const why = r.strict && !r.strict.pass && r.strict.why && /luck/.test(r.strict.why) ? `${r.why || ""} ${r.strict.why}`.trim() : r.why || "";
  if (daily) return { proven: r.verdict === (set === "trend" ? TF.BEATS : "beats the random walk") && strictOk, verdict: r.verdict, why, hitPct: r.model ? r.model.hitPct : null };
  return { proven: r.verdict === "passes the bench" && strictOk, verdict: r.verdict, why, hitPct: r.latest ? r.latest.hitPct : null };
}

/** In words, the history a published daily layer learned from: "" when the bench record does not say. */
function learnedFrom(/** @type {Bench} */ bench, /** @type {string} */ set) {
  const rec = bench && /** @type {Record<string, Rec | undefined>} */ (/** @type {unknown} */ (bench))[set];
  if (!rec || !rec.available) return "";
  if (set === "trend") return rec.window ? `the last ${rec.window.label} of daily bars at each refit` : "all of the saved long daily history";
  if (rec.source && rec.source.from) return `daily bars from ${rec.source.from}${rec.source.id && /\+500$/.test(rec.source.id) ? " (with more NIFTY 500 stocks)" : ""}`;
  return rec.from ? `the year of daily bars from ${rec.from}` : "";
}

/** The least reward-to-risk worth a trade: below it the card says "watch only" (the direction may still be right). */
const MIN_RR = 1.5;
function worth(/** @type {{ price?: number, rr: number }[]} */ targets) {
  const best = Math.max(0, ...(targets || []).map((t) => (num(t.rr) ? t.rr : 0)));
  return best >= MIN_RR
    ? { tradeable: true, tradeNote: `A target pays ${best} times the risk.` }
    : { tradeable: false, tradeNote: `Watch only: the best target pays ${best} times the risk (needs ${MIN_RR}).` };
}

const side = (/** @type {number} */ pUp) => (pUp >= 0.55 ? "up" : pUp <= 0.45 ? "down" : null);
const word = (/** @type {number} */ t) => (t > 0 ? "up" : t < 0 ? "down" : "mixed");

const USUAL_DAYS = 40; // as the forecaster's own profile

/** How far the price may stand at the square-off from here, [68%, 90%] in %, from the stock's usual 5-minute move and today's pace; or null. */
function toExit(/** @type {Bar[]} */ bars, /** @type {string} */ today, /** @type {number} */ now) {
  /** @type {Map<string, Bar[]>} */ const days = new Map();
  for (const b of bars.slice(-(USUAL_DAYS + 1) * H.SESSION_BARS)) {
    const d = istDate(b.t);
    const list = days.get(d);
    if (list) list.push(b);
    else days.set(d, [b]);
  }
  const mine = H.cleanBars(days.get(today) || []).filter((b) => !now || b.t + H.BAR <= now); // finished bars only
  days.delete(today);
  const usual = mine.length ? H.buildProfile([...days]) : null;
  if (!usual) return null;
  const read = PACE.reader(usual.sigma);
  /** @type {import("./pace").Pace | null} */ let pace = null;
  mine.forEach((b, i) => (pace = read(b.c / (i ? mine[i - 1].c : b.o) - 1, b.s)));
  return AH.exitPct({ sigmaPct: usual.sigma * 100, slot: mine[mine.length - 1].s, pace });
}

/**
 * Today (intraday): the latest edge set-up of this session, or the state of the market with no set-up.
 * @returns {IntradayResult | null}
 */
function intraday(/** @type {Bar[]} */ raw, /** @type {Bench | null} */ bench, /** @type {number} */ now = 0) {
  const X = TE.readings(raw); // once: a year of 5-minute bars was read twice for one card
  const snap = TE.snapshot(null, { X });
  if (!snap) return null;
  const bars = X.b; // the signals' indices are into the cleaned, sorted bars
  const today = istDate(bars[bars.length - 1].t);
  const sigs = TE.signals(null, { X }).filter((/** @type {Shape} */ s) => istDate(bars[s.i].t) === today);
  // 31 Dec 2026: a set-up on a bar still forming can come and go within its five minutes: it counts once the bar has closed
  const end = bars.length - 1;
  if (now && bars[end].t + 300000 > now) while (sigs.length && sigs[sigs.length - 1].i === end) sigs.pop();
  /** @type {(typeof sigs)[number] | null} */
  let last = sigs[sigs.length - 1] || null;
  // taken at the next bar's open, or, when it fired on the newest bar, at that bar's close: its own open lies before the break
  const entry = /** @type {number} */ (last ? (last.i < end ? bars[last.i + 1].o : bars[last.i].c) : null); // null only with no set-up, and then nothing below reads it
  if (last && (entry - last.stop) * (last.side === "long" ? 1 : -1) <= 0) last = null; // already through its stop: no set-up any more
  const atr = snap.atr || 0;
  const minsLeft = Math.max(0, exitMinFor(today) - istMin(bars[bars.length - 1].t));
  // 2 January 2027: the range to the square-off is the measured one (market/aheadrange.js); the ATR's stands in for a stock too new for it
  const far = minsLeft ? toExit(bars, today, now) : null;
  const spread = atr * Math.sqrt(Math.max(1, minsLeft / 5)) * 0.8; // 5-minute ATR ≈ 1.25 σ, so σ ≈ 0.8 ATR per bar
  const [s68, s90] = far ? far.map((x) => (x / 100) * snap.price) : [spread, 1.645 * spread];
  const p = snap.price;
  /** @type {string[]} */ const reasons = [];
  reasons.push(`Market state: ${snap.regime === "trend" ? "trending" : snap.regime === "range" ? "ranging" : "mixed"}, ${snap.volatility} volatility.`);
  reasons.push(`Daily trend ${word(snap.trends.daily)}, intraday ${word(snap.trends.intraday)}, swing structure ${word(snap.trends.structure)}${snap.confluence ? " — all three agree" : ""}.`);
  if (num(snap.vwap)) reasons.push(`Price is ${p >= snap.vwap ? "above" : "below"} the session VWAP (${r2(snap.vwap)}).`);
  if (snap.profile) reasons.push(`Yesterday's value area ${snap.profile.val}–${snap.profile.vah}, point of control ${snap.profile.poc}.`);
  const near = (snap.zones || []).filter((/** @type {SnapshotZone} */ z) => Math.abs((z.lo + z.hi) / 2 - p) <= 3 * atr);
  if (near.length) reasons.push(`Nearby ${near.map((/** @type {SnapshotZone} */ z) => `${z.kind} zone ${z.lo}–${z.hi}`).join(", ")}.`);
  const base = { id: "intraday", h: 0, name: "Rest of today", layer: TE.VERSION, from: p, range68: minsLeft ? { low: r2(p - s68), high: r2(p + s68) } : null, range90: minsLeft ? { low: r2(p - s90), high: r2(p + s90) } : null };
  if (!last || bars.length - 1 - last.i > 12) {
    return { ...base, direction: snap.confluence ? (snap.confluence > 0 ? "up" : "down") : null, probability: null, entry: null, stop: null, invalidation: null, targets: [], tradeable: false, tradeNote: "No set-up.", setup: null, reasons: [last ? "No set-up in the last hour." : "No set-up today yet: the layer waits for one rather than guessing.", ...reasons], ...benchSays(bench, "edge:all"), probabilityNote: "No probability: nothing measured supports one without a set-up." };
  }
  const risk = Math.abs(entry - last.stop) || atr;
  const dir = last.side === "long" ? 1 : -1;
  const said = benchSays(bench, `edge:${last.id}`);
  const setupName = TE.SETUPS[last.id] || last.id;
  return {
    ...base,
    direction: dir > 0 ? "up" : "down",
    probability: said.proven && num(said.hitPct) ? r2(said.hitPct / 100) : null,
    probabilityNote: said.proven ? "The share of this set-up's trades that ended in profit after charges on the bench's held-out sessions." : "No probability: this set-up has not passed the bench.",
    // the zone reaches back towards the stop by a quarter ATR, never more than half-way to it
    entry: zone(entry, entry - dir * Math.min(0.25 * atr, 0.5 * risk)),
    stop: onBand(last.stop),
    invalidation: onBand(last.stop),
    targets: [
      { price: onBand(entry + dir * risk), rr: 1 },
      { price: onBand(entry + dir * risk * (last.rr || 2)), rr: r2(last.rr || 2) },
    ],
    ...worth([{ rr: 1 }, { rr: r2(last.rr || 2) }]),
    setup: setupName,
    reasons: [`${setupName} at ${new Date(bars[last.i].t + IST).toISOString().slice(11, 16)}.`, ...(last.why || []), ...reasons],
    ...said,
  };
}

/** The next session's ranges made wider about their middle while they hold less than they promise (market/promises.js, 30 Dec 2026). */
function widen(/** @type {ForecastNowRow} */ f, /** @type {number} */ by) {
  return f && f.h === 1 ? spread(f, by) : f;
}

/** A forecast's ranges `by` times as wide about their middle. */
function spread(/** @type {ForecastNowRow} */ f, /** @type {number} */ by) {
  if (!f || !(by > 1)) return f;
  const out = { ...f };
  const at = /** @type {Record<string, number>} */ (/** @type {unknown} */ (f));
  const to = /** @type {Record<string, number | null>} */ (/** @type {unknown} */ (out));
  for (const k of ["low68", "high68", "low90", "high90"]) if (num(at[k]) && num(f.mid)) to[k] = r2(f.mid + (at[k] - f.mid) * by);
  return out;
}

const INTRADAY = 0.75; // of a day's variance, close to close: the rest comes overnight

/** How much of a day's variance is still to come in the session the last bar belongs to: 0 once it has closed. */
function leftOfDay(/** @type {Bar[]} */ bars, /** @type {number} */ now) {
  const last = bars[bars.length - 1].t;
  const min = Math.floor(((now + 19800000) % 86400000) / 60000);
  if (istDate(last) !== istDate(now) || min >= 930) return 0;
  return INTRADAY * WALL.paceAt(min) ** 2;
}

/** Next session, week, month: dailyfc's ranges, with entry, stop and targets read off them. @param tf trend-v1's forecasts now, or null */
function daily(/** @type {Bar[]} */ bars, /** @type {Bench | null} */ bench, /** @type {ForecastNowOut | null} */ tf = null, /** @type {number} */ wider = 1, /** @type {number} */ left = 0) {
  const model = bench && bench.daily && bench.daily.model;
  if (!model) return [];
  const days = DF.dailyOf(bars);
  const fc1 = DF.forecastNow(days, model) || [];
  // daily-v2 (4 Dec 2026) takes a horizon only where the bench says it leads v1 there; otherwise v1 keeps it
  const m2 = bench.daily2 && bench.daily2.model;
  const fc2 = m2 ? DF2.forecastNow(days, m2) || [] : [];
  const leads = (/** @type {string} */ id) => Boolean(((bench.daily2 && bench.daily2.rows) || []).find((r) => r.id === `daily2:${id}` && r.leads));
  // trend-v1 (4 Dec 2026) takes a horizon only where the bench says it leads there (it beat the usual drift, daily-v1 and
  // daily-v2 on the same unseen forecasts of the long daily history); otherwise the choice below is exactly as before
  const tLeads = (/** @type {string} */ id) => Boolean(((bench.trend && bench.trend.rows) || []).find((r) => r.id === `trend:${id}` && r.leads));
  // 1 Jan 2027: these ranges run from one close to a later one. In the session's hours the day's last price stands for its close, and
  // what is left of the day comes on top: opened at 9:30, the "68%" range of the next session held 54 times in 100
  const more = (/** @type {number} */ h) => (left > 0 ? Math.sqrt((h + left) / h) : 1);
  return fc1.map((f1) => {
    const v3 = tf && tLeads(f1.id) ? (/** @type {ForecastNowRow[]} */ (/** @type {unknown} */ (tf.horizons || []))).find((x) => x.id === f1.id) || null : null;
    const v2 = !v3 && leads(f1.id) ? fc2.find((x) => x.id === f1.id) : null;
    const f = spread(widen(v3 || v2 || f1, wider), more(f1.h));
    const dir = side(f.pUp);
    const said = v3 ? benchSays(bench, `trend:${f.id}`, { daily: true, set: "trend" }) : v2 ? benchSays(bench, `daily2:${f.id}`, { daily: true, set: "daily2" }) : benchSays(bench, `daily:${f.id}`, { daily: true });
    const lead = v3 || v2;
    const pushes = lead && lead.pushes && lead.pushes.length ? [`What moved the forecast most: ${lead.pushes.map((p) => `${p.name} (${p.push > 0 ? "up" : "down"})`).join(", ")}.`] : [];
    const reasons = [`Regime: ${f.regime.replace("·", ", ")} volatility.`, `The model's lean: ${Math.round(f.pUp * 100)}% chance of a rise over ${f.name.toLowerCase()}.`, ...pushes, said.why];
    const out = /** @type {IntradayResult} */ ({ id: f.id, h: f.h, name: f.name, layer: v3 ? TF.VERSION : v2 ? DF2.VERSION : DF.VERSION, from: f.from, mid: f.mid, range68: { low: f.low68, high: f.high68 }, range90: { low: f.low90, high: f.high90 }, pUp: f.pUp, direction: dir, ...said });
    // 8 Dec 2026: which history the model in use learned from (the bench picks the window that measured best; see bench.js)
    out.learnedFrom = learnedFrom(bench, v3 ? "trend" : v2 ? "daily2" : "daily");
    out.probability = dir ? r2(dir === "up" ? f.pUp : 1 - f.pUp) : null;
    out.probabilityNote = v3 ? "From the trend layer's record on sessions it was never fitted on, against the usual drift." : said.proven ? "From the model's held-out record against a random walk." : "The model's own estimate; the layer has not beaten a random walk on this horizon yet.";
    if (!dir) return { ...out, entry: null, stop: null, invalidation: null, targets: [], tradeable: false, tradeNote: "No clear lean.", reasons: ["No clear lean: the chance of a rise is close to even.", ...reasons] };
    const up = dir === "up";
    const entryEdge = up ? f.from - 0.5 * (f.from - f.low68) : f.from + 0.5 * (f.high68 - f.from);
    const entry = zone(f.from, entryEdge);
    // the stop (4 Dec 2026): the recent swing low (high for a fall) just beyond it, when that lies between the 90% edge and
    // the entry zone — a level the market itself made, and a tighter risk; otherwise the 90% edge
    const edge90 = up ? f.low90 : f.high90;
    const look = days.slice(-Math.max(3, Math.min(10, f.h + 2)));
    const swing = up ? Math.min(...look.map((/** @type {Shape2} */ d) => d.l)) * 0.998 : Math.max(...look.map((/** @type {Shape2} */ d) => d.h)) * 1.002;
    const structural = up ? swing > edge90 && swing < entry.low : swing < edge90 && swing > entry.high;
    const stop = onBand(structural ? swing : edge90);
    const ref = (entry.low + entry.high) / 2;
    const rr = (/** @type {number} */ t) => r2(Math.abs(t - ref) / Math.max(1e-9, Math.abs(ref - stop)));
    const t1 = up ? f.high68 : f.low68;
    const t2 = up ? f.high90 : f.low90;
    const targets = [{ price: onBand(t1), rr: rr(t1) }, { price: onBand(t2), rr: rr(t2) }];
    const stopWhy = structural ? `A close ${up ? "below" : "above"} ${stop} (just beyond the recent swing ${up ? "low" : "high"} of ${look.length} sessions) says the idea was wrong.` : `A close ${up ? "below" : "above"} ${stop} (the 90% edge) says the idea was wrong.`;
    const w = worth(targets);
    return { ...out, entry, stop, stopFrom: structural ? "swing" : "range", invalidation: stop, targets, ...w, reasons: [stopWhy, ...(w.tradeable ? [] : [w.tradeNote]), ...reasons] };
  });
}

/**
 * The trend block: the plain rule's state now, the layer's outlook a month and two months ahead, the warning, the market.
 * @returns {TrendBlockResult}
 */
function trendBlock(/** @type {ForecastNowOut | null} */ tf, /** @type {Bench | null} */ bench, /** @type {boolean} */ hasLong) {
  const rep = bench && bench.trend;
  if (!tf) {
    const reason = !rep ? "Not measured yet: the bench runs once a day outside market hours." : !rep.available ? rep.reason || "The trend layer has not been measured yet." : hasLong ? "Too little daily history for this stock yet (the trend readings need about a year)." : "This stock's long daily history could not be read just now.";
    return { available: false, layer: TF.VERSION, reason };
  }
  const ahead = /** @type {ForecastNowRow[]} */ (/** @type {unknown} */ (tf.horizons || []))
    .filter((f) => Number(f.h) >= 21)
    .map((f) => {
      const dir = side(f.pUp);
      const said = benchSays(bench, `trend:${f.id}`, { daily: true, set: "trend" });
      return { id: f.id, h: f.h, name: f.name, from: f.from, mid: f.mid, pUp: f.pUp, direction: dir, probability: dir ? r2(dir === "up" ? f.pUp : 1 - Number(f.pUp)) : null, range68: { low: f.low68, high: f.high68 }, range90: { low: f.low90, high: f.high90 }, pushes: f.pushes || [], ...said };
    });
  const w = rep && rep.warning ? rep.warning : null;
  return {
    available: true,
    layer: TF.VERSION,
    ...tf.trend,
    ahead,
    // what the warning has meant on the bench: how often the trend rule's month call was right with it on, and with it off
    warning: w ? { matters: Boolean(w.matters), onHitPct: w.on ? w.on.hitPct : null, offHitPct: w.off ? w.off.hitPct : null, onCalls: w.on ? w.on.calls : 0 } : null,
    measured: rep ? { from: rep.firstScored || null, to: rep.to || null, sessions: rep.scored || null, stocks: rep.stocks || null } : null,
    asOf: tf.asOf || null,
    note: "The trend as it stands is a plain rule (five well-known trend readings). The outlook is the trend layer's forecast; it counts only where the bench has proven it.",
  };
}

/**
 * The card for one stock. @param bars 5-minute bars, oldest first (whole sessions plus today's so far)
 * @param days  the stock's long daily bars, oldest first (the last one may be today's so far), or null
 * @param bench the saved bench record (or null)
 * @returns {ComposeResult}
 */
function compose(/** @type {{ symbol: string, bars: Bar[], days?: Shape2[] | null, bench?: Bench | null, now?: number, wider?: number }} */ { symbol, bars, days = null, bench = null, now = Date.now(), wider = 1 }) {
  const ok = (bars || []).filter((b) => b && num(b.t) && num(b.c));
  if (ok.length < 80) return { symbol, version: VERSION, available: false, reason: "Too little price history for this stock yet.", horizons: [] };
  // trend-v1 reads the long daily bars; a fault there never costs the card
  let tf = null;
  try {
    tf = days && bench && bench.trend && bench.trend.available && bench.trend.model ? TF.forecastNow(days, bench.trend.model) : null;
  } catch (_) {
    tf = null;
  }
  const horizons = /** @type {(IntradayOut | DailyRow)[]} */ ([intraday(ok, bench, now), ...daily(ok, bench, tf, wider, leftOfDay(ok, now))].filter(Boolean));
  let trend = null;
  try {
    trend = trendBlock(tf, bench, Boolean(days && days.length));
  } catch (_) {
    trend = null;
  }
  // the level map and the day's range: each on its own, so that a fault in one never costs the card
  const today = istDate(now);
  let levels = null;
  let range = null;
  let wall = null;
  try {
    const sessions = LM.sessionsOf(ok);
    try {
      levels = LM.mapNow(null, bench && bench.levels ? bench.levels : null, { today, sessions });
    } catch (_) {
      levels = null;
    }
    range = RF.forecastNow(null, bench && bench.range ? bench.range.model : null, { today, sessions });
    // the 99% range from the price now (28 Dec 2026)
    wall = WALL.wallNow(sessions, bench && bench.wall ? bench.wall.model : null, { today, min: Math.floor(((now + 5.5 * 3600000) % 86400000) / 60000), price: ok[ok.length - 1].c });
    // how likely each level is to be touched before the close, from the same measured table
    const near = wall && wall.reach ? wall.reach * Number(WALL.touchScale(/** @type {Parameters<typeof WALL.touchScale>[0]} */ (/** @type {unknown} */ (bench && bench.wall ? bench.wall.model : null)))) : null;
    if (levels && near) for (const z of [...(levels.resistances || []), ...(levels.supports || [])]) /** @type {{ touchPct?: number | null }} */ (z).touchPct = WALL.touchPct(/** @type {number} */ (/** @type {NonNullable<typeof wall>} */ (wall).from), z.price, near);
  } catch (_) {
    range = null;
  }
  return {
    symbol,
    version: VERSION,
    available: true,
    at: new Date(now).toISOString(),
    price: r2(ok[ok.length - 1].c),
    benchAt: bench ? bench.at || null : null,
    horizons,
    trend,
    levels,
    range,
    wall,
    note: "Measured past, not a promise. Not financial advice. Nothing here places an order.",
  };
}

module.exports = { VERSION, MIN_RR, compose, benchSays, worth, learnedFrom };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./service").MarketService>} MarketService */
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {import("./bench").HolmRowChosen} HolmRowChosen */
/** @typedef {import("./bench").HolmRowDrift} HolmRowDrift */
/** @typedef {import("./bench").HolmRowLin} HolmRowLin */
/** @typedef {import("./bench").HolmRowRule} HolmRowRule */
/** @typedef {import("./bench").HolmRowStrict} HolmRowStrict */
/** @typedef {import("./bench").HolmRowTrees} HolmRowTrees */
/** @typedef {import("./bench").HolmRowV1} HolmRowV1 */
/** @typedef {import("./bench").HolmRowV2} HolmRowV2 */
/** @typedef {import("./bench").HolmRow} HolmRow */
/** @typedef {import("./dailyfc").BenchOut} BenchOut */
/** @typedef {import("./dailyfc").FiguresOut} FiguresOut */
/** @typedef {import("./dailyfc").ForecastNowRow} ForecastNowRow */
/** @typedef {import("./dailyfc2").BenchOut} BenchOut2 */
/** @typedef {import("./levelmap").MapNowOut} MapNowOut */
/** @typedef {import("./levelmap").ReportOut} ReportOut */
/** @typedef {import("./rangefc").ForecastNowOut} ForecastNowOut2 */
/** @typedef {import("./traderedge").SnapshotZone} SnapshotZone */
/** @typedef {import("./trendfc").BenchRules} BenchRules */
/** @typedef {import("./trendfc").BenchWarning} BenchWarning */
/** @typedef {import("./trendfc").ForecastNowOut} ForecastNowOut */
/** @typedef {import("./trendfc").TrendAtChange} TrendAtChange */
/** @typedef {import("./trendfc").TrendAtVote} TrendAtVote */
/** @typedef {import("./wall").WallNowOut} WallNowOut */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof trendBlock>>["warning"]>} TrendBlockWarning */
/** @typedef {NonNullable<ReturnType<typeof compose>>} ComposeOut */
/** @typedef {{ at?: string, rows?: Row[], daily?: BenchOut, daily2?: BenchOut2, levels?: ReportOut, range?: { model: Parameters<typeof RF.forecastNow>[1] }, trend?: Trend, available?: boolean, wall?: { model: Parameters<typeof WALL.wallNow>[1] } }} Bench */
/** @typedef {{ id: string, verdict: string, why: string, latest: { hitPct: number } }} Row */
/** @typedef {{ version?: string, available: boolean, sessions?: number, from: string, to?: string, firstScored?: string, scored?: number, folds?: number, stocks?: number, rules?: BenchRules, rows: Row2[], warning?: BenchWarning, model?: Parameters<typeof TF.forecastNow>[1], reason?: string }} Trend */
/** @typedef {{ id?: string, h: number, name: string, model?: FiguresOut, edge: Edge, walk?: FiguresOut, drift?: HolmRowDrift, lin?: HolmRowLin, v1?: HolmRowV1 | null, v2?: HolmRowV2 | null, rule?: HolmRowRule, chosen?: HolmRowChosen, trees?: HolmRowTrees, verdict: string, why?: string, strict?: HolmRowStrict, calibrated?: boolean, leads: boolean, lead?: string }} Row2 */
/** @typedef {{ windows?: number, dHitPct?: number, t?: number, missSkill: number, tMiss?: number }} Edge */
/** @typedef {{ version: string, features: string[], beta: Record<string, number[]>, kind: Record<string, string>, lambda: Record<string, number | null>, base: Record<string, number>, mean: Record<string, number[]>, z: Record<string, number[]>, trees: Record<string, unknown[]>, trainedTo: string, market: MarketService, xs: Xs }} Model */
/** @typedef {{ date: string, stocks: number, m12: number[], m1: number[], vol: number[], hi: number[] }} Xs */
/** @typedef {{ i: number, side: string, stop: number, rr: number, key: string, id: string, tag: string, why: string[] }} Shape */
/** @typedef {{ date: string, o: number, h: number, l: number, c: number, v: number, t?: number, last?: number }} Shape2 */
/** @typedef {{ proven: boolean | undefined, verdict: string, why: string, hitPct?: number | null }} BenchSaysResult */
/** @typedef {{ id: string, h: number, name: string, layer?: string, from: number, range68: { low: number, high: number } | null, range90: { low: number, high: number } | null, direction: string | null, probability: number | null, entry?: { low: number, high: number } | null, stop?: number | null, invalidation?: number | null, targets?: { price: number, rr: number }[], tradeable?: boolean, tradeNote?: string, setup?: string | null, reasons?: string[], proven: boolean | undefined, verdict: string, why: string, probabilityNote?: string, hitPct?: number | null, mid?: number, pUp?: number, learnedFrom?: string, stopFrom?: string, pushes?: { id: string, name: string, push: number }[] }} IntradayResult */
/** @typedef {{ available: boolean, layer: string, reason?: string, state?: string, agree?: number, of?: number, votes?: TrendAtVote[], age?: number, change?: TrendAtChange, market?: NonNullable<ForecastNowOut["trend"]>["market"], ahead?: IntradayResult[], warning?: Warning | null, measured?: Measured | null, asOf?: string | null, note?: string }} TrendBlockResult */
/** @typedef {{ matters: boolean, onHitPct: number | null, offHitPct: number | null, onCalls: number }} Warning */
/** @typedef {{ from: string | null, to: string | null, sessions: number | null, stocks: number | null }} Measured */
/** @typedef {{ symbol: string, version: string, available: boolean, reason?: string, horizons: (IntradayOut | DailyRow)[], at?: string, price?: number, benchAt?: string | null, trend?: TrendBlockOut | null, levels?: MapNowOut | null, range?: ForecastNowOut2 | null, wall?: WallNowOut | null, note?: string }} ComposeResult */
/** @typedef {NonNullable<ReturnType<typeof intraday>> & { mid?: number, pUp?: number, learnedFrom?: string, stopFrom?: string }} IntradayOut */
/** @typedef {NonNullable<ReturnType<typeof daily>>[number] & { setup?: string | null }} DailyRow */
/** @typedef {NonNullable<ReturnType<typeof trendBlock>>} TrendBlockOut */
/** @typedef {{ available?: boolean, window?: { label: string }, source?: { from?: string, id?: string }, from?: string }} Rec */
/** @typedef {{ id: string, verdict: string, why?: string, strict?: { pass?: boolean, why?: string }, model?: { hitPct: number | null }, latest?: { hitPct: number | null } }} BenchRow */
