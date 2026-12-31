"use strict";
// The app's main record: settings (secrets encrypted), the admin list, users, the
// watchlist and the trading switch. Held in memory and saved through the docs store
// (server/docs.js) on every change — a file in server/data/ or a MongoDB document.

const { FileDocs } = require("./docs");

const EMPTY = () => ({
  settings: {
    googleClientId: "",
    googleClientSecretEnc: "",
    gaMeasurementId: "",
    signIn: { google: true, password: true, code: true }, // which ways in are open
    publicUrl: "", // the site address used in emailed links
    // smtp: { host, port, security, user, passEnc, fromEmail, fromName } is added when the owner sets up email
  },
  admins: [], // { email, addedBy, addedAt }
  // email -> { name, picture, lastLogin, googleAt, passwordHash, passwordAt, emailVerifiedAt, sessionVer, fails, linkJti, code }
  users: {},
  audit: [], // the trail of sign-ins and account changes (newest last, capped)
  requests: [], // people who asked for access, waiting for the owner: { id, email, name, note, at }
  market: { watchlist: [], demo: false }, // the Analyzer's watchlist and demo switch
});

class Store {
  /**
   * @param dir   server/data/ — used when no docs store is given
   * @param docs  where to keep the record (server/docs.js)
   */
  constructor(/** @type {string} */ dir, /** @type {FileDocs2 | null} */ docs = null) {
    this.dir = dir;
    this.docs = docs || new FileDocs(dir);
    this.data = this._shape(this.docs.read("db.json", null));
  }

  _shape(/** @type {ReadOut | CloneOut | null} */ raw) {
    const base = EMPTY();
    if (!raw || typeof raw !== "object") return base;
    const market = raw.market && typeof raw.market === "object" ? raw.market : {};
    const out = {
      // 30 Dec 2026: what this list does not name is kept as it is. The record used to be cut down to the names below at every
      // start, so what was added to it later (the named watchlists, the sign-outs) was gone after each restart, and for good
      // with the next save.
      ...raw,
      settings: { ...base.settings, ...(raw.settings || {}) },
      admins: Array.isArray(raw.admins) ? raw.admins : [],
      users: raw.users && typeof raw.users === "object" ? raw.users : {},
      audit: Array.isArray(raw.audit) ? raw.audit : [],
      requests: Array.isArray(raw.requests) ? raw.requests : [],
      market: { ...market, watchlist: Array.isArray(market.watchlist) ? market.watchlist : [], demo: Boolean(market.demo) },
    };
    // the trading switch and its limits: kept across restarts (the trading service fills in defaults)
    if (!raw.trading || typeof raw.trading !== "object") delete out.trading;
    return out;
  }

  /** Run a mutation, then persist. The callback edits `data` in place. */
  update(/** @type {(d: EMPTYOut) => void} */ fn) {
    fn(this.data);
    this.docs.write("db.json", this.data);
  }
}

module.exports = { Store };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs2 */
/** @typedef {InstanceType<typeof import("./trading/service").TradingService>} TradingService */
/** @typedef {import("./types/records").Stored} CloneOut */
/** @typedef {import("./types/records").Stored} ReadOut */
/** @typedef {import("./types/records").Stored} ReadSignedOutRow */
/** @typedef {import("./types/records").Stored} ReadSomethingNew */
/** @typedef {NonNullable<ReturnType<typeof EMPTY>> & { trading?: TradingService | null, signedOut?: ReadSignedOutRow[], somethingNew?: ReadSomethingNew }} EMPTYOut */
