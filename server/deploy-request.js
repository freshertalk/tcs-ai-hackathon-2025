"use strict";
// "Deploy now" from a phone or a tablet (28 December 2026). The website itself runs no command: a deploy restarts this very process,
// and a site that can run commands on its server is a way in. It only leaves a dated note in the project's .git folder;
// deploy/auto-deploy.sh (cron, every 2 minutes) finds it and deploys what is on main, trying again a commit it had given up on.
// The same timer writes how it stands, so the page can tell what is live, what failed and whether the timer runs at all.

const fs = require("node:fs");
const path = require("node:path");

const REQUEST = "auto-deploy-request";
const STATE = "auto-deploy-state";
const QUIET_MS = 7 * 60 * 1000; // the timer writes every 2 minutes; silent this long and no deploy running: it is not on
const LOCK_MS = 60 * 60 * 1000; // an older lock was left behind (stock-deploy clears it)

const stat = (/** @type {string} */ file) => {
  try {
    return fs.statSync(file);
  } catch (_) {
    return null;
  }
};

function status(/** @type {string} */ root, /** @type {number} */ now = Date.now()) {
  const git = path.join(root, ".git");
  const lock = stat(path.join(git, "stock-deploy.lock"));
  const seen = stat(path.join(git, STATE));
  const asked = stat(path.join(git, REQUEST));
  let word = "";
  let text = "";
  try {
    const lines = fs.readFileSync(path.join(git, STATE), "utf8").split("\n");
    word = lines[0].trim();
    text = lines.slice(1).join(" ").trim().slice(0, 500);
  } catch (_) {
    /* the timer has not written yet */
  }
  const running = Boolean(lock && now - lock.mtimeMs < LOCK_MS);
  const timer = running || Boolean(seen && now - seen.mtimeMs < QUIET_MS);
  const state = running ? "deploying" : !timer ? "timer-off" : asked ? "asked" : ["current", "waiting", "retrying", "failed", "offline"].includes(word) ? word : "waiting";
  return { state, text, checkedAt: seen ? new Date(seen.mtimeMs).toISOString() : null };
}

/**
 * Leaves the note. Nothing the browser sent is written: the note is only a date.
 * @returns {RequestResult}
 */
function request(/** @type {string} */ root, /** @type {number} */ now = Date.now()) {
  const s = status(root, now);
  if (s.state === "deploying" || s.state === "timer-off") return { ok: false, ...s };
  fs.writeFileSync(path.join(root, ".git", REQUEST), `${new Date(now).toISOString()}\n`, { mode: 0o600 });
  return { ok: true, ...status(root, now) };
}

module.exports = { status, request, REQUEST, STATE };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {NonNullable<ReturnType<typeof status>>} StatusOut */
/** @typedef {{ ok: boolean, state: string, text: string, checkedAt: string | null }} RequestResult */
