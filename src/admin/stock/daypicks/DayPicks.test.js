import React from "react";
import { render, screen, fireEvent, within } from "@testing-library/react";
import DayPicks from "./DayPicks";

const mockApi = jest.fn();
// the test runner resets mocks before each test: the answer is set again every time
beforeEach(() => mockApi.mockImplementation(() => Promise.resolve({})));
jest.mock("../../api", () => ({ api: (...a) => mockApi(...a) }));
jest.mock("../../auth", () => ({ useAuth: () => ({ user: { role: "superadmin" } }) }));
jest.mock("../../visible", () => ({ everyVisible: () => () => {} }));
jest.mock("../analyzer/liveTicks", () => ({ useLiveTicks: () => ({ slow: { ALPHA: { last: 512, changePct: 2.4 } }, state: "live" }) }));

const pick = (symbol, side, rank) => ({
  symbol,
  side,
  rank,
  score: 78,
  price: 505,
  changePct: 1.2,
  chance: 57,
  chanceProven: false,
  band: { id: "a", label: "Strong (70+)", past: { n: 120, winPct: 54, avgR: 0.12, up15Pct: 56 } },
  data: { rsi: 66, macdHist: 0.4, adx: 31, rvol: 2.3, vsVwapPct: side === "long" ? 0.6 : -0.6, vwap: 502, mom15Pct: 0.8, fromOpenPct: 1.4, rangeAtr: 1.1, build: { kind: "long build-up", oiChangePct: 4.2 }, buyShare: 0.63 },
  plan: { entry: 505, stop: 501, target: 511, target2: 515, riskPct: 0.79, wall: { price: 508, names: ["R1", "Yesterday's high"] } },
  levels: { above: [{ price: 508, names: ["R1"], strength: 2, awayPct: 0.6 }], below: [{ price: 502, names: ["VWAP"], strength: 1, awayPct: -0.6 }] },
  reasons: [{ id: "momentum", text: "+0.80% in 15 minutes: fast for this stock, up." }],
  against: [{ id: "rsi", text: "Late in the day." }],
  forecast: { h5: { lean: "up", pUp: 0.61, price: 506 }, h15: { lean: "down", pUp: 0.4, price: 503 } },
  record: { n: 3, wins: 2, totalR: 1.2 },
  call: { symbol, side, clock: "10:05", entry: 505, stop: 501, target: 511, live: { last: 507, hit: null }, outcome: null },
});

const DATA = {
  phase: { id: "open", label: "Market open" },
  connected: true,
  job: null,
  stale: false,
  callsDate: "2026-11-30",
  snap: { at: "2026-11-30T05:00:00Z", date: "2026-11-30", counts: { universe: 500, liquid: 180, read: 40, qualified: 2 }, market: { adv: 300, dec: 180, flat: 20, avgFromOpenPct: 0.2, nifty: { changePct: 0.3 } }, list: [pick("ALPHA", "long", 1), pick("BETA", "short", 2)], watch: [{ symbol: "GAMMA", side: "long", score: 38, why: "Volume 1.4× its usual." }] },
  calls: [{ id: "1", symbol: "ALPHA", side: "long", clock: "10:05", entry: 505, stop: 501, target: 511, live: { last: 507, hit: null }, outcome: null, forecast: { h15: { lean: "up" } } }, { id: "2", symbol: "BETA", side: "short", clock: "09:45", entry: 300, stop: 303, target: 295.5, live: null, outcome: { result: "target", netR: 1.4, ret5: 0.2, ret15: -0.1, fc15: false }, forecast: null }],
  candidates: [],
  record: { total: { n: 24, winPct: 58, avgR: 0.21, up5Pct: 61, up15Pct: 55 }, forecast15: { n: 20, rightPct: 60 }, forecast5: { n: 20, rightPct: 55 }, days: [{ date: "2026-11-27", n: 6, wins: 4, totalR: 2.1 }] },
  model: { trainedAt: "2026-11-29T11:00:00Z", samples: 52000, stocks: 100, sessions: 240, from: "2025-11-28", to: "2026-11-27", testFrom: "2026-08-28", liveCalls: 0, proven: false, bands: [{ id: "a", label: "Strong (70+)", n: 900, winPct: 53, avgR: 0.08, up15Pct: 55 }], evaluation: { topModel: { n: 300, winPct: 52, avgR: 0.05, up15Pct: 54 }, topRules: { n: 300, winPct: 51, avgR: 0.06, up15Pct: 53 }, all: { n: 9000, winPct: 46, avgR: -0.04, up15Pct: 50 } } },
  learning: { factors: {} },
  rules: { eligible: "Eligible rule.", call: "Call rule.", check: "Checked on 1-minute bars." },
};

