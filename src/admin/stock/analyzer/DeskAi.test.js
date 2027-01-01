// The Desk's AI button: OFF it says so and asks nothing; ON it shows the answer, and a step for an open position opens the usual box.
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import DeskAi from "./DeskAi";
import { TradeContext } from "../trade/TradeContext";

const read = {
  id: "a", heldKey: "long|150", time: "10:30", reason: "position", price: 800, bias: "down", confidence: "medium", agrees: "partly", headline: "Selling has not stopped", reading: "Below VWAP.", watch: [], caution: "", outcome: null, engine: {},
  desk: { full: true, forecast: [{ horizon: "15 min", direction: "down", level: 796, why: "Below VWAP." }], levels: [{ price: 802, kind: "resistance", why: "VWAP" }], plan: { side: "wait", why: "Nothing clean." }, news: "Nothing filed.", hazards: [{ text: "The stop is close.", severity: "high" }], position: { side: "long", action: "exit-now", stop: null, exitPrice: 800, why: "The reason is gone." }, urgent: "Exit now." },
};
const view = (reads) => ({ deskModel: { name: "Model One" }, settings: { minGapSec: 120, refreshMin: 10 }, usage: { used: 1, cap: 80 }, record: { today: { scored: 0, right: 0, wrong: 0, flat: 0 }, allTime: { scored: 0 }, rule: "" }, money: { usd: 0.4, limit: 3 }, reads, full: null });
const pos = { symbol: "SBIN", exchange: "NSE", product: "MIS", quantity: 150, average: 805 };
const co = (over) => ({ view: view([]), on: false, toggle: jest.fn(), askNow: jest.fn(), busy: false, note: { kind: "", text: "" }, live: true, ageMs: null, pos: null, ...over });

test("OFF: one line, a switch and the description, and no answer asked for", () => {
  const c = co();
  render(<DeskAi symbol="SBIN" co={c} px={800} />);
  const sw = screen.getByRole("switch", { name: "Desk AI" });
  expect(sw.getAttribute("aria-checked")).toBe("false");
  expect(screen.getByText(/works on its own engines/)).toBeTruthy();
  expect(screen.queryByText("Look now")).toBeNull();
  fireEvent.click(sw);
  expect(c.toggle).toHaveBeenCalledTimes(1);
});

test("the AI switch of the AI page is off: no stock can be switched on here, and the way to it is shown", () => {
  render(<DeskAi symbol="SBIN" co={co({ masterOff: true })} px={800} />);
  expect(screen.queryByRole("switch", { name: "Desk AI" })).toBeNull();
  expect(screen.getByRole("link", { name: "Turn on the AI" }).getAttribute("href")).toMatch(/\/ai$/);
  expect(screen.getByText(/the AI switch on the AI page is off/)).toBeTruthy();
});

test("ON with a position in trouble: the urgent word, the advice, and the exit box for that position", () => {
  const trade = { enabled: true, connected: true, openExit: jest.fn(), openTicket: jest.fn() };
  render(
    <TradeContext.Provider value={trade}>
      <DeskAi symbol="SBIN" co={co({ view: view([read]), on: true, ageMs: 5000, pos })} px={799} />
    </TradeContext.Provider>
  );
  expect(screen.getByRole("alert").textContent).toContain("Exit now.");
  expect(screen.getByText(/Your long: EXIT NOW/)).toBeTruthy();
  expect(screen.getByText(/^15 min/)).toBeTruthy();
  expect(screen.getByText(/802.* resistance/)).toBeTruthy();
  fireEvent.click(screen.getByText("Exit…"));
  expect(trade.openExit).toHaveBeenCalledWith(expect.objectContaining({ symbol: "SBIN", quantity: 150, part: undefined }), 799);
});

test("advice given on one position is never shown on another: turned, closed or part booked", () => {
  const trade = { enabled: true, connected: true, openExit: jest.fn(), openTicket: jest.fn() };
  const show = (held) => (
    <TradeContext.Provider value={trade}>
      <DeskAi symbol="SBIN" co={co({ view: view([read]), on: true, ageMs: 5000, pos: held })} px={799} />
    </TradeContext.Provider>
  );
  const { rerender } = render(show({ ...pos, quantity: -150 }));
  expect(screen.queryByText(/EXIT NOW/)).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText(/not the one this reading was made on/)).toBeTruthy();
  rerender(show(null));
  expect(screen.queryByRole("alert")).toBeNull();
  rerender(show({ ...pos, quantity: 75 }));
  expect(screen.queryByText("Exit…")).toBeNull();
});
