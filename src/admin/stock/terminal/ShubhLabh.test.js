import React from "react";
import { render, screen } from "@testing-library/react";
import ShubhLabh from "./ShubhLabh";

test("शुभ ॥ स्वस्तिक ॥ लाभ: the Swastik with its four bindus, Riddhi-Siddhi on both sides and Shubh-Labh, named for a screen reader", () => {
  const { container } = render(
    <div className="tm tm--bnav">
      <header className="tm-top">
        <ShubhLabh />
      </header>
    </div>
  );
  const box = screen.getByRole("img", { name: /शुभ लाभ/ });
  expect(box.getAttribute("lang")).toBe("hi");
  expect(box.textContent).toBe("शुभ॥॥लाभ");
  expect(container.querySelectorAll(".sl__bindu circle")).toHaveLength(4);
  expect(container.querySelectorAll(".sl__rs")).toHaveLength(2);
});
