import { api, apiTuning, peek, readTogether } from "./api";

/** A stand-in for fetch(): one canned answer. */
function answer({ status = 200, type = "application/json", body = "{}" } = {}) {
  global.fetch = jest.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => (k.toLowerCase() === "content-type" ? type : null) },
    json: async () => JSON.parse(body),
  }));
}
afterEach(() => {
  delete global.fetch;
});

test("a JSON answer comes back as data, with the header that proves the call came from this site", async () => {
  answer({ body: '{"configured":true}' });
  expect(await api("/api/auth/status")).toEqual({ configured: true });
  const [, init] = global.fetch.mock.calls[0];
  expect(init.headers["X-Requested-With"]).toBe("vpt");
  expect(init.credentials).toBe("same-origin");
});

test("a request says so when somebody has just used the page, and not when the page only reads by itself", async () => {
  answer({});
  await api("/api/one");
  expect(global.fetch.mock.calls[0][1].headers["X-Active"]).toBeUndefined();
  window.dispatchEvent(new Event("pointerdown"));
  await api("/api/two");
  expect(global.fetch.mock.calls[1][1].headers["X-Active"]).toBe("1");
  const t = jest.spyOn(Date, "now").mockReturnValue(Date.now() + 61000);
  await api("/api/three");
  expect(global.fetch.mock.calls[2][1].headers["X-Active"]).toBeUndefined();
  t.mockRestore();
});