test("first sight: breadth, counts, the record; each pick with its live price, plan, forecasts, reasons and call state", async () => {
  const onOpen = jest.fn();
  render(<DayPicks data={DATA} error="" reload={() => {}} onOpen={onOpen} />);
  expect(screen.getByText("300 up")).toBeTruthy();
  expect(screen.getByText("Listed now").closest("li").textContent).toMatch(/1 long · 1 short58% of 24 calls made money/);
  const card = screen.getByRole("article", { name: "ALPHA long" });
  expect(within(card).getAllByText("₹512.00")).toHaveLength(2); // the live tick (header and the level ladder), not the scan price
  expect(within(card).getByText("▲ up 61%")).toBeTruthy();
  expect(within(card).getByText("▼ down 60%")).toBeTruthy();
  expect(within(card).getByText(/Several levels before the target/)).toBeTruthy();
  expect(within(card).getByText(/Past calls on ALPHA: 3, 2 won/)).toBeTruthy();
  expect(within(card).getByText(/Called 10:05 · open \+1.75R/)).toBeTruthy(); // (512 − 505) ÷ 4
  expect(within(card).getByText(/such calls: 54% made money/)).toBeTruthy(); // the model is not proven, so the measured past is shown
  // the verified calls
  expect(screen.getByText(/Target hit · \+1.40R/)).toBeTruthy();
  expect(screen.getByText("✗ wrong")).toBeTruthy();
  fireEvent.click(within(card).getByRole("button", { name: "ALPHA" }));
  expect(onOpen).toHaveBeenCalledWith("ALPHA");
  // the owner can scan now
  fireEvent.click(screen.getByRole("button", { name: "Scan now" }));
  expect(mockApi).toHaveBeenCalledWith("/api/admin/daypicks/refresh", { method: "POST" });
  // nothing places an order
  expect(screen.queryByRole("button", { name: /^(Buy|Sell)/ })).toBeNull();
});

test("before the open: the candidates to watch, and no AI review when there is nothing to review", () => {
  render(<DayPicks data={{ ...DATA, phase: { id: "pre", label: "Pre-market" }, snap: null, calls: [], candidates: [], model: null }} error="" reload={() => {}} />);
  expect(screen.getByText("No list for this session yet")).toBeTruthy();
  expect(screen.getByText("Not trained")).toBeTruthy();
  expect(screen.queryByText("AI review")).toBeNull();
});

test("28 Dec 2026: a pick from a strength band that lost money after costs says so on the card, not only in a tip", () => {
  const list = DATA.snap.list.map((x) => ({ ...x, band: { ...x.band, past: { n: 300, winPct: 44, avgR: -0.06, up15Pct: 50 } } }));
  const { container } = render(<DayPicks data={{ ...DATA, snap: { ...DATA.snap, list } }} error="" reload={() => {}} />);
  expect(container.querySelector(".sd-score__past").textContent).toMatch(/44% made money, −0\.06R/);
});

