import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ZerodhaBar, { HOME_LOGIN, ownWords, siteWords } from "./ZerodhaBar";

// 13 Dec 2026 (the owner: "connecting with Zerodha account should be from here itself on top"): the bar under the greeting
// of /vdesk says whether Zerodha is connected and carries the button that connects it. The server is not here: every
// answer below is made up, and no order is ever sent from this bar.
const mockApi = jest.fn();
const mockSnack = jest.fn();
let mockUser = { role: "superadmin", email: "owner@example.com" };
let mockSearch = "";
const mockSetParams = jest.fn();
jest.mock("react-router-dom", () => ({ useSearchParams: () => [new URLSearchParams(mockSearch), mockSetParams] }));
jest.mock("../api", () => ({ api: (...a) => mockApi(...a) }));
jest.mock("../visible", () => ({ everyVisible: () => () => {} }));
jest.mock("../auth", () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock("../ux/snack", () => ({ snack: (...a) => mockSnack(...a) }));
jest.mock("../ZerodhaAccounts", () => ({ jump }) => <p>the accounts card{jump === false ? " (in the dialog)" : ""}</p>);

const KEYED = { mode: "none", demo: false, kite: { configured: true, connected: false, redirectUrl: "https://example.org/api/admin/market/kite/callback" } };
const BARE = { mode: "none", demo: false, kite: { configured: false, connected: false, redirectUrl: "https://example.org/api/admin/market/kite/callback" } };
const LIVE = { mode: "kite", demo: false, kite: { configured: true, connected: true, user: "Sample Person", expiresAt: "2026-12-12T00:30:00.000Z" } };

/** Draw the bar for a role, with made-up answers by address. */
const show = async ({ role = "superadmin", status = KEYED, trading = { enabled: false }, me = { allowed: false }, search = "", props = {} } = {}) => {
  mockUser = { role, email: "someone@example.com", owner: role === "superadmin" };
  mockSearch = search;
  mockApi.mockImplementation((url) => {
    if (url === "/api/admin/market/status") return Promise.resolve(status);
    if (url === "/api/admin/trading/status") return Promise.resolve(trading);
    if (url === "/api/admin/accounts/me") return Promise.resolve(me);
    return Promise.resolve({});
  });
  const view = render(
    <div className="adm">
      <ZerodhaBar {...props} />
    </div>
  );
  await act(async () => Promise.resolve());
  await act(async () => Promise.resolve());
  return view;
};
const bar = () => screen.getByRole("region", { name: "Zerodha connection" });
const asked = () => mockApi.mock.calls.map(([u]) => u);

beforeEach(() => {
  mockApi.mockReset();
  mockSnack.mockReset();
  mockSetParams.mockReset();
});

test("the words for each state of the connection", () => {
  expect(siteWords(null).tone).toBe("wait");
  expect(siteWords(LIVE)).toMatchObject({ tone: "on", head: "Connected · Sample Person" });
  expect(siteWords(LIVE).sub).toMatch(/until Sat, 6:00 am/i);
  expect(siteWords(KEYED)).toMatchObject({ tone: "off", head: "Not logged in today" });
  expect(siteWords(BARE)).toMatchObject({ tone: "off", head: "Not set up" });
  expect(siteWords({ mode: "demo", kite: { configured: true } })).toMatchObject({ tone: "demo", head: "Demo data" });
  expect(ownWords({ connected: true, user: "ZZ9001" })).toMatchObject({ tone: "on", head: "Connected · ZZ9001" });
  expect(ownWords({ configured: true })).toMatchObject({ head: "Not logged in today" });
  expect(ownWords({})).toMatchObject({ head: "No key yet" });
});

test("a superadmin, key saved but not logged in today: one press logs in to Kite and comes back to THIS page", async () => {
  await show();
  expect(bar().textContent).toMatch(/Zerodha.*Not logged in today/);
  const login = within(bar()).getByRole("link", { name: "Log in to Kite" });
  expect(HOME_LOGIN).toBe("/api/admin/market/kite/login?from=home");
  expect(login.getAttribute("href")).toBe(HOME_LOGIN);
  // the Trading switch as it stands: read here, changed on Positions (which it opens) — never from this bar
  const chip = within(bar()).getByRole("link", { name: /Trading OFF/ });
  expect([chip.getAttribute("href"), chip.getAttribute("target")]).toEqual(["/vdesk/stock-report?view=account", "_blank"]);
  expect(within(bar()).getByRole("button", { name: "Setup" })).toBeTruthy();
  expect(within(bar()).getByRole("button", { name: "People’s accounts" })).toBeTruthy();
  // it reads; it posts nothing
  expect(mockApi.mock.calls.every(([, o]) => !o)).toBe(true);
  expect(asked()).toEqual(expect.arrayContaining(["/api/admin/market/status", "/api/admin/trading/status"]));
  expect(asked()).not.toContain("/api/admin/accounts/me");
});

test("no key saved yet: “Connect Zerodha” opens the connection dialog on its setup, at the private area's root", async () => {
  const { container } = await show({ status: BARE });
  expect(bar().textContent).toMatch(/Not set up/);
  expect(within(bar()).queryByRole("link", { name: "Log in to Kite" })).toBeNull();
  fireEvent.click(within(bar()).getByRole("button", { name: "Connect Zerodha" }));
  const dlg = screen.getByRole("dialog", { name: /Market data connection/ });
  expect(dlg.closest(".tr-modal").parentElement).toBe(container.querySelector(".adm"));
  // the key and the secret are typed here, once; Zerodha's password never is
  expect(within(dlg).getByLabelText(/API key/i)).toBeTruthy();
  expect(within(dlg).getByLabelText(/API secret/i)).toBeTruthy();
  expect(dlg.querySelector('input[type="password"][name*="pass" i]')).toBeNull();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("the dialog's own “Log in to Kite” also returns to this page", async () => {
  await show();
  fireEvent.click(within(bar()).getByRole("button", { name: "Setup" }));
  const dlg = screen.getByRole("dialog", { name: /Market data connection/ });
  expect(within(dlg).getByRole("link", { name: /Log in to Kite/ }).getAttribute("href")).toBe(HOME_LOGIN);
});

test("connected: who and until when, and no login button; the Trading switch is left out while Trading now shows it", async () => {
  const first = await show({ status: LIVE, trading: { enabled: true } });
  expect(bar().className).toMatch(/is-on/);
  expect(bar().textContent).toMatch(/Connected · Sample Person/);
  expect(within(bar()).queryByRole("link", { name: "Log in to Kite" })).toBeNull();
  expect(within(bar()).getByRole("link", { name: /Trading ON/ })).toBeTruthy();
  expect(within(bar()).getByRole("button", { name: "Details" })).toBeTruthy();
  first.unmount();
  await show({ status: LIVE, trading: { enabled: true }, props: { tradingShown: true } });
  expect(within(bar()).queryByRole("link", { name: /Trading/ })).toBeNull();
});

test("…but not connected, Trading now has no such tile, so the bar says it", async () => {
  await show({ status: KEYED, trading: { enabled: true }, props: { tradingShown: true } });
  expect(within(bar()).getByRole("link", { name: /Trading ON/ })).toBeTruthy();
});

test("the login comes back as ?kite=connected: a short note, and the address is cleaned", async () => {
  await show({ status: LIVE, search: "?kite=connected" });
  expect(mockSnack).toHaveBeenCalledWith("Zerodha is connected until 6 AM tomorrow.", expect.objectContaining({ tone: "ok" }));
  const next = mockSetParams.mock.calls[0][0];
  expect([next.has("kite"), mockSetParams.mock.calls[0][1]]).toEqual([false, { replace: true }]);
  expect(within(bar()).queryByRole("alert")).toBeNull();
});

test("…or as ?kite=error: the reason is said in the bar, with the login button still there", async () => {
  await show({ search: "?kite=error&reason=Zerodha+did+not+return+a+login+token." });
  expect(within(bar()).getByRole("alert").textContent).toBe("Zerodha did not return a login token.");
  expect(within(bar()).getByRole("link", { name: "Log in to Kite" })).toBeTruthy();
  expect(mockSnack).not.toHaveBeenCalled();
  const next = mockSetParams.mock.calls[0][0];
  expect([next.has("kite"), next.has("reason")]).toEqual([false, false]);
});

test("“People’s accounts” opens the accounts card in a dialog; Escape closes it and the button has the focus again", async () => {
  await show();
  const btn = within(bar()).getByRole("button", { name: "People’s accounts" });
  fireEvent.click(btn);
  const dlg = screen.getByRole("dialog", { name: "People’s own Zerodha accounts" });
  expect(dlg.textContent).toMatch(/the accounts card \(in the dialog\)/);
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(btn);
});

test("a member whose own account is switched on: THEIR login, never the site's", async () => {
  await show({ role: "admin", me: { allowed: true, configured: true, connected: false } });
  expect(bar().textContent).toMatch(/Your Zerodha.*Not logged in today/);
  expect(within(bar()).getByRole("link", { name: "Log in to Kite" }).getAttribute("href")).toBe("/api/admin/accounts/kite/login");
  expect(within(bar()).getByRole("button", { name: "Manage" })).toBeTruthy();
  expect(within(bar()).queryByRole("button", { name: "People’s accounts" })).toBeNull();
  expect(within(bar()).queryByRole("button", { name: /Setup|Details/ })).toBeNull();
  expect(asked()).not.toContain("/api/admin/trading/status");
});

test("…with no key yet, “Connect Zerodha” opens their own account's card; connected, it says who", async () => {
  const first = await show({ role: "admin", me: { allowed: true, configured: false } });
  fireEvent.click(within(bar()).getByRole("button", { name: "Connect Zerodha" }));
  expect(screen.getByRole("dialog", { name: "Your Zerodha account" })).toBeTruthy();
  first.unmount();
  await show({ role: "admin", me: { allowed: true, configured: true, connected: true, user: "ZZ9001", expiresAt: "2026-12-12T00:30:00.000Z" }, search: "?account=connected" });
  expect(bar().textContent).toMatch(/Connected · ZZ9001/);
  expect(within(bar()).queryByRole("link", { name: "Log in to Kite" })).toBeNull();
  expect(mockSnack).toHaveBeenCalledWith("Your Zerodha account is connected until 6 AM tomorrow.", expect.objectContaining({ tone: "ok" }));
});

test("anyone else: whether the site's live prices are on, in words — nothing to press", async () => {
  const first = await show({ role: "admin", status: KEYED });
  expect(bar().textContent).toMatch(/Live prices not connected/);
  expect(bar().querySelector("a, button")).toBeNull();
  first.unmount();
  await show({ role: "admin", status: LIVE });
  await waitFor(() => expect(bar().textContent).toMatch(/Live prices connected/));
  // the owner's Kite name is theirs: a member is not shown it
  expect(bar().textContent).not.toMatch(/Sample Person/);
  expect(bar().querySelector("a, button")).toBeNull();
});
