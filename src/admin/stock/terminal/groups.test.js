import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { entriesOf, pageOf } from "./groups";
import { WorkspaceTabs } from "./TopBar";
import BottomNav from "./BottomNav";

jest.mock("react-router-dom", () => ({ Link: () => null, useSearchParams: () => [new URLSearchParams(), () => {}], useLocation: () => ({ pathname: "/" }), useNavigate: () => () => {} }));
let mockRoomy = true;
jest.mock("./useMedia", () => ({ useMedia: () => mockRoomy }));

const V = (id, group, label = id) => ({ id, group, label, tip: `${label}.` });
const VIEWS = [V("watchlist", "Trade"), V("analyzer", "Trade", "Desk"), V("account", "Trade"), V("now", "Trade"), V("setup", "Prepare"), V("research", "Prepare"), V("journal", "Review"), V("debrief", "Review"), V("indices", "Prepare")];
beforeEach(() => {
  window.localStorage.clear();
  mockRoomy = true;
});

test("six entries from all the workspaces, wherever a group's pages stand; a group with one page left is that page", () => {
  expect(entriesOf(VIEWS).map((e) => e.label)).toEqual(["watchlist", "Desk", "account", "now", "Prepare", "Review"]);
  expect(entriesOf(VIEWS)[4].views.map((v) => v.id)).toEqual(["setup", "research", "indices"]);
  expect(entriesOf(VIEWS.filter((v) => v.id !== "debrief"))[5]).toMatchObject({ id: "journal", label: "journal" });
});

test("a group opens on the page used last, and its pages follow in the row with their own keys", () => {
  const onView = jest.fn();
  const { rerender } = render(<WorkspaceTabs views={VIEWS} view="analyzer" onView={onView} />);
  const names = () => screen.getAllByRole("tab").map((x) => x.firstChild.textContent);
  expect(names()).toEqual(["watchlist", "Desk", "account", "now", "Prepare", "Review"]);
  fireEvent.click(screen.getByRole("tab", { name: "Prepare" }));
  expect(onView).toHaveBeenLastCalledWith("setup");
  rerender(<WorkspaceTabs views={VIEWS} view="research" onView={onView} />);
  expect(names()).toEqual(["watchlist", "Desk", "account", "now", "Prepare", "Review", "setup", "research", "indices"]);
  expect(screen.getByRole("tab", { selected: true }).textContent).toBe("research6"); // the key is its place among all of them
  rerender(<WorkspaceTabs views={VIEWS} view="analyzer" onView={onView} />);
  fireEvent.click(screen.getByRole("tab", { name: "Prepare" }));
  expect(onView).toHaveBeenLastCalledWith("research");
  window.localStorage.setItem("vpt.terminal.group", "not json");
  expect(pageOf(entriesOf(VIEWS)[4])).toBe("setup");
});

test("a tablet's bar has the six and a group opens its own pages; a phone keeps four and the rest under More", () => {
  const onView = jest.fn();
  const { rerender } = render(<BottomNav views={VIEWS} view="analyzer" onView={onView} />);
  const bar = () => within(screen.getByRole("navigation", { name: "Workspaces" })).getAllByRole("button").map((b) => b.textContent);
  expect(bar()).toEqual(["watchlist", "Desk", "account", "now", "Prepare", "Review", "More"]);
  fireEvent.click(screen.getByRole("button", { name: "Review" }));
  const sheet = screen.getByRole("dialog", { name: "Review" });
  expect(within(sheet).queryByRole("button", { name: "setup" })).toBeNull();
  fireEvent.click(within(sheet).getByRole("button", { name: "debrief" }));
  expect(onView).toHaveBeenLastCalledWith("debrief");
  expect(screen.queryByRole("dialog")).toBeNull();
  mockRoomy = false;
  rerender(<BottomNav views={VIEWS} view="journal" onView={onView} />);
  expect(bar()).toEqual(["watchlist", "Desk", "account", "now", "More"]);
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  expect(within(screen.getByRole("dialog", { name: "More" })).getAllByRole("heading").map((h) => h.textContent)).toEqual(["Prepare", "Review"]);
});
