import React from "react";
import { act, render, screen, within } from "@testing-library/react";
import Shortlist from "./Shortlist";
import TrustBoard from "./TrustBoard";
import Trust, { proofOf } from "../Trust";

const mockApi = jest.fn();
jest.mock("../api", () => ({ api: (...a) => mockApi(...a) }));

const on = (...names) => names.map((name) => ({ id: name, name, side: "long" }));
const one = {
  of: 3,
  text: "1 stock is on more than one list the same way.",
  shortlist: [
    { rank: 1, symbol: "SBIN", side: "long", proof: "losing", text: "LONG on 2 of 3 lists; watch only: their long picks have lost money after costs.", lists: [...on("Stocks of the Day", "Ten at 8 AM"), { id: "t", name: "Top 10", side: null }] },
    { rank: 2, symbol: "INFY", side: "short", proof: "not proven", text: "SHORT on Top 10 only.", lists: on("Top 10") },
  ],
};
const view = { oneList: one, snap: { list: [{ symbol: "SBIN", side: "long", price: 800, changePct: 1, plan: { entry: 801, stop: 795, target: 812 } }, { symbol: "INFY", side: "long", price: 1500, changePct: 0.5, plan: { entry: 1, stop: 2, target: 3 } }] } };

test("one row a stock: its price as it ticks, the side, the plan of that side only, the lists that say it and the one word", () => {
  render(<Shortlist view={view} live={{ SBIN: { last: 805.5, changePct: 1.7 } }} deskOf={(s) => `/desk?s=${s}`} />);
  const [, a, b] = screen.getAllByRole("row");
  expect(within(a).getByRole("link", { name: "Open SBIN on the Desk" }).getAttribute("href")).toBe("/desk?s=SBIN");
  expect(a.textContent).toMatch(/805\.50.*▲ Long.*801\.00 · .*795\.00 · .*812\.00Stocks of the Day, Ten at 8 AMLosing/);
  expect(b.textContent).toMatch(/▼ Shorton the DeskTop 10Not proven/); // the day's list has it long: that plan is not shown beside a short
  expect(within(a).getByText("Losing").getAttribute("data-tip")).toMatch(/have lost money/);
});

test("nothing read, nothing made and nothing on a side are three different things", () => {
  const { container, rerender } = render(<Shortlist view={null} deskOf={String} />);
  expect(container.textContent).toMatch(/^Reading the shortlist/);
  rerender(<Shortlist view={{ oneList: null }} deskOf={String} />);
  expect(container.textContent).toBe("No list is made for this session yet.");
  rerender(<Shortlist view={{ oneList: { ...one, shortlist: [] } }} deskOf={String} />);
  expect(container.textContent).toMatch(/No stock has a side on any list now\./);
});

test("how far to rely on it: each engine's result after charges with the same word", async () => {
  mockApi.mockResolvedValue({ trust: { proven: 0, of: 2, text: "Nothing here is proven.", rule: "The rule.", rows: [{ id: "a", name: "Autopilot's triggers", where: "Desk", n: 72, sessions: 24, net: -0.146, unit: "R", proof: "losing" }, { id: "b", name: "Forecast, next 5 minutes", where: "Desk", n: 0, sessions: 0, net: null, unit: "%", proof: "not proven" }] } });
  render(<TrustBoard />);
  await act(async () => Promise.resolve());
  expect(mockApi.mock.calls[0][0]).toBe("/api/admin/bench?part=trust");
  const [, a, b] = screen.getAllByRole("row");
  expect(a.textContent).toBe("Autopilot's triggers Desk−0.15R72 calls, 24 sessionsLosing");
  expect(b.textContent).toBe("Forecast, next 5 minutes Desk—none yetNot proven");
  expect(screen.getByText("0 of 2 proven")).toBeTruthy();
});

test("the chip: a word it does not know draws nothing; an older answer without the word is read from what it may say", () => {
  const { container } = render(<Trust proof="great" />);
  expect(container.firstChild).toBeNull();
  expect([proofOf(null), proofOf({ act: true }), proofOf({ act: false }), proofOf({ act: false, proof: "losing" })]).toEqual(["", "proven", "not proven", "losing"]);
});
