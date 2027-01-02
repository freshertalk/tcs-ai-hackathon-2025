import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import SniperHost, { ShotCard } from "./SniperHost";
import SniperBoard from "./SniperBoard";
import Setups from "./Setups";
import { TradeContext as TradeCtx } from "../stock/trade/TradeContext";
import { refresh } from "./store";

global.IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../stock/analyzer/Watchlist", () => ({ SymbolSearch: ({ onPick }) => <button onClick={() => onPick("INFY")}>pick</button> }));
jest.mock("../stock/analyzer/liveTicks", () => ({ useTick: () => null }));

const now = Date.now();
const READY = {
  id: "s1:ready", kind: "ready", shotId: "s1", symbol: "SBIN", side: "long", setup: "Opening range break", why: "A close beyond the range.", grade: "A", at: now, until: now + 90000,
  mode: "paper", simulated: true, practice: false, order: { quantity: 16, price: 802, stop: 792, target: 816, touch: 800, riskRs: 160, gainRs: 224, charges: 20, margin: null, rr: 1.4 },
  odds: { words: "Of the last 600 shots like this one, 380 reached the target.", range: "59% to 67%.", why: "" }, checks: [{ id: "a", name: "The market agrees", ok: true, text: "Up 0.4%." }], cancels: "a price past ₹802.", second: null,
};
const VIEW = {
  at: new Date(now).toISOString(), max: 15, mode: "paper", open: true, note: "", demoted: {}, suggested: ["TCS"], asks: [READY],
  settings: { enabled: true, stocks: ["SBIN"], group: "", maxShots: 3, grade: "A", fromMin: 570, toMin: 885, leftMin: 45, chaseR: 0.25, spreadR: 0.1, room: 0.9, countdownSec: 90, fillSec: 45, practice: true, phone: true, half: true },
  range: { maxShots: [1, 10], fromMin: [560, 720], toMin: [600, 905], leftMin: [10, 180], chaseR: [0, 0.5], spreadR: [0.02, 0.5], room: [0.5, 1], countdownSec: [20, 300], fillSec: [10, 180] },
  rows: [
    { symbol: "TCS", state: "idle", missing: "The market has no direction.", side: "", last: 3900, trigger: null, checks: [], sector: "IT" },
    { symbol: "SBIN", state: "armed", missing: "No proven long set-up has triggered yet.", side: "long", last: 800, trigger: { name: "yesterday's high", price: 804 }, checks: READY.checks, setup: "", sector: "Banks" },
  ],
  today: { taken: 1, max: 3, ready: 2, practice: 0, shots: [{ id: "x", symbol: "INFY", side: "short", setupName: "VWAP pullback", at: now, status: "taken", real: { net: -120.5, r: -0.8 }, outcome: { r: -1 }, endWhy: "Stopped out." }] },
  measured: null, record: { all: { ready: 2, graded: 1, hits: 0, avgR: -1 }, taken: { ready: 1, graded: 1, hits: 0, avgR: -1 }, left: { ready: 0, graded: 0 }, practice: { ready: 1, graded: 0 } },
  slippage: { used: 0.05, measured: false, from: "assumed; 3 of the 30 real orders needed are in", real: { n: 3 }, byStock: [], byTime: [] },
};

let box;
let root;
let calls;
let answer;
beforeEach(() => {
  calls = [];
  answer = { ok: true, status: 200, json: { ok: true } };
  global.fetch = jest.fn(async (url, o = {}) => {
    calls.push([o.method || "GET", String(url), o.body ? JSON.parse(o.body) : null]);
    const a = (o.method || "GET") === "GET" ? { ok: true, status: 200, json: VIEW } : answer;
    return { ok: a.ok, status: a.status, headers: { get: () => "application/json" }, json: async () => a.json, text: async () => JSON.stringify(a.json) };
  });
  box = document.createElement("div");
  document.body.appendChild(box);
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
});
const draw = async (el) => {
  await act(async () => root.render(el));
  await act(async () => refresh());
};
const button = (re) => [...box.querySelectorAll("button")].find((b) => re.test(b.textContent));
const posts = () => calls.filter(([m]) => m !== "GET");

