import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import Ideas, { startTab } from "./Ideas";
import Fold from "./Fold";

// 13 Dec 2026: the three sections of /vdesk that each list stocks to look at are one, "Ideas for today", with a tab each.
const at = (hm) => Date.parse(`2026-12-11T${hm}:00+05:30`);
const TABS = [
  { id: "picks", label: "Stocks of the Day", node: <p>the day's picks</p> },
  { id: "ten", label: "Ten at 8 AM", node: <p>the morning's ten</p> },
  { id: "brief", label: "AI briefing", node: <p>the briefing</p> },
];

beforeEach(() => window.localStorage.clear());

test("it starts on the morning's ten before the open, on the day's picks after it — and on your last choice once you made one", () => {
  const ids = TABS.map((t) => t.id);
  expect(startTab(ids, at("08:20"))).toBe("ten");
  expect(startTab(ids, at("09:15"))).toBe("picks");
  expect(startTab(ids, at("14:05"))).toBe("picks");
  // a tab that is not there (switched off under Customize) is never the start
  expect(startTab(["brief"], at("08:20"))).toBe("brief");
  window.localStorage.setItem("vpt.home.ideas", "brief");
  expect(startTab(ids, at("08:20"))).toBe("brief");
  window.localStorage.setItem("vpt.home.ideas", "gone");
  expect(startTab(ids, at("08:20"))).toBe("ten");
  expect(startTab([], at("08:20"))).toBe("");
});

test("every panel stays mounted (so it is up to date when pressed); one shows; the choice is kept on this device", () => {
  render(<Ideas tabs={TABS} now={at("11:00")} />);
  const list = screen.getByRole("tablist", { name: "Today’s ideas" });
  const tab = (name) => within(list).getByRole("tab", { name });
  expect(tab("Stocks of the Day").getAttribute("aria-selected")).toBe("true");
  expect(screen.getByText("the day's picks").closest("[role=tabpanel]").hidden).toBe(false);
  // mounted, but not shown
  expect(screen.getByText("the morning's ten").closest("[role=tabpanel]").hidden).toBe(true);
  fireEvent.click(tab("AI briefing"));
  expect(screen.getByText("the briefing").closest("[role=tabpanel]").hidden).toBe(false);
  expect(screen.getByText("the day's picks").closest("[role=tabpanel]").hidden).toBe(true);
  expect(window.localStorage.getItem("vpt.home.ideas")).toBe("brief");
  // the arrow keys move along the tabs, round the ends
  fireEvent.keyDown(tab("AI briefing"), { key: "ArrowRight" });
  expect(tab("Stocks of the Day").getAttribute("aria-selected")).toBe("true");
  expect(document.activeElement).toBe(tab("Stocks of the Day"));
  fireEvent.keyDown(tab("Stocks of the Day"), { key: "ArrowLeft" });
  expect(tab("AI briefing").getAttribute("aria-selected")).toBe("true");
});

test("one panel needs no tabs; none draws nothing", () => {
  const { container, rerender } = render(<Ideas tabs={[TABS[0]]} now={at("11:00")} />);
  expect(screen.queryByRole("tablist")).toBeNull();
  expect(screen.getByText("the day's picks")).toBeTruthy();
  rerender(<Ideas tabs={[]} now={at("11:00")} />);
  expect(container.firstChild).toBeNull();
});

test("a section that starts folded: closed until pressed, and only a choice that differs from its start is kept", () => {
  render(
    <>
      <Fold id="rare" title="Rarely opened" note="what is inside" startClosed>
        <p>the rare section</p>
      </Fold>
      <Fold id="usual" title="Usually open">
        <p>the usual section</p>
      </Fold>
    </>
  );
  const rare = document.querySelector('[data-fold="rare"]');
  expect([rare.classList.contains("is-closed"), rare.querySelector(".hm-fold__body").hidden]).toEqual([true, true]);
  expect(rare.textContent).toMatch(/Rarely opened.*what is inside.*Show/);
  // still mounted: a jump to it, or a press, shows what it already holds
  expect(screen.getByText("the rare section")).toBeTruthy();
  expect(window.localStorage.getItem("vpt.home.fold")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Rarely opened: show this section" }));
  expect(rare.classList.contains("is-closed")).toBe(false);
  expect(JSON.parse(window.localStorage.getItem("vpt.home.fold"))).toEqual({ rare: false });
  // folded again = its own start: nothing is left saved for it
  fireEvent.click(screen.getByRole("button", { name: "Rarely opened: hide this section" }));
  expect(JSON.parse(window.localStorage.getItem("vpt.home.fold"))).toEqual({});
  // a section that starts open works as before
  fireEvent.click(screen.getByRole("button", { name: "Usually open: hide this section" }));
  expect(JSON.parse(window.localStorage.getItem("vpt.home.fold"))).toEqual({ usual: true });
});
