"use strict";
// The way out for streamed prices (29 Dec 2026): one per open price stream, between Zerodha's ticks and the page.
//
// Before, every price waited 100 ms so that a burst could go out together. Zerodha sends most stocks about once a second, so
// nearly every price waited for nothing. Now a price goes out at once when its symbol has been quiet for `gapMs`, and only a
// symbol that ticks faster than that is held, its newest price replacing the older one. The limit is the same as before: at
// most one message per symbol per `gapMs`. All the prices of one packet from Zerodha still leave in one write.

/**
 * @param write  (list of { s, ...tick }) → void: send these prices to the page now
 * Returns { push(symbol, tick), close() }
 */
function tickPipe(/** @type {(list: object[]) => unknown} */ write, /** @type {{ gapMs?: number, now?: () => number, soon?: Function, later?: Function, unlater?: Function }} */ { gapMs = 100, now = () => performance.now(), soon = setImmediate, later = setTimeout, unlater = clearTimeout } = {}) {
  /** @type {Map<string, unknown>} */ const pending = new Map(); // symbol → its newest unsent tick
  /** @type {Map<string, number>} */ const sentAt = new Map(); // symbol → when its last price left
  let queued = false;
  /** @type {{ fn: () => void, at: number } | NodeJS.Timeout | null} */ let timer = null;
  let open = true;

  const flush = () => {
    if (!open) return;
    const t = now();
    /** @type {OutRow[]} */ const out = [];
    let next = Infinity;
    for (const [s, tick] of pending) {
      const wait = sentAt.has(s) ? sentAt.get(s) + gapMs - t : 0;
      if (wait > 0) {
        next = Math.min(next, wait);
        continue;
      }
      pending.delete(s);
      sentAt.set(s, t);
      out.push({ s, ...tick });
    }
    if (out.length) write(out);
    if (next < Infinity && !timer) {
      timer = later(() => {
        timer = null;
        flush();
      }, Math.max(1, Math.ceil(next)));
    }
  };

  return {
    push(/** @type {string} */ symbol, /** @type {TickQuoteOut} */ tick) {
      if (!open) return;
      pending.set(symbol, tick);
      if (queued) return;
      queued = true;
      // after the packet being read is finished, so its prices share one write
      soon(() => {
        queued = false;
        flush();
      });
    },
    close() {
      open = false;
      if (timer) unlater(timer);
      timer = null;
      pending.clear();
    },
  };
}

module.exports = { tickPipe };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./service").TickQuoteOut} TickQuoteOut */
/** @typedef {import("./ticker").BookOfDepth} BookOfDepth */
/** @typedef {{ s: string, last: number, streamed?: boolean, asOf?: string, prevClose?: number, change?: number, changePct?: number, open?: number, high?: number, low?: number, avgPrice?: number, bid?: number, ask?: number, volume?: number, buyQty?: number, sellQty?: number, bidQty?: number, askQty?: number, lastQty?: number, time?: string, depth?: BookOfDepth, flow?: Flow }} OutRow */
/** @typedef {{ available: boolean, at: number, bid: number, ask: number, spread: number, spreadTicks: number, spreadPct: number, mid: number, micro: number, bidQty: number, askQty: number, buyTotal: number, sellTotal: number, imbalancePct: number, imbalanceTotalPct: number, avgBid: number, avgAsk: number, wall: null, oneSided: null, pressure: number, label: string, delta30: number, delta60: number, delta300: number, volume60: number, deltaRatio60Pct: number, ofi60: null, ofi300: null, lean: Lean }} Flow */
/** @typedef {{ dir: string, upPct: number, horizonSec: number, trained: boolean, samples: number, needed: number, calls: number, hits: number, hitRatePct: null, recentRatePct: null, reliable: boolean }} Lean */
