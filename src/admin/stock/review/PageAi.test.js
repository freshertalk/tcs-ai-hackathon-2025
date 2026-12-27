import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import PageAi from "./PageAi";
import { AdvisorInsights, ScreenerInsights } from "./Insights";

const mockApi = jest.fn(() => Promise.resolve({}));
jest.mock("../../api", () => ({ api: (...a) => mockApi(...a) }));

const data = {
  records: { TCS: { trades: 4, wins: 1, net: -2300, repeats: 2, habits: [{ id: "x", title: "Held a loser past the stop", onThisStock: 3, ever: 5 }] } },
  ai: {
    review: { summary: "Breadth is weak.", best: [{ symbol: "INFY", why: "grade A long" }], avoid: [{ symbol: "TCS", why: "no edge" }], repeating: [{ symbol: "TCS", habit: "Held a loser", times: "5th time", fix: "Respect the stop" }], rules: ["One trade at a time"], checklist: ["Stop placed"] },
    by: { company: "NVIDIA", model: "meta/llama", free: true, auto: true },
    at: "2026-11-28T04:00:00Z",
    current: true,
    choices: {
      free: { id: "nvidia" },
      companies: [
        { id: "nvidia", name: "NVIDIA", free: true, model: "m1", models: [{ id: "m1", name: "Model one" }] },
        { id: "anthropic", name: "Anthropic", free: false, model: "c1", models: [{ id: "c1", name: "Claude" }] },
      ],
    },
  },
};

test("the review shows the AI's picks, repeats with counts, and a paid model runs only on a press", async () => {
  const onDone = jest.fn();
  render(<PageAi page="advisor" data={data} onDone={onDone} />);
  expect(screen.getByText("Breadth is weak.")).toBeTruthy();
  expect(screen.getByText(/5th time/)).toBeTruthy();
  expect(screen.getByText(/3× here, 5× in all · repeating/)).toBeTruthy();
  expect(mockApi).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Company"), { target: { value: "anthropic" } });
  fireEvent.click(screen.getByRole("button", { name: /paid/ }));
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(mockApi).toHaveBeenCalledWith("/api/admin/review/advisor/ai", { method: "POST", body: { index: "", provider: "anthropic", model: "c1" } });
});

test("the charts count grades, breadth and RSI from the board", () => {
  const best = (grade, side, kind) => ({ grade, side, kind, winPct: 60, expR: 0.4, n: 30 });
  render(<AdvisorInsights rows={[{ symbol: "A1", available: true, best: best("A", "long", "day") }, { symbol: "B1", available: true, best: best("B", "short", "swing") }, { symbol: "N1", available: true, best: null }]} />);
  expect(screen.getByRole("img", { name: /Grades today: A · proven 1, B · promising 1, No edge 1/ })).toBeTruthy();
  render(<ScreenerInsights breadth={{ advances: 3, declines: 1, unchanged: 0 }} rows={[{ symbol: "X", changePct: 1.2, rsi: 72, vsVwapPct: 0.4 }, { symbol: "Y", changePct: -0.8, rsi: 25, vsVwapPct: -0.2 }]} />);
  expect(screen.getByRole("img", { name: /Breadth: Advancing 3, Declining 1/ })).toBeTruthy();
  expect(screen.getByRole("img", { name: /RSI spread: < 30 1, .*≥ 70 1/ })).toBeTruthy();
});

test("the setup and book charts: build-ups, flows, products, orders and holdings by value", () => {
  const { SetupInsights, PositionsInsights } = require("./Insights");
  render(<SetupInsights d={{ lean: { label: "Mildly up", votes: [{ id: "nifty", label: "NIFTY vs pivot", vote: 0.5, why: "above" }] }, build: { counts: { "long build-up": 30, "short covering": 10, "short build-up": 5, "long unwinding": 5 }, lists: {} }, flows: { fii: { net: -1200 }, dii: { net: 900 } }, delivery: [], ban: { symbols: ["GAMMA"] } }} />);
  expect(screen.getByText(/80% of F&O futures building up or covering · 1 in the F&O ban/)).toBeTruthy();
  expect(screen.getByText("−₹1,200 cr")).toBeTruthy();
  render(<PositionsInsights positions={[{ symbol: "A", product: "MIS", quantity: 5, pnl: 400 }, { symbol: "B", product: "CNC", quantity: -2, pnl: -150 }]} holdings={[{ symbol: "H", current: 1000, pnlPct: 5 }]} orders={[{ status: "COMPLETE" }, { status: "REJECTED" }]} />);
  expect(screen.getByText("+₹400")).toBeTruthy();
  expect(screen.getByRole("img", { name: /Open positions by product: MIS · intraday 1, CNC · delivery 1/ })).toBeTruthy();
  expect(screen.getByRole("img", { name: /Orders today: Complete 1, Rejected 1/ })).toBeTruthy();
  expect(screen.getByRole("img", { name: /Holdings by value: H 100/ })).toBeTruthy();
});

