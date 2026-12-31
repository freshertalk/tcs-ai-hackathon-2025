"use strict";
// The desk that learns every night (29 December 2026) — docs/architecture/46-odds-and-self-learning.md
//
// The bench (server/bench.js) hands over the stored year's set-up trades once a night, outside market hours. This service then
//   · keeps the race's odds table of the server's own bars (market/race.js)
//   · learns the weights of the grade's checks, and lets them count only while they beat the chosen ones on unseen sessions
//   · judges the kept ideas on the sessions after they were written down, drops the dead ones and writes down new ones
//   · asks the paid AI for ideas ONLY on need: a free place, no question in the last seven days, and something new to look at. The
//     question goes through the need gate (ai/need.js: one off switch, limits, breaker, meter). An answer is a rule in a fixed form; it
//     starts at zero like any other idea and counts for nothing until later sessions prove it
// It cannot place an order, raise a grade to A or change a limit. No timer of its own.

const G = require("./market/gradelearn");
const RACE = require("./market/race");

const DOC = "market/gradelab.json";
const DAY = 86400000;
const IST = 5.5 * 3600000;
const AI_EVERY = 7 * DAY;
const KEEP_DEAD = 60;
const KEEP_LOG = 60;
const pause = () => new Promise((r) => setImmediate(r)); // the site answers between two pieces of the night's work
const dateOf = (/** @type {number} */ ms) => new Date(ms + IST).toISOString().slice(0, 10);

const SYSTEM = `You help an intraday research desk for NSE (India) cash equities. Every night the desk replays its rule-based set-ups on stored prices, long and short, and measures the average result of a trade in percent after charges and slippage. You are shown those results by bands of eight readings, the ideas already on trial and those that failed.

Propose up to three NEW ideas. An idea is one rule on one reading: trades that meet it should do better, or worse, than trades that do not. It will be tested only on sessions that come after today, so an idea fitted to the past gains nothing.

Rules:
1. Use only the readings listed, a threshold inside the limits given for each, and one of the operators >= or <=.
2. Give a market reason why it should go on working, in one or two short plain sentences. Prefer few, well-reasoned ideas over many. An empty list is a good answer when nothing is worth a test.
3. Do not repeat an idea on trial, or one that failed, or a small change of either.
4. The figures are small and many differences are luck. Do not claim that an idea works, and promise no profit.`;
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["ideas"],
  properties: {
    ideas: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["fact", "op", "value", "side", "expect", "why"],
        properties: {
          fact: { type: "string", enum: Object.keys(G.FACTS) },
          op: { type: "string", enum: [">=", "<="] },
          value: { type: "number" },
          side: { type: "string", enum: ["both", "long", "short"] },
          expect: { type: "string", enum: ["better", "worse"] },
          why: { type: "string" },
        },
      },
    },
  },
};

class GradeLab {
  /**
   * @param docs the record store
   * @param ai   the AiService (modelChain, guard), optional; gate: the NeedGate, optional; ask: ai/mixture.js askOne (tests give their own)
   */
  constructor(/** @type {ConstructorArgs} */ { docs, ai = null, gate = null, ask = null, now = () => Date.now(), log = console }) {
    this.docs = docs;
    this.ai = ai;
    this.gate = gate;
    this.askWith = ask;
    this.now = now;
    this.log = log;
    this._kept = null;
  }

