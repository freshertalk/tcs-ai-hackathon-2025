"use strict";
// The set-up factory (28 December 2026) — docs/architecture/39-sniper-desk.md, 4d. The owner: "make sure this tool must be
// automatic become best day by day".
//
//   EVERY EVENING   the session just finished is added, on paper, to every set-up on trial (market/proof.js judges them)
//   NOW AND THEN    every combination is searched again (market/wideshots.js): the first time, once 20 new sessions are stored,
//                   when much older history has arrived, or when the search itself changed
//   LIVE            at each deciding time the set-ups on trial and the proven ones read today's bars from the live scanner and say
//                   which stocks they would trade, with entry, stop and way out. The arithmetic is the search's own
//   MONEY           only a PROVEN set-up is announced as one to consider. It never sends an order: the owner opens the ticket, and
//                   the Loss Shield and every other check stand in front of it. One on trial is paper and says so
//
// The heavy half runs in a process of its own (factory-job.js). No AI.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const W = require("./market/wideshots");
const P = require("./market/proof");
const NP = require("./market/nightpair");
const OJ = require("./market/openjump");
const DR = require("./market/dayrank");
const { costOf } = require("./setuplab");
const { sound } = require("./robot/rescale");
const { clockOf } = require("./market/session");

const DOC = "market/setup-factory.json";
const TAIL = "market/setup-tail.json";
const JUMP = "market/open-jump.json"; // the opening jump's own record: { to, forms: [{ id, group, k, since, days, past, stage, why, next }], search, tail, live }
const PAIR = "market/night-pair.json"; // the overnight pair's own record: { since, to, days, past, stage, why, next, tail, live }
const RANK = "market/day-rank.json"; // the learned ranking's own record: { version, to, learned, forms: [{ id, group, k, since, days, past, stage, why, next }], leans, live }
const RANK_MODEL = "market/day-rank-model.json"; // …and what it needs live: { to, models, stocks }
const IST = 5.5 * 3600000;
const AGAIN = 20; // new sessions before the search runs again
const GROWN = 1.25; // …or this much more history than it saw
const JOB_MS = 60 * 60000;
const HEAP_MB = 3072;
const { istDate } = require("./figures");
const minuteOf = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const mean = (/** @type {number[]} */ a) => (a.length ? a.reduce((t, x) => t + x, 0) / a.length : null);
const JUMP_SLOTS = 3; // opening trades on trial at once
const JUMP_KEEP = 1500; // sessions kept of each
/** One form of the opening trade in words. */
const jumpName = (/** @type {string} */ id) => {
  const f = /** @type {OjForm} */ (OJ.formOf(id));
  return `${f.side === "short" ? "Sell short what opened" : "Buy what opened"} ${f.over}% or more ${f.side === "short" ? "above" : "below"} the middle stock${f.five ? ", the first five minutes counted in" : ""}, out at ${clockOf(f.exit)}`;
};
const { onBand: tick } = require("./market/ticks"); // the step of the stock's price band

/**
 * Run factory-job.js (or another job file with the same --in/--out) on this computer, with its own memory. @returns its result
 * @param hear what the job says while it runs; answering false ends it
 */
function runJob(/** @type {unknown} */ input, /** @type {{ file?: string, heapMb?: number, hear?: ((m: any) => unknown) | null }} */ { file = "factory-job.js", heapMb = HEAP_MB, hear = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-factory-"));
  const files = { in: path.join(dir, "in.json"), out: path.join(dir, "out.json") };
  fs.writeFileSync(files.in, JSON.stringify(input), { mode: 0o600 });
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [`--max-old-space-size=${heapMb}`, path.join(__dirname, file), `--in=${files.in}`, `--out=${files.out}`], { stdio: ["ignore", "ignore", "pipe", "ipc"], windowsHide: true });
    let said = "";
    /** @type {NonNullable<typeof p.stderr>} */ (p.stderr).on("data", (x) => {
      said = (said + x).slice(-600);
    });
    if (hear) p.on("message", (m) => hear(m) === false && p.kill("SIGKILL"));
    const late = setTimeout(() => p.kill("SIGKILL"), JOB_MS);
    p.on("error", reject);
    p.on("close", (code) => {
      clearTimeout(late);
      if (code === 0) {
        try {
          return resolve(JSON.parse(fs.readFileSync(files.out, "utf8")));
        } catch (err) {
          return reject(err);
        }
      }
      return reject(new Error(`the job ended early (${code === null ? "stopped" : `code ${code}`})${said ? `: ${/** @type {string} */ (said.trim().split("\n").pop()).slice(0, 160)}` : ""}`));
    });
  }).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
}

class SetupFactory {
  /**
   * @param newest  () → the newest session the one-year store holds in full, or null
   * @param deep    () → the older history's status { sessions, … } or null     @param scanner the live scanner (its states' bars)
   * @param exOn    (date) → the symbols on their ex-date that day (server/filings.js)
   * @param wide    the NIFTY 500 shelf outside the NIFTY 100 (own, bars, entry)  @param quotes async (symbols) → { symbol: quote }: the opening jump needs both
   * @param before  (date) → the last session before a date                     @param tell a critical alert (as the sniper's)
   */
  constructor(/** @type {ConstructorArgs} */ { docs, scanner = null, newest, deep = () => null, before, isTradingDay = () => true, exOn = () => [], wide = null, quotes = null, tell = () => {}, publish = () => {}, job = runJob, now = () => Date.now(), log = console }) {
    this.docs = docs;
    this.scanner = scanner;
    this.newest = newest;
    this.deep = deep;
    this.before = before;
    this.isTradingDay = isTradingDay;
    this.exOn = exOn;
    this.wide = wide;
    this.quotes = quotes;
    this.tell = tell;
    this.publish = publish;
    this.job = job;
    this.now = now;
    this.log = log;
    /** @type {{ refresh: () => Promise<unknown>, plain: () => unknown } | null} */ this.members = null; // server/members.js, set by the app
    /** @type {Promise<{ searched: boolean, entries: number }> | null} */ this._run = null;
    this.lastError = "";
  }

