import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import NextMoves, { CastCell, useFollowedCasts, basisWords, leanWords, phaseWords, recordWords } from "./NextMoves";
import BeforeYouAct, { minsToSquareOff } from "./BeforeYouAct";

const mockApi = jest.fn();
jest.mock("../../api", () => ({ api: (...a) => mockApi(...a), peek: () => null }));
jest.mock("../../visible", () => ({ everyVisible: () => () => {} }));

// made-up figures
const REC = { checks: 420, sessions: 4, leanCalls: 300, leanRight: 0.57, bandChecks: 420, bandHeld: 0.71, skill: 0.06, byTier: {}, each: [{ key: "consensus", name: "The consensus blend (with its refiner)", miss: 0.93 }, { key: "still", name: "No change (the price now)", miss: 1.01 }] };
const hz = (key, over = {}) => ({
  key,
  minutes: key === "5" ? 5 : 15,
  minutesAhead: key === "5" ? 3 : 18,
  at: key === "5" ? "2026-12-11T04:35:00.000Z" : "2026-12-11T04:50:00.000Z",
  from: 100.4,
  price: 100.75,
  low: 100.1,
  high: 101.4,
  pct: 0.35,
  pUp: 0.63,
  lean: "up",
  tier: "clear",
  weights: [
    { key: "consensus", name: "The consensus blend (with its refiner)", weight: 0.7 },
    { key: "still", name: "No change (the price now)", weight: 0.3 },
  ],
  parts: { consensus: { price: 100.9, pUp: 0.66 }, still: { price: 100.4, pUp: 0.5 } },
  learnedLeads: false,
  tierRecord: { calls: 120, right: 0.61 },
  record: REC,
  ...over,
});
const VIEW = { symbol: "SBIN", available: true, asOf: "2026-12-11T04:32:10.000Z", rule: "One forecast per stock…", checkRule: "Every forecast is checked…", horizons: [hz("5"), hz("15", { price: 100.1, pct: -0.3, pUp: 0.4, lean: "down", low: 99.5, high: 100.7 })], notes: [] };

const flush = () => act(async () => {});

test("11 Dec 2026: the Desk shows the next 5 and 15 minutes — price, move from now, band, lean, what it was made from, its record", async () => {
  mockApi.mockResolvedValue(VIEW);
  const onAll = jest.fn();
  render(<NextMoves symbol="SBIN" onAll={onAll} />);
  await flush();
  expect(mockApi).toHaveBeenCalledWith("/api/admin/market/bestcast/SBIN");
  expect(screen.getByRole("heading", { name: "Next 5 & 15 minutes" })).toBeTruthy();
  expect(screen.getByText("Next 5 min")).toBeTruthy();
  expect(screen.getByText("Next 15 min")).toBeTruthy();
  expect(screen.getByText("+₹0.35 (+0.35%)")).toBeTruthy();
  expect(screen.getByText(/Rise more likely · 63% · clear/)).toBeTruthy();
  expect(screen.getByText(/Fall more likely · 60% · clear/)).toBeTruthy();
  expect(screen.getAllByText(/Likely ₹100.10 – ₹101.40 · from ₹100.40 now/)).toHaveLength(1);
  expect(screen.getAllByText(/Consensus 70%/)).toHaveLength(2);
  expect(screen.getAllByText(/A clear lean has been right 61% of 120 times here/)).toHaveLength(2);
  expect(screen.getByText(/420 checks over 4 sessions · leans right 57% of 300 · band held 71% \(aim 70%\) · missed 6% less than "no change"/)).toBeTruthy();
  expect(screen.getByText("Best proven forecast")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "How it is made and its record" }));
  expect(screen.getAllByRole("cell", { name: "0.93 usual moves" })).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: /All followed stocks/ }));
  expect(onAll).toHaveBeenCalled();
});

test("no forecast now: the reason is said plainly", async () => {
  mockApi.mockResolvedValue({ symbol: "SBIN", available: false, reason: "The market has closed; the next forecast comes at 9:20 on the next trading day." });
  render(<NextMoves symbol="SBIN" />);
  await flush();
  expect(screen.getByText(/The market has closed; the next forecast comes at 9:20/)).toBeTruthy();
});

