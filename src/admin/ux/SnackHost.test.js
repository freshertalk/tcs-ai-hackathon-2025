import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import SnackHost from "./SnackHost";
import { closeSnack, snack } from "./snack";

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test("notes stack (three on screen), renew instead of repeating, leave by themselves, hold while hovered, and carry one action", () => {
  render(<SnackHost />);
  act(() => snack("Saved.", { tone: "ok" }));
  expect(screen.getByRole("status").textContent).toMatch(/Saved\./);
  act(() => snack("Saved.", { tone: "ok" }));
  expect(screen.getAllByRole("status")).toHaveLength(1);
  expect(screen.getByText(/×2/)).toBeTruthy();
  const undo = jest.fn();
  act(() => snack("Order proposal dismissed.", { action: { label: "Undo", onClick: undo } }));
  act(() => snack("Could not reach Zerodha.", { tone: "error" }));
  act(() => snack("Fourth note."));
  expect(screen.getByRole("alert").textContent).toMatch(/Could not reach Zerodha/);
  expect(screen.getByText("1 more waiting")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(undo).toHaveBeenCalled();
  act(() => jest.advanceTimersByTime(300));
  expect(screen.queryByText("Order proposal dismissed.")).toBeNull();
  expect(screen.getByText("Fourth note.")).toBeTruthy();
  // hovering holds a note; leaving lets its clock run again
  const fourth = screen.getByText("Fourth note.").closest(".ux-snack");
  fireEvent.mouseEnter(fourth);
  act(() => jest.advanceTimersByTime(60000));
  expect(screen.getByText("Fourth note.")).toBeTruthy();
  fireEvent.mouseLeave(fourth);
  act(() => jest.advanceTimersByTime(29000));
  expect(screen.getByText("Fourth note.")).toBeTruthy(); // 30 seconds by default
  act(() => jest.advanceTimersByTime(2000));
  expect(screen.queryByText("Fourth note.")).toBeNull();
  expect(screen.queryByText(/Saved\./)).toBeNull();
});

test("going offline is said until the connection is back; a keyed note can be closed from anywhere", () => {
  render(<SnackHost />);
  act(() => {
    window.dispatchEvent(new Event("offline"));
  });
  expect(screen.getByText(/You are offline/)).toBeTruthy();
  act(() => jest.advanceTimersByTime(60000));
  expect(screen.getByText(/You are offline/)).toBeTruthy();
  act(() => {
    window.dispatchEvent(new Event("online"));
  });
  expect(screen.queryByText(/You are offline/)).toBeNull();
  expect(screen.getByText(/Back online/)).toBeTruthy();
  act(() => snack("Working…", { key: "job", ms: 0 }));
  act(() => closeSnack("job"));
  expect(screen.queryByText("Working…")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Close this note" }));
  act(() => jest.advanceTimersByTime(300));
  expect(screen.queryByText(/Back online/)).toBeNull();
});

test("Clear all (8 Dec 2026): one button closes every note at once, the waiting ones too, and each note's onClose is told once", () => {
  render(<SnackHost />);
  act(() => snack("Only one note."));
  // a single note has its own ×: no Clear all yet
  expect(screen.queryByRole("button", { name: /Clear all/ })).toBeNull();
  const told = [];
  act(() => snack("TECHM was +₹942, now −₹318.", { title: "TECHM is giving back its gain", tone: "warn", ms: 0, key: "a", onClose: () => told.push("a") }));
  act(() => snack("The day is locked.", { title: "Paper · TECHM: opened on a locked day", tone: "error", ms: 0, key: "b", onClose: () => told.push("b") }));
  act(() => snack("Fourth, waiting.", { key: "c", onClose: () => told.push("c") }));
  expect(screen.getByText("1 more waiting")).toBeTruthy();
  const clear = screen.getByRole("button", { name: "Clear all 4 notifications" });
  expect(clear.textContent).toMatch(/Clear all/);
  fireEvent.click(clear);
  // they fade out together, then leave
  expect(document.querySelectorAll(".ux-snack.is-leaving")).toHaveLength(3);
  act(() => jest.advanceTimersByTime(300));
  expect(document.querySelectorAll(".ux-snack")).toHaveLength(0);
  expect(screen.queryByText("1 more waiting")).toBeNull();
  expect(screen.queryByRole("button", { name: /Clear all/ })).toBeNull();
  // newest first, each once (told on the next tick, after the render)
  act(() => jest.advanceTimersByTime(10));
  expect(told).toEqual(["c", "b", "a"]);
  // a note raised after the clear shows as usual
  act(() => snack("After the clear."));
  expect(screen.getByText("After the clear.")).toBeTruthy();
});

test("28 Dec 2026: a note said again gets its full time again", () => {
  render(<SnackHost />);
  act(() => snack("Not saved.", { ms: 10000 }));
  act(() => jest.advanceTimersByTime(8000));
  act(() => snack("Not saved.", { ms: 10000 }));
  act(() => jest.advanceTimersByTime(8000));
  expect(screen.getByText(/Not saved\./)).toBeTruthy();
  act(() => jest.advanceTimersByTime(3000));
  expect(screen.queryByText(/Not saved\./)).toBeNull();
});

test("28 Dec 2026: a critical alert is not written over by the plainer note of the same event; closing by key can tell its owner; a plain “Saved.” leaves early", () => {
  jest.useFakeTimers();
  render(<SnackHost />);
  const words = () => [...document.querySelectorAll(".ux-snack__text")].map((x) => x.textContent);
  const onClose = jest.fn();
  act(() => snack("SELL 5 TCS (order 77)", { title: "Order sent", key: "order:77", tone: "ok" }));
  act(() => snack("SELL 5 TCS filled, stop order", { title: "Stop-loss hit", key: "order:77", tone: "error", ms: 0, top: true, onClose }));
  act(() => snack("SELL 5 TCS", { title: "Filled", key: "order:77", tone: "ok" }));
  expect(words()).toEqual(["SELL 5 TCS filled, stop order"]);
  act(() => closeSnack("order:77", { tell: true }));
  act(() => jest.advanceTimersByTime(10));
  expect(words()).toEqual([]);
  expect(onClose).toHaveBeenCalledTimes(1);
  act(() => snack("Saved.", { tone: "ok" }));
  act(() => snack("BUY 5 TCS", { tone: "ok", title: "Filled" }));
  act(() => jest.advanceTimersByTime(6500));
  act(() => jest.advanceTimersByTime(500));
  expect(words()).toEqual(["BUY 5 TCS"]);
  jest.useRealTimers();
});
