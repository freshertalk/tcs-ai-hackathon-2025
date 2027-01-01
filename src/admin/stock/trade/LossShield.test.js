// The Loss Shield panel on the Positions screen (27 Dec 2026).
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import LossShield, { liveStanding } from "./LossShield";
import { bookStore } from "./liveBook";

let mockCalls = [];
let mockAnswer = {};
jest.mock("../../api", () => ({
  api: (path, opts = {}) => {
    mockCalls.push({ path, method: opts.method || "GET", body: opts.body });
    return mockAnswer instanceof Error ? Promise.reject(mockAnswer) : Promise.resolve(mockAnswer);
  },
}));

const config = { enabled: true, capital: 0, dayLossPct: 2, weekLossPct: 5, tradeLossPct: 1, assumedStopPct: 2, noAddToLoser: true, streak: 3, coolMin: 30, circuitPct: 2, exits: true };
const standing = (over = {}) => ({
  enabled: true,
  capital: 500000,
  day: { limit: 10000, loss: 4000, left: 6000, pnl: -4000 },
  week: { limit: 25000, loss: 9000, left: 16000, pnl: -9000 },
  trade: { cap: 5000 },
  streak: { count: 1, need: 3, lastAt: null, coolUntil: null, cooling: false },
  lock: null,
  breach: null,
  locked: false,
  ...over,
});
const LIVE = { available: true, day: -4500 };
test("a price tick keeps the day after its charges, as the server counts it", () => {
  const s = standing({ charges: 300, day: { limit: 10000, loss: 4300, left: 5700, pnl: -4300 } });
  expect(liveStanding(s, LIVE).day).toEqual({ limit: 10000, loss: 4800, left: 5200, pnl: -4800 });
  expect(liveStanding(s, { ...LIVE, day: -4000 })).toBe(s); // the same moment: nothing moves
  expect(liveStanding(standing(), LIVE).day.left).toBe(5500); // the setting is off: before charges, as before
});
const data = (over = {}) => ({ config, lock: null, standing: standing(), ...over });

beforeEach(() => {
  mockCalls = [];
  mockAnswer = {};
  act(() => bookStore.set(null));
});

test("it shows the room left today and this week, what one trade may lose, and the run of losses, as exact figures", () => {
  render(<LossShield data={data()} />);
  const panel = screen.getByRole("region", { name: "Loss Shield" });
  const text = panel.textContent;
  expect(text).toContain("Loss Shield On");
  expect(text).toContain("Room left today₹6,000 of ₹10,000");
  expect(text).toContain("Room left this week₹16,000 of ₹25,000");
  expect(text).toContain("One trade may lose₹5,000");
  expect(text).toContain("Losing trades in a row1 of 3");
  expect(text).toContain("Measured against ₹5,00,000 (this morning’s available margin).");
  expect(text).toMatch(/Nothing is sent until you approve; a way out is never blocked/);
  // the bar DRAINS: 6,000 of 10,000 left = 60%
  const meter = screen.getByRole("meter", { name: /Room left today: 60% of the room left/ });
  expect(meter.firstChild.style.width).toBe("60%");
  expect(text).not.toMatch(/…|NaN|undefined/);
  expect(mockCalls).toEqual([]);
});

test("one trade may never lose more than what is left of the day", () => {
  render(<LossShield data={data({ standing: standing({ day: { limit: 10000, loss: 8500, left: 1500, pnl: -8500 } }) })} />);
  expect(screen.getByRole("region", { name: "Loss Shield" }).textContent).toContain("One trade may lose₹1,500");
});

