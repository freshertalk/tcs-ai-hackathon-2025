"use strict";
// One guarded server-sent-event response (28 December 2026, docs/architecture/39-sniper-desk.md, findings L13, R7, R8).
//
// A page that stopped reading (a stalled tab, a sleeping laptop, a script that never reads) must not make the server hold
// megabytes for it, and nothing may be written after the response has ended: Node throws that where nobody catches it, and the
// process goes down. So: past `cap` waiting to go out, the response ends (the page's EventSource reconnects by itself and is
// sent what it missed or a fresh state), the heartbeat stops, and `onClose` runs exactly once whichever way it ended.

const CAP = 1048576;

/**
 * @param beat  the text sent every `beatMs` (0: no heartbeat of its own)
 * Returns { send(text) → boolean, end(), get open }
 */
function openSse(/** @type {Req} */ req, /** @type {Response2} */ res, /** @type {{ cap?: number, beatMs?: number, beat?: string, onClose?: (() => unknown) | null }} */ { cap = CAP, beatMs = 15000, beat = ": keep-alive\n\n", onClose = null } = {}) {
  let open = true;
  /** @type {NodeJS.Timeout | null} */ let timer = null;
  const done = () => {
    if (!open) return;
    open = false;
    if (timer) clearInterval(timer);
    if (onClose) onClose();
  };
  const end = () => {
    if (!open) return;
    done();
    try {
      res.end();
    } catch (_) {
      /* already gone */
    }
  };
  const send = (/** @type {string} */ text) => {
    if (!open || res.writableEnded || res.destroyed) return false;
    if ((res.writableLength || 0) > cap) {
      end();
      return false;
    }
    res.write(text);
    return true;
  };
  if (beatMs) {
    timer = setInterval(() => send(beat), beatMs);
    if (timer.unref) timer.unref();
  }
  req.on("close", done);
  res.on("error", done);
  return {
    send,
    end,
    get open() {
      return open;
    },
  };
}

module.exports = { openSse, CAP };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./types/http").Req} Req */
/** @typedef {import("express").Response} Response2 */
