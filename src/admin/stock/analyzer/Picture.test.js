// One clear picture: the sentence, the readings and both sides, the one in play first; the levels say how often they are reached.
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import Picture from "./Picture";
import { Learned } from "../../home/BenchPanel";
import { ladderOf, levelsOf } from "./KeyLevels";
import * as media from "../terminal/useMedia";

const side = (s, state) => ({ side: s, state, entry: 801.5, stop: 808.4, how: "after a 5-minute close below it", riskPct: 0.86, chance: state === "waits" ? 19 : null, targets: [{ price: 794.6, first: 15 }, { price: 787.7, first: 2 }] });
const picture = { say: "All 6 readings point down. The sell is in play.", signs: [{ name: "Week", dir: -1, text: "down" }, { name: "Volume", dir: null, text: "1.1× the usual by now" }], buy: side("long", "waits"), sell: side("short", "in play"), likely: { low: 798.93, high: 819.42 }, trust: { sessions: 59, calls: 19001, hit1: 34, chance1: 30, net: -0.04 } };

test("the side in play comes first; each price has its odds; nothing is blank", () => {
  const open = jest.fn();
  const { container } = render(<Picture picture={picture} onVerdict={open} />);
  const text = container.textContent;
  expect(text.indexOf("▼ Sell")).toBeLessThan(text.indexOf("▲ Buy"));
  ["The sell is in play.", "reached 19 in 100 from here", "15 in 100 before the stop", "₹798.93 to ₹819.42", "19,001 calls, 59 sessions", "34 times in 100, 30 by chance", "Such calls lost 0.04% each after charges"].forEach((w) => expect(text).toContain(w));
  expect(text).not.toMatch(/undefined|null|NaN/);
  // 31 Dec 2026: the call's score is said once, in the head; the side in play with a proven record is marked in its colour
  expect(text).not.toContain("Call score");
  expect(container.querySelector(".pc__side--sell").className).toContain("is-on");
  fireEvent.click(screen.getByRole("button", { name: "Full verdict" }));
  expect(open).toHaveBeenCalled();
});

test("30 Dec 2026: on a phone the side that waits is one line that opens; with no side in play both are shown", () => {
  const phone = jest.spyOn(media, "useMedia").mockReturnValue(true);
  const { container, unmount } = render(<Picture picture={picture} />);
  expect(container.querySelector("section.pc__side--sell")).toBeTruthy();
  const fold = container.querySelector("details.pc__side--buy");
  expect(fold.querySelector("summary").textContent).toBe("▲ Buy waits at ₹801.50, stop ₹808.40");
  expect(fold.textContent).toContain("reached 19 in 100 from here");
  unmount();
  const both = render(<Picture picture={{ ...picture, sell: side("short", "waits") }} />);
  expect(both.container.querySelectorAll("section.pc__side")).toHaveLength(2);
  phone.mockRestore();
});

test("after the close there are no sides and no odds, only what is known", () => {
  const { container } = render(<Picture picture={{ ...picture, say: "The session is over.", buy: null, sell: null, likely: null }} />);
  expect(container.textContent).toContain("The session is over.");
  expect(container.querySelector(".pc__sides")).toBeNull();
});

test("a level carries its chance to the ladder", () => {
  const { above } = ladderOf(levelsOf({ a: {}, v: { available: true, ladder: [{ label: "R1", price: 815, kind: "pivot", chance: 41 }] } }), 810);
  expect(above[0].chance).toBe(41);
});

test("the desk says each night how far off its chances were and what it corrected", () => {
  const learned = { available: true, trades: 18900, sessions: 200, checks: [], ideas: [], trial: {} };
  const text = (touch) => render(<Learned d={learned} touch={touch} />).container.textContent;
  expect(text({ scale: 0.9, days: 20, highBy: 0.7, wasHighBy: 3.5 })).toContain("about 3.5 points too high over the newest 20 sessions, so it is corrected until the next check: 0.7 points left");
  expect(text({ scale: 1, days: 20, highBy: -0.4, wasHighBy: -0.4 })).toContain("needs no correction: over the newest 20 sessions it was within 0.4 points");
  expect(text(null)).not.toContain("The chance of reaching");
});

test("30 Dec 2026: an unproven call names the side and says watch only, never Buy or Sell", () => {
  const { container } = render(<Picture picture={{ ...picture, trust: { ...picture.trust, proof: "losing", act: false } }} />);
  expect(container.querySelector(".pc__side--sell h4").textContent).toBe("▼ Short Triggered: watch only");
  // 31 Dec 2026: and its box is amber, not red
  expect(container.querySelector(".pc__side--sell").className).toMatch(/is-watch/);
  expect(container.querySelector(".pc__side--sell").className).not.toMatch(/is-on/);
  expect(container.textContent).toContain("Watch only, or take it on paper."); // it is proven: to lose
  expect(container.textContent).not.toMatch(/▼ Sell|▲ Buy|In play now/);
});
