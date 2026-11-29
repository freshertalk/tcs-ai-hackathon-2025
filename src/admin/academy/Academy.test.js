import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AcademyView } from "./Academy";
import { order } from "./Practice";
import Figures, { FIGURE_IDS } from "./figures";
import { api } from "../api";
import { AuthContext } from "../auth";

jest.mock("../api", () => ({ api: jest.fn() }));
// the router, as the other private-page tests stand it in: the address's query is kept in the page
let mockSearch = "";
jest.mock(
  "react-router-dom",
  () => {
    const React = require("react");
    return {
      useSearchParams: () => {
        const [q, setQ] = React.useState(mockSearch);
        return [new URLSearchParams(q), (next) => setQ(new URLSearchParams(next).toString())];
      },
      Link: ({ to, children, ...rest }) => React.createElement("a", { href: to, ...rest }, children),
    };
  },
  { virtual: true }
);
// the real helper only runs on its timer and on live changes: each page must make its first read itself
jest.mock("../visible", () => ({ everyVisible: () => () => {} }));
jest.mock("../ux/snack", () => ({ snack: jest.fn() }));

// made-up content, nobody's account
const AI = { free: { ready: true, models: ["Sample Free Model"] }, paid: [{ provider: "openai", company: "OpenAI", model: "m", name: "Sample Paid Model" }] };
const JOB = { status: "idle", scope: null, failed: [], log: [], current: null, why: "", remaining: 0 };
const OVERVIEW = {
  at: "2026-11-29T10:00:00Z",
  totals: { modules: 1, chapters: 2, read: 0, terms: 3, termCards: 1, scenarios: 1, parts: { ready: 0, total: 8 }, tests: 0 },
  next: { id: "m1c1", number: "1.1", title: "What the stock market is", started: false },
  due: 2,
  weak: [],
  ai: AI,
  job: JOB,
  modules: [
    {
      id: 1,
      title: "Stock Market Fundamentals",
      goal: "Understand what a share is.",
      read: 0,
      written: { ready: 0, total: 8 },
      quiz: { ready: false, cases: false, attempts: 0, best: null },
      chapters: [{ id: "m1c1", number: "1.1", title: "What the stock market is", kind: "lesson", subs: [{ number: "1.1.1", title: "Stock, share and equity" }], terms: 1, scenarios: 0, written: { ready: 0, total: 3 }, hasLesson: false, read: false, bookmarked: false }],
    },
  ],
};
const LESSON = {
  introduction: "A share is a small piece of a company.",
  basics: ["A company can sell shares."],
  sections: [{ number: "1.1.1", title: "Stock, share and equity", explanation: "First paragraph.\n\nSecond paragraph.", comparison: "Like a slice of a cake.", why: "It is what you own.", example: "Suppose you buy 10 shares at ₹200." }],
  examples: [{ title: "A tea shop", story: "Imagine a tea shop with 100 shares.", takeaway: "Each share is 1%." }],
  summary: ["Shares are ownership."],
};
const CHAPTER = {
  id: "m1c1",
  number: "1.1",
  title: "What the stock market is",
  kind: "lesson",
  module: { id: 1, title: "Stock Market Fundamentals" },
  subs: [{ number: "1.1.1", title: "Stock, share and equity" }],
  figures: ["doji"],
  fixed: [],
  official: [{ id: "lots", title: "F&O lot sizes", verify: "Check the current list.", asOf: "2026-11-29", links: [{ id: "nse", name: "NSE India", url: "https://www.nseindia.com/", checked: "unchecked" }] }],
  check: ["1.1.1"],
  lesson: LESSON,
  extras: {
    tables: [{ title: "Share and loan", columns: ["Point", "Share", "Loan"], rows: [["Return", "Not fixed", "Fixed"]] }],
    bullish: ["Rising profits."],
    bearish: ["Falling profits."],
    limitations: ["One number misleads."],
    facts: ["A share is a unit of ownership."],
    interpretations: ["Many read demand from price."],
    assumptions: ["A trader assumes the trend goes on."],
    applications: ["Read the news."],
    misconceptions: [{ myth: "A cheap share price means a cheap company.", truth: "Look at the whole value." }],
    questions: [{ key: "q:m1c1:abc", question: "What is a share?", answer: "A unit of ownership." }],
  },
  terms: [
    { name: "Share", slug: "share", card: { term: "Share", slug: "share", full_form: "Not an abbreviation", simple_meaning: "A unit of ownership.", how_it_works: "Companies divide ownership.", example: "10 of 100 shares is 10%.", how_to_interpret: "With the total count.", bullish_bearish: "No direct direction.", common_mistakes: "Judging by price alone.", related: ["Equity"] } },
    { name: "Equity", slug: "equity", card: null },
  ],
  scenarios: [],
  parts: [
    { id: "lesson:m1c1", kind: "lesson", label: "lesson", written: true, model: "sample-model", company: "NVIDIA", free: true, at: "2026-11-29T10:00:00Z", versions: [{ at: "2026-11-29T10:00:00Z", model: "sample-model", current: true }] },
    { id: "terms:m1c1:1", kind: "terms", label: "terms 1", written: false, versions: [] },
  ],
  mine: { read: false, bookmarked: false, note: "" },
  prev: null,
  next: { id: "m1c2", number: "1.2", title: "How shares reach investors" },
  ai: AI,
  job: JOB,
};
const QUIZ = {
  module: { id: 1, title: "Stock Market Fundamentals", chapters: [{ id: "m1c1", number: "1.1", title: "What the stock market is" }] },
  mcq: { at: "2026-11-29T10:00:00Z", model: "sample-model", company: "NVIDIA", free: true, note: "A second free model agreed.", questions: [{ key: "mcq:m1:aa", question: "What is a share?", options: ["A loan", "Ownership", "A fee", "A tax"], answer: 1, explanation: "A share is ownership.", chapter: "1.1" }] },
  cases: null,
  attempts: [],
  parts: [{ id: "mcq:m1", kind: "mcq", label: "test", written: true, versions: [] }, { id: "cases:m1", kind: "cases", label: "cases", written: false, versions: [] }],
  ai: AI,
  job: JOB,
};

