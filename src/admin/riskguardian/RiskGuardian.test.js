import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import RiskGuardianCard, { DayMeter } from "./RiskGuardian";
import { KillDialog, LiveDialog } from "./GuardianDialogs";
import { AuthContext } from "../auth";
import { markAmounts } from "../privacy";
import { coverWords, meterScale, profileWords, rs, signed } from "./guardianFormat";

let mockCalls = [];
let mockAnswers = {};
jest.mock("../api", () => ({
  api: (path, opts = {}) => {
    mockCalls.push({ path, method: opts.method || "GET", body: opts.body });
    const a = mockAnswers[`${opts.method || "GET"} ${path}`];
    if (a instanceof Error) return Promise.reject(a);
    return Promise.resolve(typeof a === "function" ? a(opts.body) : a || {});
  },
}));
jest.mock("../visible", () => ({ everyVisible: () => () => {} }));
const mockSnacks = [];
jest.mock("../ux/snack", () => ({ snack: (text, opts) => mockSnacks.push({ text, ...(opts || {}) }) }));

const URL = "/api/admin/trading/risk-guardian";
const LIMITS = { capitalSource: "margin", capitalFixed: 0, riskPerTradePct: 1, maxOpen: 5, maxSymbolPct: 200, maxSectorPct: 300, maxLots: 10, checkMargin: true, dailyLossPct: 2, lockActivatePct: 1, lockKeepPct: 50, lockStepPct: 2, lockKeepStepPct: 70, targetPct: 0, targetAction: "tighten", targetTighten: 0.6, weeklyLossPct: 5, monthlyLossPct: 10, capitalFloor: 0 };
const TRAIL = { pct: 0.8, mult: 1, buffer: 0.2, snap: 0.5, beAt: 1, tightenFrom: 2, tightenFull: 4, tightenTo: 0.6, fade: 0.75, lastMin: 30, lastMult: 0.7, minTicks: 4, spreadMult: 3, slipTicks: 2, minK: 0.35, bookAt: 0, bookFraction: 0.5 };
const ENGINE = { unprotectedSecs: 5, stuckSecs: 3, minImproveTicks: 2, minImprovePct: 0.05, minGapSecs: 1.5, squareOffLeadMin: 5, oversize: "reduce", limitBufferPct: 0.5, optionBufferPct: 5, gttBufferPct: 1, maxOrdersPerSecond: 5, fallbackPct: 2 };
const range = (o) => Object.fromEntries(Object.keys(o).map((k) => [k, [0, 1000]]));

