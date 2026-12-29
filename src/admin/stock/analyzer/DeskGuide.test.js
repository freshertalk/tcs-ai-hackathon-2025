// The Desk's first-visit guide (DeskGuide.jsx): open at the top once, then one folded line at the foot, remembered.
import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import DeskGuide from "./DeskGuide";

beforeEach(() => window.localStorage.clear());

test("first visit: open at the top, nothing at the foot; 'Got it' moves it to the foot for good", () => {
  const { container } = render(
    <>
      <div data-testid="top">
        <DeskGuide place="top" />
      </div>
      <div data-testid="foot">
        <DeskGuide place="foot" />
      </div>
    </>
  );
  const top = screen.getByTestId("top");
  const foot = screen.getByTestId("foot");
  expect(top.querySelector("details").open).toBe(true);
  expect(foot.querySelector("details")).toBeNull();
  // six steps, and the honest line
  expect(top.querySelectorAll("ol > li").length).toBe(6);
  expect(top.textContent).toMatch(/A grade is a reading, not a promise/);
  expect(top.textContent).toMatch(/7 in 10 individual intraday traders in shares lost money in 2022–23/);
  expect(top.textContent).toMatch(/nothing is sent until you confirm there/);
  fireEvent.click(screen.getByRole("button", { name: "Got it" }));
  expect(top.querySelector("details")).toBeNull();
  const folded = foot.querySelector("details");
  expect(folded).not.toBeNull();
  expect(folded.open).toBe(false);
  expect(screen.queryByRole("button", { name: "Got it" })).toBeNull(); // at the foot it only folds and unfolds
  expect(window.localStorage.getItem("vpt.desk.guide")).toBe("seen");
  expect(container.querySelectorAll("details").length).toBe(1);
});

test("a later visit: only the folded line at the foot", () => {
  window.localStorage.setItem("vpt.desk.guide", "seen");
  const { container } = render(
    <>
      <DeskGuide place="top" />
      <DeskGuide place="foot" />
    </>
  );
  expect(container.querySelectorAll("details").length).toBe(1);
  expect(container.querySelector("details").open).toBe(false);
  expect(screen.getByText("How to use the Desk")).toBeTruthy();
});

test("on a phone the answer comes first: the guide is one folded line, even on the first visit", () => {
  const was = window.matchMedia;
  window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  const { container } = render(<DeskGuide place="top" />);
  expect(container.querySelector("details").open).toBe(false);
  window.matchMedia = was;
});
