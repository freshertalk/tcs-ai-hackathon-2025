"use strict";
// 1 Jan 2027, the owner: an intraday position forgotten at the end of the day is closed here before ITS OWN square-off time at Zerodha,
// which can differ from stock to stock, and it is tried until that minute. Against the mock Zerodha; no network.

const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, at } = require("./chattrade-helpers");

/** What the pages were told: "level|title|text". */
function told(/** @type {any} */ s) {
  /** @type {string[]} */ const out = [];
  const was = s.made.trading.onNotice;
  s.made.trading.onNotice = (/** @type {any} */ n) => {
    out.push(`${n.level}|${n.title}|${n.text}`);
    return was(n);
  };
  return out;
}
const qty = (/** @type {any} */ s, /** @type {string} */ sym, ex = "NSE") => s.sim.position(sym, "MIS", ex).quantity;

test("two stocks with different square-off times: each is closed five minutes before its own, and never after it", async () => {
  // under the rules of August to December 2026 a stock with futures went at 3:12 PM and the rest at 3:25 PM
  const then = (/** @type {string} */ hhmm) => Date.parse(`2026-11-20T${hhmm}:00+05:30`);
  const s = await boot({ clockAt: then("14:00") });
  try {
    await s.switchOn();
    s.made.market.derivatives = async () => [{ n: "SBIN", y: "FUT" }];
    s.made.trading._fnoDay = "";
    s.made.trading.squareOffMinOf("SBIN"); // the list is read in the background
    await new Promise((r) => setTimeout(r, 20));
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
    s.sim.manual({ symbol: "INFY", side: "SELL", quantity: 10 });
    s.clock.t = then("15:06");
    await s.ct.eodTick();
    assert.deepEqual([qty(s, "SBIN"), qty(s, "INFY")], [20, -10], "a minute early: nothing");
    s.clock.t = then("15:07");
    await s.ct.eodTick();
    assert.deepEqual([qty(s, "SBIN"), qty(s, "INFY")], [0, -10], "SBIN's time, not INFY's");
    assert.deepEqual([s.ct._ownTimeCame("SBIN"), s.ct._ownTimeCame("INFY")], [true, false], "a fill in INFY still gets its stop");
    s.clock.t = then("15:19");
    await s.ct.eodTick();
    assert.equal(qty(s, "INFY"), -10);
    s.clock.t = then("15:20");
    await s.ct.eodTick();
    assert.equal(qty(s, "INFY"), 0);
    // at Zerodha's own time it is Zerodha's: two exits at once could open the other way
    s.sim.manual({ symbol: "INFY", side: "BUY", quantity: 5 });
    s.clock.t = then("15:25");
    await s.ct.eodTick();
    assert.equal(qty(s, "INFY"), 5);
  } finally {
    await s.close();
  }
});

