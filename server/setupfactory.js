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

const DOC = "market/setup-factory.json";
const TAIL = "market/setup-tail.json";
const PAIR = "market/night-pair.json"; // the overnight pair's own record: { since, to, days, past, stage, why, next, tail, live }
const IST = 5.5 * 3600000;
const AGAIN = 20; // new sessions before the search runs again
const GROWN = 1.25; // …or this much more history than it saw
const JOB_MS = 60 * 60000;
const HEAP_MB = 3072;
const istDate = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minuteOf = (ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const tick = (x) => Math.round(Math.round(x / 0.05) * 5) / 100;

/** Run factory-job.js on this computer, with its own memory. @returns its result */
function runJob(input) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-factory-"));
  const files = { in: path.join(dir, "in.json"), out: path.join(dir, "out.json") };
  fs.writeFileSync(files.in, JSON.stringify(input), { mode: 0o600 });
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [`--max-old-space-size=${HEAP_MB}`, path.join(__dirname, "factory-job.js"), `--in=${files.in}`, `--out=${files.out}`], { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    let said = "";
    p.stderr.on("data", (x) => {
      said = (said + x).slice(-600);
    });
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
      return reject(new Error(`the evening search ended early (${code === null ? "stopped" : `code ${code}`})${said ? `: ${said.trim().split("\n").pop().slice(0, 160)}` : ""}`));
    });
  }).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
}

class SetupFactory {
  /**
   * @param newest  () → the newest session the one-year store holds in full, or null
   * @param deep    () → the older history's status { sessions, … } or null     @param scanner the live scanner (its states' bars)
   * @param exOn    (date) → the symbols on their ex-date that day (server/filings.js)
   * @param before  (date) → the last session before a date                     @param tell a critical alert (as the sniper's)
   */
  constructor({ docs, scanner = null, newest, deep = () => null, before, isTradingDay = () => true, exOn = () => [], tell = () => {}, publish = () => {}, job = runJob, now = () => Date.now(), log = console }) {
    Object.assign(this, { docs, scanner, newest, deep, before, isTradingDay, exOn, tell, publish, job, now, log });
    this._run = null;
    this.lastError = "";
  }

  state() {
    return this.docs.read(DOC, null) || { entries: [], tried: 0, scored: null, search: null, nights: 0, live: null };
  }
  _save(s) {
    this.docs.write(DOC, s);
    this.publish();
  }
  running() {
    return Boolean(this._run);
  }

  /** Why the search should run again now, or "". */
  searchDue(s = this.state()) {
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
    if ((this.docs.read(PAIR, null) || {}).to !== newest) return `the session of ${newest} is not on the overnight pair's record yet`;
    return this.searchDue(s);
  }