const PICK = { setup: "p1", name: "The gap carries on at 9:30 AM", stage: "proven", symbol: "TCS", side: "short", entry: 3900, stop: 3950, target: null, at: new Date(now).toISOString() };
const FACTORY = {
  running: false, error: "", note: "", proven: 1, trial: 1, history: { stocks: 40, wanted: 100, running: true },
  search: { available: true, tried: 22680, fair: 900, positive: 12, stocks: 100, sessions: 1240, from: "2021-12-28", to: "2026-12-24", bestT: 2.4, luck95: 3.9, passed: 0 },
  setups: [{ id: "p1", name: PICK.name, stage: "proven", why: "It made 0.3R a day.", past: { n: 200, R: 0.12 }, now: { days: 40, R: 0.3 } }, { id: "t1", name: "Below VWAP", stage: "trial", why: "", next: 12, past: { n: 90, R: 0.05 }, now: { days: 28, R: -0.02 } }],
  picks: [PICK, { ...PICK, setup: "t1", stage: "trial", symbol: "INFY", side: "long", target: 1650, name: "Below VWAP" }],
};
test("set-ups: one on trial is paper with no button, a proven one opens the ticket and sends nothing", async () => {
  const opened = [];
  await act(async () => root.render(<TradeCtx.Provider value={{ openTicket: (t) => opened.push(t) }}><Setups v={FACTORY} /></TradeCtx.Provider>));
  const rows = [...box.querySelectorAll("li")];
  expect(rows[1].textContent).toMatch(/INFY ▲ long.*Paper only\./);
  expect(rows[1].querySelector("button")).toBeNull();
  expect(box.querySelectorAll("button")).toHaveLength(1);
  await act(async () => button(/Open the ticket/).click());
  expect(opened[0]).toMatchObject({ symbol: "TCS", side: "SELL", product: "MIS", price: 3900, plan: { stop: 3950, target: null } });
  expect(posts()).toHaveLength(0);
  expect(box.textContent).toMatch(/None passed the test for luck/);
  await act(async () => root.render(<Setups v={{ ...FACTORY, search: null, setups: [], picks: [], proven: 0, trial: 0 }} />));
  expect(box.textContent).toMatch(/first search has not run yet/);
});

test("the overnight pair is paper until proven; a proven one opens a ticket for each half and sends nothing", async () => {
  const pair = { stage: "trial", why: "", next: 39, since: "2026-12-28", stopPct: 1.5, note: "", past: { days: 190, gross: 0.21, net: 0.09, t: 1.2, won: 56, worst: -1.6 }, now: { days: 1, net: -0.05 }, picks: [{ symbol: "HINDALCO", side: "long", entry: 900, stop: 886.5 }, { symbol: "LTM", side: "short", entry: 4106, stop: 4167.6 }] };
  const v = { search: null, setups: [], picks: [], proven: 0, trial: 0, pair };
  const opened = [];
  const show = (x) => act(async () => root.render(<TradeCtx.Provider value={{ openTicket: (t) => opened.push(t) }}><Setups v={x} /></TradeCtx.Provider>));
  await show(v);
  for (const w of ["On trial (paper)", "HINDALCO ▲ buy", "LTM ▼ sell short", "Paper only.", "+0.21% a trade before costs, +0.09% after them", "Judged after 39 more days"]) expect(box.textContent).toContain(w);
  expect(box.querySelectorAll("button")).toHaveLength(0);
  await show({ ...v, pair: { ...pair, stage: "proven" } });
  const both = [...box.querySelectorAll("button")];
  expect(both).toHaveLength(2);
  await act(async () => both[1].click());
  expect(opened[0]).toMatchObject({ symbol: "LTM", side: "SELL", product: "MIS", plan: { stop: 4167.6 } });
  expect(posts()).toHaveLength(0);
});

test("a ready shot shows the whole order, says SIMULATED, and one press sends exactly what is shown", async () => {
  await draw(<SniperHost armMs={0} />);
  const text = box.textContent;
  for (const w of ["SBIN", "Buy 16 at ₹802.00 or better", "SIMULATED", "₹792.00", "₹816.00", "₹160.00", "Of the last 600 shots like this one, 380 reached the target.", "Ended by: a price past ₹802."]) expect(text).toContain(w);
  expect(posts()).toEqual([]);
  await act(async () => button(/Buy 16 with its stop/).click());
  expect(posts()).toEqual([["POST", "/api/admin/market/sniper/s1/take", { quantity: 16, price: 802, stop: 792, mode: "paper" }]]);
});

test("a card that has just appeared cannot be pressed, nor one whose time is over", async () => {
  await draw(<ShotCard a={READY} left={50} onYes={() => {}} onNo={() => {}} />);
  expect(button(/Buy 16/).disabled).toBe(true);
  await act(async () => root.render(<ShotCard key="2" a={READY} left={0} armMs={0} onYes={() => {}} onNo={() => {}} />));
  expect(button(/Buy 16/).disabled).toBe(true);
  expect(button(/Let it pass/).disabled).toBe(false);
});

test("a practice shot never shows odds as if they were measured", async () => {
  await draw(<ShotCard a={{ ...READY, practice: true, odds: { ...READY.odds, why: "Only 12 shots of this kind." } }} left={9} armMs={0} />);
  expect(box.textContent).toContain("Odds not measured yet. Only 12 shots of this kind. This one is practice.");
  expect(box.textContent).not.toContain("380 reached");
});

