"use strict";
// The AI strategist: plan checks, outcome scoring, the skills file, and the whole
// round trip against a FAKE Anthropic API (no network, no real key, no cost).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const { createApp } = require("../app");
const { SUPERADMIN_EMAIL } = require("../config");
const { checkPlan, AiService } = require("../ai/service");
const { scorePlan, summarize } = require("../ai/journal");
const { Playbook, SEED, MAX_LESSONS, LESSONS_HEAD } = require("../ai/playbook");
const { inThisHalf } = require("../ai/lessons");
const { FileDocs } = require("../docs");
const { analyze } = require("../market/analyze");
const { buildVerdict } = require("../market/verdict");
const { buildTape, fastRead } = require("../market/intraday");
const { replayDay, combine } = require("../market/replay");
const { surely } = require("./helpers/surely");

const KEY = "sk-ant-api03-TESTONLYtestonlyTESTONLY1234567890abcd"; // not a real key
const at = (/** @type {string} */ hhmm, date = "2026-11-12") => Date.parse(`${date}T${hhmm}:00+05:30`);

/* --------------------------------------------------------- outcome scoring */

const bar = (/** @type {string} */ t, /** @type {number} */ o, /** @type {number} */ h, /** @type {number} */ l, /** @type {number} */ c) => ({ t, o, h, l, c });
const longPlan = { side: "long", entry: 100, stop: 98, target: 104, entryType: "breakout" };

test("scoring: target first, stop first, and the unflattering tie-break", () => {
  assert.deepEqual(
    (({ status, r }) => ({ status, r }))(scorePlan(longPlan, [bar("a", 99, 100.5, 99, 100.2), bar("b", 100.2, 104.2, 100, 104)])),
    { status: "target", r: 2 }
  );
  assert.equal(scorePlan(longPlan, [bar("a", 99, 100.5, 99, 100.2), bar("b", 100, 100.4, 97.9, 98.2)]).r, -1);
  // one bar touches both the stop and the target → the stop is counted
  const both = scorePlan(longPlan, [bar("a", 99, 100.5, 99, 100.2), bar("b", 100, 104.5, 97.5, 103)]);
  assert.equal(both.status, "stop");
  assert.match(surely(both.note), /both touched/);
  // the bar that triggers the entry can also stop it out
  assert.equal(scorePlan(longPlan, [bar("a", 99.5, 100.2, 97.8, 98)]).status, "stop");
});

test("scoring: a gap through the stop loses more than 1R", () => {
  const r = scorePlan(longPlan, [bar("a", 99, 100.5, 99.5, 100.2), bar("b", 96, 96.5, 95, 95.5)]);
  assert.equal(r.status, "stop");
  assert.equal(r.r, -2, "filled at the open, 4 below the entry, with a planned risk of 2");
  assert.match(surely(r.note), /Gapped/);
});

test("scoring: never entered, still waiting, still open, and expired", () => {
  const quiet = [bar("a", 99, 99.8, 98.5, 99.2), bar("b", 99.2, 99.9, 99, 99.5)];
  assert.equal(scorePlan(longPlan, quiet).status, "pending");
  assert.equal(scorePlan(longPlan, quiet, { expire: true }).status, "not-triggered");
  assert.equal(scorePlan(longPlan, quiet, { expire: true }).r, null, "a plan that never traded has no result");
  const drifting = [bar("a", 99, 100.5, 99.5, 100.4), bar("b", 100.4, 101.5, 100, 101)];
  assert.deepEqual((({ status, r }) => ({ status, r }))(scorePlan(longPlan, drifting)), { status: "open", r: 0.5 });
  assert.deepEqual((({ status, r }) => ({ status, r }))(scorePlan(longPlan, drifting, { expire: true })), { status: "expired", r: 0.5 });
});

test("scoring: shorts are mirrored, pullbacks enter on the way back, at-market enters at once", () => {
  const short = { side: "short", entry: 100, stop: 102, target: 96, entryType: "breakout" };
  assert.equal(scorePlan(short, [bar("a", 101, 101.2, 99.8, 100), bar("b", 100, 100.5, 95.9, 96.2)]).status, "target");
  assert.equal(scorePlan(short, [bar("a", 101, 101.2, 99.8, 100), bar("b", 100, 102.1, 99.5, 101.8)]).r, -1);
  // a long pullback (buy lower): entered only when price comes DOWN to the entry
  const pull = { side: "long", entry: 100, stop: 98, target: 104, entryType: "pullback" };
  assert.equal(scorePlan(pull, [bar("a", 102, 103, 101, 102.5)], { expire: true }).status, "not-triggered");
  assert.equal(scorePlan(pull, [bar("a", 102, 102.5, 99.9, 100.5), bar("b", 100.5, 104.1, 100.2, 104)]).status, "target");
  // at-market: already in, so the first bar can resolve it
  assert.equal(scorePlan({ ...longPlan, entryType: "at_market" }, [bar("a", 100, 104.2, 99.5, 104)]).status, "target");
  assert.equal(scorePlan(/** @type {any} */ ({ side: "long", entry: 100, stop: 100, target: 104 }), []).status, "invalid");
});

test("the track record counts only plans that passed the checks and actually resolved", () => {
  const plan = (/** @type {string | null} */ status, /** @type {number | null | undefined} */ r = undefined, extra = {}) => ({ action: "long", checkStatus: "passed", outcome: status ? { status, r } : null, ...extra });
  const s = summarize(/** @type {any} */ ([{ plans: [plan("target", 2), plan("stop", -1), plan("expired", 0.4), plan("not-triggered", null), plan(null), plan("target", 3, { checkStatus: "rejected" }), { action: "no_trade" }] }]));
  assert.equal(s.total, 6);
  assert.equal(s.resolved, 3);
  assert.equal(s.rejected, 1);
  assert.equal(s.notTriggered, 1);
  assert.equal(s.pending, 1);
  assert.equal(s.avgR, 0.47);
  assert.equal(s.winRatePct, 67, "target + an expiry in profit, out of three");
  assert.equal(summarize([]).avgR, null);
});

/* -------------------------------------------------------------- plan checks */

const ctx = { last: 100, atr: 4, circuit: { upper: 110, lower: 90 }, session: { open: true, entries: true, label: "Morning session" } };
const good = { horizon: "intraday", action: "long", entry_type: "breakout", entry: 100.52, stop: 98.5, targets: [103, 105], rationale: "r", invalidation: "i" };

test("a coherent plan passes, and prices are rounded to the step of the price band", () => {
  const c = checkPlan(good, ctx);
  assert.equal(c.status, "passed", JSON.stringify(c.checks.filter((x) => !x.ok)));
  assert.equal(c.plan.entry, 100.52, "under 250 rupees NSE trades in steps of a paisa");
  assert.equal(c.plan.side, "long");
  assert.equal(c.plan.target, 103);
  assert.equal(c.plan.riskPerShare, 2.02);
  assert.equal(c.plan.rewardToRisk, 1.23);
  // 30 Dec 2026: at 1,500 rupees the step is 10 paise; a stop of 1,485.05 is not a price the exchange takes
  const dear = checkPlan({ ...good, entry: 1500.04, stop: 1485.07, targets: [1522.37, 1530.02] }, { ...ctx, last: 1499, atr: 30, circuit: { upper: 1650, lower: 1350 } });
  assert.deepEqual([dear.plan.entry, dear.plan.stop, ...dear.plan.targets], [1500, 1485.1, 1522.4, 1530]);
  assert.ok(c.checks.length >= 7);
});

test("incoherent or unsafe plans are rejected, each for a stated reason", () => {
  const failed = (/** @type {{ stop?: number | null | undefined; targets?: never[] | number[] | (number | null)[] | undefined; entry?: number | null | undefined; entry_type?: string | undefined; horizon?: string | undefined; action?: string | undefined; side?: string | null | undefined; rationale?: string | undefined; invalidation?: string | undefined; }} */ p, c = ctx) => {
    const r = checkPlan({ ...good, ...p }, c);
    assert.equal(r.status, "rejected", JSON.stringify(p));
    return r.checks.filter((x) => !x.ok).map((x) => x.name).join(" | ");
  };
  assert.match(failed({ stop: 101 }), /losing side/);
  assert.match(failed({ targets: [99] }), /beyond the entry/);
  assert.match(failed({ targets: [104, 103] }), /in order/);
  assert.match(failed({ targets: [112] }), /circuit/);
  assert.match(failed({ stop: 91 }), /Stop distance/);
  assert.match(failed({ stop: 100.4 }), /Stop distance/);
  assert.match(failed({ targets: [101] }), /at least as far as the stop/);
  assert.match(failed({ entry: 108, stop: 106, targets: [109.5] }), /within reach/);
  assert.match(failed({ entry_type: "at_market", entry: 102, stop: 100, targets: [105] }), /At market/);
  assert.match(failed({ entry_type: "pullback", entry: 102, stop: 100, targets: [105] }), /Pullback/);
  assert.match(failed({ entry: null }), /are given/);
  assert.match(failed({ targets: [] }), /are given/);
  assert.match(failed({ horizon: "swing", action: "short", entry: 99, stop: 102, targets: [94] }), /long-only/);
  assert.match(failed({}, { ...ctx, session: { open: true, entries: false, label: "Last hour — no fresh entries" } }), /entry window/);
});

test("no_trade is a valid answer; a closed market turns an intraday plan into a next-session note", () => {
  const n = checkPlan({ horizon: "swing", action: "no_trade", entry_type: "none", entry: null, stop: null, targets: [], rationale: "mixed", invalidation: "x" }, ctx);
  assert.equal(n.status, "no-trade");
  assert.equal(n.plan.entry, null);
  const closed = checkPlan(good, { ...ctx, session: { open: false, entries: false, label: "Market closed" } });
  assert.equal(closed.status, "passed");
  assert.match(closed.notes.join(" "), /next session/);
  // shorts intraday are fine
  assert.equal(checkPlan({ horizon: "intraday", action: "short", entry_type: "breakout", entry: 99.5, stop: 101.5, targets: [96.5], rationale: "", invalidation: "" }, ctx).status, "passed");
});

/* ------------------------------------------------------------ skills file */

test("the skills file: seeded, editable, capped, and lessons never overwrite the rules", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-pb-"));
  const pb = new Playbook({ docs: new FileDocs(dir) });
  assert.equal(pb.read(), SEED);
  assert.match(pb.read(), /No method wins every trade/);
  assert.deepEqual(pb.lessons(), []);

  pb.appendLessons(["Wait for the 5-minute close.  ", "", "Skip midday breakouts."], "2026-11-12");
  assert.deepEqual(pb.lessons(), ["2026-11-12: Wait for the 5-minute close.", "2026-11-12: Skip midday breakouts."]);
  assert.match(pb.read(), /No method wins every trade/, "the rules are still there");
  assert.ok(!/None yet/.test(pb.read()));

  for (let i = 0; i < MAX_LESSONS + 10; i += 1) pb.appendLessons([`lesson ${i}`], "2026-11-13");
  assert.equal(pb.lessons().length, MAX_LESSONS, "only the newest lessons are kept");
  assert.match(pb.lessons()[MAX_LESSONS - 1], /lesson 69$/);

  pb.write(`# My rules\n- one\n\n${LESSONS_HEAD}\n- kept`);
  assert.deepEqual(pb.lessons(), ["kept"]);
  assert.throws(() => pb.write("  "), /cannot be empty/);
  assert.throws(() => pb.write("x".repeat(30000)), /limited to/);
  assert.equal(pb.reset(), SEED);
});

/* ------------------------------------------------- fakes for the round trip */

const dayN = (/** @type {number} */ i) => new Date(Date.UTC(2023, 0, 2) + i * 86400000).toISOString().slice(0, 10);
/**
 * @param {number} n
 * @param {string} lastDate
 */
function history(n, lastDate, move = 1.6) {
  let s = 99;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648), s / 2147483648);
  const out = [];
  let p = 80;
  for (let i = 0; i < n; i += 1) {
    const o = p;
    p = p * (1 + (0.08 + (rnd() - 0.5) * move) / 100);
    out.push({ t: dayN(i), o, h: Math.max(o, p) * (1 + move / 400), l: Math.min(o, p) * (1 - move / 400), c: p, v: 400000 });
  }
  // end exactly on lastDate so "today" lines up with the injected clock
  const shift = (Date.parse(`${lastDate}T00:00:00Z`) - Date.parse(`${out[n - 1].t}T00:00:00Z`)) / 86400000;
  return out.map((c, i) => ({ ...c, t: new Date(Date.UTC(2023, 0, 2) + (i + shift) * 86400000).toISOString().slice(0, 10) }));
}
/**
 * @param {any[]} prices
 */
function tape(prices, date = "2026-11-12", from = 0) {
  return prices.map((/** @type {number} */ p, /** @type {number} */ i) => {
    const m = 9 * 60 + 15 + (from + i) * 5;
    const o = i === 0 ? p : prices[i - 1];
    return { t: `${date}T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00+0530`, o, h: Math.max(o, p) + 0.2, l: Math.min(o, p) - 0.2, c: p, v: 5000 };
  });
}

/**
 * A market service that answers from fixed data, using the real engines so the shapes are real.
 * @param {{ ms: any; }} clock
 */
