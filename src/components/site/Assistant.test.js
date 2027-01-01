import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import Assistant from "./Assistant";

test("a question is answered from the page, and one press on Clear starts again with the cursor in the field", () => {
  window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} }); // less motion: the answer stands at once
  Element.prototype.scrollTo = Element.prototype.scrollTo || (() => {});
  const { container } = render(<Assistant />);
  const said = () => container.querySelectorAll(".ai__msg").length;
  expect(said()).toBe(1);
  expect(screen.queryByRole("button", { name: "Clear" })).toBe(null);
  const box = screen.getByRole("textbox", { name: "Ask the assistant" });
  fireEvent.change(box, { target: { value: "Which certifications do you hold?" } });
  fireEvent.submit(box.closest("form"));
  expect(said()).toBe(3);
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(said()).toBe(1);
  expect(document.activeElement).toBe(box);
});
