// A hidden page tab stops asking (phase 7, P1, 4 Dec 2026): a poller inside a hidden PagePart waits, then catches up when shown.
import React, { useEffect } from "react";
import { act, render } from "@testing-library/react";
import { PagePart } from "./PageKit";
import { usePartGate } from "./partGate";
import { everyVisible } from "../visible";

jest.mock("../live", () => ({ useLive: () => ({}), onTopics: () => () => {} }));
jest.mock("../clock/exchangeClock", () => ({ useExchangeNow: () => Date.now() }));

function Poller({ fn }) {
  const gate = usePartGate();
  useEffect(() => everyVisible(fn, 1000, { gate }), [fn, gate]);
  return null;
}

test("ticks only while its tab is shown, and catches up the moment it is shown again", () => {
  jest.useFakeTimers();
  const fn = jest.fn();
  const view = (tab) => (
    <PagePart id="a" tab={tab}>
      <Poller fn={fn} />
    </PagePart>
  );
  const { rerender } = render(view("a"));
  act(() => jest.advanceTimersByTime(3000));
  expect(fn).toHaveBeenCalledTimes(3);
  rerender(view("b"));
  act(() => jest.advanceTimersByTime(5000));
  expect(fn).toHaveBeenCalledTimes(3);
  rerender(view("a"));
  expect(fn).toHaveBeenCalledTimes(4);
  jest.useRealTimers();
});

test("outside a page tab nothing changes", () => {
  jest.useFakeTimers();
  const fn = jest.fn();
  render(<Poller fn={fn} />);
  act(() => jest.advanceTimersByTime(2000));
  expect(fn).toHaveBeenCalledTimes(2);
  jest.useRealTimers();
});
