import React from "react";
import { render, screen } from "@testing-library/react";
import { RangeMap, SectorRing, TideMeter } from "./DeskTopVisuals";

test("the morning call's ranges sit on one price scale, with the open, the next 15 minutes and yesterday's close marked", () => {
  const c = {
    stage: "pre",
    open: { price: 422.8, gapPct: 2.66 },
    levels: { next15: { at: "9:30 AM", price: 422.5 }, at945: { price: 422.4, band: [417.3, 428.3] }, first30: { low: 419.05, high: 425.65 }, day: { low: 416.55, high: 428.2 } },
  };
  render(<RangeMap c={c} />);
  expect(screen.getByRole("img", { name: /Day range 416.55 to 428.20; First 30 min 419.05 to 425.65; At 9:45 \(70% band\) 417.30 to 428.30; Open 422.80; Next 15 · 9:30 AM 422.50; Prev close 411.84/ })).toBeTruthy();
  expect(screen.getByText("Prev close")).toBeTruthy();
  expect(screen.getByText("411.84")).toBeTruthy(); // 422.80 ÷ 1.0266
});

test("the tide meter and the sectors ring say their numbers in words too", () => {
  render(<TideMeter score={-75} />);
  expect(screen.getByRole("img", { name: "Tide -75 on a scale from −100 to +100" })).toBeTruthy();
  render(<SectorRing up={8} down={4} />);
  expect(screen.getByRole("img", { name: "Sectors 8 up, 4 down of 12" })).toBeTruthy();
});
