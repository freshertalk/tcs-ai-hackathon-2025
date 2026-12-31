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

test("the list is called what its own record allows: watch only until such calls have made money after charges", async () => {
  mockAnswer = null;
  const pick = { rank: 1, symbol: "GOODCO", side: "short", score: -70, agree: 0.8, next: { dir: "flat", strength: "none" }, plan: { entry: 100, stop: 101, t1: 98, t2: 97 }, reasons: [], against: [], setups: [], f: { last: 100, chgPct: -1 } };
  const at = (stand) => ({ ...view("2026-12-31T05:10:00Z"), stand, picks: [{ ...pick, stand }], record: { calls: 4, settled: 3, targets: 1, stops: 2, hitPct: 33, avgR: -0.2, net: { n: 3, net: -0.214 } } });
  mockPushed = at({ act: false, proof: "losing", text: "such calls lost 0.14% each after charges (6,007 calls, 27 sessions)" });
  const { rerender } = render(<LiveScanner />);
  await act(async () => {});
  expect(document.body.textContent).toContain("watch only");
  expect(document.body.textContent).toContain("Such calls lost 0.14% each after charges (6,007 calls, 27 sessions).");
  expect(document.body.textContent).toContain("SHORT side");
  expect(document.body.textContent).toContain("-0.21% each after charges");
  mockPushed = { ...at({ act: true, proof: "proven", text: "such calls made 0.20% each after charges" }), at: "2026-12-31T05:11:00Z" };
  await act(async () => rerender(<LiveScanner />));
  expect(document.body.textContent).toContain("Eligible for an intraday trade now");
  expect(document.body.textContent).not.toContain("SHORT side");
  // 31 Dec 2026: what the record says of the score itself is beside the record, and in the score's own tip; nothing while it is too early
  expect(document.body.textContent).not.toContain("higher score");
  const says = { word: "not shown", text: "a higher score has not done better: −0.05% a call against −0.04% for the rest (24 sessions)" };
  mockPushed = { ...at({ act: false, proof: "losing", text: "such calls lost 0.14% each after charges" }), at: "2026-12-31T05:12:00Z", history: { sessions: 30, callSessions: 24, hitPct: 31, score: says } };
  await act(async () => rerender(<LiveScanner />));
  expect(document.querySelector(".sx-record").textContent).toContain(`last 24 sessions 31% to target · ${says.text}`);
  expect(document.querySelector(".sx-meter").getAttribute("data-tip")).toContain(`On this desk ${says.text}.`);
  mockPushed = { ...mockPushed, at: "2026-12-31T05:13:00Z", history: { sessions: 30, callSessions: 3, hitPct: 31, score: { word: "too early", text: "too few sessions to say whether a higher score does better (3 of 20)" } } };
  await act(async () => rerender(<LiveScanner />));
  expect(document.querySelector(".sx-record").textContent).not.toContain("too few sessions");
});
