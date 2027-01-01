import React, { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import ButtonIcons, { iconFor } from "./ButtonIcons";

test("each button's words call for their icon; symbols and unknown words get none", () => {
  const pairs = [
    ["Save", "save"], ["Save password", "save"], ["Refresh", "refresh"], ["Check sources", "refresh"], ["Download CSV", "download"], ["Import a tradebook", "upload"],
    ["Delete", "trash"], ["Sure? Delete", "trash"], ["+ Add my learning", ""], ["Word ⤓", ""], ["Add learning", "plus"], ["Edit", "edit"], ["Cancel", "close"], ["Not now", "close"],
    ["Open positions", "open"], ["Sign out of every device", "logout"], ["Log in to Kite", "login"], ["Write with AI", "sparkle"], ["Review this range", "sparkle"],
    ["Copy", "copy"], ["Email me the link", "send"], ["Measure MAE / MFE", "play"], ["Print", "print"], ["Got it", "save"], ["Save this view", "save"],
  ];
  for (const [t, ico] of pairs) expect([t, iconFor(t)]).toEqual([t, ico]);
  for (const t of ["×", "?", "☾", "‹", "", "Intraday", "Both"]) expect([t, iconFor(t)]).toEqual([t, ""]);
});

test("a button whose own words say its request is on its way is marked busy, keeps its width and its icon, and only that long", async () => {
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, value: 155 });
  let end;
  const Page = () => {
    const [busy, setBusy] = useState(false);
    const save = () => {
      setBusy(true);
      end = () => setBusy(false);
    };
    return (
      <div className="adm">
        <ButtonIcons />
        <button className="adm-btn" onClick={save}>
          {busy ? "Saving…" : "Save settings"}
        </button>
      </div>
    );
  };
  render(<Page />);
  const b = screen.getByRole("button");
  expect(b.getAttribute("data-ico")).toBe("save");
  expect(b.hasAttribute("aria-busy")).toBe(false);
  await act(async () => void fireEvent.click(b));
  expect(b.getAttribute("aria-busy")).toBe("true");
  expect(b.hasAttribute("data-work")).toBe(true);
  expect(b.getAttribute("data-ico")).toBe("save");
  expect(b.style.minWidth).toBe("155px");
  await act(async () => end());
  expect(b.hasAttribute("aria-busy")).toBe(false);
  expect(b.hasAttribute("data-work")).toBe(false);
  expect(b.style.minWidth).toBe("");
  delete HTMLElement.prototype.offsetWidth;
});