  state() {
    return this.docs.read(DOC, null) || { entries: [], tried: 0, scored: null, search: null, nights: 0, live: null };
  }
  _save(/** @type {SettleOut} */ s) {
    this.docs.write(DOC, s);
    this.publish();
  }
  running() {
    return Boolean(this._run);
  }

  /** Why the search should run again now, or "". */
  searchDue(/** @type {ReadOut | StateOut} */ s = this.state()) {
    if (!s.search) return "never searched";
    if (s.search.version !== W.VERSION) return "the search itself changed";
    if (s.nights >= AGAIN) return `${s.nights} new sessions since the last search`;
    const d = this.deep();
    if (d && !d.running && d.sessions >= s.search.sessions * GROWN) return `the stored history has grown to ${d.sessions} sessions`;
    return "";
  }
  /** Why it is behind (the supervisor asks), or "". */
  behind() {
    const newest = this.newest();
    if (!newest || this.running()) return "";
    const s = this.state();
    if (!s.scored || s.scored < newest) return `the session of ${newest} is not on the set-ups' record yet`;
    if (this.docs.read(PAIR, null)?.to !== newest) return `the session of ${newest} is not on the overnight pair's record yet`;
    if (this.docs.read(RANK, null)?.to !== newest) return `the session of ${newest} is not on the learned ranking's record yet`;
    const j = this._wideTo();
    if (j && (this.docs.read(JUMP, null)?.to || "") < j) return `the session of ${j} is not on the opening jump's record yet`;
    return this.searchDue(s);
  }
  /** The newest session that at least 8 in 10 stocks of the wide shelf hold, or "". */
  _wideTo() {
    if (!this.wide) return "";
    const to = this.wide.own().map((/** @type {string} */ s) => /** @type {WideHistory} */ (this.wide).entry(s)?.to || "").sort().reverse();
    return to.length >= OJ.RULE.minStocks ? to[Math.floor(to.length * 0.8)] : "";
  }

  /** The evening's work. One run at a time. Returns { searched, entries } */
  night(/** @type {{ search?: boolean | null }} */ { search = null } = {}) {
    if (this._run) return this._run;
    this._run = this._night(search).finally(() => {
      this._run = null;
      this.publish();
    });
    this.publish();
    return this._run;
  }
  async _night(/** @type {boolean | null} */ force) {
    const s = this.state();
    const search = force === null ? Boolean(this.searchDue(s)) : Boolean(force);
    const alive = (s.entries || []).filter((/** @type {ReadOut} */ e) => e.stage === "trial" || e.stage === "proven");
    try {
      const r = /** @type {JobOut} */ (await this.job({ entries: alive.map((/** @type {{ id: string, c: unknown, since: unknown }} */ { id, c, since }) => ({ id, c, since })), search, to: this.newest() || "", ex: this._exDates(/** @type {string} */ (this.newest())), who: await this._who(), rank: this._rankAsk() }));
      if (!r || r.empty || !r.newest) throw new Error("there is no stored 5-minute history yet");
      const at = new Date(this.now()).toISOString();
      const old = this.state(); // the live half may have written while the job ran
      let next = P.settle(old, r.fresh || {});
      for (const e of next.entries) {
        const was = old.entries.find((/** @type {ReadOut} */ x) => x.id === e.id);
        if (was && was.stage !== e.stage) {
          e.changed = r.newest;
          this.log.log(`[factory] ${e.name}: ${was.stage} → ${e.stage}. ${e.why}`);
          if (e.stage === "proven" || was.stage === "proven") this.tell({ id: `factory:${e.id}:${e.stage}`, kind: "factory", level: "info", title: e.stage === "proven" ? "A set-up has proved itself" : "A proven set-up is retired", text: `${e.name}. ${e.why}`, symbol: "", paper: e.stage !== "proven", phone: true });
        }
      }
      next.nights = (old.nights || 0) + (old.scored && old.scored < r.newest ? 1 : 0);
      next.scored = r.newest;
      if (search && r.search) {
        next.nights = 0;
        next.search = { ...r.search, rows: (r.search.rows || []).slice(0, 40) };
        if (r.search.available) next = P.enrol(next, r.search, r.newest, at);
      }
      this._pairNight(/** @type {Parameters<SetupFactory["_pairNight"]>[0]} */ (r));
      this._rankNight(/** @type {Parameters<SetupFactory["_rankNight"]>[0]} */ (r));
      await this._jumpNight();
      this.docs.write(TAIL, { to: r.newest, stocks: r.tails || {} });
      this.lastError = "";
      next.at = at;
      this._save(next);
      return { searched: search, entries: next.entries.length };
    } catch (err) {
      this.lastError = err && err.message ? err.message : String(err);
      throw err;
    }
  }

  /** Which stocks count on which day (server/members.js), as plain data for the job; null: every stored stock on every day. */
  async _who() {
    if (!this.members) return null;
    try {
      await this.members.refresh();
      return this.members.plain();
    } catch (err) {
      this.log.error(`[factory] the stocks of past months: ${err.message}`);
      return null;
    }
  }

