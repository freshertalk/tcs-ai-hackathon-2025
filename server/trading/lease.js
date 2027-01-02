"use strict";
// One trading writer per data folder (6 Dec 2026, the in-depth test of the Risk Guardian, the Exit Guard and Chat Trade).
//
// Two DrishtiAI servers on the same data and the same Zerodha account — a pm2 restart that overlaps, a second start by hand
// while pm2 runs — each ran its own Risk Guardian. Both adopted the same stop, which was fine, but when the price gapped
// through it both sent the emergency exit, and a closed long became a short of the same size. The engines that send orders BY
// THEMSELVES (the Risk Guardian in Live, Chat Trade's end-of-day square-off) now ask this lease first: only the server holding
// it sends; the other stands by and says so. Orders a person presses for (the manual panel, a chat card, an Exit Guard
// approval) never ask it: they are one request from one screen, and an exit must never be held up.
//
// The lease is a small file in the data folder: who holds it, since when, and a heartbeat. A holder that stops beating (a
// crash, a kill -9) is taken over after `ttlMs`. A file that cannot be written is no evidence of a second server, so then this
// server carries on (and says why in the log) rather than leaving positions unprotected.
//
// STANDBY (2 Jan 2027)  a copy that was imported, or a server that was retired (server/clone/standby.js), does not hold the lease either:
// the live server is on another machine, where this file cannot be seen. A server never imported into has no standby, and asks nothing.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");

class TradingLease {
  /**
   * @param file   the lease file (null: no lease at all — every caller holds it, as in a test that builds one engine alone)
   * @param ttlMs  a holder silent for longer than this has gone
   */
  constructor(/** @type {{ file?: string | null, now?: () => number, ttlMs?: number, log?: Log, id?: string | null, standby?: (() => string) | null }} */ { file = null, now = () => Date.now(), ttlMs = 20000, log = console, id = null, standby = null } = {}) {
    this.file = file;
    this.now = now;
    this.ttlMs = ttlMs;
    this.log = log;
    this.id = id || `${os.hostname()}:${process.pid}:${crypto.randomBytes(4).toString("hex")}`;
    /** Why this server is not the live one; "" when it is (server/clone/standby.js). */
    this.parked = standby || (() => "");
    this._beat = 0;
    this._other = null;
    this._warned = false;
  }

  _read() {
    if (!this.file) return null;
    try {
      const rec = JSON.parse(fs.readFileSync(this.file, "utf8"));
      return rec && typeof rec === "object" ? rec : null;
    } catch (_) {
      return null;
    }
  }

  _fresh(/** @type {ReadOut} */ rec, /** @type {number} */ now) {
    const age = now - Number(rec.beat || 0);
    return age < this.ttlMs && age > -this.ttlMs; // a beat far in the future is a broken clock, not a live holder
  }

  /** May this server send orders by itself now? Takes the lease when it is free or its holder has gone silent. */
  held() {
    if (this.parked()) return false;
    if (!this.file) return true;
    const now = this.now();
    const cur = this._read();
    if (cur && cur.id !== this.id && this._fresh(cur, now)) {
      this._other = cur;
      return false;
    }
    if (!cur || cur.id !== this.id || now - this._beat >= this.ttlMs / 4) {
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        const tmp = `${this.file}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify({ id: this.id, host: os.hostname(), pid: process.pid, since: cur && cur.id === this.id && cur.since ? cur.since : new Date(now).toISOString(), beat: now }));
        fs.renameSync(tmp, this.file);
        this._beat = now;
      } catch (err) {
        if (!this._warned) this.log.warn(`[lease] the trading lease file could not be written (${err && err.message ? err.message : err}); carrying on as the only server`);
        this._warned = true;
        this._other = null;
        return true;
      }
      const check = this._read(); // two servers writing at once: the last rename wins, and only the winner holds
      if (check && check.id !== this.id) {
        this._other = check;
        return false;
      }
    }
    this._other = null;
    return true;
  }

  /** The other server holding the lease, as last seen: { host, pid, since } or null. */
  other() {
    return this._other ? { host: this._other.host || "", pid: this._other.pid || null, since: this._other.since || null } : null;
  }

  /** Words for a screen: why this server is standing by. */
  why() {
    if (this.parked()) return this.parked();
    const o = this.other();
    if (!o) return "";
    return `Another DrishtiAI server is running on this account (${o.host || "a host"}${o.pid ? `, process ${o.pid}` : ""}${o.since ? `, since ${o.since}` : ""}). This one stands by and sends no automatic orders while the other is alive; it takes over by itself within ${Math.round(this.ttlMs / 1000)} seconds of the other stopping.`;
  }

  /** Let go (a clean shutdown), so a server started next does not wait for the lease to go stale. */
  release() {
    if (!this.file) return;
    try {
      const cur = this._read();
      if (cur && cur.id === this.id) fs.unlinkSync(this.file);
    } catch (_) {
      /* already gone */
    }
    this._beat = 0;
  }
}

module.exports = { TradingLease };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/http").Log} Log */
/** @typedef {NonNullable<ReturnType<TradingLease["_read"]>>} ReadOut */
