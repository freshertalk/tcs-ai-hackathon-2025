"use strict";
// The Deploy button's two addresses through the real app: closed to anyone not signed in and to an admin, open to a superadmin,
// and a press writes a date and nothing the browser sent.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createApp } = require("../app");
const D = require("../deploy-request");
const { SUPERADMIN_EMAIL } = require("../config");
const { surely } = require("./helpers/surely");

test("only a superadmin sees or asks for a deploy; the note holds only a date", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dep-"));
  const git = path.join(dir, "root", ".git");
  fs.mkdirSync(git, { recursive: true });
  let nonce = "";
  const made = createApp({
    dataDir: path.join(dir, "data"),
    buildDir: path.join(dir, "no-build"),
    deployRoot: path.join(dir, "root"),
    env: { SETUP_TOKEN: "tok" },
    alertWatch: false,
    socialWatch: false,
    holidayFetch: async () => { throw new Error("no network in tests"); },
    google: () => ({
      authUrl: ({ state, nonce: n }) => { nonce = n; return `https://accounts.google.com/fake?state=${state}`; },
      exchange: async (code) => ({ email: code, emailVerified: true, name: "T", picture: "", nonce }),
    }),
  });
  const server = await new Promise((res) => { const s = made.app.listen(0, "127.0.0.1", () => res(s)); });
  t.after(() => { server.closeAllConnections(); /** @type {any} */ (server).close(); if (/** @type {import("./helpers/surely").With<typeof made, "stop">} */ (made).stop) /** @type {any} */ (made).stop(); if (/** @type {import("./helpers/surely").With<typeof made, "close">} */ (made).close) /** @type {any} */ (made).close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const call = /** @returns {Promise<any>} */ async (/** @type {string} */ method, /** @type {string} */ url, /** @type {string | undefined} */ cookie = undefined, /** @type {{ token?: string; googleClientId?: string; googleClientSecret?: string; email?: string; cmd?: string; } | undefined} */ body = undefined) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, redirect: "manual", headers: { "x-requested-with": "vpt", ...(cookie ? { cookie } : {}), ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, at: r.headers.get("location"), jar: r.headers.getSetCookie().map((c) => c.split(";")[0]).filter((c) => !/=$/.test(c)).join("; "), json: await r.json().catch(() => null) };
  };
  await call("POST", "/api/setup", "", { token: "tok", googleClientId: "1234567890-abcdefgh.apps.googleusercontent.com", googleClientSecret: "GOCSPX-secret-secret" });
  const login = async (/** @type {string | number | boolean} */ email) => {
    const s = await call("GET", "/api/auth/google/start");
    return (await call("GET", `/api/auth/google/callback?state=${new URL(surely(s.at)).searchParams.get("state")}&code=${encodeURIComponent(email)}`, s.jar)).jar;
  };
  const owner = await login(SUPERADMIN_EMAIL);
  await call("POST", "/api/admin/admins", owner, { email: "helper@example.com" });
  const helper = await login("helper@example.com");
  const url = "/api/admin/system/deploy";
  for (const m of ["GET", "POST"]) {
    assert.equal((await call(m, url)).status, 401);
    assert.equal((await call(m, url, helper)).status, 403);
  }
  assert.equal((await call("GET", url, owner)).json.state, "timer-off");
  assert.equal((await call("POST", url, owner)).status, 409);
  fs.writeFileSync(path.join(git, D.STATE), "failed\nabc a change\n");
  assert.equal((await call("GET", url, owner)).json.state, "failed");
  assert.ok(!fs.existsSync(path.join(git, D.REQUEST)));
  assert.equal((await call("POST", url, owner, { cmd: "$(id)" })).json.state, "asked");
  assert.match(fs.readFileSync(path.join(git, D.REQUEST), "utf8"), /^\d{4}-\d\d-\d\dT[\d:.]+Z\n$/);
});
