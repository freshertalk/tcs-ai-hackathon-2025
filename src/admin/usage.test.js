// Page and tab opens (phase 4, 4 Dec 2026): admins and superadmins only, the same open twice in 2 s counted once.
import { countOpen, setUsageRole } from "./usage";

let calls;
beforeEach(() => {
  calls = [];
  global.fetch = jest.fn((url, opts) => {
    calls.push([url, JSON.parse(opts.body)]);
    return Promise.resolve({ ok: true });
  });
});
afterEach(() => {
  delete global.fetch;
  setUsageRole("");
});

test("a member or a signed-out visitor sends nothing", () => {
  setUsageRole("member");
  countOpen("/vdesk/desk");
  setUsageRole("");
  countOpen("/vdesk/journal");
  expect(calls).toEqual([]);
});

test("an admin's opens go to this server only, a repeat within 2 s is counted once", () => {
  setUsageRole("admin");
  countOpen("/vdesk/research", "daypicks");
  countOpen("/vdesk/research", "daypicks");
  countOpen("/vdesk/research", "dossier");
  expect(calls).toEqual([
    ["/api/admin/usage/open", { page: "/vdesk/research", tab: "daypicks" }],
    ["/api/admin/usage/open", { page: "/vdesk/research", tab: "dossier" }],
  ]);
});

test("a failed count is silent", () => {
  setUsageRole("superadmin");
  global.fetch = jest.fn(() => Promise.reject(new Error("offline")));
  expect(() => countOpen("/vdesk/x")).not.toThrow();
});
