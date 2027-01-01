import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import Controls from "./Controls";

// 1 Jan 2027 (the owner: every control "at one place in /vdesk together on top"). The server is not here: every answer is made up.
let mockUser = { role: "superadmin", owner: true };
let mockCalls = [];
let mockAnswers = {};
const mockSnack = jest.fn();
jest.mock("../api", () => ({
  api: (path, o = {}) => {
    const k = `${o.method || "GET"} ${path}`;
    mockCalls.push([k, o.body]);
    const a = mockAnswers[k];
    return a instanceof Error ? Promise.reject(a) : Promise.resolve(typeof a === "function" ? a(o.body) : a || {});
  },
}));
jest.mock("../auth", () => ({ useAuth: () => ({ user: mockUser }) }));
let mockTopics = null;
jest.mock("../visible", () => ({ everyVisible: (fn, ms, o) => ((mockTopics = o.topics), () => {}) }));
jest.mock("../ux/snack", () => ({ snack: (...a) => mockSnack(...a) }));

const URL = "/api/admin/trading/controls";
const view = (on = {}, over = {}) => ({
  connected: true,
  kill: true,
  chatLocked: null,
  groups: [
    { id: "trading", label: "Trading", items: [{ id: "trading", label: "Trading", main: true, on: Boolean(on.trading), text: "Orders can be sent.", ask: "Turn trading ON? Orders will be real." }] },
    {
      id: "stops",
      label: "Stops and exits",
      items: [
        { id: "trail", label: "Trailing stop on every position", on: on.trail !== false, mode: on.trail === false ? "off" : "trail", text: "Long and short." },
        { id: "cancel-on-close", label: "Cancel leftovers", on: true, text: "When a position is closed." },
      ],
    },
    {
      id: "limits",
      label: "Limits",
      items: [
        { id: "shield", label: "Loss Shield", on: on.shield !== false, text: "" },
        { id: "shield-no-add", parent: "shield", label: "No adding to a loser", on: true, text: "" },
        { id: "risk", label: "Risk guard", on: false, locked: true, needs: "Set a limit first.", text: "" },
      ],
    },
  ],
  ...over,
});
const settle = () => act(async () => Promise.resolve());
const show = async (v = view()) => {
  mockAnswers[`GET ${URL}`] = v;
  render(<div className="adm"><Controls /></div>);
  await settle();
};
const sw = (name) => screen.getByRole("switch", { name });
const sent = () => mockCalls.filter(([k]) => !k.startsWith("GET"));

beforeEach(() => {
  mockUser = { role: "superadmin", owner: true };
  mockCalls = [];
  mockAnswers = {};
  mockSnack.mockReset();
});

test("every switch the server lists, as it stands; a switch under one that is OFF is not shown", async () => {
  await show();
  expect([sw("Trading"), sw("Loss Shield"), sw("No adding to a loser")].map((x) => x.getAttribute("aria-checked"))).toEqual(["false", "true", "true"]);
  expect(sw("Risk guard").disabled).toBe(true);
  expect(screen.getByText("Set a limit first.")).toBeTruthy();
  expect(mockTopics).toEqual(expect.arrayContaining(["controls", "trading", "riskguardian", "chattrade"]));
});

test("a switch under one that is OFF is not shown", async () => {
  await show(view({ shield: false }));
  expect(screen.queryByRole("switch", { name: "No adding to a loser" })).toBeNull();
});

test("turning Trading ON is asked once more; turning it OFF is one press", async () => {
  await show();
  fireEvent.click(sw("Trading"));
  expect(sent()).toEqual([]);
  const ask = screen.getByRole("alertdialog");
  expect(ask.textContent).toContain("Orders will be real");
  mockAnswers[`PUT ${URL}/trading`] = ({ on }) => view({ trading: on });
  fireEvent.click(within(ask).getByRole("button", { name: "Yes, turn trading on" }));
  await settle();
  expect(sent()).toEqual([[`PUT ${URL}/trading`, { on: true }]]);
  expect(sw("Trading").getAttribute("aria-checked")).toBe("true");
  expect(screen.queryByRole("alertdialog")).toBeNull();
  fireEvent.click(sw("Trading"));
  await settle();
  expect(sent()[1]).toEqual([`PUT ${URL}/trading`, { on: false }]);
  expect(sw("Trading").getAttribute("aria-checked")).toBe("false");
});

test("what the server refuses is said in its words, and the switch stays as it stands", async () => {
  await show();
  mockAnswers[`PUT ${URL}/shield`] = new Error("It can be tightened, but not switched off until that ends.");
  fireEvent.click(sw("Loss Shield"));
  await settle();
  expect(mockSnack).toHaveBeenCalledWith("It can be tightened, but not switched off until that ends.", expect.objectContaining({ tone: "error" }));
  expect(sw("Loss Shield").getAttribute("aria-checked")).toBe("true");
});

