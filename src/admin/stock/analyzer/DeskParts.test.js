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
    <DeskPart id="chart">
      <p>the chart</p>
    </DeskPart>
  </DeskPartsProvider>
);

beforeEach(() => window.sessionStorage.clear());
afterEach(() => jest.restoreAllMocks());

test("a wide screen has no row of parts and shows everything", () => {
  jest.spyOn(media, "useMedia").mockReturnValue(false);
  const { container } = render(<Desk />);
  expect(screen.queryByRole("tablist")).toBeNull();
  expect(container.innerHTML).toBe("<p>the plan</p><p>the chart</p>");
});

test("a phone shows the plan first; the chart is made on the first press and kept after it", () => {
  jest.spyOn(media, "useMedia").mockReturnValue(true);
  render(<Desk />);
  expect(screen.getByRole("tab", { name: "Plan" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.queryByText("the chart")).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "Chart" }));
  expect(screen.getByText("the chart").closest("[data-part]").hidden).toBe(false);
  expect(screen.getByText("the plan").closest("[data-part]").hidden).toBe(true);
  fireEvent.click(screen.getByRole("tab", { name: "Plan" }));
  expect(screen.getByText("the chart").closest("[data-part]").hidden).toBe(true);
});
