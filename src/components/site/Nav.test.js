// The navbar's way into the private area (28 Dec 2026): one plain link in the bar, and one in the phone menu.
import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import Nav from "./Nav";
import { NAV_CONTACTS } from "./ContactIcons";

beforeEach(() => {
  window.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
});

it("has a Login that is a real address, in the bar and in the menu", () => {
  render(<Nav links={[{ id: "about", label: "About" }]} contacts={NAV_CONTACTS} loginHref="/vdesk" />);
  expect(screen.getByRole("link", { name: "Login to the private area" }).getAttribute("href")).toBe("/vdesk");
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  expect(screen.getByRole("link", { name: "Login" }).getAttribute("href")).toBe("/vdesk");
});

it("shows no Login where the page names no address", () => {
  render(<Nav links={[]} />);
  expect(screen.queryByRole("link", { name: /Login/ })).toBeNull();
});

it("the bar at the bottom of a phone: each tab is a real link to its section, and the first is lit at the top of the page", () => {
  const links = [{ id: "top", label: "Home" }, { id: "about", label: "About" }, { id: "projects", label: "Projects" }];
  const tabs = [{ id: "top", label: "Home", icon: null }, { id: "projects", label: "Projects", icon: null }];
  render(<Nav links={links} tabs={tabs} />);
  const bar = screen.getByRole("navigation", { name: "Sections" });
  expect([...bar.querySelectorAll("a")].map((a) => [a.getAttribute("href"), a.getAttribute("aria-current")])).toEqual([["#top", "true"], ["#projects", null]]);
});

it("has no such bar where the page names no tabs", () => {
  render(<Nav links={[]} />);
  expect(screen.queryByRole("navigation", { name: "Sections" })).toBeNull();
});
