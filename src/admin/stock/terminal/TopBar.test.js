// The connection shown in the top bar (28 Dec 2026): one read lost on the way is not "Kite offline".
import React from "react";
import { act, render, screen } from "@testing-library/react";
import { kiteLight, useKite } from "./TopBar";

let mockAnswer = null;
let mockRead = null;
jest.mock("../../api", () => ({ api: () => (mockAnswer instanceof Error ? Promise.reject(mockAnswer) : Promise.resolve(mockAnswer)) }));
jest.mock("react-router-dom", () => ({ Link: () => null, useSearchParams: () => [new URLSearchParams(), () => {}], useLocation: () => ({ pathname: "/" }), useNavigate: () => () => {} }));
jest.mock("../../visible", () => ({ everyVisible: (fn) => { mockRead = fn; return () => {}; } }));
jest.mock("../analyzer/liveTicks", () => ({ useStreamState: () => ({ state: "live" }) }));
jest.mock("../trade/TradeContext", () => ({ useTrade: () => null }));

const Probe = () => {
  const k = useKite();
  return <p>{k ? `${k.mode}${k.answering === false ? " quiet" : ""}` : "offline"}</p>;
};
const again = (answer) =>
  act(async () => {
    mockAnswer = answer;
    mockRead();
  });

test("the last answer stays through one failed read and goes with the second in a row", async () => {
  mockAnswer = { mode: "kite", kite: { user: "Sample Person" } };
  render(<Probe />);
  await act(async () => {});
  expect(screen.getByText("kite")).toBeTruthy();
  await again(new Error("lost"));
  expect(screen.getByText("kite")).toBeTruthy();
  await again({ mode: "kite", kite: {} });
  await again(new Error("lost"));
  expect(screen.getByText("kite")).toBeTruthy();
  await again(new Error("lost"));
  expect(screen.getByText("offline")).toBeTruthy();
});

test("logged in but not answering is told apart from connected", async () => {
  mockAnswer = { mode: "kite", kite: { user: "Sample Person", answering: false } };
  render(<Probe />);
  await act(async () => {});
  expect(screen.getByText("kite quiet")).toBeTruthy();
  await again({ mode: "kite", kite: { answering: true } });
  expect(screen.getByText("kite")).toBeTruthy();
});

test("the connection light: green only while Zerodha answers, amber when logged in but silent or on demo data, grey when off", () => {
  expect(kiteLight({ mode: "kite", answering: true })).toEqual({ connected: true, quiet: false, tone: "ok" });
  expect(kiteLight({ mode: "kite" })).toEqual({ connected: true, quiet: false, tone: "ok" }); // an older server says nothing: not read as silent
  expect(kiteLight({ mode: "kite", answering: false })).toEqual({ connected: true, quiet: true, tone: "warn" });
  expect(kiteLight({ mode: "demo", answering: false })).toEqual({ connected: false, quiet: false, tone: "warn" });
  expect(kiteLight({ mode: "none" })).toEqual({ connected: false, quiet: false, tone: "off" });
  expect(kiteLight(null)).toEqual({ connected: false, quiet: false, tone: "off" });
});