test("the followed stocks' forecasts, read once for the board of the Now page: price, move, band and the lean in words", async () => {
  mockApi.mockResolvedValue({
    asOf: "2026-12-11T04:32:10.000Z",
    record: { 5: REC, 15: { checks: 0 } },
    rows: [
      { symbol: "SBIN", available: true, asOf: "2026-12-11T04:31:00.000Z", price: 100.4, h5: hz("5"), h15: hz("15", { lean: "none", tier: "none", pUp: 0.51, passed: true }) },
      { symbol: "INFY", available: false, reason: "No forecast yet: the next comes a minute after the next 5-minute bar closes." },
    ],
  });
  let got;
  const Cells = () => {
    got = useFollowedCasts();
    const r = got.by.get("SBIN");
    return r ? <div><CastCell h={r.h5} /><CastCell h={r.h15} /><CastCell h={got.by.get("INFY").h5} /></div> : null;
  };
  render(<Cells />);
  await flush();
  expect(mockApi).toHaveBeenCalledWith("/api/admin/market/bestcast");
  const cells = document.querySelectorAll(".nm-cell");
  expect(cells).toHaveLength(2); // a stock without a forecast draws none: the board says why
  expect(cells[0].getAttribute("data-tip")).toMatch(/^Rise more likely · 63% · clear\. A forecast is a probability/);
  expect(cells[0].textContent).toBe("₹100.75+0.35%₹100.10 – ₹101.40");
  expect(cells[1].getAttribute("data-tip")).toMatch(/^No clear lean · rise 51%\. Its time has passed/);
  expect(cells[1].textContent).toMatch(/time passed/);
  expect(got.by.get("INFY").reason).toMatch(/No forecast yet/);
  expect(recordWords(got.record[15])).toMatch(/Not checked yet on this desk/);
});

test("the words: leans and the record", () => {
  expect(leanWords({ lean: "down", pUp: 0.3, tier: "strong" })).toBe("Fall more likely · 70% · strong");
  expect(recordWords(null)).toMatch(/Not checked yet/);
  expect(recordWords({ checks: 10, sessions: 1, leanCalls: 0, bandChecks: 0, skill: -0.1 })).toBe('10 checks over 1 session · missed 10% more than "no change"');
});

/* ============================================================================ 15 Dec 2026: the Desk in intraday order */

