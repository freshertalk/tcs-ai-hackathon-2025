import React, { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { PagePart } from "./PageKit";

test("the tab lights in the first drawing and its section follows in the next", async () => {
  const drawn = [];
  const Page = () => {
    const [tab, setTab] = useState("a");
    return (
      <>
        <button role="tab" aria-selected={tab === "b"} onClick={() => setTab("b")}>
          B
        </button>
        <PagePart id="a" tab={tab}>
          first
        </PagePart>
        <PagePart id="b" tab={tab}>
          second
        </PagePart>
      </>
    );
  };
  render(<Page />);
  const b = screen.getByRole("tab");
  const part = document.querySelector('[data-part="b"]');
  const mo = new MutationObserver((l) => l.forEach((m) => drawn.push(m.target === b ? "tab" : m.target.dataset.part)));
  mo.observe(document.body, { attributes: true, subtree: true, attributeFilter: ["aria-selected", "hidden"] });
  await act(async () => void fireEvent.click(b));
  mo.disconnect();
  expect(drawn[0]).toBe("tab");
  expect(part.hidden).toBe(false);
  expect(document.querySelector('[data-part="a"]').hidden).toBe(true);
});