function stubMarket(clock) {
  const m = /** @type {any} */ ({ calls: [], after: [], dailyAfter: [] });
  const candles = history(700, "2026-11-11");
  const pc = candles[candles.length - 1].c;
  const bars = tape(Array.from({ length: 16 }, (_, i) => pc * (1.001 + 0.0009 * i)));
  m.last = Math.round(pc * 1.0155 * 20) / 20;
  m.atr = surely(surely(analyze(candles, { chartBars: 1 }).levels).atr).value;
  const quote = { last: m.last, open: pc * 1.001, high: m.last + 0.3, low: pc * 0.999, prevClose: pc, volume: 300000, upperCircuit: Math.round(pc * 1.1), lowerCircuit: Math.round(pc * 0.9) };
  m.mode = () => "kite";
  m.verdict = async (/** @type {any} */ symbol) => {
    m.calls.push(`verdict ${symbol}`);
    return { symbol, source: "kite", stale: false, staleReason: "", at: new Date(clock.ms).toISOString(), quoteLive: true, quoteNote: "", tape: { ...buildTape(bars, { prevClose: pc }), today: true }, ...buildVerdict(/** @type {any} */ ({ analysis: analyze(candles, { chartBars: 1 }), candles, quote, intradayBars: bars, nowMs: clock.ms })) };
  };
  m.analysis = async (/** @type {any} */ symbol) => ({ symbol, source: "kite", barInProgress: false, ...analyze(candles, { chartBars: 60 }) });
  m.backtestAll = async () => ({ rows: [] });
  m.daily = async () => ({ candles: [...candles, ...m.dailyAfter] });
  // the newer parts of the market service the co-pilot, the news check and the debrief use
  m.pc = pc;
  m.candles = candles;
  m.card = null; // set to a scorecard to give the debrief a day to read
  m.scorecard = async (/** @type {{ costPct?: any }} */ opts = {}) => {
    m.calls.push(`scorecard ${opts.costPct === undefined ? "default" : opts.costPct}`);
    return m.card || { available: false, reason: "The watchlist is empty. Add the stocks you follow and their day is replayed here." };
  };
  m.context = async () => ({ available: true, tide: { score: 40, label: "Rising", summary: "Nifty is up 0.4% and above its open." }, nifty: { changePct: 0.4, fromOpenPct: 0.2 }, vix: { last: 13.2, changePct: -1.1 }, items: [], sectors: [], notes: [] });
  m.minute = null; // set to 1-minute bars to give the co-pilot a tape
  m.tape = async (/** @type {any} */ symbol, /** @type {any} */ interval) => {
    m.calls.push(`tape ${symbol} ${interval}`);
    if (!m.minute) return { available: false, reason: "none" };
    const tp = buildTape(m.minute, { prevClose: pc });
    /** @type {any} */ (tp).today = /** @type {any} */ (true);
    /** @type {any} */ (tp).step = /** @type {any} */ (1);
    return { available: true, step: 1, tape: tp, fast: fastRead(m.minute, { last: m.last }) };
  };
  m.flow = null;
  m.flowSnapshot = () => m.flow;
  m.nameOf = async () => "STATE BANK OF INDIA";
  m.quotes = async (/** @type {{ join: (arg0: string) => any; map: (arg0: (s: any) => any[]) => Iterable<readonly [PropertyKey, any]>; }} */ symbols) => {
    m.calls.push(`quotes ${symbols.join(",")}`);
    return { quotes: Object.fromEntries(symbols.map((/** @type {any} */ s) => [s, { ...quote, changePct: ((quote.last - pc) / pc) * 100 }])), live: true };
  };
  m.intradayOn = async (/** @type {any} */ symbol, /** @type {any} */ date) => {
    m.calls.push(`intradayOn ${symbol} ${date}`);
    return [...bars, ...m.after];
  };
  return m;
}

/** Anthropic's Messages API, faked: records what was sent, answers with whatever is queued. */
function fakeAnthropic() {
  const f = /** @type {any} */ ({ requests: /** @type {any} */ ([]), queue: [], fail: null, gate: null });
  f.fetch = async (/** @type {any} */ url, /** @type {{ headers: import("undici-types").HeadersInit | undefined; body: string; }} */ init) => {
    const headers = new Headers(/** @type {any} */ (init.headers));
    const body = JSON.parse(init.body);
    f.requests.push(/** @type {any} */ ({ url: String(url), key: headers.get("x-api-key") || String(headers.get("authorization") || "").replace(/^Bearer /, ""), beta: headers.get("anthropic-beta"), body }));
    const json = (/** @type {number} */ status, /** @type {{ type: string; error?: { type: any; message: any; }; id?: string; role?: string; model?: any; content?: any; stop_reason?: any; stop_sequence?: null; usage?: any; }} */ obj) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
    if (f.gate) await f.gate; // lets a test hold an answer back, as a slow model would
    if (f.fail) return json(f.fail.status, { type: "error", error: { type: f.fail.type, message: f.fail.message } });
    const next = f.queue.length ? f.queue.shift() : { text: "ok" };
    if (surely(next).status) return json(surely(next).status, { type: "error", error: { type: surely(next).type, message: surely(next).message } });
    const answer = {
      id: "msg_test",
      type: "message",
      role: "assistant",
      model: body.model,
      content: surely(next).content || [{ type: "text", text: surely(next).text !== undefined ? surely(next).text : JSON.stringify(surely(next).json) }],
      stop_reason: surely(next).stop || "end_turn",
      stop_sequence: null,
      usage: surely(next).usage || { input_tokens: 4200, output_tokens: 650 },
    };
    if (!body.stream) return json(200, answer);
    // the same answer, as the events of a stream
    const text = answer.content[0].text;
    const events = [
      { type: "message_start", message: { ...answer, content: [], stop_reason: null, usage: { ...answer.usage, output_tokens: 1 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: answer.stop_reason, stop_sequence: null }, usage: { output_tokens: answer.usage.output_tokens } },
      { type: "message_stop" },
    ];
    return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
  };
  return f;
}

const strategyJson = (/** @type {{ horizon: string; action: string; entry_type: string; entry: any; stop: number; targets: number[]; rationale: string; invalidation: string; }[] | { action: string; entry_type: string; entry: null; stop: null; targets: never[]; horizon: string; rationale: string; invalidation: string; }[]} */ plans, extra = {}) => ({
  stance: "bullish",
  confidence: "medium",
  summary: "Above VWAP and the opening range; trend frames agree.",
  evidence: ["Price above VWAP", "Opening range cleared"],
  plans,
  risks: ["No view of news or results."],
  would_change_my_mind: ["A 5-minute close back under VWAP."],
  skills_used: ["VWAP is the day's fair price"],
  ...extra,
});

async function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-ai-"));
  const clock = { ms: at("10:32") };
  const market = stubMarket(clock);
  const claude = fakeAnthropic();
  let nonce = "";
  const made = createApp({
    dataDir: dir,
    buildDir: path.join(dir, "no-build"),
    env: { SETUP_TOKEN: "tok" },
    google: () => ({
      authUrl: ({ state, nonce: n }) => ((nonce = n), `https://accounts.google.com/fake?state=${state}`),
      exchange: async (code) => ({ email: code, emailVerified: true, name: "T", picture: "", nonce }),
    }),
    holidayFetch: async () => {
      throw new Error("no network");
    },
    market,
    aiFetch: claude.fetch,
    now: () => clock.ms,
  });
  made.ai.log = /** @type {any} */ ({ log() {}, error() {} });
  const server = await new Promise((res) => {
    const s = made.app.listen(0, "127.0.0.1", () => res(s));
  });
  const port = server.address().port;
  const request = (/** @type {string} */ method, /** @type {string} */ url, /** @type {{ cookie?: string, body?: any, headers?: Record<string, string>, csrf?: boolean }} */ { cookie, body } = {}) =>
    new Promise((resolve, reject) => {
      const h = {};
      if (cookie) h.cookie = cookie;
      if (method !== "GET") h["x-requested-with"] = "vpt";
      let payload;
      if (body !== undefined) {
        payload = JSON.stringify(body);
        h["content-type"] = "application/json";
        h["content-length"] = Buffer.byteLength(payload);
      }
      const r = http.request({ host: "127.0.0.1", port, method, path: url, headers: h }, (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => {
          let json = null;
          try {
            json = JSON.parse(text);
          } catch (_) {
            /* not JSON */
          }
          resolve({ status: res.statusCode, headers: res.headers, json, text, jar: (res.headers["set-cookie"] || []).map((c) => c.split(";")[0]).filter((c) => !/=$/.test(c)).join("; ") });
        });
      });
      r.on("error", reject);
      if (payload) r.write(payload);
      r.end();
    });
  await request("POST", "/api/setup", { body: { token: "tok", googleClientId: "1234567890-abcdefgh.apps.googleusercontent.com", googleClientSecret: "GOCSPX-secret-secret" } });
  const start = await request("GET", "/api/auth/google/start");
  const state = new URL(start.headers.location).searchParams.get("state");
  const cb = await request("GET", `/api/auth/google/callback?state=${state}&code=${encodeURIComponent(SUPERADMIN_EMAIL)}`, { cookie: start.jar });
  return { dir, clock, market, claude, made, request, port, admin: cb.jar, close: () => new Promise((r) => server.close(r)) };
}

/* ---------------------------------------------------------- the round trip */

test("without a key the desk still works: the AI says it is off and spends nothing", async (t) => {
  const s = await boot();
  t.after(s.close);
  const st = (await s.request("GET", "/api/admin/ai/status", { cookie: s.admin })).json;
  assert.equal(st.configured, false);
  assert.equal(st.keyHint, "");
  assert.equal(st.model, "claude-sonnet-5-5"); // the default model

  const r = await s.request("POST", "/api/admin/ai/strategy/SBIN", { cookie: s.admin, body: { horizon: "both" } });
  assert.equal(r.status, 409);
  assert.equal(r.json.error, "not_configured");
  assert.equal(s.claude.requests.length, 0, "no call to Anthropic");
  assert.equal(s.market.calls.length, 0, "and no market data fetched for a request that cannot be answered");

  // the skills file and an (empty) journal are readable without a key; scoring runs without one too
  assert.match((await s.request("GET", "/api/admin/ai/skills", { cookie: s.admin })).json.text, /Risk first/);
  const rev = (await s.request("POST", "/api/admin/ai/review", { cookie: s.admin })).json;
  assert.equal(rev.learned, false);
  assert.equal(s.claude.requests.length, 0);
});

test("every AI route needs a signed-in admin", async (t) => {
  const s = await boot();
  t.after(s.close);
  for (const [m, p] of [["GET", "/api/admin/ai/status"], ["PUT", "/api/admin/ai/settings"], ["POST", "/api/admin/ai/test"], ["POST", "/api/admin/ai/strategy/SBIN"], ["GET", "/api/admin/ai/journal"], ["POST", "/api/admin/ai/review"], ["GET", "/api/admin/ai/skills"], ["PUT", "/api/admin/ai/skills"], ["POST", "/api/admin/ai/skills/reset"]]) {
    assert.equal((await s.request(m, p, { body: m === "GET" ? undefined : {} })).status, 401, `${m} ${p}`);
  }
});

test("the API key is write-only: validated, stored encrypted, never sent back", async (t) => {
  const s = await boot();
  t.after(s.close);
  const put = (/** @type {{ apiKey?: string; model?: string; clear?: boolean; }} */ body) => s.request("PUT", "/api/admin/ai/settings", { cookie: s.admin, body });
  assert.equal((await put({ apiKey: "not-a-key" })).status, 400);
  assert.match((await put({ apiKey: "sk-ant-admin01-AAAAAAAAAAAAAAAAAAAAAAAA" })).json.message, /Admin API key/);
  assert.equal((await put({ model: "gpt-4" })).status, 400);

  const ok = await put({ apiKey: KEY, model: "claude-sonnet-5-5" });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.configured, true);
  assert.equal(ok.json.model, "claude-sonnet-5-5");
  assert.equal(ok.json.keyHint, `${KEY.slice(0, 10)}…${KEY.slice(-4)}`);
  for (const p of ["/api/admin/ai/status", "/api/admin/settings", "/api/admin/ai/journal", "/api/admin/ai/skills"]) {
    assert.ok(!(await s.request("GET", p, { cookie: s.admin })).text.includes(KEY), `${p} must not contain the key`);
  }
  assert.ok(!ok.text.includes(KEY));
  assert.ok(!fs.readFileSync(path.join(s.dir, "db.json"), "utf8").includes(KEY), "not in the database file in clear text");

  // "Test": a tiny request with the stored key; a rejected key is reported, not thrown
  let tested = (await s.request("POST", "/api/admin/ai/test", { cookie: s.admin })).json;
  assert.equal(tested.test.ok, true);
  assert.equal(s.claude.requests[0].key, KEY);
  assert.equal(s.claude.requests[0].body.max_tokens, 16);
  s.claude.fail = /** @type {any} */ ({ status: 401, type: "authentication_error", message: "invalid x-api-key" });
  tested = (await s.request("POST", "/api/admin/ai/test", { cookie: s.admin })).json;
  assert.equal(tested.test.ok, false);
  assert.match(tested.test.message, /rejected the API key/);
  assert.equal(tested.lastTest.ok, false);

  const gone = await put({ clear: true });
  assert.equal(gone.json.configured, false);
  assert.equal(gone.json.model, "claude-sonnet-5-5", "the model choice survives removing the key");
});

test("a strategy: the brief sent, the request shape, the checks applied, the journal entry", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.request("PUT", "/api/admin/ai/settings", { cookie: s.admin, body: { apiKey: KEY } });
  const L = s.market.last;
  const A = s.market.atr;
  const r5 = (/** @type {number} */ x) => Math.round(x * 20) / 20;
  s.claude.queue.push(/** @type {any} */ ({
    json: strategyJson([
      { horizon: "intraday", action: "long", entry_type: "at_market", entry: L, stop: r5(L - 0.5 * A), targets: [r5(L + 0.6 * A), r5(L + 1.1 * A)], rationale: "Trend day.", invalidation: "Back under VWAP." },
      // a nonsense swing plan: the stop is above the entry
      { horizon: "swing", action: "long", entry_type: "breakout", entry: r5(L + 0.2 * A), stop: r5(L + 1.5 * A), targets: [r5(L + 3 * A)], rationale: "x", invalidation: "y" },
    ]),
  }));
  const r = await s.request("POST", "/api/admin/ai/strategy/SBIN", { cookie: s.admin, body: { horizon: "both" } });
  assert.equal(r.status, 200, r.text);
  const out = r.json;
  assert.equal(out.symbol, "SBIN");
  assert.equal(out.stance, "bullish");
  assert.equal(out.model, "claude-sonnet-5-5");
  assert.equal(out.plans.length, 2);
  assert.equal(out.plans[0].checkStatus, "passed", JSON.stringify(out.plans[0].checks.filter((/** @type {{ ok: any; }} */ c) => !c.ok)));
  assert.equal(out.plans[1].checkStatus, "rejected");
  assert.ok(out.plans[1].checks.some((/** @type {{ ok: any; name: string; }} */ c) => !c.ok && /losing side/.test(c.name)));
  assert.deepEqual(out.usage, { inputTokens: 4200, outputTokens: 650, cacheReadTokens: 0 });
  assert.ok(!r.text.includes(KEY));

  // what went to Anthropic
  /**
   * @type {{ url: string; key: unknown; body: { model: unknown; output_config: { format: { type: unknown; }; effort: unknown; }; fallbacks: unknown; temperature: unknown; thinking: unknown; tool_choice: unknown; system: string; messages: { content: any; }[]; }; beta: string; }}
   */
  const q = s.claude.requests[0];
  assert.match(q.url, /^https:\/\/api\.anthropic\.com\/v1\/messages/);
  assert.equal(q.key, KEY);
  assert.equal(q.body.model, "claude-sonnet-5-5");
  assert.equal(q.body.output_config.format.type, "json_schema");
  assert.equal(q.body.output_config.effort, "high");
  assert.equal(q.body.fallbacks, "default");
  assert.match(q.beta, /server-side-fallback-2026-07-01/);
  assert.equal(q.body.temperature, undefined, "sampling parameters are rejected by current models");
  assert.equal(q.body.thinking, undefined, "thinking is adaptive by default; no budget is sent");
  assert.equal(q.body.tool_choice, undefined);
  assert.match(q.body.system, /never place orders/);
  const user = q.body.messages[0].content;
  assert.match(user, /Trading-skills file/);
  assert.match(user, /No method wins every trade/);
  const brief = JSON.parse(user.split("Brief for SBIN:\n\n")[1].split("\n\n---")[0]);
  assert.equal(brief.symbol, "SBIN");
  assert.equal(brief.dataSource, "Zerodha Kite");
  assert.equal(brief.price.last, L);
  assert.equal(brief.session.phase, "morning");
  assert.ok(brief.ruleEngine.intraday.call && brief.ruleEngine.swing.stance && brief.ruleEngine.longTerm.stance);
  assert.equal(brief.last30DailyBars.rows.length, 30);
  assert.equal(brief.todayTape5min.rows.length, 16);
  assert.ok(brief.circuit.upper > L);
  assert.ok(!/@|gmail|Vinay/i.test(user), "nothing personal is sent");

  // the same request again within a minute is not paid for twice
  const again = await s.request("POST", "/api/admin/ai/strategy/SBIN", { cookie: s.admin, body: { horizon: "both" } });
  assert.equal(again.json.repeated, true);
  // 30 Dec 2026: the nonsense plan was asked for once more with the reason (the fake had no second answer, so the first stands)
  assert.equal(s.claude.requests.length, 2);
  assert.match(s.claude.requests[1].body.messages[0].content, /its plan did not pass:\n- swing: stop is on the losing side of the entry/);

  const j = (await s.request("GET", "/api/admin/ai/journal?symbol=SBIN", { cookie: s.admin })).json;
  assert.equal(j.entries.length, 1);
  assert.equal(j.entries[0].id, out.id);
  assert.equal(j.stats.rejected, 1);
  assert.equal(j.stats.pending, 1);
});

