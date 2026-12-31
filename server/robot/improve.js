"use strict";
// How the paper robot corrects itself, day by day — arithmetic on its own finished trades.
//
//   MISTAKES   each finished trade is classed by what became of its best moment (engine.js); the bad
//              classes are the robot's mistakes: a winner turned loser, a winner held until it gave part
//              back, a winner closed before the bigger move, a trade that never paid. On top of those the
//              habits of a bucket of trades — an hour, a side, the midday lull, a stock that keeps
//              stopping it out, thin scores, trades against the market — are found when they lose.
//   REGISTER   every mistake with how often, what it cost, when it last happened, whether a correction is
//              in place, and whether it came back after the correction.
//   CORRECT    a mistake points at ONE change to ONE parameter of the rulebook, within its bounds: the stop to
//              break-even sooner, the give-back exit tighter, more booked at the first target, a higher score, an
//              hour switched off, a side held to a higher bar. 30 Dec 2026: what the change is worth is then measured
//              on the trades it touches (trial.js), and it is proposed only over 20 of them in 8 sessions with a gain
//              of twice its error, by whole sessions. (It used to take three trades.) Two a day at most.
//   TRIAL      a proposed change is not in use yet: it is measured again on the sessions AFTER it was found, and goes
//              into the rulebook only when it gains there too. If not, it is dropped.
//   CHECK      in use it is measured on: an entry rule on the trades it keeps out, which the robot goes on following
//              without taking them, an exit rule on its trades run with and without it. Shown to gain over ten more
//              sessions, it is kept; losing, or not shown in forty, it is undone by itself. Too few trades to judge is
//              never a reason to keep it. A kept one that starts to cost is undone too.
//
// Pure: no AI, no network, no clock. The AI Engine may veto a proposed correction by id after the close
// (robotai.js); it cannot invent one or change a number.

const T = require("./trial");

const { num, r2 } = require("../figures");
const sum = (/** @type {(number | Shape)[]} */ xs, /** @type {(x: number) => number} */ f) => xs.reduce((a, x) => a + (f(x) || 0), 0);
const avg = (/** @type {number[]} */ xs) => (xs.length ? sum(xs, (x) => x) / xs.length : null);

const WINDOW = 15; // sessions the register calls recent
const COOLDOWN = 5; // sessions before the same part may be corrected again
const MAX_PER_DAY = 2;
const VERSION = 2; // corrections made before 30 Dec 2026 have none: they rest on two to four trades
const LIVE = new Set(["active", "kept"]); // in the rulebook
const rs = (/** @type {number} */ x) => (num(x) ? `₹${Math.abs(Math.round(x)).toLocaleString("en-IN")}` : "—");

const leftOf = (/** @type {Shape} */ t) => Math.max(0, (t.peakPnl || 0) - (t.pnl || 0));
const ranOf = (/** @type {unknown} */ t) => {
  if (!t.after || !t.after.best) return 0;
  const dir = t.side === "long" ? 1 : -1;
  return Math.max(0, dir * (t.after.best.price - t.exitAvg) * t.qty0);
};

/** The classes of mistake the robot counts, each with what it costs and the change it proposes. */
const PATTERNS = [
  { id: "winner-to-loser", title: "A winner turned into a loser", text: "The trade was up and closed at a loss.", match: (/** @type {Shape} */ t) => t.outcome && t.outcome.id === "winner-to-loser", cost: leftOf, side: "hold" },
  { id: "gave-back", title: "A winner held until it gave part back", text: "The trade stayed past its best moment and kept under 60% of it.", match: (/** @type {Shape} */ t) => t.outcome && t.outcome.id === "gave-back", cost: leftOf, side: "hold" },
  { id: "left-early", title: "A winner closed before the bigger move", text: "The price offered a bigger move within 45 minutes of the exit.", match: (/** @type {Shape} */ t) => t.outcome && t.outcome.id === "left-early", cost: ranOf, side: "early" },
  { id: "never-paid", title: "A trade that never paid", text: "The price never moved meaningfully its way: the entry was not confirmed.", match: (/** @type {Shape} */ t) => t.outcome && t.outcome.id === "never-paid", cost: (/** @type {Shape2} */ t) => Math.max(0, -(t.net || 0)), side: "entry" },
];

