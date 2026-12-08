// "Never clear the cache by hand" (7 Dec 2026): the app's saved browser state looks after itself, the live connection's worker
// is new with every build, and nothing outside the app's own keys is ever touched.
import { OWN_KEY, crashHeal, healStorage, resetOwnStorage, retireStrayWorkers } from "./storageDoctor";
import { pageBuild, resetPageBuild } from "./buildId";

/** A Storage-like map (jsdom's own storage is shared between tests). */
function memStore(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    get length() {
      return m.size;
    },
    key: (i) => [...m.keys()][i] || null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    dump: () => Object.fromEntries(m),
  };
}

test("on every start: an app value that should be JSON but cannot be read is removed; good values and other sites' keys stay", () => {
  const s = memStore({
    "vpt.retro.range": '{"from":"2026-11-01"', // half-written
    "vpt.lab.period": "30", // a plain value
    "vpt.chart.prefs": '{"interval":"day"}',
    "drishti.flags": "[1,2",
    "dkb-checks": "{}",
    "tai.draft": '"hello"',
    "someone-else": "{broken", // not the app's: never touched
  });
  expect(healStorage(s).sort()).toEqual(["drishti.flags", "vpt.retro.range"]);
  expect(s.dump()).toEqual({ "vpt.lab.period": "30", "vpt.chart.prefs": '{"interval":"day"}', "dkb-checks": "{}", "tai.draft": '"hello"', "someone-else": "{broken" });
  expect(healStorage(null)).toEqual([]);
  expect(OWN_KEY.test("vpt.x") && !OWN_KEY.test("vptx")).toBe(true);
});

test("a reset clears only the app's own saved state and keeps the look (theme, density)", () => {
  const s = memStore({ "vpt.desk.theme": "dark", "vpt.density": "compact", "vpt.goal.mute": "true", "drishti.worker.blocked": "1", "other.site": "x" });
  expect(resetOwnStorage(s)).toBe(2);
  const left = s.dump();
  expect(left["vpt.desk.theme"]).toBe("dark");
  expect(left["vpt.density"]).toBe("compact");
  expect(left["other.site"]).toBe("x");
  expect(left["vpt.goal.mute"]).toBeUndefined();
  expect(left["drishti.storage.healedAt"]).toMatch(/^\d+$/);
});

test("a page that crashes twice within two minutes resets the saved state once and asks for one reload; never twice per tab", () => {
  const store = memStore({ "vpt.goal.mute": "true", "vpt.desk.theme": "light" });
  const tab = memStore();
  const t0 = 1_800_000_000_000;
  expect(crashHeal({ now: t0, store, tab })).toBe(false); // one crash: nothing yet
  expect(store.dump()["vpt.goal.mute"]).toBe("true");
  expect(crashHeal({ now: t0 + 30_000, store, tab })).toBe(true); // the second: reset + reload
  expect(store.dump()["vpt.goal.mute"]).toBeUndefined();
  expect(store.dump()["vpt.desk.theme"]).toBe("light");
  // more crashes in the same tab never loop
  store.setItem("vpt.goal.mute", "true");
  expect(crashHeal({ now: t0 + 40_000, store, tab })).toBe(false);
  expect(crashHeal({ now: t0 + 50_000, store, tab })).toBe(false);
  expect(store.dump()["vpt.goal.mute"]).toBe("true");
  // two crashes far apart are not a loop
  const tab2 = memStore();
  expect(crashHeal({ now: t0, store, tab: tab2 })).toBe(false);
  expect(crashHeal({ now: t0 + 5 * 60_000, store, tab: tab2 })).toBe(false);
  // no session storage (some private modes): nothing happens
  expect(crashHeal({ now: t0, store, tab: null })).toBe(false);
});

test("the build's fingerprint is read from the main script's name; 'dev' without one", () => {
  const doc = document.implementation.createHTMLDocument("x");
  const add = (src) => {
    const s = doc.createElement("script");
    s.setAttribute("src", src);
    doc.head.appendChild(s);
  };
  expect(pageBuild(doc)).toBe("dev");
  add("/static/js/736.11aa22bb.chunk.js");
  add("/static/js/main.3F9C2A1B.js");
  expect(pageBuild(doc)).toBe("3f9c2a1b");
  resetPageBuild();
  expect(pageBuild()).toBe("dev"); // the test page has no fingerprinted script
});

test("the live connection's shared worker gets a new address and name with every build", () => {
  jest.resetModules();
  const made = [];
  window.SharedWorker = function SharedWorker(url, opts) {
    made.push({ url, name: opts && opts.name });
    this.port = { postMessage() {}, start() {}, onmessage: null };
  };
  global.EventSource = window.EventSource = function EventSource() {
    this.addEventListener = () => {};
    this.close = () => {};
  };
  const s = document.createElement("script");
  s.setAttribute("src", "/static/js/main.abc12345.js");
  document.head.appendChild(s);
  // eslint-disable-next-line global-require
  require("./buildId").resetPageBuild();
  // eslint-disable-next-line global-require
  const t = require("./admin/transport");
  t.openStream("/api/admin/live", { types: ["change"], sticky: [] });
  expect(made).toEqual([{ url: "/live-worker.js?b=abc12345", name: "drishti-live-abc12345" }]);
  s.remove();
  delete window.SharedWorker;
});

test("a stray service worker or stored cache (the site never made one) is retired; nothing to do costs nothing", async () => {
  const gone = [];
  const nav = { serviceWorker: { getRegistrations: async () => [{ unregister: async () => gone.push("sw1") || true }, { unregister: async () => { throw new Error("busy"); } }] } };
  const names = ["workbox-precache-v2", "old-pages"];
  const cacheStore = { keys: async () => [...names], delete: async (k) => gone.push(k) || true };
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  await expect(retireStrayWorkers(nav, cacheStore)).resolves.toEqual({ workers: 1, caches: 2 });
  expect(gone).toEqual(["sw1", "workbox-precache-v2", "old-pages"]);
  expect(warn).toHaveBeenCalledTimes(1);
  await expect(retireStrayWorkers({ serviceWorker: { getRegistrations: async () => [] } }, { keys: async () => [] })).resolves.toEqual({ workers: 0, caches: 0 });
  await expect(retireStrayWorkers(null, null)).resolves.toEqual({ workers: 0, caches: 0 });
  await expect(retireStrayWorkers({ serviceWorker: { getRegistrations: () => Promise.reject(new Error("off")) } }, null)).resolves.toEqual({ workers: 0, caches: 0 });
  expect(warn).toHaveBeenCalledTimes(1); // quiet when there was nothing
  warn.mockRestore();
});
