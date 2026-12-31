"use strict";
// The shapes every route shares. Types only: nothing here runs.

/** Who is signed in, as server/app.js puts it on the request. @typedef {{ email: string, role?: string, name?: string, picture?: string, super?: boolean }} User */
/** A request of the private area. @typedef {import("express").Request & { user?: User, trading?: InstanceType<typeof import("../trading/service").TradingService> }} Req */
/** @typedef {import("express").Response} Res */
/** What writes a line: the console, or a test's own. @typedef {{ log: (...a: any[]) => void, error: (...a: any[]) => void, warn: (...a: any[]) => void, info?: (...a: any[]) => void }} Log */

/** What stands before a route and lets a request through or answers it. @typedef {import("express").RequestHandler} Guard */
/** So many requests in so many milliseconds. @typedef {(max: number, ms: number, opts?: any) => Guard} Limiter */
/** What a route works out; `wrap` sends it. @typedef {(req: Req, res: Res) => unknown} Handler */

module.exports = {};
