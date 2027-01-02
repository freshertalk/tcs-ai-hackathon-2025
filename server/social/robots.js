"use strict";
// May this page be read? (2 Jan 2027) A site's robots.txt, read once a day, decides before any web page is opened to look for its feed. Feeds
// and APIs a publisher offers to readers are not pages and are not asked here. No answer from robots.txt (a server error, no connection) means no:
// only a clear "there is no such file" leaves the site open, as the standard (RFC 9309) says.

const DAY = 86400000;
const NAME = "drishtiai-feeds";

/** The rules for us: the group that names us, else the group for everybody. → [{ allow, path }] */
function rulesFor(/** @type {string} */ text, /** @type {string} */ name = NAME) {
  /** @type {{ agents: string[], rules: { allow: boolean, path: string }[] }[]} */ const groups = [];
  let open = false; // the last line was a User-agent line: the next one belongs to the same group
  for (const raw of String(text || "").slice(0, 512 * 1024).split(/\r?\n/)) {
    const m = /^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i.exec(raw.replace(/#.*$/, ""));
    if (!m) continue;
    const k = m[1].toLowerCase();
    if (k === "user-agent") {
      if (!open) groups.push({ agents: [], rules: [] });
      groups[groups.length - 1].agents.push(m[2].toLowerCase());
      open = true;
    } else {
      open = false;
      if ((k === "allow" || k === "disallow") && groups.length && m[2]) groups[groups.length - 1].rules.push({ allow: k === "allow", path: m[2] });
    }
  }
  const own = groups.filter((g) => g.agents.some((a) => a !== "*" && name.startsWith(a)));
  return (own.length ? own : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules);
}
/** The longest rule that fits the path wins; of two as long, the one that allows. */
function allowed(/** @type {{ allow: boolean, path: string }[]} */ rules, /** @type {string} */ path) {
  let best = { allow: true, n: -1 };
  for (const r of rules) {
    const end = r.path.endsWith("$");
    const re = new RegExp(`^${(end ? r.path.slice(0, -1) : r.path).split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}${end ? "$" : ""}`);
    if (re.test(path) && (r.path.length > best.n || (r.path.length === best.n && r.allow))) best = { allow: r.allow, n: r.path.length };
  }
  return best.allow;
}

class Robots {
  constructor(/** @type {{ read: (url: string) => Promise<{ ok: boolean, status: number, text: string }>, now?: () => number }} */ { read, now = () => Date.now() }) {
    this.read = read;
    this.now = now;
    /** @type {Map<string, { at: number, rules: { allow: boolean, path: string }[] }>} */ this.kept = new Map();
  }
  async may(/** @type {string} */ url) {
    const u = new URL(url);
    let hit = this.kept.get(u.origin);
    if (!hit || this.now() - hit.at > DAY) {
      let rules = [{ allow: false, path: "/" }];
      let lasting = true;
      try {
        const r = await this.read(`${u.origin}/robots.txt`);
        if (r.ok) rules = rulesFor(r.text);
        else if (r.status >= 400 && r.status < 500 && r.status !== 429) rules = [];
        else lasting = false;
      } catch (_) {
        lasting = false;
      }
      hit = { at: this.now(), rules };
      if (lasting) this.kept.set(u.origin, hit);
    }
    return allowed(hit.rules, u.pathname + u.search);
  }
}

module.exports = { Robots, rulesFor, allowed };
