// Real-time (6 Dec 2026): the rebuild's numbers under Site health; only the owner changes a switch.
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import RealtimeCard from "./RealtimeCard";

const mockApi = jest.fn();
let mockUser = { email: "o@x.com", role: "superadmin", owner: true };
jest.mock("./api", () => ({ api: (...a) => mockApi(...a) }));
jest.mock("./auth", () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock("./live", () => ({ useTopics: () => {} }));

const METRICS = {
  at: "2026-12-07T05:00:00.000Z",
  uptimeS: 600,
  memory: { rssMB: 210, heapMB: 120, externalMB: 4 },
  cache: { accountHitPct: 82.5 },
  kite: [{ buckets: { quote: { limitPerSecond: 1, lastSecond: 1, usePercent: 100, waiting: { trade: 0, interactive: 2, background: 1 }, r429: 0, refused: 0 }, other: { limitPerSecond: 10, lastSecond: 4, usePercent: 40, waiting: { trade: 0, interactive: 0, background: 0 }, r429: 1, refused: 0 } }, breaker: { state: "closed", opens: 0 } }],
  live: { clients: 3, kept: 412, replayed: 9, resyncs: 1, dropped: 0 },
  streams: { market: { state: "live", wanted: 120, subscribed: 120, parked: 0, cap: 3000, byMode: { full: 118, quote: 2, ltp: 0 }, maxConnections: 3 } },
  warmup: { state: "ready", readyMs: 2300, partial: false, runs: [{ reason: "start", steps: [{ id: "instruments", name: "Instrument list", ok: true, note: "2400 instruments" }, { id: "account", name: "Positions, orders and funds", ok: true, note: "2 open positions" }] }] },
  critical: { on: true, kept: 4, last: "2026-12-07T04:50:00.000Z" },
  idempotency: { on: true, kept: 2, running: 0 },
  warmTier: { state: "off", stocks: 0 },
  flags: [{ name: "warmTier", label: "Live screener over the NIFTY 500", tip: "Off by default.", on: false, default: false, source: "default", env: "FLAG_WARM_TIER" }],
};

beforeEach(() => {
  mockApi.mockReset();
  mockApi.mockImplementation((url) => (url === "/api/admin/metrics" ? Promise.resolve(METRICS) : Promise.resolve({ ok: true })));
});

test("shows the warm start, Zerodha's budget, shared reads, connections and live prices", async () => {
  render(<RealtimeCard />);
  expect(await screen.findByText(/ready 2.3 s after start/)).toBeTruthy();
  expect(screen.getByText(/quote 1\/1 a second \(100%\)/)).toBeTruthy();
  expect(screen.getByText(/82.5% of page reads answered/)).toBeTruthy();
  expect(screen.getByText(/3 on the live channel · 412 events kept/)).toBeTruthy();
  expect(screen.getByText(/120 of 120 instruments streamed/)).toBeTruthy();
});

test("the owner switches a piece on; a superadmin who is not the owner only reads", async () => {
  render(<RealtimeCard />);
  const sel = await screen.findByLabelText("Live screener over the NIFTY 500: switch");
  fireEvent.change(sel, { target: { value: "on" } });
  await waitFor(() => expect(mockApi).toHaveBeenCalledWith("/api/admin/flags/warmTier", { method: "PUT", body: { on: true } }));
  mockUser = { email: "s@x.com", role: "superadmin", owner: false };
  const { container } = render(<RealtimeCard />);
  await waitFor(() => expect(container.querySelectorAll("select").length).toBe(0));
});
