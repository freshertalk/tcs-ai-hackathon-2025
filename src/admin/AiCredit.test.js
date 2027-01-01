// The day's AI credit on the AI page: what is used and left, a typed amount, a ready amount, and no controls for a member.
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import AiCredit from "./AiCredit";

let mockLimit;
let mockRole = "superadmin";
const mockCalls = [];
jest.mock("./api", () => ({
  api: (url, opts = {}) => {
    if (opts.method === "PUT") {
      mockCalls.push([url, opts.body]);
      mockLimit = { ...mockLimit, usd: opts.body.limitUsd };
    }
    return Promise.resolve({ limit: mockLimit });
  },
}));
jest.mock("./auth", () => ({ useAuth: () => ({ user: { role: mockRole } }) }));
jest.mock("./ux/snack", () => ({ snack: jest.fn() }));
const show = async () => {
  await act(async () => {
    render(<AiCredit />);
  });
};

test("the credit is shown and set: typed, or by one of the ready amounts", async () => {
  mockLimit = { usd: 5, used: 1.25, reached: false };
  await show();
  expect(document.querySelector(".aic-sum").textContent).toBe("$1.25 used today of $5 · $3.75 left");
  const box = screen.getByLabelText("Use up to");
  expect(box.value).toBe("5");
  expect(screen.getByRole("button", { name: "Set" }).disabled).toBe(true);
  fireEvent.change(box, { target: { value: "0" } });
  expect(screen.getByRole("button", { name: "Set" }).disabled).toBe(true);
  fireEvent.change(box, { target: { value: "7.5" } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Set" }));
  });
  expect(mockCalls.pop()).toEqual(["/api/admin/ai/need", { limitUsd: 7.5 }]);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "$10" }));
  });
  expect(mockCalls.pop()).toEqual(["/api/admin/ai/need", { limitUsd: 10 }]);
  expect(screen.getByLabelText("Use up to").value).toBe("10");
});

test("used up is said in words, and a member cannot set it", async () => {
  mockLimit = { usd: 5, used: 5.01, reached: true };
  mockRole = "member";
  await show();
  expect(screen.getByText(/credit for today is used up/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Set" })).toBeNull();
  mockRole = "superadmin";
});
