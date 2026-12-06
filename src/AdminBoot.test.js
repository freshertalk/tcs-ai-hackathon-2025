// The private area's first screen (6 Dec 2026, speed v1): a loading screen instead of a blank page, and an error screen
// with "Try again" when its script cannot arrive or it fails while running.
import React from "react";
import { render, screen } from "@testing-library/react";
import { AdminBoot, BootBoundary, bootHtml } from "./AdminBoot";

let consoleError;
beforeEach(() => {
  consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
  window.localStorage.removeItem("vpt.desk.theme");
});
afterEach(() => consoleError.mockRestore());

const Throws = ({ error }) => {
  throw error;
};

test("the page's own HTML carries the loading screen: the name, Loading…, the slow-line note, no script", () => {
  const html = bootHtml();
  expect(html).toContain("DrishtiAI");
  expect(html).toContain("Loading…");
  expect(html).toContain("connection looks slow");
  expect(html).not.toMatch(/<script/i);
  expect(html).toContain('<style id="vd-boot-css">');
});

test("while the script arrives: the same loading screen, in the person's saved theme", () => {
  window.localStorage.setItem("vpt.desk.theme", "light");
  const { container } = render(<AdminBoot />);
  expect(screen.getByRole("status").textContent).toContain("Loading…");
  expect(container.querySelector(".vd-boot").getAttribute("data-desk")).toBe("light");
});

test("a script that could not arrive: said plainly, nothing changed, Try again", () => {
  const err = new Error("Loading chunk 874 failed.\n(timeout: https://vinaytiwari.org/static/js/874.js)");
  err.name = "ChunkLoadError";
  render(
    <BootBoundary>
      <Throws error={err} />
    </BootBoundary>
  );
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toContain("could not finish downloading");
  expect(alert.textContent).toContain("no order was sent");
  expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
});

test("any other failure: the page says what went wrong instead of going blank", () => {
  render(
    <BootBoundary>
      <Throws error={new TypeError("x is undefined")} />
    </BootBoundary>
  );
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toContain("Something went wrong");
  expect(alert.textContent).toContain("x is undefined");
});
