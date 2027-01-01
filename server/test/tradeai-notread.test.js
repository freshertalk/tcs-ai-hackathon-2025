"use strict";
// 1 Jan 2027: what TradeAI says when Zerodha does not answer. An account that was not read is never "no open positions", and no
// trade is given on a stock whose live price could not be read. The whole server runs on the made-up day (server/perf/day.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const { bootDay } = require("../perf/day");

const PLAN = "**SBIN** looks firm. Buy above 812 with a stop at 800, target 830.";
const aiFetch = async (/** @type {any} */ url, /** @type {any} */ init = {}) => {
  const body = JSON.parse(init.body);
  const text = JSON.stringify(body.messages).includes("READERS:") ? { calls: [], enough: true } : { answer: PLAN, datapoints: [], actions: [] };
  const msg = { id: "m", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(text) }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } };
  return new Response(JSON.stringify(msg), { status: 200, headers: { "content-type": "application/json" } });
};

test("Zerodha down: the account is 'not read', never empty, and a stock without a live price gets no trade", async () => {
  const faults = {};
  const d = await bootDay({ faults, extra: { aiFetch, aiGuard: false } });
  try {
    d.setTime("11:00");
    d.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 50 });
    d.made.ai.tradeai.memoOn = false;
    await d.req("PUT", "/api/admin/market/watchlist", { cookie: d.admin, body: /** @type {any} */ ({ symbols: d.symbols }) });
    await d.req("PUT", "/api/admin/ai/settings", { cookie: d.admin, body: { apiKey: "sk-ant-api03-TESTONLYtestonlyTESTONLY1234567890abcd" } });
    const ask = async (/** @type {string} */ text) => {
      const started = (await d.req("POST", "/api/admin/tradeai/ask", { cookie: d.admin, body: /** @type {any} */ ({ text: text, mode: "fast", temp: true }) })).json;
      let job = started.job || started;
      const id = started.jobId || job.id;
      for (let i = 0; i < 100 && !job.finishedAt; i += 1) {
        const r = (await d.req("GET", `/api/admin/tradeai/job/${id}?wait=1`, { cookie: d.admin })).json;
        job = r.job || r;
        if (!job.finishedAt) await new Promise((r2) => setTimeout(r2, 20));
      }
      return (job.reply || job.message.reply).answer;
    };
    assert.match(await ask("my positions"), /1 open position/);

    faults.call = () => {
      throw new Error("socket hang up");
    };
    d.clock.t += 600000;
    await new Promise((r) => setTimeout(r, 1100)); // past the one-second cache of the account
    for (const [q, what] of [["my positions", "your open positions"], ["when should I exit SBIN", "your open positions"], ["any pending orders?", "your orders"], ["how much margin do I have", "your funds"]]) {
      const a = await ask(q);
      assert.match(a, new RegExp(`could not read ${what} just now`), `${q}: ${a}`);
      assert.doesNotMatch(a, /\*\*no |socket/i, q);
    }
    const buy = await ask("Should I buy SBIN now?");
    assert.match(buy, /^\*\*Not read just now: SBIN's live price and your open positions\.\*\* Zerodha did not answer\./);
    assert.match(buy, /No entry, stop or target is given without the live price|did not match the prices it was given/);
    assert.doesNotMatch(buy, /812|830/);
  } finally {
    await d.close();
  }
});
