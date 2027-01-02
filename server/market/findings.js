"use strict";
// What needs work (2 January 2027) — docs/architecture/83-the-evening-review.md
//
// Every learner writes its own record, and nobody read them all. This reads the whole report (ops-report.js: every record, duty, health check
// and error there is) and says of each thing measured, by the one rule of the desk (20 sessions, t ≥ 3, after charges), which of these it is:
//
//   broken    a job that failed, a check that does not pass, an error in the log
//   falling   its last 20 sessions are below the ones before by more than chance
//   losing    loses after charges, or misses by more than "no change" does
//   waiting   too few sessions to say; how many are missing
//   paying    makes money after charges by the rule
//   steady    measured, and none of these
//
// and keeps, session by session, how each figure went and when its state changed. It changes no model, score, call or order: it says where
// to look first, and whether the last change helped. Pure: no clock, no network, no files.

const { num } = require("../figures");
const { RULE } = require("./standing");

const VERSION = 1;
const KEEP = 120; // sessions of a figure
const CHANGES = 200;
const SLOW_S = 3; // an answer slower than this is written to the log as slow
const HEAVY_MB = 1500;
const ORDER = ["broken", "falling", "losing", "paying", "waiting", "steady"];
const JUDGED = 200; // direction calls a forecast is judged on (market/forecastbench.js)

