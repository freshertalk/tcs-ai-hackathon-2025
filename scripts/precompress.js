#!/usr/bin/env node
// Ready-compressed copies of the built scripts and styles (6 Dec 2026, "speed v1").
//
// The private area (/vdesk) loads a few megabytes of script. nginx sent them uncompressed, and on a phone or tablet
// on a slow line a file could take longer than the browser waits for it (two minutes): the page stayed blank. nginx
// now compresses text as it sends it (deploy/stock-deploy.sh, "speed v1"); this step also leaves a copy compressed at
// the strongest level (.gz) beside each file under build/static, which nginx's gzip_static sends as it is — smaller
// than compressing on the fly, and no work per request.
//
// Only build/static: those files are named by a fingerprint of their content, so a file and its .gz can never
// disagree. Pages (index.html, admin.html) and other unfingerprinted files are left to nginx's on-the-fly compression.
//
// Never fails the build: if anything goes wrong it says so and the site simply ships without the copies.
//
// Run by `npm run build` after the prerender; by hand:  node scripts/precompress.js [build folder]

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const ROOT = path.resolve(__dirname, "..");
// BUILD_PATH is react-scripts' own setting: deploy/stock-deploy.sh builds into a spare folder
const BUILD = path.resolve(ROOT, process.argv[2] || process.env.BUILD_PATH || "build");
const EXTENSIONS = new Set([".js", ".css", ".svg", ".json", ".txt", ".xml", ".webmanifest"]);
const MIN_BYTES = 1024; // below this a compressed copy saves nothing worth a file (nginx's gzip_min_length too)

function filesUnder(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function precompress(buildDir = BUILD) {
  const staticDir = path.join(buildDir, "static");
  if (!fs.existsSync(staticDir)) {
    console.warn(`[precompress] ${path.relative(ROOT, staticDir) || staticDir} not found — run the build first. Skipping.`);
    return { files: 0, before: 0, after: 0 };
  }
  let files = 0;
  let before = 0;
  let after = 0;
  for (const file of filesUnder(staticDir)) {
    if (!EXTENSIONS.has(path.extname(file).toLowerCase())) continue;
    const stat = fs.statSync(file);
    if (stat.size < MIN_BYTES) continue;
    const body = fs.readFileSync(file);
    const gz = zlib.gzipSync(body, { level: zlib.constants.Z_BEST_COMPRESSION });
    if (gz.length >= body.length) continue; // nothing gained: nginx would send the original anyway
    fs.writeFileSync(`${file}.gz`, gz);
    // the same modification time as the original, so the copy is plainly the same version
    fs.utimesSync(`${file}.gz`, stat.atime, stat.mtime);
    files += 1;
    before += body.length;
    after += gz.length;
  }
  return { files, before, after };
}

if (require.main === module) {
  try {
    const { files, before, after } = precompress();
    const mb = (n) => `${(n / 1048576).toFixed(2)} MB`;
    if (files) console.log(`[precompress] ${files} file(s): ${mb(before)} → ${mb(after)} compressed (${Math.round((100 * after) / before)}%)`);
  } catch (err) {
    console.warn(`[precompress] skipped: ${err.message}`);
  }
}

module.exports = { precompress };
