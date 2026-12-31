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

const num = (x) => typeof x === "number" && Number.isFinite(x);
const r2 = (x) => (num(x) ? Math.round(x * 100) / 100 : null);
const VERSION = "callcard-v1";
const IST = 5.5 * 3600 * 1000;
const { istDate, istMin } = require("./istclock");

/** What the bench said about one row id: { proven, verdict, why, hitPct }. */
function benchSays(bench, id, { daily = false, set = "daily" } = {}) {
  if (!bench) return { proven: false, verdict: "not measured yet", why: "The bench has not run yet; it runs once a day outside market hours." };
  const rows = daily ? (bench[set] && bench[set].rows) || [] : bench.rows || [];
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
function learnedFrom(bench, set) {
  const rec = bench && bench[set];
  if (!rec || !rec.available) return "";
  if (set === "trend") return rec.window ? `the last ${rec.window.label} of daily bars at each refit` : "all of the saved long daily history";
  if (rec.source && rec.source.from) return `daily bars from ${rec.source.from}${rec.source.id && /\+500$/.test(rec.source.id) ? " (with more NIFTY 500 stocks)" : ""}`;
  return rec.from ? `the year of daily bars from ${rec.from}` : "";
}

/** The least reward-to-risk worth a trade: below it the card says "watch only" (the direction may still be right). */
const MIN_RR = 1.5;
function worth(targets) {
  const best = Math.max(0, ...(targets || []).map((t) => (num(t.rr) ? t.rr : 0)));
  return best >= MIN_RR
    ? { tradeable: true, tradeNote: `A target pays ${best} times the risk.` }
    : { tradeable: false, tradeNote: `Watch only: the best target pays ${best} times the risk (needs ${MIN_RR}).` };
}

const side = (pUp) => (pUp >= 0.55 ? "up" : pUp <= 0.45 ? "down" : null);
const word = (t) => (t > 0 ? "up" : t < 0 ? "down" : "mixed");

/** Today (intraday): the latest edge set-up of this session, or the state of the market with no set-up. */
function intraday(raw, bench, now = 0) {
  const X = TE.readings(raw); // once: a year of 5-minute bars was read twice for one card
  const snap = TE.snapshot(null, { X });
  if (!snap) return null;
  const bars = X.b; // the signals' indices are into the cleaned, sorted bars
  const today = istDate(bars[bars.length - 1].t);
  const sigs = TE.signals(null, { X }).filter((s) => istDate(bars[s.i].t) === today);
  // 31 Dec 2026: a set-up on a bar still forming can come and go within its five minutes: it counts once the bar has closed
  const end = bars.length - 1;
  if (now && bars[end].t + 300000 > now) while (sigs.length && sigs[sigs.length - 1].i === end) sigs.pop();
  let last = sigs[sigs.length - 1] || null;
  // taken at the next bar's open, or, when it fired on the newest bar, at that bar's close: its own open lies before the break
  const entry = last ? (last.i < end ? bars[last.i + 1].o : bars[last.i].c) : null;
  if (last && (entry - last.stop) * (last.side === "long" ? 1 : -1) <= 0) last = null; // already through its stop: no set-up any more
  const atr = snap.atr || 0;
  const minsLeft = Math.max(0, exitMinFor(today) - istMin(bars[bars.length - 1].t));
  const spread = atr * Math.sqrt(Math.max(1, minsLeft / 5)) * 0.8; // 5-minute ATR ≈ 1.25 σ, so σ ≈ 0.8 ATR per bar
  const p = snap.price;
  const reasons = [];
  reasons.push(`Market state: ${snap.regime === "trend" ? "trending" : snap.regime === "range" ? "ranging" : "mixed"}, ${snap.volatility} volatility.`);
  reasons.push(`Daily trend ${word(snap.trends.daily)}, intraday ${word(snap.trends.intraday)}, swing structure ${word(snap.trends.structure)}${snap.confluence ? " — all three agree" : ""}.`);
  if (num(snap.vwap)) reasons.push(`Price is ${p >= snap.vwap ? "above" : "below"} the session VWAP (${r2(snap.vwap)}).`);
  if (snap.profile) reasons.push(`Yesterday's value area ${snap.profile.val}–${snap.profile.vah}, point of control ${snap.profile.poc}.`);
  const near = (snap.zones || []).filter((z) => Math.abs((z.lo + z.hi) / 2 - p) <= 3 * atr);
  if (near.length) reasons.push(`Nearby ${near.map((z) => `${z.kind} zone ${z.lo}–${z.hi}`).join(", ")}.`);
  const base = { id: "intraday", h: 0, name: "Rest of today", layer: TE.VERSION, from: p, range68: minsLeft ? { low: r2(p - spread), high: r2(p + spread) } : null, range90: minsLeft ? { low: r2(p - 1.645 * spread), high: r2(p + 1.645 * spread) } : null };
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
    probabilityNote: said.proven ? "The share of this set-up's trades that reached the target on the bench's held-out sessions." : "No probability: this set-up has not passed the bench.",
    // the zone reaches back towards the stop by a quarter ATR, never more than half-way to it
    entry: { low: r2(Math.min(entry, entry - dir * Math.min(0.25 * atr, 0.5 * risk))), high: r2(Math.max(entry, entry - dir * Math.min(0.25 * atr, 0.5 * risk))) },
    stop: r2(last.stop),
    invalidation: r2(last.stop),
    targets: [
      { price: r2(entry + dir * risk), rr: 1 },
      { price: r2(entry + dir * risk * (last.rr || 2)), rr: r2(last.rr || 2) },
    ],
    ...worth([{ rr: 1 }, { rr: r2(last.rr || 2) }]),
    setup: setupName,
    reasons: [`${setupName} at ${new Date(bars[last.i].t + IST).toISOString().slice(11, 16)}.`, ...(last.why || []), ...reasons],
    ...said,
  };
}