/** @param list what may be a list */
const rows = (/** @type {any} */ list) => (Array.isArray(list) ? list : []);
const R = (/** @type {number} */ x) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(3)}R`;

/** Every finding of one report. @returns {Finding[]} */
function read(/** @type {any} */ report) {
  const r = report || {};
  const a = r.advice || {};
  /** @type {Finding[]} */ const out = [];
  const say = (/** @type {Partial<Finding> & { id: string, state: string, name: string }} */ f) => out.push({ area: "calls", value: null, unit: "", up: true, size: 0, text: "", ...f });
  const have = (/** @type {number} */ n, /** @type {number} */ need, what = "sessions") => ({ need: { have: n, want: need, what } });

  /* calls: what a trade made after charges */
  const b = a.bench || {};
  const acc = b.accuracy || {};
  const down = new Map([...rows(acc.engines), ...rows(acc.forecasts)].filter((x) => x.drift && x.drift.down).map((x) => [x.id, x]));
  for (const e of rows(b.engines)) {
    if (!num(e.avgR) || e.id === "naive") continue; // the rule of thumb the others are held against, never shown as a call
    const t = Number(e.t) || 0;
    const few = e.sessions < RULE.minDays;
    const fall = down.get(e.id);
    const state = fall ? "falling" : few ? "waiting" : e.avgR < 0 && t <= -2 ? "losing" : e.avgR > 0 && t >= RULE.minT ? "paying" : "steady";
    const coin = num(e.coinR) ? `; the same trades by a coin ${R(e.coinR)}` : "";
    const part = /^(setup|edge):/.test(e.id) ? { of: e.id.split(":")[0] === "edge" ? "edge:all" : "setups" } : {};
    say({ id: `calls:${e.id}`, name: e.name, state, value: e.avgR, unit: "R", size: Math.abs(t), text: `${R(e.avgR)} a call after charges over ${e.n} calls, t ${t}${coin}${fall && num(fall.lately?.avgR) ? `; the last 20 sessions ${R(fall.lately.avgR)}` : ""}`, ...(few ? have(e.sessions, RULE.minDays) : {}), ...(e.id === "edge:all" ? {} : part) });
  }
  for (const side of ["longs", "shorts"]) {
    const x = (a.dayPicks || {})[side];
    if (!x || !num(x.avgR)) continue;
    const few = x.days < RULE.minDays;
    const t = Number(x.t) || 0;
    say({ id: `live:daypicks:${side}`, name: `Stocks of the Day, live, ${side}`, state: few ? "waiting" : x.avgR < 0 && t <= -2 ? "losing" : x.avgR > 0 && t >= RULE.minT ? "paying" : "steady", value: x.avgR, unit: "R", size: Math.abs(t), text: `${R(x.avgR)} a call over ${x.n} live calls, t ${t}`, ...(few ? have(x.days, RULE.minDays) : {}) });
  }
  for (const [id, x] of Object.entries((a.autopilot || {}).byScenario || {})) {
    if (!num(x.net)) continue;
    const few = x.sessions < RULE.minDays;
    say({ id: `autopilot:${id}`, name: `Autopilot, ${id}`, state: few ? "waiting" : x.proof === "losing" ? "losing" : x.proof === "proven" ? "paying" : "steady", value: x.net, unit: "R", size: Math.abs(Number(x.t) || 0), text: `${R(x.net)} a trigger over ${x.n}${x.paused ? "; paused by itself" : ""}`, ...(few ? have(x.sessions, RULE.minDays) : {}) });
  }
  const know = a.knowledge;
  if (know && num(know.net)) say({ id: "live:knowledge", name: "The textbook's vote in the scanner", state: know.sessions < RULE.minDays ? "waiting" : know.proof === "losing" ? "losing" : know.proof === "proven" ? "paying" : "steady", value: know.net, unit: "%", size: Math.abs(Number(know.t) || 0), text: `${know.net}% a call over ${know.calls} calls`, ...(know.sessions < RULE.minDays ? have(know.sessions, RULE.minDays) : {}) });
  for (const s of rows((r.setups || {}).setups)) {
    if (s.stage !== "trial" && s.stage !== "proven") continue;
    const now = s.now || {};
    say({ id: `trial:${s.id}`, name: s.name, state: s.stage === "proven" ? "paying" : "waiting", value: num(now.R) ? now.R : null, unit: "R", size: 0, text: s.stage === "proven" ? "proven on paper" : `on paper for ${now.days || 0} days`, of: "trials", ...(s.stage === "trial" && num(s.next) ? have(now.days || 0, (now.days || 0) + s.next, "days on paper") : {}) });
  }

  /* forecasts: nearer than "no change", the right way, and inside the range they promise */
  for (const f of rows(b.forecasts)) {
    const fall = down.has(f.id);
    const miss = num(f.maePct) && num(f.rwMaePct) && f.rwMaePct > 0 ? Math.round((f.maePct / f.rwMaePct - 1) * 1000) / 10 : null; // % more than "no change"
    const few = f.sessions < RULE.minDays || (miss === null && f.judged < JUDGED);
    const state = fall ? "falling" : few ? "waiting" : miss !== null && miss >= 2 ? "losing" : f.verdict === "better than a coin" ? "paying" : f.verdict === "worse than a coin" ? "losing" : "steady";
    const bits = [miss !== null ? `misses by ${f.maePct}% where “no change” misses by ${f.rwMaePct}%` : "", num(f.hitPct) ? `direction right ${f.hitPct}% of ${f.judged}` : "", num(f.bandPct) ? `inside its range ${f.bandPct}%` : ""];
    say({ id: `forecast:${f.id}`, area: "forecasts", name: f.name, state, value: miss !== null ? miss : num(f.hitPct) ? f.hitPct : null, unit: miss !== null ? "% behind" : "% right", up: miss === null, size: Math.abs(Number(f.t) || 0) + Math.max(0, miss || 0), text: bits.filter(Boolean).join("; "), ...(few ? have(f.sessions < RULE.minDays ? f.sessions : f.judged, f.sessions < RULE.minDays ? RULE.minDays : JUDGED, f.sessions < RULE.minDays ? "sessions" : "calls") : {}) });
  }
  const lv = rows(b.levels).filter((x) => num(x.holdPct) && num(x.mirrorPct) && x.tests > 0);
  if (lv.length) {
    const n = lv.reduce((s, x) => s + x.tests, 0);
    const mean = (/** @type {string} */ k) => lv.reduce((s, x) => s + x[k] * x.tests, 0) / n;
    const gain = Math.round((mean("holdPct") - mean("mirrorPct")) * 10) / 10;
    say({ id: "levels", area: "forecasts", name: "Levels against any other price", state: "steady", value: gain, unit: " points", size: 0, text: `held ${mean("holdPct").toFixed(1)}% of ${n} tests, any other price ${mean("mirrorPct").toFixed(1)}%` });
  }

  /* information being collected */
  const ni = a.newInfo;
  if (ni && ni.files) {
    const s = ni.study;
    if (!s) say({ id: "info:evening-files", area: "information", name: "Deliveries, futures and options", state: "waiting", text: "the exchange's files are being read", ...have(ni.files.read, ni.files.wanted, "sessions read") });
    else say({ id: "info:evening-files", area: "information", name: "Deliveries, futures and options", state: s.passed > 0 ? "paying" : "steady", value: s.passed, size: s.passed, text: `${s.passed} of ${s.tried} figures paid beyond luck on ${s.sessions} sessions` });
  }
  const nw = a.news;
  if (nw) {
    const all = rows(nw.table)[0];
    const n = all ? all.sessions : 0;
    const want = nw.needs ? nw.needs.sessions : 10;
    say({ id: "info:news", area: "information", name: "What came after each kind of news", state: all && all.enough ? "steady" : "waiting", value: all && all.enough ? all.timesDay : null, unit: " times the usual day", text: `${nw.rows} stories on file`, ...(all && all.enough ? {} : have(n, want)) });
    for (const k of rows(nw.table).slice(1)) if (k.way && k.way.proof !== "not proven") say({ id: `info:news:${k.id}`, area: "information", name: `News: ${k.name}`, state: k.way.proof === "proven" ? "paying" : "losing", value: k.way.avg, unit: "%", size: Math.abs(Number(k.way.t) || 0), text: `traded the story's own way ${k.way.avg}% after charges over ${k.way.n}`, of: "info:news" });
  }
  const rs = a.results;
  if (rs && num(rs.needed)) say({ id: "info:results", area: "information", name: "Results days", state: rs.events < rs.needed ? "waiting" : "steady", value: rs.rangeX, unit: " times the usual range", text: "", ...(rs.events < rs.needed ? have(rs.events, rs.needed, "results sessions") : {}) });
  const pre = a.tape && a.tape.preopen && a.tape.preopen.m15;
  if (pre) say({ id: "info:preopen", area: "information", name: "The pre-open auction's lean", state: pre.sessions < RULE.minDays ? "waiting" : Number(pre.t) >= RULE.minT && pre.diff > 0 ? "paying" : "steady", value: pre.diff, unit: "%", size: Math.abs(Number(pre.t) || 0), text: "", ...(pre.sessions < RULE.minDays ? have(pre.sessions, RULE.minDays) : {}) });

  /* the machine */
  for (const d of rows((r.jobs || {}).duties)) if (d.state === "failed") say({ id: `duty:${d.id}`, area: "system", name: d.name, state: "broken", size: 2, text: d.lastError || d.reason || "failed" });
  for (const c of rows((r.health || {}).checks)) if (c.status === "error" || c.status === "warn") say({ id: `health:${c.id}`, area: "system", name: c.name, state: "broken", size: c.status === "error" ? 3 : 1, text: c.detail || "" });
  const since = Date.parse(r.at || "") - 86400000;
  for (const l of rows((r.errors || {}).lines)) {
    const at = Date.parse(String(l.last || "").replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) ?([+-]\d\d:?\d\d)?$/, (_, d, t, z) => `${d}T${t}${z || "Z"}`));
    if (at < since) continue;
    const slow = /^\[slow\] (\w+) (\S+) took ([\d.]+) s/.exec(l.text);
    if (slow) {
      const path = slow[2].split("?")[0].replace(/\/[A-Z][A-Z0-9&-]{1,}(?=\/|$)/g, "/<stock>");
      const was = out.find((x) => x.id === `slow:${path}`);
      const state = Number(slow[3]) >= 2 * SLOW_S ? "broken" : "steady";
      if (was && Number(slow[3]) > Number(was.value)) Object.assign(was, { value: Number(slow[3]), state });
      else if (!was) say({ id: `slow:${path}`, area: "system", name: `Slow answer: ${path}`, state, value: Number(slow[3]), unit: " s", up: false, size: 0, text: "the slowest in a day" });
    } else {
      const key = l.text.replace(/\d+/g, "#").slice(0, 60);
      if (!out.some((x) => x.id === `error:${key}`)) say({ id: `error:${key}`, area: "system", name: "In the error log", state: "broken", value: l.count, up: false, size: 1, text: l.text.slice(0, 200) });
    }
  }
  const mb = r.process && r.process.memory ? r.process.memory.rssMB : null;
  if (num(mb)) say({ id: "memory", area: "system", name: "Memory in use", state: mb > HEAVY_MB ? "broken" : "steady", value: mb, unit: " MB", up: false, size: 1, text: "" });

  const rank = (/** @type {Finding} */ f) => ORDER.indexOf(f.state);
  return out.sort((x, y) => rank(x) - rank(y) || Number(Boolean(x.of)) - Number(Boolean(y.of)) || y.size - x.size || (x.id < y.id ? -1 : 1));
}

