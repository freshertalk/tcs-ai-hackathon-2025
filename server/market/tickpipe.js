"use strict";
// The way out for streamed prices (29 Dec 2026): one per open price stream, between Zerodha's ticks and the page.
//
// Before, every price waited 100 ms so that a burst could go out together. Zerodha sends most stocks about once a second, so
// nearly every price waited for nothing. Now a price goes out at once when its symbol has been quiet for `gapMs`, and only a
// symbol that ticks faster than that is held, its newest price replacing the older one. The limit is the same as before: at
// most one message per symbol per `gapMs`. All the prices of one packet from Zerodha still leave in one write.

/**
 * @param write  (list of { s, ...tick }) → void: send these prices to the page now
 * @returns { push(symbol, tick), close() }
 */
function tickPipe(write, { gapMs = 100, now = () => performance.now(), soon = setImmediate, later = setTimeout, unlater = clearTimeout } = {}) {
  const pending = new Map(); // symbol → its newest unsent tick
  const sentAt = new Map(); // symbol → when its last price left
  let queued = false;
  let timer = null;
  let open = true;

  const flush = () => {
    if (!open) return;
    const t = now();
    const out = [];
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
    push(symbol, tick) {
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