const datesOf = (/** @type {Shape2[]} */ trades) => [...new Set(trades.map((t) => t.date))].sort();

/** The register: every mistake with its count, cost, last day and the state of its correction. */
function register(/** @type {Shape2[]} */ trades, /** @type {Correction[]} */ corrections = [], /** @type {string[]} */ dates = []) {
  const days = [...new Set([...dates, ...datesOf(trades)])].sort();
  const recent = new Set(days.slice(-WINDOW));
  /** @type {Shape3[]} */ const out = [];
  const make = (/** @type {string} */ id, /** @type {string} */ title, /** @type {string} */ text, /** @type {Shape2[]} */ hits, /** @type {number} */ cost, /** @type {{ avgR?: number }} */ extra = {}) => {
    const last = hits.length ? hits[hits.length - 1] : null;
    const cors = corrections.filter((c) => c.key === id || (c.key && id.startsWith(`${c.key}:`)));
    const trial = cors.find((c) => c.status === "trial") || null;
    const live = cors.filter((c) => LIVE.has(c.status)).sort((a, b) => (a.date < b.date ? 1 : -1))[0] || null;
    const after = live ? hits.filter((h) => h.date > live.date).length : 0;
    const since = last ? days.filter((d) => d > last.date).length : null;
    const recentN = hits.filter((h) => recent.has(h.date)).length;
    let state = "open";
    if (live) state = after >= 3 ? "relapse" : since !== null && since >= COOLDOWN ? "fixed" : "corrected";
    else if (trial) state = "trial";
    else if (cors.some((c) => c.status === "reverted")) state = "reverted";
    else if (recentN === 0) state = "quiet";
    out.push({ id, title, text, count: hits.length, recent: recentN, cost: r2(cost), firstSeen: hits.length ? hits[0].date : null, lastSeen: last ? last.date : null, daysSince: since, state, correction: live || trial ? { id: (live || trial).id, date: (live || trial).date, summary: (live || trial).summary, status: (live || trial).status } : null, after, ...extra });
  };
  for (const p of PATTERNS) {
    const hits = trades.filter(p.match).sort((a, b) => (a.date === b.date ? a.entryAt - b.entryAt : a.date < b.date ? -1 : 1));
    if (hits.length) make(p.id, p.title, p.text, hits, sum(hits, p.cost));
  }
  for (const h of habits(trades)) make(h.id, h.title, h.text, h.hits, sum(h.hits, (t) => Math.max(0, -(t.net || 0))), { avgR: h.avgR });
  return out.sort((/** @type {Shape3} */ a, /** @type {Shape3} */ b) => (b.state === "relapse") - (a.state === "relapse") || (b.recent ? 1 : 0) - (a.recent ? 1 : 0) || (b.cost || 0) - (a.cost || 0));
}

