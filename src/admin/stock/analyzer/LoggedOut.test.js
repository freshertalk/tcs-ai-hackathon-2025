// The Desk when Zerodha's login has ended (29 Dec 2026): the reason and the way back in, not a tour.
import React from "react";
import { render, screen } from "@testing-library/react";
import { GuardianPositions } from "../../riskguardian/RiskGuardian";
import LoggedOut from "./LoggedOut";

let mockUser = { role: "superadmin" };
jest.mock("../../auth", () => ({ useAuth: () => ({ user: mockUser }) }));

test("mid-session: the market is open, why, and the login for the one who may do it", () => {
  const status = { marketHours: true, kite: { configured: true, lastError: "The Kite session expired or was closed. Log in again." } };
  const { unmount } = render(<LoggedOut status={status} />);
  expect(screen.getByText("The market is open and Zerodha is not logged in")).toBeTruthy();
  expect(screen.getByText(/session expired/)).toBeTruthy();
  expect(screen.getByText("Log in to Kite").getAttribute("href")).toBe("/api/admin/market/kite/login");
  unmount();
  mockUser = { role: "admin" };
  render(<LoggedOut status={{ ...status, marketHours: false }} />);
  expect(screen.getByText("Zerodha is not logged in")).toBeTruthy();
  expect(screen.queryByText("Log in to Kite")).toBeNull();
});

test("the Risk Guardian does not say \"No open position\" when it cannot see them", () => {
  render(<GuardianPositions positions={[]} mode="live" connected={false} />);
  expect(document.body.textContent).toContain("Not read");
  expect(document.body.textContent).not.toContain("No open position");
});