/**
 * The record after one more evening. @param was the record before   @param list read()'s findings
 * @param on the last session's date, and the mark of the code's version
 * @returns {Ledger}
 */
function settle(/** @type {Ledger | null | undefined} */ was, /** @type {Finding[]} */ list, /** @type {{ date: string, mark: string }} */ on) {
  const old = was && was.v === VERSION ? was : null;
  /** @type {Ledger} */ const out = { v: VERSION, date: on.date, items: {}, changes: old ? [...old.changes] : [] };
  /** @type {Change[]} */ const now = [];
  for (const f of list) {
    const b = old ? old.items[f.id] : null;
    const same = b && b.state === f.state;
    /** @type {[string, number | null, string]} */ const point = [on.date, f.value, on.mark];
    out.items[f.id] = { state: f.state, since: same ? b.since : on.date, name: f.name, days: [...(b ? b.days.filter((d) => d[0] !== on.date) : []), point].slice(-KEEP) };
    // the first evening has nothing to compare with; after that, what comes new as "waiting" or "steady" is no news
    if (old && !same && (b || ["broken", "falling", "losing", "paying"].includes(f.state))) now.push({ date: on.date, id: f.id, name: f.name, from: b ? b.state : "", to: f.state, text: f.text });
  }
  if (old) {
    for (const [id, b] of Object.entries(old.items)) {
      if (out.items[id]) continue;
      if (b.state === "broken") now.push({ date: on.date, id, name: b.name, from: b.state, to: "gone", text: "" });
      else if (b.days.length && b.days[b.days.length - 1][0] >= dayBefore(on.date, 45)) out.items[id] = b; // not read this evening: its past is not thrown away for that
    }
  }
  out.changes = [...now, ...out.changes].slice(0, CHANGES);
  return out;
}
const dayBefore = (/** @type {string} */ date, /** @type {number} */ n) => new Date(Date.parse(`${date}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);

/** How a figure went: against `n` sessions ago, and which way is better. Null without that past. */
function went(/** @type {Finding} */ f, /** @type {Item | undefined} */ item, n = 5) {
  const days = item ? item.days.filter((d) => num(d[1])) : [];
  if (!num(f.value) || days.length <= n) return null;
  const was = Number(days[days.length - 1 - n][1]);
  const by = Math.round((Number(f.value) - was) * 1000) / 1000;
  return { was, by, better: by === 0 ? null : by > 0 === f.up };
}

module.exports = { VERSION, ORDER, read, settle, went };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ id: string, area: string, name: string, state: string, value: number | null, unit: string, up: boolean, size: number, text: string, of?: string, need?: { have: number, want: number, what: string } }} Finding up: more is better; of: the finding it is a part of */
/** @typedef {{ state: string, since: string, name: string, days: [string, number | null, string][] }} Item */
/** @typedef {{ date: string, id: string, name: string, from: string, to: string, text: string }} Change */
/** @typedef {{ v: number, date: string, items: Record<string, Item>, changes: Change[] }} Ledger */
