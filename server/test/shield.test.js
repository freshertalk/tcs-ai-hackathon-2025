"use strict";
// The front guard (server/shield.js, 5 Dec 2026): CR/LF and other control characters, path tricks, foreign hosts, methods,
// overload shedding, per-address open requests, the HTTP server's own limits, and the public pages' security headers.
// Run with:  node --test server/test/shield.test.js

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const net = require("node:net");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
/**
 * The value, which must be there.
 * @template T
 * @param {T} x
 * @returns {NonNullable<T>}
 */
const present = (x) => {
  assert.ok(x !== null && x !== undefined);
  return /** @type {NonNullable<T>} */ (x);
};

const { createApp } = require("../app");
const { createShield, hardenServer, inspect, allowedHostsFrom, PUBLIC_CSP, PRIVATE_CSP, API_CSP } = require("../shield");

const req = (/** @type {string} */ method, /** @type {string} */ url, host = "vinaytiwari.org") => ({ method, url, headers: { host } });

test("inspect: CR/LF, NUL and other control characters in the address are refused, raw or encoded", () => {
  for (const url of ["/api/x%0d%0aSet-Cookie:%20a=b", "/x%0A", "/x?q=a%0db", "/x%00.js", "/x?y=%1b[31m", "/a%7f", "/a\r\nb", "/a\tb"]) {
    assert.deepEqual(inspect(/** @type {any} */ (req("GET", url))), [400, "control_characters"], url);
  }
  assert.equal(inspect(/** @type {any} */ (req("GET", "/api/admin/social/feed?q=tata%20motors&limit=80"))), null, "ordinary %-codes pass");
  assert.equal(inspect(/** @type {any} */ (req("GET", "/vdesk/stock-report?view=journal"))), null);
});

test("inspect: path tricks are 'not found'; malformed codes, long addresses and unused methods are refused", () => {
  for (const url of ["/api/admin/vault/collection/..%2Fdb", "/../etc/passwd", "/static/..", "/a%5c..%5cb", "/x/%2e%2e/y", "/x/%252e%252e/y"]) {
    assert.equal(present(inspect(/** @type {any} */ (req("GET", url))))[0], 404, url);
  }
  assert.deepEqual(inspect(/** @type {any} */ (req("GET", "/%E0%A4%A"))), [400, "malformed"]);
  assert.deepEqual(inspect(/** @type {any} */ (req("GET", `/x?${"a".repeat(17000)}`))), [414, "too_long"]);
  for (const m of ["TRACE", "TRACK", "CONNECT", "PROPFIND", "DEBUG"]) assert.deepEqual(inspect(/** @type {any} */ (req(m, "/"))), [405, "method"], m);
  for (const m of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) assert.equal(inspect(/** @type {any} */ (req(m, "/"))), null, m);
  assert.equal(inspect(/** @type {any} */ (req("GET", "/Do-Kulhad-Chai.v2.min.js"))), null, "dots in a name are fine");
});

test("inspect: only the site's own host names (and this machine) when they are known", () => {
  const allowedHosts = allowedHostsFrom({ PUBLIC_ORIGIN: "https://vinaytiwari.org" });
  assert.deepEqual(allowedHosts, ["vinaytiwari.org", "www.vinaytiwari.org"]);
  assert.equal(inspect(/** @type {any} */ (req("GET", "/", "vinaytiwari.org")), { allowedHosts }), null);
  assert.equal(inspect(/** @type {any} */ (req("GET", "/", "WWW.VinayTiwari.org:443")), { allowedHosts }), null);
  assert.equal(inspect(/** @type {any} */ (req("GET", "/", "127.0.0.1:5100")), { allowedHosts }), null, "the deploy doctor asks the port directly");
  assert.equal(inspect(/** @type {any} */ (req("GET", "/", "localhost")), { allowedHosts }), null);
  assert.deepEqual(inspect(/** @type {any} */ (req("GET", "/", "evil.example")), { allowedHosts }), [421, "host"]);
  assert.deepEqual(inspect(/** @type {any} */ (req("GET", "/", 'evil"><script>.example')), { allowedHosts }), [400, "host"]);
  assert.deepEqual(inspect(/** @type {any} */ (req("GET", "/", 'evil"><script>.example'))), [400, "host"], "a Host that is not a name is refused even without a list");
  assert.deepEqual(allowedHostsFrom({ ALLOWED_HOSTS: " a.org, B.org ", PUBLIC_ORIGIN: "https://c.org" }), ["a.org", "b.org"]);
  assert.deepEqual(allowedHostsFrom({}), []);
});