  /** { date: [symbols on their ex-date] }, with that day's added from the exchange's own list. Kept, so that the evening replays what the morning knew. */
  _exDates(/** @type {string} */ date) {
    const s = this.docs.read(PAIR, null) || {};
    const ex = { ...(s.ex || {}) };
    /** @type {string[]} */ let list = [];
    try {
      list = date ? this.exOn(date) || [] : [];
    } catch (_) {
      /* the filings could not be read: what is on record stands */
    }
    if (!list.length || ex[date]) return ex;
    ex[date] = list;
    this.docs.write(PAIR, { ...s, ex: Object.fromEntries(Object.entries(ex).sort((a, z) => (a[0] < z[0] ? 1 : -1)).slice(0, 400)) });
    return ex;
  }

  /** The overnight pair's evening: the past is what the rule had when it went on trial, the trial is what came after. */
  _pairNight(/** @type {{ newest: string, pair: WorkPair }} */ { newest, pair }) {
    const old = this.docs.read(PAIR, null) || {};
    const since = old.since || newest;
    /** @type {ReadDay[]} */ const all = (pair && pair.days) || [];
    const have = new Set((old.days || []).map((/** @type {ReadDay} */ d) => d.date));
    const days = [...(old.days || []), ...all.filter((d) => d.date > since && !have.has(d.date))].sort((a, z) => (a.date < z.date ? -1 : 1));
    // dropped is final; everything else is judged from its days alone, as one that had not passed (its costs were never cleared for sure)
    const v = old.stage === "dropped" || old.stage === "retired" ? { stage: old.stage, why: old.why, next: null } : P.judge({ group: "watch", k: 1, days });
    if (old.stage && old.stage !== v.stage) this.tell({ id: `pair:${v.stage}`, kind: "factory", level: "info", title: v.stage === "proven" ? "The overnight pair has proved itself" : `The overnight pair is ${v.stage}`, text: v.why, symbol: "", paper: v.stage !== "proven", phone: true });
    // 31 Dec 2026: the same pair counted only on wide mornings (market/nightpair.js): a second form tried, so its proof is the harder one
    const was = old.wide || { since: newest, days: [] };
    const got = new Set(was.days.map((/** @type {ReadWideDay} */ d) => d.date));
    const wide = all.filter((d) => d.wide >= NP.RULE.wide);
    const wd = [...was.days, ...wide.filter((d) => d.date > was.since && !got.has(d.date))].sort((a, z) => (a.date < z.date ? -1 : 1));
    const w = was.stage === "dropped" || was.stage === "retired" ? { stage: was.stage, why: was.why, next: null } : P.judge({ group: "watch", k: 2, days: wd });
    if (was.stage && was.stage !== w.stage) this.tell({ id: `pair-wide:${w.stage}`, kind: "factory", level: "info", title: w.stage === "proven" ? "The overnight pair on wide mornings has proved itself" : `The overnight pair on wide mornings is ${w.stage}`, text: w.why, symbol: "" });
    this.docs.write(PAIR, { ...old, wide: { since: was.since, days: wd, past: NP.sum(wide.filter((d) => d.date <= was.since)), stage: w.stage, why: w.why, next: w.next }, since, to: newest, days, past: NP.sum(all.filter((d) => d.date <= since)), stage: v.stage, why: v.why, next: v.next, tail: { to: newest, stocks: (pair && pair.tail) || {}, spreads: (pair && pair.spreads) || [] } });
  }

  /** What the evening asks of the learned ranking: learn again when it never has, when its rule changed, or after 20 new sessions. */
  _rankAsk() {
    const s = this.docs.read(RANK, null) || {};
    const m = this.docs.read(RANK_MODEL, null) || {};
    const learn = s.version !== DR.RULE.version || !m.models || !s.learned || (s.since20 || 0) >= AGAIN;
    return { learn, scored: s.to || "", models: s.version === DR.RULE.version ? m.models || null : null };
  }
  /** The learned ranking's evening (market/dayrank.js): the new sessions join the paper record; what was learned again takes over from tomorrow. */
  _rankNight(/** @type {{ newest: string, rank: WorkRank, odd?: unknown[] }} */ { newest, rank: r, odd = [] }) {
    if (!r) return;
    const old = this.docs.read(RANK, null) || {};
    const same = old.version === DR.RULE.version;
    const kept = this.docs.read(RANK_MODEL, null)?.models || null;
    const forms = DR.RULE.times.map((T, q) => {
      const was = (same && old.forms && old.forms[q]) || null;
      const past = (r.past && r.past[q]) || (was && was.past) || null;
      // on trial from the evening it first learned; how hard its proof is was settled that evening, and stays
      const f = was || { id: `rank-${T}`, at: clockOf(T), group: past && DR.passed(past) ? "passed" : "watch", k: q + 1, since: newest, days: [] };
      if (f.stage === "dropped" || f.stage === "retired") return { ...f, past };
      const have = new Set(f.days.map((/** @type {ReadDay} */ d) => d.date));
      const days = [...f.days, ...((r.fresh && r.fresh[q]) || []).filter((/** @type {ReadDay} */ d) => d.date > f.since && !have.has(d.date))].slice(-JUMP_KEEP);
      const v = P.judge({ ...f, days });
      if (f.stage && f.stage !== v.stage) this.tell({ id: `rank:${f.id}:${v.stage}`, kind: "factory", level: "info", title: v.stage === "proven" ? "The learned ranking has proved itself" : `The learned ranking is ${v.stage}`, text: `Read at ${f.at}. ${v.why}`, paper: true });
      return { ...f, past, days, stage: v.stage, why: v.why, next: v.next };
    });
    const learned = r.models ? newest : same ? old.learned || null : null;
    const since20 = r.models ? 0 : (same ? old.since20 || 0 : 0) + (old.to && old.to < newest ? 1 : 0);
    // too few sessions stored to learn from yet: asked again after the next session, not every ten minutes
    this.docs.write(RANK, { version: DR.RULE.version, to: newest, learned, since20: learned ? since20 : 0, forms: learned ? forms : [], leans: r.leans || (same ? old.leans : null) || null, live: old.live || null, odd: { n: odd.length, list: odd.slice(0, 30) } });
    this.docs.write(RANK_MODEL, { to: newest, models: r.models || (same ? kept : null), stocks: r.tail || {} });
    if (learned) this.log.log(`[factory] learned ranking: ${forms.map((f) => `${f.at} ${f.stage} (replay ${f.past ? `${f.past.net}% a trade after costs over ${f.past.days} days, order right by ${f.past.ic}, t ${f.past.icT}` : "none"}; ${f.days.length} days since)`).join("; ")}`);
  }

