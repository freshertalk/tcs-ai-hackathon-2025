import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { Cockpit, InPlay, OrderSwitch } from "./Cockpit";

// 11 Dec 2026, the owner: "redesign /vdesk … best for day trading". The band a trading day opens on: the session, your money,
// what needs a look, the ways in; and the followed stocks with a trade in play. Reads only; made-up figures.

const at = (date, hm) => Date.parse(`${date}T${hm}:00+05:30`);
const clock = (hm) => {
  const [h, m] = hm.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
};
const PH = [
  ["preopen", "Before the open", "09:00", "09:15", false, "The market opens at 9:15 AM."],
  ["opening", "Opening range forming", "09:15", "09:30", false, "No entries until 9:30 AM."],
  ["morning", "Morning session", "09:30", "11:30", true, "The cleanest breakouts of the day."],
  ["midday", "Midday lull", "11:30", "13:30", true, "11:30 AM – 1:30 PM: volume thins."],
  ["afternoon", "Afternoon session", "13:30", "14:45", true, "Trends often resume."],
  ["late", "Last hour — no fresh entries", "14:45", "15:25", false, "Manage what is open; do not start anything."],
  ["squareoff", "Square-off window", "15:25", "15:30", false, "Be flat before that."],
];
const day = (date, short) => ({
  date,
  short,
  trading: true,
  preOpenAt: at(date, "09:00"),
  opensAt: at(date, "09:15"),
  closesAt: at(date, "15:30"),
  preOpenClock: "9:00 AM",
  openClock: "9:15 AM",
  closeClock: "3:30 PM",
  squareOffAt: at(date, "15:25"),
  squareOffClock: "3:25 PM",
  phases: PH.map(([id, label, a, b, entries, note]) => ({ id, label, entries, note, from: clock(a), to: clock(b), fromAt: at(date, a), toAt: at(date, b) })),
});
const NS = { status: "ready", data: { today: day("2026-12-11", "Fri 11 Dec"), next: { ...day("2026-12-14", "Mon 14 Dec"), daysAway: 3 } } };
const ACCOUNT = {
  numbers: { total: 835, booked: 640, unrealised: 195, open: 2, closed: 1, noStop: ["TATASTEEL"], partStop: [] },
  charges: { total: 56.87 },
  room: { on: true, locked: false, loss: 1500, lossUsedPct: 80 },
  equity: { available: 250000, usedPct: 12 },
  trading: true,
  attention: [
    { id: "no-stop", level: "danger", text: "No stop-loss order in today’s order book for TATASTEEL." },
    { id: "loss", level: "warn", text: "80% of today’s loss limit is used." },
    { id: "margin", level: "warn", text: "A third thing." },
  ],
};
const LAUNCH = [
  { label: "Watchlist", text: "Your stocks", href: "/vdesk/stock-report?view=watchlist" },
  { label: "Positions", text: "Positions, orders, funds", href: "/vdesk/stock-report?view=account" },
];

afterEach(() => jest.useRealTimers());
const clockAt = (date, hm) => {
  jest.useFakeTimers();
  jest.setSystemTime(at(date, hm));
};

