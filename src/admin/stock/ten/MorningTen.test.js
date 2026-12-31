import React from "react";
import { render, screen, fireEvent, within } from "@testing-library/react";
import MorningTen, { ladderOf } from "./MorningTen";

const mockApi = jest.fn();
let mockRole = "superadmin";
// the test runner resets mocks before each test: the answer is set again every time
beforeEach(() => {
  mockRole = "superadmin";
  mockApi.mockImplementation(() => Promise.resolve({}));
});
jest.mock("../../api", () => ({ api: (...a) => mockApi(...a) }));
jest.mock("../../auth", () => ({ useAuth: () => ({ user: { role: mockRole } }) }));
jest.mock("../../visible", () => ({ everyVisible: () => () => {} }));

// made-up figures: they check the page, they say nothing about real prices
const pick = (symbol, rank, over = {}) => ({
  symbol,
  rank,
  sector: "Metals",
  close: 500,
  usualRangePct: 2.1,
  expRangePct: 3.4,
  low68Pct: 2.4,
  high68Pct: 4.9,
  rangeX: 1.6,
  lean: "up",
  pUp: 0.56,
  leanHitPct: 56,
  leanProven: false,
  shapeUsed: false,
  facts: { date: "2026-12-04", movePct: 3.2, gapPct: 1.1, rangePct: 4.4, rangeX: 2.1, volumeX: 2.3, closeAt: 0.9, weekPct: 6.4, monthPct: 9.1 },
  levels: { high: 506, low: 488, close: 500, pivot: 498, r1: 508, s1: 490, r2: 516, s2: 480, high20: 506, low20: 452 },
  plan: { upAbove: 506, downBelow: 488, note: "Reference levels (the last session's high and low), not signals: wait for the price to hold beyond one." },
  zones: { measured: true, resistances: [{ price: 511.5, awayPct: 2.3, names: ["Weekly R1", "Round number"], proven: true, holdPct: 58.4, mirrorPct: 47 }], supports: [{ price: 494, awayPct: -1.2, names: ["Yesterday's closing VWAP"], proven: false, holdPct: null, mirrorPct: null }] },
  range: { from: 500, fromWhat: "the last close", high: { half: 505.5, p68: 509, p90: 515 }, low: { half: 494.5, p68: 491, p90: 485 }, proven: true, method: "HAR-RV" },
  trend: { state: "up", agree: 4, of: 5, age: 12, changePct: 8, change: "none" },
  next: { direction: "up", probability: 0.58, proven: true, layer: "daily-v1" },
  delivery: { pct: 52, avgPct: 38, vsAvg: 1.4, asOf: "2026-12-04", reading: null },
  oi: { label: "long build-up", note: "new long positions were added as the price rose", side: "up", oiPct: 4.2, pricePct: 3.1 },
  beta: 1.3,
  events: [],
  reasons: ["Expected to move about 3.4% from high to low, 1.6 times its usual 2.1% (two sessions in three: 2.4% to 4.9%).", "Closed near the session's high."],
  expOpen: { price: 502.75, gapPct: 0.55, beta: 1.3 },
  outcome: null,
  ...over,
});

const LIST = {
  id: "2026-12-07",
  session: "2026-12-07",
  layer: "ten-v1",
  model: "inplay-v2",
  stage: "final",
  preparedAt: "2026-12-04T13:30:00Z",
  barsTo: "2026-12-04",
  stale: false,
  universe: { stocks: 498, eligible: 312, market: { rangeX: 1.1, move: 0.2 } },
  proven: { activity: true, direction: false, pays: false },
  picks: [pick("ALPHA", 1), pick("BETA", 2, { lean: "down", leanHitPct: 54, sector: "Banks" }), pick("GAMMA", 3, { lean: null, leanHitPct: null, next: null, zones: null, range: null, oi: null, expOpen: null })],
  reserves: [{ symbol: "DELTA", sector: "IT", close: 900, expRangePct: 2.9, usualRangePct: 2, lean: null }],
  cues: {
    available: true,
    at: "2026-12-07T02:30:00Z",
    kite: false,
    gift: false,
    headline: "NSE likely to see a gap-up open (+0.42%); the day leans nowhere firmly",
    gapPct: 0.42,
    open: { label: "a gap-up open (+0.42%)", basis: "No GIFT Nifty reading: the S&P 500's +0.80% × about 0.3.", expected: 26110 },
    lean: { word: "up", agreement: 55, firm: false },
    sectors: [{ sector: "IT", bias: "tailwind", why: "Nasdaq +1.10% — Indian IT trades with US tech" }],
    cautions: ["No GIFT Nifty reading: the expected open rests on the overseas closes alone."],
    markets: [{ id: "spx", name: "S&P 500", changePct: 0.8 }],
  },
  publishedAt: "2026-12-07T02:30:00Z",
  outcome: null,
};

