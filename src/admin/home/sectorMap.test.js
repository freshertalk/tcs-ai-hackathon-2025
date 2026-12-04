// The sector heatmap's grouping (phase 4, 4 Dec 2026): equal-weighted average per sector group, "Other" left out.
import { sectorMap } from "./pulse";

test("groups the board by sector, averages the moves, counts the rising, names the biggest mover", () => {
  const board = {
    rows: [
      { symbol: "HDFCBANK", sector: "Banks", changePct: 1 },
      { symbol: "SBIN", sector: "Banks", changePct: -0.4 },
      { symbol: "TCS", sector: "IT", changePct: -1.5 },
      { symbol: "ZZZ", sector: "Other", changePct: 9 },
      { symbol: "NOSECTOR", changePct: 2 },
      { symbol: "NAN", sector: "IT", changePct: null },
    ],
  };
  expect(sectorMap(board)).toEqual([
    { name: "Banks", stocks: 2, rising: 1, avgPct: 0.3, top: { symbol: "HDFCBANK", changePct: 1 } },
    { name: "IT", stocks: 1, rising: 0, avgPct: -1.5, top: { symbol: "TCS", changePct: -1.5 } },
  ]);
  expect(sectorMap(null)).toEqual([]);
});