/** The next session's ranges made wider about their middle while they hold less than they promise (market/promises.js, 30 Dec 2026). */
function widen(f, by) {
  if (!f || f.h !== 1 || !(by > 1)) return f;
  const out = { ...f };
  for (const k of ["low68", "high68", "low90", "high90"]) if (num(f[k]) && num(f.mid)) out[k] = r2(f.mid + (f[k] - f.mid) * by);
  return out;
}

/** Next session, week, month: dailyfc's ranges, with entry, stop and targets read off them. @param tf trend-v1's forecasts now, or null */
function daily(bars, bench, tf = null, wider = 1) {
  const model = bench && bench.daily && bench.daily.model;
  if (!model) return [];
  const days = DF.dailyOf(bars);
  const fc1 = DF.forecastNow(days, model) || [];
  // daily-v2 (4 Dec 2026) takes a horizon only where the bench says it leads v1 there; otherwise v1 keeps it
  const m2 = bench.daily2 && bench.daily2.model;
  const fc2 = m2 ? DF2.forecastNow(days, m2) || [] : [];
  const leads = (id) => Boolean(((bench.daily2 && bench.daily2.rows) || []).find((r) => r.id === `daily2:${id}` && r.leads));
  // trend-v1 (4 Dec 2026) takes a horizon only where the bench says it leads there (it beat the usual drift, daily-v1 and
  // daily-v2 on the same unseen forecasts of the long daily history); otherwise the choice below is exactly as before
  const tLeads = (id) => Boolean(((bench.trend && bench.trend.rows) || []).find((r) => r.id === `trend:${id}` && r.leads));
  return fc1.map((f1) => {
    const v3 = tf && tLeads(f1.id) ? (tf.horizons || []).find((x) => x.id === f1.id) || null : null;
    const v2 = !v3 && leads(f1.id) ? fc2.find((x) => x.id === f1.id) : null;
    const f = widen(v3 || v2 || f1, wider);
    const dir = side(f.pUp);
    const said = v3 ? benchSays(bench, `trend:${f.id}`, { daily: true, set: "trend" }) : v2 ? benchSays(bench, `daily2:${f.id}`, { daily: true, set: "daily2" }) : benchSays(bench, `daily:${f.id}`, { daily: true });
    const lead = v3 || v2;
    const pushes = lead && lead.pushes && lead.pushes.length ? [`What moved the forecast most: ${lead.pushes.map((p) => `${p.name} (${p.push > 0 ? "up" : "down"})`).join(", ")}.`] : [];
    const reasons = [`Regime: ${f.regime.replace("·", ", ")} volatility.`, `The model's lean: ${Math.round(f.pUp * 100)}% chance of a rise over ${f.name.toLowerCase()}.`, ...pushes, said.why];
    const out = { id: f.id, h: f.h, name: f.name, layer: v3 ? TF.VERSION : v2 ? DF2.VERSION : DF.VERSION, from: f.from, mid: f.mid, range68: { low: f.low68, high: f.high68 }, range90: { low: f.low90, high: f.high90 }, pUp: f.pUp, direction: dir, ...said };
    // 8 Dec 2026: which history the model in use learned from (the bench picks the window that measured best; see bench.js)
    out.learnedFrom = learnedFrom(bench, v3 ? "trend" : v2 ? "daily2" : "daily");
    out.probability = dir ? r2(dir === "up" ? f.pUp : 1 - f.pUp) : null;
    out.probabilityNote = v3 ? "From the trend layer's record on sessions it was never fitted on, against the usual drift." : said.proven ? "From the model's held-out record against a random walk." : "The model's own estimate; the layer has not beaten a random walk on this horizon yet.";
    if (!dir) return { ...out, entry: null, stop: null, invalidation: null, targets: [], tradeable: false, tradeNote: "No clear lean.", reasons: ["No clear lean: the chance of a rise is close to even.", ...reasons] };
    const up = dir === "up";
    const entryEdge = up ? f.from - 0.5 * (f.from - f.low68) : f.from + 0.5 * (f.high68 - f.from);
    const entry = { low: r2(Math.min(f.from, entryEdge)), high: r2(Math.max(f.from, entryEdge)) };
    // the stop (4 Dec 2026): the recent swing low (high for a fall) just beyond it, when that lies between the 90% edge and
    // the entry zone — a level the market itself made, and a tighter risk; otherwise the 90% edge
    const edge90 = up ? f.low90 : f.high90;
    const look = days.slice(-Math.max(3, Math.min(10, f.h + 2)));
    const swing = up ? Math.min(...look.map((d) => d.l)) * 0.998 : Math.max(...look.map((d) => d.h)) * 1.002;
    const structural = up ? swing > edge90 && swing < entry.low : swing < edge90 && swing > entry.high;
    const stop = r2(structural ? swing : edge90);
    const ref = (entry.low + entry.high) / 2;
    const rr = (t) => r2(Math.abs(t - ref) / Math.max(1e-9, Math.abs(ref - stop)));
    const t1 = up ? f.high68 : f.low68;
    const t2 = up ? f.high90 : f.low90;
    const targets = [{ price: t1, rr: rr(t1) }, { price: t2, rr: rr(t2) }];
    const stopWhy = structural ? `A close ${up ? "below" : "above"} ${stop} (just beyond the recent swing ${up ? "low" : "high"} of ${look.length} sessions) says the idea was wrong.` : `A close ${up ? "below" : "above"} ${stop} (the 90% edge) says the idea was wrong.`;
    const w = worth(targets);
    return { ...out, entry, stop, stopFrom: structural ? "swing" : "range", invalidation: stop, targets, ...w, reasons: [stopWhy, ...(w.tradeable ? [] : [w.tradeNote]), ...reasons] };
  });
}

