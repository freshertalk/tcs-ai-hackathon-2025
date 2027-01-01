"use strict";
// Logged in to Zerodha, and Zerodha not answering, are two things (29 Dec 2026): the status says which, so the top bar's light can.
const test = require("node:test");
const assert = require("node:assert/strict");
const { governorFor } = require("../kite-governor");
const { bootDay } = require("../perf/day");
const { surely } = require("./helpers/surely");

test("market status: answering is false only while the key's requests keep failing, and true again after one answer", async () => {
  const d = await bootDay();
  try {
    const status = async () => (await d.req("GET", "/api/admin/market/status", { cookie: d.admin })).json.kite;
    let k = await status();
    assert.equal(k.connected, true);
    assert.equal(k.answering, true);
    const key = d.made.market._settings().kiteApiKey;
    const g = governorFor(surely(key), /** @type {any} */ ({ breaker: { failures: 5, openMs: 15000 } }));
    const boom = () => Promise.reject(Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }));
    for (let i = 0; i < 5; i += 1) await assert.rejects(surely(g).run("other", boom, { priority: "background" }));
    k = await status();
    assert.equal(k.connected, true, "still logged in");
    assert.equal(k.answering, false);
    // and the list of automatic systems (the Now page, Automation) says the same of the session
    const session = async () => (await d.req("GET", "/api/admin/automation", { cookie: d.admin })).json.systems.find((/** @type {{ id: string; }} */ x) => x.id === "zerodha");
    assert.match((await session()).detail, /Logged in, but Zerodha is not answering/);
    await surely(g).run("other", () => Promise.resolve({ status: 200, ok: true }), { priority: "trade" });
    assert.equal((await status()).answering, true);
    assert.equal((await session()).detail, "Connected");
  } finally {
    await d.close();
  }
});
