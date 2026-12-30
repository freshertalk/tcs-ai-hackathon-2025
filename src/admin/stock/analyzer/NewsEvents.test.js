import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import NewsEvents, { when } from "./NewsEvents";

const mockApi = jest.fn();
jest.mock("../../api", () => ({ api: (...a) => mockApi(...a), peek: () => null }));
jest.mock("../../visible", () => ({ everyVisible: () => () => {} }));
jest.mock("../../clock/exchangeClock", () => ({ exchangeNow: () => Date.parse("2026-12-28T05:15:00Z") })); // Monday 10:45 AM India time

const flush = () => act(async () => {});
// made-up content
const FREE = {
  symbol: "ACMESTEEL",
  name: "ACME STEEL",
  flag: { level: "caution", text: "Board meeting today (Financial Results): the outcome can move the stock sharply at any minute.", from: "NSE filings" },
  note: "",
  official: [
    { kind: "announcement", label: "Announcement", title: "Bagging/Receiving of orders/contracts", text: "", link: "https://nsearchives.nseindia.com/corporate/ACMESTEEL_1.pdf", at: "2026-12-28T04:00:15.000Z", tier: "official", source: "NSE" },
    { kind: "board", label: "Board meeting", title: "Financial Results", text: "Meeting on 28-Dec-2026", link: "https://nsearchives.nseindia.com/corporate/ACMESTEEL_2.pdf", at: "2026-12-27T09:54:28.000Z", tier: "official", source: "NSE" },
    { kind: "bulk", label: "Bulk deal", title: "Bought: 1,23,600 shares at ₹57.86", text: "By FUND ONE, L P", link: "https://www.nseindia.com/report-detail/display-bulk-and-block-deals", at: "2026-12-24T10:00:00.000Z", tier: "official", source: "NSE" },
    { kind: "result", label: "Financial results", title: "Second Quarter, period ended 30-Sep-2026", text: "Unaudited, Consolidated", link: "https://www.nseindia.com/companies-listing/corporate-filings-financial-results", at: "2026-12-23T12:30:00.000Z", tier: "official", source: "NSE" },
  ],
  headlines: [
    { title: "Acme Steel bags Rs 500 crore order", source: "Moneycontrol", link: "https://news.google.com/rss/articles/abc", at: "2026-12-28T04:20:00.000Z", tier: "press", via: "Google News" },
    { title: "Acme Steel shares jump 3%", source: "Some Blog", link: "javascript:alert(1)", at: "2026-12-28T04:40:00.000Z", tier: "other", via: "Google News" },
  ],
  headlinesLoading: false,
  ai: null,
  aiState: { busy: false, ready: true, on: true, why: "" },
  connected: [
    { id: "nse", label: "NSE filings", on: true, note: "Announcements, corporate actions, board meetings, results, bulk and block deals." },
    { id: "x", label: "X (Twitter)", on: false, note: "not connected (add your own X API key on the Social Media page); the AI search can still find public posts." },
  ],
  record: { n: 0, right: 0, note: "No read has been checked against the price yet." },
};
const AI = {
  at: "2026-12-28T05:12:00.000Z",
  ageMin: 3,
  fresh: true,
  model: "claude-sonnet-5-5",
  auto: true,
  summary: "An order win this morning; results are due today.",
  nothing: false,
  eventRisk: "caution",
  items: [
    { headline: "Acme won a ₹500 crore order from a state utility", url: "https://www.livemint.com/companies/acme", source: "Mint", tier: "press", tierLabel: "Press", when: "28 Dec, 9:30 AM", age: "", why: "Adds about 8% to the order book.", direction: "up", strength: "medium", novelty: "new", confidence: "medium" },
    { headline: "A stake sale is rumoured", url: "https://x.com/t/status/9", source: "X", tier: "social", tierLabel: "Social, unverified", when: "", age: "2 hours ago", why: "", direction: "down", strength: "low", novelty: "unclear", confidence: "low" },
  ],
  upcoming: ["Results on 28 Dec"],
  caveats: ["1 item was left out: no page the search returned reports it."],
  usd: 0.0614,
  sec: 24.3,
};

beforeEach(() => mockApi.mockReset());

