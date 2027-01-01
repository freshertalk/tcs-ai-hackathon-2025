import React from "react";
import { act, render, screen, within } from "@testing-library/react";
import FirstSight from "./FirstSight";
import { accountNumbers, indexCells, placeInRange, watchSummary } from "./homeData";
import { MONEY_ZONES, markAmounts } from "../privacy";

const mockCalls = [];
let mockAnswers = {};
jest.mock("../api", () => ({
  api: (url, options) => {
    mockCalls.push([url, options]);
    const key = Object.keys(mockAnswers).find((k) => url === k || url.startsWith(`${k}?`));
    return key ? Promise.resolve(mockAnswers[key]) : Promise.resolve({});
  },
}));

// made-up figures: not the market's
const quote = (last, prevClose, extra = {}) => ({ last, prevClose, change: last - prevClose, changePct: ((last - prevClose) / prevClose) * 100, open: prevClose + 1, high: last + 5, low: prevClose - 5, volume: 3461000, avgPrice: prevClose + 2, buyQty: 600, sellQty: 400, ...extra });
const QUOTES = { at: "2026-03-10T05:00:00.000Z", quotes: { ALPHA: quote(110, 100), BETA: quote(95, 100), "NIFTY 50": quote(25100, 25000), "NIFTY BANK": quote(55000, 55500), "INDIA VIX": quote(13, 12.5) } };
const SETUP = {
  lean: { label: "Leaning up", score: 31, agreement: 0.72, readings: 6, of: 6 },
  nifty: { available: true, spot: 25100, side: "above", pivot: 25050, s1: 24950, s2: 24850, r1: 25180, r2: 25290 },
  pcr: { nifty: 1.14, bank: 0.86 },
  maxPain: { nifty: 25000, bank: 55500 },
  flows: { date: "09-Mar-2026", fii: { net: -1843.6 }, dii: { net: 2210.4 } },
  ban: { symbols: ["BETA"] },
  delivery: [{ symbol: "ALPHA", delivPct: 68, vsAvg: 1.6 }],
};
const pos = (symbol, quantity, average, last, extra = {}) => ({ exchange: "NSE", symbol, product: "MIS", quantity, average, last, close: 100, multiplier: 1, buyValue: quantity > 0 ? quantity * average : 0, sellValue: quantity < 0 ? -quantity * average : 0, pnl: quantity * (last - average), ...extra });
const SUMMARY = {
  at: "2026-03-10T05:00:00.000Z",
  errors: {},
  funds: { equity: { net: 61240.5, available: { opening: 100000 }, used: { debits: 38759.5 } } },
  positions: { net: [pos("ALPHA", 40, 105, 108), pos("BETA", -30, 97, 96)] },
  holdings: [{ exchange: "NSE", symbol: "DELTA", quantity: 10, t1: 0, average: 200, last: 220, close: 215, pnl: 200 }],
  orders: [{ id: "1", status: "TRIGGER PENDING", symbol: "ALPHA", exchange: "NSE", product: "MIS", side: "SELL", type: "SL-M", trigger: 104.5, quantity: 40, filled: 0 }],
  trades: [],
  status: { enabled: false, user: "Sample User" },
  squareOff: { ALPHA: { clock: "3:12 PM", min: 912 }, BETA: { clock: "3:12 PM", min: 912 } },
};
const ANSWERS = {
  "/api/admin/market/status": { mode: "kite", marketHours: false, watchlist: ["ALPHA", "BETA", "GAMMA"] },
  "/api/admin/market/quotes": QUOTES,
  "/api/admin/market/context": { session: { open: false }, tide: { score: 11, label: "Slack", summary: "A made-up tide." }, vix: { level: "normal" } },
  "/api/admin/market/alerts": { alerts: [] },
  "/api/admin/market/setup": SETUP,
  "/api/admin/market/expiries": { exchanges: [{ id: "NSE", main: "NIFTY 50", next: { date: "2026-03-17", daysLeft: 7, kind: "weekly" } }] },
  "/api/admin/trading/status": { connected: true, enabled: false },
  "/api/admin/trading/summary": SUMMARY,
};
const settle = async () => {
  for (let i = 0; i < 4; i += 1) await act(async () => Promise.resolve());
};
const ALL = { status: true, market: true, account: true };
const draw = (props) =>
  render(
    <div className="adm">
      <div className="hm">
        <FirstSight own show={ALL} {...props} />
      </div>
    </div>
  );

