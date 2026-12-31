// 31 Dec 2026: the record decides the colour and the button, not only the words. The live call's card in the Desk verdict, and
// the Buy and Sell buttons in the Desk's head, are filled in green, red, blue or orange only with a proven record behind them.
import React from "react";
import { render, screen } from "@testing-library/react";
import { LiveCall } from "./VerdictPanel";
import { TradeButtons, TradeContext } from "../trade/TradeContext";

jest.mock("../../api", () => ({ api: () => Promise.resolve({}), peek: () => null }));
jest.mock("../../transport", () => ({ openStream: () => ({ addEventListener: () => {}, close: () => {} }) }));
jest.mock("../../clock/exchangeClock", () => ({ useExchangeNow: () => new Date("2026-12-31T05:00:00Z"), exchangeNow: () => Date.parse("2026-12-31T05:00:00Z"), isExchangeToday: () => true }));

const call = (stand) => ({
  available: true,
  state: "long",
  side: "long",
  stand,
  headline: stand.act ? "Long in play" : "Long side, watch only",
  detail: "Above VWAP and above the opening range.",
  score: 94,
  threshold: 35,
  plan: { side: "long", entryNote: "at the current price", entry: 815.94, stop: 807.05, riskPerShare: 8.89, riskPct: 1.09, targets: [{ label: "1", price: 831.15 }], nextLevels: [] },
  movement: { vwap: 809.48 },
  notes: [],
  session: null,
});
const losing = { proof: "losing", act: false, text: "such calls lost 0.05% each after charges (9,915 calls, 59 sessions)" };
const proven = { proof: "proven", act: true, text: "such calls made 0.12% each after charges (4,100 calls, 61 sessions)" };

test("the live call's card: plain while it is watch only, in its colour with the filled button once proven", () => {
  const watch = render(<LiveCall d={call(losing)} onSize={() => {}} />);
  const card = watch.container.querySelector(".vd-live");
  expect(card.className).toContain("vd-live--watch");
  expect(card.className).not.toMatch(/vd-live--long|is-active/);
  expect(screen.getByRole("button", { name: "Size this trade" }).className).not.toContain("adm-btn--solid");
  expect(card.textContent).toContain("Long at the current price");
  watch.unmount();
  const go = render(<LiveCall d={call(proven)} onSize={() => {}} />);
  expect(go.container.querySelector(".vd-live").className).toMatch(/vd-live--long is-active/);
  expect(screen.getByRole("button", { name: "Size this trade" }).className).toContain("adm-btn--solid");
  expect(go.container.textContent).toContain("Buy at the current price");
});

test("the Desk's Buy and Sell: only the side a proven call is in play on is filled; the other is outlined and still works", () => {
  const openTicket = jest.fn();
  const on = { enabled: true, connected: true, openTicket };
  const draw = (lean, trade = on) =>
    render(
      <TradeContext.Provider value={trade}>
        <TradeButtons symbol="SBIN" lean={lean} />
      </TradeContext.Provider>
    );
  const kinds = () => ["Buy", "Sell"].map((n) => screen.getByRole("button", { name: n }).className.includes("tr-btn--quiet"));
  const none = draw("none");
  expect(kinds()).toEqual([true, true]);
  expect(screen.getByRole("button", { name: "Buy" }).getAttribute("data-tip")).toContain("No proven call is behind this side now");
  screen.getByRole("button", { name: "Sell" }).click();
  expect(openTicket).toHaveBeenCalledWith(expect.objectContaining({ symbol: "SBIN", side: "SELL" }));
  none.unmount();
  const buy = draw("BUY");
  expect(kinds()).toEqual([false, true]);
  expect(screen.getByRole("button", { name: "Buy" }).getAttribute("data-tip")).not.toContain("No proven call");
  buy.unmount();
  // everywhere else (the Watchlist, a position's row) nothing changes: both are filled
  const plain = draw(undefined);
  expect(kinds()).toEqual([false, false]);
  plain.unmount();
  // switched off they are greyed out as before, never outlined in colour
  draw("none", { ...on, enabled: false });
  expect(kinds()).toEqual([false, false]);
  expect(screen.getByRole("button", { name: "Buy" }).disabled).toBe(true);
});
