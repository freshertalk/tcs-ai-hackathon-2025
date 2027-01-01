"use strict";
// The Risk Guardian, the Exit Guard and Chat Trade TOGETHER (6 Dec 2026, the in-depth test): the three share one trading
// service and one Zerodha account, and the riskiest moments are where they meet — two of them closing the same position, a
// chat order on a day the Guardian has locked, the kill switch while the Guardian's stops rest, a restart in the middle of
// it all. Everything runs against the MOCK Kite server (chattrade/mockkite.js, built on riskguardian/sim.js): no network, no
// real model, no real order. Each test turns the clock itself.

const test = require("node:test");
const assert = require("node:assert/strict");

const { boot, placeCall, T0 } = require("./chattrade-helpers");
const S = require("../riskguardian/synthetic");
const V = require("../riskguardian/venue");
const { LIVE_WORDS } = require("../riskguardian/engine");
const { surely } = require("./helpers/surely");

const OPEN = Date.parse("2026-12-07T03:45:00Z"); // 9:15 AM IST
const RG = "/api/admin/trading/risk-guardian";

/** A calm morning of 1-minute bars ending at T0, so the Guardian has an ATR to work from. */
const calmBars = (/** @type {number} */ price) => {
  const n = Math.floor((T0 - OPEN) / 60000);
  const closes = Array.from({ length: n }, (_, i) => Math.round(price * (1 + 0.0012 * Math.sin(i / 3)) * 20) / 20);
  return S.fromCloses(closes, { minutes: 1, start: OPEN, wiggle: price * 0.0004 });
};

const settle = async (n = 10) => {
  for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r));
};

let refs = 0;
const ref = (p = "xf") => `${p}-${process.pid}-${(refs += 1).toString().padStart(6, "0")}`;

