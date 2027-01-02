// The Desk on a phone: one part at a time; on a wider screen everything, as before.
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { DeskPart, DeskPartsBar, DeskPartsProvider } from "./DeskParts";
import * as media from "../terminal/useMedia";

const Desk = () => (
  <DeskPartsProvider>
    <DeskPartsBar />
    <DeskPart id="plan">
      <p>the plan</p>
    </DeskPart>
    <DeskPart id="data">
      <p>the figures</p>
    </DeskPart>
  </DeskPartsProvider>
);

beforeEach(() => window.sessionStorage.clear());
afterEach(() => jest.restoreAllMocks());

test("a wide screen has no row of parts and shows everything", () => {
  jest.spyOn(media, "useMedia").mockReturnValue(false);
  const { container } = render(<Desk />);
  expect(screen.queryByRole("tablist")).toBeNull();
  expect(container.innerHTML).toBe("<p>the plan</p><p>the figures</p>");
});

test("on a wide screen what stands under the day's figures is one part at a time, and a hidden one is not made", () => {
  jest.spyOn(media, "useMedia").mockReturnValue(false);
  render(
    <DeskPartsProvider>
      <DeskPartsBar />
      <DeskPart id="data">
        <p>the figures</p>
      </DeskPart>
      <DeskPartsBar low />
      <DeskPart id="levels">
        <p>the verdict</p>
      </DeskPart>
      <DeskPart id="long">
        <p>the slower horizons</p>
      </DeskPart>
    </DeskPartsProvider>
  );
  expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Verdict", "AI", "Technicals", "Swing & long term"]);
  expect(screen.getByText("the verdict")).toBeTruthy();
  expect(screen.queryByText("the slower horizons")).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "Swing & long term" }));
  expect(screen.getByText("the slower horizons").closest("[data-part]").hidden).toBe(false);
  expect(screen.getByText("the verdict").closest("[data-part]").hidden).toBe(true);
  expect(screen.getByText("the figures")).toBeTruthy();
});

test("a phone shows the plan first; the day's figures are made on the first press and kept after it", () => {
  jest.spyOn(media, "useMedia").mockReturnValue(true);
  render(<Desk />);
  expect(screen.getByRole("tab", { name: "Plan" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.queryByText("the figures")).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "Intraday" }));
  expect(screen.getByText("the figures").closest("[data-part]").hidden).toBe(false);
  expect(screen.getByText("the plan").closest("[data-part]").hidden).toBe(true);
  fireEvent.click(screen.getByRole("tab", { name: "Plan" }));
  expect(screen.getByText("the figures").closest("[data-part]").hidden).toBe(true);
});
