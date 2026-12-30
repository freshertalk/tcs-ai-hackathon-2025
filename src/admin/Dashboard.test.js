import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { AuthContext } from "./auth";
import Dashboard from "./Dashboard";

jest.mock("./api", () => ({ api: () => Promise.resolve({}) }));
jest.mock("react-router-dom", () => {
  const { createElement } = require("react");
  return { Link: ({ to, children, ...rest }) => createElement("a", { href: to, ...rest }, children), useSearchParams: () => [new URLSearchParams(), () => {}] };
});

const page = (role) => (
  <AuthContext.Provider value={{ loading: false, user: { email: "someone@example.com", name: "Test Person", picture: "", role }, reload() {} }}>
    <div className="adm">
      <Dashboard />
    </div>
  </AuthContext.Provider>
);
const settle = () => act(async () => Promise.resolve());
beforeEach(() => window.localStorage.clear());

test("the dashboard opens straight away: no welcome picture, no sound, no private-access card", async () => {
  render(page("admin"));
  await settle();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText(/Namaste, Test/)).toBeTruthy();
  expect(screen.queryByText(/Personal Access/i)).toBeNull();
  expect(screen.queryByText("someone@example.com")).toBeNull();
});

test("the Stock Report is the main way in, with a direct link to each workspace", async () => {
  render(page("superadmin"));
  await settle();
  const main = screen.getByText("Open the terminal").closest("a");
  expect(main.getAttribute("href")).toBe("/vdesk/stock-report");
  expect(main.getAttribute("target")).toBe("_blank");
  // (the Customize card names the workspaces too: the LINK is the one in the Workspaces list)
  const linkOf = (text) => screen.getAllByText(text).map((el) => el.closest("a")).find(Boolean);
  expect(linkOf("Advisor").getAttribute("href")).toBe("/vdesk/stock-report?view=advisor");
  expect(linkOf("Positions").getAttribute("href")).toBe("/vdesk/stock-report?view=account");
});

test("an admin who is not the owner does not get the account workspaces", async () => {
  render(page("admin"));
  await settle();
  expect(screen.queryByText("Positions")).toBeNull();
  expect(screen.queryByText("Journal")).toBeNull();
  expect(screen.getAllByText("Advisor").some((el) => el.closest("a"))).toBe(true);
});

test("13 Dec 2026 · Social Media, TradeAI, Paper trading and the Market Academy are entries of the workspaces list, each in a new tab", async () => {
  render(page("admin"));
  await settle();
  const list = document.querySelector('[data-fold="workspaces"]');
  const entry = (name) => [...list.querySelectorAll("a.hm-tile")].find((a) => a.querySelector("b").textContent === name);
  expect([entry("Social Media").getAttribute("href"), entry("Social Media").getAttribute("target")]).toEqual(["/vdesk/social", "_blank"]);
  expect(entry("TradeAI").getAttribute("href")).toBe("/vdesk/tradeai");
  expect(entry("Paper trading").getAttribute("href")).toBe("/vdesk/stock-report?view=paper");
  expect(entry("Market Academy").getAttribute("href")).toBe("/vdesk/academy");
  // what each holds is still said (the chip shows the name; the line is its title)
  expect(entry("TradeAI").getAttribute("title")).toMatch(/give the desk a command/);
});

test("13 Dec 2026 · compact: one way in at the top, the Zerodha bar under it, and the duplicate sections are gone", async () => {
  render(page("superadmin"));
  await settle();
  const top = document.querySelector(".hm.hm--compact > .hm-top");
  expect([...top.querySelectorAll("a.hm-cta")].map((a) => a.textContent)).toEqual(["Open the terminal"]);
  // Zerodha, from here: the bar is the next thing under the greeting, above the tabs
  expect(top.nextElementSibling).toBe(screen.getByRole("region", { name: "Zerodha connection" }));
  // taken out, each because the page already says it elsewhere
  expect(screen.queryByLabelText("Status")).toBeNull();
  expect(screen.queryByText("Today at a glance")).toBeNull();
  expect(screen.queryByText("Open TradeAI")).toBeNull();
  expect(screen.queryByText("Open paper trading")).toBeNull();
  expect(screen.queryByText("Open Social Media")).toBeNull();
  expect(document.querySelector('[data-fold="zerodha"]')).toBeNull();
  expect(document.querySelector('[data-fold="today"]')).toBeNull();
  expect(document.querySelector('[data-fold="tools"]')).toBeNull();
});

