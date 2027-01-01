"use strict";
// A request that ran out of time is booked (ai/client.js late(); 1 Jan 2027): it counted as nothing, so the day's limit never saw it and
// Desk AI asked the same model again. A made-up Anthropic; no network.

const test = require("node:test");
const assert = require("node:assert/strict");
const { AiClient } = require("../ai/client");

const schema = { type: "object", properties: { ok: { type: "string" } }, required: ["ok"], additionalProperties: false };
const start = { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-6", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 900, output_tokens: 1 } } };
/** @typedef {Error & { code?: string, usage?: { inputTokens: number, outputTokens: number, estimated?: boolean } }} Failed */
const failed = async (/** @type {() => Promise<unknown>} */ fn) => {
  const awake = setInterval(() => {}, 10); // the clock of AbortSignal.timeout does not keep the process alive by itself
  try {
    await fn();
  } catch (e) {
    return /** @type {Failed} */ (e);
  } finally {
    clearInterval(awake);
  }
  throw new Error("it did not fail");
};
const client = (/** @type {(url: unknown, init: { signal: AbortSignal }) => Promise<Response>} */ fetchImpl) => {
  const c = new AiClient({ apiKey: "sk-ant-test", model: "claude-opus-5-6", fetchImpl: /** @type {any} */ (fetchImpl) });
  c.client.maxRetries = 0;
  return c;
};
const gone = (/** @type {AbortSignal} */ signal) => signal.reason || new DOMException("This operation was aborted", "AbortError");

test("a streamed answer cut by its time limit is booked with what the stream had counted", async () => {
  const c = client(async (_url, init) => {
    const body = new ReadableStream({
      start(ctrl) {
        ctrl.enqueue(new TextEncoder().encode(`event: ${start.type}\ndata: ${JSON.stringify(start)}\n\n`));
        init.signal.addEventListener("abort", () => ctrl.error(gone(init.signal))); // and then nothing more comes
      },
    });
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  });
  const e = await failed(() => c.ask({ system: "S", user: "U", schema, stream: true, limitMs: 80 }));
  assert.equal(e.code, "timeout");
  assert.deepEqual(e.usage, { inputTokens: 900, outputTokens: 1, cacheReadTokens: 0 });
});

test("one that never began to answer is booked by the length of what was sent, and marked an estimate; another failure costs nothing", async () => {
  const silent = client((_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(gone(init.signal)))));
  const system = "s".repeat(4000);
  const user = "u".repeat(2001);
  const e = await failed(() => silent.ask({ system, user, schema, stream: true, limitMs: 60, loose: false }));
  assert.equal(e.code, "timeout");
  assert.deepEqual(e.usage, { inputTokens: Math.ceil(6001 / 4), outputTokens: 0, cacheReadTokens: 0, estimated: true });
  const refused = client(async () => new Response(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }), { status: 401, headers: { "content-type": "application/json" } }));
  const k = await failed(() => refused.ask({ system, user, schema, stream: true, limitMs: 60 }));
  assert.deepEqual([k.code, k.usage], ["bad_key", undefined]);
});

test("a search whose later round fails keeps what the earlier rounds cost", async () => {
  let n = 0;
  const c = client(async () => {
    n += 1;
    if (n === 1) return new Response(JSON.stringify({ id: "m1", type: "message", role: "assistant", model: "claude-opus-5-6", content: [{ type: "text", text: "so far" }], stop_reason: "pause_turn", usage: { input_tokens: 5000, output_tokens: 700, server_tool_use: { web_search_requests: 2 } } }), { status: 200, headers: { "content-type": "application/json" } });
    return new Response(JSON.stringify({ type: "error", error: { type: "api_error", message: "overloaded" } }), { status: 500, headers: { "content-type": "application/json" } });
  });
  const e = await failed(() => c.search({ system: "S", user: "U" }));
  assert.equal(e.code, "upstream");
  assert.deepEqual(e.usage, { inputTokens: 5000, outputTokens: 700, cacheReadTokens: 0, searches: 2 });
});