/** The whole app, with price history for the Guardian and helpers for all three features. */
async function start(/** @type {{ again?: any }} */ o = {}) {
  const s = await boot(o);
  if (!o.again) for (const [sym, it] of s.sim.inst) if (sym.startsWith("NSE:")) s.sim.history("NSE", it.symbol, calmBars(it.last));
  s.rg = s.made.riskGuardian;
  s.trading = s.made.trading;
  s.look = async (ms = 3000) => {
    s.clock.t += ms;
    await s.rg.tick();
    await settle();
  };
  s.goLive = async () => {
    await s.switchOn();
    const r = await s.request("PUT", `${RG}/mode`, { cookie: s.admin, body: { mode: "live", confirm: LIVE_WORDS } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
  };
  s.stops = (/** @type {any} */ symbol) => s.sim.live(symbol).filter((/** @type {{ status: string; }} */ x) => x.status === "TRIGGER PENDING");
  s.rgStops = (/** @type {any} */ symbol) => s.stops(symbol).filter((/** @type {{ tag: string; }} */ x) => V.isOurs(x.tag));
  s.qty = (/** @type {any} */ symbol) => (s.sim.position(symbol) ? s.sim.position(symbol).quantity : 0);
  s.exit = (/** @type {any} */ symbol, extra = {}) => s.trading.exit({ confirm: true, exchange: "NSE", symbol, product: "MIS", clientRef: ref(), ...extra }, "owner@test");
  s.card = async (/** @type {any} */ call, text = "x") => {
    const r = await s.say(text, { calls: [call] });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.reply.cards.length, 1, `expected a card, got ${JSON.stringify(r.json.reply).slice(0, 500)}`);
    return r.json.reply.cards[0];
  };
  return s;
}

/* ------------------------------------------------------------ two features closing one position */

test("two exits of one position at the same moment (say a chat card and an Exit Guard approval): one sells, the other is refused — the long never turns into a short", async () => {
  const s = await start();
  try {
    await s.switchOn();
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
    const before = s.placed().length;
    const out = await Promise.allSettled([s.exit("SBIN"), s.exit("SBIN"), s.exit("SBIN", { quantity: 100 })]);
    const sold = out.filter((x) => x.status === "fulfilled");
    assert.equal(sold.length, 1, `exactly one exit goes out: ${JSON.stringify(out.map((x) => x.status === "fulfilled" ? x.value.quantity : x.reason.message))}`);
    assert.equal(s.placed().length - before, 1, "one order reached Zerodha");
    assert.equal(s.qty("SBIN"), 0, "flat — not short 100 or 200");
    for (const x of out.filter((y) => y.status === "rejected")) assert.match(x.reason.message, /no open position|already waiting/i);
  } finally {
    await s.close();
  }
});

test("a LIMIT exit is waiting (the Exit Guard's kind): a second limit for the same shares is refused and names it, a market exit takes its place; never short", async () => {
  const s = await start();
  try {
    await s.switchOn();
    s.sim.manual({ symbol: "INFY", side: "BUY", quantity: 50 });
    const lim = await s.exit("INFY", { type: "LIMIT", price: 1510 });
    assert.equal(lim.quantity, 50);
    assert.equal(s.qty("INFY"), 50, "the limit waits above the market");
    await assert.rejects(() => s.exit("INFY", { type: "LIMIT", price: 1511 }), (/** @type {Error & { status?: number }} */ err) => /already waiting/i.test(err.message) && err.message.includes(lim.orderId) && err.status === 409);
    await assert.rejects(() => s.exit("INFY", { type: "LIMIT", price: 1511, quantity: 10 }), /already waiting/i);
    s.sim.price("NSE", "INFY", 1512);
    assert.equal(s.qty("INFY"), 0, "the limit closed it; nothing else was sold");

    // part of a position covered by a waiting exit: a second limit closes the rest at most, and "exit" means the rest
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
    await s.exit("SBIN", { type: "LIMIT", price: 805, quantity: 30 });
    await assert.rejects(() => s.exit("SBIN", { type: "LIMIT", price: 806, quantity: 71 }), /already waiting/i);
    const rest = await s.exit("SBIN", { type: "LIMIT", price: 806 });
    assert.equal(rest.quantity, 70, "the 30 already being closed are not sold twice");
    // 31 Dec 2026: at the market, "exit" means the position: the limits the price has not reached are withdrawn first
    const now = await s.exit("SBIN");
    assert.equal(now.quantity, 100);
    assert.equal(now.targetsWithdrawn.length, 2);
    assert.equal(s.qty("SBIN"), 0);
    s.sim.price("NSE", "SBIN", 807);
    assert.equal(s.qty("SBIN"), 0, "nothing was left to fill");
  } finally {
    await s.close();
  }
});

test("exit all without cancelling first: a position already covered by a waiting exit is left to it, the others are closed", async () => {
  const s = await start();
  try {
    await s.switchOn();
    s.sim.manual({ symbol: "INFY", side: "BUY", quantity: 50 });
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
    await s.exit("INFY", { type: "LIMIT", price: 1510 });
    const r = await s.trading.exitAll({ confirm: "EXIT ALL", cancelOpen: false, clientRef: ref() }, "owner@test");
    const infy = r.results.find((/** @type {{ symbol: string; }} */ x) => x.symbol === "INFY");
    assert.ok(infy && infy.waiting, `INFY is left to its waiting exit: ${JSON.stringify(r.results)}`);
    assert.equal(s.qty("SBIN"), 0);
    s.sim.price("NSE", "INFY", 1512);
    assert.equal(s.qty("INFY"), 0, "flat, not short 50");
  } finally {
    await s.close();
  }
});

test("Chat Trade's exit while another exit waits: a second limit is refused; an exit at the market takes the waiting one's place, before the card or after it — never reversed", async () => {
  const s = await start();
  try {
    await s.switchOn();
    s.sim.manual({ symbol: "INFY", side: "BUY", quantity: 50 });
    await s.exit("INFY", { type: "LIMIT", price: 1510 }); // e.g. the Exit Guard's approved LIMIT, still waiting
    const r = await s.say("sell my infy at 1520", { calls: [placeCall({ symbol: "INFY", side: "SELL", purpose: "close_or_reduce", quantity_value: 50, order_type: "LIMIT", price: 1520 })] }, { text: "Already waiting." });
    assert.equal(r.json.reply.cards.length, 0, "no card for a second limit while an exit for the same shares waits");
    // 1 Jan 2027: "sell my INFY" at the market is the owner's way out: it is not refused because of a target the price is not at
    const m = await s.card(placeCall({ symbol: "INFY", side: "SELL", purpose: "close_or_reduce", quantity_value: 50 }), "sell my infy");
    await s.confirm(m.id, true);
    await settle();
    assert.equal(s.qty("INFY"), 0);
    s.sim.price("NSE", "INFY", 1512);
    assert.equal(s.qty("INFY"), 0, "the limit went with it: not short 50");

    // the harder order of events: the card first, then another feature's exit, then the press
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 40 });
    const c = await s.card(placeCall({ symbol: "SBIN", side: "SELL", purpose: "close_or_reduce", quantity_value: 40 }), "sell my sbin");
    await s.exit("SBIN", { type: "LIMIT", price: 805 }); // arrives while the card waits for the press
    await s.confirm(c.id, true);
    await settle();
    assert.equal(s.qty("SBIN"), 0, "closed at the market");
    assert.equal(s.sim.live("SBIN").length, 0, "the other feature's limit was withdrawn for it");
    s.sim.price("NSE", "SBIN", 806);
    assert.equal(s.qty("SBIN"), 0, "flat, not short 40");
  } finally {
    await s.close();
  }
});

