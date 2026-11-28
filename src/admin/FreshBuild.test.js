import React from "react";
import { render, act } from "@testing-library/react";
import FreshBuild from "./FreshBuild";

let mockBuild = "100";
jest.mock("./api", () => ({ api: () => Promise.resolve({ build: mockBuild }) }));
const mockSnack = jest.fn();
jest.mock("./ux/snack", () => ({ snack: (...a) => mockSnack(...a) }));

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)));
const setVisible = (v) => Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v });

test("a page left open across a deploy: offers Reload while in view, reloads by itself when the tab comes back", async () => {
  setVisible("visible");
  const reload = jest.fn();
  render(<FreshBuild reload={reload} />);
  await flush();
  // the same build: nothing happens
  await act(async () => window.dispatchEvent(new Event("focus")));
  await flush();
  expect(mockSnack).not.toHaveBeenCalled();
  // a new build while you look at the page: a note with a Reload button, no reload by itself
  mockBuild = "200";
  await act(async () => window.dispatchEvent(new Event("focus")));
  await flush();
  expect(mockSnack).toHaveBeenCalledTimes(1);
  expect(mockSnack.mock.calls[0][1].actions[0].label).toBe("Reload");
  expect(reload).not.toHaveBeenCalled();
  // you switch away and come back: it reloads to the new version
  setVisible("hidden");
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  setVisible("visible");
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  expect(reload).toHaveBeenCalledTimes(1);
});
