"use strict";
// नामकरण, अंक ज्योतिष and नाम सुधार: three pages of their own under "Personal" on /vdesk, beside the Kundali and not a
// part of it (30 Dec 2026). Superadmins only, like the Kundali.
//
// Each is an answer worked out by rule from what is typed (jyotish/naam.js, jyotish/ank.js): a birth's details or a name go
// in, the answer comes back, and nothing is kept. No record is written, nothing is put in the audit trail but the fact
// of a visit to the page, and no AI model is shown a child's birth details or anybody's name.
const { naamkaranOf, NaamError } = require("./jyotish/naam");
const { ankOf, sudharOf, AnkError } = require("./jyotish/ank");
const { istDate } = require("./jyotish/chart");

const KINDS = {
  naamkaran: (/** @type {Shape} */ b, /** @type {number} */ now) => naamkaranOf(b, now),
  ank: (/** @type {{ name: string, date: string }} */ b, /** @type {number} */ now) => ankOf(b, istDate(now), now),
  sudhar: (/** @type {{ name: string, date: string }} */ b, /** @type {number} */ now) => sudharOf(b, istDate(now), now),
};

function mountNaam(/** @type {Application} */ app, /** @type {{ requireSuper: Guard, limiter: Limiter, now?: () => number }} */ { requireSuper, limiter, now = () => Date.now() }) {
  // by rule and stateless, so the limit is only against a runaway script
  app.post("/api/admin/naam/:kind", requireSuper, limiter(120, 5 * 60 * 1000), (req, res) => {
    const kind = String(req.params.kind || "");
    if (!Object.prototype.hasOwnProperty.call(KINDS, kind)) return res.status(404).json({ error: "not_found", message: "यह पृष्ठ नहीं मिला।" });
    try {
      res.set("Cache-Control", "no-store");
      res.json({ [kind]: KINDS[/** @type {keyof typeof KINDS} */ (kind)](req.body, now()) });
    } catch (err) {
      if (err instanceof NaamError || err instanceof AnkError) return res.status(err.status).json({ error: err.code, message: err.message });
      console.error("[naam]", err && err.message ? err.message : err);
      res.status(500).json({ error: "naam_failed", message: "उत्तर नहीं बन सका। फिर से प्रयास करें।" });
    }
  });
}

module.exports = { mountNaam, KINDS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./types/http").Guard} Guard */
/** @typedef {import("./types/http").Limiter} Limiter */
/** @typedef {import("express").Application} Application */
/** @typedef {{ gender: string, date: string, time: string, timeKind: string, place: Place | null }} Shape */
/** @typedef {{ name: string, lat: number, lon: number, zone: string }} Place */
