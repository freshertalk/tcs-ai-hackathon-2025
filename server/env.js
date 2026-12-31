"use strict";
// Reads server/.env (KEY=VALUE per line) into process.env, without overriding anything
// already set. The file holds what must not go into git — the MongoDB address, the two
// encryption keys — and is git-ignored. Lines starting with # are comments; values may be
// wrapped in single or double quotes.

const fs = require("fs");
const path = require("path");

function loadEnv(/** @type {string} */ file = path.join(__dirname, ".env"), /** @type {Record<string, string | undefined>} */ env = process.env) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (_) {
    return [];
  }
  const set = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (env[m[1]] === undefined) {
      env[m[1]] = v;
      set.push(m[1]);
    }
  }
  return set;
}

// what each setting may be; one that is something else is said at the start, by name only, and its default is used (1 January 2027)
const number = (/** @type {number} */ lo, /** @type {number} */ hi) => (/** @type {string} */ v) => {
  const x = Number(v);
  return Number.isFinite(x) && x >= lo && x <= hi ? "" : `must be a number from ${lo} to ${hi}`;
};
const oneOf = (/** @type {string[]} */ ...list) => (/** @type {string} */ v) => (list.includes(v.toLowerCase()) ? "" : `must be ${list.map((x) => `"${x}"`).join(" or ")}`);
const matches = (/** @type {RegExp} */ re, /** @type {string} */ words) => (/** @type {string} */ v) => (re.test(v) ? "" : words);
// The two encryption keys are not judged: every form of them works (server/crypto.js), and changing SETTINGS_KEY loses what it encrypted.
/** @type {Record<string, (v: string) => string>} */
const RULES = {
  PORT: number(1, 65535),
  MEMORY_LIMIT_MB: number(128, 65536),
  MONGO_URI: matches(/^mongodb(\+srv)?:\/\/\S+$/, "must begin with mongodb:// or mongodb+srv://"),
  MONGO_DB: matches(/^[^\s/\\."$*<>:|?]{1,63}$/, "is not a database name"),
  SMTP_PORT: number(1, 65535),
  SMTP_SECURITY: oneOf("starttls", "ssl", "none"),
  SHIELD: oneOf("on", "off"),
  SHIELD_LAG_MS: number(50, 60000),
  SHIELD_HARD_LAG_MS: number(100, 120000),
  SHIELD_MAX_INFLIGHT: number(10, 100000),
  SHIELD_PER_ADDRESS: number(1, 100000),
  SHIELD_MAX_CONNECTIONS: number(10, 1000000),
};

/** The settings that are not what they should be: [{ name, why }]. Never a value: some of them are secrets. */
function badSettings(env = process.env) {
  const out = [];
  for (const [name, rule] of Object.entries(RULES)) {
    const v = env[name] === undefined || env[name] === null ? "" : String(env[name]).trim();
    const why = v ? rule(v) : ""; // left empty: the default
    if (why) out.push({ name, why });
  }
  return out;
}

module.exports = { loadEnv, badSettings };