test("27 Dec 2026: filings, the event flag and today's headlines are there at once; links open the source's own page", async () => {
  mockApi.mockResolvedValue(FREE);
  render(<NewsEvents symbol="ACMESTEEL" marketOpen />);
  await flush();
  expect(mockApi).toHaveBeenCalledWith("/api/admin/market/news/ACMESTEEL");
  const card = screen.getByRole("region", { name: "News and events" });
  expect(screen.getByRole("status").textContent).toContain("Event risk. Board meeting today (Financial Results)");
  expect(card.textContent).toContain("No AI read of this stock today. It is asked by itself when a trade decision needs it; the button asks now.");
  // three of each list first; one press shows the rest
  expect(card.textContent).toContain("Announcement: Bagging/Receiving of orders/contracts");
  expect(card.textContent).not.toContain("Second Quarter, period ended");
  fireEvent.click(screen.getByRole("button", { name: "Show all (1 more)" }));
  expect(card.textContent).toContain("Financial results: Second Quarter, period ended 30-Sep-2026");
  const link = screen.getByRole("link", { name: "Announcement: Bagging/Receiving of orders/contracts" });
  expect(link.getAttribute("href")).toBe("https://nsearchives.nseindia.com/corporate/ACMESTEEL_1.pdf");
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  // an address that is not a web address is never a link
  expect(screen.queryByRole("link", { name: "Acme Steel shares jump 3%" })).toBeNull();
  expect(card.textContent).toContain("Some Blog · Other site");
  expect(card.textContent).toContain("Not connected: X (Twitter)");
  expect(card.querySelector(".nw__foot [data-tip]").dataset.tip).toContain("X (Twitter): not connected (add your own X API key on the Social Media page)");
});

test("one button asks the AI; its read shows each item with its source, credibility, direction and whether it is new, with the time and the cost", async () => {
  mockApi.mockResolvedValue(FREE);
  render(<NewsEvents symbol="ACMESTEEL" marketOpen />);
  await flush();
  mockApi.mockImplementation((url, opts) => Promise.resolve(opts && opts.method === "POST" ? { ai: AI } : { ...FREE, ai: AI }));
  fireEvent.click(screen.getByRole("button", { name: "Get AI news" }));
  expect(screen.getByRole("button", { name: "Reading the news…" }).disabled).toBe(true);
  await flush();
  expect(mockApi).toHaveBeenCalledWith("/api/admin/market/news/ACMESTEEL/ai", { method: "POST" });
  const card = screen.getByRole("region", { name: "News and events" });
  expect(card.textContent).toContain("An order win this morning; results are due today.");
  expect(card.textContent).toContain("AI read, 10:42 AM (3 min ago) · claude-sonnet-5-5 · about $0.06 · 24.3 s · asked by itself");
  expect(card.textContent).toContain("Likely up: Acme won a ₹500 crore order from a state utility");
  expect(card.textContent).toContain("Mint · Press · 28 Dec, 9:30 AM · New · medium strength, medium confidence");
  expect(card.textContent).toContain("Adds about 8% to the order book.");
  expect(card.textContent).toContain("X · Social, unverified · 2 hours ago · low strength, low confidence");
  expect(screen.getByRole("link", { name: /Acme won a ₹500 crore order/ }).getAttribute("href")).toBe("https://www.livemint.com/companies/acme");
  expect(screen.getByRole("button", { name: "AI news is up to date" })).toBeTruthy();
});

test("plain words when there is nothing: no model set up, nothing filed, no headline, nothing credible found", async () => {
  mockApi.mockResolvedValue({ ...FREE, flag: null, official: [], headlines: [], aiState: { busy: false, ready: false, on: true }, connected: [{ id: "nse", label: "NSE filings", on: true, note: "x" }] });
  const { unmount } = render(<NewsEvents symbol="ACMESTEEL" marketOpen={false} />);
  await flush();
  const card = screen.getByRole("region", { name: "News and events" });
  expect(screen.queryByRole("button", { name: /AI news/ })).toBeNull();
  expect(card.textContent).toContain("needs a key for an AI company with web search (AI page)");
  expect(card.textContent).toContain("Nothing filed on this stock in the last 7 days.");
  expect(card.textContent).toContain("No headline on this company today.");
  expect(card.textContent).toContain("All sources are connected.");
  unmount();
  mockApi.mockResolvedValue({ ...FREE, flag: null, ai: { ...AI, items: [], nothing: true, summary: "No credible company-specific news found.", upcoming: [], caveats: [], auto: false, fresh: false } });
  render(<NewsEvents symbol="ACMESTEEL" marketOpen />);
  await flush();
  expect(screen.getByRole("region", { name: "News and events" }).textContent).toContain("No credible company-specific news found.");
  expect(screen.getByRole("button", { name: "Get AI news again" })).toBeTruthy();
  expect(when("2026-12-27T11:18:00.000Z", Date.parse("2026-12-28T05:00:00Z"))).toBe("27 Dec, 4:48 PM");
});