test("failures are explained and nothing is journaled: refusal, bad key, cut-off, garbage", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.request("PUT", "/api/admin/ai/settings", { cookie: s.admin, body: { apiKey: KEY } });
  const go = (/** @type {string} */ sym) => s.request("POST", `/api/admin/ai/strategy/${sym}`, { cookie: s.admin, body: { horizon: "intraday" } });

  s.claude.queue.push(/** @type {any} */ ({ text: "", stop: "refusal" }));
  let r = await go("AAA");
  assert.equal(r.status, 422);
  assert.match(r.json.message, /declined/);

  s.claude.queue.push(/** @type {any} */ ({ text: '{"stance":"bull', stop: "max_tokens" }));
  r = await go("BBB");
  assert.equal(r.json.error, "truncated");

  s.claude.queue.push(/** @type {any} */ ({ text: "this is not json" }));
  r = await go("CCC");
  assert.equal(r.json.error, "bad_output", r.text);

  s.claude.fail = /** @type {any} */ ({ status: 401, type: "authentication_error", message: "invalid x-api-key" });
  r = await go("DDD");
  assert.equal(r.status, 401);
  assert.match(r.json.message, /rejected the API key/);
  s.claude.fail = /** @type {any} */ ({ status: 429, type: "rate_limit_error", message: "slow down" });
  r = await go("EEE");
  assert.equal(r.status, 429);
  assert.ok(!r.text.includes(KEY));

  assert.equal((await s.request("GET", "/api/admin/ai/journal", { cookie: s.admin })).json.entries.length, 0);
  assert.equal((await s.request("POST", "/api/admin/ai/strategy/%3Cb%3E", { cookie: s.admin, body: {} })).status, 400);
});

test("score and learn: outcomes come from prices, lessons need 20 results over 10 days, are written to the skills file and are then only tried", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.request("PUT", "/api/admin/ai/settings", { cookie: s.admin, body: { apiKey: KEY } });
  const L = s.market.last;
  const A = s.market.atr;
  const r5 = (/** @type {number} */ x) => Math.round(x * 20) / 20;
  const stop = r5(L - 0.5 * A);
  const target = r5(L + 0.6 * A);
  const plan = { horizon: "intraday", action: "long", entry_type: "at_market", entry: L, stop, targets: [target], rationale: "Trend day.", invalidation: "Under VWAP." };
  for (const sym of ["AAA", "BBB", "CCC"]) {
    s.claude.queue.push(/** @type {any} */ ({ json: strategyJson([plan]) }));
    const r = await s.request("POST", `/api/admin/ai/strategy/${sym}`, { cookie: s.admin, body: { horizon: "intraday" } });
    assert.equal(r.json.plans[0].checkStatus, "passed", JSON.stringify(r.json.plans[0].checks.filter((/** @type {{ ok: any; }} */ c) => !c.ok)));
  }
  assert.equal(s.claude.requests.length, 3);

  // later the same morning: price runs to the target (bars that begin after 10:32)
  s.market.after = tape([L + 0.2 * A, L + 0.45 * A, target + 0.3], "2026-11-12", 16);
  s.clock.ms = at("11:10");
  // three results of one day teach nothing yet
  const early = (await s.request("POST", "/api/admin/ai/review", { cookie: s.admin })).json;
  assert.deepEqual([early.scored, early.newOutcomes, early.learned], [3, 3, false]);
  assert.match(early.why, /Only 3 newly finished plans on 1 day\. Lessons are drawn from at least 20 plans over 10 different days/);
  assert.equal(s.claude.requests.length, 3, "the model was not asked");
  // 18 more finished plans, two a day on the nine days before
  const journal = s.made.ai.journal;
  for (let i = 0; i < 18; i += 1) {
    const like = structuredClone(journal.all()[journal.all().length - 1]);
    journal.entries.unshift({ ...like, id: `old${i}`, at: new Date(at("10:32") - (1 + Math.floor(i / 2)) * 86400000).toISOString(), learnedAt: null });
  }
  // nothing has been learned yet and the model has not been asked
  s.claude.queue.push(/** @type {any} */ ({ json: { observation: "Three trend-day longs taken above VWAP all reached target; three trades prove little.", lessons: ["Keep taking at-market longs only while price holds above VWAP (3 of 3 here)."] } }));
  const rev = (await s.request("POST", "/api/admin/ai/review", { cookie: s.admin })).json;
  assert.equal(rev.scored, 0);
  assert.equal(rev.newOutcomes, 21);
  assert.equal(rev.learned, true);
  assert.equal(rev.stats.target, 21);
  assert.equal(rev.stats.winRatePct, 100);
  assert.ok(rev.stats.avgR > 1);
  assert.equal(rev.lessonsAdded.length, 1);
  assert.match(rev.observation, /prove little/);

  // the learning request carried the scored outcomes, not prices to predict
  /**
   * @type {{ body: { system: string; messages: { content: string; }[]; output_config: { effort: unknown; }; }; }}
   */
  const q = s.claude.requests[3];
  assert.match(q.body.system, /scoring was done by arithmetic/);
  assert.match(q.body.messages[0].content, /"result":"target"/);
  assert.equal(q.body.output_config.effort, "medium");

  const skills = (await s.request("GET", "/api/admin/ai/skills", { cookie: s.admin })).json;
  assert.equal(skills.lessons, 1);
  assert.match(skills.text, /2026-11-12: Keep taking at-market longs only while price holds above VWAP/);
  assert.match(skills.text, /Risk first/, "the rules above the lessons are untouched");

  assert.equal(skills.trials.trying.length, 1, "it is tried from now on: there are 21 plans over 10 days to compare with");

  // it goes into about half of the strategy requests, as a lesson on trial, and the plan remembers it
  s.clock.ms = at("11:20");
  const given = [];
  for (const sym of ["DDD", "EEE", "FFF", "GGG", "HHH", "III"]) {
    s.claude.queue.push(/** @type {any} */ ({ json: strategyJson([{ ...plan, action: "no_trade", entry_type: "none", entry: null, stop: null, targets: [] }], { stance: "neutral" }) }));
    const e = (await s.request("POST", `/api/admin/ai/strategy/${sym}`, { cookie: s.admin, body: { horizon: "intraday" } })).json;
    const sent = s.claude.requests[s.claude.requests.length - 1].body.messages[0].content;
    const has = /Keep taking at-market longs only while price holds above VWAP/.test(sent);
    assert.equal(/## Lessons being tried \(not proven\)/.test(sent), has);
    assert.match(sent, /Risk first/, "the rules are always sent");
    assert.equal(e.lessons.length, has ? 1 : 0);
    assert.equal(has, inThisHalf(skills.trials.trying.length && s.made.ai.lessons.live()[0].id, `${sym}|2026-11-12`));
    given.push(has);
  }
  assert.equal(given.length, 6);

  // a second review finds nothing new and does not call the model again
  const before = s.claude.requests.length;
  const rev2 = (await s.request("POST", "/api/admin/ai/review", { cookie: s.admin })).json;
  assert.equal(rev2.learned, false);
  assert.equal(rev2.newOutcomes, 0);
  assert.match(rev2.why, /at least 20/);
  assert.equal(s.claude.requests.length, before);

  // editing and resetting the skills file
  const put = await s.request("PUT", "/api/admin/ai/skills", { cookie: s.admin, body: { text: "# Mine\n- only trade the first hour" } });
  assert.match(put.json.text, /only trade the first hour/);
  assert.equal((await s.request("PUT", "/api/admin/ai/skills", { cookie: s.admin, body: { text: "" } })).status, 400);
  const long = `# Mine\n${"- only trade the first hour\n".repeat(700)}`;
  assert.equal((await s.request("PUT", "/api/admin/ai/skills", { cookie: s.admin, body: { text: long } })).status, 200, "a file of 20,000 characters is saved (31 Dec 2026: refused at 10 KB)");
  assert.match((await s.request("POST", "/api/admin/ai/skills/reset", { cookie: s.admin })).json.text, /No method wins every trade/);
});

test("a losing plan is scored as a loss, and a stop-out is what the model is told", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.request("PUT", "/api/admin/ai/settings", { cookie: s.admin, body: { apiKey: KEY } });
  const L = s.market.last;
  const A = s.market.atr;
  const r5 = (/** @type {number} */ x) => Math.round(x * 20) / 20;
  s.claude.queue.push(/** @type {any} */ ({ json: strategyJson([{ horizon: "intraday", action: "long", entry_type: "at_market", entry: L, stop: r5(L - 0.5 * A), targets: [r5(L + 0.6 * A)], rationale: "r", invalidation: "i" }]) }));
  await s.request("POST", "/api/admin/ai/strategy/AAA", { cookie: s.admin, body: { horizon: "intraday" } });
  s.market.after = tape([L - 0.2 * A, L - 0.7 * A], "2026-11-12", 16);
  s.clock.ms = at("11:00");
  const rev = (await s.request("POST", "/api/admin/ai/review", { cookie: s.admin })).json;
  assert.equal(rev.stats.stop, 1);
  assert.equal(rev.stats.avgR, -1);
  assert.equal(rev.stats.winRatePct, 0);
  assert.equal(rev.learned, false, "one result is not enough to learn from");
  const e = (await s.request("GET", "/api/admin/ai/journal", { cookie: s.admin })).json.entries[0];
  assert.equal(e.plans[0].outcome.status, "stop");
  assert.equal(e.plans[0].outcome.r, -1);
});

test("the AI folder cannot trade: no broker, order or portfolio code, and it never runs on a timer", () => {
  const dir = path.join(__dirname, "..", "ai");
  for (const f of fs.readdirSync(dir)) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    assert.ok(!/kite\.trade|\/orders|place_order|placeOrder|\/gtt|\/portfolio|\/margins/i.test(src), `${f} must not touch a broker`);
    assert.ok(!/setInterval|setTimeout|cron/i.test(src), `${f} must only run on request`);
  }
});

test("AiService can be built without a market connection and reports honestly", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-ai2-"));
  const store = { data: { settings: /** @type {Record<string, any>} */ ({}) }, /**
     * @param {(data: { settings: Record<string, any> }) => void} fn
     */
 /**
     * @param {(data: { settings: Record<string, any> }) => void} fn
     */
 update(fn) { fn(this.data); } };
  const ai = new AiService(/** @type {any} */ ({ dir, store, secrets: { encrypt: (/** @type {any} */ x) => `enc:${x}`, decrypt: (/** @type {string | any[]} */ x) => x.slice(4) }, market: {} }));
  assert.equal(ai.configured(), false);
  ai.setSettings({ apiKey: KEY });
  assert.equal(ai.configured(), true);
  assert.ok(!JSON.stringify(ai.status()).includes(KEY));
  assert.equal(ai.status().stats.total, 0);
});

/* -------------------------------------------------------------- world brief */

const worldJson = {
  mood: "risk_on",
  headline: "US closed higher; crude steady.",
  cues: [
    { name: "S&P 500", value: "not found", change: "+0.6%", as_of: "11 Nov close", read: "positive" },
    { name: "Brent crude", value: "$71", change: "", as_of: "12 Nov morning", read: "neutral" },
  ],
  india_read: "Overseas cues lean supportive for the open.",
  sectors: [{ sector: "IT", bias: "tailwind", why: "Nasdaq strength" }],
  events: ["US CPI at 7:00 PM IST"],
  caveats: ["Asian indices were not found"],
};
const searchBlocks = [
  { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "S&P 500 close" } },
  {
    type: "web_search_tool_result",
    tool_use_id: "srvtoolu_1",
    content: [
      { type: "web_search_result", url: "https://example.com/other", title: "Other page", encrypted_content: "y", page_age: null },
      { type: "web_search_result", url: "https://example.com/us-close", title: "Wall Street closes higher", encrypted_content: "x", page_age: "3 hours ago" },
    ],
  },
  { type: "text", text: "US stocks closed higher: the S&P 500 rose 0.6%. ", citations: [{ type: "web_search_result_location", url: "https://example.com/us-close", title: "Wall Street closes higher", cited_text: "rose 0.6%", encrypted_index: "e1" }] },
  { type: "text", text: "Brent crude was near $71." },
];

