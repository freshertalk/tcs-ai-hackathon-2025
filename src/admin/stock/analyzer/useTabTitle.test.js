import React from "react";
import { act, render } from "@testing-library/react";
import { tabTitle, useTabTitle } from "./useTabTitle";
import { createStore } from "./liveTicks";

function Probe({ symbol, store, polled }) {
  useTabTitle(symbol, store, polled);
  return null;
}

test("the tab reads like Kite's, follows every tick, and gives the name back", () => {
  expect(tabTitle("INFY", 1151.3)).toBe("INFY (NSE) 1151.3 - DrishtiAI");
  expect(tabTitle("INFY", null)).toBe("INFY (NSE) - DrishtiAI");
  const store = createStore();
  const page = render(<Probe symbol="INFY" store={store} polled={1150} />);
  expect(document.title).toBe("INFY (NSE) 1150 - DrishtiAI");
  act(() => store.set("INFY", { last: 1152.456 }));
  expect(document.title).toBe("INFY (NSE) 1152.46 - DrishtiAI");
  page.rerender(<Probe symbol="TCS" store={store} polled={3200.5} />);
  expect(document.title).toBe("TCS (NSE) 3200.5 - DrishtiAI");
  page.unmount();
  expect(document.title).toBe("DrishtiAI");
});