test("Zerodha's positions lag a moment behind a fill: a second exit right after the first is not sold on the stale figure", async () => {
  const s = await start();
  try {
    await s.switchOn();
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 60 });
    const first = await s.exit("SBIN");
    assert.equal(first.quantity, 60);
    assert.equal(s.qty("SBIN"), 0);
    // the positions read still shows the 60 (Zerodha has not caught up yet), while the order book already shows the fill
    const real = s.trading.positions.bind(s.trading);
    s.trading.positions = async () => {
      const r = await real();
      return { ...r, net: r.net.map((/** @type {{ symbol: string; }} */ p) => (p.symbol === "SBIN" ? { ...p, quantity: 60 } : p)) };
    };
    await assert.rejects(() => s.exit("SBIN"), /already|no open position|just closed/i);
    s.trading.positions = real;
    assert.equal(s.qty("SBIN"), 0, "not short 60");
  } finally {
    await s.close();
  }
});

/* ------------------------------------------------------------ the real Risk Guardian, Live, beside Chat Trade */

test("the real Risk Guardian in Live: a chat entry gets a stop at the broker on the next look; a chat exit leaves no stop behind", async () => {
  const s = await start();
  try {
    await s.goLive();
    const buy = await s.card(placeCall({ symbol: "SBIN", quantity_value: 20 }), "buy 20 sbin");
    assert.equal((await s.confirm(buy.id, true)).status, 200);
    await settle();
    assert.equal(s.qty("SBIN"), 20);
    await s.look();
    const st = s.rgStops("SBIN");
    assert.equal(st.length, 1, "one Guardian stop rests at Zerodha");
    assert.equal(st[0].quantity, 20);
    assert.equal(st[0].transaction_type, "SELL");
    assert.ok(st[0].trigger_price < 800);

    const sell = await s.card(placeCall({ symbol: "SBIN", side: "SELL", purpose: "close_or_reduce", quantity_value: 20 }), "sell my sbin");
    assert.ok(sell.notes.concat(sell.flags.map((/** @type {{ text: any; }} */ f) => f.text)).some((/** @type {string} */ t) => /Risk Guardian/.test(t)), "the card says what happens to the Guardian's stop");
    assert.equal((await s.confirm(sell.id, true)).status, 200);
    await settle();
    assert.equal(s.qty("SBIN"), 0);
    await s.look(500);
    assert.equal(s.rgStops("SBIN").length, 0, "the Guardian withdrew its stop once the position was gone");
    s.sim.price("NSE", "SBIN", 700); // far below where the stop was
    await s.look();
    assert.equal(s.qty("SBIN"), 0, "nothing fired: no reverse position");
  } finally {
    await s.close();
  }
});