test("a web page in answer to an API call is an error, not 'nobody is signed in'", async () => {
  // what a static host or a misconfigured nginx sends: the site's own page, with 200
  answer({ type: "text/html; charset=utf-8", body: "<!doctype html><html>…" });
  await expect(api("/api/auth/status")).rejects.toMatchObject({ code: "not_api", status: 502 });
  await expect(api("/api/auth/status")).rejects.toThrow(/coming back as the site's own page/);
});

test("an empty answer is still fine (a sign-out says nothing back)", async () => {
  answer({ status: 204, type: "", body: "" });
  expect(await api("/api/auth/logout", { method: "POST" })).toBeNull();
  answer({ status: 200, type: "text/plain", body: "" });
  expect(await api("/api/x", { method: "POST" })).toBeNull();
});

test("a refusal carries the server's own words and code", async () => {
  answer({ status: 423, body: '{"error":"trading_off","message":"Trading is switched OFF."}' });
  await expect(api("/api/admin/trading/orders", { method: "POST", body: {} })).rejects.toMatchObject({ status: 423, code: "trading_off", message: "Trading is switched OFF." });
  answer({ status: 502, type: "text/html", body: "<html>Bad Gateway</html>" });
  await expect(api("/api/auth/status")).rejects.toThrow("The server is not reachable.");
});

test("only market reads are remembered for an instant repaint; account data never is", async () => {
  answer({ body: '{"rows":[1]}' });
  await api("/api/admin/market/scan");
  expect(peek("/api/admin/market/scan")).toEqual({ rows: [1] });
  answer({ body: '{"net":[]}' });
  await api("/api/admin/trading/positions");
  expect(peek("/api/admin/trading/positions")).toBeNull();
  expect(peek("/api/admin/market/scan", -1)).toBeNull(); // too old counts as not there
});

describe("several tabs at once: the server says 'too many'", () => {
  const was = { ...apiTuning };
  beforeEach(() => Object.assign(apiTuning, { waitMs: 1, retries: 2 }));
  afterAll(() => Object.assign(apiTuning, was));
  const seq = (answers) => {
    let i = 0;
    global.fetch = jest.fn(async () => {
      const a = answers[Math.min(i, answers.length - 1)];
      i += 1;
      return { ok: a.status >= 200 && a.status < 300, status: a.status, headers: { get: () => (a.json ? "application/json" : "text/html") }, json: async () => (a.json ? a.json : JSON.parse("<")) };
    });
  };

  test("a read refused with 429 (nginx sends a bare page) is tried again and then succeeds", async () => {
    seq([{ status: 429 }, { status: 200, json: { ok: 1 } }]);
    expect(await api("/api/admin/social/feed")).toEqual({ ok: 1 });
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  test("a write is never sent twice", async () => {
    seq([{ status: 429 }, { status: 200, json: { ok: 1 } }]);
    await expect(api("/api/admin/trading/orders", { method: "POST", body: {} })).rejects.toMatchObject({ status: 429, code: "rate_limited" });
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test("still refused after the retries: a plain message, not 'Request failed (429)'", async () => {
    seq([{ status: 429 }]);
    await expect(api("/api/auth/status")).rejects.toThrow(/busy with many requests/);
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });

  test("one tab keeps only a few requests in flight; the rest wait their turn", async () => {
    Object.assign(apiTuning, { maxActive: 2 });
    let inFlight = 0;
    let most = 0;
    global.fetch = jest.fn(async () => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({}) };
    });
    await Promise.all(Array.from({ length: 7 }, (_, i) => api(`/api/x/${i}`)));
    expect(global.fetch).toHaveBeenCalledTimes(7);
    expect(most).toBe(2);
    Object.assign(apiTuning, { maxActive: was.maxActive });
  });
});

test("a session that ended answers 401: the app is told (to go back to the door); sign-in routes themselves do not trigger it", async () => {
  const { SIGNED_OUT_EVENT } = require("./api");
  const heard = [];
  const on = (e) => heard.push(e.detail.path);
  window.addEventListener(SIGNED_OUT_EVENT, on);
  global.fetch = jest.fn(async () => ({ ok: false, status: 401, headers: { get: () => "application/json" }, json: async () => ({ error: "unauthorized", message: "Sign in again." }) }));
  await expect(api("/api/admin/market/status")).rejects.toThrow("Sign in again.");
  await expect(api("/api/auth/email/login", { method: "POST", body: {} })).rejects.toThrow();
  expect(heard).toEqual(["/api/admin/market/status"]);
  window.removeEventListener(SIGNED_OUT_EVENT, on);
});

test("no request waits for ever: a read that never answers gives up with a plain message", async () => {
  const keep = apiTuning.readTimeoutMs;
  apiTuning.readTimeoutMs = 30;
  global.fetch = jest.fn(
    (_, init) =>
      new Promise((_, reject) => {
        init.signal.addEventListener("abort", () => {
          const e = new Error("aborted");
          e.name = "AbortError";
          reject(e);
        });
      })
  );
  await expect(api("/api/admin/slow")).rejects.toMatchObject({ code: "timeout", status: 504 });
  apiTuning.readTimeoutMs = keep;
});

test("a dropped connection is said in plain words, and a change that may have gone through is never called failed", async () => {
  global.fetch = jest.fn(async () => {
    throw new TypeError("Failed to fetch");
  });
  await expect(api("/api/admin/market/status")).rejects.toMatchObject({ code: "no_connection", message: expect.stringMatching(/No connection to the site/) });
  await expect(api("/api/admin/trading/orders", { method: "POST", body: {} })).rejects.toMatchObject({ message: expect.stringMatching(/may have gone through/) });
  expect(global.fetch).toHaveBeenCalledTimes(2); // neither is sent twice
});

describe("31 Dec 2026: fewer questions for one screen", () => {
  const J = (body) => ({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => body });
  test("two parts asking the same thing at once share one request; a change ends the sharing", async () => {
    let n = 0;
    global.fetch = jest.fn(async () => J({ n: (n += 1) }));
    const [a, b] = await Promise.all([api("/api/admin/market/same"), api("/api/admin/market/same")]);
    expect([a.n, b.n, n]).toEqual([1, 1, 1]);
    const before = api("/api/admin/market/same");
    const write = api("/api/admin/market/watchlist", { method: "PUT", body: {} });
    const after = api("/api/admin/market/same");
    expect((await before).n).not.toBe((await after).n);
    await write;
  });
  test("the reads named together are answered from one request; the ones that were not ready are asked for alone", async () => {
    const asked = [];
    global.fetch = jest.fn(async (u) => {
      asked.push(u);
      return J(u.startsWith("/api/admin/reads?") ? { reads: { "/api/admin/market/verdict/AB": { from: "together" } } } : { from: "alone" });
    });
    readTogether(["/api/admin/market/verdict/AB", "/api/admin/market/core/AB"]);
    const [v, c] = await Promise.all([api("/api/admin/market/verdict/AB"), api("/api/admin/market/core/AB")]);
    expect([v.from, c.from]).toEqual(["together", "alone"]);
    expect(asked).toEqual(["/api/admin/reads?p=%2Fapi%2Fadmin%2Fmarket%2Fverdict%2FAB&p=%2Fapi%2Fadmin%2Fmarket%2Fcore%2FAB", "/api/admin/market/core/AB"]);
    expect(peek("/api/admin/market/verdict/AB").from).toBe("together");
    expect((await api("/api/admin/market/verdict/AB")).from).toBe("together"); // the page being drawn asks twice in a moment
    const real = Date.now;
    Date.now = () => real() + 900;
    try {
      expect((await api("/api/admin/market/verdict/AB")).from).toBe("alone"); // the next read is a fresh one
    } finally {
      Date.now = real;
    }
  });
  test("when the one request fails, every read goes alone as before", async () => {
    global.fetch = jest.fn(async (u) => (u.startsWith("/api/admin/reads?") ? Promise.reject(new TypeError("Failed to fetch")) : J({ ok: 1 })));
    readTogether(["/api/admin/market/verdict/CD"]);
    expect(await api("/api/admin/market/verdict/CD")).toEqual({ ok: 1 });
  });
});
