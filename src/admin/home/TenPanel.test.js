import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import TenPanel from "./TenPanel";

const mockCalls = [];
jest.mock("../api", () => ({
  api: (url) => {
    mockCalls.push(url);
    const g = new URL(url, "http://x").searchParams.get("group");
    return Promise.resolve({ ...mockTen, group: { id: g, name: "NIFTY IT" }, picks: [{ ...mockTen.picks[0], symbol: "TCS" }] });
  },
}));

// made-up figures: they check the panel, they say nothing about real prices
const pick = (rank, symbol, over = {}) => ({ rank, symbol, sector: "Metals", close: 500, expRangePct: 3.4, usualRangePct: 2.1, lean: "up", leanProven: false, trend: "up", upAbove: 506, downBelow: 488, expOpen: 502.75, ...over });
const TEN = {
  choices: [
    { id: "nifty100", name: "NIFTY 100", group: "Broad market indices", ready: true, default: true },
    { id: "niftyit", name: "NIFTY IT", group: "Sectoral indices", ready: true },
  ],
  layer: "ten-v1",
  session: "2026-12-07",
  forToday: true,
  stage: "final",
  publishAt: "8:00 AM",
  publishedAt: "2026-12-07T02:30:00Z",
  barsTo: "2026-12-04",
  stale: false,
  headline: "NSE likely to see a flat open; the day leans nowhere firmly",
  proven: { activity: true, direction: false, pays: false },
  picks: [pick(1, "ALPHA"), pick(2, "BETA", { lean: "down", leanProven: true, trend: "down" }), pick(3, "GAMMA", { lean: null, trend: "sideways", expOpen: null })],
  why: "",
  record: { sessions: 3, rangePct: 3.9, allRangePct: 2.6, leanCalls: 8, leanRightPct: 50, leanAnyPct: 45 },
  note: "A ranking of evidence.",
};
const mockTen = TEN;
const deskOf = (s) => `/vdesk/stock-report?s=${s}`;

test("the published ten in brief: expected move, lean (and whether it is proven), trend, the two levels, and the record", () => {
  render(<TenPanel ten={TEN} error={null} deskOf={deskOf} allHref="/vdesk/stock-report?view=research&part=ten" />);
  const box = screen.getByRole("region", { name: "Ten at 8 AM" });
  expect(within(box).getByText(/^published 8:00\sAM$/i)).toBeTruthy(); // the clock's own space may be a narrow one
  expect(box.textContent).toMatch(/NSE likely to see a flat open/);
  const a = within(box).getByRole("listitem", { name: "1. ALPHA" });
  expect(a.textContent).toMatch(/3\.4%/);
  expect(a.textContent).toMatch(/▲ leans up \(not proven\) · uptrend · usual 2\.1%/);
  expect(a.textContent).toMatch(/Up above506\.00Down below488\.00Expected open502\.75/);
  expect(within(a).getByRole("link", { name: "ALPHA" }).getAttribute("href")).toBe("/vdesk/stock-report?s=ALPHA");
  // a proven lean carries no caveat; a stock without a lean says so and shows its last close
  expect(within(box).getByRole("listitem", { name: "2. BETA" }).textContent).toMatch(/▼ leans down · downtrend/);
  const g = within(box).getByRole("listitem", { name: "3. GAMMA" });
  expect(g.textContent).toMatch(/no lean · sideways/);
  expect(g.textContent).toMatch(/Last close500\.00/);
  expect(box.textContent).toMatch(/3 sessions scored; the ten moved 3\.9% on the day, every liquid stock 2\.6%; leans right 50% of 8 \(any of the ten went that way 45% of the time\)\./);
  expect(within(box).getByRole("link", { name: "All levels & reasons" }).getAttribute("href")).toMatch(/part=ten$/);
  // reads only
  expect(screen.queryByRole("button")).toBeNull();
});

test("not prepared yet says why; old prices are flagged; nothing read leaves nothing on the page", () => {
  const { container, rerender } = render(<TenPanel ten={{}} error={null} deskOf={deskOf} allHref="#" />);
  expect(container.textContent).toBe("");
  rerender(<TenPanel ten={{ ...TEN, stage: null, picks: [], record: null, why: "Not learned yet: the first evening run needs the NIFTY 500's daily history." }} error={null} deskOf={deskOf} allHref="#" />);
  expect(screen.getByText("not prepared yet")).toBeTruthy();
  expect(screen.getByText(/Not learned yet/)).toBeTruthy();
  expect(screen.getByText(/No published list has been scored yet/)).toBeTruthy();
  rerender(<TenPanel ten={{ ...TEN, stage: "draft", stale: true, publishedAt: null }} error={null} deskOf={deskOf} allHref="#" />);
  expect(screen.getByText("draft · published 8:00 AM")).toBeTruthy();
  expect(screen.getByText(/Zerodha was not connected after the last session/)).toBeTruthy();
});

test("8 Dec 2026: pick the ten from a stock group; the choice is read from the server and kept in the link", async () => {
  window.localStorage.removeItem("drishti.group.ten");
  mockCalls.length = 0;
  render(<TenPanel ten={TEN} error={null} deskOf={deskOf} allHref="/vdesk/stock-report?view=research&part=ten" />);
  const box = screen.getByRole("region", { name: "Ten at 8 AM" });
  expect(box.textContent).toMatch(/The 3 listed NIFTY 100 stocks/);
  expect(mockCalls).toEqual([]);
  fireEvent.change(screen.getByLabelText("Pick from"), { target: { value: "niftyit" } });
  expect(await within(box).findByRole("listitem", { name: "1. TCS" })).toBeTruthy();
  expect(mockCalls[0]).toBe("/api/admin/ten/brief?group=niftyit");
  expect(box.textContent).toMatch(/The one listed NIFTY IT stock expected/);
  expect(within(box).getByRole("link", { name: "All levels & reasons" }).getAttribute("href")).toMatch(/part=ten&group=niftyit$/);
  window.localStorage.removeItem("drishti.group.ten");
});