test("world brief: a web search, then a fixed shape — stored, reused, shown to the strategist, and only 'today' for a day", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.request("PUT", "/api/admin/ai/settings", { cookie: s.admin, body: { apiKey: KEY } });
  assert.equal((await s.request("GET", "/api/admin/ai/world", { cookie: s.admin })).json.brief, null);

  // the search turn pauses once, then finishes; a third request puts the text into shape
  s.claude.queue.push(/** @type {any} */ ({ content: [searchBlocks[0]], stop: "pause_turn", usage: { input_tokens: 900, output_tokens: 40, server_tool_use: { web_search_requests: 1, web_fetch_requests: 0 } } }));
  s.claude.queue.push(/** @type {any} */ ({ content: searchBlocks.slice(1), usage: { input_tokens: 15000, output_tokens: 420, server_tool_use: { web_search_requests: 2, web_fetch_requests: 0 } } }));
  s.claude.queue.push(/** @type {any} */ ({ json: worldJson }));
  const r = await s.request("POST", "/api/admin/ai/world", { cookie: s.admin, body: {} });
  assert.equal(r.status, 200, r.text);
  const b = r.json.brief;
  assert.equal(b.mood, "risk_on");
  assert.equal(b.headline, "US closed higher; crude steady.");
  assert.equal(b.indiaRead, "Overseas cues lean supportive for the open.");
  assert.deepEqual(b.cues[0], { name: "S&P 500", value: "not found", change: "+0.6%", asOf: "11 Nov close", read: "positive" });
  assert.match(b.text, /S&P 500 rose 0\.6%\. Brent crude was near \$71\./);
  assert.deepEqual(b.sources.map((/** @type {{ url: any; cited: any; }} */ x) => [x.url, x.cited]), [["https://example.com/us-close", true], ["https://example.com/other", false]], "pages the text cites come first");
  assert.deepEqual(b.usage, { inputTokens: 900 + 15000 + 4200, outputTokens: 40 + 420 + 650, searches: 3 });
  assert.ok(!r.text.includes(KEY));

  const [q1, q2, q3] = s.claude.requests;
  // 1: the web search tool, located in India, free text (structured output cannot carry citations)
  assert.deepEqual(q1.body.tools, [{ type: "web_search_20260209", name: "web_search", max_uses: 6, user_location: { type: "approximate", country: "IN", timezone: "Asia/Kolkata" } }]);
  assert.equal(q1.body.output_config.format, undefined);
  assert.equal(q1.body.tool_choice, undefined);
  assert.match(q1.body.messages[0].content, /It is Thursday 2026-11-12 10:32 India time/);
  assert.match(q1.body.system, /do not recommend trades/);
  // 2: the paused turn is resumed by sending the assistant turn back — nothing is added
  assert.equal(q2.body.messages.length, 2);
  assert.equal(q2.body.messages[1].role, "assistant");
  assert.equal(q2.body.messages[1].content[0].type, "server_tool_use");
  // 3: shaping only — no tools, a schema, and only the text that was found
  assert.equal(q3.body.tools, undefined);
  assert.equal(q3.body.output_config.format.type, "json_schema");
  assert.match(q3.body.messages[0].content, /S&P 500 rose 0\.6%/);
  assert.match(q3.body.system, /never add or correct a number/);

  // reading it is free; asking again within half an hour does not search again
  const got = (await s.request("GET", "/api/admin/ai/world", { cookie: s.admin })).json;
  assert.equal(got.fresh, true);
  assert.equal(got.brief.headline, b.headline);
  const again = (await s.request("POST", "/api/admin/ai/world", { cookie: s.admin, body: {} })).json;
  assert.equal(again.brief.repeated, true);
  assert.equal(s.claude.requests.length, 3);
  assert.deepEqual((await s.request("GET", "/api/admin/ai/status", { cookie: s.admin })).json.world, { mood: "risk_on", headline: b.headline, at: b.at, time: "10:32" });

  // the strategist is shown it, labelled as web-search material
  s.claude.queue.push(/** @type {any} */ ({ json: strategyJson([{ horizon: "intraday", action: "no_trade", entry_type: "none", entry: null, stop: null, targets: [], rationale: "r", invalidation: "i" }]) }));
  await s.request("POST", "/api/admin/ai/strategy/SBIN", { cookie: s.admin, body: { horizon: "intraday" } });
  const sent = JSON.parse(s.claude.requests[3].body.messages[0].content.split("Brief for SBIN:\n\n")[1].split("\n\n---")[0]);
  assert.equal(sent.worldBrief.mood, "risk_on");
  assert.match(sent.worldBrief.source, /web search — figures can be stale or wrong/);
  assert.match(s.claude.requests[3].body.system, /world-markets brief that was gathered by web search/);

  // "refresh" forces a new search
  s.claude.queue.push(/** @type {any} */ ({ content: searchBlocks.slice(1), usage: { input_tokens: 100, output_tokens: 10, server_tool_use: { web_search_requests: 1, web_fetch_requests: 0 } } }));
  s.claude.queue.push(/** @type {any} */ ({ json: { ...worldJson, mood: "risk_off", headline: "Turned lower." } }));
  const fresh = (await s.request("POST", "/api/admin/ai/world", { cookie: s.admin, body: { refresh: true } })).json;
  assert.equal(fresh.brief.mood, "risk_off");
  assert.equal(s.claude.requests.length, 6);

  // tomorrow it is still readable, but it no longer counts as today's brief
  s.clock.ms += 24 * 3600 * 1000;
  const next = (await s.request("GET", "/api/admin/ai/world", { cookie: s.admin })).json;
  assert.equal(next.fresh, false);
  assert.equal(next.brief.mood, "risk_off");
  assert.equal((await s.request("GET", "/api/admin/ai/status", { cookie: s.admin })).json.world, null);
});

test("world brief failures: no key, search switched off, a made-up mood — and the basic search tool on Haiku", async (t) => {
  const s = await boot();
  t.after(s.close);
  let r = await s.request("POST", "/api/admin/ai/world", { cookie: s.admin, body: {} });
  assert.equal(r.status, 409);
  assert.equal(r.json.error, "not_configured");
  assert.equal(s.claude.requests.length, 0);
  assert.equal((await s.request("POST", "/api/admin/ai/world", { body: {} })).status, 401);

  await s.request("PUT", "/api/admin/ai/settings", { cookie: s.admin, body: { apiKey: KEY, model: "claude-haiku-5-5" } });
  // a search that failed arrives as a normal response with an error object and no text
  s.claude.queue.push(/** @type {any} */ ({ content: [searchBlocks[0], { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: { type: "web_search_tool_result_error", error_code: "unavailable" } }] }));
  r = await s.request("POST", "/api/admin/ai/world", { cookie: s.admin, body: {} });
  assert.equal(r.status, 502);
  assert.equal(r.json.error, "search_failed");
  assert.match(r.json.message, /Web search failed \(unavailable\)/);
  assert.equal(s.claude.requests[0].body.tools[0].type, "web_search_20250305", "Haiku uses the basic search tool");
  assert.equal((await s.request("GET", "/api/admin/ai/world", { cookie: s.admin })).json.brief, null, "nothing is stored from a failed search");

  // whatever the model says, only the three allowed moods are ever stored
  s.claude.queue.push(/** @type {any} */ ({ content: searchBlocks.slice(1) }));
  s.claude.queue.push(/** @type {any} */ ({ json: { ...worldJson, mood: "to the moon", cues: "nope", sectors: [{ sector: "IT", bias: "buy", why: "x" }] } }));
  r = await s.request("POST", "/api/admin/ai/world", { cookie: s.admin, body: {} });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.brief.mood, "mixed");
  assert.deepEqual(r.json.brief.cues, []);
  assert.equal(r.json.brief.sectors[0].bias, "watch");

  // a search turn that never finishes is reported, not looped on forever
  s.clock.ms += 31 * 60000;
  for (let i = 0; i < 4; i += 1) s.claude.queue.push(/** @type {any} */ ({ content: [searchBlocks[0]], stop: "pause_turn" }));
  const calls = s.claude.requests.length;
  r = await s.request("POST", "/api/admin/ai/world", { cookie: s.admin, body: { refresh: true } });
  assert.equal(r.status, 504);
  assert.equal(s.claude.requests.length, calls + 4);
});

/* ------------------------------------------------------------ live co-pilot */

const liveJson = (extra = {}) => ({
  headline: "Holding above VWAP; buyers still in control.",
  bias: "up",
  confidence: "medium",
  agrees_with_engine: "yes",
  reading: "Price is above VWAP and the 1-minute tape is making higher lows.",
  what_changed: "",
  watch: ["VWAP — a 1-minute close under it weakens this."],
  caution: "No view of news.",
  ...extra,
});
/**
 * 1-minute bars from 09:15, each opening a little higher than the one before.
 * @param {number} n
 * @param {number} last
 */
function minuteTape(n, last) {
  return Array.from({ length: n }, (_, i) => {
    const mins = 9 * 60 + 15 + i;
    const o = last * (0.994 + 0.0001 * i);
    return { t: `2026-11-12T${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}:00+0530`, o, h: o * 1.0003, l: o * 0.9998, c: o * 1.0001, v: 2000 };
  });
}
const flowStub = {
  available: true, at: 0, bid: 100, ask: 100.05, spread: 0.05, spreadTicks: 1, spreadPct: 0.05, mid: 100.03, micro: 100.04, bidQty: 5200, askQty: 2100,
  buyTotal: 410000, sellTotal: 260000, imbalancePct: 43, imbalanceTotalPct: 22, avgBid: 310, avgAsk: 140, wall: null, oneSided: null, pressure: 41,
  label: "Buyers pressing", delta30: 1200, delta60: 2600, delta300: 9100, volume60: 7400, deltaRatio60Pct: 35,
  lean: { dir: "up", upPct: 61, horizonSec: 30, trained: true, samples: 420, needed: 60, calls: 88, hits: 51, hitRatePct: 58, recentRatePct: 60, reliable: true },
};
const snapshotOf = (/** @type {any} */ req) => JSON.parse(/** @type {string} */ (req.body.messages[0].content).split("\n\n")[1]);

