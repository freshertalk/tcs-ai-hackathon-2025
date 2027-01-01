"use strict";
// 1 Jan 2027: Chat Trade under the things that go wrong on a real day: an entry that fills in parts, positions that lag behind a fill,
// an exit beside a resting stop, an exit Zerodha refuses, an answer lost on the way, an account that cannot be read for a moment.
// Found by playing random sessions against the mock Zerodha; a small seeded set of those sessions is the last test here.

const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, placeCall } = require("./chattrade-helpers");
const { PaperBook } = require("../chattrade/paper");
const { surely } = require("./helpers/surely");

const settle = async (n = 30) => {
  for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r));
  await new Promise((r) => setTimeout(r, 3));
  for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r));
};
const until = async (/** @type {(...args: any[]) => any} */ ok, ms = 4000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("waited too long");
    await new Promise((r) => setTimeout(r, 5));
  }
};
const square = (o = {}) => ({ name: "square_off", input: { scope: "symbol", symbol: "SBIN", percent: null, order_type: null, price: null, ...o } });
const cardFor = async (/** @type {{ say: (arg0: string, arg1: { calls: any[]; }, arg2: { text: string; }) => any; script: { queue: string | any[]; }; }} */ s, /** @type {{ name: string; input: { symbol: string; side: string; purpose: string; quantity_mode: string; quantity_value: number; order_type: string; price: null; trigger_price: null; iceberg_legs: null; stop_loss_trigger: null; inferred_fields: never[]; } | { scope: string; symbol: string; percent: null; order_type: null; price: null; }; }} */ call) => {
  const r = await s.say("words", { calls: [call] }, { text: "told" });
  /** @type {any[]} */ (s.script.queue).length = 0;
  const c = r.json.reply.cards[0];
  assert.ok(c, `no card: ${JSON.stringify(r.json.reply).slice(0, 300)}`);
  return c;
};
const go = async (/** @type {any} */ s, /** @type {any} */ call) => {
  const c = await cardFor(s, call);
  const r = await s.confirm(c.id, true);
  await settle();
  return { id: c.id, body: r.json, card: () => s.ct._cards.get(c.id) };
};
const qty = (/** @type {{ sim: { position: (arg0: string) => any; }; }} */ s) => (s.sim.position("SBIN") || { quantity: 0 }).quantity;
const stops = (/** @type {{ sim: { live: (arg0: string) => any[]; }; }} */ s) => s.sim.live("SBIN").filter((/** @type {{ order_type: string; }} */ o) => o.order_type === "SL-M");
const covered = (/** @type {any} */ s) => stops(s).reduce((/** @type {any} */ a, /** @type {{ pending_quantity: any; }} */ o) => a + o.pending_quantity, 0);
const withBoot = (/** @type {string | undefined} */ name, /** @type {(...args: any[]) => any} */ fn, /** @type {{ stocks?: { SBIN: number[]; INFY: number[]; TATASTEEL: number[]; ILLIQ: (number | null)[]; } | undefined; funds?: number | undefined; script?: { client: { spec: { providerId: string; model: string; name: string; }; turn(args: { system: any; transcript: any; tools: any[]; }): Promise<{ stop: string; text: any; calls: any; raw: null; provider: string; usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; }; model: string; servedBy: string; }>; }; queue: any[]; seen: { system: any; transcript: any; tools: any; }[]; say: (...answers: any) => number; } | undefined; clockAt?: number | undefined; realModel?: boolean | undefined; again?: null | undefined; } | undefined} */ opts = undefined) =>
  test(name, async () => {
    const s = await boot(opts);
    try {
      await s.switchOn();
      s.made.trading.cancelLooks = [0, 5];
      await fn(s);
    } finally {
      await s.close();
    }
  });

withBoot("an entry that fills in parts has a stop for every part as it fills, never for more than is held", async (/** @type {any} */ s) => {
  s.sim.liquidity.set("NSE:SBIN", 6);
  const e = await go(s, placeCall({ quantity_value: 20, order_type: "LIMIT", price: 800, stop_loss_trigger: 790 }));
  assert.equal(qty(s), 6);
  await until(() => covered(s) === 6);
  s.sim.price("NSE", "SBIN", 800);
  await until(() => covered(s) === 12);
  s.sim.price("NSE", "SBIN", 799.9);
  s.sim.price("NSE", "SBIN", 799.8);
  await until(() => covered(s) === 20);
  const leg = e.card().legs[0];
  assert.equal(leg.status, "COMPLETE");
  assert.equal([leg.stop, ...leg.stop.more].reduce((a, x) => a + x.quantity, 0), 20);
  assert.ok(stops(s).every((/** @type {{ trigger_price: number; }} */ o) => o.trigger_price === 790));
  await s.ct.recover({ force: true });
  assert.equal(covered(s), 20, "a later look places nothing more");
  s.sim.liquidity.set("NSE:SBIN", Infinity);
  s.sim.price("NSE", "SBIN", 789);
  await settle();
  assert.equal(qty(s), 0, "all of it is closed at the stop, and nothing opens the other way");
});

