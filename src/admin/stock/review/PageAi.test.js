import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import PageAi from "./PageAi";
import ScreenerInsights from "./insights/Screener";
import SetupInsights from "./insights/Setup";
import PositionsInsights from "./insights/Positions";
import CalendarInsights from "./insights/Calendar";
import StockInsights from "./insights/Stock";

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
      lead: { id: "nvidia", name: "NVIDIA", model: "m1", free: true }, auto: true,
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

test("1 Jan 2027: a paid default model is the one chosen; it waits for a press, and the press names no company", async () => {
  const [nv, an] = data.ai.choices.companies;
  const lead = { id: "anthropic", name: "Anthropic", model: "c1", free: false };
  const d = { ai: { review: null, running: false, choices: { ready: true, lead, auto: false, companies: [{ ...an, models: [...an.models, { id: "c2", name: "Claude two" }] }, nv] } } };
  const onDone = jest.fn();
  mockApi.mockClear();
  render(<PageAi page="advisor" data={d} onDone={onDone} />);
  expect(screen.getByLabelText("Company").value).toBe("anthropic");
  expect(screen.getByRole("option", { name: "Anthropic · default (paid)" })).toBeTruthy();
  expect(screen.getByText("Press the button to have the AI read this board.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /paid/ }));
  await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  expect(mockApi).toHaveBeenLastCalledWith("/api/admin/review/advisor/ai", { method: "POST", body: { index: "" } });
  // another model of the same company is asked by name
  fireEvent.change(screen.getByLabelText("Model"), { target: { value: "c2" } });
  fireEvent.click(screen.getByRole("button", { name: /paid/ }));
  await waitFor(() => expect(onDone).toHaveBeenCalledTimes(2));
  expect(mockApi).toHaveBeenLastCalledWith("/api/admin/review/advisor/ai", { method: "POST", body: { index: "", provider: "anthropic", model: "c2" } });
});

test("the charts count breadth and RSI from the board", () => {
  render(<ScreenerInsights breadth={{ advances: 3, declines: 1, unchanged: 0 }} rows={[{ symbol: "X", changePct: 1.2, rsi: 72, vsVwapPct: 0.4 }, { symbol: "Y", changePct: -0.8, rsi: 25, vsVwapPct: -0.2 }]} />);
  expect(screen.getByRole("img", { name: /Breadth: Advancing 3, Declining 1/ })).toBeTruthy();
  expect(screen.getByRole("img", { name: /RSI spread: < 30 1, .*≥ 70 1/ })).toBeTruthy();
});

test("the setup and book charts: build-ups, flows, the P&L by position and holdings by value", () => {
  const setup = { build: { counts: {}, lists: { "long build-up": [{ symbol: "ALFA", changePct: 2.1, oiChangePct: 9.4 }], "short build-up": [{ symbol: "GAMMA", changePct: -1.8, oiChangePct: 6.2 }] } }, delivery: [{ symbol: "BETA", delivPct: 68.2, vsAvg: 1.6, changePct: 1.1 }], ban: { symbols: ["GAMMA"] } };
  const { container: cs, unmount: us } = render(<SetupInsights d={setup} />);
  expect(cs.textContent).toMatch(/ALFA\+2\.10% · OI \+9\.4%GAMMA−1\.80% · OI \+6\.2% · in the F&O ban/);
  expect(cs.textContent).toMatch(/BETA68\.2% · 1\.6×/);
  us();
  // nothing stands out: no empty card
  expect(render(<SetupInsights d={{ build: null, delivery: [] }} />).container.innerHTML).toBe("");
  render(<PositionsInsights positions={[{ symbol: "A", product: "MIS", quantity: 5, pnl: 400 }, { symbol: "B", product: "CNC", quantity: -2, pnl: -150 }]} holdings={[{ symbol: "H", current: 1000, pnlPct: 5 }]} />);
  expect(screen.getByText("+₹400")).toBeTruthy();
  expect(screen.getByRole("img", { name: /Holdings by value: H 100/ })).toBeTruthy();
  // 30 Dec 2026: with nothing to draw there is no card of empty rings
  expect(render(<PositionsInsights positions={[{ symbol: "A", product: "MIS", quantity: 5, pnl: 0 }]} />).container.innerHTML).toBe("");
});

test("the Calendar charts: the next expiry on each exchange, holidays ahead, and your results by kind of day", () => {
  const cal = {
    today: "2026-11-28",
    expiries: [{ date: "2026-12-01", kind: "weekly", exchange: "NSE", daysLeft: 3 }, { date: "2026-12-04", kind: "weekly", exchange: "BSE", daysLeft: 6 }, { date: "2026-12-29", kind: "monthly", exchange: "NSE", daysLeft: 31 }],
    holidays: [{ date: "2026-12-25", name: "Christmas", daysAway: 27 }],
    stats: { byType: { monthly: { trades: 2, wins: 1, days: 2, net: -400, perTrade: -200, winPct: 50 }, weekly: { trades: 0 }, normal: { trades: 4, wins: 3, days: 3, net: 900, perTrade: 225, winPct: 75 } }, byWeekday: [{ day: "Monday", trades: 3, winPct: 67 }] },
  };
  render(<CalendarInsights cal={cal} />);
  expect(screen.getByText(/3 expiries on 3 days · 1 exchange holiday in 30 days/)).toBeTruthy();
  expect(screen.getByText("NSE monthly")).toBeTruthy();
  expect(screen.getByText("Christmas")).toBeTruthy();
  expect(screen.getByText("−₹200 a trade")).toBeTruthy();
  expect(screen.getByText("+₹900")).toBeTruthy();
  expect(screen.getByText("67% · 3 trades")).toBeTruthy();
});

test("the Desk's stock charts: score by group, setups, nearest levels, momentum and the event days ahead", () => {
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