beforeEach(() => {
  mockCalls.length = 0;
  mockAnswers = { ...ANSWERS };
});

describe("the arithmetic", () => {
  test("the watchlist's count comes from the live quotes; a stock without one is counted but not judged", () => {
    const s = watchSummary(QUOTES, ["ALPHA", "BETA", "GAMMA"]);
    expect([s.count, s.up, s.down, s.withVwap, s.aboveVwap]).toEqual([3, 1, 1, 2, 1]);
    expect(s.average).toBeCloseTo(2.5);
    expect(watchSummary(undefined, undefined)).toMatchObject({ count: 0, average: null });
  });

  test("small helpers", () => {
    expect([placeInRange(110, 100, 120), placeInRange(100, 100, 100), placeInRange(null, 1, 2)]).toEqual([50, 50, null]);
    expect(indexCells({ quotes: {} }).every((c) => c.last === null)).toBe(true);
  });

  test("the account: positions valued at the live price, what protects each, and what needs a look", () => {
    const a = accountNumbers(SUMMARY, QUOTES, Date.parse("2026-03-10T09:20:00.000Z")); // 2:50 PM IST
    expect(a.open.map((p) => [p.symbol, p.last, p.cover])).toEqual([
      ["ALPHA", 110, "covered"],
      ["BETA", 95, "none"],
    ]);
    expect(a.numbers.total).toBe(40 * (110 - 105) + -30 * (95 - 97));
    expect(a.equity).toMatchObject({ available: 61240.5, used: 38759.5, opening: 100000 });
    expect(a.holdings.holdPnl).toBe(200);
    const said = a.attention.map((x) => x.text).join(" | ");
    expect(said).toMatch(/No stop-loss order in today’s order book for BETA/);
    expect(said).toMatch(/ALPHA \(MIS\) is squared off by Zerodha at 3:12 PM, in 22 min/);
    expect(accountNumbers(undefined, QUOTES, 0)).toBeNull();
  });
});