test("the chat kill switch with the Guardian Live: the Guardian's stops are cancelled too, everything is closed, and no stop comes back", async () => {
  const s = await start();
  try {
    await s.goLive();
    for (const sym of ["SBIN", "INFY"]) {
      const c = await s.card(placeCall({ symbol: sym, quantity_value: 10 }), `buy 10 ${sym}`);
      assert.equal((await s.confirm(c.id, true)).status, 200);
    }
    await settle();
    await s.look();
    assert.equal(s.rgStops("SBIN").length + s.rgStops("INFY").length, 2);
    const k = await s.request("POST", `${s.CT}/kill`, { cookie: s.admin, body: { confirm: "KILL" } });
    assert.equal(k.status, 200, JSON.stringify(k.json));
    await settle();
    assert.equal(s.sim.live().length, 0, "no order waits at Zerodha");
    assert.equal(s.qty("SBIN"), 0);
    assert.equal(s.qty("INFY"), 0);
    const n = s.placed().length;
    await s.look();
    await s.look();
    assert.equal(s.placed().length, n, "the Guardian placed nothing afterwards: there is nothing to protect");
    const again = await s.say("buy 10 sbin", { calls: [placeCall({ symbol: "SBIN", quantity_value: 10 })] }, { text: "Locked." });
    assert.equal(again.json.reply.cards.length, 0, "chat entries are locked until the next session");
  } finally {
    await s.close();
  }
});

test("the Guardian's daily loss lock reaches Chat Trade: a new entry is refused before any card", async () => {
  const s = await start(/** @type {any} */ ({ funds: 100000 }));
  try {
    await s.goLive();
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
    s.sim.manual({ symbol: "INFY", side: "BUY", quantity: 20 });
    await s.look();
    for (const x of s.sim.live()) s.sim.order(x.order_id).trigger_price = 100; // stops out of the picture: the limit acts alone
    s.sim.price("NSE", "INFY", 1470);
    s.sim.price("NSE", "SBIN", 785);
    await s.look();
    assert.equal(s.rg.state().day.lock.kind, "loss", "the day is locked");
    assert.equal(s.qty("SBIN"), 0);
    const r = await s.say("buy 10 sbin", { calls: [placeCall({ symbol: "SBIN", quantity_value: 10 })] }, { text: "Refused." });
    assert.equal(r.json.reply.cards.length, 0, `no card on a locked day: ${JSON.stringify(r.json.reply).slice(0, 300)}`);
  } finally {
    await s.close();
  }
});

/* ------------------------------------------------------------ restart */

test("restart in the middle of the day: a fresh server on the same data adopts the Guardian's stop, places no second one, and a sent card cannot be sent again", async () => {
  const s1 = await start();
  const { dir, sim, clock } = s1;
  let s2 = null;
  try {
    await s1.goLive();
    const c = await s1.card(placeCall({ symbol: "SBIN", quantity_value: 20 }), "buy 20 sbin");
    assert.equal((await s1.confirm(c.id, true)).status, 200);
    await settle();
    await s1.look();
    assert.equal(s1.rgStops("SBIN").length, 1);
    const sentBefore = sim.sent("place").length;
    await s1.close();

    s2 = await start({ again: { dir, sim, clock } });
    assert.equal(s2.rg.settings().mode, "live", "Live survives the restart");
    await s2.look();
    await s2.look();
    assert.equal(s2.rgStops("SBIN").length, 1, "still exactly one stop");
    assert.equal(sim.sent("place").length, sentBefore, "nothing new was placed: the old stop was adopted");
    const again = await s2.confirm(c.id, true);
    if (again.status === 200) assert.notEqual(again.json.card.status, "waiting", "the answer is the card as it was sent");
    assert.equal(sim.sent("place").length, sentBefore, "a card already sent is never sent a second time after a restart");
    assert.equal(s2.qty("SBIN"), 20);
  } finally {
    if (s2) await s2.close();
  }
});

