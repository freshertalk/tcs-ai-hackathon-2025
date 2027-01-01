// The AI switch at the top of the AI page: what it says on and off, who may press it, and the line shown elsewhere while it is off.
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import AiMaster, { AiOff } from "./AiMaster";
import { publishAiStatus } from "./aiStatus";

const off = { configured: true, version: 1, master: { on: false, since: null, offAt: null, why: "It switched itself off at 3:35 PM, after the market closed.", closes: false, idleMin: 30 } };
const on = { configured: true, version: 1, master: { on: true, since: "2027-01-01T04:00:00.000Z", offAt: null, why: "", closes: true, idleMin: 30 } };
let mockState;
let mockRole = "superadmin";
const mockCalls = [];
jest.mock("./api", () => ({
  api: (url, opts = {}) => {
    mockCalls.push([url, opts.method || "GET", opts.body]);
    return Promise.resolve(mockState);
  },
}));
jest.mock("./auth", () => ({ useAuth: () => ({ user: { role: mockRole } }) }));
jest.mock("./ux/snack", () => ({ snack: jest.fn() }));
const show = async (state, ui) => {
  mockState = state;
  await act(async () => {
    publishAiStatus(state);
    render(ui);
  });
};

test("off: why, and one press turns it on", async () => {
  await show(off, <AiMaster />);
  expect(screen.getByText(/at 3:35 PM, after the market closed\. No AI is asked on the Desk/)).toBeTruthy();
  const sw = screen.getByRole("switch");
  expect(sw.getAttribute("aria-checked")).toBe("false");
  mockState = on;
  await act(async () => {
    fireEvent.click(sw);
  });
  expect(mockCalls).toContainEqual(["/api/admin/ai/master", "PUT", { on: true }]);
  expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("true");
  expect(screen.getByText(/On since 9:30 AM\. It turns itself off at 3:35 PM, after 30 minutes without activity, or if Zerodha disconnects\./)).toBeTruthy();
});

test("a member sees it and cannot press it", async () => {
  mockRole = "member";
  await show(off, <AiMaster />);
  expect(screen.getByRole("switch").disabled).toBe(true);
  mockRole = "superadmin";
});

test("the line elsewhere is there only while it is off", async () => {
  await show(off, <AiOff>The AI is off.</AiOff>);
  expect(screen.getByRole("link", { name: "Turn it on" }).getAttribute("href")).toMatch(/\/ai$/);
  await act(async () => publishAiStatus(on));
  expect(screen.queryByRole("link")).toBeNull();
});
