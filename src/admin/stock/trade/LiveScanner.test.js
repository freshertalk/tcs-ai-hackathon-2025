// The live scanner's card (31 Dec 2026): an error that a push has ended goes away, and a near miss opens its details.
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { LiveScanner } from "./LiveScanner";

let mockPushed = null;
let mockAnswer = null;
jest.mock("../../api", () => ({ api: (url) => (/scanner\/./.test(url) ? Promise.resolve({ symbol: "NEARCO", ready: false }) : mockAnswer instanceof Error ? Promise.reject(mockAnswer) : Promise.resolve(mockAnswer)) }));
jest.mock("../../auth", () => ({ useAuth: () => ({ user: { role: "viewer" } }) }));
jest.mock("../../visible", () => ({ everyVisible: () => () => {} }));
jest.mock("../../ux/partGate", () => ({ usePartGate: () => null }));
jest.mock("../analyzer/liveTicks", () => ({ useScanFeed: () => mockPushed }));
jest.mock("./TradeContext", () => ({ TradeButtons: () => null }));
jest.mock("../SensexNow", () => () => null);
jest.mock("../engine/KnowledgeChecks", () => ({ KnowledgeChecks: () => null }));

// made-up figures
const row = (s, el, dir) => ({ s, el, side: dir === "up" ? "long" : "short", dir, last: 100, chg: 1, sc: dir === "up" ? 40 : -40, blocks: ["The spread is wide."] });
const view = (at) => ({ at, state: "live", readAt: at, universe: { size: 2, ready: 2, ticking: 2 }, eligibleCount: 1, picks: [], watch: [{ symbol: "NEARCO", score: 40, blocks: ["The spread is wide."] }], board: [row("GOODCO", true, "up"), row("NEARCO", false, "up")], record: null });

test("a failed read's message goes when a push arrives", async () => {
  mockAnswer = new Error("the server did not answer");
  const { rerender } = render(<LiveScanner />);
  await act(async () => {});
  expect(document.body.textContent).toContain("the server did not answer");
  mockPushed = view("2026-12-31T05:00:00Z");
  await act(async () => rerender(<LiveScanner />));
  expect(document.body.textContent).toContain("NEARCO");
  expect(document.body.textContent).not.toContain("the server did not answer");
});

test("pressing a near miss shows its row and opens it, whatever the list was narrowed to", async () => {
  mockPushed = view("2026-12-31T05:00:00Z");
  mockAnswer = view("2026-12-31T05:00:01Z");
  render(<LiveScanner />);
  await act(async () => {});
  expect(screen.queryByLabelText(/^NEARCO.*show every reading/)).toBeNull(); // "Eligible" is shown at first
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "NEARCO" })));
  expect(screen.getByLabelText(/^NEARCO.*show every reading/).getAttribute("aria-expanded")).toBe("true");
});
