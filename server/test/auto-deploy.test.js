"use strict";
// deploy/auto-deploy.sh and stock-deploy --auto-on/--auto-off, run for real against a throwaway git remote, with a stand-in
// for the deploy itself and for crontab. What matters most: never during market hours, never the same failure for ever.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const DEPLOY = path.join(__dirname, "..", "..", "deploy");
const skip = process.platform === "win32" ? "bash and cron are the server's" : false;
const ist = (s) => String(Date.parse(`${s}:00+05:30`) / 1000);
const SUNDAY = ist("2026-12-27T12:00");

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "auto-deploy-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, HOME: root, XDG_STATE_HOME: path.join(root, "state"), GIT_CONFIG_NOSYSTEM: "1" };
  for (const who of ["AUTHOR", "COMMITTER"]) Object.assign(env, { [`GIT_${who}_NAME`]: "t", [`GIT_${who}_EMAIL`]: "t@example.com" });
  const run = (cmd, args, extra = {}, cwd = root) => {
    const r = spawnSync(cmd, args, { cwd, env: { ...env, ...extra }, encoding: "utf8" });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  const git = (cwd, ...args) => {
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
  const push = (msg) => {
    git(dev, "add", "-A");
    git(dev, "commit", "-q", "--allow-empty", "-m", msg);
    git(dev, "push", "-q", hub, "main");
  };
  push("first");
  git(root, "clone", "-q", hub, vps);
  const auto = (now, ...args) => run("bash", [path.join(vps, "deploy", "auto-deploy.sh"), ...args], { AUTO_DEPLOY_NOW: now });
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

test("never Monday to Friday 8:30 to 15:45 IST; the same minutes at the weekend are free", { skip }, (t) => {
  const s = setup(t);
  for (const at of ["2026-12-28T08:30", "2026-12-28T09:15", "2026-12-30T12:00", "2027-01-01T15:44"]) {
    assert.equal(s.auto(ist(at)).out, "", at);
    assert.match(s.auto(ist(at), "--status").out, /waiting for 15:45/, at);
  }
  assert.equal(s.runs(), 0);
  for (const at of ["2026-12-28T08:29", "2027-01-01T15:45", "2027-01-02T10:00", "2027-01-03T10:00", "2026-12-29T00:10"]) {
    assert.match(s.auto(ist(at), "--status").out, /within 2 minutes/, at);
  }
  assert.match(s.auto(ist("2027-01-01T15:45")).out, /done/);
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
  const cmd = (arg) => s.run("bash", [path.join(s.vps, "deploy", "stock-deploy.sh"), arg], { PATH: `${bin}:${process.env.PATH}` });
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
