import React from "react";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import GroupPicker, { useGroupChoice } from "./GroupPicker";

const CHOICES = [
  { id: "nifty100", name: "NIFTY 100", group: "Broad market indices", ready: true, default: true },
  { id: "nifty50", name: "NIFTY 50", group: "Broad market indices", ready: true },
  { id: "niftyit", name: "NIFTY IT", group: "Sectoral indices", ready: false },
];

test("the stock groups by kind; a group not ready yet says so; choosing the default sends an empty choice", () => {
  const seen = [];
  render(<GroupPicker choices={CHOICES} value="" onChange={(v) => seen.push(v)} id="g" />);
  const sel = screen.getByLabelText("Pick from");
  expect(sel.value).toBe("nifty100");
  expect([...sel.querySelectorAll("optgroup")].map((g) => g.label)).toEqual(["Broad market indices", "Sectoral indices"]);
  expect(screen.getByRole("option", { name: "NIFTY IT (ready this evening)" })).toBeTruthy();
  fireEvent.change(sel, { target: { value: "niftyit" } });
  fireEvent.change(sel, { target: { value: "nifty100" } });
  expect(seen).toEqual(["niftyit", ""]);
});

test("an unknown remembered group shows the default; no choices, no dropdown", () => {
  const { container, rerender } = render(<GroupPicker choices={CHOICES} value="gone" onChange={() => {}} id="g" />);
  expect(screen.getByLabelText("Pick from").value).toBe("nifty100");
  rerender(<GroupPicker choices={[]} value="" onChange={() => {}} id="g" />);
  expect(container.textContent).toBe("");
});

test("the choice is remembered on this device, one per list", () => {
  window.localStorage.removeItem("drishti.group.ten");
  const { result } = renderHook(() => useGroupChoice("ten"));
  expect(result.current[0]).toBe("");
  act(() => result.current[1]("niftybank"));
  expect(result.current[0]).toBe("niftybank");
  expect(window.localStorage.getItem("drishti.group.ten")).toBe("niftybank");
  expect(renderHook(() => useGroupChoice("ten")).result.current[0]).toBe("niftybank");
  expect(renderHook(() => useGroupChoice("daypicks")).result.current[0]).toBe("");
  window.localStorage.removeItem("drishti.group.ten");
});
