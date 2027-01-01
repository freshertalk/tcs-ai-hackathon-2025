"use strict";
// A stream that has gone silent must not look live (30 Dec 2026): each price says how old it is, a stock the stream has gone silent on
// is read from Zerodha at once, and a stream silent for most stocks is opened again. Fake socket, a clock set by hand.
const test = require("node:test");
const assert = require("node:assert/strict");
/**
 * The value, which must be there.
 * @template T
 * @param {T} x
 * @returns {NonNullable<T>}
 */
const present = (x) => {
  assert.ok(x !== null && x !== undefined);
  return /** @type {NonNullable<T>} */ (x);
};
const { KiteTicker } = require("../market/ticker");
const { fakeSocket, until } = require("./helpers/fake-socket");
const { bootDay } = require("../perf/day");

const at = (/** @type {string} */ hms, day = "2026-12-30") => Date.parse(`${day}T${hms}+05:30`);
const A = 408065;
const B = 779521;
const C = 341249;
const THIN = 111105;
const NIFTY = 256265;

/**
 * @param {number[]} tokens
 * @param {number} t0
 */
async function streamOf(tokens, t0) {
  const WS = fakeSocket();
  const clock = { t: t0 };
  const tk = new KiteTicker({ WebSocketImpl: WS, now: () => clock.t, retryMs: 1 });
  tk.setCredentials("K", "T");
  tk.subscribe(tokens);
  await until(() => tk.isLive());
  /**
   * @type {any[][]}
   */
  /** @type {any[]} */
  const asked = [];
  tk.on("silent", (list) => asked.push([...list]));
  // one tick a second for `who` until `to`; the socket's heartbeat always beats; a look every 5 seconds, as the timer does
  const run = async (/** @type {number} */ to, /** @type {any[]} */ who) => {
    for (; clock.t < to; clock.t += 1000) {
      const sock = WS.sockets[WS.sockets.length - 1];
      sock.emit("message", Buffer.from([0]), true);
      if (who.length) sock.push(who.map((token) => ({ token, last: 100 + ((clock.t / 1000) % 7), prevClose: 99, volume: 5 })));
      if ((clock.t / 1000) % 5 === 0 && tk.state === "live") tk._look();
      if (tk.state !== "live") await until(() => tk.isLive());
    }
  };
  return { WS, tk, clock, asked, run };
}

test("one quick stock silent while the others go on: it is named, and the stream stays", async () => {
  const s = await streamOf([A, B, C, THIN], at("10:00:00"));
  await s.run(at("10:01:00"), [A, B, C]);
  assert.deepEqual(s.asked, /** @type {number[][]} */ ([]));
  await s.run(at("10:01:20"), [B, C]);
  assert.deepEqual(s.asked, /** @type {number[][]} */ ([]), "twenty seconds are given");
  await s.run(at("10:01:35"), [B, C]);
  assert.deepEqual(s.asked[0], [A]);
  assert.ok(
    s.asked.every((x) => x.length === 1 && x[0] === A),
    "the thin stock, which never spoke every few seconds, is not called silent"
  );
  assert.equal(s.WS.sockets.length, 1);
  assert.equal(s.tk.status().silent, 1);
  s.tk.close();
});

test("most of them silent: a new connection, with longer and longer pauses while it brings nothing, and at once again after it worked", async () => {
  const s = await streamOf([A, B, C], at("10:00:00"));
  await s.run(at("10:02:00"), [A, B, C]);
  await s.run(at("10:02:30"), [C]);
  assert.equal(s.WS.sockets.length, 2, "two of three: about 20 seconds, no index needed");
  const opened = s.tk.openedAt;
  assert.ok(opened > at("10:02:15") && opened <= at("10:02:26"), new Date(opened).toISOString());
  await s.run(opened + 38000, [C]);
  assert.equal(s.WS.sockets.length, 2, "the second time it waits 40 seconds");
  await s.run(opened + 60000, [C]);
  assert.equal(s.WS.sockets.length, 3);
  await s.run(at("10:20:00"), []);
  const n = s.WS.sockets.length;
  assert.ok(n >= 6 && n <= 9, `${n} connections in 17 silent minutes: tried on, without a storm`);
  await s.run(at("10:25:00"), [A, B, C]);
  const m = s.WS.sockets.length;
  await s.run(at("10:25:30"), []);
  assert.equal(s.WS.sockets.length, m + 1, "it had worked: the next silence is answered after 20 seconds");
  s.tk.close();
});