test("a proposal on a shot under way carries its own button", async () => {
  await draw(<ShotCard a={{ id: "s1:half", kind: "half", shotId: "s1", symbol: "SBIN", side: "long", title: "SBIN is one risk ahead", text: "Book half (8 of 16)?", yes: "Book half", act: "half", quantity: 16, nowR: 1.02, simulated: false }} left={0} armMs={0} />);
  expect(box.textContent).toContain("+1.02R");
  expect(box.textContent).not.toContain("SIMULATED");
  expect(button(/^Book half$/).disabled).toBe(false);
});

test("the board: nearest to a shot first, what is missing, the distance, the record and where the odds come from", async () => {
  await draw(<SniperBoard />);
  // one slim line until it is opened (1 Jan 2027): it says how many wait, and a ready shot is never behind the fold
  expect(box.textContent).toMatch(/1 armed: waiting for the trigger · 1 of 3 shots used today/);
  expect(box.querySelector(".sn-more-box")).toBeNull();
  await act(async () => button(/^Sniper$/).click());
  const rows = [...box.querySelectorAll(".sn-row b")].map((x) => x.textContent);
  expect(rows[0]).toBe("SBIN");
  const text = box.textContent;
  for (const w of ["No proven long set-up has triggered yet.", "0.50% to yesterday's high ₹804.00", "1 of 3 shots used today", "The odds have not been measured on this server yet", "0.05% a side, assumed; 3 of the 30 real orders needed are in", "−1.00R", "Stopped out."]) expect(text).toContain(w);
  await act(async () => button(/\+ TCS/).click());
  expect(posts()[0]).toEqual(["PUT", "/api/admin/market/sniper/settings", { stocks: ["SBIN", "TCS"] }]);
});

test("the limits are saved from one form", async () => {
  await draw(<SniperBoard groups={[{ id: "list:1", name: "Mine", kind: "own" }]} />);
  await act(async () => button(/^Sniper$/).click());
  await act(async () => button(/^Limits$/).click());
  await act(async () => button(/^Save$/).click());
  expect(posts()[0][2]).toMatchObject({ maxShots: 3, grade: "A", fromMin: 570, chaseR: 0.25 });
});

test("measured odds: what was said against what happened, a miss is called off, and why each way out is used or not", async () => {
  const was = VIEW.measured;
  VIEW.measured = {
    at: now, where: "the VPS", days: 240, shots: 9000, kinds: 60, proven: 4, enough: true, reason: "",
    said: { rows: [{ from: 40, to: 45, n: 1200, said: 42.1, happened: 41.5, lo: 37.2, hi: 46, ok: true }, { from: 60, to: 70, n: 200, said: 63, happened: 48, lo: 40, hi: 56, ok: false }], picked: { n: 120, hitPct: 47.5, avgR: 0.12, perWeek: 3 } },
    exits: [{ id: "vwap", kind: "early", name: "VWAP crossed back", text: "a close on the wrong side", keep: false, why: "It does not pay in both parts." }],
  };
  try {
    await draw(<SniperBoard />);
    await act(async () => button(/^Sniper$/).click());
    const text = box.textContent;
    for (const w of ["42.1%41.5%37–46%1,200", "48% (off)", "would have given 120 shots (3 a week): 47.5% reached the target, +0.12R each after costs", "VWAP crossed back (not used)", "4 of 60 kinds of shot passed"]) expect(text).toContain(w);
  } finally {
    VIEW.measured = was;
  }
});

test("the opening trades are paper until proven, both sides, each form with its record; a proven one opens a ticket and sends nothing", async () => {
  const form = { id: "a", name: "Sell short what opened 1.5% or more above the middle stock, out at 10:15 AM", stage: "trial", why: "", next: 40, since: "2026-12-28", past: { days: 190, gross: 0.38, net: 0.19, t: 1.8, won: 53, worst: -1.3 }, now: { days: 0 } };
  const picks = [{ form: "a", stage: "trial", symbol: "MADEUPCO", side: "short", over: 4.2, entry: 500, stop: 512.5, out: "10:15 AM" }, { form: "b", stage: "trial", symbol: "OTHERCO", side: "long", over: 3, entry: 200, stop: 195, out: "1:15 PM" }];
  const jump = { forms: [form], search: { days: 230, tried: 36, passed: 2, to: "2026-12-28" }, picks, note: "", stopPct: 2.5 };
  const v = { search: null, setups: [], picks: [], proven: 0, trial: 0, jump };
  const opened = [];
  const show = (x) => act(async () => root.render(<TradeCtx.Provider value={{ openTicket: (t) => opened.push(t) }}><Setups v={x} /></TradeCtx.Provider>));
  await show(v);
  for (const w of ["Opening trades: On trial (paper)", "MADEUPCO ▼ sell short", "OTHERCO ▲ buy", "out at 1:15 PM", "Paper only.", "+0.19% after them", "Judged after 40 more days", "2 of 36 forms"]) expect(box.textContent).toContain(w);
  expect(box.textContent).not.toMatch(/NaN|undefined|null/);
  expect(box.querySelectorAll("button")).toHaveLength(0);
  await show({ ...v, jump: { ...jump, forms: [{ ...form, stage: "proven" }], picks: [{ ...picks[0], stage: "proven" }, picks[1]] } });
  expect(box.querySelectorAll("button")).toHaveLength(1);
  await act(async () => box.querySelector("button").click());
  expect(opened[0]).toMatchObject({ symbol: "MADEUPCO", side: "SELL", product: "MIS", price: 500, plan: { stop: 512.5 } });
  expect(posts()).toHaveLength(0);
});