  /** The evening's work. One run at a time. @returns { searched, entries } */
  night({ search = null } = {}) {
    if (this._run) return this._run;
    this._run = this._night(search).finally(() => {
      this._run = null;
      this.publish();
    });
    this.publish();
    return this._run;
  }
  async _night(force) {
    const s = this.state();
    const search = force === null ? Boolean(this.searchDue(s)) : Boolean(force);
    const alive = (s.entries || []).filter((e) => e.stage === "trial" || e.stage === "proven");
    try {
      const r = await this.job({ entries: alive.map(({ id, c, since }) => ({ id, c, since })), search, ex: this._exDates(this.newest()) });
      if (!r || r.empty || !r.newest) throw new Error("there is no stored 5-minute history yet");
      const at = new Date(this.now()).toISOString();
      const old = this.state(); // the live half may have written while the job ran
      let next = P.settle(old, r.fresh || {});
      for (const e of next.entries) {
        const was = old.entries.find((x) => x.id === e.id);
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
      this._pairNight(r);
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

  /** { date: [symbols on their ex-date] }, with that day's added from the exchange's own list. Kept, so that the evening replays what the morning knew. */
  _exDates(date) {
    const s = this.docs.read(PAIR, null) || {};
    const ex = { ...(s.ex || {}) };
    let list = [];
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
  _pairNight({ newest, pair }) {
    const old = this.docs.read(PAIR, null) || {};
    const since = old.since || newest;
    const all = (pair && pair.days) || [];
    const have = new Set((old.days || []).map((d) => d.date));
    const days = [...(old.days || []), ...all.filter((d) => d.date > since && !have.has(d.date))].sort((a, z) => (a.date < z.date ? -1 : 1));
    // dropped is final; everything else is judged from its days alone, as one that had not passed (its costs were never cleared for sure)
    const v = old.stage === "dropped" || old.stage === "retired" ? { stage: old.stage, why: old.why, next: null } : P.judge({ group: "watch", k: 1, days });
    if (old.stage && old.stage !== v.stage) this.tell({ id: `pair:${v.stage}`, kind: "factory", level: "info", title: v.stage === "proven" ? "The overnight pair has proved itself" : `The overnight pair is ${v.stage}`, text: v.why, symbol: "", paper: v.stage !== "proven", phone: true });
    this.docs.write(PAIR, { ...old, since, to: newest, days, past: NP.sum(all.filter((d) => d.date <= since)), stage: v.stage, why: v.why, next: v.next, tail: { to: newest, stocks: (pair && pair.tail) || {} } });
  }

  /* ------------------------------------------------------------------------------------------- live, once a minute */
  /** At 9:20: today's overnight pair, on paper until it is proven. Asked again until 9:24 when bars are still missing. */
  _pairMinute(now, today, min) {
    if (min < NP.RULE.entryMin || min >= NP.RULE.entryMin + 5 || !this.scanner || !this.scanner.states || !this.isTradingDay(today)) return;
    const out = this.docs.read(PAIR, null) ? this._exDates(today)[today] || [] : [];
    const s = this.docs.read(PAIR, null);
    if (!s || !(s.stage === "trial" || s.stage === "proven") || (s.live && s.live.date === today && s.live.done)) return;
    const put = (live) => {
      this.docs.write(PAIR, { ...s, live: { date: today, picks: [], note: "", done: true, ...live } });
      this.publish();
    };
    if (!s.tail || s.tail.to !== this.before(today)) return put({ note: "Yesterday's session is not on record yet, so there is no pair today." });
    const seen = [];
    for (const [symbol, st] of this.scanner.states) {
      const past = s.tail.stocks[symbol];
      const first = (st.bars || []).find((b) => istDate(b.t) === today && minuteOf(b.t) === 555);
      if (past && first) seen.push({ symbol, habit: past.habit, gap: NP.nightOf(past.c, first.o), last: st.tick && st.tick.last > 0 ? st.tick.last : first.c });
    }
    if (seen.length < Math.max(NP.RULE.minStocks, Object.keys(s.tail.stocks).length * 0.8)) {
      if (min === NP.RULE.entryMin + 4) put({ note: "Too few stocks had their first bar by 9:24, so there is no pair today." });
      return;
    }
    const p = NP.pick(seen.filter((x) => !out.includes(x.symbol)));
    if (!p) return put({ note: "No pair today: no stock on one of the two sides did it again this morning." });
    const at = new Date(now).toISOString();
    const legOf = (x, side) => ({ symbol: x.symbol, side, entry: tick(x.last), stop: tick(x.last * (1 + ((side === "long" ? -1 : 1) * NP.RULE.stop) / 100)), habit: x.habit, gap: Math.round(x.gap * 100) / 100, at });
    const picks = [legOf(p.long, "long"), legOf(p.short, "short")];
    put({ picks });
    if (s.stage === "proven") this.tell({ id: `pair:${today}`, kind: "factory", level: "action", title: `Overnight pair: buy ${picks[0].symbol}, sell ${picks[1].symbol}`, text: `Both or neither, the same rupees each. Stops ₹${picks[0].stop} and ₹${picks[1].stop}, out before the square-off. Nothing is sent until you send it.`, symbol: picks[0].symbol, paper: false, phone: true });
  }

  /** At a deciding time: which stocks each living set-up would trade now. @returns the number of picks, or null when it is not the time */
  minute() {
    const now = this.now();
    const today = istDate(now);
    const min = minuteOf(now);
    this._pairMinute(now, today, min);
    const ti = W.TIMES.findIndex((T) => min >= T && min < T + 5);
    if (ti < 0 || !this.scanner || !this.scanner.states || !this.isTradingDay(today)) return null;
    const s = this.state();
    const live = s.live && s.live.date === today ? s.live : { date: today, done: [], picks: [], note: "" };
    if (live.done.includes(ti)) return null;
    const due = (s.entries || []).filter((e) => (e.stage === "trial" || e.stage === "proven") && e.c.ti === ti);
    const put = (more) => this._save({ ...this.state(), live: { ...live, ...more } });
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
    W.relate(seen);
    const at = new Date(now).toISOString();
    const picks = [];
    for (const e of due) {
      const lists = new Map([[`${e.c.idea}|${e.c.level}|${ti}|0`, W.candidates(W.IDEAS.find((i) => i.id === e.c.idea), e.c.level, seen)]]);
      for (const p of W.picksOf(e.c, lists, 0, 1)) {
        const st = this.scanner.states.get(p.x.symbol);
        const last = st.tick && st.tick.last > 0 ? st.tick.last : p.x.c;
        const z = W.STOPS.find((q) => q.id === e.c.stop);
        const risk = (last * Math.min(z.max, Math.max(z.min, z.atr * p.x.atr))) / 100;
        picks.push({ setup: e.id, name: e.name, stage: e.stage, symbol: p.x.symbol, side: p.s > 0 ? "long" : "short", entry: tick(last), stop: tick(last - p.s * risk), target: e.c.exit === "target" ? tick(last + p.s * 2 * risk) : null, exit: e.c.exit, at });
      }
    }
    put({ done: [...live.done, ti], picks: [...live.picks, ...picks], note: "" });
    for (const p of picks.filter((x) => x.stage === "proven")) this.tell({ id: `factory:${today}:${p.setup}:${p.symbol}`, kind: "factory", level: "action", title: `${p.symbol}: ${p.side} set-up`, text: `${p.name}. Near ₹${p.entry}, stop ₹${p.stop}${p.target ? `, target ₹${p.target}` : ""}. Nothing is sent until you send it.`, symbol: p.symbol, paper: false, phone: true });
    return picks.length;
  }

  /* ------------------------------------------------------------------------------------------- reading */
  pairView(today) {
    const s = this.docs.read(PAIR, null);
    if (!s) return null;
    const live = s.live && s.live.date === today ? s.live : null;
    return { stage: s.stage, why: s.why, next: s.next ?? null, since: s.since, past: s.past, now: NP.sum(s.days || []), last: (s.days || []).slice(-1)[0] || null, picks: live ? live.picks : [], note: live ? live.note : "", stopPct: NP.RULE.stop };
  }
  view() {
    const s = this.state();
    const order = { proven: 0, trial: 1, retired: 2, dropped: 3 };
    const q = s.search;
    const today = istDate(this.now());
    return {
      at: s.at || null,
      scored: s.scored,
      running: this.running(),
      error: this.lastError,
      due: this.behind(),
      search: q ? { at: q.at, available: q.available, reason: q.reason || "", tried: q.tried, fair: q.fair || 0, positive: q.positive || 0, sessions: q.sessions, stocks: q.stocks, from: q.from, to: q.to, bestT: q.bestT ?? null, luck95: q.luck ? q.luck.all95 : null, passed: (q.passed || []).length } : null,
      history: this.deep(),
      setups: [...(s.entries || [])].sort((a, z) => order[a.stage] - order[z.stage] || (a.changed || a.since < (z.changed || z.since) ? 1 : -1)).slice(0, 12).map((e) => ({ id: e.id, name: e.name, group: e.group, stage: e.stage, why: e.why, next: e.next ?? null, since: e.since, past: e.past, now: P.score(e.days) })),
      picks: s.live && s.live.date === today ? s.live.picks : [],
      note: s.live && s.live.date === today ? s.live.note : "",
      pair: this.pairView(today),
      proven: (s.entries || []).filter((e) => e.stage === "proven").length,
      trial: (s.entries || []).filter((e) => e.stage === "trial").length,
    };
  }
}

module.exports = { SetupFactory, runJob, DOC, TAIL, PAIR };