test("how the stops are handled: Paper at once, Live only through its own typed confirmation", async () => {
  await show();
  const pick = screen.getByLabelText("How the stops are handled");
  fireEvent.change(pick, { target: { value: "paper" } });
  await settle();
  expect(sent()).toEqual([["PUT /api/admin/trading/risk-guardian/mode", { mode: "paper" }]]);
  mockAnswers["GET /api/admin/trading/risk-guardian"] = { connected: true, tradingOn: true, mode: "trail", settings: { engine: { unprotectedSecs: 5, squareOffLeadMin: 5 }, limits: {} }, health: { limits: {} } };
  fireEvent.change(pick, { target: { value: "live" } });
  await settle();
  expect(screen.getByRole("dialog", { name: "Switch the Risk Guardian to Live" })).toBeTruthy();
  expect(sent()).toHaveLength(1);
});

test("the Kill Switch opens its confirmation and sends nothing by itself; a locked TradeAI can be unlocked by the owner", async () => {
  mockAnswers["GET /api/admin/trading/risk-guardian"] = { connected: true, tradingOn: true, mode: "trail" };
  await show(view({}, { chatLocked: { at: "2027-01-01T05:00:00.000Z" } }));
  fireEvent.click(screen.getByRole("button", { name: "Kill Switch" }));
  await settle();
  expect(screen.getByRole("dialog", { name: "Kill Switch" })).toBeTruthy();
  expect(sent()).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Unlock" }));
  await settle();
  expect(sent()).toEqual([["POST /api/admin/chattrade/unlock", { confirm: "UNLOCK" }]]);
});

test("nobody without a trading account of their own sees it or asks for it", async () => {
  mockUser = { role: "admin" };
  await show();
  expect(screen.queryByRole("switch")).toBeNull();
  expect(mockCalls).toEqual([]);
});

test("the i beside each control: a press opens what it is, why, ON, OFF and how to use it; Escape or a press elsewhere closes it", async () => {
  await show();
  for (const name of ["Trading", "Trailing stop on every position", "How the stops are handled", "Cancel leftovers", "Loss Shield", "No adding to a loser", "Risk guard", "Kill Switch"]) expect(screen.getByRole("button", { name: `About ${name}` })).toBeTruthy();
  expect(screen.queryByRole("tooltip")).toBeNull();
  const i = screen.getByRole("button", { name: "About Trailing stop on every position" });
  fireEvent.click(i);
  const text = screen.getByRole("tooltip").textContent;
  for (const k of ["Why it is here", "When ON", "When OFF", "How to use it", "Kite's own app", "If you cancel a position's stop yourself"]) expect(text).toContain(k);
  expect(i.getAttribute("aria-expanded")).toBe("true");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("tooltip")).toBeNull();
  // another one's press closes the first
  fireEvent.click(i);
  const kill = screen.getByRole("button", { name: "About Kill Switch" });
  fireEvent.pointerDown(kill);
  fireEvent.click(kill);
  expect(screen.getAllByRole("tooltip")).toHaveLength(1);
  expect(screen.getByRole("tooltip").textContent).toContain("When pressed");
  expect(sent()).toEqual([]); // reading about a control changes nothing
});

test("the section folds into one line that keeps the Trading switch, names what is off and keeps the Kill Switch; the device remembers it", async () => {
  window.localStorage.clear();
  const { unmount } = await (async () => {
    mockAnswers[`GET ${URL}`] = view({ shield: false });
    const r = render(<div className="adm"><Controls /></div>);
    await settle();
    return r;
  })();
  fireEvent.click(screen.getByRole("button", { name: "Fold" }));
  expect(document.querySelector(".ctl-groups").hidden).toBe(true);
  expect([...document.querySelectorAll(".ctl-one [role=switch]")].map((x) => x.getAttribute("aria-label") || x.textContent)).toHaveLength(1);
  expect(document.querySelector(".ctl-head").textContent).toMatch(/2 of 4 others on\. Off: Loss Shield, Risk guard\. None of them sends an order while Trading is OFF/);
  expect(document.querySelector(".ctl-head .ctl-kill, .ctl .ctl-kill")).toBeTruthy();
  unmount();
  render(<div className="adm"><Controls /></div>);
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "Show all" }));
  expect(document.querySelector(".ctl-groups").hidden).toBe(false);
  window.localStorage.clear();
});

test("folded, a rule inside a guard that is OFF is named too, and with Trading ON nothing more is said", async () => {
  window.localStorage.clear();
  const v = view({ trading: true });
  v.groups[2].items[1].on = false;
  await show(v);
  const head = document.querySelector(".ctl-head");
  if (!/others on/.test(head.textContent)) fireEvent.click(screen.getByRole("button", { name: "Fold" }));
  expect(head.textContent).toMatch(/3 of 5 others on\. Off: No adding to a loser, Risk guard/);
  expect(head.textContent).not.toMatch(/None of them/);
  window.localStorage.clear();
});