test("the learned ranking says what its replay was worth, and stays paper until proven", async () => {
  const form = (at, id) => ({ id, at, stage: "trial", why: "", next: 40, since: "2026-12-30", past: { days: 900, gross: 0.03, net: -0.09, t: -1.9, won: 44, worst: -2.5, ic: 0.012, icT: 1.9 }, now: { days: 0 } });
  const picks = [{ form: "r", when: "10:15 AM", stage: "trial", symbol: "MADEUPCO", side: "long", expected: 0.2, entry: 500, stop: 490, stopPct: 2 }, { form: "r", when: "10:15 AM", stage: "trial", symbol: "OTHERCO", side: "short", expected: -0.2, entry: 200, stop: 204, stopPct: 2 }];
  const rank = { learned: "2026-12-30", forms: [form("10:15 AM", "r"), form("11:15 AM", "s")], leans: [], picks, note: "" };
  const v = { search: null, setups: [], picks: [], proven: 0, trial: 0, rank };
  const show = (x) => act(async () => root.render(<TradeCtx.Provider value={{ openTicket: () => {} }}><Setups v={x} /></TradeCtx.Provider>));
  await show(v);
  for (const w of ["Learned ranking: On trial (paper)", "10:15 AM: MADEUPCO ▲ buy", "OTHERCO ▼ sell short", "Paper only.", "−0.09% after them", "Its order tells very little about what follows", "Judged after 40 more days"]) expect(box.textContent).toContain(w);
  expect(box.textContent).not.toMatch(/NaN|undefined|null/);
  expect(box.querySelectorAll("button")).toHaveLength(0);
  await show({ ...v, rank: { ...rank, picks: picks.map((x) => ({ ...x, stage: "proven" })) } });
  expect(box.querySelectorAll("button")).toHaveLength(2);
});

test("new information says how much is read, what it was worth against luck, and keeps what paid on paper", async () => {
  const files = { wanted: 1232, read: 1200, delivery: 1200, futures: 1190, notThere: 0, error: "", running: false };
  const row = { name: "delivery", at: 560, way: "hi", days: 590, ic: 0.01, icT: 1.1, gross: 0.15, net: 0.02, stress: -0.01, t: 0.4, late: 0, pass: false };
  const sum = (net) => ({ days: 900, net, gross: net + 0.12 });
  const study = { at: "", sessions: 1180, from: "2022-02-01", to: "2026-12-31", tried: 28, luck95: 3.1, passed: 0, rows: [row], ranks: [{ at: 615, sessions: 1180, base: sum(-0.02), more: sum(0.02), sure: sum(0.05) }, { at: 675, sessions: 0, base: null, more: null, sure: null }] };
  const v = { search: null, setups: [], picks: [], proven: 0, trial: 0 };
  const show = (info) => act(async () => root.render(<TradeCtx.Provider value={{ openTicket: () => {} }}><Setups v={{ ...v, info }} /></TradeCtx.Provider>));
  await show({ files: { ...files, read: 300, error: "NSE answered 503" }, study: null, forms: [], running: false });
  for (const w of ["New information: Being collected", "300 of 1,232 sessions read", "asked again by itself"]) expect(box.textContent).toContain(w);
  await show({ files, study, forms: [], running: false });
  for (const w of ["Nothing paid yet", "0 of 28 figures paid beyond luck", "“delivery” at 9:20 AM: +0.02% a trade, score 0.4; luck alone reaches 3.1", "Learned ranking, 10:15 AM: −0.02% a trade after costs without them, +0.02% with them"]) expect(box.textContent).toContain(w);
  await show({ files, study, forms: [{ id: "info-615", text: "The learned ranking with the new information, 10:15 AM", stage: "trial", why: "", next: 40, since: "2026-12-31", now: { days: 0, R: null, t: null } }], running: false });
  for (const w of ["New information: On trial (paper)", "No new day on trial yet.", "Judged after 40 more days"]) expect(box.textContent).toContain(w);
  expect(box.querySelectorAll("button").length).toBe(0);
});
