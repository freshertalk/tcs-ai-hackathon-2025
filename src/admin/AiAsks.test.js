import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import AiAsks from "./AiAsks";
import { api } from "./api";

jest.mock("./api", () => ({ api: jest.fn() }));
jest.mock("./visible", () => ({ everyVisible: () => () => {} }));
const mockSnack = jest.fn();
jest.mock("./ux/snack", () => ({ snack: (...a) => mockSnack(...a) }));
afterEach(() => {
  api.mockReset();
  mockSnack.mockReset();
});

const ask = { key: "picks-review", feature: "Research Top 10 — the AI's review", why: "The Top 10 changed enough to need a fresh AI review.", first: "2026-11-23T04:00:00.000Z", last: "2026-11-23T04:10:00.000Z", n: 3 };

test("quiet by default: a small button says how many wait; the list opens only on a press (4 Dec 2026)", async () => {
  api.mockResolvedValueOnce({ asks: [ask, { ...ask, key: "scanner-review", feature: "Live scanner — the AI's review", why: "", n: 1 }] });
  render(<AiAsks />);
  const chip = await screen.findByRole("button", { name: /2 waiting/ });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(chip.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(chip);
  expect(screen.getByText("DrishtiAI would like to use the AI (2)")).toBeTruthy();
  expect(screen.getByRole("dialog").textContent).toMatch(/AI credit is used only if you allow it/);
  expect(screen.getByText("The Top 10 changed enough to need a fresh AI review.")).toBeTruthy();
  expect(screen.getByText(/asked 3 times since/)).toBeTruthy();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("Allow once starts it; Not now puts it off; the list closes when nothing is left", async () => {
  api.mockResolvedValueOnce({ asks: [ask, { ...ask, key: "scanner-review", feature: "Live scanner — the AI's review", why: "", n: 1 }] });
  render(<AiAsks />);
  fireEvent.click(await screen.findByRole("button", { name: /2 waiting/ }));
  api.mockResolvedValueOnce({ started: true, asks: [{ ...ask, key: "scanner-review", feature: "Live scanner — the AI's review", why: "", n: 1 }] });
  fireEvent.click(screen.getAllByRole("button", { name: "Allow once" })[0]);
  await waitFor(() => expect(api).toHaveBeenCalledWith("/api/admin/ai/asks/picks-review/allow", { method: "POST" }));
  await waitFor(() => expect(mockSnack).toHaveBeenCalledWith(expect.stringMatching(/^Started — the AI is working on it now/), { tone: "ok" }));
  expect(screen.queryByText("Research Top 10 — the AI's review")).toBeNull();
  api.mockResolvedValueOnce({ ok: true, asks: [] });
  fireEvent.click(screen.getByRole("button", { name: "Not now" }));
  await waitFor(() => expect(api).toHaveBeenCalledWith("/api/admin/ai/asks/scanner-review/dismiss", { method: "POST" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.queryByRole("button", { name: /waiting/ })).toBeNull();
});

test("Quiet today, for one or for all, silences until midnight", async () => {
  api.mockResolvedValueOnce({ asks: [ask, { ...ask, key: "scanner-review", feature: "Live scanner", why: "", n: 1 }] });
  render(<AiAsks />);
  fireEvent.click(await screen.findByRole("button", { name: /2 waiting/ }));
  api.mockResolvedValueOnce({ ok: true, asks: [{ ...ask, key: "scanner-review", feature: "Live scanner", why: "", n: 1 }] });
  fireEvent.click(screen.getAllByRole("button", { name: "Quiet today" })[0]);
  await waitFor(() => expect(api).toHaveBeenCalledWith("/api/admin/ai/asks/picks-review/dismiss?for=today", { method: "POST" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Quiet all today" })).toBeNull());
});

test("Quiet all today asks the server once for every request", async () => {
  api.mockResolvedValueOnce({ asks: [ask, { ...ask, key: "b", feature: "B", n: 1 }] });
  render(<AiAsks />);
  fireEvent.click(await screen.findByRole("button", { name: /2 waiting/ }));
  api.mockResolvedValueOnce({ ok: true, asks: [] });
  fireEvent.click(screen.getByRole("button", { name: "Quiet all today" }));
  await waitFor(() => expect(api).toHaveBeenCalledWith("/api/admin/ai/asks/all/dismiss?for=today", { method: "POST" }));
  await waitFor(() => expect(mockSnack).toHaveBeenCalledWith(expect.stringMatching(/no AI requests will be shown today/), { tone: "info" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: /waiting/ })).toBeNull());
});

test("no asks: nothing is shown", async () => {
  api.mockResolvedValueOnce({ asks: [] });
  const { container } = render(<AiAsks />);
  await waitFor(() => expect(api).toHaveBeenCalledWith("/api/admin/ai/asks"));
  expect(container.innerHTML).toBe("");
});
