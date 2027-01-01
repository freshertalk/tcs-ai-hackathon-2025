import React, { useRef } from "react";
import { act, render, screen } from "@testing-library/react";
import { useCount } from "./useFeel";

function Figures() {
  const box = useRef(null);
  useCount(box);
  return (
    <p ref={box}>
      <b data-count="">12+</b>
    </p>
  );
}

test("the figure in the page is the real one all along; only data-n, which is drawn over it, counts, and it goes at the end", () => {
  const frames = [];
  const raf = jest.spyOn(window, "requestAnimationFrame").mockImplementation((f) => frames.push(f));
  render(<Figures />);
  const b = screen.getByText("12+");
  act(() => frames.shift()(1000));
  expect(b.getAttribute("data-n")).toBe("1+");
  expect(b.textContent).toBe("12+");
  act(() => frames.shift()(1300));
  expect(parseInt(b.getAttribute("data-n"), 10)).toBeGreaterThan(1);
  act(() => frames.shift()(9000));
  expect(b.hasAttribute("data-n")).toBe(false);
  expect(b.textContent).toBe("12+");
  expect(frames).toHaveLength(0);
  raf.mockRestore();
});
