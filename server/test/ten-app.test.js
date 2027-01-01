"use strict";
// The ten at 8 AM through the app (4 Dec 2026): the list and its brief need a signed-in admin, running the evening job or
// reading the cues again needs a superadmin and the CSRF header, the job is started in the background (one at a time), and
// the Automation page lists the new duties and systems. No network, no real Google, no Zerodha.

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createApp } = require("../app");
const { SUPERADMIN_EMAIL } = require("../config");

const CLIENT_ID = "1234567890-abcdefgh.apps.googleusercontent.com";

/** A stand-in for the service: it answers what it is asked and notes what it was told to do. */
function fakeTen() {
  /**
   * @type {any[][]}
   */
  const told = [];
  let busy = false;
  const list = { session: "2026-12-07", stage: "draft", barsTo: "2026-12-04", picks: [{ symbol: "ALPHA" }] };
  return {
    told,
    view: () => ({ layer: "ten-v1", session: "2026-12-07", list, why: "", record: { sessions: 0 }, job: busy ? { what: "night", step: "learning" } : null }),
    brief: () => ({ layer: "ten-v1", session: "2026-12-07", stage: "draft", picks: [{ rank: 1, symbol: "ALPHA" }], record: null }),
    running: () => busy,
    night: async (/** @type {any} */ o) => {
      told.push(["night", o]);
      busy = true;
      return {};
    },
    refreshCues: async (/** @type {any} */ o) => {
      told.push(["cues", o]);
      return list;
    },
    behind: () => "",
    publishDue: () => "",
    fingerprint: () => "x",
    start() {},
    stop() {},
  };
}

async function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-ten-"));
  let lastNonce = "";
  const google = () => ({
    authUrl: (/** @type {any} */ { state, nonce }) => {
      lastNonce = nonce;
      return `https://accounts.google.com/fake?state=${state}`;
    },
    exchange: async (/** @type {any} */ code) => ({ email: code, emailVerified: true, name: "Test Person", picture: "", nonce: lastNonce }),
  });
  const ten = fakeTen();
  const made = createApp({
    dataDir: dir,
    buildDir: path.join(dir, "no-build"),
    env: { SETUP_TOKEN: "setup-token-123" },
    google,
    alertWatch: false,
    socialWatch: false,
    morningTenService: /** @type {any} */ (ten),
    holidayFetch: async () => {
      throw new Error("no network in tests");
    },
  });
  const server = await new Promise((res) => {
    const s = made.app.listen(0, "127.0.0.1", () => res(s));
  });
  const port = server.address().port;
  const request = (/** @type {string} */ method, /** @type {string} */ url, /** @type {{ cookie?: any, csrf?: any }} */ { cookie, csrf = true } = {}) =>
    new Promise((resolve, reject) => {
      const h = {};
      if (cookie) h.cookie = cookie;
      if (csrf && method !== "GET") h["x-requested-with"] = "vpt";
      const r = http.request({ host: "127.0.0.1", port, method, path: url, headers: h }, (res) => {
        let text = "";
        res.on("data", (/** @type {any} */ c) => (text += c));
        res.on("end", () => {
          let json = null;
          try {
            json = JSON.parse(text);
          } catch (_) {
            /* not JSON */
          }
          const jar = (res.headers["set-cookie"] || []).map((/** @type {any} */ c) => c.split(";")[0]).filter((/** @type {any} */ c) => !/=$/.test(c)).join("; ");
          resolve({ status: res.statusCode, json, text, jar, headers: res.headers });
        });
      });
      r.on("error", reject);
      r.end();
    });
  await new Promise((resolve, reject) => {
    const payload = JSON.stringify({ token: "setup-token-123", googleClientId: CLIENT_ID, googleClientSecret: "GOCSPX-x" });
    const r = http.request({ host: "127.0.0.1", port, method: "POST", path: "/api/setup", headers: { "x-requested-with": "vpt", "content-type": "application/json", "content-length": Buffer.byteLength(payload) } }, (res) => (res.resume(), res.on("end", resolve)));
    r.on("error", reject);
    r.write(payload);
    r.end();
  });
  const login = async (/** @type {string | number | boolean} */ email) => {
    const start = await request("GET", "/api/auth/google/start");
    const state = new URL(start.headers.location).searchParams.get("state");
    const cb = await request("GET", `/api/auth/google/callback?state=${state}&code=${encodeURIComponent(email)}`, { cookie: start.jar });
    return cb.jar;
  };
  return { ten, request, login, close: () => new Promise((r) => server.close(r)) };
}

