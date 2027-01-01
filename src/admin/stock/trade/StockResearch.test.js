import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import StockResearch from "./StockResearch";

// made-up figures only
const mockCalls = [];
const DOSSIER = {
  symbol: "ALPHA",
  asOf: "2026-11-27T10:00:00.000Z",
  missing: ["the early calls is not available"],
  quote: { last: 110, prevClose: 100, changePct: 10, open: 101, high: 112, low: 99, vwap: 105, volume: 2500000, buyQty: 600, sellQty: 400, upperCircuit: 120, lowerCircuit: 90 },
  session: { liveCall: null, verdict: { stance: "Bullish", conviction: 63, summary: "Bullish, but wait.", frames: [{ frame: "weekly", trend: "Up" }], intraday: { preferred: "long", long: { entry: 111, stop: 108, targets: [114, 117] }, short: { entry: 104, stop: 107, targets: [101] } }, warnings: [] } },
  daily: { score: { value: 17, label: "Neutral" }, rsi14: 72.5, macdHist: 1.2, adx: 30, plusDI: 25, minusDI: 12, stochK: 80, bbPctB: 0.9, supertrendDir: 1, relVolume: 1.4, atrPct: 2, patterns: ["Doji (neutral)"], setupsOn: [], week52: { low: 80, high: 130 }, movingAverages: { ema20: 104, ema50: 100, ema200: 95, sma50: 99, sma200: 94 }, supports: [{ price: 104, touches: 2, awayPct: -5.4 }], resistances: [{ price: 115, touches: 3, awayPct: 4.5 }], returns: { d1: 10, w1: 2, m1: 5, m3: 8, m6: -1, y1: 12, ytd: 9 }, relative: { m1: 1, m3: 2, m6: -3, y1: 4 } },
  setup: { banned: false },
  market: { tide: { score: 8, label: "Slack", summary: "Slack." }, vix: { last: 12.5, changePct: 1, level: "normal" } },
  news: { mentions: 2, tone: "mixed", items: [{ title: "Made-up headline", source: "Example", at: "2026-11-27T09:00:00Z", link: "https://example.com", sentiment: 1 }] },
};
const EXTRA = {
  symbol: "ALPHA",
  events: [{ date: "2026-12-01", kind: "weekly", label: "NSE weekly expiry", daysAway: 3 }, { date: "2026-12-05", kind: "results", label: "Results", daysAway: 7 }],
  history: { symbol: "ALPHA", totals: { trades: 2, wins: 1, net: 300, peak: 1400, capture: 64, repeats: 1 }, habits: [{ id: "o:winner-to-loser", title: "Winner turned loser", onThisStock: 1, ever: 3 }], outcomes: [{ id: "near-best", name: "Booked near the best", count: 1 }, { id: "winner-to-loser", name: "Winner turned loser", count: 1 }], trades: [{ id: "a", date: "2026-11-20", side: "long", entryClock: "09:30", exitClock: "10:30", booked: -200, best: { pnl: 400, clock: "10:05", kind: "profit" }, outcome: "winner-to-loser", outcomeName: "Winner turned loser", habits: [{ id: "o:winner-to-loser", title: "Winner turned loser", nth: 3, repeat: true }] }] },
  ai: { review: { summary: "Made-up reading.", stance: "bullish", conviction: "medium", levels: [], plan: { long: "x", short: "none", standAside: "y" }, events: "", yourRecord: "", risks: [], checklist: [] }, by: { company: "NVIDIA", model: "nvidia/m", free: true, auto: true }, at: "2026-11-27T10:00:00Z", current: true, running: false, choices: { ready: true, lead: { id: "nvidia", name: "NVIDIA", model: "nvidia/m", free: true }, auto: true, companies: [{ id: "nvidia", name: "NVIDIA", free: true, model: "nvidia/m", models: [{ id: "nvidia/m", name: "M" }] }, { id: "openai", name: "OpenAI", free: false, model: "gpt", models: [{ id: "gpt", name: "GPT" }] }] } },
};
jest.mock("../../api", () => ({
  api: (url, opts) => {
    mockCalls.push([url, opts]);
    if (url.startsWith("/api/admin/market/search")) return Promise.resolve({ results: [{ symbol: "ALPHA", name: "ALPHA INDUSTRIES", kind: "EQ" }] });
    if (url.startsWith("/api/admin/market/dossier/")) return Promise.resolve(DOSSIER);
    if (url.startsWith("/api/admin/research/stock/") && opts && opts.method === "POST") return Promise.resolve({});
    if (url.startsWith("/api/admin/research/stock/")) return Promise.resolve(EXTRA);
    if (url.startsWith("/api/admin/market/candles/")) return Promise.resolve({ candles: [{ t: "2026-11-25", o: 1, h: 2, l: 1, c: 1.5, v: 1 }, { t: "2026-11-26", o: 1.5, h: 2.2, l: 1.4, c: 2, v: 1 }] });
    if (url.startsWith("/api/admin/market/edge/")) return Promise.resolve({ best: { kind: "day", side: "long", grade: "A", winPct: 70, n: 50 } });
    return Promise.resolve({});
  },
}));
jest.mock("../analyzer/ConsensusCard", () => () => null);
jest.mock("../analyzer/HorizonCard", () => () => null);
jest.mock("../analyzer/AheadCard", () => () => null);
jest.mock("../analyzer/EvidenceCard", () => () => null);
jest.mock("../analyzer/AiBrain", () => () => <p>AI BRAIN</p>);
const settle = async () => {
  for (let i = 0; i < 4; i += 1) await act(async () => Promise.resolve());
};
beforeEach(() => {
  mockCalls.length = 0;
  window.localStorage.clear();
  jest.useFakeTimers();
});
afterEach(() => jest.useRealTimers());

