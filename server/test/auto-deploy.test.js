"use strict";
// deploy/auto-deploy.sh and stock-deploy --auto-on/--auto-off, run for real against a throwaway git remote, with a stand-in
// for the deploy itself and for crontab. What matters most: every push once, never the same failure for ever.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const D = require("../deploy-request");

const DEPLOY = path.join(__dirname, "..", "..", "deploy");
const skip = process.platform === "win32" ? "bash and cron are the server's" : false;
const ist = (/** @type {string} */ s) => String(Date.parse(`${s}:00+05:30`) / 1000);
const SUNDAY = ist("2026-12-27T12:00");

/**
 * @param {test.TestContext} t
 */
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "auto-deploy-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, HOME: root, XDG_STATE_HOME: path.join(root, "state"), GIT_CONFIG_NOSYSTEM: "1" };
  for (const who of ["AUTHOR", "COMMITTER"]) Object.assign(env, { [`GIT_${who}_NAME`]: "t", [`GIT_${who}_EMAIL`]: "t@example.com" });
  const run = (/** @type {string} */ cmd, /** @type {any[] | readonly string[]} */ args, extra = {}, cwd = root) => {
    const r = spawnSync(cmd, args, { cwd, env: { ...env, ...extra }, encoding: "utf8" });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  const git = (/** @type {string | undefined} */ cwd, /** @type {string[]} */ ...args) => {
    const r = run("git", args, {}, cwd);
    assert.equal(r.code, 0, r.out);
    return r.out.trim();
  };
  const hub = path.join(root, "hub.git");
  const dev = path.join(root, "dev");
  const vps = path.join(root, "vps");
  git(root, "init", "-q", "--bare", "-b", "main", hub);
  git(root, "init", "-q", "-b", "main", dev);
  fs.mkdirSync(path.join(dev, "deploy"));
  fs.copyFileSync(path.join(DEPLOY, "auto-deploy.sh"), path.join(dev, "deploy", "auto-deploy.sh"));
  // the stand-in: counts its runs; fails while the file "broken" exists; else does what a deploy does to git
  fs.writeFileSync(path.join(dev, "deploy", "stock-deploy.sh"), 'echo run >> "$HOME/runs"\n[ -e "$HOME/broken" ] && exit 1\ngit merge -q --ff-only origin/main && git rev-parse HEAD > .git/stock-deploy-last\n');
  const push = (/** @type {string} */ msg) => {
    git(dev, "add", "-A");
    git(dev, "commit", "-q", "--allow-empty", "-m", msg);
    git(dev, "push", "-q", hub, "main");
  };
  push("first");
  git(root, "clone", "-q", hub, vps);
  const auto = (/** @type {any} */ now, /** @type {any[]} */ ...args) => run("bash", [path.join(vps, "deploy", "auto-deploy.sh"), ...args], { AUTO_DEPLOY_NOW: now });
  const runs = () => (fs.existsSync(path.join(root, "runs")) ? fs.readFileSync(path.join(root, "runs"), "utf8").trim().split("\n").length : 0);
  return { root, vps, run, push, auto, runs };
}

test("a push is deployed once, then it is silent", { skip }, (t) => {
  const s = setup(t);
  assert.match(s.auto(SUNDAY).out, /done/);
  assert.equal(s.auto(SUNDAY).out, "");
  s.push("second");
  assert.match(s.auto(SUNDAY).out, /deploying \w+ second[\s\S]*done/);
  assert.equal(s.runs(), 2);
});

test("in market hours: the site's files go live at once, the server's own code waits until 3:40 PM", { skip }, (t) => {
  const s = setup(t);
  const at = (/** @type {string} */ hm, day = "2026-12-28") => ist(`${day}T${hm}`); // a Monday
  const file = (/** @type {string} */ name) => {
    fs.mkdirSync(path.dirname(path.join(s.root, "dev", name)), { recursive: true });
    fs.appendFileSync(path.join(s.root, "dev", name), "x\n");
  };
  assert.match(s.auto(at("11:30")).out, /done/, "a server that was never deployed does not wait");
  file("src/a.jsx");
  file("server/test/a.test.js");
  s.push("the page only");
  assert.match(s.auto(at("11:30"), "--status").out, /within 2 minutes/);
  assert.match(s.auto(at("11:30")).out, /done/);
  assert.equal(s.runs(), 2);

  file("server/a.js");
  s.push("the server");
  assert.match(s.auto(at("08:55"), "--status").out, /goes live at 3:40 PM/);
  for (const hm of ["08:55", "11:30", "15:39"]) assert.equal(s.auto(at(hm)).out, "", hm);
  assert.equal(s.runs(), 2);
  const st = D.status(s.vps);
  assert.equal(st.state, "waiting");
  assert.match(st.text, /^\w+ the server goes live at 3:40 PM \(server code changed\); press Deploy to do it now$/);
  // a page change on top does not take the server's change along
  file("src/a.jsx");
  s.push("the page again");
  assert.equal(s.auto(at("11:32")).out, "");
  assert.match(s.auto(at("15:40")).out, /deploying \w+ the page again[\s\S]*done/);

  // the three ways to have it at once, and the hours that hold nothing
  file("server/a.js");
  s.push("pressed");
  assert.equal(s.auto(at("11:30")).out, "");
  assert.equal(D.request(s.vps).state, "asked");
  assert.match(s.auto(at("11:32")).out, /done/);
  file("deploy/note");
  s.push("the message says so\n\nDeploy: now\nCo-Authored-By: t <t@example.com>");
  assert.match(s.auto(at("11:30")).out, /done/);
  file("server/a.js");
  s.push("Deploy: now is only spoken of here: no line of its own");
  assert.equal(s.auto(at("11:30")).out, "");
  assert.match(s.auto(at("08:54")).out, /done/);
  file("server/a.js");
  s.push("a Saturday");
  assert.match(s.auto(at("11:30", "2026-12-26")).out, /done/);
});