withBoot("the positions show a fill a moment late: the stop waits for them and is placed", async (/** @type {any} */ s) => {
  const real = s.made.trading.positions.bind(s.made.trading);
  let late = 2;
  s.made.trading.positions = async (/** @type {any} */ ...a) => {
    const r = await real(...a);
    const has = r.net.some((/** @type {{ symbol: string; quantity: any; }} */ p) => p.symbol === "SBIN" && p.quantity);
    if (has && late > 0) {
      late -= 1;
      return { ...r, net: r.net.filter((/** @type {{ symbol: string; }} */ p) => p.symbol !== "SBIN") };
    }
    return r;
  };
  const e = await go(s, placeCall({ quantity_value: 10, stop_loss_trigger: 790 }));
  await until(() => covered(s) === 10);
  assert.equal(e.card().legs[0].stop.skipped, undefined);
});

withBoot("'sell my SBIN' beside a resting stop goes; a part keeps the stop for the rest", async (/** @type {any} */ s) => {
  await go(s, placeCall({ quantity_value: 20, stop_loss_trigger: 790 }));
  await until(() => covered(s) === 20);
  const part = await go(s, placeCall({ side: "SELL", purpose: "close_or_reduce", quantity_value: 5 }));
  assert.equal(part.body.card.status, "sent");
  assert.equal(qty(s), 15);
  await until(() => covered(s) === 15);
  const half = await go(s, square({ percent: 40 }));
  assert.equal(half.body.card.status, "sent");
  assert.equal(qty(s), 9);
  await until(() => covered(s) === 9);
  await go(s, placeCall({ side: "SELL", purpose: "close_or_reduce", quantity_value: 9 }));
  assert.equal(qty(s), 0);
  await until(() => s.sim.live("SBIN").length === 0);
});

withBoot("an exit that fills in part and is then cancelled: the stop is back for the shares still open", async (/** @type {any} */ s) => {
  await go(s, placeCall({ quantity_value: 15, stop_loss_trigger: 790 }));
  await until(() => covered(s) === 15);
  s.sim.liquidity.set("NSE:SBIN", 3);
  await go(s, square());
  assert.equal(qty(s), 12);
  await go(s, { name: "cancel_orders", input: { scope: "all_pending", order_id: null, symbol: null } });
  await s.made.trading.sweep();
  await settle();
  assert.deepEqual(stops(s).map((/** @type {{ transaction_type: any; pending_quantity: any; trigger_price: any; }} */ o) => [o.transaction_type, o.pending_quantity, o.trigger_price]), [["SELL", 12, 790]]);
  await s.made.trading.sweep();
  assert.equal(covered(s), 12, "once");
});