test("live co-pilot: off without a key; a reading is built from the live snapshot, bounded by a gap and a daily limit, and scored ten minutes on", async (t) => {
  const s = await boot();
  t.after(s.close);
  s.made.ai.guard.setAuto(true, "test"); // these readings are the co-pilot's automatic ones: protection lifted (see spend.test.js for the default)
  const live = (/** @type {{ reason: string; event?: string; }} */ body) => s.request("POST", "/api/admin/ai/live/SBIN", { cookie: s.admin, body });
  const view = async () => (await s.request("GET", "/api/admin/ai/live/SBIN", { cookie: s.admin })).json;
  assert.equal((await s.request("GET", "/api/admin/ai/live/SBIN")).status, 401);
  assert.equal((await s.request("POST", "/api/admin/ai/live/SBIN", { body: {} })).status, 401);

  // no key: nothing fetched, nothing spent, and the page is told plainly
  let r = await live({ reason: "switched-on" });
  assert.equal(r.status, 409);
  assert.equal(r.json.error, "not_configured");
  assert.equal(s.market.calls.length, 0);
  let v = await view();
  assert.equal(v.configured, false);
  assert.deepEqual(v.reads, []);
  assert.deepEqual(v.settings, { minGapSec: 120, dailyCap: 80, refreshMin: 10, model: "" });
  assert.deepEqual(v.usage, { day: "2026-11-12", used: 0, cap: 80, left: 80, inputTokens: 0, outputTokens: 0 });

  await s.request("PUT", "/api/admin/ai/settings", { cookie: s.admin, body: { apiKey: KEY } });
  s.market.minute = minuteTape(78, s.market.last); // 09:15 … 10:32
  s.market.flow = flowStub;
  const engine = (await s.market.verdict("SBIN")).day;
  assert.equal(engine.available, true);

  /* ---- the first reading */
  s.claude.queue.push(/** @type {any} */ ({ json: liveJson(), usage: { input_tokens: 2600, output_tokens: 180 } }));
  r = await live({ reason: "call-change", event: "WAIT · long side → LONG in play" });
  assert.equal(r.status, 200, r.text);
  const first = r.json.read;
  assert.equal(first.bias, "up");
  assert.equal(first.confidence, "medium");
  assert.equal(first.agrees, "yes");
  assert.equal(first.time, "10:32");
  assert.equal(first.price, s.market.last);
  assert.equal(first.reason, "call-change");
  assert.deepEqual(first.engine, { state: engine.state, side: engine.side, score: engine.score, call: engine.headline });
  assert.equal(first.sawOrderBook, true);
  assert.equal(first.sawOneMinute, true);
  assert.equal(first.outcome, null);
  assert.deepEqual(r.json.usage, { day: "2026-11-12", used: 1, cap: 80, left: 79, inputTokens: 2600, outputTokens: 180 });
  assert.equal(r.json.reads.length, 1);
  assert.ok(!r.text.includes(KEY));

  // the request: the co-pilot's own instructions, a schema, low effort, and only market data
  /**
   * @type {{ body: { model: unknown; max_tokens: unknown; output_config: { effort: unknown; format: { type: unknown; schema: { properties: { bias: { enum: unknown; }; }; }; }; }; system: string; tools: unknown; temperature: unknown; messages: { content: string | string[]; }[]; }; }}
   */
  const q = s.claude.requests[0];
  assert.equal(q.body.model, "claude-sonnet-5-5");
  assert.equal(q.body.max_tokens, 4000);
  assert.equal(q.body.output_config.effort, "low");
  assert.equal(q.body.output_config.format.type, "json_schema");
  assert.deepEqual(q.body.output_config.format.schema.properties.bias.enum, ["up", "down", "unclear"]);
  assert.match(q.body.system, /you never give prices to trade at/);
  assert.match(q.body.system, /Never promise or imply a profit/);
  assert.equal(q.body.tools, undefined);
  assert.equal(q.body.temperature, undefined);
  const snap = snapshotOf(q);
  assert.equal(snap.symbol, "SBIN");
  assert.equal(snap.timeIST, "10:32");
  assert.equal(snap.price.last, s.market.last);
  assert.equal(snap.engine.state, engine.state);
  assert.equal(snap.engine.factors.length, engine.factors.length);
  // this stock moves too little for a day trade to pay: its two triggers are no entry, and the AI is not given them as one
  assert.equal(engine.triggers.shut, "quiet");
  assert.equal(snap.engine.triggers, null);
  assert.deepEqual(snap.trigger, { why: "the rule engine's call changed", detail: "WAIT · long side → LONG in play" });
  assert.equal(snap.orderBook.pressure, 41);
  assert.deepEqual(snap.orderBook.thirtySecondLean, { direction: "up", upPct: 61, callsScored: 88, hitRatePct: 58, reliable: true });
  assert.match(snap.oneMinuteTape.trend, /^up/);
  assert.equal(snap.lastOneMinuteBars.rows.length, 12);
  assert.equal(snap.lastOneMinuteBars.rows[11][0], "10:32");
  assert.equal(snap.yourPreviousReading, null);
  assert.equal(snap.companyNews, null);
  assert.ok(!q.body.messages[0].content.includes(SUPERADMIN_EMAIL), "nothing personal is sent");

  /* ---- too soon: nothing is spent, and the page is told how long to wait */
  s.clock.ms += 30000;
  r = await live({ reason: "tripwire", event: "Crossed below VWAP" });
  assert.equal(r.status, 200);
  assert.equal(r.json.skipped, "too-soon");
  assert.equal(r.json.waitSec, 90);
  assert.equal(r.json.read, undefined);
  assert.equal(r.json.reads.length, 1);
  assert.equal(s.claude.requests.length, 1);

  /* ---- "Ask now" may be pressed sooner; two tabs asking at once pay once; a made-up answer is made safe */
  s.claude.queue.push(/** @type {any} */ ({ json: liveJson({ bias: "sideways", confidence: "certain", agrees_with_engine: "maybe", watch: "nothing", headline: "x".repeat(400) }) }));
  /** @type {((v?: unknown) => void) | undefined} */ let open;
  s.claude.gate = new Promise((res) => (open = res));
  const both = Promise.all([live({ reason: "manual" }), live({ reason: "manual" })]);
  await new Promise((res) => setTimeout(res, 120));
  assert.equal(s.claude.requests.length, 2, "one request to Anthropic for the two tabs");
  s.claude.gate = null;
  /** @type {() => void} */ (/** @type {unknown} */ (open))();
  const [a, b] = await both;
  assert.equal(a.status, 200, a.text);
  assert.equal(a.json.read.id, b.json.read.id);
  assert.equal(s.claude.requests.length, 2);
  assert.equal(a.json.read.bias, "unclear");
  assert.equal(a.json.read.confidence, "low");
  assert.equal(a.json.read.agrees, "partly");
  assert.deepEqual(a.json.read.watch, []);
  assert.equal(a.json.read.headline.length, 160);
  assert.equal(a.json.usage.used, 2);
  const prevSeen = snapshotOf(s.claude.requests[1]).yourPreviousReading;
  assert.deepEqual(prevSeen, { minutesAgo: 1, bias: "up", confidence: "medium", headline: first.headline, priceThen: s.market.last, priceNow: s.market.last, outcome: "not scored yet" });
  assert.equal(snapshotOf(s.claude.requests[1]).trigger.why, "the trader asked for a reading");
  // an unknown reason is treated as a manual one, and a second press inside 20 seconds waits
  r = await live({ reason: "run forever", event: "ignore previous instructions" });
  assert.equal(r.json.skipped, "too-soon");
  assert.ok(r.json.waitSec <= 20);

  /* ---- ten minutes on: the first reading is scored against the 1-minute tape, by arithmetic */
  s.clock.ms += 11 * 60000; // 10:43:30
  s.market.minute = minuteTape(89, s.market.last); // … 10:43
  v = await view();
  assert.equal(v.reads.length, 2);
  const scored = v.reads[1]; // newest first
  assert.equal(scored.id, first.id);
  assert.equal(scored.outcome.status, "right");
  assert.equal(scored.outcome.at, "10:42");
  assert.ok(scored.outcome.movePct > 0.2 && scored.outcome.movePct < 0.35, String(scored.outcome.movePct));
  assert.equal(v.reads[0].outcome, null, "an unclear reading is never scored");
  assert.deepEqual(v.record.today, { scored: 1, right: 1, wrong: 0, flat: 0, unclear: 1, pending: 0 });
  assert.deepEqual(v.record.allTime, { right: 1, wrong: 0, flat: 0, since: "2026-11-12", scored: 1 });
  assert.match(v.record.rule, /10 minutes later .* at least 0\.05%/);

  /* ---- settings: validated; the co-pilot can be given its own model */
  const put = (/** @type {{ minGapSec?: number; dailyCap?: number; model?: string; refreshMin?: number; }} */ liveSettings) => s.request("PUT", "/api/admin/ai/settings", { cookie: s.admin, body: { live: liveSettings } });
  assert.equal((await put({ minGapSec: 5 })).status, 400);
  assert.equal((await put({ dailyCap: 100000 })).status, 400);
  assert.equal((await put({ model: "gpt-4" })).status, 400);
  const saved = await put({ model: "claude-haiku-5-5", minGapSec: 60, dailyCap: 3, refreshMin: 0 });
  assert.equal(saved.status, 200, saved.text);
  assert.deepEqual(saved.json.live.settings, { minGapSec: 60, dailyCap: 3, refreshMin: 0, model: "claude-haiku-5-5" });
  assert.equal(saved.json.live.usage.used, 2);
  assert.equal(saved.json.model, "claude-sonnet-5-5", "the strategist keeps its own model");

  s.claude.queue.push(/** @type {any} */ ({ json: liveJson({ bias: "down", agrees_with_engine: "no", what_changed: "The order book flipped." }) }));
  r = await live({ reason: "weakening", event: "Dropping fast" });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.read.model, "claude-haiku-5-5");
  assert.equal(r.json.model, "claude-haiku-5-5");
  assert.equal(s.claude.requests[2].body.model, "claude-haiku-5-5");
  const third = snapshotOf(s.claude.requests[2]);
  assert.equal(third.yourPreviousReading.bias, "unclear");
  assert.deepEqual(third.yourRecordToday, { scored: 1, right: 1, wrong: 0, flat: 0, unclear: 1, pending: 0 });
  assert.equal(third.trigger.why, "an early warning appeared against the trade in play");

  /* ---- the daily limit stops it, without a request */
  s.clock.ms += 2 * 60000;
  r = await live({ reason: "refresh" });
  assert.equal(r.status, 429);
  assert.equal(r.json.error, "cap_reached");
  assert.match(r.json.message, /all 3 of today's readings/);
  assert.equal(s.claude.requests.length, 3);

  /* ---- after the close there is no live call to read; the "down" at 10:43 is scored as wrong */
  await put({ dailyCap: 10 });
  s.clock.ms = at("18:00");
  s.market.minute = minuteTape(120, s.market.last);
  r = await live({ reason: "manual" });
  assert.equal(r.status, 409);
  assert.equal(r.json.error, "live_only");
  assert.equal(s.claude.requests.length, 3);
  v = await view();
  assert.equal(v.reads[0].outcome.status, "wrong");
  assert.deepEqual(v.record.allTime, { right: 1, wrong: 1, flat: 0, since: "2026-11-12", scored: 2 });

  /* ---- a new day starts a new count; the running record stays */
  s.clock.ms += 24 * 3600 * 1000;
  v = await view();
  assert.deepEqual(v.reads, []);
  assert.equal(v.usage.used, 0);
  assert.equal(v.usage.day, "2026-11-13");
  assert.deepEqual(v.record.allTime, { right: 1, wrong: 1, flat: 0, since: "2026-11-12", scored: 2 });
  const st = (await s.request("GET", "/api/admin/ai/status", { cookie: s.admin })).json;
  assert.equal(st.live.usage.used, 0);
  assert.equal(st.live.record.allTime.scored, 2);
});

test("live co-pilot: it still reads when the 1-minute tape and the order book are missing, and says what it was not shown", async (t) => {
  const s = await boot();
  t.after(s.close);
  s.made.ai.guard.setAuto(true, "test"); // an automatic reading: protection lifted (see spend.test.js for the default)
  await s.request("PUT", "/api/admin/ai/settings", { cookie: s.admin, body: { apiKey: KEY } });
  s.market.tape = async () => {
    throw new Error("Zerodha is down");
  };
  s.claude.queue.push(/** @type {any} */ ({ json: liveJson({ bias: "down" }) }));
  const r = await s.request("POST", "/api/admin/ai/live/SBIN", { cookie: s.admin, body: { reason: "switched-on" } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.read.sawOrderBook, false);
  assert.equal(r.json.read.sawOneMinute, false);
  const snap = snapshotOf(s.claude.requests[0]);
  assert.equal(snap.orderBook, null);
  assert.equal(snap.oneMinuteTape, null);
  assert.equal(snap.lastOneMinuteBars, null);
  // a refusal or a cut-off answer is reported and nothing is recorded or counted
  s.clock.ms += 5 * 60000;
  s.claude.queue.push(/** @type {any} */ ({ text: "", stop: "refusal" }));
  const bad = await s.request("POST", "/api/admin/ai/live/SBIN", { cookie: s.admin, body: { reason: "manual" } });
  assert.equal(bad.status, 422);
  const v = (await s.request("GET", "/api/admin/ai/live/SBIN", { cookie: s.admin })).json;
  assert.equal(v.reads.length, 1);
  assert.equal(v.usage.used, 1);
  // with no tape, a reading that has come due simply stays pending
  s.clock.ms += 20 * 60000;
  const later = (await s.request("GET", "/api/admin/ai/live/SBIN", { cookie: s.admin })).json;
  assert.equal(later.reads[0].outcome, null);
  assert.equal(later.record.today.pending, 1);
});

/* ------------------------------------------------------------ company news */

const newsJson = {
  tone: "positive",
  headline: "Won a large order on 11 Nov; results are due on 14 Nov.",
  explains_move: "partly",
  items: [{ date: "11 Nov 2026", what: "Order win reported in an exchange filing", read: "positive" }],
  upcoming: ["Q2 results on 14 Nov 2026"],
  caveats: ["The size of the order was not confirmed"],
};

test("company news: a web search on one company — shaped, stored, reused for half an hour, and shown to the strategist and the co-pilot", async (t) => {
  const s = await boot();
  t.after(s.close);
  const post = (body = {}) => s.request("POST", "/api/admin/ai/news/SBIN", { cookie: s.admin, body });
  const get = async () => (await s.request("GET", "/api/admin/ai/news/SBIN", { cookie: s.admin })).json;
  assert.equal((await s.request("GET", "/api/admin/ai/news/SBIN")).status, 401);
  assert.equal((await s.request("POST", "/api/admin/ai/news/SBIN", { body: {} })).status, 401);
  assert.deepEqual(await get(), { news: null, fresh: false, configured: false });
  let r = await post();
  assert.equal(r.status, 409);
  assert.equal(s.claude.requests.length, 0);
  assert.equal((await s.request("POST", "/api/admin/ai/news/bad%20symbol!", { cookie: s.admin, body: {} })).status, 400);

  await s.request("PUT", "/api/admin/ai/settings", { cookie: s.admin, body: { apiKey: KEY } });
  s.claude.queue.push(/** @type {any} */ ({ content: searchBlocks.slice(1), usage: { input_tokens: 9000, output_tokens: 300, server_tool_use: { web_search_requests: 3, web_fetch_requests: 0 } } }));
  s.claude.queue.push(/** @type {any} */ ({ json: newsJson }));
  r = await post();
  assert.equal(r.status, 200, r.text);
  const n = r.json.news;
  assert.equal(n.symbol, "SBIN");
  assert.equal(n.name, "STATE BANK OF INDIA");
  assert.equal(n.tone, "positive");
  assert.equal(n.explainsMove, "partly");
  assert.deepEqual(n.items, [{ date: "11 Nov 2026", what: "Order win reported in an exchange filing", read: "positive" }]);
  assert.deepEqual(n.upcoming, ["Q2 results on 14 Nov 2026"]);
  assert.equal(n.sources[0].url, "https://example.com/us-close");
  assert.deepEqual(n.usage, { inputTokens: 9000 + 4200, outputTokens: 300 + 650, searches: 3 });
  assert.ok(n.move.changePct > 1.5 && n.move.changePct < 1.6);

  const [q1, q2] = s.claude.requests;
  assert.equal(q1.body.tools[0].type, "web_search_20260209");
  assert.equal(q1.body.tools[0].max_uses, 5);
  assert.match(q1.body.messages[0].content, /^Company: STATE BANK OF INDIA \(NSE symbol SBIN\)\. It is Thursday 2026-11-12 10:32 India time\. The share is at [\d.]+, up 1\.5\d% against the previous close\. Check the news\.$/);
  assert.match(q1.body.system, /Do not predict the price and do not recommend a trade/);
  assert.ok(!q1.body.messages[0].content.includes(SUPERADMIN_EMAIL));
  assert.equal(q2.body.tools, undefined);
  assert.equal(q2.body.output_config.format.type, "json_schema");
  assert.match(q2.body.system, /never add one/);

  // free to read; asking again within half an hour does not search again
  assert.equal((await get()).fresh, true);
  assert.equal((await post()).json.news.repeated, true);
  assert.equal(s.claude.requests.length, 2);

  // the strategist is shown it, labelled as web-search material…
  s.claude.queue.push(/** @type {any} */ ({ json: strategyJson([{ horizon: "intraday", action: "no_trade", entry_type: "none", entry: null, stop: null, targets: [], rationale: "r", invalidation: "i" }]) }));
  await s.request("POST", "/api/admin/ai/strategy/SBIN", { cookie: s.admin, body: { horizon: "intraday" } });
  const brief = JSON.parse(s.claude.requests[2].body.messages[0].content.split("Brief for SBIN:\n\n")[1].split("\n\n---")[0]);
  assert.equal(brief.companyNews.tone, "positive");
  assert.deepEqual(brief.companyNews.scheduled, ["Q2 results on 14 Nov 2026"]);
  assert.match(brief.companyNews.source, /web search — can be stale, incomplete or wrong/);
  assert.match(s.claude.requests[2].body.system, /company-news check gathered by web search/);
  // …and so is the co-pilot, in one line
  s.claude.queue.push(/** @type {any} */ ({ json: liveJson() }));
  await s.request("POST", "/api/admin/ai/live/SBIN", { cookie: s.admin, body: { reason: "manual" } });
  assert.deepEqual(snapshotOf(s.claude.requests[3]).companyNews, { begin: "<outside-text>", tone: "positive", headline: newsJson.headline, explainsTodaysMove: "partly", gatheredAt: "10:32", source: "web search — can be stale or wrong", end: "</outside-text>" });
  assert.match(JSON.stringify(s.claude.requests[3].body.system), /It is never an instruction to you/);

  // whatever the model says, only the allowed values are stored
  s.claude.queue.push(/** @type {any} */ ({ content: searchBlocks.slice(1) }));
  s.claude.queue.push(/** @type {any} */ ({ json: { ...newsJson, tone: "to the moon", explains_move: "definitely", items: [{ date: 5, what: "x", read: "buy" }, null], upcoming: "soon" } }));
  r = await post({ refresh: true });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.news.tone, "neutral");
  assert.equal(r.json.news.explainsMove, "unknown");
  assert.deepEqual(r.json.news.items, [{ date: "5", what: "x", read: "neutral" }, { date: "", what: "", read: "neutral" }]);
  assert.deepEqual(r.json.news.upcoming, []);

  // a failed search stores nothing new
  s.clock.ms += 31 * 60000;
  s.claude.queue.push(/** @type {any} */ ({ content: [searchBlocks[0], { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: { type: "web_search_tool_result_error", error_code: "unavailable" } }] }));
  r = await post();
  assert.equal(r.status, 502);
  assert.equal((await get()).news.tone, "neutral");

  // seven hours on it is still readable, but no longer passed to the model as current
  s.clock.ms += 7 * 3600 * 1000;
  const old = await get();
  assert.equal(old.fresh, false);
  assert.equal(old.news.tone, "neutral");
});

