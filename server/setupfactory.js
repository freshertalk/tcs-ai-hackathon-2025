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

const DOC = "market/setup-factory.json";
const TAIL = "market/setup-tail.json";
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
   * @param before  (date) → the last session before a date                     @param tell a critical alert (as the sniper's)
   */
  constructor({ docs, scanner = null, newest, deep = () => null, before, isTradingDay = () => true, tell = () => {}, publish = () => {}, job = runJob, now = () => Date.now(), log = console }) {
    Object.assign(this, { docs, scanner, newest, deep, before, isTradingDay, tell, publish, job, now, log });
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
      const r = await this.job({ entries: alive.map(({ id, c, since }) => ({ id, c, since })), search });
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

  /* ------------------------------------------------------------------------------------------- live, once a minute */
  /** At a deciding time: which stocks each living set-up would trade now. @returns the number of picks, or null when it is not the time */
  minute() {
    const now = this.now();
    const today = istDate(now);
    const min = minuteOf(now);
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
      proven: (s.entries || []).filter((e) => e.stage === "proven").length,
      trial: (s.entries || []).filter((e) => e.stage === "trial").length,
    };
  }
}

module.exports = { SetupFactory, runJob, DOC, TAIL };
