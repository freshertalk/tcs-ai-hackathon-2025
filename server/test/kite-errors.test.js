"use strict";
// Zerodha's errors and the last-price read (3 Dec 2026, safety review). No network: a fake fetch.

const test = require("node:test");
const assert = require("node:assert/strict");
const { KiteError } = require("../market/kite");
const { KiteBroker } = require("../trading/broker");

test("an expired login is told apart from a call the account may not make", () => {
  const expired = new KiteError("Incorrect api_key or access_token", { type: "TokenException", status: 403 });
  assert.deepEqual([expired.tokenExpired, expired.permissionDenied], [true, false]);
  // a segment or an API that is not enabled for the account: the login is fine
  const denied = new KiteError("Insufficient permission for that call", { type: "PermissionException", status: 403 });
  assert.deepEqual([denied.tokenExpired, denied.permissionDenied], [false, true]);
  // a 403 that names no kind is read as before
  assert.equal(new KiteError("Kite answered HTTP 403", { status: 403 }).tokenExpired, true);
  assert.equal(new KiteError("Insufficient funds", { type: "MarginException", status: 400 }).tokenExpired, false);
});

test("the broker reads last prices by Zerodha's own keys, and places nothing doing so", async () => {
  /**
   * @type {any[][]}
   */
  const seen = [];
  const fetchImpl = async (/** @type {any} */ url, /** @type {{ method: any; }} */ init) => {
    seen.push([init.method, url]);
    return { ok: true, status: 200, json: async () => ({ status: "success", data: { "NSE:INFY": { instrument_token: 1, last_price: 1512.5 }, "NFO:NIFTY26DECFUT": { instrument_token: 2, last_price: 0 } } }) };
  };
  const b = new KiteBroker({ apiKey: "k", accessToken: "t", fetchImpl: /** @type {any} */ (fetchImpl), gapMs: 0 });
  assert.deepEqual(await b.ltp(["NSE:INFY", "NFO:NIFTY26DECFUT", "NSE:M&M"]), { "NSE:INFY": 1512.5 });
  assert.equal(seen.length, 1);
  assert.equal(seen[0][0], "GET");
  assert.match(seen[0][1], /\/quote\/ltp\?i=NSE%3AINFY&i=NFO%3ANIFTY26DECFUT&i=NSE%3AM%26M$/);
});
