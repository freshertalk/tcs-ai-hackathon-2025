"use strict";
// Standby: this copy of DrishtiAI is not the live one. docs/architecture/87-backup-and-move.md
//
// Two servers on one Zerodha account could both send the same exit, and a closed position would become a new one the other way round.
// trading.lease is a file in one data folder, so it cannot see another machine. So a server that has been imported into starts in standby,
// and the old one is put there when it is retired: nothing goes out by itself (orders, stops, messages, the nightly copy). What a person
// presses still goes, an exit above all. Only the owner ends it. A server never imported into has no such file, and nothing here acts.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const fileOf = (/** @type {string} */ dataDir) => path.join(dataDir, "clone", "standby.json");

function standIn(/** @type {string} */ dataDir, /** @type {{ since: string, why: string, made?: string | null }} */ rec) {
  const f = fileOf(dataDir);
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(rec), { mode: 0o600 });
  fs.renameSync(`${f}.tmp`, f);
}

class Standby {
  constructor(/** @type {string | null} */ dataDir) {
    this.dataDir = dataDir;
    /** @type {{ since: string, why: string, made?: string | null } | null} */ this.rec = null;
    if (!dataDir) return;
    try {
      this.rec = JSON.parse(fs.readFileSync(fileOf(dataDir), "utf8"));
    } catch (err) {
      // a file that is there and cannot be read is a server that was imported into: it stays quiet
      if (/** @type {NodeJS.ErrnoException} */ (err).code !== "ENOENT") this.rec = { since: "", why: "import" };
    }
  }
  on() {
    return Boolean(this.rec);
  }
  /** Words for a screen, "" when this is the live server. */
  why() {
    if (!this.rec) return "";
    return this.rec.why === "retired" ? "This server was retired: another one is live. It sends no automatic order, stop or message." : "This copy was imported and is not live yet. It sends no automatic order, stop or message until the owner presses Make this server live.";
  }
  retire(/** @type {number} */ now = Date.now()) {
    if (!this.dataDir) return;
    this.rec = { since: new Date(now).toISOString(), why: "retired" };
    standIn(this.dataDir, this.rec);
  }
  live() {
    if (this.dataDir) fs.rmSync(fileOf(this.dataDir), { force: true });
    this.rec = null;
  }
}

/** This machine's public IPv4 address, when its own network card has it; "" behind a router. Nobody outside is asked. */
function ownAddress() {
  const all = Object.values(os.networkInterfaces()).flatMap((x) => x || []);
  const a = all.find((x) => x.family === "IPv4" && !x.internal && !/^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(x.address));
  return a ? a.address : "";
}

module.exports = { Standby, standIn, ownAddress };