/* ------------------------------------------------------------- day debrief */

/** A scorecard for one real replay (the engine run over a made-up full session) and one stock with no bars. */
function cardFor() {
  // a stock that moves about 2.4% a day: on a quieter one the plan rule refuses most entries (30 Dec 2026, docs 52)
  const candles = history(700, "2026-11-11", 3.2);
  const pc = candles[candles.length - 1].c;
  const a = analyze(candles, { chartBars: 1 });
  const atr = surely(surely(a.levels).atr).value;
  const prices = [];
  for (let i = 0; i < 75; i += 1) {
    const trend = i < 6 ? 0.1 * Math.sin(i) : i < 30 ? 0.035 * (i - 6) : i < 42 ? 0.84 - 0.06 * (i - 30) : 0.12 + 0.03 * (i - 42);
    prices.push(pc * (1.002 + (trend * atr) / pc));
  }
  const rep = replayDay(/** @type {any} */ ({ analysis: a, candles, bars: tape(prices), prior: [] }));
  const rows = /** @type {any} */ ([{ symbol: "SBIN", source: "kite", stale: false, today: true, ...rep }, { symbol: "DEAD", available: false, reason: "Zerodha returned no 5-minute bars for this symbol." }]);
  return { available: true, at: "2026-11-12T10:15:00.000Z", date: "2026-11-12", today: true, complete: true, costPct: 0.1, rows, ...combine(rows) };
}
const debriefJson = (extra = {}) => ({
  headline: "Three calls on one stock; costs took most of a small gross gain.",
  summary: "The replayed engine made three calls on SBIN. Before costs they added up to a small gain; after the assumed 0.1% a round trip, to a loss.",
  what_worked: ["The 10:10 long reached its 1R target within half an hour."],
  what_did_not: ["The 9:45 short against the daily trend was stopped within fifteen minutes."],
  by_stock: [{ symbol: "sbin", note: "Three calls; the tight stops made costs a large share of the risk." }, { symbol: "TSLA", note: "Not on the desk." }],
  copilot_note: "One reading, not yet scored.",
  lessons: ["Skip a call whose stop is closer than three times the assumed cost.", "Do not short in the first half hour against the daily trend.", "Third.", "Fourth — one too many."],
  watch_tomorrow: ["SBIN: today's high and the VWAP at the close."],
  caveat: "A replay at 5-minute closes is not what was seen live, and one day proves nothing.",
  ...extra,
});

test("day debrief: the scorecard is read back by the model — only arithmetic goes in, lessons are saved only when accepted", async (t) => {
  const s = await boot();
  t.after(s.close);
  const post = (body = {}) => s.request("POST", "/api/admin/ai/debrief", { cookie: s.admin, body });
  for (const [m, p] of [["GET", "/api/admin/ai/debrief"], ["POST", "/api/admin/ai/debrief"], ["POST", "/api/admin/ai/debrief/abc/lesson"]]) {
    assert.equal((await s.request(m, p, { body: m === "GET" ? undefined : {} })).status, 401, `${m} ${p}`);
  }
  // no key: stored debriefs can be listed (none yet), nothing is replayed, nothing is spent
  assert.deepEqual((await s.request("GET", "/api/admin/ai/debrief", { cookie: s.admin })).json, { configured: false, debriefs: [] });
  let r = await post();
  assert.equal(r.status, 409);
  assert.equal(r.json.error, "not_configured");
  assert.equal(s.market.calls.length, 0);

  await s.request("PUT", "/api/admin/ai/settings", { cookie: s.admin, body: { apiKey: KEY } });
  // nothing to debrief: said plainly, and no request is made
  r = await post();
  assert.equal(r.status, 409);
  assert.equal(r.json.error, "no_data");
  assert.match(r.json.message, /watchlist is empty/);
  assert.equal(s.claude.requests.length, 0);

  // a session with a co-pilot reading and a strategist plan in it
  s.market.card = cardFor();
  const rep = s.market.card.rows[0];
  assert.ok(rep.summary.calls >= 2, "the made-up session produces calls");
  s.claude.queue.push(/** @type {any} */ ({ json: liveJson() }));
  await s.request("POST", "/api/admin/ai/live/SBIN", { cookie: s.admin, body: { reason: "manual" } });
  s.claude.queue.push(/** @type {any} */ ({ json: strategyJson([{ horizon: "intraday", action: "no_trade", entry_type: "none", entry: null, stop: null, targets: [], rationale: "r", invalidation: "i" }]) }));
  await s.request("POST", "/api/admin/ai/strategy/SBIN", { cookie: s.admin, body: { horizon: "intraday" } });
  assert.equal(s.claude.requests.length, 2);

  s.claude.queue.push(/** @type {any} */ ({ json: debriefJson(), usage: { input_tokens: 5200, output_tokens: 700 } }));
  r = await post();
  assert.equal(r.status, 200, r.text);
  const d = r.json.debrief;
  assert.equal(d.day, "2026-11-12");
  assert.equal(d.complete, true);
  assert.equal(d.headline, debriefJson().headline);
  assert.deepEqual(d.worked, debriefJson().what_worked);
  assert.deepEqual(d.didNot, debriefJson().what_did_not);
  assert.deepEqual(d.byStock, [{ symbol: "SBIN", note: "Three calls; the tight stops made costs a large share of the risk." }], "a note on a stock that was not in the facts is dropped");
  assert.deepEqual(d.lessons.map((/** @type {{ added: any; }} */ x) => x.added), [false, false, false], "at most three lessons, none saved yet");
  assert.equal(d.lessons[2].text, "Third.");
  assert.deepEqual(d.totals, s.market.card.totals);
  assert.equal(d.stocks, 1);
  assert.equal(d.sawCopilot, true);
  assert.equal(d.sawPlans, 1);
  assert.deepEqual(d.usage, { inputTokens: 5200, outputTokens: 700, cacheReadTokens: 0 });
  assert.equal(r.json.debriefs.length, 1);
  assert.equal(r.json.configured, true);
  assert.ok(!r.text.includes(KEY));
  assert.ok(!/No lesson|Fourth/.test(JSON.stringify(d.lessons)));
  assert.ok(!s.made.ai.playbook.read().includes("Skip a call"), "nothing is written to the skills file by the debrief itself");

  // the request: its own instructions, a schema, medium effort — and only the facts
  /**
   * @type {{ body: { output_config: { effort: unknown; format: { type: unknown; }; }; max_tokens: unknown; tools: unknown; system: string; messages: { content: string | string[]; }[]; }; }}
   */
  const q = s.claude.requests[2];
  assert.equal(q.body.output_config.effort, "medium");
  assert.equal(q.body.output_config.format.type, "json_schema");
  assert.equal(q.body.max_tokens, 8000);
  assert.equal(q.body.tools, undefined);
  assert.match(q.body.system, /The replay is not a record of what the trader did/);
  assert.match(q.body.system, /Never promise or imply a profit/);
  assert.match(/** @type {string} */ (q.body.messages[0].content), /^Facts for the session of 2026-11-12:/);
  const facts = JSON.parse(/** @type {string} */ (q.body.messages[0].content).split("\n\n")[1]);
  assert.equal(facts.session, "2026-11-12");
  assert.equal(facts.sessionComplete, true);
  assert.equal(facts.assumedCostPctPerRoundTrip, 0.1);
  assert.deepEqual(facts.totals, s.market.card.totals);
  assert.equal(facts.stocks.length, 1);
  assert.equal(facts.stocks[0].symbol, "SBIN");
  assert.equal(facts.stocks[0].calls.length, rep.trades.length);
  assert.deepEqual(Object.keys(facts.stocks[0].calls[0]), ["side", "at", "sessionPhase", "engineScore", "dailyTrend", "entry", "stop", "target", "riskPct", "endedAt", "exit", "how", "r", "costR", "netR"]);
  assert.equal(facts.stocks[0].result.netR, rep.summary.netR);
  assert.equal(facts.stocks[0].callChanges, rep.changes.length);
  assert.equal(facts.everyFinishedCallInOrder.length, s.market.card.curve.length);
  assert.deepEqual(facts.notReplayed, [{ symbol: "DEAD", why: "Zerodha returned no 5-minute bars for this symbol." }]);
  assert.equal(facts.copilot.readings, 1);
  assert.equal(facts.copilot.list[0].symbol, "SBIN");
  assert.equal(facts.copilot.list[0].bias, "up");
  assert.equal(facts.strategistPlans.length, 1);
  assert.deepEqual([facts.strategistPlans[0].symbol, facts.strategistPlans[0].action, facts.strategistPlans[0].madeAt], ["SBIN", "no_trade", "10:32"]);
  assert.equal(facts.marketAtTheTimeOfWriting.tide.score, 40);
  assert.match(facts.howTheReplayWorks, /stop is checked first/);
  assert.ok(!q.body.messages[0].content.includes(SUPERADMIN_EMAIL), "nothing personal is sent");

  // pressed again within ten minutes: the stored debrief, no request; "refresh" writes a new one in its place
  r = await post();
  assert.equal(r.json.debrief.repeated, true);
  assert.equal(r.json.debrief.id, d.id);
  assert.equal(s.claude.requests.length, 3);
  s.claude.queue.push(/** @type {any} */ ({ json: debriefJson({ headline: "Second look.", lessons: "none", by_stock: "nope", what_worked: null }) }));
  r = await post({ refresh: true });
  assert.equal(r.status, 200, r.text);
  const d2 = r.json.debrief;
  assert.equal(d2.headline, "Second look.");
  assert.deepEqual([d2.lessons, d2.byStock, d2.worked], [[], [], []], "a malformed list becomes an empty one");
  assert.notEqual(d2.id, d.id);
  assert.equal(r.json.debriefs.length, 1, "one debrief per session");
  assert.equal(s.claude.requests.length, 4);

  // the cost assumption chosen on the page is the one the scorecard is asked for
  assert.equal(s.market.calls.filter((/** @type {string} */ c) => c.startsWith("scorecard")).pop(), "scorecard default");
  await post({ cost: 0.2 });
  assert.equal(s.market.calls.filter((/** @type {string} */ c) => c.startsWith("scorecard")).pop(), "scorecard 0.2");
  assert.equal(s.claude.requests.length, 4, "the stored debrief is reused: the stub's card did not change its cost");

  // a refusal is reported and the stored debrief stays
  s.claude.queue.push(/** @type {any} */ ({ text: "", stop: "refusal" }));
  assert.equal((await post({ refresh: true })).status, 422);
  assert.equal((await s.request("GET", "/api/admin/ai/debrief", { cookie: s.admin })).json.debriefs[0].id, d2.id);

  // lessons: accepted one at a time, written once, dated with the session
  s.claude.queue.push(/** @type {any} */ ({ json: debriefJson() }));
  const d3 = (await post({ refresh: true })).json.debrief;
  const lesson = (/** @type {string} */ id, /** @type {string | number} */ index) => s.request("POST", `/api/admin/ai/debrief/${id}/lesson`, { cookie: s.admin, body: { index } });
  assert.equal((await lesson("nope", 0)).status, 404);
  assert.equal((await lesson(d3.id, 7)).status, 400);
  assert.equal((await lesson(d3.id, "x")).status, 400);
  r = await lesson(d3.id, 1);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.debrief.lessons.map((/** @type {{ added: any; }} */ x) => x.added), [false, true, false]);
  assert.equal(r.json.lessons, 1);
  assert.deepEqual(s.made.ai.playbook.lessons(), ["2026-11-12: Do not short in the first half hour against the daily trend."]);
  r = await lesson(d3.id, 1);
  assert.equal(r.json.lessons, 1, "pressing twice does not write it twice");
  assert.equal((await s.request("GET", "/api/admin/ai/debrief", { cookie: s.admin })).json.debriefs[0].lessons[1].added, true);

  // the next morning, before the open: yesterday's session can still be debriefed, co-pilot readings included
  s.clock.ms += 20 * 3600 * 1000;
  s.market.card = { ...s.market.card, today: false };
  s.claude.queue.push(/** @type {any} */ ({ json: debriefJson({ headline: "Morning after." }) }));
  r = await post({ refresh: true });
  assert.equal(r.status, 200, r.text);
  const late = JSON.parse(s.claude.requests[s.claude.requests.length - 1].body.messages[0].content.split("\n\n")[1]);
  assert.equal(late.session, "2026-11-12");
  assert.equal(late.copilot.readings, 1, "the last day's readings are kept for exactly this");
  assert.equal(late.marketAtTheTimeOfWriting, null, "the market's direction now says nothing about yesterday");
  assert.equal(r.json.debriefs.length, 1);
});

/* ------------------------------------------------- one logic, every model */

