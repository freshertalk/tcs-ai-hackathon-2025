"use strict";
// Upload Database from a terminal: the main way on a new, empty server. docs/moving-to-another-server.md
//
//   stock-deploy --import FILE --check    what is in the file and what stands in the way; nothing is changed
//   stock-deploy --import FILE            brings it in beside what is here, compares every record, and after the word IMPORT
//                                         leaves the change-over to the next start (stock-deploy restarts the app)
//
// The passphrase is asked here, never given on the command line: a command line is kept in the shell's history and seen by
// every program on the machine.

const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const { Writable } = require("node:stream");
const S = require("./stage");
const A = require("./apply");

/** Is it a weekday between 8:55 AM and 3:40 PM in India? */
function marketHours(/** @type {number} */ now = Date.now()) {
  const d = new Date(now + 5.5 * 3600000);
  const m = d.getUTCHours() * 60 + d.getUTCMinutes();
  return d.getUTCDay() > 0 && d.getUTCDay() < 6 && m >= 535 && m < 940;
}

/** Asks on the terminal; a secret answer is not shown. */
function asker(input = process.stdin, output = process.stdout) {
  let quiet = false;
  const shown = new Writable({ write: (c, _e, done) => (quiet || output.write(c), done()) });
  const rl = readline.createInterface({ input, output: shown, terminal: Boolean(/** @type {any} */ (input).isTTY) });
  const lines = rl[Symbol.asyncIterator]();
  return {
    ask: async (/** @type {string} */ q, secret = false) => {
      output.write(q);
      quiet = secret;
      const r = await lines.next();
      quiet = false;
      if (secret) output.write("\n");
      return r.done ? "" : String(r.value);
    },
    close: () => rl.close(),
  };
}

/**
 * @param {{ file: string, checkOnly: boolean, here: import("./stage").Here, ask: (q: string, secret?: boolean) => Promise<string>, say: (s: string) => void, now?: number }} o
 * @returns {Promise<number>} 0 done, 1 refused, 3 a change-over waits for the restart
 */
async function run({ file, checkOnly, here, ask, say, now = Date.now() }) {
  if (!fs.existsSync(file)) return say(`There is no file at ${file}.`), 1;
  const plan = A.readPlan(here.dataDir);
  if (!checkOnly && plan && ["go", "going", "back", "going-back"].includes(plan.state)) return say("A change-over already waits for the app's restart: run stock-deploy --force."), 1;
  if (!checkOnly && plan && plan.state === "done") return say("The data from before the last import is still kept. On the Data & backups card, go back to it or remove it first."), 1;
  if (!checkOnly && marketHours(now)) return say("Not between 8:55 AM and 3:40 PM on a weekday: the evening or a weekend is the time for this."), 1;
  const pass = await ask("Backup passphrase (not shown while you type): ", true);
  const size = fs.statSync(file).size;
  let told = 0;
  const onBytes = (/** @type {number} */ n) => {
    const p = Math.floor((100 * n) / size);
    if (p >= told + 10) say(`  ${(told = p - (p % 10))}%`);
  };
  const c = await S.check(file, pass, here, { onBytes });
  const s = /** @type {any} */ (c.summary);
  say(`\nMade ${s.at} by version ${s.commit}: ${s.records} records in ${s.collections} collections, ${s.files} files, settings: ${s.settings.join(", ") || "none"}.`);
  for (const p of c.problems) say(`  ✗ ${p}`);
  if (!c.ok) return say("This backup cannot be used here. Nothing was changed."), 1;
  say("The file is whole and opens.");
  if (checkOnly) return say("Nothing was changed."), 0;
  say("\nEverything on THIS server is replaced by it: records, files, settings and keys. What is here now is kept, and you can go back to it.");
  say("If this server is the one you trade from, close every position first.");
  if ((await ask("Type IMPORT to go on: ")).trim() !== "IMPORT") return say("Nothing was changed."), 1;
  told = 0;
  const r = await S.prepare(file, pass, here, { onBytes, say: (x) => say(x) });
  for (const l of r.lines) say(`  ${l.ok ? "✓" : "✗"} ${l.what}: ${l.text}`);
  if (!r.ok || !r.plan) return say("The copy is not exact, so it is not used. Nothing was changed."), 1;
  A.savePlan(here.dataDir, { ...r.plan, state: "go" });
  return 3;
}

async function main() {
  require("../env").loadEnv();
  const args = process.argv.slice(2);
  const dataDir = path.join(__dirname, "..", "data");
  const root = path.join(__dirname, "..", "..");
  if (args[0] === "--state") {
    const p = A.readPlan(dataDir);
    const why = new (require("./standby").Standby)(dataDir).why();
    console.log(JSON.stringify({ state: p ? p.state : "", failed: (p && /** @type {any} */ (p).failed) || "", standby: why }));
    return 0;
  }
  /** @type {any} */ let client = null;
  const t = asker();
  try {
    /** @type {any} */ let docs;
    if (process.env.MONGO_URI) {
      client = new (require("mongodb").MongoClient)(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
      await client.connect();
      docs = { kind: "mongodb", db: client.db(process.env.MONGO_DB || "stock-trading") };
    } else docs = new (require("../docs").FileDocs)(dataDir);
    fs.mkdirSync(dataDir, { recursive: true });
    return await run({ file: path.resolve(String(args.find((a) => !a.startsWith("--")) || "")), checkOnly: args.includes("--check"), here: { docs, dataDir, root }, ask: t.ask, say: (s) => console.log(s) });
  } finally {
    t.close();
    if (client) await client.close();
  }
}

if (require.main === module) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      console.error(`${err && err.message ? err.message : err} Nothing was changed.`);
      process.exit(1);
    },
  );
}

module.exports = { run, marketHours, asker };