describe("the first screen", () => {
  test("shows the indices, open positions, and the account and the market in a line each — by reading only", async () => {
    draw();
    await settle();
    const idx = screen.getByRole("region", { name: "Market now" });
    expect(idx.textContent).toMatch(/NIFTY 50.*25,100\.00.*BANK NIFTY.*55,000\.00.*INDIA VIX.*13\.00/);
    expect(idx.textContent).toMatch(/Market closed: last prices from Zerodha/);
    // the ideas, the account and the market: a line each, with the way to the page that has all of it
    const sum = screen.getByRole("region", { name: "Ideas, account and market in short" });
    const line = (id) => sum.querySelector(`.hs-row--${id}`);
    expect(line("account").textContent).toMatch(/Margin free ₹61,240\.50 · holdings \+₹200\.00 · today's orders: 0 filled, 1 waiting/);
    expect(line("market").textContent).toMatch(/Tide: Slack · morning lean: Leaning up/);
    expect([...line("market").querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["/vdesk/stock-report?view=research&part=market", "/vdesk/stock-report?view=setup"]);
    expect([...line("account").querySelectorAll("a")].map((a) => a.textContent)).toEqual(["Positions & orders"]);
    const positions = screen.getByRole("region", { name: "Open positions (2)" });
    expect(within(positions).getByText("No stop order")).toBeTruthy();
    expect(within(positions).getByRole("link", { name: "ALPHA" }).getAttribute("href")).toBe("/vdesk/stock-report?s=ALPHA");
    expect(idx.textContent).toMatch(/Your watchlist1▲ 1▼/);
    // the watchlist analysis table is gone, and its two reads with it
    expect(screen.queryByRole("region", { name: "Watchlist analysis" })).toBeNull();
    expect(mockCalls.some(([u]) => /market\/(scan|edge)/.test(u))).toBe(false);
    // nothing but reads: no request carried a method or a body, and no AI route was asked
    expect(mockCalls.every(([, o]) => !o)).toBe(true);
    expect(mockCalls.some(([u]) => u.includes("/ai"))).toBe(false);
  });

  test("Hide amounts stars your own money and leaves the market's prices readable", async () => {
    draw();
    await settle();
    expect(MONEY_ZONES).toContain(".hs-money");
    expect(MONEY_ZONES).toContain(".fs-pos");
    markAmounts(document.querySelector(".adm"));
    const marked = (el) => Boolean(el.closest("[data-pv]"));
    expect(marked(screen.getByText("₹61,240.50"))).toBe(true);
    const row = document.querySelector(".fs-table--pos tbody tr");
    const cell = (label) => row.querySelector(`[data-label="${label}"]`);
    expect(cell("P&L").hasAttribute("data-pv")).toBe(true);
    expect(cell("P&L").querySelector("[data-pv]")).toBeNull(); // starred once, not twice
    for (const label of ["LTP", "Stop order"]) expect(cell(label).hasAttribute("data-pv")).toBe(false);
    expect(document.querySelector(".fs-idx [data-pv]")).toBeNull();
    expect(document.querySelector(".hs-row--market [data-pv]")).toBeNull();
  });

  test("with Zerodha not connected the account says so, and its figures are not asked for", async () => {
    mockAnswers["/api/admin/trading/status"] = { connected: false, enabled: false };
    mockAnswers["/api/admin/market/status"] = { mode: "off", watchlist: ["ALPHA"] };
    mockAnswers["/api/admin/market/quotes"] = { quotes: {}, at: null };
    draw();
    await settle();
    expect(document.querySelector(".hs-row--account").textContent).toMatch(/Zerodha is not connected/);
    expect(screen.getByRole("region", { name: "Market now" }).textContent).toMatch(/Zerodha is not connected: live prices appear after you log in/);
    expect(mockCalls.some(([u]) => u === "/api/admin/trading/summary")).toBe(false);
    expect(screen.queryByRole("region", { name: /Open positions/ })).toBeNull();
  });

  test("in market hours “Trading now” stands first, above the controls and the tabs, also while another part is open", async () => {
    const { container, rerender } = draw({ live: true, controls: <p id="c">controls</p>, row: <p id="r">tabs</p>, end: <p id="e">next day</p> });
    await settle();
    const hm = () => [...container.querySelector(".hm").children].map((x) => x.id || x.className);
    expect(hm()).toEqual(["hm-main hm-lead", "c", "r", "wk-part hm-main"]);
    expect(container.querySelector(".hm-lead [data-fold=cockpit]")).toBeTruthy();
    expect(container.querySelector('[data-part="today"] [data-fold=cockpit]')).toBeNull();
    expect(container.querySelector('[data-part="today"]').lastElementChild.id).toBe("e");
    rerender(<div className="adm"><div className="hm"><FirstSight own show={ALL} controls={<p id="c">controls</p>} /></div></div>);
    await settle();
    expect(hm()).toEqual(["c", "wk-part hm-main"]);
    expect(container.querySelector('[data-part="today"] [data-fold=cockpit]')).toBeTruthy();
  });

  test("the shortlist in a line: each stock with its side, and whether any is proven", async () => {
    mockAnswers["/api/admin/daypicks"] = { oneList: { text: "x", shortlist: [{ symbol: "ALPHA", side: "long", proof: "not proven" }, { symbol: "BETA", side: "short", proof: "losing" }] } };
    draw();
    await settle();
    expect(document.querySelector(".hs-row--ideas p").textContent).toBe("▲ ALPHA, ▼ BETA · none with a proven record yet: watch, or take them on paper");
  });

  test("someone without an account here never asks for one", async () => {
    draw({ own: false });
    await settle();
    expect(document.querySelector(".hs-row--account")).toBeNull();
    expect(mockCalls.some(([u]) => u.startsWith("/api/admin/trading"))).toBe(false);
    expect(screen.getByRole("region", { name: "Market now" })).toBeTruthy();
  });

  test("blocks switched off under Customize are not drawn and read nothing", async () => {
    draw({ show: { status: true, market: false, account: false } });
    await settle();
    expect(screen.queryByRole("region")).toBeNull();
    expect(mockCalls).toHaveLength(0);
  });
});