const VIEW = {
  layer: "ten-v1",
  at: "2026-12-07T02:31:00Z",
  today: "2026-12-07",
  session: "2026-12-07",
  forToday: true,
  phase: "before the open",
  publishAt: "8:00 AM",
  list: LIST,
  why: "",
  record: {
    sessions: 2,
    from: "2026-12-02",
    to: "2026-12-03",
    rangePct: 3.9,
    allRangePct: 2.6,
    wider: 2,
    compared: 2,
    inBandPct: 65,
    leanCalls: 6,
    leanRightPct: 50,
    leanAnyPct: 45,
    days: [{ session: "2026-12-03", rangePct: 4.1, allRangePct: 2.5, leanCalls: 3, leanRight: 2, picks: [{ symbol: "OMEGA", lean: "up", rangePct: 4.4, ocPct: 1.2, leanRight: true }] }],
    note: "A live record: lists as they were published, scored on the session's own prices. A few sessions prove nothing.",
  },
  model: {
    at: "2026-12-04T13:20:00Z",
    available: true,
    reason: "",
    from: "2021-12-06",
    to: "2026-12-04",
    firstScored: "2023-02-01",
    scored: 930,
    stocks: 498,
    shapeSessions: 240,
    rules: { minPrice: 50, minTurnoverCr: 25 },
    rows: [
      { id: "inplay:activity", name: "Which stocks move: the ten's range on the day", verdict: "beats the average-range rule", why: "Its ten moved more.", strict: { pass: true, why: "" }, leads: true },
      { id: "inplay:direction", name: "Which way from the open: the third it leans hardest on", verdict: "beats the usual drift", why: "Right a little more often.", strict: { pass: false, why: "With 4 things tried this may be luck." }, leads: false },
      { id: "inplay:shape-activity", name: "The session's shape, for the range", verdict: "not proven", why: "Too few rows.", strict: { pass: false, why: "Not proven on the plain reading." }, leads: false },
    ],
  },
  stores: { daily: { stocks: 500, kept: 498, sessions: 1240, to: "2026-12-04", running: false }, wide: { universe: 500, own: 400, stocks: 398, base: 100, sessions: 248, kb: 61440, to: "2026-12-04", running: false } },
  job: null,
  error: "",
  note: "A ranking of evidence with its measured record. Not advice, never a promise. Nothing here places an order.",
};

test("the published list: each stock with its expected move, lean, trend, levels and reasons; the cues, the record and the method", () => {
  const onOpen = jest.fn();
  render(<MorningTen data={VIEW} error="" reload={() => {}} onOpen={onOpen} />);
  expect(screen.getByText(/^Published /)).toBeTruthy();
  // the morning's cues, and that GIFT Nifty was not read
  expect(screen.getByText(/NSE likely to see a gap-up open/)).toBeTruthy();
  expect(screen.getByText(/no GIFT Nifty reading: the overseas closes stand in/)).toBeTruthy();
  // first sight
  const glance = screen.getByRole("list", { name: "At a glance" }).textContent;
  expect(glance).toMatch(/Choice of stocksProvenagainst the average-range rule/);
  expect(glance).toMatch(/The leanNot provenagainst the usual drift/);
  expect(glance).toMatch(/Lean up · lean down1 · 11 without a lean/);
  // one card
  const card = screen.getByRole("article", { name: "1. ALPHA" });
  expect(within(card).getByText("3.4%")).toBeTruthy();
  expect(within(card).getByText(/1\.6× its usual 2\.1% · two sessions in three: 2\.4% to 4\.9%/)).toBeTruthy();
  expect(within(card).getByText("▲ Leans up from the open")).toBeTruthy();
  expect(within(card).getByText(/such leans were right 56% of the time/).textContent).toMatch(/not proven/);
  expect(within(card).getByRole("list", { name: "Lean and trend" }).textContent).toMatch(/▲ Uptrend4 of 5 readings · 12 sessions/);
  expect(card.textContent).toMatch(/Up above₹506\.00Down below₹488\.00Expected open₹502\.75 \(\+0\.55%\)Pivot₹498\.00/);
  expect(card.textContent).toMatch(/Futures OIlong build-up \+4\.2%Delivery52% · 1\.4× avg/);
  expect(within(card).getByText("Closed near the session's high.")).toBeTruthy();
  // every level on one ladder; a level at the same price is one line
  expect(within(card).getByText("Last session's high · 20-session high")).toBeTruthy();
  expect(within(card).getByText(/Resistance: Weekly R1, Round number \(held 58\.4% of its tests, any price 47%\)/)).toBeTruthy();
  fireEvent.click(within(card).getByRole("button", { name: "ALPHA" }));
  expect(onOpen).toHaveBeenCalledWith("ALPHA");
  // a stock without a lean says so, and invents no figure
  const flat = screen.getByRole("article", { name: "3. GAMMA" });
  expect(within(flat).getByText("No lean either way")).toBeTruthy();
  expect(flat.textContent).toMatch(/Futures OInot read/);
  expect(within(flat).queryByText("Expected open")).toBeNull();
  // the next five, the live record, the method
  expect(screen.getByRole("button", { name: "DELTA" })).toBeTruthy();
  const record = screen.getByRole("region", { name: "How the published lists have done" }).textContent;
  expect(record).toMatch(/Sessions the ten moved more2 of 2/);
  expect(record).toMatch(/Leans that were right50% of 6/);
  expect(screen.getByText("beats the usual drift, not yet strictly")).toBeTruthy();
  // the stored history: daily bars, and 5-minute bars (398 in the database and the NIFTY 100's 100)
  expect(screen.getAllByText(/^498 of 500 stocks · to \d+ Dec/)).toHaveLength(2);
  // nothing places an order
  expect(screen.queryByRole("button", { name: /^(Buy|Sell)/ })).toBeNull();
});