test("a locked day says so plainly, with the reason and what still works", () => {
  const lock = { kind: "day", day: "2026-12-09", reason: "Today's loss (₹10,200) reached your limit for one day: ₹10,000, 2% of ₹5,00,000." };
  render(<LossShield data={data({ lock, standing: standing({ lock, locked: true, day: { limit: 10000, loss: 10200, left: 0, pnl: -10200 } }) })} />);
  const text = screen.getByRole("region", { name: "Loss Shield" }).textContent;
  expect(text).toContain("No new positions until tomorrow");
  expect(screen.getByRole("status").textContent).toMatch(/New positions are stopped until tomorrow\. Today's loss \(₹10,200\).*You can still close, cancel and move stops\./);
  expect(screen.getByRole("meter", { name: /Room left today: 0% of the room left/ }).parentElement.className).toContain("is-danger");
});

test("a pause after a run of losses shows when it ends, in exchange time", () => {
  const coolUntil = Date.parse("2026-12-09T06:12:00Z"); // 11:42 AM IST
  render(<LossShield data={data({ standing: standing({ streak: { count: 3, need: 3, lastAt: coolUntil - 1800000, coolUntil, cooling: true } }) })} />);
  const text = screen.getByRole("region", { name: "Loss Shield" }).textContent;
  expect(text).toMatch(/Paused until 11:42 am/i);
  expect(text).toMatch(/Losing trades in a row3 of 3no new position until 11:42 am/i);
});

test("before Zerodha has reported the capital nothing is invented", () => {
  render(<LossShield data={data({ standing: standing({ capital: null, day: { limit: null, loss: 0, left: null, pnl: 0 }, week: { limit: null, loss: 0, left: null }, trade: { cap: null } }) })} />);
  const text = screen.getByRole("region", { name: "Loss Shield" }).textContent;
  expect(text).toContain("Room left today—waiting for your capital from Zerodha");
  expect(text).toContain("Your capital has not been read from Zerodha yet");
  expect(screen.queryByRole("meter")).toBeNull();
});

test("the limits are changed in plain words, with the rupees each share means, and saved in one request", async () => {
  const onSaved = jest.fn();
  const say = jest.fn();
  render(<LossShield data={data()} onSaved={onSaved} say={say} />);
  fireEvent.click(screen.getByRole("button", { name: "Limits" }));
  const day = screen.getByLabelText(/Stop new trades when the day is down/);
  expect(day.value).toBe("2");
  expect(day.parentElement.textContent).toContain("= ₹10,000");
  fireEvent.change(day, { target: { value: "1.5" } });
  expect(day.parentElement.textContent).toContain("= ₹7,500");
  expect(screen.queryAllByRole("checkbox")).toHaveLength(0); // its switches are under Controls on /vdesk (1 Jan 2027)
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save limits" }));
  });
  expect(mockCalls).toHaveLength(1);
  expect(mockCalls[0]).toMatchObject({ path: "/api/admin/trading/shield", method: "PUT" });
  expect(mockCalls[0].body).toMatchObject({ dayLossPct: "1.5", tradeLossPct: 1 });
  // an older copy of a switch is never sent back with the figures
  for (const k of ["enabled", "exits", "noAddToLoser", "countOpen", "afterCharges"]) expect(mockCalls[0].body).not.toHaveProperty(k);
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(say).toHaveBeenCalledWith("Loss Shield limits saved.", "ok");
});

test("a refused change is shown in the server's own words, and the form stays open", async () => {
  mockAnswer = new Error("The Loss Shield is holding new positions back just now: its limits can be tightened, but not loosened or switched off until that ends.");
  render(<LossShield data={data()} />);
  fireEvent.click(screen.getByRole("button", { name: "Limits" }));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save limits" }));
  });
  expect(screen.getByRole("region", { name: "Loss Shield" }).textContent).toContain("can be tightened, but not loosened");
  expect(screen.getByRole("button", { name: "Save limits" })).toBeTruthy();
});

test("switched off it says that nothing is in force, and leads to where it is switched on", () => {
  render(<LossShield data={data({ config: { ...config, enabled: false }, standing: standing({ enabled: false }) })} />);
  const text = screen.getByRole("region", { name: "Loss Shield" }).textContent;
  expect(text).toContain("Loss Shield Off");
  expect(text).toContain("No limit below is in force");
  expect(screen.getByRole("link", { name: "Controls" }).getAttribute("href")).toBe("/vdesk#controls");
  expect(screen.queryByRole("meter")).toBeNull();
});

test("without the shield's figures in the answer the panel draws nothing", () => {
  const { container } = render(<LossShield data={undefined} />);
  expect(container.firstChild).toBeNull();
});

test("the room left moves with the live P&L the moment it changes: no poll, no request", () => {
  render(<LossShield data={data()} />);
  const text = () => screen.getByRole("region", { name: "Loss Shield" }).textContent;
  expect(text()).toContain("Room left today₹6,000 of ₹10,000");
  // a tick takes today's P&L from −4,000 to −7,000: the day, the week and the room for one trade follow at once
  act(() => bookStore.set({ available: true, day: -7000.4 }));
  expect(text()).toContain("Room left today₹3,000 of ₹10,000");
  expect(text()).toContain("Room left this week₹13,000 of ₹25,000");
  expect(text()).toContain("One trade may lose₹3,000");
  expect(screen.getByRole("meter", { name: /Room left today: 30% of the room left/ }).parentElement.className).toContain("is-warn");
  // back in profit: all the day’s room; the week is the earlier days’ −5,000 plus today’s +1,200
  act(() => bookStore.set({ available: true, day: 1200 }));
  expect(text()).toContain("Room left today₹10,000 of ₹10,000");
  expect(text()).toContain("Room left this week₹21,200 of ₹25,000");
  expect(mockCalls).toEqual([]);
});