test("two servers on the same data (a pm2 overlap, a second start by hand): only one trades — the other's Guardian stays in standby, so a gap through the stop is closed once, not twice", async () => {
  const a = await start();
  /**
   * @type {{ switchOn: () => any; request: (arg0: string, arg1: string, arg2: { cookie: any; body: { mode: string; confirm: string; }; }) => any; admin: any; rg: { tick: () => any; }; close: () => any; } | null}
   */
  let b = null;
  try {
    await a.goLive();
    b = await start({ again: { dir: a.dir, sim: a.sim, clock: a.clock } });
    await surely(b).switchOn();
    await surely(b).request("PUT", `${RG}/mode`, { cookie: surely(b).admin, body: { mode: "live", confirm: LIVE_WORDS } });
    a.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
    const both = async () => {
      a.clock.t += 3000;
      await Promise.all([a.rg.tick(), surely(b).rg.tick()]);
      await settle();
    };
    for (let i = 0; i < 3; i += 1) await both();
    assert.equal(a.rgStops("SBIN").length, 1, "one stop");
    a.sim.price("NSE", "SBIN", 700); // a gap far through the stop and its price protection: the stop fires but cannot fill
    for (let i = 0; i < 4; i += 1) await both();
    assert.equal(a.qty("SBIN"), 0, "closed once — not short 100");
    const standby = [a, b].filter((s) => s.rg.state().alerts.some((/** @type {{ title: any; text: any; }} */ x) => /another DrishtiAI server/i.test(`${x.title} ${x.text}`)));
    assert.equal(standby.length, 1, "exactly one of the two says it is standing by");
  } finally {
    if (b) await b.close();
    await a.close();
  }
});

/* ------------------------------------------------------------ soak */

test("soak: 12 positions and 150 looks of moving prices with the Guardian Live — every stop matches its position, no stop loosens, nothing turns short, memory stays bounded", async () => {
  const names = ["SBIN", "INFY", "TATASTEEL"].concat(Array.from({ length: 9 }, (_, i) => `SOAK${i}`));
  const stocks = Object.fromEntries(names.map((n, i) => [n, [100 + i * 37, 5]]));
  const s = await start(/** @type {any} */ ({ stocks, funds: 50000000 }));
  try {
    await s.goLive();
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const px = Object.fromEntries(names.map((n) => [n, s.sim.inst.get(`NSE:${n}`).last]));
    for (const n of names) s.sim.manual({ symbol: n, side: "BUY", quantity: 10 + Math.floor(rnd() * 90) });
    await s.look();
    const best = new Map(); // symbol → the highest trigger seen while the same quantity was held
    const heap0 = process.memoryUsage().heapUsed;
    const took = [];
    for (let i = 0; i < 150; i += 1) {
      for (const n of names) {
        const it = s.sim.inst.get(`NSE:${n}`);
        const tick = it.tick;
        px[n] = Math.max(tick * 20, Math.round((px[n] * (1 + (rnd() - 0.47) * 0.004)) / tick) * tick);
        s.sim.price("NSE", n, Math.round(px[n] * 100) / 100);
      }
      if (i % 25 === 12) {
        const n = names[Math.floor(rnd() * names.length)];
        if (s.qty(n) > 2) s.sim.manual({ symbol: n, side: "SELL", quantity: Math.floor(s.qty(n) / 2) }); // a partial exit by hand
      }
      const t0 = Date.now();
      await s.look(2000);
      took.push(Date.now() - t0);
      for (const n of names) {
        const q = s.qty(n);
        assert.ok(q >= 0, `${n}: the Guardian never sells more than is held (position ${q})`);
        const mine = s.rgStops(n);
        const covered = mine.reduce((/** @type {any} */ a, /** @type {{ pending_quantity: any; }} */ o) => a + o.pending_quantity, 0);
        assert.ok(covered <= q, `${n}: stops cover ${covered}, more than the ${q} held`);
        if (q > 0 && mine.length === 1) {
          const k = `${n}:${q}`;
          const was = best.get(k);
          assert.ok(was === undefined || mine[0].trigger_price >= was - 1e-9, `${n}: the stop moved back from ${was} to ${mine[0].trigger_price}`);
          best.set(k, Math.max(was || 0, mine[0].trigger_price));
        }
      }
    }
    const unprotected = names.filter((n) => s.qty(n) > 0 && s.rgStops(n).reduce((/** @type {any} */ a, /** @type {{ pending_quantity: any; }} */ o) => a + o.pending_quantity, 0) !== s.qty(n));
    assert.deepEqual(unprotected, [], "after the last look every open position is covered exactly");
    took.sort((a, b) => a - b);
    const p95 = took[Math.floor(took.length * 0.95)];
    assert.ok(p95 < 1500, `a look over 12 positions took ${p95} ms (p95)`);
    const grew = (process.memoryUsage().heapUsed - heap0) / 1048576;
    assert.ok(grew < 120, `the heap grew ${grew.toFixed(1)} MB over 150 looks`);
  } finally {
    await s.close();
  }
});
