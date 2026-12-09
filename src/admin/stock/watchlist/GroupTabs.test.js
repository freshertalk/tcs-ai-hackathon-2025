import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import GroupTabs from "./GroupTabs";

// made-up groups: one of your own, two movers lists and many indices (as on the live site)
const IDX = ["NIFTY IT", "NIFTY 50", "NIFTY BANK", "NIFTY METAL", "NIFTY AUTO", "NIFTY PHARMA", "NIFTY REALTY", "NIFTY MEDIA", "NIFTY SMALLCAP 250"];
const GROUPS = [
  { id: "list:main", name: "Main", kind: "own", count: 13, active: true },
  { id: "movers:up", name: "Top Gainers", kind: "movers", count: 20 },
  ...IDX.map((n) => ({ id: n.toLowerCase().replace(/\s+/g, ""), name: n, kind: "index", index: n, count: 10 })),
];

const setup = (over = {}) => {
  const p = { groups: GROUPS, selected: "list:main", max: 30, onSelect: jest.fn(), onArrange: jest.fn(), onCreate: jest.fn(), ...over };
  render(<GroupTabs {...p} />);
  return p;
};

test("9 Dec 2026: the groups are one dropdown naming the group on show; a click on a row picks it and closes the list", () => {
  const p = setup();
  expect(screen.queryByRole("tab")).toBeNull();
  expect(screen.queryByRole("listbox")).toBeNull();
  const btn = screen.getByRole("button", { name: /^Watchlist group: Main\. 11 groups/ });
  expect(btn.textContent).toContain("13");
  fireEvent.click(btn);
  expect(btn.getAttribute("aria-expanded")).toBe("true");
  const opts = screen.getAllByRole("option");
  expect(opts).toHaveLength(11);
  expect(opts[0].getAttribute("aria-selected")).toBe("true");
  expect(opts[0].textContent).toContain("Your group · 13 stocks");
  expect(screen.getByText(/Drag ⠿ to move a group up or down/)).toBeTruthy();
  fireEvent.click(screen.getByRole("option", { name: /NIFTY METAL/ }));
  expect(p.onSelect).toHaveBeenCalledWith("niftymetal");
  expect(screen.queryByRole("listbox")).toBeNull();
});

test("a row moves up or down with Alt + arrows (the order is saved); the finder narrows the list and stops moving", () => {
  const p = setup();
  fireEvent.click(screen.getByRole("button", { name: /^Watchlist group/ }));
  fireEvent.keyDown(screen.getByRole("option", { name: /NIFTY IT/ }), { key: "ArrowUp", altKey: true });
  expect(p.onArrange).toHaveBeenCalledWith(["list:main", "niftyit", "movers:up", ...GROUPS.slice(3).map((g) => g.id)]);
  fireEvent.keyDown(screen.getByRole("option", { name: /Main/ }), { key: "ArrowDown", altKey: true });
  expect(p.onArrange).toHaveBeenLastCalledWith(["movers:up", "list:main", ...GROUPS.slice(2).map((g) => g.id)]);
  // "nifty" is understood: "bank" finds NIFTY BANK; Enter picks the first match
  fireEvent.change(screen.getByRole("searchbox", { name: "Find a group" }), { target: { value: "nifty ba" } });
  expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([expect.stringContaining("NIFTY BANK")]);
  expect(screen.getByText(/Clear the finder to change the order/)).toBeTruthy();
  p.onArrange.mockClear();
  fireEvent.keyDown(screen.getByRole("option", { name: /NIFTY BANK/ }), { key: "ArrowUp", altKey: true });
  expect(p.onArrange).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByRole("searchbox", { name: "Find a group" }), { key: "Enter" });
  expect(p.onSelect).toHaveBeenCalledWith("niftybank");
});

test("Escape or a press outside closes the list; the keyboard walks the rows and Enter picks", () => {
  const p = setup({ groups: GROUPS.slice(0, 5) });
  const btn = screen.getByRole("button", { name: /^Watchlist group/ });
  fireEvent.click(btn);
  const first = screen.getAllByRole("option")[0];
  expect(document.activeElement).toBe(first); // a short list: the keyboard starts on the chosen group
  fireEvent.keyDown(first, { key: "ArrowDown" });
  expect(document.activeElement.textContent).toContain("Top Gainers");
  fireEvent.keyDown(document.activeElement, { key: "Enter" });
  expect(p.onSelect).toHaveBeenCalledWith("movers:up");
  fireEvent.click(btn);
  fireEvent.keyDown(screen.getAllByRole("option")[1], { key: "Escape" });
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(document.activeElement).toBe(btn);
  fireEvent.click(btn);
  act(() => {
    fireEvent.pointerDown(document.body);
  });
  expect(screen.queryByRole("listbox")).toBeNull();
});