  _rec() {
    if (this._kept) return this._kept; // read by every pick of a list: from memory
    const r = this.docs ? this.docs.read(DOC, null) : null;
    this._kept = r && r.version === G.VERSION ? r : { version: G.VERSION, at: null, ideas: [], log: [] };
    return this._kept;
  }
  _write(/** @type {Rec} */ rec) {
    this._kept = rec;
    this.docs.write(DOC, rec);
  }
  /** Take over the record of a night worked out in the bench's own process (server/bench-job.js). */
  adopt(/** @type {Rec} */ rec) {
    if (rec && rec.version === G.VERSION) this._write(rec);
  }
  /** The race's table in use: tonight's own when enough sessions were stored, else the shipped one. */
  table() {
    const r = this._rec().race;
    return r && r.available && r.version === RACE.VERSION ? r.table : RACE.TABLE;
  }
  /** What the grade may use: { weights: { id: multiple } | null, ideas: [proven] }. */
  forGrade() {
    const r = this._rec();
    return { weights: r.trial && r.trial.use && r.checks ? Object.fromEntries(Object.entries(r.checks).map(([id, c]) => [id, c.mult])) : null, ideas: r.ideas.filter((/** @type {Idea} */ i) => i.state === "proven") };
  }
  /** A set-up's targets in the replayed year against chance, or null. */
  setup(/** @type {string} */ id) {
    return (this._rec().setups || []).find((/** @type {SetupsOfRow} */ s) => s.id === id) || null;
  }
  /**
   * The record in short, for a page: nothing of an account is in it.
   * @returns {Rec}
   */
  view() {
    const r = this._rec();
    if (!r.at) return { available: false };
    /** @type {Record<string, string>} */ const names = { market: "The market on the trade's side", daily: "The daily trend on its side", volume: "Volume above the usual", room: "Room left in the day's usual range", time: "Outside the midday hours" };
    return {
      available: true,
      at: r.at,
      sessions: r.sessions,
      trades: r.trades,
      checks: Object.entries(r.checks || {}).map(([id, c]) => ({ id, name: names[id] || id, effect: c.slope, t: c.t, mult: c.mult, word: c.t === null ? "too few to say" : c.t >= 2 ? "helps" : c.t <= -2 ? "points the wrong way" : "no difference shown" })),
      trial: r.trial,
      race: r.race ? { available: r.race.available, days: r.race.days, offBy: r.race.offBy } : null,
      setups: r.setups || [],
      ideas: r.ideas.map((/** @type {NightIdea | RecIdea} */ i) => ({ id: i.id, text: G.sayIdea(i), expect: i.expect, by: i.by, from: i.from, state: i.state, days: i.days || 0, need: G.RULE.ideaDays, effect: i.effect === undefined ? null : i.effect, t: i.t === undefined ? null : i.t, why: i.why, note: i.note || "" })),
      log: (r.log || []).slice(0, 12),
      askedAt: r.askedAt || null,
    };
  }
  /** The newest night's changes in one line, for the morning message; "" when nothing changed. */
  news() {
    const r = this._rec();
    const l = (r.log || []).filter((/** @type {NightLogRow} */ x) => x.night === r.night).map((/** @type {NightLogRow} */ x) => x.text);
    return l.length && r.at && this.now() - Date.parse(r.at) < 4 * DAY ? `Learned last night: ${l.slice(0, 3).join(" ")}` : "";
  }

  /** The night's work. @param rows gradelearn rowsOf over every stock  @param race race.js score(…) or null */
  async night(/** @type {{ rows: Bands[], race?: ScoreOut | null }} */ { rows, race = null }) {
    const was = this._rec();
    const dates = [...new Set(rows.map((r) => r.date))].sort();
    const at = new Date(this.now()).toISOString();
    if (!dates.length) return was;
    const last = dates[dates.length - 1];
    /** @type {string[]} */ const said = [];
    const checks = G.learnWeights(rows);
    await pause();
    const used = Boolean(was.trial && was.trial.use);
    const trial = G.trial(rows, used);
    await pause();
    if (trial.use && !used) said.push(`The learned weights now grade trades: on ${trial.days} sessions they had not seen they chose better than the hand-set ones.`);
    if (!trial.use && used) said.push("The hand-set weights grade trades again: the learned ones lost their lead.");
    const ideas = was.ideas.map((/** @type {Idea} */ i) => {
      const n = G.judgeIdea(i, rows);
      if (n.state !== i.state) said.push(`${n.state === "proven" ? "Proven" : "Dropped"}: ${G.sayIdea(n)}. ${n.note}`);
      return n.state === "dropped" && i.state !== "dropped" ? { ...n, until: last } : n;
    });
    const living = ideas.filter((/** @type {JudgeIdeaOut} */ i) => i.state !== "dropped");
    for (const i of await G.findIdeas(rows, ideas, G.RULE.byDesk - living.filter((/** @type {JudgeIdeaOut} */ x) => x.by === "desk").length, pause)) {
      ideas.push({ ...i, by: "desk", state: "trial", from: last, days: 0 });
      said.push(`New on trial: ${G.sayIdea(i)}.`);
    }
    const dead = ideas.filter((/** @type {Idea} */ i) => i.state === "dropped").slice(-KEEP_DEAD);
    const rec = {
      ...was,
      at,
      night: last,
      sessions: dates.length,
      trades: rows.length,
      checks,
      trial,
      race: race && race.available ? race : was.race || race,
      setups: G.setupsOf(rows),
      bands: G.bandsOf(rows),
      ideas: [...ideas.filter((/** @type {Idea} */ i) => i.state !== "dropped"), ...dead],
      log: [...said.map((text) => ({ at, night: last, text })), ...(was.log || [])].slice(0, KEEP_LOG),
    };
    this._write(rec);
    this.log.log(`[gradelab] learned from ${rows.length} replayed trades of ${dates.length} sessions; ${said.length ? said.join(" ") : "nothing changed"}`);
    return rec;
  }

