import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import FirstSight from "./FirstSight";
import { boardBreadth, buildParts, movers, sparkOf, topPicks } from "./pulse";
import { holdingMix } from "./AccountPanels";

const mockCalls = [];
let mockAnswers = {};
jest.mock("../api", () => ({
  api: (url, options) => {
    mockCalls.push([url, options]);
    const key = Object.keys(mockAnswers).find((k) => url === k || url.startsWith(`${k}?`) || url.startsWith(`${k}/`));
    return key ? Promise.resolve(mockAnswers[key]) : Promise.resolve({});
  },
}));
jest.mock("../stock/analyzer/liveTicks", () => ({ useLiveTicks: () => ({ slow: {} }) }));

// made-up figures: not the market's
const row = (symbol, changePct, extra = {}) => ({ symbol, last: 100 + changePct, changePct, rsi: 50 + changePct * 5, vsVwapPct: changePct / 2, relTurnover: 1 + Math.abs(changePct), ...extra });
const BOARD = { ready: true, live: true, rows: [row("ALPHA", 4.2), row("BETA", -3.1), row("GAMMA", 1.1), row("DELTA", 0)] };
const CONTEXT = { available: true, session: { open: true }, tide: { score: 42, label: "Rising", summary: "A made-up tide." }, sectors: [{ name: "IT", changePct: 1.4 }, { name: "Auto", changePct: -0.6 }], items: [{ id: "gift", name: "GIFT Nifty", group: "world", available: true, last: 25120, changePct: 0.31 }], notes: ["A made-up note to watch."] };
const SETUP = { prevBuild: { counts: { "long build-up": 20, "short covering": 10, "long unwinding": 5, "short build-up": 8 }, lists: { "long build-up": [{ symbol: "ALPHA" }] } }, nifty: { available: true, spot: 25100, walls: { put: 25000, call: 25300, maxPain: 25100 } }, pcr: { nifty: 1.14 } };
const PICKS = {
  phase: { label: "Market open", id: "open" },
  connected: true,
  stale: false,
  snap: { at: "2026-03-10T05:00:00Z", list: [{ symbol: "ALPHA", side: "long", score: 78, price: 104, changePct: 4.2, plan: { entry: 104, stop: 102, target: 107 }, forecast: { h15: { lean: "up" } } }, { symbol: "BETA", side: "short", score: 66, price: 97, changePct: -3.1, plan: { entry: 97, stop: 99, target: 94 } }] },
  candidates: [],
  record: { total: { n: 25, winPct: 56, avgR: 0.18 } },
};
const CANDLES = { candles: [{ t: "2026-03-09T15:25:00+0530", c: 25000 }, { t: "2026-03-10T09:15:00+0530", c: 25040 }, { t: "2026-03-10T09:20:00+0530", c: 25090 }] };
const SOCIAL = { items: 4, mood: { score: 30, label: "Positive" }, events: [{ sentiment: 0.6 }, { sentiment: -0.5 }, { sentiment: 0 }], radar: [{ symbol: "ALPHA", mentions: 3, tone: "bullish" }], alerts: [] };
const ANSWERS = {
  "/api/admin/market/status": { mode: "kite", marketHours: true, watchlist: [] },
  "/api/admin/market/quotes": { quotes: { "NIFTY 50": { last: 25100, prevClose: 25000, change: 100, changePct: 0.4, high: 25110, low: 25010, open: 25040 } } },
  "/api/admin/market/context": CONTEXT,
  "/api/admin/market/setup": SETUP,
  "/api/admin/market/candles": CANDLES,
  "/api/admin/market/screener/board": BOARD,
  "/api/admin/social/digest": SOCIAL,
  "/api/admin/daypicks": PICKS,
  "/api/admin/review/home": { ai: { review: { summary: "A made-up briefing.", best: [{ symbol: "ALPHA", why: "strong" }], avoid: [], repeating: [], rules: ["Keep stops."], checklist: [] }, by: { company: "NVIDIA", model: "x/free-model", free: true, auto: true }, at: "2026-03-10T05:00:00Z", current: true, choices: { companies: [{ id: "nvidia", name: "NVIDIA", free: true, model: "x/free-model", models: [{ id: "x/free-model", name: "Free model" }] }], free: { id: "nvidia" } } } },
};
const settle = async () => {
  for (let i = 0; i < 6; i += 1) await act(async () => Promise.resolve());
};
const SHOW = { status: true, market: true, account: false, briefing: true, picks: true, analytics: true };

beforeEach(() => {
  mockCalls.length = 0;
  mockAnswers = { ...ANSWERS };
  window.open = jest.fn();
});