test("the day's limit for paid AI stands among the limits and is changed there, by the owner's press", async () => {
  const need = (usd) => ({ limit: { usd, used: 3.35, assumed: 0, reached: usd <= 3.35 } });
  mockAnswers["GET /api/admin/ai/need"] = need(3);
  mockAnswers["PUT /api/admin/ai/need"] = ({ limitUsd }) => need(limitUsd);
  await show();
  expect(screen.getByText(/About \$3\.35 used today of \$3\. Reached/)).toBeTruthy();
  expect(screen.queryByText("Save")).toBeNull();
  fireEvent.change(screen.getByLabelText("Paid AI limit a day"), { target: { value: "5" } });
  fireEvent.click(screen.getByText("Save"));
  await settle();
  expect(sent()).toEqual([["PUT /api/admin/ai/need", { limitUsd: 5 }]]);
  expect(screen.getByText(/used today of \$5\.$/)).toBeTruthy();
});

test("a member who trades does not see the limit", async () => {
  mockUser = { role: "admin", trader: true };
  mockAnswers["GET /api/admin/ai/need"] = { limit: { usd: 3, used: 1, reached: false } };
  await show();
  expect(screen.queryByLabelText("Paid AI limit a day")).toBeNull();
});

test("the link to the limits opens their group on a phone, where it is folded", async () => {
  window.history.pushState({}, "", "/vdesk?open=limits#controls");
  await show();
  expect(screen.getByRole("button", { name: /^Limits/ }).getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByRole("button", { name: /^Stops and exits/ }).getAttribute("aria-expanded")).toBe("false");
  window.history.pushState({}, "", "/vdesk");
});

test("Turn all off: asked once with what it turns off and what is held; one press switches all; what stayed ON is named with its reason", async () => {
  mockAnswers["GET /api/admin/trading/positions"] = { net: [{ symbol: "SBIN", quantity: 20 }, { symbol: "INFY", quantity: 0 }] };
  mockAnswers["GET /api/admin/trading/orders"] = { orders: [{ symbol: "TCS", status: "OPEN" }, { symbol: "TCS", status: "TRIGGER PENDING" }, { symbol: "WIPRO", status: "COMPLETE" }, { symbol: "SBIN", status: "TRIGGER PENDING" }] };
  await show(view({ trading: true }));
  fireEvent.click(screen.getByRole("button", { name: "Turn all off" }));
  await settle();
  const box = screen.getByRole("dialog", { name: "Turn everything off" });
  expect(box.textContent).toContain("5 switches");
  expect(box.textContent).toMatch(/1 open position \(SBIN\)/);
  expect(box.textContent).toMatch(/1 stock has an order waiting at Zerodha \(TCS\)\. It can still fill/); // not one that is done, nor the stop of a stock that is held
  expect(sent()).toEqual([]);
  const off = (rows) => ({ ...view({ trading: false, trail: false, shield: false }), back: { at: "2027-01-01T05:00:00.000Z", labels: ["Trailing stop on every position"] }, all: { on: false, count: 5 - rows.length, missed: rows } });
  mockAnswers[`PUT ${URL}/all`] = off([{ id: "shield", label: "Loss Shield", why: "It is holding new positions back just now." }]);
  fireEvent.click(within(box).getByRole("button", { name: "Turn everything off" }));
  await settle();
  expect(sent()).toEqual([[`PUT ${URL}/all`, { on: false }]]);
  expect(screen.getByRole("alert").textContent).toMatch(/1 switch could not be turned OFF/);
  expect(screen.getByRole("dialog").textContent).toContain("It is holding new positions back just now.");
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(sw("Trading").getAttribute("aria-checked")).toBe("false");
});

test("Turn back on: offered only after it, says that Trading is not among them, and a refusal of the server is said", async () => {
  await show();
  expect(screen.queryByRole("button", { name: /Turn back on/ })).toBeNull();
  await show(view({ trail: false }, { back: { at: "2027-01-01T05:00:00.000Z", labels: ["Trailing stop on every position", "Sniper"] } }));
  fireEvent.click(screen.getByRole("button", { name: "Turn back on (2)" }));
  const box = screen.getByRole("dialog", { name: "Turn back on" });
  expect(box.textContent).toMatch(/Trailing stop on every position, Sniper.*Trading is not among them/);
  mockAnswers[`PUT ${URL}/all`] = new Error("The server is not answering.");
  fireEvent.click(within(box).getByRole("button", { name: "Turn them on" }));
  await settle();
  expect(mockSnack).toHaveBeenCalledWith("The server is not answering.", expect.objectContaining({ tone: "error" }));
  mockAnswers[`PUT ${URL}/all`] = { ...view(), back: null, all: { on: true, count: 2, missed: [] } };
  fireEvent.click(within(box).getByRole("button", { name: "Turn them on" }));
  await settle();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(mockSnack).toHaveBeenLastCalledWith(expect.stringContaining("2 switches turned ON again. Trading is still OFF"), expect.anything());
});