const position = (over = {}) => ({
  key: "NSE:SBIN:MIS",
  symbol: "SBIN",
  exchange: "NSE",
  product: "MIS",
  segment: "intraday",
  side: "long",
  qty: 100,
  entry: 800,
  last: 806,
  stop: 801.2,
  initialStop: 796.4,
  stage: "breakeven",
  gainR: 1.67,
  k: 1,
  atRisk: 0,
  locked: 31.5,
  distance: { rs: 4.8, pct: 0.6 },
  reason: "noise band 3.10 × expected move ₹1.16 = ₹3.60 (80th percentile of this stock's own pullbacks); at +1R: break-even after charges",
  fallback: false,
  illiquid: false,
  clamped: false,
  stale: false,
  profile: { quality: "calibrated", sessions: 120, asOf: 1, pullbacks: 214 },
  calibrated: { accepted: true, at: "2026-12-01T00:00:00.000Z", reasons: [], trades: 240 },
  paramsFrom: ["defaults", "calibration"],
  params: TRAIL,
  cover: { qty: 100, covered: 100, stop: 801.2, by: "order", kind: "stop order" },
  protected: true,
  want: null,
  closing: "",
  risk: { maxRisk: 5000, allowed: 400, pct: 1 },
  tick: 0.05,
  source: "bars",
  paper: null,
  ...over,
});
const state = (over = {}) => ({
  at: "2026-12-07T05:00:00.000Z",
  now: Date.parse("2026-12-07T05:00:00Z"),
  version: "rg-1",
  mode: "paper",
  liveWords: "GO LIVE",
  why: "",
  tradingOn: true,
  connected: true,
  settings: { v: "rg-1", mode: "paper", preset: "balanced", limits: LIMITS, trail: TRAIL, segments: {}, symbols: {}, engine: ENGINE, alerts: { app: true, telegram: false, email: false }, shadow: { on: true, autoPromote: true, variant: "base", since: null }, halt: null, left: null },
  presets: { conservative: { label: "Conservative", note: "Half a percent a trade." }, balanced: { label: "Balanced", note: "One percent a trade." }, aggressive: { label: "Aggressive", note: "One and a half percent a trade." } },
  segments: { intraday: "Stocks, intraday (MIS)", delivery: "Stocks, delivery (CNC)", futures: "Futures", options: "Options" },
  ranges: { limits: range(LIMITS), trail: range(TRAIL), engine: range(ENGINE) },
  defaults: { limits: LIMITS, trail: TRAIL, engine: ENGINE },
  health: { brokerOk: true, downSince: null, lastOkAt: 1, lastTickAt: Date.parse("2026-12-07T05:00:00Z"), lastUpdateAt: null, error: "", counts: { day: "2026-12-07", sent: 3, placed: 1, modified: 2, cancelled: 0, exits: 0, held: 0, minute: 1 }, limits: { perSecond: 5, zerodhaPerSecond: 10, perMinute: 400, perDay: 5000, modsPerOrder: 25 }, rulesAsOf: "2026-12-05" },
  day: { day: "2026-12-07", capital: 500000, gross: 6400, charges: 180.5, chargeParts: null, net: 6100, peak: 7200, floor: 3600, activated: true, keepPct: 50, lossLimit: -10000, activateAt: 5000, targetAt: null, tighten: false, lock: null },
  periods: { week: { net: 6100, limit: -25000, hit: false }, month: { net: -4000, limit: -50000, hit: false }, floor: { level: 0, capital: 500000, hit: false }, block: null },
  halt: null,
  left: null,
  positions: [position()],
  alerts: [{ at: Date.parse("2026-12-07T04:50:00Z"), level: "ok", title: "The day's profit floor is on", text: "From here 50% of the best figure is kept.", symbol: "", paper: true }],
  ...over,
});

const settle = () => act(async () => Promise.resolve());
const show = async (g, user = { role: "superadmin", owner: true }) => {
  mockAnswers[`GET ${URL}`] = g;
  const view = render(
    <AuthContext.Provider value={{ user }}>
      <div className="adm">
        <div className="tm-page" data-view="account">
          <RiskGuardianCard />
        </div>
      </div>
    </AuthContext.Provider>
  );
  await settle();
  return view;
};

beforeEach(() => {
  mockCalls = [];
  mockAnswers = {};
  mockSnacks.length = 0;
});

test("only a superadmin sees the card, and it asks the server nothing for anyone else", async () => {
  await show(state(), { role: "admin" });
  expect(screen.queryByRole("heading", { name: "Risk Guardian" })).toBeNull();
  expect(mockCalls).toHaveLength(0);
});

test("every open position shows entry, stop, stage, rupees at risk and locked in, the trail's distance, its reason and the stock's profile", async () => {
  await show(state());
  expect(screen.getByRole("status").textContent).toContain("Paper · 1 position");
  const table = screen.getByRole("table");
  const text = table.textContent;
  expect(text).toMatch(/SBIN Long 100 · MIS/);
  expect(text).toMatch(/₹800\.00/); // entry
  expect(text).toMatch(/₹801\.20/); // stop now
  expect(text).toMatch(/Break-even\+1\.67R/);
  expect(text).toMatch(/Profit locked in|₹31\.50/);
  expect(within(table).getByText("₹31.50")).not.toBeNull();
  expect(text).toMatch(/₹4\.80 0\.6%/); // the distance in rupees and in percent
  expect(text).toMatch(/Why this distance: noise band 3\.10 × expected move ₹1\.16 = ₹3\.60/);
  expect(text).toMatch(/Its own profile from 120 sessions, the deepest pullback of 214 moves measured\. Dials tuned for this stock and accepted out of sample\./);
  expect(text).toMatch(/Dials from: defaults, calibration\./);
  expect(text).toMatch(/Protected/);
  // the day against its limits, each figure under its own label
  for (const [k, v] of [
    ["Day P&L after charges", "+₹6,100.00"],
    ["Daily loss limit", "−₹10,000.00"],
    ["Profit floor (50% of the best)", "₹3,600.00"],
    ["Best profit today", "₹7,200.00"],
    ["Charges so far (estimate)", "₹180.50"],
  ]) {
    expect(screen.getByText(k).nextElementSibling.textContent).toContain(v);
  }
  expect(screen.getByRole("img", { name: /Day P&L after charges \+₹6,100\.00\. Daily loss limit −₹10,000\.00\. Profit floor ₹3,600\.00, 50% of the best ₹7,200\.00\./ })).not.toBeNull();
  expect(screen.getByText(/3 order requests today \(1 placed, 2 moved, 0 cancelled, 0 exits\)/)).not.toBeNull();
});