test("an exit Zerodha refused at 3:20 is sent again until it goes, and said once; a position opened after it is closed too; BSE as well", async () => {
  const s = await boot({ clockAt: at("14:00") });
  try {
    await s.switchOn();
    s.ct._flatWaits = [];
    const said = told(s);
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
    s.sim.fail({ method: "POST", path: /orders/, times: 2, status: 400, message: "RMS: blocked for a moment" });
    s.clock.t = at("15:20");
    await s.ct.eodTick();
    s.clock.t += 15000;
    await s.ct.eodTick();
    assert.equal(qty(s, "SBIN"), 20);
    assert.equal(said.filter((x) => /^danger\|An intraday position may still be open/.test(x)).length, 1, said.join("\n"));
    s.clock.t += 15000;
    await s.ct.eodTick();
    assert.equal(qty(s, "SBIN"), 0, "the third try went");
    assert.ok(said.some((x) => /^warn\|Exit sent before Zerodha's square-off: SBIN/.test(x)));
    // in Kite, at 3:22
    s.sim.instrument("BSE", "INFY", { last: 1500 });
    s.sim.manual({ symbol: "TATASTEEL", side: "SELL", quantity: 40 });
    s.sim.manual({ exchange: "BSE", symbol: "INFY", side: "BUY", quantity: 3 });
    s.clock.t = at("15:22");
    await s.ct.eodTick();
    assert.deepEqual([qty(s, "TATASTEEL"), qty(s, "INFY", "BSE")], [0, 0]);
    const sent = s.placed().length;
    s.clock.t += 15000;
    assert.equal(await s.ct.eodTick(), null);
    assert.equal(s.placed().length, sent, "nothing open: nothing sent");
  } finally {
    await s.close();
  }
});

test("an exit accepted at 3:20 and rejected a moment later is not told as gone: said once, with the reason, and sent again", async () => {
  const s = await boot({ clockAt: at("14:00") });
  try {
    await s.switchOn();
    s.ct._flatWaits = [];
    const said = told(s);
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
    const [place, fills] = [s.sim._place.bind(s.sim), s.sim._try];
    s.sim._place = (/** @type {any} */ v, /** @type {any} */ f, /** @type {any} */ more) => {
      s.sim._try = () => {};
      const r = place(v, f, more);
      s.sim._try = fills;
      Object.assign(s.sim.order(r.id), { status: "REJECTED", status_message: "RMS: blocked", pending_quantity: 0 });
      return r;
    };
    s.clock.t = at("15:20");
    for (let i = 0; i < 5; i += 1) {
      await s.ct.eodTick();
      s.clock.t += 15000;
    }
    assert.equal(qty(s, "SBIN"), 20);
    assert.equal(said.filter((x) => /Exit sent/.test(x)).length, 0, said.join("\n"));
    assert.equal(said.filter((x) => /^danger\|An intraday position may still be open\|SBIN: Zerodha rejected the exit: RMS: blocked/.test(x)).length, 1);
    s.sim._place = place;
    await s.ct.eodTick();
    assert.equal(qty(s, "SBIN"), 0);
    assert.equal(said.filter((x) => /Exit sent/.test(x)).length, 1);
  } finally {
    await s.close();
  }
});

test("delivery is never touched, and a skipped day stays skipped at every look", async () => {
  const s = await boot({ clockAt: at("14:00") });
  try {
    await s.switchOn();
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
    s.sim.manual({ symbol: "INFY", side: "BUY", quantity: 2, product: "CNC" });
    s.ct.skipSquareOff("x");
    for (const t of ["15:15", "15:20", "15:22", "15:24"]) {
      s.clock.t = at(t);
      await s.ct.eodTick();
    }
    assert.equal(qty(s, "SBIN"), 20);
    s.ct._st.eod.skipped = false;
    await s.ct.eodTick();
    assert.equal(qty(s, "SBIN"), 0);
    assert.equal(s.sim.position("INFY", "CNC").quantity, 2);
  } finally {
    await s.close();
  }
});

test("the Trading switch OFF by the owner's hand: nothing is sent, and ten minutes before the end every page is told so", async () => {
  const s = await boot({ clockAt: at("14:00") });
  try {
    await s.switchOn();
    await s.switchOff();
    const said = told(s);
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
    for (const t of ["15:15", "15:20", "15:24"]) {
      s.clock.t = at(t);
      await s.ct.eodTick();
    }
    assert.equal(s.placed().length, 0);
    assert.equal(said.length, 1);
    assert.match(said[0], /^danger\|Still open: SBIN\|The Trading switch is OFF, so this server will NOT close it\. Zerodha does at 3:25 PM/);
  } finally {
    await s.close();
  }
});

test("with the switch ON the warning names each stock's own time; a new intraday entry from then on is refused, an exit is not", async () => {
  const s = await boot({ clockAt: at("14:00") });
  try {
    await s.switchOn();
    const said = told(s);
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
    s.clock.t = at("15:15");
    await s.ct.eodTick();
    assert.match(said.join("\n"), /warn\|Still open: SBIN\|Close it yourself now for your own price\. SBIN: this server closes it at 3:20 PM \(Zerodha at 3:25 PM\)/);
    const t = s.made.trading;
    const buy = (/** @type {string} */ ref) => t.place({ confirm: true, clientRef: ref, exchange: "NSE", symbol: "INFY", side: "BUY", type: "MARKET", product: "MIS", quantity: 1, refPrice: 1500 }, "x");
    s.clock.t = at("15:19");
    await buy("entry-before-0001");
    s.clock.t = at("15:21");
    await assert.rejects(() => buy("entry-after-00001"), /this server closes open intraday \(MIS\) positions in INFY from 3:20 PM, before Zerodha does at 3:25 PM/);
    await t.exit({ confirm: true, clientRef: "exit-own-000001", exchange: "NSE", symbol: "INFY", product: "MIS", type: "MARKET" }, "x");
    assert.equal(qty(s, "INFY"), 0);
    const view = t._squareOffs([{ exchange: "NSE", symbol: "SBIN", product: "MIS", quantity: 20 }]).SBIN;
    assert.deepEqual([view.clock, view.ours], ["3:25 PM", "3:20 PM"]);
    s.ct.skipSquareOff("x");
    await buy("entry-skipped-001");
  } finally {
    await s.close();
  }
});