const calls = [];
const route = (over = {}) => {
  calls.length = 0;
  api.mockImplementation(async (url, opts = {}) => {
    calls.push({ url, method: opts.method || "GET", body: opts.body });
    const k = `${opts.method || "GET"} ${url}`;
    if (over[k]) return over[k](opts);
    if (url === "/api/admin/academy") return OVERVIEW;
    if (url === "/api/admin/academy/chapter/m1c1") return CHAPTER;
    if (url === "/api/admin/academy/quiz/1") return QUIZ;
    return { ok: true, job: { status: "running" } };
  });
};
const show = (at = "/vdesk/academy", role = "superadmin") => {
  mockSearch = at.split("?")[1] || "";
  return render(
    <AuthContext.Provider value={{ user: { email: "me@example.com", role } }}>
      <AcademyView />
    </AuthContext.Provider>
  );
};

beforeEach(() => {
  window.scrollTo = jest.fn();
  window.confirm = jest.fn(() => true);
});

test("the course map: numbered modules, chapters with subchapters, where to start, and what is not written yet", async () => {
  route();
  show();
  expect(await screen.findByText(/the lessons are not written yet/)).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Market Academy", level: 1 })).toBeTruthy();
  expect(screen.getByRole("button", { name: /Module 1: Stock Market Fundamentals/ }).getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByRole("button", { name: /1\.1.*What the stock market is.*1\.1\.1 Stock, share and equity.*Not written/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /Module 1 test/ })).toBeTruthy();
  expect(screen.getByRole("tab", { name: /Revision/ }).textContent).toContain("2");
  // nothing on the way in asks anything but reads
  expect(calls.every((c) => c.method === "GET")).toBe(true);
});