test("with Hide amounts on, your own figures are starred where they stand", async () => {
  const { container } = await show(state());
  markAmounts(container.querySelector(".tm-page"));
  expect(screen.getByText("Day P&L after charges").nextElementSibling.hasAttribute("data-pv")).toBe(true);
  expect(screen.getByText("Capital counted this morning").nextElementSibling.hasAttribute("data-pv")).toBe(true);
  expect(within(screen.getByRole("table")).getByText("₹31.50").hasAttribute("data-pv")).toBe(true);
});

test("in Paper, a position whose pretend stop was reached reads as out on paper, with no stop figures left standing", async () => {
  const out = { qty: 100, price: 795.05, how: "stop", at: Date.parse("2026-12-07T05:07:30Z") };
  await show(state({ positions: [position({ protected: false, paper: { qty: 0, out, orders: [] } })], alerts: [{ at: Date.parse("2026-12-07T05:07:30Z"), level: "warn", title: "SBIN: the paper stop was reached", text: "Nothing was sent (Paper).", symbol: "SBIN", paper: true }] }));
  const table = screen.getByRole("table");
  expect(table.textContent).toContain("Out on paper Paper: the stop would have closed it at about ₹795.05 (10:37:30 am). Last price");
  expect(table.querySelector("tbody").className).toBe(""); // not marked as unprotected
  for (const label of ["Loss at the stop", "Profit locked in", "Trail distance"]) expect(table.querySelector(`td[data-label="${label}"]`).textContent.trim()).toBe("—");
  // the alert names the stock once
  expect(screen.getByText(/the paper stop was reached/).textContent).not.toMatch(/SBIN: SBIN/);
});

test("a day lock in Paper says what Live would be doing to each position", async () => {
  const out = { qty: 100, price: 806, how: "lock", at: Date.parse("2026-12-07T05:07:30Z") };
  await show(state({ positions: [position({ protected: false, closing: "The day’s loss reached the limit (−₹10,400.00 against −₹10,000.00)", paper: { qty: 0, out, orders: [] } })] }));
  const text = screen.getByRole("table").textContent;
  expect(text).toContain("Paper: the engine would have closed it at about ₹806.00");
  expect(text).toContain("In Live it would be closing now: The day’s loss reached the limit (−₹10,400.00 against −₹10,000.00)");
});

test("a position without a stop at Zerodha is called out in Live, with the seconds it has", async () => {
  await show(state({ mode: "live", positions: [position({ protected: false, cover: { qty: 100, covered: 0, stop: null, by: "none", kind: "stop order" } })] }));
  expect(screen.getByRole("alert").textContent).toContain("1 position is not fully protected at Zerodha right now. The engine is working on it; if a stop cannot be placed within 5 seconds the position is closed.");
  expect(screen.getByRole("table").textContent).toMatch(/Not protected yet No stop at Zerodha yet\./);
});

