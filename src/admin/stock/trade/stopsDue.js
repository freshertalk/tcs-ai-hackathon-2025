// The entries whose stop-loss is not at the exchange yet (31 Dec 2026), as plain arithmetic on the order updates.
//
// WHY: any stop or exit of the stock took the "Place the stop" strip away, whatever its size: ten shares sold out of a hundred, or the
// first of two stops, and nothing said any more that the rest was open. Now shares are counted: what filled, less what closing orders cover.
//
// One entry: { orderId, entry: { symbol, exchange, side, product, quantity: what was ordered }, filled, full: shares filled so far, cov: shares
// covered or closed since, gone: dismissed by hand, stop, from, named, target }

const num = (x) => typeof x === "number" && Number.isFinite(x);
const same = (a, b) => a.symbol === b.symbol && ["exchange", "product"].every((k) => !a[k] || !b[k] || a[k] === b[k]);

/** The shares of an entry that still have no stop (before it fills: what was ordered). */
export const bareOf = (f) => Math.max(0, (f.filled && num(f.full) ? f.full : f.entry.quantity) - (f.cov || 0));

/** The strip's list: not dismissed, and something is left to protect. */
export const due = (list) => list.filter((f) => !f.gone && bareOf(f) > 0);

/** An entry's own update: it filled, in part or whole, or came to nothing. */
export function progress(list, u) {
  if (!u.id) return list;
  return list
    .map((f) => {
      if (f.orderId !== u.id) return f;
      if (u.status === "COMPLETE") return { ...f, filled: true, full: u.filled > 0 ? u.filled : f.entry.quantity };
      if (u.filled > 0) return { ...f, filled: true, full: Math.max(f.full || 0, u.filled) }; // the rest still waits, or was cancelled: what filled is held
      return u.status === "REJECTED" || u.status === "CANCELLED" ? null : f;
    })
    .filter(Boolean);
}

/** The shares an order covers (a stop that rests) or closed, that were not counted before. @param taken Map: order id → shares counted (changed here) */
export function newlyCovered(taken, u) {
  const now = u.status === "TRIGGER PENDING" || u.status === "COMPLETE" ? (num(u.quantity) && u.quantity > 0 ? u.quantity : Infinity) : u.filled > 0 ? u.filled : 0;
  const before = taken.get(u.id) || 0;
  if (!(now > before)) return 0;
  taken.set(u.id, now);
  if (taken.size > 200) taken.delete(taken.keys().next().value);
  return now - before;
}

/** The exchange refused a closing order after accepting it: the shares counted for it have no stop after all (1 Jan 2027). */
export function givenBack(taken, u) {
  const before = u.status === "REJECTED" ? taken.get(u.id) || 0 : 0;
  const kept = u.filled > 0 ? u.filled : 0;
  if (!(before > kept)) return 0;
  taken.set(u.id, kept);
  return before - kept;
}

/** `n` shares fewer are covered: they go back on the newest filled entries of the other side. */
export function uncover(list, order, n) {
  let left = n;
  return list
    .slice()
    .reverse()
    .map((f) => {
      if (!(left > 0) || !(f.cov > 0) || !same(f.entry, order) || !order.side || order.side === f.entry.side) return f;
      const back = Math.min(left, f.cov);
      left -= back;
      return { ...f, cov: f.cov - back };
    })
    .reverse();
}

/** `n` more shares are covered by a closing order: they come off the oldest filled entries of the other side. */
export function cover(list, order, n) {
  let left = n;
  return list.map((f) => {
    if (!(left > 0) || f.gone || !f.filled || !same(f.entry, order) || !order.side || order.side === f.entry.side) return f;
    const take = Math.min(left, bareOf(f));
    left -= take;
    return take > 0 ? { ...f, cov: (f.cov || 0) + take } : f;
  });
}