/* ---- through a real server */

/**
 * @param {any} handler
 */
function serve(handler) {
  return new Promise((resolve) => {
    const s = http.createServer(handler).listen(0, "127.0.0.1", () => resolve(s));
  });
}
/**
 * @param {any} port
 * @param {string} p
 */
function get(port, p, headers = {}, method = "GET") {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: p, method, headers }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    r.on("error", reject);
    r.end();
  });
}
// a raw request, as an attacker would type it
/**
 * @param {number} port
 * @param {string | Uint8Array<ArrayBufferLike>} text
 */
function raw(port, text, { ms = 1500 } = {}) {
  return new Promise((resolve) => {
    const sock = net.connect(port, "127.0.0.1");
    let out = "";
    sock.on("data", (d) => (out += d));
    sock.on("close", () => resolve(out));
    sock.on("error", () => resolve(out));
    sock.setTimeout(ms, () => {
      sock.destroy();
      resolve(out);
    });
    if (text) sock.write(text);
  });
}

test("overload: visitors who are not signed in get a quick 503 first; the signed-in person and the health check go on", async (t) => {
  let lag = 0;
  const shield = createShield(/** @type {any} */ ({ lag: () => lag, who: (/** @type {any} */ r) => ((r.headers.cookie === "me" ? { email: "o@x" } : null)) }));
  const s = await serve((/** @type {import("../types/http").Req} */ rq, /** @type {import("express").Response<any, Record<string, any>>} */ rs) => {
    /** @type {{ path: string }} */ (rq).path = rq.url.split("?")[0];
    shield.middleware(rq, rs, () => rs.end("ok"));
  });
  t.after(() => new Promise((/** @type {(v?: unknown) => void} */ r) => s.close(r)));
  const port = s.address().port;
  assert.equal((await get(port, "/api/x")).status, 200);
  lag = 600; // behind: the anonymous wait, the owner does not
  const anon = await get(port, "/api/x");
  assert.equal(anon.status, 503);
  assert.equal(anon.headers["retry-after"], "5");
  assert.equal(JSON.parse(anon.body).error, "busy");
  assert.equal((await get(port, "/api/x", { cookie: "me" })).status, 200);
  assert.equal((await get(port, "/api/live")).status, 200, "the health check always answers");
  lag = 5000; // far behind: everyone waits but the health check
  assert.equal((await get(port, "/api/x", { cookie: "me" })).status, 503);
  assert.equal((await get(port, "/api/live")).status, 200);
  // 1 Jan 2027: but never a signed-in person's way out (or a stop, or a cancel): that is when it is needed
  const press = (/** @type {string} */ path, /** @type {string | undefined} */ cookie = undefined) => fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: cookie ? { cookie } : {} }).then((r) => r.status);
  for (const path of ["/api/admin/trading/exit", "/api/admin/trading/exit-all", "/api/admin/trading/risk-guardian/kill", "/api/admin/chattrade/kill", "/api/admin/trading/exit-guard/x/approve"]) {
    assert.equal(await press(path, "me"), 200, path);
    assert.equal(await press(path), 503, `${path} without a sign-in`);
  }
  assert.equal(await press("/api/admin/ai/debrief", "me"), 503, "other work waits");
  lag = 0;
  assert.equal((await get(port, "/")).status, 200);
  assert.ok(shield.status().shed >= 2);
});

test("one address cannot hold more than its share of requests open at once", async (t) => {
  const shield = createShield(/** @type {any} */ ({ lag: () => 0, env: { SHIELD_PER_ADDRESS: "3" } }));
  /**
   * @type {any[]}
   */
  const held = [];
  const s = await serve((/** @type {import("../types/http").Req} */ rq, /** @type {import("express").Response<any, Record<string, any>>} */ rs) => {
    /** @type {{ path: string }} */ (rq).path = rq.url.split("?")[0];
    shield.middleware(rq, rs, () => held.push(rs)); // never answered until released
  });
  t.after(() => new Promise((/** @type {(v?: unknown) => void} */ r) => s.close(r)));
  const port = s.address().port;
  const agent = new http.Agent({ keepAlive: false, maxSockets: 10 });
  const open = [0, 1, 2].map(() => new Promise((resolve) => http.get({ host: "127.0.0.1", port, path: "/x", agent }, (r) => { r.resume(); r.on("end", () => resolve(r.statusCode)); })));
  while (held.length < 3) await new Promise((r) => setTimeout(r, 10));
  const fourth = await get(port, "/x");
  assert.equal(fourth.status, 429);
  assert.equal(shield.status().inflight, 3);
  held.forEach((rs) => rs.end("ok"));
  assert.deepEqual(await Promise.all(open), [200, 200, 200]);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(shield.status().inflight, 0, "finished requests are counted out");
  agent.destroy();
  held.length = 0;
});