  /**
   * Is the AI worth asking now? Returns { need, why }
   * @returns {{ need: boolean, free?: number, why: string }}
   */
  aiNeed() {
    const r = this._rec();
    const no = (/** @type {string} */ why) => ({ need: false, why });
    if (!r.at || !r.bands || r.sessions < G.RULE.minDays) return no("Too little has been measured to ask about.");
    if (r.askedAt && this.now() - Date.parse(r.askedAt) < AI_EVERY) return no("Asked less than seven days ago.");
    if (r.askedNight === r.night) return no("Nothing new since the last question.");
    const free = G.RULE.byAi - r.ideas.filter((/** @type {Idea} */ i) => i.by === "AI" && i.state === "trial").length;
    return free > 0 ? { need: true, free, why: `${free} place${free === 1 ? "" : "s"} for an AI idea ${free === 1 ? "is" : "are"} free.` } : no("Its ideas are still on trial.");
  }
  /** One question on need. A failure costs nothing but the question. @returns the ideas written down */
  async consult() {
    const need = this.aiNeed();
    if (!need.need || !this.ai || !this.gate) return [];
    const models = (this.ai.modelChain ? this.ai.modelChain() : []).filter((m) => !m.free).slice(0, 2);
    if (!models.length || !this.gate.may("research", "DESK").ok || !this.gate.begin("research", "DESK")) return [];
    const r = this._rec();
    const brief = {
      readings: Object.fromEntries(Object.entries(G.FACTS).map(([k, f]) => [k, { meaning: f.name, unit: k === "min" ? "minutes after midnight" : f.unit || "ratio", least: f.lo, most: f.hi }])),
      measured: { sessions: r.sessions, trades: r.trades, averageByBand: r.bands },
      checks: r.checks,
      setups: (r.setups || []).map((/** @type {SetupsOfRow} */ s) => ({ name: s.name, trades: s.n, targetReachedPct: s.hitPct, byChancePct: s.usualPct, avgPct: s.netPct })),
      onTrial: r.ideas.filter((/** @type {JudgeIdeaOut | NightIdea} */ i) => i.state !== "dropped").map((/** @type {JudgeIdeaOut | NightIdea} */ i) => G.sayIdea(i)),
      failed: r.ideas.filter((/** @type {JudgeIdeaOut | NightIdea} */ i) => i.state === "dropped").map((/** @type {number} */ i) => G.sayIdea(i)),
    };
    const t0 = this.now();
    let a = null;
    try {
      const ask = this.askWith || require("./ai/mixture").askOne;
      const run = () => ask(this.ai, models, { system: SYSTEM, user: `The desk's measurements, as JSON:\n${JSON.stringify(brief)}\n\nWhich ideas are worth a test?`, schema: SCHEMA, maxTokens: 1500, effort: "medium", timeoutSec: 90, fresh: true });
      a = await (this.ai.guard ? this.ai.guard.run({ need: true, route: "the nightly research" }, run) : run());
    } catch (err) {
      this.log.error(`[gradelab] the AI could not be asked: ${err && err.message ? err.message : err}`);
    } finally {
      this.gate.end();
    }
    const spec = (a && a.spec) || {};
    const ok = Boolean(a && a.data && Array.isArray(a.data.ideas));
    this.gate.note({ kind: "research", symbol: "", why: need.why, auto: true, provider: spec.provider, model: spec.model, name: spec.name, usage: (a && a.usage) || {}, ms: this.now() - t0, ok, error: ok ? "" : "no usable answer" });
    const now = this._rec(); // read again: the answer took its time
    /** @type {Idea[]} */ const kept = [];
    for (const x of ok ? a.data.ideas : []) {
      const i = G.cleanIdea(x);
      if (!i || kept.length >= need.free || [...now.ideas, ...kept].some((o) => o.id === i.id)) continue;
      kept.push({ ...i, by: "AI", state: "trial", from: now.night > dateOf(this.now()) ? now.night : dateOf(this.now()), days: 0 });
    }
    const at = new Date(this.now()).toISOString();
    this._write({ ...now, askedAt: at, askedNight: now.night, ideas: [...now.ideas, ...kept], log: [...kept.map((/** @type {Idea} */ i) => ({ at, night: now.night, text: `New on trial, from the AI: ${G.sayIdea(i)}.` })), ...(now.log || [])].slice(0, KEEP_LOG) });
    if (ok) this.log.log(`[gradelab] the AI proposed ${a.data.ideas.length} idea(s); ${kept.length} on trial from tomorrow`);
    return kept;
  }
}

