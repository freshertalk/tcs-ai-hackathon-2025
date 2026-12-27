// The motion engine: when a trail may be drawn, how drawing sheds work under load, and what happens when the browser
// does not deliver animation frames (a hidden pane): the final state is drawn, nothing waits.
import { animate, createGovernor, fade, motionOn, moving, reducedMotion } from "./engine";

const realRaf = global.requestAnimationFrame;
const realCancel = global.cancelAnimationFrame;
const realMatch = window.matchMedia;

afterEach(() => {
  global.requestAnimationFrame = realRaf;
  global.cancelAnimationFrame = realCancel;
  window.matchMedia = realMatch;
  document.body.innerHTML = "";
  jest.useRealTimers();
});

const mount = (motion) => {
  document.body.innerHTML = `<div class="adm" data-motion="${motion}"><span id="x"></span></div>`;
  return document.getElementById("x");
};

test("motion is on by default, off with Customize → motion off, and off when the device asks for less motion", () => {
  expect(motionOn(mount("on"))).toBe(true);
  expect(motionOn(mount("off"))).toBe(false);
  window.matchMedia = (q) => ({ matches: /reduce/.test(q) });
  expect(reducedMotion()).toBe(true);
  expect(motionOn(mount("on"))).toBe(false);
});

test("no trail in a hidden tab", () => {
  const el = mount("on");
  const spy = jest.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  expect(motionOn(el)).toBe(false);
  spy.mockRestore();
  expect(motionOn(el)).toBe(true);
});

test("the governor: one slow draw changes nothing; a slow window sheds the trails, then the detail; cheap draws bring them back", () => {
  const g = createGovernor({ budget: 6, size: 4 });
  g.note(40);
  expect(g.level()).toBe(0); // not a full window yet
  [9, 9, 9].forEach((ms) => g.note(ms));
  expect(g.level()).toBe(1); // average over the budget: no trails
  [8, 8, 8, 8].forEach((ms) => g.note(ms));
  expect(g.level()).toBe(2); // still slow: the simplest form
  [8, 8, 8, 8].forEach((ms) => g.note(ms));
  expect(g.level()).toBe(2); // never past 2
  [1, 1, 1, 1].forEach((ms) => g.note(ms));
  expect(g.level()).toBe(1);
  [1, 1, 1, 1].forEach((ms) => g.note(ms));
  expect(g.level()).toBe(0);
  [4, 4, 4, 4].forEach((ms) => g.note(ms));
  expect(g.level()).toBe(0); // inside the budget: nothing changes
  g.note(NaN);
  expect(g.average()).toBe(4);
});

test("a job runs on each frame while it says it is still moving, then the loop stops", () => {
  jest.useFakeTimers();
  const frames = [];
  global.requestAnimationFrame = (fn) => {
    frames.push(fn);
    return frames.length;
  };
  global.cancelAnimationFrame = jest.fn();
  let left = 3;
  const frame = jest.fn(() => {
    left -= 1;
    return left > 0;
  });
  const settle = jest.fn();
  animate({ frame, settle });
  expect(moving()).toBe(1);
  expect(frames).toHaveLength(1); // one request for the whole page
  frames.shift()(16);
  frames.shift()(32);
  frames.shift()(48);
  expect(frame).toHaveBeenCalledTimes(3);
  expect(frames).toHaveLength(0); // finished: no further frame is asked for
  expect(moving()).toBe(0);
  jest.advanceTimersByTime(1000);
  expect(settle).not.toHaveBeenCalled(); // it ended by itself
});

test("frames that never come (a hidden pane): the job is settled to its final state and nothing is left waiting", () => {
  jest.useFakeTimers();
  global.requestAnimationFrame = () => 7; // asked for, never delivered
  global.cancelAnimationFrame = jest.fn();
  const frame = jest.fn(() => true);
  const settle = jest.fn();
  animate({ frame, settle });
  expect(settle).not.toHaveBeenCalled();
  jest.advanceTimersByTime(130);
  expect(settle).toHaveBeenCalledTimes(1);
  expect(frame).not.toHaveBeenCalled();
  expect(global.cancelAnimationFrame).toHaveBeenCalledWith(7);
  expect(moving()).toBe(0);
});

test("a browser without animation frames settles at once; a job that throws is dropped, the others carry on", () => {
  global.requestAnimationFrame = undefined;
  const settle = jest.fn();
  animate({ frame: () => true, settle });
  expect(settle).toHaveBeenCalledTimes(1);

  jest.useFakeTimers();
  const frames = [];
  global.requestAnimationFrame = (fn) => frames.push(fn);
  global.cancelAnimationFrame = jest.fn();
  const good = jest.fn(() => false);
  animate({
    frame: () => {
      throw new Error("a scene broke");
    },
  });
  animate({ frame: good });
  frames.shift()(16);
  expect(good).toHaveBeenCalledTimes(1);
  expect(moving()).toBe(0);
});

test("dropping a job stops it; something that is not a job is ignored", () => {
  jest.useFakeTimers();
  const frames = [];
  global.requestAnimationFrame = (fn) => frames.push(fn);
  global.cancelAnimationFrame = jest.fn();
  const frame = jest.fn(() => true);
  const drop = animate({ frame });
  drop();
  expect(moving()).toBe(0);
  expect(global.cancelAnimationFrame).toHaveBeenCalled();
  expect(typeof animate(null)).toBe("function");
  expect(moving()).toBe(0);
});

test("a trail fades from 1 to 0 over its time and stays at 0", () => {
  expect(fade(1000, 1000, 500)).toBe(1);
  expect(fade(1000, 1250, 500)).toBe(0.5);
  expect(fade(1000, 1500, 500)).toBe(0);
  expect(fade(1000, 9000, 500)).toBe(0);
  expect(fade(1000, 900, 500)).toBe(1);
  expect(fade(1000, 1100, 0)).toBe(0);
});
