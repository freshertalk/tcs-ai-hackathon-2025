import React from "react";
import { render, screen } from "@testing-library/react";
import MarketStrip from "./MarketStrip";

const ctx = {
  available: true,
  at: "2026-11-27T10:00:00Z",
  tide: { score: -75, label: "Falling", live: false, summary: "", factors: [] },
  items: [
    { id: "nifty", name: "Nifty 50", available: true, last: 25607.2, changePct: -1.07, prevClose: 25884.05 },
    { id: "gift", name: "GIFT Nifty", available: true, last: 25875, changePct: 0.8 },
    { id: "gold", name: "Gold (MCX)", available: true, last: 125000, changePct: 0 },
  ],
  sectors: [],
  breadth: { up: 2, down: 7, flat: 0 },
  notes: [],
};
jest.mock("../../api", () => ({ api: () => Promise.resolve(ctx), peek: () => null }));
jest.mock("./GlobalMarkets", () => ({ __esModule: true, default: () => null, ForecastChip: () => null, useForecast: () => ({ data: null }) }));
jest.mock("../../visible", () => ({ everyVisible: () => () => {} }));
jest.mock("./liveTicks", () => ({ useTick: () => null, useLiveTicks: () => ({}) }));
jest.mock("../../aiStatus", () => ({ useAiStatus: () => null }));

test("each market chip shows the change in points beside the percentage (from the previous close, or worked back from the %)", async () => {
  render(<MarketStrip status={{ marketHours: false }} />);
  expect(await screen.findByText("-276.85")).toBeTruthy(); // 25,607.20 − 25,884.05
  expect(screen.getByText("-1.07%")).toBeTruthy();
  expect(screen.getByText("+205.36")).toBeTruthy(); // no previous close sent: 25,875 − 25,875 ÷ 1.008
  expect(screen.getByText("0.00")).toBeTruthy(); // a flat day carries no sign
});