test("the list, its brief and its two actions need a signed-in person; the actions need the CSRF header", async (t) => {
  const s = await boot();
  t.after(s.close);
  assert.equal((await s.request("GET", "/api/admin/ten")).status, 401);
  assert.equal((await s.request("GET", "/api/admin/ten/brief")).status, 401);
  assert.equal((await s.request("POST", "/api/admin/ten/run")).status, 401);
  assert.equal((await s.request("POST", "/api/admin/ten/cues")).status, 401);
  const boss = await s.login(SUPERADMIN_EMAIL);
  assert.equal((await s.request("POST", "/api/admin/ten/run", { cookie: boss, csrf: false })).status, 403);
  assert.deepEqual(s.ten.told, [], "nothing was started on the way");
});

test("a superadmin reads the list and its brief, starts the evening job once, and has the cues read again", async (t) => {
  const s = await boot();
  t.after(s.close);
  const boss = await s.login(SUPERADMIN_EMAIL);
  let r = await s.request("GET", "/api/admin/ten", { cookie: boss });
  assert.equal(r.status, 200);
  assert.equal(r.json.list.picks[0].symbol, "ALPHA");
  r = await s.request("GET", "/api/admin/ten/brief", { cookie: boss });
  assert.equal(r.status, 200);
  assert.equal(r.json.picks[0].rank, 1);
  // the job runs in the background: the answer is the page's view, at once
  r = await s.request("POST", "/api/admin/ten/run", { cookie: boss });
  assert.equal(r.status, 200);
  assert.equal(r.json.job.step, "learning");
  r = await s.request("POST", "/api/admin/ten/run", { cookie: boss });
  assert.equal(r.status, 200);
  assert.deepEqual(s.ten.told, [["night", { trigger: "you asked" }]], "a second press while it runs starts nothing");
  r = await s.request("POST", "/api/admin/ten/cues", { cookie: boss });
  assert.equal(r.status, 200);
  assert.deepEqual(s.ten.told[1], ["cues", { force: true }]);
});

test("the Automation page lists the new duties, in order before the backup, and the two new systems", async (t) => {
  const s = await boot();
  t.after(s.close);
  const boss = await s.login(SUPERADMIN_EMAIL);
  const r = await s.request("GET", "/api/admin/automation", { cookie: boss });
  assert.equal(r.status, 200);
  const ids = r.json.duties.map((/** @type {any} */ d) => d.id);
  const at = (/** @type {string} */ id) => ids.indexOf(id);
  for (const id of ["daily-500", "wide-history", "ten-night", "ten-publish"]) assert.ok(at(id) >= 0, `${id} is a duty`);
  assert.ok(at("daily-500") < at("wide-history") && at("wide-history") < at("ten-night") && at("ten-night") < at("ten-publish") && at("ten-publish") < at("backup"), ids.join(","));
  const systems = r.json.systems.map((/** @type {any} */ x) => x.id);
  assert.ok(systems.includes("wide-history") && systems.includes("ten"), systems.join(","));
  const ten = r.json.systems.find((/** @type {any} */ x) => x.id === "ten");
  assert.match(JSON.stringify(ten), /prepared for 2026-12-07 from bars to 2026-12-04/);
});