test("a chapter reads in the teaching order, with the official card, the confirm tag, a knowledge check and a note", async () => {
  route();
  show("/vdesk/academy?chapter=m1c1");
  expect(await screen.findByRole("heading", { name: "Introduction" })).toBeTruthy();
  const order3 = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
  expect(order3).toEqual(["Introduction", "Basic concepts", "Detailed explanation", "Practical examples", "Important terminology", "Comparison tables", "Bullish readings, bearish readings and limits", "Common misconceptions", "Real-world applications", "Summary", "Knowledge check"]);
  const official = screen.getByRole("complementary", { name: "Confirm at the official source" });
  expect(within(official).getByRole("link", { name: /NSE India/ }).getAttribute("rel")).toBe("noopener noreferrer");
  expect(official.textContent).toMatch(/Links as of 29 Nov(ember)? 2026/);
  expect(screen.getByText(/mentions a figure or rule that can change/)).toBeTruthy();
  expect(screen.getByText("Card not written yet.")).toBeTruthy();
  expect(screen.queryByText("A unit of ownership.", { selector: ".acd-reveal__body p" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show the answer" }));
  fireEvent.click(screen.getByRole("button", { name: "I missed it" }));
  await waitFor(() => expect(calls.some((c) => c.url === "/api/admin/academy/me/mark" && c.body.key === "q:m1c1:abc" && c.body.rating === "missed")).toBe(true));
  fireEvent.change(screen.getByLabelText("My notes"), { target: { value: "Ownership, not a loan." } });
  fireEvent.click(screen.getByRole("button", { name: "Save note" }));
  await waitFor(() => expect(calls.some((c) => c.url === "/api/admin/academy/me/note" && c.body.ref === "m1c1")).toBe(true));
  expect(calls.some((c) => c.url === "/api/admin/academy/me/visit")).toBe(true);
  // reading and learning never call the writer
  expect(calls.some((c) => c.url.includes("/write/"))).toBe(false);
});

test("writing is free by one press; a paid company only after a confirmation that names it", async () => {
  route();
  show("/vdesk/academy?chapter=m1c1");
  fireEvent.click(await screen.findByRole("button", { name: "Write this chapter (free)" }));
  await waitFor(() => expect(calls.find((c) => c.url === "/api/admin/academy/write/start")).toBeTruthy());
  expect(calls.find((c) => c.url === "/api/admin/academy/write/start").body).toEqual({ scope: { type: "chapter", id: "m1c1" }, rewrite: false });
  window.confirm = jest.fn(() => false);
  fireEvent.click(screen.getByRole("button", { name: "Write with OpenAI (paid)…" }));
  await waitFor(() => expect(window.confirm).toHaveBeenCalled());
  expect(window.confirm.mock.calls[0][0]).toMatch(/OpenAI \(paid\)/);
  expect(window.confirm.mock.calls[0][0]).toMatch(/spends your paid credit/);
  expect(calls.some((c) => c.url === "/api/admin/academy/write/paid")).toBe(false);
  window.confirm = jest.fn(() => true);
  fireEvent.click(screen.getByRole("button", { name: "Write with OpenAI (paid)…" }));
  await waitFor(() => expect(calls.find((c) => c.url === "/api/admin/academy/write/paid")).toBeTruthy());
  expect(calls.find((c) => c.url === "/api/admin/academy/write/paid").body).toEqual({ scope: { type: "chapter", id: "m1c1" }, rewrite: false, provider: "openai", confirm: true });
});

test("an admin who is not a superadmin sees no writing buttons", async () => {
  route();
  show("/vdesk/academy?chapter=m1c1", "admin");
  await screen.findByRole("heading", { name: "Introduction" });
  expect(screen.queryByRole("button", { name: /\(free\)|\(paid\)/ })).toBeNull();
});

test("the module test hides answers until checked, marks on the server and links back to the chapter", async () => {
  route({ "POST /api/admin/academy/me/quiz/1": () => ({ score: 0, total: 1, marked: [{ key: "mcq:m1:aa", good: false }] }) });
  show("/vdesk/academy?test=1");
  expect(await screen.findByText(/0 of 1 answered/)).toBeTruthy();
  expect(screen.queryByText("A share is ownership.")).toBeNull();
  fireEvent.click(screen.getByRole("radio", { name: "A loan" }));
  fireEvent.click(screen.getByRole("button", { name: "Check my answers" }));
  expect(await screen.findByText("You scored 0 of 1.")).toBeTruthy();
  expect(screen.getByText("A share is ownership.")).toBeTruthy();
  expect(screen.getByText("Correct answer")).toBeTruthy();
  expect(screen.getByText("Your answer")).toBeTruthy();
  expect(calls.find((c) => c.url === "/api/admin/academy/me/quiz/1" && c.method === "POST").body).toEqual({ answers: { "mcq:m1:aa": 0 } });
  expect(screen.getByRole("button", { name: "Read chapter 1.1" })).toBeTruthy();
});

test("practice order is a stable shuffle of every item", () => {
  const a = order(20, 7);
  expect([...a].sort((x, y) => x - y)).toEqual(Array.from({ length: 20 }, (_, i) => i));
  expect(order(20, 7)).toEqual(a);
  expect(order(20, 18)).not.toEqual(a);
  expect(order(0, 7)).toEqual([]);
});

test("every figure the curriculum asks for is drawn, with a text description", () => {
  const { MODULES } = require("../../../server/academy/curriculum");
  const wanted = MODULES.flatMap((m) => m.chapters.flatMap((c) => c.figures));
  expect(wanted.filter((id) => !FIGURE_IDS.includes(id))).toEqual([]);
  render(<Figures ids={wanted} />);
  expect(screen.getAllByRole("img")).toHaveLength(wanted.length);
  for (const img of screen.getAllByRole("img")) expect(img.getAttribute("aria-label").length).toBeGreaterThan(20);
});
