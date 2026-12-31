"use strict";
// Is this failure our own program's, or the network's? (31 Dec 2026)
//
// The trading and market routes answered every unknown error with "Could not reach Zerodha". A mistake in this server's own
// code (a value that is not there, a date that is not one) then sent the owner to look for a broken connection that was fine.
// Node's fetch reports a network failure as a TypeError too ("fetch failed", with the reason in `cause`), so the kind of the
// error alone does not decide it.

const NETWORK = /fetch failed|failed to fetch|network|terminated|socket|aborted|other side closed/i;

/** True for an error made by this server's own code. */
function isOwnFault(/** @type {Error} */ err) {
  if (err instanceof RangeError || err instanceof ReferenceError) return true;
  return err instanceof TypeError && !err.cause && !NETWORK.test(String(err.message || ""));
}

/** Where it happened, for the log: the message and the first lines of the stack. */
const whereOf = (/** @type {Error} */ err) => String((err && err.stack) || err).split("\n").slice(0, 4).map((s) => s.trim()).join(" | ");

module.exports = { isOwnFault, whereOf };