test("liveStanding leaves the server's figures alone when there is no live book, and never touches the limits", () => {
  const s = standing();
  expect(liveStanding(s, null)).toBe(s);
  expect(liveStanding(s, { available: false, day: -9000 })).toBe(s);
  expect(liveStanding(s, { available: true, day: -4000.2 })).toBe(s);
  const next = liveStanding(s, { available: true, day: -12000 });
  expect(next.day).toMatchObject({ limit: 10000, loss: 12000, left: 0, pnl: -12000 });
  expect(next.week).toMatchObject({ limit: 25000, loss: 17000, left: 8000 });
  expect(next.trade).toBe(s.trade);
  expect(next.streak).toBe(s.streak);
});

describe("28 Dec 2026: a box left blank", () => {
  const open = (say) => {
    render(<LossShield data={data()} onSaved={() => {}} say={say} />);
    fireEvent.click(screen.getByRole("button", { name: "Limits" }));
  };
  const press = () =>
    act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save limits" }));
    });

  test("switches its limit off: 0 is sent, and the words name what is now off", async () => {
    const say = jest.fn();
    open(say);
    mockAnswer = { config: { ...config, dayLossPct: 0 } };
    fireEvent.change(screen.getByLabelText(/Stop new trades when the day is down/), { target: { value: "" } });
    await press();
    expect(mockCalls[0].body.dayLossPct).toBe(0);
    expect(say).toHaveBeenCalledWith(expect.stringMatching(/Loss Shield limits saved\. Switched off \(0\): /), "ok");
  });

  test("nothing changed is never called saved", async () => {
    const say = jest.fn();
    open(say);
    mockAnswer = { config };
    await press();
    expect(say).toHaveBeenCalledWith("No limit was changed.", "info");
  });

  test("a figure with no 'off' is asked for, and nothing is sent", async () => {
    open(jest.fn());
    fireEvent.change(screen.getByLabelText(/Pause for \(minutes\)/), { target: { value: "" } });
    await press();
    expect(mockCalls).toEqual([]);
    expect(screen.getByRole("region", { name: "Loss Shield" }).textContent).toContain("Not saved: enter");
  });
});

test("28 Dec 2026: the trades of the day are counted against their limit, and both new limits can be set", async () => {
  const c = { ...config, tradesPerDay: 3, costPct: 25 };
  const { rerender } = render(<LossShield data={data({ config: c, standing: standing({ trades: { count: 2, limit: 3, full: false } }) })} />);
  const text = () => screen.getByRole("region", { name: "Loss Shield" }).textContent;
  expect(text()).toContain("Intraday trades today2 of 3then no more until tomorrow");
  expect(text()).toContain("No intraday entry whose charges are 25% or more of what it risks at its stop.");
  rerender(<LossShield data={data({ config: c, standing: standing({ trades: { count: 3, limit: 3, full: true } }) })} />);
  expect(text()).toContain("no new intraday position until tomorrow");
  fireEvent.click(screen.getByRole("button", { name: "Limits" }));
  fireEvent.change(screen.getByLabelText(/New intraday trades allowed in a day/), { target: { value: "2" } });
  fireEvent.change(screen.getByLabelText(/Refuse an entry when charges are this much of its risk/), { target: { value: "" } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save limits" }));
  });
  expect(mockCalls[0].body.tradesPerDay).toBe("2");
  expect(mockCalls[0].body.costPct).toBe(0);
});

test("30 Dec 2026: the sector's limits are said in words and can be set; a blank one is off and named", async () => {
  const c = { ...config, tradesPerDay: 3, costPct: 25, sectorMax: 2, sectorLossPct: 1.5, corrMax: 0.7 };
  const say = jest.fn();
  mockAnswer = { config: { ...c, sectorMax: 1, corrMax: 0 } };
  render(<LossShield data={data({ config: c })} say={say} />);
  const text = () => screen.getByRole("region", { name: "Loss Shield" }).textContent;
  expect(text()).toContain("At most 2 intraday positions the same way in one sector, losing 1.5% of capital at most together at their stops.");
  expect(text()).toContain("No third position the same way in a stock whose daily moves match one you hold by 0.7 or more");
  fireEvent.click(screen.getByRole("button", { name: "Limits" }));
  fireEvent.change(screen.getByLabelText(/Positions allowed the same way in one sector/), { target: { value: "1" } });
  fireEvent.change(screen.getByLabelText(/No third position that moves with one you hold/), { target: { value: "" } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save limits" }));
  });
  expect([mockCalls[0].body.sectorMax, mockCalls[0].body.corrMax, mockCalls[0].body.sectorLossPct]).toEqual(["1", 0, 1.5]);
  expect(say.mock.calls[0][0]).toContain("Switched off (0): stocks that move together.");
});
