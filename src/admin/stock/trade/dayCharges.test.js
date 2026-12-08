// The day's charges & taxes and the net P&L on screen (8 Dec 2026): the wording helpers, the top bar's pill, the Positions card
// and the live book's pulse. The figures themselves are the server's (server/trading/daycharges.js, tested there).
import React from "react";
import { render, screen } from "@testing-library/react";
import { chargesTip, costRs, headsText, signedRs, splitParts, splitText } from "./dayCharges";
import { pulseOf } from "./liveBook";
import { PnlPill } from "../terminal/TopBar";
import { PositionGlance } from "./PositionDesk";
import { bookNumbers, roomToday } from "./positionMath";
import { markAmounts } from "../../privacy";

jest.mock("../../api", () => ({ api: jest.fn(() => Promise.resolve({})), peek: () => null }));
jest.mock("../../visible", () => ({ everyVisible: () => () => {} }));
jest.mock("./TradeContext", () => ({ TradeButtons: () => null, useTrade: () => null }));
jest.mock("../analyzer/EvidenceCard", () => ({ PositionEvidence: () => null }));
jest.mock("react-router-dom", () => {
  const { createElement } = require("react");
  return { Link: ({ to, children, ...rest }) => createElement("a", { href: to, ...rest }, children), useSearchParams: () => [new URLSearchParams(), () => {}] };
});

// what the server sends for one open TECHM long (₹6.7 lakh, one buy order so far)
const charges = {
  orders: { brokerage: 20, stt: 0, exchange: 20.57, sebi: 0.67, gst: 7.42, stamp: 20.1, dp: 0, total: 68.76, taxes: 48.76, count: 1 },
  close: { brokerage: 20, stt: 171.8, exchange: 21.1, sebi: 0.69, gst: 7.51, stamp: 0, dp: 0, total: 221.1, taxes: 201.1, count: 1 },
  total: 289.86,
  brokerage: 40,
  taxes: 249.86,
  net: 16791.79,
  open: 1,
  estimate: true,
};

test("the words: signed and cost figures, where the charges come from, the heads largest first, the hover help", () => {
  expect(signedRs(16791.79)).toBe("+₹16,791.79");
  expect(signedRs(-12.5)).toBe("−₹12.50");
  expect(signedRs(0)).toBe("₹0.00");
  expect(costRs(289.86)).toBe("−₹289.86");
  expect(costRs(0)).toBe("₹0.00");
  expect(splitText(charges)).toBe("₹68.76 on 1 order today + ₹221.10 to close 1 open position");
  expect(splitText({ ...charges, orders: { ...charges.orders, count: 3 }, close: { ...charges.close, count: 0, total: 0 } })).toBe("₹68.76 on 3 orders today");
  expect(splitParts(charges)).toEqual([{ amount: 68.76, words: "on 1 order today" }, { amount: 221.1, words: "to close 1 open position" }]);
  expect(splitParts(null)).toEqual([]);
  expect(headsText(charges)).toBe("Brokerage ₹40.00 · STT ₹171.80 · exchange fees ₹41.67 · GST ₹14.93 · stamp duty ₹20.10 · SEBI fee ₹1.36");
  const tip = chargesTip(charges);
  expect(tip).toMatch(/^Charges & taxes ₹289\.86 \(an estimate\): ₹68\.76 on 1 order today \+ ₹221\.10 to close 1 open position at the live price\./);
  expect(tip).toMatch(/Net P&L \+₹16,791\.79: what would be left if everything were closed now\./);
  expect(tip).toMatch(/contract note is the final figure/);
  expect(chargesTip({ ...charges, close: { ...charges.close, count: 0, total: 0 } })).toMatch(/the day's P&L after the day's charges/);
  expect(chargesTip(null)).toBe("");
});

test("the live book's pulse carries the charges (null until the server has read today's trades)", () => {
  expect(pulseOf({ available: true, day: 17081.65, pnl: 17081.65, open: 1, at: "2026-12-08T07:13:00Z", charges }).charges).toBe(charges);
  expect(pulseOf({ available: true, day: 1, pnl: 1, open: 0, at: "2026-12-08T07:13:00Z" }).charges).toBeNull();
});