test("hardenServer: a request whose headers never finish is cut off; a malformed one is answered 400 and closed", async (t) => {
  const s = hardenServer(http.createServer((rq, rs) => rs.end("ok")), { headersTimeout: 400, requestTimeout: 800 });
  await new Promise((r) => s.listen(0, "127.0.0.1", /** @type {any} */ (r)));
  t.after(() => new Promise((/** @type {(v?: unknown) => void} */ r) => s.close(r)));
  const port = /** @type {import("node:net").AddressInfo} */ (s.address()).port;
  assert.equal(s.headersTimeout, 400);
  assert.equal(s.maxHeadersCount, 100);
  const slow = await raw(port, "GET / HTTP/1.1\r\nHost: x\r\nX-Slow: 1", { ms: 3000 }); // headers never end
  assert.match(slow, /^HTTP\/1\.1 408|^$/, "cut off (408) or simply closed");
  const smuggle = await raw(port, "GET / HTTP/1.1\r\nHost: x\r\nContent-Length: 4\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n");
  assert.match(smuggle, /^HTTP\/1\.1 400/, "both lengths at once (request smuggling) is refused");
  const split = await raw(port, "GET / HTTP/1.1\r\nHost: x\r\nX-A: a\rb\r\n\r\n");
  assert.match(split, /^HTTP\/1\.1 400/, "a lone CR inside a header is refused");
});

test("through the app: CR/LF refused, foreign hosts refused, public pages carry the security headers, API keeps its own", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-shield-"));
  const build = path.join(dir, "build");
  fs.mkdirSync(build);
  fs.writeFileSync(path.join(build, "index.html"), "<!doctype html><title>x</title>");
  const made = createApp({ dataDir: dir, buildDir: build, env: { PUBLIC_ORIGIN: "https://vinaytiwari.org" }, alertWatch: false, socialWatch: false, holidayFetch: async () => { throw new Error("no network in tests"); } });
  const s = await new Promise((r) => {
    const x = made.app.listen(0, "127.0.0.1", () => r(x));
  });
  t.after(() => new Promise((/** @type {(v?: unknown) => void} */ r) => s.close(() => { present(made.shield).stop(); r(); })));
  const port = s.address().port;
  const site = { host: "vinaytiwari.org" };

  const home = await get(port, "/", site);
  assert.equal(home.status, 200);
  assert.equal(home.headers["content-security-policy"], PUBLIC_CSP);
  assert.equal(home.headers["x-frame-options"], "DENY");
  assert.equal(home.headers["x-content-type-options"], "nosniff");
  assert.equal(home.headers["x-permitted-cross-domain-policies"], "none");
  assert.equal(home.headers["x-powered-by"], undefined);

  const api = await get(port, "/api/auth/status", site);
  assert.equal(api.status, 200);
  assert.equal(api.headers["content-security-policy"], API_CSP, "the API's answers run nothing");
  assert.equal(api.headers["cross-origin-resource-policy"], "same-origin");
  // shield v2 (28 Dec 2026): the private area's page runs only this site's own scripts and talks only to this site
  const desk = await get(port, "/vdesk", site);
  assert.equal(desk.headers["content-security-policy"], PRIVATE_CSP);
  assert.match(PRIVATE_CSP, /script-src 'self';/);
  assert.match(PRIVATE_CSP, /connect-src 'self';/);
  assert.match(PRIVATE_CSP, /form-action 'self'/);
  assert.doesNotMatch(present(PRIVATE_CSP.split("; ").find((x) => x.startsWith("script-src"))), /unsafe|https:|\*/);
  // the same control characters encoded twice, and Unicode's line breaks
  assert.equal((await get(port, "/?a=%250d%250aSet-Cookie:x", site)).status, 400);
  assert.equal((await get(port, "/x%e2%80%a8y", site)).status, 400);
  assert.equal((await get(port, "/x%C2%85y", site)).status, 400);

  const crlf = await get(port, "/api/auth/status%0d%0aSet-Cookie:%20pwned=1", site);
  assert.equal(crlf.status, 400);
  assert.equal(crlf.headers["set-cookie"], undefined);
  assert.equal((await get(port, "/?next=%0d%0aLocation:%20https://evil.example", site)).status, 400);
  assert.equal((await get(port, "/", { host: "evil.example" })).status, 421);
  assert.equal((await get(port, "/api/auth/status", { host: "127.0.0.1" })).status, 200, "this machine may always ask");
  assert.equal((await get(port, "/", site, "TRACE")).status, 405);
  assert.equal((await get(port, "/static/../../server/.env", site)).status, 404);
});