withBoot("a square-off Zerodha refuses leaves the stop where it was, and the card says so", async (/** @type {any} */ s) => {
  await go(s, placeCall({ quantity_value: 20, stop_loss_trigger: 790 }));
  await until(() => covered(s) === 20);
  const c = await cardFor(s, square());
  assert.deepEqual(c.legs.map((/** @type {{ action: any; guard: any; }} */ l) => [l.action, Boolean(l.guard)]), [["cancel", true], ["exit", false]]);
  s.sim.fail({ method: "POST", path: /^\/orders\//, status: 400, type: "OrderException", message: "The scrip is frozen" });
  await s.confirm(c.id, true);
  await settle();
  assert.equal(qty(s), 20);
  await until(() => covered(s) === 20);
  const legs = s.ct._cards.get(c.id).legs;
  assert.match(legs[1].error, /frozen/);
  assert.ok(!legs[0].ok);
  // and asked again it closes everything
  const again = await go(s, square());
  assert.equal(again.body.card.status, "sent");
  assert.equal(qty(s), 0);
  assert.equal(s.sim.live("SBIN").length, 0);
});

withBoot("a cancel whose answer is lost: looked up, sent once more when it still waits, and never called uncertain when it is gone", async (/** @type {any} */ s) => {
  for (const after of [true, false]) {
    const e = await go(s, placeCall({ quantity_value: 10, order_type: "LIMIT", price: 780 }));
    const id = e.card().legs[0].orderId;
    s.sim.fail({ method: "DELETE", path: /^\/orders\//, after, status: 504 });
    const c = await go(s, { name: "cancel_orders", input: { scope: "one", order_id: id, symbol: null } });
    assert.equal(c.body.card.status, "sent", `after=${after}`);
    assert.equal(s.sim.order(id).status, "CANCELLED");
  }
});

withBoot("the kill switch goes on when the account cannot be read for a moment or an exit is turned away, and says what it did", async (/** @type {any} */ s) => {
  await go(s, placeCall({ quantity_value: 20, stop_loss_trigger: 790 }));
  await until(() => covered(s) === 20);
  s.sim.fail({ method: "GET", path: /^\/orders$/, times: 1, status: 503 });
  s.sim.fail({ method: "POST", path: /^\/orders\//, status: 400, type: "OrderException", message: "Try again" });
  const r = await s.request("POST", `${s.CT}/kill`, { cookie: s.admin, body: { confirm: "KILL" } });
  assert.equal(r.status, 200);
  await settle();
  assert.equal(qty(s), 0);
  assert.equal(s.sim.live("SBIN").length, 0);
  assert.match(r.json.text, /1 positions closed/);
  assert.doesNotMatch(r.json.text, /NOT done/);
});

withBoot("an exit card pressed after the stop closed the position sends nothing, and offers no card that opens a short", async (/** @type {any} */ s) => {
  await go(s, placeCall({ quantity_value: 20, stop_loss_trigger: 790 }));
  await until(() => covered(s) === 20);
  const c = await cardFor(s, placeCall({ side: "SELL", purpose: "close_or_reduce", quantity_value: 20 }));
  s.sim.price("NSE", "SBIN", 789);
  await settle();
  assert.equal(qty(s), 0);
  const sent = s.placed().length;
  const r = await s.confirm(c.id, true);
  assert.match(r.json.refused, /closed already/);
  assert.equal(r.json.replaced, undefined);
  assert.equal(s.placed().length, sent);
});

withBoot("a new position is told of an order waiting on the other side of the stock", async (/** @type {any} */ s) => {
  await go(s, placeCall({ quantity_value: 50, order_type: "SL-M", trigger_price: 810 }));
  const c = await cardFor(s, placeCall({ side: "SELL", quantity_value: 5 }));
  assert.ok(c.flags.some((/** @type {{ text: string; }} */ f) => /BUY of 50 shares of SBIN is waiting already/.test(f.text) && /opens one the other way/.test(f.text)), JSON.stringify(c.flags));
});

const edit = (/** @type {{ request: (arg0: string, arg1: string, arg2: { cookie: any; body: any; }) => any; CT: any; admin: any; }} */ s, /** @type {any} */ id, /** @type {{ stop?: any; quantity?: number; again?: boolean; }} */ body) => s.request("POST", `${s.CT}/cards/${id}/edit`, { cookie: s.admin, body });

withBoot("an entry with no stop says so before the press, with one to add in one press", async (/** @type {any} */ s) => {
  const c = await cardFor(s, placeCall({ quantity_value: 10 }));
  assert.ok(c.stopHint.price < 800 && c.stopHint.price > 760, JSON.stringify(c.stopHint));
  assert.equal(c.stopHint.risk, Math.round((800 - c.stopHint.price) * 1000) / 100);
  const r = await edit(s, c.id, { stop: c.stopHint.price });
  const next = r.json.replaced;
  assert.equal(next.legs[0].stop.trigger, c.stopHint.price);
  assert.equal(next.legs[0].quantity, 10);
  assert.equal(next.stopHint, undefined);
  await s.confirm(next.id, true);
  await until(() => covered(s) === 10);
  assert.equal(stops(s)[0].trigger_price, c.stopHint.price);
  // on the wrong side it is refused, and the card stands
  const d = await cardFor(s, placeCall({ quantity_value: 10 }));
  const no = await edit(s, d.id, { stop: 900 });
  assert.match(no.json.refused, /must be below the entry/);
  assert.equal(s.ct._cards.get(d.id).status, "waiting");
  // taken off again with an empty box
  const on = (await edit(s, d.id, { stop: 790 })).json.replaced;
  const off = (await edit(s, on.id, { stop: "" })).json.replaced;
  assert.equal(off.legs[0].stop, null);
});

withBoot("an expired card is made again from what was asked, with the figures of now; never one that was sent, and not for ever", async (/** @type {any} */ s) => {
  const c = await cardFor(s, placeCall({ quantity_mode: "rupees", quantity_value: 8000, stop_loss_trigger: 780 }));
  s.clock.t += 5 * 60000;
  s.sim.price("NSE", "SBIN", 790);
  const late = await s.confirm(c.id, true);
  assert.equal(late.status, 410);
  assert.equal(s.ct._cards.get(c.id).status, "expired");
  assert.equal((await edit(s, c.id, { quantity: 5 })).status, 409, "an expired card is not edited");
  const r = await edit(s, c.id, { again: true });
  const next = r.json.replaced;
  assert.equal(next.legs[0].last, 790);
  assert.equal(next.legs[0].stop.trigger, 780);
  assert.equal(s.placed().length, 0, "nothing is sent by it");
  assert.equal((await edit(s, c.id, { again: true })).status, 409, "once");
  await s.confirm(next.id, true);
  await until(() => covered(s) === 10);
  assert.equal((await edit(s, next.id, { again: true })).status, 409, "a card that was sent is never made again");

  // an exit, after its stop has closed the position
  const x = await cardFor(s, placeCall({ side: "SELL", purpose: "close_or_reduce", quantity_value: 10 }));
  const all = await cardFor(s, square());
  s.clock.t += 5 * 60000;
  const both = await edit(s, all.id, { again: true });
  assert.equal(both.json.replaced.legs.length, 2, "a square-off too");
  s.sim.price("NSE", "SBIN", 779);
  await settle();
  assert.equal(qty(s), 0);
  const gone = await edit(s, x.id, { again: true });
  assert.match(gone.json.refused, /closed already/);
  const sent = s.placed().length;
  const old = await cardFor(s, placeCall({ quantity_value: 5 }));
  s.clock.t += 31 * 60000;
  assert.equal((await edit(s, old.id, { again: true })).status, 410);
  assert.equal(s.placed().length, sent);
});

test("the paper book: a stop and a target may rest together, and what one closes the other gives up", async () => {
  let last = 800;
  const p = new PaperBook({ docs: /** @type {any} */ (null), now: () => Date.parse("2026-12-07T05:00:00Z"), quotes: async () => (/** @type {any} */ ({ SBIN: { last } })) });
  await p.place({ symbol: "SBIN", side: "BUY", type: "MARKET", quantity: 20, opening: true });
  await p.place({ symbol: "SBIN", side: "SELL", type: "SL-M", quantity: 20, trigger: 790, reduceOnly: true });
  await assert.rejects(() => p.place({ symbol: "SBIN", side: "SELL", type: "SL-M", quantity: 5, trigger: 780, reduceOnly: true }), (/** @type {Error & { code?: string }} */ e) => e.code === "would_open", "covered already");
  await p.exit({ symbol: "SBIN", quantity: 8, type: "LIMIT", price: 810 });
  await p.place({ symbol: "SBIN", side: "BUY", type: "LIMIT", quantity: 3, price: 700, opening: true });
  last = 811;
  await p.tick();
  await settle();
  const open = () => p.orders().then((l) => l.filter((o) => ["OPEN", "TRIGGER PENDING"].includes(o.status)).map((o) => [o.side, o.type, o.quantity]));
  assert.deepEqual(await open(), [["SELL", "SL-M", 12], ["BUY", "LIMIT", 3]]);
  last = 789;
  await p.tick();
  await settle();
  assert.equal((await p.positions())[0].quantity, 0);
  assert.deepEqual(await open(), [["BUY", "LIMIT", 3]], "an order that opens a position is never touched");
});

/* ------------------------------------------------------------------ random sessions */

const rng = (/** @type {number} */ a) => () => {
  a |= 0;
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/**
 * One made-up session, long only: entries with a stop, exits, square-offs, cancels, price moves, thin trade, lost answers, a restart.
 * @param {number} seed
 */
async function session(seed) {
  const R = rng(seed);
  const pick = (/** @type {string | any[]} */ a) => a[Math.floor(R() * a.length)];
  let s = await boot();
  /**
   * @type {string[]}
   */
  const log = [];
  const told = [];
  const wire = () => {
    s.made.trading.cancelLooks = [0, 5];
    s.ct.onTrouble = (/** @type {{ text: any; }} */ t) => told.push(t.text);
    const on = s.made.trading.notice.bind(s.made.trading);
    s.made.trading.notice = (/** @type {any} */ x) => {
      if (surely(x).level !== "ok" && surely(x).level !== "info") told.push(surely(x).title);
      return on(x);
    };
  };
  const bad = (/** @type {string} */ why) => assert.fail(`seed ${seed}: ${why}\n${log.join("\n")}`);
  try {
    await s.switchOn();
    wire();
    let px = 800;
    for (let i = 0; i < 14; i += 1) {
      s.clock.t += 3000 + Math.floor(R() * 20000);
      if (R() < 0.2) s.sim.fail({ method: pick(["POST", "PUT", "DELETE"]), path: /^\/orders\//, after: R() < 0.6, status: 504 });
      if (R() < 0.15) s.sim.liquidity.set("NSE:SBIN", pick([3, 7, Infinity]));
      const held = qty(s);
      const live = s.sim.live("SBIN");
      const k = R();
      let call = null;
      if (k < 0.3 || (!held && !live.length)) {
        const type = pick(["MARKET", "LIMIT", "SL-M"]);
        call = placeCall({ quantity_value: pick([5, 10, 20]), order_type: type, price: type === "LIMIT" ? px : null, trigger_price: type === "SL-M" ? px + 2 : null, stop_loss_trigger: px - pick([6, 10]) });
      } else if (held && k < 0.5) call = placeCall({ side: "SELL", purpose: "close_or_reduce", quantity_mode: "percent_of_position", quantity_value: pick([50, 100]) });
      else if (held && k < 0.6) call = square({ percent: pick([null, 50]) });
      else if (live.some((/** @type {{ transaction_type: string; }} */ o) => o.transaction_type === "BUY") && k < 0.7) call = { name: "cancel_orders", input: { scope: "one", order_id: live.find((/** @type {{ transaction_type: string; }} */ o) => o.transaction_type === "BUY").order_id, symbol: null } };
      if (call) {
        const r = await s.say("words", { calls: [call] }, { text: "told" });
        /** @type {any[]} */ (s.script.queue).length = 0;
        if (r.status !== 200) bad(`HTTP ${r.status} ${JSON.stringify(r.json)}`);
        const c = r.json.reply.cards[0];
        log.push(`${c ? c.title : `no card: ${r.json.reply.text}`}`);
        if (c) {
          const twice = await Promise.all(Array.from({ length: R() < 0.3 ? 2 : 1 }, () => s.confirm(c.id, true)));
          if (twice.some((/** @type {{ status: number; }} */ x) => x.status >= 500)) bad(`HTTP on confirm ${JSON.stringify(twice.map((/** @type {{ json: any; }} */ x) => x.json))}`);
        }
      } else {
        px += pick([-5, -2, 2, 5]);
        log.push(`price ${px}`);
        s.sim.price("NSE", "SBIN", px);
      }
      await settle();
      if (R() < 0.08) {
        log.push("restart");
        const { chatId } = s;
        await s.close();
        s = await boot(/** @type {any} */ ({ again: { dir: s.dir, sim: s.sim, clock: s.clock } }));
        s.chatId = chatId;
        wire();
      }
      s.clock.t += 3100;
      await s.ct.recover({ force: true });
      await s.made.trading.sweep();
      await settle();
      const now = qty(s);
      const closing = s.sim.live("SBIN").filter((/** @type {{ transaction_type: string; }} */ o) => o.transaction_type === "SELL").reduce((/** @type {any} */ a, /** @type {{ pending_quantity: any; }} */ o) => a + o.pending_quantity, 0);
      log.push(`  held ${now}, closing orders ${closing}`);
      if (now < 0) bad("the position turned round");
      if (closing > now && !s.sim.live("SBIN").some((/** @type {{ transaction_type: string; }} */ o) => o.transaction_type === "BUY")) bad("closing orders for more than is held");
      const said = (surely(s.ct._chats.get(s.chatId)).messages || []).slice(-8).map((/** @type {{ text: any; }} */ m) => m.text).join(" ");
      if (closing < now && !told.length && !/NOT placed|could NOT|unprotected|did NOT confirm|NOT CONFIRMED/.test(said)) bad("shares open with no stop, and nothing said");
      for (const c of s.ct._cards.values()) {
        const sides = new Set(c.legs.filter((/** @type {{ action: string; }} */ l) => l.action === "place").map((/** @type {{ side: any; }} */ l) => l.side));
        const mine = s.sim.orders.filter((/** @type {{ tag: string | undefined; transaction_type: string; }} */ o) => o.tag === c.tag && sides.has(o.transaction_type));
        if (mine.length > c.legs.length) bad(`${c.title} was sent ${mine.length} times`);
        if (mine.length && !c.confirmedAt) bad(`${c.title} was sent without a press`);
      }
      if (!now && !s.sim.live("SBIN").length) told.length = 0;
    }
    s.sim.faults.length = 0;
    s.clock.t += 130000;
    await s.ct.recover({ force: true });
    for (const c of s.ct._cards.values()) if (c.uncertain || ["sending", "checking"].includes(c.status)) bad(`${c.title} was never settled (${c.status})`);
  } finally {
    await s.close();
  }
}

test("random sessions: every order pressed once and sent once, no position turned round, no share without a stop unsaid", async () => {
  for (let i = 1; i <= 12; i += 1) await session(i * 7);
});

withBoot("the model says that an order is placed when none is: the server says what is true under it", async (/** @type {{ say: (arg0: string, arg1: any) => any; script: { queue: string | any[]; }; placed: () => (...args: any[]) => any; }} */ s) => {
  const told = async (/** @type {string} */ words, /** @type {(words: any) => any[]} */ script) => (await /** @type {any} */ (s).say("buy 10 sbin", ...script(words))).json.reply.text;
  const withCard = (/** @type {any} */ words) => [{ calls: [placeCall({ quantity_value: 10 })], text: words }];
  assert.match(await told("Your order for 10 SBIN has been placed.", withCard), /nothing happens before you press Confirm/);
  /** @type {any[]} */ (s.script.queue).length = 0;
  assert.match(await told("Done, 10 SBIN kharid liya.", withCard), /nothing happens before you press Confirm/);
  /** @type {any[]} */ (s.script.queue).length = 0;
  assert.equal(await told("The card is ready for your confirmation.", withCard), "The card is ready for your confirmation.");
  /** @type {any[]} */ (s.script.queue).length = 0;
  assert.equal(await told("Nothing is sent until you confirm.", withCard), "Nothing is sent until you confirm.");
  /** @type {any[]} */ (s.script.queue).length = 0;
  const plain = (/** @type {any} */ words) => [{ text: words }];
  assert.match(await told("I have placed your order.", plain), /Nothing was prepared or sent by this message\./);
  assert.equal(await told("Which stock do you mean?", plain), "Which stock do you mean?");
  const refused = (/** @type {any} */ words) => [{ calls: [placeCall({ quantity_value: 10, stop_loss_trigger: 900 })] }, { text: words }];
  assert.match(await told("Your order was sent.", refused), /Nothing was prepared or sent by this message: The stop for a long position must be below/);
  const read = (/** @type {any} */ words) => [{ calls: [{ name: "get_orders", input: {} }] }, { text: words }];
  assert.equal(await told("Order 1 was cancelled at 10:01.", read), "Order 1 was cancelled at 10:01.", "what was read may be told");
  assert.equal(s.placed().length, 0);
});

withBoot("a model that answers with nothing never leaves an empty bubble: it is asked again, or the server says so", async (/** @type {{ say: (arg0: string, arg1: { calls?: { name: string; input: { about: string; question: any; options: any[]; }; }[] | { name: string; input: { reason: string; message: string; }; }[]; text?: string; }, arg2: { calls?: { name: string; input: { about: string; question: any; options: any[]; }; }[]; text?: string; } | undefined) => any; script: { seen: { transcript: any; }[]; }; placed: () => (...args: any[]) => any; }} */ s) => {
  const ask = (/** @type {string} */ question, options = /** @type {any[]} */ ([])) => ({ calls: [{ name: "ask_user", input: { about: "symbol", question, options } }] });
  let r = (await s.say("buy 10", ask("", ["SBIN"]), ask("Which stock?", ["SBIN", "", "SBIN", "INFY"]))).json.reply;
  assert.equal(r.question.text, "Which stock?");
  assert.deepEqual(r.question.options, ["SBIN", "INFY"]);
  assert.match(JSON.stringify(s.script.seen[1].transcript), /is empty, so nothing was shown/);
  r = (await /** @type {any} */ (s).say("hello", { text: "" })).json.reply;
  assert.match(r.text, /gave no answer\. Nothing was prepared/);
  r = (await s.say("hello", { calls: [{ name: "decline", input: { reason: "other", message: " " } }] }, { text: "Not here." })).json.reply;
  assert.equal(r.decline, null);
  assert.equal(r.text, "Not here.");
  assert.equal(s.placed().length, 0);
});
