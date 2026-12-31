"use strict";
// Every route answers (28 December 2026, docs/architecture/39-sniper-desk.md, finding R1).
//
// Express 4 does not look at what an async handler returns: when one throws, the request hangs and Node ends the whole process
// on the unhandled rejection. Most routes here have their own wrapper; the few that did not could be made to throw by a
// stranger with an odd body. So every handler registered on the app is wrapped once, where the app is made: a rejected promise
// goes to the app's own error handler (a plain 500, or the error's own 4xx), and the server stays up.

const wrap = (/** @type {string | RegExp | ((req: Req, res: Response2, next: Function) => void)} */ fn) => {
  if (typeof fn !== "function" || fn.length === 4) return fn; // an error handler has four arguments and is Express's own business
  if (typeof fn.handle === "function") return fn; // a mounted app or router
  return function safe(/** @type {Req} */ req, /** @type {Response2} */ res, /** @type {Function} */ next) {
    let out;
    try {
      out = fn(req, res, next);
    } catch (err) {
      return next(err);
    }
    if (out && typeof out.then === "function") {
      out.then(undefined, (/** @type {Error} */ err) => {
        if (res.headersSent) return res.destroy ? res.destroy() : undefined; // half an answer was sent: cut it, never write twice
        return next(err || new Error("The request failed."));
      });
    }
    return out;
  };
};
const each = (/** @type {(string | (string | RegExp | ((req: Req, res: Response2, next: Function) => Promise<unknown>))[] | RegExp | ((req: Req, res: Response2, next: Function) => void))[]} */ list) => list.map((x) => (Array.isArray(x) ? each(x) : wrap(x)));

function safeRoutes(/** @type {Application} */ app) {
  for (const verb of ["get", "post", "put", "patch", "delete", "all", "use"]) {
    const plain = app[verb].bind(app);
    app[verb] = (/** @type {string | (string | RegExp)[] | ((err: unknown, req: Req, res: Response2, next: unknown) => void)} */ first, /** @type {((req: Req, res: Response2, next: Function) => void)[]} */ ...rest) => {
      if (verb === "get" && rest.length === 0) return plain(first); // app.get("setting")
      return plain(typeof first === "function" || Array.isArray(first) ? each([first])[0] : first, ...each(rest));
    };
  }
  return app;
}

module.exports = { safeRoutes };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./types/http").Req} Req */
/** @typedef {import("express").Application} Application */
/** @typedef {import("express").Response} Response2 */
