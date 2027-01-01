"use strict";
// What the Desk and the Watchlist offer at each time of the trading day (29 Dec 2026): an entry price only while a new trade may be started.
const test = require("node:test");
const assert = require("node:assert/strict");
const { bootDay } = require("../perf/day");

test("before the open, in the first 15 minutes, mid-morning, after 2:45 PM and in the square-off window", async () => {
  const d = await bootDay();
  try {
    await d.req("PUT", "/api/admin/market/watchlist", { cookie: d.admin, body: /** @type {any} */ ({ symbols: d.symbols }) });
    const desk = async () => (await d.req("GET", "/api/admin/market/verdict/SBIN", { cookie: d.admin })).json.picture;
    const row = async () => {
      let r;
      for (let i = 0; i < 20; i += 1) {
        r = (await d.req("GET", "/api/admin/market/watchboard", { cookie: d.admin })).json.rows.find((/** @type {any} */ x) => x.symbol === "SBIN");
        if (r.live && r.live.at && Date.parse(r.live.at) >= d.made.market.now() - 1000) break;
        await new Promise((z) => setTimeout(z, 50));
      }
      return r.live;
    };

    d.setTime("09:05");
    let p = await desk();
    assert.match(p.say, /^The market opens at 9:15 AM\. From the last session's high and low: a buy above .* or a sell below .*\. Today's own prices are set at 9:30 AM; no entry before then\.$/);
    assert.ok(p.buy && p.sell, "the last session's two prices are shown before the open");

    d.setTime("09:20");
    p = await desk();
    assert.match(p.say, /No trade yet: the opening range is set at 9:30 AM/);
    assert.ok(p.buy === null && p.sell === null, "nothing is offered while the range forms");
    let live = await row();
    assert.equal(live.shut, "range sets at 9:30 AM");
    assert.equal(live.triggers, undefined);

    d.setTime("10:30");
    p = await desk();
    assert.ok(p.buy, "the side that broke out has its price; a side whose trade would not pay from here has none");
    live = await row();
    assert.equal(live.shut, undefined);
    assert.ok(live.plan || live.triggers);

    d.setTime("15:01");
    p = await desk();
    assert.match(p.say, /No new intraday trade now: after 2:45 PM there is too little time before the broker squares off at 3:\d\d PM/);
    assert.ok(p.buy === null && p.sell === null && p.likely, "no entry prices; the likely range stays");
    live = await row();
    assert.equal(live.shut, "after 2:45 PM");
    assert.ok(!live.triggers && !live.plan);

    d.setTime("15:27");
    p = await desk();
    assert.match(p.say, /the broker is closing intraday positions from 3:\d\d PM\. Be flat\./);
    assert.ok(p.buy === null && p.sell === null);
    assert.equal((await row()).shut, "square-off window");
  } finally {
    await d.close();
  }
});