  /** The opening jump's evening (market/openjump.js), read from the wide shelf one stock at a time. Its first evening replays all that is stored. */
  async _jumpNight() {
    const to = this._wideTo();
    const old = this.docs.read(JUMP, null) || {};
    if (!to || (old.to || "") >= to) return;
    /** @type {Parameters<typeof OJ.add>[0]} */ const by = new Map();
    /** @type {Record<string, unknown>} */ const tail = {};
    for (const symbol of /** @type {WideHistory} */ (this.wide).own()) {
      const rows = OJ.rowsOf(sound(await /** @type {WideHistory} */ (this.wide).bars(symbol)), costOf).filter((x) => x.date <= to);
      await new Promise((r) => setImmediate(r));
      if (!rows.length) continue;
      OJ.add(by, symbol, /** @type {Parameters<typeof OJ.add>[2]} */ (/** @type {unknown} */ (rows)));
      if (rows[rows.length - 1].date === to) {
        const p = OJ.before(/** @type {Parameters<typeof OJ.before>[0]} */ (/** @type {unknown} */ (rows)), rows.length);
        if (p) tail[symbol] = p;
      }
    }
    const pause = () => new Promise((r) => setImmediate(r));
    const at = new Date(this.now()).toISOString();
    const forms = [...(old.forms || [])];
    const enrol = (/** @type {string} */ id, /** @type {boolean} */ passed) => {
      const all = OJ.replay(by, /** @type {OjForm} */ (OJ.formOf(id)));
      const past = { ...NP.sum(all), stress: mean(all.map((d) => d.stress)) };
      // it "passed" only when this server's own bars, at prices one could have had, say so; else the harder proof
      const group = passed || (past.days >= OJ.SEARCH.minDays && /** @type {number} */ (past.net) > 0 && /** @type {number} */ (past.stress) > 0 && /** @type {number} */ (past.t) >= 2) ? "passed" : "watch";
      forms.push({ id, group, k: 2, since: to, days: [], past });
    };
    if (!forms.length) enrol(OJ.BASE, false);
    // the newest days, on paper, for every form on trial
    for (const f of forms) {
      if (f.stage === "dropped" || f.stage === "retired") continue;
      const have = new Set(f.days.map((/** @type {ReadDay} */ d) => d.date));
      f.days = [...f.days, ...OJ.replay(by, /** @type {OjForm} */ (OJ.formOf(f.id))).filter((d) => d.date > f.since && !have.has(d.date))].slice(-JUMP_KEEP);
      const was = f.stage;
      Object.assign(f, P.judge(f));
      if (was && was !== f.stage) this.tell({ id: `jump:${f.id}:${f.stage}`, kind: "factory", level: "info", title: f.stage === "proven" ? "An opening trade has proved itself" : `An opening trade is ${f.stage}`, text: `${jumpName(f.id)}. ${f.why}`, paper: true });
      await pause();
    }
    // every form searched again once a month; the best that pay on old AND new days get the free places. What was dropped never comes back
    let search = old.search || null;
    const dates = [...by.keys()].sort();
    if (!search || dates.filter((d) => d > search.to).length >= AGAIN) {
      const rows = await OJ.search(by, pause);
      search = { at, to, days: dates.length, tried: OJ.FORMS.length, passed: rows.filter((/** @type {Shape} */ r) => r.pass).length, rows };
      for (const r of rows.filter((/** @type {Shape} */ x) => x.pass)) {
        const f = OJ.formOf(r.id);
        const alive = forms.filter((x) => x.stage !== "dropped" && x.stage !== "retired");
        // another size of a form already on trial is the same bet twice
        const twin = alive.some((x) => ["side", "five", "exit"].every((k) => /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (OJ.formOf(x.id)))[k] === /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (f))[k]));
        if (alive.length >= JUMP_SLOTS || twin || forms.some((x) => x.id === r.id)) continue;
        enrol(r.id, true);
        Object.assign(forms[forms.length - 1], P.judge(forms[forms.length - 1]));
        this.log.log(`[factory] opening trades: on trial now: ${jumpName(r.id)} (${r.older}% a day on the older days, ${r.newer}% on the newer)`);
      }
    }
    this.docs.write(JUMP, { ...(this.docs.read(JUMP, null) || {}), to, forms, search, tail: { to, stocks: tail } });
    this.log.log(`[factory] opening trades: ${forms.map((f) => `${f.id} ${f.stage} (past ${f.past.net}% a day, t ${f.past.t}; ${f.days.length} days since)`).join("; ")}`);
  }

  /* ------------------------------------------------------------------------------------------- live, once a minute */
  /** The opening trades of the forms on trial: from 9:16 those that go by the gap alone, all of them with their price at 9:20. Paper until proven. */
  async _jumpMinute(/** @type {number} */ now, /** @type {string} */ today, /** @type {number} */ min) {
    if (min < OJ.RULE.entryMin - 4 || min > OJ.RULE.entryMin + 1 || !this.wide || !this.quotes || this._jumping || !this.isTradingDay(today)) return;
    const s = this.docs.read(JUMP, null);
    const alive = ((s && s.forms) || []).filter((/** @type {Shape2} */ f) => f.stage === "trial" || f.stage === "proven");
    const live = s && s.live && s.live.date === today ? s.live : null;
    const entry = min >= OJ.RULE.entryMin;
    if (!alive.length || (live && (live.done || !entry))) return;
    const put = (/** @type {{ picks?: PickT[], note?: string, done?: boolean }} */ x) => {
      this.docs.write(JUMP, { ...this.docs.read(JUMP, null), live: { date: today, picks: [], note: "", done: false, ...x } });
      this.publish();
    };
    if (!s.tail || s.tail.to !== this.before(today)) return put({ note: "Yesterday's session of the NIFTY 500 is not on record yet, so there is no list today.", done: true });
    this._jumping = true;
    try {
      const q = /** @type {Record<string, Opening>} */ (await this.quotes(Object.keys(s.tail.stocks)));
      /** @type {ByRow[]} */ const seen = [];
      for (const [symbol, past] of Object.entries(s.tail.stocks)) {
        const z = q[symbol];
        if (z && z.open > 0 && z.last > 0) seen.push({ symbol, ...past, gap: OJ.gapOf(past.c, z.open), first: (z.last / z.open - 1) * 100 });
      }
      const at = new Date(now).toISOString();
      /** @type {PickT[]} */ const picks = [];
      let read = false;
      for (const e of alive) {
        const f = /** @type {OjForm} */ (OJ.formOf(e.id));
        if (f.five && !entry) continue; // its signal ends at 9:20
        const list = OJ.pick(/** @type {Parameters<typeof OJ.pick>[0]} */ (/** @type {unknown} */ (seen)), f);
        if (!list) continue;
        read = true;
        for (const x of list) {
          const z = q[x.symbol];
          // at its limit a share cannot be bought back, or sold again
          if (f.side === "short" ? z.upperCircuit > 0 && z.last >= z.upperCircuit * 0.98 : z.lowerCircuit > 0 && z.last <= z.lowerCircuit * 1.02) continue;
          picks.push({ form: e.id, stage: e.stage, symbol: x.symbol, side: f.side, over: Math.round(x.over * 10) / 10, entry: tick(z.last), stop: tick(z.last * (1 + ((f.side === "short" ? 1 : -1) * OJ.RULE.stop) / 100)), out: clockOf(f.exit), at });
        }
      }
      if (!read && alive.some((/** @type {Shape2} */ e) => entry || !/** @type {OjForm} */ (OJ.formOf(e.id)).five)) return min > OJ.RULE.entryMin ? put({ note: "Too few stocks had an opening price, so there is no list today.", done: true }) : undefined;
      put({ picks, note: picks.length || !entry ? "" : "Nothing opened far enough from the others today.", done: entry });
      const ready = picks.filter((x) => x.stage === "proven");
      if (ready.length) this.tell({ id: `jump:${today}`, kind: "factory", level: "action", title: `Opening trades: ${ready.length} for 9:20`, text: `${ready.map((x) => `${x.side === "short" ? "Sell" : "Buy"} ${x.symbol} near ₹${x.entry}, stop ₹${x.stop}, out ${x.out}`).join("; ")}. The same rupees each.`, phone: true });
    } catch (err) {
      this.log.error(`[factory] opening trades: ${err && err.message ? err.message : err}`);
    } finally {
      this._jumping = false;
    }
  }
  /** At 9:20: today's overnight pair, on paper until it is proven. Asked again until 9:24 when bars are still missing. */
  _pairMinute(/** @type {number} */ now, /** @type {string} */ today, /** @type {number} */ min) {
    if (min < NP.RULE.entryMin || min >= NP.RULE.entryMin + 5 || !this.scanner || !this.scanner.states || !this.isTradingDay(today)) return;
    const out = this.docs.read(PAIR, null) ? this._exDates(today)[today] || [] : [];
    const s = this.docs.read(PAIR, null);
    const alive = (/** @type {ReadOut} */ f) => Boolean(f && (f.stage === "trial" || f.stage === "proven"));
    if (!s || !(alive(s) || alive(s.wide)) || (s.live && s.live.date === today && s.live.done)) return;
    const put = (/** @type {{ picks?: PickT[], wide?: number | null, note?: string }} */ live) => {
      this.docs.write(PAIR, { ...s, live: { date: today, picks: [], note: "", done: true, ...live } });
      this.publish();
    };
    if (!s.tail || s.tail.to !== this.before(today)) return put({ note: "Yesterday's session is not on record yet, so there is no pair today." });
    /** @type {SeenRow[]} */ const seen = [];
    for (const [symbol, st] of this.scanner.states) {
      const past = s.tail.stocks[symbol];
      const first = (st.bars || []).find((/** @type {Bar} */ b) => istDate(b.t) === today && minuteOf(b.t) === 555);
      if (past && first) seen.push({ symbol, habit: past.habit, gap: NP.nightOf(past.c, first.o), last: st.tick && st.tick.last > 0 ? st.tick.last : first.c });
    }
    if (seen.length < Math.max(NP.RULE.minStocks, Object.keys(s.tail.stocks).length * 0.8)) {
      if (min === NP.RULE.entryMin + 4) put({ note: "Too few stocks had their first bar by 9:24, so there is no pair today." });
      return;
    }
    const wide = NP.wideOf(/** @type {number} */ (NP.spreadOf(/** @type {number[]} */ (seen.map((x) => x.gap)))), s.tail.spreads || []);
    const isWide = wide !== null && wide >= NP.RULE.wide;
    if (!alive(s) && !isWide) return put({ wide, note: "No pair today: it is taken only on mornings when the gaps lie further apart than usual, and today they do not." });
    const p = NP.pick(/** @type {Parameters<typeof NP.pick>[0]} */ (/** @type {unknown} */ (seen.filter((x) => !out.includes(x.symbol)))));
    if (!p) return put({ wide, note: "No pair today: no stock on one of the two sides did it again this morning." });
    const at = new Date(now).toISOString();
    const legOf = (/** @type {NonNullable<typeof p>["long"] & { last: number }} */ x, /** @type {string} */ side) => ({ symbol: x.symbol, side, entry: tick(x.last), stop: tick(x.last * (1 + ((side === "long" ? -1 : 1) * NP.RULE.stop) / 100)), habit: x.habit, gap: Math.round(x.gap * 100) / 100, at });
    const picks = [legOf(/** @type {Parameters<typeof legOf>[0]} */ (p.long), "long"), legOf(/** @type {Parameters<typeof legOf>[0]} */ (p.short), "short")];
    put({ picks, wide });
    if (s.stage === "proven" || (isWide && s.wide && s.wide.stage === "proven")) this.tell({ id: `pair:${today}`, kind: "factory", level: "action", title: `Overnight pair: buy ${picks[0].symbol}, sell ${picks[1].symbol}`, text: `Both or neither, the same rupees each. Stops ₹${picks[0].stop} and ₹${picks[1].stop}, out before the square-off. Nothing is sent until you send it.`, symbol: picks[0].symbol, paper: false, phone: true });
  }

  /** At 10:15 and 11:15: today's stocks in the learned order, first and last on paper until it is proven. Asked again for four minutes while bars are missing. */
  _rankMinute(/** @type {number} */ now, /** @type {string} */ today, /** @type {number} */ min) {
    const q = DR.RULE.times.findIndex((T) => min >= T && min < T + 5);
    if (q < 0 || !this.scanner || !this.scanner.states || !this.isTradingDay(today)) return;
    const s = this.docs.read(RANK, null);
    const f = s && s.forms && s.forms[q];
    if (!f || !(f.stage === "trial" || f.stage === "proven")) return;
    const live = s.live && s.live.date === today ? s.live : { date: today, done: [], picks: [], note: "" };
    if (live.done.includes(q)) return;
    const put = (/** @type {Record<string, unknown>} */ x) => {
      this.docs.write(RANK, { ...s, live: { ...live, done: [...live.done, q], ...x } });
      this.publish();
    };
    const m = this.docs.read(RANK_MODEL, null);
    if (!m || !m.models || !m.models[q] || m.to !== this.before(today)) return put({ note: "Yesterday's session is not on record yet, so nothing is ranked today." });
    const T = DR.RULE.times[q];
    const list = [];
    for (const [symbol, st] of this.scanner.states) {
      const past = m.stocks[symbol];
      const soFar = past && past.date === m.to ? DR.soFar((st.bars || []).filter((b) => istDate(b.t) === today), T) : null;
      if (soFar) list.push({ symbol, past, now: soFar });
    }
    const all = list.length >= Object.keys(m.stocks).length * 0.8 ? DR.rankNow(m.models[q], list, q) : null;
    if (!all) return min === T + 4 ? put({ note: `Too few stocks had their bars at ${f.at}, so nothing was ranked.` }) : undefined;
    const at = new Date(now).toISOString();
    const pick = (/** @type {NonNullable<typeof all>[number]} */ x, /** @type {string} */ side) => {
      const st = /** @type {NonNullable<ReturnType<Scanner["states"]["get"]>>} */ (/** @type {Scanner} */ (this.scanner).states.get(x.symbol));
      const last = st.tick && st.tick.last > 0 ? st.tick.last : st.bars[st.bars.length - 1].c;
      return { form: f.id, when: f.at, stage: f.stage, symbol: x.symbol, side, expected: x.expected, entry: tick(last), stop: tick(last * (1 + ((side === "long" ? -1 : 1) * x.stop) / 100)), stopPct: Math.round(x.stop * 10) / 10, at };
    };
    const picks = [pick(all[0], "long"), pick(all[all.length - 1], "short")];
    put({ picks: [...live.picks, ...picks], note: "" });
    if (f.stage === "proven") this.tell({ id: `rank:${today}:${q}`, kind: "factory", level: "action", title: `Learned ranking ${f.at}: buy ${picks[0].symbol}, sell ${picks[1].symbol}`, text: `The same rupees each. Stops ₹${picks[0].stop} and ₹${picks[1].stop}, out before the square-off. Nothing is sent until you send it.` });
  }

  /** At a deciding time: which stocks each living set-up would trade now. @returns the number of picks, or null when it is not the time */
  minute() {
    const now = this.now();
    const today = istDate(now);
    const min = minuteOf(now);
    this._pairMinute(now, today, min);
    this._rankMinute(now, today, min);
    this._jumpMinute(now, today, min).catch((err) => this.log.error(`[factory] opening jump: ${err && err.message ? err.message : err}`));
    const ti = W.TIMES.findIndex((T) => min >= T && min < T + 5);
    if (ti < 0 || !this.scanner || !this.scanner.states || !this.isTradingDay(today)) return null;
    const s = this.state();
    const live = s.live && s.live.date === today ? s.live : { date: today, done: [], picks: [], note: "" };
    if (live.done.includes(ti)) return null;
    const due = (s.entries || []).filter((/** @type {ReadOut} */ e) => (e.stage === "trial" || e.stage === "proven") && e.c.ti === ti);
    const put = (/** @type {Record<string, unknown>} */ more) => this._save({ ...this.state(), live: { ...live, ...more } });
    if (!due.length) {
      put({ done: [...live.done, ti] });
      return 0;
    }
    const tail = this.docs.read(TAIL, null);
    if (!tail || tail.to !== this.before(today)) {
      if (!live.note) put({ note: "Yesterday's session is not on record yet, so today's picks cannot be worked out. The evening's work repairs it." });
      return null;
    }
    const seen = [];
    for (const [symbol, st] of this.scanner.states) {
      const past = tail.stocks[symbol];
      const bars = (st.bars || []).filter((b) => istDate(b.t) === today);
      if (!past || past.length < W.LOOK || !bars.length) continue;
      const days = [...past.slice(-W.LOOK), W.dayOf(today, bars)];
      const x = W.featuresAt(days, W.LOOK, ti);
      if (x) seen.push(Object.assign(x, { symbol, d: 0 }));
    }
    // most stocks must have their bar, or "against the average stock" would mean nothing; asked again next minute
    if (seen.length < Math.max(10, Object.keys(tail.stocks).length * 0.6)) return null;
    W.relate(/** @type {Parameters<typeof W.relate>[0]} */ (/** @type {unknown} */ (seen)));
    const at = new Date(now).toISOString();
    const picks = [];
    for (const e of due) {
      const lists = new Map([[`${e.c.idea}|${e.c.level}|${ti}|0`, W.candidates(/** @type {Parameters<typeof W.candidates>[0]} */ (W.IDEAS.find((i) => i.id === e.c.idea)), e.c.level, /** @type {Parameters<typeof W.candidates>[2]} */ (/** @type {unknown} */ (seen)))]]);
      for (const p of W.picksOf(e.c, lists, 0, 1)) {
        const st = /** @type {NonNullable<ReturnType<Scanner["states"]["get"]>>} */ (this.scanner.states.get(p.x.symbol));
        const last = st.tick && st.tick.last > 0 ? st.tick.last : p.x.c;
        const z = /** @type {(typeof W.STOPS)[number]} */ (W.STOPS.find((q) => q.id === e.c.stop));
        const risk = (last * Math.min(z.max, Math.max(z.min, z.atr * p.x.atr))) / 100;
        picks.push({ setup: e.id, name: e.name, stage: e.stage, symbol: p.x.symbol, side: p.s > 0 ? "long" : "short", entry: tick(last), stop: tick(last - p.s * risk), target: e.c.exit === "target" ? tick(last + p.s * 2 * risk) : null, exit: e.c.exit, at });
      }
    }
    put({ done: [...live.done, ti], picks: [...live.picks, ...picks], note: "" });
    for (const p of picks.filter((x) => x.stage === "proven")) this.tell({ id: `factory:${today}:${p.setup}:${p.symbol}`, kind: "factory", level: "action", title: `${p.symbol}: ${p.side} set-up`, text: `${p.name}. Near ₹${p.entry}, stop ₹${p.stop}${p.target ? `, target ₹${p.target}` : ""}. Nothing is sent until you send it.`, symbol: p.symbol, paper: false, phone: true });
    return picks.length;
  }

  /* ------------------------------------------------------------------------------------------- reading */
  pairView(/** @type {string} */ today) {
    const s = this.docs.read(PAIR, null);
    if (!s) return null;
    const live = s.live && s.live.date === today ? s.live : null;
    return { stage: s.stage, why: s.why, next: s.next ?? null, since: s.since, past: s.past, now: NP.sum(s.days || []), last: (s.days || []).slice(-1)[0] || null, picks: live ? live.picks : [], note: live ? live.note : "", stopPct: NP.RULE.stop, wide: this._wideView(s.wide, live) };
  }
  /** The pair's second form, on wide mornings only; `today`: this morning's spread against the usual one (null before 9:20). */
  _wideView(/** @type {ReadWide} */ w, /** @type {ReadLive | null} */ live) {
    if (!w) return null;
    const today = live && Number.isFinite(live.wide) ? live.wide : null;
    return { stage: w.stage, why: w.why, next: w.next ?? null, since: w.since, past: w.past, now: NP.sum(w.days || []), from: NP.RULE.wide, today, on: today !== null && today >= NP.RULE.wide };
  }
  jumpView(/** @type {string} */ today) {
    const s = this.docs.read(JUMP, null);
    if (!s || !s.forms) return null;
    const live = s.live && s.live.date === today ? s.live : null;
    const q = s.search;
    return {
      forms: s.forms.map((/** @type {Shape2} */ f) => ({ id: f.id, name: jumpName(f.id), stage: f.stage, why: f.why, next: f.next ?? null, since: f.since, past: f.past, now: NP.sum(/** @type {Parameters<typeof NP.sum>[0]} */ (f.days)) })),
      search: q ? { days: q.days, tried: q.tried, passed: q.passed, to: q.to } : null,
      picks: live ? live.picks : [],
      note: live ? live.note : "",
      stopPct: OJ.RULE.stop,
    };
  }
  rankView(/** @type {string} */ today) {
    const s = this.docs.read(RANK, null);
    if (!s || !s.forms || !s.forms.length) return null;
    const live = s.live && s.live.date === today ? s.live : null;
    return {
      learned: s.learned,
      forms: s.forms.map((/** @type {Shape2} */ f) => ({ id: f.id, at: f.at, stage: f.stage, why: f.why, next: f.next ?? null, since: f.since, past: f.past, now: DR.sum(/** @type {Parameters<typeof DR.sum>[0]} */ (f.days)) })),
      leans: s.leans ? s.leans[s.leans.length - 1] : null,
      picks: live ? live.picks : [],
      note: live ? live.note : "",
      odd: s.odd || null, // sessions left out: their stored bars are broken (robot/rescale.js)
    };
  }
  view() {
    const s = this.state();
    /** @type {Record<string, number>} */ const order = { proven: 0, trial: 1, retired: 2, dropped: 3 };
    const q = s.search;
    const today = istDate(this.now());
    return {
      at: s.at || null,
      scored: s.scored,
      running: this.running(),
      error: this.lastError,
      due: this.behind(),
      search: q ? { at: q.at, available: q.available, reason: q.reason || "", tried: q.tried, fair: q.fair || 0, positive: q.positive || 0, sessions: q.sessions, stocks: q.stocks, from: q.from, to: q.to, bestT: q.bestT ?? null, luck95: q.luck ? q.luck.all95 : null, passed: (q.passed || []).length, caution: q.caution || "" } : null,
      history: this.deep(),
      setups: [...(s.entries || [])].sort((a, z) => order[a.stage] - order[z.stage] || ((a.changed || a.since || "") < (z.changed || z.since || "") ? 1 : -1)).slice(0, 12).map((e) => ({ id: e.id, name: e.name, group: e.group, stage: e.stage, why: e.why, next: e.next ?? null, since: e.since, past: e.past, now: P.score(e.days) })),
      picks: s.live && s.live.date === today ? s.live.picks : [],
      note: s.live && s.live.date === today ? s.live.note : "",
      pair: this.pairView(today),
      jump: this.jumpView(today),
      rank: this.rankView(today),
      proven: (s.entries || []).filter((/** @type {ReadOut} */ e) => e.stage === "proven").length,
      trial: (s.entries || []).filter((/** @type {ReadOut} */ e) => e.stage === "trial").length,
    };
  }
}