test("while the day runs: the phase now, what comes next by the clock, the day as a rail, your money, what needs a look, the ways in", () => {
  clockAt("2026-12-11", "11:40");
  render(<Cockpit ns={NS} mine status={{ connected: true, goal: { available: true, enabled: true, progressPct: 27.8, target: 3000 } }} account={ACCOUNT} launch={LAUNCH} deskHref="/vdesk/stock-report" />);
  const band = screen.getByRole("region", { name: "Trading now" });
  expect(within(band).getByText("Midday lull")).toBeTruthy();
  expect(within(band).getByText("11:30 AM – 1:30 PM: volume thins.")).toBeTruthy();
  const next = within(band).getByRole("list", { name: "Next, by the clock" });
  expect([...next.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["Afternoon session from 1:30 PM in 1 h 50 min", "No new entries from 2:45 PM in 3 h 5 min", "MIS square-off 3:25 PM in 3 h 45 min"]);
  // the rail: seven phases, "now" in the midday one, 41% of the day gone
  const rail = within(band).getByRole("img", { name: /now in “Midday lull”, 41% of the day gone/ });
  expect(rail.querySelectorAll(".ck-seg").length).toBe(7);
  expect(rail.querySelector(".ck-seg.is-now").classList.contains("is-midday")).toBe(true);
  expect(rail.querySelector(".ck-now").style.left).toBe(`${(160 / 390) * 100}%`);
  // your money, from the account the page shows further down
  const tiles = within(band).getByRole("list", { name: "Your money today" });
  expect([...tiles.querySelectorAll(".ck-tile__k")].map((k) => k.textContent)).toEqual(["Today’s P&L", "Daily goal", "Loss room left", "Open positions", "Margin available", "Trading switch"]);
  expect(tiles.querySelector(".is-pnl .ck-tile__v").textContent).toBe("+₹835.00");
  expect(tiles.querySelector(".is-pnl small").textContent).toBe("Net +₹778.13 after charges ₹57");
  expect(tiles.querySelector(".is-open").classList.contains("is-danger")).toBe(true);
  expect(tiles.querySelector(".is-risk").classList.contains("is-danger")).toBe(true);
  // the tiles are your own money: inside a zone that "Hide amounts" stars
  expect(tiles.classList.contains("ck-money")).toBe(true);
  // the first two of what needs a look, and how many more
  const attn = within(band).getByRole("list", { name: "Needs a look now" });
  expect([...attn.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["!No stop-loss order in today’s order book for TATASTEEL.", "•80% of today’s loss limit is used.", "and 1 more under Your account"]);
  // the ways in open in their own tab
  const ways = within(band).getByRole("navigation", { name: "Open a trading workspace" });
  expect([...ways.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href"), a.target])).toEqual([
    ["Watchlist", "/vdesk/stock-report?view=watchlist", "_blank"],
    ["Positions", "/vdesk/stock-report?view=account", "_blank"],
  ]);
  // nothing here can send an order
  expect(band.querySelector("button, input, select, form")).toBeNull();
});

test("outside the day: why the market is shut and when the next session comes; no rail", () => {
  clockAt("2026-12-11", "18:45");
  render(<Cockpit ns={NS} mine={false} launch={[]} />);
  const band = screen.getByRole("region", { name: "Trading now" });
  expect(within(band).getByText("Closed for the day")).toBeTruthy();
  expect(within(band).getByText(/The next session is Mon 14 Dec\./)).toBeTruthy();
  expect([...within(band).getByRole("list", { name: "The next session" }).querySelectorAll("li")].map((li) => li.textContent)).toEqual(["Pre-open 9:00 AM in 2 d 14 h", "Opens 9:15 AM in 2 d 14 h"]);
  expect(band.querySelector(".ck-bar")).toBeNull();
  // someone without an account here sees no money tile
  expect(band.querySelector(".ck-tiles")).toBeNull();
});

test("your account not connected, or not read yet, says so and shows no figure", () => {
  clockAt("2026-12-11", "11:40");
  const { rerender } = render(<Cockpit ns={NS} mine status={{ connected: false }} account={null} deskHref="/vdesk/stock-report" />);
  expect(screen.getByText(/Your Zerodha account is not connected/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open the Desk" }).getAttribute("href")).toBe("/vdesk/stock-report");
  expect(document.querySelector(".ck-tiles")).toBeNull();
  rerender(<Cockpit ns={NS} mine status={{ connected: true }} account={null} />);
  expect(screen.getByText("Reading your account…")).toBeTruthy();
  rerender(<Cockpit ns={NS} mine status={{ connected: true }} account={null} accountError="Zerodha is not answering" />);
  expect(screen.getByText("Your account could not be read: Zerodha is not answering")).toBeTruthy();
  // with no session answer, no account and no way in, there is nothing to draw
  const { container } = render(<Cockpit ns={null} mine={false} launch={[]} />);
  expect(container.firstChild).toBeNull();
});

test("the page-order control: three choices, the one in force pressed", () => {
  const picked = [];
  render(<OrderSwitch choice="auto" mode="live" onPick={(id) => picked.push(id)} />);
  const group = screen.getByRole("group", { name: "The order of this page" });
  expect([...group.querySelectorAll("button")].map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([
    ["Auto", "true"],
    ["Live first", "false"],
    ["Review first", "false"],
  ]);
  expect(within(group).getByText("The live market is first now.")).toBeTruthy();
  fireEvent.click(within(group).getByRole("button", { name: "Review first" }));
  expect(picked).toEqual(["review"]);
});

const deskOf = (s) => `/vdesk/stock-report?s=${s}`;
const LIVE = {
  at: "2026-12-11T06:10:05.000Z",
  mode: "kite",
  followed: 14,
  read: 14,
  session: "live",
  counts: { long: 1, short: 1, waitLong: 1, waitShort: 0, flat: 11, pending: 0 },
  inPlay: [
    { symbol: "PNB", name: "PUNJAB NATIONAL BANK", last: 149.9, changePct: -0.73, daily: { score: 69, label: "Strongly bullish", rsi: 61 }, live: { available: true, state: "short", side: "short", score: -85, plan: { side: "short", entry: 149.9, stop: 150.85, target: 148.95 } } },
    { symbol: "SBIN", name: "STATE BANK OF INDIA", last: 1134.8, changePct: 0.42, daily: { score: 89, label: "Strongly bullish", rsi: 76 }, live: { available: true, state: "long", side: "long", score: 78, plan: { side: "long", entry: 1134.8, stop: 1128.6, target: 1141 } } },
  ],
  waiting: [{ symbol: "ITC", name: "ITC", last: 417.2, changePct: 0.1, daily: null, live: { available: true, state: "wait-long", side: "long", score: 48, triggers: { long: 419, short: 414.5 } } }],
  leaders: { bullish: [], bearish: [] },
  failed: {},
};

test("in play: the strongest first with the prices the live call works with; each opens on the Desk; the same words as the Watchlist", () => {
  render(<InPlay data={LIVE} deskOf={deskOf} watchlistHref="/vdesk/stock-report?view=watchlist" deskHref="/vdesk/stock-report" />);
  const box = screen.getByRole("region", { name: "In play on your watchlist" });
  expect(within(box).getByLabelText("The live calls on your watchlist now").textContent).toBe("▲ 1 long▼ 1 short1 waiting11 no trade");
  const rows = [...box.querySelectorAll(".ipl-row")].map((li) => [...li.children].map((c) => c.textContent));
  expect(rows).toEqual([
    ["PNB", "149.90 −0.73%", "▼ SHORT in playscore -85", "Sell 149.90 · SL 150.85 · Target 148.95", "Daily: Strongly bullish +69"],
    ["SBIN", "1,134.80 +0.42%", "▲ LONG in playscore +78", "Buy 1,134.80 · SL 1,128.60 · Target 1,141.00", "Daily: Strongly bullish +89"],
    ["ITC", "417.20 +0.10%", "▲ WAIT · long sidescore +48", "Long above 419.00 · Short below 414.50", ""],
  ]);
  const link = within(box).getByRole("link", { name: "SBIN" });
  expect([link.getAttribute("href"), link.target, link.rel]).toEqual(["/vdesk/stock-report?s=SBIN", "_blank", "noopener noreferrer"]);
  expect(within(box).getByText(/A reading, not advice; no order is placed from here\./)).toBeTruthy();
  expect(box.querySelector("button, input, select, form")).toBeNull();
});

test("in play, outside the session: the daily leaders for the session ahead; and what is said when nothing can be shown", () => {
  const daily = { ...LIVE, session: "daily", inPlay: [], waiting: [], leaders: { bullish: [{ symbol: "SBIN", name: "STATE BANK OF INDIA", last: 1146.05, changePct: 1.42, daily: { score: 89, label: "Strongly bullish", rsi: 75.8 }, live: null }], bearish: [] } };
  const { rerender } = render(<InPlay data={daily} deskOf={deskOf} watchlistHref="/w" deskHref="/d" />);
  const box = screen.getByRole("region", { name: "For the next session" });
  expect([...box.querySelector(".ipl-row").children].map((c) => c.textContent)).toEqual(["SBIN", "1,146.05 +1.42%", "▲ Strongly bullishscore +89", "STATE BANK OF INDIA", "RSI 76"]);
  expect(within(box).getByText("No followed stock reads bearish on the daily chart.")).toBeTruthy();
  expect(within(box).getByText(/No live call runs outside the session/)).toBeTruthy();
  // a live session with nothing in play says how many wait
  rerender(<InPlay data={{ ...LIVE, inPlay: [], counts: { long: 0, short: 0, waitLong: 1, waitShort: 0, flat: 13, pending: 0 } }} deskOf={deskOf} watchlistHref="/w" deskHref="/d" />);
  expect(screen.getByText("No trade is in play now: 1 stock waiting for a trigger, 13 with no trade.")).toBeTruthy();
  // more followed than read
  rerender(<InPlay data={{ ...LIVE, followed: 90, read: 60 }} deskOf={deskOf} watchlistHref="/w" deskHref="/d" />);
  expect(screen.getByText(/The first 60 of your 90 followed stocks are read\./)).toBeTruthy();
  // nothing to show
  rerender(<InPlay data={{ ...LIVE, session: "none", followed: 0, inPlay: [], waiting: [] }} deskOf={deskOf} watchlistHref="/w" deskHref="/d" />);
  expect(screen.getByText(/Your watchlist is empty/)).toBeTruthy();
  rerender(<InPlay data={{ ...LIVE, session: "none", mode: "none", inPlay: [], waiting: [] }} deskOf={deskOf} watchlistHref="/w" deskHref="/d" />);
  expect(screen.getByText(/Log in to Zerodha to see which of your stocks have a trade in play/)).toBeTruthy();
  rerender(<InPlay data={undefined} error="" deskOf={deskOf} watchlistHref="/w" deskHref="/d" />);
  expect(screen.getByText("Reading the live calls on your watchlist…")).toBeTruthy();
  rerender(<InPlay data={undefined} error="The server is restarting" deskOf={deskOf} watchlistHref="/w" deskHref="/d" />);
  expect(screen.getByText("What is in play could not be read: The server is restarting")).toBeTruthy();
});