/** The habits of a bucket of trades that lose: an hour, a side, the midday lull, thin scores, a stock, trades against the market. */
function habits(/** @type {Shape2[]} */ trades, /** @type {{ minScore?: number }} */ { minScore = 45 } = {}) {
  const done = trades.filter((t) => num(t.netR));
  /** @type {OutRow[]} */ const out = [];
  const bucket = (/** @type {string} */ id, /** @type {string} */ title, /** @type {string} */ text, /** @type {Shape[]} */ list, /** @type {{ n?: number, bad?: number }} */ { n = 4, bad = -0.25 } = {}) => {
    const a = avg(list.map((t) => t.netR));
    if (list.length >= n && a !== null && a <= bad) out.push({ id, title, text: `${text} ${list.length} trades averaged ${r2(a)}R.`, hits: list.slice().sort((x, y) => (x.date === y.date ? x.entryAt - y.entryAt : x.date < y.date ? -1 : 1)), avgR: r2(a) });
  };
  for (let h = 9; h <= 15; h += 1) bucket(`hour:${h}`, `Trades entered in the ${h > 12 ? h - 12 : h}${h >= 12 ? " PM" : " AM"} hour`, "This hour keeps losing.", done.filter((t) => t.hour === h));
  for (const s of ["long", "short"]) bucket(`side:${s}`, `${s === "long" ? "Longs" : "Shorts"}`, "This side keeps losing.", done.filter((t) => t.side === s), { n: 6, bad: -0.2 });
  bucket("midday", "Trades in the midday lull (11:30–1:30)", "The lull keeps costing.", done.filter((t) => t.midday), { n: 5, bad: -0.2 });
  bucket("thin", "Trades on a thin score", "Barely-enough scores keep losing.", done.filter((t) => t.score < minScore + 10), { n: 6, bad: -0.15 });
  bucket("against-market", "Trades against the market's lean", "Fighting the market keeps losing.", done.filter((t) => num(t.lean) && (t.side === "long" ? t.lean < -20 : t.lean > 20)), { n: 5, bad: -0.2 });
  /** @type {Record<string, Shape[]>} */ const bySym = {};
  for (const t of done) (bySym[t.symbol] = bySym[t.symbol] || []).push(t);
  for (const [sym, list] of Object.entries(bySym)) {
    const stops = list.filter((t) => t.net < 0 && ["stop", "break-even", "trail"].includes(t.why));
    if (stops.length >= 2) out.push({ id: `symbol:${sym}`, title: `${sym} keeps stopping it out`, text: `${stops.length} losing trades in ${sym}.`, hits: stops.sort((x, y) => (x.date === y.date ? x.entryAt - y.entryAt : x.date < y.date ? -1 : 1)), avgR: r2(avg(stops.map((t) => t.netR))) });
  }
  return out;
}

const getPath = (/** @type {Rules} */ rules, /** @type {string} */ p) => p.split(".").reduce((o, k) => (o ? o[k] : undefined), rules);
function setPath(/** @type {Rules} */ rules, /** @type {string} */ p, /** @type {number} */ v) {
  const keys = p.split(".");
  let o = rules;
  for (const k of keys.slice(0, -1)) o = o[k] = { ...(o[k] || {}) };
  o[keys[keys.length - 1]] = v;
}

/** Apply or undo a correction's changes on a copy of the rulebook (an undo only where the value is still the one it set). */
function applyChanges(/** @type {Rules} */ rules, /** @type {Change[]} */ changes) {
  const out = JSON.parse(JSON.stringify(rules));
  for (const c of changes) {
    if (c.op === "add") out.blockHours = [...new Set([...(out.blockHours || []), c.to])];
    else setPath(out, c.param, c.to);
  }
  return out;
}
function revertChanges(/** @type {Rules} */ rules, /** @type {Change[]} */ changes) {
  const out = JSON.parse(JSON.stringify(rules));
  for (const c of changes) {
    if (c.op === "add") out.blockHours = (out.blockHours || []).filter((/** @type {number} */ h) => h !== c.to);
    else if (getPath(out, c.param) === c.to) {
      if (c.from === undefined) {
        const keys = c.param.split(".");
        let o = out;
        for (const k of keys.slice(0, -1)) o = o[k] || {};
        delete o[keys[keys.length - 1]];
      } else setPath(out, c.param, c.from);
    }
  }
  return out;
}

