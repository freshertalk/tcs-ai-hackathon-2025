"use strict";
// The square-off time in the AI's instructions comes from the desk's table (server/ai/hours.js, server/market/session.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { withHours, tradingDate } = require("../ai/hours");
const { Engine } = require("../ai/engine");
const { SEED } = require("../ai/playbook");

const at = (/** @type {string} */ d, t = "11:00") => Date.parse(`${d}T${t}:00+05:30`);

test("a mark becomes the time in force on the day, and the next session's after the close", () => {
  const s = "{{square-off rule}} | {{square-off}}";
  assert.equal(withHours(s, at("2026-12-30")), "squared off by Zerodha at 3:25 PM in every stock; every stock trades to 3:30 PM and the closing auction starts at 3:31 PM | 3:25 PM");
  assert.match(withHours(s, at("2026-11-20")), /^squared off by Zerodha at 3:12 PM in a stock with a closing auction .*, 3:25 PM in any other; .* \| 3:12 PM$/);
  assert.equal(withHours("{{square-off}}", at("2026-12-04", "16:00")), "3:25 PM", "after Friday's close the plan is for Monday 7 December, under the new rules");
  assert.equal(tradingDate(at("2026-12-04", "14:00")), "2026-12-04");
  assert.equal(withHours("nothing to fill", 0), "nothing to fill");
});

test("the engine fills the marks in on the way out, in the instructions and in the request", async () => {
  /**
   * @type {{ user: unknown; }[]}
   */
  const seen = /** @type {any} */ ([]);
  const engine = new Engine(/** @type {any} */ ({ now: () => at("2026-12-30"), docs: { read: (/** @type {any} */ _, /** @type {any} */ d) => d, write() {} } }));
  await engine.wrap({ ask: async (r) => (seen.push(r), { data: {}, usage: {} }) }, { feature: "decision", providerId: "nvidia" }).ask(/** @type {any} */ ({ system: "out by {{square-off}}", user: "touch before {{square-off}}" }));
  assert.equal(/** @type {import("./helpers/surely").With<typeof seen[number], "system">} */ (seen[0]).system, "out by 3:25 PM");
  assert.equal(seen[0].user, "touch before 3:25 PM");
});

test("no square-off time is typed into the AI's files by hand", () => {
  assert.match(SEED, /auto square-off \(3:25 PM in every stock\)/);
  const dir = path.join(__dirname, "..", "ai");
  /**
   * @type {unknown}
   */
  /** @type {any[]} */ const bad = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".js") && x !== "hours.js")) {
    fs.readFileSync(path.join(dir, f), "utf8")
      .split("\n")
      .forEach((l, i) => /\b3:(12|15|20|25) ?(PM|square)/i.test(l) && !l.startsWith("const OLD_SQUARE_OFF") && bad.push(`${f}:${i + 1}`));
  }
  assert.deepEqual(bad, []);
});