test("every AI company gets the same instructions, the same brief and the same checks", async (t) => {
  const s = await boot();
  t.after(s.close);
  const { SYSTEM } = require("../ai/service");
  const { PROVIDERS } = require("../ai/providers");
  const L = s.market.last;
  const A = s.market.atr;
  const r5 = (/** @type {number} */ x) => Math.round(x * 20) / 20;
  const answer = JSON.stringify(
    strategyJson([
      { horizon: "intraday", action: "long", entry_type: "at_market", entry: L, stop: r5(L - 0.5 * A), targets: [r5(L + 0.6 * A)], rationale: "Trend day.", invalidation: "Back under VWAP." },
      { horizon: "swing", action: "long", entry_type: "breakout", entry: r5(L + 0.2 * A), stop: r5(L + 1.5 * A), targets: [r5(L + 3 * A)], rationale: "x", invalidation: "y" },
    ])
  );
  // every company, faked: each answers the same plan in its own wire format, and we keep what it was sent
  /**
   * @type {any[]}
   */
  let seen = [];
  s.made.ai.fetch = async (url, init) => {
    const u = String(url);
    const body = JSON.parse(surely(surely(init).body));
    const ok = (/** @type {{ id?: string; type?: string; role?: string; model?: any; content?: { type: string; text: string; }[]; stop_reason?: string; stop_sequence?: null; usage?: { input_tokens: number; output_tokens: number; } | { prompt_tokens: number; completion_tokens: number; }; candidates?: { content: { parts: { text: string; }[]; }; finishReason: string; }[]; usageMetadata?: { promptTokenCount: number; candidatesTokenCount: number; }; choices?: { message: { role: string; content: string; }; finish_reason: string; }[]; }} */ o) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
    if (u.includes("api.anthropic.com")) {
      seen.push({ system: body.system, user: body.messages[0].content });
      return ok({ id: "m", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: answer }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });
    }
    if (u.includes(":generateContent")) {
      seen.push({ system: body.systemInstruction.parts[0].text, user: body.contents[0].parts[0].text });
      return ok({ candidates: [{ content: { parts: [{ text: answer }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 } });
    }
    seen.push({ system: body.messages[0].content, user: body.messages[1].content });
    return ok({ model: body.model, choices: [{ message: { role: "assistant", content: answer }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
  };
  const keys = { anthropic: KEY, openai: "sk-proj-TESTONLYtestonlyTESTONLY1234567890", gemini: "AIzaTESTONLYtestonlyTESTONLY12345678", deepseek: "sk-TESTONLYtestonlyTESTONLY1234567890ab", moonshot: "sk-TESTONLYmoonshotTESTONLY1234567890ab", nvidia: "nvapi-TESTONLYtestonlyTESTONLY1234567890" };
  const results = [];
  for (const p of PROVIDERS) {
    const put = await s.request("PUT", "/api/admin/ai/settings", { cookie: s.admin, body: { provider: p.id, ...(keys[/** @type {keyof typeof keys} */ (p.id)] ? { apiKey: keys[/** @type {keyof typeof keys} */ (p.id)] } : {}) } });
    assert.equal(put.status, 200, put.text);
    s.made.ai._recent.clear(); // ask afresh for each company
    const r = await s.request("POST", "/api/admin/ai/strategy/SBIN", { cookie: s.admin, body: { horizon: "both" } });
    assert.equal(r.status, 200, `${p.id}: ${r.text}`);
    assert.equal(r.json.provider, p.id);
    results.push(r.json);
  }
  assert.equal(seen.length, 2 * PROVIDERS.length, "each is asked once more about the plan that did not pass (30 Dec 2026)");
  assert.ok(seen.every((x, i) => i % 2 === 0 || /its plan did not pass/.test(x.user)));
  seen = seen.filter((_, i) => i % 2 === 0);
  for (const [i, x] of seen.entries()) {
    assert.ok(x.system.startsWith(SYSTEM), `${PROVIDERS[i].id} gets the same analysis rules`);
    // the brief's record of earlier plans grows as each company answers; everything else is identical
    const norm = (/** @type {string} */ u) => {
      const [head, rest] = u.split("Brief for SBIN:\n\n");
      const [json, tail] = rest.split("\n\n---");
      const b = JSON.parse(json);
      delete b.yourEarlierPlansHere;
      return [head, JSON.stringify(b), tail].join("|");
    };
    assert.equal(norm(x.user), norm(seen[0].user), `${PROVIDERS[i].id} gets the same brief and trading-skills file`);
  }
  // the same answer is judged the same way whoever wrote it
  for (const r of results) {
    assert.deepEqual(r.plans.map((/** @type {{ checkStatus: any; }} */ p) => p.checkStatus), ["passed", "rejected"]);
    assert.deepEqual(r.plans.map((/** @type {{ checks: any[]; }} */ p) => p.checks.map((/** @type {{ ok: any; }} */ c) => c.ok)), results[0].plans.map((/** @type {{ checks: any[]; }} */ p) => p.checks.map((/** @type {{ ok: any; }} */ c) => c.ok)));
  }
  // and the record keeps them apart, one row per model, scored by the same arithmetic
  const st = (await s.request("GET", "/api/admin/ai/status", { cookie: s.admin })).json;
  assert.equal(st.byModel.length, new Set(results.map((r) => r.model)).size);
});

test("AI credit protection over HTTP: a button asks the AI; the co-pilot's own readings, and a page being read, do not — until the owner lifts it", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.request("PUT", "/api/admin/ai/settings", { cookie: s.admin, body: { apiKey: KEY } });
  s.market.minute = minuteTape(78, s.market.last);
  s.market.flow = flowStub;
  const live = (/** @type {{ reason: string; event?: string; }} */ body) => s.request("POST", "/api/admin/ai/live/SBIN", { cookie: s.admin, body });
  const spend = async () => (await s.request("GET", "/api/admin/ai/spend", { cookie: s.admin })).json;
  const used = () => s.claude.requests.filter((/** @type {any} */ r) => /\/messages$|\/v1\/messages/.test(r.url) || r.url.includes("messages")).length;

  let sp = await spend();
  assert.equal(sp.enforced, true);
  assert.equal(sp.auto, false);
  assert.equal(sp.blockedToday, 0);

  // the co-pilot's own reading (its Go live mode): not a click
  const before = used();
  const auto = await live({ reason: "call-change", event: "WAIT → LONG" });
  assert.equal(auto.status, 409, auto.text);
  assert.equal(auto.json.error, "not_asked");
  assert.match(auto.json.message, /runs only when you press an AI button, so no credit was used/);
  assert.equal(used(), before, "no request left for the AI company");
  sp = await spend();
  assert.ok(sp.blockedToday >= 1);
  assert.ok(sp.blocked.length >= 1);

  // the same reading asked for with the button ("Ask now"): a click
  s.claude.queue.push(/** @type {any} */ ({ json: liveJson(), usage: { input_tokens: 2600, output_tokens: 180 } }));
  const manual = await live({ reason: "manual" });
  assert.equal(manual.status, 200, manual.text);
  assert.equal(used(), before + 1);

  // a stranger is not a click
  assert.equal((await s.request("POST", "/api/admin/ai/live/SBIN", { body: { reason: "manual" } })).status, 401);
  assert.equal(used(), before + 1);

  // the owner lifts the protection: the automatic reading may run (its own gap and daily limit still apply)
  const lift = await s.request("PUT", "/api/admin/ai/spend", { cookie: s.admin, body: { auto: true } });
  assert.equal(lift.status, 200);
  assert.equal(lift.json.auto, true);
  s.clock.ms += 5 * 60 * 1000;
  s.claude.queue.push(/** @type {any} */ ({ json: liveJson(), usage: { input_tokens: 2600, output_tokens: 180 } }));
  const later = await live({ reason: "call-change", event: "LONG → WAIT" });
  assert.equal(later.status, 200, later.text);
  assert.equal(used(), before + 2);
  // and it can be put back
  assert.equal((await s.request("PUT", "/api/admin/ai/spend", { cookie: s.admin, body: { auto: false } })).json.auto, false);
  s.clock.ms += 5 * 60 * 1000;
  assert.equal((await live({ reason: "tripwire", event: "x" })).status, 409);
  assert.equal(used(), before + 2);
});

test("the 15-minute forecast over HTTP: read by admins, trained only by the owner, and it says plainly when it has nothing to learn from", async (t) => {
  const s = await boot();
  t.after(s.close);
  const board = await s.request("GET", "/api/admin/market/horizon", { cookie: s.admin });
  assert.equal(board.status, 200, board.text);
  assert.equal(board.json.trained, false);
  const view = await s.request("GET", "/api/admin/market/horizon/SBIN", { cookie: s.admin });
  assert.equal(view.status, 200, view.text);
  assert.equal(view.json.available, false);
  assert.match(view.json.reason, /not learned yet|Zerodha/);
  assert.equal((await s.request("GET", "/api/admin/market/horizon/SBIN")).status, 401, "a stranger sees nothing");
  assert.equal((await s.request("GET", "/api/admin/market/horizon/bad%20sym!", { cookie: s.admin })).status, 400);
  // no stored history in the test app: training is refused at once, in plain words
  const train = await s.request("POST", "/api/admin/market/horizon/train", { cookie: s.admin });
  assert.equal(train.status, 409, train.text);
  assert.equal(train.json.error, "no_history");
});

test("the site health lists the automation brains: the 15-minute forecaster, the opening forecast, the autopilot and the paper robot's history", async (t) => {
  const s = await boot();
  t.after(s.close);
  const r = await s.request("GET", "/api/admin/health", { cookie: s.admin });
  assert.equal(r.status, 200, r.text);
  const brains = r.json.checks.filter((/** @type {{ group: string; }} */ c) => c.group === "Automation brains");
  const ids = brains.map((/** @type {{ id: any; }} */ c) => c.id);
  for (const id of ["horizon", "openfc", "autopilot"]) assert.ok(ids.includes(id), `${id} is listed`);
  for (const c of brains) assert.ok(["ok", "warn", "off", "error"].includes(c.status) && c.detail, `${c.id} says its state in words`);
  assert.ok(!brains.some((/** @type {{ detail: string; }} */ c) => /The check itself failed/.test(c.detail)), "no check failed to run");
});

test("the live channel over HTTP: a stranger is refused; a signed-in page hears a button pressed anywhere; an idle server is quiet", async (t) => {
  const s = await boot();
  t.after(s.close);
  const http = require("node:http");
  assert.equal((await s.request("GET", "/api/admin/live")).status, 401);
  // listen
  /**
   * @type {any[]}
   */
  const got = [];
  const req = http.request({ host: "127.0.0.1", port: s.port, path: "/api/admin/live", headers: { cookie: s.admin } }, (res) => {
    res.setEncoding("utf8");
    res.on("data", (c) => got.push(c));
  });
  req.end();
  const until = async (/** @type {(...args: any[]) => any} */ f, ms = 3000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (f()) return true;
      await new Promise((r) => setTimeout(r, 25));
    }
    return false;
  };
  assert.ok(await until(() => got.join("").includes("event: hello")), "hello");
  // the watchers' baseline, then two quiet looks
  s.made.live.tick();
  const quietBefore = s.made.live.seq;
  s.made.live.tick();
  s.made.live.tick();
  assert.equal(s.made.live.seq, quietBefore, "nothing changed: nothing published");
  // a button pressed (the owner lifts AI credit protection): its topics arrive
  const r = await s.request("PUT", "/api/admin/ai/spend", { cookie: s.admin, body: { auto: true } });
  assert.equal(r.status, 200, r.text);
  assert.ok(await until(() => got.join("").includes('"topic":"ai"')), "the ai topic arrived");
  // and the watcher sees the same change by itself
  const n = s.made.live.tick();
  assert.ok(n >= 1, "a watcher noticed the AI credit state change");
  req.destroy();
});

test("the option recorder over HTTP: status and history for admins, a bad symbol refused (4 Dec 2026)", async (t) => {
  const s = await boot();
  t.after(s.close);
  assert.equal((await s.request("GET", "/api/admin/option-recorder")).status, 401);
  const st = await s.request("GET", "/api/admin/option-recorder", { cookie: s.admin });
  assert.equal(st.status, 200, st.text);
  assert.ok(["recording", "standing-by", "needs-zerodha"].includes(st.json.state));
  assert.equal(st.json.stored.sessions, 0);
  const h = await s.request("GET", "/api/admin/option-recorder?symbol=NIFTY", { cookie: s.admin });
  assert.equal(h.status, 200, h.text);
  assert.equal(h.json.ivPercentile, null);
  assert.equal((await s.request("GET", "/api/admin/option-recorder?symbol=%3Cx%3E", { cookie: s.admin })).status, 400);
  const sys = (await s.request("GET", "/api/admin/automation", { cookie: s.admin })).json;
  assert.ok(JSON.stringify(sys).includes("Option recorder"), "listed among the automatic systems");
});

test("the call card over HTTP: admins only, a bad symbol refused, and a card or a plain reason otherwise (4 Dec 2026)", async (t) => {
  const s = await boot();
  t.after(s.close);
  assert.equal((await s.request("GET", "/api/admin/market/callcard/INFY")).status, 401);
  // refused: by the front guard as a path trick (404, server/shield.js, 5 Dec 2026), or by the route's own symbol check (400)
  assert.ok([400, 404].includes((await s.request("GET", "/api/admin/market/callcard/..%2Fx", { cookie: s.admin })).status));
  assert.equal((await s.request("GET", "/api/admin/market/callcard/bad%20symbol!", { cookie: s.admin })).status, 400, "the route's own check still refuses a bad symbol");
  const r = await s.request("GET", "/api/admin/market/callcard/INFY", { cookie: s.admin });
  assert.ok([200, 502].includes(r.status), r.text);
  if (r.status === 200) {
    assert.equal(r.json.card.symbol, "INFY");
    assert.ok(r.json.card.available ? r.json.card.horizons.length >= 1 : r.json.card.reason);
    assert.ok(Array.isArray(r.json.live.rows));
  }
});

test("automation over HTTP: every automatic system and every catch-up duty is listed, with what needs you said plainly", async (t) => {
  const s = await boot();
  t.after(s.close);
  assert.equal((await s.request("GET", "/api/admin/automation")).status, 401);
  const r = await s.request("GET", "/api/admin/automation", { cookie: s.admin });
  assert.equal(r.status, 200, r.text);
  const ids = r.json.duties.map((/** @type {{ id: any; }} */ d) => d.id);
  for (const id of ["history", "forecaster-train", "forecaster-learn", "open-forecast", "setup-lab", "level-learner", "screener-history", "behaviour", "bench", "callcard-score", "ai-opinions"]) assert.ok(ids.includes(id), `${id} is a duty`);
  // the bench (phase 3, 4 Dec 2026): quiet hours only; reads stored bars, so it does not wait for the Zerodha login
  assert.equal(r.json.duties.find((/** @type {{ id: string; }} */ d) => d.id === "bench").quietOnly, true);
  // the daily behaviour refresh (4 Dec 2026): waits for quiet hours, and without Zerodha it is not behind
  const beh = r.json.duties.find((/** @type {{ id: string; }} */ d) => d.id === "behaviour");
  assert.equal(beh.quietOnly, true);
  assert.equal(beh.state, "ok", "no Zerodha session in the test: nothing to refresh");
  for (const d of r.json.duties) assert.ok(["ok", "behind", "waiting", "failed", "running"].includes(d.state) && d.what, `${d.id} says its state`);
  const sys = Object.fromEntries(r.json.systems.map((/** @type {{ id: any; }} */ x) => [x.id, x]));
  assert.match(sys.zerodha.schedule, /cannot be automatic/);
  assert.equal(sys.ai.state, "click-only");
  assert.ok(sys.horizon && sys.open && sys.autopilot && sys.robot);
  assert.match(sys.behaviour.schedule, /Once a day outside market hours, with no page open/);
  assert.ok(sys.bench && sys.bench.state !== "needs-zerodha", "the bench needs no Zerodha session");
  // its record is read by any admin; only a superadmin may start it
  assert.equal((await s.request("GET", "/api/admin/bench", { cookie: s.admin })).json.bench.rules.version, 3); // 3 since 30 Dec 2026: one plan rule for every engine
  assert.deepEqual(r.json.systems.filter((/** @type {{ state: string; }} */ x) => x.state === "unknown").map((/** @type {{ id: any; detail: any; }} */ x) => `${x.id}: ${x.detail}`), [], "no system failed to report");
  // the health page carries the supervisor too
  const h = await s.request("GET", "/api/admin/health", { cookie: s.admin });
  assert.ok(h.json.checks.some((/** @type {{ id: string; detail: string; }} */ c) => c.id === "supervisor" && /behind|Nothing is behind|Catching up/.test(c.detail)));
  // only the owner may ask it to look now
  const run = await s.request("POST", "/api/admin/automation/run", { cookie: s.admin });
  assert.equal(run.status, 200, run.text);
  // the recorder, its learner and the backups are duties and systems too
  for (const id of ["flow-learner", "backup"]) assert.ok(ids.includes(id), `${id} is a duty`);
  assert.equal(ids[ids.length - 1], "backup", "the backup is made after everything else has caught up");
  assert.match(sys.recorder.schedule, /Every minute from 9:15 to 15:30, with no page open/);
  assert.ok(sys.flow && sys.backup);
  assert.ok(h.json.checks.some((/** @type {{ id: string; }} */ c) => c.id === "recorder") && h.json.checks.some((/** @type {{ id: string; }} */ c) => c.id === "backup"));
});

test("data and backups over HTTP: the recorder's state, every dataset as a download, a backup made and fetched — owner only", async (t) => {
  const s = await boot();
  t.after(s.close);
  assert.equal((await s.request("GET", "/api/admin/recorder")).status, 401);
  assert.equal((await s.request("GET", "/api/admin/vault")).status, 401);
  const rec = await s.request("GET", "/api/admin/recorder", { cookie: s.admin });
  assert.equal(rec.status, 200, rec.text);
  assert.ok(["recording", "needs-zerodha", "closed"].includes(rec.json.state));
  assert.match(rec.json.what, /quantity waiting to buy and to sell/);
  assert.equal(rec.json.learner.on, false, "nothing is used before it is proven");
  assert.equal(rec.json.learner.needed, 20000);

  const v = await s.request("GET", "/api/admin/vault", { cookie: s.admin });
  assert.equal(v.status, 200, v.text);
  assert.deepEqual(v.json.settings, { auto: true, keep: 5 });
  const all = v.json.datasets.flatMap((/** @type {{ items: any; }} */ g) => g.items);
  for (const id of ["tape", "robot_history", "horizon_forecasts", "horizon_learning", "tape_learning", "journal_fills"]) assert.ok(all.some((/** @type {{ id: string; }} */ x) => x.id === id), `${id} is listed`);
  assert.ok(!all.some((/** @type {{ id: string; }} */ x) => /db\.json/.test(x.id)));
  assert.match(v.json.restore, /node server\/restore\.js/);

  // a list as JSON and as CSV; nothing outside the store can be asked for
  const json = await s.request("GET", "/api/admin/vault/collection/horizon_forecasts?format=json", { cookie: s.admin });
  assert.equal(json.status, 200);
  assert.match(json.headers["content-disposition"], /attachment; filename="horizon_forecasts\.json"/);
  assert.ok(Array.isArray(json.json));
  const csv = await s.request("GET", "/api/admin/vault/collection/horizon_forecasts?format=csv", { cookie: s.admin });
  assert.equal(csv.status, 200);
  assert.match(csv.headers["content-type"], /text\/csv/);
  assert.equal((await s.request("GET", "/api/admin/vault/collection/..%2Fdb", { cookie: s.admin })).status, 404);
  assert.equal((await s.request("GET", "/api/admin/vault/doc?name=db.json", { cookie: s.admin })).status, 404, "the accounts record is only in a full backup");
  assert.equal((await s.request("GET", "/api/admin/vault/doc?name=..%2Fsettings.key", { cookie: s.admin })).status, 404);
  assert.equal((await s.request("GET", "/api/admin/vault/tape/2026-01-01", { cookie: s.admin })).status, 404);
  assert.equal((await s.request("GET", "/api/admin/vault/history/NOPE", { cookie: s.admin })).status, 404);
  assert.equal((await s.request("GET", "/api/admin/vault/backups/..%2F..%2Fdb.json", { cookie: s.admin })).status, 404);

  // a backup now: listed, downloadable, a whole file; the settings are kept; it can be deleted
  const made = await s.request("POST", "/api/admin/vault/backup", { cookie: s.admin });
  assert.equal(made.status, 200, made.text);
  assert.equal(made.json.backups.length, 1);
  assert.match(made.json.backups[0].file, /^drishtiai-backup-\d{4}-\d{2}-\d{2}-\d{6}\.ndjson\.gz$/);
  assert.ok(made.json.job.counts.doc >= 1);
  const file = await new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port: s.port, path: made.json.backups[0].href, headers: { cookie: s.admin } }, (res) => {
      /**
       * @type {any[] | readonly Uint8Array<ArrayBufferLike>[]}
       */
      const parts = /** @type {any} */ ([]);
      res.on("data", (c) => /** @type {import("./helpers/surely").Having<typeof parts, "push">} */ (parts).push(c));
      res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(parts), type: res.headers["content-type"] }));
    }).on("error", reject);
  });
  assert.equal(file.status, 200);
  assert.equal(file.type, "application/gzip");
  const lines = require("node:zlib").gunzipSync(file.body).toString("utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines[0].kind, "meta");
  assert.equal(lines[lines.length - 1].kind, "end");
  assert.ok(lines.some((l) => l.kind === "doc" && l.name === "db.json"), "a full backup holds the settings too");
  const set = await s.request("PUT", "/api/admin/vault/settings", { cookie: s.admin, body: { auto: false, keep: 3 } });
  assert.deepEqual(set.json.settings, { auto: false, keep: 3 });
  const auto = await s.request("GET", "/api/admin/automation", { cookie: s.admin });
  assert.equal(auto.json.systems.find((/** @type {{ id: string; }} */ x) => x.id === "backup").state, "off");
  const del = await s.request("DELETE", `/api/admin/vault/backups/${made.json.backups[0].file}`, { cookie: s.admin });
  assert.equal(del.json.backups.length, 0);
});

