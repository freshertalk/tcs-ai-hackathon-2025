"use strict";
// For the type check only (docs/architecture/65-type-check.md): `surely(x)` is x itself, typed as not null and not
// undefined. It checks nothing and changes nothing: a test that reads a missing value still fails where it reads it.

/**
 * @template T
 * @param {T} x
 * @returns {NonNullable<T>}
 */
function surely(x) {
  return /** @type {NonNullable<T>} */ (x);
}

module.exports = { surely };

// ---- shapes, for the type check only
/**
 * The members of a union that have the field `K`, for reading it off one of several answers a call may give.
 * @template T
 * @template {string} K
 * @typedef {T extends unknown ? (K extends keyof T ? T : never) : never} Having
 */
/**
 * A value read for a field its written type does not name (the field is set at run time, or the test checks that it is
 * absent). The field stays `unknown`: nothing is claimed about it.
 * @template T
 * @template {string} K
 * @typedef {T & Record<K, unknown>} With
 */
