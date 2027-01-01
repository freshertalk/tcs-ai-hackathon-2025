import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import MorningAiPanel from "./MorningAiPanel";

const mockCalls = [];
let mockAnswer = null;
let mockRole = "superadmin";
let mockOwner = true;
jest.mock("../api", () => ({
  api: (url, options) => {
    mockCalls.push([url, options]);
    if (url.endsWith("/settings")) return Promise.resolve({ ...mockAnswer.settings, mode: options.body.mode });
    return Promise.resolve(mockAnswer);
  },
}));
jest.mock("../auth", () => ({ useAuth: () => ({ user: { role: mockRole, owner: mockOwner } }) }));

// made-up answers: they check the panel, they say nothing about the market
const review = (summary) => ({ summary, best: [{ symbol: "ALPHA", why: "a made-up reason" }], avoid: [{ symbol: "BETA", why: "another" }], rules: ["Wait for the first 15 minutes."] });
const RUN = {
  date: "2026-12-08",
  at: "2026-12-08T02:00:00Z",
  zerodha: false,
  review: review("The morning read."),
  by: { company: "Anthropic", model: "claude-x", free: false },
};
const VIEW = { today: RUN, last: RUN, running: false, settings: { mode: "paid", modes: ["paid", "off"] }, note: "Not advice, never a promise." };

beforeEach(() => {
  mockCalls.length = 0;
  mockAnswer = VIEW;
  mockRole = "superadmin";
  mockOwner = true;
});

test("one answer, with who wrote it; the stocks open the desk; Zerodha's absence is said", async () => {
  const opened = [];
  render(<MorningAiPanel onOpen={(s) => opened.push(s)} />);
  expect(await screen.findByText("The morning read.")).toBeTruthy();
  expect(screen.getByText(/Anthropic · claude-x · paid/)).toBeTruthy();
  expect(screen.getByText(/Zerodha was not connected yet/)).toBeTruthy();
  expect(screen.queryByLabelText("Which answer")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "ALPHA" }));
  expect(opened).toEqual(["ALPHA"]);
  expect(screen.getByText("Not advice, never a promise.")).toBeTruthy();
});

test("the owner sets the switch and may run it again; a member only reads", async () => {
  const { unmount } = render(<MorningAiPanel />);
  const sel = await screen.findByLabelText("The AI at 7:30 AM");
  fireEvent.change(sel, { target: { value: "off" } });
  await waitFor(() => expect(mockCalls.some(([u, o]) => u === "/api/admin/morning-ai/settings" && o.method === "PUT" && o.body.mode === "off")).toBe(true));
  fireEvent.click(screen.getByRole("button", { name: "Run again now" }));
  await waitFor(() => expect(mockCalls.some(([u, o]) => u === "/api/admin/morning-ai/run" && o.method === "POST")).toBe(true));
  unmount();
  mockRole = "admin";
  mockOwner = false;
  render(<MorningAiPanel />);
  expect(await screen.findByText("The morning read.")).toBeTruthy();
  expect(screen.queryByLabelText("The AI at 7:30 AM")).toBeNull();
  expect(screen.queryByRole("button", { name: /Run again/ })).toBeNull();
});

test("before the first run it says when it runs; a failed request is shown, and so is the switch being off", async () => {
  mockAnswer = { ...VIEW, today: null, last: null };
  const { unmount } = render(<MorningAiPanel />);
  expect(await screen.findByText(/It runs by itself at 7:30 AM on each trading day/)).toBeTruthy();
  unmount();
  mockAnswer = { ...VIEW, today: null, last: null, settings: { ...VIEW.settings, mode: "off" } };
  const off = render(<MorningAiPanel />);
  expect(await screen.findByText(/Switched off: it runs only when you press the button/)).toBeTruthy();
  off.unmount();
  mockAnswer = { ...VIEW, today: { date: RUN.date, at: RUN.at, zerodha: true, error: "Anthropic could not answer just now." } };
  render(<MorningAiPanel />);
  expect(await screen.findByText("Anthropic could not answer just now.")).toBeTruthy();
  expect(screen.getByText("No answer came back this morning.")).toBeTruthy();
  expect(screen.queryByText(/Zerodha was not connected/)).toBeNull();
});

test("28 Dec 2026: the switch is the owner's: another superadmin is not shown one the server would refuse", async () => {
  mockRole = "superadmin";
  mockOwner = false;
  render(<MorningAiPanel />);
  expect(await screen.findByText("The morning read.")).toBeTruthy();
  expect(screen.queryByLabelText("The AI at 7:30 AM")).toBeNull();
});