test("the nginx rules written by stock-deploy carry the same public policy as the app", () => {
  const sh = fs.readFileSync(path.join(__dirname, "..", "..", "deploy", "stock-deploy.sh"), "utf8");
  assert.ok(sh.includes(`add_header Content-Security-Policy "${PUBLIC_CSP}" always;`), "deploy/stock-deploy.sh must print PUBLIC_CSP unchanged");
  for (const line of ["server_tokens off;", "client_header_timeout", "limit_req zone=__APP___site", 'if ($request_uri ~* "%0[0-9a-f]|%1[0-9a-f]|%7f")', "# ---- shield v1"]) {
    assert.ok(sh.includes(line), `stock-deploy.sh prints: ${line}`);
  }
});

test("speed v1 (6 Dec 2026): scripts and styles go compressed, live streams never; /static/ kept by browsers; the deploy brings old rules up to date", () => {
  const sh = fs.readFileSync(path.join(__dirname, "..", "..", "deploy", "stock-deploy.sh"), "utf8");
  for (const line of ["# ---- speed v1", "gzip on;", "gzip_proxied any;", "gzip_static on;", "expires $__VAR___static_cache;", "map $uri $__VAR___static_cache {", "~^/static/ 1y;", "nginx_slow()", "--nginx-speed"]) {
    assert.ok(sh.includes(line), `stock-deploy.sh: ${line}`);
  }
  const types = (/^gzip_types (.*);$/m.exec(sh) || [])[1] || "";
  assert.match(types, /application\/javascript/);
  assert.match(types, /text\/css/);
  assert.match(types, /application\/json/);
  assert.doesNotMatch(types, /event-stream/, "live streams must never be compressed (nginx would hold them back)");
  assert.doesNotMatch(types, /text\/html/, "nginx always compresses text/html; listing it again only warns");
  // a setting the site's own file already makes is left to it (nginx refuses a directive twice in one block)
  assert.match(sh, /gzip gzip_vary gzip_proxied gzip_comp_level gzip_min_length gzip_types gzip_static expires; do/);
});