describe("the arithmetic", () => {
  test("breadth, movers, build-ups and the index line", () => {
    const b = boardBreadth(BOARD);
    expect([b.advances, b.declines, b.unchanged, b.aboveVwap]).toEqual([2, 1, 1, 2]);
    expect(b.rsi.map((x) => x.value)).toEqual([0, 1, 2, 0, 1]);
    const m = movers(BOARD, 2);
    expect([m.gainers.map((x) => x.symbol), m.losers.map((x) => x.symbol), m.unusual[0].symbol]).toEqual([["ALPHA", "GAMMA"], ["BETA"], "ALPHA"]);
    expect(buildParts(SETUP)).toMatchObject({ now: false, parts: [{ value: 20 }, { value: 10 }, { value: 5 }, { value: 8 }] });
    expect(sparkOf(CANDLES, { last: 25100, today: "2026-03-10" })).toMatchObject({ prev: 25000, points: [{ v: 25040 }, { v: 25100 }] });
    // an earlier day's line is left as it closed
    expect(sparkOf(CANDLES, { last: 1, today: "2026-03-11" }).points[1].v).toBe(25090);
    expect(boardBreadth({ ready: false, rows: [] })).toBeNull();
  });

  test("the holdings mix gives shares only, the rest together", () => {
    const rows = ["A", "B", "C", "D", "E", "F", "G"].map((symbol, i) => ({ symbol, current: 70 - i * 10 + 10 }));
    const mix = holdingMix(rows);
    expect(mix.map((x) => x.id)).toEqual(["A", "B", "C", "D", "E", "others"]);
    expect(mix.reduce((a, x) => a + x.value, 0)).toBeGreaterThanOrEqual(99);
  });

  test("today's picks: the best of each side; before the open the candidates", () => {
    expect(topPicks(PICKS).picks.map((x) => x.symbol)).toEqual(["ALPHA", "BETA"]);
    // 30 Dec 2026: a side whose calls have lost money stands second
    expect(topPicks({ ...PICKS, record: { longs: { n: 200, avgR: -0.2, word: "loses" } } }).picks.map((x) => x.symbol)).toEqual(["BETA", "ALPHA"]);
    expect(topPicks({ ...PICKS, stale: true, candidates: [{ symbol: "GAMMA" }] })).toMatchObject({ picks: [], candidates: [{ symbol: "GAMMA" }] });
    const split = { ...PICKS, snap: { ...PICKS.snap, list: PICKS.snap.list.map((x) => (x.symbol === "BETA" ? { ...x, rank: null, agree: { status: "disagree" } } : x)) } };
    expect(topPicks(split)).toMatchObject({ picks: [{ symbol: "ALPHA" }], split: ["BETA"] }); // the lists disagree: not among the best
    expect(topPicks({})).toBeNull();
  });
});

test("upfront: index lines, the free AI briefing, today's picks with their plan and the market's charts — by reading only", async () => {
  render(
    <div className="adm">
      <div className="hm">
        <FirstSight own={false} show={SHOW} />
      </div>
    </div>
  );
  await settle();
  expect(screen.getByRole("img", { name: /NIFTY 50 through the day/ })).toBeTruthy();
  expect(screen.getByRole("img", { name: /Market tide \+42 of 100: Rising/ })).toBeTruthy();
  // 13 Dec 2026: the briefing, the picks, the ten and the 7:30 analysis are one section, a tab each — all four are read
  // at once (the panels stay mounted), and a press shows the one you want
  const ideas = screen.getByRole("tablist", { name: "Today’s ideas" });
  expect(within(ideas).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Today’s shortlist", "Stocks of the Day", "Ten at 8 AM", "7:30 AM AI", "AI briefing"]);
  fireEvent.click(within(ideas).getByRole("tab", { name: "AI briefing" }));
  const brief = screen.getByRole("region", { name: "AI market briefing" });
  expect(brief.textContent).toMatch(/A made-up briefing\./);
  expect(brief.textContent).toMatch(/NVIDIA · free-model · free · by itself/);
  expect(within(brief).getByText("Rules for today, checks before entry")).toBeTruthy();
  fireEvent.click(within(ideas).getByRole("tab", { name: "Stocks of the Day" }));
  expect(screen.queryByRole("region", { name: "AI market briefing" })).toBeNull();
  const picks = screen.getByRole("region", { name: "Stocks of the Day" });
  const alpha = within(picks).getByRole("listitem", { name: "ALPHA long" });
  expect(alpha.textContent).toMatch(/Entry104\.00Stop102\.00Target107\.00/);
  expect(alpha.textContent).toMatch(/▲ up/);
  expect(picks.textContent).toMatch(/25 calls checked, 56% made money/);
  const charts = screen.getByRole("region", { name: "Market analytics" });
  for (const title of ["Market breadth", "Sectors today", "Top gainers", "Top losers", "Futures build-up", "Option walls", "World cues", "News mood"]) expect(within(charts).getByRole("article", { name: title })).toBeTruthy();
  expect(charts.textContent).toMatch(/A made-up note to watch\./);
  fireEvent.click(within(within(charts).getByRole("article", { name: "Top gainers" })).getByRole("button", { name: "ALPHA" }));
  expect(window.open).toHaveBeenCalledWith("/vdesk/stock-report?s=ALPHA", "_blank", "noopener,noreferrer");
  // reads only: no AI press, nothing posted, no order
  expect(mockCalls.every(([, o]) => !o)).toBe(true);
  expect(screen.queryByRole("button", { name: /^(Buy|Sell)/ })).toBeNull();
});

test("switched off under Customize, the briefing, picks and charts ask nothing", async () => {
  render(<FirstSight own={false} show={{ ...SHOW, briefing: false, picks: false, analytics: false }} />);
  await settle();
  expect(mockCalls.some(([u]) => /review\/home|daypicks|screener|social|\/ten/.test(u))).toBe(false);
  expect(screen.queryByRole("region", { name: "Market analytics" })).toBeNull();
});
