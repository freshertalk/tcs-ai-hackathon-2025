"use strict";
// The records the server keeps (server/docs.js). Types only: nothing here runs.

/** What comes off the disk or out of the database: JSON somebody wrote earlier, so its shape is a promise and not a proof. The one who reads it names the shape he expects. @typedef {any} Stored */
/** One entry of a list kept entry by entry. @typedef {{ id: string, [field: string]: any }} Item */
/** The part of a MongoDB collection that is used (or a test's stand-in with the same calls). @typedef {{ [call: string]: (...a: any[]) => any }} Col */
/** @typedef {{ collection: (name: string) => Col, listCollections?: (...a: any[]) => any, command?: (...a: any[]) => any }} Db */

module.exports = {};