/** The trend block: the plain rule's state now, the layer's outlook a month and two months ahead, the warning, the market. */
function trendBlock(tf, bench, hasLong) {
  const rep = bench && bench.trend;
  if (!tf) {
    const reason = !rep ? "Not measured yet: the bench runs once a day outside market hours." : !rep.available ? rep.reason || "The trend layer has not been measured yet." : hasLong ? "Too little daily history for this stock yet (the trend readings need about a year)." : "This stock's long daily history could not be read just now.";
    return { available: false, layer: TF.VERSION, reason };
  }
  const ahead = (tf.horizons || [])
    .filter((f) => f.h >= 21)
    .map((f) => {
      const dir = side(f.pUp);
      const said = benchSays(bench, `trend:${f.id}`, { daily: true, set: "trend" });
      return { id: f.id, h: f.h, name: f.name, from: f.from, mid: f.mid, pUp: f.pUp, direction: dir, probability: dir ? r2(dir === "up" ? f.pUp : 1 - f.pUp) : null, range68: { low: f.low68, high: f.high68 }, range90: { low: f.low90, high: f.high90 }, pushes: f.pushes || [], ...said };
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
 */
function compose({ symbol, bars, days = null, bench = null, now = Date.now(), wider = 1 }) {
  const ok = (bars || []).filter((b) => b && num(b.t) && num(b.c));
  if (ok.length < 80) return { symbol, version: VERSION, available: false, reason: "Too little price history for this stock yet.", horizons: [] };
  // trend-v1 reads the long daily bars; a fault there never costs the card
  let tf = null;
  try {
    tf = days && bench && bench.trend && bench.trend.available && bench.trend.model ? TF.forecastNow(days, bench.trend.model) : null;
  } catch (_) {
    tf = null;
  }
  const horizons = [intraday(ok, bench, now), ...daily(ok, bench, tf, wider)].filter(Boolean);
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
    const near = wall && wall.reach ? wall.reach * WALL.touchScale(bench && bench.wall ? bench.wall.model : null) : null;
    if (levels && near) for (const z of [...(levels.resistances || []), ...(levels.supports || [])]) z.touchPct = WALL.touchPct(wall.from, z.price, near);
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