test("only a stock nobody trades is asked for: a new connection now and then, further and further apart", async () => {
  const s = await streamOf([THIN], at("10:00:00"));
  await s.run(at("10:30:00"), []);
  const n = s.WS.sockets.length;
  assert.ok(n >= 6 && n <= 11, `${n} connections in half an hour`);
  assert.deepEqual(s.asked, /** @type {number[][]} */ ([]));
  s.tk.close();
});

test("the first second of the session, the pre-open and a holiday are no silence", async () => {
  const s = await streamOf([NIFTY, A], at("09:07:00"));
  await s.run(at("09:08:00"), [NIFTY, A]);
  await s.run(at("09:15:15"), []);
  assert.equal(s.WS.sockets.length, 1, "nothing trades from 9:08 to 9:15");
  await s.run(at("09:15:40"), []);
  assert.equal(s.WS.sockets.length, 2, "a quarter past nine and no price: opened again");
  s.tk.close();
  const h = await streamOf([NIFTY], at("11:00:00", "2026-12-25"));
  await h.run(at("11:03:00", "2026-12-25"), []);
  assert.equal(h.WS.sockets.length, 1);
  h.tk.close();
});

test("the answer says how old each price is; a silent stock is read from Zerodha and its price sent to the pages, marked as read", async () => {
  const d = await bootDay();
  try {
    const m = d.made.market;
    d.setTime("10:30");
    await m.instruments();
    const tk = present(m.ticker);
    tk.state = "live";
    tk.openedAt = d.clock.t - 600000;
    const put = (/** @type {string} */ s, /** @type {number} */ last, /** @type {number} */ ageMs, /** @type {boolean} */ quick) => {
      const token = m._token(s);
      tk.refs.set(/** @type {NonNullable<typeof token>} */ (token), 1);
      tk.ticks.set(/** @type {NonNullable<typeof token>} */ (token), { token: /** @type {any} */ (token), last, prevClose: 800, at: d.clock.t - ageMs });
      tk.pace.set(/** @type {NonNullable<typeof token>} */ (token), { n: 50, gap: quick ? 1000 : 30000, at: d.clock.t - ageMs });
      return token;
    };
    const truth = (/** @type {string} */ s) => present([...d.sim.inst.values()].find((x) => x.symbol === s)).last;
    put("SBIN", truth("SBIN"), 1000, true);
    const infy = put("INFY", 1234.5, 26000, true);
    const q = await m.quotes(["SBIN", "INFY"]);
    // SBIN: the poll found the stream's own price, so it is as fresh as the poll; INFY: the poll's newer price wins
    assert.equal(q.quotes.SBIN.asOf, new Date(d.clock.t).toISOString());
    assert.equal(q.quotes.SBIN.streamed, true);
    assert.equal(q.quotes.INFY.last, truth("INFY"));
    d.clock.t += 8000;
    const later = await m.quotes(["SBIN"]);
    assert.equal(later.at, new Date(d.clock.t - 8000).toISOString(), 'not "now": the oldest price in the answer');
    // the stream's own silence: read again without anybody asking, once in ten seconds, and sent out
    /**
     * @type {any}
     */
    /** @type {any[]} */
    const sent = [];
    tk.on("tick", (t) => t.token === infy && sent.push([t.last, t.polled, t.at]));
    d.clock.t += 20000;
    assert.deepEqual(tk.silence().silent.includes(/** @type {NonNullable<typeof infy>} */ (infy)), true);
    await m._reread([/** @type {NonNullable<typeof infy>} */ (infy)]);
    await m._reread([/** @type {NonNullable<typeof infy>} */ (infy)]);
    assert.deepEqual(sent, [[truth("INFY"), true, d.clock.t]]);
    assert.equal((await m.quotes(["INFY"])).quotes.INFY.asOf, new Date(d.clock.t).toISOString());
    // a tick that came in while the quote was on its way is not covered by it
    tk.ticks.set(/** @type {NonNullable<typeof infy>} */ (infy), { token: /** @type {NonNullable<typeof infy>} */ (infy), last: 1300, prevClose: 1500, at: d.clock.t + 50, polled: false });
    tk.correct(/** @type {NonNullable<typeof infy>} */ (infy), /** @type {any} */ ({ last: 1200 }), d.clock.t);
    assert.equal(present(tk.get(/** @type {NonNullable<typeof infy>} */ (infy))).last, 1300);
  } finally {
    await d.close();
  }
});
