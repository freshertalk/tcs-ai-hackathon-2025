// The connection dialog offers only what the server would accept from this person (28 Dec 2026).
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import ConnectDialog from "./ConnectDialog";

let mockUser = null;
const mockApi = jest.fn();
jest.mock("../../auth", () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock("../../api", () => ({ api: (...a) => mockApi(...a) }));

const KEYED = { mode: "none", demo: false, demoAllowed: true, watchlist: ["SBIN"], kite: { configured: true, connected: false, redirectUrl: "https://example.org/callback" } };
const show = (user, status = KEYED, onStatus = () => {}) => {
  mockUser = user;
  return render(<ConnectDialog status={status} onStatus={onStatus} onClose={() => {}} />);
};

test("Log in is for a superadmin, Disconnect for the owner alone", () => {
  const { unmount } = show({ role: "admin" });
  expect(screen.queryByRole("link", { name: "Log in to Kite" })).toBeNull();
  expect(screen.queryByRole("button", { name: /Disconnect/ })).toBeNull();
  unmount();
  const second = show({ role: "superadmin" });
  expect(screen.getByRole("link", { name: "Log in to Kite" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Disconnect/ })).toBeNull();
  second.unmount();
  show({ role: "superadmin", owner: true }, { ...KEYED, mode: "kite", kite: { ...KEYED.kite, connected: true, expiresAt: "2026-12-29T00:30:00.000Z" } });
  expect(screen.getByRole("button", { name: /Disconnect/ })).toBeTruthy();
});

test("demo data is not offered where the server does not allow it, and an answer keeps what it leaves out", async () => {
  const { unmount } = show({ role: "superadmin", owner: true }, { ...KEYED, demoAllowed: false });
  expect(screen.queryByRole("button", { name: /demo data/ })).toBeNull();
  unmount();
  const onStatus = jest.fn();
  mockApi.mockResolvedValue({ mode: "demo", demo: true });
  show({ role: "superadmin", owner: true }, KEYED, onStatus);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Explore with demo data" }));
  });
  expect(onStatus).toHaveBeenCalledWith(expect.objectContaining({ mode: "demo", watchlist: ["SBIN"], kite: KEYED.kite }));
});
