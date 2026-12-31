// Which entries still need a stop-loss order (stopsDue.js): shares are counted, not orders.
import { bareOf, cover, due, givenBack, newlyCovered, progress, uncover } from "./stopsDue";

const entry = (orderId, quantity, more = {}) => ({ orderId, entry: { symbol: "SBIN", exchange: "NSE", side: "BUY", product: "MIS", quantity }, stop: 790, ...more });
const say = (list, taken, u) => cover(progress(list, u), u, newlyCovered(taken, u));
const left = (list) => due(list).map((f) => [f.orderId, bareOf(f)]);

test("a closing order takes off only its own shares, the oldest entry first, and each order is counted once", () => {
  const taken = new Map();
  let l = [entry("1", 100, { filled: true, full: 100 }), entry("2", 50, { filled: true, full: 50 })];
  l = say(l, taken, { id: "9", status: "TRIGGER PENDING", symbol: "SBIN", side: "SELL", quantity: 30 });
  expect(left(l)).toEqual([
    ["1", 70],
    ["2", 50],
  ]);
  l = say(l, taken, { id: "9", status: "COMPLETE", symbol: "SBIN", side: "SELL", quantity: 30, filled: 30 });
  expect(left(l)).toEqual([
    ["1", 70],
    ["2", 50],
  ]);
  l = say(l, taken, { id: "10", status: "COMPLETE", symbol: "SBIN", side: "SELL", quantity: 90, filled: 90 });
  expect(left(l)).toEqual([["2", 30]]);
});

test("another product, exchange, stock or side leaves it alone; an exit still filling counts what has filled", () => {
  const taken = new Map();
  let l = [entry("1", 10, { filled: true, full: 10 })];
  for (const u of [{ product: "CNC" }, { exchange: "BSE" }, { symbol: "INFY" }, { side: "BUY" }]) l = say(l, taken, { id: JSON.stringify(u), status: "COMPLETE", symbol: "SBIN", side: "SELL", exchange: "NSE", product: "MIS", quantity: 10, ...u });
  expect(left(l)).toEqual([["1", 10]]);
  l = say(l, taken, { id: "5", status: "OPEN", symbol: "SBIN", side: "SELL", quantity: 10, filled: 4 });
  expect(left(l)).toEqual([["1", 6]]);
});

test("an entry that fills in part needs a stop for that part, and for more as more fills", () => {
  const taken = new Map();
  let l = [entry("1", 100)];
  l = say(l, taken, { id: "1", status: "OPEN", symbol: "SBIN", side: "BUY", quantity: 100, filled: 40 });
  expect([l[0].filled, bareOf(l[0])]).toEqual([true, 40]);
  l = say(l, taken, { id: "2", status: "TRIGGER PENDING", symbol: "SBIN", side: "SELL", quantity: 40 });
  expect(left(l)).toEqual([]);
  l = say(l, taken, { id: "1", status: "COMPLETE", symbol: "SBIN", side: "BUY", quantity: 100, filled: 100 });
  expect(left(l)).toEqual([["1", 60]]);
  expect(progress([entry("3", 5)], { id: "3", status: "REJECTED", filled: 0 })).toEqual([]);
});

test("1 Jan 2027: a stop the exchange refuses after accepting it is counted back; a withdrawn one, or one never counted, is not", () => {
  const taken = new Map();
  let l = [entry("1", 10, { filled: true, full: 10 })];
  const stop = { id: "2", status: "TRIGGER PENDING", symbol: "SBIN", side: "SELL", quantity: 10 };
  const step = (u) => (l = uncover(say(l, taken, u), u, givenBack(taken, u)));
  step(stop);
  expect(left(l)).toEqual([]);
  step({ ...stop, status: "REJECTED", filled: 0 });
  expect(left(l)).toEqual([["1", 10]]);
  step({ ...stop, status: "REJECTED", filled: 0 }); // told twice
  expect(left(l)).toEqual([["1", 10]]);
  step({ ...stop, id: "3" });
  step({ ...stop, id: "3", status: "CANCELLED", filled: 0 }); // an exit withdraws its stop: no alarm
  expect(left(l)).toEqual([]);
  expect(givenBack(taken, { ...stop, id: "9", status: "REJECTED" })).toBe(0);
});