test("a superadmin can run the evening job and read the cues again; an admin sees neither button", async () => {
  const { unmount } = render(<MorningTen data={VIEW} error="" reload={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Run the evening job now" }));
  expect(mockApi).toHaveBeenCalledWith("/api/admin/ten/run", { method: "POST" });
  // while one is working the buttons wait; the page says what was started
  await screen.findByText(/Scoring, learning and preparing now/);
  fireEvent.click(screen.getByRole("button", { name: "Read the cues again" }));
  expect(mockApi).toHaveBeenCalledWith("/api/admin/ten/cues", { method: "POST" });
  await screen.findByText("The cues were read again.");
  unmount();
  mockRole = "admin";
  render(<MorningTen data={VIEW} error="" reload={() => {}} />);
  expect(screen.queryByRole("button", { name: "Run the evening job now" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Read the cues again" })).toBeNull();
});

test("no list yet: it says why; a draft says when it is published; old prices and a scored session are said plainly", () => {
  const why = "Not learned yet: the first evening run needs the NIFTY 500's daily history, which fills itself while Zerodha is connected.";
  const { unmount } = render(<MorningTen data={{ ...VIEW, list: null, why, model: null, record: { sessions: 0, note: "No published list has been scored yet." }, stores: { daily: { stocks: 500, kept: 0, to: "" }, wide: null } }} error="" reload={() => {}} />);
  expect(screen.getByText("Not prepared yet")).toBeTruthy();
  expect(screen.getAllByText(why).length).toBeGreaterThan(0);
  expect(screen.getByText("No published list has been scored yet.")).toBeTruthy();
  expect(screen.queryByRole("article")).toBeNull();
  unmount();
  const scored = pick("ALPHA", 1, { outcome: { open: 501, high: 520, low: 499, close: 515, rangePct: 4.19, ocPct: 2.79, leanRight: true, inBand: true, upBroke: true, downBroke: false } });
  render(<MorningTen data={{ ...VIEW, forToday: false, list: { ...LIST, stage: "draft", stale: true, cues: null, publishedAt: null, picks: [scored] } }} error="" reload={() => {}} />);
  expect(screen.getByText(/^Draft · published 8:00 AM/)).toBeTruthy();
  expect(screen.getByText(/Zerodha was not connected after the last session/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Read the cues again" })).toBeNull();
  expect(screen.getByRole("status").textContent).toMatch(/moved 4\.19% high to low \(inside the expected band\) · open to close \+2\.79% · the lean was right · went above ₹506\.00/);
});

test("the ladder: highest first, the last close in its place, every level a positive price", () => {
  const rows = ladderOf(pick("ALPHA", 1));
  for (let k = 1; k < rows.length; k += 1) expect(rows[k - 1].price).toBeGreaterThan(rows[k].price);
  const now = rows.find((r) => r.kind === "is-now");
  expect(now.price).toBe(500);
  expect(now.awayPct).toBe(0);
  expect(rows[0].label).toBe("Pivot R2");
  expect(rows[rows.length - 1].label).toBe("20-session low");
  // a stock with nothing but its close has a ladder of one line
  expect(ladderOf({ close: 100 })).toHaveLength(1);
});