test("the Calendar charts: expiries by kind and exchange, holidays ahead, and your results by kind of day", () => {
  const { CalendarInsights } = require("./Insights");
  const cal = {
    today: "2026-11-28",
    expiries: [{ date: "2026-12-01", kind: "weekly", exchange: "NSE", daysLeft: 3 }, { date: "2026-12-04", kind: "weekly", exchange: "BSE", daysLeft: 6 }, { date: "2026-12-29", kind: "monthly", exchange: "NSE", daysLeft: 31 }],
    holidays: [{ date: "2026-12-25", name: "Christmas", daysAway: 27 }],
    stats: { byType: { monthly: { trades: 2, wins: 1, days: 2, net: -400, perTrade: -200, winPct: 50 }, weekly: { trades: 0 }, normal: { trades: 4, wins: 3, days: 3, net: 900, perTrade: 225, winPct: 75 } }, byWeekday: [{ day: "Monday", trades: 3, winPct: 67 }] },
  };
  render(<CalendarInsights cal={cal} />);
  expect(screen.getByRole("img", { name: /Expiries by kind: Weekly 2, Monthly 1/ })).toBeTruthy();
  expect(screen.getByText("Christmas")).toBeTruthy();
  expect(screen.getByText("−₹200 a trade")).toBeTruthy();
  expect(screen.getByText("+₹900")).toBeTruthy();
  expect(screen.getByText("67% · 3 trades")).toBeTruthy();
});

test("the Desk's stock charts: score by group, setups, nearest levels, momentum and the event days ahead", () => {
  const { StockInsights } = require("./Insights");
  const a = {
    score: { value: 34, label: "Bullish", factors: [{ group: "Trend", points: 20, max: 30 }, { group: "Momentum", points: -5, max: 30 }] },
    levels: { atr: { pctOfPrice: 1.8 }, supports: [{ price: 95, touches: 3 }], resistances: [{ price: 110, touches: 2 }], week52: { positionPct: 64 } },
    setups: [{ triggered: true, met: 3, total: 3 }, { triggered: false, met: 2, total: 3 }, { triggered: false, met: 0, total: 3 }],
    indicators: { rsi14: 61.2, adx: 27 },
  };
  render(<StockInsights symbol="ABC" a={a} price={100} events={[{ date: "2026-12-01", label: "NSE weekly expiry", daysAway: 3 }, { date: "2026-12-01", label: "Results", daysAway: 3 }]} />);
  expect(screen.getByText(/score \+34 \(Bullish\) · 1 setup on, 1 one condition away · a usual day moves 1.8%/)).toBeTruthy();
  expect(screen.getByText("+20 of 30")).toBeTruthy();
  expect(screen.getByText("−5.00% · 3 touches")).toBeTruthy();
  expect(screen.getByText("27.0 trending")).toBeTruthy();
  expect(screen.getByText("NSE weekly expiry · Results")).toBeTruthy();
});

test("28 Dec 2026: another index puts the last review away, and a late answer for it is dropped", async () => {
  const waits = {};
  mockApi.mockImplementation((url) => new Promise((r) => { waits[url] = r; }));
  const { usePageReview } = require("./PageAi");
  const Probe = ({ index }) => {
    const [d] = usePageReview("screener", { index });
    return <p>{d ? d.name : "nothing yet"}</p>;
  };
  const { rerender } = render(<Probe index="NIFTY 50" />);
  rerender(<Probe index="NIFTY BANK" />);
  const [first, second] = Object.keys(waits);
  expect(second).toContain("BANK");
  await require("@testing-library/react").act(async () => {
    waits[second]({ name: "the bank review" });
    waits[first]({ name: "the late one" });
  });
  expect(screen.getByText("the bank review")).toBeTruthy();
  rerender(<Probe index="NIFTY IT" />);
  expect(screen.getByText("nothing yet")).toBeTruthy();
});