test("nothing is read until a stock is picked from Zerodha's list; then its full research shows, one stock only", async () => {
  render(<StockResearch watchlist={["ALPHA", "BETA"]} onOpen={() => {}} />);
  expect(screen.getByText("Research one stock")).toBeTruthy();
  expect(mockCalls.some(([u]) => u.includes("/dossier/"))).toBe(false);
  fireEvent.change(screen.getByRole("combobox", { name: "Search a stock" }), { target: { value: "alp" } });
  await act(async () => jest.advanceTimersByTime(300));
  await settle();
  expect(mockCalls.some(([u]) => u === "/api/admin/market/search?q=alp")).toBe(true);
  fireEvent.click(within(screen.getByRole("listbox", { name: "Stocks" })).getByRole("option", { name: /ALPHA/ }));
  await settle();
  expect(mockCalls.filter(([u]) => u.includes("/dossier/")).map(([u]) => u)).toEqual(["/api/admin/market/dossier/ALPHA"]);
  expect(document.getElementById("rx-sym").textContent).toMatch(/^ALPHA/);
  expect(screen.getByText("Bullish")).toBeTruthy();
  expect(screen.getByText(/A · Day long/)).toBeTruthy();
  // the event days, the plan, the levels, the AI, your record with the repeat counted
  expect(screen.getByText("NSE weekly expiry")).toBeTruthy();
  expect(screen.getByText("Results")).toBeTruthy();
  expect(screen.getByText("Buy (long)")).toBeTruthy();
  expect(screen.getByText("Made-up reading.")).toBeTruthy();
  expect(screen.getByText(/3× in your whole record · repeating/)).toBeTruthy();
  expect(screen.getByText(/Winner turned loser · 3rd ⟲/)).toBeTruthy();
  expect(screen.queryByText("AI BRAIN")).toBeNull(); // the research note is read only once opened
  // nothing paid ran; a press with OpenAI sends that choice
  expect(mockCalls.some(([, o]) => o && o.method === "POST")).toBe(false);
  fireEvent.change(screen.getByRole("combobox", { name: /Company/ }), { target: { value: "openai" } });
  fireEvent.click(screen.getByRole("button", { name: /Analyse with this model \(paid\)/ }));
  await settle();
  const post = mockCalls.find(([, o]) => o && o.method === "POST");
  expect(post[0]).toBe("/api/admin/research/stock/ALPHA/ai");
  expect(post[1].body).toEqual({ provider: "openai", model: "gpt" });
  expect(JSON.parse(window.localStorage.getItem("vpt.research.recent"))).toEqual(["ALPHA"]);
});