test("the decision row: the call above the forecasts, the checks beside them, one reading handed in by the page", async () => {
  mockApi.mockClear();
  const state = { loading: false, error: "", data: { ...VIEW, horizons: [hz("5", { basis: "live", by: "carried" }), hz("15", { basis: "bar", by: "prior", record: { ...REC, moveKept: 0.4, moveChecks: 300, byPhase: [{ phase: "early", checks: 200, skill: 0.05, bandHeld: 0.7 }, { phase: "middle", checks: 5, skill: null, bandHeld: null }, { phase: "late", checks: 120, skill: -0.02, bandHeld: 0.74 }] } })] } };
  const { container } = render(<NextMoves symbol="SBIN" state={state} lead={<p>THE LIVE CALL</p>} aside={<div data-testid="aside">CHECKS</div>} />);
  await flush();
  expect(mockApi).not.toHaveBeenCalled(); // the page's reading is used: nothing is asked twice
  expect(container.querySelector(".nm.nm--now")).toBeTruthy();
  expect(screen.getByText("THE LIVE CALL")).toBeTruthy();
  expect(container.querySelector(".nm-tiles.nm-tiles--aside").contains(screen.getByTestId("aside"))).toBe(true);
  expect(screen.getByText("From the price now")).toBeTruthy();
  expect(screen.getByText(/from ₹100\.40 now/)).toBeTruthy();
  expect(screen.getByText(/from ₹100\.40, the last bar's close \(no fresh price\)/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "How it is made and its record" }));
  expect(screen.getByText(/Made early in the bar: 5% less miss than "no change", band held 70% · late in the bar: 2% more miss than "no change", band held 74%\./)).toBeTruthy();
  expect(screen.getByText(/The outcomes have followed about 40% of a forecast move here, so that much of the move is shown\./)).toBeTruthy();
  // while the forecast is still being read, the call is already there
  const wait = render(<NextMoves symbol="SBIN" state={{ loading: true, data: null, error: "" }} lead={<p>CALL FIRST</p>} />);
  expect(wait.getByText("CALL FIRST")).toBeTruthy();
  expect(wait.getByText(/Working out the next 5 and 15 minutes/)).toBeTruthy();
  // the words
  expect(basisWords([{ learnedLeads: true }])).toBe("Learned weights lead");
  expect(basisWords([{ by: "prior" }])).toBe("Best proven forecast");
  expect(basisWords([])).toBe("");
  expect(phaseWords({ byPhase: [{ phase: "early", checks: 3, skill: 0.1 }] })).toBe("");
});

test("before you act: the call's plan read against the forecast, with the square-off when it is near", () => {
  const day = { available: true, plan: { side: "long", entry: 100.9, stop: 100.2, targets: [{ label: "1", price: 101.9 }] } };
  const cast = { available: true, horizons: [hz("5"), hz("15", { lean: "down", pUp: 0.4, low: 100.1, high: 101.4 })] };
  const { container, rerender } = render(<BeforeYouAct day={day} cast={cast} price={100.4} />);
  expect(screen.getByRole("group", { name: "Before you act" })).toBeTruthy();
  expect(screen.getByText("2 things to look at twice")).toBeTruthy();
  expect(screen.getByText(/The call is LONG, but the next 15 minutes lean down \(60%\)/)).toBeTruthy();
  expect(screen.getByText(/The stop \(₹100\.20\) is inside the likely 15-minute range \(₹100\.10 – ₹101\.40\)/)).toBeTruthy();
  expect(screen.getByText(/Target 1 \(₹101\.90\) is beyond the likely 15-minute range/)).toBeTruthy();
  expect(container.querySelector(".bya.bya--warn")).toBeTruthy();
  expect(container.querySelectorAll(".bya__item.is-warn")).toHaveLength(2);
  // the row stays short: what needs a second look first, three at most, the rest on a press
  expect(container.querySelectorAll(".bya__item")).toHaveLength(3);
  expect([...container.querySelectorAll(".bya__item")].slice(0, 2).every((li) => li.className.includes("is-warn"))).toBe(true);
  expect(screen.queryByText(/The entry \(₹100\.90\) is 0\.50% above the price now/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "1 more check" }));
  expect(screen.getByText(/The entry \(₹100\.90\) is 0\.50% above the price now/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Show fewer" })).toBeTruthy();
  // nothing in yet: said plainly, no list
  rerender(<BeforeYouAct day={null} cast={null} price={null} />);
  expect(screen.getByText("Nothing to check yet")).toBeTruthy();
  expect(container.querySelector(".bya__list")).toBeNull();
  // the square-off: minutes left on a weekday, nothing at the weekend
  const at = (iso) => Date.parse(iso);
  expect(minsToSquareOff({ min: 15 * 60 + 25 }, at("2026-12-15T15:05:00+05:30"))).toBe(20);
  expect(minsToSquareOff({ min: 15 * 60 + 25 }, at("2026-12-19T15:05:00+05:30"))).toBeNull();
  expect(minsToSquareOff(null, at("2026-12-15T15:05:00+05:30"))).toBeNull();
});

test("30 Dec 2026: a lean the record holds back is not stated, and the tile says on what record", async () => {
  const none = { lean: "none", tier: "none", pUp: 0.5, tierRecord: null };
  mockApi.mockResolvedValue({ ...VIEW, horizons: [hz("5", { ...none, held: { tier: "clear", calls: 71, right: 0.35, of: "clear" } }), hz("15", { ...none, held: { tier: "slight", calls: 300, right: 0.48, of: "all" } })] });
  render(<NextMoves symbol="SBIN" />);
  await flush();
  expect(screen.getByText(/No lean is stated: clear leans have been right 35% of the last 71 here/)).toBeTruthy();
  expect(screen.getByText(/No lean is stated: leans have been right 48% of the last 300 here/)).toBeTruthy();
  expect(screen.getAllByText(/No clear lean · rise 50%/)).toHaveLength(2);
  expect(screen.queryByText(/more likely/)).toBeNull();
});

test("31 Dec 2026: a lean that is the evidence desk's says so, with its record", async () => {
  mockApi.mockResolvedValue({ ...VIEW, horizons: [hz("5", { lean: "up", tier: "slight", pUp: 0.53, tierRecord: null, held: null, helped: { by: "the evidence desk", calls: 1240, right: 0.56, sessions: 12 } })] });
  render(<NextMoves symbol="SBIN" />);
  await flush();
  expect(screen.getByText(/The evidence desk’s lean: right 56% of 1,240 times over 12 sessions here/)).toBeTruthy();
});

test("30 Dec 2026: the record line says which leans are held back", () => {
  const r = { checks: 9305, sessions: 7, leanCalls: 741, leanRight: 0.4818, bandChecks: 0 };
  expect(recordWords({ ...r, leanHeld: ["slight", "clear"] })).toBe("9,305 checks over 7 sessions · leans right 48% of 741 · slight and clear leans held back");
  expect(recordWords({ ...r, leanHeld: ["slight", "clear", "strong"] })).toMatch(/· leans held back$/);
  expect(recordWords({ ...r, leanHeld: [] })).not.toMatch(/held back/);
});

test("31 Dec 2026: a reading that does not come is said at once, and after a minute of silence the forecast is no longer called live", async () => {
  const at = Date.now();
  const gone = (ago) => ({ loading: false, data: VIEW, error: "no answer", readAt: at - ago });
  const { rerender } = render(<NextMoves symbol="SBIN" state={gone(15000)} />);
  expect(document.body.textContent).toMatch(/Could not refresh just now \(no answer\): this forecast is from \d+:\d\d [AP]M\./);
  expect(document.body.textContent).toContain("moves with the live price");
  rerender(<NextMoves symbol="SBIN" state={gone(5 * 60000)} />);
  const text = document.body.textContent;
  expect(text).toContain("Its minutes have run on; do not act on it.");
  expect(text).not.toContain("moves with the live price");
  expect(text).not.toMatch(/in 18 min/);
  expect(document.querySelector(".nm").className).toContain("is-old");
  rerender(<NextMoves symbol="SBIN" state={{ loading: false, data: VIEW, error: "", readAt: at }} />);
  expect(document.body.textContent).not.toContain("Could not refresh");
  expect(document.body.textContent).toContain("in 18 min");
});
