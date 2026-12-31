// The chart's own page (31 Dec 2026): a price that has stopped says so, and is not shown under a green light.
import React from "react";
import { act, render } from "@testing-library/react";
import ChartPage from "./ChartPage";

let mockQuote = null;
let mockLive = { state: "live", store: null };
const mockReads = [];
jest.mock("../../api", () => ({
  peek: () => ({ mode: "kite", connected: true }),
  api: (url) => (/status/.test(url) ? Promise.resolve({ mode: "kite", connected: true }) : mockQuote instanceof Error ? Promise.reject(mockQuote) : Promise.resolve({ quotes: { SBIN: mockQuote } })),
}));
jest.mock("react-router-dom", () => ({ Link: () => null, useNavigate: () => () => {}, useParams: () => ({ symbol: "SBIN" }) }), { virtual: true });
jest.mock("../../visible", () => ({ everyVisible: (fn) => { mockReads.push(fn); return () => {}; } }));
jest.mock("../analyzer/liveTicks", () => ({ TickContext: { Provider: ({ children }) => children }, useLiveTicks: () => mockLive, useTick: () => null }));
jest.mock("../analyzer/theme", () => ({ useDeskTheme: () => ["light", () => {}] }));
jest.mock("./ProChart", () => () => null);

const readAgain = () => act(async () => mockReads.forEach((fn) => fn()));
const light = () => document.querySelector(".kp__state");

test("the stream and the reads gone: the time of the last price, and no green light", async () => {
  mockQuote = { last: 805, prevClose: 800 };
  render(<ChartPage />);
  await act(async () => {});
  expect(document.body.textContent).toContain("₹805.00");
  expect(light().className).toContain("is-on");
  mockLive = { state: "connecting", store: null };
  await readAgain();
  expect(document.body.textContent).not.toContain("not live"); // the quote still comes
  mockQuote = new Error("no answer");
  await readAgain();
  expect(document.body.textContent).toMatch(/not live · read at \d+:\d\d:\d\d/);
  expect(light().className).not.toContain("is-on");
  expect(light().textContent).toBe("No answer");
  mockQuote = { last: 806, prevClose: 800 };
  await readAgain();
  expect(document.body.textContent).not.toContain("not live");
});