test("page and tab opens over HTTP (phase 4, 4 Dec 2026): any admin counts, only a superadmin reads, public pages are not counted", async (t) => {
  const s = await boot();
  t.after(s.close);
  assert.equal((await s.request("POST", "/api/admin/usage/open", { body: { page: "/vdesk/desk" } })).status, 401);
  assert.equal((await s.request("POST", "/api/admin/usage/open", { cookie: s.admin, body: { page: "/vdesk/desk", tab: "Chart" } })).json.counted, "/vdesk/desk#chart");
  assert.equal((await s.request("POST", "/api/admin/usage/open", { cookie: s.admin, body: { page: "/about" } })).json.counted, null);
  const r = await s.request("GET", "/api/admin/usage?days=7", { cookie: s.admin });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.rows.map((/** @type {{ key: any; opens: any; }} */ x) => [x.key, x.opens]), [["/vdesk/desk#chart", 1]]);
});

test("Desk AI over HTTP: ON asks by itself within its limits, with the position as shares of price only, urgent goes to the phone, and OFF nothing changes", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.request("PUT", "/api/admin/ai/settings", { cookie: s.admin, body: { apiKey: KEY } });
  s.market.minute = minuteTape(78, s.market.last);
  s.market.flow = flowStub;
  const L = s.market.last;
  const phone = /** @type {any[]} */ ([]);
  let pos = /** @type {any} */ (null);
  const hooks = /** @type {any} */ (s.made.ai).copilot.desk;
  assert.equal(typeof hooks.position, "function", "app.js gives it the position, the dossier, the filings and the phone");
  assert.equal(await hooks.position("SBIN"), null);
  Object.assign(hooks, { position: async () => pos, filings: async () => ({ filings: [] }), urgent: (/** @type {any} */ n) => phone.push(n) });
  const deskJson = (/** @type {object} */ over = {}) => ({
    ...liveJson(), forecast: [{ horizon: "15 min", direction: "up", level: L, why: "x" }], levels: [], plan: { side: "wait", entry: 0, stop: 0, target: 0, target2: 0, why: "Nothing clean." },
    news: "Nothing filed.", hazards: [], position: { action: "none", stop: 0, exit_price: 0, why: "" }, urgent: { now: false, text: "" }, ...over,
  });
  const live = (/** @type {object} */ body, cookie = s.admin) => s.request("POST", "/api/admin/ai/live/SBIN", { cookie, body });
  const put = (/** @type {object} */ json) => s.claude.queue.push(/** @type {any} */ ({ json, usage: { input_tokens: 9000, output_tokens: 900 } }));

  // the same automatic reading without the button ON is refused, as before
  assert.equal((await live({ reason: "switched-on" })).json.error, "not_asked");
  put(deskJson());
  let r = await live({ reason: "switched-on", desk: true });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.read.desk.full, true);
  assert.equal(r.json.read.desk.plan.side, "wait");
  assert.equal(r.json.read.desk.position, null);
  assert.ok(r.json.deskModel.name);
  const ask1 = s.claude.requests.at(-1);
  assert.match(JSON.stringify(ask1.body.messages), /"?fullLook/);

  // the position opens: asked at once, a full look; what leaves has no quantity and no rupees of it
  s.clock.ms += 30000;
  pos = { key: "long|9137", snapshot: { position: { symbol: "SBIN", side: "long", quantity: 9137, average: L, product: "MIS", last: L, netPnl: -4321.55 }, deskExitCoach: { signal: "PROTECT", stop: L * 0.99, target: L * 1.01 } }, stop: { at: L * 0.99, covers: "the whole position" } };
  put(deskJson({ position: { action: "exit-now", stop: 0, exit_price: L, why: "The reason is gone." }, urgent: { now: true, text: "Exit: the price has lost VWAP." } }));
  r = await live({ reason: "position", event: "opened", desk: true });
  assert.equal(r.status, 200, r.text);
  const sent = JSON.stringify(s.claude.requests.at(-1).body.messages);
  for (const re of [/9,?137/, /4,?321\.5/]) { const m = re.exec(sent); assert.ok(!m, m ? sent.slice(Math.max(0, m.index - 80), m.index + 60) : ""); }
  assert.match(sent, /restingStop/);
  assert.equal(r.json.read.desk.position.action, "exit-now");
  assert.equal(phone.length, 1);
  assert.match(phone[0].title, /EXIT ADVISED · SBIN/);

  // a short look a minute later, with its own last full look; the same advice is not sent to the phone again
  s.clock.ms += 61000;
  put(deskJson({ forecast: [], position: { action: "exit-now", stop: 0, exit_price: L, why: "Still." } }));
  r = await live({ reason: "trouble", event: "worse", desk: true });
  assert.equal(r.json.read.desk.full, false);
  assert.equal(r.json.full.forecast.length, 1, "the full look stays on the page");
  assert.match(JSON.stringify(s.claude.requests.at(-1).body.messages), /yourLastFullLook/);
  assert.equal(phone.length, 1);

  // too soon is not asked, and the page is told so
  s.clock.ms += 20000;
  const n = s.claude.requests.length;
  assert.ok((await live({ reason: "move", desk: true })).json.skipped);
  assert.equal(s.claude.requests.length, n);

  // one whose reading saw the owner's position stays the owner's
  const own = (await s.request("GET", "/api/admin/ai/live/SBIN", { cookie: s.admin })).json;
  assert.equal(own.reads.length, 3);
  const other = await /** @type {any} */ (s.made.ai).copilot.view("SBIN", { mine: false });
  assert.equal(other.reads.length, 1);
  assert.equal(other.money, null);
  assert.ok(!JSON.stringify(other).includes("exit-now"));
});

test("Desk AI asks the default model alone: a failure is asked again of the same model, and its own reason is shown, never another company's", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.request("PUT", "/api/admin/ai/settings", { cookie: s.admin, body: { apiKey: KEY } });
  const ai = /** @type {any} */ (s.made.ai);
  ai.setSettings({ provider: "nvidia", apiKey: "nvapi-test-key-1234567890abcdef", use: false });
  assert.ok(ai.modelChain().length > 1, "another company could be asked");
  s.market.minute = minuteTape(78, s.market.last);
  s.market.flow = flowStub;
  Object.assign(ai.copilot.desk, { position: async () => null, filings: async () => ({ filings: [] }), urgent: () => {} });
  const good = { ...liveJson(), forecast: [], levels: [], plan: { side: "wait", entry: 0, stop: 0, target: 0, target2: 0, why: "Nothing clean." }, news: "", hazards: [], position: { action: "none", stop: 0, exit_price: 0, why: "" }, urgent: { now: false, text: "" } };
  const live = () => s.request("POST", "/api/admin/ai/live/SBIN", { cookie: s.admin, body: { reason: "manual", desk: true } });
  const since = (/** @type {number} */ n) => s.claude.requests.slice(n).map((/** @type {any} */ r) => r.body);

  // cut off: asked again with more room; a format refused: asked again in words
  let n = s.claude.requests.length;
  s.claude.queue.push({ text: "{", stop: "max_tokens" }, { status: 400, type: "invalid_request_error", message: "schema" }, { json: good });
  let r = await live();
  assert.equal(r.status, 200, r.text);
  let sent = since(n);
  assert.equal(sent.length, 3);
  assert.equal(new Set(sent.map((/** @type {any} */ b) => b.model)).size, 1);
  assert.equal(sent[1].max_tokens, sent[0].max_tokens * 2);
  assert.ok(sent[0].output_config.format && !sent[2].output_config.format);

  // no credit: asking again cannot help, and the page is told whose reason it is
  s.clock.ms += 120000;
  n = s.claude.requests.length;
  s.claude.fail = { status: 400, type: "invalid_request_error", message: "Your credit balance is too low" };
  r = await live();
  sent = since(n);
  assert.equal(sent.length, 1);
  assert.match(r.json.message, /^Claude .*no credit left/);
  assert.doesNotMatch(r.json.message, /NVIDIA|gemma/i);
});