test("a failing commit is tried twice, not for ever; a newer one is tried again", { skip }, (t) => {
  const s = setup(t);
  fs.writeFileSync(path.join(s.root, "broken"), "");
  assert.match(s.auto(SUNDAY).out, /one more try/);
  assert.match(s.auto(SUNDAY).out, /FAILED twice/);
  assert.equal(s.auto(SUNDAY).out, "");
  assert.equal(s.runs(), 2);
  assert.match(s.auto(SUNDAY, "--status").out, /FAILED twice/);
  fs.rmSync(path.join(s.root, "broken"));
  s.push("the repair");
  assert.match(s.auto(SUNDAY).out, /done/);
});

test("it waits while another deploy holds the lock", { skip }, (t) => {
  const s = setup(t);
  fs.mkdirSync(path.join(s.vps, ".git", "stock-deploy.lock"));
  assert.equal(s.auto(SUNDAY).out, "");
  assert.equal(s.runs(), 0);
});

test("--auto-on adds one line and keeps the others; --auto-off takes only its own away", { skip }, (t) => {
  const s = setup(t);
  const bin = path.join(s.root, "bin");
  const tab = path.join(s.root, "tab");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "crontab"), `#!/bin/sh\nif [ "$1" = "-l" ]; then cat "${tab}"; else cat > "${tab}.new" && mv "${tab}.new" "${tab}"; fi\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "pm2"), "#!/bin/sh\n", { mode: 0o755 });
  fs.writeFileSync(tab, "* * * * * bash deploy/watchdog.sh\n");
  fs.copyFileSync(path.join(DEPLOY, "stock-deploy.sh"), path.join(s.vps, "deploy", "stock-deploy.sh"));
  const cmd = (/** @type {string} */ arg) => s.run("bash", [path.join(s.vps, "deploy", "stock-deploy.sh"), arg], { PATH: `${bin}:${process.env.PATH}` });
  for (let i = 0; i < 2; i++) {
    const r = cmd("--auto-on");
    assert.equal(r.code, 0, r.out);
  }
  const lines = fs.readFileSync(tab, "utf8").trim().split("\n");
  assert.equal(lines.length, 2);
  assert.equal(lines[0], "* * * * * bash deploy/watchdog.sh");
  assert.match(lines[1], /^\*\/2 \* \* \* \* PATH=\S+ bash \S+\/deploy\/auto-deploy\.sh >> \S+auto-deploy\.log 2>&1$/);
  assert.match(cmd("--auto-status").out, /ON/);
  assert.equal(cmd("--auto-off").code, 0);
  assert.equal(fs.readFileSync(tab, "utf8"), "* * * * * bash deploy/watchdog.sh\n");
});

test("the app's Deploy button: how it stands, why it failed, and a press tries a given-up commit again", { skip }, (t) => {
  const s = setup(t);
  assert.equal(D.status(s.vps).state, "timer-off", "the timer has never run");
  assert.equal(D.request(s.vps).ok, false);
  s.auto(SUNDAY);
  assert.equal(D.status(s.vps).state, "current");
  assert.match(D.status(s.vps).text, /first/);
  s.push("second");
  fs.writeFileSync(path.join(s.root, "broken"), "");
  fs.writeFileSync(path.join(s.vps, "deploy", "stock-deploy.sh"), 'echo run >> "$HOME/runs"\n[ -e "$HOME/broken" ] && { printf "ok    a  1\\nOVER  cssLargestChunkKb  170.1  (budget 170)\\n\\033[31mstock-deploy stopped:\\033[0m the build failed\\n" >&2; exit 1; }\ngit rev-parse origin/main > .git/stock-deploy-last\n');
  s.auto(SUNDAY);
  assert.equal(D.status(s.vps).state, "retrying");
  s.auto(SUNDAY);
  assert.equal(D.status(s.vps).state, "failed");
  assert.match(D.status(s.vps).text, /second\. stock-deploy stopped: the build failed OVER cssLargestChunkKb 170\.1 \(budget 170\)/);
  s.auto(SUNDAY); // left alone, the reason kept
  assert.equal(s.runs(), 3);
  assert.match(D.status(s.vps).text, /the build failed/);
  fs.rmSync(path.join(s.root, "broken"));
  assert.equal(D.request(s.vps).state, "asked");
  // another deploy holds the lock: the press is kept until it can start
  const lock = path.join(s.vps, ".git", "stock-deploy.lock");
  fs.mkdirSync(lock);
  s.auto(SUNDAY);
  assert.equal(D.status(s.vps).state, "deploying");
  assert.equal(D.request(s.vps).ok, false);
  fs.rmdirSync(lock);
  assert.match(s.auto(SUNDAY).out, /done/);
  assert.equal(D.status(s.vps).state, "current");
  assert.ok(!fs.existsSync(path.join(s.vps, ".git", D.REQUEST)));
  assert.equal(D.status(s.vps, Date.now() + 10 * 60 * 1000).state, "timer-off");
});