module.exports = { SetupFactory, runJob, DOC, TAIL, PAIR, JUMP, RANK, RANK_MODEL };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./scanner").Scanner>} Scanner */
/** @typedef {InstanceType<typeof import("./widehistory").WideHistory>} WideHistory */
/** @typedef {import("./deephistory").StatusOut} StatusOut */
/** @typedef {import("./types/records").Stored} ReadDay */
/** @typedef {import("./types/records").Stored} ReadLive */
/** @typedef {import("./types/records").Stored} ReadOut */
/** @typedef {import("./types/records").Stored} ReadWideDay */
/** @typedef {import("./types/records").Stored} ReadWide */
/** @typedef {import("./factory-job").WorkPair} WorkPair */
/** @typedef {import("./factory-job").WorkRank} WorkRank */
/** @typedef {import("./market/nightpair").PickLong} PickLong */
/** @typedef {import("./market/nightpair").PickShort} PickShort */
/** @typedef {import("./market/proof").SettleOut} SettleOut */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {import("./types/market").Bar} Bar */
/** @typedef {NonNullable<ReturnType<SetupFactory["_exDates"]>>} ExDatesOut */
/** @typedef {NonNullable<ReturnType<SetupFactory["_rankAsk"]>>} RankAskOut */
/** @typedef {NonNullable<ReturnType<SetupFactory["state"]>>} StateOut */
/** @typedef {NonNullable<ReturnType<SetupFactory["view"]>>} ViewOut */
/** @typedef {{ docs: FileDocs, scanner?: Scanner | null, newest: () => string | null, deep?: () => StatusOut | null, before: (d: string) => unknown, isTradingDay?: (d: string) => boolean, exOn?: (d: string) => string[] | null, wide?: WideHistory | null, quotes?: ((list: string[]) => Promise<object>) | null, tell?: (a: Told) => void, publish?: () => unknown, job?: (input: unknown) => unknown, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ id: string, days: number, older: number, newer: number, t: number, pass: boolean }} Shape */
/** @typedef {{ id: string, group: string, k: number, since: string, days: unknown[], past: Past, stage: string, why: string, at: number, next: number }} Shape2 */
/** @typedef {{ days: number, from: string, to: string, gross: number, net: number, t: number, won: number, worst: number, stress: number }} Past */
/** @typedef {{ form?: string, stage?: string, symbol: string, side: string, over?: number, entry: number | null, stop: number, out?: string, at: string, habit?: number, gap?: number }} PickT */
/** @typedef {{ symbol: string, gap: number, range: number, cr: number, first: number, legs?: Float32Array, c?: number }} ByRow */
/** @typedef {{ symbol: string, habit: number, gap: number | null, last: number }} SeenRow */
/** @typedef {NonNullable<ReturnType<typeof OJ.formOf>>} OjForm */
/** @typedef {{ empty?: boolean, newest?: string, fresh?: import("./types/records").Stored, search?: import("./types/records").Stored, tails?: unknown }} JobOut what factory-job.js answers */
/** @typedef {{ open: number, last: number, upperCircuit: number, lowerCircuit: number }} Opening */
/** @typedef {{ id: string, kind: string, level: string, title: string, text?: string, symbol?: string, paper?: boolean, phone?: boolean }} Told */