test("the top bar's pill: the P&L, and under it the charges and the net; one line until the charges are known", () => {
  const { container, rerender } = render(<PnlPill pulse={{ pnl: 17081.65, open: 1, live: true, charges }} onClick={() => {}} />);
  const pill = container.querySelector(".tm-pnl");
  expect(pill.className).toMatch(/tm-pnl--net/);
  expect(pill.className).toMatch(/is-up/);
  expect(pill.querySelector(".tm-pnl__row b").textContent).toBe("+₹17,081.65");
  const sub = pill.querySelector(".tm-pnl__sub");
  expect(sub.textContent).toMatch(/Charges\s*Chg ₹290/);
  expect(sub.querySelector("strong").textContent).toBe("+₹16,792");
  expect(sub.querySelector("strong").className).toBe("is-up");
  expect(pill.getAttribute("data-tip")).toMatch(/Charges & taxes ₹289\.86 \(an estimate\)/);
  // a net loss after charges is shown as a loss even when the P&L is a small gain
  rerender(<PnlPill pulse={{ pnl: 120, open: 0, live: true, charges: { ...charges, total: 150, net: -30, close: { ...charges.close, count: 0, total: 0 } } }} onClick={() => {}} />);
  expect(container.querySelector(".tm-pnl__sub strong").textContent).toBe("−₹30");
  expect(container.querySelector(".tm-pnl__sub strong").className).toBe("is-down");
  rerender(<PnlPill pulse={{ pnl: -500, open: 1, live: false, charges: null }} onClick={() => {}} />);
  expect(container.querySelector(".tm-pnl__sub")).toBeNull();
  expect(container.querySelector(".tm-pnl").className).not.toMatch(/tm-pnl--net/);
  expect(container.querySelector(".tm-pnl").getAttribute("data-tip")).toMatch(/Before charges\.$/);
});

test("the Positions card: booked and open, then charges & taxes and the net P&L; 'before charges' until they are known", () => {
  const p = { exchange: "NSE", symbol: "TECHM", product: "MIS", quantity: 410, multiplier: 1, average: 1634.5, last: 1676.16, close: 1630, buyValue: 670145, sellValue: 0, pnl: 17081.65 };
  const numbers = bookNumbers([p], []);
  const props = { numbers, dayPnl: 17081.65, margin: null, room: roomToday({ rules: { enabled: false }, dayPnl: 17081.65, orders: [], positions: [p] }), goal: null, mis: [] };
  const { rerender } = render(<PositionGlance {...props} charges={charges} />);
  expect(screen.getByText("Charges & taxes").nextElementSibling.textContent).toBe("−₹289.86");
  const net = screen.getByText("Net P&L");
  expect(net.className).toBe("pd-net-k");
  expect(net.nextElementSibling.textContent).toBe("+₹16,791.79");
  expect(net.nextElementSibling.className).toMatch(/is-up/);
  const note = document.querySelector(".pd-g--main .pd-note");
  expect(note.textContent).toBe("₹68.76 on 1 order today + ₹221.10 to close 1 open position · estimate; net if all closed now");
  // each amount stands alone in its own element, so "Hide amounts" can star it
  expect([...note.querySelectorAll("span")].map((x) => x.textContent)).toEqual(["₹68.76", "₹221.10"]);
  rerender(<PositionGlance {...props} charges={null} />);
  expect(screen.queryByText("Charges & taxes")).toBeNull();
  expect(screen.getByText("before charges")).toBeTruthy();
});

test("with amounts hidden, every new figure is one the page stars: the pill's charge and net, the card's split", () => {
  const { container } = render(<PnlPill pulse={{ pnl: 17081.65, open: 1, live: true, charges }} onClick={() => {}} />);
  markAmounts(container.firstChild);
  expect(container.querySelector(".tm-pnl__row b").getAttribute("data-pv")).toBe("t");
  expect(container.querySelector(".tm-pnl__sub em").getAttribute("data-pv")).toBe("t");
  expect(container.querySelector(".tm-pnl__sub strong").getAttribute("data-pv")).toBe("t");
  expect(container.querySelector(".tm-pnl__sub").getAttribute("data-pv")).toBeNull(); // the words stay
  const p = { exchange: "NSE", symbol: "TECHM", product: "MIS", quantity: 410, multiplier: 1, average: 1634.5, last: 1676.16, close: 1630, buyValue: 670145, sellValue: 0, pnl: 17081.65 };
  const page = render(
    <div className="tm-page" data-view="account">
      <PositionGlance numbers={bookNumbers([p], [])} dayPnl={17081.65} charges={charges} margin={null} room={roomToday({ rules: { enabled: false }, dayPnl: 1, orders: [], positions: [p] })} goal={null} mis={[]} />
    </div>
  );
  markAmounts(page.container.firstChild);
  const spans = [...page.container.querySelectorAll(".pd-g--main .pd-note span")];
  expect(spans.map((x) => x.getAttribute("data-pv"))).toEqual(["t", "t"]);
  expect(page.container.querySelector(".pd-g--main .pd-net").getAttribute("data-pv")).toBe("t");
  expect(page.container.querySelector(".pd-g--main .pd-cost").getAttribute("data-pv")).toBe("t");
});