/* 1 Jan 2027, the review of the same day */
test("while the switches are being switched the dialog cannot be left: Escape and a press outside do nothing, so what stayed ON is always shown", async () => {
  mockAnswers["GET /api/admin/trading/positions"] = { net: [] };
  await show(view({ trading: true }));
  fireEvent.click(screen.getByRole("button", { name: "Turn all off" }));
  await settle();
  let answer = () => {};
  mockAnswers[`PUT ${URL}/all`] = () => new Promise((resolve) => (answer = resolve));
  const box = screen.getByRole("dialog", { name: "Turn everything off" });
  fireEvent.click(within(box).getByRole("button", { name: "Turn everything off" }));
  await settle();
  expect(within(box).getByRole("button", { name: "Switching and checking" }).disabled).toBe(true);
  fireEvent.keyDown(document, { key: "Escape" });
  fireEvent.click(box);
  expect(screen.getByRole("dialog", { name: "Turn everything off" })).toBeTruthy();
  await act(async () => answer({ ...view({ trading: false, trail: false }), back: null, all: { on: false, count: 4, missed: [{ id: "shield", label: "Loss Shield", why: "It is holding new positions back just now." }] } }));
  expect(screen.getByRole("alert").textContent).toMatch(/1 switch could not be turned OFF/);
  // and what that press could not switch is not shown as the answer of the next one
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Turn all off" }));
  await settle();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("dialog").textContent).toContain("This turns OFF");
});

test("the red button waits for the positions to be read, four seconds at most, and then says they could not be read", async () => {
  jest.useFakeTimers();
  try {
    mockAnswers["GET /api/admin/trading/positions"] = () => new Promise(() => {}); // Zerodha is slow
    await show(view({ trading: true }));
    fireEvent.click(screen.getByRole("button", { name: "Turn all off" }));
    await settle();
    const box = screen.getByRole("dialog", { name: "Turn everything off" });
    expect(box.textContent).toContain("Reading your positions");
    expect(within(box).getByRole("button", { name: "Turn everything off" }).disabled).toBe(true);
    act(() => jest.advanceTimersByTime(4100));
    expect(box.textContent).toContain("Your positions could not be read just now");
    expect(within(box).getByRole("button", { name: "Turn everything off" }).disabled).toBe(false);
  } finally {
    jest.useRealTimers();
  }
});

test("Turn back on says what its schedule does with Trading and that a Guardian that was Live comes back as trailing stops only", async () => {
  const later = "Trading stays OFF today until you switch it ON yourself; its schedule starts it from the next trading day.";
  await show(view({ trail: false }, { back: { at: "2027-01-01T05:00:00.000Z", labels: ["On and off by itself", "Trailing stop on every position"], trading: later, live: true } }));
  fireEvent.click(screen.getByRole("button", { name: "Turn back on (2)" }));
  const box = screen.getByRole("dialog", { name: "Turn back on" });
  expect(box.textContent).toContain(later);
  expect(box.textContent).toContain("The Risk Guardian was Live: it comes back as Trailing stops only");
  expect(box.textContent).not.toContain("or its schedule does");
  mockAnswers[`PUT ${URL}/all`] = { ...view(), back: null, all: { on: true, count: 2, missed: [], trading: later, live: true } };
  fireEvent.click(within(box).getByRole("button", { name: "Turn them on" }));
  await settle();
  expect(mockSnack).toHaveBeenLastCalledWith(`2 switches turned ON again. ${later} The Risk Guardian is back as Trailing stops only: go Live yourself.`, expect.anything());
});

test("a dialog takes the focus, keeps Tab inside it, and gives the focus back to the button that opened it", async () => {
  mockAnswers["GET /api/admin/trading/positions"] = { net: [] };
  await show(view({ trading: true }));
  const opener = screen.getByRole("button", { name: "Turn all off" });
  opener.focus();
  fireEvent.click(opener);
  await settle();
  const box = screen.getByRole("dialog", { name: "Turn everything off" });
  expect(box.contains(document.activeElement)).toBe(true);
  const last = within(box).getByRole("button", { name: "Cancel" });
  last.focus();
  fireEvent.keyDown(document, { key: "Tab" });
  expect(document.activeElement).toBe(within(box).getByRole("button", { name: "Turn everything off" }));
  fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
  expect(document.activeElement).toBe(last);
  fireEvent.click(last);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(opener);
});