test("30 Dec 2026: what such calls have been worth stands above the list, by side; a losing side's picks are to watch only", () => {
  const list = [{ ...DATA.snap.list[1], rank: 1, watch: false }, { ...DATA.snap.list[0], rank: 2, watch: true }];
  const record = { ...DATA.record, longs: { n: 222, winPct: 37, avgR: -0.196, days: 16, t: -2.4, word: "loses" }, shorts: { n: 98, winPct: 57, avgR: 0.283, days: 16, t: 1.7, word: "unproven" }, beyond: { n: 320, days: 16, avgPct: -0.031, beatPct: 47, t: -0.8 } };
  const model = { ...DATA.model, evaluation: { ...DATA.model.evaluation, topRules: { n: 1200, winPct: 40, avgR: -0.18, up15Pct: 49 } } };
  render(<DayPicks data={{ ...DATA, snap: { ...DATA.snap, list }, record, model }} error="" reload={() => {}} />);
  const worth = screen.getByRole("region", { name: "What such calls have been worth" });
  expect(worth.textContent).toMatch(/A list to watch, not to follow\./);
  expect(within(worth).getByText("Past sessions, replayed").closest("li").textContent).toMatch(/−0\.18Ra call after costs · 1,200 calls/);
  expect(within(worth).getByText("Longs, last 20 sessions").closest("li").textContent).toMatch(/−0\.20R222 calls · lost money/);
  expect(within(worth).getByText("Shorts, last 20 sessions").closest("li").textContent).toMatch(/\+0\.28R98 calls · not proven/);
  expect(within(worth).getByText("Beyond NIFTY's own move").closest("li").textContent).toMatch(/−0\.03%a call before costs · better than NIFTY 47% of 320 · chance explains it/);
  expect(within(screen.getByRole("article", { name: "ALPHA long" })).getByText(/LONG · watch only/)).toBeTruthy();
  expect(within(screen.getByRole("article", { name: "BETA short" })).queryByText(/watch only/)).toBeNull();
});

test("30 Dec 2026: the three lists told as one: a stock they disagree on has no rank and says leave it; each list shows its own record", () => {
  const agree = { status: "agree", side: "long", act: false, text: "LONG on 2 of 3 lists; watch only: none of them is proven to make money." };
  const split = { status: "disagree", side: null, act: false, text: "Lists disagree: leave it (Stocks of the Day short, Ten at 8 AM long)." };
  const list = [{ ...DATA.snap.list[0], agree }, { ...DATA.snap.list[1], rank: null, agree: split }];
  const oneList = { of: 3, text: "1 stock is on more than one list the same way; the lists disagree on BETA: leave it.", split: ["BETA"], lists: [{ id: "day", name: "Stocks of the Day", n: 2, text: "43% of 320 picks made money, −0.049R each after costs, 22 days: has lost money" }], shortlist: [{ rank: 1, symbol: "ALPHA", ...agree }] };
  render(<DayPicks data={{ ...DATA, snap: { ...DATA.snap, list }, oneList }} error="" reload={() => {}} />);
  const beta = screen.getByRole("article", { name: "BETA short" });
  expect(beta.querySelector(".sd-rank").textContent).toBe("–");
  expect(beta.querySelector(".sd-side").textContent).toMatch(/SHORT · lists disagree/);
  expect(beta.className).toMatch(/is-watch/);
  expect(within(beta).getByText(split.text)).toBeTruthy();
  expect(within(screen.getByRole("article", { name: "ALPHA long" })).getByText(agree.text)).toBeTruthy();
  expect(screen.getByText(/has lost money$/).closest("tr").textContent).toMatch(/^Stocks of the Day \(2\) 43%/);
});

test("while the measure of such calls is falling the list says No trade, first and on every card", () => {
  const list = DATA.snap.list.map((x) => ({ ...x, watch: true }));
  render(<DayPicks data={{ ...DATA, hold: { text: "No trade: it fell." }, snap: { ...DATA.snap, list } }} error="" reload={() => {}} onOpen={() => {}} />);
  expect(screen.getByRole("status").textContent).toBe("No trade: it fell.");
  expect(within(screen.getByRole("article", { name: "ALPHA long" })).getByText(/LONG · watch only/)).toBeTruthy();
});