test("13 Dec 2026 · what a trading day rarely opens starts folded, and opens on a press: Settings & system, Customize, Learning", async () => {
  render(page("superadmin"));
  await settle();
  for (const id of ["settings", "customize", "learning"]) {
    const fold = document.querySelector(`[data-fold="${id}"]`);
    expect([id, fold.classList.contains("is-closed"), fold.querySelector(".hm-fold__body").hidden]).toEqual([id, true, true]);
  }
  expect(screen.queryByRole("heading", { name: "Settings & system" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Settings & system: show this section" }));
  // the section's heading, and the same name in the row of tabs
  expect(screen.getByRole("heading", { name: "Settings & system" })).toBeTruthy();
  expect(JSON.parse(window.localStorage.getItem("vpt.home.fold"))).toEqual({ settings: false });
  // the workspaces stay open: they are the way to everything
  expect(document.querySelector('[data-fold="workspaces"]').classList.contains("is-closed")).toBe(false);
});

test("an admin who is not the owner gets no way to log the site's Zerodha in, and no Trading switch", async () => {
  render(page("admin"));
  await settle();
  const bar = screen.getByRole("region", { name: "Zerodha connection" });
  expect(bar.querySelector("a, button")).toBeNull();
  expect(bar.textContent).not.toMatch(/Trading (ON|OFF)|Log in to Kite/);
});

test("Personal holds the Kundali tile, in Hindi, and the Expenses tile, each opening in a new tab — for superadmins only", async () => {
  const { unmount } = render(page("superadmin"));
  await settle();
  expect(screen.getByRole("heading", { name: "Personal" })).toBeTruthy();
  const spend = screen.getByText("Expenses").closest("a");
  expect([spend.getAttribute("href"), spend.getAttribute("target"), spend.getAttribute("rel")]).toEqual(["/vdesk/expenses", "_blank", "noopener noreferrer"]);
  expect(spend.textContent).toMatch(/Track what you spend: by day, month, year and category/);
  const tile = screen.getByText("जन्म कुंडली").closest("a");
  expect(tile.getAttribute("href")).toBe("/vdesk/kundali");
  expect(tile.getAttribute("target")).toBe("_blank");
  expect(tile.getAttribute("rel")).toBe("noopener noreferrer");
  expect(tile.getAttribute("lang")).toBe("hi");
  expect(tile.textContent).toMatch(/लग्न, ग्रह, दशा, योग, शुभ रंग और उपाय/);
  // the three pages beside the Kundali: each its own tile, in Hindi, in a new tab
  for (const [name, href] of [["नामकरण", "/vdesk/naamkaran"], ["अंक ज्योतिष", "/vdesk/ank-jyotish"], ["नाम सुधार", "/vdesk/naam-sudhar"]]) {
    const a = screen.getByText(name).closest("a");
    expect([a.getAttribute("href"), a.getAttribute("target"), a.getAttribute("rel"), a.getAttribute("lang")]).toEqual([href, "_blank", "noopener noreferrer", "hi"]);
  }
  unmount();

  // an admin has no Personal block and no way in to either
  render(page("admin"));
  await settle();
  expect(screen.queryByRole("heading", { name: "Personal" })).toBeNull();
  expect(screen.queryByText("जन्म कुंडली")).toBeNull();
  expect(document.querySelector('a[href="/vdesk/kundali"]')).toBeNull();
  expect(document.querySelector('a[href="/vdesk/expenses"]')).toBeNull();
});

test("the page's sections are tabs under the header, and the owner's Personal things come last", async () => {
  render(page("superadmin"));
  await settle();
  const tabs = [...screen.getByRole("navigation", { name: "The sections of this page" }).querySelectorAll("button")].map((b) => b.textContent);
  // (13 Dec 2026: "Today" left with its section; "Ideas" is the three sections of picks, now one)
  // ("Overview" was the status row's tab: it left with the row)
  expect(tabs).toEqual(expect.arrayContaining(["Ideas", "Account", "Workspaces", "Settings & system", "Personal"]));
  expect(tabs).not.toContain("Today");
  expect(tabs).not.toContain("Overview");
  // 11 Dec 2026: "Trading now" (the session and the ways in) leads the live market, so its tab comes first
  expect(tabs[0]).toBe("Now");
  expect(tabs.indexOf("Ideas")).toBeGreaterThan(0);
  expect(tabs[tabs.length - 1]).toBe("Personal");
  const main = document.querySelector(".hm.hm--kite .hm-main");
  // the greeting, the ways in and the tabs are the top of the page; nothing is drawn above them
  expect(main.parentElement.firstElementChild.classList.contains("hm-top")).toBe(true);
  // each section sits under its own fold bar (home/Fold.jsx): the last one holds Personal
  const folds = main.querySelectorAll(":scope > .hm-fold");
  const lastFold = folds[folds.length - 1];
  expect(lastFold.querySelector("[aria-labelledby]").getAttribute("aria-labelledby")).toBe("hm-about-h");
  // and under it, at the very foot of the page, the owner's disclaimer (5 Dec 2026): always shown, never folded
  expect(lastFold.nextElementSibling).toBe(main.lastElementChild);
  expect(main.lastElementChild.classList.contains("hm-legal")).toBe(true);
});

test("the foot of /vdesk carries the owner's disclaimer, word for word, for every role", async () => {
  render(page("admin"));
  await settle();
  const box = screen.getByRole("complementary", { name: "Important information" });
  expect(box.textContent).toContain("DrishtiAI is a personal informational research platform and not for public use.");
  expect(box.textContent).toContain("is not registered with the Securities and Exchange Board of India (SEBI) or the Reserve Bank of India (RBI);");
  expect(box.textContent).toContain("it does not execute transactions, provide access to any exchange or trading venue, or hold client funds or assets.");
  expect(box.closest(".hm-fold")).toBeNull();
});

test("14 Dec 2026 · beside “Namaste” stands the signed-in person's photo — their initial when there is none, or when it will not load", async () => {
  const withPhoto = (picture) => (
    <AuthContext.Provider value={{ loading: false, user: { email: "someone@example.com", name: "Test Person", picture, role: "superadmin" }, reload() {} }}>
      <div className="adm">
        <Dashboard />
      </div>
    </AuthContext.Provider>
  );
  const { unmount } = render(withPhoto("https://example.org/photo.jpg"));
  await settle();
  const spot = document.querySelector(".hm-top .hm-me__photo");
  const img = spot.querySelector("img");
  expect([img.getAttribute("src"), img.getAttribute("alt"), img.getAttribute("referrerpolicy")]).toEqual(["https://example.org/photo.jpg", "", "no-referrer"]);
  // the logo is no longer in the greeting card (it stays in the page's header)
  expect(spot.closest(".hm-top").querySelector("svg.hm-me__art, img.hm-me__art")).toBeNull();
  fireEvent.error(img);
  expect(spot.querySelector("img")).toBeNull();
  expect(spot.textContent).toBe("T");
  unmount();

  render(withPhoto(""));
  await settle();
  expect(document.querySelector(".hm-top .hm-me__photo").textContent).toBe("T");
});

test("28 Dec 2026: the site's Google and AI pages are offered only to those whose pages they are", async () => {
  const { unmount } = render(page("admin"));
  await settle();
  const links = () => [...document.querySelectorAll("a")].map((a) => a.getAttribute("href"));
  expect(links()).not.toContain("/vdesk/ai");
  expect(links()).not.toContain("/vdesk/google");
  unmount();
  render(page("superadmin"));
  await settle();
  expect(links()).toContain("/vdesk/ai");
  expect(links()).toContain("/vdesk/google");
});