test("the deploy recognises its own rules: the shield and speed marks match the lines the rules print (6 Dec 2026)", () => {
  // The checks looked for "# shield v1" / "# speed v1" while the rules print "# ---- shield v1 (…)" / "# ---- speed v1 (…)":
  // every deploy thought the rules were old, and --nginx-apply refused its own rules ("the rules this script prints look wrong").
  const sh = fs.readFileSync(path.join(__dirname, "..", "..", "deploy", "stock-deploy.sh"), "utf8");
  const mark = (/** @type {string} */ name) => {
    const m = new RegExp(`${name}='([^']+)'`).exec(sh);
    assert.ok(m, `stock-deploy.sh defines ${name}`);
    return new RegExp(m[1], "m"); // the same extended regular expression grep -E reads
  };
  const shield = mark("SHIELD_MARK");
  const speed = mark("SPEED_MARK");
  // the lines the rules print (heredoc lines start at the left edge)
  const printed = sh.split(/\r?\n/).filter((l) => /^# ---- (shield|speed) v1 /.test(l));
  assert.equal(printed.length, 2, "the rules print one shield line and one speed line");
  assert.ok(shield.test(present(printed.find((l) => l.includes("shield")))), "the shield mark finds the printed shield line");
  assert.ok(speed.test(present(printed.find((l) => l.includes("speed")))), "the speed mark finds the printed speed line");
  // a rules file from the shield's day (no speed) is seen as needing speed v1, and not as unshielded
  const shieldOnly = "# ---- shield v1 (5 Dec 2026): …\nlocation ^~ /api/ {\n}\n";
  assert.ok(shield.test(shieldOnly));
  assert.ok(!speed.test(shieldOnly));
  // the older spelling still counts, and a mark inside a sentence does not
  assert.ok(speed.test("# speed v1\n"));
  assert.ok(!speed.test("    # see speed v1 below\n"));
  // all three checks use the marks: the two "is this file old?" checks and --nginx-apply's own sanity check
  assert.equal((sh.match(/grep -qE "\$SHIELD_MARK"/g) || []).length, 3); // (28 Dec 2026: a third — nginx_unguarded())
  // (7 Dec 2026: a third — nginx_stale_map() reads the speed mark before looking at the keep-time map)
  assert.equal((sh.match(/grep -qE "\$SPEED_MARK"/g) || []).length, 3);
  assert.ok(!/grep -qF '# (shield|speed) v1'/.test(sh), "no check looks for the spelling the rules never print");
});

test("fresh v1 (7 Dec 2026): nginx makes browsers ask again for pages and fixed-name files; the deploy updates an older map", () => {
  const sh = fs.readFileSync(path.join(__dirname, "..", "..", "deploy", "stock-deploy.sh"), "utf8");
  for (const line of ["# fresh v1", String.raw`~\.html$ epoch;`, "/live-worker.js epoch;", "/manifest.json epoch;", "nginx_stale_map()", "elif nginx_stale_map; then"]) {
    assert.ok(sh.includes(line), `stock-deploy.sh: ${line}`);
  }
  // the map's default stays "off": the app's own no-store on /api and /vdesk must never be replaced by nginx
  const map = /map \$uri \$__VAR___static_cache \{([\s\S]*?)\n\}/.exec(sh);
  assert.ok(map, "the keep-time map is printed");
  assert.match(map[1], /default off;/);
  assert.doesNotMatch(map[1], /vdesk|\/api/);
  // --nginx-apply refuses a printed map without the fresh lines
  assert.match(sh, /grep -qF '# fresh v1' "\$tmp\/speed"/);
});

test("guard v2 (28 Dec 2026): nginx refuses scanner addresses and twice-encoded breaks, sign-in has its own limit, the deploy updates older rules", () => {
  const sh = fs.readFileSync(path.join(__dirname, "..", "..", "deploy", "stock-deploy.sh"), "utf8");
  for (const line of ["# guard v2", "location ^~ /api/auth/ {", "limit_req zone=__APP___auth burst=30 nodelay;", "zone=__APP___auth:10m rate=3r/s;", "nginx_unguarded()", "elif nginx_unguarded; then", "try_files $uri =404;", "%25(0[0-9a-f]|1[0-9a-f]|7f)"]) {
    assert.ok(sh.includes(line), `stock-deploy.sh: ${line}`);
  }
  // the scanner list never names an address the site really serves
  const m = sh.match(/location ~\* \^\/\(\?:([^)]*(?:\([^)]*\)[^)]*)*)\) \{/);
  assert.ok(m, "the scanner rule is there");
  const rule = new RegExp(`^/(?:${m[1].replace(/\\\\/g, "\\")})`, "i");
  for (const ok of ["/", "/vdesk", "/api/auth/status", "/static/js/main.js", "/robots.txt", "/sitemap.xml", "/manifest.json", "/img/a.webp", "/logo/x.svg", "/.well-known/security.txt", "/live-worker.js"]) assert.equal(rule.test(ok), false, ok);
  for (const bad of ["/wp-login.php", "/wp-admin/", "/package.json", "/package-lock.json", "/server/app.js", "/node_modules/x", "/phpmyadmin/", "/backup.zip"]) assert.equal(rule.test(bad), true, bad);
});

test("28 Dec 2026: limits count an IPv6 visitor by its /64; a feed address cannot hide a private IPv4 address in IPv6", () => {
  const { addressKey } = require("../shield");
  assert.equal(addressKey("203.0.113.7"), "203.0.113.7");
  assert.equal(addressKey("2001:db8:1:2:aaaa::1"), addressKey("2001:db8:1:2:bbbb:1:2:3"));
  assert.notEqual(addressKey("2001:db8:1:2::1"), addressKey("2001:db8:1:3::1"));
  assert.equal(addressKey(/** @type {any} */ (undefined)), "?");
  const { privateAddress } = require("../social/feeds");
  for (const a of ["::ffff:7f00:1", "::ffff:a9fe:a9fe", "::ffff:127.0.0.1", "64:ff9b::7f00:1", "2002:7f00:1::", "10.0.0.1", "::1"]) assert.equal(privateAddress(a), true, a);
  for (const a of ["8.8.8.8", "2606:4700::1111", "::ffff:808:808"]) assert.equal(privateAddress(a), false, a);
});