module.exports = { GradeLab, DOC, SCHEMA };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./ai/need").NeedGate>} NeedGate */
/** @typedef {InstanceType<typeof import("./ai/service").AiService>} AiService */
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {import("./market/gradelearn").JudgeIdeaOut} JudgeIdeaOut */
/** @typedef {import("./market/gradelearn").SetupsOfRow} SetupsOfRow */
/** @typedef {import("./market/race").ScoreOut} ScoreOut */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {{ docs: FileDocs, ai?: AiService | null, gate?: NeedGate | null, ask?: number | null, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ version?: string, at?: string, ideas?: Idea[], log?: { at: string, night: string, text: string }[], night?: string, sessions?: number, trades?: number, checks?: Check[] | Checks, trial?: Trial, race?: Race | null, setups?: Setup[], bands?: Bands, askedAt?: string | null, askedNight?: string, available?: boolean }} Rec */
/** @typedef {{ id: string, fact?: string, op?: string, value?: number, side?: string | null, expect: string, why: string, by: string, state: string, from: string, days: number, effect?: number | null, t?: number | null, met?: number, text?: string, need?: number, note?: string }} Idea */
/** @typedef {{ id: string, name: string, effect: number | null, t: number | null, mult: number, word: string }} Check */
/** @typedef {{ market: MarketService, daily: Market, volume: Market, room: Market, time: Market }} Checks */
/** @typedef {{ slope: number | null, t: number | null, n: number, days: number, mult: number }} Market */
/** @typedef {{ use: boolean, days: number, need: number, chosen: number, learned: number, lead: number, t: number }} Trial */
/** @typedef {{ version: string, available: boolean, days: number, n: number, reason: string }} Race */
/** @typedef {{ id: string, name: string, n: number, days: number, hitPct: number, usualPct: number, t: number, netPct: number, word: string }} Setup */
/** @typedef {{ pace: number | PaceRow[], used: number | PaceRow[], min: number | PaceRow[], gap: number | PaceRow[], own: number | PaceRow[], vwap: number | PaceRow[], width: number | PaceRow[], range: number | PaceRow[], date?: string, id?: string, side?: string, net?: number, hit?: number, said?: number | null, mkt?: number | null, daily?: number }} Bands */
/** @typedef {{ from: number | null, to: number | null, trades: number, avgPct: number | null }} PaceRow */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<GradeLab["night"]>>>["ideas"]>[number]} NightIdea */
/** @typedef {NonNullable<NonNullable<ReturnType<GradeLab["_rec"]>>["ideas"]>[number]} RecIdea */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<GradeLab["night"]>>>["log"]>[number]} NightLogRow */
/** @typedef {NonNullable<ReturnType<GradeLab["view"]>>} ViewOut */