test("1 Jan 2027: the mode is stated here and switched under Controls on /vdesk, with the Kill Switch", async () => {
  await show(state());
  expect(screen.queryByRole("radio")).toBeNull();
  expect(screen.queryByRole("button", { name: /Kill Switch|Switch to Live/ })).toBeNull();
  expect(screen.getByRole("link", { name: "Mode & Kill Switch" }).getAttribute("href")).toBe("/vdesk#controls");
  cleanup();
  await show(state({ mode: "trail" }));
  expect(screen.getByRole("status").textContent).toContain("Trailing stops · 1 position");
});

const dialog = async (Dlg, g, props = {}) => {
  render(<Dlg g={g} onClose={() => {}} onDone={() => {}} {...props} />);
  await settle();
  return screen.getByRole("dialog");
};

test("going Live spells out every kind of automatic order and needs the tick and the typed words", async () => {
  const done = jest.fn();
  const dlg = await dialog(LiveDialog, state(), { onDone: done });
  for (const words of [/real orders to Zerodha by itself/, /protective stop/, /Changes to that stop/, /when a stop cannot be placed within 5 seconds/, /5 minutes before Zerodha's own intraday square-off/, /cut in size/, /Every pending order cancelled and every position closed/, /It never opens a position/]) expect(dlg.textContent).toMatch(words);
  const go = within(dlg).getByRole("button", { name: "Switch to Live" });
  expect(go.disabled).toBe(true);
  fireEvent.change(within(dlg).getByLabelText("Type GO LIVE to confirm"), { target: { value: "go live" } });
  expect(go.disabled).toBe(true); // the tick is missing
  fireEvent.click(within(dlg).getByRole("checkbox"));
  expect(go.disabled).toBe(false);
  mockAnswers[`PUT ${URL}/mode`] = { settings: {} };
  fireEvent.click(go);
  await settle();
  expect(mockCalls.find((c) => c.method === "PUT")).toEqual({ path: `${URL}/mode`, method: "PUT", body: { mode: "live", confirm: "GO LIVE" } });
  expect(done).toHaveBeenCalledTimes(1);
});

test("Live cannot be confirmed while the Trading switch is OFF, and the server's refusal is shown", async () => {
  const dlg = await dialog(LiveDialog, state({ tradingOn: false }));
  expect(dlg.textContent).toContain("The Trading switch is OFF. Turn it on first: without it no stop can be placed.");
  fireEvent.click(within(dlg).getByRole("checkbox"));
  fireEvent.change(within(dlg).getByLabelText("Type GO LIVE to confirm"), { target: { value: "GO LIVE" } });
  expect(within(dlg).getByRole("button", { name: "Switch to Live" }).disabled).toBe(true);
});

test("the Kill Switch takes two presses, says what it does, and shows what was sent", async () => {
  const dlg = await dialog(KillDialog, state());
  expect(dlg.textContent).toContain("cancels every pending order");
  expect(dlg.textContent).toContain("These are real orders in every mode, Paper too.");
  expect(mockCalls.filter((c) => c.method === "POST")).toHaveLength(0);
  mockAnswers[`POST ${URL}/kill`] = { sent: true, mode: "off", text: "1 orders cancelled, 1 positions closed.", results: [{ kind: "cancel", symbol: "SBIN", ok: true, orderId: "11" }, { kind: "exit", symbol: "SBIN", side: "SELL", quantity: 100, ok: true, orderId: "12" }] };
  fireEvent.click(within(dlg).getByRole("button", { name: "Flatten everything now" }));
  await settle();
  expect(mockCalls.find((c) => c.method === "POST")).toEqual({ path: `${URL}/kill`, method: "POST", body: { confirm: "KILL" } });
  expect(dlg.textContent).toContain("1 orders cancelled, 1 positions closed.");
  expect(dlg.textContent).toContain("SELL 100 SBIN sent (order 12)");
  expect(dlg.textContent).toContain("Sent is not filled.");
});

test("stops left at Zerodha after leaving Live are named, with one press to cancel them", async () => {
  await show(state({ left: { at: "2026-12-07T05:00:00.000Z", orders: [{ id: "9", symbol: "SBIN", side: "SELL", quantity: 100, trigger: 796.4 }], gtts: [{ id: 4, symbol: "INFY" }] } }));
  const banner = screen.getByText(/2 stops the engine placed are still at Zerodha \(SBIN, INFY\)/);
  expect(banner).not.toBeNull();
  mockAnswers[`POST ${URL}/left/cancel`] = { done: 2, failed: [] };
  fireEvent.click(screen.getByRole("button", { name: "Cancel them now" }));
  await settle();
  expect(mockCalls.some((c) => c.method === "POST" && c.path === `${URL}/left/cancel`)).toBe(true);
  expect(mockSnacks[0].text).toBe("2 cancelled.");
});

test("a capital-floor halt is shown, and only the owner gets the reset", async () => {
  const halted = state({ halt: { at: "2026-12-07T04:00:00.000Z", capital: 380000, floor: 400000 } });
  const first = await show(halted, { role: "superadmin", owner: false });
  expect(screen.getByText(/Capital fell below your floor \(₹4,00,000\)/)).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Reset the halt" })).toBeNull();
  first.unmount();
  await show(halted);
  mockAnswers[`POST ${URL}/halt/reset`] = { settings: {} };
  fireEvent.click(screen.getByRole("button", { name: "Reset the halt" }));
  await settle();
  expect(mockCalls.some((c) => c.method === "POST" && c.path === `${URL}/halt/reset`)).toBe(true);
});

test("Limits: a preset is one press, a changed limit is saved with its group, and a refusal in market hours is shown in the server's words", async () => {
  await show(state());
  fireEvent.click(screen.getByRole("tab", { name: "Limits" }));
  expect(screen.getByRole("radio", { name: /^Balanced/ }).getAttribute("aria-checked")).toBe("true");
  mockAnswers[`PUT ${URL}/settings`] = { settings: {} };
  fireEvent.click(screen.getByRole("radio", { name: /^Conservative/ }));
  await settle();
  expect(mockCalls.find((c) => c.method === "PUT").body).toEqual({ preset: "conservative" });

  mockCalls = [];
  const loss = screen.getByLabelText(/Daily loss limit/);
  fireEvent.change(loss, { target: { value: "3" } });
  mockAnswers[`PUT ${URL}/settings`] = new Error("While the market is open a limit can be tightened but not loosened (dailyLossPct). Change it after the close.");
  const group = loss.closest("fieldset");
  fireEvent.click(within(group).getByRole("button", { name: "Save" }));
  await settle();
  expect(mockCalls[0].body.limits.dailyLossPct).toBe("3");
  expect(screen.getByRole("alert").textContent).toContain("While the market is open a limit can be tightened but not loosened (dailyLossPct). Change it after the close.");
  // per-segment and per-stock overrides are there, with the reason there is no per-strategy one
  expect(screen.getByText(/A Zerodha position carries no strategy label/)).not.toBeNull();
  expect(screen.getByLabelText("Options: Risk a trade (% of capital)")).not.toBeNull();
});

test("Per stock: each stock's adaptive trail beside the plain one, the verdict and why, and a run on a press", async () => {
  const sum = (o) => ({ n: 240, net: 0, avg: 0, profitFactor: 1.2, capture: 0.2, gaveBack: 300, maxDrawdown: 9000, noiseRate: 20, ...o });
  mockAnswers[`GET ${URL}/calibration`] = {
    status: { running: false, progress: null, lastAt: "2026-12-05T18:00:00.000Z", due: 3, stocks: 2, accepted: 1, runs: [] },
    report: {
      v: "rg-opt-2",
      stocks: 2,
      accepted: 1,
      at: "2026-12-05T18:00:00.000Z",
      note: "Out-of-sample, after charges and slippage.",
      thin: [{ symbol: "NEWCO", sessions: 30, reasons: [] }],
      overall: { adaptive: { n: 480, net: 30000, avg: 62.5, gaveBack: 310, noiseRate: 18, stopOuts: 300, worstDrawdown: 9000 }, fixedHalf: { n: 480, net: 9000, avg: 18.75, gaveBack: 350, noiseRate: 35, stopOuts: 400, worstDrawdown: 14000 } },
      rows: [
        { symbol: "SBIN", sessions: 240, windows: 6, accepted: true, reasons: [], versus: "fixed 0.5%", pair: { n: 240, mean: 55, se: 20, t: 2.75 }, regimes: [{ name: "trending", n: 120, mean: 80, se: 30, enough: true, ok: true }], adaptive: sum({ net: 22000, capture: 0.31, noiseRate: 14 }), adaptiveDefault: sum({}), fixedTuned: sum({}), fixedHalf: sum({ net: 8800, capture: 0.22, noiseRate: 33 }), profile: { quality: "calibrated", q80: 3.1, n: 214 }, params: TRAIL },
        { symbol: "INFY", sessions: 240, windows: 6, accepted: false, reasons: ["the gain over fixed % (tuned walk-forward) is within noise (t = 0.8, 2 is needed)"], versus: "fixed % (tuned walk-forward)", pair: { n: 240, mean: 6, se: 8, t: 0.8 }, regimes: [], adaptive: sum({ net: 8000 }), adaptiveDefault: sum({}), fixedTuned: sum({ net: 6500 }), fixedHalf: sum({}), profile: { quality: "calibrated", q80: 2.9, n: 190 }, params: TRAIL },
      ],
    },
  };
  await show(state());
  fireEvent.click(screen.getByRole("tab", { name: "Per stock" }));
  await settle();
  const text = screen.getByRole("tabpanel").textContent;
  expect(text).toMatch(/2 stocks measured · 1 with accepted dials · 3 due/);
  expect(text).toMatch(/SBIN240 trades · 240 sessionsTuned dials in use\+₹22,000\.00 against \+₹8,800\.0031% against 22%/);
  expect(text).toMatch(/INFY240 trades · 240 sessionsDefault dials/);
  expect(text).toMatch(/Not accepted: the gain over fixed % \(tuned walk-forward\) is within noise \(t = 0\.8, 2 is needed\)\./);
  expect(text).toMatch(/Too little history to test yet: NEWCO \(30 sessions\)/);
  mockAnswers[`POST ${URL}/calibration/run`] = { started: true, status: {} };
  fireEvent.click(screen.getByRole("button", { name: "Calibrate now" }));
  await settle();
  expect(mockCalls.some((c) => c.method === "POST" && c.path === `${URL}/calibration/run`)).toBe(true);
});

test("Audit log: every line with its reason, and a broken chain is said in plain words", async () => {
  const rows = [
    { n: 3, at: "2026-12-07T05:01:25.000Z", v: "rg-1", mode: "live", kind: "flatten", ok: true, results: [{ kind: "cancel", symbol: "SBIN", ok: true }, { kind: "exit", symbol: "SBIN", quantity: 100, ok: true }, { kind: "exit", symbol: "INFY", quantity: 40, ok: false }], why: "The day's loss reached the limit", prev: "b", hash: "c" },
    { n: 2, at: "2026-12-07T05:00:02.000Z", v: "rg-1", mode: "live", kind: "modify", symbol: "SBIN", orderId: "11", trigger: 801.2, quantity: 100, why: "the trail moved up by more than 2 ticks", prev: "a", hash: "b" },
    { n: 1, at: "2026-12-07T05:00:00.000Z", v: "rg-1", mode: "live", kind: "place", symbol: "SBIN", orderId: "11", trigger: 796.4, quantity: 100, type: "SL-M", why: "a new position: its first stop", prev: "", hash: "a" },
  ];
  mockAnswers[`GET ${URL}/audit?limit=200`] = { intact: true, total: 2, rows };
  const first = await show(state());
  fireEvent.click(screen.getByRole("tab", { name: "Audit log" }));
  await settle();
  expect(screen.getByRole("tabpanel").textContent).toContain("The chain is intact");
  const text = screen.getByRole("table").textContent;
  expect(text).toMatch(/Stop movedqty 100 · trigger ₹801\.20 · order 11SBINthe trail moved up by more than 2 ticks/);
  expect(text).toMatch(/Stop placedqty 100 · trigger ₹796\.40 · SL-M · order 11SBINa new position: its first stop/);
  // a square-off names every order it sent, and one that failed
  expect(text).toContain("cancelled: SBIN · closed: SBIN 100, INFY 40 (failed)AllThe day's loss reached the limit");
  first.unmount();
  mockAnswers[`GET ${URL}/audit?limit=200`] = { intact: false, total: 2, rows };
  await show(state());
  fireEvent.click(screen.getByRole("tab", { name: "Audit log" }));
  await settle();
  expect(screen.getByRole("tabpanel").textContent).toContain("The chain is BROKEN: a line in this log was changed or removed after it was written.");
});

test("Before Live lists what the page can check and what is the owner's to set up", async () => {
  await show(state({ tradingOn: false }));
  fireEvent.click(screen.getByRole("tab", { name: "Before Live" }));
  const panel = screen.getByRole("tabpanel");
  expect(panel.textContent).toContain("Zerodha is connected today");
  expect(panel.textContent).toContain("The Trading switch is ON: no. It is OFF");
  for (const k of ["Static IP", "Daily login", "Algo tagging", "Zerodha's terms", "DDPI for delivery", "Zerodha's Kill Switch", "Audit trail"]) expect(within(panel).getByText(k)).not.toBeNull();
  expect(panel.textContent).toContain("Paper checklist: at least two weeks of trading days");
});

test("the day meter's scale, and the words for a day before its floor is on, a locked day and a day with no capital yet", () => {
  const day = state().day;
  const sc = meterScale(day);
  expect(sc.at(day.lossLimit)).toBeGreaterThan(0);
  expect(sc.at(0)).toBeGreaterThan(sc.at(day.lossLimit));
  expect(sc.at(day.floor)).toBeGreaterThan(sc.at(0));
  expect(sc.at(day.peak)).toBeLessThan(100);
  expect(sc.at(-1e9)).toBe(0);
  expect(meterScale({ ...day, lossLimit: null })).toBeNull();
  const { rerender } = render(<DayMeter day={{ ...day, activated: false, floor: null, keepPct: null, net: -1200, peak: 0 }} mode="paper" />);
  expect(screen.getByText("Profit floor switches on at").nextElementSibling.textContent).toContain("₹5,000.00");
  expect(screen.getByText("Best profit today").nextElementSibling.textContent).toContain("None yet");
  rerender(<DayMeter day={{ ...day, lock: { kind: "loss", at: Date.parse("2026-12-07T06:00:00Z"), net: -10050, level: -10000 } }} mode="paper" />);
  expect(screen.getByRole("status").textContent).toContain("the daily loss limit was hit. In Live every position would now be closed and new entries refused. Paper: nothing was sent.");
  rerender(<DayMeter day={null} mode="paper" />);
  expect(screen.getByText(/The day's figures appear once Zerodha is connected/)).not.toBeNull();
});

test("the small words: money, how a position is covered, and the stock's profile", () => {
  expect(rs(-1234.5)).toBe("−₹1,234.50");
  expect(signed(0)).toBe("+₹0.00");
  expect(rs(null)).toBe("—");
  expect(coverWords(position({ cover: { covered: 60, kind: "GTT", stop: 790 }, qty: 100 }), "live")).toBe("GTT at Zerodha for 60 at ₹790.00 (60 of 100 covered)");
  expect(coverWords(position({ cover: { covered: 100, stop: 790, by: "exit" }, qty: 100 }), "live")).toBe("Being closed by the Exit Guard: its order at Zerodha covers 100");
  expect(coverWords(position({ paper: { qty: 100, out: null, orders: [{ id: "p1", type: "SL-M", trigger: 796.4, quantity: 100 }] } }), "paper")).toBe("Paper: SL-M 100 at ₹796.40 would be at Zerodha");
  expect(coverWords(position({ cover: { covered: 40, leaving: 60, stop: 790, by: "ours" }, qty: 100 }), "live")).toBe("Stop order at Zerodha for 40 at ₹790.00 (40 of 100 covered); 60 wait in your own exit order: no stop can rest beside it, the engine closes them itself at the stop");
  expect(coverWords(position({ cover: { covered: 0, leaving: 100, stop: null, by: "none" }, qty: 100 }), "live")).toMatch(/^100 wait in your own exit order/);
  // a delivery position: the pretend GTT is not in the list of day orders, and is still named
  expect(coverWords(position({ product: "CNC", cover: { qty: 300, covered: 300, stop: 141.1, by: "ours", kind: "GTT" }, paper: { qty: 300, out: null, orders: [] } }), "paper")).toBe("Paper: a GTT for 300 at ₹141.10 would be at Zerodha");
  // part booked on paper, the rest still covered
  expect(coverWords(position({ paper: { qty: 50, out: { qty: 50, price: 812, how: "book", at: 1 }, orders: [{ id: "p2", type: "SL-M", trigger: 801.2, quantity: 50 }] } }), "paper")).toBe("Paper: SL-M 50 at ₹801.20 would be at Zerodha; 50 already closed on paper at about ₹812.00");
  expect(profileWords(position({ fallback: true }))).toMatch(/not called calibrated/);
  expect(profileWords(position({ profile: { quality: "none", sessions: null, pullbacks: null }, calibrated: null }))).toMatch(/Too little history for a profile of its own/);
});

test("8 Dec 2026: Paper with the Trading switch ON and nothing resting at Zerodha says so, with the way to the controls", async () => {
  const bare = position({ protected: true, cover: { qty: 100, covered: 0, stop: null, by: "none", kind: "stop order" } });
  await show(state({ positions: [bare] }));
  const banner = document.querySelector(".gdn-paper-bare");
  expect(banner).not.toBeNull();
  expect(banner.textContent).toContain("1 open position has no stop at Zerodha.");
  expect(banner.textContent).toContain("the Risk Guardian is in Paper");
  expect(within(banner).getByRole("link", { name: "Controls" }).getAttribute("href")).toBe("/vdesk#controls");
  expect(mockCalls.filter((c) => c.method !== "GET")).toHaveLength(0);
});

test("8 Dec 2026: no such banner with your own stop resting, with the Trading switch OFF, or in Live", async () => {
  await show(state());
  expect(document.querySelector(".gdn-paper-bare")).toBeNull();
  cleanup();
  const bare = position({ cover: { qty: 100, covered: 0, stop: null, by: "none", kind: "stop order" } });
  await show(state({ tradingOn: false, positions: [bare] }));
  expect(document.querySelector(".gdn-paper-bare")).toBeNull();
  cleanup();
  await show(state({ mode: "live", positions: [bare] }));
  expect(document.querySelector(".gdn-paper-bare")).toBeNull();
});

test("28 Dec 2026: a limit left blank is named and nothing is sent; it is never 'saved'", async () => {
  await show(state());
  fireEvent.click(screen.getByRole("tab", { name: "Limits" }));
  mockCalls = [];
  const loss = screen.getByLabelText(/Daily loss limit/);
  fireEvent.change(loss, { target: { value: "" } });
  fireEvent.click(within(loss.closest("fieldset")).getByRole("button", { name: "Save" }));
  await settle();
  expect(mockCalls.filter((c) => c.method === "PUT")).toEqual([]);
  expect(screen.getByRole("alert").textContent).toContain("Not saved: enter a figure in Daily loss limit.");
});

test("1 Jan 2027: a position whose stop the owner cancelled says so, is not called unprotected, and can be trailed again", async () => {
  const bare = position({ protected: false, waived: "2026-12-07T05:00:00.000Z", cover: { qty: 100, covered: 0, stop: null, by: "none", kind: "stop order" } });
  await show(state({ mode: "trail", positions: [bare] }));
  const table = screen.getByRole("table");
  expect(table.textContent).toContain("Stop cancelled by you");
  expect(table.textContent).toContain("You cancelled this position's stop, so no further one is placed");
  expect(screen.queryByText(/The engine is working on it/)).toBeNull();
  mockAnswers[`POST ${URL}/trail-again`] = { ok: true };
  fireEvent.click(screen.getByRole("button", { name: "Trail it again" }));
  await settle();
  expect(mockCalls.find((c) => c.method === "POST")).toEqual({ path: `${URL}/trail-again`, method: "POST", body: { key: bare.key } });
});
