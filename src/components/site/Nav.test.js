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