const step = (/** @type {number} */ v, /** @type {number} */ d, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, r2(v + d)));
const clockHour = (/** @type {number} */ h) => `${h > 12 ? h - 12 : h}${h >= 12 ? " PM" : " AM"}`;
const daysIn = (/** @type {string[]} */ dates, /** @type {Shape2[]} */ trades) => [...new Set([...dates, ...datesOf(trades)])].sort();
const signR = (/** @type {number} */ x) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(r2(x) || 0)}R`;
const sizeOf = (/** @type {WeighOut} */ s) => `${s.n} trade${s.n === 1 ? "" : "s"} over ${s.sessions} session${s.sessions === 1 ? "" : "s"}`;

/** The ONE change each mistake of the recent trades points at, not weighed yet: [{ key, touch, title, summary, changes, why, cost }]. */
function ideas(/** @type {Shape2[]} */ recent, /** @type {Rules} */ rules) {
  /** @type {Correction[]} */ const out = [];
  const total = recent.length;
  const hits = (/** @type {string} */ id) => recent.filter(PATTERNS.find((p) => p.id === id).match);
  const cost = (/** @type {string} */ id) => sum(hits(id), PATTERNS.find((p) => p.id === id).cost);
  const hold = hits("winner-to-loser").length + hits("gave-back").length;
  const early = hits("left-early").length;
  const count = (/** @type {string} */ id) => hits(id).length;
  const moved = (/** @type {((string | number)[])[]} */ list) => list.filter(([param, to]) => to !== rules[param]).map(([param, to]) => ({ param, from: rules[param], to }));

  const be = moved([["beR", step(rules.beR, -0.15, 0.5, 1.5)]]);
  if (count("winner-to-loser") && hold >= early && be.length) out.push({ key: "winner-to-loser", touch: "beR", title: "Move the stop to the entry sooner", summary: `Stop to break-even at +${be[0].to}R (was +${rules.beR}R)`, changes: be, why: `${count("winner-to-loser")} of the last ${total} trades were up and closed at a loss (${rs(cost("winner-to-loser"))} of profit gone).`, cost: cost("winner-to-loser") });
  const back = moved([
    ["giveBackPct", step(rules.giveBackPct, -5, 25, 60)],
    ["t1Share", step(rules.t1Share, 10, 25, 75)],
  ]);
  if (count("gave-back") && hold >= early && back.length) out.push({ key: "gave-back", touch: "giveBackPct", title: "Take profit sooner on a winner", summary: back.map((c) => `${c.param === "giveBackPct" ? "Give-back exit" : "Booked at the first target"} ${c.from}% → ${c.to}%`).join("; "), changes: back, why: `${count("gave-back")} of the last ${total} trades stayed past their best moment and gave part of it back (${rs(cost("gave-back"))} left).`, cost: cost("gave-back") });
  const run = moved([
    ["t1Share", step(rules.t1Share, -10, 25, 75)],
    ["trailR", step(rules.trailR, 0.1, 0.4, 1.5)],
  ]);
  if (early > hold && run.length) out.push({ key: "left-early", touch: "t1Share", title: "Let a winner run a little more", summary: run.map((c) => `${c.param === "t1Share" ? "Booked at the first target" : "Trailing distance"} ${c.from}${c.param === "t1Share" ? "%" : "R"} → ${c.to}${c.param === "t1Share" ? "%" : "R"}`).join("; "), changes: run, why: `${early} of the last ${total} trades were closed before a bigger move that came within 45 minutes (${rs(cost("left-early"))} more was on offer).`, cost: cost("left-early") });
  const bar = moved([["minScore", step(rules.minScore, 3, 35, 75)]]);
  const higher = (/** @type {string} */ key, /** @type {string} */ why, /** @type {number} */ c) => bar.length && !out.some((x) => x.touch === "minScore") && out.push({ key, touch: "minScore", title: "Ask for a higher score", summary: `Minimum score ${rules.minScore} → ${bar[0].to}`, changes: bar, why, cost: c });
  if (count("never-paid")) higher("never-paid", `${count("never-paid")} of the last ${total} trades never went meaningfully its way (${rs(cost("never-paid"))} lost): the entries were not confirmed.`, cost("never-paid"));
  for (const h of habits(recent, { minScore: rules.minScore })) {
    const c = sum(h.hits, (t) => Math.max(0, -(t.net || 0)));
    const on = (/** @type {string} */ title, /** @type {string} */ summary, /** @type {Change[]} */ changes) => out.push({ key: h.id, touch: h.id, title, summary, changes, why: h.text, cost: c });
    if (h.id.startsWith("hour:")) {
      const hour = Number(h.id.slice(5));
      if (!(rules.blockHours || []).includes(hour)) on(`Stop entering in the ${clockHour(hour)} hour`, `No entries at ${hour}:00–${hour}:59`, [{ op: "add", param: "blockHours", to: hour }]);
    } else if (h.id.startsWith("side:")) {
      const side = h.id.slice(5);
      const was = (rules.sideBump || {})[side] || 0;
      const to = step(was, 5, 0, 15);
      if (to !== was) on(`Hold ${side}s to a higher bar`, `${side === "long" ? "Longs" : "Shorts"} need ${to} more points of score`, [{ param: `sideBump.${side}`, from: was, to }]);
    } else if (h.id === "midday") {
      const to = step(rules.middayExtra, 5, 0, 25);
      if (to !== rules.middayExtra) on("Ask more of a midday entry", `Midday score bar +${rules.middayExtra} → +${to}`, [{ param: "middayExtra", from: rules.middayExtra, to }]);
    } else if (h.id === "thin") higher(h.id, h.text, c);
    else if (h.id === "against-market" && !rules.requireMarket) on("Stop trading against the market", "Skip trades against the market's lean", [{ param: "requireMarket", from: false, to: true }]);
    // one stock that keeps stopping it out stays in the register and changes nothing: a stock never has the trades to prove a rule
  }
  return out;
}

/**
 * Every change the recent trades point at, each weighed on the trades it touches. The ones with `ok` are proposed.
 * @param trades       finished trades (newest last is not required)
 * @param rules        the rulebook now
 * @param corrections  every correction so far
 * @param today        "YYYY-MM-DD"
 * @param dates        the sessions on record
 * @param barsOf       (trade) → the 5-minute bars of its session, or null (trial.js)
 */
function candidates(/** @type {{ trades: Shape2[], rules: Rules, corrections?: Correction[], dates?: string[], barsOf?: (t: unknown) => unknown }} */ { trades, rules, corrections = [], dates = [], barsOf }) {
  const days = daysIn(dates, trades);
  const win = new Set(days.slice(-T.RULE.window));
  const recent = trades.filter((t) => win.has(t.date) && num(t.netR));
  if (!recent.length) return [];
  const since = (/** @type {string} */ date) => days.filter((d) => d > date).length;
  // one change at a time on a part, and one that failed is not tried again on much the same trades
  const busy = (/** @type {Correction} */ x) => corrections.some((c) => (c.key === x.key || c.touch === x.touch) && (c.status === "trial" || c.status === "active" || ((c.status === "kept" || c.status === "vetoed") && since(c.appliedOn || c.date) < COOLDOWN) || ((c.status === "dropped" || c.status === "reverted") && c.v === VERSION && since(c.checkedAt || c.date) < T.RULE.again)));
  const need = T.RULE.found;
  return ideas(recent, rules)
    .filter((/** @type {Correction} */ x) => !busy(x))
    .map((/** @type {Correction} */ x) => {
      const { rows, blind } = T.effect({ trades: recent, changes: x.changes, from: rules, to: applyChanges(rules, x.changes), barsOf });
      const s = T.weigh(rows, need);
      const kept = T.isExit(x.changes) ? null : recent.filter((t) => T.allows(t, applyChanges(rules, x.changes)));
      const out = kept && recent.filter((t) => T.allows(t, rules) && !kept.includes(t));
      const apart = !kept || (s.gains && T.worseThan(out, kept, need));
      const what = kept ? "keeping those trades out" : "the same trades run again with it";
      const text = !s.enough
        ? blind && !s.n
          ? "Not proven yet: the price history to run these trades again is not there."
          : `Not proven yet: it touches ${sizeOf(s)}; ${need.trades} over ${need.sessions} are needed.`
        : !s.gains
        ? `Not proven: ${what} is worth ${signR(s.avg)} a trade after charges (${sizeOf(s)}), less than twice its margin of error.`
        : !apart
        ? `Not proven: these trades do not lose clearly more than the others (${sizeOf(s)}).`
        : `Measured: ${what} is worth ${signR(s.avg)} a trade after charges, over twice its margin of error (${sizeOf(s)}).`;
      return { ...x, ok: s.gains && apart, evidence: { n: s.n, sessions: s.sessions, avgR: r2(s.avg), of: recent.length }, text };
    });
}

/** The corrections to put on trial today: the weighed changes that are proven so far, dearest mistake first. */
function propose(/** @type {{ weighed: Candidate[], today: string }} */ input) {
  const { today } = input;
  return (input.weighed || candidates(input))
    .filter((x) => x.ok)
    .sort((a, b) => (b.cost || 0) - (a.cost || 0))
    .slice(0, MAX_PER_DAY)
    .map(({ ok, text, ...p }, i) => ({ ...p, v: VERSION, date: today, status: "proposed", why: `${p.why} ${text}`, id: `c:${today}:${p.key}:${i}` }));
}

/**
 * Look at every correction again with the sessions since it was found, or since it went into the rulebook.
 * @param rules the rulebook now
 * Returns { corrections (updated copies), starts: [passed the trial: put them in], reverts: [to be taken out, newest first] }
 */
function evaluate(/** @type {{ corrections: Correction[], trades: Shape2[], today: string, dates?: string[], rules: Rules, barsOf: (t: unknown) => unknown }} */ { corrections, trades, today, dates = [], rules, barsOf }) {
  const days = daysIn(dates, trades).filter((d) => d <= today);
  /** @type {Correction[]} */ const starts = [];
  /** @type {Correction[]} */ const reverts = [];
  const end = (/** @type {Correction} */ c, /** @type {string} */ status, /** @type {Shape4} */ s, /** @type {string} */ text) => {
    const u = { ...c, status, checkedAt: today, result: { n: s.n, sessions: s.sessions, avgR: r2(s.avg), text } };
    if (status === "reverted") reverts.unshift(u);
    if (status === "active") starts.push(u);
    return u;
  };
  const worth = (/** @type {WeighOut} */ s) => `${signR(s.avg)} a trade after charges, ${sizeOf(s)}`;
  const next = corrections.map((/** @type {Correction} */ c) => {
    if (LIVE.has(c.status) && c.v !== VERSION) return end(c, "reverted", { n: (c.evidence && c.evidence.n) || 0, sessions: 0, avg: null }, "It rested on too few trades: taken out, and it has to be proven like any other.");
    if (c.status === "trial") {
      const at = T.RULE.trial;
      const later = trades.filter((t) => t.date > c.date);
      const s = T.weigh(T.effect({ trades: later, changes: c.changes, from: rules, to: applyChanges(rules, c.changes), barsOf }).rows, at);
      const over = days.filter((d) => d > c.date).length >= at.max;
      if (s.gains) return { ...end(c, "active", s, `Passed its trial on later sessions: ${worth(s)}.`), appliedOn: today, shadow: [] };
      if (over || (s.enough && s.avg <= 0)) return end(c, "dropped", s, s.enough ? `Did not hold on later sessions: ${worth(s)}. Never used.` : `${at.max} sessions gave too few trades to prove it (${sizeOf(s)}). Never used.`);
      return { ...c, result: { n: s.n, sessions: s.sessions, avgR: r2(s.avg), text: `So far on later sessions: ${s.n ? worth(s) : "no trade it touches"}. It is not in use yet; ${at.trades} trades over ${at.sessions} sessions with a gain are needed.` } };
    }
    if (!LIVE.has(c.status)) return c;
    const at = T.RULE.check;
    const from = c.appliedOn || c.date;
    const recent = c.status === "kept" ? days.slice(-T.RULE.again)[0] : "";
    const rowsOf = () => (T.isExit(c.changes) ? T.effect({ trades: trades.filter((t) => t.date > from && t.date >= recent), changes: c.changes, from: revertChanges(rules, c.changes), to: rules, barsOf }).rows : (c.shadow || []).filter((/** @type {ShadowRow} */ x) => x.date > from && x.date >= recent && num(x.netR)).map((/** @type {ShadowRow} */ x) => ({ day: x.date, v: -x.netR })));
    const s = T.weigh(rowsOf(), { ...at, sessions: 5 });
    const since = days.filter((d) => d > from).length;
    if (s.enough && s.avg < 0 && (since >= at.sessions || -s.avg >= s.se)) return end(c, "reverted", s, `It did not help: ${worth(s)}. Taken out.`);
    if (c.status === "active" && since >= at.sessions && s.gains) return end(c, "kept", s, `Still gains in use: ${worth(s)}.`);
    if (c.status === "active" && since >= at.max) return end(c, "reverted", s, `Not shown to help in ${at.max} sessions (${s.n ? worth(s) : "no trade it touched"}). Taken out.`);
    return { ...c, result: { n: s.n, sessions: s.sessions, avgR: r2(s.avg), text: `In use, not proven yet: ${s.n ? worth(s) : "no trade it touched so far"}.` } };
  });
  return { corrections: next, starts, reverts };
}

/** The rulebook without the entry rules a correction put in, and those corrections: what it would still let in is followed on paper. */
function unfiltered(/** @type {Rules} */ rules, /** @type {Correction[]} */ corrections) {
  const mine = corrections.filter((c) => LIVE.has(c.status) && c.v === VERSION && !T.isExit(c.changes));
  return { mine, rules: mine.slice().reverse().reduce((r, c) => revertChanges(r, c.changes), rules) };
}

/** The learning curve: one point per session, with a rolling five-session average of R and of mistakes. */
function progress(/** @type {Shape2[]} */ trades) {
  const dates = datesOf(trades);
  let cum = 0;
  const rows = dates.map((date) => {
    const day = trades.filter((t) => t.date === date);
    const bad = day.filter((t) => t.outcome && t.outcome.tone === "bad").length;
    const net = sum(day, (t) => t.net);
    cum += net;
    return { date, trades: day.length, net: r2(net), cum: r2(cum), winPct: day.length ? Math.round((day.filter((t) => t.net > 0).length / day.length) * 100) : null, avgR: r2(avg(day.filter((t) => num(t.netR)).map((t) => t.netR))), bad, badShare: day.length ? Math.round((bad / day.length) * 100) : null };
  });
  rows.forEach((r, i) => {
    const w = rows.slice(Math.max(0, i - 4), i + 1);
    const n = sum(w, (x) => x.trades);
    const days = dates.slice(Math.max(0, i - 4), i + 1);
    const ts = trades.filter((t) => days.includes(t.date) && num(t.netR));
    r.rollR = ts.length ? r2(avg(ts.map((t) => t.netR))) : null;
    r.rollBad = n ? Math.round((sum(w, (x) => x.bad) / n) * 100) : null;
  });
  return rows;
}

module.exports = { PATTERNS, WINDOW, VERSION, register, habits, ideas, candidates, propose, evaluate, unfiltered, applyChanges, revertChanges, progress };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../market/service").MarketService>} MarketService */
/** @typedef {import("../market/situation").ForAiCheck} ForAiCheck */
/** @typedef {import("./trial").WeighOut} WeighOut */
/** @typedef {{ id?: string, date: string, symbol?: string, side?: string, qty0?: number, entryAt: number, exitAt?: number, entryAvg?: number, exitAvg?: number, pnl?: number, net: number, netR?: number, peakPnl?: number, peakR?: number, hour?: number, score?: number, midday?: boolean, lean?: number, why?: string, outcome?: { id: string, name: string, tone: string }, riskRs?: number, outcomeId?: string, stop0?: number, t1?: number, t2?: number, risk?: number, trades?: number, cum?: number, winPct?: number, avgR?: number, bad?: number, badShare?: number, rollR?: number, rollBad?: number, tone?: string }} Shape */
/** @typedef {{ id: string, date: string, symbol: string, side: string, qty?: number, qty0: number, entryAt: number, entryClock?: string, entryAvg: number, stop?: number, stop0?: number, t1?: number, t2?: number, risk?: number, riskRs: number, score: number, agree?: number, why: string, knowledge?: Knowledge | null, aiKept?: null, lean: number, level?: Level, nextLevel?: { name: string, roomR: number }, hour: number, midday: boolean, realised?: number, exits?: Exit[], peak?: { price: number, at: number, clock: string }, trough?: { price: number, at: number, clock: string }, t1Hit?: boolean, beDone?: boolean, trailLogged?: number, events?: Exit[], status?: string, last?: number, dayPick?: null, frameAt?: number, exitAt: number, exitClock?: string, exitAvg: number, pnl: number, charges?: number, net: number, netR: number, peakR: number, peakPnl: number, peakPct?: number, holdMin?: number, outcome: Outcome, after?: After, outcomeId?: string, tone?: string }} Shape2 */
/** @typedef {{ vote?: number | null, cautions?: number, notes?: { id: string, topic: string, title: string, stance: string, side: string, text: string }[], TOPICS?: { id: string, title: string, tags: string[], rules: string[] }[], SETUP_NOTES?: Record<string, { name: string, rules: string, avoid: string }>, ALL?: ALLRow[], AREAS?: string[], PACKS?: PACKS, relevant?: (ctx?: Ctx, maxChars?: number) => string, all?: () => { topics: object[], setups: object[], areas: object[], count: number }, search?: (query: string, o1?: { limit: number }) => object[], searchText?: (query: string, o1?: { limit: number, maxChars: number }) => string, packFor?: (feature: string | null) => string, how?: string, checks?: ForAiCheck[], rules?: string[] }} Knowledge */
/** @typedef {{ id: string, title: string, tags?: string[], rules: string[], area: string, keys: string }} ALLRow */
/** @typedef {{ copilot: string[], "ensemble-live": string[], decision: string[], exit: string[], "exit-levels": string[], coach: string[], research: string[], "ensemble-research": string[], strategist: string[], picks: string[], review: string[], dayreview: string[], debrief: string[], learn: string[], indices: string[], social: string[], tradeai: string[], whatsapp: string[], robot: string[] }} PACKS */
/** @typedef {{ setups: string[], minute: number, market: MarketService }} Ctx */
/** @typedef {{ kind: string, name: string, play: string, level: number, ev: null, hit: null, n: number | null }} Level */
/** @typedef {{ at: number, clock: string, price: number, qty?: number, why: string, kind?: string, text?: string }} Exit */
/** @typedef {{ id: string, name: string, tone: string, text?: string }} Outcome */
/** @typedef {{ until: number, best: { price: number, at: number } | null, worst: { price: number, at: number } | null, done?: boolean }} After */
/** @typedef {{ key: string, touch?: string, title?: string, summary?: string, changes: Change[], why: string, cost?: number, evidence?: CandidateEvidence, v?: number, date: string, status: string, id?: string, vetoWhy?: string, checkedAt: string, result?: Result, appliedOn: string, shadow?: ShadowRow[] }} Correction */
/** @typedef {{ op?: string, param: string, to: number, from?: number }} Change */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof candidates>>[number]["evidence"]>} CandidateEvidence */
/** @typedef {{ n: number, sessions: number, avgR: number, text: string }} Result */
/** @typedef {{ date: string, symbol: string, side: string, netR: number }} ShadowRow */
/** @typedef {{ id: string, title: string, text: string, count: number, recent: number, cost: number, firstSeen: string, lastSeen: string, daysSince: number, state: string, correction: Correction2 | null, after: number, avgR?: number }} Shape3 */
/** @typedef {{ id: string, date: string, summary: string, status: string }} Correction2 */
/** @typedef {{ capital: number, riskPct: number, minScore: number, minAgree: number, maxOpen: number, maxTradesDay: number, entryFrom: number, entryTo: number, middayExtra: number, minRoomR: number, maxCostR: number, giveBackPct: number, t1Share: number, beR: number, trailR: number, maxHoldMin: number, slipPct: number, dayStopPct: number, cooldownMin: number, maxPositionPct: number, minLevelEdge: number, respectAi: boolean, requireMarket: boolean, sideBump: { long: number, short: number }, blockHours: number[], blockSymbols: Record<string, never> }} Rules */
/** @typedef {NonNullable<ReturnType<typeof candidates>>[number]} Candidate */
/** @typedef {{ n: number, sessions: number, avg: number | null, se?: number | null, t?: number | null, enough?: boolean, gains?: boolean }} Shape4 */
/** @typedef {NonNullable<ReturnType<typeof propose>>[number]} ProposeRow */
/** @typedef {{ id: string, title: string, text: string, hits: Shape[], avgR: number }} OutRow */
